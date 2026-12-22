import React, { useCallback, useEffect, useRef, useState } from 'react';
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
import { DB_UPDATED_EVENT } from '../services/dbEvents';
import { normalizePomodoroSettings } from '../shared/pomodoroSettings';
import { saveSettings } from '../commands/settings';
import { resolveStartupAppearance } from '../shared/startupTheme';
import { toAppUserFriendlyError, toBackupUserWarning } from '../shared/userFacingErrors';
import type { DBData, AppSettings } from '../types';
import type { BackupRendererPrefs } from '../types/backup';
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
import { DEFAULT_AVATAR } from '../constants/assets';
import { getSelectedDirFromMediaSelect, normalizeExportDir } from '../utils/exportPath';
import {
    aiConnectionValidationService,
    doesAIValidationMatchConfig,
} from '../services/aiConnectionValidation';
import { aiModelDiscoveryService } from '../services/aiModelDiscovery';
import { aiSecretStore } from '../services/aiSecretStore';
import { getElectronAPIWithAIStream } from '../types/aiStream';
import type { AIWebSearchSettingsConfig } from '../types/aiStream';
import { useTransientScrollbar } from '../hooks/useTransientScrollbar';

import { PaperModal, paperFloatingPanelClassNames } from './paper';
import {
    DSAvatar,
    DSButton,
    DSInput,
    DSSwitch,
    FigmaIcon,
} from './design-system';
import './settings/settings-paper.css';

const { Title } = Typography;
const { Option } = Select;

import UserOptionsDataTab from './settings/UserOptionsDataTab';
import UserOptionsAboutTab from './settings/UserOptionsAboutTab';
import UserOptionsDisplayTab from './settings/UserOptionsDisplayTab';
import UserOptionsFocusTab from './settings/UserOptionsFocusTab';
import UserOptionsAiTab from './settings/UserOptionsAiTab';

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
const IMMEDIATE_SETTINGS_FORM_KEYS = new Set<string>([
    'theme',
    'colorModePref',
    'themeAccent',
    'themeTimeAuto',
    'uiZoomFactor',
    'aiLastValidatedAt',
]);

