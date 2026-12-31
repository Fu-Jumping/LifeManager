import { appRepository, type AppRepository } from './appRepository';
import { dispatchDBUpdated } from '../services/dbEvents';
import { invalidateRawDbSnapshot } from '../services/dbSnapshot';
import {
  applyChatCollectionMutation,
  ensureChatArray,
  MAX_ACTIVE_CHAT_SESSIONS,
  MAX_CHAT_MESSAGES_PER_SESSION,
  readFromChatCollections,
  retainLatestChatMessagesPerSession,
  upsertChatItemById,
  type ChatCollectionKey,
  type ChatCollectionMutateResult,
  type ChatCollectionMutation,
  type ChatCollectionReadRequest,
  type ChatCollectionReadResult,
  type ChatCollectionsSnapshot,
} from '../shared/ai/chatCollections';
import type { DBData } from '../types';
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
  renameSession(sessionId: string, title: string): Promise<AIChatSession[]>;
  setSessionPinned(sessionId: string, pinned: boolean, pinnedAt?: string | null): Promise<AIChatSession[]>;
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

export { MAX_ACTIVE_CHAT_SESSIONS, MAX_CHAT_MESSAGES_PER_SESSION };

export interface AIChatBridge {
  dbChatRead: <T extends ChatCollectionReadRequest>(
    request: T,
  ) => Promise<ChatCollectionReadResult<T>>;
  dbChatMutate: (
    mutation: ChatCollectionMutation,
  ) => Promise<ChatCollectionMutateResult>;
}

export interface AIChatRepositoryDeps {
  appRepo?: AppRepository;
  chatBridge?: AIChatBridge;
}

const getWindowChatBridge = (): AIChatBridge | null => {
  if (typeof window === 'undefined') {
    return null;
  }

  const electronAPI = window.electronAPI;
  if (
    typeof electronAPI?.dbChatRead === 'function'
    && typeof electronAPI?.dbChatMutate === 'function'
  ) {
    return {
      dbChatRead: electronAPI.dbChatRead.bind(electronAPI),
      dbChatMutate: electronAPI.dbChatMutate.bind(electronAPI),
    };
  }

  return null;
};

const resolveChatBridge = (deps: AIChatRepositoryDeps): AIChatBridge | null => {
  if (deps.chatBridge) {
    return deps.chatBridge;
  }
  if (deps.appRepo) {
    return null;
  }
  return getWindowChatBridge();
};

const notifyChangedChatCollections = (
  changedKeys: readonly ChatCollectionKey[],
  collections: Partial<ChatCollectionsSnapshot>,
): void => {
  if (changedKeys.length === 0 || typeof window === 'undefined') {
    return;
  }

  invalidateRawDbSnapshot();
  if (typeof window.dispatchEvent !== 'function' || typeof CustomEvent !== 'function') {
    return;
  }

  for (const key of changedKeys) {
    const value = collections[key];
    if (value !== undefined) {
      dispatchDBUpdated(key, value as DBData[typeof key]);
    }
  }
};

