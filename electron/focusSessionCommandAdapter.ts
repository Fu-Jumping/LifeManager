import { createFocusCommands, type FocusCommands } from '../src/commands/focus';
import type { AppRepository } from '../src/repositories/appRepository';
import type { FocusRepository } from '../src/repositories/focusRepository';
import type { HabitRepository } from '../src/repositories/habitRepository';
import type { ProgressRepository } from '../src/repositories/progressRepository';
import type { TaskRepository } from '../src/repositories/taskRepository';
import type { DBData, FocusLog, HabitRecord, ProgressRecord, Task } from '../src/types';
import { getMainDB } from './db';

interface MainProcessFocusCommandOptions {
  createId?: () => string;
  now?: () => string;
}

const cloneDBData = (data: DBData): DBData => JSON.parse(JSON.stringify(data));

const createMainProcessAppRepository = (): AppRepository => ({
  readSnapshot: async () => cloneDBData(getMainDB().data),
  readCollection: async <K extends keyof DBData>(key: K) => getMainDB().data[key],
  writeCollection: async <K extends keyof DBData>(key: K, value: DBData[K]) => {
    const db = getMainDB();
    db.data = {
      ...db.data,
      [key]: value,
    };
    await db.write();
    return cloneDBData(db.data);
  },
  replaceSnapshot: async (snapshot: Partial<DBData>) => {
    const db = getMainDB();
    db.data = {
      ...db.data,
      ...snapshot,
    };
    await db.write();
    return cloneDBData(db.data);
  },
  applySyncRecords: async () => {
    throw new Error('applySyncRecords is unavailable in focus session command adapter');
  },
  updateCollection: async <K extends keyof DBData>(
    key: K,
    updater: (current: DBData[K], snapshot: DBData) => DBData[K],
  ) => {
    const db = getMainDB();
    const nextValue = updater(db.data[key], cloneDBData(db.data));
    db.data = {
      ...db.data,
      [key]: nextValue,
    };
    await db.write();
    return cloneDBData(db.data);
  },
});

export const createMainProcessFocusSessionCommands = (
  options: MainProcessFocusCommandOptions = {},
): FocusCommands => {
  const appRepo = createMainProcessAppRepository();
  const focusRepo: Pick<FocusRepository, 'writeAll'> = {
    writeAll: async (logs: FocusLog[]) => {
      await appRepo.writeCollection('focusLogs', logs);
      return logs;
    },
  };
  const taskRepo: Pick<TaskRepository, 'writeAll'> = {
    writeAll: async (tasks: Task[]) => {
      await appRepo.writeCollection('tasks', tasks);
      return tasks;
    },
  };
  const progressRepo: Pick<ProgressRepository, 'writeAll'> = {
    writeAll: async (records: ProgressRecord[]) => {
      await appRepo.writeCollection('progressRecords', records);
      return records;
    },
  };
  const habitRepo: Pick<HabitRepository, 'writeHabitRecords'> = {
    writeHabitRecords: async (records: HabitRecord[]) => {
      await appRepo.writeCollection('habitRecords', records);
      return records;
    },
  };

  return createFocusCommands({
    appRepo,
    focusRepo,
    taskRepo,
    progressRepo,
    habitRepo,
    createId: options.createId,
    now: options.now,
  });
};
