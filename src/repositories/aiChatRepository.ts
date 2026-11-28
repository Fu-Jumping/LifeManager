import { appRepository, type AppRepository } from './appRepository';
import type {
  AIActionExecution,
  AIActionProposal,
  AIChatMessage,
  AIChatSession,
} from '../types/ai';

export interface AIChatRepository {
  readSessions(): Promise<AIChatSession[]>;
  readActiveSessions(): Promise<AIChatSession[]>;
  readMessages(sessionId: string): Promise<AIChatMessage[]>;
  readProposals(sessionId: string): Promise<AIActionProposal[]>;
  readExecutions(sessionId: string): Promise<AIActionExecution[]>;
  readAllExecutions(): Promise<AIActionExecution[]>;
  saveSession(session: AIChatSession): Promise<AIChatSession[]>;
  archiveSession(sessionId: string, archivedAt: string): Promise<AIChatSession[]>;
  markContextCleared(sessionId: string, clearedAt: string): Promise<{
    sessions: AIChatSession[];
    messages: AIChatMessage[];
  }>;
  clearSessionMessages(sessionId: string, clearedAt: string): Promise<{
    messages: AIChatMessage[];
    proposals: AIActionProposal[];
    executions: AIActionExecution[];
  }>;
  appendMessage(message: AIChatMessage): Promise<AIChatMessage[]>;
  saveProposals(proposals: AIActionProposal[]): Promise<AIActionProposal[]>;
  saveExecution(execution: AIActionExecution): Promise<AIActionExecution[]>;
  updateProposalStatus(
    proposalId: string,
    patch: Pick<AIActionProposal, 'status'> & Partial<Pick<AIActionProposal, 'failureMessage'>>,
  ): Promise<AIActionProposal[]>;
  /** 定向补丁单条消息（H5：确认候选后同步 candidate-set 块，防恢复复活）。 */
  patchMessage(
    messageId: string,
    patch: Partial<Omit<AIChatMessage, 'id' | 'sessionId'>>,
  ): Promise<AIChatMessage[]>;
}

const ensureArray = <T>(value: T[] | undefined | null): T[] =>
  Array.isArray(value) ? value : [];

// 对话列表成为一等入口后，活跃会话按用户主动创建计；归档不删除，只移出列表。
export const MAX_ACTIVE_CHAT_SESSIONS = 100;
// 每个会话各自保留最近 N 条可见消息，避免多会话互相挤掉历史。
export const MAX_CHAT_MESSAGES_PER_SESSION = 200;

const upsertById = <T extends { id: string }>(items: T[], nextItem: T): T[] => {
  const index = items.findIndex((item) => item.id === nextItem.id);
  if (index < 0) {
    return [...items, nextItem];
  }

  return items.map((item) => (item.id === nextItem.id ? nextItem : item));
};

const compareUpdatedDesc = (left: AIChatSession, right: AIChatSession): number =>
  right.updatedAt.localeCompare(left.updatedAt) || right.createdAt.localeCompare(left.createdAt);

const compareCreatedAsc = (
  left: Pick<AIChatMessage, 'createdAt' | 'id'>,
  right: Pick<AIChatMessage, 'createdAt' | 'id'>,
): number => left.createdAt.localeCompare(right.createdAt) || left.id.localeCompare(right.id);

const applySessionRetention = (
  sessions: AIChatSession[],
  archivedAt: string,
): AIChatSession[] => {
  const activeSessions = sessions
    .filter((session) => !session.archivedAt)
    .sort(compareUpdatedDesc);
  const retainedActiveIds = new Set(
    activeSessions.slice(0, MAX_ACTIVE_CHAT_SESSIONS).map((session) => session.id),
  );

  return sessions.map((session) => {
    if (session.archivedAt || retainedActiveIds.has(session.id)) {
      return session;
    }

    return {
      ...session,
      archivedAt,
      updatedAt: archivedAt,
    };
  });
};

