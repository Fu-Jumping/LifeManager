import type {
  AIActionExecution,
  AIActionProposal,
  AIChatMessage,
  AIChatSession,
} from '../../types/ai';

// 对话列表成为一等入口后，活跃会话按用户主动创建计；归档不删除，只移出列表。
export const MAX_ACTIVE_CHAT_SESSIONS = 100;
// 每个会话各自保留最近 N 条可见消息，避免多会话互相挤掉历史。
export const MAX_CHAT_MESSAGES_PER_SESSION = 200;
// 无痕会话统一前缀：禁止落盘到任何持久化聊天集合。
export const INCOGNITO_CHAT_SESSION_ID_PREFIX = 'incognito:';

export const isIncognitoChatSessionId = (sessionId: unknown): boolean =>
  typeof sessionId === 'string' && sessionId.trim().startsWith(INCOGNITO_CHAT_SESSION_ID_PREFIX);

export const CHAT_COLLECTION_KEYS = [
  'aiChatSessions',
  'aiChatMessages',
  'aiActionProposals',
  'aiActionExecutions',
] as const;

export type ChatCollectionKey = (typeof CHAT_COLLECTION_KEYS)[number];

export interface ChatCollectionsSnapshot {
  aiChatSessions: AIChatSession[];
  aiChatMessages: AIChatMessage[];
  aiActionProposals: AIActionProposal[];
  aiActionExecutions: AIActionExecution[];
}

export type ChatCollectionReadRequest =
  | { target: 'sessions' }
  | { target: 'activeSessions' }
  | { target: 'messages'; sessionId: string }
  | { target: 'proposals'; sessionId: string }
  | { target: 'executions'; sessionId: string }
  | { target: 'allExecutions' };

export type ChatCollectionReadResult<
  T extends ChatCollectionReadRequest = ChatCollectionReadRequest,
> = T extends { target: 'sessions' | 'activeSessions' }
  ? AIChatSession[]
  : T extends { target: 'messages' }
    ? AIChatMessage[]
    : T extends { target: 'proposals' }
      ? AIActionProposal[]
      : AIActionExecution[];

export type ChatProposalStatusPatch =
  Pick<AIActionProposal, 'status'> & Partial<Pick<AIActionProposal, 'failureMessage'>>;

export type ChatMessagePatch = Partial<Omit<AIChatMessage, 'id' | 'sessionId'>>;

export type ChatCollectionMutation =
  | { type: 'saveSession'; session: AIChatSession }
  | { type: 'renameSession'; sessionId: string; title: string }
  | { type: 'setSessionPinned'; sessionId: string; pinned: boolean; pinnedAt: string | null }
  | { type: 'archiveSession'; sessionId: string; archivedAt: string }
  | { type: 'markContextCleared'; sessionId: string; clearedAt: string }
  | { type: 'clearSessionMessages'; sessionId: string; clearedAt: string }
  | { type: 'appendMessage'; message: AIChatMessage }
  | { type: 'saveProposals'; proposals: AIActionProposal[] }
  | { type: 'saveExecution'; execution: AIActionExecution }
  | { type: 'updateProposalStatus'; proposalId: string; patch: ChatProposalStatusPatch }
  | { type: 'patchMessage'; messageId: string; patch: ChatMessagePatch };

export interface ChatCollectionMutateResult {
  changedKeys: ChatCollectionKey[];
  collections: Partial<ChatCollectionsSnapshot>;
}

export interface ChatCollectionMutateFullResult {
  changedKeys: ChatCollectionKey[];
  collections: ChatCollectionsSnapshot;
}

export const ensureChatArray = <T>(value: readonly T[] | undefined | null): T[] =>
  (Array.isArray(value) ? [...value] : []);

export const cloneChatValue = <T>(value: T): T => {
  if (value === undefined) {
    return value;
  }

  try {
    return structuredClone(value);
  } catch {
    return JSON.parse(JSON.stringify(value)) as T;
  }
};

const getComparableObjectEntries = (value: Record<string, unknown>) =>
  Object.entries(value)
    .filter(([, entryValue]) => entryValue !== undefined)
    .sort(([leftKey], [rightKey]) => leftKey.localeCompare(rightKey));

