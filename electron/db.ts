import Database from 'better-sqlite3';
import * as electron from 'electron';
import { JSONFilePreset } from 'lowdb/node';
import type { Low } from 'lowdb';
import fs from 'fs';
import path from 'path';
import type { WebContents as ElectronWebContents } from 'electron';
import type { AppSettings, AppSettingsPatch, DailyJournal, DBData, FocusLog, Habit, HabitRecord, Task } from '../src/types';
import type {
  DBGenerationSnapshot,
  DBUpdateOptions,
  DBWriteConflictMode,
  DBWriteOptions,
} from '../src/types/electronApi';
import {
  mergeSettings,
  mergeSettingsPatch,
} from '../src/shared/settings';
import { normalizeExpandedSyncCollections } from '../src/shared/expandedSyncNormalization';
import { migrateTasksToProjectModel, syncProjectTasks } from '../src/services/projectMigration';
import { cleanupOrphanedTaskDependentsInCollections } from '../src/shared/taskCleanup';
import { formatLogicalDate, normalizeDayStartHour } from '../src/utils/logicalDate';
import {
  archiveCorruptSqliteFile,
  isEmptyOrphanSqliteDb,
  migrateJsonToSqlite,
} from './storage/jsonMigrator';
import {
  removeSqliteSidecarsWithRetrySync,
  rmSyncWithTransientRetry,
  runFsOpWithTransientRetrySync,
} from './storage/fsRetry';
import { getSharedFtsIndexRepository } from './storage/ftsIndexRepository';
import {
  ARRAY_COLLECTIONS,
  DB_COLLECTIONS,
  REQUIRED_SQLITE_SWAP_TABLES,
  SCHEMA_VERSION,
  V2_ENTITY_TABLE_NAMES,
  readSchemaVersion,
} from './storage/schema';

export { REQUIRED_SQLITE_SWAP_TABLES };
import { DANGEROUS_OBJECT_KEYS, deduplicateEntityCollections } from './storage/collectionCodec';
import {
  isSqliteBusyOrLockedError,
  isSqliteCorruptError,
  isSqliteSchemaVersionTooNewError,
} from './storage/sqliteErrors';
import { SqliteStore } from './storage/sqliteStore';
import { cancelAllAIRuns } from './ai/runCancellation';
import type { ExternalWriteLeaseGuard } from './external/bridgeContract';
import { renameWithTransientRetrySync } from './external/discovery';
import { assertMainWindowSender } from './ipcSenderGuard';
import * as ipcSenderGuardModule from './ipcSenderGuard';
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
const DB_COLLECTION_SET = new Set<string>(DB_COLLECTIONS);
const ARRAY_COLLECTION_SET = new Set<string>(ARRAY_COLLECTIONS);

const assertValidDBCollectionKey = (key: unknown, channel: string): keyof DBData => {
  if (typeof key !== 'string' || !DB_COLLECTION_SET.has(key)) {
    throw new Error(`Invalid DB collection key for ${channel}: ${String(key)}`);
  }
  return key as keyof DBData;
};

const assertValidDBCollectionValue = (
  key: keyof DBData,
  value: unknown,
  channel: string,
): void => {
  if (ARRAY_COLLECTION_SET.has(key)) {
    if (!Array.isArray(value) || !value.every(isPlainObject)) {
      throw new Error(
        `Invalid collection value for ${channel} (${String(key)}): expected array of plain objects`,
      );
    }
    return;
  }
  if (key === 'journals') {
    if (!isPlainObject(value) || !Object.values(value).every(isPlainObject)) {
      throw new Error(
        `Invalid collection value for ${channel} (journals): expected plain object map`,
      );
    }
    return;
  }
  if (key === 'settings') {
    if (value !== undefined && !isPlainObject(value)) {
      throw new Error(
        `Invalid collection value for ${channel} (settings): expected plain object or undefined`,
      );
    }
  }
};

const cloneDBValue = <T>(value: T): T => {
  if (value === undefined) return value;

  try {
    return structuredClone(value);
  } catch {
    return JSON.parse(JSON.stringify(value)) as T;
  }
};

const cloneDBData = (data: DBData): DBData => cloneDBValue(data);

export const isDBValueEqual = (left: unknown, right: unknown): boolean => {
  if (Object.is(left, right)) {
    return true;
  }
  if (typeof left === 'number' && typeof right === 'number') {
    return left === right || (Number.isNaN(left) && Number.isNaN(right));
  }
  if (left === null || right === null || typeof left !== 'object' || typeof right !== 'object') {
    return false;
  }
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) {
      return false;
    }
    for (let index = 0; index < left.length; index += 1) {
      if (!isDBValueEqual(left[index], right[index])) {
        return false;
      }
    }
    return true;
  }
  const leftRecord = left as Record<string, unknown>;
  const rightRecord = right as Record<string, unknown>;
  const leftKeys = Object.keys(leftRecord).filter((key) => leftRecord[key] !== undefined);
  const rightKeys = Object.keys(rightRecord).filter((key) => rightRecord[key] !== undefined);
  if (leftKeys.length !== rightKeys.length) {
    return false;
  }
  for (const key of leftKeys) {
    if (!Object.prototype.hasOwnProperty.call(rightRecord, key) || rightRecord[key] === undefined) {
      return false;
    }
    if (!isDBValueEqual(leftRecord[key], rightRecord[key])) {
      return false;
    }
  }
  return true;
};

const resolveWindowRoleForDb = (
  sender: ElectronWebContents | null | undefined,
): 'main' | 'focus-floating' | 'focus-lock-overlay' | 'notes-export' | 'summary-export' | 'unknown' => {
  if (!sender) {
    return 'unknown';
  }
  try {
    const resolver = ipcSenderGuardModule.resolveWindowSenderRole;
    if (typeof resolver === 'function') {
      return resolver(sender);
    }
  } catch {
    // Vitest partial mock 未导出 resolveWindowSenderRole 时按 fail-closed 处理
  }
  return 'unknown';
};

