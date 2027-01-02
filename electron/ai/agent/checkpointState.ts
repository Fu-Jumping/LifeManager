import type {
  AgentPendingActionDraft,
  AgentReasoningStep,
  AgentUsageSummary,
} from '../../../src/types/aiAgent';
import {
  EXTRA_PROTECTED_IDENTITY_ARG_KEYS,
  isDateKeyedArgLocked,
} from '../../../src/shared/ai/dateKeyedLock';
import type { AgentMessage } from '../agentToolTypes';
import { canonicalizeJsonValue } from '../toolSchemaFreeze';
import {
  computeExpiresAtIso,
  finalizeUsageSummary,
  isPlainObject,
  PENDING_RUN_TTL_MS,
  type AgentLoopDeps,
  type LoopExecutionState,
} from './runPreflight';
import { mergeExpectedVersions } from './toolExecutor';

export interface AgentPendingCheckpointState {
  pendingExpiresAt?: string;
  inputContext: {
    sessionId: string;
    assistantMessageId: string;
    input: string;
    allowedTools?: string[];
    maxSteps?: number;
    hasExplicitMaxSteps?: boolean;
    complexMode?: boolean;
    isProactiveSuggestion?: boolean;
    incognito?: boolean;
    webSearchEnabled?: boolean;
    activeViewContext?: LoopExecutionState['activeViewContext'];
    nowIso: string;
    route: LoopExecutionState['route'];
    emotionLevel: LoopExecutionState['emotionLevel'];
    circadianWindow: LoopExecutionState['circadianWindow'];
  };
  messagesBeforePausedTools: AgentMessage[];
  pausedAssistantMessage: Extract<AgentMessage, { role: 'assistant' }>;
  alreadyExecutedToolMessages: Array<Extract<AgentMessage, { role: 'tool' }>>;
  pendingActions: AgentPendingActionDraft[];
  step: number;
  toolTrace: LoopExecutionState['toolTrace'];
  reasoningSteps?: AgentReasoningStep[];
  usageSummary: AgentUsageSummary;
  recentCallSignatures?: string[];
  consecutiveFailureCount?: number;
  repairAttemptsByTool?: Record<string, number>;
  xmlFallbackSteps?: number;
  salvagedTextToolCallSteps?: number;
  lengthTruncatedRetries?: number;
  lastFinishReason?: string;
  activeSkillState?: unknown;
  loadedExtraToolDomains?: string[];
}

const PROTECTED_IDENTITY_ARG_KEYS = new Set<string>([
  'taskId',
  'recordId',
  'habitId',
  'courseId',
  'exceptionId',
  'semesterId',
  'countdownId',
  'letterId',
  'memoryId',
  'relativePath',
  'sourcePath',
  'targetPath',
  'intakeId',
  'trashId',
  'fieldKey',
  'id',
  'taskIds',
  'ids',
  ...EXTRA_PROTECTED_IDENTITY_ARG_KEYS,
]);

const NESTED_BATCH_ARRAY_KEYS = new Set<string>([
  'items',
  'records',
  'tasks',
  'updates',
  'reschedules',
]);

const SUMMARY_EXPORT_IMAGE_LOCKED_KEYS = new Set<string>([
  'template',
  'date',
  'weekStart',
  'startDate',
  'endDate',
  'month',
  'fileNamePrefix',
]);

const hasExtraNestedKeys = (
  origNode: Record<string, unknown>,
  nextNode: Record<string, unknown>,
): boolean => {
  for (const [key, nextVal] of Object.entries(nextNode)) {
    if (!Object.prototype.hasOwnProperty.call(origNode, key)) {
      return true;
    }
    const origVal = origNode[key];
    if (isPlainObject(nextVal)) {
      if (!isPlainObject(origVal) || hasExtraNestedKeys(origVal, nextVal)) {
        return true;
      }
    }
  }
  return false;
};

const NESTED_IDENTITY_KEYS = [
  'taskId',
  'recordId',
  'favoriteId',
  'habitId',
  'courseId',
  'exceptionId',
  'semesterId',
  'countdownId',
  'letterId',
  'memoryId',
  'intakeId',
  'trashId',
  'fieldKey',
  'relativePath',
  'sourcePath',
  'targetPath',
  'id',
  'courseName',
  'originalDate',
  'occurrenceDate',
  'date',
  'weekStart',
  'startDate',
] as const;

const MAX_JSON_SERIALIZABLE_DEPTH = 32;

