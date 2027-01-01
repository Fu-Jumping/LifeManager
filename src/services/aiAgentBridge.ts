import type {
  AIAssistantClarificationQuestion,
  AIChatBlock,
  AIChatMessage,
  AIChatMessageQuickMode,
  AIClarificationState,
  AIToolCallTrace,
} from '../types/ai';
import type {
  AgentListPendingOptions,
  AgentPendingRunSummary,
  AgentRefreshPendingInput,
  AgentRefreshPendingResult,
  AgentRejectInput,
  AgentRejectResult,
  AgentResumeInput,
  AgentRunInput,
  AgentRunResult,
  AgentToolTraceItem,
  AgentUndoInput,
  AgentUndoResult,
} from '../types/aiAgent';
import type { ElectronAPI } from '../types/electronApi';
import type {
  AgentMemoryCenterSnapshot,
  MemoryConsolidateRequest,
  MemoryConsolidationResult,
  MemoryForgetResult,
  MemoryItemForgetRequest,
  MemoryItemMutationResult,
  MemoryItemRestoreRequest,
  MemoryItemUpdateRequest,
  MemoryRestoreResult,
  MemorySnapshotQueryInput,
  ProfileFieldMutationResult,
  ProfileFieldUpsertRequest,
  ProfileProposalResolveResultView,
  ProfileResolveProposalRequest,
  ProfileSetLockRequest,
} from '../types/aiMemory';
import type { AIChatStreamEvent } from '../types/aiStream';
import {
  formatSkillLoadingStatus,
  redactSensitiveText,
  toUserFriendlyErrorMessage,
} from '../shared/ai/userFacingCopy';

const DEFAULT_PENDING_RUN_TTL_MS = 24 * 60 * 60 * 1000;

const TOOL_STATUS_MAP: Record<AgentToolTraceItem['status'], AIToolCallTrace['status']> = {
  succeeded: 'succeeded',
  failed: 'failed',
  blocked: 'blocked',
  awaiting_approval: 'pending',
};

export interface MapAgentRunResultParams {
  sessionId: string;
  userMessageId: string;
  assistantMessageId: string;
  userText: string;
  createdAt?: string;
  result: AgentRunResult;
  quickMode?: AIChatMessageQuickMode;
}

export interface MappedAgentChatTurn {
  userMessage: AIChatMessage;
  assistantMessage: AIChatMessage;
  pendingRun?: AgentPendingRunSummary;
  clarification?: AIClarificationState;
}

export interface AgentBridgeStreamHandle {
  runId: string;
  assistantMessageId: string;
  isCancelled: () => boolean;
  onDelta?: (event: AIChatStreamEvent) => void;
  onSubscribeReady?: (unsubscribe: () => void) => void;
}

export interface RunAgentTurnThroughBridgeParams {
  input: AgentRunInput;
  streamHandle?: AgentBridgeStreamHandle;
  userText: string;
  userMessageId?: string;
  quickMode?: AIChatMessageQuickMode;
  onSkillLoaded?: (skillName: string) => void;
}

export interface ResumeAgentRunThroughBridgeParams {
  input: AgentResumeInput;
  streamHandle?: Pick<AgentBridgeStreamHandle, 'isCancelled' | 'onDelta' | 'onSubscribeReady'>;
  onSkillLoaded?: (skillName: string) => void;
}

export interface BridgeAgentTurnOutput extends MappedAgentChatTurn {
  result: AgentRunResult;
  cancelled?: boolean;
}

const getElectronApi = (): ElectronAPI | null =>
  typeof window !== 'undefined' && window.electronAPI ? window.electronAPI : null;

const isPlainRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);

const safeParseJson = (payload: string): unknown => {
  if (typeof payload !== 'string' || !payload.trim()) {
    return null;
  }
  try {
    return JSON.parse(payload) as unknown;
  } catch {
    return null;
  }
};

const createBridgeId = (prefix: string): string =>
  `${prefix}:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`;

