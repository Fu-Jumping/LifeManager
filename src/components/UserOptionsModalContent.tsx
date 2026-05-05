import React, { Suspense, lazy, useEffect, useRef, useState } from 'react';
import {
    Modal,
    Tabs,
    Form,
    Input,
    Select,
    Switch,
    Button,
    Upload,
    Avatar,
    Space,
    Typography,
    Divider,
    Alert,
    App,
} from 'antd';
import {
    UserOutlined,
    CalendarOutlined,
    DatabaseOutlined,
    InfoCircleOutlined,
    SettingOutlined,
    ClockCircleOutlined,
    BellOutlined,
    HeartOutlined,
    BgColorsOutlined,
    CloudSyncOutlined,
    AppstoreOutlined,
    RobotOutlined,
} from '@ant-design/icons';
import type { UploadProps } from 'antd';
import dayjs from 'dayjs';
import { clearAllData, DEFAULT_SETTINGS, getDB, normalizeSettings, replaceAllData } from '../services/db';
import { saveSettings } from '../commands/settings';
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
import {
    deviceDiagnosticsService,
    type RegisteredDeviceDiagnostics,
} from '../services/deviceDiagnostics';

const { Title, Text, Paragraph } = Typography;
const { Option } = Select;

const UserOptionsSyncTab = lazy(() => import('./settings/UserOptionsSyncTab'));
const UserOptionsDataTab = lazy(() => import('./settings/UserOptionsDataTab'));
const UserOptionsAboutTab = lazy(() => import('./settings/UserOptionsAboutTab'));
const UserOptionsCompanionTab = lazy(() => import('./settings/UserOptionsCompanionTab'));
const UserOptionsFocusTab = lazy(() => import('./settings/UserOptionsFocusTab'));
const UserOptionsNotificationsTab = lazy(() => import('./settings/UserOptionsNotificationsTab'));
const UserOptionsDailySummaryTab = lazy(() => import('./settings/UserOptionsDailySummaryTab'));
const UserOptionsAiTab = lazy(() => import('./settings/UserOptionsAiTab'));

interface UserOptionsModalProps {
    visible: boolean;
    onClose: () => void;
    initialTab?: string;
}

const USER_OPTIONS_MODAL_TOP_OFFSET = 24;
const USER_OPTIONS_MODAL_BODY_MAX_HEIGHT = 640;
const USER_OPTIONS_MODAL_BODY_HEIGHT = 'calc(100vh - 192px)';

const tabContentStyle: React.CSSProperties = {
    padding: '0 20px 8px',
    flex: 1,
    minHeight: 0,
    overflowY: 'auto',
};

