import { useCallback, useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import {
  useAIChatController,
  type AIChatSendMessageOptions,
  type AIChatTurnStreamHandle,
  type AIInspectorSelection,
} from '../../../components/AIAssistant/useAIChatController';
import type { AgentPendingApprovalApproveInput } from '../../../components/AIAssistant/AgentPendingApprovalCard';
import type { ChatClarificationStatusByQuestionId } from '../../../components/AIAssistant/chatCards';
import {
  applyAgentStreamWorkbenchEvent,
  createInitialWorkbenchState,
} from '../../../components/AIAssistant/workbenchSync';
import {
  deriveConversationTitle,
  writeLastWorkbenchAIChatSessionId,
} from '../../../components/AIAssistant/conversationSidebarUtils';
import { listActiveReflectionLetters, saveReflectionLetter } from '../../../commands/reflectionLetters';
import { DB_UPDATED_EVENT } from '../../../services/dbEvents';
import { aiChatRepository } from '../../../repositories/aiChatRepository';
import { executeAIActionProposal, undoAIActionExecution } from '../../../services/aiActionExecutor';
import {
  isAgentRuntimeAvailable,
  listPendingAgentRuns,
  mapAgentRunResultToChatTurn,
  rejectAgentRun,
  resumeAgentRun,
  runAgentTurnThroughBridge,
  undoAgentActionViaBridge,
} from '../../../services/aiAgentBridge';
import type {
  AIAssistantAutoActionExecutionHistoryItem,
  AIAssistantUndoableAutoAction,
} from '../../../services/aiAssistantAutoActions';
import {
  buildPendingCandidateRefs,
  mergePendingCandidateRefs,
} from '../../../services/aiChat/pendingCandidateCarryOver';
import { deriveTurnContext } from '../../../services/aiChat/turnContext';
import {
  formatToolDisplayName,
  formatVersionConflictMessage,
  toUserFriendlyErrorMessage,
} from '../../../shared/ai/userFacingCopy';
import type { AIRouteId } from '../../../services/aiIntentRouting';
import {
  isWeeklyReflectionRequest,
  runAIChatTurn,
  WEB_SEARCH_CONSENT_CLARIFICATION_ID,
} from '../../../services/aiChatOrchestrator';
import { getDB } from '../../../services/db';
import {
  getQuickTaskModeById,
  toChatMessageQuickMode,
  type AIQuickTaskModeDefinition,
} from '../../../shared/ai/quickTaskModes';
import {
  applyReflectionProposalConfirmed,
  applyReflectionProposalRejected,
  applyReflectionProposalUndone,
  isReflectionProposalId,
  parseReflectionLetterId,
} from '../../../services/reflectionActionBridge';
import type {
  AIConnectionValidationResult,
  AIProviderPreset,
  AISecretStatus,
} from '../../../shared/ai/providerTypes';
import type { AgentPendingRunSummary, AgentToolTraceItem } from '../../../types/aiAgent';
import type {
  AgentWorkbenchStateDelta,
  AgentWorkbenchStateSnapshot,
} from '../../../types/aiWorkbench';
import type { AppSettings, ReflectionLetter } from '../../../types';
import type {
  AIAssistantDefaultToolState,
  AIAssistantEntryContext,
  AIAssistantParsePayload,
  AIAssistantParseResult,
  AIActionExecution,
  AIActionProposal,
  AIChatBlock,
  AIChatMessage,
  AIChatMessageQuickMode,
  AIChatPendingCandidateRef,
  AIChatSession,
  AIClarificationState,
  AIModelRuntimeSettings,
} from '../../../types/ai';
import {
  buildChatClarificationStatusByQuestionId,
  buildChatHistoryEntries,
  createFailedChatTurn,
  DEFAULT_CHAT_ENTRY_CONTEXT,
  EMPTY_CANDIDATE_UI_META,
  mergeChatClarificationStates,
  normalizeParseResult,
  readWebSearchConsent,
  replacePendingProposalMessageId,
  shouldDeriveConversationTitle,
  type CandidateUiMeta,
  type ChatPersistTurnBundle,
} from '../utils/aiAssistantPageHelpers';

const buildAgentUndoableExecutions = (
  toolTrace: AgentToolTraceItem[] | undefined,
  nowIso: string,
): {
  executions: AIActionExecution[];
  latestTierAAutoAction: AIAssistantUndoableAutoAction | null;
} => {
  if (!Array.isArray(toolTrace) || toolTrace.length === 0) {
    return { executions: [], latestTierAAutoAction: null };
  }
  const executions: AIActionExecution[] = [];
  let latestTierAAutoAction: AIAssistantUndoableAutoAction | null = null;

  for (const item of toolTrace) {
    if (item.status !== 'succeeded' || !item.undoToken?.trim()) {
      continue;
    }
    const summary = (
      item.resultSummary
      || item.argumentSummary
      || formatToolDisplayName(item.toolName)
    ).trim();
    const executionId = `agent-exec:${item.toolCallId}`;
    const execution: AIActionExecution = {
      id: executionId,
      proposalId: `agent-call:${item.toolCallId}`,
      executedAt: nowIso,
      executor: item.riskTier === 'tier_a' ? 'auto' : 'user-confirmed',
      commandName: item.toolName,
      resultSummary: summary,
      undoAvailable: true,
      undoPayload: {
        kind: 'agent.undoToken',
        undoToken: item.undoToken,
        toolName: item.toolName,
      },
    };
    executions.push(execution);
    if (item.riskTier === 'tier_a') {
      latestTierAAutoAction = {
        id: executionId,
        kind: 'agent-undo-token',
        label: summary,
        executionId,
        toolName: item.toolName,
        undoToken: item.undoToken,
        executedAt: nowIso,
      };
    }
  }

  return { executions, latestTierAAutoAction };
};

const buildBackendCancelledTurn = (
  userMessage: AIChatMessage,
  assistantMessage: AIChatMessage,
  sessionId: string,
) => {
  const existingText = assistantMessage.text?.trim() ?? '';
  const noticeText = '本次回复已被取消，你可以直接重试或继续提问。';
  const blocks: AIChatBlock[] = existingText
    ? [
        ...assistantMessage.blocks,
        { kind: 'warning', warnings: [noticeText] },
      ]
    : [
        { kind: 'text', text: noticeText },
        { kind: 'warning', warnings: ['回复生成已取消'] },
      ];

  return {
    userMessage: { ...userMessage, sessionId },
    assistantMessage: {
      ...assistantMessage,
      sessionId,
      text: existingText || noticeText,
      status: 'complete' as const,
      blocks,
    },
    proposals: [] as AIActionProposal[],
    executions: [] as AIActionExecution[],
    cancelled: true,
  };
};

export interface UseAIAssistantTurnOrchestrationOptions {
  settings: AppSettings | null;
  secretStatus: AISecretStatus | null;
  providerPresetId: AIProviderPreset;
  normalizedBaseUrl: string;
  lastValidation: AIConnectionValidationResult | null;
  streamingEnabled: boolean;
  activeEntryContext: AIAssistantEntryContext | null;
  effectiveActiveDate: string;
  effectiveWeekRange: { start: string; end: string };
  activeChatModel: string;
  chatRuntimeSettings: AIModelRuntimeSettings;
  chatToolState: AIAssistantDefaultToolState;
  chatTopicKey: string;
  activeChatSession: AIChatSession | null;
  setActiveChatSession: Dispatch<SetStateAction<AIChatSession | null>>;
  chatSession: AIChatSession;
  setChatSessions: Dispatch<SetStateAction<AIChatSession[]>>;
  setInput: Dispatch<SetStateAction<string>>;
  setParseResult: Dispatch<SetStateAction<AIAssistantParseResult | null>>;
  setCandidateUiMeta: Dispatch<SetStateAction<CandidateUiMeta>>;
  createCandidateUiMeta: (payload: AIAssistantParsePayload) => CandidateUiMeta;
  setWriteFeedback: Dispatch<SetStateAction<{ type: 'success' | 'error'; text: string } | null>>;
  activeQuickMode?: AIQuickTaskModeDefinition | null;
  setActiveQuickMode?: Dispatch<SetStateAction<AIQuickTaskModeDefinition | null>>;
  incognito?: boolean;
  defaultInspectorOpen?: boolean;
  surfaceMode?: 'workbench' | 'drawer';
  onMemoryChanged?: () => void;
}

export interface PendingUndoConflictState {
  executionId: string;
  execution: AIActionExecution;
  undoToken: string;
  toolName: string;
  summary?: string;
  message: string;
  busy: boolean;
}

export function useAIAssistantTurnOrchestration({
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
  activeQuickMode = null,
  setActiveQuickMode,
  incognito = false,
  defaultInspectorOpen,
  surfaceMode = 'workbench',
  onMemoryChanged,
}: UseAIAssistantTurnOrchestrationOptions) {
  const [pendingAgentRuns, setPendingAgentRuns] = useState<AgentPendingRunSummary[]>([]);
  const [agentConflictByRunId, setAgentConflictByRunId] = useState<Record<string, string>>({});
  const [pendingUndoConflict, setPendingUndoConflict] = useState<PendingUndoConflictState | null>(null);
  const [workbenchState, setWorkbenchState] = useState<AgentWorkbenchStateSnapshot | null>(null);
  const pendingWorkbenchDeltaSummaryRef = useRef<string | null>(null);
  const clarificationSubmittingRef = useRef(false);
  const chatBusyRef = useRef(false);
  const activeQuickModeRef = useRef<AIQuickTaskModeDefinition | null>(activeQuickMode);
  const incognitoRef = useRef(incognito);
  const incognitoAssistantMessageIdsRef = useRef<Set<string>>(new Set());
  const incognitoPendingRunIdsRef = useRef<Set<string>>(new Set());
  const onMemoryChangedRef = useRef(onMemoryChanged);
  useEffect(() => {
    activeQuickModeRef.current = activeQuickMode;
    incognitoRef.current = incognito;
    onMemoryChangedRef.current = onMemoryChanged;
  });
  // 会话级澄清状态留存：与 AIChatSession.clarifications 同步，跨会话切换/回答后不丢。
  const [chatClarifications, setChatClarifications] = useState<AIClarificationState[]>([]);
  const [autoActionHistory, setAutoActionHistory] = useState<AIAssistantAutoActionExecutionHistoryItem[]>([]);
  // 侧边栏#3：持久化执行记录（aiActionExecutions 集合），刷新后历史页签仍有数据。
  const [persistedChatExecutions, setPersistedChatExecutions] = useState<AIActionExecution[]>([]);
  const [latestUndoableAction, setLatestUndoableAction] = useState<AIAssistantUndoableAutoAction | null>(null);
  // 周复盘对话化：保留历史回顾信数据源（供既有信件卡片与日历回链查看）。
  const [reflectionLetters, setReflectionLetters] = useState<ReflectionLetter[]>([]);
  // 澄清状态的同步镜像：回答点击与回合落库在同一条异步链上分两次保存会话，
  // 闭包里的 useState 值会滞后；ref 保证 merge 恒读到最新集合。
  const chatClarificationsRef = useRef<AIClarificationState[]>([]);
  // 会话级候选池镜像（P4-S5）：回合落库时随会话保存恢复快照；state 由 controller 持有，
  // effect 同步到 ref 供异步落库链读取。
  const chatPendingCandidatesRef = useRef<AIChatPendingCandidateRef[]>([]);
  // 阶段 1（根治 H1）：落库失败的重试载荷；notice 条的重试保存入口消费。
  const chatPersistRetryQueueRef = useRef<Array<ChatPersistTurnBundle & { routeId?: AIRouteId }>>([]);
  const [chatPersistWarning, setChatPersistWarning] = useState(false);
  // 阶段 1（T6）+ AI-07：按 ID 追踪在途集合锁（ref 同步互斥 + Set state 驱动按钮禁用）。
  const inFlightProposalIdsRef = useRef<Set<string>>(new Set());
  const [inFlightProposalIds, setInFlightProposalIds] = useState<Set<string>>(() => new Set());
  const inFlightExecutionIdsRef = useRef<Set<string>>(new Set());
  const [inFlightExecutionIds, setInFlightExecutionIds] = useState<Set<string>>(() => new Set());
  const inFlightAgentRunIdsRef = useRef<Set<string>>(new Set());
  const [inFlightAgentRunIds, setInFlightAgentRunIds] = useState<Set<string>>(() => new Set());

  const acquireIdLock = useCallback((
    ref: { current: Set<string> },
    setState: Dispatch<SetStateAction<Set<string>>>,
    id: string,
  ): boolean => {
    if (ref.current.has(id)) {
      return false;
    }
    ref.current.add(id);
    setState(new Set(ref.current));
    return true;
  }, []);

  const releaseIdLock = useCallback((
    ref: { current: Set<string> },
    setState: Dispatch<SetStateAction<Set<string>>>,
    id: string,
  ) => {
    if (!ref.current.has(id)) {
      return;
    }
    ref.current.delete(id);
    setState(new Set(ref.current));
  }, []);

  const refreshReflectionLetters = useCallback(async () => {
    try {
      setReflectionLetters(await listActiveReflectionLetters());
    } catch {
      setReflectionLetters([]);
    }
  }, []);

  useEffect(() => {
    const handleDbUpdated = (event: Event) => {
      const detail = (event as CustomEvent<{ key?: string; value?: unknown } | undefined>).detail;
      if (detail?.key && detail.key !== 'reflectionLetters' && detail.key !== 'all') {
        return;
      }
      void refreshReflectionLetters();
    };
    window.addEventListener(DB_UPDATED_EVENT, handleDbUpdated as EventListener);
    return () => {
      window.removeEventListener(DB_UPDATED_EVENT, handleDbUpdated as EventListener);
    };
  }, [refreshReflectionLetters]);

  useEffect(() => {
    void refreshReflectionLetters();
  }, [refreshReflectionLetters]);

  const activeSessionIdForPending = activeChatSession?.id ?? chatSession.id;
  useEffect(() => {
    if (!isAgentRuntimeAvailable() || incognito) {
      if (incognito) {
        setPendingAgentRuns([]);
      }
      return;
    }
    let cancelled = false;
    void listPendingAgentRuns(activeSessionIdForPending)
      .then((runs) => {
        if (!cancelled) {
          setPendingAgentRuns(runs);
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [activeSessionIdForPending, incognito]);

  // 澄清状态表（questionId → pending/answered + 答案摘要）：驱动流内澄清卡静态化，
  // dock 是唯一回答入口；answerLabel = 已选选项 label 以「、」连接，否则取自由文本。
  const chatClarificationStatusByQuestionId = useMemo<ChatClarificationStatusByQuestionId>(
    () => buildChatClarificationStatusByQuestionId(chatClarifications),
    [chatClarifications],
  );
  // 输入框上方提问卡数据源：只挂 pending，answered 后由静态卡呈现答案。
  const chatPendingClarifications = useMemo(
    () => chatClarifications.filter((state) => state.status === 'pending'),
    [chatClarifications],
  );

  const persistChatSessionPatch = useCallback(async (
    patch: Partial<AIChatSession>,
    options?: { baseSession?: AIChatSession | null },
  ): Promise<AIChatSession> => {
    const nowIso = new Date().toISOString();
    const baseSession = options?.baseSession ?? activeChatSession ?? chatSession;
    const currentSessionId = (activeChatSession ?? chatSession).id;
    const nextSession: AIChatSession = {
      ...baseSession,
      topicKey: baseSession.topicKey ?? chatTopicKey,
      activeDate: baseSession.activeDate ?? effectiveActiveDate,
      runtimeSettings: patch.runtimeSettings ?? baseSession.runtimeSettings ?? chatRuntimeSettings,
      toolState: patch.toolState ?? baseSession.toolState ?? chatToolState,
      ...patch,
      updatedAt: nowIso,
      archivedAt: patch.archivedAt ?? baseSession.archivedAt ?? null,
    };

    if (nextSession.id === currentSessionId) {
      setActiveChatSession(nextSession);
    }
    if (incognitoRef.current) {
      return nextSession;
    }
    await aiChatRepository.saveSession(nextSession);
    if (surfaceMode === 'workbench') {
      writeLastWorkbenchAIChatSessionId(nextSession.id);
    }
    return nextSession;
  }, [
    activeChatSession,
    chatRuntimeSettings,
    chatSession,
    chatToolState,
    chatTopicKey,
    effectiveActiveDate,
    setActiveChatSession,
    surfaceMode,
  ]);

  const persistChatTurnResult = async (
    result: ChatPersistTurnBundle & { routeId?: AIRouteId },
  ) => {
    // 首条用户消息自动生成会话标题（仅覆盖默认标题，不覆盖用户语义的历史标题）。
    const baseSession = result.session ?? activeChatSession ?? chatSession;
    const autoTitle = shouldDeriveConversationTitle(baseSession)
      ? deriveConversationTitle(result.userMessage.text ?? '')
      : undefined;
    // H1（阶段 1）落库时序合同：executions 最先落盘 → proposals → messages →
    // session。sessionId 不依赖补丁结果（upsert 以 base 会话 id 为键），前置取定；
    // 任何后续段失败都不再丢「已发生写入的可撤销性」。全程分段容错：任一段失败
    // 不中断后续段，失败段汇总冒泡（控制器合同：上屏保留 + 可见警告 + 可重试）。
    const persistFailures: string[] = [];
    const describeError = (error: unknown): string =>
      error instanceof Error && error.message.trim() ? error.message : '未知原因';

    const userMessage = {
      ...result.userMessage,
      sessionId: baseSession.id,
    };
    const assistantMessage = {
      ...result.assistantMessage,
      sessionId: baseSession.id,
    };
    const proposals = replacePendingProposalMessageId(
      (result.proposals ?? []).map((proposal) => ({
        ...proposal,
        sessionId: baseSession.id,
      })),
      assistantMessage.id,
    );
    const executions = result.executions ?? [];

    for (const execution of executions) {
      try {
        await aiChatRepository.saveExecution(execution);
      } catch (error) {
        persistFailures.push(`执行记录「${execution.resultSummary}」保存失败：${describeError(error)}`);
      }
    }
    if (proposals.length > 0) {
      try {
        await aiChatRepository.saveProposals(proposals);
      } catch (error) {
        persistFailures.push(`动作提案保存失败：${describeError(error)}`);
      }
    }
    try {
      await aiChatRepository.appendMessage(userMessage);
      await aiChatRepository.appendMessage(assistantMessage);
    } catch (error) {
      persistFailures.push(`对话消息保存失败：${describeError(error)}`);
    }
    try {
      // P4-S5：候选池恢复快照随回合落库——含本轮新入池候选（controller 的 state
      // 在本函数返回后才更新，这里从回合结果同源重算，快照与内存态一致）。
      const turnCandidateRefs = result.assistantMessage.blocks.flatMap(
        (block) => (block.kind === 'candidate-set'
          ? buildPendingCandidateRefs(block.payload, new Date().toISOString())
          : []),
      );
      const pendingSnapshot = turnCandidateRefs.length > 0
        ? mergePendingCandidateRefs(chatPendingCandidatesRef.current, turnCandidateRefs)
        : chatPendingCandidatesRef.current;
      const persistedRuntimeSettings: AIModelRuntimeSettings =
        assistantMessage.status === 'failed' && chatRuntimeSettings.modelSource !== 'session-override'
          ? {
              ...chatRuntimeSettings,
              modelSource: 'global',
              providerPreset: providerPresetId,
            }
          : chatRuntimeSettings;
      await persistChatSessionPatch({
        ...(autoTitle ? { title: autoTitle } : {}),
        runtimeSettings: persistedRuntimeSettings,
        toolState: chatToolState,
        // 包3 G7：会话上次活跃日期随每回合更新——下一回合据此感知隔天。
        activeDate: effectiveActiveDate,
        lastPendingCandidates: pendingSnapshot,
        ...(result.routeId ? { lastRouteId: result.routeId } : {}),
        ...(result.clarifications && result.clarifications.length > 0
          ? { clarifications: result.clarifications }
          : {}),
      }, { baseSession });
    } catch (error) {
      persistFailures.push(`会话状态保存失败：${describeError(error)}`);
    }

    if (persistFailures.length > 0) {
      // 失败分型（控制器合同联动）：落库失败不回滚上屏——正式消息保留显示，
      // 附可见警告块与顶部重试入口；使用先进先出队列保留所有未保存回合，防止新回合顶掉旧回合。
      const retryEntry: ChatPersistTurnBundle & { routeId?: AIRouteId } = {
        userMessage,
        assistantMessage,
        proposals,
        executions,
        ...(result.session ? { session: result.session } : {}),
        ...(result.routeId ? { routeId: result.routeId } : {}),
        ...(result.clarifications && result.clarifications.length > 0
          ? { clarifications: result.clarifications }
          : {}),
      };
      const existingIdx = chatPersistRetryQueueRef.current.findIndex(
        (item) => item.assistantMessage.id === assistantMessage.id,
      );
      if (existingIdx >= 0) {
        chatPersistRetryQueueRef.current[existingIdx] = retryEntry;
      } else {
        chatPersistRetryQueueRef.current.push(retryEntry);
      }
      setChatPersistWarning(true);
      return {
        userMessage,
        assistantMessage: {
          ...assistantMessage,
          blocks: [
            ...assistantMessage.blocks.filter(
              (b) => !(b.kind === 'warning' && b.warnings.some((w) => w.includes('保存到本地记录时部分失败'))),
            ),
            {
              kind: 'warning' as const,
              warnings: ['本轮内容已生成，但保存到本地记录时部分失败（已自动完成操作的撤销记录已优先保存）。可点击顶部通知条的「重试保存」。'],
            },
          ],
        },
        proposals,
        executions,
        ...(result.routeId ? { routeId: result.routeId } : {}),
        persistFailures,
      };
    }

    chatPersistRetryQueueRef.current = chatPersistRetryQueueRef.current.filter(
      (item) => item.assistantMessage.id !== assistantMessage.id,
    );
    setChatPersistWarning(chatPersistRetryQueueRef.current.length > 0);
    return {
      userMessage,
      assistantMessage: {
        ...assistantMessage,
        blocks: assistantMessage.blocks.filter(
          (b) => !(b.kind === 'warning' && b.warnings.some((w) => w.includes('保存到本地记录时部分失败'))),
        ),
      },
      proposals,
      executions,
      ...(result.routeId ? { routeId: result.routeId } : {}),
    };
  };

  const retryChatPersist = async () => {
    const snapshotQueue = [...chatPersistRetryQueueRef.current];
    if (snapshotQueue.length === 0) {
      setChatPersistWarning(false);
      return;
    }
    for (const bundle of snapshotQueue) {
      const outcome = await persistChatTurnResult(bundle);
      const hasFailures = 'persistFailures' in outcome && outcome.persistFailures.length > 0;
      if (!hasFailures) {
        chatController.patchMessage(bundle.assistantMessage.id, (message) => ({
          ...message,
          blocks: outcome.assistantMessage.blocks,
        }));
      }
    }
  };

  // 澄清状态只在此处集中写入：同步刷新 ref 镜像，再触发渲染与持久化由调用方负责。
  const applyChatClarifications = useCallback((nextStates: AIClarificationState[]) => {
    chatClarificationsRef.current = nextStates;
    setChatClarifications(nextStates);
  }, []);

  // 回答澄清时叠加生命周期：命中会话澄清集合的 pending 状态标记 answered 并随会话留存，
  // 回答语义（选项 label/自由文本作为新消息重发）由 onAnswerClarification 保持不变。
  // 返回命中的 state（供回答闭环读取 kind/关联提案/原轮输入），未命中返回 null。
  const markChatClarificationAnswered = async (input: {
    questionId: string;
    optionId?: string;
    text?: string;
  }): Promise<AIClarificationState | null> => {
    const answeredAt = new Date().toISOString();
    let matched: AIClarificationState | null = null;
    const nextStates = chatClarificationsRef.current.map((state) => {
      if (state.question.id !== input.questionId || state.status !== 'pending') {
        return state;
      }
      matched = state;
      return {
        ...state,
        status: 'answered' as const,
        ...(input.optionId ? { selectedOptionIds: [input.optionId] } : {}),
        ...(input.text && input.text.trim() ? { freeformAnswer: input.text.trim() } : {}),
        answeredAt,
      };
    });

    if (!matched) {
      return null;
    }

    applyChatClarifications(nextStates);
    await persistChatSessionPatch({ clarifications: nextStates });
    return matched;
  };

  // 回合发送入口（第 4 批已接通 turnContext / lastRouteId 多轮意图上下文；Round 6 统一本周复盘至 Agent 运行时）。
  const handleSendChatMessage = async (
    text: string,
    stream?: AIChatTurnStreamHandle,
    sendOptions?: AIChatSendMessageOptions,
  ) => {
    // 会话切换后所有写入都必须落在当前活跃会话，不能用 scope fallback 会话。
    const activeChatId = chatController.activeSession?.id ?? chatSession.id;
    const isIncognitoTurn = incognitoRef.current;
    const quickModeSnapshot = sendOptions?.quickMode ?? undefined;
    if (isIncognitoTurn && stream?.assistantMessageId) {
      incognitoAssistantMessageIdsRef.current.add(stream.assistantMessageId);
    }
    if (!settings || !secretStatus) {
      const failedTurn = createFailedChatTurn(
        activeChatId,
        text,
        'AI 助手配置尚未加载完成，请稍候重试。',
        stream?.assistantMessageId,
      );
      const taggedFailedTurn = quickModeSnapshot
        ? { ...failedTurn, userMessage: { ...failedTurn.userMessage, quickMode: quickModeSnapshot } }
        : failedTurn;
      if (isIncognitoTurn) {
        return taggedFailedTurn;
      }
      // 配置未就绪的失败轮次同样复用预指定 id：失败消息原地替换流式占位，
      // 非流式轮次 stream 为空，行为与现状一致。
      return persistChatTurnResult(taggedFailedTurn);
    }

    const isWeeklyReflectionTurn =
      quickModeSnapshot?.id === 'weekly-reflection'
      || isWeeklyReflectionRequest(text);
    const useAgentRuntime = isAgentRuntimeAvailable();

    if (useAgentRuntime) {
      const chatHistory = isIncognitoTurn ? [] : buildChatHistoryEntries(chatController.messages);
      const pendingDeltaNote = isIncognitoTurn ? null : pendingWorkbenchDeltaSummaryRef.current;
      pendingWorkbenchDeltaSummaryRef.current = null;
      const agentInputText = pendingDeltaNote
        ? `${text}\n\n[右侧工作台最近手动调整]\n${pendingDeltaNote}`
        : text;
      const activePage = activeEntryContext?.currentPage ?? 'ai-assistant';
      const resolvedExplicitSkill =
        quickModeSnapshot?.skillName
        ?? (isWeeklyReflectionTurn ? 'reflection-and-insights' : undefined);
      const resolvedExplicitSkillMeta = resolvedExplicitSkill
        ? {
            ...(quickModeSnapshot ? { modeId: quickModeSnapshot.id, modeLabel: quickModeSnapshot.label } : {}),
            hasUserSupplement: quickModeSnapshot
              ? sendOptions?.hasUserSupplement !== false
              : true,
          }
        : undefined;

      let bridgeOut: Awaited<ReturnType<typeof runAgentTurnThroughBridge>>;
      try {
        bridgeOut = await runAgentTurnThroughBridge({
          input: {
            ...(stream ? { runId: stream.runId, assistantMessageId: stream.assistantMessageId } : {}),
            sessionId: activeChatId,
            assistantMessageId: stream?.assistantMessageId ?? '',
            providerPreset: providerPresetId,
            baseUrl: normalizedBaseUrl,
            model: activeChatModel,
            input: agentInputText,
            history: chatHistory,
            enableStreaming: streamingEnabled,
            webSearchEnabled: chatToolState.webSearch,
            reasoningEffort: chatRuntimeSettings.reasoningEffort,
            replyLength: chatRuntimeSettings.replyLength ?? 'detailed',
            activeViewContext: {
              route: activePage,
              ...(activeEntryContext?.activeDate ? { selectedDate: effectiveActiveDate } : {}),
            },
            ...(isIncognitoTurn ? { incognito: true } : {}),
            ...(isWeeklyReflectionTurn ? { complexMode: true } : {}),
            ...(resolvedExplicitSkill ? { explicitSkill: resolvedExplicitSkill } : {}),
            ...(resolvedExplicitSkillMeta ? { explicitSkillMeta: resolvedExplicitSkillMeta } : {}),
            nowIso: new Date().toISOString(),
          },
          streamHandle: stream,
          userText: text,
          ...(quickModeSnapshot ? { quickMode: quickModeSnapshot } : {}),
          onWorkbenchSnapshot: (nextSnapshot) => {
            setWorkbenchState(nextSnapshot);
          },
          onWorkbenchDelta: (delta) => {
            setWorkbenchState((current) =>
              applyAgentStreamWorkbenchEvent(current ?? createInitialWorkbenchState(), {
                runId: stream?.runId ?? '',
                kind: 'ui-state-delta',
                payload: JSON.stringify(delta),
                at: delta.updatedAt,
              }));
          },
        });
      } catch (error) {
        if (stream?.isCancelled?.()) {
          return;
        }
        const failedTurn = createFailedChatTurn(
          activeChatId,
          text,
          toUserFriendlyErrorMessage(error, '回复生成失败，请重试。'),
          stream?.assistantMessageId,
        );
        const taggedFailedTurn = quickModeSnapshot
          ? { ...failedTurn, userMessage: { ...failedTurn.userMessage, quickMode: quickModeSnapshot } }
          : failedTurn;
        return isIncognitoTurn ? taggedFailedTurn : persistChatTurnResult(taggedFailedTurn);
      }

      if (stream?.isCancelled?.()) {
        return;
      }

      if (bridgeOut.cancelled) {
        const cancelledTurn = buildBackendCancelledTurn(
          bridgeOut.userMessage,
          bridgeOut.assistantMessage,
          activeChatId,
        );
        if (isIncognitoTurn) {
          return cancelledTurn;
        }
        const persistedCancelled = await persistChatTurnResult(cancelledTurn);
        return {
          ...persistedCancelled,
          cancelled: true,
        };
      }

      setParseResult(null);
      setCandidateUiMeta(EMPTY_CANDIDATE_UI_META);
      setInput('');

      if (bridgeOut.pendingRun) {
        if (isIncognitoTurn) {
          incognitoPendingRunIdsRef.current.add(bridgeOut.pendingRun.runId);
        }
        setPendingAgentRuns((current) => [
          bridgeOut.pendingRun!,
          ...current.filter((item) => item.runId !== bridgeOut.pendingRun!.runId),
        ]);
        if (defaultInspectorOpen !== false) {
          chatController.openInspector({ tab: 'actions' });
        }
      }

      const nextClarifications = bridgeOut.clarification
        ? mergeChatClarificationStates(chatClarificationsRef.current, [bridgeOut.clarification])
        : chatClarificationsRef.current;
      if (bridgeOut.clarification && !isIncognitoTurn) {
        applyChatClarifications(nextClarifications);
      }

      const agentExecBundle = buildAgentUndoableExecutions(
        bridgeOut.result.toolTrace,
        new Date().toISOString(),
      );
      if (!isIncognitoTurn && agentExecBundle.executions.length > 0) {
        const seen = new Set(agentExecBundle.executions.map((item) => item.id));
        setPersistedChatExecutions((current) => [
          ...agentExecBundle.executions,
          ...current.filter((item) => !seen.has(item.id)),
        ]);
      }
      if (agentExecBundle.latestTierAAutoAction) {
        setLatestUndoableAction(agentExecBundle.latestTierAAutoAction);
      }

      if (isIncognitoTurn) {
        return {
          userMessage: {
            ...bridgeOut.userMessage,
            sessionId: activeChatId,
          },
          assistantMessage: {
            ...bridgeOut.assistantMessage,
            sessionId: activeChatId,
          },
          ...(agentExecBundle.executions.length > 0 ? { executions: agentExecBundle.executions } : {}),
        };
      }

      const persisted = await persistChatTurnResult({
        userMessage: bridgeOut.userMessage,
        assistantMessage: bridgeOut.assistantMessage,
        ...(agentExecBundle.executions.length > 0 ? { executions: agentExecBundle.executions } : {}),
        ...(nextClarifications.length > 0 ? { clarifications: nextClarifications } : {}),
      });

      if (bridgeOut.result.status !== 'error') {
        onMemoryChangedRef.current?.();
      }

      return persisted;
    }

    const snapshotPromise = getDB();
    // 自由对话兜底用：最近会话文本历史；排除乐观消息（当前输入会作为 input 单独发送）。
    // 流式占位不再需要前缀过滤：占位与正式消息共用同一 id 且 status 为 'streaming'，
    // 已被上方 status 过滤覆盖。乐观前缀过滤保留（乐观用户消息 status 就是 complete）。
    // 「清空上下文」（H2，2026-10-28 拍板语义）：被排除的历史不再进入模型上下文，
    // 但消息仍保留显示——过滤只发生在装配点，readMessages 不滤（界面仍渲染）。
    const chatHistory = isIncognitoTurn ? [] : buildChatHistoryEntries(chatController.messages);
    const sessionForTurn = activeChatSession ?? chatController.activeSession ?? chatSession;
    const hasOnlyExcludedMessages = chatController.messages.length > 0
      && chatController.messages.every((message) => message.contextExcluded === true);
    const previousRouteId = isIncognitoTurn
      ? undefined
      : (
          sessionForTurn.contextClearedAt && hasOnlyExcludedMessages
            ? undefined
            : (chatController.lastRouteId ?? undefined)
        );
    const turnContext = isIncognitoTurn
      ? deriveTurnContext({
        previousRouteId: undefined,
        contextClearedAt: null,
        recentCandidates: [],
        pendingClarificationCount: 0,
      })
      : deriveTurnContext({
        previousRouteId,
        contextClearedAt: sessionForTurn.contextClearedAt ?? null,
        recentCandidates: chatController.pendingCandidates,
        pendingClarificationCount: chatPendingClarifications.length,
      });

    let snapshot: Awaited<ReturnType<typeof getDB>>;
    let result: Awaited<ReturnType<typeof runAIChatTurn>>;
    try {
      snapshot = await snapshotPromise;
      if (stream?.isCancelled?.()) {
        return;
      }
      // 外搜确认闭环：会话内已回答过确认澄清时注入会话级授权，联网搜索提及
      // 本地记录不再重复询问（'allow-local-context' 才携带摘要外发）。
      const webSearchConsent = isIncognitoTurn
        ? undefined
        : readWebSearchConsent(chatClarificationsRef.current);
      result = await runAIChatTurn({
        sessionId: activeChatId,
        text,
        entry: activeEntryContext ?? DEFAULT_CHAT_ENTRY_CONTEXT,
        snapshot,
        provider: {
          providerPreset: providerPresetId,
          baseUrl: normalizedBaseUrl,
          model: activeChatModel,
          enableStreaming: streamingEnabled,
        },
        runtimeSettings: chatRuntimeSettings,
        toolState: chatToolState,
        activeDate: effectiveActiveDate,
        weekRange: effectiveWeekRange,
        ...(stream ? {
          runId: stream.runId,
          isCancelled: stream.isCancelled,
          ...(stream.onDelta ? { onDelta: stream.onDelta } : {}),
        } : {}),
        // 占位与正式 assistant 消息共用同一 id（收口原地替换不重挂载）：
        // 预指定 id 经编排器 createAssistantMessage 消费（complete 与失败结果均透传）。
        ...(stream?.assistantMessageId ? { assistantMessageId: stream.assistantMessageId } : {}),
        chatHistory,
        // P4-S3/S4：候选池注入——提示词渲染上一轮未确认候选 + 本地空字段确定性沿用（无痕态跳过）。
        ...(!isIncognitoTurn && chatController.pendingCandidates.length > 0
          ? { recentCandidates: chatController.pendingCandidates }
          : {}),
        // 包3 G7 跨天对话：会话上次活跃日期（每回合落库更新到会话实体），
        // 与当前锚点不同时提示词渲染「会话隔了几天」块（无痕态跳过）。
        ...(!isIncognitoTurn && (activeChatSession ?? chatSession).activeDate
          ? { sessionLastActiveDate: (activeChatSession ?? chatSession).activeDate }
          : {}),
        ...(webSearchConsent ? { webSearchConsent } : {}),
        turnContext,
        ...(isWeeklyReflectionTurn
          ? {
            reflectionOptions: {
              includeJournalExcerpts: false,
            },
          }
          : {}),
      });
    } catch (error) {
      if (stream?.isCancelled?.()) {
        return;
      }
      const failedTurn = createFailedChatTurn(
        activeChatId,
        text,
        toUserFriendlyErrorMessage(error, '回复生成失败，请重试。'),
        stream?.assistantMessageId,
      );
      const taggedFailedTurn = quickModeSnapshot
        ? { ...failedTurn, userMessage: { ...failedTurn.userMessage, quickMode: quickModeSnapshot } }
        : failedTurn;
      return isIncognitoTurn ? taggedFailedTurn : persistChatTurnResult(taggedFailedTurn);
    }

    // 若本回合已在停止操作后晚到返回，彻底忽略后续写信、提案与入库动作；
    // 若非前端手动取消而是后端返回 cancelled: true，则保留用户气泡并展示清晰取消提示。
    if (stream?.isCancelled?.()) {
      return;
    }
    const resolvedUserMessage = quickModeSnapshot
      ? { ...result.userMessage, quickMode: quickModeSnapshot }
      : result.userMessage;
    if (result.cancelled) {
      const cancelledTurn = buildBackendCancelledTurn(
        resolvedUserMessage,
        result.assistantMessage,
        activeChatId,
      );
      if (isIncognitoTurn) {
        return cancelledTurn;
      }
      const persistedCancelled = await persistChatTurnResult(cancelledTurn);
      return {
        ...persistedCancelled,
        cancelled: true,
      };
    }

    // 隐私模式不落库任何反思信；正式模式先保存并回填真实 letterId（避免同周重新生成产生幽灵卡片）。
    let resolvedAssistantMessage = result.assistantMessage;
    let resolvedProposals = result.proposals ?? [];
    if (result.reflectionLetter && !isIncognitoTurn) {
      try {
        const saved = await saveReflectionLetter(result.reflectionLetter);
        await refreshReflectionLetters();
        const persistedLetterId = saved.letter.id;
        const requestedLetterId = result.reflectionLetter.id;
        if (persistedLetterId && requestedLetterId && persistedLetterId !== requestedLetterId) {
          resolvedAssistantMessage = {
            ...resolvedAssistantMessage,
            blocks: resolvedAssistantMessage.blocks.map((block) => (
              block.kind === 'reflection-letter' && block.letterId === requestedLetterId
                ? { ...block, letterId: persistedLetterId }
                : block
            )),
          };
          resolvedProposals = resolvedProposals.map((proposal) => {
            if (
              proposal.arguments
              && typeof proposal.arguments === 'object'
              && (proposal.arguments as Record<string, unknown>).letterId === requestedLetterId
            ) {
              return {
                ...proposal,
                arguments: {
                  ...(proposal.arguments as Record<string, unknown>),
                  letterId: persistedLetterId,
                },
              };
            }
            return proposal;
          });
        }
      } catch (error) {
        setWriteFeedback({
          type: 'error',
          text: `复盘信保存失败：${toUserFriendlyErrorMessage(error, '请稍后重试')}`,
        });
        resolvedAssistantMessage = {
          ...resolvedAssistantMessage,
          blocks: resolvedAssistantMessage.blocks.filter((block) => block.kind !== 'reflection-letter'),
        };
        resolvedProposals = resolvedProposals.filter(
          (proposal) => proposal.toolName !== 'reflectionLetter.act',
        );
      }
      if (stream?.isCancelled?.()) {
        return;
      }
    }

    const candidateBlock = resolvedAssistantMessage.blocks.find(
      (block) => block.kind === 'candidate-set',
    );

    if (candidateBlock?.kind === 'candidate-set') {
      setParseResult(normalizeParseResult({
        ok: true,
        providerPreset: providerPresetId,
        providerKind: lastValidation?.providerKind ?? 'openai-compatible',
        normalizedBaseUrl,
        normalizedModel: activeChatModel,
        surface: lastValidation?.surface ?? 'responses',
        readiness: lastValidation?.readiness ?? 'green',
        parsedAt: new Date().toISOString(),
        latencyMs: 0,
        message: 'chat-candidate-set',
        warnings: [],
        parsed: candidateBlock.payload,
        error: null,
      }, settings));
      setCandidateUiMeta(createCandidateUiMeta(candidateBlock.payload));
    } else {
      // 右栏候选以最新一轮为唯一数据源：本轮无候选时强制清空，
      // 避免上一轮编辑值残留后被批量确认重复写库。
      setParseResult(null);
      setCandidateUiMeta(EMPTY_CANDIDATE_UI_META);
    }

    setInput('');

    // 本轮澄清状态并入会话集合（去重、保留已 answered），随回合一起落库留存。
    const nextClarifications = mergeChatClarificationStates(
      chatClarificationsRef.current,
      result.clarifications,
    );
    applyChatClarifications(nextClarifications);

    if (isIncognitoTurn) {
      const assistantMessage = {
        ...resolvedAssistantMessage,
        sessionId: activeChatId,
      };
      return {
        userMessage: {
          ...resolvedUserMessage,
          sessionId: activeChatId,
        },
        assistantMessage,
        proposals: replacePendingProposalMessageId(
          resolvedProposals.map((proposal) => ({
            ...proposal,
            sessionId: activeChatId,
          })),
          assistantMessage.id,
        ),
        executions: result.executions ?? [],
        ...(result.routeId ? { routeId: result.routeId } : {}),
      };
    }

    return persistChatTurnResult({
      ...result,
      userMessage: resolvedUserMessage,
      ...(nextClarifications.length > 0 ? { clarifications: nextClarifications } : {}),
    });
  };

  // 阶段 1（T6）：提案确认执行体——状态守卫 → 幂等查重（先于一切校验）→ 执行落库。
  // 在途互斥由 onConfirmProposal 的 inFlight 守卫承担（并发双击防线）。
  const confirmChatProposal = async (proposalId: string) => {
    const proposal = chatController.proposals.find((item) => item.id === proposalId);
    if (
      !proposal
      || proposal.status === 'executed'
      || proposal.status === 'rejected'
      || proposal.executionMode === 'blocked'
      || proposal.riskLevel === 'blocked'
    ) {
      return;
    }

    // 幂等键：同一提案已存在执行记录时直接返回——重复确认（执行后状态更新失败 /
    // 刷新复活）不得二次写库。内存态先查（常态路径零开销），未命中再查库
    // （覆盖刷新/切会话后内存丢失的窗口）。
    const existingExecution = chatController.executions.find(
      (execution) => execution.proposalId === proposalId,
    ) ?? (await aiChatRepository.readAllExecutions()).find(
      (execution) => execution.proposalId === proposalId,
    );
    if (existingExecution) {
      chatController.patchProposal(proposalId, (item) => ({
        ...item,
        status: 'executed' as const,
      }));
      chatController.upsertExecution(existingExecution);
      setWriteFeedback({
        type: 'success',
        text: '该操作此前已执行，未重复写入。',
      });
      return;
    }

    try {
      const result = await executeAIActionProposal({
        proposal,
        activeDate: effectiveActiveDate,
        weekRange: effectiveWeekRange,
        executor: 'user-confirmed',
        nowIso: new Date().toISOString(),
      });
      if (!incognitoRef.current) {
        await aiChatRepository.saveProposals([result.proposal]);
        await aiChatRepository.saveExecution(result.execution);
      }
      if (isReflectionProposalId(proposalId)) {
        const letterId = parseReflectionLetterId(proposalId);
        if (letterId) {
          await applyReflectionProposalConfirmed({ letterId, execution: result.execution });
          await refreshReflectionLetters();
        }
      }
      chatController.patchProposal(proposalId, () => result.proposal);
      chatController.upsertExecution(result.execution);
      setWriteFeedback({
        type: 'success',
        text: result.execution.resultSummary,
      });
    } catch (error) {
      const failureText = toUserFriendlyErrorMessage(error, '操作执行失败');
      if (!incognitoRef.current) {
        await aiChatRepository.updateProposalStatus(proposalId, {
          status: 'failed',
          failureMessage: failureText,
        });
      }
      chatController.patchProposal(proposalId, (item) => ({
        ...item,
        status: 'failed',
        failureMessage: failureText,
      }));
      setWriteFeedback({ type: 'error', text: failureText });
    }
  };

  const chatController = useAIChatController({
    initialSession: chatSession,
    runtimeSettings: chatRuntimeSettings,
    toolState: chatToolState,
    streamingEnabled,
    defaultInspectorOpen,
    onSendMessage: handleSendChatMessage,
    onCancelTurn: async (settled) => {
      if (
        incognitoRef.current
        || incognitoAssistantMessageIdsRef.current.has(settled.assistantMessage.id)
      ) {
        return;
      }
      await persistChatTurnResult({
        userMessage: settled.userMessage,
        assistantMessage: settled.assistantMessage,
        session: settled.session,
      });
      try {
        const sessions = await aiChatRepository.readActiveSessions();
        setChatSessions(sessions);
      } catch {
        // 刷新列表失败不阻断已停止态保留。
      }
    },
    onClearMessages: async () => {
      if (!incognitoRef.current) {
        await aiChatRepository.clearSessionMessages(
          chatController.activeSession?.id ?? chatSession.id,
          new Date().toISOString(),
        );
      }
      setParseResult(null);
      setCandidateUiMeta(EMPTY_CANDIDATE_UI_META);
    },
    onClearContext: async () => {
      const clearedAt = new Date().toISOString();
      const targetSessionId = chatController.activeSession?.id ?? chatSession.id;
      if (!incognitoRef.current) {
        await aiChatRepository.markContextCleared(
          targetSessionId,
          clearedAt,
        );
        const currentSession = activeChatSession ?? chatController.activeSession;
        if (currentSession?.id === targetSessionId && currentSession.lastRouteId) {
          await persistChatSessionPatch({
            contextClearedAt: clearedAt,
            lastRouteId: null,
          }, { baseSession: currentSession });
        }
      }
      setActiveChatSession((current) => (
        current
          ? {
              ...current,
              contextClearedAt: clearedAt,
              lastRouteId: null,
              updatedAt: clearedAt,
            }
          : current
      ));
      setWriteFeedback(null);
    },
    onConfirmProposal: async (proposalId) => {
      // 在途互斥（并发双击防线）：同一提案确认在途时后续点击直接返回。
      if (!acquireIdLock(inFlightProposalIdsRef, setInFlightProposalIds, proposalId)) {
        return;
      }
      try {
        await confirmChatProposal(proposalId);
      } finally {
        releaseIdLock(inFlightProposalIdsRef, setInFlightProposalIds, proposalId);
      }
    },
    onRejectProposal: async (proposalId) => {
      const proposal = chatController.proposals.find((item) => item.id === proposalId);
      if (!proposal || proposal.status === 'executed' || proposal.status === 'rejected') {
        return;
      }
      if (!acquireIdLock(inFlightProposalIdsRef, setInFlightProposalIds, proposalId)) {
        return;
      }

      try {
        if (!incognitoRef.current) {
          await aiChatRepository.updateProposalStatus(proposalId, { status: 'rejected' });
        }
        if (isReflectionProposalId(proposalId)) {
          const letterId = parseReflectionLetterId(proposalId);
          if (letterId) {
            await applyReflectionProposalRejected(letterId);
            await refreshReflectionLetters();
          }
        }
        chatController.patchProposal(proposalId, (item) => ({
          ...item,
          status: 'rejected',
        }));
      } catch (error) {
        setWriteFeedback({
          type: 'error',
          text: toUserFriendlyErrorMessage(error, '取消操作失败'),
        });
      } finally {
        releaseIdLock(inFlightProposalIdsRef, setInFlightProposalIds, proposalId);
      }
    },
    onUndoExecution: async (executionId) => {
      const execution =
        chatController.executions.find((item) => item.id === executionId)
        ?? persistedChatExecutions.find((item) => item.id === executionId);
      if (!execution || execution.undoneAt) {
        return;
      }
      if (!acquireIdLock(inFlightExecutionIdsRef, setInFlightExecutionIds, executionId)) {
        return;
      }

      try {
        const agentUndoPayload = execution.undoPayload as
          | { kind?: string; undoToken?: string; toolName?: string }
          | undefined;
        if (agentUndoPayload?.kind === 'agent.undoToken' && agentUndoPayload.undoToken) {
          const undoToolName = agentUndoPayload.toolName || execution.commandName;
          const undoRes = await undoAgentActionViaBridge({
            undoToken: agentUndoPayload.undoToken,
            toolName: undoToolName,
            summary: execution.resultSummary,
          });
          if (!undoRes.ok && undoRes.conflict) {
            setPendingUndoConflict({
              executionId,
              execution,
              undoToken: agentUndoPayload.undoToken,
              toolName: undoToolName,
              summary: execution.resultSummary,
              message:
                undoRes.conflictMessage
                || undoRes.message
                || '这条记录在助手修改后你又手动编辑过，继续撤销会覆盖你的最新修改。',
              busy: false,
            });
            return;
          }
          if (!undoRes.ok) {
            throw new Error(toUserFriendlyErrorMessage(undoRes.message, '撤销操作失败'));
          }
          const undone: AIActionExecution = {
            ...execution,
            undoAvailable: false,
            undoneAt: new Date().toISOString(),
          };
          if (!incognitoRef.current) {
            await aiChatRepository.saveExecution(undone);
            setPersistedChatExecutions((current) =>
              current.some((item) => item.id === executionId)
                ? current.map((item) => (item.id === executionId ? undone : item))
                : [undone, ...current]);
          }
          chatController.upsertExecution(undone);
          setLatestUndoableAction((current) =>
            current
            && (current.id === executionId
              || (current.kind === 'agent-undo-token' && current.executionId === executionId))
              ? null
              : current);
          setWriteFeedback({ type: 'success', text: undoRes.message || '已撤销该动作' });
          return;
        }

        const undone = await undoAIActionExecution(execution);
        if (!incognitoRef.current) {
          await aiChatRepository.saveExecution(undone);
          await aiChatRepository.updateProposalStatus(execution.proposalId, {
            status: 'undone',
          });
          setPersistedChatExecutions((current) =>
            current.some((item) => item.id === executionId)
              ? current.map((item) => (item.id === executionId ? undone : item))
              : current);
        }
        if (isReflectionProposalId(execution.proposalId)) {
          const letterId = parseReflectionLetterId(execution.proposalId);
          if (letterId) {
            await applyReflectionProposalUndone(letterId);
            await refreshReflectionLetters();
          }
        }
        chatController.patchProposal(execution.proposalId, (item) => ({
          ...item,
          status: 'undone',
        }));
        chatController.upsertExecution(undone);
        setWriteFeedback({ type: 'success', text: '已撤销该动作' });
      } catch (error) {
        const failureText = toUserFriendlyErrorMessage(error, '撤销失败');
        setWriteFeedback({ type: 'error', text: failureText });
      } finally {
        releaseIdLock(inFlightExecutionIdsRef, setInFlightExecutionIds, executionId);
      }
    },
    onAnswerClarification: async (input) => {
      if (clarificationSubmittingRef.current || chatBusyRef.current) {
        return;
      }
      clarificationSubmittingRef.current = true;
      try {
        // 状态生命周期：命中会话澄清集合的 pending 状态标记 answered 并随会话留存。
        const answeredState = await markChatClarificationAnswered(input);
        if (!answeredState) {
          return;
        }

        // 外搜确认闭环（选项回答）：授权已随 answered 留存，自动重发原查询——
        // 重发的轮次由 readWebSearchConsent 注入会话级授权，编排器直接执行搜索。
        if (
          answeredState.id === WEB_SEARCH_CONSENT_CLARIFICATION_ID
          && input.optionId
          && answeredState.originTurnText?.trim()
        ) {
          await sendChatMessageSafely(answeredState.originTurnText.trim());
          return;
        }

        // risk-confirm 闭环：「取消操作」直接拒绝关联提案（不发消息）；「解释风险」
        // 带上提案标题与摘要发送，让模型有据可解释（该分支提案无流内动作卡）。
        if (answeredState.kind === 'risk-confirm' && input.optionId) {
          if (input.optionId === 'reject') {
            for (const proposalId of answeredState.relatedProposalIds) {
              await chatController.rejectProposal(proposalId);
            }
            setWriteFeedback({ type: 'success', text: '已取消该操作' });
            return;
          }
          if (input.optionId === 'explain') {
            const relatedProposals = chatController.proposals.filter((proposal) =>
              answeredState.relatedProposalIds.includes(proposal.id));
            const explainText = relatedProposals.length > 0
              ? `请解释这个操作的风险：${relatedProposals
                .map((proposal) => `「${proposal.title}」（${proposal.summary}）`)
                .join('；')}`
              : '请解释刚才那个操作的风险。';
            await sendChatMessageSafely(explainText);
            return;
          }
        }

        // 对话式澄清：选项/补充作为新的对话消息发送，走既有 runAIChatTurn 重新解析。
        if (input.text && input.text.trim()) {
          dispatchUserChatMessage(input.text.trim());
          return;
        }
        if (input.optionId) {
          // 选项 label 优先取自澄清 state 自身的 options（消息可能已被清空，
          // 且跨消息同 optionId 时翻消息流可能找错）。
          const optionLabel = answeredState.question.options
            .find((option) => option.id === input.optionId)?.label;
          if (optionLabel?.trim()) {
            dispatchUserChatMessage(optionLabel);
          }
        }
      } finally {
        clarificationSubmittingRef.current = false;
      }
    },
  });

  useEffect(() => {
    chatBusyRef.current = chatController.chatBusy;
  }, [chatController.chatBusy]);

  // P4-S5：候选池 state → ref 镜像（回合落库链读取）。
  useEffect(() => {
    chatPendingCandidatesRef.current = chatController.pendingCandidates;
  }, [chatController.pendingCandidates]);

  // P4-S5：确认成功后从池中移除同实体候选（任务建/任务改共用）。
  const removePoolCandidatesByEntity = useCallback((
    kind: 'tasks' | 'taskUpdates',
    entityTitle: string,
  ) => {
    const name = entityTitle.trim().replace(/\s+/g, ' ').toLowerCase();
    if (!name) {
      return;
    }
    chatController.removePendingCandidates((ref) => {
      if (ref.kind !== kind) {
        return false;
      }
      const payload = ref.payload as Record<string, unknown> | null;
      const target = kind === 'tasks'
        ? payload?.title
        : (payload?.targetHint ?? payload?.targetTitle ?? payload?.taskTitle ?? payload?.title);
      return typeof target === 'string'
        && target.trim().replace(/\s+/g, ' ').toLowerCase() === name;
    });
  }, [chatController.removePendingCandidates]);

    const sendChatMessageSafely = useCallback(async (
      text: string,
      sendOptions?: AIChatSendMessageOptions,
    ) => {
      try {
        await chatController.sendMessage(text, sendOptions);
      } catch (error) {
        setWriteFeedback({
          type: 'error',
          text: toUserFriendlyErrorMessage(error, '消息发送失败，请重试'),
        });
      }
    }, [chatController.sendMessage, setWriteFeedback]);

    const dispatchUserChatMessage = useCallback((
      text: string,
      sendOptions?: AIChatSendMessageOptions,
    ) => {
      const trimmed = text.trim();
      if (!trimmed) {
        return;
      }
      void sendChatMessageSafely(text, sendOptions);
    }, [sendChatMessageSafely]);

    /** 失败重试：把上一条用户消息及对应快捷模式原样重发（流式#1 回调稳定化）。 */
    const handleRetryChatMessage = useCallback((
      text: string,
      quickMode?: AIChatMessageQuickMode,
    ) => {
      const modeDef = quickMode ? getQuickTaskModeById(quickMode.id) : null;
      const hasUserSupplement = modeDef ? text.trim() !== modeDef.defaultPrompt : true;
      dispatchUserChatMessage(
        text,
        quickMode ? { quickMode, hasUserSupplement } : undefined,
      );
    }, [dispatchUserChatMessage]);

    /** 发送即清空旧解析输入镜像与当前单轮模式标签，与 composer 乐观清空保持一致。 */
    const handleSendComposerMessage = useCallback((
      rawText: string,
      options?: { ignoreActiveQuickMode?: boolean },
    ) => {
      const ignoreMode = options?.ignoreActiveQuickMode === true;
      const currentMode = ignoreMode ? null : activeQuickModeRef.current;
      const trimmed = rawText.trim();
      const hasUserSupplement = trimmed.length > 0;
      if (!hasUserSupplement && !currentMode?.allowEmptySend) {
        return;
      }
      const effectiveText = hasUserSupplement
        ? trimmed
        : (currentMode?.defaultPrompt ?? '');
      if (!effectiveText) {
        return;
      }
      setInput('');
      if (!ignoreMode) {
        setActiveQuickMode?.(null);
      }
      dispatchUserChatMessage(
        effectiveText,
        currentMode
          ? {
              quickMode: toChatMessageQuickMode(currentMode),
              hasUserSupplement,
            }
          : undefined,
      );
    }, [dispatchUserChatMessage, setActiveQuickMode, setInput]);

  /** 右栏页签切换：清空旧定位字段，避免残留上一轮提案 / 依据 / 候选快照。 */
  const handleInspectorTabSelect = useCallback((tab: AIInspectorSelection['tab']) => {
    chatController.selectTab(tab);
  }, [chatController.selectTab]);

  const handleApproveAgentRun = useCallback(async (approveInput: AgentPendingApprovalApproveInput) => {
    if (!acquireIdLock(inFlightAgentRunIdsRef, setInFlightAgentRunIds, approveInput.runId)) {
      return;
    }

    try {
      const targetPending = pendingAgentRuns.find((item) => item.runId === approveInput.runId);
      const isIncognitoRun =
        incognitoRef.current || incognitoPendingRunIdsRef.current.has(approveInput.runId);
      const res = await resumeAgentRun({
        runId: approveInput.runId,
        providerPreset: providerPresetId,
        baseUrl: normalizedBaseUrl,
        model: activeChatModel,
        enableStreaming: streamingEnabled,
        reasoningEffort: chatRuntimeSettings.reasoningEffort,
        approvedToolCallIds: approveInput.approvedToolCallIds,
        modifiedArgsByToolCallId: approveInput.modifiedArgsByToolCallId,
      });

      if (!res.ok && res.error?.code === 'version_conflict') {
        const conflictText = toUserFriendlyErrorMessage(
          res.error.message,
          formatVersionConflictMessage(),
        );
        setAgentConflictByRunId((current) => ({
          ...current,
          [approveInput.runId]: conflictText,
        }));
        setWriteFeedback({ type: 'error', text: conflictText });
        return;
      }

      setAgentConflictByRunId((current) => {
        if (!(approveInput.runId in current)) {
          return current;
        }
        const next = { ...current };
        delete next[approveInput.runId];
        return next;
      });

      if (res.status === 'awaiting_approval' && Array.isArray(res.pendingActions) && res.pendingActions.length > 0) {
        const nowIso = new Date().toISOString();
        const refreshedPending: AgentPendingRunSummary = {
          runId: approveInput.runId,
          sessionId: res.sessionId || targetPending?.sessionId || chatSession.id,
          assistantMessageId: res.assistantMessageId || targetPending?.assistantMessageId || '',
          status: 'awaiting_approval',
          pendingActions: res.pendingActions,
          expiresAt: targetPending?.expiresAt ?? nowIso,
          createdAt: targetPending?.createdAt ?? nowIso,
          updatedAt: nowIso,
        };
        setPendingAgentRuns((current) => [
          refreshedPending,
          ...current.filter((item) => item.runId !== approveInput.runId),
        ]);
      } else {
        setPendingAgentRuns((current) => current.filter((item) => item.runId !== approveInput.runId));
      }

      const targetAssistantMsgId = targetPending?.assistantMessageId || res.assistantMessageId || '';
      if (targetAssistantMsgId) {
        const mapped = mapAgentRunResultToChatTurn({
          sessionId: res.sessionId || targetPending?.sessionId || chatSession.id,
          userMessageId: 'resumed-user',
          assistantMessageId: targetAssistantMsgId,
          userText: '',
          result: res,
        });
        if (chatController.messages.some((msg) => msg.id === targetAssistantMsgId)) {
          chatController.patchMessage(targetAssistantMsgId, () => mapped.assistantMessage);
          if (!isIncognitoRun) {
            await aiChatRepository.patchMessage(targetAssistantMsgId, {
              text: mapped.assistantMessage.text,
              blocks: mapped.assistantMessage.blocks,
              status: mapped.assistantMessage.status,
              ...(mapped.assistantMessage.errorMessage
                ? { errorMessage: mapped.assistantMessage.errorMessage }
                : {}),
            }).catch(() => undefined);
          }
        }
      }

      const hasCommittedUndoables =
        (res.ok && res.status === 'completed')
        || res.committedMutations === true
        || res.toolTrace.some((item) => item.status === 'succeeded' && Boolean(item.undoToken?.trim()));
      if (hasCommittedUndoables) {
        const agentExecBundle = buildAgentUndoableExecutions(
          res.toolTrace,
          new Date().toISOString(),
        );
        if (agentExecBundle.executions.length > 0) {
          if (!isIncognitoRun) {
            for (const exec of agentExecBundle.executions) {
              await aiChatRepository.saveExecution(exec).catch(() => undefined);
            }
            const seen = new Set(agentExecBundle.executions.map((item) => item.id));
            setPersistedChatExecutions((current) => [
              ...agentExecBundle.executions,
              ...current.filter((item) => !seen.has(item.id)),
            ]);
          }
          for (const exec of agentExecBundle.executions) {
            chatController.upsertExecution(exec);
          }
          if (agentExecBundle.latestTierAAutoAction) {
            setLatestUndoableAction(agentExecBundle.latestTierAAutoAction);
          }
        }
        if (res.ok && res.status === 'completed') {
          setWriteFeedback({ type: 'success', text: '已确认并执行选定操作' });
        } else if (!res.ok) {
          setWriteFeedback({
            type: 'error',
            text: toUserFriendlyErrorMessage(res.error?.message, '操作已生效，但生成回复摘要时遇到异常'),
          });
        }
        if (!isIncognitoRun) {
          onMemoryChangedRef.current?.();
        }
      } else if (!res.ok) {
        setWriteFeedback({
          type: 'error',
          text: toUserFriendlyErrorMessage(res.error?.message, '操作执行失败'),
        });
      }
    } catch (error) {
      setWriteFeedback({
        type: 'error',
        text: toUserFriendlyErrorMessage(error, '操作执行失败'),
      });
    } finally {
      releaseIdLock(inFlightAgentRunIdsRef, setInFlightAgentRunIds, approveInput.runId);
    }
  }, [
    acquireIdLock,
    activeChatModel,
    chatController,
    chatRuntimeSettings.reasoningEffort,
    chatSession.id,
    normalizedBaseUrl,
    pendingAgentRuns,
    providerPresetId,
    releaseIdLock,
    setWriteFeedback,
    streamingEnabled,
  ]);

  const handleRejectAgentRun = useCallback(async (runId: string) => {
    if (!acquireIdLock(inFlightAgentRunIdsRef, setInFlightAgentRunIds, runId)) {
      return;
    }

    try {
      const res = await rejectAgentRun({ runId });
      setPendingAgentRuns((current) => current.filter((item) => item.runId !== runId));
      setAgentConflictByRunId((current) => {
        if (!(runId in current)) {
          return current;
        }
        const next = { ...current };
        delete next[runId];
        return next;
      });
      if (res.ok) {
        setWriteFeedback({ type: 'success', text: '已拒绝并取消该待确认操作' });
      } else {
        setWriteFeedback({
          type: 'error',
          text: toUserFriendlyErrorMessage(res.message, '取消待确认操作失败'),
        });
      }
    } catch (error) {
      setWriteFeedback({
        type: 'error',
        text: toUserFriendlyErrorMessage(error, '取消待确认操作失败'),
      });
    } finally {
      releaseIdLock(inFlightAgentRunIdsRef, setInFlightAgentRunIds, runId);
    }
  }, [acquireIdLock, releaseIdLock, setWriteFeedback]);

  const handleRefreshAgentConflict = useCallback(async (runId: string) => {
    if (!acquireIdLock(inFlightAgentRunIdsRef, setInFlightAgentRunIds, runId)) {
      return;
    }

    try {
      const refreshed = await listPendingAgentRuns(chatController.activeSession?.id ?? chatSession.id)
        .catch(() => pendingAgentRuns);
      setPendingAgentRuns(refreshed);
      setAgentConflictByRunId((current) => {
        if (!(runId in current)) {
          return current;
        }
        const next = { ...current };
        delete next[runId];
        return next;
      });
      setWriteFeedback({ type: 'success', text: '已重新加载最新状态，可再次确认' });
    } catch (error) {
      setWriteFeedback({
        type: 'error',
        text: toUserFriendlyErrorMessage(error, '刷新最新状态失败'),
      });
    } finally {
      releaseIdLock(inFlightAgentRunIdsRef, setInFlightAgentRunIds, runId);
    }
  }, [acquireIdLock, chatController.activeSession?.id, chatSession.id, pendingAgentRuns, releaseIdLock, setWriteFeedback]);

  const cancelForceUndo = useCallback(() => {
    setPendingUndoConflict((current) => (current?.busy ? current : null));
  }, []);

  const confirmForceUndo = useCallback(async () => {
    const target = pendingUndoConflict;
    if (!target || target.busy) {
      return;
    }
    if (!acquireIdLock(inFlightExecutionIdsRef, setInFlightExecutionIds, target.executionId)) {
      return;
    }
    setPendingUndoConflict((current) => (current ? { ...current, busy: true } : null));
    try {
      const undoRes = await undoAgentActionViaBridge({
        undoToken: target.undoToken,
        toolName: target.toolName,
        summary: target.summary,
        force: true,
      });
      if (!undoRes.ok) {
        throw new Error(toUserFriendlyErrorMessage(undoRes.message, '撤销操作失败'));
      }
      const undone: AIActionExecution = {
        ...target.execution,
        undoAvailable: false,
        undoneAt: new Date().toISOString(),
      };
      if (!incognitoRef.current) {
        await aiChatRepository.saveExecution(undone);
        setPersistedChatExecutions((current) =>
          current.some((item) => item.id === target.executionId)
            ? current.map((item) => (item.id === target.executionId ? undone : item))
            : [undone, ...current]);
      }
      chatController.upsertExecution(undone);
      setLatestUndoableAction((current) =>
        current
        && (current.id === target.executionId
          || (current.kind === 'agent-undo-token' && current.executionId === target.executionId))
          ? null
          : current);
      setPendingUndoConflict(null);
      setWriteFeedback({ type: 'success', text: undoRes.message || '已强制撤销并还原该动作' });
      if (!incognitoRef.current) {
        onMemoryChangedRef.current?.();
      }
    } catch (error) {
      setPendingUndoConflict((current) => (current ? { ...current, busy: false } : null));
      setWriteFeedback({
        type: 'error',
        text: toUserFriendlyErrorMessage(error, '撤销失败'),
      });
    } finally {
      releaseIdLock(inFlightExecutionIdsRef, setInFlightExecutionIds, target.executionId);
    }
  }, [acquireIdLock, chatController, pendingUndoConflict, releaseIdLock, setWriteFeedback]);

  const resetSessionTurnTransientState = useCallback(() => {
    chatClarificationsRef.current = [];
    setChatClarifications([]);
    setWorkbenchState(null);
    pendingWorkbenchDeltaSummaryRef.current = null;
    setActiveQuickMode?.(null);
    setLatestUndoableAction(null);
    setPendingUndoConflict(null);
    setAgentConflictByRunId({});
    setPendingAgentRuns([]);
  }, [setActiveQuickMode]);

  const handleWorkbenchEdit = useCallback(
    (delta: AgentWorkbenchStateDelta, nextState: AgentWorkbenchStateSnapshot) => {
      setWorkbenchState(nextState);
      if (delta.summary?.trim()) {
        pendingWorkbenchDeltaSummaryRef.current = delta.summary.trim();
      }
    },
    [],
  );

  return {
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
    persistChatTurnResult,
    retryChatPersist,
    chatPersistWarning,
    applyChatClarifications,
    chatClarificationStatusByQuestionId,
    chatPendingClarifications,
    removePoolCandidatesByEntity,
    reflectionLetters,
    refreshReflectionLetters,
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
  };
}
