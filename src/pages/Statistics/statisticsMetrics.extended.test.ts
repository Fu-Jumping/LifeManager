import dayjs from 'dayjs';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { DBData, DietRecord, FocusLog, Habit, HabitRecord, ProgressRecord, SleepRecord, Task } from '../../types';
import {
  accumulateFocusMinutesByHour,
  buildBedTimeDistribution,
  buildDayBuckets,
  buildDiningOutSplit,
  buildFocusHourDistribution,
  buildFocusHourSlotDistribution,
  buildFocusTagDistribution,
  buildHabitRangeStats,
  buildProgressHeatmapCells,
  buildPrevRangeFocusMinutes,
  buildSleepQualityDistribution,
  buildSleepRegularity,
  buildSleepTagFrequency,
  buildStatBuckets,
  buildStatisticsViewModel,
  buildTakeoutRate,
  buildTodayBuckets,
  buildWaterGoalStats,
} from './statisticsMetrics';
import {
  enumerateDatesInRange,
  isCustomRangeDateDisabled,
  resolveInitialStatisticsRange,
  resolveRangeDaysCount,
  resolveStatisticsRangeForType,
} from './statisticsRange';

const today = dayjs('2026-06-21');

const makeProgressRecord = (date: string, delta: number): ProgressRecord => ({
  id: `progress-${date}-${delta}`,
  taskId: 'project-1',
  date,
  delta,
  unitType: 'count',
  createdAt: `${date}T08:00:00.000Z`,
  updatedAt: `${date}T08:00:00.000Z`,
});

describe('buildProgressHeatmapCells（决策 S-5 热力图窗口）', () => {
  it('defaults to a 60-day window ending today', () => {
    const cells = buildProgressHeatmapCells([], '60', today);
    expect(cells).toHaveLength(60);
    expect(cells[cells.length - 1].date).toBe('2026-06-21');
    expect(cells[0].date).toBe('2026-04-23');
    expect(cells.every((cell) => cell.level === 0)).toBe(true);
  });

  it('returns 184 cells for the half-year window and 366 for the year window', () => {
    expect(buildProgressHeatmapCells([], 'half', today)).toHaveLength(184);
    expect(buildProgressHeatmapCells([], 'year', today)).toHaveLength(366);
  });

  it('keeps activity visible across the year boundary', () => {
    const cells = buildProgressHeatmapCells([], 'year', dayjs('2026-03-05'));
    expect(cells[0].date).toBe('2025-03-05');
    expect(cells[cells.length - 1].date).toBe('2026-03-05');
  });

  it('normalizes levels against the max daily value and skips deleted records', () => {
    const cells = buildProgressHeatmapCells(
      [
        makeProgressRecord('2026-06-21', 8),
        makeProgressRecord('2026-06-20', 2),
        { ...makeProgressRecord('2026-06-19', 5), deletedAt: '2026-06-19T09:00:00.000Z' },
      ],
      '60',
      today,
    );

    const byDate = new Map(cells.map((cell) => [cell.date, cell]));
    expect(byDate.get('2026-06-21')?.level).toBe(4);
    expect(byDate.get('2026-06-20')?.level).toBe(1);
    expect(byDate.get('2026-06-19')?.level).toBe(0);
  });
});

describe('buildStatBuckets（区间桶）', () => {
  it('splits a week into seven day buckets', () => {
    const buckets = buildStatBuckets('week', [dayjs('2026-06-15'), dayjs('2026-06-21')]);
    expect(buckets.map((bucket) => bucket.label)).toEqual(['周一', '周二', '周三', '周四', '周五', '周六', '周日']);
    expect(buckets[0].dates).toEqual(['2026-06-15']);
    expect(buckets[6].dates).toEqual(['2026-06-21']);
  });

  it('splits a month into weekly groups', () => {
    const buckets = buildStatBuckets('month', [dayjs('2026-06-01'), dayjs('2026-06-30')]);
    expect(buckets[0].label).toBe('第 1 周');
    expect(buckets[0].dates?.[0]).toBe('2026-06-01');
    expect(buckets[buckets.length - 1].dates?.at(-1)).toBe('2026-06-30');
  });

  it('splits a year into twelve month buckets', () => {
    const buckets = buildStatBuckets('year', [dayjs('2026-01-01'), dayjs('2026-12-31')]);
    expect(buckets).toHaveLength(12);
    expect(buckets.map((bucket) => bucket.label)).toEqual([
      '1月', '2月', '3月', '4月', '5月', '6月', '7月', '8月', '9月', '10月', '11月', '12月',
    ]);
  });

  it('splits today into two-hour slots covering the 08–22 core window', () => {
    const buckets = buildStatBuckets('today', [dayjs('2026-06-21'), dayjs('2026-06-21').endOf('day')]);
    expect(buckets.map((bucket) => bucket.label)).toEqual(['08时', '10时', '12时', '14时', '16时', '18时', '20时']);
    expect(buckets[0]).toMatchObject({ hourFrom: 8, hourTo: 10 });
    expect(buckets[6]).toMatchObject({ hourFrom: 20, hourTo: 22 });
  });

  it('extends today slots to early-morning or late-night records without dropping the core window', () => {
    const early = buildStatBuckets('today', [dayjs('2026-06-21'), dayjs('2026-06-21').endOf('day')], [7, 13]);
    expect(early[0]).toMatchObject({ label: '06时', hourFrom: 6, hourTo: 8 });
    expect(early).toHaveLength(8);

    const late = buildStatBuckets('today', [dayjs('2026-06-21'), dayjs('2026-06-21').endOf('day')], [22, 23]);
    expect(late.map((bucket) => bucket.label)).toEqual(['08时', '10时', '12时', '14时', '16时', '18时', '20时', '22时']);
    expect(late[7]).toMatchObject({ hourFrom: 22, hourTo: 24 });
  });

  it('splits custom ranges into daily (<=14d), weekly (15-90d), and monthly (>90d) buckets', () => {
    const fourteenDays = buildStatBuckets('custom', [dayjs('2026-06-01'), dayjs('2026-06-14')]);
    expect(fourteenDays).toHaveLength(14);
    expect(fourteenDays[0]).toMatchObject({ label: '06.01', dates: ['2026-06-01'] });

    const fifteenDays = buildStatBuckets('custom', [dayjs('2026-06-01'), dayjs('2026-06-15')]);
    expect(fifteenDays).toHaveLength(3);
    expect(fifteenDays[0].label).toBe('第 1 周');

    const ninetyDays = buildStatBuckets('custom', [dayjs('2026-04-01'), dayjs('2026-06-29')]);
    expect(ninetyDays).toHaveLength(13);
    expect(ninetyDays[0].label).toBe('第 1 周');

    const ninetyOneDaysSameYear = buildStatBuckets('custom', [dayjs('2026-01-15'), dayjs('2026-04-15')]);
    expect(ninetyOneDaysSameYear.map((bucket) => bucket.label)).toEqual(['1月', '2月', '3月', '4月']);
    expect(ninetyOneDaysSameYear[0].dates?.[0]).toBe('2026-01-15');
    expect(ninetyOneDaysSameYear[3].dates?.at(-1)).toBe('2026-04-15');

    const crossYear = buildDayBuckets('custom', [dayjs('2025-11-10'), dayjs('2026-02-20')]);
    expect(crossYear.map((bucket) => bucket.label)).toEqual(['25.11', '25.12', '26.01', '26.02']);
  });
});

