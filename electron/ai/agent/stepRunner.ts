import { resolveAgentModelToolProfile } from '../../../src/shared/ai/agentModelCapabilities';
import type {
  AgentClarificationPrompt,
  AgentRunError,
  AgentRunResult,
  AgentToolTraceItem,
  AgentUsageSummary,
} from '../../../src/types/aiAgent';
import type { AgentToolBus } from '../tools/toolContract';
import type {
  AgentMessage,
  AgentStepSuccess,
  AgentToolDefinition,
} from '../agentToolTypes';
import type { AIProviderAdapter } from '../providerRegistry';
import { THINKING_AGENT_STEP_MAX_TOKENS } from '../providers/openaiCompatible';
import { AI_RUN_CANCELLED_MESSAGE } from '../runCancellation';
import { toUserFriendlyErrorMessage } from '../../../src/shared/ai/userFacingCopy';
import {
  compactConversationHistory,
  estimateConversationTokens,
  pruneToolObservations,
} from './contextHygiene';
import {
  createAssistantReplyStreamPolisher,
  createSecretRedactionStreamFilter,
  polishAssistantReplyStyle,
  redactSensitiveTokensOnly,
} from './replyStylePolish';
import {
  createProviderSafetyTagStreamFilter,
  detectFabricatedFutureCompensationClaim,
  detectFalseSystemRestrictionClaim,
  detectUnverifiedDeleteClaim,
  detectUnverifiedReadClaim,
  detectUnverifiedWriteClaim,
  hasActualPermissionOrPolicyBlock,
  hasExecutedDataReadTool,
  hasExecutedDeleteTool,
  hasExecutedWriteTool,
  hasExplicitDeleteRequest,
  hasExplicitPersonalLookupRequest,
  hasExplicitWriteRequest,
  hasFreshLocalStoreLookupQuery,
  hasUnresolvedValidationError,
  isClarificationOrRefusalReply,
  isExplicitRetryRequest,
  isReadOnlyVerificationQuery,
  stripProviderSafetyTags,
} from './responseGuards';
import {
  accumulateStepUsage,
  buildCancelledRunResult,
  buildErrorRunResult,
  buildRunDiagnostics,
  createEmptyUsageSummary,
  EXPLICIT_RETRY_REQUIRED_INSTRUCTION,
  FAKE_READ_REPAIR_INSTRUCTION,
  FAKE_WRITE_REPAIR_INSTRUCTION,
  FALSE_RESTRICTION_GENERAL_REPAIR_INSTRUCTION,
  FALSE_RESTRICTION_VALIDATION_REPAIR_INSTRUCTION,
  finalizeUsageSummary,
  isLengthTruncatedFinishReason,
  LENGTH_TRUNCATED_EMPTY_REPAIR_INSTRUCTION,
  normalizeProviderError,
  readErrorReasoning,
  resolveStepTimeoutMs,
  type AgentLoopDeps,
  type DeltaEmitter,
  type FallbackSummaryReason,
  type LoopExecutionState,
} from './runPreflight';
import {
  buildAwaitingApprovalFallbackText,
  buildFallbackSummary,
  executeToolCallBatch,
  formatFailedToolMessage,
  normalizeBatchToolCalls,
  resolveStepExposedTools,
} from './toolExecutor';
import { persistAwaitingApprovalCheckpoint } from './checkpointState';

interface SingleModelStepOutcome {
  stepResult: AgentStepSuccess;
  stepStreamedText: boolean;
  stepStreamedReasoning: boolean;
  stepStreamedVisibleText: string;
}

const upsertReasoningStep = (
  steps: LoopExecutionState['reasoningSteps'],
  step: number,
  text: string,
): void => {
  const trimmed = text.trim();
  if (!trimmed) return;
  const idx = steps.findIndex((item) => item.step === step);
  if (idx >= 0) {
    steps[idx] = { step, text: trimmed };
  } else {
    steps.push({ step, text: trimmed });
  }
};

const removeReasoningStep = (
  state: Pick<LoopExecutionState, 'reasoningSteps' | 'lastReasoning'>,
  step: number,
): void => {
  const idx = state.reasoningSteps.findIndex((item) => item.step === step);
  if (idx >= 0) {
    state.reasoningSteps.splice(idx, 1);
  }
  state.lastReasoning = state.reasoningSteps.length > 0
    ? state.reasoningSteps[state.reasoningSteps.length - 1]!.text
    : '';
};

const appendUserPromptMerging = (
  messages: readonly AgentMessage[],
  content: string,
): AgentMessage[] => {
  const prev = messages[messages.length - 1];
  if (prev?.role === 'user') {
    return [
      ...messages.slice(0, -1),
      {
        role: 'user',
        content: prev.content && content ? `${prev.content}\n\n${content}` : (prev.content || content),
      },
    ];
  }
  return [...messages, { role: 'user', content }];
};

const MAX_REPAIR_STEP_CEILING = 20;

const expandMaxStepsForRepair = (
  state: Pick<LoopExecutionState, 'hasExplicitMaxSteps' | 'maxSteps'>,
  currentMaxSteps: number,
  step: number,
): number => {
  if (state.hasExplicitMaxSteps) {
    return currentMaxSteps;
  }
  const desired = Math.max(currentMaxSteps, step + 3);
  const ceiling = Math.max(state.maxSteps + 3, Math.min(MAX_REPAIR_STEP_CEILING, Math.max(currentMaxSteps, state.maxSteps + 3)));
  return Math.min(desired, ceiling, MAX_REPAIR_STEP_CEILING);
};

const hasCommittedWriteTool = (
  toolTrace: readonly AgentToolTraceItem[],
  toolBus: Pick<AgentToolBus, 'getTool'>,
): boolean => {
  for (const item of toolTrace) {
    if (item.status !== 'succeeded') {
      continue;
    }
    if (item.undoToken) {
      return true;
    }
    const tool = item.toolName ? toolBus.getTool(item.toolName) : undefined;
    if (tool && !tool.readOnly) {
      return true;
    }
  }
  return false;
};

