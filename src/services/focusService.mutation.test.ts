import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DBData, FocusLog, Habit, HabitRecord, ProgressRecord, Task } from '../types';
import { deleteFocusRecord, replaceFocusRecord } from './focusService';

vi.mock('./db', () => ({
  getDB: vi.fn(),
  replaceAllData: vi.fn(),
  updateDB: vi.fn(),
}));

import { getDB, updateDB } from './db';

describe('focusService mutations', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('replaces a focus record and keeps derived task, habit, stats, and progress data in sync', async () => {
    const task: Task = {
      id: 'task-1',
      title: 'Focus Task',
      status: 'todo',
      isDailyPlan: false,
      timeSpent: 20,
      createdAt: '2026-03-19T00:00:00.000Z',
      updatedAt: '2026-03-19T00:00:00.000Z',
      dateMode: 'progress',
      startDate: '2026-03-19',
      progressConfig: { type: 'time', total: 5, unit: '天', currentCount: 1 },
    } as Task;

    const habit: Habit = {
      id: 'habit-1',
      title: 'Focus Habit',
      type: 'time',
      goal: 30,
      unit: '分钟',
      frequency: { type: 'daily' },
      archived: false,
      createdAt: '2026-03-19T00:00:00.000Z',
    };

    const oldLog: FocusLog = {
      id: 'focus-1',
      taskId: 'task-1',
      habitId: 'habit-1',
      date: '2026-03-19',
      startTime: '10:00',
      endTime: '10:20',
      duration: 20,
      tag: 'Old Focus',
    };

    const oldHabitRecord: HabitRecord = {
      id: 'habit-record-1',
      habitId: 'habit-1',
      date: '2026-03-19',
      value: 20,
      completed: false,
    };

    const oldProgressRecord: ProgressRecord = {
      id: 'task-1:2026-03-19:focus-day',
      taskId: 'task-1',
      date: '2026-03-19',
      unitType: 'day',
      delta: 1,
      source: 'focus',
      note: '专注计时',
      createdAt: '2026-03-19T10:20:00.000Z',
    };

    const db: DBData = {
      tasks: [task],
      habits: [habit],
      habitRecords: [oldHabitRecord],
      focusLogs: [oldLog],
      progressRecords: [oldProgressRecord],
      countdowns: [],
      journals: {},
      dailyStats: [{ date: '2026-03-19', focusDuration: 20 }],
      courses: [],
      courseExceptions: [],
      semesters: [],
      weeklyReviews: [],
      sleepRecords: [],
      dietRecords: [],
      waterRecords: [],
    };

    (getDB as any).mockResolvedValue(db);

    await replaceFocusRecord('focus-1', {
      taskId: 'task-1',
      habitId: 'habit-1',
      date: '2026-03-19',
      startTime: '10:00',
      endTime: '10:10',
      duration: 10,
      tag: 'Edited Focus',
    });

    const calls = (updateDB as any).mock.calls as Array<[string, unknown]>;
    const focusLogsCall = calls.find(([key]) => key === 'focusLogs');
    const dailyStatsCall = calls.find(([key]) => key === 'dailyStats');
    const tasksCall = calls.find(([key]) => key === 'tasks');
    const progressRecordsCall = calls.find(([key]) => key === 'progressRecords');
    const habitRecordsCall = calls.find(([key]) => key === 'habitRecords');

    expect(focusLogsCall?.[1]).toEqual([
      expect.objectContaining({
        id: 'focus-1',
        date: '2026-03-19',
        startTime: '10:00',
        endTime: '10:10',
        duration: 10,
        tag: 'Edited Focus',
      }),
    ]);

    expect(dailyStatsCall?.[1]).toEqual([{ date: '2026-03-19', focusDuration: 10 }]);

    const savedTask = (tasksCall?.[1] as Task[]).find((item) => item.id === 'task-1');
    expect(savedTask?.timeSpent).toBe(10);
    expect(savedTask?.progressConfig?.currentCount).toBe(1);

    expect(progressRecordsCall?.[1]).toEqual([
      expect.objectContaining({
        taskId: 'task-1',
        date: '2026-03-19',
        unitType: 'day',
        delta: 1,
        source: 'focus',
      }),
    ]);

    expect(habitRecordsCall?.[1]).toEqual([
      expect.objectContaining({
        habitId: 'habit-1',
        date: '2026-03-19',
        value: 10,
        completed: false,
      }),
    ]);
  });

  it('deletes a focus record and tombstones syncable source data while removing derived data', async () => {
    const task: Task = {
      id: 'task-1',
      title: 'Focus Task',
      status: 'todo',
      isDailyPlan: false,
      timeSpent: 20,
      createdAt: '2026-03-19T00:00:00.000Z',
      updatedAt: '2026-03-19T00:00:00.000Z',
      dateMode: 'progress',
      startDate: '2026-03-19',
      progressConfig: { type: 'time', total: 5, unit: '天', currentCount: 1 },
    } as Task;

    const habit: Habit = {
      id: 'habit-1',
      title: 'Focus Habit',
      type: 'time',
      goal: 30,
      unit: '分钟',
      frequency: { type: 'daily' },
      archived: false,
      createdAt: '2026-03-19T00:00:00.000Z',
    };

    const db: DBData = {
      tasks: [task],
      habits: [habit],
      habitRecords: [
        {
          id: 'habit-record-1',
          habitId: 'habit-1',
          date: '2026-03-19',
          value: 20,
          completed: false,
        },
      ],
      focusLogs: [
        {
          id: 'focus-1',
          taskId: 'task-1',
          habitId: 'habit-1',
          date: '2026-03-19',
          startTime: '10:00',
          endTime: '10:20',
          duration: 20,
          tag: 'Old Focus',
        },
      ],
      progressRecords: [
        {
          id: 'task-1:2026-03-19:focus-day',
          taskId: 'task-1',
          date: '2026-03-19',
          unitType: 'day',
          delta: 1,
          source: 'focus',
          note: '专注计时',
          createdAt: '2026-03-19T10:20:00.000Z',
        },
      ],
      countdowns: [],
      journals: {},
      dailyStats: [{ date: '2026-03-19', focusDuration: 20 }],
      courses: [],
      courseExceptions: [],
      semesters: [],
      weeklyReviews: [],
      sleepRecords: [],
      dietRecords: [],
      waterRecords: [],
    };

    (getDB as any).mockResolvedValue(db);

    await deleteFocusRecord('focus-1');

    const calls = (updateDB as any).mock.calls as Array<[string, unknown]>;
    const focusLogsCall = calls.find(([key]) => key === 'focusLogs');
    const dailyStatsCall = calls.find(([key]) => key === 'dailyStats');
    const tasksCall = calls.find(([key]) => key === 'tasks');
    const progressRecordsCall = calls.find(([key]) => key === 'progressRecords');
    const habitRecordsCall = calls.find(([key]) => key === 'habitRecords');

    expect(focusLogsCall?.[1]).toEqual([
      expect.objectContaining({
        id: 'focus-1',
        deletedAt: expect.any(String),
      }),
    ]);
    expect(dailyStatsCall?.[1]).toEqual([]);

    const savedTask = (tasksCall?.[1] as Task[]).find((item) => item.id === 'task-1');
    expect(savedTask?.timeSpent).toBe(0);
    expect(savedTask?.progressConfig?.currentCount).toBe(0);

    expect(progressRecordsCall?.[1]).toEqual([]);
    expect(habitRecordsCall?.[1]).toEqual([
      expect.objectContaining({
        id: 'habit-record-1',
        deletedAt: expect.any(String),
      }),
    ]);
  });

  it('replaces a cross-midnight focus session as a whole instead of leaving sibling slices behind', async () => {
    const task: Task = {
      id: 'task-1',
      title: 'Night Task',
      status: 'todo',
      isDailyPlan: false,
      timeSpent: 20,
      createdAt: '2026-03-19T00:00:00.000Z',
      updatedAt: '2026-03-19T00:00:00.000Z',
      dateMode: 'progress',
      startDate: '2026-03-19',
      progressConfig: { type: 'time', total: 5, unit: '天', currentCount: 2 },
    } as Task;

    const habit: Habit = {
      id: 'habit-1',
      title: 'Night Habit',
      type: 'time',
      goal: 30,
      unit: '分钟',
      frequency: { type: 'daily' },
      archived: false,
      createdAt: '2026-03-19T00:00:00.000Z',
    };

    const db: DBData = {
      tasks: [task],
      habits: [habit],
      habitRecords: [
        { id: 'habit-record-1', habitId: 'habit-1', date: '2026-03-19', value: 10, completed: false },
        { id: 'habit-record-2', habitId: 'habit-1', date: '2026-03-20', value: 10, completed: false },
      ],
      focusLogs: [
        {
          id: 'focus-1',
          sessionId: 'session-1',
          taskId: 'task-1',
          habitId: 'habit-1',
          date: '2026-03-19',
          startTime: '23:50',
          endTime: '00:00',
          duration: 10,
          tag: 'Night Focus',
        },
        {
          id: 'focus-2',
          sessionId: 'session-1',
          taskId: 'task-1',
          habitId: 'habit-1',
          date: '2026-03-20',
          startTime: '00:00',
          endTime: '00:10',
          duration: 10,
          tag: 'Night Focus',
        },
      ],
      progressRecords: [
        {
          id: 'task-1:2026-03-19:focus-day',
          taskId: 'task-1',
          date: '2026-03-19',
          unitType: 'day',
          delta: 1,
          source: 'focus',
          note: '专注计时',
          createdAt: '2026-03-19T23:59:00.000Z',
        },
        {
          id: 'task-1:2026-03-20:focus-day',
          taskId: 'task-1',
          date: '2026-03-20',
          unitType: 'day',
          delta: 1,
          source: 'focus',
          note: '专注计时',
          createdAt: '2026-03-20T00:10:00.000Z',
        },
      ],
      countdowns: [],
      journals: {},
      dailyStats: [
        { date: '2026-03-19', focusDuration: 10 },
        { date: '2026-03-20', focusDuration: 10 },
      ],
      courses: [],
      courseExceptions: [],
      semesters: [],
      weeklyReviews: [],
      sleepRecords: [],
      dietRecords: [],
      waterRecords: [],
    };

    (getDB as any).mockResolvedValue(db);

    await replaceFocusRecord('focus-1', {
      taskId: 'task-1',
      habitId: 'habit-1',
      sessionId: 'session-1',
      date: '2026-03-19',
      startTime: '23:40',
      endTime: '23:55',
      duration: 15,
      tag: 'Edited Night Focus',
    });

    const calls = (updateDB as any).mock.calls as Array<[string, unknown]>;
    const focusLogsCall = calls.find(([key]) => key === 'focusLogs');
    const dailyStatsCall = calls.find(([key]) => key === 'dailyStats');
    const tasksCall = calls.find(([key]) => key === 'tasks');
    const progressRecordsCall = calls.find(([key]) => key === 'progressRecords');
    const habitRecordsCall = calls.find(([key]) => key === 'habitRecords');

    expect(focusLogsCall?.[1]).toEqual([
      expect.objectContaining({
        id: 'focus-1',
        sessionId: 'session-1',
        date: '2026-03-19',
        startTime: '23:40',
        endTime: '23:55',
        duration: 15,
        tag: 'Edited Night Focus',
        deletedAt: null,
      }),
      expect.objectContaining({
        id: 'focus-2',
        sessionId: 'session-1',
        deletedAt: expect.any(String),
      }),
    ]);

    expect(dailyStatsCall?.[1]).toEqual([{ date: '2026-03-19', focusDuration: 15 }]);

    const savedTask = (tasksCall?.[1] as Task[]).find((item) => item.id === 'task-1');
    expect(savedTask?.timeSpent).toBe(15);
    expect(savedTask?.progressConfig?.currentCount).toBe(1);

    expect(progressRecordsCall?.[1]).toEqual([
      expect.objectContaining({
        taskId: 'task-1',
        date: '2026-03-19',
        unitType: 'day',
        delta: 1,
        source: 'focus',
      }),
    ]);

    expect(habitRecordsCall?.[1]).toEqual([
      expect.objectContaining({
        habitId: 'habit-1',
        date: '2026-03-19',
        value: 15,
        completed: false,
        deletedAt: null,
      }),
      expect.objectContaining({
        id: 'habit-record-2',
        date: '2026-03-20',
        deletedAt: expect.any(String),
      }),
    ]);
  });

  it('deletes all slices of a cross-midnight focus session by tombstoning them', async () => {
    const task: Task = {
      id: 'task-1',
      title: 'Night Task',
      status: 'todo',
      isDailyPlan: false,
      timeSpent: 20,
      createdAt: '2026-03-19T00:00:00.000Z',
      updatedAt: '2026-03-19T00:00:00.000Z',
      dateMode: 'progress',
      startDate: '2026-03-19',
      progressConfig: { type: 'time', total: 5, unit: '天', currentCount: 2 },
    } as Task;

    const habit: Habit = {
      id: 'habit-1',
      title: 'Night Habit',
      type: 'time',
      goal: 30,
      unit: '分钟',
      frequency: { type: 'daily' },
      archived: false,
      createdAt: '2026-03-19T00:00:00.000Z',
    };

    const db: DBData = {
      tasks: [task],
      habits: [habit],
      habitRecords: [
        { id: 'habit-record-1', habitId: 'habit-1', date: '2026-03-19', value: 10, completed: false },
        { id: 'habit-record-2', habitId: 'habit-1', date: '2026-03-20', value: 10, completed: false },
      ],
      focusLogs: [
        {
          id: 'focus-1',
          sessionId: 'session-1',
          taskId: 'task-1',
          habitId: 'habit-1',
          date: '2026-03-19',
          startTime: '23:50',
          endTime: '00:00',
          duration: 10,
          tag: 'Night Focus',
        },
        {
          id: 'focus-2',
          sessionId: 'session-1',
          taskId: 'task-1',
          habitId: 'habit-1',
          date: '2026-03-20',
          startTime: '00:00',
          endTime: '00:10',
          duration: 10,
          tag: 'Night Focus',
        },
      ],
      progressRecords: [
        {
          id: 'task-1:2026-03-19:focus-day',
          taskId: 'task-1',
          date: '2026-03-19',
          unitType: 'day',
          delta: 1,
          source: 'focus',
          note: '专注计时',
          createdAt: '2026-03-19T23:59:00.000Z',
        },
        {
          id: 'task-1:2026-03-20:focus-day',
          taskId: 'task-1',
          date: '2026-03-20',
          unitType: 'day',
          delta: 1,
          source: 'focus',
          note: '专注计时',
          createdAt: '2026-03-20T00:10:00.000Z',
        },
      ],
      countdowns: [],
      journals: {},
      dailyStats: [
        { date: '2026-03-19', focusDuration: 10 },
        { date: '2026-03-20', focusDuration: 10 },
      ],
      courses: [],
      courseExceptions: [],
      semesters: [],
      weeklyReviews: [],
      sleepRecords: [],
      dietRecords: [],
      waterRecords: [],
    };

    (getDB as any).mockResolvedValue(db);

    await deleteFocusRecord('focus-1');

    const calls = (updateDB as any).mock.calls as Array<[string, unknown]>;
    const focusLogsCall = calls.find(([key]) => key === 'focusLogs');
    const dailyStatsCall = calls.find(([key]) => key === 'dailyStats');
    const tasksCall = calls.find(([key]) => key === 'tasks');
    const progressRecordsCall = calls.find(([key]) => key === 'progressRecords');
    const habitRecordsCall = calls.find(([key]) => key === 'habitRecords');

    expect(focusLogsCall?.[1]).toEqual([
      expect.objectContaining({
        id: 'focus-1',
        deletedAt: expect.any(String),
      }),
      expect.objectContaining({
        id: 'focus-2',
        deletedAt: expect.any(String),
      }),
    ]);
    expect(dailyStatsCall?.[1]).toEqual([]);

    const savedTask = (tasksCall?.[1] as Task[]).find((item) => item.id === 'task-1');
    expect(savedTask?.timeSpent).toBe(0);
    expect(savedTask?.progressConfig?.currentCount).toBe(0);

    expect(progressRecordsCall?.[1]).toEqual([]);
    expect(habitRecordsCall?.[1]).toEqual([
      expect.objectContaining({
        id: 'habit-record-1',
        deletedAt: expect.any(String),
      }),
      expect.objectContaining({
        id: 'habit-record-2',
        deletedAt: expect.any(String),
      }),
    ]);
  });
});