export const isChatValueEqual = (left: unknown, right: unknown): boolean => {
  if (Object.is(left, right)) {
    return true;
  }

  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) {
      return false;
    }

    return left.every((item, index) => isChatValueEqual(item, right[index]));
  }

  if (left && right && typeof left === 'object' && typeof right === 'object') {
    const leftEntries = getComparableObjectEntries(left as Record<string, unknown>);
    const rightEntries = getComparableObjectEntries(right as Record<string, unknown>);

    if (leftEntries.length !== rightEntries.length) {
      return false;
    }

    return leftEntries.every(([leftKey, leftValue], index) => {
      const [rightKey, rightValue] = rightEntries[index] ?? [];
      return leftKey === rightKey && isChatValueEqual(leftValue, rightValue);
    });
  }

  return false;
};

export const dedupeChatItemsById = <T extends { id: string }>(items: readonly T[]): T[] => {
  const seen = new Set<string>();
  const reversed: T[] = [];

  for (let index = items.length - 1; index >= 0; index -= 1) {
    const item = items[index];
    if (!item || typeof item.id !== 'string' || !item.id.trim() || seen.has(item.id)) {
      continue;
    }
    seen.add(item.id);
    reversed.push(item);
  }

  return reversed.reverse();
};

export const upsertChatItemById = <T extends { id: string }>(
  items: readonly T[],
  nextItem: T,
): T[] => {
  const deduped = dedupeChatItemsById(items);
  const index = deduped.findIndex((item) => item.id === nextItem.id);
  if (index < 0) {
    return [...deduped, nextItem];
  }

  return deduped.map((item, itemIndex) => (itemIndex === index ? nextItem : item));
};

export const compareChatSessionUpdatedDesc = (
  left: Pick<AIChatSession, 'updatedAt' | 'createdAt'>,
  right: Pick<AIChatSession, 'updatedAt' | 'createdAt'>,
): number =>
  (right.updatedAt ?? '').localeCompare(left.updatedAt ?? '')
  || (right.createdAt ?? '').localeCompare(left.createdAt ?? '');

/** 活跃会话列表排序：置顶会话优先（按 pinnedAt 倒序），其余按 updatedAt 倒序。 */
export const compareChatSessionOrder = (
  left: Pick<AIChatSession, 'pinned' | 'pinnedAt' | 'updatedAt' | 'createdAt'>,
  right: Pick<AIChatSession, 'pinned' | 'pinnedAt' | 'updatedAt' | 'createdAt'>,
): number => {
  const leftPinned = left.pinned === true;
  const rightPinned = right.pinned === true;
  if (leftPinned !== rightPinned) {
    return leftPinned ? -1 : 1;
  }
  if (leftPinned && rightPinned) {
    const pinnedDiff = (right.pinnedAt ?? '').localeCompare(left.pinnedAt ?? '');
    if (pinnedDiff !== 0) {
      return pinnedDiff;
    }
  }
  return compareChatSessionUpdatedDesc(left, right);
};

const CHAT_ROLE_SORT_RANK: Record<string, number> = {
  user: 0,
  assistant: 1,
};

export const compareChatMessageCreatedAsc = (
  left: Pick<AIChatMessage, 'createdAt' | 'id' | 'role'>,
  right: Pick<AIChatMessage, 'createdAt' | 'id' | 'role'>,
): number =>
  (left.createdAt ?? '').localeCompare(right.createdAt ?? '')
  || ((CHAT_ROLE_SORT_RANK[left.role] ?? 2) - (CHAT_ROLE_SORT_RANK[right.role] ?? 2))
  || (left.id ?? '').localeCompare(right.id ?? '');

export const applyChatSessionRetention = (
  sessions: readonly AIChatSession[],
  archivedAt: string,
): AIChatSession[] => {
  const deduped = dedupeChatItemsById(sessions);
  const activeSessions = deduped.filter((session) => !session.archivedAt);
  const pinnedActive = activeSessions.filter((session) => session.pinned === true);
  const unpinnedActive = activeSessions
    .filter((session) => session.pinned !== true)
    .sort(compareChatSessionUpdatedDesc);
  const remainingSlots = Math.max(0, MAX_ACTIVE_CHAT_SESSIONS - pinnedActive.length);
  const retainedActiveIds = new Set([
    ...pinnedActive.map((session) => session.id),
    ...unpinnedActive.slice(0, remainingSlots).map((session) => session.id),
  ]);

  return deduped.map((session) => {
    if (session.archivedAt || retainedActiveIds.has(session.id)) {
      return session;
    }

    return {
      ...session,
      pinned: false,
      pinnedAt: null,
      archivedAt,
      updatedAt: archivedAt,
    };
  });
};