const cancelFromState = (
  state: LoopExecutionState,
  emitDelta: DeltaEmitter,
  step: number,
  surface = state.lastSurface,
  committedMutations = false,
  usageOverride?: AgentUsageSummary,
): AgentRunResult => {
  emitDelta('error', AI_RUN_CANCELLED_MESSAGE, step);
  return {
    ...buildCancelledRunResult({
      runId: state.runId,
      sessionId: state.sessionId,
      assistantMessageId: state.assistantMessageId,
      route: state.route,
      emotionLevel: state.emotionLevel,
      circadianWindow: state.circadianWindow,
      surface,
      reasoning: state.lastReasoning,
      reasoningSteps: state.reasoningSteps,
      toolTrace: state.toolTrace,
      usageSummary: finalizeUsageSummary(usageOverride ?? state.usageSummary, state.startedAtMs, state.baseDurationMs),
    }),
    ...(committedMutations ? { committedMutations: true } : {}),
  };
};

const errorFromCaughtStep = (
  state: LoopExecutionState,
  error: unknown,
  effectiveSignal: AbortSignal | undefined,
  emitDelta: DeltaEmitter,
  step: number,
  usageOverride?: AgentUsageSummary,
  committedMutations = false,
): AgentRunResult => {
  const normalizedError = normalizeProviderError(error, effectiveSignal);
  const capturedReasoning = readErrorReasoning(error) || state.lastReasoning;
  const shouldReassureNoWrites =
    !committedMutations
    && (normalizedError.code === 'server-error'
      || normalizedError.code === 'network'
      || normalizedError.code === 'timeout'
      || normalizedError.code === 'rate-limit')
    && !normalizedError.message.includes('未改动任何数据');
  const displayMessage = committedMutations && !normalizedError.message.includes('前序操作已生效')
    ? `${normalizedError.message.replace(/[。！!]?$/u, '')}，但前序操作已生效（你仍可在历史记录中撤销刚才的操作），请勿直接整轮重试以免重复写入。`
    : shouldReassureNoWrites
      ? `${normalizedError.message.replace(/[。！!]?$/u, '')}，本次未改动任何数据，可放心重试。`
      : normalizedError.message;
  emitDelta('error', displayMessage, step);
  const runError: AgentRunError = {
    code: normalizedError.code,
    message: displayMessage,
    retryable: committedMutations ? false : normalizedError.retryable,
    ...(normalizedError.statusCode !== undefined ? { statusCode: normalizedError.statusCode } : {}),
  };
  return {
    ...buildErrorRunResult({
      runId: state.runId,
      sessionId: state.sessionId,
      assistantMessageId: state.assistantMessageId,
      route: state.route,
      emotionLevel: state.emotionLevel,
      circadianWindow: state.circadianWindow,
      surface: normalizedError.surface ?? state.lastSurface,
      reasoning: capturedReasoning,
      reasoningSteps: state.reasoningSteps,
      toolTrace: state.toolTrace,
      usageSummary: finalizeUsageSummary(usageOverride ?? state.usageSummary, state.startedAtMs, state.baseDurationMs),
      status: normalizedError.code === 'cancelled' ? 'cancelled' : 'error',
      error: runError,
    }),
    ...(committedMutations ? { committedMutations: true } : {}),
  };
};

const syncStepVisibleText = (
  stepStreamedVisibleText: string,
  finalText: string,
  step: number,
  emitDelta: DeltaEmitter,
): void => {
  if (stepStreamedVisibleText === finalText) return;
  if (stepStreamedVisibleText.length > 0) {
    emitDelta('replace-final-reply', finalText, step);
  } else if (finalText) {
    emitDelta('text-delta', finalText, step);
  }
};

/**
 * 统一单步 LLM 调用执行器（`agent_loop` 与 `fast_path` 共享）：
 * 每步独立重置流式过滤器与可见缓冲，无条件刷出尾部残留，并为全部流事件附带 `stepIndex`。
 */
const runSingleModelStep = async (params: {
  step: number;
  state: LoopExecutionState;
  messages: AgentMessage[];
  tools: readonly AgentToolDefinition[] | undefined;
  toolChoice: 'auto' | 'none' | 'required' | undefined;
  maxTokensOverride?: number;
  adapter: AIProviderAdapter;
  effectiveSignal: AbortSignal | undefined;
  emitDelta: DeltaEmitter;
}): Promise<SingleModelStepOutcome> => {
  const { step, state, messages, tools, toolChoice, maxTokensOverride, adapter, effectiveSignal, emitDelta } = params;
  let stepStreamedText = false;
  let stepStreamedReasoning = false;
  let stepStreamedVisibleText = '';
  let streamedReasoningBuffer = '';
  const createPolisher = () =>
    state.emotionLevel === 'crisis'
      ? createSecretRedactionStreamFilter()
      : createAssistantReplyStreamPolisher();
  // 使用轻量 <ds_safety> 专用流过滤（兼容自定义/测试适配器直推增量），避免叠加第二层 2000 行 XML 状态机。
  let safetyTagFilter = createProviderSafetyTagStreamFilter();
  let stylePolisher = createPolisher();

  const remainingBudgetMs =
    Number.isFinite(state.budgetMs) && state.budgetMs > 0
      ? Math.max(1, state.budgetMs - (Date.now() - state.startedAtMs))
      : undefined;

  const stepResult = await adapter.runAgentStep!({
    providerPreset: state.providerPreset,
    baseUrl: state.normalizedBaseUrl,
    model: state.normalizedModel,
    apiKey: state.apiKey,
    timeoutMs: resolveStepTimeoutMs(state.providerPreset, state.budgetMs, state.startedAtMs, state.enableStreaming),
    ...(remainingBudgetMs !== undefined ? { totalDeadlineTimeoutMs: remainingBudgetMs } : {}),
    ...(maxTokensOverride ? { maxTokens: maxTokensOverride } : {}),
    enableStreaming: state.enableStreaming,
    reasoningEffort: state.reasoningEffort,
    ...(effectiveSignal ? { signal: effectiveSignal } : {}),
    systemPrompt: state.systemPrompt,
    messages,
    ...(tools !== undefined ? { tools: tools as AgentToolDefinition[] } : {}),
    ...(toolChoice !== undefined ? { toolChoice } : {}),
    onDelta: {
      onTextDelta: (chunk) => {
        const cleanChunk = stylePolisher.push(safetyTagFilter.push(chunk));
        if (cleanChunk) {
          stepStreamedText = true;
          stepStreamedVisibleText += cleanChunk;
          emitDelta('text-delta', cleanChunk, step);
        }
      },
      onReasoningDelta: (chunk) => {
        if (chunk) {
          stepStreamedReasoning = true;
          streamedReasoningBuffer += chunk;
          emitDelta('reasoning-delta', chunk, step);
        }
      },
      onOrphanThinkClose: () => {
        // 丢弃孤立 </think> 之前的思考独白时，先将其转送思考通道，再重建过滤器清空全部残留缓冲。
        const priorMonologue = stepStreamedVisibleText;
        safetyTagFilter = createProviderSafetyTagStreamFilter();
        stylePolisher = createPolisher();
        if (priorMonologue.length > 0) {
          stepStreamedVisibleText = '';
          stepStreamedText = false;
          if (priorMonologue.trim()) {
            stepStreamedReasoning = true;
            streamedReasoningBuffer += priorMonologue;
            emitDelta('reasoning-delta', priorMonologue, step);
          }
          emitDelta('replace-final-reply', '', step);
        }
      },
    },
  });

  if (!effectiveSignal?.aborted) {
    const flushedTagTail = safetyTagFilter.flush();
    const flushedTail = `${flushedTagTail ? stylePolisher.push(flushedTagTail) : ''}${stylePolisher.flush()}`;
    if (flushedTail) {
      stepStreamedText = true;
      stepStreamedVisibleText += flushedTail;
      emitDelta('text-delta', flushedTail, step);
    }
  }

  const normalizedReasoning =
    !stepResult.reasoning?.trim() && streamedReasoningBuffer.trim()
      ? streamedReasoningBuffer.trim()
      : stepResult.reasoning;
  const resolvedStepResult: AgentStepSuccess =
    normalizedReasoning !== stepResult.reasoning
      ? { ...stepResult, reasoning: normalizedReasoning }
      : stepResult;

  return { stepResult: resolvedStepResult, stepStreamedText, stepStreamedReasoning, stepStreamedVisibleText };
};

