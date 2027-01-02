import type {
  AgentClarificationQuestion,
  AgentPendingActionDraft,
  AgentToolRiskTier,
  AgentToolTraceItem,
} from '../../../src/types/aiAgent';
import type { AgentMessage, AgentToolCall } from '../agentToolTypes';
import { isAIRunCancelledError } from '../runCancellation';
import type {
  AgentRegisteredTool,
  AgentToolContext,
  AgentToolExecutionOutcome,
} from '../tools/toolContract';
import { classifyWriteRisk } from '../tools/hitlGate';
import { WEB_SEARCH_DISABLED_BLOCKED_MESSAGE } from '../tools/riskPolicy';
import { formatToolDisplayName, formatToolErrorForUser } from '../../../src/shared/ai/userFacingCopy';
import {
  MAX_ARG_REPAIR_RETRIES,
  MAX_CONSECUTIVE_TOOL_FAILURES,
  type AgentLoopDeps,
  type DeltaEmitter,
  type LoopExecutionState,
} from './runPreflight';
import {
  formatBlockedToolMessage,
  formatFailedToolMessage,
  formatOkToolMessage,
  inferReadToolCollections,
  invalidateReadCacheByMutations,
  isConsecutiveRepeatStagnation,
  isPingPongStagnation,
  parseToolArguments,
  resolveEffectiveAllowedTools,
  safeCanonicalJsonStringify,
  sanitizeToolErrorForModel,
  summarizeArgsText,
  summarizeShortText,
  upsertToolTraceItem,
} from './toolMessageFormatting';

export {
  buildAwaitingApprovalFallbackText,
  buildFallbackSummary,
  formatBlockedToolMessage,
  formatFailedToolMessage,
  formatOkToolMessage,
  inferReadToolCollections,
  invalidateReadCacheByMutations,
  mergeExpectedVersions,
  normalizeBatchToolCalls,
  resolveEffectiveAllowedTools,
  resolveStepExposedTools,
  summarizeArgsText,
  summarizeShortText,
  upsertToolTraceItem,
} from './toolMessageFormatting';

export const READ_ONLY_CONCURRENCY_LIMIT = 4;

const SERIAL_META_TOOL_NAMES = new Set<string>([
  'skills.load',
  'skills.read_reference',
  'tools.load_extra',
  'ui.ask_clarification',
]);

export const runWithConcurrencyLimit = async <T>(
  items: readonly T[],
  limit: number,
  worker: (item: T) => Promise<void>,
): Promise<void> => {
  if (items.length === 0) return;
  const concurrency = Math.max(1, Math.min(limit, items.length));
  let cursor = 0;
  const runner = async (): Promise<void> => {
    while (cursor < items.length) {
      const idx = cursor;
      cursor += 1;
      await worker(items[idx]!);
    }
  };
  await Promise.all(Array.from({ length: concurrency }, () => runner()));
};

interface SingleToolExecutionResult {
  kind: 'ok' | 'needs_approval' | 'clarify' | 'blocked' | 'failed' | 'cancelled';
  message?: Extract<AgentMessage, { role: 'tool' }>;
  draft?: AgentPendingActionDraft;
  clarification?: { prompt: string; question: AgentClarificationQuestion };
  outcome?: AgentToolExecutionOutcome;
  userFacingError?: string;
  /** 写操作在中止信号到达前已完成提交：结果已保留以便记录 undoToken 与 committedMutations，调用方随后应停止后续步骤。 */
  abortedAfterCommit?: boolean;
}

/**
 * 统一单次工具调用执行器（供 live loop 与 HITL resume 共用，消除重复的 trace/delta/错误处理逻辑）。
 */
