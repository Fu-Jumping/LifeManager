import { describe, expect, it } from 'vitest';
import type { DBData, Task } from '../../types';
import { buildNonProjectTaskRangeSummary } from '../../services/recurringTaskRangeSummary';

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

describe('Statistics recurring task semantics', () => {
  it('counts recurring occurrences for weekly task completion statistics', () => {
    const snapshot = createSnapshot();
    snapshot.tasks = [
      createTask({
        id: 'recurring-task',
        title: 'Recurring task',
        dateMode: 'recurring',
        startDate: '2026-05-05',
        recurringRule: {
          frequency: 'daily',
          interval: 1,
        },
      }),
    ];
    snapshot.taskOccurrences = [
      {
        id: 'recurring-task:2026-05-07',
        taskId: 'recurring-task',
        occurrenceDate: '2026-05-07',
        statusOverride: 'completed',
        createdAt: '2026-05-07T08:00:00.000Z',
        updatedAt: '2026-05-07T08:00:00.000Z',
      },
    ];

    const summary = buildNonProjectTaskRangeSummary(snapshot, {
      startDate: '2026-05-05',
      endDate: '2026-05-11',
    });

    expect(summary.total).toBe(7);
    expect(summary.completed).toBe(1);
  });
});
