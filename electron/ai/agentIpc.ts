import * as electron from 'electron';
import * as dbModule from '../db';
import { toUserFriendlyErrorMessage } from '../../src/shared/ai/userFacingCopy';
import type {
  AgentPendingRunSummary,
  AgentRefreshPendingInput,
  AgentRefreshPendingResult,
  AgentRejectInput,
  AgentRejectResult,
  AgentResumeInput,
  AgentRunInput,
  AgentRunResult,
  AgentUndoInput,
  AgentUndoResult,
} from '../../src/types/aiAgent';
import { assertMainWindowSender } from '../ipcSenderGuard';
import {
  createAIAgentService,
  type AIAgentService,
  type CreateAIAgentServiceDeps,
  type ListPendingRunsOptions,
} from './agentRuntimeService';

export {
  createAIAgentService,
  type AIAgentService,
  type CreateAIAgentServiceDeps,
  type ListPendingRunsOptions,
} from './agentRuntimeService';

const { ipcMain } = electron;

export const AI_AGENT_IPC_CHANNELS = {
  run: 'ai:agent-run',
  resume: 'ai:agent-resume',
  reject: 'ai:agent-reject',
  refreshPending: 'ai:agent-refresh-pending',
  listPending: 'ai:agent-pending-list',
  undo: 'ai:agent-undo',
} as const;

export type ExternalWriteLeaseGuard = (channel: string) => void;
export type ActiveExternalBatchChecker = (batchId: string | undefined) => boolean;

let activeAgentService: AIAgentService | null = null;
let externalWriteLeaseGuard: ExternalWriteLeaseGuard | null = null;
let activeExternalBatchChecker: ActiveExternalBatchChecker | null = null;

export const setExternalWriteLeaseGuard = (guard: ExternalWriteLeaseGuard | null): void => {
  externalWriteLeaseGuard = guard;
};

export const setActiveExternalBatchChecker = (
  checker: ActiveExternalBatchChecker | null,
): void => {
  activeExternalBatchChecker = checker;
};

const assertNoExternalWriteLease = (channel: string): void => {
  externalWriteLeaseGuard?.(channel);
};

const isActiveExternalBatchFallback = (batchId: string | undefined): boolean =>
  activeExternalBatchChecker?.(batchId) === true;

const isBackupOperationInFlightSafe = (): boolean => {
  try {
    const fn = dbModule.isBackupOperationInFlight;
    return typeof fn === 'function' ? Boolean(fn()) : false;
  } catch {
    return false;
  }
};

const assertNoBackupInFlightSafe = (): void => {
  try {
    const assertFn = dbModule.assertNoBackupInFlight;
    if (typeof assertFn === 'function') {
      assertFn();
      return;
    }
  } catch (error) {
    if (error instanceof Error && error.message.includes('备份或恢复')) {
      throw error;
    }
  }
  if (isBackupOperationInFlightSafe()) {
    throw new Error('正在执行备份或恢复操作，请等待完成后再试');
  }
};

const VALID_ATTACHED_REF_KINDS = new Set(['task', 'course', 'health', 'project', 'note', 'journal']);
const MAX_ATTACHED_REFS = 20;
const MAX_HISTORY_ENTRIES = 200;
const MAX_MODIFIED_ARGS_ENTRIES = 50;
const MAX_JSON_DEPTH = 12;
const MAX_JSON_NODES = 2000;

const isPlainObject = (value: unknown): value is Record<string, unknown> => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
};

const isNonEmptyTrimmedString = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0;

const isOptionalString = (value: unknown): boolean =>
  value === undefined || value === null || typeof value === 'string';

const isOptionalNonEmptyString = (value: unknown): boolean =>
  value === undefined || value === null || isNonEmptyTrimmedString(value);

const isOptionalBoolean = (value: unknown): boolean =>
  value === undefined || typeof value === 'boolean';

const isOptionalStringArray = (value: unknown): boolean =>
  value === undefined || (Array.isArray(value) && value.every((item) => typeof item === 'string'));