const executeSingleToolCall = async (params: {
  toolCallId: string;
  toolName: string;
  args: Record<string, unknown>;
  step: number;
  riskTier: AgentToolRiskTier;
  toolCtx: AgentToolContext;
  toolTrace: AgentToolTraceItem[];
  deps: AgentLoopDeps;
  effectiveSignal: AbortSignal | undefined;
  emitDelta: DeltaEmitter;
  resumed?: boolean;
  userModifiedArgs?: Record<string, unknown>;
  onBlockedGuidance?: (code: string, message: string, recoverable: boolean) => string | undefined;
}): Promise<SingleToolExecutionResult> => {
  const {
    toolCallId,
    toolName,
    args,
    step,
    riskTier,
    toolCtx,
    toolTrace,
    deps,
    effectiveSignal,
    emitDelta,
    resumed,
    userModifiedArgs,
    onBlockedGuidance,
  } = params;
  const argumentSummary = summarizeArgsText(args);

  emitDelta(
    'tool-call-start',
    JSON.stringify({ toolCallId, toolName, ...(resumed ? { resumed: true } : {}) }),
    step,
  );

  const toolStartMs = Date.now();
  const startedAtIso = new Date(toolStartMs).toISOString();
  let outcome: AgentToolExecutionOutcome;
  try {
    outcome = await deps.toolBus.executeToolCall(
      { id: toolCallId, name: toolName, args },
      toolCtx,
    );
  } catch (toolError) {
    if (isAIRunCancelledError(toolError, effectiveSignal)) {
      return { kind: 'cancelled' };
    }
    const toolEndMs = Date.now();
    const durationMs = Math.max(0, toolEndMs - toolStartMs);
    const errorMessage = toolError instanceof Error && toolError.message.trim()
      ? toolError.message.trim()
      : (resumed ? '工具恢复执行异常' : '工具执行异常');
    const userFacingError = formatToolErrorForUser(toolName, 'tool_error', errorMessage);
    upsertToolTraceItem(toolTrace, {
      toolCallId,
      toolName,
      step,
      riskTier,
      status: 'failed',
      argumentSummary,
      errorCode: 'tool_error',
      errorMessage: userFacingError,
      durationMs,
      startedAt: startedAtIso,
      finishedAt: new Date(toolEndMs).toISOString(),
    });
    emitDelta('tool-call-result', JSON.stringify({
      toolCallId,
      toolName,
      status: 'failed',
      error: userFacingError,
    }), step);
    return {
      kind: 'failed',
      message: formatFailedToolMessage(
        toolCallId,
        toolName,
        'tool_error',
        sanitizeToolErrorForModel(errorMessage, resumed ? '工具恢复执行异常' : '工具执行异常'),
      ),
      userFacingError,
    };
  }

  const isCommittedWrite =
    outcome.kind === 'ok'
    && (
      deps.toolBus.getTool(toolName)?.readOnly !== true
      || Boolean(outcome.undoToken)
      || Boolean(outcome.exportArtifact)
      || (Array.isArray(outcome.mutatedCollections) && outcome.mutatedCollections.length > 0)
    );

  if (effectiveSignal?.aborted && !isCommittedWrite) {
    return { kind: 'cancelled' };
  }

  const toolEndMs = Date.now();
  const durationMs = Math.max(0, toolEndMs - toolStartMs);
  const finishedAtIso = new Date(toolEndMs).toISOString();

  if (outcome.kind === 'ok') {
    upsertToolTraceItem(toolTrace, {
      toolCallId,
      toolName,
      step,
      riskTier,
      status: 'succeeded',
      ...(resumed ? {} : { fromCache: false }),
      argumentSummary,
      resultSummary: summarizeShortText(outcome.summary),
      ...(outcome.undoToken ? { undoToken: outcome.undoToken } : {}),
      ...(outcome.exportArtifact ? { exportArtifact: outcome.exportArtifact } : {}),
      durationMs,
      startedAt: startedAtIso,
      finishedAt: finishedAtIso,
    });
    emitDelta('tool-call-result', JSON.stringify({
      toolCallId,
      toolName,
      status: 'succeeded',
      summary: outcome.summary,
      ...(outcome.exportArtifact ? { exportArtifact: outcome.exportArtifact } : {}),
    }), step);
    const hasModifiedArgs = Boolean(userModifiedArgs && Object.keys(userModifiedArgs).length > 0);
    return {
      kind: 'ok',
      outcome,
      message: formatOkToolMessage(
        toolCallId,
        toolName,
        outcome,
        hasModifiedArgs ? { userModifiedArgs } : undefined,
      ),
      ...(effectiveSignal?.aborted ? { abortedAfterCommit: true } : {}),
    };
  }

  if (outcome.kind === 'needs_approval') {
    if (resumed) {
      const blockedText = '确认状态核对未通过，本次操作未保存，请重新试一次。';
      upsertToolTraceItem(toolTrace, {
        toolCallId,
        toolName,
        step,
        riskTier: 'tier_b',
        status: 'blocked',
        argumentSummary,
        errorCode: 'unexpected_needs_approval',
        errorMessage: blockedText,
        durationMs,
        startedAt: startedAtIso,
        finishedAt: finishedAtIso,
      });
      emitDelta('tool-call-result', JSON.stringify({
        toolCallId,
        toolName,
        status: 'blocked',
        code: 'unexpected_needs_approval',
        error: blockedText,
      }), step);
      return {
        kind: 'blocked',
        outcome,
        message: formatBlockedToolMessage(
          toolCallId,
          toolName,
          'unexpected_needs_approval',
          '确认状态核对未通过，本次操作未保存。',
          false,
        ),
        userFacingError: blockedText,
      };
    }

    upsertToolTraceItem(toolTrace, {
      toolCallId,
      toolName,
      step,
      riskTier: 'tier_b',
      status: 'awaiting_approval',
      argumentSummary,
      resultSummary: summarizeShortText(outcome.draft.summary),
      durationMs,
      startedAt: startedAtIso,
      finishedAt: finishedAtIso,
    });
    emitDelta('tool-call-result', JSON.stringify({
      toolCallId,
      toolName,
      status: 'awaiting_approval',
      summary: outcome.draft.summary,
      ...(outcome.draft.exportPreview ? { exportPreview: outcome.draft.exportPreview } : {}),
    }), step);
    return { kind: 'needs_approval', draft: outcome.draft, outcome };
  }

  if (outcome.kind === 'clarify') {
    upsertToolTraceItem(toolTrace, {
      toolCallId,
      toolName,
      step,
      riskTier: 'read',
      status: 'succeeded',
      argumentSummary,
      resultSummary: summarizeShortText(outcome.prompt),
      durationMs,
      startedAt: startedAtIso,
      finishedAt: finishedAtIso,
    });
    emitDelta('tool-call-result', JSON.stringify({
      toolCallId,
      toolName,
      status: 'succeeded',
      summary: outcome.prompt,
    }), step);
    return {
      kind: 'clarify',
      clarification: { prompt: outcome.prompt, question: outcome.question },
      outcome,
    };
  }

  const isRecoverable = outcome.recoverable === true
    || (outcome.recoverable === undefined && outcome.code === 'invalid_args');
  const sanitizedOutcomeMessage = sanitizeToolErrorForModel(outcome.message, '操作未能完成');
  const guidance = onBlockedGuidance?.(outcome.code, sanitizedOutcomeMessage, isRecoverable);
  const userFacingBlocked = formatToolErrorForUser(toolName, outcome.code, outcome.message);
  upsertToolTraceItem(toolTrace, {
    toolCallId,
    toolName,
    step,
    riskTier,
    status: 'blocked',
    argumentSummary,
    errorCode: outcome.code,
    errorMessage: userFacingBlocked,
    durationMs,
    startedAt: startedAtIso,
    finishedAt: finishedAtIso,
  });
  emitDelta('tool-call-result', JSON.stringify({
    toolCallId,
    toolName,
    status: 'blocked',
    code: outcome.code,
    error: userFacingBlocked,
  }), step);
  return {
    kind: 'blocked',
    outcome,
    message: formatBlockedToolMessage(toolCallId, toolName, outcome.code, sanitizedOutcomeMessage, isRecoverable, guidance),
    userFacingError: userFacingBlocked,
  };
};