describe('睡眠派生', () => {
  const makeSleep = (date: string, bedTime: string, quality: SleepRecord['quality'], tags: string[] = []): SleepRecord => ({
    id: `sleep-${date}`,
    date,
    bedTime,
    wakeTime: '07:00',
    duration: 420,
    quality,
    tags,
    createdAt: `${date}T08:00:00.000Z`,
    updatedAt: `${date}T08:00:00.000Z`,
  });

  it('buckets bed times into the three prototype slots with cross-midnight normalization', () => {
    const distribution = buildBedTimeDistribution([
      makeSleep('2026-06-20', '23:30', 4),
      makeSleep('2026-06-21', '23:59', 4),
      makeSleep('2026-06-19', '00:30', 4),
      makeSleep('2026-06-18', '22:45', 4),
      makeSleep('2026-06-17', '05:10', 4),
    ]);

    // 固定三档、顺序照原型；凌晨入睡按「次日凌晨」归入「00:00 后」。
    expect(distribution).toEqual([
      { label: '23:00 前', value: 1 },
      { label: '23:00–24:00', value: 2 },
      { label: '00:00 后', value: 2 },
    ]);
  });

  it('keeps all three bed-time slots even when a slot has no records', () => {
    expect(buildBedTimeDistribution([makeSleep('2026-06-20', '22:00', 4)])).toEqual([
      { label: '23:00 前', value: 1 },
      { label: '23:00–24:00', value: 0 },
      { label: '00:00 后', value: 0 },
    ]);
  });

  it('counts sleep tag frequency with factor labels', () => {
    const rows = buildSleepTagFrequency([
      makeSleep('2026-06-20', '23:00', 4, ['exercise', 'caffeine']),
      makeSleep('2026-06-19', '23:00', 4, ['exercise']),
    ]);
    expect(rows).toEqual([
      { name: '运动', count: 2 },
      { name: '咖啡因', count: 1 },
    ]);
  });

  it('DC-11: merges sleep factor aliases (酒精/饮酒/alcohol) and avoids prototype key pollution', () => {
    const rows = buildSleepTagFrequency([
      makeSleep('2026-06-20', '23:00', 3, ['酒精', 'alcohol']),
      makeSleep('2026-06-19', '23:00', 3, ['饮酒']),
      makeSleep('2026-06-18', '23:00', 4, ['toString']),
    ]);
    expect(rows).toEqual([
      { name: '饮酒', count: 2 },
      { name: 'toString', count: 1 },
    ]);
  });

  it('labels sleep regularity from bed time standard deviation', () => {
    expect(buildSleepRegularity([makeSleep('2026-06-20', '23:00', 4)]).label).toBe('样本不足');

    const stable = buildSleepRegularity([
      makeSleep('2026-06-15', '23:00', 4),
      makeSleep('2026-06-16', '23:10', 4),
      makeSleep('2026-06-17', '22:50', 4),
    ]);
    expect(stable.sd).toBeLessThanOrEqual(20);
    expect(stable.label).toBe('很稳定');

    const rough = buildSleepRegularity([
      makeSleep('2026-06-15', '22:00', 4),
      makeSleep('2026-06-16', '01:30', 4),
    ]);
    expect(rough.sd).toBeGreaterThan(35);
    expect(rough.label).toBe('波动大');
  });

  it('builds a quality distribution across five levels', () => {
    const distribution = buildSleepQualityDistribution([
      makeSleep('2026-06-20', '23:00', 5),
      makeSleep('2026-06-19', '23:00', 3),
      makeSleep('2026-06-18', '23:00', 3),
    ]);
    expect(distribution.find((row) => row.name === '3 分')?.value).toBe(2);
    expect(distribution.find((row) => row.name === '5 分')?.value).toBe(1);
  });
});

describe('饮食与饮水派生', () => {
  const makeDiet = (id: string, tags: DietRecord['tags']): DietRecord => ({
    id,
    date: '2026-06-20',
    time: '12:00',
    type: 'lunch',
    name: `meal-${id}`,
    tags,
    createdAt: '2026-06-20T12:00:00.000Z',
    updatedAt: '2026-06-20T12:00:00.000Z',
  });

  it('computes the takeout rate over valid base meals', () => {
    expect(buildTakeoutRate([
      makeDiet('a', ['takeout']),
      makeDiet('b', ['takeout']),
      makeDiet('c', ['homemade']),
      makeDiet('d', ['fruit']),
    ])).toBe(67);
    expect(buildTakeoutRate([makeDiet('a', ['fruit'])])).toBe(0);
  });

  it('counts water goal days with per-record goal fallback', () => {
    const stats = buildWaterGoalStats(
      [
        { id: 'w1', date: '2026-06-20', amount: 2100, goal: 2000, goalUpdatedAt: '', intakes: [], createdAt: '', updatedAt: '' },
        { id: 'w2', date: '2026-06-19', amount: 1200, goal: 2000, goalUpdatedAt: '', intakes: [], createdAt: '', updatedAt: '' },
        { id: 'w3', date: '2026-06-18', amount: 1500, goal: 0, goalUpdatedAt: '', intakes: [], createdAt: '', updatedAt: '' },
      ],
      ['2026-06-18', '2026-06-19', '2026-06-20'],
      1500,
    );

    expect(stats.totalMl).toBe(4800);
    expect(stats.recordedDays).toBe(3);
    expect(stats.goalDays).toBe(2);
  });
});

describe('专注与习惯派生', () => {
  const makeFocusLog = (date: string, startTime: string, duration: number, tag: string): FocusLog => ({
    id: `focus-${date}-${startTime}`,
    date,
    startTime,
    endTime: '23:59',
    duration,
    tag,
    createdAt: `${date}T08:00:00.000Z`,
    updatedAt: `${date}T08:00:00.000Z`,
  });

  it('builds a weighted focus tag distribution', () => {
    const distribution = buildFocusTagDistribution([
      makeFocusLog('2026-06-20', '09:00', 60, '学习'),
      makeFocusLog('2026-06-20', '14:00', 30, '学习'),
      makeFocusLog('2026-06-20', '16:00', 20, '工作'),
    ]);
    expect(distribution).toEqual([
      { name: '学习', value: 90 },
      { name: '工作', value: 20 },
    ]);
  });

  it('compares current focus minutes against the previous range', () => {
    const data = {
      focusLogs: [
        makeFocusLog('2026-06-18', '09:00', 60, '学习'),
        makeFocusLog('2026-06-12', '09:00', 45, '学习'),
        makeFocusLog('2026-06-08', '09:00', 30, '学习'),
        makeFocusLog('2026-05-20', '09:00', 45, '学习'),
      ],
    };

    const weekCompare = buildPrevRangeFocusMinutes({
      data: data as never,
      rangeType: 'week',
      dateRange: [dayjs('2026-06-15'), dayjs('2026-06-21')],
    });
    expect(weekCompare.focusMinutes).toBe(75);

    const monthCompare = buildPrevRangeFocusMinutes({
      data: data as never,
      rangeType: 'month',
      dateRange: [dayjs('2026-06-01'), dayjs('2026-06-30')],
    });
    expect(monthCompare.focusMinutes).toBe(45);
  });

  it('counts habit check-ins and the longest streak inside the range', () => {
    const habits: Habit[] = [
      { id: 'h1', title: '早起', type: 'boolean', goal: 1, unit: '次', frequency: { type: 'daily' }, archived: false, createdAt: '' },
    ];
    const records: HabitRecord[] = [
      { id: 'r1', habitId: 'h1', date: '2026-06-15', value: 1, completed: true, createdAt: '', updatedAt: '' },
      { id: 'r2', habitId: 'h1', date: '2026-06-16', value: 1, completed: true, createdAt: '', updatedAt: '' },
      { id: 'r3', habitId: 'h1', date: '2026-06-17', value: 1, completed: true, createdAt: '', updatedAt: '' },
      { id: 'r4', habitId: 'h1', date: '2026-06-19', value: 1, completed: true, createdAt: '', updatedAt: '' },
      { id: 'r5', habitId: 'h1', date: '2026-06-20', value: 1, completed: false, createdAt: '', updatedAt: '' },
    ];

    const stats = buildHabitRangeStats(
      habits,
      records,
      ['2026-06-15', '2026-06-16', '2026-06-17', '2026-06-18', '2026-06-19', '2026-06-20', '2026-06-21'],
    );

    expect(stats.checkinCount).toBe(4);
    expect(stats.longestStreak).toBe(3);
    expect(stats.perHabit[0]).toMatchObject({ habitId: 'h1', title: '早起', completedDays: 4, longestStreak: 3 });
  });
});

describe('buildFocusHourSlotDistribution（独立核对修复：固定时段桶不随区间粒度失效）', () => {
  const slotLog = (date: string, startTime: string, duration: number): FocusLog => {
    const [hh, mm] = startTime.split(':').map(Number);
    const endTotal = hh * 60 + mm + duration;
    const endTime = `${String(Math.floor(endTotal / 60) % 24).padStart(2, '0')}:${String(endTotal % 60).padStart(2, '0')}`;
    return {
      id: `slot-${date}-${startTime}`,
      date,
      startTime,
      endTime,
      duration,
      tag: '学习',
      createdAt: '',
      updatedAt: '',
    };
  };

  it('aggregates slot minutes from start hours across six fixed buckets', () => {
    const slots = buildFocusHourSlotDistribution([
      slotLog('2026-06-15', '09:00', 60),
      slotLog('2026-06-16', '10:30', 30),
      slotLog('2026-06-17', '21:00', 45),
    ]);
    expect(slots.find((slot) => slot.label === '08:00–12:00')?.minutes).toBe(90);
    expect(slots.find((slot) => slot.label === '20:00–24:00')?.minutes).toBe(45);
    expect(slots.find((slot) => slot.label === '00:00–04:00')?.minutes).toBe(0);
  });

  it('returns all-zero slots without logs', () => {
    const slots = buildFocusHourSlotDistribution([]);
    expect(slots).toHaveLength(6);
    expect(slots.every((slot) => slot.minutes === 0)).toBe(true);
  });
});