export const broadcastDBUpdated = <K extends keyof DBData>(
  sender: ElectronWebContents | null,
  key: K,
  value: DBData[K],
) => {
  if (!BrowserWindow || typeof BrowserWindow.getAllWindows !== 'function') {
    return;
  }

  const targetWindows = BrowserWindow.getAllWindows().filter((window) => {
    if (!window || window.isDestroyed?.()) return false;
    const contents = window.webContents;
    if (!contents || contents.isDestroyed?.()) return false;
    if (sender && contents === sender) return false;
    const role = resolveWindowRoleForDb(contents);
    if (role === 'main') return true;
    if (role === 'focus-floating') return key === 'settings';
    return false;
  });

  if (targetWindows.length === 0) {
    return;
  }

  const payload = {
    key,
    value: cloneDBValue(value),
  };

  targetWindows.forEach((window) => {
    try {
      const contents = window.webContents;
      if (!contents || contents.isDestroyed?.()) return;
      contents.send(DB_UPDATED_CHANNEL, payload);
    } catch (error) {
      console.warn('[DB] broadcastDBUpdated failed for window:', error);
    }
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

const normalizeJournal = (
  dateKey: string,
  journal: DailyJournal,
  fallbackIso: string,
): DailyJournal => ({
  date: dateKey,
  lifeLog: typeof journal.lifeLog === 'string' ? journal.lifeLog : '',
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
  aiMemoryCards: [],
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

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isJournalMap = (value: unknown): value is DBData['journals'] =>
  isPlainObject(value);

const RECYCLE_BIN_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;

export const purgeExpiredDeletedTasks = (
  tasks: Task[],
  nowMs = Date.now(),
  retentionMs = RECYCLE_BIN_RETENTION_MS,
): { tasks: Task[]; purgedCount: number } => {
  if (!Array.isArray(tasks) || tasks.length === 0) {
    return { tasks, purgedCount: 0 };
  }
  let purgedCount = 0;
  const kept = tasks.filter((task) => {
    if (!task || typeof task.deletedAt !== 'string' || !task.deletedAt.trim()) {
      return true;
    }
    const deletedAtMs = Date.parse(task.deletedAt);
    if (!Number.isFinite(deletedAtMs)) {
      return true;
    }
    if (nowMs - deletedAtMs > retentionMs) {
      purgedCount += 1;
      return false;
    }
    return true;
  });
  return purgedCount > 0 ? { tasks: kept, purgedCount } : { tasks, purgedCount: 0 };
};

export const purgeExpiredDeletedTasksInMainDB = async (
  nowMs = Date.now(),
  retentionMs = RECYCLE_BIN_RETENTION_MS,
): Promise<number> => {
  if (!db) {
    return 0;
  }
  return mutateMainDB(
    (draft) => {
      const purged = purgeExpiredDeletedTasks(draft.tasks, nowMs, retentionMs);
      if (purged.purgedCount === 0) {
        return { changedKeys: [], result: 0 };
      }
      const cleanedDependents = cleanupOrphanedTaskDependentsInCollections({
        remainingTaskIds: new Set(purged.tasks.map((task) => task.id)),
        progressRecords: draft.progressRecords ?? [],
        taskOccurrences: draft.taskOccurrences ?? [],
        courses: draft.courses ?? [],
        focusLogs: draft.focusLogs ?? [],
        tasks: purged.tasks,
      });
      const changedKeys: Array<keyof DBData> = ['tasks'];
      draft.tasks = cleanedDependents.tasksChanged ? cleanedDependents.tasks : purged.tasks;
      if (cleanedDependents.progressRecordsChanged) {
        draft.progressRecords = cleanedDependents.progressRecords;
        changedKeys.push('progressRecords');
      }
      if (cleanedDependents.taskOccurrencesChanged) {
        draft.taskOccurrences = cleanedDependents.taskOccurrences;
        changedKeys.push('taskOccurrences');
      }
      if (cleanedDependents.coursesChanged) {
        draft.courses = cleanedDependents.courses;
        changedKeys.push('courses');
      }
      if (cleanedDependents.focusLogsChanged) {
        draft.focusLogs = cleanedDependents.focusLogs;
        changedKeys.push('focusLogs');
      }
      return { changedKeys, result: purged.purgedCount };
    },
    {
      channel: 'db:purge-expired-deleted-tasks',
      bypassExternalWriteLeaseGuard: true,
    },
  );
};

const sanitizeTaskProgressConfig = (
  progressConfig: Task['progressConfig'],
): { progressConfig: Task['progressConfig']; changed: boolean } => {
  if (!progressConfig || typeof progressConfig !== 'object') {
    return { progressConfig, changed: false };
  }
  const rawCurrent = progressConfig.currentCount;
  const hasCurrent = rawCurrent !== undefined;
  const finiteCurrentCount =
    typeof rawCurrent === 'number' && Number.isFinite(rawCurrent) && rawCurrent >= 0
      ? rawCurrent
      : 0;

  const rawTotal = progressConfig.total;
  const legacyTarget = (progressConfig as unknown as { targetCount?: unknown }).targetCount;
  const hasValidTotal = typeof rawTotal === 'number' && Number.isFinite(rawTotal) && rawTotal > 0;
  const nextTotal = hasValidTotal
    ? rawTotal
    : typeof legacyTarget === 'number' && Number.isFinite(legacyTarget) && legacyTarget > 0
      ? legacyTarget
      : Math.max(1, finiteCurrentCount);

  const currentChanged = hasCurrent ? rawCurrent !== finiteCurrentCount : false;
  const totalChanged = !hasValidTotal;

  if (!currentChanged && !totalChanged) {
    return { progressConfig, changed: false };
  }

  return {
    progressConfig: {
      ...progressConfig,
      total: nextTotal,
      ...(currentChanged ? { currentCount: finiteCurrentCount } : {}),
    },
    changed: true,
  };
};

const applyTaskMigrations = (
  tasks: Task[],
  dayStartHour?: number,
): { tasks: Task[]; changed: boolean } => {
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

    if (updated.progressConfig) {
      const sanitizedProgress = sanitizeTaskProgressConfig(updated.progressConfig);
      if (sanitizedProgress.changed) {
        updated.progressConfig = sanitizedProgress.progressConfig;
        changed = true;
      }
    }

    return updated;
  });

  const logicalToday = formatLogicalDate(undefined, dayStartHour);
  const migratedProjects = migrateTasksToProjectModel(nextTasks, logicalToday, dayStartHour);
  if (migratedProjects.changed) {
    nextTasks = migratedProjects.tasks;
    changed = true;
  }

  const syncedProjects = syncProjectTasks(nextTasks, logicalToday, dayStartHour);
  if (syncedProjects.changed) {
    nextTasks = syncedProjects.tasks;
    changed = true;
  }

  return { tasks: nextTasks, changed };
};

const filterPlainObjects = <T>(value: unknown): T[] =>
  Array.isArray(value) ? (value.filter(isPlainObject) as unknown as T[]) : [];

const normalizeSnapshot = (
  rawSnapshot: Partial<DBData>,
  requireCoreArrays: boolean,
  options: { deduplicateAllEntityIds?: boolean } = {},
): DBData => {
  if (!isPlainObject(rawSnapshot)) {
    if (requireCoreArrays) {
      throw new Error('Invalid data format');
    }
    rawSnapshot = {};
  }

  if (requireCoreArrays && (!Array.isArray(rawSnapshot.tasks) || !Array.isArray(rawSnapshot.habits))) {
    throw new Error('Invalid data format');
  }

  const snapshot = options.deduplicateAllEntityIds
    ? deduplicateEntityCollections(rawSnapshot)
    : rawSnapshot;

  const metadataFallbackIso = new Date().toISOString();
  const settings = mergeSettings(snapshot.settings);
  const hasTasksArray = Array.isArray(snapshot.tasks);
  const migratedTasks = applyTaskMigrations(
    filterPlainObjects<Task>(snapshot.tasks),
    settings.schedule?.dayStartHour,
  );
  const expandedCollections = normalizeExpandedSyncCollections(
    snapshot,
    settings.diet.dailyWaterGoal,
  );

  let tasks = migratedTasks.tasks;
  let progressRecords = filterPlainObjects<NonNullable<DBData['progressRecords']>[number]>(snapshot.progressRecords);
  let taskOccurrences = filterPlainObjects<NonNullable<DBData['taskOccurrences']>[number]>(snapshot.taskOccurrences);
  let courses = expandedCollections.courses;
  let focusLogs = filterPlainObjects<FocusLog>(snapshot.focusLogs);

  if (
    hasTasksArray
    && (
      progressRecords.length > 0
      || taskOccurrences.length > 0
      || courses.length > 0
      || focusLogs.length > 0
      || tasks.length > 0
    )
  ) {
    const cleanedDependents = cleanupOrphanedTaskDependentsInCollections({
      remainingTaskIds: new Set(tasks.map((task) => task.id)),
      progressRecords,
      taskOccurrences,
      courses,
      focusLogs,
      tasks,
    });
    if (cleanedDependents.progressRecordsChanged) {
      progressRecords = cleanedDependents.progressRecords;
    }
    if (cleanedDependents.taskOccurrencesChanged) {
      taskOccurrences = cleanedDependents.taskOccurrences;
    }
    if (cleanedDependents.coursesChanged) {
      courses = cleanedDependents.courses;
    }
    if (cleanedDependents.focusLogsChanged) {
      focusLogs = cleanedDependents.focusLogs;
    }
    if (cleanedDependents.tasksChanged) {
      tasks = cleanedDependents.tasks;
    }
  }

  const normalized: DBData = {
    ...createEmptyData(),
    ...snapshot,
    ...expandedCollections,
    courses,
    tasks: tasks as DBData['tasks'],
    habits: filterPlainObjects<Habit>(snapshot.habits).map((habit) =>
      normalizeHabit(habit, metadataFallbackIso),
    ),
    habitRecords: filterPlainObjects<HabitRecord>(snapshot.habitRecords).map((record) =>
      normalizeHabitRecord(record, metadataFallbackIso),
    ),
    focusLogs: focusLogs.map((log) =>
      normalizeFocusLog(log, metadataFallbackIso),
    ),
    progressRecords,
    taskOccurrences,
    countdowns: filterPlainObjects<DBData['countdowns'][number]>(snapshot.countdowns),
    journals: isJournalMap(snapshot.journals)
      ? Object.fromEntries(
          Object.entries(snapshot.journals)
            .filter(([date, journal]) => !DANGEROUS_OBJECT_KEYS.has(date) && isPlainObject(journal))
            .map(([date, journal]) => [date, normalizeJournal(date, journal as unknown as DailyJournal, metadataFallbackIso)]),
        )
      : {},
    dailyStats: filterPlainObjects<NonNullable<DBData['dailyStats']>[number]>(snapshot.dailyStats),
    aiMemoryCards: filterPlainObjects<NonNullable<DBData['aiMemoryCards']>[number]>(snapshot.aiMemoryCards),
    aiChatSessions: filterPlainObjects<NonNullable<DBData['aiChatSessions']>[number]>(snapshot.aiChatSessions),
    aiChatMessages: filterPlainObjects<NonNullable<DBData['aiChatMessages']>[number]>(snapshot.aiChatMessages),
    aiActionProposals: filterPlainObjects<NonNullable<DBData['aiActionProposals']>[number]>(snapshot.aiActionProposals),
    aiActionExecutions: filterPlainObjects<NonNullable<DBData['aiActionExecutions']>[number]>(snapshot.aiActionExecutions),
    aiAssistantProfiles: filterPlainObjects<NonNullable<DBData['aiAssistantProfiles']>[number]>(snapshot.aiAssistantProfiles),
    aiExternalToolConfigs: filterPlainObjects<NonNullable<DBData['aiExternalToolConfigs']>[number]>(snapshot.aiExternalToolConfigs),
    reflectionLetters: filterPlainObjects<NonNullable<DBData['reflectionLetters']>[number]>(snapshot.reflectionLetters),
    settings,
  };

  return options.deduplicateAllEntityIds
    ? deduplicateEntityCollections(normalized)
    : normalized;
};

export const normalizeStoredDBSnapshot = (snapshot: Partial<DBData>): DBData =>
  normalizeSnapshot(snapshot, false, { deduplicateAllEntityIds: true });

export const normalizeImportedDBSnapshot = (snapshot: Partial<DBData>): DBData =>
  normalizeSnapshot(snapshot, true, { deduplicateAllEntityIds: true });

const RELATIONAL_OR_STRUCTURAL_COLLECTIONS = new Set<keyof DBData>([
  'tasks',
  'progressRecords',
  'taskOccurrences',
  'courses',
  'focusLogs',
  'settings',
]);

const EXPANDED_INDEPENDENT_COLLECTIONS = new Set<keyof DBData>([
  'courseExceptions',
  'semesters',
  'weeklyReviews',
  'sleepRecords',
  'dietRecords',
  'dietFavorites',
  'waterRecords',
]);

const SIMPLE_INDEPENDENT_ENTITY_COLLECTIONS = new Set<keyof DBData>([
  'countdowns',
  'dailyStats',
  'reflectionLetters',
  'aiMemoryCards',
  'aiChatSessions',
  'aiChatMessages',
  'aiActionProposals',
  'aiActionExecutions',
  'aiAssistantProfiles',
  'aiExternalToolConfigs',
]);

const INDEPENDENT_COLLECTIONS = new Set<keyof DBData>([
  ...EXPANDED_INDEPENDENT_COLLECTIONS,
  'habits',
  'habitRecords',
  'journals',
  ...SIMPLE_INDEPENDENT_ENTITY_COLLECTIONS,
]);

export const normalizeUpdatedCollections = (
  draft: DBData,
  changedKeys: ReadonlyArray<keyof DBData>,
): DBData => {
  if (changedKeys.length === 0) {
    return draft;
  }

  for (const key of changedKeys) {
    if (RELATIONAL_OR_STRUCTURAL_COLLECTIONS.has(key) || !INDEPENDENT_COLLECTIONS.has(key)) {
      return normalizeStoredDBSnapshot(draft);
    }
  }

  const nextDraft: DBData = { ...draft };
  const nextDraftRecord = nextDraft as unknown as Record<string, unknown>;
  const metadataFallbackIso = new Date().toISOString();
  const uniqueKeys = [...new Set(changedKeys)];
  const dailyWaterGoal = uniqueKeys.includes('waterRecords')
    ? mergeSettings(nextDraft.settings).diet.dailyWaterGoal
    : 2000;

  for (const key of uniqueKeys) {
    if (EXPANDED_INDEPENDENT_COLLECTIONS.has(key)) {
      const dedupedInput = deduplicateEntityCollections({
        [key]: nextDraft[key],
      } as Partial<DBData>);
      const expanded = normalizeExpandedSyncCollections(
        dedupedInput,
        dailyWaterGoal,
      );
      const normalizedItem = expanded[key as keyof typeof expanded];
      const dedupedOutput = deduplicateEntityCollections({
        [key]: normalizedItem,
      } as Partial<DBData>);
      nextDraftRecord[key] = dedupedOutput[key] ?? normalizedItem;
      continue;
    }

    if (key === 'habits') {
      const normalizedHabits = filterPlainObjects<Habit>(nextDraft.habits).map((habit) =>
        normalizeHabit(habit, metadataFallbackIso),
      );
      const deduped = deduplicateEntityCollections({ habits: normalizedHabits });
      nextDraft.habits = (deduped.habits ?? normalizedHabits) as DBData['habits'];
      continue;
    }

    if (key === 'habitRecords') {
      const normalizedHabitRecords = filterPlainObjects<HabitRecord>(nextDraft.habitRecords).map(
        (record) => normalizeHabitRecord(record, metadataFallbackIso),
      );
      const deduped = deduplicateEntityCollections({ habitRecords: normalizedHabitRecords });
      nextDraft.habitRecords = (deduped.habitRecords ?? normalizedHabitRecords) as DBData['habitRecords'];
      continue;
    }

    if (key === 'journals') {
      nextDraft.journals = isJournalMap(nextDraft.journals)
        ? Object.fromEntries(
            Object.entries(nextDraft.journals)
              .filter(([date, journal]) => !DANGEROUS_OBJECT_KEYS.has(date) && isPlainObject(journal))
              .map(([date, journal]) => [
                date,
                normalizeJournal(date, journal as unknown as DailyJournal, metadataFallbackIso),
              ]),
          )
        : {};
      continue;
    }

    if (SIMPLE_INDEPENDENT_ENTITY_COLLECTIONS.has(key)) {
      const filtered = filterPlainObjects(nextDraft[key]);
      const deduped = deduplicateEntityCollections({ [key]: filtered } as Partial<DBData>);
      nextDraftRecord[key] = deduped[key] ?? filtered;
    }
  }

  return nextDraft;
};

export interface DbLifecycleHooks {
  prepareForDestructiveChange?: (reason: 'clear-all' | 'replace-all') => Promise<void>;
  isFocusLockActive?: () => boolean;
  getFocusLockBlockedReason?: () => string;
  reconcileJournalMirror?: (journals: DBData['journals']) => Promise<void>;
  purgeExternalUndoHistory?: () => Promise<void>;
  clearFocusDeferralTray?: () => Promise<void> | void;
  clearManagedMediaDir?: (options?: { keepSettings?: boolean }) => Promise<void>;
  onDbCollectionsWritten?: (changedKeys: ReadonlyArray<keyof DBData>) => void;
  onSqliteSwapped?: () => void;
  onSqliteReopened?: () => void;
  onDatabaseCleared?: () => void;
}

const assertNotFocusLockedForDestructiveDb = (channel: string): void => {
  if (dbLifecycleHooks.isFocusLockActive?.()) {
    throw new Error(
      dbLifecycleHooks.getFocusLockBlockedReason?.()
        ?? `当前处于专注锁定中，请先解锁并结束专注后再执行此操作（${channel}）。`,
    );
  }
};

const assertTrustedDbReadSender = (event: unknown, channel: string): void => {
  const ev = event as { sender?: unknown; senderFrame?: unknown } | null | undefined;
  if (process.env.VITEST && !ev?.sender) {
    return;
  }
  let guardFn: ((evArg: unknown, ch: string) => void) | undefined;
  try {
    guardFn = ipcSenderGuardModule.assertTrustedMainOrFloatingSender as
      | ((evArg: unknown, ch: string) => void)
      | undefined;
  } catch {
    // Vitest partial module mock 未导出 assertTrustedMainOrFloatingSender 时退回 assertMainWindowSender
    guardFn = undefined;
  }
  if (typeof guardFn === 'function') {
    guardFn(ev, channel);
  } else {
    assertMainWindowSender(ev as Parameters<typeof assertMainWindowSender>[0], channel);
  }
};

const notifyDbCollectionsWritten = (changedKeys: ReadonlyArray<keyof DBData>): void => {
  if (changedKeys.length === 0) {
    return;
  }
  try {
    dbLifecycleHooks.onDbCollectionsWritten?.(changedKeys);
  } catch (error) {
    console.error('[DB Hook] onDbCollectionsWritten failed:', error);
  }
};

let db: Pick<Low<DBData>, 'data' | 'write'> | null = null;
let enqueueDBWrite = createSerialWriteQueue();
let externalWriteLeaseGuard: ExternalWriteLeaseGuard | null = null;
let dbLifecycleHooks: DbLifecycleHooks = {};

export const setExternalWriteLeaseGuard = (guard: ExternalWriteLeaseGuard | null): void => {
  externalWriteLeaseGuard = guard;
};

export const setDbLifecycleHooks = (hooks: DbLifecycleHooks): void => {
  dbLifecycleHooks = { ...hooks };
};

export const clearV2Tables = (sqliteDb: Database.Database): void => {
  const prevForeignKeys = Boolean(sqliteDb.pragma('foreign_keys', { simple: true }));
  const deleteOrder = [
    ...[
      'memory_provenance',
      'memory_items',
      'memory_audit_log',
      'user_profile_fields',
      'profile_revision_proposals',
      'agent_pending_runs',
    ].filter((name) =>
      (V2_ENTITY_TABLE_NAMES as readonly string[]).includes(name),
    ),
    'agent_committed_idempotency',
  ];
  const existingTables = new Set(
    (
      sqliteDb
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
        .all() as Array<{ name: string }>
    ).map((row) => row.name),
  );

  const runClear = sqliteDb.transaction(() => {
    for (const table of deleteOrder) {
      if (existingTables.has(table)) {
        sqliteDb.prepare(`DELETE FROM "${table}"`).run();
      }
    }
    if (existingTables.has('memory_items_fts')) {
      sqliteDb.prepare('DELETE FROM "memory_items_fts"').run();
    }
  });

  sqliteDb.pragma('foreign_keys = OFF');
  try {
    runClear();
  } finally {
    sqliteDb.pragma(`foreign_keys = ${prevForeignKeys ? 'ON' : 'OFF'}`);
  }
};

const assertNoExternalWriteLease = (channel: string): void => {
  externalWriteLeaseGuard?.(channel);
};

export const enqueueMainDBWrite = <T>(task: () => Promise<T>): Promise<T> =>
  enqueueDBWrite(task);

export const runWithMainDBWriteLock = enqueueMainDBWrite;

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
  try {
    const sqliteDb = candidate.getDatabase();
    return sqliteDb && sqliteDb.open !== false ? sqliteDb : null;
  } catch {
    return null;
  }
};

let mainDBGeneration = 0;
const collectionGenerations = new Map<keyof DBData, number>();

export const getMainDBGeneration = (): number => mainDBGeneration;

export const getCollectionGeneration = (key: keyof DBData): number =>
  collectionGenerations.get(key) ?? 0;

export const getAllCollectionGenerations = (): Partial<Record<keyof DBData, number>> => {
  const result: Partial<Record<keyof DBData, number>> = {};
  for (const key of DB_COLLECTIONS) {
    result[key] = collectionGenerations.get(key) ?? 0;
  }
  return result;
};

export const getDBGenerationSnapshot = (): DBGenerationSnapshot => ({
  mainDBGeneration,
  collectionGenerations: getAllCollectionGenerations(),
});

export const bumpCollectionGenerations = (keys: Iterable<keyof DBData>): void => {
  let anyBumped = false;
  for (const key of keys) {
    collectionGenerations.set(key, (collectionGenerations.get(key) ?? 0) + 1);
    anyBumped = true;
  }
  if (anyBumped) {
    mainDBGeneration += 1;
  }
};

export class DBGenerationConflictError extends Error {
  readonly code = 'DB_GENERATION_CONFLICT';
  readonly collectionKey: keyof DBData;
  readonly expectedGeneration: number;
  readonly actualGeneration: number;

  constructor(collectionKey: keyof DBData, expectedGeneration: number, actualGeneration: number) {
    super(
      `集合 ${String(collectionKey)} 存在并发更新冲突（期望版本 ${expectedGeneration}，当前版本 ${actualGeneration}），请刷新后重试`,
    );
    this.name = 'DBGenerationConflictError';
    this.collectionKey = collectionKey;
    this.expectedGeneration = expectedGeneration;
    this.actualGeneration = actualGeneration;
  }
}

const compareTimestampDesc = (incoming: unknown, existing: unknown): boolean => {
  const incomingTime = typeof incoming === 'string' ? Date.parse(incoming) : Number.NaN;
  const existingTime = typeof existing === 'string' ? Date.parse(existing) : Number.NaN;
  if (Number.isFinite(incomingTime) && Number.isFinite(existingTime)) {
    return incomingTime > existingTime;
  }
  if (Number.isFinite(incomingTime) && !Number.isFinite(existingTime)) {
    return true;
  }
  return false;
};

const mergeCollectionValueOnConflict = <K extends keyof DBData>(
  key: K,
  existingValue: DBData[K],
  incomingValue: unknown,
  _draft: DBData,
  expectedGeneration: number,
  actualGeneration: number,
): DBData[K] => {
  if (key === 'settings') {
    throw new DBGenerationConflictError(key, expectedGeneration, actualGeneration);
  }

  if (key === 'journals') {
    const existingMap: DBData['journals'] = isJournalMap(existingValue) ? existingValue : {};
    const incomingMap = isPlainObject(incomingValue) ? incomingValue : {};
    const merged: DBData['journals'] = {};
    for (const [dateKey, entry] of Object.entries(existingMap)) {
      if (DANGEROUS_OBJECT_KEYS.has(dateKey)) continue;
      merged[dateKey] = entry;
    }
    for (const [dateKey, entry] of Object.entries(incomingMap)) {
      if (DANGEROUS_OBJECT_KEYS.has(dateKey) || !isPlainObject(entry)) continue;
      const existingEntry = Object.prototype.hasOwnProperty.call(merged, dateKey)
        ? merged[dateKey]
        : undefined;
      if (!existingEntry || compareTimestampDesc(entry.updatedAt, existingEntry.updatedAt)) {
        merged[dateKey] = entry as unknown as DailyJournal;
      }
    }
    return merged as unknown as DBData[K];
  }

  if (key === 'dailyStats') {
    const existingList = Array.isArray(existingValue) ? existingValue : [];
    const incomingList = Array.isArray(incomingValue) ? incomingValue : [];
    const byDate = new Map<string, Record<string, unknown>>();
    for (const item of existingList) {
      if (isPlainObject(item) && typeof item.date === 'string') {
        byDate.set(item.date, item);
      }
    }
    for (const item of incomingList) {
      if (!isPlainObject(item) || typeof item.date !== 'string') continue;
      const existingItem = byDate.get(item.date);
      if (!existingItem) {
        byDate.set(item.date, item);
        continue;
      }
      const incomingDuration =
        typeof item.focusDuration === 'number' && Number.isFinite(item.focusDuration)
          ? item.focusDuration
          : Number.NEGATIVE_INFINITY;
      const existingDuration =
        typeof existingItem.focusDuration === 'number' && Number.isFinite(existingItem.focusDuration)
          ? existingItem.focusDuration
          : Number.NEGATIVE_INFINITY;
      if (incomingDuration > existingDuration) {
        byDate.set(item.date, item);
      }
    }
    return [...byDate.values()] as unknown as DBData[K];
  }

  if (Array.isArray(existingValue) && Array.isArray(incomingValue)) {
    const byId = new Map<string, Record<string, unknown>>();
    const order: string[] = [];
    for (const item of existingValue) {
      if (!isPlainObject(item) || typeof item.id !== 'string' || !item.id) {
        throw new DBGenerationConflictError(key, expectedGeneration, actualGeneration);
      }
      if (!byId.has(item.id)) {
        order.push(item.id);
      }
      byId.set(item.id, item);
    }
    for (const item of incomingValue) {
      if (!isPlainObject(item) || typeof item.id !== 'string' || !item.id) {
        throw new DBGenerationConflictError(key, expectedGeneration, actualGeneration);
      }
      const existingItem = byId.get(item.id);
      if (!existingItem) {
        order.push(item.id);
        byId.set(item.id, item);
      } else if (compareTimestampDesc(item.updatedAt, existingItem.updatedAt)) {
        byId.set(item.id, item);
      }
    }
    return order.map((id) => byId.get(id)!) as unknown as DBData[K];
  }

  throw new DBGenerationConflictError(key, expectedGeneration, actualGeneration);
};

const resolveCollectionWriteValue = <K extends keyof DBData>(
  key: K,
  incomingValue: unknown,
  draft: DBData,
  options?: { expectedGeneration?: number; conflictMode?: DBWriteConflictMode },
): DBData[K] => {
  if (typeof options?.expectedGeneration === 'number' && Number.isFinite(options.expectedGeneration)) {
    const actualGeneration = getCollectionGeneration(key);
    if (actualGeneration !== options.expectedGeneration) {
      if (options.conflictMode === 'merge-by-id') {
        return mergeCollectionValueOnConflict(
          key,
          draft[key],
          incomingValue,
          draft,
          options.expectedGeneration,
          actualGeneration,
        );
      }
      throw new DBGenerationConflictError(key, options.expectedGeneration, actualGeneration);
    }
  }

  if (key === 'settings') {
    return mergeSettingsPatch(
      draft.settings ?? mergeSettings(),
      (isPlainObject(incomingValue) ? incomingValue : undefined) as AppSettingsPatch | undefined,
    ) as DBData[K];
  }

  return incomingValue as DBData[K];
};

let backupOperationInFlight = false;

export const setBackupOperationInFlight = (active: boolean): void => {
  backupOperationInFlight = active;
};

export const isBackupOperationInFlight = (): boolean => backupOperationInFlight;

export const assertNoBackupInFlight = (): void => {
  if (backupOperationInFlight) {
    throw new Error('正在执行备份或恢复操作，请等待完成后再试');
  }
};

const commitDBDataWithRollback = async (
  targetDb: Pick<Low<DBData>, 'data' | 'write'>,
  buildNextData: (draft: DBData) => DBData,
): Promise<void> => {
  const previous = targetDb.data;
  const nextData = buildNextData(cloneDBData(previous));
  targetDb.data = nextData;

  try {
    await targetDb.write();
  } catch (error) {
    targetDb.data = previous;
    throw error;
  }
};

export interface MutateMainDBOptions {
  channel?: string;
  bypassExternalWriteLeaseGuard?: boolean;
}

const collectEffectiveChangedCollectionKeys = (
  previousData: DBData,
  nextData: DBData,
  requestedKeys: ReadonlyArray<keyof DBData>,
): {
  effectiveChangedKeys: Array<keyof DBData>;
  implicitChangedKeys: Array<keyof DBData>;
} => {
  const requestedSet = new Set<keyof DBData>(requestedKeys);
  const implicitChangedKeys: Array<keyof DBData> = [];
  for (const key of DB_COLLECTIONS) {
    if (requestedSet.has(key)) continue;
    if (!isDBValueEqual(previousData[key], nextData[key])) {
      implicitChangedKeys.push(key);
    }
  }
  return {
    effectiveChangedKeys: [...requestedSet, ...implicitChangedKeys],
    implicitChangedKeys,
  };
};

export const mutateMainDB = async <T>(
  mutator: (draft: DBData) => { changedKeys: Array<keyof DBData>; result: T },
  options?: MutateMainDBOptions,
): Promise<T> =>
  enqueueDBWrite(async () => {
    assertNoBackupInFlight();
    if (!options?.bypassExternalWriteLeaseGuard) {
      externalWriteLeaseGuard?.(options?.channel ?? 'db:mutate-main');
    }
    const activeDb = getMainDB();
    const previousData = activeDb.data;

    let changedKeys: Array<keyof DBData> = [];
    let result!: T;
    await commitDBDataWithRollback(activeDb, (draft) => {
      const outcome = mutator(draft);
      changedKeys = outcome.changedKeys;
      result = outcome.result;
      return normalizeStoredDBSnapshot(draft);
    });

    const { effectiveChangedKeys: uniqueKeys } = collectEffectiveChangedCollectionKeys(
      previousData,
      activeDb.data,
      changedKeys,
    );
    bumpCollectionGenerations(uniqueKeys);
    for (const key of uniqueKeys) {
      broadcastDBUpdated(null, key, cloneDBValue(activeDb.data[key]));
    }

    const ftsKeysToSync = collectFtsKeysToSync(previousData, activeDb.data, uniqueKeys);
    if (ftsKeysToSync.some((key) => FTS_SYNCED_COLLECTION_KEYS.has(key))) {
      syncFtsForChangedKeys(ftsKeysToSync);
    }

    notifyDbCollectionsWritten(uniqueKeys);

    return result;
  });

const collectFtsKeysToSync = (
  previousData: DBData,
  nextData: DBData,
  changedKeys: ReadonlyArray<keyof DBData>,
): Array<keyof DBData> => {
  const result = new Set<keyof DBData>(changedKeys);
  if (
    result.has('settings')
    && normalizeDayStartHour(previousData.settings?.schedule?.dayStartHour)
      !== normalizeDayStartHour(nextData.settings?.schedule?.dayStartHour)
  ) {
    result.add('tasks');
  }
  return [...result];
};

const syncFtsForChangedKeys = (
  changedKeys: readonly (keyof DBData)[],
  options?: { rethrow?: boolean },
): void => {
  if (!changedKeys.some((key) => FTS_SYNCED_COLLECTION_KEYS.has(key))) {
    return;
  }
  if (!db) {
    return;
  }
  const sqliteDb = getMainSqliteDatabase();
  if (!sqliteDb) {
    return;
  }
  try {
    getSharedFtsIndexRepository(sqliteDb).syncRecordsFromSnapshot(db.data, {
      collections: new Set(changedKeys),
    });
  } catch (error) {
    console.error('[DB FTS Sync] Incremental sync failed:', error);
    if (options?.rethrow) {
      throw error;
    }
  }
};

export const updateMainDBUiZoomFactor = async (
  uiZoomFactor: number,
): Promise<AppSettings | null> =>
  enqueueDBWrite(async () => {
    if (!db || backupOperationInFlight) {
      return null;
    }
    const activeDb = db;
    const previousData = cloneDBValue(activeDb.data);
    await commitDBDataWithRollback(activeDb, (draft) => {
      const nextSettings = mergeSettingsPatch(draft.settings ?? mergeSettings(), {
        interface: { uiZoomFactor },
      });
      return normalizeStoredDBSnapshot({
        ...draft,
        settings: nextSettings,
      });
    });
    const { effectiveChangedKeys: uniqueKeys } = collectEffectiveChangedCollectionKeys(
      previousData,
      activeDb.data,
      ['settings'],
    );
    bumpCollectionGenerations(uniqueKeys);
    for (const key of uniqueKeys) {
      broadcastDBUpdated(null, key, cloneDBValue(activeDb.data[key]));
    }
    const ftsKeysToSync = collectFtsKeysToSync(previousData, activeDb.data, uniqueKeys);
    if (ftsKeysToSync.some((key) => FTS_SYNCED_COLLECTION_KEYS.has(key))) {
      syncFtsForChangedKeys(ftsKeysToSync);
    }
    notifyDbCollectionsWritten(uniqueKeys);
    return activeDb.data.settings ? cloneDBValue(activeDb.data.settings) : null;
  });

export const broadcastDBAllUpdated = (sender: ElectronWebContents | null = null): void => {
  if (!BrowserWindow || typeof BrowserWindow.getAllWindows !== 'function') {
    return;
  }

  const targetWindows = BrowserWindow.getAllWindows().filter((window) => {
    if (!window || window.isDestroyed?.()) return false;
    const contents = window.webContents;
    if (!contents || contents.isDestroyed?.()) return false;
    if (sender && contents === sender) return false;
    return resolveWindowRoleForDb(contents) === 'main';
  });

  if (targetWindows.length === 0) {
    return;
  }

  const payload = {
    key: 'all' as const,
    value: null,
  };

  targetWindows.forEach((window) => {
    try {
      const contents = window.webContents;
      if (!contents || contents.isDestroyed?.()) return;
      contents.send(DB_UPDATED_CHANNEL, payload);
    } catch (error) {
      console.warn('[DB] broadcastDBAllUpdated failed for window:', error);
    }
  });
};

export const broadcastAllDBCollections = (sender: ElectronWebContents | null = null) => {
  if (!db) return;
  for (const key of DB_COLLECTIONS) {
    broadcastDBUpdated(sender, key, cloneDBValue(db.data[key]));
  }
  broadcastDBAllUpdated(sender);
};

export const replaceAllDBData = async (
  targetDb: Pick<Low<DBData>, 'data' | 'write'>,
  snapshot: Partial<DBData>,
): Promise<DBData> => {
  const previous = cloneDBData(targetDb.data);
  targetDb.data = normalizeImportedDBSnapshot(snapshot);

  try {
    await targetDb.write();
    bumpCollectionGenerations(DB_COLLECTIONS);
    return cloneDBData(targetDb.data);
  } catch (error) {
    targetDb.data = previous;
    throw error;
  }
};

const formatPreSqliteTimestamp = (date = new Date()): string => {
  const pad2 = (value: number): string => String(value).padStart(2, '0');
  return `${date.getFullYear()}${pad2(date.getMonth() + 1)}${pad2(date.getDate())}-${pad2(
    date.getHours(),
  )}${pad2(date.getMinutes())}${pad2(date.getSeconds())}`;
};

const buildUniquePreSqliteBackupPath = (jsonPath: string, timestamp: string): string => {
  const baseTarget = `${jsonPath}.pre-sqlite-${timestamp}`;
  if (!fs.existsSync(baseTarget)) {
    return baseTarget;
  }
  let suffix = 1;
  while (fs.existsSync(`${baseTarget}-${suffix}`)) {
    suffix += 1;
  }
  return `${baseTarget}-${suffix}`;
};

const verifySwapCandidateSqliteFile = (sourceDbPath: string): void => {
  if (!fs.existsSync(sourceDbPath)) {
    throw new Error(`待恢复的数据库文件不存在：${sourceDbPath}`);
  }

  let probeDb: Database.Database | null = null;
  try {
    probeDb = new Database(sourceDbPath, { readonly: true });
    probeDb.pragma('trusted_schema = OFF');
    const checkRows = probeDb.pragma('quick_check') as Array<{ quick_check?: string }>;
    const checkOk =
      Array.isArray(checkRows) &&
      checkRows.length > 0 &&
      checkRows.every((row) => String(row.quick_check ?? '').toLowerCase() === 'ok');
    if (!checkOk) {
      const firstResult = checkRows?.[0]?.quick_check ?? 'unknown';
      throw new Error(`数据库完整性校验未通过：${firstResult}`);
    }

    const journalModeRows = probeDb.pragma('journal_mode') as Array<{ journal_mode?: string }>;
    const journalMode = String(journalModeRows?.[0]?.journal_mode ?? '').trim().toLowerCase();
    if (journalMode !== 'delete') {
      throw new Error(`备份数据库日志模式不安全（journal_mode = ${journalMode || 'unknown'}），需先回写为 delete 模式`);
    }
    const candidateWalPath = `${sourceDbPath}-wal`;
    if (fs.existsSync(candidateWalPath)) {
      const walStat = fs.statSync(candidateWalPath);
      if (walStat.size > 0) {
        throw new Error('备份数据库存在非空 -wal 预写日志文件，无法安全替换');
      }
    }

    const existingTables = new Set(
      (
        probeDb
          .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
          .all() as Array<{ name: string }>
      ).map((row) => row.name),
    );
    for (const table of REQUIRED_SQLITE_SWAP_TABLES) {
      if (!existingTables.has(table)) {
        throw new Error(`备份数据库缺少必要数据表：${table}`);
      }
    }

    let version: number | null;
    try {
      version = readSchemaVersion(probeDb);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new Error(`备份数据库版本标记无效（meta.schema_version）：${message}`);
    }
    if (version === null) {
      throw new Error('备份数据库缺少版本标记（meta.schema_version），无法确认结构兼容性');
    }
    if (!Number.isInteger(version) || version < 1) {
      throw new Error(
        `备份数据库版本标记无效（meta.schema_version = ${String(version)}），必须为正整数`,
      );
    }
    if (version > SCHEMA_VERSION) {
      throw new Error(
        `备份数据库结构版本（v${version}）高于当前应用支持版本（v${SCHEMA_VERSION}），请先升级应用`,
      );
    }
  } finally {
    if (probeDb?.open) {
      probeDb.close();
    }
  }
};

/**
 * 在串行写入队列中校验并用外部 SQLite 快照原子替换当前主库文件，失败时自动恢复原库。
 */
export const swapMainSqliteFile = async (
  sourceDbPath: string,
  options?: { allowReopenWhenClosed?: boolean; allowDuringFocusLock?: boolean },
): Promise<void> => {
  if (!options?.allowDuringFocusLock) {
    assertNotFocusLockedForDestructiveDb('swap-main-sqlite');
  }

  await enqueueDBWrite(async () => {
    if (!options?.allowDuringFocusLock) {
      assertNotFocusLockedForDestructiveDb('swap-main-sqlite');
    }
    verifySwapCandidateSqliteFile(sourceDbPath);
    if (!db && !options?.allowReopenWhenClosed) {
      throw new Error('Database has not been initialized');
    }

    const userDataPath = app.getPath('userData');
    const sqlitePath = path.join(userDataPath, SQLITE_DB_FILE_NAME);
    const prevBackupPath = `${sqlitePath}.swap-prev`;
    fs.mkdirSync(path.dirname(sqlitePath), { recursive: true });

    const previousDb = db as (Pick<Low<DBData>, 'data' | 'write'> & { close?: () => void }) | null;
    const closedPreviousDb = Boolean(previousDb && typeof previousDb.close === 'function');
    if (closedPreviousDb) {
      previousDb!.close!();
      db = null;
    }

    let nextStore: SqliteStore | null = null;
    let movedPrevToBackup = false;
    let copiedNewFile = false;
    const hadPreviousFile = fs.existsSync(sqlitePath);

    try {
      if (fs.existsSync(prevBackupPath)) {
        runFsOpWithTransientRetrySync(() => fs.unlinkSync(prevBackupPath));
      }

      if (hadPreviousFile) {
        runFsOpWithTransientRetrySync(() => fs.renameSync(sqlitePath, prevBackupPath));
        movedPrevToBackup = true;
      }

      removeSqliteSidecarsWithRetrySync(sqlitePath);

      runFsOpWithTransientRetrySync(() => fs.copyFileSync(sourceDbPath, sqlitePath));
      copiedNewFile = true;
      nextStore = SqliteStore.open(sqlitePath);
      const normalized = normalizeSnapshot(nextStore.data, false, { deduplicateAllEntityIds: true });
      const needsNormalizedWrite = !isDBValueEqual(normalized, nextStore.data);
      if (needsNormalizedWrite) {
        nextStore.data = normalized;
      }
      // 在任何 await 让出事件循环前先挂回 db 引用，彻底消除并发读撞见 db === null 的异步空窗。
      db = nextStore;
      if (needsNormalizedWrite) {
        await nextStore.write();
      }
      // Commit point: new store is open, normalized, and persisted.
      // Post-commit cleanup (.swap-prev) and hooks run outside this try/catch
      // so transient Windows locks never trigger a split-brain rollback.
      nextStore = null;
      bumpCollectionGenerations(DB_COLLECTIONS);
    } catch (error) {
      if (nextStore && db === nextStore) {
        db = null;
      }
      try {
        nextStore?.close();
      } catch {
        // Ignore close failure while rolling back swapped database.
      }
      nextStore = null;

      let rollbackError: unknown = null;
      try {
        if (copiedNewFile || movedPrevToBackup) {
          try {
            removeSqliteSidecarsWithRetrySync(sqlitePath);
          } catch (sidecarError) {
            console.error('[DB Swap] Failed to clear sidecars during rollback:', sidecarError);
          }
        }
        if (movedPrevToBackup) {
          if (fs.existsSync(sqlitePath)) {
            runFsOpWithTransientRetrySync(() => fs.unlinkSync(sqlitePath));
          }
          if (fs.existsSync(prevBackupPath)) {
            runFsOpWithTransientRetrySync(() => fs.renameSync(prevBackupPath, sqlitePath));
          }
        } else if (copiedNewFile && !hadPreviousFile && fs.existsSync(sqlitePath)) {
          runFsOpWithTransientRetrySync(() => fs.unlinkSync(sqlitePath));
        }

        if (closedPreviousDb) {
          if (hadPreviousFile && fs.existsSync(sqlitePath)) {
            db = SqliteStore.open(sqlitePath);
            // LIFE-05: 回滚重开原库后仅刷新底层句柄/FTS 缓存，不误触 onSqliteSwapped（保持失败切换契约）。
            try {
              dbLifecycleHooks.onSqliteReopened?.();
            } catch (hookError) {
              console.error('[DB Swap] onSqliteReopened hook failed after rollback reopen:', hookError);
            }
          } else {
            db = null;
            if (hadPreviousFile) {
              rollbackError = new Error(`原数据库文件缺失，无法重新打开：${sqlitePath}`);
            }
          }
        } else if (previousDb) {
          db = previousDb;
        }
      } catch (caughtRollbackError) {
        rollbackError = caughtRollbackError;
        if (closedPreviousDb) {
          db = null;
        } else if (previousDb) {
          db = previousDb;
        }
        console.error('[DB Swap] Failed to restore previous database after error:', caughtRollbackError);
      }

      if (rollbackError) {
        const primaryMessage = error instanceof Error ? error.message : String(error);
        const rollbackMessage = rollbackError instanceof Error ? rollbackError.message : String(rollbackError);
        throw new Error(
          `切换数据库失败（${primaryMessage}），且恢复原数据库失败（${rollbackMessage}）`,
          { cause: error },
        );
      }
      throw error;
    }

    if (fs.existsSync(prevBackupPath)) {
      try {
        runFsOpWithTransientRetrySync(() => fs.unlinkSync(prevBackupPath));
      } catch (cleanupError) {
        const code =
          typeof cleanupError === 'object' && cleanupError !== null && 'code' in cleanupError
            ? String((cleanupError as { code?: unknown }).code ?? '')
            : '';
        if (code !== 'ENOENT') {
          console.warn(
            `[DB Swap] Failed to remove temporary backup file ${prevBackupPath} after successful swap:`,
            cleanupError,
          );
        }
      }
    }

    if (previousDb !== null && !closedPreviousDb) {
      const legacyJsonPath = path.join(userDataPath, 'db.json');
      if (fs.existsSync(legacyJsonPath)) {
        try {
          const backupPath = buildUniquePreSqliteBackupPath(
            legacyJsonPath,
            formatPreSqliteTimestamp(),
          );
          renameWithTransientRetrySync(legacyJsonPath, backupPath);
          console.warn(
            `[DB Swap] Archived legacy JSON store ${legacyJsonPath} to ${backupPath} after SQLite swap.`,
          );
        } catch (archiveError) {
          console.warn(
            `[DB Swap] Failed to archive legacy JSON store ${legacyJsonPath} after SQLite swap:`,
            archiveError,
          );
        }
      }
    }

    try {
      syncFtsForChangedKeys([...FTS_SYNCED_COLLECTION_KEYS]);
    } catch (ftsError) {
      console.error('[DB Swap] Failed to sync FTS index after SQLite swap:', ftsError);
    }

    dbLifecycleHooks.onSqliteSwapped?.();
    broadcastAllDBCollections(null);
  });
};

const SQLITE_DB_FILE_NAME = 'lifemanager.db';
const BUSY_RETRY_DELAYS_MS = [150, 300, 600] as const;

export interface StartupDatabaseRecoveryNotice {
  reason: 'corrupt-sqlite' | 'zero-byte-sqlite' | 'corrupt-json';
  archivedPath: string;
  userDataPath: string;
  latestPreSqliteBackupPath: string | null;
}

let pendingStartupRecoveryNotice: StartupDatabaseRecoveryNotice | null = null;

export const consumeStartupRecoveryNotice = (): StartupDatabaseRecoveryNotice | null => {
  const notice = pendingStartupRecoveryNotice;
  pendingStartupRecoveryNotice = null;
  return notice;
};

const stripUtf8Bom = (raw: string): string =>
  raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw;

const findLatestPreSqliteBackup = (dirPath: string): string | null => {
  try {
    if (!fs.existsSync(dirPath)) return null;
    const candidates = fs
      .readdirSync(dirPath)
      .filter((name) => name.startsWith('db.json.pre-sqlite-') && !name.endsWith('.md5'))
      .map((name) => {
        const fullPath = path.join(dirPath, name);
        try {
          const stat = fs.statSync(fullPath);
          if (!stat.isFile()) return null;
          return { name, fullPath, mtimeMs: stat.mtimeMs };
        } catch {
          return null;
        }
      })
      .filter((entry): entry is { name: string; fullPath: string; mtimeMs: number } => entry !== null)
      .sort((a, b) => (b.mtimeMs !== a.mtimeMs ? b.mtimeMs - a.mtimeMs : b.name.localeCompare(a.name)));
    return candidates[0]?.fullPath ?? null;
  } catch {
    return null;
  }
};

const sleepMs = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

export const openSqliteWithBusyRetry = async (
  sqlitePath: string,
  openStore: (targetPath: string) => SqliteStore = SqliteStore.open,
  retryDelaysMs: readonly number[] = BUSY_RETRY_DELAYS_MS,
): Promise<SqliteStore> => {
  let attempt = 0;
  while (true) {
    try {
      return openStore(sqlitePath);
    } catch (error) {
      if (!isSqliteBusyOrLockedError(error) || attempt >= retryDelaysMs.length) {
        throw error;
      }
      const delayMs = retryDelaysMs[attempt] ?? 600;
      attempt += 1;
      await sleepMs(delayMs);
    }
  }
};

/**
 * backend 选择（SQLite 迁移计划 §6 三分支，docs/plans/2026-10-18-storage-sqlite-migration-plan.md）：
 * ① lifemanager.db 存在 → openSqliteWithBusyRetry；若为锁占用/只读/权限等非损坏错误，严禁静默新建空白 db.json，
 *    直接抛出启动致命错误交由主进程弹窗提示重试或恢复指引，避免双写分叉；
 *    仅真实损坏（isSqliteCorruptError）归档 .corrupt-<ts>，若同目录仍有 db.json 则优先尝试重新迁移，
 *    否则建新空库继续启动并输出 db.json.pre-sqlite-* 恢复指引。
 * ② db.json 存在 → migrateJsonToSqlite 首启自动迁移（内部自带备份/校验/回滚，见 jsonMigrator）。
 * ③ 两者都不存在（全新安装）→ 新建库并种入 createInitialData()（26 键空库 + 三个 starter habits）。
 */
const selectBackend = async (
  jsonPath: string,
  sqlitePath: string,
): Promise<Pick<Low<DBData>, 'data' | 'write'>> => {
  let preventBlankJsonFallback = false;
  try {
    if (fs.existsSync(sqlitePath)) {
      const stat = fs.statSync(sqlitePath);
      if (stat.size === 0) {
        const archivedTo = archiveCorruptSqliteFile(sqlitePath);
        const userDataDir = path.dirname(sqlitePath);
        pendingStartupRecoveryNotice = {
          reason: 'zero-byte-sqlite',
          archivedPath: archivedTo,
          userDataPath: userDataDir,
          latestPreSqliteBackupPath: fs.existsSync(jsonPath)
            ? jsonPath
            : findLatestPreSqliteBackup(userDataDir),
        };
        if (fs.existsSync(jsonPath)) {
          console.error(
            `[DB Backend] Existing SQLite database at ${sqlitePath} is 0 bytes; archived to ${archivedTo}; attempting recovery migration from existing ${jsonPath}.`,
          );
          const appVersion = typeof app.getVersion === 'function' ? app.getVersion() : 'unknown';
          return await migrateJsonToSqlite(jsonPath, sqlitePath, { appVersion });
        }
        preventBlankJsonFallback = true;
        console.warn(
          `[DB Backend] Existing SQLite database at ${sqlitePath} is 0 bytes; archived to ${archivedTo}; starting with a NEW EMPTY database.`,
        );
        return SqliteStore.open(sqlitePath);
      } else {
        preventBlankJsonFallback = true;
        try {
          const openedStore = await openSqliteWithBusyRetry(sqlitePath);
          if (
            fs.existsSync(jsonPath)
            && typeof (openedStore as Partial<SqliteStore>).getDatabase === 'function'
            && isEmptyOrphanSqliteDb(sqlitePath, openedStore.getDatabase())
          ) {
            openedStore.close();
            const archivedTo = archiveCorruptSqliteFile(sqlitePath);
            console.warn(
              `[DB Backend] Existing SQLite database at ${sqlitePath} is an empty orphan DB while ${jsonPath} still exists; archived to ${archivedTo}; re-running migration from ${jsonPath}.`,
            );
            preventBlankJsonFallback = false;
            const appVersion = typeof app.getVersion === 'function' ? app.getVersion() : 'unknown';
            return await migrateJsonToSqlite(jsonPath, sqlitePath, { appVersion });
          }
          return openedStore;
        } catch (openError) {
          if (isSqliteSchemaVersionTooNewError(openError)) {
            console.error(
              `[DB Backend] Existing SQLite database uses a newer schema (${(openError as Error).message}); refusing to open or fall back to legacy JSON.`,
            );
            throw openError;
          }
          if (isSqliteBusyOrLockedError(openError)) {
            console.error(
              `[DB Backend] Existing SQLite database is locked (${(openError as Error).message}); refusing to archive or fall back to legacy JSON.`,
            );
            throw openError;
          }
          if (!isSqliteCorruptError(openError)) {
            console.error(
              `[DB Backend] Existing SQLite database failed to open (${(openError as Error).message}); refusing to fall back to legacy JSON.`,
            );
            throw openError;
          }

          const archivedTo = archiveCorruptSqliteFile(sqlitePath);
          const userDataDir = path.dirname(sqlitePath);
          pendingStartupRecoveryNotice = {
            reason: 'corrupt-sqlite',
            archivedPath: archivedTo,
            userDataPath: userDataDir,
            latestPreSqliteBackupPath: fs.existsSync(jsonPath)
              ? jsonPath
              : findLatestPreSqliteBackup(userDataDir),
          };
          if (fs.existsSync(jsonPath)) {
            console.error(
              `[DB Backend] Existing SQLite database failed to open (corrupted): ${(openError as Error).message}. ` +
                `Archived to ${archivedTo}; attempting recovery migration from existing ${jsonPath}.`,
            );
            const appVersion = typeof app.getVersion === 'function' ? app.getVersion() : 'unknown';
            return await migrateJsonToSqlite(jsonPath, sqlitePath, { appVersion });
          }

          console.error(
            `[DB Backend] Existing SQLite database failed to open (corrupted): ${(openError as Error).message}. ` +
              `Archived to ${archivedTo}; starting with a NEW EMPTY database. ` +
              'To recover previous data, close the app, then restore the newest db.json.pre-sqlite-<timestamp> backup in this folder (rename it to db.json and delete lifemanager.db).',
          );
          return SqliteStore.open(sqlitePath);
        }
      }
    }

    if (fs.existsSync(jsonPath)) {
      const appVersion = typeof app.getVersion === 'function' ? app.getVersion() : 'unknown';
      return await migrateJsonToSqlite(jsonPath, sqlitePath, { appVersion });
    }

    const store = SqliteStore.open(sqlitePath);
    try {
      store.data = createInitialData();
      await store.write();
      return store;
    } catch (writeError) {
      if (typeof (store as { close?: () => void }).close === 'function') {
        try {
          (store as { close: () => void }).close();
        } catch {
          // Ignore close failure before cleaning up orphan empty SQLite file.
        }
      }
      try {
        if (fs.existsSync(sqlitePath)) {
          rmSyncWithTransientRetry(sqlitePath);
        }
        removeSqliteSidecarsWithRetrySync(sqlitePath);
      } catch (cleanupError) {
        console.error(
          '[DB Backend] Failed to clean up empty SQLite file after initial write failure:',
          cleanupError,
        );
      }
      throw writeError;
    }
  } catch (error) {
    if (isSqliteSchemaVersionTooNewError(error) || preventBlankJsonFallback || fs.existsSync(sqlitePath)) {
      throw error;
    }
    console.error('[DB Backend] SQLite backend unavailable, falling back to legacy JSON store:', error);
    try {
      return await JSONFilePreset<DBData>(jsonPath, createInitialData());
    } catch (jsonError) {
      if (jsonError instanceof SyntaxError && fs.existsSync(jsonPath)) {
        const rawJson = fs.readFileSync(jsonPath, 'utf8');
        if (rawJson.charCodeAt(0) === 0xfeff) {
          const strippedJson = stripUtf8Bom(rawJson);
          let bomStrippedValid = false;
          try {
            JSON.parse(strippedJson);
            bomStrippedValid = true;
          } catch {
            bomStrippedValid = false;
          }
          if (bomStrippedValid) {
            const bomTempPath = `${jsonPath}.bom-strip-${process.pid}-${Date.now()}.tmp`;
            try {
              fs.writeFileSync(bomTempPath, strippedJson, 'utf8');
              renameWithTransientRetrySync(bomTempPath, jsonPath);
            } catch (bomWriteErr) {
              try {
                if (fs.existsSync(bomTempPath)) {
                  rmSyncWithTransientRetry(bomTempPath);
                }
              } catch {
                // Best-effort temp file cleanup.
              }
              throw bomWriteErr;
            }
            console.warn(
              `[DB Backend] Stripped UTF-8 BOM from ${jsonPath} before opening legacy JSON store.`,
            );
            return await JSONFilePreset<DBData>(jsonPath, createInitialData());
          }
        }
        const ts = new Date().toISOString().replace(/[:.]/g, '-');
        const archivedJsonPath = `${jsonPath}.corrupt-${ts}`;
        try {
          renameWithTransientRetrySync(jsonPath, archivedJsonPath);
          const userDataDir = path.dirname(jsonPath);
          pendingStartupRecoveryNotice = {
            reason: 'corrupt-json',
            archivedPath: archivedJsonPath,
            userDataPath: userDataDir,
            latestPreSqliteBackupPath: findLatestPreSqliteBackup(userDataDir),
          };
          console.error(
            `[DB Backend] Corrupt legacy db.json archived to ${archivedJsonPath}; initializing fresh store.`,
            jsonError,
          );
        } catch (archiveErr) {
          console.error('[DB Backend] Failed to archive corrupt db.json:', archiveErr);
          throw jsonError;
        }
        return await JSONFilePreset<DBData>(jsonPath, createInitialData());
      }
      throw jsonError;
    }
  }
};

export const setupDB = async () => {
  pendingStartupRecoveryNotice = null;
  enqueueDBWrite = createSerialWriteQueue();
  mainDBGeneration = 0;
  collectionGenerations.clear();
  const userDataPath = app.getPath('userData');
  const dbPath = path.join(userDataPath, 'db.json');
  const sqlitePath = path.join(userDataPath, SQLITE_DB_FILE_NAME);
  const initializedDb = await selectBackend(dbPath, sqlitePath);
  db = initializedDb;
  console.log('Database path:', sqlitePath, '(SQLite；打开/迁移失败时自动回退 legacy JSON)');

  const normalized = normalizeSnapshot(cloneDBData(initializedDb.data), false, {
    deduplicateAllEntityIds: true,
  });
  const purged = purgeExpiredDeletedTasks(normalized.tasks);
  let startupData: DBData = normalized;
  if (purged.purgedCount > 0) {
    const cleanedDependents = cleanupOrphanedTaskDependentsInCollections({
      remainingTaskIds: new Set(purged.tasks.map((task) => task.id)),
      progressRecords: normalized.progressRecords ?? [],
      taskOccurrences: normalized.taskOccurrences ?? [],
      courses: normalized.courses ?? [],
      focusLogs: normalized.focusLogs ?? [],
      tasks: purged.tasks,
    });
    startupData = {
      ...normalized,
      tasks: cleanedDependents.tasksChanged ? cleanedDependents.tasks : purged.tasks,
      ...(cleanedDependents.progressRecordsChanged
        ? { progressRecords: cleanedDependents.progressRecords }
        : {}),
      ...(cleanedDependents.taskOccurrencesChanged
        ? { taskOccurrences: cleanedDependents.taskOccurrences }
        : {}),
      ...(cleanedDependents.coursesChanged ? { courses: cleanedDependents.courses } : {}),
      ...(cleanedDependents.focusLogsChanged ? { focusLogs: cleanedDependents.focusLogs } : {}),
    };
  }
  if (!isDBValueEqual(startupData, initializedDb.data)) {
    const previous = initializedDb.data;
    initializedDb.data = startupData;
    try {
      await initializedDb.write();
    } catch (error) {
      initializedDb.data = previous;
      throw error;
    }
    console.log(
      purged.purgedCount > 0
        ? `[DB Migration] Normalized stored database collections and purged ${purged.purgedCount} expired deleted task(s).`
        : '[DB Migration] Normalized stored database collections.',
    );
  }

  // T03-03: 启动规范化、迁移与过期回收站清理完成后同步 fts_records 索引。
  syncFtsForChangedKeys([...FTS_SYNCED_COLLECTION_KEYS]);

  const chatCollections = createChatCollectionsStore({
    getDb: () => getMainDB(),
    enqueueWrite: (task) =>
      enqueueDBWrite(async () => {
        assertNoExternalWriteLease('db:chat-mutate');
        assertNoBackupInFlight();
        return task();
      }),
  });

  ipcMain.handle('db:read', (event) => {
    assertTrustedDbReadSender(event, 'db:read');
    const data = getMainDB().data;
    const sender = event?.sender as ElectronWebContents | null | undefined;
    if (sender && resolveWindowRoleForDb(sender) === 'focus-floating') {
      return { settings: cloneDBValue(data.settings) };
    }
    return cloneDBData(data);
  });
  ipcMain.handle('db:get-generations', (event) => {
    assertTrustedDbReadSender(event, 'db:get-generations');
    return getDBGenerationSnapshot();
  });

  ipcMain.handle('db:chat-read', async (event, request: ChatCollectionReadRequest) => {
    assertMainWindowSender(event, 'db:chat-read');
    return chatCollections.read(request);
  });

  ipcMain.handle('db:chat-mutate', async (event, mutation: ChatCollectionMutation) => {
    assertMainWindowSender(event, 'db:chat-mutate');
    assertNoExternalWriteLease('db:chat-mutate');
    assertNoBackupInFlight();
    const result = await chatCollections.mutate(mutation, {
      onCommitted: (committed) => {
        if (committed.changedKeys.length > 0) {
          bumpCollectionGenerations(committed.changedKeys);
          for (const key of committed.changedKeys) {
            broadcastDBUpdated(event?.sender ?? null, key, committed.collections[key]);
          }
        }
      },
    });

    const responseKeys = new Set<ChatCollectionKey>([
      ...result.changedKeys,
      ...getChatMutationReturnCollectionKeys(mutation.type),
    ]);
    return {
      changedKeys: result.changedKeys,
      collections: pickChatCollections(result.collections, responseKeys),
    } satisfies ChatCollectionMutateResult;
  });

  ipcMain.handle('db:write', async (event, data: Partial<DBData>, options?: DBWriteOptions) => {
    assertMainWindowSender(event, 'db:write');
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      throw new Error('Invalid DB payload for db:write: expected a plain object');
    }
    const updatedKeys: Array<keyof DBData> = [];
    const sanitizedPatch: Partial<DBData> = {};
    for (const rawKey of Object.keys(data)) {
      const validKey = assertValidDBCollectionKey(rawKey, 'db:write');
      const rawValue = (data as Record<string, unknown>)[validKey];
      assertValidDBCollectionValue(validKey, rawValue, 'db:write');
      updatedKeys.push(validKey);
      (sanitizedPatch as Record<string, unknown>)[validKey] = rawValue;
    }
    assertNoExternalWriteLease('db:write');
    assertNoBackupInFlight();
    return enqueueDBWrite(async () => {
      assertNoExternalWriteLease('db:write');
      assertNoBackupInFlight();
      const activeDb = getMainDB();
      const previousData = activeDb.data;
      await commitDBDataWithRollback(activeDb, (draft) => {
        const resolvedPatch: Partial<DBData> = {};
        for (const key of updatedKeys) {
          const resolved = resolveCollectionWriteValue(
            key,
            (sanitizedPatch as Record<string, unknown>)[key],
            draft,
            {
              expectedGeneration: options?.expectedGenerations?.[key],
              conflictMode: options?.conflictMode,
            },
          );
          (resolvedPatch as Record<string, unknown>)[key] = resolved;
        }
        return normalizeUpdatedCollections({ ...draft, ...resolvedPatch }, updatedKeys);
      });
      const { effectiveChangedKeys, implicitChangedKeys } = collectEffectiveChangedCollectionKeys(
        previousData,
        activeDb.data,
        updatedKeys,
      );
      bumpCollectionGenerations(effectiveChangedKeys);
      syncFtsForChangedKeys(collectFtsKeysToSync(previousData, activeDb.data, effectiveChangedKeys));
      const nextSnapshot = cloneDBData(activeDb.data);
      for (const key of updatedKeys) {
        broadcastDBUpdated(event?.sender ?? null, key, nextSnapshot[key]);
      }
      for (const key of implicitChangedKeys) {
        // 规范化产生的隐式级联变更需同步广播给包含发送方在内的全部窗口。
        broadcastDBUpdated(null, key, nextSnapshot[key]);
      }
      notifyDbCollectionsWritten(effectiveChangedKeys);
      return nextSnapshot;
    });
  });

  ipcMain.handle('db:update', async (event, key: keyof DBData, value: unknown, options?: DBUpdateOptions) => {
    assertMainWindowSender(event, 'db:update');
    const validKey = assertValidDBCollectionKey(key, 'db:update');
    assertValidDBCollectionValue(validKey, value, 'db:update');
    assertNoExternalWriteLease('db:update');
    assertNoBackupInFlight();
    return enqueueDBWrite(async () => {
      assertNoExternalWriteLease('db:update');
      assertNoBackupInFlight();
      const activeDb = getMainDB();
      const previousData = activeDb.data;
      await commitDBDataWithRollback(activeDb, (draft) => {
        const nextValue = resolveCollectionWriteValue(validKey, value, draft, options);
        return normalizeUpdatedCollections({
          ...draft,
          [validKey]: nextValue,
        }, [validKey]);
      });
      const { effectiveChangedKeys, implicitChangedKeys } = collectEffectiveChangedCollectionKeys(
        previousData,
        activeDb.data,
        [validKey],
      );
      bumpCollectionGenerations(effectiveChangedKeys);
      syncFtsForChangedKeys(collectFtsKeysToSync(previousData, activeDb.data, effectiveChangedKeys));
      const nextSnapshot = cloneDBData(activeDb.data);
      broadcastDBUpdated(event?.sender ?? null, validKey, nextSnapshot[validKey]);
      for (const implicitKey of implicitChangedKeys) {
        // 规范化产生的隐式级联变更需同步广播给包含发送方在内的全部窗口。
        broadcastDBUpdated(null, implicitKey, nextSnapshot[implicitKey]);
      }
      notifyDbCollectionsWritten(effectiveChangedKeys);
      return nextSnapshot;
    });
  });

  ipcMain.handle('db:replace-all', async (event, snapshot: Partial<DBData>) => {
    assertMainWindowSender(event, 'db:replace-all');
    assertNotFocusLockedForDestructiveDb('db:replace-all');
    if (!isPlainObject(snapshot)) {
      throw new Error('Invalid data format');
    }
    const preparedSnapshot = normalizeImportedDBSnapshot(snapshot);
    assertNoExternalWriteLease('db:replace-all');
    assertNoBackupInFlight();
    return enqueueDBWrite(async () => {
      assertNotFocusLockedForDestructiveDb('db:replace-all');
      assertNoExternalWriteLease('db:replace-all');
      assertNoBackupInFlight();
      cancelAllAIRuns();
      if (dbLifecycleHooks.prepareForDestructiveChange) {
        await dbLifecycleHooks.prepareForDestructiveChange('replace-all');
      }
      assertNoExternalWriteLease('db:replace-all');
      assertNoBackupInFlight();
      const activeDb = getMainDB();
      const next = await replaceAllDBData(activeDb, preparedSnapshot);
      const warnings: string[] = [];
      const sqliteDb = getMainSqliteDatabase();
      if (sqliteDb && sqliteDb.open) {
        try {
          clearV2Tables(sqliteDb);
        } catch (clearError) {
          console.error('[DB Replace All] Failed to clear v2 tables:', clearError);
          warnings.push('部分 AI 记忆或画像旧数据未能清理，请在 AI 记忆中心核对。');
        }
      }
      try {
        syncFtsForChangedKeys([...FTS_SYNCED_COLLECTION_KEYS], { rethrow: true });
      } catch {
        warnings.push('全文搜索索引刷新失败，搜索结果可能暂时不完整。');
      }
      if (dbLifecycleHooks.reconcileJournalMirror) {
        try {
          await dbLifecycleHooks.reconcileJournalMirror(activeDb.data.journals ?? {});
        } catch (mirrorError) {
          console.error('[DB Replace All] Failed to reconcile journal mirror:', mirrorError);
        }
      }
      if (dbLifecycleHooks.purgeExternalUndoHistory) {
        try {
          await dbLifecycleHooks.purgeExternalUndoHistory();
        } catch (undoError) {
          console.error('[DB Replace All] Failed to purge external undo history:', undoError);
        }
      }
      if (dbLifecycleHooks.clearFocusDeferralTray) {
        try {
          await dbLifecycleHooks.clearFocusDeferralTray();
        } catch (trayError) {
          console.error('[DB Replace All] Failed to clear focus deferral tray:', trayError);
        }
      }
      dbLifecycleHooks.onDatabaseCleared?.();
      // LIFE-09: db:replace-all 保留媒体目录，替换完成后重新调度孤儿饮食图片清理。
      dbLifecycleHooks.onDbCollectionsWritten?.(['dietRecords']);
      broadcastAllDBCollections(event?.sender ?? null);
      return warnings.length > 0 ? { ...next, warnings } : next;
    });
  });

  ipcMain.handle('db:clear-all', async (event, opts?: { keepSettings?: boolean }) => {
    assertMainWindowSender(event, 'db:clear-all');
    assertNotFocusLockedForDestructiveDb('db:clear-all');
    assertNoExternalWriteLease('db:clear-all');
    assertNoBackupInFlight();
    return enqueueDBWrite(async () => {
      assertNotFocusLockedForDestructiveDb('db:clear-all');
      assertNoExternalWriteLease('db:clear-all');
      assertNoBackupInFlight();
      cancelAllAIRuns();
      if (dbLifecycleHooks.prepareForDestructiveChange) {
        await dbLifecycleHooks.prepareForDestructiveChange('clear-all');
      }
      assertNoExternalWriteLease('db:clear-all');
      assertNoBackupInFlight();
      const activeDb = getMainDB();
      const keepSettings = opts?.keepSettings !== false;
      await commitDBDataWithRollback(activeDb, (draft) => {
        const nextData = createEmptyData();

        if (keepSettings) {
          nextData.settings = mergeSettings(draft.settings);
        } else {
          delete nextData.settings;
        }

        return nextData;
      });
      bumpCollectionGenerations(DB_COLLECTIONS);
      const warnings: string[] = [];
      const sqliteDb = getMainSqliteDatabase();
      if (sqliteDb && sqliteDb.open) {
        try {
          clearV2Tables(sqliteDb);
        } catch (clearError) {
          console.error('[DB Clear All] Failed to clear v2 tables:', clearError);
          warnings.push('部分 AI 记忆或画像旧数据未能清理，请在 AI 记忆中心核对。');
        }
      }
      try {
        syncFtsForChangedKeys([...FTS_SYNCED_COLLECTION_KEYS], { rethrow: true });
      } catch {
        warnings.push('全文搜索索引刷新失败，搜索结果可能暂时不完整。');
      }
      if (dbLifecycleHooks.clearManagedMediaDir) {
        try {
          await dbLifecycleHooks.clearManagedMediaDir({ keepSettings });
        } catch (mediaError) {
          console.error('[DB Clear All] Failed to clear managed media dir:', mediaError);
          warnings.push('部分本地托管图片未能清理。');
        }
      }
      if (dbLifecycleHooks.reconcileJournalMirror) {
        try {
          await dbLifecycleHooks.reconcileJournalMirror(activeDb.data.journals ?? {});
        } catch (mirrorError) {
          console.error('[DB Clear All] Failed to reconcile journal mirror:', mirrorError);
        }
      }
      if (dbLifecycleHooks.purgeExternalUndoHistory) {
        try {
          await dbLifecycleHooks.purgeExternalUndoHistory();
        } catch (undoError) {
          console.error('[DB Clear All] Failed to purge external undo history:', undoError);
        }
      }
      if (dbLifecycleHooks.clearFocusDeferralTray) {
        try {
          await dbLifecycleHooks.clearFocusDeferralTray();
        } catch (trayError) {
          console.error('[DB Clear All] Failed to clear focus deferral tray:', trayError);
        }
      }
      dbLifecycleHooks.onDatabaseCleared?.();
      broadcastAllDBCollections(event?.sender ?? null);
      const resultSnapshot = cloneDBData(activeDb.data);
      return warnings.length > 0 ? { ...resultSnapshot, warnings } : resultSnapshot;
    });
  });
};
