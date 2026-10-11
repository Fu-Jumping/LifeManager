// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { DBData, ReflectionLetter } from '../types';
import { buildWeeklyReflectionPack } from './weeklyReflectionPack';

const WEEK_START = '2026-03-09';
const WEEK_END = '2026-03-15';

const createBaseSnapshot = (): DBData => ({
  tasks: [],
  habits: [],
  habitRecords: [],
  focusLogs: [],
  countdowns: [],
  journals: {},
  courses: [],
  courseExceptions: [],
  semesters: [],
  weeklyReviews: [],
  sleepRecords: [],
  dietRecords: [],
  waterRecords: [],
});

describe('weekly reflection pack', () => {
  it('aggregates focus minutes, habit check-ins and journal metadata for the week', () => {
    const snapshot: DBData = {
      ...createBaseSnapshot(),
      focusLogs: [
        {
          id: 'focus-1',
          date: '2026-03-10',
          startTime: '09:00',
          endTime: '10:30',
          duration: 90,
          tag: '学习',
        },
        {
          id: 'focus-2',
          date: '2026-03-11',
          startTime: '14:00',
          endTime: '15:00',
          duration: 60,
          tag: '学习',
        },
        {
          id: 'focus-out',
          date: '2026-03-20',
          startTime: '09:00',
          endTime: '10:00',
          duration: 60,
          tag: '学习',
        },
      ],
      habitRecords: [
        {
          id: 'habit-1',
          habitId: 'habit-a',
          date: '2026-03-10',
          value: 1,
          completed: true,
        },
        {
          id: 'habit-2',
          habitId: 'habit-a',
          date: '2026-03-11',
          value: 1,
          completed: true,
        },
        {
          id: 'habit-out',
          habitId: 'habit-a',
          date: '2026-03-01',
          value: 1,
          completed: true,
        },
      ],
      journals: {
        '2026-03-10': {
          date: '2026-03-10',
          lifeLog: '今天状态不错，完成了大部分计划。',
          updatedAt: '2026-03-10T22:00:00.000Z',
        },
        '2026-03-11': {
          date: '2026-03-11',
          lifeLog: '有点累，但坚持记完了这一天的安排。',
          updatedAt: '2026-03-11T22:00:00.000Z',
        },
      },
    };

    const pack = buildWeeklyReflectionPack(snapshot, { weekStart: WEEK_START, weekEnd: WEEK_END });

    expect(pack.focusSummary).toContain('150 分钟');
    expect(pack.focusSummary).toContain('覆盖 2 天');
    expect(pack.habitSummary).toContain('打卡 2 次');
    expect(pack.journalMeta.count).toBe(2);
    expect(pack.journalMeta.entries[0]).toMatchObject({ date: '2026-03-10', length: 16 });
    expect(pack.coverage.focus).toBeCloseTo(2 / 7, 2);
    expect(pack.coverage.journal).toBeCloseTo(2 / 7, 2);
    expect(pack.coverage.habit).toBeCloseTo(2 / 7, 2);
    expect(pack.derivedFrom).toContain('focusLogs');
    expect(pack.derivedFrom).toContain('journals');
    expect(pack.lastWeek).toBeNull();
  });

  it('keeps journal content out of the pack unless excerpts are explicitly requested', () => {
    const snapshot: DBData = {
      ...createBaseSnapshot(),
      journals: {
        '2026-03-10': {
          date: '2026-03-10',
          lifeLog: '这是一段不应该默认外发的日记正文。',
          updatedAt: '2026-03-10T22:00:00.000Z',
        },
      },
    };

    const defaultPack = buildWeeklyReflectionPack(snapshot, {
      weekStart: WEEK_START,
      weekEnd: WEEK_END,
    });
    const explicitPack = buildWeeklyReflectionPack(snapshot, {
      weekStart: WEEK_START,
      weekEnd: WEEK_END,
      includeJournalExcerpts: true,
    });

    expect(defaultPack.journalMeta.entries[0].excerpt).toBeUndefined();
    expect(JSON.stringify(defaultPack)).not.toContain('不应该默认外发');
    expect(explicitPack.journalMeta.entries[0].excerpt).toBe('这是一段不应该默认外发的日记正文。');
  });

  it('resolves last week letter and its confirmed task status', () => {
    const lastLetter: ReflectionLetter = {
      id: 'letter-prev',
      weekStart: '2026-03-02',
      weekEnd: '2026-03-08',
      generatedAt: '2026-03-08T20:00:00.000Z',
      observations: [],
      suggestedAction: {
        title: '上周尝试 23:30 前入睡',
        status: 'confirmed',
        confirmedTaskId: 'task-42',
      },
      encouragement: '加油',
      privacyLevel: 'S1-local',
      derivedFrom: [],
      createdAt: '2026-03-08T20:00:00.000Z',
      updatedAt: '2026-03-08T20:00:00.000Z',
      deletedAt: null,
    };
    const snapshot: DBData = {
      ...createBaseSnapshot(),
      reflectionLetters: [
        lastLetter,
        { ...lastLetter, id: 'letter-older', weekStart: '2026-02-23', weekEnd: '2026-03-01' },
      ],
      tasks: [
        {
          id: 'task-42',
          title: '上周尝试 23:30 前入睡',
          status: 'completed',
          isDailyPlan: false,
          timeSpent: 0,
          createdAt: '2026-03-08T20:00:00.000Z',
          updatedAt: '2026-03-12T10:00:00.000Z',
        },
      ],
    };

    const pack = buildWeeklyReflectionPack(snapshot, { weekStart: WEEK_START, weekEnd: WEEK_END });

    expect(pack.lastWeek).toMatchObject({
      letterId: 'letter-prev',
      actionTitle: '上周尝试 23:30 前入睡',
      actionStatus: 'confirmed',
      confirmedTaskId: 'task-42',
      taskStatus: 'completed',
      audit: {
        total: 1,
        confirmedCount: 1,
        completedCount: 1,
        notDoneItems: [],
        aiUndoneItems: [],
      },
    });
  });

  it('reports missing task status when the last week action was never confirmed', () => {
    const lastLetter: ReflectionLetter = {
      id: 'letter-prev',
      weekStart: '2026-03-02',
      weekEnd: '2026-03-08',
      generatedAt: '2026-03-08T20:00:00.000Z',
      observations: [],
      suggestedAction: { title: '上周建议', status: 'rejected' },
      encouragement: '加油',
      privacyLevel: 'S1-local',
      derivedFrom: [],
      createdAt: '2026-03-08T20:00:00.000Z',
      updatedAt: '2026-03-08T20:00:00.000Z',
      deletedAt: null,
    };
    const snapshot: DBData = {
      ...createBaseSnapshot(),
      reflectionLetters: [lastLetter],
    };

    const pack = buildWeeklyReflectionPack(snapshot, { weekStart: WEEK_START, weekEnd: WEEK_END });

    expect(pack.lastWeek).toMatchObject({
      letterId: 'letter-prev',
      taskStatus: 'missing',
      audit: {
        total: 1,
        confirmedCount: 0,
        completedCount: 0,
        notDoneItems: ['上周建议'],
        aiUndoneItems: [],
      },
    });
  });

  it('audits a confirmed but unfinished action as not done', () => {
    const lastLetter: ReflectionLetter = {
      id: 'letter-prev',
      weekStart: '2026-03-02',
      weekEnd: '2026-03-08',
      generatedAt: '2026-03-08T20:00:00.000Z',
      observations: [],
      suggestedAction: {
        title: '上周行动',
        status: 'rewritten',
        confirmedTaskId: 'task-42',
        rewrittenTitle: '改写后的行动',
      },
      encouragement: '加油',
      privacyLevel: 'S1-local',
      derivedFrom: [],
      createdAt: '2026-03-08T20:00:00.000Z',
      updatedAt: '2026-03-08T20:00:00.000Z',
      deletedAt: null,
    };
    const snapshot: DBData = {
      ...createBaseSnapshot(),
      reflectionLetters: [lastLetter],
      tasks: [
        {
          id: 'task-42',
          title: '改写后的行动',
          status: 'todo',
          isDailyPlan: false,
          timeSpent: 0,
          createdAt: '2026-03-08T20:00:00.000Z',
          updatedAt: '2026-03-09T10:00:00.000Z',
        },
      ],
    };

    const pack = buildWeeklyReflectionPack(snapshot, { weekStart: WEEK_START, weekEnd: WEEK_END });

    expect(pack.lastWeek).toMatchObject({
      taskStatus: 'open',
      audit: {
        total: 1,
        confirmedCount: 1,
        completedCount: 0,
        notDoneItems: ['改写后的行动'],
        aiUndoneItems: [],
      },
    });
  });

  it('attributes a missing confirmed task to an undone AI write instead of user inaction', () => {
    const lastLetter: ReflectionLetter = {
      id: 'letter-prev',
      weekStart: '2026-03-02',
      weekEnd: '2026-03-08',
      generatedAt: '2026-03-08T20:00:00.000Z',
      observations: [],
      suggestedAction: {
        title: '上周行动',
        status: 'confirmed',
        confirmedTaskId: 'task-ai-created',
      },
      encouragement: '加油',
      privacyLevel: 'S1-local',
      derivedFrom: [],
      createdAt: '2026-03-08T20:00:00.000Z',
      updatedAt: '2026-03-08T20:00:00.000Z',
      deletedAt: null,
    };
    const snapshot: DBData = {
      ...createBaseSnapshot(),
      reflectionLetters: [lastLetter],
      aiActionExecutions: [
        {
          id: 'execution-1',
          proposalId: 'proposal-1',
          executedAt: '2026-03-08T21:00:00.000Z',
          executor: 'user-confirmed',
          commandName: 'task.create',
          resultSummary: '已创建任务「上周行动」',
          undoAvailable: true,
          undoPayload: { kind: 'create-rollback', domain: 'task', recordId: 'task-ai-created' },
          undoneAt: '2026-03-10T09:00:00.000Z',
        },
      ],
    };

    const pack = buildWeeklyReflectionPack(snapshot, { weekStart: WEEK_START, weekEnd: WEEK_END });

    expect(pack.lastWeek).toMatchObject({
      taskStatus: 'missing',
      audit: {
        total: 1,
        confirmedCount: 1,
        completedCount: 0,
        notDoneItems: [],
        aiUndoneItems: ['上周行动'],
      },
    });
  });

  it('ignores deleted letters when resolving last week', () => {
    const lastLetter: ReflectionLetter = {
      id: 'letter-prev',
      weekStart: '2026-03-02',
      weekEnd: '2026-03-08',
      generatedAt: '2026-03-08T20:00:00.000Z',
      observations: [],
      suggestedAction: { title: '上周建议', status: 'suggested' },
      encouragement: '加油',
      privacyLevel: 'S1-local',
      derivedFrom: [],
      createdAt: '2026-03-08T20:00:00.000Z',
      updatedAt: '2026-03-08T20:00:00.000Z',
      deletedAt: '2026-03-09T00:00:00.000Z',
    };
    const snapshot: DBData = {
      ...createBaseSnapshot(),
      reflectionLetters: [lastLetter],
    };

    const pack = buildWeeklyReflectionPack(snapshot, { weekStart: WEEK_START, weekEnd: WEEK_END });

    expect(pack.lastWeek).toBeNull();
  });

  it('supports rolling 7-day windows and excludes overlapping recent letters from reconciliation', () => {
    const rollingPack = buildWeeklyReflectionPack(createBaseSnapshot(), {
      weekStart: '2026-03-10',
      weekEnd: '2026-03-16',
    });
    expect(rollingPack.weekStart).toBe('2026-03-10');
    expect(rollingPack.weekEnd).toBe('2026-03-16');

    // 滚动节奏下，窗口与本次重叠（03-06 ~ 03-12）的近期信不能当对账对象；
    // 上一个不重叠窗口（02-27 ~ 03-04）的信才是上一份复盘。
    const overlappingLetter: ReflectionLetter = {
      id: 'letter-overlap',
      weekStart: '2026-03-06',
      weekEnd: '2026-03-12',
      generatedAt: '2026-03-12T20:00:00.000Z',
      observations: [],
      suggestedAction: { title: '重叠窗口的行动', status: 'suggested' },
      encouragement: '加油',
      privacyLevel: 'S1-local',
      derivedFrom: [],
      createdAt: '2026-03-12T20:00:00.000Z',
      updatedAt: '2026-03-12T20:00:00.000Z',
      deletedAt: null,
    };
    const previousLetter: ReflectionLetter = {
      ...overlappingLetter,
      id: 'letter-previous',
      weekStart: '2026-02-27',
      weekEnd: '2026-03-04',
      generatedAt: '2026-03-04T20:00:00.000Z',
      createdAt: '2026-03-04T20:00:00.000Z',
      updatedAt: '2026-03-04T20:00:00.000Z',
    };
    const snapshot: DBData = {
      ...createBaseSnapshot(),
      reflectionLetters: [overlappingLetter, previousLetter],
    };

    const pack = buildWeeklyReflectionPack(snapshot, { weekStart: '2026-03-12', weekEnd: '2026-03-18' });

    expect(pack.lastWeek).toMatchObject({
      letterId: 'letter-previous',
      actionTitle: '重叠窗口的行动',
    });
  });

  it('keeps legacy natural-week letters as valid reconciliation anchors', () => {
    const legacyLetter: ReflectionLetter = {
      id: 'letter-legacy',
      weekStart: '2026-03-02',
      weekEnd: '2026-03-08',
      generatedAt: '2026-03-08T20:00:00.000Z',
      observations: [],
      suggestedAction: { title: '自然周行动', status: 'suggested' },
      encouragement: '加油',
      privacyLevel: 'S1-local',
      derivedFrom: [],
      createdAt: '2026-03-08T20:00:00.000Z',
      updatedAt: '2026-03-08T20:00:00.000Z',
      deletedAt: null,
    };
    const snapshot: DBData = {
      ...createBaseSnapshot(),
      reflectionLetters: [legacyLetter],
    };

    // 滚动窗口（03-10 起）下，自然周历史信（止于 03-08）仍是合法对账锚点。
    const pack = buildWeeklyReflectionPack(snapshot, { weekStart: '2026-03-10', weekEnd: '2026-03-16' });

    expect(pack.lastWeek).toMatchObject({
      letterId: 'letter-legacy',
      actionTitle: '自然周行动',
    });
  });
});
