import dayjs from 'dayjs';
import { v4 as uuidv4 } from 'uuid';
import type {
  DBData,
  FocusLog,
  HabitRecord,
  ProgressRecord,
  Task,
} from '../types';
import { appRepository, type AppRepository } from '../repositories/appRepository';
import { focusRepository, type FocusRepository } from '../repositories/focusRepository';
import { habitRepository, type HabitRepository } from '../repositories/habitRepository';
import { progressRepository, type ProgressRepository } from '../repositories/progressRepository';
import { taskRepository, type TaskRepository } from '../repositories/taskRepository';
import { buildDailyStatsFromFocusLogs } from './focusDerived';
import { clampDaysCount } from '../utils/dayCountProgress';
import { enqueueCollectionOps } from '../utils/commandQueue';
import { splitFocusSpanAcrossMidnight } from '../utils/focusLogSplit';
import { invalidateRawDbSnapshot } from '../services/dbSnapshot';
import { formatLogicalDate, normalizeDayStartHour } from '../utils/logicalDate';
import { findActiveHabitRecord, isActiveFocusLog } from '../utils/syncFilters';
import { sumTaskProgress } from '../services/progressRecords';
import { syncProjectTask } from '../services/projectRules';

export interface FocusSessionWriteOptions {
  dateKind?: 'physical' | 'logical';
  startAtMs?: number;
  endAtMs?: number;
}