export const isPlainJsonSerializable = (
  value: unknown,
  seen = new WeakSet<object>(),
  depth = 0,
): boolean => {
  if (depth > MAX_JSON_SERIALIZABLE_DEPTH) {
    return false;
  }
  if (
    value === null
    || value === undefined
    || typeof value === 'string'
    || typeof value === 'boolean'
  ) {
    return true;
  }
  if (typeof value === 'number') {
    return Number.isFinite(value);
  }
  if (typeof value !== 'object') {
    // Reject bigint, function, symbol
    return false;
  }
  if (seen.has(value)) {
    return false;
  }
  seen.add(value);
  try {
    if (Array.isArray(value)) {
      for (const item of value) {
        if (!isPlainJsonSerializable(item, seen, depth + 1)) {
          return false;
        }
      }
      return true;
    }
    const proto = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) {
      return false;
    }
    for (const entryValue of Object.values(value as Record<string, unknown>)) {
      if (!isPlainJsonSerializable(entryValue, seen, depth + 1)) {
        return false;
      }
    }
    return true;
  } finally {
    seen.delete(value);
  }
};

const extractNestedItemIdentityKeys = (value: unknown): string[] => {
  if (!Array.isArray(value)) return [];
  return value.map((item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return String(item ?? '');
    const rec = item as Record<string, unknown>;
    const parts: string[] = [];
    for (const key of NESTED_IDENTITY_KEYS) {
      if (rec[key] !== undefined && rec[key] !== null) {
        parts.push(`${key}=${String(rec[key])}`);
      }
    }
    return parts.join('|');
  });
};

export const hasForbiddenIdentityArgModification = (
  draft: AgentPendingActionDraft,
  modifiedArgs: Record<string, unknown> | undefined,
): boolean => {
  if (modifiedArgs === undefined) {
    return false;
  }
  if (!isPlainObject(modifiedArgs) || !isPlainJsonSerializable(modifiedArgs)) {
    return true;
  }
  const orig = draft.args ?? {};

  try {
    if (draft.toolName === 'summary.export_image') {
      for (const key of SUMMARY_EXPORT_IMAGE_LOCKED_KEYS) {
        if (!Object.prototype.hasOwnProperty.call(modifiedArgs, key)) {
          continue;
        }
        if (
          !Object.prototype.hasOwnProperty.call(orig, key)
          || JSON.stringify(canonicalizeJsonValue(orig[key])) !== JSON.stringify(canonicalizeJsonValue(modifiedArgs[key]))
        ) {
          return true;
        }
      }
    }
    if (
      draft.toolName === 'settings.update_public'
      && Object.prototype.hasOwnProperty.call(modifiedArgs, 'patch')
    ) {
      const origPatch = orig.patch;
      const nextPatch = modifiedArgs.patch;
      if (!isPlainObject(origPatch) || !isPlainObject(nextPatch) || hasExtraNestedKeys(origPatch, nextPatch)) {
        return true;
      }
    }
    for (const [key, nextVal] of Object.entries(modifiedArgs)) {
      const isDateIdentity =
        isDateKeyedArgLocked(draft.toolName, key, draft.expectedVersions)
        || (
          (draft.toolName === 'habitRecord.soft_delete' || draft.toolName === 'habit.checkIn')
          && key === 'date'
        );
      if (PROTECTED_IDENTITY_ARG_KEYS.has(key) || isDateIdentity) {
        if (JSON.stringify(canonicalizeJsonValue(orig[key])) !== JSON.stringify(canonicalizeJsonValue(nextVal))) {
          return true;
        }
        continue;
      }
      if (NESTED_BATCH_ARRAY_KEYS.has(key) && Array.isArray(orig[key])) {
        if (!Array.isArray(nextVal)) {
          return true;
        }
        if (JSON.stringify(extractNestedItemIdentityKeys(orig[key])) !== JSON.stringify(extractNestedItemIdentityKeys(nextVal))) {
          return true;
        }
      }
    }
  } catch {
    return true;
  }
  return false;
};

const VALID_MESSAGE_ROLES = new Set(['system', 'user', 'assistant', 'tool']);
const VALID_RISK_TIERS = new Set(['read', 'tier_a', 'tier_b', 'tier_c']);
const VALID_TRACE_STATUSES = new Set(['succeeded', 'awaiting_approval', 'blocked', 'failed']);

const isValidAgentMessage = (value: unknown): boolean => {
  if (!isPlainObject(value) || typeof value.role !== 'string' || !VALID_MESSAGE_ROLES.has(value.role)) {
    return false;
  }
  if (typeof value.content !== 'string') {
    return false;
  }
  if (value.role === 'tool') {
    return typeof value.toolCallId === 'string' && typeof value.toolName === 'string';
  }
  if (value.role === 'assistant' && value.toolCalls !== undefined) {
    if (!Array.isArray(value.toolCalls)) return false;
    return value.toolCalls.every(
      (call) =>
        isPlainObject(call)
        && typeof call.id === 'string'
        && typeof call.name === 'string'
        && typeof call.argumentsRaw === 'string',
    );
  }
  return true;
};

