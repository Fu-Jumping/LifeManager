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
}

const ensureArray = <T>(value: T[] | undefined | null): T[] =>
  Array.isArray(value) ? value : [];

const MAX_ACTIVE_CHAT_SESSIONS = 20;
const MAX_CHAT_MESSAGES = 200;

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

const retainLatestMessages = (messages: AIChatMessage[]): AIChatMessage[] => {
  if (messages.length <= MAX_CHAT_MESSAGES) {
    return messages;
  }

  const retainedIds = new Set(
    [...messages]
      .sort(compareCreatedAsc)
      .slice(-MAX_CHAT_MESSAGES)
      .map((message) => message.id),
  );

  return messages.filter((message) => retainedIds.has(message.id));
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
      const nextMessages = retainLatestMessages([...messages, message]);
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
  };
};

export const aiChatRepository = createAIChatRepository();
