import * as dbService from '../services/db';
import type { DBData } from '../types';
import type { SyncApplyResult, SyncRecordEnvelope } from '../types/sync';

export interface AppRepository {
  readSnapshot: () => Promise<DBData>;
  readCollection: <K extends keyof DBData>(key: K) => Promise<DBData[K]>;
  writeCollection: <K extends keyof DBData>(key: K, value: DBData[K]) => Promise<DBData>;
  replaceSnapshot: (snapshot: Partial<DBData>) => Promise<DBData>;
  applySyncRecords: (records: SyncRecordEnvelope[]) => Promise<SyncApplyResult>;
  updateCollection: <K extends keyof DBData>(
    key: K,
    updater: (current: DBData[K], snapshot: DBData) => DBData[K],
  ) => Promise<DBData>;
}

interface AppRepositoryDeps {
  readDB: () => Promise<DBData>;
  updateDBValue: (key: keyof DBData, value: unknown) => Promise<DBData>;
  replaceDBSnapshot: (snapshot: Partial<DBData>) => Promise<DBData>;
  applyDBSyncRecords: (records: SyncRecordEnvelope[]) => Promise<SyncApplyResult>;
}

export const createAppRepository = (
  deps: Partial<AppRepositoryDeps> = {},
): AppRepository => {
  const readDB = deps.readDB ?? dbService.getDB;
  const updateDBValue =
    deps.updateDBValue ?? (dbService.updateDB as AppRepositoryDeps['updateDBValue']);
  const replaceDBSnapshot =
    deps.replaceDBSnapshot ??
    (async (snapshot: Partial<DBData>) => {
      if (typeof dbService.replaceAllData !== 'function') {
        throw new Error('replaceAllData is unavailable');
      }

      return dbService.replaceAllData(snapshot);
    });
  const applyDBSyncRecords =
    deps.applyDBSyncRecords ??
    (async (records: SyncRecordEnvelope[]) => {
      if (typeof dbService.applySyncRecords !== 'function') {
        throw new Error('applySyncRecords is unavailable');
      }

      return dbService.applySyncRecords(records);
    });

  return {
    readSnapshot: () => readDB(),
    readCollection: async <K extends keyof DBData>(key: K) => {
      const snapshot = await readDB();
      return snapshot[key];
    },
    writeCollection: async <K extends keyof DBData>(
      key: K,
      value: DBData[K],
    ) => updateDBValue(key, value),
    replaceSnapshot: async (snapshot) => replaceDBSnapshot(snapshot),
    applySyncRecords: async (records) => applyDBSyncRecords(records),
    updateCollection: async <K extends keyof DBData>(
      key: K,
      updater: (current: DBData[K], snapshot: DBData) => DBData[K],
    ) => {
      const snapshot = await readDB();
      const nextValue = updater(snapshot[key], snapshot);
      return updateDBValue(key, nextValue);
    },
  };
};

export const appRepository = createAppRepository();
