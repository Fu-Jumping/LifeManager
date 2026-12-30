import {
  EXTERNAL_CLIENT_META,
  type DirtyRendererStateReport,
  type ExternalAgentLeaseState,
  type ExternalClientId,
} from '../shared/externalAgentTypes';

/**
 * 构建默认空闲态外部写租约状态镜像。
 */
export const createInitialExternalAgentLeaseState = (): ExternalAgentLeaseState => ({
  mode: 'idle',
  leaseId: null,
  batchId: null,
  clientId: null,
  clientDisplayName: null,
  currentActionSummary: null,
  startedAt: null,
  lastHeartbeatAt: null,
  expiresAt: null,
  readCountActive: 0,
  deferredFocusCount: 0,
  deferredFocusItems: [],
  dirtySourceIds: [],
  lastError: null,
});

const DEFAULT_DIRTY_OWNER_TOKEN = '__default__';

const DIRTY_SOURCE_LABELS: Record<string, string> = {
  'notes-editor': '本地笔记',
  'journal-library-editor': '日记库',
  'daily-summary-journal': '今日记录',
  'settings-center': '设置中心',
  'weekly-review': '每周回顾',
  'sleep-health': '睡眠记录',
};

let leaseState: ExternalAgentLeaseState = createInitialExternalAgentLeaseState();
export interface ExternalForceUndoParticipant {
  /** 在调用 externalAgentUndoBatch(batchId, { force: true }) 前调用：暂停未发出的防抖定时器并有界等待已在途写盘落定（不提前丢弃草稿）。 */
  prepareBeforeForceUndo: () => Promise<void> | void;
  /** 在 externalAgentUndoBatch(batchId, { force: true }) 结束后调用：成功时释放拦截态/兜底重载，失败时恢复被暂停的草稿防抖保存。 */
  finishAfterForceUndo?: (succeeded: boolean) => Promise<void> | void;
}

const leaseListeners = new Set<(state: ExternalAgentLeaseState) => void>();
const dirtySources = new Map<string, Map<string, string | undefined>>();
const inflightRendererFlushes = new Map<string, Set<Promise<void>>>();
const forceUndoParticipants = new Map<string, ExternalForceUndoParticipant>();
let inflightQuitFlushUnsubscribe: (() => void) | null = null;

const normalizeDirtyOwnerToken = (ownerToken?: string): string =>
  ownerToken?.trim() || DEFAULT_DIRTY_OWNER_TOKEN;

const cloneLeaseState = (state: ExternalAgentLeaseState): ExternalAgentLeaseState => ({
  ...state,
  deferredFocusItems: state.deferredFocusItems ? [...state.deferredFocusItems] : [],
  dirtySourceIds: state.dirtySourceIds ? [...state.dirtySourceIds] : [],
});

const buildDirtyReport = (): DirtyRendererStateReport => ({
  dirtySourceIds: [...dirtySources.keys()],
  isDirty: dirtySources.size > 0,
  updatedAt: new Date().toISOString(),
});

const pushDirtyReportToMain = (report: DirtyRendererStateReport): void => {
  if (typeof window === 'undefined') {
    return;
  }

  try {
    const promise = window.electronAPI?.externalAgentReportDirtyState?.(report);
    if (promise && typeof promise.catch === 'function') {
      void promise.catch(() => undefined);
    }
  } catch {
    // 忽略测试环境或非桌面端缺少 IPC 时的上报失败
  }
};

/**
 * 获取当前渲染层缓存的外部写租约状态镜像。
 */
export const getExternalAgentLeaseState = (): ExternalAgentLeaseState => cloneLeaseState(leaseState);

/**
 * 更新渲染层外部写租约状态镜像并通知所有订阅者。
 */
export const setExternalAgentLeaseState = (
  nextState: ExternalAgentLeaseState,
): ExternalAgentLeaseState => {
  leaseState = cloneLeaseState(nextState);
  const snapshot = cloneLeaseState(leaseState);
  for (const listener of leaseListeners) {
    listener(snapshot);
  }
  return snapshot;
};

/**
 * 订阅渲染层外部写租约状态变化。
 */
export const subscribeExternalAgentLeaseState = (
  listener: (state: ExternalAgentLeaseState) => void,
): (() => void) => {
  leaseListeners.add(listener);
  return () => {
    leaseListeners.delete(listener);
  };
};

/**
 * 标记渲染层存在未保存草稿，并同步通知主进程。
 * 支持可选 ownerToken 按组件实例持有脏标记，避免卸载与新挂载实例相互覆盖。
 */
