// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  MAX_ACTIVE_CHAT_SESSIONS,
  MAX_CHAT_MESSAGES_PER_SESSION,
  aiChatRepository,
  createAIChatRepository,
} from './aiChatRepository';
import {
  createChatCollectionsStore,
  type ChatStoreHandle,
} from '../../electron/storage/chatCollections';
import {
  getChatMutationReturnCollectionKeys,
  pickChatCollections,
  type ChatCollectionKey,
} from '../shared/ai/chatCollections';
import type {
  AIActionExecution,
  AIActionProposal,
  AIChatMessage,
  AIChatSession,
} from '../types/ai';

const NOW = '2026-05-24T09:00:00.000Z';

const createSession = (id: string, title = 'AI 助手'): AIChatSession => ({
  id,
  title,
  source: 'ai-assistant',
  createdAt: NOW,
  updatedAt: NOW,
  archivedAt: null,
});

const createMessage = (id: string, sessionId: string): AIChatMessage => ({
  id,
  sessionId,
  role: 'user',
  createdAt: NOW,
  status: 'complete',
  blocks: [{ kind: 'text', text: '你好' }],
});

const createProposal = (
  id: string,
  sessionId = 'session-1',
  messageId = 'message-1',
): AIActionProposal => ({
  id,
  sessionId,
  messageId,
  toolName: 'task.updateFields',
  title: '调整任务日期',
  summary: '改到明天',
  arguments: { taskId: 'task-export-1', planDate: '2026-05-25' },
  riskLevel: 'low',
  executionMode: 'auto',
  confidence: 0.9,
  targetRefs: [],
  createdAt: NOW,
  status: 'pending',
});

const createExecution = (id: string, proposalId = 'proposal-1'): AIActionExecution => ({
  id,
  proposalId,
  executedAt: NOW,
  executor: 'auto',
  commandName: 'task.updateFields',
  resultSummary: '已改到明天',
  undoAvailable: true,
});

const createRepository = (collections: {
  aiChatSessions?: AIChatSession[];
  aiChatMessages?: AIChatMessage[];
  aiActionProposals?: AIActionProposal[];
  aiActionExecutions?: AIActionExecution[];
} = {}) => {
  const state = {
    aiChatSessions: collections.aiChatSessions,
    aiChatMessages: collections.aiChatMessages,
    aiActionProposals: collections.aiActionProposals,
    aiActionExecutions: collections.aiActionExecutions ?? [],
  };
  const writeCollection = vi.fn(async (key: keyof typeof state, value: unknown) => {
    state[key] = value as never;
    return state;
  });

  return {
    repository: createAIChatRepository({
      appRepo: {
        readSnapshot: vi.fn(),
        readCollection: vi.fn(async (key: keyof typeof state) => state[key]),
        writeCollection,
        replaceSnapshot: vi.fn(),
        updateCollection: vi.fn(),
      } as never,
    }),
    state,
    writeCollection,
  };
};

