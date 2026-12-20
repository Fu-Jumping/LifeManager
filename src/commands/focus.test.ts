import { describe, expect, it, vi } from 'vitest';
import type { AppRepository } from '../repositories/appRepository';
import type { FocusRepository } from '../repositories/focusRepository';
import type { HabitRepository } from '../repositories/habitRepository';
import type { ProgressRepository } from '../repositories/progressRepository';
import type { TaskRepository } from '../repositories/taskRepository';
import type { DBData, FocusLog, Habit, HabitRecord, ProgressRecord, Task } from '../types';
import { createFocusCommands } from './focus';

const createBaseDeps = (snapshot: DBData) => {
  const appRepo = {
    readSnapshot: vi.fn(async () => snapshot),
    writeCollection: vi.fn(async () => snapshot),
  } as unknown as AppRepository;
  const focusRepo = {
    writeAll: vi.fn(async (logs: FocusLog[]) => logs),
  } as unknown as Pick<FocusRepository, 'writeAll'>;
  const taskRepo = {
    writeAll: vi.fn(async (tasks: Task[]) => tasks),
  } as unknown as Pick<TaskRepository, 'writeAll'>;
  const progressRepo = {
    writeAll: vi.fn(async (records: ProgressRecord[]) => records),
  } as unknown as Pick<ProgressRepository, 'writeAll'>;
  const habitRepo = {
    writeHabitRecords: vi.fn(async (records: HabitRecord[]) => records),
  } as unknown as Pick<HabitRepository, 'writeHabitRecords'>;

  return {
    appRepo,
    focusRepo,
    taskRepo,
    progressRepo,
    habitRepo,
  };
};

