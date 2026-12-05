import { describe, expect, it } from 'vitest';
import type { Task } from '../types';
import { countTaskManagerScopes, filterTaskManagerTasks } from './taskManagerFilters';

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

  it('filters by timeScopeFilter (today, tomorrow, week, overdue, unscheduled) and computes accurate scope counts', () => {
    const overdueTask = makeTask({
      id: 'overdue-1',
      title: 'Overdue Task',
      status: 'todo',
      scene: 'study',
      planDate: '2026-03-11',
    });
    const completedPastTask = makeTask({
      id: 'completed-past',
      title: 'Completed Past Task',
      status: 'completed',
      scene: 'study',
      planDate: '2026-03-11',
    });
    const todayTask = makeTask({
      id: 'today-1',
      title: 'Today Task',
      status: 'todo',
      scene: 'life',
      planDate: '2026-03-12',
    });
    const tomorrowTask = makeTask({
      id: 'tomorrow-1',
      title: 'Tomorrow Task',
      status: 'todo',
      scene: 'internship',
      planDate: '2026-03-13',
    });
    const rangeSpanningTask = makeTask({
      id: 'range-span',
      title: 'Multi-day Range Task',
      status: 'todo',
      scene: 'study',
      dateMode: 'range',
      startDate: '2026-03-12',
      endDate: '2026-03-16',
    });
    const laterInWeekTask = makeTask({
      id: 'week-later',
      title: 'Day 6 Task',
      status: 'todo',
      scene: 'club',
      startDate: '2026-03-18',
    });
    const nextMonthTask = makeTask({
      id: 'future-far',
      title: 'Next Month Task',
      status: 'todo',
      scene: 'finance',
      startDate: '2026-04-05',
    });
    const unscheduledTask = makeTask({
      id: 'unscheduled-1',
      title: 'Someday Idea',
      status: 'todo',
      scene: 'self_growth',
      quadrant: 'someday',
    });

    const pool = [
      overdueTask,
      completedPastTask,
      todayTask,
      tomorrowTask,
      rangeSpanningTask,
      laterInWeekTask,
      nextMonthTask,
      unscheduledTask,
    ];

    const baseOpts = {
      activeTab: 'table' as const,
      kanbanGroupBy: 'status' as const,
      showCompleted: false,
      currentDate: '2026-03-12',
    };

    expect(
      filterTaskManagerTasks(pool, { ...baseOpts, timeScopeFilter: 'today' }).map((t) => t.id),
    ).toEqual(['today-1', 'range-span']);

    expect(
      filterTaskManagerTasks(pool, { ...baseOpts, timeScopeFilter: 'tomorrow' }).map((t) => t.id),
    ).toEqual(['tomorrow-1', 'range-span']);

    expect(
      filterTaskManagerTasks(pool, { ...baseOpts, timeScopeFilter: 'week' }).map((t) => t.id),
    ).toEqual(['today-1', 'tomorrow-1', 'range-span', 'week-later']);

    expect(
      filterTaskManagerTasks(pool, { ...baseOpts, timeScopeFilter: 'overdue', showCompleted: true }).map((t) => t.id),
    ).toEqual(['overdue-1']);

    expect(
      filterTaskManagerTasks(pool, { ...baseOpts, timeScopeFilter: 'unscheduled' }).map((t) => t.id),
    ).toEqual(['unscheduled-1']);

    const counts = countTaskManagerScopes(pool, baseOpts);
    expect(counts.timeScopes).toEqual({
      all: 7,
      today: 2,
      tomorrow: 2,
      week: 4,
      overdue: 1,
      unscheduled: 1,
    });
    expect(counts.scenes).toEqual({
      life: 1,
      study: 2,
      internship: 1,
      club: 1,
      self_growth: 1,
      finance: 1,
    });
  });
});
