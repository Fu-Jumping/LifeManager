// src/services/db.ts
import type { AppSettings, AppSettingsPatch, DBData } from '../types';
import type {
  DBGenerationSnapshot,
  DBUpdateOptions,
  DBWriteConflictMode,
  DBWriteOptions,
} from '../types/electronApi';
import {
  DEFAULT_DEVICE_SETTINGS,
  DEFAULT_SETTINGS,
  DEFAULT_USER_SETTINGS,
  mergeSettings,
  mergeSettingsWithBase,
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
import {
  enqueueCollectionOp,
  enqueueCollectionsOp,
  isAnyCollectionLockActive,
} from '../utils/commandQueue';
import { showGlobalToast } from './globalToast';
import { clearAuthorizedLocalMediaCache } from './mediaAuthorization';

export {
  DB_UPDATED_EVENT,
  DEFAULT_DEVICE_SETTINGS,
  DEFAULT_SETTINGS,
  DEFAULT_USER_SETTINGS,
  mergeSettings,
  normalizeSettings,
};

export const isDBGenerationConflictError = (error: unknown): boolean => {
  if (!error || typeof error !== 'object') {
    if (typeof error === 'string') {
      return error.includes('DB_GENERATION_CONFLICT') || error.includes('存在并发更新冲突');
    }
    return false;
  }
  const candidate = error as { code?: unknown; message?: unknown; name?: unknown };
  if (candidate.code === 'DB_GENERATION_CONFLICT' || candidate.name === 'DBGenerationConflictError') {
    return true;
  }
  if (typeof candidate.message === 'string') {
    return (
      candidate.message.includes('DB_GENERATION_CONFLICT')
      || candidate.message.includes('存在并发更新冲突')
    );
  }
  return false;
};

const isExternalWriteLeaseOrBackupBlockedError = (error: unknown): boolean => {
  if (typeof error === 'string') {
    return (
      error.includes('EXTERNAL_WRITE_LEASE_ACTIVE')
      || error.includes('正在执行备份或恢复操作')
      || error.includes('AI 协同只读观战模式')
      || error.includes('只读观战模式')
    );
  }
  if (!error || typeof error !== 'object') {
    return false;
  }
  const candidate = error as { code?: unknown; message?: unknown };
  if (candidate.code === 'EXTERNAL_WRITE_LEASE_ACTIVE') {
    return true;
  }
  if (typeof candidate.message === 'string') {
    return (
      candidate.message.includes('EXTERNAL_WRITE_LEASE_ACTIVE')
      || candidate.message.includes('正在执行备份或恢复操作')
      || candidate.message.includes('AI 协同只读观战模式')
      || candidate.message.includes('只读观战模式')
    );
  }
  return false;
};

let pendingDBCleanupWarnings: string[] = [];
let verifiedCleanKey: string | null = null;
let dbObservedEpoch = 0;
let lastObservedCollections: Partial<DBData> = {};
let lastObservedGenerations: Partial<Record<keyof DBData, number>> = {};

const cloneObservedValue = <T>(value: T): T => {
  if (value === undefined || value === null || typeof value !== 'object') {
    return value;
  }
  try {
    return structuredClone(value);
  } catch {
    return value;
  }
};

const syncObservedGenerationsIfAvailable = (
  generations: Partial<Record<keyof DBData, number>> | undefined,
): void => {
  if (generations && typeof generations === 'object') {
    lastObservedGenerations = { ...generations };
  }
};

const recordObservedCollections = (
  snapshot: Partial<DBData> | null | undefined,
  generations?: Partial<Record<keyof DBData, number>>,
): void => {
  if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) {
    return;
  }
  const next = { ...lastObservedCollections } as Record<string, unknown>;
  for (const [key, value] of Object.entries(snapshot)) {
    if (value === undefined) continue;
    const typedKey = key as keyof DBData;
    // UX-08: 当代次版本号未变化时跳过整表 structuredClone，降低大库读写内存抖动。
    if (
      generations
      && typeof generations[typedKey] === 'number'
      && generations[typedKey] === lastObservedGenerations[typedKey]
      && Object.prototype.hasOwnProperty.call(lastObservedCollections, key)
    ) {
      continue;
    }
    next[key] = cloneObservedValue(value);
  }
  lastObservedCollections = next as Partial<DBData>;
  syncObservedGenerationsIfAvailable(generations);
};