const isValidPendingActionDraft = (value: unknown): boolean => {
  if (!isPlainObject(value)) return false;
  if (
    typeof value.toolCallId !== 'string'
    || value.toolCallId.trim().length === 0
    || typeof value.toolName !== 'string'
    || value.toolName.trim().length === 0
    || value.riskTier !== 'tier_b'
    || (value.label !== undefined && value.label !== null && typeof value.label !== 'string')
    || typeof value.summary !== 'string'
    || !isPlainObject(value.args)
    || !Array.isArray(value.expectedVersions)
    || (value.idempotencyKey !== undefined && value.idempotencyKey !== null && typeof value.idempotencyKey !== 'string')
  ) {
    return false;
  }
  return value.expectedVersions.every(
    (entry) => isPlainObject(entry) && typeof entry.collection === 'string' && typeof entry.entityId === 'string',
  );
};

const isValidToolTraceItem = (value: unknown): boolean => {
  if (!isPlainObject(value)) return false;
  return (
    typeof value.toolCallId === 'string'
    && typeof value.toolName === 'string'
    && typeof value.step === 'number'
    && Number.isFinite(value.step)
    && typeof value.riskTier === 'string'
    && VALID_RISK_TIERS.has(value.riskTier)
    && typeof value.status === 'string'
    && VALID_TRACE_STATUSES.has(value.status)
    && typeof value.argumentSummary === 'string'
    && typeof value.durationMs === 'number'
    && Number.isFinite(value.durationMs)
  );
};

const isValidUsageSummary = (value: unknown): boolean => {
  if (!isPlainObject(value)) return false;
  return (
    typeof value.promptTokens === 'number' && Number.isFinite(value.promptTokens)
    && typeof value.completionTokens === 'number' && Number.isFinite(value.completionTokens)
    && typeof value.cachedInputTokens === 'number' && Number.isFinite(value.cachedInputTokens)
    && typeof value.steps === 'number' && Number.isFinite(value.steps)
    && typeof value.durationMs === 'number' && Number.isFinite(value.durationMs)
  );
};

const isValidReasoningStep = (value: unknown): boolean => (
  isPlainObject(value)
  && typeof value.step === 'number'
  && Number.isFinite(value.step)
  && typeof value.text === 'string'
);

export const parseCheckpointState = (rawStateJson: string): AgentPendingCheckpointState | null => {
  try {
    const parsed = JSON.parse(rawStateJson) as unknown;
    if (!isPlainObject(parsed)) return null;
    if (
      !isPlainObject(parsed.inputContext)
      || typeof parsed.inputContext.sessionId !== 'string'
      || typeof parsed.inputContext.assistantMessageId !== 'string'
      || typeof parsed.inputContext.input !== 'string'
      || !Array.isArray(parsed.messagesBeforePausedTools)
      || !parsed.messagesBeforePausedTools.every(isValidAgentMessage)
      || !isPlainObject(parsed.pausedAssistantMessage)
      || parsed.pausedAssistantMessage.role !== 'assistant'
      || !isValidAgentMessage(parsed.pausedAssistantMessage)
      || !Array.isArray(parsed.alreadyExecutedToolMessages)
      || !parsed.alreadyExecutedToolMessages.every(
        (msg) => isValidAgentMessage(msg) && isPlainObject(msg) && msg.role === 'tool',
      )
      || !Array.isArray(parsed.pendingActions)
      || !parsed.pendingActions.every(isValidPendingActionDraft)
      || typeof parsed.step !== 'number'
      || !Number.isInteger(parsed.step)
      || parsed.step < 0
      || !Array.isArray(parsed.toolTrace)
      || !parsed.toolTrace.every(isValidToolTraceItem)
      || !isValidUsageSummary(parsed.usageSummary)
    ) {
      return null;
    }
    if (
      parsed.recentCallSignatures !== undefined
      && (!Array.isArray(parsed.recentCallSignatures)
        || !parsed.recentCallSignatures.every((sig) => typeof sig === 'string'))
    ) {
      return null;
    }
    if (
      parsed.reasoningSteps !== undefined
      && (!Array.isArray(parsed.reasoningSteps) || !parsed.reasoningSteps.every(isValidReasoningStep))
    ) {
      return null;
    }
    if (
      parsed.consecutiveFailureCount !== undefined
      && (typeof parsed.consecutiveFailureCount !== 'number' || !Number.isFinite(parsed.consecutiveFailureCount))
    ) {
      return null;
    }
    if (parsed.repairAttemptsByTool !== undefined) {
      if (!isPlainObject(parsed.repairAttemptsByTool)) return null;
      for (const count of Object.values(parsed.repairAttemptsByTool)) {
        if (typeof count !== 'number' || !Number.isFinite(count)) return null;
      }
    }
    if (
      parsed.loadedExtraToolDomains !== undefined
      && (!Array.isArray(parsed.loadedExtraToolDomains)
        || !parsed.loadedExtraToolDomains.every((domain) => typeof domain === 'string'))
    ) {
      return null;
    }
    return parsed as unknown as AgentPendingCheckpointState;
  } catch {
    return null;
  }
};