const computeOffsetIso = (baseIso: string, offsetMs: number): string => {
  const safeOffsetMs = typeof offsetMs === 'number' && Number.isFinite(offsetMs)
    ? Math.max(0, offsetMs)
    : 0;
  const baseMs = Date.parse(baseIso);
  if (Number.isFinite(baseMs)) {
    return new Date(baseMs + safeOffsetMs).toISOString();
  }
  return new Date(Date.now() + safeOffsetMs).toISOString();
};

const extractSkillNameFromPayload = (payload: string): string | null => {
  const trimmed = typeof payload === 'string' ? payload.trim() : '';
  if (!trimmed) {
    return null;
  }
  const parsed = safeParseJson(trimmed);
  if (isPlainRecord(parsed)) {
    if (typeof parsed.title === 'string' && parsed.title.trim()) {
      return parsed.title.trim();
    }
    if (typeof parsed.name === 'string' && parsed.name.trim()) {
      return parsed.name.trim();
    }
    if (typeof parsed.skillName === 'string' && parsed.skillName.trim()) {
      return parsed.skillName.trim();
    }
    return null;
  }
  if (typeof parsed === 'string' && parsed.trim()) {
    return parsed.trim();
  }
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    return null;
  }
  return trimmed;
};

const extractToolNameFromPayload = (payload: string): string => {
  const trimmed = typeof payload === 'string' ? payload.trim() : '';
  if (!trimmed) {
    return '';
  }
  const parsed = safeParseJson(trimmed);
  if (isPlainRecord(parsed)) {
    if (typeof parsed.toolName === 'string' && parsed.toolName.trim()) {
      return parsed.toolName.trim();
    }
    if (typeof parsed.name === 'string' && parsed.name.trim()) {
      return parsed.name.trim();
    }
    return '';
  }
  if (typeof parsed === 'string') {
    return parsed.trim();
  }
  if (Array.isArray(parsed) || trimmed.startsWith('{') || trimmed.startsWith('[')) {
    return '';
  }
  return trimmed;
};

const subscribeAgentRunStream = (
  api: ElectronAPI,
  runId: string,
  streamHandle?: Pick<AgentBridgeStreamHandle, 'isCancelled' | 'onDelta' | 'onSubscribeReady'>,
  onSkillLoaded?: (skillName: string) => void,
): (() => void) | undefined => {
  if (typeof api.aiStreamSubscribe !== 'function') {
    return undefined;
  }
  let unsubscribed = false;
  const rawUnsub = api.aiStreamSubscribe(runId, (event) => {
    if (unsubscribed || streamHandle?.isCancelled?.()) {
      return;
    }
    if (
      event.kind === 'text-delta'
      || event.kind === 'reasoning-delta'
      || event.kind === 'status'
      || event.kind === 'reset'
      || event.kind === 'replace-final-reply'
    ) {
      streamHandle?.onDelta?.(event);
      return;
    }
    if (event.kind === 'skill-loaded') {
      const skillName = extractSkillNameFromPayload(event.payload);
      if (skillName) {
        onSkillLoaded?.(skillName);
        streamHandle?.onDelta?.({
          runId: event.runId || runId,
          kind: 'status',
          payload: formatSkillLoadingStatus(skillName),
          at: event.at,
        });
      }
      return;
    }
    if (event.kind === 'tool-call-start' || event.kind === 'tool-call-result') {
      // 进度文案统一由 streamDeltaPump 维护，避免重复派发 status 事件引发多余刷新（AI-116）。
      extractToolNameFromPayload(event.payload);
      streamHandle?.onDelta?.(event);
    }
    // 其余流事件（error / done / proposal-created / ui-artifact-open / ui-state-snapshot / ui-state-delta）
    // 由终态 AgentRunResult 统一收敛，此处不重复透传。
  });
  const safeUnsub = () => {
    if (unsubscribed) return;
    unsubscribed = true;
    rawUnsub?.();
  };
  streamHandle?.onSubscribeReady?.(safeUnsub);
  return safeUnsub;
};

