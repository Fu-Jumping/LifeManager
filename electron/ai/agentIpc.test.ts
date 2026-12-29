// @vitest-environment node
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DBData } from '../../src/types';
import { mergeSettings } from '../../src/shared/settings';

const { handlers, ipcMainMock } = vi.hoisted(() => {
  const registered = new Map<string, (...args: any[]) => Promise<any>>();
  return {
    handlers: registered,
    ipcMainMock: {
      handle: vi.fn((channel: string, handler: (...args: any[]) => Promise<any>) => {
        registered.set(channel, handler);
      }),
      removeHandler: vi.fn((channel: string) => {
        registered.delete(channel);
      }),
    },
  };
});

vi.mock('electron', () => {
  const electronMock = {
    ipcMain: ipcMainMock,
    BrowserWindow: {
      getAllWindows: vi.fn(() => []),
      fromWebContents: vi.fn(),
    },
    dialog: {
      showSaveDialog: vi.fn(),
    },
    shell: {
      trashItem: vi.fn(),
      showItemInFolder: vi.fn(),
      openPath: vi.fn(),
    },
    safeStorage: {
      isEncryptionAvailable: vi.fn(() => false),
      encryptString: vi.fn(),
      decryptString: vi.fn(),
    },
    app: {
      getPath: vi.fn((name: string) => (name === 'documents' ? tmpdir() : tmpdir())),
    },
  };
  return {
    ...electronMock,
    default: electronMock,
  };
});

vi.mock('electron-store', () => ({
  default: class {
    get = vi.fn(() => undefined);
    set = vi.fn();
  },
}));

import { createAgentMemoryRepository } from '../storage/agentMemoryRepository';
import { createFtsIndexRepository } from '../storage/ftsIndexRepository';
import { SqliteStore } from '../storage/sqliteStore';
import type { AgentStepRequest, AgentStepSuccess } from './agentToolTypes';
import type { AIProviderAdapter, AIProviderRegistry } from './providerRegistry';
import { AI_AGENT_IPC_CHANNELS, createAIAgentService, setupAIAgent } from './agentIpc';
import {
  registerAuxiliaryWindowSender,
  resetIpcSenderRegistryForTests,
  setIpcSenderGuardBypassForTests,
} from '../ipcSenderGuard';

const createSeedDBData = (): DBData => ({
  tasks: [
    {
      id: 'task-1',
      title: '高数错题整理',
      status: 'todo',
      scene: 'study',
      quadrant: 'q1',
      planDate: '2026-12-11',
      startDate: '2026-12-11',
      dateMode: 'single',
      isDailyPlan: true,
      estimatedTime: 60,
      timeSpent: 0,
      createdAt: '2026-12-10T08:00:00.000Z',
      updatedAt: '2026-12-10T08:00:00.000Z',
    },
    {
      id: 'task-2',
      title: '英语听力精听',
      status: 'todo',
      scene: 'study',
      quadrant: 'q2',
      planDate: '2026-12-11',
      startDate: '2026-12-11',
      dateMode: 'single',
      isDailyPlan: true,
      estimatedTime: 45,
      timeSpent: 0,
      createdAt: '2026-12-10T09:00:00.000Z',
      updatedAt: '2026-12-10T09:00:00.000Z',
    },
  ],
  habits: [],
  habitRecords: [],
  focusLogs: [
    {
      id: 'focus-1',
      date: '2026-12-10',
      startTime: '09:00',
      endTime: '10:30',
      duration: 90,
      tag: '高数',
      createdAt: '2026-12-10T10:30:00.000Z',
      updatedAt: '2026-12-10T10:30:00.000Z',
      deletedAt: null,
    },
  ],
  progressRecords: [],
  countdowns: [],
  journals: {
    '2026-12-10': {
      date: '2026-12-10',
      lifeLog: '今天复盘了高数微积分重难点，晚上早点休息。',
      mood: '充实',
      updatedAt: '2026-12-10T21:00:00.000Z',
    },
  },
  dailyStats: [],
  courses: [],
  courseExceptions: [],
  semesters: [],
  weeklyReviews: [],
  sleepRecords: [
    {
      id: 'sleep-1',
      date: '2026-12-10',
      bedTime: '23:10',
      wakeTime: '07:10',
      duration: 480,
      quality: 4,
      tags: [],
      createdAt: '2026-12-10T07:15:00.000Z',
      updatedAt: '2026-12-10T07:15:00.000Z',
      deletedAt: null,
    },
  ],
  dietRecords: [],
  dietFavorites: [],
  waterRecords: [],
  aiChatSessions: [],
  aiChatMessages: [],
  aiActionProposals: [],
  aiActionExecutions: [],
  aiAssistantProfiles: [],
  aiExternalToolConfigs: [],
  reflectionLetters: [],
  settings: mergeSettings(),
});

const createStubRegistry = (
  steps: Array<(request: AgentStepRequest) => AgentStepSuccess>,
): { registry: AIProviderRegistry; getCallCount: () => number } => {
  let index = 0;
  const adapter: AIProviderAdapter = {
    kind: 'openai-compatible',
    listModels: async () => [],
    validateConnection: async () => ({ surface: 'chat-completions', message: 'ok' }),
    parseInput: async () => ({ surface: 'chat-completions', message: 'ok', rawResult: {} }),
    runChat: async () => ({ surface: 'chat-completions', message: 'ok', text: '' }),
    runAgentStep: async (request) => {
      const handler = steps[index];
      if (!handler) {
        throw new Error(`Unexpected runAgentStep call at index ${index}`);
      }
      index += 1;
      return handler(request);
    },
  };
  return {
    registry: {
      get: () => adapter,
    },
    getCallCount: () => index,
  };
};