export const persistAwaitingApprovalCheckpoint = (params: {
  state: LoopExecutionState;
  deps: AgentLoopDeps;
  step: number;
  assistantMessage: Extract<AgentMessage, { role: 'assistant' }>;
  alreadyExecutedToolMessages: Array<Extract<AgentMessage, { role: 'tool' }>>;
  pendingActions: AgentPendingActionDraft[];
  allowFromResumed?: boolean;
}): AgentPendingCheckpointState => {
  const { state, deps, step, assistantMessage, alreadyExecutedToolMessages, pendingActions, allowFromResumed } = params;
  const repairEntries: Record<string, number> = {};
  for (const [toolName, count] of state.repairAttemptsByTool.entries()) {
    repairEntries[toolName] = count;
  }

  const checkpointState: AgentPendingCheckpointState = {
    inputContext: {
      sessionId: state.sessionId,
      assistantMessageId: state.assistantMessageId,
      input: state.userInput,
      ...(state.allowedTools ? { allowedTools: state.allowedTools } : {}),
      maxSteps: state.maxSteps,
      ...(state.hasExplicitMaxSteps ? { hasExplicitMaxSteps: true } : {}),
      ...(state.isProactiveSuggestion !== undefined ? { isProactiveSuggestion: state.isProactiveSuggestion } : {}),
      ...(state.incognito ? { incognito: true } : {}),
      ...(state.webSearchEnabled !== undefined ? { webSearchEnabled: state.webSearchEnabled } : {}),
      ...(state.activeViewContext ? { activeViewContext: state.activeViewContext } : {}),
      nowIso: state.nowIso,
      route: state.route,
      emotionLevel: state.emotionLevel,
      circadianWindow: state.circadianWindow,
    },
    messagesBeforePausedTools: state.messages,
    pausedAssistantMessage: assistantMessage,
    alreadyExecutedToolMessages,
    pendingActions,
    step,
    toolTrace: state.toolTrace,
    ...(state.reasoningSteps.length > 0 ? { reasoningSteps: [...state.reasoningSteps] } : {}),
    usageSummary: finalizeUsageSummary(state.usageSummary, state.startedAtMs, state.baseDurationMs),
    ...(state.recentCallSignatures.length > 0 ? { recentCallSignatures: [...state.recentCallSignatures] } : {}),
    consecutiveFailureCount: state.consecutiveFailureCount,
    ...(Object.keys(repairEntries).length > 0 ? { repairAttemptsByTool: repairEntries } : {}),
    xmlFallbackSteps: state.xmlFallbackSteps,
    salvagedTextToolCallSteps: state.salvagedTextToolCallSteps,
    lengthTruncatedRetries: state.lengthTruncationRepairCount,
    ...(state.lastFinishReason ? { lastFinishReason: state.lastFinishReason } : {}),
    ...(deps.getSerializableSkillState ? { activeSkillState: deps.getSerializableSkillState(state.runId) } : {}),
    ...(deps.getSerializableExtraToolDomains ? { loadedExtraToolDomains: deps.getSerializableExtraToolDomains(state.runId) } : {}),
  };

  const checkpointCreatedAt = deps.now?.() ?? state.nowIso;
  const expiresAt = computeExpiresAtIso(checkpointCreatedAt, PENDING_RUN_TTL_MS);
  checkpointState.pendingExpiresAt = expiresAt;
  const pendingRecord = {
    runId: state.runId,
    sessionId: state.sessionId,
    assistantMessageId: state.assistantMessageId,
    stateJson: JSON.stringify(checkpointState),
    expectedVersions: mergeExpectedVersions(pendingActions),
    idempotencyKey: pendingActions[0]?.idempotencyKey ?? null,
    status: 'awaiting_approval' as const,
    ...(allowFromResumed ? { allowFromResumed: true } : {}),
    expiresAt,
    createdAt: checkpointCreatedAt,
    updatedAt: checkpointCreatedAt,
  };

  if (deps.pendingRunRepo && !state.incognito) {
    deps.pendingRunRepo.savePendingRun(pendingRecord);
  } else if (state.incognito && deps.saveEphemeralPendingRun) {
    deps.saveEphemeralPendingRun(pendingRecord);
  }
  return checkpointState;
};
