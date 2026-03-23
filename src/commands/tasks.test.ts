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
});
