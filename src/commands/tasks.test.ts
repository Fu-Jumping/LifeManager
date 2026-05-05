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
        updatedAt: '2026-03-23T10:00:00.000Z',
      },
    ]);
    expect(result.changed).toBe(true);
    expect(result.task).toEqual({
      ...existingTask,
      planDate: '2026-03-24',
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
});
