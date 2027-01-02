import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
} from 'react';
import {
  createPendingNewConversationPointer,
  parsePendingNewConversationPointer,
  readAIChatActiveSessionId,
  readAIChatSidebarCollapsed,
  readLastWorkbenchAIChatSessionId,
  writeAIChatActiveSessionId,
  writeAIChatSidebarCollapsed,
  writeLastWorkbenchAIChatSessionId,
} from '../../../components/AIAssistant/conversationSidebarUtils';
import type {
  AIInspectorSelection,
  AIInspectorTab,
} from '../../../components/AIAssistant/types';
import type { AgentPendingApprovalDraftState } from '../../../components/AIAssistant/AgentPendingApprovalCard';
import { listActiveReflectionLetters } from '../../../commands/reflectionLetters';
import { aiChatRepository } from '../../../repositories/aiChatRepository';
import {
  clearLocalAIAssistantDraft,
  clearLocalAIAssistantDraftsBySessionId,
  findLocalAIAssistantDraftBySessionId,
  getLocalAIAssistantDraftScopeKey,
  getLocalAIAssistantSessionDraftScopeKey,
  readLocalAIAssistantDraft,
  writeLocalAIAssistantDraft,
  type AIAssistantLocalDraftSnapshot,
} from '../../../services/aiAssistantDraftStorage';
import {
  isAgentRuntimeAvailable,
  listPendingAgentRuns,
  rejectAgentRun,
} from '../../../services/aiAgentBridge';
import { DB_UPDATED_EVENT } from '../../../services/dbEvents';
import { resolveWellnessActiveDate } from '../../../services/wellnessTrends';
import {
  compareChatSessionOrder,
  INCOGNITO_CHAT_SESSION_ID_PREFIX,
  isIncognitoChatSessionId,
} from '../../../shared/ai/chatCollections';
import type { AIProviderPreset } from '../../../shared/ai/providerTypes';
import {
  getQuickTaskModeById,
  getQuickTaskModeByLabel,
  type AIQuickTaskModeDefinition,
  type AIQuickTaskModeId,
} from '../../../shared/ai/quickTaskModes';
import { toUserFriendlyErrorMessage } from '../../../shared/ai/userFacingCopy';
import type { ReflectionLetter } from '../../../types';
import type {
  AIAssistantDefaultToolState,
  AIAssistantEntryContext,
  AIActionExecution,
  AIChatMessage,
  AIChatMessageQuickMode,
  AIChatSession,
  AIClarificationState,
  AIModelReasoningEffort,
  AIModelRuntimeSettings,
  AIReplyLength,
} from '../../../types/ai';
import type { AgentPendingRunSummary } from '../../../types/aiAgent';
import { formatLogicalDate } from '../../../utils/logicalDate';
import {
  acquireSessionBusyLock,
  isSessionBusyElsewhere,
} from './aiSessionBusyRegistry';
import {
  buildChatClarificationStatusByQuestionId,
  cloneEntryContext,
  createEphemeralAIChatSessionId,
  createTransientAIChatSession,
  DEFAULT_CHAT_TOOL_STATE,
  EMPTY_CLARIFICATION_SELECTION_DRAFT,
  EMPTY_CLARIFICATION_THREAD_DRAFT,
  hasMeaningfulComposerText,
  normalizeChatRuntimeSettings,
  normalizeChatToolState,
  readMeaningfulRecoverableDraft,
  resolveAIChatTopicKeys,
  resolveSessionEffectiveModel,
  selectActiveChatSession,
  shouldDeriveConversationTitle,
} from '../utils/aiAssistantPageHelpers';

export const AI_SURFACE_SYNC_EVENT = 'lifemanager:ai-surface-sync';

/** 会话级审批草稿内存缓存（按 sessionId + runId 索引，切会话切回不丢；不写 localStorage/DB，STR-22）。 */
const sessionApprovalDraftCache = new Map<string, Map<string, AgentPendingApprovalDraftState>>();

const cloneApprovalDraftState = (
  draft: AgentPendingApprovalDraftState,
): AgentPendingApprovalDraftState => {
  const clonedEdits: AgentPendingApprovalDraftState['editedValuesByToolCallId'] = {};
  for (const [toolCallId, fields] of Object.entries(draft.editedValuesByToolCallId)) {
    clonedEdits[toolCallId] = { ...fields };
  }
  return {
    selectedToolCallIds: [...draft.selectedToolCallIds],
    editedValuesByToolCallId: clonedEdits,
  };
};

export const saveSessionApprovalDraft = (
  sessionId: string,
  runId: string,
  draft: AgentPendingApprovalDraftState,
): void => {
  const sid = sessionId.trim();
  const rid = runId.trim();
  if (!sid || !rid) {
    return;
  }
  let sessionBucket = sessionApprovalDraftCache.get(sid);
  if (!sessionBucket) {
    sessionBucket = new Map<string, AgentPendingApprovalDraftState>();
    sessionApprovalDraftCache.set(sid, sessionBucket);
  }
  sessionBucket.set(rid, cloneApprovalDraftState(draft));
};

export const getSessionApprovalDrafts = (
  sessionId: string,
): Readonly<Record<string, AgentPendingApprovalDraftState>> => {
  const sid = sessionId.trim();
  if (!sid) {
    return {};
  }
  const sessionBucket = sessionApprovalDraftCache.get(sid);
  if (!sessionBucket || sessionBucket.size === 0) {
    return {};
  }
  const result: Record<string, AgentPendingApprovalDraftState> = {};
  for (const [runId, draft] of sessionBucket.entries()) {
    result[runId] = cloneApprovalDraftState(draft);
  }
  return result;
};

export const clearSessionApprovalDraft = (sessionId: string, runId?: string): void => {
  const sid = sessionId.trim();
  if (!sid) {
    return;
  }
  if (!runId) {
    sessionApprovalDraftCache.delete(sid);
    return;
  }
  const sessionBucket = sessionApprovalDraftCache.get(sid);
  if (!sessionBucket) {
    return;
  }
  sessionBucket.delete(runId.trim());
  if (sessionBucket.size === 0) {
    sessionApprovalDraftCache.delete(sid);
  }
};

export const resetSessionApprovalDraftCacheForTests = (): void => {
  sessionApprovalDraftCache.clear();
};

let nextSessionStoreOwnerSeq = 1;
let nextDraftMutationRev = 1;
const draftMutationByScope = new Map<string, { rev: number; cleared: boolean; ownerSessionId?: string }>();

const isBaseDraftOwnedBySession = (
  draft: AIAssistantLocalDraftSnapshot | null | undefined,
  targetSessionId: string | null | undefined,
): boolean => {
  if (!draft?.chatComposerSessionId) {
    return true;
  }
  return Boolean(targetSessionId && draft.chatComposerSessionId === targetSessionId);
};

const MAX_DRAFT_MUTATION_SCOPES = 128;

const recordDraftScopeMutation = (
  lc: { lastSeenDraftRevByScope: Map<string, number> },
  scopeKey: string,
  cleared: boolean,
  ownerSessionId?: string | null,
): number => {
  const rev = nextDraftMutationRev++;
  const normalizedOwner = typeof ownerSessionId === 'string' && ownerSessionId.trim()
    ? ownerSessionId.trim()
    : undefined;
  if (draftMutationByScope.has(scopeKey)) {
    draftMutationByScope.delete(scopeKey);
  }
  draftMutationByScope.set(scopeKey, {
    rev,
    cleared,
    ...(normalizedOwner ? { ownerSessionId: normalizedOwner } : {}),
  });
  while (draftMutationByScope.size > MAX_DRAFT_MUTATION_SCOPES) {
    const oldestKey = draftMutationByScope.keys().next().value;
    if (oldestKey === undefined) break;
    draftMutationByScope.delete(oldestKey);
  }
  lc.lastSeenDraftRevByScope.set(scopeKey, rev);
  return rev;
};

const createIncognitoAIChatSessionId = (): string =>
  `${INCOGNITO_CHAT_SESSION_ID_PREFIX}${Date.now()}:${Math.random().toString(36).slice(2, 8)}`;

const stripEntryActiveDate = (
  context: AIAssistantEntryContext | null | undefined,
): AIAssistantEntryContext | null => {
  if (!context) {
    return null;
  }
  if (!context.activeDate) {
    return { ...context };
  }
  const next: AIAssistantEntryContext = { ...context };
  delete next.activeDate;
  return next;
};

export interface SessionStoreBridgeCallbacks {
  isTurnBusy: () => boolean;
  setPendingRuns: (runs: AgentPendingRunSummary[]) => void;
  resetTransientState: () => void;
  cleanupIncognitoPendingRuns: () => void;
  clearPersistRetryForSession?: (sessionId: string) => void;
}

export interface UseAIChatSessionStoreOptions {
  ownerId?: string;
  settingsLoaded: boolean;
  surfaceMode: 'workbench' | 'drawer';
  isSurfaceActive: boolean;
  entryContext: AIAssistantEntryContext | null;
  providerPreset: AIProviderPreset;
  normalizedModel: string;
  streamingEnabled: boolean;
  defaultReplyLength: AIReplyLength;
  dayStartHour: number;
  logicalToday: string;
  defaultInspectorOpen?: boolean;
  bridgeCallbacksRef?: { current: SessionStoreBridgeCallbacks | null };
  narrowOverlayRef?: { current: boolean };
  sidebarOverlayRef?: { current: boolean };
  onWriteFeedback?: (feedback: { type: 'success' | 'error'; text: string } | null) => void;
}

interface SessionStoreState {
  sessions: AIChatSession[];
  activeSession: AIChatSession | null;
  messages: AIChatMessage[];
  executions: AIActionExecution[];
  persistedExecutions: AIActionExecution[];
  allExecutionsLoaded: boolean;
  hydrationError: string | null;
  clarifications: AIClarificationState[];
  /** 全页唯一输入框文本真源（Single Input Text Source of Truth）。 */
  composerText: string;
  activeQuickMode: AIQuickTaskModeDefinition | null;
  chatModel: string;
  chatReasoningEffort: AIModelReasoningEffort;
  chatReplyLength: AIReplyLength;
  chatToolState: AIAssistantDefaultToolState;
  sidebarOpen: boolean;
  inspectorOpen: boolean;
  inspectorSelection: AIInspectorSelection | null;
  composerFocusSignal: number;
  incognito: boolean;
  incognitoPinStreamLayout: boolean;
  workingEntryContext: AIAssistantEntryContext | null;
  resolvedActiveDate: string;
  reflectionLetters: ReflectionLetter[];
  streamVersion: number;
  hydrationRetryTick: number;
}

type SessionStoreAction =
  | { type: 'SET_SESSIONS'; sessions: AIChatSession[] }
  | { type: 'SET_ACTIVE_SESSION'; session: AIChatSession | null }
  | { type: 'UPDATE_ACTIVE_SESSION'; updater: (current: AIChatSession | null) => AIChatSession | null }
  | { type: 'SET_MESSAGES'; messages: AIChatMessage[]; bumpStream?: boolean }
  | { type: 'UPDATE_MESSAGES'; updater: (current: AIChatMessage[]) => AIChatMessage[]; bumpStream?: boolean }
  | { type: 'UPSERT_EXECUTION'; execution: AIActionExecution; includePersisted?: boolean }
  | { type: 'PREPEND_EXECUTIONS'; executions: AIActionExecution[]; includePersisted?: boolean }
  | { type: 'SET_PERSISTED_EXECUTIONS'; executions: AIActionExecution[] }
  | { type: 'SET_CLARIFICATIONS'; clarifications: AIClarificationState[] }
  | { type: 'SET_COMPOSER_TEXT'; value: string }
  | { type: 'SET_ACTIVE_QUICK_MODE'; mode: AIQuickTaskModeDefinition | null; focusComposer?: boolean }
  | { type: 'SET_MODEL'; model: string }
  | { type: 'SET_REASONING_EFFORT'; effort: AIModelReasoningEffort }
  | { type: 'SET_REPLY_LENGTH'; replyLength: AIReplyLength }
  | { type: 'SET_TOOL_STATE'; toolState: AIAssistantDefaultToolState }
  | { type: 'TOGGLE_SIDEBAR' }
  | { type: 'SET_SIDEBAR_OPEN'; open: boolean }
  | { type: 'OPEN_INSPECTOR'; selection: AIInspectorSelection }
  | { type: 'SELECT_INSPECTOR_TAB'; tab: AIInspectorTab }
  | { type: 'CLOSE_INSPECTOR' }
  | { type: 'FOCUS_COMPOSER' }
  | { type: 'SET_WORKING_ENTRY_CONTEXT'; context: AIAssistantEntryContext | null }
  | { type: 'SET_RESOLVED_ACTIVE_DATE'; date: string }
  | { type: 'SET_REFLECTION_LETTERS'; letters: ReflectionLetter[] }
  | { type: 'BUMP_STREAM_VERSION' }
  | { type: 'RETRY_PENDING_HYDRATE' }
  | { type: 'MARK_CONTEXT_EXCLUDED'; clearedAt: string }
  | { type: 'CLEAR_MESSAGES' }
  | {
      type: 'HYDRATE_SESSION_BUNDLE';
      sessions?: AIChatSession[];
      session?: AIChatSession | null;
      messages?: AIChatMessage[];
      executions?: AIActionExecution[];
      persistedExecutions?: AIActionExecution[];
      allExecutionsLoaded?: boolean;
      hydrationError?: string | null;
      clarifications?: AIClarificationState[];
      composerText?: string;
      inspectorOpen?: boolean;
      inspectorSelection?: AIInspectorSelection | null;
      chatModel?: string;
      chatReasoningEffort?: AIModelReasoningEffort;
      chatReplyLength?: AIReplyLength;
      chatToolState?: AIAssistantDefaultToolState;
      incognito?: boolean;
      incognitoPinStreamLayout?: boolean;
    }
  | { type: 'ENTER_INCOGNITO'; incognitoSession: AIChatSession }
  | {
      type: 'EXIT_INCOGNITO';
      restoredSession: AIChatSession | null;
      restoredComposerText: string;
      restoredPersistedExecutions?: AIActionExecution[];
      restoredAllExecutionsLoaded?: boolean;
    };

const sessionStoreReducer = (
  state: SessionStoreState,
  action: SessionStoreAction,
): SessionStoreState => {
  switch (action.type) {
    case 'SET_SESSIONS':
      return { ...state, sessions: action.sessions };
    case 'SET_ACTIVE_SESSION':
      return { ...state, activeSession: action.session };
    case 'UPDATE_ACTIVE_SESSION':
      return { ...state, activeSession: action.updater(state.activeSession) };
    case 'SET_MESSAGES':
      return {
        ...state,
        messages: action.messages,
        streamVersion: action.bumpStream ? state.streamVersion + 1 : state.streamVersion,
      };
    case 'UPDATE_MESSAGES':
      return {
        ...state,
        messages: action.updater(state.messages),
        streamVersion: action.bumpStream ? state.streamVersion + 1 : state.streamVersion,
      };
    case 'UPSERT_EXECUTION': {
      // AI-104: 校验执行记录归属会话与当前无痕作用域，防止跨会话/跨无痕串写。
      const execSessionId = action.execution.sessionId?.trim() ?? '';
      const execIsIncognito = isIncognitoChatSessionId(execSessionId);
      const scopeMatches = execIsIncognito === state.incognito;
      const canUpdateCurrentExecutions = scopeMatches && (
        execSessionId
          ? execSessionId === state.activeSession?.id
          : state.executions.some((item) => item.id === action.execution.id)
      );
      const nextExecutions = canUpdateCurrentExecutions
        ? (
            state.executions.some((item) => item.id === action.execution.id)
              ? state.executions.map((item) => (item.id === action.execution.id ? action.execution : item))
              : [...state.executions, action.execution]
          )
        : state.executions;
      const nextPersisted = action.includePersisted && !state.incognito && !execIsIncognito
        ? (
            state.persistedExecutions.some((item) => item.id === action.execution.id)
              ? state.persistedExecutions.map((item) =>
                (item.id === action.execution.id ? action.execution : item))
              : [action.execution, ...state.persistedExecutions]
          )
        : state.persistedExecutions;
      return {
        ...state,
        executions: nextExecutions,
        persistedExecutions: nextPersisted,
      };
    }
    case 'PREPEND_EXECUTIONS': {
      if (action.executions.length === 0) {
        return state;
      }
      const seen = new Set(action.executions.map((item) => item.id));
      const nextExecutions = [
        ...state.executions.filter((item) => !seen.has(item.id)),
        ...action.executions,
      ];
      const nextPersisted = action.includePersisted
        ? [
            ...action.executions,
            ...state.persistedExecutions.filter((item) => !seen.has(item.id)),
          ]
        : state.persistedExecutions;
      return {
        ...state,
        executions: nextExecutions,
        persistedExecutions: nextPersisted,
      };
    }
    case 'SET_PERSISTED_EXECUTIONS':
      return { ...state, persistedExecutions: action.executions };
    case 'SET_CLARIFICATIONS':
      return { ...state, clarifications: action.clarifications };
    case 'SET_COMPOSER_TEXT':
      return state.composerText === action.value
        ? state
        : { ...state, composerText: action.value };
    case 'SET_ACTIVE_QUICK_MODE':
      return {
        ...state,
        activeQuickMode: action.mode,
        composerFocusSignal: action.focusComposer
          ? state.composerFocusSignal + 1
          : state.composerFocusSignal,
      };
    case 'SET_MODEL':
      return state.chatModel === action.model ? state : { ...state, chatModel: action.model };
    case 'SET_REASONING_EFFORT':
      return state.chatReasoningEffort === action.effort
        ? state
        : { ...state, chatReasoningEffort: action.effort };
    case 'SET_REPLY_LENGTH':
      return state.chatReplyLength === action.replyLength
        ? state
        : { ...state, chatReplyLength: action.replyLength };
    case 'SET_TOOL_STATE':
      return { ...state, chatToolState: action.toolState };
    case 'TOGGLE_SIDEBAR':
      return { ...state, sidebarOpen: !state.sidebarOpen };
    case 'SET_SIDEBAR_OPEN':
      return state.sidebarOpen === action.open
        ? state
        : { ...state, sidebarOpen: action.open };
    case 'OPEN_INSPECTOR':
      return {
        ...state,
        inspectorSelection: { ...state.inspectorSelection, ...action.selection },
        inspectorOpen: true,
      };
    case 'SELECT_INSPECTOR_TAB':
      return {
        ...state,
        inspectorSelection: { tab: action.tab },
        inspectorOpen: true,
      };
    case 'CLOSE_INSPECTOR':
      return state.inspectorOpen ? { ...state, inspectorOpen: false } : state;
    case 'FOCUS_COMPOSER':
      return { ...state, composerFocusSignal: state.composerFocusSignal + 1 };
    case 'SET_WORKING_ENTRY_CONTEXT':
      return { ...state, workingEntryContext: action.context };
    case 'SET_RESOLVED_ACTIVE_DATE':
      return state.resolvedActiveDate === action.date
        ? state
        : { ...state, resolvedActiveDate: action.date };
    case 'SET_REFLECTION_LETTERS':
      return { ...state, reflectionLetters: action.letters };
    case 'BUMP_STREAM_VERSION':
      return { ...state, streamVersion: state.streamVersion + 1 };
    case 'RETRY_PENDING_HYDRATE':
      return { ...state, hydrationError: null, hydrationRetryTick: state.hydrationRetryTick + 1 };
    case 'MARK_CONTEXT_EXCLUDED':
      return {
        ...state,
        messages: state.messages.map((message) => ({ ...message, contextExcluded: true })),
        activeSession: state.activeSession
          ? {
              ...state.activeSession,
              contextClearedAt: action.clearedAt,
              updatedAt: action.clearedAt,
            }
          : null,
      };
    case 'CLEAR_MESSAGES':
      return { ...state, messages: [], executions: [] };
    case 'HYDRATE_SESSION_BUNDLE':
      return {
        ...state,
        sessions: action.sessions ?? state.sessions,
        activeSession: 'session' in action ? (action.session ?? null) : state.activeSession,
        messages: action.messages ?? state.messages,
        executions: action.executions ?? state.executions,
        persistedExecutions: action.persistedExecutions ?? state.persistedExecutions,
        allExecutionsLoaded: typeof action.allExecutionsLoaded === 'boolean'
          ? action.allExecutionsLoaded
          : state.allExecutionsLoaded,
        hydrationError: 'hydrationError' in action
          ? (action.hydrationError ?? null)
          : state.hydrationError,
        clarifications: action.clarifications ?? state.clarifications,
        composerText: typeof action.composerText === 'string'
          ? action.composerText
          : state.composerText,
        inspectorOpen: typeof action.inspectorOpen === 'boolean'
          ? action.inspectorOpen
          : state.inspectorOpen,
        inspectorSelection: 'inspectorSelection' in action
          ? (action.inspectorSelection ?? null)
          : state.inspectorSelection,
        chatModel: typeof action.chatModel === 'string' ? action.chatModel : state.chatModel,
        chatReasoningEffort: action.chatReasoningEffort ?? state.chatReasoningEffort,
        chatReplyLength: action.chatReplyLength ?? state.chatReplyLength,
        chatToolState: action.chatToolState ?? state.chatToolState,
        incognito: typeof action.incognito === 'boolean' ? action.incognito : state.incognito,
        incognitoPinStreamLayout: typeof action.incognitoPinStreamLayout === 'boolean'
          ? action.incognitoPinStreamLayout
          : state.incognitoPinStreamLayout,
      };
    case 'ENTER_INCOGNITO':
      return {
        ...state,
        incognito: true,
        // STR-29: 从非空普通会话进入无痕模式时统一回到干净欢迎页，避免出现空白对话流。
        incognitoPinStreamLayout: false,
        activeSession: action.incognitoSession,
        messages: [],
        executions: [],
        persistedExecutions: [],
        allExecutionsLoaded: false,
        clarifications: [],
        composerText: '',
        activeQuickMode: null,
        inspectorSelection: null,
      };
    case 'EXIT_INCOGNITO':
      return {
        ...state,
        incognito: false,
        incognitoPinStreamLayout: false,
        activeSession: action.restoredSession,
        messages: [],
        executions: [],
        persistedExecutions: action.restoredPersistedExecutions ?? [],
        allExecutionsLoaded: action.restoredAllExecutionsLoaded ?? false,
        clarifications: [],
        composerText: action.restoredComposerText,
        activeQuickMode: null,
        inspectorSelection: null,
      };
  }
};

