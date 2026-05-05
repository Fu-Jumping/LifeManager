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

export interface UpdateTaskFieldsPatch {
  title?: string;
  description?: string;
  planDate?: string;
  estimatedTime?: number;
  scene?: Task['scene'];
  quadrant?: Task['quadrant'];
  status?: Task['status'];
}

export interface SoftDeleteTaskResult extends SetTaskCompletedResult {
  tasks?: Task[];
}

export interface UpdateTaskResult extends SetTaskCompletedResult {
  tasks?: Task[];
}

export interface DeleteTasksResult {
  changed: boolean;
  tasks: Task[];
  removedCount?: number;
}

export interface TaskCommands {
  setTaskCompleted: (taskId: string, completed: boolean, nowIso?: string) => Promise<SetTaskCompletedResult>;
  completeTask: (taskId: string, nowIso?: string) => Promise<SetTaskCompletedResult>;
  uncompleteTask: (taskId: string, nowIso?: string) => Promise<SetTaskCompletedResult>;
  saveTask: (task: Task, nowIso?: string) => Promise<SaveTaskResult>;
  saveTasks: (tasks: Task[], nowIso?: string) => Promise<SaveTasksResult>;
  updateTaskFields: (
    taskId: string,
    patch: UpdateTaskFieldsPatch,
    nowIso?: string,
  ) => Promise<UpdateTaskResult>;
  softDeleteTask: (taskId: string, nowIso?: string) => Promise<SoftDeleteTaskResult>;
  setTaskPlanDate: (taskId: string, planDate?: string, nowIso?: string) => Promise<UpdateTaskResult>;
  restoreDeletedTask: (taskId: string, nowIso?: string) => Promise<UpdateTaskResult>;
  permanentlyDeleteTask: (taskId: string) => Promise<DeleteTasksResult>;
  clearDeletedTasks: () => Promise<DeleteTasksResult>;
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

  const updateTaskFields = async (
    taskId: string,
    patch: UpdateTaskFieldsPatch,
    nowIso = new Date().toISOString(),
  ): Promise<UpdateTaskResult> => {
    const existingTask = await taskRepo.findById(taskId);

    if (!existingTask || existingTask.deletedAt) {
      return {
        changed: false,
        task: undefined,
        tasks: await taskRepo.readAll(),
      };
    }

    const nextPlanDate = patch.planDate ?? existingTask.planDate;
    const nextTask: Task = {
      ...existingTask,
      title: patch.title ?? existingTask.title,
      description: patch.description ?? existingTask.description,
      planDate: nextPlanDate,
      estimatedTime: patch.estimatedTime ?? existingTask.estimatedTime,
      scene: patch.scene ?? existingTask.scene,
      quadrant: patch.quadrant ?? existingTask.quadrant,
      status: patch.status ?? existingTask.status,
      ...(patch.planDate !== undefined && (existingTask.dateMode === undefined || existingTask.dateMode === 'single')
        ? { startDate: patch.planDate }
        : {}),
    };

    const changed = (
      nextTask.title !== existingTask.title
      || nextTask.description !== existingTask.description
      || nextTask.planDate !== existingTask.planDate
      || nextTask.estimatedTime !== existingTask.estimatedTime
      || nextTask.scene !== existingTask.scene
      || nextTask.quadrant !== existingTask.quadrant
      || nextTask.status !== existingTask.status
      || nextTask.startDate !== existingTask.startDate
    );

    if (!changed) {
      return {
        changed: false,
        task: existingTask,
        tasks: await taskRepo.readAll(),
      };
    }

    const result = await saveTask(nextTask, nowIso);

    return {
      changed: true,
      task: result.task,
      tasks: result.tasks,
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

  const setTaskPlanDate = async (
    taskId: string,
    planDate?: string,
    nowIso = new Date().toISOString(),
  ): Promise<UpdateTaskResult> => {
    const tasks = await taskRepo.readAll();
    let changed = false;
    let updatedTask: Task | undefined;

    const nextTasks = tasks.map((task) => {
      if (task.id !== taskId || task.deletedAt) {
        return task;
      }

      const needsUpdate = task.planDate !== planDate;
      if (!needsUpdate) {
        updatedTask = task;
        return task;
      }

      changed = true;
      updatedTask = {
        ...task,
        planDate,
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
      tasks: changed ? nextTasks : tasks,
    };
  };

  const restoreDeletedTask = async (
    taskId: string,
    nowIso = new Date().toISOString(),
  ): Promise<UpdateTaskResult> => {
    const tasks = await taskRepo.readAll();
    let changed = false;
    let updatedTask: Task | undefined;

    const nextTasks = tasks.map((task) => {
      if (task.id !== taskId) {
        return task;
      }

      if (!task.deletedAt) {
        updatedTask = task;
        return task;
      }

      changed = true;
      updatedTask = {
        ...task,
        deletedAt: undefined,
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
      tasks: changed ? nextTasks : tasks,
    };
  };

  const permanentlyDeleteTask = async (
    taskId: string,
  ): Promise<DeleteTasksResult> => {
    const tasks = await taskRepo.readAll();
    const nextTasks = tasks.filter((task) => task.id !== taskId);
    const changed = nextTasks.length !== tasks.length;

    if (changed) {
      await taskRepo.writeAll(nextTasks);
    }

    return {
      changed,
      tasks: changed ? nextTasks : tasks,
      removedCount: changed ? tasks.length - nextTasks.length : 0,
    };
  };

  const clearDeletedTasks = async (): Promise<DeleteTasksResult> => {
    const tasks = await taskRepo.readAll();
    const nextTasks = tasks.filter((task) => !task.deletedAt);
    const removedCount = tasks.length - nextTasks.length;
    const changed = removedCount > 0;

    if (changed) {
      await taskRepo.writeAll(nextTasks);
    }

    return {
      changed,
      tasks: changed ? nextTasks : tasks,
      removedCount,
    };
  };

  return {
    setTaskCompleted,
    completeTask: (taskId, nowIso) => setTaskCompleted(taskId, true, nowIso),
    uncompleteTask: (taskId, nowIso) => setTaskCompleted(taskId, false, nowIso),
    saveTask,
    saveTasks,
    updateTaskFields,
    softDeleteTask,
    setTaskPlanDate,
    restoreDeletedTask,
    permanentlyDeleteTask,
    clearDeletedTasks,
  };
};

const defaultTaskCommands = createTaskCommands();

export const setTaskCompleted = defaultTaskCommands.setTaskCompleted;
export const completeTask = defaultTaskCommands.completeTask;
export const uncompleteTask = defaultTaskCommands.uncompleteTask;
export const saveTask = defaultTaskCommands.saveTask;
export const saveTasks = defaultTaskCommands.saveTasks;
export const updateTaskFields = defaultTaskCommands.updateTaskFields;
export const softDeleteTask = defaultTaskCommands.softDeleteTask;
export const setTaskPlanDate = defaultTaskCommands.setTaskPlanDate;
export const restoreDeletedTask = defaultTaskCommands.restoreDeletedTask;
export const permanentlyDeleteTask = defaultTaskCommands.permanentlyDeleteTask;
export const clearDeletedTasks = defaultTaskCommands.clearDeletedTasks;