describe('buildStatisticsViewModel（独立核对修复的集成口径）', () => {
  const baseDb = (overrides: Partial<DBData>): DBData => ({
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
    waterRecords: [],
    settings: {
      general: {},
      schedule: { startOfWeek: 1 },
      focus: {},
      notifications: {},
      interface: {},
      diet: {},
    } as unknown as DBData['settings'],
    ...overrides,
  });

  const makeTask = (id: string, completed: boolean): Task => ({
    id,
    title: `项目 ${id}`,
    status: completed ? 'completed' : 'todo',
    isDailyPlan: false,
    timeSpent: 0,
    scene: 'project' as unknown as Task['scene'],
    dateMode: 'progress',
    progressConfig: { type: 'count', total: 10, unit: '次', currentCount: completed ? 10 : 0 },
    startDate: '2026-06-01',
    createdAt: '',
    updatedAt: '',
  });

  it('keeps the hour-slot distribution and slot ranking alive for week ranges', () => {
    const model = buildStatisticsViewModel({
      data: baseDb({
        focusLogs: [
          { id: 'f1', taskId: 't1', date: '2026-06-16', startTime: '09:00', endTime: '10:00', duration: 60, tag: '学习', createdAt: '', updatedAt: '' },
          { id: 'f2', habitId: 'h1', date: '2026-06-16', startTime: '21:30', endTime: '22:10', duration: 40, tag: '阅读', createdAt: '', updatedAt: '' },
          { id: 'f3', habitId: 'h2', date: '2026-06-17', startTime: '20:00', endTime: '20:20', duration: 20, tag: '阅读', createdAt: '', updatedAt: '' },
        ],
        tasks: [makeTask('t1', false)],
        habits: [
          { id: 'h1', title: '睡前阅读', type: 'boolean', goal: 1, unit: '次', frequency: { type: 'daily' }, archived: false, createdAt: '' },
          { id: 'h2', title: '冥想十分钟', type: 'boolean', goal: 1, unit: '次', frequency: { type: 'daily' }, archived: false, createdAt: '' },
        ],
      }),
      dateRange: [dayjs('2026-06-15'), dayjs('2026-06-21')],
      rangeLabel: '2026 第 25 周',
      rangeType: 'week',
    });

    expect(model.focusHourDistribution.find((slot) => slot.label === '08:00–12:00')?.minutes).toBe(60);
    expect(model.focusHourDistribution.find((slot) => slot.label === '20:00–24:00')?.minutes).toBe(60);
    // 习惯专注按习惯名排行，两个习惯不再合并成同名「自由专注」。
    const rankingNames = model.focusTaskRanking.map((row) => row.name);
    expect(rankingNames).toContain('睡前阅读');
    expect(rankingNames).toContain('冥想十分钟');
    expect(rankingNames.filter((name) => name === '自由专注')).toHaveLength(0);
  });

  it('counts active and completed projects over the full project list, not the top-8 card', () => {
    const tasks = Array.from({ length: 9 }, (_, index) => makeTask(`p-${index}`, index === 8));
    const model = buildStatisticsViewModel({
      data: baseDb({ tasks }),
      dateRange: [dayjs('2026-06-15'), dayjs('2026-06-21')],
      rangeLabel: '2026 第 25 周',
      rangeType: 'week',
    });

    expect(model.progressTotalCount).toBe(9);
    expect(model.progressCompletedCount).toBe(1);
    expect(model.progressActiveCount).toBe(8);
    // 列表卡保持 Top 8 截断，但 KPI 与徽标口径来自全量。
    expect(model.progressProjects).toHaveLength(8);
  });

  it('scopes bed-time distribution and tag frequency to the selected range', () => {
    const makeSleep = (id: string, date: string, bedTime: string): SleepRecord => ({
      id,
      date,
      bedTime,
      wakeTime: '07:00',
      duration: 420,
      quality: 4,
      tags: ['exercise'],
      createdAt: '',
      updatedAt: '',
    });
    const model = buildStatisticsViewModel({
      data: baseDb({
        sleepRecords: [
          makeSleep('in-range-1', '2026-06-16', '23:00'),
          makeSleep('in-range-2', '2026-06-17', '00:30'),
          makeSleep('outside', '2026-05-02', '22:00'),
        ],
      }),
      dateRange: [dayjs('2026-06-15'), dayjs('2026-06-21')],
      rangeLabel: '2026 第 25 周',
      rangeType: 'week',
    });

    // 区间外（5 月）的 22:00 不再计入入睡分布。
    expect(model.sleepBedDistribution.find((row) => row.label === '22:00')).toBeUndefined();
    expect(model.sleepBedDistribution.reduce((sum, row) => sum + row.value, 0)).toBe(2);
  });

  it('STAT-02: maps week bucket labels from real date weekday when week starts on Sunday', () => {
    const sundayRange: [dayjs.Dayjs, dayjs.Dayjs] = [dayjs('2026-06-14'), dayjs('2026-06-20')];
    const statBuckets = buildStatBuckets('week', sundayRange);
    const dayBuckets = buildDayBuckets('week', sundayRange);

    expect(statBuckets.map((bucket) => bucket.label)).toEqual(['周日', '周一', '周二', '周三', '周四', '周五', '周六']);
    expect(dayBuckets.map((bucket) => bucket.label)).toEqual(['周日', '周一', '周二', '周三', '周四', '周五', '周六']);
  });

  it('STAT-03: computes daily averages in multi-day buckets for habit, sleep and water series', () => {
    const model = buildStatisticsViewModel({
      data: baseDb({
        habits: [
          { id: 'h1', title: '早起', type: 'boolean', goal: 1, unit: '次', frequency: { type: 'daily' }, archived: false, createdAt: '' },
        ],
        habitRecords: Array.from({ length: 7 }, (_, i) => ({
          id: `hr-${i}`,
          habitId: 'h1',
          date: dayjs('2026-06-01').add(i, 'day').format('YYYY-MM-DD'),
          value: 1,
          completed: true,
          createdAt: '',
          updatedAt: '',
        })),
        sleepRecords: [
          { id: 's1', date: '2026-06-01', bedTime: '23:00', wakeTime: '06:00', duration: 420, quality: 4, tags: [], createdAt: '', updatedAt: '' },
          { id: 's2', date: '2026-06-02', bedTime: '23:00', wakeTime: '07:00', duration: 480, quality: 5, tags: [], createdAt: '', updatedAt: '' },
        ],
        waterRecords: [
          { id: 'w1', date: '2026-06-01', amount: 2100, goal: 2000, goalUpdatedAt: '', intakes: [], createdAt: '', updatedAt: '' },
          { id: 'w2', date: '2026-06-02', amount: 1400, goal: 2000, goalUpdatedAt: '', intakes: [], createdAt: '', updatedAt: '' },
        ],
      }),
      dateRange: [dayjs('2026-06-01'), dayjs('2026-06-30')],
      rangeLabel: '2026 年 6 月',
      rangeType: 'month',
    });

    // 第 1 周 7 天全打卡 -> 平均完成率 100%（不是 700%）
    expect(model.habitBucketSeries[0]).toBe(100);
    expect(model.habitBucketSeries.every((val) => val >= 0 && val <= 100)).toBe(true);
    // 第 1 周 2 条有效睡眠记录（7h, 8h）-> 日均 7.5h（不是 15h）
    expect(model.sleepBucketSeries[0]).toBe(7.5);
    // 第 1 周 7 天共饮水 3500mL -> 日均 500mL
    expect(model.waterBucketSeries[0]).toBe(500);
  });

  it('STAT-04: enumerates full leap-year dates and computes accurate daysCount', () => {
    const leapYearRange: [dayjs.Dayjs, dayjs.Dayjs] = [dayjs('2024-01-01'), dayjs('2024-12-31')];
    expect(enumerateDatesInRange(leapYearRange)).toHaveLength(366);
    expect(resolveRangeDaysCount(leapYearRange)).toBe(366);

    const anchor = dayjs('2026-01-01');
    expect(isCustomRangeDateDisabled(dayjs('2026-12-31'), anchor)).toBe(false);
    expect(isCustomRangeDateDisabled(dayjs('2027-01-01'), anchor)).toBe(false);
    expect(isCustomRangeDateDisabled(dayjs('2027-01-02'), anchor)).toBe(true);
    expect(isCustomRangeDateDisabled(dayjs('2025-01-01'), anchor)).toBe(false);
    expect(isCustomRangeDateDisabled(dayjs('2024-12-31'), anchor)).toBe(true);
    expect(isCustomRangeDateDisabled(dayjs('2025-01-02'), anchor)).toBe(false);
    expect(isCustomRangeDateDisabled(dayjs('2028-01-01'), null)).toBe(false);
    expect(isCustomRangeDateDisabled(dayjs('2024-12-31'), dayjs('2024-01-01'))).toBe(false);
  });

  it('STAT-05: filters deleted water intakes and falls back when amount > 0 without valid intakes', () => {
    const todayDate = '2026-06-21';
    const deletedOnlyModel = buildStatisticsViewModel({
      data: baseDb({
        waterRecords: [
          {
            id: 'w1',
            date: todayDate,
            amount: 1500,
            goal: 2000,
            goalUpdatedAt: '',
            intakes: [
              {
                intakeId: 'i-deleted',
                time: '06:00',
                amount: 300,
                createdAt: '',
                updatedAt: '',
                deletedAt: '2026-06-21T06:05:00.000Z',
              },
            ],
            createdAt: '',
            updatedAt: '',
          },
        ],
      }),
      dateRange: [dayjs(todayDate), dayjs(todayDate).endOf('day')],
      rangeLabel: '2026.06.21（今天）',
      rangeType: 'today',
      today: dayjs(todayDate),
    });

    // 已删除的 06:00 明细不应把今日时间槽扩展到 06时
    expect(deletedOnlyModel.buckets[0].label).toBe('08时');
    // 有 amount > 0 但无有效分时明细时，今日水柱图不能全为 0
    expect(deletedOnlyModel.waterBucketSeries.reduce((sum, v) => sum + v, 0)).toBe(1500);
  });

  it('STAT-07: compares April against full March including March 31', () => {
    const compare = buildPrevRangeFocusMinutes({
      data: {
        focusLogs: [
          { id: 'f-mar-31', date: '2026-03-31', startTime: '10:00', endTime: '11:00', duration: 60, tag: '学习', createdAt: '', updatedAt: '' },
        ],
      },
      rangeType: 'month',
      dateRange: [dayjs('2026-04-01'), dayjs('2026-04-30')],
    });

    expect(compare.range[0].format('YYYY-MM-DD')).toBe('2026-03-01');
    expect(compare.range[1].format('YYYY-MM-DD')).toBe('2026-03-31');
    expect(compare.focusMinutes).toBe(60);
  });

  it('STAT-08: ignores or zeroes negative deltas in heatmap and formats negative recent progress without +-', () => {
    const cells = buildProgressHeatmapCells(
      [
        { id: 'p-neg-count', taskId: 'project-1', date: '2026-06-21', delta: -5, unitType: 'count', createdAt: '', updatedAt: '' },
        { id: 'p-neg-min', taskId: 'project-1', date: '2026-06-20', delta: -30, unitType: 'minute', createdAt: '', updatedAt: '' },
        { id: 'p-pos', taskId: 'project-1', date: '2026-06-19', delta: 4, unitType: 'count', createdAt: '', updatedAt: '' },
        { id: 'p-rollback', taskId: 'project-1', date: '2026-06-19', delta: -4, unitType: 'count', createdAt: '', updatedAt: '' },
        { id: 'p-real-pos', taskId: 'project-1', date: '2026-06-18', delta: 2, unitType: 'count', createdAt: '', updatedAt: '' },
      ],
      '60',
      today,
    );
    const byDate = new Map(cells.map((cell) => [cell.date, cell]));
    expect(byDate.get('2026-06-21')).toMatchObject({ value: 0, level: 0, projects: '当天未记录推进' });
    expect(byDate.get('2026-06-20')).toMatchObject({ value: 0, level: 0, projects: '当天未记录推进' });
    expect(byDate.get('2026-06-19')).toMatchObject({ value: 0, level: 0, projects: '当天未记录推进' });
    expect(byDate.get('2026-06-18')?.level).toBe(4);

    const model = buildStatisticsViewModel({
      data: baseDb({
        tasks: [
          {
            id: 'project-1',
            title: '测试项目',
            status: 'todo',
            isDailyPlan: false,
            dateMode: 'progress',
            startDate: '2026-06-01',
            projectMeta: { kind: 'continuous', status: 'in_progress' },
            progressConfig: { type: 'count', total: 10, unit: '次', currentCount: 0 },
            timeSpent: 0,
            createdAt: '',
            updatedAt: '',
          },
        ],
        progressRecords: [
          { id: 'p1', taskId: 'project-1', date: '2026-06-21', delta: -5, unitType: 'count', createdAt: '2026-06-21T09:00:00Z', updatedAt: '' },
          { id: 'p2', taskId: 'project-1', date: '2026-06-20', delta: 3, unitType: 'count', createdAt: '2026-06-20T09:00:00Z', updatedAt: '' },
        ],
      }),
      dateRange: [dayjs('2026-06-15'), dayjs('2026-06-21')],
      rangeLabel: '2026.06.15 - 06.21',
      rangeType: 'week',
      today,
    });
    expect(model.recentProgressRecords[0].deltaText).toBe('-5 次');
    expect(model.recentProgressRecords[1].deltaText).toBe('+3 次');
  });

  it('rounds dietCostTotal cleanly and includes unique habit IDs in habitMatrix', () => {
    const model = buildStatisticsViewModel({
      data: baseDb({
        habits: [
          { id: 'h-1', title: '早起', type: 'boolean', goal: 1, unit: '次', frequency: { type: 'daily' }, archived: false, createdAt: '' },
          { id: 'h-2', title: '早起', type: 'boolean', goal: 1, unit: '次', frequency: { type: 'daily' }, archived: false, createdAt: '' },
        ],
        dietRecords: [
          { id: 'd1', date: '2026-06-18', time: '12:00', type: 'lunch', name: '餐1', cost: 12.1, tags: [], createdAt: '', updatedAt: '' },
          { id: 'd2', date: '2026-06-18', time: '18:00', type: 'dinner', name: '餐2', cost: 0.2, tags: [], createdAt: '', updatedAt: '' },
        ],
      }),
      dateRange: [dayjs('2026-06-15'), dayjs('2026-06-21')],
      rangeLabel: '2026.06.15 - 06.21',
      rangeType: 'week',
      today,
    });

    expect(model.dietCostTotal).toBe(12.3);
    expect(model.habitMatrix.map((row) => row.id)).toEqual(['h-1', 'h-2']);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('STAT-02: resolves initial, week, month and year ranges from logical day under dayStartHour', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 0, 1, 2, 0, 0));

    const initial = resolveInitialStatisticsRange(1, 4);
    expect(initial[0].format('YYYY-MM-DD')).toBe('2025-12-29');
    expect(initial[1].format('YYYY-MM-DD')).toBe('2026-01-04');

    const monthRange = resolveStatisticsRangeForType({
      rangeType: 'month',
      startOfWeek: 1,
      dayStartHour: 4,
      currentRange: initial,
    });
    expect(monthRange[0].format('YYYY-MM-DD')).toBe('2025-12-01');
    expect(monthRange[1].format('YYYY-MM-DD')).toBe('2025-12-31');

    const yearRange = resolveStatisticsRangeForType({
      rangeType: 'year',
      startOfWeek: 1,
      dayStartHour: 4,
      currentRange: initial,
    });
    expect(yearRange[0].format('YYYY-MM-DD')).toBe('2025-01-01');
    expect(yearRange[1].format('YYYY-MM-DD')).toBe('2025-12-31');
  });

  it('STAT-03: distributes cross-hour, cross-midnight and paused focus logs proportionally and ignores invalid startTime', () => {
    const byHour = accumulateFocusMinutesByHour([
      { id: 'f1', date: '2026-06-15', startTime: '09:50', endTime: '11:50', duration: 120, tag: '', createdAt: '', updatedAt: '' },
      { id: 'f2', date: '2026-06-15', startTime: '23:30', endTime: '02:30', duration: 180, tag: '', createdAt: '', updatedAt: '' },
      { id: 'f3', date: '2026-06-15', startTime: 'bad', endTime: '10:00', duration: 30, tag: '', createdAt: '', updatedAt: '' },
    ]);
    expect(byHour.get(9)).toBe(10);
    expect(byHour.get(10)).toBe(60);
    expect(byHour.get(11)).toBe(50);
    expect(byHour.get(23)).toBe(30);
    expect(byHour.get(0)).toBe(60);
    expect(byHour.get(1)).toBe(60);
    expect(byHour.get(2)).toBe(30);

    const paused = buildFocusHourDistribution([
      { id: 'fp', date: '2026-06-15', startTime: '09:00', endTime: '11:00', duration: 60, tag: '', createdAt: '', updatedAt: '' },
    ]);
    expect(paused).toEqual([
      { hour: 9, minutes: 30 },
      { hour: 10, minutes: 30 },
    ]);

    const todayModel = buildStatisticsViewModel({
      data: baseDb({
        focusLogs: [
          { id: 'fl', date: '2026-06-15', startTime: '21:30', endTime: '23:30', duration: 120, tag: '', createdAt: '', updatedAt: '' },
        ],
      }),
      dateRange: [dayjs('2026-06-15'), dayjs('2026-06-15').endOf('day')],
      rangeLabel: '2026.06.15（今天）',
      rangeType: 'today',
      today: dayjs('2026-06-15'),
    });
    expect(todayModel.buckets.at(-1)?.label).toBe('22时');
  });

  it('STAT-06: counts only scheduled habit days and unifies numerator to record.completed', () => {
    const model = buildStatisticsViewModel({
      data: baseDb({
        habits: [
          {
            id: 'h-mwf',
            title: '力量训练',
            type: 'boolean',
            goal: 1,
            unit: '次',
            frequency: { type: 'weekly', days: [1, 3, 5] },
            archived: false,
            createdAt: '2026-06-01T00:00:00.000Z',
          },
          {
            id: 'h-dur',
            title: '阅读时长',
            type: 'time',
            goal: 60,
            unit: '分钟',
            frequency: { type: 'daily' },
            archived: false,
            createdAt: '2026-06-01T00:00:00.000Z',
          },
        ],
        habitRecords: [
          { id: 'r1', habitId: 'h-mwf', date: '2026-06-15', value: 1, completed: true, createdAt: '', updatedAt: '' },
          { id: 'r2', habitId: 'h-mwf', date: '2026-06-17', value: 1, completed: true, createdAt: '', updatedAt: '' },
          { id: 'r3', habitId: 'h-mwf', date: '2026-06-19', value: 1, completed: true, createdAt: '', updatedAt: '' },
          { id: 'r4', habitId: 'h-dur', date: '2026-06-15', value: 30, completed: false, createdAt: '', updatedAt: '' },
        ],
      }),
      dateRange: [dayjs('2026-06-15'), dayjs('2026-06-21')],
      rangeLabel: '2026.06.15 - 06.21',
      rangeType: 'week',
      today: dayjs('2026-06-21'),
    });

    const mwfStat = model.habitStats.perHabit.find((row) => row.habitId === 'h-mwf');
    expect(mwfStat).toMatchObject({ completedDays: 3, dueDays: 3, longestStreak: 3 });
    expect(model.habitRanking.find((row) => row.name === '力量训练')?.percent).toBe(100);
    expect(model.habitRanking.find((row) => row.name === '阅读时长')?.percent).toBe(0);
    expect(model.habitStats.dueCount).toBe(10);
  });

  it('STAT-08: uses endDate for range-task overdue checks and classifies occurrenceMeta as recurring tasks', () => {
    const model = buildStatisticsViewModel({
      data: baseDb({
        tasks: [
          {
            id: 't-range',
            title: '跨周区间任务',
            status: 'todo',
            isDailyPlan: false,
            dateMode: 'range',
            startDate: '2026-06-15',
            endDate: '2026-06-25',
            timeSpent: 0,
            createdAt: '',
            updatedAt: '',
          },
          {
            id: 't-rec',
            title: '每日晨会',
            status: 'todo',
            isDailyPlan: false,
            dateMode: 'recurring',
            startDate: '2026-06-15',
            recurringRule: { frequency: 'daily', interval: 1 },
            timeSpent: 0,
            createdAt: '',
            updatedAt: '',
          },
        ],
      }),
      dateRange: [dayjs('2026-06-15'), dayjs('2026-06-21')],
      rangeLabel: '2026.06.15 - 06.21',
      rangeType: 'week',
      today: dayjs('2026-06-18'),
    });

    expect(model.taskOverdueItems.some((item) => item.title === '跨周区间任务' && item.meta.includes('逾期'))).toBe(false);
    expect(model.taskTypePie.find((row) => row.name === '重复任务')?.value).toBe(4);
  });

  it('STAT-11 (D-01): truncates in-progress periods to logical today and handles future custom ranges safely', () => {
    const firstTenDates = Array.from({ length: 10 }, (_, idx) => dayjs('2026-01-01').add(idx, 'day').format('YYYY-MM-DD'));
    const yearModel = buildStatisticsViewModel({
      data: baseDb({
        focusLogs: firstTenDates.map((date) => ({
          id: `f-${date}`,
          date,
          startTime: '09:00',
          endTime: '11:00',
          duration: 120,
          tag: '深度工作',
          createdAt: '',
          updatedAt: '',
        })),
        waterRecords: firstTenDates.map((date) => ({
          id: `w-${date}`,
          date,
          amount: 2000,
          goal: 2000,
          goalUpdatedAt: '',
          intakes: [],
          createdAt: '',
          updatedAt: '',
        })),
        habits: [
          { id: 'h1', title: '早起', type: 'boolean', goal: 1, unit: '次', frequency: { type: 'daily' }, archived: false, createdAt: '2026-01-01T00:00:00.000Z' },
        ],
        habitRecords: firstTenDates.map((date) => ({
          id: `hr-${date}`,
          habitId: 'h1',
          date,
          value: 1,
          completed: true,
          createdAt: '',
          updatedAt: '',
        })),
        tasks: [
          {
            id: 'future-proj',
            title: '九月项目',
            status: 'todo',
            isDailyPlan: false,
            scene: 'project' as unknown as Task['scene'],
            dateMode: 'progress',
            startDate: '2026-09-01',
            endDate: '2026-10-01',
            progressConfig: { type: 'count', total: 10, currentCount: 0, unit: '章' },
            timeSpent: 0,
            createdAt: '',
            updatedAt: '',
          },
        ],
      }),
      dateRange: [dayjs('2026-01-01'), dayjs('2026-12-31')],
      rangeLabel: '2026 全年',
      rangeType: 'year',
      today: dayjs('2026-01-10'),
    });

    expect(yearModel.elapsedDaysCount).toBe(10);
    expect(yearModel.focusMetrics.find((m) => m.id === 'daily-focus')?.value).toBe('120');
    expect(yearModel.avgWaterPerDay).toBe(2000);
    expect(yearModel.habitStats.dueCount).toBe(10);
    expect(yearModel.habitStats.checkinCount).toBe(10);
    expect(yearModel.progressProjects[0].statusLabel).toBe('未开始');

    const futureModel = buildStatisticsViewModel({
      data: baseDb({}),
      dateRange: [dayjs('2026-09-01'), dayjs('2026-09-10')],
      rangeLabel: '未来区间',
      rangeType: 'custom',
      today: dayjs('2026-01-10'),
    });
    expect(futureModel.elapsedDaysCount).toBe(0);
    expect(futureModel.avgWaterPerDay).toBe(0);
    expect(futureModel.focusMetrics.find((m) => m.id === 'daily-focus')?.value).toBe('0');
  });

  it('STAT-15: validates bedTime, uses circular mean, prevents compare overlap with time-of-day, and scopes heatmap maxValue to window', () => {
    const model = buildStatisticsViewModel({
      data: baseDb({
        sleepRecords: [
          { id: 's1', date: '2026-06-15', bedTime: '23:50', wakeTime: '07:00', duration: 430, quality: 4, tags: [], createdAt: '', updatedAt: '' },
          { id: 's2', date: '2026-06-16', bedTime: '00:10', wakeTime: '07:00', duration: 410, quality: 4, tags: [], createdAt: '', updatedAt: '' },
          { id: 's3', date: '2026-06-17', bedTime: '--:--', wakeTime: '07:00', duration: 420, quality: 4, tags: [], createdAt: '', updatedAt: '' },
          { id: 's4', date: '2026-06-18', bedTime: undefined as unknown as string, wakeTime: '07:00', duration: 420, quality: 4, tags: [], createdAt: '', updatedAt: '' },
        ],
      }),
      dateRange: [dayjs('2026-06-15'), dayjs('2026-06-21')],
      rangeLabel: '2026.06.15 - 06.21',
      rangeType: 'week',
      today: dayjs('2026-06-21'),
    });

    expect(model.sleepAvgBedTimeText).toBe('00:00');
    expect(model.sleepBedDistribution.reduce((sum, row) => sum + row.value, 0)).toBe(2);

    const compare = buildPrevRangeFocusMinutes({
      data: { focusLogs: [] },
      rangeType: 'custom',
      dateRange: [dayjs('2026-06-10T18:00:00'), dayjs('2026-06-12T08:00:00')],
    });
    expect(compare.range[0].format('YYYY-MM-DD')).toBe('2026-06-07');
    expect(compare.range[1].format('YYYY-MM-DD')).toBe('2026-06-09');

    const cells = buildProgressHeatmapCells(
      [
        makeProgressRecord('2025-01-01', 100),
        makeProgressRecord('2026-06-20', 2),
      ],
      '60',
      dayjs('2026-06-21'),
    );
    expect(cells.find((cell) => cell.date === '2026-06-20')?.level).toBe(4);
  });

  it('HLT-3: excludes normalized 00:00/00:00 nap-only sleep records from bedtime distribution, regularity, avgBedTime, and sleep-records count', () => {
    const normalizedNapOnly: SleepRecord = {
      id: 'nap-normalized',
      date: '2026-06-18',
      bedTime: '00:00',
      wakeTime: '00:00',
      duration: 0,
      quality: 3,
      tags: [],
      naps: [{ id: 'n1', startTime: '13:00', endTime: '13:30', duration: 30 }],
      createdAt: '',
      updatedAt: '',
    };
    const validNight: SleepRecord = {
      id: 'night-1',
      date: '2026-06-17',
      bedTime: '23:00',
      wakeTime: '07:00',
      duration: 480,
      quality: 5,
      tags: [],
      createdAt: '',
      updatedAt: '',
    };

    expect(buildBedTimeDistribution([validNight, normalizedNapOnly])).toEqual([
      { label: '23:00 前', value: 0 },
      { label: '23:00–24:00', value: 1 },
      { label: '00:00 后', value: 0 },
    ]);
    expect(buildSleepRegularity([validNight, normalizedNapOnly])).toEqual({ sd: 0, label: '样本不足' });

    const model = buildStatisticsViewModel({
      data: baseDb({ sleepRecords: [validNight, normalizedNapOnly] }),
      dateRange: [dayjs('2026-06-15'), dayjs('2026-06-21')],
      rangeLabel: '2026.06.15 - 06.21',
      rangeType: 'week',
      today: dayjs('2026-06-21'),
    });

    expect(model.sleepAvgBedTimeText).toBe('23:00');
    expect(model.sleepRegularity).toEqual({ sd: 0, label: '样本不足' });
    expect(model.sleepRecordedNights).toBe(1);
    expect(model.sleepMetrics.find((m) => m.id === 'sleep-records')?.value).toBe('1');
    expect(model.sleepBedDistribution.find((row) => row.label === '00:00 后')?.value).toBe(0);
  });

  it('HLT-8: keeps buildTakeoutRate takeout-only while classifying canteen and restaurant as dining out in Statistics split & KPI', () => {
    const canteenAndRestaurant: DietRecord[] = [
      { id: 'd1', date: '2026-06-16', time: '12:00', type: 'lunch', name: '食堂盖饭', tags: ['canteen'], createdAt: '', updatedAt: '' },
      { id: 'd2', date: '2026-06-17', time: '19:00', type: 'dinner', name: '火锅聚餐', tags: ['restaurant'], createdAt: '', updatedAt: '' },
    ];
    expect(buildTakeoutRate(canteenAndRestaurant)).toBe(0);
    expect(buildDiningOutSplit(canteenAndRestaurant)).toMatchObject({
      homemadeCount: 0,
      diningOutCount: 2,
      diningOutRate: 100,
      split: [
        { name: '自煮', value: 0 },
        { name: '外食', value: 100 },
      ],
    });

    const mixed: DietRecord[] = [
      ...canteenAndRestaurant,
      { id: 'd3', date: '2026-06-18', time: '12:00', type: 'lunch', name: '家常菜', tags: ['homemade'], createdAt: '', updatedAt: '' },
      { id: 'd4', date: '2026-06-19', time: '12:00', type: 'lunch', name: '外卖粉', tags: ['takeout'], createdAt: '', updatedAt: '' },
    ];
    expect(buildTakeoutRate(mixed)).toBe(25);

    const model = buildStatisticsViewModel({
      data: baseDb({ dietRecords: mixed }),
      dateRange: [dayjs('2026-06-15'), dayjs('2026-06-21')],
      rangeLabel: '2026.06.15 - 06.21',
      rangeType: 'week',
      today: dayjs('2026-06-21'),
    });
    expect(model.takeoutRate).toBe(25);
    expect(model.diningOutRate).toBe(75);
    expect(model.takeoutSplit).toEqual([
      { name: '自煮', value: 25 },
      { name: '外食', value: 75 },
    ]);
  });

  it('HLT-10: clamps completed multi-day range tasks starting before the period into taskBucketCompleted so bars reconcile with taskSummary.completed', () => {
    const model = buildStatisticsViewModel({
      data: baseDb({
        tasks: [
          {
            id: 'range-ends-in-period',
            title: '跨月已完成任务',
            status: 'completed',
            isDailyPlan: false,
            dateMode: 'range',
            startDate: '2026-11-28',
            endDate: '2026-12-03',
            timeSpent: 0,
            createdAt: '',
            updatedAt: '',
          },
          {
            id: 'range-spans-entire-period',
            title: '贯穿全月已完成任务',
            status: 'completed',
            isDailyPlan: false,
            dateMode: 'range',
            startDate: '2026-11-20',
            endDate: '2027-01-05',
            timeSpent: 0,
            createdAt: '',
            updatedAt: '',
          },
        ],
      }),
      dateRange: [dayjs('2026-12-01'), dayjs('2026-12-31')],
      rangeLabel: '2026 年 12 月',
      rangeType: 'month',
      today: dayjs('2026-12-31'),
    });

    expect(model.taskSummary.completed).toBe(2);
    expect(model.taskBucketCompleted.reduce((sum, v) => sum + v, 0)).toBe(2);
    expect(model.taskBucketCompleted[0]).toBe(2);
  });

  it('HLT-11: matches case/whitespace-variant diet records to dietFavorites via normalizeFavoriteNameKey', () => {
    const model = buildStatisticsViewModel({
      data: baseDb({
        dietFavorites: [
          {
            id: 'fav-coffee',
            name: 'Coffee Latte',
            icons: [],
            tags: [],
            createdAt: '2026-06-01T00:00:00Z',
            updatedAt: '2026-06-01T00:00:00Z',
            deletedAt: null,
            lastUsedAt: '2026-06-18T08:00:00Z',
          },
        ],
        dietRecords: [
          { id: 'd1', date: '2026-06-16', time: '08:00', type: 'breakfast', name: 'coffee latte', tags: [], createdAt: '', updatedAt: '' },
          { id: 'd2', date: '2026-06-18', time: '08:30', type: 'breakfast', name: '  COFFEE   Latte ', tags: [], createdAt: '', updatedAt: '' },
        ],
      }),
      dateRange: [dayjs('2026-06-15'), dayjs('2026-06-21')],
      rangeLabel: '2026.06.15 - 06.21',
      rangeType: 'week',
      today: dayjs('2026-06-21'),
    });

    expect(model.dietFavorites).toEqual([
      { name: 'Coffee Latte', meta: '记录 2 次' },
    ]);
  });

  it('T12-02: strips :YYYY-MM-DD suffixes from recurring focus taskIds and merges all free-focus entries into one row', () => {
    const model = buildStatisticsViewModel({
      data: baseDb({
        tasks: [
          {
            id: 'rec-vocab',
            title: '每日背单词',
            status: 'todo',
            isDailyPlan: false,
            dateMode: 'recurring',
            startDate: '2026-06-15',
            recurringRule: { frequency: 'daily', interval: 1 },
            timeSpent: 0,
            createdAt: '',
            updatedAt: '',
          },
          {
            id: 'import:v1',
            title: '含冒号常规任务',
            status: 'todo',
            isDailyPlan: false,
            dateMode: 'single',
            planDate: '2026-06-16',
            timeSpent: 0,
            createdAt: '',
            updatedAt: '',
          },
        ],
        focusLogs: [
          { id: 'f1', taskId: 'rec-vocab:2026-06-15', date: '2026-06-15', startTime: '09:00', endTime: '09:30', duration: 30, tag: '学习', createdAt: '', updatedAt: '' },
          { id: 'f2', taskId: 'rec-vocab:2026-06-16', date: '2026-06-16', startTime: '09:00', endTime: '09:45', duration: 45, tag: '学习', createdAt: '', updatedAt: '' },
          { id: 'f3', taskId: 'import:v1', date: '2026-06-16', startTime: '10:00', endTime: '10:25', duration: 25, tag: '工作', createdAt: '', updatedAt: '' },
          { id: 'f4', date: '2026-06-17', startTime: '11:00', endTime: '11:20', duration: 20, tag: '自由', createdAt: '', updatedAt: '' },
          { id: 'f5', taskId: 'purged-task-1', date: '2026-06-17', startTime: '14:00', endTime: '14:15', duration: 15, tag: '自由', createdAt: '', updatedAt: '' },
          { id: 'f6', taskId: 'purged-rec:2026-06-18', date: '2026-06-18', startTime: '15:00', endTime: '15:10', duration: 10, tag: '自由', createdAt: '', updatedAt: '' },
          { id: 'f7', habitId: 'purged-habit', date: '2026-06-18', startTime: '16:00', endTime: '16:05', duration: 5, tag: '自由', createdAt: '', updatedAt: '' },
        ],
      }),
      dateRange: [dayjs('2026-06-15'), dayjs('2026-06-21')],
      rangeLabel: '2026.06.15 - 06.21',
      rangeType: 'week',
      today: dayjs('2026-06-21'),
    });

    expect(model.focusTaskRanking).toEqual([
      { name: '每日背单词', minutes: 75 },
      { name: '自由专注', minutes: 50 },
      { name: '含冒号常规任务', minutes: 25 },
    ]);
  });

  it('T12-03: maps post-midnight hours (< dayStartHour) to the right end of Today buckets without pre-08 empty bars or double counting', () => {
    const logicalBuckets = buildTodayBuckets([1], 4);
    expect(logicalBuckets.map((bucket) => bucket.label)).toEqual([
      '08时', '10时', '12时', '14时', '16时', '18时', '20时', '22时', '00时',
    ]);
    expect(logicalBuckets.at(-1)).toMatchObject({ label: '00时', hourFrom: 24, hourTo: 26 });

    // Odd dayStartHour = 5: 04:00 (end of logical day -> hour 28) and 05:00 (start of logical day -> hour 5) must stay distinct
    const oddModel = buildStatisticsViewModel({
      data: baseDb({
        settings: {
          general: {},
          schedule: { startOfWeek: 1, dayStartHour: 5 },
          focus: {},
          notifications: {},
          interface: {},
          diet: {},
        } as unknown as DBData['settings'],
        focusLogs: [
          { id: 'f-morning', date: '2026-06-21', startTime: '05:10', endTime: '05:30', duration: 20, tag: '学习', createdAt: '', updatedAt: '' },
          { id: 'f-late', date: '2026-06-21', startTime: '04:10', endTime: '04:40', duration: 30, tag: '夜学', createdAt: '', updatedAt: '' },
        ],
        waterRecords: [
          {
            id: 'w-today',
            date: '2026-06-21',
            amount: 500,
            goal: 2000,
            goalUpdatedAt: '',
            intakes: [
              { intakeId: 'i1', time: '04:20', amount: 200, createdAt: '', updatedAt: '' },
              { intakeId: 'i2', time: '10:00', amount: 300, createdAt: '', updatedAt: '' },
            ],
            createdAt: '',
            updatedAt: '',
          },
        ],
      }),
      dateRange: [dayjs('2026-06-21'), dayjs('2026-06-21').endOf('day')],
      rangeLabel: '2026.06.21（今天）',
      rangeType: 'today',
      today: dayjs('2026-06-21'),
    });

    expect(oddModel.buckets[0]).toMatchObject({ label: '05-06时', hourFrom: 4, hourTo: 6 });
    expect(oddModel.buckets.at(-1)).toMatchObject({ label: '次日04时', hourFrom: 28, hourTo: 30 });
    expect(oddModel.focusBucketSeries[0]).toBe(20);
    expect(oddModel.focusBucketSeries.at(-1)).toBe(30);
    expect(oddModel.focusBucketSeries.reduce((sum, v) => sum + v, 0)).toBe(50);
    expect(oddModel.waterBucketSeries.at(-1)).toBe(200);
    expect(oddModel.waterBucketSeries.reduce((sum, v) => sum + v, 0)).toBe(500);
  });

  it('T12-04: excludes skipped recurring task occurrences from pending count, activeTotal, and completionRate denominator', () => {
    const model = buildStatisticsViewModel({
      data: baseDb({
        tasks: [
          {
            id: 'rec-habit',
            title: '每日练习',
            status: 'todo',
            isDailyPlan: false,
            dateMode: 'recurring',
            startDate: '2026-06-15',
            recurringRule: { frequency: 'daily', interval: 1 },
            timeSpent: 0,
            createdAt: '',
            updatedAt: '',
          },
        ],
        taskOccurrences: [
          ...['2026-06-15', '2026-06-16', '2026-06-17', '2026-06-18', '2026-06-19'].map((date) => ({
            id: `rec-habit:${date}`,
            taskId: 'rec-habit',
            occurrenceDate: date,
            statusOverride: 'completed' as const,
            createdAt: '',
            updatedAt: '',
          })),
          ...['2026-06-20', '2026-06-21'].map((date) => ({
            id: `rec-habit:${date}`,
            taskId: 'rec-habit',
            occurrenceDate: date,
            statusOverride: 'skipped' as const,
            createdAt: '',
            updatedAt: '',
          })),
        ],
      }),
      dateRange: [dayjs('2026-06-15'), dayjs('2026-06-21')],
      rangeLabel: '2026.06.15 - 06.21',
      rangeType: 'week',
      today: dayjs('2026-06-21'),
    });

    expect(model.taskSummary).toEqual({
      total: 7,
      activeTotal: 5,
      completed: 5,
      skipped: 2,
      pending: 0,
    });
    expect(model.taskCompletionRate).toBe(100);
    expect(model.focusMetrics.find((m) => m.id === 'tasks-completed')?.value).toBe('5/5');
    expect(model.taskDistribution).toEqual([
      { name: '已完成', value: 5 },
      { name: '已跳过', value: 2 },
    ]);
  });

  it('T12-07: deduplicates same-day waterRecords across all views and excludes zero-net-sleep nights from both recordedNights and avgSleepDurationMinutes', () => {
    const model = buildStatisticsViewModel({
      data: baseDb({
        waterRecords: [
          { id: 'w-old', date: '2026-06-18', amount: 1200, goal: 2000, goalUpdatedAt: '', intakes: [], createdAt: '', updatedAt: '2026-06-18T08:00:00Z' },
          { id: 'w-new', date: '2026-06-18', amount: 2100, goal: 2000, goalUpdatedAt: '', intakes: [], createdAt: '', updatedAt: '2026-06-18T20:00:00Z' },
        ],
        sleepRecords: [
          { id: 's-valid', date: '2026-06-17', bedTime: '23:00', wakeTime: '07:00', duration: 480, sleepLatencyMinutes: 0, quality: 5, tags: [], createdAt: '', updatedAt: '' },
          { id: 's-zero-net', date: '2026-06-18', bedTime: '23:00', wakeTime: '23:30', duration: 30, sleepLatencyMinutes: 30, quality: 2, tags: [], createdAt: '', updatedAt: '' },
        ],
      }),
      dateRange: [dayjs('2026-06-15'), dayjs('2026-06-21')],
      rangeLabel: '2026.06.15 - 06.21',
      rangeType: 'week',
      today: dayjs('2026-06-21'),
    });

    expect(model.waterGoalStats).toEqual({ goalDays: 1, recordedDays: 1, totalMl: 2100 });
    expect(model.dietMetrics.find((m) => m.id === 'water-total')?.value).toBe('2100');
    expect(model.waterTrend.find((p) => p.date === '2026-06-18')?.value).toBe(2100);
    expect(model.waterBucketSeries[3]).toBe(2100);
    expect(model.avgWaterPerDay).toBe(300);

    expect(model.sleepRecordedNights).toBe(1);
    expect(model.sleepAvgDurationMinutes).toBe(480);
    expect(model.sleepMetrics.find((m) => m.id === 'sleep-records')?.value).toBe('1');
    expect(model.sleepMetrics.find((m) => m.id === 'sleep-duration')?.value).toBe('8h');

    // T11-07: settings.diet.dailyWaterGoal clamped to 500..5000 in Statistics view model
    const highGoalModel = buildStatisticsViewModel({
      data: baseDb({
        settings: {
          general: {},
          schedule: { startOfWeek: 1 },
          focus: {},
          notifications: {},
          interface: {},
          diet: { dailyWaterGoal: 12000 },
        } as unknown as DBData['settings'],
      }),
      dateRange: [dayjs('2026-06-15'), dayjs('2026-06-21')],
      rangeLabel: '2026.06.15 - 06.21',
      rangeType: 'week',
      today: dayjs('2026-06-21'),
    });
    expect(highGoalModel.waterGoal).toBe(5000);

    const lowGoalModel = buildStatisticsViewModel({
      data: baseDb({
        settings: {
          general: {},
          schedule: { startOfWeek: 1 },
          focus: {},
          notifications: {},
          interface: {},
          diet: { dailyWaterGoal: 100 },
        } as unknown as DBData['settings'],
      }),
      dateRange: [dayjs('2026-06-15'), dayjs('2026-06-21')],
      rangeLabel: '2026.06.15 - 06.21',
      rangeType: 'week',
      today: dayjs('2026-06-21'),
    });
    expect(lowGoalModel.waterGoal).toBe(500);
  });

  it('T12-12: normalizes swapped task startDate/endDate before overdue evaluation and tracks not_due vs missed in 7-day habitMatrix', () => {
    const model = buildStatisticsViewModel({
      data: baseDb({
        tasks: [
          {
            id: 'swapped-future',
            title: '倒置未来区间任务',
            status: 'todo',
            isDailyPlan: false,
            dateMode: 'range',
            startDate: '2026-06-25',
            endDate: '2026-06-15',
            timeSpent: 0,
            createdAt: '',
            updatedAt: '',
          },
          {
            id: 'swapped-past',
            title: '倒置已逾期任务',
            status: 'todo',
            isDailyPlan: false,
            dateMode: 'range',
            startDate: '2026-06-17',
            endDate: '2026-06-10',
            timeSpent: 0,
            createdAt: '',
            updatedAt: '',
          },
        ],
        habits: [
          {
            id: 'h-mwf',
            title: '周一三五训练',
            type: 'boolean',
            goal: 1,
            unit: '次',
            frequency: { type: 'weekly', days: [1, 3, 5] },
            archived: false,
            createdAt: '2026-06-01T00:00:00.000Z',
          },
        ],
        habitRecords: [
          // 2026-06-15 周一打卡，2026-06-17 周三未打卡，2026-06-16 周二休息日
          { id: 'hr-mon', habitId: 'h-mwf', date: '2026-06-15', value: 1, completed: true, createdAt: '', updatedAt: '' },
        ],
      }),
      dateRange: [dayjs('2026-06-15'), dayjs('2026-06-21')],
      rangeLabel: '2026.06.15 - 06.21',
      rangeType: 'week',
      today: dayjs('2026-06-18'),
    });

    // 倒置区间任务：2026-06-15..2026-06-25 在 today=2026-06-18 时不得误判逾期
    expect(model.taskOverdueCount).toBe(1);
    expect(model.taskOverdueItems.some((item) => item.title === '倒置未来区间任务' && item.meta.includes('逾期'))).toBe(false);
    expect(model.taskOverdueItems.some((item) => item.title === '倒置未来区间任务' && item.meta === '2026-06-15')).toBe(true);
    expect(model.taskOverdueItems.some((item) => item.title === '倒置已逾期任务' && item.meta === '已逾期 1 天')).toBe(true);

    // 最近 7 天（2026-06-12..2026-06-18）矩阵：06-12(五)=missed, 06-13(六)=not_due, 06-14(日)=not_due, 06-15(一)=done, 06-16(二)=not_due, 06-17(三)=missed, 06-18(四)=not_due
    expect(model.habitMatrix).toHaveLength(1);
    expect(model.habitMatrix[0].cells).toEqual([
      { date: '2026-06-12', status: 'missed' },
      { date: '2026-06-13', status: 'not_due' },
      { date: '2026-06-14', status: 'not_due' },
      { date: '2026-06-15', status: 'done' },
      { date: '2026-06-16', status: 'not_due' },
      { date: '2026-06-17', status: 'missed' },
      { date: '2026-06-18', status: 'not_due' },
    ]);
  });

  it('LM-022 (Q6): filters future focus, sleep, diet, water, and progress records beyond todayStr', () => {
    const model = buildStatisticsViewModel({
      data: baseDb({
        focusLogs: [
          { id: 'f-past', date: '2026-06-16', startTime: '09:00', endTime: '10:00', duration: 60, tag: '学习', createdAt: '', updatedAt: '' },
          { id: 'f-future', date: '2026-06-20', startTime: '09:00', endTime: '11:00', duration: 120, tag: '学习', createdAt: '', updatedAt: '' },
        ],
        sleepRecords: [
          { id: 's-past', date: '2026-06-16', bedTime: '23:00', wakeTime: '07:00', duration: 480, quality: 4, tags: [], createdAt: '', updatedAt: '' },
          { id: 's-future', date: '2026-06-20', bedTime: '23:00', wakeTime: '05:00', duration: 360, quality: 2, tags: [], createdAt: '', updatedAt: '' },
        ],
        waterRecords: [
          { id: 'w-past', date: '2026-06-16', amount: 1500, goal: 2000, goalUpdatedAt: '', intakes: [], createdAt: '', updatedAt: '' },
          { id: 'w-future', date: '2026-06-20', amount: 2500, goal: 2000, goalUpdatedAt: '', intakes: [], createdAt: '', updatedAt: '' },
        ],
        dietRecords: [
          { id: 'd-past', date: '2026-06-16', time: '12:00', type: 'lunch', name: '午饭', tags: [], feeling: 'perfect', createdAt: '', updatedAt: '' },
          { id: 'd-future', date: '2026-06-20', time: '12:00', type: 'lunch', name: '未来餐', tags: [], feeling: 'perfect', createdAt: '', updatedAt: '' },
        ],
      }),
      dateRange: [dayjs('2026-06-15'), dayjs('2026-06-21')],
      rangeLabel: '2026.06.15 - 06.21',
      rangeType: 'week',
      today: dayjs('2026-06-17'),
    });

    expect(model.elapsedDaysCount).toBe(3);
    expect(model.focusTotalMinutes).toBe(60);
    expect(model.focusMetrics.find((m) => m.id === 'daily-focus')?.value).toBe('20');
    expect(model.dietMetrics.find((m) => m.id === 'water-total')?.value).toBe('1500');
    expect(model.avgWaterPerDay).toBe(500);
    expect(model.sleepAvgDurationMinutes).toBe(480);
    expect(model.dietRecordCount).toBe(1);
  });

  it('TM-41: ignores stale endDate on dateMode === single tasks in statistics overdue and bucketing', () => {
    const model = buildStatisticsViewModel({
      data: baseDb({
        tasks: [
          {
            id: 't-single-stale',
            title: '单日残留结束日任务',
            status: 'todo',
            dateMode: 'single',
            planDate: '2026-06-15',
            startDate: '2026-06-15',
            endDate: '2026-06-25',
            isDailyPlan: false,
            timeSpent: 0,
            createdAt: '2026-06-15T00:00:00.000Z',
            updatedAt: '2026-06-15T00:00:00.000Z',
          },
        ],
      }),
      dateRange: [dayjs('2026-06-15'), dayjs('2026-06-21')],
      rangeLabel: '2026.06.15 - 06.21',
      rangeType: 'week',
      today: dayjs('2026-06-18'),
    });

    expect(model.taskOverdueCount).toBe(1);
    expect(model.taskOverdueItems).toEqual([
      expect.objectContaining({ title: '单日残留结束日任务', meta: '已逾期 3 天' }),
    ]);
  });

  it('TM-52: aligns previous custom comparison range end to elapsedDays when range extends into future', () => {
    const prev = buildPrevRangeFocusMinutes({
      data: {
        focusLogs: [
          { id: 'prev-in', date: '2026-05-05', startTime: '09:00', endTime: '10:00', duration: 60, tag: '学习', createdAt: '', updatedAt: '' },
          { id: 'prev-after', date: '2026-05-20', startTime: '09:00', endTime: '12:00', duration: 180, tag: '学习', createdAt: '', updatedAt: '' },
        ],
      },
      rangeType: 'custom',
      dateRange: [dayjs('2026-06-01'), dayjs('2026-06-30')],
      today: dayjs('2026-06-10'),
    });

    expect(prev.range[0].format('YYYY-MM-DD')).toBe('2026-05-02');
    expect(prev.range[1].format('YYYY-MM-DD')).toBe('2026-05-11');
    expect(prev.focusMinutes).toBe(60);
  });

  it('aggregates net positive progress deltas consistently across heatmap intensity, tooltips, projects, and heatRecentStreakDays', () => {
    const progressRecords: ProgressRecord[] = [
      // 2026-06-21: minute rollback (+10m / -10m -> net 0)
      { id: 'm-pos', taskId: 'proj-a', date: '2026-06-21', delta: 10, unitType: 'minute', createdAt: '', updatedAt: '' },
      { id: 'm-neg', taskId: 'proj-a', date: '2026-06-21', delta: -10, unitType: 'minute', createdAt: '', updatedAt: '' },
      // 2026-06-20: partial count rollback (+10 / -6 -> net +4)
      { id: 'c-pos', taskId: 'proj-a', date: '2026-06-20', delta: 10, unitType: 'count', createdAt: '', updatedAt: '' },
      { id: 'c-neg', taskId: 'proj-a', date: '2026-06-20', delta: -6, unitType: 'count', createdAt: '', updatedAt: '' },
      // 2026-06-19: proj-a fully rolled back (+5 / -5) while proj-b has net +2
      { id: 'a-pos', taskId: 'proj-a', date: '2026-06-19', delta: 5, unitType: 'count', createdAt: '', updatedAt: '' },
      { id: 'a-neg', taskId: 'proj-a', date: '2026-06-19', delta: -5, unitType: 'count', createdAt: '', updatedAt: '' },
      { id: 'b-pos', taskId: 'proj-b', date: '2026-06-19', delta: 2, unitType: 'count', createdAt: '', updatedAt: '' },
    ];

    const taskNameById = new Map<string, string>([
      ['proj-a', '项目甲'],
      ['proj-b', '项目乙'],
    ]);

    const cells = buildProgressHeatmapCells(progressRecords, '60', today, taskNameById);
    const byDate = new Map(cells.map((cell) => [cell.date, cell]));

    expect(byDate.get('2026-06-21')).toMatchObject({
      value: 0,
      level: 0,
      totalMinutes: 0,
      recordCount: 0,
      projects: '当天未记录推进',
    });
    expect(byDate.get('2026-06-20')).toMatchObject({
      value: 4,
      totalCount: 4,
      recordCount: 1,
      projects: '项目甲',
    });
    expect(byDate.get('2026-06-19')).toMatchObject({
      value: 2,
      totalCount: 2,
      recordCount: 1,
      projects: '项目乙',
    });

    // heatRecentStreakDays ignores rolled-back net-zero 2026-06-21 and starts streak cleanly from 2026-06-20 & 2026-06-19
    const model = buildStatisticsViewModel({
      data: baseDb({
        tasks: [
          { ...makeTask('proj-a', false), title: '项目甲' },
          { ...makeTask('proj-b', false), title: '项目乙' },
        ],
        progressRecords,
      }),
      dateRange: [dayjs('2026-06-15'), dayjs('2026-06-21')],
      rangeLabel: '2026.06.15 - 06.21',
      rangeType: 'week',
      today,
    });
    // Because 2026-06-21 has net 0 progress, streak starts from 2026-06-20 -> 2 consecutive days (06-20, 06-19), NOT 3
    expect(model.heatRecentStreakDays).toBe(2);
  });

  it('Round 4: trims focus tag whitespace to match DailySummaryExport (merging padded tags and mapping blank tags to 无标签)', () => {
    const model = buildStatisticsViewModel({
      data: baseDb({
        focusLogs: [
          { id: 'f1', date: '2026-06-18', startTime: '09:00', endTime: '09:30', duration: 30, tag: '  工作  ', createdAt: '', updatedAt: '' },
          { id: 'f2', date: '2026-06-18', startTime: '10:00', endTime: '10:20', duration: 20, tag: '工作', createdAt: '', updatedAt: '' },
          { id: 'f3', date: '2026-06-18', startTime: '11:00', endTime: '11:15', duration: 15, tag: '   ', createdAt: '', updatedAt: '' },
        ],
      }),
      dateRange: [dayjs('2026-06-15'), dayjs('2026-06-21')],
      rangeLabel: '2026.06.15 - 06.21',
      rangeType: 'week',
      today,
    });

    expect(model.focusDistribution).toEqual([
      { name: '工作', value: 50 },
      { name: '无标签', value: 15 },
    ]);
  });
});