const mapToolTraceToChatTrace = (
  toolTrace: readonly AgentToolTraceItem[],
  createdAt: string,
): AIToolCallTrace[] =>
  toolTrace.map((item) => {
    const status = TOOL_STATUS_MAP[item.status] ?? 'failed';
    const startedAt =
      typeof item.startedAt === 'string' && item.startedAt.trim()
        ? item.startedAt.trim()
        : createdAt;
    const finishedAt = item.status === 'awaiting_approval'
      ? undefined
      : (
          typeof item.finishedAt === 'string' && item.finishedAt.trim()
            ? item.finishedAt.trim()
            : computeOffsetIso(startedAt, item.durationMs)
        );
    const argumentSummary = item.argumentSummary
      ? redactSensitiveText(item.argumentSummary)
      : undefined;
    const resultSummary = item.resultSummary
      ? redactSensitiveText(item.resultSummary)
      : undefined;

    return {
      id: item.toolCallId,
      toolName: item.toolName,
      status,
      startedAt,
      ...(typeof item.step === 'number' && Number.isFinite(item.step) ? { step: item.step } : {}),
      ...(finishedAt ? { finishedAt } : {}),
      ...(argumentSummary ? { argumentSummary } : {}),
      ...(resultSummary ? { resultSummary } : {}),
      ...(item.errorMessage
        ? { errorMessage: toUserFriendlyErrorMessage(item.errorMessage, '操作未能完成') }
        : {}),
      ...(item.toolName === 'web.search' ? { externalDataUsed: true } : {}),
    };
  });

const extractExportArtifactBlocks = (
  toolTrace: readonly AgentToolTraceItem[] | undefined,
): AIChatBlock[] => {
  if (!Array.isArray(toolTrace) || toolTrace.length === 0) {
    return [];
  }
  const seen = new Set<string>();
  const artifactBlocks: AIChatBlock[] = [];
  for (const item of toolTrace) {
    const artifact = item?.exportArtifact;
    const artifactId = typeof artifact?.artifactId === 'string' ? artifact.artifactId.trim() : '';
    if (item?.status !== 'succeeded' || !artifact || !artifactId || seen.has(artifactId)) {
      continue;
    }
    seen.add(artifactId);
    artifactBlocks.push({
      kind: 'export-artifact',
      artifact,
    });
  }
  return artifactBlocks;
};

const buildChronologicalProcessBlocks = (
  result: AgentRunResult,
  toolCalls: readonly AIToolCallTrace[],
): AIChatBlock[] => {
  const reasoningSteps = Array.isArray(result.reasoningSteps)
    ? result.reasoningSteps
        .filter(
          (item) =>
            item
            && typeof item.step === 'number'
            && Number.isFinite(item.step)
            && typeof item.text === 'string'
            && item.text.trim().length > 0,
        )
        .map((item) => ({ step: item.step, text: item.text.trim() }))
    : [];

  if (reasoningSteps.length === 0) {
    const legacyBlocks: AIChatBlock[] = [];
    if (typeof result.reasoning === 'string' && result.reasoning.trim().length > 0) {
      legacyBlocks.push({ kind: 'thinking', text: result.reasoning.trim() });
    }
    if (toolCalls.length > 0) {
      legacyBlocks.push({ kind: 'tool-call', toolCalls: [...toolCalls] });
    }
    return legacyBlocks;
  }

  const reasoningByStep = new Map<number, string>();
  for (const item of reasoningSteps) {
    const existing = reasoningByStep.get(item.step);
    reasoningByStep.set(item.step, existing ? `${existing}\n\n${item.text}` : item.text);
  }

  const toolsByStep = new Map<number, AIToolCallTrace[]>();
  const unsteppedTools: AIToolCallTrace[] = [];
  for (const call of toolCalls) {
    if (typeof call.step === 'number' && Number.isFinite(call.step)) {
      const bucket = toolsByStep.get(call.step);
      if (bucket) {
        bucket.push(call);
      } else {
        toolsByStep.set(call.step, [call]);
      }
    } else {
      unsteppedTools.push(call);
    }
  }

  const allSteps = Array.from(
    new Set([...reasoningByStep.keys(), ...toolsByStep.keys()]),
  ).sort((a, b) => a - b);

  const blocks: AIChatBlock[] = [];
  for (const step of allSteps) {
    const thinkingText = reasoningByStep.get(step);
    if (thinkingText) {
      blocks.push({ kind: 'thinking', text: thinkingText, step });
    }
    const stepTools = toolsByStep.get(step);
    if (stepTools && stepTools.length > 0) {
      blocks.push({ kind: 'tool-call', toolCalls: stepTools, step });
    }
  }
  if (unsteppedTools.length > 0) {
    blocks.push({ kind: 'tool-call', toolCalls: unsteppedTools });
  }
  return blocks;
};

