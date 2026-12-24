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
import { toUserFriendlyErrorMessage } from '../../../shared/ai/userFacingCopy';
import type { AIActionExecution } from '../../../types/ai';
import type { AgentPendingRunSummary } from '../../../types/aiAgent';
import type { AIAssistantUndoableAgentAction } from '../utils/aiAssistantPageHelpers';

const EMPTY_PENDING_APPROVAL_DRAFTS: Readonly<Record<string, AgentPendingApprovalDraftState>> = {};
const MAX_UNDO_QUEUE_SIZE = 10;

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
}

export interface UseAgentApprovalAndUndoOptions {
  activeSessionId: string;
  incognito: boolean;
  isSurfaceActive: boolean;
  findExecutionById: (executionId: string) => AIActionExecution | undefined;
  isExecutionPersisted?: (executionId: string) => boolean;
  onExecutionUndone: (execution: AIActionExecution, persisted: boolean) => void;
  onWriteFeedback: (feedback: { type: 'success' | 'error'; text: string } | null) => void;
  onMemoryChanged?: () => void;
}

interface ApprovalAndUndoState {
  pendingRuns: AgentPendingRunSummary[];
  draftByRunId: Record<string, AgentPendingApprovalDraftState>;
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

const pruneDraftsForActiveRuns = (
  runs: AgentPendingRunSummary[],
  drafts: Record<string, AgentPendingApprovalDraftState>,
): Record<string, AgentPendingApprovalDraftState> => {
  const activeRunIds = new Set(
    runs.filter((run) => run.status === 'awaiting_approval').map((run) => run.runId),
  );
  const keys = Object.keys(drafts);
  if (keys.every((runId) => activeRunIds.has(runId))) {
    return drafts;
  }
  const next: Record<string, AgentPendingApprovalDraftState> = {};
  for (const runId of keys) {
    if (activeRunIds.has(runId)) {
      next[runId] = drafts[runId]!;
    }
  }
  return next;
};

const approvalAndUndoReducer = (
  state: ApprovalAndUndoState,
  action: ApprovalAndUndoAction,
): ApprovalAndUndoState => {
  switch (action.type) {
    case 'SET_PENDING_RUNS':
      return {
        ...state,
        pendingRuns: action.runs,
        draftByRunId: pruneDraftsForActiveRuns(action.runs, state.draftByRunId),
      };
    case 'UPSERT_PENDING_RUN': {
      const exists = state.pendingRuns.some((item) => item.runId === action.run.runId);
      const nextRuns = exists
        ? state.pendingRuns.map((item) => (item.runId === action.run.runId ? action.run : item))
        : [action.run, ...state.pendingRuns];
      return {
        ...state,
        pendingRuns: nextRuns,
        draftByRunId: pruneDraftsForActiveRuns(nextRuns, state.draftByRunId),
      };
    }
    case 'REMOVE_PENDING_RUN': {
      const nextRuns = state.pendingRuns.filter((item) => item.runId !== action.runId);
      const nextDrafts = { ...state.draftByRunId };
      delete nextDrafts[action.runId];
      const nextConflicts = { ...state.conflictByRunId };
      delete nextConflicts[action.runId];
      return {
        ...state,
        pendingRuns: nextRuns,
        draftByRunId: nextDrafts,
        conflictByRunId: nextConflicts,
      };
    }
    case 'SET_DRAFT_SELECTION':
      return {
        ...state,
        draftByRunId: {
          ...state.draftByRunId,
          [action.runId]: {
            selectedToolCallIds: action.nextIds,
            editedValuesByToolCallId: state.draftByRunId[action.runId]?.editedValuesByToolCallId ?? {},
          },
        },
      };
    case 'SET_DRAFT_EDITS': {
      const fallbackIds =
        state.pendingRuns
          .find((run) => run.runId === action.runId)
          ?.pendingActions.map((item) => item.toolCallId) ?? [];
      return {
        ...state,
        draftByRunId: {
          ...state.draftByRunId,
          [action.runId]: {
            selectedToolCallIds: state.draftByRunId[action.runId]?.selectedToolCallIds ?? fallbackIds,
            editedValuesByToolCallId: action.nextEditedValues,
          },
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

  const locksRef = useRef({
    inFlightRunIds: new Set<string>(),
    inFlightExecutionIds: new Set<string>(),
    inFlightBatchExecutionIds: new Set<string>(),
    inFlightTurnKeys: new Set<string>(),
    batchUndoing: false,
    incognitoPendingRunIds: new Set<string>(),
    pendingLoadSeq: 0,
  });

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

  const acquireRunLock = useCallback((runId: string): boolean => {
    if (locksRef.current.inFlightRunIds.has(runId)) {
      return false;
    }
    locksRef.current.inFlightRunIds.add(runId);
    dispatch({ type: 'SET_RUN_BUSY', runId, busy: true });
    return true;
  }, []);

  const releaseRunLock = useCallback((runId: string) => {
    if (!locksRef.current.inFlightRunIds.has(runId)) {
      return;
    }
    locksRef.current.inFlightRunIds.delete(runId);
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
    if (effectiveIncognito) {
      if (!curOpts.incognito) {
        void rejectAgentRun({ runId: run.runId }).catch(() => undefined);
        return;
      }
      locksRef.current.incognitoPendingRunIds.add(run.runId);
    } else if (curOpts.incognito) {
      return;
    }
    dispatch({ type: 'UPSERT_PENDING_RUN', run });
  }, []);

  const removePendingRun = useCallback((runId: string) => {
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
    if (!acquireRunLock(runId)) {
      return;
    }
    try {
      const res = await rejectAgentRun({ runId });
      removePendingRun(runId);
      if (res.ok) {
        latestRef.current.options.onWriteFeedback({
          type: 'success',
          text: '已拒绝并取消该待确认操作',
        });
      } else {
        latestRef.current.options.onWriteFeedback({
          type: 'error',
          text: toUserFriendlyErrorMessage(res.message, '取消待确认操作失败'),
        });
      }
    } catch (error) {
      latestRef.current.options.onWriteFeedback({
        type: 'error',
        text: toUserFriendlyErrorMessage(error, '取消待确认操作失败'),
      });
    } finally {
      releaseRunLock(runId);
    }
  }, [acquireRunLock, releaseRunLock, removePendingRun]);

  const handleRefreshAgentConflict = useCallback(async (runId: string) => {
    if (!acquireRunLock(runId)) {
      return;
    }
    try {
      const res = await refreshPendingAgentRun({ runId });
      if (res.ok && res.pendingRun) {
        dispatch({ type: 'UPSERT_PENDING_RUN', run: res.pendingRun });
        dispatch({ type: 'CLEAR_CONFLICT', runId });
        latestRef.current.options.onWriteFeedback({
          type: 'success',
          text: '已重新加载最新状态，可再次确认',
        });
        return;
      }

      const failureMessage = toUserFriendlyErrorMessage(
        res.message,
        '刷新最新状态失败，请稍后重试',
      );
      dispatch({ type: 'SET_CONFLICT', runId, message: failureMessage });
      latestRef.current.options.onWriteFeedback({ type: 'error', text: failureMessage });
    } catch (error) {
      const failureMessage = toUserFriendlyErrorMessage(error, '刷新最新状态失败');
      dispatch({ type: 'SET_CONFLICT', runId, message: failureMessage });
      latestRef.current.options.onWriteFeedback({ type: 'error', text: failureMessage });
    } finally {
      releaseRunLock(runId);
    }
  }, [acquireRunLock, releaseRunLock]);

  const enqueueUndoableActions = useCallback((actions: AIAssistantUndoableAgentAction[]) => {
    dispatch({ type: 'ENQUEUE_UNDO_ACTIONS', actions });
  }, []);

  const executeSingleUndo = useCallback(async (
    executionId: string,
    opts: { withinBatch: boolean },
  ): Promise<UndoExecutionOutcome> => {
    const cur = latestRef.current;
    const execution = cur.options.findExecutionById(executionId);
    if (!execution || execution.undoneAt) {
      return 'skipped';
    }
    const turnKey = resolveExecutionTurnKey(execution);
    if (!opts.withinBatch) {
      if (
        locksRef.current.batchUndoing
        || locksRef.current.inFlightBatchExecutionIds.has(executionId)
        || (turnKey && locksRef.current.inFlightTurnKeys.has(turnKey))
      ) {
        return 'skipped';
      }
    }
    if (!acquireExecutionLock(executionId)) {
      return 'skipped';
    }
    if (!opts.withinBatch && turnKey) {
      locksRef.current.inFlightTurnKeys.add(turnKey);
    }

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
        dispatch({
          type: 'SET_UNDO_CONFLICT',
          conflict: {
            executionId,
            execution,
            undoToken: agentUndoPayload.undoToken,
            toolName: undoToolName,
            summary: execution.resultSummary,
            message:
              undoRes.conflictMessage
              || undoRes.message
              || '这条记录在助手修改后你又手动编辑过，继续撤销会覆盖你的最新修改。',
            busy: false,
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
      const persist = latestRef.current.options.isExecutionPersisted
        ? latestRef.current.options.isExecutionPersisted(executionId)
        : !latestRef.current.options.incognito;
      if (persist) {
        await aiChatRepository.saveExecution(undone);
      }
      latestRef.current.options.onExecutionUndone(undone, persist);
      dispatch({ type: 'REMOVE_UNDO_ACTION', executionId });
      latestRef.current.options.onWriteFeedback({
        type: 'success',
        text: undoRes.message || '已撤销该动作',
      });
      if (persist) {
        latestRef.current.options.onMemoryChanged?.();
      }
      return 'undone';
    } catch (error) {
      latestRef.current.options.onWriteFeedback({
        type: 'error',
        text: toUserFriendlyErrorMessage(error, '撤销失败'),
      });
      return 'failed';
    } finally {
      if (!opts.withinBatch && turnKey) {
        locksRef.current.inFlightTurnKeys.delete(turnKey);
      }
      releaseExecutionLock(executionId);
    }
  }, [acquireExecutionLock, releaseExecutionLock]);

  const handleUndoExecution = useCallback(
    (executionId: string): Promise<UndoExecutionOutcome> =>
      executeSingleUndo(executionId, { withinBatch: false }),
    [executeSingleUndo],
  );

  const handleUndoMultipleExecutions = useCallback(async (executionIds: string[]): Promise<void> => {
    if (executionIds.length === 0) {
      return;
    }
    const seen = new Set<string>();
    const orderedLifo: string[] = [];
    for (let index = executionIds.length - 1; index >= 0; index -= 1) {
      const id = executionIds[index];
      if (!id || seen.has(id)) {
        continue;
      }
      seen.add(id);
      orderedLifo.push(id);
    }
    if (orderedLifo.length === 0) {
      return;
    }

    // 同步组级互斥锁：整轮 LIFO 批量撤销期间禁止二次重入，也禁止同卡/同轮单条撤销插队破坏逆序回滚。
    if (locksRef.current.batchUndoing) {
      return;
    }
    const batchTurnKeys = new Set<string>();
    for (const id of orderedLifo) {
      if (
        locksRef.current.inFlightExecutionIds.has(id)
        || locksRef.current.inFlightBatchExecutionIds.has(id)
      ) {
        return;
      }
      const exec = latestRef.current.options.findExecutionById(id);
      const turnKey = resolveExecutionTurnKey(exec);
      if (turnKey) {
        if (locksRef.current.inFlightTurnKeys.has(turnKey)) {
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

    try {
      for (const executionId of orderedLifo) {
        const outcome = await executeSingleUndo(executionId, { withinBatch: true });
        if (outcome === 'conflict') {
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

  const handleUndoLatestAgentAction = useCallback(async () => {
    const topAction = latestRef.current.state.undoQueue[0];
    if (!topAction || topAction.kind !== 'agent-undo-token') {
      return;
    }
    await handleUndoExecution(topAction.executionId);
  }, [handleUndoExecution]);

  const cancelForceUndo = useCallback(() => {
    if (latestRef.current.state.pendingUndoConflict?.busy) {
      return;
    }
    dispatch({ type: 'SET_UNDO_CONFLICT', conflict: null });
  }, []);

  const confirmForceUndo = useCallback(async () => {
    const target = latestRef.current.state.pendingUndoConflict;
    if (!target || target.busy || locksRef.current.batchUndoing) {
      return;
    }
    const turnKey = resolveExecutionTurnKey(target.execution);
    if (turnKey && locksRef.current.inFlightTurnKeys.has(turnKey)) {
      return;
    }
    if (!acquireExecutionLock(target.executionId)) {
      return;
    }
    if (turnKey) {
      locksRef.current.inFlightTurnKeys.add(turnKey);
    }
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
      const persist = latestRef.current.options.isExecutionPersisted
        ? latestRef.current.options.isExecutionPersisted(target.executionId)
        : !latestRef.current.options.incognito;
      if (persist) {
        await aiChatRepository.saveExecution(undone);
      }
      latestRef.current.options.onExecutionUndone(undone, persist);
      dispatch({ type: 'REMOVE_UNDO_ACTION', executionId: target.executionId });
      dispatch({ type: 'SET_UNDO_CONFLICT', conflict: null });
      latestRef.current.options.onWriteFeedback({
        type: 'success',
        text: undoRes.message || '已强制撤销并还原该动作',
      });
      if (persist) {
        latestRef.current.options.onMemoryChanged?.();
      }
    } catch (error) {
      const errText = toUserFriendlyErrorMessage(error, '撤销失败');
      dispatch({ type: 'SET_UNDO_CONFLICT_BUSY', busy: false, errorMessage: errText });
      latestRef.current.options.onWriteFeedback({
        type: 'error',
        text: errText,
      });
    } finally {
      if (turnKey) {
        locksRef.current.inFlightTurnKeys.delete(turnKey);
      }
      releaseExecutionLock(target.executionId);
    }
  }, [acquireExecutionLock, releaseExecutionLock]);

  const resetTransientState = useCallback(() => {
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
    resetTransientState,
  };
}

export type AgentApprovalAndUndoStore = ReturnType<typeof useAgentApprovalAndUndo>;
