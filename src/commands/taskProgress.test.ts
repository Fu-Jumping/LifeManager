import { describe, expect, it, vi } from 'vitest';
import type { ProgressRecord, Task } from '../types';
import { createTaskProgressCommands } from './taskProgress';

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
    expect(writeProgressRecords).not.toHaveBeenCalled();
    expect(result.changed).toBe(true);
    expect(result.record).toBeUndefined();
    expect(result.progressRecords).toEqual([existingRecord]);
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

  it('rounds fractional count progress values to integers before persisting', async () => {
    const task: Task = {
      id: 'task-round',
      title: 'Count rounding',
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
        taskId: 'task-round',
        date: '2026-04-17',
        mode: 'delta',
        value: 2.6,
        source: 'detail',
        deltaNote: '小数测试',
      },
      '2026-04-17T12:00:00.000Z',
    );

    expect(result.changed).toBe(true);
    expect(result.task?.progressConfig?.currentCount).toBe(5);
    expect(result.record?.delta).toBe(3);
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
        }),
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
});