const resolveAssistantReplyText = (result: AgentRunResult): string => {
  if (typeof result.replyText === 'string' && result.replyText.trim().length > 0) {
    return result.replyText;
  }
  if (result.status === 'clarify_required') {
    const structuredQuestion = result.clarificationQuestion?.question?.trim();
    if (structuredQuestion) {
      return structuredQuestion;
    }
    if (result.clarificationPrompt?.question) {
      return result.clarificationPrompt.question;
    }
  }
  if (result.status === 'awaiting_approval') {
    return '以下操作需要你确认后才会执行。';
  }
  if (result.status === 'cancelled') {
    return result.error?.message?.trim()
      ? toUserFriendlyErrorMessage(result.error.message, '已手动停止本次生成。')
      : '已手动停止本次生成。';
  }
  if (result.status === 'error') {
    return result.error?.message?.trim()
      ? toUserFriendlyErrorMessage(result.error.message, 'AI 助手暂时没能完成回复，请稍后重试。')
      : 'AI 助手暂时没能完成回复，请稍后重试。';
  }
  return typeof result.replyText === 'string' ? result.replyText : '';
};

const createUnavailableAgentRunResult = (runId = ''): AgentRunResult => ({
  ok: false,
  status: 'error',
  runId,
  sessionId: '',
  assistantMessageId: '',
  route: 'agent_loop',
  emotionLevel: 'neutral',
  circadianWindow: 'morning',
  replyText: '',
  toolTrace: [],
  usageSummary: {
    promptTokens: 0,
    completionTokens: 0,
    cachedInputTokens: 0,
    steps: 0,
    durationMs: 0,
  },
  error: {
    code: 'unavailable',
    message: '当前环境暂不支持 AI 助手自动执行功能',
    retryable: false,
  },
});

/**
 * 判断主进程统一 Agent 运行时桥接是否可用。
 */
export const isAgentRuntimeAvailable = (): boolean =>
  typeof getElectronApi()?.aiAgentRun === 'function';

/**
 * 判断主进程记忆中心与画像 IPC 桥接是否可用。
 */
export const isMemoryCenterAvailable = (): boolean =>
  typeof getElectronApi()?.aiMemoryGetSnapshot === 'function';

/**
 * 将主进程 AgentRunResult 映射为聊天渲染层可直接落库与渲染的消息回合结果。
 */
