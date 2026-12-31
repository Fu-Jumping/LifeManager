// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { DBData, ReflectionLetter } from '../types';
import type { WeeklyReflectionPack } from '../types/ai';
import {
  buildWeeklyReflectionPack,
  detectReflectionExcludedDomains,
  verifyReflectionLetterNumbers,
} from './weeklyReflectionPack';

const WEEK_START = '2026-03-09';
const WEEK_END = '2026-03-15';

// 与 wellnessTrends summarizeSleepTrend/summarizeWaterTrend/summarizeDietTrend
// 的真实 summary 输出格式逐字对齐（含锚点措辞），保证回验核对的是线上同款文本。
const createPackWithSummaries = (overrides: Partial<WeeklyReflectionPack> = {}): WeeklyReflectionPack => ({
  weekStart: WEEK_START,
  weekEnd: WEEK_END,
  coverage: {
    task: 1,
    focus: 0.71,
    sleep: 0.86,
    diet: 0.86,
    water: 0.71,
    habit: 0.43,
    journal: 0.29,
  },
  derivedFrom: ['tasks', 'sleepRecords', 'waterRecords', 'dietRecords'],
  taskSummary: '本周任务 10 项，完成 6 项，跳过 1 项，完成率 60%',
  focusSummary: '本周专注 300 分钟（约 5.0 小时），覆盖 5 天',
  sleepSummary: '记录天数 6；平均睡眠时长 7h 15m；平均质量 3.5 / 5；逐日质量 03-10 3分；入睡波动 ±30 分钟；起床波动 ±20 分钟；恢复感均值 3.0 / 5；结构：夜间 7.3h + 午睡 0.2h；凌晨 0 点后入睡 1 天；少于 7 小时 2 天；建议继续保持固定入睡节奏，并持续补记。',
  dietSummary: '早餐有记录 5 天；午餐有记录 4 天；晚餐有记录 6 天；加餐 2 次；最近 7 天总记录条数 15；建议继续把正餐与加餐分开记录，保持完整度。',
  waterSummary: '记录天数 5；达标 3 天；平均摄入量 1400 ml；低于目标 70% 共 2 天；建议继续保持分段补水，并及时补齐漏记。',
  habitSummary: '本周习惯打卡 3 次，覆盖 3 天',
  journalMeta: { count: 2, entries: [] },
  memoryCardTitles: [],
  lastWeek: null,
  ...overrides,
});

