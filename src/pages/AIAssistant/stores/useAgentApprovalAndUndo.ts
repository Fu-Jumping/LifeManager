import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
} from 'react';
import type {
  AgentPendingApprovalDraftState,
  AgentPendingApprovalEditedValues,
} from '../../../components/AIAssistant/AgentPendingApprovalCard';
import { aiChatRepository } from '../../../repositories/aiChatRepository';
import {
  isAgentRuntimeAvailable,
  listPendingAgentRuns,
  refreshPendingAgentRun,
  rejectAgentRun,
  undoAgentActionViaBridge,
} from '../../../services/aiAgentBridge';
import { isIncognitoChatSessionId } from '../../../shared/ai/chatCollections';
import {
  redactSensitiveText,
  toUserFriendlyErrorMessage,
} from '../../../shared/ai/userFacingCopy';
import { showGlobalToast } from '../../../services/globalToast';
import type { AIActionExecution } from '../../../types/ai';
import type { AgentPendingRunSummary } from '../../../types/aiAgent';
import type { AIAssistantUndoableAgentAction } from '../utils/aiAssistantPageHelpers';
import {
  acquireSessionBusyLock,
  acquireSessionUndoBusyLock,
  isSessionBusyElsewhere,
  isSessionUndoBusy,
} from './aiSessionBusyRegistry';
import { AI_SURFACE_SYNC_EVENT } from './useAIChatSessionStore';

let nextApprovalOwnerSeq = 1;

const EMPTY_PENDING_APPROVAL_DRAFTS: Readonly<Record<string, AgentPendingApprovalDraftState>> = {};
const MAX_UNDO_QUEUE_SIZE = 10;

const emitUndoSurfaceSync = (onSurfaceSync?: () => void): void => {
  if (onSurfaceSync) {
    onSurfaceSync();
    return;
  }
  if (
    typeof window !== 'undefined'
    && typeof window.dispatchEvent === 'function'
    && typeof CustomEvent === 'function'
  ) {
    window.dispatchEvent(new CustomEvent(AI_SURFACE_SYNC_EVENT));
  }
};

const toUndoableActionFromExecution = (
  execution: AIActionExecution,
): AIAssistantUndoableAgentAction | null => {
  if (!execution.undoAvailable || execution.undoneAt) {
    return null;
  }
  const payload = execution.undoPayload as
    | { kind?: string; undoToken?: string; toolName?: string }
    | undefined;
  const undoToken = typeof payload?.undoToken === 'string' ? payload.undoToken.trim() : '';
  if (payload?.kind !== 'agent.undoToken' || !undoToken) {
    return null;
  }
  return {
    id: execution.id,
    kind: 'agent-undo-token',
    label: execution.resultSummary,
    executionId: execution.id,
    toolName: payload.toolName || execution.commandName,
    undoToken,
    executedAt: execution.executedAt,
  };
};

export type UndoExecutionOutcome = 'undone' | 'conflict' | 'failed' | 'skipped';

export interface PendingUndoConflictState {
  executionId: string;
  execution: AIActionExecution;
  undoToken: string;
  toolName: string;
  summary?: string;
  message: string;
  errorMessage?: string | null;
  busy: boolean;
  /** 批量撤销中途命中冲突时暂存剩余的 LIFO 队列，供「强制撤销」或「跳过继续」后继续执行。 */
  remainingBatchIds?: string[];
}

export interface UseAgentApprovalAndUndoOptions {
  ownerId?: string;
  activeSessionId: string;
  incognito: boolean;
  isSurfaceActive: boolean;
  sessionExecutions?: readonly AIActionExecution[];
  findExecutionById: (executionId: string) => AIActionExecution | undefined;
  isExecutionPersisted?: (executionId: string) => boolean;
  isTurnBusy?: () => boolean;
  onExecutionUndone: (execution: AIActionExecution, persisted: boolean) => void;
  onPersistUndoneExecutionFailed?: (execution: AIActionExecution) => void;
  onWriteFeedback: (feedback: { type: 'success' | 'error'; text: string } | null) => void;
  onMemoryChanged?: () => void;
  onSurfaceSync?: () => void;
}

interface ApprovalAndUndoState {
  pendingRuns: AgentPendingRunSummary[];
  draftByRunId: Record<string, AgentPendingApprovalDraftState>;
  /** 每个待审批 run 已见过的 toolCallId，用于刷新后将新出现的项默认置为勾选态。 */
  seenToolCallIdsByRunId: Record<string, string[]>;
  conflictByRunId: Record<string, string>;
  /** 多写撤销栈（LIFO：最新在栈顶，最多保留 10 条，多写回合或连续回合不再覆写丢弃旧 token）。 */
  undoQueue: AIAssistantUndoableAgentAction[];
  pendingUndoConflict: PendingUndoConflictState | null;
  busyRunIds: ReadonlySet<string>;
  singleBusyExecutionIds: ReadonlySet<string>;
  batchBusyExecutionIds: ReadonlySet<string>;
  busyExecutionIds: ReadonlySet<string>;
  batchUndoing: boolean;
}

type ApprovalAndUndoAction =
  | { type: 'SET_PENDING_RUNS'; runs: AgentPendingRunSummary[] }
  | { type: 'UPSERT_PENDING_RUN'; run: AgentPendingRunSummary }
  | { type: 'REMOVE_PENDING_RUN'; runId: string }
  | { type: 'SET_DRAFT_SELECTION'; runId: string; nextIds: string[] }
  | { type: 'SET_DRAFT_EDITS'; runId: string; nextEditedValues: AgentPendingApprovalEditedValues }
  | { type: 'CLEAR_DRAFT'; runId: string }
  | { type: 'SET_CONFLICT'; runId: string; message: string }
  | { type: 'CLEAR_CONFLICT'; runId: string }
  | { type: 'ENQUEUE_UNDO_ACTIONS'; actions: AIAssistantUndoableAgentAction[] }
  | { type: 'SYNC_UNDO_QUEUE_FROM_EXECUTIONS'; executions: readonly AIActionExecution[] }
  | { type: 'REMOVE_UNDO_ACTION'; executionId: string }
  | { type: 'SET_UNDO_CONFLICT'; conflict: PendingUndoConflictState | null }
  | { type: 'SET_UNDO_CONFLICT_BUSY'; busy: boolean; errorMessage?: string | null }
  | { type: 'SET_RUN_BUSY'; runId: string; busy: boolean }
  | { type: 'SET_EXECUTION_BUSY'; executionId: string; busy: boolean }
  | { type: 'SET_BATCH_UNDO_BUSY'; executionIds: string[]; busy: boolean }
  | { type: 'RESET_TRANSIENT' };

const mergeExecutionBusySets = (
  single: ReadonlySet<string>,
  batch: ReadonlySet<string>,
): ReadonlySet<string> => {
  if (single.size === 0 && batch.size === 0) {
    return new Set<string>();
  }
  const merged = new Set<string>(single);
  for (const id of batch) {
    merged.add(id);
  }
  return merged;
};

