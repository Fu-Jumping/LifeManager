import dayjs from 'dayjs';
import { v4 as uuidv4 } from 'uuid';
import { getDB, updateDB } from './db';
import { clampDaysCount } from '../utils/dayCountProgress';
import { splitFocusSpanAcrossMidnight } from '../utils/focusLogSplit';
import { findActiveHabitRecord, isActiveFocusLog } from '../utils/syncFilters';
import { sumTaskProgress } from './progressRecords';
import { syncProjectTask } from './projectRules';
import { buildDailyStatsFromFocusLogs } from '../commands/focusDerived';
import { createAppRepository } from '../repositories/appRepository';
import { createTaskRepository } from '../repositories/taskRepository';
import type { DailyStat, FocusLog, HabitRecord, ProgressRecord, Task } from '../types';

const focusTaskRepository = createTaskRepository({
  appRepo: createAppRepository({ readDB: getDB, updateDBValue: updateDB }),
});

function isFocusDayProgressTask(task: Task) {
  return task.dateMode === 'progress' && task.progressConfig?.type === 'time' && task.progressConfig.unit === '天';
}

function buildTaskDurationMap(logs: FocusLog[]) {
  const byTask = new Map<string, number>();
  logs.filter(isActiveFocusLog).forEach((log) => {
    if (!log.taskId) return;
    byTask.set(log.taskId, (byTask.get(log.taskId) || 0) + log.duration);
  });
  return byTask;
}

function buildHabitDurationMap(logs: FocusLog[]) {
  const byHabitDate = new Map<string, number>();
  logs.filter(isActiveFocusLog).forEach((log) => {
    if (!log.habitId) return;
    const key = `${log.habitId}::${log.date}`;
    byHabitDate.set(key, (byHabitDate.get(key) || 0) + log.duration);
  });
  return byHabitDate;
}

function buildFocusDayRecords(logs: FocusLog[], existingRecords: ProgressRecord[], tasks: Task[]): ProgressRecord[] {
  const taskMap = new Map(tasks.map((task) => [task.id, task]));
  const existingFocusRecords = new Map(
    existingRecords
      .filter((record) => record.source === 'focus' && record.unitType === 'day')
      .map((record) => [record.id, record]),
  );

  const byTaskDate = new Map<string, { taskId: string; date: string }>();
  logs.filter(isActiveFocusLog).forEach((log) => {
    if (!log.taskId) return;
    const task = taskMap.get(log.taskId);
    if (!task || !isFocusDayProgressTask(task)) return;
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
        createdAt: existing?.createdAt || new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        ...(existing?.deletedAt ? { deletedAt: existing.deletedAt } : {}),
      };
    });
}