const normalizeHydratedInspectorSelection = (
  selection: AIInspectorSelection | null | undefined,
): AIInspectorSelection | null => {
  if (!selection) {
    return null;
  }
  return selection.tab === 'candidates'
    ? { ...selection, tab: 'actions' }
    : selection;
};

export function useAIChatSessionStore(options: UseAIChatSessionStoreOptions) {
  const isDrawerSurface = options.surfaceMode === 'drawer';

  const [state, dispatch] = useReducer(sessionStoreReducer, options, (init) => {
    const initialWorkingEntry = cloneEntryContext(init.entryContext);
    const activeEntry = initialWorkingEntry ?? init.entryContext;
    const restoredDraft = readMeaningfulRecoverableDraft(activeEntry);
    const initialIsDrawer = init.surfaceMode === 'drawer';
    return {
      sessions: [],
      activeSession: null,
      messages: [],
      executions: [],
      persistedExecutions: [],
      allExecutionsLoaded: false,
      hydrationError: null,
      clarifications: [],
      composerText: restoredDraft?.chatComposerText?.trim() ? restoredDraft.chatComposerText : '',
      activeQuickMode: null,
      chatModel: '',
      chatReasoningEffort: 'default' as AIModelReasoningEffort,
      chatReplyLength: init.defaultReplyLength,
      chatToolState: DEFAULT_CHAT_TOOL_STATE,
      sidebarOpen: !readAIChatSidebarCollapsed(),
      inspectorOpen: initialIsDrawer
        ? false
        : (restoredDraft?.chatInspectorOpen ?? init.defaultInspectorOpen ?? false),
      inspectorSelection: initialIsDrawer
        ? null
        : normalizeHydratedInspectorSelection(restoredDraft?.chatInspectorSelection),
      composerFocusSignal: 0,
      incognito: false,
      incognitoPinStreamLayout: false,
      workingEntryContext: initialWorkingEntry,
      resolvedActiveDate: resolveWellnessActiveDate(
        activeEntry?.activeDate,
        init.logicalToday || formatLogicalDate(new Date(), init.dayStartHour),
      ),
      reflectionLetters: [],
      streamVersion: 0,
      hydrationRetryTick: 0,
    };
  });

  const activeEntryContext = state.workingEntryContext ?? options.entryContext;
  const effectiveActiveDate = state.resolvedActiveDate;
  const activeChatModel = (state.chatModel || options.normalizedModel || '').trim();

  const chatRuntimeSettings = useMemo<AIModelRuntimeSettings>(() => {
    const isSessionOverride = state.activeSession?.runtimeSettings?.modelSource === 'session-override';
    return {
      mode: 'standard',
      model: activeChatModel,
      modelSource: isSessionOverride ? 'session-override' : 'global',
      providerPreset: isSessionOverride
        ? (state.activeSession?.runtimeSettings?.providerPreset ?? options.providerPreset)
        : options.providerPreset,
      temperature: 0.7,
      topP: 1,
      streaming: options.streamingEnabled,
      reasoningEffort: state.chatReasoningEffort,
      replyLength: state.chatReplyLength,
      autoCollapseThinking: true,
    };
  }, [
    activeChatModel,
    options.providerPreset,
    options.streamingEnabled,
    state.activeSession?.runtimeSettings?.modelSource,
    state.activeSession?.runtimeSettings?.providerPreset,
    state.chatReasoningEffort,
    state.chatReplyLength,
  ]);

  const chatTopicKeys = useMemo(
    () => resolveAIChatTopicKeys(activeEntryContext, effectiveActiveDate),
    [activeEntryContext, effectiveActiveDate],
  );
  const chatTopicKey = chatTopicKeys[0] ?? 'source:ai-assistant';

  const fallbackChatSession = useMemo<AIChatSession>(() => createTransientAIChatSession({
    topicKey: chatTopicKey,
    activeDate: effectiveActiveDate,
    runtimeSettings: chatRuntimeSettings,
    toolState: state.chatToolState,
  }), [chatRuntimeSettings, chatTopicKey, effectiveActiveDate, state.chatToolState]);

  const chatSession = state.activeSession ?? fallbackChatSession;

  const clarificationStatusByQuestionId = useMemo(
    () => buildChatClarificationStatusByQuestionId(state.clarifications),
    [state.clarifications],
  );
  const pendingClarifications = useMemo(
    () => state.clarifications.filter((item) => item.status === 'pending'),
    [state.clarifications],
  );

  /** 集中式最新值引用（替代旧 18 个分散镜像 Ref，供异步回调无陈旧闭包读取）。 */
  const latestRef = useRef({
    options,
    state,
    activeEntryContext,
    effectiveActiveDate,
    activeChatModel,
    chatRuntimeSettings,
    chatTopicKeys,
    chatTopicKey,
    chatSession,
    isDrawerSurface,
  });
  useLayoutEffect(() => {
    latestRef.current = {
      options,
      state,
      activeEntryContext,
      effectiveActiveDate,
      activeChatModel,
      chatRuntimeSettings,
      chatTopicKeys,
      chatTopicKey,
      chatSession,
      isDrawerSurface,
    };
  });

  /** 会话水合与同步状态机控制位（单 Ref 集中管理）。 */
  const initialDraftScopeKey = getLocalAIAssistantDraftScopeKey(options.entryContext);
  const initialScopeMut = draftMutationByScope.get(initialDraftScopeKey);
  const lifecycleRef = useRef({
    defaultOwnerId: `session-store:${nextSessionStoreOwnerSeq++}:${Math.random().toString(36).slice(2, 8)}`,
    mounted: true,
    sessionLoadSeq: 0,
    sessionListSeq: 0,
    mutatingSessionIds: new Set<string>(),
    deletingSessionIds: new Set<string>(),
    inFlightSessionMutations: new Map<string, Promise<void>>(),
    sessionWriteQueues: new Map<string, Promise<unknown>>(),
    hasExplicitSessionModel: false,
    userSelectedModel: false,
    hasExplicitSessionReplyLength: false,
    userSelectedReplyLength: false,
    prevGlobalModel: options.normalizedModel,
    prevProviderPreset: options.providerPreset,
    prevSettingsLoaded: options.settingsLoaded,
    lastObservedLogicalToday: options.logicalToday || formatLogicalDate(new Date(), options.dayStartHour),
    surfaceActivationMounted: false,
    hasHydratedScope: null as string | null,
    pendingHydrateAfterTurn: false,
    pendingSyncAfterTurn: false,
    prevIsSurfaceActive: options.isSurfaceActive,
    prevSurfaceTrigger: {
      surfaceMode: options.surfaceMode,
      entryRequestId: options.entryContext?.requestId ?? null,
    },
    syncTriggeredThisTurn: false,
    appliedEntryRequestId: null as string | null,
    draftScopeKey: initialDraftScopeKey,
    preIncognitoSession: null as AIChatSession | null,
    preIncognitoExplicitNewId: null as string | null,
    preIncognitoPersistedExecutions: null as AIActionExecution[] | null,
    preIncognitoAllExecutionsLoaded: false,
    explicitNewConversationSessionId: null as string | null,
    initialHydratedComposerText: state.composerText,
    userEditedComposerSinceMount: false,
    knownPersistedSessionIds: new Set<string>(),
    hadPersistedComposerDraft: hasMeaningfulComposerText(state.composerText, activeEntryContext),
    lastSeenDraftRevByScope: new Map<string, number>(
      initialScopeMut ? [[initialDraftScopeKey, initialScopeMut.rev]] : [],
    ),
    skipNextDraftPersistText: null as string | null,
    draftPersistFailedNotified: false,
    modelSettingSeq: 0,
    reasoningEffortSettingSeq: 0,
    replyLengthSettingSeq: 0,
    toolStateSettingSeq: 0,
    settingWriteSeq: 0,
    lastFailedSetting: null as {
      key: 'model' | 'reasoningEffort' | 'replyLength' | 'toolState';
      writeSeq: number;
    } | null,
    pendingModelRollback: null as {
      sessionId: string;
      model: string;
      hasExplicitSessionModel: boolean;
      userSelectedModel: boolean;
    } | null,
    pendingReasoningEffortRollback: null as {
      sessionId: string;
      effort: AIModelReasoningEffort;
    } | null,
    pendingReplyLengthRollback: null as {
      sessionId: string;
      replyLength: AIReplyLength;
      hasExplicitSessionReplyLength: boolean;
      userSelectedReplyLength: boolean;
    } | null,
    pendingToolStateRollback: null as {
      sessionId: string;
      toolState: AIAssistantDefaultToolState;
    } | null,
  });
  const committedSessionByIdRef = useRef<Map<string, AIChatSession>>(new Map());
  const uncommittedInitialBaseByIdRef = useRef<Map<string, AIChatSession>>(new Map());

  const runSerializedSessionWrite = useCallback(<T,>(
    sessionId: string,
    task: () => Promise<T>,
  ): Promise<T> => {
    const lc = lifecycleRef.current;
    const queueKey = sessionId || '__default__';
    const previous = lc.sessionWriteQueues.get(queueKey);
    let run: Promise<T>;
    if (previous) {
      run = previous.then(task, task);
    } else {
      try {
        run = Promise.resolve(task());
      } catch (error) {
        run = Promise.reject(error);
      }
    }
    const tail = run.then(
      () => undefined,
      () => undefined,
    );
    lc.sessionWriteQueues.set(queueKey, tail);
    void tail.finally(() => {
      if (lc.sessionWriteQueues.get(queueKey) === tail) {
        lc.sessionWriteQueues.delete(queueKey);
      }
    });
    return run;
  }, []);

  const isSessionDeletingOrDeleted = useCallback(
    (sessionId: string): boolean => lifecycleRef.current.deletingSessionIds.has(sessionId),
    [],
  );

  const markSyncTriggeredThisTurn = useCallback(() => {
    lifecycleRef.current.syncTriggeredThisTurn = true;
    queueMicrotask(() => {
      lifecycleRef.current.syncTriggeredThisTurn = false;
    });
  }, []);

  const emitSurfaceSync = useCallback(() => {
    markSyncTriggeredThisTurn();
    if (
      typeof window !== 'undefined'
      && typeof window.dispatchEvent === 'function'
      && typeof CustomEvent === 'function'
    ) {
      window.dispatchEvent(new CustomEvent(AI_SURFACE_SYNC_EVENT));
    }
  }, [markSyncTriggeredThisTurn]);

  const isTurnBusy = useCallback(
    () => latestRef.current.options.bridgeCallbacksRef?.current?.isTurnBusy() ?? false,
    [],
  );

  // 1. 逻辑日期跟踪（跨逻辑日自动解除过期的入口 activeDate 冻结，避免跨午夜/dayStartHour 后仍写入旧日期）+ 抽屉自动收起右栏。
  useEffect(() => {
    if (isDrawerSurface) {
      dispatch({ type: 'CLOSE_INSPECTOR' });
    }
    const lc = lifecycleRef.current;
    const syncLogicalDay = (nextToday: string) => {
      if (!nextToday) {
        return;
      }
      const prevToday = lc.lastObservedLogicalToday;
      lc.lastObservedLogicalToday = nextToday;
      const currentEntry = latestRef.current.activeEntryContext;
      const currentEntryDate = currentEntry?.activeDate;
      // 仅在逻辑日向前推进（跨午夜/dayStartHour）时解除旧入口日期冻结；
      // 凌晨加载 dayStartHour 导致逻辑日回退一天时，不误删显式入口日期。
      const rolledForward = Boolean(prevToday && nextToday > prevToday);
      if (currentEntryDate && rolledForward) {
        dispatch({
          type: 'SET_WORKING_ENTRY_CONTEXT',
          context: stripEntryActiveDate(currentEntry),
        });
        dispatch({ type: 'SET_RESOLVED_ACTIVE_DATE', date: nextToday });
        return;
      }
      if (currentEntryDate) {
        dispatch({
          type: 'SET_RESOLVED_ACTIVE_DATE',
          date: resolveWellnessActiveDate(currentEntryDate, nextToday),
        });
        return;
      }
      dispatch({ type: 'SET_RESOLVED_ACTIVE_DATE', date: nextToday });
    };

    const initialToday = options.logicalToday || formatLogicalDate(new Date(), options.dayStartHour);
    syncLogicalDay(initialToday);
    if (options.logicalToday) {
      return undefined;
    }
    const syncToToday = () => {
      syncLogicalDay(formatLogicalDate(new Date(), options.dayStartHour));
    };
    const intervalId = window.setInterval(syncToToday, 60_000);
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        syncToToday();
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [
    activeEntryContext?.activeDate,
    isDrawerSurface,
    options.dayStartHour,
    options.entryContext?.requestId,
    options.logicalToday,
  ]);

  // 2. 全局模型 / 默认回复篇幅同步（保留 RC-3 防卡死机制：跨服务商 / 失败会话自动解黏）。
  useEffect(() => {
    const lc = lifecycleRef.current;
    if (options.settingsLoaded && !lc.hasExplicitSessionReplyLength && !lc.userSelectedReplyLength) {
      dispatch({ type: 'SET_REPLY_LENGTH', replyLength: options.defaultReplyLength });
    }

    const prevGlobalModel = lc.prevGlobalModel;
    const prevProviderPreset = lc.prevProviderPreset;
    const prevSettingsLoaded = lc.prevSettingsLoaded;
    lc.prevGlobalModel = options.normalizedModel;
    lc.prevProviderPreset = options.providerPreset;
    lc.prevSettingsLoaded = options.settingsLoaded;

    const globalModelChanged = prevGlobalModel !== options.normalizedModel;
    const globalProviderChanged = Boolean(
      prevProviderPreset && options.providerPreset && prevProviderPreset !== options.providerPreset,
    );
    const settingsJustLoaded = options.settingsLoaded && !prevSettingsLoaded;

    if (!options.normalizedModel && !globalProviderChanged && !(prevGlobalModel && globalModelChanged)) {
      return;
    }

    const currentSession = latestRef.current.state.activeSession ?? latestRef.current.chatSession;
    const currentMessages = latestRef.current.state.messages;

    let shouldSyncGlobalModel = !lc.hasExplicitSessionModel && !lc.userSelectedModel;
    if (!shouldSyncGlobalModel && (globalModelChanged || globalProviderChanged || settingsJustLoaded)) {
      const assistantMessages = currentMessages.filter((message) => message.role === 'assistant');
      const lastAssistantMessage = assistantMessages[assistantMessages.length - 1];
      const isFailedSession = lastAssistantMessage?.status === 'failed';
      const isCrossProvider = Boolean(
        globalProviderChanged
        || (
          options.settingsLoaded
          && options.providerPreset
          && currentSession?.runtimeSettings?.providerPreset
          && currentSession.runtimeSettings.providerPreset !== options.providerPreset
        ),
      );
      if (isCrossProvider || isFailedSession) {
        shouldSyncGlobalModel = true;
      } else if (!lc.userSelectedModel && options.normalizedModel) {
        const resolved = resolveSessionEffectiveModel({
          session: currentSession,
          messages: currentMessages,
          globalModel: options.normalizedModel,
          globalProviderPreset: options.settingsLoaded ? options.providerPreset : undefined,
        });
        shouldSyncGlobalModel = !resolved.isExplicitOverride;
      }
    }

    if (!shouldSyncGlobalModel) {
      return;
    }

    lc.hasExplicitSessionModel = false;
    lc.userSelectedModel = false;
    dispatch({ type: 'SET_MODEL', model: options.normalizedModel });
    if (currentSession?.id) {
      const committedCurrent = committedSessionByIdRef.current.get(currentSession.id);
      if (committedCurrent && committedCurrent.runtimeSettings?.modelSource !== 'session-override') {
        committedSessionByIdRef.current.set(currentSession.id, {
          ...committedCurrent,
          runtimeSettings: {
            ...normalizeChatRuntimeSettings(
              committedCurrent.runtimeSettings,
              latestRef.current.chatRuntimeSettings,
            ),
            model: options.normalizedModel,
            modelSource: 'global',
            ...(options.providerPreset ? { providerPreset: options.providerPreset } : {}),
          },
        });
      }
    }
    dispatch({
      type: 'UPDATE_ACTIVE_SESSION',
      updater: (current) => (
        current
          ? {
              ...current,
              runtimeSettings: {
                ...normalizeChatRuntimeSettings(
                  current.runtimeSettings,
                  latestRef.current.chatRuntimeSettings,
                ),
                model: options.normalizedModel,
                modelSource: 'global',
                ...(options.providerPreset ? { providerPreset: options.providerPreset } : {}),
              },
            }
          : current
      ),
    });
  }, [
    options.defaultReplyLength,
    options.normalizedModel,
    options.providerPreset,
    options.settingsLoaded,
  ]);

  // 3. 单一草稿落盘与入口上下文应用（无痕态严格不读不写 localStorage，保留用户正常草稿不被破坏）。
  const buildDraftSnapshot = useCallback((
    draftText: string,
    sessionIdOverride?: string | null,
  ): AIAssistantLocalDraftSnapshot => {
    const cur = latestRef.current;
    const rawTargetSessionId = sessionIdOverride !== undefined
      ? sessionIdOverride
      : cur.state.activeSession?.id;
    const trimmedTargetSessionId = typeof rawTargetSessionId === 'string'
      ? rawTargetSessionId.trim()
      : '';
    const ownerSessionId = (
      trimmedTargetSessionId && !isIncognitoChatSessionId(trimmedTargetSessionId)
        ? trimmedTargetSessionId
        : undefined
    );
    const existing = cur.isDrawerSurface
      ? readMeaningfulRecoverableDraft(cur.activeEntryContext)
      : null;
    return {
      savedAt: new Date().toISOString(),
      input: draftText,
      chatComposerText: draftText,
      ...(ownerSessionId ? { chatComposerSessionId: ownerSessionId } : {}),
      followUpInput: '',
      clarificationThread: EMPTY_CLARIFICATION_THREAD_DRAFT,
      clarificationSelections: EMPTY_CLARIFICATION_SELECTION_DRAFT,
      parseResult: null,
      chatInspectorOpen: cur.isDrawerSurface
        ? existing?.chatInspectorOpen
        : cur.state.inspectorOpen,
      chatInspectorSelection: cur.isDrawerSurface
        ? normalizeHydratedInspectorSelection(existing?.chatInspectorSelection)
        : normalizeHydratedInspectorSelection(cur.state.inspectorSelection),
    };
  }, []);

  const notifyDraftPersistFailureOnce = useCallback(() => {
    const lc = lifecycleRef.current;
    if (!lc.draftPersistFailedNotified) {
      lc.draftPersistFailedNotified = true;
      latestRef.current.options.onWriteFeedback?.({
        type: 'error',
        text: '浏览器本地草稿空间已满或存储受限，当前草稿暂未自动保存，请及时发送或清理旧草稿',
      });
    }
  }, []);

  const clearDraftPersistFailureNotice = useCallback(() => {
    const lc = lifecycleRef.current;
    if (lc.draftPersistFailedNotified) {
      lc.draftPersistFailedNotified = false;
      latestRef.current.options.onWriteFeedback?.(null);
    }
  }, []);

  const saveDraftForContextAndSession = useCallback((
    draftText: string,
    entryCtx: AIAssistantEntryContext | null,
    scopeKey: string,
    sessionId?: string | null,
  ): boolean => {
    if (isIncognitoChatSessionId(sessionId)) {
      return false;
    }
    const lc = lifecycleRef.current;
    const sessionScopeKey = getLocalAIAssistantSessionDraftScopeKey(entryCtx, sessionId);
    if (!sessionScopeKey) {
      return false;
    }
    if (!hasMeaningfulComposerText(draftText, entryCtx)) {
      clearLocalAIAssistantDraft(scopeKey);
      recordDraftScopeMutation(lc, scopeKey, true, sessionId);
      if (sessionScopeKey !== scopeKey) {
        clearLocalAIAssistantDraft(sessionScopeKey);
        recordDraftScopeMutation(lc, sessionScopeKey, true, sessionId);
      }
      clearDraftPersistFailureNotice();
      return false;
    }
    const snapshot = buildDraftSnapshot(draftText, sessionId);
    const scopePersisted = writeLocalAIAssistantDraft(snapshot, scopeKey);
    if (scopePersisted) {
      recordDraftScopeMutation(lc, scopeKey, false, sessionId);
    }
    let sessionPersisted = true;
    if (sessionScopeKey !== scopeKey) {
      sessionPersisted = writeLocalAIAssistantDraft(snapshot, sessionScopeKey);
      if (sessionPersisted) {
        recordDraftScopeMutation(lc, sessionScopeKey, false, sessionId);
      }
    }
    const persisted = scopePersisted && sessionPersisted;
    if (!persisted) {
      notifyDraftPersistFailureOnce();
    } else {
      clearDraftPersistFailureNotice();
    }
    return persisted;
  }, [buildDraftSnapshot, clearDraftPersistFailureNotice, notifyDraftPersistFailureOnce]);

  const persistComposerDraftToStorage = useCallback((draftText: string) => {
    const cur = latestRef.current;
    if (cur.state.incognito) {
      return;
    }
    const lc = lifecycleRef.current;
    const scopeKey = lc.draftScopeKey;
    const activeSid = cur.state.activeSession?.id;
    const sessionScopeKey = getLocalAIAssistantSessionDraftScopeKey(cur.activeEntryContext, activeSid);
    if (!sessionScopeKey) {
      return;
    }
    if (!hasMeaningfulComposerText(draftText, cur.activeEntryContext)) {
      if (lc.hadPersistedComposerDraft) {
        clearLocalAIAssistantDraft(scopeKey);
        recordDraftScopeMutation(lc, scopeKey, true, activeSid);
        if (sessionScopeKey !== scopeKey) {
          clearLocalAIAssistantDraft(sessionScopeKey);
          recordDraftScopeMutation(lc, sessionScopeKey, true, activeSid);
        }
        lc.hadPersistedComposerDraft = false;
      }
      clearDraftPersistFailureNotice();
      return;
    }
    const snapshot = buildDraftSnapshot(draftText, activeSid);
    const scopePersisted = writeLocalAIAssistantDraft(snapshot, scopeKey);
    if (scopePersisted) {
      recordDraftScopeMutation(lc, scopeKey, false, activeSid);
    }
    let sessionPersisted = true;
    if (sessionScopeKey !== scopeKey) {
      sessionPersisted = writeLocalAIAssistantDraft(snapshot, sessionScopeKey);
      if (sessionPersisted) {
        recordDraftScopeMutation(lc, sessionScopeKey, false, activeSid);
      }
    }
    const persisted = scopePersisted && sessionPersisted;
    lc.hadPersistedComposerDraft = persisted;
    if (!persisted) {
      notifyDraftPersistFailureOnce();
    } else {
      clearDraftPersistFailureNotice();
    }
  }, [buildDraftSnapshot, clearDraftPersistFailureNotice, notifyDraftPersistFailureOnce]);

  const clearSentComposerDraft = useCallback(() => {
    const cur = latestRef.current;
    if (cur.state.incognito) {
      return;
    }
    const lc = lifecycleRef.current;
    const scopeKey = lc.draftScopeKey;
    const activeSid = cur.state.activeSession?.id;
    clearLocalAIAssistantDraft(scopeKey);
    recordDraftScopeMutation(lc, scopeKey, true, activeSid);
    const sessionScopeKey = getLocalAIAssistantSessionDraftScopeKey(
      cur.activeEntryContext,
      activeSid,
    );
    if (sessionScopeKey && sessionScopeKey !== scopeKey) {
      clearLocalAIAssistantDraft(sessionScopeKey);
      recordDraftScopeMutation(lc, sessionScopeKey, true, activeSid);
    }
    if (activeSid) {
      const clearedKeys = clearLocalAIAssistantDraftsBySessionId(activeSid);
      for (const clearedKey of clearedKeys) {
        recordDraftScopeMutation(lc, clearedKey, true, activeSid);
      }
    }
    lc.hadPersistedComposerDraft = false;
    clearDraftPersistFailureNotice();
  }, [clearDraftPersistFailureNotice]);

  const prevIsSurfaceActiveForDraftRef = useRef(options.isSurfaceActive);
  const prevDraftPersistDepsRef = useRef({
    composerText: state.composerText,
    inspectorOpen: state.inspectorOpen,
    inspectorSelection: state.inspectorSelection,
    activeEntryContext,
  });

  useEffect(() => {
    const wasSurfaceActive = prevIsSurfaceActiveForDraftRef.current;
    prevIsSurfaceActiveForDraftRef.current = options.isSurfaceActive;
    const prevDeps = prevDraftPersistDepsRef.current;
    prevDraftPersistDepsRef.current = {
      composerText: state.composerText,
      inspectorOpen: state.inspectorOpen,
      inspectorSelection: state.inspectorSelection,
      activeEntryContext,
    };

    if (state.incognito || !options.isSurfaceActive || !wasSurfaceActive) {
      return;
    }
    const lc = lifecycleRef.current;
    if (lc.skipNextDraftPersistText !== null && lc.skipNextDraftPersistText === state.composerText) {
      lc.skipNextDraftPersistText = null;
      return;
    }
    lc.skipNextDraftPersistText = null;

    const draftDepsChanged =
      prevDeps.composerText !== state.composerText
      || prevDeps.inspectorOpen !== state.inspectorOpen
      || prevDeps.inspectorSelection !== state.inspectorSelection
      || getLocalAIAssistantDraftScopeKey(prevDeps.activeEntryContext)
        !== getLocalAIAssistantDraftScopeKey(activeEntryContext);
    if (!draftDepsChanged) {
      return;
    }

    if (hasMeaningfulComposerText(state.composerText, activeEntryContext)) {
      persistComposerDraftToStorage(state.composerText);
    } else if (lc.hadPersistedComposerDraft) {
      clearSentComposerDraft();
    }
  }, [
    activeEntryContext,
    clearSentComposerDraft,
    options.isSurfaceActive,
    persistComposerDraftToStorage,
    state.composerText,
    state.incognito,
    state.inspectorOpen,
    state.inspectorSelection,
  ]);

  useEffect(() => {
    if (!options.isSurfaceActive) {
      return;
    }
    const lc = lifecycleRef.current;
    const cur = latestRef.current;
    const incomingEntry = options.entryContext;
    if (!incomingEntry) {
      if (lc.appliedEntryRequestId === null && cur.state.workingEntryContext === null) {
        return;
      }
      if (!cur.state.incognito) {
        saveDraftForContextAndSession(
          cur.state.composerText,
          cur.activeEntryContext,
          lc.draftScopeKey,
          cur.state.activeSession?.id,
        );
      }
      lc.appliedEntryRequestId = null;
      lc.draftScopeKey = getLocalAIAssistantDraftScopeKey(null);
      dispatch({ type: 'SET_WORKING_ENTRY_CONTEXT', context: null });
      if (!cur.state.incognito) {
        const restored = readMeaningfulRecoverableDraft(null);
        const restoredText = restored?.chatComposerText?.trim() ? restored.chatComposerText : '';
        lc.skipNextDraftPersistText = restoredText;
        dispatch({ type: 'SET_COMPOSER_TEXT', value: restoredText });
        lc.hadPersistedComposerDraft = hasMeaningfulComposerText(restoredText, null);
      }
      return;
    }

    if (lc.appliedEntryRequestId === incomingEntry.requestId) {
      return;
    }

    const isInitialSameScopeMount =
      lc.appliedEntryRequestId === null
      && lc.draftScopeKey === getLocalAIAssistantDraftScopeKey(incomingEntry);
    // 切换上下文前先保存传出上下文/会话的草稿，再切换并恢复新上下文已存草稿。
    // 首次挂载且 scopeKey 未变化时跳过覆写，避免把已有草稿的 chatComposerSessionId 冲掉。
    if (!cur.state.incognito && !isInitialSameScopeMount) {
      saveDraftForContextAndSession(
        cur.state.composerText,
        cur.activeEntryContext,
        lc.draftScopeKey,
        cur.state.activeSession?.id,
      );
    }

    lc.appliedEntryRequestId = incomingEntry.requestId;
    lc.draftScopeKey = getLocalAIAssistantDraftScopeKey(incomingEntry);
    if (
      !isInitialSameScopeMount
      || cur.state.workingEntryContext?.requestId !== incomingEntry.requestId
    ) {
      dispatch({ type: 'SET_WORKING_ENTRY_CONTEXT', context: cloneEntryContext(incomingEntry) });
    }

    // AI-108: 无痕模式下切换入口上下文不静默清空用户正在输入的内容。
    if (cur.state.incognito) {
      if (incomingEntry.initialIntent === 'weekly-reflection') {
        const weeklyMode = getQuickTaskModeById('weekly-reflection');
        if (weeklyMode) {
          dispatch({ type: 'SET_ACTIVE_QUICK_MODE', mode: weeklyMode, focusComposer: true });
        }
      }
      return;
    }

    const restored = readMeaningfulRecoverableDraft(incomingEntry);
    const restoredText = restored?.chatComposerText?.trim() ? restored.chatComposerText : '';

    if (incomingEntry.initialIntent === 'weekly-reflection') {
      const normalizedSuggested = (incomingEntry.suggestedInput ?? '').trim();
      const shouldPrefill = Boolean(
        normalizedSuggested
        && normalizedSuggested !== '帮我做本周复盘'
        && normalizedSuggested !== '请帮我做一次本周复盘',
      );
      const nextText = restoredText || (shouldPrefill ? normalizedSuggested : '');
      lc.skipNextDraftPersistText = nextText;
      dispatch({ type: 'SET_COMPOSER_TEXT', value: nextText });
      lc.hadPersistedComposerDraft = hasMeaningfulComposerText(nextText, incomingEntry);
      const weeklyMode = getQuickTaskModeById('weekly-reflection');
      if (weeklyMode) {
        dispatch({ type: 'SET_ACTIVE_QUICK_MODE', mode: weeklyMode, focusComposer: true });
      }
      return;
    }

    lc.skipNextDraftPersistText = restoredText;
    dispatch({ type: 'SET_COMPOSER_TEXT', value: restoredText });
    lc.hadPersistedComposerDraft = hasMeaningfulComposerText(restoredText, incomingEntry);
  }, [
    options.entryContext,
    options.isSurfaceActive,
    saveDraftForContextAndSession,
  ]);

  // 4. 会话水合、双表面激活同步（BUG-05b）与复盘信刷新。
  const syncCurrentSurfaceSession = useCallback(async () => {
    const cur = latestRef.current;
    if (!cur.options.isSurfaceActive || cur.state.incognito) {
      return;
    }
    if (isTurnBusy()) {
      lifecycleRef.current.pendingSyncAfterTurn = true;
      return;
    }

    const lc = lifecycleRef.current;
    lc.pendingSyncAfterTurn = false;
    const seq = ++lc.sessionLoadSeq;
    const listSeq = ++lc.sessionListSeq;
    try {
      const sessions = await aiChatRepository.readActiveSessions();
      if (seq !== lc.sessionLoadSeq || isTurnBusy() || latestRef.current.state.incognito) {
        return;
      }

      for (const session of sessions) {
        lc.knownPersistedSessionIds.add(session.id);
      }

      const currentActive = latestRef.current.state.activeSession;
      const currentInDb = currentActive?.id
        ? sessions.find((session) => session.id === currentActive.id && !session.archivedAt) ?? null
        : null;

      let currentActiveWasArchived = false;
      if (currentActive?.id && !currentInDb) {
        const allSessions = await aiChatRepository.readSessions().catch(() => [] as AIChatSession[]);
        if (seq !== lc.sessionLoadSeq || isTurnBusy() || latestRef.current.state.incognito) {
          return;
        }
        const archivedRecord = allSessions.find(
          (session) => session.id === currentActive.id && Boolean(session.archivedAt),
        );
        currentActiveWasArchived = Boolean(
          currentActive.archivedAt
          || archivedRecord
          || lc.knownPersistedSessionIds.has(currentActive.id),
        );
      }

      const isWeeklyReflectionEntry =
        latestRef.current.activeEntryContext?.initialIntent === 'weekly-reflection';
      const hasExplicitEntryIntent = Boolean(
        latestRef.current.activeEntryContext?.suggestedInput?.trim(),
      );
      const rawWorkbenchPointer =
        latestRef.current.options.surfaceMode === 'workbench' && !isWeeklyReflectionEntry
          ? readLastWorkbenchAIChatSessionId()
          : null;
      const pendingWorkbenchNewId = parsePendingNewConversationPointer(rawWorkbenchPointer);
      const lastWorkbenchSessionId =
        !pendingWorkbenchNewId && !hasExplicitEntryIntent
          ? rawWorkbenchPointer
          : null;
      const lastWorkbenchSession = lastWorkbenchSessionId
        ? sessions.find((session) => session.id === lastWorkbenchSessionId && !session.archivedAt) ?? null
        : null;
      const rawTopicPointer = readAIChatActiveSessionId(latestRef.current.chatTopicKey);
      const pendingTopicNewId = parsePendingNewConversationPointer(rawTopicPointer);
      const pointerSessionId = !pendingTopicNewId ? rawTopicPointer : null;
      const pointerSession = pointerSessionId
        ? sessions.find((session) => session.id === pointerSessionId && !session.archivedAt) ?? null
        : null;
      const fallbackPersistedSession =
        lastWorkbenchSession
        ?? pointerSession
        ?? selectActiveChatSession(sessions, latestRef.current.chatTopicKeys)
        ?? null;
      const isCurrentExplicitNew = Boolean(
        currentActive?.id
        && !currentInDb
        && !currentActiveWasArchived
        && (
          lc.explicitNewConversationSessionId === currentActive.id
          || pendingWorkbenchNewId === currentActive.id
          || pendingTopicNewId === currentActive.id
        ),
      );
      const isCurrentUnsentWithDraft = Boolean(
        currentActive?.id
        && !currentInDb
        && !currentActiveWasArchived
        && latestRef.current.state.messages.length === 0
        && hasMeaningfulComposerText(
          latestRef.current.state.composerText,
          latestRef.current.activeEntryContext,
        ),
      );
      const keepCurrentPendingNew = isCurrentExplicitNew || isCurrentUnsentWithDraft;
      const pendingFallbackNewId =
        currentActiveWasArchived
        && !currentInDb
        && (pendingWorkbenchNewId || pendingTopicNewId)
          ? (pendingWorkbenchNewId ?? pendingTopicNewId)
          : null;
      const pendingFallbackPersisted = pendingFallbackNewId
        ? sessions.find((session) => session.id === pendingFallbackNewId && !session.archivedAt) ?? null
        : null;

      if (currentActiveWasArchived && currentActive?.id) {
        committedSessionByIdRef.current.delete(currentActive.id);
        uncommittedInitialBaseByIdRef.current.delete(currentActive.id);
        if (lc.preIncognitoSession?.id === currentActive.id) {
          lc.preIncognitoSession = null;
        }
        if (readAIChatActiveSessionId(latestRef.current.chatTopicKey) === currentActive.id) {
          writeAIChatActiveSessionId(latestRef.current.chatTopicKey, null);
        }
        if (readLastWorkbenchAIChatSessionId() === currentActive.id) {
          writeLastWorkbenchAIChatSessionId(null);
        }

        if (!fallbackPersistedSession) {
          const allExecutions = await aiChatRepository.readAllExecutions().catch(() => null);
          if (seq !== lc.sessionLoadSeq || isTurnBusy() || latestRef.current.state.incognito) {
            return;
          }
          const latest = latestRef.current;
          const freshSession = createTransientAIChatSession({
            id: createEphemeralAIChatSessionId(latest.chatTopicKey),
            topicKey: latest.chatTopicKey,
            activeDate: latest.effectiveActiveDate,
            runtimeSettings: {
              ...latest.chatRuntimeSettings,
              ...(latest.options.normalizedModel ? { model: latest.options.normalizedModel } : {}),
              modelSource: 'global',
              ...(latest.options.providerPreset ? { providerPreset: latest.options.providerPreset } : {}),
            },
            toolState: latest.state.chatToolState,
          });
          lc.hasExplicitSessionModel = false;
          lc.userSelectedModel = false;
          lc.hasExplicitSessionReplyLength = false;
          lc.userSelectedReplyLength = false;
          latest.options.bridgeCallbacksRef?.current?.resetTransientState();
          dispatch({
            type: 'HYDRATE_SESSION_BUNDLE',
            ...(listSeq === lc.sessionListSeq ? { sessions } : {}),
            session: freshSession,
            messages: [],
            executions: [],
            ...(allExecutions ? { persistedExecutions: allExecutions, allExecutionsLoaded: true } : {}),
            clarifications: [],
            composerText: '',
            inspectorSelection: null,
            ...(latest.options.normalizedModel ? { chatModel: latest.options.normalizedModel } : {}),
            chatReasoningEffort: 'default',
            chatReplyLength: latest.options.defaultReplyLength,
            chatToolState: normalizeChatToolState(freshSession.toolState),
          });
          dispatch({ type: 'SET_ACTIVE_QUICK_MODE', mode: null });
          clearLocalAIAssistantDraft(lc.draftScopeKey);
          recordDraftScopeMutation(lc, lc.draftScopeKey, true);
          lc.hadPersistedComposerDraft = false;
          return;
        }
      }

      const targetSession = currentActiveWasArchived
        ? (
            pendingFallbackPersisted
            ?? (
              pendingFallbackNewId
                ? createTransientAIChatSession({
                    id: pendingFallbackNewId,
                    topicKey: latestRef.current.chatTopicKey,
                    activeDate: latestRef.current.effectiveActiveDate,
                    runtimeSettings: latestRef.current.chatRuntimeSettings,
                    toolState: latestRef.current.state.chatToolState,
                  })
                : fallbackPersistedSession
            )
          )
        : (
            currentInDb
            ?? (keepCurrentPendingNew ? currentActive : null)
            ?? (latestRef.current.state.messages.length === 0 ? fallbackPersistedSession : null)
            ?? currentActive
          );

      if (!targetSession) {
        if (listSeq === lc.sessionListSeq) {
          dispatch({ type: 'SET_SESSIONS', sessions });
        }
        return;
      }

      const [messages, executions, pendingRuns, allExecutions] = await Promise.all([
        aiChatRepository.readMessages(targetSession.id),
        aiChatRepository.readExecutions(targetSession.id),
        isAgentRuntimeAvailable()
          ? listPendingAgentRuns(targetSession.id).catch(() => [] as AgentPendingRunSummary[])
          : Promise.resolve([] as AgentPendingRunSummary[]),
        aiChatRepository.readAllExecutions().catch(() => null),
      ]);

      if (seq !== lc.sessionLoadSeq || isTurnBusy() || latestRef.current.state.incognito) {
        return;
      }

      const targetIsPersisted = sessions.some((session) => session.id === targetSession.id);
      const nextRuntimeSettings = normalizeChatRuntimeSettings(
        targetSession.runtimeSettings,
        latestRef.current.chatRuntimeSettings,
      );
      const nextToolState = normalizeChatToolState(targetSession.toolState);
      const latestSettingsLoaded = latestRef.current.options.settingsLoaded;
      const latestGlobalModel = latestSettingsLoaded ? latestRef.current.options.normalizedModel : '';
      const latestProviderPreset = latestSettingsLoaded
        ? latestRef.current.options.providerPreset
        : undefined;
      const modelResolution = resolveSessionEffectiveModel({
        session: targetIsPersisted ? targetSession : null,
        messages,
        globalModel: latestGlobalModel,
        globalProviderPreset: latestProviderPreset,
      });
      const isCrossProviderTarget = Boolean(
        latestSettingsLoaded
        && latestProviderPreset
        && targetSession.runtimeSettings?.providerPreset
        && targetSession.runtimeSettings.providerPreset !== latestProviderPreset,
      );
      const effectiveNonOverrideModel = isCrossProviderTarget
        ? latestGlobalModel
        : (modelResolution.model || latestGlobalModel);
      const resolvedSession: AIChatSession = (
        !modelResolution.isExplicitOverride
        && latestSettingsLoaded
        && effectiveNonOverrideModel !== targetSession.runtimeSettings?.model
      )
        ? {
            ...targetSession,
            runtimeSettings: {
              ...nextRuntimeSettings,
              model: effectiveNonOverrideModel,
              modelSource: 'global',
              ...(latestProviderPreset ? { providerPreset: latestProviderPreset } : {}),
            },
          }
        : targetSession;

      let resolvedChatModel: string | undefined;
      if (targetIsPersisted && modelResolution.isExplicitOverride && modelResolution.model) {
        lc.hasExplicitSessionModel = true;
        lc.userSelectedModel = false;
        resolvedChatModel = modelResolution.model;
      } else if (latestSettingsLoaded) {
        lc.hasExplicitSessionModel = false;
        lc.userSelectedModel = false;
        resolvedChatModel = effectiveNonOverrideModel;
      } else if (targetIsPersisted && nextRuntimeSettings.model) {
        resolvedChatModel = nextRuntimeSettings.model;
      }

      const persistedReplyLength = targetIsPersisted
        ? targetSession.runtimeSettings?.replyLength
        : undefined;
      let resolvedReplyLength: AIReplyLength | undefined;
      if (targetIsPersisted && persistedReplyLength) {
        lc.hasExplicitSessionReplyLength = true;
        lc.userSelectedReplyLength = false;
        resolvedReplyLength = nextRuntimeSettings.replyLength;
      } else if (latestSettingsLoaded) {
        lc.hasExplicitSessionReplyLength = false;
        lc.userSelectedReplyLength = false;
        resolvedReplyLength = latestRef.current.options.defaultReplyLength;
      }

      const entryCtx = latestRef.current.activeEntryContext;
      const sessionDraftKey = getLocalAIAssistantSessionDraftScopeKey(entryCtx, resolvedSession.id);
      const baseScopeKey = lc.draftScopeKey;
      let syncedComposerText: string | undefined;
      if (!currentActiveWasArchived && sessionDraftKey) {
        const sessionMut = sessionDraftKey !== baseScopeKey
          ? draftMutationByScope.get(sessionDraftKey)
          : undefined;
        const baseMut = draftMutationByScope.get(baseScopeKey);
        const effectiveMutEntry = sessionDraftKey !== baseScopeKey && sessionMut
          ? { key: sessionDraftKey, mut: sessionMut, fromBase: false }
          : baseMut
            ? { key: baseScopeKey, mut: baseMut, fromBase: sessionDraftKey !== baseScopeKey }
            : null;
        if (effectiveMutEntry) {
          const lastSeenRev = lc.lastSeenDraftRevByScope.get(effectiveMutEntry.key) ?? 0;
          if (effectiveMutEntry.mut.rev > lastSeenRev) {
            const sessionDraft = sessionDraftKey !== baseScopeKey
              ? readLocalAIAssistantDraft(sessionDraftKey)
              : null;
            const baseDraft = readLocalAIAssistantDraft(baseScopeKey);
            // AI-033: 回退读取或跟随 baseScopeKey 清理时校验 chatComposerSessionId 归属，杜绝跨会话串草稿/误清空。
            const baseOwnedByTarget = effectiveMutEntry.fromBase
              ? (
                  effectiveMutEntry.mut.ownerSessionId
                    ? effectiveMutEntry.mut.ownerSessionId === resolvedSession.id
                    : isBaseDraftOwnedBySession(baseDraft, resolvedSession.id)
                )
              : true;
            if (!effectiveMutEntry.fromBase || baseOwnedByTarget) {
              const effectiveDraft = sessionDraft ?? (baseOwnedByTarget ? baseDraft : null);
              syncedComposerText = effectiveMutEntry.mut.cleared || !effectiveDraft
                ? ''
                : (effectiveDraft.chatComposerText ?? '');
              lc.hadPersistedComposerDraft = hasMeaningfulComposerText(syncedComposerText, entryCtx);
              lc.skipNextDraftPersistText =
                syncedComposerText !== latestRef.current.state.composerText
                  ? syncedComposerText
                  : null;
            }
            lc.lastSeenDraftRevByScope.set(effectiveMutEntry.key, effectiveMutEntry.mut.rev);
            if (baseMut) {
              lc.lastSeenDraftRevByScope.set(baseScopeKey, baseMut.rev);
            }
            if (sessionMut) {
              lc.lastSeenDraftRevByScope.set(sessionDraftKey, sessionMut.rev);
            }
          }
        }
      }

      if (currentActiveWasArchived) {
        latestRef.current.options.bridgeCallbacksRef?.current?.resetTransientState();
      }
      if (targetIsPersisted) {
        committedSessionByIdRef.current.set(resolvedSession.id, resolvedSession);
        uncommittedInitialBaseByIdRef.current.delete(resolvedSession.id);
      }
      latestRef.current.options.bridgeCallbacksRef?.current?.setPendingRuns(pendingRuns);
      dispatch({
        type: 'HYDRATE_SESSION_BUNDLE',
        ...(listSeq === lc.sessionListSeq ? { sessions } : {}),
        session: resolvedSession,
        messages,
        executions,
        ...(allExecutions ? { persistedExecutions: allExecutions, allExecutionsLoaded: true } : {}),
        clarifications: resolvedSession.clarifications ?? [],
        ...(currentActiveWasArchived
          ? { composerText: '', inspectorSelection: null }
          : syncedComposerText !== undefined
            ? { composerText: syncedComposerText }
            : {}),
        ...(resolvedChatModel !== undefined ? { chatModel: resolvedChatModel } : {}),
        chatReasoningEffort: nextRuntimeSettings.reasoningEffort ?? 'default',
        ...(resolvedReplyLength ? { chatReplyLength: resolvedReplyLength } : {}),
        chatToolState: nextToolState,
      });
      if (currentActiveWasArchived) {
        dispatch({ type: 'SET_ACTIVE_QUICK_MODE', mode: null });
        clearLocalAIAssistantDraft(lc.draftScopeKey);
        recordDraftScopeMutation(lc, lc.draftScopeKey, true);
        lc.hadPersistedComposerDraft = false;
        writeAIChatActiveSessionId(latestRef.current.chatTopicKey, resolvedSession.id);
        if (latestRef.current.options.surfaceMode === 'workbench') {
          writeLastWorkbenchAIChatSessionId(resolvedSession.id);
        }
      }
    } catch {
      // 同步拉取失败保留当前内存会话，不打断交互。
    }
  }, [isTurnBusy]);

  useEffect(() => {
    if (!options.isSurfaceActive) {
      lifecycleRef.current.prevIsSurfaceActive = false;
      return undefined;
    }

    let cancelled = false;
    const lc = lifecycleRef.current;
    const currentScopeKey = `${chatTopicKey}::${effectiveActiveDate}`;

    // 刷新复盘信并仅在活跃态监听 DB 更新与表面同步事件（BUG-05b）。
    const refreshLetters = () => {
      void listActiveReflectionLetters()
        .then((letters) => {
          if (!cancelled) {
            dispatch({ type: 'SET_REFLECTION_LETTERS', letters });
          }
        })
        .catch(() => {
          if (!cancelled) {
            dispatch({ type: 'SET_REFLECTION_LETTERS', letters: [] });
          }
        });
    };
    refreshLetters();

    const handleDbUpdated = (event: Event) => {
      const detail = (event as CustomEvent<{ key?: string } | undefined>).detail;
      if (!detail?.key || detail.key === 'reflectionLetters' || detail.key === 'all') {
        refreshLetters();
      }
      if (detail?.key === 'all') {
        sessionApprovalDraftCache.clear();
        if (!lc.syncTriggeredThisTurn && !isTurnBusy()) {
          void syncCurrentSurfaceSession();
        }
      }
    };
    const handleSurfaceSync = () => {
      if (lc.syncTriggeredThisTurn) {
        return;
      }
      void syncCurrentSurfaceSession();
    };
    window.addEventListener(DB_UPDATED_EVENT, handleDbUpdated as EventListener);
    window.addEventListener(AI_SURFACE_SYNC_EVENT, handleSurfaceSync);

    const prevTrigger = lc.prevSurfaceTrigger;
    const prevActive = lc.prevIsSurfaceActive;
    const entryRequestId = options.entryContext?.requestId ?? null;
    lc.prevSurfaceTrigger = { surfaceMode: options.surfaceMode, entryRequestId };
    lc.prevIsSurfaceActive = options.isSurfaceActive;

    const needsInitialHydrate = lc.hasHydratedScope !== currentScopeKey;
    if (needsInitialHydrate) {
      let completed = false;
      lc.hasHydratedScope = currentScopeKey;
      lc.surfaceActivationMounted = true;
      markSyncTriggeredThisTurn();
      lc.hasExplicitSessionModel = false;
      lc.userSelectedModel = false;
      lc.hasExplicitSessionReplyLength = false;
      lc.userSelectedReplyLength = false;

      const hydrateChatState = async () => {
        const seq = ++lc.sessionLoadSeq;
        const listSeq = ++lc.sessionListSeq;
        if (isTurnBusy()) {
          if (!cancelled && lc.hasHydratedScope === currentScopeKey) {
            lc.hasHydratedScope = null;
            lc.pendingHydrateAfterTurn = true;
          }
          return;
        }
        try {
          let allExecutionsLoaded = false;
          const [sessions, allExecutions] = await Promise.all([
            aiChatRepository.readActiveSessions(),
            aiChatRepository.readAllExecutions().then(
              (rows) => {
                allExecutionsLoaded = true;
                return rows;
              },
              () => [] as AIActionExecution[],
            ),
          ]);
          if (cancelled || seq !== lc.sessionLoadSeq || isTurnBusy()) {
            if (!cancelled && isTurnBusy() && lc.hasHydratedScope === currentScopeKey) {
              lc.hasHydratedScope = null;
              lc.pendingHydrateAfterTurn = true;
            }
            return;
          }
          for (const session of sessions) {
            lc.knownPersistedSessionIds.add(session.id);
          }
          if (latestRef.current.state.incognito) {
            if (listSeq === lc.sessionListSeq) {
              dispatch({ type: 'SET_SESSIONS', sessions });
            }
            completed = true;
            return;
          }
          const isWeeklyReflectionEntry =
            latestRef.current.activeEntryContext?.initialIntent === 'weekly-reflection';
          const hasExplicitEntryIntent = Boolean(
            latestRef.current.activeEntryContext?.suggestedInput?.trim(),
          );
          const rawWorkbenchPointer =
            options.surfaceMode === 'workbench' && !isWeeklyReflectionEntry
              ? readLastWorkbenchAIChatSessionId()
              : null;
          const pendingWorkbenchNewId = parsePendingNewConversationPointer(rawWorkbenchPointer);
          const lastWorkbenchSessionId =
            !pendingWorkbenchNewId && !hasExplicitEntryIntent
              ? rawWorkbenchPointer
              : null;
          const lastWorkbenchSession = lastWorkbenchSessionId
            ? sessions.find((session) => session.id === lastWorkbenchSessionId && !session.archivedAt)
            : null;
          const rawTopicPointer = readAIChatActiveSessionId(chatTopicKey);
          const pendingTopicNewId = parsePendingNewConversationPointer(rawTopicPointer);
          const pointerSessionId = !pendingTopicNewId ? rawTopicPointer : null;
          const pointerSession = pointerSessionId
            ? sessions.find((session) => session.id === pointerSessionId && !session.archivedAt)
            : null;

          const pendingCandidateId = pendingWorkbenchNewId ?? pendingTopicNewId ?? null;
          const pendingCandidatePersisted = pendingCandidateId
            ? sessions.find((session) => session.id === pendingCandidateId && !session.archivedAt) ?? null
            : null;
          const pendingNewSessionId =
            pendingCandidateId && !pendingCandidatePersisted
              ? pendingCandidateId
              : null;

          const persistedSession =
            pendingCandidatePersisted
            ?? (
              pendingNewSessionId
                ? null
                : (
                    lastWorkbenchSession
                    ?? pointerSession
                    ?? selectActiveChatSession(sessions, chatTopicKeys)
                    ?? null
                  )
            );
          lc.explicitNewConversationSessionId = pendingNewSessionId;
          const selectedSession = persistedSession
            ?? createTransientAIChatSession({
              ...(pendingNewSessionId ? { id: pendingNewSessionId } : {}),
              topicKey: chatTopicKey,
              activeDate: effectiveActiveDate,
              runtimeSettings: latestRef.current.chatRuntimeSettings,
              toolState: latestRef.current.state.chatToolState,
            });
          const [messages, executions, pendingRuns] = await Promise.all([
            aiChatRepository.readMessages(selectedSession.id),
            aiChatRepository.readExecutions(selectedSession.id),
            isAgentRuntimeAvailable() && !latestRef.current.state.incognito
              ? listPendingAgentRuns(selectedSession.id).catch(() => [] as AgentPendingRunSummary[])
              : Promise.resolve([] as AgentPendingRunSummary[]),
          ]);
          if (cancelled || seq !== lc.sessionLoadSeq || isTurnBusy()) {
            if (!cancelled && isTurnBusy() && lc.hasHydratedScope === currentScopeKey) {
              lc.hasHydratedScope = null;
              lc.pendingHydrateAfterTurn = true;
            }
            return;
          }
          if (latestRef.current.state.incognito) {
            if (listSeq === lc.sessionListSeq) {
              dispatch({ type: 'SET_SESSIONS', sessions });
            }
            completed = true;
            return;
          }

          const nextRuntimeSettings = normalizeChatRuntimeSettings(
            selectedSession.runtimeSettings,
            latestRef.current.chatRuntimeSettings,
          );
          const nextToolState = normalizeChatToolState(selectedSession.toolState);
          const latestSettingsLoaded = latestRef.current.options.settingsLoaded;
          const latestGlobalModel = latestSettingsLoaded ? latestRef.current.options.normalizedModel : '';
          const latestProviderPreset = latestSettingsLoaded
            ? latestRef.current.options.providerPreset
            : undefined;
          const modelResolution = resolveSessionEffectiveModel({
            session: persistedSession,
            messages,
            globalModel: latestGlobalModel,
            globalProviderPreset: latestProviderPreset,
          });
          const isCrossProviderSelected = Boolean(
            latestSettingsLoaded
            && latestProviderPreset
            && selectedSession.runtimeSettings?.providerPreset
            && selectedSession.runtimeSettings.providerPreset !== latestProviderPreset,
          );
          const effectiveNonOverrideModel = isCrossProviderSelected
            ? latestGlobalModel
            : (modelResolution.model || latestGlobalModel);
          const resolvedSession: AIChatSession = (
            !modelResolution.isExplicitOverride
            && latestSettingsLoaded
            && effectiveNonOverrideModel !== selectedSession.runtimeSettings?.model
          )
            ? {
                ...selectedSession,
                runtimeSettings: {
                  ...nextRuntimeSettings,
                  model: effectiveNonOverrideModel,
                  modelSource: 'global',
                  ...(latestProviderPreset ? { providerPreset: latestProviderPreset } : {}),
                },
              }
            : selectedSession;

          let resolvedChatModel: string | undefined;
          if (persistedSession && modelResolution.isExplicitOverride && modelResolution.model) {
            lc.hasExplicitSessionModel = true;
            resolvedChatModel = modelResolution.model;
          } else if (latestSettingsLoaded) {
            lc.hasExplicitSessionModel = false;
            resolvedChatModel = effectiveNonOverrideModel;
          } else {
            lc.hasExplicitSessionModel = false;
            if (!lc.userSelectedModel) {
              resolvedChatModel = '';
            }
          }

          const persistedReplyLength = persistedSession?.runtimeSettings?.replyLength;
          let resolvedReplyLength: AIReplyLength | undefined;
          if (persistedSession && persistedReplyLength) {
            lc.hasExplicitSessionReplyLength = true;
            resolvedReplyLength = persistedReplyLength;
          } else if (latestSettingsLoaded) {
            lc.hasExplicitSessionReplyLength = false;
            resolvedReplyLength = latestRef.current.options.defaultReplyLength;
          } else {
            lc.hasExplicitSessionReplyLength = false;
          }

          if (options.surfaceMode === 'workbench' && persistedSession) {
            writeLastWorkbenchAIChatSessionId(persistedSession.id);
          }
          if (!latestRef.current.state.incognito) {
            latestRef.current.options.bridgeCallbacksRef?.current?.setPendingRuns(pendingRuns);
          }

          let restoredSessionComposerText: string | undefined;
          const activeEntryCtx = latestRef.current.activeEntryContext;
          const canRestoreHydratedComposer =
            !lc.userEditedComposerSinceMount
            && latestRef.current.state.composerText === lc.initialHydratedComposerText;
          if (pendingNewSessionId) {
            const directSessionDraftKey = getLocalAIAssistantSessionDraftScopeKey(
              activeEntryCtx,
              pendingNewSessionId,
            );
            const directSessionDraft = readLocalAIAssistantDraft(directSessionDraftKey);
            const matchedDraft = directSessionDraft
              ?? findLocalAIAssistantDraftBySessionId(pendingNewSessionId)?.snapshot
              ?? null;
            if (canRestoreHydratedComposer) {
              if (matchedDraft?.chatComposerText?.trim()) {
                restoredSessionComposerText = matchedDraft.chatComposerText;
                lc.hadPersistedComposerDraft = true;
                lc.skipNextDraftPersistText =
                  restoredSessionComposerText !== latestRef.current.state.composerText
                    ? restoredSessionComposerText
                    : null;
              } else {
                const baseDraft = readMeaningfulRecoverableDraft(activeEntryCtx);
                if (
                  baseDraft?.chatComposerSessionId
                  && baseDraft.chatComposerSessionId !== pendingNewSessionId
                ) {
                  restoredSessionComposerText = '';
                  lc.hadPersistedComposerDraft = false;
                  lc.skipNextDraftPersistText =
                    latestRef.current.state.composerText !== '' ? '' : null;
                }
              }
            }
          } else if (persistedSession) {
            const sessionDraftKey = getLocalAIAssistantSessionDraftScopeKey(
              activeEntryCtx,
              persistedSession.id,
            );
            const sessionDraft = sessionDraftKey ? readLocalAIAssistantDraft(sessionDraftKey) : null;
            const baseDraft = readMeaningfulRecoverableDraft(activeEntryCtx);
            const hasForeignBaseDraft = !isBaseDraftOwnedBySession(baseDraft, persistedSession.id);
            if (canRestoreHydratedComposer && hasForeignBaseDraft) {
              const ownText = sessionDraft?.chatComposerText?.trim()
                ? sessionDraft.chatComposerText
                : '';
              restoredSessionComposerText = ownText;
              lc.hadPersistedComposerDraft = hasMeaningfulComposerText(ownText, activeEntryCtx);
              lc.skipNextDraftPersistText =
                ownText !== latestRef.current.state.composerText ? ownText : null;
            } else if (
              !hasMeaningfulComposerText(
                latestRef.current.state.composerText,
                activeEntryCtx,
              )
            ) {
              if (sessionDraft?.chatComposerText?.trim()) {
                restoredSessionComposerText = sessionDraft.chatComposerText;
                lc.hadPersistedComposerDraft = true;
              }
            }
          }

          const hydratedSessionDraftKey = getLocalAIAssistantSessionDraftScopeKey(
            latestRef.current.activeEntryContext,
            resolvedSession.id,
          );
          const baseScopeMut = draftMutationByScope.get(lc.draftScopeKey);
          if (baseScopeMut) {
            lc.lastSeenDraftRevByScope.set(lc.draftScopeKey, baseScopeMut.rev);
          }
          if (hydratedSessionDraftKey && hydratedSessionDraftKey !== lc.draftScopeKey) {
            const sessionScopeMut = draftMutationByScope.get(hydratedSessionDraftKey);
            if (sessionScopeMut) {
              lc.lastSeenDraftRevByScope.set(hydratedSessionDraftKey, sessionScopeMut.rev);
            }
          }

          lc.pendingHydrateAfterTurn = false;
          if (persistedSession) {
            committedSessionByIdRef.current.set(resolvedSession.id, resolvedSession);
            uncommittedInitialBaseByIdRef.current.delete(resolvedSession.id);
          }
          dispatch({
            type: 'HYDRATE_SESSION_BUNDLE',
            ...(listSeq === lc.sessionListSeq ? { sessions } : {}),
            session: resolvedSession,
            messages,
            executions,
            persistedExecutions: allExecutions,
            allExecutionsLoaded,
            hydrationError: null,
            clarifications: resolvedSession.clarifications ?? [],
            ...(restoredSessionComposerText !== undefined
              ? { composerText: restoredSessionComposerText }
              : {}),
            ...(resolvedChatModel !== undefined ? { chatModel: resolvedChatModel } : {}),
            chatReasoningEffort: nextRuntimeSettings.reasoningEffort ?? 'default',
            ...(resolvedReplyLength ? { chatReplyLength: resolvedReplyLength } : {}),
            chatToolState: nextToolState,
          });
          completed = true;
        } catch (error) {
          if (!cancelled && seq === lc.sessionLoadSeq && !isTurnBusy()) {
            dispatch({
              type: 'HYDRATE_SESSION_BUNDLE',
              session: latestRef.current.chatSession,
              clarifications: [],
              allExecutionsLoaded: false,
              hydrationError: toUserFriendlyErrorMessage(
                error,
                '读取本地对话记录失败，请稍后重试。',
              ),
            });
            completed = true;
          }
        }
      };

      void hydrateChatState();
      return () => {
        cancelled = true;
        window.removeEventListener(DB_UPDATED_EVENT, handleDbUpdated as EventListener);
        window.removeEventListener(AI_SURFACE_SYNC_EVENT, handleSurfaceSync);
        if (!completed && lc.hasHydratedScope === currentScopeKey) {
          lc.hasHydratedScope = null;
        }
      };
    }

    if (lc.surfaceActivationMounted) {
      const becameActive = !prevActive && options.isSurfaceActive;
      const triggerChanged =
        prevTrigger.surfaceMode !== options.surfaceMode
        || prevTrigger.entryRequestId !== entryRequestId;
      if ((becameActive || triggerChanged) && !lc.syncTriggeredThisTurn) {
        markSyncTriggeredThisTurn();
        void syncCurrentSurfaceSession();
      }
    } else {
      lc.surfaceActivationMounted = true;
    }

    return () => {
      cancelled = true;
      window.removeEventListener(DB_UPDATED_EVENT, handleDbUpdated as EventListener);
      window.removeEventListener(AI_SURFACE_SYNC_EVENT, handleSurfaceSync);
    };
  }, [
    chatTopicKey,
    chatTopicKeys,
    effectiveActiveDate,
    isTurnBusy,
    markSyncTriggeredThisTurn,
    options.entryContext?.requestId,
    options.isSurfaceActive,
    options.surfaceMode,
    state.hydrationRetryTick,
    syncCurrentSurfaceSession,
  ]);

  const onTurnSettled = useCallback(() => {
    const lc = lifecycleRef.current;
    if (!lc.mounted || !latestRef.current.options.isSurfaceActive || isTurnBusy()) {
      return;
    }
    if (lc.pendingHydrateAfterTurn) {
      lc.pendingHydrateAfterTurn = false;
      lc.pendingSyncAfterTurn = false;
      dispatch({ type: 'RETRY_PENDING_HYDRATE' });
      return;
    }
    if (lc.pendingSyncAfterTurn) {
      lc.pendingSyncAfterTurn = false;
      void syncCurrentSurfaceSession();
    }
  }, [isTurnBusy, syncCurrentSurfaceSession]);

  // 同步非活跃态标记（false 切换时需要记录 prevIsSurfaceActive，以便下次 false -> true 精准触发 resync）。
  useEffect(() => {
    if (!options.isSurfaceActive) {
      lifecycleRef.current.prevIsSurfaceActive = false;
    }
  }, [options.isSurfaceActive]);

  // 5. 卸载时标记卸载态；若处于无痕态，自动 reject 后台残留的无痕待审批单（绝不泄漏挂起检查点）。
  useEffect(() => {
    const lifecycle = lifecycleRef.current;
    lifecycle.mounted = true;
    return () => {
      lifecycle.mounted = false;
      if (latestRef.current.state.incognito) {
        latestRef.current.options.bridgeCallbacksRef?.current?.cleanupIncognitoPendingRuns();
      }
    };
  }, []);

  const persistSessionPatch = useCallback(async (
    patchOrUpdater: Partial<AIChatSession> | ((committedBase: AIChatSession) => Partial<AIChatSession>),
    patchOptions?: {
      baseSession?: AIChatSession | null;
      allowCrossSessionPersist?: boolean;
      alreadySerialized?: boolean;
      preferLiveSettings?: boolean;
    },
  ): Promise<AIChatSession> => {
    const execute = async (): Promise<AIChatSession> => {
      const cur = latestRef.current;
      const lc = lifecycleRef.current;
      const nowIso = new Date().toISOString();
      const baseSession = patchOptions?.baseSession ?? cur.state.activeSession ?? cur.chatSession;
      const targetSessionId = baseSession.id;
      const currentSessionId = (cur.state.activeSession ?? cur.chatSession).id;

      if (
        isIncognitoChatSessionId(targetSessionId)
        || (cur.state.incognito && !patchOptions?.allowCrossSessionPersist)
      ) {
        const incognitoPatch = typeof patchOrUpdater === 'function'
          ? patchOrUpdater(baseSession)
          : patchOrUpdater;
        const incognitoNext: AIChatSession = {
          ...baseSession,
          topicKey: baseSession.topicKey ?? cur.chatTopicKey,
          activeDate: baseSession.activeDate ?? cur.effectiveActiveDate,
          runtimeSettings: incognitoPatch.runtimeSettings ?? baseSession.runtimeSettings ?? cur.chatRuntimeSettings,
          toolState: incognitoPatch.toolState ?? baseSession.toolState ?? cur.state.chatToolState,
          ...incognitoPatch,
          updatedAt: nowIso,
          archivedAt: incognitoPatch.archivedAt ?? baseSession.archivedAt ?? null,
        };
        if (lc.mounted && incognitoNext.id === currentSessionId && !cur.state.incognito) {
          dispatch({ type: 'SET_ACTIVE_SESSION', session: incognitoNext });
        }
        return incognitoNext;
      }

      if (lc.deletingSessionIds.has(targetSessionId)) {
        const deletingPatch = typeof patchOrUpdater === 'function'
          ? patchOrUpdater(baseSession)
          : patchOrUpdater;
        if (!deletingPatch.archivedAt) {
          return {
            ...baseSession,
            archivedAt: baseSession.archivedAt ?? nowIso,
          };
        }
      }

      let persistedLatest: AIChatSession | undefined;
      if (patchOptions?.allowCrossSessionPersist && typeof aiChatRepository.readSessions === 'function') {
        const allSessions = await aiChatRepository.readSessions().catch(() => [] as AIChatSession[]);
        persistedLatest = Array.isArray(allSessions)
          ? allSessions.find((item) => item.id === targetSessionId)
          : undefined;
      }

      const liveActive = cur.state.activeSession?.id === targetSessionId
        ? cur.state.activeSession
        : null;
      const committedBase = committedSessionByIdRef.current.get(targetSessionId) ?? null;
      const uncommittedInitialBase = uncommittedInitialBaseByIdRef.current.get(targetSessionId) ?? null;
      const mergedBase = patchOptions?.allowCrossSessionPersist
        ? (persistedLatest ?? committedBase ?? liveActive ?? uncommittedInitialBase ?? baseSession)
        : (committedBase ?? uncommittedInitialBase ?? liveActive ?? baseSession);

      const patch = typeof patchOrUpdater === 'function'
        ? patchOrUpdater(mergedBase)
        : patchOrUpdater;

      if ((persistedLatest?.archivedAt || liveActive?.archivedAt) && !patch.archivedAt) {
        return persistedLatest ?? liveActive!;
      }

      const candidateCleared = [
        patch.contextClearedAt,
        persistedLatest?.contextClearedAt,
        liveActive?.contextClearedAt,
        mergedBase.contextClearedAt,
        baseSession.contextClearedAt,
      ]
        .filter((item): item is string => typeof item === 'string' && item.length > 0)
        .sort()
        .pop();

      const resolvedTitle =
        patch.title && shouldDeriveConversationTitle(mergedBase)
          ? patch.title
          : mergedBase.title;

      const baseRuntimeSettings =
        patch.runtimeSettings
        ?? committedBase?.runtimeSettings
        ?? persistedLatest?.runtimeSettings
        ?? mergedBase.runtimeSettings
        ?? cur.chatRuntimeSettings;
      // AI-140: preferLiveSettings 不读取排队中尚未落盘（可能随后失败）的乐观设置字段。
      const resolvedRuntimeSettings = patchOptions?.preferLiveSettings
        ? {
            ...(liveActive ? cur.chatRuntimeSettings : baseRuntimeSettings),
            ...(lc.pendingModelRollback?.sessionId === targetSessionId
              ? {
                  model: baseRuntimeSettings.model,
                  modelSource: baseRuntimeSettings.modelSource,
                  providerPreset: baseRuntimeSettings.providerPreset,
                }
              : {}),
            ...(lc.pendingReasoningEffortRollback?.sessionId === targetSessionId
              ? { reasoningEffort: baseRuntimeSettings.reasoningEffort }
              : {}),
            ...(lc.pendingReplyLengthRollback?.sessionId === targetSessionId
              ? { replyLength: baseRuntimeSettings.replyLength }
              : {}),
          }
        : (
            patch.runtimeSettings
            ?? mergedBase.runtimeSettings
            ?? persistedLatest?.runtimeSettings
            ?? liveActive?.runtimeSettings
            ?? baseSession.runtimeSettings
            ?? cur.chatRuntimeSettings
          );

      const baseToolState =
        patch.toolState
        ?? committedBase?.toolState
        ?? persistedLatest?.toolState
        ?? mergedBase.toolState
        ?? cur.state.chatToolState;
      const resolvedToolState = patchOptions?.preferLiveSettings
        ? (
            liveActive && lc.pendingToolStateRollback?.sessionId !== targetSessionId
              ? cur.state.chatToolState
              : baseToolState
          )
        : (
            patch.toolState
            ?? mergedBase.toolState
            ?? persistedLatest?.toolState
            ?? liveActive?.toolState
            ?? baseSession.toolState
            ?? cur.state.chatToolState
          );

      const nextSession: AIChatSession = {
        ...mergedBase,
        topicKey: mergedBase.topicKey ?? cur.chatTopicKey,
        activeDate: patch.activeDate ?? mergedBase.activeDate ?? cur.effectiveActiveDate,
        ...patch,
        title: resolvedTitle,
        runtimeSettings: resolvedRuntimeSettings,
        toolState: resolvedToolState,
        ...(candidateCleared !== undefined ? { contextClearedAt: candidateCleared } : {}),
        updatedAt: nowIso,
        archivedAt: patch.archivedAt ?? mergedBase.archivedAt ?? null,
      };

      await aiChatRepository.saveSession(nextSession);
      committedSessionByIdRef.current.set(nextSession.id, nextSession);
      uncommittedInitialBaseByIdRef.current.delete(nextSession.id);
      const latestAfterSaveId = (
        latestRef.current.state.activeSession ?? latestRef.current.chatSession
      ).id;
      if (
        lc.mounted
        && nextSession.id === latestAfterSaveId
        && !latestRef.current.state.incognito
        && !lc.deletingSessionIds.has(nextSession.id)
      ) {
        dispatch({ type: 'SET_ACTIVE_SESSION', session: nextSession });
      }
      lc.knownPersistedSessionIds.add(nextSession.id);
      if (lc.explicitNewConversationSessionId === nextSession.id) {
        lc.explicitNewConversationSessionId = null;
      }
      if (nextSession.id === latestAfterSaveId && !cur.state.incognito) {
        writeAIChatActiveSessionId(cur.chatTopicKey, nextSession.id);
        if (cur.options.surfaceMode === 'workbench') {
          writeLastWorkbenchAIChatSessionId(nextSession.id);
        }
      }
      return nextSession;
    };

    const targetSessionId = (
      patchOptions?.baseSession
      ?? latestRef.current.state.activeSession
      ?? latestRef.current.chatSession
    ).id;

    if (patchOptions?.alreadySerialized) {
      return execute();
    }
    return runSerializedSessionWrite(targetSessionId, execute);
  }, [runSerializedSessionWrite]);

  const buildCommittedRuntimeBase = useCallback((base: AIChatSession): AIModelRuntimeSettings => {
    const cur = latestRef.current;
    const committedFallback: AIModelRuntimeSettings = {
      mode: 'standard',
      model: cur.options.normalizedModel,
      modelSource: 'global',
      providerPreset: cur.options.providerPreset,
      temperature: 0.7,
      topP: 1,
      streaming: cur.options.streamingEnabled,
      reasoningEffort: 'default',
      replyLength: cur.options.defaultReplyLength,
      autoCollapseThinking: true,
    };
    return normalizeChatRuntimeSettings(base.runtimeSettings, committedFallback);
  }, []);

  const refreshSessionsAndExecutions = useCallback(async () => {
    const cur = latestRef.current;
    const lc = lifecycleRef.current;
    if (!lc.mounted || !cur.options.isSurfaceActive || cur.state.incognito) {
      return;
    }
    const listSeq = ++lc.sessionListSeq;
    try {
      const [sessions, allExecutions] = await Promise.all([
        aiChatRepository.readActiveSessions(),
        aiChatRepository.readAllExecutions().catch(() => null),
      ]);
      if (!lc.mounted || latestRef.current.state.incognito) {
        return;
      }
      dispatch({
        type: 'HYDRATE_SESSION_BUNDLE',
        ...(listSeq === lc.sessionListSeq ? { sessions } : {}),
        ...(allExecutions ? { persistedExecutions: allExecutions, allExecutionsLoaded: true } : {}),
      });
    } catch {
      // 刷新失败保留现有列表
    }
  }, []);

  const handleToggleSidebar = useCallback(() => {
    const nextOpen = !latestRef.current.state.sidebarOpen;
    if (nextOpen && latestRef.current.options.narrowOverlayRef?.current) {
      dispatch({ type: 'CLOSE_INSPECTOR' });
    }
    dispatch({ type: 'TOGGLE_SIDEBAR' });
    writeAIChatSidebarCollapsed(!nextOpen);
  }, []);

  const openSidebar = useCallback(() => {
    if (latestRef.current.options.narrowOverlayRef?.current) {
      dispatch({ type: 'CLOSE_INSPECTOR' });
    }
    dispatch({ type: 'SET_SIDEBAR_OPEN', open: true });
    writeAIChatSidebarCollapsed(false);
  }, []);

  const setSidebarWideOpen = useCallback((nextOpen: boolean) => {
    if (nextOpen && latestRef.current.options.narrowOverlayRef?.current) {
      dispatch({ type: 'CLOSE_INSPECTOR' });
    }
    dispatch({ type: 'SET_SIDEBAR_OPEN', open: nextOpen });
    writeAIChatSidebarCollapsed(!nextOpen);
  }, []);

  const closeSidebarTransient = useCallback(() => {
    dispatch({ type: 'SET_SIDEBAR_OPEN', open: false });
  }, []);

  const handleSelectConversation = useCallback(async (
    session: AIChatSession,
    opts?: { outgoingDraftText?: string },
  ): Promise<boolean> => {
    const cur = latestRef.current;
    if (isTurnBusy() || isIncognitoChatSessionId(session.id)) {
      return false;
    }
    if (!cur.state.incognito && session.id === cur.state.activeSession?.id) {
      return true;
    }
    const lc = lifecycleRef.current;
    const seq = ++lc.sessionLoadSeq;
    try {
      const [messages, executions] = await Promise.all([
        aiChatRepository.readMessages(session.id),
        aiChatRepository.readExecutions(session.id),
      ]);
      if (seq !== lc.sessionLoadSeq || isTurnBusy() || !lc.mounted) {
        return false;
      }

      const nextRuntimeSettings = normalizeChatRuntimeSettings(
        session.runtimeSettings,
        latestRef.current.chatRuntimeSettings,
      );
      const latestSettingsLoaded = latestRef.current.options.settingsLoaded;
      const latestGlobalModel = latestRef.current.options.normalizedModel;
      const latestProviderPreset = latestSettingsLoaded
        ? latestRef.current.options.providerPreset
        : undefined;
      const modelResolution = resolveSessionEffectiveModel({
        session,
        messages,
        globalModel: latestGlobalModel,
        globalProviderPreset: latestProviderPreset,
      });
      const isCrossProviderSession = Boolean(
        latestSettingsLoaded
        && latestProviderPreset
        && session.runtimeSettings?.providerPreset
        && session.runtimeSettings.providerPreset !== latestProviderPreset,
      );
      const effectiveModel = !modelResolution.isExplicitOverride && isCrossProviderSession
        ? latestGlobalModel
        : (modelResolution.model || latestGlobalModel || (latestSettingsLoaded ? '' : nextRuntimeSettings.model));
      const resolvedSession: AIChatSession = (
        !modelResolution.isExplicitOverride
        && effectiveModel !== session.runtimeSettings?.model
      )
        ? {
            ...session,
            runtimeSettings: {
              ...nextRuntimeSettings,
              model: effectiveModel,
              modelSource: 'global',
              ...(latestProviderPreset ? { providerPreset: latestProviderPreset } : {}),
            },
          }
        : session;

      lc.hasExplicitSessionModel = modelResolution.isExplicitOverride;
      lc.userSelectedModel = false;
      const persistedReplyLength = session.runtimeSettings?.replyLength;
      lc.hasExplicitSessionReplyLength = Boolean(persistedReplyLength);
      lc.userSelectedReplyLength = false;

      // 切换会话前保留传出持久化会话草稿（正在删除的会话除外），再恢复目标会话已存草稿。
      const outgoingSession = latestRef.current.state.activeSession;
      if (
        !latestRef.current.state.incognito
        && outgoingSession
        && !lc.deletingSessionIds.has(outgoingSession.id)
      ) {
        const outgoingSessionKey = getLocalAIAssistantSessionDraftScopeKey(
          latestRef.current.activeEntryContext,
          outgoingSession.id,
        );
        if (outgoingSessionKey && outgoingSessionKey !== lc.draftScopeKey) {
          const outgoingText = typeof opts?.outgoingDraftText === 'string'
            ? opts.outgoingDraftText
            : latestRef.current.state.composerText;
          if (hasMeaningfulComposerText(outgoingText, latestRef.current.activeEntryContext)) {
            const outgoingPersisted = writeLocalAIAssistantDraft(
              buildDraftSnapshot(outgoingText, outgoingSession.id),
              outgoingSessionKey,
            );
            if (outgoingPersisted) {
              recordDraftScopeMutation(lc, outgoingSessionKey, false, outgoingSession.id);
            } else {
              notifyDraftPersistFailureOnce();
            }
          } else {
            clearLocalAIAssistantDraft(outgoingSessionKey);
            recordDraftScopeMutation(lc, outgoingSessionKey, true, outgoingSession.id);
          }
        }
      }

      const incomingSessionDraftKey = getLocalAIAssistantSessionDraftScopeKey(
        latestRef.current.activeEntryContext,
        session.id,
      );
      const restoredSessionDraft = incomingSessionDraftKey
        ? readLocalAIAssistantDraft(incomingSessionDraftKey)
        : null;
      const nextComposerText = restoredSessionDraft?.chatComposerText?.trim()
        ? restoredSessionDraft.chatComposerText
        : '';

      // 无痕模式下选择历史持久化会话时：显式干净退出无痕态并恢复进入无痕前的全局执行历史，绝不把持久化会话混入无痕态。
      let restoredPersistedExecutions: AIActionExecution[] | undefined;
      let restoredAllExecutionsLoaded: boolean | undefined;
      if (latestRef.current.state.incognito) {
        if (lc.preIncognitoPersistedExecutions) {
          restoredPersistedExecutions = lc.preIncognitoPersistedExecutions;
          restoredAllExecutionsLoaded = lc.preIncognitoAllExecutionsLoaded;
        } else {
          let loaded = false;
          const rows = await aiChatRepository.readAllExecutions().then(
            (res) => {
              loaded = true;
              return res;
            },
            () => [] as AIActionExecution[],
          );
          if (seq !== lc.sessionLoadSeq || isTurnBusy() || !lc.mounted) {
            return false;
          }
          restoredPersistedExecutions = rows;
          restoredAllExecutionsLoaded = loaded;
        }
        latestRef.current.options.bridgeCallbacksRef?.current?.cleanupIncognitoPendingRuns();
        lc.preIncognitoSession = null;
        lc.preIncognitoExplicitNewId = null;
        lc.preIncognitoPersistedExecutions = null;
        lc.preIncognitoAllExecutionsLoaded = false;
      }
      lc.explicitNewConversationSessionId = null;
      latestRef.current.options.bridgeCallbacksRef?.current?.resetTransientState();
      committedSessionByIdRef.current.set(resolvedSession.id, resolvedSession);
      uncommittedInitialBaseByIdRef.current.delete(resolvedSession.id);
      lc.pendingModelRollback = null;
      lc.pendingReasoningEffortRollback = null;
      lc.pendingReplyLengthRollback = null;
      lc.pendingToolStateRollback = null;
      dispatch({
        type: 'HYDRATE_SESSION_BUNDLE',
        session: resolvedSession,
        messages,
        executions,
        ...(restoredPersistedExecutions !== undefined
          ? {
              persistedExecutions: restoredPersistedExecutions,
              allExecutionsLoaded: Boolean(restoredAllExecutionsLoaded),
            }
          : {}),
        clarifications: resolvedSession.clarifications ?? [],
        composerText: nextComposerText,
        inspectorSelection: null,
        chatModel: effectiveModel,
        chatReasoningEffort: nextRuntimeSettings.reasoningEffort ?? 'default',
        chatReplyLength: persistedReplyLength ?? latestRef.current.options.defaultReplyLength,
        chatToolState: normalizeChatToolState(session.toolState),
        incognito: false,
        incognitoPinStreamLayout: false,
      });
      dispatch({ type: 'SET_ACTIVE_QUICK_MODE', mode: null });

      if (hasMeaningfulComposerText(nextComposerText, latestRef.current.activeEntryContext)) {
        const syncedPersisted = writeLocalAIAssistantDraft(
          buildDraftSnapshot(nextComposerText, session.id),
          lc.draftScopeKey,
        );
        if (syncedPersisted) {
          recordDraftScopeMutation(lc, lc.draftScopeKey, false);
          clearDraftPersistFailureNotice();
        } else {
          notifyDraftPersistFailureOnce();
        }
        lc.hadPersistedComposerDraft = syncedPersisted;
      } else {
        clearLocalAIAssistantDraft(lc.draftScopeKey);
        recordDraftScopeMutation(lc, lc.draftScopeKey, true);
        lc.hadPersistedComposerDraft = false;
        clearDraftPersistFailureNotice();
      }
      writeAIChatActiveSessionId(latestRef.current.chatTopicKey, session.id);
      if (latestRef.current.options.surfaceMode === 'workbench') {
        writeLastWorkbenchAIChatSessionId(session.id);
      }
      return true;
    } catch {
      // 读取失败保持当前会话不动
      return false;
    }
  }, [
    buildDraftSnapshot,
    clearDraftPersistFailureNotice,
    isTurnBusy,
    notifyDraftPersistFailureOnce,
  ]);

  const handleNewConversation = useCallback((opts?: { outgoingDraftText?: string }) => {
    const cur = latestRef.current;
    if (isTurnBusy()) {
      return;
    }
    const latestLogicalToday = cur.options.logicalToday || formatLogicalDate(new Date(), cur.options.dayStartHour);
    const workingEntry = cur.activeEntryContext;
    const hasExpiredEntryDate = Boolean(
      latestLogicalToday
      && workingEntry?.activeDate
      && workingEntry.activeDate < latestLogicalToday,
    );
    const nextActiveDate = hasExpiredEntryDate ? latestLogicalToday : cur.effectiveActiveDate;
    if (cur.state.incognito) {
      if (cur.state.messages.length === 0 && !cur.state.incognitoPinStreamLayout) {
        return;
      }
      const lc = lifecycleRef.current;
      lc.sessionLoadSeq += 1;
      cur.options.bridgeCallbacksRef?.current?.cleanupIncognitoPendingRuns();
      cur.options.bridgeCallbacksRef?.current?.resetTransientState();
      if (hasExpiredEntryDate && workingEntry) {
        dispatch({
          type: 'SET_WORKING_ENTRY_CONTEXT',
          context: stripEntryActiveDate(workingEntry),
        });
        dispatch({ type: 'SET_RESOLVED_ACTIVE_DATE', date: latestLogicalToday });
      }
      const nextSession = cur.state.activeSession;
      if (nextSession?.id) {
        clearSessionApprovalDraft(nextSession.id);
      }
      const nextIncognitoSession = createTransientAIChatSession({
        id: createIncognitoAIChatSessionId(),
        topicKey: cur.chatTopicKey,
        activeDate: nextActiveDate,
        runtimeSettings: {
          ...cur.chatRuntimeSettings,
          ...(cur.options.normalizedModel ? { model: cur.options.normalizedModel } : {}),
          modelSource: 'global',
          ...(cur.options.providerPreset ? { providerPreset: cur.options.providerPreset } : {}),
        },
        toolState: cur.state.chatToolState,
      });
      lc.hasExplicitSessionModel = false;
      lc.userSelectedModel = false;
      lc.hasExplicitSessionReplyLength = false;
      lc.userSelectedReplyLength = false;
      dispatch({
        type: 'HYDRATE_SESSION_BUNDLE',
        session: nextIncognitoSession,
        messages: [],
        executions: [],
        clarifications: [],
        composerText: '',
        inspectorSelection: null,
        incognito: true,
        incognitoPinStreamLayout: false,
        ...(cur.options.normalizedModel ? { chatModel: cur.options.normalizedModel } : {}),
        chatReplyLength: cur.options.defaultReplyLength,
      });
      dispatch({ type: 'SET_ACTIVE_QUICK_MODE', mode: null });
      return;
    }
    if (cur.state.messages.length === 0) {
      return;
    }
    const lc = lifecycleRef.current;
    lc.sessionLoadSeq += 1;
    const outgoingSession = cur.state.activeSession;
    if (outgoingSession && !lc.deletingSessionIds.has(outgoingSession.id)) {
      const outgoingSessionKey = getLocalAIAssistantSessionDraftScopeKey(
        cur.activeEntryContext,
        outgoingSession.id,
      );
      if (outgoingSessionKey && outgoingSessionKey !== lc.draftScopeKey) {
        const outgoingText = typeof opts?.outgoingDraftText === 'string'
          ? opts.outgoingDraftText
          : cur.state.composerText;
        if (hasMeaningfulComposerText(outgoingText, cur.activeEntryContext)) {
          const outgoingPersisted = writeLocalAIAssistantDraft(
            buildDraftSnapshot(outgoingText, outgoingSession.id),
            outgoingSessionKey,
          );
          if (outgoingPersisted) {
            recordDraftScopeMutation(lc, outgoingSessionKey, false, outgoingSession.id);
          } else {
            notifyDraftPersistFailureOnce();
          }
        } else {
          clearLocalAIAssistantDraft(outgoingSessionKey);
          recordDraftScopeMutation(lc, outgoingSessionKey, true, outgoingSession.id);
        }
      }
    }
    if (hasExpiredEntryDate && workingEntry) {
      dispatch({
        type: 'SET_WORKING_ENTRY_CONTEXT',
        context: stripEntryActiveDate(workingEntry),
      });
      dispatch({ type: 'SET_RESOLVED_ACTIVE_DATE', date: latestLogicalToday });
    }
    const nextSession = createTransientAIChatSession({
      id: createEphemeralAIChatSessionId(cur.chatTopicKey),
      topicKey: cur.chatTopicKey,
      activeDate: nextActiveDate,
      runtimeSettings: {
        ...cur.chatRuntimeSettings,
        ...(cur.options.normalizedModel ? { model: cur.options.normalizedModel } : {}),
        modelSource: 'global',
        ...(cur.options.providerPreset ? { providerPreset: cur.options.providerPreset } : {}),
      },
      toolState: cur.state.chatToolState,
    });
    lc.hasExplicitSessionModel = false;
    lc.userSelectedModel = false;
    lc.hasExplicitSessionReplyLength = false;
    lc.userSelectedReplyLength = false;

    cur.options.bridgeCallbacksRef?.current?.resetTransientState();
    lc.pendingModelRollback = null;
    lc.pendingReasoningEffortRollback = null;
    lc.pendingReplyLengthRollback = null;
    lc.pendingToolStateRollback = null;
    dispatch({
      type: 'HYDRATE_SESSION_BUNDLE',
      session: nextSession,
      messages: [],
      executions: [],
      clarifications: [],
      composerText: '',
      inspectorSelection: null,
      ...(cur.options.normalizedModel ? { chatModel: cur.options.normalizedModel } : {}),
      chatReplyLength: cur.options.defaultReplyLength,
    });
    dispatch({ type: 'SET_ACTIVE_QUICK_MODE', mode: null });

    clearLocalAIAssistantDraft(lc.draftScopeKey);
    recordDraftScopeMutation(lc, lc.draftScopeKey, true);
    lc.hadPersistedComposerDraft = false;
    lc.explicitNewConversationSessionId = nextSession.id;
    clearDraftPersistFailureNotice();
    const pendingNewPointer = createPendingNewConversationPointer(nextSession.id);
    writeAIChatActiveSessionId(cur.chatTopicKey, pendingNewPointer);
    if (cur.options.surfaceMode === 'workbench') {
      writeLastWorkbenchAIChatSessionId(pendingNewPointer);
    }
  }, [
    buildDraftSnapshot,
    clearDraftPersistFailureNotice,
    isTurnBusy,
    notifyDraftPersistFailureOnce,
  ]);

  const handleRenameConversation = useCallback(async (
    sessionId: string,
    rawTitle: string,
  ): Promise<void> => {
    const trimmedTitle = Array.from(rawTitle.trim()).slice(0, 40).join('');
    if (!trimmedTitle) {
      return;
    }
    const cur = latestRef.current;
    const lc = lifecycleRef.current;
    const effectiveOwnerId = cur.options.ownerId ?? lc.defaultOwnerId;
    if (
      isTurnBusy()
      || cur.state.incognito
      || !sessionId
      || isIncognitoChatSessionId(sessionId)
      || isSessionBusyElsewhere(sessionId, effectiveOwnerId)
      || lc.mutatingSessionIds.has(sessionId)
      || lc.deletingSessionIds.has(sessionId)
    ) {
      return;
    }

    const releaseBusyLock = acquireSessionBusyLock(sessionId, effectiveOwnerId);
    lc.mutatingSessionIds.add(sessionId);
    const task = (async () => {
      const updatedSessions = await aiChatRepository.renameSession(sessionId, trimmedTitle);
      const listSeq = ++lc.sessionListSeq;

      let nextActiveSessions: AIChatSession[];
      try {
        const activeSessions = await aiChatRepository.readActiveSessions();
        nextActiveSessions = Array.isArray(activeSessions)
          ? activeSessions
          : updatedSessions
              .filter((session) => !session.archivedAt)
              .sort(compareChatSessionOrder);
      } catch {
        nextActiveSessions = updatedSessions
          .filter((session) => !session.archivedAt)
          .sort(compareChatSessionOrder);
      }

      if (!lc.mounted || latestRef.current.state.incognito) {
        return;
      }
      if (listSeq === lc.sessionListSeq) {
        dispatch({ type: 'SET_SESSIONS', sessions: nextActiveSessions });
      }
      if (
        latestRef.current.state.activeSession?.id === sessionId
        && !lc.deletingSessionIds.has(sessionId)
        && nextActiveSessions.some((session) => session.id === sessionId)
      ) {
        dispatch({
          type: 'UPDATE_ACTIVE_SESSION',
          updater: (current) => (
            current && current.id === sessionId
              ? { ...current, title: trimmedTitle }
              : current
          ),
        });
      }
      const committedTarget = committedSessionByIdRef.current.get(sessionId);
      if (committedTarget) {
        committedSessionByIdRef.current.set(sessionId, {
          ...committedTarget,
          title: trimmedTitle,
        });
      }

      emitSurfaceSync();
    })();

    lc.inFlightSessionMutations.set(sessionId, task.catch(() => undefined));
    try {
      await task;
    } finally {
      releaseBusyLock();
      lc.mutatingSessionIds.delete(sessionId);
      lc.inFlightSessionMutations.delete(sessionId);
    }
  }, [emitSurfaceSync, isTurnBusy]);

  const handleTogglePinConversation = useCallback(async (sessionId: string): Promise<void> => {
    const cur = latestRef.current;
    const lc = lifecycleRef.current;
    const effectiveOwnerId = cur.options.ownerId ?? lc.defaultOwnerId;
    if (
      isTurnBusy()
      || cur.state.incognito
      || !sessionId
      || isIncognitoChatSessionId(sessionId)
      || isSessionBusyElsewhere(sessionId, effectiveOwnerId)
      || lc.mutatingSessionIds.has(sessionId)
      || lc.deletingSessionIds.has(sessionId)
    ) {
      return;
    }

    const target = cur.state.sessions.find((session) => session.id === sessionId)
      ?? (
        cur.state.activeSession?.id === sessionId && !isIncognitoChatSessionId(cur.state.activeSession.id)
          ? cur.state.activeSession
          : null
      );
    if (!target) {
      return;
    }

    const releaseBusyLock = acquireSessionBusyLock(sessionId, effectiveOwnerId);
    lc.mutatingSessionIds.add(sessionId);
    const task = (async () => {
      const nextPinned = !(target.pinned === true);
      const nextPinnedAt = nextPinned ? new Date().toISOString() : null;
      const updatedSessions = await aiChatRepository.setSessionPinned(
        sessionId,
        nextPinned,
        nextPinnedAt,
      );
      const listSeq = ++lc.sessionListSeq;

      let nextActiveSessions: AIChatSession[];
      try {
        const activeSessions = await aiChatRepository.readActiveSessions();
        nextActiveSessions = Array.isArray(activeSessions)
          ? activeSessions
          : updatedSessions
              .filter((session) => !session.archivedAt)
              .sort(compareChatSessionOrder);
      } catch {
        nextActiveSessions = updatedSessions
          .filter((session) => !session.archivedAt)
          .sort(compareChatSessionOrder);
      }

      if (!lc.mounted || latestRef.current.state.incognito) {
        return;
      }
      if (listSeq === lc.sessionListSeq) {
        dispatch({ type: 'SET_SESSIONS', sessions: nextActiveSessions });
      }
      if (
        latestRef.current.state.activeSession?.id === sessionId
        && !lc.deletingSessionIds.has(sessionId)
        && nextActiveSessions.some((session) => session.id === sessionId)
      ) {
        dispatch({
          type: 'UPDATE_ACTIVE_SESSION',
          updater: (current) => (
            current && current.id === sessionId
              ? {
                  ...current,
                  pinned: nextPinned,
                  pinnedAt: nextPinnedAt,
                }
              : current
          ),
        });
      }
      const committedTarget = committedSessionByIdRef.current.get(sessionId);
      if (committedTarget) {
        committedSessionByIdRef.current.set(sessionId, {
          ...committedTarget,
          pinned: nextPinned,
          pinnedAt: nextPinnedAt,
        });
      }

      emitSurfaceSync();
    })();

    lc.inFlightSessionMutations.set(sessionId, task.catch(() => undefined));
    try {
      await task;
    } finally {
      releaseBusyLock();
      lc.mutatingSessionIds.delete(sessionId);
      lc.inFlightSessionMutations.delete(sessionId);
    }
  }, [emitSurfaceSync, isTurnBusy]);

  const handleDeleteConversation = useCallback(async (sessionId: string): Promise<boolean> => {
    const lc = lifecycleRef.current;
    const effectiveOwnerId = latestRef.current.options.ownerId ?? lc.defaultOwnerId;
    if (
      isTurnBusy()
      || latestRef.current.state.incognito
      || !sessionId
      || isIncognitoChatSessionId(sessionId)
      || isSessionBusyElsewhere(sessionId, effectiveOwnerId)
      || lc.deletingSessionIds.has(sessionId)
    ) {
      return false;
    }

    const releaseBusyLock = acquireSessionBusyLock(sessionId, effectiveOwnerId);
    lc.deletingSessionIds.add(sessionId);
    clearSessionApprovalDraft(sessionId);
    try {
      const priorMutation = lc.inFlightSessionMutations.get(sessionId);
      if (priorMutation) {
        await priorMutation;
      }
      const deletedArchived = await runSerializedSessionWrite(sessionId, async () => {
        if (!lc.mounted || isTurnBusy() || latestRef.current.state.incognito) {
          return false;
        }
        lc.mutatingSessionIds.add(sessionId);

        if (isAgentRuntimeAvailable()) {
          try {
            const pendingRuns = await listPendingAgentRuns(sessionId);
            await Promise.all(
              pendingRuns.map((run) => rejectAgentRun({ runId: run.runId }).catch(() => undefined)),
            );
          } catch {
            // 最佳努力清理被删会话挂起审批单，不阻断删除流程
          }
        }

        await aiChatRepository.archiveSession(sessionId, new Date().toISOString());
        return true;
      });
      if (!deletedArchived) {
        return false;
      }
      committedSessionByIdRef.current.delete(sessionId);
      uncommittedInitialBaseByIdRef.current.delete(sessionId);
      const deletedSessionDraftKey = getLocalAIAssistantSessionDraftScopeKey(
        latestRef.current.activeEntryContext,
        sessionId,
      );
      if (deletedSessionDraftKey) {
        clearLocalAIAssistantDraft(deletedSessionDraftKey);
        recordDraftScopeMutation(lc, deletedSessionDraftKey, true, sessionId);
      }
      const clearedSessionDraftKeys = clearLocalAIAssistantDraftsBySessionId(sessionId);
      for (const clearedKey of clearedSessionDraftKeys) {
        recordDraftScopeMutation(lc, clearedKey, true, sessionId);
      }
      latestRef.current.options.bridgeCallbacksRef?.current?.clearPersistRetryForSession?.(sessionId);
      const listSeq = ++lc.sessionListSeq;

      let nextSessions: AIChatSession[];
      try {
        const activeSessions = await aiChatRepository.readActiveSessions();
        nextSessions = (Array.isArray(activeSessions)
          ? activeSessions
          : latestRef.current.state.sessions
        ).filter((session) => session.id !== sessionId);
      } catch {
        nextSessions = latestRef.current.state.sessions.filter(
          (session) => session.id !== sessionId,
        );
      }

      if (!lc.mounted || latestRef.current.state.incognito) {
        return true;
      }

      const latest = latestRef.current;
      if (lc.preIncognitoSession?.id === sessionId) {
        lc.preIncognitoSession = null;
        lc.preIncognitoExplicitNewId = null;
      }

      const isLatestList = listSeq === lc.sessionListSeq;
      const effectiveRemainingSessions = isLatestList
        ? nextSessions
        : latest.state.sessions.filter((session) => session.id !== sessionId);

      const deletingActiveSession = latest.state.activeSession?.id === sessionId;
      if (!deletingActiveSession) {
        if (readAIChatActiveSessionId(latest.chatTopicKey) === sessionId) {
          writeAIChatActiveSessionId(latest.chatTopicKey, null);
        }
        if (readLastWorkbenchAIChatSessionId() === sessionId) {
          writeLastWorkbenchAIChatSessionId(null);
        }
        if (isLatestList) {
          dispatch({ type: 'SET_SESSIONS', sessions: nextSessions });
        }
      } else {
        if (readAIChatActiveSessionId(latest.chatTopicKey) === sessionId) {
          writeAIChatActiveSessionId(latest.chatTopicKey, null);
        }
        if (readLastWorkbenchAIChatSessionId() === sessionId) {
          writeLastWorkbenchAIChatSessionId(null);
        }
        if (isLatestList) {
          dispatch({ type: 'SET_SESSIONS', sessions: nextSessions });
        }

        let switchedToNext = false;
        if (effectiveRemainingSessions.length > 0) {
          switchedToNext = await handleSelectConversation(effectiveRemainingSessions[0]!);
        }
        if (!switchedToNext) {
          lc.sessionLoadSeq += 1;
          const nextSession = createTransientAIChatSession({
            id: createEphemeralAIChatSessionId(latest.chatTopicKey),
            topicKey: latest.chatTopicKey,
            activeDate: latest.effectiveActiveDate,
            runtimeSettings: {
              ...latest.chatRuntimeSettings,
              ...(latest.options.normalizedModel ? { model: latest.options.normalizedModel } : {}),
              modelSource: 'global',
              ...(latest.options.providerPreset ? { providerPreset: latest.options.providerPreset } : {}),
            },
            toolState: latest.state.chatToolState,
          });
          lc.hasExplicitSessionModel = false;
          lc.userSelectedModel = false;
          lc.hasExplicitSessionReplyLength = false;
          lc.userSelectedReplyLength = false;

          latest.options.bridgeCallbacksRef?.current?.resetTransientState();
          dispatch({
            type: 'HYDRATE_SESSION_BUNDLE',
            ...(isLatestList ? { sessions: nextSessions } : {}),
            session: nextSession,
            messages: [],
            executions: [],
            clarifications: [],
            composerText: '',
            inspectorSelection: null,
            ...(latest.options.normalizedModel ? { chatModel: latest.options.normalizedModel } : {}),
            chatReplyLength: latest.options.defaultReplyLength,
          });
          dispatch({ type: 'SET_ACTIVE_QUICK_MODE', mode: null });
          if (!latest.state.incognito) {
            clearLocalAIAssistantDraft(lc.draftScopeKey);
            recordDraftScopeMutation(lc, lc.draftScopeKey, true);
            lc.hadPersistedComposerDraft = false;
          }
          lc.explicitNewConversationSessionId = null;
        }
      }

      emitSurfaceSync();
      return true;
    } finally {
      releaseBusyLock();
      lc.mutatingSessionIds.delete(sessionId);
      lc.deletingSessionIds.delete(sessionId);
    }
  }, [emitSurfaceSync, handleSelectConversation, isTurnBusy, runSerializedSessionWrite]);

  const handleRestoreConversation = useCallback(async (sessionSnapshot: AIChatSession): Promise<boolean> => {
    const lc = lifecycleRef.current;
    const effectiveOwnerId = latestRef.current.options.ownerId ?? lc.defaultOwnerId;
    if (
      !sessionSnapshot?.id
      || isIncognitoChatSessionId(sessionSnapshot.id)
      || isTurnBusy()
      || latestRef.current.state.incognito
      || isSessionBusyElsewhere(sessionSnapshot.id, effectiveOwnerId)
    ) {
      return false;
    }
    const releaseBusyLock = acquireSessionBusyLock(sessionSnapshot.id, effectiveOwnerId);
    try {
      const restoredSession: AIChatSession = {
        ...sessionSnapshot,
        archivedAt: null,
      };
      const saved = await runSerializedSessionWrite(restoredSession.id, async () => {
        if (!lc.mounted || isTurnBusy() || latestRef.current.state.incognito) {
          return false;
        }
        await aiChatRepository.saveSession(restoredSession);
        return true;
      });
      if (!saved || !lc.mounted) {
        return false;
      }
      const listSeq = ++lc.sessionListSeq;
      let nextSessions: AIChatSession[];
      try {
        const activeSessions = await aiChatRepository.readActiveSessions();
        nextSessions = Array.isArray(activeSessions)
          ? activeSessions
          : [restoredSession, ...latestRef.current.state.sessions.filter((item) => item.id !== restoredSession.id)];
      } catch {
        nextSessions = [restoredSession, ...latestRef.current.state.sessions.filter((item) => item.id !== restoredSession.id)];
      }
      if (lc.mounted && listSeq === lc.sessionListSeq) {
        dispatch({ type: 'SET_SESSIONS', sessions: nextSessions });
      }
      const switched = await handleSelectConversation(restoredSession);
      emitSurfaceSync();
      if (!switched) {
        latestRef.current.options.onWriteFeedback?.({
          type: 'error',
          text: '对话已恢复到列表，但当前正忙，暂未自动切换过去',
        });
      }
      // 落盘与列表恢复已成功：统一返回 true 让撤销轻提示正常收起，避免重复点击二次写库。
      return true;
    } finally {
      releaseBusyLock();
    }
  }, [emitSurfaceSync, handleSelectConversation, isTurnBusy, runSerializedSessionWrite]);

  /**
   * 无痕模式开关（干净退出：自动 reject 残留无痕待审批单，同时完整保留用户正常本地草稿）。
   */
  const handleToggleIncognito = useCallback((opts?: { outgoingDraftText?: string }) => {
    const cur = latestRef.current;
    if (isTurnBusy()) {
      return;
    }
    const lc = lifecycleRef.current;
    lc.sessionLoadSeq += 1;
    if (cur.state.incognito) {
      if (cur.state.activeSession?.id) {
        clearSessionApprovalDraft(cur.state.activeSession.id);
      }
      cur.options.bridgeCallbacksRef?.current?.cleanupIncognitoPendingRuns();
      cur.options.bridgeCallbacksRef?.current?.resetTransientState();
      const restoredSession = lc.preIncognitoSession;
      const restoredPersistedExecutions = lc.preIncognitoPersistedExecutions ?? [];
      const restoredAllExecutionsLoaded = lc.preIncognitoAllExecutionsLoaded;
      lc.preIncognitoSession = null;
      lc.preIncognitoPersistedExecutions = null;
      lc.preIncognitoAllExecutionsLoaded = false;
      lc.explicitNewConversationSessionId = lc.preIncognitoExplicitNewId;
      lc.preIncognitoExplicitNewId = null;
      const restoredSessionDraftKey = restoredSession?.id
        ? getLocalAIAssistantSessionDraftScopeKey(cur.activeEntryContext, restoredSession.id)
        : null;
      const restoredSessionDraft = restoredSessionDraftKey
        ? readLocalAIAssistantDraft(restoredSessionDraftKey)
        : null;
      // AI-033: 回退读取 baseScopeKey 草稿时校验 chatComposerSessionId 归属。
      const baseCandidate = readMeaningfulRecoverableDraft(cur.activeEntryContext);
      const preservedDraft = restoredSessionDraft ?? (
        isBaseDraftOwnedBySession(baseCandidate, restoredSession?.id) ? baseCandidate : null
      );
      const restoredComposerText = preservedDraft?.chatComposerText?.trim()
        ? preservedDraft.chatComposerText
        : '';
      // 退出无痕时跳过一次草稿回写，避免把回退读到的草稿写回 baseScopeKey。
      lc.skipNextDraftPersistText = restoredComposerText;
      dispatch({
        type: 'EXIT_INCOGNITO',
        restoredSession,
        restoredComposerText,
        restoredPersistedExecutions,
        restoredAllExecutionsLoaded,
      });
      queueMicrotask(() => {
        void syncCurrentSurfaceSession();
      });
    } else {
      const outgoingText = typeof opts?.outgoingDraftText === 'string'
        ? opts.outgoingDraftText
        : cur.state.composerText;
      lc.hadPersistedComposerDraft = saveDraftForContextAndSession(
        outgoingText,
        cur.activeEntryContext,
        lc.draftScopeKey,
        cur.state.activeSession?.id,
      );
      lc.preIncognitoSession = cur.state.activeSession;
      lc.preIncognitoExplicitNewId = lc.explicitNewConversationSessionId;
      lc.preIncognitoPersistedExecutions = cur.state.persistedExecutions;
      lc.preIncognitoAllExecutionsLoaded = cur.state.allExecutionsLoaded;
      cur.options.bridgeCallbacksRef?.current?.resetTransientState();
      const incognitoSession = createTransientAIChatSession({
        id: createIncognitoAIChatSessionId(),
        topicKey: cur.chatTopicKey,
        activeDate: cur.effectiveActiveDate,
        runtimeSettings: cur.chatRuntimeSettings,
        toolState: cur.state.chatToolState,
      });
      dispatch({ type: 'ENTER_INCOGNITO', incognitoSession });
    }
  }, [isTurnBusy, saveDraftForContextAndSession, syncCurrentSurfaceSession]);

  const setComposerText = useCallback((value: string) => {
    lifecycleRef.current.userEditedComposerSinceMount = true;
    dispatch({ type: 'SET_COMPOSER_TEXT', value });
  }, []);

  const setActiveQuickMode = useCallback((mode: AIQuickTaskModeDefinition | null) => {
    dispatch({ type: 'SET_ACTIVE_QUICK_MODE', mode });
  }, []);

  const handleSelectQuickMode = useCallback((mode: AIQuickTaskModeDefinition) => {
    dispatch({ type: 'SET_ACTIVE_QUICK_MODE', mode, focusComposer: true });
  }, []);

  const handleClearQuickMode = useCallback(() => {
    dispatch({ type: 'SET_ACTIVE_QUICK_MODE', mode: null });
  }, []);

  const activateQuickModeById = useCallback((modeId: AIQuickTaskModeId) => {
    const mode = getQuickTaskModeById(modeId);
    if (!mode) {
      return;
    }
    dispatch({ type: 'SET_ACTIVE_QUICK_MODE', mode, focusComposer: true });
  }, []);

  const handleQuickPhrase = useCallback((phrase: string) => {
    const matchedMode = getQuickTaskModeByLabel(phrase);
    if (matchedMode) {
      dispatch({ type: 'SET_ACTIVE_QUICK_MODE', mode: matchedMode, focusComposer: true });
      return;
    }
    dispatch({ type: 'SET_COMPOSER_TEXT', value: phrase });
    dispatch({ type: 'FOCUS_COMPOSER' });
  }, []);

  const handleEditUserMessage = useCallback((
    text: string,
    quickMode?: AIChatMessageQuickMode,
  ): boolean => {
    const cur = latestRef.current;
    const lc = lifecycleRef.current;
    const activeSessionId = cur.chatSession.id;
    const effectiveOwnerId = cur.options.ownerId ?? lc.defaultOwnerId;
    if (
      isTurnBusy()
      || (!cur.state.incognito && isSessionBusyElsewhere(activeSessionId, effectiveOwnerId))
    ) {
      return false;
    }
    dispatch({ type: 'SET_COMPOSER_TEXT', value: text });
    dispatch({
      type: 'SET_ACTIVE_QUICK_MODE',
      mode: quickMode ? (getQuickTaskModeById(quickMode.id) ?? null) : null,
      focusComposer: true,
    });
    return true;
  }, [isTurnBusy]);

  const handleChatModelChange = useCallback((model: string) => {
    const cur = latestRef.current;
    const lc = lifecycleRef.current;
    const baseSessionSnapshot = cur.state.activeSession ?? cur.chatSession;
    const targetSessionId = baseSessionSnapshot.id;
    const nextRuntimeSettings: AIModelRuntimeSettings = {
      ...buildCommittedRuntimeBase(baseSessionSnapshot),
      model,
      modelSource: 'session-override',
      ...(cur.options.providerPreset ? { providerPreset: cur.options.providerPreset } : {}),
    };
    const isBlankTransientSession =
      !cur.state.incognito
      && !committedSessionByIdRef.current.has(targetSessionId)
      && !lc.knownPersistedSessionIds.has(targetSessionId)
      && cur.state.messages.length === 0;

    const prevHasExplicitSessionModel = lc.hasExplicitSessionModel;
    const prevUserSelectedModel = lc.userSelectedModel;
    lc.hasExplicitSessionModel = true;
    lc.userSelectedModel = true;
    // STR-25: 同步刷新 latestRef，确保同一事件周期内立刻发送也能读到最新内存模型设置。
    latestRef.current = {
      ...cur,
      activeChatModel: model.trim(),
      chatRuntimeSettings: {
        ...cur.chatRuntimeSettings,
        model: model.trim(),
        modelSource: 'session-override',
        ...(cur.options.providerPreset ? { providerPreset: cur.options.providerPreset } : {}),
      },
      state: {
        ...cur.state,
        chatModel: model,
        ...(isBlankTransientSession
          ? {
              activeSession: {
                ...baseSessionSnapshot,
                runtimeSettings: nextRuntimeSettings,
              },
            }
          : {}),
      },
    };
    dispatch({ type: 'SET_MODEL', model });
    if (isBlankTransientSession) {
      // STR-25: 空白临时会话切换模型不提前写入空历史会话，待首条消息发送时一并落库。
      dispatch({
        type: 'SET_ACTIVE_SESSION',
        session: {
          ...baseSessionSnapshot,
          runtimeSettings: nextRuntimeSettings,
        },
      });
      return;
    }

    if (
      !committedSessionByIdRef.current.has(targetSessionId)
      && !uncommittedInitialBaseByIdRef.current.has(targetSessionId)
    ) {
      uncommittedInitialBaseByIdRef.current.set(targetSessionId, baseSessionSnapshot);
    }
    if (!lc.pendingModelRollback || lc.pendingModelRollback.sessionId !== targetSessionId) {
      lc.pendingModelRollback = {
        sessionId: targetSessionId,
        model: cur.state.chatModel,
        hasExplicitSessionModel: prevHasExplicitSessionModel,
        userSelectedModel: prevUserSelectedModel,
      };
    }
    const seq = ++lc.modelSettingSeq;
    const writeSeq = ++lc.settingWriteSeq;

    void persistSessionPatch(
      (committedBase) => ({
        runtimeSettings: {
          ...buildCommittedRuntimeBase(committedBase),
          model,
          modelSource: 'session-override',
          ...(latestRef.current.options.providerPreset
            ? { providerPreset: latestRef.current.options.providerPreset }
            : {}),
        },
      }),
      { baseSession: baseSessionSnapshot },
    )
      .then((savedSession) => {
        const latest = latestRef.current;
        if (!lc.mounted || latest.chatSession.id !== targetSessionId) {
          return;
        }
        if (lc.modelSettingSeq === seq) {
          lc.pendingModelRollback = null;
          if (!latest.state.incognito) {
            const canClearFeedback =
              !lc.draftPersistFailedNotified
              && (
                !lc.lastFailedSetting
                || (lc.lastFailedSetting.key === 'model' && writeSeq > lc.lastFailedSetting.writeSeq)
              );
            if (canClearFeedback) {
              lc.lastFailedSetting = null;
              latest.options.onWriteFeedback?.(null);
            }
            emitSurfaceSync();
          }
        } else if (lc.pendingModelRollback?.sessionId === targetSessionId) {
          lc.pendingModelRollback = {
            sessionId: targetSessionId,
            model: savedSession.runtimeSettings?.model ?? model,
            hasExplicitSessionModel: savedSession.runtimeSettings?.modelSource === 'session-override',
            userSelectedModel: true,
          };
        }
      })
      .catch((error) => {
        console.error('Failed to persist chat model patch:', error);
        const latest = latestRef.current;
        if (
          lc.mounted
          && latest.chatSession.id === targetSessionId
          && lc.modelSettingSeq === seq
        ) {
          const committed = committedSessionByIdRef.current.get(targetSessionId);
          const pendingRollback = lc.pendingModelRollback?.sessionId === targetSessionId
            ? lc.pendingModelRollback
            : null;
          lc.pendingModelRollback = null;
          let rollbackModel: string;
          if (committed?.runtimeSettings?.modelSource === 'session-override' && committed.runtimeSettings.model) {
            rollbackModel = committed.runtimeSettings.model;
            lc.hasExplicitSessionModel = true;
            lc.userSelectedModel = false;
          } else if (committed) {
            rollbackModel = latest.options.normalizedModel || committed.runtimeSettings?.model || '';
            lc.hasExplicitSessionModel = pendingRollback?.hasExplicitSessionModel ?? false;
            lc.userSelectedModel = false;
          } else {
            rollbackModel = pendingRollback?.model ?? latest.options.normalizedModel;
            lc.hasExplicitSessionModel = pendingRollback?.hasExplicitSessionModel ?? false;
            lc.userSelectedModel = pendingRollback?.userSelectedModel ?? false;
          }
          dispatch({ type: 'SET_MODEL', model: rollbackModel });
          lc.lastFailedSetting = { key: 'model', writeSeq };
          latest.options.onWriteFeedback?.({
            type: 'error',
            text: toUserFriendlyErrorMessage(error, '会话设置保存失败，已恢复原设置'),
          });
        }
      });
  }, [buildCommittedRuntimeBase, emitSurfaceSync, persistSessionPatch]);

  const handleChatReasoningEffortChange = useCallback((effort: AIModelReasoningEffort) => {
    const cur = latestRef.current;
    const lc = lifecycleRef.current;
    const baseSessionSnapshot = cur.state.activeSession ?? cur.chatSession;
    const targetSessionId = baseSessionSnapshot.id;
    const nextRuntimeSettings: AIModelRuntimeSettings = {
      ...buildCommittedRuntimeBase(baseSessionSnapshot),
      reasoningEffort: effort,
    };
    const isBlankTransientSession =
      !cur.state.incognito
      && !committedSessionByIdRef.current.has(targetSessionId)
      && !lc.knownPersistedSessionIds.has(targetSessionId)
      && cur.state.messages.length === 0;

    // STR-25: 同步刷新 latestRef，确保紧随其后的发送读到最新思考深度。
    latestRef.current = {
      ...cur,
      chatRuntimeSettings: {
        ...cur.chatRuntimeSettings,
        reasoningEffort: effort,
      },
      state: {
        ...cur.state,
        chatReasoningEffort: effort,
        ...(isBlankTransientSession
          ? {
              activeSession: {
                ...baseSessionSnapshot,
                runtimeSettings: nextRuntimeSettings,
              },
            }
          : {}),
      },
    };
    dispatch({ type: 'SET_REASONING_EFFORT', effort });
    if (isBlankTransientSession) {
      dispatch({
        type: 'SET_ACTIVE_SESSION',
        session: {
          ...baseSessionSnapshot,
          runtimeSettings: nextRuntimeSettings,
        },
      });
      return;
    }

    if (
      !committedSessionByIdRef.current.has(targetSessionId)
      && !uncommittedInitialBaseByIdRef.current.has(targetSessionId)
    ) {
      uncommittedInitialBaseByIdRef.current.set(targetSessionId, baseSessionSnapshot);
    }
    if (
      !lc.pendingReasoningEffortRollback
      || lc.pendingReasoningEffortRollback.sessionId !== targetSessionId
    ) {
      lc.pendingReasoningEffortRollback = {
        sessionId: targetSessionId,
        effort: cur.state.chatReasoningEffort,
      };
    }
    const seq = ++lc.reasoningEffortSettingSeq;
    const writeSeq = ++lc.settingWriteSeq;

    void persistSessionPatch(
      (committedBase) => ({
        runtimeSettings: {
          ...buildCommittedRuntimeBase(committedBase),
          reasoningEffort: effort,
        },
      }),
      { baseSession: baseSessionSnapshot },
    )
      .then((savedSession) => {
        const latest = latestRef.current;
        if (!lc.mounted || latest.chatSession.id !== targetSessionId) {
          return;
        }
        if (lc.reasoningEffortSettingSeq === seq) {
          lc.pendingReasoningEffortRollback = null;
          if (!latest.state.incognito) {
            const canClearFeedback =
              !lc.draftPersistFailedNotified
              && (
                !lc.lastFailedSetting
                || (lc.lastFailedSetting.key === 'reasoningEffort' && writeSeq > lc.lastFailedSetting.writeSeq)
              );
            if (canClearFeedback) {
              lc.lastFailedSetting = null;
              latest.options.onWriteFeedback?.(null);
            }
            emitSurfaceSync();
          }
        } else if (lc.pendingReasoningEffortRollback?.sessionId === targetSessionId) {
          lc.pendingReasoningEffortRollback = {
            sessionId: targetSessionId,
            effort: savedSession.runtimeSettings?.reasoningEffort ?? effort,
          };
        }
      })
      .catch((error) => {
        console.error('Failed to persist chat reasoningEffort patch:', error);
        const latest = latestRef.current;
        if (
          lc.mounted
          && latest.chatSession.id === targetSessionId
          && lc.reasoningEffortSettingSeq === seq
        ) {
          const committed = committedSessionByIdRef.current.get(targetSessionId);
          const pendingRollback = lc.pendingReasoningEffortRollback?.sessionId === targetSessionId
            ? lc.pendingReasoningEffortRollback
            : null;
          lc.pendingReasoningEffortRollback = null;
          const rollbackEffort =
            committed?.runtimeSettings?.reasoningEffort
            ?? pendingRollback?.effort
            ?? 'default';
          dispatch({ type: 'SET_REASONING_EFFORT', effort: rollbackEffort });
          lc.lastFailedSetting = { key: 'reasoningEffort', writeSeq };
          latest.options.onWriteFeedback?.({
            type: 'error',
            text: toUserFriendlyErrorMessage(error, '会话设置保存失败，已恢复原设置'),
          });
        }
      });
  }, [buildCommittedRuntimeBase, emitSurfaceSync, persistSessionPatch]);

  const handleChatReplyLengthChange = useCallback((replyLength: AIReplyLength) => {
    const cur = latestRef.current;
    const lc = lifecycleRef.current;
    const baseSessionSnapshot = cur.state.activeSession ?? cur.chatSession;
    const targetSessionId = baseSessionSnapshot.id;
    const nextRuntimeSettings: AIModelRuntimeSettings = {
      ...buildCommittedRuntimeBase(baseSessionSnapshot),
      replyLength,
    };
    const isBlankTransientSession =
      !cur.state.incognito
      && !committedSessionByIdRef.current.has(targetSessionId)
      && !lc.knownPersistedSessionIds.has(targetSessionId)
      && cur.state.messages.length === 0;

    const prevHasExplicitSessionReplyLength = lc.hasExplicitSessionReplyLength;
    const prevUserSelectedReplyLength = lc.userSelectedReplyLength;
    lc.userSelectedReplyLength = true;
    // STR-25: 同步刷新 latestRef，确保紧随其后的发送读到最新回复长度。
    latestRef.current = {
      ...cur,
      chatRuntimeSettings: {
        ...cur.chatRuntimeSettings,
        replyLength,
      },
      state: {
        ...cur.state,
        chatReplyLength: replyLength,
        ...(isBlankTransientSession
          ? {
              activeSession: {
                ...baseSessionSnapshot,
                runtimeSettings: nextRuntimeSettings,
              },
            }
          : {}),
      },
    };
    dispatch({ type: 'SET_REPLY_LENGTH', replyLength });
    if (isBlankTransientSession) {
      dispatch({
        type: 'SET_ACTIVE_SESSION',
        session: {
          ...baseSessionSnapshot,
          runtimeSettings: nextRuntimeSettings,
        },
      });
      return;
    }

    if (
      !committedSessionByIdRef.current.has(targetSessionId)
      && !uncommittedInitialBaseByIdRef.current.has(targetSessionId)
    ) {
      uncommittedInitialBaseByIdRef.current.set(targetSessionId, baseSessionSnapshot);
    }
    if (
      !lc.pendingReplyLengthRollback
      || lc.pendingReplyLengthRollback.sessionId !== targetSessionId
    ) {
      lc.pendingReplyLengthRollback = {
        sessionId: targetSessionId,
        replyLength: cur.state.chatReplyLength,
        hasExplicitSessionReplyLength: prevHasExplicitSessionReplyLength,
        userSelectedReplyLength: prevUserSelectedReplyLength,
      };
    }
    const seq = ++lc.replyLengthSettingSeq;
    const writeSeq = ++lc.settingWriteSeq;

    void persistSessionPatch(
      (committedBase) => ({
        runtimeSettings: {
          ...buildCommittedRuntimeBase(committedBase),
          replyLength,
        },
      }),
      { baseSession: baseSessionSnapshot },
    )
      .then((savedSession) => {
        const latest = latestRef.current;
        if (!lc.mounted || latest.chatSession.id !== targetSessionId) {
          return;
        }
        if (lc.replyLengthSettingSeq === seq) {
          lc.pendingReplyLengthRollback = null;
          if (!latest.state.incognito) {
            const canClearFeedback =
              !lc.draftPersistFailedNotified
              && (
                !lc.lastFailedSetting
                || (lc.lastFailedSetting.key === 'replyLength' && writeSeq > lc.lastFailedSetting.writeSeq)
              );
            if (canClearFeedback) {
              lc.lastFailedSetting = null;
              latest.options.onWriteFeedback?.(null);
            }
            emitSurfaceSync();
          }
        } else if (lc.pendingReplyLengthRollback?.sessionId === targetSessionId) {
          lc.pendingReplyLengthRollback = {
            sessionId: targetSessionId,
            replyLength: savedSession.runtimeSettings?.replyLength ?? replyLength,
            hasExplicitSessionReplyLength: Boolean(savedSession.runtimeSettings?.replyLength),
            userSelectedReplyLength: true,
          };
        }
      })
      .catch((error) => {
        console.error('Failed to persist chat replyLength patch:', error);
        const latest = latestRef.current;
        if (
          lc.mounted
          && latest.chatSession.id === targetSessionId
          && lc.replyLengthSettingSeq === seq
        ) {
          const committed = committedSessionByIdRef.current.get(targetSessionId);
          const pendingRollback = lc.pendingReplyLengthRollback?.sessionId === targetSessionId
            ? lc.pendingReplyLengthRollback
            : null;
          lc.pendingReplyLengthRollback = null;
          let rollbackReplyLength: AIReplyLength;
          if (committed) {
            rollbackReplyLength =
              committed.runtimeSettings?.replyLength ?? latest.options.defaultReplyLength;
            lc.hasExplicitSessionReplyLength = Boolean(committed.runtimeSettings?.replyLength);
            lc.userSelectedReplyLength = false;
          } else {
            rollbackReplyLength =
              pendingRollback?.replyLength ?? latest.options.defaultReplyLength;
            lc.hasExplicitSessionReplyLength =
              pendingRollback?.hasExplicitSessionReplyLength ?? false;
            lc.userSelectedReplyLength = pendingRollback?.userSelectedReplyLength ?? false;
          }
          dispatch({ type: 'SET_REPLY_LENGTH', replyLength: rollbackReplyLength });
          lc.lastFailedSetting = { key: 'replyLength', writeSeq };
          latest.options.onWriteFeedback?.({
            type: 'error',
            text: toUserFriendlyErrorMessage(error, '会话设置保存失败，已恢复原设置'),
          });
        }
      });
  }, [buildCommittedRuntimeBase, emitSurfaceSync, persistSessionPatch]);

  const handleChatToolStateChange = useCallback((
    toolState: AIAssistantDefaultToolState,
    opts?: { targetSessionId?: string; patchFieldOnly?: keyof AIAssistantDefaultToolState },
  ) => {
    const cur = latestRef.current;
    const lc = lifecycleRef.current;
    const requestedSessionId = opts?.targetSessionId?.trim();
    const isTargetingOtherSession = Boolean(
      requestedSessionId && requestedSessionId !== (cur.state.activeSession ?? cur.chatSession).id,
    );
    const baseSessionSnapshot = isTargetingOtherSession
      ? (
          committedSessionByIdRef.current.get(requestedSessionId!)
          ?? cur.state.sessions.find((item) => item.id === requestedSessionId)
          ?? null
        )
      : (cur.state.activeSession ?? cur.chatSession);
    if (!baseSessionSnapshot) {
      return;
    }
    const targetSessionId = baseSessionSnapshot.id;
    const effectiveNextToolState = opts?.patchFieldOnly
      ? {
          ...normalizeChatToolState(baseSessionSnapshot.toolState),
          [opts.patchFieldOnly]: toolState[opts.patchFieldOnly],
        }
      : toolState;
    if (isTargetingOtherSession) {
      // AI-142: 回滚发起会话的工具状态时若用户已切至其他会话，只定向写回原会话且不污染当前会话 UI。
      void persistSessionPatch(
        (committedBase) => ({
          toolState: opts?.patchFieldOnly
            ? {
                ...normalizeChatToolState(committedBase.toolState),
                [opts.patchFieldOnly]: toolState[opts.patchFieldOnly],
              }
            : effectiveNextToolState,
        }),
        { baseSession: baseSessionSnapshot, allowCrossSessionPersist: true },
      ).catch((error) => {
        console.error('Failed to rollback cross-session chat toolState patch:', error);
      });
      return;
    }
    const isBlankTransientSession =
      !cur.state.incognito
      && !committedSessionByIdRef.current.has(targetSessionId)
      && !lc.knownPersistedSessionIds.has(targetSessionId)
      && cur.state.messages.length === 0;
    // STR-25: 同步刷新 latestRef，确保紧随其后的发送读到最新工具/联网开关。
    latestRef.current = {
      ...cur,
      state: {
        ...cur.state,
        chatToolState: effectiveNextToolState,
        ...(isBlankTransientSession
          ? {
              activeSession: {
                ...baseSessionSnapshot,
                toolState: effectiveNextToolState,
              },
            }
          : {}),
      },
    };
    dispatch({ type: 'SET_TOOL_STATE', toolState: effectiveNextToolState });
    if (isBlankTransientSession) {
      // STR-25: 空白临时会话切换联网/工具开关不提前落库空历史会话。
      dispatch({
        type: 'SET_ACTIVE_SESSION',
        session: {
          ...baseSessionSnapshot,
          toolState: effectiveNextToolState,
        },
      });
      return;
    }
    if (
      !committedSessionByIdRef.current.has(targetSessionId)
      && !uncommittedInitialBaseByIdRef.current.has(targetSessionId)
    ) {
      uncommittedInitialBaseByIdRef.current.set(targetSessionId, baseSessionSnapshot);
    }
    if (!lc.pendingToolStateRollback || lc.pendingToolStateRollback.sessionId !== targetSessionId) {
      lc.pendingToolStateRollback = {
        sessionId: targetSessionId,
        toolState: cur.state.chatToolState,
      };
    }
    const seq = ++lc.toolStateSettingSeq;
    const writeSeq = ++lc.settingWriteSeq;

    void persistSessionPatch(
      () => ({
        toolState: effectiveNextToolState,
      }),
      { baseSession: baseSessionSnapshot },
    )
      .then((savedSession) => {
        const latest = latestRef.current;
        if (!lc.mounted || latest.chatSession.id !== targetSessionId) {
          return;
        }
        if (lc.toolStateSettingSeq === seq) {
          lc.pendingToolStateRollback = null;
          if (!latest.state.incognito) {
            const canClearFeedback =
              !lc.draftPersistFailedNotified
              && (
                !lc.lastFailedSetting
                || (lc.lastFailedSetting.key === 'toolState' && writeSeq > lc.lastFailedSetting.writeSeq)
              );
            if (canClearFeedback) {
              lc.lastFailedSetting = null;
              latest.options.onWriteFeedback?.(null);
            }
            emitSurfaceSync();
          }
        } else if (lc.pendingToolStateRollback?.sessionId === targetSessionId) {
          lc.pendingToolStateRollback = {
            sessionId: targetSessionId,
            toolState: normalizeChatToolState(savedSession.toolState),
          };
        }
      })
      .catch((error) => {
        console.error('Failed to persist chat toolState patch:', error);
        const latest = latestRef.current;
        if (
          lc.mounted
          && latest.chatSession.id === targetSessionId
          && lc.toolStateSettingSeq === seq
        ) {
          const committed = committedSessionByIdRef.current.get(targetSessionId);
          const pendingRollback = lc.pendingToolStateRollback?.sessionId === targetSessionId
            ? lc.pendingToolStateRollback
            : null;
          lc.pendingToolStateRollback = null;
          const rollbackToolState = committed
            ? normalizeChatToolState(committed.toolState)
            : (pendingRollback?.toolState ?? DEFAULT_CHAT_TOOL_STATE);
          dispatch({ type: 'SET_TOOL_STATE', toolState: rollbackToolState });
          lc.lastFailedSetting = { key: 'toolState', writeSeq };
          latest.options.onWriteFeedback?.({
            type: 'error',
            text: toUserFriendlyErrorMessage(error, '会话设置保存失败，已恢复原设置'),
          });
        }
      });
  }, [emitSurfaceSync, persistSessionPatch]);

  const openInspector = useCallback((selection: AIInspectorSelection) => {
    if (
      latestRef.current.options.narrowOverlayRef?.current
      && !latestRef.current.options.sidebarOverlayRef?.current
    ) {
      dispatch({ type: 'SET_SIDEBAR_OPEN', open: false });
    }
    dispatch({ type: 'OPEN_INSPECTOR', selection });
  }, []);

  const selectInspectorTab = useCallback((tab: AIInspectorTab) => {
    if (
      latestRef.current.options.narrowOverlayRef?.current
      && !latestRef.current.options.sidebarOverlayRef?.current
    ) {
      dispatch({ type: 'SET_SIDEBAR_OPEN', open: false });
    }
    dispatch({ type: 'SELECT_INSPECTOR_TAB', tab });
  }, []);

  const closeInspector = useCallback(() => {
    dispatch({ type: 'CLOSE_INSPECTOR' });
  }, []);

  const applyClarifications = useCallback((clarifications: AIClarificationState[]) => {
    dispatch({ type: 'SET_CLARIFICATIONS', clarifications });
  }, []);

  const updateMessages = useCallback(
    (updater: (current: AIChatMessage[]) => AIChatMessage[], bumpStream = false) => {
      dispatch({ type: 'UPDATE_MESSAGES', updater, bumpStream });
    },
    [],
  );

  const patchMessage = useCallback(
    (messageId: string, updater: (message: AIChatMessage) => AIChatMessage) => {
      dispatch({
        type: 'UPDATE_MESSAGES',
        updater: (current) => current.map((item) => (item.id === messageId ? updater(item) : item)),
      });
    },
    [],
  );

  const upsertExecution = useCallback((execution: AIActionExecution, includePersisted = false) => {
    dispatch({ type: 'UPSERT_EXECUTION', execution, includePersisted });
  }, []);

  const prependExecutions = useCallback(
    (executions: AIActionExecution[], includePersisted = false) => {
      dispatch({ type: 'PREPEND_EXECUTIONS', executions, includePersisted });
    },
    [],
  );

  const markContextExcluded = useCallback((clearedAt: string) => {
    dispatch({ type: 'MARK_CONTEXT_EXCLUDED', clearedAt });
  }, []);

  const focusComposer = useCallback(() => {
    dispatch({ type: 'FOCUS_COMPOSER' });
  }, []);

  const clearMessagesLocal = useCallback(() => {
    dispatch({ type: 'CLEAR_MESSAGES' });
  }, []);

  const retryHydration = useCallback(() => {
    lifecycleRef.current.hasHydratedScope = null;
    dispatch({ type: 'RETRY_PENDING_HYDRATE' });
  }, []);

  return {
    // 响应式状态
    sessions: state.sessions,
    activeSession: state.activeSession,
    chatSession,
    messages: state.messages,
    executions: state.executions,
    persistedExecutions: state.persistedExecutions,
    allExecutionsLoaded: state.allExecutionsLoaded,
    hydrationError: state.hydrationError,
    clarifications: state.clarifications,
    clarificationStatusByQuestionId,
    pendingClarifications,
    composerText: state.composerText,
    activeQuickMode: state.activeQuickMode,
    activeChatModel,
    chatRuntimeSettings,
    chatReasoningEffort: state.chatReasoningEffort,
    chatReplyLength: state.chatReplyLength,
    chatToolState: state.chatToolState,
    chatTopicKey,
    sidebarOpen: state.sidebarOpen,
    inspectorOpen: state.inspectorOpen,
    inspectorSelection: state.inspectorSelection,
    composerFocusSignal: state.composerFocusSignal,
    incognito: state.incognito,
    incognitoPinStreamLayout: state.incognitoPinStreamLayout,
    activeEntryContext,
    effectiveActiveDate,
    reflectionLetters: state.reflectionLetters,
    streamVersion: state.streamVersion,
    // 无陈旧闭包的同步读取
    getSnapshot: () => latestRef.current,
    // 单向动作方法
    setComposerText,
    flushComposerDraft: persistComposerDraftToStorage,
    clearSentComposerDraft,
    setActiveQuickMode,
    handleSelectQuickMode,
    handleClearQuickMode,
    activateQuickModeById,
    handleQuickPhrase,
    handleEditUserMessage,
    handleToggleSidebar,
    openSidebar,
    setSidebarWideOpen,
    closeSidebarTransient,
    handleSelectConversation,
    handleNewConversation,
    handleRenameConversation,
    handleTogglePinConversation,
    handleDeleteConversation,
    handleRestoreConversation,
    handleToggleIncognito,
    handleChatModelChange,
    handleChatReasoningEffortChange,
    handleChatReplyLengthChange,
    handleChatToolStateChange,
    openInspector,
    selectInspectorTab,
    closeInspector,
    focusComposer,
    saveApprovalDraft: saveSessionApprovalDraft,
    getApprovalDraftsForSession: getSessionApprovalDrafts,
    clearApprovalDraft: clearSessionApprovalDraft,
    applyClarifications,
    updateMessages,
    patchMessage,
    upsertExecution,
    prependExecutions,
    markContextExcluded,
    clearMessagesLocal,
    persistSessionPatch,
    refreshSessionsAndExecutions,
    syncCurrentSurfaceSession,
    emitSurfaceSync,
    markSyncTriggeredThisTurn,
    runSerializedSessionWrite,
    isSessionDeletingOrDeleted,
    onTurnSettled,
    retryHydration,
  };
}

export type AIChatSessionStore = ReturnType<typeof useAIChatSessionStore>;