const recordObservedCollection = <K extends keyof DBData>(key: K, value: DBData[K]): void => {
  delete (lastObservedGenerations as Record<string, unknown>)[key];
  if (value === undefined) {
    delete (lastObservedCollections as Record<string, unknown>)[key];
    return;
  }
  (lastObservedCollections as Record<string, unknown>)[key] = cloneObservedValue(value);
};

if (typeof window !== 'undefined') {
  window.addEventListener(DB_UPDATED_EVENT, (event: Event) => {
    verifiedCleanKey = null;
    dbObservedEpoch += 1;
    const detail = (event as CustomEvent<{ key?: string; value?: unknown }> | undefined)?.detail;
    if (detail?.key && detail.key !== 'all') {
      recordObservedCollection(detail.key as keyof DBData, detail.value as DBData[keyof DBData]);
    }
  });
}

export const consumeLastDBCleanupWarnings = (): string[] => {
  if (pendingDBCleanupWarnings.length === 0) {
    return [];
  }
  const drained = [...pendingDBCleanupWarnings];
  pendingDBCleanupWarnings = [];
  return drained;
};

const extractAndRecordCleanupWarnings = (payload: unknown): DBData => {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return payload as DBData;
  }
  const rawWarnings = (payload as { warnings?: unknown }).warnings;
  const warnings = Array.isArray(rawWarnings)
    ? rawWarnings.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    : [];
  if (warnings.length > 0) {
    pendingDBCleanupWarnings = [...pendingDBCleanupWarnings, ...warnings];
    showGlobalToast({
      type: 'warning',
      content: warnings.join('；'),
      duration: 5,
    });
  }
  if ('warnings' in payload) {
    const { warnings: _stripped, ...rest } = payload as Record<string, unknown>;
    return rest as unknown as DBData;
  }
  return payload as DBData;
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

const isCompleteSettingsObject = (value: unknown): value is AppSettings =>
  Boolean(
    value
    && typeof value === 'object'
    && !Array.isArray(value)
    && 'general' in value
    && 'interface' in value
    && 'schedule' in value,
  );

const resolveSettingsDispatchValue = (
  returnedValue: unknown,
  fallbackSettings: AppSettings,
): AppSettings => {
  if (isCompleteSettingsObject(returnedValue)) {
    return normalizeSettings(returnedValue).settings;
  }
  if (returnedValue && typeof returnedValue === 'object' && !Array.isArray(returnedValue)) {
    return mergeSettingsWithBase(fallbackSettings, returnedValue as AppSettingsPatch);
  }
  return normalizeSettings(fallbackSettings).settings;
};

export const normalizeRawDBShape = (raw: Partial<DBData>): DBData => ({
  ...raw,
  settings: normalizeSettings(raw.settings).settings,
  tasks: ensureArray(raw.tasks),
  taskOccurrences: ensureArray(raw.taskOccurrences),
  habits: ensureArray(raw.habits),
  habitRecords: ensureArray(raw.habitRecords),
  focusLogs: ensureArray(raw.focusLogs),
  progressRecords: ensureArray(raw.progressRecords),
  countdowns: ensureArray(raw.countdowns),
  journals:
    raw.journals && typeof raw.journals === 'object' && !Array.isArray(raw.journals)
      ? raw.journals
      : {},
  dailyStats: ensureArray(raw.dailyStats),
  courses: ensureArray(raw.courses),
  courseExceptions: ensureArray(raw.courseExceptions),
  semesters: ensureArray(raw.semesters),
  weeklyReviews: ensureArray(raw.weeklyReviews),
  sleepRecords: ensureArray(raw.sleepRecords),
  dietRecords: ensureArray(raw.dietRecords),
  dietFavorites: ensureArray(raw.dietFavorites),
  waterRecords: ensureArray(raw.waterRecords),
  reflectionLetters: ensureArray(raw.reflectionLetters),
  aiMemoryCards: ensureArray(raw.aiMemoryCards),
  aiChatSessions: ensureArray(raw.aiChatSessions),
  aiChatMessages: ensureArray(raw.aiChatMessages),
  aiActionProposals: ensureArray(raw.aiActionProposals),
  aiActionExecutions: ensureArray(raw.aiActionExecutions),
  aiAssistantProfiles: ensureArray(raw.aiAssistantProfiles),
  aiExternalToolConfigs: ensureArray(raw.aiExternalToolConfigs),
});