export interface FocusCommands {
  addFocusSession: (log: Omit<FocusLog, 'id'>, options?: FocusSessionWriteOptions) => Promise<void>;
  replaceFocusSession: (recordId: string, log: Omit<FocusLog, 'id'>, options?: FocusSessionWriteOptions) => Promise<{ changed: boolean }>;
  deleteFocusSession: (recordId: string) => Promise<void>;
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

const isFocusDayProgressTask = (task: Task) =>
  task.dateMode === 'progress' &&
  task.progressConfig?.unit === DAY_UNIT;

const buildTaskDurationMap = (logs: FocusLog[]) => {
  const byTask = new Map<string, number>();
  logs.filter(isActiveFocusLog).forEach((log) => {
    if (!log.taskId || Number(log.duration) <= 0) {
      return;
    }

    byTask.set(log.taskId, (byTask.get(log.taskId) || 0) + log.duration);
  });
  return byTask;
};

const buildHabitDurationMap = (logs: FocusLog[]) => {
  const byHabitDate = new Map<string, number>();
  logs.filter(isActiveFocusLog).forEach((log) => {
    if (!log.habitId) {
      return;
    }

    const key = `${log.habitId}::${log.date}`;
    byHabitDate.set(key, (byHabitDate.get(key) || 0) + log.duration);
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
    if (!log.taskId || Number(log.duration) <= 0) {
      return;
    }

    const task = taskMap.get(log.taskId);
    if (!task || task.deletedAt || !isFocusDayProgressTask(task)) {
      return;
    }

    byTaskDate.set(`${log.taskId}::${log.date}`, { taskId: log.taskId, date: log.date });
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
): FocusLog[] =>
  logs.map((item) => {
    const shouldDelete = target?.sessionId ? item.sessionId === target.sessionId : item.id === recordId;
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
): FocusLog[] => {
  const replacementById = new Map(replacements.map((item) => [item.id, item]));
  const isMultiSliceReplace = replacements.length > 1 && Boolean(existingSessionId);
  const extraSlicesByDate = new Map<string, FocusLog[]>();

  if (isMultiSliceReplace) {
    for (const item of replacements) {
      if (item.id === recordId) {
        continue;
      }
      const list = extraSlicesByDate.get(item.date) ?? [];
      list.push(item);
      extraSlicesByDate.set(item.date, list);
    }
  }

  const nextLogs = logs.map((item) => {
    if (item.id === recordId) {
      const replacement = replacementById.get(item.id);
      if (replacement) {
        replacementById.delete(item.id);
        return replacement;
      }
      return item;
    }

    if (
      isMultiSliceReplace
      && item.sessionId === existingSessionId
      && !item.deletedAt
    ) {
      const dateQueue = extraSlicesByDate.get(item.date);
      const matched = dateQueue?.shift();
      if (matched) {
        replacementById.delete(matched.id);
        return {
          ...matched,
          id: item.id,
          createdAt: item.createdAt || matched.createdAt,
        };
      }
    }

    return item;
  });

  return [...nextLogs, ...replacementById.values()];
};

export interface FocusMutationDraftResult {
  changedKeys: Array<keyof DBData>;
  nextFocusLogs: FocusLog[];
  updatedDailyStats: DBData['dailyStats'];
  updatedTasks?: Task[];
  updatedProgressRecords?: ProgressRecord[];
  updatedHabitRecords?: HabitRecord[];
}

export const computeFocusMutationDraft = (
  snapshot: DBData,
  nextFocusLogs: FocusLog[],
  previousLogs: FocusLog[],
  nowIso: string,
  createId: () => string,
): FocusMutationDraftResult => {
  const dayStartHour = normalizeDayStartHour(snapshot.settings?.schedule?.dayStartHour);
  const currentDate = formatLogicalDate(nowIso, dayStartHour);

  const updatedDailyStats = buildDailyStatsFromFocusLogs(nextFocusLogs);
  const oldFocusByTask = buildTaskDurationMap(previousLogs);
  const newFocusByTask = buildTaskDurationMap(nextFocusLogs);
  const oldHabitByDate = buildHabitDurationMap(previousLogs);
  const newHabitByDate = buildHabitDurationMap(nextFocusLogs);

  const existingProgressRecords = snapshot.progressRecords ?? [];
  const rebuiltFocusRecords = buildFocusDayRecords(
    nextFocusLogs,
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

  const updatedTasks = snapshot.tasks.map((task) => {
    if (!affectedTaskIds.has(task.id) || task.deletedAt) {
      return task;
    }

    let candidate = task;
    let changed = false;

    const oldFocusDuration = oldFocusByTask.get(task.id) || 0;
    const newFocusDuration = newFocusByTask.get(task.id) || 0;
    const baseTimeSpent = Math.max(0, (task.timeSpent || 0) - oldFocusDuration);
    const nextTimeSpent = baseTimeSpent + newFocusDuration;
    if (nextTimeSpent !== (task.timeSpent || 0)) {
      candidate = { ...candidate, timeSpent: nextTimeSpent };
      changed = true;
    }

    if (isFocusDayProgressTask(candidate)) {
      const nextCurrentCount = clampDaysCount(
        Math.max(0, sumTaskProgress(candidate.id, updatedProgressRecords, 'day')),
        candidate.startDate,
        currentDate,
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

  const affectedHabitKeys = new Set([...oldHabitByDate.keys(), ...newHabitByDate.keys()]);
  let updatedHabitRecords: HabitRecord[] = [...snapshot.habitRecords];

  affectedHabitKeys.forEach((key) => {
    const [habitId, date] = key.split('::');
    const habit = snapshot.habits.find((item) => item.id === habitId);
    const isHabitActive = Boolean(habit && !habit.deletedAt && !habit.archived);
    const currentRecord = findActiveHabitRecord(updatedHabitRecords, habitId, date);
    const deletedRecord = [...updatedHabitRecords]
      .reverse()
      .find((record) => record.habitId === habitId && record.date === date && record.deletedAt);
    const baseValue = Math.max(0, (currentRecord?.value || 0) - (oldHabitByDate.get(key) || 0));
    const nextValue = baseValue + (newHabitByDate.get(key) || 0);

    if (nextValue <= 0) {
      if (currentRecord) {
        updatedHabitRecords = updatedHabitRecords.map((record) =>
          record.id === currentRecord.id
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

    if (!isHabitActive && !currentRecord) {
      return;
    }

    const completed = habit ? nextValue >= habit.goal : currentRecord?.completed || false;
    if (currentRecord) {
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
    } else if (deletedRecord) {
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

  const changedKeys: Array<keyof DBData> = ['focusLogs', 'dailyStats'];
  if (affectedTaskIds.size > 0) {
    changedKeys.push('tasks', 'progressRecords');
  }
  if (affectedHabitKeys.size > 0) {
    changedKeys.push('habitRecords');
  }

  return {
    changedKeys,
    nextFocusLogs,
    updatedDailyStats,
    ...(affectedTaskIds.size > 0 ? { updatedTasks, updatedProgressRecords } : {}),
    ...(affectedHabitKeys.size > 0 ? { updatedHabitRecords } : {}),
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

  const persistFocusMutation = async (
    nextFocusLogs: FocusLog[],
    previousLogs: FocusLog[],
    snapshotOverride?: Awaited<ReturnType<AppRepository['readSnapshot']>>,
  ) => {
    const snapshot = snapshotOverride ?? await appRepo.readSnapshot();
    const result = computeFocusMutationDraft(
      snapshot,
      nextFocusLogs,
      previousLogs,
      now(),
      createId,
    );

    await focusRepo.writeAll(result.nextFocusLogs);
    await appRepo.writeCollection('dailyStats', result.updatedDailyStats);

    if (result.updatedTasks && result.updatedProgressRecords) {
      await taskRepo.writeAll(result.updatedTasks);
      await progressRepo.writeAll(result.updatedProgressRecords);
    }

    if (result.updatedHabitRecords) {
      await habitRepo.writeHabitRecords(result.updatedHabitRecords);
    }
  };

  const FOCUS_LOCK_KEYS = ['dailyStats', 'focusLogs', 'habitRecords', 'progressRecords', 'tasks'] as const;

  return {
    addFocusSession: (log, options) => enqueueCollectionOps(FOCUS_LOCK_KEYS, async () => {
      if (!deps.appRepo) {
        invalidateRawDbSnapshot();
      }
      const snapshot = await appRepo.readSnapshot();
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
    replaceFocusSession: (recordId, log, options) => enqueueCollectionOps(FOCUS_LOCK_KEYS, async () => {
      if (!deps.appRepo) {
        invalidateRawDbSnapshot();
      }
      const snapshot = await appRepo.readSnapshot();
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
      );
      await persistFocusMutation(updatedLogs, snapshot.focusLogs, snapshot);
      return { changed: true };
    }),
    deleteFocusSession: (recordId) => enqueueCollectionOps(FOCUS_LOCK_KEYS, async () => {
      if (!deps.appRepo) {
        invalidateRawDbSnapshot();
      }
      const snapshot = await appRepo.readSnapshot();
      const existingRecord = snapshot.focusLogs.find((item) => item.id === recordId && !item.deletedAt);
      const updatedLogs = removeFocusSessionLogs(snapshot.focusLogs, existingRecord, recordId, now());
      await persistFocusMutation(updatedLogs, snapshot.focusLogs, snapshot);
    }),
    restoreFocusSessions: (logs) => enqueueCollectionOps(FOCUS_LOCK_KEYS, async () => {
      if (logs.length === 0) {
        return;
      }

      if (!deps.appRepo) {
        invalidateRawDbSnapshot();
      }
      const snapshot = await appRepo.readSnapshot();
      const snapshotById = new Map(logs.map((item) => [item.id, item]));
      const restoredAt = now();
      let changed = false;
      const updatedLogs = snapshot.focusLogs.map((item) => {
        const snapshotLog = snapshotById.get(item.id);
        if (!snapshotLog || (!item.deletedAt && snapshotLog.deletedAt === item.deletedAt)) {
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
