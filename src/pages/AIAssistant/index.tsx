import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { truncateUtf16Safe } from '../../shared/textTruncate';
import { ChatShell } from '../../components/AIAssistant/ChatShell';
import { ChatMessageList } from '../../components/AIAssistant/ChatMessageList';
import { ClarificationDock } from '../../components/AIAssistant/ClarificationDock';
import { ComposerBar } from '../../components/AIAssistant/ComposerBar';
import { ConversationSidebar } from '../../components/AIAssistant/ConversationSidebar';
import { InspectorPanel } from '../../components/AIAssistant/InspectorPanel';
import { ChatInfoBar } from '../../components/AIAssistant/ChatInfoBar';
import { MemoryCenterModal } from '../../components/AIAssistant/MemoryCenterModal';
import { StartupDotMatrixBackground } from '../../components/AIAssistant/StartupDotMatrixBackground';
import {
  BookIcon,
  CalendarIcon,
  ClipboardIcon,
  FileTextIcon,
  HistoryIcon,
  MemoryStackIcon,
  MoonIcon,
  PanelLeftIcon,
  PenLineIcon,
  SunIcon,
  WorkbenchIcon,
} from '../../components/AIAssistant/aiWorkbenchIcons';
import { DSButton, FigmaIcon } from '../../components/design-system';
import { PaperModal } from '../../components/paper/PaperModal';
import {
  AI_QUICK_TASK_MODES,
  COMPOSER_TOOLS_QUICK_MODES,
  WELCOME_QUICK_TASK_MODES,
  type AIQuickTaskModeDefinition,
  type AIQuickTaskModeIcon,
} from '../../shared/ai/quickTaskModes';
import { useAIChatModelOptions } from '../../components/AIAssistant/useAIChatModelOptions';
import { mergeAIModelOptions } from '../../components/AIAssistant/modelSelectUtils';
import { aiMemoryRepository } from '../../repositories/aiMemoryRepository';
import { taskRepository } from '../../repositories/taskRepository';
import { isAgentRuntimeAvailable } from '../../services/aiAgentBridge';
import { getDB } from '../../services/db';
import { DB_UPDATED_EVENT } from '../../services/dbEvents';
import { showGlobalToast } from '../../services/globalToast';
import { useLogicalToday } from '../../hooks/useLogicalToday';
import { formatLogicalDate } from '../../utils/logicalDate';
import { resolveWellnessActiveDate } from '../../services/wellnessTrends';
import { doesAIValidationMatchConfig } from '../../services/aiConnectionValidation';
import { getAIProviderPreset } from '../../shared/ai/providerPresets';
import {
  AI_SECRET_STATUS_CHANGED_EVENT,
  aiSecretStore,
} from '../../services/aiSecretStore';
import { readSettingsSnapshot } from '../../services/settingsSnapshot';
import { toUserFriendlyErrorMessage } from '../../shared/ai/userFacingCopy';
import type { AISecretStatus } from '../../shared/ai/providerTypes';
import type {
  AIAssistantDefaultToolState,
  AIAssistantEntryContext,
  AIAssistantParsePayload,
  AIAssistantParseResult,
  AIAssistantSurfaceMode,
  AIChatSession,
  AIModelReasoningEffort,
  AIModelRuntimeSettings,
  AIMemoryCard,
  AIReplyLength,
} from '../../types/ai';
import type { AppSettings, Habit, ProgressRecord, Task } from '../../types';
import {
  CHAT_COMPOSER_QUICK_PHRASES,
  cloneEntryContext,
  createDateFromDateString,
  createTransientAIChatSession,
  DEFAULT_CHAT_TOOL_STATE,
  EMPTY_CANDIDATE_UI_META,
  filterAndSortAvailableHabits,
  filterAndSortAvailableTasks,
  formatDate,
  getWeekRange,
  normalizeParseResult,
  resolveAIChatTopicKeys,
  sortMemoryCards,
  type CandidateUiMeta,
} from './utils/aiAssistantPageHelpers';
import { useAIAssistantCandidateActions } from './hooks/useAIAssistantCandidateActions';
import { useAIAssistantDraftAndEntry } from './hooks/useAIAssistantDraftAndEntry';
import { useAIAssistantInspectorContent } from './hooks/useAIAssistantInspectorContent';
import { useAIAssistantMemoryAndCoach } from './hooks/useAIAssistantMemoryAndCoach';
import { useAIAssistantSessionLifecycle } from './hooks/useAIAssistantSessionLifecycle';
import { useAIAssistantTurnOrchestration } from './hooks/useAIAssistantTurnOrchestration';
import { useAIMemoryCenter } from './hooks/useAIMemoryCenter';
import '../../styles/ai-workbench-tokens.css';
import './index.css';

export interface AIAssistantPageProps {
  surfaceMode?: AIAssistantSurfaceMode;
  isSurfaceActive?: boolean;
  onOpenSettings?: () => void;
  onReturnToSource?: (entryContext?: AIAssistantEntryContext | null) => void;
  entryContext?: AIAssistantEntryContext | null;
}

const renderStartupModeIcon = (icon: AIQuickTaskModeIcon) => {
  switch (icon) {
    case 'moon':
      return <MoonIcon size={18} strokeWidth={1.9} />;
    case 'book':
      return <BookIcon size={18} strokeWidth={1.9} />;
    case 'pen-line':
      return <PenLineIcon size={18} strokeWidth={1.9} />;
    case 'history':
      return <HistoryIcon size={18} strokeWidth={1.9} />;
    case 'calendar':
      return <CalendarIcon size={18} strokeWidth={1.9} />;
    case 'sun':
      return <SunIcon size={18} strokeWidth={1.9} />;
    case 'file-text':
      return <FileTextIcon size={18} strokeWidth={1.9} />;
    case 'clipboard':
      return <ClipboardIcon size={18} strokeWidth={1.9} />;
  }
};

