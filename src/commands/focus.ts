import { v4 as uuidv4 } from 'uuid';
import type {
  DBData,
  FocusLog,
  HabitRecord,
  ProgressRecord,
  Task,
} from '../types';
import {
  appRepository,
  readCollectionGeneration,
  writeCollectionWithConflictGuard,
  type AppRepository,
} from '../repositories/appRepository';
import { focusRepository, type FocusRepository } from '../repositories/focusRepository';
import { habitRepository, type HabitRepository } from '../repositories/habitRepository';
import { progressRepository, type ProgressRepository } from '../repositories/progressRepository';
import { taskRepository, type TaskRepository } from '../repositories/taskRepository';
import { buildDailyStatsFromFocusLogs } from './focusDerived';
import { clampDaysCount } from '../utils/dayCountProgress';
import { enqueueCollectionsOp } from '../utils/commandQueue';
import { splitFocusSpanAcrossMidnight } from '../utils/focusLogSplit';
import { invalidateRawDbSnapshot } from '../services/dbSnapshot';
import {
  getExternalAgentWriteBlockedMessage,
  isExternalAgentWriteBlocked,
} from '../services/externalAgentLeaseState';
import { formatLogicalDate, isValidCalendarDate, normalizeDayStartHour } from '../utils/logicalDate';
import type { ElectronAPI } from '../types/electronApi';
import { findActiveHabitRecord, isActiveFocusLog } from '../utils/syncFilters';
import { sumTaskProgress } from '../services/progressRecords';
import { resolveProjectStartDate, syncProjectTask } from '../services/projectRules';
import { toSafePositiveNumber } from '../utils/numberSanitize';

export interface FocusSessionWriteOptions {
  dateKind?: 'physical' | 'logical';
  startAtMs?: number;
  endAtMs?: number;
}

export type FocusDeleteScope = 'single' | 'session';

export interface DeleteFocusSessionOptions {
  scope?: FocusDeleteScope;
}

export interface FocusCommands {
  addFocusSession: (log: Omit<FocusLog, 'id'>, options?: FocusSessionWriteOptions) => Promise<void>;
  replaceFocusSession: (recordId: string, log: Omit<FocusLog, 'id'>, options?: FocusSessionWriteOptions) => Promise<{ changed: boolean }>;
  deleteFocusSession: (recordId: string, options?: DeleteFocusSessionOptions) => Promise<void>;
  restoreFocusSessions: (logs: FocusLog[]) => Promise<void>;
}

interface FocusCommandDeps {
  appRepo?: AppRepository;
  focusRepo?: Pick<FocusRepository, 'writeAll'>;
  taskRepo?: Pick<TaskRepository, 'writeAll'>;
  progressRepo?: Pick<ProgressRepository, 'writeAll'>;
  habitRepo?: Pick<HabitRepository, 'writeHabitRecords'>;
  createId?: () => string;
  now?: () => string;
}

const DAY_UNIT = '天';
const RECURRING_TASK_OCCURRENCE_ID_REGEX = /^(.+):(\d{4}-\d{2}-\d{2})$/;

const isFocusDayProgressTask = (task: Task) =>
  task.dateMode === 'progress' &&
  task.progressConfig?.unit === DAY_UNIT;

export const resolveFocusTaskTargetId = (
  taskId: string | undefined,
  taskMap?: ReadonlyMap<string, Task>,
): string | undefined => {
  if (!taskId) {
    return undefined;
  }
  if (taskMap?.has(taskId)) {
    return taskId;
  }
  const match = RECURRING_TASK_OCCURRENCE_ID_REGEX.exec(taskId);
  if (match && match[1] && match[2] && isValidCalendarDate(match[2])) {
    return match[1];
  }
  return taskId;
};

