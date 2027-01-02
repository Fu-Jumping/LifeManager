import type {
  AgentExpectedVersion,
  AgentPendingActionDraft,
  AgentPendingRunSummary,
  AgentRefreshPendingInput,
  AgentRefreshPendingResult,
  AgentRejectInput,
  AgentRejectResult,
  AgentResumeInput,
  AgentRunResult,
  AgentUsageSummary,
} from '../../../src/types/aiAgent';
import type { AgentMessage } from '../agentToolTypes';
import { createProviderRegistry } from '../providerRegistry';
import {
  AI_RUN_CANCELLED_MESSAGE,
  clearAIRunCancellationTombstone,
  withRunCancellation,
} from '../runCancellation';
import { clearAIStreamSettledRun } from '../streamBridge';
import type { AgentToolContext } from '../tools/toolContract';
import type {
  AgentPendingRun,
  AgentPendingRunRepository,
} from '../../storage/agentPendingRunRepository';
import {
  formatVersionConflictMessage,
  PENDING_RUN_STATUS_LABELS,
  toUserFriendlyErrorMessage,
} from '../../../src/shared/ai/userFacingCopy';
import { buildDynamicTailContext, getCircadianWindow } from './tier0Perception';
import {
  buildCancelledRunResult,
  buildErrorRunResult,
  createDeltaEmitter,
  createEmptyUsageSummary,
  DEFAULT_AGENT_BUDGET_MS,
  DEFAULT_AGENT_SYSTEM_PROMPT,
  finalizeUsageSummary,
  linkAbortSignals,
  normalizeOptionalString,
  validateProviderPreflight,
  type AgentLoopDeps,
  type VerifyExpectedVersionsResult,
} from './runPreflight';
import {
  executeApprovedPendingDrafts,
  formatFailedToolMessage,
  mergeExpectedVersions,
  resolveEffectiveAllowedTools,
  resolveStepExposedTools,
} from './toolExecutor';
import {
  hasForbiddenIdentityArgModification,
  isPlainJsonSerializable,
  parseCheckpointState,
  type AgentPendingCheckpointState,
} from './checkpointState';
import { executeAgentSteps } from './stepRunner';

export { hasForbiddenIdentityArgModification, parseCheckpointState };

/**
 * 将指定会话下全部仍处于 `awaiting_approval` 的旧待审批检查点原子标记为 `superseded`，
 * 用于用户在新对话消息中绕过旧卡片时消除多卡叠加与旧上下文续跑污染。
 */
export const supersedePendingRunsForSession = (
  sessionId: string,
  deps: Pick<AgentLoopDeps, 'pendingRunRepo' | 'now'>,
  nowIsoOverride?: string,
): number => {
  const trimmedSessionId = normalizeOptionalString(sessionId);
  const repo = deps.pendingRunRepo;
  if (!trimmedSessionId || !repo) {
    return 0;
  }
  const nowIso = normalizeOptionalString(nowIsoOverride) || (deps.now?.() ?? new Date().toISOString());
  try {
    repo.expireStaleRuns(nowIso);
  } catch (expireError) {
    console.warn('[checkpointLifecycle] best-effort expireStaleRuns failed before supersede:', expireError);
  }
  if (typeof repo.supersedePendingRunsForSession === 'function') {
    return repo.supersedePendingRunsForSession(trimmedSessionId, nowIso);
  }
  let count = 0;
  for (const row of repo.listAwaitingRuns(trimmedSessionId)) {
    const res = repo.transitionRunStatus(row.runId, 'awaiting_approval', 'superseded', nowIso);
    if (res.transitioned) {
      count += 1;
    }
  }
  return count;
};

const ROLLBACKABLE_RESUME_BLOCK_CODES = new Set<string>([
  'version_conflict',
  'error',
  'tool_error',
  'sqlite_busy',
  'unexpected_needs_approval',
]);

const isExpiresAtExpired = (expiresAt: string, nowIso: string): boolean => {
  const expiresAtMs = Date.parse(expiresAt);
  const parsedNowMs = Date.parse(nowIso);
  const effectiveNowMs = Number.isFinite(parsedNowMs) ? parsedNowMs : Date.now();
  return Number.isFinite(expiresAtMs) ? expiresAtMs <= effectiveNowMs : true;
};

const tryRestorePendingStatus = (
  repo: AgentPendingRunRepository | null | undefined,
  runId: string,
  nowIso: string,
): boolean => {
  if (!repo) {
    return false;
  }
  try {
    const restored = repo.transitionRunStatus(runId, 'resumed', 'awaiting_approval', nowIso);
    if (restored.transitioned) {
      clearAIRunCancellationTombstone(runId);
      return true;
    }
    return false;
  } catch (restoreError) {
    console.error('[checkpointLifecycle] failed to rollback run status to awaiting_approval:', runId, restoreError);
    return false;
  }
};

const tryExpireCorruptedPendingRun = (
  repo: AgentPendingRunRepository | null | undefined,
  runId: string,
  nowIso: string,
): void => {
  if (!repo) {
    return;
  }
  try {
    repo.transitionRunStatus(runId, 'awaiting_approval', 'expired', nowIso);
  } catch (expireError) {
    console.warn('[checkpointLifecycle] failed to close corrupted pending run:', runId, expireError);
  }
};

type LifecycleValidationResult =
  | { ok: true; existing: AgentPendingRun; checkpoint: AgentPendingCheckpointState | null }
  | {
      ok: false;
      reason: 'missing_repo' | 'not_found' | 'expired' | 'status_mismatch' | 'storage_error';
      existing: AgentPendingRun | null;
      checkpoint: AgentPendingCheckpointState | null;
      error?: unknown;
    };

/**
 * 共享待确认运行过期清理与状态合法性校验（供 `resume` / `reject` / `refresh` 三方统一复用）。
 */