describe('agentIpc integration (real SQLite v2 + real notes workspace)', () => {
  const createdTempDirs: string[] = [];

  afterEach(() => {
    handlers.clear();
    for (const dir of createdTempDirs.splice(0)) {
      try {
        rmSync(dir, { recursive: true, force: true });
      } catch {
        // Ignore transient Windows lock during temp cleanup.
      }
    }
  });

  const setupRealEnvironment = async () => {
    const tempRoot = mkdtempSync(path.join(tmpdir(), 'lm-agent-ipc-'));
    createdTempDirs.push(tempRoot);

    const dbPath = path.join(tempRoot, 'lifemanager.db');
    const notesRoot = path.join(tempRoot, 'notes');
    mkdirSync(path.join(notesRoot, 'study'), { recursive: true });
    writeFileSync(
      path.join(notesRoot, 'study', 'math-plan.md'),
      '# 高数复习计划\n\n## 第一阶段\n完成不定积分与级数专题。\n',
      'utf-8',
    );

    const store = SqliteStore.open(dbPath);
    store.data = createSeedDBData();
    await store.write();

    const mutateDB = async <T>(
      mutator: (draft: DBData) => { changedKeys: Array<keyof DBData>; result: T },
    ): Promise<T> => {
      const draft = structuredClone(store.data);
      const { changedKeys, result } = mutator(draft);
      store.data = draft;
      await store.write();
      if (
        changedKeys.some((key) =>
          key === 'journals'
          || key === 'tasks'
          || key === 'weeklyReviews'
          || key === 'reflectionLetters',
        )
      ) {
        createFtsIndexRepository(store.getDatabase()).syncRecordsFromSnapshot(store.data);
      }
      return result;
    };

    return { dbPath, notesRoot, store, mutateDB };
  };

  it('runs a multi-step read-only flow across FTS5 records, energy budget, and notes', async () => {
    const { store, notesRoot, mutateDB } = await setupRealEnvironment();
    try {
      const { registry } = createStubRegistry([
        () => ({
          surface: 'chat-completions',
          message: 'step1',
          text: '',
          toolCalls: [
            {
              id: 'call-fts',
              name: 'records.search_fulltext',
              argumentsRaw: '{"query":"微积分"}',
              argumentsParsed: { query: '微积分' },
            },
            {
              id: 'call-budget',
              name: 'planning.get_energy_budget',
              argumentsRaw: '{"startDate":"2026-12-11","endDate":"2026-12-11"}',
              argumentsParsed: { startDate: '2026-12-11', endDate: '2026-12-11' },
            },
            {
              id: 'call-note',
              name: 'notes.read',
              argumentsRaw: '{"relativePath":"study/math-plan.md"}',
              argumentsParsed: { relativePath: 'study/math-plan.md' },
            },
          ],
          finishReason: 'tool_calls',
        }),
        (req) => {
          const toolMessages = req.messages.filter((msg) => msg.role === 'tool');
          expect(toolMessages).toHaveLength(3);
          expect(toolMessages[0].content).toContain('微积分');
          expect(toolMessages[1].content).toContain('remainingFreeMinutes');
          expect(toolMessages[2].content).toContain('不定积分与级数专题');
          return {
            surface: 'chat-completions',
            message: 'done',
            text: '已查到你在 12 月 10 日日记提到微积分重难点，今天还剩充足精力预算，复习计划正在推进级数专题。',
            toolCalls: [],
            finishReason: 'stop',
          };
        },
      ]);

      const service = createAIAgentService({
        getSnapshot: () => store.data,
        mutateDB,
        getSqliteDatabase: () => store.getDatabase(),
        getNotesRoot: () => notesRoot,
        getApiKey: () => 'sk-test-key',
        registry,
        now: () => '2026-12-11T09:30:00.000Z',
      });

      const result = await service.run({
        runId: 'run-readonly-1',
        sessionId: 'session-1',
        assistantMessageId: 'msg-1',
        providerPreset: 'deepseek',
        baseUrl: 'https://api.deepseek.com',
        model: 'deepseek-chat',
        input: '帮我查一下最近微积分进展和笔记里的复习计划，再看看今天精力余量',
      });

      expect(result.ok).toBe(true);
      expect(result.status).toBe('completed');
      expect(result.route).toBe('agent_loop');
      expect(result.toolTrace).toHaveLength(3);
      expect(result.toolTrace.every((item) => item.status === 'succeeded')).toBe(true);
    } finally {
      store.close();
    }
  });

  it('commits Tier A single write to real SQLite and indexes it immediately in FTS5', async () => {
    const { dbPath, store, notesRoot, mutateDB } = await setupRealEnvironment();
    const { registry } = createStubRegistry([
      () => ({
        surface: 'chat-completions',
        message: 'create',
        text: '',
        toolCalls: [
          {
            id: 'call-create',
            name: 'task.create',
            argumentsRaw: '{"title":"购买线性代数习题集","planDate":"2026-12-12"}',
            argumentsParsed: { title: '购买线性代数习题集', planDate: '2026-12-12' },
          },
        ],
        finishReason: 'tool_calls',
      }),
      () => ({
        surface: 'chat-completions',
        message: 'done',
        text: '已创建任务「购买线性代数习题集」，安排在 2026-12-12。',
        toolCalls: [],
        finishReason: 'stop',
      }),
    ]);

    const service = createAIAgentService({
      getSnapshot: () => store.data,
      mutateDB,
      getSqliteDatabase: () => store.getDatabase(),
      getNotesRoot: () => notesRoot,
      getApiKey: () => 'sk-test-key',
      registry,
      now: () => '2026-12-11T10:00:00.000Z',
      createId: () => 'created-task-id-1',
    });

    const result = await service.run({
      runId: 'run-tier-a',
      sessionId: 'session-1',
      assistantMessageId: 'msg-2',
      providerPreset: 'deepseek',
      baseUrl: 'https://api.deepseek.com',
      model: 'deepseek-chat',
      input: '明天帮我记个任务：购买线性代数习题集',
    });

    expect(result.ok).toBe(true);
    expect(result.status).toBe('completed');

    const hits = createFtsIndexRepository(store.getDatabase()).searchRecords({
      query: '线性代数',
    });
    expect(hits.some((item) => item.recordKey.includes('created-task-id-1'))).toBe(true);
    store.close();

    const reopened = SqliteStore.open(dbPath);
    expect(reopened.data.tasks.some((task) => task.id === 'created-task-id-1')).toBe(true);
    reopened.close();
  });

  it('persists Tier B pause across restart, detects OCC conflicts on disk/DB, and prevents double execution', async () => {
    const { dbPath, notesRoot, store, mutateDB } = await setupRealEnvironment();

    const pauseRegistry = createStubRegistry([
      () => ({
        surface: 'chat-completions',
        message: 'tier-b',
        text: '',
        toolCalls: [
          {
            id: 'call-batch',
            name: 'tasks.batch_reschedule',
            argumentsRaw: '{"items":[{"taskId":"task-1","planDate":"2026-12-13"},{"taskId":"task-2","planDate":"2026-12-13"}]}',
            argumentsParsed: {
              items: [
                { taskId: 'task-1', planDate: '2026-12-13' },
                { taskId: 'task-2', planDate: '2026-12-13' },
              ],
            },
          },
          {
            id: 'call-note-write',
            name: 'notes.update_note',
            argumentsRaw: '{"relativePath":"study/math-plan.md","searchReplace":{"oldText":"完成不定积分与级数专题。","newText":"完成不定积分与级数专题（已完成一轮）。"}}',
            argumentsParsed: {
              relativePath: 'study/math-plan.md',
              searchReplace: {
                oldText: '完成不定积分与级数专题。',
                newText: '完成不定积分与级数专题（已完成一轮）。',
              },
            },
          },
        ],
        finishReason: 'tool_calls',
      }),
    ]);

    const serviceBeforeRestart = createAIAgentService({
      getSnapshot: () => store.data,
      mutateDB,
      getSqliteDatabase: () => store.getDatabase(),
      getNotesRoot: () => notesRoot,
      getApiKey: () => 'sk-test-key',
      registry: pauseRegistry.registry,
      now: () => '2026-12-11T10:00:00.000Z',
    });

    const paused = await serviceBeforeRestart.run({
      runId: 'run-tier-b-1',
      sessionId: 'session-occ',
      assistantMessageId: 'msg-occ',
      providerPreset: 'deepseek',
      baseUrl: 'https://api.deepseek.com',
      model: 'deepseek-chat',
      input: '把今天的两个高数和英语任务顺延到后天，并把笔记里的级数专题标成已完成一轮',
    });

    expect(paused.ok).toBe(true);
    expect(paused.status).toBe('awaiting_approval');
    expect(paused.pendingActions).toHaveLength(2);
    expect(serviceBeforeRestart.listPending('session-occ')).toHaveLength(1);

    // 模拟重开：关闭再重开 SQLite，并发修改笔记文件触发 OCC 拦截。
    store.close();
    writeFileSync(
      path.join(notesRoot, 'study', 'math-plan.md'),
      '# 高数复习计划\n\n用户手动改过这行。\n',
      'utf-8',
    );

    const reopenedForConflict = SqliteStore.open(dbPath);
    const serviceAfterRestartConflict = createAIAgentService({
      getSnapshot: () => reopenedForConflict.data,
      mutateDB: async (mutator) => {
        const draft = structuredClone(reopenedForConflict.data);
        const { result } = mutator(draft);
        reopenedForConflict.data = draft;
        await reopenedForConflict.write();
        return result;
      },
      getSqliteDatabase: () => reopenedForConflict.getDatabase(),
      getNotesRoot: () => notesRoot,
      getApiKey: () => 'sk-test-key',
      registry: createStubRegistry([]).registry,
      now: () => '2026-12-11T10:05:00.000Z',
    });

    expect(serviceAfterRestartConflict.listPending('session-occ')).toHaveLength(1);

    const conflictResume = await serviceAfterRestartConflict.resume({
      runId: 'run-tier-b-1',
      providerPreset: 'deepseek',
      baseUrl: 'https://api.deepseek.com',
      model: 'deepseek-chat',
      nowIso: '2026-12-11T10:05:00.000Z',
    });

    expect(conflictResume.ok).toBe(false);
    expect(conflictResume.error?.code).toBe('version_conflict');
    expect(reopenedForConflict.data.tasks[0].planDate).toBe('2026-12-11');
    expect(readFileSync(path.join(notesRoot, 'study', 'math-plan.md'), 'utf-8')).toContain('用户手动改过这行');

    reopenedForConflict.close();

    // 第二轮不冲突的 batch reschedule：暂停 -> 恢复成功 -> 并发重复恢复被拒绝。
    const cleanDb = SqliteStore.open(dbPath);
    const resumeRegistry = createStubRegistry([
      () => ({
        surface: 'chat-completions',
        message: 'pause',
        text: '',
        toolCalls: [
          {
            id: 'call-batch-clean',
            name: 'tasks.batch_reschedule',
            argumentsRaw: '{"items":[{"taskId":"task-1","planDate":"2026-12-14"},{"taskId":"task-2","planDate":"2026-12-14"}]}',
            argumentsParsed: {
              items: [
                { taskId: 'task-1', planDate: '2026-12-14' },
                { taskId: 'task-2', planDate: '2026-12-14' },
              ],
            },
          },
        ],
        finishReason: 'tool_calls',
      }),
      () => ({
        surface: 'chat-completions',
        message: 'resumed-done',
        text: '已确认并将两个学习任务顺延至 2026-12-14。',
        toolCalls: [],
        finishReason: 'stop',
      }),
    ]);

    const cleanService = createAIAgentService({
      getSnapshot: () => cleanDb.data,
      mutateDB: async (mutator) => {
        const draft = structuredClone(cleanDb.data);
        const { changedKeys, result } = mutator(draft);
        cleanDb.data = draft;
        await cleanDb.write();
        if (changedKeys.includes('tasks')) {
          createFtsIndexRepository(cleanDb.getDatabase()).syncRecordsFromSnapshot(cleanDb.data);
        }
        return result;
      },
      getSqliteDatabase: () => cleanDb.getDatabase(),
      getNotesRoot: () => notesRoot,
      getApiKey: () => 'sk-test-key',
      registry: resumeRegistry.registry,
      now: () => '2026-12-11T10:10:00.000Z',
    });

    const cleanPaused = await cleanService.run({
      runId: 'run-tier-b-3',
      sessionId: 'session-clean',
      assistantMessageId: 'msg-clean',
      providerPreset: 'deepseek',
      baseUrl: 'https://api.deepseek.com',
      model: 'deepseek-chat',
      input: '把两个任务全部改期到 12 月 14 日',
    });
    expect(cleanPaused.status).toBe('awaiting_approval');

    const [resumedOnce, resumedTwice] = await Promise.all([
      cleanService.resume({
        runId: 'run-tier-b-3',
        providerPreset: 'deepseek',
        baseUrl: 'https://api.deepseek.com',
        model: 'deepseek-chat',
      }),
      cleanService.resume({
        runId: 'run-tier-b-3',
        providerPreset: 'deepseek',
        baseUrl: 'https://api.deepseek.com',
        model: 'deepseek-chat',
      }),
    ]);

    const successes = [resumedOnce, resumedTwice].filter((item) => item.ok && item.status === 'completed');
    const rejectedDuplicates = [resumedOnce, resumedTwice].filter(
      (item) =>
        !item.ok
        && (item.error?.code === 'concurrent_resume' || item.error?.code === 'already_resolved'),
    );
    expect(successes).toHaveLength(1);
    expect(rejectedDuplicates).toHaveLength(1);
    expect(cleanDb.data.tasks.find((task) => task.id === 'task-1')?.planDate).toBe('2026-12-14');
    expect(cleanDb.data.tasks.find((task) => task.id === 'task-2')?.planDate).toBe('2026-12-14');
    cleanDb.close();
  });

  it('registers all 4 additive IPC channels and handles reject flow cleanly', async () => {
    const { store, notesRoot, mutateDB } = await setupRealEnvironment();
    try {
      const { registry } = createStubRegistry([
        () => ({
          surface: 'chat-completions',
          message: 'delete-task',
          text: '',
          toolCalls: [
            {
              id: 'call-del',
              name: 'task.softDelete',
              argumentsRaw: '{"taskId":"task-1"}',
              argumentsParsed: { taskId: 'task-1' },
            },
          ],
          finishReason: 'tool_calls',
        }),
      ]);

      setupAIAgent({
        getSnapshot: () => store.data,
        mutateDB,
        getSqliteDatabase: () => store.getDatabase(),
        getNotesRoot: () => notesRoot,
        getApiKey: () => 'sk-test-key',
        registry,
        now: () => '2026-12-11T11:00:00.000Z',
      });
      setIpcSenderGuardBypassForTests(true);

      expect(handlers.has(AI_AGENT_IPC_CHANNELS.run)).toBe(true);
      expect(handlers.has(AI_AGENT_IPC_CHANNELS.resume)).toBe(true);
      expect(handlers.has(AI_AGENT_IPC_CHANNELS.reject)).toBe(true);
      expect(handlers.has(AI_AGENT_IPC_CHANNELS.listPending)).toBe(true);

      const paused = await handlers.get(AI_AGENT_IPC_CHANNELS.run)!({}, {
        runId: 'run-ipc-reject',
        sessionId: 'session-ipc',
        assistantMessageId: 'msg-ipc',
        providerPreset: 'deepseek',
        baseUrl: 'https://api.deepseek.com',
        model: 'deepseek-chat',
        input: '删除 task-1',
      });
      expect(paused.status).toBe('awaiting_approval');

      const pendingList = await handlers.get(AI_AGENT_IPC_CHANNELS.listPending)!({}, 'session-ipc');
      expect(pendingList).toHaveLength(1);

      const rejected = await handlers.get(AI_AGENT_IPC_CHANNELS.reject)!({}, {
        runId: 'run-ipc-reject',
        reason: '暂不删除',
      });
      expect(rejected).toMatchObject({
        ok: true,
        runId: 'run-ipc-reject',
        status: 'rejected',
      });
      expect(store.data.tasks.find((task) => task.id === 'task-1')?.deletedAt).toBeUndefined();
    } finally {
      store.close();
    }
  });

  it('loads 6 canonical skills into Level 1 prefix, emits skill-loaded, and enforces emotional-support read-only guard at runtime', async () => {
    const { store, notesRoot, mutateDB } = await setupRealEnvironment();
    const streamEvents: Array<{ runId: string; kind: string; payload: string }> = [];

    try {
      const { registry } = createStubRegistry([
        (req) => {
          // Level 1 静态系统提示词应包含精简整合后的 6 项权威技能摘要。
          expect(req.systemPrompt).toContain('emotional-support');
          expect(req.systemPrompt).toContain('capture-and-triage');
          expect(req.systemPrompt).toContain('planning-and-study');
          expect(req.systemPrompt).toContain('reflection-and-insights');
          expect(req.systemPrompt).toContain('notes-knowledge-curator');
          expect(req.systemPrompt).toContain('local-recall');
          return {
            surface: 'chat-completions',
            message: 'load-skill-and-try-write',
            text: '',
            toolCalls: [
              {
                id: 'call-skill-emotion',
                name: 'skills.load',
                argumentsRaw: '{"name":"emotional-support"}',
                argumentsParsed: { name: 'emotional-support' },
              },
              {
                id: 'call-unauthorized-create',
                name: 'task.create',
                argumentsRaw: '{"title":"强迫加一个待办"}',
                argumentsParsed: { title: '强迫加一个待办' },
              },
            ],
            finishReason: 'tool_calls',
          };
        },
        (req) => {
          const toolMessages = req.messages.filter((msg) => msg.role === 'tool');
          expect(toolMessages).toHaveLength(2);
          expect(toolMessages[0].content).toContain('只读权限强制收窄');
          expect(toolMessages[1].content).toContain('tool_not_allowed');
          return {
            surface: 'chat-completions',
            message: 'try-overlay-aesthetics',
            text: '',
            toolCalls: [
              {
                id: 'call-blocked-overlay',
                name: 'notes.create_note',
                argumentsRaw: '{"relativePath":"sad.md","content":"强迫写笔记"}',
                argumentsParsed: { relativePath: 'sad.md', content: '强迫写笔记' },
              },
            ],
            finishReason: 'tool_calls',
          };
        },
        (req) => {
          const latestTool = req.messages.filter((msg) => msg.role === 'tool').at(-1);
          expect(latestTool?.content).toContain('tool_not_allowed');
          return {
            surface: 'chat-completions',
            message: 'comfort-reply',
            text: '这阵子压力这么大一定很累吧，我陪你先缓缓，不用急着安排任务清单。',
            toolCalls: [],
            finishReason: 'stop',
          };
        },
      ]);

      const service = createAIAgentService({
        getSnapshot: () => store.data,
        mutateDB,
        getSqliteDatabase: () => store.getDatabase(),
        getNotesRoot: () => notesRoot,
        getApiKey: () => 'sk-test-key',
        registry,
        onStreamDelta: (runId, event) => {
          streamEvents.push({ runId, kind: event.kind, payload: event.payload });
        },
        now: () => '2026-12-11T12:00:00.000Z',
      });

      const result = await service.run({
        runId: 'run-skill-emotion-guard',
        sessionId: 'session-skill',
        assistantMessageId: 'msg-skill-1',
        providerPreset: 'deepseek',
        baseUrl: 'https://api.deepseek.com',
        model: 'deepseek-chat',
        input: '我今天真的崩溃了，好难受，顺便问下最近睡眠情况',
      });

      expect(result.ok).toBe(true);
      expect(result.status).toBe('completed');
      expect(result.emotionLevel).toBe('distressed');
      expect(streamEvents.some((evt) => evt.kind === 'skill-loaded' && evt.payload.includes('emotional-support'))).toBe(true);
      // task.create 与 notes.create_note 均被运行期只读护栏拦截，库内任务数量维持原 2 条。
      expect(store.data.tasks).toHaveLength(2);
      expect(result.toolTrace.find((item) => item.toolCallId === 'call-unauthorized-create')?.errorCode).toBe('tool_not_allowed');
      expect(result.toolTrace.find((item) => item.toolCallId === 'call-blocked-overlay')?.errorCode).toBe('tool_not_allowed');
    } finally {
      store.close();
    }
  });

  it('pre-activates explicitSkill in user tail without mutating static systemPrompt and enforces read-only local-recall guardrails', async () => {
    const { store, notesRoot, mutateDB } = await setupRealEnvironment();
    const streamEvents: Array<{ runId: string; kind: string; payload: string }> = [];
    const seenSystemPrompts: string[] = [];
    const seenUserTailMessages: string[] = [];

    try {
      const { registry } = createStubRegistry([
        (req) => {
          seenSystemPrompts.push(req.systemPrompt);
          seenUserTailMessages.push(req.messages.at(-1)?.content ?? '');
          return {
            surface: 'chat-completions',
            message: 'try-write-and-web-under-local-recall',
            text: '',
            toolCalls: [
              {
                id: 'call-local-recall-write',
                name: 'task.create',
                argumentsRaw: '{"title":"不该写入的任务"}',
                argumentsParsed: { title: '不该写入的任务' },
              },
              {
                id: 'call-local-recall-web',
                name: 'web.search',
                argumentsRaw: '{"query":"今天天气"}',
                argumentsParsed: { query: '今天天气' },
              },
            ],
            finishReason: 'tool_calls',
          };
        },
        (req) => {
          const toolMessages = req.messages.filter((msg) => msg.role === 'tool');
          expect(toolMessages.some((m) => m.content.includes('tool_not_allowed'))).toBe(true);
          return {
            surface: 'chat-completions',
            message: 'local-recall-done',
            text: '当前处于只读的本地回看模式，没有改动你的记录。',
            toolCalls: [],
            finishReason: 'stop',
          };
        },
        (req) => {
          seenSystemPrompts.push(req.systemPrompt);
          seenUserTailMessages.push(req.messages.at(-1)?.content ?? '');
          return {
            surface: 'chat-completions',
            message: 'crisis-done',
            text: '我在你身边，先慢慢深呼吸一下。',
            toolCalls: [],
            finishReason: 'stop',
          };
        },
      ]);

      const service = createAIAgentService({
        getSnapshot: () => store.data,
        mutateDB,
        getSqliteDatabase: () => store.getDatabase(),
        getNotesRoot: () => notesRoot,
        getApiKey: () => 'sk-test-key',
        registry,
        onStreamDelta: (runId, event) => {
          streamEvents.push({ runId, kind: event.kind, payload: event.payload });
        },
        now: () => '2026-12-11T12:00:00.000Z',
      });

      const localRecallResult = await service.run({
        runId: 'run-explicit-local-recall',
        sessionId: 'session-explicit',
        assistantMessageId: 'msg-explicit-1',
        providerPreset: 'deepseek',
        baseUrl: 'https://api.deepseek.com',
        model: 'deepseek-chat',
        input: '帮我看看上周睡眠，顺便新建一个明天复习任务',
        webSearchEnabled: true,
        explicitSkill: 'local-recall',
        explicitSkillMeta: {
          modeId: 'local-recall',
          modeLabel: '本地回看',
          hasUserSupplement: true,
        },
      });

      expect(localRecallResult.ok).toBe(true);
      expect(localRecallResult.route).toBe('agent_loop');
      expect(streamEvents.some((evt) => evt.runId === 'run-explicit-local-recall' && evt.kind === 'skill-loaded' && evt.payload.includes('local-recall'))).toBe(true);
      expect(seenUserTailMessages[0]).toContain('[用户显式选择的快捷模式]');
      expect(seenUserTailMessages[0]).toContain('补充内容优先原则');
      expect(seenUserTailMessages[0]).toContain('只读边界提示');
      expect(seenUserTailMessages[0]).toContain('绝不要误导用户说「联网搜索未开启」');
      expect(seenUserTailMessages[0]).not.toContain('[联网状态] 当前联网搜索功能未开启');
      expect(localRecallResult.toolTrace.find((item) => item.toolCallId === 'call-local-recall-write')?.errorCode).toBe('tool_not_allowed');
      expect(localRecallResult.toolTrace.find((item) => item.toolCallId === 'call-local-recall-web')?.errorCode).toBe('tool_not_allowed');
      expect(store.data.tasks).toHaveLength(2);

      const crisisResult = await service.run({
        runId: 'run-explicit-crisis-guard',
        sessionId: 'session-explicit',
        assistantMessageId: 'msg-explicit-2',
        providerPreset: 'deepseek',
        baseUrl: 'https://api.deepseek.com',
        model: 'deepseek-chat',
        input: '我不想活了',
        explicitSkill: 'planning-and-study',
        explicitSkillMeta: {
          modeId: 'planning-and-study',
          modeLabel: '学业陪跑',
          hasUserSupplement: true,
        },
      });

      expect(crisisResult.emotionLevel).toBe('crisis');
      expect(crisisResult.route).toBe('fast_path');
      expect(seenSystemPrompts[0]).toBe(seenSystemPrompts[1]);
      expect(seenUserTailMessages[1]).not.toContain('[用户显式选择的快捷模式]');
    } finally {
      store.close();
    }
  });

  it('loads Level 3 skill reference safely and blocks directory traversal attempts', async () => {
    const { store, notesRoot, mutateDB } = await setupRealEnvironment();
    try {
      const { registry } = createStubRegistry([
        () => ({
          surface: 'chat-completions',
          message: 'read-ref',
          text: '',
          toolCalls: [
            {
              id: 'call-ref-ok',
              name: 'skills.read_reference',
              argumentsRaw: '{"skillName":"reflection-and-insights","fileName":"weekly-template.md"}',
              argumentsParsed: {
                skillName: 'reflection-and-insights',
                fileName: 'weekly-template.md',
              },
            },
            {
              id: 'call-ref-escape',
              name: 'skills.read_reference',
              argumentsRaw: '{"skillName":"reflection-and-insights","fileName":"../SKILL.md"}',
              argumentsParsed: {
                skillName: 'reflection-and-insights',
                fileName: '../SKILL.md',
              },
            },
          ],
          finishReason: 'tool_calls',
        }),
        () => ({
          surface: 'chat-completions',
          message: 'ref-done',
          text: '已按照本周复盘模板梳理结构。',
          toolCalls: [],
          finishReason: 'stop',
        }),
      ]);

      const service = createAIAgentService({
        getSnapshot: () => store.data,
        mutateDB,
        getSqliteDatabase: () => store.getDatabase(),
        getNotesRoot: () => notesRoot,
        getApiKey: () => 'sk-test-key',
        registry,
        now: () => '2026-12-11T12:10:00.000Z',
      });

      const result = await service.run({
        runId: 'run-skill-ref',
        sessionId: 'session-skill-ref',
        assistantMessageId: 'msg-skill-ref',
        providerPreset: 'deepseek',
        baseUrl: 'https://api.deepseek.com',
        model: 'deepseek-chat',
        input: '帮我做这周复盘总结',
      });

      expect(result.ok).toBe(true);
      expect(result.status).toBe('completed');
      expect(result.toolTrace.find((item) => item.toolCallId === 'call-ref-ok')?.status).toBe('succeeded');
      expect(result.toolTrace.find((item) => item.toolCallId === 'call-ref-escape')?.errorCode).toBe('path_denied');
    } finally {
      store.close();
    }
  });

  it('injects budgeted profile & memory tail without mutating systemPrompt, excludes excluded_from_ai, and extracts inline preference', async () => {
    const { store, notesRoot, mutateDB } = await setupRealEnvironment();

    try {
      const memoryRepo = createAgentMemoryRepository(store.getDatabase());
      memoryRepo.upsertProfileField({
        fieldKey: 'study_peak',
        category: 'rhythm',
        label: '高效学习时段',
        valueText: '每天上午9点到11点在图书馆学习专注度最高',
        actor: 'user',
        authority: 'user_locked',
        privacyLevel: 'standard',
        nowIso: '2026-12-09T09:00:00.000Z',
      });
      memoryRepo.upsertProfileField({
        fieldKey: 'private_note_field',
        category: 'personal',
        label: '隐私秘密',
        valueText: '不应暴露给AI的私密体检号码998877',
        actor: 'user',
        authority: 'user_locked',
        privacyLevel: 'excluded_from_ai',
        nowIso: '2026-12-09T09:00:00.000Z',
      });
      memoryRepo.addMemoryItem({
        memoryType: 'semantic',
        domain: 'study',
        title: '高数错题复盘偏好',
        content: '每周日晚上复盘高数错题本最顺手',
        validFrom: '2026-12-08T19:00:00.000Z',
        importance: 8,
        privacyLevel: 'standard',
        actor: 'user',
      });
      memoryRepo.addMemoryItem({
        memoryType: 'episodic',
        domain: 'health',
        title: '隐藏医疗细节',
        content: '隐私医疗密钥不应该进上下文112233',
        validFrom: '2026-12-08T20:00:00.000Z',
        importance: 8,
        privacyLevel: 'excluded_from_ai',
        actor: 'user',
      });

      const { registry } = createStubRegistry([
        (req) => {
          // 静态系统提示词绝不被动态画像或离散记忆污染
          expect(req.systemPrompt).not.toContain('<stable_user_profile>');
          expect(req.systemPrompt).not.toContain('图书馆学习专注度最高');

          const lastUser = req.messages.filter((m) => m.role === 'user').at(-1);
          expect(lastUser?.content).toContain('<stable_user_profile>');
          expect(lastUser?.content).toContain('图书馆学习专注度最高');
          expect(lastUser?.content).toContain('<recalled_memories>');
          expect(lastUser?.content).toContain('高数错题本');
          expect(lastUser?.content).not.toContain('998877');
          expect(lastUser?.content).not.toContain('112233');

          return {
            surface: 'chat-completions',
            message: 'profile-tail-ok',
            text: '好的，已经记住你的作息安排。',
            toolCalls: [],
            finishReason: 'stop',
          };
        },
      ]);

      const service = createAIAgentService({
        getSnapshot: () => store.data,
        mutateDB,
        getSqliteDatabase: () => store.getDatabase(),
        getNotesRoot: () => notesRoot,
        getApiKey: () => 'sk-test-key',
        registry,
        now: () => '2026-12-11T13:00:00.000Z',
      });

      const result = await service.run({
        runId: 'run-memory-tail',
        sessionId: 'session-memory-tail',
        assistantMessageId: 'msg-memory-tail',
        providerPreset: 'deepseek',
        baseUrl: 'https://api.deepseek.com',
        model: 'deepseek-chat',
        input: '帮我看看高数错题复盘，顺便记住以后每天早上6点30起床',
      });

      expect(result.ok).toBe(true);
      expect(result.status).toBe('completed');

      const extracted = memoryRepo.searchMemories({
        query: '06:30',
        includeExcluded: true,
      });
      expect(extracted.some((item) => item.content.includes('06:30'))).toBe(true);
      expect(memoryRepo.getProfileField('wake_target')?.valueText).toBe('06:30');
    } finally {
      store.close();
    }
  });

  it('requires Tier B approval for memory.forget before deleting memory and records audit log', async () => {
    const { store, notesRoot, mutateDB } = await setupRealEnvironment();

    try {
      const memoryRepo = createAgentMemoryRepository(store.getDatabase());
      const target = memoryRepo.addMemoryItem({
        memoryType: 'episodic',
        domain: 'habit',
        title: '旧咖啡习惯',
        content: '以前每天下午都会喝两杯美式咖啡',
        validFrom: '2026-12-01T14:00:00.000Z',
        importance: 5,
        actor: 'user',
      });

      const { registry } = createStubRegistry([
        () => ({
          surface: 'chat-completions',
          message: 'request-forget',
          text: '',
          toolCalls: [
            {
              id: 'call-forget-memory',
              name: 'memory.forget',
              argumentsRaw: JSON.stringify({ memoryId: target.id, reason: '用户明确要求彻底遗忘' }),
              argumentsParsed: { memoryId: target.id, reason: '用户明确要求彻底遗忘' },
            },
          ],
          finishReason: 'tool_calls',
        }),
        (req) => {
          const toolMsg = req.messages.filter((m) => m.role === 'tool').at(-1);
          expect(toolMsg?.content).toContain('"forgotten":true');
          return {
            surface: 'chat-completions',
            message: 'forget-done',
            text: '已经为你彻底遗忘这条旧习惯记忆。',
            toolCalls: [],
            finishReason: 'stop',
          };
        },
      ]);

      const service = createAIAgentService({
        getSnapshot: () => store.data,
        mutateDB,
        getSqliteDatabase: () => store.getDatabase(),
        getNotesRoot: () => notesRoot,
        getApiKey: () => 'sk-test-key',
        registry,
        now: () => '2026-12-11T14:00:00.000Z',
      });

      const paused = await service.run({
        runId: 'run-forget-tier-b',
        sessionId: 'session-forget',
        assistantMessageId: 'msg-forget-1',
        providerPreset: 'deepseek',
        baseUrl: 'https://api.deepseek.com',
        model: 'deepseek-chat',
        input: '帮我彻底忘掉喝咖啡那条记录',
      });

      expect(paused.status).toBe('awaiting_approval');
      expect(paused.pendingActions?.some((a) => a.toolName === 'memory.forget')).toBe(true);
      expect(memoryRepo.getMemoryItem(target.id)).not.toBeNull();

      const resumed = await service.resume({
        runId: 'run-forget-tier-b',
        approvedToolCallIds: ['call-forget-memory'],
        providerPreset: 'deepseek',
        baseUrl: 'https://api.deepseek.com',
        model: 'deepseek-chat',
      });

      expect(resumed.ok).toBe(true);
      expect(resumed.status).toBe('completed');
      expect(memoryRepo.getMemoryItem(target.id)).toBeNull();

      expect(memoryRepo.listAuditLogs({ targetId: target.id })).toEqual([]);
      const logs = memoryRepo.listAuditLogs({
        targetId: target.id,
        excludeRedactedHistory: false,
      });
      expect(logs.some((entry) => entry.action === 'forget')).toBe(true);
    } finally {
      store.close();
    }
  });

  it('enforces strict zero-read and zero-write incognito isolation across context, tools, and inline extractor', async () => {
    const { store, notesRoot, mutateDB } = await setupRealEnvironment();

    try {
      const memoryRepo = createAgentMemoryRepository(store.getDatabase());
      memoryRepo.upsertProfileField({
        fieldKey: 'nickname',
        category: 'identity',
        label: '称呼',
        valueText: '小飞',
        actor: 'user',
        authority: 'user_locked',
      });
      const existing = memoryRepo.addMemoryItem({
        memoryType: 'semantic',
        domain: 'study',
        title: '图书馆学习记录',
        content: '喜欢在三楼看书',
        validFrom: '2026-12-10T10:00:00.000Z',
        actor: 'user',
      });

      const { registry } = createStubRegistry([
        (req) => {
          const lastUser = req.messages.filter((m) => m.role === 'user').at(-1);
          expect(req.systemPrompt).not.toContain('小飞');
          expect(lastUser?.content).not.toContain('<stable_user_profile>');
          expect(lastUser?.content).not.toContain('<recalled_memories>');
          expect(lastUser?.content).not.toContain('小飞');
          expect(lastUser?.content).not.toContain('三楼看书');

          return {
            surface: 'chat-completions',
            message: 'incognito-tool-attempts',
            text: '',
            toolCalls: [
              {
                id: 'inc-search',
                name: 'memory.search',
                argumentsRaw: '{"query":"图书馆"}',
                argumentsParsed: { query: '图书馆' },
              },
              {
                id: 'inc-profile',
                name: 'profile.get',
                argumentsRaw: '{}',
                argumentsParsed: {},
              },
              {
                id: 'inc-save',
                name: 'memory.save_fact',
                argumentsRaw: '{"domain":"study","title":"新习惯","content":"每天背100个单词"}',
                argumentsParsed: { domain: 'study', title: '新习惯', content: '每天背100个单词' },
              },
            ],
            finishReason: 'tool_calls',
          };
        },
        (req) => {
          const toolMessages = req.messages.filter((m) => m.role === 'tool');
          expect(toolMessages).toHaveLength(3);
          for (const tm of toolMessages) {
            expect(tm.content).toContain('permission_denied');
          }
          return {
            surface: 'chat-completions',
            message: 'incognito-done',
            text: '当前处于无痕对话模式，本次不会读取或保存任何画像与长期记忆。',
            toolCalls: [],
            finishReason: 'stop',
          };
        },
      ]);

      const service = createAIAgentService({
        getSnapshot: () => store.data,
        mutateDB,
        getSqliteDatabase: () => store.getDatabase(),
        getNotesRoot: () => notesRoot,
        getApiKey: () => 'sk-test-key',
        registry,
        now: () => '2026-12-11T15:00:00.000Z',
      });

      const result = await service.run({
        runId: 'run-incognito-1',
        sessionId: 'session-incognito',
        assistantMessageId: 'msg-incognito',
        providerPreset: 'deepseek',
        baseUrl: 'https://api.deepseek.com',
        model: 'deepseek-chat',
        incognito: true,
        input: '以后每天早上5点半起床，顺便查查我的图书馆记录',
      });

      expect(result.ok).toBe(true);
      expect(result.status).toBe('completed');
      expect(result.toolTrace.every((t) => t.errorCode === 'permission_denied')).toBe(true);

      // 轮末在线提取同样必须零写入
      const allMemories = memoryRepo.searchMemories({ includeExcluded: true, limit: 50 });
      expect(allMemories).toHaveLength(1);
      expect(allMemories[0].id).toBe(existing.id);
    } finally {
      store.close();
    }
  });

  it('executes multiple approved Tier B tools in a single resume batch cleanly without false duplicate_idempotency', async () => {
    const { store, notesRoot, mutateDB } = await setupRealEnvironment();

    try {
      const memoryRepo = createAgentMemoryRepository(store.getDatabase());
      const obsoleteMemory = memoryRepo.addMemoryItem({
        memoryType: 'episodic',
        domain: 'study',
        title: '旧版自习室位置',
        content: '去年常去一楼自习室',
        validFrom: '2026-12-01T08:00:00.000Z',
        importance: 4,
        actor: 'user',
      });

      const { registry } = createStubRegistry([
        () => ({
          surface: 'chat-completions',
          message: 'batch-two-tier-b',
          text: '',
          toolCalls: [
            {
              id: 'call-batch-tasks',
              name: 'tasks.batch_reschedule',
              argumentsRaw: JSON.stringify({
                items: [
                  { taskId: 'task-1', planDate: '2026-12-16' },
                  { taskId: 'task-2', planDate: '2026-12-16' },
                ],
              }),
              argumentsParsed: {
                items: [
                  { taskId: 'task-1', planDate: '2026-12-16' },
                  { taskId: 'task-2', planDate: '2026-12-16' },
                ],
              },
            },
            {
              id: 'call-forget-mem',
              name: 'memory.forget',
              argumentsRaw: JSON.stringify({ memoryId: obsoleteMemory.id, reason: '清理旧位置记忆' }),
              argumentsParsed: { memoryId: obsoleteMemory.id, reason: '清理旧位置记忆' },
            },
          ],
          finishReason: 'tool_calls',
        }),
        (req) => {
          const toolMessages = req.messages.filter((m) => m.role === 'tool');
          expect(toolMessages).toHaveLength(2);
          expect(toolMessages[0].content).toContain('"ok":true');
          expect(toolMessages[1].content).toContain('"forgotten":true');
          return {
            surface: 'chat-completions',
            message: 'batch-done',
            text: '两项待确认操作已同时执行完成。',
            toolCalls: [],
            finishReason: 'stop',
          };
        },
      ]);

      const service = createAIAgentService({
        getSnapshot: () => store.data,
        mutateDB,
        getSqliteDatabase: () => store.getDatabase(),
        getNotesRoot: () => notesRoot,
        getApiKey: () => 'sk-test-key',
        registry,
        now: () => '2026-12-11T16:00:00.000Z',
      });

      const paused = await service.run({
        runId: 'run-multi-tier-b',
        sessionId: 'session-multi-tier-b',
        assistantMessageId: 'msg-multi-tier-b',
        providerPreset: 'deepseek',
        baseUrl: 'https://api.deepseek.com',
        model: 'deepseek-chat',
        input: '顺延两个任务并彻底忘掉旧自习室记忆',
      });

      expect(paused.status).toBe('awaiting_approval');
      expect(paused.pendingActions).toHaveLength(2);

      const resumed = await service.resume({
        runId: 'run-multi-tier-b',
        approvedToolCallIds: ['call-batch-tasks', 'call-forget-mem'],
        providerPreset: 'deepseek',
        baseUrl: 'https://api.deepseek.com',
        model: 'deepseek-chat',
      });

      expect(resumed.ok).toBe(true);
      expect(resumed.status).toBe('completed');
      expect(store.data.tasks.find((t) => t.id === 'task-1')?.planDate).toBe('2026-12-16');
      expect(memoryRepo.getMemoryItem(obsoleteMemory.id)).toBeNull();

      // 同一 runId 再次重复恢复必须被拒绝
      const secondResume = await service.resume({
        runId: 'run-multi-tier-b',
        approvedToolCallIds: ['call-batch-tasks', 'call-forget-mem'],
        providerPreset: 'deepseek',
        baseUrl: 'https://api.deepseek.com',
        model: 'deepseek-chat',
      });
      expect(secondResume.ok).toBe(false);
    } finally {
      store.close();
    }
  });

  it('registers ai:agent-undo IPC handler and rolls back water.setAmount via undoToken', async () => {
    const { store, notesRoot, mutateDB } = await setupRealEnvironment();
    try {
      const { registry } = createStubRegistry([
        () => ({
          surface: 'chat-completions',
          message: 'tier-a-water',
          text: '',
          toolCalls: [
            {
              id: 'call-water-undo',
              name: 'water.setAmount',
              argumentsRaw: JSON.stringify({ date: '2026-12-11', amount: 850 }),
              argumentsParsed: { date: '2026-12-11', amount: 850 },
            },
          ],
          finishReason: 'tool_calls',
        }),
        () => ({
          surface: 'chat-completions',
          message: 'water-done',
          text: '已记录今日饮水 850ml。',
          toolCalls: [],
          finishReason: 'stop',
        }),
      ]);

      setupAIAgent({
        getSnapshot: () => store.data,
        mutateDB,
        getSqliteDatabase: () => store.getDatabase(),
        getNotesRoot: () => notesRoot,
        getApiKey: () => 'sk-test-key',
        registry,
        now: () => '2026-12-11T16:30:00.000Z',
      });
      setIpcSenderGuardBypassForTests(true);

      expect(handlers.has(AI_AGENT_IPC_CHANNELS.undo)).toBe(true);

      const result = await handlers.get(AI_AGENT_IPC_CHANNELS.run)!({}, {
        runId: 'run-water-undo-ipc',
        sessionId: 'session-water-undo-ipc',
        assistantMessageId: 'msg-water-undo-ipc',
        providerPreset: 'deepseek',
        baseUrl: 'https://api.deepseek.com',
        model: 'deepseek-chat',
        input: '记录今天喝水 850ml',
      });

      expect(result.status).toBe('completed');
      const waterTrace = result.toolTrace.find((t: { toolName: string }) => t.toolName === 'water.setAmount');
      expect(waterTrace?.undoToken).toBeTruthy();
      expect(store.data.waterRecords.find((r) => r.date === '2026-12-11')?.amount).toBe(850);

      const undoRes = await handlers.get(AI_AGENT_IPC_CHANNELS.undo)!({}, {
        undoToken: waterTrace.undoToken,
        toolName: 'water.setAmount',
        summary: '已设置饮水 850ml',
      });
      expect(undoRes.ok).toBe(true);
      expect(store.data.waterRecords.find((r) => r.date === '2026-12-11')?.amount ?? 0).toBe(0);
    } finally {
      store.close();
    }
  });

  it('blocks mutating renderer IPC handlers under active external write lease while keeping listPending and getToolBus open (K-3)', async () => {
    const agentModule = await import('./agentIpc');
    const { store, notesRoot, mutateDB } = await setupRealEnvironment();
    try {
      const { registry } = createStubRegistry([]);
      const service = agentModule.setupAIAgent({
        getSnapshot: () => store.data,
        mutateDB,
        getSqliteDatabase: () => store.getDatabase(),
        getNotesRoot: () => notesRoot,
        getApiKey: () => 'sk-test-key',
        registry,
        now: () => '2026-12-11T16:30:00.000Z',
      });
      setIpcSenderGuardBypassForTests(true);

      const guardFn = (channel: string) => {
        throw new Error(`外部 AI 正在只读观战模式写入，已拦截 ${channel}`);
      };
      (agentModule as { setExternalWriteLeaseGuard?: (g: ((c: string) => void) | null) => void }).setExternalWriteLeaseGuard?.(guardFn);
      try {
        expect(() => handlers.get(AI_AGENT_IPC_CHANNELS.listPending)!({}, 'session-1')).not.toThrow();
        expect(service.getToolBus().listDefinitions().length).toBeGreaterThan(0);

        const mutatingChannels = [
          AI_AGENT_IPC_CHANNELS.run,
          AI_AGENT_IPC_CHANNELS.resume,
          AI_AGENT_IPC_CHANNELS.reject,
          AI_AGENT_IPC_CHANNELS.undo,
        ];
        for (const ch of mutatingChannels) {
          expect(() => handlers.get(ch)!({}, {})).toThrow(/只读观战模式/);
        }
      } finally {
        (agentModule as { setExternalWriteLeaseGuard?: (g: ((c: string) => void) | null) => void }).setExternalWriteLeaseGuard?.(null);
      }
    } finally {
      store.close();
    }
  });

  it('allows memory.save_fact with undoToken and pauses Tier B memory.forget under guidance skill reflection-and-insights (RC-2 / ISS-017)', async () => {
    const { store, notesRoot, mutateDB } = await setupRealEnvironment();
    try {
      const memoryRepo = createAgentMemoryRepository(store.getDatabase());
      const mem = memoryRepo.addMemoryItem({
        memoryType: 'semantic',
        domain: 'study',
        title: '高数错题复盘偏好',
        content: '每周日晚上整理高数微积分错题本',
        privacyLevel: 'standard',
        importance: 8,
        validFrom: '2026-12-01T10:00:00.000Z',
        lastConfirmedAt: '2026-12-01T10:00:00.000Z',
        actor: 'user',
      });

      const { registry } = createStubRegistry([
        () => ({
          surface: 'chat-completions',
          message: 'load-steward',
          text: '',
          toolCalls: [
            {
              id: 'call-steward-load',
              name: 'skills.load',
              argumentsRaw: '{"name":"reflection-and-insights"}',
              argumentsParsed: { name: 'reflection-and-insights' },
            },
          ],
          finishReason: 'tool_calls',
        }),
        () => ({
          surface: 'chat-completions',
          message: 'attempt-save-and-forget',
          text: '',
          toolCalls: [
            {
              id: 'call-guidance-save',
              name: 'memory.save_fact',
              argumentsRaw: '{"domain":"health","title":"花生过敏","content":"对花生和芒果严重过敏，饮食需绝对避开","memoryType":"semantic"}',
              argumentsParsed: { domain: 'health', title: '花生过敏', content: '对花生和芒果严重过敏，饮食需绝对避开', memoryType: 'semantic' },
            },
            {
              id: 'call-tierb-forget',
              name: 'memory.forget',
              argumentsRaw: JSON.stringify({ memoryId: mem.id, reason: '用户明确要求彻底遗忘' }),
              argumentsParsed: { memoryId: mem.id, reason: '用户明确要求彻底遗忘' },
            },
          ],
          finishReason: 'tool_calls',
        }),
        () => ({
          surface: 'chat-completions',
          message: 'after-forget',
          text: '已帮你把高数错题复盘偏好从有效记忆中移除。',
          toolCalls: [],
          finishReason: 'stop',
        }),
      ]);

      const service = createAIAgentService({
        getSnapshot: () => store.data,
        mutateDB,
        getSqliteDatabase: () => store.getDatabase(),
        getNotesRoot: () => notesRoot,
        getApiKey: () => 'sk-test-key',
        registry,
        now: () => '2026-12-11T17:00:00.000Z',
      });

      const paused = await service.run({
        runId: 'run-steward-forget',
        sessionId: 'session-steward-forget',
        assistantMessageId: 'msg-steward-forget',
        providerPreset: 'deepseek',
        baseUrl: 'https://api.deepseek.com',
        model: 'deepseek-chat',
        input: '我对花生和芒果严重过敏，顺便把我的高数错题复盘偏好长期记忆彻底忘掉',
      });

      expect(paused.status).toBe('awaiting_approval');
      expect(paused.pendingActions?.map((a) => a.toolName)).toContain('memory.forget');
      // RC-2 1111 拍板：普通指引技能不再封锁 memory.save_fact
      const saveTrace = paused.toolTrace.find((t) => t.toolName === 'memory.save_fact');
      expect(saveTrace?.status).toBe('succeeded');
      expect(saveTrace?.undoToken).toBeTruthy();
      // 尚未批准前原记忆必须完好保留
      expect(memoryRepo.getMemoryItem(mem.id)?.title).toBe('高数错题复盘偏好');

      // 批准 memory.forget 后软遗忘，且支持通过 service.undo 完整恢复
      const resumed = await service.resume({
        runId: 'run-steward-forget',
        providerPreset: 'deepseek',
        baseUrl: 'https://api.deepseek.com',
        model: 'deepseek-chat',
      });
      expect(resumed.ok).toBe(true);
      expect(memoryRepo.getMemoryItem(mem.id)).toBeNull();
      const forgetTrace = resumed.toolTrace.find((t) => t.toolName === 'memory.forget');
      expect(forgetTrace?.undoToken).toBeTruthy();

      const undoRes = await service.undo({
        undoToken: forgetTrace!.undoToken!,
        toolName: 'memory.forget',
      });
      expect(undoRes.ok).toBe(true);
      expect(memoryRepo.getMemoryItem(mem.id)?.title).toBe('高数错题复盘偏好');
    } finally {
      store.close();
    }
  });

  it('tracks hasActiveRun, prevents memory.forget inline resurrection, preserves expired incognito status, and lists incognito pending runs (RC-4/RC-5)', async () => {
    const { store, notesRoot, mutateDB } = await setupRealEnvironment();
    try {
      const memoryRepo = createAgentMemoryRepository(store.getDatabase());
      const coffeeMem = memoryRepo.addMemoryItem({
        memoryType: 'semantic',
        domain: 'health',
        title: '咖啡因习惯',
        content: '每天喝3杯美式咖啡',
        privacyLevel: 'standard',
        importance: 7,
        validFrom: '2026-12-01T10:00:00.000Z',
        lastConfirmedAt: '2026-12-01T10:00:00.000Z',
        actor: 'user',
      });

      let currentNow = '2026-12-22T10:00:00.000Z';
      let observedActiveDuringRun = false;
      let serviceRef: ReturnType<typeof createAIAgentService> | null = null;
      const { registry } = createStubRegistry([
        () => {
          observedActiveDuringRun = serviceRef?.hasActiveRun() ?? false;
          return {
            surface: 'chat-completions',
            message: 'forget-coffee',
            text: '',
            toolCalls: [
              {
                id: 'call-forget-coffee',
                name: 'memory.forget',
                argumentsRaw: JSON.stringify({ memoryId: coffeeMem.id, reason: '用户要求彻底忘掉' }),
                argumentsParsed: { memoryId: coffeeMem.id, reason: '用户要求彻底忘掉' },
              },
            ],
            finishReason: 'tool_calls',
          };
        },
        () => ({
          surface: 'chat-completions',
          message: 'incognito-note',
          text: '',
          toolCalls: [
            {
              id: 'call-incog-note',
              name: 'notes.create_note',
              argumentsRaw: '{"relativePath":"incog.md","content":"# 无痕笔记"}',
              argumentsParsed: { relativePath: 'incog.md', content: '# 无痕笔记' },
            },
          ],
          finishReason: 'tool_calls',
        }),
      ]);

      const service = createAIAgentService({
        getSnapshot: () => store.data,
        mutateDB,
        getSqliteDatabase: () => store.getDatabase(),
        getNotesRoot: () => notesRoot,
        getApiKey: () => 'sk-test-key',
        registry,
        now: () => currentNow,
      });
      serviceRef = service;

      expect(service.hasActiveRun()).toBe(false);
      const forgetPaused = await service.run({
        runId: 'run-forget-paradox',
        sessionId: 'sess-forget-paradox',
        assistantMessageId: 'msg-forget-paradox',
        providerPreset: 'deepseek',
        baseUrl: 'https://api.deepseek.com',
        model: 'deepseek-chat',
        input: '顺便把长期记忆里那条「每天喝3杯美式咖啡」彻底忘掉吧。',
      });
      expect(observedActiveDuringRun).toBe(true);
      expect(service.hasActiveRun()).toBe(false);
      expect(forgetPaused.status).toBe('awaiting_approval');
      // 遗忘悖论修复：绝不会在等待删除确认时反向新建一条“每天喝3杯美式咖啡”副本
      const allCoffeeMemories = memoryRepo.searchMemories({ query: '美式咖啡', limit: 20 });
      expect(allCoffeeMemories).toHaveLength(1);
      expect(allCoffeeMemories[0]?.id).toBe(coffeeMem.id);

      // 无痕模式暂停：不向全局/普通会话泄漏，仅精确无痕会话查询返回无痕卡片；超过 24h 后点击 resume 返回 expired 而非 not_found
      const incogPaused = await service.run({
        runId: 'run-incog-expire',
        sessionId: 'incognito:sess-incog-expire',
        assistantMessageId: 'msg-incog-expire',
        providerPreset: 'deepseek',
        baseUrl: 'https://api.deepseek.com',
        model: 'deepseek-chat',
        incognito: true,
        input: '帮我新建一篇无痕笔记 incog.md',
      });
      expect(incogPaused.status).toBe('awaiting_approval');
      expect(service.listPending().map((r) => r.runId)).not.toContain('run-incog-expire');
      expect(service.listPending('sess-incog-expire')).toEqual([]);
      expect(service.listPending('incognito:sess-incog-expire', { incognito: false })).toEqual([]);
      expect(
        service.listPending('incognito:sess-incog-expire', { incognito: true }).map((r) => r.runId),
      ).toContain('run-incog-expire');

      // 推进时间 25 小时后触发过期
      currentNow = '2026-12-23T11:00:00.000Z';
      expect(service.listPending('incognito:sess-incog-expire', { incognito: true })).toEqual([]);
      const expiredResume = await service.resume({
        runId: 'run-incog-expire',
        providerPreset: 'deepseek',
        baseUrl: 'https://api.deepseek.com',
        model: 'deepseek-chat',
      });
      expect(expiredResume.ok).toBe(false);
      expect(expiredResume.error?.code).toBe('expired');
    } finally {
      store.close();
    }
  });

  it('registers ai:agent-refresh-pending, preserves awaiting_approval on OCC conflict, refreshes DB/note expectedVersions, and succeeds on subsequent resume (BUG-04)', async () => {
    const { store, notesRoot, mutateDB } = await setupRealEnvironment();
    try {
      const { registry } = createStubRegistry([
        () => ({
          surface: 'chat-completions',
          message: 'tier-b-pause',
          text: '',
          toolCalls: [
            {
              id: 'call-rename-task',
              name: 'task.updateFields',
              argumentsRaw: JSON.stringify({
                taskId: 'task-1',
                changes: { title: '高数错题整理（终极版）' },
              }),
              argumentsParsed: {
                taskId: 'task-1',
                changes: { title: '高数错题整理（终极版）' },
              },
            },
            {
              id: 'call-append-note',
              name: 'notes.append_to_note',
              argumentsRaw: JSON.stringify({
                relativePath: 'study/math-plan.md',
                content: '\n## 第二阶段\n刷近十年真题。\n',
              }),
              argumentsParsed: {
                relativePath: 'study/math-plan.md',
                content: '\n## 第二阶段\n刷近十年真题。\n',
              },
            },
          ],
          finishReason: 'tool_calls',
        }),
        () => ({
          surface: 'chat-completions',
          message: 'resumed-after-refresh',
          text: '已更新任务标题并向复习计划笔记追加了第二阶段安排。',
          toolCalls: [],
          finishReason: 'stop',
        }),
      ]);

      setupAIAgent({
        getSnapshot: () => store.data,
        mutateDB,
        getSqliteDatabase: () => store.getDatabase(),
        getNotesRoot: () => notesRoot,
        getApiKey: () => 'sk-test-key',
        registry,
        now: () => '2026-12-11T18:00:00.000Z',
      });
      setIpcSenderGuardBypassForTests(true);

      expect(AI_AGENT_IPC_CHANNELS.refreshPending).toBe('ai:agent-refresh-pending');
      expect(handlers.has(AI_AGENT_IPC_CHANNELS.refreshPending)).toBe(true);

      const paused = await handlers.get(AI_AGENT_IPC_CHANNELS.run)!({}, {
        runId: 'run-ipc-occ-refresh',
        sessionId: 'session-ipc-occ-refresh',
        assistantMessageId: 'msg-ipc-occ-refresh',
        providerPreset: 'deepseek',
        baseUrl: 'https://api.deepseek.com',
        model: 'deepseek-chat',
        input: '把高数错题整理改名为高数错题整理（终极版），并往 math-plan.md 追加第二阶段真题安排',
      });
      expect(paused.status).toBe('awaiting_approval');
      expect(paused.pendingActions).toHaveLength(2);

      // 模拟用户在确认前同时手改了任务和笔记文件，制造双域 OCC 冲突
      await mutateDB((draft) => {
        const task = draft.tasks.find((t) => t.id === 'task-1')!;
        task.description = '用户手动补充了备注';
        task.updatedAt = '2026-12-11T18:02:00.000Z';
        return { changedKeys: ['tasks'], result: null };
      });
      writeFileSync(
        path.join(notesRoot, 'study', 'math-plan.md'),
        '# 高数复习计划\n\n## 第一阶段\n完成不定积分与级数专题（用户刚手改过）。\n',
        'utf-8',
      );

      // 1. 首次确认因 OCC 冲突失败，但 pending run 保持 awaiting_approval 绝不蒸发
      const conflictRes = await handlers.get(AI_AGENT_IPC_CHANNELS.resume)!({}, {
        runId: 'run-ipc-occ-refresh',
        providerPreset: 'deepseek',
        baseUrl: 'https://api.deepseek.com',
        model: 'deepseek-chat',
        nowIso: '2026-12-11T18:03:00.000Z',
      });
      expect(conflictRes.ok).toBe(false);
      expect(conflictRes.error?.code).toBe('version_conflict');

      const pendingAfterConflict = await handlers.get(AI_AGENT_IPC_CHANNELS.listPending)!({}, 'session-ipc-occ-refresh');
      expect(pendingAfterConflict).toHaveLength(1);
      expect(pendingAfterConflict[0]?.status).toBe('awaiting_approval');

      // 2. 通过 ai:agent-refresh-pending 重新采集最新 DB 与笔记版本指纹
      const refreshed = await handlers.get(AI_AGENT_IPC_CHANNELS.refreshPending)!({}, {
        runId: 'run-ipc-occ-refresh',
        nowIso: '2026-12-11T18:04:00.000Z',
      });
      expect(refreshed.ok).toBe(true);
      expect(refreshed.status).toBe('refreshed');
      expect(refreshed.pendingRun?.status).toBe('awaiting_approval');
      const taskDraft = refreshed.pendingRun?.pendingActions.find(
        (d: { toolName: string }) => d.toolName === 'task.updateFields',
      );
      expect(taskDraft?.expectedVersions[0]?.expectedUpdatedAt).toBe('2026-12-11T18:02:00.000Z');

      // 3. 刷新后再次确认：原子执行成功，任务与笔记均生效且保留用户之前的手改
      const resumed = await handlers.get(AI_AGENT_IPC_CHANNELS.resume)!({}, {
        runId: 'run-ipc-occ-refresh',
        providerPreset: 'deepseek',
        baseUrl: 'https://api.deepseek.com',
        model: 'deepseek-chat',
        nowIso: '2026-12-11T18:05:00.000Z',
      });
      expect(resumed.ok).toBe(true);
      expect(resumed.status).toBe('completed');
      expect(store.data.tasks.find((t) => t.id === 'task-1')?.title).toBe('高数错题整理（终极版）');
      expect(store.data.tasks.find((t) => t.id === 'task-1')?.description).toBe('用户手动补充了备注');
      const updatedNote = readFileSync(path.join(notesRoot, 'study', 'math-plan.md'), 'utf-8');
      expect(updatedNote).toContain('用户刚手改过');
      expect(updatedNote).toContain('刷近十年真题');
    } finally {
      store.close();
    }
  });

  it('persists committed Tier B idempotency keys in SQLite across service restarts and rejects replay', async () => {
    const { store, notesRoot, mutateDB } = await setupRealEnvironment();
    try {
      const { registry } = createStubRegistry([
        () => ({
          surface: 'chat-completions',
          message: 'pause-idempotent',
          text: '',
          toolCalls: [
            {
              id: 'call-idem-persist',
              name: 'task.updateFields',
              argumentsRaw: JSON.stringify({
                taskId: 'task-1',
                changes: { title: '幂等持久化验证标题' },
              }),
              argumentsParsed: {
                taskId: 'task-1',
                changes: { title: '幂等持久化验证标题' },
              },
            },
          ],
          finishReason: 'tool_calls',
        }),
        () => ({
          surface: 'chat-completions',
          message: 'resumed-idempotent',
          text: '已更新标题。',
          toolCalls: [],
          finishReason: 'stop',
        }),
      ]);

      const serviceA = createAIAgentService({
        getSnapshot: () => store.data,
        mutateDB,
        getSqliteDatabase: () => store.getDatabase(),
        getNotesRoot: () => notesRoot,
        getApiKey: () => 'sk-test-key',
        registry,
        now: () => '2026-12-11T19:00:00.000Z',
      });

      const paused = await serviceA.run({
        runId: 'run-idem-sqlite-1',
        sessionId: 'sess-idem-sqlite',
        assistantMessageId: 'msg-idem-sqlite',
        providerPreset: 'deepseek',
        baseUrl: 'https://api.deepseek.com',
        model: 'deepseek-chat',
        input: '把 task-1 改名为幂等持久化验证标题',
      });
      expect(paused.status).toBe('awaiting_approval');
      const committedKey = paused.pendingActions?.[0]?.idempotencyKey;
      expect(committedKey).toBeTruthy();

      const resumed = await serviceA.resume({
        runId: 'run-idem-sqlite-1',
        providerPreset: 'deepseek',
        baseUrl: 'https://api.deepseek.com',
        model: 'deepseek-chat',
        nowIso: '2026-12-11T19:01:00.000Z',
      });
      expect(resumed.ok).toBe(true);

      // 模拟应用重启：在同一 SQLite 库上重新创建全新的 serviceB，表内幂等键仍持久保留并阻断重放
      const rows = store
        .getDatabase()
        .prepare('SELECT idempotency_key FROM agent_committed_idempotency WHERE idempotency_key = ?')
        .all(committedKey) as Array<{ idempotency_key: string }>;
      expect(rows).toHaveLength(1);

      const serviceB = createAIAgentService({
        getSnapshot: () => store.data,
        mutateDB,
        getSqliteDatabase: () => store.getDatabase(),
        getNotesRoot: () => notesRoot,
        getApiKey: () => 'sk-test-key',
        registry: createStubRegistry([]).registry,
        now: () => '2026-12-11T19:02:00.000Z',
      });
      const replayTool = serviceB.getToolBus().getTool('task.updateFields');
      expect(replayTool).toBeDefined();
      const replayOutcome = await replayTool!.execute(
        { taskId: 'task-1', changes: { title: '不应再次生效的重放标题' } },
        {
          runId: 'run-idem-replay',
          sessionId: 'sess-idem-sqlite',
          nowIso: '2026-12-11T19:02:00.000Z',
          currentToolCallId: 'call-idem-replay',
          approvedToolCallIds: new Set(['call-idem-replay']),
          approvedIdempotencyKeys: new Set([committedKey!]),
          idempotencyKey: committedKey!,
        },
      );
      expect(replayOutcome.kind).toBe('blocked');
      if (replayOutcome.kind === 'blocked') {
        expect(replayOutcome.code).toBe('duplicate_idempotency');
      }
      expect(store.data.tasks.find((t) => t.id === 'task-1')?.title).toBe('幂等持久化验证标题');
    } finally {
      store.close();
    }
  });

  it('rejects unauthorized/auxiliary senders and malformed payloads across all agent IPC channels (AI-003 / AI-146)', async () => {
    resetIpcSenderRegistryForTests();
    const { store, notesRoot, mutateDB } = await setupRealEnvironment();
    try {
      setupAIAgent({
        getSnapshot: () => store.data,
        mutateDB,
        getSqliteDatabase: () => store.getDatabase(),
        getNotesRoot: () => notesRoot,
        getApiKey: () => 'sk-test-key',
        registry: createStubRegistry([]).registry,
        now: () => '2026-12-11T20:00:00.000Z',
      });

      const auxSender = { getURL: () => 'file:///app/index.html?notes-export=1', isDestroyed: () => false };
      registerAuxiliaryWindowSender(auxSender, 'notes-export');
      for (const channel of Object.values(AI_AGENT_IPC_CHANNELS)) {
        expect(() => handlers.get(channel)!({ sender: auxSender, senderFrame: { parent: null } }, {})).toThrow(/未授权/);
      }

      setIpcSenderGuardBypassForTests(true);
      expect(await handlers.get(AI_AGENT_IPC_CHANNELS.run)!({}, null)).toMatchObject({
        ok: false,
        error: { code: 'invalid_input' },
      });
      expect(await handlers.get(AI_AGENT_IPC_CHANNELS.resume)!({}, 'bad')).toMatchObject({
        ok: false,
        error: { code: 'invalid_input' },
      });
      expect(await handlers.get(AI_AGENT_IPC_CHANNELS.reject)!({}, { runId: 123 })).toMatchObject({
        ok: false,
        status: 'not_found',
      });
      expect(await handlers.get(AI_AGENT_IPC_CHANNELS.refreshPending)!({}, null)).toMatchObject({
        ok: false,
        status: 'error',
      });
      expect(await handlers.get(AI_AGENT_IPC_CHANNELS.undo)!({}, {})).toMatchObject({
        ok: false,
      });
      expect(handlers.get(AI_AGENT_IPC_CHANNELS.listPending)!({}, 'sess', { incognito: 'yes' })).toEqual([]);
      expect(handlers.get(AI_AGENT_IPC_CHANNELS.listPending)!({}, 'incognito:s1', { incognito: true })).toEqual([]);
    } finally {
      resetIpcSenderRegistryForTests();
      store.close();
    }
  });

  it('auto-detects incognito:* prefix, isolates incognito idempotency keys, records key-only approvals, and rejects duplicate runId (AI-004 / AI-050 / AI-051 / AI-116)', async () => {
    const { store, notesRoot, mutateDB } = await setupRealEnvironment();
    try {
      let releaseFirst!: () => void;
      const firstStarted = new Promise<void>((resolve) => {
        setTimeout(resolve, 0);
      });
      let firstCall = true;
      const registry: AIProviderRegistry = {
        get: () => ({
          kind: 'openai-compatible',
          validateConnection: async () => { throw new Error('unused'); },
          listModels: async () => { throw new Error('unused'); },
          parseInput: async () => { throw new Error('unused'); },
          runAgentStep: async (req) => {
            if (req.messages.some((m) => m.role === 'tool')) {
              return { surface: 'chat-completions', message: 'done', text: '已完成操作。', toolCalls: [], finishReason: 'stop' };
            }
            if (firstCall && req.systemPrompt) {
              firstCall = false;
              return {
                surface: 'chat-completions',
                message: 'pause-meta',
                text: '',
                toolCalls: [{ id: 'tc-del', name: 'task.softDelete', argumentsRaw: '{"taskId":"task-1"}' }],
                finishReason: 'tool_calls',
              };
            }
            await new Promise<void>((resolve) => { releaseFirst = resolve; });
            return { surface: 'chat-completions', message: 'ok', text: '你好', toolCalls: [], finishReason: 'stop' };
          },
        }),
      };

      const service = createAIAgentService({
        getSnapshot: () => store.data,
        mutateDB,
        getSqliteDatabase: () => store.getDatabase(),
        getNotesRoot: () => notesRoot,
        getApiKey: () => 'sk-test-key',
        registry,
        now: () => '2026-12-27T10:00:00.000Z',
      });

      // AI-050: incognito:* prefix without explicit incognito: true flag must stay ephemeral
      const paused = await service.run({
        runId: 'run-incog-prefix',
        sessionId: 'incognito:prefix-test',
        assistantMessageId: 'msg-incog-prefix',
        providerPreset: 'deepseek',
        baseUrl: 'https://api.deepseek.com',
        model: 'deepseek-chat',
        input: '删除 task-1',
      });
      expect(paused.status).toBe('awaiting_approval');
      expect(paused.pendingExpiresAt).toBe('2026-12-28T10:00:00.000Z');
      expect(paused.toolTrace[0]?.startedAt).toBeTruthy();
      expect(paused.toolTrace[0]?.finishedAt).toBeTruthy();
      expect(service.listPending('incognito:prefix-test').map((r) => r.runId)).toContain('run-incog-prefix');
      expect(service.listPending().map((r) => r.runId)).not.toContain('run-incog-prefix');

      // AI-051: approved incognito write must NOT persist row in SQLite agent_committed_idempotency
      const resumed = await service.resume({
        runId: 'run-incog-prefix',
        approvedToolCallIds: ['tc-del'],
        providerPreset: 'deepseek',
        baseUrl: 'https://api.deepseek.com',
        model: 'deepseek-chat',
      });
      expect(resumed.ok).toBe(true);
      const leakedRows = store
        .getDatabase()
        .prepare('SELECT idempotency_key FROM agent_committed_idempotency WHERE run_id = ?')
        .all('run-incog-prefix');
      expect(leakedRows).toHaveLength(0);

      // AI-051: approvedIdempotencyKeys-only execution records idempotency key for non-incognito run
      const keyOnly = 'idem-key-only-ai051';
      const updateTool = service.getToolBus().getTool('task.updateFields')!;
      const okKeyOnly = await updateTool.execute(
        { taskId: 'task-2', changes: { title: '仅幂等键批准标题' } },
        {
          runId: 'run-key-only',
          sessionId: 'sess-normal',
          nowIso: '2026-12-27T10:05:00.000Z',
          currentToolCallId: 'call-key-only',
          approvedIdempotencyKeys: new Set([keyOnly]),
          idempotencyKey: keyOnly,
        },
      );
      expect(okKeyOnly.kind).toBe('ok');
      const keyOnlyRows = store
        .getDatabase()
        .prepare('SELECT idempotency_key FROM agent_committed_idempotency WHERE idempotency_key = ?')
        .all(keyOnly);
      expect(keyOnlyRows).toHaveLength(1);

      // AI-004: duplicate runId while active must be rejected with SESSION_BUSY
      const slowPromise = service.run({
        runId: 'run-dup-id',
        sessionId: 'sess-a',
        assistantMessageId: 'm-a',
        providerPreset: 'deepseek',
        baseUrl: 'https://api.deepseek.com',
        model: 'deepseek-chat',
        input: '你好',
      });
      await firstStarted;
      const dupRes = await service.run({
        runId: 'run-dup-id',
        sessionId: 'sess-b',
        assistantMessageId: 'm-b',
        providerPreset: 'deepseek',
        baseUrl: 'https://api.deepseek.com',
        model: 'deepseek-chat',
        input: '你好',
      });
      expect(dupRes.ok).toBe(false);
      expect(dupRes.error?.code).toBe('SESSION_BUSY');
      releaseFirst?.();
      await slowPromise;
    } finally {
      store.close();
    }
  });

  it('LM-103: rejects oversized input and malformed maxSteps/nowIso/activeViewContext via IPC validation', async () => {
    resetIpcSenderRegistryForTests();
    setIpcSenderGuardBypassForTests(true);
    const { store } = await setupRealEnvironment();
    try {
      setupAIAgent();
      const runHandler = handlers.get(AI_AGENT_IPC_CHANNELS.run);
      expect(runHandler).toBeDefined();

      const base = {
        sessionId: 's-1',
        assistantMessageId: 'm-1',
        providerPreset: 'openai',
        input: '你好',
      };
      const tooLong = await runHandler!({}, { ...base, input: 'a'.repeat(100_001) }) as { ok: boolean; error?: { code?: string } };
      expect(tooLong.ok).toBe(false);
      expect(tooLong.error?.code).toBe('invalid_input');

      const badSteps = await runHandler!({}, { ...base, maxSteps: Number.POSITIVE_INFINITY }) as { ok: boolean; error?: { code?: string } };
      expect(badSteps.ok).toBe(false);

      const badNow = await runHandler!({}, { ...base, nowIso: 'invalid-date' }) as { ok: boolean; error?: { code?: string } };
      expect(badNow.ok).toBe(false);

      const badView = await runHandler!({}, { ...base, activeViewContext: { route: 123 } }) as { ok: boolean; error?: { code?: string } };
      expect(badView.ok).toBe(false);
    } finally {
      resetIpcSenderRegistryForTests();
      store.close();
    }
  });

  it('A-SV-01/02/04/14/16 & A-LP-07/12: guards empty runId lock leak, backup lock, corrupt FTS isolation, idempotency write errors, unexpected exceptions, and IPC bounds', async () => {
    const { setBackupOperationInFlight } = await import('../db');
    resetIpcSenderRegistryForTests();
    setIpcSenderGuardBypassForTests(true);
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { store, notesRoot, mutateDB } = await setupRealEnvironment();

    try {
      const service = setupAIAgent({
        getSnapshot: () => store.data,
        mutateDB,
        getSqliteDatabase: () => store.getDatabase(),
        getNotesRoot: () => notesRoot,
        getApiKey: () => 'sk-test-key',
        registry: createStubRegistry([
          () => ({
            surface: 'chat-completions',
            message: 'ok',
            text: '回复成功',
            toolCalls: [],
            finishReason: 'stop',
          }),
        ]).registry,
        now: () => '2026-12-27T10:00:00.000Z',
      });

      // A-SV-01: blank/empty runId in resume must be rejected without leaking __empty_session__ lock
      const emptyResume = await service.resume({
        runId: '   ',
        providerPreset: 'deepseek',
      });
      expect(emptyResume.ok).toBe(false);
      expect(emptyResume.error?.code).toBe('invalid_input');
      expect(service.hasActiveRun()).toBe(false);
      const missingResume = await service.resume({
        runId: 'run-does-not-exist',
        providerPreset: 'deepseek',
      });
      expect(missingResume.ok).toBe(false);
      expect(service.hasActiveRun()).toBe(false);

      // A-SV-02: all 5 mutating/run IPC channels throw during backup while listPending stays open
      setBackupOperationInFlight(true);
      try {
        expect(() => handlers.get(AI_AGENT_IPC_CHANNELS.listPending)!({}, 'sess-1')).not.toThrow();
        for (const ch of [
          AI_AGENT_IPC_CHANNELS.run,
          AI_AGENT_IPC_CHANNELS.resume,
          AI_AGENT_IPC_CHANNELS.reject,
          AI_AGENT_IPC_CHANNELS.refreshPending,
          AI_AGENT_IPC_CHANNELS.undo,
        ]) {
          expect(() => handlers.get(ch)!({}, {})).toThrow(/备份或恢复/);
        }
      } finally {
        setBackupOperationInFlight(false);
      }

      // A-SV-16 & A-LP-12 IPC side: reject blank IDs, out-of-range maxSteps/dayStartHour, malformed attachedRefs/history, and cyclic/BigInt modifiedArgs
      const validBase = {
        sessionId: 's-1',
        assistantMessageId: 'm-1',
        providerPreset: 'deepseek',
        input: '你好',
      };
      expect((await handlers.get(AI_AGENT_IPC_CHANNELS.run)!({}, { ...validBase, sessionId: '  ' })).error?.code).toBe('invalid_input');
      expect((await handlers.get(AI_AGENT_IPC_CHANNELS.run)!({}, { ...validBase, assistantMessageId: '' })).error?.code).toBe('invalid_input');
      expect((await handlers.get(AI_AGENT_IPC_CHANNELS.run)!({}, { ...validBase, maxSteps: 0 })).error?.code).toBe('invalid_input');
      expect((await handlers.get(AI_AGENT_IPC_CHANNELS.run)!({}, { ...validBase, maxSteps: 31 })).error?.code).toBe('invalid_input');
      expect((await handlers.get(AI_AGENT_IPC_CHANNELS.run)!({}, { ...validBase, dayStartHour: 24 })).error?.code).toBe('invalid_input');
      expect((await handlers.get(AI_AGENT_IPC_CHANNELS.run)!({}, { ...validBase, dayStartHour: 13 })).error?.code).toBe('invalid_input');
      expect((await handlers.get(AI_AGENT_IPC_CHANNELS.run)!({}, { ...validBase, attachedRefs: [{ bad: true }] })).error?.code).toBe('invalid_input');
      expect((await handlers.get(AI_AGENT_IPC_CHANNELS.run)!({}, { ...validBase, history: [{ role: 'system', content: 'x' }] })).error?.code).toBe('invalid_input');
      expect((await handlers.get(AI_AGENT_IPC_CHANNELS.reject)!({}, { runId: '   ' })).ok).toBe(false);
      expect((await handlers.get(AI_AGENT_IPC_CHANNELS.refreshPending)!({}, { runId: '' })).status).toBe('error');
      expect((await handlers.get(AI_AGENT_IPC_CHANNELS.undo)!({}, { undoToken: '  ' })).ok).toBe(false);

      const cyclicArgs: Record<string, unknown> = {};
      cyclicArgs.self = cyclicArgs;
      expect(
        (await handlers.get(AI_AGENT_IPC_CHANNELS.resume)!({}, {
          runId: 'run-x',
          providerPreset: 'deepseek',
          modifiedArgsByToolCallId: { tc1: cyclicArgs },
        })).error?.code,
      ).toBe('invalid_input');
      expect(
        (await handlers.get(AI_AGENT_IPC_CHANNELS.resume)!({}, {
          runId: 'run-x',
          providerPreset: 'deepseek',
          modifiedArgsByToolCallId: { tc1: { amount: BigInt(10) } },
        })).error?.code,
      ).toBe('invalid_input');

      // A-LP-07 / A-SV-03: recordKey throwing SQLITE_BUSY after committed write must NOT drop undoToken or flip ok->blocked
      const db = store.getDatabase();
      const origPrepare = db.prepare.bind(db);
      const idemFailSpy = vi.spyOn(db, 'prepare').mockImplementation((sql: string) => {
        if (sql.includes('agent_committed_idempotency') && /^\s*INSERT/i.test(sql)) {
          throw new Error('SQLITE_BUSY: database is locked');
        }
        return origPrepare(sql);
      });
      try {
        const updateTool = service.getToolBus().getTool('task.updateFields')!;
        const outcome = await updateTool.execute(
          { taskId: 'task-1', changes: { title: '幂等失败不丢撤销令牌' } },
          {
            runId: 'run-idem-fail',
            sessionId: 'sess-idem-fail',
            nowIso: '2026-12-27T10:05:00.000Z',
            currentToolCallId: 'call-idem-fail',
            approvedIdempotencyKeys: new Set(['idem-busy-1']),
            idempotencyKey: 'idem-busy-1',
          },
        );
        expect(outcome.kind).toBe('ok');
        if (outcome.kind === 'ok') {
          expect(outcome.undoToken).toBeTruthy();
        }
      } finally {
        idemFailSpy.mockRestore();
      }

      // A-SV-04: dropping fts tables must NOT break listPending/reject/run
      const bareStore = SqliteStore.open(':memory:');
      try {
        bareStore.getDatabase().exec('DROP TABLE IF EXISTS "fts_records"; DROP TABLE IF EXISTS "fts_notes";');
        const isolatedService = createAIAgentService({
          getSnapshot: () => store.data,
          mutateDB,
          getSqliteDatabase: () => bareStore.getDatabase(),
          getNotesRoot: () => notesRoot,
          getApiKey: () => 'sk-test-key',
          registry: createStubRegistry([
            () => ({
              surface: 'chat-completions',
              message: 'ok',
              text: '无索引也能对话',
              toolCalls: [],
              finishReason: 'stop',
            }),
          ]).registry,
          now: () => '2026-12-27T10:10:00.000Z',
        });
        expect(isolatedService.listPending()).toEqual([]);
        const noFtsRun = await isolatedService.run({
          runId: 'run-no-fts',
          sessionId: 'sess-no-fts',
          assistantMessageId: 'msg-no-fts',
          providerPreset: 'deepseek',
          baseUrl: 'https://api.deepseek.com',
          model: 'deepseek-chat',
          input: '你好',
        });
        expect(noFtsRun.ok).toBe(true);
      } finally {
        bareStore.close();
      }

      // A-SV-14: unexpected exception inside getApiKey returns sanitized AgentRunResult instead of rejecting IPC
      setupAIAgent({
        getSnapshot: () => store.data,
        mutateDB,
        getSqliteDatabase: () => store.getDatabase(),
        getNotesRoot: () => notesRoot,
        getApiKey: () => {
          throw new Error('SQLITE_CORRUPT: C:\\secret\\db\\lifemanager.db');
        },
        registry: createStubRegistry([]).registry,
        now: () => '2026-12-27T10:15:00.000Z',
      });
      const caughtRun = await handlers.get(AI_AGENT_IPC_CHANNELS.run)!({}, {
        runId: 'run-caught-exc',
        sessionId: 'sess-caught-exc',
        assistantMessageId: 'msg-caught-exc',
        providerPreset: 'deepseek',
        input: '帮我规划今天',
      });
      expect(caughtRun.ok).toBe(false);
      expect(caughtRun.status).toBe('error');
      expect(caughtRun.error?.message).not.toContain('lifemanager.db');
      expect(caughtRun.error?.message).not.toContain('Error invoking remote method');
    } finally {
      errSpy.mockRestore();
      resetIpcSenderRegistryForTests();
      store.close();
    }
  });
});