describe('aiChatRepository', () => {
  it('returns empty arrays when chat collections are absent', async () => {
    const { repository } = createRepository();

    await expect(repository.readSessions()).resolves.toEqual([]);
    await expect(repository.readMessages('session-1')).resolves.toEqual([]);
    await expect(repository.readProposals('session-1')).resolves.toEqual([]);
    await expect(repository.readExecutions('session-1')).resolves.toEqual([]);
  });

  it('inserts and updates sessions by id', async () => {
    const { repository, state } = createRepository();

    await repository.saveSession(createSession('session-1', '旧标题'));
    await repository.saveSession(createSession('session-1', '新标题'));

    expect(state.aiChatSessions).toHaveLength(1);
    expect(state.aiChatSessions?.[0]?.title).toBe('新标题');
  });

  it('appends messages without dropping previous messages', async () => {
    const { repository, state } = createRepository({
      aiChatMessages: [createMessage('message-1', 'session-1')],
    });

    await repository.appendMessage(createMessage('message-2', 'session-1'));

    expect(state.aiChatMessages?.map((message) => message.id)).toEqual([
      'message-1',
      'message-2',
    ]);
  });

  it('updates proposal status without mutating unrelated proposals', async () => {
    const { repository, state } = createRepository({
      aiActionProposals: [
        createProposal('proposal-1'),
        createProposal('proposal-2'),
      ],
    });

    await repository.updateProposalStatus('proposal-1', {
      status: 'failed',
      failureMessage: '执行失败',
    });

    expect(state.aiActionProposals?.find((proposal) => proposal.id === 'proposal-1')).toMatchObject({
      status: 'failed',
      failureMessage: '执行失败',
    });
    expect(state.aiActionProposals?.find((proposal) => proposal.id === 'proposal-2')?.status).toBe(
      'pending',
    );
  });

  it('archives sessions instead of deleting them', async () => {
    const { repository, state } = createRepository({
      aiChatSessions: [createSession('session-1')],
    });

    await repository.archiveSession('session-1', '2026-05-24T10:00:00.000Z');

    expect(state.aiChatSessions?.[0]?.archivedAt).toBe('2026-05-24T10:00:00.000Z');
  });

  it('reads active sessions without archived sessions', async () => {
    const archivedSession = {
      ...createSession('session-archived'),
      archivedAt: '2026-05-24T10:00:00.000Z',
    };
    const { repository } = createRepository({
      aiChatSessions: [
        archivedSession,
        createSession('session-active-old'),
        {
          ...createSession('session-active-new'),
          updatedAt: '2026-05-24T11:00:00.000Z',
        },
      ],
    });

    await expect(repository.readActiveSessions()).resolves.toEqual([
      expect.objectContaining({ id: 'session-active-new' }),
      expect.objectContaining({ id: 'session-active-old' }),
    ]);
  });

  it('marks visible messages as excluded from future context without hiding them', async () => {
    const { repository, state } = createRepository({
      aiChatSessions: [createSession('session-1')],
      aiChatMessages: [
        createMessage('message-1', 'session-1'),
        createMessage('message-2', 'session-1'),
      ],
    });

    await repository.markContextCleared('session-1', '2026-05-24T10:00:00.000Z');

    expect(state.aiChatSessions?.[0]).toMatchObject({
      contextClearedAt: '2026-05-24T10:00:00.000Z',
      updatedAt: '2026-05-24T10:00:00.000Z',
    });
    await expect(repository.readMessages('session-1')).resolves.toEqual([
      expect.objectContaining({ id: 'message-1', contextExcluded: true }),
      expect.objectContaining({ id: 'message-2', contextExcluded: true }),
    ]);
  });

  it('clears visible topic messages while preserving raw audit records', async () => {
    const { repository, state } = createRepository({
      aiChatSessions: [createSession('session-1')],
      aiChatMessages: [
        createMessage('message-1', 'session-1'),
        createMessage('message-2', 'session-1'),
      ],
      aiActionProposals: [
        createProposal('proposal-1', 'session-1', 'message-2'),
      ],
      aiActionExecutions: [
        createExecution('execution-1', 'proposal-1'),
      ],
    });

    await repository.clearSessionMessages('session-1', '2026-05-24T10:00:00.000Z');

    await expect(repository.readMessages('session-1')).resolves.toEqual([]);
    await expect(repository.readProposals('session-1')).resolves.toEqual([]);
    await expect(repository.readExecutions('session-1')).resolves.toEqual([]);
    expect(state.aiChatMessages?.map((message) => message.clearedAt)).toEqual([
      '2026-05-24T10:00:00.000Z',
      '2026-05-24T10:00:00.000Z',
    ]);
    expect(state.aiActionProposals?.[0]?.clearedAt).toBe('2026-05-24T10:00:00.000Z');
    expect(state.aiActionExecutions?.[0]?.clearedAt).toBe('2026-05-24T10:00:00.000Z');
  });

  it('archives sessions beyond the latest active session cap', async () => {
    const sessions = Array.from({ length: MAX_ACTIVE_CHAT_SESSIONS }, (_, index) => ({
      ...createSession(`session-${String(index + 1).padStart(3, '0')}`),
      updatedAt: `2026-05-24T${String(Math.floor(index / 24)).padStart(2, '0')}:${String(index % 24).padStart(2, '0')}:00.000Z`,
    }));
    const { repository, state } = createRepository({
      aiChatSessions: sessions,
    });

    await repository.saveSession({
      ...createSession('session-newest'),
      updatedAt: '2026-05-25T00:00:00.000Z',
    });

    const activeSessions = state.aiChatSessions?.filter((session) => !session.archivedAt) ?? [];
    expect(activeSessions).toHaveLength(MAX_ACTIVE_CHAT_SESSIONS);
    const evictedArchivedAt = state.aiChatSessions?.find((session) => session.id === 'session-001')?.archivedAt;
    expect(typeof evictedArchivedAt).toBe('string');
    expect(Number.isFinite(Date.parse(evictedArchivedAt ?? ''))).toBe(true);
    expect(state.aiChatSessions?.find((session) => session.id === 'session-newest')?.archivedAt).toBe(
      null,
    );
  });

  it('keeps the latest two hundred visible messages per session without cross-session loss', async () => {
    const sessionOneMessages = Array.from({ length: MAX_CHAT_MESSAGES_PER_SESSION }, (_, index) => ({
      ...createMessage(`message-a-${String(index + 1).padStart(3, '0')}`, 'session-1'),
      createdAt: `2026-05-23T00:${String(Math.floor(index / 60)).padStart(2, '0')}:${String(index % 60).padStart(2, '0')}.000Z`,
    }));
    const { repository, state } = createRepository({
      aiChatMessages: sessionOneMessages,
    });

    await repository.appendMessage({
      ...createMessage('message-b-001', 'session-2'),
      createdAt: '2026-05-25T00:00:00.000Z',
    });

    const sessionOneRetained = state.aiChatMessages?.filter((message) => message.sessionId === 'session-1') ?? [];
    const sessionTwoRetained = state.aiChatMessages?.filter((message) => message.sessionId === 'session-2') ?? [];
    expect(sessionOneRetained).toHaveLength(MAX_CHAT_MESSAGES_PER_SESSION);
    expect(sessionOneRetained.some((message) => message.id === 'message-a-001')).toBe(true);
    expect(sessionTwoRetained.map((message) => message.id)).toEqual(['message-b-001']);
  });

  it('trims only the oldest messages of the session that exceeds the per-session cap', async () => {
    const sessionTwoMessages = Array.from({ length: MAX_CHAT_MESSAGES_PER_SESSION }, (_, index) => ({
      ...createMessage(`message-b-${String(index + 1).padStart(3, '0')}`, 'session-2'),
      createdAt: `2026-05-24T00:${String(Math.floor(index / 60)).padStart(2, '0')}:${String(index % 60).padStart(2, '0')}.000Z`,
    }));
    const { repository, state } = createRepository({
      aiChatMessages: [
        { ...createMessage('message-a-001', 'session-1'), createdAt: '2026-05-23T00:00:00.000Z' },
        ...sessionTwoMessages,
      ],
    });

    await repository.appendMessage({
      ...createMessage('message-b-201', 'session-2'),
      createdAt: '2026-05-25T00:00:00.000Z',
    });

    const sessionTwoRetained = state.aiChatMessages?.filter((message) => message.sessionId === 'session-2') ?? [];
    expect(sessionTwoRetained).toHaveLength(MAX_CHAT_MESSAGES_PER_SESSION);
    expect(sessionTwoRetained.some((message) => message.id === 'message-b-001')).toBe(false);
    expect(sessionTwoRetained.some((message) => message.id === 'message-b-201')).toBe(true);
    expect(state.aiChatMessages?.some((message) => message.id === 'message-a-001')).toBe(true);
  });
});