const validatePendingRunLifecycle = (
  repo: AgentPendingRunRepository | null | undefined,
  runId: string,
  nowIso: string,
): LifecycleValidationResult => {
  if (!repo) {
    return { ok: false, reason: 'missing_repo', existing: null, checkpoint: null };
  }

  try {
    repo.expireStaleRuns(nowIso);
  } catch (expireError) {
    console.warn('[checkpointLifecycle] best-effort expireStaleRuns failed:', expireError);
  }

  let existing: AgentPendingRun | null;
  try {
    existing = repo.getPendingRun(runId);
  } catch (readError) {
    return { ok: false, reason: 'storage_error', existing: null, checkpoint: null, error: readError };
  }
  if (!existing) {
    return { ok: false, reason: 'not_found', existing: null, checkpoint: null };
  }

  const checkpoint = parseCheckpointState(existing.stateJson);
  const parsedNowMs = Date.parse(nowIso);
  const effectiveNowIso = Number.isFinite(parsedNowMs)
    ? new Date(parsedNowMs).toISOString()
    : new Date().toISOString();
  const isRunExpired = isExpiresAtExpired(existing.expiresAt, effectiveNowIso);

  if (existing.status === 'expired' || (existing.status === 'awaiting_approval' && isRunExpired)) {
    if (existing.status === 'awaiting_approval') {
      try {
        repo.transitionRunStatus(runId, 'awaiting_approval', 'expired', effectiveNowIso);
      } catch (transitionError) {
        console.warn('[checkpointLifecycle] failed to mark expired pending run:', runId, transitionError);
      }
    }
    return { ok: false, reason: 'expired', existing, checkpoint };
  }

  if (existing.status !== 'awaiting_approval') {
    return { ok: false, reason: 'status_mismatch', existing, checkpoint };
  }

  return { ok: true, existing, checkpoint };
};

/**
 * 恢复处于审批挂起状态的 AI Agent 运行：
 * 依次执行共享过期/状态核对、换靶校验、同步原子抢占状态锁（`awaiting_approval -> resumed`）、
 * 乐观锁校验（冲突或异常原子回退 `awaiting_approval` 防止卡片蒸发）、已批准写工具执行与续跑循环。
 */
