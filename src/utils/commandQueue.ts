const collectionQueues = new Map<string, Promise<unknown>>();
const pendingCollectionLocks = new Map<string, number>();
const activeCollectionLocks = new Map<string, number>();

const normalizeCollectionKeys = (collectionKeys: readonly string[]): string[] =>
  [...new Set(collectionKeys.filter((key) => key.length > 0))]
    .sort((left, right) => (left < right ? -1 : left > right ? 1 : 0));

const incrementLockCounts = (map: Map<string, number>, keys: readonly string[]): void => {
  for (const key of keys) {
    map.set(key, (map.get(key) ?? 0) + 1);
  }
};

const decrementLockCounts = (map: Map<string, number>, keys: readonly string[]): void => {
  for (const key of keys) {
    const remaining = (map.get(key) ?? 1) - 1;
    if (remaining <= 0) {
      map.delete(key);
    } else {
      map.set(key, remaining);
    }
  }
};

/**
 * 判断指定集合是否已有正在执行或已排队的锁操作（同步可见，避免微任务窗口竞态与重入死锁）。
 */
export function isCollectionLockActive(collectionKey: string): boolean {
  return (
    (activeCollectionLocks.get(collectionKey) ?? 0) > 0
    || (pendingCollectionLocks.get(collectionKey) ?? 0) > 0
  );
}

export function isAnyCollectionLockActive(collectionKeys: readonly string[]): boolean {
  return collectionKeys.some((key) => isCollectionLockActive(key));
}

/**
 * 按确定性字典序去重并同步预约多个集合锁：
 * - 单线程同步登记前驱尾节点，等待图天然无环（绝不死锁）；
 * - 跨集合操作与单集合写入严格按入队顺序互斥，防止插队与交错覆盖；
 * - 互不重叠的集合仍可完全并行执行。
 */
export function enqueueCollectionsOp<T>(
  collectionKeys: readonly string[],
  task: () => Promise<T>,
): Promise<T> {
  const sortedKeys = normalizeCollectionKeys(collectionKeys);
  if (sortedKeys.length === 0) {
    return Promise.resolve().then(() => task());
  }

  const predecessors = sortedKeys.map(
    (key) => (collectionQueues.get(key) ?? Promise.resolve()).catch(() => undefined),
  );

  incrementLockCounts(pendingCollectionLocks, sortedKeys);

  let releaseBarrier!: () => void;
  const barrier = new Promise<void>((resolve) => {
    releaseBarrier = resolve;
  });

  for (const key of sortedKeys) {
    collectionQueues.set(key, barrier);
  }

  return Promise.all(predecessors).then(async () => {
    incrementLockCounts(activeCollectionLocks, sortedKeys);
    try {
      return await task();
    } finally {
      decrementLockCounts(activeCollectionLocks, sortedKeys);
      decrementLockCounts(pendingCollectionLocks, sortedKeys);
      for (const key of sortedKeys) {
        if (collectionQueues.get(key) === barrier) {
          collectionQueues.delete(key);
        }
      }
      releaseBarrier();
    }
  });
}

/**
 * 兼容既有调用方的多集合锁别名，内部统一委托至 `enqueueCollectionsOp`。
 */
export function enqueueCollectionOps<T>(
  collectionKeys: readonly string[],
  task: () => Promise<T>,
): Promise<T> {
  return enqueueCollectionsOp(collectionKeys, task);
}

export function enqueueCollectionOp<T>(
  collectionKey: string,
  task: () => Promise<T>,
): Promise<T> {
  return enqueueCollectionsOp([collectionKey], task);
}