describe('阶段 1（2026-10-28）：appendMessage 幂等追加（落库重试前提）', () => {
  it('同 id 消息重复追加只保留一条（重试保存不产生重复消息）', async () => {
    const { repository, state } = createRepository();

    const message = createMessage('message-retry-1', 'session-1');
    await repository.appendMessage(message);
    await repository.appendMessage({ ...message, text: '重试写入的同一消息' });

    const same = (state.aiChatMessages ?? []).filter((item) => item.id === 'message-retry-1');
    expect(same).toHaveLength(1);
    expect(same[0].text).toBe('重试写入的同一消息');
  });
});

describe('阶段 2（H5）：patchMessage 定向补丁', () => {
  it('按 id 补丁单条消息，其余消息不动', async () => {
    const { repository, state } = createRepository({
      aiChatMessages: [
        createMessage('message-keep', 'session-1'),
        createMessage('message-patch', 'session-1'),
      ],
    });

    await repository.patchMessage('message-patch', {
      blocks: [{ kind: 'text', text: '已同步的块' }],
    });

    const messages = state.aiChatMessages ?? [];
    expect(messages).toHaveLength(2);
    expect(messages.find((message) => message.id === 'message-keep')?.blocks)
      .toEqual([{ kind: 'text', text: '你好' }]);
    expect(messages.find((message) => message.id === 'message-patch')?.blocks)
      .toEqual([{ kind: 'text', text: '已同步的块' }]);
  });
});

