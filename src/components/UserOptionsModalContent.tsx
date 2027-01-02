import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { App } from 'antd';
import type { UploadProps } from 'antd';
import dayjs from 'dayjs';
import {
  clearAllData,
  consumeLastDBCleanupWarnings,
  DEFAULT_SETTINGS,
  getDB,
  replaceAllData,
} from '../services/db';
import { DB_UPDATED_EVENT } from '../services/dbEvents';
import { toAppUserFriendlyError, toBackupUserWarning } from '../shared/userFacingErrors';
import { buildBackupExportBaseName } from '../shared/brand';
import type { AppSettings, DBData } from '../types';
import type { BackupRendererPrefs } from '../types/backup';
import type {
  AIConnectionValidationResult,
  AIModelDiscoveryResult,
  AIProviderPreset,
  AISecretStatus,
} from '../shared/ai/providerTypes';
import { getAIProviderPreset, isPlaceholderProviderBaseUrl } from '../shared/ai/providerPresets';
import { resolveAIEndpointProfile } from '../shared/ai/endpointProfile';
import appIconUrl from '../assets/logo-128.webp';
import { useCoreSpirit } from '../hooks/useAphorism';
import { getSelectedDirFromMediaSelect, normalizeExportDir } from '../utils/exportPath';
import {
  aiConnectionValidationService,
  doesAIValidationMatchConfig,
  normalizeEndpointForComparison,
} from '../services/aiConnectionValidation';
import { aiModelDiscoveryService } from '../services/aiModelDiscovery';
import {
  aiSecretStore,
  type AISecretStatusWithMeta,
} from '../services/aiSecretStore';
import { redactSensitiveText } from '../shared/ai/userFacingCopy';
import { getElectronAPIWithAIStream } from '../types/aiStream';
import { useTransientScrollbar } from '../hooks/useTransientScrollbar';
import {
  getExternalAgentWriteBlockedMessage,
  isExternalAgentWriteBlocked,
  trackInflightRendererFlush,
} from '../services/externalAgentLeaseState';
import { PaperModal } from './paper';
import { DSButton, DSGhostButton, DSInput, FigmaIcon } from './design-system';
import { DEFAULT_UI_ZOOM_FACTOR, mergeSettings } from '../shared/settings';
import { isOverlayElementVisible } from '../utils/overlayVisibility';
import {
  computeSettingsSearchState,
  normalizeUserOptionsTab,
  USER_OPTIONS_NAV_GROUPS,
  USER_OPTIONS_SECTION_KEYS,
  type UserOptionsSectionKey,
} from './settings/settingsSearch';
import { useSettingsAutosave } from './settings/useSettingsAutosave';
import UserOptionsGeneralTab from './settings/UserOptionsGeneralTab';
import UserOptionsDisplayTab from './settings/UserOptionsDisplayTab';
import UserOptionsScheduleTab from './settings/UserOptionsScheduleTab';
import UserOptionsFocusTab from './settings/UserOptionsFocusTab';
import UserOptionsAiTab from './settings/UserOptionsAiTab';
import UserOptionsDataTab, { type DataOverviewCounts } from './settings/UserOptionsDataTab';
import UserOptionsAboutTab from './settings/UserOptionsAboutTab';
import HomeTemplateStudioModal from '../pages/home/HomeTemplateStudioModal';
import {
  buildJournalTemplateContextFromData,
  dispatchJournalTemplatesChanged,
  loadJournalTemplateStore,
  SAMPLE_TEMPLATE_CONTEXT,
  toPersistedJournalTemplateStore,
  type JournalTemplateContext,
  type JournalTemplateStore,
} from '../services/dailyJournalTemplates';
import { formatLogicalDate } from '../utils/logicalDate';
import './settings/settings-paper.css';

interface UserOptionsModalProps {
  visible: boolean;
  onClose: () => void;
  initialTab?: string;
  initialAiProviderPreset?: AIProviderPreset;
  onOpenMemoryCenter?: () => void;
}

const AI_KEY_JUST_SAVED_RESET_MS = 2200;
const CLOSE_RESET_DELAY_MS = 600;
const NON_TEXT_INPUT_TYPES = new Set([
  'radio',
  'checkbox',
  'range',
  'button',
  'submit',
  'reset',
  'file',
  'color',
  'image',
]);

const isEditableTarget = (target: HTMLElement | null): boolean => {
  if (!target) return false;
  if (target.isContentEditable) return true;
  if (target.tagName === 'TEXTAREA' || target.tagName === 'SELECT') return true;
  if (target.tagName === 'INPUT') {
    const inputType = (target as HTMLInputElement).type?.toLowerCase() || 'text';
    return !NON_TEXT_INPUT_TYPES.has(inputType);
  }
  return false;
};

const DEFAULT_AI_SETTINGS: AppSettings['ai'] = {
  providerPreset: 'openai',
  baseUrl: 'https://api.openai.com/v1',
  model: undefined,
  enableStreaming: true,
  allowWellnessWrites: true,
  replyLength: 'detailed',
  lastValidatedAt: null,
  lastValidation: null,
  weeklyReflectionSchedule: {
    enabled: false,
    weekday: 'sunday',
    lastPromptedDate: null,
  },
};

interface PendingAiKeyWriteRequest {
  value: string;
  showSavedToast: boolean;
  forceClear: boolean;
  skipModelDiscovery: boolean;
  confirmBinding?: boolean;
  binding: ConfirmedAiKeyEndpoint;
}

interface ConfirmedAiKeyEndpoint {
  providerPreset: AIProviderPreset;
  endpointKey: string;
}

const formatSafeLogError = (error: unknown): string => {
  const raw = error instanceof Error
    ? error.message
    : (typeof error === 'string' ? error : String(error ?? 'unknown error'));
  return redactSensitiveText(raw);
};

const stripPresetStatuses = (status: AISecretStatusWithMeta): AISecretStatusWithMeta => {
  const { presetStatuses: _ignored, ...rest } = status;
  return rest;
};

const mergePresetRootStatus = (
  prevRoot: AISecretStatusWithMeta | null,
  targetPreset: AIProviderPreset,
  nextStatus: AISecretStatusWithMeta,
): AISecretStatusWithMeta => {
  const singleNext = stripPresetStatuses(nextStatus);
  const nextPresetStatuses: Record<string, AISecretStatusWithMeta> = {};
  if (prevRoot?.presetStatuses) {
    for (const [presetKey, entry] of Object.entries(prevRoot.presetStatuses)) {
      if (entry) {
        nextPresetStatuses[presetKey] = stripPresetStatuses(entry);
      }
    }
  } else if (prevRoot?.confirmedEndpoint?.providerPreset) {
    const legacyPreset = prevRoot.confirmedEndpoint.providerPreset;
    nextPresetStatuses[legacyPreset] = stripPresetStatuses(prevRoot);
  }
  nextPresetStatuses[targetPreset] = singleNext;
  return {
    ...singleNext,
    presetStatuses: nextPresetStatuses,
  };
};

const resolvePresetSecretStatus = (
  baseStatus: AISecretStatusWithMeta | null,
  providerPreset?: AIProviderPreset | null,
): AISecretStatusWithMeta | null => {
  if (!baseStatus) return null;
  if (!providerPreset) return baseStatus;
  const presetMap = baseStatus.presetStatuses;
  if (presetMap && Object.prototype.hasOwnProperty.call(presetMap, providerPreset)) {
    return {
      ...presetMap[providerPreset]!,
      presetStatuses: presetMap,
    };
  }
  const boundPreset = baseStatus.confirmedEndpoint?.providerPreset;
  if (boundPreset && boundPreset !== providerPreset) {
    return {
      hasKey: false,
      storageMode: baseStatus.storageMode,
      canPersist: baseStatus.canPersist,
      secretVersion: 0,
      presetStatuses: presetMap,
    };
  }
  return baseStatus;
};

const confirmModalClassNames = {
  rootClassName: 'settings-paper-confirm-root',
  className: 'settings-paper-confirm',
};

const RENDERER_PREF_STORAGE_KEYS: ReadonlyArray<[keyof BackupRendererPrefs, string]> = [
  ['dailyJournalTemplate', 'dailyJournalTemplate'],
  ['dailyJournalTemplatesV1', 'dailyJournalTemplatesV1'],
  ['focusSettings', 'focusSettings'],
  ['sidebarOrder', 'sidebarOrder'],
  ['sidebarOrderVersion', 'sidebarOrderVersion'],
  ['sidebarCollapsed', 'sidebarCollapsed'],
  ['notesShowTags', 'notesShowTags'],
  ['customBackgrounds', 'customBackgrounds'],
  ['customNoises', 'customNoises'],
];

const VOLATILE_DRAFT_LOCAL_STORAGE_KEYS = [
  'lifemanager:daily-summary-unsaved-journal-drafts',
  'lifemanager:daily-summary-conflict-journal-drafts',
  'lifemanager:ai-assistant-draft',
  'lifemanager:ai-assistant-draft:corrupt-backup',
  'lifemanager:ai-assistant-draft:corrupt-backup-at',
  'focus_active',
] as const;

const clearVolatileLocalDraftsAfterDataMutation = (): void => {
  for (const key of VOLATILE_DRAFT_LOCAL_STORAGE_KEYS) {
    try {
      localStorage.removeItem(key);
    } catch {
      // Ignore localStorage cleanup errors after database mutation.
    }
  }
  try {
    sessionStorage.setItem('lifemanager:skip-auto-template-once', '1');
  } catch {
    // Ignore sessionStorage errors.
  }
};

const collectSafeRendererPrefs = (): BackupRendererPrefs => {
  const collected: BackupRendererPrefs = {};
  for (const [prefKey, storageKey] of RENDERER_PREF_STORAGE_KEYS) {
    try {
      const value = localStorage.getItem(storageKey);
      if (typeof value === 'string') {
        collected[prefKey] = value;
      }
    } catch {
      // Ignore localStorage errors.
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
      // Ignore localStorage errors.
    }
  }
};

const prefersReducedMotion = (): boolean =>
  Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);

const countActiveRecords = (db: Partial<DBData>): DataOverviewCounts => {
  const countArr = (items?: Array<{ deletedAt?: string | null }>) =>
    Array.isArray(items) ? items.filter((item) => !item?.deletedAt).length : 0;
  const journalsCount =
    db.journals && typeof db.journals === 'object' && !Array.isArray(db.journals)
      ? Object.values(db.journals).filter(
          (entry) =>
            Boolean(entry && typeof entry === 'object' && !Array.isArray(entry))
            && (
              (typeof entry.lifeLog === 'string' && entry.lifeLog.trim().length > 0)
              || entry.showInLibrary === true
            ),
        ).length
      : 0;
  return {
    tasks: countArr(db.tasks),
    habits: countArr(db.habits),
    journals: journalsCount,
    focusLogs: countArr(db.focusLogs),
  };
};

