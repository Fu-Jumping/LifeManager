// @vitest-environment node
import Database from 'better-sqlite3';
import { describe, expect, it, vi } from 'vitest';
import type { DBData } from '../../../src/types';
import { createAgentMemoryRepository } from '../../storage/agentMemoryRepository';
import { createFtsIndexRepository } from '../../storage/ftsIndexRepository';
import { ensureSchema } from '../../storage/schema';
import type { AIWebSearchService } from '../webSearch';
import type { AgentToolContext } from './toolContract';
import { createAgentToolRegistry } from './toolRegistry';
import { createReadTools, projectPublicSettings } from './readTools';

const ISO = '2026-10-18T08:00:00.000Z';

const makeContext = (overrides: Partial<AgentToolContext> = {}): AgentToolContext => ({
  runId: 'run-read-1',
  sessionId: 'session-read-1',
  nowIso: '2026-10-18T10:00:00.000Z',
  userInput: '帮我查一下最近的记录',
  ...overrides,
});

const buildSampleSnapshot = (): DBData => ({
  tasks: [
    {
      id: 't1',
      title: '完成高数作业',
      description: '第三章积分练习',
      status: 'todo',
      planDate: '2026-10-18',
      dateMode: 'single',
      isDailyPlan: true,
      estimatedTime: 60,
      timeSpent: 20,
      createdAt: ISO,
      updatedAt: ISO,
    },
    {
      id: 't2',
      title: '逾期任务：整理简历',
      status: 'todo',
      planDate: '2026-10-15',
      dateMode: 'single',
      isDailyPlan: true,
      estimatedTime: 45,
      timeSpent: 0,
      createdAt: ISO,
      updatedAt: ISO,
    },
    {
      id: 't3',
      title: '已完成任务：晨跑打卡',
      status: 'completed',
      planDate: '2026-10-18',
      dateMode: 'single',
      isDailyPlan: true,
      timeSpent: 30,
      createdAt: ISO,
      updatedAt: ISO,
    },
    {
      id: 't-range',
      title: '跨天项目：AI Agent 开发',
      status: 'in_review',
      startDate: '2026-10-16',
      endDate: '2026-10-20',
      dateMode: 'range',
      isDailyPlan: false,
      timeSpent: 120,
      progressConfig: {
        type: 'count',
        total: 10,
        unit: '步',
        currentCount: 4,
        logs: [{ date: '2026-10-16', value: 1, absoluteValue: 1, timestamp: 1 }],
      },
      createdAt: ISO,
      updatedAt: ISO,
    },
    {
      id: 't-deleted',
      title: '已删除高数草稿',
      status: 'todo',
      planDate: '2026-10-18',
      dateMode: 'single',
      isDailyPlan: true,
      timeSpent: 0,
      createdAt: ISO,
      updatedAt: ISO,
      deletedAt: ISO,
    },
  ],
  habits: [
    {
      id: 'h1',
      title: '早睡早起',
      type: 'boolean',
      goal: 1,
      unit: '次',
      frequency: { type: 'daily' },
      archived: false,
      createdAt: ISO,
    },
    {
      id: 'h-deleted',
      title: '已删除习惯',
      type: 'boolean',
      goal: 1,
      unit: '次',
      frequency: { type: 'daily' },
      archived: false,
      createdAt: ISO,
      deletedAt: ISO,
    },
  ],
  habitRecords: [
    { id: 'hr1', habitId: 'h1', date: '2026-10-18', value: 1, completed: true },
    { id: 'hr-del', habitId: 'h1', date: '2026-10-18', value: 1, completed: true, deletedAt: ISO },
  ],
  focusLogs: [
    {
      id: 'f1',
      taskId: 't1',
      date: '2026-10-18',
      startTime: '09:00',
      endTime: '09:45',
      duration: 45,
      tag: '高数',
    },
    {
      id: 'f2',
      date: '2026-10-17',
      startTime: '14:00',
      endTime: '15:00',
      duration: 60,
      tag: '编程',
    },
    {
      id: 'f-del',
      date: '2026-10-18',
      startTime: '20:00',
      endTime: '21:00',
      duration: 60,
      tag: '高数',
      deletedAt: ISO,
    },
  ],
  sleepRecords: [
    {
      id: 's1',
      date: '2026-10-18',
      bedTime: '23:20',
      wakeTime: '07:20',
      duration: 480,
      quality: 4,
      tags: ['规律'],
      createdAt: ISO,
      updatedAt: ISO,
    },
    {
      id: 's2',
      date: '2026-10-17',
      bedTime: '00:30',
      wakeTime: '06:30',
      duration: 360,
      quality: 2,
      tags: ['熬夜'],
      createdAt: ISO,
      updatedAt: ISO,
    },
  ],
  dietRecords: [
    {
      id: 'd1',
      date: '2026-10-18',
      time: '08:15',
      type: 'breakfast',
      name: '牛奶燕麦鸡蛋',
      image: 'data:image/png;base64,HUGE_BASE64_DATA',
      tags: ['homemade', 'healthy'],
      feeling: 'perfect',
      cost: 12.5,
      healthScore: 5,
      createdAt: ISO,
      updatedAt: ISO,
    },
  ],
  waterRecords: [
    {
      id: 'w1',
      date: '2026-10-18',
      amount: 1800,
      goal: 2000,
      goalUpdatedAt: ISO,
      intakes: [
        { intakeId: 'i1', time: '09:00', amount: 500, createdAt: ISO, updatedAt: ISO },
        { intakeId: 'i-del', time: '10:00', amount: 300, createdAt: ISO, updatedAt: ISO, deletedAt: ISO },
      ],
      createdAt: ISO,
      updatedAt: ISO,
    },
  ],
  countdowns: [
    {
      id: 'cd1',
      title: '英语六级考试',
      targetDate: '2026-10-25',
      category: '考试',
      createdAt: ISO,
    },
    {
      id: 'cd-far',
      title: '寒假返乡',
      targetDate: '2026-12-25',
      category: '生活',
      createdAt: ISO,
    },
  ],
  journals: {
    '2026-10-10': {
      date: '2026-10-10',
      lifeLog: '上周去了图书馆自习。',
      mood: '平静',
      updatedAt: ISO,
    },
    '2026-10-18': {
      date: '2026-10-18',
      lifeLog: 'A'.repeat(420),
      mood: '充实',
      starred: true,
      updatedAt: ISO,
    },
  },
  courses: [],
  courseExceptions: [],
  semesters: [],
  weeklyReviews: [
    {
      id: 'wr1',
      startDate: '2026-10-12',
      endDate: '2026-10-18',
      content: '本周高数推进顺利，睡眠也改善了。',
      nextWeekPlan: '下周开始刷真题。',
      createdAt: ISO,
      updatedAt: ISO,
    },
  ],
  reflectionLetters: [
    {
      id: 'rl1',
      weekStart: '2026-10-05',
      weekEnd: '2026-10-11',
      generatedAt: ISO,
      observations: [
        {
          dimension: 'focus',
          text: '你在图书馆的专注时长明显更高。',
          dataStatus: 'sufficient',
          evidence: ['2026-10-10'],
        },
      ],
      suggestedAction: {
        title: '固定每周去图书馆两次',
        status: 'suggested',
      },
      encouragement: '继续保持。',
      privacyLevel: 'S1-local',
      derivedFrom: ['focus'],
      createdAt: ISO,
      updatedAt: ISO,
    },
  ],
  progressRecords: [
    {
      id: 'pr1',
      taskId: 't-range',
      date: '2026-10-18',
      unitType: 'minute',
      delta: 45,
      note: '推进工具层实现',
      createdAt: ISO,
    },
  ],
});

