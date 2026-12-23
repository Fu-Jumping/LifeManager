import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useReducer,
  useRef,
} from 'react';
import {
  createStreamDeltaPump,
  invokeCancelRun,
  type AIChatSendMessageOptions,
  type AIChatTurnStreamHandle,
  type AIClarificationAnswerInput,
} from '../../../components/AIAssistant/useAIChatController';
import type { AgentPendingApprovalApproveInput } from '../../../components/AIAssistant/AgentPendingApprovalCard';
import { deriveConversationTitle } from '../../../components/AIAssistant/conversationSidebarUtils';
import { aiChatRepository } from '../../../repositories/aiChatRepository';
import {
  isAgentRuntimeAvailable,
  listPendingAgentRuns,
  mapAgentRunResultToChatTurn,
  resumeAgentRunThroughBridge,
  runAgentTurnThroughBridge,
} from '../../../services/aiAgentBridge';
import type {
  AIProviderPreset,
  AISecretStatus,
} from '../../../shared/ai/providerTypes';
import {
  getQuickTaskModeById,
  toChatMessageQuickMode,
} from '../../../shared/ai/quickTaskModes';
import { isWeeklyReflectionRequest } from '../../../shared/ai/reflectionContract';
import {
  formatToolDisplayName,
  formatVersionConflictMessage,
  toUserFriendlyErrorMessage,
} from '../../../shared/ai/userFacingCopy';
import type { AppSettings } from '../../../types';
import type {
  AIActionExecution,
  AIChatBlock,
  AIChatMessage,
  AIChatMessageQuickMode,
  AIClarificationState,
  AIModelRuntimeSettings,
} from '../../../types/ai';
import type {
  AgentPendingRunSummary,
  AgentRunResult,
  AgentToolTraceItem,
} from '../../../types/aiAgent';
import {
  buildChatHistoryEntries,
  createChatMessageId,
  createFailedChatTurn,
  createLocalChatTextMessage,
  mergeChatClarificationStates,
  shouldDeriveConversationTitle,
  type AIAssistantUndoableAgentAction,
  type ChatPersistTurnBundle,
} from '../utils/aiAssistantPageHelpers';
import type { AIChatSessionStore } from './useAIChatSessionStore';
import type { AgentApprovalAndUndoStore } from './useAgentApprovalAndUndo';

const DESKTOP_REQUIRED_NOTICE = 'AI 助手需要在 LifeManager 桌面客户端中运行';

export interface UseAgentTurnRunnerOptions {
  sessionStore: AIChatSessionStore;
  approvalStore: AgentApprovalAndUndoStore;
  settings: AppSettings | null;
  secretStatus: AISecretStatus | null;
  providerPresetId: AIProviderPreset;
  normalizedBaseUrl: string;
  streamingEnabled: boolean;
  defaultInspectorOpen?: boolean;
  onWriteFeedback: (feedback: { type: 'success' | 'error'; text: string } | null) => void;
  onMemoryChanged?: () => void;
}

interface TurnRunnerState {
  chatBusy: boolean;
  chatPersistWarning: boolean;
  retryingPersist: boolean;
}

type TurnRunnerAction =
  | { type: 'SET_BUSY'; busy: boolean }
  | { type: 'SET_PERSIST_WARNING'; warning: boolean }
  | { type: 'SET_RETRYING_PERSIST'; retrying: boolean };

const turnRunnerReducer = (
  state: TurnRunnerState,
  action: TurnRunnerAction,
): TurnRunnerState => {
  switch (action.type) {
    case 'SET_BUSY':
      return state.chatBusy === action.busy ? state : { ...state, chatBusy: action.busy };
    case 'SET_PERSIST_WARNING':
      return state.chatPersistWarning === action.warning
        ? state
        : { ...state, chatPersistWarning: action.warning };
    case 'SET_RETRYING_PERSIST':
      return state.retryingPersist === action.retrying
        ? state
        : { ...state, retryingPersist: action.retrying };
  }
};

interface ActiveExecutionHandle {
  kind: 'run' | 'resume';
  runId: string;
  generation: number;
  cancelled: boolean;
  settled: boolean;
  clearFlushTimer: () => void;
  unsubscribeStream: () => void;
  onCancel: () => void;
}

const PRE_TRANSITION_KEEP_CARD_ERROR_CODES = new Set([
  'version_conflict',
  'invalid_modified_args',
  'missing-run',
  'missing-tool-calls',
  'SESSION_BUSY',
  'concurrent_resume',
  'lease_busy',
  'EXTERNAL_WRITE_LEASE_ACTIVE',
]);