export const resumeAgentLoop = async (
  input: AgentResumeInput,
  deps: AgentLoopDeps & { dayStartHour?: number; startOfWeek?: 0 | 1 },
): Promise<AgentRunResult> => {
  const startedAtMs = Date.now();
  const runId = normalizeOptionalString(input.runId);
  const nowIso = normalizeOptionalString(input.nowIso) || (deps.now?.() ?? new Date().toISOString());
  const fallbackCircadian = getCircadianWindow(nowIso);

  const lifecycle = validatePendingRunLifecycle(deps.pendingRunRepo, runId, nowIso);
  if (!lifecycle.ok) {
    const existing = lifecycle.existing;
    const cp = lifecycle.checkpoint;
    const sessionId = cp?.inputContext.sessionId ?? existing?.sessionId ?? '';
    const assistantMessageId = cp?.inputContext.assistantMessageId ?? existing?.assistantMessageId ?? '';
    const route = cp?.inputContext.route ?? 'agent_loop';
    const emotionLevel = cp?.inputContext.emotionLevel ?? 'neutral';
    const circadianWindow = cp?.inputContext.circadianWindow ?? fallbackCircadian;

    if (lifecycle.reason === 'missing_repo') {
      return buildErrorRunResult({
        runId, sessionId, assistantMessageId, route, emotionLevel, circadianWindow,
        error: { code: 'missing_pending_run_repo', message: '待确认操作存储暂不可用，请重启应用后再试。', retryable: false },
      });
    }
    if (lifecycle.reason === 'storage_error') {
      return buildErrorRunResult({
        runId, sessionId, assistantMessageId, route, emotionLevel, circadianWindow,
        error: {
          code: 'storage_error',
          message: toUserFriendlyErrorMessage(lifecycle.error, '读取待确认操作记录失败，请稍后重试。'),
          retryable: true,
        },
      });
    }
    if (lifecycle.reason === 'not_found') {
      return buildErrorRunResult({
        runId, sessionId, assistantMessageId, route, emotionLevel, circadianWindow,
        error: { code: 'not_found', message: '未找到对应的待审批运行记录。', retryable: false },
      });
    }
    if (lifecycle.reason === 'expired') {
      return buildErrorRunResult({
        runId, sessionId, assistantMessageId, route, emotionLevel, circadianWindow,
        toolTrace: cp?.toolTrace ?? [],
        usageSummary: cp?.usageSummary ?? createEmptyUsageSummary(),
        error: { code: 'expired', message: '该待审批操作已过期，请重新发起请求。', retryable: false },
      });
    }
    return buildErrorRunResult({
      runId, sessionId, assistantMessageId, route, emotionLevel, circadianWindow,
      toolTrace: cp?.toolTrace ?? [],
      usageSummary: cp?.usageSummary ?? createEmptyUsageSummary(),
      error: {
        code: 'already_resolved',
        message: `这项待确认操作${PENDING_RUN_STATUS_LABELS[existing?.status ?? 'resumed'] ?? '已处理'}，无需重复执行。`,
        retryable: false,
      },
    });
  }

  const { existing: existingRun, checkpoint } = lifecycle;
  const sessionId = checkpoint?.inputContext.sessionId ?? existingRun.sessionId;
  const assistantMessageId = checkpoint?.inputContext.assistantMessageId ?? existingRun.assistantMessageId;
  const route = checkpoint?.inputContext.route ?? 'agent_loop';
  const emotionLevel = checkpoint?.inputContext.emotionLevel ?? 'neutral';
  const circadianWindow = fallbackCircadian;

  if (!checkpoint) {
    tryExpireCorruptedPendingRun(deps.pendingRunRepo, runId, nowIso);
    return buildErrorRunResult({
      runId, sessionId, assistantMessageId, route, emotionLevel, circadianWindow,
      error: { code: 'invalid_checkpoint', message: '这条待确认操作记录已损坏失效，已自动关闭，请重新向助手发起请求。', retryable: false },
    });
  }

  if (existingRun.expectedVersionsCorrupted) {
    tryExpireCorruptedPendingRun(deps.pendingRunRepo, runId, nowIso);
    return buildErrorRunResult({
      runId, sessionId, assistantMessageId, route, emotionLevel, circadianWindow,
      toolTrace: checkpoint.toolTrace,
      usageSummary: checkpoint.usageSummary,
      error: { code: 'invalid_checkpoint', message: '这条待确认操作的版本校验信息已损坏，已自动关闭，请重新向助手发起请求。', retryable: false },
    });
  }

  const approvedToolCallIdsInput = input.approvedToolCallIds;
  const isAllApproved = approvedToolCallIdsInput === undefined;
  const approvedSet = approvedToolCallIdsInput === undefined
    ? new Set(checkpoint.pendingActions.map((draft) => draft.toolCallId))
    : new Set(approvedToolCallIdsInput.map((id) => id.trim()).filter(Boolean));
  const approvedDrafts = checkpoint.pendingActions.filter((draft) => approvedSet.has(draft.toolCallId));
  const resolveVersionsToVerify = (): AgentExpectedVersion[] => {
    if (approvedDrafts.length === 0) {
      return [];
    }
    const draftVersions = mergeExpectedVersions(approvedDrafts);
    return draftVersions.length > 0
      ? draftVersions
      : (isAllApproved ? (existingRun.expectedVersions as AgentExpectedVersion[]) : []);
  };

  const preflight = validateProviderPreflight(input, deps.apiKey);
  if (!preflight.ok) {
    // AI-UX-006: 配置未就绪（如无访问密钥）时，不抢占状态锁先做只读版本核对；
    // 发现真实版本冲突时优先返回 version_conflict，避免掩盖过期/冲突待确认卡。
    const preflightVersions = deps.verifyExpectedVersions ? resolveVersionsToVerify() : [];
    if (deps.verifyExpectedVersions && preflightVersions.length > 0) {
      try {
        const versionCheck = await deps.verifyExpectedVersions(preflightVersions, { runId, sessionId });
        if (!versionCheck.ok) {
          const conflictMessage = formatVersionConflictMessage(versionCheck.conflicts);
          return buildErrorRunResult({
            runId, sessionId, assistantMessageId, route, emotionLevel, circadianWindow,
            replyText: conflictMessage,
            toolTrace: checkpoint.toolTrace,
            usageSummary: checkpoint.usageSummary,
            error: { code: 'version_conflict', message: conflictMessage, retryable: false },
          });
        }
      } catch {
        // 配置缺失态下只读版本探测异常时不掩盖原始配置提示。
      }
    }
    return buildErrorRunResult({
      runId, sessionId, assistantMessageId, route, emotionLevel, circadianWindow,
      toolTrace: checkpoint.toolTrace,
      usageSummary: checkpoint.usageSummary,
      error: preflight.error,
    });
  }

  const registry = deps.registry ?? createProviderRegistry();
  const adapter = registry.get(preflight.value.presetKind);
  if (typeof adapter.runAgentStep !== 'function') {
    return buildErrorRunResult({
      runId, sessionId, assistantMessageId, route, emotionLevel, circadianWindow,
      toolTrace: checkpoint.toolTrace,
      usageSummary: checkpoint.usageSummary,
      error: { code: 'unsupported_agent_step', message: '当前连接的 AI 服务暂不支持助手自动操作，请更换模型或服务设置。', retryable: false },
    });
  }

  if (input.modifiedArgsByToolCallId !== undefined && !isPlainJsonSerializable(input.modifiedArgsByToolCallId)) {
    return buildErrorRunResult({
      runId, sessionId, assistantMessageId, route, emotionLevel, circadianWindow,
      toolTrace: checkpoint.toolTrace,
      usageSummary: checkpoint.usageSummary,
      error: { code: 'invalid_modified_args', message: '提交的修改参数格式不受支持，请取消后重新发起。', retryable: false },
    });
  }

  for (const draft of approvedDrafts) {
    if (hasForbiddenIdentityArgModification(draft, input.modifiedArgsByToolCallId?.[draft.toolCallId])) {
      return buildErrorRunResult({
        runId, sessionId, assistantMessageId, route, emotionLevel, circadianWindow,
        toolTrace: checkpoint.toolTrace,
        usageSummary: checkpoint.usageSummary,
        error: { code: 'invalid_modified_args', message: '出于并发安全保护，暂不支持在确认卡片中更换目标记录，请取消后重新发起。', retryable: false },
      });
    }
  }

  // 同步原子抢占状态锁，杜绝异步空窗内的并发 resume/reject TOCTOU 竞争。
  let transition: ReturnType<AgentPendingRunRepository['transitionRunStatus']>;
  try {
    transition = deps.pendingRunRepo!.transitionRunStatus(
      runId,
      'awaiting_approval',
      'resumed',
      nowIso,
    );
  } catch (lockError) {
    return buildErrorRunResult({
      runId, sessionId, assistantMessageId, route, emotionLevel, circadianWindow,
      toolTrace: checkpoint.toolTrace,
      usageSummary: checkpoint.usageSummary,
      error: {
        code: 'storage_error',
        message: toUserFriendlyErrorMessage(lockError, '锁定待确认操作失败，请稍后重试。'),
        retryable: true,
      },
    });
  }
  if (!transition.transitioned) {
    const code = transition.reason === 'not_found'
      ? 'not_found'
      : transition.run?.status === 'expired'
        ? 'expired'
        : 'concurrent_resume';
    return buildErrorRunResult({
      runId, sessionId, assistantMessageId, route, emotionLevel, circadianWindow,
      toolTrace: checkpoint.toolTrace,
      usageSummary: checkpoint.usageSummary,
      error: {
        code,
        message: code === 'concurrent_resume'
          ? '这项操作刚刚已经处理过了，无需重复点击。'
          : '这项待确认操作已无法继续执行。',
        retryable: false,
      },
    });
  }

  clearAIStreamSettledRun(runId);
  clearAIRunCancellationTombstone(runId);
  const emitDelta = createDeltaEmitter(runId, deps.onStreamDelta);
  const priorDurationMs = checkpoint.usageSummary.durationMs ?? 0;

  if (deps.verifyExpectedVersions && approvedDrafts.length > 0) {
    const versionsToVerify = resolveVersionsToVerify();

    if (versionsToVerify.length > 0) {
      let versionCheck: VerifyExpectedVersionsResult;
      try {
        versionCheck = await deps.verifyExpectedVersions(versionsToVerify, { runId, sessionId });
      } catch (verifyError) {
        tryRestorePendingStatus(deps.pendingRunRepo, runId, nowIso);
        const verifyErrorMessage = toUserFriendlyErrorMessage(
          verifyError,
          '核对最新数据版本时出现异常，本次操作尚未执行，请稍后再试。',
        );
        emitDelta('error', verifyErrorMessage, checkpoint.step);
        return buildErrorRunResult({
          runId, sessionId, assistantMessageId, route, emotionLevel, circadianWindow,
          replyText: verifyErrorMessage,
          toolTrace: checkpoint.toolTrace,
          usageSummary: finalizeUsageSummary(checkpoint.usageSummary, startedAtMs, priorDurationMs),
          error: { code: 'version_check_failed', message: verifyErrorMessage, retryable: true },
        });
      }
      if (!versionCheck.ok) {
        tryRestorePendingStatus(deps.pendingRunRepo, runId, nowIso);
        const conflictMessage = formatVersionConflictMessage(versionCheck.conflicts);
        emitDelta('error', conflictMessage, checkpoint.step);
        return buildErrorRunResult({
          runId, sessionId, assistantMessageId, route, emotionLevel, circadianWindow,
          replyText: conflictMessage,
          toolTrace: checkpoint.toolTrace,
          usageSummary: finalizeUsageSummary(checkpoint.usageSummary, startedAtMs, priorDurationMs),
          error: { code: 'version_conflict', message: conflictMessage, retryable: false },
        });
      }
    }
  }

  try {
    deps.onResumeInit?.(runId, {
      sessionId,
      incognito: checkpoint.inputContext.incognito === true,
      userInput: checkpoint.inputContext.input,
      emotionLevel,
    });
    if (checkpoint.activeSkillState !== undefined && deps.restoreRunSkillState) {
      deps.restoreRunSkillState(runId, checkpoint.activeSkillState);
    }
  } catch (initError) {
    tryRestorePendingStatus(deps.pendingRunRepo, runId, nowIso);
    const initMessage = toUserFriendlyErrorMessage(
      initError,
      '准备恢复执行时遇到异常，本次操作尚未执行，请稍后重试。',
    );
    emitDelta('error', initMessage, checkpoint.step);
    return buildErrorRunResult({
      runId, sessionId, assistantMessageId, route, emotionLevel, circadianWindow,
      toolTrace: checkpoint.toolTrace,
      usageSummary: finalizeUsageSummary(checkpoint.usageSummary, startedAtMs, priorDurationMs),
      error: { code: 'resume_init_failed', message: initMessage, retryable: true },
    });
  }

  const budgetMs = deps.budgetMs ?? DEFAULT_AGENT_BUDGET_MS;
  const staticSystemPrompt = deps.systemPrompt ?? DEFAULT_AGENT_SYSTEM_PROMPT;

  return withRunCancellation(runId, async (registrySignal) => {
    const linked = linkAbortSignals(deps.signal, registrySignal);
    let anyWriteCommitted = false;
    const workingTrace = [...checkpoint.toolTrace];
    const workingUsage: AgentUsageSummary = { ...checkpoint.usageSummary };
    try {
      const effectiveSignal = linked.signal;
      if (effectiveSignal?.aborted) {
        // 尚未执行任何写操作前被取消：安全回退为 awaiting_approval，避免卡片永久报废。
        tryRestorePendingStatus(deps.pendingRunRepo, runId, nowIso);
        emitDelta('error', AI_RUN_CANCELLED_MESSAGE, checkpoint.step);
        return buildCancelledRunResult({
          runId, sessionId, assistantMessageId, route, emotionLevel, circadianWindow,
          toolTrace: checkpoint.toolTrace,
          usageSummary: finalizeUsageSummary(checkpoint.usageSummary, startedAtMs, priorDurationMs),
        });
      }

      const filterOutWebSearch =
        input.webSearchEnabled === false || checkpoint.inputContext.webSearchEnabled === false;
      const normalizedAllowedTools = Array.isArray(checkpoint.inputContext.allowedTools)
        ? (filterOutWebSearch
            ? checkpoint.inputContext.allowedTools.filter((name) => name !== 'web.search')
            : checkpoint.inputContext.allowedTools)
        : undefined;
      const allowedToolsSet = normalizedAllowedTools ? new Set(normalizedAllowedTools) : undefined;
      const rawResumeAllowedTools = resolveEffectiveAllowedTools(
        allowedToolsSet,
        deps.getDynamicAllowedTools?.(runId),
      );
      const effectiveResumeAllowedTools =
        filterOutWebSearch && rawResumeAllowedTools?.has('web.search')
          ? new Set([...rawResumeAllowedTools].filter((name) => name !== 'web.search'))
          : rawResumeAllowedTools;
      const approvedIdempotencyKeys = new Set(
        approvedDrafts
          .map((draft) => draft.idempotencyKey?.trim())
          .filter((key): key is string => Boolean(key)),
      );

      const resumeToolCtx: AgentToolContext = {
        runId,
        sessionId,
        nowIso,
        ...(effectiveSignal ? { signal: effectiveSignal } : {}),
        userInput: checkpoint.inputContext.input,
        activeViewContext: checkpoint.inputContext.activeViewContext,
        allowedTools: effectiveResumeAllowedTools,
        approvedToolCallIds: approvedSet,
        approvedIdempotencyKeys,
        isProactiveSuggestion: checkpoint.inputContext.isProactiveSuggestion,
        ...(checkpoint.inputContext.incognito ? { incognito: true } : {}),
      };

      const draftExec = await executeApprovedPendingDrafts({
        pendingActions: checkpoint.pendingActions,
        approvedSet,
        modifiedArgsByToolCallId: input.modifiedArgsByToolCallId,
        step: checkpoint.step,
        resumeToolCtx,
        workingTrace,
        deps,
        effectiveSignal,
        emitDelta,
        onWriteCommitted: () => {
          anyWriteCommitted = true;
        },
      });

      anyWriteCommitted = draftExec.anyWriteSucceeded;

      if (draftExec.cancelled) {
        const canRestorePending = !draftExec.anyWriteSucceeded && !draftExec.anyApprovedExecuted;
        if (canRestorePending) {
          tryRestorePendingStatus(deps.pendingRunRepo, runId, nowIso);
        }
        emitDelta('error', AI_RUN_CANCELLED_MESSAGE, checkpoint.step);
        return {
          ...buildCancelledRunResult({
            runId, sessionId, assistantMessageId, route, emotionLevel, circadianWindow,
            toolTrace: canRestorePending ? checkpoint.toolTrace : workingTrace,
            usageSummary: finalizeUsageSummary(workingUsage, startedAtMs, priorDurationMs),
          }),
          ...(draftExec.anyWriteSucceeded ? { committedMutations: true } : {}),
        };
      }

      if (
        !draftExec.anyWriteSucceeded
        && draftExec.approvedOutcomes.length > 0
        && draftExec.approvedOutcomes.every(
          (entry) =>
            entry.kind === 'failed'
            || (entry.kind === 'blocked' && entry.code !== undefined && ROLLBACKABLE_RESUME_BLOCK_CODES.has(entry.code)),
        )
      ) {
        tryRestorePendingStatus(deps.pendingRunRepo, runId, nowIso);
        const hasVersionConflict = draftExec.approvedOutcomes.some((entry) => entry.code === 'version_conflict');
        const firstEntry = draftExec.approvedOutcomes[0]!;
        const rollbackCode = hasVersionConflict ? 'version_conflict' : (firstEntry.code ?? 'tool_error');
        const rollbackMessage = hasVersionConflict
          ? (firstEntry.userFacingError || formatVersionConflictMessage())
          : (firstEntry.userFacingError || '操作暂时未能完成，本次未改动任何数据，可稍后重试。');
        emitDelta('error', rollbackMessage, checkpoint.step);
        return buildErrorRunResult({
          runId, sessionId, assistantMessageId, route, emotionLevel, circadianWindow,
          replyText: rollbackMessage,
          toolTrace: checkpoint.toolTrace,
          usageSummary: finalizeUsageSummary(workingUsage, startedAtMs, priorDurationMs),
          error: {
            code: rollbackCode,
            message: rollbackMessage,
            retryable: !hasVersionConflict,
          },
        });
      }

      const toolResultByCallId = new Map<string, Extract<AgentMessage, { role: 'tool' }>>();
      for (const existingToolMsg of checkpoint.alreadyExecutedToolMessages) {
        toolResultByCallId.set(existingToolMsg.toolCallId, existingToolMsg);
      }
      for (const [callId, msg] of draftExec.toolResultByCallId.entries()) {
        toolResultByCallId.set(callId, msg);
      }

      const orderedToolMessages: Array<Extract<AgentMessage, { role: 'tool' }>> = (
        checkpoint.pausedAssistantMessage.toolCalls ?? []
      ).map((toolCall) => (
        toolResultByCallId.get(toolCall.id)
        ?? formatFailedToolMessage(toolCall.id, toolCall.name, 'missing_tool_result', '未能获取该工具的执行结果')
      ));

      const resumeDynamicTailContext = buildDynamicTailContext({
        nowIso,
        circadianWindow: fallbackCircadian,
        emotionLevel,
        activeViewContext: checkpoint.inputContext.activeViewContext,
        dayStartHour: deps.dayStartHour,
        startOfWeek: deps.startOfWeek,
      });
      const approvalResolutionNotice: AgentMessage[] = draftExec.approvalOutcomeLines.length > 0
        ? [{
            role: 'user',
            content:
              `[系统审批状态] 以上待确认操作卡片已由用户在界面完成审批并处理完毕：\n${draftExec.approvalOutcomeLines.join('\n')}\n${resumeDynamicTailContext}\n请直接基于上述最新时间上下文与真实工具结果如实向用户汇报最终完成或取消情况（若与前序对话日期不同，请以当前最新时间为准），严禁再声称“已放进待确认操作卡片”或“需要点击确认才会生效”。`,
          }]
        : [];

      const resumedMessages: AgentMessage[] = [
        ...checkpoint.messagesBeforePausedTools,
        checkpoint.pausedAssistantMessage,
        ...orderedToolMessages,
        ...approvalResolutionNotice,
      ];

      if (Array.isArray(checkpoint.loadedExtraToolDomains) && checkpoint.loadedExtraToolDomains.length > 0) {
        deps.restoreExtraToolDomains?.(runId, checkpoint.loadedExtraToolDomains);
      }
      const frozenTools = resolveStepExposedTools(deps, {
        runId,
        explicitAllowedTools: allowedToolsSet,
        filterOutWebSearch,
      });
      const defaultResumeMaxSteps = checkpoint.inputContext.complexMode ? 15 : 8;
      const maxSteps =
        typeof checkpoint.inputContext.maxSteps === 'number'
        && Number.isFinite(checkpoint.inputContext.maxSteps)
          ? Math.min(30, Math.max(1, Math.floor(checkpoint.inputContext.maxSteps)))
          : defaultResumeMaxSteps;

      const restoredReasoningSteps = Array.isArray(checkpoint.reasoningSteps)
        ? checkpoint.reasoningSteps.filter(
            (entry) =>
              entry
              && typeof entry.step === 'number'
              && Number.isFinite(entry.step)
              && typeof entry.text === 'string'
              && entry.text.trim().length > 0,
          )
        : [];
      const restoredLastReasoning =
        restoredReasoningSteps.length > 0
          ? restoredReasoningSteps[restoredReasoningSteps.length - 1]!.text
          : '';

      // 跨审批暂停永不恢复本地只读缓存，确保续跑读取到最新状态。
      const resumeLoopResult = await executeAgentSteps(
        {
          runId,
          sessionId,
          assistantMessageId,
          userInput: checkpoint.inputContext.input,
          activeViewContext: checkpoint.inputContext.activeViewContext,
          allowedTools: normalizedAllowedTools,
          isProactiveSuggestion: checkpoint.inputContext.isProactiveSuggestion,
          incognito: checkpoint.inputContext.incognito === true,
          ...(filterOutWebSearch
            ? { webSearchEnabled: false }
            : input.webSearchEnabled !== undefined
              ? { webSearchEnabled: input.webSearchEnabled }
              : checkpoint.inputContext.webSearchEnabled !== undefined
                ? { webSearchEnabled: checkpoint.inputContext.webSearchEnabled }
                : {}),
          hasPriorHistory: true,
          route,
          emotionLevel,
          circadianWindow,
          nowIso,
          providerPreset: input.providerPreset,
          normalizedBaseUrl: preflight.value.normalizedBaseUrl,
          normalizedModel: preflight.value.normalizedModel,
          apiKey: preflight.value.apiKey,
          enableStreaming: input.enableStreaming === true,
          reasoningEffort: input.reasoningEffort,
          systemPrompt: staticSystemPrompt,
          maxSteps,
          hasExplicitMaxSteps: checkpoint.inputContext.hasExplicitMaxSteps === true,
          startStep: checkpoint.step + 1,
          budgetMs,
          startedAtMs,
          baseDurationMs: priorDurationMs,
          frozenTools,
          messages: resumedMessages,
          toolTrace: workingTrace,
          usageSummary: workingUsage,
          readCache: new Map(),
          recentCallSignatures: [...(checkpoint.recentCallSignatures ?? [])],
          consecutiveFailureCount: checkpoint.consecutiveFailureCount ?? 0,
          repairAttemptsByTool: new Map(Object.entries(checkpoint.repairAttemptsByTool ?? {})),
          fakeWriteRepairCount: 0,
          fakeReadRepairCount: 0,
          falseRestrictionRepairCount: 0,
          retryExecutionRepairCount: 0,
          lengthTruncationRepairCount: checkpoint.lengthTruncatedRetries ?? 0,
          xmlFallbackSteps: checkpoint.xmlFallbackSteps ?? 0,
          salvagedTextToolCallSteps: checkpoint.salvagedTextToolCallSteps ?? 0,
          ...(checkpoint.lastFinishReason ? { lastFinishReason: checkpoint.lastFinishReason } : {}),
          isResumedRun: true,
          forceFinalAnswer: false,
          lastReasoning: restoredLastReasoning,
          reasoningSteps: restoredReasoningSteps,
          streamedVisibleText: '',
        },
        deps,
        adapter,
        effectiveSignal,
        emitDelta,
      );

      if (!resumeLoopResult.ok && draftExec.anyWriteSucceeded) {
        const hasPartialFailure = draftExec.approvalOutcomeLines.some((line) =>
          line.startsWith('- 已取消：')
          || line.startsWith('- 已批准但被拦截：')
          || line.startsWith('- 已批准但执行失败：'));
        return {
          ...resumeLoopResult,
          committedMutations: true,
          ...(resumeLoopResult.error
            ? {
                error: {
                  ...resumeLoopResult.error,
                  message: hasPartialFailure
                    ? '部分已确认操作已生效，详情请看下方记录（生成回复摘要时遇到异常，已生效的操作仍可在历史记录中撤销）。'
                    : '已确认的操作均已生效，但生成回复摘要时遇到异常（你仍可在历史记录中撤销刚才的操作）。',
                },
              }
            : {}),
        };
      }
      return resumeLoopResult;
    } catch (resumeError) {
      if (!anyWriteCommitted) {
        tryRestorePendingStatus(deps.pendingRunRepo, runId, nowIso);
      }
      const baseMsg = toUserFriendlyErrorMessage(
        resumeError,
        anyWriteCommitted
          ? '已确认的操作已生效，但生成回复摘要时遇到异常（你仍可在历史记录中撤销刚才的操作）。'
          : '执行待确认操作时遇到异常，本次未改动任何数据，请稍后重试。',
      );
      const message = anyWriteCommitted && !baseMsg.includes('已生效')
        ? `${baseMsg.replace(/[。！!]?$/u, '')}，但前序已确认操作已生效（可在历史记录中撤销）。`
        : baseMsg;
      emitDelta('error', message, checkpoint.step);
      return {
        ...buildErrorRunResult({
          runId, sessionId, assistantMessageId, route, emotionLevel, circadianWindow,
          toolTrace: anyWriteCommitted ? workingTrace : checkpoint.toolTrace,
          usageSummary: finalizeUsageSummary(
            anyWriteCommitted ? workingUsage : checkpoint.usageSummary,
            startedAtMs,
            priorDurationMs,
          ),
          error: {
            code: anyWriteCommitted ? 'resume_summary_failed' : 'resume_init_failed',
            message,
            retryable: !anyWriteCommitted,
          },
        }),
        ...(anyWriteCommitted ? { committedMutations: true } : {}),
      };
    } finally {
      linked.dispose();
    }
  });
};