describe('focus commands', () => {
  it('adds a focus session through the command owner and keeps derived collections aligned', async () => {
    const task: Task = {
      id: 'task-1',
      title: 'Day Task',
      status: 'todo',
      isDailyPlan: false,
      timeSpent: 0,
      createdAt: '2026-04-17T00:00:00.000Z',
      updatedAt: '2026-04-17T00:00:00.000Z',
      dateMode: 'progress',
      startDate: '2026-04-17',
      progressConfig: { type: 'time', total: 10, unit: '天', currentCount: 0 },
    } as Task;
    const habit: Habit = {
      id: 'habit-1',
      title: 'Focus Habit',
      type: 'time',
      goal: 30,
      unit: '分钟',
      frequency: { type: 'daily' },
      archived: false,
      createdAt: '2026-04-17T00:00:00.000Z',
      updatedAt: '2026-04-17T00:00:00.000Z',
      deletedAt: null,
    };
    const snapshot: DBData = {
      tasks: [task],
      habits: [habit],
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
      settings: undefined as never,
    };
    const deps = createBaseDeps(snapshot);
    const idQueue = ['focus-1', 'habit-record-1'];
    const commands = createFocusCommands({
      ...deps,
      createId: () => idQueue.shift() || 'fallback-id',
      now: () => '2026-04-17T12:00:00.000Z',
    });

    await commands.addFocusSession({
      date: '2026-04-17',
      startTime: '10:00',
      endTime: '10:02',
      duration: 2,
      tag: 'Focus',
      taskId: 'task-1',
      habitId: 'habit-1',
    });

    expect(deps.focusRepo.writeAll).toHaveBeenCalledWith([
      expect.objectContaining({
        id: 'focus-1',
        date: '2026-04-17',
        duration: 2,
        taskId: 'task-1',
        habitId: 'habit-1',
        createdAt: '2026-04-17T12:00:00.000Z',
        updatedAt: '2026-04-17T12:00:00.000Z',
        deletedAt: null,
      }),
    ]);
    expect(deps.appRepo.writeCollection).toHaveBeenCalledWith('dailyStats', [
      { date: '2026-04-17', focusDuration: 2 },
    ]);
    expect(deps.taskRepo.writeAll).toHaveBeenCalledWith([
      expect.objectContaining({
        id: 'task-1',
        timeSpent: 2,
        progressConfig: expect.objectContaining({ currentCount: 1 }),
        updatedAt: '2026-04-17T12:00:00.000Z',
      }),
    ]);
    expect(deps.progressRepo.writeAll).toHaveBeenCalledWith([
      expect.objectContaining({
        id: 'task-1:2026-04-17:focus-day',
        taskId: 'task-1',
        date: '2026-04-17',
        unitType: 'day',
        delta: 1,
        source: 'focus',
      }),
    ]);
    expect(deps.habitRepo.writeHabitRecords).toHaveBeenCalledWith([
      expect.objectContaining({
        id: 'habit-record-1',
        habitId: 'habit-1',
        date: '2026-04-17',
        value: 2,
        completed: false,
        createdAt: '2026-04-17T12:00:00.000Z',
        updatedAt: '2026-04-17T12:00:00.000Z',
        deletedAt: null,
      }),
    ]);
  });

  it('replaces only the targeted cross-midnight slice without soft-deleting sibling session slices', async () => {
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
      updatedAt: '2026-03-19T00:00:00.000Z',
      deletedAt: null,
    };
    const snapshot: DBData = {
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
          createdAt: '2026-03-19T23:50:00.000Z',
          updatedAt: '2026-03-19T23:50:00.000Z',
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
          createdAt: '2026-03-20T00:00:00.000Z',
          updatedAt: '2026-03-20T00:00:00.000Z',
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
      settings: undefined as never,
    };
    const deps = createBaseDeps(snapshot);
    const commands = createFocusCommands({
      ...deps,
      createId: () => 'unused-id',
      now: () => '2026-03-20T01:00:00.000Z',
    });

    await commands.replaceFocusSession('focus-1', {
      taskId: 'task-1',
      habitId: 'habit-1',
      sessionId: 'session-1',
      date: '2026-03-19',
      startTime: '23:40',
      endTime: '23:55',
      duration: 15,
      tag: 'Edited Night Focus',
    });

    expect(deps.focusRepo.writeAll).toHaveBeenCalledWith([
      expect.objectContaining({
        id: 'focus-1',
        date: '2026-03-19',
        duration: 15,
        tag: 'Edited Night Focus',
        createdAt: '2026-03-19T23:50:00.000Z',
        updatedAt: '2026-03-20T01:00:00.000Z',
        deletedAt: null,
      }),
      expect.objectContaining({
        id: 'focus-2',
        date: '2026-03-20',
        duration: 10,
      }),
    ]);
    const writtenLogs = (deps.focusRepo.writeAll as ReturnType<typeof vi.fn>).mock.calls[0]?.[0] as FocusLog[];
    expect(writtenLogs.find((item) => item.id === 'focus-2')?.deletedAt).toBeUndefined();
    expect(deps.appRepo.writeCollection).toHaveBeenCalledWith('dailyStats', [
      { date: '2026-03-19', focusDuration: 15 },
      { date: '2026-03-20', focusDuration: 10 },
    ]);
    expect(deps.taskRepo.writeAll).toHaveBeenCalledWith([
      expect.objectContaining({
        id: 'task-1',
        timeSpent: 25,
        progressConfig: expect.objectContaining({ currentCount: 2 }),
        updatedAt: '2026-03-20T01:00:00.000Z',
      }),
    ]);
    expect(deps.progressRepo.writeAll).toHaveBeenCalledWith([
      expect.objectContaining({
        id: 'task-1:2026-03-19:focus-day',
        date: '2026-03-19',
      }),
      expect.objectContaining({
        id: 'task-1:2026-03-20:focus-day',
        date: '2026-03-20',
      }),
    ]);
    expect(deps.habitRepo.writeHabitRecords).toHaveBeenCalledWith([
      expect.objectContaining({
        id: 'habit-record-1',
        date: '2026-03-19',
        value: 15,
      }),
      expect.objectContaining({
        id: 'habit-record-2',
        date: '2026-03-20',
        value: 10,
      }),
    ]);
  });

  it('uses settings.schedule.dayStartHour when splitting a focus session', async () => {
    const snapshot: DBData = {
      tasks: [],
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
        schedule: {
          startHour: 7,
          endHour: 23,
          startOfWeek: 1,
          dayStartHour: 3,
          timeFormat: '24h',
          dateFormat: 'YYYY-MM-DD',
          dateSeparator: '-',
        },
      } as DBData['settings'],
    };
    const deps = createBaseDeps(snapshot);
    const commands = createFocusCommands({
      ...deps,
      createId: () => 'focus-night',
      now: () => '2026-12-18T01:30:00.000Z',
    });

    await commands.addFocusSession({
      date: '2026-12-17',
      startTime: '23:30',
      endTime: '01:30',
      duration: 120,
      tag: 'Late Study',
    });

    expect(deps.focusRepo.writeAll).toHaveBeenCalledWith([
      expect.objectContaining({
        id: 'focus-night',
        date: '2026-12-17',
        startTime: '23:30',
        endTime: '01:30',
        duration: 120,
      }),
    ]);
  });

  it('soft deletes a focus session and clears its derived stats/progress footprint', async () => {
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
      updatedAt: '2026-03-19T00:00:00.000Z',
      deletedAt: null,
    };
    const snapshot: DBData = {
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
          createdAt: '2026-03-19T10:00:00.000Z',
          updatedAt: '2026-03-19T10:20:00.000Z',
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
      settings: undefined as never,
    };
    const deps = createBaseDeps(snapshot);
    const commands = createFocusCommands({
      ...deps,
      now: () => '2026-03-19T11:00:00.000Z',
    });

    await commands.deleteFocusSession('focus-1');

    expect(deps.focusRepo.writeAll).toHaveBeenCalledWith([
      expect.objectContaining({
        id: 'focus-1',
        deletedAt: '2026-03-19T11:00:00.000Z',
      }),
    ]);
    expect(deps.appRepo.writeCollection).toHaveBeenCalledWith('dailyStats', []);
    expect(deps.taskRepo.writeAll).toHaveBeenCalledWith([
      expect.objectContaining({
        id: 'task-1',
        timeSpent: 0,
        progressConfig: expect.objectContaining({ currentCount: 0 }),
        updatedAt: '2026-03-19T11:00:00.000Z',
      }),
    ]);
    expect(deps.progressRepo.writeAll).toHaveBeenCalledWith([]);
    expect(deps.habitRepo.writeHabitRecords).toHaveBeenCalledWith([
      expect.objectContaining({
        id: 'habit-record-1',
        deletedAt: '2026-03-19T11:00:00.000Z',
      }),
    ]);
  });

  it('keeps early-morning logical date idempotent on replace, supports count+天 day progress, and ignores 0-minute logs', async () => {
    const countDayTask: Task = {
      id: 'task-count-day',
      title: 'Count Day Task',
      status: 'todo',
      isDailyPlan: false,
      timeSpent: 0,
      createdAt: '2026-04-10T00:00:00.000Z',
      updatedAt: '2026-04-10T00:00:00.000Z',
      dateMode: 'progress',
      startDate: '2026-04-10',
      progressConfig: { type: 'count', total: 10, unit: '天', currentCount: 0 },
    } as Task;
    const snapshot: DBData = {
      tasks: [countDayTask],
      habits: [],
      habitRecords: [],
      focusLogs: [
        {
          id: 'focus-early',
          date: '2026-04-10',
          startTime: '01:00',
          endTime: '01:30',
          duration: 30,
          tag: 'Night',
          taskId: 'task-count-day',
          createdAt: '2026-04-11T01:00:00.000Z',
          updatedAt: '2026-04-11T01:30:00.000Z',
        },
        {
          id: 'focus-zero',
          date: '2026-04-12',
          startTime: '09:00',
          endTime: '09:00',
          duration: 0,
          tag: 'Zero',
          taskId: 'task-count-day',
        },
      ],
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
      settings: { schedule: { dayStartHour: 4 } } as DBData['settings'],
    };
    const deps = createBaseDeps(snapshot);
    const commands = createFocusCommands({
      ...deps,
      createId: () => 'new-id',
      now: () => '2026-04-12T12:00:00.000Z',
    });

    await commands.replaceFocusSession('focus-early', {
      date: '2026-04-10',
      startTime: '01:00',
      endTime: '01:30',
      duration: 30,
      tag: 'Edited Night',
      taskId: 'task-count-day',
    });

    const writtenLogs = (deps.focusRepo.writeAll as ReturnType<typeof vi.fn>).mock.calls[0]?.[0] as FocusLog[];
    expect(writtenLogs.find((item) => item.id === 'focus-early')?.date).toBe('2026-04-10');
    expect(deps.appRepo.writeCollection).toHaveBeenCalledWith('dailyStats', [
      { date: '2026-04-10', focusDuration: 30 },
    ]);
    expect(deps.progressRepo.writeAll).toHaveBeenCalledWith([
      expect.objectContaining({
        id: 'task-count-day:2026-04-10:focus-day',
        taskId: 'task-count-day',
        date: '2026-04-10',
        unitType: 'day',
        delta: 1,
      }),
    ]);
  });

  it('replaces cross-midnight sibling slices in place without duplicating on repeat update and skips deleted logs', async () => {
    let seq = 0;
    const snapshot: DBData = {
      tasks: [],
      habits: [],
      habitRecords: [],
      focusLogs: [
        {
          id: 'focus-a',
          sessionId: 'sess-x',
          date: '2026-05-01',
          startTime: '23:30',
          endTime: '23:59',
          duration: 29,
          tag: '夜学',
          createdAt: '2026-05-01T23:30:00.000Z',
        },
        {
          id: 'focus-b',
          sessionId: 'sess-x',
          date: '2026-05-02',
          startTime: '00:00',
          endTime: '00:30',
          duration: 30,
          tag: '夜学',
          createdAt: '2026-05-02T00:00:00.000Z',
        },
        {
          id: 'focus-deleted',
          date: '2026-05-02',
          startTime: '10:00',
          endTime: '10:30',
          duration: 30,
          tag: '已删',
          deletedAt: '2026-05-02T11:00:00.000Z',
        },
      ],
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
      settings: undefined as never,
    };

    const deps = createBaseDeps(snapshot);
    const commands = createFocusCommands({
      ...deps,
      createId: () => `gen-${++seq}`,
      now: () => '2026-05-02T12:00:00.000Z',
    });

    await commands.replaceFocusSession('focus-a', {
      sessionId: 'sess-x',
      date: '2026-05-01',
      startTime: '23:30',
      endTime: '00:30',
      duration: 60,
      tag: '夜学改',
    });
    const afterFirst = (deps.focusRepo.writeAll as ReturnType<typeof vi.fn>).mock.calls[0]?.[0] as FocusLog[];
    expect(afterFirst.filter((item) => item.sessionId === 'sess-x' && !item.deletedAt)).toHaveLength(2);
    expect(afterFirst.find((item) => item.id === 'focus-b')?.tag).toBe('夜学改');

    await commands.replaceFocusSession('focus-deleted', {
      date: '2026-05-02',
      startTime: '10:00',
      endTime: '10:45',
      duration: 45,
      tag: '不应复活',
    });
    expect(deps.focusRepo.writeAll).toHaveBeenCalledTimes(1);
  });
});
