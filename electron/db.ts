import type Database from 'better-sqlite3';
import * as electron from 'electron';
import { JSONFilePreset } from 'lowdb/node';
import type { Low } from 'lowdb';
import fs from 'fs';
import path from 'path';
import type { WebContents as ElectronWebContents } from 'electron';
import type { AppSettings, DailyJournal, DBData, FocusLog, Habit, HabitRecord, Task } from '../src/types';
import {
  applyUserSettingsPathMetadata,
  mergeSettings,
} from '../src/shared/settings';
import { normalizeExpandedSyncCollections } from '../src/shared/expandedSyncNormalization';
import { applySyncRecordsToSnapshot } from '../src/services/syncApply';
import { migrateTasksToProjectModel, syncProjectTasks } from '../src/services/projectMigration';
import type { SyncApplyResult, SyncRecordEnvelope } from '../src/types/sync';
import { archiveCorruptSqliteFile, migrateJsonToSqlite } from './storage/jsonMigrator';
import { createFtsIndexRepository } from './storage/ftsIndexRepository';
import { SqliteStore } from './storage/sqliteStore';
import {
  createChatCollectionsStore,
  createSerialWriteQueue,
} from './storage/chatCollections';
import {
  getChatMutationReturnCollectionKeys,
  pickChatCollections,
  type ChatCollectionKey,
  type ChatCollectionMutateResult,
  type ChatCollectionMutation,
  type ChatCollectionReadRequest,
} from '../src/shared/ai/chatCollections';

const { app, BrowserWindow, ipcMain } = electron;

const DB_UPDATED_CHANNEL = 'db:updated';

const cloneDBValue = <T>(value: T): T => {
  if (value === undefined) return value;

  try {
    return structuredClone(value);
  } catch {
    return JSON.parse(JSON.stringify(value)) as T;
  }
};

const cloneDBData = (data: DBData): DBData => cloneDBValue(data);

const broadcastDBUpdated = <K extends keyof DBData>(
  sender: ElectronWebContents | null,
  key: K,
  value: DBData[K],
) => {
  const payload = {
    key,
    value: cloneDBValue(value),
  };

  BrowserWindow.getAllWindows().forEach((window) => {
    if (window.isDestroyed()) return;
    if (sender && window.webContents === sender) return;
    window.webContents.send(DB_UPDATED_CHANNEL, payload);
  });
};

const withDeletedAt = <T extends { deletedAt?: string | null }>(value: T): T & { deletedAt: string | null } => ({
  ...value,
  deletedAt: value.deletedAt ?? null,
});

const normalizeHabit = (habit: Habit, fallbackIso: string): Habit => {
  const createdAt = habit.createdAt || fallbackIso;
  return withDeletedAt({
    ...habit,
    archived: habit.archived ?? false,
    createdAt,
    updatedAt: habit.updatedAt || createdAt,
  });
};

const normalizeHabitRecord = (record: HabitRecord, fallbackIso: string): HabitRecord => {
  const createdAt = record.createdAt || record.updatedAt || fallbackIso;
  return withDeletedAt({
    ...record,
    createdAt,
    updatedAt: record.updatedAt || createdAt,
  });
};

const normalizeFocusLog = (log: FocusLog, fallbackIso: string): FocusLog => {
  const createdAt = log.createdAt || log.updatedAt || fallbackIso;
  return withDeletedAt({
    ...log,
    createdAt,
    updatedAt: log.updatedAt || createdAt,
  });
};

const normalizeJournal = (journal: DailyJournal, fallbackIso: string): DailyJournal => ({
  date: journal.date,
  lifeLog: journal.lifeLog,
  ...(journal.showInLibrary !== undefined ? { showInLibrary: journal.showInLibrary } : {}),
  ...(typeof journal.mood === 'string' && journal.mood.trim() ? { mood: journal.mood.trim() } : {}),
  ...(typeof journal.starred === 'boolean' ? { starred: journal.starred } : {}),
  updatedAt: journal.updatedAt || fallbackIso,
});