export const getDB = async (): Promise<DBData> => {
  let rawData: Partial<DBData>;
  let genSnap: DBGenerationSnapshot | undefined;
  const visualFixtureDb = await getVisualFixtureDb();
  const hasElectronRead =
    typeof window !== 'undefined' && typeof window.electronAPI?.dbRead === 'function';
  const dbGetGenerationsFn =
    !visualFixtureDb
    && typeof window !== 'undefined'
    && typeof window.electronAPI?.dbGetGenerations === 'function'
      ? window.electronAPI.dbGetGenerations
      : undefined;
  const observedEpochAtReadStart = dbObservedEpoch;
  if (visualFixtureDb) {
    rawData = visualFixtureDb;
  } else {
    // G2-R-01/02: 先取版本号再读快照，防止持有 N 代旧数据配 N+1 代版本号绕过冲突检查。
    const fetchedGenSnap = dbGetGenerationsFn
      ? await Promise.resolve().then(() => dbGetGenerationsFn()).catch(() => undefined)
      : undefined;
    const rawSnapshot = await readRawDbSnapshot();
    genSnap = fetchedGenSnap;
    if (rawSnapshot && typeof rawSnapshot === 'object' && !Array.isArray(rawSnapshot)) {
      rawData = rawSnapshot;
    } else if (hasElectronRead) {
      throw new Error('Failed to load data');
    } else {
      // Fallback for development in browser (mock data)
      console.warn('Electron API not found, using mock data');
      rawData = {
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
        reflectionLetters: [],
        aiMemoryCards: [],
        aiChatSessions: [],
        aiChatMessages: [],
        aiActionProposals: [],
        aiActionExecutions: [],
        aiAssistantProfiles: [],
        aiExternalToolConfigs: [],
      };
    }
  }
  const canPersistUpdates =
    !visualFixtureDb
    && Boolean(window.electronAPI?.dbUpdate)
    && !isExternalAgentWriteBlocked();

  const persistedExpandedCollections = new Set(
    EXPANDED_SYNC_COLLECTION_KEYS.filter((key) =>
      Object.prototype.hasOwnProperty.call(rawData, key),
    ),
  );

  let data: DBData = normalizeRawDBShape(rawData);

  const dayStartHour = data.settings?.schedule?.dayStartHour ?? 0;
  const logicalToday = formatLogicalDate(undefined, dayStartHour);
  const currentCleanKey =
    !visualFixtureDb
    && typeof genSnap?.mainDBGeneration === 'number'
    && Number.isFinite(genSnap.mainDBGeneration)
      ? `${genSnap.mainDBGeneration}:${logicalToday}:${dayStartHour}`
      : null;

  if (currentCleanKey !== null && currentCleanKey === verifiedCleanKey) {
    return data;
  }

  let anyMigrationChanged = false;

  const commitCollectionMigration = async <K extends keyof DBData>(
    key: K,
    value: DBData[K],
    fallbackDispatchedValue?: DBData[K],
    expectedGeneration?: number,
  ): Promise<DBData[K]> => {
    invalidateRawDbSnapshot();
    let result: DBData;
    try {
      result = expectedGeneration !== undefined
        ? await window.electronAPI.dbUpdate(key, value, {
            expectedGeneration,
            conflictMode: 'reject',
          })
        : await window.electronAPI.dbUpdate(key, value);
    } finally {
      invalidateRawDbSnapshot();
    }
    const hasReturnedValue =
      result
      && typeof result === 'object'
      && Object.prototype.hasOwnProperty.call(result, key)
      && result[key] !== undefined;
    const returnedValue = hasReturnedValue ? result[key] : undefined;
    const resolvedValue = (
      key === 'settings' && fallbackDispatchedValue
        ? resolveSettingsDispatchValue(returnedValue, fallbackDispatchedValue as AppSettings)
        : (returnedValue ?? fallbackDispatchedValue ?? value)
    ) as DBData[K];
    dispatchDBUpdated(key, resolvedValue);
    return resolvedValue;
  };

  const persistFreshMigration = async <R>(
    lockKeys: readonly (keyof DBData)[],
    runOnFresh: (
      freshRaw: Partial<DBData>,
      freshData: DBData,
      genSnap?: DBGenerationSnapshot,
    ) => Promise<R | undefined>,
  ): Promise<R | undefined> => {
    const keyStrings = lockKeys.map((key) => String(key));
    if (isAnyCollectionLockActive(keyStrings)) {
      // Caller already holds or queued this collection lock: skip migration side-effect
      // write to avoid re-entrant self-deadlock or racing with the active write.
      return undefined;
    }

    const enqueue =
      keyStrings.length === 1
        ? <T>(task: () => Promise<T>) => enqueueCollectionOp(keyStrings[0]!, task)
        : <T>(task: () => Promise<T>) => enqueueCollectionsOp(keyStrings, task);

    return enqueue(async () => {
      if (
        !window.electronAPI?.dbRead
        || !window.electronAPI?.dbUpdate
        || isExternalAgentWriteBlocked()
      ) {
        return undefined;
      }

      for (let attempt = 0; attempt < 2; attempt += 1) {
        invalidateRawDbSnapshot();
        // G2-R-01: 先读版本号再读快照，确保并发写入只会触发安全冲突重试而非静默覆盖。
        const genSnap = window.electronAPI.dbGetGenerations
          ? await Promise.resolve().then(() => window.electronAPI.dbGetGenerations?.()).catch(() => undefined)
          : undefined;
        const freshRaw = await window.electronAPI.dbRead();
        if (!freshRaw || typeof freshRaw !== 'object') {
          return undefined;
        }

        const freshData = normalizeRawDBShape(freshRaw);
        try {
          return await runOnFresh(freshRaw, freshData, genSnap);
        } catch (error) {
          if (isDBGenerationConflictError(error)) {
            if (attempt === 0) {
              continue;
            }
            return undefined;
          }
          if (isExternalWriteLeaseOrBackupBlockedError(error)) {
            return undefined;
          }
          throw error;
        }
      }

      return undefined;
    });
  };

  const expandedCollections = normalizeExpandedSyncCollections(
    data,
    data.settings?.diet?.dailyWaterGoal ?? 2000,
  );

  const persistableExpandedKeys: Array<(typeof EXPANDED_SYNC_COLLECTION_KEYS)[number]> = [];

  for (const key of EXPANDED_SYNC_COLLECTION_KEYS) {
    if (isDeepEqual(data[key], expandedCollections[key])) {
      continue;
    }

    anyMigrationChanged = true;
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

    persistableExpandedKeys.push(key);
  }

  if (persistableExpandedKeys.length > 0 && canPersistUpdates) {
    const freshExpandedResult = await persistFreshMigration(
      persistableExpandedKeys,
      async (freshRaw, freshData, genSnap) => {
        const freshExpanded = normalizeExpandedSyncCollections(
          freshData,
          freshData.settings?.diet?.dailyWaterGoal ?? 2000,
        );
        const patch: Partial<DBData> = {};
        const expectedGenerations: Partial<Record<keyof DBData, number>> = {};
        const keysToUpdate: Array<(typeof EXPANDED_SYNC_COLLECTION_KEYS)[number]> = [];
        const resolvedValues: Partial<DBData> = {};

        for (const key of persistableExpandedKeys) {
          const hadFreshKey = Object.prototype.hasOwnProperty.call(freshRaw, key);
          if (
            !hadFreshKey &&
            Array.isArray(freshExpanded[key]) &&
            freshExpanded[key].length === 0
          ) {
            (resolvedValues as Record<string, unknown>)[key] = freshExpanded[key];
            continue;
          }
          if (isDeepEqual(freshData[key], freshExpanded[key])) {
            (resolvedValues as Record<string, unknown>)[key] = freshExpanded[key];
            continue;
          }
          (patch as Record<string, unknown>)[key] = freshExpanded[key];
          keysToUpdate.push(key);
          const expectedGen = genSnap?.collectionGenerations?.[key];
          if (typeof expectedGen === 'number') {
            expectedGenerations[key] = expectedGen;
          }
        }

        if (keysToUpdate.length === 0) {
          return resolvedValues;
        }

        if (typeof window !== 'undefined' && typeof window.electronAPI?.dbWrite === 'function') {
          invalidateRawDbSnapshot();
          let persisted: DBData;
          try {
            persisted = await window.electronAPI.dbWrite(patch, {
              ...(Object.keys(expectedGenerations).length > 0 ? { expectedGenerations } : {}),
              conflictMode: 'reject',
            });
          } finally {
            invalidateRawDbSnapshot();
          }
          for (const key of keysToUpdate) {
            const hasReturned =
              persisted
              && typeof persisted === 'object'
              && Object.prototype.hasOwnProperty.call(persisted, key)
              && persisted[key] !== undefined;
            const resolvedValue = (
              hasReturned ? persisted[key] : freshExpanded[key]
            ) as DBData[typeof key];
            (resolvedValues as Record<string, unknown>)[key] = resolvedValue;
            dispatchDBUpdated(key, resolvedValue);
          }
          return resolvedValues;
        }

        for (const key of keysToUpdate) {
          const persistedValue = await commitCollectionMigration(
            key,
            freshExpanded[key],
            undefined,
            genSnap?.collectionGenerations?.[key],
          );
          (resolvedValues as Record<string, unknown>)[key] = persistedValue;
        }
        return resolvedValues;
      },
    );
    if (freshExpandedResult !== undefined) {
      data = { ...data, ...freshExpandedResult };
    }
  }

  const migratedProjects = migrateTasksToProjectModel(data.tasks || [], logicalToday, dayStartHour);
  const tasksAfterProjectMigration = migratedProjects.changed ? migratedProjects.tasks : data.tasks;
  const syncedProjects = syncProjectTasks(tasksAfterProjectMigration || [], logicalToday, dayStartHour);

  if (migratedProjects.changed || syncedProjects.changed) {
    anyMigrationChanged = true;
    data = { ...data, tasks: syncedProjects.tasks };
    if (canPersistUpdates) {
      const freshTasks = await persistFreshMigration(['tasks'], async (_freshRaw, freshData, genSnap) => {
        const freshDayStartHour = freshData.settings?.schedule?.dayStartHour ?? 0;
        const freshLogicalToday = formatLogicalDate(undefined, freshDayStartHour);
        const freshMigrated = migrateTasksToProjectModel(
          freshData.tasks,
          freshLogicalToday,
          freshDayStartHour,
        );
        const freshBaseTasks = freshMigrated.changed ? freshMigrated.tasks : freshData.tasks;
        const freshSynced = syncProjectTasks(
          freshBaseTasks,
          freshLogicalToday,
          freshDayStartHour,
        );
        if (!freshMigrated.changed && !freshSynced.changed) {
          return freshData.tasks;
        }
        return commitCollectionMigration(
          'tasks',
          freshSynced.tasks,
          undefined,
          genSnap?.collectionGenerations?.tasks,
        );
      });
      if (freshTasks !== undefined) {
        data = { ...data, tasks: freshTasks };
      }
    }
  }

  const migrated = migrateLegacyTaskLogsToRecords(data);
  if (migrated !== data) {
    anyMigrationChanged = true;
    data = migrated;
    if (canPersistUpdates) {
      const freshProgressRecords = await persistFreshMigration(
        ['progressRecords'],
        async (_freshRaw, freshData, genSnap) => {
          const freshMigrated = migrateLegacyTaskLogsToRecords(freshData);
          if (freshMigrated === freshData) {
            return freshData.progressRecords;
          }
          return commitCollectionMigration(
            'progressRecords',
            freshMigrated.progressRecords,
            undefined,
            genSnap?.collectionGenerations?.progressRecords,
          );
        },
      );
      if (freshProgressRecords !== undefined) {
        data = { ...data, progressRecords: freshProgressRecords };
      }
    }
  }

  const migratedRecurringTasks = migrateLegacyRecurringTaskInstances(data);
  if (migratedRecurringTasks.changed) {
    anyMigrationChanged = true;
    data = {
      ...data,
      tasks: migratedRecurringTasks.tasks,
      taskOccurrences: migratedRecurringTasks.taskOccurrences,
    };
    if (canPersistUpdates) {
      const freshRecurringResult = await persistFreshMigration(
        ['taskOccurrences', 'tasks'],
        async (_freshRaw, freshData, genSnap) => {
          const freshMigrated = migrateLegacyRecurringTaskInstances(freshData);
          if (!freshMigrated.changed) {
            return {
              tasks: freshData.tasks,
              taskOccurrences: freshData.taskOccurrences,
            };
          }
          if (typeof window !== 'undefined' && typeof window.electronAPI?.dbWrite === 'function') {
            const expectedGenerations: Partial<Record<keyof DBData, number>> = {};
            if (typeof genSnap?.collectionGenerations?.taskOccurrences === 'number') {
              expectedGenerations.taskOccurrences = genSnap.collectionGenerations.taskOccurrences;
            }
            if (typeof genSnap?.collectionGenerations?.tasks === 'number') {
              expectedGenerations.tasks = genSnap.collectionGenerations.tasks;
            }
            invalidateRawDbSnapshot();
            let persisted: DBData;
            try {
              persisted = await window.electronAPI.dbWrite(
                {
                  taskOccurrences: freshMigrated.taskOccurrences,
                  tasks: freshMigrated.tasks,
                },
                {
                  ...(Object.keys(expectedGenerations).length > 0 ? { expectedGenerations } : {}),
                  conflictMode: 'reject',
                },
              );
            } finally {
              invalidateRawDbSnapshot();
            }
            const nextTasks =
              persisted && Array.isArray(persisted.tasks)
                ? persisted.tasks
                : freshMigrated.tasks;
            const nextOccurrences =
              persisted && Array.isArray(persisted.taskOccurrences)
                ? persisted.taskOccurrences
                : freshMigrated.taskOccurrences;
            dispatchDBUpdated('taskOccurrences', nextOccurrences);
            dispatchDBUpdated('tasks', nextTasks);
            return {
              tasks: nextTasks,
              taskOccurrences: nextOccurrences,
            };
          }
          const persistedOccurrences = await commitCollectionMigration(
            'taskOccurrences',
            freshMigrated.taskOccurrences,
            undefined,
            genSnap?.collectionGenerations?.taskOccurrences,
          );
          const persistedTasks = await commitCollectionMigration(
            'tasks',
            freshMigrated.tasks,
            undefined,
            genSnap?.collectionGenerations?.tasks,
          );
          return {
            tasks: persistedTasks,
            taskOccurrences: persistedOccurrences,
          };
        },
      );
      if (freshRecurringResult !== undefined) {
        data = {
          ...data,
          tasks: freshRecurringResult.tasks,
          taskOccurrences: freshRecurringResult.taskOccurrences,
        };
      }
    }
  }

  if (data.settings?.general) {
    // exportPath points to a local filesystem directory and must remain device-local.
    const normalizedExportPath = normalizeExportDir(data.settings.general.exportPath, {
      treatAsDirectory: true,
    });
    if (normalizedExportPath && normalizedExportPath !== data.settings.general.exportPath) {
      anyMigrationChanged = true;
      data = {
        ...data,
        settings: {
          ...data.settings,
          general: {
            ...data.settings.general,
            exportPath: normalizedExportPath,
          },
        },
      };
      if (canPersistUpdates) {
        const freshSettings = await persistFreshMigration(
          ['settings'],
          async (_freshRaw, freshData, genSnap) => {
            const currentSettings = freshData.settings;
            if (!currentSettings?.general) {
              return currentSettings;
            }
            const freshNormalizedExportPath = normalizeExportDir(
              currentSettings.general.exportPath,
              { treatAsDirectory: true },
            );
            if (
              !freshNormalizedExportPath
              || freshNormalizedExportPath === currentSettings.general.exportPath
            ) {
              return currentSettings;
            }
            const fallbackSettings = {
              ...currentSettings,
              general: {
                ...currentSettings.general,
                exportPath: freshNormalizedExportPath,
              },
            };
            const persisted = await commitCollectionMigration(
              'settings',
              { general: { exportPath: freshNormalizedExportPath } } as DBData['settings'],
              fallbackSettings,
              genSnap?.collectionGenerations?.settings,
            );
            return normalizeSettings(persisted).settings;
          },
        );
        if (freshSettings !== undefined) {
          data = { ...data, settings: freshSettings };
        }
      }
    }
  }

  if (!anyMigrationChanged && currentCleanKey !== null && dbObservedEpoch === observedEpochAtReadStart) {
    verifiedCleanKey = currentCleanKey;
  }

  recordObservedCollections(
    data,
    !anyMigrationChanged && dbObservedEpoch === observedEpochAtReadStart
      ? genSnap?.collectionGenerations
      : undefined,
  );
  return data;
};

