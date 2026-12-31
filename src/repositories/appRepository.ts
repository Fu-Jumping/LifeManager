import * as dbService from '../services/db';
import { invalidateRawDbSnapshot } from '../services/dbSnapshot';
import type { DBData } from '../types';
import type { DBUpdateOptions, DBWriteOptions } from '../types/electronApi';
import { enqueueCollectionOp } from '../utils/commandQueue';

const MAX_GENERATION_CONFLICT_ATTEMPTS = 3;

export interface AppRepository {
  readSnapshot: () => Promise<DBData>;
  readCollection: <K extends keyof DBData>(key: K) => Promise<DBData[K]>;
  writeCollection: <K extends keyof DBData>(
    key: K,
    value: DBData[K],
    options?: DBUpdateOptions,
  ) => Promise<DBData>;
  writeCollections?: (patch: Partial<DBData>, options?: DBWriteOptions) => Promise<DBData>;
  replaceSnapshot: (snapshot: Partial<DBData>) => Promise<DBData>;
  updateCollection: <K extends keyof DBData>(
    key: K,
    updater: (current: DBData[K], snapshot: DBData) => DBData[K],
  ) => Promise<DBData>;
}

interface AppRepositoryDeps {
  readDB: () => Promise<DBData>;
  updateDBValue: (key: keyof DBData, value: unknown, options?: DBUpdateOptions) => Promise<DBData>;
  writeDBValues?: (patch: Partial<DBData>, options?: DBWriteOptions) => Promise<DBData>;
  replaceDBSnapshot: (snapshot: Partial<DBData>) => Promise<DBData>;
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

  return {
    readSnapshot: () => readDB(),
    readCollection: async <K extends keyof DBData>(key: K) => {
      const snapshot = await readDB();
      return snapshot[key];
    },
    writeCollection: async <K extends keyof DBData>(
      key: K,
      value: DBData[K],
      options?: DBUpdateOptions,
    ) => (options !== undefined ? updateDBValue(key, value, options) : updateDBValue(key, value)),
    writeCollections: async (patch, options) => {
      if (deps.writeDBValues) {
        return deps.writeDBValues(patch, options);
      }
      if (
        !deps.updateDBValue
        && typeof window !== 'undefined'
        && typeof window.electronAPI?.dbWrite === 'function'
        && typeof dbService.writeDB === 'function'
      ) {
        return dbService.writeDB(patch, options);
      }
      let lastSnapshot: DBData | undefined;
      for (const [rawKey, value] of Object.entries(patch)) {
        const key = rawKey as keyof DBData;
        const expectedGeneration = options?.expectedGenerations?.[key];
        lastSnapshot =
          expectedGeneration !== undefined
            ? await updateDBValue(key, value, {
                expectedGeneration,
                conflictMode: options?.conflictMode,
              })
            : await updateDBValue(key, value);
      }
      return lastSnapshot ?? readDB();
    },
    replaceSnapshot: async (snapshot) => replaceDBSnapshot(snapshot),
    updateCollection: <K extends keyof DBData>(
      key: K,
      updater: (current: DBData[K], snapshot: DBData) => DBData[K],
    ) =>
      enqueueCollectionOp(String(key), async () => {
        for (let attempt = 0; attempt < MAX_GENERATION_CONFLICT_ATTEMPTS; attempt += 1) {
          if (!deps.readDB) {
            invalidateRawDbSnapshot();
          }
          const [genSnap, snapshot] = await Promise.all([
            typeof window !== 'undefined' ? window.electronAPI?.dbGetGenerations?.() : undefined,
            readDB(),
          ]);
          const expectedGeneration = genSnap?.collectionGenerations?.[key];
          const nextValue = updater(snapshot[key], snapshot);
          try {
            return expectedGeneration !== undefined
              ? await updateDBValue(key, nextValue, {
                  expectedGeneration,
                  conflictMode: 'reject',
                })
              : await updateDBValue(key, nextValue);
          } catch (error) {
            if (
              dbService.isDBGenerationConflictError(error)
              && attempt + 1 < MAX_GENERATION_CONFLICT_ATTEMPTS
            ) {
              if (!deps.readDB) {
                invalidateRawDbSnapshot();
              }
              continue;
            }
            throw error;
          }
        }
        throw new Error(`Failed to update collection ${String(key)} after conflict retries`);
      }),
  };
};

export const readCollectionGeneration = async (key: keyof DBData): Promise<number | undefined> => {
  if (typeof window === 'undefined' || typeof window.electronAPI?.dbGetGenerations !== 'function') {
    return undefined;
  }
  const snap = await window.electronAPI.dbGetGenerations();
  const value = snap?.collectionGenerations?.[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
};

export const writeCollectionWithConflictGuard = async <K extends keyof DBData>(
  appRepo: AppRepository,
  key: K,
  value: DBData[K],
  expectedGeneration: number | undefined,
): Promise<DBData> =>
  expectedGeneration !== undefined
    ? appRepo.writeCollection(key, value, { expectedGeneration, conflictMode: 'reject' })
    : appRepo.writeCollection(key, value);

export const appRepository = createAppRepository();
