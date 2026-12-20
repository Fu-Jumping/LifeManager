const collectionQueues = new Map<string, Promise<unknown>>();
const activeCollectionLocks = new Map<string, number>();

export function isCollectionLockActive(collectionKey: string): boolean {
  return (activeCollectionLocks.get(collectionKey) ?? 0) > 0;
}

export function enqueueCollectionOp<T>(
  collectionKey: string,
  task: () => Promise<T>,
): Promise<T> {
  const previous = collectionQueues.get(collectionKey) ?? Promise.resolve();
  const next = previous.catch(() => undefined).then(async () => {
    activeCollectionLocks.set(collectionKey, (activeCollectionLocks.get(collectionKey) ?? 0) + 1);
    try {
      return await task();
    } finally {
      const remaining = (activeCollectionLocks.get(collectionKey) ?? 1) - 1;
      if (remaining <= 0) {
        activeCollectionLocks.delete(collectionKey);
      } else {
        activeCollectionLocks.set(collectionKey, remaining);
      }
    }
  });
  const tail = next.then(
    () => undefined,
    () => undefined,
  );

  collectionQueues.set(collectionKey, tail);

  void tail.then(() => {
    if (collectionQueues.get(collectionKey) === tail) {
      collectionQueues.delete(collectionKey);
    }
  });

  return next;
}

/**
 * 按字典序去重后依次获取多个集合锁，确保跨集合写操作无死锁且与其他单集合命令互斥。
 */
export function enqueueCollectionOps<T>(
  collectionKeys: readonly string[],
  task: () => Promise<T>,
): Promise<T> {
  const sortedKeys = [...new Set(collectionKeys)].sort((a, b) => a.localeCompare(b));
  if (sortedKeys.length === 0) {
    return task();
  }

  const acquire = (index: number): Promise<T> => {
    if (index >= sortedKeys.length) {
      return task();
    }
    return enqueueCollectionOp(sortedKeys[index]!, () => acquire(index + 1));
  };

  return acquire(0);
}