const normalizeComparableFormValue = (fieldKey: string, value: unknown): unknown => {
    if (fieldKey === 'notifyDailySummaryTime') {
        if (dayjs.isDayjs(value)) {
            return value.isValid() ? value.format('HH:mm') : '';
        }
        return typeof value === 'string' ? value : '';
    }
    if (fieldKey === 'exportPath') {
        return normalizeExportDir(typeof value === 'string' ? value : undefined) ?? '';
    }
    if (value === null || value === undefined) {
        return '';
    }
    if (typeof value === 'number') {
        return Number.isNaN(value) ? '' : value;
    }
    return value;
};
const DEFAULT_AI_SETTINGS: AppSettings['ai'] = {
    providerPreset: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    model: undefined,
    enableStreaming: false,
    allowWellnessWrites: true,
    replyLength: 'detailed',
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

const RENDERER_PREF_STORAGE_KEYS: ReadonlyArray<[keyof BackupRendererPrefs, string]> = [
    ['dailyJournalTemplate', 'dailyJournalTemplate'],
    ['focusSettings', 'focusSettings'],
    ['sidebarOrder', 'sidebarOrder'],
    ['sidebarOrderVersion', 'sidebarOrderVersion'],
    ['sidebarCollapsed', 'sidebarCollapsed'],
    ['notesShowTags', 'notes_show_tags'],
    ['customBackgrounds', 'customBackgrounds'],
    ['customNoises', 'customNoises'],
];

const collectSafeRendererPrefs = (): BackupRendererPrefs => {
    const collected: BackupRendererPrefs = {};
    for (const [prefKey, storageKey] of RENDERER_PREF_STORAGE_KEYS) {
        try {
            const value = localStorage.getItem(storageKey);
            if (typeof value === 'string') {
                collected[prefKey] = value;
            }
        } catch {
            // Ignore localStorage access errors in restricted environments.
        }
    }
    return collected;
};

const applyRestoredRendererPrefs = (prefs?: BackupRendererPrefs): void => {
    if (!prefs) return;
    for (const [prefKey, storageKey] of RENDERER_PREF_STORAGE_KEYS) {
        const value = prefs[prefKey];
        if (typeof value !== 'string') continue;
        try {
            localStorage.setItem(storageKey, value);
        } catch {
            // Ignore localStorage write errors.
        }
    }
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
            <span
                style={{
                    fontSize: 12,
                    color: 'var(--lm-ds-label-tertiary)',
                    pointerEvents: 'none',
                    fontVariantNumeric: 'tabular-nums',
                }}
            >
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
    const [saving, setSaving] = useState(false);
    const [backupBusy, setBackupBusy] = useState(false);
    const [form] = Form.useForm();
    const coreSpirit = useCoreSpirit();
    const [avatarUrl, setAvatarUrl] = useState<string | undefined>(undefined);
    const contentScrollbar = useTransientScrollbar();
    const pageScrollClassName = `${contentScrollbar.scrollbarClassName} user-options-paper__page-scroll`;
    const pageScrollRef = useRef<HTMLDivElement | null>(null);
    const sectionRefs = useRef<Partial<Record<UserOptionsSectionKey, HTMLElement | null>>>({});
    const sectionTabRefs = useRef<Partial<Record<UserOptionsSectionKey, HTMLButtonElement | null>>>({});
    const programmaticScrollTimeoutRef = useRef<number | null>(null);
    const programmaticScrollCleanupRef = useRef<(() => void) | null>(null);
    const scrollAnimationFrameRef = useRef<number | null>(null);
    const closeConfirmRef = useRef<ReturnType<typeof modal.confirm> | null>(null);
    const clearConfirmRef = useRef<ReturnType<typeof modal.confirm> | null>(null);
    const browserImportConfirmRef = useRef<ReturnType<typeof modal.confirm> | null>(null);
    const savingRef = useRef(false);
    const backupBusyRef = useRef(false);
    const reloadingAfterMutationRef = useRef(false);
    const selectingExportPathRef = useRef(false);
    const aiValidationInFlightRef = useRef(false);
    const aiValidationRequestIdRef = useRef(0);
    const aiWebSearchKeySavingRef = useRef(false);
    const avatarLoadSeqRef = useRef(0);
    const settingsLoadSeqRef = useRef(0);
    const webSearchLoadSeqRef = useRef(0);
    const avatarReaderRef = useRef<FileReader | null>(null);
    const importReaderRef = useRef<FileReader | null>(null);
    const [appVersion, setAppVersion] = useState<string>('2.3.0');
    const [aiSecretStatus, setAiSecretStatus] = useState<AISecretStatus | null>(null);
    const [aiSecretLoading, setAiSecretLoading] = useState(false);
    const [aiSecretHydrated, setAiSecretHydrated] = useState(false);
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
    const aiKeyTouchedRef = useRef(false);
    const aiKeyPersistInFlightRef = useRef<Promise<void> | null>(null);
    const pendingAiKeyValueRef = useRef<string | null>(null);
    const hasPendingAiKeyWriteRef = useRef(false);
    const avatarDirtyRef = useRef(false);
    const hydratedBaselineRef = useRef<Record<string, unknown>>({});
    const visibleRef = useRef(visible);
    visibleRef.current = visible;
    const watchedAiProviderPreset = Form.useWatch('aiProviderPreset', form);
    const watchedAiBaseUrl = Form.useWatch('aiBaseUrl', form);
    const watchedAiModel = Form.useWatch('aiModel', form);

    const syncHydratedBaselineFields = useCallback((patch: Record<string, unknown>) => {
        hydratedBaselineRef.current = {
            ...hydratedBaselineRef.current,
            ...patch,
        };
    }, []);

    const isFieldDirtyComparedToBaseline = (
        fieldKey: string,
        allFormValues?: Record<string, unknown>,
    ): boolean => {
        const baseline = hydratedBaselineRef.current;
        const currentValues = allFormValues ?? (form.getFieldsValue(true) as Record<string, unknown>);
        const hasBaselineKey = Object.prototype.hasOwnProperty.call(baseline, fieldKey);
        const hasCurrentKey = Object.prototype.hasOwnProperty.call(currentValues, fieldKey);
        if (!hasBaselineKey && !hasCurrentKey) {
            return false;
        }
        const baselineNormalized = normalizeComparableFormValue(fieldKey, baseline[fieldKey]);
        const currentNormalized = normalizeComparableFormValue(fieldKey, currentValues[fieldKey]);
        return !Object.is(baselineNormalized, currentNormalized);
    };

    const hasUnsavedFormChanges = (): boolean => {
        const baseline = hydratedBaselineRef.current;
        const currentValues = form.getFieldsValue(true) as Record<string, unknown>;
        const candidateKeys = new Set<string>([
            ...Object.keys(baseline),
            ...Object.keys(currentValues),
        ]);
        for (const fieldKey of candidateKeys) {
            if (IMMEDIATE_SETTINGS_FORM_KEYS.has(fieldKey)) {
                continue;
            }
            if (isFieldDirtyComparedToBaseline(fieldKey, currentValues)) {
                return true;
            }
        }
        return false;
    };

    const fetchAIWebSearchConfig = async () => {
        const seq = ++webSearchLoadSeqRef.current;
        const electronAPI = getElectronAPIWithAIStream();
        if (!electronAPI?.aiWebSearchReadConfig || !electronAPI?.aiSearchSecretRead) {
            if (!visibleRef.current || seq !== webSearchLoadSeqRef.current) return;
            setAiWebSearchKeyStatus(null);
            setAiWebSearchKeyDraft('');
            return;
        }

        try {
            const config = await electronAPI.aiWebSearchReadConfig();
            if (!visibleRef.current || seq !== webSearchLoadSeqRef.current) return;
            const webSearchValues = {
                aiWebSearchEnabled: config?.enabled ?? false,
                aiWebSearchProvider: config?.provider ?? 'tavily',
                aiWebSearchEndpoint: config?.endpoint ?? '',
            };
            syncHydratedBaselineFields(webSearchValues);
            form.setFieldsValue(webSearchValues);
            const keySnapshot = await electronAPI.aiSearchSecretRead();
            if (!visibleRef.current || seq !== webSearchLoadSeqRef.current) return;
            setAiWebSearchKeyStatus(Boolean(keySnapshot?.apiKey));
            setAiWebSearchKeyDraft('');
        } catch (error) {
            if (!visibleRef.current || seq !== webSearchLoadSeqRef.current) return;
            console.error('Failed to load web search config', error);
            setAiWebSearchKeyStatus(null);
            setAiWebSearchKeyDraft('');
        }
    };

    const cleanupModalTransientResources = () => {
        closeConfirmRef.current?.destroy();
        closeConfirmRef.current = null;
        clearConfirmRef.current?.destroy();
        clearConfirmRef.current = null;
        browserImportConfirmRef.current?.destroy();
        browserImportConfirmRef.current = null;
        if (avatarReaderRef.current) {
            try { avatarReaderRef.current.abort(); } catch { /* ignore */ }
            avatarReaderRef.current = null;
        }
        if (importReaderRef.current) {
            try { importReaderRef.current.abort(); } catch { /* ignore */ }
            importReaderRef.current = null;
        }
        aiValidationRequestIdRef.current += 1;
        aiValidationInFlightRef.current = false;
        aiModelDiscoveryRequestIdRef.current += 1;
        avatarLoadSeqRef.current += 1;
        importLoadSeqRef.current += 1;
        settingsLoadSeqRef.current += 1;
        webSearchLoadSeqRef.current += 1;
        if (programmaticScrollCleanupRef.current) {
            programmaticScrollCleanupRef.current();
            programmaticScrollCleanupRef.current = null;
        }
        if (programmaticScrollTimeoutRef.current !== null) {
            window.clearTimeout(programmaticScrollTimeoutRef.current);
            programmaticScrollTimeoutRef.current = null;
        }
        if (scrollAnimationFrameRef.current !== null) {
            window.cancelAnimationFrame(scrollAnimationFrameRef.current);
            scrollAnimationFrameRef.current = null;
        }
        if (aiModelDiscoveryTimerRef.current !== null) {
            window.clearTimeout(aiModelDiscoveryTimerRef.current);
            aiModelDiscoveryTimerRef.current = null;
        }
        if (aiKeyAutosaveTimerRef.current !== null) {
            window.clearTimeout(aiKeyAutosaveTimerRef.current);
            aiKeyAutosaveTimerRef.current = null;
        }
    };

    useEffect(() => {
        if (visible) {
            setActiveTab(normalizedInitialTab);
            avatarDirtyRef.current = false;
            aiKeyTouchedRef.current = false;
            hydratedBaselineRef.current = {};
            setAiSecretHydrated(false);
            void fetchSettings();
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

            const handleDbUpdate = (event: Event) => {
                const detail = (event as CustomEvent<{ key?: string; value?: AppSettings }>).detail;
                if (detail?.key !== 'settings' || !detail.value) {
                    return;
                }
                const isDirty = hasUnsavedFormChanges() || avatarDirtyRef.current;
                applySettingsSnapshot(detail.value, { onlyUntouched: isDirty });
            };
            window.addEventListener(DB_UPDATED_EVENT, handleDbUpdate);
            return () => {
                window.removeEventListener(DB_UPDATED_EVENT, handleDbUpdate);
            };
        } else {
            form.resetFields();
            hydratedBaselineRef.current = {};
            savingRef.current = false;
            setSaving(false);
            if (!reloadingAfterMutationRef.current) {
                backupBusyRef.current = false;
                setBackupBusy(false);
            }
            cleanupModalTransientResources();
            selectingExportPathRef.current = false;
            aiWebSearchKeySavingRef.current = false;
            setAvatarUrl(undefined);
            avatarDirtyRef.current = false;
            setSettings(null);
            setAiSecretStatus(null);
            setAiSecretLoading(false);
            setAiSecretHydrated(false);
            aiSecretLoadingRef.current = false;
            aiKeyTouchedRef.current = false;
            hasPendingAiKeyWriteRef.current = false;
            pendingAiKeyValueRef.current = null;
            aiKeyDraftRef.current = '';
            aiCommittedKeyValueRef.current = null;
            setAiKeyDraft('');
            setAiCommittedKeyValue(null);
            setAiWebSearchKeyStatus(null);
            setAiWebSearchKeyDraft('');
            setAiWebSearchKeySaving(false);
            setShowWebSearchKey(false);
            setAiValidationLoading(false);
            setAiValidationResult(null);
            aiModelDiscoveryHandledKeyRef.current = null;
            aiModelDiscoverySkipNextEffectRef.current = false;
            setAiModelDiscoveryLoading(false);
            setAiModelDiscoveryResult(null);
        }
        return undefined;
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
        visibleRef.current = false;
        cleanupModalTransientResources();
    }, []);

    useEffect(() => {
        if (!visible || !settings || !aiValidationResult || aiSecretLoading || !aiSecretHydrated) {
            return;
        }

        const currentProviderPreset = (
            (watchedAiProviderPreset as AIProviderPreset | undefined)
            ?? (form.getFieldValue('aiProviderPreset') as AIProviderPreset | undefined)
        );
        const currentBaseUrl = watchedAiBaseUrl !== undefined
            ? watchedAiBaseUrl
            : form.getFieldValue('aiBaseUrl');
        const currentModel = watchedAiModel !== undefined
            ? watchedAiModel
            : form.getFieldValue('aiModel');

        if (doesAIValidationMatchConfig({
            providerPreset: currentProviderPreset,
            baseUrl: currentBaseUrl,
            model: currentModel,
            secretVersion: aiSecretStatus?.secretVersion,
        }, aiValidationResult)) {
            return;
        }

        setAiValidationResult(null);
        form.setFieldValue('aiLastValidatedAt', null);
    }, [
        aiSecretHydrated,
        aiSecretLoading,
        aiValidationResult,
        form,
        settings,
        visible,
        watchedAiBaseUrl,
        watchedAiModel,
        watchedAiProviderPreset,
        aiSecretStatus?.secretVersion,
    ]);

    const applySettingsSnapshot = (
        rawSettings: Partial<AppSettings>,
        options: { onlyUntouched?: boolean } = {},
    ) => {
        const currentSettings = normalizeSettings(rawSettings).settings satisfies AppSettings;
        const currentAiSettings = {
            ...DEFAULT_AI_SETTINGS,
            ...(DEFAULT_SETTINGS.ai ?? {}),
            ...(currentSettings.ai ?? {}),
        };
        const normalizedPomodoro = normalizePomodoroSettings(currentSettings.focus.pomodoro);
        const appearance = resolveStartupAppearance(currentSettings);

        setSettings(currentSettings);

        const nextFormValues: Record<string, unknown> = {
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
            notifyDailySummaryTime: (() => {
                const parsed = dayjs(currentSettings.notifications.dailySummary.time, 'HH:mm');
                return parsed.isValid() ? parsed : undefined;
            })(),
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
            aiProviderPreset: currentAiSettings.providerPreset,
            aiBaseUrl: currentAiSettings.baseUrl,
            aiModel: currentAiSettings.model,
            aiEnableStreaming: currentAiSettings.enableStreaming,
            aiAllowWellnessWrites: currentAiSettings.allowWellnessWrites,
            aiReplyLength: currentAiSettings.replyLength ?? 'detailed',
        };

        if (!options.onlyUntouched) {
            setAiValidationResult(currentAiSettings.lastValidation ?? null);
            setAvatarUrl(currentSettings.general.avatar);
            avatarDirtyRef.current = false;
            syncHydratedBaselineFields(nextFormValues);
            form.setFieldsValue(nextFormValues);
            return;
        }

        const currentFormValues = form.getFieldsValue(true) as Record<string, unknown>;
        const untouchedPatch: Record<string, unknown> = {};
        const nextBaseline: Record<string, unknown> = { ...hydratedBaselineRef.current };
        for (const [fieldKey, fieldValue] of Object.entries(nextFormValues)) {
            if (!isFieldDirtyComparedToBaseline(fieldKey, currentFormValues)) {
                untouchedPatch[fieldKey] = fieldValue;
            }
            nextBaseline[fieldKey] = fieldValue;
        }
        hydratedBaselineRef.current = nextBaseline;
        if (Object.keys(untouchedPatch).length > 0) {
            form.setFieldsValue(untouchedPatch);
        }
        if (!avatarDirtyRef.current) {
            setAvatarUrl(currentSettings.general.avatar);
        }
    };

    const fetchSettings = async () => {
        const seq = ++settingsLoadSeqRef.current;
        try {
            setLoading(true);
            const dbData = await getDB();
            if (dbData.settings && visibleRef.current && seq === settingsLoadSeqRef.current) {
                applySettingsSnapshot(dbData.settings);
            }
        } catch (error) {
            if (!visibleRef.current || seq !== settingsLoadSeqRef.current) return;
            console.error('Failed to load settings', error);
            message.error('设置加载失败');
        } finally {
            if (visibleRef.current && seq === settingsLoadSeqRef.current) {
                setLoading(false);
            }
        }
    };

    const fetchAISecretStatus = async () => {
        if (!window.electronAPI?.aiSecretRead) {
            setAiSecretStatus(null);
            aiCommittedKeyValueRef.current = null;
            setAiCommittedKeyValue(null);
            aiKeyDraftRef.current = '';
            setAiKeyDraft('');
            setAiSecretHydrated(true);
            return;
        }

        try {
            setAiSecretLoading(true);
            aiSecretLoadingRef.current = true;
            const snapshot = await aiSecretStore.read();
            if (!visibleRef.current || aiKeyTouchedRef.current || aiKeyPersistInFlightRef.current) {
                return;
            }
            setAiSecretStatus(snapshot.status);
            aiCommittedKeyValueRef.current = snapshot.apiKey;
            setAiCommittedKeyValue(snapshot.apiKey);
            aiKeyDraftRef.current = snapshot.apiKey ?? '';
            setAiKeyDraft(snapshot.apiKey ?? '');
        } catch (error) {
            console.error('Failed to load AI secret status', error);
            if (!visibleRef.current || aiKeyTouchedRef.current || aiKeyPersistInFlightRef.current) {
                return;
            }
            setAiSecretStatus(null);
            aiCommittedKeyValueRef.current = null;
            setAiCommittedKeyValue(null);
            aiKeyDraftRef.current = '';
            setAiKeyDraft('');
        } finally {
            if (!aiKeyPersistInFlightRef.current) {
                aiSecretLoadingRef.current = false;
                setAiSecretLoading(false);
            }
            if (visibleRef.current) {
                setAiSecretHydrated(true);
            }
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

    const invalidateAiValidationState = (options?: { cancelInFlight?: boolean }) => {
        if (options?.cancelInFlight) {
            aiValidationRequestIdRef.current += 1;
            aiValidationInFlightRef.current = false;
            setAiValidationLoading(false);
        }
        setAiValidationResult(null);
        form.setFieldValue('aiLastValidatedAt', null);
    };

    const persistAiApiKey = async (
        requestedValue = aiKeyDraftRef.current,
    ): Promise<void> => {
        pendingAiKeyValueRef.current = requestedValue;
        hasPendingAiKeyWriteRef.current = true;

        if (aiKeyPersistInFlightRef.current) {
            await aiKeyPersistInFlightRef.current;
            if (!hasPendingAiKeyWriteRef.current) {
                return;
            }
        }

        let finished = false;
        const runPersistQueue = async (): Promise<void> => {
            aiSecretLoadingRef.current = true;
            setAiSecretLoading(true);

            try {
                while (hasPendingAiKeyWriteRef.current) {
                    const nextValue = pendingAiKeyValueRef.current ?? '';
                    hasPendingAiKeyWriteRef.current = false;
                    pendingAiKeyValueRef.current = null;

                    const currentCommittedValue = aiCommittedKeyValueRef.current;
                    if (nextValue === (currentCommittedValue ?? '')) {
                        continue;
                    }

                    clearAiKeyAutosaveTimer();

                    if (!nextValue.trim()) {
                        const nextStatus = await aiSecretStore.clear();
                        setAiSecretStatus(nextStatus);
                        aiCommittedKeyValueRef.current = null;
                        setAiCommittedKeyValue(null);
                        if (aiKeyDraftRef.current === nextValue) {
                            aiKeyDraftRef.current = '';
                            setAiKeyDraft('');
                        }
                        invalidateAiValidationState();
                        resetAiModelDiscoveryState();
                        continue;
                    }

                    const nextStatus = await aiSecretStore.save(nextValue);
                    if (visibleRef.current) {
                        setAiSecretStatus(nextStatus);
                    }
                    aiCommittedKeyValueRef.current = nextValue;
                    if (visibleRef.current) {
                        setAiCommittedKeyValue(nextValue);
                        invalidateAiValidationState();
                        resetAiModelDiscoveryState();
                        if (nextStatus.hasKey) {
                            discoverAiModels({ secretStatus: nextStatus });
                        }
                    }
                }
            } catch (error) {
                if (!hasPendingAiKeyWriteRef.current) {
                    pendingAiKeyValueRef.current = null;
                }
                console.error('Failed to persist AI API key', error);
                if (visibleRef.current) {
                    message.error(toAppUserFriendlyError(error, 'AI API Key 保存失败'));
                }
            } finally {
                finished = true;
                aiKeyPersistInFlightRef.current = null;
                aiSecretLoadingRef.current = false;
                if (visibleRef.current) {
                    setAiSecretLoading(false);
                }
            }
        };

        const queuePromise = runPersistQueue();
        if (!finished) {
            aiKeyPersistInFlightRef.current = queuePromise;
        }
        await queuePromise;
    };

    const scheduleAiApiKeyPersist = (_nextValue: string) => {
        clearAiKeyAutosaveTimer();
        aiKeyAutosaveTimerRef.current = window.setTimeout(() => {
            aiKeyAutosaveTimerRef.current = null;
            void persistAiApiKey(aiKeyDraftRef.current);
        }, AI_API_KEY_AUTOSAVE_DELAY_MS);
    };

    const flushAiApiKeyPersist = async (): Promise<void> => {
        clearAiKeyAutosaveTimer();
        await persistAiApiKey(aiKeyDraftRef.current);
    };

    const handleAiKeyDraftChange = (value: string) => {
        aiKeyTouchedRef.current = true;
        aiKeyDraftRef.current = value;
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
                    message: '获取模型列表失败',
                    warnings: resolveAIEndpointProfile(providerPreset, normalizedBaseUrl).warnings,
                    models: [],
                    error: {
                        code: 'unknown',
                        retryable: false,
                        message: toAppUserFriendlyError(error, '获取模型列表失败'),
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
        if (scrollContainer.clientHeight === 0 && containerRect.height === 0) {
            return;
        }

        const { scrollTop, clientHeight, scrollHeight } = scrollContainer;
        if (
            scrollHeight > 0
            && clientHeight > 0
            && scrollTop + clientHeight >= scrollHeight - 2
        ) {
            const lastSection = USER_OPTIONS_SECTION_KEYS[USER_OPTIONS_SECTION_KEYS.length - 1];
            setActiveTab((current) => (current === lastSection ? current : lastSection));
            return;
        }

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
        if (programmaticScrollCleanupRef.current) {
            programmaticScrollCleanupRef.current();
            programmaticScrollCleanupRef.current = null;
        }
        if (programmaticScrollTimeoutRef.current !== null) {
            window.clearTimeout(programmaticScrollTimeoutRef.current);
            programmaticScrollTimeoutRef.current = null;
        }

        const finishProgrammaticScroll = () => {
            if (programmaticScrollCleanupRef.current) {
                programmaticScrollCleanupRef.current();
                programmaticScrollCleanupRef.current = null;
            }
            if (programmaticScrollTimeoutRef.current !== null) {
                window.clearTimeout(programmaticScrollTimeoutRef.current);
                programmaticScrollTimeoutRef.current = null;
            }
            updateActiveSectionFromScroll();
        };

        const handleScrollEnd = () => {
            finishProgrammaticScroll();
        };
        scrollContainer.addEventListener?.('scrollend', handleScrollEnd, { once: true });
        programmaticScrollCleanupRef.current = () => {
            scrollContainer.removeEventListener?.('scrollend', handleScrollEnd);
        };
        programmaticScrollTimeoutRef.current = window.setTimeout(() => {
            finishProgrammaticScroll();
        }, prefersReducedMotion() ? 80 : 650);

        const containerRect = scrollContainer.getBoundingClientRect();
        const sectionRect = sectionNode.getBoundingClientRect();
        const nextTop = Math.max(0, scrollContainer.scrollTop + (sectionRect.top - containerRect.top) - 12);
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
                    time: (() => {
                        const rawTime = values.notifyDailySummaryTime as dayjs.Dayjs | undefined;
                        return rawTime && dayjs.isDayjs(rawTime) && rawTime.isValid()
                            ? rawTime.format('HH:mm')
                            : base.notifications.dailySummary.time;
                    })(),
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
            ai: {
                ...baseAi,
                providerPreset: nextAiProviderPreset,
                baseUrl: nextAiBaseUrl,
                model: nextAiModel,
                enableStreaming: values.aiEnableStreaming ?? baseAi.enableStreaming,
                allowWellnessWrites: values.aiAllowWellnessWrites ?? baseAi.allowWellnessWrites,
                replyLength: values.aiReplyLength ?? baseAi.replyLength ?? 'detailed',
                lastValidatedAt: nextAiValidation?.testedAt ?? null,
                lastValidation: nextAiValidation,
            },
        };
    };

    const saveAIWebSearchKey = async (
        options: { throwOnError?: boolean; silentSuccessToast?: boolean; skipLockCheck?: boolean } = {},
    ): Promise<void> => {
        const electronAPI = getElectronAPIWithAIStream();
        if (!electronAPI?.aiSearchSecretSave) {
            return;
        }
        if (!options.skipLockCheck && (aiWebSearchKeySavingRef.current || savingRef.current || backupBusyRef.current)) {
            return;
        }

        const requestedValue = aiWebSearchKeyDraft.trim();
        if (!requestedValue) {
            return;
        }
        aiWebSearchKeySavingRef.current = true;
        try {
            setAiWebSearchKeySaving(true);
            const nextStatus = await electronAPI.aiSearchSecretSave(requestedValue) as { hasKey: boolean };
            setAiWebSearchKeyStatus(Boolean(nextStatus?.hasKey));
            setAiWebSearchKeyDraft('');
            if (!options.silentSuccessToast) {
                message.success('联网搜索密钥已保存');
            }
        } catch (error) {
            console.error('Failed to persist web search key', error);
            if (options.throwOnError) {
                throw error;
            }
            message.error(toAppUserFriendlyError(error, '联网搜索密钥保存失败'));
        } finally {
            aiWebSearchKeySavingRef.current = false;
            setAiWebSearchKeySaving(false);
        }
    };

    const clearAIWebSearchKey = async (): Promise<void> => {
        const electronAPI = getElectronAPIWithAIStream();
        if (!electronAPI?.aiSearchSecretClear) {
            return;
        }
        if (aiWebSearchKeySavingRef.current || savingRef.current || backupBusyRef.current) {
            return;
        }

        aiWebSearchKeySavingRef.current = true;
        try {
            setAiWebSearchKeySaving(true);
            const nextStatus = await electronAPI.aiSearchSecretClear() as { hasKey: boolean };
            setAiWebSearchKeyStatus(Boolean(nextStatus?.hasKey));
            setAiWebSearchKeyDraft('');
            message.success('联网搜索密钥已清除');
        } catch (error) {
            console.error('Failed to clear web search key', error);
            message.error(toAppUserFriendlyError(error, '清除联网搜索密钥失败'));
        } finally {
            aiWebSearchKeySavingRef.current = false;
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
            throw new Error('联网搜索配置保存失败', { cause: error });
        }
    };

    const handleSave = async (): Promise<boolean> => {
        if (savingRef.current || backupBusyRef.current || reloadingAfterMutationRef.current) {
            return false;
        }
        savingRef.current = true;
        setSaving(true);
        try {
            await flushAiApiKeyPersist();
            await form.validateFields();
            if (!settings) {
                message.warning('设置加载中，请稍后重试');
                return false;
            }

            const values = form.getFieldsValue(true);
            const newSettings = buildSettingsFromValues(values);
            if (aiWebSearchKeyDraft.trim()) {
                await saveAIWebSearchKey({ throwOnError: true, silentSuccessToast: true, skipLockCheck: true });
            }
            await persistAIWebSearchConfig(values as Record<string, unknown>);
            const result = await saveSettings(newSettings);
            setSettings(result.settings);
            avatarDirtyRef.current = false;
            const normalizedExportPath = normalizeExportDir(result.settings.general.exportPath);
            const savedReplyLength = result.settings.ai.replyLength ?? 'detailed';
            form.setFieldValue('exportPath', normalizedExportPath);
            form.setFieldValue('aiProviderPreset', result.settings.ai.providerPreset);
            form.setFieldValue('aiBaseUrl', result.settings.ai.baseUrl);
            form.setFieldValue('aiModel', result.settings.ai.model);
            form.setFieldValue('aiEnableStreaming', result.settings.ai.enableStreaming);
            form.setFieldValue('aiAllowWellnessWrites', result.settings.ai.allowWellnessWrites);
            form.setFieldValue('aiReplyLength', savedReplyLength);
            syncHydratedBaselineFields({
                ...(values as Record<string, unknown>),
                exportPath: normalizedExportPath,
                aiProviderPreset: result.settings.ai.providerPreset,
                aiBaseUrl: result.settings.ai.baseUrl,
                aiModel: result.settings.ai.model,
                aiEnableStreaming: result.settings.ai.enableStreaming,
                aiAllowWellnessWrites: result.settings.ai.allowWellnessWrites,
                aiReplyLength: savedReplyLength,
            });
            setAiValidationResult(result.settings.ai.lastValidation ?? null);
            message.success('设置已保存');
            onClose();
            return true;
        } catch (error) {
            console.error('Save failed', error);
            message.error(toAppUserFriendlyError(error, '保存失败，请检查输入'));
            return false;
        } finally {
            savingRef.current = false;
            setSaving(false);
        }
    };

    const finalizeClose = () => {
        void flushAiApiKeyPersist().finally(() => onClose());
    };

    const confirmBeforeClose = () => {
        if (savingRef.current || backupBusyRef.current || reloadingAfterMutationRef.current) {
            return false;
        }
        const hasPendingWebSearchKeyDraft = aiWebSearchKeyDraft.trim().length > 0;
        if (!hasUnsavedFormChanges() && !avatarDirtyRef.current && !hasPendingWebSearchKeyDraft) {
            return true;
        }

        if (!closeConfirmRef.current) {
            closeConfirmRef.current = modal.confirm({
                ...confirmModalClassNames,
                title: '尚未保存修改，是否直接关闭？',
                content: '当前有未保存的设置更改，关闭后将不会保留这些调整。',
                okText: '直接关闭',
                cancelText: '继续编辑',
                okType: 'danger',
                onOk: () => {
                    closeConfirmRef.current = null;
                    finalizeClose();
                },
                onCancel: () => {
                    closeConfirmRef.current = null;
                },
            });
        }
        return false;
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
        invalidateAiValidationState({ cancelInFlight: true });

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
        if (aiValidationInFlightRef.current || savingRef.current) {
            return;
        }

        aiValidationInFlightRef.current = true;
        const requestId = ++aiValidationRequestIdRef.current;

        void (async () => {
            try {
                setAiValidationLoading(true);
                await flushAiApiKeyPersist();
                if (requestId !== aiValidationRequestIdRef.current || !visibleRef.current) {
                    return;
                }
                const values = form.getFieldsValue(true);
                const result = await aiConnectionValidationService.validateConnection({
                    providerPreset: values.aiProviderPreset ?? DEFAULT_AI_SETTINGS.providerPreset,
                    baseUrl: values.aiBaseUrl,
                    model: values.aiModel,
                });

                if (requestId !== aiValidationRequestIdRef.current || !visibleRef.current) {
                    return;
                }
                setAiValidationResult(result);
                if (result.ok) {
                    message.success(toAppUserFriendlyError(result.message, '连接成功'));
                } else {
                    message.warning(
                        toAppUserFriendlyError(result.error?.message ?? result.message, '连接测试未通过'),
                    );
                }
            } catch (error) {
                if (requestId !== aiValidationRequestIdRef.current || !visibleRef.current) {
                    return;
                }
                console.error('Failed to validate AI connection', error);
                const friendlyError = toAppUserFriendlyError(error, '连接测试失败');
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
                        message: friendlyError,
                    },
                };

                setAiValidationResult(fallbackResult);
                message.error(friendlyError);
            } finally {
                if (requestId === aiValidationRequestIdRef.current) {
                    aiValidationInFlightRef.current = false;
                    setAiValidationLoading(false);
                }
            }
        })();
    };

    const handleAvatarUpload: UploadProps['beforeUpload'] = (file) => {
        const seq = ++avatarLoadSeqRef.current;
        if (avatarReaderRef.current) {
            try { avatarReaderRef.current.abort(); } catch { /* ignore */ }
            avatarReaderRef.current = null;
        }
        const reader = new FileReader();
        avatarReaderRef.current = reader;
        reader.onerror = () => {
            if (avatarReaderRef.current === reader) avatarReaderRef.current = null;
        };
        reader.onloadend = () => {
            if (avatarReaderRef.current === reader) avatarReaderRef.current = null;
        };
        reader.readAsDataURL(file);
        reader.onload = () => {
            if (seq !== avatarLoadSeqRef.current || !visibleRef.current) {
                return;
            }
            const base64 = reader.result as string;
            avatarDirtyRef.current = true;
            setAvatarUrl(base64);
        };
        return false;
    };

    const exportLegacyJsonBlob = async () => {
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
    };

    const handleExport = async () => {
        if (backupBusyRef.current || savingRef.current || reloadingAfterMutationRef.current) return;
        backupBusyRef.current = true;
        setBackupBusy(true);
        try {
            const configuredDir = normalizeExportDir(form.getFieldValue('exportPath')) || undefined;
            if (window.electronAPI?.backupExportPackage) {
                const result = await window.electronAPI.backupExportPackage({
                    defaultDir: configuredDir,
                    rendererPrefs: collectSafeRendererPrefs(),
                });
                if (result.canceled) {
                    return;
                }
                message.success(`完整备份已保存至：${result.filePath ?? ''}（不含 AI 接口密钥）`);
                return;
            }
            await exportLegacyJsonBlob();
            message.success('数据导出成功');
        } catch (error) {
            message.error(toAppUserFriendlyError(error, '数据导出失败'));
        } finally {
            backupBusyRef.current = false;
            setBackupBusy(false);
        }
    };

    const handleExportJson = async () => {
        if (backupBusyRef.current || savingRef.current || reloadingAfterMutationRef.current) return;
        backupBusyRef.current = true;
        setBackupBusy(true);
        try {
            const configuredDir = normalizeExportDir(form.getFieldValue('exportPath')) || undefined;
            if (window.electronAPI?.backupExportJson) {
                const result = await window.electronAPI.backupExportJson({
                    defaultDir: configuredDir,
                });
                if (result.canceled) {
                    return;
                }
                message.success(`JSON 备份已保存至：${result.filePath ?? ''}`);
                return;
            }
            await exportLegacyJsonBlob();
            message.success('JSON 数据导出成功');
        } catch (error) {
            message.error(toAppUserFriendlyError(error, 'JSON 导出失败'));
        } finally {
            backupBusyRef.current = false;
            setBackupBusy(false);
        }
    };

    const handlePickAndImport = async () => {
        if (backupBusyRef.current || savingRef.current || reloadingAfterMutationRef.current || browserImportConfirmRef.current) return;
        const pickAndInspect = window.electronAPI?.backupPickAndInspect;
        const restorePackage = window.electronAPI?.backupRestorePackage;
        if (!pickAndInspect || !restorePackage) {
            message.warning('完整备份导入仅在桌面端可用');
            return;
        }

        backupBusyRef.current = true;
        setBackupBusy(true);
        let confirmOpened = false;
        try {
            const inspection = await pickAndInspect();
            if (!visibleRef.current) {
                return;
            }
            if (!inspection) {
                return;
            }

            if (!inspection.valid) {
                message.error(toAppUserFriendlyError(inspection.error, '备份文件检查未通过，无法导入'));
                return;
            }

            const kindLabel = inspection.kind === 'zip' ? '完整压缩备份包 (.zip)' : 'JSON 备份文件 (.json)';
            const exportedLabel = inspection.exportedAt
                ? (() => {
                      const parsed = dayjs(inspection.exportedAt);
                      return parsed.isValid() ? parsed.format('YYYY-MM-DD HH:mm:ss') : '未知时间';
                  })()
                : '未记录';
            const summary = inspection.summary;

            confirmOpened = true;
            browserImportConfirmRef.current = modal.confirm({
                ...confirmModalClassNames,
                title: '确认从备份文件恢复？',
                content: (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                        <div>备份类型：{kindLabel}</div>
                        <div>导出时间：{exportedLabel}</div>
                        {summary && (
                            <div>
                                数据概览：任务 {summary.tasks} 项 · 习惯 {summary.habits} 项 · 日记 {summary.journals} 篇 · 专注 {summary.focusLogs} 条 · 长期记忆 {summary.memoryItems} 条 · 笔记 {summary.notesFiles} 个
                            </div>
                        )}
                        {inspection.warnings.length > 0 && (
                            <div style={{ color: 'var(--lm-ds-warning-base, #D97706)' }}>
                                注意：{inspection.warnings.map((w) => toBackupUserWarning(w)).filter(Boolean).join('；')}
                            </div>
                        )}
                        <div>覆盖前会自动在本机备份目录生成恢复前应急备份。</div>
                        <div style={{ color: 'var(--lm-ds-label-secondary, var(--lm-paper-text-secondary))', fontSize: 12 }}>
                            AI 接口密钥因本机系统加密绑定未随备份迁移，换机恢复后请到 AI 助手设置重新填写保存。
                        </div>
                    </div>
                ),
                okText: '确认恢复',
                cancelText: '取消',
                okType: 'danger',
                onCancel: () => {
                    browserImportConfirmRef.current = null;
                    if (!reloadingAfterMutationRef.current) {
                        backupBusyRef.current = false;
                        setBackupBusy(false);
                    }
                },
                onOk: async () => {
                    browserImportConfirmRef.current = null;
                    backupBusyRef.current = true;
                    setBackupBusy(true);
                    try {
                        const restored = await restorePackage({
                            filePath: inspection.filePath,
                        });
                        reloadingAfterMutationRef.current = true;
                        applyRestoredRendererPrefs(restored.rendererPrefs);
                        message.success(
                            `数据恢复完成（恢复前应急备份已保存至 ${restored.preRestoreBackupPath}），页面即将刷新`,
                        );
                        setTimeout(() => window.location.reload(), 1500);
                    } catch (error) {
                        backupBusyRef.current = false;
                        setBackupBusy(false);
                        message.error(toAppUserFriendlyError(error, '备份导入失败，请确认文件完整有效'));
                    }
                },
            });
        } catch (error) {
            if (!visibleRef.current) return;
            message.error(toAppUserFriendlyError(error, '备份导入失败，请确认文件完整有效'));
        } finally {
            if (!confirmOpened && !reloadingAfterMutationRef.current) {
                backupBusyRef.current = false;
                setBackupBusy(false);
            }
        }
    };

    const importLoadSeqRef = useRef(0);
    const handleImport: UploadProps['beforeUpload'] = (file) => {
        if (backupBusyRef.current || savingRef.current || reloadingAfterMutationRef.current || browserImportConfirmRef.current) return false;
        const seq = ++importLoadSeqRef.current;
        backupBusyRef.current = true;
        setBackupBusy(true);
        if (importReaderRef.current) {
            try { importReaderRef.current.abort(); } catch { /* ignore */ }
            importReaderRef.current = null;
        }
        const reader = new FileReader();
        importReaderRef.current = reader;
        reader.onloadend = () => {
            if (importReaderRef.current === reader) importReaderRef.current = null;
        };
        reader.onerror = () => {
            if (importReaderRef.current === reader) importReaderRef.current = null;
            if (seq !== importLoadSeqRef.current || !visibleRef.current) return;
            if (!reloadingAfterMutationRef.current) {
                backupBusyRef.current = false;
                setBackupBusy(false);
            }
            message.error('无法读取这份备份文件，请确认文件完整有效');
        };
        reader.onload = async (e) => {
            if (seq !== importLoadSeqRef.current || !visibleRef.current) return;
            try {
                const content = e.target?.result as string;
                const data = JSON.parse(content) as DBData;

                if (!Array.isArray(data.tasks) || !Array.isArray(data.habits)) {
                    throw new Error('Invalid data format');
                }

                browserImportConfirmRef.current = modal.confirm({
                    ...confirmModalClassNames,
                    title: '确认导入数据？',
                    content: '导入会覆盖当前已有数据，建议先导出一次备份。',
                    okText: '确认导入',
                    cancelText: '取消',
                    okType: 'danger',
                    onCancel: () => {
                        browserImportConfirmRef.current = null;
                        if (!reloadingAfterMutationRef.current) {
                            backupBusyRef.current = false;
                            setBackupBusy(false);
                        }
                    },
                    onOk: async () => {
                        browserImportConfirmRef.current = null;
                        if (reloadingAfterMutationRef.current || !visibleRef.current) {
                            return;
                        }
                        backupBusyRef.current = true;
                        setBackupBusy(true);
                        try {
                            await replaceAllData(data);
                            reloadingAfterMutationRef.current = true;
                            message.success('数据导入成功，页面即将刷新');
                            setTimeout(() => window.location.reload(), 1500);
                        } catch (error) {
                            backupBusyRef.current = false;
                            setBackupBusy(false);
                            message.error(toAppUserFriendlyError(error, '数据导入失败，请确认文件完整有效'));
                        }
                    },
                });
            } catch (error) {
                if (!reloadingAfterMutationRef.current) {
                    backupBusyRef.current = false;
                    setBackupBusy(false);
                }
                message.error('无法读取这份备份文件，请确认文件完整有效');
            }
        };
        reader.readAsText(file);
        return false;
    };

    const handleClearData = () => {
        if (backupBusyRef.current || savingRef.current || reloadingAfterMutationRef.current || clearConfirmRef.current) {
            return;
        }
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
            onCancel: () => {
                clearConfirmRef.current = null;
            },
            onOk: async () => {
                if (confirmText.trim() !== '删除') {
                    message.error('请输入“删除”确认');
                    return;
                }
                if (backupBusyRef.current || reloadingAfterMutationRef.current) {
                    return;
                }
                clearConfirmRef.current = null;
                backupBusyRef.current = true;
                setBackupBusy(true);
                try {
                    await clearAllData({ keepSettings: true });
                    reloadingAfterMutationRef.current = true;
                    localStorage.removeItem('customBackgrounds');
                    localStorage.removeItem('customNoises');
                    localStorage.removeItem('focusSettings');

                    message.success('所有本地数据已清除');
                    setTimeout(() => window.location.reload(), 1000);
                } catch (error) {
                    backupBusyRef.current = false;
                    setBackupBusy(false);
                    message.error(toAppUserFriendlyError(error, '清除数据失败，请稍后重试'));
                }
            },
        });
        clearConfirmRef.current = confirmModal;
        confirmModal.update({ okButtonProps: { disabled: true } });
    };

    const handleSelectExportPath = async () => {
        if (selectingExportPathRef.current || backupBusyRef.current || savingRef.current) {
            return;
        }
        if (!window.electronAPI?.selectDirectory && !window.electronAPI?.selectMedia) {
            message.warning('此功能仅在桌面端可用');
            return;
        }

        selectingExportPathRef.current = true;
        try {
            const res = window.electronAPI.selectDirectory
                ? await window.electronAPI.selectDirectory()
                : await window.electronAPI.selectMedia!({ mode: 'folder' });
            const dir = getSelectedDirFromMediaSelect(res);
            if (dir) {
                form.setFields([{ name: 'exportPath', value: dir, touched: true }]);
            }
        } catch (error) {
            console.error('Failed to select export directory', error);
            message.error('导出路径选择失败');
        } finally {
            selectingExportPathRef.current = false;
        }
    };

    const useNativeBackupImport = Boolean(
        window.electronAPI?.backupPickAndInspect && window.electronAPI?.backupRestorePackage,
    );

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
                                        <button
                                            type="button"
                                            aria-label="更换头像"
                                            className="user-options-paper__avatar-trigger"
                                        >
                                            <DSAvatar
                                                variant="image"
                                                size="large"
                                                src={avatarUrl || DEFAULT_AVATAR}
                                                style={{ width: 72, height: 72, backgroundColor: 'var(--lm-ds-theme-base)' }}
                                            />
                                            <span className="user-options-paper__avatar-badge" aria-hidden="true">
                                                <FigmaIcon name="settings" size={12} style={{ color: 'var(--lm-ds-label-secondary)' }} />
                                            </span>
                                        </button>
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
                <UserOptionsDisplayTab
                    form={form}
                    sectionTitleStyle={sectionTitleStyle}
                    enableDailySummaryDrag={visible}
                    onSyncBaselineFields={syncHydratedBaselineFields}
                />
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
                                            <Option value="YYYY-MM-DD">2026-12-31（年-月-日）</Option>
                                            <Option value="YYYY年MM月DD日">2026年12月31日</Option>
                                            <Option value="MM/DD/YYYY">12/31/2026（月/日/年）</Option>
                                            <Option value="DD.MM.YYYY">31.12.2026（日.月.年）</Option>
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
                <UserOptionsFocusTab
                    form={form}
                    sectionTitleStyle={sectionTitleStyle}
                />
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
                <UserOptionsAiTab
                    form={form}
                    sectionTitleStyle={sectionTitleStyle}
                    aiSecretStatus={aiSecretStatus}
                    aiKeyDraft={aiKeyDraft}
                    aiValidationLoading={aiValidationLoading}
                    aiValidationResult={aiValidationResult}
                    aiModelDiscoveryLoading={aiModelDiscoveryLoading}
                    aiModelDiscoveryResult={aiModelDiscoveryResult}
                    aiWebSearchKeyStatus={aiWebSearchKeyStatus}
                    aiWebSearchKeyDraft={aiWebSearchKeyDraft}
                    aiWebSearchKeySaving={aiWebSearchKeySaving}
                    showWebSearchKey={showWebSearchKey}
                    onAiKeyDraftChange={handleAiKeyDraftChange}
                    onValidateAiConnection={handleValidateAiConnection}
                    onAiProviderPresetChange={handleAiProviderPresetChange}
                    onAiBaseUrlCommit={handleAiBaseUrlCommit}
                    onAiKeyBlur={handleAiKeyBlur}
                    onAiKeyPressEnter={handleAiKeyPressEnter}
                    onAiWebSearchKeyDraftChange={setAiWebSearchKeyDraft}
                    onToggleShowWebSearchKey={() => setShowWebSearchKey((prev) => !prev)}
                    onSaveWebSearchKey={() => void saveAIWebSearchKey()}
                    onClearWebSearchKey={() => void clearAIWebSearchKey()}
                />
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
                <UserOptionsDataTab
                    form={form}
                    backupBusy={backupBusy || saving}
                    onSelectExportPath={handleSelectExportPath}
                    onExport={handleExport}
                    onExportJson={handleExportJson}
                    onPickAndImport={handlePickAndImport}
                    useNativeImport={useNativeBackupImport}
                    onImport={handleImport}
                    onClearData={handleClearData}
                />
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
                <UserOptionsAboutTab
                    appIconUrl={appIconUrl}
                    appVersion={appVersion}
                    coreSpirit={coreSpirit}
                />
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
            closeDisabled={saving || backupBusy}
            footer={[
                <DSButton
                    key="close"
                    intent="solid"
                    mode="secondary"
                    disabled={saving || backupBusy}
                    onClick={handleRequestClose}
                >
                    关闭
                </DSButton>,
                <DSButton
                    key="save"
                    intent="themed"
                    mode="primary"
                    aria-label="保存设置"
                    onClick={() => void handleSave()}
                    loading={saving}
                    disabled={loading || !settings || saving || backupBusy}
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
                        aria-orientation="vertical"
                        onKeyDown={(event) => {
                            const currentIndex = USER_OPTIONS_SECTION_KEYS.indexOf(activeTab);
                            let nextIndex: number | null = null;
                            if (event.key === 'ArrowDown') {
                                nextIndex = (currentIndex + 1) % USER_OPTIONS_SECTION_KEYS.length;
                            } else if (event.key === 'ArrowUp') {
                                nextIndex =
                                    (currentIndex - 1 + USER_OPTIONS_SECTION_KEYS.length)
                                    % USER_OPTIONS_SECTION_KEYS.length;
                            } else if (event.key === 'Home') {
                                nextIndex = 0;
                            } else if (event.key === 'End') {
                                nextIndex = USER_OPTIONS_SECTION_KEYS.length - 1;
                            }
                            if (nextIndex === null) return;
                            event.preventDefault();
                            const nextKey = USER_OPTIONS_SECTION_KEYS[nextIndex];
                            sectionTabRefs.current[nextKey]?.focus();
                            scrollToOptionsSection(nextKey);
                        }}
                    >
                        {sections.map((section) => (
                            <button
                                key={section.key}
                                ref={(node) => {
                                    sectionTabRefs.current[section.key] = node;
                                }}
                                id={`user-options-tab-${section.key}`}
                                type="button"
                                role="tab"
                                tabIndex={activeTab === section.key ? 0 : -1}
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
