import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DBData, FocusLog, Habit, HabitRecord, ProgressRecord, Task } from '../types';
import type { AppRepository } from '../repositories/appRepository';
import type { FocusRepository } from '../repositories/focusRepository';
import type { HabitRepository } from '../repositories/habitRepository';
import type { ProgressRepository } from '../repositories/progressRepository';
import type { TaskRepository } from '../repositories/taskRepository';
import { enqueueCollectionOp } from '../utils/commandQueue';
import { deleteFocusRecord, replaceFocusRecord } from './focusService';

vi.mock('../commands/focus', () => ({
  addFocusSession: vi.fn(),
  replaceFocusSession: vi.fn(),
  deleteFocusSession: vi.fn(),
}));

import {
  deleteFocusSession,
  replaceFocusSession,
} from '../commands/focus';

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const createStatefulFocusTestHarness = (
  initialDb: DBData,
  hooks?: {
    onAfterFocusLogsWrite?: (db: DBData) => Promise<void> | void;
    onAfterTasksWrite?: (db: DBData) => Promise<void> | void;
    writeDelayMs?: number;
  },
) => {
  let state: DBData = structuredClone(initialDb);
  const events: string[] = [];

  const appRepo = {
    readSnapshot: vi.fn(async () => structuredClone(state)),
    readCollection: vi.fn(async <K extends keyof DBData>(key: K) => structuredClone(state[key])),
    writeCollection: vi.fn(async <K extends keyof DBData>(key: K, value: DBData[K]) => {
      if (hooks?.writeDelayMs) {
        await delay(hooks.writeDelayMs);
      }
      events.push(`write:${String(key)}`);
      state = { ...state, [key]: structuredClone(value) };
      return structuredClone(state);
    }),
  } as unknown as AppRepository;

  const focusRepo: Pick<FocusRepository, 'writeAll'> = {
    writeAll: vi.fn(async (logs: FocusLog[]) => {
      if (hooks?.writeDelayMs) {
        await delay(hooks.writeDelayMs);
      }
      events.push('write:focusLogs');
      state = { ...state, focusLogs: structuredClone(logs) };
      await hooks?.onAfterFocusLogsWrite?.(state);
      return logs;
    }),
  };

  const taskRepo: Pick<TaskRepository, 'writeAll'> = {
    writeAll: vi.fn(async (tasks: Task[]) => {
      if (hooks?.writeDelayMs) {
        await delay(hooks.writeDelayMs);
      }
      events.push('write:tasks');
      state = { ...state, tasks: structuredClone(tasks) };
      await hooks?.onAfterTasksWrite?.(state);
      return tasks;
    }),
  };

  const progressRepo: Pick<ProgressRepository, 'writeAll'> = {
    writeAll: vi.fn(async (records: ProgressRecord[]) => {
      events.push('write:progressRecords');
      state = { ...state, progressRecords: structuredClone(records) };
      return records;
    }),
  };

  const habitRepo: Pick<HabitRepository, 'writeHabitRecords'> = {
    writeHabitRecords: vi.fn(async (records: HabitRecord[]) => {
      events.push('write:habitRecords');
      state = { ...state, habitRecords: structuredClone(records) };
      return records;
    }),
  };

  return {
    getState: () => state,
    mutateState: (updater: (draft: DBData) => DBData) => {
      state = updater(structuredClone(state));
    },
    events,
    deps: { appRepo, focusRepo, taskRepo, progressRepo, habitRepo },
  };
};

const createEmptyDb = (overrides: Partial<DBData> = {}): DBData => ({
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
  dietFavorites: [],
  waterRecords: [],
  settings: undefined as never,
  ...overrides,
});

describe('focusService mutation compatibility wrappers', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('delegates replaceFocusRecord to the focus command owner', async () => {
    const draft: Omit<FocusLog, 'id'> = {
      date: '2026-03-19',
      startTime: '10:00',
      endTime: '10:10',
      duration: 10,
      tag: 'Edited Focus',
      taskId: 'task-1',
    };

    await replaceFocusRecord('focus-1', draft);

    expect(replaceFocusSession).toHaveBeenCalledWith('focus-1', draft);
  });

  it('delegates deleteFocusRecord to the focus command owner', async () => {
    await deleteFocusRecord('focus-1');

    expect(deleteFocusSession).toHaveBeenCalledWith('focus-1');
  });
});

