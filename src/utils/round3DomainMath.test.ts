import dayjs from 'dayjs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildSleepRegularity,
  buildStatisticsViewModel,
  buildWaterGoalStats,
} from '../pages/Statistics/statisticsMetrics';
import { calculateSleepTrendMetricsFromRecords } from '../services/wellnessTrends';
import { computeSleepKpis } from '../pages/HealthRecord/components/healthMetrics';
import { resolveTaskProgressMetrics } from '../services/taskProgressMetrics';
import { matchesRecurringTaskOnDate, resolveRecurringOccurrenceTask } from '../services/recurringTasks';
import { getTaskDateRangeViews } from '../services/recurringTaskRangeSummary';
import { isRegularTaskVisibleOnDate } from './taskDateVisibility';
import { buildFocusLogDraftFromForm, isFocusLogCrossMidnight } from './focusLogForm';
import { isHabitDueOnDate } from './habitSchedule';
import { summarizeRecordDensity } from '../services/recordDensity';
import { addDays } from '../shared/ai/datePhraseLexicon';
import { isWeeklyReflectionDue } from '../services/weeklyReflectionSchedule';
import { resolveCalendarReflectionAnchor, resolveReflectionWindow } from '../services/reflectionWindow';
import type { DBData, Habit, SleepRecord, Task } from '../types';

afterEach(() => {
  vi.useRealTimers();
});

const makeSleep = (overrides: Partial<SleepRecord>): SleepRecord => ({
  id: 's1',
  date: '2026-05-10',
  bedTime: '23:00',
  wakeTime: '07:00',
  duration: 480,
  quality: 4,
  tags: [],
  naps: [],
  createdAt: '2026-05-10T08:00:00.000Z',
  updatedAt: '2026-05-10T08:00:00.000Z',
  deletedAt: null,
  ...overrides,
});

