import type {
  AIActionExecution,
  AIChatBlock,
  AIChatMessage,
  AIClarificationState,
  AIToolCallTrace,
} from '../../../types/ai';
import type { AgentPendingRunSummary } from '../../../types/aiAgent';

/**
 * 会话级活跃运行保活注册表（模块级单例，按 sessionId 索引）。
 * 解决切主导航或关闭重建 AI 抽屉后丢失实时流与「停止生成」按钮的问题（STR-17 / STR-18）。
 */

export interface ActiveAgentRunSnapshot {
  text: string;
  thinking: string;
  steps: AIToolCallTrace[];
  statusText: string;
  blocks: AIChatBlock[];
  replacedFinalReply?: boolean;
  updatedAtMs: number;
}

export interface ActiveAgentRunUndoableAction {
  id: string;
  kind: 'agent-undo-token';
  label: string;
  executionId: string;
  toolName: string;
  undoToken: string;
  executedAt: string;
}

export interface ActiveAgentRunCompletion {
  assistantMessage?: AIChatMessage;
  status?: 'complete' | 'failed';
  text?: string;
  blocks?: AIChatBlock[];
  durationMs?: number;
  errorMessage?: string;
  pendingRun?: AgentPendingRunSummary;
  clearPendingRunId?: string;
  clarification?: AIClarificationState;
  executions?: AIActionExecution[];
  undoableActions?: ActiveAgentRunUndoableAction[];
}

export interface ActiveAgentRunEntry {
  sessionId: string;
  runId: string;
  assistantMessageId?: string;
  ownerSurfaceId: string;
  startedAtMs: number;
  isIncognito: boolean;
  isCancelling: boolean;
  cancelFn: () => void | Promise<void>;
  snapshot: ActiveAgentRunSnapshot;
  completion?: ActiveAgentRunCompletion;
}

export type ActiveRunEventType = 'registered' | 'updated' | 'completed';

export type ActiveRunListener = (
  entry: ActiveAgentRunEntry,
  event: ActiveRunEventType,
) => void;

export interface RegisterActiveRunInput {
  sessionId: string;
  runId: string;
  assistantMessageId?: string;
  ownerSurfaceId: string;
  startedAtMs?: number;
  isIncognito: boolean;
  cancelFn: () => void | Promise<void>;
  initialSnapshot?: Partial<ActiveAgentRunSnapshot>;
}

interface ActiveRunBucket {
  entry?: ActiveAgentRunEntry;
  subscribers: Set<ActiveRunListener>;
}

const bucketsBySession = new Map<string, ActiveRunBucket>();

const cloneEntry = (entry: ActiveAgentRunEntry): ActiveAgentRunEntry => ({
  ...entry,
  snapshot: {
    ...entry.snapshot,
    steps: [...entry.snapshot.steps],
    blocks: [...entry.snapshot.blocks],
  },
  ...(entry.completion
    ? {
        completion: {
          ...entry.completion,
          ...(entry.completion.blocks ? { blocks: [...entry.completion.blocks] } : {}),
          ...(entry.completion.executions ? { executions: [...entry.completion.executions] } : {}),
          ...(entry.completion.undoableActions
            ? { undoableActions: [...entry.completion.undoableActions] }
            : {}),
        },
      }
    : {}),
});

const getOrCreateBucket = (sessionId: string): ActiveRunBucket => {
  let bucket = bucketsBySession.get(sessionId);
  if (!bucket) {
    bucket = { subscribers: new Set<ActiveRunListener>() };
    bucketsBySession.set(sessionId, bucket);
  }
  return bucket;
};

const cleanupBucketIfEmpty = (sessionId: string): void => {
  const bucket = bucketsBySession.get(sessionId);
  if (bucket && !bucket.entry && bucket.subscribers.size === 0) {
    bucketsBySession.delete(sessionId);
  }
};

const notifySubscribers = (
  bucket: ActiveRunBucket,
  entry: ActiveAgentRunEntry,
  event: ActiveRunEventType,
): void => {
  if (bucket.subscribers.size === 0) {
    return;
  }
  const payload = cloneEntry(entry);
  for (const listener of Array.from(bucket.subscribers)) {
    try {
      listener(payload, event);
    } catch {
      // 单个界面订阅者异常不阻断其他订阅者与后台流保活
    }
  }
};

export const registerActiveRun = (input: RegisterActiveRunInput): ActiveAgentRunEntry => {
  const sid = input.sessionId.trim();
  const startedAtMs = input.startedAtMs ?? Date.now();
  const entry: ActiveAgentRunEntry = {
    sessionId: sid,
    runId: input.runId,
    ...(input.assistantMessageId ? { assistantMessageId: input.assistantMessageId } : {}),
    ownerSurfaceId: input.ownerSurfaceId,
    startedAtMs,
    isIncognito: input.isIncognito,
    isCancelling: false,
    cancelFn: input.cancelFn,
    snapshot: {
      text: input.initialSnapshot?.text ?? '',
      thinking: input.initialSnapshot?.thinking ?? '',
      steps: input.initialSnapshot?.steps ? [...input.initialSnapshot.steps] : [],
      statusText: input.initialSnapshot?.statusText ?? '',
      blocks: input.initialSnapshot?.blocks ? [...input.initialSnapshot.blocks] : [],
      updatedAtMs: input.initialSnapshot?.updatedAtMs ?? startedAtMs,
    },
  };

  if (!sid) {
    return cloneEntry(entry);
  }

  const bucket = getOrCreateBucket(sid);
  bucket.entry = entry;
  notifySubscribers(bucket, entry, 'registered');
  return cloneEntry(entry);
};

