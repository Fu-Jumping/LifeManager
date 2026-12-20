import type { Task } from '../types';
import { formatLocalDateFromIso, formatLogicalDate } from '../utils/logicalDate';
import { getProjectKind, isProjectTask, syncProjectTask } from './projectRules';

export function migrateTasksToProjectModel(
  tasks: Task[],
  today?: string,
  dayStartHour = 0,
): { tasks: Task[]; changed: boolean } {
  const effectiveToday = today ?? formatLogicalDate(undefined, dayStartHour);
  let changed = false;

  const migratedTasks = tasks.map((task) => {
    if (!isProjectTask(task)) return task;
    if (task.projectMeta) return task;

    changed = true;
    return syncProjectTask(
      {
        ...task,
        projectMeta: {
          kind: getProjectKind(task),
          status: task.status === 'completed' ? 'completed' : 'not_started',
          manualStatus: null,
          ...(task.status === 'completed'
            ? {
                completedAt:
                  formatLocalDateFromIso(task.updatedAt, dayStartHour) ||
                  formatLocalDateFromIso(task.createdAt, dayStartHour) ||
                  effectiveToday,
                completionSource: 'manual' as const,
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
    if (!isProjectTask(task) || task.deletedAt) return task;
    const result = syncProjectTask(task, effectiveToday, dayStartHour);
    if (result.changed) changed = true;
    if (result.reopened) reopenedTaskIds.push(task.id);
    if (result.autoCompleted) autoCompletedTaskIds.push(task.id);
    return result.task;
  });

  return { tasks: syncedTasks, changed, reopenedTaskIds, autoCompletedTaskIds };
}