type BatchCallBucket = 'immediate_reject' | 'meta_serial' | 'read_parallel' | 'tier_a_serial' | 'tier_b_serial';

interface PreparedBatchCall {
  call: AgentToolCall;
  callIndex: number;
  registeredTool: AgentRegisteredTool | undefined;
  parsedArgsResult: ReturnType<typeof parseToolArguments>;
  bucket: BatchCallBucket;
  effectiveRiskTier: AgentToolRiskTier;
}

const classifyBatchCall = (
  call: AgentToolCall,
  callIndex: number,
  registeredTool: AgentRegisteredTool | undefined,
  isProactiveSuggestion: boolean | undefined,
): PreparedBatchCall => {
  const parsedArgsResult = parseToolArguments(call);
  if (!parsedArgsResult.ok) {
    return { call, callIndex, registeredTool, parsedArgsResult, bucket: 'immediate_reject', effectiveRiskTier: registeredTool?.riskTier ?? 'read' };
  }
  if (!registeredTool) {
    return { call, callIndex, registeredTool, parsedArgsResult, bucket: 'immediate_reject', effectiveRiskTier: 'tier_c' };
  }
  if (SERIAL_META_TOOL_NAMES.has(call.name)) {
    return { call, callIndex, registeredTool, parsedArgsResult, bucket: 'meta_serial', effectiveRiskTier: 'read' };
  }
  if (registeredTool.readOnly === true) {
    return { call, callIndex, registeredTool, parsedArgsResult, bucket: 'read_parallel', effectiveRiskTier: 'read' };
  }
  const dynamicRisk = classifyWriteRisk({
    toolName: call.name,
    args: parsedArgsResult.args,
    isProactiveSuggestion,
  });
  if (registeredTool.riskTier === 'tier_c' || dynamicRisk === 'tier_c') {
    return { call, callIndex, registeredTool, parsedArgsResult, bucket: 'immediate_reject', effectiveRiskTier: 'tier_c' };
  }
  const resolvedTier: AgentToolRiskTier =
    registeredTool.riskTier === 'tier_b' || dynamicRisk === 'tier_b' ? 'tier_b' : 'tier_a';
  return {
    call,
    callIndex,
    registeredTool,
    parsedArgsResult,
    bucket: resolvedTier === 'tier_a' ? 'tier_a_serial' : 'tier_b_serial',
    effectiveRiskTier: resolvedTier,
  };
};

export interface ExecuteToolBatchResult {
  toolMessageByIndex: Map<number, Extract<AgentMessage, { role: 'tool' }>>;
  pendingActions: AgentPendingActionDraft[];
  clarification?: { prompt: string; question: AgentClarificationQuestion };
  aborted: boolean;
}

