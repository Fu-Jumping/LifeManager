import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useSyncExternalStore,
} from 'react';
import { createStreamDeltaPump } from '../../../components/AIAssistant/streamDeltaPump';
import {
  invokeCancelRun,
  type AIChatSendMessageOptions,
  type AIChatTurnStreamHandle,
  type AIClarificationAnswerInput,
} from '../../../components/AIAssistant/types';
import type { AgentPendingApprovalApproveInput } from '../../../components/AIAssistant/AgentPendingApprovalCard';
import { deriveConversationTitle } from '../../../components/AIAssistant/conversationSidebarUtils';
import { aiChatRepository } from '../../../repositories/aiChatRepository';
import {
  isAgentRuntimeAvailable,
  listPendingAgentRuns,
  mapAgentRunResultToChatTurn,
  rejectAgentRun,
  resumeAgentRunThroughBridge,
  runAgentTurnThroughBridge,
} from '../../../services/aiAgentBridge';
import {
  ATTACHED_REFS_STRIPPED_NOTICE,
  isAttachedRefsBlockedByPermissions,
} from '../../../shared/ai/permissionGuards';
import { isIncognitoChatSessionId } from '../../../shared/ai/chatCollections';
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
  redactSensitiveText,
  toUserFriendlyErrorMessage,
} from '../../../shared/ai/userFacingCopy';
import type { AppSettings } from '../../../types';
import type {
  AIAssistantDefaultToolState,
  AIAttachedLocalRef,
  AIActionExecution,
  AIChatBlock,
  AIChatMessage,
  AIChatMessageQuickMode,
  AIChatSession,
  AIClarificationState,
  AIModelRuntimeSettings,
} from '../../../types/ai';
import type {
  AgentClarificationActionKind,
  AgentPendingRunSummary,
  AgentRunResult,
  AgentToolTraceItem,
} from '../../../types/aiAgent';
import type { AIToolCallTrace } from '../../../types/ai';
import {
  attachRunSubscriber,
  cancelActiveRun as cancelRegistryActiveRun,
  completeActiveRun,
  getActiveRun,
  hasActiveRunSubscribers,
  registerActiveRun,
  transferActiveRunOwner,
  updateActiveRunSnapshot,
  type ActiveAgentRunCompletion,
} from './aiActiveRunRegistry';
import { formatLogicalDate } from '../../../utils/logicalDate';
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
import { showGlobalToast } from '../../../services/globalToast';
import {
  acquireSessionBusyLock,
  isOwnerUndoBusy,
  isSessionBusyAny,
  isSessionBusyElsewhere,
  isSessionUndoBusy,
  subscribeSessionBusy,
} from './aiSessionBusyRegistry';
import {
  AI_SURFACE_SYNC_EVENT,
  type AIChatSessionStore,
} from './useAIChatSessionStore';
import type { AgentApprovalAndUndoStore } from './useAgentApprovalAndUndo';

const DESKTOP_REQUIRED_NOTICE = 'AI 助手需要在 青竹 桌面客户端中运行';
const SINGLE_DAY_VIEW_ENTRY_SOURCES = new Set<string>([
  'daily-summary',
  'health-record',
  'diet-record',
]);
export const CANCEL_WATCHDOG_TIMEOUT_MS = 15_000;
export const RUN_HANG_WATCHDOG_TIMEOUT_MS = 180_000;
let nextTurnRunnerOwnerSeq = 1;
// STR-17: 追踪当前仍处于挂载状态的表面 ownerId，仅在原 owner 已卸载时才跨表面接管活跃运行，
// 避免工作台与抽屉同时挂载时（如 AUD-001）抢走对方锁态。
const mountedTurnRunnerOwnerIds = new Set<string>();

export interface AgentClarificationAnswerInput extends AIClarificationAnswerInput {
  actionKind?: AgentClarificationActionKind;
  dismissed?: boolean;
}

export interface UseAgentTurnRunnerOptions {
  ownerId?: string;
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
  isCancelling: boolean;
  clarificationBusy: boolean;
  chatPersistWarning: boolean;
  persistRetryCount: number;
  persistRetrySessionIds: string[];
  retryingPersist: boolean;
}

type TurnRunnerAction =
  | { type: 'SET_BUSY'; busy: boolean }
  | { type: 'SET_CANCELLING'; cancelling: boolean }
  | { type: 'SET_CLARIFICATION_BUSY'; busy: boolean }
  | {
      type: 'SET_PERSIST_RETRY_META';
      warning: boolean;
      count: number;
      sessionIds: string[];
    }
  | { type: 'SET_RETRYING_PERSIST'; retrying: boolean };

const turnRunnerReducer = (
  state: TurnRunnerState,
  action: TurnRunnerAction,
): TurnRunnerState => {
  switch (action.type) {
    case 'SET_BUSY':
      return state.chatBusy === action.busy ? state : { ...state, chatBusy: action.busy };
    case 'SET_CANCELLING':
      return state.isCancelling === action.cancelling
        ? state
        : { ...state, isCancelling: action.cancelling };
    case 'SET_CLARIFICATION_BUSY':
      return state.clarificationBusy === action.busy
        ? state
        : { ...state, clarificationBusy: action.busy };
    case 'SET_PERSIST_RETRY_META': {
      const sameIds =
        state.persistRetrySessionIds.length === action.sessionIds.length
        && state.persistRetrySessionIds.every((id, idx) => id === action.sessionIds[idx]);
      return state.chatPersistWarning === action.warning
        && state.persistRetryCount === action.count
        && sameIds
        ? state
        : {
            ...state,
            chatPersistWarning: action.warning,
            persistRetryCount: action.count,
            persistRetrySessionIds: action.sessionIds,
          };
    }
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
  isIncognito: boolean;
  cancelled: boolean;
  settled: boolean;
  timedOut?: boolean;
  clearFlushTimer: () => void;
  clearWatchdog: () => void;
  resetRunWatchdog: () => void;
  armCancelWatchdog: () => void;
  unsubscribeStream: () => void;
  onCancel: () => void;
  onTimeout?: (reasonText: string) => void;
}

interface TurnPersistRetryEntry {
  kind: 'turn';
  id: string;
  targetSessionId: string;
  session: AIChatSession;
  runtimeSettings: AIModelRuntimeSettings;
  toolState: AIAssistantDefaultToolState;
  activeDate: string;
  providerPresetId: AIProviderPreset;
  userMessage: AIChatMessage;
  assistantMessage: AIChatMessage;
  executions: AIActionExecution[];
  clarifications?: AIClarificationState[];
}

interface ResumePersistRetryEntry {
  kind: 'resume-patch';
  id: string;
  targetSessionId: string;
  session?: AIChatSession | null;
  assistantMessage: AIChatMessage;
  writeMode: 'patch' | 'append';
  executions: AIActionExecution[];
  clarifications?: AIClarificationState[];
}

interface ExecutionOnlyPersistRetryEntry {
  kind: 'execution-only';
  id: string;
  targetSessionId: string;
  sessionTitle?: string;
  executions: AIActionExecution[];
  preserveUndone?: boolean;
}

type PersistRetryEntry =
  | TurnPersistRetryEntry
  | ResumePersistRetryEntry
  | ExecutionOnlyPersistRetryEntry;

// AI-032: 模块级托管非无痕持久化重试队列，页面卸载后落盘失败仍保留并在重新挂载时恢复顶部告警条。
let modulePersistRetryQueue: PersistRetryEntry[] = [];
const modulePersistRetryListeners = new Set<() => void>();

const emitPersistRetryChange = (): void => {
  for (const listener of modulePersistRetryListeners) {
    try {
      listener();
    } catch {
      // 单个监听者异常不影响其他实例同步
    }
  }
};

const getPersistRetryMeta = (): {
  warning: boolean;
  count: number;
  sessionIds: string[];
} => {
  const validEntries = modulePersistRetryQueue.filter(
    (item) => !isIncognitoChatSessionId(item.targetSessionId),
  );
  const sessionIds = Array.from(new Set(validEntries.map((item) => item.targetSessionId)));
  return {
    warning: validEntries.length > 0,
    count: validEntries.length,
    sessionIds,
  };
};

const MAX_MODULE_PERSIST_RETRY_QUEUE = 50;

const upsertModulePersistRetry = (entry: PersistRetryEntry): void => {
  if (isIncognitoChatSessionId(entry.targetSessionId)) {
    return;
  }
  const existingIdx = modulePersistRetryQueue.findIndex(
    (item) => item.targetSessionId === entry.targetSessionId && item.id === entry.id,
  );
  if (existingIdx >= 0) {
    modulePersistRetryQueue[existingIdx] = entry;
  } else {
    modulePersistRetryQueue.push(entry);
    while (modulePersistRetryQueue.length > MAX_MODULE_PERSIST_RETRY_QUEUE) {
      const dropped = modulePersistRetryQueue.shift();
      console.warn(
        '[useAgentTurnRunner] 持久化重试队列已达上限（50），已丢弃最早一条待重试记录：',
        dropped?.id,
      );
    }
  }
  emitPersistRetryChange();
};

const removeModulePersistRetry = (targetSessionId: string, id: string): void => {
  const prevLen = modulePersistRetryQueue.length;
  modulePersistRetryQueue = modulePersistRetryQueue.filter(
    (item) => !(item.targetSessionId === targetSessionId && item.id === id),
  );
  if (modulePersistRetryQueue.length !== prevLen) {
    emitPersistRetryChange();
  }
};

const clearModulePersistRetryForSession = (sessionId?: string): void => {
  const prevLen = modulePersistRetryQueue.length;
  if (!sessionId) {
    modulePersistRetryQueue = [];
  } else {
    modulePersistRetryQueue = modulePersistRetryQueue.filter(
      (item) => item.targetSessionId !== sessionId,
    );
  }
  if (modulePersistRetryQueue.length !== prevLen) {
    emitPersistRetryChange();
  }
};

export const resetPersistRetryQueueForTests = (): void => {
  clearModulePersistRetryForSession();
};

const notifyUnmountedPersistFailureToast = (): void => {
  showGlobalToast({
    type: 'error',
    content: '对话记录保存失败，请返回 AI 助手点击「重试保存」',
    duration: 5,
  });
};

const PERSIST_PARTIAL_FAILURE_NOTICE_KEY = '保存到本地记录时部分失败';

const stripPersistWarningBlocks = (blocks: readonly AIChatBlock[]): AIChatBlock[] =>
  blocks.filter(
    (block) => !(block.kind === 'warning' && block.warnings.some((w) => w.includes(PERSIST_PARTIAL_FAILURE_NOTICE_KEY))),
  );

const appendPersistWarningBlock = (blocks: readonly AIChatBlock[]): AIChatBlock[] => [
  ...stripPersistWarningBlocks(blocks),
  {
    kind: 'warning',
    warnings: [
      '本轮内容已生成，但保存到本地记录时部分失败（已自动完成操作的撤销记录已优先保存）。可点击顶部通知条的「重试保存」。',
    ],
  },
];

const notifyOtherAiSurfaces = (): void => {
  if (
    typeof window !== 'undefined'
    && typeof window.dispatchEvent === 'function'
    && typeof CustomEvent === 'function'
  ) {
    window.dispatchEvent(new CustomEvent(AI_SURFACE_SYNC_EVENT));
  }
};

/** 审批前置/预检错误：后端尚未流转待确认单（仍为 awaiting_approval），必须保留确认卡、用户编辑与原助手回复。 */
const PRE_TRANSITION_KEEP_CARD_ERROR_CODES = new Set([
  'version_conflict',
  'version_check_failed',
  'error',
  'tool_error',
  'sqlite_busy',
  'unexpected_needs_approval',
  'invalid_input',
  'invalid_modified_args',
  'missing-run',
  'missing-tool-calls',
  'missing-api-key',
  'missing-base-url',
  'invalid-base-url',
  'unsafe-base-url',
  'missing-model',
  'unsupported_agent_step',
  'SESSION_BUSY',
  'concurrent_resume',
  'lease_busy',
  'EXTERNAL_WRITE_LEASE_ACTIVE',
  'unknown',
  'unavailable',
  'missing_pending_run_repo',
]);

/** 去除历史记录中紧邻重复的同文本用户消息及与本轮输入完全相同的尾随用户消息（A-FE-07）。 */
const dedupeAdjacentUserHistoryEntries = (
  entries: Array<{ role: 'user' | 'assistant'; content: string; createdAt?: string }>,
  currentText: string,
): Array<{ role: 'user' | 'assistant'; content: string; createdAt?: string }> => {
  const deduped: Array<{ role: 'user' | 'assistant'; content: string; createdAt?: string }> = [];
  for (const entry of entries) {
    const prev = deduped[deduped.length - 1];
    if (
      prev
      && prev.role === 'user'
      && entry.role === 'user'
      && prev.content.trim() === entry.content.trim()
    ) {
      deduped[deduped.length - 1] = entry;
      continue;
    }
    deduped.push(entry);
  }
  const normalizedCurrent = currentText.trim();
  while (deduped.length > 0) {
    const tail = deduped[deduped.length - 1];
    if (tail && tail.role === 'user' && tail.content.trim() === normalizedCurrent) {
      deduped.pop();
      continue;
    }
    break;
  }
  return deduped;
};

/** 已失效/已处理的审批单错误：移除陈旧确认卡并提示错误，但不覆写原助手回复内容。 */
const STALE_CARD_DROP_ONLY_ERROR_CODES = new Set([
  'not_found',
  'expired',
  'already_resolved',
  'invalid_checkpoint',
]);

const finalizeCancelledProcessBlocks = (
  blocks: readonly AIChatBlock[],
  stoppedAtIso: string,
): AIChatBlock[] =>
  blocks
    .filter((block) => block.kind !== 'text')
    .map((block): AIChatBlock => {
      if (block.kind !== 'tool-call') {
        return block;
      }
      return {
        ...block,
        toolCalls: block.toolCalls.map((call) => (
          call.status === 'running'
            ? {
                ...call,
                status: 'blocked' as const,
                finishedAt: call.finishedAt ?? stoppedAtIso,
                errorMessage: call.errorMessage || '已手动停止',
              }
            : call
        )),
      };
    });

const NON_PROCESS_PRESERVED_KINDS = new Set<AIChatBlock['kind']>([
  'export-artifact',
  'analysis-summary',
  'citations',
  'reflection-letter',
  'warning',
]);

const getBlockDedupKey = (block: AIChatBlock): string | null => {
  switch (block.kind) {
    case 'export-artifact':
      return block.artifact.artifactId ? `export-artifact:${block.artifact.artifactId}` : null;
    case 'analysis-summary':
      return `analysis-summary:${block.title}:${block.summary}`;
    case 'citations':
      return `citations:${block.citations.map((c) => c.evidenceId || c.sourceId).join('|')}`;
    case 'reflection-letter':
      return `reflection-letter:${block.letterId}`;
    case 'warning':
      return `warning:${block.warnings.join('|')}`;
    default:
      return null;
  }
};

const appendWarningPreservingExisting = (
  blocks: readonly AIChatBlock[],
  warningText: string,
): AIChatBlock[] => {
  const normalized = warningText.trim();
  if (!normalized) {
    return [...blocks];
  }
  const alreadyPresent = blocks.some(
    (block) => block.kind === 'warning' && block.warnings.some((item) => item.trim() === normalized),
  );
  if (alreadyPresent) {
    return [...blocks];
  }
  return [...blocks, { kind: 'warning', warnings: [normalized] }];
};

const extractStepsFromBlocks = (blocks: readonly AIChatBlock[]): AIToolCallTrace[] => {
  const steps: AIToolCallTrace[] = [];
  for (const block of blocks) {
    if (block.kind === 'tool-call') {
      steps.push(...block.toolCalls);
    }
  }
  return steps;
};

const extractThinkingFromBlocks = (blocks: readonly AIChatBlock[]): string =>
  blocks
    .filter((block): block is Extract<AIChatBlock, { kind: 'thinking' }> => block.kind === 'thinking')
    .map((block) => block.text)
    .join('\n\n');

const mergeResumeStreamBlocks = (
  preBlocks: readonly AIChatBlock[],
  streamBlocks: readonly AIChatBlock[],
): AIChatBlock[] => {
  if (preBlocks.length === 0) {
    return [...streamBlocks];
  }
  const streamedToolIds = new Set<string>();
  const streamedThinkingSteps = new Set<number>();
  const streamedUnsteppedThinkingTexts = new Set<string>();
  const streamedNonProcessKeys = new Set<string>();
  for (const block of streamBlocks) {
    if (block.kind === 'tool-call') {
      for (const call of block.toolCalls) {
        streamedToolIds.add(call.id);
      }
    } else if (block.kind === 'thinking') {
      // STR-11: 按 step（无 step 时按文本）去重，避免审批续跑重复显示同一步思考。
      if (typeof block.step === 'number' && Number.isFinite(block.step)) {
        streamedThinkingSteps.add(block.step);
      } else {
        streamedUnsteppedThinkingTexts.add(block.text.trim());
      }
    } else if (NON_PROCESS_PRESERVED_KINDS.has(block.kind)) {
      const key = getBlockDedupKey(block);
      if (key) {
        streamedNonProcessKeys.add(key);
      }
    }
  }
  const preservedPreBlocks: AIChatBlock[] = [];
  for (const block of preBlocks) {
    if (block.kind === 'thinking') {
      if (typeof block.step === 'number' && Number.isFinite(block.step)) {
        if (!streamedThinkingSteps.has(block.step)) {
          preservedPreBlocks.push(block);
        }
      } else if (!streamedUnsteppedThinkingTexts.has(block.text.trim())) {
        preservedPreBlocks.push(block);
      }
    } else if (block.kind === 'tool-call') {
      const remainingCalls = block.toolCalls.filter((call) => !streamedToolIds.has(call.id));
      if (remainingCalls.length > 0) {
        preservedPreBlocks.push({ ...block, toolCalls: remainingCalls });
      }
    } else if (NON_PROCESS_PRESERVED_KINDS.has(block.kind)) {
      // STR-10: 审批恢复流式与取消收尾保留全部既有非过程块（导出成果/分析摘要/引用/反思信/提示）。
      const key = getBlockDedupKey(block);
      if (!key || !streamedNonProcessKeys.has(key)) {
        if (key) {
          streamedNonProcessKeys.add(key);
        }
        preservedPreBlocks.push(block);
      }
    }
  }
  return [...preservedPreBlocks, ...streamBlocks];
};

const appendExportArtifactBlocksFromTrace = (
  blocks: readonly AIChatBlock[],
  toolTrace: readonly AgentToolTraceItem[] | undefined,
): AIChatBlock[] => {
  if (!Array.isArray(toolTrace) || toolTrace.length === 0) {
    return [...blocks];
  }
  const seenIds = new Set<string>();
  for (const block of blocks) {
    if (block.kind === 'export-artifact' && block.artifact.artifactId) {
      seenIds.add(block.artifact.artifactId);
    }
  }
  const extras: AIChatBlock[] = [];
  for (const item of toolTrace) {
    const artifact = item?.exportArtifact;
    const artifactId = typeof artifact?.artifactId === 'string' ? artifact.artifactId.trim() : '';
    if (item?.status !== 'succeeded' || !artifact || !artifactId || seenIds.has(artifactId)) {
      continue;
    }
    seenIds.add(artifactId);
    extras.push({ kind: 'export-artifact', artifact });
  }
  return extras.length > 0 ? [...blocks, ...extras] : [...blocks];
};

const preserveEarlierNonProcessBlocks = (
  previousBlocks: readonly AIChatBlock[] | undefined,
  nextBlocks: readonly AIChatBlock[],
): AIChatBlock[] => {
  if (!Array.isArray(previousBlocks) || previousBlocks.length === 0) {
    return [...nextBlocks];
  }
  const nextKeys = new Set<string>();
  for (const block of nextBlocks) {
    if (NON_PROCESS_PRESERVED_KINDS.has(block.kind)) {
      const key = getBlockDedupKey(block);
      if (key) {
        nextKeys.add(key);
      }
    }
  }
  const preserved: AIChatBlock[] = [];
  for (const block of previousBlocks) {
    if (!NON_PROCESS_PRESERVED_KINDS.has(block.kind)) {
      continue;
    }
    const key = getBlockDedupKey(block);
    if (!key || !nextKeys.has(key)) {
      if (key) {
        nextKeys.add(key);
      }
      preserved.push(block);
    }
  }
  return preserved.length > 0 ? [...preserved, ...nextBlocks] : [...nextBlocks];
};

const replaceMessagesInPlace = (
  current: readonly AIChatMessage[],
  targetIds: readonly string[],
  replacements: readonly AIChatMessage[],
): AIChatMessage[] => {
  const idSet = new Set(targetIds);
  const firstIdx = current.findIndex((msg) => idSet.has(msg.id));
  const filtered = current.filter((msg) => !idSet.has(msg.id));
  if (firstIdx < 0 || firstIdx >= filtered.length) {
    return [...filtered, ...replacements];
  }
  return [
    ...filtered.slice(0, firstIdx),
    ...replacements,
    ...filtered.slice(firstIdx),
  ];
};

const findRetryTargetByAssistantId = (
  messages: readonly AIChatMessage[],
  assistantMessageId: string,
): { userMessage: AIChatMessage; assistantMessage: AIChatMessage } | undefined => {
  const assistantIdx = messages.findIndex(
    (msg) => msg.id === assistantMessageId && msg.role === 'assistant',
  );
  if (assistantIdx < 1) {
    return undefined;
  }
  const assistantMessage = messages[assistantIdx]!;
  for (let idx = assistantIdx - 1; idx >= 0; idx -= 1) {
    const candidate = messages[idx]!;
    if (candidate.role === 'user' && Boolean(candidate.contextExcluded) === Boolean(assistantMessage.contextExcluded)) {
      return { userMessage: candidate, assistantMessage };
    }
  }
  return undefined;
};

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
  const parsedBaseMs = Date.parse(nowIso);
  const baseMs = Number.isFinite(parsedBaseMs) ? parsedBaseMs : Date.now();
  let undoSeq = 0;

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

    const itemIso = new Date(baseMs + undoSeq).toISOString();
    undoSeq += 1;

    const rawSummary = (
      item.resultSummary
      || item.argumentSummary
      || formatToolDisplayName(item.toolName)
    ).trim();
    const summary = redactSensitiveText(rawSummary) || formatToolDisplayName(item.toolName);
    const execution: AIActionExecution = {
      id: executionId,
      proposalId: `agent-call:${item.toolCallId}`,
      sessionId: meta.sessionId,
      ...(meta.messageId ? { messageId: meta.messageId } : {}),
      runId: meta.runId,
      executedAt: itemIso,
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
      executedAt: itemIso,
    });
  }

  return { executions, undoableActions };
};

