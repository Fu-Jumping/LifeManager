import { getDB, updateDB } from '../services/db';
import type { DBData } from '../types';

export interface AppRepository {
  readSnapshot: () => Promise<DBData>;
  readCollection: <K extends keyof DBData>(key: K) => Promise<DBData[K]>;
  writeCollection: <K extends keyof DBData>(key: K, value: DBData[K]) => Promise<DBData>;
  updateCollection: <K extends keyof DBData>(
    key: K,
    updater: (current: DBData[K], snapshot: DBData) => DBData[K],
  ) => Promise<DBData>;
}

interface AppRepositoryDeps {
  readDB: () => Promise<DBData>;
  updateDBValue: (key: keyof DBData, value: unknown) => Promise<DBData>;
}

export const createAppRepository = (
  deps: AppRepositoryDeps = {
    readDB: getDB,
    updateDBValue: updateDB as AppRepositoryDeps['updateDBValue'],
  },
): AppRepository => ({
  readSnapshot: () => deps.readDB(),
  readCollection: async <K extends keyof DBData>(key: K) => {
    const snapshot = await deps.readDB();
    return snapshot[key];
  },
  writeCollection: async <K extends keyof DBData>(key: K, value: DBData[K]) =>
    deps.updateDBValue(key, value),
  updateCollection: async <K extends keyof DBData>(
    key: K,
    updater: (current: DBData[K], snapshot: DBData) => DBData[K],
  ) => {
    const snapshot = await deps.readDB();
    const nextValue = updater(snapshot[key], snapshot);
    return deps.updateDBValue(key, nextValue);
  },
});

export const appRepository = createAppRepository();
