import type { ProgressRecord, Task } from '../types';
import { syncProjectTask } from '../services/projectRules';
import { clampDaysCount, maxDaysInclusive } from './dayCountProgress';

export function applyFocusLogToDayProgress(opts: {
  task: Task;
  records: ProgressRecord[];
  date: string; // YYYY-MM-DD
  dayStartHour?: number;
}): { updatedTask: Task; addedRecords: ProgressRecord[] } {
  const { task, records, date, dayStartHour = 0 } = opts;
  const cfg = task.progressConfig;
  if (task.dateMode !== 'progress' || !cfg || cfg.type !== 'time' || cfg.unit !== '天') {
    return { updatedTask: task, addedRecords: [] };
  }

  const maxDays = maxDaysInclusive(task.startDate, date);
  const current = clampDaysCount(cfg.currentCount || 0, task.startDate, date);
  const total = cfg.total || 0;
  const nextStatus = current >= total ? 'completed' : 'todo';
  const shouldSyncStatus = task.status === 'todo' || task.status === 'completed';
  const alreadyCounted = records.some(
    (r) => r.taskId === task.id && r.unitType === 'day' && r.date === date && !r.deletedAt && r.delta > 0,
  );

  const clampedTask: Task = (() => {
    const didClamp = current !== (cfg.currentCount || 0);
    const didStatusChange = shouldSyncStatus && task.status !== nextStatus;
    if (!didClamp && !didStatusChange) return task;
    const now = new Date().toISOString();
    return syncProjectTask({
      ...task,
      status: didStatusChange ? nextStatus : task.status,
      progressConfig: didClamp ? { ...cfg, currentCount: current } : cfg,
      updatedAt: now,
    }, date, dayStartHour).task;
  })();

  if (alreadyCounted) return { updatedTask: clampedTask, addedRecords: [] };
  if (current >= maxDays) return { updatedTask: clampedTask, addedRecords: [] };

  const next = clampDaysCount(current + 1, task.startDate, date);
  if (next === current) return { updatedTask: clampedTask, addedRecords: [] };

  const now = new Date().toISOString();
  const record: ProgressRecord = {
    id: `${task.id}:${date}:focus-day`,
    taskId: task.id,
    date,
    unitType: 'day',
    delta: 1,
    note: '专注计时',
    source: 'focus',
    createdAt: now,
  };

  const status = next >= total ? 'completed' : 'todo';

  return {
    updatedTask: syncProjectTask(
      {
        ...clampedTask,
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
