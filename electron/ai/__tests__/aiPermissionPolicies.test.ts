// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import type { DBData } from '../../../src/types';
import { mergeSettings } from '../../../src/shared/settings';
import { createAIAgentService, wrapToolWithPermissionPolicy } from '../agentRuntimeService';
import { LOCAL_RECORDS_READ_TOOLS } from '../tools/riskPolicy';
import {
  DEFAULT_AGENT_SYSTEM_PROMPT,
  formatAttachedLocalRefsTailContext,
  runAgentLoop,
} from '../agent/agentLoop';
import { createDbWriteToolFactory, createScopedWriteMiddleware } from '../tools/toolMiddleware';
import { classifyWriteRisk } from '../tools/riskPolicy';
import type { AgentRegisteredTool, AgentToolContext } from '../tools/toolContract';
import { createProviderRegistry } from '../providerRegistry';
import type { AgentToolBus } from '../tools/toolContract';

const makeBaseDB = (aiPatch: NonNullable<DBData['settings']>['ai'] extends infer T ? Partial<T> : never = {}): DBData => ({
  tasks: [],
  taskOccurrences: [],
  habits: [],
  habitRecords: [],
  focusLogs: [],
  progressRecords: [],
  countdowns: [],
  journals: {},
  dailyStats: [],
  courses: [],
  courseExceptions: [],
  semesters: [],
  weeklyReviews: [],
  sleepRecords: [],
  dietRecords: [],
  dietFavorites: [],
  waterRecords: [],
  reflectionLetters: [],
  settings: mergeSettings({ ai: aiPatch }),
});

const makeCtx = (overrides: Partial<AgentToolContext> = {}): AgentToolContext => ({
  runId: 'run-perm-1',
  sessionId: 'sess-perm-1',
  nowIso: '2026-12-27T10:00:00.000Z',
  userInput: '测试',
  currentToolCallId: 'call-1',
  ...overrides,
});

const makeDummyTool = (name: string, readOnly: boolean, riskTier: AgentRegisteredTool['riskTier']): AgentRegisteredTool => ({
  definition: {
    name,
    description: name,
    parameters: { type: 'object', properties: { query: { type: 'string' } } },
  },
  readOnly,
  riskTier,
  execute: vi.fn(async () => ({
    kind: 'ok' as const,
    data: { executed: true },
    summary: `ok:${name}`,
  })),
});

