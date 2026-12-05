import dayjs from 'dayjs';
import type { ProjectKind, ProjectStatus, Task, TaskQuadrant, TaskScene, TaskStatus } from '../types';
import { getProjectKind, getProjectStatus, isProjectTask } from '../services/projectRules';
import { TASK_SCENES } from '../utils/constants';

export type TaskManagerActiveTab = 'table' | 'kanban' | 'quadrant' | 'calendar' | 'gantt' | 'progress';
export type TaskManagerObjectFilter = 'all' | 'task' | 'project';
export type TaskManagerKanbanGroupBy = 'status' | 'scene';
export type TaskManagerTimeScopeFilter = 'all' | 'today' | 'tomorrow' | 'week' | 'overdue' | 'unscheduled';

export type TaskManagerScopeCounts = {
  timeScopes: Record<TaskManagerTimeScopeFilter, number>;
  scenes: Record<TaskScene, number>;
};

const isTaskScheduledOnDay = (task: Task, targetDate: string): boolean => {
  if (task.occurrenceMeta?.occurrenceDate === targetDate) {
    return true;
  }

  if (task.planDate === targetDate || task.startDate === targetDate) {
    return true;
  }

  if (task.dateMode === 'range' && task.startDate && task.endDate) {
    const start = task.startDate <= task.endDate ? task.startDate : task.endDate;
    const end = task.startDate <= task.endDate ? task.endDate : task.startDate;
    return targetDate >= start && targetDate <= end;
  }

  return false;
};

export function matchesTaskTimeScope(
  task: Task,
  scope: TaskManagerTimeScopeFilter,
  currentDate: string,
): boolean {
  if (scope === 'all') {
    return true;
  }

  if (scope === 'unscheduled') {
    return !task.occurrenceMeta?.occurrenceDate && !task.planDate && !task.startDate && !task.endDate;
  }

  if (scope === 'today') {
    return isTaskScheduledOnDay(task, currentDate);
  }

  if (scope === 'tomorrow') {
    const tomorrow = dayjs(currentDate).add(1, 'day').format('YYYY-MM-DD');
    return isTaskScheduledOnDay(task, tomorrow);
  }

  if (scope === 'week') {
    const weekEnd = dayjs(currentDate).add(6, 'day').format('YYYY-MM-DD');
    if (task.occurrenceMeta?.occurrenceDate) {
      return task.occurrenceMeta.occurrenceDate >= currentDate && task.occurrenceMeta.occurrenceDate <= weekEnd;
    }

    if (task.dateMode === 'range' && task.startDate && task.endDate) {
      const start = task.startDate <= task.endDate ? task.startDate : task.endDate;
      const end = task.startDate <= task.endDate ? task.endDate : task.startDate;
      if (end >= currentDate && start <= weekEnd) {
        return true;
      }
    }

    const anchorDate = task.planDate || task.startDate || task.endDate;
    return Boolean(anchorDate && anchorDate >= currentDate && anchorDate <= weekEnd);
  }

  // 'overdue'
  const completed = isProjectTask(task)
    ? getProjectStatus(task, currentDate) === 'completed'
    : task.status === 'completed';
  if (completed) {
    return false;
  }

  if (task.occurrenceMeta?.occurrenceDate) {
    return task.occurrenceMeta.occurrenceDate < currentDate;
  }

  if (task.dateMode === 'recurring') {
    return Boolean(task.recurringRule?.until && task.recurringRule.until < currentDate);
  }

  const deadlineDate = task.dateMode === 'range'
    ? (task.endDate || task.planDate || task.startDate)
    : (task.planDate || task.startDate || task.endDate);

  return Boolean(deadlineDate && deadlineDate < currentDate);
}

export function filterTaskManagerTasks(
  tasks: Task[],
  options: {
    activeTab: TaskManagerActiveTab;
    kanbanGroupBy: TaskManagerKanbanGroupBy;
    showCompleted: boolean;
    currentDate: string;
    timeScopeFilter?: TaskManagerTimeScopeFilter;
    objectTypeFilter?: TaskManagerObjectFilter;
    projectKindFilter?: ProjectKind | null;
    projectStatusFilter?: ProjectStatus | null;
    regularStatusFilter?: TaskStatus | null;
    sceneFilter?: TaskScene | null;
    quadrantFilter?: TaskQuadrant | null;
  },
): Task[] {
  const shouldCheckCompleted =
    options.activeTab === 'table' ||
    options.activeTab === 'gantt' ||
    (options.activeTab === 'kanban' && options.kanbanGroupBy === 'scene');
  const timeScope = options.timeScopeFilter ?? 'all';

  return tasks.filter((task) => {
    if (task.deletedAt) return false;

    const project = isProjectTask(task);

    if (options.objectTypeFilter === 'task' && project) return false;
    if (options.objectTypeFilter === 'project' && !project) return false;

    if (timeScope !== 'all' && !matchesTaskTimeScope(task, timeScope, options.currentDate)) return false;
    if (options.sceneFilter && task.scene !== options.sceneFilter) return false;
    if (options.quadrantFilter && task.quadrant !== options.quadrantFilter) return false;

    if (project) {
      if (options.projectKindFilter && getProjectKind(task) !== options.projectKindFilter) return false;
      if (options.projectStatusFilter && getProjectStatus(task, options.currentDate) !== options.projectStatusFilter) return false;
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
    currentDate: string;
    objectTypeFilter?: TaskManagerObjectFilter;
    projectKindFilter?: ProjectKind | null;
    projectStatusFilter?: ProjectStatus | null;
    regularStatusFilter?: TaskStatus | null;
    quadrantFilter?: TaskQuadrant | null;
  },
): TaskManagerScopeCounts {
  const baseTasks = filterTaskManagerTasks(tasks, {
    ...options,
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
    if (matchesTaskTimeScope(task, 'today', options.currentDate)) timeScopes.today += 1;
    if (matchesTaskTimeScope(task, 'tomorrow', options.currentDate)) timeScopes.tomorrow += 1;
    if (matchesTaskTimeScope(task, 'week', options.currentDate)) timeScopes.week += 1;
    if (matchesTaskTimeScope(task, 'overdue', options.currentDate)) timeScopes.overdue += 1;
    if (matchesTaskTimeScope(task, 'unscheduled', options.currentDate)) timeScopes.unscheduled += 1;

    if (task.scene && Object.prototype.hasOwnProperty.call(scenes, task.scene)) {
      scenes[task.scene] += 1;
    }
  });

  return { timeScopes, scenes };
}