export const mapAgentRunResultToChatTurn = (
  params: MapAgentRunResultParams,
): MappedAgentChatTurn => {
  const { result } = params;
  const createdAt = params.createdAt ?? new Date().toISOString();
  const sessionId = params.sessionId || result.sessionId;
  const assistantMessageId = params.assistantMessageId || result.assistantMessageId;

  const userMessage: AIChatMessage = {
    id: params.userMessageId,
    sessionId,
    role: 'user',
    createdAt,
    text: params.userText,
    blocks: [{ kind: 'text', text: params.userText }],
    status: 'complete',
    ...(params.quickMode ? { quickMode: params.quickMode } : {}),
  };

  const toolCalls = mapToolTraceToChatTrace(
    Array.isArray(result.toolTrace) ? result.toolTrace : [],
    createdAt,
  );
  const replyText = resolveAssistantReplyText(result);

  let clarification: AIClarificationState | undefined;
  if (result.status === 'clarify_required') {
    const structured = result.clarificationQuestion;
    if (
      structured
      && typeof structured.question === 'string'
      && structured.question.trim().length > 0
      && Array.isArray(structured.options)
    ) {
      const questionId =
        typeof structured.id === 'string' && structured.id.trim().length > 0
          ? structured.id.trim()
          : `agent-clarify:${result.runId || assistantMessageId}`;
      const question: AIAssistantClarificationQuestion = {
        id: questionId,
        question: structured.question.trim(),
        selectionMode: structured.selectionMode === 'multi' ? 'multiple' : 'single',
        options: structured.options.map((opt, index) => {
          const actionKind = opt.actionKind;
          const rawContextAppend = typeof opt.contextAppend === 'string' ? opt.contextAppend : '';
          const contextAppend =
            rawContextAppend.trim().length > 0
              ? rawContextAppend
              : (actionKind === 'cancel-local' || actionKind === 'focus-input' ? '' : opt.label);
          return {
            id: typeof opt.id === 'string' && opt.id.trim().length > 0
              ? opt.id.trim()
              : `${questionId}:opt-${index + 1}`,
            label: opt.label,
            contextAppend,
            ...(actionKind ? { actionKind } : {}),
          };
        }),
      };
      clarification = {
        id: `clarification-target-choice-${questionId}`,
        kind: 'target-choice',
        question,
        relatedProposalIds: [],
        relatedCandidatePaths: [],
        status: 'pending',
        allowFreeform: typeof structured.allowFreeform === 'boolean' ? structured.allowFreeform : true,
        ...(params.userText.trim() ? { originTurnText: params.userText } : {}),
      };
    } else if (result.clarificationPrompt) {
      const questionId = `agent-clarify:${result.runId || assistantMessageId}`;
      const question: AIAssistantClarificationQuestion = {
        id: questionId,
        question: result.clarificationPrompt.question,
        selectionMode: 'single',
        options: (result.clarificationPrompt.options ?? []).map((optionText, index) => ({
          id: `${questionId}:opt-${index + 1}`,
          label: optionText,
          contextAppend: optionText,
        })),
      };
      clarification = {
        id: `clarification-target-choice-${questionId}`,
        kind: 'target-choice',
        question,
        relatedProposalIds: [],
        relatedCandidatePaths: [],
        status: 'pending',
        allowFreeform: true,
        ...(params.userText.trim() ? { originTurnText: params.userText } : {}),
      };
    }
  }

  const rawErrorText = result.error?.message?.trim();
  const errorText = rawErrorText
    ? toUserFriendlyErrorMessage(rawErrorText, 'AI 助手暂时没能完成回复，请稍后重试。')
    : '';
  const blocks: AIChatBlock[] = buildChronologicalProcessBlocks(result, toolCalls);
  if (
    replyText.trim().length > 0
    && !(
      (result.status === 'error' || result.status === 'cancelled')
      && errorText
      && replyText.trim() === errorText.trim()
    )
  ) {
    blocks.push({ kind: 'text', text: replyText });
  }
  const exportArtifactBlocks = extractExportArtifactBlocks(result.toolTrace);
  if (exportArtifactBlocks.length > 0) {
    blocks.push(...exportArtifactBlocks);
  }
  if (clarification) {
    blocks.push({ kind: 'clarification', questions: [clarification.question] });
  }
  if ((result.status === 'error' || result.status === 'cancelled') && errorText) {
    blocks.push({ kind: 'warning', warnings: [errorText] });
  }

  const resolvedDurationMs =
    typeof result.usageSummary?.durationMs === 'number'
    && Number.isFinite(result.usageSummary.durationMs)
    && result.usageSummary.durationMs > 0
      ? Math.round(result.usageSummary.durationMs)
      : undefined;

  const assistantMessage: AIChatMessage = {
    id: assistantMessageId,
    sessionId,
    role: 'assistant',
    createdAt,
    text: replyText,
    blocks,
    status: result.status === 'error' ? 'failed' : 'complete',
    ...(errorText ? { errorMessage: errorText } : {}),
    ...(resolvedDurationMs !== undefined ? { durationMs: resolvedDurationMs } : {}),
  };

  let pendingRun: AgentPendingRunSummary | undefined;
  if (
    result.status === 'awaiting_approval'
    && Array.isArray(result.pendingActions)
    && result.pendingActions.length > 0
  ) {
    pendingRun = {
      runId: result.runId,
      sessionId,
      assistantMessageId,
      status: 'awaiting_approval',
      pendingActions: result.pendingActions,
      expiresAt:
        typeof result.pendingExpiresAt === 'string' && result.pendingExpiresAt.trim()
          ? result.pendingExpiresAt.trim()
          : computeOffsetIso(createdAt, DEFAULT_PENDING_RUN_TTL_MS),
      createdAt,
      updatedAt: createdAt,
    };
  }

  return {
    userMessage,
    assistantMessage,
    ...(pendingRun ? { pendingRun } : {}),
    ...(clarification ? { clarification } : {}),
  };
};