export const updateActiveRunSnapshot = (
  sessionId: string,
  patch: Partial<ActiveAgentRunSnapshot>,
  expectedRunId?: string,
): ActiveAgentRunEntry | undefined => {
  const sid = sessionId.trim();
  if (!sid) {
    return undefined;
  }
  const bucket = bucketsBySession.get(sid);
  if (!bucket?.entry) {
    return undefined;
  }
  if (expectedRunId && bucket.entry.runId !== expectedRunId) {
    return undefined;
  }

  const nextEntry: ActiveAgentRunEntry = {
    ...bucket.entry,
    snapshot: {
      text: patch.text !== undefined ? patch.text : bucket.entry.snapshot.text,
      thinking: patch.thinking !== undefined ? patch.thinking : bucket.entry.snapshot.thinking,
      steps: patch.steps !== undefined ? [...patch.steps] : bucket.entry.snapshot.steps,
      statusText: patch.statusText !== undefined ? patch.statusText : bucket.entry.snapshot.statusText,
      blocks: patch.blocks !== undefined ? [...patch.blocks] : bucket.entry.snapshot.blocks,
      replacedFinalReply:
        'replacedFinalReply' in patch
          ? patch.replacedFinalReply
          : bucket.entry.snapshot.replacedFinalReply,
      updatedAtMs: patch.updatedAtMs ?? Date.now(),
    },
  };
  bucket.entry = nextEntry;
  notifySubscribers(bucket, nextEntry, 'updated');
  return cloneEntry(nextEntry);
};

export const transferActiveRunOwner = (
  sessionId: string,
  nextOwnerSurfaceId: string,
  expectedRunId?: string,
): ActiveAgentRunEntry | undefined => {
  const sid = sessionId.trim();
  const oid = nextOwnerSurfaceId.trim();
  if (!sid || !oid) {
    return undefined;
  }
  const bucket = bucketsBySession.get(sid);
  if (!bucket?.entry) {
    return undefined;
  }
  if (expectedRunId && bucket.entry.runId !== expectedRunId) {
    return undefined;
  }
  const nextEntry: ActiveAgentRunEntry = {
    ...bucket.entry,
    ownerSurfaceId: oid,
  };
  bucket.entry = nextEntry;
  notifySubscribers(bucket, nextEntry, 'updated');
  return cloneEntry(nextEntry);
};

export const attachRunSubscriber = (
  sessionId: string,
  listener: ActiveRunListener,
  options?: { replayCurrent?: boolean },
): (() => void) => {
  const sid = sessionId.trim();
  if (!sid) {
    return () => {};
  }
  const bucket = getOrCreateBucket(sid);
  bucket.subscribers.add(listener);
  if (options?.replayCurrent && bucket.entry) {
    try {
      listener(cloneEntry(bucket.entry), 'updated');
    } catch {
      // 忽略单次重放异常
    }
  }
  return () => {
    detachRunSubscriber(sid, listener);
  };
};

export const detachRunSubscriber = (
  sessionId: string,
  listener: ActiveRunListener,
): void => {
  const sid = sessionId.trim();
  if (!sid) {
    return;
  }
  const bucket = bucketsBySession.get(sid);
  if (!bucket) {
    return;
  }
  bucket.subscribers.delete(listener);
  cleanupBucketIfEmpty(sid);
};

export const hasActiveRunSubscribers = (sessionId: string): boolean => {
  const sid = sessionId.trim();
  if (!sid) {
    return false;
  }
  const bucket = bucketsBySession.get(sid);
  return Boolean(bucket && bucket.subscribers.size > 0);
};

export const completeActiveRun = (
  sessionId: string,
  expectedRunId?: string,
  completion?: ActiveAgentRunCompletion,
): boolean => {
  const sid = sessionId.trim();
  if (!sid) {
    return false;
  }
  const bucket = bucketsBySession.get(sid);
  if (!bucket?.entry) {
    return false;
  }
  if (expectedRunId && bucket.entry.runId !== expectedRunId) {
    return false;
  }
  const finishedEntry: ActiveAgentRunEntry = completion
    ? { ...bucket.entry, completion }
    : bucket.entry;
  bucket.entry = undefined;
  notifySubscribers(bucket, finishedEntry, 'completed');
  cleanupBucketIfEmpty(sid);
  return true;
};

export const getActiveRun = (sessionId: string): ActiveAgentRunEntry | undefined => {
  const sid = sessionId.trim();
  if (!sid) {
    return undefined;
  }
  const entry = bucketsBySession.get(sid)?.entry;
  return entry ? cloneEntry(entry) : undefined;
};

export const cancelActiveRun = async (
  sessionId: string,
  expectedRunId?: string,
): Promise<boolean> => {
  const sid = sessionId.trim();
  if (!sid) {
    return false;
  }
  const bucket = bucketsBySession.get(sid);
  if (!bucket?.entry) {
    return false;
  }
  if (expectedRunId && bucket.entry.runId !== expectedRunId) {
    return false;
  }
  if (!bucket.entry.isCancelling) {
    bucket.entry = {
      ...bucket.entry,
      isCancelling: true,
    };
    notifySubscribers(bucket, bucket.entry, 'updated');
  }
  await bucket.entry.cancelFn();
  return true;
};

export const listActiveSessionIds = (): string[] => {
  const ids: string[] = [];
  for (const [sid, bucket] of bucketsBySession.entries()) {
    if (bucket.entry) {
      ids.push(sid);
    }
  }
  return ids;
};

export const resetActiveRunRegistryForTests = (): void => {
  bucketsBySession.clear();
};