const createStarterHabits = (createdAt = new Date().toISOString()): DBData['habits'] => [
  {
    id: '1',
    title: '早起',
    type: 'boolean',
    goal: 1,
    unit: '次',
    frequency: { type: 'daily' },
    timeOfDay: 'morning',
    icon: 'Sun',
    color: '#f59e0b',
    archived: false,
    createdAt,
    updatedAt: createdAt,
    deletedAt: null,
  },
  {
    id: '2',
    title: '运动',
    type: 'time',
    goal: 30,
    unit: '分钟',
    frequency: { type: 'weekly', days: [1, 3, 5] },
    timeOfDay: 'evening',
    icon: 'Run',
    color: '#10b981',
    archived: false,
    createdAt,
    updatedAt: createdAt,
    deletedAt: null,
  },
  {
    id: '3',
    title: '阅读',
    type: 'time',
    goal: 30,
    unit: '分钟',
    frequency: { type: 'daily' },
    timeOfDay: 'any',
    icon: 'Book',
    color: '#3b82f6',
    archived: false,
    createdAt,
    updatedAt: createdAt,
    deletedAt: null,
  },
];

const createEmptyData = (): DBData => ({
  tasks: [],
  habits: [],
  habitRecords: [],
  focusLogs: [],
  progressRecords: [],
  countdowns: [],
  journals: {},
  dailyStats: [],
  courses: [],
  courseExceptions: [],
  semesters: [],
  weeklyReviews: [],
  sleepRecords: [],
  dietRecords: [],
  dietFavorites: [],
  waterRecords: [],
  aiChatSessions: [],
  aiChatMessages: [],
  aiActionProposals: [],
  aiActionExecutions: [],
  aiAssistantProfiles: [],
  aiExternalToolConfigs: [],
  reflectionLetters: [],
  settings: mergeSettings(),
});

const createInitialData = (): DBData => ({
  ...createEmptyData(),
  habits: createStarterHabits(),
});

const isJournalMap = (value: unknown): value is DBData['journals'] =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const applyTaskMigrations = (tasks: Task[]): { tasks: Task[]; changed: boolean } => {
  let changed = false;

  let nextTasks = tasks.map((task) => {
    const updated = { ...task };

    if (!updated.dateMode) {
      updated.dateMode = 'single';
      changed = true;
    }

    if (updated.planDate && !updated.startDate) {
      updated.startDate = updated.planDate;
      changed = true;
    }

    if (!updated.quadrant) {
      updated.quadrant = 'q2';
      changed = true;
    }

    return updated;
  });

  const migratedProjects = migrateTasksToProjectModel(nextTasks as any);
  if (migratedProjects.changed) {
    nextTasks = migratedProjects.tasks as Task[];
    changed = true;
  }

  const syncedProjects = syncProjectTasks(nextTasks as any);
  if (syncedProjects.changed) {
    nextTasks = syncedProjects.tasks as Task[];
    changed = true;
  }

  return { tasks: nextTasks, changed };
};

