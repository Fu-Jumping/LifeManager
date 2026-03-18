import type { ProjectKind, ProjectStatus, Task } from '../types';
import {
  getProjectKind,
  getProjectStatus,
  shouldShowProjectInDailySummary,
  shouldShowProjectInMonthExport,
  shouldShowProjectInStats,
  shouldShowProjectInWeeklySummary,
} from './projectRules';

export function getDailyProjectCollections(tasks: Task[], date: string): Task[] {
  return tasks.filter((task) => shouldShowProjectInDailySummary(task, date));
}

export function getWeeklyProjectCollections(tasks: Task[], weekStart: string, weekEnd: string): Task[] {
  return tasks.filter((task) => shouldShowProjectInWeeklySummary(task, weekStart, weekEnd));
}

export function getProjectTasksForStats(
  tasks: Task[],
  filters?: {
    projectStatus?: ProjectStatus | null;
    projectKind?: ProjectKind | null;
  },
): Task[] {
  return tasks.filter((task) => {
    if (!shouldShowProjectInStats(task)) return false;
    if (filters?.projectStatus && getProjectStatus(task) !== filters.projectStatus) return false;
    if (filters?.projectKind && getProjectKind(task) !== filters.projectKind) return false;
    return true;
  });
}

export function getProjectTasksForMonthExport(tasks: Task[]): Task[] {
  return tasks.filter((task) => shouldShowProjectInMonthExport(task));
}