const isPureJsonSerializable = (
  root: unknown,
  maxDepth = MAX_JSON_DEPTH,
  maxNodes = MAX_JSON_NODES,
): boolean => {
  let visitedNodes = 0;
  const ancestors = new Set<object>();

  const check = (value: unknown, depth: number): boolean => {
    visitedNodes += 1;
    if (visitedNodes > maxNodes || depth > maxDepth) {
      return false;
    }
    if (value === null || typeof value === 'boolean' || typeof value === 'string') {
      return true;
    }
    if (typeof value === 'number') {
      return Number.isFinite(value);
    }
    if (typeof value === 'bigint' || typeof value === 'function' || typeof value === 'symbol') {
      return false;
    }
    if (value === undefined) {
      return true;
    }
    if (typeof value !== 'object') {
      return false;
    }
    if (ancestors.has(value)) {
      return false;
    }
    ancestors.add(value);
    try {
      if (Array.isArray(value)) {
        for (let i = 0; i < value.length; i += 1) {
          if (!check(value[i], depth + 1)) {
            return false;
          }
        }
        return true;
      }
      if (!isPlainObject(value)) {
        return false;
      }
      const keys = Object.keys(value);
      for (const key of keys) {
        let propVal: unknown;
        try {
          propVal = value[key];
        } catch {
          return false;
        }
        if (!check(propVal, depth + 1)) {
          return false;
        }
      }
      return true;
    } finally {
      ancestors.delete(value);
    }
  };

  return check(root, 0);
};

const isOptionalAttachedRefs = (value: unknown): boolean => {
  if (value === undefined) return true;
  if (!Array.isArray(value) || value.length > MAX_ATTACHED_REFS) return false;
  return value.every((item) => {
    if (!isPlainObject(item)) return false;
    if (!isNonEmptyTrimmedString(item.id) || item.id.length > 512) return false;
    if (typeof item.kind !== 'string' || !VALID_ATTACHED_REF_KINDS.has(item.kind)) return false;
    if (typeof item.title !== 'string' || item.title.length > 500) return false;
    if (item.subtitle !== undefined && (typeof item.subtitle !== 'string' || item.subtitle.length > 2000)) {
      return false;
    }
    if (item.date !== undefined && (typeof item.date !== 'string' || item.date.length > 100)) {
      return false;
    }
    if (item.excerpt !== undefined && (typeof item.excerpt !== 'string' || item.excerpt.length > 20_000)) {
      return false;
    }
    return true;
  });
};

const isOptionalHistory = (value: unknown): boolean => {
  if (value === undefined) return true;
  if (!Array.isArray(value) || value.length > MAX_HISTORY_ENTRIES) return false;
  return value.every((item) => {
    if (!isPlainObject(item)) return false;
    if (item.role !== 'user' && item.role !== 'assistant') return false;
    if (typeof item.content !== 'string' || item.content.length > 100_000) return false;
    return true;
  });
};

const buildErrorRunResult = (
  code: string,
  message: string,
  overrides?: Partial<Pick<AgentRunResult, 'runId' | 'sessionId' | 'assistantMessageId' | 'route'>>,
): AgentRunResult => ({
  ok: false,
  status: 'error',
  runId: overrides?.runId ?? '',
  sessionId: overrides?.sessionId ?? '',
  assistantMessageId: overrides?.assistantMessageId ?? '',
  route: overrides?.route ?? 'fast_path',
  emotionLevel: 'neutral',
  circadianWindow: 'morning',
  replyText: '',
  toolTrace: [],
  usageSummary: { promptTokens: 0, completionTokens: 0, cachedInputTokens: 0, steps: 0, durationMs: 0 },
  error: { code, message, retryable: false },
});

const buildInvalidRunResult = (message: string): AgentRunResult =>
  buildErrorRunResult('invalid_input', message);

const isOptionalMaxSteps = (value: unknown): boolean =>
  value === undefined || (typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 30);

const isOptionalDayStartHour = (value: unknown): boolean =>
  value === undefined || (typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 12);

const isOptionalActiveViewContext = (value: unknown): boolean => {
  if (value === undefined) return true;
  if (!isPlainObject(value) || typeof value.route !== 'string') return false;
  if (!isOptionalString(value.selectedDate) || !isOptionalString(value.selectedTaskId) || !isOptionalString(value.selectedNotePath)) {
    return false;
  }
  if (value.selectedRange !== undefined) {
    if (
      !isPlainObject(value.selectedRange)
      || typeof value.selectedRange.start !== 'string'
      || typeof value.selectedRange.end !== 'string'
    ) {
      return false;
    }
  }
  if (value.extra !== undefined) {
    if (!isPlainObject(value.extra)) return false;
    const entries = Object.entries(value.extra);
    if (entries.length > 50) return false;
    for (const [, entryVal] of entries) {
      if (typeof entryVal !== 'string' && typeof entryVal !== 'number' && typeof entryVal !== 'boolean') {
        return false;
      }
    }
  }
  return true;
};

