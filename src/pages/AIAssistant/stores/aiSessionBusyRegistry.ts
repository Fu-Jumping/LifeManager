/**
 * 跨表面会话忙态注册表（模块级单例）：
 * - 按 sessionId 追踪不同 AI 表面实例（如工作台与全局悬浮抽屉）持有的活跃执行锁；
 * - 同一 ownerId 内部支持引用计数嵌套（例如澄清提交衔接 sendMessage），
 *   不同 ownerId 间互斥，防止后台抽屉运行 S1 时工作台并发改写/删除/重命名 S1。
 */

const locksBySession = new Map<string, Map<string, number>>();
const undoLocksBySession = new Map<string, Map<string, number>>();
const listeners = new Set<() => void>();

const emitChange = (): void => {
  for (const listener of listeners) {
    try {
      listener();
    } catch {
      // 单个订阅者异常不影响其他订阅者同步
    }
  }
};

const acquireLockInMap = (
  targetMap: Map<string, Map<string, number>>,
  sessionId: string,
  ownerId: string,
): (() => void) => {
  const sid = sessionId.trim();
  const oid = ownerId.trim();
  if (!sid || !oid) {
    return () => {};
  }

  let owners = targetMap.get(sid);
  if (!owners) {
    owners = new Map<string, number>();
    targetMap.set(sid, owners);
  }
  const prevCount = owners.get(oid) ?? 0;
  owners.set(oid, prevCount + 1);
  if (prevCount === 0) {
    emitChange();
  }

  let released = false;
  return () => {
    if (released) {
      return;
    }
    released = true;
    const currentOwners = targetMap.get(sid);
    if (!currentOwners) {
      return;
    }
    const count = currentOwners.get(oid) ?? 0;
    if (count <= 1) {
      currentOwners.delete(oid);
      if (currentOwners.size === 0) {
        targetMap.delete(sid);
      }
      emitChange();
    } else {
      currentOwners.set(oid, count - 1);
    }
  };
};

export const acquireSessionBusyLock = (
  sessionId: string,
  ownerId: string,
): (() => void) => acquireLockInMap(locksBySession, sessionId, ownerId);

/**
 * 撤销操作独立子锁作用域（AI-030）：
 * 与常规回合锁解耦，防止同 ownerId 引用计数嵌套绕过撤销互斥；
 * 同时对外表现为会话忙碌，并允许澄清提交 → sendMessage 继续显式嵌套。
 */
export const acquireSessionUndoBusyLock = (
  sessionId: string,
  ownerId: string,
): (() => void) => acquireLockInMap(undoLocksBySession, sessionId, ownerId);

const hasOtherOwnerInMap = (
  targetMap: Map<string, Map<string, number>>,
  sid: string,
  oid: string,
): boolean => {
  const owners = targetMap.get(sid);
  if (!owners || owners.size === 0) {
    return false;
  }
  for (const [owner, count] of owners.entries()) {
    if (count > 0 && owner !== oid) {
      return true;
    }
  }
  return false;
};

const hasAnyOwnerInMap = (
  targetMap: Map<string, Map<string, number>>,
  sid: string,
): boolean => {
  const owners = targetMap.get(sid);
  if (!owners || owners.size === 0) {
    return false;
  }
  for (const count of owners.values()) {
    if (count > 0) {
      return true;
    }
  }
  return false;
};

export const isSessionBusyElsewhere = (
  sessionId: string,
  currentOwnerId: string,
): boolean => {
  const sid = sessionId.trim();
  const oid = currentOwnerId.trim();
  if (!sid) {
    return false;
  }
  return (
    hasOtherOwnerInMap(locksBySession, sid, oid)
    || hasOtherOwnerInMap(undoLocksBySession, sid, oid)
  );
};

export const isSessionUndoBusy = (sessionId: string): boolean => {
  const sid = sessionId.trim();
  if (!sid) {
    return false;
  }
  return hasAnyOwnerInMap(undoLocksBySession, sid);
};

export const isOwnerUndoBusy = (ownerId: string): boolean => {
  const oid = ownerId.trim();
  if (!oid) {
    return false;
  }
  for (const owners of undoLocksBySession.values()) {
    if ((owners.get(oid) ?? 0) > 0) {
      return true;
    }
  }
  return false;
};

export const isSessionBusyAny = (sessionId: string): boolean => {
  const sid = sessionId.trim();
  if (!sid) {
    return false;
  }
  return hasAnyOwnerInMap(locksBySession, sid) || hasAnyOwnerInMap(undoLocksBySession, sid);
};

export const subscribeSessionBusy = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export const resetSessionBusyRegistryForTests = (): void => {
  if (locksBySession.size === 0 && undoLocksBySession.size === 0) {
    return;
  }
  locksBySession.clear();
  undoLocksBySession.clear();
  emitChange();
};