const buildTaskDurationMap = (logs: FocusLog[], taskMap?: ReadonlyMap<string, Task>) => {
  const byTask = new Map<string, number>();
  logs.filter(isActiveFocusLog).forEach((log) => {
    const resolvedTaskId = resolveFocusTaskTargetId(log.taskId, taskMap);
    const duration = toSafePositiveNumber(log.duration);
    if (!resolvedTaskId || duration <= 0) {
      return;
    }

    byTask.set(resolvedTaskId, (byTask.get(resolvedTaskId) || 0) + duration);
  });
  return byTask;
};

interface HabitDurationEntry {
  habitId: string;
  date: string;
  duration: number;
}

const buildHabitDurationMap = (logs: FocusLog[]): Map<string, HabitDurationEntry> => {
  const byHabitDate = new Map<string, HabitDurationEntry>();
  logs.filter(isActiveFocusLog).forEach((log) => {
    const duration = toSafePositiveNumber(log.duration);
    if (!log.habitId || duration <= 0) {
      return;
    }

    const key = JSON.stringify([log.habitId, log.date]);
    const existing = byHabitDate.get(key);
    if (existing) {
      existing.duration += duration;
    } else {
      byHabitDate.set(key, {
        habitId: log.habitId,
        date: log.date,
        duration,
      });
    }
  });
  return byHabitDate;
};

export const buildFocusDayRecords = (
  logs: FocusLog[],
  existingRecords: ProgressRecord[],
  tasks: Task[],
  nowIso: string,
): ProgressRecord[] => {
  const taskMap = new Map(tasks.map((task) => [task.id, task]));
  const existingFocusRecords = new Map(
    existingRecords
      .filter((record) => record.source === 'focus' && record.unitType === 'day')
      .map((record) => [record.id, record]),
  );

  const byTaskDate = new Map<string, { taskId: string; date: string }>();
  logs.filter(isActiveFocusLog).forEach((log) => {
    const resolvedTaskId = resolveFocusTaskTargetId(log.taskId, taskMap);
    if (!resolvedTaskId || toSafePositiveNumber(log.duration) <= 0) {
      return;
    }

    const task = taskMap.get(resolvedTaskId);
    if (!task || task.deletedAt || !isFocusDayProgressTask(task)) {
      return;
    }

    byTaskDate.set(JSON.stringify([resolvedTaskId, log.date]), { taskId: resolvedTaskId, date: log.date });
  });

  return [...byTaskDate.values()]
    .sort((a, b) => (a.taskId === b.taskId ? a.date.localeCompare(b.date) : a.taskId.localeCompare(b.taskId)))
    .map(({ taskId, date }) => {
      const id = `${taskId}:${date}:focus-day`;
      const existing = existingFocusRecords.get(id);
      return {
        id,
        taskId,
        date,
        unitType: 'day',
        delta: 1,
        note: '专注计时',
        source: 'focus',
        createdAt: existing?.createdAt || nowIso,
        updatedAt: nowIso,
        ...(existing?.deletedAt ? { deletedAt: existing.deletedAt } : {}),
      };
    });
};

export const materializeFocusLogs = (
  input: Omit<FocusLog, 'id'>,
  nowIso: string,
  createId: () => string,
  opts?: {
    preserveFirstId?: string;
    preserveCreatedAt?: string;
    dayStartHour?: number;
    dateKind?: 'physical' | 'logical';
    startAtMs?: number;
    endAtMs?: number;
  },
): FocusLog[] =>
  splitFocusSpanAcrossMidnight(input, {
    dayStartHour: opts?.dayStartHour,
    dateKind: opts?.dateKind,
    startAtMs: opts?.startAtMs,
    endAtMs: opts?.endAtMs,
  }).map((item, index) => ({
    ...item,
    id: index === 0 && opts?.preserveFirstId ? opts.preserveFirstId : createId(),
    createdAt: index === 0 && opts?.preserveCreatedAt ? opts.preserveCreatedAt : nowIso,
    updatedAt: nowIso,
    deletedAt: null,
  }));

