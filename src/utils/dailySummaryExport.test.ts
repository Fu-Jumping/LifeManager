import dayjs from 'dayjs';
import { describe, expect, it } from 'vitest';
import type { DBData } from '../types';
import {
  buildDailySummaryDisplayFocusLogs,
  buildDailySummaryExportData,
  getTomorrowPlanTasks,
  resolveDailySummaryLogicalDate,
} from './dailySummaryExport';

describe('dailySummaryExport', () => {
  it('resolves logical date using dayStartHour', () => {
    expect(resolveDailySummaryLogicalDate(dayjs('2026-12-18T02:15:00'), 3)).toBe('2026-12-17');
    expect(resolveDailySummaryLogicalDate(dayjs('2026-12-18T03:00:00'), 3)).toBe('2026-12-18');
  });

  it('filters out soft-deleted sleep and water records when building export data', () => {
    const dbData: DBData = {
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
      dietRecords: [],
      sleepRecords: [
        {
          id: 'sleep-deleted',
          date: '2026-12-17',
          bedTime: '23:00',
          wakeTime: '06:00',
          duration: 420,
          quality: 2,
          tags: [],
          createdAt: '2026-12-17T06:00:00.000Z',
          updatedAt: '2026-12-17T06:10:00.000Z',
          deletedAt: '2026-12-17T06:10:00.000Z',
        },
        {
          id: 'sleep-active',
          date: '2026-12-17',
          bedTime: '23:30',
          wakeTime: '07:30',
          duration: 480,
          quality: 5,
          tags: [],
          createdAt: '2026-12-17T07:30:00.000Z',
          updatedAt: '2026-12-17T07:30:00.000Z',
          deletedAt: null,
        },
      ],
      waterRecords: [
        {
          id: 'water:2026-12-17:deleted',
          date: '2026-12-17',
          amount: 500,
          goal: 2000,
          goalUpdatedAt: '2026-12-17T08:00:00.000Z',
          intakes: [],
          createdAt: '2026-12-17T08:00:00.000Z',
          updatedAt: '2026-12-17T09:00:00.000Z',
          deletedAt: '2026-12-17T09:00:00.000Z',
        },
      ],
    };

    const result = buildDailySummaryExportData(dbData, '2026-12-17');

    expect(result.sleep?.id).toBe('sleep-active');
    expect(result.waterRecord).toBeUndefined();
  });

  it('excludes archived and project tasks from tomorrowTasks and stats.tomorrow', () => {
    const dbData: DBData = {
      tasks: [
        {
          id: 'valid-tomorrow',
          title: 'Valid Tomorrow',
          status: 'todo',
          isDailyPlan: true,
          planDate: '2026-12-18',
          timeSpent: 0,
          createdAt: '2026-12-17T08:00:00.000Z',
          updatedAt: '2026-12-17T08:00:00.000Z',
        },
        {
          id: 'archived-tomorrow',
          title: 'Archived Tomorrow',
          status: 'todo',
          isDailyPlan: true,
          planDate: '2026-12-18',
          archived: true,
          timeSpent: 0,
          createdAt: '2026-12-17T08:00:00.000Z',
          updatedAt: '2026-12-17T08:00:00.000Z',
        },
        {
          id: 'project-tomorrow',
          title: 'Project Tomorrow',
          status: 'todo',
          isDailyPlan: false,
          dateMode: 'progress',
          planDate: '2026-12-18',
          progressConfig: { type: 'count', total: 5, currentCount: 1, unit: '章' },
          timeSpent: 0,
          createdAt: '2026-12-17T08:00:00.000Z',
          updatedAt: '2026-12-17T08:00:00.000Z',
        },
      ],
      habits: [],
      habitRecords: [],
      focusLogs: [],
      countdowns: [],
      journals: {},
      courses: [],
      courseExceptions: [],
      semesters: [],
      weeklyReviews: [],
      dietRecords: [],
      sleepRecords: [],
      waterRecords: [],
    };

    const result = buildDailySummaryExportData(dbData, '2026-12-17');
    expect(result.tomorrowTasks.map((t) => t.id)).toEqual(['valid-tomorrow']);
    expect(result.stats.tomorrow).toBe(1);
  });

  it('sorts focus logs by logical day minutes and keeps slice startTime/endTime intact for cross-midnight sessions', () => {
    const displayed = buildDailySummaryDisplayFocusLogs(
      [
        {
          id: 'early',
          date: '2026-12-17',
          startTime: '01:00',
          endTime: '02:00',
          duration: 60,
          tag: '凌晨',
        },
        {
          id: 'morning',
          date: '2026-12-17',
          startTime: '09:00',
          endTime: '10:00',
          duration: 60,
          tag: '上午',
        },
        {
          id: 'cross-1',
          sessionId: 'sess-cross',
          date: '2026-12-17',
          startTime: '23:30',
          endTime: '00:00',
          duration: 30,
          tag: '跨夜',
        },
        {
          id: 'cross-2',
          sessionId: 'sess-cross',
          date: '2026-12-18',
          startTime: '00:00',
          endTime: '00:30',
          duration: 30,
          tag: '跨夜',
        },
      ],
      '2026-12-17',
      4,
    );

    expect(displayed.map((log) => log.id)).toEqual(['morning', 'cross-1', 'early']);
    expect(displayed[1]).toMatchObject({
      startTime: '23:30',
      endTime: '00:00',
      sessionStartTime: '23:30',
      sessionEndTime: '00:30',
    });
  });

  it('includes only incomplete regular, range, and recurring tasks in getTomorrowPlanTasks (D-05)', () => {
    const tomorrowTasks = getTomorrowPlanTasks(
      {
        tasks: [
          {
            id: 'single-start-only',
            title: '仅 startDate',
            status: 'todo',
            dateMode: 'single',
            startDate: '2026-12-18',
            isDailyPlan: false,
            timeSpent: 0,
            createdAt: '2026-12-17T08:00:00.000Z',
            updatedAt: '2026-12-17T08:00:00.000Z',
          },
          {
            id: 'completed-tomorrow',
            title: '已完成',
            status: 'completed',
            dateMode: 'single',
            planDate: '2026-12-18',
            isDailyPlan: false,
            timeSpent: 0,
            createdAt: '2026-12-17T08:00:00.000Z',
            updatedAt: '2026-12-17T08:00:00.000Z',
          },
          {
            id: 'range-tomorrow',
            title: '跨天区间',
            status: 'todo',
            dateMode: 'range',
            startDate: '2026-12-17',
            endDate: '2026-12-19',
            isDailyPlan: false,
            timeSpent: 0,
            createdAt: '2026-12-17T08:00:00.000Z',
            updatedAt: '2026-12-17T08:00:00.000Z',
          },
          {
            id: 'recurring-tomorrow',
            title: '每日重复',
            status: 'todo',
            dateMode: 'recurring',
            startDate: '2026-12-10',
            recurringRule: { frequency: 'daily', interval: 1 },
            isDailyPlan: false,
            timeSpent: 0,
            createdAt: '2026-12-10T08:00:00.000Z',
            updatedAt: '2026-12-10T08:00:00.000Z',
          },
        ],
        taskOccurrences: [],
      },
      '2026-12-17',
    );

    expect(tomorrowTasks.map((task) => task.id)).toEqual([
      'single-start-only',
      'range-tomorrow',
      'recurring-tomorrow:2026-12-18',
    ]);
  });

  it('HLT-12: forwards dayStartHour to getDailyProjectCollections for late-night projects without explicit startDate', () => {
    const lateNightCreatedAt = new Date(2026, 11, 18, 1, 30, 0).toISOString();
    const dbData: DBData = {
      tasks: [
        {
          id: 'proj-late-night',
          title: '深夜新建项目',
          status: 'todo',
          isDailyPlan: false,
          dateMode: 'progress',
          progressConfig: { type: 'count', total: 10, currentCount: 2, unit: '章' },
          projectMeta: { kind: 'continuous', status: 'in_progress' },
          timeSpent: 0,
          createdAt: lateNightCreatedAt,
          updatedAt: lateNightCreatedAt,
        },
      ],
      habits: [],
      habitRecords: [],
      focusLogs: [],
      countdowns: [],
      journals: {},
      courses: [],
      courseExceptions: [],
      semesters: [],
      weeklyReviews: [],
      dietRecords: [],
      sleepRecords: [],
      waterRecords: [],
      settings: {
        general: {},
        schedule: { startOfWeek: 1, dayStartHour: 4 },
        focus: {},
        notifications: {},
        interface: {},
        diet: {},
      } as DBData['settings'],
    };

    const resultWithDayStart = buildDailySummaryExportData(dbData, '2026-12-17');
    expect(resultWithDayStart.tasks.map((task) => task.id)).toContain('proj-late-night');

    const resultWithZeroDayStart = buildDailySummaryExportData(dbData, '2026-12-17', 0);
    expect(resultWithZeroDayStart.tasks.map((task) => task.id)).not.toContain('proj-late-night');
  });

  it('T05-04 & T12-04: deduplicates sleep records by date and excludes skipped recurring occurrences from tasks and completion', () => {
    const dbData: DBData = {
      tasks: [
        {
          id: 'rec-done',
          title: '每日打卡',
          status: 'todo',
          isDailyPlan: false,
          dateMode: 'recurring',
          startDate: '2026-12-10',
          recurringRule: { frequency: 'daily', interval: 1 },
          timeSpent: 0,
          createdAt: '2026-12-10T08:00:00.000Z',
          updatedAt: '2026-12-10T08:00:00.000Z',
        },
        {
          id: 'rec-skip',
          title: '今日跳过项',
          status: 'todo',
          isDailyPlan: false,
          dateMode: 'recurring',
          startDate: '2026-12-10',
          recurringRule: { frequency: 'daily', interval: 1 },
          timeSpent: 0,
          createdAt: '2026-12-10T08:00:00.000Z',
          updatedAt: '2026-12-10T08:00:00.000Z',
        },
      ],
      taskOccurrences: [
        {
          id: 'rec-done:2026-12-17',
          taskId: 'rec-done',
          occurrenceDate: '2026-12-17',
          statusOverride: 'completed',
          createdAt: '2026-12-17T08:00:00.000Z',
          updatedAt: '2026-12-17T08:00:00.000Z',
        },
        {
          id: 'rec-skip:2026-12-17',
          taskId: 'rec-skip',
          occurrenceDate: '2026-12-17',
          statusOverride: 'skipped',
          createdAt: '2026-12-17T08:00:00.000Z',
          updatedAt: '2026-12-17T08:00:00.000Z',
        },
      ],
      habits: [],
      habitRecords: [],
      focusLogs: [],
      countdowns: [],
      journals: {},
      courses: [],
      courseExceptions: [],
      semesters: [],
      weeklyReviews: [],
      dietRecords: [],
      sleepRecords: [
        {
          id: 'sleep-old-zero',
          date: '2026-12-17',
          bedTime: '00:00',
          wakeTime: '00:00',
          duration: 0,
          quality: 1,
          tags: [],
          createdAt: '2026-12-17T01:00:00.000Z',
          updatedAt: '2026-12-17T01:00:00.000Z',
        },
        {
          id: 'sleep-valid',
          date: '2026-12-17',
          bedTime: '23:00',
          wakeTime: '07:00',
          duration: 480,
          sleepLatencyMinutes: 20,
          quality: 5,
          tags: [],
          createdAt: '2026-12-17T07:00:00.000Z',
          updatedAt: '2026-12-17T07:10:00.000Z',
        },
      ],
      waterRecords: [],
    };

    const result = buildDailySummaryExportData(dbData, '2026-12-17');
    expect(result.sleep?.id).toBe('sleep-valid');
    expect(result.tasks.map((t) => t.id)).toEqual(['rec-done:2026-12-17']);
    expect(result.stats.completion).toBe('1/1');
  });

  it('T12-07: picks latest updatedAt among duplicate active waterRecords for targetDate', () => {
    const dbData: DBData = {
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
      dietRecords: [],
      sleepRecords: [],
      waterRecords: [
        {
          id: 'w-old',
          date: '2026-12-17',
          amount: 400,
          goal: 2000,
          goalUpdatedAt: '2026-12-17T08:00:00.000Z',
          intakes: [],
          createdAt: '2026-12-17T08:00:00.000Z',
          updatedAt: '2026-12-17T08:00:00.000Z',
          deletedAt: null,
        },
        {
          id: 'w-new',
          date: '2026-12-17',
          amount: 1600,
          goal: 2000,
          goalUpdatedAt: '2026-12-17T19:00:00.000Z',
          intakes: [],
          createdAt: '2026-12-17T08:00:00.000Z',
          updatedAt: '2026-12-17T19:00:00.000Z',
          deletedAt: null,
        },
      ],
    };

    const result = buildDailySummaryExportData(dbData, '2026-12-17');
    expect(result.waterRecord?.id).toBe('w-new');
    expect(result.waterRecord?.amount).toBe(1600);
  });

  it('Round 4: resolves fallback water goal from settings when waterRecord.goal is 0 or missing', () => {
    const dbData: DBData = {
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
      dietRecords: [],
      sleepRecords: [],
      waterRecords: [
        {
          id: 'w-zero-goal',
          date: '2026-12-17',
          amount: 1500,
          goal: 0,
          goalUpdatedAt: '2026-12-17T08:00:00.000Z',
          intakes: [],
          createdAt: '2026-12-17T08:00:00.000Z',
          updatedAt: '2026-12-17T08:00:00.000Z',
          deletedAt: null,
        },
      ],
      settings: {
        general: {},
        schedule: { startOfWeek: 1, dayStartHour: 0 },
        focus: {},
        notifications: {},
        interface: {},
        diet: { dailyWaterGoal: 2500 },
      } as DBData['settings'],
    };

    const result = buildDailySummaryExportData(dbData, '2026-12-17');
    expect(result.waterRecord?.amount).toBe(1500);
    expect(result.waterRecord?.goal).toBe(2500);
  });

  it('DC-09 & DC-16: backfills missing/zero water goal and guards invalid targetDate & whitespace focus tags', () => {
    const dbData: DBData = {
      tasks: [],
      habits: [],
      habitRecords: [],
      focusLogs: [
        {
          id: 'f-trim',
          date: '2026-12-17',
          startTime: '09:00',
          endTime: '09:45',
          duration: 45,
          tag: '  深度阅读  ',
        },
      ],
      countdowns: [],
      journals: {},
      courses: [],
      courseExceptions: [],
      semesters: [],
      weeklyReviews: [],
      dietRecords: [],
      sleepRecords: [],
      waterRecords: [
        {
          id: 'w-no-goal',
          date: '2026-12-17',
          amount: 1500,
          goal: 0,
          goalUpdatedAt: '2026-12-17T08:00:00.000Z',
          intakes: [],
          createdAt: '2026-12-17T08:00:00.000Z',
          updatedAt: '2026-12-17T12:00:00.000Z',
          deletedAt: null,
        },
      ],
      settings: {
        general: {},
        schedule: { startOfWeek: 1, dayStartHour: 0 },
        focus: {},
        notifications: {},
        interface: {},
        diet: { dailyWaterGoal: 2400 },
      } as DBData['settings'],
    };

    const result = buildDailySummaryExportData(dbData, '2026-12-17');
    expect(result.waterRecord?.amount).toBe(1500);
    expect(result.waterRecord?.goal).toBe(2400);
    expect(result.focusLogs[0]?.tag).toBe('深度阅读');

    // Invalid date returns safe empty export data without crashing
    const invalid = buildDailySummaryExportData(dbData, '2026-02-31');
    expect(invalid.stats.focus).toBe('0min');
    expect(invalid.tasks).toEqual([]);
    expect(invalid.tomorrowTasks).toEqual([]);
  });
});
