import { describe, expect, it, vi } from 'vitest';
import type { ProgressRecord, Task, TaskOccurrenceRecord } from '../types';
import {
  MAX_SAFE_PROGRESS_VALUE,
  fromMinutes,
  getMaxProgressInputValue,
  toMinutes,
} from '../utils/progressTime';
import {
  applyTaskProgress,
  createTaskProgressCommands,
  setProjectTaskStatus,
} from './taskProgress';

describe('task progress commands', () => {
  it('updates a regular progress task and appends a progress record through the command seam', async () => {
    const task: Task = {
      id: 'task-1',
      title: 'Progress count task',
      status: 'todo',
      isDailyPlan: false,
      timeSpent: 0,
      dateMode: 'progress',
      startDate: '2026-04-17',
      createdAt: '2026-04-17T00:00:00.000Z',
      updatedAt: '2026-04-17T00:00:00.000Z',
      progressConfig: {
        type: 'count',
        total: 10,
        unit: '次',
        currentCount: 2,
      },
    };
    const writeTasks = vi.fn();
    const writeProgressRecords = vi.fn();
    const commands = createTaskProgressCommands({
      taskRepo: {
        readAll: async () => [task],
        writeAll: async (tasks) => {
          writeTasks(tasks);
          return tasks;
        },
        findById: async () => task,
      },
      progressRepo: {
        readAll: async () => [],
        writeAll: async (records) => {
          writeProgressRecords(records);
          return records;
        },
      },
    });

    const result = await commands.applyTaskProgress(
      {
        taskId: 'task-1',
        date: '2026-04-17',
        mode: 'delta',
        value: 3,
        source: 'detail',
        deltaNote: '添加增量',
      },
      '2026-04-17T12:00:00.000Z',
    );

    expect(writeTasks).toHaveBeenCalledWith([
      expect.objectContaining({
        id: 'task-1',
        status: 'todo',
        updatedAt: '2026-04-17T12:00:00.000Z',
        progressConfig: expect.objectContaining({
          currentCount: 5,
        }),
      }),
    ]);
    expect(writeProgressRecords).toHaveBeenCalledWith([
      expect.objectContaining({
        taskId: 'task-1',
        date: '2026-04-17',
        unitType: 'count',
        delta: 3,
        note: '添加增量',
        source: 'detail',
        createdAt: '2026-04-17T12:00:00.000Z',
      }),
    ]);
    expect(result.changed).toBe(true);
    expect(result.record).toEqual(
      expect.objectContaining({
        taskId: 'task-1',
        delta: 3,
        unitType: 'count',
      }),
    );
  });

  it('normalizes impossible day-based progress without emitting an extra record', async () => {
    const task: Task = {
      id: 'task-2',
      title: 'Day project',
      status: 'todo',
      isDailyPlan: false,
      timeSpent: 0,
      dateMode: 'progress',
      startDate: '2026-04-17',
      createdAt: '2026-04-17T00:00:00.000Z',
      updatedAt: '2026-04-17T00:00:00.000Z',
      progressConfig: {
        type: 'count',
        total: 30,
        unit: '天',
        currentCount: 10,
      },
      projectMeta: {
        kind: 'continuous',
        status: 'in_progress',
      },
    };
    const existingRecord: ProgressRecord = {
      id: 'record-1',
      taskId: 'task-2',
      date: '2026-04-17',
      unitType: 'day',
      delta: 1,
      source: 'detail',
      createdAt: '2026-04-17T08:00:00.000Z',
    };
    const writeTasks = vi.fn();
    const writeProgressRecords = vi.fn();
    const commands = createTaskProgressCommands({
      taskRepo: {
        readAll: async () => [task],
        writeAll: async (tasks) => {
          writeTasks(tasks);
          return tasks;
        },
        findById: async () => task,
      },
      progressRepo: {
        readAll: async () => [existingRecord],
        writeAll: async (records) => {
          writeProgressRecords(records);
          return records;
        },
      },
    });

    const result = await commands.applyTaskProgress(
      {
        taskId: 'task-2',
        date: '2026-04-17',
        mode: 'absolute',
        value: 1,
        source: 'detail',
        absoluteNote: '修改累计',
      },
      '2026-04-17T12:00:00.000Z',
    );

    expect(writeTasks).toHaveBeenCalledWith([
      expect.objectContaining({
        id: 'task-2',
        progressConfig: expect.objectContaining({
          currentCount: 1,
        }),
      }),
    ]);
    // TM-15：从已存 10 天显式改为 1 天必须记录真实 -9 流水，禁止无流水静默截断
    expect(writeProgressRecords).toHaveBeenCalledTimes(1);
    expect(result.changed).toBe(true);
    expect(result.record).toEqual(expect.objectContaining({
      taskId: 'task-2',
      date: '2026-04-17',
      unitType: 'day',
      delta: -9,
      note: '修改累计',
    }));
    expect(result.progressRecords).toHaveLength(2);
  });

  it('TM-15: preserves day progress ahead of logical day during dayStartHour rollback and rejects recordDate before startDate (TM-74)', async () => {
    let tasks: Task[] = [
      {
        id: 'day-rollback',
        title: '换日点回退天数项目',
        status: 'todo',
        isDailyPlan: false,
        timeSpent: 0,
        dateMode: 'progress',
        startDate: '2026-04-01',
        createdAt: '2026-04-01T00:00:00.000Z',
        updatedAt: '2026-04-02T01:00:00.000Z',
        progressConfig: {
          type: 'count',
          total: 10,
          unit: '天',
          currentCount: 2,
        },
        projectMeta: {
          kind: 'continuous',
          status: 'in_progress',
        },
      },
    ];
    let records: ProgressRecord[] = [];
    const commands = createTaskProgressCommands({
      appRepo: {
        readSnapshot: async () => ({
          tasks,
          progressRecords: records,
          settings: { schedule: { startOfWeek: 1, dayStartHour: 4 } },
        }),
        writeCollections: async (patch: { tasks?: Task[]; progressRecords?: ProgressRecord[] }) => {
          if (patch.tasks) tasks = patch.tasks;
          if (patch.progressRecords) records = patch.progressRecords;
          return { tasks, progressRecords: records };
        },
      } as any,
    });

    // 本地 2026-04-02 01:30 在 dayStartHour=4 下属逻辑日 2026-04-01（上限 1 天），已存 2 天
    const earlyAm = new Date(2026, 3, 2, 1, 30, 0).toISOString();

    const sameAbs = await commands.applyTaskProgress(
      { taskId: 'day-rollback', date: '2026-04-01', mode: 'absolute', value: 2, source: 'detail' },
      earlyAm,
    );
    expect(sameAbs.changed).toBe(false);
    expect(tasks[0].progressConfig?.currentCount).toBe(2);

    const plusOne = await commands.applyTaskProgress(
      { taskId: 'day-rollback', date: '2026-04-01', mode: 'delta', value: 1, source: 'detail' },
      earlyAm,
    );
    expect(plusOne.changed).toBe(false);
    expect(tasks[0].progressConfig?.currentCount).toBe(2);

    const minusOne = await commands.applyTaskProgress(
      { taskId: 'day-rollback', date: '2026-04-01', mode: 'delta', value: -1, source: 'detail' },
      earlyAm,
    );
    expect(minusOne.changed).toBe(true);
    expect(tasks[0].progressConfig?.currentCount).toBe(1);
    expect(minusOne.record?.delta).toBe(-1);

    const undone = await commands.softDeleteProgressRecord(minusOne.record!.id, earlyAm);
    expect(undone.changed).toBe(true);
    expect(tasks[0].progressConfig?.currentCount).toBe(2);

    // TM-74：拒绝早于 startDate 的 recordDate
    const beforeStart = await commands.applyTaskProgress(
      { taskId: 'day-rollback', date: '2026-03-31', mode: 'delta', value: -1, source: 'detail' },
      earlyAm,
    );
    expect(beforeStart.changed).toBe(false);
    expect(tasks[0].progressConfig?.currentCount).toBe(2);
  });

  it('updates manual project status through the dedicated command seam', async () => {
    const task: Task = {
      id: 'task-3',
      title: 'Stage project',
      status: 'todo',
      isDailyPlan: false,
      timeSpent: 0,
      dateMode: 'progress',
      startDate: '2026-04-17',
      endDate: '2026-04-30',
      createdAt: '2026-04-17T00:00:00.000Z',
      updatedAt: '2026-04-17T00:00:00.000Z',
      progressConfig: {
        type: 'count',
        total: 10,
        unit: '次',
        currentCount: 4,
      },
      projectMeta: {
        kind: 'stage',
        status: 'in_progress',
      },
    };
    const writeTasks = vi.fn();
    const commands = createTaskProgressCommands({
      taskRepo: {
        readAll: async () => [task],
        writeAll: async (tasks) => {
          writeTasks(tasks);
          return tasks;
        },
        findById: async () => task,
      },
      progressRepo: {
        readAll: async () => [],
        writeAll: async (records) => records,
      },
    });

    const result = await commands.setProjectTaskStatus(
      {
        taskId: 'task-3',
        date: '2026-04-18',
        status: 'paused',
      },
      '2026-04-18T12:00:00.000Z',
    );

    expect(writeTasks).toHaveBeenCalledWith([
      expect.objectContaining({
        id: 'task-3',
        status: 'todo',
        updatedAt: '2026-04-18T12:00:00.000Z',
        projectMeta: expect.objectContaining({
          status: 'paused',
          manualStatus: 'paused',
        }),
      }),
    ]);
    expect(result.changed).toBe(true);
    expect(result.task).toEqual(expect.objectContaining({
      id: 'task-3',
      projectMeta: expect.objectContaining({
        status: 'paused',
      }),
    }));
  });

  it('does not reopen a completed project when its current progress still resolves to completed', async () => {
    const task: Task = {
      id: 'task-4',
      title: 'Completed milestone',
      status: 'completed',
      isDailyPlan: false,
      timeSpent: 0,
      dateMode: 'progress',
      startDate: '2026-04-17',
      createdAt: '2026-04-17T00:00:00.000Z',
      updatedAt: '2026-04-17T00:00:00.000Z',
      progressConfig: {
        type: 'count',
        total: 10,
        unit: '次',
        currentCount: 10,
      },
      projectMeta: {
        kind: 'continuous',
        status: 'completed',
        completedAt: '2026-04-17',
        completionSource: 'manual',
      },
    };
    const writeTasks = vi.fn();
    const commands = createTaskProgressCommands({
      taskRepo: {
        readAll: async () => [task],
        writeAll: async (tasks) => {
          writeTasks(tasks);
          return tasks;
        },
        findById: async () => task,
      },
      progressRepo: {
        readAll: async () => [],
        writeAll: async (records) => records,
      },
    });

    const result = await commands.setProjectTaskStatus(
      {
        taskId: 'task-4',
        date: '2026-04-18',
        status: 'in_progress',
      },
      '2026-04-18T12:00:00.000Z',
    );

    expect(writeTasks).not.toHaveBeenCalled();
    expect(result.changed).toBe(false);
    expect(result.task).toEqual(task);
  });

  it('T07-02: rejects fractional count/day and negative progress values without wiping or mutating progress', async () => {
    const task: Task = {
      id: 'task-round',
      title: 'Count validation',
      status: 'todo',
      isDailyPlan: false,
      timeSpent: 0,
      dateMode: 'progress',
      startDate: '2026-04-17',
      createdAt: '2026-04-17T00:00:00.000Z',
      updatedAt: '2026-04-17T00:00:00.000Z',
      progressConfig: {
        type: 'count',
        total: 10,
        unit: '次',
        currentCount: 2,
      },
    };
    const writeTasks = vi.fn();
    const writeProgressRecords = vi.fn();
    const commands = createTaskProgressCommands({
      taskRepo: {
        readAll: async () => [task],
        writeAll: async (tasks) => {
          writeTasks(tasks);
          return tasks;
        },
        findById: async () => task,
      },
      progressRepo: {
        readAll: async () => [],
        writeAll: async (records) => {
          writeProgressRecords(records);
          return records;
        },
      },
    });

    const fractionalResult = await commands.applyTaskProgress(
      {
        taskId: 'task-round',
        date: '2026-04-17',
        mode: 'delta',
        value: 2.6,
        source: 'detail',
        deltaNote: '小数测试',
      },
      '2026-04-17T12:00:00.000Z',
    );

    expect(fractionalResult.changed).toBe(false);
    expect(writeTasks).not.toHaveBeenCalled();
    expect(writeProgressRecords).not.toHaveBeenCalled();

    const negativeAbsResult = await commands.applyTaskProgress(
      {
        taskId: 'task-round',
        date: '2026-04-17',
        mode: 'absolute',
        value: -5,
        source: 'detail',
      },
      '2026-04-17T12:01:00.000Z',
    );
    expect(negativeAbsResult.changed).toBe(false);

    const underflowDeltaResult = await commands.applyTaskProgress(
      {
        taskId: 'task-round',
        date: '2026-04-17',
        mode: 'delta',
        value: -5,
        source: 'detail',
      },
      '2026-04-17T12:02:00.000Z',
    );
    expect(underflowDeltaResult.changed).toBe(false);
    expect(writeTasks).not.toHaveBeenCalled();
    expect(writeProgressRecords).not.toHaveBeenCalled();
  });

  it('blocks switching a reached-target completed project back to paused or not_started', async () => {
    const task: Task = {
      id: 'task-full',
      title: 'Full project',
      status: 'completed',
      isDailyPlan: false,
      timeSpent: 0,
      dateMode: 'progress',
      startDate: '2026-04-17',
      createdAt: '2026-04-17T00:00:00.000Z',
      updatedAt: '2026-04-17T00:00:00.000Z',
      progressConfig: {
        type: 'count',
        total: 10,
        unit: '次',
        currentCount: 10,
      },
      projectMeta: {
        kind: 'continuous',
        status: 'completed',
        completedAt: '2026-04-17',
        completionSource: 'auto',
      },
    };
    const writeTasks = vi.fn();
    const commands = createTaskProgressCommands({
      taskRepo: {
        readAll: async () => [task],
        writeAll: async (tasks) => {
          writeTasks(tasks);
          return tasks;
        },
        findById: async () => task,
      },
      progressRepo: {
        readAll: async () => [],
        writeAll: async (records) => records,
      },
    });

    const pausedRes = await commands.setProjectTaskStatus(
      { taskId: 'task-full', date: '2026-04-18', status: 'paused' },
      '2026-04-18T12:00:00.000Z',
    );
    const notStartedRes = await commands.setProjectTaskStatus(
      { taskId: 'task-full', date: '2026-04-18', status: 'not_started' },
      '2026-04-18T12:00:00.000Z',
    );

    expect(pausedRes.changed).toBe(false);
    expect(notStartedRes.changed).toBe(false);
    expect(writeTasks).not.toHaveBeenCalled();
  });

  it('resolves logical date using dayStartHour when date is omitted', async () => {
    const task: Task = {
      id: 'task-logical',
      title: 'Late night progress',
      status: 'todo',
      isDailyPlan: false,
      timeSpent: 0,
      dateMode: 'progress',
      startDate: '2026-04-17',
      createdAt: '2026-04-17T00:00:00.000Z',
      updatedAt: '2026-04-17T00:00:00.000Z',
      progressConfig: {
        type: 'count',
        total: 10,
        unit: '次',
        currentCount: 1,
      },
    };
    const commands = createTaskProgressCommands({
      taskRepo: {
        readAll: async () => [task],
        writeAll: async (tasks) => tasks,
        findById: async () => task,
      },
      progressRepo: {
        readAll: async () => [],
        writeAll: async (records) => records,
      },
      appRepo: {
        readSnapshot: async () => ({
          tasks: [task],
          habits: [],
          habitRecords: [],
          focusLogs: [],
          countdowns: [],
          journals: {},
          dailyStats: [],
          settings: {
            schedule: { startOfWeek: 1, dayStartHour: 4 },
          } as never,
        }) as unknown as Awaited<ReturnType<import('../repositories/appRepository').AppRepository['readSnapshot']>>,
      },
    });

    // 本地 2026-04-18 02:30 在 dayStartHour=4 下应归入逻辑日期 2026-04-17
    const earlyMorningLocal = new Date(2026, 3, 18, 2, 30, 0).toISOString();
    const result = await commands.applyTaskProgress(
      {
        taskId: 'task-logical',
        mode: 'delta',
        value: 1,
        source: 'manager',
        deltaNote: '凌晨推进',
      },
      earlyMorningLocal,
    );

    expect(result.changed).toBe(true);
    expect(result.record?.date).toBe('2026-04-17');
  });

  it('uses planDate fallback via resolveProjectStartDate for day-unit progress clamping', async () => {
    const task: Task = {
      id: 'task-plan-only',
      title: 'Plan date project',
      status: 'todo',
      isDailyPlan: false,
      timeSpent: 0,
      dateMode: 'progress',
      planDate: '2026-04-17',
      createdAt: '2026-04-01T00:00:00.000Z',
      updatedAt: '2026-04-17T00:00:00.000Z',
      progressConfig: {
        type: 'count',
        total: 10,
        unit: '天',
        currentCount: 0,
      },
    };
    const writeProgressRecords = vi.fn();
    const commands = createTaskProgressCommands({
      taskRepo: {
        readAll: async () => [task],
        writeAll: async (tasks) => tasks,
        findById: async () => task,
      },
      progressRepo: {
        readAll: async () => [],
        writeAll: async (records) => {
          writeProgressRecords(records);
          return records;
        },
      },
    });

    const result = await commands.applyTaskProgress(
      {
        taskId: 'task-plan-only',
        date: '2026-04-17',
        mode: 'absolute',
        value: 5,
        source: 'manager',
      },
      '2026-04-17T12:00:00.000Z',
    );

    expect(result.changed).toBe(true);
    expect(result.task?.progressConfig?.currentCount).toBe(1);
    expect(result.record?.delta).toBe(1);
    expect(writeProgressRecords).toHaveBeenCalledTimes(1);
  });

  it('TASKS-3 Path A: softDeleteProgressRecord reverts only that record delta without wiping manual initial currentCount or edited progress', async () => {
    let tasks: Task[] = [
      {
        id: 'proj-initial',
        title: '带初始进度的项目',
        status: 'todo',
        isDailyPlan: false,
        timeSpent: 0,
        dateMode: 'progress',
        startDate: '2026-05-01',
        progressConfig: { type: 'count', total: 10, unit: '次', currentCount: 5 },
        projectMeta: { kind: 'continuous', status: 'in_progress', manualStatus: null },
        createdAt: '2026-05-01T00:00:00.000Z',
        updatedAt: '2026-05-01T00:00:00.000Z',
      },
    ];
    let records: ProgressRecord[] = [];
    const commands = createTaskProgressCommands({
      taskRepo: {
        readAll: async () => tasks,
        writeAll: async (next) => {
          tasks = next;
          return next;
        },
        findById: async (id) => tasks.find((t) => t.id === id),
      },
      progressRepo: {
        readAll: async () => records,
        writeAll: async (next) => {
          records = next;
          return next;
        },
      },
    });

    const applied = await commands.applyTaskProgress(
      { taskId: 'proj-initial', date: '2026-05-10', mode: 'delta', value: 1, source: 'manager' },
      '2026-05-10T10:00:00.000Z',
    );
    expect(tasks[0].progressConfig?.currentCount).toBe(6);

    const undone = await commands.softDeleteProgressRecord(
      applied.record!.id,
      '2026-05-10T10:01:00.000Z',
    );
    expect(undone.changed).toBe(true);
    expect(tasks[0].progressConfig?.currentCount).toBe(5);
  });

  it('TASKS-3 Path B: softDeleteProgressRecord does not resurrect abandoned mode records and clamps to >= 0', async () => {
    let tasks: Task[] = [
      {
        id: 'proj-switched',
        title: '切换过模式的项目',
        status: 'todo',
        isDailyPlan: false,
        timeSpent: 0,
        dateMode: 'progress',
        startDate: '2026-05-01',
        progressConfig: { type: 'count', total: 10, unit: '套', currentCount: 0 },
        projectMeta: { kind: 'continuous', status: 'in_progress', manualStatus: null },
        createdAt: '2026-05-01T00:00:00.000Z',
        updatedAt: '2026-05-01T00:00:00.000Z',
      },
    ];
    // 模拟历史遗留的旧流水未被清理时，撤销新 +1 也不应把进度拉高回 5
    let records: ProgressRecord[] = [
      {
        id: 'legacy-stale-5',
        taskId: 'proj-switched',
        date: '2026-05-02',
        unitType: 'count',
        delta: 5,
        source: 'manager',
        createdAt: '2026-05-02T08:00:00.000Z',
      },
    ];
    const commands = createTaskProgressCommands({
      taskRepo: {
        readAll: async () => tasks,
        writeAll: async (next) => {
          tasks = next;
          return next;
        },
        findById: async (id) => tasks.find((t) => t.id === id),
      },
      progressRepo: {
        readAll: async () => records,
        writeAll: async (next) => {
          records = next;
          return next;
        },
      },
    });

    const applied = await commands.applyTaskProgress(
      { taskId: 'proj-switched', date: '2026-05-10', mode: 'delta', value: 1, source: 'manager' },
      '2026-05-10T10:00:00.000Z',
    );
    expect(tasks[0].progressConfig?.currentCount).toBe(1);

    await commands.softDeleteProgressRecord(applied.record!.id, '2026-05-10T10:01:00.000Z');
    expect(tasks[0].progressConfig?.currentCount).toBe(0);

    // 删除超过当前值的旧记录时夹取到 0，不会出现负数
    await commands.softDeleteProgressRecord('legacy-stale-5', '2026-05-10T10:02:00.000Z');
    expect(tasks[0].progressConfig?.currentCount).toBe(0);
  });

  it('TASKS-3: keeps timeSpent & currentCount consistent on time-mode undo, reopens auto-completed projects, and ignores mismatched unitType', async () => {
    let tasks: Task[] = [
      {
        id: 'proj-time',
        title: '时长项目',
        status: 'todo',
        isDailyPlan: false,
        timeSpent: 45,
        dateMode: 'progress',
        startDate: '2026-05-01',
        progressConfig: { type: 'time', total: 60, unit: '分钟', currentCount: 45 },
        projectMeta: { kind: 'continuous', status: 'in_progress', manualStatus: null },
        createdAt: '2026-05-01T00:00:00.000Z',
        updatedAt: '2026-05-01T00:00:00.000Z',
      },
    ];
    let records: ProgressRecord[] = [
      {
        id: 'mismatched-count',
        taskId: 'proj-time',
        date: '2026-05-05',
        unitType: 'count',
        delta: 10,
        source: 'manager',
        createdAt: '2026-05-05T08:00:00.000Z',
      },
    ];
    const commands = createTaskProgressCommands({
      taskRepo: {
        readAll: async () => tasks,
        writeAll: async (next) => {
          tasks = next;
          return next;
        },
        findById: async (id) => tasks.find((t) => t.id === id),
      },
      progressRepo: {
        readAll: async () => records,
        writeAll: async (next) => {
          records = next;
          return next;
        },
      },
    });

    // 推进 +30 分钟后达标自动完成（75/60）
    const applied = await commands.applyTaskProgress(
      { taskId: 'proj-time', date: '2026-05-10', mode: 'delta', value: 30, source: 'manager' },
      '2026-05-10T10:00:00.000Z',
    );
    expect(tasks[0].timeSpent).toBe(75);
    expect(tasks[0].progressConfig?.currentCount).toBe(75);
    expect(tasks[0].projectMeta?.status).toBe('completed');

    // 撤销本次 +30 分钟：回退到 45 并重新打开为进行中
    await commands.softDeleteProgressRecord(applied.record!.id, '2026-05-10T10:01:00.000Z');
    expect(tasks[0].timeSpent).toBe(45);
    expect(tasks[0].progressConfig?.currentCount).toBe(45);
    expect(tasks[0].projectMeta?.status).toBe('in_progress');
    expect(tasks[0].status).toBe('todo');

    // 删除不同 unitType 的旧流水不会改动当前 timeSpent
    await commands.softDeleteProgressRecord('mismatched-count', '2026-05-10T10:02:00.000Z');
    expect(tasks[0].timeSpent).toBe(45);
    expect(records.find((r) => r.id === 'mismatched-count')?.deletedAt).toBeTruthy();
  });

  it('TASKS-3: softDeleteTaskProgressRecords archives abandoned mode logs without touching active mode or other tasks', async () => {
    let records: ProgressRecord[] = [
      { id: 'r1', taskId: 'p1', date: '2026-05-01', unitType: 'count', delta: 2, createdAt: '2026-05-01T00:00:00.000Z' },
      { id: 'r2', taskId: 'p1', date: '2026-05-02', unitType: 'day', delta: 1, createdAt: '2026-05-02T00:00:00.000Z' },
      { id: 'r3', taskId: 'p2', date: '2026-05-01', unitType: 'count', delta: 4, createdAt: '2026-05-01T00:00:00.000Z' },
    ];
    const commands = createTaskProgressCommands({
      taskRepo: {
        readAll: async () => [],
        writeAll: async (next) => next,
        findById: async () => undefined,
      },
      progressRepo: {
        readAll: async () => records,
        writeAll: async (next) => {
          records = next;
          return next;
        },
      },
    });

    const res = await commands.softDeleteTaskProgressRecords(
      'p1',
      { excludeUnitType: 'day' },
      '2026-05-10T10:00:00.000Z',
    );
    expect(res.changed).toBe(true);
    expect(res.removedCount).toBe(1);
    expect(records.find((r) => r.id === 'r1')?.deletedAt).toBe('2026-05-10T10:00:00.000Z');
    expect(records.find((r) => r.id === 'r2')?.deletedAt).toBeUndefined();
    expect(records.find((r) => r.id === 'r3')?.deletedAt).toBeUndefined();
  });

  it('TASKS-6: rejects overflowing numeric inputs after unit conversion and delta addition without persisting Infinity/null', async () => {
    expect(toMinutes(1e308, '小时')).toBeNaN();
    expect(toMinutes(MAX_SAFE_PROGRESS_VALUE, '小时')).toBeNaN();
    expect(toMinutes(getMaxProgressInputValue('小时', true), '小时')).toBeLessThanOrEqual(MAX_SAFE_PROGRESS_VALUE);
    expect(fromMinutes(Number.POSITIVE_INFINITY, '小时')).toBe(0);
    expect(fromMinutes(Number.NaN, '小时')).toBe(0);

    let tasks: Task[] = [
      {
        id: 'proj-hour-overflow',
        title: '小时项目',
        status: 'todo',
        isDailyPlan: false,
        timeSpent: 60,
        dateMode: 'progress',
        startDate: '2026-05-01',
        progressConfig: { type: 'time', total: 100, unit: '小时', currentCount: 60 },
        projectMeta: { kind: 'continuous', status: 'in_progress' },
        createdAt: '2026-05-01T00:00:00.000Z',
        updatedAt: '2026-05-01T00:00:00.000Z',
      },
      {
        id: 'proj-count-overflow',
        title: '计数项目',
        status: 'todo',
        isDailyPlan: false,
        timeSpent: 0,
        dateMode: 'progress',
        startDate: '2026-05-01',
        progressConfig: { type: 'count', total: 100, unit: '次', currentCount: 600_000_000 },
        projectMeta: { kind: 'continuous', status: 'in_progress' },
        createdAt: '2026-05-01T00:00:00.000Z',
        updatedAt: '2026-05-01T00:00:00.000Z',
      },
    ];
    let records: ProgressRecord[] = [];
    const writeTasks = vi.fn(async (next: Task[]) => {
      tasks = next;
      return next;
    });
    const writeProgress = vi.fn(async (next: ProgressRecord[]) => {
      records = next;
      return next;
    });

    const commands = createTaskProgressCommands({
      taskRepo: {
        readAll: async () => tasks,
        writeAll: writeTasks,
        findById: async (id) => tasks.find((item) => item.id === id),
      },
      progressRepo: {
        readAll: async () => records,
        writeAll: writeProgress,
      },
    });

    // 1. 时长（小时）输入 1e308：乘以 60 溢出为 Infinity，必须直接拒绝且不落库
    const hourOverflow = await commands.applyTaskProgress(
      {
        taskId: 'proj-hour-overflow',
        date: '2026-05-10',
        mode: 'absolute',
        value: 1e308,
        source: 'detail',
      },
      '2026-05-10T10:00:00.000Z',
    );
    expect(hourOverflow.changed).toBe(false);
    expect(tasks[0].timeSpent).toBe(60);
    expect(writeTasks).not.toHaveBeenCalled();
    expect(writeProgress).not.toHaveBeenCalled();

    // 2. 计数增量叠加超过 MAX_SAFE_PROGRESS_VALUE（6e8 + 5e8 = 1.1e9 > 1e9），直接拒绝
    const countDeltaOverflow = await commands.applyTaskProgress(
      {
        taskId: 'proj-count-overflow',
        date: '2026-05-10',
        mode: 'delta',
        value: 500_000_000,
        source: 'detail',
      },
      '2026-05-10T10:01:00.000Z',
    );
    expect(countDeltaOverflow.changed).toBe(false);
    expect(tasks[1].progressConfig?.currentCount).toBe(600_000_000);
    expect(writeTasks).not.toHaveBeenCalled();
    expect(writeProgress).not.toHaveBeenCalled();

    // 3. 计数直接输入 1e308 同样拒绝
    const countAbsOverflow = await commands.applyTaskProgress(
      {
        taskId: 'proj-count-overflow',
        date: '2026-05-10',
        mode: 'absolute',
        value: 1e308,
        source: 'detail',
      },
      '2026-05-10T10:02:00.000Z',
    );
    expect(countAbsOverflow.changed).toBe(false);
    expect(records).toHaveLength(0);
  });

  it('TASKS-11: default singleton reads real dayStartHour even when explicitDate is supplied and forwards it to applyManualProjectStatus', async () => {
    // 凌晨 02:00（本地时间）在 dayStartHour=4 下归属逻辑日 2026-05-09
    const createdAtLocal2am = new Date(2026, 4, 10, 2, 0, 0).toISOString();
    const nowLocal2am = new Date(2026, 4, 10, 2, 10, 0).toISOString();

    const mockDb: Record<string, unknown> = {
      tasks: [
        {
          id: 'proj-singleton-daystart',
          title: '凌晨新建的天数项目',
          status: 'todo',
          isDailyPlan: false,
          timeSpent: 0,
          dateMode: 'progress',
          // 无 startDate / planDate，依赖 resolveProjectStartDate(task, dayStartHour) 从 createdAt 解析
          createdAt: createdAtLocal2am,
          updatedAt: createdAtLocal2am,
          progressConfig: {
            type: 'count',
            total: 21,
            unit: '天',
            currentCount: 0,
          },
          projectMeta: {
            kind: 'continuous',
            status: 'paused',
            manualStatus: 'paused',
          },
        } satisfies Task,
      ],
      progressRecords: [] as ProgressRecord[],
      settings: {
        schedule: {
          startOfWeek: 1,
          dayStartHour: 4,
        },
      },
    };

    const prevElectronApi = (window as unknown as { electronAPI?: unknown }).electronAPI;
    (window as unknown as { electronAPI?: unknown }).electronAPI = {
      dbRead: vi.fn(async () => mockDb),
      dbUpdate: vi.fn(async (key: string, value: unknown) => {
        mockDb[key] = value;
        return mockDb;
      }),
    };

    try {
      // 1. 默认单例 + 显式传入逻辑日 '2026-05-09'：不应再把 dayStartHour 硬编码为 0
      const progressRes = await applyTaskProgress(
        {
          taskId: 'proj-singleton-daystart',
          date: '2026-05-09',
          mode: 'delta',
          value: 1,
          source: 'manager',
          deltaNote: '凌晨打卡',
        },
        nowLocal2am,
      );
      expect(progressRes.changed).toBe(true);
      expect(progressRes.task?.progressConfig?.currentCount).toBe(1);
      expect(progressRes.record?.delta).toBe(1);

      // 2. 默认单例切换状态为进行中：在 dayStartHour=4 下 '2026-05-09' 已是开始日，允许切换
      const resumeRes = await setProjectTaskStatus(
        {
          taskId: 'proj-singleton-daystart',
          date: '2026-05-09',
          status: 'in_progress',
        },
        nowLocal2am,
      );
      expect(resumeRes.changed).toBe(true);
      expect(resumeRes.task?.projectMeta?.status).toBe('in_progress');

      // 3. 手动标记完成：applyManualProjectStatus 收到 dayStartHour=4，快照保留 currentBase=1 而非被夹成 0
      const completeRes = await setProjectTaskStatus(
        {
          taskId: 'proj-singleton-daystart',
          date: '2026-05-09',
          status: 'completed',
        },
        nowLocal2am,
      );
      expect(completeRes.changed).toBe(true);
      expect(completeRes.task?.projectMeta?.completedProgressSnapshot).toEqual({
        currentBase: 1,
        totalBase: 21,
      });
    } finally {
      (window as unknown as { electronAPI?: unknown }).electronAPI = prevElectronApi;
    }
  });

  it('PC-1: past-date applyTaskProgress stamps record.date without truncating cumulative day-unit currentCount to the past date', async () => {
    let tasks: Task[] = [
      {
        id: 'day-past-1',
        title: '连续早起打卡',
        status: 'todo',
        isDailyPlan: false,
        timeSpent: 0,
        dateMode: 'progress',
        startDate: '2026-05-01',
        createdAt: '2026-05-01T00:00:00.000Z',
        updatedAt: '2026-05-10T08:00:00.000Z',
        progressConfig: {
          type: 'count',
          total: 21,
          unit: '天',
          currentCount: 10,
        },
        projectMeta: {
          kind: 'continuous',
          status: 'in_progress',
        },
      },
    ];
    let records: ProgressRecord[] = [];
    const writeTasks = vi.fn(async (next: Task[]) => {
      tasks = next;
      return next;
    });
    const writeProgress = vi.fn(async (next: ProgressRecord[]) => {
      records = next;
      return next;
    });
    const commands = createTaskProgressCommands({
      taskRepo: {
        readAll: async () => tasks,
        writeAll: writeTasks,
        findById: async (id) => tasks.find((item) => item.id === id),
      },
      progressRepo: {
        readAll: async () => records,
        writeAll: writeProgress,
      },
    });

    // 今天是 2026-05-10（最多可记 10 天），对历史日期 2026-05-05 调用 +1 不得把 currentCount 截断为 5
    const blockedPastPlus = await commands.applyTaskProgress(
      {
        taskId: 'day-past-1',
        date: '2026-05-05',
        mode: 'delta',
        value: 1,
        source: 'detail',
      },
      '2026-05-10T12:00:00.000Z',
    );
    expect(blockedPastPlus.changed).toBe(false);
    expect(tasks[0].progressConfig?.currentCount).toBe(10);
    expect(writeTasks).not.toHaveBeenCalled();

    // 对历史日期 2026-05-05 调用 -1：仅扣减 1 天（10 -> 9），而非误截断到 4，且流水落到 2026-05-05
    const pastMinus = await commands.applyTaskProgress(
      {
        taskId: 'day-past-1',
        date: '2026-05-05',
        mode: 'delta',
        value: -1,
        source: 'detail',
      },
      '2026-05-10T12:01:00.000Z',
    );
    expect(pastMinus.changed).toBe(true);
    expect(tasks[0].progressConfig?.currentCount).toBe(9);
    expect(pastMinus.record).toEqual(expect.objectContaining({
      date: '2026-05-05',
      delta: -1,
      unitType: 'day',
    }));

    // 9 天未满今天 10 天上限，对历史日期 2026-05-05 补录 +1 可成功加回 10 且流水日期为 2026-05-05
    const pastBackfill = await commands.applyTaskProgress(
      {
        taskId: 'day-past-1',
        date: '2026-05-05',
        mode: 'delta',
        value: 1,
        source: 'detail',
      },
      '2026-05-10T12:02:00.000Z',
    );
    expect(pastBackfill.changed).toBe(true);
    expect(tasks[0].progressConfig?.currentCount).toBe(10);
    expect(pastBackfill.record).toEqual(expect.objectContaining({
      date: '2026-05-05',
      delta: 1,
      unitType: 'day',
    }));
  });

  it('PC-7: clears manual paused override back to schedule-driven not_started for future-start projects and avoids no-op writes once cleared', async () => {
    let tasks: Task[] = [
      {
        id: 'future-paused',
        title: '未来搁置项目',
        status: 'todo',
        isDailyPlan: false,
        timeSpent: 0,
        dateMode: 'progress',
        startDate: '2026-06-01',
        endDate: '2026-06-30',
        createdAt: '2026-05-01T00:00:00.000Z',
        updatedAt: '2026-05-05T00:00:00.000Z',
        progressConfig: {
          type: 'count',
          total: 10,
          unit: '套',
          currentCount: 0,
        },
        projectMeta: {
          kind: 'stage',
          status: 'paused',
          manualStatus: 'paused',
        },
      },
    ];
    const writeTasks = vi.fn(async (next: Task[]) => {
      tasks = next;
      return next;
    });
    const commands = createTaskProgressCommands({
      taskRepo: {
        readAll: async () => tasks,
        writeAll: writeTasks,
        findById: async (id) => tasks.find((item) => item.id === id),
      },
      progressRepo: {
        readAll: async () => [],
        writeAll: async (records) => records,
      },
    });

    // 首次请求切到 in_progress：解除 manualStatus='paused'，落回按排期的 not_started
    const resumed = await commands.setProjectTaskStatus(
      { taskId: 'future-paused', date: '2026-05-10', status: 'in_progress' },
      '2026-05-10T10:00:00.000Z',
    );
    expect(resumed.changed).toBe(true);
    expect(resumed.task?.projectMeta?.manualStatus).toBeNull();
    expect(resumed.task?.projectMeta?.status).toBe('not_started');
    expect(writeTasks).toHaveBeenCalledTimes(1);

    // 再次请求切到 in_progress：已无手动覆盖，因未到 startDate 返回 changed=false 且不再写库
    const secondTry = await commands.setProjectTaskStatus(
      { taskId: 'future-paused', date: '2026-05-10', status: 'in_progress' },
      '2026-05-10T10:01:00.000Z',
    );
    expect(secondTry.changed).toBe(false);
    expect(writeTasks).toHaveBeenCalledTimes(1);
  });

  it('T07-06: blocks advancing future-start count/time projects and rolls back manualStatus when progress write fails', async () => {
    let tasks: Task[] = [
      {
        id: 'future-count',
        title: '未来开始计数项目',
        status: 'todo',
        isDailyPlan: false,
        timeSpent: 0,
        dateMode: 'progress',
        startDate: '2026-06-01',
        createdAt: '2026-05-01T00:00:00.000Z',
        updatedAt: '2026-05-01T00:00:00.000Z',
        progressConfig: { type: 'count', total: 10, unit: '次', currentCount: 0 },
        projectMeta: { kind: 'continuous', status: 'not_started' },
      },
      {
        id: 'paused-atomic',
        title: '搁置原子恢复项目',
        status: 'todo',
        isDailyPlan: false,
        timeSpent: 0,
        dateMode: 'progress',
        startDate: '2026-05-01',
        createdAt: '2026-05-01T00:00:00.000Z',
        updatedAt: '2026-05-01T00:00:00.000Z',
        progressConfig: { type: 'count', total: 10, unit: '次', currentCount: 2 },
        projectMeta: { kind: 'continuous', status: 'paused', manualStatus: 'paused' },
      },
    ];
    let records: ProgressRecord[] = [];
    let failProgressWrite = false;

    const commands = createTaskProgressCommands({
      taskRepo: {
        readAll: async () => tasks,
        writeAll: async (next) => {
          tasks = next;
          return next;
        },
        findById: async (id) => tasks.find((item) => item.id === id),
      },
      progressRepo: {
        readAll: async () => records,
        writeAll: async (next) => {
          if (failProgressWrite) {
            throw new Error('disk write failed');
          }
          records = next;
          return next;
        },
      },
    });

    // 1. 未来开始项目禁止推进
    const futureRes = await commands.applyTaskProgress(
      { taskId: 'future-count', date: '2026-05-10', mode: 'delta', value: 1, source: 'manager' },
      '2026-05-10T10:00:00.000Z',
    );
    expect(futureRes.changed).toBe(false);
    expect(tasks[0].progressConfig?.currentCount).toBe(0);

    // 2. 第二步写流水失败时，tasks 必须回滚，不得残留已清除的 manualStatus
    failProgressWrite = true;
    await expect(
      commands.applyTaskProgress(
        {
          taskId: 'paused-atomic',
          date: '2026-05-10',
          mode: 'delta',
          value: 1,
          source: 'manager',
          clearManualStatus: true,
        },
        '2026-05-10T10:01:00.000Z',
      ),
    ).rejects.toThrow('disk write failed');
    expect(tasks[1].projectMeta?.manualStatus).toBe('paused');
    expect(tasks[1].projectMeta?.status).toBe('paused');
    expect(tasks[1].progressConfig?.currentCount).toBe(2);

    // 3. 写盘恢复后，单条原子命令一次清除搁置并推进
    failProgressWrite = false;
    const okRes = await commands.applyTaskProgress(
      {
        taskId: 'paused-atomic',
        date: '2026-05-10',
        mode: 'delta',
        value: 1,
        source: 'manager',
        clearManualStatus: true,
      },
      '2026-05-10T10:02:00.000Z',
    );
    expect(okRes.changed).toBe(true);
    expect(tasks[1].projectMeta?.manualStatus).toBeNull();
    expect(tasks[1].projectMeta?.status).toBe('in_progress');
    expect(tasks[1].progressConfig?.currentCount).toBe(3);
    expect(records).toHaveLength(1);
  });

  it('AUD-003 & AUD-005: softDeleteProgressRecord rolls back progressRecords on taskRepo failure, and commitTaskEditWithProgressReconcile rolls back tasks on progressRecords failure', async () => {
    let tasks: Task[] = [
      {
        id: 'proj-rollback',
        title: '原子回滚项目',
        status: 'todo',
        isDailyPlan: false,
        timeSpent: 60,
        dateMode: 'progress',
        startDate: '2026-05-01',
        progressConfig: { type: 'time', total: 120, unit: '分钟' },
        projectMeta: { kind: 'continuous', status: 'in_progress' },
        createdAt: '2026-05-01T00:00:00.000Z',
        updatedAt: '2026-05-01T00:00:00.000Z',
      },
    ];
    let records: ProgressRecord[] = [
      {
        id: 'rec-rb-1',
        taskId: 'proj-rollback',
        date: '2026-05-02',
        unitType: 'minute',
        delta: 30,
        createdAt: '2026-05-02T08:00:00.000Z',
      },
    ];
    let failTaskWrite = true;
    let failProgressWrite = false;

    const commands = createTaskProgressCommands({
      taskRepo: {
        readAll: async () => tasks,
        writeAll: async (next) => {
          if (failTaskWrite) {
            throw new Error('task write failed');
          }
          tasks = next;
          return next;
        },
        findById: async (id) => tasks.find((item) => item.id === id),
      },
      progressRepo: {
        readAll: async () => records,
        writeAll: async (next) => {
          if (failProgressWrite) {
            throw new Error('progress write failed');
          }
          records = next;
          return next;
        },
      },
    });

    // 1. AUD-003 fallback rollback: softDeleteProgressRecord writing tasks fails -> progressRecords must be restored
    await expect(commands.softDeleteProgressRecord('rec-rb-1', '2026-05-10T10:00:00.000Z')).rejects.toThrow(
      'task write failed',
    );
    expect(records[0].deletedAt).toBeUndefined();

    // 2. AUD-005 fallback rollback: commitTaskEditWithProgressReconcile writing progressRecords fails -> tasks must be restored
    failTaskWrite = false;
    failProgressWrite = true;
    await expect(
      commands.commitTaskEditWithProgressReconcile({
        taskId: 'proj-rollback',
        cleanupMismatchedProgressRecords: true,
        buildNextTask: (latest) => ({
          ...latest!,
          progressConfig: { type: 'count', total: 10, unit: '次', currentCount: 0 },
        }),
      }),
    ).rejects.toThrow('progress write failed');
    expect(tasks[0].progressConfig?.type).toBe('time');
  });

  it('soft-deletes active minute progressRecords when clearFocusLogTaskLinks resets a minute project even without unitType change', async () => {
    let tasks: Task[] = [
      {
        id: 'proj-min-reset',
        title: '时长清零重算',
        status: 'todo',
        isDailyPlan: false,
        timeSpent: 90,
        dateMode: 'progress',
        startDate: '2026-05-01',
        progressConfig: { type: 'time', total: 180, unit: '分钟', currentCount: 90 },
        projectMeta: { kind: 'continuous', status: 'in_progress', manualStatus: null },
        createdAt: '2026-05-01T00:00:00.000Z',
        updatedAt: '2026-05-01T00:00:00.000Z',
      },
    ];
    let records: ProgressRecord[] = [
      {
        id: 'rec-min-manual',
        taskId: 'proj-min-reset',
        date: '2026-05-02',
        unitType: 'minute',
        delta: 30,
        createdAt: '2026-05-02T08:00:00.000Z',
      },
    ];
    const commands = createTaskProgressCommands({
      taskRepo: {
        readAll: async () => tasks,
        writeAll: async (next) => {
          tasks = next;
          return next;
        },
        findById: async (id) => tasks.find((item) => item.id === id),
      },
      progressRepo: {
        readAll: async () => records,
        writeAll: async (next) => {
          records = next;
          return next;
        },
      },
    });

    await commands.commitTaskEditWithProgressReconcile(
      {
        taskId: 'proj-min-reset',
        cleanupMismatchedProgressRecords: true,
        clearFocusLogTaskLinks: true,
        buildNextTask: (latest) => ({
          ...latest!,
          timeSpent: 0,
          progressConfig: { type: 'time', total: 180, unit: '分钟', currentCount: 0 },
        }),
      },
      '2026-05-10T10:00:00.000Z',
    );

    expect(tasks[0].timeSpent).toBe(0);
    expect(records[0].deletedAt).toBe('2026-05-10T10:00:00.000Z');
  });

  it('R4: cleans up past incomplete rescheduled occurrences exceeding shortened until while preserving completed ones', async () => {
    let tasks: Task[] = [
      {
        id: 'rec-shorten',
        title: '每日打卡',
        status: 'todo',
        isDailyPlan: false,
        timeSpent: 0,
        dateMode: 'recurring',
        startDate: '2026-05-01',
        planDate: '2026-05-01',
        recurringRule: { frequency: 'daily', interval: 1, until: '2026-05-10' },
        createdAt: '2026-05-01T00:00:00.000Z',
        updatedAt: '2026-05-01T00:00:00.000Z',
      },
    ];
    let taskOccurrences: TaskOccurrenceRecord[] = [
      {
        id: 'rec-shorten:2026-05-04',
        taskId: 'rec-shorten',
        occurrenceDate: '2026-05-04',
        effectiveDate: '2026-05-08',
        statusOverride: 'todo' as const,
        createdAt: '2026-05-04T00:00:00.000Z',
        updatedAt: '2026-05-04T00:00:00.000Z',
      },
      {
        id: 'rec-shorten:2026-05-03',
        taskId: 'rec-shorten',
        occurrenceDate: '2026-05-03',
        effectiveDate: '2026-05-09',
        statusOverride: 'completed' as const,
        createdAt: '2026-05-03T00:00:00.000Z',
        updatedAt: '2026-05-03T00:00:00.000Z',
      },
    ];
    const commands = createTaskProgressCommands({
      taskRepo: {
        readAll: async () => tasks,
        writeAll: async (next) => {
          tasks = next;
          return next;
        },
        findById: async (id) => tasks.find((item) => item.id === id),
      },
      progressRepo: {
        readAll: async () => [],
        writeAll: async (next) => next,
      },
      appRepo: {
        readSnapshot: async () => ({
          tasks,
          taskOccurrences,
          progressRecords: [],
          settings: { schedule: { startOfWeek: 1, dayStartHour: 0 } },
        }),
        readCollection: async (key: string) => (key === 'taskOccurrences' ? taskOccurrences : []),
        writeCollection: async (key: string, value: unknown) => {
          if (key === 'taskOccurrences') taskOccurrences = value as typeof taskOccurrences;
          return { tasks, taskOccurrences };
        },
      } as any,
    });

    await commands.commitTaskEditWithProgressReconcile(
      {
        taskId: 'rec-shorten',
        buildNextTask: (latest) => ({
          ...latest!,
          recurringRule: { frequency: 'daily', interval: 1, until: '2026-05-05' },
        }),
      },
      '2026-05-20T10:00:00.000Z',
    );

    expect(taskOccurrences.find((r) => r.id === 'rec-shorten:2026-05-04')?.deletedAt).toBe('2026-05-20T10:00:00.000Z');
    expect(taskOccurrences.find((r) => r.id === 'rec-shorten:2026-05-03')?.deletedAt).toBeUndefined();
  });
});