export const removeFocusSessionLogs = (
  logs: FocusLog[],
  target: FocusLog | undefined,
  recordId: string,
  nowIso: string,
  scope: FocusDeleteScope = 'session',
): FocusLog[] =>
  logs.map((item) => {
    const shouldDelete = scope === 'single'
      ? item.id === recordId
      : (target?.sessionId ? item.sessionId === target.sessionId : item.id === recordId);
    if (!shouldDelete || item.deletedAt) {
      return item;
    }

    return {
      ...item,
      updatedAt: nowIso,
      deletedAt: nowIso,
    };
  });

export const replaceFocusSessionLogs = (
  logs: FocusLog[],
  recordId: string,
  replacements: FocusLog[],
  existingSessionId?: string,
  createId: () => string = uuidv4,
): FocusLog[] => {
  if (replacements.length === 0) {
    return logs;
  }

  const sharedSessionId = existingSessionId || replacements[0]?.sessionId;
  const hasActiveSibling = Boolean(
    sharedSessionId
    && logs.some(
      (item) => item.id !== recordId && !item.deletedAt && item.sessionId === sharedSessionId,
    ),
  );
  const detachedSessionId = replacements.length > 1 && hasActiveSibling
    ? createId()
    : undefined;
  const normalizedReplacements = detachedSessionId
    ? replacements.map((slice) => ({ ...slice, sessionId: detachedSessionId }))
    : replacements;

  const consumedIndices = new Set<number>();

  const nextLogs = logs.map((item) => {
    if (item.id === recordId) {
      const firstReplacement = normalizedReplacements[0];
      if (firstReplacement) {
        consumedIndices.add(0);
        return {
          ...firstReplacement,
          id: recordId,
          createdAt: item.createdAt || firstReplacement.createdAt,
        };
      }
      return item;
    }

    return item;
  });

  const existingIds = new Set(nextLogs.map((item) => item.id));
  const extraAppends: FocusLog[] = [];
  normalizedReplacements.forEach((slice, index) => {
    if (consumedIndices.has(index)) {
      return;
    }
    let nextId = slice.id;
    if (!nextId || existingIds.has(nextId)) {
      let suffix = 1;
      do {
        nextId = `${slice.id || recordId}-slice-${index}-${suffix}`;
        suffix += 1;
      } while (existingIds.has(nextId));
    }
    existingIds.add(nextId);
    extraAppends.push(nextId === slice.id ? slice : { ...slice, id: nextId });
  });

  return [...nextLogs, ...extraAppends];
};

export interface FocusMutationDraftResult {
  changedKeys: Array<keyof DBData>;
  nextFocusLogs: FocusLog[];
  updatedDailyStats: DBData['dailyStats'];
  updatedTasks?: Task[];
  updatedProgressRecords?: ProgressRecord[];
  updatedHabitRecords?: HabitRecord[];
}

interface TaskAndProgressMutationResult {
  updatedTasks: Task[];
  updatedProgressRecords: ProgressRecord[];
}