const buildAgentUndoableBundle = (
  toolTrace: AgentToolTraceItem[] | undefined,
  nowIso: string,
  meta: {
    runId: string;
    sessionId: string;
    messageId?: string;
    existingExecutions?: readonly AIActionExecution[];
  },
): {
  executions: AIActionExecution[];
  undoableActions: AIAssistantUndoableAgentAction[];
} => {
  if (!Array.isArray(toolTrace) || toolTrace.length === 0) {
    return { executions: [], undoableActions: [] };
  }
  const existingTokenById = new Map<string, string>();
  const existingTokens = new Set<string>();
  for (const exec of meta.existingExecutions ?? []) {
    const payload = exec.undoPayload as { undoToken?: string } | undefined;
    const existingTok = typeof payload?.undoToken === 'string' ? payload.undoToken.trim() : '';
    existingTokenById.set(exec.id, existingTok);
    if (existingTok) {
      existingTokens.add(existingTok);
    }
  }
  const executions: AIActionExecution[] = [];
  const undoableActions: AIAssistantUndoableAgentAction[] = [];

  for (const item of toolTrace) {
    const token = item.undoToken?.trim();
    if (item.status !== 'succeeded' || !token) {
      continue;
    }
    const baseExecutionId = `agent-exec:${item.toolCallId}`;
    const scopedExecutionId = `agent-exec:${meta.runId}:${item.toolCallId}`;
    // 审批恢复后的全量 toolTrace 包含暂停前已执行过的 Tier A 条目；按 token 去重避免把已撤销动作重新复活。
    if (existingTokens.has(token)) {
      continue;
    }
    // 同 ID 已被不同 run 占用时回退带 runId 前缀，否则保持兼容 ID 格式 `agent-exec:${toolCallId}`。
    const executionId = existingTokenById.has(baseExecutionId)
      ? scopedExecutionId
      : baseExecutionId;
    if (existingTokenById.has(executionId)) {
      continue;
    }
    existingTokenById.set(executionId, token);
    existingTokens.add(token);

    const summary = (
      item.resultSummary
      || item.argumentSummary
      || formatToolDisplayName(item.toolName)
    ).trim();
    const execution: AIActionExecution = {
      id: executionId,
      proposalId: `agent-call:${item.toolCallId}`,
      sessionId: meta.sessionId,
      ...(meta.messageId ? { messageId: meta.messageId } : {}),
      runId: meta.runId,
      executedAt: nowIso,
      executor: item.riskTier === 'tier_a' ? 'auto' : 'user-confirmed',
      commandName: item.toolName,
      resultSummary: summary,
      undoAvailable: true,
      undoPayload: {
        kind: 'agent.undoToken',
        undoToken: token,
        toolName: item.toolName,
      },
    };
    executions.push(execution);
    undoableActions.push({
      id: executionId,
      kind: 'agent-undo-token',
      label: summary,
      executionId,
      toolName: item.toolName,
      undoToken: token,
      executedAt: nowIso,
    });
  }

  return { executions, undoableActions };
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
    executions: [] as AIActionExecution[],
    cancelled: true,
  };
};

/**
 * 统一 Agent 回合执行器（Store 3）：
 * - 收口 run / resume / cancel 三条路径至单一 chatBusy 互斥锁与共享流式泵；
 * - resume 审批阶段完整订阅流式增量、支持中途停止、保留 clarify_required 澄清单及原始消息元数据。
 */
