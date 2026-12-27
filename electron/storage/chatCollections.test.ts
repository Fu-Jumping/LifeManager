// @vitest-environment node
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';
import type { DBData } from '../../src/types';
import type {
  AIActionExecution,
  AIActionProposal,
  AIChatMessage,
  AIChatSession,
} from '../../src/types/ai';
import {
  MAX_ACTIVE_CHAT_SESSIONS,
  MAX_CHAT_MESSAGES_PER_SESSION,
  createChatCollectionsStore,
  mutateChatCollections,
  readChatCollection,
  type ChatStoreHandle,
} from './chatCollections';
import { SqliteStore } from './sqliteStore';

const NOW = '2026-06-01T09:00:00.000Z';

const tempDirs: string[] = [];
const makeTempDir = () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'lm-chat-collections-'));
  tempDirs.push(dir);
  return dir;
};

afterAll(() => {
  for (const dir of tempDirs) {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      // Windows 文件句柄释放延迟时不因清理失败阻断测试
    }
  }
});

const createSession = (
  id: string,
  overrides: Partial<AIChatSession> = {},
): AIChatSession => ({
  id,
  title: 'AI 助手',
  source: 'ai-assistant',
  createdAt: NOW,
  updatedAt: NOW,
  archivedAt: null,
  ...overrides,
});

const createMessage = (
  id: string,
  sessionId: string,
  overrides: Partial<AIChatMessage> = {},
): AIChatMessage => ({
  id,
  sessionId,
  role: 'user',
  createdAt: NOW,
  status: 'complete',
  text: '你好',
  blocks: [{ kind: 'text', text: '你好' }],
  ...overrides,
});

const createProposal = (
  id: string,
  sessionId = 'session-1',
  messageId = 'message-1',
  overrides: Partial<AIActionProposal> = {},
): AIActionProposal => ({
  id,
  sessionId,
  messageId,
  toolName: 'task.updateFields',
  title: '调整任务日期',
  summary: '改到明天',
  arguments: { taskId: 'task-1', planDate: '2026-06-02' },
  riskLevel: 'low',
  executionMode: 'auto',
  confidence: 0.9,
  targetRefs: [],
  createdAt: NOW,
  status: 'pending',
  ...overrides,
});

const createExecution = (
  id: string,
  proposalId = 'proposal-1',
  overrides: Partial<AIActionExecution> = {},
): AIActionExecution => ({
  id,
  proposalId,
  executedAt: NOW,
  executor: 'auto',
  commandName: 'task.updateFields',
  resultSummary: '已改到明天',
  undoAvailable: true,
  ...overrides,
});

const createMemoryStore = (
  initial: Partial<DBData> = {},
  writeImpl?: () => Promise<void>,
) => {
  const write = vi.fn(writeImpl ?? (async () => undefined));
  const store: ChatStoreHandle = {
    data: {
      aiChatSessions: [],
      aiChatMessages: [],
      aiActionProposals: [],
      aiActionExecutions: [],
      ...initial,
    },
    write,
  };
  return { store, write };
};

