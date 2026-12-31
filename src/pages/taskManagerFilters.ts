import dayjs from 'dayjs';
import type { ProjectKind, ProjectStatus, Task, TaskOccurrenceRecord, TaskQuadrant, TaskScene, TaskStatus } from '../types';
import { getProjectEffectiveRange, getProjectKind, getProjectStatus, isProjectTask } from '../services/projectRules';
import { resolveTasksForDate, resolveTasksForDateRange, resolveRecurringOccurrenceTask } from '../services/recurringTasks';
import { resolveTaskDateBounds } from '../shared/taskDateAnchor';
import { TASK_SCENES } from '../utils/constants';
import { formatLogicalDate, isValidCalendarDate } from '../utils/logicalDate';

export type TaskManagerActiveTab = 'table' | 'kanban' | 'quadrant' | 'calendar' | 'gantt' | 'progress';
export type TaskManagerObjectFilter = 'all' | 'task' | 'project' | 'recurring';
export type TaskManagerKanbanGroupBy = 'status' | 'scene';
export type TaskManagerTimeScopeFilter = 'all' | 'today' | 'tomorrow' | 'week' | 'overdue' | 'unscheduled';
export type TaskManagerDateSortDirection = 'ascend' | 'descend';

export type TaskManagerScopeCounts = {
  timeScopes: Record<TaskManagerTimeScopeFilter, number>;
  scenes: Record<TaskScene, number>;
};

const resolveCurrentDate = (currentDate?: string, dayStartHour?: number): string => (
  currentDate ?? formatLogicalDate(undefined, dayStartHour)
);

export const resolveOverdueRecurringOccurrences = (
  recurringTemplates: Task[],
  taskOccurrences: TaskOccurrenceRecord[] | undefined,
  logicalDate: string,
  startOfWeek?: 0 | 1,
): Task[] => {
  if (!taskOccurrences?.length || recurringTemplates.length === 0 || !isValidCalendarDate(logicalDate)) {
    return [];
  }
  const activeTemplateById = new Map<string, Task>();
  for (const task of recurringTemplates) {
    if (!task.deletedAt && !task.archived && task.dateMode === 'recurring' && Boolean(task.recurringRule)) {
      activeTemplateById.set(task.id, task);
    }
  }
  if (activeTemplateById.size === 0) {
    return [];
  }
  const emitted = new Map<string, Task>();
  for (const record of taskOccurrences) {
    if (
      record.deletedAt
      || !activeTemplateById.has(record.taskId)
      || record.statusOverride === 'skipped'
      || record.statusOverride === 'completed'
      || !record.effectiveDate
      || !isValidCalendarDate(record.effectiveDate)
      || record.effectiveDate >= logicalDate
      || !isValidCalendarDate(record.occurrenceDate)
    ) {
      continue;
    }
    const parentTask = activeTemplateById.get(record.taskId)!;
    // UX-02: 预索引单模板 + 单实例调用 resolveRecurringOccurrenceTask，将 O(N*M) 降为 O(N+M)。
    const resolved = resolveRecurringOccurrenceTask(
      { tasks: [parentTask], taskOccurrences: [record] },
      record.taskId,
      record.occurrenceDate,
      { startOfWeek },
    );
    if (resolved && resolved.status !== 'completed') {
      emitted.set(resolved.id, resolved);
    }
  }
  return Array.from(emitted.values());
};

const resolveValidOccurrenceDate = (task: Task): string | undefined => {
  if (!task.occurrenceMeta) {
    return undefined;
  }
  const effective = typeof task.occurrenceMeta.effectiveDate === 'string'
    ? task.occurrenceMeta.effectiveDate.trim()
    : '';
  if (effective && isValidCalendarDate(effective)) {
    return effective;
  }
  const occurrence = typeof task.occurrenceMeta.occurrenceDate === 'string'
    ? task.occurrenceMeta.occurrenceDate.trim()
    : '';
  return occurrence && isValidCalendarDate(occurrence) ? occurrence : undefined;
};