export function useAgentTurnRunner(options: UseAgentTurnRunnerOptions) {
  const [state, dispatch] = useReducer(turnRunnerReducer, {
    chatBusy: false,
    chatPersistWarning: false,
    retryingPersist: false,
  });

  const latestRef = useRef(options);
  useLayoutEffect(() => {
    latestRef.current = options;
  });

  const runtimeRef = useRef<{
    mounted: boolean;
    chatBusy: boolean;
    generation: number;
    activeExecution: ActiveExecutionHandle | null;
    clearingContext: boolean;
    clarificationSubmitting: boolean;
    retryingPersist: boolean;
    persistRetryQueue: ChatPersistTurnBundle[];
    incognitoAssistantMessageIds: Set<string>;
  }>({
    mounted: true,
    chatBusy: false,
    generation: 0,
    activeExecution: null,
    clearingContext: false,
    clarificationSubmitting: false,
    retryingPersist: false,
    persistRetryQueue: [],
    incognitoAssistantMessageIds: new Set(),
  });

  useEffect(() => {
    const rt = runtimeRef.current;
    rt.mounted = true;
    return () => {
      rt.mounted = false;
      rt.activeExecution?.clearFlushTimer();
      rt.activeExecution?.unsubscribeStream();
    };
  }, []);

  const persistChatTurnResult = useCallback(async (result: ChatPersistTurnBundle) => {
    const cur = latestRef.current;
    const snap = cur.sessionStore.getSnapshot();
    const baseSession = result.session ?? snap.state.activeSession ?? snap.chatSession;
    const autoTitle = shouldDeriveConversationTitle(baseSession)
      ? deriveConversationTitle(result.userMessage.text ?? '')
      : undefined;
    const persistFailures: string[] = [];
    const describeError = (error: unknown): string =>
      error instanceof Error && error.message.trim() ? error.message : '未知原因';

    const userMessage: AIChatMessage = {
      ...result.userMessage,
      sessionId: baseSession.id,
    };
    const assistantMessage: AIChatMessage = {
      ...result.assistantMessage,
      sessionId: baseSession.id,
    };
    const executions = result.executions ?? [];

    for (const execution of executions) {
      try {
        await aiChatRepository.saveExecution(execution);
      } catch (error) {
        persistFailures.push(`执行记录「${execution.resultSummary}」保存失败：${describeError(error)}`);
      }
    }
    try {
      await aiChatRepository.appendMessage(userMessage);
      await aiChatRepository.appendMessage(assistantMessage);
    } catch (error) {
      persistFailures.push(`对话消息保存失败：${describeError(error)}`);
    }
    try {
      const persistedRuntimeSettings: AIModelRuntimeSettings =
        assistantMessage.status === 'failed'
        && snap.chatRuntimeSettings.modelSource !== 'session-override'
          ? {
              ...snap.chatRuntimeSettings,
              modelSource: 'global',
              providerPreset: cur.providerPresetId,
            }
          : snap.chatRuntimeSettings;
      await cur.sessionStore.persistSessionPatch({
        ...(autoTitle ? { title: autoTitle } : {}),
        runtimeSettings: persistedRuntimeSettings,
        toolState: snap.state.chatToolState,
        activeDate: snap.effectiveActiveDate,
        ...(result.clarifications && result.clarifications.length > 0
          ? { clarifications: result.clarifications }
          : {}),
      }, { baseSession });
    } catch (error) {
      persistFailures.push(`会话状态保存失败：${describeError(error)}`);
    }

    const rt = runtimeRef.current;
    if (persistFailures.length > 0) {
      const retryEntry: ChatPersistTurnBundle = {
        userMessage,
        assistantMessage,
        executions,
        ...(result.session ? { session: result.session } : {}),
        ...(result.clarifications && result.clarifications.length > 0
          ? { clarifications: result.clarifications }
          : {}),
      };
      const existingIdx = rt.persistRetryQueue.findIndex(
        (item) => item.assistantMessage.id === assistantMessage.id,
      );
      if (existingIdx >= 0) {
        rt.persistRetryQueue[existingIdx] = retryEntry;
      } else {
        rt.persistRetryQueue.push(retryEntry);
      }
      dispatch({ type: 'SET_PERSIST_WARNING', warning: true });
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
              warnings: [
                '本轮内容已生成，但保存到本地记录时部分失败（已自动完成操作的撤销记录已优先保存）。可点击顶部通知条的「重试保存」。',
              ],
            },
          ],
        },
        executions,
        persistFailures,
      };
    }

    rt.persistRetryQueue = rt.persistRetryQueue.filter(
      (item) => item.assistantMessage.id !== assistantMessage.id,
    );
    dispatch({ type: 'SET_PERSIST_WARNING', warning: rt.persistRetryQueue.length > 0 });
    void cur.sessionStore.refreshSessionsAndExecutions();
    return {
      userMessage,
      assistantMessage: {
        ...assistantMessage,
        blocks: assistantMessage.blocks.filter(
          (b) => !(b.kind === 'warning' && b.warnings.some((w) => w.includes('保存到本地记录时部分失败'))),
        ),
      },
      executions,
    };
  }, []);

  const retryChatPersist = useCallback(async () => {
    const rt = runtimeRef.current;
    if (rt.retryingPersist) {
      return;
    }
    const snapshotQueue = [...rt.persistRetryQueue];
    if (snapshotQueue.length === 0) {
      dispatch({ type: 'SET_PERSIST_WARNING', warning: false });
      return;
    }
    rt.retryingPersist = true;
    dispatch({ type: 'SET_RETRYING_PERSIST', retrying: true });
    try {
      for (const bundle of snapshotQueue) {
        const outcome = await persistChatTurnResult(bundle);
        const hasFailures =
          'persistFailures' in outcome
          && Array.isArray(outcome.persistFailures)
          && outcome.persistFailures.length > 0;
        if (!hasFailures) {
          latestRef.current.sessionStore.patchMessage(bundle.assistantMessage.id, (message) => ({
            ...message,
            blocks: outcome.assistantMessage.blocks,
          }));
        }
      }
    } finally {
      rt.retryingPersist = false;
      if (rt.mounted) {
        dispatch({ type: 'SET_RETRYING_PERSIST', retrying: false });
      }
    }
  }, [persistChatTurnResult]);

  /** 发起一轮新的 Agent 对话（获取单一 chatBusy 锁，支持真流式与中途停止）。 */
  const sendMessage = useCallback(async (
    overrideText?: string,
    sendOptions?: AIChatSendMessageOptions & { fromComposer?: boolean },
  ) => {
    const rt = runtimeRef.current;
    const cur = latestRef.current;
    const snap = cur.sessionStore.getSnapshot();
    const rawText = typeof overrideText === 'string' ? overrideText : snap.state.composerText;
    const text = rawText.trim();
    if (!text || rt.chatBusy || rt.activeExecution) {
      return;
    }

    rt.chatBusy = true;
    dispatch({ type: 'SET_BUSY', busy: true });

    const turnId = `${Date.now()}:${Math.random().toString(36).slice(2, 8)}`;
    const runId = `ai-run:${turnId}`;
    const generation = rt.generation + 1;
    rt.generation = generation;
    const optimisticId = `ai-chat-optimistic:${turnId}`;
    const canonicalUserId = `ai-chat-user:${turnId}`;
    const assistantMessageId = `ai-chat:${turnId}`;
    const activeChatId = snap.chatSession.id;
    const sessionSnapshot = snap.state.activeSession;
    const userCreatedAt = new Date().toISOString();
    const isIncognitoTurn = snap.state.incognito;
    const quickModeSnapshot = sendOptions?.quickMode ?? undefined;
    const streamingEnabled = cur.streamingEnabled;

    if (isIncognitoTurn) {
      rt.incognitoAssistantMessageIds.add(assistantMessageId);
    }

    const optimisticUserMessage: AIChatMessage = {
      id: optimisticId,
      sessionId: activeChatId,
      role: 'user',
      createdAt: userCreatedAt,
      text,
      status: 'complete',
      blocks: [{ kind: 'text', text }],
      ...(quickModeSnapshot ? { quickMode: quickModeSnapshot } : {}),
    };

    // 发送时同步清空已发送草稿（单源输入文本 + 清除已发送 localStorage 草稿，无痕态不触碰 localStorage）。
    const shouldClearComposer =
      typeof overrideText !== 'string'
      || sendOptions?.fromComposer === true
      || rawText === snap.state.composerText;
    if (shouldClearComposer) {
      cur.sessionStore.setComposerText('');
      if (!isIncognitoTurn) {
        cur.sessionStore.clearSentComposerDraft();
      }
    }

    const executionHandle: ActiveExecutionHandle = {
      kind: 'run',
      runId,
      generation,
      cancelled: false,
      settled: false,
      clearFlushTimer: () => {},
      unsubscribeStream: () => {},
      onCancel: () => {},
    };

    const pump = createStreamDeltaPump({
      shouldIgnore: () => !rt.mounted || executionHandle.cancelled,
      onFlush: (streamSnapshot) => {
        latestRef.current.sessionStore.updateMessages(
          (current) => current.map((message) => (
            message.id === assistantMessageId
              ? {
                  ...message,
                  text: streamSnapshot.text,
                  blocks: streamSnapshot.blocks,
                  streamStatus: streamSnapshot.statusText || undefined,
                }
              : message
          )),
          true,
        );
      },
    });
    executionHandle.clearFlushTimer = pump.clearTimer;
    executionHandle.onCancel = () => {
      pump.clearTimer();
      const snapshot = pump.getSnapshot();
      const hasPartialText = snapshot.text.trim().length > 0;
      const latestThinking = snapshot.thinking.trim();
      const assistantBlocks: AIChatBlock[] = [
        ...(latestThinking ? [{ kind: 'thinking' as const, text: latestThinking }] : []),
        ...(hasPartialText
          ? [
              { kind: 'text' as const, text: snapshot.text },
              { kind: 'warning' as const, warnings: ['已手动停止生成'] },
            ]
          : [{ kind: 'text' as const, text: '已手动停止本次生成。' }]),
      ];
      const cancelledUser: AIChatMessage = {
        id: canonicalUserId,
        sessionId: activeChatId,
        role: 'user',
        createdAt: userCreatedAt,
        text,
        status: 'complete',
        blocks: [{ kind: 'text', text }],
        ...(quickModeSnapshot ? { quickMode: quickModeSnapshot } : {}),
      };
      const cancelledAssistant: AIChatMessage = {
        id: assistantMessageId,
        sessionId: activeChatId,
        role: 'assistant',
        createdAt: new Date().toISOString(),
        text: hasPartialText ? snapshot.text : '已手动停止本次生成。',
        status: 'complete',
        blocks: assistantBlocks,
      };
      latestRef.current.sessionStore.updateMessages(
        (current) => [
          ...current.filter((m) => m.id !== optimisticId && m.id !== assistantMessageId),
          cancelledUser,
          cancelledAssistant,
        ],
        true,
      );
      if (
        !isIncognitoTurn
        && !rt.incognitoAssistantMessageIds.has(assistantMessageId)
      ) {
        void persistChatTurnResult({
          userMessage: cancelledUser,
          assistantMessage: cancelledAssistant,
          session: sessionSnapshot,
        }).catch(() => undefined);
      }
    };
    rt.activeExecution = executionHandle;

    const priorHistory = isIncognitoTurn ? [] : buildChatHistoryEntries(snap.state.messages);

    const initialAppend: AIChatMessage[] = [optimisticUserMessage];
    if (streamingEnabled) {
      initialAppend.push({
        id: assistantMessageId,
        sessionId: activeChatId,
        role: 'assistant',
        createdAt: new Date().toISOString(),
        text: '',
        status: 'streaming',
        streamStatus: undefined,
        blocks: [{ kind: 'text', text: '' }],
      });
    }
    cur.sessionStore.updateMessages((current) => [...current, ...initialAppend], streamingEnabled);

    const streamHandle: AIChatTurnStreamHandle & {
      onSubscribeReady?: (unsubscribe: () => void) => void;
    } = {
      runId,
      assistantMessageId,
      isCancelled: () => executionHandle.cancelled,
      ...(streamingEnabled ? { onDelta: pump.handleEvent } : {}),
      onSubscribeReady: (unsub) => {
        executionHandle.unsubscribeStream = unsub;
      },
    };

    const settleTurn = (settled: {
      userMessage: AIChatMessage;
      assistantMessage: AIChatMessage;
      executions?: AIActionExecution[];
      cancelled?: boolean;
    }) => {
      const normalizedAssistant: AIChatMessage = (
        settled.cancelled
        && settled.assistantMessage.blocks.length === 0
        && !(settled.assistantMessage.text ?? '').trim()
      )
        ? {
            ...settled.assistantMessage,
            text: '本次生成已取消。',
            blocks: [
              { kind: 'text', text: '本次生成已取消。' },
              { kind: 'warning', warnings: ['回复生成已取消'] },
            ],
          }
        : settled.assistantMessage;
      latestRef.current.sessionStore.updateMessages((current) => [
        ...current.filter((m) => m.id !== optimisticId && m.id !== assistantMessageId),
        settled.userMessage,
        normalizedAssistant,
      ]);
      if (!settled.cancelled && settled.executions && settled.executions.length > 0) {
        latestRef.current.sessionStore.prependExecutions(settled.executions, !isIncognitoTurn);
      }
    };

    try {
      if (!isAgentRuntimeAvailable()) {
        const userMessage = createLocalChatTextMessage(activeChatId, 'user', text);
        const taggedUserMessage = quickModeSnapshot
          ? { ...userMessage, quickMode: quickModeSnapshot }
          : userMessage;
        const assistantMessage: AIChatMessage = {
          id: assistantMessageId || createChatMessageId('assistant'),
          sessionId: activeChatId,
          role: 'assistant',
          createdAt: new Date().toISOString(),
          text: DESKTOP_REQUIRED_NOTICE,
          status: 'complete',
          blocks: [
            { kind: 'text', text: DESKTOP_REQUIRED_NOTICE },
            { kind: 'warning', warnings: [DESKTOP_REQUIRED_NOTICE] },
          ],
        };
        if (!executionHandle.cancelled && rt.generation === generation && rt.mounted) {
          executionHandle.settled = true;
          settleTurn({ userMessage: taggedUserMessage, assistantMessage });
        }
        return;
      }

      if (!cur.settings || !cur.secretStatus) {
        const failedTurn = createFailedChatTurn(
          activeChatId,
          text,
          'AI 助手配置尚未加载完成，请稍候重试。',
          assistantMessageId,
        );
        const taggedFailed = quickModeSnapshot
          ? { ...failedTurn, userMessage: { ...failedTurn.userMessage, quickMode: quickModeSnapshot } }
          : failedTurn;
        const outcome = isIncognitoTurn ? taggedFailed : await persistChatTurnResult(taggedFailed);
        if (!executionHandle.cancelled && rt.generation === generation && rt.mounted) {
          executionHandle.settled = true;
          settleTurn(outcome);
        }
        return;
      }

      const isWeeklyReflectionTurn =
        quickModeSnapshot?.id === 'weekly-reflection'
        || isWeeklyReflectionRequest(text);
      const activePage = snap.activeEntryContext?.currentPage ?? 'ai-assistant';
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
            runId,
            sessionId: activeChatId,
            assistantMessageId,
            providerPreset: cur.providerPresetId,
            baseUrl: cur.normalizedBaseUrl,
            model: snap.activeChatModel,
            input: text,
            history: priorHistory,
            enableStreaming: streamingEnabled,
            webSearchEnabled: snap.state.chatToolState.webSearch,
            reasoningEffort: snap.chatRuntimeSettings.reasoningEffort,
            replyLength: snap.chatRuntimeSettings.replyLength ?? 'detailed',
            activeViewContext: {
              route: activePage,
              ...(snap.activeEntryContext?.activeDate ? { selectedDate: snap.effectiveActiveDate } : {}),
            },
            ...(isIncognitoTurn ? { incognito: true } : {}),
            ...(isWeeklyReflectionTurn ? { complexMode: true } : {}),
            ...(resolvedExplicitSkill ? { explicitSkill: resolvedExplicitSkill } : {}),
            ...(resolvedExplicitSkillMeta ? { explicitSkillMeta: resolvedExplicitSkillMeta } : {}),
            nowIso: new Date().toISOString(),
          },
          streamHandle,
          userText: text,
          ...(quickModeSnapshot ? { quickMode: quickModeSnapshot } : {}),
        });
      } catch (error) {
        if (executionHandle.cancelled || rt.generation !== generation || !rt.mounted) {
          return;
        }
        const failedTurn = createFailedChatTurn(
          activeChatId,
          text,
          toUserFriendlyErrorMessage(error, '回复生成失败，请重试。'),
          assistantMessageId,
        );
        const taggedFailed = quickModeSnapshot
          ? { ...failedTurn, userMessage: { ...failedTurn.userMessage, quickMode: quickModeSnapshot } }
          : failedTurn;
        const outcome = isIncognitoTurn ? taggedFailed : await persistChatTurnResult(taggedFailed);
        if (!executionHandle.cancelled && rt.generation === generation && rt.mounted) {
          executionHandle.settled = true;
          settleTurn(outcome);
        }
        return;
      }

      pump.clearTimer();
      if (executionHandle.cancelled || rt.generation !== generation || !rt.mounted) {
        return;
      }
      executionHandle.settled = true;

      if (bridgeOut.cancelled) {
        const cancelledTurn = buildBackendCancelledTurn(
          bridgeOut.userMessage,
          bridgeOut.assistantMessage,
          activeChatId,
        );
        const outcome = isIncognitoTurn
          ? cancelledTurn
          : { ...(await persistChatTurnResult(cancelledTurn)), cancelled: true };
        settleTurn(outcome);
        return;
      }

      if (bridgeOut.pendingRun) {
        cur.approvalStore.upsertPendingRun(bridgeOut.pendingRun, isIncognitoTurn);
        if (cur.defaultInspectorOpen !== false) {
          cur.sessionStore.openInspector({ tab: 'actions' });
        }
      }

      const currentClarifications = cur.sessionStore.getSnapshot().state.clarifications;
      const nextClarifications = bridgeOut.clarification
        ? mergeChatClarificationStates(currentClarifications, [bridgeOut.clarification])
        : currentClarifications;
      if (bridgeOut.clarification) {
        cur.sessionStore.applyClarifications(nextClarifications);
      }

      const undoBundle = buildAgentUndoableBundle(
        bridgeOut.result.toolTrace,
        new Date().toISOString(),
        {
          runId,
          sessionId: activeChatId,
          messageId: assistantMessageId,
          existingExecutions: [
            ...cur.sessionStore.getSnapshot().state.executions,
            ...cur.sessionStore.getSnapshot().state.persistedExecutions,
          ],
        },
      );
      if (undoBundle.undoableActions.length > 0) {
        cur.approvalStore.enqueueUndoableActions(undoBundle.undoableActions);
      }

      if (isIncognitoTurn) {
        settleTurn({
          userMessage: { ...bridgeOut.userMessage, sessionId: activeChatId },
          assistantMessage: { ...bridgeOut.assistantMessage, sessionId: activeChatId },
          ...(undoBundle.executions.length > 0 ? { executions: undoBundle.executions } : {}),
        });
        return;
      }

      const persisted = await persistChatTurnResult({
        userMessage: bridgeOut.userMessage,
        assistantMessage: bridgeOut.assistantMessage,
        ...(undoBundle.executions.length > 0 ? { executions: undoBundle.executions } : {}),
        ...(nextClarifications.length > 0 ? { clarifications: nextClarifications } : {}),
      });
      settleTurn(persisted);

      if (bridgeOut.result.status !== 'error') {
        cur.onMemoryChanged?.();
      }
    } catch (error) {
      if (executionHandle.cancelled || rt.generation !== generation || !rt.mounted) {
        return;
      }
      executionHandle.settled = true;
      cur.sessionStore.updateMessages((current) =>
        current.filter((m) => m.id !== optimisticId && m.id !== assistantMessageId));
      if (typeof overrideText !== 'string') {
        cur.sessionStore.setComposerText(text);
      }
      cur.onWriteFeedback({
        type: 'error',
        text: toUserFriendlyErrorMessage(error, '消息发送失败，请重试'),
      });
    } finally {
      pump.clearTimer();
      if (rt.activeExecution === executionHandle) {
        rt.activeExecution = null;
        rt.chatBusy = false;
        if (rt.mounted) {
          dispatch({ type: 'SET_BUSY', busy: false });
        }
      }
    }
  }, [persistChatTurnResult]);

  /**
   * 审批恢复执行（与 run 共享单一 chatBusy 互斥锁与流式泵）：
   * - 订阅 aiStreamSubscribe 实时渲染恢复进度与回复增量；
   * - 支持点击停止按钮取消（aiCancelRun）；
   * - 完整保留 clarify_required 澄清单及原助手消息元数据（createdAt / quickMode）；
   * - 将本次提交的所有可撤销操作压入多写撤销栈（undoQueue）。
   */
  const handleApproveAgentRun = useCallback(async (
    approveInput: AgentPendingApprovalApproveInput,
  ) => {
    const rt = runtimeRef.current;
    const cur = latestRef.current;
    if (rt.chatBusy || rt.activeExecution) {
      return;
    }
    if (!cur.approvalStore.acquireRunLock(approveInput.runId)) {
      return;
    }

    rt.chatBusy = true;
    dispatch({ type: 'SET_BUSY', busy: true });

    const snap = cur.sessionStore.getSnapshot();
    const targetPending = cur.approvalStore.getPendingRunById(approveInput.runId);
    const isIncognitoRun =
      snap.state.incognito || cur.approvalStore.isIncognitoPendingRun(approveInput.runId);
    const targetAssistantMsgId = targetPending?.assistantMessageId || '';
    const originalAssistantMsg = targetAssistantMsgId
      ? snap.state.messages.find((msg) => msg.id === targetAssistantMsgId)
      : undefined;

    const generation = rt.generation + 1;
    rt.generation = generation;

    const executionHandle: ActiveExecutionHandle = {
      kind: 'resume',
      runId: approveInput.runId,
      generation,
      cancelled: false,
      settled: false,
      clearFlushTimer: () => {},
      unsubscribeStream: () => {},
      onCancel: () => {},
    };

    const pump = createStreamDeltaPump({
      shouldIgnore: () => !rt.mounted || executionHandle.cancelled,
      onFlush: (streamSnapshot) => {
        if (!targetAssistantMsgId) {
          return;
        }
        latestRef.current.sessionStore.updateMessages(
          (current) => current.map((message) => (
            message.id === targetAssistantMsgId
              ? {
                  ...message,
                  status: 'streaming',
                  text: streamSnapshot.text || message.text,
                  blocks: streamSnapshot.blocks,
                  streamStatus: streamSnapshot.statusText || undefined,
                }
              : message
          )),
          true,
        );
      },
    });
    executionHandle.clearFlushTimer = pump.clearTimer;
    executionHandle.onCancel = () => {
      pump.clearTimer();
      cur.approvalStore.releaseRunLock(approveInput.runId);
      if (!targetAssistantMsgId) {
        return;
      }
      const streamSnapshot = pump.getSnapshot();
      const hasPartialText = streamSnapshot.text.trim().length > 0;
      const latestThinking = streamSnapshot.thinking.trim();
      const cancelledBlocks: AIChatBlock[] = [
        ...(latestThinking ? [{ kind: 'thinking' as const, text: latestThinking }] : []),
        ...(hasPartialText
          ? [
              { kind: 'text' as const, text: streamSnapshot.text },
              { kind: 'warning' as const, warnings: ['已手动停止生成'] },
            ]
          : [
              {
                kind: 'text' as const,
                text: originalAssistantMsg?.text?.trim() || '已手动停止本次生成。',
              },
              { kind: 'warning' as const, warnings: ['已手动停止生成'] },
            ]),
      ];
      const cancelledText = hasPartialText
        ? streamSnapshot.text
        : (originalAssistantMsg?.text?.trim() || '已手动停止本次生成。');
      latestRef.current.sessionStore.updateMessages(
        (current) => current.map((msg) => (
          msg.id === targetAssistantMsgId
            ? {
                ...msg,
                createdAt: originalAssistantMsg?.createdAt ?? msg.createdAt,
                ...(originalAssistantMsg?.quickMode ? { quickMode: originalAssistantMsg.quickMode } : {}),
                status: 'complete',
                streamStatus: undefined,
                text: cancelledText,
                blocks: cancelledBlocks,
              }
            : msg
        )),
        true,
      );
      if (!isIncognitoRun) {
        void aiChatRepository.patchMessage(targetAssistantMsgId, {
          text: cancelledText,
          blocks: cancelledBlocks,
          status: 'complete',
        }).catch(() => undefined);
      }
      // 取消恢复后重新同步待确认列表：若后台在写入前成功取消并回退为 awaiting_approval，重新展示审批卡。
      if (isAgentRuntimeAvailable()) {
        const targetSessionId = targetPending?.sessionId || snap.chatSession.id;
        window.setTimeout(() => {
          if (!rt.mounted || rt.chatBusy) return;
          void listPendingAgentRuns(targetSessionId)
            .then((runs) => {
              if (rt.mounted && !rt.chatBusy) {
                latestRef.current.approvalStore.setPendingRuns(runs);
              }
            })
            .catch(() => undefined);
        }, 180);
      }
    };
    rt.activeExecution = executionHandle;

    if (cur.streamingEnabled && targetAssistantMsgId && originalAssistantMsg) {
      cur.sessionStore.updateMessages(
        (current) => current.map((msg) => (
          msg.id === targetAssistantMsgId
            ? { ...msg, status: 'streaming', streamStatus: '正在执行已确认的操作…' }
            : msg
        )),
        true,
      );
    }

    try {
      const res: AgentRunResult = await resumeAgentRunThroughBridge({
        input: {
          runId: approveInput.runId,
          providerPreset: cur.providerPresetId,
          baseUrl: cur.normalizedBaseUrl,
          model: snap.activeChatModel,
          enableStreaming: cur.streamingEnabled,
          webSearchEnabled: snap.state.chatToolState.webSearch,
          reasoningEffort: snap.chatRuntimeSettings.reasoningEffort,
          approvedToolCallIds: approveInput.approvedToolCallIds,
          modifiedArgsByToolCallId: approveInput.modifiedArgsByToolCallId,
        },
        streamHandle: {
          isCancelled: () => executionHandle.cancelled,
          ...(cur.streamingEnabled ? { onDelta: pump.handleEvent } : {}),
          onSubscribeReady: (unsub) => {
            executionHandle.unsubscribeStream = unsub;
          },
        },
      });

      pump.clearTimer();
      if (executionHandle.cancelled || rt.generation !== generation || !rt.mounted) {
        return;
      }
      executionHandle.settled = true;

      const errCode = res.error?.code ?? '';
      if (!res.ok && PRE_TRANSITION_KEEP_CARD_ERROR_CODES.has(errCode)) {
        if (targetAssistantMsgId && originalAssistantMsg) {
          cur.sessionStore.patchMessage(targetAssistantMsgId, () => originalAssistantMsg);
        }
        const conflictText = toUserFriendlyErrorMessage(
          res.error?.message,
          errCode === 'version_conflict'
            ? formatVersionConflictMessage()
            : '当前暂无法提交确认，请检查输入或稍后重试。',
        );
        cur.approvalStore.setRunConflict(approveInput.runId, conflictText);
        cur.onWriteFeedback({ type: 'error', text: conflictText });
        return;
      }

      cur.approvalStore.clearRunConflict(approveInput.runId);
      cur.approvalStore.clearRunDraft(approveInput.runId);

      if (
        res.status === 'awaiting_approval'
        && Array.isArray(res.pendingActions)
        && res.pendingActions.length > 0
      ) {
        const nowIso = new Date().toISOString();
        const refreshedPending: AgentPendingRunSummary = {
          runId: approveInput.runId,
          sessionId: res.sessionId || targetPending?.sessionId || snap.chatSession.id,
          assistantMessageId: res.assistantMessageId || targetAssistantMsgId,
          status: 'awaiting_approval',
          pendingActions: res.pendingActions,
          expiresAt: targetPending?.expiresAt ?? nowIso,
          createdAt: targetPending?.createdAt ?? nowIso,
          updatedAt: nowIso,
        };
        cur.approvalStore.upsertPendingRun(refreshedPending, isIncognitoRun);
      } else {
        cur.approvalStore.removePendingRun(approveInput.runId);
      }

      const targetSessionId = res.sessionId || targetPending?.sessionId || snap.chatSession.id;
      const resolvedAssistantMsgId =
        targetAssistantMsgId
        || res.assistantMessageId
        || createChatMessageId('assistant');
      const mapped = mapAgentRunResultToChatTurn({
        sessionId: targetSessionId,
        userMessageId: 'resumed-user',
        assistantMessageId: resolvedAssistantMsgId,
        userText: '',
        createdAt: originalAssistantMsg?.createdAt,
        result: res,
      });

      // 保留原始助手消息元数据（createdAt / quickMode 等），防止 resume 覆写时间戳或模式标记。
      const patchedAssistantMessage: AIChatMessage = {
        ...mapped.assistantMessage,
        createdAt: originalAssistantMsg?.createdAt ?? mapped.assistantMessage.createdAt,
        streamStatus: undefined,
        ...(originalAssistantMsg?.quickMode ? { quickMode: originalAssistantMsg.quickMode } : {}),
      };

      // 修复：resume 返回 clarify_required 时同步写入澄清单（此前会被丢弃）。
      if (mapped.clarification) {
        const latestClarifications = cur.sessionStore.getSnapshot().state.clarifications;
        const mergedClarifications = mergeChatClarificationStates(
          latestClarifications,
          [mapped.clarification],
        );
        cur.sessionStore.applyClarifications(mergedClarifications);
        if (!isIncognitoRun) {
          await cur.sessionStore.persistSessionPatch({
            clarifications: mergedClarifications,
          }).catch(() => undefined);
        }
      }

      const hasCommittedUndoables =
        (res.ok && res.status === 'completed')
        || res.committedMutations === true
        || res.toolTrace.some((item) => item.status === 'succeeded' && Boolean(item.undoToken?.trim()));

      const latestSnap = cur.sessionStore.getSnapshot();
      const undoBundle = hasCommittedUndoables
        ? buildAgentUndoableBundle(
            res.toolTrace,
            new Date().toISOString(),
            {
              runId: approveInput.runId,
              sessionId: targetSessionId,
              messageId: resolvedAssistantMsgId,
              existingExecutions: [
                ...latestSnap.state.executions,
                ...latestSnap.state.persistedExecutions,
              ],
            },
          )
        : { executions: [], undoableActions: [] };

      let resumePersistFailed = false;
      const messageExistsInThread = latestSnap.state.messages.some(
        (msg) => msg.id === resolvedAssistantMsgId,
      );
      if (messageExistsInThread) {
        cur.sessionStore.patchMessage(resolvedAssistantMsgId, () => patchedAssistantMessage);
        if (!isIncognitoRun) {
          try {
            await aiChatRepository.patchMessage(resolvedAssistantMsgId, {
              text: patchedAssistantMessage.text,
              blocks: patchedAssistantMessage.blocks,
              status: patchedAssistantMessage.status,
              ...(patchedAssistantMessage.errorMessage
                ? { errorMessage: patchedAssistantMessage.errorMessage }
                : {}),
            });
          } catch {
            resumePersistFailed = true;
          }
        }
      } else {
        cur.sessionStore.updateMessages((current) => [...current, patchedAssistantMessage]);
        if (!isIncognitoRun) {
          try {
            await aiChatRepository.appendMessage(patchedAssistantMessage);
          } catch {
            resumePersistFailed = true;
          }
        }
      }

      if (hasCommittedUndoables) {
        if (undoBundle.executions.length > 0) {
          if (!isIncognitoRun) {
            for (const exec of undoBundle.executions) {
              try {
                await aiChatRepository.saveExecution(exec);
              } catch {
                resumePersistFailed = true;
              }
            }
          }
          cur.sessionStore.prependExecutions(undoBundle.executions, !isIncognitoRun);
          if (undoBundle.undoableActions.length > 0) {
            cur.approvalStore.enqueueUndoableActions(undoBundle.undoableActions);
          }
        }
        if (res.ok && res.status === 'completed') {
          cur.onWriteFeedback({ type: 'success', text: '已确认并执行选定操作' });
        } else if (!res.ok) {
          cur.onWriteFeedback({
            type: 'error',
            text: toUserFriendlyErrorMessage(res.error?.message, '操作已生效，但生成回复摘要时遇到异常'),
          });
        }
        if (!isIncognitoRun) {
          cur.onMemoryChanged?.();
          void cur.sessionStore.refreshSessionsAndExecutions();
        }
      } else if (!res.ok) {
        cur.onWriteFeedback({
          type: 'error',
          text: toUserFriendlyErrorMessage(res.error?.message, '操作执行失败'),
        });
      }

      if (resumePersistFailed && !isIncognitoRun) {
        const retryEntry: ChatPersistTurnBundle = {
          userMessage: mapped.userMessage,
          assistantMessage: patchedAssistantMessage,
          executions: undoBundle.executions,
        };
        const existingIdx = rt.persistRetryQueue.findIndex(
          (item) => item.assistantMessage.id === patchedAssistantMessage.id,
        );
        if (existingIdx >= 0) {
          rt.persistRetryQueue[existingIdx] = retryEntry;
        } else {
          rt.persistRetryQueue.push(retryEntry);
        }
        dispatch({ type: 'SET_PERSIST_WARNING', warning: true });
      }
    } catch (error) {
      if (executionHandle.cancelled || rt.generation !== generation || !rt.mounted) {
        return;
      }
      executionHandle.settled = true;
      if (targetAssistantMsgId && originalAssistantMsg) {
        cur.sessionStore.patchMessage(targetAssistantMsgId, () => originalAssistantMsg);
      }
      cur.onWriteFeedback({
        type: 'error',
        text: toUserFriendlyErrorMessage(error, '操作执行失败'),
      });
    } finally {
      pump.clearTimer();
      cur.approvalStore.releaseRunLock(approveInput.runId);
      if (rt.activeExecution === executionHandle) {
        rt.activeExecution = null;
        rt.chatBusy = false;
        if (rt.mounted) {
          dispatch({ type: 'SET_BUSY', busy: false });
        }
      }
    }
  }, []);

  /** 停止当前在途执行（统一支持 run 与 resume 中途停止）。 */
  const cancelActiveRun = useCallback(() => {
    const rt = runtimeRef.current;
    const active = rt.activeExecution;
    if (!active || active.cancelled || active.settled) {
      return;
    }
    active.cancelled = true;
    active.settled = true;
    rt.activeExecution = null;
    active.clearFlushTimer();
    active.unsubscribeStream();

    void invokeCancelRun(active.runId);
    rt.chatBusy = false;
    dispatch({ type: 'SET_BUSY', busy: false });
    active.onCancel();
  }, []);

  const handleClearContext = useCallback(async () => {
    const rt = runtimeRef.current;
    if (rt.chatBusy || rt.activeExecution || rt.clearingContext) {
      return;
    }
    rt.clearingContext = true;
    const cur = latestRef.current;
    try {
      const snap = cur.sessionStore.getSnapshot();
      const clearedAt = new Date().toISOString();
      if (!snap.state.incognito) {
        await aiChatRepository.markContextCleared(snap.chatSession.id, clearedAt);
      }
      cur.sessionStore.markContextExcluded(clearedAt);
      cur.onWriteFeedback(null);
    } catch (error) {
      cur.onWriteFeedback({
        type: 'error',
        text: toUserFriendlyErrorMessage(error, '清空上下文失败，请稍后重试'),
      });
    } finally {
      rt.clearingContext = false;
    }
  }, []);

  const handleAnswerClarification = useCallback(async (input: AIClarificationAnswerInput) => {
    const rt = runtimeRef.current;
    if (rt.clarificationSubmitting || rt.chatBusy) {
      return;
    }
    rt.clarificationSubmitting = true;
    const cur = latestRef.current;
    const snap = cur.sessionStore.getSnapshot();
    const prevClarifications = snap.state.clarifications;
    try {
      const answeredAt = new Date().toISOString();
      let matched: AIClarificationState | null = null;
      const nextStates = prevClarifications.map((item) => {
        if (item.question.id !== input.questionId || item.status !== 'pending') {
          return item;
        }
        matched = item;
        return {
          ...item,
          status: 'answered' as const,
          selectedOptionIds: input.optionId ? [input.optionId] : undefined,
          freeformAnswer: input.text,
          answeredAt,
        };
      });
      if (!matched) {
        return;
      }
      cur.sessionStore.applyClarifications(nextStates);
      await cur.sessionStore.persistSessionPatch({ clarifications: nextStates });

      const matchedState = matched as AIClarificationState;
      const replyText = input.text?.trim()
        || matchedState.question.options.find((opt) => opt.id === input.optionId)?.label?.trim()
        || '';
      if (replyText) {
        void sendMessage(replyText);
      }
    } catch (error) {
      cur.sessionStore.applyClarifications(prevClarifications);
      cur.onWriteFeedback({
        type: 'error',
        text: toUserFriendlyErrorMessage(error, '保存回答失败，请重试'),
      });
    } finally {
      rt.clarificationSubmitting = false;
    }
  }, [sendMessage]);

  const handleSendComposerMessage = useCallback((
    rawText: string,
    sendOpts?: { ignoreActiveQuickMode?: boolean },
  ) => {
    const cur = latestRef.current;
    const snap = cur.sessionStore.getSnapshot();
    const ignoreMode = sendOpts?.ignoreActiveQuickMode === true;
    const currentMode = ignoreMode ? null : snap.state.activeQuickMode;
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
    if (!ignoreMode) {
      cur.sessionStore.setActiveQuickMode(null);
    }
    void sendMessage(
      effectiveText,
      currentMode
        ? {
            quickMode: toChatMessageQuickMode(currentMode),
            hasUserSupplement,
            fromComposer: true,
          }
        : { fromComposer: true },
    );
  }, [sendMessage]);

  const handleRetryChatMessage = useCallback((
    text: string,
    quickMode?: AIChatMessageQuickMode,
  ) => {
    const modeDef = quickMode ? getQuickTaskModeById(quickMode.id) : null;
    const hasUserSupplement = modeDef ? text.trim() !== modeDef.defaultPrompt : true;
    void sendMessage(
      text,
      quickMode ? { quickMode, hasUserSupplement } : undefined,
    );
  }, [sendMessage]);

  return {
    chatBusy: state.chatBusy,
    isBusy: () => runtimeRef.current.chatBusy,
    chatPersistWarning: state.chatPersistWarning,
    retryingPersist: state.retryingPersist,
    sendMessage,
    handleSendComposerMessage,
    handleRetryChatMessage,
    handleApproveAgentRun,
    cancelActiveRun,
    handleClearContext,
    handleAnswerClarification,
    retryChatPersist,
  };
}

export type AgentTurnRunner = ReturnType<typeof useAgentTurnRunner>;
