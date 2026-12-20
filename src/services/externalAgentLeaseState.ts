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

let leaseState: ExternalAgentLeaseState = createInitialExternalAgentLeaseState();
const leaseListeners = new Set<(state: ExternalAgentLeaseState) => void>();
const dirtySources = new Map<string, string | undefined>();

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
 */
export const markRendererDirty = (
  sourceId: string,
  label?: string,
): DirtyRendererStateReport => {
  const normalizedId = sourceId.trim();
  if (normalizedId) {
    dirtySources.set(normalizedId, label?.trim() || undefined);
  }
  const report = buildDirtyReport();
  pushDirtyReportToMain(report);
  return report;
};

/**
 * 清除渲染层指定草稿脏标记，并同步通知主进程。
 */
export const clearRendererDirty = (sourceId: string): DirtyRendererStateReport => {
  const normalizedId = sourceId.trim();
  const removed = normalizedId ? dirtySources.delete(normalizedId) : false;
  const report = buildDirtyReport();
  if (removed) {
    pushDirtyReportToMain(report);
  }
  return report;
};

/**
 * 读取当前渲染层脏草稿状态报告。
 */
export const getDirtyRendererState = (): DirtyRendererStateReport => buildDirtyReport();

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
 * 仅用于测试环境重置租约镜像与脏草稿追踪状态。
 */
export const resetExternalAgentLeaseStateForTests = (): void => {
  leaseState = createInitialExternalAgentLeaseState();
  dirtySources.clear();
  leaseListeners.clear();
};