const normalizeSnapshot = (snapshot: Partial<DBData>, requireCoreArrays: boolean): DBData => {
  if (requireCoreArrays && (!Array.isArray(snapshot.tasks) || !Array.isArray(snapshot.habits))) {
    throw new Error('Invalid data format');
  }

  const migratedTasks = applyTaskMigrations(Array.isArray(snapshot.tasks) ? (snapshot.tasks as Task[]) : []);
  const metadataFallbackIso = new Date().toISOString();
  const settings = mergeSettings(snapshot.settings);
  const expandedCollections = normalizeExpandedSyncCollections(
    snapshot,
    settings.diet.dailyWaterGoal,
  );

  return {
    ...createEmptyData(),
    ...snapshot,
    ...expandedCollections,
    tasks: migratedTasks.tasks as DBData['tasks'],
    habits: Array.isArray(snapshot.habits)
      ? snapshot.habits.map((habit) => normalizeHabit(habit as Habit, metadataFallbackIso))
      : [],
    habitRecords: Array.isArray(snapshot.habitRecords)
      ? snapshot.habitRecords.map((record) => normalizeHabitRecord(record as HabitRecord, metadataFallbackIso))
      : [],
    focusLogs: Array.isArray(snapshot.focusLogs)
      ? snapshot.focusLogs.map((log) => normalizeFocusLog(log as FocusLog, metadataFallbackIso))
      : [],
    progressRecords: Array.isArray(snapshot.progressRecords) ? snapshot.progressRecords : [],
    countdowns: Array.isArray(snapshot.countdowns) ? snapshot.countdowns : [],
    journals: isJournalMap(snapshot.journals)
      ? Object.fromEntries(
          Object.entries(snapshot.journals).map(([date, journal]) => [date, normalizeJournal(journal as DailyJournal, metadataFallbackIso)]),
        )
      : {},
    dailyStats: Array.isArray(snapshot.dailyStats) ? snapshot.dailyStats : [],
    aiChatSessions: Array.isArray(snapshot.aiChatSessions) ? snapshot.aiChatSessions : [],
    aiChatMessages: Array.isArray(snapshot.aiChatMessages) ? snapshot.aiChatMessages : [],
    aiActionProposals: Array.isArray(snapshot.aiActionProposals) ? snapshot.aiActionProposals : [],
    aiActionExecutions: Array.isArray(snapshot.aiActionExecutions) ? snapshot.aiActionExecutions : [],
    aiAssistantProfiles: Array.isArray(snapshot.aiAssistantProfiles) ? snapshot.aiAssistantProfiles : [],
    aiExternalToolConfigs: Array.isArray(snapshot.aiExternalToolConfigs) ? snapshot.aiExternalToolConfigs : [],
    reflectionLetters: Array.isArray(snapshot.reflectionLetters) ? snapshot.reflectionLetters : [],
    settings,
  };
};

export const normalizeStoredDBSnapshot = (snapshot: Partial<DBData>): DBData =>
  normalizeSnapshot(snapshot, false);

export const normalizeImportedDBSnapshot = (snapshot: Partial<DBData>): DBData =>
  normalizeSnapshot(snapshot, true);

let db: Pick<Low<DBData>, 'data' | 'write'>;
let enqueueDBWrite = createSerialWriteQueue();

export const getMainDB = (): Pick<Low<DBData>, 'data' | 'write'> => {
  if (!db) {
    throw new Error('Database has not been initialized');
  }
  return db;
};

const FTS_SYNCED_COLLECTION_KEYS = new Set<keyof DBData>([
  'journals',
  'tasks',
  'weeklyReviews',
  'reflectionLetters',
]);

export const getMainSqliteDatabase = (): Database.Database | null => {
  const candidate = db as unknown as { getDatabase?: () => Database.Database } | undefined;
  if (!candidate || typeof candidate.getDatabase !== 'function') {
    return null;
  }
  return candidate.getDatabase();
};

export const mutateMainDB = async <T>(
  mutator: (draft: DBData) => { changedKeys: Array<keyof DBData>; result: T },
): Promise<T> =>
  enqueueDBWrite(async () => {
    if (!db) {
      throw new Error('Database has not been initialized');
    }

    const draft = cloneDBData(db.data);
    const { changedKeys, result } = mutator(draft);
    const normalized = normalizeStoredDBSnapshot(draft);
    const previous = db.data;
    db.data = normalized;

    try {
      await db.write();
    } catch (error) {
      db.data = previous;
      throw error;
    }

    const uniqueKeys = [...new Set(changedKeys)];
    for (const key of uniqueKeys) {
      broadcastDBUpdated(null, key, cloneDBValue(db.data[key]));
    }

    if (uniqueKeys.some((key) => FTS_SYNCED_COLLECTION_KEYS.has(key))) {
      const sqliteDb = getMainSqliteDatabase();
      if (sqliteDb) {
        try {
          createFtsIndexRepository(sqliteDb).syncRecordsFromSnapshot(db.data);
        } catch (error) {
          console.error('[DB FTS Sync] Incremental sync failed after mutateMainDB:', error);
        }
      }
    }

    return result;
  });