/**
 * 经由 IPC 流式桥接执行一轮 Agent 对话，自动订阅并在结束后退订流增量事件。
 */
export const runAgentTurnThroughBridge = async (
  params: RunAgentTurnThroughBridgeParams,
): Promise<BridgeAgentTurnOutput> => {
  const api = getElectronApi();
  if (!api || typeof api.aiAgentRun !== 'function') {
    throw new Error('当前环境暂不支持 AI 助手对话功能');
  }

  const runId = params.streamHandle?.runId?.trim()
    || params.input.runId?.trim()
    || createBridgeId('agent-run');
  const assistantMessageId = params.streamHandle?.assistantMessageId?.trim()
    || params.input.assistantMessageId?.trim()
    || createBridgeId('ai-chat');
  const userMessageId = params.userMessageId?.trim() || createBridgeId('ai-chat-user');

  const unsubscribe = subscribeAgentRunStream(api, runId, params.streamHandle, params.onSkillLoaded);

  let result: AgentRunResult;
  try {
    result = await api.aiAgentRun({
      ...params.input,
      runId,
      assistantMessageId,
    });
  } finally {
    unsubscribe?.();
  }

  const mapped = mapAgentRunResultToChatTurn({
    sessionId: result.sessionId || params.input.sessionId,
    userMessageId,
    assistantMessageId,
    userText: params.userText,
    createdAt: params.input.nowIso,
    result,
    ...(params.quickMode ? { quickMode: params.quickMode } : {}),
  });

  const cancelled = result.status === 'cancelled' || params.streamHandle?.isCancelled?.() === true;

  return {
    ...mapped,
    result,
    ...(cancelled ? { cancelled: true } : {}),
  };
};

/**
 * 经由 IPC 流式桥接恢复执行已审批的 Agent 运行，期间同步订阅流式进度与回复增量。
 */
export const resumeAgentRunThroughBridge = async (
  params: ResumeAgentRunThroughBridgeParams,
): Promise<AgentRunResult> => {
  const normalizedRunId = typeof params.input.runId === 'string' ? params.input.runId.trim() : '';
  const api = getElectronApi();
  if (!api || typeof api.aiAgentResume !== 'function') {
    return createUnavailableAgentRunResult(normalizedRunId || params.input.runId);
  }
  const unsubscribe = subscribeAgentRunStream(
    api,
    normalizedRunId || params.input.runId,
    params.streamHandle,
    params.onSkillLoaded,
  );
  try {
    return await api.aiAgentResume(params.input);
  } finally {
    unsubscribe?.();
  }
};