const resolveExecutionTurnKey = (execution: AIActionExecution | undefined): string => {
  if (!execution) {
    return '';
  }
  const messageId = typeof execution.messageId === 'string' ? execution.messageId.trim() : '';
  if (messageId) {
    return `msg:${messageId}`;
  }
  const runId = typeof execution.runId === 'string' ? execution.runId.trim() : '';
  if (runId) {
    return `run:${runId}`;
  }
  return '';
};

const syncDraftsAndSeenForRuns = (
  runs: AgentPendingRunSummary[],
  prevDrafts: Record<string, AgentPendingApprovalDraftState>,
  prevSeen: Record<string, string[]>,
): {
  draftByRunId: Record<string, AgentPendingApprovalDraftState>;
  seenToolCallIdsByRunId: Record<string, string[]>;
} => {
  const nextDrafts: Record<string, AgentPendingApprovalDraftState> = {};
  const nextSeen: Record<string, string[]> = {};

  for (const run of runs) {
    if (run.status !== 'awaiting_approval') {
      continue;
    }
    const currentIds = run.pendingActions.map((item) => item.toolCallId);
    const validIds = new Set(currentIds);
    const previousSeenIds = prevSeen[run.runId] ?? [];
    const previousSeenSet = new Set(previousSeenIds);
    nextSeen[run.runId] = Array.from(new Set([...previousSeenIds, ...currentIds]));

    const stored = prevDrafts[run.runId];
    if (!stored) {
      continue;
    }
    const newIds = currentIds.filter((id) => !previousSeenSet.has(id));
    const filteredSelected = stored.selectedToolCallIds.filter((id) => validIds.has(id));
    const mergedSelected = Array.from(new Set([...filteredSelected, ...newIds]));
    const filteredEdits: AgentPendingApprovalEditedValues = {};
    for (const [toolCallId, edits] of Object.entries(stored.editedValuesByToolCallId)) {
      if (validIds.has(toolCallId)) {
        filteredEdits[toolCallId] = edits;
      }
    }
    nextDrafts[run.runId] = {
      selectedToolCallIds: mergedSelected,
      editedValuesByToolCallId: filteredEdits,
    };
  }

  return {
    draftByRunId: nextDrafts,
    seenToolCallIdsByRunId: nextSeen,
  };
};

