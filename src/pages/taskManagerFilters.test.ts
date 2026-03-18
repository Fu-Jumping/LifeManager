import { describe, expect, it } from 'vitest';
import type { Task } from '../types';
import { filterTaskManagerTasks } from './taskManagerFilters';

function makeTask(partial: Partial<Task> = {}): Task {
  return {
    id: partial.id || 'task-1',
    title: partial.title || 'Task',
    status: 'todo',
    isDailyPlan: false,
    timeSpent: 0,
    createdAt: '2026-03-01T00:00:00.000Z',
    updatedAt: '2026-03-01T00:00:00.000Z',
    ...partial,
  } as Task;
}

function makeProject(partial: Partial<Task> = {}): Task {
  return makeTask({
    dateMode: 'progress',
    startDate: '2026-03-10',
    progressConfig: {
      type: 'count',
      total: 10,
      unit: '次',
      currentCount: 2,
    },
    projectMeta: {
      kind: 'continuous',
      status: 'in_progress',
      manualStatus: null,
    },
    ...partial,
  });
}

describe('filterTaskManagerTasks', () => {
  it('keeps project filtering separate from regular showCompleted/status filtering', () => {
    const regularCompleted = makeTask({
      id: 'regular-completed',
      title: 'Regular Completed',
      status: 'completed',
      startDate: '2026-03-12',
    });
    const projectPaused = makeProject({
      id: 'project-paused',
      title: 'Project Paused',
      projectMeta: {
        kind: 'stage',
        status: 'paused',
        manualStatus: 'paused',
      },
      endDate: '2026-03-20',
    });
    const projectCompleted = makeProject({
      id: 'project-completed',
      title: 'Project Completed',
      status: 'completed',
      progressConfig: {
        type: 'count',
        total: 10,
        unit: '次',
        currentCount: 10,
      },
      projectMeta: {
        kind: 'continuous',
        status: 'completed',
        manualStatus: null,
        completedAt: '2026-03-12',
        completionSource: 'manual',
      },
    });

    expect(
      filterTaskManagerTasks([regularCompleted, projectPaused, projectCompleted], {
        activeTab: 'table',
        kanbanGroupBy: 'status',
        showCompleted: false,
        currentDate: '2026-03-12',
      }).map((task) => task.id),
    ).toEqual(['project-paused', 'project-completed']);

    expect(
      filterTaskManagerTasks([regularCompleted, projectPaused, projectCompleted], {
        activeTab: 'table',
        kanbanGroupBy: 'status',
        showCompleted: false,
        projectStatusFilter: 'paused',
        currentDate: '2026-03-12',
      }).map((task) => task.id),
    ).toEqual(['project-paused']);
  });

  it('supports object type and project kind filters, and progress tab only keeps projects', () => {
    const regularTask = makeTask({
      id: 'regular-task',
      title: 'Regular Task',
      startDate: '2026-03-12',
    });
    const stageProject = makeProject({
      id: 'stage-project',
      title: 'Stage Project',
      endDate: '2026-03-20',
      projectMeta: {
        kind: 'stage',
        status: 'in_progress',
        manualStatus: null,
      },
    });
    const continuousProject = makeProject({
      id: 'continuous-project',
      title: 'Continuous Project',
    });

    expect(
      filterTaskManagerTasks([regularTask, stageProject, continuousProject], {
        activeTab: 'table',
        kanbanGroupBy: 'status',
        objectTypeFilter: 'project',
        projectKindFilter: 'continuous',
        showCompleted: true,
        currentDate: '2026-03-12',
      }).map((task) => task.id),
    ).toEqual(['continuous-project']);

    expect(
      filterTaskManagerTasks([regularTask, stageProject, continuousProject], {
        activeTab: 'progress',
        kanbanGroupBy: 'status',
        objectTypeFilter: 'all',
        showCompleted: true,
        currentDate: '2026-03-12',
      }).map((task) => task.id),
    ).toEqual(['stage-project', 'continuous-project']);
  });
});
