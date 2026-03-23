import type { Task } from '../types';
import { taskRepository, type TaskRepository } from '../repositories/taskRepository';

export interface SetTaskCompletedResult {
  changed: boolean;
  task?: Task;
}

export interface SaveTaskResult {
  task: Task;
  tasks: Task[];
  created: boolean;
}

export interface SaveTasksResult {
  tasks: Task[];
  savedTasks: Task[];
}

export interface SoftDeleteTaskResult extends SetTaskCompletedResult {
  tasks?: Task[];
}

export interface TaskCommands {
  setTaskCompleted: (taskId: string, completed: boolean, nowIso?: string) => Promise<SetTaskCompletedResult>;
  completeTask: (taskId: string, nowIso?: string) => Promise<SetTaskCompletedResult>;
  uncompleteTask: (taskId: string, nowIso?: string) => Promise<SetTaskCompletedResult>;
  saveTask: (task: Task, nowIso?: string) => Promise<SaveTaskResult>;
  saveTasks: (tasks: Task[], nowIso?: string) => Promise<SaveTasksResult>;
  softDeleteTask: (taskId: string, nowIso?: string) => Promise<SoftDeleteTaskResult>;
}

export const createTaskCommands = (
  deps: { taskRepo?: TaskRepository } = {},
): TaskCommands => {
  const taskRepo = deps.taskRepo ?? taskRepository;

  const normalizeTaskForSave = (
    task: Task,
    nowIso: string,
    existingTask?: Task,
  ): Task => {
    const normalizedTask: Task = {
      ...(existingTask ?? {}),
      ...task,
      createdAt: task.createdAt ?? existingTask?.createdAt ?? nowIso,
      updatedAt: nowIso,
    };

    if (task.deletedAt !== undefined) {
      normalizedTask.deletedAt = task.deletedAt;
    } else if (existingTask?.deletedAt !== undefined) {
      normalizedTask.deletedAt = existingTask.deletedAt;
    }

    return normalizedTask;
  };

  const setTaskCompleted = async (
    taskId: string,
    completed: boolean,
    nowIso = new Date().toISOString(),
  ): Promise<SetTaskCompletedResult> => {
    const tasks = await taskRepo.readAll();
    let changed = false;
    let updatedTask: Task | undefined;

    const nextTasks = tasks.map((task) => {
      if (task.id !== taskId || task.deletedAt) {
        return task;
      }

      const nextStatus = completed ? 'completed' : 'todo';
      const needsUpdate = task.status !== nextStatus;
      if (!needsUpdate) {
        updatedTask = task;
        return task;
      }

      changed = true;
      updatedTask = {
        ...task,
        status: nextStatus,
        updatedAt: nowIso,
      };
      return updatedTask;
    });

    if (changed) {
      await taskRepo.writeAll(nextTasks);
    }

    return {
      changed,
      task: updatedTask,
    };
  };

  const saveTask = async (
    task: Task,
    nowIso = new Date().toISOString(),
  ): Promise<SaveTaskResult> => {
    const tasks = await taskRepo.readAll();
    const existingTask = tasks.find((item) => item.id === task.id);
    const normalizedTask = normalizeTaskForSave(task, nowIso, existingTask);
    const created = !existingTask;
    const nextTasks = existingTask
      ? tasks.map((item) => (item.id === normalizedTask.id ? normalizedTask : item))
      : [...tasks, normalizedTask];

    await taskRepo.writeAll(nextTasks);

    return {
      task: normalizedTask,
      tasks: nextTasks,
      created,
    };
  };

  const saveTasks = async (
    tasksToSave: Task[],
    nowIso = new Date().toISOString(),
  ): Promise<SaveTasksResult> => {
    const existingTasks = await taskRepo.readAll();
    const nextTasks = [...existingTasks];
    const savedTasks: Task[] = [];

    tasksToSave.forEach((task) => {
      const existingIndex = nextTasks.findIndex((item) => item.id === task.id);
      const existingTask = existingIndex >= 0 ? nextTasks[existingIndex] : undefined;
      const normalizedTask = normalizeTaskForSave(task, nowIso, existingTask);
      savedTasks.push(normalizedTask);

      if (existingIndex >= 0) {
        nextTasks[existingIndex] = normalizedTask;
        return;
      }

      nextTasks.push(normalizedTask);
    });

    await taskRepo.writeAll(nextTasks);

    return {
      tasks: nextTasks,
      savedTasks,
    };
  };

  const softDeleteTask = async (
    taskId: string,
    nowIso = new Date().toISOString(),
  ): Promise<SoftDeleteTaskResult> => {
    const tasks = await taskRepo.readAll();
    let changed = false;
    let updatedTask: Task | undefined;

    const nextTasks = tasks.map((task) => {
      if (task.id !== taskId) {
        return task;
      }

      updatedTask = task.deletedAt
        ? task
        : {
            ...task,
            updatedAt: nowIso,
            deletedAt: nowIso,
          };

      changed = !task.deletedAt;
      return updatedTask;
    });

    if (changed) {
      await taskRepo.writeAll(nextTasks);
    }

    return {
      changed,
      task: updatedTask,
      tasks: changed ? nextTasks : tasks,
    };
  };

  return {
    setTaskCompleted,
    completeTask: (taskId, nowIso) => setTaskCompleted(taskId, true, nowIso),
    uncompleteTask: (taskId, nowIso) => setTaskCompleted(taskId, false, nowIso),
    saveTask,
    saveTasks,
    softDeleteTask,
  };
};

const defaultTaskCommands = createTaskCommands();

export const setTaskCompleted = defaultTaskCommands.setTaskCompleted;
export const completeTask = defaultTaskCommands.completeTask;
export const uncompleteTask = defaultTaskCommands.uncompleteTask;
export const saveTask = defaultTaskCommands.saveTask;
export const saveTasks = defaultTaskCommands.saveTasks;
export const softDeleteTask = defaultTaskCommands.softDeleteTask;
