import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Course, DBData, FocusLog, Habit, HabitRecord, ProgressRecord, Task, TaskOccurrenceRecord } from './types';
import { DEFAULT_SETTINGS } from './shared/settings';
import { createAppRepository } from './repositories/appRepository';
import { createTaskCommands } from './commands/tasks';
import { createFocusCommands } from './commands/focus';
import {
  formatLocalClockTime,
  formatLocalDateFromIso,
  parseStrictDateInput,
  resolveLogicalDate,
} from './utils/logicalDate';
import { clampDaysCount, maxDaysInclusive } from './utils/dayCountProgress';
import {
  formatDate,
  formatDateRange,
  formatIsoDateLocal,
  formatMonthDay,
  formatMonthTitle,
} from './utils/dateFormatting';
import { formatDuration, formatWeekday } from './utils/timeUtils';
import { findActiveHabitRecord } from './utils/syncFilters';
import { isRegularTaskVisibleOnDate } from './utils/taskDateVisibility';
import { resolveRecurringOccurrenceTask, resolveTasksForDateRange } from './services/recurringTasks';
import { buildTaskRangeSummary } from './services/recurringTaskRangeSummary';
import {
  DEFAULT_SEMESTER_TOTAL_WEEKS,
  doSemesterDateRangesOverlap,
  getSemesterDateRange,
} from './shared/courseVisibility';

const makeBaseDB = (overrides: Partial<DBData> = {}): DBData => ({
  tasks: [],
  habits: [],
  habitRecords: [],
  focusLogs: [],
  countdowns: [],
  journals: {},
  dailyStats: [],
  sleepRecords: [],
  dietRecords: [],
  dietFavorites: [],
  waterRecords: [],
  courses: [],
  courseExceptions: [],
  semesters: [],
  weeklyReviews: [],
  progressRecords: [],
  taskOccurrences: [],
  settings: DEFAULT_SETTINGS,
  ...overrides,
});

const makeTask = (overrides: Partial<Task> = {}): Task => ({
  id: 'task-1',
  title: 'Task 1',
  status: 'todo',
  isDailyPlan: false,
  timeSpent: 0,
  createdAt: '2026-12-01T08:00:00.000Z',
  updatedAt: '2026-12-01T08:00:00.000Z',
  ...overrides,
});

const makeCourse = (overrides: Partial<Course> = {}): Course => ({
  id: 'course-1',
  name: 'Algorithms',
  color: '#10b981',
  schedule: [],
  semesterId: 'sem-1',
  createdAt: '2026-12-01T08:00:00.000Z',
  updatedAt: '2026-12-01T08:00:00.000Z',
  ...overrides,
});

