import { describe, expect, it } from 'vitest';
import type { DBData, Task } from '../types';
import {
  buildTaskOccurrenceRecordId,
} from './recurringTasks';
import {
  buildTaskRangeSummary,
  getTaskDateRangeViews,
} from './recurringTaskRangeSummary';

const createTask = (overrides: Partial<Task> = {}): Task => ({
  id: 'task-1',
  title: 'Task',
  status: 'todo',
  isDailyPlan: false,
  timeSpent: 0,
  createdAt: '2026-05-01T08:00:00.000Z',
  updatedAt: '2026-05-01T08:00:00.000Z',
  ...overrides,
});

const createSnapshot = (): DBData => ({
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
});

describe('recurringTaskRangeSummary', () => {
  it('returns non-recurring ranged tasks plus resolved recurring occurrences for display', () => {
    const snapshot = createSnapshot();
    snapshot.tasks = [
      createTask({
        id: 'single-task',
        title: 'Single task',
        startDate: '2026-05-12',
        planDate: '2026-05-12',
      }),
      createTask({
        id: 'recurring-task',
        title: 'Recurring task',
        dateMode: 'recurring',
        startDate: '2026-05-10',
        recurringRule: {
          frequency: 'daily',
          interval: 1,
        },
      }),
    ];

    const views = getTaskDateRangeViews(snapshot, {
      startDate: '2026-05-12',
      endDate: '2026-05-12',
    });

    expect(views.map((task) => task.id)).toEqual([
      'recurring-task:2026-05-12',
      'single-task',
    ]);
  });

  it('counts skipped recurring occurrences in totals but not in completed totals', () => {
    const snapshot = createSnapshot();
    snapshot.tasks = [
      createTask({
        id: 'single-completed',
        title: 'Single completed',
        status: 'completed',
        startDate: '2026-05-12',
        planDate: '2026-05-12',
      }),
      createTask({
        id: 'recurring-series',
        title: 'Recurring series',
        dateMode: 'recurring',
        startDate: '2026-05-10',
        recurringRule: {
          frequency: 'daily',
          interval: 1,
        },
      }),
    ];
    snapshot.taskOccurrences = [
      {
        id: buildTaskOccurrenceRecordId('recurring-series', '2026-05-12'),
        taskId: 'recurring-series',
        occurrenceDate: '2026-05-12',
        statusOverride: 'skipped',
        createdAt: '2026-05-12T08:00:00.000Z',
        updatedAt: '2026-05-12T08:00:00.000Z',
      },
    ];

    const summary = buildTaskRangeSummary(snapshot, {
      startDate: '2026-05-12',
      endDate: '2026-05-12',
    });

    expect(summary.total).toBe(2);
    expect(summary.completed).toBe(1);
    expect(summary.skipped).toBe(1);
    expect(summary.tasks.map((task) => task.id)).toEqual([
      'single-completed',
    ]);
  });

  it('moves postponed recurring occurrences to their effective date for display and totals', () => {
    const snapshot = createSnapshot();
    snapshot.tasks = [
      createTask({
        id: 'recurring-series',
        title: 'Recurring series',
        dateMode: 'recurring',
        startDate: '2026-05-10',
        recurringRule: {
          frequency: 'daily',
          interval: 1,
        },
      }),
    ];
    snapshot.taskOccurrences = [
      {
        id: buildTaskOccurrenceRecordId('recurring-series', '2026-05-11'),
        taskId: 'recurring-series',
        occurrenceDate: '2026-05-11',
        effectiveDate: '2026-05-12',
        createdAt: '2026-05-11T08:00:00.000Z',
        updatedAt: '2026-05-11T08:00:00.000Z',
      },
    ];

    const summary = buildTaskRangeSummary(snapshot, {
      startDate: '2026-05-12',
      endDate: '2026-05-12',
    });

    expect(summary.total).toBe(2);
    expect(summary.tasks.map((task) => task.id)).toEqual([
      'recurring-series:2026-05-11',
      'recurring-series:2026-05-12',
    ]);
  });

  it('includes overlapping range tasks (including inverted dates) and skips stale occurrence tombstones', () => {
    const snapshot = createSnapshot();
    snapshot.tasks = [
      createTask({
        id: 'spanning-range',
        title: 'Spanning range',
        dateMode: 'range',
        startDate: '2026-05-01',
        endDate: '2026-05-15',
      }),
      createTask({
        id: 'inverted-range',
        title: 'Inverted range',
        dateMode: 'range',
        startDate: '2026-05-12',
        endDate: '2026-05-08',
      }),
      createTask({
        id: 'edited-rule',
        title: 'Moved start recurring',
        dateMode: 'recurring',
        startDate: '2026-05-20',
        recurringRule: { frequency: 'daily', interval: 1 },
      }),
    ];
    snapshot.taskOccurrences = [
      {
        id: buildTaskOccurrenceRecordId('edited-rule', '2026-05-06'),
        taskId: 'edited-rule',
        occurrenceDate: '2026-05-06',
        statusOverride: 'skipped',
        createdAt: '2026-05-06T08:00:00.000Z',
        updatedAt: '2026-05-06T08:00:00.000Z',
      },
    ];

    const summary = buildTaskRangeSummary(snapshot, {
      startDate: '2026-05-04',
      endDate: '2026-05-10',
    });

    expect(summary.tasks.map((task) => task.id)).toEqual(['spanning-range', 'inverted-range']);
    expect(summary.skipped).toBe(0);
    expect(summary.total).toBe(2);
  });
});