const buildBackendCancelledTurn = (
  userMessage: AIChatMessage,
  assistantMessage: AIChatMessage,
  sessionId: string,
  executions: AIActionExecution[] = [],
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
    executions,
    cancelled: true,
  };
};

/**
 * 统一 Agent 回合执行器（Store 3）：
 * - 收口 run / resume / cancel 三条路径至单一 chatBusy 互斥锁与共享流式泵；
 * - resume 审批阶段完整订阅流式增量、支持中途停止、保留 clarify_required 澄清单及原始消息元数据。
 */
export function useAgentTurnRunner(options: UseAgentTurnRunnerOptions) {
  const [state, dispatch] = useReducer(turnRunnerReducer, undefined, () => {
    const initialRetryMeta = getPersistRetryMeta();
    return {
      chatBusy: false,
      isCancelling: false,
      clarificationBusy: false,
      chatPersistWarning: initialRetryMeta.warning,
      persistRetryCount: initialRetryMeta.count,
      persistRetrySessionIds: initialRetryMeta.sessionIds,
      retryingPersist: false,
    };
  });

  const latestRef = useRef(options);
  useLayoutEffect(() => {
    latestRef.current = options;
  });

  const defaultOwnerIdRef = useRef<string>(
    `turn-runner:${nextTurnRunnerOwnerSeq++}:${Math.random().toString(36).slice(2, 8)}`,
  );

  const runtimeRef = useRef<{
    mounted: boolean;
    chatBusy: boolean;
    cancelling: boolean;
    generation: number;
    sessionEpoch: number;
    cancelResumeRefreshTimer: number | null;
    cancelResumeRefreshSeq: number;
    activeExecution: ActiveExecutionHandle | null;
    adoptedRun: { sessionId: string; runId: string; unsubscribe: () => void } | null;
    clearingContext: boolean;
    clarificationSubmitting: boolean;
    retryingPersist: boolean;
    incognitoAssistantMessageIds: Set<string>;
  }>({
    mounted: true,
    chatBusy: false,
    cancelling: false,
    generation: 0,
    sessionEpoch: 0,
    cancelResumeRefreshTimer: null,
    cancelResumeRefreshSeq: 0,
    activeExecution: null,
    adoptedRun: null,
    clearingContext: false,
    clarificationSubmitting: false,
    retryingPersist: false,
    incognitoAssistantMessageIds: new Set(),
  });

  const cancelPendingCancelResumeRefresh = useCallback(() => {
    const rt = runtimeRef.current;
    if (rt.cancelResumeRefreshTimer !== null) {
      window.clearTimeout(rt.cancelResumeRefreshTimer);
      rt.cancelResumeRefreshTimer = null;
    }
    rt.cancelResumeRefreshSeq += 1;
  }, []);

  const invalidateCancelResumeRefresh = useCallback(() => {
    runtimeRef.current.sessionEpoch += 1;
    cancelPendingCancelResumeRefresh();
  }, [cancelPendingCancelResumeRefresh]);

  const activeSessionId = options.sessionStore.chatSession.id;
  const activeIncognito = options.sessionStore.incognito;
  const effectiveOwnerId = options.ownerId ?? defaultOwnerIdRef.current;
  const getExternalBusySnapshot = useCallback(
    () => {
      if (activeIncognito || !isSessionBusyElsewhere(activeSessionId, effectiveOwnerId)) {
        return false;
      }
      const existing = getActiveRun(activeSessionId);
      if (!existing) {
        return true;
      }
      return mountedTurnRunnerOwnerIds.has(existing.ownerSurfaceId)
        && existing.ownerSurfaceId !== effectiveOwnerId;
    },
    [activeIncognito, activeSessionId, effectiveOwnerId],
  );
  const externalSessionBusy = useSyncExternalStore(
    subscribeSessionBusy,
    getExternalBusySnapshot,
    () => false,
  );
  const isAnySurfaceBusyForSession = useCallback(
    (sessionId: string): boolean => isSessionBusyAny(sessionId),
    [],
  );
  const prevSessionBindingRef = useRef<{ sessionId: string; incognito: boolean }>({
    sessionId: activeSessionId,
    incognito: activeIncognito,
  });

  useEffect(() => {
    const prev = prevSessionBindingRef.current;
    if (prev.sessionId !== activeSessionId || prev.incognito !== activeIncognito) {
      prevSessionBindingRef.current = {
        sessionId: activeSessionId,
        incognito: activeIncognito,
      };
      invalidateCancelResumeRefresh();
    }
  }, [activeIncognito, activeSessionId, invalidateCancelResumeRefresh]);

  // STR-17: 登记当前已挂载的 ownerId，确保卸载后重挂载的同会话表面可安全接管，双表面并发挂载时保持互斥。
  useEffect(() => {
    mountedTurnRunnerOwnerIds.add(effectiveOwnerId);
    return () => {
      mountedTurnRunnerOwnerIds.delete(effectiveOwnerId);
    };
  }, [effectiveOwnerId]);

  // STR-17 / STR-18: 重新挂载或切回同一 sessionId 时接管活跃运行并回放实时流与停止按钮。
  useEffect(() => {
    const rt = runtimeRef.current;
    const detachAdopted = () => {
      if (rt.adoptedRun) {
        rt.adoptedRun.unsubscribe();
        rt.adoptedRun = null;
      }
    };

    const existing = getActiveRun(activeSessionId);
    const ownerStillMountedElsewhere =
      Boolean(existing)
      && existing!.ownerSurfaceId !== effectiveOwnerId
      && mountedTurnRunnerOwnerIds.has(existing!.ownerSurfaceId);
    if (!existing || existing.runId === rt.activeExecution?.runId || ownerStillMountedElsewhere) {
      if (rt.adoptedRun && (!existing || rt.adoptedRun.sessionId !== activeSessionId)) {
        detachAdopted();
        if (!rt.activeExecution) {
          rt.chatBusy = false;
          rt.cancelling = false;
          dispatch({ type: 'SET_CANCELLING', cancelling: false });
          dispatch({ type: 'SET_BUSY', busy: false });
        }
      }
      return undefined;
    }

    if (rt.adoptedRun?.runId === existing.runId && rt.adoptedRun.sessionId === activeSessionId) {
      return undefined;
    }

    detachAdopted();
    transferActiveRunOwner(activeSessionId, effectiveOwnerId, existing.runId);
    rt.chatBusy = true;
    rt.cancelling = existing.isCancelling;
    dispatch({ type: 'SET_BUSY', busy: true });
    dispatch({ type: 'SET_CANCELLING', cancelling: existing.isCancelling });

    const unsubscribe = attachRunSubscriber(
      activeSessionId,
      (entry, event) => {
        if (!rt.mounted) {
          return;
        }
        const liveSnap = latestRef.current.sessionStore.getSnapshot();
        if (liveSnap.chatSession.id !== entry.sessionId) {
          return;
        }
        if (event === 'completed') {
          const completion = entry.completion;
          const targetId = completion?.assistantMessage?.id ?? entry.assistantMessageId;
          if (targetId) {
            const elapsedMs = Math.max(0, Date.now() - entry.startedAtMs);
            latestRef.current.sessionStore.updateMessages(
              (current) => {
                if (completion?.assistantMessage) {
                  const finalMsg: AIChatMessage = {
                    ...completion.assistantMessage,
                    streamStatus: undefined,
                    replacedFinalReply: undefined,
                  } as AIChatMessage;
                  const exists = current.some((msg) => msg.id === targetId);
                  return exists
                    ? current.map((msg) => (msg.id === targetId ? finalMsg : msg))
                    : [...current, finalMsg];
                }
                return current.map((msg) => (
                  msg.id === targetId && msg.status === 'streaming'
                    ? ({
                        ...msg,
                        status: completion?.status ?? 'complete',
                        text: completion?.text ?? (entry.snapshot.text || msg.text),
                        blocks: completion?.blocks
                          ?? (entry.snapshot.blocks.length > 0 ? entry.snapshot.blocks : msg.blocks),
                        streamStatus: undefined,
                        replacedFinalReply: undefined,
                        durationMs: completion?.durationMs ?? Math.max(msg.durationMs ?? 0, elapsedMs),
                        ...(completion?.errorMessage ? { errorMessage: completion.errorMessage } : {}),
                      } as AIChatMessage)
                    : msg
                ));
              },
              true,
            );
          }
          if (entry.isIncognito && completion) {
            if (completion.pendingRun) {
              latestRef.current.approvalStore.upsertPendingRun(completion.pendingRun, true);
              if (latestRef.current.defaultInspectorOpen !== false) {
                latestRef.current.sessionStore.openInspector({ tab: 'actions' });
              }
            } else if (completion.clearPendingRunId) {
              latestRef.current.approvalStore.removePendingRun(completion.clearPendingRunId);
            }
            if (completion.clarification) {
              const curClarifications = latestRef.current.sessionStore.getSnapshot().state.clarifications;
              latestRef.current.sessionStore.applyClarifications(
                mergeChatClarificationStates(curClarifications, [completion.clarification]),
              );
            }
            if (completion.executions && completion.executions.length > 0) {
              latestRef.current.sessionStore.prependExecutions(completion.executions, false);
            }
            if (completion.undoableActions && completion.undoableActions.length > 0) {
              latestRef.current.approvalStore.enqueueUndoableActions(completion.undoableActions);
            }
          }
          detachAdopted();
          if (!rt.activeExecution) {
            rt.chatBusy = false;
            rt.cancelling = false;
            dispatch({ type: 'SET_CANCELLING', cancelling: false });
            dispatch({ type: 'SET_BUSY', busy: false });
          }
          if (!entry.isIncognito) {
            void latestRef.current.sessionStore.syncCurrentSurfaceSession();
            void latestRef.current.sessionStore.refreshSessionsAndExecutions();
          }
          return;
        }

        rt.chatBusy = true;
        rt.cancelling = entry.isCancelling;
        dispatch({ type: 'SET_BUSY', busy: true });
        dispatch({ type: 'SET_CANCELLING', cancelling: entry.isCancelling });

        const targetAssistantId = entry.assistantMessageId;
        if (targetAssistantId) {
          const elapsedMs = Math.max(0, Date.now() - entry.startedAtMs);
          const replacedFlag = entry.snapshot.replacedFinalReply === true ? true : undefined;
          latestRef.current.sessionStore.updateMessages(
            (current) => {
              const exists = current.some((msg) => msg.id === targetAssistantId);
              const nextBlocks = entry.snapshot.blocks.length > 0
                ? entry.snapshot.blocks
                : [{ kind: 'text' as const, text: entry.snapshot.text }];
              if (exists) {
                return current.map((msg) => (
                  msg.id === targetAssistantId
                    ? ({
                        ...msg,
                        status: 'streaming',
                        text: entry.snapshot.text,
                        blocks: nextBlocks,
                        streamStatus: entry.snapshot.statusText || undefined,
                        replacedFinalReply: replacedFlag,
                        durationMs: Math.max(msg.durationMs ?? 0, elapsedMs),
                      } as AIChatMessage)
                    : msg
                ));
              }
              return [
                ...current,
                {
                  id: targetAssistantId,
                  sessionId: entry.sessionId,
                  role: 'assistant',
                  createdAt: new Date(entry.startedAtMs).toISOString(),
                  status: 'streaming',
                  text: entry.snapshot.text,
                  blocks: nextBlocks,
                  streamStatus: entry.snapshot.statusText || undefined,
                  replacedFinalReply: replacedFlag,
                  durationMs: elapsedMs,
                } as AIChatMessage,
              ];
            },
            true,
          );
        }
      },
      { replayCurrent: true },
    );

    rt.adoptedRun = {
      sessionId: activeSessionId,
      runId: existing.runId,
      unsubscribe,
    };

    return () => {
      detachAdopted();
    };
  }, [activeSessionId, effectiveOwnerId]);

  useEffect(() => {
    const rt = runtimeRef.current;
    rt.mounted = true;
    return () => {
      rt.mounted = false;
      invalidateCancelResumeRefresh();
      if (rt.adoptedRun) {
        rt.adoptedRun.unsubscribe();
        rt.adoptedRun = null;
      }
      const active = rt.activeExecution;
      // STR-17 / STR-18: 无论常规或无痕会话，卸载时均保留活跃运行在 aiActiveRunRegistry 内，
      // 不提前退订流也不清泵定时器，确保离开期间快照持续更新、返回时无缝续接。
      // 无痕模式离开时弹出温和提醒，不再静默丢弃当前内容。
      if (active && !active.cancelled && !active.settled && active.isIncognito) {
        showGlobalToast({
          type: 'info',
          content: '无痕对话仍在后台进行，返回即可继续查看或停止。',
          duration: 4,
        });
      }
    };
  }, [invalidateCancelResumeRefresh]);

  const anyTurnBusy = state.chatBusy || state.clarificationBusy;
  const prevAnyTurnBusyRef = useRef(anyTurnBusy);
  useEffect(() => {
    const wasBusy = prevAnyTurnBusyRef.current;
    prevAnyTurnBusyRef.current = anyTurnBusy;
    if (wasBusy && !anyTurnBusy) {
      latestRef.current.sessionStore.onTurnSettled?.();
    }
  }, [anyTurnBusy]);

  const syncPersistWarningState = useCallback(() => {
    if (runtimeRef.current.mounted) {
      const meta = getPersistRetryMeta();
      dispatch({ type: 'SET_PERSIST_RETRY_META', ...meta });
    }
  }, []);

  useEffect(() => {
    const listener = () => {
      syncPersistWarningState();
    };
    modulePersistRetryListeners.add(listener);
    syncPersistWarningState();
    return () => {
      modulePersistRetryListeners.delete(listener);
    };
  }, [syncPersistWarningState]);

  const enqueuePersistRetry = useCallback((entry: PersistRetryEntry) => {
    upsertModulePersistRetry(entry);
  }, []);

  const removePersistRetry = useCallback((targetSessionId: string, id: string) => {
    removeModulePersistRetry(targetSessionId, id);
  }, []);

  const clearPersistRetryForSession = useCallback((sessionId?: string) => {
    clearModulePersistRetryForSession(sessionId);
  }, []);

  const enqueueUndoneExecutionRetry = useCallback((execution: AIActionExecution) => {
    const targetSessionId = execution.sessionId?.trim() ?? '';
    if (!targetSessionId || isIncognitoChatSessionId(targetSessionId)) {
      return;
    }
    const matchedSession = latestRef.current.sessionStore.sessions.find(
      (item) => item.id === targetSessionId,
    );
    upsertModulePersistRetry({
      kind: 'execution-only',
      id: `undone:${execution.id}`,
      targetSessionId,
      ...(matchedSession?.title ? { sessionTitle: matchedSession.title } : {}),
      executions: [execution],
      preserveUndone: true,
    });
  }, []);

  const syncUndoneExecutionInPersistRetry = useCallback((execution: AIActionExecution) => {
    const undoneAt = execution.undoneAt ?? new Date().toISOString();
    let updated = false;
    modulePersistRetryQueue = modulePersistRetryQueue.map((entry) => {
      if (!entry.executions.some((item) => item.id === execution.id)) {
        return entry;
      }
      updated = true;
      return {
        ...entry,
        executions: entry.executions.map((item) => (
          item.id === execution.id
            ? { ...item, undoAvailable: false, undoneAt }
            : item
        )),
      };
    });
    if (updated) {
      emitPersistRetryChange();
    }
  }, []);

  const reconcileExecutionsWithUndone = useCallback(async (
    targetSessionId: string,
    executions: AIActionExecution[],
    cur: UseAgentTurnRunnerOptions,
  ): Promise<{
    reconciledExecutions: AIActionExecution[];
    dbUndoneIds: Set<string>;
  }> => {
    if (executions.length === 0) {
      return { reconciledExecutions: executions, dbUndoneIds: new Set() };
    }
    const snap = cur.sessionStore.getSnapshot();
    const dbExecutions =
      typeof aiChatRepository.readExecutions === 'function'
        ? await aiChatRepository.readExecutions(targetSessionId).catch(() => [] as AIActionExecution[])
        : ([] as AIActionExecution[]);

    const dbUndoneById = new Map<string, AIActionExecution>();
    for (const rec of dbExecutions) {
      if (rec && (rec.undoneAt || rec.undoAvailable === false)) {
        dbUndoneById.set(rec.id, rec);
      }
    }

    const undoneById = new Map<string, AIActionExecution>(dbUndoneById);
    for (const rec of [...snap.state.executions, ...snap.state.persistedExecutions]) {
      if (rec && (rec.undoneAt || rec.undoAvailable === false) && !undoneById.has(rec.id)) {
        undoneById.set(rec.id, rec);
      }
    }

    const reconciledExecutions = executions.map((exec) => {
      const undoneRec = undoneById.get(exec.id);
      if (!undoneRec) {
        return exec;
      }
      return {
        ...exec,
        undoAvailable: false,
        undoneAt: undoneRec.undoneAt ?? exec.undoneAt ?? new Date().toISOString(),
      };
    });

    return {
      reconciledExecutions,
      dbUndoneIds: new Set(dbUndoneById.keys()),
    };
  }, []);

  const persistTurnEntry = useCallback(async (entry: TurnPersistRetryEntry) => {
    const cleanAssistantBlocks = stripPersistWarningBlocks(entry.assistantMessage.blocks);
    const cleanAssistantMessage: AIChatMessage = {
      ...entry.assistantMessage,
      sessionId: entry.targetSessionId,
      blocks: cleanAssistantBlocks,
    };
    const userMessage: AIChatMessage = {
      ...entry.userMessage,
      sessionId: entry.targetSessionId,
    };
    const executions: AIActionExecution[] = entry.executions.map((execution) => ({
      ...execution,
      sessionId: execution.sessionId || entry.targetSessionId,
    }));

    // 绝对禁写防线：任何无痕会话 ID 绝不允许落库或进入重试保存队列。
    if (isIncognitoChatSessionId(entry.targetSessionId)) {
      removePersistRetry(entry.targetSessionId, entry.id);
      return {
        userMessage,
        assistantMessage: cleanAssistantMessage,
        executions,
      };
    }

    const cur = latestRef.current;
    return cur.sessionStore.runSerializedSessionWrite(entry.targetSessionId, async () => {
      const rt = runtimeRef.current;
      if (cur.sessionStore.isSessionDeletingOrDeleted(entry.targetSessionId)) {
        removePersistRetry(entry.targetSessionId, entry.id);
        return {
          userMessage,
          assistantMessage: cleanAssistantMessage,
          executions,
        };
      }

      let persistedSession: AIChatSession | undefined;
      let readSessionsFailed = false;
      if (typeof aiChatRepository.readSessions === 'function') {
        try {
          const allSessions = await aiChatRepository.readSessions();
          persistedSession = Array.isArray(allSessions)
            ? allSessions.find((item) => item.id === entry.targetSessionId)
            : undefined;
        } catch {
          readSessionsFailed = true;
        }
      }

      if (readSessionsFailed) {
        // A-FE-15: 瞬时读库失败不得回退陈旧 entry.session 覆盖终态，直接入重试队列。
        enqueuePersistRetry(entry);
        if (!rt.mounted) {
          notifyUnmountedPersistFailureToast();
        }
        return {
          userMessage,
          assistantMessage: {
            ...cleanAssistantMessage,
            blocks: appendPersistWarningBlock(cleanAssistantBlocks),
          },
          executions,
          persistFailures: ['读取会话状态失败，已暂存待重试保存'],
        };
      }

      if (persistedSession?.archivedAt) {
        removePersistRetry(entry.targetSessionId, entry.id);
        return {
          userMessage,
          assistantMessage: cleanAssistantMessage,
          executions,
        };
      }

      const liveClearedAt =
        cur.sessionStore.getSnapshot().state.activeSession?.id === entry.targetSessionId
          ? cur.sessionStore.getSnapshot().state.activeSession?.contextClearedAt
          : undefined;
      const latestClearedAt = [persistedSession?.contextClearedAt, liveClearedAt]
        .filter((item): item is string => typeof item === 'string' && item.length > 0)
        .sort()
        .pop();
      const shouldMarkExcluded = Boolean(
        latestClearedAt && latestClearedAt >= userMessage.createdAt,
      );
      const effectiveUserMessage: AIChatMessage = shouldMarkExcluded
        ? { ...userMessage, contextExcluded: true }
        : userMessage;
      const effectiveAssistantMessage: AIChatMessage = shouldMarkExcluded
        ? { ...cleanAssistantMessage, contextExcluded: true }
        : cleanAssistantMessage;

      const autoTitle = shouldDeriveConversationTitle(persistedSession ?? entry.session)
        ? deriveConversationTitle(effectiveUserMessage.text ?? '')
        : undefined;
      const persistFailures: string[] = [];
      const describeError = (error: unknown): string =>
        toUserFriendlyErrorMessage(error, '未知原因');

      const { reconciledExecutions, dbUndoneIds } = await reconcileExecutionsWithUndone(
        entry.targetSessionId,
        executions,
        cur,
      );

      for (const execution of reconciledExecutions) {
        if (dbUndoneIds.has(execution.id)) {
          continue;
        }
        try {
          await aiChatRepository.saveExecution(execution);
        } catch (error) {
          persistFailures.push(`执行记录「${execution.resultSummary}」保存失败：${describeError(error)}`);
        }
      }
      try {
        await aiChatRepository.appendMessage(effectiveUserMessage);
        await aiChatRepository.appendMessage(effectiveAssistantMessage);
      } catch (error) {
        persistFailures.push(`对话消息保存失败：${describeError(error)}`);
      }
      try {
        const persistedRuntimeSettings: AIModelRuntimeSettings =
          effectiveAssistantMessage.status === 'failed'
          && entry.runtimeSettings.modelSource !== 'session-override'
            ? {
                ...entry.runtimeSettings,
                modelSource: 'global',
                providerPreset: entry.providerPresetId,
              }
            : entry.runtimeSettings;
        await cur.sessionStore.persistSessionPatch({
          ...(autoTitle ? { title: autoTitle } : {}),
          runtimeSettings: persistedRuntimeSettings,
          toolState: entry.toolState,
          activeDate: entry.activeDate,
          ...(entry.clarifications && entry.clarifications.length > 0
            ? { clarifications: entry.clarifications }
            : {}),
        }, {
          baseSession: persistedSession ?? entry.session,
          allowCrossSessionPersist: true,
          alreadySerialized: true,
          preferLiveSettings: true,
        });
      } catch (error) {
        persistFailures.push(`会话状态保存失败：${describeError(error)}`);
      }

      if (rt.mounted) {
        cur.sessionStore.emitSurfaceSync();
      } else {
        notifyOtherAiSurfaces();
      }

      if (persistFailures.length > 0) {
        // AI-032: 卸载后同样入模块级重试队列，并弹全局提示提醒用户返回重试。
        enqueuePersistRetry({
          ...entry,
          userMessage: effectiveUserMessage,
          assistantMessage: effectiveAssistantMessage,
          executions: reconciledExecutions,
        });
        if (!rt.mounted) {
          notifyUnmountedPersistFailureToast();
        }
        return {
          userMessage: effectiveUserMessage,
          assistantMessage: {
            ...effectiveAssistantMessage,
            blocks: appendPersistWarningBlock(cleanAssistantBlocks),
          },
          executions: reconciledExecutions,
          persistFailures,
        };
      }

      removePersistRetry(entry.targetSessionId, entry.id);
      if (rt.mounted) {
        void cur.sessionStore.refreshSessionsAndExecutions();
      }
      return {
        userMessage: effectiveUserMessage,
        assistantMessage: effectiveAssistantMessage,
        executions: reconciledExecutions,
      };
    });
  }, [enqueuePersistRetry, reconcileExecutionsWithUndone, removePersistRetry]);

  const persistResumePatchEntry = useCallback(async (entry: ResumePersistRetryEntry) => {
    const cleanAssistantBlocks = stripPersistWarningBlocks(entry.assistantMessage.blocks);
    const cleanAssistantMessage: AIChatMessage = {
      ...entry.assistantMessage,
      sessionId: entry.targetSessionId,
      blocks: cleanAssistantBlocks,
    };
    const executions: AIActionExecution[] = entry.executions.map((execution) => ({
      ...execution,
      sessionId: execution.sessionId || entry.targetSessionId,
    }));

    if (isIncognitoChatSessionId(entry.targetSessionId)) {
      removePersistRetry(entry.targetSessionId, entry.id);
      return {
        assistantMessage: cleanAssistantMessage,
        executions,
        persistFailures: [] as string[],
      };
    }

    const cur = latestRef.current;
    return cur.sessionStore.runSerializedSessionWrite(entry.targetSessionId, async () => {
      const rt = runtimeRef.current;
      if (cur.sessionStore.isSessionDeletingOrDeleted(entry.targetSessionId)) {
        removePersistRetry(entry.targetSessionId, entry.id);
        return {
          assistantMessage: cleanAssistantMessage,
          executions,
          persistFailures: [] as string[],
        };
      }

      let persistedSession: AIChatSession | undefined;
      let readSessionsFailed = false;
      if (typeof aiChatRepository.readSessions === 'function') {
        try {
          const allSessions = await aiChatRepository.readSessions();
          persistedSession = Array.isArray(allSessions)
            ? allSessions.find((item) => item.id === entry.targetSessionId)
            : undefined;
        } catch {
          readSessionsFailed = true;
        }
        if (readSessionsFailed) {
          // A-FE-15: 读库失败时直接入重试队列，避免拿陈旧会话对象覆盖已归档或清空上下文状态。
          enqueuePersistRetry(entry);
          if (!rt.mounted) {
            notifyUnmountedPersistFailureToast();
          }
          return {
            assistantMessage: {
              ...cleanAssistantMessage,
              blocks: appendPersistWarningBlock(cleanAssistantBlocks),
            },
            executions,
            persistFailures: ['读取会话状态失败，已暂存待重试保存'],
          };
        }
        if (persistedSession?.archivedAt) {
          removePersistRetry(entry.targetSessionId, entry.id);
          return {
            assistantMessage: cleanAssistantMessage,
            executions,
            persistFailures: [] as string[],
          };
        }
      }

      const persistFailures: string[] = [];
      const describeError = (error: unknown): string =>
        toUserFriendlyErrorMessage(error, '未知原因');

      const { reconciledExecutions, dbUndoneIds } = await reconcileExecutionsWithUndone(
        entry.targetSessionId,
        executions,
        cur,
      );

      // 优先持久化可撤销执行记录（即使消息补丁暂时失败也不丢失撤销令牌）。
      for (const execution of reconciledExecutions) {
        if (dbUndoneIds.has(execution.id)) {
          continue;
        }
        try {
          await aiChatRepository.saveExecution(execution);
        } catch (error) {
          persistFailures.push(`执行记录「${execution.resultSummary}」保存失败：${describeError(error)}`);
        }
      }

      if (entry.writeMode === 'patch') {
        try {
          await aiChatRepository.patchMessage(cleanAssistantMessage.id, {
            text: cleanAssistantMessage.text,
            blocks: cleanAssistantMessage.blocks,
            status: cleanAssistantMessage.status,
            ...(cleanAssistantMessage.errorMessage
              ? { errorMessage: cleanAssistantMessage.errorMessage }
              : {}),
          });
        } catch (error) {
          persistFailures.push(`审批回复更新失败：${describeError(error)}`);
        }
      } else {
        try {
          await aiChatRepository.appendMessage(cleanAssistantMessage);
        } catch (error) {
          persistFailures.push(`审批回复保存失败：${describeError(error)}`);
        }
      }

      // AI-141: entry.session 为空时复用已查到的 persistedSession，找不到则记入 persistFailures。
      if (entry.clarifications && entry.clarifications.length > 0) {
        const clarificationBase = persistedSession ?? entry.session ?? null;
        if (!clarificationBase) {
          persistFailures.push('澄清状态保存失败：未找到对应的会话记录');
        } else {
          try {
            await cur.sessionStore.persistSessionPatch(
              { clarifications: entry.clarifications },
              {
                baseSession: clarificationBase,
                allowCrossSessionPersist: true,
                alreadySerialized: true,
                preferLiveSettings: true,
              },
            );
          } catch (error) {
            persistFailures.push(`澄清状态保存失败：${describeError(error)}`);
          }
        }
      }

      if (rt.mounted) {
        cur.sessionStore.emitSurfaceSync();
      } else {
        notifyOtherAiSurfaces();
      }
      if (persistFailures.length > 0) {
        // AI-032: 卸载后同样入模块级重试队列并弹全局提醒。
        enqueuePersistRetry({
          ...entry,
          ...(persistedSession && !entry.session ? { session: persistedSession } : {}),
          assistantMessage: cleanAssistantMessage,
          executions: reconciledExecutions,
        });
        if (!rt.mounted) {
          notifyUnmountedPersistFailureToast();
        }
        return {
          assistantMessage: {
            ...cleanAssistantMessage,
            blocks: appendPersistWarningBlock(cleanAssistantBlocks),
          },
          executions: reconciledExecutions,
          persistFailures,
        };
      }

      removePersistRetry(entry.targetSessionId, entry.id);
      if (rt.mounted) {
        void cur.sessionStore.refreshSessionsAndExecutions();
      }
      return {
        assistantMessage: cleanAssistantMessage,
        executions: reconciledExecutions,
        persistFailures,
      };
    });
  }, [enqueuePersistRetry, reconcileExecutionsWithUndone, removePersistRetry]);

  const persistChatTurnResult = useCallback(async (
    result: ChatPersistTurnBundle,
    meta?: {
      runtimeSettings?: AIModelRuntimeSettings;
      toolState?: AIAssistantDefaultToolState;
      activeDate?: string;
      providerPresetId?: AIProviderPreset;
    },
  ) => {
    const cur = latestRef.current;
    const snap = cur.sessionStore.getSnapshot();
    const baseSession = result.session ?? snap.state.activeSession ?? snap.chatSession;
    const targetSessionId = baseSession.id;
    if (
      isIncognitoChatSessionId(targetSessionId)
      || (!result.session && snap.state.incognito)
    ) {
      return {
        userMessage: { ...result.userMessage, sessionId: targetSessionId },
        assistantMessage: { ...result.assistantMessage, sessionId: targetSessionId },
        executions: result.executions ?? [],
      };
    }

    return persistTurnEntry({
      kind: 'turn',
      id: result.assistantMessage.id,
      targetSessionId,
      session: baseSession,
      runtimeSettings: meta?.runtimeSettings ?? snap.chatRuntimeSettings,
      toolState: meta?.toolState ?? snap.state.chatToolState,
      activeDate: meta?.activeDate ?? snap.effectiveActiveDate,
      providerPresetId: meta?.providerPresetId ?? cur.providerPresetId,
      userMessage: { ...result.userMessage, sessionId: targetSessionId },
      assistantMessage: { ...result.assistantMessage, sessionId: targetSessionId },
      executions: result.executions ?? [],
      ...(result.clarifications && result.clarifications.length > 0
        ? { clarifications: result.clarifications }
        : {}),
    });
  }, [persistTurnEntry]);

  const persistExecutionOnlyEntry = useCallback(async (entry: ExecutionOnlyPersistRetryEntry) => {
    const executions: AIActionExecution[] = entry.executions.map((execution) => ({
      ...execution,
      sessionId: execution.sessionId || entry.targetSessionId,
    }));
    if (isIncognitoChatSessionId(entry.targetSessionId) || executions.length === 0) {
      removePersistRetry(entry.targetSessionId, entry.id);
      return { persistFailures: [] as string[] };
    }
    const cur = latestRef.current;
    return cur.sessionStore.runSerializedSessionWrite(entry.targetSessionId, async () => {
      const rt = runtimeRef.current;
      if (cur.sessionStore.isSessionDeletingOrDeleted(entry.targetSessionId)) {
        removePersistRetry(entry.targetSessionId, entry.id);
        return { persistFailures: [] as string[] };
      }
      if (typeof aiChatRepository.readSessions === 'function') {
        let persistedSession: AIChatSession | undefined;
        try {
          const allSessions = await aiChatRepository.readSessions();
          persistedSession = Array.isArray(allSessions)
            ? allSessions.find((item) => item.id === entry.targetSessionId)
            : undefined;
        } catch {
          enqueuePersistRetry(entry);
          if (!rt.mounted) {
            notifyUnmountedPersistFailureToast();
          }
          return { persistFailures: ['读取会话状态失败，已暂存待重试保存'] };
        }
        if (persistedSession?.archivedAt) {
          removePersistRetry(entry.targetSessionId, entry.id);
          return { persistFailures: [] as string[] };
        }
      }
      const { reconciledExecutions, dbUndoneIds } = entry.preserveUndone
        ? { reconciledExecutions: executions, dbUndoneIds: new Set<string>() }
        : await reconcileExecutionsWithUndone(entry.targetSessionId, executions, cur);
      const persistFailures: string[] = [];
      for (const execution of reconciledExecutions) {
        if (dbUndoneIds.has(execution.id)) {
          continue;
        }
        try {
          await aiChatRepository.saveExecution(execution);
        } catch (error) {
          persistFailures.push(
            `执行记录「${execution.resultSummary}」保存失败：${toUserFriendlyErrorMessage(error, '未知原因')}`,
          );
        }
      }
      if (rt.mounted) {
        cur.sessionStore.emitSurfaceSync();
      } else {
        notifyOtherAiSurfaces();
      }
      if (persistFailures.length > 0) {
        enqueuePersistRetry({ ...entry, executions: reconciledExecutions });
        if (!rt.mounted) {
          notifyUnmountedPersistFailureToast();
        }
        return { persistFailures };
      }
      removePersistRetry(entry.targetSessionId, entry.id);
      if (rt.mounted) {
        void cur.sessionStore.refreshSessionsAndExecutions();
      }
      return { persistFailures };
    });
  }, [enqueuePersistRetry, reconcileExecutionsWithUndone, removePersistRetry]);

  const retryChatPersist = useCallback(async () => {
    const rt = runtimeRef.current;
    const curSnap = latestRef.current.sessionStore.getSnapshot();
    if (rt.retryingPersist || curSnap.state.incognito) {
      return;
    }
    // 清理任何意外残留的无痕条目（防线兜底），确保重试保存绝不触碰无痕会话。
    modulePersistRetryQueue = modulePersistRetryQueue.filter(
      (item) => !isIncognitoChatSessionId(item.targetSessionId),
    );
    const snapshotQueue = [...modulePersistRetryQueue];
    if (snapshotQueue.length === 0) {
      syncPersistWarningState();
      return;
    }
    rt.retryingPersist = true;
    if (rt.mounted) {
      dispatch({ type: 'SET_RETRYING_PERSIST', retrying: true });
    }
    let lastFailureReason = '';
    try {
      for (const entry of snapshotQueue) {
        if (latestRef.current.sessionStore.getSnapshot().state.incognito) {
          break;
        }
        if (entry.kind === 'execution-only') {
          const outcome = await persistExecutionOnlyEntry(entry);
          if (outcome.persistFailures.length > 0) {
            lastFailureReason = outcome.persistFailures[0] ?? '';
          }
          continue;
        }
        if (entry.kind === 'resume-patch') {
          const outcome = await persistResumePatchEntry(entry);
          if (outcome.persistFailures.length === 0 && rt.mounted) {
            const liveSnap = latestRef.current.sessionStore.getSnapshot();
            if (!liveSnap.state.incognito && liveSnap.chatSession.id === entry.targetSessionId) {
              latestRef.current.sessionStore.patchMessage(entry.assistantMessage.id, (message) => ({
                ...message,
                blocks: outcome.assistantMessage.blocks,
              }));
            }
          } else if (outcome.persistFailures.length > 0) {
            lastFailureReason = outcome.persistFailures[0] ?? '';
          }
          continue;
        }

        const outcome = await persistTurnEntry(entry);
        const failures =
          'persistFailures' in outcome && Array.isArray(outcome.persistFailures)
            ? outcome.persistFailures
            : [];
        if (failures.length === 0 && rt.mounted) {
          const liveSnap = latestRef.current.sessionStore.getSnapshot();
          if (!liveSnap.state.incognito && liveSnap.chatSession.id === entry.targetSessionId) {
            latestRef.current.sessionStore.patchMessage(entry.assistantMessage.id, (message) => ({
              ...message,
              blocks: outcome.assistantMessage.blocks,
            }));
          }
        } else if (failures.length > 0) {
          lastFailureReason = failures[0] ?? '';
        }
      }
    } finally {
      rt.retryingPersist = false;
      if (rt.mounted) {
        dispatch({ type: 'SET_RETRYING_PERSIST', retrying: false });
      }
      syncPersistWarningState();
      const remaining = getPersistRetryMeta();
      if (rt.mounted) {
        if (remaining.count === 0) {
          latestRef.current.onWriteFeedback({
            type: 'success',
            text: '待保存记录已全部保存成功',
          });
          showGlobalToast({
            type: 'success',
            content: '已重试保存全部对话记录',
            duration: 2,
          });
        } else {
          const friendlyReason = lastFailureReason
            ? toUserFriendlyErrorMessage(lastFailureReason, '')
            : '';
          latestRef.current.onWriteFeedback({
            type: 'error',
            text: `仍有 ${remaining.count} 条记录保存失败${friendlyReason ? `（${friendlyReason}）` : ''}，可稍后再次重试`,
          });
        }
      }
    }
  }, [persistExecutionOnlyEntry, persistResumePatchEntry, persistTurnEntry, syncPersistWarningState]);

  /** 发起一轮新的 Agent 对话（获取单一 chatBusy 锁，支持真流式与中途停止）。 */
  const sendMessage = useCallback(async (
    overrideText?: string,
    sendOptions?: AIChatSendMessageOptions & {
      fromComposer?: boolean;
      preserveComposerDraft?: boolean;
      ignoreActiveQuickMode?: boolean;
      allowDuringClarificationSubmit?: boolean;
      initialClarifications?: AIClarificationState[];
      attachedRefs?: AIAttachedLocalRef[];
      supersedePendingApprovals?: boolean;
      regenerateFromMessageId?: string;
      onRestoreAttachments?: () => void;
      onFollowUpOutcome?: (outcome: 'completed' | 'failed' | 'cancelled') => void;
      replaceRetryTarget?: {
        userMessage: AIChatMessage;
        assistantMessage: AIChatMessage;
      };
    },
  ) => {
    const rt = runtimeRef.current;
    const cur = latestRef.current;
    const snap = cur.sessionStore.getSnapshot();
    const rawText = typeof overrideText === 'string' ? overrideText : snap.state.composerText;
    const text = rawText.trim();
    const activeChatId = snap.chatSession.id;
    const isIncognitoTurn = snap.state.incognito || isIncognitoChatSessionId(activeChatId);
    const ownerId = cur.ownerId ?? defaultOwnerIdRef.current;
    if (
      !text
      || rt.chatBusy
      || rt.cancelling
      || rt.activeExecution
      || rt.clearingContext
      || isSessionUndoBusy(activeChatId)
      || isOwnerUndoBusy(ownerId)
      || (rt.clarificationSubmitting && !sendOptions?.allowDuringClarificationSubmit)
      || (!isIncognitoTurn && isSessionBusyElsewhere(activeChatId, ownerId))
    ) {
      if (text) {
        sendOptions?.onFollowUpOutcome?.('failed');
      }
      return;
    }

    let followUpOutcome: 'completed' | 'failed' | 'cancelled' = 'completed';
    let outcomeNotified = false;
    const notifyFollowUpOutcome = (outcome: 'completed' | 'failed' | 'cancelled') => {
      if (outcomeNotified) {
        return;
      }
      outcomeNotified = true;
      sendOptions?.onFollowUpOutcome?.(outcome);
    };

    const releaseBusyLock = acquireSessionBusyLock(activeChatId, ownerId);
    let busyLockReleased = false;
    const safeReleaseBusyLock = () => {
      if (!busyLockReleased) {
        busyLockReleased = true;
        releaseBusyLock();
      }
    };
    rt.chatBusy = true;
    cancelPendingCancelResumeRefresh();
    dispatch({ type: 'SET_BUSY', busy: true });

    const replaceRetryTarget =
      sendOptions?.replaceRetryTarget
      ?? (sendOptions?.regenerateFromMessageId
        ? findRetryTargetByAssistantId(snap.state.messages, sendOptions.regenerateFromMessageId)
        : undefined);
    const turnId = `${Date.now()}:${Math.random().toString(36).slice(2, 8)}`;
    const runId = `ai-run:${turnId}`;
    const runStartedAtMs = Date.now();
    const generation = rt.generation + 1;
    rt.generation = generation;
    const optimisticId = `ai-chat-optimistic:${turnId}`;
    const canonicalUserId = replaceRetryTarget?.userMessage.id ?? `ai-chat-user:${turnId}`;
    const assistantMessageId = replaceRetryTarget?.assistantMessage.id ?? `ai-chat:${turnId}`;
    const supersedePendingApprovals = sendOptions?.supersedePendingApprovals === true;
    // STR-21: 用户确认放弃旧待确认并发新消息时，同步把本会话旧审批卡标为 superseded 留作安静凭条。
    if (supersedePendingApprovals) {
      cur.approvalStore.markRunsSuperseded(activeChatId);
    }
    const sessionSnapshot: AIChatSession = snap.state.activeSession ?? snap.chatSession;
    const capturedRuntimeSettings = snap.chatRuntimeSettings;
    const capturedToolState = snap.state.chatToolState;
    const capturedActiveDate = snap.effectiveActiveDate;
    const capturedProviderPresetId = cur.providerPresetId;
    const capturedClarifications = sendOptions?.initialClarifications ?? snap.state.clarifications;
    const capturedExistingExecutions = [
      ...snap.state.executions,
      ...snap.state.persistedExecutions,
    ];
    const userCreatedAt = replaceRetryTarget?.userMessage.createdAt ?? new Date().toISOString();
    const quickModeSnapshot = sendOptions?.quickMode ?? undefined;
    const attachedRefsSnapshot =
      Array.isArray(sendOptions?.attachedRefs) && sendOptions.attachedRefs.length > 0
        ? sendOptions.attachedRefs.slice(0, 12)
        : undefined;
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
      ...(attachedRefsSnapshot ? { attachedRefs: attachedRefsSnapshot } : {}),
    };

    // 发送时同步清空已发送草稿（单源输入文本 + 清除已发送 localStorage 草稿，无痕态不触碰 localStorage）。
    // 显式传入 fromComposer: false 或 preserveComposerDraft: true（如「存入笔记」等非输入框发起的动作）时保留用户未发送草稿与本地备份。
    const shouldClearComposer =
      sendOptions?.fromComposer === false || sendOptions?.preserveComposerDraft === true
        ? false
        : (
            typeof overrideText !== 'string'
            || sendOptions?.fromComposer === true
            || rawText === snap.state.composerText
          );
    let clearedComposer = false;
    if (shouldClearComposer) {
      clearedComposer = true;
      cur.sessionStore.setComposerText('');
      if (!isIncognitoTurn) {
        cur.sessionStore.clearSentComposerDraft();
      }
    }

    let runWatchdogTimer: number | null = null;
    let cancelWatchdogTimer: number | null = null;
    let bridgeReturned = false;
    let pendingRegistryCompletion: ActiveAgentRunCompletion | undefined;

    const clearWatchdog = () => {
      if (runWatchdogTimer !== null) {
        window.clearTimeout(runWatchdogTimer);
        runWatchdogTimer = null;
      }
      if (cancelWatchdogTimer !== null) {
        window.clearTimeout(cancelWatchdogTimer);
        cancelWatchdogTimer = null;
      }
    };

    const forceUnlockOnWatchdog = (reasonText: string) => {
      if (rt.activeExecution !== executionHandle) {
        return;
      }
      const alreadyCancelled = executionHandle.cancelled;
      executionHandle.timedOut = true;
      executionHandle.cancelled = true;
      executionHandle.settled = true;
      clearWatchdog();
      executionHandle.clearFlushTimer();
      executionHandle.unsubscribeStream();
      if (!alreadyCancelled) {
        executionHandle.onTimeout?.(reasonText);
      }
      completeActiveRun(activeChatId, executionHandle.runId, pendingRegistryCompletion);
      void invokeCancelRun(executionHandle.runId);
      safeReleaseBusyLock();
      rt.activeExecution = null;
      rt.chatBusy = false;
      rt.cancelling = false;
      if (rt.mounted) {
        dispatch({ type: 'SET_CANCELLING', cancelling: false });
        dispatch({ type: 'SET_BUSY', busy: false });
        latestRef.current.onWriteFeedback({ type: 'error', text: reasonText });
        showGlobalToast({ type: 'warning', content: reasonText, duration: 4 });
      }
      followUpOutcome = 'cancelled';
      notifyFollowUpOutcome('cancelled');
    };

    const executionHandle: ActiveExecutionHandle = {
      kind: 'run',
      runId,
      generation,
      isIncognito: isIncognitoTurn,
      cancelled: false,
      settled: false,
      clearFlushTimer: () => {},
      clearWatchdog,
      resetRunWatchdog: () => {
        if (executionHandle.cancelled || executionHandle.settled) {
          return;
        }
        if (runWatchdogTimer !== null) {
          window.clearTimeout(runWatchdogTimer);
        }
        runWatchdogTimer = window.setTimeout(() => {
          runWatchdogTimer = null;
          forceUnlockOnWatchdog('等待 AI 助手响应超时，已解锁输入框，你可以重试或检查设置。');
        }, RUN_HANG_WATCHDOG_TIMEOUT_MS);
      },
      armCancelWatchdog: () => {
        if (runWatchdogTimer !== null) {
          window.clearTimeout(runWatchdogTimer);
          runWatchdogTimer = null;
        }
        if (cancelWatchdogTimer !== null) {
          window.clearTimeout(cancelWatchdogTimer);
        }
        cancelWatchdogTimer = window.setTimeout(() => {
          cancelWatchdogTimer = null;
          forceUnlockOnWatchdog('停止响应超时，已解锁输入框，你可以继续操作或重试。');
        }, CANCEL_WATCHDOG_TIMEOUT_MS);
      },
      unsubscribeStream: () => {},
      onCancel: () => {},
    };
    executionHandle.resetRunWatchdog();

    const pump = createStreamDeltaPump({
      shouldIgnore: () => executionHandle.cancelled,
      onFlush: (streamSnapshot) => {
        const replacedFlag = streamSnapshot.replacedFinalReply === true ? true : undefined;
        updateActiveRunSnapshot(
          activeChatId,
          {
            text: streamSnapshot.text,
            thinking: extractThinkingFromBlocks(streamSnapshot.blocks),
            steps: extractStepsFromBlocks(streamSnapshot.blocks),
            statusText: streamSnapshot.statusText,
            blocks: streamSnapshot.blocks,
            replacedFinalReply: replacedFlag,
            updatedAtMs: Date.now(),
          },
          runId,
        );
        if (!rt.mounted) {
          return;
        }
        const liveStreamSnap = latestRef.current.sessionStore.getSnapshot();
        if (
          liveStreamSnap.chatSession.id !== activeChatId
          || liveStreamSnap.state.incognito !== isIncognitoTurn
        ) {
          return;
        }
        const elapsedMs = Math.max(0, Date.now() - runStartedAtMs);
        latestRef.current.sessionStore.updateMessages(
          (current) => current.map((message) => (
            message.id === assistantMessageId
              ? ({
                  ...message,
                  text: streamSnapshot.text,
                  blocks: streamSnapshot.blocks,
                  streamStatus: streamSnapshot.statusText || undefined,
                  replacedFinalReply: replacedFlag,
                  durationMs: elapsedMs,
                } as AIChatMessage)
              : message
          )),
          true,
        );
      },
    });
    executionHandle.clearFlushTimer = pump.clearTimer;
    const settleRunOnInterrupt = (warningLabel: string, fallbackText: string, failedWhenEmpty: boolean) => {
      pump.clearTimer();
      followUpOutcome = 'cancelled';
      notifyFollowUpOutcome('cancelled');
      const stoppedAtIso = new Date().toISOString();
      // STR-29: 停止瞬间冻结在已渲染帧，不向后多蹦尚未绘制的缓冲文字。
      const snapshot = pump.freezeAtDisplayed();
      // STR-02: 保留毫秒级累计耗时。
      const durationMs = Math.max(0, Date.now() - runStartedAtMs);
      const hasPartialText = snapshot.text.trim().length > 0;
      const processBlocks = finalizeCancelledProcessBlocks(snapshot.blocks, stoppedAtIso);
      const assistantBlocks: AIChatBlock[] = [
        ...processBlocks,
        ...(hasPartialText
          ? [
              { kind: 'text' as const, text: snapshot.text },
              { kind: 'warning' as const, warnings: [warningLabel] },
            ]
          : [{ kind: 'text' as const, text: fallbackText }]),
      ];
      const settledUser: AIChatMessage = {
        id: canonicalUserId,
        sessionId: activeChatId,
        role: 'user',
        createdAt: userCreatedAt,
        text,
        status: 'complete',
        blocks: [{ kind: 'text', text }],
        ...(quickModeSnapshot ? { quickMode: quickModeSnapshot } : {}),
        ...(attachedRefsSnapshot ? { attachedRefs: attachedRefsSnapshot } : {}),
      };
      const settledAssistant: AIChatMessage = {
        id: assistantMessageId,
        sessionId: activeChatId,
        role: 'assistant',
        createdAt: stoppedAtIso,
        text: hasPartialText ? snapshot.text : fallbackText,
        status: !hasPartialText && failedWhenEmpty ? 'failed' : 'complete',
        streamStatus: undefined,
        blocks: assistantBlocks,
        durationMs,
      };
      pendingRegistryCompletion = { assistantMessage: settledAssistant };
      updateActiveRunSnapshot(
        activeChatId,
        {
          text: settledAssistant.text ?? '',
          thinking: extractThinkingFromBlocks(assistantBlocks),
          steps: extractStepsFromBlocks(assistantBlocks),
          statusText: '',
          blocks: assistantBlocks,
          replacedFinalReply: undefined,
          updatedAtMs: Date.now(),
        },
        runId,
      );
      const liveCancelSnap = latestRef.current.sessionStore.getSnapshot();
      const canWriteCancelToUi =
        rt.mounted
        && liveCancelSnap.chatSession.id === activeChatId
        && liveCancelSnap.state.incognito === isIncognitoTurn;
      if (canWriteCancelToUi) {
        latestRef.current.sessionStore.updateMessages(
          (current) => (
            replaceRetryTarget
              ? replaceMessagesInPlace(
                  current,
                  [optimisticId, canonicalUserId, assistantMessageId],
                  [settledUser, settledAssistant],
                )
              : [
                  ...current.filter((m) => m.id !== optimisticId && m.id !== canonicalUserId && m.id !== assistantMessageId),
                  settledUser,
                  settledAssistant,
                ]
          ),
          true,
        );
      }
      if (
        !isIncognitoTurn
        && !rt.incognitoAssistantMessageIds.has(assistantMessageId)
      ) {
        void persistChatTurnResult(
          {
            userMessage: settledUser,
            assistantMessage: settledAssistant,
            session: sessionSnapshot,
          },
          {
            runtimeSettings: capturedRuntimeSettings,
            toolState: capturedToolState,
            activeDate: capturedActiveDate,
            providerPresetId: capturedProviderPresetId,
          },
        )
          .then((outcome) => {
            // A-FE-19: 取消/超时落盘部分失败时，若仍在同一来源会话，回写保存失败提示块。
            const failures =
              outcome && 'persistFailures' in outcome && Array.isArray(outcome.persistFailures)
                ? outcome.persistFailures
                : [];
            if (failures.length === 0 || !rt.mounted) {
              return;
            }
            const afterSnap = latestRef.current.sessionStore.getSnapshot();
            if (
              afterSnap.chatSession.id === activeChatId
              && afterSnap.state.incognito === isIncognitoTurn
            ) {
              latestRef.current.sessionStore.patchMessage(assistantMessageId, (prev) => ({
                ...prev,
                blocks: appendPersistWarningBlock(prev.blocks),
              }));
            }
          })
          .catch(() => undefined);
      }
    };
    executionHandle.onCancel = () => {
      settleRunOnInterrupt('已手动停止生成', '已手动停止本次生成。', false);
    };
    executionHandle.onTimeout = (reasonText: string) => {
      settleRunOnInterrupt(reasonText, reasonText, true);
    };
    rt.activeExecution = executionHandle;
    // STR-17: 在会话级注册表登记活跃运行，支持切页/关抽屉返回后接管实时流与停止按钮。
    registerActiveRun({
      sessionId: activeChatId,
      runId,
      assistantMessageId,
      ownerSurfaceId: ownerId,
      startedAtMs: runStartedAtMs,
      isIncognito: isIncognitoTurn,
      cancelFn: () => {
        if (!executionHandle.cancelled && !executionHandle.settled) {
          executionHandle.cancelled = true;
          executionHandle.settled = true;
          executionHandle.clearFlushTimer();
          executionHandle.unsubscribeStream();
          executionHandle.armCancelWatchdog();
          void invokeCancelRun(executionHandle.runId);
          executionHandle.onCancel();
        }
      },
      initialSnapshot: {
        text: '',
        thinking: '',
        steps: [],
        statusText: '',
        blocks: streamingEnabled ? [{ kind: 'text', text: '' }] : [],
        updatedAtMs: runStartedAtMs,
      },
    });

    // CLR-02: 无痕模式同样传递真实已完成消息作为 priorHistory，防止每轮都被后端误判为第 1 轮。
    const historySourceMessages = replaceRetryTarget
      ? (
          sendOptions?.regenerateFromMessageId
            ? snap.state.messages.slice(
                0,
                Math.max(
                  0,
                  snap.state.messages.findIndex((m) => m.id === replaceRetryTarget.userMessage.id),
                ),
              )
            : snap.state.messages.filter(
                (m) => m.id !== replaceRetryTarget.userMessage.id && m.id !== replaceRetryTarget.assistantMessage.id,
              )
        )
      : snap.state.messages;
    const priorHistory = dedupeAdjacentUserHistoryEntries(
      buildChatHistoryEntries(historySourceMessages),
      text,
    );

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
        durationMs: 0,
      });
    }
    cur.sessionStore.updateMessages(
      (current) => (
        replaceRetryTarget
          ? replaceMessagesInPlace(
              current,
              [replaceRetryTarget.userMessage.id, replaceRetryTarget.assistantMessage.id],
              initialAppend,
            )
          : [...current, ...initialAppend]
      ),
      streamingEnabled,
    );

    const streamHandle: AIChatTurnStreamHandle & {
      onSubscribeReady?: (unsubscribe: () => void) => void;
    } = {
      runId,
      assistantMessageId,
      isCancelled: () => executionHandle.cancelled,
      ...(streamingEnabled
        ? {
            onDelta: (event) => {
              executionHandle.resetRunWatchdog();
              pump.handleEvent(event);
            },
          }
        : {}),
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
      const liveSettleSnap = latestRef.current.sessionStore.getSnapshot();
      if (
        !rt.mounted
        || liveSettleSnap.chatSession.id !== activeChatId
        || liveSettleSnap.state.incognito !== isIncognitoTurn
      ) {
        return;
      }
      latestRef.current.sessionStore.updateMessages((current) => (
        replaceRetryTarget
          ? replaceMessagesInPlace(
              current,
              [optimisticId, canonicalUserId, assistantMessageId],
              [settled.userMessage, normalizedAssistant],
            )
          : [
              ...current.filter((m) => m.id !== optimisticId && m.id !== canonicalUserId && m.id !== assistantMessageId),
              settled.userMessage,
              normalizedAssistant,
            ]
      ));
      if (settled.executions && settled.executions.length > 0) {
        latestRef.current.sessionStore.prependExecutions(settled.executions, !isIncognitoTurn);
      }
    };

    try {
      if (!isAgentRuntimeAvailable()) {
        const userMessage = createLocalChatTextMessage(activeChatId, 'user', text);
        const taggedUserMessage: AIChatMessage = {
          ...userMessage,
          ...(quickModeSnapshot ? { quickMode: quickModeSnapshot } : {}),
          ...(attachedRefsSnapshot ? { attachedRefs: attachedRefsSnapshot } : {}),
        };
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
        followUpOutcome = 'failed';
        const failedTurn = createFailedChatTurn(
          activeChatId,
          text,
          'AI 助手配置尚未加载完成，请稍候重试。',
          assistantMessageId,
          canonicalUserId,
          userCreatedAt,
        );
        const taggedFailed = (quickModeSnapshot || attachedRefsSnapshot)
          ? {
              ...failedTurn,
              userMessage: {
                ...failedTurn.userMessage,
                ...(quickModeSnapshot ? { quickMode: quickModeSnapshot } : {}),
                ...(attachedRefsSnapshot ? { attachedRefs: attachedRefsSnapshot } : {}),
              },
            }
          : failedTurn;
        const outcome = isIncognitoTurn
          ? taggedFailed
          : await persistChatTurnResult(
              { ...taggedFailed, session: sessionSnapshot },
              {
                runtimeSettings: capturedRuntimeSettings,
                toolState: capturedToolState,
                activeDate: capturedActiveDate,
                providerPresetId: capturedProviderPresetId,
              },
            );
        if (!executionHandle.cancelled && rt.generation === generation && rt.mounted) {
          executionHandle.settled = true;
          settleTurn({
            userMessage: outcome.userMessage,
            assistantMessage: outcome.assistantMessage,
            ...('executions' in outcome && Array.isArray(outcome.executions)
              ? { executions: outcome.executions as AIActionExecution[] }
              : {}),
          });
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

      const entryContext = snap.activeEntryContext;
      const entryDate = entryContext?.activeDate?.trim();
      const currentLogicalToday = formatLogicalDate(new Date(), snap.options?.dayStartHour);
      const isEntryRolledOver = Boolean(
        snap.options?.logicalToday
        && currentLogicalToday
        && currentLogicalToday > snap.options.logicalToday
        && snap.effectiveActiveDate === snap.options.logicalToday,
      );
      const shouldForwardSelectedDate = Boolean(
        entryContext
        && entryDate
        && SINGLE_DAY_VIEW_ENTRY_SOURCES.has(entryContext.source)
        && snap.effectiveActiveDate === entryDate
        && !isEntryRolledOver,
      );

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
              ...(shouldForwardSelectedDate ? { selectedDate: snap.effectiveActiveDate } : {}),
            },
            ...(isIncognitoTurn ? { incognito: true } : {}),
            ...(supersedePendingApprovals ? { supersedePendingApprovals: true } : {}),
            ...(isWeeklyReflectionTurn ? { complexMode: true } : {}),
            ...(resolvedExplicitSkill ? { explicitSkill: resolvedExplicitSkill } : {}),
            ...(resolvedExplicitSkillMeta ? { explicitSkillMeta: resolvedExplicitSkillMeta } : {}),
            ...(attachedRefsSnapshot ? { attachedRefs: attachedRefsSnapshot } : {}),
            nowIso: new Date().toISOString(),
          },
          streamHandle,
          userText: text,
          userMessageId: canonicalUserId,
          ...(quickModeSnapshot ? { quickMode: quickModeSnapshot } : {}),
        });
        bridgeReturned = true;
      } catch (error) {
        if (executionHandle.cancelled || rt.generation !== generation) {
          followUpOutcome = 'cancelled';
          return;
        }
        followUpOutcome = 'failed';
        const adoptedIncognito = isIncognitoTurn && !rt.mounted && hasActiveRunSubscribers(activeChatId);
        if (isIncognitoTurn && !rt.mounted && !adoptedIncognito) {
          return;
        }
        const failedTurn = createFailedChatTurn(
          activeChatId,
          text,
          toUserFriendlyErrorMessage(error, '回复生成失败，请重试。'),
          assistantMessageId,
          canonicalUserId,
          userCreatedAt,
        );
        pendingRegistryCompletion = { assistantMessage: failedTurn.assistantMessage };
        if (adoptedIncognito) {
          return;
        }
        const taggedFailed = (quickModeSnapshot || attachedRefsSnapshot)
          ? {
              ...failedTurn,
              userMessage: {
                ...failedTurn.userMessage,
                ...(quickModeSnapshot ? { quickMode: quickModeSnapshot } : {}),
                ...(attachedRefsSnapshot ? { attachedRefs: attachedRefsSnapshot } : {}),
              },
            }
          : failedTurn;
        const outcome = isIncognitoTurn
          ? taggedFailed
          : await persistChatTurnResult(
              { ...taggedFailed, session: sessionSnapshot },
              {
                runtimeSettings: capturedRuntimeSettings,
                toolState: capturedToolState,
                activeDate: capturedActiveDate,
                providerPresetId: capturedProviderPresetId,
              },
            );
        executionHandle.settled = true;
        if (!executionHandle.cancelled && rt.generation === generation && rt.mounted) {
          settleTurn(outcome);
        }
        return;
      }

      pump.clearTimer();

      const buildUndoBundleForTurn = () => {
        const existingExecutionsForDedup = rt.mounted
          ? [
              ...latestRef.current.sessionStore.getSnapshot().state.executions,
              ...latestRef.current.sessionStore.getSnapshot().state.persistedExecutions,
            ]
          : capturedExistingExecutions;
        return buildAgentUndoableBundle(
          bridgeOut.result.toolTrace,
          new Date().toISOString(),
          {
            runId,
            sessionId: activeChatId,
            messageId: assistantMessageId,
            existingExecutions: existingExecutionsForDedup,
          },
        );
      };

      if (executionHandle.cancelled) {
        // 即使前端已手动停止，若后台在取消前已提交写入或落盘 awaiting_approval 检查点，仍须收口。
        const cancelledUndoBundle = buildUndoBundleForTurn();
        if (cancelledUndoBundle.executions.length > 0) {
          const appliedNotice = '已收到停止指令，但后台在停止前已提交了部分操作（可撤销）。';
          let patchedCancelledAssistant: AIChatMessage | null = null;
          const liveBeforePatch = rt.mounted ? latestRef.current.sessionStore.getSnapshot() : null;
          const existingCancelAssistant = liveBeforePatch?.state.messages.find(
            (m) => m.id === assistantMessageId,
          );
          if (existingCancelAssistant) {
            patchedCancelledAssistant = {
              ...existingCancelAssistant,
              text: existingCancelAssistant.text?.trim() && existingCancelAssistant.text !== '已手动停止本次生成。'
                ? `${existingCancelAssistant.text}\n\n${appliedNotice}`
                : appliedNotice,
              blocks: appendWarningPreservingExisting(
                appendExportArtifactBlocksFromTrace(
                  existingCancelAssistant.blocks,
                  bridgeOut.result.toolTrace,
                ),
                appliedNotice,
              ),
            };
          }
          if (!isIncognitoTurn) {
            await persistExecutionOnlyEntry({
              kind: 'execution-only',
              id: `cancel-run:${runId}`,
              targetSessionId: activeChatId,
              ...(sessionSnapshot.title ? { sessionTitle: sessionSnapshot.title } : {}),
              executions: cancelledUndoBundle.executions,
            });
            // A-FE-11: 部分写入取消提示同步落盘，防止重进丢失提醒。
            if (patchedCancelledAssistant) {
              await persistResumePatchEntry({
                kind: 'resume-patch',
                id: `cancel-run-msg:${runId}`,
                targetSessionId: activeChatId,
                session: sessionSnapshot,
                assistantMessage: patchedCancelledAssistant,
                writeMode: 'patch',
                executions: [],
              });
            }
          }
          if (rt.mounted) {
            const latestSnap = latestRef.current.sessionStore.getSnapshot();
            if (
              latestSnap.chatSession.id === activeChatId
              && latestSnap.state.incognito === isIncognitoTurn
            ) {
              latestRef.current.sessionStore.prependExecutions(
                cancelledUndoBundle.executions,
                !isIncognitoTurn,
              );
              if (cancelledUndoBundle.undoableActions.length > 0) {
                latestRef.current.approvalStore.enqueueUndoableActions(
                  cancelledUndoBundle.undoableActions,
                );
              }
              if (patchedCancelledAssistant) {
                latestRef.current.sessionStore.patchMessage(
                  assistantMessageId,
                  () => patchedCancelledAssistant!,
                );
              }
            } else if (!isIncognitoTurn) {
              void latestRef.current.sessionStore.refreshSessionsAndExecutions();
            }
            if (cancelledUndoBundle.undoableActions.length > 0) {
              showGlobalToast({
                type: 'warning',
                content: '部分操作在停止前已完成，可在操作栏撤销。',
                duration: 4,
              });
            }
            if (!isIncognitoTurn) {
              latestRef.current.onMemoryChanged?.();
            }
          }
        }
        if (bridgeOut.result.status === 'awaiting_approval' || bridgeOut.pendingRun) {
          const zombieRunId = bridgeOut.pendingRun?.runId || bridgeOut.result.runId || runId;
          await rejectAgentRun({ runId: zombieRunId }).catch(() => undefined);
          if (rt.mounted) {
            latestRef.current.approvalStore.removePendingRun(zombieRunId);
          }
        }
        return;
      }

      if (rt.generation !== generation) {
        return;
      }
      const hasAdoptedSubscriber = hasActiveRunSubscribers(activeChatId);
      if (isIncognitoTurn && !rt.mounted && !hasAdoptedSubscriber) {
        if (bridgeOut.pendingRun) {
          void rejectAgentRun({ runId: bridgeOut.pendingRun.runId }).catch(() => undefined);
        }
        return;
      }
      executionHandle.settled = true;

      const undoBundle = buildUndoBundleForTurn();

      const totalDurationMs = Math.max(
        Math.round(bridgeOut.assistantMessage.durationMs ?? 0),
        Math.max(0, Date.now() - runStartedAtMs),
      );
      const assistantWithDuration: AIChatMessage = {
        ...bridgeOut.assistantMessage,
        ...(totalDurationMs > 0 ? { durationMs: totalDurationMs } : {}),
      };
      const effectiveBridgeUserMessage: AIChatMessage = attachedRefsSnapshot
        ? { ...bridgeOut.userMessage, attachedRefs: attachedRefsSnapshot }
        : bridgeOut.userMessage;

      if (bridgeOut.cancelled) {
        followUpOutcome = 'cancelled';
        const cancelledTurn = buildBackendCancelledTurn(
          effectiveBridgeUserMessage,
          assistantWithDuration,
          activeChatId,
          undoBundle.executions,
        );
        if (rt.mounted && undoBundle.undoableActions.length > 0) {
          const liveCancelSnap = latestRef.current.sessionStore.getSnapshot();
          if (
            liveCancelSnap.chatSession.id === activeChatId
            && liveCancelSnap.state.incognito === isIncognitoTurn
          ) {
            cur.approvalStore.enqueueUndoableActions(undoBundle.undoableActions);
          }
        }
        const outcome = isIncognitoTurn
          ? cancelledTurn
          : {
              ...(await persistChatTurnResult(
                { ...cancelledTurn, session: sessionSnapshot },
                {
                  runtimeSettings: capturedRuntimeSettings,
                  toolState: capturedToolState,
                  activeDate: capturedActiveDate,
                  providerPresetId: capturedProviderPresetId,
                },
              )),
              cancelled: true,
            };
        pendingRegistryCompletion = {
          assistantMessage: outcome.assistantMessage,
          ...(isIncognitoTurn && undoBundle.executions.length > 0 ? { executions: undoBundle.executions } : {}),
          ...(isIncognitoTurn && undoBundle.undoableActions.length > 0
            ? { undoableActions: undoBundle.undoableActions }
            : {}),
        };
        if (rt.mounted) {
          settleTurn(outcome);
        }
        return;
      }

      const liveClarificationSnap = rt.mounted
        ? latestRef.current.sessionStore.getSnapshot()
        : null;
      const canApplyToOriginSession = Boolean(
        liveClarificationSnap
        && liveClarificationSnap.chatSession.id === activeChatId
        && liveClarificationSnap.state.incognito === isIncognitoTurn,
      );

      if (bridgeOut.pendingRun) {
        if (rt.mounted) {
          cur.approvalStore.upsertPendingRun(bridgeOut.pendingRun, isIncognitoTurn);
          if (cur.defaultInspectorOpen !== false && canApplyToOriginSession) {
            cur.sessionStore.openInspector({ tab: 'actions' });
          }
        } else if (isIncognitoTurn && !hasAdoptedSubscriber) {
          void rejectAgentRun({ runId: bridgeOut.pendingRun.runId }).catch(() => undefined);
        }
      }

      const currentClarifications = canApplyToOriginSession && liveClarificationSnap
        ? liveClarificationSnap.state.clarifications
        : capturedClarifications;
      const nextClarifications = bridgeOut.clarification
        ? mergeChatClarificationStates(currentClarifications, [bridgeOut.clarification])
        : currentClarifications;
      if (canApplyToOriginSession && bridgeOut.clarification) {
        cur.sessionStore.applyClarifications(nextClarifications);
      }

      if (rt.mounted && canApplyToOriginSession && undoBundle.undoableActions.length > 0) {
        cur.approvalStore.enqueueUndoableActions(undoBundle.undoableActions);
      }

      if (isIncognitoTurn) {
        const finalIncognitoAssistant: AIChatMessage = {
          ...assistantWithDuration,
          sessionId: activeChatId,
        };
        pendingRegistryCompletion = {
          assistantMessage: finalIncognitoAssistant,
          ...(bridgeOut.pendingRun ? { pendingRun: bridgeOut.pendingRun } : {}),
          ...(bridgeOut.clarification ? { clarification: bridgeOut.clarification } : {}),
          ...(undoBundle.executions.length > 0 ? { executions: undoBundle.executions } : {}),
          ...(undoBundle.undoableActions.length > 0 ? { undoableActions: undoBundle.undoableActions } : {}),
        };
        if (rt.mounted) {
          settleTurn({
            userMessage: { ...effectiveBridgeUserMessage, sessionId: activeChatId },
            assistantMessage: finalIncognitoAssistant,
            ...(undoBundle.executions.length > 0 ? { executions: undoBundle.executions } : {}),
          });
        }
        return;
      }

      // 权威持久化与 UI 更新分离：即使中途切换页面导致工作台卸载，也必须完整落盘消息、会话与撤销令牌。
      const persisted = await persistChatTurnResult(
        {
          userMessage: effectiveBridgeUserMessage,
          assistantMessage: assistantWithDuration,
          session: sessionSnapshot,
          ...(undoBundle.executions.length > 0 ? { executions: undoBundle.executions } : {}),
          ...(nextClarifications.length > 0 ? { clarifications: nextClarifications } : {}),
        },
        {
          runtimeSettings: capturedRuntimeSettings,
          toolState: capturedToolState,
          activeDate: capturedActiveDate,
          providerPresetId: capturedProviderPresetId,
        },
      );
      pendingRegistryCompletion = { assistantMessage: persisted.assistantMessage };
      if (rt.mounted) {
        settleTurn(persisted);
        // A-FE-11: 只要已有已提交写入，即使终态报错也要刷新记忆视图。
        if (bridgeOut.result.status !== 'error' || undoBundle.executions.length > 0) {
          cur.onMemoryChanged?.();
        }
        if (bridgeOut.result.status === 'error') {
          followUpOutcome = 'failed';
        }
      } else if (bridgeOut.result.status === 'error') {
        followUpOutcome = 'failed';
      }
    } catch (error) {
      if (executionHandle.cancelled || rt.generation !== generation || !rt.mounted) {
        followUpOutcome = executionHandle.cancelled ? 'cancelled' : 'failed';
        return;
      }
      followUpOutcome = 'failed';
      executionHandle.settled = true;
      // A-FE-11: 仅在 aiAgentRun 尚未返回前清理临时占位消息，避免返回后落库异常误删已生成回复。
      if (!bridgeReturned) {
        if (replaceRetryTarget) {
          cur.sessionStore.updateMessages((current) => replaceMessagesInPlace(
            current,
            [optimisticId, canonicalUserId, assistantMessageId],
            [replaceRetryTarget.userMessage, replaceRetryTarget.assistantMessage],
          ));
        } else {
          cur.sessionStore.updateMessages((current) =>
            current.filter((m) => m.id !== optimisticId && m.id !== assistantMessageId));
        }
        if (clearedComposer) {
          const liveStore = latestRef.current.sessionStore;
          if (liveStore.getSnapshot().state.composerText.length === 0) {
            liveStore.setComposerText(rawText);
          }
          sendOptions?.onRestoreAttachments?.();
        }
      }
      cur.onWriteFeedback({
        type: 'error',
        text: toUserFriendlyErrorMessage(error, bridgeReturned ? '回复已生成，但保存到本地记录时遇到问题' : '消息发送失败，请重试'),
      });
    } finally {
      clearWatchdog();
      pump.clearTimer();
      completeActiveRun(activeChatId, runId, pendingRegistryCompletion);
      safeReleaseBusyLock();
      if (rt.activeExecution === executionHandle) {
        rt.activeExecution = null;
        rt.chatBusy = false;
        rt.cancelling = false;
        if (rt.mounted) {
          dispatch({ type: 'SET_CANCELLING', cancelling: false });
          dispatch({ type: 'SET_BUSY', busy: false });
        }
      }
      notifyFollowUpOutcome(executionHandle.cancelled ? 'cancelled' : followUpOutcome);
    }
  }, [cancelPendingCancelResumeRefresh, persistChatTurnResult, persistExecutionOnlyEntry, persistResumePatchEntry]);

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
    if (rt.chatBusy || rt.cancelling || rt.activeExecution || rt.clearingContext || rt.clarificationSubmitting) {
      return;
    }

    const snap = cur.sessionStore.getSnapshot();
    const targetSessionSnapshot: AIChatSession = snap.state.activeSession ?? snap.chatSession;
    const targetPending = cur.approvalStore.getPendingRunById(approveInput.runId);
    const targetSessionIdFallback = targetPending?.sessionId || targetSessionSnapshot.id;
    const isIncognitoRun =
      snap.state.incognito
      || cur.approvalStore.isIncognitoPendingRun(approveInput.runId)
      || isIncognitoChatSessionId(targetSessionIdFallback);
    const ownerId = cur.ownerId ?? defaultOwnerIdRef.current;

    // AI-UX-006 / STR-28: 卡片已处于过期、被替代、冲突或外部写锁只读态时优先返回对应提示，不误报顶部无密钥错。
    if (targetPending?.status === 'expired') {
      cur.onWriteFeedback({
        type: 'error',
        text: '该待确认操作已过期，请重新发起请求。',
      });
      return;
    }
    if (targetPending?.status === 'superseded') {
      cur.onWriteFeedback({
        type: 'error',
        text: '该待确认操作已被后续新消息替代。',
      });
      return;
    }
    const existingConflictMsg = cur.approvalStore.conflictByRunId[approveInput.runId];
    const isHardVersionConflict = cur.approvalStore.versionConflictRunIds
      ? cur.approvalStore.versionConflictRunIds.has(approveInput.runId)
      : Boolean(existingConflictMsg);
    if (existingConflictMsg && isHardVersionConflict) {
      cur.onWriteFeedback({
        type: 'error',
        text: existingConflictMsg,
      });
      return;
    }
    if (cur.approvalStore.externalWriteLeaseActive) {
      cur.onWriteFeedback({
        type: 'error',
        text: cur.approvalStore.readOnlyLeaseMessage || '外部工具正在修改你的记录，当前可聊天不可写入',
      });
      return;
    }

    if (
      isSessionUndoBusy(targetSessionIdFallback)
      || isOwnerUndoBusy(ownerId)
      || (!isIncognitoRun && isSessionBusyElsewhere(targetSessionIdFallback, ownerId))
    ) {
      return;
    }

    let runLockToken: symbol | null = cur.approvalStore.acquireRunLock(approveInput.runId);
    if (!runLockToken) {
      return;
    }

    const releaseBusyLock = acquireSessionBusyLock(targetSessionIdFallback, ownerId);
    let busyLockReleased = false;
    const safeReleaseBusyLock = () => {
      if (!busyLockReleased) {
        busyLockReleased = true;
        releaseBusyLock();
      }
    };
    const safeReleaseRunLock = () => {
      if (runLockToken !== null) {
        cur.approvalStore.releaseRunLock(approveInput.runId, runLockToken);
        runLockToken = null;
      }
    };
    rt.chatBusy = true;
    cancelPendingCancelResumeRefresh();
    dispatch({ type: 'SET_BUSY', busy: true });

    const originSessionEpoch = rt.sessionEpoch;
    const targetAssistantMsgId = targetPending?.assistantMessageId || '';
    const originalAssistantMsg = targetAssistantMsgId
      ? snap.state.messages.find((msg) => msg.id === targetAssistantMsgId)
      : undefined;
    const capturedClarifications = snap.state.clarifications;
    const capturedExistingExecutions = [
      ...snap.state.executions,
      ...snap.state.persistedExecutions,
    ];
    const messageExistedInThread = Boolean(
      targetAssistantMsgId
      && snap.state.messages.some((msg) => msg.id === targetAssistantMsgId),
    );
    const resumeStartedAtMs = Date.now();
    const baseDurationMs =
      typeof originalAssistantMsg?.durationMs === 'number'
      && Number.isFinite(originalAssistantMsg.durationMs)
      && originalAssistantMsg.durationMs > 0
        ? originalAssistantMsg.durationMs
        : 0;
    // STR-10: 审批恢复流式与取消收尾保留全部既有块（含导出成果/分析摘要/引用/反思信/提示），由 mergeResumeStreamBlocks 去重。
    const preApprovalBlocks: AIChatBlock[] = (originalAssistantMsg?.blocks ?? []).filter(
      (block) => block.kind !== 'text',
    );

    const generation = rt.generation + 1;
    rt.generation = generation;
    let pendingSyncSessionIdAfterFinally: string | null = null;
    let runWatchdogTimer: number | null = null;
    let cancelWatchdogTimer: number | null = null;
    let pendingRegistryCompletion: ActiveAgentRunCompletion | undefined;

    const clearWatchdog = () => {
      if (runWatchdogTimer !== null) {
        window.clearTimeout(runWatchdogTimer);
        runWatchdogTimer = null;
      }
      if (cancelWatchdogTimer !== null) {
        window.clearTimeout(cancelWatchdogTimer);
        cancelWatchdogTimer = null;
      }
    };

    const forceUnlockOnWatchdog = (reasonText: string) => {
      if (rt.activeExecution !== executionHandle) {
        return;
      }
      const alreadyCancelled = executionHandle.cancelled;
      executionHandle.timedOut = true;
      executionHandle.cancelled = true;
      executionHandle.settled = true;
      clearWatchdog();
      executionHandle.clearFlushTimer();
      executionHandle.unsubscribeStream();
      if (!alreadyCancelled) {
        executionHandle.onTimeout?.(reasonText);
      }
      completeActiveRun(targetSessionIdFallback, executionHandle.runId, pendingRegistryCompletion);
      void invokeCancelRun(executionHandle.runId);
      safeReleaseRunLock();
      safeReleaseBusyLock();
      rt.activeExecution = null;
      rt.chatBusy = false;
      rt.cancelling = false;
      if (rt.mounted) {
        dispatch({ type: 'SET_CANCELLING', cancelling: false });
        dispatch({ type: 'SET_BUSY', busy: false });
        latestRef.current.onWriteFeedback({ type: 'error', text: reasonText });
        showGlobalToast({ type: 'warning', content: reasonText, duration: 4 });
      }
      syncPendingRunsAfterResumeCancel(targetSessionIdFallback);
    };

    const executionHandle: ActiveExecutionHandle = {
      kind: 'resume',
      runId: approveInput.runId,
      generation,
      isIncognito: isIncognitoRun,
      cancelled: false,
      settled: false,
      clearFlushTimer: () => {},
      clearWatchdog,
      resetRunWatchdog: () => {
        if (executionHandle.cancelled || executionHandle.settled) {
          return;
        }
        if (runWatchdogTimer !== null) {
          window.clearTimeout(runWatchdogTimer);
        }
        runWatchdogTimer = window.setTimeout(() => {
          runWatchdogTimer = null;
          forceUnlockOnWatchdog('等待确认操作响应超时，已解锁输入框，请稍后刷新待确认状态。');
        }, RUN_HANG_WATCHDOG_TIMEOUT_MS);
      },
      armCancelWatchdog: () => {
        if (runWatchdogTimer !== null) {
          window.clearTimeout(runWatchdogTimer);
          runWatchdogTimer = null;
        }
        if (cancelWatchdogTimer !== null) {
          window.clearTimeout(cancelWatchdogTimer);
        }
        cancelWatchdogTimer = window.setTimeout(() => {
          cancelWatchdogTimer = null;
          forceUnlockOnWatchdog('停止响应超时，已解锁输入框，请稍后核对操作结果。');
        }, CANCEL_WATCHDOG_TIMEOUT_MS);
      },
      unsubscribeStream: () => {},
      onCancel: () => {},
    };
    executionHandle.resetRunWatchdog();

    const syncPendingRunsAfterResumeCancel = (sessionIdToSync: string) => {
      if (!isAgentRuntimeAvailable() || isIncognitoRun) {
        return;
      }
      const preSnap = latestRef.current.sessionStore.getSnapshot();
      if (
        !rt.mounted
        || rt.chatBusy
        || rt.generation !== generation
        || rt.sessionEpoch !== originSessionEpoch
        || preSnap.state.incognito
        || preSnap.chatSession.id !== sessionIdToSync
      ) {
        return;
      }
      cancelPendingCancelResumeRefresh();
      void listPendingAgentRuns(sessionIdToSync)
        .then((runs) => {
          const latest = latestRef.current;
          const latestSnap = latest.sessionStore.getSnapshot();
          if (
            !rt.mounted
            || rt.chatBusy
            || rt.generation !== generation
            || rt.sessionEpoch !== originSessionEpoch
            || latestSnap.state.incognito
            || latestSnap.chatSession.id !== sessionIdToSync
          ) {
            return;
          }
          latest.approvalStore.setPendingRuns(runs);
        })
        .catch(() => undefined);
    };

    const pump = createStreamDeltaPump({
      shouldIgnore: () => executionHandle.cancelled,
      onFlush: (streamSnapshot) => {
        const mergedBlocks = mergeResumeStreamBlocks(preApprovalBlocks, streamSnapshot.blocks);
        const replacedFlag = streamSnapshot.replacedFinalReply === true ? true : undefined;
        updateActiveRunSnapshot(
          targetSessionIdFallback,
          {
            text: streamSnapshot.text,
            thinking: extractThinkingFromBlocks(mergedBlocks),
            steps: extractStepsFromBlocks(mergedBlocks),
            statusText: streamSnapshot.statusText,
            blocks: mergedBlocks,
            replacedFinalReply: replacedFlag,
            updatedAtMs: Date.now(),
          },
          approveInput.runId,
        );
        if (!rt.mounted || !targetAssistantMsgId) {
          return;
        }
        const liveResumeStreamSnap = latestRef.current.sessionStore.getSnapshot();
        if (
          liveResumeStreamSnap.chatSession.id !== targetSessionIdFallback
          || liveResumeStreamSnap.state.incognito !== isIncognitoRun
        ) {
          return;
        }
        const elapsedMs = Math.max(0, Date.now() - resumeStartedAtMs);
        latestRef.current.sessionStore.updateMessages(
          (current) => current.map((message) => (
            message.id === targetAssistantMsgId
              ? ({
                  ...message,
                  status: 'streaming',
                  text: streamSnapshot.text,
                  blocks: mergedBlocks,
                  streamStatus: streamSnapshot.statusText || undefined,
                  replacedFinalReply: replacedFlag,
                  durationMs: Math.round(baseDurationMs + elapsedMs),
                } as AIChatMessage)
              : message
          )),
          true,
        );
      },
    });
    executionHandle.clearFlushTimer = pump.clearTimer;
    const settleResumeOnInterrupt = (warningLabel: string, fallbackText: string) => {
      pump.clearTimer();
      // AI-034: 仅释放 UI chatBusy，runLockToken 延迟到 resumeAgentRunThroughBridge 的 finally 再释放。
      const liveResumeCancelSnap = latestRef.current.sessionStore.getSnapshot();
      const canWriteResumeCancelToUi =
        rt.mounted
        && liveResumeCancelSnap.chatSession.id === targetSessionIdFallback
        && liveResumeCancelSnap.state.incognito === isIncognitoRun;
      if (targetAssistantMsgId) {
        const stoppedAtIso = new Date().toISOString();
        // STR-29: 停止瞬间冻结在已渲染帧，避免多蹦未渲染缓冲文字。
        const streamSnapshot = pump.freezeAtDisplayed();
        // STR-02: 累加审批前与续跑阶段毫秒耗时。
        const totalDurationMs = Math.round(baseDurationMs + Math.max(0, Date.now() - resumeStartedAtMs));
        const hasPartialText = streamSnapshot.text.trim().length > 0;
        const mergedBlocks = mergeResumeStreamBlocks(preApprovalBlocks, streamSnapshot.blocks);
        const processBlocks = finalizeCancelledProcessBlocks(mergedBlocks, stoppedAtIso);
        const cancelledBlocks: AIChatBlock[] = appendWarningPreservingExisting(
          [
            ...processBlocks,
            {
              kind: 'text' as const,
              text: hasPartialText
                ? streamSnapshot.text
                : (originalAssistantMsg?.text?.trim() || fallbackText),
            },
          ],
          warningLabel,
        );
        const cancelledText = hasPartialText
          ? streamSnapshot.text
          : (originalAssistantMsg?.text?.trim() || fallbackText);
        const cancelledAssistantMessage: AIChatMessage = {
          ...(originalAssistantMsg ?? {
            id: targetAssistantMsgId,
            sessionId: targetSessionIdFallback,
            role: 'assistant' as const,
            createdAt: stoppedAtIso,
          }),
          id: targetAssistantMsgId,
          sessionId: targetSessionIdFallback,
          createdAt: originalAssistantMsg?.createdAt ?? stoppedAtIso,
          ...(originalAssistantMsg?.quickMode ? { quickMode: originalAssistantMsg.quickMode } : {}),
          status: 'complete',
          streamStatus: undefined,
          text: cancelledText,
          blocks: cancelledBlocks,
          durationMs: totalDurationMs,
        };
        pendingRegistryCompletion = { assistantMessage: cancelledAssistantMessage };
        updateActiveRunSnapshot(
          targetSessionIdFallback,
          {
            text: cancelledText,
            thinking: extractThinkingFromBlocks(cancelledBlocks),
            steps: extractStepsFromBlocks(cancelledBlocks),
            statusText: '',
            blocks: cancelledBlocks,
            replacedFinalReply: undefined,
            updatedAtMs: Date.now(),
          },
          approveInput.runId,
        );
        if (canWriteResumeCancelToUi) {
          latestRef.current.sessionStore.updateMessages(
            (current) => current.map((msg) => (
              msg.id === targetAssistantMsgId ? cancelledAssistantMessage : msg
            )),
            true,
          );
        }
        if (!isIncognitoRun) {
          // AI-107: 取消/超时收尾补丁纳入串行写队列，失败入模块级重试队列不再静默吞错。
          void persistResumePatchEntry({
            kind: 'resume-patch',
            id: targetAssistantMsgId,
            targetSessionId: targetSessionIdFallback,
            session: targetSessionSnapshot.id === targetSessionIdFallback ? targetSessionSnapshot : null,
            assistantMessage: cancelledAssistantMessage,
            writeMode: 'patch',
            executions: [],
          });
        }
      }
      // 取消恢复后重新同步待确认列表：绑定来源会话 ID、无痕标志与单调会话切换代际（sessionEpoch），
      // 并在切换会话、切换无痕或卸载时立即清理定时器，防止 Session A 审批卡覆盖 Session B 或无痕态。
      if (isAgentRuntimeAvailable() && !isIncognitoRun) {
        cancelPendingCancelResumeRefresh();
        const targetSessionId = targetSessionIdFallback;
        const capturedIncognito = isIncognitoRun;
        const capturedEpoch = originSessionEpoch;
        const capturedRefreshSeq = rt.cancelResumeRefreshSeq;
        const capturedGeneration = generation;
        rt.cancelResumeRefreshTimer = window.setTimeout(() => {
          rt.cancelResumeRefreshTimer = null;
          if (
            !rt.mounted
            || rt.chatBusy
            || rt.generation !== capturedGeneration
            || rt.sessionEpoch !== capturedEpoch
            || rt.cancelResumeRefreshSeq !== capturedRefreshSeq
          ) {
            return;
          }
          const liveSnap = latestRef.current.sessionStore.getSnapshot();
          if (
            liveSnap.state.incognito !== capturedIncognito
            || liveSnap.state.incognito
            || liveSnap.chatSession.id !== targetSessionId
          ) {
            return;
          }
          void listPendingAgentRuns(targetSessionId)
            .then((runs) => {
              const afterSnap = latestRef.current.sessionStore.getSnapshot();
              if (
                rt.mounted
                && !rt.chatBusy
                && rt.generation === capturedGeneration
                && rt.sessionEpoch === capturedEpoch
                && rt.cancelResumeRefreshSeq === capturedRefreshSeq
                && afterSnap.state.incognito === capturedIncognito
                && !afterSnap.state.incognito
                && afterSnap.chatSession.id === targetSessionId
              ) {
                latestRef.current.approvalStore.setPendingRuns(runs);
              }
            })
            .catch(() => undefined);
        }, 180);
      }
    };
    executionHandle.onCancel = () => {
      settleResumeOnInterrupt('已手动停止生成', '已手动停止本次生成。');
    };
    executionHandle.onTimeout = (reasonText: string) => {
      settleResumeOnInterrupt(reasonText, reasonText);
    };
    rt.activeExecution = executionHandle;
    // STR-17: 在会话级注册表登记审批续跑，支持离开返回无缝接管实时流与停止按钮。
    registerActiveRun({
      sessionId: targetSessionIdFallback,
      runId: approveInput.runId,
      assistantMessageId: targetAssistantMsgId || undefined,
      ownerSurfaceId: ownerId,
      startedAtMs: Math.max(0, resumeStartedAtMs - baseDurationMs),
      isIncognito: isIncognitoRun,
      cancelFn: () => {
        if (!executionHandle.cancelled && !executionHandle.settled) {
          executionHandle.cancelled = true;
          executionHandle.settled = true;
          executionHandle.clearFlushTimer();
          executionHandle.unsubscribeStream();
          executionHandle.armCancelWatchdog();
          void invokeCancelRun(executionHandle.runId);
          executionHandle.onCancel();
        }
      },
      initialSnapshot: {
        text: originalAssistantMsg?.text ?? '',
        thinking: extractThinkingFromBlocks(preApprovalBlocks),
        steps: extractStepsFromBlocks(preApprovalBlocks),
        statusText: cur.streamingEnabled ? '正在执行已确认的操作…' : '',
        blocks: preApprovalBlocks,
        updatedAtMs: resumeStartedAtMs,
      },
    });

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
          ...(cur.streamingEnabled
            ? {
                onDelta: (event) => {
                  executionHandle.resetRunWatchdog();
                  pump.handleEvent(event);
                },
              }
            : {}),
          onSubscribeReady: (unsub) => {
            executionHandle.unsubscribeStream = unsub;
          },
        },
      });

      pump.clearTimer();

      const targetSessionId = targetPending?.sessionId || res.sessionId || targetSessionSnapshot.id;
      const effectiveIncognito = isIncognitoRun || isIncognitoChatSessionId(targetSessionId);
      const resolvedAssistantMsgId =
        targetAssistantMsgId
        || res.assistantMessageId
        || createChatMessageId('assistant');

      if (executionHandle.cancelled) {
        const existingExecutionsForCancel = rt.mounted
          ? [
              ...latestRef.current.sessionStore.getSnapshot().state.executions,
              ...latestRef.current.sessionStore.getSnapshot().state.persistedExecutions,
            ]
          : capturedExistingExecutions;
        const cancelledUndoBundle = buildAgentUndoableBundle(
          res.toolTrace,
          new Date().toISOString(),
          {
            runId: approveInput.runId,
            sessionId: targetSessionId,
            messageId: resolvedAssistantMsgId,
            existingExecutions: existingExecutionsForCancel,
          },
        );
        if (cancelledUndoBundle.executions.length > 0) {
          const appliedNotice = '已收到停止指令，但后台在停止前已提交了部分已确认操作（可撤销）。';
          let patchedCancelledAssistant: AIChatMessage | null = null;
          if (targetAssistantMsgId) {
            const liveBeforePatch = rt.mounted ? latestRef.current.sessionStore.getSnapshot() : null;
            const prevMsg = liveBeforePatch?.state.messages.find((m) => m.id === targetAssistantMsgId)
              ?? originalAssistantMsg;
            if (prevMsg) {
              patchedCancelledAssistant = {
                ...prevMsg,
                text: prevMsg.text?.trim() && prevMsg.text !== '已手动停止本次生成。'
                  ? `${prevMsg.text}\n\n${appliedNotice}`
                  : appliedNotice,
                blocks: appendWarningPreservingExisting(
                  appendExportArtifactBlocksFromTrace(
                    prevMsg.blocks,
                    res.toolTrace,
                  ),
                  appliedNotice,
                ),
              };
            }
          }
          if (!effectiveIncognito) {
            await persistExecutionOnlyEntry({
              kind: 'execution-only',
              id: `cancel-resume:${approveInput.runId}`,
              targetSessionId,
              ...(targetSessionSnapshot.id === targetSessionId && targetSessionSnapshot.title
                ? { sessionTitle: targetSessionSnapshot.title }
                : {}),
              executions: cancelledUndoBundle.executions,
            });
            // A-FE-11: 部分已确认操作取消提示同步写入 DB，防止重进丢失提醒。
            if (patchedCancelledAssistant) {
              await persistResumePatchEntry({
                kind: 'resume-patch',
                id: `cancel-resume-msg:${approveInput.runId}`,
                targetSessionId,
                session: targetSessionSnapshot.id === targetSessionId ? targetSessionSnapshot : null,
                assistantMessage: patchedCancelledAssistant,
                writeMode: 'patch',
                executions: [],
              });
            }
          }
          if (rt.mounted) {
            const latestSnap = latestRef.current.sessionStore.getSnapshot();
            if (
              latestSnap.chatSession.id === targetSessionId
              && latestSnap.state.incognito === effectiveIncognito
            ) {
              latestRef.current.sessionStore.prependExecutions(
                cancelledUndoBundle.executions,
                !effectiveIncognito,
              );
              if (cancelledUndoBundle.undoableActions.length > 0) {
                latestRef.current.approvalStore.enqueueUndoableActions(
                  cancelledUndoBundle.undoableActions,
                );
              }
              if (patchedCancelledAssistant && targetAssistantMsgId) {
                latestRef.current.sessionStore.patchMessage(
                  targetAssistantMsgId,
                  () => patchedCancelledAssistant!,
                );
              }
            } else if (!effectiveIncognito) {
              void latestRef.current.sessionStore.refreshSessionsAndExecutions();
            }
            if (cancelledUndoBundle.undoableActions.length > 0) {
              showGlobalToast({
                type: 'warning',
                content: '部分已确认操作在停止前已完成，可在操作栏撤销。',
                duration: 4,
              });
            }
            if (!effectiveIncognito) {
              latestRef.current.onMemoryChanged?.();
            }
          }
        }
        if (res.status === 'awaiting_approval') {
          const zombieRunId = res.runId || approveInput.runId;
          await rejectAgentRun({ runId: zombieRunId }).catch(() => undefined);
          if (rt.mounted) {
            latestRef.current.approvalStore.removePendingRun(zombieRunId);
          }
        }
        // A-FE-02: 延迟到 finally 释放 rt.chatBusy 后再对账刷新，避免死代码。
        pendingSyncSessionIdAfterFinally = targetSessionId;
        return;
      }

      if (rt.generation !== generation) {
        return;
      }
      if (effectiveIncognito && !rt.mounted && !hasActiveRunSubscribers(targetSessionId)) {
        if (
          res.status === 'awaiting_approval'
          && Array.isArray(res.pendingActions)
          && res.pendingActions.length > 0
        ) {
          void rejectAgentRun({ runId: approveInput.runId }).catch(() => undefined);
        }
        return;
      }
      executionHandle.settled = true;

      const errCode = res.error?.code ?? '';
      const isOnOriginAfterResume = (): boolean => {
        const liveSnap = latestRef.current.sessionStore.getSnapshot();
        return (
          liveSnap.chatSession.id === targetSessionId
          && liveSnap.state.incognito === effectiveIncognito
        );
      };
      // A-FE-01: 只要后台已提交写入（committedMutations 为真），绝不误保审批卡或丢弃撤销令牌。
      if (!res.ok && !res.committedMutations && PRE_TRANSITION_KEEP_CARD_ERROR_CODES.has(errCode)) {
        if (!rt.mounted || !isOnOriginAfterResume()) {
          return;
        }
        if (targetAssistantMsgId && originalAssistantMsg) {
          cur.sessionStore.patchMessage(targetAssistantMsgId, () => originalAssistantMsg);
        }
        const conflictText = toUserFriendlyErrorMessage(
          res.error?.message,
          errCode === 'version_conflict'
            ? formatVersionConflictMessage()
            : '当前暂无法提交确认，请检查设置或输入后重试。',
        );
        cur.approvalStore.setRunConflict(approveInput.runId, conflictText, {
          isVersionConflict: errCode === 'version_conflict',
        });
        cur.onWriteFeedback({ type: 'error', text: conflictText });
        // A-FE-03: concurrent_resume 返回后在 finally 释放忙态时主动对账清理他窗已处理卡片。
        if (errCode === 'concurrent_resume') {
          pendingSyncSessionIdAfterFinally = targetSessionId;
        }
        return;
      }

      if (!res.ok && !res.committedMutations && STALE_CARD_DROP_ONLY_ERROR_CODES.has(errCode)) {
        if (!rt.mounted || !isOnOriginAfterResume()) {
          return;
        }
        if (targetAssistantMsgId && originalAssistantMsg) {
          cur.sessionStore.patchMessage(targetAssistantMsgId, () => originalAssistantMsg);
        }
        cur.approvalStore.removePendingRun(approveInput.runId);
        cur.onWriteFeedback({
          type: 'error',
          text: toUserFriendlyErrorMessage(res.error?.message, '该待确认操作已失效，请重新发起请求。'),
        });
        return;
      }

      const mapped = mapAgentRunResultToChatTurn({
        sessionId: targetSessionId,
        userMessageId: `resume-noop:${approveInput.runId}`,
        assistantMessageId: resolvedAssistantMsgId,
        userText: '',
        createdAt: originalAssistantMsg?.createdAt,
        result: res,
      });

      const phase2DurationMs = Math.max(
        Math.round(mapped.assistantMessage.durationMs ?? 0),
        Math.max(0, Date.now() - resumeStartedAtMs),
      );
      const cumulativeDurationMs = Math.round(baseDurationMs + phase2DurationMs);

      // 保留原始助手消息元数据（createdAt / quickMode / 累计毫秒耗时 及既有非过程块），防止 resume 覆写或丢卡片（STR-02 / STR-10）。
      const patchedAssistantMessage: AIChatMessage = {
        ...mapped.assistantMessage,
        blocks: preserveEarlierNonProcessBlocks(
          originalAssistantMsg?.blocks,
          mapped.assistantMessage.blocks,
        ),
        sessionId: targetSessionId,
        createdAt: originalAssistantMsg?.createdAt ?? mapped.assistantMessage.createdAt,
        streamStatus: undefined,
        ...(cumulativeDurationMs > 0 ? { durationMs: cumulativeDurationMs } : {}),
        ...(originalAssistantMsg?.quickMode ? { quickMode: originalAssistantMsg.quickMode } : {}),
      };

      // CLR-04: 审批恢复后端 stepRunner 现已支持返回 clarify_required 与 clarificationQuestion，统一由 mapAgentRunResultToChatTurn 消费并合并写入。
      const mergedClarifications = mapped.clarification
        ? mergeChatClarificationStates(
            rt.mounted
              ? cur.sessionStore.getSnapshot().state.clarifications
              : capturedClarifications,
            [mapped.clarification],
          )
        : undefined;

      const hasCommittedUndoables =
        (res.ok && res.status === 'completed')
        || res.committedMutations === true
        || res.toolTrace.some((item) => item.status === 'succeeded' && Boolean(item.undoToken?.trim()));

      const existingExecutionsForDedup = rt.mounted
        ? [
            ...cur.sessionStore.getSnapshot().state.executions,
            ...cur.sessionStore.getSnapshot().state.persistedExecutions,
          ]
        : capturedExistingExecutions;

      const undoBundle = hasCommittedUndoables
        ? buildAgentUndoableBundle(
            res.toolTrace,
            new Date().toISOString(),
            {
              runId: approveInput.runId,
              sessionId: targetSessionId,
              messageId: resolvedAssistantMsgId,
              existingExecutions: existingExecutionsForDedup,
            },
          )
        : { executions: [], undoableActions: [] };

      const messageExistsInThread = rt.mounted
        ? cur.sessionStore.getSnapshot().state.messages.some(
            (msg) => msg.id === resolvedAssistantMsgId,
          )
        : messageExistedInThread;

      const hasFollowUpPending =
        res.status === 'awaiting_approval'
        && Array.isArray(res.pendingActions)
        && res.pendingActions.length > 0;

      if (effectiveIncognito) {
        const adoptedIncognito = !rt.mounted && hasActiveRunSubscribers(targetSessionId);
        if (!rt.mounted && !adoptedIncognito) {
          if (hasFollowUpPending) {
            void rejectAgentRun({ runId: approveInput.runId }).catch(() => undefined);
          }
          return;
        }
        const resolvedFollowUpExpiresAt =
          (typeof res.pendingExpiresAt === 'string' && res.pendingExpiresAt.trim())
            ? res.pendingExpiresAt
            : (targetPending?.expiresAt ?? new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString());
        const followUpPendingRun: AgentPendingRunSummary | undefined = hasFollowUpPending && res.pendingActions
          ? {
              runId: approveInput.runId,
              sessionId: targetSessionId,
              assistantMessageId: res.assistantMessageId || targetAssistantMsgId,
              status: 'awaiting_approval',
              pendingActions: res.pendingActions,
              expiresAt: resolvedFollowUpExpiresAt,
              createdAt: targetPending?.createdAt ?? new Date().toISOString(),
              updatedAt: new Date().toISOString(),
            }
          : undefined;
        pendingRegistryCompletion = {
          assistantMessage: patchedAssistantMessage,
          ...(followUpPendingRun ? { pendingRun: followUpPendingRun } : { clearPendingRunId: approveInput.runId }),
          ...(mapped.clarification ? { clarification: mapped.clarification } : {}),
          ...(undoBundle.executions.length > 0 ? { executions: undoBundle.executions } : {}),
          ...(undoBundle.undoableActions.length > 0 ? { undoableActions: undoBundle.undoableActions } : {}),
        };
        if (adoptedIncognito) {
          return;
        }
        cur.approvalStore.clearRunConflict(approveInput.runId);
        cur.approvalStore.clearRunDraft(approveInput.runId);
        const liveResumeIncognitoSnap = cur.sessionStore.getSnapshot();
        const matchesOriginIncognito =
          liveResumeIncognitoSnap.chatSession.id === targetSessionId
          && liveResumeIncognitoSnap.state.incognito === effectiveIncognito;
        if (followUpPendingRun) {
          cur.approvalStore.upsertPendingRun(followUpPendingRun, true);
        } else {
          cur.approvalStore.removePendingRun(approveInput.runId);
        }
        if (mergedClarifications && matchesOriginIncognito) {
          cur.sessionStore.applyClarifications(mergedClarifications);
        }
        if (matchesOriginIncognito) {
          if (messageExistsInThread) {
            cur.sessionStore.patchMessage(resolvedAssistantMsgId, () => patchedAssistantMessage);
          } else {
            cur.sessionStore.updateMessages((current) => [...current, patchedAssistantMessage]);
          }
        }
        if (hasCommittedUndoables) {
          if (matchesOriginIncognito && undoBundle.executions.length > 0) {
            cur.sessionStore.prependExecutions(undoBundle.executions, false);
            if (undoBundle.undoableActions.length > 0) {
              cur.approvalStore.enqueueUndoableActions(undoBundle.undoableActions);
            }
          }
          if (matchesOriginIncognito) {
            if (res.ok && res.status === 'completed') {
              cur.onWriteFeedback({ type: 'success', text: '已确认并执行选定操作' });
            } else if (!res.ok) {
              cur.onWriteFeedback({
                type: 'error',
                text: toUserFriendlyErrorMessage(res.error?.message, '操作已生效，但生成回复摘要时遇到异常'),
              });
            }
          }
        } else if (!res.ok && matchesOriginIncognito) {
          cur.onWriteFeedback({
            type: 'error',
            text: toUserFriendlyErrorMessage(res.error?.message, '操作执行失败'),
          });
        }
        return;
      }

      // 常规持久化会话：先执行权威 DB 落盘（卸载后同样完整保存回复补丁、撤销令牌与澄清单，绝不伪造空白用户消息）。
      const resumePersistOutcome = await persistResumePatchEntry({
        kind: 'resume-patch',
        id: patchedAssistantMessage.id,
        targetSessionId,
        session: targetSessionSnapshot.id === targetSessionId ? targetSessionSnapshot : null,
        assistantMessage: patchedAssistantMessage,
        writeMode: messageExistsInThread ? 'patch' : 'append',
        executions: undoBundle.executions,
        ...(mergedClarifications ? { clarifications: mergedClarifications } : {}),
      });
      pendingRegistryCompletion = { assistantMessage: resumePersistOutcome.assistantMessage };

      if (!rt.mounted) {
        return;
      }

      cur.approvalStore.clearRunConflict(approveInput.runId);
      cur.approvalStore.clearRunDraft(approveInput.runId);

      if (hasFollowUpPending && res.pendingActions) {
        const nowIso = new Date().toISOString();
        const resolvedFollowUpExpiresAt =
          (typeof res.pendingExpiresAt === 'string' && res.pendingExpiresAt.trim())
            ? res.pendingExpiresAt
            : (targetPending?.expiresAt ?? new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString());
        const refreshedPending: AgentPendingRunSummary = {
          runId: approveInput.runId,
          sessionId: targetSessionId,
          assistantMessageId: res.assistantMessageId || targetAssistantMsgId,
          status: 'awaiting_approval',
          pendingActions: res.pendingActions,
          expiresAt: resolvedFollowUpExpiresAt,
          createdAt: targetPending?.createdAt ?? nowIso,
          updatedAt: nowIso,
        };
        cur.approvalStore.upsertPendingRun(refreshedPending, false);
      } else {
        cur.approvalStore.removePendingRun(approveInput.runId);
      }

      const liveResumeSnap = cur.sessionStore.getSnapshot();
      const matchesOriginSession =
        liveResumeSnap.chatSession.id === targetSessionId
        && liveResumeSnap.state.incognito === effectiveIncognito;

      if (mergedClarifications && matchesOriginSession) {
        cur.sessionStore.applyClarifications(mergedClarifications);
      }

      const displayAssistantMessage = resumePersistOutcome.assistantMessage;
      if (matchesOriginSession) {
        if (messageExistsInThread) {
          cur.sessionStore.patchMessage(resolvedAssistantMsgId, () => displayAssistantMessage);
        } else {
          cur.sessionStore.updateMessages((current) => [...current, displayAssistantMessage]);
        }
      }

      if (hasCommittedUndoables) {
        if (undoBundle.executions.length > 0) {
          if (matchesOriginSession) {
            cur.sessionStore.prependExecutions(undoBundle.executions, true);
            if (undoBundle.undoableActions.length > 0) {
              cur.approvalStore.enqueueUndoableActions(undoBundle.undoableActions);
            }
          } else {
            void cur.sessionStore.refreshSessionsAndExecutions();
          }
        }
        // STR-19: 仅当仍在发起审批的会话时提示反馈，杜绝跨会话串扰。
        if (matchesOriginSession) {
          if (res.ok && res.status === 'completed') {
            cur.onWriteFeedback({ type: 'success', text: '已确认并执行选定操作' });
          } else if (!res.ok) {
            cur.onWriteFeedback({
              type: 'error',
              text: toUserFriendlyErrorMessage(res.error?.message, '操作已生效，但生成回复摘要时遇到异常'),
            });
          }
        }
        cur.onMemoryChanged?.();
      } else if (!res.ok && matchesOriginSession) {
        cur.onWriteFeedback({
          type: 'error',
          text: toUserFriendlyErrorMessage(res.error?.message, '操作执行失败'),
        });
      }
    } catch (error) {
      if (executionHandle.cancelled) {
        pendingSyncSessionIdAfterFinally = targetSessionIdFallback;
        return;
      }
      if (rt.generation !== generation || !rt.mounted) {
        return;
      }
      executionHandle.settled = true;
      const catchSnap = cur.sessionStore.getSnapshot();
      const stillOnOriginInCatch =
        catchSnap.chatSession.id === targetSessionIdFallback
        && catchSnap.state.incognito === isIncognitoRun;
      if (stillOnOriginInCatch) {
        if (targetAssistantMsgId && originalAssistantMsg) {
          cur.sessionStore.patchMessage(targetAssistantMsgId, () => originalAssistantMsg);
        }
        cur.onWriteFeedback({
          type: 'error',
          text: toUserFriendlyErrorMessage(error, '操作执行失败'),
        });
      }
    } finally {
      clearWatchdog();
      pump.clearTimer();
      completeActiveRun(targetSessionIdFallback, approveInput.runId, pendingRegistryCompletion);
      safeReleaseRunLock();
      safeReleaseBusyLock();
      if (rt.activeExecution === executionHandle) {
        rt.activeExecution = null;
        rt.chatBusy = false;
        rt.cancelling = false;
        if (rt.mounted) {
          dispatch({ type: 'SET_CANCELLING', cancelling: false });
          dispatch({ type: 'SET_BUSY', busy: false });
        }
      }
      if (pendingSyncSessionIdAfterFinally) {
        syncPendingRunsAfterResumeCancel(pendingSyncSessionIdAfterFinally);
      }
    }
  }, [cancelPendingCancelResumeRefresh, persistExecutionOnlyEntry, persistResumePatchEntry]);

  /** 停止当前在途执行（含重新挂载后从注册表接管的运行，STR-17）。 */
  const cancelActiveRun = useCallback(() => {
    const rt = runtimeRef.current;
    const active = rt.activeExecution;
    if (active && !active.cancelled && !active.settled) {
      active.cancelled = true;
      active.settled = true;
      rt.cancelling = true;
      active.clearFlushTimer();
      active.unsubscribeStream();
      active.armCancelWatchdog();
      dispatch({ type: 'SET_CANCELLING', cancelling: true });

      void invokeCancelRun(active.runId);
      active.onCancel();
      return;
    }
    const adopted = rt.adoptedRun;
    if (adopted) {
      rt.cancelling = true;
      dispatch({ type: 'SET_CANCELLING', cancelling: true });
      void cancelRegistryActiveRun(adopted.sessionId, adopted.runId);
    }
  }, []);

  const handleClearContext = useCallback(async () => {
    const rt = runtimeRef.current;
    if (rt.chatBusy || rt.cancelling || rt.activeExecution || rt.clearingContext || rt.clarificationSubmitting) {
      return;
    }
    const cur = latestRef.current;
    const snap = cur.sessionStore.getSnapshot();
    const targetSessionId = snap.chatSession.id;
    const originIncognito = snap.state.incognito;
    const ownerId = cur.ownerId ?? defaultOwnerIdRef.current;
    if (
      isSessionUndoBusy(targetSessionId)
      || (!originIncognito && isSessionBusyElsewhere(targetSessionId, ownerId))
    ) {
      return;
    }

    rt.clearingContext = true;
    const releaseBusyLock = acquireSessionBusyLock(targetSessionId, ownerId);
    try {
      const clearedAt = new Date().toISOString();
      if (!originIncognito) {
        await cur.sessionStore.runSerializedSessionWrite(targetSessionId, async () => {
          if (cur.sessionStore.isSessionDeletingOrDeleted(targetSessionId)) {
            return;
          }
          await aiChatRepository.markContextCleared(targetSessionId, clearedAt);
        });
        if (rt.mounted) {
          cur.sessionStore.emitSurfaceSync();
        } else {
          notifyOtherAiSurfaces();
        }
      }
      const liveSnap = latestRef.current.sessionStore.getSnapshot();
      if (
        rt.mounted
        && liveSnap.chatSession.id === targetSessionId
        && liveSnap.state.incognito === originIncognito
      ) {
        cur.sessionStore.markContextExcluded(clearedAt);
        cur.onWriteFeedback(null);
      }
    } catch (error) {
      if (rt.mounted) {
        const liveSnap = latestRef.current.sessionStore.getSnapshot();
        if (
          liveSnap.chatSession.id === targetSessionId
          && liveSnap.state.incognito === originIncognito
        ) {
          cur.onWriteFeedback({
            type: 'error',
            text: toUserFriendlyErrorMessage(error, '清空上下文失败，请稍后重试'),
          });
        }
      }
    } finally {
      rt.clearingContext = false;
      releaseBusyLock();
      if (rt.mounted && !rt.chatBusy && !rt.clarificationSubmitting) {
        latestRef.current.sessionStore.onTurnSettled?.();
      }
    }
  }, []);

  const handleAnswerClarification = useCallback(async (
    input: AgentClarificationAnswerInput,
  ): Promise<boolean> => {
    const rt = runtimeRef.current;
    if (rt.clarificationSubmitting || rt.chatBusy || rt.activeExecution || rt.clearingContext) {
      return false;
    }
    const cur = latestRef.current;
    const snap = cur.sessionStore.getSnapshot();
    const originSessionId = snap.chatSession.id;
    const originIncognito = snap.state.incognito;
    const originSession = snap.state.activeSession ?? snap.chatSession;
    const ownerId = cur.ownerId ?? defaultOwnerIdRef.current;
    if (
      isSessionUndoBusy(originSessionId)
      || (!originIncognito && isSessionBusyElsewhere(originSessionId, ownerId))
    ) {
      return false;
    }

    rt.clarificationSubmitting = true;
    dispatch({ type: 'SET_CLARIFICATION_BUSY', busy: true });
    const releaseBusyLock = acquireSessionBusyLock(originSessionId, ownerId);
    const prevClarifications = snap.state.clarifications;
    try {
      const answeredAt = new Date().toISOString();
      let matched: AIClarificationState | null = null;
      const normalizedOptionIds = input.optionIds && input.optionIds.length > 0
        ? [...input.optionIds]
        : (input.optionId ? [input.optionId] : undefined);
      const targetIndex = input.stateId
        ? prevClarifications.findIndex(
            (item) => item.id === input.stateId && item.status === 'pending',
          )
        : prevClarifications.findIndex(
            (item) => item.question.id === input.questionId && item.status === 'pending',
          );
      if (targetIndex < 0) {
        return false;
      }
      const targetState = prevClarifications[targetIndex]!;
      const matchedOption = input.optionId
        ? targetState.question.options.find((opt) => opt.id === input.optionId)
        : undefined;
      const resolvedActionKind = input.actionKind ?? matchedOption?.actionKind;
      // CLR-03: cancel-local / dismissed 与 focus-input 均在本地关闭卡片并落库，零模型调用。
      const isLocalDismiss =
        input.dismissed === true
        || resolvedActionKind === 'cancel-local'
        || resolvedActionKind === 'focus-input';

      const nextStates = prevClarifications.map((item, idx) => {
        if (idx !== targetIndex) {
          return item;
        }
        matched = item;
        if (isLocalDismiss) {
          return {
            ...item,
            status: 'dismissed' as const,
            ...(normalizedOptionIds ? { selectedOptionIds: normalizedOptionIds } : {}),
            dismissedAt: answeredAt,
          };
        }
        return {
          ...item,
          status: 'answered' as const,
          selectedOptionIds: normalizedOptionIds,
          freeformAnswer: input.text,
          answeredAt,
        };
      });
      if (!matched) {
        return false;
      }
      await cur.sessionStore.persistSessionPatch(
        { clarifications: nextStates },
        { baseSession: originSession },
      );
      if (!originIncognito) {
        if (rt.mounted) {
          cur.sessionStore.emitSurfaceSync();
        } else {
          notifyOtherAiSurfaces();
        }
      }

      const liveSnap = latestRef.current.sessionStore.getSnapshot();
      const stillOnOrigin =
        rt.mounted
        && liveSnap.chatSession.id === originSessionId
        && liveSnap.state.incognito === originIncognito
        && !latestRef.current.sessionStore.isSessionDeletingOrDeleted(originSessionId);
      if (!stillOnOrigin) {
        return true;
      }

      cur.sessionStore.applyClarifications(nextStates);

      if (isLocalDismiss) {
        if (resolvedActionKind === 'focus-input') {
          cur.sessionStore.focusComposer();
        }
        return true;
      }

      const matchedState = matched as AIClarificationState;
      const replyText = input.text?.trim()
        || matchedOption?.contextAppend?.trim()
        || matchedOption?.label?.trim()
        || '';
      if (replyText) {
        // AI-109: 显式传入刚落盘的 nextStates，避免同步读取尚未提交的 latestRef 旧澄清状态。
        void sendMessage(replyText, {
          allowDuringClarificationSubmit: true,
          initialClarifications: nextStates,
          onFollowUpOutcome: (outcome) => {
            if (outcome !== 'failed') {
              return;
            }
            const afterSnap = latestRef.current.sessionStore.getSnapshot();
            if (
              afterSnap.state.incognito !== originIncognito
              || afterSnap.chatSession.id !== originSessionId
              || latestRef.current.sessionStore.isSessionDeletingOrDeleted(originSessionId)
            ) {
              return;
            }
            const restoredClarifications = afterSnap.state.clarifications.map((item) => (
              item.id === matchedState.id && item.status === 'answered'
                ? { ...matchedState, status: 'pending' as const }
                : item
            ));
            latestRef.current.sessionStore.applyClarifications(restoredClarifications);
            if (!originIncognito) {
              void latestRef.current.sessionStore.persistSessionPatch(
                { clarifications: restoredClarifications },
                { baseSession: afterSnap.state.activeSession ?? afterSnap.chatSession },
              ).catch(() => undefined);
            }
            latestRef.current.onWriteFeedback({
              type: 'error',
              text: '澄清回答尚未成功送出，已恢复该提问，你可以重试或重新提交',
            });
          },
        });
      }
      return true;
    } catch (error) {
      const liveSnap = latestRef.current.sessionStore.getSnapshot();
      if (
        rt.mounted
        && liveSnap.chatSession.id === originSessionId
        && liveSnap.state.incognito === originIncognito
      ) {
        cur.sessionStore.applyClarifications(prevClarifications);
        cur.onWriteFeedback({
          type: 'error',
          text: toUserFriendlyErrorMessage(error, '保存回答失败，请重试'),
        });
      }
      return false;
    } finally {
      rt.clarificationSubmitting = false;
      releaseBusyLock();
      if (rt.mounted) {
        dispatch({ type: 'SET_CLARIFICATION_BUSY', busy: false });
      }
    }
  }, [sendMessage]);

  const handleDismissClarification = useCallback(
    (questionId: string, stateId?: string): Promise<boolean> =>
      handleAnswerClarification({
        questionId,
        ...(stateId ? { stateId } : {}),
        actionKind: 'cancel-local',
        dismissed: true,
      }),
    [handleAnswerClarification],
  );

  const handleSendComposerMessage = useCallback((
    rawText: string,
    sendOpts?: {
      ignoreActiveQuickMode?: boolean;
      fromComposer?: boolean;
      preserveComposerDraft?: boolean;
      attachedRefs?: AIAttachedLocalRef[];
      supersedePendingApprovals?: boolean;
      onRestoreAttachments?: () => void;
    },
  ): boolean => {
    const rt = runtimeRef.current;
    const cur = latestRef.current;
    const snap = cur.sessionStore.getSnapshot();
    const activeChatId = snap.chatSession.id;
    const isIncognitoTurn = snap.state.incognito || isIncognitoChatSessionId(activeChatId);
    const ownerId = cur.ownerId ?? defaultOwnerIdRef.current;
    const ignoreMode = sendOpts?.ignoreActiveQuickMode === true;
    const fromComposer =
      sendOpts?.fromComposer !== false && sendOpts?.preserveComposerDraft !== true;
    const currentMode = ignoreMode ? null : snap.state.activeQuickMode;
    const trimmed = rawText.trim();
    const hasUserSupplement = trimmed.length > 0;
    if (!hasUserSupplement && !currentMode?.allowEmptySend) {
      return false;
    }
    const effectiveText = hasUserSupplement
      ? trimmed
      : (currentMode?.defaultPrompt ?? '');
    if (!effectiveText) {
      return false;
    }
    if (
      rt.chatBusy
      || rt.activeExecution
      || rt.clearingContext
      || rt.clarificationSubmitting
      || isSessionUndoBusy(activeChatId)
      || (!isIncognitoTurn && isSessionBusyElsewhere(activeChatId, ownerId))
    ) {
      return false;
    }
    if (!ignoreMode) {
      cur.sessionStore.setActiveQuickMode(null);
    }
    const attachedRefs = sendOpts?.attachedRefs;
    void sendMessage(
      effectiveText,
      currentMode
        ? {
            quickMode: toChatMessageQuickMode(currentMode),
            hasUserSupplement,
            fromComposer,
            ...(sendOpts?.preserveComposerDraft ? { preserveComposerDraft: true } : {}),
            ...(sendOpts?.supersedePendingApprovals ? { supersedePendingApprovals: true } : {}),
            ...(attachedRefs && attachedRefs.length > 0 ? { attachedRefs } : {}),
            ...(sendOpts?.onRestoreAttachments ? { onRestoreAttachments: sendOpts.onRestoreAttachments } : {}),
          }
        : {
            fromComposer,
            ...(sendOpts?.preserveComposerDraft ? { preserveComposerDraft: true } : {}),
            ...(sendOpts?.supersedePendingApprovals ? { supersedePendingApprovals: true } : {}),
            ...(attachedRefs && attachedRefs.length > 0 ? { attachedRefs } : {}),
            ...(sendOpts?.onRestoreAttachments ? { onRestoreAttachments: sendOpts.onRestoreAttachments } : {}),
          },
    );
    return true;
  }, [sendMessage]);

  const handleRetryChatMessage = useCallback((
    text: string,
    quickMode?: AIChatMessageQuickMode,
    attachedRefs?: readonly AIAttachedLocalRef[],
    regenerateFromMessageId?: string,
  ) => {
    const modeDef = quickMode ? getQuickTaskModeById(quickMode.id) : null;
    const hasUserSupplement = modeDef ? text.trim() !== modeDef.defaultPrompt : true;
    const hasRefs = Boolean(attachedRefs && attachedRefs.length > 0);
    const refsBlocked = hasRefs && isAttachedRefsBlockedByPermissions(latestRef.current.settings?.ai);
    const nextRefs = hasRefs && !refsBlocked ? [...attachedRefs!] : undefined;
    if (refsBlocked) {
      showGlobalToast({
        type: 'info',
        content: ATTACHED_REFS_STRIPPED_NOTICE,
        duration: 3,
      });
    }
    // A-FE-07 & STR-24: 无论尾随失败、历史非尾随失败还是显式 regenerateFromMessageId，均原位替换避免重复用户气泡。
    const messages = latestRef.current.sessionStore.getSnapshot().state.messages;
    let replaceRetryTarget: { userMessage: AIChatMessage; assistantMessage: AIChatMessage } | undefined;
    if (regenerateFromMessageId) {
      replaceRetryTarget = findRetryTargetByAssistantId(messages, regenerateFromMessageId);
    }
    if (!replaceRetryTarget && messages.length >= 2) {
      const lastMsg = messages[messages.length - 1];
      const prevMsg = messages[messages.length - 2];
      if (
        lastMsg
        && prevMsg
        && lastMsg.role === 'assistant'
        && lastMsg.status === 'failed'
        && prevMsg.role === 'user'
        && Boolean(lastMsg.contextExcluded) === Boolean(prevMsg.contextExcluded)
        && (prevMsg.text ?? '').trim() === text.trim()
      ) {
        replaceRetryTarget = { userMessage: prevMsg, assistantMessage: lastMsg };
      }
    }
    if (!replaceRetryTarget) {
      for (let idx = messages.length - 1; idx >= 1; idx -= 1) {
        const candidateAssistant = messages[idx]!;
        if (candidateAssistant.role !== 'assistant' || candidateAssistant.status !== 'failed') {
          continue;
        }
        const pair = findRetryTargetByAssistantId(messages, candidateAssistant.id);
        if (pair && (pair.userMessage.text ?? '').trim() === text.trim()) {
          replaceRetryTarget = pair;
          break;
        }
      }
    }
    const opts = (quickMode || nextRefs || replaceRetryTarget || regenerateFromMessageId)
      ? {
          ...(quickMode ? { quickMode, hasUserSupplement } : {}),
          ...(nextRefs ? { attachedRefs: nextRefs } : {}),
          ...(replaceRetryTarget ? { replaceRetryTarget } : {}),
          ...(regenerateFromMessageId ? { regenerateFromMessageId } : {}),
        }
      : undefined;
    void sendMessage(text, opts);
  }, [sendMessage]);

  const handleRegenerateMessage = useCallback((assistantMessageId: string): boolean => {
    const messages = latestRef.current.sessionStore.getSnapshot().state.messages;
    const pair = findRetryTargetByAssistantId(messages, assistantMessageId);
    if (!pair) {
      return false;
    }
    const text = (pair.userMessage.text ?? '').trim();
    if (!text) {
      return false;
    }
    handleRetryChatMessage(text, pair.userMessage.quickMode, pair.userMessage.attachedRefs, assistantMessageId);
    return true;
  }, [handleRetryChatMessage]);

  const isBusy = useCallback(
    () => (
      runtimeRef.current.chatBusy
      || runtimeRef.current.clearingContext
      || runtimeRef.current.clarificationSubmitting
      || isSessionUndoBusy(latestRef.current.sessionStore.chatSession.id)
      || isOwnerUndoBusy(latestRef.current.ownerId ?? defaultOwnerIdRef.current)
    ),
    [],
  );
  const chatPersistWarning = state.chatPersistWarning && !options.sessionStore.incognito;
  const persistRetrySessionTitles = useMemo(() => {
    if (!chatPersistWarning) {
      return [] as string[];
    }
    const titleBySessionId = new Map<string, string>();
    for (const session of options.sessionStore.sessions) {
      if (session.title?.trim()) {
        titleBySessionId.set(session.id, session.title.trim());
      }
    }
    for (const entry of modulePersistRetryQueue) {
      if (isIncognitoChatSessionId(entry.targetSessionId)) {
        continue;
      }
      if (!titleBySessionId.has(entry.targetSessionId)) {
        if (entry.kind === 'execution-only' && entry.sessionTitle?.trim()) {
          titleBySessionId.set(entry.targetSessionId, entry.sessionTitle.trim());
        } else if (entry.kind !== 'execution-only' && entry.session?.title?.trim()) {
          titleBySessionId.set(entry.targetSessionId, entry.session.title.trim());
        }
      }
    }
    return state.persistRetrySessionIds
      .map((sid) => titleBySessionId.get(sid))
      .filter((title): title is string => Boolean(title));
  }, [chatPersistWarning, options.sessionStore.sessions, state.persistRetrySessionIds]);

  return useMemo(() => ({
    chatBusy: state.chatBusy,
    isCancelling: state.isCancelling,
    clarificationBusy: state.clarificationBusy,
    externalSessionBusy,
    isAnySurfaceBusyForSession,
    isBusy,
    chatPersistWarning,
    persistRetryCount: chatPersistWarning ? state.persistRetryCount : 0,
    persistRetrySessionTitles,
    retryingPersist: state.retryingPersist,
    sendMessage,
    handleSendComposerMessage,
    handleRetryChatMessage,
    handleRegenerateMessage,
    handleApproveAgentRun,
    cancelActiveRun,
    handleClearContext,
    handleAnswerClarification,
    handleDismissClarification,
    retryChatPersist,
    clearPersistRetryForSession,
    enqueueUndoneExecutionRetry,
    syncUndoneExecutionInPersistRetry,
    invalidateCancelResumeRefresh,
  }), [
    cancelActiveRun,
    chatPersistWarning,
    clearPersistRetryForSession,
    enqueueUndoneExecutionRetry,
    externalSessionBusy,
    handleAnswerClarification,
    handleApproveAgentRun,
    handleClearContext,
    handleDismissClarification,
    handleRegenerateMessage,
    handleRetryChatMessage,
    handleSendComposerMessage,
    invalidateCancelResumeRefresh,
    isAnySurfaceBusyForSession,
    isBusy,
    persistRetrySessionTitles,
    retryChatPersist,
    sendMessage,
    state.chatBusy,
    state.isCancelling,
    state.clarificationBusy,
    state.persistRetryCount,
    state.retryingPersist,
    syncUndoneExecutionInPersistRetry,
  ]);
}

export type AgentTurnRunner = ReturnType<typeof useAgentTurnRunner>;
