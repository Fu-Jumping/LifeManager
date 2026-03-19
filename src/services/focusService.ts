import dayjs from 'dayjs';
import { v4 as uuidv4 } from 'uuid';
import { getDB, updateDB } from './db';
import { clampDaysCount } from '../utils/dayCountProgress';
import { splitFocusSpanAcrossMidnight } from '../utils/focusLogSplit';
import { sumTaskProgress } from './progressRecords';
import { syncProjectTask } from './projectRules';
import type { DailyStat, FocusLog, HabitRecord, ProgressRecord, Task } from '../types';

function isFocusDayProgressTask(task: Task) {
  return task.dateMode === 'progress' && task.progressConfig?.type === 'time' && task.progressConfig.unit === '天';
}

function buildDailyStats(logs: FocusLog[]): DailyStat[] {
  const byDate = new Map<string, number>();
  logs.forEach((log) => {
    byDate.set(log.date, (byDate.get(log.date) || 0) + log.duration);
  });

  return [...byDate.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, focusDuration]) => ({ date, focusDuration }));
}

function buildTaskDurationMap(logs: FocusLog[]) {
  const byTask = new Map<string, number>();
  logs.forEach((log) => {
    if (!log.taskId) return;
    byTask.set(log.taskId, (byTask.get(log.taskId) || 0) + log.duration);
  });
  return byTask;
}

function buildHabitDurationMap(logs: FocusLog[]) {
  const byHabitDate = new Map<string, number>();
  logs.forEach((log) => {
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
  logs.forEach((log) => {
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
      };
    });
}

async function persistFocusLogs(nextFocusLogs: FocusLog[], previousLogs: FocusLog[]) {
  const dbData = await getDB();
  const today = dayjs().format('YYYY-MM-DD');
  const nowIso = new Date().toISOString();

  const updatedDailyStats = buildDailyStats(nextFocusLogs);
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
    const currentRecord = updatedHabitRecords.find((record) => record.habitId === habitId && record.date === date);
    const baseValue = Math.max(0, (currentRecord?.value || 0) - (oldHabitByDate.get(key) || 0));
    const nextValue = baseValue + (newHabitByDate.get(key) || 0);

    if (nextValue <= 0) {
      if (currentRecord) {
        updatedHabitRecords = updatedHabitRecords.filter((record) => record.id !== currentRecord.id);
      }
      return;
    }

    const completed = habit ? nextValue >= habit.goal : currentRecord?.completed || false;
    if (currentRecord) {
      updatedHabitRecords = updatedHabitRecords.map((record) =>
        record.id === currentRecord.id ? { ...record, value: nextValue, completed } : record,
      );
    } else {
      updatedHabitRecords = [
        ...updatedHabitRecords,
        { id: uuidv4(), habitId, date, value: nextValue, completed },
      ];
    }
  });

  await updateDB('focusLogs', nextFocusLogs);
  await updateDB('dailyStats', updatedDailyStats);
  if (affectedTaskIds.size > 0) {
    await updateDB('tasks', updatedTasks);
    await updateDB('progressRecords', updatedProgressRecords);
  }
  if (affectedHabitKeys.size > 0) {
    await updateDB('habitRecords', updatedHabitRecords);
  }
}

function materializeLogs(input: Omit<FocusLog, 'id'>, opts?: { preserveFirstId?: string }): FocusLog[] {
  return splitFocusSpanAcrossMidnight(input).map((item, index) => ({
    ...item,
    id: index === 0 && opts?.preserveFirstId ? opts.preserveFirstId : uuidv4(),
  }));
}

function removeFocusSession(logs: FocusLog[], target: FocusLog | undefined, recordId: string) {
  if (target?.sessionId) {
    return logs.filter((item) => item.sessionId !== target.sessionId);
  }
  return logs.filter((item) => item.id !== recordId);
}

export const addSupplementaryRecord = async (log: Omit<FocusLog, 'id'>): Promise<void> => {
  const dbData = await getDB();
  const logsToInsert = materializeLogs(log);
  const updatedLogs = [...dbData.focusLogs, ...logsToInsert];
  await persistFocusLogs(updatedLogs, dbData.focusLogs);
};

export const replaceFocusRecord = async (recordId: string, log: Omit<FocusLog, 'id'>): Promise<void> => {
  const dbData = await getDB();
  const existingRecord = dbData.focusLogs.find((item) => item.id === recordId);
  const logsToInsert = materializeLogs(
    {
      ...log,
      sessionId: log.sessionId || existingRecord?.sessionId,
    },
    { preserveFirstId: recordId },
  );
  const remainingLogs = removeFocusSession(dbData.focusLogs, existingRecord, recordId);
  const updatedLogs = [...remainingLogs, ...logsToInsert];
  await persistFocusLogs(updatedLogs, dbData.focusLogs);
};

export const deleteFocusRecord = async (recordId: string): Promise<void> => {
  const dbData = await getDB();
  const existingRecord = dbData.focusLogs.find((item) => item.id === recordId);
  const updatedLogs = removeFocusSession(dbData.focusLogs, existingRecord, recordId);
  await persistFocusLogs(updatedLogs, dbData.focusLogs);
};
