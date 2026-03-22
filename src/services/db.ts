// src/services/db.ts
import type { DBData, AppSettings } from '../types';
import { normalizeExportDir } from '../utils/exportPath';
import { migrateLegacyTaskLogsToRecords } from './progressRecords';
import { migrateTasksToProjectModel, syncProjectTasks } from './projectMigration';

export const DB_UPDATED_EVENT = 'lifemanager:db-updated';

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

const dispatchDBUpdated = (key: keyof DBData, value: any) => {
  window.dispatchEvent(new CustomEvent(DB_UPDATED_EVENT, { detail: { key, value } }));
};

const dispatchAllDBUpdated = (data: Partial<DBData>) => {
  (Object.keys(data) as (keyof DBData)[]).forEach((key) => {
    dispatchDBUpdated(key, (data as any)[key]);
  });
};

export const getDB = async (): Promise<DBData> => {
  let data: DBData;
  if (window.electronAPI) {
    data = await window.electronAPI.dbRead();
  } else {
    // Fallback for development in browser (mock data)
    console.warn('Electron API not found, using mock data');
    data = {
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
    };
  }

  // Ensure settings exist with defaults
  if (!data.settings) {
    data.settings = DEFAULT_SETTINGS;
  } else {
    // Merge deeply to ensure new fields in future are covered
    data.settings = {
        ...DEFAULT_SETTINGS,
        ...data.settings,
        general: { ...DEFAULT_SETTINGS.general, ...data.settings.general },
        companion: { ...DEFAULT_SETTINGS.companion, ...data.settings.companion },
        schedule: { ...DEFAULT_SETTINGS.schedule, ...data.settings.schedule },
        focus: { ...DEFAULT_SETTINGS.focus, ...data.settings.focus },
        notifications: { ...DEFAULT_SETTINGS.notifications, ...data.settings.notifications },
        interface: { ...DEFAULT_SETTINGS.interface, ...data.settings.interface },
        diet: { ...DEFAULT_SETTINGS.diet, ...data.settings.diet },
    };
  }

  if (!data.dietRecords) {
    data.dietRecords = [];
  }
  if (!data.waterRecords) {
    data.waterRecords = [];
  }
  if (!data.progressRecords) {
    data.progressRecords = [];
  }
  if (!data.dailyStats) {
    data.dailyStats = [];
  }
  if (!data.sleepRecords) {
    data.sleepRecords = [];
  }

  const migratedProjects = migrateTasksToProjectModel(data.tasks || []);
  if (migratedProjects.changed) {
    data = { ...data, tasks: migratedProjects.tasks };
    if (window.electronAPI) {
      await window.electronAPI.dbUpdate('tasks', data.tasks);
      dispatchDBUpdated('tasks', data.tasks);
    }
  }

  const syncedProjects = syncProjectTasks(data.tasks || []);
  if (syncedProjects.changed) {
    data = { ...data, tasks: syncedProjects.tasks };
    if (window.electronAPI) {
      await window.electronAPI.dbUpdate('tasks', data.tasks);
      dispatchDBUpdated('tasks', data.tasks);
    }
  }

  const migrated = migrateLegacyTaskLogsToRecords(data);
  if (migrated !== data) {
    data = migrated;
    if (window.electronAPI) {
      await window.electronAPI.dbUpdate('progressRecords', data.progressRecords);
      dispatchDBUpdated('progressRecords', data.progressRecords);
    }
  }

  if (data.settings?.general) {
    const normalizedExportPath = normalizeExportDir(data.settings.general.exportPath);
    if (normalizedExportPath && normalizedExportPath !== data.settings.general.exportPath) {
      data.settings.general.exportPath = normalizedExportPath;
      if (window.electronAPI) {
        await window.electronAPI.dbUpdate('settings', data.settings);
        dispatchDBUpdated('settings', data.settings);
      }
    }
  }

  return data;
};

export const updateDB = async (key: keyof DBData, value: any): Promise<DBData> => {
  if (window.electronAPI) {
    const result = await window.electronAPI.dbUpdate(key, value);
    dispatchDBUpdated(key, value);
    return result;
  }
  dispatchDBUpdated(key, value);
  return {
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
    settings: DEFAULT_SETTINGS,
  };
};

export const replaceAllData = async (snapshot: Partial<DBData>): Promise<DBData> => {
  if (!window.electronAPI?.dbReplaceAll) {
    throw new Error('dbReplaceAll is unavailable');
  }

  const result = await window.electronAPI.dbReplaceAll(snapshot);
  dispatchAllDBUpdated(result);
  return result;
};

export const clearAllData = async (opts?: { keepSettings?: boolean }): Promise<DBData> => {
  const keepSettings = opts?.keepSettings !== false;

  if (window.electronAPI?.dbClearAll) {
    const result = await window.electronAPI.dbClearAll({ keepSettings });
    dispatchAllDBUpdated(result);
    return result;
  }

  const empty: DBData = {
    tasks: [],
    habits: [],
    habitRecords: [],
    focusLogs: [],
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
    ...(keepSettings ? { settings: DEFAULT_SETTINGS } : {}),
  };

  dispatchAllDBUpdated(empty);

  return empty;
};