async function persistFocusLogs(nextFocusLogs: FocusLog[], previousLogs: FocusLog[]) {
  const dbData = await getDB();
  const today = dayjs().format('YYYY-MM-DD');
  const nowIso = new Date().toISOString();

  const updatedDailyStats = buildDailyStatsFromFocusLogs(nextFocusLogs);
  const oldFocusByTask = buildTaskDurationMap(previousLogs);
  const newFocusByTask = buildTaskDurationMap(nextFocusLogs);
  const oldHabitByDate = buildHabitDurationMap(previousLogs);
  const newHabitByDate = buildHabitDurationMap(nextFocusLogs);

  const rebuiltFocusRecords = buildFocusDayRecords(nextFocusLogs, dbData.progressRecords || [], dbData.tasks);
  const preservedProgressRecords = (dbData.progressRecords || []).filter(
    (record) => !(record.source === 'focus' && record.unitType === 'day'),
  );
  const updatedProgressRecords = [...preservedProgressRecords, ...rebuiltFocusRecords];

  const affectedTaskIds = new Set([
    ...oldFocusByTask.keys(),
    ...newFocusByTask.keys(),
    ...rebuiltFocusRecords.map((record) => record.taskId),
    ...(dbData.progressRecords || [])
      .filter((record) => record.source === 'focus' && record.unitType === 'day')
      .map((record) => record.taskId),
  ]);

  const updatedTasks = dbData.tasks.map((task) => {
    if (!affectedTaskIds.has(task.id)) {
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
        today,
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
      const syncResult = syncProjectTask(candidate, today);
      if (syncResult.changed) {
        candidate = syncResult.task;
        changed = true;
      }
    }

    return changed ? { ...candidate, updatedAt: nowIso } : task;
  });

  const affectedHabitKeys = new Set([...oldHabitByDate.keys(), ...newHabitByDate.keys()]);
  let updatedHabitRecords: HabitRecord[] = [...dbData.habitRecords];

  affectedHabitKeys.forEach((key) => {
    const [habitId, date] = key.split('::');
    const habit = dbData.habits.find((item) => item.id === habitId);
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

    const completed = habit ? nextValue >= habit.goal : currentRecord?.completed || false;
    if (currentRecord) {
      updatedHabitRecords = updatedHabitRecords.map((record) =>
        record.id === currentRecord.id ? {
          ...record,
          value: nextValue,
          completed,
          createdAt: record.createdAt || nowIso,
          updatedAt: nowIso,
          deletedAt: record.deletedAt ?? null,
        } : record,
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
          id: uuidv4(),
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

  await updateDB('focusLogs', nextFocusLogs);
  await updateDB('dailyStats', updatedDailyStats);
  if (affectedTaskIds.size > 0) {
    await focusTaskRepository.writeAll(updatedTasks);
    await updateDB('progressRecords', updatedProgressRecords);
  }
  if (affectedHabitKeys.size > 0) {
    await updateDB('habitRecords', updatedHabitRecords);
  }
}

function materializeLogs(
  input: Omit<FocusLog, 'id'>,
  opts?: { preserveFirstId?: string; preserveCreatedAt?: string },
): FocusLog[] {
  const nowIso = new Date().toISOString();
  return splitFocusSpanAcrossMidnight(input).map((item, index) => ({
    ...item,
    id: index === 0 && opts?.preserveFirstId ? opts.preserveFirstId : uuidv4(),
    createdAt: index === 0 && opts?.preserveCreatedAt ? opts.preserveCreatedAt : nowIso,
    updatedAt: nowIso,
    deletedAt: null,
  }));
}

function removeFocusSession(logs: FocusLog[], target: FocusLog | undefined, recordId: string) {
  const nowIso = new Date().toISOString();
  return logs.map((item) => {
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
}

function replaceFocusSession(
  logs: FocusLog[],
  target: FocusLog | undefined,
  recordId: string,
  replacements: FocusLog[],
) {
  const replacementById = new Map(replacements.map((item) => [item.id, item]));
  const relatedLogs = target?.sessionId
    ? logs.filter((item) => item.sessionId === target.sessionId)
    : logs.filter((item) => item.id === recordId);
  const relatedIds = new Set(relatedLogs.map((item) => item.id));
  const fallbackUpdatedAt = replacements[0]?.updatedAt || new Date().toISOString();

  const nextLogs = logs.map((item) => {
    if (!relatedIds.has(item.id)) {
      return item;
    }

    const replacement = replacementById.get(item.id);
    if (replacement) {
      replacementById.delete(item.id);
      return replacement;
    }

    return item.deletedAt
      ? item
      : {
          ...item,
          updatedAt: fallbackUpdatedAt,
          deletedAt: fallbackUpdatedAt,
        };
  });

  return [...nextLogs, ...replacementById.values()];
}

export const addSupplementaryRecord = async (log: Omit<FocusLog, 'id'>): Promise<void> => {
  const dbData = await getDB();
  const logsToInsert = materializeLogs(log);
  const updatedLogs = [...dbData.focusLogs, ...logsToInsert];
  await persistFocusLogs(updatedLogs, dbData.focusLogs);
};

export const replaceFocusRecord = async (recordId: string, log: Omit<FocusLog, 'id'>): Promise<void> => {
  const dbData = await getDB();
  const existingRecord = dbData.focusLogs.find((item) => item.id === recordId && !item.deletedAt);
  const logsToInsert = materializeLogs(
    {
      ...log,
      sessionId: log.sessionId || existingRecord?.sessionId,
    },
    { preserveFirstId: recordId, preserveCreatedAt: existingRecord?.createdAt },
  );
  const updatedLogs = replaceFocusSession(dbData.focusLogs, existingRecord, recordId, logsToInsert);
  await persistFocusLogs(updatedLogs, dbData.focusLogs);
};

export const deleteFocusRecord = async (recordId: string): Promise<void> => {
  const dbData = await getDB();
  const existingRecord = dbData.focusLogs.find((item) => item.id === recordId && !item.deletedAt);
  const updatedLogs = removeFocusSession(dbData.focusLogs, existingRecord, recordId);
  await persistFocusLogs(updatedLogs, dbData.focusLogs);
};
