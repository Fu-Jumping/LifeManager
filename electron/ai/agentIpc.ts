import * as electron from 'electron';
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

let activeAgentService: AIAgentService | null = null;
let externalWriteLeaseGuard: ExternalWriteLeaseGuard | null = null;

export const setExternalWriteLeaseGuard = (guard: ExternalWriteLeaseGuard | null): void => {
  externalWriteLeaseGuard = guard;
};

const assertNoExternalWriteLease = (channel: string): void => {
  externalWriteLeaseGuard?.(channel);
};

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isOptionalString = (value: unknown): boolean =>
  value === undefined || value === null || typeof value === 'string';

const isOptionalBoolean = (value: unknown): boolean =>
  value === undefined || typeof value === 'boolean';

const isOptionalStringArray = (value: unknown): boolean =>
  value === undefined || (Array.isArray(value) && value.every((item) => typeof item === 'string'));

const buildInvalidRunResult = (message: string): AgentRunResult => ({
  ok: false,
  status: 'error',
  runId: '',
  sessionId: '',
  assistantMessageId: '',
  route: 'fast_path',
  emotionLevel: 'neutral',
  circadianWindow: 'morning',
  replyText: '',
  toolTrace: [],
  usageSummary: { promptTokens: 0, completionTokens: 0, cachedInputTokens: 0, steps: 0, durationMs: 0 },
  error: { code: 'invalid_input', message, retryable: false },
});

const isOptionalFiniteNumber = (value: unknown): boolean =>
  value === undefined || (typeof value === 'number' && Number.isFinite(value));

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
    isOptionalString(input.runId)
    && typeof input.sessionId === 'string'
    && typeof input.assistantMessageId === 'string'
    && typeof input.providerPreset === 'string'
    && typeof input.input === 'string'
    && input.input.length <= 100_000
    && isOptionalString(input.baseUrl)
    && isOptionalString(input.model)
    && isOptionalBoolean(input.enableStreaming)
    && isOptionalBoolean(input.webSearchEnabled)
    && isOptionalBoolean(input.complexMode)
    && isOptionalBoolean(input.isProactiveSuggestion)
    && isOptionalBoolean(input.incognito)
    && isOptionalStringArray(input.allowedTools)
    && isOptionalFiniteNumber(input.maxSteps)
    && isOptionalFiniteNumber(input.dayStartHour)
    && (input.startOfWeek === undefined || input.startOfWeek === 0 || input.startOfWeek === 1)
    && isOptionalValidIsoDate(input.nowIso)
    && isOptionalActiveViewContext(input.activeViewContext)
    && isOptionalReasoningEffort(input.reasoningEffort)
    && isOptionalString(input.replyLength)
    && isOptionalString(input.explicitSkill)
    && isOptionalExplicitSkillMeta(input.explicitSkillMeta)
    && (input.attachedRefs === undefined || (Array.isArray(input.attachedRefs) && input.attachedRefs.every(isPlainObject)))
    && (input.history === undefined || (Array.isArray(input.history) && input.history.every(isPlainObject)))
  );
};

