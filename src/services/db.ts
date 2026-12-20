// src/services/db.ts
import type { DBData } from '../types';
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
import { formatLogicalDate } from '../utils/logicalDate';
import { migrateLegacyTaskLogsToRecords } from './progressRecords';
import { migrateTasksToProjectModel, syncProjectTasks } from './projectMigration';
import { migrateLegacyRecurringTaskInstances } from './recurringTasks';
import { DB_UPDATED_EVENT, dispatchAllDBUpdated, dispatchDBUpdated } from './dbEvents';
import { invalidateRawDbSnapshot, readRawDbSnapshot } from './dbSnapshot';
import { isDevRuntime } from './devEnv';
import {
  getExternalAgentWriteBlockedMessage,
  isExternalAgentWriteBlocked,
} from './externalAgentLeaseState';
import { enqueueCollectionOp } from '../utils/commandQueue';
import { showGlobalToast } from './globalToast';

export {
  DB_UPDATED_EVENT,
  DEFAULT_DEVICE_SETTINGS,
  DEFAULT_SETTINGS,
  DEFAULT_USER_SETTINGS,
  mergeSettings,
  normalizeSettings,
};

const assertExternalAgentWriteAllowed = (): void => {
  if (!isExternalAgentWriteBlocked()) {
    return;
  }

  const blockedMessage = getExternalAgentWriteBlockedMessage();
  showGlobalToast({
    type: 'warning',
    content: blockedMessage,
    duration: 2.5,
    key: 'external-agent-write-blocked',
  });
  const error = new Error(blockedMessage) as Error & { code?: string };
  error.code = 'EXTERNAL_WRITE_LEASE_ACTIVE';
  throw error;
};

const ensureArray = <T>(value: T[] | undefined | null): T[] => Array.isArray(value) ? value : [];

const getComparableObjectEntries = (value: Record<string, unknown>) => (
  Object.entries(value)
    .filter(([, entryValue]) => entryValue !== undefined)
    .sort(([leftKey], [rightKey]) => leftKey.localeCompare(rightKey))
);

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
    const leftEntries = getComparableObjectEntries(left as Record<string, unknown>);
    const rightEntries = getComparableObjectEntries(right as Record<string, unknown>);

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

const getVisualFixtureDb = async (): Promise<DBData | null> => {
  if (!isDevRuntime() || typeof window === 'undefined') {
    return null;
  }

  const params = new URLSearchParams(window.location.search);
  const visualPage = params.get('lmVisualPage');
  const visualPreview = params.get('lmVisualPreview');

  if (
    visualPage !== 'daily-summary'
    && visualPage !== 'calendar'
    && visualPage !== 'journals'
    && visualPage !== 'task-manager'
    && visualPage !== 'project-companion-progress'
    && visualPage !== 'project-companion-habits'
    && visualPage !== 'project-companion-countdowns'
    && visualPage !== 'health-sleep'
    && visualPage !== 'health-diet'
    && visualPreview !== 'daily-summary-export'
  ) {
    return null;
  }

  if (visualPage === 'daily-summary') {
    const homeFixtures = await import('../test/homeV1Fixture');
    return homeFixtures.buildHomeV1FixtureDb();
  }

  if (visualPage === 'calendar' && params.get('lmVisualCalendarInteraction') === '1') {
    const calendarQaFixtures = await import('../test/visualFixtures');
    return calendarQaFixtures.buildVisualCalendarInteractionQaDb();
  }

  if (visualPage === 'calendar' && params.get('lmVisualCalendarProgress') === '1') {
    const calendarQaFixtures = await import('../test/visualFixtures');
    return calendarQaFixtures.buildVisualCalendarPaperQaDb();
  }

  const fixtures = await import('../test/visualFixtures');
  let data: DBData;

  if (visualPage === 'health-sleep' || visualPage === 'health-diet') {
    data = fixtures.buildVisualHealthDb();
  } else if (visualPage === 'task-manager') {
    data = fixtures.buildVisualTaskManagerDb();
  } else if (
    visualPage === 'project-companion-progress'
    || visualPage === 'project-companion-habits'
    || visualPage === 'project-companion-countdowns'
  ) {
    data = fixtures.buildVisualProjectCompanionDb();
  } else {
    data = fixtures.buildVisualCalendarDb();
  }

  if (visualPage === 'task-manager' && params.get('lmVisualRecycleEmpty') === '1') {
    data.tasks = data.tasks.filter((task) => !task.deletedAt);
  }

  if (visualPage === 'journals') {
    data.journals = {
      '2026-05-10': {
        date: '2026-05-10',
        lifeLog: '今天完成了阶段性复盘，并整理了下一步计划。',
        showInLibrary: true,
        updatedAt: '2026-05-10T08:00:00.000Z',
      },
    };
  }

  return data;
};