const UserOptionsModalContent: React.FC<UserOptionsModalProps> = ({
  visible,
  onClose,
  initialTab = 'profile',
  initialAiProviderPreset,
  onOpenMemoryCenter,
}) => {
  const { message, modal } = App.useApp();
  const normalizedInitialTab = normalizeUserOptionsTab(initialTab);
  const [activeTab, setActiveTab] = useState<UserOptionsSectionKey>(normalizedInitialTab);
  const [searchQuery, setSearchQuery] = useState('');
  const [backupBusy, setBackupBusy] = useState(false);
  const [appVersion, setAppVersion] = useState<string>('1.0.0');
  const [dataCounts, setDataCounts] = useState<DataOverviewCounts | null>(null);
  const coreSpirit = useCoreSpirit();
  const contentScrollbar = useTransientScrollbar();

  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const pageScrollRef = useRef<HTMLDivElement | null>(null);
  const sectionRefs = useRef<Partial<Record<UserOptionsSectionKey, HTMLElement | null>>>({});
  const sectionTabRefs = useRef<Partial<Record<UserOptionsSectionKey, HTMLButtonElement | null>>>({});
  const programmaticScrollTimeoutRef = useRef<number | null>(null);
  const programmaticScrollCleanupRef = useRef<(() => void) | null>(null);
  const scrollAnimationFrameRef = useRef<number | null>(null);
  const initialAnchorCancelledRef = useRef(false);
  const lastProgrammaticScrollTopRef = useRef<number | null>(null);
  const programmaticScrollBehaviorRef = useRef<ScrollBehavior>('auto');
  const closeConfirmRef = useRef<ReturnType<typeof modal.confirm> | null>(null);
  const clearConfirmRef = useRef<ReturnType<typeof modal.confirm> | null>(null);
  const browserImportConfirmRef = useRef<ReturnType<typeof modal.confirm> | null>(null);
  const backupBusyRef = useRef(false);
  const reloadingAfterMutationRef = useRef(false);
  const selectingExportPathRef = useRef(false);
  const aiValidationInFlightRef = useRef(false);
  const aiValidationRequestIdRef = useRef(0);
  const aiWebSearchKeySavingRef = useRef(false);
  const webSearchKeyOpSeqRef = useRef(0);
  const aiWebSearchKeyDraftRef = useRef('');
  const avatarLoadSeqRef = useRef(0);
  const importLoadSeqRef = useRef(0);
  const settingsLoadSeqRef = useRef(0);
  const webSearchLoadSeqRef = useRef(0);
  const avatarReaderRef = useRef<FileReader | null>(null);
  const importReaderRef = useRef<FileReader | null>(null);

  const [aiSecretStatus, setAiSecretStatus] = useState<AISecretStatusWithMeta | null>(null);
  const [aiSecretLoading, setAiSecretLoading] = useState(false);
  const [aiSecretBusyPreset, setAiSecretBusyPreset] = useState<AIProviderPreset | null>(null);
  const [aiSecretHydrated, setAiSecretHydrated] = useState(false);
  const [aiWebSearchKeyStatus, setAiWebSearchKeyStatus] = useState<AISecretStatus | null>(null);
  const [aiWebSearchKeyDraft, setAiWebSearchKeyDraft] = useState('');
  const [aiWebSearchKeySaving, setAiWebSearchKeySaving] = useState(false);
  const [showWebSearchKey, setShowWebSearchKey] = useState(false);
  const [aiKeyDraft, setAiKeyDraft] = useState('');
  const [aiValidationLoading, setAiValidationLoading] = useState(false);
  const [aiValidationResult, setAiValidationResult] = useState<AIConnectionValidationResult | null>(null);
  const [aiModelDiscoveryLoading, setAiModelDiscoveryLoading] = useState(false);
  const [aiModelDiscoveryResult, setAiModelDiscoveryResult] = useState<AIModelDiscoveryResult | null>(null);
  const [aiEndpointNeedsKeyConfirm, setAiEndpointNeedsKeyConfirm] = useState(false);
  const [aiKeySaveStatus, setAiKeySaveStatus] = useState<
    'idle' | 'pending' | 'saving' | 'just-saved' | 'error'
  >('idle');
  const [aiKeySaveError, setAiKeySaveError] = useState<string | null>(null);
  const [resetSessionToken, setResetSessionToken] = useState(0);
  const [resetDefaultsConfirmOpen, setResetDefaultsConfirmOpen] = useState(false);
  const [templateStudioOpen, setTemplateStudioOpen] = useState(false);
  const [templateStudioContext, setTemplateStudioContext] = useState<JournalTemplateContext>(SAMPLE_TEMPLATE_CONTEXT);
  const [templateStudioTargetDate, setTemplateStudioTargetDate] = useState<string | undefined>(undefined);

  const aiModelDiscoveryRequestIdRef = useRef(0);
  const aiModelDiscoveryHandledKeyRef = useRef<string | null>(null);
  const aiModelDiscoverySkipNextEffectRef = useRef(false);
  const aiModelDiscoveryTimerRef = useRef<number | null>(null);
  const confirmedKeyEndpointRef = useRef<ConfirmedAiKeyEndpoint | null>(null);
  const hydratedAiEndpointRef = useRef<ConfirmedAiKeyEndpoint | null>(null);
  const aiKeyClearedInSessionRef = useRef(false);
  const aiEndpointNeedsKeyConfirmRef = useRef(false);
  const aiKeyStatusResetTimerRef = useRef<number | null>(null);
  const aiKeyDraftRef = useRef('');
  const aiRootSecretStatusRef = useRef<AISecretStatusWithMeta | null>(null);
  const aiSecretLoadingRef = useRef(false);
  const aiKeyTouchedRef = useRef(false);
  const aiKeyPendingForceClearPresetsRef = useRef<Set<AIProviderPreset>>(new Set());
  const aiKeyPersistInFlightRef = useRef<Promise<boolean> | null>(null);
  const pendingAiKeyWritesRef = useRef<PendingAiKeyWriteRequest[]>([]);
  const lastAiKeyPersistOkRef = useRef(true);
  const closingInFlightRef = useRef(false);
  const discardedOnCloseRef = useRef(false);
  const closeFlushPromiseRef = useRef<Promise<void> | null>(null);
  const closeResetTimerRef = useRef<number | null>(null);
  const pendingVisualResetRef = useRef(false);
  const wasVisibleRef = useRef(false);
  const mountedRef = useRef(true);
  const visibleRef = useRef(visible);
  visibleRef.current = visible;

  const showAutosaveError = useCallback((msg: string) => {
    message.error(msg);
  }, [message]);

  const {
    settings,
    settingsRef,
    webSearchConfig,
    saveStatus,
    saveError,
    hydrateSettings,
    hydrateWebSearchConfig,
    applyExternalSnapshot,
    applyExternalZoomFactor,
    commitSettings,
    flushPendingSaves,
    hasPendingWork,
    cancelPendingAutosave,
    resetAutosaveState,
  } = useSettingsAutosave({ onError: showAutosaveError });

  const searchState = useMemo(
    () => computeSettingsSearchState(searchQuery),
    [searchQuery],
  );
  const isSearchingRef = useRef(searchState.isSearching);
  isSearchingRef.current = searchState.isSearching;

  const cleanupModalTransientResources = useCallback((options?: { preservePendingAiKey?: boolean }) => {
    const preservePendingAiKey = Boolean(options?.preservePendingAiKey);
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
    webSearchKeyOpSeqRef.current += 1;
    aiWebSearchKeySavingRef.current = false;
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
    if (aiKeyStatusResetTimerRef.current !== null) {
      window.clearTimeout(aiKeyStatusResetTimerRef.current);
      aiKeyStatusResetTimerRef.current = null;
    }
    if (closeResetTimerRef.current !== null) {
      window.clearTimeout(closeResetTimerRef.current);
      closeResetTimerRef.current = null;
    }
    if (!preservePendingAiKey) {
      aiKeyTouchedRef.current = false;
      aiKeyPendingForceClearPresetsRef.current.clear();
      pendingAiKeyWritesRef.current = [];
      aiKeyDraftRef.current = '';
      aiRootSecretStatusRef.current = null;
    }
    closingInFlightRef.current = false;
  }, []);

  const updateAiEndpointNeedsKeyConfirm = useCallback((next: boolean) => {
    aiEndpointNeedsKeyConfirmRef.current = next;
    setAiEndpointNeedsKeyConfirm(next);
  }, []);

  const doesEndpointMatchConfirmedKey = useCallback((
    providerPreset: AIProviderPreset,
    baseUrl?: string | null,
  ): boolean => {
    const confirmed = confirmedKeyEndpointRef.current;
    if (!confirmed) return true;
    return (
      confirmed.providerPreset === providerPreset
      && confirmed.endpointKey === normalizeEndpointForComparison(baseUrl)
    );
  }, []);

  const resetVisualSessionState = useCallback(() => {
    resetAutosaveState();
    if (!reloadingAfterMutationRef.current) {
      backupBusyRef.current = false;
      setBackupBusy(false);
    }
    selectingExportPathRef.current = false;
    aiWebSearchKeySavingRef.current = false;
    setDataCounts(null);
    setAiSecretStatus(null);
    setAiSecretLoading(false);
    setAiSecretBusyPreset(null);
    setAiSecretHydrated(false);
    aiSecretLoadingRef.current = false;
    aiKeyTouchedRef.current = false;
    aiKeyPendingForceClearPresetsRef.current.clear();
    pendingAiKeyWritesRef.current = [];
    lastAiKeyPersistOkRef.current = true;
    aiKeyDraftRef.current = '';
    aiRootSecretStatusRef.current = null;
    setAiKeyDraft('');
    setAiKeySaveStatus('idle');
    setAiKeySaveError(null);
    setAiWebSearchKeyStatus(null);
    aiWebSearchKeyDraftRef.current = '';
    setAiWebSearchKeyDraft('');
    setAiWebSearchKeySaving(false);
    setShowWebSearchKey(false);
    setAiValidationLoading(false);
    setAiValidationResult(null);
    aiModelDiscoveryHandledKeyRef.current = null;
    aiModelDiscoverySkipNextEffectRef.current = false;
    confirmedKeyEndpointRef.current = null;
    hydratedAiEndpointRef.current = null;
    aiKeyClearedInSessionRef.current = false;
    updateAiEndpointNeedsKeyConfirm(false);
    setAiModelDiscoveryLoading(false);
    setAiModelDiscoveryResult(null);
    setSearchQuery('');
  }, [resetAutosaveState, updateAiEndpointNeedsKeyConfirm]);

  const fetchSettings = useCallback(async () => {
    const seq = ++settingsLoadSeqRef.current;
    try {
      const dbData = await getDB();
      if (!visibleRef.current || seq !== settingsLoadSeqRef.current) return;
      setDataCounts(countActiveRecords(dbData));
      const baseRaw = dbData.settings ?? DEFAULT_SETTINGS;
      const hydrated = hydrateSettings(baseRaw);
      const hydratedPreset = hydrated.ai?.providerPreset ?? DEFAULT_AI_SETTINGS.providerPreset;
      hydratedAiEndpointRef.current = {
        providerPreset: hydratedPreset,
        endpointKey: normalizeEndpointForComparison(hydrated.ai?.baseUrl),
      };
      if (aiRootSecretStatusRef.current) {
        setAiSecretStatus(resolvePresetSecretStatus(aiRootSecretStatusRef.current, hydratedPreset));
      }
      setAiValidationResult(hydrated.ai?.lastValidation ?? null);
    } catch (error) {
      if (!visibleRef.current || seq !== settingsLoadSeqRef.current) return;
      console.error('Failed to load settings', formatSafeLogError(error));
      message.error('设置加载失败');
    }
  }, [hydrateSettings, message]);

  const fetchAISecretStatus = useCallback(async () => {
    if (!window.electronAPI?.aiSecretReadStatus) {
      aiRootSecretStatusRef.current = null;
      setAiSecretStatus(null);
      aiKeyDraftRef.current = '';
      setAiKeyDraft('');
      setAiSecretHydrated(true);
      return;
    }
    try {
      setAiSecretLoading(true);
      aiSecretLoadingRef.current = true;
      const rootStatus = await aiSecretStore.readStatus();
      if (!visibleRef.current || aiKeyTouchedRef.current || aiKeyPersistInFlightRef.current) {
        return;
      }
      aiRootSecretStatusRef.current = rootStatus;
      const activePreset = settingsRef.current?.ai?.providerPreset ?? DEFAULT_AI_SETTINGS.providerPreset;
      setAiSecretStatus(resolvePresetSecretStatus(rootStatus, activePreset));
      // 写only 输入框：绝不把已保存密钥明文回填到 React state / ref。
      aiKeyDraftRef.current = '';
      setAiKeyDraft('');
      aiKeyPendingForceClearPresetsRef.current.clear();
      setAiKeySaveError(null);
      setAiKeySaveStatus('idle');
    } catch (error) {
      console.error('Failed to load AI secret status', formatSafeLogError(error));
      if (!visibleRef.current || aiKeyTouchedRef.current || aiKeyPersistInFlightRef.current) {
        return;
      }
      aiRootSecretStatusRef.current = null;
      setAiSecretStatus(null);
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
  }, [settingsRef]);

  const fetchAIWebSearchConfig = useCallback(async () => {
    const seq = ++webSearchLoadSeqRef.current;
    const electronAPI = getElectronAPIWithAIStream();
    if (!electronAPI?.aiWebSearchReadConfig || !electronAPI?.aiSearchSecretReadStatus) {
      if (!visibleRef.current || seq !== webSearchLoadSeqRef.current) return;
      hydrateWebSearchConfig({ enabled: false, provider: 'tavily', endpoint: '' });
      setAiWebSearchKeyStatus(null);
      setAiWebSearchKeyDraft('');
      return;
    }
    try {
      const config = await electronAPI.aiWebSearchReadConfig();
      if (!visibleRef.current || seq !== webSearchLoadSeqRef.current) return;
      hydrateWebSearchConfig(config);
      const keyStatus = await electronAPI.aiSearchSecretReadStatus();
      if (!visibleRef.current || seq !== webSearchLoadSeqRef.current) return;
      setAiWebSearchKeyStatus(keyStatus ?? null);
      setAiWebSearchKeyDraft('');
    } catch (error) {
      if (!visibleRef.current || seq !== webSearchLoadSeqRef.current) return;
      console.error('Failed to load web search config', formatSafeLogError(error));
      setAiWebSearchKeyStatus(null);
      setAiWebSearchKeyDraft('');
    }
  }, [hydrateWebSearchConfig]);

  const flushAllPendingSettingsRef = useRef<() => Promise<void>>(async () => undefined);
  const hasPendingAiKeyFlushRef = useRef<() => boolean>(() => false);
  const flushAiApiKeyPersistRef = useRef<() => Promise<boolean>>(async () => true);

  useEffect(() => {
    if (visible) {
      wasVisibleRef.current = true;
      discardedOnCloseRef.current = false;
      if (closeResetTimerRef.current !== null) {
        window.clearTimeout(closeResetTimerRef.current);
        closeResetTimerRef.current = null;
      }
      if (pendingVisualResetRef.current) {
        pendingVisualResetRef.current = false;
        resetVisualSessionState();
      }
      closingInFlightRef.current = false;
      setActiveTab(normalizedInitialTab);
      setSearchQuery('');
      aiKeyTouchedRef.current = false;
      setAiSecretHydrated(false);
      const pendingFlush = closeFlushPromiseRef.current;
      if (pendingFlush) {
        void pendingFlush.finally(() => {
          if (!visibleRef.current) return;
          void fetchSettings();
          void fetchAISecretStatus();
          void fetchAIWebSearchConfig();
        });
      } else {
        void fetchSettings();
        void fetchAISecretStatus();
        void fetchAIWebSearchConfig();
      }
      void (async () => {
        try {
          const v = await window.electronAPI?.getAppVersion?.();
          if (v && visibleRef.current) setAppVersion(v);
        } catch {
          // Ignore version fetch errors
        }
      })();

      const handleDbUpdate = (event: Event) => {
        const detail = (event as CustomEvent<{ key?: string; value?: unknown }>).detail;
        if (detail?.key !== 'settings') {
          return;
        }
        if (detail.value === undefined || detail.value === null) {
          settingsLoadSeqRef.current += 1;
          applyExternalSnapshot(mergeSettings());
          return;
        }
        if (typeof detail.value === 'object' && !Array.isArray(detail.value)) {
          applyExternalSnapshot(detail.value as AppSettings);
          return;
        }
        void fetchSettings();
      };
      const unsubscribeBeforeQuit = window.electronAPI?.onBeforeQuitFlush?.(() =>
        flushAllPendingSettingsRef.current(),
      );
      const handlePageHide = () => {
        if (hasPendingWork() || hasPendingAiKeyFlushRef.current()) {
          void trackInflightRendererFlush('settings-autosave', flushAllPendingSettingsRef.current());
        }
      };
      window.addEventListener(DB_UPDATED_EVENT, handleDbUpdate);
      window.addEventListener('pagehide', handlePageHide);
      return () => {
        window.removeEventListener(DB_UPDATED_EVENT, handleDbUpdate);
        window.removeEventListener('pagehide', handlePageHide);
        unsubscribeBeforeQuit?.();
      };
    }

    const shouldFlushOnExternalClose = (
      wasVisibleRef.current
      && !discardedOnCloseRef.current
      && (hasPendingWork() || hasPendingAiKeyFlushRef.current())
    );
    if (shouldFlushOnExternalClose) {
      wasVisibleRef.current = false;
      const shouldFlushAiKey = hasPendingAiKeyFlushRef.current();
      cleanupModalTransientResources({ preservePendingAiKey: shouldFlushAiKey });
      const tasks: Array<Promise<unknown>> = [];
      if (shouldFlushAiKey) {
        tasks.push(flushAiApiKeyPersistRef.current());
      }
      tasks.push(flushPendingSaves({ allowUnmounted: true }));
      const combinedFlush = Promise.allSettled(tasks).then(() => undefined);
      closeFlushPromiseRef.current = combinedFlush;
      void trackInflightRendererFlush('settings-autosave', combinedFlush);
      void combinedFlush.finally(() => {
        if (closeFlushPromiseRef.current === combinedFlush) {
          closeFlushPromiseRef.current = null;
        }
        if (!visibleRef.current) {
          aiKeyTouchedRef.current = false;
          aiKeyPendingForceClearPresetsRef.current.clear();
          pendingAiKeyWritesRef.current = [];
          aiKeyDraftRef.current = '';
          aiRootSecretStatusRef.current = null;
          setAiKeyDraft('');
          setAiKeySaveStatus('idle');
          setAiKeySaveError(null);
          aiWebSearchKeyDraftRef.current = '';
          setAiWebSearchKeyDraft('');
          setShowWebSearchKey(false);
          setResetSessionToken((prev) => prev + 1);
          pendingVisualResetRef.current = false;
          resetVisualSessionState();
        }
      });
      return undefined;
    }

    cleanupModalTransientResources();
    cancelPendingAutosave();
    if (wasVisibleRef.current) {
      wasVisibleRef.current = false;
      discardedOnCloseRef.current = false;
      setAiKeyDraft('');
      setAiKeySaveStatus('idle');
      setAiKeySaveError(null);
      aiWebSearchKeyDraftRef.current = '';
      setAiWebSearchKeyDraft('');
      setShowWebSearchKey(false);
      setResetSessionToken((prev) => prev + 1);
      pendingVisualResetRef.current = true;
      if (prefersReducedMotion()) {
        pendingVisualResetRef.current = false;
        resetVisualSessionState();
      } else {
        closeResetTimerRef.current = window.setTimeout(() => {
          closeResetTimerRef.current = null;
          if (!visibleRef.current && pendingVisualResetRef.current) {
            pendingVisualResetRef.current = false;
            resetVisualSessionState();
          }
        }, CLOSE_RESET_DELAY_MS);
      }
    }
    return undefined;
  }, [
    applyExternalSnapshot,
    cancelPendingAutosave,
    cleanupModalTransientResources,
    fetchAISecretStatus,
    fetchAIWebSearchConfig,
    fetchSettings,
    flushPendingSaves,
    hasPendingWork,
    normalizedInitialTab,
    resetVisualSessionState,
    visible,
  ]);

  useEffect(() => {
    aiKeyDraftRef.current = aiKeyDraft;
  }, [aiKeyDraft]);

  useEffect(() => {
    aiWebSearchKeyDraftRef.current = aiWebSearchKeyDraft;
  }, [aiWebSearchKeyDraft]);

  const handleAiWebSearchKeyDraftChange = useCallback((value: string) => {
    aiWebSearchKeyDraftRef.current = value;
    setAiWebSearchKeyDraft(value);
  }, []);

  useEffect(() => {
    aiSecretLoadingRef.current = aiSecretLoading;
  }, [aiSecretLoading]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      visibleRef.current = false;
      cleanupModalTransientResources();
    };
  }, [cleanupModalTransientResources]);

  const readAiSecretStatusForModelDiscovery = useCallback(async (
    preferredStatus?: AISecretStatus | null,
  ): Promise<AISecretStatus | null> => {
    if (preferredStatus) return preferredStatus;
    if (aiRootSecretStatusRef.current) {
      const activePreset = settingsRef.current?.ai?.providerPreset ?? DEFAULT_AI_SETTINGS.providerPreset;
      const resolvedFromRef = resolvePresetSecretStatus(aiRootSecretStatusRef.current, activePreset);
      if (resolvedFromRef) return resolvedFromRef;
    }
    if (aiSecretStatus) return aiSecretStatus;
    if (!window.electronAPI?.aiSecretReadStatus) return null;
    try {
      const nextStatus = await aiSecretStore.readStatus();
      aiRootSecretStatusRef.current = nextStatus;
      const activePreset = settingsRef.current?.ai?.providerPreset ?? DEFAULT_AI_SETTINGS.providerPreset;
      const resolved = resolvePresetSecretStatus(nextStatus, activePreset);
      if (visibleRef.current) {
        setAiSecretStatus(resolved);
      }
      return resolved;
    } catch (error) {
      console.error('Failed to load AI secret status for model discovery', formatSafeLogError(error));
      return null;
    }
  }, [aiSecretStatus, settingsRef]);

  const resetAiModelDiscoveryState = useCallback(() => {
    if (aiModelDiscoveryTimerRef.current !== null) {
      window.clearTimeout(aiModelDiscoveryTimerRef.current);
      aiModelDiscoveryTimerRef.current = null;
    }
    aiModelDiscoveryRequestIdRef.current += 1;
    setAiModelDiscoveryLoading(false);
    setAiModelDiscoveryResult(null);
  }, []);

  const clearAiKeyStatusResetTimer = useCallback(() => {
    if (aiKeyStatusResetTimerRef.current !== null) {
      window.clearTimeout(aiKeyStatusResetTimerRef.current);
      aiKeyStatusResetTimerRef.current = null;
    }
  }, []);

  const invalidateAiValidationState = useCallback((options?: { cancelInFlight?: boolean; persistNull?: boolean }) => {
    if (options?.cancelInFlight) {
      aiValidationRequestIdRef.current += 1;
      aiValidationInFlightRef.current = false;
      setAiValidationLoading(false);
    }
    setAiValidationResult(null);
    if (options?.persistNull) {
      commitSettings({
        ai: {
          lastValidatedAt: null,
          lastValidation: null,
        },
      });
    }
  }, [commitSettings]);

  const getAiModelDiscoveryHandledKey = (
    providerPreset: AIProviderPreset,
    baseUrl?: string,
  ) => `${providerPreset}::${normalizeEndpointForComparison(baseUrl)}`;

  const discoverAiModels = useCallback((
    overrides: {
      providerPreset?: AIProviderPreset;
      baseUrl?: string | undefined;
      secretStatus?: AISecretStatus | null;
      confirmedByUser?: boolean;
    } = {},
  ) => {
    if (aiModelDiscoveryTimerRef.current !== null) {
      window.clearTimeout(aiModelDiscoveryTimerRef.current);
      aiModelDiscoveryTimerRef.current = null;
    }

    const currentAi = settingsRef.current?.ai ?? DEFAULT_AI_SETTINGS;
    const providerPreset = overrides.providerPreset ?? currentAi.providerPreset;
    const baseUrl = overrides.baseUrl ?? currentAi.baseUrl;
    const normalizedBaseUrl = typeof baseUrl === 'string' ? baseUrl.trim() : '';
    if (!normalizedBaseUrl) {
      resetAiModelDiscoveryState();
      return;
    }

    if (
      !overrides.confirmedByUser
      && (
        aiEndpointNeedsKeyConfirmRef.current
        || !doesEndpointMatchConfirmedKey(providerPreset, normalizedBaseUrl)
      )
    ) {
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
        if (aiKeyPersistInFlightRef.current) {
          await aiKeyPersistInFlightRef.current;
          if (aiModelDiscoveryRequestIdRef.current !== requestId) return;
        }
        currentSecretStatus = await readAiSecretStatusForModelDiscovery(overrides.secretStatus);
        if (aiModelDiscoveryRequestIdRef.current !== requestId) return;
        if (!currentSecretStatus?.hasKey) {
          setAiModelDiscoveryResult(null);
          return;
        }
        if (overrides.confirmedByUser) {
          confirmedKeyEndpointRef.current = {
            providerPreset,
            endpointKey: normalizeEndpointForComparison(normalizedBaseUrl),
          };
          updateAiEndpointNeedsKeyConfirm(false);
        } else if (
          aiEndpointNeedsKeyConfirmRef.current
          || !doesEndpointMatchConfirmedKey(providerPreset, normalizedBaseUrl)
        ) {
          setAiModelDiscoveryResult(null);
          return;
        }
        const result = await aiModelDiscoveryService.listModels({
          providerPreset,
          baseUrl,
        });
        if (aiModelDiscoveryRequestIdRef.current !== requestId || !visibleRef.current) return;
        const latestAi = settingsRef.current?.ai ?? DEFAULT_AI_SETTINGS;
        const latestProviderPreset = latestAi.providerPreset ?? DEFAULT_AI_SETTINGS.providerPreset;
        const latestEndpointKey = normalizeEndpointForComparison(latestAi.baseUrl);
        if (
          latestProviderPreset !== providerPreset
          || latestEndpointKey !== normalizeEndpointForComparison(normalizedBaseUrl)
        ) {
          return;
        }
        setAiModelDiscoveryResult(result);
      } catch (error) {
        if (aiModelDiscoveryRequestIdRef.current !== requestId || !visibleRef.current) return;
        const latestAi = settingsRef.current?.ai ?? DEFAULT_AI_SETTINGS;
        const latestProviderPreset = latestAi.providerPreset ?? DEFAULT_AI_SETTINGS.providerPreset;
        const latestEndpointKey = normalizeEndpointForComparison(latestAi.baseUrl);
        if (
          latestProviderPreset !== providerPreset
          || latestEndpointKey !== normalizeEndpointForComparison(normalizedBaseUrl)
        ) {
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
  }, [
    doesEndpointMatchConfirmedKey,
    readAiSecretStatusForModelDiscovery,
    resetAiModelDiscoveryState,
    settingsRef,
    updateAiEndpointNeedsKeyConfirm,
  ]);

  const persistAiApiKey = useCallback(async (
    requestedValue = aiKeyDraftRef.current,
    options?: {
      showSavedToast?: boolean;
      forceClear?: boolean;
      skipModelDiscovery?: boolean;
      confirmBinding?: boolean;
    },
  ): Promise<boolean> => {
    const currentAiForEnqueue = settingsRef.current?.ai ?? DEFAULT_AI_SETTINGS;
    const enqueueBinding: ConfirmedAiKeyEndpoint = {
      providerPreset: currentAiForEnqueue.providerPreset ?? DEFAULT_AI_SETTINGS.providerPreset,
      endpointKey: normalizeEndpointForComparison(currentAiForEnqueue.baseUrl),
    };
    const syncPendingForceClearPresets = (inFlightClearPreset?: AIProviderPreset | null) => {
      const next = new Set<AIProviderPreset>();
      for (const item of pendingAiKeyWritesRef.current) {
        if (item.forceClear) {
          next.add(item.binding.providerPreset);
        }
      }
      if (inFlightClearPreset) {
        next.add(inFlightClearPreset);
      }
      aiKeyPendingForceClearPresetsRef.current = next;
    };

    const effectiveForceClear = Boolean(options?.forceClear);
    const hasRealMutation = effectiveForceClear || requestedValue.trim().length > 0;

    if (!hasRealMutation) {
      while (aiKeyPersistInFlightRef.current) {
        const priorOk = await aiKeyPersistInFlightRef.current;
        if (pendingAiKeyWritesRef.current.length === 0 && !aiKeyPersistInFlightRef.current) {
          return priorOk && lastAiKeyPersistOkRef.current;
        }
      }
      if (pendingAiKeyWritesRef.current.length === 0) {
        return lastAiKeyPersistOkRef.current;
      }
    } else {
      const existingIndex = pendingAiKeyWritesRef.current.findIndex(
        (item) => item.binding.providerPreset === enqueueBinding.providerPreset,
      );
      const prevPending = existingIndex >= 0 ? pendingAiKeyWritesRef.current[existingIndex] : null;
      const mergedShowToast = Boolean(
        options?.showSavedToast
        || (prevPending?.showSavedToast && prevPending.value === requestedValue),
      );
      const mergedForceClear = Boolean(
        effectiveForceClear
        || (prevPending?.forceClear && prevPending.value === requestedValue),
      );
      const mergedConfirmBinding = Boolean(
        options?.confirmBinding
        || (prevPending?.confirmBinding && prevPending.value === requestedValue),
      );
      const nextRequest: PendingAiKeyWriteRequest = {
        value: requestedValue,
        showSavedToast: mergedShowToast,
        forceClear: mergedForceClear,
        skipModelDiscovery: Boolean(options?.skipModelDiscovery),
        binding: enqueueBinding,
        ...(mergedConfirmBinding ? { confirmBinding: true } : {}),
      };
      if (existingIndex >= 0) {
        pendingAiKeyWritesRef.current[existingIndex] = nextRequest;
      } else {
        pendingAiKeyWritesRef.current.push(nextRequest);
      }
      if (mergedForceClear) {
        aiKeyPendingForceClearPresetsRef.current.add(enqueueBinding.providerPreset);
      } else {
        aiKeyPendingForceClearPresetsRef.current.delete(enqueueBinding.providerPreset);
      }
    }

    while (aiKeyPersistInFlightRef.current) {
      const priorOk = await aiKeyPersistInFlightRef.current;
      if (pendingAiKeyWritesRef.current.length === 0 && !aiKeyPersistInFlightRef.current) {
        return priorOk && lastAiKeyPersistOkRef.current;
      }
    }

    if (pendingAiKeyWritesRef.current.length === 0) {
      return lastAiKeyPersistOkRef.current;
    }

    let finished = false;
    const runPersistQueue = async (): Promise<boolean> => {
      let allAttemptsSucceeded = true;
      let didWriteSecret = false;
      let lastFailureMessage: string | null = null;
      const presetOutcomes = new Map<AIProviderPreset, { ok: boolean; error?: string }>();
      aiSecretLoadingRef.current = true;
      if (visibleRef.current) {
        setAiSecretLoading(true);
      }

      try {
        while (pendingAiKeyWritesRef.current.length > 0) {
          const req = pendingAiKeyWritesRef.current.shift()!;
          const targetBinding = req.binding;
          syncPendingForceClearPresets(req.forceClear ? targetBinding.providerPreset : null);

          try {
            const needsBindingConfirmation = Boolean(
              req.confirmBinding && aiEndpointNeedsKeyConfirmRef.current,
            );
            if (!req.forceClear && !req.value.trim()) {
              continue;
            }

            clearAiKeyStatusResetTimer();
            if (visibleRef.current) {
              setAiSecretBusyPreset(targetBinding.providerPreset);
              setAiKeySaveError(null);
              setAiKeySaveStatus('saving');
            }
            didWriteSecret = true;

            if (req.forceClear) {
              const nextStatus = await aiSecretStore.clear(targetBinding.providerPreset);
              const nextRootStatus = mergePresetRootStatus(
                aiRootSecretStatusRef.current,
                targetBinding.providerPreset,
                nextStatus,
              );
              aiRootSecretStatusRef.current = nextRootStatus;
              presetOutcomes.set(targetBinding.providerPreset, { ok: true });
              syncPendingForceClearPresets(null);
              const activePresetNow = settingsRef.current?.ai?.providerPreset ?? DEFAULT_AI_SETTINGS.providerPreset;
              const isStillSamePreset = activePresetNow === targetBinding.providerPreset;
              if (isStillSamePreset) {
                aiKeyClearedInSessionRef.current = true;
                confirmedKeyEndpointRef.current = null;
                hydratedAiEndpointRef.current = null;
              }
              if (visibleRef.current) {
                setAiSecretStatus(resolvePresetSecretStatus(nextRootStatus, activePresetNow));
                if (isStillSamePreset) {
                  updateAiEndpointNeedsKeyConfirm(false);
                }
              }
              if (
                isStillSamePreset
                && aiKeyDraftRef.current === req.value
              ) {
                aiKeyDraftRef.current = '';
                if (visibleRef.current) {
                  setAiKeyDraft('');
                }
              }
              if (visibleRef.current) {
                if (isStillSamePreset) {
                  invalidateAiValidationState({ persistNull: true });
                  resetAiModelDiscoveryState();
                }
                if (req.showSavedToast) {
                  message.success('API Key 已清除');
                }
              }
              continue;
            }

            // 始终经由 aiSecretStore.save 传入 binding（按 providerPreset 隔离槽位）。
            const nextStatus = await aiSecretStore.save(
              req.value,
              targetBinding.endpointKey ? targetBinding : { providerPreset: targetBinding.providerPreset, endpointKey: targetBinding.providerPreset },
            );
            const nextRootStatus = mergePresetRootStatus(
              aiRootSecretStatusRef.current,
              targetBinding.providerPreset,
              nextStatus,
            );
            aiRootSecretStatusRef.current = nextRootStatus;
            presetOutcomes.set(targetBinding.providerPreset, { ok: true });
            syncPendingForceClearPresets(null);
            const activePresetNow = settingsRef.current?.ai?.providerPreset ?? DEFAULT_AI_SETTINGS.providerPreset;
            const isStillSamePreset = activePresetNow === targetBinding.providerPreset;
            if (isStillSamePreset) {
              aiKeyClearedInSessionRef.current = false;
              aiKeyTouchedRef.current = false;
              // 写only 输入框：保存成功后立刻清空明文草稿，不留存在 React state / ref。
              if (aiKeyDraftRef.current === req.value) {
                aiKeyDraftRef.current = '';
                if (visibleRef.current) {
                  setAiKeyDraft('');
                }
              }
            }
            if (visibleRef.current) {
              setAiSecretStatus(resolvePresetSecretStatus(nextRootStatus, activePresetNow));
            }
            if (isStillSamePreset && nextStatus.hasKey) {
              confirmedKeyEndpointRef.current = targetBinding;
              if (visibleRef.current) {
                updateAiEndpointNeedsKeyConfirm(false);
              }
            }
            if (visibleRef.current) {
              if (isStillSamePreset) {
                invalidateAiValidationState({ persistNull: true });
                resetAiModelDiscoveryState();
              }
              if (req.showSavedToast) {
                message.success(
                  needsBindingConfirmation
                    ? '已确认当前密钥用于新接口'
                    : nextStatus.storageMode === 'session-only'
                      ? '当前环境已临时保存 API Key（仅本次打开有效）'
                      : 'API Key 已加密保存在本机',
                );
              }
              if (isStillSamePreset && !req.skipModelDiscovery && nextStatus.hasKey) {
                discoverAiModels({ secretStatus: nextStatus, confirmedByUser: true });
              }
            }
          } catch (error) {
            allAttemptsSucceeded = false;
            console.error('Failed to persist AI API key', formatSafeLogError(error));
            syncPendingForceClearPresets(null);
            const friendly = req.forceClear
              ? '清除 AI API Key 失败，原密钥仍保留，请重试'
              : toAppUserFriendlyError(error, 'AI API Key 保存失败');
            lastFailureMessage = friendly;
            presetOutcomes.set(targetBinding.providerPreset, { ok: false, error: friendly });
            const activePresetNow = settingsRef.current?.ai?.providerPreset ?? DEFAULT_AI_SETTINGS.providerPreset;
            if (visibleRef.current) {
              if (activePresetNow === targetBinding.providerPreset) {
                setAiKeySaveError(friendly);
                setAiKeySaveStatus('error');
              }
              message.error(friendly);
            }
          }
        }
      } finally {
        finished = true;
        syncPendingForceClearPresets(null);
        lastAiKeyPersistOkRef.current = allAttemptsSucceeded;
        aiKeyPersistInFlightRef.current = null;
        aiSecretLoadingRef.current = false;
        if (visibleRef.current) {
          setAiSecretLoading(false);
          setAiSecretBusyPreset(null);
          const activePresetAtEnd = settingsRef.current?.ai?.providerPreset ?? DEFAULT_AI_SETTINGS.providerPreset;
          const activeOutcome = presetOutcomes.get(activePresetAtEnd);
          const effectiveError = activeOutcome && !activeOutcome.ok
            ? (activeOutcome.error ?? lastFailureMessage ?? 'AI API Key 保存失败')
            : null;

          if (effectiveError) {
            setAiKeySaveError(effectiveError);
            setAiKeySaveStatus('error');
          } else {
            setAiKeySaveError(null);
            if (aiKeyDraftRef.current.trim().length > 0) {
              setAiKeySaveStatus('pending');
            } else if (activeOutcome?.ok || (allAttemptsSucceeded && didWriteSecret)) {
              clearAiKeyStatusResetTimer();
              setAiKeySaveStatus('just-saved');
              aiKeyStatusResetTimerRef.current = window.setTimeout(() => {
                aiKeyStatusResetTimerRef.current = null;
                if (visibleRef.current) {
                  setAiKeySaveStatus((current) => (current === 'just-saved' ? 'idle' : current));
                }
              }, AI_KEY_JUST_SAVED_RESET_MS);
            } else {
              setAiKeySaveStatus((current) => (current === 'just-saved' ? current : 'idle'));
            }
          }
        }
      }

      return allAttemptsSucceeded;
    };

    const queuePromise = runPersistQueue();
    if (!finished) {
      aiKeyPersistInFlightRef.current = queuePromise;
    }
    return queuePromise;
  }, [
    clearAiKeyStatusResetTimer,
    discoverAiModels,
    invalidateAiValidationState,
    message,
    resetAiModelDiscoveryState,
    settingsRef,
    updateAiEndpointNeedsKeyConfirm,
  ]);

  const flushAiApiKeyPersist = useCallback(async (
    options?: {
      showSavedToast?: boolean;
      forceClear?: boolean;
      skipModelDiscovery?: boolean;
      confirmBinding?: boolean;
    },
  ): Promise<boolean> => persistAiApiKey(aiKeyDraftRef.current, options), [persistAiApiKey]);

  const hasPendingAiKeyFlush = useCallback((): boolean => (
    Boolean(
      pendingAiKeyWritesRef.current.length > 0
      || aiKeyPersistInFlightRef.current
      || aiKeyPendingForceClearPresetsRef.current.size > 0,
    )
  ), []);

  const flushAllPendingSettingsSilently = useCallback(async (): Promise<void> => {
    const tasks: Array<Promise<unknown>> = [];
    if (hasPendingAiKeyFlush()) {
      tasks.push(flushAiApiKeyPersist({ skipModelDiscovery: true }));
    }
    tasks.push(flushPendingSaves({ allowUnmounted: true }));
    await Promise.allSettled(tasks);
  }, [flushAiApiKeyPersist, flushPendingSaves, hasPendingAiKeyFlush]);

  hasPendingAiKeyFlushRef.current = hasPendingAiKeyFlush;
  flushAiApiKeyPersistRef.current = () => flushAiApiKeyPersist({ skipModelDiscovery: true });
  flushAllPendingSettingsRef.current = flushAllPendingSettingsSilently;

  const handleAiKeyDraftChange = (value: string) => {
    aiKeyTouchedRef.current = true;
    aiKeyDraftRef.current = value;
    setAiKeyDraft(value);
    clearAiKeyStatusResetTimer();
    if (value.trim().length === 0) {
      setAiKeySaveError(null);
      setAiKeySaveStatus('idle');
      return;
    }
    const activePreset = settingsRef.current?.ai?.providerPreset ?? DEFAULT_AI_SETTINGS.providerPreset;
    aiKeyPendingForceClearPresetsRef.current.delete(activePreset);
    setAiKeySaveError(null);
    setAiKeySaveStatus('pending');
  };

  useEffect(() => {
    if (!visible || !settings || !aiValidationResult || aiSecretLoading || !aiSecretHydrated) {
      return;
    }
    if (doesAIValidationMatchConfig({
      providerPreset: settings.ai.providerPreset,
      baseUrl: settings.ai.baseUrl,
      model: settings.ai.model,
      secretVersion: aiSecretStatus?.secretVersion,
    }, aiValidationResult)) {
      return;
    }
    invalidateAiValidationState({ persistNull: true });
  }, [
    aiSecretHydrated,
    aiSecretLoading,
    aiSecretStatus?.secretVersion,
    aiValidationResult,
    invalidateAiValidationState,
    settings,
    visible,
  ]);

  useEffect(() => {
    if (!visible || !settings) {
      return;
    }
    const currentPreset = settings.ai.providerPreset ?? DEFAULT_AI_SETTINGS.providerPreset;
    if (
      !aiSecretHydrated
      || !aiSecretStatus?.hasKey
      || confirmedKeyEndpointRef.current
      || aiKeyPendingForceClearPresetsRef.current.has(currentPreset)
      || aiKeyClearedInSessionRef.current
    ) {
      return;
    }
    const persistedConfirmed = aiSecretStatus.confirmedEndpoint;
    const matchingHydrated = hydratedAiEndpointRef.current?.providerPreset === currentPreset
      ? hydratedAiEndpointRef.current
      : null;
    const initialConfirmed: ConfirmedAiKeyEndpoint = persistedConfirmed
      ? {
          providerPreset: persistedConfirmed.providerPreset as AIProviderPreset,
          endpointKey: normalizeEndpointForComparison(persistedConfirmed.endpointKey),
        }
      : (matchingHydrated ?? {
          providerPreset: currentPreset,
          endpointKey: normalizeEndpointForComparison(settings.ai.baseUrl),
        });
    confirmedKeyEndpointRef.current = initialConfirmed;
    const currentMatches = (
      initialConfirmed.providerPreset === (settings.ai.providerPreset ?? DEFAULT_AI_SETTINGS.providerPreset)
      && initialConfirmed.endpointKey === normalizeEndpointForComparison(settings.ai.baseUrl)
    );
    if (!currentMatches) {
      updateAiEndpointNeedsKeyConfirm(true);
    }
  }, [
    aiSecretHydrated,
    aiSecretStatus?.confirmedEndpoint,
    aiSecretStatus?.hasKey,
    settings,
    updateAiEndpointNeedsKeyConfirm,
    visible,
  ]);

  useEffect(() => {
    if (!visible || activeTab !== 'ai' || aiModelDiscoveryLoading || aiModelDiscoveryResult) {
      return;
    }
    if (aiModelDiscoverySkipNextEffectRef.current) {
      aiModelDiscoverySkipNextEffectRef.current = false;
      return;
    }
    if (!aiSecretStatus?.hasKey || !settings) {
      return;
    }
    if (
      aiEndpointNeedsKeyConfirm
      || aiEndpointNeedsKeyConfirmRef.current
      || !doesEndpointMatchConfirmedKey(settings.ai.providerPreset, settings.ai.baseUrl)
    ) {
      return;
    }
    const normalizedBaseUrl = typeof settings.ai.baseUrl === 'string'
      ? settings.ai.baseUrl.trim()
      : '';
    if (!normalizedBaseUrl) {
      return;
    }
    const handledKey = getAiModelDiscoveryHandledKey(settings.ai.providerPreset, normalizedBaseUrl);
    if (aiModelDiscoveryHandledKeyRef.current === handledKey) {
      return;
    }
    if (aiModelDiscoveryTimerRef.current !== null) {
      window.clearTimeout(aiModelDiscoveryTimerRef.current);
    }
    aiModelDiscoveryTimerRef.current = window.setTimeout(() => {
      aiModelDiscoveryTimerRef.current = null;
      discoverAiModels({
        providerPreset: settings.ai.providerPreset,
        baseUrl: settings.ai.baseUrl,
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
    aiEndpointNeedsKeyConfirm,
    aiModelDiscoveryLoading,
    aiModelDiscoveryResult,
    aiSecretStatus,
    discoverAiModels,
    doesEndpointMatchConfirmedKey,
    settings,
    visible,
  ]);

  const handleAiProviderPresetChange = (
    nextProviderPreset: AIProviderPreset,
    nextBaseUrl?: string,
  ) => {
    clearAiKeyStatusResetTimer();
    aiModelDiscoverySkipNextEffectRef.current = true;
    resetAiModelDiscoveryState();
    invalidateAiValidationState({ cancelInFlight: true });
    // 切换服务商时清空未保存草稿与上一个服务商的已清除标记，防止跨服务商串味（保留其他服务商在途清除集合）。
    const prevConfirmedEndpoint = confirmedKeyEndpointRef.current;
    aiKeyTouchedRef.current = false;
    aiKeyClearedInSessionRef.current = false;
    aiKeyDraftRef.current = '';
    setAiKeyDraft('');
    setAiKeySaveError(null);
    setAiKeySaveStatus('idle');
    const nextPresetStatus = resolvePresetSecretStatus(
      aiRootSecretStatusRef.current,
      nextProviderPreset,
    );
    setAiSecretStatus(nextPresetStatus);
    if (nextPresetStatus?.hasKey) {
      if (nextPresetStatus.confirmedEndpoint) {
        confirmedKeyEndpointRef.current = {
          providerPreset: nextPresetStatus.confirmedEndpoint.providerPreset as AIProviderPreset,
          endpointKey: normalizeEndpointForComparison(nextPresetStatus.confirmedEndpoint.endpointKey),
        };
      } else {
        // 旧版单槽位密钥（无 presetStatuses 独立槽位、无 confirmedEndpoint）：
        // 优先保留切换前的已确认端点；若先前已切过无密钥服务商被清空，则回退至已水合端点基线，
        // 使 AUD-027 端点变更确认守卫正常触发而不直接向新接口发请求。
        const hasDedicatedPresetSlot = Boolean(
          aiRootSecretStatusRef.current?.presetStatuses
          && Object.prototype.hasOwnProperty.call(
            aiRootSecretStatusRef.current.presetStatuses,
            nextProviderPreset,
          ),
        );
        const matchingHydratedEndpoint =
          hydratedAiEndpointRef.current?.providerPreset === nextProviderPreset
            ? hydratedAiEndpointRef.current
            : null;
        confirmedKeyEndpointRef.current = hasDedicatedPresetSlot
          ? null
          : (prevConfirmedEndpoint ?? matchingHydratedEndpoint ?? hydratedAiEndpointRef.current);
      }
      if (!doesEndpointMatchConfirmedKey(nextProviderPreset, nextBaseUrl)) {
        aiModelDiscoveryHandledKeyRef.current = null;
        updateAiEndpointNeedsKeyConfirm(true);
        return;
      }
      updateAiEndpointNeedsKeyConfirm(false);
      if (nextBaseUrl?.trim()) {
        discoverAiModels({
          providerPreset: nextProviderPreset,
          baseUrl: nextBaseUrl,
          secretStatus: nextPresetStatus,
        });
      }
    } else {
      confirmedKeyEndpointRef.current = null;
      updateAiEndpointNeedsKeyConfirm(false);
    }
  };

  const handleAiBaseUrlCommit = useCallback((nextBaseUrl?: string) => {
    const currentAi = settingsRef.current?.ai ?? DEFAULT_AI_SETTINGS;
    const providerPreset = currentAi.providerPreset ?? DEFAULT_AI_SETTINGS.providerPreset;
    const liveBaseUrl = typeof nextBaseUrl === 'string'
      ? nextBaseUrl
      : (currentAi.baseUrl ?? '');

    if (aiSecretStatus?.hasKey) {
      if (!doesEndpointMatchConfirmedKey(providerPreset, liveBaseUrl)) {
        aiModelDiscoverySkipNextEffectRef.current = true;
        aiModelDiscoveryHandledKeyRef.current = null;
        resetAiModelDiscoveryState();
        invalidateAiValidationState({ cancelInFlight: true });
        updateAiEndpointNeedsKeyConfirm(true);
        return;
      }
      updateAiEndpointNeedsKeyConfirm(false);
      if (liveBaseUrl.trim()) {
        const handledKey = getAiModelDiscoveryHandledKey(providerPreset, liveBaseUrl);
        if (aiModelDiscoveryHandledKeyRef.current !== handledKey || !aiModelDiscoveryResult) {
          discoverAiModels({
            providerPreset,
            baseUrl: liveBaseUrl,
          });
        }
      } else {
        resetAiModelDiscoveryState();
      }
      return;
    }

    if (!liveBaseUrl.trim()) {
      resetAiModelDiscoveryState();
    }
  }, [
    aiModelDiscoveryResult,
    aiSecretStatus?.hasKey,
    discoverAiModels,
    doesEndpointMatchConfirmedKey,
    invalidateAiValidationState,
    resetAiModelDiscoveryState,
    settingsRef,
    updateAiEndpointNeedsKeyConfirm,
  ]);

  const handleManualRefreshModels = useCallback(() => {
    void (async () => {
      if (aiKeyDraftRef.current.trim().length > 0) {
        const keyOk = await flushAiApiKeyPersist({
          skipModelDiscovery: true,
          confirmBinding: true,
        });
        if (!keyOk || !visibleRef.current) return;
      }
      const currentAi = settingsRef.current?.ai ?? DEFAULT_AI_SETTINGS;
      if (aiSecretStatus?.hasKey || aiKeyDraftRef.current.trim().length > 0) {
        confirmedKeyEndpointRef.current = {
          providerPreset: currentAi.providerPreset ?? DEFAULT_AI_SETTINGS.providerPreset,
          endpointKey: normalizeEndpointForComparison(currentAi.baseUrl),
        };
      }
      updateAiEndpointNeedsKeyConfirm(false);
      discoverAiModels({ confirmedByUser: true });
    })();
  }, [
    aiSecretStatus?.hasKey,
    discoverAiModels,
    flushAiApiKeyPersist,
    settingsRef,
    updateAiEndpointNeedsKeyConfirm,
  ]);

  const handleValidateAiConnection = () => {
    if (aiValidationInFlightRef.current) return;
    aiValidationInFlightRef.current = true;
    const requestId = ++aiValidationRequestIdRef.current;

    void (async () => {
      let requestedProviderPreset = (settingsRef.current?.ai ?? DEFAULT_AI_SETTINGS).providerPreset
        ?? DEFAULT_AI_SETTINGS.providerPreset;
      let requestedEndpointKey = normalizeEndpointForComparison(
        (settingsRef.current?.ai ?? DEFAULT_AI_SETTINGS).baseUrl,
      );
      let requestedModel = typeof (settingsRef.current?.ai ?? DEFAULT_AI_SETTINGS).model === 'string'
        ? ((settingsRef.current?.ai ?? DEFAULT_AI_SETTINGS).model ?? '').trim()
        : '';
      try {
        setAiValidationLoading(true);
        if (
          aiKeyDraftRef.current.trim().length > 0
          || pendingAiKeyWritesRef.current.length > 0
          || Boolean(aiKeyPersistInFlightRef.current)
          || aiKeyPendingForceClearPresetsRef.current.has(requestedProviderPreset)
        ) {
          const keyOk = await flushAiApiKeyPersist({
            skipModelDiscovery: true,
            confirmBinding: true,
          });
          if (!keyOk || requestId !== aiValidationRequestIdRef.current || !visibleRef.current) return;
        }

        const currentAi = settingsRef.current?.ai ?? DEFAULT_AI_SETTINGS;
        requestedProviderPreset = currentAi.providerPreset ?? DEFAULT_AI_SETTINGS.providerPreset;
        requestedEndpointKey = normalizeEndpointForComparison(currentAi.baseUrl);
        requestedModel = typeof currentAi.model === 'string' ? currentAi.model.trim() : '';
        const latestPresetSecret = resolvePresetSecretStatus(
          aiRootSecretStatusRef.current,
          requestedProviderPreset,
        );
        if (latestPresetSecret?.hasKey ?? aiSecretStatus?.hasKey) {
          confirmedKeyEndpointRef.current = {
            providerPreset: requestedProviderPreset,
            endpointKey: requestedEndpointKey,
          };
        }
        updateAiEndpointNeedsKeyConfirm(false);

        const result = await aiConnectionValidationService.validateConnection({
          providerPreset: requestedProviderPreset,
          baseUrl: currentAi.baseUrl,
          model: currentAi.model,
        });

        if (requestId !== aiValidationRequestIdRef.current || !visibleRef.current) return;
        const latestAi = settingsRef.current?.ai ?? DEFAULT_AI_SETTINGS;
        const latestProviderPreset = latestAi.providerPreset ?? DEFAULT_AI_SETTINGS.providerPreset;
        const latestEndpointKey = normalizeEndpointForComparison(latestAi.baseUrl);
        const latestModel = typeof latestAi.model === 'string' ? latestAi.model.trim() : '';
        if (
          latestProviderPreset !== requestedProviderPreset
          || latestEndpointKey !== requestedEndpointKey
          || latestModel !== requestedModel
        ) {
          return;
        }
        setAiValidationResult(result);
        commitSettings({
          ai: {
            lastValidatedAt: result.ok ? result.testedAt : null,
            lastValidation: result.ok ? result : null,
          },
        }, { immediate: true });

        if (result.ok) {
          message.success(toAppUserFriendlyError(result.message, '连接成功'));
        } else {
          message.warning(
            toAppUserFriendlyError(result.error?.message ?? result.message, '连接测试未通过'),
          );
        }
      } catch (error) {
        if (requestId !== aiValidationRequestIdRef.current || !visibleRef.current) return;
        const latestAi = settingsRef.current?.ai ?? DEFAULT_AI_SETTINGS;
        const latestProviderPreset = latestAi.providerPreset ?? DEFAULT_AI_SETTINGS.providerPreset;
        const latestEndpointKey = normalizeEndpointForComparison(latestAi.baseUrl);
        const latestModel = typeof latestAi.model === 'string' ? latestAi.model.trim() : '';
        if (
          latestProviderPreset !== requestedProviderPreset
          || latestEndpointKey !== requestedEndpointKey
          || latestModel !== requestedModel
        ) {
          return;
        }
        console.error('Failed to validate AI connection', formatSafeLogError(error));
        const friendlyError = toAppUserFriendlyError(error, '连接测试失败');
        const latestPresetSecret = resolvePresetSecretStatus(
          aiRootSecretStatusRef.current,
          requestedProviderPreset,
        );
        const fallbackResult: AIConnectionValidationResult = {
          ok: false,
          providerPreset: requestedProviderPreset,
          providerKind: getAIProviderPreset(requestedProviderPreset)?.kind ?? 'openai-compatible',
          normalizedBaseUrl: requestedEndpointKey,
          normalizedModel: requestedModel,
          secretVersion: latestPresetSecret?.secretVersion ?? aiSecretStatus?.secretVersion ?? 0,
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
          if (mountedRef.current) setAiValidationLoading(false);
        }
      }
    })();
  };

  const saveAIWebSearchKey = async (): Promise<void> => {
    const electronAPI = getElectronAPIWithAIStream();
    if (!electronAPI?.aiSearchSecretSave || aiWebSearchKeySavingRef.current || backupBusyRef.current) {
      return;
    }
    const requestedValue = aiWebSearchKeyDraftRef.current.trim();
    if (!requestedValue) return;
    const seq = ++webSearchKeyOpSeqRef.current;
    aiWebSearchKeySavingRef.current = true;
    try {
      setAiWebSearchKeySaving(true);
      const nextStatus = await electronAPI.aiSearchSecretSave(requestedValue);
      if (!visibleRef.current || seq !== webSearchKeyOpSeqRef.current) return;
      setAiWebSearchKeyStatus(nextStatus ?? null);
      if (aiWebSearchKeyDraftRef.current.trim() === requestedValue) {
        aiWebSearchKeyDraftRef.current = '';
        setAiWebSearchKeyDraft('');
      }
      message.success('联网搜索密钥已保存');
    } catch (error) {
      console.error('Failed to persist web search key', formatSafeLogError(error));
      if (visibleRef.current && seq === webSearchKeyOpSeqRef.current) {
        message.error(toAppUserFriendlyError(error, '联网搜索密钥保存失败'));
      }
    } finally {
      if (seq === webSearchKeyOpSeqRef.current) {
        aiWebSearchKeySavingRef.current = false;
        if (visibleRef.current) setAiWebSearchKeySaving(false);
      }
    }
  };

  const clearAIWebSearchKey = async (): Promise<void> => {
    const electronAPI = getElectronAPIWithAIStream();
    if (!electronAPI?.aiSearchSecretClear || aiWebSearchKeySavingRef.current || backupBusyRef.current) {
      return;
    }
    const seq = ++webSearchKeyOpSeqRef.current;
    aiWebSearchKeySavingRef.current = true;
    try {
      setAiWebSearchKeySaving(true);
      const nextStatus = await electronAPI.aiSearchSecretClear();
      if (!visibleRef.current || seq !== webSearchKeyOpSeqRef.current) return;
      setAiWebSearchKeyStatus(nextStatus ?? null);
      aiWebSearchKeyDraftRef.current = '';
      setAiWebSearchKeyDraft('');
      message.success('联网搜索密钥已清除');
    } catch (error) {
      console.error('Failed to clear web search key', formatSafeLogError(error));
      if (visibleRef.current && seq === webSearchKeyOpSeqRef.current) {
        message.error(toAppUserFriendlyError(error, '清除联网搜索密钥失败'));
      }
    } finally {
      if (seq === webSearchKeyOpSeqRef.current) {
        aiWebSearchKeySavingRef.current = false;
        if (visibleRef.current) setAiWebSearchKeySaving(false);
      }
    }
  };

  const handleAvatarUpload: UploadProps['beforeUpload'] = (file) => {
    if (file.type && !file.type.startsWith('image/')) {
      message.warning('请选择图片格式的文件');
      return false;
    }
    if (file.size > 2 * 1024 * 1024) {
      message.warning('头像图片请控制在 2MB 以内');
      return false;
    }
    const seq = ++avatarLoadSeqRef.current;
    if (avatarReaderRef.current) {
      try { avatarReaderRef.current.abort(); } catch { /* ignore */ }
      avatarReaderRef.current = null;
    }
    const reader = new FileReader();
    avatarReaderRef.current = reader;
    reader.onerror = () => {
      if (avatarReaderRef.current === reader) avatarReaderRef.current = null;
      if (seq === avatarLoadSeqRef.current && visibleRef.current) {
        message.error('头像读取失败，请重新选择图片');
      }
    };
    reader.onloadend = () => {
      if (avatarReaderRef.current === reader) avatarReaderRef.current = null;
    };
    reader.onload = () => {
      if (seq !== avatarLoadSeqRef.current || !visibleRef.current) return;
      if (typeof reader.result !== 'string') {
        message.error('头像读取失败，请重新选择图片');
        return;
      }
      commitSettings({
        general: { avatar: reader.result },
      }, { immediate: true });
    };
    reader.readAsDataURL(file);
    return false;
  };

  const exportLegacyJsonBlob = async () => {
    const data = await getDB();
    const json = JSON.stringify(data, null, 2);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${buildBackupExportBaseName(dayjs().format('YYYYMMDD-HHmmss'))}.json`;
    try {
      document.body.appendChild(a);
      a.click();
    } finally {
      a.remove();
      URL.revokeObjectURL(url);
    }
  };

  const handleExport = async () => {
    if (backupBusyRef.current || reloadingAfterMutationRef.current) return;
    backupBusyRef.current = true;
    setBackupBusy(true);
    try {
      const configuredDir =
        normalizeExportDir(settingsRef.current?.general.exportPath, { treatAsDirectory: true }) ||
        undefined;
      if (window.electronAPI?.backupExportPackage) {
        const result = await window.electronAPI.backupExportPackage({
          defaultDir: configuredDir,
          rendererPrefs: collectSafeRendererPrefs(),
        });
        if (result.canceled) return;
        message.success(`完整备份已保存至：${result.filePath ?? ''}（不含 AI 接口密钥）`);
        return;
      }
      await exportLegacyJsonBlob();
      message.success('数据导出成功');
    } catch (error) {
      message.error(toAppUserFriendlyError(error, '数据导出失败'));
    } finally {
      backupBusyRef.current = false;
      if (mountedRef.current) setBackupBusy(false);
    }
  };

  const handleExportJson = async () => {
    if (backupBusyRef.current || reloadingAfterMutationRef.current) return;
    backupBusyRef.current = true;
    setBackupBusy(true);
    try {
      const configuredDir =
        normalizeExportDir(settingsRef.current?.general.exportPath, { treatAsDirectory: true }) ||
        undefined;
      if (window.electronAPI?.backupExportJson) {
        const result = await window.electronAPI.backupExportJson({
          defaultDir: configuredDir,
        });
        if (result.canceled) return;
        message.success(`JSON 备份已保存至：${result.filePath ?? ''}`);
        return;
      }
      await exportLegacyJsonBlob();
      message.success('JSON 数据导出成功');
    } catch (error) {
      message.error(toAppUserFriendlyError(error, 'JSON 导出失败'));
    } finally {
      backupBusyRef.current = false;
      if (mountedRef.current) setBackupBusy(false);
    }
  };

  const handlePickAndImport = async () => {
    if (backupBusyRef.current || reloadingAfterMutationRef.current || browserImportConfirmRef.current) return;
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
      if (!visibleRef.current || !inspection) return;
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
      let restoreInFlight = false;
      let confirmHandle: ReturnType<typeof modal.confirm> | null = null;
      confirmHandle = modal.confirm({
        ...confirmModalClassNames,
        title: '确认从备份文件恢复？',
        content: (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div>备份类型：{kindLabel}</div>
            <div>导出时间：{exportedLabel}</div>
            {summary ? (
              <div>
                数据概览：任务 {summary.tasks} 项 · 习惯 {summary.habits} 项 · 日记 {summary.journals} 篇 · 专注 {summary.focusLogs} 条 · 长期记忆 {summary.memoryItems} 条 · 笔记 {summary.notesFiles} 个
              </div>
            ) : null}
            {inspection.kind === 'zip' &&
            !inspection.includesNotes &&
            !inspection.warnings.some((w) => w.includes('不包含笔记')) ? (
              <div style={{ color: 'var(--lm-paper-warn-strong)' }}>
                此备份不含笔记文件，恢复后会保留当前本机笔记不删除。
              </div>
            ) : null}
            {inspection.warnings.length > 0 ? (
              <div style={{ color: 'var(--lm-paper-warn-strong)' }}>
                注意：{inspection.warnings.map((w) => toBackupUserWarning(w)).filter(Boolean).join('；')}
              </div>
            ) : null}
            <div>覆盖前会自动在本机备份目录生成恢复前应急备份。</div>
            <div style={{ color: 'var(--lm-paper-text-secondary)', fontSize: 12 }}>
              AI 接口密钥因本机系统加密绑定未随备份迁移，换机恢复后请到 AI 助手设置重新填写保存。
            </div>
          </div>
        ),
        okText: '确认恢复',
        cancelText: '取消',
        okType: 'danger',
        onCancel: () => {
          if (restoreInFlight) return;
          browserImportConfirmRef.current = null;
          if (!reloadingAfterMutationRef.current) {
            backupBusyRef.current = false;
            setBackupBusy(false);
          }
        },
        onOk: async () => {
          browserImportConfirmRef.current = null;
          if (reloadingAfterMutationRef.current || !visibleRef.current) return;
          restoreInFlight = true;
          confirmHandle?.update({
            cancelButtonProps: { disabled: true },
            keyboard: false,
            maskClosable: false,
          });
          backupBusyRef.current = true;
          setBackupBusy(true);
          try {
            const restored = await restorePackage({
              filePath: inspection.filePath,
              rendererPrefs: collectSafeRendererPrefs(),
            });
            reloadingAfterMutationRef.current = true;
            clearVolatileLocalDraftsAfterDataMutation();
            applyRestoredRendererPrefs(restored.rendererPrefs);
            const restoredWarnings = Array.isArray(restored.warnings)
              ? restored.warnings.map((w) => toBackupUserWarning(w)).filter(Boolean)
              : [];
            message.success(
              `数据恢复完成（恢复前应急备份已保存至 ${restored.preRestoreBackupPath}），页面即将刷新`,
            );
            if (restoredWarnings.length > 0) {
              message.warning(restoredWarnings.join('；'), 6);
              setTimeout(() => window.location.reload(), 3500);
            } else {
              setTimeout(() => window.location.reload(), 1500);
            }
          } catch (error) {
            restoreInFlight = false;
            backupBusyRef.current = false;
            if (mountedRef.current) setBackupBusy(false);
            message.error(toAppUserFriendlyError(error, '备份导入失败，请确认文件完整有效'));
          }
        },
      });
      browserImportConfirmRef.current = confirmHandle;
    } catch (error) {
      if (!visibleRef.current) return;
      message.error(toAppUserFriendlyError(error, '备份导入失败，请确认文件完整有效'));
    } finally {
      if (!confirmOpened && !reloadingAfterMutationRef.current) {
        backupBusyRef.current = false;
        if (mountedRef.current) setBackupBusy(false);
      }
    }
  };

  const handleImport: UploadProps['beforeUpload'] = (file) => {
    if (backupBusyRef.current || reloadingAfterMutationRef.current || browserImportConfirmRef.current) return false;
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
        let restoreInFlight = false;
        let confirmHandle: ReturnType<typeof modal.confirm> | null = null;
        confirmHandle = modal.confirm({
          ...confirmModalClassNames,
          title: '确认导入数据？',
          content: '导入会覆盖当前已有数据，建议先导出一次备份。',
          okText: '确认导入',
          cancelText: '取消',
          okType: 'danger',
          onCancel: () => {
            if (restoreInFlight) return;
            browserImportConfirmRef.current = null;
            if (!reloadingAfterMutationRef.current) {
              backupBusyRef.current = false;
              setBackupBusy(false);
            }
          },
          onOk: async () => {
            browserImportConfirmRef.current = null;
            if (reloadingAfterMutationRef.current || !visibleRef.current) return;
            restoreInFlight = true;
            confirmHandle?.update({
              cancelButtonProps: { disabled: true },
              keyboard: false,
              maskClosable: false,
            });
            backupBusyRef.current = true;
            setBackupBusy(true);
            try {
              await replaceAllData(data);
              const cleanupWarnings = consumeLastDBCleanupWarnings();
              reloadingAfterMutationRef.current = true;
              clearVolatileLocalDraftsAfterDataMutation();
              if (cleanupWarnings.length > 0) {
                modal.warning({
                  ...confirmModalClassNames,
                  title: '数据导入完成，但部分旧数据未完全清理',
                  content: (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                      <div>核心记录已导入完成，但以下清理步骤出现异常：</div>
                      <div>{cleanupWarnings.join('；')}</div>
                    </div>
                  ),
                  okText: '确认并刷新',
                  onOk: () => window.location.reload(),
                  onCancel: () => window.location.reload(),
                });
                return;
              }
              message.success('数据导入成功，页面即将刷新');
              setTimeout(() => window.location.reload(), 1500);
            } catch (error) {
              restoreInFlight = false;
              backupBusyRef.current = false;
              if (mountedRef.current) setBackupBusy(false);
              message.error(toAppUserFriendlyError(error, '数据导入失败，请确认文件完整有效'));
            }
          },
        });
        browserImportConfirmRef.current = confirmHandle;
      } catch {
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
    if (backupBusyRef.current || reloadingAfterMutationRef.current || clearConfirmRef.current) return;
    let confirmText = '';
    let clearInFlight = false;
    const confirmModal = modal.confirm({
      ...confirmModalClassNames,
      title: '危险操作：清除所有数据',
      content: (
        <div>
          <div>
            这会永久清除本机任务、习惯、专注记录、日记、健康数据、AI 对话与记忆/画像、未保存草稿及托管图片。
          </div>
          <div style={{ marginTop: 6, color: 'var(--lm-paper-text-secondary)' }}>
            独立的「笔记」文件夹、历史应急备份以及当前应用设置会被保留。
          </div>
          <div style={{ marginTop: 8 }}>请输入“删除”以继续：</div>
          <div style={{ marginTop: 12 }}>
            <DSInput
              autoFocus
              placeholder="删除"
              onChange={(e) => {
                confirmText = e.target.value;
                if (clearInFlight) return;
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
        if (clearInFlight) {
          return Promise.reject(new Error('clear-in-flight'));
        }
        clearConfirmRef.current = null;
      },
      onOk: async () => {
        if (confirmText.trim() !== '删除') {
          message.error('请输入“删除”确认');
          return Promise.reject(new Error('confirm-text-mismatch'));
        }
        if (!visibleRef.current || backupBusyRef.current || reloadingAfterMutationRef.current) return;
        clearInFlight = true;
        clearConfirmRef.current = null;
        backupBusyRef.current = true;
        setBackupBusy(true);
        confirmModal.update({
          cancelButtonProps: { disabled: true },
          keyboard: false,
          maskClosable: false,
        });
        try {
          await clearAllData({ keepSettings: true });
          const cleanupWarnings = consumeLastDBCleanupWarnings();
          reloadingAfterMutationRef.current = true;
          for (const key of ['customBackgrounds', 'customNoises']) {
            try {
              localStorage.removeItem(key);
            } catch {
              // Ignore localStorage cleanup errors after database wipe.
            }
          }
          clearVolatileLocalDraftsAfterDataMutation();
          clearInFlight = false;
          if (cleanupWarnings.length > 0) {
            modal.warning({
              ...confirmModalClassNames,
              title: '本地数据清除未完全完成',
              content: (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <div>核心本地数据已清除，但部分关联内容未能完全清理：</div>
                  <div>{cleanupWarnings.join('；')}</div>
                </div>
              ),
              okText: '确认并刷新',
              onOk: () => window.location.reload(),
              onCancel: () => window.location.reload(),
            });
            return;
          }
          message.success('所有本地数据已清除');
          setTimeout(() => window.location.reload(), 1000);
        } catch (error) {
          clearInFlight = false;
          backupBusyRef.current = false;
          if (mountedRef.current) {
            setBackupBusy(false);
          }
          confirmModal.update({
            cancelButtonProps: { disabled: false },
            keyboard: true,
            maskClosable: true,
          });
          message.error(toAppUserFriendlyError(error, '清除数据失败，请稍后重试'));
        }
      },
    });
    clearConfirmRef.current = confirmModal;
    confirmModal.update({ okButtonProps: { disabled: true } });
  };

  const handleSelectExportPath = async () => {
    if (selectingExportPathRef.current || backupBusyRef.current) return;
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
        const normalizedCandidate = normalizeExportDir(dir, { treatAsDirectory: true });
        if (!normalizedCandidate) {
          message.error('所选导出目录无效，请重新选择');
          return;
        }
        let targetDir = normalizedCandidate;
        if (window.electronAPI.validateExportDir) {
          const validation = await window.electronAPI.validateExportDir(normalizedCandidate);
          if (!visibleRef.current) return;
          if (!validation?.valid) {
            message.error(
              validation?.errorMessage
                || '该目录不可作为默认导出路径，请选择其他可写入的子文件夹',
            );
            return;
          }
          if (validation.normalizedPath) {
            targetDir = normalizeExportDir(validation.normalizedPath, { treatAsDirectory: true })
              || validation.normalizedPath;
          }
        }
        commitSettings({
          general: { exportPath: targetDir },
        }, { immediate: true });
      }
    } catch (error) {
      console.error('Failed to select export directory', formatSafeLogError(error));
      message.error(toAppUserFriendlyError(error, '导出路径选择失败'));
    } finally {
      selectingExportPathRef.current = false;
    }
  };

  const handleExternalZoomChange = useCallback((factor: number) => {
    applyExternalZoomFactor(factor);
  }, [applyExternalZoomFactor]);

  const handleConfirmResetDefaults = useCallback(() => {
    setResetDefaultsConfirmOpen(false);
    if (isExternalAgentWriteBlocked()) {
      message.warning(getExternalAgentWriteBlockedMessage());
      return;
    }
    avatarLoadSeqRef.current += 1;
    if (avatarReaderRef.current) {
      try { avatarReaderRef.current.abort(); } catch { /* ignore */ }
      avatarReaderRef.current = null;
    }
    const currentAi = settingsRef.current?.ai;
    const currentExportPath = settingsRef.current?.general?.exportPath;
    commitSettings({
      general: {
        ...DEFAULT_SETTINGS.general,
        avatar: '',
        exportPath: currentExportPath,
      },
      companion: {
        ...DEFAULT_SETTINGS.companion,
      },
      schedule: {
        ...DEFAULT_SETTINGS.schedule,
      },
      focus: {
        ...DEFAULT_SETTINGS.focus,
        sounds: {
          ...DEFAULT_SETTINGS.focus.sounds,
        },
        pomodoro: {
          ...DEFAULT_SETTINGS.focus.pomodoro,
        },
        display: {
          ...DEFAULT_SETTINGS.focus.display,
        },
      },
      notifications: {
        dailySummary: {
          ...DEFAULT_SETTINGS.notifications.dailySummary,
        },
        focusReminder: {
          ...DEFAULT_SETTINGS.notifications.focusReminder,
        },
      },
      interface: {
        ...DEFAULT_SETTINGS.interface,
      },
      diet: {
        ...DEFAULT_SETTINGS.diet,
      },
      dailySummary: {
        sections: {
          ...DEFAULT_SETTINGS.dailySummary.sections,
        },
        ...(settingsRef.current?.dailySummary?.journalTemplates
          ? { journalTemplates: settingsRef.current.dailySummary.journalTemplates }
          : {}),
      },
      ai: {
        ...(currentAi ?? {}),
        enableStreaming: DEFAULT_SETTINGS.ai.enableStreaming,
        allowWellnessWrites: DEFAULT_SETTINGS.ai.allowWellnessWrites,
        autoLowRiskWrites: DEFAULT_SETTINGS.ai.autoLowRiskWrites,
        allowLocalRecordsRead: DEFAULT_SETTINGS.ai.allowLocalRecordsRead,
        notesReadOnly: DEFAULT_SETTINGS.ai.notesReadOnly,
        outboundPolicy: DEFAULT_SETTINGS.ai.outboundPolicy,
        replyLength: DEFAULT_SETTINGS.ai.replyLength,
        weeklyReflectionSchedule: {
          ...DEFAULT_SETTINGS.ai.weeklyReflectionSchedule!,
        },
      },
    }, { immediate: true });
    void (async () => {
      const savedOk = await flushPendingSaves();
      if (!savedOk || !mountedRef.current) return;
      applyExternalZoomFactor(DEFAULT_UI_ZOOM_FACTOR);
      void window.electronAPI?.setZoomFactor?.(DEFAULT_UI_ZOOM_FACTOR, { silent: true })?.catch?.(() => undefined);
      message.success('已恢复默认设置');
    })();
  }, [applyExternalZoomFactor, commitSettings, flushPendingSaves, message, settingsRef]);

  const finalizeClose = useCallback((options?: { skipAiKeyPersist?: boolean }) => {
    if (closingInFlightRef.current) return;
    closingInFlightRef.current = true;
    void (async () => {
      try {
        const currentAi = settingsRef.current?.ai ?? DEFAULT_AI_SETTINGS;
        const unconfirmedEndpoint = aiEndpointNeedsKeyConfirmRef.current
          || (
            Boolean(aiSecretStatus?.hasKey)
            && !doesEndpointMatchConfirmedKey(currentAi.providerPreset, currentAi.baseUrl)
          );
        const keyOk = (options?.skipAiKeyPersist || unconfirmedEndpoint)
          ? true
          : await flushAiApiKeyPersist({ skipModelDiscovery: true });
        const settingsOk = await flushPendingSaves();
        if (keyOk && settingsOk) {
          onClose();
          return;
        }
        if (!visibleRef.current) {
          onClose();
          return;
        }
        if (!closeConfirmRef.current) {
          closeConfirmRef.current = modal.confirm({
            ...confirmModalClassNames,
            title: '部分设置保存失败，是否仍要关闭？',
            content: '刚刚的更改未能保存到本机，直接关闭将放弃这些未保存修改。',
            okText: '直接关闭',
            cancelText: '留下查看',
            okType: 'danger',
            onOk: () => {
              closeConfirmRef.current = null;
              discardedOnCloseRef.current = true;
              lastAiKeyPersistOkRef.current = true;
              cancelPendingAutosave();
              onClose();
            },
            onCancel: () => {
              closeConfirmRef.current = null;
            },
          });
        }
      } finally {
        closingInFlightRef.current = false;
      }
    })();
  }, [
    aiSecretStatus?.hasKey,
    cancelPendingAutosave,
    doesEndpointMatchConfirmedKey,
    flushAiApiKeyPersist,
    flushPendingSaves,
    modal,
    onClose,
    settingsRef,
  ]);

  const confirmBeforeClose = useCallback(() => {
    if (backupBusyRef.current || reloadingAfterMutationRef.current) {
      return false;
    }
    const hasPendingWebSearchKeyDraft = aiWebSearchKeyDraft.trim().length > 0;
    const hasUnsavedMainKeyDraft = aiKeyDraftRef.current.trim().length > 0;
    if (!hasPendingWebSearchKeyDraft && !hasUnsavedMainKeyDraft) {
      return true;
    }
    if (!closeConfirmRef.current) {
      const content = hasUnsavedMainKeyDraft && hasPendingWebSearchKeyDraft
        ? '输入的 API Key 和 Tavily 密钥尚未确认保存，关闭后将不会保留。'
        : hasUnsavedMainKeyDraft
          ? '输入的 API Key 尚未点击保存，关闭后将不会保留。'
          : '输入的 Tavily 密钥尚未点击保存，关闭后将不会保留。';
      closeConfirmRef.current = modal.confirm({
        ...confirmModalClassNames,
        title: '密钥有未保存更改，是否直接关闭？',
        content,
        okText: '直接关闭',
        cancelText: '继续编辑',
        okType: 'danger',
        onOk: () => {
          closeConfirmRef.current = null;
          finalizeClose({ skipAiKeyPersist: hasUnsavedMainKeyDraft });
        },
        onCancel: () => {
          closeConfirmRef.current = null;
        },
      });
    }
    return false;
  }, [aiWebSearchKeyDraft, finalizeClose, modal]);

  const handleRequestClose = useCallback(() => {
    if (confirmBeforeClose()) {
      finalizeClose();
    }
  }, [confirmBeforeClose, finalizeClose]);

  const updateActiveSectionFromScroll = useCallback(() => {
    const scrollContainer = pageScrollRef.current;
    if (!scrollContainer || isSearchingRef.current) return;
    const containerRect = scrollContainer.getBoundingClientRect();
    if (scrollContainer.clientHeight === 0 && containerRect.height === 0) return;

    const { scrollTop, clientHeight, scrollHeight } = scrollContainer;
    if (scrollHeight > 0 && clientHeight > 0 && scrollTop + clientHeight >= scrollHeight - 2) {
      const lastSection = USER_OPTIONS_SECTION_KEYS[USER_OPTIONS_SECTION_KEYS.length - 1];
      setActiveTab((current) => (current === lastSection ? current : lastSection));
      return;
    }

    const activationLine = containerRect.top + scrollContainer.clientHeight * 0.34;
    let nextActiveSection: UserOptionsSectionKey = USER_OPTIONS_SECTION_KEYS[0];
    for (const sectionKey of USER_OPTIONS_SECTION_KEYS) {
      const sectionNode = sectionRefs.current[sectionKey];
      if (!sectionNode || sectionNode.hidden) continue;
      if (sectionNode.getBoundingClientRect().top <= activationLine) {
        nextActiveSection = sectionKey;
      }
    }
    setActiveTab((current) => (current === nextActiveSection ? current : nextActiveSection));
  }, []);

  const scrollToOptionsSection = useCallback((
    sectionKey: UserOptionsSectionKey,
    options?: { behavior?: ScrollBehavior; isInitialRealign?: boolean },
  ) => {
    setActiveTab(sectionKey);
    const navBtn = sectionTabRefs.current[sectionKey];
    navBtn?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });

    const scrollContainer = pageScrollRef.current;
    const sectionNode = sectionRefs.current[sectionKey];
    if (!scrollContainer || !sectionNode || sectionNode.hidden) return;

    const containerRect = scrollContainer.getBoundingClientRect();
    const sectionRect = sectionNode.getBoundingClientRect();
    const nextTop = Math.max(0, scrollContainer.scrollTop + (sectionRect.top - containerRect.top) - 12);

    if (options?.isInitialRealign && Math.abs(nextTop - scrollContainer.scrollTop) <= 2) {
      return;
    }

    if (programmaticScrollCleanupRef.current) {
      programmaticScrollCleanupRef.current();
      programmaticScrollCleanupRef.current = null;
    }
    if (programmaticScrollTimeoutRef.current !== null) {
      window.clearTimeout(programmaticScrollTimeoutRef.current);
      programmaticScrollTimeoutRef.current = null;
    }

    const behavior: ScrollBehavior = options?.behavior ?? (prefersReducedMotion() ? 'auto' : 'smooth');
    programmaticScrollBehaviorRef.current = behavior;

    const finishProgrammaticScroll = () => {
      if (programmaticScrollCleanupRef.current) {
        programmaticScrollCleanupRef.current();
        programmaticScrollCleanupRef.current = null;
      }
      if (programmaticScrollTimeoutRef.current !== null) {
        window.clearTimeout(programmaticScrollTimeoutRef.current);
        programmaticScrollTimeoutRef.current = null;
      }
      lastProgrammaticScrollTopRef.current = null;
      updateActiveSectionFromScroll();
    };

    scrollContainer.addEventListener?.('scrollend', finishProgrammaticScroll, { once: true });
    programmaticScrollCleanupRef.current = () => {
      scrollContainer.removeEventListener?.('scrollend', finishProgrammaticScroll);
    };
    programmaticScrollTimeoutRef.current = window.setTimeout(
      finishProgrammaticScroll,
      behavior === 'auto' ? 80 : 650,
    );

    if (typeof scrollContainer.scrollTo === 'function') {
      scrollContainer.scrollTo({
        top: nextTop,
        behavior,
      });
    } else {
      scrollContainer.scrollTop = nextTop;
    }
    lastProgrammaticScrollTopRef.current = behavior === 'auto'
      ? scrollContainer.scrollTop
      : nextTop;
  }, [updateActiveSectionFromScroll]);

  const markInitialAnchorUserInteracted = useCallback(() => {
    initialAnchorCancelledRef.current = true;
  }, []);

  const handleUserOptionsScroll: React.UIEventHandler<HTMLDivElement> = useCallback((event) => {
    contentScrollbar.handleScroll(event);
    const currentScrollTop = event.currentTarget.scrollTop;
    if (programmaticScrollTimeoutRef.current !== null) {
      if (
        programmaticScrollBehaviorRef.current === 'auto'
        && lastProgrammaticScrollTopRef.current !== null
        && Math.abs(currentScrollTop - lastProgrammaticScrollTopRef.current) > 2
      ) {
        initialAnchorCancelledRef.current = true;
        if (programmaticScrollCleanupRef.current) {
          programmaticScrollCleanupRef.current();
          programmaticScrollCleanupRef.current = null;
        }
        window.clearTimeout(programmaticScrollTimeoutRef.current);
        programmaticScrollTimeoutRef.current = null;
        lastProgrammaticScrollTopRef.current = null;
      } else {
        return;
      }
    } else {
      initialAnchorCancelledRef.current = true;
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
    if (!visible) return undefined;
    initialAnchorCancelledRef.current = false;
    let settleTimer: number | null = null;
    let settleFrame: number | null = null;

    const frame = window.requestAnimationFrame(() => {
      if (!visibleRef.current || initialAnchorCancelledRef.current || isSearchingRef.current) {
        return;
      }
      scrollToOptionsSection(normalizedInitialTab, { behavior: 'auto' });
      const settleDelayMs = prefersReducedMotion() ? 60 : 340;
      settleTimer = window.setTimeout(() => {
        settleTimer = null;
        settleFrame = window.requestAnimationFrame(() => {
          settleFrame = null;
          if (!visibleRef.current || initialAnchorCancelledRef.current || isSearchingRef.current) {
            return;
          }
          scrollToOptionsSection(normalizedInitialTab, {
            behavior: 'auto',
            isInitialRealign: true,
          });
        });
      }, settleDelayMs);
    });

    return () => {
      window.cancelAnimationFrame(frame);
      if (settleTimer !== null) {
        window.clearTimeout(settleTimer);
      }
      if (settleFrame !== null) {
        window.cancelAnimationFrame(settleFrame);
      }
    };
  }, [normalizedInitialTab, scrollToOptionsSection, visible]);

  useEffect(() => {
    if (!visible || initialAnchorCancelledRef.current || isSearchingRef.current) {
      return undefined;
    }
    const frame = window.requestAnimationFrame(() => {
      if (!visibleRef.current || initialAnchorCancelledRef.current || isSearchingRef.current) {
        return;
      }
      scrollToOptionsSection(normalizedInitialTab, {
        behavior: 'auto',
        isInitialRealign: true,
      });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [
    aiSecretHydrated,
    aiWebSearchKeyStatus,
    dataCounts,
    normalizedInitialTab,
    scrollToOptionsSection,
    settings,
    visible,
  ]);

  // 弹窗内快捷键：按 / 聚焦搜索框；搜索非空时按 Esc 优先清空搜索而不关闭弹窗
  useEffect(() => {
    if (!visible) return undefined;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing || event.keyCode === 229) return;
      const target = event.target as HTMLElement | null;

      const hasStackedOverlay = () => Boolean(
        closeConfirmRef.current
        || clearConfirmRef.current
        || browserImportConfirmRef.current
        || Array.from(
          document.querySelectorAll<HTMLElement>(
            '.ant-modal-confirm, .paper-modal--stack-top:not(.paper-modal--closing), .ant-select-dropdown, .ant-popover, .ant-dropdown, .ant-picker-dropdown, .ant-popconfirm, .ant-drawer.ant-drawer-open',
          ),
        ).some((node) => isOverlayElementVisible(node)),
      );
      const isTargetOutsideSettingsShell = () => {
        const shellNode = document.querySelector('[data-testid="user-options-paper-shell"]');
        return Boolean(
          target instanceof Node
          && target !== document.body
          && target !== document.documentElement
          && shellNode
          && !shellNode.contains(target),
        );
      };

      if (event.key === '/' && !event.ctrlKey && !event.metaKey && !event.altKey && !isEditableTarget(target)) {
        if (hasStackedOverlay() || isTargetOutsideSettingsShell()) {
          return;
        }
        event.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
        return;
      }

      if (event.key === 'Escape' && searchQuery.length > 0) {
        if (hasStackedOverlay() || isTargetOutsideSettingsShell()) {
          return;
        }
        event.preventDefault();
        event.stopPropagation();
        setSearchQuery('');
      }
    };

    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [searchQuery, visible]);

  const hasUnsavedAiKeyDraft = Boolean(
    aiKeyDraft.trim().length > 0 || aiKeySaveStatus === 'pending',
  );

  const effectiveSaveStatus = (() => {
    if (saveStatus === 'error') {
      return { state: 'warn' as const, label: saveError || '保存失败，请重试' };
    }
    if (aiKeySaveStatus === 'error') {
      return { state: 'warn' as const, label: aiKeySaveError || 'AI API Key 保存失败' };
    }
    if (aiKeySaveStatus === 'saving' || saveStatus === 'saving') {
      return { state: 'flash' as const, label: '正在保存...' };
    }
    if (aiWebSearchKeyDraft.trim().length > 0 || hasUnsavedAiKeyDraft) {
      return { state: 'warn' as const, label: '密钥有未保存更改' };
    }
    if (saveStatus === 'just-saved' || aiKeySaveStatus === 'just-saved') {
      return { state: 'flash' as const, label: '已保存 · 刚刚' };
    }
    return { state: 'saved' as const, label: '已自动保存' };
  })();

  const useNativeBackupImport = Boolean(
    window.electronAPI?.backupPickAndInspect && window.electronAPI?.backupRestorePackage,
  );

  const visibleSectionKeys = USER_OPTIONS_SECTION_KEYS.filter((key) =>
    searchState.matchesSection(key),
  );
  const rovingTabKey = visibleSectionKeys.includes(activeTab)
    ? activeTab
    : visibleSectionKeys[0];

  const activeSettings = settings ?? DEFAULT_SETTINGS;

  return (
    <PaperModal
      open={visible}
      title="用户选项"
      ariaLabel="用户选项"
      hideHeader
      shellHeight="fixed"
      kind="form"
      size="wide"
      width="min(980px, calc(100dvw - 32px))"
      fixedFooter={false}
      onBeforeClose={confirmBeforeClose}
      onClose={finalizeClose}
      bodyClassName="user-options-paper settings-paper"
      dataTestId="user-options-paper-shell"
      maskClosable={false}
      closeDisabled={backupBusy}
    >
      <div className="user-options-tabs user-options-paper__layout">
        <aside className="settings-sidebar" aria-label="设置搜索与分区目录">
          <div className="settings-search-landmark" role="search">
            <DSInput
              ref={(node) => {
                searchInputRef.current = node;
              }}
              type="search"
              size="md"
              wrapperClassName="settings-search-box"
              prefix={<FigmaIcon name="search" size={14} />}
              allowClear
              placeholder="搜索设置...（按 /）"
              aria-label="搜索设置项"
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="none"
              spellCheck={false}
              value={searchQuery}
              onChange={(event) => {
                initialAnchorCancelledRef.current = true;
                setSearchQuery(event.target.value);
              }}
              onClear={() => {
                initialAnchorCancelledRef.current = true;
                setSearchQuery('');
              }}
              onKeyDown={(event) => {
                if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
                if (event.nativeEvent.isComposing || event.keyCode === 229) return;
                const visibleKeys = USER_OPTIONS_SECTION_KEYS.filter((key) =>
                  searchState.matchesSection(key),
                );
                if (visibleKeys.length === 0) return;
                event.preventDefault();
                initialAnchorCancelledRef.current = true;
                const activeIndex = visibleKeys.indexOf(activeTab);
                const nextKey = activeIndex === -1
                  ? (event.key === 'ArrowDown'
                    ? visibleKeys[0]
                    : visibleKeys[visibleKeys.length - 1])
                  : visibleKeys[activeIndex];
                sectionTabRefs.current[nextKey]?.focus();
                scrollToOptionsSection(nextKey);
              }}
            />
          </div>

          <nav
            className="user-options-paper__section-nav settings-nav"
            role="tablist"
            aria-label="用户选项分区"
            aria-orientation="vertical"
            onKeyDown={(event) => {
              const visibleKeys = USER_OPTIONS_SECTION_KEYS.filter((key) =>
                searchState.matchesSection(key),
              );
              if (visibleKeys.length === 0) return;
              const focusedIndex = visibleKeys.findIndex(
                (key) => sectionTabRefs.current[key] === document.activeElement,
              );
              const activeIndex = visibleKeys.indexOf(activeTab);
              const currentIndex = focusedIndex !== -1 ? focusedIndex : activeIndex;
              let nextIndex: number | null = null;
              if (event.key === 'ArrowDown' || event.key === 'ArrowRight') {
                nextIndex = currentIndex === -1
                  ? 0
                  : (currentIndex + 1) % visibleKeys.length;
              } else if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') {
                nextIndex = currentIndex === -1
                  ? visibleKeys.length - 1
                  : (currentIndex - 1 + visibleKeys.length) % visibleKeys.length;
              } else if (event.key === 'Home') {
                nextIndex = 0;
              } else if (event.key === 'End') {
                nextIndex = visibleKeys.length - 1;
              }
              if (nextIndex === null) return;
              event.preventDefault();
              initialAnchorCancelledRef.current = true;
              const nextKey = visibleKeys[nextIndex];
              sectionTabRefs.current[nextKey]?.focus();
              scrollToOptionsSection(nextKey);
            }}
          >
            {USER_OPTIONS_NAV_GROUPS.map((group, groupIndex) => {
              const hasVisibleItems = group.some((item) => searchState.matchesSection(item.key));
              if (!hasVisibleItems) return null;
              return (
                <React.Fragment key={`nav-group-${groupIndex}`}>
                  {groupIndex > 0 ? (
                    <div className="settings-nav__divider" aria-hidden="true" />
                  ) : null}
                  <div className="settings-nav__group">
                    {group.map((item) => {
                      const isMatched = searchState.matchesSection(item.key);
                      const isSelected = activeTab === item.key;
                      return (
                        <button
                          key={item.key}
                          ref={(node) => {
                            sectionTabRefs.current[item.key] = node;
                          }}
                          id={`user-options-tab-${item.key}`}
                          type="button"
                          role="tab"
                          hidden={!isMatched}
                          tabIndex={item.key === rovingTabKey ? 0 : -1}
                          aria-selected={isSelected}
                          aria-controls={`user-options-section-${item.key}`}
                          className={`user-options-paper__section-nav-item settings-nav__item${
                            isSelected ? ' is-active' : ''
                          }`}
                          onClick={() => {
                            initialAnchorCancelledRef.current = true;
                            scrollToOptionsSection(item.key);
                          }}
                        >
                          <FigmaIcon name={item.icon} size={15} />
                          <span>{item.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </React.Fragment>
              );
            })}
          </nav>
        </aside>

        <div className="settings-main">
          <div className="settings-utility-bar">
            <div
              className="save-status"
              data-state={effectiveSaveStatus.state}
              data-testid="settings-save-status"
              role="status"
              aria-live="polite"
            >
              <span className="save-status__dot" aria-hidden="true" />
              <span>{effectiveSaveStatus.label}</span>
            </div>
            <DSGhostButton
              size="md"
              shape="rounded"
              iconOnly
              icon={<FigmaIcon name="close" size={14} />}
              disabled={backupBusy}
              onClick={handleRequestClose}
              aria-label="关闭弹窗"
              className="paper-modal__header-action paper-modal__header-action--close"
            />
          </div>

          <div
            ref={pageScrollRef}
            className={`${contentScrollbar.scrollbarClassName} user-options-paper__page-scroll settings-scroll`}
            onScroll={handleUserOptionsScroll}
            onWheel={markInitialAnchorUserInteracted}
            onTouchStart={markInitialAnchorUserInteracted}
            onPointerDown={markInitialAnchorUserInteracted}
            onKeyDown={markInitialAnchorUserInteracted}
            data-testid="user-options-continuous-scroll"
          >
            {searchState.isSearching ? (
              <div className="search-banner">
                <span role="status" aria-live="polite">
                  找到 {searchState.totalMatches} 项相关设置
                </span>
                <DSButton
                  intent="solid"
                  mode="outlined"
                  size="sm"
                  onClick={() => {
                    setSearchQuery('');
                    searchInputRef.current?.focus();
                  }}
                >
                  清空搜索
                </DSButton>
              </div>
            ) : null}

            {searchState.isSearching && searchState.totalMatches === 0 ? (
              <div className="search-empty" data-testid="settings-search-empty">
                <FigmaIcon name="search" size={28} />
                <p className="search-empty__title">没有找到与「{searchQuery.trim()}」匹配的设置</p>
                <p className="search-empty__desc">换个词试试，比如“托盘”“缩放”“熬夜”“番茄”或“备份”。</p>
                <DSButton
                  intent="solid"
                  mode="outlined"
                  onClick={() => {
                    setSearchQuery('');
                    searchInputRef.current?.focus();
                  }}
                >
                  清空搜索
                </DSButton>
              </div>
            ) : (
              <div className="settings-sections">
                <UserOptionsGeneralTab
                  settings={activeSettings}
                  search={searchState}
                  sectionRef={(node) => { sectionRefs.current.profile = node; }}
                  onCommit={commitSettings}
                  onAvatarUpload={handleAvatarUpload}
                />

                <UserOptionsDisplayTab
                  settings={activeSettings}
                  search={searchState}
                  sectionRef={(node) => { sectionRefs.current.display = node; }}
                  onCommit={commitSettings}
                  onExternalZoomChange={handleExternalZoomChange}
                  onOpenTemplateStudio={() => {
                    const dayStartHour = activeSettings.schedule?.dayStartHour ?? 0;
                    const todayText = formatLogicalDate(undefined, dayStartHour);
                    setTemplateStudioTargetDate(todayText);
                    setTemplateStudioOpen(true);
                    void getDB().then((db) => {
                      setTemplateStudioContext(buildJournalTemplateContextFromData(db, todayText));
                    }).catch(() => {
                      setTemplateStudioContext(SAMPLE_TEMPLATE_CONTEXT);
                    });
                  }}
                />

                <UserOptionsScheduleTab
                  settings={activeSettings}
                  search={searchState}
                  sectionRef={(node) => { sectionRefs.current.schedule = node; }}
                  onCommit={commitSettings}
                />

                <UserOptionsFocusTab
                  settings={activeSettings}
                  search={searchState}
                  resetSessionToken={resetSessionToken}
                  sectionRef={(node) => { sectionRefs.current.focus = node; }}
                  onCommit={commitSettings}
                />

                <UserOptionsAiTab
                  visible={visible}
                  resetSessionToken={resetSessionToken}
                  settings={activeSettings}
                  webSearchConfig={webSearchConfig}
                  search={searchState}
                  sectionRef={(node) => { sectionRefs.current.ai = node; }}
                  aiSecretStatus={aiSecretStatus}
                  aiKeyDraft={aiKeyDraft}
                  aiSecretLoading={
                    aiSecretLoading
                    && (
                      aiSecretBusyPreset === null
                      || aiSecretBusyPreset === (activeSettings.ai?.providerPreset ?? DEFAULT_AI_SETTINGS.providerPreset)
                    )
                  }
                  aiValidationLoading={aiValidationLoading}
                  aiValidationResult={aiValidationResult}
                  aiModelDiscoveryLoading={aiModelDiscoveryLoading}
                  aiModelDiscoveryResult={aiModelDiscoveryResult}
                  aiEndpointNeedsKeyConfirm={aiEndpointNeedsKeyConfirm}
                  aiWebSearchKeyStatus={aiWebSearchKeyStatus}
                  aiWebSearchKeyDraft={aiWebSearchKeyDraft}
                  aiWebSearchKeySaving={aiWebSearchKeySaving}
                  showWebSearchKey={showWebSearchKey}
                  onCommit={commitSettings}
                  onAiKeyDraftChange={handleAiKeyDraftChange}
                  onAiKeySaveClick={() => void flushAiApiKeyPersist({ showSavedToast: true, confirmBinding: true })}
                  onAiKeyClearClick={() => {
                    void flushAiApiKeyPersist({
                      showSavedToast: true,
                      forceClear: true,
                    });
                  }}
                  onAiKeyBlur={() => {
                    // 取消失焦/输入自动覆盖保存，改为显式点击「保存密钥」或按回车保存。
                  }}
                  onAiKeyPressEnter={() => void flushAiApiKeyPersist({ showSavedToast: true, confirmBinding: true })}
                  onValidateAiConnection={handleValidateAiConnection}
                  onRefreshModels={handleManualRefreshModels}
                  onAiProviderPresetChange={handleAiProviderPresetChange}
                  onAiBaseUrlCommit={handleAiBaseUrlCommit}
                  onAiConfigFieldMutated={() => invalidateAiValidationState({ cancelInFlight: true })}
                  onAiWebSearchKeyDraftChange={handleAiWebSearchKeyDraftChange}
                  onToggleShowWebSearchKey={() => setShowWebSearchKey((prev) => !prev)}
                  onSaveWebSearchKey={() => void saveAIWebSearchKey()}
                  onClearWebSearchKey={() => void clearAIWebSearchKey()}
                  initialAiProviderPreset={initialAiProviderPreset}
                  onOpenMemoryCenter={onOpenMemoryCenter}
                />

                <UserOptionsDataTab
                  settings={activeSettings}
                  dataCounts={dataCounts}
                  search={searchState}
                  sectionRef={(node) => { sectionRefs.current.data = node; }}
                  backupBusy={backupBusy}
                  onSelectExportPath={handleSelectExportPath}
                  onResetExportPath={() => commitSettings({
                    general: { exportPath: '' },
                  }, { immediate: true })}
                  onExport={handleExport}
                  onExportJson={handleExportJson}
                  onPickAndImport={handlePickAndImport}
                  useNativeImport={useNativeBackupImport}
                  onImport={handleImport}
                  onClearData={handleClearData}
                />

                <UserOptionsAboutTab
                  appIconUrl={appIconUrl}
                  appVersion={appVersion}
                  coreSpirit={coreSpirit}
                  search={searchState}
                  sectionRef={(node) => { sectionRefs.current.about = node; }}
                  onResetDefaults={() => setResetDefaultsConfirmOpen(true)}
                />
              </div>
            )}
          </div>
        </div>
      </div>

      <PaperModal
        open={resetDefaultsConfirmOpen}
        title="恢复默认设置"
        subtitle="保留业务数据与 API 密钥"
        kind="form"
        size="compact"
        width={420}
        stackLevel={2}
        fixedFooter
        destroyOnHidden
        onClose={() => setResetDefaultsConfirmOpen(false)}
        closeLabel="取消恢复默认设置"
        dataTestId="settings-reset-defaults-modal"
        footer={(
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <DSButton
              intent="solid"
              mode="outlined"
              onClick={() => setResetDefaultsConfirmOpen(false)}
            >
              取消
            </DSButton>
            <DSButton
              intent="danger"
              mode="primary"
              data-testid="settings-reset-defaults-confirm"
              onClick={handleConfirmResetDefaults}
            >
              确认恢复默认
            </DSButton>
          </div>
        )}
      >
        <div style={{ lineHeight: 1.65 }}>
          <p style={{ marginTop: 0, marginBottom: 8 }}>
            确认后将恢复以下所有设置项为默认值（包括自定义内容）：
          </p>
          <ul style={{ marginTop: 0, marginBottom: 10, paddingLeft: 20 }}>
            <li>个人信息与常规设置（头像、昵称、签名、自定义问候语、启动开屏动画、提示音与关闭窗口行为）</li>
            <li>伴侣设定、日程与周起始规则、饮食与饮水目标</li>
            <li>专注设定（番茄钟时长、提示音、显示选项、应用锁定黑白名单与解锁规则）</li>
            <li>提醒通知、界面外观与缩放比例（恢复 110%）、每日总结栏目开关</li>
            <li>AI 对话体验与安全开关（流式输出、写入与读取权限、回复篇幅、每周回顾定时规则）</li>
          </ul>
          <p style={{ margin: 0 }}>
            以下内容会被保留：任务、习惯、日记、笔记数据、每日总结模板、默认导出目录，以及已保存的 API 密钥。
          </p>
        </div>
      </PaperModal>
      <HomeTemplateStudioModal
        open={templateStudioOpen}
        store={loadJournalTemplateStore(activeSettings.dailySummary?.journalTemplates)}
        context={templateStudioContext}
        targetDate={templateStudioTargetDate}
        contextKind="settings"
        entryMode="manage"
        onSaveStore={async (nextStore: JournalTemplateStore) => {
          const persisted = toPersistedJournalTemplateStore(nextStore);
          dispatchJournalTemplatesChanged(nextStore);
          commitSettings({
            dailySummary: {
              journalTemplates: {
                ...persisted,
                migratedFromLegacy: true,
              },
            },
          }, { immediate: true });
          return flushPendingSaves();
        }}
        onClose={() => setTemplateStudioOpen(false)}
      />
    </PaperModal>
  );
};

export default UserOptionsModalContent;