const retainLatestMessagesPerSession = (messages: AIChatMessage[]): AIChatMessage[] => {
  const sessions = new Map<string, AIChatMessage[]>();
  for (const message of messages) {
    const bucket = sessions.get(message.sessionId);
    if (bucket) {
      bucket.push(message);
    } else {
      sessions.set(message.sessionId, [message]);
    }
  }

  const droppedIds = new Set<string>();
  for (const bucket of sessions.values()) {
    if (bucket.length <= MAX_CHAT_MESSAGES_PER_SESSION) {
      continue;
    }

    for (const message of [...bucket]
      .sort(compareCreatedAsc)
      .slice(0, bucket.length - MAX_CHAT_MESSAGES_PER_SESSION)) {
      droppedIds.add(message.id);
    }
  }

  if (droppedIds.size === 0) {
    return messages;
  }

  return messages.filter((message) => !droppedIds.has(message.id));
};

export const createAIChatRepository = (
  deps: { appRepo?: AppRepository } = {},
): AIChatRepository => {
  const appRepo = deps.appRepo ?? appRepository;

  const readAllSessions = async (): Promise<AIChatSession[]> =>
    ensureArray(await appRepo.readCollection('aiChatSessions'));

  const readAllMessages = async (): Promise<AIChatMessage[]> =>
    ensureArray(await appRepo.readCollection('aiChatMessages'));

  const readAllProposals = async (): Promise<AIActionProposal[]> =>
    ensureArray(await appRepo.readCollection('aiActionProposals'));

  const readAllExecutions = async (): Promise<AIActionExecution[]> =>
    ensureArray(await appRepo.readCollection('aiActionExecutions'));

  return {
    readSessions: readAllSessions,
    readAllExecutions: async () => {
      const executions = await readAllExecutions();
      return executions.filter((execution) => !execution.clearedAt);
    },
    readActiveSessions: async () => {
      const sessions = await readAllSessions();
      return sessions
        .filter((session) => !session.archivedAt)
        .sort(compareUpdatedDesc);
    },
    readMessages: async (sessionId) => {
      const messages = await readAllMessages();
      return messages
        .filter((message) => message.sessionId === sessionId && !message.clearedAt)
        .sort(compareCreatedAsc);
    },
    readProposals: async (sessionId) => {
      const [proposals, messages] = await Promise.all([
        readAllProposals(),
        readAllMessages(),
      ]);
      const visibleMessageIds = new Set(
        messages
          .filter((message) => message.sessionId === sessionId && !message.clearedAt)
          .map((message) => message.id),
      );

      return proposals.filter((proposal) => (
        proposal.sessionId === sessionId
        && !proposal.clearedAt
        && (
          proposal.messageId === 'assistant-message-pending'
          || visibleMessageIds.has(proposal.messageId)
        )
      ));
    },
    readExecutions: async (sessionId) => {
      const [proposals, executions] = await Promise.all([
        (async () => {
          const allProposals = await readAllProposals();
          const messages = await readAllMessages();
          const visibleMessageIds = new Set(
            messages
              .filter((message) => message.sessionId === sessionId && !message.clearedAt)
              .map((message) => message.id),
          );
          return allProposals.filter((proposal) => (
            proposal.sessionId === sessionId
            && !proposal.clearedAt
            && (
              proposal.messageId === 'assistant-message-pending'
              || visibleMessageIds.has(proposal.messageId)
            )
          ));
        })(),
        readAllExecutions(),
      ]);
      const proposalIds = new Set(
        proposals.map((proposal) => proposal.id),
      );

      return executions.filter((execution) =>
        !execution.clearedAt && proposalIds.has(execution.proposalId));
    },
    saveSession: async (session) => {
      const sessions = await readAllSessions();
      const nextSessions = applySessionRetention(
        upsertById(sessions, session),
        session.updatedAt,
      );
      await appRepo.writeCollection('aiChatSessions', nextSessions);
      return nextSessions;
    },
    archiveSession: async (sessionId, archivedAt) => {
      const sessions = await readAllSessions();
      const nextSessions = sessions.map((session) => (
        session.id === sessionId
          ? {
              ...session,
              archivedAt,
              updatedAt: archivedAt,
            }
          : session
      ));
      await appRepo.writeCollection('aiChatSessions', nextSessions);
      return nextSessions;
    },
    markContextCleared: async (sessionId, clearedAt) => {
      const [sessions, messages] = await Promise.all([
        readAllSessions(),
        readAllMessages(),
      ]);
      const nextSessions = sessions.map((session) => (
        session.id === sessionId
          ? {
              ...session,
              contextClearedAt: clearedAt,
              updatedAt: clearedAt,
            }
          : session
      ));
      const nextMessages = messages.map((message) => (
        message.sessionId === sessionId && !message.clearedAt
          ? {
              ...message,
              contextExcluded: true,
            }
          : message
      ));

      await appRepo.writeCollection('aiChatSessions', nextSessions);
      await appRepo.writeCollection('aiChatMessages', nextMessages);
      return {
        sessions: nextSessions,
        messages: nextMessages,
      };
    },
    clearSessionMessages: async (sessionId, clearedAt) => {
      const [messages, proposals, executions] = await Promise.all([
        readAllMessages(),
        readAllProposals(),
        readAllExecutions(),
      ]);
      const nextMessages = messages.map((message) => (
        message.sessionId === sessionId && !message.clearedAt
          ? {
              ...message,
              clearedAt,
            }
          : message
      ));
      const nextProposals = proposals.map((proposal) => (
        proposal.sessionId === sessionId && !proposal.clearedAt
          ? {
              ...proposal,
              clearedAt,
            }
          : proposal
      ));
      const clearedProposalIds = new Set(
        nextProposals
          .filter((proposal) => proposal.sessionId === sessionId && proposal.clearedAt === clearedAt)
          .map((proposal) => proposal.id),
      );
      const nextExecutions = executions.map((execution) => (
        clearedProposalIds.has(execution.proposalId) && !execution.clearedAt
          ? {
              ...execution,
              clearedAt,
            }
          : execution
      ));

      await appRepo.writeCollection('aiChatMessages', nextMessages);
      await appRepo.writeCollection('aiActionProposals', nextProposals);
      await appRepo.writeCollection('aiActionExecutions', nextExecutions);
      return {
        messages: nextMessages,
        proposals: nextProposals,
        executions: nextExecutions,
      };
    },
    appendMessage: async (message) => {
      const messages = await readAllMessages();
      // 幂等追加（阶段 1 落库重试的前提）：同 id 消息先移除再追加，重试保存
      // 不会产生重复消息；正常路径（新 id）行为不变。
      const deduped = messages.filter((item) => item.id !== message.id);
      const nextMessages = retainLatestMessagesPerSession([...deduped, message]);
      await appRepo.writeCollection('aiChatMessages', nextMessages);
      return nextMessages;
    },
    saveProposals: async (proposals) => {
      const currentProposals = await readAllProposals();
      const nextProposals = proposals.reduce(
        (items, proposal) => upsertById(items, proposal),
        currentProposals,
      );
      await appRepo.writeCollection('aiActionProposals', nextProposals);
      return nextProposals;
    },
    saveExecution: async (execution) => {
      const executions = await readAllExecutions();
      const nextExecutions = upsertById(executions, execution);
      await appRepo.writeCollection('aiActionExecutions', nextExecutions);
      return nextExecutions;
    },
    updateProposalStatus: async (proposalId, patch) => {
      const proposals = await readAllProposals();
      const nextProposals = proposals.map((proposal) => (
        proposal.id === proposalId
          ? {
              ...proposal,
              ...patch,
            }
          : proposal
      ));
      await appRepo.writeCollection('aiActionProposals', nextProposals);
      return nextProposals;
    },
    patchMessage: async (messageId, patch) => {
      // 阶段 2（H5）：定向补丁单条消息（如确认候选后同步 candidate-set 块），
      // 避免恢复路径把原始消息块整块 hydrate 回内存造成「已确认候选复活」。
      const messages = await readAllMessages();
      const nextMessages = messages.map((message) => (
        message.id === messageId
          ? { ...message, ...patch }
          : message
      ));
      await appRepo.writeCollection('aiChatMessages', nextMessages);
      return nextMessages;
    },
  };
};

export const aiChatRepository = createAIChatRepository();