const isOptionalValidIsoDate = (value: unknown): boolean =>
  value === undefined || (typeof value === 'string' && Number.isFinite(Date.parse(value)));

const isOptionalExplicitSkillMeta = (value: unknown): boolean => {
  if (value === undefined) return true;
  if (!isPlainObject(value)) return false;
  return isOptionalString(value.modeLabel) && isOptionalBoolean(value.hasUserSupplement);
};

const isOptionalReasoningEffort = (value: unknown): boolean =>
  value === undefined
  || value === 'default'
  || value === 'low'
  || value === 'medium'
  || value === 'high';

const validateAgentRunPayload = (input: unknown): input is AgentRunInput => {
  if (!isPlainObject(input)) return false;
  return (
    isOptionalNonEmptyString(input.runId)
    && isNonEmptyTrimmedString(input.sessionId)
    && isNonEmptyTrimmedString(input.assistantMessageId)
    && isNonEmptyTrimmedString(input.providerPreset)
    && typeof input.input === 'string'
    && input.input.length <= 100_000
    && isOptionalString(input.baseUrl)
    && isOptionalString(input.model)
    && isOptionalBoolean(input.enableStreaming)
    && isOptionalBoolean(input.webSearchEnabled)
    && isOptionalBoolean(input.complexMode)
    && isOptionalBoolean(input.isProactiveSuggestion)
    && isOptionalBoolean(input.incognito)
    && isOptionalBoolean(input.supersedePendingApprovals)
    && isOptionalStringArray(input.allowedTools)
    && isOptionalMaxSteps(input.maxSteps)
    && isOptionalDayStartHour(input.dayStartHour)
    && (input.startOfWeek === undefined || input.startOfWeek === 0 || input.startOfWeek === 1)
    && isOptionalValidIsoDate(input.nowIso)
    && isOptionalActiveViewContext(input.activeViewContext)
    && isOptionalReasoningEffort(input.reasoningEffort)
    && isOptionalString(input.replyLength)
    && isOptionalString(input.explicitSkill)
    && isOptionalExplicitSkillMeta(input.explicitSkillMeta)
    && isOptionalAttachedRefs(input.attachedRefs)
    && isOptionalHistory(input.history)
  );
};

const validateAgentResumePayload = (input: unknown): input is AgentResumeInput => {
  if (!isPlainObject(input)) return false;
  const modifiedArgs = input.modifiedArgsByToolCallId;
  const modifiedArgsValid =
    modifiedArgs === undefined
    || (isPlainObject(modifiedArgs)
      && Object.keys(modifiedArgs).length <= MAX_MODIFIED_ARGS_ENTRIES
      && Object.entries(modifiedArgs).every(
        ([key, entry]) =>
          key.trim().length > 0
          && isPlainObject(entry)
          && isPureJsonSerializable(entry),
      ));
  return (
    isNonEmptyTrimmedString(input.runId)
    && isNonEmptyTrimmedString(input.providerPreset)
    && isOptionalString(input.baseUrl)
    && isOptionalString(input.model)
    && isOptionalBoolean(input.enableStreaming)
    && isOptionalBoolean(input.webSearchEnabled)
    && isOptionalReasoningEffort(input.reasoningEffort)
    && isOptionalValidIsoDate(input.nowIso)
    && isOptionalStringArray(input.approvedToolCallIds)
    && modifiedArgsValid
  );
};

const validateAgentRejectPayload = (input: unknown): input is AgentRejectInput =>
  isPlainObject(input)
  && isNonEmptyTrimmedString(input.runId)
  && isOptionalString(input.reason)
  && isOptionalValidIsoDate(input.nowIso);

const validateAgentRefreshPayload = (input: unknown): input is AgentRefreshPendingInput =>
  isPlainObject(input)
  && isNonEmptyTrimmedString(input.runId)
  && isOptionalValidIsoDate(input.nowIso);

const validateAgentUndoPayload = (input: unknown): input is AgentUndoInput =>
  isPlainObject(input)
  && isNonEmptyTrimmedString(input.undoToken)
  && isOptionalString(input.toolName)
  && isOptionalString(input.summary)
  && isOptionalBoolean(input.force);