/**
 * 统一单批工具执行引擎（彻底废除死逻辑 `deferredToolCalls`）：
 * 1. 动态风险预分类：非法参数 / 未知幻觉工具 / Tier C 立即拒绝；
 * 2. 串行元工具（`skills.load` / `tools.load_extra`）；
 * 3. 有界并发（并发度 4）执行只读工具；
 * 4. 串行执行 Tier A 自动写入（精细按 `mutatedCollections` 失效读缓存）；
 * 5. 收集全部 Tier B 审批草稿。
 */
export const executeToolCallBatch = async (params: {
  normalizedToolCalls: readonly AgentToolCall[];
  step: number;
  state: LoopExecutionState;
  deps: AgentLoopDeps;
  allowedToolsSet: ReadonlySet<string> | undefined;
  effectiveSignal: AbortSignal | undefined;
  emitDelta: DeltaEmitter;
}): Promise<ExecuteToolBatchResult> => {
  const { normalizedToolCalls, step, state, deps, allowedToolsSet, effectiveSignal, emitDelta } = params;
  const toolMessageByIndex = new Map<number, Extract<AgentMessage, { role: 'tool' }>>();
  const pendingActions: AgentPendingActionDraft[] = [];
  let clarification: { prompt: string; question: AgentClarificationQuestion } | undefined;
  let aborted = false;

  const baseToolCtx: AgentToolContext = {
    runId: state.runId,
    sessionId: state.sessionId,
    nowIso: state.nowIso,
    ...(effectiveSignal ? { signal: effectiveSignal } : {}),
    userInput: state.userInput,
    activeViewContext: state.activeViewContext,
    allowedTools: allowedToolsSet,
    isProactiveSuggestion: state.isProactiveSuggestion,
    ...(state.incognito ? { incognito: true } : {}),
  };

  const executePreparedCall = async (
    item: PreparedBatchCall,
    options?: { skipStagnationTracking?: boolean },
  ): Promise<void> => {
    if (aborted || effectiveSignal?.aborted) {
      aborted = true;
      return;
    }
    const { call, callIndex, registeredTool, parsedArgsResult, effectiveRiskTier } = item;

    if (!parsedArgsResult.ok) {
      const instantIso = new Date().toISOString();
      state.consecutiveFailureCount += 1;
      const attempts = (state.repairAttemptsByTool.get(call.name) ?? 0) + 1;
      state.repairAttemptsByTool.set(call.name, attempts);
      const userFacing = formatToolErrorForUser(call.name, 'invalid_args', parsedArgsResult.error);
      upsertToolTraceItem(state.toolTrace, {
        toolCallId: call.id,
        toolName: call.name,
        step,
        riskTier: effectiveRiskTier,
        status: 'failed',
        argumentSummary: summarizeArgsText(call.argumentsRaw),
        errorCode: 'invalid_args',
        errorMessage: userFacing,
        durationMs: 0,
        startedAt: instantIso,
        finishedAt: instantIso,
      });
      const guidance = attempts <= MAX_ARG_REPAIR_RETRIES
        ? '参数 JSON 格式校验未通过（非系统限制），请修正字段名、类型或引号格式后重新调用该工具（在本轮立即重试）。'
        : '该工具参数格式修正重试已达上限，请停止重试，向用户如实说明本次未能整理出有效参数并提供换种说法重试的选项；严禁说成“系统限制/被拦住”或承诺日后自动补上。';
      if (attempts > MAX_ARG_REPAIR_RETRIES || state.consecutiveFailureCount >= MAX_CONSECUTIVE_TOOL_FAILURES) {
        state.forceFinalAnswer = true;
      }
      toolMessageByIndex.set(callIndex, formatFailedToolMessage(call.id, call.name, 'invalid_args', parsedArgsResult.error, guidance));
      emitDelta('tool-call-start', JSON.stringify({ toolCallId: call.id, toolName: call.name }), step);
      emitDelta('tool-call-result', JSON.stringify({ toolCallId: call.id, toolName: call.name, status: 'failed', error: userFacing }), step);
      return;
    }

    const parsedArgs = parsedArgsResult.args;
    const signature = `${call.name}:${safeCanonicalJsonStringify(parsedArgs)}`;
    const argumentSummary = summarizeArgsText(parsedArgs);

    if (!registeredTool) {
      const instantIso = new Date().toISOString();
      state.consecutiveFailureCount += 1;
      if (state.consecutiveFailureCount >= MAX_CONSECUTIVE_TOOL_FAILURES) state.forceFinalAnswer = true;
      const errMsg = `未找到可用工具：${call.name}`;
      const userFacing = formatToolErrorForUser(call.name, 'not_found', errMsg);
      upsertToolTraceItem(state.toolTrace, {
        toolCallId: call.id,
        toolName: call.name,
        step,
        riskTier: 'read',
        status: 'blocked',
        argumentSummary,
        errorCode: 'not_found',
        errorMessage: userFacing,
        durationMs: 0,
        startedAt: instantIso,
        finishedAt: instantIso,
      });
      emitDelta('tool-call-start', JSON.stringify({ toolCallId: call.id, toolName: call.name }), step);
      emitDelta('tool-call-result', JSON.stringify({ toolCallId: call.id, toolName: call.name, status: 'blocked', code: 'not_found', error: userFacing }), step);
      toolMessageByIndex.set(
        callIndex,
        formatBlockedToolMessage(
          call.id,
          call.name,
          'not_found',
          errMsg,
          false,
          '该工具不存在或尚未加载。请先调用 tools.load_extra 核对扩展工具包；若确认现有操作里没有这一项，请如实表述为“现有操作里没有这一项”并给出真实手动路径，切勿编造工具名或说成“系统限制”。',
          { toolMissing: true },
        ),
      );
      return;
    }

    if (state.forceFinalAnswer) {
      const instantIso = new Date().toISOString();
      const stopMsg = '已达到本轮操作次数限制，未继续执行下一步。';
      upsertToolTraceItem(state.toolTrace, {
        toolCallId: call.id,
        toolName: call.name,
        step,
        riskTier: effectiveRiskTier,
        status: 'blocked',
        argumentSummary,
        errorCode: 'loop_stopped',
        errorMessage: stopMsg,
        durationMs: 0,
        startedAt: instantIso,
        finishedAt: instantIso,
      });
      emitDelta('tool-call-start', JSON.stringify({ toolCallId: call.id, toolName: call.name }), step);
      emitDelta('tool-call-result', JSON.stringify({
        toolCallId: call.id,
        toolName: call.name,
        status: 'blocked',
        code: 'loop_stopped',
        error: stopMsg,
      }), step);
      toolMessageByIndex.set(callIndex, formatBlockedToolMessage(call.id, call.name, 'loop_stopped', stopMsg, false));
      return;
    }

    if (
      !options?.skipStagnationTracking
      && (isConsecutiveRepeatStagnation(state.recentCallSignatures, signature)
        || isPingPongStagnation(state.recentCallSignatures, signature))
    ) {
      const instantIso = new Date().toISOString();
      const stagnationMsg = '检测到连续重复的操作请求，已自动停止重复尝试。';
      state.forceFinalAnswer = true;
      state.recentCallSignatures.push(signature);
      upsertToolTraceItem(state.toolTrace, {
        toolCallId: call.id,
        toolName: call.name,
        step,
        riskTier: effectiveRiskTier,
        status: 'blocked',
        argumentSummary,
        errorCode: 'loop_stagnation',
        errorMessage: stagnationMsg,
        durationMs: 0,
        startedAt: instantIso,
        finishedAt: instantIso,
      });
      emitDelta('tool-call-start', JSON.stringify({ toolCallId: call.id, toolName: call.name }), step);
      emitDelta('tool-call-result', JSON.stringify({
        toolCallId: call.id,
        toolName: call.name,
        status: 'blocked',
        code: 'loop_stagnation',
        error: stagnationMsg,
      }), step);
      toolMessageByIndex.set(
        callIndex,
        formatBlockedToolMessage(call.id, call.name, 'loop_stagnation', '检测到重复或交替循环调用相同工具与参数，已停止工具循环。', false, '请立即停止调用工具，直接基于目前掌握的信息向用户给出最终回复。'),
      );
      return;
    }

    if (!options?.skipStagnationTracking) {
      state.recentCallSignatures.push(signature);
    }

    if (registeredTool.readOnly === true && state.readCache.has(signature)) {
      const cached = state.readCache.get(signature)!;
      const instantIso = new Date().toISOString();
      // 命中缓存不再重置 consecutiveFailureCount，避免缓存读掩盖连续失败死循环
      upsertToolTraceItem(state.toolTrace, {
        toolCallId: call.id,
        toolName: call.name,
        step,
        riskTier: effectiveRiskTier,
        status: 'succeeded',
        fromCache: true,
        argumentSummary,
        resultSummary: summarizeShortText(cached.outcome.summary),
        ...(cached.outcome.undoToken ? { undoToken: cached.outcome.undoToken } : {}),
        ...(cached.outcome.exportArtifact ? { exportArtifact: cached.outcome.exportArtifact } : {}),
        durationMs: 0,
        startedAt: instantIso,
        finishedAt: instantIso,
      });
      emitDelta('tool-call-start', JSON.stringify({ toolCallId: call.id, toolName: call.name, fromCache: true }), step);
      emitDelta('tool-call-result', JSON.stringify({ toolCallId: call.id, toolName: call.name, status: 'succeeded', fromCache: true, summary: cached.outcome.summary }), step);
      toolMessageByIndex.set(callIndex, formatOkToolMessage(call.id, call.name, cached.outcome));
      return;
    }

    const rawEffectiveAllowedTools = resolveEffectiveAllowedTools(allowedToolsSet, deps.getDynamicAllowedTools?.(state.runId));
    if (
      state.webSearchEnabled === false
      && call.name === 'web.search'
      && (rawEffectiveAllowedTools === undefined || rawEffectiveAllowedTools.has('web.search'))
    ) {
      const instantIso = new Date().toISOString();
      upsertToolTraceItem(state.toolTrace, {
        toolCallId: call.id,
        toolName: call.name,
        step,
        riskTier: effectiveRiskTier,
        status: 'blocked',
        argumentSummary,
        errorCode: 'permission_denied',
        errorMessage: WEB_SEARCH_DISABLED_BLOCKED_MESSAGE,
        durationMs: 0,
        startedAt: instantIso,
        finishedAt: instantIso,
      });
      emitDelta('tool-call-start', JSON.stringify({ toolCallId: call.id, toolName: call.name }), step);
      emitDelta('tool-call-result', JSON.stringify({
        toolCallId: call.id,
        toolName: call.name,
        status: 'blocked',
        code: 'permission_denied',
        error: WEB_SEARCH_DISABLED_BLOCKED_MESSAGE,
      }), step);
      toolMessageByIndex.set(
        callIndex,
        formatBlockedToolMessage(
          call.id,
          call.name,
          'permission_denied',
          WEB_SEARCH_DISABLED_BLOCKED_MESSAGE,
          false,
        ),
      );
      return;
    }

    const effectiveAllowedTools = rawEffectiveAllowedTools;
    const res = await executeSingleToolCall({
      toolCallId: call.id,
      toolName: call.name,
      args: parsedArgs,
      step,
      riskTier: effectiveRiskTier,
      toolCtx: { ...baseToolCtx, allowedTools: effectiveAllowedTools, currentToolCallId: call.id },
      toolTrace: state.toolTrace,
      deps,
      effectiveSignal,
      emitDelta,
      onBlockedGuidance: (code, message, recoverable) => {
        if (!recoverable) return undefined;
        const attempts = (state.repairAttemptsByTool.get(call.name) ?? 0) + 1;
        state.repairAttemptsByTool.set(call.name, attempts);
        if (attempts <= MAX_ARG_REPAIR_RETRIES) {
          if (code === 'invalid_args' || code === 'validation_error') {
            return `这是参数或枚举校验未通过（${message}），并非系统限制。请立刻修正参数（换合法枚举值或删掉非必要可选字段）并在本轮下一步重试；严禁向用户说成“系统限制/被拦住”或承诺“等放开后再补上”。`;
          }
          return `前置校验未通过（${message}），请核对并修正参数后在下一步重试；严禁说成“系统限制/被拦住”。`;
        }
        state.forceFinalAnswer = true;
        return `该工具参数修正重试已达 ${MAX_ARG_REPAIR_RETRIES} 次上限，请停止重试，向用户如实说明原因并提供换方式重来的选项；严禁说成“系统限制/被拦住”或承诺“等放开后再补上”。`;
      },
    });

    if (res.kind === 'cancelled') {
      aborted = true;
      return;
    }
    if (res.kind === 'ok' && res.outcome?.kind === 'ok') {
      state.consecutiveFailureCount = 0;
      state.repairAttemptsByTool.delete(call.name);
      if (registeredTool.readOnly === true) {
        state.readCache.set(signature, {
          outcome: res.outcome,
          toolName: call.name,
          readCollections: inferReadToolCollections(registeredTool, call.name, parsedArgs),
        });
      } else {
        invalidateReadCacheByMutations(state.readCache, res.outcome.mutatedCollections);
      }
      if (res.message) toolMessageByIndex.set(callIndex, res.message);
      if (res.abortedAfterCommit || effectiveSignal?.aborted) {
        aborted = true;
      }
      return;
    }
    if (res.kind === 'needs_approval' && res.draft) {
      state.consecutiveFailureCount = 0;
      state.repairAttemptsByTool.delete(call.name);
      pendingActions.push(res.draft);
      return;
    }
    if (res.kind === 'clarify' && res.clarification) {
      state.consecutiveFailureCount = 0;
      state.repairAttemptsByTool.delete(call.name);
      if (!clarification) {
        clarification = res.clarification;
      }
      return;
    }
    state.consecutiveFailureCount += 1;
    if (state.consecutiveFailureCount >= MAX_CONSECUTIVE_TOOL_FAILURES) {
      state.forceFinalAnswer = true;
    }
    if (res.message) toolMessageByIndex.set(callIndex, res.message);
  };

  const classified = normalizedToolCalls.map((call, idx) =>
    classifyBatchCall(call, idx, deps.toolBus.getTool(call.name), state.isProactiveSuggestion));

  for (const item of classified.filter((c) => c.bucket === 'immediate_reject')) {
    await executePreparedCall(item);
    if (aborted) break;
  }
  if (!aborted) {
    for (const item of classified.filter((c) => c.bucket === 'meta_serial')) {
      await executePreparedCall(item);
      if (aborted || clarification) break;
    }
  }
  if (!aborted && !clarification) {
    const readParallel = classified.filter((c) => c.bucket === 'read_parallel');
    const seenBatchReadSigs = new Set<string>();
    const uniqueReads: PreparedBatchCall[] = [];
    const duplicateReads: Array<{ item: PreparedBatchCall; sig: string }> = [];
    const firstReadBySig = new Map<string, PreparedBatchCall>();
    for (const item of readParallel) {
      const sig = item.parsedArgsResult.ok
        ? `${item.call.name}:${safeCanonicalJsonStringify(item.parsedArgsResult.args)}`
        : `${item.call.name}:${item.callIndex}`;
      if (seenBatchReadSigs.has(sig)) {
        duplicateReads.push({ item, sig });
      } else {
        seenBatchReadSigs.add(sig);
        firstReadBySig.set(sig, item);
        uniqueReads.push(item);
      }
    }
    await runWithConcurrencyLimit(uniqueReads, READ_ONLY_CONCURRENCY_LIMIT, (item) =>
      executePreparedCall(item));
    if (!aborted) {
      for (const { item, sig } of duplicateReads) {
        const firstItem = firstReadBySig.get(sig);
        const firstMessage = firstItem ? toolMessageByIndex.get(firstItem.callIndex) : undefined;
        const firstTrace = firstItem
          ? state.toolTrace.find((entry) => entry.toolCallId === firstItem.call.id)
          : undefined;
        if (
          firstItem
          && firstMessage
          && firstTrace
          && (firstTrace.status === 'failed' || firstTrace.status === 'blocked')
        ) {
          // 同批重复失败读直接复用首次失败结果，不重复执行也不双倍累加 consecutiveFailureCount。
          const instantIso = new Date().toISOString();
          upsertToolTraceItem(state.toolTrace, {
            ...firstTrace,
            toolCallId: item.call.id,
            fromCache: true,
            durationMs: 0,
            startedAt: instantIso,
            finishedAt: instantIso,
          });
          emitDelta('tool-call-start', JSON.stringify({ toolCallId: item.call.id, toolName: item.call.name, fromCache: true }), step);
          emitDelta('tool-call-result', JSON.stringify({
            toolCallId: item.call.id,
            toolName: item.call.name,
            status: firstTrace.status,
            fromCache: true,
            ...(firstTrace.errorCode ? { code: firstTrace.errorCode } : {}),
            ...(firstTrace.errorMessage ? { error: firstTrace.errorMessage } : {}),
          }), step);
          toolMessageByIndex.set(item.callIndex, {
            ...firstMessage,
            toolCallId: item.call.id,
          });
          continue;
        }
        // 同批内去重的重复读直接命中本批结果，不重复累计停滞签名，避免误杀同批合法写入。
        await executePreparedCall(item, { skipStagnationTracking: true });
        if (aborted) break;
      }
    }
  }
  if (!aborted && !clarification) {
    for (const item of classified.filter((c) => c.bucket === 'tier_a_serial')) {
      await executePreparedCall(item);
      if (aborted) break;
    }
  }
  if (!aborted && !clarification) {
    for (const item of classified.filter((c) => c.bucket === 'tier_b_serial')) {
      await executePreparedCall(item);
      if (aborted) break;
    }
  }

  return {
    toolMessageByIndex,
    pendingActions,
    ...(clarification ? { clarification } : {}),
    aborted,
  };
};