const sectionTitleStyle: React.CSSProperties = {
    color: 'var(--color-text-main)',
    marginTop: 0,
    marginBottom: 16,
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

const UserOptionsModalContent: React.FC<UserOptionsModalProps> = ({ visible, onClose, initialTab = 'profile' }) => {
    const { message, modal } = App.useApp();
    const [activeTab, setActiveTab] = useState(initialTab);
    const [settings, setSettings] = useState<AppSettings | null>(null);
    const [loading, setLoading] = useState(false);
    const [form] = Form.useForm();
    const coreSpirit = useCoreSpirit();
    const [avatarUrl, setAvatarUrl] = useState<string | undefined>(undefined);
    const [appVersion, setAppVersion] = useState<string>('2.2.0');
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
    const [aiKeyDraft, setAiKeyDraft] = useState('');
    const [aiValidationLoading, setAiValidationLoading] = useState(false);
    const [aiValidationResult, setAiValidationResult] = useState<AIConnectionValidationResult | null>(null);
    const [aiModelDiscoveryLoading, setAiModelDiscoveryLoading] = useState(false);
    const [aiModelDiscoveryResult, setAiModelDiscoveryResult] = useState<AIModelDiscoveryResult | null>(null);
    const aiModelDiscoveryRequestIdRef = useRef(0);
    const aiModelDiscoveryHandledKeyRef = useRef<string | null>(null);
    const aiModelDiscoverySkipNextEffectRef = useRef(false);
    const watchedAiProviderPreset = Form.useWatch('aiProviderPreset', form);
    const watchedAiBaseUrl = Form.useWatch('aiBaseUrl', form);
    const watchedAiModel = Form.useWatch('aiModel', form);

    useEffect(() => {
        if (visible) {
            setActiveTab(initialTab);
            void fetchSettings();
            void fetchSyncShellState();
            void fetchAISecretStatus();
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
            setAiValidationLoading(false);
            setAiValidationResult(null);
            aiModelDiscoveryRequestIdRef.current += 1;
            aiModelDiscoveryHandledKeyRef.current = null;
            aiModelDiscoverySkipNextEffectRef.current = false;
            setAiModelDiscoveryLoading(false);
            setAiModelDiscoveryResult(null);
        }
    }, [visible, initialTab, form]);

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
                    ...DEFAULT_SETTINGS.ai,
                    ...(currentSettings.ai ?? {}),
                };

                setSettings(currentSettings);
                setAiValidationResult(currentAiSettings.lastValidation ?? null);
                setAvatarUrl(currentSettings.general.avatar);

                form.setFieldsValue({
                    username: currentSettings.general.username,
                    signature: currentSettings.general.signature,
                    theme: currentSettings.general.theme,
                    exportPath: normalizeExportDir(currentSettings.general.exportPath),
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
        if (!window.electronAPI?.aiSecretReadStatus) {
            setAiSecretStatus(null);
            return;
        }

        try {
            setAiSecretLoading(true);
            const nextStatus = await aiSecretStore.readStatus();
            setAiSecretStatus(nextStatus);
        } catch (error) {
            console.error('Failed to load AI secret status', error);
            setAiSecretStatus(null);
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
        const providerPreset = overrides.providerPreset
            ?? (form.getFieldValue('aiProviderPreset') as AIProviderPreset | undefined)
            ?? DEFAULT_SETTINGS.ai.providerPreset;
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

        const normalizedBaseUrl = typeof watchedAiBaseUrl === 'string'
            ? watchedAiBaseUrl.trim()
            : '';

        if (!normalizedBaseUrl) {
            return;
        }

        const handledKey = getAiModelDiscoveryHandledKey(
            (watchedAiProviderPreset as AIProviderPreset | undefined)
                ?? DEFAULT_SETTINGS.ai.providerPreset,
            normalizedBaseUrl,
        );
        if (aiModelDiscoveryHandledKeyRef.current === handledKey) {
            return;
        }

        discoverAiModels({
            providerPreset: (watchedAiProviderPreset as AIProviderPreset | undefined)
                ?? DEFAULT_SETTINGS.ai.providerPreset,
            baseUrl: watchedAiBaseUrl,
            secretStatus: aiSecretStatus,
        });
    }, [
        activeTab,
        aiModelDiscoveryLoading,
        aiModelDiscoveryResult,
        aiSecretStatus,
        visible,
        watchedAiBaseUrl,
        watchedAiProviderPreset,
    ]);

    const handleRefreshDeviceDiagnostics = () => {
        if (deviceDiagnosticsLoading) {
            return;
        }

        setDeviceDiagnosticsReloadToken((current) => current + 1);
    };

    const handleRemoveDevice = (deviceId: string) => {
        modal.confirm({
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
            ...DEFAULT_SETTINGS.ai,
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

    const handleSave = async (): Promise<boolean> => {
        try {
            await form.validateFields();
            if (!settings) {
                message.warning('设置加载中，请稍后重试');
                return false;
            }

            const values = form.getFieldsValue(true);
            const newSettings = buildSettingsFromValues(values);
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

    const handleRequestClose = () => {
        if (!form.isFieldsTouched(true)) {
            onClose();
            return;
        }
        modal.confirm({
            title: '尚未保存修改',
            content: '要先保存这次修改再关闭吗？',
            okText: '保存并关闭',
            cancelText: '直接关闭',
            closable: true,
            maskClosable: true,
            onOk: async () => {
                const ok = await handleSave();
                if (!ok) return Promise.reject();
                return undefined;
            },
            onCancel: () => onClose(),
        });
    };

    const handleSaveAiApiKey = () => {
        if (aiSecretLoading) {
            return;
        }

        void (async () => {
            try {
                setAiSecretLoading(true);
                const nextStatus = await aiSecretStore.save(aiKeyDraft);
                setAiSecretStatus(nextStatus);
                setAiValidationResult(null);
                form.setFieldValue('aiLastValidatedAt', null);
                setAiKeyDraft('');
                resetAiModelDiscoveryState();
                if (nextStatus.hasKey) {
                    discoverAiModels({ secretStatus: nextStatus });
                }
                message.success('AI API Key 已保存到本机');
            } catch (error) {
                console.error('Failed to save AI API key', error);
                message.error(
                    error instanceof Error && error.message.trim()
                        ? error.message
                        : 'AI API Key 保存失败',
                );
            } finally {
                setAiSecretLoading(false);
            }
        })();
    };

    const handleClearAiApiKey = () => {
        if (aiSecretLoading || !aiSecretStatus?.hasKey) {
            return;
        }

        void (async () => {
            try {
                setAiSecretLoading(true);
                const nextStatus = await aiSecretStore.clear();
                setAiSecretStatus(nextStatus);
                setAiValidationResult(null);
                form.setFieldValue('aiLastValidatedAt', null);
                setAiKeyDraft('');
                resetAiModelDiscoveryState();
                message.success('AI API Key 已从本机清除');
            } catch (error) {
                console.error('Failed to clear AI API key', error);
                message.error(
                    error instanceof Error && error.message.trim()
                        ? error.message
                        : 'AI API Key 清除失败',
                );
            } finally {
                setAiSecretLoading(false);
            }
        })();
    };

    const handleAiProviderPresetChange = (
        nextProviderPreset: AIProviderPreset,
        nextBaseUrl?: string,
    ) => {
        aiModelDiscoverySkipNextEffectRef.current = true;
        resetAiModelDiscoveryState();
        setAiValidationResult(null);
        form.setFieldValue('aiLastValidatedAt', null);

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
                    providerPreset: values.aiProviderPreset ?? DEFAULT_SETTINGS.ai.providerPreset,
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
                    providerPreset: form.getFieldValue('aiProviderPreset') ?? DEFAULT_SETTINGS.ai.providerPreset,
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
            title: '危险操作：清除所有数据',
            content: (
                <div>
                    <div>这会永久删除任务、习惯、专注记录、总结内容等本地数据。</div>
                    <div style={{ marginTop: 8 }}>请输入“删除”以继续，设置会被保留。</div>
                    <Input
                        autoFocus
                        placeholder="删除"
                        onChange={(e) => {
                            confirmText = e.target.value;
                            confirmModal.update({ okButtonProps: { disabled: confirmText.trim() !== '删除' } });
                        }}
                        style={{ marginTop: 12 }}
                    />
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

    const items = [
        {
            key: 'profile',
            label: (
                <span>
                    <UserOutlined />
                    个人资料
                </span>
            ),
            children: (
                <div style={tabContentStyle}>
                    <Form form={form} layout="vertical">
                        <Title level={4} style={sectionTitleStyle}>个人资料</Title>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 20, marginBottom: 24, flexWrap: 'wrap' }}>
                            <Upload
                                name="avatar"
                                showUploadList={false}
                                beforeUpload={handleAvatarUpload}
                                accept="image/*"
                            >
                                <div style={{ position: 'relative', cursor: 'pointer' }}>
                                    <Avatar
                                        size={72}
                                        src={avatarUrl || DEFAULT_AVATAR}
                                        style={{ backgroundColor: 'var(--color-primary)' }}
                                    />
                                    <div style={{
                                        position: 'absolute',
                                        bottom: -2,
                                        right: -2,
                                        background: '#fff',
                                        borderRadius: '50%',
                                        padding: 4,
                                        boxShadow: '0 2px 8px rgba(0,0,0,0.15)',
                                        width: 24,
                                        height: 24,
                                        display: 'flex',
                                        alignItems: 'center',
                                        justifyContent: 'center',
                                    }}>
                                        <SettingOutlined style={{ fontSize: 12, color: '#666' }} />
                                    </div>
                                </div>
                            </Upload>
                            <div style={{ flex: 1, minWidth: 260 }}>
                                <Form.Item name="username" label="用户名" style={{ marginBottom: 12 }}>
                                    <Input placeholder="输入你希望被称呼的名字" maxLength={20} />
                                </Form.Item>
                                <Form.Item name="signature" label="个性签名" style={{ marginBottom: 0 }}>
                                    <Input placeholder="写下一句你想留在侧边栏的小句子" maxLength={40} showCount />
                                </Form.Item>
                            </div>
                        </div>
                    </Form>
                </div>
            ),
        },
        {
            key: 'companion',
            label: (
                <span>
                    <HeartOutlined />
                    陪伴与欢迎
                </span>
            ),
            children: activeTab === 'companion' ? (
                <div style={tabContentStyle}>
                    <Suspense fallback={null}>
                        <UserOptionsCompanionTab
                            form={form}
                            buildSettingsFromValues={buildSettingsFromValues}
                            sectionTitleStyle={sectionTitleStyle}
                        />
                    </Suspense>
                </div>
            ) : null,
        },
        {
            key: 'appearance',
            label: (
                <span>
                    <BgColorsOutlined />
                    主题与界面
                </span>
            ),
            children: (
                <div style={tabContentStyle}>
                    <Form form={form} layout="vertical">
                        <Title level={4} style={sectionTitleStyle}>主题与界面</Title>
                        <Form.Item name="theme" label="主题模式">
                            <Select>
                                <Option value="emerald">翠叶</Option>
                                <Option value="soil">深壤</Option>
                                <Option value="mist">晨雾</Option>
                                <Option value="sunrise">朝阳</Option>
                                <Option value="sky">晴空</Option>
                                <Option value="sunset">暮光</Option>
                                <Option value="auto">跟随时间自动切换</Option>
                            </Select>
                        </Form.Item>
                        <Form.Item shouldUpdate={(prev, curr) => prev.theme !== curr.theme} noStyle>
                            {({ getFieldValue }) => getFieldValue('theme') === 'auto' ? (
                                <Alert
                                    title="自动切换时间表"
                                    description="05:00-08:00 晨雾，08:00-11:00 朝阳，11:00-14:00 翠叶，14:00-16:00 晴空，16:00-19:00 暮光，19:00-05:00 深壤。"
                                    type="info"
                                    showIcon
                                    style={{ marginBottom: 20 }}
                                />
                            ) : null}
                        </Form.Item>
                        <Form.Item name="showSplashScreen" label="显示开屏动画" valuePropName="checked">
                            <Switch checkedChildren="开启" unCheckedChildren="关闭" />
                        </Form.Item>
                        <Form.Item name="closeAction" label="关闭窗口时">
                            <Select>
                                <Option value="ask">每次询问</Option>
                                <Option value="quit">直接退出</Option>
                                <Option value="tray">隐藏到系统托盘</Option>
                            </Select>
                        </Form.Item>
                    </Form>
                </div>
            ),
        },
        {
            key: 'schedule',
            label: (
                <span>
                    <CalendarOutlined />
                    日程与时间
                </span>
            ),
            children: (
                <div style={tabContentStyle}>
                    <Form form={form} layout="vertical">
                        <Title level={4} style={sectionTitleStyle}>日程与时间</Title>
                        <Alert
                            description="你可以在这里定义日历视图的时间范围、周起始日，以及 Daily Summary 里“新的一天”从什么时候开始。"
                            type="info"
                            showIcon
                            style={{ marginBottom: 20 }}
                        />

                        <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap' }}>
                            <Form.Item name="startHour" label="每日开始时间" style={{ flex: '1 1 220px' }}>
                                <Select>
                                    {Array.from({ length: 12 }, (_, i) => (
                                        <Option key={i} value={i}>{i.toString().padStart(2, '0')}:00</Option>
                                    ))}
                                </Select>
                            </Form.Item>
                            <Form.Item name="endHour" label="每日结束时间" style={{ flex: '1 1 220px' }}>
                                <Select>
                                    {Array.from({ length: 13 }, (_, i) => (
                                        <Option key={i + 12} value={i + 12}>{(i + 12).toString().padStart(2, '0')}:00</Option>
                                    ))}
                                </Select>
                            </Form.Item>
                        </div>

                        <Form.Item name="startOfWeek" label="每周从哪一天开始">
                            <Select>
                                <Option value={1}>周一</Option>
                                <Option value={0}>周日</Option>
                            </Select>
                        </Form.Item>

                        <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap' }}>
                            <Form.Item name="timeFormat" label="时间格式" style={{ flex: '1 1 220px' }}>
                                <Select>
                                    <Option value="24h">24 小时制</Option>
                                    <Option value="12h">12 小时制</Option>
                                </Select>
                            </Form.Item>
                            <Form.Item name="dateFormat" label="日期格式" style={{ flex: '1 1 260px' }}>
                                <Select>
                                    <Option value="YYYY-MM-DD">YYYY-MM-DD</Option>
                                    <Option value="YYYY年MM月DD日">YYYY年MM月DD日</Option>
                                    <Option value="MM/DD/YYYY">MM/DD/YYYY</Option>
                                    <Option value="DD.MM.YYYY">DD.MM.YYYY</Option>
                                </Select>
                            </Form.Item>
                            <Form.Item name="dateSeparator" label="日期分隔符" style={{ width: 140 }}>
                                <Select>
                                    <Option value="-">-</Option>
                                    <Option value="/">/</Option>
                                    <Option value=".">.</Option>
                                </Select>
                            </Form.Item>
                        </div>

                        <Divider style={{ margin: '12px 0 16px' }} />
                        <Title level={5} style={{ marginTop: 0 }}>Daily Summary 的一天从何时开始</Title>
                        <Paragraph type="secondary">
                            如果你习惯熬夜，可以把“新的一天开始于”调到凌晨 3 点或 4 点，这样深夜写总结时，系统不会太早把你推到下一天。
                        </Paragraph>
                        <Form.Item name="dayStartHour" label="新的一天开始于">
                            <Select>
                                {Array.from({ length: 13 }, (_, i) => (
                                    <Option key={i} value={i}>{i.toString().padStart(2, '0')}:00</Option>
                                ))}
                            </Select>
                        </Form.Item>
                    </Form>
                </div>
            ),
        },
        {
            key: 'daily-summary',
            label: (
                <span>
                    <AppstoreOutlined />
                    每日总结
                </span>
            ),
            children: activeTab === 'daily-summary' ? (
                <div style={tabContentStyle}>
                    <Suspense fallback={null}>
                        <UserOptionsDailySummaryTab
                            form={form}
                            sectionTitleStyle={sectionTitleStyle}
                        />
                    </Suspense>
                </div>
            ) : null,
        },
        {
            key: 'focus',
            label: (
                <span>
                    <ClockCircleOutlined />
                    专注与声音
                </span>
            ),
            children: activeTab === 'focus' ? (
                <div style={tabContentStyle}>
                    <Suspense fallback={null}>
                        <UserOptionsFocusTab
                            form={form}
                            sectionTitleStyle={sectionTitleStyle}
                        />
                    </Suspense>
                </div>
            ) : null,
        },
        {
            key: 'notifications',
            label: (
                <span>
                    <BellOutlined />
                    提醒与通知
                </span>
            ),
            children: activeTab === 'notifications' ? (
                <div style={tabContentStyle}>
                    <Suspense fallback={null}>
                        <UserOptionsNotificationsTab
                            form={form}
                            sectionTitleStyle={sectionTitleStyle}
                        />
                    </Suspense>
                </div>
            ) : null,
        },
        {
            key: 'ai',
            label: (
                <span>
                    <RobotOutlined />
                    AI 助手
                </span>
            ),
            children: activeTab === 'ai' ? (
                <div style={tabContentStyle}>
                    <Suspense fallback={null}>
                        <UserOptionsAiTab
                            form={form}
                            sectionTitleStyle={sectionTitleStyle}
                            aiSecretStatus={aiSecretStatus}
                            aiSecretLoading={aiSecretLoading}
                            aiKeyDraft={aiKeyDraft}
                            aiValidationLoading={aiValidationLoading}
                            aiValidationResult={aiValidationResult}
                            aiModelDiscoveryLoading={aiModelDiscoveryLoading}
                            aiModelDiscoveryResult={aiModelDiscoveryResult}
                            onAiKeyDraftChange={setAiKeyDraft}
                            onSaveAiApiKey={handleSaveAiApiKey}
                            onClearAiApiKey={handleClearAiApiKey}
                            onValidateAiConnection={handleValidateAiConnection}
                            onAiProviderPresetChange={handleAiProviderPresetChange}
                            onAiBaseUrlCommit={handleAiBaseUrlCommit}
                        />
                    </Suspense>
                </div>
            ) : null,
        },
        {
            key: 'sync',
            label: (
                <span>
                    <CloudSyncOutlined />
                    同步与账号
                </span>
            ),
            children: activeTab === 'sync' ? (
                <Suspense fallback={null}>
                    <UserOptionsSyncTab
                        form={form}
                        syncShellState={syncShellState}
                        syncing={syncing}
                        authActionLoading={authActionLoading}
                        authSessionDraft={authSessionDraft}
                        deviceDiagnosticsLoading={deviceDiagnosticsLoading}
                        deviceDiagnosticsError={deviceDiagnosticsError}
                        registeredDevices={registeredDevices}
                        removingDeviceId={removingDeviceId}
                        canLoadDeviceDiagnostics={canLoadDeviceDiagnostics(syncShellState)}
                        currentDeviceMissingFromRegisteredList={currentDeviceMissingFromRegisteredList}
                        currentDeviceWithoutCursor={currentDeviceWithoutCursor}
                        remoteDeviceAheadOfCurrent={remoteDeviceAheadOfCurrent}
                        remoteDevicesWithoutCursor={remoteDevicesWithoutCursor}
                        devicesWithStaleHeartbeat={devicesWithStaleHeartbeat}
                        formatAuthPhaseLabel={formatAuthPhaseLabel}
                        formatSyncTime={formatSyncTime}
                        formatDeviceCursorSummary={formatDeviceCursorSummary}
                        formatDeviceNames={formatDeviceNames}
                        onToggleSyncEnabled={(checked) => {
                            void handleToggleSyncEnabled(checked);
                        }}
                        onManualSync={handleManualSync}
                        onAuthSessionDraftChange={setAuthSessionDraft}
                        onImportAuthSession={handleImportAuthSession}
                        onClearAuthSession={handleClearAuthSession}
                        onRefreshDeviceDiagnostics={handleRefreshDeviceDiagnostics}
                        onResetCurrentDeviceRegistration={handleResetCurrentDeviceRegistration}
                        onRemoveDevice={handleRemoveDevice}
                    />
                </Suspense>
            ) : null,
        },
        {
            key: 'data',
            label: (
                <span>
                    <DatabaseOutlined />
                    数据与备份
                </span>
            ),
            children: activeTab === 'data' ? (
                <Suspense fallback={null}>
                    <UserOptionsDataTab
                        form={form}
                        onSelectExportPath={handleSelectExportPath}
                        onExport={handleExport}
                        onImport={handleImport}
                        onClearData={handleClearData}
                    />
                </Suspense>
            ) : null,
        },
        {
            key: 'about',
            label: (
                <span>
                    <InfoCircleOutlined />
                    关于与版本
                </span>
            ),
            children: activeTab === 'about' ? (
                <Suspense fallback={null}>
                    <UserOptionsAboutTab
                        appIconUrl={appIconUrl}
                        appVersion={appVersion}
                        coreSpirit={coreSpirit}
                    />
                </Suspense>
            ) : null,
        },
    ];

    return (
        <Modal
            title="用户选项"
            open={visible}
            onCancel={handleRequestClose}
            width="min(920px, calc(100vw - 48px))"
            style={{ top: USER_OPTIONS_MODAL_TOP_OFFSET }}
            footer={[
                <Button key="close" onClick={handleRequestClose}>
                    关闭
                </Button>,
                <Button
                    key="save"
                    type="primary"
                    aria-label="保存设置"
                    onClick={() => void handleSave()}
                    disabled={loading || !settings}
                >
                    保存设置
                </Button>,
            ]}
            maskClosable={false}
            styles={{
                body: {
                    height: USER_OPTIONS_MODAL_BODY_HEIGHT,
                    maxHeight: USER_OPTIONS_MODAL_BODY_MAX_HEIGHT,
                    padding: 0,
                    overflow: 'hidden',
                    display: 'flex',
                },
            }}
        >
            <Form form={form} component={false} />
            <Tabs
                activeKey={activeTab}
                onChange={setActiveTab}
                items={items}
                destroyOnHidden
                tabPlacement="start"
                className="user-options-tabs"
                style={{ height: '100%', flex: 1, minWidth: 0 }}
                tabBarStyle={{ margin: 0, padding: '18px 0', minWidth: 180 }}
            />
        </Modal>
    );
};

export default UserOptionsModalContent;
