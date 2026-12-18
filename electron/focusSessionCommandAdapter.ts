import { createFocusCommands, type FocusCommands } from '../src/commands/focus';
import type { AppRepository } from '../src/repositories/appRepository';
import type { FocusRepository } from '../src/repositories/focusRepository';
import type { HabitRepository } from '../src/repositories/habitRepository';
import type { ProgressRepository } from '../src/repositories/progressRepository';
import type { TaskRepository } from '../src/repositories/taskRepository';
import type { DBData, FocusLog, HabitRecord, ProgressRecord, Task } from '../src/types';
import { broadcastDBUpdated, enqueueMainDBWrite, getMainDB, mutateMainDB } from './db';

interface MainProcessFocusCommandOptions {
  createId?: () => string;
  now?: () => string;
  getDayStartHour?: () => number;
}

const cloneDBValue = <T>(value: T): T => {
  if (value === undefined) return value;

  try {
    return structuredClone(value);
  } catch {
    return JSON.parse(JSON.stringify(value)) as T;
  }
};

const fallbackSerialQueue = (() => {
  let tail: Promise<unknown> = Promise.resolve();
  return <T>(task: () => Promise<T>): Promise<T> => {
    const run = tail.then(task, task);
    tail = run.catch(() => undefined);
    return run;
  };
})();

const runMainProcessMutation = async <T>(
  mutator: (draft: DBData) => { changedKeys: Array<keyof DBData>; result: T },
): Promise<T> => {
  if (typeof mutateMainDB === 'function') {
    try {
      return await mutateMainDB(mutator);
    } catch (error) {
      if (!(error instanceof Error) || error.message !== 'Database has not been initialized') {
        throw error;
      }
      // Fall through only when tests inject a custom getMainDB() without initializing db.ts internals.
    }
  }

  const enqueue = typeof enqueueMainDBWrite === 'function' ? enqueueMainDBWrite : fallbackSerialQueue;
  return enqueue(async () => {
    const db = getMainDB();
    const draft = cloneDBValue(db.data);
    const { changedKeys, result } = mutator(draft);
    const previous = db.data;
    db.data = draft;

    try {
      await db.write();
    } catch (error) {
      db.data = previous;
      throw error;
    }

    if (typeof broadcastDBUpdated === 'function') {
      for (const key of new Set(changedKeys)) {
        broadcastDBUpdated(null, key, cloneDBValue(db.data[key]));
      }
    }

    return result;
  });
};

const createMainProcessAppRepository = (): AppRepository => ({
  readSnapshot: async () => cloneDBValue(getMainDB().data),
  readCollection: async <K extends keyof DBData>(key: K) => cloneDBValue(getMainDB().data[key]),
  writeCollection: async <K extends keyof DBData>(key: K, value: DBData[K]) =>
    runMainProcessMutation((draft) => {
      draft[key] = value;
      return {
        changedKeys: [key],
        result: cloneDBValue(draft),
      };
    }),
  replaceSnapshot: async (snapshot: Partial<DBData>) =>
    runMainProcessMutation((draft) => {
      const changedKeys = Object.keys(snapshot) as Array<keyof DBData>;
      Object.assign(draft, snapshot);
      return {
        changedKeys,
        result: cloneDBValue(draft),
      };
    }),
  updateCollection: async <K extends keyof DBData>(
    key: K,
    updater: (current: DBData[K], snapshot: DBData) => DBData[K],
  ) =>
    runMainProcessMutation((draft) => {
      const snapshotCopy = cloneDBValue(draft);
      draft[key] = updater(draft[key], snapshotCopy);
      return {
        changedKeys: [key],
        result: cloneDBValue(draft),
      };
    }),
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

  const getDayStartHour = options.getDayStartHour ?? (() => getMainDB().data.settings?.schedule?.dayStartHour ?? 0);
  const deps: Parameters<typeof createFocusCommands>[0] & { getDayStartHour?: () => number } = {
    appRepo,
    focusRepo,
    taskRepo,
    progressRepo,
    habitRepo,
    createId: options.createId,
    now: options.now,
    getDayStartHour,
  };

  return createFocusCommands(deps);
};
