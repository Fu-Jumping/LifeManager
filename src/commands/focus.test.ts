import { describe, expect, it, vi } from 'vitest';
import type { AppRepository } from '../repositories/appRepository';
import type { FocusRepository } from '../repositories/focusRepository';
import type { HabitRepository } from '../repositories/habitRepository';
import type { ProgressRepository } from '../repositories/progressRepository';
import type { TaskRepository } from '../repositories/taskRepository';
import type { DBData, FocusLog, Habit, HabitRecord, ProgressRecord, Task } from '../types';
import { createFocusCommands, removeFocusSessionLogs, replaceFocusSessionLogs, resolveFocusTaskTargetId } from './focus';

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
    expect(afterFirst.filter((item) => !item.deletedAt)).toHaveLength(3);
    expect(afterFirst.find((item) => item.id === 'focus-b')?.sessionId).toBe('sess-x');
    expect(afterFirst.find((item) => item.id === 'focus-b')?.tag).toBe('夜学');
    expect(afterFirst.filter((item) => item.id !== 'focus-b' && item.tag === '夜学改')).toHaveLength(2);

    await commands.replaceFocusSession('focus-deleted', {
      date: '2026-05-02',
      startTime: '10:00',
      endTime: '10:45',
      duration: 45,
      tag: '不应复活',
    });
    expect(deps.focusRepo.writeAll).toHaveBeenCalledTimes(1);
  });

  it('CALFOC-6: skips updating existing habitRecords for archived/deleted habits and credits recurring occurrence focus to base task timeSpent', async () => {
    const recurringTask: Task = {
      id: 'rec-task-1',
      title: '每日复盘',
      status: 'todo',
      isDailyPlan: false,
      dateMode: 'recurring',
      recurringRule: { frequency: 'daily', interval: 1 },
      startDate: '2026-05-01',
      timeSpent: 15,
      createdAt: '2026-05-01T00:00:00.000Z',
      updatedAt: '2026-05-01T00:00:00.000Z',
    } as Task;
    const archivedHabit: Habit = {
      id: 'habit-archived',
      title: '已归档冥想',
      type: 'time',
      goal: 20,
      unit: '分钟',
      frequency: { type: 'daily' },
      archived: true,
      createdAt: '2026-05-01T00:00:00.000Z',
      updatedAt: '2026-05-01T00:00:00.000Z',
      deletedAt: null,
    };
    const deletedHabit: Habit = {
      id: 'habit-deleted',
      title: '已删除阅读',
      type: 'time',
      goal: 30,
      unit: '分钟',
      frequency: { type: 'daily' },
      archived: false,
      createdAt: '2026-05-01T00:00:00.000Z',
      updatedAt: '2026-05-01T00:00:00.000Z',
      deletedAt: '2026-05-27T09:00:00.000Z',
    };
    const existingArchivedRecord: HabitRecord = {
      id: 'hr-archived',
      habitId: 'habit-archived',
      date: '2026-05-27',
      value: 10,
      completed: false,
      createdAt: '2026-05-27T08:00:00.000Z',
      updatedAt: '2026-05-27T08:00:00.000Z',
      deletedAt: null,
    };
    const existingDeletedRecord: HabitRecord = {
      id: 'hr-deleted',
      habitId: 'habit-deleted',
      date: '2026-05-27',
      value: 12,
      completed: false,
      createdAt: '2026-05-27T08:00:00.000Z',
      updatedAt: '2026-05-27T08:00:00.000Z',
      deletedAt: null,
    };
    const snapshot: DBData = {
      tasks: [recurringTask],
      habits: [archivedHabit, deletedHabit],
      habitRecords: [existingArchivedRecord, existingDeletedRecord],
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
    let seq = 0;
    const commands = createFocusCommands({
      ...deps,
      createId: () => `focus-cal6-${++seq}`,
      now: () => '2026-05-27T10:30:00.000Z',
    });

    await commands.addFocusSession({
      date: '2026-05-27',
      startTime: '10:00',
      endTime: '10:25',
      duration: 25,
      tag: '每日复盘',
      taskId: 'rec-task-1:2026-05-27',
      habitId: 'habit-archived',
    });

    // Base recurring task accumulates timeSpent (15 + 25 = 40)
    expect(deps.taskRepo.writeAll).toHaveBeenCalledWith([
      expect.objectContaining({
        id: 'rec-task-1',
        timeSpent: 40,
      }),
    ]);
    // Archived habit's pre-existing HabitRecord must NOT be mutated
    expect(deps.habitRepo.writeHabitRecords).not.toHaveBeenCalled();

    // Soft-deleted habit with pre-existing HabitRecord must also NOT be mutated
    await commands.addFocusSession({
      date: '2026-05-27',
      startTime: '11:00',
      endTime: '11:20',
      duration: 20,
      tag: '已删除阅读',
      habitId: 'habit-deleted',
    });
    expect(deps.habitRepo.writeHabitRecords).not.toHaveBeenCalled();
  });

  it('FOC-2: keeps FocusLog.habitId metadata without injecting raw focus minutes into count or boolean habit records', async () => {
    const countHabit: Habit = {
      id: 'habit-count',
      title: '喝水',
      type: 'count',
      goal: 8,
      unit: '杯',
      frequency: { type: 'daily' },
      archived: false,
      createdAt: '2026-05-27T00:00:00.000Z',
      updatedAt: '2026-05-27T00:00:00.000Z',
      deletedAt: null,
    };
    const booleanHabit: Habit = {
      id: 'habit-bool',
      title: '早起打卡',
      type: 'boolean',
      goal: 1,
      unit: '次',
      frequency: { type: 'daily' },
      archived: false,
      createdAt: '2026-05-27T00:00:00.000Z',
      updatedAt: '2026-05-27T00:00:00.000Z',
      deletedAt: null,
    };
    const timeHabit: Habit = {
      id: 'habit-time',
      title: '阅读',
      type: 'time',
      goal: 30,
      unit: '分钟',
      frequency: { type: 'daily' },
      archived: false,
      createdAt: '2026-05-27T00:00:00.000Z',
      updatedAt: '2026-05-27T00:00:00.000Z',
      deletedAt: null,
    };
    const existingCountRecord: HabitRecord = {
      id: 'hr-count',
      habitId: 'habit-count',
      date: '2026-05-27',
      value: 3,
      completed: false,
      createdAt: '2026-05-27T08:00:00.000Z',
      updatedAt: '2026-05-27T08:00:00.000Z',
      deletedAt: null,
    };

    const snapshot: DBData = {
      tasks: [],
      habits: [countHabit, booleanHabit, timeHabit],
      habitRecords: [existingCountRecord],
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
    let seq = 0;
    const commands = createFocusCommands({
      ...deps,
      createId: () => `foc2-${++seq}`,
      now: () => '2026-05-27T10:30:00.000Z',
    });

    await commands.addFocusSession({
      date: '2026-05-27',
      startTime: '09:00',
      endTime: '09:25',
      duration: 25,
      tag: '喝水',
      habitId: 'habit-count',
    });
    expect(deps.focusRepo.writeAll).toHaveBeenLastCalledWith([
      expect.objectContaining({ habitId: 'habit-count', duration: 25 }),
    ]);
    expect(deps.habitRepo.writeHabitRecords).not.toHaveBeenCalled();

    await commands.addFocusSession({
      date: '2026-05-27',
      startTime: '10:00',
      endTime: '10:25',
      duration: 25,
      tag: '早起打卡',
      habitId: 'habit-bool',
    });
    expect(deps.focusRepo.writeAll).toHaveBeenLastCalledWith([
      expect.objectContaining({ habitId: 'habit-bool', duration: 25 }),
    ]);
    expect(deps.habitRepo.writeHabitRecords).not.toHaveBeenCalled();

    // Time-based habit still accumulates focus minutes normally
    await commands.addFocusSession({
      date: '2026-05-27',
      startTime: '11:00',
      endTime: '11:30',
      duration: 30,
      tag: '阅读',
      habitId: 'habit-time',
    });
    expect(deps.habitRepo.writeHabitRecords).toHaveBeenCalledTimes(1);
    expect(deps.habitRepo.writeHabitRecords).toHaveBeenCalledWith(expect.arrayContaining([
      existingCountRecord,
      expect.objectContaining({
        habitId: 'habit-time',
        date: '2026-05-27',
        value: 30,
        completed: true,
      }),
    ]));
  });

  it('T08-03: handles moved-date multi-slice cross-midnight replacements without duplicate IDs or dropping slices', () => {
    const existingLogs: FocusLog[] = [
      {
        id: 'focus-2',
        sessionId: 'sess-move',
        date: '2026-03-20',
        startTime: '00:00',
        endTime: '00:30',
        duration: 30,
        tag: '原次日段',
      },
      {
        id: 'focus-1',
        sessionId: 'sess-move',
        date: '2026-03-19',
        startTime: '23:30',
        endTime: '00:00',
        duration: 30,
        tag: '原首日段',
      },
    ];

    // Moved date produces 2 slices with a colliding ID on the second slice -> must deduplicate ID and keep sibling independent
    const movedReplacements: FocusLog[] = [
      {
        id: 'focus-1',
        sessionId: 'sess-move',
        date: '2026-03-21',
        startTime: '23:30',
        endTime: '00:00',
        duration: 30,
        tag: '改期跨夜',
      },
      {
        id: 'focus-2',
        sessionId: 'sess-move',
        date: '2026-03-22',
        startTime: '00:00',
        endTime: '00:30',
        duration: 30,
        tag: '改期跨夜',
      },
    ];

    const result = replaceFocusSessionLogs(existingLogs, 'focus-1', movedReplacements, 'sess-move');
    expect(result).toHaveLength(3);
    const ids = result.map((item) => item.id);
    expect(new Set(ids).size).toBe(3);
    expect(result.find((item) => item.date === '2026-03-20')).toMatchObject({
      id: 'focus-2',
      tag: '原次日段',
    });
    expect(result.find((item) => item.date === '2026-03-21')).toMatchObject({
      id: 'focus-1',
      tag: '改期跨夜',
    });
    expect(result.find((item) => item.date === '2026-03-22')).toMatchObject({
      tag: '改期跨夜',
    });
  });

  it('AUD-056 & AUD-062: detaches split sessionId when editing one slice with siblings, and deletes single vs whole session by scope', () => {
    const existingLogs: FocusLog[] = [
      {
        id: 'slice-a',
        sessionId: 'sess-shared',
        date: '2026-03-19',
        startTime: '23:30',
        endTime: '00:00',
        duration: 30,
        tag: '夜间专注',
      },
      {
        id: 'slice-b',
        sessionId: 'sess-shared',
        date: '2026-03-20',
        startTime: '00:00',
        endTime: '00:30',
        duration: 30,
        tag: '夜间专注',
      },
    ];

    let seq = 0;
    const replaced = replaceFocusSessionLogs(
      existingLogs,
      'slice-a',
      [
        {
          id: 'slice-a',
          sessionId: 'sess-shared',
          date: '2026-03-19',
          startTime: '23:50',
          endTime: '00:00',
          duration: 10,
          tag: '改短段',
        },
        {
          id: 'extra-1',
          sessionId: 'sess-shared',
          date: '2026-03-20',
          startTime: '00:00',
          endTime: '00:10',
          duration: 10,
          tag: '改短段',
        },
      ],
      'sess-shared',
      () => `detached-${++seq}`,
    );

    const siblingB = replaced.find((item) => item.id === 'slice-b');
    const editedA = replaced.find((item) => item.id === 'slice-a');
    expect(siblingB?.sessionId).toBe('sess-shared');
    expect(editedA?.sessionId).toBe('detached-1');

    const singleDeleted = removeFocusSessionLogs(
      existingLogs,
      existingLogs[0],
      'slice-a',
      '2026-03-20T10:00:00.000Z',
      'single',
    );
    expect(singleDeleted.find((item) => item.id === 'slice-a')?.deletedAt).toBe('2026-03-20T10:00:00.000Z');
    expect(singleDeleted.find((item) => item.id === 'slice-b')?.deletedAt).toBeUndefined();

    const sessionDeleted = removeFocusSessionLogs(
      existingLogs,
      existingLogs[0],
      'slice-a',
      '2026-03-20T10:05:00.000Z',
      'session',
    );
    expect(sessionDeleted.every((item) => item.deletedAt === '2026-03-20T10:05:00.000Z')).toBe(true);
  });

  it('LM-015: preserves colon-containing task IDs and only strips valid calendar date occurrence suffixes', () => {
    const taskMap = new Map<string, Task>([
      ['team:alpha', { id: 'team:alpha' } as Task],
      ['team:beta:2026-12-27', { id: 'team:beta:2026-12-27' } as Task],
    ]);

    expect(resolveFocusTaskTargetId('team:alpha', taskMap)).toBe('team:alpha');
    expect(resolveFocusTaskTargetId('team:alpha:2026-12-27', taskMap)).toBe('team:alpha');
    expect(resolveFocusTaskTargetId('team:alpha:2026-99-99', taskMap)).toBe('team:alpha:2026-99-99');
    expect(resolveFocusTaskTargetId('team:beta:2026-12-27', taskMap)).toBe('team:beta:2026-12-27');
    expect(resolveFocusTaskTargetId('import:123', taskMap)).toBe('import:123');
    expect(resolveFocusTaskTargetId('import:123:2026-05-01', taskMap)).toBe('import:123');
  });

  it('preserves baseline days on day-unit progress tasks, syncs currentCount on minute-unit progress tasks, and tombstones duplicate active habit records', async () => {
    const dayBaselineTask: Task = {
      id: 'task-day-base',
      title: '30天英语打卡',
      status: 'todo',
      isDailyPlan: false,
      timeSpent: 0,
      createdAt: '2026-03-01T00:00:00.000Z',
      updatedAt: '2026-03-01T00:00:00.000Z',
      dateMode: 'progress',
      startDate: '2026-03-01',
      progressConfig: { type: 'time', total: 30, unit: '天', currentCount: 5 },
    } as Task;
    const minuteProgressTask: Task = {
      id: 'task-min',
      title: '高数刷题120分钟',
      status: 'todo',
      isDailyPlan: false,
      timeSpent: 20,
      createdAt: '2026-03-01T00:00:00.000Z',
      updatedAt: '2026-03-01T00:00:00.000Z',
      dateMode: 'progress',
      startDate: '2026-03-01',
      progressConfig: { type: 'time', total: 120, unit: '分钟', currentCount: 20 },
    } as Task;
    const timeHabit: Habit = {
      id: 'habit-dup',
      title: '阅读',
      type: 'time',
      goal: 30,
      unit: '分钟',
      frequency: { type: 'daily' },
      archived: false,
      createdAt: '2026-03-01T00:00:00.000Z',
      updatedAt: '2026-03-01T00:00:00.000Z',
      deletedAt: null,
    };

    const snapshot: DBData = {
      tasks: [dayBaselineTask, minuteProgressTask],
      habits: [timeHabit],
      habitRecords: [
        {
          id: 'hr-old',
          habitId: 'habit-dup',
          date: '2026-03-19',
          value: 15,
          completed: false,
          createdAt: '2026-03-19T08:00:00.000Z',
          updatedAt: '2026-03-19T08:00:00.000Z',
          deletedAt: null,
        },
        {
          id: 'hr-new',
          habitId: 'habit-dup',
          date: '2026-03-19',
          value: 25,
          completed: false,
          createdAt: '2026-03-19T09:00:00.000Z',
          updatedAt: '2026-03-19T09:00:00.000Z',
          deletedAt: null,
        },
      ],
      focusLogs: [
        {
          id: 'focus-dup-habit',
          date: '2026-03-19',
          startTime: '09:00',
          endTime: '09:25',
          duration: 25,
          tag: '阅读',
          habitId: 'habit-dup',
          createdAt: '2026-03-19T09:00:00.000Z',
          updatedAt: '2026-03-19T09:25:00.000Z',
        },
      ],
      progressRecords: [],
      countdowns: [],
      journals: {},
      dailyStats: [{ date: '2026-03-19', focusDuration: 25 }],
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
    let seq = 0;
    const commands = createFocusCommands({
      ...deps,
      createId: () => `r4-focus-${++seq}`,
      now: () => '2026-03-19T12:00:00.000Z',
    });

    // 1. 天数型任务已有 5 天基线进度，新增 1 次专注应累加为 6 天而非清空成 1 天
    await commands.addFocusSession({
      date: '2026-03-19',
      startTime: '10:00',
      endTime: '10:30',
      duration: 30,
      tag: '英语专注',
      taskId: 'task-day-base',
    });
    const tasksAfterDay = (deps.taskRepo.writeAll as ReturnType<typeof vi.fn>).mock.calls[0]?.[0] as Task[];
    expect(tasksAfterDay.find((t) => t.id === 'task-day-base')?.progressConfig?.currentCount).toBe(6);

    // 2. 分钟型时间进度任务应同步更新 timeSpent 与 progressConfig.currentCount
    await commands.addFocusSession({
      date: '2026-03-19',
      startTime: '11:00',
      endTime: '11:30',
      duration: 30,
      tag: '高数刷题',
      taskId: 'task-min',
    });
    const tasksAfterMin = (deps.taskRepo.writeAll as ReturnType<typeof vi.fn>).mock.calls[1]?.[0] as Task[];
    expect(tasksAfterMin.find((t) => t.id === 'task-min')).toMatchObject({
      timeSpent: 50,
      progressConfig: expect.objectContaining({ currentCount: 50 }),
    });

    // 3. 删除关联计时习惯的专注记录时，同日重复活跃 HabitRecord 须全部软删不留孤儿
    await commands.deleteFocusSession('focus-dup-habit');
    const writtenHabits = (deps.habitRepo.writeHabitRecords as ReturnType<typeof vi.fn>).mock.calls[0]?.[0] as HabitRecord[];
    expect(writtenHabits.filter((r) => r.habitId === 'habit-dup' && r.date === '2026-03-19' && !r.deletedAt)).toHaveLength(0);
  });
});