describe('readTools', () => {
  it('records.query filters soft-deleted records, matches collection dates, compacts payload, and computes aggregates', async () => {
    const bus = createAgentToolRegistry(
      createReadTools({ getSnapshot: buildSampleSnapshot }),
    );

    const taskQuery = await bus.executeToolCall(
      {
        id: 'q1',
        name: 'records.query',
        args: {
          collection: 'tasks',
          dateRange: { start: '2026-10-18', end: '2026-10-18' },
          aggregate: 'groupByStatus',
        },
      },
      makeContext(),
    );

    expect(taskQuery.kind).toBe('ok');
    if (taskQuery.kind === 'ok') {
      const data = taskQuery.data as {
        items: Array<Record<string, unknown>>;
        total: number;
        aggregateResult: Record<string, number>;
      };
      // 命中 t1, t3, 以及跨天任务 t-range（排除已删除 t-deleted 和不在今天的 t2）
      expect(data.total).toBe(3);
      expect(data.items.map((item) => item.id)).not.toContain('t-deleted');
      const rangeTask = data.items.find((item) => item.id === 't-range');
      expect(rangeTask?.progressConfig).toBeUndefined();
      expect(rangeTask?.progressSummary).toEqual({
        type: 'count',
        total: 10,
        unit: '步',
        currentCount: 4,
      });
      expect(data.aggregateResult).toEqual({
        todo: 1,
        completed: 1,
        in_review: 1,
      });
    }

    const focusQuery = await bus.executeToolCall(
      {
        id: 'q2',
        name: 'records.query',
        args: {
          collection: 'focusLogs',
          keyword: '高数',
          aggregate: 'sumDuration',
        },
      },
      makeContext(),
    );
    expect(focusQuery.kind).toBe('ok');
    if (focusQuery.kind === 'ok') {
      const data = focusQuery.data as {
        total: number;
        aggregateResult: { count: number; totalDurationMinutes: number };
      };
      expect(data.total).toBe(1);
      expect(data.aggregateResult).toEqual({ count: 1, totalDurationMinutes: 45 });
    }

    const sleepQuery = await bus.executeToolCall(
      {
        id: 'q3',
        name: 'records.query',
        args: { collection: 'sleepRecords', aggregate: 'avgQuality' },
      },
      makeContext(),
    );
    expect(sleepQuery.kind).toBe('ok');
    if (sleepQuery.kind === 'ok') {
      const data = sleepQuery.data as {
        aggregateResult: { count: number; avgQuality: number };
      };
      expect(data.aggregateResult).toEqual({ count: 2, avgQuality: 3 });
    }

    const dietQuery = await bus.executeToolCall(
      { id: 'q4', name: 'records.query', args: { collection: 'dietRecords' } },
      makeContext(),
    );
    expect(dietQuery.kind).toBe('ok');
    if (dietQuery.kind === 'ok') {
      const item = (dietQuery.data as { items: Array<Record<string, unknown>> }).items[0];
      expect(item?.image).toBeUndefined();
      expect(item?.hasImage).toBe(true);
    }

    const waterQuery = await bus.executeToolCall(
      { id: 'q-water', name: 'records.query', args: { collection: 'waterRecords' } },
      makeContext(),
    );
    expect(waterQuery.kind).toBe('ok');
    if (waterQuery.kind === 'ok') {
      const items = (waterQuery.data as { items: Array<Record<string, unknown>> }).items;
      expect(Array.isArray(items)).toBe(true);
      if (items.length > 0) {
        expect(Array.isArray(items[0]?.intakes)).toBe(true);
      }
    }

    const badRange = await bus.executeToolCall(
      {
        id: 'q5',
        name: 'records.query',
        args: {
          collection: 'tasks',
          dateRange: { start: '2026-10-20', end: '2026-10-10' },
        },
      },
      makeContext(),
    );
    expect(badRange).toMatchObject({ kind: 'blocked', code: 'invalid_args' });
  });

  it('records.search_fulltext uses ftsRepo when available and falls back safely when null', async () => {
    const db = new Database(':memory:');
    ensureSchema(db);
    const ftsRepo = createFtsIndexRepository(db);
    const snapshot = buildSampleSnapshot();
    ftsRepo.syncRecordsFromSnapshot(snapshot);

    const busWithFts = createAgentToolRegistry(
      createReadTools({ getSnapshot: () => snapshot, ftsRepo }),
    );
    const ftsOutcome = await busWithFts.executeToolCall(
      {
        id: 'fts-1',
        name: 'records.search_fulltext',
        args: { query: '图书馆', sourceTypes: ['journal', 'reflectionLetter'] },
      },
      makeContext(),
    );
    expect(ftsOutcome.kind).toBe('ok');
    if (ftsOutcome.kind === 'ok') {
      const data = ftsOutcome.data as {
        usedFts: boolean;
        results: Array<{ recordKey: string }>;
      };
      expect(data.usedFts).toBe(true);
      expect(data.results.map((r) => r.recordKey)).toEqual(
        expect.arrayContaining(['journal:2026-10-10', 'reflectionLetter:rl1']),
      );
    }
    db.close();

    const busFallback = createAgentToolRegistry(
      createReadTools({ getSnapshot: () => snapshot, ftsRepo: null }),
    );
    const fallbackOutcome = await busFallback.executeToolCall(
      {
        id: 'fts-2',
        name: 'records.search_fulltext',
        args: { query: '高数', startDate: '2026-10-12', endDate: '2026-10-18' },
      },
      makeContext(),
    );
    expect(fallbackOutcome.kind).toBe('ok');
    if (fallbackOutcome.kind === 'ok') {
      const data = fallbackOutcome.data as {
        usedFts: boolean;
        results: Array<{ recordKey: string }>;
      };
      expect(data.usedFts).toBe(false);
      expect(data.results.map((r) => r.recordKey)).toEqual(
        expect.arrayContaining(['task:t1', 'weeklyReview:wr1']),
      );
      expect(data.results.map((r) => r.recordKey)).not.toContain('task:t-deleted');
    }
  });

  it('journal.read_range truncates snippet in summary_list and preserves full lifeLog in full_entries', async () => {
    const bus = createAgentToolRegistry(
      createReadTools({ getSnapshot: buildSampleSnapshot }),
    );

    const summaryOutcome = await bus.executeToolCall(
      {
        id: 'j1',
        name: 'journal.read_range',
        args: { mode: 'summary_list' },
      },
      makeContext(),
    );
    expect(summaryOutcome.kind).toBe('ok');
    if (summaryOutcome.kind === 'ok') {
      const entries = (summaryOutcome.data as {
        entries: Array<{ date: string; snippet: string; length: number }>;
      }).entries;
      expect(entries.map((e) => e.date)).toEqual(['2026-10-18', '2026-10-10']);
      expect(entries[0]!.length).toBe(420);
      expect(entries[0]!.snippet.length).toBeLessThanOrEqual(160);
    }

    const fullOutcome = await bus.executeToolCall(
      {
        id: 'j2',
        name: 'journal.read_range',
        args: { mode: 'full_entries', startDate: '2026-10-18', endDate: '2026-10-18' },
      },
      makeContext(),
    );
    expect(fullOutcome.kind).toBe('ok');
    if (fullOutcome.kind === 'ok') {
      const entry = (fullOutcome.data as {
        entries: Array<{ lifeLog: string; mood: string; starred: boolean }>;
      }).entries[0]!;
      expect(entry.lifeLog).toBe('A'.repeat(420));
      expect(entry.mood).toBe('充实');
      expect(entry.starred).toBe(true);
    }
  });

  it('context.get_daily_snapshot aggregates unified daily summary and upcoming 14d countdowns', async () => {
    const bus = createAgentToolRegistry(
      createReadTools({
        getSnapshot: buildSampleSnapshot,
        now: () => '2026-10-18T12:00:00.000Z',
      }),
    );

    const outcome = await bus.executeToolCall(
      { id: 'snap-1', name: 'context.get_daily_snapshot', args: {} },
      makeContext(),
    );
    expect(outcome.kind).toBe('ok');
    if (outcome.kind === 'ok') {
      const data = outcome.data as {
        date: string;
        tasks: { plannedCount: number; completedCount: number; overdueCount: number };
        sleep: { totalDurationMinutes: number; averageQuality: number };
        diet: { count: number; totalCost: number };
        water: { amount: number; goal: number; intakeCount: number };
        habits: { totalActiveHabits: number; completedCount: number };
        focus: { totalMinutes: number; sessionCount: number };
        journal: { exists: boolean; mood: string };
        upcomingCountdowns: Array<{ id: string; daysRemaining: number }>;
      };
      expect(data.date).toBe('2026-10-18');
      expect(data.tasks).toMatchObject({ plannedCount: 3, completedCount: 1, overdueCount: 1 });
      expect(data.sleep).toMatchObject({ totalDurationMinutes: 480, averageQuality: 4 });
      expect(data.diet).toMatchObject({ count: 1, totalCost: 12.5 });
      expect(data.water).toMatchObject({ amount: 1800, goal: 2000, intakeCount: 1 });
      expect(data.habits).toMatchObject({ totalActiveHabits: 1, completedCount: 1 });
      expect(data.focus).toMatchObject({ totalMinutes: 45, sessionCount: 1 });
      expect(data.journal).toMatchObject({ exists: true, mood: '充实' });
      expect(data.upcomingCountdowns).toEqual([
        expect.objectContaining({ id: 'cd1', daysRemaining: 7 }),
      ]);
    }
  });

  it('memory.search and profile.get exclude excluded_from_ai and local_only items and degrade safely when memoryRepo is null', async () => {
    const db = new Database(':memory:');
    ensureSchema(db);
    const memoryRepo = createAgentMemoryRepository(db);

    memoryRepo.upsertProfileField({
      fieldKey: 'wake_target',
      category: 'wellness',
      label: '目标起床时间',
      valueText: '07:00',
      actor: 'user',
      privacyLevel: 'standard',
    });
    memoryRepo.upsertProfileField({
      fieldKey: 'coffee_local',
      category: 'diet',
      label: '喝咖啡偏好',
      valueText: '只喝热拿铁，绝对不加糖',
      actor: 'user',
      privacyLevel: 'local_only',
    });
    memoryRepo.upsertProfileField({
      fieldKey: 'private_secret',
      category: 'personal',
      label: '隐私标记',
      valueText: '绝不给AI',
      actor: 'user',
      privacyLevel: 'excluded_from_ai',
    });

    memoryRepo.addMemoryItem({
      memoryType: 'semantic',
      domain: 'study',
      title: '图书馆专注效果更好',
      content: '在图书馆学习时平均每次可专注 60 分钟。',
      privacyLevel: 'standard',
    });
    memoryRepo.addMemoryItem({
      memoryType: 'semantic',
      domain: 'study',
      title: '本地私密笔记',
      content: '在图书馆写下的仅本地备忘',
      privacyLevel: 'local_only',
    });
    memoryRepo.addMemoryItem({
      memoryType: 'episodic',
      domain: 'study',
      title: '隐私日记记忆',
      content: '在图书馆写下的私人情绪',
      privacyLevel: 'excluded_from_ai',
    });

    const bus = createAgentToolRegistry(
      createReadTools({ getSnapshot: buildSampleSnapshot, memoryRepo }),
    );

    const memRes = await bus.executeToolCall(
      { id: 'm1', name: 'memory.search', args: { query: '图书馆' } },
      makeContext(),
    );
    expect(memRes.kind).toBe('ok');
    if (memRes.kind === 'ok') {
      const items = (memRes.data as { items: Array<Record<string, unknown>> }).items;
      expect(items).toHaveLength(1);
      expect(items[0]?.title).toBe('图书馆专注效果更好');
      expect(items[0]?.segmentedText).toBeUndefined();
    }

    const profRes = await bus.executeToolCall(
      { id: 'p1', name: 'profile.get', args: {} },
      makeContext(),
    );
    expect(profRes.kind).toBe('ok');
    if (profRes.kind === 'ok') {
      const fields = (profRes.data as { fields: Array<{ fieldKey: string }> }).fields;
      expect(fields.map((f) => f.fieldKey)).toEqual(['wake_target']);
    }
    db.close();

    const busNoRepo = createAgentToolRegistry(
      createReadTools({ getSnapshot: buildSampleSnapshot, memoryRepo: null }),
    );
    const noRepoMem = await busNoRepo.executeToolCall(
      { id: 'm2', name: 'memory.search', args: { query: '图书馆' } },
      makeContext(),
    );
    expect(noRepoMem).toMatchObject({
      kind: 'ok',
      data: { available: false, items: [], total: 0 },
    });
    const noRepoProf = await busNoRepo.executeToolCall(
      { id: 'p2', name: 'profile.get', args: {} },
      makeContext(),
    );
    expect(noRepoProf).toMatchObject({
      kind: 'ok',
      data: { available: false, fields: [], total: 0 },
    });
  });

  it('web.search guards against private/internal queries and delegates public queries transparently', async () => {
    const runSearch = vi.fn(async (query: string) => ({
      ok: true,
      status: 'disabled' as const,
      message: `未开启：${query}`,
      answer: '',
      citations: [],
    }));
    const webSearch: AIWebSearchService = {
      readConfig: () => ({ enabled: false, provider: 'tavily' }),
      saveConfig: (cfg) => cfg,
      runSearch,
    };

    const bus = createAgentToolRegistry(
      createReadTools({ getSnapshot: buildSampleSnapshot, webSearch }),
    );

    const leakedPath = await bus.executeToolCall(
      { id: 'w1', name: 'web.search', args: { query: 'C:\\Users\\alice\\secret.md' } },
      makeContext(),
    );
    expect(leakedPath).toMatchObject({ kind: 'blocked', code: 'invalid_args' });

    const leakedKey = await bus.executeToolCall(
      { id: 'w2', name: 'web.search', args: { query: 'sk-1234567890abcdef' } },
      makeContext(),
    );
    expect(leakedKey).toMatchObject({ kind: 'blocked', code: 'invalid_args' });

    const tooLong = await bus.executeToolCall(
      { id: 'w3', name: 'web.search', args: { query: 'x'.repeat(301) } },
      makeContext(),
    );
    expect(tooLong).toMatchObject({ kind: 'blocked', code: 'invalid_args' });

    expect(runSearch).not.toHaveBeenCalled();

    const valid = await bus.executeToolCall(
      { id: 'w4', name: 'web.search', args: { query: '番茄工作法 休息时长建议' } },
      makeContext(),
    );
    expect(runSearch).toHaveBeenCalledWith('番茄工作法 休息时长建议', {
      runId: 'run-read-1',
      signal: undefined,
    });
    expect(valid).toMatchObject({
      kind: 'ok',
      data: { ok: true, status: 'disabled' },
    });

    // EXT-06: 公开 http/https 网址不得被本地盘符正则误杀，但本地路径与回环地址仍须拦截
    for (const urlQuery of [
      'https://react.dev/reference/react',
      '查一下 http://docs.python.org/3/library/re.html',
    ]) {
      const okUrl = await bus.executeToolCall(
        { id: `url-${urlQuery.length}`, name: 'web.search', args: { query: urlQuery } },
        makeContext(),
      );
      expect(okUrl.kind, `expected public URL allowed: ${urlQuery}`).toBe('ok');
    }
    for (const localQuery of [
      '读一下C:\\Users\\alice\\note.md',
      'D:/private/diary.md',
      'http://127.0.0.1:47831/v1/status',
    ]) {
      const blockedLocal = await bus.executeToolCall(
        { id: `local-${localQuery.length}`, name: 'web.search', args: { query: localQuery } },
        makeContext(),
      );
      expect(blockedLocal.kind, `expected local query blocked: ${localQuery}`).toBe('blocked');
    }

    const busNullWeb = createAgentToolRegistry(
      createReadTools({ getSnapshot: buildSampleSnapshot, webSearch: null }),
    );
    const nullWebRes = await busNullWeb.executeToolCall(
      { id: 'w5', name: 'web.search', args: { query: '番茄工作法' } },
      makeContext(),
    );
    expect(nullWebRes).toMatchObject({
      kind: 'ok',
      data: { ok: false, status: 'unavailable' },
    });
  });

  it('records.query supports sorting, pagination, weeklyReviews/countdowns date filtering, and journal ascending pagination', async () => {
    const bus = createAgentToolRegistry(
      createReadTools({ getSnapshot: buildSampleSnapshot }),
    );

    const pagedFocus = await bus.executeToolCall(
      {
        id: 'p-focus',
        name: 'records.query',
        args: {
          collection: 'focusLogs',
          sortBy: 'duration',
          sortOrder: 'asc',
          limit: 1,
          offset: 1,
        },
      },
      makeContext(),
    );
    expect(pagedFocus.kind).toBe('ok');
    if (pagedFocus.kind === 'ok') {
      const data = pagedFocus.data as {
        total: number;
        returned: number;
        items: Array<{ id: string }>;
      };
      expect(data.total).toBe(2);
      expect(data.returned).toBe(1);
      expect(data.items[0]?.id).toBe('f2');
    }

    const reviewRange = await bus.executeToolCall(
      {
        id: 'p-wr',
        name: 'records.query',
        args: {
          collection: 'weeklyReviews',
          dateRange: { start: '2026-10-15', end: '2026-10-15' },
        },
      },
      makeContext(),
    );
    expect(reviewRange.kind).toBe('ok');
    if (reviewRange.kind === 'ok') {
      expect((reviewRange.data as { total: number }).total).toBe(1);
    }

    const countdownRange = await bus.executeToolCall(
      {
        id: 'p-cd',
        name: 'records.query',
        args: {
          collection: 'countdowns',
          dateRange: { start: '2026-10-20', end: '2026-10-30' },
        },
      },
      makeContext(),
    );
    expect(countdownRange.kind).toBe('ok');
    if (countdownRange.kind === 'ok') {
      expect((countdownRange.data as { items: Array<{ id: string }> }).items.map((c) => c.id)).toEqual(['cd1']);
    }

    const ascJournals = await bus.executeToolCall(
      {
        id: 'j-asc',
        name: 'journal.read_range',
        args: { sortOrder: 'asc', limit: 1, offset: 1 },
      },
      makeContext(),
    );
    expect(ascJournals.kind).toBe('ok');
    if (ascJournals.kind === 'ok') {
      const data = ascJournals.data as {
        total: number;
        entries: Array<{ date: string }>;
      };
      expect(data.total).toBe(2);
      expect(data.entries.map((e) => e.date)).toEqual(['2026-10-18']);
    }
  });

  it('records.query matches Chinese task scene aliases (e.g. 学习 -> study) and progressRecords titles', async () => {
    const snapshot = buildSampleSnapshot();
    snapshot.tasks.push({
      id: 't-study-scene',
      title: '高数错题整理',
      status: 'todo',
      scene: 'study',
      planDate: '2026-10-18',
      dateMode: 'single',
      isDailyPlan: true,
      estimatedTime: 60,
      timeSpent: 0,
      createdAt: ISO,
      updatedAt: ISO,
    });
    snapshot.progressRecords.push({
      id: 'pr-title-1',
      title: '毕业论文进度',
      unitType: 'count',
      currentValue: 45,
      targetValue: 100,
      unit: '%',
      date: '2026-10-18',
      createdAt: ISO,
    } as DBData['progressRecords'][number]);
    const bus = createAgentToolRegistry(createReadTools({ getSnapshot: () => snapshot }));

    const studyTasks = await bus.executeToolCall(
      {
        id: 'q-scene-zh',
        name: 'records.query',
        args: { collection: 'tasks', keyword: '学习' },
      },
      makeContext(),
    );
    expect(studyTasks.kind).toBe('ok');
    if (studyTasks.kind === 'ok') {
      const items = (studyTasks.data as { items: Array<{ id: string }> }).items;
      expect(items.map((item) => item.id)).toContain('t-study-scene');
    }

    const thesisProgress = await bus.executeToolCall(
      {
        id: 'q-prog-title',
        name: 'records.query',
        args: { collection: 'progressRecords', keyword: '毕业论文' },
      },
      makeContext(),
    );
    expect(thesisProgress.kind).toBe('ok');
    if (thesisProgress.kind === 'ok') {
      const items = (thesisProgress.data as { items: Array<{ id: string }> }).items;
      expect(items.map((item) => item.id)).toContain('pr-title-1');
    }
  });

  it('expands scheduled Friday courses in snapshot and records.query dateRange and covers 30d countdowns (ISS-032, ISS-033)', async () => {
    const snapshot = buildSampleSnapshot();
    snapshot.semesters = [
      {
        id: 'sem-2026-fall',
        name: '2026年秋季学期',
        startDate: '2026-09-07',
        totalWeeks: 20,
        isCurrent: true,
        createdAt: '2026-09-01T00:00:00.000Z',
        updatedAt: '2026-09-01T00:00:00.000Z',
      },
    ];
    snapshot.courses = [
      {
        id: 'course-math',
        semesterId: 'sem-2026-fall',
        name: '高等数学',
        teacher: '张教授',
        defaultLocation: '二教 201',
        color: '#2563eb',
        schedule: [{ id: 's1', dayOfWeek: 5, startTime: '08:00', endTime: '09:40', startWeek: 1, endWeek: 18, weekType: 'all' }],
        createdAt: '2026-09-01T08:00:00.000Z',
        updatedAt: '2026-09-01T08:00:00.000Z',
        deletedAt: null,
      },
      {
        id: 'course-ds',
        semesterId: 'sem-2026-fall',
        name: '数据结构',
        teacher: '李老师',
        defaultLocation: '三教 305',
        color: '#059669',
        schedule: [{ id: 's2', dayOfWeek: 5, startTime: '14:00', endTime: '15:40', startWeek: 1, endWeek: 18, weekType: 'all' }],
        createdAt: '2026-09-01T08:00:00.000Z',
        updatedAt: '2026-09-01T08:00:00.000Z',
        deletedAt: null,
      },
    ];
    snapshot.countdowns = [
      {
        id: 'cd-17d',
        title: '期末考试周',
        targetDate: '2026-12-28',
        category: 'exam',
        createdAt: '2026-12-01T00:00:00.000Z',
      },
    ];

    const bus = createAgentToolRegistry(
      createReadTools({
        getSnapshot: () => snapshot,
        now: () => '2026-12-11T09:00:00+08:00',
      }),
    );

    const snapRes = await bus.executeToolCall(
      { id: 'snap-courses', name: 'context.get_daily_snapshot', args: { date: '2026-12-11' } },
      makeContext(),
    );
    expect(snapRes.kind).toBe('ok');
    if (snapRes.kind === 'ok') {
      const data = snapRes.data as {
        courses: { count: number; items: Array<{ name: string; location: string | null }> };
        upcomingCountdowns: Array<{ id: string; daysRemaining: number }>;
      };
      expect(data.courses.count).toBe(2);
      expect(data.courses.items.map((c) => c.name)).toEqual(['高等数学', '数据结构']);
      expect(data.courses.items[0]?.location).toBe('二教 201');
      expect(data.upcomingCountdowns).toEqual([
        expect.objectContaining({ id: 'cd-17d', daysRemaining: 17 }),
      ]);
    }

    const fridayCourses = await bus.executeToolCall(
      {
        id: 'q-fri-courses',
        name: 'records.query',
        args: { collection: 'courses', dateRange: { start: '2026-12-11', end: '2026-12-11' } },
      },
      makeContext(),
    );
    expect(fridayCourses.kind).toBe('ok');
    if (fridayCourses.kind === 'ok') {
      const items = (fridayCourses.data as { items: Array<{ name: string }> }).items;
      expect(items.map((c) => c.name).sort()).toEqual(['数据结构', '高等数学']);
    }
  });

  it('supports reflectionLetters.list, dietFavorites.list, settings.get_public, focus.get_live_snapshot, taskOccurrences.list, memory.audit_list, and chat.search_history', async () => {
    const db = new Database(':memory:');
    ensureSchema(db);
    const memoryRepo = createAgentMemoryRepository(db);

    const visibleMem = memoryRepo.addMemoryItem({
      memoryType: 'semantic',
      domain: 'study',
      title: '公开学习习惯',
      content: '早上适合背单词',
      tags: ['学习'],
      importance: 7,
      confidence: 0.9,
      authority: 'user_explicit',
      privacyLevel: 'standard',
      validFrom: '2026-12-10T09:00:00.000Z',
    });
    const localOnlyMem = memoryRepo.addMemoryItem({
      memoryType: 'semantic',
      domain: 'study',
      title: '私密记录',
      content: '仅本地可见',
      tags: [],
      importance: 8,
      confidence: 0.9,
      authority: 'user_explicit',
      privacyLevel: 'local_only',
      validFrom: '2026-12-10T09:05:00.000Z',
    });
    memoryRepo.upsertProfileField({
      fieldKey: 'secret_note',
      category: 'personal',
      label: '秘密备注',
      valueText: '不给AI看',
      actor: 'user',
      authority: 'user_explicit',
      confidence: 1,
      privacyLevel: 'excluded_from_ai',
    });

    const snapshot = buildSampleSnapshot();
    snapshot.reflectionLetters = [
      {
        id: 'rl-active',
        weekStart: '2026-12-07',
        weekEnd: '2026-12-13',
        generatedAt: '2026-12-13T20:00:00.000Z',
        observations: [{ dimension: 'focus', text: '专注节奏稳定' }],
        suggestedAction: { title: '保持上午专注', status: 'suggested' },
        encouragement: '继续保持',
        privacyLevel: 'S1-local',
        derivedFrom: ['focus'],
        createdAt: '2026-12-13T20:00:00.000Z',
        updatedAt: '2026-12-13T20:00:00.000Z',
        deletedAt: null,
      },
      {
        id: 'rl-deleted',
        weekStart: '2026-11-30',
        weekEnd: '2026-12-06',
        generatedAt: '2026-12-06T20:00:00.000Z',
        observations: [{ dimension: 'sleep', text: '已删除' }],
        suggestedAction: { title: '早睡', status: 'rejected' },
        encouragement: '加油',
        privacyLevel: 'S1-local',
        derivedFrom: ['sleep'],
        createdAt: '2026-12-06T20:00:00.000Z',
        updatedAt: '2026-12-06T20:00:00.000Z',
        deletedAt: '2026-12-07T00:00:00.000Z',
      },
    ];
    snapshot.dietFavorites = [
      {
        id: 'df-1',
        name: '鸡胸肉沙拉',
        icons: ['🥗'],
        tags: ['healthy', 'high-protein'],
        createdAt: '2026-12-01T00:00:00.000Z',
        updatedAt: '2026-12-10T00:00:00.000Z',
        lastUsedAt: '2026-12-12T12:00:00.000Z',
        deletedAt: null,
      },
      {
        id: 'df-del',
        name: '已删常吃',
        icons: ['🍔'],
        tags: ['takeout'],
        createdAt: '2026-12-01T00:00:00.000Z',
        updatedAt: '2026-12-02T00:00:00.000Z',
        deletedAt: '2026-12-03T00:00:00.000Z',
      },
    ];
    snapshot.taskOccurrences = [
      {
        id: 'occ-1',
        taskId: 't-1',
        date: '2026-12-11',
        status: 'completed',
        createdAt: '2026-12-11T08:00:00.000Z',
        updatedAt: '2026-12-11T09:00:00.000Z',
        deletedAt: null,
      },
      {
        id: 'occ-del',
        taskId: 't-1',
        date: '2026-12-10',
        status: 'todo',
        createdAt: '2026-12-10T08:00:00.000Z',
        updatedAt: '2026-12-10T08:00:00.000Z',
        deletedAt: '2026-12-10T09:00:00.000Z',
      },
    ];
    snapshot.settings = {
      general: {
        username: '小满',
        theme: 'emerald',
        signature: '日拱一卒',
        exportPath: 'C:\\Users\\alice\\SecretExport',
      },
      schedule: {
        startHour: 8,
        endHour: 22,
        startOfWeek: 1,
        dayStartHour: 5,
        timeFormat: '24h',
        dateFormat: 'YYYY-MM-DD',
        dateSeparator: '-',
      },
      ai: {
        providerPreset: 'openai',
        baseUrl: 'https://private-proxy.example.com/v1',
        model: 'gpt-5',
        apiKey: 'sk-super-secret-do-not-leak',
        searchApiKey: 'tvly-secret-do-not-leak',
        notesRootPath: 'C:\\Users\\alice\\PrivateNotes',
        enableStreaming: true,
        allowWellnessWrites: true,
        replyLength: 'balanced',
      },
    } as unknown as DBData['settings'];
    snapshot.aiChatSessions = [
      {
        id: 'sess-1',
        title: '高数复习规划',
        source: 'drawer',
        createdAt: '2026-12-10T08:00:00.000Z',
        updatedAt: '2026-12-11T09:00:00.000Z',
        archivedAt: null,
      },
    ];
    snapshot.aiChatMessages = [
      {
        id: 'msg-visible',
        sessionId: 'sess-1',
        role: 'user',
        createdAt: '2026-12-11T09:00:00.000Z',
        text: '明早去图书馆刷高数题',
        blocks: [{ kind: 'text', text: '明早去图书馆刷高数题' }],
        status: 'complete',
        contextExcluded: false,
        clearedAt: null,
      },
      {
        id: 'msg-excluded',
        sessionId: 'sess-1',
        role: 'user',
        createdAt: '2026-12-11T09:05:00.000Z',
        text: '这条已排除上下文高数',
        blocks: [{ kind: 'text', text: '这条已排除上下文高数' }],
        status: 'complete',
        contextExcluded: true,
      },
      {
        id: 'msg-cleared',
        sessionId: 'sess-1',
        role: 'assistant',
        createdAt: '2026-12-11T09:06:00.000Z',
        text: '这条已清空高数',
        blocks: [{ kind: 'text', text: '这条已清空高数' }],
        status: 'complete',
        clearedAt: '2026-12-11T10:00:00.000Z',
      },
    ];

    const bus = createAgentToolRegistry(
      createReadTools({
        getSnapshot: () => snapshot,
        memoryRepo,
        getLiveFocusSnapshot: () => ({
          status: 'running',
          mode: 'pomodoro',
          remainingSeconds: 1200,
        }),
      }),
    );

    const lettersRes = await bus.executeToolCall(
      { id: 'rl1', name: 'reflectionLetters.list', args: {} },
      makeContext(),
    );
    expect(lettersRes.kind).toBe('ok');
    if (lettersRes.kind === 'ok') {
      expect((lettersRes.data as { items: Array<{ id: string }> }).items.map((x) => x.id)).toEqual([
        'rl-active',
      ]);
    }

    const favRes = await bus.executeToolCall(
      { id: 'df1', name: 'dietFavorites.list', args: { search: '鸡胸肉' } },
      makeContext(),
    );
    expect(favRes.kind).toBe('ok');
    if (favRes.kind === 'ok') {
      expect((favRes.data as { items: Array<{ id: string }> }).items.map((x) => x.id)).toEqual([
        'df-1',
      ]);
    }

    const settingsRes = await bus.executeToolCall(
      { id: 'st1', name: 'settings.get_public', args: {} },
      makeContext(),
    );
    expect(settingsRes.kind).toBe('ok');
    if (settingsRes.kind === 'ok') {
      const json = JSON.stringify(settingsRes.data);
      expect(json).toContain('小满');
      expect(json).not.toContain('sk-super-secret');
      expect(json).not.toContain('tvly-secret');
      expect(json).not.toContain('PrivateNotes');
      expect(json).not.toContain('SecretExport');
      expect(json).not.toContain('private-proxy');
      expect((settingsRes.data as { settings: { general: { hasExportPath: boolean; exportPathSummary: string } } }).settings.general).toMatchObject({
        hasExportPath: true,
        exportPathSummary: '已配置默认导出目录',
      });
    }

    // AI-01: when exportPath is unset/blank, projectPublicSettings exposes hasExportPath: false safely
    expect(projectPublicSettings({ general: { exportPath: '   ' } }).general).toMatchObject({
      hasExportPath: false,
      exportPathSummary: '未配置默认导出目录',
    });

    const liveFocusRes = await bus.executeToolCall(
      { id: 'lf1', name: 'focus.get_live_snapshot', args: {} },
      makeContext(),
    );
    expect(liveFocusRes).toMatchObject({
      kind: 'ok',
      data: {
        available: true,
        snapshot: { status: 'running', mode: 'pomodoro', remainingSeconds: 1200 },
      },
    });

    const occRes = await bus.executeToolCall(
      { id: 'occ1', name: 'taskOccurrences.list', args: { taskId: 't-1' } },
      makeContext(),
    );
    expect(occRes.kind).toBe('ok');
    if (occRes.kind === 'ok') {
      expect((occRes.data as { items: Array<{ id: string }> }).items.map((x) => x.id)).toEqual([
        'occ-1',
      ]);
    }

    const auditRes = await bus.executeToolCall(
      { id: 'aud1', name: 'memory.audit_list', args: {} },
      makeContext(),
    );
    expect(auditRes.kind).toBe('ok');
    if (auditRes.kind === 'ok') {
      const items = (auditRes.data as { items: Array<{ targetId: string }> }).items;
      const targetIds = items.map((x) => x.targetId);
      expect(targetIds).toContain(visibleMem.id);
      expect(targetIds).not.toContain(localOnlyMem.id);
      expect(targetIds).not.toContain('secret_note');
    }

    const chatRes = await bus.executeToolCall(
      { id: 'ch1', name: 'chat.search_history', args: { query: '高数' } },
      makeContext(),
    );
    expect(chatRes.kind).toBe('ok');
    if (chatRes.kind === 'ok') {
      const items = (chatRes.data as { items: Array<{ id: string; sessionTitle: string }> }).items;
      expect(items.map((x) => x.id)).toEqual(['msg-visible']);
      expect(items[0]?.sessionTitle).toBe('高数复习规划');
    }

    const incognitoAudit = await bus.executeToolCall(
      { id: 'aud-inc', name: 'memory.audit_list', args: {} },
      makeContext({ incognito: true }),
    );
    expect(incognitoAudit).toMatchObject({ kind: 'blocked', code: 'permission_denied' });

    const incognitoChat = await bus.executeToolCall(
      { id: 'ch-inc', name: 'chat.search_history', args: { query: '高数' } },
      makeContext({ incognito: true }),
    );
    expect(incognitoChat).toMatchObject({ kind: 'blocked', code: 'permission_denied' });

    db.close();
  });

  it('taskOccurrences.list reads canonical TaskOccurrenceRecord fields and supports skipped status (L-1)', async () => {
    const snapshot = buildSampleSnapshot();
    snapshot.taskOccurrences = [
      {
        id: 'task-r:2026-12-11',
        taskId: 'task-r',
        occurrenceDate: '2026-12-11',
        effectiveDate: '2026-12-11',
        statusOverride: 'completed',
        titleOverride: '定制标题',
        createdAt: '2026-12-11T08:00:00.000Z',
        updatedAt: '2026-12-11T09:00:00.000Z',
      },
      {
        id: 'task-r:2026-12-12',
        taskId: 'task-r',
        occurrenceDate: '2026-12-12',
        effectiveDate: '2026-12-12',
        statusOverride: 'skipped',
        createdAt: '2026-12-12T08:00:00.000Z',
        updatedAt: '2026-12-12T09:00:00.000Z',
      },
    ];

    const bus = createAgentToolRegistry(createReadTools({ getSnapshot: () => snapshot }));
    const allRes = await bus.executeToolCall(
      { id: 'occ-all', name: 'taskOccurrences.list', args: { taskId: 'task-r' } },
      makeContext(),
    );
    expect(allRes.kind).toBe('ok');
    if (allRes.kind === 'ok') {
      const items = (allRes.data as { items: Array<{ id: string }> }).items;
      expect(items.map((i) => i.id)).toEqual(['task-r:2026-12-12', 'task-r:2026-12-11']);
    }

    const rangedRes = await bus.executeToolCall(
      {
        id: 'occ-range',
        name: 'taskOccurrences.list',
        args: { taskId: 'task-r', dateRange: { start: '2026-12-11', end: '2026-12-11' } },
      },
      makeContext(),
    );
    expect(rangedRes.kind).toBe('ok');
    if (rangedRes.kind === 'ok') {
      const items = (rangedRes.data as { items: Array<{ id: string }> }).items;
      expect(items.map((i) => i.id)).toEqual(['task-r:2026-12-11']);
    }

    const skippedRes = await bus.executeToolCall(
      { id: 'occ-skip', name: 'taskOccurrences.list', args: { taskId: 'task-r', status: 'skipped' } },
      makeContext(),
    );
    expect(skippedRes.kind).toBe('ok');
    if (skippedRes.kind === 'ok') {
      const items = (skippedRes.data as { items: Array<{ id: string }> }).items;
      expect(items.map((i) => i.id)).toEqual(['task-r:2026-12-12']);
    }

    const completedRes = await bus.executeToolCall(
      { id: 'occ-done', name: 'taskOccurrences.list', args: { taskId: 'task-r', status: 'completed' } },
      makeContext(),
    );
    expect(completedRes.kind).toBe('ok');
    if (completedRes.kind === 'ok') {
      const items = (completedRes.data as { items: Array<{ id: string }> }).items;
      expect(items.map((i) => i.id)).toEqual(['task-r:2026-12-11']);
    }
  });

  it('unifies empty journal filtering between context.get_daily_snapshot and journal.read_range', async () => {
    const base = buildSampleSnapshot();
    base.journals = {
      '2026-12-19': {
        date: '2026-12-19',
        lifeLog: '   ',
        mood: '',
        starred: false,
        updatedAt: ISO,
      },
      '2026-12-18': {
        date: '2026-12-18',
        lifeLog: '',
        mood: '平静',
        starred: false,
        updatedAt: ISO,
      },
      '2026-12-17': {
        date: '2026-12-17',
        lifeLog: '',
        mood: '   ',
        starred: true,
        updatedAt: ISO,
      },
    };
    const bus = createAgentToolRegistry(
      createReadTools({ getSnapshot: () => base, now: () => '2026-12-19T12:00:00.000Z' }),
    );

    const blankSnap = await bus.executeToolCall(
      { id: 'j-empty-snap', name: 'context.get_daily_snapshot', args: { date: '2026-12-19' } },
      makeContext(),
    );
    expect(blankSnap.kind).toBe('ok');
    if (blankSnap.kind === 'ok') {
      expect((blankSnap.data as { journal: { exists: boolean } }).journal.exists).toBe(false);
    }

    const moodSnap = await bus.executeToolCall(
      { id: 'j-mood-snap', name: 'context.get_daily_snapshot', args: { date: '2026-12-18' } },
      makeContext(),
    );
    expect(moodSnap.kind).toBe('ok');
    if (moodSnap.kind === 'ok') {
      expect((moodSnap.data as { journal: { exists: boolean } }).journal.exists).toBe(true);
    }

    const blankRange = await bus.executeToolCall(
      {
        id: 'j-empty-range',
        name: 'journal.read_range',
        args: { startDate: '2026-12-19', endDate: '2026-12-19', mode: 'full_entries' },
      },
      makeContext(),
    );
    expect(blankRange.kind).toBe('ok');
    if (blankRange.kind === 'ok') {
      expect(blankRange.data).toMatchObject({ total: 0, returned: 0, entries: [] });
    }

    const meaningfulRange = await bus.executeToolCall(
      {
        id: 'j-valid-range',
        name: 'journal.read_range',
        args: { startDate: '2026-12-17', endDate: '2026-12-19', mode: 'full_entries' },
      },
      makeContext(),
    );
    expect(meaningfulRange.kind).toBe('ok');
    if (meaningfulRange.kind === 'ok') {
      const data = meaningfulRange.data as { total: number; entries: Array<{ date: string }> };
      expect(data.total).toBe(2);
      expect(data.entries.map((e) => e.date)).toEqual(['2026-12-18', '2026-12-17']);
    }
  });

  it('Q-02: expands recurring tasks for context.get_daily_snapshot and bounded records.query dateRange', async () => {
    const snapshot = buildSampleSnapshot();
    snapshot.tasks = [
      ...snapshot.tasks,
      {
        id: 'rec-daily',
        title: '每日复盘',
        status: 'todo',
        isDailyPlan: false,
        timeSpent: 0,
        dateMode: 'recurring',
        startDate: '2026-10-10',
        recurringRule: { frequency: 'daily', interval: 2 },
        createdAt: '2026-10-10T00:00:00.000Z',
        updatedAt: '2026-10-10T00:00:00.000Z',
      },
    ];
    snapshot.taskOccurrences = [];

    const bus = createAgentToolRegistry(createReadTools({ getSnapshot: () => snapshot, ftsRepo: null }));

    const snapRes = await bus.executeToolCall(
      { id: 'rec-snap', name: 'context.get_daily_snapshot', args: { date: '2026-10-12' } },
      makeContext(),
    );
    expect(snapRes.kind).toBe('ok');
    if (snapRes.kind === 'ok') {
      const tasks = (snapRes.data as { tasks: { planned: Array<{ id: string; title: string }> } }).tasks.planned;
      expect(tasks.some((task) => task.id === 'rec-daily:2026-10-12')).toBe(true);
      expect(tasks.some((task) => task.id === 'rec-daily')).toBe(false);
    }

    const queryRes = await bus.executeToolCall(
      {
        id: 'rec-query',
        name: 'records.query',
        args: { collection: 'tasks', dateRange: { start: '2026-10-11', end: '2026-10-14' } },
      },
      makeContext(),
    );
    expect(queryRes.kind).toBe('ok');
    if (queryRes.kind === 'ok') {
      const items = (queryRes.data as { items: Array<{ id: string }> }).items;
      expect(items.filter((item) => item.id.startsWith('rec-daily:')).map((item) => item.id).sort()).toEqual([
        'rec-daily:2026-10-12',
        'rec-daily:2026-10-14',
      ]);
      expect(items.some((item) => item.id === 'rec-daily')).toBe(false);
    }
  });

  it('ISS-060: honors endDate span for stage progress tasks and does not mark open-ended continuous progress tasks overdue', async () => {
    const snapshot = buildSampleSnapshot();
    snapshot.tasks = [
      {
        id: 'prog-stage-1',
        title: '分布式系统精读',
        status: 'todo',
        isDailyPlan: false,
        timeSpent: 0,
        dateMode: 'progress',
        planDate: '2026-12-21',
        startDate: '2026-12-21',
        endDate: '2027-01-12',
        progressConfig: { type: 'count', total: 8, unit: '章', currentCount: 1 },
        projectMeta: { kind: 'stage', status: 'in_progress', manualStatus: null },
        createdAt: '2026-12-21T00:00:00.000Z',
        updatedAt: '2026-12-21T00:00:00.000Z',
      },
      {
        id: 'prog-cont-1',
        title: '算法题长期刷题',
        status: 'todo',
        isDailyPlan: false,
        timeSpent: 0,
        dateMode: 'progress',
        planDate: '2026-12-01',
        startDate: '2026-12-01',
        progressConfig: { type: 'count', total: 100, unit: '题', currentCount: 20 },
        projectMeta: { kind: 'continuous', status: 'in_progress', manualStatus: null },
        createdAt: '2026-12-01T00:00:00.000Z',
        updatedAt: '2026-12-01T00:00:00.000Z',
      },
    ];

    const bus = createAgentToolRegistry(createReadTools({ getSnapshot: () => snapshot, ftsRepo: null }));

    const queryMid = await bus.executeToolCall(
      {
        id: 'prog-range-q',
        name: 'records.query',
        args: { collection: 'tasks', dateRange: { start: '2026-12-28', end: '2027-01-03' } },
      },
      makeContext(),
    );
    expect(queryMid.kind).toBe('ok');
    if (queryMid.kind === 'ok') {
      const items = (queryMid.data as { items: Array<{ id: string }> }).items;
      expect(items.map((item) => item.id)).toContain('prog-stage-1');
    }

    const snapMid = await bus.executeToolCall(
      {
        id: 'prog-snap-mid',
        name: 'context.get_daily_snapshot',
        args: { date: '2026-12-28' },
      },
      makeContext(),
    );
    expect(snapMid.kind).toBe('ok');
    if (snapMid.kind === 'ok') {
      const taskData = (snapMid.data as {
        tasks: { planned: Array<{ id: string }>; overdue: Array<{ id: string }> };
      }).tasks;
      expect(taskData.planned.map((item) => item.id)).toContain('prog-stage-1');
      expect(taskData.overdue.map((item) => item.id)).not.toContain('prog-stage-1');
      expect(taskData.overdue.map((item) => item.id)).not.toContain('prog-cont-1');
    }
  });

  it('Wave 2 (P0-01/P0-06/P0-09): keeps continuous progress projects visible, exposes occurrenceMeta/dateMode in daily snapshot, and supports records.query includeDeleted for recycle bin restores', async () => {
    const snapshot = buildSampleSnapshot();
    snapshot.tasks = [
      ...snapshot.tasks,
      {
        id: 'prog-cont-active',
        title: '持续背单词',
        status: 'todo',
        scene: 'study',
        quadrant: 'q2',
        isDailyPlan: false,
        timeSpent: 0,
        dateMode: 'progress',
        planDate: '2026-12-01',
        startDate: '2026-12-01',
        progressConfig: { type: 'count', total: 500, unit: '词', currentCount: 80 },
        projectMeta: { kind: 'continuous', status: 'in_progress', manualStatus: null },
        createdAt: '2026-12-01T00:00:00.000Z',
        updatedAt: '2026-12-01T00:00:00.000Z',
      },
      {
        id: 'rec-daily-1',
        title: '每日晨读',
        status: 'todo',
        scene: 'study',
        quadrant: 'q2',
        isDailyPlan: true,
        timeSpent: 0,
        dateMode: 'recurring',
        planDate: '2026-12-01',
        startDate: '2026-12-01',
        recurringRule: { frequency: 'daily', interval: 1 },
        createdAt: '2026-12-01T00:00:00.000Z',
        updatedAt: '2026-12-01T00:00:00.000Z',
      },
      {
        id: 'task-in-trash',
        title: '误删的实验报告',
        status: 'todo',
        scene: 'study',
        quadrant: 'q1',
        isDailyPlan: false,
        timeSpent: 0,
        dateMode: 'single',
        planDate: '2026-12-11',
        startDate: '2026-12-11',
        createdAt: '2026-12-10T00:00:00.000Z',
        updatedAt: '2026-12-11T09:00:00.000Z',
        deletedAt: '2026-12-11T09:00:00.000Z',
      },
    ];
    snapshot.focusLogs = [
      ...snapshot.focusLogs,
      {
        id: 'fl-in-trash',
        date: '2026-12-11',
        startTime: '14:00',
        endTime: '14:30',
        duration: 30,
        tag: '误删专注',
        createdAt: '2026-12-11T06:00:00.000Z',
        updatedAt: '2026-12-11T07:00:00.000Z',
        deletedAt: '2026-12-11T07:00:00.000Z',
      },
    ];
    snapshot.waterRecords = [
      {
        id: 'water:2026-12-11',
        date: '2026-12-11',
        amount: 250,
        goal: 2000,
        goalUpdatedAt: '2026-12-11T00:00:00.000Z',
        intakes: [
          {
            intakeId: 'int-active',
            time: '09:00',
            amount: 250,
            createdAt: '2026-12-11T01:00:00.000Z',
            updatedAt: '2026-12-11T01:00:00.000Z',
            deletedAt: null,
          },
          {
            intakeId: 'int-deleted',
            time: '11:00',
            amount: 300,
            createdAt: '2026-12-11T03:00:00.000Z',
            updatedAt: '2026-12-11T03:30:00.000Z',
            deletedAt: '2026-12-11T03:30:00.000Z',
          },
        ],
        createdAt: '2026-12-11T00:00:00.000Z',
        updatedAt: '2026-12-11T03:30:00.000Z',
        deletedAt: null,
      },
    ];

    const bus = createAgentToolRegistry(createReadTools({ getSnapshot: () => snapshot, ftsRepo: null }));

    // 1. P0-09 + P0-01: Daily snapshot includes continuous progress task AND preserves dateMode/occurrenceMeta/progressConfig
    const snap = await bus.executeToolCall(
      { id: 'w2-snap', name: 'context.get_daily_snapshot', args: { date: '2026-12-20' } },
      makeContext(),
    );
    expect(snap.kind).toBe('ok');
    if (snap.kind === 'ok') {
      const planned = (snap.data as {
        tasks: {
          planned: Array<{
            id: string;
            dateMode?: string;
            occurrenceMeta?: { taskId: string; occurrenceDate: string };
            progressConfig?: { currentCount: number; total: number; unit: string };
          }>;
        };
      }).tasks.planned;

      const contItem = planned.find((item) => item.id === 'prog-cont-active');
      expect(contItem).toBeDefined();
      expect(contItem?.dateMode).toBe('progress');
      expect(contItem?.progressConfig).toMatchObject({ currentCount: 80, total: 500, unit: '词' });

      const recItem = planned.find((item) => item.id === 'rec-daily-1:2026-12-20');
      expect(recItem).toBeDefined();
      expect(recItem?.occurrenceMeta).toMatchObject({
        taskId: 'rec-daily-1',
        occurrenceDate: '2026-12-20',
      });
    }

    // 2. P0-09: records.query with dateRange also returns active continuous progress task after startDate
    const queryRange = await bus.executeToolCall(
      {
        id: 'w2-cont-range',
        name: 'records.query',
        args: { collection: 'tasks', dateRange: { start: '2026-12-18', end: '2026-12-22' } },
      },
      makeContext(),
    );
    expect(queryRange.kind).toBe('ok');
    if (queryRange.kind === 'ok') {
      const ids = (queryRange.data as { items: Array<{ id: string }> }).items.map((x) => x.id);
      expect(ids).toContain('prog-cont-active');
    }

    // 3. P0-06: includeDeleted defaults to false (hiding deleted), while includeDeleted: true exposes deleted tasks, focusLogs, and water intakes
    const defaultTasks = await bus.executeToolCall(
      { id: 'w2-del-default', name: 'records.query', args: { collection: 'tasks' } },
      makeContext(),
    );
    expect(defaultTasks.kind).toBe('ok');
    if (defaultTasks.kind === 'ok') {
      expect((defaultTasks.data as { items: Array<{ id: string }> }).items.map((x) => x.id)).not.toContain('task-in-trash');
    }

    const trashTasks = await bus.executeToolCall(
      {
        id: 'w2-del-tasks',
        name: 'records.query',
        args: { collection: 'tasks', includeDeleted: true, status: 'deleted' },
      },
      makeContext(),
    );
    expect(trashTasks.kind).toBe('ok');
    if (trashTasks.kind === 'ok') {
      const items = (trashTasks.data as { items: Array<{ id: string; deletedAt?: string | null }> }).items;
      expect(items.map((x) => x.id)).toContain('task-in-trash');
      expect(items.find((x) => x.id === 'task-in-trash')?.deletedAt).toBe('2026-12-11T09:00:00.000Z');
    }

    const trashFocus = await bus.executeToolCall(
      {
        id: 'w2-del-focus',
        name: 'records.query',
        args: { collection: 'focusLogs', includeDeleted: true, status: 'deleted' },
      },
      makeContext(),
    );
    expect(trashFocus.kind).toBe('ok');
    if (trashFocus.kind === 'ok') {
      expect((trashFocus.data as { items: Array<{ id: string }> }).items.map((x) => x.id)).toContain('fl-in-trash');
    }

    const trashWater = await bus.executeToolCall(
      {
        id: 'w2-del-water',
        name: 'records.query',
        args: { collection: 'waterRecords', includeDeleted: true },
      },
      makeContext(),
    );
    expect(trashWater.kind).toBe('ok');
    if (trashWater.kind === 'ok') {
      const waterItems = (trashWater.data as {
        items: Array<{ intakes: Array<{ intakeId: string; deletedAt?: string | null }> }>;
      }).items;
      const deletedIntake = waterItems[0]?.intakes.find((i) => i.intakeId === 'int-deleted');
      expect(deletedIntake).toBeDefined();
      expect(deletedIntake?.deletedAt).toBe('2026-12-11T03:30:00.000Z');
    }
  });

  it('RC-6: normalizes invalid progressConfig totals/counts and exposes finite diet calories in query and daily snapshot', async () => {
    const snapshot = buildSampleSnapshot();
    snapshot.tasks.push({
      id: 't-dirty-progress',
      title: '脏数据进度项目',
      status: 'todo',
      dateMode: 'progress',
      startDate: '2026-12-11',
      planDate: '2026-12-11',
      isDailyPlan: true,
      timeSpent: 0,
      progressConfig: {
        type: 'count',
        total: null as unknown as number,
        unit: '页',
        currentCount: -3,
      },
      createdAt: '2026-12-11T00:00:00.000Z',
      updatedAt: '2026-12-11T00:00:00.000Z',
    });
    snapshot.dietRecords.push({
      id: 'diet-cal-1',
      date: '2026-12-11',
      time: '12:30',
      type: 'lunch',
      name: '轻食鸡胸肉碗',
      tags: ['healthy'],
      cost: 28,
      calories: 520,
      createdAt: '2026-12-11T04:30:00.000Z',
      updatedAt: '2026-12-11T04:30:00.000Z',
      deletedAt: null,
    });

    const bus = createAgentToolRegistry(
      createReadTools({
        getSnapshot: () => snapshot,
        ftsRepo: null,
        memoryRepo: null,
        now: () => '2026-12-11T08:00:00.000Z',
      }),
    );

    const taskQuery = await bus.executeToolCall(
      {
        id: 'rc6-q-tasks',
        name: 'records.query',
        args: { collection: 'tasks', dateRange: { start: '2026-12-11', end: '2026-12-11' } },
      },
      makeContext(),
    );
    expect(taskQuery.kind).toBe('ok');
    if (taskQuery.kind === 'ok') {
      const items = (taskQuery.data as { items: Array<Record<string, unknown>> }).items;
      const dirty = items.find((item) => item.id === 't-dirty-progress');
      expect(dirty?.progressSummary).toEqual({
        type: 'count',
        total: 1,
        unit: '页',
        currentCount: 0,
      });
    }

    const dietQuery = await bus.executeToolCall(
      {
        id: 'rc6-q-diet',
        name: 'records.query',
        args: { collection: 'dietRecords', dateRange: { start: '2026-12-11', end: '2026-12-11' } },
      },
      makeContext(),
    );
    expect(dietQuery.kind).toBe('ok');
    if (dietQuery.kind === 'ok') {
      const items = (dietQuery.data as { items: Array<Record<string, unknown>> }).items;
      const calMeal = items.find((item) => item.id === 'diet-cal-1');
      expect(calMeal?.calories).toBe(520);
    }

    const snapRes = await bus.executeToolCall(
      { id: 'rc6-snap', name: 'context.get_daily_snapshot', args: { date: '2026-12-11' } },
      makeContext(),
    );
    expect(snapRes.kind).toBe('ok');
    if (snapRes.kind === 'ok') {
      const data = snapRes.data as {
        tasks: { planned: Array<{ id: string; progressConfig?: { total: number; currentCount: number } }> };
        diet: { meals: Array<{ id: string; calories?: number }> };
      };
      const dirtyTask = data.tasks.planned.find((t) => t.id === 't-dirty-progress');
      expect(dirtyTask?.progressConfig).toMatchObject({ total: 1, currentCount: 0 });
      const calMeal = data.diet.meals.find((m) => m.id === 'diet-cal-1');
      expect(calMeal?.calories).toBe(520);
    }
  });

  it('converts hourly time-project currentCount from stored minutes into display hours in records.query and daily snapshot (Goal R2 W14)', async () => {
    const snapshot = buildSampleSnapshot();
    snapshot.tasks.push({
      id: 't-hourly-1',
      title: '毕业设计前端重构',
      status: 'todo',
      scene: 'study',
      quadrant: 'q1',
      dateMode: 'progress',
      startDate: '2026-12-22',
      endDate: '2027-01-25',
      planDate: '2026-12-22',
      isDailyPlan: true,
      estimatedTime: 1800,
      timeSpent: 90,
      projectMeta: { kind: 'stage', status: 'in_progress' },
      progressConfig: {
        type: 'time',
        total: 30,
        unit: '小时',
        currentCount: 90,
      },
      createdAt: '2026-12-22T09:00:00+08:00',
      updatedAt: '2026-12-22T14:30:00+08:00',
    });

    const bus = createAgentToolRegistry(
      createReadTools({
        getSnapshot: () => snapshot,
        ftsRepo: null,
        memoryRepo: null,
        now: () => '2026-12-22T14:30:00+08:00',
      }),
    );

    const queryRes = await bus.executeToolCall(
      {
        id: 'r2-q-hourly',
        name: 'records.query',
        args: { collection: 'tasks', dateRange: { start: '2026-12-22', end: '2026-12-22' } },
      },
      makeContext(),
    );
    expect(queryRes.kind).toBe('ok');
    if (queryRes.kind === 'ok') {
      const items = (queryRes.data as { items: Array<Record<string, unknown>> }).items;
      const hourly = items.find((item) => item.id === 't-hourly-1');
      expect(hourly?.progressSummary).toEqual({
        type: 'time',
        total: 30,
        unit: '小时',
        currentCount: 1.5,
        currentMinutes: 90,
        totalMinutes: 1800,
      });
    }

    const snapRes = await bus.executeToolCall(
      { id: 'r2-snap-hourly', name: 'context.get_daily_snapshot', args: { date: '2026-12-22' } },
      makeContext(),
    );
    expect(snapRes.kind).toBe('ok');
    if (snapRes.kind === 'ok') {
      const data = snapRes.data as {
        tasks: { planned: Array<{ id: string; progressConfig?: Record<string, unknown> }> };
      };
      const hourly = data.tasks.planned.find((t) => t.id === 't-hourly-1');
      expect(hourly?.progressConfig).toEqual({
        type: 'time',
        total: 30,
        unit: '小时',
        currentCount: 1.5,
        currentMinutes: 90,
        totalMinutes: 1800,
      });
    }
  });

  it('AI-013, AI-015, AI-067, AI-068, AI-069, AI-070, AI-071, AI-075, AI-153, AI-187 regression coverage', async () => {
    const { DEFAULT_SEMESTER_TOTAL_WEEKS } = await import('../../../src/shared/courseVisibility');
    const { normalizeSemesterTotalWeeks, resolveScheduledCoursesForDate } = await import('./sharedCourseSchedule');
    expect(DEFAULT_SEMESTER_TOTAL_WEEKS).toBe(16);
    expect(normalizeSemesterTotalWeeks(0)).toBe(16);

    // AI-067: web.search blocks credentials, forward-slash paths, and %APPDATA%
    const searchBus = createAgentToolRegistry(createReadTools({ getSnapshot: buildSampleSnapshot }));
    for (const badQuery of [
      'ghp_1234567890abcdefghij12345',
      'AIzaSyDummyKeyValue123456789012345',
      'AKIAIOSFODNN7EXAMPLE',
      'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abc12345678',
      '6222021001123456789',
      '密码是：123456',
      'C:/Users/alice/secret.md',
      '%APPDATA%\\lifemanager',
    ]) {
      const res = await searchBus.executeToolCall(
        { id: `sec-${badQuery.slice(0, 6)}`, name: 'web.search', args: { query: badQuery } },
        makeContext(),
      );
      expect(res.kind, `web.search should block: ${badQuery}`).toBe('blocked');
    }

    // AI-015: cross-day modify exception without originalStartTime only pulls slot active on originalDate
    const courseDb = buildSampleSnapshot();
    courseDb.semesters = [
      {
        id: 'sem-1',
        name: '2026秋',
        startDate: '2026-09-07',
        totalWeeks: 16,
        isCurrent: true,
        createdAt: '2026-09-01T00:00:00.000Z',
        updatedAt: '2026-09-01T00:00:00.000Z',
        deletedAt: null,
      },
    ];
    courseDb.courses = [
      {
        id: 'c-odd-even',
        name: '实验物理',
        semesterId: 'sem-1',
        color: '#2563eb',
        schedule: [
          { id: 's-odd', dayOfWeek: 1, startTime: '08:00', endTime: '09:40', location: '实验室1', weekType: 'odd', startWeek: 1, endWeek: 16 },
          { id: 's-even', dayOfWeek: 1, startTime: '14:00', endTime: '15:40', location: '实验室2', weekType: 'even', startWeek: 1, endWeek: 16 },
          { id: 's-late', dayOfWeek: 3, startTime: '19:00', endTime: '20:40', location: '实验室3', weekType: 'all', startWeek: 14, endWeek: 16 },
        ],
        createdAt: '2026-09-01T00:00:00.000Z',
        updatedAt: '2026-09-01T00:00:00.000Z',
        deletedAt: null,
      },
      {
        id: 'c-second-half',
        name: '后半学期课程',
        semesterId: 'sem-1',
        color: '#10b981',
        schedule: [
          { id: 's-half', dayOfWeek: 2, startTime: '10:00', endTime: '11:40', location: 'B201', weekType: 'all', startWeek: 12, endWeek: 16 },
        ],
        createdAt: '2026-09-01T00:00:00.000Z',
        updatedAt: '2026-09-01T00:00:00.000Z',
        deletedAt: null,
      },
    ];
    // 2026-09-07 is Week 1 Monday (odd) -> only s-odd should move to 2026-09-09
    courseDb.courseExceptions = [
      {
        id: 'ex-move',
        courseId: 'c-odd-even',
        originalDate: '2026-09-07',
        type: 'modify',
        newDate: '2026-09-09',
        createdAt: '2026-09-05T00:00:00.000Z',
        updatedAt: '2026-09-05T00:00:00.000Z',
        deletedAt: null,
      },
    ];
    const movedCourses = resolveScheduledCoursesForDate(courseDb, '2026-09-09');
    expect(movedCourses).toHaveLength(1);
    expect(movedCourses[0]?.startTime).toBe('08:00');

    // AI-068: full-semester courses query >62 days still includes second-half course
    const courseQueryBus = createAgentToolRegistry(createReadTools({ getSnapshot: () => courseDb }));
    const semesterCourses = await courseQueryBus.executeToolCall(
      {
        id: 'q-sem-courses',
        name: 'records.query',
        args: { collection: 'courses', dateRange: { start: '2026-09-07', end: '2026-12-27' } },
      },
      makeContext(),
    );
    expect(semesterCourses.kind).toBe('ok');
    if (semesterCourses.kind === 'ok') {
      const ids = (semesterCourses.data as { items: Array<{ id: string }> }).items.map((x) => x.id);
      expect(ids).toContain('c-second-half');
    }

    // AI-070: habits include isDueToday, dueHabitsCount, dueCompletedCount
    courseDb.habits = [
      {
        id: 'h-mon',
        title: '周一复盘',
        type: 'boolean',
        goal: 1,
        unit: '次',
        frequency: { type: 'weekly', days: [1] },
        archived: false,
        createdAt: '2026-09-01T00:00:00.000Z',
        updatedAt: '2026-09-01T00:00:00.000Z',
        deletedAt: null,
      },
      {
        id: 'h-daily',
        title: '每天阅读',
        type: 'boolean',
        goal: 1,
        unit: '次',
        frequency: { type: 'daily' },
        archived: false,
        createdAt: '2026-09-01T00:00:00.000Z',
        updatedAt: '2026-09-01T00:00:00.000Z',
        deletedAt: null,
      },
    ];
    courseDb.habitRecords = [];
    // AI-153: archived overdue task excluded from planned/overdue
    courseDb.tasks.push({
      id: 't-archived-overdue',
      title: '已归档逾期任务',
      planDate: '2026-10-01',
      status: 'todo',
      archived: true,
      isDailyPlan: false,
      timeSpent: 0,
      createdAt: '2026-09-20T00:00:00.000Z',
      updatedAt: '2026-09-20T00:00:00.000Z',
    } as Task);
    // 2026-10-20 is Tuesday -> only h-daily is due
    const snapDue = await courseQueryBus.executeToolCall(
      { id: 'snap-due', name: 'context.get_daily_snapshot', args: { date: '2026-10-20' } },
      makeContext(),
    );
    expect(snapDue.kind).toBe('ok');
    if (snapDue.kind === 'ok') {
      const data = snapDue.data as {
        habits: {
          totalActiveHabits: number;
          dueHabitsCount: number;
          dueCompletedCount: number;
          items: Array<{ habitId: string; isDueToday: boolean }>;
        };
        tasks: { overdue: Array<{ id: string }> };
      };
      expect(data.habits.totalActiveHabits).toBe(2);
      expect(data.habits.dueHabitsCount).toBe(1);
      expect(data.habits.dueCompletedCount).toBe(0);
      expect(data.habits.items.find((h) => h.habitId === 'h-mon')?.isDueToday).toBe(false);
      expect(data.habits.items.find((h) => h.habitId === 'h-daily')?.isDueToday).toBe(true);
      expect(data.tasks.overdue.map((t) => t.id)).not.toContain('t-archived-overdue');
    }

    // AI-071: one-sided task dateRange exposes recurringWindow.defaultedBound=true
    const oneSided = await courseQueryBus.executeToolCall(
      { id: 'q-one-side', name: 'records.query', args: { collection: 'tasks', dateRange: { start: '2026-10-18' } } },
      makeContext(),
    );
    expect(oneSided.kind).toBe('ok');
    if (oneSided.kind === 'ok') {
      const data = oneSided.data as { recurringWindow?: { defaultedBound: boolean } };
      expect(data.recurringWindow?.defaultedBound).toBe(true);
      expect(oneSided.summary).toContain('30 天窗口');
    }

    // AI-187: fallbackSearchSnapshotRecords redacts tokens & FTS sync error marks indexMayBeStale
    const secretDb = buildSampleSnapshot();
    secretDb.journals = {
      '2026-10-18': {
        date: '2026-10-18',
        lifeLog: '笔记测试 sk-1234567890abcdef1234 完成',
      },
    };
    const fallbackBus = createAgentToolRegistry(createReadTools({ getSnapshot: () => secretDb }));
    const fbRes = await fallbackBus.executeToolCall(
      { id: 'fb-sec', name: 'records.search_fulltext', args: { query: '笔记测试' } },
      makeContext(),
    );
    expect(fbRes.kind).toBe('ok');
    if (fbRes.kind === 'ok') {
      expect(JSON.stringify(fbRes.data)).not.toContain('sk-1234567890abcdef1234');
    }
    const staleWarn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    let syncCalls = 0;
    let gen = 1;
    const staleBus = createAgentToolRegistry(
      createReadTools({
        getSnapshot: () => secretDb,
        getSnapshotGeneration: () => gen,
        ftsRepo: {
          syncRecordsFromSnapshot: () => {
            syncCalls += 1;
            if (syncCalls === 1) throw new Error('disk busy');
            return { inserted: 0, updated: 0, skipped: 0, deleted: 0 };
          },
          upsertNoteIndex: () => ({ action: 'skipped' }),
          removeNoteIndex: () => false,
          syncNotesBatch: () => ({ inserted: 0, updated: 0, skipped: 0, deleted: 0 }),
          searchRecords: () => [],
          searchNotes: () => [],
          setNoteRawFallback: () => undefined,
          setNoteListFallback: () => undefined,
        },
      }),
    );
    const staleRes = await staleBus.executeToolCall(
      { id: 'stale-1', name: 'records.search_fulltext', args: { query: '笔记' } },
      makeContext(),
    );
    expect(staleRes.kind).toBe('ok');
    if (staleRes.kind === 'ok') {
      expect((staleRes.data as { indexMayBeStale?: boolean }).indexMayBeStale).toBe(true);
    }
    // AI-075: same snapshot generation skips duplicate sync
    await staleBus.executeToolCall(
      { id: 'stale-2', name: 'records.search_fulltext', args: { query: '笔记' } },
      makeContext(),
    );
    await staleBus.executeToolCall(
      { id: 'stale-3', name: 'records.search_fulltext', args: { query: '笔记' } },
      makeContext(),
    );
    expect(syncCalls).toBe(2);
    gen = 2;
    await staleBus.executeToolCall(
      { id: 'stale-4', name: 'records.search_fulltext', args: { query: '笔记' } },
      makeContext(),
    );
    expect(syncCalls).toBe(3);
    staleWarn.mockRestore();

    // AI-013: profile_revision_proposals audit for deleted profile field is hidden conservatively
    const memDb = new Database(':memory:');
    ensureSchema(memDb);
    const memRepo = createAgentMemoryRepository(memDb);
    memRepo.proposeProfileRevision({
      id: 'prop-orphan',
      fieldKey: 'deleted_secret_field',
      proposedValue: '敏感修订明文',
      rationale: '测已删字段保守隐藏',
      evidenceRefs: [{ sourceType: 'journal', sourceId: 'j1', date: '2026-10-01' }],
      confidence: 0.8,
    });
    const auditBus = createAgentToolRegistry(
      createReadTools({ getSnapshot: buildSampleSnapshot, memoryRepo: memRepo }),
    );
    const orphanAudit = await auditBus.executeToolCall(
      { id: 'aud-orphan', name: 'memory.audit_list', args: { targetTable: 'profile_revision_proposals' } },
      makeContext(),
    );
    expect(orphanAudit.kind).toBe('ok');
    if (orphanAudit.kind === 'ok') {
      expect((orphanAudit.data as { items: unknown[] }).items).toEqual([]);
    }
    memDb.close();

    // AI-187: chat.search_history also excludes session with incognito: true
    const chatDb = buildSampleSnapshot();
    chatDb.aiChatSessions = [
      {
        id: 'sess-inc-flag',
        title: '隐身会话',
        source: 'ai-assistant',
        createdAt: '2026-10-01T00:00:00.000Z',
        updatedAt: '2026-10-01T00:00:00.000Z',
        archivedAt: null,
        incognito: true,
      } as unknown as NonNullable<DBData['aiChatSessions']>[number],
    ];
    chatDb.aiChatMessages = [
      {
        id: 'msg-inc-flag',
        sessionId: 'sess-inc-flag',
        role: 'user',
        createdAt: '2026-10-01T00:01:00.000Z',
        status: 'complete',
        text: '绝密关键词XYZZY',
        blocks: [{ kind: 'text', text: '绝密关键词XYZZY' }],
      },
    ];
    const chatBus = createAgentToolRegistry(createReadTools({ getSnapshot: () => chatDb }));
    const chatRes = await chatBus.executeToolCall(
      { id: 'ch-inc-flag', name: 'chat.search_history', args: { query: 'XYZZY' } },
      makeContext(),
    );
    expect(chatRes.kind).toBe('ok');
    if (chatRes.kind === 'ok') {
      expect((chatRes.data as { items: unknown[] }).items).toEqual([]);
    }
  });

  it('LM-043: context.get_daily_snapshot deduplicates same-day sleep, deducts latency, and includes merged napMinutes', async () => {
    const db = buildSampleSnapshot();
    db.sleepRecords = [
      {
        id: 'sl-dup-1',
        date: '2026-10-10',
        bedTime: '23:00',
        wakeTime: '06:00',
        duration: 420,
        quality: 2,
        tags: [],
        createdAt: '2026-10-10T06:00:00.000Z',
        updatedAt: '2026-10-10T06:00:00.000Z',
      },
      {
        id: 'sl-dup-2',
        date: '2026-10-10',
        bedTime: '23:00',
        wakeTime: '07:00',
        duration: 420,
        sleepLatencyMinutes: 30,
        quality: 4,
        tags: [],
        naps: [
          { id: 'n1', startTime: '13:00', endTime: '13:45', duration: 45 },
          { id: 'n2', startTime: '13:30', endTime: '14:00', duration: 30 },
        ],
        createdAt: '2026-10-10T07:00:00.000Z',
        updatedAt: '2026-10-10T08:00:00.000Z',
      },
    ];
    const bus = createAgentToolRegistry(createReadTools({ getSnapshot: () => db }));
    const res = await bus.executeToolCall(
      { id: 'snap-sleep', name: 'context.get_daily_snapshot', args: { date: '2026-10-10' } },
      makeContext(),
    );
    expect(res.kind).toBe('ok');
    if (res.kind === 'ok') {
      const sleep = (res.data as {
        sleep: { count: number; nightSleepMinutes: number; napMinutes: number; totalDurationMinutes: number; averageQuality: number };
      }).sleep;
      expect(sleep.count).toBe(1);
      expect(sleep.nightSleepMinutes).toBe(390);
      expect(sleep.napMinutes).toBe(60);
      expect(sleep.totalDurationMinutes).toBe(450);
      expect(sleep.averageQuality).toBe(4);
    }
  });

  it('A-TL-11: records.search_fulltext falls back to snapshot search when ftsRepo.searchRecords throws', async () => {
    const throwingFts = {
      searchRecords: vi.fn(() => {
        throw new Error('fts5: corrupted index');
      }),
    };
    const bus = createAgentToolRegistry(
      createReadTools({
        getSnapshot: buildSampleSnapshot,
        ftsRepo: throwingFts as unknown as Parameters<typeof createReadTools>[0]['ftsRepo'],
      }),
    );
    const res = await bus.executeToolCall(
      { id: 'fts-fb-1', name: 'records.search_fulltext', args: { query: '线性代数' } },
      makeContext(),
    );
    expect(res.kind).toBe('ok');
    if (res.kind === 'ok') {
      const data = res.data as { usedFts: boolean; total: number };
      expect(data.usedFts).toBe(false);
      expect(data.total).toBeGreaterThanOrEqual(0);
    }
  });

  it('returns real archived habits (archived+deletedAt) while excluding non-archived soft-deleted habits, filters deleted-semester courses without dateRange, respects exact-vs-whole-day course exceptions, and matches interval overlap in fallback fulltext search', async () => {
    const db = buildSampleSnapshot();
    db.habits = [
      {
        id: 'hab-arch-live',
        title: '旧版晨跑',
        type: 'boolean',
        goal: 1,
        unit: '次',
        frequency: { type: 'daily' },
        archived: true,
        createdAt: '2026-09-01T00:00:00.000Z',
        updatedAt: '2026-10-01T00:00:00.000Z',
        deletedAt: null,
      },
      {
        id: 'hab-arch-deleted',
        title: '真实归档习惯（archiveHabit / habit.archive）',
        type: 'boolean',
        goal: 1,
        unit: '次',
        frequency: { type: 'daily' },
        archived: true,
        createdAt: '2026-09-01T00:00:00.000Z',
        updatedAt: '2026-10-02T00:00:00.000Z',
        deletedAt: '2026-10-02T00:00:00.000Z',
      },
      {
        id: 'hab-plain-deleted',
        title: '未归档但已软删的习惯',
        type: 'boolean',
        goal: 1,
        unit: '次',
        frequency: { type: 'daily' },
        archived: false,
        createdAt: '2026-09-01T00:00:00.000Z',
        updatedAt: '2026-10-03T00:00:00.000Z',
        deletedAt: '2026-10-03T00:00:00.000Z',
      },
    ];
    db.semesters = [
      {
        id: 'sem-deleted',
        name: '已删除学期',
        startDate: '2026-09-01',
        totalWeeks: 16,
        isCurrent: false,
        createdAt: '2026-09-01T00:00:00.000Z',
        updatedAt: '2026-10-01T00:00:00.000Z',
        deletedAt: '2026-10-01T00:00:00.000Z',
      },
      {
        id: 'sem-active',
        name: '2026秋季',
        startDate: '2026-09-07',
        totalWeeks: 16,
        isCurrent: true,
        createdAt: '2026-09-01T00:00:00.000Z',
        updatedAt: '2026-09-01T00:00:00.000Z',
        deletedAt: null,
      },
    ];
    db.courses = [
      {
        id: 'course-in-deleted-sem',
        name: '旧学期线性代数',
        semesterId: 'sem-deleted',
        color: '#2563eb',
        schedule: [{ id: 'sch-del-1', dayOfWeek: 1, startWeek: 1, endWeek: 16, weekType: 'all', startTime: '08:00', endTime: '09:40' }],
        createdAt: '2026-09-01T00:00:00.000Z',
        updatedAt: '2026-09-01T00:00:00.000Z',
        deletedAt: null,
      },
      {
        id: 'course-default-sem',
        name: '高等数学A',
        semesterId: '',
        color: '#16a34a',
        schedule: [{ id: 'sch-act-1', dayOfWeek: 1, startWeek: 1, endWeek: 16, weekType: 'all', startTime: '10:00', endTime: '11:40' }],
        createdAt: '2026-09-01T00:00:00.000Z',
        updatedAt: '2026-09-01T00:00:00.000Z',
        deletedAt: null,
      },
    ];
    // 2026-09-07 is Monday week 1; whole-day cancel overridden by exact slot modify keeping same date
    db.courseExceptions = [
      {
        id: 'ex-whole-day-cancel',
        courseId: 'course-default-sem',
        originalDate: '2026-09-07',
        type: 'cancel',
        createdAt: '2026-09-06T08:00:00.000Z',
        updatedAt: '2026-09-06T08:00:00.000Z',
      },
      {
        id: 'ex-exact-keep',
        courseId: 'course-default-sem',
        originalDate: '2026-09-07',
        originalStartTime: '10:00',
        type: 'modify',
        newDate: '2026-09-07',
        newStartTime: '10:15',
        newEndTime: '11:55',
        createdAt: '2026-09-06T09:00:00.000Z',
        updatedAt: '2026-09-06T09:00:00.000Z',
      },
    ];
    db.tasks = [
      ...db.tasks,
      {
        id: 'task-span-interval',
        title: '跨周系统架构精读',
        status: 'todo',
        scene: 'study',
        quadrant: 'q2',
        isDailyPlan: false,
        timeSpent: 0,
        dateMode: 'range',
        planDate: '2026-10-01',
        startDate: '2026-10-01',
        endDate: '2026-10-20',
        createdAt: '2026-10-01T00:00:00.000Z',
        updatedAt: '2026-10-01T00:00:00.000Z',
      },
    ];
    db.weeklyReviews = [
      {
        id: 'wr-span-1',
        startDate: '2026-10-05',
        endDate: '2026-10-11',
        content: '本周深度复盘：系统架构拆解',
        createdAt: '2026-10-11T10:00:00.000Z',
        updatedAt: '2026-10-11T10:00:00.000Z',
        deletedAt: null,
      },
    ];
    db.reflectionLetters = [
      {
        id: 'rl-span-1',
        weekStart: '2026-10-05',
        weekEnd: '2026-10-11',
        generatedAt: '2026-10-11T12:00:00.000Z',
        observations: [
          { dimension: 'task', text: '系统架构整理进度稳定', dataStatus: 'sufficient', evidence: [] },
        ],
        suggestedAction: { title: '继续巩固系统架构笔记', status: 'suggested' },
        encouragement: '稳步推进',
        privacyLevel: 'S1-local',
        derivedFrom: ['tasks'],
        createdAt: '2026-10-11T12:00:00.000Z',
        updatedAt: '2026-10-11T12:00:00.000Z',
        deletedAt: null,
      },
    ];

    const bus = createAgentToolRegistry(createReadTools({ getSnapshot: () => db, ftsRepo: null }));

    const archivedHabits = await bus.executeToolCall(
      { id: 'hab-arch-q', name: 'records.query', args: { collection: 'habits', status: 'archived' } },
      makeContext(),
    );
    expect(archivedHabits.kind).toBe('ok');
    if (archivedHabits.kind === 'ok') {
      const ids = (archivedHabits.data as { items: Array<{ id: string }> }).items.map((x) => x.id);
      expect(ids).toEqual(['hab-arch-live', 'hab-arch-deleted']);
    }

    const coursesNoRange = await bus.executeToolCall(
      { id: 'course-no-range', name: 'records.query', args: { collection: 'courses' } },
      makeContext(),
    );
    expect(coursesNoRange.kind).toBe('ok');
    if (coursesNoRange.kind === 'ok') {
      const ids = (coursesNoRange.data as { items: Array<{ id: string }> }).items.map((x) => x.id);
      expect(ids).toEqual(['course-default-sem']);
    }

    const coursesExactOverride = await bus.executeToolCall(
      {
        id: 'course-exact-override',
        name: 'records.query',
        args: { collection: 'courses', dateRange: { end: '2026-09-07' } },
      },
      makeContext(),
    );
    expect(coursesExactOverride.kind).toBe('ok');
    if (coursesExactOverride.kind === 'ok') {
      const ids = (coursesExactOverride.data as { items: Array<{ id: string }> }).items.map((x) => x.id);
      expect(ids).toEqual(['course-default-sem']);
    }

    const intervalSearch = await bus.executeToolCall(
      {
        id: 'fts-interval-overlap',
        name: 'records.search_fulltext',
        args: {
          query: '系统架构',
          startDate: '2026-10-08',
          endDate: '2026-10-09',
        },
      },
      makeContext(),
    );
    expect(intervalSearch.kind).toBe('ok');
    if (intervalSearch.kind === 'ok') {
      const results = (intervalSearch.data as { results: Array<{ recordKey: string }> }).results;
      const recordKeys = results.map((x) => x.recordKey);
      expect(recordKeys).toContain('task:task-span-interval');
      expect(recordKeys).toContain('weeklyReview:wr-span-1');
      expect(recordKeys).toContain('reflectionLetter:rl-span-1');
    }
  });

  it('excludes user-deleted (archivedAt) conversations from chat.search_history results', async () => {
    const db = buildSampleSnapshot();
    db.aiChatSessions = [
      {
        id: 'sess-active',
        title: '活跃复盘会话',
        source: 'drawer',
        createdAt: '2026-10-17T08:00:00.000Z',
        updatedAt: '2026-10-17T09:00:00.000Z',
        archivedAt: null,
      },
      {
        id: 'sess-deleted',
        title: '用户已删除会话',
        source: 'drawer',
        createdAt: '2026-10-16T08:00:00.000Z',
        updatedAt: '2026-10-16T09:00:00.000Z',
        archivedAt: '2026-10-16T10:00:00.000Z',
      },
    ];
    db.aiChatMessages = [
      {
        id: 'msg-active-1',
        sessionId: 'sess-active',
        role: 'user',
        createdAt: '2026-10-17T08:10:00.000Z',
        status: 'complete',
        text: '复盘下量子力学笔记进度',
        blocks: [{ kind: 'text', text: '复盘下量子力学笔记进度' }],
      },
      {
        id: 'msg-deleted-1',
        sessionId: 'sess-deleted',
        role: 'user',
        createdAt: '2026-10-16T08:10:00.000Z',
        status: 'complete',
        text: '量子力学私密草稿',
        blocks: [{ kind: 'text', text: '量子力学私密草稿' }],
      },
    ];

    const bus = createAgentToolRegistry(createReadTools({ getSnapshot: () => db, ftsRepo: null }));
    const res = await bus.executeToolCall(
      { id: 'chat-search-archived', name: 'chat.search_history', args: { query: '量子力学' } },
      makeContext({ sessionId: 'sess-other' }),
    );
    expect(res.kind).toBe('ok');
    if (res.kind === 'ok') {
      const items = (res.data as { items: Array<{ id: string; sessionId: string }> }).items;
      expect(items.map((h) => h.id)).toEqual(['msg-active-1']);
      expect(items.map((h) => h.sessionId)).toEqual(['sess-active']);
    }
  });
});