const parseListPendingArgs = (
  sessionId: unknown,
  options: unknown,
): { ok: true; sessionId?: string; options?: ListPendingRunsOptions } | { ok: false } => {
  if (!isOptionalString(sessionId)) {
    return { ok: false };
  }
  if (options !== undefined && options !== null) {
    if (!isPlainObject(options)) {
      return { ok: false };
    }
    if (options.incognito !== undefined && typeof options.incognito !== 'boolean') {
      return { ok: false };
    }
  }
  return {
    ok: true,
    ...(typeof sessionId === 'string' ? { sessionId } : {}),
    ...(isPlainObject(options) && typeof options.incognito === 'boolean'
      ? { options: { incognito: options.incognito } }
      : {}),
  };
};

export const getSharedAIAgentService = (): AIAgentService | null => activeAgentService;

export const setupAIAgent = (deps?: CreateAIAgentServiceDeps): AIAgentService => {
  const effectiveDeps: CreateAIAgentServiceDeps = {
    ...deps,
    checkExternalWriteLease: deps?.checkExternalWriteLease ?? assertNoExternalWriteLease,
    isActiveExternalBatch: deps?.isActiveExternalBatch ?? isActiveExternalBatchFallback,
  };
  activeAgentService = createAIAgentService(effectiveDeps);

  ipcMain.removeHandler?.(AI_AGENT_IPC_CHANNELS.run);
  ipcMain.removeHandler?.(AI_AGENT_IPC_CHANNELS.resume);
  ipcMain.removeHandler?.(AI_AGENT_IPC_CHANNELS.reject);
  ipcMain.removeHandler?.(AI_AGENT_IPC_CHANNELS.refreshPending);
  ipcMain.removeHandler?.(AI_AGENT_IPC_CHANNELS.listPending);
  ipcMain.removeHandler?.(AI_AGENT_IPC_CHANNELS.undo);

  ipcMain.handle(AI_AGENT_IPC_CHANNELS.run, (event, input: unknown): Promise<AgentRunResult> => {
    assertMainWindowSender(event, AI_AGENT_IPC_CHANNELS.run);
    assertNoExternalWriteLease(AI_AGENT_IPC_CHANNELS.run);
    assertNoBackupInFlightSafe();
    if (!validateAgentRunPayload(input)) {
      return Promise.resolve(buildInvalidRunResult('对话请求参数格式有误，请重试。'));
    }
    const service = activeAgentService;
    if (!service) {
      return Promise.resolve(buildErrorRunResult('internal_error', 'AI 助手服务尚未准备好，请稍后重试。'));
    }
    return (async () => {
      try {
        return await service.run(input);
      } catch (error) {
        console.error('[AgentIPC] run failed unexpectedly:', error);
        return buildErrorRunResult(
          'internal_error',
          toUserFriendlyErrorMessage(error, '对话处理时遇到异常，请稍后重试。'),
          {
            runId: typeof input.runId === 'string' ? input.runId.trim() : '',
            sessionId: input.sessionId.trim(),
            assistantMessageId: input.assistantMessageId.trim(),
          },
        );
      }
    })();
  });

  ipcMain.handle(AI_AGENT_IPC_CHANNELS.resume, (event, input: unknown): Promise<AgentRunResult> => {
    assertMainWindowSender(event, AI_AGENT_IPC_CHANNELS.resume);
    assertNoExternalWriteLease(AI_AGENT_IPC_CHANNELS.resume);
    assertNoBackupInFlightSafe();
    if (!validateAgentResumePayload(input)) {
      return Promise.resolve(buildInvalidRunResult('审批恢复参数格式有误，请重试。'));
    }
    const service = activeAgentService;
    if (!service) {
      return Promise.resolve(
        buildErrorRunResult('internal_error', 'AI 助手服务尚未准备好，请稍后重试。', {
          runId: input.runId.trim(),
          route: 'agent_loop',
        }),
      );
    }
    return (async () => {
      try {
        return await service.resume(input);
      } catch (error) {
        console.error('[AgentIPC] resume failed unexpectedly:', error);
        return buildErrorRunResult(
          'internal_error',
          toUserFriendlyErrorMessage(error, '处理审批请求时遇到异常，请稍后重试。'),
          {
            runId: input.runId.trim(),
            route: 'agent_loop',
          },
        );
      }
    })();
  });

  ipcMain.handle(AI_AGENT_IPC_CHANNELS.reject, (event, input: unknown): Promise<AgentRejectResult> => {
    assertMainWindowSender(event, AI_AGENT_IPC_CHANNELS.reject);
    assertNoExternalWriteLease(AI_AGENT_IPC_CHANNELS.reject);
    assertNoBackupInFlightSafe();
    if (!validateAgentRejectPayload(input)) {
      return Promise.resolve({
        ok: false,
        runId: isPlainObject(input) && typeof input.runId === 'string' ? input.runId : '',
        status: 'not_found',
        message: '拒绝请求参数格式有误，请重试。',
      });
    }
    const service = activeAgentService;
    if (!service) {
      return Promise.resolve({
        ok: false,
        runId: input.runId.trim(),
        status: 'status_mismatch',
        message: 'AI 助手服务尚未准备好，请稍后重试。',
      });
    }
    return (async () => {
      try {
        return await service.reject(input);
      } catch (error) {
        console.error('[AgentIPC] reject failed unexpectedly:', error);
        return {
          ok: false,
          runId: input.runId.trim(),
          status: 'status_mismatch' as const,
          message: toUserFriendlyErrorMessage(error, '取消待确认操作时遇到异常，请稍后重试。'),
        };
      }
    })();
  });

  ipcMain.handle(AI_AGENT_IPC_CHANNELS.refreshPending, (event, input: unknown): Promise<AgentRefreshPendingResult> => {
    assertMainWindowSender(event, AI_AGENT_IPC_CHANNELS.refreshPending);
    assertNoExternalWriteLease(AI_AGENT_IPC_CHANNELS.refreshPending);
    assertNoBackupInFlightSafe();
    if (!validateAgentRefreshPayload(input)) {
      return Promise.resolve({
        ok: false,
        runId: isPlainObject(input) && typeof input.runId === 'string' ? input.runId : '',
        status: 'error',
        message: '刷新待确认操作参数格式有误，请重试。',
      });
    }
    const service = activeAgentService;
    if (!service) {
      return Promise.resolve({
        ok: false,
        runId: input.runId.trim(),
        status: 'error',
        message: 'AI 助手服务尚未准备好，请稍后重试。',
      });
    }
    return (async () => {
      try {
        return await service.refreshPending(input);
      } catch (error) {
        console.error('[AgentIPC] refreshPending failed unexpectedly:', error);
        return {
          ok: false,
          runId: input.runId.trim(),
          status: 'error' as const,
          message: toUserFriendlyErrorMessage(error, '刷新待确认操作时遇到异常，请稍后重试。'),
        };
      }
    })();
  });

  ipcMain.handle(
    AI_AGENT_IPC_CHANNELS.listPending,
    (event, sessionId?: unknown, options?: unknown): AgentPendingRunSummary[] => {
      assertMainWindowSender(event, AI_AGENT_IPC_CHANNELS.listPending);
      const parsed = parseListPendingArgs(sessionId, options);
      if (!parsed.ok || !activeAgentService) {
        return [];
      }
      try {
        return activeAgentService.listPending(parsed.sessionId, parsed.options);
      } catch (error) {
        console.error('[AgentIPC] listPending failed unexpectedly:', error);
        return [];
      }
    },
  );

  ipcMain.handle(AI_AGENT_IPC_CHANNELS.undo, (event, input: unknown): Promise<AgentUndoResult> => {
    assertMainWindowSender(event, AI_AGENT_IPC_CHANNELS.undo);
    assertNoExternalWriteLease(AI_AGENT_IPC_CHANNELS.undo);
    assertNoBackupInFlightSafe();
    if (!validateAgentUndoPayload(input)) {
      return Promise.resolve({
        ok: false,
        message: '撤销请求参数格式有误，请重试。',
      });
    }
    const service = activeAgentService;
    if (!service) {
      return Promise.resolve({
        ok: false,
        message: 'AI 助手服务尚未准备好，请稍后重试。',
      });
    }
    return (async () => {
      try {
        return await service.undo(input);
      } catch (error) {
        console.error('[AgentIPC] undo failed unexpectedly:', error);
        return {
          ok: false,
          message: toUserFriendlyErrorMessage(error, '撤销操作时遇到异常，请稍后重试。'),
        };
      }
    })();
  });

  return activeAgentService;
};