export interface ApprovedDraftOutcomeEntry {
  toolCallId: string;
  toolName: string;
  kind: 'ok' | 'blocked' | 'failed';
  code?: string;
  userFacingError?: string;
}

export interface ExecuteApprovedDraftsResult {
  toolResultByCallId: Map<string, Extract<AgentMessage, { role: 'tool' }>>;
  approvalOutcomeLines: string[];
  approvedOutcomes: ApprovedDraftOutcomeEntry[];
  anyWriteSucceeded: boolean;
  /** 至少有一条已批准操作实际进入并完成了执行（区别于仅记录用户取消勾选的草稿）。 */
  anyApprovedExecuted: boolean;
  cancelled: boolean;
}

/**
 * 审批恢复阶段统一执行已批准/已拒绝的待确认草稿，复用 `executeSingleToolCall`。
 */
export const executeApprovedPendingDrafts = async (params: {
  pendingActions: readonly AgentPendingActionDraft[];
  approvedSet: ReadonlySet<string>;
  modifiedArgsByToolCallId: Record<string, Record<string, unknown>> | undefined;
  step: number;
  resumeToolCtx: AgentToolContext;
  workingTrace: AgentToolTraceItem[];
  deps: AgentLoopDeps;
  effectiveSignal: AbortSignal | undefined;
  emitDelta: DeltaEmitter;
  onWriteCommitted?: () => void;
}): Promise<ExecuteApprovedDraftsResult> => {
  const {
    pendingActions,
    approvedSet,
    modifiedArgsByToolCallId,
    step,
    resumeToolCtx,
    workingTrace,
    deps,
    effectiveSignal,
    emitDelta,
    onWriteCommitted,
  } = params;
  const toolResultByCallId = new Map<string, Extract<AgentMessage, { role: 'tool' }>>();
  const approvalOutcomeLines: string[] = [];
  const approvedOutcomes: ApprovedDraftOutcomeEntry[] = [];
  let anyWriteSucceeded = false;
  let anyApprovedExecuted = false;

  for (const draft of pendingActions) {
    if (effectiveSignal?.aborted) {
      return { toolResultByCallId, approvalOutcomeLines, approvedOutcomes, anyWriteSucceeded, anyApprovedExecuted, cancelled: true };
    }

    if (!approvedSet.has(draft.toolCallId)) {
      const instantIso = new Date().toISOString();
      upsertToolTraceItem(workingTrace, {
        toolCallId: draft.toolCallId,
        toolName: draft.toolName,
        step,
        riskTier: 'tier_b',
        status: 'blocked',
        argumentSummary: summarizeArgsText(draft.args),
        errorCode: 'user_rejected',
        errorMessage: '用户取消执行该操作',
        durationMs: 0,
        startedAt: instantIso,
        finishedAt: instantIso,
      });
      toolResultByCallId.set(draft.toolCallId, {
        role: 'tool',
        toolCallId: draft.toolCallId,
        toolName: draft.toolName,
        content: JSON.stringify({ ok: false, rejected: true, message: '用户取消执行该操作' }),
      });
      approvalOutcomeLines.push(`- 已取消：${formatToolDisplayName(draft.toolName)}`);
      continue;
    }

    const modifiedArgs = modifiedArgsByToolCallId?.[draft.toolCallId];
    const finalArgs = modifiedArgs ? { ...draft.args, ...modifiedArgs } : draft.args;

    const res = await executeSingleToolCall({
      toolCallId: draft.toolCallId,
      toolName: draft.toolName,
      args: finalArgs,
      step,
      riskTier: 'tier_b',
      toolCtx: {
        ...resumeToolCtx,
        currentToolCallId: draft.toolCallId,
        ...(Array.isArray(draft.expectedVersions) ? { expectedVersions: draft.expectedVersions } : {}),
        ...(draft.idempotencyKey ? { idempotencyKey: draft.idempotencyKey } : {}),
        ...(draft.customOccToken !== undefined ? { customOccToken: draft.customOccToken } : {}),
      },
      toolTrace: workingTrace,
      deps,
      effectiveSignal,
      emitDelta,
      resumed: true,
      userModifiedArgs: modifiedArgs,
    });

    if (res.kind === 'cancelled') {
      return { toolResultByCallId, approvalOutcomeLines, approvedOutcomes, anyWriteSucceeded, anyApprovedExecuted, cancelled: true };
    }
    anyApprovedExecuted = true;
    if (res.message) toolResultByCallId.set(draft.toolCallId, res.message);

    if (res.kind === 'ok' && res.outcome?.kind === 'ok') {
      approvedOutcomes.push({ toolCallId: draft.toolCallId, toolName: draft.toolName, kind: 'ok' });
      if (
        deps.toolBus.getTool(draft.toolName)?.readOnly !== true
        || Boolean(res.outcome.undoToken)
        || Boolean(res.outcome.exportArtifact)
        || (Array.isArray(res.outcome.mutatedCollections) && res.outcome.mutatedCollections.length > 0)
      ) {
        anyWriteSucceeded = true;
        onWriteCommitted?.();
      }
      approvalOutcomeLines.push(`- 已批准并执行成功：${formatToolDisplayName(draft.toolName)}（${res.outcome.summary || '已完成'}）`);
      if (res.abortedAfterCommit || effectiveSignal?.aborted) {
        return { toolResultByCallId, approvalOutcomeLines, approvedOutcomes, anyWriteSucceeded, anyApprovedExecuted, cancelled: true };
      }
    } else if (res.kind === 'blocked') {
      const blockedCode = res.outcome?.kind === 'blocked'
        ? res.outcome.code
        : res.outcome?.kind === 'needs_approval'
          ? 'unexpected_needs_approval'
          : undefined;
      approvedOutcomes.push({
        toolCallId: draft.toolCallId,
        toolName: draft.toolName,
        kind: 'blocked',
        ...(blockedCode ? { code: blockedCode } : {}),
        ...(res.userFacingError ? { userFacingError: res.userFacingError } : {}),
      });
      approvalOutcomeLines.push(`- 已批准但被拦截：${formatToolDisplayName(draft.toolName)}（${res.userFacingError || '已拦截'}）`);
    } else if (res.kind === 'failed') {
      approvedOutcomes.push({
        toolCallId: draft.toolCallId,
        toolName: draft.toolName,
        kind: 'failed',
        code: 'tool_error',
        ...(res.userFacingError ? { userFacingError: res.userFacingError } : {}),
      });
      approvalOutcomeLines.push(`- 已批准但执行失败：${formatToolDisplayName(draft.toolName)}（${res.userFacingError || '执行失败'}）`);
    }
  }

  return { toolResultByCallId, approvalOutcomeLines, approvedOutcomes, anyWriteSucceeded, anyApprovedExecuted, cancelled: false };
};
