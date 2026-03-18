import type { ProjectKind, ProjectStatus, Task, TaskQuadrant, TaskScene, TaskStatus } from '../types';
import { getProjectKind, getProjectStatus, isProjectTask } from '../services/projectRules';

export type TaskManagerActiveTab = 'table' | 'kanban' | 'quadrant' | 'calendar' | 'gantt' | 'progress';
export type TaskManagerObjectFilter = 'all' | 'task' | 'project';
export type TaskManagerKanbanGroupBy = 'status' | 'scene';

export function filterTaskManagerTasks(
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
    sceneFilter?: TaskScene | null;
    quadrantFilter?: TaskQuadrant | null;
  },
): Task[] {
  const shouldCheckCompleted =
    options.activeTab === 'table' ||
    options.activeTab === 'gantt' ||
    (options.activeTab === 'kanban' && options.kanbanGroupBy === 'scene');

  return tasks.filter((task) => {
    if (task.deletedAt) return false;

    const project = isProjectTask(task);

    if (options.objectTypeFilter === 'task' && project) return false;
    if (options.objectTypeFilter === 'project' && !project) return false;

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