describe('round3 Slice D: domain math, recurring tasks & boundary dates', () => {
  it('Q-04 & Q-05 & Q-06 & Q-14: net sleep dedupe, antipodal regularity/null mean, active streak, takeout & water stats, progress clamp', () => {
    const antipodal = [
      makeSleep({ id: 'a1', date: '2026-05-10', bedTime: '00:00', wakeTime: '08:00' }),
      makeSleep({ id: 'a2', date: '2026-05-09', bedTime: '12:00', wakeTime: '20:00' }),
    ];
    expect(buildSleepRegularity(antipodal)).toEqual({ sd: 360, label: '波动大' });
    const kpis = computeSleepKpis(antipodal, '2026-05-10');
    expect(kpis.avgBedMin).toBeNull();
    expect(kpis.avgWakeMin).toBeNull();
    const trend = calculateSleepTrendMetricsFromRecords(antipodal);
    expect(trend.bedTimeRegularityDeltaMinutes).toBe(360);
    expect(trend.wakeTimeRegularityDeltaMinutes).toBe(360);

    const waterStats = buildWaterGoalStats(
      [
        { id: 'w1', date: '2026-05-10', amount: 0, goal: 2000, createdAt: '2026-05-10T01:00:00Z', updatedAt: '2026-05-10T01:00:00Z' },
        { id: 'w2', date: '2026-05-09', amount: 1200, goal: 2000, createdAt: '2026-05-09T01:00:00Z', updatedAt: '2026-05-09T01:00:00Z' },
        { id: 'w3', date: '2026-05-09', amount: 2200, goal: 2000, createdAt: '2026-05-09T02:00:00Z', updatedAt: '2026-05-09T02:00:00Z' },
      ],
      ['2026-05-09', '2026-05-10'],
      2000,
    );
    expect(waterStats).toEqual({ goalDays: 1, recordedDays: 1, totalMl: 2200 });

    const model = buildStatisticsViewModel({
      data: {
        tasks: [
          {
            id: 'proj-1',
            title: 'Project 1',
            status: 'todo',
            isDailyPlan: false,
            timeSpent: 0,
            dateMode: 'progress',
            progressConfig: { type: 'count', total: 10, unit: '次', currentCount: 1 },
            createdAt: '2026-05-01T00:00:00Z',
            updatedAt: '2026-05-01T00:00:00Z',
          },
        ],
        habits: [],
        habitRecords: [],
        focusLogs: [],
        courses: [],
        countdowns: [],
        journals: {},
        sleepRecords: [
          makeSleep({ id: 'd1', date: '2026-05-10', duration: 430, sleepLatencyMinutes: 30, updatedAt: '2026-05-10T09:00:00Z' }),
          makeSleep({ id: 'd1-old', date: '2026-05-10', duration: 500, sleepLatencyMinutes: 0, updatedAt: '2026-05-10T08:00:00Z' }),
          makeSleep({ id: 'd-zero', date: '2026-05-09', duration: 0 }),
        ],
        dietRecords: [
          { id: 'm1', date: '2026-05-10', type: 'lunch', name: '便当', tags: ['takeout', 'restaurant'], cost: 25, createdAt: '2026-05-10T04:00:00Z', updatedAt: '2026-05-10T04:00:00Z' },
        ],
        waterRecords: [],
        weeklyReviews: [],
        progressRecords: [
          { id: 'p1', taskId: 'proj-1', date: '2026-05-09', delta: 1, unitType: 'count', source: 'manual', createdAt: '2026-05-09T04:00:00Z', updatedAt: '2026-05-09T04:00:00Z' },
        ],
        settings: {},
      } as unknown as DBData,
      dateRange: [dayjs('2026-05-04'), dayjs('2026-05-10')],
      rangeLabel: '本周',
      rangeType: 'week',
      today: dayjs('2026-05-10'),
    });
    expect(model.sleepRecordedNights).toBe(1);
    expect(model.sleepGoalRate).toBe(0); // 430 - 30 = 400 < 420
    expect(model.heatRecentStreakDays).toBe(1);
    expect(model.takeoutSplit).toEqual([
      { name: '自煮', value: 0 },
      { name: '外食', value: 100 },
    ]);

    const clamped = resolveTaskProgressMetrics(
      {
        id: 'proj-neg',
        title: 'Neg',
        status: 'todo',
        isDailyPlan: false,
        timeSpent: -10,
        createdAt: '2026-05-01T00:00:00Z',
        updatedAt: '2026-05-01T00:00:00Z',
        dateMode: 'progress',
        progressConfig: { type: 'time', total: 60, unit: '分钟', currentCount: 0 },
      } as Task,
      '2026-05-10',
    );
    expect(clamped?.percent).toBe(0);
  });

  it('Q-08 & Q-13: recurring anchor fallback, invalid until, non-rescheduled occurrence check, reversed range & regular visibility', () => {
    const recurring: Task = {
      id: 'rec-1',
      title: 'Weekly',
      status: 'todo',
      isDailyPlan: false,
      timeSpent: 0,
      dateMode: 'recurring',
      planDate: '2026-05-01',
      recurringRule: { frequency: 'daily', interval: 1 },
      createdAt: '2026-05-01T00:00:00Z',
      updatedAt: '2026-05-01T00:00:00Z',
    };
    expect(matchesRecurringTaskOnDate(recurring, '2026-05-03')).toBe(true);
    expect(
      matchesRecurringTaskOnDate(
        { ...recurring, recurringRule: { frequency: 'daily', interval: 1, until: 'not-a-date' } },
        '2026-05-03',
      ),
    ).toBe(false);
    expect(isRegularTaskVisibleOnDate(recurring, '2026-05-01')).toBe(false);

    // Occurrence without effectiveDate must obey matchesRecurringTaskOnDate
    expect(
      resolveRecurringOccurrenceTask(
        {
          tasks: [{ ...recurring, recurringRule: { frequency: 'daily', interval: 2 } }],
          taskOccurrences: [
            {
              id: 'rec-1:2026-05-02',
              taskId: 'rec-1',
              occurrenceDate: '2026-05-02',
              statusOverride: 'completed',
              createdAt: '2026-05-02T00:00:00Z',
              updatedAt: '2026-05-02T00:00:00Z',
            },
          ],
        },
        'rec-1',
        '2026-05-02',
      ),
    ).toBeUndefined();

    const singleTask: Task = {
      id: 's1',
      title: 'Single',
      status: 'todo',
      isDailyPlan: false,
      timeSpent: 0,
      dateMode: 'single',
      planDate: '2026-05-05',
      startDate: '2026-05-02',
      createdAt: '2026-05-01T00:00:00Z',
      updatedAt: '2026-05-01T00:00:00Z',
    };
    expect(getTaskDateRangeViews({ tasks: [singleTask], taskOccurrences: [] }, { startDate: '2026-05-06', endDate: '2026-05-04' })).toEqual([]);
    // CAL-22: startDate takes precedence over stale planDate in range summary views
    expect(getTaskDateRangeViews({ tasks: [singleTask], taskOccurrences: [] }, { startDate: '2026-05-02', endDate: '2026-05-02' }).map((t) => t.id)).toEqual(['s1']);
  });

  it('Q-09: focusLogForm parses numeric times and rejects 00:00->24:00 identical clock wrap', () => {
    expect(isFocusLogCrossMidnight('9:00', '10:00', 0)).toBe(false);
    expect(isFocusLogCrossMidnight('23:00', '9:00', 0)).toBe(true);
    expect(() => buildFocusLogDraftFromForm({
      date: '2026-05-10',
      startTime: '00:00',
      endTime: '24:00',
      duration: 60,
      tag: 'Wrap',
    })).toThrow('开始时间与结束时间不能相同');
  });

  it('Q-11 & Q-12 & Q-15: habit pure date, recordDensity guards, addDays non-finite, weekly reflection invalid date & dayStartHour', () => {
    const habit: Habit = {
      id: 'h1',
      title: 'Stretch',
      type: 'boolean',
      goal: 1,
      unit: '次',
      frequency: { type: 'custom', interval: 2 },
      createdAt: '2026-05-10',
      updatedAt: '2026-05-10',
    };
    expect(isHabitDueOnDate(habit, '2026-05-10', 6)).toBe(true);
    expect(isHabitDueOnDate({ ...habit, createdAt: '2026-02-30' }, '2026-05-10', 0)).toBe(false);

    expect(addDays('2026-05-10', Number.NaN)).toBeNull();
    const density = summarizeRecordDensity(
      {
        habitRecords: [
          { id: 'hr1', habitId: 'h1', date: '2026-05-10', value: 1, completed: true, createdAt: '2026-05-10', updatedAt: '2026-05-10' },
        ],
        sleepRecords: [],
        dietRecords: [],
        waterRecords: [],
        focusLogs: [],
        journals: {},
      },
      { activeDate: '2026-05-10', lookbackDays: Number.NaN, topN: Number.POSITIVE_INFINITY },
    );
    expect(density.totalRecords).toBe(1);
    expect(density.topDays).toHaveLength(1);

    // Invalid lastPromptedDate must not permanently silence weekly reflection
    expect(
      isWeeklyReflectionDue(
        { enabled: true, weekday: 'sunday', lastPromptedDate: 'not-a-date' },
        '2026-05-10',
        [],
      ),
    ).toBe(true);

    // dayStartHour shifts fallback logical today at 02:00 local time
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 4, 10, 2, 0, 0));
    expect(resolveReflectionWindow('invalid', 4)).toEqual({
      weekStart: '2026-05-03',
      weekEnd: '2026-05-09',
    });
    expect(resolveCalendarReflectionAnchor('invalid', 'invalid', 4)).toBe('2026-05-09');
  });
});