describe('electron/storage/chatCollections', () => {
  it('supports all 6 targeted reads and all 9 atomic mutations with accurate changedKeys', async () => {
    const { store, write } = createMemoryStore();

    const s1 = createSession('s1', { title: '第一段对话' });
    const saveRes = await mutateChatCollections(store, { type: 'saveSession', session: s1 });
    expect(saveRes.changedKeys).toEqual(['aiChatSessions']);
    expect(write).toHaveBeenCalledTimes(1);

    const m1 = createMessage('m1', 's1', { createdAt: '2026-06-01T09:01:00.000Z', text: '帮我安排日程' });
    const m2 = createMessage('m2', 's1', {
      role: 'assistant',
      createdAt: '2026-06-01T09:02:00.000Z',
      text: '好的',
      blocks: [{ kind: 'text', text: '好的' }],
    });
    const append1 = await mutateChatCollections(store, { type: 'appendMessage', message: m1 });
    const append2 = await mutateChatCollections(store, { type: 'appendMessage', message: m2 });
    expect(append1.changedKeys).toEqual(['aiChatMessages']);
    expect(append2.changedKeys).toEqual(['aiChatMessages']);
    expect(readChatCollection(store, { target: 'messages', sessionId: 's1' }).map((m) => m.id)).toEqual(['m1', 'm2']);

    const patchRes = await mutateChatCollections(store, {
      type: 'patchMessage',
      messageId: 'm2',
      patch: { blocks: [{ kind: 'text', text: '已确认候选' }] },
    });
    expect(patchRes.changedKeys).toEqual(['aiChatMessages']);
    expect(readChatCollection(store, { target: 'messages', sessionId: 's1' })[1]?.blocks).toEqual([
      { kind: 'text', text: '已确认候选' },
    ]);

    const p1 = createProposal('p1', 's1', 'm2', { status: 'pending' });
    const savePropRes = await mutateChatCollections(store, { type: 'saveProposals', proposals: [p1] });
    expect(savePropRes.changedKeys).toEqual(['aiActionProposals']);
    expect(readChatCollection(store, { target: 'proposals', sessionId: 's1' })).toHaveLength(1);

    const statusRes = await mutateChatCollections(store, {
      type: 'updateProposalStatus',
      proposalId: 'p1',
      patch: { status: 'executed' },
    });
    expect(statusRes.changedKeys).toEqual(['aiActionProposals']);

    const e1 = createExecution('e1', 'p1');
    const execRes = await mutateChatCollections(store, { type: 'saveExecution', execution: e1 });
    expect(execRes.changedKeys).toEqual(['aiActionExecutions']);
    expect(readChatCollection(store, { target: 'executions', sessionId: 's1' })).toHaveLength(1);
    expect(readChatCollection(store, { target: 'allExecutions' })).toHaveLength(1);

    const ctxRes = await mutateChatCollections(store, {
      type: 'markContextCleared',
      sessionId: 's1',
      clearedAt: '2026-06-01T10:00:00.000Z',
    });
    expect(ctxRes.changedKeys).toEqual(['aiChatSessions', 'aiChatMessages']);
    expect(readChatCollection(store, { target: 'messages', sessionId: 's1' }).every((m) => m.contextExcluded)).toBe(true);

    const clearRes = await mutateChatCollections(store, {
      type: 'clearSessionMessages',
      sessionId: 's1',
      clearedAt: '2026-06-01T10:05:00.000Z',
    });
    expect(clearRes.changedKeys).toEqual(['aiChatMessages', 'aiActionProposals', 'aiActionExecutions']);
    expect(readChatCollection(store, { target: 'messages', sessionId: 's1' })).toEqual([]);
    expect(readChatCollection(store, { target: 'proposals', sessionId: 's1' })).toEqual([]);
    expect(readChatCollection(store, { target: 'executions', sessionId: 's1' })).toEqual([]);
    expect(readChatCollection(store, { target: 'allExecutions' })).toEqual([]);

    const archiveRes = await mutateChatCollections(store, {
      type: 'archiveSession',
      sessionId: 's1',
      archivedAt: '2026-06-01T10:10:00.000Z',
    });
    expect(archiveRes.changedKeys).toEqual(['aiChatSessions']);
    expect(readChatCollection(store, { target: 'activeSessions' })).toEqual([]);
    expect(readChatCollection(store, { target: 'sessions' })).toHaveLength(1);
  });

  it('serializes concurrent interleaved mutations through the single-writer Promise queue without overwriting writes', async () => {
    let activeWrites = 0;
    let maxConcurrentWrites = 0;
    const { store, write } = createMemoryStore({}, async () => {
      activeWrites += 1;
      maxConcurrentWrites = Math.max(maxConcurrentWrites, activeWrites);
      await new Promise((resolve) => setTimeout(resolve, 15));
      activeWrites -= 1;
    });

    const operations = [
      mutateChatCollections(store, { type: 'saveSession', session: createSession('s-1', { title: '会话 1' }) }),
      mutateChatCollections(store, { type: 'saveSession', session: createSession('s-2', { title: '会话 2' }) }),
      mutateChatCollections(store, { type: 'appendMessage', message: createMessage('m-1', 's-1', { createdAt: '2026-06-01T09:01:00.000Z' }) }),
      mutateChatCollections(store, { type: 'appendMessage', message: createMessage('m-2', 's-2', { createdAt: '2026-06-01T09:02:00.000Z' }) }),
      mutateChatCollections(store, { type: 'saveProposals', proposals: [createProposal('p-1', 's-1', 'm-1')] }),
      mutateChatCollections(store, { type: 'saveExecution', execution: createExecution('e-1', 'p-1') }),
      mutateChatCollections(store, { type: 'updateProposalStatus', proposalId: 'p-1', patch: { status: 'executed' } }),
      mutateChatCollections(store, { type: 'patchMessage', messageId: 'm-1', patch: { text: '并发后补丁' } }),
    ];

    await Promise.all(operations);

    expect(maxConcurrentWrites).toBe(1);
    expect(write).toHaveBeenCalledTimes(8);
    expect(readChatCollection(store, { target: 'sessions' }).map((s) => s.id)).toEqual(['s-1', 's-2']);
    expect(readChatCollection(store, { target: 'messages', sessionId: 's-1' })[0]?.text).toBe('并发后补丁');
    expect(readChatCollection(store, { target: 'messages', sessionId: 's-2' })).toHaveLength(1);
    expect(readChatCollection(store, { target: 'proposals', sessionId: 's-1' })[0]?.status).toBe('executed');
    expect(readChatCollection(store, { target: 'executions', sessionId: 's-1' })).toHaveLength(1);
  });

  it('retains up to 100 active sessions and 200 messages per session without cross-session interference', async () => {
    const initialSessions = Array.from({ length: MAX_ACTIVE_CHAT_SESSIONS }, (_, index) =>
      createSession(`s-${String(index + 1).padStart(3, '0')}`, {
        updatedAt: `2026-06-01T${String(Math.floor(index / 60)).padStart(2, '0')}:${String(index % 60).padStart(2, '0')}:00.000Z`,
      }),
    );
    const s1Messages = Array.from({ length: MAX_CHAT_MESSAGES_PER_SESSION }, (_, index) =>
      createMessage(`m1-${String(index + 1).padStart(3, '0')}`, 's-100', {
        createdAt: `2026-06-01T00:${String(Math.floor(index / 60)).padStart(2, '0')}:${String(index % 60).padStart(2, '0')}.000Z`,
      }),
    );
    const s2Messages = [
      createMessage('m2-001', 's-099', { createdAt: '2026-06-01T00:00:00.000Z' }),
    ];
    const { store } = createMemoryStore({
      aiChatSessions: initialSessions,
      aiChatMessages: [...s1Messages, ...s2Messages],
    });

    const beforeArchiveIso = new Date().toISOString();
    await mutateChatCollections(store, {
      type: 'saveSession',
      session: createSession('s-newest', { updatedAt: '2026-06-02T00:00:00.000Z' }),
    });
    const afterArchiveIso = new Date().toISOString();
    expect(readChatCollection(store, { target: 'activeSessions' })).toHaveLength(MAX_ACTIVE_CHAT_SESSIONS);
    const archivedAt = store.data.aiChatSessions?.find((s) => s.id === 's-001')?.archivedAt;
    expect(archivedAt).toBeTruthy();
    expect(Number.isNaN(Date.parse(archivedAt!))).toBe(false);
    expect(archivedAt!.localeCompare(beforeArchiveIso)).toBeGreaterThanOrEqual(0);
    expect(archivedAt!.localeCompare(afterArchiveIso)).toBeLessThanOrEqual(0);

    await mutateChatCollections(store, {
      type: 'appendMessage',
      message: createMessage('m1-201', 's-100', { createdAt: '2026-06-02T01:00:00.000Z' }),
    });
    const retainedS1 = readChatCollection(store, { target: 'messages', sessionId: 's-100' });
    const retainedS2 = readChatCollection(store, { target: 'messages', sessionId: 's-099' });
    expect(retainedS1).toHaveLength(MAX_CHAT_MESSAGES_PER_SESSION);
    expect(retainedS1.some((m) => m.id === 'm1-001')).toBe(false);
    expect(retainedS1.some((m) => m.id === 'm1-201')).toBe(true);
    expect(retainedS2.map((m) => m.id)).toEqual(['m2-001']);
  });

  it('executes M10 cascade pruning for trimmed messages while preserving pending proposals and active executions', async () => {
    const messages = Array.from({ length: MAX_CHAT_MESSAGES_PER_SESSION }, (_, index) =>
      createMessage(`m-${String(index + 1).padStart(3, '0')}`, 's-1', {
        createdAt: `2026-06-01T00:${String(Math.floor(index / 60)).padStart(2, '0')}:${String(index % 60).padStart(2, '0')}.000Z`,
      }),
    );

    const proposals: AIActionProposal[] = [
      // 绑定到最早被裁掉的未受保护消息 m-002 的非 pending 提案：应被裁除（m-001 因绑定 pending 提案受 AI-036 保护）
      createProposal('p-executed-old', 's-1', 'm-002', { status: 'executed' }),
      createProposal('p-failed-old', 's-1', 'm-002', { status: 'failed' }),
      createProposal('p-rejected-old', 's-1', 'm-002', { status: 'rejected' }),
      // 绑定到最早消息 m-001 的 pending 提案：必须保留且其关联消息 m-001 不被误裁
      createProposal('p-pending-old', 's-1', 'm-001', { status: 'pending' }),
      // 绑定到保留消息 m-200 的非 pending 提案：必须保留
      createProposal('p-executed-recent', 's-1', 'm-200', { status: 'executed' }),
    ];

    const executions: AIActionExecution[] = [
      createExecution('e-old-executed', 'p-executed-old'),
      createExecution('e-orphan', 'non-existent-proposal'),
      createExecution('e-pending-old', 'p-pending-old'),
      createExecution('e-recent-executed', 'p-executed-recent'),
    ];

    const { store, write } = createMemoryStore({
      aiChatSessions: [createSession('s-1')],
      aiChatMessages: messages,
      aiActionProposals: proposals,
      aiActionExecutions: executions,
    });

    const result = await mutateChatCollections(store, {
      type: 'appendMessage',
      message: createMessage('m-201', 's-1', { createdAt: '2026-06-02T00:00:00.000Z' }),
    });

    expect(write).toHaveBeenCalledTimes(1);
    expect(result.changedKeys).toEqual(['aiChatMessages', 'aiActionProposals', 'aiActionExecutions']);

    const remainingProposalIds = (store.data.aiActionProposals ?? []).map((p) => p.id);
    expect(remainingProposalIds).toEqual(['p-pending-old', 'p-executed-recent']);

    const remainingExecutionIds = (store.data.aiActionExecutions ?? []).map((e) => e.id);
    expect(remainingExecutionIds).toEqual(['e-pending-old', 'e-recent-executed']);

    // m-001 因关联 pending 提案受保护，被裁掉的是未受保护的最早消息 m-002
    const remainingMessageIds = new Set(readChatCollection(store, { target: 'messages', sessionId: 's-1' }).map((m) => m.id));
    expect(remainingMessageIds.has('m-001')).toBe(true);
    expect(remainingMessageIds.has('m-002')).toBe(false);
    expect(remainingMessageIds.has('m-201')).toBe(true);

    // pending 提案虽原消息受保护，仍可在会话提案读取中访问
    expect(readChatCollection(store, { target: 'proposals', sessionId: 's-1' }).map((p) => p.id)).toEqual([
      'p-pending-old',
      'p-executed-recent',
    ]);
  });

  it('handles duplicate/no-op mutations safely with zero writes and enforces session ownership', async () => {
    const { store, write } = createMemoryStore({
      aiChatSessions: [createSession('s-1')],
      aiChatMessages: [createMessage('m-1', 's-1', { text: '原文' })],
      aiActionProposals: [createProposal('p-1', 's-1', 'm-1', { status: 'pending' })],
    });

    // 重复保存完全相同的会话与消息：安全不报错且零写盘
    const dupSession = await mutateChatCollections(store, {
      type: 'saveSession',
      session: createSession('s-1'),
    });
    expect(dupSession.changedKeys).toEqual([]);

    const dupMessage = await mutateChatCollections(store, {
      type: 'appendMessage',
      message: createMessage('m-1', 's-1', { text: '原文' }),
    });
    expect(dupMessage.changedKeys).toEqual([]);

    const missingArchive = await mutateChatCollections(store, {
      type: 'archiveSession',
      sessionId: 'non-existent',
      archivedAt: NOW,
    });
    expect(missingArchive.changedKeys).toEqual([]);

    const missingPatch = await mutateChatCollections(store, {
      type: 'patchMessage',
      messageId: 'non-existent',
      patch: { text: 'x' },
    });
    expect(missingPatch.changedKeys).toEqual([]);
    expect(write).not.toHaveBeenCalled();

    // 跨会话篡改校验
    await expect(
      mutateChatCollections(store, {
        type: 'appendMessage',
        message: createMessage('m-1', 's-other'),
      }),
    ).rejects.toThrow(/session/i);

    await expect(
      mutateChatCollections(store, {
        type: 'saveProposals',
        proposals: [createProposal('p-bad', 's-other', 'm-1')],
      }),
    ).rejects.toThrow(/session/i);

    await expect(
      mutateChatCollections(store, {
        type: 'patchMessage',
        messageId: 'm-1',
        patch: { sessionId: 's-other' } as never,
      }),
    ).rejects.toThrow(/session/i);
  });

  it('rolls back in-memory snapshot when write fails and recovers queue for subsequent calls', async () => {
    let shouldFail = true;
    const { store } = createMemoryStore(
      { aiChatSessions: [createSession('s-1', { title: '原始标题' })] },
      async () => {
        if (shouldFail) {
          throw new Error('disk full');
        }
      },
    );
    const manager = createChatCollectionsStore({ getDb: () => store });

    await expect(
      manager.mutate({
        type: 'saveSession',
        session: createSession('s-1', { title: '失败写入标题' }),
      }),
    ).rejects.toThrow('disk full');

    expect(store.data.aiChatSessions?.[0]?.title).toBe('原始标题');

    shouldFail = false;
    const recovered = await manager.mutate({
      type: 'saveSession',
      session: createSession('s-1', { title: '恢复后标题' }),
    });
    expect(recovered.changedKeys).toEqual(['aiChatSessions']);
    expect(store.data.aiChatSessions?.[0]?.title).toBe('恢复后标题');
  });

  it('persists cleanly through real SqliteStore across reopen with zero schema changes', async () => {
    const dir = makeTempDir();
    const dbPath = path.join(dir, 'lifemanager.db');
    const store1 = SqliteStore.open(dbPath);
    const manager1 = createChatCollectionsStore({ getDb: () => store1 });

    await manager1.mutate({
      type: 'saveSession',
      session: createSession('s-sql', { title: '中文会话验证' }),
    });
    await manager1.mutate({
      type: 'appendMessage',
      message: createMessage('m-sql', 's-sql', { text: '记录中文内容无乱码' }),
    });
    await manager1.mutate({
      type: 'saveProposals',
      proposals: [createProposal('p-sql', 's-sql', 'm-sql', { status: 'executed' })],
    });
    await manager1.mutate({
      type: 'saveExecution',
      execution: createExecution('e-sql', 'p-sql'),
    });
    store1.close();

    const store2 = SqliteStore.open(dbPath);
    const manager2 = createChatCollectionsStore({ getDb: () => store2 });
    expect(manager2.read({ target: 'activeSessions' })[0]?.title).toBe('中文会话验证');
    expect(manager2.read({ target: 'messages', sessionId: 's-sql' })[0]?.text).toBe('记录中文内容无乱码');
    expect(manager2.read({ target: 'proposals', sessionId: 's-sql' })[0]?.status).toBe('executed');
    expect(manager2.read({ target: 'executions', sessionId: 's-sql' })[0]?.id).toBe('e-sql');
    store2.close();
  });

  it('pins and unpins sessions without mutating updatedAt, sorts pinned first, protects pinned from 100-session retention, and clears pin on archive', async () => {
    const { store } = createMemoryStore({
      aiChatSessions: [
        createSession('s-old', { updatedAt: '2026-04-01T08:00:00.000Z' }),
        createSession('s-new', { updatedAt: '2026-05-24T09:00:00.000Z' }),
      ],
    });

    await mutateChatCollections(store, {
      type: 'setSessionPinned',
      sessionId: 's-old',
      pinned: true,
      pinnedAt: '2026-05-24T10:00:00.000Z',
    });

    const afterPin = readChatCollection(store, { target: 'activeSessions' });
    expect(afterPin.map((s) => s.id)).toEqual(['s-old', 's-new']);
    expect(afterPin[0]?.pinned).toBe(true);
    expect(afterPin[0]?.pinnedAt).toBe('2026-05-24T10:00:00.000Z');
    // 置顶不得覆盖原始 updatedAt，确保取消置顶后回到原时间分组
    expect(afterPin[0]?.updatedAt).toBe('2026-04-01T08:00:00.000Z');

    // 写入 105 条更新的未置顶会话触发保留上限：置顶会话必须保留不被自动归档
    for (let i = 0; i < MAX_ACTIVE_CHAT_SESSIONS + 5; i += 1) {
      const ts = new Date(Date.parse('2026-06-01T00:00:00.000Z') + i * 60_000).toISOString();
      await mutateChatCollections(store, {
        type: 'saveSession',
        session: createSession(`s-burst-${i}`, { createdAt: ts, updatedAt: ts }),
      });
    }
    const activeAfterBurst = readChatCollection(store, { target: 'activeSessions' });
    expect(activeAfterBurst).toHaveLength(MAX_ACTIVE_CHAT_SESSIONS);
    expect(activeAfterBurst[0]?.id).toBe('s-old');
    expect(activeAfterBurst[0]?.pinned).toBe(true);

    // 归档置顶会话时自动清空置顶标记
    await mutateChatCollections(store, {
      type: 'archiveSession',
      sessionId: 's-old',
      archivedAt: '2026-07-01T00:00:00.000Z',
    });
    const archivedRecord = readChatCollection(store, { target: 'sessions' }).find((s) => s.id === 's-old');
    expect(archivedRecord?.archivedAt).toBe('2026-07-01T00:00:00.000Z');
    expect(archivedRecord?.pinned).toBe(false);
    expect(archivedRecord?.pinnedAt).toBeNull();
  });

  it('renames a session without mutating updatedAt and caps long titles at 40 code points', async () => {
    const { store } = createMemoryStore({
      aiChatSessions: [
        createSession('s-rename', {
          title: '旧标题',
          updatedAt: '2026-04-01T08:00:00.000Z',
        }),
      ],
    });

    const longTitle = '这是一个超过四十个字符限制的测试对话标题用来验证截断逻辑是否安全不拆分字符🚀🌟✨🎉🔥';
    await mutateChatCollections(store, {
      type: 'renameSession',
      sessionId: 's-rename',
      title: `  ${longTitle}  `,
    });

    const renamed = readChatCollection(store, { target: 'activeSessions' })[0];
    expect(renamed?.id).toBe('s-rename');
    expect(Array.from(renamed?.title ?? '')).toHaveLength(40);
    expect(renamed?.updatedAt).toBe('2026-04-01T08:00:00.000Z');
  });

  it('AI-189: write failure rollback restores only the 4 chat collection keys without clobbering concurrent unrelated keys', async () => {
    const initialTask = { id: 't-init', title: '初始任务' } as unknown as NonNullable<DBData['tasks']>[number];
    const concurrentTask = { id: 't-concurrent', title: '并发新增任务' } as unknown as NonNullable<DBData['tasks']>[number];
    const store = {
      data: {
        tasks: [initialTask],
        aiChatSessions: [createSession('s-keep', { title: '原标题' })],
        aiChatMessages: [],
        aiActionProposals: [],
        aiActionExecutions: [],
      } as Partial<DBData>,
      write: vi.fn(async () => {
        store.data = { ...store.data, tasks: [initialTask, concurrentTask] };
        throw new Error('disk full');
      }),
    };

    await expect(
      mutateChatCollections(store, {
        type: 'renameSession',
        sessionId: 's-keep',
        title: '新标题',
      }),
    ).rejects.toThrow('disk full');

    expect(store.data.aiChatSessions?.[0]?.title).toBe('原标题');
    expect(store.data.tasks?.map((t) => t.id)).toEqual(['t-init', 't-concurrent']);
  });
});
