const collectionQueues = new Map<string, Promise<unknown>>();

export function enqueueCollectionOp<T>(
  collectionKey: string,
  task: () => Promise<T>,
): Promise<T> {
  const previous = collectionQueues.get(collectionKey) ?? Promise.resolve();
  const next = previous.catch(() => undefined).then(() => task());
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