export const getDB = async (): Promise<DBData> => {
  let data: DBData;
  const visualFixtureDb = await getVisualFixtureDb();
  if (visualFixtureDb) {
    data = visualFixtureDb;
  } else {
    const rawSnapshot = await readRawDbSnapshot();
    if (rawSnapshot) {
      data = rawSnapshot as DBData;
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
        aiChatSessions: [],
        aiChatMessages: [],
        aiActionProposals: [],
        aiActionExecutions: [],
        aiAssistantProfiles: [],
        aiExternalToolConfigs: [],
      };
    }
  }
  const canPersistUpdates = Boolean(window.electronAPI?.dbUpdate) && !isExternalAgentWriteBlocked();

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
  if (!data.aiChatSessions) {
    data.aiChatSessions = [];
  }
  if (!data.aiChatMessages) {
    data.aiChatMessages = [];
  }
  if (!data.aiActionProposals) {
    data.aiActionProposals = [];
  }
  if (!data.aiActionExecutions) {
    data.aiActionExecutions = [];
  }
  if (!data.aiAssistantProfiles) {
    data.aiAssistantProfiles = [];
  }
  if (!data.aiExternalToolConfigs) {
    data.aiExternalToolConfigs = [];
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
      await enqueueCollectionOp(key, async () => {
        await window.electronAPI.dbUpdate(key, expandedCollections[key]);
        invalidateRawDbSnapshot();
        dispatchDBUpdated(key, expandedCollections[key]);
      });
    }
  }

  const dayStartHour = data.settings?.schedule?.dayStartHour ?? 0;
  const logicalToday = formatLogicalDate(undefined, dayStartHour);

  const migratedProjects = migrateTasksToProjectModel(data.tasks || [], logicalToday, dayStartHour);
  if (migratedProjects.changed) {
    data = { ...data, tasks: migratedProjects.tasks };
    if (canPersistUpdates) {
      await enqueueCollectionOp('tasks', async () => {
        await window.electronAPI.dbUpdate('tasks', data.tasks);
        invalidateRawDbSnapshot();
        dispatchDBUpdated('tasks', data.tasks);
      });
    }
  }

  const syncedProjects = syncProjectTasks(data.tasks || [], logicalToday, dayStartHour);
  if (syncedProjects.changed) {
    data = { ...data, tasks: syncedProjects.tasks };
    if (canPersistUpdates) {
      await enqueueCollectionOp('tasks', async () => {
        await window.electronAPI.dbUpdate('tasks', data.tasks);
        invalidateRawDbSnapshot();
        dispatchDBUpdated('tasks', data.tasks);
      });
    }
  }

  const migrated = migrateLegacyTaskLogsToRecords(data);
  if (migrated !== data) {
    data = migrated;
    if (canPersistUpdates) {
      await enqueueCollectionOp('progressRecords', async () => {
        await window.electronAPI.dbUpdate('progressRecords', data.progressRecords);
        invalidateRawDbSnapshot();
        dispatchDBUpdated('progressRecords', data.progressRecords);
      });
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
      await enqueueCollectionOp('tasks', async () => {
        await window.electronAPI.dbUpdate('tasks', data.tasks);
        invalidateRawDbSnapshot();
        dispatchDBUpdated('tasks', data.tasks);
      });
      await enqueueCollectionOp('taskOccurrences', async () => {
        await window.electronAPI.dbUpdate('taskOccurrences', data.taskOccurrences);
        invalidateRawDbSnapshot();
        dispatchDBUpdated('taskOccurrences', data.taskOccurrences);
      });
    }
  }

  if (data.settings?.general) {
    // exportPath points to a local filesystem directory and must remain device-local.
    const normalizedExportPath = normalizeExportDir(data.settings.general.exportPath);
    if (normalizedExportPath && normalizedExportPath !== data.settings.general.exportPath) {
      data.settings.general.exportPath = normalizedExportPath;
      if (canPersistUpdates) {
        await enqueueCollectionOp('settings', async () => {
          await window.electronAPI.dbUpdate('settings', data.settings);
          invalidateRawDbSnapshot();
          dispatchDBUpdated('settings', data.settings);
        });
      }
    }
  }

  return data;
};

export const prewarmDB = async (): Promise<DBData> => getDB();

export const updateDB = async (key: keyof DBData, value: any): Promise<DBData> => {
  assertExternalAgentWriteAllowed();

  if (window.electronAPI?.dbUpdate) {
    const result = await window.electronAPI.dbUpdate(key, value);
    invalidateRawDbSnapshot();
    dispatchDBUpdated(key, value);
    return result;
  }

  throw new Error('Database persistence is unavailable');
};

export const replaceAllData = async (snapshot: Partial<DBData>): Promise<DBData> => {
  assertExternalAgentWriteAllowed();

  if (!window.electronAPI?.dbReplaceAll) {
    throw new Error('dbReplaceAll is unavailable');
  }

  const result = await window.electronAPI.dbReplaceAll(snapshot);
  invalidateRawDbSnapshot();
  dispatchAllDBUpdated(result);
  return result;
};

export const clearAllData = async (opts?: { keepSettings?: boolean }): Promise<DBData> => {
  assertExternalAgentWriteAllowed();

  const keepSettings = opts?.keepSettings !== false;

  if (window.electronAPI?.dbClearAll) {
    const result = await window.electronAPI.dbClearAll({ keepSettings });
    invalidateRawDbSnapshot();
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
    aiChatSessions: [],
    aiChatMessages: [],
    aiActionProposals: [],
    aiActionExecutions: [],
    aiAssistantProfiles: [],
    aiExternalToolConfigs: [],
    ...(keepSettings ? { settings: DEFAULT_SETTINGS } : {}),
  };

  invalidateRawDbSnapshot();
  dispatchAllDBUpdated(empty);

  return empty;
};
