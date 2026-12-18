import dayjs from 'dayjs';
import { describe, expect, it } from 'vitest';

import type { DBData, DietRecord, FocusLog, Habit, HabitRecord, ProgressRecord, SleepRecord, Task } from '../../types';
import {
  buildBedTimeDistribution,
  buildDayBuckets,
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
  buildWaterGoalStats,
} from './statisticsMetrics';
import { enumerateDatesInRange, isCustomRangeDateDisabled, resolveRangeDaysCount } from './statisticsRange';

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

  it('splits short custom ranges by day and long ones by week', () => {
    const byDay = buildStatBuckets('custom', [dayjs('2026-06-01'), dayjs('2026-06-05')]);
    expect(byDay).toHaveLength(5);

    const byWeek = buildStatBuckets('custom', [dayjs('2026-05-01'), dayjs('2026-06-30')]);
    expect(byWeek.length).toBeGreaterThan(4);
    expect(byWeek[0].label).toContain('周');
  });
});

describe('睡眠派生', () => {
  const makeSleep = (date: string, bedTime: string, quality: number, tags: string[] = []): SleepRecord => ({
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
      startOfWeek: 1,
    });
    expect(weekCompare.focusMinutes).toBe(75);

    const monthCompare = buildPrevRangeFocusMinutes({
      data: data as never,
      rangeType: 'month',
      dateRange: [dayjs('2026-06-01'), dayjs('2026-06-30')],
      startOfWeek: 1,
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
  const slotLog = (date: string, startTime: string, duration: number): FocusLog => ({
    id: `slot-${date}-${startTime}`,
    date,
    startTime,
    endTime: '23:59',
    duration,
    tag: '学习',
    createdAt: '',
    updatedAt: '',
  });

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
    },
    ...overrides,
  });

  const makeTask = (id: string, completed: boolean): Task => ({
    id,
    title: `项目 ${id}`,
    status: completed ? 'completed' : 'todo',
    isDailyPlan: false,
    timeSpent: 0,
    scene: 'project',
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
    expect(isCustomRangeDateDisabled(dayjs('2027-01-01'), anchor)).toBe(true);
    expect(isCustomRangeDateDisabled(dayjs('2025-01-01'), anchor)).toBe(true);
    expect(isCustomRangeDateDisabled(dayjs('2025-01-02'), anchor)).toBe(false);
    expect(isCustomRangeDateDisabled(dayjs('2028-01-01'), null)).toBe(false);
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
});