export const retainLatestChatMessagesPerSession = (
  messages: readonly AIChatMessage[],
): {
  messages: AIChatMessage[];
  droppedMessageIds: Set<string>;
} => {
  const deduped = dedupeChatItemsById(messages);
  const sessions = new Map<string, AIChatMessage[]>();
  for (const message of deduped) {
    const bucket = sessions.get(message.sessionId);
    if (bucket) {
      bucket.push(message);
    } else {
      sessions.set(message.sessionId, [message]);
    }
  }

  const droppedMessageIds = new Set<string>();
  for (const bucket of sessions.values()) {
    if (bucket.length <= MAX_CHAT_MESSAGES_PER_SESSION) {
      continue;
    }

    for (const message of [...bucket]
      .sort(compareChatMessageCreatedAsc)
      .slice(0, bucket.length - MAX_CHAT_MESSAGES_PER_SESSION)) {
      droppedMessageIds.add(message.id);
    }
  }

  if (droppedMessageIds.size === 0) {
    return {
      messages: deduped,
      droppedMessageIds,
    };
  }

  return {
    messages: deduped.filter((message) => !droppedMessageIds.has(message.id)),
    droppedMessageIds,
  };
};

/**
 * M10 联动裁剪：当消息因超过每会话 200 条被裁掉后，移除绑定在已裁掉消息上的非 pending 提案，
 * 并同步清理不再关联任何现存 proposalId 的执行记录；pending 提案与有效消息保持不动。
 */
export const pruneUnreachableProposalsAndExecutions = (input: {
  proposals: readonly AIActionProposal[];
  executions: readonly AIActionExecution[];
  droppedMessageIds: ReadonlySet<string>;
}): {
  proposals: AIActionProposal[];
  executions: AIActionExecution[];
} => {
  const dedupedProposals = dedupeChatItemsById(input.proposals);
  const dedupedExecutions = dedupeChatItemsById(input.executions);

  if (input.droppedMessageIds.size === 0) {
    return {
      proposals: dedupedProposals,
      executions: dedupedExecutions,
    };
  }

  const droppedProposalIds = new Set(
    dedupedProposals
      .filter((proposal) => input.droppedMessageIds.has(proposal.messageId) && proposal.status !== 'pending')
      .map((proposal) => proposal.id),
  );
  const nextProposals = dedupedProposals.filter(
    (proposal) => !droppedProposalIds.has(proposal.id),
  );
  const remainingProposalIds = new Set(nextProposals.map((proposal) => proposal.id));
  const nextExecutions = dedupedExecutions.filter((execution) => {
    if (droppedProposalIds.has(execution.proposalId)) {
      return false;
    }
    if (execution.messageId && input.droppedMessageIds.has(execution.messageId)) {
      return false;
    }
    // Agent 工具直写产生的执行记录（agent-call:* 或显式绑定 sessionId）没有旧式 proposal 行，
    // 不能在消息达 200 条裁剪时被误判为孤儿而全部清空。
    if (execution.sessionId || execution.proposalId.startsWith('agent-call:')) {
      return true;
    }
    return remainingProposalIds.has(execution.proposalId);
  });

  return {
    proposals: nextProposals,
    executions: nextExecutions,
  };
};

const requireNonEmptyString = (value: unknown, label: string): string => {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error(`Invalid ${label}: expected a non-empty string`);
  }
  return value;
};

const assertPersistedSessionId = (sessionId: string, label: string): void => {
  if (isIncognitoChatSessionId(sessionId)) {
    throw new Error(`Cannot persist incognito ${label}: ${sessionId}`);
  }
};

const readSessionVisibleMessageIds = (
  messages: readonly AIChatMessage[],
  sessionId: string,
): Set<string> =>
  new Set(
    messages
      .filter((message) => message.sessionId === sessionId && !message.clearedAt)
      .map((message) => message.id),
  );

