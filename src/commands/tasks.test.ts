import { describe, expect, it, vi } from 'vitest';
import type { Task } from '../types';
import { createTaskCommands } from './tasks';

describe('task commands', () => {
  it('does not rewrite a task when the requested completion state is unchanged', async () => {
    const existingTask: Task = {
      id: 'task-1',
      title: 'Already done',
      status: 'completed',
      isDailyPlan: false,
      timeSpent: 0,
      createdAt: '2026-03-23T09:00:00.000Z',
      updatedAt: '2026-03-23T09:05:00.000Z',
    };
    const writeAll = vi.fn();
    const commands = createTaskCommands({
      taskRepo: {
        readAll: async () => [existingTask],
        writeAll: async (tasks) => {
          writeAll(tasks);
          return tasks;
        },
        findById: async () => existingTask,
      },
    });

    const result = await commands.completeTask('task-1', '2026-03-23T10:00:00.000Z');

    expect(result).toEqual({
      changed: false,
      task: existingTask,
    });
    expect(writeAll).not.toHaveBeenCalled();
  });

  it('saves a task by id and refreshes its updatedAt metadata', async () => {
    const existingTask: Task = {
      id: 'task-1',
      title: 'Before',
      status: 'todo',
      isDailyPlan: false,
      timeSpent: 0,
      createdAt: '2026-03-23T09:00:00.000Z',
      updatedAt: '2026-03-23T09:05:00.000Z',
    };
    const writeAll = vi.fn();
    const commands = createTaskCommands({
      taskRepo: {
        readAll: async () => [existingTask],
        writeAll: async (tasks) => {
          writeAll(tasks);
          return tasks;
        },
        findById: async () => existingTask,
      },
    });

    const result = await commands.saveTask(
      {
        ...existingTask,
        title: 'After',
      },
      '2026-03-23T10:00:00.000Z',
    );

    expect(writeAll).toHaveBeenCalledWith([
      {
        ...existingTask,
        title: 'After',
        updatedAt: '2026-03-23T10:00:00.000Z',
      },
    ]);
    expect(result.task).toEqual({
      ...existingTask,
      title: 'After',
      updatedAt: '2026-03-23T10:00:00.000Z',
    });
    expect(result.created).toBe(false);
  });

  it('saves multiple tasks by merging them into the existing collection', async () => {
    const existingTask: Task = {
      id: 'task-1',
      title: 'Existing',
      status: 'todo',
      isDailyPlan: false,
      timeSpent: 0,
      createdAt: '2026-03-23T09:00:00.000Z',
      updatedAt: '2026-03-23T09:05:00.000Z',
    };
    const writeAll = vi.fn();
    const commands = createTaskCommands({
      taskRepo: {
        readAll: async () => [existingTask],
        writeAll: async (tasks) => {
          writeAll(tasks);
          return tasks;
        },
        findById: async () => undefined,
      },
    });

    const newTask: Task = {
      id: 'task-2',
      title: 'New daily plan',
      status: 'todo',
      isDailyPlan: true,
      planDate: '2026-03-24',
      timeSpent: 0,
      createdAt: '2026-03-23T09:00:00.000Z',
      updatedAt: '2026-03-23T09:00:00.000Z',
    };

    const result = await commands.saveTasks([newTask], '2026-03-23T10:00:00.000Z');

    expect(writeAll).toHaveBeenCalledWith([
      existingTask,
      {
        ...newTask,
        createdAt: '2026-03-23T09:00:00.000Z',
        updatedAt: '2026-03-23T10:00:00.000Z',
      },
    ]);
    expect(result.tasks).toHaveLength(2);
    expect(result.savedTasks[0]).toEqual({
      ...newTask,
      createdAt: '2026-03-23T09:00:00.000Z',
      updatedAt: '2026-03-23T10:00:00.000Z',
    });
  });

  it('updates only the allowed task fields through a dedicated command seam', async () => {
    const existingTask: Task = {
      id: 'task-1',
      title: '找导师',
      description: '原始说明',
      status: 'todo',
      scene: 'study',
      planDate: '2026-04-18',
      startDate: '2026-04-18',
      isDailyPlan: false,
      estimatedTime: 30,
      timeSpent: 0,
      createdAt: '2026-03-23T09:00:00.000Z',
      updatedAt: '2026-03-23T09:05:00.000Z',
    };
    const writeAll = vi.fn();
    const commands = createTaskCommands({
      taskRepo: {
        readAll: async () => [existingTask],
        writeAll: async (tasks) => {
          writeAll(tasks);
          return tasks;
        },
        findById: async (taskId) => (taskId === existingTask.id ? existingTask : undefined),
      },
    });

    const result = await commands.updateTaskFields(
      'task-1',
      {
        description: '改到周三下午并补充要问的问题',
        planDate: '2026-04-20',
        estimatedTime: 45,
        quadrant: 'q2',
        status: 'blocked',
      },
      '2026-03-23T10:00:00.000Z',
    );

    expect(writeAll).toHaveBeenCalledWith([
      {
        ...existingTask,
        description: '改到周三下午并补充要问的问题',
        planDate: '2026-04-20',
        startDate: '2026-04-20',
        estimatedTime: 45,
        quadrant: 'q2',
        status: 'blocked',
        updatedAt: '2026-03-23T10:00:00.000Z',
      },
    ]);
    expect(result).toMatchObject({
      changed: true,
      task: {
        id: 'task-1',
        description: '改到周三下午并补充要问的问题',
        planDate: '2026-04-20',
        startDate: '2026-04-20',
        estimatedTime: 45,
        quadrant: 'q2',
        status: 'blocked',
      },
    });
  });

  it('updates task timing and color through the targeted update command', async () => {
    const existingTask: Task = {
      id: 'task-2',
      title: 'Afternoon task',
      status: 'todo',
      startDate: '2026-04-18',
      planDate: '2026-04-18',
      isDailyPlan: false,
      estimatedTime: 30,
      timeSpent: 0,
      createdAt: '2026-03-23T09:00:00.000Z',
      updatedAt: '2026-03-23T09:05:00.000Z',
    };
    const writeAll = vi.fn();
    const commands = createTaskCommands({
      taskRepo: {
        readAll: async () => [existingTask],
        writeAll: async (tasks) => {
          writeAll(tasks);
          return tasks;
        },
        findById: async (taskId) => (taskId === existingTask.id ? existingTask : undefined),
      },
    });

    const result = await commands.updateTaskFields(
      'task-2',
      {
        startTime: '15:00',
        endTime: '15:30',
        color: '#52c41a',
      },
      '2026-03-23T10:30:00.000Z',
    );

    expect(writeAll).toHaveBeenCalledWith([
      {
        ...existingTask,
        startTime: '15:00',
        endTime: '15:30',
        color: '#52c41a',
        updatedAt: '2026-03-23T10:30:00.000Z',
      },
    ]);
    expect(result).toMatchObject({
      changed: true,
      task: {
        id: 'task-2',
        startTime: '15:00',
        endTime: '15:30',
        color: '#52c41a',
      },
    });
  });

  it('soft deletes a task with deletedAt tombstone metadata', async () => {
    const existingTask: Task = {
      id: 'task-1',
      title: 'Trash me',
      status: 'todo',
      isDailyPlan: false,
      timeSpent: 0,
      createdAt: '2026-03-23T09:00:00.000Z',
      updatedAt: '2026-03-23T09:05:00.000Z',
    };
    const writeAll = vi.fn();
    const commands = createTaskCommands({
      taskRepo: {
        readAll: async () => [existingTask],
        writeAll: async (tasks) => {
          writeAll(tasks);
          return tasks;
        },
        findById: async () => existingTask,
      },
    });

    const result = await commands.softDeleteTask('task-1', '2026-03-23T10:00:00.000Z');

    expect(writeAll).toHaveBeenCalledWith([
      {
        ...existingTask,
        updatedAt: '2026-03-23T10:00:00.000Z',
        deletedAt: '2026-03-23T10:00:00.000Z',
      },
    ]);
    expect(result.changed).toBe(true);
    expect(result.task).toEqual({
      ...existingTask,
      updatedAt: '2026-03-23T10:00:00.000Z',
      deletedAt: '2026-03-23T10:00:00.000Z',
    });
  });

  it('updates a task plan date through a dedicated command', async () => {
    const existingTask: Task = {
      id: 'task-1',
      title: 'Plan me',
      status: 'todo',
      isDailyPlan: false,
      timeSpent: 0,
      createdAt: '2026-03-23T09:00:00.000Z',
      updatedAt: '2026-03-23T09:05:00.000Z',
    };
    const writeAll = vi.fn();
    const commands = createTaskCommands({
      taskRepo: {
        readAll: async () => [existingTask],
        writeAll: async (tasks) => {
          writeAll(tasks);
          return tasks;
        },
        findById: async () => existingTask,
      },
    });

    const result = await commands.setTaskPlanDate(
      'task-1',
      '2026-03-24',
      '2026-03-23T10:00:00.000Z',
    );

    expect(writeAll).toHaveBeenCalledWith([
      {
        ...existingTask,
        planDate: '2026-03-24',
        startDate: '2026-03-24',
        updatedAt: '2026-03-23T10:00:00.000Z',
      },
    ]);
    expect(result.changed).toBe(true);
    expect(result.task).toEqual({
      ...existingTask,
      planDate: '2026-03-24',
      startDate: '2026-03-24',
      updatedAt: '2026-03-23T10:00:00.000Z',
    });
  });

  it('restores a deleted task by clearing its tombstone metadata', async () => {
    const deletedTask: Task = {
      id: 'task-1',
      title: 'Restore me',
      status: 'todo',
      isDailyPlan: false,
      timeSpent: 0,
      createdAt: '2026-03-23T09:00:00.000Z',
      updatedAt: '2026-03-23T09:05:00.000Z',
      deletedAt: '2026-03-23T09:06:00.000Z',
    };
    const writeAll = vi.fn();
    const commands = createTaskCommands({
      taskRepo: {
        readAll: async () => [deletedTask],
        writeAll: async (tasks) => {
          writeAll(tasks);
          return tasks;
        },
        findById: async () => deletedTask,
      },
    });

    const result = await commands.restoreDeletedTask(
      'task-1',
      '2026-03-23T10:00:00.000Z',
    );

    expect(writeAll).toHaveBeenCalledWith([
      {
        ...deletedTask,
        updatedAt: '2026-03-23T10:00:00.000Z',
        deletedAt: undefined,
      },
    ]);
    expect(result.changed).toBe(true);
    expect(result.task).toEqual({
      ...deletedTask,
      updatedAt: '2026-03-23T10:00:00.000Z',
      deletedAt: undefined,
    });
  });

  it('permanently deletes a task from the collection', async () => {
    const deletedTask: Task = {
      id: 'task-1',
      title: 'Delete forever',
      status: 'todo',
      isDailyPlan: false,
      timeSpent: 0,
      createdAt: '2026-03-23T09:00:00.000Z',
      updatedAt: '2026-03-23T09:05:00.000Z',
      deletedAt: '2026-03-23T09:06:00.000Z',
    };
    const keepTask: Task = {
      id: 'task-2',
      title: 'Keep me',
      status: 'todo',
      isDailyPlan: false,
      timeSpent: 0,
      createdAt: '2026-03-23T09:00:00.000Z',
      updatedAt: '2026-03-23T09:05:00.000Z',
    };
    const writeAll = vi.fn();
    const commands = createTaskCommands({
      taskRepo: {
        readAll: async () => [deletedTask, keepTask],
        writeAll: async (tasks) => {
          writeAll(tasks);
          return tasks;
        },
        findById: async (taskId) => (taskId === deletedTask.id ? deletedTask : keepTask),
      },
    });

    const result = await commands.permanentlyDeleteTask('task-1');

    expect(writeAll).toHaveBeenCalledWith([keepTask]);
    expect(result.changed).toBe(true);
    expect(result.tasks).toEqual([keepTask]);
  });

  it('clears all deleted tasks through a dedicated command', async () => {
    const deletedTask: Task = {
      id: 'task-1',
      title: 'Delete forever',
      status: 'todo',
      isDailyPlan: false,
      timeSpent: 0,
      createdAt: '2026-03-23T09:00:00.000Z',
      updatedAt: '2026-03-23T09:05:00.000Z',
      deletedAt: '2026-03-23T09:06:00.000Z',
    };
    const keepTask: Task = {
      id: 'task-2',
      title: 'Keep me',
      status: 'todo',
      isDailyPlan: false,
      timeSpent: 0,
      createdAt: '2026-03-23T09:00:00.000Z',
      updatedAt: '2026-03-23T09:05:00.000Z',
    };
    const writeAll = vi.fn();
    const commands = createTaskCommands({
      taskRepo: {
        readAll: async () => [deletedTask, keepTask],
        writeAll: async (tasks) => {
          writeAll(tasks);
          return tasks;
        },
        findById: async () => undefined,
      },
    });

    const result = await commands.clearDeletedTasks();

    expect(writeAll).toHaveBeenCalledWith([keepTask]);
    expect(result.changed).toBe(true);
    expect(result.removedCount).toBe(1);
    expect(result.tasks).toEqual([keepTask]);
  });

  it('marks a recurring occurrence as completed through taskOccurrences instead of creating a task clone', async () => {
    const recurringTask: Task = {
      id: 'series-1',
      title: 'Daily review',
      status: 'todo',
      isDailyPlan: false,
      timeSpent: 0,
      dateMode: 'recurring',
      startDate: '2026-05-01',
      recurringRule: {
        frequency: 'daily',
        interval: 1,
      },
      createdAt: '2026-05-01T09:00:00.000Z',
      updatedAt: '2026-05-01T09:00:00.000Z',
    };
    const writeCollection = vi.fn(async (_key: string, value: unknown) => value);
    const commands = createTaskCommands({
      taskRepo: {
        readAll: async () => [recurringTask],
        writeAll: async (tasks: Task[]) => tasks,
        findById: async () => undefined,
      },
      appRepo: {
        readSnapshot: async () => ({
          tasks: [recurringTask],
          taskOccurrences: [],
        }),
        writeCollection,
      },
    } as any);

    const result = await commands.completeTask(
      'series-1:2026-05-12',
      '2026-05-12T10:00:00.000Z',
    );

    expect(writeCollection).toHaveBeenCalledWith(
      'taskOccurrences',
      [
        expect.objectContaining({
          id: 'series-1:2026-05-12',
          taskId: 'series-1',
          occurrenceDate: '2026-05-12',
          statusOverride: 'completed',
          updatedAt: '2026-05-12T10:00:00.000Z',
        }),
      ],
    );
    expect(result).toMatchObject({
      changed: true,
      task: expect.objectContaining({
        id: 'series-1:2026-05-12',
        status: 'completed',
        occurrenceMeta: {
          taskId: 'series-1',
          occurrenceDate: '2026-05-12',
          effectiveDate: '2026-05-12',
          source: 'resolved-recurring-occurrence',
        },
      }),
    });
  });

  it('postpones a recurring occurrence by writing effectiveDate to taskOccurrences', async () => {
    const recurringTask: Task = {
      id: 'series-2',
      title: 'Stretching',
      status: 'todo',
      isDailyPlan: false,
      timeSpent: 0,
      dateMode: 'recurring',
      startDate: '2026-05-01',
      recurringRule: {
        frequency: 'daily',
        interval: 1,
      },
      createdAt: '2026-05-01T09:00:00.000Z',
      updatedAt: '2026-05-01T09:00:00.000Z',
    };
    const writeCollection = vi.fn(async (_key: string, value: unknown) => value);
    const commands = createTaskCommands({
      taskRepo: {
        readAll: async () => [recurringTask],
        writeAll: async (tasks: Task[]) => tasks,
        findById: async () => undefined,
      },
      appRepo: {
        readSnapshot: async () => ({
          tasks: [recurringTask],
          taskOccurrences: [],
        }),
        writeCollection,
      },
    } as any);

    const result = await commands.setTaskPlanDate(
      'series-2:2026-05-12',
      '2026-05-14',
      '2026-05-12T10:00:00.000Z',
    );

    expect(writeCollection).toHaveBeenCalledWith(
      'taskOccurrences',
      [
        expect.objectContaining({
          id: 'series-2:2026-05-12',
          taskId: 'series-2',
          occurrenceDate: '2026-05-12',
          effectiveDate: '2026-05-14',
          updatedAt: '2026-05-12T10:00:00.000Z',
        }),
      ],
    );
    expect(result.task).toMatchObject({
      id: 'series-2:2026-05-12',
      planDate: '2026-05-14',
      startDate: '2026-05-14',
    });
  });

  it('saves recurring occurrence field overrides into taskOccurrences instead of tasks', async () => {
    const recurringTask: Task = {
      id: 'series-3',
      title: 'Read',
      description: 'Read default chapter',
      status: 'todo',
      isDailyPlan: false,
      timeSpent: 0,
      scene: 'study',
      quadrant: 'q2',
      estimatedTime: 20,
      color: '#10b981',
      dateMode: 'recurring',
      startDate: '2026-05-01',
      recurringRule: {
        frequency: 'daily',
        interval: 1,
      },
      createdAt: '2026-05-01T09:00:00.000Z',
      updatedAt: '2026-05-01T09:00:00.000Z',
    };
    const writeCollection = vi.fn(async (_key: string, value: unknown) => value);
    const commands = createTaskCommands({
      taskRepo: {
        readAll: async () => [recurringTask],
        writeAll: async (tasks: Task[]) => tasks,
        findById: async () => undefined,
      },
      appRepo: {
        readSnapshot: async () => ({
          tasks: [recurringTask],
          taskOccurrences: [],
        }),
        writeCollection,
      },
    } as any);

    const result = await commands.saveTask(
      {
        ...recurringTask,
        id: 'series-3:2026-05-12',
        title: 'Read chapter 5',
        description: '',
        startDate: '2026-05-13',
        planDate: '2026-05-13',
        startTime: '21:00',
        endTime: '21:30',
        scene: undefined,
        quadrant: 'q1',
        estimatedTime: 30,
        occurrenceMeta: {
          taskId: 'series-3',
          occurrenceDate: '2026-05-12',
          effectiveDate: '2026-05-12',
          source: 'resolved-recurring-occurrence',
        },
      },
      '2026-05-12T10:00:00.000Z',
    );

    expect(writeCollection).toHaveBeenCalledWith(
      'taskOccurrences',
      [
        expect.objectContaining({
          id: 'series-3:2026-05-12',
          taskId: 'series-3',
          occurrenceDate: '2026-05-12',
          effectiveDate: '2026-05-13',
          titleOverride: 'Read chapter 5',
          descriptionOverride: null,
          startTimeOverride: '21:00',
          endTimeOverride: '21:30',
          sceneOverride: null,
          quadrantOverride: 'q1',
          estimatedTimeOverride: 30,
          updatedAt: '2026-05-12T10:00:00.000Z',
        }),
      ],
    );
    expect(result.task).toMatchObject({
      id: 'series-3:2026-05-12',
      title: 'Read chapter 5',
      description: '',
      planDate: '2026-05-13',
      startDate: '2026-05-13',
      startTime: '21:00',
      endTime: '21:30',
      quadrant: 'q1',
      estimatedTime: 30,
    });
  });

  it('treats deleting a recurring occurrence as skipping that occurrence only', async () => {
    const recurringTask: Task = {
      id: 'series-4',
      title: 'Meditate',
      status: 'todo',
      isDailyPlan: false,
      timeSpent: 0,
      dateMode: 'recurring',
      startDate: '2026-05-01',
      recurringRule: {
        frequency: 'daily',
        interval: 1,
      },
      createdAt: '2026-05-01T09:00:00.000Z',
      updatedAt: '2026-05-01T09:00:00.000Z',
    };
    const writeCollection = vi.fn(async (_key: string, value: unknown) => value);
    const commands = createTaskCommands({
      taskRepo: {
        readAll: async () => [recurringTask],
        writeAll: async (tasks: Task[]) => tasks,
        findById: async () => undefined,
      },
      appRepo: {
        readSnapshot: async () => ({
          tasks: [recurringTask],
          taskOccurrences: [],
        }),
        writeCollection,
      },
    } as any);

    const result = await commands.softDeleteTask(
      'series-4:2026-05-12',
      '2026-05-12T10:00:00.000Z',
    );

    expect(writeCollection).toHaveBeenCalledWith(
      'taskOccurrences',
      [
        expect.objectContaining({
          id: 'series-4:2026-05-12',
          taskId: 'series-4',
          occurrenceDate: '2026-05-12',
          statusOverride: 'skipped',
          updatedAt: '2026-05-12T10:00:00.000Z',
        }),
      ],
    );
    expect(result.task).toMatchObject({
      id: 'series-4:2026-05-12',
      occurrenceMeta: {
        taskId: 'series-4',
        occurrenceDate: '2026-05-12',
        effectiveDate: '2026-05-12',
        source: 'resolved-recurring-occurrence',
      },
    });
  });

  it('clears stale recurring occurrence override keys when restored to match baseTask', async () => {
    const recurringTask: Task = {
      id: 'series-5',
      title: 'Base Title',
      description: 'Base Description',
      status: 'todo',
      isDailyPlan: false,
      timeSpent: 0,
      startTime: '09:00',
      endTime: '09:30',
      color: '#10b981',
      dateMode: 'recurring',
      startDate: '2026-05-01',
      recurringRule: { frequency: 'daily', interval: 1 },
      createdAt: '2026-05-01T09:00:00.000Z',
      updatedAt: '2026-05-01T09:00:00.000Z',
    };
    let taskOccurrences = [
      {
        id: 'series-5:2026-05-12',
        taskId: 'series-5',
        occurrenceDate: '2026-05-12',
        effectiveDate: '2026-05-13',
        titleOverride: 'Custom Title',
        startTimeOverride: '10:00',
        colorOverride: '#ff0000',
        createdAt: '2026-05-12T08:00:00.000Z',
        updatedAt: '2026-05-12T08:00:00.000Z',
      },
    ];
    const commands = createTaskCommands({
      taskRepo: {
        readAll: async () => [recurringTask],
        writeAll: async (tasks: Task[]) => tasks,
        findById: async () => undefined,
      },
      appRepo: {
        readSnapshot: async () => ({
          tasks: [recurringTask],
          taskOccurrences,
        }),
        readCollection: async () => taskOccurrences,
        writeCollection: async (_key: string, value: unknown) => {
          taskOccurrences = value as typeof taskOccurrences;
          return { tasks: [recurringTask], taskOccurrences };
        },
      } as any,
    });

    const result = await commands.saveTask(
      {
        ...recurringTask,
        id: 'series-5:2026-05-12',
        title: 'Base Title',
        planDate: '2026-05-12',
        startDate: '2026-05-12',
        startTime: '09:00',
        endTime: '09:30',
        color: '#10b981',
        occurrenceMeta: {
          taskId: 'series-5',
          occurrenceDate: '2026-05-12',
          effectiveDate: '2026-05-12',
          source: 'resolved-recurring-occurrence',
        },
      },
      '2026-05-12T10:00:00.000Z',
    );

    expect(taskOccurrences).toEqual([
      {
        id: 'series-5:2026-05-12',
        taskId: 'series-5',
        occurrenceDate: '2026-05-12',
        createdAt: '2026-05-12T08:00:00.000Z',
        updatedAt: '2026-05-12T10:00:00.000Z',
      },
    ]);
    expect(result.task.title).toBe('Base Title');
    expect(result.task.planDate).toBe('2026-05-12');
  });

  it('cascade-cleans progressRecords and taskOccurrences on permanent delete and clearDeletedTasks', async () => {
    let tasks: Task[] = [
      {
        id: 'task-del',
        title: 'Deleted',
        status: 'todo',
        isDailyPlan: false,
        timeSpent: 0,
        createdAt: '2026-05-01T00:00:00.000Z',
        updatedAt: '2026-05-01T00:00:00.000Z',
        deletedAt: '2026-05-02T00:00:00.000Z',
      },
      {
        id: 'task-keep',
        title: 'Keep',
        status: 'todo',
        isDailyPlan: false,
        timeSpent: 0,
        createdAt: '2026-05-01T00:00:00.000Z',
        updatedAt: '2026-05-01T00:00:00.000Z',
      },
    ];
    let progressRecords = [
      { id: 'pr-1', taskId: 'task-del', date: '2026-05-01', unitType: 'count' as const, delta: 1, createdAt: '2026-05-01T00:00:00.000Z' },
      { id: 'pr-2', taskId: 'task-keep', date: '2026-05-01', unitType: 'count' as const, delta: 2, createdAt: '2026-05-01T00:00:00.000Z' },
    ];
    let taskOccurrences = [
      { id: 'task-del:2026-05-01', taskId: 'task-del', occurrenceDate: '2026-05-01', createdAt: '2026-05-01T00:00:00.000Z', updatedAt: '2026-05-01T00:00:00.000Z' },
      { id: 'task-keep:2026-05-01', taskId: 'task-keep', occurrenceDate: '2026-05-01', createdAt: '2026-05-01T00:00:00.000Z', updatedAt: '2026-05-01T00:00:00.000Z' },
    ];
    const commands = createTaskCommands({
      taskRepo: {
        readAll: async () => tasks,
        writeAll: async (next) => {
          tasks = next;
          return next;
        },
        findById: async (id) => tasks.find((t) => t.id === id),
      },
      appRepo: {
        readCollection: async (key: string) => (key === 'progressRecords' ? progressRecords : taskOccurrences),
        writeCollection: async (key: string, value: unknown) => {
          if (key === 'progressRecords') progressRecords = value as typeof progressRecords;
          if (key === 'taskOccurrences') taskOccurrences = value as typeof taskOccurrences;
          return { tasks, progressRecords, taskOccurrences };
        },
      } as any,
    });

    await commands.permanentlyDeleteTask('task-del');

    expect(progressRecords.map((item) => item.id)).toEqual(['pr-2']);
    expect(taskOccurrences.map((item) => item.id)).toEqual(['task-keep:2026-05-01']);
  });

  it('clears startDate together with planDate when clearing planDate on a single-day task with matching dates', async () => {
    const singleDayTask: Task = {
      id: 'task-single',
      title: 'Single day',
      status: 'todo',
      dateMode: 'single',
      startDate: '2026-05-10',
      planDate: '2026-05-10',
      isDailyPlan: false,
      timeSpent: 0,
      createdAt: '2026-05-01T00:00:00.000Z',
      updatedAt: '2026-05-01T00:00:00.000Z',
    };
    const rangeTask: Task = {
      id: 'task-range',
      title: 'Range task',
      status: 'todo',
      dateMode: 'range',
      startDate: '2026-05-10',
      endDate: '2026-05-12',
      planDate: '2026-05-10',
      isDailyPlan: false,
      timeSpent: 0,
      createdAt: '2026-05-01T00:00:00.000Z',
      updatedAt: '2026-05-01T00:00:00.000Z',
    };
    let tasks = [singleDayTask, rangeTask];
    const commands = createTaskCommands({
      taskRepo: {
        readAll: async () => tasks,
        writeAll: async (next) => {
          tasks = next;
          return next;
        },
        findById: async (id) => tasks.find((t) => t.id === id),
      },
    });

    const singleResult = await commands.setTaskPlanDate('task-single', undefined, '2026-05-10T10:00:00.000Z');
    expect(singleResult.task?.planDate).toBeUndefined();
    expect(singleResult.task?.startDate).toBeUndefined();

    const rangeResult = await commands.setTaskPlanDate('task-range', undefined, '2026-05-10T10:00:00.000Z');
    expect(rangeResult.task?.planDate).toBeUndefined();
    expect(rangeResult.task?.startDate).toBe('2026-05-10');
  });

  it('purges only soft-deleted tasks older than retentionDays (D-11)', async () => {
    let tasks: Task[] = [
      {
        id: 'expired',
        title: 'Expired',
        status: 'todo',
        isDailyPlan: false,
        timeSpent: 0,
        createdAt: '2026-05-01T00:00:00.000Z',
        updatedAt: '2026-05-01T00:00:00.000Z',
        deletedAt: '2026-05-01T00:00:00.000Z',
      },
      {
        id: 'recent-deleted',
        title: 'Recent Deleted',
        status: 'todo',
        isDailyPlan: false,
        timeSpent: 0,
        createdAt: '2026-05-01T00:00:00.000Z',
        updatedAt: '2026-05-08T00:00:00.000Z',
        deletedAt: '2026-05-08T00:00:00.000Z',
      },
      {
        id: 'active',
        title: 'Active',
        status: 'todo',
        isDailyPlan: false,
        timeSpent: 0,
        createdAt: '2026-05-01T00:00:00.000Z',
        updatedAt: '2026-05-01T00:00:00.000Z',
      },
    ];
    let progressRecords = [
      { id: 'pr-exp', taskId: 'expired', date: '2026-05-01', unitType: 'count' as const, delta: 1, createdAt: '2026-05-01T00:00:00.000Z' },
      { id: 'pr-act', taskId: 'active', date: '2026-05-01', unitType: 'count' as const, delta: 1, createdAt: '2026-05-01T00:00:00.000Z' },
    ];
    const commands = createTaskCommands({
      taskRepo: {
        readAll: async () => tasks,
        writeAll: async (next) => {
          tasks = next;
          return next;
        },
        findById: async (id) => tasks.find((t) => t.id === id),
      },
      appRepo: {
        readCollection: async (key: string) => (key === 'progressRecords' ? progressRecords : []),
        writeCollection: async (key: string, value: unknown) => {
          if (key === 'progressRecords') progressRecords = value as typeof progressRecords;
          return { tasks, progressRecords };
        },
      } as any,
    });

    const result = await commands.purgeExpiredDeletedTasks(7, '2026-05-10T00:00:00.000Z');
    expect(result.changed).toBe(true);
    expect(result.removedCount).toBe(1);
    expect(tasks.map((t) => t.id)).toEqual(['recent-deleted', 'active']);
    expect(progressRecords.map((r) => r.id)).toEqual(['pr-act']);
  });

  it('TASKS-2: normalizes recurring template status to todo and clears project/completion metadata on save', async () => {
    const existingCompleted: Task = {
      id: 'task-done',
      title: '已完成任务',
      status: 'completed',
      dateMode: 'progress',
      startDate: '2026-05-01',
      progressConfig: { type: 'count', total: 5, unit: '次', currentCount: 5 },
      projectMeta: {
        kind: 'continuous',
        status: 'completed',
        manualStatus: null,
        completedAt: '2026-05-02',
        completionSource: 'auto',
      },
      isDailyPlan: false,
      timeSpent: 0,
      createdAt: '2026-05-01T00:00:00.000Z',
      updatedAt: '2026-05-02T00:00:00.000Z',
    };
    let tasks: Task[] = [existingCompleted];
    const commands = createTaskCommands({
      taskRepo: {
        readAll: async () => tasks,
        writeAll: async (next) => {
          tasks = next;
          return next;
        },
        findById: async (id) => tasks.find((t) => t.id === id),
      },
    });

    const saveResult = await commands.saveTask(
      {
        ...existingCompleted,
        dateMode: 'recurring',
        recurringRule: { frequency: 'daily', interval: 1 },
        status: 'blocked',
      },
      '2026-05-10T10:00:00.000Z',
    );

    expect(saveResult.task.dateMode).toBe('recurring');
    expect(saveResult.task.status).toBe('todo');
    expect(saveResult.task.projectMeta).toBeUndefined();
    expect(saveResult.task.progressConfig).toBeUndefined();

    const completeAttempt = await commands.completeTask('task-done', '2026-05-10T11:00:00.000Z');
    expect(completeAttempt.changed).toBe(false);
    expect(tasks[0].status).toBe('todo');

    const updateAttempt = await commands.updateTaskFields(
      'task-done',
      { status: 'in_review' },
      '2026-05-10T12:00:00.000Z',
    );
    expect(updateAttempt.changed).toBe(false);
    expect(tasks[0].status).toBe('todo');
  });

  it('TASKS-5: distinguishes explicit scene: undefined from omitted scene in updateTaskFields', async () => {
    const existingTask: Task = {
      id: 'task-scene-clear',
      title: '场景分类任务',
      status: 'todo',
      scene: 'study',
      isDailyPlan: false,
      timeSpent: 0,
      createdAt: '2026-05-01T00:00:00.000Z',
      updatedAt: '2026-05-01T00:00:00.000Z',
    };
    let tasks: Task[] = [existingTask];
    const writeAll = vi.fn(async (next: Task[]) => {
      tasks = next;
      return next;
    });
    const commands = createTaskCommands({
      taskRepo: {
        readAll: async () => tasks,
        writeAll,
        findById: async (id) => tasks.find((t) => t.id === id),
      },
    });

    // 省略 scene 时保留原分类
    const keepResult = await commands.updateTaskFields(
      'task-scene-clear',
      { title: '修改标题但保留分类' },
      '2026-05-02T00:00:00.000Z',
    );
    expect(keepResult.changed).toBe(true);
    expect(keepResult.task?.scene).toBe('study');

    // 显式传 scene: undefined（拖入未分类）时清空分类
    const clearResult = await commands.updateTaskFields(
      'task-scene-clear',
      { scene: undefined },
      '2026-05-03T00:00:00.000Z',
    );
    expect(clearResult.changed).toBe(true);
    expect(clearResult.task?.scene).toBeUndefined();
    expect(tasks[0].scene).toBeUndefined();

    // 已无分类时再次传 scene: undefined 不应重复写盘
    writeAll.mockClear();
    const noopResult = await commands.updateTaskFields(
      'task-scene-clear',
      { scene: undefined },
      '2026-05-04T00:00:00.000Z',
    );
    expect(noopResult.changed).toBe(false);
    expect(writeAll).not.toHaveBeenCalled();
  });

  it('TASKS-7 Path A: restoreDeletedTask preserves manual initial day progress and reconciles focus days changed while in RecycleBin', async () => {
    const manualDayProject: Task = {
      id: 'proj-day-manual',
      title: '手工初始天数项目',
      status: 'todo',
      isDailyPlan: false,
      timeSpent: 0,
      dateMode: 'progress',
      startDate: '2026-05-01',
      progressConfig: { type: 'count', total: 21, unit: '天', currentCount: 3 },
      projectMeta: { kind: 'continuous', status: 'in_progress', manualStatus: null },
      createdAt: '2026-05-01T08:00:00.000Z',
      updatedAt: '2026-05-05T08:00:00.000Z',
      deletedAt: '2026-05-05T09:00:00.000Z',
    };
    const hybridDayProject: Task = {
      id: 'proj-day-hybrid',
      title: '手工+专注混合天数项目',
      status: 'todo',
      isDailyPlan: false,
      timeSpent: 30,
      dateMode: 'progress',
      startDate: '2026-05-01',
      progressConfig: { type: 'count', total: 21, unit: '天', currentCount: 3 },
      projectMeta: { kind: 'continuous', status: 'in_progress', manualStatus: null },
      createdAt: '2026-05-01T08:00:00.000Z',
      updatedAt: '2026-05-05T08:00:00.000Z',
      deletedAt: '2026-05-05T09:00:00.000Z',
    };
    let tasks: Task[] = [manualDayProject, hybridDayProject];
    const focusLogs = [
      // 无关任务的专注记录，触发全局 focusLogs 非空
      {
        id: 'fl-other',
        taskId: 'unrelated-task',
        date: '2026-05-05',
        startTime: '10:00',
        endTime: '10:30',
        duration: 30,
        mode: 'countdown' as const,
      },
      // hybridDayProject 在回收站期间其专注记录被软删除
      {
        id: 'fl-hybrid-deleted',
        taskId: 'proj-day-hybrid',
        date: '2026-05-03',
        startTime: '10:00',
        endTime: '10:30',
        duration: 30,
        mode: 'countdown' as const,
        createdAt: '2026-05-03T10:30:00.000Z',
        deletedAt: '2026-05-05T10:00:00.000Z',
      },
    ];
    let progressRecords = [
      // hybridDayProject 删除前同步生成的 focus-day 流水（focus.ts 删除日志时会跳过已删任务从而保留此条）
      {
        id: 'proj-day-hybrid:2026-05-03:focus-day',
        taskId: 'proj-day-hybrid',
        date: '2026-05-03',
        unitType: 'day' as const,
        delta: 1,
        source: 'focus' as const,
        createdAt: '2026-05-03T10:30:00.000Z',
      },
    ];

    const commands = createTaskCommands({
      taskRepo: {
        readAll: async () => tasks,
        writeAll: async (next) => {
          tasks = next;
          return next;
        },
        findById: async (id) => tasks.find((t) => t.id === id),
      },
      appRepo: {
        readSnapshot: async () => ({
          tasks,
          focusLogs,
          progressRecords,
          settings: { schedule: { dayStartHour: 0 } },
        }),
        readCollection: async (key: string) => (key === 'progressRecords' ? progressRecords : []),
        writeCollection: async (key: string, value: unknown) => {
          if (key === 'progressRecords') progressRecords = value as typeof progressRecords;
          return { tasks, progressRecords };
        },
      } as any,
    });

    // 1. 纯手工初始天数=3 的项目恢复后仍保留 3 天，不会被归零
    const manualRes = await commands.restoreDeletedTask('proj-day-manual', '2026-05-06T10:00:00.000Z');
    expect(manualRes.changed).toBe(true);
    expect(manualRes.task?.progressConfig?.currentCount).toBe(3);
    expect(manualRes.task?.deletedAt).toBeUndefined();

    // 2. 手工 2 天 + 专注 1 天（回收站期间删了专注日志）恢复后扣除已删专注日，保留手工底数 2 天
    const hybridRes = await commands.restoreDeletedTask('proj-day-hybrid', '2026-05-06T10:05:00.000Z');
    expect(hybridRes.changed).toBe(true);
    expect(hybridRes.task?.progressConfig?.currentCount).toBe(2);
    expect(hybridRes.task?.timeSpent).toBe(0);
    expect(progressRecords.filter((r) => r.taskId === 'proj-day-hybrid' && r.source === 'focus')).toHaveLength(0);
  });

  it('TASKS-7 Path B: restoreDeletedTask reconciles time-unit project timeSpent against surviving focus logs + manual records and re-syncs completion status', async () => {
    const completedTimeProject: Task = {
      id: 'proj-time-reopen',
      title: '60分钟时长项目',
      status: 'completed',
      isDailyPlan: false,
      timeSpent: 60,
      dateMode: 'progress',
      startDate: '2026-05-01',
      progressConfig: { type: 'time', total: 60, unit: '分钟', currentCount: 60 },
      projectMeta: {
        kind: 'continuous',
        status: 'completed',
        manualStatus: null,
        completedAt: '2026-05-05',
        completionSource: 'auto',
      },
      createdAt: '2026-05-01T08:00:00.000Z',
      updatedAt: '2026-05-05T08:00:00.000Z',
      deletedAt: '2026-05-05T09:00:00.000Z',
    };
    const autoCompleteProject: Task = {
      id: 'proj-time-complete',
      title: '回收站期间新增专注达标项目',
      status: 'todo',
      isDailyPlan: false,
      timeSpent: 30,
      dateMode: 'progress',
      startDate: '2026-05-01',
      progressConfig: { type: 'time', total: 60, unit: '分钟', currentCount: 30 },
      projectMeta: {
        kind: 'continuous',
        status: 'in_progress',
        manualStatus: null,
      },
      createdAt: '2026-05-01T08:00:00.000Z',
      updatedAt: '2026-05-05T08:00:00.000Z',
      deletedAt: '2026-05-05T09:00:00.000Z',
    };

    let tasks: Task[] = [completedTimeProject, autoCompleteProject];
    const focusLogs = [
      // 在回收站期间被删除的 30m 专注日志
      {
        id: 'fl-time-deleted',
        taskId: 'proj-time-reopen',
        date: '2026-05-04',
        startTime: '09:00',
        endTime: '09:30',
        duration: 30,
        mode: 'countdown' as const,
        deletedAt: '2026-05-05T10:00:00.000Z',
      },
      // 存活的 30m 专注日志
      {
        id: 'fl-time-active',
        taskId: 'proj-time-complete',
        date: '2026-05-05',
        startTime: '11:00',
        endTime: '11:30',
        duration: 30,
        mode: 'countdown' as const,
      },
    ];
    const progressRecords = [
      {
        id: 'pr-manual-reopen',
        taskId: 'proj-time-reopen',
        date: '2026-05-04',
        unitType: 'minute' as const,
        delta: 30,
        source: 'detail' as const,
        createdAt: '2026-05-04T12:00:00.000Z',
      },
      {
        id: 'pr-manual-complete',
        taskId: 'proj-time-complete',
        date: '2026-05-04',
        unitType: 'minute' as const,
        delta: 30,
        source: 'detail' as const,
        createdAt: '2026-05-04T12:00:00.000Z',
      },
    ];

    const commands = createTaskCommands({
      taskRepo: {
        readAll: async () => tasks,
        writeAll: async (next) => {
          tasks = next;
          return next;
        },
        findById: async (id) => tasks.find((t) => t.id === id),
      },
      appRepo: {
        readSnapshot: async () => ({
          tasks,
          focusLogs,
          progressRecords,
          settings: { schedule: { dayStartHour: 0 } },
        }),
        readCollection: async (key: string) => (key === 'progressRecords' ? progressRecords : []),
      } as any,
    });

    // 1. 删除专注日志后恢复：仅剩 30m 手工补录，timeSpent/currentCount 同步回 30 并重开为进行中
    const reopenRes = await commands.restoreDeletedTask('proj-time-reopen', '2026-05-06T10:00:00.000Z');
    expect(reopenRes.changed).toBe(true);
    expect(reopenRes.task?.timeSpent).toBe(30);
    expect(reopenRes.task?.progressConfig?.currentCount).toBe(30);
    expect(reopenRes.task?.status).toBe('todo');
    expect(reopenRes.task?.projectMeta?.status).toBe('in_progress');

    // 2. 存活 30m 专注 + 30m 手工补录 = 60m：恢复后达标自动同步为已完成
    const completeRes = await commands.restoreDeletedTask('proj-time-complete', '2026-05-06T10:05:00.000Z');
    expect(completeRes.changed).toBe(true);
    expect(completeRes.task?.timeSpent).toBe(60);
    expect(completeRes.task?.progressConfig?.currentCount).toBe(60);
    expect(completeRes.task?.status).toBe('completed');
    expect(completeRes.task?.projectMeta?.status).toBe('completed');
  });

  it('TM-9: patchTask on a recurring occurrence aborts cleanly without writing when updater returns null', async () => {
    const recurringTask: Task = {
      id: 'rec-abort',
      title: '每日复盘',
      status: 'todo',
      isDailyPlan: false,
      timeSpent: 0,
      dateMode: 'recurring',
      startDate: '2026-06-01',
      recurringRule: { frequency: 'daily', interval: 1 },
      createdAt: '2026-06-01T08:00:00.000Z',
      updatedAt: '2026-06-01T08:00:00.000Z',
    };
    const writeCollection = vi.fn();
    const commands = createTaskCommands({
      appRepo: {
        readSnapshot: async () => ({
          tasks: [recurringTask],
          taskOccurrences: [],
          settings: { schedule: { startOfWeek: 1 } },
        }),
        readCollection: async () => [],
        writeCollection,
      } as any,
    });

    const result = await commands.patchTask('rec-abort:2026-06-20', () => null, '2026-06-20T09:00:00.000Z');

    expect(result.changed).toBe(false);
    expect(result.task?.id).toBe('rec-abort:2026-06-20');
    expect(writeCollection).not.toHaveBeenCalled();
  });

  it('TM-10: active occurrence writes revive tombstoned TaskOccurrenceRecord without propagating deletedAt or stale overrides', async () => {
    const recurringTask: Task = {
      id: 'rec-tomb',
      title: '每日阅读',
      status: 'todo',
      isDailyPlan: false,
      timeSpent: 0,
      dateMode: 'recurring',
      startDate: '2026-06-01',
      recurringRule: { frequency: 'daily', interval: 1 },
      createdAt: '2026-06-01T08:00:00.000Z',
      updatedAt: '2026-06-01T08:00:00.000Z',
    };
    let occurrences: Array<{
      id: string;
      taskId: string;
      occurrenceDate: string;
      titleOverride?: string;
      statusOverride?: import('../types').TaskStatus;
      createdAt: string;
      updatedAt: string;
      deletedAt?: string;
    }> = [
      {
        id: 'rec-tomb:2026-06-20',
        taskId: 'rec-tomb',
        occurrenceDate: '2026-06-20',
        titleOverride: '旧墓碑标题',
        statusOverride: 'blocked',
        createdAt: '2026-06-10T08:00:00.000Z',
        updatedAt: '2026-06-11T08:00:00.000Z',
        deletedAt: '2026-06-12T08:00:00.000Z',
      },
    ];
    const commands = createTaskCommands({
      appRepo: {
        readSnapshot: async () => ({
          tasks: [recurringTask],
          taskOccurrences: occurrences,
          settings: { schedule: { startOfWeek: 1 } },
        }),
        readCollection: async (key: string) => (key === 'taskOccurrences' ? occurrences : []),
        writeCollection: async (key: string, value: unknown) => {
          if (key === 'taskOccurrences') occurrences = value as typeof occurrences;
          return { tasks: [recurringTask], taskOccurrences: occurrences };
        },
      } as any,
    });

    const completeRes = await commands.setTaskCompleted('rec-tomb:2026-06-20', true, '2026-06-20T10:00:00.000Z');
    expect(completeRes.changed).toBe(true);
    expect(completeRes.task?.status).toBe('completed');
    expect(completeRes.task?.title).toBe('每日阅读');
    expect(occurrences[0].deletedAt).toBeUndefined();
    expect(occurrences[0].titleOverride).toBeUndefined();
    expect(occurrences[0].statusOverride).toBe('completed');

    // Also test setTaskPlanDate against a tombstoned record
    occurrences = [
      {
        id: 'rec-tomb:2026-06-21',
        taskId: 'rec-tomb',
        occurrenceDate: '2026-06-21',
        titleOverride: '旧墓碑标题2',
        statusOverride: 'completed' as const,
        createdAt: '2026-06-10T08:00:00.000Z',
        updatedAt: '2026-06-11T08:00:00.000Z',
        deletedAt: '2026-06-12T08:00:00.000Z',
      },
    ];
    const moveRes = await commands.setTaskPlanDate('rec-tomb:2026-06-21', '2026-06-22', '2026-06-21T10:00:00.000Z');
    expect(moveRes.changed).toBe(true);
    expect(moveRes.task?.planDate).toBe('2026-06-22');
    expect(moveRes.task?.title).toBe('每日阅读');
    expect(moveRes.task?.status).toBe('todo');
    expect(occurrences[0].deletedAt).toBeUndefined();
    expect(occurrences[0].titleOverride).toBeUndefined();
  });

  it('TM-11: restoreDeletedTask aggregates recurring occurrence focusLogs via resolveFocusTaskTargetId', async () => {
    const deletedRecurring: Task = {
      id: 'rec-focus',
      title: '每日刷题',
      status: 'todo',
      isDailyPlan: false,
      timeSpent: 75,
      dateMode: 'recurring',
      startDate: '2026-06-01',
      recurringRule: { frequency: 'daily', interval: 1 },
      createdAt: '2026-06-01T08:00:00.000Z',
      updatedAt: '2026-06-20T08:00:00.000Z',
      deletedAt: '2026-06-20T09:00:00.000Z',
    };
    const onlyOccRecurring: Task = {
      id: 'rec-occ-only',
      title: '仅实例专注重复任务',
      status: 'todo',
      isDailyPlan: false,
      timeSpent: 60,
      dateMode: 'recurring',
      startDate: '2026-06-01',
      recurringRule: { frequency: 'daily', interval: 1 },
      createdAt: '2026-06-01T08:00:00.000Z',
      updatedAt: '2026-06-20T08:00:00.000Z',
      deletedAt: '2026-06-20T09:00:00.000Z',
    };
    let tasks: Task[] = [deletedRecurring, onlyOccRecurring];
    const focusLogs = [
      {
        id: 'fl-direct',
        taskId: 'rec-focus',
        date: '2026-06-18',
        startTime: '09:00',
        endTime: '09:25',
        duration: 25,
        mode: 'countdown' as const,
      },
      {
        id: 'fl-occ',
        taskId: 'rec-focus:2026-06-19',
        date: '2026-06-19',
        startTime: '10:00',
        endTime: '10:50',
        duration: 50,
        mode: 'countdown' as const,
      },
      {
        id: 'fl-occ-only-deleted',
        taskId: 'rec-occ-only:2026-06-19',
        date: '2026-06-19',
        startTime: '11:00',
        endTime: '11:30',
        duration: 30,
        mode: 'countdown' as const,
        deletedAt: '2026-06-20T09:30:00.000Z',
      },
      {
        id: 'fl-occ-only-active',
        taskId: 'rec-occ-only:2026-06-20',
        date: '2026-06-20',
        startTime: '11:00',
        endTime: '11:30',
        duration: 30,
        mode: 'countdown' as const,
      },
    ];
    const commands = createTaskCommands({
      taskRepo: {
        readAll: async () => tasks,
        writeAll: async (next) => {
          tasks = next;
          return next;
        },
        findById: async (id) => tasks.find((t) => t.id === id),
      },
      appRepo: {
        readSnapshot: async () => ({
          tasks,
          focusLogs,
          progressRecords: [],
          settings: { schedule: { dayStartHour: 0 } },
        }),
        readCollection: async () => [],
      } as any,
    });

    const mixedRes = await commands.restoreDeletedTask('rec-focus', '2026-06-21T10:00:00.000Z');
    expect(mixedRes.changed).toBe(true);
    expect(mixedRes.task?.timeSpent).toBe(75);

    const occOnlyRes = await commands.restoreDeletedTask('rec-occ-only', '2026-06-21T10:05:00.000Z');
    expect(occOnlyRes.changed).toBe(true);
    expect(occOnlyRes.task?.timeSpent).toBe(30);
  });

  it('TM-20: updateTaskFields supports recurring occurrence IDs with explicit scene clearing and no-op detection', async () => {
    const recurringTask: Task = {
      id: 'rec-fields',
      title: '英语听力',
      status: 'todo',
      scene: 'study',
      quadrant: 'q2',
      isDailyPlan: false,
      timeSpent: 0,
      dateMode: 'recurring',
      startDate: '2026-06-01',
      recurringRule: { frequency: 'daily', interval: 1 },
      createdAt: '2026-06-01T08:00:00.000Z',
      updatedAt: '2026-06-01T08:00:00.000Z',
    };
    let occurrences: any[] = [];
    const writeCollection = vi.fn(async (key: string, value: unknown) => {
      if (key === 'taskOccurrences') occurrences = value as any[];
      return { tasks: [recurringTask], taskOccurrences: occurrences };
    });
    const commands = createTaskCommands({
      appRepo: {
        readSnapshot: async () => ({
          tasks: [recurringTask],
          taskOccurrences: occurrences,
          settings: { schedule: { startOfWeek: 1 } },
        }),
        readCollection: async (key: string) => (key === 'taskOccurrences' ? occurrences : []),
        writeCollection,
      } as any,
    });

    // Update title & status while omitting scene (preserves base scene)
    const firstRes = await commands.updateTaskFields(
      'rec-fields:2026-06-20',
      { title: '精听训练', status: 'in_review' },
      '2026-06-20T09:00:00.000Z',
    );
    expect(firstRes.changed).toBe(true);
    expect(firstRes.task?.title).toBe('精听训练');
    expect(firstRes.task?.status).toBe('in_review');
    expect(firstRes.task?.scene).toBe('study');

    // No-op update does not write
    writeCollection.mockClear();
    const noopRes = await commands.updateTaskFields(
      'rec-fields:2026-06-20',
      { title: '精听训练' },
      '2026-06-20T09:05:00.000Z',
    );
    expect(noopRes.changed).toBe(false);
    expect(writeCollection).not.toHaveBeenCalled();

    // Explicit scene: undefined clears scene via sceneOverride: null
    const clearRes = await commands.updateTaskFields(
      'rec-fields:2026-06-20',
      { scene: undefined },
      '2026-06-20T09:10:00.000Z',
    );
    expect(clearRes.changed).toBe(true);
    expect(clearRes.task?.scene).toBeUndefined();
    expect(occurrences[0].sceneOverride).toBeNull();
  });

  it('T06-02: soft-deletes orphaned taskOccurrences and clears stale recurringRule/projectMeta when switching modes or editing recurring schedule', async () => {
    let tasks: Task[] = [
      {
        id: 'rec-switch',
        title: '每周训练',
        status: 'todo',
        isDailyPlan: false,
        timeSpent: 0,
        dateMode: 'recurring',
        startDate: '2026-06-01',
        recurringRule: { frequency: 'weekly', interval: 1, byDay: [1, 3] },
        createdAt: '2026-06-01T08:00:00.000Z',
        updatedAt: '2026-06-01T08:00:00.000Z',
      },
    ];
    let taskOccurrences: any[] = [
      {
        id: 'rec-switch:2026-06-01',
        taskId: 'rec-switch',
        occurrenceDate: '2026-06-01', // Monday
        statusOverride: 'completed',
        createdAt: '2026-06-01T09:00:00.000Z',
        updatedAt: '2026-06-01T09:00:00.000Z',
      },
      {
        id: 'rec-switch:2026-06-03',
        taskId: 'rec-switch',
        occurrenceDate: '2026-06-03', // Wednesday (will stop matching when byDay becomes [1])
        statusOverride: 'skipped',
        createdAt: '2026-06-03T09:00:00.000Z',
        updatedAt: '2026-06-03T09:00:00.000Z',
      },
      {
        id: 'rec-switch:2026-06-10',
        taskId: 'rec-switch',
        occurrenceDate: '2026-06-10', // Wednesday, rescheduled to Friday -> preserved across schedule edit
        effectiveDate: '2026-06-12',
        createdAt: '2026-06-10T09:00:00.000Z',
        updatedAt: '2026-06-10T09:00:00.000Z',
      },
      {
        id: 'other-rec:2026-06-01',
        taskId: 'other-rec',
        occurrenceDate: '2026-06-01',
        statusOverride: 'completed',
        createdAt: '2026-06-01T09:00:00.000Z',
        updatedAt: '2026-06-01T09:00:00.000Z',
      },
    ];
    const commands = createTaskCommands({
      taskRepo: {
        readAll: async () => tasks,
        writeAll: async (next) => {
          tasks = next;
          return next;
        },
        findById: async (id) => tasks.find((t) => t.id === id),
      },
      appRepo: {
        readSnapshot: async () => ({
          tasks,
          taskOccurrences,
          settings: { schedule: { startOfWeek: 1 } },
        }),
        readCollection: async (key: string) => (key === 'taskOccurrences' ? taskOccurrences : []),
        writeCollection: async (key: string, value: unknown) => {
          if (key === 'taskOccurrences') taskOccurrences = value as any[];
          return { tasks, taskOccurrences };
        },
      } as any,
    });

    // 1. Editing recurring schedule (byDay [1,3] -> [1]) soft-deletes non-matching non-rescheduled occurrence only
    await commands.saveTask(
      {
        ...tasks[0],
        recurringRule: { frequency: 'weekly', interval: 1, byDay: [1] },
      },
      '2026-06-11T10:00:00.000Z',
    );
    expect(taskOccurrences.find((o) => o.id === 'rec-switch:2026-06-01')?.deletedAt).toBeUndefined();
    expect(taskOccurrences.find((o) => o.id === 'rec-switch:2026-06-03')?.deletedAt).toBe('2026-06-11T10:00:00.000Z');
    expect(taskOccurrences.find((o) => o.id === 'rec-switch:2026-06-10')?.deletedAt).toBeUndefined();
    expect(taskOccurrences.find((o) => o.id === 'other-rec:2026-06-01')?.deletedAt).toBeUndefined();

    // 2. Switching away from recurring -> single clears recurringRule & soft-deletes all remaining occurrences for rec-switch
    const switchedToSingle = await commands.saveTask(
      {
        ...tasks[0],
        dateMode: 'single',
        startDate: '2026-06-15',
        planDate: '2026-06-15',
        recurringRule: { frequency: 'weekly', interval: 1, byDay: [1] },
      },
      '2026-06-12T10:00:00.000Z',
    );
    expect(switchedToSingle.task.recurringRule).toBeUndefined();
    expect(taskOccurrences.find((o) => o.id === 'rec-switch:2026-06-01')?.deletedAt).toBe('2026-06-12T10:00:00.000Z');
    expect(taskOccurrences.find((o) => o.id === 'rec-switch:2026-06-10')?.deletedAt).toBe('2026-06-12T10:00:00.000Z');
    expect(taskOccurrences.find((o) => o.id === 'other-rec:2026-06-01')?.deletedAt).toBeUndefined();
  });

  it('T06-05: clears focusLogs.taskId and orphaned parentTaskId on permanent deletion and preserves manual timeSpent on restore', async () => {
    let tasks: Task[] = [
      {
        id: 'parent-del',
        title: '被彻底删除的父任务',
        status: 'todo',
        isDailyPlan: false,
        timeSpent: 0,
        createdAt: '2026-06-01T08:00:00.000Z',
        updatedAt: '2026-06-01T08:00:00.000Z',
        deletedAt: '2026-06-02T08:00:00.000Z',
      },
      {
        id: 'child-orphan',
        title: '遗留子任务',
        parentTaskId: 'parent-del',
        status: 'todo',
        isDailyPlan: false,
        timeSpent: 0,
        createdAt: '2026-06-01T08:00:00.000Z',
        updatedAt: '2026-06-01T08:00:00.000Z',
      },
      {
        id: 'todo:2026-06-01',
        title: '冒号保留任务',
        status: 'todo',
        isDailyPlan: false,
        timeSpent: 0,
        createdAt: '2026-06-01T08:00:00.000Z',
        updatedAt: '2026-06-01T08:00:00.000Z',
      },
      {
        id: 'manual-restore',
        title: '含手动时长的恢复任务',
        status: 'todo',
        isDailyPlan: false,
        timeSpent: 55,
        createdAt: '2026-06-01T08:00:00.000Z',
        updatedAt: '2026-06-03T08:00:00.000Z',
        deletedAt: '2026-06-03T09:00:00.000Z',
      },
    ];
    let focusLogs: any[] = [
      {
        id: 'fl-del-direct',
        taskId: 'parent-del',
        date: '2026-06-01',
        startTime: '09:00',
        endTime: '09:20',
        duration: 20,
        tag: '专注',
      },
      {
        id: 'fl-del-occ',
        taskId: 'parent-del:2026-06-02',
        date: '2026-06-02',
        startTime: '09:00',
        endTime: '09:15',
        duration: 15,
        tag: '专注',
      },
      {
        id: 'fl-colon-keep',
        taskId: 'todo:2026-06-01',
        date: '2026-06-01',
        startTime: '10:00',
        endTime: '10:20',
        duration: 20,
        tag: '专注',
      },
      {
        id: 'fl-manual-restore',
        taskId: 'manual-restore',
        date: '2026-06-02',
        startTime: '14:00',
        endTime: '14:30',
        duration: 30,
        tag: '专注',
        createdAt: '2026-06-02T14:30:00.000Z',
      },
    ];

    const commands = createTaskCommands({
      taskRepo: {
        readAll: async () => tasks,
        writeAll: async (next) => {
          tasks = next;
          return next;
        },
        findById: async (id) => tasks.find((t) => t.id === id),
      },
      appRepo: {
        readSnapshot: async () => ({
          tasks,
          focusLogs,
          progressRecords: [],
          taskOccurrences: [],
          courses: [],
          settings: { schedule: { dayStartHour: 0 } },
        }),
        readCollection: async (key: string) => {
          if (key === 'focusLogs') return focusLogs;
          return [];
        },
        writeCollection: async (key: string, value: unknown) => {
          if (key === 'focusLogs') focusLogs = value as any[];
          return { tasks, focusLogs };
        },
      } as any,
    });

    const restored = await commands.restoreDeletedTask('manual-restore', '2026-06-04T10:00:00.000Z');
    expect(restored.changed).toBe(true);
    expect(restored.task?.timeSpent).toBe(55);

    await commands.softDeleteTask('manual-restore', '2026-06-05T08:00:00.000Z');
    focusLogs = focusLogs.map((log) =>
      log.id === 'fl-manual-restore' ? { ...log, deletedAt: '2026-06-05T09:00:00.000Z' } : log,
    );
    const restoredAfterFocusDel = await commands.restoreDeletedTask('manual-restore', '2026-06-05T10:00:00.000Z');
    expect(restoredAfterFocusDel.changed).toBe(true);
    expect(restoredAfterFocusDel.task?.timeSpent).toBe(25);

    await commands.permanentlyDeleteTask('parent-del');
    expect(focusLogs.find((l) => l.id === 'fl-del-direct')).toMatchObject({ id: 'fl-del-direct', duration: 20 });
    expect(focusLogs.find((l) => l.id === 'fl-del-direct')?.taskId).toBeUndefined();
    expect(focusLogs.find((l) => l.id === 'fl-del-occ')?.taskId).toBeUndefined();
    expect(focusLogs.find((l) => l.id === 'fl-colon-keep')?.taskId).toBe('todo:2026-06-01');
    expect(tasks.find((t) => t.id === 'child-orphan')?.parentTaskId).toBeUndefined();
  });

  it('LM-007 & LM-009: reconciles count-project progress undone while trashed and rolls back tasks on fallback progressRecords write failure', async () => {
    let tasks: Task[] = [
      {
        id: 'proj-count-trash',
        title: '计次项目',
        status: 'todo',
        dateMode: 'progress',
        startDate: '2026-06-01',
        progressConfig: { type: 'count', total: 10, unit: '次', currentCount: 4 },
        projectMeta: { kind: 'continuous', status: 'in_progress' },
        isDailyPlan: false,
        timeSpent: 0,
        createdAt: '2026-06-01T00:00:00.000Z',
        updatedAt: '2026-06-05T08:00:00.000Z',
        deletedAt: '2026-06-05T08:00:00.000Z',
      },
    ];
    let progressRecords = [
      {
        id: 'pr-undone-while-trashed',
        taskId: 'proj-count-trash',
        date: '2026-06-05',
        unitType: 'count' as const,
        delta: 1,
        source: 'manual' as const,
        createdAt: '2026-06-05T07:59:00.000Z',
        deletedAt: '2026-06-05T08:01:00.000Z',
      },
    ];

    const commands = createTaskCommands({
      taskRepo: {
        readAll: async () => tasks,
        writeAll: async (next) => {
          tasks = next;
          return next;
        },
        findById: async (id) => tasks.find((t) => t.id === id),
      },
      appRepo: {
        readSnapshot: async () => ({
          tasks,
          focusLogs: [],
          progressRecords,
          settings: { schedule: { dayStartHour: 0 } },
        }),
        readCollection: async (key: string) => (key === 'progressRecords' ? progressRecords : []),
        writeCollection: async (key: string, value: unknown) => {
          if (key === 'progressRecords') progressRecords = value as typeof progressRecords;
          return { tasks, progressRecords };
        },
      } as any,
    });

    const res = await commands.restoreDeletedTask('proj-count-trash', '2026-06-05T08:05:00.000Z');
    expect(res.changed).toBe(true);
    expect(res.task?.progressConfig?.currentCount).toBe(3);

    // 降级分支写 progressRecords 失败时，tasks 自动回滚为删除态
    const dayTasks: Task[] = [
      {
        id: 'proj-day-rb',
        title: '按天回滚项目',
        status: 'todo',
        dateMode: 'progress',
        startDate: '2026-06-01',
        progressConfig: { type: 'count', total: 10, unit: '天', currentCount: 2 },
        isDailyPlan: false,
        timeSpent: 0,
        createdAt: '2026-06-01T00:00:00.000Z',
        updatedAt: '2026-06-05T08:00:00.000Z',
        deletedAt: '2026-06-05T08:00:00.000Z',
      },
    ];
    let rbTasks = dayTasks;
    const rbCommands = createTaskCommands({
      taskRepo: {
        readAll: async () => rbTasks,
        writeAll: async (next) => {
          rbTasks = next;
          return next;
        },
        findById: async (id) => rbTasks.find((t) => t.id === id),
      },
      appRepo: {
        readSnapshot: async () => ({
          tasks: rbTasks,
          focusLogs: [
            {
              id: 'fl-day-1',
              taskId: 'proj-day-rb',
              date: '2026-06-05',
              startTime: '09:00',
              endTime: '09:30',
              duration: 30,
              tag: '学习',
            },
          ],
          progressRecords: [],
          settings: { schedule: { dayStartHour: 0 } },
        }),
        readCollection: async (key: string) =>
          key === 'focusLogs'
            ? [
                {
                  id: 'fl-day-1',
                  taskId: 'proj-day-rb',
                  date: '2026-06-05',
                  startTime: '09:00',
                  endTime: '09:30',
                  duration: 30,
                  tag: '学习',
                },
              ]
            : [],
        writeCollection: async () => {
          throw new Error('disk full');
        },
      } as any,
    });
    await expect(rbCommands.restoreDeletedTask('proj-day-rb', '2026-06-05T09:00:00.000Z')).rejects.toThrow('disk full');
    expect(rbTasks[0]?.deletedAt).toBe('2026-06-05T08:00:00.000Z');
  });

  it('LM-054 & LM-059: refuses to revive skipped recurring occurrences in saveTask and sanitizes unsafe/overlong task titles', async () => {
    const baseRecurring: Task = {
      id: 'rec-skip-1',
      title: '每日晨读',
      status: 'todo',
      isDailyPlan: false,
      timeSpent: 0,
      dateMode: 'recurring',
      startDate: '2026-05-01',
      recurringRule: { frequency: 'daily', interval: 1 },
      createdAt: '2026-05-01T08:00:00.000Z',
      updatedAt: '2026-05-01T08:00:00.000Z',
    };
    let tasksState: Task[] = [baseRecurring];
    let occurrencesState: any[] = [
      {
        id: 'rec-skip-1:2026-05-10',
        taskId: 'rec-skip-1',
        occurrenceDate: '2026-05-10',
        statusOverride: 'skipped',
        createdAt: '2026-05-10T08:00:00.000Z',
        updatedAt: '2026-05-10T08:00:00.000Z',
      },
    ];
    const commands = createTaskCommands({
      taskRepo: {
        readAll: async () => tasksState,
        writeAll: async (next) => {
          tasksState = next;
          return next;
        },
        findById: async (id) => tasksState.find((t) => t.id === id),
      },
      appRepo: {
        readSnapshot: async () => ({
          tasks: tasksState,
          taskOccurrences: occurrencesState,
          settings: { schedule: { startOfWeek: 1 } },
        }),
        readCollection: async (key: string) => (key === 'taskOccurrences' ? occurrencesState : tasksState),
        writeCollection: async (key: string, value: any) => {
          if (key === 'taskOccurrences') occurrencesState = value;
          if (key === 'tasks') tasksState = value;
        },
      } as any,
    });

    const saveSkippedResult = await commands.saveTask({
      ...baseRecurring,
      id: 'rec-skip-1:2026-05-10',
      title: '试图覆盖已跳过日程',
      status: 'todo',
      dateMode: 'single',
      planDate: '2026-05-10',
      occurrenceMeta: {
        source: 'resolved-recurring-occurrence',
        taskId: 'rec-skip-1',
        occurrenceDate: '2026-05-10',
        effectiveDate: '2026-05-10',
      },
    });
    expect(saveSkippedResult.changed).toBe(false);
    expect(occurrencesState[0]?.statusOverride).toBe('skipped');

    const unsafeTitle = `前\u0000\u202E\n${'字'.repeat(250)}`;
    const saved = await commands.saveTask({
      id: 'task-sanitize-lm059',
      title: unsafeTitle,
      status: 'todo',
      isDailyPlan: false,
      timeSpent: 0,
      dateMode: 'single',
      planDate: '2026-05-10',
      createdAt: '2026-05-10T08:00:00.000Z',
      updatedAt: '2026-05-10T08:00:00.000Z',
    });
    expect(Array.from(saved.task.title).some((ch) => {
      const code = ch.codePointAt(0) ?? 0;
      return code <= 0x1f || code === 0x202e;
    })).toBe(false);
    expect(Array.from(saved.task.title).length).toBe(200);
  });

  it('TM-12, TM-15 & TM-41: anchors completed history on rule change, clears stale single endDate, and keeps day count on restore', async () => {
    let tasks: Task[] = [
      {
        id: 'rec-history',
        title: '每周复习',
        status: 'todo',
        isDailyPlan: false,
        timeSpent: 0,
        dateMode: 'recurring',
        startDate: '2026-06-01',
        recurringRule: { frequency: 'weekly', interval: 1, byDay: [1, 3] },
        createdAt: '2026-06-01T08:00:00.000Z',
        updatedAt: '2026-06-01T08:00:00.000Z',
      },
      {
        id: 'day-deleted',
        title: '已删除天数项目',
        status: 'todo',
        isDailyPlan: false,
        timeSpent: 0,
        dateMode: 'progress',
        startDate: '2026-04-01',
        progressConfig: { type: 'count', total: 10, unit: '天', currentCount: 2 },
        projectMeta: { kind: 'continuous', status: 'in_progress' },
        createdAt: '2026-04-01T00:00:00.000Z',
        updatedAt: '2026-04-02T01:00:00.000Z',
        deletedAt: '2026-04-02T01:05:00.000Z',
      },
      {
        id: 'single-stale-end',
        title: '单日残留结束日',
        status: 'todo',
        isDailyPlan: false,
        timeSpent: 0,
        dateMode: 'single',
        startDate: '2026-06-10',
        planDate: '2026-06-10',
        endDate: '2026-06-15',
        createdAt: '2026-06-01T08:00:00.000Z',
        updatedAt: '2026-06-01T08:00:00.000Z',
      },
    ];
    let occurrences: any[] = [
      {
        id: 'rec-history:2026-06-03',
        taskId: 'rec-history',
        occurrenceDate: '2026-06-03',
        statusOverride: 'completed',
        createdAt: '2026-06-03T09:00:00.000Z',
        updatedAt: '2026-06-03T09:00:00.000Z',
      },
      {
        id: 'rec-history:2026-06-10',
        taskId: 'rec-history',
        occurrenceDate: '2026-06-10',
        effectiveDate: '2026-06-20',
        statusOverride: 'todo',
        createdAt: '2026-06-10T09:00:00.000Z',
        updatedAt: '2026-06-10T09:00:00.000Z',
      },
    ];
    const commands = createTaskCommands({
      taskRepo: {
        readAll: async () => tasks,
        writeAll: async (next) => {
          tasks = next;
          return next;
        },
        findById: async (id) => tasks.find((t) => t.id === id),
      },
      appRepo: {
        readSnapshot: async () => ({
          tasks,
          taskOccurrences: occurrences,
          focusLogs: [],
          progressRecords: [],
          courses: [],
          settings: { schedule: { startOfWeek: 1, dayStartHour: 4 } },
        }),
        readCollection: async (key: string) => (key === 'taskOccurrences' ? occurrences : []),
        writeCollection: async (key: string, value: unknown) => {
          if (key === 'taskOccurrences') occurrences = value as any[];
          return { tasks, taskOccurrences: occurrences };
        },
      } as any,
    });

    await commands.saveTask(
      {
        ...tasks[0],
        recurringRule: { frequency: 'weekly', interval: 1, byDay: [1], until: '2026-06-15' },
      },
      '2026-06-11T10:00:00.000Z',
    );
    expect(occurrences.find((o) => o.id === 'rec-history:2026-06-03')?.deletedAt).toBeUndefined();
    expect(occurrences.find((o) => o.id === 'rec-history:2026-06-03')?.effectiveDate).toBe('2026-06-03');
    expect(occurrences.find((o) => o.id === 'rec-history:2026-06-10')?.deletedAt).toBe('2026-06-11T10:00:00.000Z');

    const earlyAm = new Date(2026, 3, 2, 1, 30, 0).toISOString();
    const restored = await commands.restoreDeletedTask('day-deleted', earlyAm);
    expect(restored.task?.progressConfig?.currentCount).toBe(2);

    const savedSingle = await commands.saveTask(tasks[2], '2026-06-11T10:00:00.000Z');
    expect(savedSingle.task.endDate).toBeUndefined();
    tasks[2] = { ...tasks[2], endDate: '2026-06-18' };
    const patchedSingle = await commands.setTaskPlanDate('single-stale-end', '2026-06-12', '2026-06-11T10:01:00.000Z');
    expect(patchedSingle.task?.endDate).toBeUndefined();
    tasks[2] = { ...tasks[2], endDate: '2026-06-19' };
    const updatedSingle = await commands.updateTaskFields('single-stale-end', { planDate: '2026-06-13' }, '2026-06-11T10:02:00.000Z');
    expect(updatedSingle.task?.endDate).toBeUndefined();
  });

  it('sanitizes recurring occurrence titleOverride in patchTask so whitespace-only titles fall back to template title', async () => {
    const recurringTask: Task = {
      id: 'rec-title-sanitize',
      title: '每日英语精读',
      status: 'todo',
      isDailyPlan: false,
      timeSpent: 0,
      dateMode: 'recurring',
      startDate: '2026-06-01',
      recurringRule: { frequency: 'daily', interval: 1 },
      createdAt: '2026-06-01T08:00:00.000Z',
      updatedAt: '2026-06-01T08:00:00.000Z',
    };
    let occurrences: Array<{
      id: string;
      taskId: string;
      occurrenceDate: string;
      titleOverride?: string;
      createdAt: string;
      updatedAt: string;
    }> = [];
    const commands = createTaskCommands({
      appRepo: {
        readSnapshot: async () => ({
          tasks: [recurringTask],
          taskOccurrences: occurrences,
          settings: { schedule: { startOfWeek: 1 } },
        }),
        readCollection: async (key: string) => (key === 'taskOccurrences' ? occurrences : []),
        writeCollection: async (key: string, value: unknown) => {
          if (key === 'taskOccurrences') occurrences = value as typeof occurrences;
          return { tasks: [recurringTask], taskOccurrences: occurrences };
        },
      } as any,
    });

    const blankRes = await commands.patchTask(
      'rec-title-sanitize:2026-06-10',
      (latest) => ({ ...latest, title: '   \n\t  ' }),
      '2026-06-10T09:00:00.000Z',
    );
    expect(blankRes.changed).toBe(true);
    expect(blankRes.task?.title).toBe('每日英语精读');
    expect(occurrences[0]?.titleOverride).toBeUndefined();

    const noisyRes = await commands.patchTask(
      'rec-title-sanitize:2026-06-11',
      (latest) => ({ ...latest, title: '  精读\n第 5 篇  ' }),
      '2026-06-11T09:00:00.000Z',
    );
    expect(noisyRes.changed).toBe(true);
    expect(noisyRes.task?.title).toBe('精读第 5 篇');
    expect(occurrences.find((o) => o.id === 'rec-title-sanitize:2026-06-11')?.titleOverride).toBe('精读第 5 篇');
  });

  it('rejects rescheduling uncompleted recurring occurrences past until, ignores archived recurring templates, and blocks direct status writes on project tasks', async () => {
    const boundedRec: Task = {
      id: 'rec-until',
      title: '有截止日的重复任务',
      status: 'todo',
      isDailyPlan: false,
      timeSpent: 0,
      dateMode: 'recurring',
      startDate: '2026-06-01',
      recurringRule: { frequency: 'daily', interval: 1, until: '2026-06-10' },
      createdAt: '2026-06-01T08:00:00.000Z',
      updatedAt: '2026-06-01T08:00:00.000Z',
    };
    const archivedRec: Task = {
      id: 'rec-archived',
      title: '已归档重复任务',
      status: 'todo',
      isDailyPlan: false,
      timeSpent: 0,
      archived: true,
      dateMode: 'recurring',
      startDate: '2026-06-01',
      recurringRule: { frequency: 'daily', interval: 1 },
      createdAt: '2026-06-01T08:00:00.000Z',
      updatedAt: '2026-06-01T08:00:00.000Z',
    };
    const projectTask: Task = {
      id: 'proj-status-guard',
      title: '项目状态隔离',
      status: 'todo',
      isDailyPlan: false,
      timeSpent: 0,
      dateMode: 'progress',
      startDate: '2026-06-01',
      progressConfig: { type: 'count', total: 10, unit: '次', currentCount: 2 },
      projectMeta: { kind: 'continuous', status: 'in_progress', manualStatus: null },
      createdAt: '2026-06-01T08:00:00.000Z',
      updatedAt: '2026-06-01T08:00:00.000Z',
    };
    let tasks: Task[] = [boundedRec, archivedRec, projectTask];
    let occurrences: any[] = [];
    const commands = createTaskCommands({
      taskRepo: {
        readAll: async () => tasks,
        writeAll: async (next) => {
          tasks = next;
          return next;
        },
        findById: async (id) => tasks.find((item) => item.id === id),
      },
      appRepo: {
        readSnapshot: async () => ({
          tasks,
          taskOccurrences: occurrences,
          settings: { schedule: { startOfWeek: 1 } },
        }),
        readCollection: async (key: string) => (key === 'taskOccurrences' ? occurrences : []),
        writeCollection: async (key: string, value: unknown) => {
          if (key === 'taskOccurrences') occurrences = value as any[];
          return { tasks, taskOccurrences: occurrences };
        },
      } as any,
    });

    await expect(
      commands.setTaskPlanDate('rec-until:2026-06-09', '2026-06-12', '2026-06-09T08:00:00.000Z'),
    ).rejects.toThrow('重复日程不能调整到截止日期（2026-06-10）之后');
    await expect(
      commands.patchTask(
        'rec-until:2026-06-09',
        (latest) => ({ ...latest, planDate: '2026-06-12', startDate: '2026-06-12' }),
        '2026-06-09T08:00:00.000Z',
      ),
    ).rejects.toThrow('重复日程不能调整到截止日期（2026-06-10）之后');
    await expect(
      commands.saveTask(
        {
          ...boundedRec,
          id: 'rec-until:2026-06-09',
          dateMode: 'single',
          planDate: '2026-06-12',
          startDate: '2026-06-12',
          recurringRule: undefined,
          occurrenceMeta: {
            taskId: 'rec-until',
            occurrenceDate: '2026-06-09',
            effectiveDate: '2026-06-12',
            source: 'resolved-recurring-occurrence',
          },
        },
        '2026-06-09T08:00:00.000Z',
      ),
    ).rejects.toThrow('重复日程不能调整到截止日期（2026-06-10）之后');

    const archivedRes = await commands.setTaskCompleted('rec-archived:2026-06-09', true, '2026-06-09T08:00:00.000Z');
    expect(archivedRes.changed).toBe(false);

    const completeProj = await commands.setTaskCompleted('proj-status-guard', true, '2026-06-09T08:00:00.000Z');
    expect(completeProj.changed).toBe(false);
    expect(tasks.find((t) => t.id === 'proj-status-guard')?.status).toBe('todo');

    const patchProjStatus = await commands.updateTaskFields(
      'proj-status-guard',
      { status: 'completed', title: '项目新标题' },
      '2026-06-09T08:00:00.000Z',
    );
    expect(patchProjStatus.changed).toBe(true);
    expect(patchProjStatus.task?.title).toBe('项目新标题');
    expect(patchProjStatus.task?.status).toBe('todo');
  });

  it('R4: preserves anchored completed recurring occurrences on edits, blocks uncompleting past until, cleans up past incomplete occurrences on shortened until, and cascades progressRecords cleanup on project conversion', async () => {
    const recBase: Task = {
      id: 'rec-anchor',
      title: '每周例会',
      status: 'todo',
      isDailyPlan: false,
      timeSpent: 0,
      dateMode: 'recurring',
      startDate: '2026-06-01',
      planDate: '2026-06-01',
      recurringRule: { frequency: 'weekly', interval: 1, byDay: [1, 5], until: '2026-06-10' },
      createdAt: '2026-06-01T08:00:00.000Z',
      updatedAt: '2026-06-01T08:00:00.000Z',
    };
    const projectTask: Task = {
      id: 'proj-convert',
      title: '阅读计划',
      status: 'todo',
      isDailyPlan: false,
      timeSpent: 0,
      dateMode: 'progress',
      startDate: '2026-06-01',
      progressConfig: { type: 'count', total: 10, unit: '章', currentCount: 3 },
      projectMeta: { kind: 'continuous', status: 'in_progress', manualStatus: null },
      createdAt: '2026-06-01T08:00:00.000Z',
      updatedAt: '2026-06-01T08:00:00.000Z',
    };
    let tasks: Task[] = [recBase, projectTask];
    let occurrences: any[] = [
      // Completed historical occurrence on Wed (2026-06-03) anchored after byDay changed from [3] to [1, 5]
      {
        id: 'rec-anchor:2026-06-03',
        taskId: 'rec-anchor',
        occurrenceDate: '2026-06-03',
        effectiveDate: '2026-06-03',
        statusOverride: 'completed',
        createdAt: '2026-06-03T08:00:00.000Z',
        updatedAt: '2026-06-03T09:00:00.000Z',
      },
      // Completed historical occurrence after until (2026-06-12 > 2026-06-10)
      {
        id: 'rec-anchor:2026-06-12',
        taskId: 'rec-anchor',
        occurrenceDate: '2026-06-12',
        effectiveDate: '2026-06-12',
        statusOverride: 'completed',
        createdAt: '2026-06-12T08:00:00.000Z',
        updatedAt: '2026-06-12T09:00:00.000Z',
      },
      // Past incomplete rescheduled occurrence that exceeds shortened until (2026-06-09 > 2026-06-06 while now is 2026-06-15)
      {
        id: 'rec-anchor:2026-06-05',
        taskId: 'rec-anchor',
        occurrenceDate: '2026-06-05',
        effectiveDate: '2026-06-09',
        statusOverride: 'todo',
        createdAt: '2026-06-05T08:00:00.000Z',
        updatedAt: '2026-06-05T09:00:00.000Z',
      },
    ];
    let progressRecords: any[] = [
      {
        id: 'pr-1',
        taskId: 'proj-convert',
        date: '2026-06-02',
        unitType: 'count',
        delta: 3,
        createdAt: '2026-06-02T08:00:00.000Z',
      },
    ];

    const commands = createTaskCommands({
      taskRepo: {
        readAll: async () => tasks,
        writeAll: async (next) => {
          tasks = next;
          return next;
        },
        findById: async (id) => tasks.find((item) => item.id === id),
      },
      appRepo: {
        readSnapshot: async () => ({
          tasks,
          taskOccurrences: occurrences,
          progressRecords,
          settings: { schedule: { startOfWeek: 1, dayStartHour: 0 } },
        }),
        readCollection: async (key: string) => {
          if (key === 'taskOccurrences') return occurrences;
          if (key === 'progressRecords') return progressRecords;
          return [];
        },
        writeCollection: async (key: string, value: unknown) => {
          if (key === 'taskOccurrences') occurrences = value as any[];
          if (key === 'progressRecords') progressRecords = value as any[];
          return { tasks, taskOccurrences: occurrences, progressRecords };
        },
      } as any,
    });

    // 1. Editing title on anchored completed occurrence keeps effectiveDate='2026-06-03' so it does not vanish
    const editedAnchored = await commands.updateTaskFields(
      'rec-anchor:2026-06-03',
      { title: '每周例会（已完成修订）' },
      '2026-06-15T08:00:00.000Z',
    );
    expect(editedAnchored.changed).toBe(true);
    expect(occurrences.find((r) => r.id === 'rec-anchor:2026-06-03')?.effectiveDate).toBe('2026-06-03');
    expect(editedAnchored.task?.title).toBe('每周例会（已完成修订）');

    // 2. Uncompleting a completed occurrence past until is rejected cleanly across setTaskCompleted & patchTask
    await expect(
      commands.setTaskCompleted('rec-anchor:2026-06-12', false, '2026-06-15T08:01:00.000Z'),
    ).rejects.toThrow('重复日程不能调整到截止日期（2026-06-10）之后');
    await expect(
      commands.patchTask(
        'rec-anchor:2026-06-12',
        (latest) => ({ ...latest, status: 'todo' }),
        '2026-06-15T08:02:00.000Z',
      ),
    ).rejects.toThrow('重复日程不能调整到截止日期（2026-06-10）之后');

    // 3. Shortening until to 2026-06-06 soft-deletes past incomplete occurrence (2026-06-09) while keeping completed (2026-06-12)
    await commands.saveTask(
      {
        ...recBase,
        recurringRule: { frequency: 'weekly', interval: 1, byDay: [1, 5], until: '2026-06-06' },
      },
      '2026-06-15T08:05:00.000Z',
    );
    expect(occurrences.find((r) => r.id === 'rec-anchor:2026-06-05')?.deletedAt).toBe('2026-06-15T08:05:00.000Z');
    expect(occurrences.find((r) => r.id === 'rec-anchor:2026-06-12')?.deletedAt).toBeUndefined();

    // 4. Converting project task back to normal single task soft-deletes orphaned progressRecords
    await commands.saveTask(
      {
        ...projectTask,
        dateMode: 'single',
        planDate: '2026-06-15',
        startDate: '2026-06-15',
        progressConfig: undefined,
        projectMeta: undefined,
      },
      '2026-06-15T08:10:00.000Z',
    );
    expect(progressRecords[0].deletedAt).toBe('2026-06-15T08:10:00.000Z');
  });

  it('keeps anchored effectiveDate when moving a rescheduled occurrence back to its non-matching occurrenceDate, and prevents saveTask from resurrecting stale recurring occurrences', async () => {
    const rec1: Task = {
      id: 't1',
      title: '周例会',
      status: 'todo',
      dateMode: 'recurring',
      startDate: '2026-05-04',
      recurringRule: { frequency: 'weekly', interval: 1, byDay: [3] }, // changed from Monday(1) to Wednesday(3)
      isDailyPlan: false,
      timeSpent: 0,
      createdAt: '2026-05-01T00:00:00.000Z',
      updatedAt: '2026-05-06T00:00:00.000Z',
    };
    const rec2: Task = {
      id: 't2',
      title: '周报同步',
      status: 'todo',
      dateMode: 'recurring',
      startDate: '2026-05-04',
      recurringRule: { frequency: 'weekly', interval: 1, byDay: [3] }, // changed from Monday(1) to Wednesday(3)
      isDailyPlan: false,
      timeSpent: 0,
      createdAt: '2026-05-01T00:00:00.000Z',
      updatedAt: '2026-05-06T00:00:00.000Z',
    };

    let tasks: Task[] = [rec1, rec2];
    let occurrences: any[] = [
      // t1:2026-05-04 was rescheduled to 2026-05-05 before template changed to Wednesday(3)
      {
        id: 't1:2026-05-04',
        taskId: 't1',
        occurrenceDate: '2026-05-04',
        effectiveDate: '2026-05-05',
        statusOverride: 'completed',
        createdAt: '2026-05-04T08:00:00.000Z',
        updatedAt: '2026-05-05T08:00:00.000Z',
      },
    ];

    const commands = createTaskCommands({
      taskRepo: {
        readAll: async () => tasks,
        writeAll: async (next) => {
          tasks = next;
          return next;
        },
        findById: async (id) => tasks.find((item) => item.id === id),
      },
      appRepo: {
        readSnapshot: async () => ({
          tasks,
          taskOccurrences: occurrences,
          progressRecords: [],
          settings: { schedule: { startOfWeek: 1, dayStartHour: 0 } },
        }),
        readCollection: async (key: string) => (key === 'taskOccurrences' ? occurrences : []),
        writeCollection: async (key: string, value: unknown) => {
          if (key === 'taskOccurrences') occurrences = value as any[];
          return { tasks, taskOccurrences: occurrences };
        },
      } as any,
    });

    // 1. Moving t1:2026-05-04 back to '2026-05-04' must keep effectiveDate='2026-05-04' so it stays resolvable
    const movedBack = await commands.setTaskPlanDate('t1:2026-05-04', '2026-05-04', '2026-05-07T09:00:00.000Z');
    expect(movedBack.changed).toBe(true);
    expect(occurrences.find((r) => r.id === 't1:2026-05-04')?.effectiveDate).toBe('2026-05-04');
    expect(movedBack.task?.planDate).toBe('2026-05-04');

    // Also verify saveTask preserves effectiveDate='2026-05-04' on subsequent edit
    const savedBack = await commands.saveTask(
      {
        ...movedBack.task!,
        title: '周例会（移回周一）',
        planDate: '2026-05-04',
      },
      '2026-05-07T09:05:00.000Z',
    );
    expect(savedBack.changed).not.toBe(false);
    expect(occurrences.find((r) => r.id === 't1:2026-05-04')?.effectiveDate).toBe('2026-05-04');
    expect(savedBack.task.title).toBe('周例会（移回周一）');

    // 2. saveTask on stale recurring occurrence t2:2026-05-04 (template no longer matches Monday & no existing record)
    //    must return changed: false and NOT write a ghost TaskOccurrenceRecord
    const staleOccurrenceTask: Task = {
      ...rec2,
      id: 't2:2026-05-04',
      planDate: '2026-05-06',
      status: 'completed',
      occurrenceMeta: {
        source: 'resolved-recurring-occurrence',
        taskId: 't2',
        occurrenceDate: '2026-05-04',
        effectiveDate: '2026-05-04',
      },
    };
    const staleRes = await commands.saveTask(staleOccurrenceTask, '2026-05-07T09:10:00.000Z');
    expect(staleRes).toEqual({
      task: staleOccurrenceTask,
      tasks,
      created: false,
      changed: false,
    });
    expect(occurrences.some((r) => r.id === 't2:2026-05-04')).toBe(false);
  });
});