export const markRendererDirty = (
  sourceId: string,
  label?: string,
  ownerToken?: string,
): DirtyRendererStateReport => {
  const normalizedId = sourceId.trim();
  if (normalizedId) {
    let owners = dirtySources.get(normalizedId);
    if (!owners) {
      owners = new Map<string, string | undefined>();
      dirtySources.set(normalizedId, owners);
    }
    owners.set(normalizeDirtyOwnerToken(ownerToken), label?.trim() || undefined);
  }
  const report = buildDirtyReport();
  pushDirtyReportToMain(report);
  return report;
};

/**
 * 清除渲染层指定草稿脏标记（传入 ownerToken 时仅释放该实例持有），并同步通知主进程。
 */
export const clearRendererDirty = (
  sourceId: string,
  ownerToken?: string,
): DirtyRendererStateReport => {
  const normalizedId = sourceId.trim();
  let removed = false;
  if (normalizedId) {
    const owners = dirtySources.get(normalizedId);
    if (owners) {
      removed = owners.delete(normalizeDirtyOwnerToken(ownerToken));
      if (owners.size === 0) {
        dirtySources.delete(normalizedId);
      }
    }
  }
  const report = buildDirtyReport();
  if (removed) {
    pushDirtyReportToMain(report);
  }
  return report;
};

/**
 * 解析脏草稿来源 ID 对应的面向用户的中文名称。
 */
export const resolveDirtySourceLabel = (sourceId: string): string => {
  const normalizedId = sourceId.trim();
  if (!normalizedId) {
    return sourceId;
  }
  const owners = dirtySources.get(normalizedId);
  if (owners) {
    for (const label of owners.values()) {
      if (label && label.trim()) {
        return label.trim();
      }
    }
  }
  return DIRTY_SOURCE_LABELS[normalizedId] ?? normalizedId;
};

/**
 * 读取当前渲染层脏草稿状态报告。
 */
export const getDirtyRendererState = (): DirtyRendererStateReport => buildDirtyReport();

/**
 * 等待所有已注册的跨组件卸载在途存盘（如离开笔记/日记页时发起的写盘）完成。
 */
export const waitForInflightRendererFlushes = async (): Promise<void> => {
  while (true) {
    const pending: Promise<void>[] = [];
    for (const bucket of inflightRendererFlushes.values()) {
      for (const promise of bucket) {
        pending.push(promise);
      }
    }
    if (pending.length === 0) {
      break;
    }
    await Promise.allSettled(pending);
  }
};

const syncInflightQuitFlushSubscription = (): void => {
  if (inflightRendererFlushes.size > 0) {
    if (!inflightQuitFlushUnsubscribe && typeof window !== 'undefined') {
      const register = window.electronAPI?.onBeforeQuitFlush;
      if (typeof register === 'function') {
        inflightQuitFlushUnsubscribe = register(() => waitForInflightRendererFlushes());
      }
    }
    return;
  }

  if (inflightQuitFlushUnsubscribe) {
    const unsubscribe = inflightQuitFlushUnsubscribe;
    inflightQuitFlushUnsubscribe = null;
    try {
      unsubscribe();
    } catch {
      // 忽略测试环境清理订阅时的瞬时异常
    }
  }
};

/**
 * 登记组件卸载期间仍在进行的保存 Promise，确保应用关闭前等待其落盘完成。
 */
export const trackInflightRendererFlush = <T>(
  sourceId: string,
  promise: Promise<T>,
): Promise<T> => {
  const normalizedId = sourceId.trim() || 'default';
  let bucket = inflightRendererFlushes.get(normalizedId);
  if (!bucket) {
    bucket = new Set();
    inflightRendererFlushes.set(normalizedId, bucket);
  }
  const trackedPromise = promise.then(
    () => undefined,
    () => undefined,
  );
  bucket.add(trackedPromise);
  syncInflightQuitFlushSubscription();

  void trackedPromise.finally(() => {
    const currentBucket = inflightRendererFlushes.get(normalizedId);
    if (currentBucket) {
      currentBucket.delete(trackedPromise);
      if (currentBucket.size === 0) {
        inflightRendererFlushes.delete(normalizedId);
      }
    }
    syncInflightQuitFlushSubscription();
  });

  return promise;
};

/**
 * 读取当前在途卸载存盘任务数（供测试与诊断使用）。
 */
export const getInflightRendererFlushCount = (): number => {
  let count = 0;
  for (const bucket of inflightRendererFlushes.values()) {
    count += bucket.size;
  }
  return count;
};

/**
 * 判断当前是否处于外部写租约或回滚期间，需拦截渲染层本地写入。
 */
export const isExternalAgentWriteBlocked = (): boolean =>
  leaseState.mode === 'active_write_lease' || leaseState.mode === 'rolling_back';