const approvalAndUndoReducer = (
  state: ApprovalAndUndoState,
  action: ApprovalAndUndoAction,
): ApprovalAndUndoState => {
  switch (action.type) {
    case 'SET_PENDING_RUNS': {
      const synced = syncDraftsAndSeenForRuns(
        action.runs,
        state.draftByRunId,
        state.seenToolCallIdsByRunId,
      );
      return {
        ...state,
        pendingRuns: action.runs,
        draftByRunId: synced.draftByRunId,
        seenToolCallIdsByRunId: synced.seenToolCallIdsByRunId,
      };
    }
    case 'UPSERT_PENDING_RUN': {
      const exists = state.pendingRuns.some((item) => item.runId === action.run.runId);
      const nextRuns = exists
        ? state.pendingRuns.map((item) => (item.runId === action.run.runId ? action.run : item))
        : [action.run, ...state.pendingRuns];
      const synced = syncDraftsAndSeenForRuns(
        nextRuns,
        state.draftByRunId,
        state.seenToolCallIdsByRunId,
      );
      return {
        ...state,
        pendingRuns: nextRuns,
        draftByRunId: synced.draftByRunId,
        seenToolCallIdsByRunId: synced.seenToolCallIdsByRunId,
      };
    }
    case 'REMOVE_PENDING_RUN': {
      const nextRuns = state.pendingRuns.filter((item) => item.runId !== action.runId);
      const nextDrafts = { ...state.draftByRunId };
      delete nextDrafts[action.runId];
      const nextSeen = { ...state.seenToolCallIdsByRunId };
      delete nextSeen[action.runId];
      const nextConflicts = { ...state.conflictByRunId };
      delete nextConflicts[action.runId];
      return {
        ...state,
        pendingRuns: nextRuns,
        draftByRunId: nextDrafts,
        seenToolCallIdsByRunId: nextSeen,
        conflictByRunId: nextConflicts,
      };
    }
    case 'SET_DRAFT_SELECTION': {
      const currentRunIds =
        state.pendingRuns
          .find((run) => run.runId === action.runId)
          ?.pendingActions.map((item) => item.toolCallId) ?? [];
      const mergedSeen = Array.from(
        new Set([...(state.seenToolCallIdsByRunId[action.runId] ?? []), ...currentRunIds]),
      );
      return {
        ...state,
        draftByRunId: {
          ...state.draftByRunId,
          [action.runId]: {
            selectedToolCallIds: action.nextIds,
            editedValuesByToolCallId: state.draftByRunId[action.runId]?.editedValuesByToolCallId ?? {},
          },
        },
        seenToolCallIdsByRunId: {
          ...state.seenToolCallIdsByRunId,
          [action.runId]: mergedSeen,
        },
      };
    }
    case 'SET_DRAFT_EDITS': {
      const fallbackIds =
        state.pendingRuns
          .find((run) => run.runId === action.runId)
          ?.pendingActions.map((item) => item.toolCallId) ?? [];
      const mergedSeen = Array.from(
        new Set([...(state.seenToolCallIdsByRunId[action.runId] ?? []), ...fallbackIds]),
      );
      return {
        ...state,
        draftByRunId: {
          ...state.draftByRunId,
          [action.runId]: {
            selectedToolCallIds: state.draftByRunId[action.runId]?.selectedToolCallIds ?? fallbackIds,
            editedValuesByToolCallId: action.nextEditedValues,
          },
        },
        seenToolCallIdsByRunId: {
          ...state.seenToolCallIdsByRunId,
          [action.runId]: mergedSeen,
        },
      };
    }
    case 'CLEAR_DRAFT': {
      if (!(action.runId in state.draftByRunId)) {
        return state;
      }
      const nextDrafts = { ...state.draftByRunId };
      delete nextDrafts[action.runId];
      return { ...state, draftByRunId: nextDrafts };
    }
    case 'SET_CONFLICT':
      return {
        ...state,
        conflictByRunId: {
          ...state.conflictByRunId,
          [action.runId]: action.message,
        },
      };
    case 'CLEAR_CONFLICT': {
      if (!(action.runId in state.conflictByRunId)) {
        return state;
      }
      const nextConflicts = { ...state.conflictByRunId };
      delete nextConflicts[action.runId];
      return { ...state, conflictByRunId: nextConflicts };
    }
    case 'ENQUEUE_UNDO_ACTIONS': {
      if (action.actions.length === 0) {
        return state;
      }
      // 传入顺序为执行先后顺序：反转为 LIFO 使最后执行的动作位于栈顶，同时保留较早写入的撤销权。
      const incomingTopFirst = [...action.actions].reverse();
      const incomingIds = new Set(incomingTopFirst.map((item) => item.executionId));
      const merged = [
        ...incomingTopFirst,
        ...state.undoQueue.filter((item) => !incomingIds.has(item.executionId)),
      ].slice(0, MAX_UNDO_QUEUE_SIZE);
      return { ...state, undoQueue: merged };
    }
    case 'SYNC_UNDO_QUEUE_FROM_EXECUTIONS': {
      const undoableMap = new Map<string, AIAssistantUndoableAgentAction>();
      const sourceIndexById = new Map<string, number>();
      const hydratedList: AIAssistantUndoableAgentAction[] = [];
      let sourceSeq = 0;
      for (const exec of action.executions) {
        const mapped = toUndoableActionFromExecution(exec);
        if (mapped && !undoableMap.has(mapped.executionId)) {
          undoableMap.set(mapped.executionId, mapped);
          sourceIndexById.set(mapped.executionId, sourceSeq);
          sourceSeq += 1;
          hydratedList.push(mapped);
        }
      }

      const existingIndexById = new Map<string, number>();
      state.undoQueue.forEach((item, idx) => {
        existingIndexById.set(item.executionId, idx);
      });

      const compareLifo = (
        left: AIAssistantUndoableAgentAction,
        right: AIAssistantUndoableAgentAction,
      ): number => {
        const timeCmp = right.executedAt.localeCompare(left.executedAt);
        if (timeCmp !== 0) {
          return timeCmp;
        }
        const leftExisting = existingIndexById.get(left.executionId);
        const rightExisting = existingIndexById.get(right.executionId);
        if (leftExisting !== undefined && rightExisting !== undefined) {
          return leftExisting - rightExisting;
        }
        return (sourceIndexById.get(right.executionId) ?? 0) - (sourceIndexById.get(left.executionId) ?? 0);
      };

      // 保留仍在当前会话可撤销集合内的已有队列顺序（维护同毫秒多写 LIFO），再补入水合新发现的可撤销项。
      const keptExisting: AIAssistantUndoableAgentAction[] = [];
      const seenIds = new Set<string>();
      for (const existing of state.undoQueue) {
        const fresh = undoableMap.get(existing.executionId);
        if (fresh) {
          keptExisting.push(fresh);
          seenIds.add(existing.executionId);
        }
      }
      const newlyHydrated = hydratedList.filter((item) => !seenIds.has(item.executionId));
      const nextQueue = [...keptExisting, ...newlyHydrated]
        .sort(compareLifo)
        .slice(0, MAX_UNDO_QUEUE_SIZE);

      if (
        nextQueue.length === state.undoQueue.length
        && nextQueue.every((item, idx) => (
          item.executionId === state.undoQueue[idx]?.executionId
          && item.undoToken === state.undoQueue[idx]?.undoToken
        ))
      ) {
        return state;
      }
      return { ...state, undoQueue: nextQueue };
    }
    case 'REMOVE_UNDO_ACTION':
      return {
        ...state,
        undoQueue: state.undoQueue.filter(
          (item) => item.id !== action.executionId && item.executionId !== action.executionId,
        ),
      };
    case 'SET_UNDO_CONFLICT':
      return { ...state, pendingUndoConflict: action.conflict };
    case 'SET_UNDO_CONFLICT_BUSY':
      return state.pendingUndoConflict
        ? {
            ...state,
            pendingUndoConflict: {
              ...state.pendingUndoConflict,
              busy: action.busy,
              ...('errorMessage' in action ? { errorMessage: action.errorMessage } : {}),
            },
          }
        : state;
    case 'SET_RUN_BUSY': {
      const next = new Set(state.busyRunIds);
      if (action.busy) {
        next.add(action.runId);
      } else {
        next.delete(action.runId);
      }
      return { ...state, busyRunIds: next };
    }
    case 'SET_EXECUTION_BUSY': {
      const nextSingle = new Set(state.singleBusyExecutionIds);
      if (action.busy) {
        nextSingle.add(action.executionId);
      } else {
        nextSingle.delete(action.executionId);
      }
      return {
        ...state,
        singleBusyExecutionIds: nextSingle,
        busyExecutionIds: mergeExecutionBusySets(nextSingle, state.batchBusyExecutionIds),
      };
    }
    case 'SET_BATCH_UNDO_BUSY': {
      const nextBatch = new Set(state.batchBusyExecutionIds);
      for (const id of action.executionIds) {
        if (action.busy) {
          nextBatch.add(id);
        } else {
          nextBatch.delete(id);
        }
      }
      return {
        ...state,
        batchBusyExecutionIds: nextBatch,
        batchUndoing: nextBatch.size > 0,
        busyExecutionIds: mergeExecutionBusySets(state.singleBusyExecutionIds, nextBatch),
      };
    }
    case 'RESET_TRANSIENT':
      return {
        ...state,
        pendingRuns: [],
        draftByRunId: {},
        seenToolCallIdsByRunId: {},
        conflictByRunId: {},
        undoQueue: [],
        pendingUndoConflict: null,
      };
  }
};

