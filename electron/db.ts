import { app, ipcMain } from 'electron';
import { JSONFilePreset } from 'lowdb/node';
import type { Low } from 'lowdb';
import path from 'path';
import type { AppSettings, DBData, Task } from '../src/types';
import { migrateTasksToProjectModel, syncProjectTasks } from '../src/services/projectMigration';

const DEFAULT_SETTINGS: AppSettings = {
  general: {
    username: 'User',
    theme: 'auto',
    signature: 'To be a better self',
  },
  companion: {
    useCustomName: false,
    customName: '',
    tone: 'gentle',
    nameUsage: 'balanced',
    lateNightCare: true,
    focusCare: true,
  },
  schedule: {
    startHour: 7,
    endHour: 23,
    startOfWeek: 1,
    dayStartHour: 0,
    timeFormat: '24h',
    dateFormat: 'YYYY-MM-DD',
    dateSeparator: '-',
  },
  focus: {
    defaultDuration: 25,
    allowManualEntry: true,
    sounds: {
      enabled: true,
      volume: 50,
    },
  },
  notifications: {
    dailySummary: {
      enabled: true,
      time: '21:00',
    },
    focusReminder: {
      enabled: true,
      interval: 120,
    },
  },
  interface: {
    showSplashScreen: true,
    buttonSfxEnabled: true,
    closeAction: 'ask',
  },
  diet: {
    dailyWaterGoal: 2000,
  },
};

const cloneDBData = (data: DBData): DBData => JSON.parse(JSON.stringify(data));

const mergeSettings = (settings?: Partial<AppSettings>): AppSettings => ({
  ...DEFAULT_SETTINGS,
  ...settings,
  general: {
    ...DEFAULT_SETTINGS.general,
    ...settings?.general,
  },
  companion: {
    ...DEFAULT_SETTINGS.companion,
    ...settings?.companion,
  },
  schedule: {
    ...DEFAULT_SETTINGS.schedule,
    ...settings?.schedule,
  },
  focus: {
    ...DEFAULT_SETTINGS.focus,
    ...settings?.focus,
    sounds: {
      ...DEFAULT_SETTINGS.focus.sounds,
      ...settings?.focus?.sounds,
    },
  },
  notifications: {
    ...DEFAULT_SETTINGS.notifications,
    ...settings?.notifications,
    dailySummary: {
      ...DEFAULT_SETTINGS.notifications.dailySummary,
      ...settings?.notifications?.dailySummary,
    },
    focusReminder: {
      ...DEFAULT_SETTINGS.notifications.focusReminder,
      ...settings?.notifications?.focusReminder,
    },
  },
  interface: {
    ...DEFAULT_SETTINGS.interface,
    ...settings?.interface,
  },
  diet: {
    ...DEFAULT_SETTINGS.diet,
    ...settings?.diet,
  },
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
  waterRecords: [],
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

  return {
    ...createEmptyData(),
    ...snapshot,
    tasks: migratedTasks.tasks as DBData['tasks'],
    habits: Array.isArray(snapshot.habits) ? snapshot.habits : [],
    habitRecords: Array.isArray(snapshot.habitRecords) ? snapshot.habitRecords : [],
    focusLogs: Array.isArray(snapshot.focusLogs) ? snapshot.focusLogs : [],
    progressRecords: Array.isArray(snapshot.progressRecords) ? snapshot.progressRecords : [],
    countdowns: Array.isArray(snapshot.countdowns) ? snapshot.countdowns : [],
    journals: isJournalMap(snapshot.journals) ? snapshot.journals : {},
    dailyStats: Array.isArray(snapshot.dailyStats) ? snapshot.dailyStats : [],
    courses: Array.isArray(snapshot.courses) ? snapshot.courses : [],
    courseExceptions: Array.isArray(snapshot.courseExceptions) ? snapshot.courseExceptions : [],
    semesters: Array.isArray(snapshot.semesters) ? snapshot.semesters : [],
    weeklyReviews: Array.isArray(snapshot.weeklyReviews) ? snapshot.weeklyReviews : [],
    sleepRecords: Array.isArray(snapshot.sleepRecords) ? snapshot.sleepRecords : [],
    dietRecords: Array.isArray(snapshot.dietRecords) ? snapshot.dietRecords : [],
    waterRecords: Array.isArray(snapshot.waterRecords) ? snapshot.waterRecords : [],
    settings: mergeSettings(snapshot.settings),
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
    db.data = { ...db.data, ...data };
    await db.write();
    return cloneDBData(db.data);
  });

  ipcMain.handle('db:update', async (_, key: keyof DBData, value: any) => {
    console.log(`[DB Update] Key: ${key}, Incoming value length: ${Array.isArray(value) ? value.length : 'N/A'}`);
    (db.data as any)[key] = value;
    await db.write();
    return cloneDBData(db.data);
  });

  ipcMain.handle('db:replace-all', async (_, snapshot: Partial<DBData>) => replaceAllDBData(db, snapshot));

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
