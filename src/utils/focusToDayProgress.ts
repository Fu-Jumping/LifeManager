import type { ProgressRecord, Task } from '../types';
import { resolveProjectStartDate, syncProjectTask } from '../services/projectRules';
import { clampDaysCount, maxDaysInclusive } from './dayCountProgress';

export function applyFocusLogToDayProgress(opts: {
  task: Task;
  records: ProgressRecord[];
  date: string; // YYYY-MM-DD
  dayStartHour?: number;
}): { updatedTask: Task; addedRecords: ProgressRecord[] } {
  const { task, records, date, dayStartHour = 0 } = opts;
  const cfg = task.progressConfig;
  if (task.dateMode !== 'progress' || !cfg || cfg.unit !== '天') {
    return { updatedTask: task, addedRecords: [] };
  }

  const startDate = resolveProjectStartDate(task, dayStartHour);
  const maxDays = maxDaysInclusive(startDate, date);
  const persistedCurrent = Math.max(0, cfg.currentCount || 0);
  const total = cfg.total || 0;
  const nextStatus = total > 0 && persistedCurrent >= total ? 'completed' : 'todo';
  const shouldSyncStatus = task.status === 'todo' || task.status === 'completed';
  const focusRecordId = `${task.id}:${date}:focus-day`;
  const alreadyCounted = records.some(
    (r) =>
      r.id === focusRecordId ||
      (r.taskId === task.id && r.unitType === 'day' && r.date === date && !r.deletedAt && r.delta > 0),
  );

  const syncedTask: Task = (() => {
    const didStatusChange = shouldSyncStatus && task.status !== nextStatus;
    if (!didStatusChange) return task;
    const now = new Date().toISOString();
    return syncProjectTask({
      ...task,
      status: nextStatus,
      updatedAt: now,
    }, date, dayStartHour).task;
  })();

  if (alreadyCounted) return { updatedTask: syncedTask, addedRecords: [] };
  if (persistedCurrent >= maxDays) return { updatedTask: syncedTask, addedRecords: [] };

  const next = clampDaysCount(persistedCurrent + 1, startDate, date);
  if (next === persistedCurrent) return { updatedTask: syncedTask, addedRecords: [] };

  const now = new Date().toISOString();
  const record: ProgressRecord = {
    id: focusRecordId,
    taskId: task.id,
    date,
    unitType: 'day',
    delta: 1,
    note: '专注计时',
    source: 'focus',
    createdAt: now,
    updatedAt: now,
  };

  const status = total > 0 && next >= total ? 'completed' : 'todo';

  return {
    updatedTask: syncProjectTask(
      {
        ...syncedTask,
        status,
        progressConfig: { ...cfg, currentCount: next },
        updatedAt: now,
      },
      date,
      dayStartHour,
    ).task,
    addedRecords: [record],
  };
}