export const resumeAgentRun = async (input: AgentResumeInput): Promise<AgentRunResult> =>
  resumeAgentRunThroughBridge({ input });

export const cancelAgentRun = async (runId: string): Promise<boolean> => {
  const normalized = runId.trim();
  if (!normalized) {
    return false;
  }
  const api = getElectronApi();
  if (!api || typeof api.aiCancelRun !== 'function') {
    return false;
  }
  try {
    return await api.aiCancelRun(normalized);
  } catch {
    return false;
  }
};

export const rejectAgentRun = async (
  input: AgentRejectInput,
): Promise<AgentRejectResult & { transientError?: boolean }> => {
  const api = getElectronApi();
  if (!api || typeof api.aiAgentReject !== 'function') {
    return {
      ok: false,
      runId: input.runId,
      status: 'not_found',
      message: '当前环境暂不支持 AI 助手自动执行功能',
    };
  }
  try {
    return await api.aiAgentReject(input);
  } catch (error) {
    return {
      ok: false,
      runId: input.runId,
      status: 'status_mismatch',
      transientError: true,
      message: toUserFriendlyErrorMessage(error, '取消待确认操作失败，请稍后重试'),
    };
  }
};

export const refreshPendingAgentRun = async (
  input: AgentRefreshPendingInput,
): Promise<AgentRefreshPendingResult> => {
  const api = getElectronApi();
  if (!api || typeof api.aiAgentRefreshPending !== 'function') {
    return {
      ok: false,
      runId: input.runId,
      status: 'not_found',
      message: '当前环境暂不支持刷新待确认操作',
    };
  }
  try {
    return await api.aiAgentRefreshPending(input);
  } catch (error) {
    return {
      ok: false,
      runId: input.runId,
      status: 'error',
      message: toUserFriendlyErrorMessage(error, '刷新待确认操作失败，请稍后重试'),
    };
  }
};

export const listPendingAgentRuns = async (
  sessionId?: string,
  options?: AgentListPendingOptions,
): Promise<AgentPendingRunSummary[]> => {
  const api = getElectronApi();
  if (!api || typeof api.aiAgentListPending !== 'function') {
    return [];
  }
  const normalizedOptions =
    options && typeof options.incognito === 'boolean'
      ? { incognito: options.incognito }
      : undefined;
  try {
    return normalizedOptions
      ? await api.aiAgentListPending(sessionId, normalizedOptions)
      : await api.aiAgentListPending(sessionId);
  } catch {
    return [];
  }
};

export const undoAgentActionViaBridge = async (
  input: AgentUndoInput,
): Promise<AgentUndoResult> => {
  const api = getElectronApi();
  if (!api || typeof api.aiAgentUndo !== 'function') {
    return {
      ok: false,
      message: '当前环境暂不支持撤销该操作',
    };
  }
  try {
    return await api.aiAgentUndo(input);
  } catch (error) {
    return {
      ok: false,
      message: toUserFriendlyErrorMessage(error, '撤销该操作失败，请稍后重试'),
    };
  }
};

export const getMemoryCenterSnapshot = async (
  query?: MemorySnapshotQueryInput,
): Promise<AgentMemoryCenterSnapshot | null> => {
  const api = getElectronApi();
  if (!api || typeof api.aiMemoryGetSnapshot !== 'function') {
    return null;
  }
  try {
    return await api.aiMemoryGetSnapshot(query);
  } catch (error) {
    throw new Error(toUserFriendlyErrorMessage(error, '读取个人画像与记忆失败'));
  }
};