export type FastPathExecutionResult =
  | { kind: 'completed'; result: AgentRunResult }
  | {
      kind: 'escalate';
      usageSummary: AgentUsageSummary;
      xmlFallbackSteps: number;
      salvagedTextToolCallSteps: number;
      lengthTruncatedRetries: number;
      lastFinishReason?: string;
    };

/**
 * 复用统一单步执行引擎运行 `fast_path`（等价于 `maxSteps = 1, tools = undefined`）。
 */
export const executeFastPathStep = async (params: {
  state: LoopExecutionState;
  adapter: AIProviderAdapter;
  effectiveSignal: AbortSignal | undefined;
  emitDelta: DeltaEmitter;
}): Promise<FastPathExecutionResult> => {
  const { state, adapter, effectiveSignal, emitDelta } = params;
  const usageSummary = createEmptyUsageSummary();
  let activeFastMessages = compactConversationHistory(
    pruneToolObservations(state.messages, { preserveExistingToolOutputs: true }),
    { systemPrompt: state.systemPrompt },
  ).messages;
  let fastMaxTokensOverride: number | undefined;
  let fastContextOverflowRetried = false;
  let xmlFallbackSteps = 0;
  let salvagedTextToolCallSteps = 0;
  let lengthTruncatedRetries = 0;
  let lastFinishReason: string | undefined;

  for (let fastAttempt = 0; fastAttempt < 2; fastAttempt += 1) {
    let stepOutcome: SingleModelStepOutcome;
    try {
      stepOutcome = await runSingleModelStep({
        step: 0,
        state,
        messages: activeFastMessages,
        tools: undefined,
        toolChoice: undefined,
        maxTokensOverride: fastMaxTokensOverride,
        adapter,
        effectiveSignal,
        emitDelta,
      });
    } catch (error) {
      const normalizedErr = normalizeProviderError(error, effectiveSignal);
      if (
        !fastContextOverflowRetried
        && (normalizedErr.code === 'context-length-exceeded' || normalizedErr.code === 'payload-too-large')
        && !effectiveSignal?.aborted
      ) {
        fastContextOverflowRetried = true;
        const currentTokens = estimateConversationTokens(activeFastMessages);
        const deepCompacted = compactConversationHistory(
          pruneToolObservations(activeFastMessages, { keepRecentToolResults: 0, maxToolResultChars: 300 }),
          {
            maxTokens: Math.max(256, Math.floor(currentTokens * 0.45)),
            systemPrompt: state.systemPrompt,
            triggerRatio: 0.7,
            targetRatio: 0.45,
            keepTailTurns: 2,
            aggressive: true,
          },
        );
        if (deepCompacted.compacted && estimateConversationTokens(deepCompacted.messages) < currentTokens) {
          activeFastMessages = deepCompacted.messages;
          emitDelta('reset', '', 0);
          fastAttempt -= 1;
          continue;
        }
      }
      return { kind: 'completed', result: errorFromCaughtStep(state, error, effectiveSignal, emitDelta, 0, usageSummary) };
    }

    const { stepResult, stepStreamedText, stepStreamedReasoning, stepStreamedVisibleText } = stepOutcome;

    if (effectiveSignal?.aborted) {
      return {
        kind: 'completed',
        result: cancelFromState(state, emitDelta, 0, stepResult.surface, false, usageSummary),
      };
    }

    accumulateStepUsage(usageSummary, stepResult.usage);
    if (stepResult.usedXmlFallback) xmlFallbackSteps += 1;
    if (stepResult.salvagedFromTextMarkup) salvagedTextToolCallSteps += 1;
    if (stepResult.finishReason) lastFinishReason = stepResult.finishReason;

    const reasoningText = stepResult.reasoning?.trim();
    const rawSanitized = stripProviderSafetyTags(stepResult.text);
    const sanitizedFastText = state.emotionLevel === 'crisis'
      ? redactSensitiveTokensOnly(rawSanitized)
      : polishAssistantReplyStyle(rawSanitized);
    const trimmedText = sanitizedFastText.trim();
    const fastLengthTruncated = isLengthTruncatedFinishReason(stepResult.finishReason);

    if (state.emotionLevel !== 'crisis' && stepResult.toolCalls.length > 0) {
      if (stepStreamedText || stepStreamedReasoning) emitDelta('reset', '', 0);
      return {
        kind: 'escalate',
        usageSummary,
        xmlFallbackSteps,
        salvagedTextToolCallSteps,
        lengthTruncatedRetries,
        ...(lastFinishReason ? { lastFinishReason } : {}),
      };
    }

    if (
      !trimmedText
      && stepResult.toolCalls.length === 0
      && fastLengthTruncated
      && fastAttempt === 0
    ) {
      lengthTruncatedRetries += 1;
      if (stepStreamedText || stepStreamedReasoning) emitDelta('reset', '', 0);
      fastMaxTokensOverride = THINKING_AGENT_STEP_MAX_TOKENS;
      activeFastMessages = appendUserPromptMerging(
        activeFastMessages,
        LENGTH_TRUNCATED_EMPTY_REPAIR_INSTRUCTION,
      );
      continue;
    }

    const finalReplyText = trimmedText
      ? (fastLengthTruncated
          ? `${sanitizedFastText.trim()}\n\n（以上回答因达到单次输出长度上限而被截断，你可以回复“继续”让我接着写完。）`
          : sanitizedFastText)
      : '我刚刚没有整理出完整回复，你可以换种说法再发一次，我马上继续帮你处理。';
    const fastFallbackReason = fastLengthTruncated
      ? 'length_truncated'
      : trimmedText
        ? null
        : 'fast_path_empty_fallback';

    if (!stepStreamedReasoning && reasoningText) {
      emitDelta('reasoning-delta', reasoningText, 0);
    }
    syncStepVisibleText(stepStreamedVisibleText, finalReplyText, 0, emitDelta);
    emitDelta('done', '', 0);

    return {
      kind: 'completed',
      result: {
        ok: true,
        status: 'completed',
        runId: state.runId,
        sessionId: state.sessionId,
        assistantMessageId: state.assistantMessageId,
        route: 'fast_path',
        emotionLevel: state.emotionLevel,
        circadianWindow: state.circadianWindow,
        surface: stepResult.surface,
        replyText: finalReplyText,
        ...(reasoningText ? { reasoning: reasoningText, reasoningSteps: [{ step: 0, text: reasoningText }] } : {}),
        toolTrace: [],
        usageSummary: finalizeUsageSummary(usageSummary, state.startedAtMs),
        diagnostics: {
          xmlFallbackSteps,
          salvagedTextToolCallSteps,
          lengthTruncatedRetries,
          fallbackSummaryReason: fastFallbackReason,
          ...(lastFinishReason ? { lastFinishReason } : {}),
        },
        error: null,
      },
    };
  }

  return {
    kind: 'escalate',
    usageSummary,
    xmlFallbackSteps,
    salvagedTextToolCallSteps,
    lengthTruncatedRetries,
    ...(lastFinishReason ? { lastFinishReason } : {}),
  };
};

