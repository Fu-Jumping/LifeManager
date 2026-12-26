/**
 * 跨表面会话忙态注册表（模块级单例）：
 * - 按 sessionId 追踪不同 AI 表面实例（如工作台与全局悬浮抽屉）持有的活跃执行锁；
 * - 同一 ownerId 内部支持引用计数嵌套（例如澄清提交衔接 sendMessage），
 *   不同 ownerId 间互斥，防止后台抽屉运行 S1 时工作台并发改写/删除/重命名 S1。
 */

const locksBySession = new Map<string, Map<string, number>>();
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

export const acquireSessionBusyLock = (
  sessionId: string,
  ownerId: string,
): (() => void) => {
  const sid = sessionId.trim();
  const oid = ownerId.trim();
  if (!sid || !oid) {
    return () => {};
  }

  let owners = locksBySession.get(sid);
  if (!owners) {
    owners = new Map<string, number>();
    locksBySession.set(sid, owners);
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
    const currentOwners = locksBySession.get(sid);
    if (!currentOwners) {
      return;
    }
    const count = currentOwners.get(oid) ?? 0;
    if (count <= 1) {
      currentOwners.delete(oid);
      if (currentOwners.size === 0) {
        locksBySession.delete(sid);
      }
      emitChange();
    } else {
      currentOwners.set(oid, count - 1);
    }
  };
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
  const owners = locksBySession.get(sid);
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

export const isSessionBusyAny = (sessionId: string): boolean => {
  const sid = sessionId.trim();
  if (!sid) {
    return false;
  }
  const owners = locksBySession.get(sid);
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

export const subscribeSessionBusy = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export const resetSessionBusyRegistryForTests = (): void => {
  if (locksBySession.size === 0) {
    return;
  }
  locksBySession.clear();
  emitChange();
};