/**
 * 拒绝并关闭处于待审批挂起状态的 AI Agent 运行，原子状态迁移 awaiting_approval -> rejected。
 */
export const rejectPendingAgentRun = async (
  input: AgentRejectInput,
  deps: Pick<AgentLoopDeps, 'pendingRunRepo' | 'now'>,
): Promise<AgentRejectResult> => {
  const runId = normalizeOptionalString(input.runId);
  const nowIso = normalizeOptionalString(input.nowIso) || (deps.now?.() ?? new Date().toISOString());

  const lifecycle = validatePendingRunLifecycle(deps.pendingRunRepo, runId, nowIso);
  if (!lifecycle.ok) {
    if (lifecycle.reason === 'missing_repo') {
      return { ok: false, runId, status: 'not_found', message: '待确认操作存储暂不可用，请重启应用后再试。' };
    }
    if (lifecycle.reason === 'storage_error') {
      return {
        ok: false,
        runId,
        status: 'status_mismatch',
        message: toUserFriendlyErrorMessage(lifecycle.error, '读取待确认操作记录失败，请稍后再试。'),
      };
    }
    if (lifecycle.reason === 'not_found') {
      return { ok: false, runId, status: 'not_found', message: '未找到对应的待确认操作。' };
    }
    if (lifecycle.reason === 'expired') {
      return { ok: false, runId, status: 'expired', message: '这项待确认操作已过期，请重新向助手发起。' };
    }
    return {
      ok: false,
      runId,
      status: 'status_mismatch',
      message: `这项待确认操作${PENDING_RUN_STATUS_LABELS[lifecycle.existing?.status ?? 'rejected'] ?? '已处理'}，无需再次取消。`,
    };
  }

  let transition: ReturnType<AgentPendingRunRepository['transitionRunStatus']>;
  try {
    transition = deps.pendingRunRepo!.transitionRunStatus(runId, 'awaiting_approval', 'rejected', nowIso);
  } catch (rejectError) {
    return {
      ok: false,
      runId,
      status: 'status_mismatch',
      message: toUserFriendlyErrorMessage(rejectError, '取消待确认操作失败，请稍后再试。'),
    };
  }
  if (!transition.transitioned) {
    if (transition.reason === 'not_found') {
      return { ok: false, runId, status: 'not_found', message: '未找到对应的待审批操作。' };
    }
    if (transition.run?.status === 'expired') {
      return { ok: false, runId, status: 'expired', message: '该待审批操作已过期。' };
    }
    return { ok: false, runId, status: 'status_mismatch', message: '该待审批操作状态已变更，无法拒绝。' };
  }

  const reason = normalizeOptionalString(input.reason);
  return {
    ok: true,
    runId,
    status: 'rejected',
    message: reason ? `已拒绝待审批操作：${reason}` : '已拒绝待审批操作。',
  };
};

