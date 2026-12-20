import type { ProjectKind, ProjectStatus, Task } from '../types';
import {
  getProjectKind,
  getProjectStatus,
  shouldShowProjectInDailySummary,
  shouldShowProjectInMonthExport,
  shouldShowProjectInStats,
  shouldShowProjectInWeeklySummary,
} from './projectRules';

export function getDailyProjectCollections(tasks: Task[], date: string, dayStartHour = 0): Task[] {
  return tasks.filter((task) => shouldShowProjectInDailySummary(task, date, dayStartHour));
}

export function getWeeklyProjectCollections(
  tasks: Task[],
  weekStart: string,
  weekEnd: string,
  dayStartHour = 0,
): Task[] {
  return tasks.filter((task) => shouldShowProjectInWeeklySummary(task, weekStart, weekEnd, dayStartHour));
}

export function getProjectTasksForStats(
  tasks: Task[],
  filters?: {
    projectStatus?: ProjectStatus | null;
    projectKind?: ProjectKind | null;
    date?: string;
    dayStartHour?: number;
  },
): Task[] {
  return tasks.filter((task) => {
    if (!shouldShowProjectInStats(task)) return false;
    if (
      filters?.projectStatus
      && getProjectStatus(task, filters.date, filters.dayStartHour ?? 0) !== filters.projectStatus
    ) {
      return false;
    }
    if (filters?.projectKind && getProjectKind(task) !== filters.projectKind) return false;
    return true;
  });
}

export function getProjectTasksForMonthExport(tasks: Task[]): Task[] {
  return tasks.filter((task) => shouldShowProjectInMonthExport(task));
}
