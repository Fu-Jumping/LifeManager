import React, { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import {
    Form,
    Select,
    TimePicker,
    InputNumber,
    Upload,
    Space,
    Typography,
    App,
} from 'antd';
import type { UploadProps } from 'antd';
import dayjs from 'dayjs';
import { clearAllData, DEFAULT_SETTINGS, getDB, normalizeSettings, replaceAllData } from '../services/db';
import { normalizePomodoroSettings } from '../shared/pomodoroSettings';
import { saveSettings } from '../commands/settings';
import { resolveStartupAppearance } from '../shared/startupTheme';
import type { DBData, AppSettings } from '../types';
import type { AuthSessionInput } from '../types/auth';
import type {
    AIConnectionValidationResult,
    AIModelDiscoveryResult,
    AIProviderPreset,
    AISecretStatus,
} from '../shared/ai/providerTypes';
import { getAIProviderPreset, isPlaceholderProviderBaseUrl } from '../shared/ai/providerPresets';
import { resolveAIEndpointProfile } from '../shared/ai/endpointProfile';
import appIconUrl from '../assets/logo.ico';
import { useCoreSpirit } from '../hooks/useAphorism';
import { syncManager } from '../services/syncManager';
import { compareSyncCursorPosition } from '../types/sync';
import { DEFAULT_AVATAR } from '../constants/assets';
import { getSelectedDirFromMediaSelect, normalizeExportDir } from '../utils/exportPath';
import { authSessionStore } from '../services/authSessionStore';
import {
    aiConnectionValidationService,
    doesAIValidationMatchConfig,
} from '../services/aiConnectionValidation';
import { aiModelDiscoveryService } from '../services/aiModelDiscovery';
import { aiSecretStore } from '../services/aiSecretStore';
import { getElectronAPIWithAIStream } from '../types/aiStream';
import type { AIWebSearchSettingsConfig } from '../types/aiStream';
import {
    deviceDiagnosticsService,
    type RegisteredDeviceDiagnostics,
} from '../services/deviceDiagnostics';
import { useTransientScrollbar } from '../hooks/useTransientScrollbar';

import { PaperModal, paperFloatingPanelClassNames } from './paper';
import {
    DSAvatar,
    DSButton,
    DSGhostButton,
    DSInput,
    DSSwitch,
    FigmaIcon,
} from './design-system';
import './settings/settings-paper.css';

const { Title } = Typography;
const { Option } = Select;

const UserOptionsDataTab = lazy(() => import('./settings/UserOptionsDataTab'));
const UserOptionsAboutTab = lazy(() => import('./settings/UserOptionsAboutTab'));
const UserOptionsDisplayTab = lazy(() => import('./settings/UserOptionsDisplayTab'));
const UserOptionsFocusTab = lazy(() => import('./settings/UserOptionsFocusTab'));
const UserOptionsAiTab = lazy(() => import('./settings/UserOptionsAiTab'));

interface UserOptionsModalProps {
    visible: boolean;
    onClose: () => void;
    initialTab?: string;
}

const USER_OPTIONS_SECTION_KEYS = [
    'profile',
    'display',
    'schedule',
    'focus',
    'ai',
    'data',
    'about',
] as const;

type UserOptionsSectionKey = typeof USER_OPTIONS_SECTION_KEYS[number];

const AI_API_KEY_AUTOSAVE_DELAY_MS = 500;
const DEFAULT_AI_SETTINGS: AppSettings['ai'] = {
    providerPreset: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    model: undefined,
    enableStreaming: false,
    allowWellnessWrites: true,
    lastValidatedAt: null,
    lastValidation: null,
};

const sectionTitleStyle: React.CSSProperties = {
    color: 'var(--lm-ds-label-primary, var(--lm-paper-text))',
    marginTop: 0,
    marginBottom: 16,
};

const selectClassNames = {
    popup: { root: `${paperFloatingPanelClassNames.select} settings-paper-floating` },
};
const timePickerClassNames = {
    popup: { root: `${paperFloatingPanelClassNames.datePicker} settings-paper-floating` },
};
const confirmModalClassNames = {
    rootClassName: 'settings-paper-confirm-root',
    className: 'settings-paper-confirm',
};

const formatSyncTime = (value?: string | null): string =>
    value ? dayjs(value).format('YYYY-MM-DD HH:mm') : '从未';

const formatAuthPhaseLabel = (
    syncShellState: Awaited<ReturnType<typeof syncManager.getShellState>> | null,
): string => {
    switch (syncShellState?.authPhase) {
        case 'active':
            return '已登录';
        case 'refresh-needed':
            return '待刷新';
        case 'expired':
            return '已过期';
        case 'empty':
        default:
            return '未登录';
    }
};

const formatDeviceCursorSummary = (
    device: RegisteredDeviceDiagnostics,
): string =>
    device.syncCursor
        ? `${formatSyncTime(device.syncCursor.updatedAfter)} · ${device.syncCursor.lastSeenId ?? '无记录 ID'}`
        : '尚未记录游标';

const formatDeviceNames = (
    devices: RegisteredDeviceDiagnostics[],
): string => devices.map((device) => device.deviceId).join('、');

const canLoadDeviceDiagnostics = (
    syncShellState: Awaited<ReturnType<typeof syncManager.getShellState>> | null,
): boolean =>
    Boolean(
        syncShellState?.serverConfigured
        && syncShellState.authPhase !== 'empty'
        && syncShellState.authPhase !== 'expired',
    );

const getCurrentRegisteredDevice = (
    registeredDevices: RegisteredDeviceDiagnostics[],
    deviceId: string | undefined,
): RegisteredDeviceDiagnostics | null =>
    deviceId
        ? registeredDevices.find((device) => device.deviceId === deviceId) ?? null
        : null;

const getRemoteDeviceAheadOfCurrent = (
    registeredDevices: RegisteredDeviceDiagnostics[],
    currentDeviceId: string | undefined,
): RegisteredDeviceDiagnostics | null => {
    const currentDevice = getCurrentRegisteredDevice(registeredDevices, currentDeviceId);

    return registeredDevices.reduce<RegisteredDeviceDiagnostics | null>((bestMatch, device) => {
        if (device.deviceId === currentDeviceId || !device.syncCursor) {
            return bestMatch;
        }

        if (compareSyncCursorPosition(device.syncCursor, currentDevice?.syncCursor) <= 0) {
            return bestMatch;
        }

        if (!bestMatch || compareSyncCursorPosition(device.syncCursor, bestMatch.syncCursor) > 0) {
            return device;
        }

        return bestMatch;
    }, null);
};

const getCurrentDeviceWithoutCursor = (
    registeredDevices: RegisteredDeviceDiagnostics[],
    currentDeviceId: string | undefined,
): RegisteredDeviceDiagnostics | null => {
    const currentDevice = getCurrentRegisteredDevice(registeredDevices, currentDeviceId);

    return currentDevice && !currentDevice.syncCursor
        ? currentDevice
        : null;
};

const getRemoteDevicesWithoutCursor = (
    registeredDevices: RegisteredDeviceDiagnostics[],
    currentDeviceId: string | undefined,
): RegisteredDeviceDiagnostics[] =>
    registeredDevices.filter((device) =>
        device.deviceId !== currentDeviceId
        && !device.syncCursor);

const getDevicesWithStaleHeartbeat = (
    registeredDevices: RegisteredDeviceDiagnostics[],
    currentDeviceId: string | undefined,
): RegisteredDeviceDiagnostics[] => {
    const latestHeartbeat = registeredDevices.reduce<number | null>((latest, device) => {
        if (!device.lastSeenAt) {
            return latest;
        }

        const currentValue = dayjs(device.lastSeenAt).valueOf();
        return latest === null || currentValue > latest
            ? currentValue
            : latest;
    }, null);

    if (latestHeartbeat === null) {
        return [];
    }

    const staleThresholdMs = 7 * 24 * 60 * 60 * 1000;

    return registeredDevices.filter((device) =>
        device.deviceId !== currentDeviceId
        && Boolean(device.lastSeenAt)
        && latestHeartbeat - dayjs(device.lastSeenAt as string).valueOf() >= staleThresholdMs);
};

const parseRequiredStringField = (
    value: unknown,
    fieldName: string,
): string => {
    if (typeof value !== 'string' || !value.trim()) {
        throw new Error(`${fieldName} 必须是非空字符串`);
    }

    return value.trim();
};

const parseOptionalStringField = (
    value: unknown,
    fieldName: string,
): string | null | undefined => {
    if (value === undefined) {
        return undefined;
    }

    if (value === null) {
        return null;
    }

    if (typeof value !== 'string') {
        throw new Error(`${fieldName} 必须是字符串或 null`);
    }

    const normalized = value.trim();
    return normalized ? normalized : null;
};

const parseAuthSessionInput = (rawValue: string): AuthSessionInput => {
    if (!rawValue.trim()) {
        throw new Error('请先填写登录态 JSON');
    }

    let parsed: unknown;
    try {
        parsed = JSON.parse(rawValue);
    } catch {
        throw new Error('登录态 JSON 解析失败，请检查格式');
    }

    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('登录态 JSON 必须是对象');
    }

    const input = parsed as Record<string, unknown>;
    const scopeInput = input.scope;
    let scope: string[] | undefined;

    if (scopeInput !== undefined) {
        if (!Array.isArray(scopeInput) || scopeInput.some((item) => typeof item !== 'string')) {
            throw new Error('scope 必须是字符串数组');
        }

        scope = scopeInput
            .map((item) => item.trim())
            .filter(Boolean);
    }

    const refreshToken = parseOptionalStringField(input.refreshToken, 'refreshToken');
    const expiresAt = parseOptionalStringField(input.expiresAt, 'expiresAt');
    const tokenType = parseOptionalStringField(input.tokenType, 'tokenType');
    const result: AuthSessionInput = {
        userId: parseRequiredStringField(input.userId, 'userId'),
        accessToken: parseRequiredStringField(input.accessToken, 'accessToken'),
    };

    if (refreshToken !== undefined) {
        result.refreshToken = refreshToken;
    }
    if (expiresAt !== undefined) {
        result.expiresAt = expiresAt;
    }
    if (tokenType !== undefined) {
        result.tokenType = tokenType;
    }
    if (scope !== undefined) {
        result.scope = scope;
    }

    return result;
};