/**
 * 刷新处于待审批挂起状态的 AI Agent 运行的乐观锁版本号：
 * 重新采集所有待审批草稿的最新 `expectedVersions`，保持状态为 `awaiting_approval`。
 */
export const refreshPendingAgentRun = async (
  input: AgentRefreshPendingInput,
  deps: Pick<AgentLoopDeps, 'pendingRunRepo' | 'refreshExpectedVersions' | 'refreshCustomOccToken' | 'now'>,
): Promise<AgentRefreshPendingResult> => {
  const runId = normalizeOptionalString(input.runId);
  const nowIso = normalizeOptionalString(input.nowIso) || (deps.now?.() ?? new Date().toISOString());

  const lifecycle = validatePendingRunLifecycle(deps.pendingRunRepo, runId, nowIso);
  if (!lifecycle.ok) {
    if (lifecycle.reason === 'missing_repo') {
      return { ok: false, runId, status: 'not_found', message: '待确认操作存储暂不可用，请重启应用后再试。' };
    }
    if (lifecycle.reason === 'storage_error') {
      return {
        ok: false,
        runId,
        status: 'error',
        message: toUserFriendlyErrorMessage(lifecycle.error, '读取待确认操作记录失败，请稍后重试。'),
      };
    }
    if (lifecycle.reason === 'not_found') {
      return { ok: false, runId, status: 'not_found', message: '未找到对应的待确认操作。' };
    }
    if (lifecycle.reason === 'expired') {
      return { ok: false, runId, status: 'expired', message: '这项待确认操作已过期，请重新向助手发起。' };
    }
    return {
      ok: false,
      runId,
      status: 'status_mismatch',
      message: `这项待确认操作${PENDING_RUN_STATUS_LABELS[lifecycle.existing?.status ?? 'resumed'] ?? '已处理'}，无法刷新。`,
    };
  }

  const { existing, checkpoint } = lifecycle;
  if (!checkpoint || existing.expectedVersionsCorrupted) {
    tryExpireCorruptedPendingRun(deps.pendingRunRepo, runId, nowIso);
    return {
      ok: false,
      runId,
      status: 'expired',
      message: '这条待确认操作已损坏失效，已为你关闭，请重新向助手发起请求。',
    };
  }

  try {
    const refreshedPendingActions: AgentPendingActionDraft[] = [];
    for (const draft of checkpoint.pendingActions) {
      let nextVersions = Array.isArray(draft.expectedVersions) ? [...draft.expectedVersions] : [];
      let nextArgs = draft.args;
      if (deps.refreshExpectedVersions && nextVersions.length > 0) {
        nextVersions = await deps.refreshExpectedVersions(nextVersions, {
          runId,
          sessionId: existing.sessionId,
        });
        const unrefreshableVersion = nextVersions.find((item) => item.unrefreshableReason);
        if (unrefreshableVersion?.unrefreshableReason) {
          return {
            ok: false,
            runId,
            status: 'unrefreshable',
            message: formatVersionConflictMessage([{
              collection: unrefreshableVersion.collection,
              entityId: unrefreshableVersion.entityId,
              reason: unrefreshableVersion.unrefreshableReason,
            }]),
          };
        }
        if (typeof draft.args?.expectedContentHash === 'string' && nextVersions.length === 1) {
          const freshHash = nextVersions[0]?.expectedContentHash;
          if (typeof freshHash === 'string') {
            nextArgs = { ...draft.args, expectedContentHash: freshHash };
          } else {
            const restArgs = { ...draft.args };
            delete restArgs.expectedContentHash;
            nextArgs = restArgs;
          }
        }
      }
      let nextCustomOccToken = draft.customOccToken;
      if (deps.refreshCustomOccToken && draft.customOccToken !== undefined) {
        const recomputedToken = await deps.refreshCustomOccToken({
          ...draft,
          args: nextArgs,
          expectedVersions: nextVersions,
        });
        if (recomputedToken === 'invalid') {
          return {
            ok: false,
            runId,
            status: 'unrefreshable',
            message: '目标笔记路径无效、存在安全风险或文件已损坏，无法刷新，请重新发起请求。',
          };
        }
        if (recomputedToken === 'trash-missing') {
          return {
            ok: false,
            runId,
            status: 'unrefreshable',
            message: '回收目录中的对应笔记已不存在，无法刷新恢复操作，请重新核对。',
          };
        }
        if (typeof recomputedToken === 'string') {
          nextCustomOccToken = recomputedToken;
        }
      }
      refreshedPendingActions.push({
        ...draft,
        args: nextArgs,
        expectedVersions: nextVersions,
        ...(nextCustomOccToken !== undefined ? { customOccToken: nextCustomOccToken } : {}),
      });
    }

    let nextMergedVersions = mergeExpectedVersions(refreshedPendingActions);
    if (
      nextMergedVersions.length === 0
      && deps.refreshExpectedVersions
      && Array.isArray(existing.expectedVersions)
      && existing.expectedVersions.length > 0
    ) {
      nextMergedVersions = await deps.refreshExpectedVersions(
        existing.expectedVersions as AgentExpectedVersion[],
        { runId, sessionId: existing.sessionId },
      );
      const unrefreshableVersion = nextMergedVersions.find((item) => item.unrefreshableReason);
      if (unrefreshableVersion?.unrefreshableReason) {
        return {
          ok: false,
          runId,
          status: 'unrefreshable',
          message: formatVersionConflictMessage([{
            collection: unrefreshableVersion.collection,
            entityId: unrefreshableVersion.entityId,
            reason: unrefreshableVersion.unrefreshableReason,
          }]),
        };
      }
    }

    const latest = deps.pendingRunRepo!.getPendingRun(runId);
    if (!latest) {
      return { ok: false, runId, status: 'not_found', message: '未找到对应的待确认操作。' };
    }
    const recheckNowIso = normalizeOptionalString(input.nowIso) || (deps.now?.() ?? new Date().toISOString());
    if (latest.status === 'expired' || (latest.status === 'awaiting_approval' && isExpiresAtExpired(latest.expiresAt, recheckNowIso))) {
      if (latest.status === 'awaiting_approval') {
        try {
          deps.pendingRunRepo!.transitionRunStatus(runId, 'awaiting_approval', 'expired', recheckNowIso);
        } catch (transitionError) {
          console.warn('[checkpointLifecycle] failed to expire run after async refresh:', runId, transitionError);
        }
      }
      return { ok: false, runId, status: 'expired', message: '这项待确认操作已过期，请重新向助手发起。' };
    }
    if (latest.status !== 'awaiting_approval') {
      return {
        ok: false,
        runId,
        status: 'status_mismatch',
        message: `这项待确认操作${PENDING_RUN_STATUS_LABELS[latest.status] ?? '已处理'}，无法刷新。`,
      };
    }

    const updateInput = {
      runId: latest.runId,
      sessionId: latest.sessionId,
      assistantMessageId: latest.assistantMessageId,
      stateJson: JSON.stringify({ ...checkpoint, pendingActions: refreshedPendingActions }),
      expectedVersions: nextMergedVersions,
      idempotencyKey: latest.idempotencyKey,
      status: 'awaiting_approval' as const,
      expiresAt: latest.expiresAt,
      createdAt: latest.createdAt,
      updatedAt: recheckNowIso,
    };

    let saved: AgentPendingRun;
    if (typeof deps.pendingRunRepo!.compareAndUpdatePendingRun === 'function') {
      const cas = deps.pendingRunRepo!.compareAndUpdatePendingRun(updateInput, existing.updatedAt);
      if (!cas.transitioned || !cas.run) {
        return {
          ok: false,
          runId,
          status: cas.reason === 'not_found'
            ? 'not_found'
            : cas.run?.status === 'expired'
              ? 'expired'
              : 'status_mismatch',
          message: '这项待确认操作在刷新期间已发生变化，请以最新展示的操作卡片为准。',
        };
      }
      saved = cas.run;
    } else {
      if (latest.updatedAt !== existing.updatedAt) {
        return {
          ok: false,
          runId,
          status: 'status_mismatch',
          message: '这项待确认操作在刷新期间已发生变化，请以最新展示的操作卡片为准。',
        };
      }
      saved = deps.pendingRunRepo!.savePendingRun(updateInput);
    }

    clearAIStreamSettledRun(runId);
    clearAIRunCancellationTombstone(runId);

    const pendingRun: AgentPendingRunSummary = {
      runId: saved.runId,
      sessionId: saved.sessionId,
      assistantMessageId: saved.assistantMessageId,
      status: saved.status,
      pendingActions: refreshedPendingActions,
      expiresAt: saved.expiresAt,
      createdAt: saved.createdAt,
      updatedAt: saved.updatedAt,
    };

    return {
      ok: true,
      runId: saved.runId,
      status: 'refreshed',
      message: '已刷新最新数据版本，请核对后重新确认。',
      pendingRun,
    };
  } catch (refreshError) {
    return {
      ok: false,
      runId,
      status: 'error',
      message: toUserFriendlyErrorMessage(refreshError, '刷新最新数据版本时遇到异常，请稍后再试。'),
    };
  }
};