const dispatchImplicitlyChangedCollections = (
  previousObserved: Partial<DBData>,
  result: DBData | null | undefined,
  explicitKeys: ReadonlySet<keyof DBData>,
): void => {
  if (!result || typeof result !== 'object' || Array.isArray(result)) {
    return;
  }
  for (const key of Object.keys(result) as Array<keyof DBData>) {
    if (explicitKeys.has(key)) continue;
    if (!Object.prototype.hasOwnProperty.call(previousObserved, key)) continue;
    const prevValue = previousObserved[key];
    const nextValue = result[key];
    if (!isDeepEqual(prevValue, nextValue)) {
      dispatchDBUpdated(key, nextValue);
    }
  }
};

export const prewarmDB = async (): Promise<DBData> => getDB();

export const writeDB = async (
  patch: Partial<DBData>,
  options?: DBWriteOptions,
): Promise<DBData> => {
  assertExternalAgentWriteAllowed();

  if (!window.electronAPI?.dbWrite) {
    throw new Error('Database persistence is unavailable');
  }

  const previousObserved = { ...lastObservedCollections };
  verifiedCleanKey = null;
  dbObservedEpoch += 1;
  invalidateRawDbSnapshot();
  let result: DBData;
  try {
    result = options !== undefined
      ? await window.electronAPI.dbWrite(patch, options)
      : await window.electronAPI.dbWrite(patch);
  } finally {
    invalidateRawDbSnapshot();
  }

  const explicitKeys = new Set(Object.keys(patch) as Array<keyof DBData>);
  for (const key of explicitKeys) {
    delete (lastObservedGenerations as Record<string, unknown>)[key];
    const hasReturnedValue =
      result
      && typeof result === 'object'
      && Object.prototype.hasOwnProperty.call(result, key)
      && result[key] !== undefined;
    const returnedValue = hasReturnedValue ? result[key] : undefined;
    const dispatchedValue =
      key === 'settings'
        ? resolveSettingsDispatchValue(
            returnedValue,
            (patch.settings ?? result?.settings ?? DEFAULT_SETTINGS) as AppSettings,
          )
        : (returnedValue ?? patch[key]);
    dispatchDBUpdated(key, dispatchedValue as DBData[typeof key]);
  }
  dispatchImplicitlyChangedCollections(previousObserved, result, explicitKeys);
  recordObservedCollections(result);
  return result;
};