const isTaskScheduledOnDay = (
  task: Task,
  targetDate: string,
  taskOccurrences?: TaskOccurrenceRecord[],
  startOfWeek?: 0 | 1,
  dayStartHour?: number,
): boolean => {
  if (task.occurrenceMeta) {
    const effectiveDate = resolveValidOccurrenceDate(task);
    return effectiveDate === targetDate;
  }

  if (task.dateMode === 'recurring') {
    return resolveTasksForDate({ tasks: [task], taskOccurrences }, targetDate, { startOfWeek }).length > 0;
  }

  if (isProjectTask(task)) {
    const status = getProjectStatus(task, targetDate, dayStartHour);
    if (getProjectKind(task) === 'continuous' && (status === 'paused' || status === 'not_started')) {
      return false;
    }
    const range = getProjectEffectiveRange(task, targetDate, dayStartHour);
    if (range.startDate && range.endDate) {
      const [start, end] = range.startDate <= range.endDate
        ? [range.startDate, range.endDate]
        : [range.endDate, range.startDate];
      return targetDate >= start && targetDate <= end;
    }
    const singleAnchor = range.startDate || range.endDate;
    return Boolean(singleAnchor && singleAnchor === targetDate);
  }

  const bounds = resolveTaskDateBounds(task);
  if (bounds.mode === 'range' && bounds.startDate && bounds.endDate) {
    return targetDate >= bounds.startDate && targetDate <= bounds.endDate;
  }
  const singleAnchor = bounds.singleDate ?? bounds.startDate ?? bounds.endDate;
  return Boolean(singleAnchor && singleAnchor === targetDate);
};

export function matchesTaskTimeScope(
  task: Task,
  scope: TaskManagerTimeScopeFilter,
  currentDate?: string,
  dayStartHour?: number,
  taskOccurrences?: TaskOccurrenceRecord[],
  startOfWeek?: 0 | 1,
): boolean {
  const resolvedDate = resolveCurrentDate(currentDate, dayStartHour);

  if (scope === 'all') {
    return true;
  }

  if (scope === 'unscheduled') {
    if (isProjectTask(task)) {
      const range = getProjectEffectiveRange(task, resolvedDate, dayStartHour);
      return !range.startDate && !range.endDate;
    }
    if (task.occurrenceMeta) {
      if (resolveValidOccurrenceDate(task)) {
        return false;
      }
    }
    const bounds = resolveTaskDateBounds(task);
    return !bounds.singleDate && !bounds.startDate && !bounds.endDate;
  }

  if (scope === 'today') {
    return isTaskScheduledOnDay(task, resolvedDate, taskOccurrences, startOfWeek, dayStartHour);
  }

  if (scope === 'tomorrow') {
    const tomorrow = dayjs(resolvedDate).add(1, 'day').format('YYYY-MM-DD');
    return isTaskScheduledOnDay(task, tomorrow, taskOccurrences, startOfWeek, dayStartHour);
  }

  if (scope === 'week') {
    const weekEnd = dayjs(resolvedDate).add(6, 'day').format('YYYY-MM-DD');
    if (task.occurrenceMeta) {
      const effectiveDate = resolveValidOccurrenceDate(task);
      return Boolean(effectiveDate && effectiveDate >= resolvedDate && effectiveDate <= weekEnd);
    }

    if (task.dateMode === 'recurring') {
      return resolveTasksForDateRange(
        { tasks: [task], taskOccurrences },
        { startDate: resolvedDate, endDate: weekEnd, startOfWeek },
      ).length > 0;
    }

    if (isProjectTask(task)) {
      const status = getProjectStatus(task, weekEnd, dayStartHour);
      if (getProjectKind(task) === 'continuous' && (status === 'paused' || status === 'not_started')) {
        return false;
      }
      const range = getProjectEffectiveRange(task, weekEnd, dayStartHour);
      if (range.startDate && range.endDate) {
        const [start, end] = range.startDate <= range.endDate
          ? [range.startDate, range.endDate]
          : [range.endDate, range.startDate];
        return end >= resolvedDate && start <= weekEnd;
      }
      const singleAnchor = range.startDate || range.endDate;
      return Boolean(singleAnchor && singleAnchor >= resolvedDate && singleAnchor <= weekEnd);
    }

    const bounds = resolveTaskDateBounds(task);
    if (bounds.mode === 'range' && bounds.startDate && bounds.endDate) {
      return bounds.endDate >= resolvedDate && bounds.startDate <= weekEnd;
    }
    const singleAnchor = bounds.singleDate ?? bounds.startDate ?? bounds.endDate;
    return Boolean(singleAnchor && singleAnchor >= resolvedDate && singleAnchor <= weekEnd);
  }

  // 'overdue'
  const completed = isProjectTask(task)
    ? getProjectStatus(task, resolvedDate, dayStartHour) === 'completed'
    : task.status === 'completed';
  if (completed) {
    return false;
  }

  if (task.occurrenceMeta) {
    const effectiveDate = resolveValidOccurrenceDate(task);
    return Boolean(effectiveDate && effectiveDate < resolvedDate);
  }

  if (task.dateMode === 'recurring') {
    return false;
  }

  if (task.dateMode === 'progress') {
    if (getProjectKind(task) === 'continuous') {
      return false;
    }
    const { endDate } = resolveTaskDateBounds(task);
    return Boolean(endDate && endDate < resolvedDate);
  }

  const bounds = resolveTaskDateBounds(task);
  if (bounds.mode === 'range') {
    const deadlineDate = bounds.endDate || bounds.singleDate || bounds.startDate;
    return Boolean(deadlineDate && deadlineDate < resolvedDate);
  }

  const deadlineDate = bounds.singleDate ?? bounds.startDate ?? bounds.endDate;
  return Boolean(deadlineDate && deadlineDate < resolvedDate);
}