const validateAgentResumePayload = (input: unknown): input is AgentResumeInput => {
  if (!isPlainObject(input)) return false;
  const modifiedArgs = input.modifiedArgsByToolCallId;
  const modifiedArgsValid =
    modifiedArgs === undefined
    || (isPlainObject(modifiedArgs)
      && Object.values(modifiedArgs).every((entry) => isPlainObject(entry)));
  return (
    typeof input.runId === 'string'
    && typeof input.providerPreset === 'string'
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
  && typeof input.runId === 'string'
  && isOptionalString(input.reason)
  && isOptionalValidIsoDate(input.nowIso);

const validateAgentRefreshPayload = (input: unknown): input is AgentRefreshPendingInput =>
  isPlainObject(input)
  && typeof input.runId === 'string'
  && isOptionalValidIsoDate(input.nowIso);

const validateAgentUndoPayload = (input: unknown): input is AgentUndoInput =>
  isPlainObject(input)
  && typeof input.undoToken === 'string'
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
  activeAgentService = createAIAgentService(deps);

  ipcMain.removeHandler?.(AI_AGENT_IPC_CHANNELS.run);
  ipcMain.removeHandler?.(AI_AGENT_IPC_CHANNELS.resume);
  ipcMain.removeHandler?.(AI_AGENT_IPC_CHANNELS.reject);
  ipcMain.removeHandler?.(AI_AGENT_IPC_CHANNELS.refreshPending);
  ipcMain.removeHandler?.(AI_AGENT_IPC_CHANNELS.listPending);
  ipcMain.removeHandler?.(AI_AGENT_IPC_CHANNELS.undo);

  ipcMain.handle(AI_AGENT_IPC_CHANNELS.run, (event, input: unknown): Promise<AgentRunResult> => {
    assertMainWindowSender(event, AI_AGENT_IPC_CHANNELS.run);
    assertNoExternalWriteLease(AI_AGENT_IPC_CHANNELS.run);
    if (!validateAgentRunPayload(input)) {
      return Promise.resolve(buildInvalidRunResult('对话请求参数格式有误，请重试。'));
    }
    return activeAgentService!.run(input);
  });

  ipcMain.handle(AI_AGENT_IPC_CHANNELS.resume, (event, input: unknown): Promise<AgentRunResult> => {
    assertMainWindowSender(event, AI_AGENT_IPC_CHANNELS.resume);
    assertNoExternalWriteLease(AI_AGENT_IPC_CHANNELS.resume);
    if (!validateAgentResumePayload(input)) {
      return Promise.resolve(buildInvalidRunResult('审批恢复参数格式有误，请重试。'));
    }
    return activeAgentService!.resume(input);
  });

  ipcMain.handle(AI_AGENT_IPC_CHANNELS.reject, (event, input: unknown): Promise<AgentRejectResult> => {
    assertMainWindowSender(event, AI_AGENT_IPC_CHANNELS.reject);
    assertNoExternalWriteLease(AI_AGENT_IPC_CHANNELS.reject);
    if (!validateAgentRejectPayload(input)) {
      return Promise.resolve({
        ok: false,
        runId: isPlainObject(input) && typeof input.runId === 'string' ? input.runId : '',
        status: 'not_found',
        message: '拒绝请求参数格式有误，请重试。',
      });
    }
    return activeAgentService!.reject(input);
  });

  ipcMain.handle(AI_AGENT_IPC_CHANNELS.refreshPending, (event, input: unknown): Promise<AgentRefreshPendingResult> => {
    assertMainWindowSender(event, AI_AGENT_IPC_CHANNELS.refreshPending);
    assertNoExternalWriteLease(AI_AGENT_IPC_CHANNELS.refreshPending);
    if (!validateAgentRefreshPayload(input)) {
      return Promise.resolve({
        ok: false,
        runId: isPlainObject(input) && typeof input.runId === 'string' ? input.runId : '',
        status: 'error',
        message: '刷新待确认操作参数格式有误，请重试。',
      });
    }
    return activeAgentService!.refreshPending(input);
  });

  ipcMain.handle(
    AI_AGENT_IPC_CHANNELS.listPending,
    (event, sessionId?: unknown, options?: unknown): AgentPendingRunSummary[] => {
      assertMainWindowSender(event, AI_AGENT_IPC_CHANNELS.listPending);
      const parsed = parseListPendingArgs(sessionId, options);
      if (!parsed.ok) {
        return [];
      }
      return activeAgentService!.listPending(parsed.sessionId, parsed.options);
    },
  );

  ipcMain.handle(AI_AGENT_IPC_CHANNELS.undo, (event, input: unknown): Promise<AgentUndoResult> => {
    assertMainWindowSender(event, AI_AGENT_IPC_CHANNELS.undo);
    assertNoExternalWriteLease(AI_AGENT_IPC_CHANNELS.undo);
    if (!validateAgentUndoPayload(input)) {
      return Promise.resolve({
        ok: false,
        message: '撤销请求参数格式有误，请重试。',
      });
    }
    return activeAgentService!.undo(input);
  });

  return activeAgentService;
};