const computeTaskAndProgressMutation = (
  snapshot: DBData,
  nextFocusLogs: FocusLog[],
  previousLogs: FocusLog[],
  nowIso: string,
  logsForDayRecords: FocusLog[] = nextFocusLogs,
): TaskAndProgressMutationResult | undefined => {
  const dayStartHour = normalizeDayStartHour(snapshot.settings?.schedule?.dayStartHour);
  const currentDate = formatLogicalDate(nowIso, dayStartHour);

  const taskMap = new Map(snapshot.tasks.map((task) => [task.id, task]));
  const oldFocusByTask = buildTaskDurationMap(previousLogs, taskMap);
  const newFocusByTask = buildTaskDurationMap(nextFocusLogs, taskMap);

  const existingProgressRecords = snapshot.progressRecords ?? [];
  const rebuiltFocusRecords = buildFocusDayRecords(
    logsForDayRecords,
    existingProgressRecords,
    snapshot.tasks,
    nowIso,
  );
  const deletedTaskIds = new Set(
    snapshot.tasks.filter((task) => Boolean(task.deletedAt)).map((task) => task.id),
  );
  const preservedProgressRecords = existingProgressRecords.filter(
    (record) =>
      !(record.source === 'focus' && record.unitType === 'day') ||
      deletedTaskIds.has(record.taskId),
  );
  const updatedProgressRecords = [...preservedProgressRecords, ...rebuiltFocusRecords];

  const affectedTaskIds = new Set([
    ...oldFocusByTask.keys(),
    ...newFocusByTask.keys(),
    ...rebuiltFocusRecords.map((record) => record.taskId),
    ...existingProgressRecords
      .filter((record) => record.source === 'focus' && record.unitType === 'day')
      .map((record) => record.taskId),
  ]);

  if (affectedTaskIds.size === 0) {
    return undefined;
  }

  const updatedTasks = snapshot.tasks.map((task) => {
    if (!affectedTaskIds.has(task.id) || task.deletedAt) {
      return task;
    }

    let candidate = task;
    let changed = false;

    const oldFocusDuration = oldFocusByTask.get(task.id) || 0;
    const newFocusDuration = newFocusByTask.get(task.id) || 0;
    const baseTimeSpent = Math.max(0, (task.timeSpent || 0) - oldFocusDuration);
    const nextTimeSpent = Math.round(baseTimeSpent + newFocusDuration);
    if (nextTimeSpent !== (task.timeSpent || 0)) {
      candidate = { ...candidate, timeSpent: nextTimeSpent };
      changed = true;
    }

    if (
      candidate.dateMode === 'progress'
      && candidate.progressConfig?.type === 'time'
      && candidate.progressConfig.unit !== DAY_UNIT
      && candidate.progressConfig.currentCount !== nextTimeSpent
    ) {
      candidate = {
        ...candidate,
        progressConfig: {
          ...candidate.progressConfig,
          currentCount: nextTimeSpent,
        },
      };
      changed = true;
    }

    if (isFocusDayProgressTask(candidate)) {
      const oldRecordedDays = Math.max(0, sumTaskProgress(candidate.id, existingProgressRecords, 'day'));
      const newRecordedDays = Math.max(0, sumTaskProgress(candidate.id, updatedProgressRecords, 'day'));
      const currentDays = Number.isFinite(Number(candidate.progressConfig?.currentCount))
        ? Math.max(0, Math.round(Number(candidate.progressConfig?.currentCount)))
        : 0;
      const baseDays = Math.max(0, currentDays - oldRecordedDays);
      const rawNextDays = Math.max(0, baseDays + newRecordedDays);
      const nextCurrentCount = newRecordedDays < oldRecordedDays
        ? rawNextDays
        : Math.max(
            currentDays,
            clampDaysCount(rawNextDays, resolveProjectStartDate(candidate, dayStartHour), currentDate),
          );
      if (candidate.progressConfig?.currentCount !== nextCurrentCount) {
        candidate = {
          ...candidate,
          progressConfig: {
            ...candidate.progressConfig!,
            currentCount: nextCurrentCount,
          },
        };
        changed = true;
      }
    }

    if (candidate.dateMode === 'progress' && candidate.progressConfig) {
      const syncResult = syncProjectTask(candidate, currentDate, dayStartHour);
      if (syncResult.changed) {
        candidate = syncResult.task;
        changed = true;
      }
    }

    return changed ? { ...candidate, updatedAt: nowIso } : task;
  });

  return {
    updatedTasks,
    updatedProgressRecords,
  };
};