export const updateMainDBUiZoomFactor = async (
  uiZoomFactor: number,
): Promise<AppSettings | null> =>
  enqueueDBWrite(async () => {
    if (!db) {
      return null;
    }
    db.data = normalizeStoredDBSnapshot({
      ...db.data,
      settings: {
        ...db.data.settings,
        interface: {
          ...db.data.settings?.interface,
          uiZoomFactor,
        },
      },
    });
    await db.write();
    const nextSettings = cloneDBValue(db.data.settings);
    broadcastDBUpdated(null, 'settings', nextSettings);
    return nextSettings;
  });

export const replaceAllDBData = async (
  targetDb: Pick<Low<DBData>, 'data' | 'write'>,
  snapshot: Partial<DBData>,
): Promise<DBData> => {
  const previous = cloneDBData(targetDb.data);
  targetDb.data = normalizeImportedDBSnapshot(snapshot);

  try {
    await targetDb.write();
    return cloneDBData(targetDb.data);
  } catch (error) {
    targetDb.data = previous;
    throw error;
  }
};

export const applySyncRecordsToDBData = async (
  targetDb: Pick<Low<DBData>, 'data' | 'write'>,
  records: SyncRecordEnvelope[],
): Promise<SyncApplyResult> => {
  if (records.length === 0) {
    return {
      appliedCount: 0,
      snapshot: cloneDBData(targetDb.data),
    };
  }

  const previous = cloneDBData(targetDb.data);
  const result = applySyncRecordsToSnapshot(targetDb.data, records);

  if (result.appliedCount === 0) {
    return {
      appliedCount: 0,
      snapshot: cloneDBData(targetDb.data),
    };
  }

  targetDb.data = normalizeStoredDBSnapshot(result.snapshot);

  try {
    await targetDb.write();
    return {
      appliedCount: result.appliedCount,
      snapshot: cloneDBData(targetDb.data),
    };
  } catch (error) {
    targetDb.data = previous;
    throw error;
  }
};

const SQLITE_DB_FILE_NAME = 'lifemanager.db';

/**
 * backend 选择（SQLite 迁移计划 §6 三分支，docs/plans/2026-10-18-storage-sqlite-migration-plan.md）：
 * ① lifemanager.db 存在 → SqliteStore.open；打开失败（损坏/占用）→ 归档 .corrupt-<ts> 后
 *    建新空库继续启动并 console.error 明确提示（含归档路径与从 db.json.pre-sqlite-<ts> 恢复的指引）。
 *    此路径不静默、不主动回退 JSON——迁移完成后已无 JSON 源，静默回退会被误读为数据丢失。
 * ② db.json 存在 → migrateJsonToSqlite 首启自动迁移（内部自带备份/校验/回滚，见 jsonMigrator）。
 * ③ 两者都不存在（全新安装）→ 新建库并种入 createInitialData()（26 键空库 + 三个 starter habits，
 *    对齐旧 JSON 路径 JSONFilePreset 第二参数，否则全新安装会静默丢失 starter habits）。
 * 三分支中任何 SqliteStore.open 或迁移失败（含全新分支在不存在的父目录上报 SQLITE_CANTOPEN）
 * 一律经下方同一 try/catch 回退 legacy JSONFilePreset 路径，应用始终可用、不丢数据。
 */
const selectBackend = async (
  jsonPath: string,
  sqlitePath: string,
): Promise<Pick<Low<DBData>, 'data' | 'write'>> => {
  try {
    if (fs.existsSync(sqlitePath)) {
      try {
        return SqliteStore.open(sqlitePath);
      } catch (openError) {
        const archivedTo = archiveCorruptSqliteFile(sqlitePath);
        console.error(
          `[DB Backend] Existing SQLite database failed to open (corrupted or locked): ${(openError as Error).message}. ` +
            `Archived to ${archivedTo}; starting with a NEW EMPTY database. ` +
            'To recover previous data, close the app, then restore the newest db.json.pre-sqlite-<timestamp> backup in this folder (rename it to db.json and delete lifemanager.db).',
        );
        return SqliteStore.open(sqlitePath);
      }
    }

    if (fs.existsSync(jsonPath)) {
      return await migrateJsonToSqlite(jsonPath, sqlitePath, { appVersion: app.getVersion() });
    }

    const store = SqliteStore.open(sqlitePath);
    store.data = createInitialData();
    await store.write();
    return store;
  } catch (error) {
    console.error('[DB Backend] SQLite backend unavailable, falling back to legacy JSON store:', error);
    return await JSONFilePreset<DBData>(jsonPath, createInitialData());
  }
};