describe('第 2 批（阶段 4）：定向 IPC 通道分支与并发连续写验证', () => {
  const originalWindow = (globalThis as { window?: unknown }).window;
  const originalCustomEvent = (globalThis as { CustomEvent?: unknown }).CustomEvent;

  afterEach(() => {
    if (originalWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window?: unknown }).window = originalWindow;
    }
    if (originalCustomEvent === undefined) {
      delete (globalThis as { CustomEvent?: unknown }).CustomEvent;
    } else {
      (globalThis as { CustomEvent?: unknown }).CustomEvent = originalCustomEvent;
    }
    vi.restoreAllMocks();
  });

  const createIpcBackedRepository = (writeDelayMs = 0) => {
    const store: ChatStoreHandle = {
      data: {
        aiChatSessions: [],
        aiChatMessages: [],
        aiActionProposals: [],
        aiActionExecutions: [],
      },
      write: vi.fn(async () => {
        if (writeDelayMs > 0) {
          await new Promise((resolve) => setTimeout(resolve, writeDelayMs));
        }
      }),
    };
    const manager = createChatCollectionsStore({ getDb: () => store });
    const dbChatRead = vi.fn(async (request: Parameters<typeof manager.read>[0]) =>
      manager.read(request),
    );
    const dbChatMutate = vi.fn(async (mutation: Parameters<typeof manager.mutate>[0]) => {
      const result = await manager.mutate(mutation);
      const keys = new Set<ChatCollectionKey>([
        ...result.changedKeys,
        ...getChatMutationReturnCollectionKeys(mutation.type),
      ]);
      return {
        changedKeys: result.changedKeys,
        collections: pickChatCollections(result.collections, keys),
      };
    });

    return {
      store,
      dbChatRead,
      dbChatMutate,
      repository: createAIChatRepository({
        chatBridge: {
          dbChatRead: dbChatRead as never,
          dbChatMutate: dbChatMutate as never,
        },
      }),
    };
  };

  it('uses window.electronAPI.dbChatRead/dbChatMutate when deps.appRepo is omitted and ignores them when appRepo is injected', async () => {
    const { dbChatRead, dbChatMutate } = createIpcBackedRepository();
    const dbRead = vi.fn();
    const dbUpdate = vi.fn();
    const dispatchedEvents: Array<{ key?: string }> = [];

    class FakeCustomEvent<T = unknown> {
      type: string;
      detail: T;
      constructor(type: string, init?: { detail?: T }) {
        this.type = type;
        this.detail = init?.detail as T;
      }
    }
    (globalThis as { CustomEvent?: unknown }).CustomEvent = FakeCustomEvent;
    (globalThis as { window?: unknown }).window = {
      electronAPI: {
        dbRead,
        dbUpdate,
        dbChatRead,
        dbChatMutate,
      },
      dispatchEvent: vi.fn((event: { detail?: { key?: string } }) => {
        dispatchedEvents.push(event.detail ?? {});
        return true;
      }),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    };

    const session = createSession('ipc-session-1', 'IPC 会话');
    await aiChatRepository.saveSession(session);
    await aiChatRepository.appendMessage(createMessage('ipc-msg-1', 'ipc-session-1'));
    await aiChatRepository.saveProposals([createProposal('ipc-prop-1', 'ipc-session-1', 'ipc-msg-1')]);
    await aiChatRepository.saveExecution(createExecution('ipc-exec-1', 'ipc-prop-1'));
    await aiChatRepository.updateProposalStatus('ipc-prop-1', { status: 'executed' });
    await aiChatRepository.patchMessage('ipc-msg-1', { text: '已打补丁' });
    await aiChatRepository.markContextCleared('ipc-session-1', '2026-05-24T10:00:00.000Z');

    const active = await aiChatRepository.readActiveSessions();
    const msgs = await aiChatRepository.readMessages('ipc-session-1');
    const props = await aiChatRepository.readProposals('ipc-session-1');
    const execs = await aiChatRepository.readExecutions('ipc-session-1');
    const allExecs = await aiChatRepository.readAllExecutions();
    const allSessions = await aiChatRepository.readSessions();

    expect(active).toHaveLength(1);
    expect(allSessions).toHaveLength(1);
    expect(msgs[0]?.text).toBe('已打补丁');
    expect(props[0]?.status).toBe('executed');
    expect(execs).toHaveLength(1);
    expect(allExecs).toHaveLength(1);
    expect(dbRead).not.toHaveBeenCalled();
    expect(dbUpdate).not.toHaveBeenCalled();
    expect(dbChatRead).toHaveBeenCalledTimes(6);
    expect(dbChatMutate).toHaveBeenCalledTimes(7);
    expect(dispatchedEvents.map((item) => item.key)).toEqual([
      'aiChatSessions',
      'aiChatMessages',
      'aiActionProposals',
      'aiActionExecutions',
      'aiActionProposals',
      'aiChatMessages',
      'aiChatSessions',
      'aiChatMessages',
    ]);

    await aiChatRepository.clearSessionMessages('ipc-session-1', '2026-05-24T10:05:00.000Z');
    await aiChatRepository.archiveSession('ipc-session-1', '2026-05-24T10:10:00.000Z');
    await expect(aiChatRepository.readActiveSessions()).resolves.toEqual([]);

    // 显式注入 deps.appRepo 时优先走 appRepo 回退分支，即使 window.electronAPI 存在也不走 IPC
    const { repository: injectedRepo, state } = createRepository();
    await injectedRepo.saveSession(createSession('injected-session-1'));
    expect(state.aiChatSessions).toHaveLength(1);
    expect(dbChatMutate).toHaveBeenCalledTimes(9);
  });

  it('serializes interleaved concurrent repository writes over the IPC bridge without losing updates', async () => {
    const { repository, store } = createIpcBackedRepository(10);

    await Promise.all([
      repository.saveSession(createSession('s-1', '会话一')),
      repository.saveSession(createSession('s-2', '会话二')),
      repository.appendMessage({
        ...createMessage('m-1', 's-1'),
        createdAt: '2026-05-24T09:01:00.000Z',
      }),
      repository.appendMessage({
        ...createMessage('m-2', 's-2'),
        createdAt: '2026-05-24T09:02:00.000Z',
      }),
      repository.saveProposals([createProposal('p-1', 's-1', 'm-1')]),
      repository.saveExecution(createExecution('e-1', 'p-1')),
      repository.updateProposalStatus('p-1', { status: 'executed' }),
      repository.patchMessage('m-1', { text: '并发交错最终文本' }),
    ]);

    expect(store.data.aiChatSessions?.map((s) => s.id)).toEqual(['s-1', 's-2']);
    expect((await repository.readMessages('s-1'))[0]?.text).toBe('并发交错最终文本');
    expect(await repository.readMessages('s-2')).toHaveLength(1);
    expect((await repository.readProposals('s-1'))[0]?.status).toBe('executed');
    expect(await repository.readExecutions('s-1')).toHaveLength(1);
  });

  it('prunes unreachable non-pending proposals and orphan executions in appRepo fallback too', async () => {
    const messages = Array.from({ length: MAX_CHAT_MESSAGES_PER_SESSION }, (_, index) => ({
      ...createMessage(`msg-${String(index + 1).padStart(3, '0')}`, 'session-1'),
      createdAt: `2026-05-24T00:${String(Math.floor(index / 60)).padStart(2, '0')}:${String(index % 60).padStart(2, '0')}.000Z`,
    }));
    const { repository, state } = createRepository({
      aiChatMessages: messages,
      aiActionProposals: [
        { ...createProposal('prop-done', 'session-1', 'msg-001'), status: 'executed' },
        { ...createProposal('prop-pending', 'session-1', 'msg-002'), status: 'pending' },
      ],
      aiActionExecutions: [
        createExecution('exec-done', 'prop-done'),
        createExecution('exec-pending', 'prop-pending'),
      ],
    });

    await repository.appendMessage({
      ...createMessage('msg-201', 'session-1'),
      createdAt: '2026-05-25T00:00:00.000Z',
    });

    expect(state.aiActionProposals?.map((item) => item.id)).toEqual(['prop-pending']);
    expect(state.aiActionExecutions?.map((item) => item.id)).toEqual(['exec-pending']);
  });

  it('protects messages with pending proposals during trimming and serializes appRepo fallback writes with writeCollections (AI-036/AI-113)', async () => {
    const messages = Array.from({ length: MAX_CHAT_MESSAGES_PER_SESSION }, (_, index) => ({
      ...createMessage(`msg-${String(index + 1).padStart(3, '0')}`, 'session-1'),
      createdAt: `2026-05-24T00:${String(Math.floor(index / 60)).padStart(2, '0')}:${String(index % 60).padStart(2, '0')}.000Z`,
    }));
    const state = {
      aiChatSessions: [createSession('session-1')],
      aiChatMessages: messages,
      aiActionProposals: [
        { ...createProposal('prop-pending-old', 'session-1', 'msg-001'), status: 'pending' as const },
      ],
      aiActionExecutions: [createExecution('exec-pending-old', 'prop-pending-old')],
    };
    const writeCollections = vi.fn(async (patch: Partial<typeof state>) => {
      await new Promise((resolve) => setTimeout(resolve, 10));
      Object.assign(state, patch);
      return state;
    });
    const writeCollection = vi.fn(async (key: keyof typeof state, value: unknown) => {
      await new Promise((resolve) => setTimeout(resolve, 10));
      state[key] = value as never;
      return state;
    });
    const fallbackRepo = createAIChatRepository({
      appRepo: {
        readSnapshot: vi.fn(),
        readCollection: vi.fn(async (key: keyof typeof state) => state[key]),
        writeCollection,
        writeCollections,
        replaceSnapshot: vi.fn(),
        updateCollection: vi.fn(),
      } as never,
    });

    await Promise.all([
      fallbackRepo.saveSession(createSession('session-a', 'A')),
      fallbackRepo.saveSession(createSession('session-b', 'B')),
      fallbackRepo.clearSessionMessages('session-1', '2026-05-25T01:00:00.000Z'),
    ]);

    expect(state.aiChatSessions.map((item) => item.id)).toEqual(['session-1', 'session-a', 'session-b']);
    expect(writeCollections).toHaveBeenCalledTimes(1);
    expect(state.aiActionProposals.some((item) => item.id === 'prop-pending-old')).toBe(true);
  });

  it('enforces cross-session and incognito ownership guards on saveExecution appRepo fallback path', async () => {
    const { repository } = createRepository({
      aiChatSessions: [createSession('session-1'), createSession('session-2')],
      aiChatMessages: [createMessage('msg-1', 'session-1')],
      aiActionProposals: [createProposal('prop-1', 'session-1', 'msg-1')],
      aiActionExecutions: [],
    });

    await expect(
      repository.saveExecution({
        ...createExecution('exec-cross', 'prop-1'),
        sessionId: 'session-2',
      }),
    ).rejects.toThrow();

    await expect(
      repository.saveExecution({
        ...createExecution('exec-incognito', 'prop-1'),
        sessionId: 'incognito:1',
      }),
    ).rejects.toThrow();
  });
});