const computeHabitRecordsMutation = (
  snapshot: DBData,
  nextFocusLogs: FocusLog[],
  previousLogs: FocusLog[],
  nowIso: string,
  createId: () => string,
): HabitRecord[] | undefined => {
  const oldHabitByDate = buildHabitDurationMap(previousLogs);
  const newHabitByDate = buildHabitDurationMap(nextFocusLogs);
  const affectedHabitKeys = new Set([...oldHabitByDate.keys(), ...newHabitByDate.keys()]);

  if (affectedHabitKeys.size === 0) {
    return undefined;
  }

  let updatedHabitRecords: HabitRecord[] = [...snapshot.habitRecords];
  let changed = false;

  affectedHabitKeys.forEach((key) => {
    const oldEntry = oldHabitByDate.get(key);
    const newEntry = newHabitByDate.get(key);
    const entry = newEntry ?? oldEntry;
    if (!entry) {
      return;
    }
    const { habitId, date } = entry;
    const habit = snapshot.habits.find((item) => item.id === habitId);
    const isTimeHabitActive = Boolean(habit && !habit.deletedAt && !habit.archived && habit.type === 'time');
    // 仅对活跃的计时类习惯累加专注分钟数；已归档、已删除、不存在及计次/布尔类习惯一律跳过，避免把分钟数错误写入次数或完成状态。
    if (!isTimeHabitActive) {
      return;
    }
    const currentRecord = findActiveHabitRecord(updatedHabitRecords, habitId, date);
    const deletedRecord = [...updatedHabitRecords]
      .reverse()
      .find((record) => record.habitId === habitId && record.date === date && record.deletedAt);
    const baseValue = Math.max(0, (currentRecord?.value || 0) - (oldEntry?.duration || 0));
    const nextValue = baseValue + (newEntry?.duration || 0);

    if (nextValue <= 0) {
      const hasAnyActiveForHabitDate = updatedHabitRecords.some(
        (record) => record.habitId === habitId && record.date === date && !record.deletedAt,
      );
      if (hasAnyActiveForHabitDate) {
        changed = true;
        updatedHabitRecords = updatedHabitRecords.map((record) =>
          record.habitId === habitId && record.date === date && !record.deletedAt
            ? {
                ...record,
                updatedAt: nowIso,
                deletedAt: nowIso,
              }
            : record,
        );
      }
      return;
    }

    const completed = habit ? nextValue >= habit.goal : currentRecord?.completed || false;
    if (currentRecord) {
      if (
        currentRecord.value !== nextValue
        || currentRecord.completed !== completed
        || !currentRecord.createdAt
      ) {
        changed = true;
        updatedHabitRecords = updatedHabitRecords.map((record) =>
          record.id === currentRecord.id
            ? {
                ...record,
                value: nextValue,
                completed,
                createdAt: record.createdAt || nowIso,
                updatedAt: nowIso,
                deletedAt: record.deletedAt ?? null,
              }
            : record,
        );
      }
    } else if (deletedRecord) {
      changed = true;
      updatedHabitRecords = updatedHabitRecords.map((record) =>
        record.id === deletedRecord.id
          ? {
              ...record,
              value: nextValue,
              completed,
              createdAt: record.createdAt || nowIso,
              updatedAt: nowIso,
              deletedAt: null,
            }
          : record,
      );
    } else {
      changed = true;
      updatedHabitRecords = [
        ...updatedHabitRecords,
        {
          id: createId(),
          habitId,
          date,
          value: nextValue,
          completed,
          createdAt: nowIso,
          updatedAt: nowIso,
          deletedAt: null,
        },
      ];
    }
  });

  return changed ? updatedHabitRecords : undefined;
};