export function useAgentApprovalAndUndo(options: UseAgentApprovalAndUndoOptions) {
  const [state, dispatch] = useReducer(approvalAndUndoReducer, {
    pendingRuns: [],
    draftByRunId: {},
    seenToolCallIdsByRunId: {},
    conflictByRunId: {},
    undoQueue: [],
    pendingUndoConflict: null,
    busyRunIds: new Set<string>(),
    singleBusyExecutionIds: new Set<string>(),
    batchBusyExecutionIds: new Set<string>(),
    busyExecutionIds: new Set<string>(),
    batchUndoing: false,
  });

  const latestRef = useRef({ options, state });
  useLayoutEffect(() => {
    latestRef.current = { options, state };
  });

  const defaultOwnerIdRef = useRef<string>(
    `approval-undo:${nextApprovalOwnerSeq++}:${Math.random().toString(36).slice(2, 8)}`,
  );

  const locksRef = useRef({
    inFlightRunTokens: new Map<string, symbol>(),
    inFlightExecutionIds: new Set<string>(),
    inFlightBatchExecutionIds: new Set<string>(),
    inFlightTurnKeys: new Set<string>(),
    batchUndoing: false,
    incognitoPendingRunIds: new Set<string>(),
    pendingLoadSeq: 0,
    contextGeneration: 0,
    refreshSeqByRunId: new Map<string, number>(),
  });

  useEffect(() => {
    locksRef.current.contextGeneration += 1;
  }, [options.activeSessionId, options.incognito]);

  useEffect(() => {
    if (options.sessionExecutions === undefined) {
      return;
    }
    dispatch({
      type: 'SYNC_UNDO_QUEUE_FROM_EXECUTIONS',
      executions: options.sessionExecutions,
    });
  }, [options.activeSessionId, options.sessionExecutions]);

  /** 严格按无痕作用域与当前会话过滤待审批列表，防止无痕与常规会话审批单互串。 */
  const filterPendingRunsForScope = useCallback((
    runs: readonly AgentPendingRunSummary[],
    scope: { incognito: boolean; activeSessionId: string },
  ): AgentPendingRunSummary[] => {
    const targetSessionId = scope.activeSessionId.trim();
    return runs.filter((run) => {
      const taggedIncognito = (run as AgentPendingRunSummary & { incognito?: boolean }).incognito === true;
      const runIsIncognito =
        taggedIncognito
        || isIncognitoChatSessionId(run.sessionId)
        || locksRef.current.incognitoPendingRunIds.has(run.runId);
      if (scope.incognito) {
        if (!runIsIncognito) {
          return false;
        }
        return !targetSessionId || !run.sessionId || run.sessionId === targetSessionId;
      }
      if (runIsIncognito) {
        return false;
      }
      return !targetSessionId || !run.sessionId || run.sessionId === targetSessionId;
    });
  }, []);

  // 活跃会话变更时拉取待审批动作（无痕态保留当前内存审批单，绝不拉取常规库审批单，也不让无痕单泄漏进常规态）。
  useEffect(() => {
    if (
      !options.isSurfaceActive
      || !isAgentRuntimeAvailable()
      || options.incognito
      || isIncognitoChatSessionId(options.activeSessionId)
    ) {
      return undefined;
    }
    const targetSessionId = options.activeSessionId;
    const seq = ++locksRef.current.pendingLoadSeq;
    let cancelled = false;
    void listPendingAgentRuns(targetSessionId)
      .then((runs) => {
        if (
          cancelled
          || seq !== locksRef.current.pendingLoadSeq
          || latestRef.current.options.incognito
          || latestRef.current.options.activeSessionId !== targetSessionId
        ) {
          return;
        }
        const scopedRuns = filterPendingRunsForScope(runs, {
          incognito: false,
          activeSessionId: targetSessionId,
        });
        dispatch({ type: 'SET_PENDING_RUNS', runs: scopedRuns });
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [filterPendingRunsForScope, options.activeSessionId, options.incognito, options.isSurfaceActive]);

  const acquireRunLock = useCallback((runId: string): symbol | null => {
    if (locksRef.current.inFlightRunTokens.has(runId)) {
      return null;
    }
    const token = Symbol(runId);
    locksRef.current.inFlightRunTokens.set(runId, token);
    dispatch({ type: 'SET_RUN_BUSY', runId, busy: true });
    return token;
  }, []);

  const releaseRunLock = useCallback((runId: string, token?: symbol | null) => {
    if (token === null) {
      return;
    }
    if (token !== undefined) {
      if (locksRef.current.inFlightRunTokens.get(runId) !== token) {
        return;
      }
    } else if (!locksRef.current.inFlightRunTokens.has(runId)) {
      return;
    }
    locksRef.current.inFlightRunTokens.delete(runId);
    dispatch({ type: 'SET_RUN_BUSY', runId, busy: false });
  }, []);

  const acquireExecutionLock = useCallback((executionId: string): boolean => {
    if (locksRef.current.inFlightExecutionIds.has(executionId)) {
      return false;
    }
    locksRef.current.inFlightExecutionIds.add(executionId);
    dispatch({ type: 'SET_EXECUTION_BUSY', executionId, busy: true });
    return true;
  }, []);

  const releaseExecutionLock = useCallback((executionId: string) => {
    if (!locksRef.current.inFlightExecutionIds.has(executionId)) {
      return;
    }
    locksRef.current.inFlightExecutionIds.delete(executionId);
    dispatch({ type: 'SET_EXECUTION_BUSY', executionId, busy: false });
  }, []);

  const setPendingRuns = useCallback((runs: AgentPendingRunSummary[]) => {
    locksRef.current.pendingLoadSeq += 1;
    const curOpts = latestRef.current.options;
    const scopedRuns = filterPendingRunsForScope(runs, {
      incognito: curOpts.incognito,
      activeSessionId: curOpts.activeSessionId,
    });
    dispatch({ type: 'SET_PENDING_RUNS', runs: scopedRuns });
  }, [filterPendingRunsForScope]);

  const upsertPendingRun = useCallback((run: AgentPendingRunSummary, isIncognitoRun = false) => {
    const effectiveIncognito = isIncognitoRun || isIncognitoChatSessionId(run.sessionId);
    const curOpts = latestRef.current.options;
    const activeSessionId = curOpts.activeSessionId.trim();
    const runSessionId = run.sessionId?.trim() ?? '';
    const sessionMismatch = Boolean(activeSessionId && runSessionId && runSessionId !== activeSessionId);
    if (effectiveIncognito) {
      if (!curOpts.incognito || sessionMismatch) {
        void rejectAgentRun({ runId: run.runId }).catch(() => undefined);
        return;
      }
      locksRef.current.incognitoPendingRunIds.add(run.runId);
    } else if (curOpts.incognito || sessionMismatch) {
      return;
    }
    locksRef.current.pendingLoadSeq += 1;
    dispatch({ type: 'UPSERT_PENDING_RUN', run });
  }, []);

  const removePendingRun = useCallback((runId: string) => {
    locksRef.current.pendingLoadSeq += 1;
    locksRef.current.incognitoPendingRunIds.delete(runId);
    dispatch({ type: 'REMOVE_PENDING_RUN', runId });
  }, []);

  const isIncognitoPendingRun = useCallback(
    (runId: string): boolean => locksRef.current.incognitoPendingRunIds.has(runId),
    [],
  );

  /** 退出无痕模式或卸载时：自动调用 rejectAgentRun 清理全部残留的无痕待审批检查点。 */
  const cleanupIncognitoPendingRuns = useCallback(() => {
    const lingeringIds = Array.from(locksRef.current.incognitoPendingRunIds);
    if (lingeringIds.length === 0) {
      return;
    }
    locksRef.current.incognitoPendingRunIds.clear();
    for (const runId of lingeringIds) {
      void rejectAgentRun({ runId }).catch(() => undefined);
    }
  }, []);

  const pendingApprovalDraftsByRunId = useMemo<
    Readonly<Record<string, AgentPendingApprovalDraftState>>
  >(() => {
    const awaitingRuns = state.pendingRuns.filter((run) => run.status === 'awaiting_approval');
    if (awaitingRuns.length === 0) {
      return EMPTY_PENDING_APPROVAL_DRAFTS;
    }
    const next: Record<string, AgentPendingApprovalDraftState> = {};
    for (const run of awaitingRuns) {
      const stored = state.draftByRunId[run.runId];
      const validIds = new Set(run.pendingActions.map((action) => action.toolCallId));
      if (!stored) {
        next[run.runId] = {
          selectedToolCallIds: run.pendingActions.map((action) => action.toolCallId),
          editedValuesByToolCallId: {},
        };
        continue;
      }
      const filteredSelectedIds = stored.selectedToolCallIds.filter((id) => validIds.has(id));
      const filteredEdits: AgentPendingApprovalEditedValues = {};
      for (const [toolCallId, edits] of Object.entries(stored.editedValuesByToolCallId)) {
        if (validIds.has(toolCallId)) {
          filteredEdits[toolCallId] = edits;
        }
      }
      next[run.runId] = {
        selectedToolCallIds: filteredSelectedIds,
        editedValuesByToolCallId: filteredEdits,
      };
    }
    return next;
  }, [state.draftByRunId, state.pendingRuns]);

  const handlePendingApprovalSelectionChange = useCallback((runId: string, nextIds: string[]) => {
    dispatch({ type: 'SET_DRAFT_SELECTION', runId, nextIds });
  }, []);

  const handlePendingApprovalEditsChange = useCallback(
    (runId: string, nextEditedValues: AgentPendingApprovalEditedValues) => {
      dispatch({ type: 'SET_DRAFT_EDITS', runId, nextEditedValues });
    },
    [],
  );

  const setRunConflict = useCallback((runId: string, message: string) => {
    dispatch({ type: 'SET_CONFLICT', runId, message });
  }, []);

  const clearRunConflict = useCallback((runId: string) => {
    dispatch({ type: 'CLEAR_CONFLICT', runId });
  }, []);

  const clearRunDraft = useCallback((runId: string) => {
    dispatch({ type: 'CLEAR_DRAFT', runId });
  }, []);

  const handleRejectAgentRun = useCallback(async (runId: string) => {
    const curOpts = latestRef.current.options;
    const effectiveOwnerId = curOpts.ownerId ?? defaultOwnerIdRef.current;
    const targetPending = latestRef.current.state.pendingRuns.find((item) => item.runId === runId);
    const targetSessionId = targetPending?.sessionId || curOpts.activeSessionId;
    if (
      curOpts.isTurnBusy?.()
      || isSessionUndoBusy(targetSessionId)
      || (!curOpts.incognito && isSessionBusyElsewhere(targetSessionId, effectiveOwnerId))
    ) {
      return;
    }
    const lockToken = acquireRunLock(runId);
    if (!lockToken) {
      return;
    }
    const releaseBusyLock = acquireSessionBusyLock(targetSessionId, effectiveOwnerId);
    const expectedSessionId = latestRef.current.options.activeSessionId;
    const expectedIncognito = latestRef.current.options.incognito;
    const expectedContextGen = locksRef.current.contextGeneration;
    const isStaleReject = (): boolean =>
      latestRef.current.options.activeSessionId !== expectedSessionId
      || latestRef.current.options.incognito !== expectedIncognito
      || locksRef.current.contextGeneration !== expectedContextGen;

    try {
      const res = await rejectAgentRun({ runId });
      // A-FE-16: 切会话或切换无痕后忽略过期返回，避免串写当前会话提示或状态。
      if (isStaleReject()) {
        return;
      }
      const isResolvedStatusMismatch = res.status === 'status_mismatch' && !res.transientError;
      if (
        res.ok
        || res.status === 'expired'
        || res.status === 'not_found'
        || isResolvedStatusMismatch
      ) {
        removePendingRun(runId);
        latestRef.current.options.onWriteFeedback({
          type: 'success',
          text:
            isResolvedStatusMismatch
              ? '该待确认操作已处理或已失效，已移除卡片'
              : res.status === 'expired' || res.status === 'not_found'
                ? '已移除该过期确认操作'
                : '已拒绝并取消该待确认操作',
        });
      } else {
        latestRef.current.options.onWriteFeedback({
          type: 'error',
          text: toUserFriendlyErrorMessage(res.message, '取消待确认操作失败'),
        });
      }
    } catch (error) {
      if (isStaleReject()) {
        return;
      }
      latestRef.current.options.onWriteFeedback({
        type: 'error',
        text: toUserFriendlyErrorMessage(error, '取消待确认操作失败'),
      });
    } finally {
      releaseBusyLock();
      releaseRunLock(runId, lockToken);
    }
  }, [acquireRunLock, releaseRunLock, removePendingRun]);

  const handleRefreshAgentConflict = useCallback(async (runId: string) => {
    const curOpts = latestRef.current.options;
    const effectiveOwnerId = curOpts.ownerId ?? defaultOwnerIdRef.current;
    const targetPending = latestRef.current.state.pendingRuns.find((item) => item.runId === runId);
    const targetSessionId = targetPending?.sessionId || curOpts.activeSessionId;
    if (
      curOpts.isTurnBusy?.()
      || isSessionUndoBusy(targetSessionId)
      || (!curOpts.incognito && isSessionBusyElsewhere(targetSessionId, effectiveOwnerId))
    ) {
      return;
    }
    const lockToken = acquireRunLock(runId);
    if (!lockToken) {
      return;
    }
    const releaseBusyLock = acquireSessionBusyLock(targetSessionId, effectiveOwnerId);
    const expectedSessionId = latestRef.current.options.activeSessionId;
    const expectedIncognito = latestRef.current.options.incognito;
    const expectedContextGen = locksRef.current.contextGeneration;
    const nextSeq = (locksRef.current.refreshSeqByRunId.get(runId) ?? 0) + 1;
    locksRef.current.refreshSeqByRunId.set(runId, nextSeq);

    const isStaleRefresh = (): boolean =>
      latestRef.current.options.activeSessionId !== expectedSessionId
      || latestRef.current.options.incognito !== expectedIncognito
      || locksRef.current.contextGeneration !== expectedContextGen
      || locksRef.current.refreshSeqByRunId.get(runId) !== nextSeq;

    try {
      const res = await refreshPendingAgentRun({ runId });
      if (isStaleRefresh()) {
        return;
      }
      if (res.ok && res.pendingRun) {
        dispatch({ type: 'UPSERT_PENDING_RUN', run: res.pendingRun });
        dispatch({ type: 'CLEAR_CONFLICT', runId });
        latestRef.current.options.onWriteFeedback({
          type: 'success',
          text: '已重新加载最新状态，可再次确认',
        });
        return;
      }

      // A-FE-16: 失效状态清理卡片，不可刷新状态标过期以阻止继续点击。
      if (
        res.status === 'expired'
        || res.status === 'not_found'
        || res.status === 'status_mismatch'
      ) {
        removePendingRun(runId);
        latestRef.current.options.onWriteFeedback({
          type: 'error',
          text: toUserFriendlyErrorMessage(
            res.message,
            '该待确认操作已失效或已在其他窗口处理，已移除卡片',
          ),
        });
        return;
      }

      const failureMessage = toUserFriendlyErrorMessage(
        res.message,
        '刷新最新状态失败，请稍后重试',
      );
      if (res.status === 'unrefreshable' && targetPending) {
        dispatch({
          type: 'UPSERT_PENDING_RUN',
          run: {
            ...targetPending,
            expiresAt: '1970-01-01T00:00:00.000Z',
          },
        });
      }
      dispatch({ type: 'SET_CONFLICT', runId, message: failureMessage });
      latestRef.current.options.onWriteFeedback({ type: 'error', text: failureMessage });
    } catch (error) {
      if (isStaleRefresh()) {
        return;
      }
      const failureMessage = toUserFriendlyErrorMessage(error, '刷新最新状态失败');
      dispatch({ type: 'SET_CONFLICT', runId, message: failureMessage });
      latestRef.current.options.onWriteFeedback({ type: 'error', text: failureMessage });
    } finally {
      releaseBusyLock();
      releaseRunLock(runId, lockToken);
    }
  }, [acquireRunLock, releaseRunLock, removePendingRun]);

  const enqueueUndoableActions = useCallback((actions: AIAssistantUndoableAgentAction[]) => {
    dispatch({ type: 'ENQUEUE_UNDO_ACTIONS', actions });
  }, []);

  const executeSingleUndo = useCallback(async (
    executionId: string,
    opts: { withinBatch: boolean; remainingBatchIds?: string[] },
  ): Promise<UndoExecutionOutcome> => {
    const cur = latestRef.current;
    const execution = cur.options.findExecutionById(executionId);
    if (!execution || execution.undoneAt) {
      return 'skipped';
    }
    const effectiveOwnerId = cur.options.ownerId ?? defaultOwnerIdRef.current;
    const targetSessionId = execution.sessionId || cur.options.activeSessionId;
    if (
      cur.options.isTurnBusy?.()
      || (!cur.options.incognito && isSessionBusyElsewhere(targetSessionId, effectiveOwnerId))
    ) {
      return 'skipped';
    }
    const turnKey = resolveExecutionTurnKey(execution);
    if (!opts.withinBatch) {
      if (
        Boolean(cur.state.pendingUndoConflict)
        || locksRef.current.batchUndoing
        || locksRef.current.inFlightBatchExecutionIds.has(executionId)
        || (turnKey && locksRef.current.inFlightTurnKeys.has(turnKey))
      ) {
        return 'skipped';
      }
    }
    if (!acquireExecutionLock(executionId)) {
      return 'skipped';
    }
    const releaseBusyLock = acquireSessionUndoBusyLock(targetSessionId, effectiveOwnerId);
    if (!opts.withinBatch && turnKey) {
      locksRef.current.inFlightTurnKeys.add(turnKey);
    }

    // A-FE-08: 在 await 前捕获发起作用域与持久化判定，防止撤销在途切换无痕导致丢失 undoneAt 落盘与同步。
    const expectedContextGen = locksRef.current.contextGeneration;
    const originIncognito = Boolean(cur.options.incognito);
    const originPersisted =
      !originIncognito
      && !isIncognitoChatSessionId(targetSessionId)
      && (
        cur.options.isExecutionPersisted
          ? cur.options.isExecutionPersisted(executionId)
          : true
      );

    try {
      const agentUndoPayload = execution.undoPayload as
        | { kind?: string; undoToken?: string; toolName?: string }
        | undefined;
      if (agentUndoPayload?.kind !== 'agent.undoToken' || !agentUndoPayload.undoToken) {
        cur.options.onWriteFeedback({ type: 'error', text: '该历史记录暂不支持撤销' });
        return 'failed';
      }
      const undoToolName = agentUndoPayload.toolName || execution.commandName;
      const undoRes = await undoAgentActionViaBridge({
        undoToken: agentUndoPayload.undoToken,
        toolName: undoToolName,
        summary: execution.resultSummary,
      });
      if (!undoRes.ok && undoRes.conflict) {
        if (locksRef.current.contextGeneration !== expectedContextGen) {
          return 'conflict';
        }
        const rawConflictMessage = undoRes.conflictMessage || undoRes.message || '';
        const sanitizedConflictMessage = rawConflictMessage.trim()
          ? toUserFriendlyErrorMessage(
              redactSensitiveText(rawConflictMessage),
              '这条记录在助手修改后你又手动编辑过，继续撤销会覆盖你的最新修改。',
            )
          : '这条记录在助手修改后你又手动编辑过，继续撤销会覆盖你的最新修改。';
        dispatch({
          type: 'SET_UNDO_CONFLICT',
          conflict: {
            executionId,
            execution,
            undoToken: agentUndoPayload.undoToken,
            toolName: undoToolName,
            summary: execution.resultSummary,
            message: sanitizedConflictMessage,
            busy: false,
            ...(opts.remainingBatchIds && opts.remainingBatchIds.length > 0
              ? { remainingBatchIds: opts.remainingBatchIds }
              : {}),
          },
        });
        return 'conflict';
      }
      if (!undoRes.ok) {
        throw new Error(toUserFriendlyErrorMessage(undoRes.message, '撤销操作失败'));
      }
      const undone: AIActionExecution = {
        ...execution,
        undoAvailable: false,
        undoneAt: new Date().toISOString(),
      };
      // AI-031 & A-FE-08: 使用发起前捕获的 originPersisted 判定落盘与同步，无痕态严禁写库或同步常规表面。
      const persist = originPersisted;
      // AI-103: 主进程撤销成功后立即更新内存已撤销态与反馈，记录保存失败单独入重试队列。
      latestRef.current.options.onExecutionUndone(undone, persist);
      dispatch({ type: 'REMOVE_UNDO_ACTION', executionId });
      if (persist) {
        emitUndoSurfaceSync(latestRef.current.options.onSurfaceSync);
        latestRef.current.options.onMemoryChanged?.();
      }
      let recordSyncFailed = false;
      if (persist) {
        try {
          await aiChatRepository.saveExecution(undone);
        } catch {
          recordSyncFailed = true;
          latestRef.current.options.onPersistUndoneExecutionFailed?.(undone);
        }
      }
      if (locksRef.current.contextGeneration === expectedContextGen) {
        if (recordSyncFailed) {
          latestRef.current.options.onWriteFeedback({
            type: 'error',
            text: '操作已撤销，但撤销记录同步失败，可稍后重试保存',
          });
        } else {
          const successText = undoRes.message?.trim()
            ? toUserFriendlyErrorMessage(redactSensitiveText(undoRes.message), '已撤销该动作')
            : '已撤销该动作';
          latestRef.current.options.onWriteFeedback({
            type: 'success',
            text: successText,
          });
        }
      }
      return 'undone';
    } catch (error) {
      if (locksRef.current.contextGeneration === expectedContextGen) {
        latestRef.current.options.onWriteFeedback({
          type: 'error',
          text: toUserFriendlyErrorMessage(error, '撤销失败'),
        });
      }
      return 'failed';
    } finally {
      if (!opts.withinBatch && turnKey) {
        locksRef.current.inFlightTurnKeys.delete(turnKey);
      }
      releaseBusyLock();
      releaseExecutionLock(executionId);
    }
  }, [acquireExecutionLock, releaseExecutionLock]);

  const handleUndoExecution = useCallback(
    (executionId: string): Promise<UndoExecutionOutcome> =>
      executeSingleUndo(executionId, { withinBatch: false }),
    [executeSingleUndo],
  );

  const runOrderedLifoBatch = useCallback(async (
    orderedLifo: string[],
    holdingBatchLock = false,
  ): Promise<void> => {
    if (orderedLifo.length === 0) {
      if (holdingBatchLock) {
        locksRef.current.batchUndoing = false;
      }
      return;
    }
    // 同步组级互斥锁：整轮 LIFO 批量撤销期间禁止二次重入，也禁止同卡/同轮单条撤销插队破坏逆序回滚。
    if (!holdingBatchLock) {
      if (
        locksRef.current.batchUndoing
        || Boolean(latestRef.current.state.pendingUndoConflict)
      ) {
        return;
      }
    }

    const batchTurnKeys = new Set<string>();
    for (const id of orderedLifo) {
      if (
        locksRef.current.inFlightExecutionIds.has(id)
        || locksRef.current.inFlightBatchExecutionIds.has(id)
      ) {
        if (holdingBatchLock) {
          locksRef.current.batchUndoing = false;
        }
        return;
      }
      const exec = latestRef.current.options.findExecutionById(id);
      const turnKey = resolveExecutionTurnKey(exec);
      if (turnKey) {
        if (locksRef.current.inFlightTurnKeys.has(turnKey)) {
          if (holdingBatchLock) {
            locksRef.current.batchUndoing = false;
          }
          return;
        }
        batchTurnKeys.add(turnKey);
      }
    }

    locksRef.current.batchUndoing = true;
    for (const id of orderedLifo) {
      locksRef.current.inFlightBatchExecutionIds.add(id);
    }
    for (const turnKey of batchTurnKeys) {
      locksRef.current.inFlightTurnKeys.add(turnKey);
    }
    dispatch({ type: 'SET_BATCH_UNDO_BUSY', executionIds: orderedLifo, busy: true });

    const batchContextGen = locksRef.current.contextGeneration;
    let succeededCount = 0;
    try {
      for (let index = 0; index < orderedLifo.length; index += 1) {
        if (locksRef.current.contextGeneration !== batchContextGen) {
          break;
        }
        const executionId = orderedLifo[index]!;
        const remaining = orderedLifo.slice(index + 1);
        const outcome = await executeSingleUndo(executionId, {
          withinBatch: true,
          ...(remaining.length > 0 ? { remainingBatchIds: remaining } : {}),
        });
        if (outcome === 'undone') {
          succeededCount += 1;
          continue;
        }
        if (outcome === 'conflict') {
          break;
        }
        // AI-102 & A-TL-14: 任一撤销失败立即中断逆序撤销，同时准确告知已撤销数与剩余项数。
        if (outcome === 'failed') {
          const failureText = succeededCount > 0
            ? remaining.length > 0
              ? `已撤销 ${succeededCount} 项，第 ${index + 1} 项撤销失败，已停止继续撤销其余 ${remaining.length} 项`
              : `已撤销 ${succeededCount} 项，第 ${index + 1} 项撤销失败`
            : remaining.length > 0
              ? `第 ${index + 1} 项撤销失败，已停止继续撤销其余 ${remaining.length} 项`
              : '';
          if (failureText) {
            latestRef.current.options.onWriteFeedback({
              type: 'error',
              text: failureText,
            });
          }
          break;
        }
      }
    } finally {
      locksRef.current.batchUndoing = false;
      for (const id of orderedLifo) {
        locksRef.current.inFlightBatchExecutionIds.delete(id);
      }
      for (const turnKey of batchTurnKeys) {
        locksRef.current.inFlightTurnKeys.delete(turnKey);
      }
      dispatch({ type: 'SET_BATCH_UNDO_BUSY', executionIds: orderedLifo, busy: false });
    }
  }, [executeSingleUndo]);

  const handleUndoMultipleExecutions = useCallback(async (executionIds: string[]): Promise<void> => {
    if (
      executionIds.length === 0
      || locksRef.current.batchUndoing
      || Boolean(latestRef.current.state.pendingUndoConflict)
    ) {
      return;
    }
    const seen = new Set<string>();
    const entries: Array<{ id: string; origIdx: number; exec: AIActionExecution | undefined }> = [];
    for (let index = 0; index < executionIds.length; index += 1) {
      const id = executionIds[index];
      if (!id || seen.has(id)) {
        continue;
      }
      seen.add(id);
      entries.push({
        id,
        origIdx: index,
        exec: latestRef.current.options.findExecutionById(id),
      });
    }
    if (entries.length === 0) {
      return;
    }
    // LM-030: 显式按 executedAt 最新在前（LIFO）排序，同毫秒或缺失时间戳时按原数组倒序回退。
    entries.sort((left, right) => {
      const leftMs = Date.parse(left.exec?.executedAt ?? '');
      const rightMs = Date.parse(right.exec?.executedAt ?? '');
      if (Number.isFinite(leftMs) && Number.isFinite(rightMs) && leftMs !== rightMs) {
        return rightMs - leftMs;
      }
      const leftStr = left.exec?.executedAt ?? '';
      const rightStr = right.exec?.executedAt ?? '';
      if (leftStr && rightStr && leftStr !== rightStr) {
        return rightStr.localeCompare(leftStr);
      }
      return right.origIdx - left.origIdx;
    });
    const orderedLifo = entries.map((entry) => entry.id);
    await runOrderedLifoBatch(orderedLifo);
  }, [runOrderedLifoBatch]);

  const handleUndoLatestAgentAction = useCallback(async () => {
    const topAction = latestRef.current.state.undoQueue[0];
    if (!topAction || topAction.kind !== 'agent-undo-token') {
      return;
    }
    await handleUndoExecution(topAction.executionId);
  }, [handleUndoExecution]);

  const cancelForceUndo = useCallback(() => {
    const target = latestRef.current.state.pendingUndoConflict;
    if (target?.busy) {
      return;
    }
    const remainingCount = target?.remainingBatchIds?.length ?? 0;
    dispatch({ type: 'SET_UNDO_CONFLICT', conflict: null });
    if (remainingCount > 0) {
      latestRef.current.options.onWriteFeedback({
        type: 'error',
        text: `已保留你的修改并取消批量撤销，另有 ${remainingCount} 项未撤销`,
      });
    }
  }, []);

  const skipConflictAndContinueBatch = useCallback(async () => {
    const target = latestRef.current.state.pendingUndoConflict;
    if (!target || target.busy || locksRef.current.batchUndoing) {
      return;
    }
    const remainingBatchIds = target.remainingBatchIds ? [...target.remainingBatchIds] : [];
    const expectedContextGen = locksRef.current.contextGeneration;
    dispatch({ type: 'SET_UNDO_CONFLICT', conflict: null });
    if (
      remainingBatchIds.length === 0
      || locksRef.current.contextGeneration !== expectedContextGen
    ) {
      return;
    }
    locksRef.current.batchUndoing = true;
    await runOrderedLifoBatch(remainingBatchIds, true);
  }, [runOrderedLifoBatch]);

  const confirmForceUndo = useCallback(async () => {
    const target = latestRef.current.state.pendingUndoConflict;
    if (!target || target.busy) {
      return;
    }
    const notifyUndoBusy = () => {
      const msg = '当前对话或操作正在处理中，请稍后再确认撤销。';
      showGlobalToast({ type: 'info', content: msg, duration: 2.5 });
      latestRef.current.options.onWriteFeedback({ type: 'error', text: msg });
    };
    if (locksRef.current.batchUndoing) {
      notifyUndoBusy();
      return;
    }
    const curOpts = latestRef.current.options;
    const effectiveOwnerId = curOpts.ownerId ?? defaultOwnerIdRef.current;
    const targetSessionId = target.execution.sessionId || curOpts.activeSessionId;
    if (
      curOpts.isTurnBusy?.()
      || (!curOpts.incognito && isSessionBusyElsewhere(targetSessionId, effectiveOwnerId))
    ) {
      notifyUndoBusy();
      return;
    }
    const turnKey = resolveExecutionTurnKey(target.execution);
    if (turnKey && locksRef.current.inFlightTurnKeys.has(turnKey)) {
      notifyUndoBusy();
      return;
    }
    if (!acquireExecutionLock(target.executionId)) {
      notifyUndoBusy();
      return;
    }
    const releaseBusyLock = acquireSessionUndoBusyLock(targetSessionId, effectiveOwnerId);
    if (turnKey) {
      locksRef.current.inFlightTurnKeys.add(turnKey);
    }
    // A-FE-08: 在 await 前捕获发起作用域与持久化判定，防止途中切无痕丢失 undoneAt 落盘与同步。
    const originIncognito = Boolean(curOpts.incognito);
    const originPersisted =
      !originIncognito
      && !isIncognitoChatSessionId(targetSessionId)
      && (
        curOpts.isExecutionPersisted
          ? curOpts.isExecutionPersisted(target.executionId)
          : true
      );
    const remainingBatchIds = target.remainingBatchIds ? [...target.remainingBatchIds] : [];
    const expectedContextGen = locksRef.current.contextGeneration;
    let handedOffToBatch = false;
    let releasedSelfLock = false;
    dispatch({ type: 'SET_UNDO_CONFLICT_BUSY', busy: true, errorMessage: null });
    try {
      const undoRes = await undoAgentActionViaBridge({
        undoToken: target.undoToken,
        toolName: target.toolName,
        summary: target.summary,
        force: true,
      });
      if (!undoRes.ok) {
        throw new Error(toUserFriendlyErrorMessage(undoRes.message, '撤销操作失败'));
      }
      const undone: AIActionExecution = {
        ...target.execution,
        undoAvailable: false,
        undoneAt: new Date().toISOString(),
      };
      // AI-031 & A-FE-08: 按发起作用域持久化与同步，无痕态严禁写库或同步常规表面。
      const persist = originPersisted;
      // AI-103: 主进程强制撤销成功后立即更新内存状态并关闭冲突弹窗，记录同步失败单独入重试队列。
      latestRef.current.options.onExecutionUndone(undone, persist);
      dispatch({ type: 'REMOVE_UNDO_ACTION', executionId: target.executionId });
      const shouldResumeBatch =
        remainingBatchIds.length > 0
        && locksRef.current.contextGeneration === expectedContextGen;
      if (shouldResumeBatch) {
        locksRef.current.batchUndoing = true;
        handedOffToBatch = true;
      }
      dispatch({ type: 'SET_UNDO_CONFLICT', conflict: null });
      if (persist) {
        emitUndoSurfaceSync(latestRef.current.options.onSurfaceSync);
        latestRef.current.options.onMemoryChanged?.();
      }
      let recordSyncFailed = false;
      if (persist) {
        try {
          await aiChatRepository.saveExecution(undone);
        } catch {
          recordSyncFailed = true;
          latestRef.current.options.onPersistUndoneExecutionFailed?.(undone);
        }
      }
      if (recordSyncFailed) {
        latestRef.current.options.onWriteFeedback({
          type: 'error',
          text: '操作已撤销，但撤销记录同步失败，可稍后重试保存',
        });
      } else {
        const successText = undoRes.message?.trim()
          ? toUserFriendlyErrorMessage(redactSensitiveText(undoRes.message), '已强制撤销并还原该动作')
          : '已强制撤销并还原该动作';
        latestRef.current.options.onWriteFeedback({
          type: 'success',
          text: successText,
        });
      }
      if (turnKey) {
        locksRef.current.inFlightTurnKeys.delete(turnKey);
      }
      releaseBusyLock();
      releaseExecutionLock(target.executionId);
      releasedSelfLock = true;
      if (shouldResumeBatch) {
        if (locksRef.current.contextGeneration === expectedContextGen) {
          await runOrderedLifoBatch(remainingBatchIds, true);
        } else {
          // LM-029: saveExecution 期间若已切会话或重置代际，跳过继续撤销并务必释放 batchUndoing 锁。
          locksRef.current.batchUndoing = false;
        }
      }
    } catch (error) {
      if (handedOffToBatch) {
        locksRef.current.batchUndoing = false;
      }
      if (locksRef.current.contextGeneration === expectedContextGen) {
        const errText = toUserFriendlyErrorMessage(error, '撤销失败');
        dispatch({ type: 'SET_UNDO_CONFLICT_BUSY', busy: false, errorMessage: errText });
        latestRef.current.options.onWriteFeedback({
          type: 'error',
          text: errText,
        });
      }
    } finally {
      if (!releasedSelfLock) {
        if (turnKey) {
          locksRef.current.inFlightTurnKeys.delete(turnKey);
        }
        releaseBusyLock();
        releaseExecutionLock(target.executionId);
      }
    }
  }, [acquireExecutionLock, releaseExecutionLock, runOrderedLifoBatch]);

  const resetTransientState = useCallback(() => {
    locksRef.current.contextGeneration += 1;
    dispatch({ type: 'RESET_TRANSIENT' });
  }, []);

  return {
    pendingRuns: state.pendingRuns,
    pendingApprovalDraftsByRunId,
    conflictByRunId: state.conflictByRunId,
    undoQueue: state.undoQueue,
    latestUndoableAction: state.undoQueue[0] ?? null,
    pendingUndoConflict: state.pendingUndoConflict,
    busyRunIds: state.busyRunIds,
    busyExecutionIds: state.busyExecutionIds,
    batchUndoing: state.batchUndoing,
    getPendingRunById: (runId: string) =>
      latestRef.current.state.pendingRuns.find((item) => item.runId === runId),
    acquireRunLock,
    releaseRunLock,
    setPendingRuns,
    upsertPendingRun,
    removePendingRun,
    isIncognitoPendingRun,
    cleanupIncognitoPendingRuns,
    setRunConflict,
    clearRunConflict,
    clearRunDraft,
    handlePendingApprovalSelectionChange,
    handlePendingApprovalEditsChange,
    handleRejectAgentRun,
    handleRefreshAgentConflict,
    enqueueUndoableActions,
    handleUndoExecution,
    handleUndoMultipleExecutions,
    handleUndoLatestAgentAction,
    confirmForceUndo,
    cancelForceUndo,
    skipConflictAndContinueBatch,
    resetTransientState,
  };
}

export type AgentApprovalAndUndoStore = ReturnType<typeof useAgentApprovalAndUndo>;
