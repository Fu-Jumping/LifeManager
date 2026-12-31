import { describe, expect, it } from 'vitest';
import type { DBData, Task } from '../types';
import {
  buildTaskOccurrenceRecordId,
  matchesRecurringTaskOnDate,
  migrateLegacyRecurringTaskInstances,
  resolveRecurringOccurrenceTask,
  resolveTasksForDateRange,
} from './recurringTasks';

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

const createSnapshot = (): Pick<DBData, 'tasks' | 'taskOccurrences'> => ({
  tasks: [],
  taskOccurrences: [],
});

describe('recurringTasks', () => {
  it('matches daily, weekly byDay, monthly, yearly, and until rules', () => {
    const dailyTask = createTask({
      id: 'daily-task',
      dateMode: 'recurring',
      startDate: '2026-05-01',
      recurringRule: {
        frequency: 'daily',
        interval: 2,
      },
    });

    expect(matchesRecurringTaskOnDate(dailyTask, '2026-05-01')).toBe(true);
    expect(matchesRecurringTaskOnDate(dailyTask, '2026-05-02')).toBe(false);
    expect(matchesRecurringTaskOnDate(dailyTask, '2026-05-03')).toBe(true);

    const weeklyTask = createTask({
      id: 'weekly-task',
      dateMode: 'recurring',
      startDate: '2026-05-04',
      recurringRule: {
        frequency: 'weekly',
        interval: 1,
        byDay: [1, 3, 5],
      },
    });

    expect(matchesRecurringTaskOnDate(weeklyTask, '2026-05-04')).toBe(true);
    expect(matchesRecurringTaskOnDate(weeklyTask, '2026-05-06')).toBe(true);
    expect(matchesRecurringTaskOnDate(weeklyTask, '2026-05-10')).toBe(false);

    const monthlyTask = createTask({
      id: 'monthly-task',
      dateMode: 'recurring',
      startDate: '2026-05-12',
      recurringRule: {
        frequency: 'monthly',
        interval: 1,
      },
    });

    expect(matchesRecurringTaskOnDate(monthlyTask, '2026-06-12')).toBe(true);
    expect(matchesRecurringTaskOnDate(monthlyTask, '2026-06-13')).toBe(false);

    const yearlyTask = createTask({
      id: 'yearly-task',
      dateMode: 'recurring',
      startDate: '2026-05-12',
      recurringRule: {
        frequency: 'yearly',
        interval: 1,
        until: '2027-05-12',
      },
    });

    expect(matchesRecurringTaskOnDate(yearlyTask, '2027-05-12')).toBe(true);
    expect(matchesRecurringTaskOnDate(yearlyTask, '2028-05-12')).toBe(false);
  });

  it('resolves occurrence defaults, skips, postpones, overrides, and same-day multiple occurrences', () => {
    const recurringTask = createTask({
      id: 'daily-review',
      title: 'Daily review',
      description: 'Default description',
      scene: 'study',
      quadrant: 'q2',
      estimatedTime: 30,
      color: '#10b981',
      startTime: '09:00',
      endTime: '09:30',
      dateMode: 'recurring',
      startDate: '2026-05-10',
      recurringRule: {
        frequency: 'daily',
        interval: 1,
      },
    });

    const snapshot: Pick<DBData, 'tasks' | 'taskOccurrences'> = {
      tasks: [recurringTask],
      taskOccurrences: [
        {
          id: buildTaskOccurrenceRecordId('daily-review', '2026-05-12'),
          taskId: 'daily-review',
          occurrenceDate: '2026-05-12',
          statusOverride: 'completed',
          createdAt: '2026-05-12T10:00:00.000Z',
          updatedAt: '2026-05-12T10:00:00.000Z',
        },
        {
          id: buildTaskOccurrenceRecordId('daily-review', '2026-05-13'),
          taskId: 'daily-review',
          occurrenceDate: '2026-05-13',
          statusOverride: 'skipped',
          createdAt: '2026-05-13T10:00:00.000Z',
          updatedAt: '2026-05-13T10:00:00.000Z',
        },
        {
          id: buildTaskOccurrenceRecordId('daily-review', '2026-05-14'),
          taskId: 'daily-review',
          occurrenceDate: '2026-05-14',
          effectiveDate: '2026-05-16',
          createdAt: '2026-05-14T10:00:00.000Z',
          updatedAt: '2026-05-14T10:00:00.000Z',
        },
        {
          id: buildTaskOccurrenceRecordId('daily-review', '2026-05-15'),
          taskId: 'daily-review',
          occurrenceDate: '2026-05-15',
          titleOverride: 'Exam review',
          descriptionOverride: null,
          startTimeOverride: '10:00',
          endTimeOverride: '10:45',
          createdAt: '2026-05-15T10:00:00.000Z',
          updatedAt: '2026-05-15T10:00:00.000Z',
        },
      ],
    };

    const resolved = resolveTasksForDateRange(snapshot, {
      startDate: '2026-05-12',
      endDate: '2026-05-16',
    });

    expect(
      resolved.map((task) => ({
        id: task.id,
        title: task.title,
        status: task.status,
        planDate: task.planDate,
        occurrenceDate: task.occurrenceMeta?.occurrenceDate,
        taskId: task.occurrenceMeta?.taskId,
      })),
    ).toEqual([
      {
        id: 'daily-review:2026-05-12',
        title: 'Daily review',
        status: 'completed',
        planDate: '2026-05-12',
        occurrenceDate: '2026-05-12',
        taskId: 'daily-review',
      },
      {
        id: 'daily-review:2026-05-15',
        title: 'Exam review',
        status: 'todo',
        planDate: '2026-05-15',
        occurrenceDate: '2026-05-15',
        taskId: 'daily-review',
      },
      {
        id: 'daily-review:2026-05-14',
        title: 'Daily review',
        status: 'todo',
        planDate: '2026-05-16',
        occurrenceDate: '2026-05-14',
        taskId: 'daily-review',
      },
      {
        id: 'daily-review:2026-05-16',
        title: 'Daily review',
        status: 'todo',
        planDate: '2026-05-16',
        occurrenceDate: '2026-05-16',
        taskId: 'daily-review',
      },
    ]);

    const editedOccurrence = resolved.find((task) => task.id === 'daily-review:2026-05-15');
    expect(editedOccurrence).toMatchObject({
      description: '',
      startTime: '10:00',
      endTime: '10:45',
      scene: 'study',
      quadrant: 'q2',
      estimatedTime: 30,
    });
  });

  it('includes postponed occurrences when their source occurrence date is outside the requested range', () => {
    const recurringTask = createTask({
      id: 'daily-standup',
      title: 'Daily standup',
      dateMode: 'recurring',
      startDate: '2026-05-10',
      recurringRule: {
        frequency: 'daily',
        interval: 1,
      },
    });

    const snapshot: Pick<DBData, 'tasks' | 'taskOccurrences'> = {
      tasks: [recurringTask],
      taskOccurrences: [
        {
          id: buildTaskOccurrenceRecordId('daily-standup', '2026-05-14'),
          taskId: 'daily-standup',
          occurrenceDate: '2026-05-14',
          effectiveDate: '2026-05-20',
          createdAt: '2026-05-14T10:00:00.000Z',
          updatedAt: '2026-05-14T10:00:00.000Z',
        },
      ],
    };

    const resolved = resolveTasksForDateRange(snapshot, {
      startDate: '2026-05-20',
      endDate: '2026-05-20',
    });

    expect(resolved).toEqual([
      expect.objectContaining({
        id: 'daily-standup:2026-05-14',
        planDate: '2026-05-20',
        occurrenceMeta: {
          taskId: 'daily-standup',
          occurrenceDate: '2026-05-14',
          effectiveDate: '2026-05-20',
          source: 'resolved-recurring-occurrence',
        },
      }),
      expect.objectContaining({
        id: 'daily-standup:2026-05-20',
        planDate: '2026-05-20',
        occurrenceMeta: {
          taskId: 'daily-standup',
          occurrenceDate: '2026-05-20',
          effectiveDate: '2026-05-20',
          source: 'resolved-recurring-occurrence',
        },
      }),
    ]);
  });

  it('migrates legacy parentTaskId child tasks into taskOccurrences and removes duplicated child tasks', () => {
    const recurringTask = createTask({
      id: 'series-1',
      title: 'Water plants',
      description: 'Default series description',
      scene: 'life',
      quadrant: 'q3',
      estimatedTime: 20,
      color: '#0ea5e9',
      startTime: '08:00',
      endTime: '08:20',
      dateMode: 'recurring',
      startDate: '2026-05-01',
      recurringRule: {
        frequency: 'daily',
        interval: 1,
      },
    });
    const childTask = createTask({
      id: 'legacy-child-1',
      parentTaskId: 'series-1',
      title: 'Water balcony plants',
      description: '',
      scene: 'life',
      quadrant: 'q4',
      estimatedTime: 25,
      color: '#22c55e',
      status: 'completed',
      dateMode: 'single',
      startDate: '2026-05-12',
      planDate: '2026-05-13',
      startTime: '08:30',
      endTime: '09:00',
      createdAt: '2026-05-12T09:00:00.000Z',
      updatedAt: '2026-05-13T09:00:00.000Z',
    });

    const migrated = migrateLegacyRecurringTaskInstances({
      ...createSnapshot(),
      tasks: [recurringTask, childTask],
    });

    expect(migrated.changed).toBe(true);
    expect(migrated.tasks).toEqual([recurringTask]);
    expect(migrated.taskOccurrences).toEqual([
      {
        id: 'series-1:2026-05-12',
        taskId: 'series-1',
        occurrenceDate: '2026-05-12',
        effectiveDate: '2026-05-13',
        statusOverride: 'completed',
        titleOverride: 'Water balcony plants',
        descriptionOverride: null,
        startTimeOverride: '08:30',
        endTimeOverride: '09:00',
        quadrantOverride: 'q4',
        estimatedTimeOverride: 25,
        colorOverride: '#22c55e',
        createdAt: '2026-05-12T09:00:00.000Z',
        updatedAt: '2026-05-13T09:00:00.000Z',
      },
    ]);
  });

  it('returns undefined from resolveRecurringOccurrenceTask when occurrence is skipped', () => {
    const recurringTask = createTask({
      id: 'series-skip',
      title: 'Skip me',
      dateMode: 'recurring',
      startDate: '2026-05-01',
      recurringRule: { frequency: 'daily', interval: 1 },
    });

    const snapshot: Pick<DBData, 'tasks' | 'taskOccurrences'> = {
      tasks: [recurringTask],
      taskOccurrences: [
        {
          id: buildTaskOccurrenceRecordId('series-skip', '2026-05-12'),
          taskId: 'series-skip',
          occurrenceDate: '2026-05-12',
          statusOverride: 'skipped',
          createdAt: '2026-05-12T08:00:00.000Z',
          updatedAt: '2026-05-12T09:00:00.000Z',
        },
      ],
    };

    expect(resolveRecurringOccurrenceTask(snapshot, 'series-skip', '2026-05-12')).toBeUndefined();
    expect(resolveRecurringOccurrenceTask(snapshot, 'series-skip', '2026-05-13')?.id).toBe('series-skip:2026-05-13');
  });

  it('aligns biweekly tasks by calendar week startOfWeek, normalizes byDay 7->0, and clamps month/year end (D-04)', () => {
    const biweekly = createTask({
      id: 'biweekly',
      dateMode: 'recurring',
      startDate: '2026-05-06', // Wednesday
      recurringRule: { frequency: 'weekly', interval: 2, byDay: [1, 3, 5] },
    });
    expect(matchesRecurringTaskOnDate(biweekly, '2026-05-11', { startOfWeek: 1 })).toBe(false);
    expect(matchesRecurringTaskOnDate(biweekly, '2026-05-18', { startOfWeek: 1 })).toBe(true);
    expect(matchesRecurringTaskOnDate(biweekly, '2026-05-20', { startOfWeek: 1 })).toBe(true);

    const sundayTask = createTask({
      id: 'sunday-7',
      dateMode: 'recurring',
      startDate: '2026-05-03', // Sunday
      recurringRule: { frequency: 'weekly', interval: 2, byDay: [7] },
    });
    expect(matchesRecurringTaskOnDate(sundayTask, '2026-05-10', { startOfWeek: 0 })).toBe(false);
    expect(matchesRecurringTaskOnDate(sundayTask, '2026-05-17', { startOfWeek: 0 })).toBe(true);

    const monthly31 = createTask({
      id: 'monthly-31',
      dateMode: 'recurring',
      startDate: '2026-01-31',
      recurringRule: { frequency: 'monthly', interval: 1 },
    });
    expect(matchesRecurringTaskOnDate(monthly31, '2026-02-28')).toBe(true);
    expect(matchesRecurringTaskOnDate(monthly31, '2026-04-30')).toBe(true);
    expect(matchesRecurringTaskOnDate(monthly31, '2026-03-31')).toBe(true);

    const yearlyLeap = createTask({
      id: 'yearly-leap',
      dateMode: 'recurring',
      startDate: '2024-02-29',
      recurringRule: { frequency: 'yearly', interval: 1 },
    });
    expect(matchesRecurringTaskOnDate(yearlyLeap, '2025-02-28')).toBe(true);
    expect(matchesRecurringTaskOnDate(yearlyLeap, '2028-02-29')).toBe(true);
    expect(matchesRecurringTaskOnDate(yearlyLeap, '2028-02-28')).toBe(false);
  });

  it('TASKS-2: defaults resolved occurrence status to todo even when a legacy recurring template carries non-todo status', () => {
    const legacyPoisoned = createTask({
      id: 'legacy-done-rec',
      title: '历史异常模板',
      status: 'completed',
      dateMode: 'recurring',
      startDate: '2026-05-01',
      recurringRule: { frequency: 'daily', interval: 1 },
    });

    const resolved = resolveTasksForDateRange(
      {
        tasks: [legacyPoisoned],
        taskOccurrences: [
          {
            id: buildTaskOccurrenceRecordId('legacy-done-rec', '2026-05-02'),
            taskId: 'legacy-done-rec',
            occurrenceDate: '2026-05-02',
            statusOverride: 'completed',
            createdAt: '2026-05-02T08:00:00.000Z',
            updatedAt: '2026-05-02T08:00:00.000Z',
          },
        ],
      },
      { startDate: '2026-05-01', endDate: '2026-05-03' },
    );

    expect(resolved.map((item) => ({ id: item.id, status: item.status }))).toEqual([
      { id: 'legacy-done-rec:2026-05-01', status: 'todo' },
      { id: 'legacy-done-rec:2026-05-02', status: 'completed' },
      { id: 'legacy-done-rec:2026-05-03', status: 'todo' },
    ]);
  });

  it('T06-03: keeps every-N-days and weekly intervals aligned across DST transitions', () => {
    const originalTz = process.env.TZ;
    process.env.TZ = 'America/New_York';
    try {
      // 2026-03-08 is US spring-forward (23-hour day)
      const everyTwoDays = createTask({
        id: 'dst-daily-2',
        dateMode: 'recurring',
        startDate: '2026-03-07',
        recurringRule: { frequency: 'daily', interval: 2 },
      });

      expect(matchesRecurringTaskOnDate(everyTwoDays, '2026-03-07')).toBe(true);
      expect(matchesRecurringTaskOnDate(everyTwoDays, '2026-03-08')).toBe(false);
      expect(matchesRecurringTaskOnDate(everyTwoDays, '2026-03-09')).toBe(true);
      expect(matchesRecurringTaskOnDate(everyTwoDays, '2026-03-10')).toBe(false);
      expect(matchesRecurringTaskOnDate(everyTwoDays, '2026-03-11')).toBe(true);

      // 2026-11-01 is US fall-back (25-hour day)
      const fallEveryTwoDays = createTask({
        id: 'dst-fall-daily-2',
        dateMode: 'recurring',
        startDate: '2026-10-31',
        recurringRule: { frequency: 'daily', interval: 2 },
      });
      expect(matchesRecurringTaskOnDate(fallEveryTwoDays, '2026-11-01')).toBe(false);
      expect(matchesRecurringTaskOnDate(fallEveryTwoDays, '2026-11-02')).toBe(true);

      // Biweekly across spring-forward
      const biweeklyDst = createTask({
        id: 'dst-weekly-2',
        dateMode: 'recurring',
        startDate: '2026-03-02', // Monday
        recurringRule: { frequency: 'weekly', interval: 2, byDay: [1] },
      });
      expect(matchesRecurringTaskOnDate(biweeklyDst, '2026-03-09', { startOfWeek: 1 })).toBe(false);
      expect(matchesRecurringTaskOnDate(biweeklyDst, '2026-03-16', { startOfWeek: 1 })).toBe(true);
    } finally {
      if (originalTz === undefined) {
        delete process.env.TZ;
      } else {
        process.env.TZ = originalTz;
      }
    }
  });

  it('LM-060: clamps extreme or non-finite recurring interval safely', () => {
    const hugeDaily = createTask({
      id: 'huge-interval-daily',
      dateMode: 'recurring',
      startDate: '2026-05-01',
      recurringRule: { frequency: 'daily', interval: 1e12 },
    });
    expect(matchesRecurringTaskOnDate(hugeDaily, '2026-05-01')).toBe(true);
    expect(matchesRecurringTaskOnDate(hugeDaily, '2026-05-02')).toBe(false);
    // Clamped to 3650 days (10 years): 2026-05-01 + 3650 days = 2036-04-28
    expect(matchesRecurringTaskOnDate(hugeDaily, '2036-04-28')).toBe(true);

    const infiniteDaily = createTask({
      id: 'inf-interval-daily',
      dateMode: 'recurring',
      startDate: '2026-05-01',
      recurringRule: { frequency: 'daily', interval: Number.POSITIVE_INFINITY },
    });
    expect(matchesRecurringTaskOnDate(infiniteDaily, '2026-05-02')).toBe(true);
  });

  it('T06-03: keeps postponed occurrence visibility consistent between range and detail resolution after rule edits and guards invalid dates', () => {
    // Task originally occurred on Wed 2026-05-13, postponed to Fri 2026-05-15,
    // and then parent rule was changed to Monday-only ([1]).
    const editedParent = createTask({
      id: 'rule-changed',
      title: 'Rule changed task',
      dateMode: 'recurring',
      startDate: '2026-05-04', // Monday
      recurringRule: {
        frequency: 'weekly',
        interval: 1,
        byDay: [1],
      },
    });

    const snapshot: Pick<DBData, 'tasks' | 'taskOccurrences'> = {
      tasks: [editedParent],
      taskOccurrences: [
        {
          id: buildTaskOccurrenceRecordId('rule-changed', '2026-05-13'),
          taskId: 'rule-changed',
          occurrenceDate: '2026-05-13',
          effectiveDate: '2026-05-15',
          createdAt: '2026-05-13T08:00:00.000Z',
          updatedAt: '2026-05-13T09:00:00.000Z',
        },
        {
          // Without effectiveDate: must obey current rule and stay hidden
          id: buildTaskOccurrenceRecordId('rule-changed', '2026-05-14'),
          taskId: 'rule-changed',
          occurrenceDate: '2026-05-14',
          statusOverride: 'completed',
          createdAt: '2026-05-14T08:00:00.000Z',
          updatedAt: '2026-05-14T09:00:00.000Z',
        },
        {
          // Invalid effectiveDate: must be safely ignored
          id: buildTaskOccurrenceRecordId('rule-changed', '2026-05-12'),
          taskId: 'rule-changed',
          occurrenceDate: '2026-05-12',
          effectiveDate: '2026-02-30',
          createdAt: '2026-05-12T08:00:00.000Z',
          updatedAt: '2026-05-12T09:00:00.000Z',
        },
      ],
    };

    const rangeResolved = resolveTasksForDateRange(snapshot, {
      startDate: '2026-05-11',
      endDate: '2026-05-17',
    });
    expect(rangeResolved.map((item) => ({ id: item.id, planDate: item.planDate }))).toEqual([
      { id: 'rule-changed:2026-05-11', planDate: '2026-05-11' },
      { id: 'rule-changed:2026-05-13', planDate: '2026-05-15' },
    ]);

    const detailResolved = resolveRecurringOccurrenceTask(snapshot, 'rule-changed', '2026-05-13');
    expect(detailResolved).toMatchObject({
      id: 'rule-changed:2026-05-13',
      planDate: '2026-05-15',
    });
    expect(resolveRecurringOccurrenceTask(snapshot, 'rule-changed', '2026-05-14')).toBeUndefined();
    expect(resolveRecurringOccurrenceTask(snapshot, 'rule-changed', '2026-05-12')).toBeUndefined();
    expect(resolveRecurringOccurrenceTask(snapshot, 'rule-changed', '2026-02-30')).toBeUndefined();

    expect(
      resolveTasksForDateRange(snapshot, {
        startDate: '2026-02-30',
        endDate: '2026-05-17',
      }),
    ).toEqual([]);
  });

  it('TM-12: suppresses uncompleted rescheduled occurrences past until while preserving completed history', () => {
    const bounded = createTask({
      id: 'bounded-rec',
      dateMode: 'recurring',
      startDate: '2026-05-01',
      recurringRule: { frequency: 'daily', interval: 1, until: '2026-05-10' },
    });
    const resolved = resolveTasksForDateRange(
      {
        tasks: [bounded],
        taskOccurrences: [
          {
            id: 'bounded-rec:2026-05-09',
            taskId: 'bounded-rec',
            occurrenceDate: '2026-05-09',
            effectiveDate: '2026-05-12',
            statusOverride: 'todo',
            createdAt: '2026-05-09T08:00:00.000Z',
            updatedAt: '2026-05-09T08:00:00.000Z',
          },
          {
            id: 'bounded-rec:2026-05-08',
            taskId: 'bounded-rec',
            occurrenceDate: '2026-05-08',
            effectiveDate: '2026-05-13',
            statusOverride: 'completed',
            createdAt: '2026-05-08T08:00:00.000Z',
            updatedAt: '2026-05-08T08:00:00.000Z',
          },
        ],
      },
      { startDate: '2026-05-11', endDate: '2026-05-15' },
    );
    expect(resolved.map((item) => item.id)).toEqual(['bounded-rec:2026-05-08']);

    // Range covering BOTH occurrenceDate (05-09) and effectiveDate (05-12) must also suppress uncompleted past-until
    const wideResolved = resolveTasksForDateRange(
      {
        tasks: [bounded],
        taskOccurrences: [
          {
            id: 'bounded-rec:2026-05-09',
            taskId: 'bounded-rec',
            occurrenceDate: '2026-05-09',
            effectiveDate: '2026-05-12',
            statusOverride: 'todo',
            createdAt: '2026-05-09T08:00:00.000Z',
            updatedAt: '2026-05-09T08:00:00.000Z',
          },
          {
            id: 'bounded-rec:2026-05-08',
            taskId: 'bounded-rec',
            occurrenceDate: '2026-05-08',
            effectiveDate: '2026-05-13',
            statusOverride: 'completed',
            createdAt: '2026-05-08T08:00:00.000Z',
            updatedAt: '2026-05-08T08:00:00.000Z',
          },
        ],
      },
      { startDate: '2026-05-08', endDate: '2026-05-15' },
    );
    expect(wideResolved.some((item) => item.id === 'bounded-rec:2026-05-09')).toBe(false);
    expect(wideResolved.some((item) => item.id === 'bounded-rec:2026-05-08')).toBe(true);

    // Direct detail resolution matches range suppression
    expect(
      resolveRecurringOccurrenceTask(
        {
          tasks: [bounded],
          taskOccurrences: [
            {
              id: 'bounded-rec:2026-05-09',
              taskId: 'bounded-rec',
              occurrenceDate: '2026-05-09',
              effectiveDate: '2026-05-12',
              statusOverride: 'todo',
              createdAt: '2026-05-09T08:00:00.000Z',
              updatedAt: '2026-05-09T08:00:00.000Z',
            },
          ],
        },
        'bounded-rec',
        '2026-05-09',
      ),
    ).toBeUndefined();

    // Invalid until suppresses rescheduled occurrences in both range and direct lookup
    const invalidUntilTask = createTask({
      id: 'bad-until-rec',
      dateMode: 'recurring',
      startDate: '2026-05-01',
      recurringRule: { frequency: 'daily', interval: 1, until: '2026-02-30' },
    });
    const invalidUntilSnapshot = {
      tasks: [invalidUntilTask],
      taskOccurrences: [
        {
          id: 'bad-until-rec:2026-05-02',
          taskId: 'bad-until-rec',
          occurrenceDate: '2026-05-02',
          effectiveDate: '2026-05-03',
          statusOverride: 'todo' as const,
          createdAt: '2026-05-02T08:00:00.000Z',
          updatedAt: '2026-05-02T08:00:00.000Z',
        },
      ],
    };
    expect(
      resolveTasksForDateRange(invalidUntilSnapshot, { startDate: '2026-05-01', endDate: '2026-05-05' }),
    ).toEqual([]);
    expect(resolveRecurringOccurrenceTask(invalidUntilSnapshot, 'bad-until-rec', '2026-05-02')).toBeUndefined();
  });
});