const AIAssistantPage: React.FC<AIAssistantPageProps> = ({
  surfaceMode = 'workbench',
  isSurfaceActive = true,
  onOpenSettings,
  onReturnToSource,
  entryContext = null,
}) => {
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [secretStatus, setSecretStatus] = useState<AISecretStatus | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [availableTasks, setAvailableTasks] = useState<Task[]>([]);
  const [availableHabits, setAvailableHabits] = useState<Habit[]>([]);
  const [input, setInput] = useState('');
  const [activeQuickMode, setActiveQuickMode] = useState<AIQuickTaskModeDefinition | null>(null);
  const [chatModel, setChatModel] = useState('');
  // 思考强度：会话级设置，default 不发送参数（跟随服务商默认）。
  const [chatReasoningEffort, setChatReasoningEffort] =
    useState<AIModelReasoningEffort>('default');
  const [chatReplyLength, setChatReplyLength] =
    useState<AIReplyLength>('detailed');
  const [chatToolState, setChatToolState] =
    useState<AIAssistantDefaultToolState>(DEFAULT_CHAT_TOOL_STATE);
  const [activeChatSession, setActiveChatSession] = useState<AIChatSession | null>(null);
  const [chatSessions, setChatSessions] = useState<AIChatSession[]>([]);
  const [isParsing, setIsParsing] = useState(false);
  const [parseResult, setParseResult] = useState<AIAssistantParseResult | null>(null);
  const [candidateUiMeta, setCandidateUiMeta] = useState<CandidateUiMeta>(EMPTY_CANDIDATE_UI_META);
  const [isCoaching, setIsCoaching] = useState(false);
  const [pendingActionKey, setPendingActionKey] = useState<string | null>(null);
  const [writeFeedback, setWriteFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);
  const [workingEntryContext, setWorkingEntryContext] = useState<AIAssistantEntryContext | null>(
    () => cloneEntryContext(entryContext),
  );
  const [memoryCards, setMemoryCards] = useState<AIMemoryCard[]>([]);
  const [incognito, setIncognito] = useState(false);
  const [memoryModalOpen, setMemoryModalOpen] = useState(false);
  const [composerPopoverOpen, setComposerPopoverOpen] = useState(false);
  const [collapsePopoversSignal, setCollapsePopoversSignal] = useState(0);
  const [savingNoteMessageIds, setSavingNoteMessageIds] = useState<Set<string>>(() => new Set());
  const [retryingPersist, setRetryingPersist] = useState(false);
  const parseInFlightRef = useRef(false);
  const pendingActionRef = useRef<string | null>(null);
  const savingNoteMessageIdsRef = useRef<Set<string>>(new Set());
  const retryingPersistRef = useRef(false);
  const nextUiIdRef = useRef(0);
  const confirmedTaskFingerprintsRef = useRef<Set<string>>(new Set());

  const showWriteSuccess = useCallback((text: string) => {
    setWriteFeedback(null);
    showGlobalToast({
      type: 'success',
      content: text,
      duration: 1.5,
    });
  }, []);

  const applyAvailableTasks = useCallback((tasks: Task[] | undefined | null) => {
    setAvailableTasks(filterAndSortAvailableTasks(tasks));
  }, []);

  const applyAvailableHabits = useCallback((habits: Habit[] | undefined | null) => {
    setAvailableHabits(filterAndSortAvailableHabits(habits));
  }, []);

  useEffect(() => {
    let cancelled = false;
    let loadSeq = 0;
    let secretSeq = 0;

    const loadState = async () => {
      const currentLoadSeq = ++loadSeq;
      const currentSecretSeq = ++secretSeq;
      try {
        const [nextSettings, nextSecretStatus, nextTasks, nextMemoryCards, nextSnapshot] = await Promise.all([
          readSettingsSnapshot(),
          aiSecretStore.readStatus(),
          taskRepository.readAll(),
          aiMemoryRepository.readAll(),
          getDB(),
        ]);

        if (cancelled) {
          return;
        }

        if (currentLoadSeq === loadSeq) {
          setSettings(nextSettings);
          applyAvailableTasks(nextTasks);
          applyAvailableHabits(nextSnapshot.habits ?? []);
          setMemoryCards(sortMemoryCards(nextMemoryCards));
          setStatusError(null);
        }
        if (currentSecretSeq === secretSeq) {
          setSecretStatus(nextSecretStatus);
        }
      } catch (error) {
        if (cancelled || currentLoadSeq !== loadSeq) {
          return;
        }

        setStatusError(
          toUserFriendlyErrorMessage(error, '无法读取当前设备的 AI 配置状态'),
        );
      }
    };

    const refreshSecretStatus = async () => {
      const currentSecretSeq = ++secretSeq;
      try {
        const nextSecretStatus = await aiSecretStore.readStatus();

        if (cancelled || currentSecretSeq !== secretSeq) {
          return;
        }

        setSecretStatus(nextSecretStatus);
        setStatusError(null);
      } catch (error) {
        if (cancelled || currentSecretSeq !== secretSeq) {
          return;
        }

        setStatusError(
          toUserFriendlyErrorMessage(error, '无法读取当前设备的 AI 配置状态'),
        );
      }
    };

    void loadState();

    const handleDbUpdate = (event: Event) => {
      const detail = (event as CustomEvent).detail as { key?: string } | undefined;
      if (
        detail?.key === 'settings'
        || detail?.key === 'tasks'
        || detail?.key === 'habits'
        || detail?.key === 'aiMemoryCards'
      ) {
        void loadState();
      }
    };

    const handleAiSecretStatusChanged = (event: Event) => {
      const detail = (event as CustomEvent<AISecretStatus | undefined>).detail;
      if (detail) {
        secretSeq += 1;
        setSecretStatus(detail);
        setStatusError(null);
        return;
      }

      void refreshSecretStatus();
    };

    window.addEventListener(DB_UPDATED_EVENT, handleDbUpdate);
    window.addEventListener(
      AI_SECRET_STATUS_CHANGED_EVENT,
      handleAiSecretStatusChanged,
    );

    return () => {
      cancelled = true;
      window.removeEventListener(DB_UPDATED_EVENT, handleDbUpdate);
      window.removeEventListener(
        AI_SECRET_STATUS_CHANGED_EVENT,
        handleAiSecretStatusChanged,
      );
    };
  }, []);

  const aiSettings = settings?.ai;
  const providerPresetId = aiSettings?.providerPreset ?? 'openai';
  const providerPreset = getAIProviderPreset(providerPresetId);
  const normalizedBaseUrl = aiSettings?.baseUrl?.trim() ?? '';
  const normalizedModel = aiSettings?.model?.trim() ?? '';
  const lastValidation = aiSettings?.lastValidation ?? null;
  const streamingEnabled = aiSettings?.enableStreaming ?? false;
  const defaultReplyLength: AIReplyLength = aiSettings?.replyLength ?? 'detailed';
  const configured = Boolean(
    secretStatus?.hasKey
    && normalizedBaseUrl
    && normalizedModel,
  );
  // 连接测试不再是对话前置：未验证也直接发请求，失败由编排器回落为真实错误的助手消息。
  const interactionBusy = isParsing || isCoaching || pendingActionKey !== null;
  const allowWellnessWrites = aiSettings?.allowWellnessWrites ?? true;
  const activeEntryContext = workingEntryContext ?? entryContext;
  const sourcePage = activeEntryContext?.currentPage ?? 'ai-assistant';
  const sourceLabel = activeEntryContext?.sourceLabel;
  const sourceIntent = activeEntryContext?.description;
  const contextSummary = activeEntryContext?.contextSummary;
  const dayStartHour = settings?.schedule?.dayStartHour ?? 0;
  const startOfWeek: 0 | 1 = settings?.schedule?.startOfWeek === 0 ? 0 : 1;
  const logicalToday = useLogicalToday(dayStartHour);
  // 包3 G6 跨天翻日 + AI-02/AI-16：无入口日期时跟随逻辑「今天」（dayStartHour + 定时 +
  // 窗口可见性双触发），带入口日期保持冻结（入口日期是用户选择的查看日，
  // 评测锚点合同「以注入 activeDate 为唯一锚点」不变）。
  const [resolvedActiveDate, setResolvedActiveDate] = useState(
    () => resolveWellnessActiveDate(activeEntryContext?.activeDate, formatLogicalDate(new Date(), dayStartHour)),
  );
  const effectiveActiveDate = resolvedActiveDate;
  const effectiveWeekRange = useMemo(
    () => getWeekRange(createDateFromDateString(effectiveActiveDate), startOfWeek),
    [effectiveActiveDate, startOfWeek],
  );
  const projectProgressWriteSource: NonNullable<ProgressRecord['source']> =
    activeEntryContext?.source === 'task-manager' ? 'manager' : 'daily';
  const isDrawerSurface = surfaceMode === 'drawer';

  const updateParseResult = useCallback((
    updater: (current: NonNullable<AIAssistantParseResult>) => AIAssistantParseResult,
  ) => {
    setParseResult((current) => {
      if (!current) {
        return current;
      }

      return normalizeParseResult(updater(current), settings);
    });
  }, [settings]);

  const updateParsedPayload = useCallback((
    updater: (current: AIAssistantParsePayload) => AIAssistantParsePayload,
    metaUpdater?: (current: CandidateUiMeta) => CandidateUiMeta,
  ) => {
    updateParseResult((current) => ({
      ...current,
      parsed: updater(current.parsed),
    }));

    if (metaUpdater) {
      setCandidateUiMeta((current) => metaUpdater(current));
    }
  }, [updateParseResult]);

  const createUiId = useCallback((prefix: string): string => `${prefix}:${nextUiIdRef.current++}`, []);

  const createCandidateUiMeta = useCallback((payload: AIAssistantParsePayload): CandidateUiMeta => ({
    taskIds: (payload.tasks ?? []).map(() => createUiId('task')),
    taskUpdateIds: (payload.taskUpdates ?? []).map(() => createUiId('task-update')),
    projectProgressIds: (payload.projectProgressCandidates ?? []).map(() => createUiId('project-progress')),
    focusIds: (payload.focusCandidates ?? []).map(() => createUiId('focus')),
    dietIds: (payload.dietCandidates ?? []).map(() => createUiId('diet')),
    habitRecordIds: (payload.habitRecordCandidates ?? []).map(() => createUiId('habit-record')),
    habitIds: (payload.habitCandidates ?? []).map(() => createUiId('habit')),
    memoryDraftIds: (payload.memoryDrafts ?? []).map(() => createUiId('memory-draft')),
    waterIntakeIds: payload.waterCandidate?.intakes.map(() => createUiId('water-intake')) ?? [],
  }), [createUiId]);

  const activeChatModel = chatModel || normalizedModel || 'gpt-4.1-mini';
  const chatRuntimeSettings = useMemo<AIModelRuntimeSettings>(() => {
    const isSessionOverride = activeChatSession?.runtimeSettings?.modelSource === 'session-override';
    return {
      mode: 'standard',
      model: activeChatModel,
      modelSource: isSessionOverride ? 'session-override' : 'global',
      providerPreset: isSessionOverride
        ? (activeChatSession?.runtimeSettings?.providerPreset ?? providerPresetId)
        : providerPresetId,
      temperature: 0.7,
      topP: 1,
      streaming: streamingEnabled,
      reasoningEffort: chatReasoningEffort,
      replyLength: chatReplyLength,
      autoCollapseThinking: true,
    };
  }, [
    activeChatModel,
    activeChatSession?.runtimeSettings?.modelSource,
    activeChatSession?.runtimeSettings?.providerPreset,
    chatReasoningEffort,
    chatReplyLength,
    providerPresetId,
    streamingEnabled,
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
    toolState: chatToolState,
  }), [chatRuntimeSettings, chatToolState, chatTopicKey, effectiveActiveDate]);
  const chatSession = activeChatSession ?? fallbackChatSession;
  // 模型选择真实化：发现列表来自 provider /models（复用 ai:list-models 链路），
  // 当前模型恒在且置顶；切换只作用于当前会话（handleChatModelChange 落 session）。
  const chatModelOptionsState = useAIChatModelOptions({
    providerPreset: providerPresetId,
    baseUrl: normalizedBaseUrl,
    secretVersion: secretStatus?.secretVersion,
    enabled: Boolean(secretStatus?.hasKey && normalizedBaseUrl),
  });
  const chatModelOptions = useMemo(
    () => mergeAIModelOptions(chatModelOptionsState.models, activeChatModel),
    [activeChatModel, chatModelOptionsState.models],
  );

  const clearIncognitoStateRef = useRef<(() => void) | null>(null);
  const incognitoStateRef = useRef(incognito);
  incognitoStateRef.current = incognito;
  const handleToggleIncognito = useCallback(() => {
    if (incognitoStateRef.current) {
      clearIncognitoStateRef.current?.();
      setIncognito(false);
    } else {
      setIncognito(true);
    }
  }, []);

  const handleMemoryCenterError = useCallback((message: string) => {
    setWriteFeedback({ type: 'error', text: message });
  }, []);

  const memoryCenter = useAIMemoryCenter({
    onError: handleMemoryCenterError,
  });

  const {
    chatController,
    pendingAgentRuns,
    setPendingAgentRuns,
    inFlightAgentRunIds,
    inFlightProposalIds,
    inFlightExecutionIds,
    agentConflictByRunId,
    pendingUndoConflict,
    confirmForceUndo,
    cancelForceUndo,
    workbenchState,
    handleApproveAgentRun,
    handleRejectAgentRun,
    handleRefreshAgentConflict,
    handleWorkbenchEdit,
    persistChatSessionPatch,
    retryChatPersist,
    chatPersistWarning,
    applyChatClarifications,
    chatClarificationStatusByQuestionId,
    chatPendingClarifications,
    removePoolCandidatesByEntity,
    reflectionLetters,
    handleRetryChatMessage,
    handleSendComposerMessage,
    handleInspectorTabSelect,
    resetSessionTurnTransientState,
    autoActionHistory,
    setAutoActionHistory,
    persistedChatExecutions,
    setPersistedChatExecutions,
    latestUndoableAction,
    setLatestUndoableAction,
  } = useAIAssistantTurnOrchestration({
    settings,
    secretStatus,
    providerPresetId,
    normalizedBaseUrl,
    lastValidation,
    streamingEnabled,
    activeEntryContext,
    effectiveActiveDate,
    effectiveWeekRange,
    activeChatModel,
    chatRuntimeSettings,
    chatToolState,
    chatTopicKey,
    activeChatSession,
    setActiveChatSession,
    chatSession,
    setChatSessions,
    setInput,
    setParseResult,
    setCandidateUiMeta,
    createCandidateUiMeta,
    setWriteFeedback,
    activeQuickMode,
    setActiveQuickMode,
    incognito,
    defaultInspectorOpen: false,
    surfaceMode,
    onMemoryChanged: memoryCenter.refreshMemory,
  });

  const handleSaveToNote = useCallback((payload: { messageId: string; content: string }) => {
    const trimmed = payload.content.trim();
    if (!trimmed) {
      return;
    }
    if (isAgentRuntimeAvailable()) {
      if (chatController.chatBusy) {
        return;
      }
      const snippet = trimmed.length > 1500 ? truncateUtf16Safe(trimmed, 1500, '\n...') : trimmed;
      handleSendComposerMessage(
        `请将以下内容整理并存成一篇本地笔记，直接发起保存确认卡片：\n\n${snippet}`,
        { ignoreActiveQuickMode: true },
      );
      return;
    }
    if (typeof window !== 'undefined' && typeof window.notesAPI?.writeFile === 'function') {
      if (savingNoteMessageIdsRef.current.has(payload.messageId)) {
        return;
      }
      savingNoteMessageIdsRef.current.add(payload.messageId);
      setSavingNoteMessageIds(new Set(savingNoteMessageIdsRef.current));
      const filePath = `ai-note-${Date.now()}.md`;
      void (async () => {
        try {
          if (typeof window.notesAPI?.create === 'function') {
            const createRes = await window.notesAPI.create(filePath, 'file');
            if (!createRes?.success) {
              throw new Error(createRes?.error || '创建本地笔记文件失败');
            }
          }
          const writeRes = await window.notesAPI.writeFile(filePath, `# AI 助手整理笔记\n\n${trimmed}\n`);
          if (!writeRes?.success) {
            throw new Error(writeRes?.error || '写入本地笔记失败');
          }
          showWriteSuccess('已保存到本地笔记');
        } catch (error: unknown) {
          setWriteFeedback({
            type: 'error',
            text: toUserFriendlyErrorMessage(error, '存入笔记失败'),
          });
        } finally {
          savingNoteMessageIdsRef.current.delete(payload.messageId);
          setSavingNoteMessageIds(new Set(savingNoteMessageIdsRef.current));
        }
      })();
      return;
    }
    setWriteFeedback({ type: 'error', text: '当前运行环境暂不支持直接写入本地笔记' });
  }, [chatController.chatBusy, handleSendComposerMessage, showWriteSuccess]);

  const {
    sidebarOpen,
    composerFocusSignal,
    handleToggleSidebar,
    handleSelectConversation,
    handleNewConversation,
    handleChatComposerChange,
    handleChatModelChange,
    handleChatReasoningEffortChange,
    handleChatReplyLengthChange,
    handleChatToolStateChange,
    handleSelectQuickMode,
    handleClearQuickMode,
    activateQuickModeById,
    handleQuickPhrase,
    handleEditUserMessage,
  } = useAIAssistantSessionLifecycle({
    settingsLoaded: settings !== null,
    surfaceMode,
    isSurfaceActive,
    entryRequestId: entryContext?.requestId ?? null,
    incognito,
    hasExplicitEntryIntent: Boolean(activeEntryContext?.suggestedInput?.trim()),
    normalizedModel,
    providerPreset: providerPresetId,
    defaultReplyLength,
    effectiveActiveDate,
    chatTopicKeys,
    chatTopicKey,
    chatRuntimeSettings,
    chatToolState,
    chatModel,
    setChatModel,
    setChatReasoningEffort,
    setChatReplyLength,
    setChatToolState,
    setActiveChatSession,
    chatSession,
    setChatSessions,
    chatController,
    persistChatSessionPatch,
    applyChatClarifications,
    setActiveQuickMode,
    setPersistedChatExecutions,
    setPendingAgentRuns,
    onResetSessionTransientState: resetSessionTurnTransientState,
    setInput,
    setParseResult,
    setCandidateUiMeta,
  });

  const beginConfirmAction = useCallback((actionKey: string): boolean => {
    if (parseInFlightRef.current || pendingActionRef.current !== null) {
      return false;
    }

    pendingActionRef.current = actionKey;
    setPendingActionKey(actionKey);
    setWriteFeedback(null);
    return true;
  }, []);

  const finishConfirmAction = useCallback(() => {
    pendingActionRef.current = null;
    setPendingActionKey(null);
  }, []);

  const memoryAndCoach = useAIAssistantMemoryAndCoach({
    settings,
    configured,
    providerPresetId,
    normalizedBaseUrl,
    normalizedModel,
    streamingEnabled,
    interactionBusy,
    pendingActionKey,
    parseInFlightRef,
    setIsCoaching,
    activeEntryContextSource: activeEntryContext?.source,
    effectiveActiveDate,
    sourcePage,
    sourceLabel,
    sourceIntent,
    contextSummary,
    memoryCards,
    setMemoryCards,
    parseResult,
    setParseResult,
    setCandidateUiMeta,
    createUiId,
    updateParsedPayload,
    beginConfirmAction,
    finishConfirmAction,
    showWriteSuccess,
    setWriteFeedback,
  });

  const {
    restoredDraftDateNotice,
    saveCurrentWorkingDraftSnapshot,
    flushComposerDraft,
  } = useAIAssistantDraftAndEntry({
    entryContext,
    workingEntryContext,
    setWorkingEntryContext,
    activeEntryContext,
    effectiveActiveDate,
    setResolvedActiveDate,
    input,
    setInput,
    parseResult,
    setParseResult,
    setCandidateUiMeta,
    setWriteFeedback,
    confirmedTaskFingerprintsRef,
    recallQuery: memoryAndCoach.recallQuery,
    setRecallQuery: memoryAndCoach.setRecallQuery,
    recallResult: memoryAndCoach.recallResult,
    setRecallResult: memoryAndCoach.setRecallResult,
    setRecallError: memoryAndCoach.setRecallError,
    coachInput: memoryAndCoach.coachInput,
    setCoachInput: memoryAndCoach.setCoachInput,
    coachResult: memoryAndCoach.coachResult,
    setCoachResult: memoryAndCoach.setCoachResult,
    setCoachError: memoryAndCoach.setCoachError,
    chatComposerText: chatController.composerText,
    chatInspectorOpen: chatController.inspectorOpen,
    chatInspectorSelection: chatController.inspectorSelection,
    chatHydrate: chatController.hydrate,
    setChatComposerText: chatController.setComposerText,
    activateQuickModeById,
    dayStartHour,
    logicalToday,
    isDrawerSurface,
    isSurfaceActive,
    incognito,
  });

  const candidateActions = useAIAssistantCandidateActions({
    settings,
    configured,
    providerPresetId,
    normalizedBaseUrl,
    normalizedModel,
    streamingEnabled,
    allowWellnessWrites,
    isDrawerSurface,
    interactionBusy,
    pendingActionKey,
    pendingActionRef,
    parseInFlightRef,
    confirmedTaskFingerprintsRef,
    parseResult,
    setParseResult,
    candidateUiMeta,
    setCandidateUiMeta,
    setInput,
    setIsParsing,
    setWriteFeedback,
    showWriteSuccess,
    beginConfirmAction,
    finishConfirmAction,
    updateParsedPayload,
    createUiId,
    createCandidateUiMeta,
    availableTasks,
    applyAvailableTasks,
    applyAvailableHabits,
    effectiveActiveDate,
    effectiveWeekRange,
    projectProgressWriteSource,
    activeEntryContextSource: activeEntryContext?.source,
    sourcePage,
    sourceLabel,
    sourceIntent,
    contextSummary,
    chatSessionId: chatSession.id,
    chatActiveSessionId: chatController.activeSession?.id,
    chatMessages: chatController.messages,
    chatExecutions: chatController.executions,
    chatHydrate: chatController.hydrate,
    chatUpsertExecution: chatController.upsertExecution,
    chatUndoExecution: chatController.undoExecution,
    setChatComposerText: chatController.setComposerText,
    removePoolCandidatesByEntity,
    setAutoActionHistory,
    latestUndoableAction,
    setLatestUndoableAction,
    saveCurrentWorkingDraftSnapshot,
    incognito,
  });

  clearIncognitoStateRef.current = () => {
    setInput('');
    setParseResult(null);
    setCandidateUiMeta(EMPTY_CANDIDATE_UI_META);
    memoryAndCoach.setRecallQuery('');
    memoryAndCoach.setRecallResult(null);
    memoryAndCoach.setCoachInput('');
    memoryAndCoach.setCoachResult(null);
    chatController.setComposerText('');
    chatController.hydrate({ messages: [], executions: [] });
    resetSessionTurnTransientState();
  };

  const {
    candidateInspectorContent,
    historyInspectorContent,
    inspectorCitations,
    candidateSnapshots,
    latestCandidateBlockId,
    memoryCardsContent,
    evidenceInspectorContent,
    linkageStatusLabel,
    pendingWorkbenchCount,
    handleToggleWorkbench,
  } = useAIAssistantInspectorContent({
    parseResult,
    entrySource: activeEntryContext?.source,
    availableTasks,
    availableHabits,
    effectiveActiveDate,
    candidateUiMeta,
    interactionBusy,
    isParsing,
    allowWellnessWrites,
    pendingActionKey,
    autoActionHistory,
    persistedChatExecutions,
    chatMessages: chatController.messages,
    chatProposals: chatController.proposals,
    chatExecutions: chatController.executions,
    chatPendingCandidates: chatController.pendingCandidates,
    chatInspectorOpen: chatController.inspectorOpen,
    chatInspectorSelection: chatController.inspectorSelection,
    chatCloseInspector: chatController.closeInspector,
    handleInspectorTabSelect,
    onUndoExecution: chatController.undoExecution,
    candidateActions,
    memoryAndCoach,
  });

  useEffect(() => {
    if (isDrawerSurface) {
      chatController.closeInspector();
    }
  }, [isDrawerSurface, entryContext?.requestId, chatController.closeInspector]);

  const noticesContent = (statusError
    || writeFeedback?.type === 'error'
    || restoredDraftDateNotice
    || chatPersistWarning
    || latestUndoableAction) ? (
      <>
        {statusError ? (
          <div className="aiwb-notice aiwb-notice--error" role="alert">
            <span className="aiwb-notice__text">
              <span className="aiwb-notice__title">无法读取 AI 状态</span>
              <span className="aiwb-notice__desc">{statusError}</span>
            </span>
          </div>
        ) : null}

        {writeFeedback?.type === 'error' ? (
          <div className="aiwb-notice aiwb-notice--error" role="alert">
            <span className="aiwb-notice__text">
              <span className="aiwb-notice__title">{writeFeedback.text}</span>
            </span>
          </div>
        ) : null}

        {restoredDraftDateNotice ? (
          <div
            className="aiwb-notice aiwb-notice--info"
            role="status"
            data-testid="ai-restored-draft-date-notice"
          >
            <span className="aiwb-notice__text">
              <span className="aiwb-notice__title">{restoredDraftDateNotice}</span>
            </span>
          </div>
        ) : null}

        {chatPersistWarning ? (
          <div
            className="aiwb-notice aiwb-notice--error"
            role="alert"
            data-testid="ai-chat-persist-warning"
          >
            <span className="aiwb-notice__text">
              <span className="aiwb-notice__title">对话记录保存失败</span>
              <span className="aiwb-notice__desc">
                本轮内容已生成并展示，已自动完成操作的撤销记录已优先保存；其余记录可重试写入。
              </span>
            </span>
            <button
              type="button"
              className="aiwb-btn aiwb-btn--undo"
              data-testid="ai-chat-persist-retry"
              disabled={retryingPersist}
              onClick={() => {
                if (retryingPersistRef.current) return;
                retryingPersistRef.current = true;
                setRetryingPersist(true);
                void retryChatPersist().finally(() => {
                  retryingPersistRef.current = false;
                  setRetryingPersist(false);
                });
              }}
            >
              重试保存
            </button>
          </div>
        ) : null}

        {latestUndoableAction ? (
          <div className="aiwb-notice aiwb-notice--success">
            <span className="aiwb-notice__text">
              <span className="aiwb-notice__title">{latestUndoableAction.label}</span>
              <span className="aiwb-notice__desc">刚刚已自动执行低风险动作。</span>
            </span>
            <button
              type="button"
              className="aiwb-btn aiwb-btn--undo"
              onClick={candidateActions.handleUndoLatestAutoAction}
              disabled={pendingActionKey === `undo:auto:${latestUndoableAction.id}`}
            >
              立即撤销
            </button>
          </div>
        ) : null}
      </>
    ) : null;

  const latestUserMessageId = useMemo(() => {
    for (let index = chatController.messages.length - 1; index >= 0; index -= 1) {
      if (chatController.messages[index].role === 'user') {
        return chatController.messages[index].id;
      }
    }
    return null;
  }, [chatController.messages]);

  const activeSessionTitle = useMemo(() => {
    if (isDrawerSurface || chatController.messages.length === 0) {
      return '';
    }
    const rawTitle = chatController.activeSession?.title?.trim() ?? '';
    return rawTitle && rawTitle !== '新对话' ? rawTitle : '';
  }, [chatController.activeSession?.title, chatController.messages.length, isDrawerSurface]);

  const handleRequestExpandDock = useCallback(() => {
    setCollapsePopoversSignal((count) => count + 1);
  }, []);

  const handleToggleMemoryModal = useCallback(() => {
    setMemoryModalOpen((prev) => {
      const next = !prev;
      if (next && memoryCenter.available) {
        void memoryCenter.refreshMemory();
      }
      return next;
    });
  }, [memoryCenter]);

  return (
    <div
      className="aiwb-root"
      data-sidebar-open={isDrawerSurface ? undefined : sidebarOpen}
    >
      <ChatShell
        surfaceMode={surfaceMode}
        sidebarOpen={!isDrawerSurface && sidebarOpen}
        onCloseSidebar={handleToggleSidebar}
        onCloseInspector={chatController.closeInspector}
        composerPopoverOpen={composerPopoverOpen}
        inspectorOpen={chatController.inspectorOpen}
        isEmpty={chatController.messages.length === 0}
        sessionKey={chatController.activeSession?.id ?? chatSession.id}
        latestUserMessageId={latestUserMessageId}
        sidebar={!isDrawerSurface ? (
          <ConversationSidebar
            open={sidebarOpen}
            sessions={chatSessions}
            activeSessionId={chatController.activeSession?.id ?? null}
            busy={chatController.chatBusy}
            onSelectSession={(session) => {
              void handleSelectConversation(session);
            }}
            onNewConversation={handleNewConversation}
          />
        ) : null}
        notices={noticesContent}
        clarificationDock={chatPendingClarifications.length > 0 ? (
          <ClarificationDock
            states={chatPendingClarifications}
            onAnswer={chatController.answerClarification}
            busy={chatController.chatBusy}
            compact={composerPopoverOpen}
            onRequestExpand={handleRequestExpandDock}
          />
        ) : undefined}
        scrollSignal={`${chatController.messages.length}:${chatController.chatBusy ? 'busy' : 'idle'}:${chatController.streamVersion}`}
        header={(
          <>
            <div className="aiwb-header__left">
              {!isDrawerSurface ? (
                <button
                  type="button"
                  className="aiwb-sidebar-toggle"
                  data-testid="ai-chat-sidebar-toggle"
                  aria-label={sidebarOpen ? '收起会话侧边栏' : '展开会话侧边栏'}
                  aria-expanded={sidebarOpen}
                  onClick={handleToggleSidebar}
                >
                  <PanelLeftIcon size={16} strokeWidth={2} active={sidebarOpen} />
                </button>
              ) : null}
              {!isDrawerSurface && activeEntryContext && onReturnToSource ? (
                <button
                  type="button"
                  className="aiwb-top-link"
                  data-testid="ai-topbar-return-source-btn"
                  aria-label="返回原页面"
                  onClick={() => onReturnToSource(activeEntryContext)}
                >
                  <FigmaIcon name="arrow-left" size={14} />
                  <span>返回原页面</span>
                </button>
              ) : null}
              <ChatInfoBar
                incognito={incognito}
                compact={isDrawerSurface}
                statusLabel={linkageStatusLabel}
              />
            </div>
            {activeSessionTitle ? (
              <h1 className="aiwb-header__title" title={activeSessionTitle}>
                {activeSessionTitle}
              </h1>
            ) : null}
            <div className="aiwb-header__right">
              {(() => {
                const memoryCount = memoryCenter.memorySnapshot
                  ? memoryCenter.memorySnapshot.memories.length
                  : memoryAndCoach.visibleMemoryCards.length;
                const memoryPendingCount = memoryCenter.pendingProposalCount;
                const memoryBadgeCount = memoryPendingCount > 0 ? memoryPendingCount : memoryCount;
                const workbenchPendingCount = pendingWorkbenchCount + pendingAgentRuns.length;
                return (
                  <>
                    <button
                      type="button"
                      className="aiwb-top-action"
                      data-testid="ai-topbar-memory-btn"
                      aria-expanded={memoryModalOpen}
                      aria-label="记忆与画像"
                      title="记忆与画像（跨对话生效的个人档案与长期记忆）"
                      onClick={handleToggleMemoryModal}
                    >
                      <MemoryStackIcon size={16} strokeWidth={1.9} active={memoryModalOpen} />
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
                      aria-expanded={chatController.inspectorOpen}
                      aria-label={chatController.inspectorOpen ? '收起工作台' : '展开工作台'}
                      title={chatController.inspectorOpen ? '收起工作台' : '工作台（候选、动作、依据与历史）'}
                      onClick={handleToggleWorkbench}
                    >
                      <WorkbenchIcon size={16} strokeWidth={1.9} active={chatController.inspectorOpen} />
                      {workbenchPendingCount > 0 ? (
                        <span className="aiwb-top-action__badge aiwb-top-action__badge--accent">
                          {workbenchPendingCount}
                        </span>
                      ) : null}
                    </button>
                  </>
                );
              })()}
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
            <p className="aiwb-startup__greeting">今天想让我帮你做点什么？</p>
            <p className="aiwb-startup__hint">
              {sourceLabel
                ? `已了解你在「${sourceLabel}」的内容，可以直接记录、提问或发起整理。`
                : '可以直接记录、提问，或从下面的快捷入口开始。'}
            </p>
          </div>
        )}
        startupSuggestions={(
          <div className="aiwb-startup__cards">
            {WELCOME_QUICK_TASK_MODES.map((mode) => {
              const isModeActive = activeQuickMode?.id === mode.id;
              return (
                <button
                  key={mode.id}
                  type="button"
                  className="aiwb-startup-card"
                  data-mode-id={mode.id}
                  data-active={isModeActive || undefined}
                  aria-label={mode.label}
                  aria-pressed={isModeActive}
                  onClick={() => handleSelectQuickMode(mode)}
                >
                  <span className="aiwb-startup-card__icon" aria-hidden="true">
                    {renderStartupModeIcon(mode.icon)}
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
          <ChatMessageList
            messages={chatController.messages}
            proposals={chatController.proposals}
            executions={chatController.executions}
            reflectionLetters={reflectionLetters}
            runtimeMode={chatRuntimeSettings.mode}
            onConfirmAllCandidates={candidateActions.handleConfirmAllCandidates}
            onIgnoreAllCandidates={candidateActions.handleIgnoreAllCandidates}
            onInspect={chatController.openInspector}
            onConfirmProposal={chatController.confirmProposal}
            onRejectProposal={chatController.rejectProposal}
            onUndoExecution={chatController.undoExecution}
            onAnswerClarification={chatController.answerClarification}
            clarificationStatusByQuestionId={chatClarificationStatusByQuestionId}
            onRetry={handleRetryChatMessage}
            onEditUserMessage={handleEditUserMessage}
            onSaveToNote={handleSaveToNote}
            pendingAgentRuns={pendingAgentRuns}
            busyAgentRunIds={inFlightAgentRunIds}
            busyProposalIds={inFlightProposalIds}
            busyExecutionIds={inFlightExecutionIds}
            onApproveAgentRun={handleApproveAgentRun}
            onRejectAgentRun={handleRejectAgentRun}
            agentConflictByRunId={agentConflictByRunId}
            onRefreshAgentConflict={handleRefreshAgentConflict}
            busy={chatController.chatBusy}
            candidateBusy={interactionBusy}
            savingNoteMessageIds={savingNoteMessageIds}
          />
        )}
        inspector={(
          <InspectorPanel
            open={chatController.inspectorOpen}
            selection={chatController.inspectorSelection}
            surfaceMode={surfaceMode}
            candidateSnapshots={candidateSnapshots}
            latestCandidateBlockId={latestCandidateBlockId}
            proposals={chatController.proposals}
            executions={chatController.executions}
            reflectionLetters={reflectionLetters}
            citations={inspectorCitations}
            candidatesContent={candidateInspectorContent}
            evidenceContent={evidenceInspectorContent}
            historyContent={historyInspectorContent}
            onTabSelect={handleInspectorTabSelect}
            onToggleInspector={handleToggleWorkbench}
            onCloseInspector={chatController.closeInspector}
            onConfirmProposal={chatController.confirmProposal}
            onRejectProposal={chatController.rejectProposal}
            onUndoExecution={chatController.undoExecution}
            pendingAgentRuns={pendingAgentRuns}
            busyAgentRunIds={inFlightAgentRunIds}
            busyProposalIds={inFlightProposalIds}
            busyExecutionIds={inFlightExecutionIds}
            onApproveAgentRun={handleApproveAgentRun}
            onRejectAgentRun={handleRejectAgentRun}
            agentConflictByRunId={agentConflictByRunId}
            onRefreshAgentConflict={handleRefreshAgentConflict}
            workbenchState={workbenchState}
            onWorkbenchEdit={handleWorkbenchEdit}
            memorySnapshot={memoryCenter.memorySnapshot}
            memoryLoading={memoryCenter.memoryLoading}
            incognito={incognito}
            onRefreshMemory={memoryCenter.refreshMemory}
            onConsolidateMemory={memoryCenter.consolidateMemory}
            consolidatingMemory={memoryCenter.consolidatingMemory}
            onResolveProfileProposal={memoryCenter.resolveProfileProposal}
            onUpsertProfileField={memoryCenter.upsertProfileField}
            onSetProfileLock={memoryCenter.setProfileLock}
            onUpdateMemoryItem={memoryCenter.updateMemoryItem}
            onForgetMemoryItem={memoryCenter.forgetMemoryItem}
          />
        )}
        composer={(
          <ComposerBar
            value={chatController.composerText}
            model={activeChatModel}
            modelOptions={chatModelOptions}
            modelOptionsLoading={chatModelOptionsState.loading}
            modelOptionsError={chatModelOptionsState.error}
            modelOptionsNotConfigured={chatModelOptionsState.notConfigured}
            modelProviderLabel={providerPreset?.label}
            reasoningEffort={chatReasoningEffort}
            replyLength={chatReplyLength}
            toolState={chatToolState}
            incognito={incognito}
            onToggleIncognito={handleToggleIncognito}
            quickPhrases={CHAT_COMPOSER_QUICK_PHRASES}
            quickModes={COMPOSER_TOOLS_QUICK_MODES}
            slashModes={AI_QUICK_TASK_MODES}
            activeQuickMode={activeQuickMode}
            busy={chatController.chatBusy}
            focusSignal={composerFocusSignal}
            collapsePopoversSignal={collapsePopoversSignal}
            onPopoverOpenChange={setComposerPopoverOpen}
            placeholder="继续追问，或输入指令（如：把周五的任务移到上午）..."
            onChange={handleChatComposerChange}
            onFlushDraft={flushComposerDraft}
            onSend={handleSendComposerMessage}
            onCancel={chatController.cancelTurn}
            onModelChange={handleChatModelChange}
            onModelOptionsRefresh={chatModelOptionsState.refresh}
            onOpenSettings={onOpenSettings}
            onReasoningEffortChange={handleChatReasoningEffortChange}
            onReplyLengthChange={handleChatReplyLengthChange}
            onToolStateChange={handleChatToolStateChange}
            onQuickPhrase={handleQuickPhrase}
            onSelectQuickMode={handleSelectQuickMode}
            onClearQuickMode={handleClearQuickMode}
            onClearContext={chatController.clearContext}
          />
        )}
        />
      <MemoryCenterModal
        open={memoryModalOpen}
        onClose={() => setMemoryModalOpen(false)}
        memorySnapshot={memoryCenter.memorySnapshot}
        memoryLoading={memoryCenter.memoryLoading}
        incognito={incognito}
        legacyMemoryContent={memoryCardsContent}
        onRefreshMemory={memoryCenter.refreshMemory}
        onConsolidateMemory={memoryCenter.consolidateMemory}
        consolidatingMemory={memoryCenter.consolidatingMemory}
        onResolveProfileProposal={memoryCenter.resolveProfileProposal}
        onUpsertProfileField={memoryCenter.upsertProfileField}
        onSetProfileLock={memoryCenter.setProfileLock}
        onUpdateMemoryItem={memoryCenter.updateMemoryItem}
        onForgetMemoryItem={memoryCenter.forgetMemoryItem}
      />
      <PaperModal
        open={Boolean(pendingUndoConflict)}
        onClose={cancelForceUndo}
        closeDisabled={Boolean(pendingUndoConflict?.busy)}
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
              disabled={Boolean(pendingUndoConflict?.busy)}
              onClick={cancelForceUndo}
            >
              保留我的修改
            </DSButton>
            <DSButton
              intent="danger"
              mode="primary"
              icon="refresh"
              loading={Boolean(pendingUndoConflict?.busy)}
              disabled={Boolean(pendingUndoConflict?.busy)}
              onClick={() => {
                void confirmForceUndo();
              }}
            >
              仍然撤销并覆盖
            </DSButton>
          </>
        )}
      >
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12, padding: '8px 0' }}>
          <FigmaIcon name="warning" size={20} style={{ flexShrink: 0, marginTop: 2 }} />
          <div style={{ fontSize: 14, lineHeight: 1.6, color: 'var(--lm-paper-text)' }}>
            {pendingUndoConflict?.message ?? '这条记录在助手修改后你又手动编辑过，继续撤销会覆盖你的最新修改。'}
          </div>
        </div>
      </PaperModal>
    </div>
  );
};

export default AIAssistantPage;