export const computeFocusMutationDraft = (
  snapshot: DBData,
  nextFocusLogs: FocusLog[],
  previousLogs: FocusLog[],
  nowIso: string,
  createId: () => string,
): FocusMutationDraftResult => {
  const updatedDailyStats = buildDailyStatsFromFocusLogs(nextFocusLogs);
  const taskAndProgress = computeTaskAndProgressMutation(
    snapshot,
    nextFocusLogs,
    previousLogs,
    nowIso,
  );
  const updatedHabitRecords = computeHabitRecordsMutation(
    snapshot,
    nextFocusLogs,
    previousLogs,
    nowIso,
    createId,
  );

  const changedKeys: Array<keyof DBData> = ['focusLogs', 'dailyStats'];
  if (taskAndProgress) {
    changedKeys.push('tasks', 'progressRecords');
  }
  if (updatedHabitRecords) {
    changedKeys.push('habitRecords');
  }

  return {
    changedKeys,
    nextFocusLogs,
    updatedDailyStats,
    ...(taskAndProgress
      ? {
          updatedTasks: taskAndProgress.updatedTasks,
          updatedProgressRecords: taskAndProgress.updatedProgressRecords,
        }
      : {}),
    ...(updatedHabitRecords ? { updatedHabitRecords } : {}),
  };
};

