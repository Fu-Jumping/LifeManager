import type { Task } from '../types';
import { appRepository, type AppRepository } from './appRepository';

export interface TaskRepository {
  readAll: () => Promise<Task[]>;
  writeAll: (tasks: Task[]) => Promise<Task[]>;
  findById: (taskId: string) => Promise<Task | undefined>;
}

export const createTaskRepository = (
  deps: { appRepo?: AppRepository } = {},
): TaskRepository => {
  const appRepo = deps.appRepo ?? appRepository;

  return {
    readAll: async () => appRepo.readCollection('tasks'),
    writeAll: async (tasks) => {
      await appRepo.writeCollection('tasks', tasks);
      return tasks;
    },
    findById: async (taskId) => {
      const tasks = await appRepo.readCollection('tasks');
      return tasks.find((task) => task.id === taskId);
    },
  };
};

export const taskRepository = createTaskRepository();
