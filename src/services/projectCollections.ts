import type { FocusLog, ProgressRecord, ProjectKind, ProjectStatus, Task } from '../types';
import { isValidCalendarDate } from '../utils/logicalDate';
import { toSafePositiveNumber } from '../utils/numberSanitize';
import { isActiveFocusLog } from '../utils/syncFilters';
import {
  getProjectKind,
  getProjectStatus,
  resolveProjectStartDate,
  shouldShowProjectInDailySummary,
  shouldShowProjectInMonthExport,
  shouldShowProjectInStats,
  shouldShowProjectInWeeklySummary,
} from './projectRules';

export interface ProjectRangeFilterOptions {
  startDate: string;
  endDate: string;
  dayStartHour?: number;
  progressRecords?: readonly ProgressRecord[];
  focusLogs?: readonly FocusLog[];
}

const hasProjectActivityInRange = (
  taskId: string,
  rangeStart: string,
  rangeEnd: string,
  progressRecords?: readonly ProgressRecord[],
  focusLogs?: readonly FocusLog[],
): boolean => {
  if (Array.isArray(progressRecords)) {
    for (const record of progressRecords) {
      if (
        record
        && !record.deletedAt
        && record.taskId === taskId
        && Number.isFinite(record.delta)
        && record.delta !== 0
        && record.date >= rangeStart
        && record.date <= rangeEnd
      ) {
        return true;
      }
    }
  }
  if (Array.isArray(focusLogs)) {
    for (const log of focusLogs) {
      if (
        log
        && isActiveFocusLog(log)
        && log.taskId === taskId
        && toSafePositiveNumber(log.duration) > 0
        && log.date >= rangeStart
        && log.date <= rangeEnd
      ) {
        return true;
      }
    }
  }
  return false;
};

/**
 * DC-05：判断项目任务有效生命周期是否与统计区间 `[rangeStart, rangeEnd]` 重叠。
 * 剔除 `startDate > rangeEnd` 且区间内零推进记录的未来项目，以及早于 `rangeStart` 已结束且区间内无推进的项目。
 */
export function isProjectOverlappingRange(
  task: Task,
  rangeStart: string,
  rangeEnd: string,
  dayStartHour = 0,
  activity?: {
    progressRecords?: readonly ProgressRecord[];
    focusLogs?: readonly FocusLog[];
  },
): boolean {
  if (!shouldShowProjectInStats(task)) {
    return false;
  }

  const start = typeof rangeStart === 'string' ? rangeStart.trim() : '';
  const end = typeof rangeEnd === 'string' ? rangeEnd.trim() : '';
  if (!isValidCalendarDate(start) || !isValidCalendarDate(end) || start > end) {
    return false;
  }

  const hasActivity = hasProjectActivityInRange(
    task.id,
    start,
    end,
    activity?.progressRecords,
    activity?.focusLogs,
  );

  const rawStart = resolveProjectStartDate(task, dayStartHour);
  const projectStart = rawStart && isValidCalendarDate(rawStart) ? rawStart : undefined;
  const kind = getProjectKind(task);

  if (kind === 'stage') {
    const rawEnd = task.endDate && isValidCalendarDate(task.endDate) ? task.endDate : undefined;
    if (projectStart && rawEnd) {
      const [s, e] = projectStart <= rawEnd ? [projectStart, rawEnd] : [rawEnd, projectStart];
      if (e < start || s > end) {
        return hasActivity;
      }
      return true;
    }
    if (projectStart && projectStart > end) {
      return hasActivity;
    }
    if (rawEnd && rawEnd < start) {
      return hasActivity;
    }
    return true;
  }

  if (projectStart && projectStart > end) {
    return hasActivity;
  }

  const completedAt = task.projectMeta?.completedAt;
  if (
    completedAt
    && isValidCalendarDate(completedAt)
    && completedAt < start
    && getProjectStatus(task, end, dayStartHour) === 'completed'
  ) {
    return hasActivity;
  }

  return true;
}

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
    rangeStart?: string;
    rangeEnd?: string;
    progressRecords?: readonly ProgressRecord[];
    focusLogs?: readonly FocusLog[];
  },
): Task[] {
  return tasks.filter((task) => {
    if (!shouldShowProjectInStats(task)) return false;
    if (filters?.rangeStart && filters?.rangeEnd) {
      if (
        !isProjectOverlappingRange(
          task,
          filters.rangeStart,
          filters.rangeEnd,
          filters.dayStartHour ?? 0,
          {
            progressRecords: filters.progressRecords,
            focusLogs: filters.focusLogs,
          },
        )
      ) {
        return false;
      }
    }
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

export function getProjectTasksForMonthExport(
  tasks: Task[],
  range?: ProjectRangeFilterOptions,
): Task[] {
  return tasks.filter((task) => {
    if (!shouldShowProjectInMonthExport(task)) return false;
    if (!range) return true;
    return isProjectOverlappingRange(
      task,
      range.startDate,
      range.endDate,
      range.dayStartHour ?? 0,
      {
        progressRecords: range.progressRecords,
        focusLogs: range.focusLogs,
      },
    );
  });
}
