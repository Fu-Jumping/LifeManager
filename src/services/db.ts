// src/services/db.ts
import type { DBData } from '../types';
import type { SyncApplyResult, SyncRecordEnvelope } from '../types/sync';
import {
  DEFAULT_DEVICE_SETTINGS,
  DEFAULT_SETTINGS,
  DEFAULT_USER_SETTINGS,
  mergeSettings,
  normalizeSettings,
} from '../shared/settings';
import {
  EXPANDED_SYNC_COLLECTION_KEYS,
  normalizeExpandedSyncCollections,
} from '../shared/expandedSyncNormalization';
import { normalizeExportDir } from '../utils/exportPath';
import { migrateLegacyTaskLogsToRecords } from './progressRecords';
import { migrateTasksToProjectModel, syncProjectTasks } from './projectMigration';
import { migrateLegacyRecurringTaskInstances } from './recurringTasks';
import { DB_UPDATED_EVENT, dispatchAllDBUpdated, dispatchDBUpdated } from './dbEvents';

export {
  DB_UPDATED_EVENT,
  DEFAULT_DEVICE_SETTINGS,
  DEFAULT_SETTINGS,
  DEFAULT_USER_SETTINGS,
  mergeSettings,
  normalizeSettings,
};

const ensureArray = <T>(value: T[] | undefined | null): T[] => Array.isArray(value) ? value : [];

const isDeepEqual = (left: unknown, right: unknown): boolean => {
  if (Object.is(left, right)) {
    return true;
  }

  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) {
      return false;
    }

    return left.every((item, index) => isDeepEqual(item, right[index]));
  }

  if (
    left &&
    right &&
    typeof left === 'object' &&
    typeof right === 'object'
  ) {
    const leftEntries = Object.entries(left as Record<string, unknown>).sort(
      ([leftKey], [rightKey]) => leftKey.localeCompare(rightKey),
    );
    const rightEntries = Object.entries(right as Record<string, unknown>).sort(
      ([leftKey], [rightKey]) => leftKey.localeCompare(rightKey),
    );

    if (leftEntries.length !== rightEntries.length) {
      return false;
    }

    return leftEntries.every(([leftKey, leftValue], index) => {
      const [rightKey, rightValue] = rightEntries[index] ?? [];
      return leftKey === rightKey && isDeepEqual(leftValue, rightValue);
    });
  }

  return false;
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
      taskOccurrences: [],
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
    };
  }
  const canPersistUpdates = Boolean(window.electronAPI?.dbUpdate);

  const persistedExpandedCollections = new Set(
    EXPANDED_SYNC_COLLECTION_KEYS.filter((key) =>
      Object.prototype.hasOwnProperty.call(data, key),
    ),
  );

  // Ensure settings exist with defaults
  data.settings = normalizeSettings(data.settings).settings;

  if (!data.dietRecords) {
    data.dietRecords = [];
  }
  if (!data.waterRecords) {
    data.waterRecords = [];
  }
  if (!data.progressRecords) {
    data.progressRecords = [];
  }
  if (!data.taskOccurrences) {
    data.taskOccurrences = [];
  }
  if (!data.dailyStats) {
    data.dailyStats = [];
  }
  if (!data.sleepRecords) {
    data.sleepRecords = [];
  }
  if (!data.dietFavorites) {
    data.dietFavorites = [];
  }
  data.tasks = ensureArray(data.tasks);
  data.habits = ensureArray(data.habits);
  data.habitRecords = ensureArray(data.habitRecords);
  data.focusLogs = ensureArray(data.focusLogs);
  data.countdowns = ensureArray(data.countdowns);
  data.courses = ensureArray(data.courses);
  data.courseExceptions = ensureArray(data.courseExceptions);
  data.semesters = ensureArray(data.semesters);
  data.weeklyReviews = ensureArray(data.weeklyReviews);

  const expandedCollections = normalizeExpandedSyncCollections(
    data,
    data.settings?.diet?.dailyWaterGoal ?? 2000,
  );
  for (const key of EXPANDED_SYNC_COLLECTION_KEYS) {
    if (isDeepEqual(data[key], expandedCollections[key])) {
      continue;
    }

    data = {
      ...data,
      [key]: expandedCollections[key],
    };
    if (
      !persistedExpandedCollections.has(key) &&
      Array.isArray(expandedCollections[key]) &&
      expandedCollections[key].length === 0
    ) {
      continue;
    }

    if (canPersistUpdates) {
      await window.electronAPI.dbUpdate(key, expandedCollections[key]);
      dispatchDBUpdated(key, expandedCollections[key]);
    }
  }

  const migratedProjects = migrateTasksToProjectModel(data.tasks || []);
  if (migratedProjects.changed) {
    data = { ...data, tasks: migratedProjects.tasks };
    if (canPersistUpdates) {
      await window.electronAPI.dbUpdate('tasks', data.tasks);
      dispatchDBUpdated('tasks', data.tasks);
    }
  }

  const syncedProjects = syncProjectTasks(data.tasks || []);
  if (syncedProjects.changed) {
    data = { ...data, tasks: syncedProjects.tasks };
    if (canPersistUpdates) {
      await window.electronAPI.dbUpdate('tasks', data.tasks);
      dispatchDBUpdated('tasks', data.tasks);
    }
  }

  const migrated = migrateLegacyTaskLogsToRecords(data);
  if (migrated !== data) {
    data = migrated;
    if (canPersistUpdates) {
      await window.electronAPI.dbUpdate('progressRecords', data.progressRecords);
      dispatchDBUpdated('progressRecords', data.progressRecords);
    }
  }

  const migratedRecurringTasks = migrateLegacyRecurringTaskInstances(data);
  if (migratedRecurringTasks.changed) {
    data = {
      ...data,
      tasks: migratedRecurringTasks.tasks,
      taskOccurrences: migratedRecurringTasks.taskOccurrences,
    };
    if (canPersistUpdates) {
      await window.electronAPI.dbUpdate('tasks', data.tasks);
      dispatchDBUpdated('tasks', data.tasks);
      await window.electronAPI.dbUpdate('taskOccurrences', data.taskOccurrences);
      dispatchDBUpdated('taskOccurrences', data.taskOccurrences);
    }
  }

  if (data.settings?.general) {
    // exportPath points to a local filesystem directory and must remain device-local.
    const normalizedExportPath = normalizeExportDir(data.settings.general.exportPath);
    if (normalizedExportPath && normalizedExportPath !== data.settings.general.exportPath) {
      data.settings.general.exportPath = normalizedExportPath;
      if (canPersistUpdates) {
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
    taskOccurrences: [],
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

export const applySyncRecords = async (
  records: SyncRecordEnvelope[],
): Promise<SyncApplyResult> => {
  if (!window.electronAPI?.dbApplySyncRecords) {
    throw new Error('dbApplySyncRecords is unavailable');
  }

  const result = await window.electronAPI.dbApplySyncRecords(records);
  if (result.appliedCount > 0) {
    dispatchAllDBUpdated(result.snapshot);
  }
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
    taskOccurrences: [],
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
    dietFavorites: [],
    waterRecords: [],
    ...(keepSettings ? { settings: DEFAULT_SETTINGS } : {}),
  };

  dispatchAllDBUpdated(empty);

  return empty;
};