export const updateDB = async (
  key: keyof DBData,
  value: unknown,
  options?: {
    fallbackDispatchValue?: unknown;
    expectedGeneration?: number;
    conflictMode?: DBWriteConflictMode;
  },
): Promise<DBData> => {
  assertExternalAgentWriteAllowed();

  if (window.electronAPI?.dbUpdate) {
    const previousObserved = { ...lastObservedCollections };
    verifiedCleanKey = null;
    dbObservedEpoch += 1;
    delete (lastObservedGenerations as Record<string, unknown>)[key];
    invalidateRawDbSnapshot();
    const dbUpdateOptions: DBUpdateOptions | undefined =
      options?.expectedGeneration !== undefined || options?.conflictMode !== undefined
        ? {
            ...(options?.expectedGeneration !== undefined
              ? { expectedGeneration: options.expectedGeneration }
              : {}),
            ...(options?.conflictMode !== undefined
              ? { conflictMode: options.conflictMode }
              : {}),
          }
        : undefined;
    let result: DBData;
    try {
      result = dbUpdateOptions
        ? await window.electronAPI.dbUpdate(key, value, dbUpdateOptions)
        : await window.electronAPI.dbUpdate(key, value);
    } finally {
      invalidateRawDbSnapshot();
    }
    const hasReturnedValue =
      result
      && typeof result === 'object'
      && Object.prototype.hasOwnProperty.call(result, key)
      && result[key] !== undefined;
    const returnedValue = hasReturnedValue ? result[key] : undefined;
    const dispatchedValue =
      key === 'settings' && options?.fallbackDispatchValue
        ? resolveSettingsDispatchValue(returnedValue, options.fallbackDispatchValue as AppSettings)
        : (returnedValue ?? options?.fallbackDispatchValue ?? value);
    dispatchDBUpdated(key, dispatchedValue as DBData[typeof key]);
    dispatchImplicitlyChangedCollections(previousObserved, result, new Set([key]));
    recordObservedCollections(result);
    return result;
  }

  throw new Error('Database persistence is unavailable');
};