describe('Wave 0 AI permission policies (A-18) and @ref tail context (A-19)', () => {
  it('keeps default settings backward compatible without changing existing tool behavior', async () => {
    const db = makeBaseDB();
    expect(db.settings?.ai.autoLowRiskWrites).toBe(true);
    expect(db.settings?.ai.allowLocalRecordsRead).toBe(true);
    expect(db.settings?.ai.notesReadOnly).toBe(false);
    expect(db.settings?.ai.outboundPolicy).toBe('query-only');
    expect(db.settings?.ai.enableWebSearch).toBeUndefined();

    const readTool = wrapToolWithPermissionPolicy(makeDummyTool('records.query', true, 'read'), () => db);
    const noteWrite = wrapToolWithPermissionPolicy(makeDummyTool('notes.update_note', false, 'tier_b'), () => db);
    const webTool = wrapToolWithPermissionPolicy(makeDummyTool('web.search', true, 'read'), () => db);

    expect(await readTool.execute({}, makeCtx())).toMatchObject({ kind: 'ok' });
    expect(await noteWrite.execute({}, makeCtx())).toMatchObject({ kind: 'ok' });
    expect(await webTool.execute({ query: '天气' }, makeCtx())).toMatchObject({ kind: 'ok' });
    expect(classifyWriteRisk({ toolName: 'task.create', autoLowRiskWrites: true })).toBe('tier_a');
  });

  it('blocks local DB read tools when allowLocalRecordsRead is false while keeping notes/settings usable', async () => {
    const db = makeBaseDB({ allowLocalRecordsRead: false });
    const recordsRead = wrapToolWithPermissionPolicy(makeDummyTool('records.query', true, 'read'), () => db);
    const journalRead = wrapToolWithPermissionPolicy(makeDummyTool('journal.read_range', true, 'read'), () => db);
    const settingsRead = wrapToolWithPermissionPolicy(makeDummyTool('settings.get_public', true, 'read'), () => db);

    expect(await recordsRead.execute({}, makeCtx())).toMatchObject({
      kind: 'blocked',
      code: 'permission_denied',
    });
    expect(await journalRead.execute({}, makeCtx())).toMatchObject({
      kind: 'blocked',
      code: 'permission_denied',
    });
    expect(await settingsRead.execute({}, makeCtx())).toMatchObject({ kind: 'ok' });
  });

  it('blocks every LOCAL_RECORDS_READ_TOOLS entry including signatureTools when allowLocalRecordsRead is false (AI-012)', async () => {
    const db = makeBaseDB({ allowLocalRecordsRead: false });
    const service = createAIAgentService({
      getSnapshot: () => db,
      mutateDB: async (mutator) => mutator(db).result,
      getSqliteDatabase: () => null,
      getNotesRoot: () => '.',
      getApiKey: () => 'sk-test-key',
    });
    const bus = service.getToolBus();
    const minimalArgsByTool: Record<string, Record<string, unknown>> = {
      'records.query': { collection: 'tasks' },
      'records.search_fulltext': { query: '高数' },
      'journal.read_range': { startDate: '2026-12-01', endDate: '2026-12-10' },
      'context.get_daily_snapshot': { date: '2026-12-27' },
      'reflectionLetters.list': {},
      'dietFavorites.list': {},
      'focus.get_live_snapshot': {},
      'taskOccurrences.list': { dateRange: { start: '2026-12-01', end: '2026-12-10' } },
      'chat.search_history': { query: '你好' },
      'patterns.correlate': { dimensions: ['sleep', 'mood'] },
      'planning.get_energy_budget': { startDate: '2026-12-27', endDate: '2026-12-27' },
      'notes.list_tree': {},
      'notes.search': { query: '高数' },
      'notes.read': { relativePath: 'study/math.md' },
      'notes.meta_get': { relativePath: 'study/math.md' },
      'summary.get_export_payload': { template: 'daily', date: '2026-12-25' },
      'summary.export_image': { template: 'daily', date: '2026-12-25' },
    };
    for (const toolName of LOCAL_RECORDS_READ_TOOLS) {
      const outcome = await bus.executeToolCall(
        { id: `call-${toolName}`, name: toolName, args: minimalArgsByTool[toolName] ?? {} },
        makeCtx({ currentToolCallId: `call-${toolName}` }),
      );
      expect(outcome, `expected ${toolName} to be blocked when allowLocalRecordsRead=false`).toMatchObject({
        kind: 'blocked',
        code: 'permission_denied',
      });
    }
  });

  it('blocks notes write tools when notesReadOnly is true while allowing notes read tools', async () => {
    const db = makeBaseDB({ notesReadOnly: true });
    const notesWrite = wrapToolWithPermissionPolicy(makeDummyTool('notes.create_note', false, 'tier_b'), () => db);
    const notesDelete = wrapToolWithPermissionPolicy(makeDummyTool('notes.soft_delete', false, 'tier_b'), () => db);
    const notesRead = wrapToolWithPermissionPolicy(makeDummyTool('notes.read', true, 'read'), () => db);

    expect(await notesWrite.execute({}, makeCtx())).toMatchObject({
      kind: 'blocked',
      code: 'permission_denied',
    });
    expect(await notesDelete.execute({}, makeCtx())).toMatchObject({
      kind: 'blocked',
      code: 'permission_denied',
    });
    expect(await notesRead.execute({}, makeCtx())).toMatchObject({ kind: 'ok' });
  });

  it('LM-028 (Q2=2): strips attachedRefs in agentRuntimeService when allowLocalRecordsRead=false or outboundPolicy=local-only', async () => {
    for (const aiPatch of [
      { allowLocalRecordsRead: false, outboundPolicy: 'query-only' as const },
      { allowLocalRecordsRead: true, outboundPolicy: 'local-only' as const },
    ]) {
      const db = makeBaseDB(aiPatch);
      const capturedUsers: string[] = [];
      const registry = createProviderRegistry();
      const adapter = registry.get('openai-compatible');
      vi.spyOn(adapter, 'runAgentStep').mockImplementation(async (params) => {
        const lastUser = [...params.messages].reverse().find((m) => m.role === 'user');
        capturedUsers.push(lastUser && 'content' in lastUser ? String(lastUser.content) : '');
        return {
          surface: 'chat-completions',
          message: 'ok',
          finishReason: 'stop',
          text: '收到。',
          toolCalls: [],
        };
      });

      const service = createAIAgentService({
        getSnapshot: () => db,
        mutateDB: async (mutator) => mutator(db).result,
        getSqliteDatabase: () => null,
        getNotesRoot: () => '.',
        getApiKey: () => 'sk-test-key-123456',
        registry,
      });

      await service.run({
        sessionId: 'sess-lm-028',
        assistantMessageId: 'asst-lm-028',
        providerPreset: 'openai',
        baseUrl: 'https://api.openai.com/v1',
        model: 'gpt-4o-mini',
        input: '帮我打个招呼',
        attachedRefs: [
          {
            id: 'note-secret-1',
            kind: 'note',
            title: '绝密日记摘录',
            date: '2026-12-27',
            excerpt: '这段本机敏感内容绝对不能发给外部模型',
          },
        ],
      });

      expect(capturedUsers.length).toBeGreaterThan(0);
      expect(capturedUsers.join('\n')).not.toContain('绝密日记摘录');
      expect(capturedUsers.join('\n')).not.toContain('这段本机敏感内容绝对不能发给外部模型');
      vi.restoreAllMocks();
    }
  });

  it('elevates Tier A write tools to Tier B approval when autoLowRiskWrites is false (both DB and scoped middleware)', async () => {
    expect(classifyWriteRisk({ toolName: 'task.create', autoLowRiskWrites: false })).toBe('tier_b');
    expect(classifyWriteRisk({ toolName: 'water.setAmount', autoLowRiskWrites: false })).toBe('tier_b');

    let db = makeBaseDB({ autoLowRiskWrites: false });
    const factory = createDbWriteToolFactory({
      getSnapshot: () => db,
      mutateDB: async (mutator) => {
        const draft = structuredClone(db);
        const res = mutator(draft);
        db = draft;
        return res.result;
      },
    });
    const rawTaskCreate = factory.buildWriteTool({
      name: 'task.create',
      description: 'create',
      label: '创建任务',
      defaultRiskTier: 'tier_a',
      parameters: { type: 'object', properties: { title: { type: 'string' } } },
      validateArgs: (args) => ({ ok: true, normalized: args }),
      prepare: (args) => ({
        ok: true,
        plan: {
          versionRefs: [],
          label: '创建任务',
          summary: String(args.title ?? ''),
          mutate: () => ({
            changedKeys: ['tasks'],
            data: { created: true },
            summary: 'ok',
            mutatedCollections: ['tasks'],
          }),
        },
      }),
    });
    const wrapped = wrapToolWithPermissionPolicy(rawTaskCreate, () => db);
    expect(await wrapped.execute({ title: '测试任务' }, makeCtx())).toMatchObject({
      kind: 'needs_approval',
      draft: { toolName: 'task.create', riskTier: 'tier_b' },
    });

    const scoped = createScopedWriteMiddleware();
    const scopedRes = await scoped.run({
      toolName: 'focus.start',
      defaultRiskTier: 'tier_a',
      rawArgs: {},
      normalizedArgs: {},
      ctx: makeCtx({ autoLowRiskWrites: false }),
      prepare: async () => ({
        ok: true,
        plan: {
          label: '开始专注',
          summary: '开始 25 分钟专注',
          draftArgs: {},
          expectedVersions: [],
          execute: async () => ({ kind: 'ok', data: {}, summary: 'started' }),
        },
      }),
    });
    expect(scopedRes).toMatchObject({
      kind: 'needs_approval',
      draft: { toolName: 'focus.start', riskTier: 'tier_b' },
    });
  });

  it('enforces outboundPolicy (local-only / confirm-local) and explicit enableWebSearch=false on web.search', async () => {
    const localOnlyDb = makeBaseDB({ outboundPolicy: 'local-only', enableWebSearch: true });
    const webLocal = wrapToolWithPermissionPolicy(makeDummyTool('web.search', true, 'read'), () => localOnlyDb);
    expect(await webLocal.execute({ query: '最新新闻' }, makeCtx())).toMatchObject({
      kind: 'blocked',
      code: 'permission_denied',
    });

    const disabledDb = makeBaseDB({ outboundPolicy: 'query-only', enableWebSearch: false });
    const webDisabled = wrapToolWithPermissionPolicy(makeDummyTool('web.search', true, 'read'), () => disabledDb);
    expect(await webDisabled.execute({ query: '最新新闻' }, makeCtx())).toMatchObject({
      kind: 'blocked',
      code: 'permission_denied',
    });

    const confirmDb = makeBaseDB({ outboundPolicy: 'confirm-local', enableWebSearch: true });
    const webConfirm = wrapToolWithPermissionPolicy(makeDummyTool('web.search', true, 'read'), () => confirmDb);
    const pending = await webConfirm.execute({ query: '天津天气' }, makeCtx({ currentToolCallId: 'web-call-1' }));
    expect(pending).toMatchObject({
      kind: 'needs_approval',
      draft: { toolName: 'web.search', riskTier: 'tier_b' },
    });
    const approved = await webConfirm.execute(
      { query: '天津天气' },
      makeCtx({ currentToolCallId: 'web-call-1', approvedToolCallIds: new Set(['web-call-1']) }),
    );
    expect(approved).toMatchObject({ kind: 'ok' });
  });

  it('injects @attachedRefs into dynamic user tail without modifying static systemPrompt prefix', async () => {
    expect(formatAttachedLocalRefsTailContext(undefined)).toBe('');
    expect(formatAttachedLocalRefsTailContext([])).toBe('');

    const captured: Array<{ systemPrompt: string; userMessage: string }> = [];
    const registry = createProviderRegistry();
    const adapter = registry.get('openai-compatible');
    vi.spyOn(adapter, 'runAgentStep').mockImplementation(async (params) => {
      const lastUser = [...params.messages].reverse().find((m) => m.role === 'user');
      captured.push({
        systemPrompt: params.systemPrompt,
        userMessage: lastUser && 'content' in lastUser ? String(lastUser.content) : '',
      });
      return {
        ok: true,
        surface: 'chat-completions',
        finishReason: 'stop',
        text: '已收到。',
        toolCalls: [],
        usage: { promptTokens: 10, completionTokens: 5, cachedInputTokens: 0 },
      };
    });

    const emptyBus: AgentToolBus = {
      listDefinitions: () => [],
      getTool: () => undefined,
      executeToolCall: async () => ({ kind: 'blocked', code: 'not_found', message: 'none' }),
    };

    await runAgentLoop(
      {
        sessionId: 's1',
        assistantMessageId: 'a1',
        providerPreset: 'openai',
        baseUrl: 'https://api.openai.com/v1',
        model: 'gpt-4o-mini',
        input: '帮我总结这份笔记',
        attachedRefs: [
          {
            id: 'note-1',
            kind: 'note',
            title: '高数期末复习',
            date: '2026-12-26',
            excerpt: '重点看多元微积分和级数收敛。',
          },
        ],
      },
      {
        apiKey: 'sk-test-key-123456',
        registry,
        toolBus: emptyBus,
      },
    );

    expect(captured).toHaveLength(1);
    expect(captured[0]!.systemPrompt).toBe(DEFAULT_AGENT_SYSTEM_PROMPT);
    expect(captured[0]!.userMessage).toContain('用户附带的本机参考资料');
    expect(captured[0]!.userMessage).toContain('高数期末复习');
    expect(captured[0]!.userMessage).toContain('多元微积分和级数收敛');
  });

  it('prefers stored pending expectedVersions over untrusted args.expectedVersions on Tier B resume', async () => {
    let db = makeBaseDB();
    db.tasks = [
      {
        id: 'task-occ-1',
        title: '原始标题',
        status: 'todo',
        scene: 'study',
        quadrant: 'q1',
        isDailyPlan: false,
        timeSpent: 0,
        dateMode: 'single',
        planDate: '2026-12-27',
        startDate: '2026-12-27',
        createdAt: '2026-12-27T08:00:00.000Z',
        updatedAt: '2026-12-27T08:00:00.000Z',
      },
    ];
    const factory = createDbWriteToolFactory({
      getSnapshot: () => db,
      mutateDB: async (mutator) => {
        const draft = structuredClone(db);
        const res = mutator(draft);
        db = draft;
        return res.result;
      },
    });
    const renameTool = factory.buildWriteTool({
      name: 'task.rename_test',
      description: 'rename task',
      label: '重命名任务',
      defaultRiskTier: 'tier_b',
      parameters: { type: 'object', properties: { taskId: { type: 'string' }, title: { type: 'string' } } },
      validateArgs: (args) => ({ ok: true, normalized: args }),
      prepare: (args, snapshot) => {
        const target = snapshot.tasks.find((t) => t.id === args.taskId);
        if (!target) {
          return { ok: false, code: 'not_found', message: 'not found' };
        }
        return {
          ok: true,
          plan: {
            versionRefs: [{ collection: 'tasks', entityId: target.id }],
            label: '重命名任务',
            summary: String(args.title ?? ''),
            mutate: (draft) => {
              const t = draft.tasks.find((x) => x.id === args.taskId);
              if (t) {
                t.title = String(args.title ?? t.title);
                t.updatedAt = '2026-12-27T11:00:00.000Z';
              }
              return { changedKeys: ['tasks'], data: { ok: true }, summary: 'ok', mutatedCollections: ['tasks'] };
            },
          },
        };
      },
    });

    const pending = await renameTool.execute(
      { taskId: 'task-occ-1', title: '新标题' },
      makeCtx({ currentToolCallId: 'call-occ-1' }),
    );
    expect(pending.kind).toBe('needs_approval');

    // Simulate concurrent user edit after pause
    db = {
      ...db,
      tasks: db.tasks.map((t) => (t.id === 'task-occ-1' ? { ...t, updatedAt: '2026-12-27T09:30:00.000Z' } : t)),
    };

    // Even if spoofed args.expectedVersions matches the NEW updatedAt, stored pending expectedVersions MUST win and block with version_conflict
    const resumed = await renameTool.execute(
      {
        taskId: 'task-occ-1',
        title: '新标题',
        expectedVersions: [{ collection: 'tasks', entityId: 'task-occ-1', expectedUpdatedAt: '2026-12-27T09:30:00.000Z' }],
      },
      makeCtx({
        currentToolCallId: 'call-occ-1',
        approvedToolCallIds: new Set(['call-occ-1']),
      }),
    );
    expect(resumed).toMatchObject({ kind: 'blocked', code: 'version_conflict' });
  });

  it('suppresses soft-commitment DB journal/weeklyReview scanning when allowLocalRecordsRead=false or outboundPolicy=local-only', async () => {
    for (const aiPatch of [
      { allowLocalRecordsRead: false, outboundPolicy: 'query-only' as const },
      { allowLocalRecordsRead: true, outboundPolicy: 'local-only' as const },
    ]) {
      const db = makeBaseDB(aiPatch);
      db.journals = {
        '2026-12-26': {
          date: '2026-12-26',
          lifeLog: '这周尝试每天晚上十点半关掉手机，绝密个人日志文本',
          updatedAt: '2026-12-26T22:00:00.000Z',
        },
      };
      db.weeklyReviews = [
        {
          id: 'wr-priv-1',
          startDate: '2026-12-21',
          endDate: '2026-12-27',
          content: '下周准备早睡早起，绝密周总结内容',
          createdAt: '2026-12-27T08:00:00.000Z',
          updatedAt: '2026-12-27T08:00:00.000Z',
          deletedAt: null,
        },
      ];

      const capturedUsers: string[] = [];
      const registry = createProviderRegistry();
      const adapter = registry.get('openai-compatible');
      vi.spyOn(adapter, 'runAgentStep').mockImplementation(async (params) => {
        const lastUser = [...params.messages].reverse().find((m) => m.role === 'user');
        capturedUsers.push(lastUser && 'content' in lastUser ? String(lastUser.content) : '');
        return {
          surface: 'chat-completions',
          message: 'ok',
          finishReason: 'stop',
          text: '收到。',
          toolCalls: [],
        };
      });

      const service = createAIAgentService({
        getSnapshot: () => db,
        mutateDB: async (mutator) => mutator(db).result,
        getSqliteDatabase: () => null,
        getNotesRoot: () => '.',
        getApiKey: () => 'sk-test-key-123456',
        registry,
      });

      await service.run({
        sessionId: 'sess-soft-priv',
        assistantMessageId: 'asst-soft-priv',
        providerPreset: 'openai',
        baseUrl: 'https://api.openai.com/v1',
        model: 'gpt-4o-mini',
        input: '帮我打个招呼',
      });

      expect(capturedUsers.join('\n')).not.toContain('绝密个人日志文本');
      expect(capturedUsers.join('\n')).not.toContain('绝密周总结内容');
      vi.restoreAllMocks();
    }
  });
});
