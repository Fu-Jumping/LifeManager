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
    const writeCollection = vi.fn(async (_key, value) => value);
    const commands = createTaskCommands({
      taskRepo: {
        readAll: async () => [recurringTask],
        writeAll: async (tasks) => tasks,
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
    const writeCollection = vi.fn(async (_key, value) => value);
    const commands = createTaskCommands({
      taskRepo: {
        readAll: async () => [recurringTask],
        writeAll: async (tasks) => tasks,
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
    const writeCollection = vi.fn(async (_key, value) => value);
    const commands = createTaskCommands({
      taskRepo: {
        readAll: async () => [recurringTask],
        writeAll: async (tasks) => tasks,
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
    const writeCollection = vi.fn(async (_key, value) => value);
    const commands = createTaskCommands({
      taskRepo: {
        readAll: async () => [recurringTask],
        writeAll: async (tasks) => tasks,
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
        writeAll: async (tasks) => tasks,
        findById: async () => undefined,
      },
      appRepo: {
        readSnapshot: async () => ({
          tasks: [recurringTask],
          taskOccurrences,
        }),
        readCollection: async () => taskOccurrences,
        writeCollection: async (_key, value) => {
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
});