export const setupDB = async () => {
  enqueueDBWrite = createSerialWriteQueue();
  const userDataPath = app.getPath('userData');
  const dbPath = path.join(userDataPath, 'db.json');
  const sqlitePath = path.join(userDataPath, SQLITE_DB_FILE_NAME);
  db = await selectBackend(dbPath, sqlitePath);
  console.log('Database path:', sqlitePath, '(SQLite；打开/迁移失败时自动回退 legacy JSON)');

  const normalized = normalizeStoredDBSnapshot(db.data);
  if (JSON.stringify(normalized) !== JSON.stringify(db.data)) {
    db.data = normalized;
    await db.write();
    console.log('[DB Migration] Normalized stored database collections.');
  }

  const chatCollections = createChatCollectionsStore({
    getDb: () => db,
    enqueueWrite: enqueueDBWrite,
  });

  ipcMain.handle('db:read', () => cloneDBData(db.data));

  ipcMain.handle('db:chat-read', async (_event, request: ChatCollectionReadRequest) =>
    chatCollections.read(request),
  );

  ipcMain.handle('db:chat-mutate', async (event, mutation: ChatCollectionMutation) => {
    const result = await chatCollections.mutate(mutation);
    for (const key of result.changedKeys) {
      broadcastDBUpdated(event?.sender ?? null, key, result.collections[key]);
    }

    const responseKeys = new Set<ChatCollectionKey>([
      ...result.changedKeys,
      ...getChatMutationReturnCollectionKeys(mutation.type),
    ]);
    return {
      changedKeys: result.changedKeys,
      collections: pickChatCollections(result.collections, responseKeys),
    } satisfies ChatCollectionMutateResult;
  });

  ipcMain.handle('db:write', async (_, data: Partial<DBData>) =>
    enqueueDBWrite(async () => {
      db.data = normalizeStoredDBSnapshot({ ...db.data, ...data });
      await db.write();
      return cloneDBData(db.data);
    }),
  );

  ipcMain.handle('db:update', async (event, key: keyof DBData, value: any) =>
    enqueueDBWrite(async () => {
      db.data = normalizeStoredDBSnapshot({
        ...db.data,
        [key]:
          key === 'settings'
            ? applyUserSettingsPathMetadata(db.data.settings, value)
            : value,
      });
      await db.write();
      const nextSnapshot = cloneDBData(db.data);
      broadcastDBUpdated(event?.sender ?? null, key, nextSnapshot[key]);
      return nextSnapshot;
    }),
  );

  ipcMain.handle('db:replace-all', async (_, snapshot: Partial<DBData>) =>
    enqueueDBWrite(() => replaceAllDBData(db, snapshot)),
  );
  ipcMain.handle('db:apply-sync-records', async (_, records: SyncRecordEnvelope[]) =>
    enqueueDBWrite(() => applySyncRecordsToDBData(db, records)),
  );

  ipcMain.handle('db:clear-all', async (_event, opts?: { keepSettings?: boolean }) =>
    enqueueDBWrite(async () => {
      const keepSettings = opts?.keepSettings !== false;
      const currentSettings = db.data.settings;
      const nextData = createEmptyData();

      if (keepSettings) {
        nextData.settings = mergeSettings(currentSettings);
      } else {
        delete nextData.settings;
      }

      db.data = nextData;
      await db.write();
      return cloneDBData(db.data);
    }),
  );
};