const makeFocusLog = (overrides: Partial<FocusLog> = {}): FocusLog => ({
  id: 'focus-1',
  date: '2026-12-10',
  startTime: '09:00',
  endTime: '09:30',
  duration: 30,
  tag: 'Study',
  createdAt: '2026-12-10T09:30:00.000Z',
  updatedAt: '2026-12-10T09:30:00.000Z',
  ...overrides,
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('Batch 2C AUD-088: Frontend atomic task purge & :: habitId handling', () => {
  it('uses injected appRepo.writeCollections atomically without calling window.electronAPI.dbGetGenerations', async () => {
    const dbGetGenerationsSpy = vi.fn();
    const prevElectronApi = (window as { electronAPI?: unknown }).electronAPI;
    (window as { electronAPI?: unknown }).electronAPI = {
      dbGetGenerations: dbGetGenerationsSpy,
    };

    try {
      let state = makeBaseDB({
        tasks: [
          makeTask({ id: 'task-del', deletedAt: '2026-12-01T09:00:00.000Z' }),
          makeTask({ id: 'task-child', parentTaskId: 'task-del' }),
        ],
        courses: [makeCourse({ id: 'course-1', linkedTaskIds: ['task-del', 'task-child'] })],
        focusLogs: [makeFocusLog({ id: 'focus-1', taskId: 'task-del' })],
        progressRecords: [
          {
            id: 'prog-1',
            taskId: 'task-del',
            date: '2026-12-05',
            unitType: 'count',
            delta: 1,
            createdAt: '2026-12-05T08:00:00.000Z',
          } satisfies ProgressRecord,
        ],
        taskOccurrences: [
          {
            id: 'task-del:2026-12-05',
            taskId: 'task-del',
            occurrenceDate: '2026-12-05',
            createdAt: '2026-12-05T08:00:00.000Z',
            updatedAt: '2026-12-05T08:00:00.000Z',
          } satisfies TaskOccurrenceRecord,
        ],
      });

      const writeDBValuesSpy = vi.fn(async (patch: Partial<DBData>) => {
        state = { ...state, ...patch };
        return state;
      });
      const appRepo = createAppRepository({
        readDB: async () => state,
        updateDBValue: async (key, value) => {
          state = { ...state, [key]: value };
          return state;
        },
        writeDBValues: writeDBValuesSpy,
        replaceDBSnapshot: async (next) => {
          state = { ...state, ...next };
          return state;
        },
      });

      const commands = createTaskCommands({ appRepo });
      const result = await commands.permanentlyDeleteTask('task-del');

      expect(result.changed).toBe(true);
      expect(result.removedCount).toBe(1);
      expect(dbGetGenerationsSpy).not.toHaveBeenCalled();
      expect(writeDBValuesSpy).toHaveBeenCalledTimes(1);
      expect(state.tasks.map((t) => t.id)).toEqual(['task-child']);
      expect(state.tasks[0]?.parentTaskId).toBeUndefined();
      expect(state.courses[0]?.linkedTaskIds).toEqual(['task-child']);
      expect(state.focusLogs[0]?.taskId).toBeUndefined();
      expect(state.progressRecords).toEqual([]);
      expect(state.taskOccurrences).toEqual([]);
    } finally {
      (window as { electronAPI?: unknown }).electronAPI = prevElectronApi;
    }
  });

  it('propagates write failures and leaves DB state unchanged when atomic purge write rejects', async () => {
    const initialState = makeBaseDB({
      tasks: [makeTask({ id: 'task-del', deletedAt: '2026-12-01T09:00:00.000Z' })],
      focusLogs: [makeFocusLog({ id: 'focus-1', taskId: 'task-del' })],
    });
    let state = structuredClone(initialState);

    const appRepo = createAppRepository({
      readDB: async () => state,
      updateDBValue: async (key, value) => {
        state = { ...state, [key]: value };
        return state;
      },
      writeDBValues: async () => {
        throw new Error('Disk write failed');
      },
      replaceDBSnapshot: async (next) => {
        state = { ...state, ...next };
        return state;
      },
    });

    const commands = createTaskCommands({ appRepo });
    await expect(commands.clearDeletedTasks()).rejects.toThrow('Disk write failed');
    expect(state).toEqual(initialState);
  });

  it('accumulates focus duration accurately when habitId contains "::"', async () => {
    const habitIdWithColons = 'habit::with::colons';
    const habit: Habit = {
      id: habitIdWithColons,
      title: 'Deep Reading',
      type: 'time',
      goal: 60,
      unit: '分钟',
      frequency: { type: 'daily' },
      archived: false,
      createdAt: '2026-12-01T08:00:00.000Z',
    };

    let state = makeBaseDB({
      habits: [habit],
      habitRecords: [],
      focusLogs: [],
    });

    const appRepo = createAppRepository({
      readDB: async () => state,
      updateDBValue: async (key, value) => {
        state = { ...state, [key]: value };
        return state;
      },
      replaceDBSnapshot: async (next) => {
        state = { ...state, ...next };
        return state;
      },
    });

    const focusCommands = createFocusCommands({
      appRepo,
      focusRepo: {
        writeAll: async (logs) => {
          state = { ...state, focusLogs: logs };
          return logs;
        },
      },
      taskRepo: {
        writeAll: async (tasks) => {
          state = { ...state, tasks };
          return tasks;
        },
      },
      progressRepo: {
        writeAll: async (progressRecords) => {
          state = { ...state, progressRecords };
          return progressRecords;
        },
      },
      habitRepo: {
        writeHabitRecords: async (habitRecords) => {
          state = { ...state, habitRecords };
          return habitRecords;
        },
      },
      createId: (() => {
        let idx = 0;
        return () => `generated-id-${++idx}`;
      })(),
      now: () => '2026-12-10T10:00:00.000Z',
    });

    await focusCommands.addFocusSession({
      habitId: habitIdWithColons,
      date: '2026-12-10',
      startTime: '09:00',
      endTime: '09:45',
      duration: 45,
      tag: 'Reading',
    });

    expect(state.habitRecords).toHaveLength(1);
    expect(state.habitRecords[0]).toMatchObject({
      habitId: habitIdWithColons,
      date: '2026-12-10',
      value: 45,
      completed: false,
    });
  });
});

describe('Batch 2C AUD-139: Strict calendar date & duration sanitization', () => {
  it.each([
    '2026-02-30',
    '2026-02-30T02:00:00',
    '2026-2-30',
    '2026/02/30',
    '2026-04-31',
    '',
  ])('rejects invalid calendar input "%s" without rolling over', (invalidInput) => {
    expect(parseStrictDateInput(invalidInput)).toBeNull();
    expect(formatLocalDateFromIso(invalidInput)).toBe('');
    expect(formatLocalClockTime(invalidInput)).toBe('');
    expect(formatMonthTitle(invalidInput)).toBe('');
    expect(formatMonthDay(invalidInput)).toBe('');
    expect(formatWeekday(invalidInput)).toBe('');
    expect(formatDateRange(invalidInput, '2026-12-10')).toBe('');
    expect(formatDateRange('2026-12-10', invalidInput)).toBe('');
  });

  it('parses valid single-digit and standard calendar dates accurately', () => {
    expect(parseStrictDateInput('2026-2-5')?.format('YYYY-MM-DD')).toBe('2026-02-05');
    expect(parseStrictDateInput('2026/12/10')?.format('YYYY-MM-DD')).toBe('2026-12-10');
    expect(formatDate('2026-02-30')).toBe('2026-02-30');
    expect(formatDate('2026-12-10')).toBe('2026-12-10');
    expect(formatDateRange('2026-12-01', '2026-12-10')).toBe('2026-12-01 ~ 2026-12-10');
    expect(resolveLogicalDate('2026-12-10T03:00:00', 5).format('YYYY-MM-DD')).toBe('2026-12-09');
  });

  it('blocks calendar rollover in resolveLogicalDate and dayCountProgress', () => {
    const fixedFallback = resolveLogicalDate('2026-12-10T10:00:00', 0);
    expect(fixedFallback.format('YYYY-MM-DD')).toBe('2026-12-10');

    // Invalid string must not roll over to 2026-03-02
    expect(resolveLogicalDate('2026-02-30', 0).format('YYYY-MM-DD')).not.toBe('2026-03-02');
    expect(resolveLogicalDate('2026-02-30T02:00:00', 0).format('YYYY-MM-DD')).not.toBe('2026-03-02');

    expect(maxDaysInclusive('2026-02-30', '2026-12-10')).toBe(Infinity);
    expect(maxDaysInclusive('2026-12-01', '2026-02-30')).toBe(Infinity);
    expect(maxDaysInclusive('2026-12-01', '2026-12-10')).toBe(10);
  });

  it('sanitizes formatIsoDateLocal(NaN), formatDuration, and clampDaysCount', () => {
    expect(formatIsoDateLocal(new Date(Number.NaN))).toBe('');
    expect(formatIsoDateLocal(new Date(2026, 11, 10))).toBe('2026-12-10');

    expect(formatDuration(Number.NaN)).toEqual({ value: '0', unit: 'min' });
    expect(formatDuration(-15)).toEqual({ value: '0', unit: 'min' });
    expect(formatDuration(119.6)).toEqual({ value: '2', unit: 'h' });
    expect(formatDuration(90)).toEqual({ value: '1h 30', unit: 'min' });

    expect(clampDaysCount(Number.NaN)).toBe(0);
    expect(clampDaysCount(-15)).toBe(0);
    expect(clampDaysCount(Number.NaN, '2026-12-01', '2026-12-10')).toBe(0);
    expect(clampDaysCount(-5, '2026-12-01', '2026-12-10')).toBe(0);
    expect(clampDaysCount(15, '2026-12-01', '2026-12-10')).toBe(10);
  });
});

describe('Batch 2C AUD-140 & AUD-147: Sync filters, archived visibility, and rescheduled recurring summary', () => {
  it('findActiveHabitRecord returns the latest updatedAt active record', () => {
    const records: HabitRecord[] = [
      {
        id: 'hr-older',
        habitId: 'habit-1',
        date: '2026-12-10',
        value: 0,
        completed: false,
        updatedAt: '2026-12-10T08:00:00.000Z',
      },
      {
        id: 'hr-newer',
        habitId: 'habit-1',
        date: '2026-12-10',
        value: 1,
        completed: true,
        updatedAt: '2026-12-10T12:00:00.000Z',
      },
      {
        id: 'hr-deleted-newest',
        habitId: 'habit-1',
        date: '2026-12-10',
        value: 1,
        completed: true,
        updatedAt: '2026-12-10T14:00:00.000Z',
        deletedAt: '2026-12-10T14:05:00.000Z',
      },
    ];

    expect(findActiveHabitRecord(records, 'habit-1', '2026-12-10')?.id).toBe('hr-newer');
  });

  it('excludes archived tasks across recurringTasks, recurringTaskRangeSummary, and taskDateVisibility', () => {
    const archivedRegular = makeTask({
      id: 'reg-arch',
      archived: true,
      planDate: '2026-12-10',
    });
    const endDateOnlyRegular = makeTask({
      id: 'reg-end-only',
      endDate: '2026-12-10',
    });
    const archivedRecurring = makeTask({
      id: 'rec-arch',
      archived: true,
      dateMode: 'recurring',
      startDate: '2026-12-01',
      recurringRule: { frequency: 'daily', interval: 1 },
    });

    expect(isRegularTaskVisibleOnDate(archivedRegular, '2026-12-10')).toBe(false);
    expect(isRegularTaskVisibleOnDate(endDateOnlyRegular, '2026-12-10')).toBe(true);
    expect(isRegularTaskVisibleOnDate(endDateOnlyRegular, '2026-12-11')).toBe(false);

    const snapshot = {
      tasks: [archivedRegular, endDateOnlyRegular, archivedRecurring],
      taskOccurrences: [],
    };
    expect(
      resolveTasksForDateRange(snapshot, { startDate: '2026-12-10', endDate: '2026-12-10' }),
    ).toEqual([]);
    expect(
      resolveRecurringOccurrenceTask(snapshot, 'rec-arch', '2026-12-10'),
    ).toBeUndefined();

    const summary = buildTaskRangeSummary(snapshot, {
      startDate: '2026-12-10',
      endDate: '2026-12-10',
    });
    expect(summary.tasks.map((t) => t.id)).toEqual(['reg-end-only']);
    expect(summary.total).toBe(1);
  });

  it('AUD-147 / TM-12: suppresses uncompleted rescheduled occurrence after template until while preserving completed history and skipped count within until', () => {
    const recurringTask = makeTask({
      id: 'rec-1',
      title: 'Weekly Sync',
      dateMode: 'recurring',
      startDate: '2026-12-01',
      recurringRule: {
        frequency: 'daily',
        interval: 1,
        until: '2026-12-05',
      },
    });

    const rescheduledOpen: TaskOccurrenceRecord = {
      id: 'rec-1:2026-12-10',
      taskId: 'rec-1',
      occurrenceDate: '2026-12-10',
      effectiveDate: '2026-12-15',
      createdAt: '2026-12-01T08:00:00.000Z',
      updatedAt: '2026-12-02T08:00:00.000Z',
    };

    const suppressedAfterUntil = buildTaskRangeSummary(
      { tasks: [recurringTask], taskOccurrences: [rescheduledOpen] },
      { startDate: '2026-12-14', endDate: '2026-12-16' },
    );
    expect(suppressedAfterUntil.tasks).toHaveLength(0);
    expect(suppressedAfterUntil.total).toBe(0);
    expect(suppressedAfterUntil.skipped).toBe(0);

    const rescheduledCompleted: TaskOccurrenceRecord = {
      ...rescheduledOpen,
      statusOverride: 'completed',
    };
    const retainedCompleted = buildTaskRangeSummary(
      { tasks: [recurringTask], taskOccurrences: [rescheduledCompleted] },
      { startDate: '2026-12-14', endDate: '2026-12-16' },
    );
    expect(retainedCompleted.tasks).toHaveLength(1);
    expect(retainedCompleted.total).toBe(1);
    expect(retainedCompleted.completed).toBe(1);

    const activeRecurringTask = makeTask({
      ...recurringTask,
      id: 'rec-2',
      recurringRule: {
        frequency: 'weekly',
        interval: 1,
        until: '2026-12-20',
      },
    });
    const activeRescheduledOpen: TaskOccurrenceRecord = {
      ...rescheduledOpen,
      id: 'rec-2:2026-12-08',
      taskId: 'rec-2',
      occurrenceDate: '2026-12-08',
      effectiveDate: '2026-12-16',
    };
    const beforeSkip = buildTaskRangeSummary(
      { tasks: [activeRecurringTask], taskOccurrences: [activeRescheduledOpen] },
      { startDate: '2026-12-16', endDate: '2026-12-16' },
    );
    expect(beforeSkip.tasks).toHaveLength(1);
    expect(beforeSkip.total).toBe(1);
    expect(beforeSkip.skipped).toBe(0);

    const rescheduledSkipped: TaskOccurrenceRecord = {
      ...activeRescheduledOpen,
      statusOverride: 'skipped',
    };
    const afterSkip = buildTaskRangeSummary(
      { tasks: [activeRecurringTask], taskOccurrences: [rescheduledSkipped] },
      { startDate: '2026-12-16', endDate: '2026-12-16' },
    );
    expect(afterSkip.tasks).toHaveLength(0);
    expect(afterSkip.skipped).toBe(1);
    expect(afterSkip.total).toBe(1);
  });
});

describe('Batch 2C AUD-150: courseVisibility semester range & natural-week alignment', () => {
  it('uses DEFAULT_SEMESTER_TOTAL_WEEKS = 16 and aligns semester range to startOfWeek natural weeks', () => {
    expect(DEFAULT_SEMESTER_TOTAL_WEEKS).toBe(16);

    // 2026-09-02 is Wednesday; Monday of that week is 2026-08-31; 16 weeks later ends Sunday 2026-12-20
    expect(getSemesterDateRange('2026-09-02', 16, 1)).toEqual({
      startDate: '2026-08-31',
      endDate: '2026-12-20',
    });

    // totalWeeks = 0 falls back to 16
    expect(getSemesterDateRange('2026-09-02', 0, 1)).toEqual({
      startDate: '2026-08-31',
      endDate: '2026-12-20',
    });

    // startOfWeek = 0 (Sunday): Sunday of 2026-09-02 is 2026-08-30; 16 weeks ends Saturday 2026-12-19
    expect(getSemesterDateRange('2026-09-02', 16, 0)).toEqual({
      startDate: '2026-08-30',
      endDate: '2026-12-19',
    });
  });

  it('checks semester overlap using natural week alignment', () => {
    // 2026-09-02 (Wed) -> week 2026-08-31..2026-12-20
    // 2026-12-21 (Mon) -> next week, should NOT overlap
    expect(
      doSemesterDateRangesOverlap(
        { startDate: '2026-09-02', totalWeeks: 16 },
        { startDate: '2026-12-21', totalWeeks: 16 },
        1,
      ),
    ).toBe(false);

    // 2026-12-18 (Fri) falls inside week 16 (ending 2026-12-20), should overlap
    expect(
      doSemesterDateRangesOverlap(
        { startDate: '2026-09-02', totalWeeks: 16 },
        { startDate: '2026-12-18', totalWeeks: 16 },
        1,
      ),
    ).toBe(true);
  });
});