const isUserOptionsSectionKey = (tab: string): tab is UserOptionsSectionKey =>
    USER_OPTIONS_SECTION_KEYS.includes(tab as UserOptionsSectionKey);

const normalizeUserOptionsTab = (tab?: string): UserOptionsSectionKey => {
    if (tab === 'notifications') {
        return 'schedule';
    }

    if (tab === 'companion' || tab === 'appearance' || tab === 'daily-summary' || tab === 'sync') {
        return 'display';
    }

    return tab && isUserOptionsSectionKey(tab) ? tab : 'profile';
};

const prefersReducedMotion = (): boolean =>
    Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);

const SignatureInput: React.FC<{
    id?: string;
    value?: string;
    onChange?: React.ChangeEventHandler<HTMLInputElement>;
    placeholder?: string;
    maxLength?: number;
}> = ({ value, maxLength = 40, ...rest }) => (
    <DSInput
        {...rest}
        value={value}
        maxLength={maxLength}
        suffix={(
            <span style={{ fontSize: 12, color: 'var(--lm-ds-label-tertiary)', pointerEvents: 'none' }}>
                {String(value ?? '').length}/{maxLength}
            </span>
        )}
    />
);

const UserOptionsModalContent: React.FC<UserOptionsModalProps> = ({ visible, onClose, initialTab = 'profile' }) => {
    const { message, modal } = App.useApp();
    const normalizedInitialTab = normalizeUserOptionsTab(initialTab);
    const [activeTab, setActiveTab] = useState(() => normalizeUserOptionsTab(initialTab));
    const [settings, setSettings] = useState<AppSettings | null>(null);
    const [loading, setLoading] = useState(false);
    const [form] = Form.useForm();
    const coreSpirit = useCoreSpirit();
    const [avatarUrl, setAvatarUrl] = useState<string | undefined>(undefined);
    const contentScrollbar = useTransientScrollbar();
    const pageScrollClassName = `${contentScrollbar.scrollbarClassName} user-options-paper__page-scroll`;
    const pageScrollRef = useRef<HTMLDivElement | null>(null);
    const sectionRefs = useRef<Partial<Record<UserOptionsSectionKey, HTMLElement | null>>>({});
    const programmaticScrollTimeoutRef = useRef<number | null>(null);
    const scrollAnimationFrameRef = useRef<number | null>(null);
    const [appVersion, setAppVersion] = useState<string>('2.3.0');
    const [syncShellState, setSyncShellState] = useState<Awaited<ReturnType<typeof syncManager.getShellState>> | null>(null);
    const [registeredDevices, setRegisteredDevices] = useState<RegisteredDeviceDiagnostics[]>([]);
    const [deviceDiagnosticsLoading, setDeviceDiagnosticsLoading] = useState(false);
    const [deviceDiagnosticsError, setDeviceDiagnosticsError] = useState<string | null>(null);
    const [deviceDiagnosticsReloadToken, setDeviceDiagnosticsReloadToken] = useState(0);
    const [removingDeviceId, setRemovingDeviceId] = useState<string | null>(null);
    const [syncing, setSyncing] = useState(false);
    const [authActionLoading, setAuthActionLoading] = useState(false);
    const [authSessionDraft, setAuthSessionDraft] = useState('');
    const [aiSecretStatus, setAiSecretStatus] = useState<AISecretStatus | null>(null);
    const [aiSecretLoading, setAiSecretLoading] = useState(false);
    // 联网搜索配置面：enabled/provider/endpoint 走设备本地配置槽，key 走 secretStore 独立槽。
    const [aiWebSearchKeyStatus, setAiWebSearchKeyStatus] = useState<boolean | null>(null);
    const [aiWebSearchKeyDraft, setAiWebSearchKeyDraft] = useState('');
    const [aiWebSearchKeySaving, setAiWebSearchKeySaving] = useState(false);
    const [showWebSearchKey, setShowWebSearchKey] = useState(false);
    const [aiKeyDraft, setAiKeyDraft] = useState('');
    const [aiCommittedKeyValue, setAiCommittedKeyValue] = useState<string | null>(null);
    const [aiValidationLoading, setAiValidationLoading] = useState(false);
    const [aiValidationResult, setAiValidationResult] = useState<AIConnectionValidationResult | null>(null);
    const [aiModelDiscoveryLoading, setAiModelDiscoveryLoading] = useState(false);
    const [aiModelDiscoveryResult, setAiModelDiscoveryResult] = useState<AIModelDiscoveryResult | null>(null);
    const aiModelDiscoveryRequestIdRef = useRef(0);
    const aiModelDiscoveryHandledKeyRef = useRef<string | null>(null);
    const aiModelDiscoverySkipNextEffectRef = useRef(false);
    const aiModelDiscoveryTimerRef = useRef<number | null>(null);
    const aiKeyAutosaveTimerRef = useRef<number | null>(null);
    const aiKeyDraftRef = useRef('');
    const aiCommittedKeyValueRef = useRef<string | null>(null);
    const aiSecretLoadingRef = useRef(false);
    const watchedAiProviderPreset = Form.useWatch('aiProviderPreset', form);
    const watchedAiBaseUrl = Form.useWatch('aiBaseUrl', form);
    const watchedAiModel = Form.useWatch('aiModel', form);

    const fetchAIWebSearchConfig = async () => {
        const electronAPI = getElectronAPIWithAIStream();
        if (!electronAPI?.aiWebSearchReadConfig || !electronAPI?.aiSearchSecretRead) {
            setAiWebSearchKeyStatus(null);
            setAiWebSearchKeyDraft('');
            return;
        }

        try {
            const config = await electronAPI.aiWebSearchReadConfig();
            form.setFieldsValue({
                aiWebSearchEnabled: config?.enabled ?? false,
                aiWebSearchProvider: config?.provider ?? 'tavily',
                aiWebSearchEndpoint: config?.endpoint ?? '',
            });
            const keySnapshot = await electronAPI.aiSearchSecretRead();
            setAiWebSearchKeyStatus(Boolean(keySnapshot?.apiKey));
            setAiWebSearchKeyDraft('');
        } catch (error) {
            console.error('Failed to load web search config', error);
            setAiWebSearchKeyStatus(null);
            setAiWebSearchKeyDraft('');
        }
    };

    useEffect(() => {
        if (visible) {
            setActiveTab(normalizedInitialTab);
            void fetchSettings();
            void fetchSyncShellState();
            void fetchAISecretStatus();
            void fetchAIWebSearchConfig();
            void (async () => {
                try {
                    const v = await window.electronAPI?.getAppVersion?.();
                    if (v) setAppVersion(v);
                } catch {
                    // Ignore version fetch errors
                }
            })();
        } else {
            form.resetFields();
            setAvatarUrl(undefined);
            setSettings(null);
            setSyncShellState(null);
            setRegisteredDevices([]);
            setDeviceDiagnosticsError(null);
            setDeviceDiagnosticsLoading(false);
            setDeviceDiagnosticsReloadToken(0);
            setRemovingDeviceId(null);
            setAuthActionLoading(false);
            setAuthSessionDraft('');
            setAiSecretStatus(null);
            setAiSecretLoading(false);
            setAiKeyDraft('');
            setAiCommittedKeyValue(null);
            setAiValidationLoading(false);
            setAiValidationResult(null);
            aiModelDiscoveryRequestIdRef.current += 1;
            aiModelDiscoveryHandledKeyRef.current = null;
            aiModelDiscoverySkipNextEffectRef.current = false;
            if (aiModelDiscoveryTimerRef.current !== null) {
                window.clearTimeout(aiModelDiscoveryTimerRef.current);
                aiModelDiscoveryTimerRef.current = null;
            }
            setAiModelDiscoveryLoading(false);
            setAiModelDiscoveryResult(null);
            if (aiKeyAutosaveTimerRef.current !== null) {
                window.clearTimeout(aiKeyAutosaveTimerRef.current);
                aiKeyAutosaveTimerRef.current = null;
            }
        }
    }, [visible, normalizedInitialTab, form]);

    useEffect(() => {
        aiKeyDraftRef.current = aiKeyDraft;
    }, [aiKeyDraft]);

    useEffect(() => {
        aiCommittedKeyValueRef.current = aiCommittedKeyValue;
    }, [aiCommittedKeyValue]);

    useEffect(() => {
        aiSecretLoadingRef.current = aiSecretLoading;
    }, [aiSecretLoading]);

    useEffect(() => () => {
        if (programmaticScrollTimeoutRef.current !== null) {
            window.clearTimeout(programmaticScrollTimeoutRef.current);
        }
        if (scrollAnimationFrameRef.current !== null) {
            window.cancelAnimationFrame(scrollAnimationFrameRef.current);
        }
        if (aiModelDiscoveryTimerRef.current !== null) {
            window.clearTimeout(aiModelDiscoveryTimerRef.current);
        }
    }, []);

    useEffect(() => {
        if (!visible) {
            return;
        }

        if (!canLoadDeviceDiagnostics(syncShellState)) {
            setRegisteredDevices([]);
            setDeviceDiagnosticsError(null);
            setDeviceDiagnosticsLoading(false);
            return;
        }

        let cancelled = false;
        setDeviceDiagnosticsLoading(true);
        setDeviceDiagnosticsError(null);

        void (async () => {
            try {
                const devices = await deviceDiagnosticsService.listDevices();
                if (cancelled) {
                    return;
                }

                setRegisteredDevices(devices);
            } catch (error) {
                if (cancelled) {
                    return;
                }

                console.error('Failed to load device diagnostics', error);
                setRegisteredDevices([]);
                setDeviceDiagnosticsError(
                    error instanceof Error && error.message.trim()
                        ? error.message
                        : '设备诊断加载失败',
                );
            } finally {
                if (!cancelled) {
                    setDeviceDiagnosticsLoading(false);
                }
            }
        })();

        return () => {
            cancelled = true;
        };
    }, [
        visible,
        syncShellState?.authPhase,
        syncShellState?.serverConfigured,
        syncShellState?.lastSuccessfulSyncAt,
        deviceDiagnosticsReloadToken,
    ]);

    useEffect(() => {
        if (!visible || !settings || !aiValidationResult) {
            return;
        }

        if (doesAIValidationMatchConfig({
            providerPreset: watchedAiProviderPreset,
            baseUrl: watchedAiBaseUrl,
            model: watchedAiModel,
            secretVersion: aiSecretStatus?.secretVersion,
        }, aiValidationResult)) {
            return;
        }

        setAiValidationResult(null);
        form.setFieldValue('aiLastValidatedAt', null);
    }, [
        aiValidationResult,
        form,
        settings,
        visible,
        watchedAiBaseUrl,
        watchedAiModel,
        watchedAiProviderPreset,
        aiSecretStatus?.secretVersion,
    ]);

    const fetchSettings = async () => {
        try {
            setLoading(true);
            const dbData = await getDB();
            if (dbData.settings) {
                const currentSettings = normalizeSettings(dbData.settings).settings satisfies AppSettings;
                const currentAiSettings = {
                    ...DEFAULT_AI_SETTINGS,
                    ...(DEFAULT_SETTINGS.ai ?? {}),
                    ...(currentSettings.ai ?? {}),
                };

                setSettings(currentSettings);
                setAiValidationResult(currentAiSettings.lastValidation ?? null);
                setAvatarUrl(currentSettings.general.avatar);
                const normalizedPomodoro = normalizePomodoroSettings(currentSettings.focus.pomodoro);
                const appearance = resolveStartupAppearance(currentSettings);

                form.setFieldsValue({
                    username: currentSettings.general.username,
                    signature: currentSettings.general.signature,
                    theme: currentSettings.general.theme,
                    exportPath: normalizeExportDir(currentSettings.general.exportPath),
                    colorModePref: appearance.colorModePref,
                    themeAccent: appearance.themeAccent,
                    themeTimeAuto: appearance.themeTimeAuto,
                    uiZoomFactor: currentSettings.interface.uiZoomFactor,
                    companionUseCustomName: currentSettings.companion.useCustomName,
                    companionCustomName: currentSettings.companion.customName,
                    companionTone: currentSettings.companion.tone,
                    companionNameUsage: currentSettings.companion.nameUsage,
                    companionLateNightCare: currentSettings.companion.lateNightCare,
                    companionFocusCare: currentSettings.companion.focusCare,
                    startHour: currentSettings.schedule.startHour,
                    endHour: currentSettings.schedule.endHour,
                    startOfWeek: currentSettings.schedule.startOfWeek,
                    dayStartHour: currentSettings.schedule.dayStartHour,
                    timeFormat: currentSettings.schedule.timeFormat,
                    dateFormat: currentSettings.schedule.dateFormat,
                    dateSeparator: currentSettings.schedule.dateSeparator,
                    defaultFocusDuration: currentSettings.focus.defaultDuration,
                    allowManualFocusEntry: currentSettings.focus.allowManualEntry,
                    pomodoroEnabled: normalizedPomodoro.enabled,
                    pomodoroRounds: normalizedPomodoro.rounds,
                    pomodoroSets: normalizedPomodoro.sets,
                    pomodoroShortBreak: normalizedPomodoro.shortBreakMinutes,
                    pomodoroLongBreak: normalizedPomodoro.longBreakMinutes,
                    pomodoroAutoStartNext: normalizedPomodoro.autoStartNext,
                    soundVolume: currentSettings.focus.sounds.volume,
                    focusSfxEnabled: currentSettings.focus.sounds.enabled ?? true,
                    notifyDailySummary: currentSettings.notifications.dailySummary.enabled,
                    notifyDailySummaryTime: dayjs(currentSettings.notifications.dailySummary.time, 'HH:mm'),
                    notifyFocusReminder: currentSettings.notifications.focusReminder.enabled,
                    notifyFocusReminderInterval: currentSettings.notifications.focusReminder.interval,
                    showDailySummarySleep: currentSettings.dailySummary.sections.sleep,
                    showDailySummaryFocus: currentSettings.dailySummary.sections.focus,
                    showDailySummaryDiet: currentSettings.dailySummary.sections.diet,
                    showDailySummaryJournal: currentSettings.dailySummary.sections.journal,
                    showDailySummaryTasks: currentSettings.dailySummary.sections.tasks,
                    showDailySummaryProjectProgress: currentSettings.dailySummary.sections.projectProgress,
                    showDailySummaryHabits: currentSettings.dailySummary.sections.habits,
                    showDailySummaryTomorrowTasks: currentSettings.dailySummary.sections.tomorrowTasks,
                    showSplashScreen: currentSettings.interface.showSplashScreen,
                    buttonSfxEnabled: currentSettings.interface.buttonSfxEnabled ?? true,
                    closeAction: currentSettings.interface.closeAction ?? 'ask',
                    syncServerBaseUrl: currentSettings.sync.serverBaseUrl,
                    aiProviderPreset: currentAiSettings.providerPreset,
                    aiBaseUrl: currentAiSettings.baseUrl,
                    aiModel: currentAiSettings.model,
                    aiEnableStreaming: currentAiSettings.enableStreaming,
                    aiAllowWellnessWrites: currentAiSettings.allowWellnessWrites,
                });
            }
        } catch (error) {
            console.error('Failed to load settings', error);
            message.error('设置加载失败');
        } finally {
            setLoading(false);
        }
    };

    const fetchSyncShellState = async () => {
        try {
            const nextState = await syncManager.getShellState();
            setSyncShellState(nextState);
        } catch (error) {
            console.error('Failed to load sync shell state', error);
            setSyncShellState(null);
        }
    };

    const fetchAISecretStatus = async () => {
        if (!window.electronAPI?.aiSecretRead) {
            setAiSecretStatus(null);
            setAiCommittedKeyValue(null);
            setAiKeyDraft('');
            return;
        }

        try {
            setAiSecretLoading(true);
            const snapshot = await aiSecretStore.read();
            setAiSecretStatus(snapshot.status);
            setAiCommittedKeyValue(snapshot.apiKey);
            setAiKeyDraft(snapshot.apiKey ?? '');
        } catch (error) {
            console.error('Failed to load AI secret status', error);
            setAiSecretStatus(null);
            setAiCommittedKeyValue(null);
            setAiKeyDraft('');
        } finally {
            setAiSecretLoading(false);
        }
    };

    const readAiSecretStatusForModelDiscovery = async (
        preferredStatus?: AISecretStatus | null,
    ): Promise<AISecretStatus | null> => {
        if (preferredStatus) {
            return preferredStatus;
        }

        if (aiSecretStatus) {
            return aiSecretStatus;
        }

        if (!window.electronAPI?.aiSecretReadStatus) {
            return null;
        }

        try {
            const nextStatus = await aiSecretStore.readStatus();
            setAiSecretStatus(nextStatus);
            return nextStatus;
        } catch (error) {
            console.error('Failed to load AI secret status for model discovery', error);
            return null;
        }
    };

    const resetAiModelDiscoveryState = () => {
        aiModelDiscoveryRequestIdRef.current += 1;
        setAiModelDiscoveryLoading(false);
        setAiModelDiscoveryResult(null);
    };

    const clearAiKeyAutosaveTimer = () => {
        if (aiKeyAutosaveTimerRef.current !== null) {
            window.clearTimeout(aiKeyAutosaveTimerRef.current);
            aiKeyAutosaveTimerRef.current = null;
        }
    };

    const invalidateAiValidationState = () => {
        setAiValidationResult(null);
        form.setFieldValue('aiLastValidatedAt', null);
    };

    const persistAiApiKey = async (
        requestedValue = aiKeyDraftRef.current,
    ): Promise<void> => {
        if (aiSecretLoadingRef.current) {
            return;
        }

        const currentCommittedValue = aiCommittedKeyValueRef.current;
        if (requestedValue === (currentCommittedValue ?? '')) {
            return;
        }

        try {
            setAiSecretLoading(true);
            clearAiKeyAutosaveTimer();

            if (!requestedValue.trim()) {
                const nextStatus = await aiSecretStore.clear();
                setAiSecretStatus(nextStatus);
                setAiCommittedKeyValue(null);
                setAiKeyDraft('');
                invalidateAiValidationState();
                resetAiModelDiscoveryState();
                return;
            }

            const nextStatus = await aiSecretStore.save(requestedValue);
            setAiSecretStatus(nextStatus);
            setAiCommittedKeyValue(requestedValue);
            invalidateAiValidationState();
            resetAiModelDiscoveryState();
            if (nextStatus.hasKey) {
                discoverAiModels({ secretStatus: nextStatus });
            }
        } catch (error) {
            console.error('Failed to persist AI API key', error);
            message.error(
                error instanceof Error && error.message.trim()
                    ? error.message
                    : 'AI API Key 保存失败',
            );
        } finally {
            setAiSecretLoading(false);
        }
    };

    const scheduleAiApiKeyPersist = (nextValue: string) => {
        clearAiKeyAutosaveTimer();
        aiKeyAutosaveTimerRef.current = window.setTimeout(() => {
            aiKeyAutosaveTimerRef.current = null;
            void persistAiApiKey(nextValue);
        }, AI_API_KEY_AUTOSAVE_DELAY_MS);
    };

    const flushAiApiKeyPersist = async (): Promise<void> => {
        clearAiKeyAutosaveTimer();
        await persistAiApiKey(aiKeyDraftRef.current);
    };

    const handleAiKeyDraftChange = (value: string) => {
        setAiKeyDraft(value);
        scheduleAiApiKeyPersist(value);
    };

    const handleAiKeyBlur = () => {
        void flushAiApiKeyPersist();
    };

    const handleAiKeyPressEnter = () => {
        void flushAiApiKeyPersist();
    };

    const getAiModelDiscoveryHandledKey = (
        providerPreset: AIProviderPreset,
        baseUrl?: string,
    ) => `${providerPreset}::${typeof baseUrl === 'string' ? baseUrl.trim().replace(/\/+$/, '') : ''}`;

    const discoverAiModels = (
        overrides: {
            providerPreset?: AIProviderPreset;
            baseUrl?: string | undefined;
            secretStatus?: AISecretStatus | null;
        } = {},
    ) => {
        if (aiModelDiscoveryTimerRef.current !== null) {
            window.clearTimeout(aiModelDiscoveryTimerRef.current);
            aiModelDiscoveryTimerRef.current = null;
        }

        const providerPreset = overrides.providerPreset
            ?? (form.getFieldValue('aiProviderPreset') as AIProviderPreset | undefined)
            ?? DEFAULT_AI_SETTINGS.providerPreset;
        const baseUrl = overrides.baseUrl
            ?? (form.getFieldValue('aiBaseUrl') as string | undefined);
        const normalizedBaseUrl = typeof baseUrl === 'string'
            ? baseUrl.trim()
            : '';
        if (!normalizedBaseUrl) {
            resetAiModelDiscoveryState();
            return;
        }

        aiModelDiscoveryHandledKeyRef.current = getAiModelDiscoveryHandledKey(
            providerPreset,
            normalizedBaseUrl,
        );

        if (isPlaceholderProviderBaseUrl(providerPreset, normalizedBaseUrl)) {
            resetAiModelDiscoveryState();
            return;
        }

        const requestId = aiModelDiscoveryRequestIdRef.current + 1;
        aiModelDiscoveryRequestIdRef.current = requestId;
        setAiModelDiscoveryLoading(true);
        setAiModelDiscoveryResult(null);

        void (async () => {
            let currentSecretStatus: AISecretStatus | null = null;

            try {
                currentSecretStatus = await readAiSecretStatusForModelDiscovery(
                    overrides.secretStatus,
                );

                if (aiModelDiscoveryRequestIdRef.current !== requestId) {
                    return;
                }

                if (!currentSecretStatus?.hasKey) {
                    setAiModelDiscoveryResult(null);
                    return;
                }

                const result = await aiModelDiscoveryService.listModels({
                    providerPreset,
                    baseUrl,
                });

                if (aiModelDiscoveryRequestIdRef.current !== requestId) {
                    return;
                }

                setAiModelDiscoveryResult(result);
            } catch (error) {
                if (aiModelDiscoveryRequestIdRef.current !== requestId) {
                    return;
                }

                setAiModelDiscoveryResult({
                    ok: false,
                    providerPreset,
                    providerKind: getAIProviderPreset(providerPreset)?.kind ?? 'openai-compatible',
                    normalizedBaseUrl: normalizedBaseUrl.replace(/\/+$/, ''),
                    secretVersion: currentSecretStatus?.secretVersion ?? 0,
                    discoveredAt: new Date().toISOString(),
                    latencyMs: 0,
                    message: '模型探测失败，可继续手动填写',
                    warnings: resolveAIEndpointProfile(providerPreset, normalizedBaseUrl).warnings,
                    models: [],
                    error: {
                        code: 'unknown',
                        retryable: false,
                        message: error instanceof Error && error.message.trim()
                            ? error.message
                            : '模型探测失败，可继续手动填写',
                    },
                });
            } finally {
                if (aiModelDiscoveryRequestIdRef.current === requestId) {
                    setAiModelDiscoveryLoading(false);
                }
            }
        })();
    };

    useEffect(() => {
        if (!visible || activeTab !== 'ai' || aiModelDiscoveryLoading || aiModelDiscoveryResult) {
            return;
        }

        if (aiModelDiscoverySkipNextEffectRef.current) {
            aiModelDiscoverySkipNextEffectRef.current = false;
            return;
        }

        if (!aiSecretStatus?.hasKey) {
            return;
        }

        const currentProviderPreset = (
            (watchedAiProviderPreset as AIProviderPreset | undefined)
            ?? (form.getFieldValue('aiProviderPreset') as AIProviderPreset | undefined)
            ?? DEFAULT_AI_SETTINGS.providerPreset
        );
        const currentBaseUrl = typeof watchedAiBaseUrl === 'string'
            ? watchedAiBaseUrl
            : (form.getFieldValue('aiBaseUrl') as string | undefined);
        const normalizedBaseUrl = typeof currentBaseUrl === 'string'
            ? currentBaseUrl.trim()
            : '';

        if (!normalizedBaseUrl) {
            return;
        }

        const handledKey = getAiModelDiscoveryHandledKey(
            currentProviderPreset,
            normalizedBaseUrl,
        );
        if (aiModelDiscoveryHandledKeyRef.current === handledKey) {
            return;
        }

        if (aiModelDiscoveryTimerRef.current !== null) {
            window.clearTimeout(aiModelDiscoveryTimerRef.current);
        }

        aiModelDiscoveryTimerRef.current = window.setTimeout(() => {
            aiModelDiscoveryTimerRef.current = null;
            discoverAiModels({
                providerPreset: currentProviderPreset,
                baseUrl: currentBaseUrl,
                secretStatus: aiSecretStatus,
            });
        }, 120);

        return () => {
            if (aiModelDiscoveryTimerRef.current !== null) {
                window.clearTimeout(aiModelDiscoveryTimerRef.current);
                aiModelDiscoveryTimerRef.current = null;
            }
        };
    }, [
        activeTab,
        aiModelDiscoveryLoading,
        aiModelDiscoveryResult,
        aiSecretStatus,
        form,
        settings,
        visible,
        watchedAiBaseUrl,
        watchedAiProviderPreset,
    ]);

    const updateActiveSectionFromScroll = useCallback(() => {
        const scrollContainer = pageScrollRef.current;
        if (!scrollContainer) {
            return;
        }

        const containerRect = scrollContainer.getBoundingClientRect();
        const activationLine = containerRect.top + (scrollContainer.clientHeight * 0.34);
        let nextActiveSection: UserOptionsSectionKey = USER_OPTIONS_SECTION_KEYS[0];

        for (const sectionKey of USER_OPTIONS_SECTION_KEYS) {
            const sectionNode = sectionRefs.current[sectionKey];
            if (!sectionNode) {
                continue;
            }

            const sectionRect = sectionNode.getBoundingClientRect();
            if (sectionRect.top <= activationLine) {
                nextActiveSection = sectionKey;
            }
        }

        setActiveTab((current) => (current === nextActiveSection ? current : nextActiveSection));
    }, []);

    const scrollToOptionsSection = useCallback((sectionKey: UserOptionsSectionKey) => {
        const scrollContainer = pageScrollRef.current;
        const sectionNode = sectionRefs.current[sectionKey];
        if (!scrollContainer || !sectionNode) {
            setActiveTab(sectionKey);
            return;
        }

        setActiveTab(sectionKey);
        if (programmaticScrollTimeoutRef.current !== null) {
            window.clearTimeout(programmaticScrollTimeoutRef.current);
        }
        programmaticScrollTimeoutRef.current = window.setTimeout(() => {
            programmaticScrollTimeoutRef.current = null;
            updateActiveSectionFromScroll();
        }, prefersReducedMotion() ? 80 : 360);

        const nextTop = Math.max(0, sectionNode.offsetTop);
        if (typeof scrollContainer.scrollTo === 'function') {
            scrollContainer.scrollTo({
                top: nextTop,
                behavior: prefersReducedMotion() ? 'auto' : 'smooth',
            });
        } else {
            scrollContainer.scrollTop = nextTop;
        }
    }, [updateActiveSectionFromScroll]);

    const handleUserOptionsScroll: React.UIEventHandler<HTMLDivElement> = useCallback((event) => {
        contentScrollbar.handleScroll(event);

        if (programmaticScrollTimeoutRef.current !== null) {
            return;
        }

        if (scrollAnimationFrameRef.current !== null) {
            window.cancelAnimationFrame(scrollAnimationFrameRef.current);
        }

        scrollAnimationFrameRef.current = window.requestAnimationFrame(() => {
            scrollAnimationFrameRef.current = null;
            updateActiveSectionFromScroll();
        });
    }, [contentScrollbar, updateActiveSectionFromScroll]);

    useEffect(() => {
        if (!visible) {
            return;
        }

        const targetSection = normalizedInitialTab;
        const frame = window.requestAnimationFrame(() => {
            scrollToOptionsSection(targetSection);
        });

        return () => window.cancelAnimationFrame(frame);
    }, [normalizedInitialTab, scrollToOptionsSection, visible]);

    const handleRefreshDeviceDiagnostics = () => {
        if (deviceDiagnosticsLoading) {
            return;
        }

        setDeviceDiagnosticsReloadToken((current) => current + 1);
    };

    const handleRemoveDevice = (deviceId: string) => {
        modal.confirm({
            ...confirmModalClassNames,
            title: '确认移除这台设备？',
            content: `移除后，这台设备需要重新登记后才能继续同步。`,
            okText: '确认移除',
            cancelText: '取消',
            okType: 'danger',
            onOk: async () => {
                try {
                    setRemovingDeviceId(deviceId);
                    await deviceDiagnosticsService.removeDevice(
                        deviceId,
                        syncShellState?.deviceId,
                    );
                    message.success(`已移除设备 ${deviceId}`);
                    setDeviceDiagnosticsReloadToken((current) => current + 1);
                } catch (error) {
                    console.error('Failed to remove device', error);
                    message.error(
                        error instanceof Error && error.message.trim()
                            ? error.message
                            : '设备移除失败',
                    );
                    throw error;
                } finally {
                    setRemovingDeviceId(null);
                }

                return undefined;
            },
        });
    };

    const handleResetCurrentDeviceRegistration = (deviceId: string) => {
        modal.confirm({
            ...confirmModalClassNames,
            title: '确认重置当前设备登记？',
            content: `重置后，本机下次手动同步会重新登记设备 ${deviceId}。`,
            okText: '确认重置',
            cancelText: '取消',
            onOk: async () => {
                try {
                    await syncManager.resetDeviceRegistration();
                    await fetchSyncShellState();
                    message.success('已重置当前设备登记，下次手动同步会自动重新注册');
                } catch (error) {
                    console.error('Failed to reset current device registration', error);
                    message.error(
                        error instanceof Error && error.message.trim()
                            ? error.message
                            : '当前设备登记重置失败',
                    );
                    throw error;
                }

                return undefined;
            },
        });
    };

    const currentDeviceWithoutCursor = getCurrentDeviceWithoutCursor(
        registeredDevices,
        syncShellState?.deviceId,
    );
    const currentDeviceMissingFromRegisteredList = Boolean(
        syncShellState?.devicePhase === 'registered'
        && !getCurrentRegisteredDevice(registeredDevices, syncShellState?.deviceId),
    );
    const remoteDeviceAheadOfCurrent = getRemoteDeviceAheadOfCurrent(
        registeredDevices,
        syncShellState?.deviceId,
    );
    const remoteDevicesWithoutCursor = getRemoteDevicesWithoutCursor(
        registeredDevices,
        syncShellState?.deviceId,
    );
    const devicesWithStaleHeartbeat = getDevicesWithStaleHeartbeat(
        registeredDevices,
        syncShellState?.deviceId,
    );

    const buildSettingsFromValues = (values: Record<string, any>): AppSettings => {
        const base = settings ?? DEFAULT_SETTINGS;
        const baseAi = {
            ...DEFAULT_AI_SETTINGS,
            ...(DEFAULT_SETTINGS.ai ?? {}),
            ...(base.ai ?? {}),
        };
        const nextAiProviderPreset = Object.prototype.hasOwnProperty.call(values, 'aiProviderPreset')
            ? values.aiProviderPreset
            : baseAi.providerPreset;
        const nextAiBaseUrl = Object.prototype.hasOwnProperty.call(values, 'aiBaseUrl')
            ? values.aiBaseUrl
            : baseAi.baseUrl;
        const nextAiModel = Object.prototype.hasOwnProperty.call(values, 'aiModel')
            ? values.aiModel
            : baseAi.model;
        const nextAiValidation = aiValidationResult && doesAIValidationMatchConfig({
            providerPreset: nextAiProviderPreset,
            baseUrl: nextAiBaseUrl,
            model: nextAiModel,
            secretVersion: aiSecretStatus?.secretVersion,
        }, aiValidationResult)
            ? aiValidationResult
            : null;
        const hasExplicitExportPath = Object.prototype.hasOwnProperty.call(values, 'exportPath');
        const exportPathValue = hasExplicitExportPath ? values.exportPath : base.general.exportPath;
        return {
            general: {
                ...base.general,
                username: values.username ?? base.general.username,
                avatar: avatarUrl,
                theme: values.theme ?? base.general.theme,
                signature: values.signature ?? base.general.signature,
                exportPath: normalizeExportDir(exportPathValue),
            },
            companion: {
                ...base.companion,
                useCustomName: values.companionUseCustomName ?? base.companion.useCustomName,
                customName: values.companionCustomName ?? base.companion.customName,
                tone: values.companionTone ?? base.companion.tone,
                nameUsage: values.companionNameUsage ?? base.companion.nameUsage,
                lateNightCare: values.companionLateNightCare ?? base.companion.lateNightCare,
                focusCare: values.companionFocusCare ?? base.companion.focusCare,
            },
            schedule: {
                ...base.schedule,
                startHour: values.startHour ?? base.schedule.startHour,
                endHour: values.endHour ?? base.schedule.endHour,
                startOfWeek: values.startOfWeek ?? base.schedule.startOfWeek,
                dayStartHour: values.dayStartHour ?? base.schedule.dayStartHour,
                timeFormat: values.timeFormat ?? base.schedule.timeFormat,
                dateFormat: values.dateFormat ?? base.schedule.dateFormat,
                dateSeparator: values.dateSeparator ?? base.schedule.dateSeparator,
            },
            focus: {
                ...base.focus,
                defaultDuration: values.defaultFocusDuration ?? base.focus.defaultDuration,
                allowManualEntry: values.allowManualFocusEntry ?? base.focus.allowManualEntry,
                pomodoro: normalizePomodoroSettings({
                    ...base.focus.pomodoro,
                    enabled: values.pomodoroEnabled ?? base.focus.pomodoro.enabled,
                    rounds: values.pomodoroRounds ?? base.focus.pomodoro.rounds,
                    sets: values.pomodoroSets ?? base.focus.pomodoro.sets,
                    shortBreakMinutes: values.pomodoroShortBreak ?? base.focus.pomodoro.shortBreakMinutes,
                    longBreakMinutes: values.pomodoroLongBreak ?? base.focus.pomodoro.longBreakMinutes,
                    autoStartNext: values.pomodoroAutoStartNext ?? base.focus.pomodoro.autoStartNext,
                }),
                sounds: {
                    ...base.focus.sounds,
                    enabled: values.focusSfxEnabled ?? base.focus.sounds.enabled ?? true,
                    volume: values.soundVolume ?? base.focus.sounds.volume,
                },
            },
            notifications: {
                ...base.notifications,
                dailySummary: {
                    ...base.notifications.dailySummary,
                    enabled: values.notifyDailySummary ?? base.notifications.dailySummary.enabled,
                    time: (values.notifyDailySummaryTime as dayjs.Dayjs | undefined)?.format('HH:mm')
                        || base.notifications.dailySummary.time,
                },
                focusReminder: {
                    ...base.notifications.focusReminder,
                    enabled: values.notifyFocusReminder ?? base.notifications.focusReminder.enabled,
                    interval: values.notifyFocusReminderInterval ?? base.notifications.focusReminder.interval,
                },
            },
            interface: {
                ...base.interface,
                showSplashScreen: values.showSplashScreen ?? base.interface.showSplashScreen,
                buttonSfxEnabled: values.buttonSfxEnabled ?? base.interface.buttonSfxEnabled ?? true,
                closeAction: values.closeAction ?? base.interface.closeAction ?? 'ask',
                colorModePref: values.colorModePref ?? base.interface.colorModePref,
                themeAccent: values.themeAccent ?? base.interface.themeAccent,
                themeTimeAuto: values.themeTimeAuto ?? base.interface.themeTimeAuto,
                uiZoomFactor: values.uiZoomFactor ?? base.interface.uiZoomFactor,
            },
            diet: {
                ...base.diet,
            },
            dailySummary: {
                ...base.dailySummary,
                sections: {
                    ...base.dailySummary.sections,
                    sleep: values.showDailySummarySleep ?? base.dailySummary.sections.sleep,
                    focus: values.showDailySummaryFocus ?? base.dailySummary.sections.focus,
                    diet: values.showDailySummaryDiet ?? base.dailySummary.sections.diet,
                    journal: values.showDailySummaryJournal ?? base.dailySummary.sections.journal,
                    tasks: values.showDailySummaryTasks ?? base.dailySummary.sections.tasks,
                    projectProgress: values.showDailySummaryProjectProgress ?? base.dailySummary.sections.projectProgress,
                    habits: values.showDailySummaryHabits ?? base.dailySummary.sections.habits,
                    tomorrowTasks: values.showDailySummaryTomorrowTasks ?? base.dailySummary.sections.tomorrowTasks,
                },
            },
            sync: {
                ...base.sync,
                serverBaseUrl: values.syncServerBaseUrl ?? base.sync.serverBaseUrl,
            },
            ai: {
                ...baseAi,
                providerPreset: nextAiProviderPreset,
                baseUrl: nextAiBaseUrl,
                model: nextAiModel,
                enableStreaming: values.aiEnableStreaming ?? baseAi.enableStreaming,
                allowWellnessWrites: values.aiAllowWellnessWrites ?? baseAi.allowWellnessWrites,
                lastValidatedAt: nextAiValidation?.testedAt ?? null,
                lastValidation: nextAiValidation,
            },
        };
    };

    const persistAIWebSearchKey = async (): Promise<void> => {
        const electronAPI = getElectronAPIWithAIStream();
        if (!electronAPI?.aiSearchSecretSave || !electronAPI?.aiSearchSecretClear) {
            return;
        }

        const requestedValue = aiWebSearchKeyDraft.trim();
        try {
            setAiWebSearchKeySaving(true);
            const nextStatus = requestedValue
                ? await electronAPI.aiSearchSecretSave(requestedValue) as { hasKey: boolean }
                : await electronAPI.aiSearchSecretClear() as { hasKey: boolean };
            setAiWebSearchKeyStatus(Boolean(nextStatus?.hasKey));
            setAiWebSearchKeyDraft('');
            message.success(requestedValue ? '联网搜索密钥已保存' : '联网搜索密钥已清除');
        } catch (error) {
            console.error('Failed to persist web search key', error);
            message.error(
                error instanceof Error && error.message.trim()
                    ? error.message
                    : '联网搜索密钥保存失败',
            );
        } finally {
            setAiWebSearchKeySaving(false);
        }
    };

    const persistAIWebSearchConfig = async (values: Record<string, unknown>): Promise<void> => {
        const electronAPI = getElectronAPIWithAIStream();
        if (!electronAPI?.aiWebSearchSaveConfig) {
            return;
        }

        const config: AIWebSearchSettingsConfig = {
            enabled: values.aiWebSearchEnabled === true,
            provider: values.aiWebSearchProvider === 'native' ? 'native' : 'tavily',
            ...(typeof values.aiWebSearchEndpoint === 'string' && values.aiWebSearchEndpoint.trim()
                ? { endpoint: values.aiWebSearchEndpoint.trim() }
                : {}),
        };
        try {
            await electronAPI.aiWebSearchSaveConfig(config);
        } catch (error) {
            console.error('Failed to save web search config', error);
            message.error('联网搜索配置保存失败');
        }
    };

    const handleSave = async (): Promise<boolean> => {
        try {
            await flushAiApiKeyPersist();
            await form.validateFields();
            if (!settings) {
                message.warning('设置加载中，请稍后重试');
                return false;
            }

            const values = form.getFieldsValue(true);
            const newSettings = buildSettingsFromValues(values);
            await persistAIWebSearchConfig(values as Record<string, unknown>);
            const result = await saveSettings(newSettings);
            setSettings(result.settings);
            form.setFieldValue('exportPath', normalizeExportDir(result.settings.general.exportPath));
            form.setFieldValue('syncServerBaseUrl', result.settings.sync.serverBaseUrl);
            form.setFieldValue('aiProviderPreset', result.settings.ai.providerPreset);
            form.setFieldValue('aiBaseUrl', result.settings.ai.baseUrl);
            form.setFieldValue('aiModel', result.settings.ai.model);
            form.setFieldValue('aiEnableStreaming', result.settings.ai.enableStreaming);
            form.setFieldValue('aiAllowWellnessWrites', result.settings.ai.allowWellnessWrites);
            setAiValidationResult(result.settings.ai.lastValidation ?? null);
            await fetchSyncShellState();
            message.success('设置已保存');
            onClose();
            return true;
        } catch (error) {
            console.error('Save failed', error);
            message.error('保存失败，请检查输入');
            return false;
        }
    };

    const finalizeClose = () => {
        void flushAiApiKeyPersist().finally(() => onClose());
    };

    const confirmBeforeClose = () => {
        if (!form.isFieldsTouched(true)) {
            return true;
        }

        return typeof window === 'undefined'
            ? true
            : window.confirm('尚未保存修改，是否直接关闭？');
    };

    const handleRequestClose = () => {
        if (confirmBeforeClose()) {
            finalizeClose();
        }
    };

    const handleAiProviderPresetChange = (
        nextProviderPreset: AIProviderPreset,
        nextBaseUrl?: string,
    ) => {
        aiModelDiscoverySkipNextEffectRef.current = true;
        resetAiModelDiscoveryState();
        invalidateAiValidationState();

        if (aiSecretStatus?.hasKey && nextBaseUrl?.trim()) {
            discoverAiModels({
                providerPreset: nextProviderPreset,
                baseUrl: nextBaseUrl,
            });
        }
    };

    const handleAiBaseUrlCommit = () => {
        discoverAiModels();
    };

    const handleValidateAiConnection = () => {
        if (aiValidationLoading) {
            return;
        }

        void (async () => {
            try {
                setAiValidationLoading(true);
                const values = form.getFieldsValue(true);
                const result = await aiConnectionValidationService.validateConnection({
                    providerPreset: values.aiProviderPreset ?? DEFAULT_AI_SETTINGS.providerPreset,
                    baseUrl: values.aiBaseUrl,
                    model: values.aiModel,
                });

                setAiValidationResult(result);
                if (result.ok) {
                    message.success(result.message);
                } else {
                    message.warning(result.error?.message ?? result.message);
                }
            } catch (error) {
                console.error('Failed to validate AI connection', error);
                const fallbackResult: AIConnectionValidationResult = {
                    ok: false,
                    providerPreset: form.getFieldValue('aiProviderPreset') ?? DEFAULT_AI_SETTINGS.providerPreset,
                    providerKind: 'openai-compatible',
                    normalizedBaseUrl: typeof form.getFieldValue('aiBaseUrl') === 'string'
                        ? form.getFieldValue('aiBaseUrl').trim().replace(/\/+$/, '')
                        : '',
                    normalizedModel: typeof form.getFieldValue('aiModel') === 'string'
                        ? form.getFieldValue('aiModel').trim()
                        : '',
                    secretVersion: aiSecretStatus?.secretVersion ?? 0,
                    surface: 'responses',
                    readiness: 'red',
                    capabilities: {
                        structuredOutputs: false,
                        toolCalling: false,
                        streaming: false,
                        multiTurn: false,
                        chineseStable: false,
                    },
                    testedAt: new Date().toISOString(),
                    latencyMs: 0,
                    message: '连接失败',
                    error: {
                        code: 'unknown',
                        retryable: false,
                        message: error instanceof Error && error.message.trim()
                            ? error.message
                            : '连接测试失败',
                    },
                };

                setAiValidationResult(fallbackResult);
                message.error(fallbackResult.error?.message ?? fallbackResult.message);
            } finally {
                setAiValidationLoading(false);
            }
        })();
    };

    const handleAvatarUpload: UploadProps['beforeUpload'] = (file) => {
        const reader = new FileReader();
        reader.readAsDataURL(file);
        reader.onload = () => {
            const base64 = reader.result as string;
            setAvatarUrl(base64);
        };
        return false;
    };

    const handleExport = async () => {
        try {
            const data = await getDB();
            const json = JSON.stringify(data, null, 2);
            const blob = new Blob([json], { type: 'application/json' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `lifemanager-backup-${dayjs().format('YYYYMMDD-HHmmss')}.json`;
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            URL.revokeObjectURL(url);
            message.success('数据导出成功');
        } catch (error) {
            message.error('数据导出失败');
        }
    };

    const handleImport: UploadProps['beforeUpload'] = (file) => {
        const reader = new FileReader();
        reader.onload = async (e) => {
            try {
                const content = e.target?.result as string;
                const data = JSON.parse(content) as DBData;

                if (!Array.isArray(data.tasks) || !Array.isArray(data.habits)) {
                    throw new Error('Invalid data format');
                }

                modal.confirm({
                    ...confirmModalClassNames,
                    title: '确认导入数据？',
                    content: '导入会覆盖当前已有数据，建议先导出一次备份。',
                    okText: '确认导入',
                    cancelText: '取消',
                    okType: 'danger',
                    onOk: async () => {
                        await replaceAllData(data);
                        message.success('数据导入成功，页面即将刷新');
                        setTimeout(() => window.location.reload(), 1500);
                    },
                });
            } catch (error) {
                message.error('文件解析失败，请确认这是有效的备份文件');
            }
        };
        reader.readAsText(file);
        return false;
    };

    const handleClearData = () => {
        let confirmText = '';
        const confirmModal = modal.confirm({
            ...confirmModalClassNames,
            title: '危险操作：清除所有数据',
            content: (
                <div>
                    <div>这会永久删除任务、习惯、专注记录、总结内容等本地数据。</div>
                    <div style={{ marginTop: 8 }}>请输入“删除”以继续，设置会被保留。</div>
                    <div style={{ marginTop: 12 }}>
                        <DSInput
                            autoFocus
                            placeholder="删除"
                            onChange={(e) => {
                                confirmText = e.target.value;
                                confirmModal.update({ okButtonProps: { disabled: confirmText.trim() !== '删除' } });
                            }}
                        />
                    </div>
                </div>
            ),
            okText: '清除数据',
            okType: 'danger',
            cancelText: '取消',
            onOk: async () => {
                if (confirmText.trim() !== '删除') {
                    message.error('请输入“删除”确认');
                    throw new Error('删除确认必填');
                }
                await clearAllData({ keepSettings: true });
                localStorage.removeItem('customBackgrounds');
                localStorage.removeItem('customNoises');
                localStorage.removeItem('focusSettings');

                message.success('所有本地数据已清除');
                setTimeout(() => window.location.reload(), 1000);
            },
        });
        confirmModal.update({ okButtonProps: { disabled: true } });
    };

    const handleSelectExportPath = async () => {
        if (!window.electronAPI?.selectMedia) {
            message.warning('此功能仅在桌面端可用');
            return;
        }

        try {
            const res = await window.electronAPI.selectMedia({ mode: 'folder' });
            const dir = getSelectedDirFromMediaSelect(res);
            if (dir) {
                form.setFieldsValue({ exportPath: dir });
            }
        } catch (error) {
            console.error('Failed to select export directory', error);
            message.error('导出路径选择失败');
        }
    };

    const handleToggleSyncEnabled = async (checked: boolean) => {
        try {
            await syncManager.setSyncEnabled(checked);
            await fetchSyncShellState();
            message.success(checked ? '已开启同步开关' : '已关闭同步开关');
        } catch (error) {
            console.error('Failed to update sync switch', error);
            message.error('同步开关更新失败');
        }
    };

    const handleManualSync = () => {
        if (syncing) {
            return;
        }

        void (async () => {
            try {
                setSyncing(true);
                const result = await syncManager.syncNow();
                await fetchSyncShellState();
                message.success(
                    `同步完成：推送 ${result.pushedCount} 条，拉取 ${result.pulledCount} 条，应用 ${result.appliedCount} 条`,
                );
            } catch (error) {
                console.error('Manual sync failed', error);
                const errorMessage =
                    error instanceof Error && error.message.trim()
                        ? error.message
                        : '手动同步失败';
                message.error(errorMessage);
            } finally {
                setSyncing(false);
            }
        })();
    };

    const handleImportAuthSession = () => {
        if (authActionLoading) {
            return;
        }

        void (async () => {
            try {
                setAuthActionLoading(true);
                const authSessionInput = parseAuthSessionInput(authSessionDraft);
                await authSessionStore.save(authSessionInput);
                await fetchSyncShellState();
                setAuthSessionDraft('');
                message.success('登录态已导入');
            } catch (error) {
                console.error('Failed to import auth session', error);
                message.error(
                    error instanceof Error && error.message.trim()
                        ? error.message
                        : '登录态导入失败',
                );
            } finally {
                setAuthActionLoading(false);
            }
        })();
    };

    const handleClearAuthSession = () => {
        if (authActionLoading || syncShellState?.authPhase === 'empty') {
            return;
        }

        void (async () => {
            try {
                setAuthActionLoading(true);
                await authSessionStore.clear();
                await fetchSyncShellState();
                setAuthSessionDraft('');
                message.success('登录态已清除');
            } catch (error) {
                console.error('Failed to clear auth session', error);
                message.error(
                    error instanceof Error && error.message.trim()
                        ? error.message
                        : '登录态清除失败',
                );
            } finally {
                setAuthActionLoading(false);
            }
        })();
    };

    const sections: Array<{
        key: UserOptionsSectionKey;
        label: React.ReactNode;
        children: React.ReactNode;
    }> = [
        {
            key: 'profile',
            label: (
                <span>
                    <FigmaIcon name="user" size={14} />
                    基础设置
                </span>
            ),
            children: (
                <>
                    <Title level={4} style={sectionTitleStyle}>基础设置</Title>
                    <div className="user-options-paper__card-stack">
                        <section className="user-options-paper__section-card">
                                <Title level={5} style={{ marginTop: 0 }}>昵称与签名</Title>
                                <div className="user-options-paper__profile-block">
                                    <Upload
                                        name="avatar"
                                        showUploadList={false}
                                        beforeUpload={handleAvatarUpload}
                                        accept="image/*"
                                    >
                                        <div style={{ position: 'relative', cursor: 'pointer' }}>
                                            <DSAvatar
                                                variant="image"
                                                size="large"
                                                src={avatarUrl || DEFAULT_AVATAR}
                                                style={{ width: 72, height: 72, backgroundColor: 'var(--lm-ds-theme-base)' }}
                                            />
                                            <div className="user-options-paper__avatar-badge">
                                                <FigmaIcon name="settings" size={12} style={{ color: 'var(--lm-ds-label-secondary)' }} />
                                            </div>
                                        </div>
                                    </Upload>
                                    <div style={{ flex: '1 1 260px', minWidth: 0 }}>
                                        <Form.Item name="username" label="昵称" style={{ marginBottom: 12 }}>
                                            <DSInput placeholder="你的称呼" maxLength={20} />
                                        </Form.Item>
                                        <Form.Item name="signature" label="签名" style={{ marginBottom: 0 }}>
                                            <SignatureInput placeholder="一句短签名" maxLength={40} />
                                        </Form.Item>
                                    </div>
                                </div>
                        </section>

                        <section className="user-options-paper__section-card">
                                <Title level={5} style={{ marginTop: 0 }}>称呼</Title>
                                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 16 }}>
                                    <Form.Item name="companionTone" label="风格">
                                        <Select classNames={selectClassNames}>
                                            <Option value="gentle">温柔</Option>
                                            <Option value="calm">克制</Option>
                                            <Option value="light">轻松</Option>
                                        </Select>
                                    </Form.Item>
                                    <Form.Item name="companionNameUsage" label="称呼频率">
                                        <Select classNames={selectClassNames}>
                                            <Option value="balanced">自然</Option>
                                            <Option value="always">经常</Option>
                                            <Option value="minimal">尽量少</Option>
                                        </Select>
                                    </Form.Item>
                                </div>
                                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 16 }}>
                                    <Form.Item name="companionUseCustomName" label="自定义称呼" valuePropName="checked">
                                        <DSSwitch />
                                    </Form.Item>
                                    <Form.Item name="companionLateNightCare" label="深夜提醒" valuePropName="checked">
                                        <DSSwitch />
                                    </Form.Item>
                                    <Form.Item name="companionFocusCare" label="专注鼓励" valuePropName="checked">
                                        <DSSwitch />
                                    </Form.Item>
                                </div>
                                <Form.Item shouldUpdate={(prev, curr) => prev.companionUseCustomName !== curr.companionUseCustomName} noStyle>
                                    {({ getFieldValue }) => getFieldValue('companionUseCustomName') ? (
                                        <Form.Item name="companionCustomName" label="自定义名称" style={{ marginTop: 4 }}>
                                            <DSInput placeholder="例如：小满" maxLength={20} />
                                        </Form.Item>
                                    ) : null}
                                </Form.Item>
                        </section>

                        <section className="user-options-paper__section-card">
                                <Title level={5} style={{ marginTop: 0 }}>界面</Title>
                                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 16 }}>
                                    <Form.Item name="closeAction" label="关闭窗口时">
                                        <Select classNames={selectClassNames}>
                                            <Option value="ask">每次询问</Option>
                                            <Option value="quit">直接退出</Option>
                                            <Option value="tray">隐藏到系统托盘</Option>
                                        </Select>
                                    </Form.Item>
                                    <Form.Item name="buttonSfxEnabled" label="按钮提示音" valuePropName="checked">
                                        <DSSwitch />
                                    </Form.Item>
                                </div>
                        </section>
                    </div>
                </>
            ),
        },
        {
            key: 'display',
            label: (
                <span>
                    <FigmaIcon name="palette" size={14} />
                    显示设置
                </span>
            ),
            children: (
                <Suspense fallback={null}>
                    <UserOptionsDisplayTab
                        form={form}
                        sectionTitleStyle={sectionTitleStyle}
                        enableDailySummaryDrag={activeTab === 'display' || normalizedInitialTab === 'display'}
                    />
                </Suspense>
            ),
        },
        {
            key: 'schedule',
            label: (
                <span>
                    <FigmaIcon name="calendar" size={14} />
                    时间设置
                </span>
            ),
            children: (
                <>
                    <Title level={4} style={sectionTitleStyle}>时间设置</Title>
                    <div className="user-options-paper__card-stack">
                        <section className="user-options-paper__section-card">
                                <Title level={5} style={{ marginTop: 0 }}>周历显示范围</Title>
                                <div className="user-options-paper__form-grid user-options-paper__form-grid--two">
                                    <Form.Item name="startHour" label="开始时间">
                                        <Select classNames={selectClassNames}>
                                            {Array.from({ length: 12 }, (_, i) => (
                                                <Option key={i} value={i}>{i.toString().padStart(2, '0')}:00</Option>
                                            ))}
                                        </Select>
                                    </Form.Item>
                                    <Form.Item name="endHour" label="结束时间">
                                        <Select classNames={selectClassNames}>
                                            {Array.from({ length: 13 }, (_, i) => (
                                                <Option key={i + 12} value={i + 12}>{(i + 12).toString().padStart(2, '0')}:00</Option>
                                            ))}
                                        </Select>
                                    </Form.Item>
                                </div>
                        </section>

                        <section className="user-options-paper__section-card">
                                <Title level={5} style={{ marginTop: 0 }}>日期与时间格式</Title>
                                <div className="user-options-paper__form-grid">
                                    <Form.Item name="startOfWeek" label="周起始">
                                        <Select classNames={selectClassNames}>
                                            <Option value={1}>周一</Option>
                                            <Option value={0}>周日</Option>
                                        </Select>
                                    </Form.Item>
                                    <Form.Item name="dayStartHour" label="新的一天">
                                        <Select classNames={selectClassNames}>
                                            {Array.from({ length: 13 }, (_, i) => (
                                                <Option key={i} value={i}>{i.toString().padStart(2, '0')}:00</Option>
                                            ))}
                                        </Select>
                                    </Form.Item>
                                    <Form.Item name="timeFormat" label="时间制">
                                        <Select classNames={selectClassNames}>
                                            <Option value="24h">24 小时制</Option>
                                            <Option value="12h">12 小时制</Option>
                                        </Select>
                                    </Form.Item>
                                    <Form.Item name="dateFormat" label="日期格式">
                                        <Select classNames={selectClassNames}>
                                            <Option value="YYYY-MM-DD">YYYY-MM-DD</Option>
                                            <Option value="YYYY年MM月DD日">YYYY年MM月DD日</Option>
                                            <Option value="MM/DD/YYYY">MM/DD/YYYY</Option>
                                            <Option value="DD.MM.YYYY">DD.MM.YYYY</Option>
                                        </Select>
                                    </Form.Item>
                                    <Form.Item name="dateSeparator" label="日期分隔符">
                                        <Select classNames={selectClassNames}>
                                            <Option value="-">-</Option>
                                            <Option value="/">/</Option>
                                            <Option value=".">.</Option>
                                        </Select>
                                    </Form.Item>
                                </div>
                        </section>

                        <section className="user-options-paper__section-card">
                                <Title level={5} style={{ marginTop: 0 }}>提醒</Title>
                                <div className="user-options-paper__form-grid">
                                    <Form.Item name="notifyDailySummary" label="每日总结提醒" valuePropName="checked">
                                        <DSSwitch />
                                    </Form.Item>
                                    <Form.Item shouldUpdate={(prev, curr) => prev.notifyDailySummary !== curr.notifyDailySummary} noStyle>
                                        {({ getFieldValue }) => getFieldValue('notifyDailySummary') ? (
                                            <Form.Item name="notifyDailySummaryTime" label="提醒时间" style={{ marginBottom: 0 }}>
                                                <TimePicker
                                                    format="HH:mm"
                                                    style={{ width: '100%' }}
                                                    classNames={timePickerClassNames}
                                                />
                                            </Form.Item>
                                        ) : null}
                                    </Form.Item>
                                    <Form.Item name="notifyFocusReminder" label="专注休息提醒" valuePropName="checked">
                                        <DSSwitch />
                                    </Form.Item>
                                    <Form.Item shouldUpdate={(prev, curr) => prev.notifyFocusReminder !== curr.notifyFocusReminder} noStyle>
                                        {({ getFieldValue }) => getFieldValue('notifyFocusReminder') ? (
                                            <Form.Item label="提醒间隔" style={{ marginBottom: 0 }}>
                                                <Space size={8} align="center">
                                                    <Form.Item name="notifyFocusReminderInterval" noStyle>
                                                        <InputNumber min={60} step={30} style={{ width: 120, height: 32 }} />
                                                    </Form.Item>
                                                    <span style={{ color: 'var(--lm-ds-label-secondary)', whiteSpace: 'nowrap' }}>分钟</span>
                                                </Space>
                                            </Form.Item>
                                        ) : null}
                                    </Form.Item>
                                </div>
                        </section>
                    </div>
                </>
            ),
        },
        {
            key: 'focus',
            label: (
                <span>
                    <FigmaIcon name="clock-circle" size={14} />
                    专注设置
                </span>
            ),
            children: (
                <Suspense fallback={null}>
                    <UserOptionsFocusTab
                        form={form}
                        sectionTitleStyle={sectionTitleStyle}
                    />
                </Suspense>
            ),
        },
        {
            key: 'ai',
            label: (
                <span>
                    <FigmaIcon name="assistant" size={14} />
                    AI 助手
                </span>
            ),
            children: (
                <Suspense fallback={null}>
                    <UserOptionsAiTab
                        form={form}
                        sectionTitleStyle={sectionTitleStyle}
                        aiSecretStatus={aiSecretStatus}
                        aiKeyDraft={aiKeyDraft}
                        aiValidationLoading={aiValidationLoading}
                        aiValidationResult={aiValidationResult}
                        aiModelDiscoveryLoading={aiModelDiscoveryLoading}
                        aiModelDiscoveryResult={aiModelDiscoveryResult}
                        onAiKeyDraftChange={handleAiKeyDraftChange}
                        onValidateAiConnection={handleValidateAiConnection}
                        onAiProviderPresetChange={handleAiProviderPresetChange}
                        onAiBaseUrlCommit={handleAiBaseUrlCommit}
                        onAiKeyBlur={handleAiKeyBlur}
                        onAiKeyPressEnter={handleAiKeyPressEnter}
                    />
                    <section
                        aria-label="联网搜索设置"
                        data-testid="ai-web-search-settings"
                        style={{
                            marginTop: 24,
                            paddingTop: 16,
                            borderTop: '1px solid var(--lm-ds-border-separator)',
                        }}
                    >
                        <h3 style={sectionTitleStyle}>联网搜索</h3>
                        <Form.Item
                            name="aiWebSearchEnabled"
                            label="启用联网搜索"
                            valuePropName="checked"
                            extra="开启后「联网增强」开启的对话会调用外部搜索服务；关闭时只使用本地记录。"
                        >
                            <DSSwitch aria-label="启用联网搜索" data-testid="ai-web-search-enabled" />
                        </Form.Item>
                        <Form.Item name="aiWebSearchProvider" label="搜索路径">
                            <Select
                                aria-label="搜索路径"
                                data-testid="ai-web-search-provider"
                                classNames={selectClassNames}
                            >
                                <Option value="tavily">Tavily 搜索服务</Option>
                                <Option value="native">模型原生搜索（尚未接入，选择后搜索会提示不可用）</Option>
                            </Select>
                        </Form.Item>
                        <Form.Item
                            name="aiWebSearchEndpoint"
                            label="Tavily 接口地址"
                            extra="留空使用默认地址 https://api.tavily.com/search。"
                        >
                            <DSInput
                                aria-label="Tavily 接口地址"
                                placeholder="https://api.tavily.com/search"
                                allowClear
                            />
                        </Form.Item>
                        <Form.Item
                            label="Tavily API Key"
                            extra={
                                aiWebSearchKeyStatus === null
                                    ? '密钥只保存在本机加密存储，不会进入云同步。'
                                    : (aiWebSearchKeyStatus
                                        ? '已保存密钥（只保存在本机加密存储）。输入新密钥后点击保存可更换。'
                                        : '尚未保存密钥；未保存密钥时联网搜索不可用。')
                            }
                        >
                            <Space size={8} style={{ width: '100%' }} orientation="vertical">
                                <DSInput
                                    type={showWebSearchKey ? 'text' : 'password'}
                                    aria-label="Tavily API Key"
                                    data-testid="ai-web-search-key"
                                    value={aiWebSearchKeyDraft}
                                    onChange={(event) => setAiWebSearchKeyDraft(event.target.value)}
                                    placeholder={aiWebSearchKeyStatus ? '已保存（输入新值可更换）' : '输入 Tavily API Key'}
                                    autoComplete="new-password"
                                    suffix={(
                                        <DSGhostButton
                                            iconOnly
                                            size="sm"
                                            icon={showWebSearchKey ? 'eye-off' : 'eye'}
                                            aria-label={showWebSearchKey ? '隐藏 Tavily API Key' : '显示 Tavily API Key'}
                                            onClick={() => setShowWebSearchKey((prev) => !prev)}
                                        />
                                    )}
                                />
                                <DSButton
                                    intent="solid"
                                    mode="outlined"
                                    data-testid="ai-web-search-key-save"
                                    onClick={() => void persistAIWebSearchKey()}
                                    loading={aiWebSearchKeySaving}
                                    disabled={aiWebSearchKeyStatus === null}
                                >
                                    保存密钥 / 清除（留空即清除）
                                </DSButton>
                            </Space>
                        </Form.Item>
                    </section>
                </Suspense>
            ),
        },
        {
            key: 'data',
            label: (
                <span>
                    <FigmaIcon name="database" size={14} />
                    数据设置
                </span>
            ),
            children: (
                <Suspense fallback={null}>
                    <UserOptionsDataTab
                        form={form}
                        onSelectExportPath={handleSelectExportPath}
                        onExport={handleExport}
                        onImport={handleImport}
                        onClearData={handleClearData}
                    />
                </Suspense>
            ),
        },
        {
            key: 'about',
            label: (
                <span>
                    <FigmaIcon name="info" size={14} />
                    关于与版本
                </span>
            ),
            children: (
                <Suspense fallback={null}>
                    <UserOptionsAboutTab
                        appIconUrl={appIconUrl}
                        appVersion={appVersion}
                        coreSpirit={coreSpirit}
                    />
                </Suspense>
            ),
        },
    ];

    return (
        <PaperModal
            open={visible}
            title="用户选项"
            subtitle="个人资料、显示、时间、专注、AI 与数据设置"
            onBeforeClose={confirmBeforeClose}
            onClose={finalizeClose}
            kind="form"
            size="wide"
            width="min(960px, calc(100vw - 48px))"
            fixedFooter
            bodyClassName="user-options-paper settings-paper"
            dataTestId="user-options-paper-shell"
            maskClosable={false}
            footer={[
                <DSButton key="close" intent="solid" mode="secondary" onClick={handleRequestClose}>
                    关闭
                </DSButton>,
                <DSButton
                    key="save"
                    intent="themed"
                    mode="primary"
                    aria-label="保存设置"
                    onClick={() => void handleSave()}
                    disabled={loading || !settings}
                >
                    保存设置
                </DSButton>,
            ]}
        >
            <Form form={form} layout="vertical" className="user-options-paper__form" component={false}>
                <div className="user-options-tabs user-options-paper__layout">
                    <nav
                        className="user-options-paper__section-nav"
                        role="tablist"
                        aria-label="用户选项分区"
                    >
                        {sections.map((section) => (
                            <button
                                key={section.key}
                                id={`user-options-tab-${section.key}`}
                                type="button"
                                role="tab"
                                aria-selected={activeTab === section.key}
                                aria-controls={`user-options-section-${section.key}`}
                                className={`user-options-paper__section-nav-item${
                                    activeTab === section.key ? ' is-active' : ''
                                }`}
                                onClick={() => scrollToOptionsSection(section.key)}
                            >
                                {section.label}
                            </button>
                        ))}
                    </nav>

                    <div
                        ref={pageScrollRef}
                        className={pageScrollClassName}
                        onScroll={handleUserOptionsScroll}
                        data-testid="user-options-continuous-scroll"
                    >
                        <div className="user-options-paper__sections">
                            {sections.map((section) => (
                                <section
                                    key={section.key}
                                    ref={(node) => {
                                        sectionRefs.current[section.key] = node;
                                    }}
                                    id={`user-options-section-${section.key}`}
                                    role="tabpanel"
                                    aria-labelledby={`user-options-tab-${section.key}`}
                                    data-user-options-section={section.key}
                                    className="user-options-paper__section"
                                >
                                    {section.children}
                                </section>
                            ))}
                        </div>
                    </div>
                </div>
            </Form>
        </PaperModal>
    );
};

export default UserOptionsModalContent;