export const replaceAllData = async (snapshot: Partial<DBData>): Promise<DBData> => {
  assertExternalAgentWriteAllowed();

  if (!window.electronAPI?.dbReplaceAll) {
    throw new Error('dbReplaceAll is unavailable');
  }

  verifiedCleanKey = null;
  dbObservedEpoch += 1;
  lastObservedCollections = {};
  lastObservedGenerations = {};
  invalidateRawDbSnapshot();
  let rawResult: DBData;
  try {
    rawResult = await window.electronAPI.dbReplaceAll(snapshot);
  } finally {
    invalidateRawDbSnapshot();
  }
  clearAuthorizedLocalMediaCache();
  const result = extractAndRecordCleanupWarnings(rawResult);
  recordObservedCollections(result);
  dispatchAllDBUpdated(result);
  return result;
};

export const clearAllData = async (opts?: { keepSettings?: boolean }): Promise<DBData> => {
  assertExternalAgentWriteAllowed();

  const keepSettings = opts?.keepSettings !== false;
  verifiedCleanKey = null;
  dbObservedEpoch += 1;
  lastObservedCollections = {};
  lastObservedGenerations = {};

  if (window.electronAPI?.dbClearAll) {
    invalidateRawDbSnapshot();
    let rawResult: DBData;
    try {
      rawResult = await window.electronAPI.dbClearAll({ keepSettings });
    } finally {
      invalidateRawDbSnapshot();
    }
    clearAuthorizedLocalMediaCache();
    const result = extractAndRecordCleanupWarnings(rawResult);
    const dispatchedResult =
      !keepSettings && !Object.prototype.hasOwnProperty.call(result, 'settings')
        ? { ...result, settings: undefined }
        : result;
    recordObservedCollections(dispatchedResult);
    dispatchAllDBUpdated(dispatchedResult);
    return result;
  }

  clearAuthorizedLocalMediaCache();

  const empty: DBData = {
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
    reflectionLetters: [],
    aiMemoryCards: [],
    aiChatSessions: [],
    aiChatMessages: [],
    aiActionProposals: [],
    aiActionExecutions: [],
    aiAssistantProfiles: [],
    aiExternalToolConfigs: [],
    ...(keepSettings ? { settings: DEFAULT_SETTINGS } : { settings: undefined }),
  };

  invalidateRawDbSnapshot();
  dispatchAllDBUpdated(empty);

  return empty;
};
