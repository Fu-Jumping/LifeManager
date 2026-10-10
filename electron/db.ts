import * as electron from 'electron';
import { JSONFilePreset } from 'lowdb/node';
import type { Low } from 'lowdb';
import path from 'path';
import type { WebContents as ElectronWebContents } from 'electron';
import type { DailyJournal, DBData, FocusLog, Habit, HabitRecord, Task } from '../src/types';
import {
  applyUserSettingsPathMetadata,
  mergeSettings,
} from '../src/shared/settings';
import { normalizeExpandedSyncCollections } from '../src/shared/expandedSyncNormalization';
import { applySyncRecordsToSnapshot } from '../src/services/syncApply';
import { migrateTasksToProjectModel, syncProjectTasks } from '../src/services/projectMigration';
import type { SyncApplyResult, SyncRecordEnvelope } from '../src/types/sync';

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

let db: Low<DBData>;

export const getMainDB = (): Low<DBData> => {
  if (!db) {
    throw new Error('Database has not been initialized');
  }
  return db;
};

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

export const setupDB = async () => {
  const userDataPath = app.getPath('userData');
  const dbPath = path.join(userDataPath, 'db.json');
  console.log('Database path:', dbPath);

  db = await JSONFilePreset<DBData>(dbPath, createInitialData());

  const normalized = normalizeStoredDBSnapshot(db.data);
  if (JSON.stringify(normalized) !== JSON.stringify(db.data)) {
    db.data = normalized;
    await db.write();
    console.log('[DB Migration] Normalized stored database collections.');
  }

  ipcMain.handle('db:read', () => cloneDBData(db.data));

  ipcMain.handle('db:write', async (_, data: Partial<DBData>) => {
    db.data = normalizeStoredDBSnapshot({ ...db.data, ...data });
    await db.write();
    return cloneDBData(db.data);
  });

  ipcMain.handle('db:update', async (event, key: keyof DBData, value: any) => {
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
  });

  ipcMain.handle('db:replace-all', async (_, snapshot: Partial<DBData>) => replaceAllDBData(db, snapshot));
  ipcMain.handle('db:apply-sync-records', async (_, records: SyncRecordEnvelope[]) =>
    applySyncRecordsToDBData(db, records),
  );

  ipcMain.handle('db:clear-all', async (_event, opts?: { keepSettings?: boolean }) => {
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
  });
};
