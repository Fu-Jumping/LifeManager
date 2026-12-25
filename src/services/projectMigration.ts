import type { Task } from '../types';
import { formatLocalDateFromIso, formatLogicalDate } from '../utils/logicalDate';
import { getProjectKind, isProjectTask, syncProjectTask } from './projectRules';
import { resolveTaskProgressMetrics } from './taskProgressMetrics';

export function migrateTasksToProjectModel(
  tasks: Task[],
  today?: string,
  dayStartHour = 0,
): { tasks: Task[]; changed: boolean } {
  const effectiveToday = today ?? formatLogicalDate(undefined, dayStartHour);
  let changed = false;

  const migratedTasks = tasks.map((task) => {
    if (task.deletedAt || task.archived) return task;
    if (!isProjectTask(task)) return task;
    if (task.projectMeta) return task;

    changed = true;
    const isCompleted = task.status === 'completed';
    const isPaused = task.status === 'blocked';
    const metrics = isCompleted
      ? resolveTaskProgressMetrics(task, effectiveToday, dayStartHour)
      : null;
    const currentBase = metrics?.currentBase ?? 0;
    const totalBase = metrics && Number.isFinite(metrics.totalBase) ? metrics.totalBase : 0;
    const reachedTarget = totalBase > 0 && currentBase >= totalBase;

    return syncProjectTask(
      {
        ...task,
        projectMeta: {
          kind: getProjectKind(task),
          status: isCompleted ? 'completed' : isPaused ? 'paused' : 'not_started',
          manualStatus: isPaused ? 'paused' : null,
          ...(isCompleted
            ? {
                completedAt:
                  formatLocalDateFromIso(task.updatedAt, dayStartHour) ||
                  formatLocalDateFromIso(task.createdAt, dayStartHour) ||
                  effectiveToday,
                completionSource: reachedTarget ? ('auto' as const) : ('manual' as const),
                ...(reachedTarget
                  ? {}
                  : {
                      completedProgressSnapshot: {
                        currentBase,
                        totalBase,
                      },
                    }),
              }
            : {}),
        },
      },
      effectiveToday,
      dayStartHour,
    ).task;
  });

  return { tasks: migratedTasks, changed };
}

export function syncProjectTasks(
  tasks: Task[],
  today?: string,
  dayStartHour = 0,
): { tasks: Task[]; changed: boolean; reopenedTaskIds: string[]; autoCompletedTaskIds: string[] } {
  const effectiveToday = today ?? formatLogicalDate(undefined, dayStartHour);
  let changed = false;
  const reopenedTaskIds: string[] = [];
  const autoCompletedTaskIds: string[] = [];

  const syncedTasks = tasks.map((task) => {
    if (!isProjectTask(task) || task.deletedAt || task.archived) return task;
    const result = syncProjectTask(task, effectiveToday, dayStartHour);
    if (result.changed) changed = true;
    if (result.reopened) reopenedTaskIds.push(task.id);
    if (result.autoCompleted) autoCompletedTaskIds.push(task.id);
    return result.task;
  });

  return { tasks: syncedTasks, changed, reopenedTaskIds, autoCompletedTaskIds };
}