const resolveClientDisplayLabel = (state: ExternalAgentLeaseState): string | null => {
  const directName = state.clientDisplayName?.trim();
  if (directName) {
    return directName;
  }
  if (state.clientId && Object.prototype.hasOwnProperty.call(EXTERNAL_CLIENT_META, state.clientId)) {
    return EXTERNAL_CLIENT_META[state.clientId as ExternalClientId].displayName;
  }
  return state.clientId?.trim() || null;
};

/**
 * 生成面向用户的中文观战模式写拦截提示。
 */
export const getExternalAgentWriteBlockedMessage = (): string => {
  if (leaseState.mode === 'rolling_back') {
    return '当前正在撤销并还原外部 AI 协同修改（只读观战模式），请稍候再试。';
  }
  const clientLabel = resolveClientDisplayLabel(leaseState);
  if (clientLabel) {
    return `当前处于只读观战模式（${clientLabel} 正在协同整理记录），暂不支持本地修改，可点击顶部横幅「一键强制收回并还原」。`;
  }
  return '当前处于只读观战模式，外部 AI 正在协同整理记录，暂不支持本地修改，可点击顶部横幅「一键强制收回并还原」。';
};

/**
 * 主动向主进程同步一次当前渲染层脏草稿状态并等待 IPC 送达，
 * 避免键入后极短时间点击「一键撤销」时主进程尚未收到脏标记。
 */
export const syncDirtyRendererStateNow = async (): Promise<DirtyRendererStateReport> => {
  const report = buildDirtyReport();
  if (typeof window === 'undefined') {
    return report;
  }
  try {
    await window.electronAPI?.externalAgentReportDirtyState?.(report);
  } catch {
    // 忽略测试环境或非桌面端缺少 IPC 时的上报失败
  }
  return report;
};

/**
 * 注册强制撤销事务参与者（各编辑器钩子），用于在强制撤销前暂停定时器并等待在途写盘完成，
 * 并在撤销结束后清理或恢复草稿。
 */
export const registerExternalForceUndoParticipant = (
  id: string,
  participant: ExternalForceUndoParticipant,
): (() => void) => {
  const normalizedId = id.trim() || 'default';
  forceUndoParticipants.set(normalizedId, participant);
  return () => {
    if (forceUndoParticipants.get(normalizedId) === participant) {
      forceUndoParticipants.delete(normalizedId);
    }
  };
};

const awaitWithTimeout = async (promise: Promise<unknown>, timeoutMs: number): Promise<void> => {
  if (timeoutMs <= 0) {
    await promise;
    return;
  }
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    await Promise.race([
      promise,
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== null) {
      clearTimeout(timer);
    }
  }
};

/**
 * 包装一次“覆盖并强制撤销”操作：
 * 1) 并行通知所有已注册编辑器暂停防抖定时器并有界等待在途写盘落定（含卸载在途写盘）；
 * 2) 执行 action()（调用 externalAgentUndoBatch(batchId, { force: true })）；
 * 3) 按 action() 返回结果通知各参与者成功收尾或失败恢复草稿。
 */
export const runWithForceExternalUndoTransaction = async <
  T extends { ok?: boolean } | null | undefined,
>(
  action: () => Promise<T>,
  timeoutMs = 5_000,
): Promise<T> => {
  const participants = Array.from(forceUndoParticipants.values());
  const prepareTasks = participants.map((participant) =>
    Promise.resolve()
      .then(() => participant.prepareBeforeForceUndo())
      .catch(() => undefined),
  );
  prepareTasks.push(waitForInflightRendererFlushes().catch(() => undefined));
  await awaitWithTimeout(Promise.allSettled(prepareTasks), timeoutMs);

  let succeeded = false;
  try {
    const result = await action();
    succeeded = Boolean(result && result.ok === true);
    return result;
  } finally {
    const finishTasks = participants.map((participant) =>
      Promise.resolve()
        .then(() => participant.finishAfterForceUndo?.(succeeded))
        .catch(() => undefined),
    );
    await Promise.allSettled(finishTasks);
  }
};

/**
 * 仅用于测试环境重置租约镜像与脏草稿追踪状态。
 */
export const resetExternalAgentLeaseStateForTests = (): void => {
  leaseState = createInitialExternalAgentLeaseState();
  dirtySources.clear();
  leaseListeners.clear();
  inflightRendererFlushes.clear();
  forceUndoParticipants.clear();
  if (inflightQuitFlushUnsubscribe) {
    const unsubscribe = inflightQuitFlushUnsubscribe;
    inflightQuitFlushUnsubscribe = null;
    try {
      unsubscribe();
    } catch {
      // 忽略测试重置时的异常
    }
  }
};
