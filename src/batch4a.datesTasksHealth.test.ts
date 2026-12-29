import { describe, expect, it, vi } from 'vitest';
import dayjs from 'dayjs';
import { formatLogicalDate, resolveLogicalDate } from './utils/logicalDate';
import { checkTimeConflict } from './utils/timeUtils';
import { buildTaskOccurrenceRecordId } from './services/recurringTasks';
import { buildTaskRangeSummary } from './services/recurringTaskRangeSummary';
import { applyFocusLogToDayProgress } from './utils/focusToDayProgress';
import { compareIsoTimestamps, findActiveHabitRecord } from './utils/syncFilters';
import { createWellnessCommands } from './commands/wellness';
import { getCountdownMetrics } from './services/countdownMetrics';
import { hasMainNightSleepTime } from './services/wellnessTrends';
import { createCalendarCommands } from './commands/calendar';
import type { Course, DBData, DailyWater, HabitRecord, SleepRecord, Task } from './types';
type TaskOccurrence = NonNullable<DBData['taskOccurrences']>[number];

describe('Batch 4A regression checks (LM-128..LM-146)', () => {
  it('LM-128: resolveLogicalDate returns invalid Dayjs and formatLogicalDate returns empty string for invalid explicit date', () => {
    expect(resolveLogicalDate('2026-02-29', 0).isValid()).toBe(false);
    expect(formatLogicalDate('2026-02-29', 0)).toBe('');
    expect(resolveLogicalDate('2026-02-28', 0).format('YYYY-MM-DD')).toBe('2026-02-28');
  });

  it('LM-129: checkTimeConflict ignores zero-duration intervals and 24:00 startTime', () => {
    const existing = [
      { id: 'normal', startTime: '10:00', endTime: '11:00' },
      { id: 'zero', startTime: '12:30', endTime: '12:30' },
      { id: 'overnight', startTime: '23:00', endTime: '01:00' },
    ];
    expect(checkTimeConflict('10:30', '10:30', existing)).toEqual([]);
    expect(checkTimeConflict('12:00', '13:00', existing)).toEqual([]);
    expect(checkTimeConflict('24:00', '24:00', existing)).toEqual([]);
    // TM-70: 跨午夜记录 23:00–01:00 与次日凌晨 00:15–00:45 正确识别为时间冲突
    expect(checkTimeConflict('00:15', '00:45', existing).map((x) => x.id)).toEqual(['overnight']);
    expect(checkTimeConflict('10:15', '10:45', existing).map((x) => x.id)).toEqual(['normal']);
  });

  it('LM-130: buildTaskRangeSummary deduplicates skipped recurring occurrences by occurrenceId', () => {
    const task: Task = {
      id: 'rec-1',
      title: '每日阅读',
      status: 'todo',
      isDailyPlan: false,
      timeSpent: 0,
      dateMode: 'recurring',
      startDate: '2026-05-01',
      recurringRule: { frequency: 'daily', interval: 1 },
      createdAt: '2026-05-01T00:00:00.000Z',
      updatedAt: '2026-05-01T00:00:00.000Z',
    };
    const occId = buildTaskOccurrenceRecordId('rec-1', '2026-05-02');
    const occs: TaskOccurrence[] = [
      {
        id: occId,
        taskId: 'rec-1',
        occurrenceDate: '2026-05-02',
        statusOverride: 'skipped',
        createdAt: '2026-05-02T01:00:00.000Z',
        updatedAt: '2026-05-02T01:00:00.000Z',
      },
      {
        id: occId,
        taskId: 'rec-1',
        occurrenceDate: '2026-05-02',
        statusOverride: 'skipped',
        createdAt: '2026-05-02T02:00:00.000Z',
        updatedAt: '2026-05-02T02:00:00.000Z',
      },
    ];
    const summary = buildTaskRangeSummary(
      { tasks: [task], taskOccurrences: occs },
      { startDate: '2026-05-02', endDate: '2026-05-02' },
    );
    expect(summary.skipped).toBe(1);
    expect(summary.total).toBe(1);
  });

  it('LM-132: applyFocusLogToDayProgress does not complete total=0 day projects', () => {
    const task: Task = {
      id: 'proj-zero',
      title: '无目标天数项目',
      status: 'todo',
      isDailyPlan: false,
      timeSpent: 0,
      dateMode: 'progress',
      startDate: '2026-05-01',
      progressConfig: { type: 'time', unit: '天', total: 0, currentCount: 0 },
      createdAt: '2026-05-01T00:00:00.000Z',
      updatedAt: '2026-05-01T00:00:00.000Z',
    };
    const res = applyFocusLogToDayProgress({
      task,
      records: [],
      date: '2026-05-02',
    });
    expect(res.updatedTask.status).toBe('todo');
    expect(res.addedRecords).toHaveLength(1);
    expect(res.addedRecords[0]?.updatedAt).toBeTruthy();
  });

  it('LM-141: compareIsoTimestamps compares instants across timezone offsets', () => {
    expect(compareIsoTimestamps('2026-05-01T10:00:00.000Z', '2026-05-01T17:59:59+08:00')).toBeGreaterThan(0);
    const records: HabitRecord[] = [
      {
        id: 'late-utc',
        habitId: 'h1',
        date: '2026-05-01',
        value: 2,
        completed: true,
        createdAt: '2026-05-01T10:00:00.000Z',
        updatedAt: '2026-05-01T10:00:00.000Z',
      },
      {
        id: 'early-offset',
        habitId: 'h1',
        date: '2026-05-01',
        value: 1,
        completed: false,
        createdAt: '2026-05-01T17:59:59+08:00',
        updatedAt: '2026-05-01T17:59:59+08:00',
      },
    ];
    expect(findActiveHabitRecord(records, 'h1', '2026-05-01')?.id).toBe('late-utc');
  });

  it('LM-142: addWaterIntake rejects fractional amounts that round to 0 mL', async () => {
    let stored: DailyWater[] = [];
    const commands = createWellnessCommands({
      wellnessRepo: {
        readWaterRecords: async () => stored,
        writeWaterRecords: async (next) => {
          stored = next;
          return next;
        },
        readSleepRecords: async () => [],
        writeSleepRecords: async (next) => next,
        readDietRecords: async () => [],
        writeDietRecords: async (next) => next,
        readDietFavorites: async () => [],
        writeDietFavorites: async (next) => next,
      },
    });
    await expect(commands.addWaterIntake({ date: '2026-05-01', amount: 0.4 })).rejects.toThrow('饮水量必须大于 0');
    expect(stored).toHaveLength(0);
  });

  it('LM-143d: yearly countdown past year 9999 stays valid and past instead of Invalid Date', () => {
    const metrics = getCountdownMetrics('9999-01-01', dayjs('9999-06-01'), true, 0, true);
    expect(metrics.isValid).toBe(true);
    expect(metrics.isPast).toBe(true);
  });

  it('LM-144: hasMainNightSleepTime accepts bedTime 24:00', () => {
    const record: SleepRecord = {
      id: 'sleep-24',
      date: '2026-05-01',
      bedTime: '24:00',
      wakeTime: '07:00',
      duration: 420,
      quality: 4,
      tags: [],
      createdAt: '2026-05-01T00:00:00.000Z',
      updatedAt: '2026-05-01T00:00:00.000Z',
    };
    expect(hasMainNightSleepTime(record)).toBe(true);
  });

  it('LM-146: updateCourseWithExceptionReconciliation rejects invalid slot times like saveCourse', async () => {
    const writeCourses = vi.fn(async (courses: Course[]) => courses);
    const writeCourseExceptions = vi.fn(async (exceptions: NonNullable<DBData['courseExceptions']>) => exceptions);
    const commands = createCalendarCommands({
      calendarRepository: {
        readCourses: async () => [],
        writeCourses,
        readSemesters: async () => [],
        writeSemesters: async (semesters) => semesters,
        readCourseExceptions: async () => [],
        writeCourseExceptions,
      },
    });
    const badCourse: Course = {
      id: 'c-bad',
      name: '高等数学',
      color: '#10b981',
      semesterId: 'sem-1',
      schedule: [
        { id: 'slot-1', dayOfWeek: 1, startTime: '10:00', endTime: '09:00', startWeek: 1, endWeek: 16, weekType: 'all' },
      ],
      createdAt: '2026-05-01T00:00:00.000Z',
      updatedAt: '2026-05-01T00:00:00.000Z',
    };
    await expect(commands.updateCourseWithExceptionReconciliation(badCourse)).rejects.toThrow('课程起止时间无效');
    expect(writeCourses).not.toHaveBeenCalled();
  });
});