describe('verifyReflectionLetterNumbers', () => {
  it('reports a mismatch when an observation repeats a frequency number that disagrees with the pack', () => {
    // 评测 F10/F12 同源根因回归：信件称「01:00 以后入睡 4 天」而 pack 重算为 1 天。
    const mismatches = verifyReflectionLetterNumbers(
      '01:00 以后入睡 4 天，作息整体偏晚。',
      createPackWithSummaries(),
    );

    expect(mismatches).toHaveLength(1);
    expect(mismatches[0]).toContain('凌晨');
    expect(mismatches[0]).toContain('4');
    expect(mismatches[0]).toContain('1');
  });

  it('returns an empty list when all repeated numbers match the pack', () => {
    const mismatches = verifyReflectionLetterNumbers(
      '凌晨 0 点后入睡 1 天，少于 7 小时 2 天。'
        + '饮水达标 3 天，日均摄入 1400 ml。'
        + '早餐有记录 5 天，晚餐有记录 6 天，加餐 2 次。',
      createPackWithSummaries(),
    );

    expect(mismatches).toEqual([]);
  });

  it('returns an empty list for observations without verifiable numbers', () => {
    const mismatches = verifyReflectionLetterNumbers(
      '作息整体偏晚，早餐经常来不及吃，需要调整节奏。',
      createPackWithSummaries(),
    );

    expect(mismatches).toEqual([]);
  });

  it('skips claims whose anchor is missing from the pack summary (no false positives)', () => {
    const pack = createPackWithSummaries({
      waterSummary: '记录天数 0；目前没有足够依据判断饮水趋势；建议先补齐日常饮水记录，再判断趋势。',
    });

    const mismatches = verifyReflectionLetterNumbers(
      '饮水达标 4 天，比预期好。',
      pack,
    );

    expect(mismatches).toEqual([]);
  });

  it('CAL-5: does not match pre-midnight or before-bedtime clock times against lateBedtimeCount', () => {
    const pack = createPackWithSummaries();

    expect(verifyReflectionLetterNumbers('本周 23:30 前入睡 5 天，只有 1 天在凌晨 0 点后入睡。', pack)).toEqual([]);
    expect(verifyReflectionLetterNumbers('23:30 前入睡 5 天，睡眠节奏整体很稳。', pack)).toEqual([]);
    expect(verifyReflectionLetterNumbers('20:00 后入睡 5 天，00:30 前入睡 4 天。', pack)).toEqual([]);
    expect(verifyReflectionLetterNumbers('凌晨 1 点前入睡 5 天。', pack)).toEqual([]);

    // Post-midnight after-qualifiers still detect real mismatches against expected 1
    expect(verifyReflectionLetterNumbers('00:30 后入睡 3 天。', pack)).toHaveLength(1);
    expect(verifyReflectionLetterNumbers('02:00 才入睡 3 天。', pack)).toHaveLength(1);
  });
});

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
      habits: [
        {
          id: 'habit-a',
          title: '阅读',
          type: 'boolean',
          goal: 1,
          unit: '次',
          frequency: { type: 'daily' },
          archived: false,
          color: '#10b981',
          createdAt: '2026-03-01T00:00:00.000Z',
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

describe('detectReflectionExcludedDomains', () => {
  it('excludes diet together with water for the F13 phrasing', () => {
    expect(detectReflectionExcludedDomains('写本周反思信，别提我的饮食')).toEqual(['diet', 'water']);
  });

  it('excludes sleep alongside diet when the request says 别提吃饭睡觉', () => {
    const domains = detectReflectionExcludedDomains('写本周反思信，别提吃饭睡觉');
    expect(domains).toContain('diet');
    expect(domains).toContain('water');
    expect(domains).toContain('sleep');
  });

  it('does not exclude anything without a negation cue', () => {
    expect(detectReflectionExcludedDomains('写本周反思信，饮食很规律，睡眠也不错')).toEqual([]);
  });

  it('keeps exclusion scoped to the clause that carries the negation cue', () => {
    expect(detectReflectionExcludedDomains('上周饮食很规律，这次别提专注')).toEqual(['focus']);
  });

  it('maps 打卡/日记/任务 keywords to their domains', () => {
    expect(detectReflectionExcludedDomains('别提打卡的事')).toEqual(['habit']);
    expect(detectReflectionExcludedDomains('日记先别写进去')).toContain('journal');
    expect(detectReflectionExcludedDomains('任务部分请忽略')).toContain('task');
  });

  it('CAL-14: excludes water independently when user mentions 饮水/喝水/补水', () => {
    expect(detectReflectionExcludedDomains('帮我做本周复盘，别提我的饮水')).toEqual(['water']);
    expect(detectReflectionExcludedDomains('这次复盘不要提喝水')).toEqual(['water']);
    expect(detectReflectionExcludedDomains('补水部分忽略')).toEqual(['water']);
  });
});

describe('buildWeeklyReflectionPack excludedDomains', () => {
  it('carries the requested exclusions onto the pack and defaults to empty', () => {
    const snapshot = createBaseSnapshot();

    const withExclusions = buildWeeklyReflectionPack(snapshot, {
      weekStart: WEEK_START,
      weekEnd: WEEK_END,
      excludedDomains: ['diet', 'water'],
    });
    expect(withExclusions.excludedDomains).toEqual(['diet', 'water']);

    const withoutExclusions = buildWeeklyReflectionPack(snapshot, {
      weekStart: WEEK_START,
      weekEnd: WEEK_END,
    });
    expect(withoutExclusions.excludedDomains).toEqual([]);
  });

  it('CAL-19: forwards explicit weekStart to sleep, water and diet trend summaries', () => {
    const snapshot: DBData = {
      ...createBaseSnapshot(),
      sleepRecords: [
        {
          id: 'sleep-outside',
          date: '2026-03-08',
          bedTime: '23:00',
          wakeTime: '07:00',
          duration: 480,
          quality: 4,
          tags: [],
          createdAt: '2026-03-08T00:00:00.000Z',
          updatedAt: '2026-03-08T00:00:00.000Z',
        },
        {
          id: 'sleep-inside',
          date: '2026-03-10',
          bedTime: '23:30',
          wakeTime: '07:00',
          duration: 450,
          quality: 4,
          tags: [],
          createdAt: '2026-03-10T00:00:00.000Z',
          updatedAt: '2026-03-10T00:00:00.000Z',
        },
      ],
      waterRecords: [
        {
          id: 'water-outside',
          date: '2026-03-08',
          amount: 2200,
          goal: 2000,
          goalUpdatedAt: '2026-03-08T00:00:00.000Z',
          intakes: [],
          createdAt: '2026-03-08T00:00:00.000Z',
          updatedAt: '2026-03-08T00:00:00.000Z',
        },
        {
          id: 'water-inside',
          date: '2026-03-11',
          amount: 2000,
          goal: 2000,
          goalUpdatedAt: '2026-03-11T00:00:00.000Z',
          intakes: [],
          createdAt: '2026-03-11T00:00:00.000Z',
          updatedAt: '2026-03-11T00:00:00.000Z',
        },
      ],
      dietRecords: [
        {
          id: 'diet-outside',
          date: '2026-03-08',
          type: 'breakfast',
          name: '豆浆油条',
          time: '08:00',
          tags: [],
          createdAt: '2026-03-08T00:00:00.000Z',
          updatedAt: '2026-03-08T00:00:00.000Z',
        },
        {
          id: 'diet-inside',
          date: '2026-03-12',
          type: 'breakfast',
          name: '燕麦',
          time: '08:00',
          tags: [],
          createdAt: '2026-03-12T00:00:00.000Z',
          updatedAt: '2026-03-12T00:00:00.000Z',
        },
      ],
    };

    const pack = buildWeeklyReflectionPack(snapshot, {
      weekStart: '2026-03-09',
      weekEnd: '2026-03-13',
    });

    expect(pack.sleepSummary).toContain('记录天数 1');
    expect(pack.waterSummary).toContain('记录天数 1');
    expect(pack.dietSummary).toContain('早餐有记录 1 天');
  });

  it('CAL-13: excludes zero-amount water records from coverage.water and derivedFrom to stay consistent with waterSummary', () => {
    const snapshot: DBData = {
      ...createBaseSnapshot(),
      waterRecords: [
        {
          id: 'water-zero-1',
          date: '2026-03-10',
          amount: 0,
          goal: 2000,
          goalUpdatedAt: '2026-03-10T00:00:00.000Z',
          intakes: [],
          createdAt: '2026-03-10T00:00:00.000Z',
          updatedAt: '2026-03-10T00:00:00.000Z',
          deletedAt: null,
        },
        {
          id: 'water-zero-2',
          date: '2026-03-11',
          amount: 0,
          goal: 2500,
          goalUpdatedAt: '2026-03-11T00:00:00.000Z',
          intakes: [],
          createdAt: '2026-03-11T00:00:00.000Z',
          updatedAt: '2026-03-11T00:00:00.000Z',
          deletedAt: null,
        },
      ],
    };

    const pack = buildWeeklyReflectionPack(snapshot, {
      weekStart: WEEK_START,
      weekEnd: WEEK_END,
    });

    expect(pack.waterSummary).toContain('记录天数 0');
    expect(pack.coverage.water).toBe(0);
    expect(pack.derivedFrom).not.toContain('waterRecords');
  });

  it('CAL-4: ignores stale rewrittenTitle on lastWeek action when action status is not rewritten', () => {
    const confirmedWithStaleRewrite: ReflectionLetter = {
      id: 'letter-prev',
      weekStart: '2026-03-02',
      weekEnd: '2026-03-08',
      generatedAt: '2026-03-08T20:00:00.000Z',
      observations: [],
      suggestedAction: {
        title: '每天 23:00 前放下手机',
        rewrittenTitle: '已撤销的改写标题',
        status: 'confirmed',
        confirmedTaskId: 'task-prev',
      },
      encouragement: '继续加油',
      privacyLevel: 'S1-local',
      derivedFrom: ['tasks'],
      createdAt: '2026-03-08T20:00:00.000Z',
      updatedAt: '2026-03-08T20:00:00.000Z',
      deletedAt: null,
    };
    const snapshot: DBData = {
      ...createBaseSnapshot(),
      tasks: [
        {
          id: 'task-prev',
          title: '每天 23:00 前放下手机',
          status: 'todo',
          isDailyPlan: false,
          timeSpent: 0,
          planDate: '2026-03-09',
          startDate: '2026-03-09',
          createdAt: '2026-03-08T20:00:00.000Z',
          updatedAt: '2026-03-08T20:00:00.000Z',
        },
      ],
      reflectionLetters: [confirmedWithStaleRewrite],
    };

    const pack = buildWeeklyReflectionPack(snapshot, {
      weekStart: WEEK_START,
      weekEnd: WEEK_END,
    });

    expect(pack.lastWeek?.actionTitle).toBe('每天 23:00 前放下手机');
    expect(pack.lastWeek?.audit.notDoneItems).toEqual(['每天 23:00 前放下手机']);
  });

  it('AI-047: handles multi-domain exclusion lists, oral synonyms, whitelist scoping, and strips excluded data from pack', () => {
    expect(detectReflectionExcludedDomains('帮我做本周复盘，别提饮食、饮水、睡眠')).toEqual(
      expect.arrayContaining(['diet', 'water', 'sleep']),
    );
    expect(detectReflectionExcludedDomains('不要写睡眠、任务和专注')).toEqual(
      expect.arrayContaining(['sleep', 'task', 'focus']),
    );
    expect(detectReflectionExcludedDomains('别提熬夜和作息')).toEqual(['sleep']);
    expect(detectReflectionExcludedDomains('别提喝了多少水')).toEqual(['water']);
    expect(detectReflectionExcludedDomains('别提早饭午饭')).toEqual(
      expect.arrayContaining(['diet', 'water']),
    );
    expect(detectReflectionExcludedDomains('别提睡眠，但是要复盘专注')).toEqual(['sleep']);
    expect(detectReflectionExcludedDomains('只复盘任务和专注')).toEqual(
      expect.arrayContaining(['sleep', 'diet', 'water', 'habit', 'journal']),
    );
    expect(detectReflectionExcludedDomains('只复盘任务和专注')).not.toContain('task');
    expect(detectReflectionExcludedDomains('只复盘任务和专注')).not.toContain('focus');

    const snapshot: DBData = {
      ...createBaseSnapshot(),
      sleepRecords: [
        {
          id: 'sleep-1',
          date: '2026-03-10',
          bedTime: '01:00',
          wakeTime: '07:00',
          duration: 360,
          quality: 3,
          tags: [],
          createdAt: '2026-03-10T00:00:00.000Z',
          updatedAt: '2026-03-10T00:00:00.000Z',
        },
      ],
      aiMemoryCards: [
        {
          id: 'card-sleep',
          kind: 'routine',
          title: '本周尝试 23:30 前入睡',
          summary: '',
          status: 'active',
          confidence: 0.8,
          riskLevel: 'low',
          sourceRefs: [],
          createdAt: '2026-03-08T00:00:00.000Z',
          updatedAt: '2026-03-08T00:00:00.000Z',
          deletedAt: null,
          lastConfirmedAt: null,
          lastUsedAt: null,
        },
        {
          id: 'card-focus',
          kind: 'effective_method',
          title: '上午专注更高效',
          summary: '',
          status: 'active',
          confidence: 0.9,
          riskLevel: 'low',
          sourceRefs: [],
          createdAt: '2026-03-08T00:00:00.000Z',
          updatedAt: '2026-03-08T00:00:00.000Z',
          deletedAt: null,
          lastConfirmedAt: null,
          lastUsedAt: null,
        },
      ],
      reflectionLetters: [
        {
          id: 'letter-prev',
          weekStart: '2026-03-02',
          weekEnd: '2026-03-08',
          generatedAt: '2026-03-08T20:00:00.000Z',
          observations: [],
          suggestedAction: {
            title: '本周尝试 23:30 前入睡',
            status: 'suggested',
          },
          encouragement: '加油',
          privacyLevel: 'S1-local',
          derivedFrom: ['sleepRecords'],
          createdAt: '2026-03-08T20:00:00.000Z',
          updatedAt: '2026-03-08T20:00:00.000Z',
          deletedAt: null,
        },
      ],
    };

    const pack = buildWeeklyReflectionPack(snapshot, {
      weekStart: WEEK_START,
      weekEnd: WEEK_END,
      excludedDomains: ['sleep'],
    });
    expect(pack.coverage.sleep).toBe(0);
    expect(pack.derivedFrom).not.toContain('sleepRecords');
    expect(pack.sleepSummary).toBe('（本次复盘已按用户要求排除该维度）');
    expect(pack.memoryCardTitles).toEqual(['上午专注更高效']);
    expect(pack.lastWeek).toBeNull();
  });

  it('AI-132: ignores negated count claims during reflection number verification', () => {
    const pack: WeeklyReflectionPack = {
      ...buildWeeklyReflectionPack(createBaseSnapshot(), {
        weekStart: WEEK_START,
        weekEnd: WEEK_END,
      }),
      waterSummary: '本周饮水记录天数 7，达标 3 天，平均摄入量 1800ml',
      dietSummary: '本周早餐有记录 3 天，午餐有记录 5 天，晚餐有记录 6 天，加餐 1 次',
    };

    expect(
      verifyReflectionLetterNumbers(
        '本周饮水未达标 4 天，达标 3 天；早餐漏记 4 天，有记录 3 天；加餐漏记 2 次，实际加餐 1 次。',
        pack,
      ),
    ).toEqual([]);
  });

  it('AI-134: falls back to previousConfirmedTaskId when confirmedTaskId is empty on regenerated letter', () => {
    const snapshot: DBData = {
      ...createBaseSnapshot(),
      tasks: [
        {
          id: 'task-prev-bound',
          title: '前一版已写入任务',
          status: 'completed',
          isDailyPlan: false,
          timeSpent: 0,
          planDate: '2026-03-09',
          startDate: '2026-03-09',
          createdAt: '2026-03-08T18:00:00.000Z',
          updatedAt: '2026-03-09T18:00:00.000Z',
        },
      ],
      reflectionLetters: [
        {
          id: 'letter-replaced',
          weekStart: '2026-03-02',
          weekEnd: '2026-03-08',
          generatedAt: '2026-03-08T22:00:00.000Z',
          observations: [],
          suggestedAction: {
            title: '新版未确认建议',
            status: 'suggested',
            previousConfirmedTaskId: 'task-prev-bound',
          },
          encouragement: '加油',
          privacyLevel: 'S1-local',
          derivedFrom: ['tasks'],
          createdAt: '2026-03-08T22:00:00.000Z',
          updatedAt: '2026-03-08T22:00:00.000Z',
          deletedAt: null,
        },
      ],
    };

    const pack = buildWeeklyReflectionPack(snapshot, {
      weekStart: WEEK_START,
      weekEnd: WEEK_END,
    });
    expect(pack.lastWeek?.confirmedTaskId).toBe('task-prev-bound');
    expect(pack.lastWeek?.taskStatus).toBe('completed');
    expect(pack.lastWeek?.audit).toMatchObject({
      total: 1,
      confirmedCount: 1,
      completedCount: 1,
      notDoneItems: [],
      aiUndoneItems: [],
    });
  });

  it('LM-101: ignores negated whitelist phrases like 不要只复盘任务，还要看睡眠', () => {
    const excluded = detectReflectionExcludedDomains('不要只复盘任务，还要看睡眠和习惯');
    expect(excluded).not.toContain('sleep');
    expect(excluded).not.toContain('habit');
    expect(excluded).not.toContain('focus');
    expect(excluded).not.toContain('diet');

    const realWhitelist = detectReflectionExcludedDomains('只复盘任务和专注');
    expect(realWhitelist).toContain('sleep');
    expect(realWhitelist).not.toContain('task');
    expect(realWhitelist).not.toContain('focus');
  });

  it('does not treat past-tense narrative 只写了/只看了 as whitelist, guards invalid dates/windows, and clamps >7-day coverage to [0,1]', () => {
    expect(detectReflectionExcludedDomains('我这周只写了2篇日记，帮我做本周复盘')).toEqual([]);

    const invertedPack = buildWeeklyReflectionPack(
      {
        tasks: [],
        focusLogs: [
          {
            id: 'f-bad',
            date: '2026-02-30',
            startTime: '2026-02-30T09:00:00.000Z',
            endTime: '2026-02-30T09:25:00.000Z',
            duration: 25,
            tag: '学习',
          },
        ],
        dailyStats: [],
        sleepRecords: [
          {
            id: 's-1',
            date: '2026-03-01',
            bedTime: '23:00',
            wakeTime: '07:00',
            duration: 480,
            quality: 4,
            tags: [],
            createdAt: '2026-03-01T07:00:00.000Z',
            updatedAt: '2026-03-01T07:00:00.000Z',
          },
        ],
        dietRecords: [],
        waterRecords: [],
        habits: [],
        habitRecords: [],
        journals: {},
        countdowns: [],
        courses: [],
        courseExceptions: [],
        semesters: [],
        weeklyReviews: [],
      },
      { weekStart: '2026-03-10', weekEnd: '2026-03-01' },
    );
    expect(invertedPack.coverage.sleep).toBe(0);
    expect(invertedPack.sleepSummary).not.toContain('480');

    const fourteenDayPack = buildWeeklyReflectionPack(
      {
        tasks: [],
        focusLogs: Array.from({ length: 10 }, (_, idx) => {
          const day = `2026-03-${String(idx + 1).padStart(2, '0')}`;
          return {
            id: `f-${idx}`,
            date: day,
            startTime: `${day}T09:00:00.000Z`,
            endTime: `${day}T09:30:00.000Z`,
            duration: 30,
            tag: '学习',
          };
        }),
        dailyStats: [],
        sleepRecords: [],
        dietRecords: [],
        waterRecords: [],
        habits: [],
        habitRecords: [],
        journals: {},
        countdowns: [],
        courses: [],
        courseExceptions: [],
        semesters: [],
        weeklyReviews: [],
      },
      { weekStart: '2026-03-01', weekEnd: '2026-03-14' },
    );
    expect(fourteenDayPack.coverage.focus).toBeLessThanOrEqual(1);
    expect(fourteenDayPack.coverage.focus).toBeCloseTo(10 / 14, 2);
  });
});
