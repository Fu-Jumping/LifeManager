import React, { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, useSyncExternalStore } from 'react';
import { truncateUtf16Safe } from '../../shared/textTruncate';
import { useResponsiveRailState } from '../../hooks/useResponsiveRailState';
import { ChatShell } from '../../components/AIAssistant/ChatShell';
import type { AgentPendingApprovalFocusTarget } from '../../components/AIAssistant/AgentPendingApprovalCard';
import { clearChatMarkdownCaches } from '../../components/AIAssistant/chatMarkdown';
import { ChatMessageList } from '../../components/AIAssistant/ChatMessageList';
import { ClarificationDock } from '../../components/AIAssistant/ClarificationDock';
import { ComposerBar, type ComposerBarHandle } from '../../components/AIAssistant/ComposerBar';
import { ConversationSidebar } from '../../components/AIAssistant/ConversationSidebar';
import { InspectorPanel } from '../../components/AIAssistant/InspectorPanel';
import { ChatInfoBar } from '../../components/AIAssistant/ChatInfoBar';
import { ChatToast } from '../../components/AIAssistant/ChatToast';
import { extractSessionContextReads } from '../../components/AIAssistant/aiConversationContext';
import {
  applyPermissionPatchWithRollback,
  type AIPermissionPatch,
  type AIPermissionSnapshot,
} from '../../components/AIAssistant/permissionPrivacyUtils';
import { MemoryCenterModal } from '../../components/AIAssistant/MemoryCenterModal';
import { StartupDotMatrixBackground } from '../../components/AIAssistant/StartupDotMatrixBackground';
import {
  MemoryStackIcon,
  PanelLeftIcon,
  QuickModeIcon,
  WorkbenchIcon,
} from '../../components/AIAssistant/aiWorkbenchIcons';
import { DSButton, DSGhostButton, FigmaIcon } from '../../components/design-system';
import { SectionErrorBoundary } from '../../components/ErrorBoundary';
import { PaperModal } from '../../components/paper/PaperModal';
import {
  AI_QUICK_TASK_MODES,
  COMPOSER_TOOLS_QUICK_MODES,
  getTimeAwareWelcomeConfig,
} from '../../shared/ai/quickTaskModes';
import type { CompletedActionTarget } from '../../components/AIAssistant/completedActionTargets';
import {
  clearAIModelOptionsCache,
  useAIChatModelOptions,
} from '../../components/AIAssistant/useAIChatModelOptions';
import { mergeAIModelOptions } from '../../components/AIAssistant/modelSelectUtils';
import { saveSettings } from '../../commands/settings';
import { isAgentRuntimeAvailable } from '../../services/aiAgentBridge';
import { DB_UPDATED_EVENT } from '../../services/dbEvents';
import {
  ATTACHED_REFS_ONLY_BLOCKED_NOTICE,
  ATTACHED_REFS_STRIPPED_NOTICE,
  isAttachedRefsBlockedByPermissions,
} from '../../shared/ai/permissionGuards';
import { showGlobalToast } from '../../services/globalToast';
import { useLogicalToday } from '../../hooks/useLogicalToday';
import { getAIProviderPreset } from '../../shared/ai/providerPresets';
import {
  AI_SECRET_STATUS_CHANGED_EVENT,
  aiSecretStore,
  type AISecretStatusWithMeta,
} from '../../services/aiSecretStore';
import {
  mergeAISecretStatusEvent,
  resolveSecretStatusForProvider,
  resolveSecretStatusTargetPreset,
} from '../../shared/ai/secretStatusUtils';
import { readSettingsSnapshot } from '../../services/settingsSnapshot';
import { isIncognitoChatSessionId } from '../../shared/ai/chatCollections';
import { toUserFriendlyErrorMessage } from '../../shared/ai/userFacingCopy';
import { isImeComposingEvent } from '../../utils/interactionGuards';
import { hasVisibleAntdOverlay } from '../../utils/overlayVisibility';
import type { AIProviderPreset } from '../../shared/ai/providerTypes';
import type {
  AIActionExecution,
  AIAssistantEntryContext,
  AIAssistantSurfaceMode,
  AIAttachedLocalRef,
  AIChatSession,
  AIReplyLength,
} from '../../types/ai';
import type { AppSettings } from '../../types';
import {
  CHAT_COMPOSER_QUICK_PHRASES,
  getCircadianWelcomeKey,
} from './utils/aiAssistantPageHelpers';
import { useAIAssistantInspectorContent } from './hooks/useAIAssistantInspectorContent';
import { useAIMemoryCenter } from './hooks/useAIMemoryCenter';
import {
  isSessionBusyAny,
  subscribeSessionBusy,
} from './stores/aiSessionBusyRegistry';
import {
  useAIChatSessionStore,
  type SessionStoreBridgeCallbacks,
} from './stores/useAIChatSessionStore';
import { useAgentApprovalAndUndo } from './stores/useAgentApprovalAndUndo';
import {
  useAgentTurnRunner,
  type AgentTurnRunner,
} from './stores/useAgentTurnRunner';
import '../../styles/ai-workbench-tokens.css';
import './index.css';

const SAVE_TO_NOTE_MAX_CHARS = 20_000;
let mountedAIAssistantPageCount = 0;

const isHiddenExternalOverlay = (el: HTMLElement): boolean => {
  if (
    el.hasAttribute('hidden')
    || el.getAttribute('aria-hidden') === 'true'
    || el.hasAttribute('inert')
    || el.style.display === 'none'
    || el.style.visibility === 'hidden'
  ) {
    return true;
  }
  if (el.closest('[hidden], [aria-hidden="true"], [inert], .ant-drawer-content-wrapper-hidden')) {
    return true;
  }
  const modalWrap = el.closest('.ant-modal-wrap') as HTMLElement | null;
  if (modalWrap && modalWrap.style.display === 'none') {
    return true;
  }
  const drawerRoot = el.closest('.ant-drawer') as HTMLElement | null;
  if (drawerRoot && !drawerRoot.classList.contains('ant-drawer-open')) {
    return true;
  }
  return false;
};

const hasBlockingExternalDialog = (): boolean => {
  if (typeof document === 'undefined') {
    return false;
  }
  const modalWraps = document.querySelectorAll('.ant-modal-wrap:not([style*="display: none"])');
  for (const wrap of modalWraps) {
    if (wrap instanceof HTMLElement && !isHiddenExternalOverlay(wrap)) {
      return true;
    }
  }
  const dialogs = document.querySelectorAll('[role="dialog"]');
  for (const dialog of dialogs) {
    if (!(dialog instanceof HTMLElement)) {
      continue;
    }
    if (dialog.classList.contains('aiwb-model-menu')) {
      continue;
    }
    if (!isHiddenExternalOverlay(dialog)) {
      return true;
    }
  }
  return false;
};

export interface AIAssistantPageProps {
  surfaceMode?: AIAssistantSurfaceMode;
  isSurfaceActive?: boolean;
  onOpenSettings?: () => void;
  onOpenAISettings?: (presetId?: AIProviderPreset) => void;
  onOpenExternalAgentHub?: () => void;
  onNavigateToPage?: (pageKey: string) => void;
  onReturnToSource?: (entryContext?: AIAssistantEntryContext | null) => void;
  onCloseDrawer?: () => void;
  drawerSourceLabel?: string;
  isCompactDrawer?: boolean;
  onOpenFullWorkbench?: () => void;
  entryContext?: AIAssistantEntryContext | null;
}

interface PageChromeState {
  settings: AppSettings | null;
  secretStatus: AISecretStatusWithMeta | null;
  statusError: string | null;
  errorFeedback: string | null;
  memoryModalOpen: boolean;
  composerPopoverOpen: boolean;
  collapsePopoversSignal: number;
  searchFocusSignal: number;
  savingNoteMessageIds: ReadonlySet<string>;
  pendingDeleteSession: AIChatSession | null;
  deletingSession: boolean;
  deleteSessionError: string | null;
}

type PageChromeAction =
  | { type: 'SET_SETTINGS_AND_SECRET'; settings?: AppSettings; secretStatus?: AISecretStatusWithMeta }
  | { type: 'MERGE_SECRET_STATUS'; incoming: AISecretStatusWithMeta }
  | {
      type: 'ROLLBACK_AI_SETTINGS_PATCH';
      appliedPatch: AIPermissionPatch;
      previousAiValues: Partial<AppSettings['ai']>;
    }
  | { type: 'SET_STATUS_ERROR'; error: string | null }
  | { type: 'SET_ERROR_FEEDBACK'; text: string | null }
  | { type: 'SET_MEMORY_MODAL_OPEN'; open: boolean }
  | { type: 'SET_COMPOSER_POPOVER_OPEN'; open: boolean }
  | { type: 'COLLAPSE_POPOVERS' }
  | { type: 'FOCUS_SIDEBAR_SEARCH' }
  | { type: 'SET_SAVING_NOTE'; messageId: string; saving: boolean }
  | { type: 'SET_PENDING_DELETE_SESSION'; session: AIChatSession | null }
  | { type: 'SET_DELETING_SESSION'; deleting: boolean }
  | { type: 'SET_DELETE_SESSION_ERROR'; error: string | null };

const pageChromeReducer = (
  state: PageChromeState,
  action: PageChromeAction,
): PageChromeState => {
  switch (action.type) {
    case 'SET_SETTINGS_AND_SECRET':
      return {
        ...state,
        ...(action.settings !== undefined ? { settings: action.settings } : {}),
        ...(action.secretStatus !== undefined ? { secretStatus: action.secretStatus } : {}),
        statusError: null,
      };
    case 'MERGE_SECRET_STATUS':
      return {
        ...state,
        secretStatus: mergeAISecretStatusEvent(state.secretStatus, action.incoming).status,
        statusError: null,
      };
    case 'ROLLBACK_AI_SETTINGS_PATCH': {
      // AI-142: 仅按本次 patch 涉及字段做局部回滚，避免覆盖后续并发修改的设置。
      if (!state.settings) {
        return state;
      }
      const nextAi = { ...state.settings.ai };
      let changed = false;
      for (const rawKey of Object.keys(action.appliedPatch)) {
        const key = rawKey as keyof AIPermissionPatch;
        if (nextAi[key] === action.appliedPatch[key]) {
          (nextAi as Record<string, unknown>)[key] = action.previousAiValues[key];
          changed = true;
        }
      }
      return changed
        ? { ...state, settings: { ...state.settings, ai: nextAi } }
        : state;
    }
    case 'SET_STATUS_ERROR':
      return { ...state, statusError: action.error };
    case 'SET_ERROR_FEEDBACK':
      return state.errorFeedback === action.text ? state : { ...state, errorFeedback: action.text };
    case 'SET_MEMORY_MODAL_OPEN':
      return state.memoryModalOpen === action.open ? state : { ...state, memoryModalOpen: action.open };
    case 'SET_COMPOSER_POPOVER_OPEN':
      return state.composerPopoverOpen === action.open
        ? state
        : { ...state, composerPopoverOpen: action.open };
    case 'COLLAPSE_POPOVERS':
      return { ...state, collapsePopoversSignal: state.collapsePopoversSignal + 1 };
    case 'FOCUS_SIDEBAR_SEARCH':
      return { ...state, searchFocusSignal: state.searchFocusSignal + 1 };
    case 'SET_SAVING_NOTE': {
      const next = new Set(state.savingNoteMessageIds);
      if (action.saving) {
        next.add(action.messageId);
      } else {
        next.delete(action.messageId);
      }
      return { ...state, savingNoteMessageIds: next };
    }
    case 'SET_PENDING_DELETE_SESSION':
      return state.pendingDeleteSession === action.session && state.deleteSessionError === null
        ? state
        : { ...state, pendingDeleteSession: action.session, deleteSessionError: null };
    case 'SET_DELETING_SESSION':
      return {
        ...state,
        deletingSession: action.deleting,
        ...(action.deleting ? { deleteSessionError: null } : {}),
      };
    case 'SET_DELETE_SESSION_ERROR':
      return state.deleteSessionError === action.error
        ? state
        : { ...state, deleteSessionError: action.error };
  }
};

