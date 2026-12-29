import { describe, expect, it } from 'vitest';
import type { Task } from '../types';
import {
  getDailyProjectCollections,
  getProjectTasksForMonthExport,
  getProjectTasksForStats,
  getWeeklyProjectCollections,
} from './projectCollections';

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

describe('projectCollections', () => {
  it('collects daily projects using the confirmed visibility rules', () => {
    const visibleInProgress = makeProject({
      id: 'project-active',
      title: 'Active Project',
    });
    const visibleCompletedToday = makeProject({
      id: 'project-done-today',
      title: 'Done Today',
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
    const hiddenPaused = makeProject({
      id: 'project-paused',
      title: 'Paused Project',
      projectMeta: {
        kind: 'continuous',
        status: 'paused',
        manualStatus: 'paused',
      },
    });
    const hiddenCompletedYesterday = makeProject({
      id: 'project-done-yesterday',
      title: 'Done Yesterday',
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
        completedAt: '2026-03-11',
        completionSource: 'manual',
      },
    });

    const projects = getDailyProjectCollections(
      [visibleInProgress, visibleCompletedToday, hiddenPaused, hiddenCompletedYesterday],
      '2026-03-12',
    );

    expect(projects.map((task) => task.id)).toEqual(['project-active', 'project-done-today']);
  });

  it('collects weekly projects by overlap and only keeps in-progress/completed projects', () => {
    const overlappingStage = makeProject({
      id: 'stage-overlap',
      title: 'Overlapping Stage',
      startDate: '2026-03-01',
      endDate: '2026-03-20',
      projectMeta: {
        kind: 'stage',
        status: 'completed',
        manualStatus: null,
        completedAt: '2026-03-08',
        completionSource: 'manual',
      },
      status: 'completed',
      progressConfig: {
        type: 'count',
        total: 10,
        unit: '次',
        currentCount: 10,
      },
    });
    const hiddenPaused = makeProject({
      id: 'paused-project',
      title: 'Paused Project',
      projectMeta: {
        kind: 'continuous',
        status: 'paused',
        manualStatus: 'paused',
      },
    });
    const hiddenFinishedBeforeWeek = makeProject({
      id: 'finished-before-week',
      title: 'Finished Before Week',
      startDate: '2026-03-01',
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
        completedAt: '2026-03-10',
        completionSource: 'manual',
      },
    });

    const projects = getWeeklyProjectCollections(
      [overlappingStage, hiddenPaused, hiddenFinishedBeforeWeek],
      '2026-03-16',
      '2026-03-22',
    );

    expect(projects.map((task) => task.id)).toEqual(['stage-overlap']);
  });

  it('keeps all visible projects for stats and month export, with optional status/kind filters', () => {
    const activeContinuous = makeProject({
      id: 'continuous-active',
      title: 'Continuous Active',
      projectMeta: {
        kind: 'continuous',
        status: 'in_progress',
        manualStatus: null,
      },
    });
    const pausedStage = makeProject({
      id: 'stage-paused',
      title: 'Stage Paused',
      endDate: '2026-03-20',
      projectMeta: {
        kind: 'stage',
        status: 'paused',
        manualStatus: 'paused',
      },
    });
    const archivedProject = makeProject({
      id: 'archived-project',
      archived: true,
    });

    expect(getProjectTasksForStats([activeContinuous, pausedStage, archivedProject]).map((task) => task.id)).toEqual([
      'continuous-active',
      'stage-paused',
    ]);
    expect(
      getProjectTasksForStats([activeContinuous, pausedStage, archivedProject], {
        projectStatus: 'paused',
      }).map((task) => task.id),
    ).toEqual(['stage-paused']);
    expect(
      getProjectTasksForStats([activeContinuous, pausedStage, archivedProject], {
        projectKind: 'continuous',
      }).map((task) => task.id),
    ).toEqual(['continuous-active']);
    expect(getProjectTasksForMonthExport([activeContinuous, pausedStage, archivedProject]).map((task) => task.id)).toEqual([
      'continuous-active',
      'stage-paused',
    ]);
  });

  it('DC-05: filters future and ended-before-range projects when range bounds are provided', () => {
    const janActive = makeProject({
      id: 'jan-active',
      startDate: '2026-01-05',
    });
    const aprilFuture = makeProject({
      id: 'april-future',
      startDate: '2026-04-01',
      createdAt: '2026-04-01T08:00:00.000Z',
    });
    const endedDec = makeProject({
      id: 'ended-dec',
      startDate: '2025-11-01',
      status: 'completed',
      projectMeta: {
        kind: 'continuous',
        status: 'completed',
        completedAt: '2025-12-20',
        completionSource: 'manual',
      },
    });

    const filteredMonth = getProjectTasksForMonthExport(
      [janActive, aprilFuture, endedDec],
      { startDate: '2026-01-01', endDate: '2026-01-31' },
    );
    expect(filteredMonth.map((t) => t.id)).toEqual(['jan-active']);

    const filteredRange = getProjectTasksForStats(
      [janActive, aprilFuture, endedDec],
      { rangeStart: '2026-01-01', rangeEnd: '2026-01-31' },
    );
    expect(filteredRange.map((t) => t.id)).toEqual(['jan-active']);
  });
});