export const createFocusCommands = (
  deps: FocusCommandDeps = {},
): FocusCommands => {
  const appRepo = deps.appRepo ?? appRepository;
  const focusRepo = deps.focusRepo ?? focusRepository;
  const taskRepo = deps.taskRepo ?? taskRepository;
  const progressRepo = deps.progressRepo ?? progressRepository;
  const habitRepo = deps.habitRepo ?? habitRepository;
  const createId = deps.createId ?? uuidv4;
  const now = deps.now ?? (() => new Date().toISOString());
  const hasCustomRepos = Boolean(
    deps.appRepo || deps.focusRepo || deps.taskRepo || deps.progressRepo || deps.habitRepo,
  );

  const getDesktopFocusMutate = (): NonNullable<ElectronAPI['focusLogMutate']> | null => {
    if (hasCustomRepos || typeof window === 'undefined') {
      return null;
    }
    const fn = window.electronAPI?.focusLogMutate;
    return typeof fn === 'function' ? fn : null;
  };

  const assertDesktopFocusWriteAllowed = (): void => {
    if (!isExternalAgentWriteBlocked()) {
      return;
    }
    const error = new Error(getExternalAgentWriteBlockedMessage()) as Error & { code?: string };
    error.code = 'EXTERNAL_WRITE_LEASE_ACTIVE';
    throw error;
  };

  const readFreshSnapshot = async (): Promise<DBData> => {
    if (!deps.appRepo) {
      invalidateRawDbSnapshot();
    }
    return appRepo.readSnapshot();
  };

  const persistFocusMutation = async (
    nextFocusLogs: FocusLog[],
    previousLogs: FocusLog[],
    initialSnapshot?: Awaited<ReturnType<AppRepository['readSnapshot']>>,
  ) => {
    const mutationNowIso = now();
    const updatedDailyStats = buildDailyStatsFromFocusLogs(nextFocusLogs);
    const canGuardGen = !deps.appRepo && !deps.focusRepo;

    if (canGuardGen && typeof appRepo.writeCollections === 'function') {
      const genSnap = typeof window !== 'undefined' && typeof window.electronAPI?.dbGetGenerations === 'function'
        ? await window.electronAPI.dbGetGenerations()
        : undefined;
      const expectedGenerations: Partial<Record<keyof DBData, number>> = {};
      if (genSnap?.collectionGenerations?.focusLogs !== undefined) {
        expectedGenerations.focusLogs = genSnap.collectionGenerations.focusLogs;
      }
      if (genSnap?.collectionGenerations?.dailyStats !== undefined) {
        expectedGenerations.dailyStats = genSnap.collectionGenerations.dailyStats;
      }
      await appRepo.writeCollections(
        { focusLogs: nextFocusLogs, dailyStats: updatedDailyStats },
        Object.keys(expectedGenerations).length > 0
          ? { expectedGenerations, conflictMode: 'reject' }
          : undefined,
      );
    } else {
      const focusGen = canGuardGen ? await readCollectionGeneration('focusLogs') : undefined;
      await focusRepo.writeAll(nextFocusLogs);
      if (canGuardGen && focusGen !== undefined) {
        await writeCollectionWithConflictGuard(appRepo, 'dailyStats', updatedDailyStats, await readCollectionGeneration('dailyStats'));
      } else {
        await appRepo.writeCollection('dailyStats', updatedDailyStats);
      }
    }

    const hasAffectedTasksHint =
      previousLogs.some((item) => Boolean(item.taskId))
      || nextFocusLogs.some((item) => Boolean(item.taskId))
      || (initialSnapshot?.progressRecords ?? []).some(
        (record) => record.source === 'focus' && record.unitType === 'day',
      );
    const hasAffectedHabitsHint =
      previousLogs.some((item) => Boolean(item.habitId))
      || nextFocusLogs.some((item) => Boolean(item.habitId));

    let wroteTasksOrProgress = false;
    let latestSnapshot: DBData | undefined;

    if (hasAffectedTasksHint) {
      latestSnapshot = await readFreshSnapshot();
      const knownLogIds = new Set(nextFocusLogs.map((item) => item.id));
      const concurrentAddedLogs = (latestSnapshot.focusLogs ?? []).filter(
        (item) => !knownLogIds.has(item.id),
      );
      const logsForDayRecords =
        concurrentAddedLogs.length > 0
          ? [...nextFocusLogs, ...concurrentAddedLogs]
          : nextFocusLogs;

      const taskAndProgress = computeTaskAndProgressMutation(
        latestSnapshot,
        nextFocusLogs,
        previousLogs,
        mutationNowIso,
        logsForDayRecords,
      );

      if (taskAndProgress) {
        await taskRepo.writeAll(taskAndProgress.updatedTasks);
        await progressRepo.writeAll(taskAndProgress.updatedProgressRecords);
        wroteTasksOrProgress = true;
      }
    }

    if (hasAffectedHabitsHint) {
      const habitSnapshot =
        wroteTasksOrProgress || !latestSnapshot
          ? await readFreshSnapshot()
          : latestSnapshot;
      const updatedHabitRecords = computeHabitRecordsMutation(
        habitSnapshot,
        nextFocusLogs,
        previousLogs,
        mutationNowIso,
        createId,
      );

      if (updatedHabitRecords) {
        await habitRepo.writeHabitRecords(updatedHabitRecords);
      }
    }
  };

  const FOCUS_LOCK_KEYS = ['dailyStats', 'focusLogs', 'habitRecords', 'progressRecords', 'tasks'] as const;

  return {
    addFocusSession: (log, options) => enqueueCollectionsOp(FOCUS_LOCK_KEYS, async () => {
      const focusMutate = getDesktopFocusMutate();
      if (focusMutate) {
        assertDesktopFocusWriteAllowed();
        invalidateRawDbSnapshot();
        try {
          await focusMutate({ action: 'add', log, options });
        } finally {
          invalidateRawDbSnapshot();
        }
        return;
      }

      const snapshot = await readFreshSnapshot();
      const nowIso = now();
      const dayStartHour = normalizeDayStartHour(snapshot.settings?.schedule?.dayStartHour);
      const logsToInsert = materializeFocusLogs(log, nowIso, createId, {
        dayStartHour,
        dateKind: options?.dateKind ?? 'physical',
        startAtMs: options?.startAtMs,
        endAtMs: options?.endAtMs,
      });
      const updatedLogs = [...snapshot.focusLogs, ...logsToInsert];
      await persistFocusMutation(updatedLogs, snapshot.focusLogs, snapshot);
    }),
    replaceFocusSession: (recordId, log, options) => enqueueCollectionsOp(FOCUS_LOCK_KEYS, async () => {
      const focusMutate = getDesktopFocusMutate();
      if (focusMutate) {
        assertDesktopFocusWriteAllowed();
        invalidateRawDbSnapshot();
        try {
          const result = await focusMutate({ action: 'replace', recordId, log, options });
          return { changed: result.action === 'replace' ? result.changed : false };
        } finally {
          invalidateRawDbSnapshot();
        }
      }

      const snapshot = await readFreshSnapshot();
      const existingRecord = snapshot.focusLogs.find((item) => item.id === recordId && !item.deletedAt);
      if (!existingRecord) {
        return { changed: false };
      }
      const nowIso = now();
      const dayStartHour = normalizeDayStartHour(snapshot.settings?.schedule?.dayStartHour);
      const resolvedSessionId = log.sessionId || existingRecord.sessionId;
      const logsToInsert = materializeFocusLogs(
        {
          ...log,
          sessionId: resolvedSessionId,
        },
        nowIso,
        createId,
        {
          preserveFirstId: recordId,
          preserveCreatedAt: existingRecord.createdAt,
          dayStartHour,
          dateKind: options?.dateKind ?? 'logical',
          startAtMs: options?.startAtMs,
          endAtMs: options?.endAtMs,
        },
      );
      const updatedLogs = replaceFocusSessionLogs(
        snapshot.focusLogs,
        recordId,
        logsToInsert,
        existingRecord.sessionId,
        createId,
      );
      await persistFocusMutation(updatedLogs, snapshot.focusLogs, snapshot);
      return { changed: true };
    }),
    deleteFocusSession: (recordId, options) => enqueueCollectionsOp(FOCUS_LOCK_KEYS, async () => {
      const scope: FocusDeleteScope = options?.scope === 'single' ? 'single' : 'session';
      const focusMutate = getDesktopFocusMutate();
      if (focusMutate) {
        assertDesktopFocusWriteAllowed();
        invalidateRawDbSnapshot();
        try {
          await focusMutate({
            action: 'delete',
            recordId,
            ...(options?.scope !== undefined ? { scope } : {}),
          });
        } finally {
          invalidateRawDbSnapshot();
        }
        return;
      }

      const snapshot = await readFreshSnapshot();
      const existingRecord = snapshot.focusLogs.find((item) => item.id === recordId && !item.deletedAt);
      if (!existingRecord) {
        return;
      }
      const updatedLogs = removeFocusSessionLogs(snapshot.focusLogs, existingRecord, recordId, now(), scope);
      await persistFocusMutation(updatedLogs, snapshot.focusLogs, snapshot);
    }),
    restoreFocusSessions: (logs) => enqueueCollectionsOp(FOCUS_LOCK_KEYS, async () => {
      if (logs.length === 0) {
        return;
      }

      const focusMutate = getDesktopFocusMutate();
      if (focusMutate) {
        assertDesktopFocusWriteAllowed();
        invalidateRawDbSnapshot();
        try {
          await focusMutate({ action: 'restore', logs });
        } finally {
          invalidateRawDbSnapshot();
        }
        return;
      }

      const snapshot = await readFreshSnapshot();
      const snapshotById = new Map(logs.map((item) => [item.id, item]));
      const restoredAt = now();
      let changed = false;
      const updatedLogs = snapshot.focusLogs.map((item) => {
        const snapshotLog = snapshotById.get(item.id);
        if (!snapshotLog || !item.deletedAt) {
          return item;
        }

        changed = true;
        return {
          ...snapshotLog,
          updatedAt: restoredAt,
          deletedAt: null,
        };
      });

      if (!changed) {
        return;
      }

      await persistFocusMutation(updatedLogs, snapshot.focusLogs, snapshot);
    }),
  };
};

const defaultFocusCommands = createFocusCommands();

export const addFocusSession = defaultFocusCommands.addFocusSession;
export const replaceFocusSession = defaultFocusCommands.replaceFocusSession;
export const deleteFocusSession = defaultFocusCommands.deleteFocusSession;
export const restoreFocusSessions = defaultFocusCommands.restoreFocusSessions;