const AIAssistantPage: React.FC<AIAssistantPageProps> = ({
  surfaceMode = 'workbench',
  isSurfaceActive = true,
  onOpenSettings,
  onOpenAISettings,
  onOpenExternalAgentHub,
  onNavigateToPage,
  onReturnToSource,
  onCloseDrawer,
  drawerSourceLabel,
  isCompactDrawer = false,
  onOpenFullWorkbench,
  entryContext = null,
}) => {
  const [chrome, dispatchChrome] = useReducer(pageChromeReducer, {
    settings: null,
    secretStatus: null,
    statusError: null,
    errorFeedback: null,
    memoryModalOpen: false,
    composerPopoverOpen: false,
    collapsePopoversSignal: 0,
    searchFocusSignal: 0,
    savingNoteMessageIds: new Set<string>(),
    pendingDeleteSession: null,
    deletingSession: false,
    deleteSessionError: null,
  });

  const savingNoteMessageIdsRef = useRef<Set<string>>(new Set());
  const deleteUndoTimerRef = useRef<number | null>(null);
  const storeBridgeRef = useRef<SessionStoreBridgeCallbacks | null>(null);
  const composerHandleRef = useRef<ComposerBarHandle | null>(null);
  const turnRunnerRef = useRef<AgentTurnRunner | null>(null);
  const surfaceOwnerIdRef = useRef<string>(
    `ai-surface:${surfaceMode}:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`,
  );
  const [attachedRefs, setAttachedRefs] = useState<AIAttachedLocalRef[]>([]);
  const [openPermissionsSignal, setOpenPermissionsSignal] = useState(0);
  const [webSearchConfigEnabled, setWebSearchConfigEnabled] = useState<boolean>(false);
  const [deletedSessionUndo, setDeletedSessionUndo] = useState<AIChatSession | null>(null);
  const [restoringDeletedSession, setRestoringDeletedSession] = useState(false);
  const [pendingSaveToNote, setPendingSaveToNote] = useState<{
    messageId: string;
    content: string;
  } | null>(null);
  const [pendingNewMessageConfirm, setPendingNewMessageConfirm] = useState<{
    rawText: string;
    attachedRefs?: AIAttachedLocalRef[];
  } | null>(null);
  const [focusedApprovalField, setFocusedApprovalField] =
    useState<AgentPendingApprovalFocusTarget | null>(null);
  const [refreshRetainedRunIds, setRefreshRetainedRunIds] =
    useState<ReadonlySet<string>>(() => new Set());

  useEffect(() => () => {
    if (deleteUndoTimerRef.current !== null) {
      window.clearTimeout(deleteUndoTimerRef.current);
      deleteUndoTimerRef.current = null;
    }
  }, []);

  const handleWriteFeedback = useCallback(
    (feedback: { type: 'success' | 'error'; text: string } | null) => {
      if (!feedback || feedback.type === 'success') {
        dispatchChrome({ type: 'SET_ERROR_FEEDBACK', text: null });
        return;
      }
      dispatchChrome({ type: 'SET_ERROR_FEEDBACK', text: feedback.text });
    },
    [],
  );

  useEffect(() => {
    const handleDbResetForMarkdownCache = (event: Event) => {
      const detail = (event as CustomEvent<{
        key?: string;
        value?: unknown;
        keys?: string[];
        fullReset?: boolean;
        reset?: boolean;
      }>).detail;
      const hasExplicitKeys = Array.isArray(detail?.keys) && detail.keys.length > 0;
      const isFullReset =
        !detail
        || detail.fullReset === true
        || detail.reset === true
        || (!hasExplicitKeys && !detail.key)
        || detail.key === '*'
        || detail.key === 'all'
        || detail.key === '__all__'
        || (
          hasExplicitKeys
          && (
            detail.keys!.includes('*')
            || detail.keys!.includes('all')
            || detail.keys!.includes('__all__')
          )
        );
      const isEmptyChatCollectionUpdate =
        (detail?.key === 'aiChatSessions' || detail?.key === 'aiChatMessages')
        && (
          (Array.isArray(detail.value) && detail.value.length === 0)
          || detail.value === null
        );
      if (isFullReset || isEmptyChatCollectionUpdate) {
        clearChatMarkdownCaches();
      }
    };

    mountedAIAssistantPageCount += 1;
    window.addEventListener(DB_UPDATED_EVENT, handleDbResetForMarkdownCache);
    return () => {
      window.removeEventListener(DB_UPDATED_EVENT, handleDbResetForMarkdownCache);
      // AI-167: 仅当最后一个 AIAssistantPage 实例卸载时清空全局 Markdown 渲染缓存。
      mountedAIAssistantPageCount = Math.max(0, mountedAIAssistantPageCount - 1);
      if (mountedAIAssistantPageCount === 0) {
        clearChatMarkdownCaches();
      }
    };
  }, []);

  const hasKnownSecretPresetsRef = useRef(false);
  hasKnownSecretPresetsRef.current = Boolean(
    chrome.secretStatus?.presetStatuses
    && Object.keys(chrome.secretStatus.presetStatuses).length > 0,
  );

  useEffect(() => {
    if (!isSurfaceActive) {
      return undefined;
    }

    let cancelled = false;
    let loadSeq = 0;
    let secretSeq = 0;

    const loadState = async () => {
      const currentLoadSeq = ++loadSeq;
      const currentSecretSeq = ++secretSeq;
      try {
        const [nextSettings, nextSecretStatus, nextWebSearchConfig] = await Promise.all([
          readSettingsSnapshot(),
          aiSecretStore.readStatus(),
          typeof window !== 'undefined' && typeof window.electronAPI?.aiWebSearchReadConfig === 'function'
            ? window.electronAPI.aiWebSearchReadConfig().catch(() => null)
            : Promise.resolve(null),
        ]);
        if (cancelled) {
          return;
        }
        if (
          currentLoadSeq === loadSeq
          && nextWebSearchConfig
          && typeof nextWebSearchConfig.enabled === 'boolean'
        ) {
          setWebSearchConfigEnabled(nextWebSearchConfig.enabled);
        }
        dispatchChrome({
          type: 'SET_SETTINGS_AND_SECRET',
          ...(currentLoadSeq === loadSeq ? { settings: nextSettings } : {}),
          ...(currentSecretSeq === secretSeq ? { secretStatus: nextSecretStatus } : {}),
        });
      } catch (error) {
        if (cancelled || currentLoadSeq !== loadSeq) {
          return;
        }
        dispatchChrome({
          type: 'SET_STATUS_ERROR',
          error: toUserFriendlyErrorMessage(error, '无法读取当前设备的 AI 配置状态'),
        });
      }
    };

    const refreshSecretStatus = async () => {
      const currentSecretSeq = ++secretSeq;
      try {
        const nextSecretStatus = await aiSecretStore.readStatus();
        if (cancelled || currentSecretSeq !== secretSeq) {
          return;
        }
        dispatchChrome({ type: 'SET_SETTINGS_AND_SECRET', secretStatus: nextSecretStatus });
      } catch (error) {
        if (cancelled || currentSecretSeq !== secretSeq) {
          return;
        }
        dispatchChrome({
          type: 'SET_STATUS_ERROR',
          error: toUserFriendlyErrorMessage(error, '无法读取当前设备的 AI 配置状态'),
        });
      }
    };

    void loadState();

    const handleDbUpdate = (event: Event) => {
      const detail = (event as CustomEvent).detail as { key?: string } | undefined;
      if (detail?.key === 'settings') {
        clearAIModelOptionsCache();
        void loadState();
      }
    };
    const handleAiSecretStatusChanged = (event: Event) => {
      clearAIModelOptionsCache();
      const detail = (event as CustomEvent<AISecretStatusWithMeta | undefined>).detail;
      if (detail) {
        secretSeq += 1;
        dispatchChrome({ type: 'MERGE_SECRET_STATUS', incoming: detail });
        if (
          hasKnownSecretPresetsRef.current
          && !detail.presetStatuses
          && !resolveSecretStatusTargetPreset(detail)
        ) {
          void refreshSecretStatus();
        }
        return;
      }
      void refreshSecretStatus();
    };

    window.addEventListener(DB_UPDATED_EVENT, handleDbUpdate);
    window.addEventListener(AI_SECRET_STATUS_CHANGED_EVENT, handleAiSecretStatusChanged);
    return () => {
      cancelled = true;
      window.removeEventListener(DB_UPDATED_EVENT, handleDbUpdate);
      window.removeEventListener(AI_SECRET_STATUS_CHANGED_EVENT, handleAiSecretStatusChanged);
    };
  }, [isSurfaceActive]);

  const aiSettings = chrome.settings?.ai;
  const providerPresetId = aiSettings?.providerPreset ?? 'openai';
  const activeSecretStatus = useMemo(
    () => resolveSecretStatusForProvider(chrome.secretStatus, providerPresetId),
    [chrome.secretStatus, providerPresetId],
  );
  const providerPreset = getAIProviderPreset(providerPresetId);
  const normalizedBaseUrl = aiSettings?.baseUrl?.trim() ?? '';
  const normalizedModel = aiSettings?.model?.trim() ?? '';
  const streamingEnabled = aiSettings?.enableStreaming ?? false;
  const defaultReplyLength: AIReplyLength = aiSettings?.replyLength ?? 'detailed';
  const dayStartHour = chrome.settings?.schedule?.dayStartHour ?? 0;
  const logicalToday = useLogicalToday(dayStartHour);
  const isDrawerSurface = surfaceMode === 'drawer';

  const permissionSettings = useMemo<AIPermissionSnapshot>(() => ({
    allowWellnessWrites: aiSettings?.allowWellnessWrites !== false,
    autoLowRiskWrites: aiSettings?.autoLowRiskWrites !== false,
    allowLocalRecordsRead: aiSettings?.allowLocalRecordsRead !== false,
    notesReadOnly: aiSettings?.notesReadOnly === true,
    enableWebSearch: aiSettings?.enableWebSearch ?? webSearchConfigEnabled,
    outboundPolicy: aiSettings?.outboundPolicy ?? 'query-only',
  }), [
    aiSettings?.allowLocalRecordsRead,
    aiSettings?.allowWellnessWrites,
    aiSettings?.autoLowRiskWrites,
    aiSettings?.enableWebSearch,
    aiSettings?.notesReadOnly,
    aiSettings?.outboundPolicy,
    webSearchConfigEnabled,
  ]);

  const handleMemoryCenterError = useCallback((message: string) => {
    dispatchChrome({ type: 'SET_ERROR_FEEDBACK', text: message });
  }, []);

  const memoryCenter = useAIMemoryCenter({
    active: isSurfaceActive,
    onError: handleMemoryCenterError,
  });

  const narrowOverlayRef = useRef(false);
  const sidebarOverlayRef = useRef(false);
  const [isSidebarOverlay, setIsSidebarOverlay] = useState<boolean>(() => {
    if (surfaceMode === 'drawer' || typeof window === 'undefined') {
      return false;
    }
    const mediaMatches = typeof window.matchMedia === 'function'
      && window.matchMedia('(max-width: 900px)').matches;
    const estimatedBodyWidth = Number.isFinite(window.innerWidth) && window.innerWidth > 0
      ? window.innerWidth - 84
      : Number.POSITIVE_INFINITY;
    return mediaMatches || estimatedBodyWidth <= 900;
  });
  const [isInspectorOverlay, setIsInspectorOverlay] = useState<boolean>(() => (
    surfaceMode !== 'drawer'
    && typeof window !== 'undefined'
    && typeof window.matchMedia === 'function'
    && window.matchMedia('(max-width: 959px)').matches
  ));

  // Store 1: 会话 / 消息 / 唯一输入文本 / 草稿 / 双表面同步 / 无痕干净退出
  const sessionStore = useAIChatSessionStore({
    ownerId: surfaceOwnerIdRef.current,
    settingsLoaded: chrome.settings !== null,
    surfaceMode,
    isSurfaceActive,
    entryContext,
    providerPreset: providerPresetId,
    normalizedModel,
    streamingEnabled,
    defaultReplyLength,
    dayStartHour,
    logicalToday,
    defaultInspectorOpen: false,
    bridgeCallbacksRef: storeBridgeRef,
    narrowOverlayRef,
    sidebarOverlayRef,
    onWriteFeedback: handleWriteFeedback,
  });

  const {
    closeSidebarTransient: storeCloseSidebarTransient,
    closeInspector: storeCloseInspector,
    openInspector: storeOpenInspector,
    setSidebarWideOpen: storeSetSidebarWideOpen,
  } = sessionStore;

  const isSidebarNarrow = !isDrawerSurface && isSidebarOverlay;
  const isInspectorNarrow = !isDrawerSurface && isInspectorOverlay;

  const sidebarRail = useResponsiveRailState({
    isNarrow: isSidebarNarrow,
    wideOpen: sessionStore.sidebarOpen,
    onWideOpenChange: storeSetSidebarWideOpen,
  });
  const {
    open: sidebarRailOpen,
    narrowOpen: sidebarRailNarrowOpen,
    setOpen: setSidebarRailOpen,
    closeNarrow: closeSidebarNarrow,
  } = sidebarRail;
  const effectiveSidebarOpen = !isDrawerSurface && sidebarRailOpen;

  useLayoutEffect(() => {
    sidebarOverlayRef.current = isSidebarNarrow;
  }, [isSidebarNarrow]);

  const prevInspectorOverlayRef = useRef<boolean | null>(null);
  const restoreInspectorOnWideRef = useRef(false);
  const prevChatSessionIdRef = useRef(sessionStore.chatSession.id);

  useLayoutEffect(() => {
    if (prevChatSessionIdRef.current !== sessionStore.chatSession.id) {
      prevChatSessionIdRef.current = sessionStore.chatSession.id;
      restoreInspectorOnWideRef.current = false;
    }
  }, [sessionStore.chatSession.id]);

  useLayoutEffect(() => {
    if (isDrawerSurface) {
      prevInspectorOverlayRef.current = false;
      restoreInspectorOnWideRef.current = false;
      return;
    }
    const prev = prevInspectorOverlayRef.current;
    prevInspectorOverlayRef.current = isInspectorNarrow;

    if (isInspectorNarrow && prev !== true) {
      if (sessionStore.inspectorOpen) {
        restoreInspectorOnWideRef.current = prev === false;
        storeCloseInspector();
      }
    } else if (!isInspectorNarrow && prev === true) {
      if (restoreInspectorOnWideRef.current && !sessionStore.inspectorOpen) {
        restoreInspectorOnWideRef.current = false;
        if (sessionStore.inspectorSelection) {
          storeOpenInspector(sessionStore.inspectorSelection);
        }
      } else {
        restoreInspectorOnWideRef.current = false;
      }
    }
  }, [
    isDrawerSurface,
    isInspectorNarrow,
    sessionStore.inspectorOpen,
    sessionStore.inspectorSelection,
    storeCloseInspector,
    storeOpenInspector,
  ]);

  useLayoutEffect(() => {
    if (isSidebarNarrow && sessionStore.inspectorOpen && sidebarRailNarrowOpen) {
      closeSidebarNarrow();
    }
  }, [closeSidebarNarrow, isSidebarNarrow, sessionStore.inspectorOpen, sidebarRailNarrowOpen]);

  const handleNarrowOverlayChange = useCallback((active: boolean) => {
    narrowOverlayRef.current = active;
    setIsInspectorOverlay(active);
  }, []);

  const handleSidebarOverlayChange = useCallback((active: boolean) => {
    sidebarOverlayRef.current = active;
    setIsSidebarOverlay(active);
  }, []);

  const handleCloseInspector = useCallback(() => {
    restoreInspectorOnWideRef.current = false;
    storeCloseInspector();
  }, [storeCloseInspector]);

  const handleToggleSidebar = useCallback(() => {
    const nextOpen = !sidebarRailOpen;
    if (nextOpen && narrowOverlayRef.current) {
      restoreInspectorOnWideRef.current = false;
      storeCloseInspector();
    }
    setSidebarRailOpen(nextOpen);
  }, [setSidebarRailOpen, sidebarRailOpen, storeCloseInspector]);

  const handleCloseSidebar = useCallback(() => {
    setSidebarRailOpen(false);
  }, [setSidebarRailOpen]);

  const handleOpenSidebar = useCallback(() => {
    if (narrowOverlayRef.current) {
      restoreInspectorOnWideRef.current = false;
      storeCloseInspector();
    }
    setSidebarRailOpen(true);
  }, [setSidebarRailOpen, storeCloseInspector]);

  const handleTransientCloseSidebar = useCallback(() => {
    if (sidebarOverlayRef.current) {
      closeSidebarNarrow();
      return;
    }
    storeCloseSidebarTransient();
  }, [closeSidebarNarrow, storeCloseSidebarTransient]);

  const findExecutionById = useCallback((executionId: string) => {
    const snap = sessionStore.getSnapshot();
    return (
      snap.state.executions.find((item) => item.id === executionId)
      ?? snap.state.persistedExecutions.find((item) => item.id === executionId)
    );
  }, [sessionStore]);

  const isExecutionPersisted = useCallback((executionId: string) => {
    const snap = sessionStore.getSnapshot();
    if (snap.state.persistedExecutions.some((item) => item.id === executionId)) {
      return true;
    }
    // A-FE-09: readAllExecutions 瞬时失败时不得误判未落盘，回退检查非无痕当前会话执行记录。
    if (
      !snap.state.allExecutionsLoaded
      && !snap.state.incognito
      && !isIncognitoChatSessionId(snap.chatSession.id)
    ) {
      return snap.state.executions.some(
        (item) => item.id === executionId && !isIncognitoChatSessionId(item.sessionId ?? ''),
      );
    }
    return false;
  }, [sessionStore]);

  const upsertSessionExecution = sessionStore.upsertExecution;
  const handleExecutionUndone = useCallback(
    (execution: AIActionExecution, persisted: boolean) => {
      upsertSessionExecution(execution, persisted);
      turnRunnerRef.current?.syncUndoneExecutionInPersistRetry(execution);
    },
    [upsertSessionExecution],
  );

  const isTurnBusyForApproval = useCallback(
    () => turnRunnerRef.current?.isBusy() ?? false,
    [],
  );
  const handlePersistUndoneExecutionFailed = useCallback(
    (execution: AIActionExecution) => {
      turnRunnerRef.current?.enqueueUndoneExecutionRetry(execution);
    },
    [],
  );

  // Store 2: 待审批共享草稿 / OCC 冲突真刷新 / 多写撤销栈 / 强制撤销冲突弹窗
  const approvalStore = useAgentApprovalAndUndo({
    ownerId: surfaceOwnerIdRef.current,
    activeSessionId: sessionStore.chatSession.id,
    incognito: sessionStore.incognito,
    isSurfaceActive,
    sessionExecutions: sessionStore.executions,
    findExecutionById,
    isExecutionPersisted,
    isTurnBusy: isTurnBusyForApproval,
    onExecutionUndone: handleExecutionUndone,
    onPersistUndoneExecutionFailed: handlePersistUndoneExecutionFailed,
    onWriteFeedback: handleWriteFeedback,
    onMemoryChanged: memoryCenter.refreshMemory,
    onSurfaceSync: sessionStore.emitSurfaceSync,
  });

  // Store 3: 统一 run + resume + cancel 流式执行与单一 chatBusy 互斥锁
  const turnRunner = useAgentTurnRunner({
    ownerId: surfaceOwnerIdRef.current,
    sessionStore,
    approvalStore,
    settings: chrome.settings,
    secretStatus: activeSecretStatus,
    providerPresetId,
    normalizedBaseUrl,
    streamingEnabled,
    defaultInspectorOpen: false,
    onWriteFeedback: handleWriteFeedback,
    onMemoryChanged: memoryCenter.refreshMemory,
  });

  const handleUndoExecutionFromApproval = approvalStore.handleUndoExecution;
  const prevIsSurfaceActiveForFlushRef = useRef(isSurfaceActive);
  const flushOnDeactivateRef = useRef({
    incognito: sessionStore.incognito,
    composerText: sessionStore.composerText,
    flushComposerDraft: sessionStore.flushComposerDraft,
  });
  flushOnDeactivateRef.current = {
    incognito: sessionStore.incognito,
    composerText: sessionStore.composerText,
    flushComposerDraft: sessionStore.flushComposerDraft,
  };
  useEffect(() => {
    const wasActive = prevIsSurfaceActiveForFlushRef.current;
    prevIsSurfaceActiveForFlushRef.current = isSurfaceActive;
    if (wasActive && !isSurfaceActive && !flushOnDeactivateRef.current.incognito) {
      const flushed = composerHandleRef.current?.flushDraft();
      if (
        typeof flushed === 'string'
        && flushed !== flushOnDeactivateRef.current.composerText
      ) {
        flushOnDeactivateRef.current.flushComposerDraft(flushed);
      }
    }
  }, [isSurfaceActive]);
  const handleUndoExecutionForInspector = useCallback(
    async (executionId: string): Promise<void> => {
      await handleUndoExecutionFromApproval(executionId);
    },
    [handleUndoExecutionFromApproval],
  );

  const externalWriteLeaseActive = Boolean(approvalStore.externalWriteLeaseActive);
  const readOnlyLeaseMessage =
    approvalStore.readOnlyLeaseMessage || '外部工具正在修改你的记录，当前可聊天不可写入';
  const awaitingApprovalRuns = useMemo(
    () => approvalStore.pendingRuns.filter((run) => run.status === 'awaiting_approval'),
    [approvalStore.pendingRuns],
  );
  const workbenchPendingCount = awaitingApprovalRuns.length;

  const turnBusyOrExternal =
    turnRunner.chatBusy || turnRunner.clarificationBusy || turnRunner.externalSessionBusy;
  const localSurfaceBusy =
    turnRunner.chatBusy || turnRunner.clarificationBusy || approvalStore.busyExecutionIds.size > 0;
  const surfaceBusy = turnBusyOrExternal || approvalStore.busyExecutionIds.size > 0;
  const writeActionsDisabled = surfaceBusy || externalWriteLeaseActive;

  const {
    historyInspectorContent,
    inspectorCitations,
    evidenceInspectorContent,
    resetEvidenceSearch,
    handleToggleWorkbench,
  } = useAIAssistantInspectorContent({
    busyExecutionIds: approvalStore.busyExecutionIds,
    chatBusy: turnBusyOrExternal || externalWriteLeaseActive,
    incognito: sessionStore.incognito,
    persistedChatExecutions: sessionStore.persistedExecutions,
    chatMessages: sessionStore.messages,
    chatExecutions: sessionStore.executions,
    pendingAgentRunCount: workbenchPendingCount,
    chatInspectorOpen: sessionStore.inspectorOpen,
    chatInspectorSelection: sessionStore.inspectorSelection,
    chatCloseInspector: handleCloseInspector,
    handleInspectorTabSelect: sessionStore.selectInspectorTab,
    onBeforeOpenInspector: handleTransientCloseSidebar,
    onUndoExecution: handleUndoExecutionForInspector,
  });

  useLayoutEffect(() => {
    turnRunnerRef.current = turnRunner;
    storeBridgeRef.current = {
      isTurnBusy: turnRunner.isBusy,
      setPendingRuns: approvalStore.setPendingRuns,
      resetTransientState: () => {
        turnRunner.invalidateCancelResumeRefresh();
        approvalStore.resetTransientState();
        resetEvidenceSearch();
        dispatchChrome({ type: 'SET_ERROR_FEEDBACK', text: null });
      },
      cleanupIncognitoPendingRuns: approvalStore.cleanupIncognitoPendingRuns,
      clearPersistRetryForSession: turnRunner.clearPersistRetryForSession,
    };
  });

  const pendingDeleteSessionId = chrome.pendingDeleteSession?.id ?? '';
  const getPendingDeleteBusySnapshot = useCallback(
    () => (pendingDeleteSessionId ? isSessionBusyAny(pendingDeleteSessionId) : false),
    [pendingDeleteSessionId],
  );
  const pendingDeleteSessionBusy = useSyncExternalStore(
    subscribeSessionBusy,
    getPendingDeleteBusySnapshot,
    () => false,
  );

  const rawHandleToggleIncognito = sessionStore.handleToggleIncognito;
  const handleToggleIncognitoWithFlush = useCallback(() => {
    const flushed = composerHandleRef.current?.flushDraft();
    rawHandleToggleIncognito(
      flushed !== undefined ? { outgoingDraftText: flushed } : undefined,
    );
  }, [rawHandleToggleIncognito]);

  const chatModelOptionsState = useAIChatModelOptions({
    providerPreset: providerPresetId,
    baseUrl: normalizedBaseUrl,
    secretVersion: activeSecretStatus?.secretVersion,
    enabled: Boolean(activeSecretStatus?.hasKey && normalizedBaseUrl),
  });
  const chatModelOptions = useMemo(
    () => mergeAIModelOptions(chatModelOptionsState.models, sessionStore.activeChatModel),
    [chatModelOptionsState.models, sessionStore.activeChatModel],
  );

  const turnRunnerIsBusy = turnRunner.isBusy;
  const turnRunnerSendMessage = turnRunner.sendMessage;
  const externalSessionBusy = turnRunner.externalSessionBusy;

  const canWriteLocalNoteDirectly =
    typeof window !== 'undefined' && typeof window.notesAPI?.writeFile === 'function';

  const writeNoteDirectlyLocal = useCallback((payload: { messageId: string; content: string }) => {
    const trimmed = payload.content.trim();
    if (!trimmed) {
      return;
    }
    if (typeof window !== 'undefined' && typeof window.notesAPI?.writeFile === 'function') {
      if (savingNoteMessageIdsRef.current.has(payload.messageId)) {
        return;
      }
      savingNoteMessageIdsRef.current.add(payload.messageId);
      dispatchChrome({ type: 'SET_SAVING_NOTE', messageId: payload.messageId, saving: true });
      const filePath = `ai-note-${Date.now()}.md`;
      void (async () => {
        let createdFile = false;
        try {
          if (typeof window.notesAPI?.create === 'function') {
            const createRes = await window.notesAPI.create(filePath, 'file');
            if (!createRes?.success) {
              throw new Error(createRes?.error || '创建本地笔记文件失败');
            }
            createdFile = true;
          }
          const writeRes = await window.notesAPI.writeFile(filePath, `# AI 助手整理笔记\n\n${trimmed}\n`);
          if (!writeRes?.success) {
            throw new Error(writeRes?.error || '写入本地笔记失败');
          }
          handleWriteFeedback(null);
          showGlobalToast({ type: 'success', content: '已保存到本地笔记', duration: 1.5 });
        } catch (error: unknown) {
          if (createdFile) {
            await Promise.resolve(window.notesAPI.delete?.(filePath)).catch(() => undefined);
          }
          handleWriteFeedback({
            type: 'error',
            text: toUserFriendlyErrorMessage(error, '存入笔记失败'),
          });
        } finally {
          savingNoteMessageIdsRef.current.delete(payload.messageId);
          dispatchChrome({ type: 'SET_SAVING_NOTE', messageId: payload.messageId, saving: false });
        }
      })();
      return;
    }
    handleWriteFeedback({ type: 'error', text: '当前运行环境暂不支持直接写入本地笔记' });
  }, [handleWriteFeedback]);

  const sendSaveToNoteViaAI = useCallback((payload: { messageId: string; content: string }) => {
    const trimmed = payload.content.trim();
    if (!trimmed || turnRunnerIsBusy() || externalSessionBusy) {
      return;
    }
    const wasTruncated = trimmed.length > SAVE_TO_NOTE_MAX_CHARS;
    const snippet = wasTruncated
      ? truncateUtf16Safe(trimmed, SAVE_TO_NOTE_MAX_CHARS, '\n...')
      : trimmed;
    if (wasTruncated) {
      showGlobalToast({
        type: 'warning',
        content: '内容超过 20,000 字，仅截取前 20,000 字用于整理存入笔记',
        duration: 3.5,
      });
    }
    void turnRunnerSendMessage(
      `请将以下内容整理并存成一篇本地笔记，直接发起保存确认卡片：\n\n${snippet}`,
      { fromComposer: false, preserveComposerDraft: true, ignoreActiveQuickMode: true },
    );
  }, [externalSessionBusy, turnRunnerIsBusy, turnRunnerSendMessage]);

  const handleSaveToNote = useCallback((payload: { messageId: string; content: string }) => {
    const trimmed = payload.content.trim();
    if (!trimmed) {
      return;
    }
    if (isAgentRuntimeAvailable()) {
      setPendingSaveToNote({ messageId: payload.messageId, content: trimmed });
      return;
    }
    writeNoteDirectlyLocal(payload);
  }, [writeNoteDirectlyLocal]);

  const handleRequestExpandDock = useCallback(() => {
    dispatchChrome({ type: 'COLLAPSE_POPOVERS' });
  }, []);

  const handleComposerPopoverOpenChange = useCallback((open: boolean) => {
    dispatchChrome({ type: 'SET_COMPOSER_POPOVER_OPEN', open });
  }, []);

  const handleToggleMemoryModal = useCallback(() => {
    const nextOpen = !chrome.memoryModalOpen;
    dispatchChrome({ type: 'SET_MEMORY_MODAL_OPEN', open: nextOpen });
    if (nextOpen && memoryCenter.available) {
      void memoryCenter.refreshMemory();
    }
  }, [chrome.memoryModalOpen, memoryCenter]);

  const memoryCenterAvailable = memoryCenter.available;
  const refreshMemoryCenter = memoryCenter.refreshMemory;
  const canNavigateToExecutionTarget = useCallback((target: CompletedActionTarget): boolean => {
    if (target.kind === 'memory') {
      return true;
    }
    if (target.kind === 'page') {
      return Boolean(onNavigateToPage);
    }
    if (target.kind === 'settings') {
      return Boolean(onOpenSettings);
    }
    return false;
  }, [onNavigateToPage, onOpenSettings]);

  const handleNavigateToExecutionTarget = useCallback((target: CompletedActionTarget) => {
    if (!canNavigateToExecutionTarget(target)) {
      return;
    }
    if (target.kind === 'page') {
      if (turnRunnerIsBusy()) {
        return;
      }
      onNavigateToPage?.(target.pageKey);
      return;
    }
    if (target.kind === 'memory') {
      dispatchChrome({ type: 'SET_MEMORY_MODAL_OPEN', open: true });
      if (memoryCenterAvailable) {
        void refreshMemoryCenter();
      }
      return;
    }
    if (target.kind === 'settings') {
      onOpenSettings?.();
    }
  }, [
    canNavigateToExecutionTarget,
    memoryCenterAvailable,
    onNavigateToPage,
    onOpenSettings,
    refreshMemoryCenter,
    turnRunnerIsBusy,
  ]);

  const handleNewConversation = sessionStore.handleNewConversation;
  useEffect(() => {
    if (!isSurfaceActive || isDrawerSurface) {
      return undefined;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented
        || event.repeat
        || event.isComposing
        || isImeComposingEvent(event)
        || chrome.memoryModalOpen
        || Boolean(chrome.pendingDeleteSession)
        || Boolean(approvalStore.pendingUndoConflict)
        || hasVisibleAntdOverlay()
        || hasBlockingExternalDialog()
      ) {
        return;
      }
      if (!(event.ctrlKey || event.metaKey) || event.altKey) {
        return;
      }
      const key = event.key.toLowerCase();
      const isNewConversationShortcut = event.shiftKey && key === 'n';
      const isSearchShortcut = !event.shiftKey && key === 'k';
      if (!isNewConversationShortcut && !isSearchShortcut) {
        return;
      }
      if (document.querySelector('.aiwb-sidebar__rename-input')) {
        return;
      }
      const activeEl = (
        event.target instanceof HTMLElement
        && event.target !== document.body
        && event.target !== document.documentElement
          ? event.target
          : document.activeElement instanceof HTMLElement
            ? document.activeElement
            : null
      );
      if (activeEl?.closest('.aiwb-sidebar__rename-input')) {
        return;
      }
      const editableEl = activeEl?.closest(
        'input, textarea, select, [contenteditable=""], [contenteditable="true"], [contenteditable="plaintext-only"]',
      ) as HTMLElement | null;
      const isMainComposerInput = Boolean(
        editableEl
        && editableEl.tagName === 'TEXTAREA'
        && editableEl.getAttribute('aria-label') === 'AI 输入',
      );
      if (editableEl && !isMainComposerInput) {
        return;
      }
      if (isNewConversationShortcut) {
        event.preventDefault();
        dispatchChrome({ type: 'COLLAPSE_POPOVERS' });
        if (!turnRunnerIsBusy()) {
          const flushed = composerHandleRef.current?.flushDraft();
          handleNewConversation(
            flushed !== undefined ? { outgoingDraftText: flushed } : undefined,
          );
        }
        return;
      }
      event.preventDefault();
      dispatchChrome({ type: 'COLLAPSE_POPOVERS' });
      handleOpenSidebar();
      dispatchChrome({ type: 'FOCUS_SIDEBAR_SEARCH' });
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [
    approvalStore.pendingUndoConflict,
    chrome.memoryModalOpen,
    chrome.pendingDeleteSession,
    handleNewConversation,
    handleOpenSidebar,
    isDrawerSurface,
    isSurfaceActive,
    turnRunnerIsBusy,
  ]);

  const [welcomeTimeKey, setWelcomeTimeKey] = useState(() => getCircadianWelcomeKey(new Date(), dayStartHour));

  useEffect(() => {
    const syncWelcomeTimeKey = () => {
      const nextKey = getCircadianWelcomeKey(new Date(), dayStartHour);
      setWelcomeTimeKey((current) => (current === nextKey ? current : nextKey));
    };
    syncWelcomeTimeKey();
    if (!isSurfaceActive) {
      return undefined;
    }
    const timerId = window.setInterval(syncWelcomeTimeKey, 60_000);
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        syncWelcomeTimeKey();
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      window.clearInterval(timerId);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [dayStartHour, isSurfaceActive, logicalToday]);

  const welcomeConfig = useMemo(() => {
    void logicalToday;
    void welcomeTimeKey;
    return getTimeAwareWelcomeConfig(new Date(), dayStartHour);
  }, [dayStartHour, logicalToday, welcomeTimeKey]);

  const latestUserMessageId = useMemo(() => {
    for (let index = sessionStore.messages.length - 1; index >= 0; index -= 1) {
      if (sessionStore.messages[index].role === 'user') {
        return sessionStore.messages[index].id;
      }
    }
    return null;
  }, [sessionStore.messages]);

  const activeSessionTitle = useMemo(() => {
    if (isDrawerSurface || sessionStore.messages.length === 0) {
      return '';
    }
    const rawTitle = sessionStore.activeSession?.title?.trim() ?? '';
    return rawTitle && rawTitle !== '新对话' ? rawTitle : '';
  }, [isDrawerSurface, sessionStore.activeSession?.title, sessionStore.messages.length]);

  const sourceLabel = sessionStore.activeEntryContext?.sourceLabel;
  const memoryCount = memoryCenter.memorySnapshot?.memories.length ?? 0;
  const memoryPendingCount = memoryCenter.pendingProposalCount;
  const memoryBadgeCount = memoryPendingCount > 0 ? memoryPendingCount : memoryCount;

  const contextReads = useMemo(
    () => extractSessionContextReads(sessionStore.messages),
    [sessionStore.messages],
  );

  const activeSessionKey = sessionStore.chatSession.id;
  const webSearchMutationSeqBySessionRef = useRef<Map<string, number>>(new Map());
  const latestChatToolStateRef = useRef(sessionStore.chatToolState);
  const latestSessionIdRef = useRef(activeSessionKey);
  latestChatToolStateRef.current = sessionStore.chatToolState;
  latestSessionIdRef.current = activeSessionKey;
  useEffect(() => {
    setAttachedRefs([]);
    setPendingNewMessageConfirm(null);
    setFocusedApprovalField(null);
  }, [activeSessionKey]);

  useEffect(() => {
    if (workbenchPendingCount === 0) {
      setPendingNewMessageConfirm(null);
    }
  }, [workbenchPendingCount]);

  const handleComposerToolStateChange = useCallback((
    nextState: Parameters<typeof sessionStore.handleChatToolStateChange>[0],
    opts?: Parameters<typeof sessionStore.handleChatToolStateChange>[1],
  ) => {
    const targetId = opts?.targetSessionId?.trim() || sessionStore.chatSession.id;
    const isSameSession = targetId === sessionStore.chatSession.id;
    const webSearchChanged = !isSameSession
      || nextState.webSearch !== latestChatToolStateRef.current.webSearch;
    if (webSearchChanged && (!opts?.patchFieldOnly || opts.patchFieldOnly === 'webSearch')) {
      webSearchMutationSeqBySessionRef.current.set(
        targetId,
        (webSearchMutationSeqBySessionRef.current.get(targetId) ?? 0) + 1,
      );
      if (isSameSession) {
        latestChatToolStateRef.current = {
          ...latestChatToolStateRef.current,
          webSearch: nextState.webSearch,
        };
      }
    }
    sessionStore.handleChatToolStateChange(nextState, opts);
  }, [sessionStore]);

  const handleUpdatePermissions = useCallback((patch: AIPermissionPatch) => {
    const previousSettings = chrome.settings;
    const previousAiValues: Partial<AppSettings['ai']> = {};
    for (const rawKey of Object.keys(patch)) {
      const key = rawKey as keyof AIPermissionPatch;
      (previousAiValues as Record<string, unknown>)[key] = previousSettings?.ai?.[key];
    }
    const previousToolState = sessionStore.chatToolState;
    const originSessionId = sessionStore.chatSession.id;
    const hasWebSearchPatch = 'enableWebSearch' in patch && patch.enableWebSearch !== undefined;
    const nextWebSearchValue = Boolean(patch.enableWebSearch);
    let webSearchPatchSeq: number | null = null;
    if (previousSettings) {
      dispatchChrome({
        type: 'SET_SETTINGS_AND_SECRET',
        settings: {
          ...previousSettings,
          ai: {
            ...previousSettings.ai,
            ...patch,
          },
        },
      });
    }
    if (hasWebSearchPatch) {
      webSearchPatchSeq = (webSearchMutationSeqBySessionRef.current.get(originSessionId) ?? 0) + 1;
      webSearchMutationSeqBySessionRef.current.set(originSessionId, webSearchPatchSeq);
      latestChatToolStateRef.current = {
        ...previousToolState,
        webSearch: nextWebSearchValue,
      };
      sessionStore.handleChatToolStateChange({
        ...previousToolState,
        webSearch: nextWebSearchValue,
      });
    }
    void applyPermissionPatchWithRollback(() => saveSettings({ ai: patch }), {
      hasWebSearchPatch,
      onRollbackSettings: () => {
        dispatchChrome({
          type: 'ROLLBACK_AI_SETTINGS_PATCH',
          appliedPatch: patch,
          previousAiValues,
        });
      },
      onRollbackToolState: () => {
        if (
          webSearchPatchSeq !== null
          && (webSearchMutationSeqBySessionRef.current.get(originSessionId) ?? 0) !== webSearchPatchSeq
        ) {
          return;
        }
        if (
          latestSessionIdRef.current === originSessionId
          && latestChatToolStateRef.current.webSearch !== nextWebSearchValue
        ) {
          return;
        }
        sessionStore.handleChatToolStateChange(previousToolState, {
          targetSessionId: originSessionId,
          patchFieldOnly: 'webSearch',
        });
      },
      onError: (error: unknown) => {
        handleWriteFeedback({
          type: 'error',
          text: toUserFriendlyErrorMessage(error, '保存权限设置失败，请稍后重试'),
        });
      },
    });
  }, [chrome.settings, handleWriteFeedback, sessionStore]);

  const handleOpenPermissionMenu = useCallback(() => {
    setOpenPermissionsSignal((current) => current + 1);
  }, []);

  const handlePrefillReadOnlyPrompt = useCallback((promptText: string) => {
    sessionStore.handleEditUserMessage(promptText);
  }, [sessionStore]);

  const handleEditUserMessageWithRefs = useCallback((
    text: string,
    quickMode?: import('../../types/ai').AIChatMessageQuickMode,
    refs?: readonly AIAttachedLocalRef[],
  ) => {
    const accepted = sessionStore.handleEditUserMessage(text, quickMode);
    if (accepted) {
      setAttachedRefs(refs && refs.length > 0 ? [...refs] : []);
    }
  }, [sessionStore]);

  const dispatchComposerSend = useCallback((
    rawText: string,
    refsToSend: AIAttachedLocalRef[] | undefined,
    supersedePendingApprovals?: boolean,
  ): boolean => {
    const refsBlocked = Boolean(refsToSend) && isAttachedRefsBlockedByPermissions(chrome.settings?.ai);
    if (refsToSend && refsBlocked) {
      // LM-028 (Q2=2): 权限关闭或设为仅本地时，照常发送文字并自动剥离已挂载引用 + 弹条提示。
      if (!rawText.trim()) {
        showGlobalToast({
          type: 'info',
          content: ATTACHED_REFS_ONLY_BLOCKED_NOTICE,
          duration: 3,
        });
        return false;
      }
      const accepted = turnRunner.handleSendComposerMessage(
        rawText,
        supersedePendingApprovals ? { supersedePendingApprovals: true } : undefined,
      );
      if (accepted) {
        setAttachedRefs([]);
        showGlobalToast({
          type: 'info',
          content: ATTACHED_REFS_STRIPPED_NOTICE,
          duration: 3,
        });
      }
      return accepted;
    }
    const accepted = turnRunner.handleSendComposerMessage(
      rawText,
      refsToSend || supersedePendingApprovals
        ? {
            ...(refsToSend
              ? {
                  attachedRefs: refsToSend,
                  onRestoreAttachments: () => {
                    setAttachedRefs((current) => (current.length === 0 ? refsToSend : current));
                  },
                }
              : {}),
            ...(supersedePendingApprovals ? { supersedePendingApprovals: true } : {}),
          }
        : undefined,
    );
    if (accepted && refsToSend) {
      setAttachedRefs([]);
    }
    return accepted;
  }, [chrome.settings?.ai, turnRunner]);

  const handleSendFromComposer = useCallback((rawText: string): boolean => {
    const refsToSend = attachedRefs.length > 0 ? [...attachedRefs] : undefined;
    if (workbenchPendingCount > 0 && rawText.trim().length > 0) {
      sessionStore.setComposerText(rawText);
      setPendingNewMessageConfirm({ rawText, attachedRefs: refsToSend });
      return false;
    }
    setPendingNewMessageConfirm(null);
    return dispatchComposerSend(rawText, refsToSend);
  }, [attachedRefs, dispatchComposerSend, sessionStore, workbenchPendingCount]);

  const handleFocusPendingApprovals = useCallback(() => {
    setPendingNewMessageConfirm(null);
    handleTransientCloseSidebar();
    sessionStore.selectInspectorTab('actions');
  }, [handleTransientCloseSidebar, sessionStore]);

  const handleOpenApprovalInInspector = useCallback((focus?: AgentPendingApprovalFocusTarget) => {
    setFocusedApprovalField(focus ?? null);
    handleTransientCloseSidebar();
    sessionStore.selectInspectorTab('actions');
  }, [handleTransientCloseSidebar, sessionStore]);

  const handleSupersedeAndSendPendingMessage = useCallback(() => {
    const pending = pendingNewMessageConfirm;
    if (!pending) {
      return;
    }
    setPendingNewMessageConfirm(null);
    const accepted = dispatchComposerSend(pending.rawText, pending.attachedRefs, true);
    if (accepted) {
      sessionStore.setComposerText('');
    }
  }, [dispatchComposerSend, pendingNewMessageConfirm, sessionStore]);

  const pendingApprovalWarningNode = pendingNewMessageConfirm && workbenchPendingCount > 0 ? (
    <div
      className="aiwb-pending-approval-bar"
      role="status"
      data-testid="ai-pending-approval-confirm-bar"
    >
      <span className="aiwb-pending-approval-bar__text">
        {`上方还有 ${workbenchPendingCount} 条待确认修改，发送新问题前请先决定：`}
      </span>
      <div className="aiwb-pending-approval-bar__actions">
        <DSButton
          intent="solid"
          mode="secondary"
          size="sm"
          data-testid="ai-pending-approval-focus-btn"
          onClick={handleFocusPendingApprovals}
        >
          先处理上方待确认
        </DSButton>
        <DSButton
          intent="themed"
          mode="primary"
          size="sm"
          disabled={surfaceBusy}
          data-testid="ai-pending-approval-supersede-btn"
          onClick={handleSupersedeAndSendPendingMessage}
        >
          放弃旧待确认并发送新问题
        </DSButton>
      </div>
    </div>
  ) : null;

  const effectiveBusyAgentRunIds = useMemo(() => {
    if (!externalWriteLeaseActive || awaitingApprovalRuns.length === 0) {
      return approvalStore.busyRunIds;
    }
    const next = new Set(approvalStore.busyRunIds);
    for (const run of awaitingApprovalRuns) {
      next.add(run.runId);
    }
    return next;
  }, [approvalStore.busyRunIds, awaitingApprovalRuns, externalWriteLeaseActive]);

  // AI-UX-006 / AIFE-4: 仅真实版本冲突（或已进入刷新重试态的冲突卡）传给卡片禁用「确认执行」并突出「刷新最新数据」；
  // 配置缺失等可修复预检错误保留顶部 alert 提示，允许用户修复设置后直接重试确认。
  useEffect(() => {
    setRefreshRetainedRunIds((current) => {
      if (current.size === 0) {
        return current;
      }
      let changed = false;
      const next = new Set<string>();
      for (const runId of current) {
        if (runId in approvalStore.conflictByRunId) {
          next.add(runId);
        } else {
          changed = true;
        }
      }
      return changed ? next : current;
    });
  }, [approvalStore.conflictByRunId]);

  const handleGuardedRefreshAgentConflict = useCallback((runId: string) => {
    setRefreshRetainedRunIds((current) => {
      if (current.has(runId)) {
        return current;
      }
      const next = new Set(current);
      next.add(runId);
      return next;
    });
    approvalStore.handleRefreshAgentConflict(runId);
  }, [approvalStore]);

  const versionConflictByRunId = useMemo(() => {
    const result: Record<string, string> = {};
    for (const [runId, message] of Object.entries(approvalStore.conflictByRunId)) {
      if (approvalStore.versionConflictRunIds.has(runId) || refreshRetainedRunIds.has(runId)) {
        result[runId] = message;
      }
    }
    return result;
  }, [approvalStore.conflictByRunId, approvalStore.versionConflictRunIds, refreshRetainedRunIds]);

  const handleGuardedApproveAgentRun = useCallback((input: Parameters<typeof turnRunner.handleApproveAgentRun>[0]) => {
    if (externalWriteLeaseActive) {
      showGlobalToast({ type: 'warning', content: readOnlyLeaseMessage, duration: 2.5 });
      return;
    }
    turnRunner.handleApproveAgentRun(input);
  }, [externalWriteLeaseActive, readOnlyLeaseMessage, turnRunner]);

  const handleGuardedUndoExecution = useCallback(async (executionId: string) => {
    if (externalWriteLeaseActive) {
      showGlobalToast({ type: 'warning', content: readOnlyLeaseMessage, duration: 2.5 });
      return { ok: false, error: readOnlyLeaseMessage };
    }
    return approvalStore.handleUndoExecution(executionId);
  }, [approvalStore, externalWriteLeaseActive, readOnlyLeaseMessage]);

  const handleGuardedUndoMultipleExecutions = useCallback(async (executionIds: string[]) => {
    if (externalWriteLeaseActive) {
      showGlobalToast({ type: 'warning', content: readOnlyLeaseMessage, duration: 2.5 });
      return;
    }
    await approvalStore.handleUndoMultipleExecutions(executionIds);
  }, [approvalStore, externalWriteLeaseActive, readOnlyLeaseMessage]);

  const scheduleDeleteUndoDismiss = useCallback(() => {
    if (deleteUndoTimerRef.current !== null) {
      window.clearTimeout(deleteUndoTimerRef.current);
    }
    deleteUndoTimerRef.current = window.setTimeout(() => {
      deleteUndoTimerRef.current = null;
      setDeletedSessionUndo(null);
    }, 8000);
  }, []);

  const handleDismissDeleteUndo = useCallback(() => {
    if (deleteUndoTimerRef.current !== null) {
      window.clearTimeout(deleteUndoTimerRef.current);
      deleteUndoTimerRef.current = null;
    }
    setDeletedSessionUndo(null);
  }, []);

  const handleUndoDeleteSession = useCallback(() => {
    const target = deletedSessionUndo;
    if (!target || restoringDeletedSession || surfaceBusy || sessionStore.incognito) {
      return;
    }
    if (deleteUndoTimerRef.current !== null) {
      window.clearTimeout(deleteUndoTimerRef.current);
      deleteUndoTimerRef.current = null;
    }
    setRestoringDeletedSession(true);
    void sessionStore.handleRestoreConversation(target)
      .then((restored) => {
        if (restored) {
          setDeletedSessionUndo(null);
          showGlobalToast({ type: 'success', content: '已恢复对话', duration: 1.5 });
        } else {
          handleWriteFeedback({
            type: 'error',
            text: '当前有操作正在进行，请稍后再点击撤销恢复',
          });
          scheduleDeleteUndoDismiss();
        }
      })
      .catch((error: unknown) => {
        handleWriteFeedback({
          type: 'error',
          text: toUserFriendlyErrorMessage(error, '恢复对话失败，请稍后重试'),
        });
        scheduleDeleteUndoDismiss();
      })
      .finally(() => {
        setRestoringDeletedSession(false);
      });
  }, [
    deletedSessionUndo,
    handleWriteFeedback,
    restoringDeletedSession,
    scheduleDeleteUndoDismiss,
    sessionStore,
    surfaceBusy,
  ]);

  const noticesContent = (externalWriteLeaseActive
    || chrome.statusError
    || sessionStore.hydrationError
    || chrome.errorFeedback
    || turnRunner.chatPersistWarning) ? (
      <>
        {externalWriteLeaseActive ? (
          <div
            className="aiwb-notice aiwb-notice--warning"
            role="status"
            data-testid="ai-external-write-lease-notice"
          >
            <span className="aiwb-notice__text">
              <span className="aiwb-notice__title">{readOnlyLeaseMessage}</span>
            </span>
          </div>
        ) : null}

        {chrome.statusError ? (
          <div className="aiwb-notice aiwb-notice--error" role="alert">
            <span className="aiwb-notice__text">
              <span className="aiwb-notice__title">无法读取 AI 状态</span>
              <span className="aiwb-notice__desc">{chrome.statusError}</span>
            </span>
          </div>
        ) : null}

        {sessionStore.hydrationError ? (
          <div
            className="aiwb-notice aiwb-notice--error"
            role="alert"
            data-testid="ai-chat-hydration-error"
          >
            <span className="aiwb-notice__text">
              <span className="aiwb-notice__title">加载本地对话失败</span>
              <span className="aiwb-notice__desc">{sessionStore.hydrationError}</span>
            </span>
            <button
              type="button"
              className="aiwb-btn aiwb-btn--undo"
              data-testid="ai-chat-hydration-retry"
              onClick={sessionStore.retryHydration}
            >
              重试加载
            </button>
          </div>
        ) : null}

        {chrome.errorFeedback ? (
          <div className="aiwb-notice aiwb-notice--error" role="alert">
            <span className="aiwb-notice__text">
              <span className="aiwb-notice__title">{chrome.errorFeedback}</span>
            </span>
          </div>
        ) : null}

        {turnRunner.chatPersistWarning ? (
          <div
            className="aiwb-notice aiwb-notice--error"
            role="alert"
            data-testid="ai-chat-persist-warning"
          >
            <span className="aiwb-notice__text">
              <span className="aiwb-notice__title">
                {turnRunner.persistRetryCount > 0
                  ? `对话记录保存失败（待重试 ${turnRunner.persistRetryCount} 条）`
                  : '对话记录保存失败'}
              </span>
              <span className="aiwb-notice__desc">
                {turnRunner.persistRetrySessionTitles.length > 0
                  ? `涉及对话：${turnRunner.persistRetrySessionTitles.slice(0, 3).join('、')}${turnRunner.persistRetrySessionTitles.length > 3 ? ' 等' : ''}。`
                  : ''}
                本轮内容已生成并展示，已自动完成操作的撤销记录已优先保存；其余记录可重试写入。
              </span>
            </span>
            <button
              type="button"
              className="aiwb-btn aiwb-btn--undo"
              data-testid="ai-chat-persist-retry"
              disabled={turnRunner.retryingPersist}
              onClick={() => {
                void turnRunner.retryChatPersist();
              }}
            >
              重试保存
            </button>
          </div>
        ) : null}
      </>
    ) : null;

  return (
    <div
      className="aiwb-root"
      data-sidebar-open={isDrawerSurface ? undefined : effectiveSidebarOpen}
      data-has-inline-close={isDrawerSurface && onCloseDrawer ? 'true' : undefined}
    >
      <ChatShell
        surfaceMode={surfaceMode}
        sidebarOpen={effectiveSidebarOpen}
        onCloseSidebar={handleCloseSidebar}
        onCloseInspector={handleCloseInspector}
        onTransientCloseSidebar={handleTransientCloseSidebar}
        onNarrowOverlayChange={handleNarrowOverlayChange}
        onSidebarOverlayChange={handleSidebarOverlayChange}
        composerPopoverOpen={chrome.composerPopoverOpen}
        inspectorOpen={sessionStore.inspectorOpen}
        isEmpty={sessionStore.messages.length === 0 && !sessionStore.incognitoPinStreamLayout}
        sessionKey={sessionStore.chatSession.id}
        latestUserMessageId={latestUserMessageId}
        sidebar={!isDrawerSurface ? (
          <ConversationSidebar
            open={effectiveSidebarOpen}
            sessions={sessionStore.sessions}
            activeSessionId={sessionStore.activeSession?.id ?? null}
            busy={localSurfaceBusy}
            searchFocusSignal={chrome.searchFocusSignal}
            dayStartHour={dayStartHour}
            onSelectSession={(session) => {
              const flushed = composerHandleRef.current?.flushDraft();
              void sessionStore.handleSelectConversation(
                session,
                flushed !== undefined ? { outgoingDraftText: flushed } : undefined,
              );
              if (isSidebarNarrow) {
                closeSidebarNarrow();
              }
            }}
            onNewConversation={() => {
              const flushed = composerHandleRef.current?.flushDraft();
              sessionStore.handleNewConversation(
                flushed !== undefined ? { outgoingDraftText: flushed } : undefined,
              );
              if (isSidebarNarrow) {
                closeSidebarNarrow();
              }
            }}
            onRenameSession={sessionStore.incognito ? undefined : (session, nextTitle) => {
              if (turnRunner.isAnySurfaceBusyForSession(session.id)) {
                return;
              }
              void sessionStore.handleRenameConversation(session.id, nextTitle).catch((error) => {
                handleWriteFeedback({
                  type: 'error',
                  text: toUserFriendlyErrorMessage(error, '重命名对话失败'),
                });
              });
            }}
            onTogglePinSession={sessionStore.incognito ? undefined : (session) => {
              if (turnRunner.isAnySurfaceBusyForSession(session.id)) {
                return;
              }
              void sessionStore.handleTogglePinConversation(session.id).catch((error) => {
                handleWriteFeedback({
                  type: 'error',
                  text: toUserFriendlyErrorMessage(error, '更新置顶状态失败'),
                });
              });
            }}
            onRequestDeleteSession={sessionStore.incognito ? undefined : (session) => {
              if (turnRunner.isAnySurfaceBusyForSession(session.id)) {
                return;
              }
              dispatchChrome({ type: 'SET_PENDING_DELETE_SESSION', session });
            }}
          />
        ) : null}
        notices={noticesContent}
        clarificationDock={sessionStore.pendingClarifications.length > 0 ? (
          <ClarificationDock
            key={sessionStore.chatSession.id}
            states={sessionStore.pendingClarifications}
            onAnswer={turnRunner.handleAnswerClarification}
            busy={surfaceBusy}
            compact={chrome.composerPopoverOpen}
            onRequestExpand={handleRequestExpandDock}
          />
        ) : undefined}
        scrollSignal={`${sessionStore.messages.length}:${turnRunner.chatBusy ? 'busy' : 'idle'}:${sessionStore.streamVersion}`}
        header={(
          <>
            <div className="aiwb-header__left">
              {!isDrawerSurface ? (
                <button
                  type="button"
                  className="aiwb-sidebar-toggle"
                  data-testid="ai-chat-sidebar-toggle"
                  aria-label={effectiveSidebarOpen ? '收起会话侧边栏' : '展开会话侧边栏'}
                  aria-expanded={effectiveSidebarOpen}
                  onClick={handleToggleSidebar}
                >
                  <PanelLeftIcon size={16} strokeWidth={2} active={effectiveSidebarOpen} />
                </button>
              ) : null}
              {!isDrawerSurface && sessionStore.activeEntryContext && onReturnToSource ? (
                <button
                  type="button"
                  className="aiwb-top-link"
                  data-testid="ai-topbar-return-source-btn"
                  aria-label="返回原页面"
                  title="返回原页面"
                  onClick={() => onReturnToSource(sessionStore.activeEntryContext)}
                >
                  <FigmaIcon name="arrow-left" size={14} />
                  <span>返回原页面</span>
                </button>
              ) : null}
              {isDrawerSurface && drawerSourceLabel ? (
                <span className="aiwb-header__source" title={drawerSourceLabel}>
                  {drawerSourceLabel}
                </span>
              ) : null}
              <ChatInfoBar
                incognito={sessionStore.incognito}
                compact={isDrawerSurface}
                contextReads={contextReads}
              />
            </div>
            {activeSessionTitle ? (
              <h1 className="aiwb-header__title" title={activeSessionTitle}>
                {activeSessionTitle}
              </h1>
            ) : null}
            <div className="aiwb-header__right">
              {isDrawerSurface && isCompactDrawer && onOpenFullWorkbench ? (
                <button
                  type="button"
                  className="aiwb-top-link aiwb-drawer-compact-btn"
                  data-testid="ai-drawer-compact-hint"
                  title="当前窗口较窄，可切换全幅工作台获得更大对话空间"
                  aria-label="前往 AI 工作台"
                  onClick={onOpenFullWorkbench}
                >
                  <FigmaIcon name="external-link" size={14} />
                  <span>工作台</span>
                </button>
              ) : null}
              <button
                type="button"
                className="aiwb-top-action"
                data-testid="ai-topbar-memory-btn"
                aria-expanded={chrome.memoryModalOpen}
                aria-label="记忆与画像"
                title="记忆与画像（跨对话生效的个人档案与长期记忆）"
                onClick={handleToggleMemoryModal}
              >
                <MemoryStackIcon size={16} strokeWidth={1.9} active={chrome.memoryModalOpen} />
                {memoryBadgeCount > 0 ? (
                  <span
                    className={
                      memoryPendingCount > 0
                        ? 'aiwb-top-action__badge aiwb-top-action__badge--accent'
                        : 'aiwb-top-action__badge'
                    }
                  >
                    {memoryBadgeCount}
                  </span>
                ) : null}
              </button>
              <button
                type="button"
                className="aiwb-top-action"
                data-testid="ai-topbar-inspector-toggle"
                aria-expanded={sessionStore.inspectorOpen}
                aria-label={sessionStore.inspectorOpen ? '收起工作台' : '展开工作台'}
                title={sessionStore.inspectorOpen ? '收起工作台' : '工作台（待确认、依据与历史）'}
                onClick={handleToggleWorkbench}
              >
                <WorkbenchIcon size={16} strokeWidth={1.9} active={sessionStore.inspectorOpen} />
                {workbenchPendingCount > 0 ? (
                  <span className="aiwb-top-action__badge aiwb-top-action__badge--accent">
                    {workbenchPendingCount}
                  </span>
                ) : null}
              </button>
              {isDrawerSurface && onCloseDrawer ? (
                <DSGhostButton
                  size="sm"
                  iconOnly
                  data-testid="ai-drawer-close-button"
                  aria-label="关闭 AI 助手"
                  title="关闭 AI 助手"
                  icon="close"
                  onClick={onCloseDrawer}
                />
              ) : null}
            </div>
          </>
        )}
        startupBackground={<StartupDotMatrixBackground />}
        startup={(
          <div className="aiwb-startup" data-testid="ai-chat-startup">
            <div
              className="aiwb-startup__emblem-slot"
              data-testid="ai-startup-emblem-slot"
              aria-hidden="true"
            />
            <p className="aiwb-startup__greeting">{welcomeConfig.greeting}</p>
            {sourceLabel ? (
              <p className="aiwb-startup__hint">
                {`已了解你在「${sourceLabel}」的内容，可以直接记录、提问或发起整理。`}
              </p>
            ) : null}
            {chatModelOptionsState.notConfigured ? (
              <div
                className="aiwb-startup__unconfigured-actions"
                data-testid="ai-startup-unconfigured-actions"
              >
                <DSButton
                  intent="themed"
                  mode="primary"
                  size="sm"
                  icon="settings"
                  onClick={() => (onOpenAISettings ? onOpenAISettings() : onOpenSettings?.())}
                >
                  配置内置 AI
                </DSButton>
                {onOpenExternalAgentHub ? (
                  <DSButton
                    intent="solid"
                    mode="outlined"
                    size="sm"
                    icon="external-link"
                    onClick={onOpenExternalAgentHub}
                  >
                    一键连接外部 AI（Claude / Codex 等）
                  </DSButton>
                ) : null}
              </div>
            ) : null}
          </div>
        )}
        startupSuggestions={(
          <div className="aiwb-startup__cards">
            {welcomeConfig.modes.map((mode) => {
              const isModeActive = sessionStore.activeQuickMode?.id === mode.id;
              return (
                <button
                  key={mode.id}
                  type="button"
                  className="aiwb-startup-card"
                  data-mode-id={mode.id}
                  data-active={isModeActive || undefined}
                  aria-label={mode.label}
                  aria-pressed={isModeActive}
                  onClick={() => sessionStore.handleSelectQuickMode(mode)}
                >
                  <span className="aiwb-startup-card__icon" aria-hidden="true">
                    <QuickModeIcon icon={mode.icon} size={18} strokeWidth={1.9} />
                  </span>
                  <span className="aiwb-startup-card__body">
                    <span className="aiwb-startup-card__title">{mode.label}</span>
                    <span className="aiwb-startup-card__desc">{mode.description}</span>
                  </span>
                </button>
              );
            })}
          </div>
        )}
        stream={(
          <SectionErrorBoundary
            resetKey={sessionStore.chatSession.id}
            title="消息列表暂时无法显示"
            description="这段对话显示时出了点问题，点击重新加载试一下。"
            retryLabel="重新加载"
            testId="ai-chat-stream-error-boundary"
          >
            <ChatMessageList
              messages={sessionStore.messages}
              executions={sessionStore.executions}
              reflectionLetters={sessionStore.reflectionLetters}
              runtimeMode={sessionStore.chatRuntimeSettings.mode}
              onInspect={sessionStore.openInspector}
              onUndoExecution={handleGuardedUndoExecution}
              onUndoMultipleExecutions={handleGuardedUndoMultipleExecutions}
              onNavigateToExecutionTarget={handleNavigateToExecutionTarget}
              canNavigateToExecutionTarget={canNavigateToExecutionTarget}
              onAnswerClarification={turnRunner.handleAnswerClarification}
              clarificationStatusByQuestionId={sessionStore.clarificationStatusByQuestionId}
              onRetry={turnRunner.handleRetryChatMessage}
              onEditUserMessage={handleEditUserMessageWithRefs}
              onSaveToNote={handleSaveToNote}
              onOpenPermissionMenu={handleOpenPermissionMenu}
              onPrefillReadOnlyPrompt={handlePrefillReadOnlyPrompt}
              pendingAgentRuns={approvalStore.pendingRuns}
              pendingApprovalDraftByRunId={approvalStore.pendingApprovalDraftsByRunId}
              onPendingApprovalSelectionChange={approvalStore.handlePendingApprovalSelectionChange}
              onPendingApprovalEditsChange={approvalStore.handlePendingApprovalEditsChange}
              busyAgentRunIds={effectiveBusyAgentRunIds}
              busyExecutionIds={approvalStore.busyExecutionIds}
              onApproveAgentRun={handleGuardedApproveAgentRun}
              onRejectAgentRun={approvalStore.handleRejectAgentRun}
              agentConflictByRunId={versionConflictByRunId}
              onRefreshAgentConflict={handleGuardedRefreshAgentConflict}
              crossMidnightRunIds={approvalStore.crossMidnightRunIds}
              logicalToday={logicalToday}
              dayStartHour={dayStartHour}
              onOpenApprovalInInspector={handleOpenApprovalInInspector}
              undoDisabledReason={externalWriteLeaseActive ? readOnlyLeaseMessage : undefined}
              busy={surfaceBusy}
              savingNoteMessageIds={chrome.savingNoteMessageIds}
            />
          </SectionErrorBoundary>
        )}
        inspector={(
          <SectionErrorBoundary
            resetKey={`${sessionStore.chatSession.id}:${sessionStore.inspectorSelection?.tab ?? 'default'}`}
            title="工作台暂时无法显示"
            description="右侧工作台内容加载时出了点问题，点击重新加载试一下。"
            retryLabel="重新加载"
            testId="ai-chat-inspector-error-boundary"
          >
            <InspectorPanel
              open={sessionStore.inspectorOpen}
              selection={sessionStore.inspectorSelection}
              surfaceMode={surfaceMode}
              reflectionLetters={sessionStore.reflectionLetters}
              citations={inspectorCitations}
              evidenceContent={evidenceInspectorContent}
              historyContent={historyInspectorContent}
              onTabSelect={sessionStore.selectInspectorTab}
              onToggleInspector={handleToggleWorkbench}
              onCloseInspector={sessionStore.closeInspector}
              onBackToChat={isDrawerSurface || isInspectorNarrow ? handleCloseInspector : undefined}
              isOverlayMode={isDrawerSurface || isInspectorNarrow}
              onBackToEvidenceList={() => sessionStore.selectInspectorTab('evidence')}
              pendingAgentRuns={approvalStore.pendingRuns}
              pendingApprovalDraftByRunId={approvalStore.pendingApprovalDraftsByRunId}
              onPendingApprovalSelectionChange={approvalStore.handlePendingApprovalSelectionChange}
              onPendingApprovalEditsChange={approvalStore.handlePendingApprovalEditsChange}
              busyAgentRunIds={effectiveBusyAgentRunIds}
              chatBusy={writeActionsDisabled}
              onApproveAgentRun={handleGuardedApproveAgentRun}
              onRejectAgentRun={approvalStore.handleRejectAgentRun}
              agentConflictByRunId={versionConflictByRunId}
              onRefreshAgentConflict={handleGuardedRefreshAgentConflict}
              crossMidnightRunIds={approvalStore.crossMidnightRunIds}
              logicalToday={logicalToday}
              dayStartHour={dayStartHour}
              focusedApprovalField={focusedApprovalField}
            />
          </SectionErrorBoundary>
        )}
        composer={(
          <ComposerBar
            value={sessionStore.composerText}
            sessionKey={sessionStore.chatSession.id}
            composerHandleRef={composerHandleRef}
            model={sessionStore.activeChatModel}
            modelOptions={chatModelOptions}
            modelOptionsLoading={chatModelOptionsState.loading}
            modelOptionsError={chatModelOptionsState.error}
            modelOptionsNotConfigured={chatModelOptionsState.notConfigured}
            modelProviderLabel={providerPreset?.label}
            providerPreset={providerPresetId}
            onOpenAISettings={onOpenAISettings}
            onOpenExternalAgentHub={onOpenExternalAgentHub}
            reasoningEffort={sessionStore.chatReasoningEffort}
            replyLength={sessionStore.chatReplyLength}
            toolState={sessionStore.chatToolState}
            incognito={sessionStore.incognito}
            onToggleIncognito={handleToggleIncognitoWithFlush}
            quickPhrases={CHAT_COMPOSER_QUICK_PHRASES}
            quickModes={COMPOSER_TOOLS_QUICK_MODES}
            slashModes={AI_QUICK_TASK_MODES}
            activeQuickMode={sessionStore.activeQuickMode}
            busy={surfaceBusy}
            isCancelling={turnRunner.isCancelling}
            pendingApprovalWarning={pendingApprovalWarningNode}
            focusSignal={sessionStore.composerFocusSignal}
            collapsePopoversSignal={chrome.collapsePopoversSignal}
            openPermissionsSignal={openPermissionsSignal}
            permissionSettings={permissionSettings}
            onUpdatePermissions={handleUpdatePermissions}
            attachedRefs={attachedRefs}
            onAttachedRefsChange={setAttachedRefs}
            logicalToday={logicalToday}
            onPopoverOpenChange={handleComposerPopoverOpenChange}
            placeholder="继续追问，或输入指令（如：把周五的任务移到上午）..."
            onChange={sessionStore.setComposerText}
            onFlushDraft={sessionStore.flushComposerDraft}
            onSend={handleSendFromComposer}
            onCancel={turnRunner.chatBusy ? turnRunner.cancelActiveRun : undefined}
            onModelChange={sessionStore.handleChatModelChange}
            onModelOptionsRefresh={chatModelOptionsState.refresh}
            onOpenSettings={onOpenSettings}
            onReasoningEffortChange={sessionStore.handleChatReasoningEffortChange}
            onReplyLengthChange={sessionStore.handleChatReplyLengthChange}
            onToolStateChange={handleComposerToolStateChange}
            onQuickPhrase={sessionStore.handleQuickPhrase}
            onSelectQuickMode={sessionStore.handleSelectQuickMode}
            onClearQuickMode={sessionStore.handleClearQuickMode}
            onClearContext={turnRunner.handleClearContext}
          />
        )}
      />
      <MemoryCenterModal
        open={chrome.memoryModalOpen}
        onClose={() => dispatchChrome({ type: 'SET_MEMORY_MODAL_OPEN', open: false })}
        dayStartHour={dayStartHour}
        stackLevel={isDrawerSurface ? 2 : 1}
        memorySnapshot={memoryCenter.memorySnapshot}
        memoryLoading={memoryCenter.memoryLoading}
        incognito={sessionStore.incognito}
        onRefreshMemory={memoryCenter.refreshMemory}
        onConsolidateMemory={memoryCenter.consolidateMemory}
        consolidatingMemory={memoryCenter.consolidatingMemory}
        onResolveProfileProposal={memoryCenter.resolveProfileProposal}
        onUpsertProfileField={memoryCenter.upsertProfileField}
        onSetProfileLock={memoryCenter.setProfileLock}
        onUpdateMemoryItem={memoryCenter.updateMemoryItem}
        onForgetMemoryItem={memoryCenter.softForgetMemoryItem}
        onRestoreMemoryItem={memoryCenter.restoreMemoryItem}
      />
      <PaperModal
        open={Boolean(approvalStore.pendingUndoConflict)}
        onClose={approvalStore.cancelForceUndo}
        closeDisabled={Boolean(approvalStore.pendingUndoConflict?.busy)}
        stackLevel={isDrawerSurface ? 2 : 1}
        title="确认撤销并覆盖最新修改？"
        kind="form"
        size="compact"
        width={480}
        fixedFooter
        destroyOnHidden
        dataTestId="ai-undo-conflict-modal"
        footer={(
          <>
            <DSButton
              intent="solid"
              mode="secondary"
              disabled={Boolean(approvalStore.pendingUndoConflict?.busy)}
              onClick={approvalStore.cancelForceUndo}
            >
              保留我的修改
            </DSButton>
            {(approvalStore.pendingUndoConflict?.remainingBatchIds?.length ?? 0) > 0 ? (
              <DSButton
                intent="solid"
                mode="secondary"
                disabled={Boolean(approvalStore.pendingUndoConflict?.busy)}
                data-testid="ai-undo-conflict-skip-continue"
                onClick={() => {
                  void approvalStore.skipConflictAndContinueBatch();
                }}
              >
                {`跳过此项并继续 (${approvalStore.pendingUndoConflict?.remainingBatchIds?.length ?? 0})`}
              </DSButton>
            ) : null}
            <DSButton
              intent="danger"
              mode="primary"
              icon="refresh"
              loading={Boolean(approvalStore.pendingUndoConflict?.busy)}
              disabled={Boolean(approvalStore.pendingUndoConflict?.busy)}
              onClick={() => {
                void approvalStore.confirmForceUndo();
              }}
            >
              仍然撤销并覆盖
            </DSButton>
          </>
        )}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10, padding: '8px 0' }}>
          <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12 }}>
            <FigmaIcon name="warning" size={20} style={{ flexShrink: 0, marginTop: 2 }} />
            <div style={{ fontSize: 14, lineHeight: 1.6, color: 'var(--lm-paper-text)' }}>
              {approvalStore.pendingUndoConflict?.message ?? '这条记录在助手修改后你又手动编辑过，继续撤销会覆盖你的最新修改。'}
              {(approvalStore.pendingUndoConflict?.remainingBatchIds?.length ?? 0) > 0
                ? `（还有 ${approvalStore.pendingUndoConflict?.remainingBatchIds?.length ?? 0} 项未受影响的撤销操作等待继续）`
                : ''}
            </div>
          </div>
          {approvalStore.pendingUndoConflict?.errorMessage ? (
            <div
              role="alert"
              data-testid="ai-undo-conflict-modal-error"
              style={{
                fontSize: 13,
                lineHeight: 1.5,
                color: 'var(--awb-danger, var(--lm-paper-danger))',
                paddingLeft: 32,
              }}
            >
              {approvalStore.pendingUndoConflict.errorMessage}
            </div>
          ) : null}
        </div>
      </PaperModal>
      <PaperModal
        open={Boolean(chrome.pendingDeleteSession)}
        onClose={() => {
          if (!chrome.deletingSession) {
            dispatchChrome({ type: 'SET_PENDING_DELETE_SESSION', session: null });
          }
        }}
        closeDisabled={chrome.deletingSession}
        stackLevel={isDrawerSurface ? 2 : 1}
        title="删除这条对话？"
        kind="form"
        size="compact"
        width={440}
        fixedFooter
        destroyOnHidden
        dataTestId="ai-delete-session-modal"
        footer={(
          <>
            <DSButton
              intent="solid"
              mode="secondary"
              disabled={chrome.deletingSession}
              onClick={() => dispatchChrome({ type: 'SET_PENDING_DELETE_SESSION', session: null })}
            >
              取消
            </DSButton>
            <DSButton
              intent="danger"
              mode="primary"
              icon="trash"
              loading={chrome.deletingSession}
              disabled={chrome.deletingSession || turnRunner.chatBusy || pendingDeleteSessionBusy}
              onClick={() => {
                const target = chrome.pendingDeleteSession;
                if (
                  !target
                  || chrome.deletingSession
                  || turnRunner.isBusy()
                  || turnRunner.isAnySurfaceBusyForSession(target.id)
                ) {
                  return;
                }
                const deletedSnapshot = { ...target };
                dispatchChrome({ type: 'SET_DELETING_SESSION', deleting: true });
                void sessionStore.handleDeleteConversation(target.id)
                  .then((deleted) => {
                    if (!deleted) {
                      dispatchChrome({
                        type: 'SET_DELETE_SESSION_ERROR',
                        error: '该对话正在运行或状态已变化，暂未删除',
                      });
                      return;
                    }
                    dispatchChrome({ type: 'SET_PENDING_DELETE_SESSION', session: null });
                    if (deleteUndoTimerRef.current !== null) {
                      window.clearTimeout(deleteUndoTimerRef.current);
                    }
                    setDeletedSessionUndo(deletedSnapshot);
                    deleteUndoTimerRef.current = window.setTimeout(() => {
                      deleteUndoTimerRef.current = null;
                      setDeletedSessionUndo(null);
                    }, 8000);
                  })
                  .catch((error) => {
                    dispatchChrome({
                      type: 'SET_DELETE_SESSION_ERROR',
                      error: toUserFriendlyErrorMessage(error, '删除对话失败，请稍后重试'),
                    });
                  })
                  .finally(() => {
                    dispatchChrome({ type: 'SET_DELETING_SESSION', deleting: false });
                  });
              }}
            >
              确认删除
            </DSButton>
          </>
        )}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <p style={{ margin: 0, lineHeight: 1.6 }}>
            确定要删除对话「{chrome.pendingDeleteSession?.title || '新对话'}」吗？
          </p>
          <p style={{ margin: 0, fontSize: 13, opacity: 0.78, lineHeight: 1.55 }}>
            删除后该对话会从左侧列表移除，之前已经同步写入任务、日记等模块的记录不会受到影响。
          </p>
          {chrome.deleteSessionError ? (
            <div
              role="alert"
              data-testid="ai-delete-session-modal-error"
              style={{
                fontSize: 13,
                lineHeight: 1.5,
                color: 'var(--awb-danger, var(--lm-paper-danger))',
              }}
            >
              {chrome.deleteSessionError}
            </div>
          ) : null}
        </div>
      </PaperModal>
      <PaperModal
        open={Boolean(pendingSaveToNote)}
        onClose={() => setPendingSaveToNote(null)}
        stackLevel={isDrawerSurface ? 2 : 1}
        title="存入本地笔记"
        kind="form"
        size="compact"
        width={460}
        fixedFooter
        destroyOnHidden
        dataTestId="ai-save-to-note-modal"
        footer={(
          <>
            <DSButton
              intent="solid"
              mode="secondary"
              data-testid="ai-save-to-note-cancel"
              onClick={() => setPendingSaveToNote(null)}
            >
              取消
            </DSButton>
            <DSButton
              intent="solid"
              mode="secondary"
              data-testid="ai-save-to-note-ai"
              disabled={surfaceBusy}
              onClick={() => {
                const payload = pendingSaveToNote;
                setPendingSaveToNote(null);
                if (payload) {
                  sendSaveToNoteViaAI(payload);
                }
              }}
            >
              请 AI 整理后存入（会发起新对话消耗额度）
            </DSButton>
            <DSButton
              intent="themed"
              mode="primary"
              data-testid="ai-save-to-note-local"
              disabled={!canWriteLocalNoteDirectly || externalWriteLeaseActive}
              onClick={() => {
                const payload = pendingSaveToNote;
                setPendingSaveToNote(null);
                if (payload) {
                  writeNoteDirectlyLocal(payload);
                }
              }}
            >
              直接存为本地笔记（不耗额度，推荐）
            </DSButton>
          </>
        )}
      >
        <div className="aiwb-save-note-modal__body">
          <p className="aiwb-save-note-modal__desc">
            请选择保存方式。直接写入本地笔记不会发起新对话，也不会消耗模型额度；请 AI 整理后会把这段内容发给模型生成确认卡片。
          </p>
          {!canWriteLocalNoteDirectly ? (
            <p className="aiwb-save-note-modal__hint">
              当前环境暂不支持直接写入本地笔记文件，可选择由 AI 整理后存入。
            </p>
          ) : null}
          {pendingSaveToNote && pendingSaveToNote.content.length > SAVE_TO_NOTE_MAX_CHARS ? (
            <p className="aiwb-save-note-modal__hint">
              内容超过 20,000 字：若请 AI 整理，将仅截取前 20,000 字；直接存为本地笔记会完整保留原文。
            </p>
          ) : null}
        </div>
      </PaperModal>
      {deletedSessionUndo && !sessionStore.incognito ? (
        <ChatToast
          message={`已删除对话「${deletedSessionUndo.title || '新对话'}」`}
          undoLabel="撤销"
          busy={restoringDeletedSession || surfaceBusy}
          onUndo={handleUndoDeleteSession}
          onDismiss={handleDismissDeleteUndo}
        />
      ) : null}
    </div>
  );
};

export default AIAssistantPage;
