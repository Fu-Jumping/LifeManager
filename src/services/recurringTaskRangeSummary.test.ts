import { describe, expect, it, vi } from 'vitest';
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

  it('T06-10: includes ongoing continuous projects without endDate and endDate-only tasks, and skips missing parents without fake objects', () => {
    const snapshot = createSnapshot();
    snapshot.tasks = [
      createTask({
        id: 'ongoing-project',
        title: '持续型项目',
        dateMode: 'progress',
        startDate: '2026-04-01',
        progressConfig: { type: 'count', total: 100, unit: '次', currentCount: 10 },
        projectMeta: { kind: 'continuous', status: 'in_progress', manualStatus: null },
      }),
      createTask({
        id: 'ended-continuous-project',
        title: '已完结持续项目',
        status: 'completed',
        dateMode: 'progress',
        startDate: '2026-04-01',
        progressConfig: { type: 'count', total: 10, unit: '次', currentCount: 10 },
        projectMeta: { kind: 'continuous', status: 'completed', manualStatus: null, completedAt: '2026-04-20' },
      }),
      createTask({
        id: 'end-only-task',
        title: '仅含截止日期任务',
        endDate: '2026-05-08',
      }),
      createTask({
        id: 'deleted-recurring',
        title: '已删除重复规则',
        dateMode: 'recurring',
        startDate: '2026-05-01',
        deletedAt: '2026-05-02T00:00:00.000Z',
        recurringRule: { frequency: 'daily', interval: 1 },
      }),
    ];
    snapshot.taskOccurrences = [
      {
        id: buildTaskOccurrenceRecordId('missing-parent', '2026-05-06'),
        taskId: 'missing-parent',
        occurrenceDate: '2026-05-06',
        statusOverride: 'skipped',
        createdAt: '2026-05-06T08:00:00.000Z',
        updatedAt: '2026-05-06T08:00:00.000Z',
      },
      {
        id: buildTaskOccurrenceRecordId('deleted-recurring', '2026-05-07'),
        taskId: 'deleted-recurring',
        occurrenceDate: '2026-05-07',
        statusOverride: 'skipped',
        createdAt: '2026-05-07T08:00:00.000Z',
        updatedAt: '2026-05-07T08:00:00.000Z',
      },
    ];

    const includeTaskSpy = vi.fn((task: Task) => Boolean(task.title));
    const summary = buildTaskRangeSummary(
      snapshot,
      { startDate: '2026-05-04', endDate: '2026-05-10' },
      { includeTask: includeTaskSpy },
    );

    expect(summary.tasks.map((task) => task.id)).toEqual(['ongoing-project', 'end-only-task']);
    expect(summary.skipped).toBe(0);
    expect(summary.total).toBe(2);
    expect(includeTaskSpy.mock.calls.every(([task]) => task.title !== '')).toBe(true);
  });
});
