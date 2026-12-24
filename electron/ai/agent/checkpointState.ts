import type {
  AgentPendingActionDraft,
  AgentReasoningStep,
  AgentUsageSummary,
} from '../../../src/types/aiAgent';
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
]);

const DATE_KEYED_ENTITY_COLLECTIONS = new Set<string>([
  'journals',
  'waterRecords',
  'sleepRecords',
  'weeklyReviews',
]);

const DATE_KEYED_TOOL_PREFIXES = ['journal.', 'sleep.', 'water.', 'weeklyReview.', 'reflectionLetter.'];

const DATE_KEYED_ARG_KEYS = new Set<string>([
  'date',
  'weekStart',
  'weekStartDate',
  'startDate',
  'weekEnd',
  'weekEndDate',
  'endDate',
]);

const NESTED_BATCH_ARRAY_KEYS = new Set<string>([
  'items',
  'records',
  'tasks',
  'updates',
  'reschedules',
]);

const extractNestedItemIdentityKeys = (value: unknown): string[] => {
  if (!Array.isArray(value)) return [];
  return value.map((item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return String(item ?? '');
    const rec = item as Record<string, unknown>;
    return String(
      rec.taskId
      ?? rec.recordId
      ?? rec.id
      ?? rec.date
      ?? rec.weekStart
      ?? rec.startDate
      ?? rec.relativePath
      ?? '',
    );
  });
};

export const hasForbiddenIdentityArgModification = (
  draft: AgentPendingActionDraft,
  modifiedArgs: Record<string, unknown> | undefined,
): boolean => {
  if (!modifiedArgs || typeof modifiedArgs !== 'object' || Array.isArray(modifiedArgs)) {
    return false;
  }
  const orig = draft.args ?? {};
  const locksDateKey =
    DATE_KEYED_TOOL_PREFIXES.some((prefix) => draft.toolName.startsWith(prefix))
    || (Array.isArray(draft.expectedVersions)
      && draft.expectedVersions.some((v) => DATE_KEYED_ENTITY_COLLECTIONS.has(v.collection)));

  for (const [key, nextVal] of Object.entries(modifiedArgs)) {
    const isDateIdentity = DATE_KEYED_ARG_KEYS.has(key) && locksDateKey;
    if (PROTECTED_IDENTITY_ARG_KEYS.has(key) || isDateIdentity) {
      if (JSON.stringify(canonicalizeJsonValue(orig[key])) !== JSON.stringify(canonicalizeJsonValue(nextVal))) {
        return true;
      }
      continue;
    }
    if (NESTED_BATCH_ARRAY_KEYS.has(key) && Array.isArray(orig[key])) {
      if (JSON.stringify(extractNestedItemIdentityKeys(orig[key])) !== JSON.stringify(extractNestedItemIdentityKeys(nextVal))) {
        return true;
      }
    }
  }
  return false;
};

export const parseCheckpointState = (rawStateJson: string): AgentPendingCheckpointState | null => {
  try {
    const parsed = JSON.parse(rawStateJson) as unknown;
    if (!isPlainObject(parsed)) return null;
    if (
      !isPlainObject(parsed.inputContext)
      || !Array.isArray(parsed.messagesBeforePausedTools)
      || !isPlainObject(parsed.pausedAssistantMessage)
      || !Array.isArray(parsed.alreadyExecutedToolMessages)
      || !Array.isArray(parsed.pendingActions)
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
}): AgentPendingCheckpointState => {
  const { state, deps, step, assistantMessage, alreadyExecutedToolMessages, pendingActions } = params;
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
    usageSummary: finalizeUsageSummary(state.usageSummary, state.startedAtMs),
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
  const pendingRecord = {
    runId: state.runId,
    sessionId: state.sessionId,
    assistantMessageId: state.assistantMessageId,
    stateJson: JSON.stringify(checkpointState),
    expectedVersions: mergeExpectedVersions(pendingActions),
    idempotencyKey: pendingActions[0]?.idempotencyKey ?? null,
    status: 'awaiting_approval' as const,
    expiresAt: computeExpiresAtIso(checkpointCreatedAt, PENDING_RUN_TTL_MS),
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