const buildCompletedLoopResult = (
  state: LoopExecutionState,
  replyText: string,
  fallbackReason: FallbackSummaryReason | null,
): AgentRunResult => ({
  ok: true,
  status: 'completed',
  runId: state.runId,
  sessionId: state.sessionId,
  assistantMessageId: state.assistantMessageId,
  route: state.route,
  emotionLevel: state.emotionLevel,
  circadianWindow: state.circadianWindow,
  surface: state.lastSurface,
  replyText,
  ...(state.lastReasoning ? { reasoning: state.lastReasoning } : {}),
  ...(state.reasoningSteps.length > 0 ? { reasoningSteps: state.reasoningSteps } : {}),
  toolTrace: state.toolTrace,
  usageSummary: finalizeUsageSummary(state.usageSummary, state.startedAtMs, state.baseDurationMs),
  diagnostics: buildRunDiagnostics(state, fallbackReason),
  error: null,
});

/**
 * 统一多步 Agent 推理执行引擎（含 KV 前缀缓存保活软收口、分期高水位历史压缩、
 * 并发只读/串行写批处理、与待审批暂停落盘）。
 */
export const executeAgentSteps = async (
  state: LoopExecutionState,
  deps: AgentLoopDeps,
  adapter: AIProviderAdapter,
  effectiveSignal: AbortSignal | undefined,
  emitDelta: DeltaEmitter,
): Promise<AgentRunResult> => {
  const allowedToolsSet = Array.isArray(state.allowedTools) ? new Set(state.allowedTools) : undefined;
  const safeMaxSteps = Number.isFinite(state.maxSteps)
    ? Math.min(30, Math.max(1, Math.floor(state.maxSteps)))
    : 8;
  state.maxSteps = safeMaxSteps;
  let effectiveMaxSteps = Math.max(safeMaxSteps, state.startStep + 1);

  for (let step = state.startStep; step < effectiveMaxSteps; step += 1) {
    if (!state.hasExplicitMaxSteps && deps.getDynamicMinMaxSteps) {
      const dynamicMinSteps = deps.getDynamicMinMaxSteps(state.runId);
      if (typeof dynamicMinSteps === 'number' && Number.isFinite(dynamicMinSteps)) {
        const clampedDynamicMin = Math.min(30, Math.max(1, Math.floor(dynamicMinSteps)));
        if (clampedDynamicMin > effectiveMaxSteps) {
          effectiveMaxSteps = clampedDynamicMin;
          state.maxSteps = Math.max(state.maxSteps, effectiveMaxSteps);
        }
      }
    }

    if (effectiveSignal?.aborted) {
      return cancelFromState(
        state,
        emitDelta,
        step,
        state.lastSurface,
        hasCommittedWriteTool(state.toolTrace, deps.toolBus),
      );
    }

    const elapsedMs = Date.now() - state.startedAtMs;
    // LM-034: 入口无条件校验总预算，覆盖 fast_path 升级等 step === startStep 时已超预算的场景。
    if (state.budgetMs <= 0 || elapsedMs >= state.budgetMs) {
      const hasCommitted = hasCommittedWriteTool(state.toolTrace, deps.toolBus);
      const budgetMessage = hasCommitted
        ? '本次处理耗时较长，已自动停止。前序操作已生效（你仍可在历史记录中撤销刚才的操作），先为你整理目前查到的情况。'
        : '本次处理耗时较长，已自动停止，先为你整理目前查到的情况。';
      emitDelta('error', budgetMessage, step);
      return {
        ...buildErrorRunResult({
          runId: state.runId,
          sessionId: state.sessionId,
          assistantMessageId: state.assistantMessageId,
          route: state.route,
          emotionLevel: state.emotionLevel,
          circadianWindow: state.circadianWindow,
          surface: state.lastSurface,
          reasoning: state.lastReasoning,
          reasoningSteps: state.reasoningSteps,
          replyText: buildFallbackSummary(state.toolTrace, 'stopped_early'),
          toolTrace: state.toolTrace,
          usageSummary: finalizeUsageSummary(state.usageSummary, state.startedAtMs, state.baseDurationMs),
          diagnostics: buildRunDiagnostics(state, 'stopped_early'),
          error: { code: 'budget_exceeded', message: budgetMessage, retryable: !hasCommitted },
        }),
        ...(hasCommitted ? { committedMutations: true } : {}),
      };
    }

    const isSoftLanding = state.forceFinalAnswer || (effectiveMaxSteps >= 2 && step === effectiveMaxSteps - 1);
    const disableToolsThisStep = isSoftLanding || state.disableToolsForRepair === true;
    state.disableToolsForRepair = false;

    const modelProfile = resolveAgentModelToolProfile(
      state.providerPreset,
      state.normalizedModel,
      state.normalizedBaseUrl,
    );
    const retainToolsWithChoiceNone =
      disableToolsThisStep
      && state.frozenTools.length > 0
      && modelProfile.nativeToolsMode !== 'xml-fallback'
      && modelProfile.supportsToolChoiceNone;

    const currentStepTools = disableToolsThisStep
      ? (retainToolsWithChoiceNone ? state.frozenTools : [])
      : resolveStepExposedTools(deps, {
          runId: state.runId,
          explicitAllowedTools: allowedToolsSet,
          filterOutWebSearch: state.webSearchEnabled === false,
        });
    if (!disableToolsThisStep) state.frozenTools = currentStepTools;

    const prunedMessages = pruneToolObservations(state.messages, { preserveExistingToolOutputs: true });
    state.messages = compactConversationHistory(prunedMessages, {
      ...(deps.compactionMaxTokens !== undefined
        ? { maxTokens: deps.compactionMaxTokens }
        : modelProfile.contextWindowTokens
          ? { contextWindowTokens: modelProfile.contextWindowTokens }
          : {}),
      systemPrompt: state.systemPrompt,
      tools: currentStepTools,
    }).messages;

    const stepMessages: AgentMessage[] = isSoftLanding
      ? appendUserPromptMerging(
          state.messages,
          state.forceFinalAnswer
            ? '[系统提示] 已停止继续调用工具，请直接基于目前已掌握的信息与实际情况向用户给出清晰、诚实的最终答复（严禁将参数错误或单次异常说成“系统限制/被拦住”，严禁许诺日后自动补上）。'
            : '[系统提示] 工具调用已接近本轮步数上限，请不要再调用工具，直接基于目前获取的信息向用户给出清晰、完整的最终答复。',
        )
      : state.messages;

    let stepOutcome: SingleModelStepOutcome;
    try {
      stepOutcome = await runSingleModelStep({
        step,
        state,
        messages: stepMessages,
        tools: currentStepTools,
        toolChoice: disableToolsThisStep ? 'none' : 'auto',
        maxTokensOverride: state.stepMaxTokensOverride,
        adapter,
        effectiveSignal,
        emitDelta,
      });
    } catch (error) {
      const normalizedErr = normalizeProviderError(error, effectiveSignal);
      if (
        !state.contextOverflowRetried
        && (normalizedErr.code === 'context-length-exceeded' || normalizedErr.code === 'payload-too-large')
        && !effectiveSignal?.aborted
      ) {
        state.contextOverflowRetried = true;
        const currentTokens = estimateConversationTokens(state.messages);
        const deepCompacted = compactConversationHistory(
          pruneToolObservations(state.messages, {
            preserveExistingToolOutputs: false,
            keepRecentToolResults: 1,
            maxToolResultChars: 400,
          }),
          {
            maxTokens: Math.max(256, Math.floor(currentTokens * 0.45)),
            systemPrompt: state.systemPrompt,
            tools: currentStepTools,
            triggerRatio: 0.7,
            targetRatio: 0.45,
            keepTailTurns: 2,
            aggressive: true,
          },
        );
        if (deepCompacted.compacted && estimateConversationTokens(deepCompacted.messages) < currentTokens) {
          state.messages = deepCompacted.messages;
          state.streamedVisibleText = '';
          removeReasoningStep(state, step);
          emitDelta('reset', '', step);
          step -= 1;
          continue;
        }
      }
      return errorFromCaughtStep(
        state,
        error,
        effectiveSignal,
        emitDelta,
        step,
        undefined,
        hasCommittedWriteTool(state.toolTrace, deps.toolBus),
      );
    }

    if (effectiveSignal?.aborted) {
      return cancelFromState(
        state,
        emitDelta,
        step,
        state.lastSurface,
        hasCommittedWriteTool(state.toolTrace, deps.toolBus),
      );
    }

    const { stepResult, stepStreamedText, stepStreamedReasoning, stepStreamedVisibleText } = stepOutcome;
    state.streamedVisibleText = stepStreamedVisibleText;
    accumulateStepUsage(state.usageSummary, stepResult.usage);
    state.lastSurface = stepResult.surface;
    if (stepResult.usedXmlFallback) state.xmlFallbackSteps += 1;
    if (stepResult.salvagedFromTextMarkup) state.salvagedTextToolCallSteps += 1;
    if (stepResult.finishReason) state.lastFinishReason = stepResult.finishReason;
    const currentStepReasoning = stepResult.reasoning?.trim() ?? '';
    if (currentStepReasoning) {
      state.lastReasoning = currentStepReasoning;
      upsertReasoningStep(state.reasoningSteps, step, currentStepReasoning);
    }

    if (stepResult.toolCalls.length === 0 || isSoftLanding) {
      const rawSanitizedStepText = stripProviderSafetyTags(stepResult.text);
      const sanitizedStepText = state.emotionLevel === 'crisis'
        ? redactSensitiveTokensOnly(rawSanitizedStepText)
        : polishAssistantReplyStyle(rawSanitizedStepText);

      const hasPermBlock = hasActualPermissionOrPolicyBlock(state.toolTrace, {
        incognito: state.incognito,
        replyText: sanitizedStepText,
      });
      const hasWebDisabledMention =
        state.webSearchEnabled === false && /联网搜索|联网功能/.test(sanitizedStepText);
      const hasFalseRestriction =
        !hasPermBlock && !hasWebDisabledMention && detectFalseSystemRestrictionClaim(sanitizedStepText);
      const hasFakeFuturePromise = detectFabricatedFutureCompensationClaim(sanitizedStepText);
      const canExpandForFalseRestriction = !state.hasExplicitMaxSteps || step + 1 < effectiveMaxSteps;
      if (
        (hasFalseRestriction || hasFakeFuturePromise)
        && state.emotionLevel !== 'crisis'
        && state.emotionLevel !== 'distressed'
        && !isSoftLanding
        && state.falseRestrictionRepairCount < 1
        && canExpandForFalseRestriction
      ) {
        state.falseRestrictionRepairCount += 1;
        effectiveMaxSteps = expandMaxStepsForRepair(state, effectiveMaxSteps, step);
        const repairPrompt = hasUnresolvedValidationError(state.toolTrace)
          ? FALSE_RESTRICTION_VALIDATION_REPAIR_INSTRUCTION
          : FALSE_RESTRICTION_GENERAL_REPAIR_INSTRUCTION;
        state.messages = appendUserPromptMerging(state.messages, repairPrompt);
        state.streamedVisibleText = '';
        removeReasoningStep(state, step);
        emitDelta('reset', '', step);
        continue;
      }

      const executedDataRead = hasExecutedDataReadTool(state.toolTrace, deps.toolBus);
      const isReadOnlyVerification = executedDataRead && isReadOnlyVerificationQuery(state.userInput);
      const isUnverifiedFakeDelete =
        !state.incognito
        && !isReadOnlyVerification
        && state.emotionLevel !== 'crisis'
        && state.emotionLevel !== 'distressed'
        && !hasExecutedDeleteTool(state.toolTrace)
        && hasExplicitDeleteRequest(state.userInput)
        && detectUnverifiedDeleteClaim(sanitizedStepText);
      const isUnverifiedFakeSave =
        (!state.incognito
          && !isReadOnlyVerification
          && state.emotionLevel !== 'crisis'
          && state.emotionLevel !== 'distressed'
          && !hasExecutedWriteTool(state.toolTrace, deps.toolBus)
          && hasExplicitWriteRequest(state.userInput)
          && detectUnverifiedWriteClaim(sanitizedStepText))
        || isUnverifiedFakeDelete;
      const canExpandForFakeWrite = !state.hasExplicitMaxSteps || step + 1 < effectiveMaxSteps;
      if (isUnverifiedFakeSave && !isSoftLanding && state.fakeWriteRepairCount < 1 && canExpandForFakeWrite) {
        state.fakeWriteRepairCount += 1;
        // 避免修复步撞上 isSoftLanding（toolChoice='none'）或 maxSteps=1 直接退出；
        // 且不把假声称正文拼成 assistant 历史，防止推理模型自我锚定。
        effectiveMaxSteps = expandMaxStepsForRepair(state, effectiveMaxSteps, step);
        const repairPrompt = isUnverifiedFakeDelete
          ? '系统自检提醒：你的回复声称已经完成删除、软删除或移入回收站，但本轮尚未实际调用任何删除类工具。如果用户要求删除的记录还没处理，请现在立即调用对应的删除/软删除工具（需确认的直接发起工具调用以生成确认卡片）；如果并不打算删除，请如实说明尚未删除，绝不虚构已删除。'
          : FAKE_WRITE_REPAIR_INSTRUCTION;
        state.messages = appendUserPromptMerging(state.messages, repairPrompt);
        state.streamedVisibleText = '';
        removeReasoningStep(state, step);
        emitDelta('reset', '', step);
        continue;
      }

      const hasAvailableDataTool = state.frozenTools.some((t) => !t.name.startsWith('skills.') && t.name !== 'tools.load_extra');
      const requiresMandatoryMultiTurnRead =
        state.hasPriorHistory
        && hasFreshLocalStoreLookupQuery(state.userInput)
        && !hasExecutedWriteTool(state.toolTrace, deps.toolBus)
        && !isClarificationOrRefusalReply(sanitizedStepText);
      const isUnverifiedFakeRead =
        !isUnverifiedFakeSave
        && hasAvailableDataTool
        && state.emotionLevel !== 'crisis'
        && state.emotionLevel !== 'distressed'
        && !executedDataRead
        && ((hasExplicitPersonalLookupRequest(state.userInput) && detectUnverifiedReadClaim(sanitizedStepText)) || requiresMandatoryMultiTurnRead);
      const canExpandForFakeRead = !state.hasExplicitMaxSteps || step + 1 < effectiveMaxSteps;
      if (isUnverifiedFakeRead && !isSoftLanding && state.fakeReadRepairCount < 1 && canExpandForFakeRead) {
        state.fakeReadRepairCount += 1;
        effectiveMaxSteps = expandMaxStepsForRepair(state, effectiveMaxSteps, step);
        state.messages = appendUserPromptMerging(state.messages, FAKE_READ_REPAIR_INSTRUCTION);
        state.streamedVisibleText = '';
        removeReasoningStep(state, step);
        emitDelta('reset', '', step);
        continue;
      }

      const shouldForceExplicitRetry =
        !isUnverifiedFakeSave
        && !isUnverifiedFakeRead
        && hasAvailableDataTool
        && state.hasPriorHistory
        && isExplicitRetryRequest(state.userInput)
        && state.toolTrace.length === 0
        && state.emotionLevel !== 'crisis'
        && state.emotionLevel !== 'distressed';
      const canExpandForRetry = !state.hasExplicitMaxSteps || step + 1 < effectiveMaxSteps;
      if (shouldForceExplicitRetry && !isSoftLanding && state.retryExecutionRepairCount < 1 && canExpandForRetry) {
        state.retryExecutionRepairCount += 1;
        effectiveMaxSteps = expandMaxStepsForRepair(state, effectiveMaxSteps, step);
        state.messages = appendUserPromptMerging(state.messages, EXPLICIT_RETRY_REQUIRED_INSTRUCTION);
        state.streamedVisibleText = '';
        removeReasoningStep(state, step);
        emitDelta('reset', '', step);
        continue;
      }

      const isLengthTruncated = isLengthTruncatedFinishReason(stepResult.finishReason);
      const isLengthTruncatedEmpty = !sanitizedStepText.trim() && isLengthTruncated;
      const canExpandForLengthRetry = !state.hasExplicitMaxSteps || step + 1 < effectiveMaxSteps;
      if (isLengthTruncatedEmpty && state.lengthTruncationRepairCount < 1 && canExpandForLengthRetry) {
        state.lengthTruncationRepairCount += 1;
        state.stepMaxTokensOverride = Math.max(state.stepMaxTokensOverride ?? 0, THINKING_AGENT_STEP_MAX_TOKENS);
        state.disableToolsForRepair = true;
        if (!state.hasExplicitMaxSteps && step >= effectiveMaxSteps - 1) effectiveMaxSteps += 1;
        state.messages = appendUserPromptMerging(state.messages, LENGTH_TRUNCATED_EMPTY_REPAIR_INSTRUCTION);
        if (stepStreamedText || stepStreamedReasoning) {
          state.streamedVisibleText = '';
          removeReasoningStep(state, step);
          emitDelta('reset', '', step);
        }
        continue;
      }

      const isLengthTruncatedNonEmpty = Boolean(sanitizedStepText.trim()) && isLengthTruncated;
      const fallbackReason: FallbackSummaryReason = isLengthTruncatedEmpty
        ? 'length_truncated'
        : state.forceFinalAnswer
          ? 'stopped_early'
          : isSoftLanding || step >= effectiveMaxSteps - 1
            ? 'step_limit'
            : 'empty_response';
      // 无论是否经历过防伪造修复（包括末步或强制收口 isSoftLanding），只要声称已保存/已删除而实际 0 执行，都附加核验提示。
      const verificationNotes: string[] = [];
      if (sanitizedStepText.trim()) {
        if (isUnverifiedFakeDelete) {
          verificationNotes.push('刚才这一步尚未真正执行删除或移入回收站，也未生成待确认卡片；如果你希望现在处理，请再告诉我一次，我立刻为你处理。');
        } else if (isUnverifiedFakeSave) {
          verificationNotes.push('刚才这一步尚未真正执行数据保存，也未生成待确认卡片；如果你希望现在落库或发起确认卡，请再告诉我一次，我立刻为你处理。');
        }
        if (
          isSoftLanding
          && state.emotionLevel !== 'crisis'
          && state.emotionLevel !== 'distressed'
          && (hasFalseRestriction || hasFakeFuturePromise)
        ) {
          verificationNotes.push('刚才的失败属于单次参数或执行问题，并非系统永久限制，也不会在后台自动补录；你可以换个说法或稍后让我再试一次。');
        }
      }
      const guardedStepText =
        verificationNotes.length > 0 && sanitizedStepText.trim()
          ? `${sanitizedStepText.trim()}\n\n【核验提示】${verificationNotes.join(' ')}`
          : sanitizedStepText;
      const finalVisibleStepText = isLengthTruncatedNonEmpty && guardedStepText.trim()
        ? `${guardedStepText.trim()}\n\n（以上回答因达到单次输出长度上限而被截断，你可以回复“继续”让我接着写完。）`
        : guardedStepText;
      const replyText = finalVisibleStepText.trim() ? finalVisibleStepText : buildFallbackSummary(state.toolTrace, fallbackReason);
      const finalFallbackReason: FallbackSummaryReason | null = !finalVisibleStepText.trim()
        ? fallbackReason
        : isLengthTruncatedNonEmpty
          ? 'length_truncated'
          : null;

      if (!stepStreamedReasoning && currentStepReasoning) {
        emitDelta('reasoning-delta', currentStepReasoning, step);
      }
      syncStepVisibleText(stepStreamedVisibleText, replyText, step, emitDelta);
      emitDelta('done', '', step);
      return buildCompletedLoopResult(state, replyText, finalFallbackReason);
    }

    const normalizedToolCalls = normalizeBatchToolCalls(stepResult.toolCalls, state.toolTrace, step);
    if (
      isLengthTruncatedFinishReason(stepResult.finishReason)
      && normalizedToolCalls.some((call) => Boolean(call.parseError))
    ) {
      state.stepMaxTokensOverride = Math.max(
        state.stepMaxTokensOverride ?? 0,
        THINKING_AGENT_STEP_MAX_TOKENS,
      );
    }
    const assistantMessage: Extract<AgentMessage, { role: 'assistant' }> = {
      role: 'assistant',
      content: stepResult.text,
      ...(stepResult.reasoning?.trim() ? { reasoningContent: stepResult.reasoning.trim() } : {}),
      toolCalls: normalizedToolCalls,
      ...(stepResult.providerMeta ? { providerMeta: stepResult.providerMeta } : {}),
    };

    const batchResult = await executeToolCallBatch({
      normalizedToolCalls,
      step,
      state,
      deps,
      allowedToolsSet,
      effectiveSignal,
      emitDelta,
    });

    if (batchResult.aborted || effectiveSignal?.aborted) {
      return cancelFromState(
        state,
        emitDelta,
        step,
        state.lastSurface,
        hasCommittedWriteTool(state.toolTrace, deps.toolBus),
      );
    }

    if (batchResult.clarification) {
      const clarificationQuestion = batchResult.clarification.question;
      const clarificationPrompt: AgentClarificationPrompt = {
        question: clarificationQuestion.question,
        options: clarificationQuestion.options.map((opt) => opt.label),
      };
      syncStepVisibleText(stepStreamedVisibleText, clarificationPrompt.question, step, emitDelta);
      emitDelta('done', '', step);
      return {
        ok: true,
        status: 'clarify_required',
        runId: state.runId,
        sessionId: state.sessionId,
        assistantMessageId: state.assistantMessageId,
        route: state.route,
        emotionLevel: state.emotionLevel,
        circadianWindow: state.circadianWindow,
        surface: state.lastSurface,
        replyText: clarificationPrompt.question,
        ...(state.lastReasoning ? { reasoning: state.lastReasoning } : {}),
        ...(state.reasoningSteps.length > 0 ? { reasoningSteps: state.reasoningSteps } : {}),
        toolTrace: state.toolTrace,
        clarificationPrompt,
        clarificationQuestion,
        usageSummary: finalizeUsageSummary(state.usageSummary, state.startedAtMs, state.baseDurationMs),
        diagnostics: buildRunDiagnostics(state, null),
        error: null,
      };
    }

    if (batchResult.pendingActions.length > 0) {
      const alreadyExecutedToolMessages = normalizedToolCalls
        .map((_call, idx) => batchResult.toolMessageByIndex.get(idx))
        .filter((msg): msg is Extract<AgentMessage, { role: 'tool' }> => Boolean(msg));
      let checkpointState;
      try {
        checkpointState = persistAwaitingApprovalCheckpoint({
          state,
          deps,
          step,
          assistantMessage,
          alreadyExecutedToolMessages,
          pendingActions: batchResult.pendingActions,
          allowFromResumed: state.isResumedRun === true,
        });
      } catch (persistError) {
        const hasCommitted = hasCommittedWriteTool(state.toolTrace, deps.toolBus);
        const sanitizedBase = toUserFriendlyErrorMessage(
          persistError,
          '保存待确认操作时遇到异常，未能生成确认卡片。',
        );
        const message = hasCommitted
          ? `${sanitizedBase.replace(/[。！!]?$/u, '')}，但前序操作已生效（你仍可在历史记录中撤销），待确认的操作尚未执行。`
          : `${sanitizedBase.replace(/[。！!]?$/u, '')}，本次未执行待确认的数据改动，请稍后重试。`;
        const failedAtIso = new Date().toISOString();
        for (let i = 0; i < state.toolTrace.length; i += 1) {
          const item = state.toolTrace[i]!;
          if (item.status === 'awaiting_approval') {
            state.toolTrace[i] = {
              ...item,
              status: 'failed',
              errorCode: 'checkpoint_persist_failed',
              errorMessage: '待确认操作未能成功保存，请重试。',
              finishedAt: failedAtIso,
            };
          }
        }
        emitDelta('error', message, step);
        return {
          ...buildErrorRunResult({
            runId: state.runId,
            sessionId: state.sessionId,
            assistantMessageId: state.assistantMessageId,
            route: state.route,
            emotionLevel: state.emotionLevel,
            circadianWindow: state.circadianWindow,
            surface: state.lastSurface,
            reasoning: state.lastReasoning,
            reasoningSteps: state.reasoningSteps,
            toolTrace: state.toolTrace,
            usageSummary: finalizeUsageSummary(state.usageSummary, state.startedAtMs, state.baseDurationMs),
            diagnostics: buildRunDiagnostics(state, null),
            error: { code: 'checkpoint_persist_failed', message, retryable: !hasCommitted },
          }),
          ...(hasCommitted ? { committedMutations: true } : {}),
        };
      }

      emitDelta('proposal-created', JSON.stringify({ runId: state.runId, pendingActions: batchResult.pendingActions }), step);

      const rawAwaitingText = stripProviderSafetyTags(stepResult.text);
      const sanitizedAwaitingText = state.emotionLevel === 'crisis'
        ? redactSensitiveTokensOnly(rawAwaitingText)
        : polishAssistantReplyStyle(rawAwaitingText);
      const replyText = sanitizedAwaitingText.trim().length > 0
        ? sanitizedAwaitingText
        : redactSensitiveTokensOnly(buildAwaitingApprovalFallbackText(state.toolTrace, batchResult.pendingActions));
      syncStepVisibleText(stepStreamedVisibleText, replyText, step, emitDelta);

      return {
        ok: true,
        status: 'awaiting_approval',
        runId: state.runId,
        sessionId: state.sessionId,
        assistantMessageId: state.assistantMessageId,
        route: state.route,
        emotionLevel: state.emotionLevel,
        circadianWindow: state.circadianWindow,
        surface: state.lastSurface,
        replyText,
        ...(state.lastReasoning ? { reasoning: state.lastReasoning } : {}),
        ...(state.reasoningSteps.length > 0 ? { reasoningSteps: state.reasoningSteps } : {}),
        toolTrace: state.toolTrace,
        pendingActions: batchResult.pendingActions,
        pendingExpiresAt: checkpointState.pendingExpiresAt,
        usageSummary: checkpointState.usageSummary,
        diagnostics: buildRunDiagnostics(state, null),
        error: null,
      };
    }

    const orderedToolMessages = normalizedToolCalls.map(
      (call, idx) =>
        batchResult.toolMessageByIndex.get(idx)
        ?? formatFailedToolMessage(call.id, call.name, 'missing_tool_result', '未收到工具执行结果'),
    );
    state.messages = [...state.messages, assistantMessage, ...orderedToolMessages];

    if (effectiveMaxSteps === 1) {
      const sanitizedOneStepText = polishAssistantReplyStyle(stripProviderSafetyTags(stepResult.text));
      const oneStepReason: FallbackSummaryReason = state.forceFinalAnswer ? 'stopped_early' : 'step_limit';
      const hasToolTrace = state.toolTrace.length > 0;
      const fallbackText = hasToolTrace
        ? buildFallbackSummary(state.toolTrace, oneStepReason)
        : sanitizedOneStepText.trim()
          ? sanitizedOneStepText
          : buildFallbackSummary(state.toolTrace, oneStepReason);
      syncStepVisibleText(stepStreamedVisibleText, fallbackText, step, emitDelta);
      emitDelta('done', '', step);
      return buildCompletedLoopResult(state, fallbackText, hasToolTrace || !sanitizedOneStepText.trim() ? oneStepReason : null);
    }

    // 若本工具调用步推送过过渡正文，在进入下一步前清空气泡预览，防止与下一步终稿无分隔黏连拼接。
    if (stepStreamedVisibleText.length > 0) {
      state.streamedVisibleText = '';
      emitDelta('replace-final-reply', '', step);
    }
  }

  const finalReason: FallbackSummaryReason = state.forceFinalAnswer ? 'stopped_early' : 'step_limit';
  const finalFallback = buildFallbackSummary(state.toolTrace, finalReason);
  syncStepVisibleText(state.streamedVisibleText, finalFallback, effectiveMaxSteps, emitDelta);
  emitDelta('done', '', effectiveMaxSteps);
  return buildCompletedLoopResult(state, finalFallback, finalReason);
};