describe('STOR-3: focus commands multi-collection locking and stale-read protection', () => {
  it('serializes addFocusSession with a concurrent single-collection tasks edit so neither update is lost', async () => {
    const { createFocusCommands } = await vi.importActual<typeof import('../commands/focus')>('../commands/focus');
    const task: Task = {
      id: 'task-1',
      title: 'Original Title',
      status: 'todo',
      isDailyPlan: false,
      timeSpent: 10,
      createdAt: '2026-04-17T00:00:00.000Z',
      updatedAt: '2026-04-17T00:00:00.000Z',
      dateMode: 'progress',
      startDate: '2026-04-17',
      progressConfig: { type: 'time', total: 10, unit: '天', currentCount: 0 },
    } as Task;
    const harness = createStatefulFocusTestHarness(
      createEmptyDb({ tasks: [task] }),
      { writeDelayMs: 10 },
    );

    let seq = 0;
    const commands = createFocusCommands({
      ...harness.deps,
      createId: () => `focus-${++seq}`,
      now: () => '2026-04-17T12:00:00.000Z',
    });

    const focusWrite = commands.addFocusSession({
      date: '2026-04-17',
      startTime: '10:00',
      endTime: '10:25',
      duration: 25,
      tag: 'Deep Work',
      taskId: 'task-1',
    });

    // 与专注写入同时触发单集合 tasks 编辑（如用户修改标题并完成任务）
    const concurrentTaskEdit = enqueueCollectionOp('tasks', async () => {
      const snapshot = await harness.deps.appRepo.readSnapshot();
      const updatedTasks = snapshot.tasks.map((item) =>
        item.id === 'task-1'
          ? { ...item, title: 'Renamed By User', status: 'completed' as const }
          : item,
      );
      await harness.deps.taskRepo.writeAll(updatedTasks);
    });

    await Promise.all([focusWrite, concurrentTaskEdit]);

    const finalTask = harness.getState().tasks.find((item) => item.id === 'task-1');
    expect(finalTask).toMatchObject({
      id: 'task-1',
      title: 'Renamed By User',
      status: 'completed',
      timeSpent: 35,
      progressConfig: expect.objectContaining({ currentCount: 1 }),
    });
    expect(harness.getState().focusLogs).toHaveLength(1);
    expect(harness.getState().dailyStats).toEqual([{ date: '2026-04-17', focusDuration: 25 }]);
  });

  it('serializes two concurrent addFocusSession calls without losing either session across all 5 collections', async () => {
    const { createFocusCommands } = await vi.importActual<typeof import('../commands/focus')>('../commands/focus');
    const task: Task = {
      id: 'task-1',
      title: 'Study Task',
      status: 'todo',
      isDailyPlan: false,
      timeSpent: 0,
      createdAt: '2026-04-17T00:00:00.000Z',
      updatedAt: '2026-04-17T00:00:00.000Z',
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

    const harness = createStatefulFocusTestHarness(
      createEmptyDb({ tasks: [task], habits: [habit] }),
      { writeDelayMs: 8 },
    );

    let seq = 0;
    const commands = createFocusCommands({
      ...harness.deps,
      createId: () => `id-${++seq}`,
      now: () => '2026-04-17T12:00:00.000Z',
    });

    await Promise.all([
      commands.addFocusSession({
        date: '2026-04-17',
        startTime: '09:00',
        endTime: '09:20',
        duration: 20,
        tag: 'Session 1',
        taskId: 'task-1',
        habitId: 'habit-1',
      }),
      commands.addFocusSession({
        date: '2026-04-17',
        startTime: '10:00',
        endTime: '10:15',
        duration: 15,
        tag: 'Session 2',
        taskId: 'task-1',
        habitId: 'habit-1',
      }),
    ]);

    const finalState = harness.getState();
    expect(finalState.focusLogs).toHaveLength(2);
    expect(finalState.dailyStats).toEqual([{ date: '2026-04-17', focusDuration: 35 }]);
    expect(finalState.tasks.find((item) => item.id === 'task-1')?.timeSpent).toBe(35);
    expect(finalState.habitRecords).toHaveLength(1);
    expect(finalState.habitRecords[0]).toMatchObject({
      habitId: 'habit-1',
      value: 35,
      completed: true,
    });
  });

  it('re-reads fresh tasks, progressRecords, and habitRecords mid-mutation so background cross-process writes are preserved', async () => {
    const { createFocusCommands } = await vi.importActual<typeof import('../commands/focus')>('../commands/focus');
    const task: Task = {
      id: 'task-1',
      title: 'Initial Title',
      status: 'todo',
      isDailyPlan: false,
      timeSpent: 10,
      createdAt: '2026-04-17T00:00:00.000Z',
      updatedAt: '2026-04-17T00:00:00.000Z',
      dateMode: 'progress',
      startDate: '2026-04-17',
      progressConfig: { type: 'time', total: 10, unit: '天', currentCount: 0 },
    } as Task;
    const habit: Habit = {
      id: 'habit-1',
      title: 'Reading',
      type: 'time',
      goal: 30,
      unit: '分钟',
      frequency: { type: 'daily' },
      archived: false,
      createdAt: '2026-04-17T00:00:00.000Z',
      updatedAt: '2026-04-17T00:00:00.000Z',
      deletedAt: null,
    };

    const harness = createStatefulFocusTestHarness(
      createEmptyDb({
        tasks: [task],
        habits: [habit],
      }),
      {
        // 模拟主进程（如 AI 写入工具）在 focusLogs 刚落盘、tasks/progressRecords 尚未写盘的窗口内并发改写数据
        onAfterFocusLogsWrite: () => {
          harness.mutateState((draft) => ({
            ...draft,
            tasks: [
              { ...draft.tasks[0]!, title: 'Updated By Main AI' },
              {
                id: 'task-ai-new',
                title: 'AI Created Task',
                status: 'todo',
                isDailyPlan: false,
                timeSpent: 0,
                createdAt: '2026-04-17T11:59:00.000Z',
                updatedAt: '2026-04-17T11:59:00.000Z',
              } as Task,
            ],
            progressRecords: [
              ...(draft.progressRecords ?? []),
              {
                id: 'manual-progress-1',
                taskId: 'task-1',
                date: '2026-04-16',
                unitType: 'day',
                delta: 1,
                source: 'manual',
                createdAt: '2026-04-17T11:59:00.000Z',
              },
            ],
          }));
        },
        // 模拟主进程在 tasks 写盘完成、habitRecords 写盘前的窗口内并发写入了一条其他习惯打卡
        onAfterTasksWrite: () => {
          harness.mutateState((draft) => ({
            ...draft,
            habitRecords: [
              ...draft.habitRecords,
              {
                id: 'other-habit-record',
                habitId: 'habit-other',
                date: '2026-04-17',
                value: 1,
                completed: true,
                createdAt: '2026-04-17T11:59:30.000Z',
                updatedAt: '2026-04-17T11:59:30.000Z',
                deletedAt: null,
              },
            ],
          }));
        },
      },
    );

    let seq = 0;
    const commands = createFocusCommands({
      ...harness.deps,
      createId: () => `gen-${++seq}`,
      now: () => '2026-04-17T12:00:00.000Z',
    });

    await commands.addFocusSession({
      date: '2026-04-17',
      startTime: '11:00',
      endTime: '11:20',
      duration: 20,
      tag: 'Deep Work',
      taskId: 'task-1',
      habitId: 'habit-1',
    });

    const finalState = harness.getState();
    // 1) AI 修改的标题与新增任务均保留，且专注时长与天数进度正确累加
    expect(finalState.tasks.find((item) => item.id === 'task-1')).toMatchObject({
      title: 'Updated By Main AI',
      timeSpent: 30,
    });
    expect(finalState.tasks.find((item) => item.id === 'task-ai-new')?.title).toBe('AI Created Task');
    // 2) AI 并发写入的手动进度记录与专注天数记录同时存在
    expect((finalState.progressRecords ?? []).map((item) => item.id).sort()).toEqual([
      'manual-progress-1',
      'task-1:2026-04-17:focus-day',
    ]);
    // 3) 并发写入的另一条习惯记录与本次专注习惯记录均完整保留
    expect(finalState.habitRecords.map((item) => item.habitId).sort()).toEqual([
      'habit-1',
      'habit-other',
    ]);
  });

  it('skips redundant writes when deleteFocusSession targets a missing or already-deleted record', async () => {
    const { createFocusCommands } = await vi.importActual<typeof import('../commands/focus')>('../commands/focus');
    const harness = createStatefulFocusTestHarness(
      createEmptyDb({
        focusLogs: [
          {
            id: 'already-deleted',
            date: '2026-04-17',
            startTime: '09:00',
            endTime: '09:20',
            duration: 20,
            tag: 'Old',
            deletedAt: '2026-04-17T10:00:00.000Z',
          },
        ],
      }),
    );

    const commands = createFocusCommands({
      ...harness.deps,
      now: () => '2026-04-17T12:00:00.000Z',
    });

    await commands.deleteFocusSession('non-existent');
    await commands.deleteFocusSession('already-deleted');

    expect(harness.deps.focusRepo.writeAll).not.toHaveBeenCalled();
    expect(harness.deps.appRepo.writeCollection).not.toHaveBeenCalled();
  });
});