export function filterTaskManagerTasks(
  tasks: Task[],
  options: {
    activeTab: TaskManagerActiveTab;
    kanbanGroupBy: TaskManagerKanbanGroupBy;
    showCompleted: boolean;
    currentDate?: string;
    dayStartHour?: number;
    taskOccurrences?: TaskOccurrenceRecord[];
    startOfWeek?: 0 | 1;
    timeScopeFilter?: TaskManagerTimeScopeFilter;
    objectTypeFilter?: TaskManagerObjectFilter;
    projectKindFilter?: ProjectKind | null;
    projectStatusFilter?: ProjectStatus | null;
    regularStatusFilter?: TaskStatus | null;
    sceneFilter?: TaskScene | null;
    quadrantFilter?: TaskQuadrant | null;
  },
): Task[] {
  const resolvedDate = resolveCurrentDate(options.currentDate, options.dayStartHour);
  const shouldCheckCompleted =
    options.activeTab === 'table' ||
    options.activeTab === 'gantt' ||
    options.activeTab === 'quadrant' ||
    (options.activeTab === 'kanban' && options.kanbanGroupBy === 'scene');
  const timeScope = options.timeScopeFilter ?? 'all';

  return tasks.filter((task) => {
    if (task.deletedAt) return false;

    const project = isProjectTask(task);
    const isRecurring = task.dateMode === 'recurring' || Boolean(task.occurrenceMeta);

    if (options.objectTypeFilter === 'task' && (project || isRecurring)) return false;
    if (options.objectTypeFilter === 'project' && !project) return false;
    if (options.objectTypeFilter === 'recurring' && !isRecurring) return false;

    if (
      timeScope !== 'all'
      && !matchesTaskTimeScope(
        task,
        timeScope,
        resolvedDate,
        options.dayStartHour,
        options.taskOccurrences,
        options.startOfWeek,
      )
    ) return false;
    if (options.sceneFilter && task.scene !== options.sceneFilter) return false;
    if (options.quadrantFilter && task.quadrant !== options.quadrantFilter) return false;

    if (project) {
      if (shouldCheckCompleted && !options.showCompleted && getProjectStatus(task, resolvedDate, options.dayStartHour) === 'completed') return false;
      if (options.projectKindFilter && getProjectKind(task) !== options.projectKindFilter) return false;
      if (options.projectStatusFilter && getProjectStatus(task, resolvedDate, options.dayStartHour) !== options.projectStatusFilter) return false;
    } else {
      if (shouldCheckCompleted && !options.showCompleted && task.status === 'completed') return false;
      if (options.regularStatusFilter && task.status !== options.regularStatusFilter) return false;
    }

    if (options.activeTab === 'progress' && !project) return false;

    return true;
  });
}

