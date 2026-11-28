// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import {
  MAX_ACTIVE_CHAT_SESSIONS,
  MAX_CHAT_MESSAGES_PER_SESSION,
  createAIChatRepository,
} from './aiChatRepository';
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
        applySyncRecords: vi.fn(),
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
    expect(state.aiChatSessions?.find((session) => session.id === 'session-001')?.archivedAt).toBe(
      '2026-05-25T00:00:00.000Z',
    );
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
