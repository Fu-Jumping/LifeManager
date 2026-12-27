import type { DBData } from '../../src/types';
import {
  applyChatCollectionMutation,
  cloneChatValue,
  MAX_ACTIVE_CHAT_SESSIONS,
  MAX_CHAT_MESSAGES_PER_SESSION,
  readFromChatCollections,
  type ChatCollectionMutateFullResult,
  type ChatCollectionMutation,
  type ChatCollectionReadRequest,
  type ChatCollectionReadResult,
} from '../../src/shared/ai/chatCollections';

export {
  MAX_ACTIVE_CHAT_SESSIONS,
  MAX_CHAT_MESSAGES_PER_SESSION,
};

export interface ChatStoreHandle {
  data: Partial<DBData>;
  write(): Promise<void>;
}

export type SerialWriteQueue = <T>(task: () => Promise<T>) => Promise<T>;

export const createSerialWriteQueue = (): SerialWriteQueue => {
  let tail: Promise<unknown> = Promise.resolve();

  return <T>(task: () => Promise<T>): Promise<T> => {
    const run = tail.then(task, task);
    // 吞掉尾指针上的异常，保证单次写失败后队列仍可继续服务后续请求。
    tail = run.catch(() => undefined);
    return run;
  };
};

const storeWriteQueues = new WeakMap<object, SerialWriteQueue>();

const getQueueForStore = (db: ChatStoreHandle): SerialWriteQueue => {
  let queue = storeWriteQueues.get(db);
  if (!queue) {
    queue = createSerialWriteQueue();
    storeWriteQueues.set(db, queue);
  }
  return queue;
};

export const readChatCollection = <T extends ChatCollectionReadRequest>(
  db: Pick<ChatStoreHandle, 'data'>,
  request: T,
): ChatCollectionReadResult<T> =>
  readFromChatCollections(db.data ?? {}, request);

const executeChatMutation = async (
  db: ChatStoreHandle,
  mutation: ChatCollectionMutation,
): Promise<ChatCollectionMutateFullResult> => {
  const result = applyChatCollectionMutation(db.data ?? {}, mutation);
  if (result.changedKeys.length === 0) {
    return result;
  }

  const previousData = db.data;
  const persistedCollections = cloneChatValue(result.collections);
  db.data = {
    ...previousData,
    aiChatSessions: persistedCollections.aiChatSessions,
    aiChatMessages: persistedCollections.aiChatMessages,
    aiActionProposals: persistedCollections.aiActionProposals,
    aiActionExecutions: persistedCollections.aiActionExecutions,
  };

  try {
    await db.write();
  } catch (error) {
    db.data = {
      ...db.data,
      aiChatSessions: previousData.aiChatSessions,
      aiChatMessages: previousData.aiChatMessages,
      aiActionProposals: previousData.aiActionProposals,
      aiActionExecutions: previousData.aiActionExecutions,
    };
    throw error;
  }

  return result;
};

export const mutateChatCollections = (
  db: ChatStoreHandle,
  mutation: ChatCollectionMutation,
): Promise<ChatCollectionMutateFullResult> => {
  const enqueueWrite = getQueueForStore(db);
  return enqueueWrite(() => executeChatMutation(db, mutation));
};

export interface ChatCollectionsStore {
  read: <T extends ChatCollectionReadRequest>(
    request: T,
  ) => ChatCollectionReadResult<T>;
  mutate: (
    mutation: ChatCollectionMutation,
  ) => Promise<ChatCollectionMutateFullResult>;
}

export const createChatCollectionsStore = (options: {
  getDb: () => ChatStoreHandle;
  enqueueWrite?: SerialWriteQueue;
}): ChatCollectionsStore => {
  const enqueueWrite = options.enqueueWrite ?? createSerialWriteQueue();

  return {
    read: (request) => readChatCollection(options.getDb(), request),
    mutate: (mutation) =>
      enqueueWrite(() => executeChatMutation(options.getDb(), mutation)),
  };
};