const selectSessionProposals = (
  proposals: readonly AIActionProposal[],
  messages: readonly AIChatMessage[],
  sessionId: string,
): AIActionProposal[] => {
  if (!sessionId.trim()) {
    return [];
  }

  const visibleMessageIds = readSessionVisibleMessageIds(messages, sessionId);
  return proposals.filter((proposal) => (
    proposal.sessionId === sessionId
    && !proposal.clearedAt
    && (
      proposal.status === 'pending'
      || proposal.messageId === 'assistant-message-pending'
      || visibleMessageIds.has(proposal.messageId)
    )
  ));
};

export const readFromChatCollections = <T extends ChatCollectionReadRequest>(
  snapshot: Partial<ChatCollectionsSnapshot>,
  request: T,
): ChatCollectionReadResult<T> => {
  const sessions = dedupeChatItemsById(ensureChatArray(snapshot.aiChatSessions));
  const messages = dedupeChatItemsById(ensureChatArray(snapshot.aiChatMessages));
  const proposals = dedupeChatItemsById(ensureChatArray(snapshot.aiActionProposals));
  const executions = dedupeChatItemsById(ensureChatArray(snapshot.aiActionExecutions));

  switch (request.target) {
    case 'sessions':
      return cloneChatValue(sessions) as ChatCollectionReadResult<T>;
    case 'activeSessions':
      return cloneChatValue(
        sessions
          .filter((session) => !session.archivedAt && !isIncognitoChatSessionId(session.id))
          .sort(compareChatSessionOrder),
      ) as ChatCollectionReadResult<T>;
    case 'messages': {
      const sessionId = requireNonEmptyString(request.sessionId, 'sessionId');
      return cloneChatValue(
        messages
          .filter((message) => message.sessionId === sessionId && !message.clearedAt)
          .sort(compareChatMessageCreatedAsc),
      ) as ChatCollectionReadResult<T>;
    }
    case 'proposals': {
      const sessionId = requireNonEmptyString(request.sessionId, 'sessionId');
      return cloneChatValue(
        selectSessionProposals(proposals, messages, sessionId),
      ) as ChatCollectionReadResult<T>;
    }
    case 'executions': {
      const sessionId = requireNonEmptyString(request.sessionId, 'sessionId');
      const visibleMessageIds = readSessionVisibleMessageIds(messages, sessionId);
      const sessionProposals = selectSessionProposals(proposals, messages, sessionId);
      const proposalIds = new Set(sessionProposals.map((proposal) => proposal.id));
      return cloneChatValue(
        executions.filter((execution) => (
          !execution.clearedAt
          && (
            proposalIds.has(execution.proposalId)
            || (
              execution.sessionId === sessionId
              && (!execution.messageId || visibleMessageIds.has(execution.messageId))
            )
          )
        )),
      ) as ChatCollectionReadResult<T>;
    }
    case 'allExecutions':
      return cloneChatValue(
        executions.filter((execution) => !execution.clearedAt),
      ) as ChatCollectionReadResult<T>;
    default: {
      const exhaustiveCheck: never = request;
      throw new Error(`Unsupported chat read target: ${String((exhaustiveCheck as { target?: unknown })?.target)}`);
    }
  }
};

export const getChatMutationReturnCollectionKeys = (
  mutationType: ChatCollectionMutation['type'],
): readonly ChatCollectionKey[] => {
  switch (mutationType) {
    case 'saveSession':
    case 'renameSession':
    case 'setSessionPinned':
    case 'archiveSession':
      return ['aiChatSessions'];
    case 'markContextCleared':
      return ['aiChatSessions', 'aiChatMessages'];
    case 'clearSessionMessages':
      return ['aiChatMessages', 'aiActionProposals', 'aiActionExecutions'];
    case 'appendMessage':
    case 'patchMessage':
      return ['aiChatMessages'];
    case 'saveProposals':
    case 'updateProposalStatus':
      return ['aiActionProposals'];
    case 'saveExecution':
      return ['aiActionExecutions'];
  }
};

export const pickChatCollections = (
  collections: ChatCollectionsSnapshot,
  keys: Iterable<ChatCollectionKey>,
): Partial<ChatCollectionsSnapshot> => {
  const picked: Partial<ChatCollectionsSnapshot> = {};
  for (const key of keys) {
    picked[key] = cloneChatValue(collections[key]) as never;
  }
  return picked;
};