export const createAIChatRepository = (
  deps: AIChatRepositoryDeps = {},
): AIChatRepository => {
  const appRepo = deps.appRepo ?? appRepository;
  let fallbackWriteTail: Promise<void> = Promise.resolve();

  const enqueueFallbackWrite = <T,>(task: () => Promise<T>): Promise<T> => {
    const run = fallbackWriteTail.then(task, task);
    fallbackWriteTail = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  };

  const readAllSessions = async (): Promise<AIChatSession[]> =>
    ensureChatArray(await appRepo.readCollection('aiChatSessions'));

  const readAllMessages = async (): Promise<AIChatMessage[]> =>
    ensureChatArray(await appRepo.readCollection('aiChatMessages'));

  const readAllProposals = async (): Promise<AIActionProposal[]> =>
    ensureChatArray(await appRepo.readCollection('aiActionProposals'));

  const readAllExecutions = async (): Promise<AIActionExecution[]> =>
    ensureChatArray(await appRepo.readCollection('aiActionExecutions'));

  const mutateViaBridge = async (
    bridge: AIChatBridge,
    mutation: ChatCollectionMutation,
  ): Promise<ChatCollectionMutateResult> => {
    const result = await bridge.dbChatMutate(mutation);
    notifyChangedChatCollections(result.changedKeys, result.collections);
    return result;
  };

  const writeChangedViaAppRepo = async (
    changedKeys: readonly ChatCollectionKey[],
    collections: ChatCollectionsSnapshot,
  ): Promise<void> => {
    if (changedKeys.length === 0) {
      return;
    }
    if (changedKeys.length > 1 && typeof appRepo.writeCollections === 'function') {
      const patch: Partial<DBData> = {};
      for (const key of changedKeys) {
        (patch as Record<ChatCollectionKey, ChatCollectionsSnapshot[ChatCollectionKey]>)[key] =
          collections[key];
      }
      await appRepo.writeCollections(patch);
      return;
    }
    for (const key of changedKeys) {
      await appRepo.writeCollection(key, collections[key]);
    }
  };

  return {
    readSessions: async () => {
      const bridge = resolveChatBridge(deps);
      if (bridge) {
        return bridge.dbChatRead({ target: 'sessions' });
      }
      const sessions = await readAllSessions();
      return readFromChatCollections({ aiChatSessions: sessions }, { target: 'sessions' });
    },
    readAllExecutions: async () => {
      const bridge = resolveChatBridge(deps);
      if (bridge) {
        return bridge.dbChatRead({ target: 'allExecutions' });
      }
      const executions = await readAllExecutions();
      return readFromChatCollections({ aiActionExecutions: executions }, { target: 'allExecutions' });
    },
    readActiveSessions: async () => {
      const bridge = resolveChatBridge(deps);
      if (bridge) {
        return bridge.dbChatRead({ target: 'activeSessions' });
      }
      const sessions = await readAllSessions();
      return readFromChatCollections({ aiChatSessions: sessions }, { target: 'activeSessions' });
    },
    readMessages: async (sessionId) => {
      const bridge = resolveChatBridge(deps);
      if (bridge) {
        return bridge.dbChatRead({ target: 'messages', sessionId });
      }
      const messages = await readAllMessages();
      return readFromChatCollections(
        { aiChatMessages: messages },
        { target: 'messages', sessionId },
      );
    },
    readProposals: async (sessionId) => {
      const bridge = resolveChatBridge(deps);
      if (bridge) {
        return bridge.dbChatRead({ target: 'proposals', sessionId });
      }
      const [proposals, messages] = await Promise.all([
        readAllProposals(),
        readAllMessages(),
      ]);
      return readFromChatCollections(
        { aiActionProposals: proposals, aiChatMessages: messages },
        { target: 'proposals', sessionId },
      );
    },
    readExecutions: async (sessionId) => {
      const bridge = resolveChatBridge(deps);
      if (bridge) {
        return bridge.dbChatRead({ target: 'executions', sessionId });
      }
      const [proposals, messages, executions] = await Promise.all([
        readAllProposals(),
        readAllMessages(),
        readAllExecutions(),
      ]);
      return readFromChatCollections(
        {
          aiActionProposals: proposals,
          aiChatMessages: messages,
          aiActionExecutions: executions,
        },
        { target: 'executions', sessionId },
      );
    },
    saveSession: async (session) => {
      const bridge = resolveChatBridge(deps);
      if (bridge) {
        const result = await mutateViaBridge(bridge, { type: 'saveSession', session });
        return ensureChatArray(result.collections.aiChatSessions);
      }

      return enqueueFallbackWrite(async () => {
        const sessions = await readAllSessions();
        const result = applyChatCollectionMutation(
          { aiChatSessions: sessions },
          { type: 'saveSession', session },
        );
        await writeChangedViaAppRepo(result.changedKeys, result.collections);
        return result.collections.aiChatSessions;
      });
    },
    renameSession: async (sessionId, title) => {
      const bridge = resolveChatBridge(deps);
      if (bridge) {
        const result = await mutateViaBridge(bridge, {
          type: 'renameSession',
          sessionId,
          title,
        });
        return ensureChatArray(result.collections.aiChatSessions);
      }

      return enqueueFallbackWrite(async () => {
        const sessions = await readAllSessions();
        const result = applyChatCollectionMutation(
          { aiChatSessions: sessions },
          { type: 'renameSession', sessionId, title },
        );
        await writeChangedViaAppRepo(result.changedKeys, result.collections);
        return result.collections.aiChatSessions;
      });
    },
    setSessionPinned: async (sessionId, pinned, pinnedAt = null) => {
      const resolvedPinnedAt = pinned ? (pinnedAt || new Date().toISOString()) : null;
      const bridge = resolveChatBridge(deps);
      if (bridge) {
        const result = await mutateViaBridge(bridge, {
          type: 'setSessionPinned',
          sessionId,
          pinned,
          pinnedAt: resolvedPinnedAt,
        });
        return ensureChatArray(result.collections.aiChatSessions);
      }

      return enqueueFallbackWrite(async () => {
        const sessions = await readAllSessions();
        const result = applyChatCollectionMutation(
          { aiChatSessions: sessions },
          { type: 'setSessionPinned', sessionId, pinned, pinnedAt: resolvedPinnedAt },
        );
        await writeChangedViaAppRepo(result.changedKeys, result.collections);
        return result.collections.aiChatSessions;
      });
    },
    archiveSession: async (sessionId, archivedAt) => {
      const bridge = resolveChatBridge(deps);
      if (bridge) {
        const result = await mutateViaBridge(bridge, {
          type: 'archiveSession',
          sessionId,
          archivedAt,
        });
        return ensureChatArray(result.collections.aiChatSessions);
      }

      return enqueueFallbackWrite(async () => {
        const sessions = await readAllSessions();
        const result = applyChatCollectionMutation(
          { aiChatSessions: sessions },
          { type: 'archiveSession', sessionId, archivedAt },
        );
        await writeChangedViaAppRepo(result.changedKeys, result.collections);
        return result.collections.aiChatSessions;
      });
    },
    markContextCleared: async (sessionId, clearedAt) => {
      const bridge = resolveChatBridge(deps);
      if (bridge) {
        const result = await mutateViaBridge(bridge, {
          type: 'markContextCleared',
          sessionId,
          clearedAt,
        });
        return {
          sessions: ensureChatArray(result.collections.aiChatSessions),
          messages: ensureChatArray(result.collections.aiChatMessages),
        };
      }

      return enqueueFallbackWrite(async () => {
        const [sessions, messages] = await Promise.all([
          readAllSessions(),
          readAllMessages(),
        ]);
        const result = applyChatCollectionMutation(
          { aiChatSessions: sessions, aiChatMessages: messages },
          { type: 'markContextCleared', sessionId, clearedAt },
        );
        await writeChangedViaAppRepo(result.changedKeys, result.collections);
        return {
          sessions: result.collections.aiChatSessions,
          messages: result.collections.aiChatMessages,
        };
      });
    },
    clearSessionMessages: async (sessionId, clearedAt) => {
      const bridge = resolveChatBridge(deps);
      if (bridge) {
        const result = await mutateViaBridge(bridge, {
          type: 'clearSessionMessages',
          sessionId,
          clearedAt,
        });
        return {
          messages: ensureChatArray(result.collections.aiChatMessages),
          proposals: ensureChatArray(result.collections.aiActionProposals),
          executions: ensureChatArray(result.collections.aiActionExecutions),
        };
      }

      return enqueueFallbackWrite(async () => {
        const [messages, proposals, executions] = await Promise.all([
          readAllMessages(),
          readAllProposals(),
          readAllExecutions(),
        ]);
        const result = applyChatCollectionMutation(
          {
            aiChatMessages: messages,
            aiActionProposals: proposals,
            aiActionExecutions: executions,
          },
          { type: 'clearSessionMessages', sessionId, clearedAt },
        );
        await writeChangedViaAppRepo(result.changedKeys, result.collections);
        return {
          messages: result.collections.aiChatMessages,
          proposals: result.collections.aiActionProposals,
          executions: result.collections.aiActionExecutions,
        };
      });
    },
    appendMessage: async (message) => {
      const bridge = resolveChatBridge(deps);
      if (bridge) {
        const result = await mutateViaBridge(bridge, { type: 'appendMessage', message });
        return ensureChatArray(result.collections.aiChatMessages);
      }

      return enqueueFallbackWrite(async () => {
        const messages = await readAllMessages();
        const previewRetained = retainLatestChatMessagesPerSession(
          upsertChatItemById(messages, message),
        );
        const [proposals, executions] = previewRetained.droppedMessageIds.size > 0
          ? await Promise.all([readAllProposals(), readAllExecutions()])
          : [[], []];

        const result = applyChatCollectionMutation(
          {
            aiChatMessages: messages,
            aiActionProposals: proposals,
            aiActionExecutions: executions,
          },
          { type: 'appendMessage', message },
        );
        await writeChangedViaAppRepo(result.changedKeys, result.collections);
        return result.collections.aiChatMessages;
      });
    },
    saveProposals: async (proposals) => {
      const bridge = resolveChatBridge(deps);
      if (bridge) {
        const result = await mutateViaBridge(bridge, { type: 'saveProposals', proposals });
        return ensureChatArray(result.collections.aiActionProposals);
      }

      return enqueueFallbackWrite(async () => {
        const [currentProposals, currentMessages] = await Promise.all([
          readAllProposals(),
          readAllMessages(),
        ]);
        const result = applyChatCollectionMutation(
          {
            aiActionProposals: currentProposals,
            aiChatMessages: currentMessages,
          },
          { type: 'saveProposals', proposals },
        );
        await writeChangedViaAppRepo(result.changedKeys, result.collections);
        return result.collections.aiActionProposals;
      });
    },
    saveExecution: async (execution) => {
      const bridge = resolveChatBridge(deps);
      if (bridge) {
        const result = await mutateViaBridge(bridge, { type: 'saveExecution', execution });
        return ensureChatArray(result.collections.aiActionExecutions);
      }

      return enqueueFallbackWrite(async () => {
        const [executions, proposals, messages] = await Promise.all([
          readAllExecutions(),
          readAllProposals(),
          readAllMessages(),
        ]);
        const result = applyChatCollectionMutation(
          {
            aiActionExecutions: executions,
            aiActionProposals: proposals,
            aiChatMessages: messages,
          },
          { type: 'saveExecution', execution },
        );
        await writeChangedViaAppRepo(result.changedKeys, result.collections);
        return result.collections.aiActionExecutions;
      });
    },
    updateProposalStatus: async (proposalId, patch) => {
      const bridge = resolveChatBridge(deps);
      if (bridge) {
        const result = await mutateViaBridge(bridge, {
          type: 'updateProposalStatus',
          proposalId,
          patch,
        });
        return ensureChatArray(result.collections.aiActionProposals);
      }

      return enqueueFallbackWrite(async () => {
        const proposals = await readAllProposals();
        const result = applyChatCollectionMutation(
          { aiActionProposals: proposals },
          { type: 'updateProposalStatus', proposalId, patch },
        );
        await writeChangedViaAppRepo(result.changedKeys, result.collections);
        return result.collections.aiActionProposals;
      });
    },
    patchMessage: async (messageId, patch) => {
      const bridge = resolveChatBridge(deps);
      if (bridge) {
        const result = await mutateViaBridge(bridge, {
          type: 'patchMessage',
          messageId,
          patch,
        });
        return ensureChatArray(result.collections.aiChatMessages);
      }

      return enqueueFallbackWrite(async () => {
        const messages = await readAllMessages();
        const result = applyChatCollectionMutation(
          { aiChatMessages: messages },
          { type: 'patchMessage', messageId, patch },
        );
        await writeChangedViaAppRepo(result.changedKeys, result.collections);
        return result.collections.aiChatMessages;
      });
    },
  };
};

export const aiChatRepository = createAIChatRepository();