export function countTaskManagerScopes(
  tasks: Task[],
  options: {
    activeTab: TaskManagerActiveTab;
    kanbanGroupBy: TaskManagerKanbanGroupBy;
    showCompleted: boolean;
    currentDate?: string;
    dayStartHour?: number;
    taskOccurrences?: TaskOccurrenceRecord[];
    startOfWeek?: 0 | 1;
    objectTypeFilter?: TaskManagerObjectFilter;
    projectKindFilter?: ProjectKind | null;
    projectStatusFilter?: ProjectStatus | null;
    regularStatusFilter?: TaskStatus | null;
    quadrantFilter?: TaskQuadrant | null;
  },
): TaskManagerScopeCounts {
  const resolvedDate = resolveCurrentDate(options.currentDate, options.dayStartHour);
  const baseTasks = filterTaskManagerTasks(tasks, {
    ...options,
    currentDate: resolvedDate,
    timeScopeFilter: 'all',
    sceneFilter: null,
  });

  const timeScopes: Record<TaskManagerTimeScopeFilter, number> = {
    all: baseTasks.length,
    today: 0,
    tomorrow: 0,
    week: 0,
    overdue: 0,
    unscheduled: 0,
  };

  const scenes = Object.fromEntries(
    Object.keys(TASK_SCENES).map((sceneKey) => [sceneKey, 0]),
  ) as Record<TaskScene, number>;

  baseTasks.forEach((task) => {
    if (matchesTaskTimeScope(task, 'today', resolvedDate, options.dayStartHour, options.taskOccurrences, options.startOfWeek)) timeScopes.today += 1;
    if (matchesTaskTimeScope(task, 'tomorrow', resolvedDate, options.dayStartHour, options.taskOccurrences, options.startOfWeek)) timeScopes.tomorrow += 1;
    if (matchesTaskTimeScope(task, 'week', resolvedDate, options.dayStartHour, options.taskOccurrences, options.startOfWeek)) timeScopes.week += 1;
    if (matchesTaskTimeScope(task, 'overdue', resolvedDate, options.dayStartHour, options.taskOccurrences, options.startOfWeek)) timeScopes.overdue += 1;
    if (matchesTaskTimeScope(task, 'unscheduled', resolvedDate, options.dayStartHour, options.taskOccurrences, options.startOfWeek)) timeScopes.unscheduled += 1;

    if (task.scene && Object.prototype.hasOwnProperty.call(scenes, task.scene)) {
      scenes[task.scene] += 1;
    }
  });

  if (options.taskOccurrences?.length) {
    const existingIds = new Set(baseTasks.map((task) => task.id));
    const recurringTemplates = baseTasks.filter((task) => task.dateMode === 'recurring' && !task.occurrenceMeta);
    const overdueOccurrences = resolveOverdueRecurringOccurrences(
      recurringTemplates,
      options.taskOccurrences,
      resolvedDate,
      options.startOfWeek,
    ).filter((occurrence) => !existingIds.has(occurrence.id));
    if (overdueOccurrences.length > 0) {
      timeScopes.overdue += filterTaskManagerTasks(overdueOccurrences, {
        ...options,
        currentDate: resolvedDate,
        timeScopeFilter: 'overdue',
        sceneFilter: null,
      }).length;
    }
  }

  return { timeScopes, scenes };
}