export const applyChatCollectionMutation = (
  snapshot: Partial<ChatCollectionsSnapshot>,
  mutation: ChatCollectionMutation,
): ChatCollectionMutateFullResult => {
  const currentSessions = ensureChatArray(snapshot.aiChatSessions);
  const currentMessages = ensureChatArray(snapshot.aiChatMessages);
  const currentProposals = ensureChatArray(snapshot.aiActionProposals);
  const currentExecutions = ensureChatArray(snapshot.aiActionExecutions);

  let nextSessions = currentSessions;
  let nextMessages = currentMessages;
  let nextProposals = currentProposals;
  let nextExecutions = currentExecutions;

  switch (mutation.type) {
    case 'saveSession': {
      const session = mutation.session;
      if (!session || typeof session !== 'object') {
        throw new Error('Invalid session payload');
      }
      const sessionId = requireNonEmptyString(session.id, 'session.id');
      assertPersistedSessionId(sessionId, 'chat session');
      const clonedSession = cloneChatValue(session);
      const retentionArchivedAt = clonedSession.updatedAt || clonedSession.createdAt || new Date().toISOString();
      nextSessions = applyChatSessionRetention(
        upsertChatItemById(currentSessions, clonedSession),
        retentionArchivedAt,
      );
      break;
    }

    case 'renameSession': {
      const sessionId = requireNonEmptyString(mutation.sessionId, 'sessionId');
      assertPersistedSessionId(sessionId, 'chat session');
      const normalizedTitle = Array.from(requireNonEmptyString(mutation.title, 'title').trim())
        .slice(0, 40)
        .join('');
      const dedupedSessions = dedupeChatItemsById(currentSessions);
      // 重命名刻意保留原 updatedAt，避免修改标题后改变会话所在时间分组。
      nextSessions = dedupedSessions.map((session) => (
        session.id === sessionId
          ? {
              ...session,
              title: normalizedTitle,
            }
          : session
      ));
      break;
    }

    case 'setSessionPinned': {
      const sessionId = requireNonEmptyString(mutation.sessionId, 'sessionId');
      assertPersistedSessionId(sessionId, 'chat session');
      const pinned = mutation.pinned === true;
      const pinnedAt = pinned
        ? (typeof mutation.pinnedAt === 'string' && mutation.pinnedAt.trim()
            ? mutation.pinnedAt
            : new Date().toISOString())
        : null;
      const dedupedSessions = dedupeChatItemsById(currentSessions);
      // 置顶/取消置顶刻意保留原 updatedAt，确保取消置顶后回到原时间分组。
      nextSessions = dedupedSessions.map((session) => (
        session.id === sessionId
          ? {
              ...session,
              pinned,
              pinnedAt,
            }
          : session
      ));
      break;
    }

    case 'archiveSession': {
      const sessionId = requireNonEmptyString(mutation.sessionId, 'sessionId');
      assertPersistedSessionId(sessionId, 'chat session');
      const archivedAt = requireNonEmptyString(mutation.archivedAt, 'archivedAt');
      const dedupedSessions = dedupeChatItemsById(currentSessions);
      nextSessions = dedupedSessions.map((session) => (
        session.id === sessionId
          ? {
              ...session,
              pinned: false,
              pinnedAt: null,
              archivedAt,
              updatedAt: archivedAt,
            }
          : session
      ));
      break;
    }

    case 'markContextCleared': {
      const sessionId = requireNonEmptyString(mutation.sessionId, 'sessionId');
      assertPersistedSessionId(sessionId, 'chat session');
      const clearedAt = requireNonEmptyString(mutation.clearedAt, 'clearedAt');
      const dedupedSessions = dedupeChatItemsById(currentSessions);
      const dedupedMessages = dedupeChatItemsById(currentMessages);
      nextSessions = dedupedSessions.map((session) => (
        session.id === sessionId
          ? {
              ...session,
              contextClearedAt: clearedAt,
              updatedAt: clearedAt,
            }
          : session
      ));
      nextMessages = dedupedMessages.map((message) => (
        message.sessionId === sessionId && !message.clearedAt
          ? {
              ...message,
              contextExcluded: true,
            }
          : message
      ));
      break;
    }

    case 'clearSessionMessages': {
      const sessionId = requireNonEmptyString(mutation.sessionId, 'sessionId');
      assertPersistedSessionId(sessionId, 'chat session');
      const clearedAt = requireNonEmptyString(mutation.clearedAt, 'clearedAt');
      const dedupedMessages = dedupeChatItemsById(currentMessages);
      const dedupedProposals = dedupeChatItemsById(currentProposals);
      const dedupedExecutions = dedupeChatItemsById(currentExecutions);

      nextMessages = dedupedMessages.map((message) => (
        message.sessionId === sessionId && !message.clearedAt
          ? {
              ...message,
              clearedAt,
            }
          : message
      ));
      nextProposals = dedupedProposals.map((proposal) => (
        proposal.sessionId === sessionId && !proposal.clearedAt
          ? {
              ...proposal,
              clearedAt,
            }
          : proposal
      ));
      const clearedProposalIds = new Set(
        nextProposals
          .filter((proposal) => proposal.sessionId === sessionId && Boolean(proposal.clearedAt))
          .map((proposal) => proposal.id),
      );
      nextExecutions = dedupedExecutions.map((execution) => (
        (clearedProposalIds.has(execution.proposalId) || execution.sessionId === sessionId)
        && !execution.clearedAt
          ? {
              ...execution,
              clearedAt,
            }
          : execution
      ));
      break;
    }

    case 'appendMessage': {
      const message = mutation.message;
      if (!message || typeof message !== 'object') {
        throw new Error('Invalid message payload');
      }
      const messageId = requireNonEmptyString(message.id, 'message.id');
      const sessionId = requireNonEmptyString(message.sessionId, 'message.sessionId');
      assertPersistedSessionId(sessionId, 'chat message');
      const dedupedMessages = dedupeChatItemsById(currentMessages);
      const existing = dedupedMessages.find((item) => item.id === messageId);
      if (existing && existing.sessionId !== sessionId) {
        throw new Error(
          `Message ${messageId} belongs to session ${existing.sessionId}, cannot reassign to ${sessionId}`,
        );
      }

      const clonedMessage = cloneChatValue(message);
      const upserted = upsertChatItemById(dedupedMessages, clonedMessage);
      const retained = retainLatestChatMessagesPerSession(upserted);
      nextMessages = retained.messages;

      if (retained.droppedMessageIds.size > 0) {
        const pruned = pruneUnreachableProposalsAndExecutions({
          proposals: currentProposals,
          executions: currentExecutions,
          droppedMessageIds: retained.droppedMessageIds,
        });
        nextProposals = pruned.proposals;
        nextExecutions = pruned.executions;
      }
      break;
    }

    case 'saveProposals': {
      if (!Array.isArray(mutation.proposals)) {
        throw new Error('Invalid proposals payload');
      }
      if (mutation.proposals.length === 0) {
        break;
      }

      const dedupedMessages = dedupeChatItemsById(currentMessages);
      const messageById = new Map(dedupedMessages.map((message) => [message.id, message]));
      let workingProposals = dedupeChatItemsById(currentProposals);

      for (const proposal of mutation.proposals) {
        if (!proposal || typeof proposal !== 'object') {
          throw new Error('Invalid proposal item');
        }
        const proposalId = requireNonEmptyString(proposal.id, 'proposal.id');
        const sessionId = requireNonEmptyString(proposal.sessionId, 'proposal.sessionId');
        assertPersistedSessionId(sessionId, 'chat proposal');
        const messageId = requireNonEmptyString(proposal.messageId, 'proposal.messageId');

        const existingProposal = workingProposals.find((item) => item.id === proposalId);
        if (existingProposal && existingProposal.sessionId !== sessionId) {
          throw new Error(
            `Proposal ${proposalId} belongs to session ${existingProposal.sessionId}, cannot reassign to ${sessionId}`,
          );
        }

        if (messageId !== 'assistant-message-pending') {
          const boundMessage = messageById.get(messageId);
          if (boundMessage && boundMessage.sessionId !== sessionId) {
            throw new Error(
              `Proposal ${proposalId} messageId ${messageId} belongs to session ${boundMessage.sessionId}, not ${sessionId}`,
            );
          }
        }

        workingProposals = upsertChatItemById(workingProposals, cloneChatValue(proposal));
      }

      nextProposals = workingProposals;
      break;
    }

    case 'saveExecution': {
      const execution = mutation.execution;
      if (!execution || typeof execution !== 'object') {
        throw new Error('Invalid execution payload');
      }
      const executionId = requireNonEmptyString(execution.id, 'execution.id');
      const proposalId = requireNonEmptyString(execution.proposalId, 'execution.proposalId');
      if (typeof execution.sessionId === 'string' && execution.sessionId.trim()) {
        assertPersistedSessionId(execution.sessionId, 'chat execution');
      }
      const dedupedExecutions = dedupeChatItemsById(currentExecutions);
      const existingExecution = dedupedExecutions.find((item) => item.id === executionId);
      if (existingExecution && existingExecution.proposalId !== proposalId) {
        throw new Error(
          `Execution ${executionId} belongs to proposal ${existingExecution.proposalId}, cannot reassign to ${proposalId}`,
        );
      }

      nextExecutions = upsertChatItemById(dedupedExecutions, cloneChatValue(execution));
      break;
    }

    case 'updateProposalStatus': {
      const proposalId = requireNonEmptyString(mutation.proposalId, 'proposalId');
      const patch = mutation.patch as ChatProposalStatusPatch & {
        id?: unknown;
        sessionId?: unknown;
        messageId?: unknown;
      };
      if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
        throw new Error('Invalid proposal status patch');
      }
      requireNonEmptyString(patch.status, 'patch.status');

      const dedupedProposals = dedupeChatItemsById(currentProposals);
      nextProposals = dedupedProposals.map((proposal) => {
        if (proposal.id !== proposalId) {
          return proposal;
        }
        if (patch.sessionId !== undefined && patch.sessionId !== proposal.sessionId) {
          throw new Error(
            `Proposal ${proposalId} belongs to session ${proposal.sessionId}, cannot reassign to ${String(patch.sessionId)}`,
          );
        }
        if (patch.messageId !== undefined && patch.messageId !== proposal.messageId) {
          throw new Error(
            `Proposal ${proposalId} messageId ${proposal.messageId} cannot be reassigned`,
          );
        }
        return {
          ...proposal,
          status: patch.status,
          ...('failureMessage' in patch ? { failureMessage: patch.failureMessage } : {}),
          id: proposal.id,
          sessionId: proposal.sessionId,
          messageId: proposal.messageId,
        };
      });
      break;
    }

    case 'patchMessage': {
      const messageId = requireNonEmptyString(mutation.messageId, 'messageId');
      const patch = mutation.patch as ChatMessagePatch & {
        id?: unknown;
        sessionId?: unknown;
      };
      if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
        throw new Error('Invalid message patch');
      }

      const clonedPatch = cloneChatValue(patch);
      const dedupedMessages = dedupeChatItemsById(currentMessages);
      nextMessages = dedupedMessages.map((message) => {
        if (message.id !== messageId) {
          return message;
        }
        if (clonedPatch.sessionId !== undefined && clonedPatch.sessionId !== message.sessionId) {
          throw new Error(
            `Message ${messageId} belongs to session ${message.sessionId}, cannot reassign to ${String(clonedPatch.sessionId)}`,
          );
        }
        return {
          ...message,
          ...clonedPatch,
          id: message.id,
          sessionId: message.sessionId,
        };
      });
      break;
    }

    default: {
      const exhaustiveCheck: never = mutation;
      throw new Error(`Unsupported chat mutation type: ${String((exhaustiveCheck as { type?: unknown })?.type)}`);
    }
  }

  const nextCollections: ChatCollectionsSnapshot = {
    aiChatSessions: nextSessions,
    aiChatMessages: nextMessages,
    aiActionProposals: nextProposals,
    aiActionExecutions: nextExecutions,
  };

  const previousCollections: ChatCollectionsSnapshot = {
    aiChatSessions: currentSessions,
    aiChatMessages: currentMessages,
    aiActionProposals: currentProposals,
    aiActionExecutions: currentExecutions,
  };

  const changedKeys = CHAT_COLLECTION_KEYS.filter(
    (key) => !isChatValueEqual(previousCollections[key], nextCollections[key]),
  );

  return {
    changedKeys,
    collections: {
      aiChatSessions: cloneChatValue(nextSessions),
      aiChatMessages: cloneChatValue(nextMessages),
      aiActionProposals: cloneChatValue(nextProposals),
      aiActionExecutions: cloneChatValue(nextExecutions),
    },
  };
};