export const upsertProfileFieldViaBridge = async (
  req: ProfileFieldUpsertRequest,
): Promise<ProfileFieldMutationResult> => {
  const api = getElectronApi();
  if (!api || typeof api.aiProfileUpsert !== 'function') {
    return { ok: false, error: '当前环境暂不支持个人画像与记忆功能' };
  }
  try {
    return await api.aiProfileUpsert(req);
  } catch (error) {
    return { ok: false, error: toUserFriendlyErrorMessage(error, '保存个人偏好失败，请稍后重试') };
  }
};

export const setProfileLockViaBridge = async (
  req: ProfileSetLockRequest,
): Promise<ProfileFieldMutationResult> => {
  const api = getElectronApi();
  if (!api || typeof api.aiProfileSetLock !== 'function') {
    return { ok: false, error: '当前环境暂不支持个人画像与记忆功能' };
  }
  try {
    return await api.aiProfileSetLock(req);
  } catch (error) {
    return { ok: false, error: toUserFriendlyErrorMessage(error, '更新画像锁定状态失败，请稍后重试') };
  }
};

export const resolveProfileProposalViaBridge = async (
  req: ProfileResolveProposalRequest,
): Promise<ProfileProposalResolveResultView> => {
  const api = getElectronApi();
  if (!api || typeof api.aiProfileResolveProposal !== 'function') {
    return {
      ok: false,
      reason: 'unavailable',
      error: '个人画像与记忆功能尚未准备好，请稍后再试。',
      proposal: null,
      field: null,
    };
  }
  try {
    return await api.aiProfileResolveProposal(req);
  } catch (error) {
    return {
      ok: false,
      reason: 'error',
      error: toUserFriendlyErrorMessage(error, '处理画像更新建议失败，请稍后重试'),
      proposal: null,
      field: null,
    };
  }
};

export const updateMemoryItemViaBridge = async (
  req: MemoryItemUpdateRequest,
): Promise<MemoryItemMutationResult> => {
  const api = getElectronApi();
  if (!api || typeof api.aiMemoryUpdate !== 'function') {
    return { ok: false, error: '当前环境暂不支持个人画像与记忆功能' };
  }
  try {
    return await api.aiMemoryUpdate(req);
  } catch (error) {
    return { ok: false, error: toUserFriendlyErrorMessage(error, '更新长期记忆失败，请稍后重试') };
  }
};

export const forgetMemoryItemViaBridge = async (
  req: MemoryItemForgetRequest,
): Promise<MemoryForgetResult> => {
  const api = getElectronApi();
  if (!api || typeof api.aiMemoryForget !== 'function') {
    return { ok: false, forgotten: false, error: '当前环境暂不支持个人画像与记忆功能' };
  }
  try {
    return await api.aiMemoryForget(req);
  } catch (error) {
    return {
      ok: false,
      forgotten: false,
      error: toUserFriendlyErrorMessage(error, '遗忘长期记忆失败，请稍后重试'),
    };
  }
};

export const restoreMemoryItemViaBridge = async (
  req: MemoryItemRestoreRequest,
): Promise<MemoryRestoreResult> => {
  const api = getElectronApi();
  if (!api || typeof api.aiMemoryRestore !== 'function') {
    return { ok: false, restored: false, error: '当前环境暂不支持恢复记忆功能' };
  }
  try {
    return await api.aiMemoryRestore(req);
  } catch (error) {
    return {
      ok: false,
      restored: false,
      error: toUserFriendlyErrorMessage(error, '恢复长期记忆失败，请稍后重试'),
    };
  }
};

export const consolidateMemoriesViaBridge = async (
  req?: MemoryConsolidateRequest,
): Promise<MemoryConsolidationResult | null> => {
  const api = getElectronApi();
  if (!api || typeof api.aiMemoryConsolidate !== 'function') {
    return null;
  }
  try {
    return await api.aiMemoryConsolidate(req);
  } catch (error) {
    throw new Error(toUserFriendlyErrorMessage(error, '整理沉淀记忆失败'));
  }
};
