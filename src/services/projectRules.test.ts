import { describe, expect, it, vi } from 'vitest';
import type { Task } from '../types';
import {
  applyManualProjectStatus,
  getProjectEffectiveRange,
  getProjectKind,
  getProjectStatus,
  isDayProjectAheadOfLogicalDate,
  isProjectTask,
  resolveProjectStartDate,
  shouldShowProjectInDailySummary,
  shouldShowProjectInMonthExport,
  shouldShowProjectInStats,
  shouldShowProjectInWeeklySummary,
  syncProjectTask,
} from './projectRules';

function makeProjectTask(partial: Partial<Task> = {}): Task {
  return {
    id: 'project-1',
    title: 'Project',
    status: 'todo',
    isDailyPlan: false,
    timeSpent: 0,
    dateMode: 'progress',
    startDate: '2026-03-10',
    createdAt: '2026-03-01T00:00:00.000Z',
    updatedAt: '2026-03-01T00:00:00.000Z',
    progressConfig: {
      type: 'count',
      total: 10,
      unit: '次',
      currentCount: 0,
    },
    ...partial,
  };
}

describe('projectRules', () => {
  it('识别项目任务并根据结束日期区分阶段型/持续型', () => {
    const stageProject = makeProjectTask({ endDate: '2026-03-20' });
    const continuousProject = makeProjectTask({ endDate: undefined });
    const normalTask = {
      ...makeProjectTask({ dateMode: 'single' }),
      progressConfig: undefined,
    };

    expect(isProjectTask(stageProject)).toBe(true);
    expect(getProjectKind(stageProject)).toBe('stage');
    expect(getProjectKind(continuousProject)).toBe('continuous');
    expect(isProjectTask(normalTask)).toBe(false);
  });

  it('在项目时间内会自动进入进行中，超期未完成的阶段型项目仍保持进行中', () => {
    const task = makeProjectTask({
      startDate: '2026-03-10',
      endDate: '2026-03-15',
    });

    expect(getProjectStatus(task, '2026-03-09')).toBe('not_started');
    expect(getProjectStatus(task, '2026-03-12')).toBe('in_progress');
    expect(getProjectStatus(task, '2026-03-20')).toBe('in_progress');
  });

  it('手动设为未开始或搁置后，不会被自动改回进行中', () => {
    const task = makeProjectTask({
      projectMeta: {
        kind: 'stage',
        status: 'paused',
        manualStatus: 'paused',
      },
      startDate: '2026-03-10',
      endDate: '2026-03-15',
    });

    expect(getProjectStatus(task, '2026-03-12')).toBe('paused');

    const notStartedTask = makeProjectTask({
      projectMeta: {
        kind: 'continuous',
        status: 'not_started',
        manualStatus: 'not_started',
      },
      startDate: '2026-03-10',
    });

    expect(getProjectStatus(notStartedTask, '2026-03-12')).toBe('not_started');
  });

  it('达到目标后自动完成，完成后再次未达标会自动重新打开为进行中', () => {
    const completedTask = makeProjectTask({
      progressConfig: {
        type: 'count',
        total: 10,
        unit: '次',
        currentCount: 10,
      },
    });

    const completedResult = syncProjectTask(completedTask, '2026-03-12');
    expect(completedResult.task.projectMeta?.status).toBe('completed');
    expect(completedResult.task.status).toBe('completed');
    expect(completedResult.task.projectMeta?.completedAt).toBe('2026-03-12');
    expect(completedResult.autoCompleted).toBe(true);

    const reopenedTask = {
      ...completedResult.task,
      progressConfig: {
        ...completedResult.task.progressConfig!,
        currentCount: 8,
      },
      updatedAt: '2026-03-14T09:00:00.000Z',
    };

    const reopenedResult = syncProjectTask(reopenedTask, '2026-03-14');
    expect(reopenedResult.task.projectMeta?.status).toBe('in_progress');
    expect(reopenedResult.task.status).toBe('todo');
    expect(reopenedResult.task.projectMeta?.reopenedAt).toBe('2026-03-14');
    expect(reopenedResult.reopened).toBe(true);
  });

  it('keeps a manually completed project completed when syncing on the same day', () => {
    const manuallyCompletedTask = {
      ...applyManualProjectStatus(
      makeProjectTask({
        progressConfig: {
          type: 'count',
          total: 10,
          unit: '次',
          currentCount: 3,
        },
        updatedAt: '2026-03-12T09:00:00.000Z',
      }),
      'completed',
      '2026-03-12',
      ),
      updatedAt: '2026-03-12T09:00:00.000Z',
    };

    const syncedResult = syncProjectTask(manuallyCompletedTask, '2026-03-12');

    expect(syncedResult.task.projectMeta?.status).toBe('completed');
    expect(syncedResult.task.status).toBe('completed');
    expect(syncedResult.task.projectMeta?.completedAt).toBe('2026-03-12');
    expect(syncedResult.reopened).toBe(false);
  });

  it('每日总结只显示进行中项目和完成当天的项目', () => {
    const inProgressTask = syncProjectTask(makeProjectTask(), '2026-03-12').task;
    const completedTask = syncProjectTask(
      makeProjectTask({
        progressConfig: {
          type: 'count',
          total: 10,
          unit: '次',
          currentCount: 10,
        },
      }),
      '2026-03-12',
    ).task;
    const pausedTask = syncProjectTask(
      makeProjectTask({
        projectMeta: {
          kind: 'continuous',
          status: 'paused',
          manualStatus: 'paused',
        },
      }),
      '2026-03-12',
    ).task;

    expect(shouldShowProjectInDailySummary(inProgressTask, '2026-03-12')).toBe(true);
    expect(shouldShowProjectInDailySummary(completedTask, '2026-03-12')).toBe(true);
    expect(shouldShowProjectInDailySummary(completedTask, '2026-03-13')).toBe(false);
    expect(shouldShowProjectInDailySummary(pausedTask, '2026-03-12')).toBe(false);
  });

  it('周总结按项目有效时间范围与当周重合来判断是否显示', () => {
    const stageProject = syncProjectTask(
      makeProjectTask({
        startDate: '2026-03-01',
        endDate: '2026-03-20',
        progressConfig: {
          type: 'count',
          total: 10,
          unit: '次',
          currentCount: 10,
        },
      }),
      '2026-03-08',
    ).task;

    const continuousCompletedProject = syncProjectTask(
      makeProjectTask({
        startDate: '2026-03-01',
        endDate: undefined,
        progressConfig: {
          type: 'count',
          total: 10,
          unit: '次',
          currentCount: 10,
        },
      }),
      '2026-03-10',
    ).task;

    expect(shouldShowProjectInWeeklySummary(stageProject, '2026-03-16', '2026-03-22')).toBe(true);
    expect(getProjectEffectiveRange(stageProject, '2026-03-16')).toEqual({
      startDate: '2026-03-01',
      endDate: '2026-03-20',
    });

    expect(getProjectEffectiveRange(continuousCompletedProject, '2026-03-16')).toEqual({
      startDate: '2026-03-01',
      endDate: '2026-03-10',
    });
    expect(shouldShowProjectInWeeklySummary(continuousCompletedProject, '2026-03-16', '2026-03-22')).toBe(false);
  });

  it('统计和月导出保留所有项目状态，只排除非项目或归档/删除项目', () => {
    const pausedProject = syncProjectTask(
      makeProjectTask({
        archived: false,
        deletedAt: undefined,
        projectMeta: {
          kind: 'continuous',
          status: 'paused',
          manualStatus: 'paused',
        },
      }),
      '2026-03-12',
    ).task;
    const archivedProject = { ...pausedProject, archived: true };
    const normalTask = makeProjectTask({ dateMode: 'single', progressConfig: undefined });

    expect(shouldShowProjectInStats(pausedProject)).toBe(true);
    expect(shouldShowProjectInMonthExport(pausedProject)).toBe(true);
    expect(shouldShowProjectInStats(archivedProject)).toBe(false);
    expect(shouldShowProjectInMonthExport(archivedProject)).toBe(false);
    expect(shouldShowProjectInStats(normalTask)).toBe(false);
  });

  it('syncProjectTask is idempotent for an already-synced project', () => {
    const firstSync = syncProjectTask(
      makeProjectTask({
        projectMeta: {
          kind: 'continuous',
          status: 'in_progress',
          manualStatus: null,
        },
      }),
      '2026-03-12',
    );

    const secondSync = syncProjectTask(firstSync.task, '2026-03-12');

    expect(firstSync.changed).toBe(false);
    expect(secondSync.changed).toBe(false);
    expect(secondSync.task).toBe(firstSync.task);
  });

  it('reopens an auto-completed project on the same day when progress drops below target or target increases', () => {
    const autoCompleted = syncProjectTask(
      makeProjectTask({
        progressConfig: {
          type: 'count',
          total: 10,
          unit: '次',
          currentCount: 10,
        },
        updatedAt: '2026-03-12T09:00:00.000Z',
      }),
      '2026-03-12',
    ).task;

    expect(autoCompleted.projectMeta?.completionSource).toBe('auto');

    const withHigherTarget = {
      ...autoCompleted,
      progressConfig: {
        ...autoCompleted.progressConfig!,
        total: 15,
      },
      updatedAt: '2026-03-12T10:00:00.000Z',
    };

    const reopenedResult = syncProjectTask(withHigherTarget, '2026-03-12');
    expect(reopenedResult.reopened).toBe(true);
    expect(reopenedResult.task.status).toBe('todo');
    expect(reopenedResult.task.projectMeta?.status).toBe('in_progress');
    expect(reopenedResult.task.projectMeta?.completionSource).toBeUndefined();
  });

  it('keeps manual completion in early morning under dayStartHour and clamps future continuous effective range', () => {
    const earlyMorningIso = new Date(2026, 4, 11, 1, 0, 0).toISOString();
    const manualCompleted = applyManualProjectStatus(
      makeProjectTask({
        startDate: '2026-05-01',
        progressConfig: { type: 'count', total: 10, unit: '次', currentCount: 3 },
      }),
      'completed',
      '2026-05-10',
    );
    const taskAtNight = { ...manualCompleted, updatedAt: earlyMorningIso };

    expect(getProjectStatus(taskAtNight, '2026-05-10', 4)).toBe('completed');
    expect(syncProjectTask(taskAtNight, '2026-05-10', 4).reopened).toBe(false);

    const futureContinuous = makeProjectTask({
      startDate: '2026-06-01',
      endDate: undefined,
    });
    expect(getProjectEffectiveRange(futureContinuous, '2026-05-10')).toEqual({
      startDate: '2026-06-01',
      endDate: '2026-06-01',
    });

    const planDateOnly = makeProjectTask({ startDate: undefined, planDate: '2026-05-08' });
    expect(resolveProjectStartDate(planDateOnly, 4)).toBe('2026-05-08');
    const createdOnly = makeProjectTask({
      startDate: undefined,
      planDate: undefined,
      createdAt: earlyMorningIso,
    });
    expect(resolveProjectStartDate(createdOnly, 4)).toBe('2026-05-10');
  });

  it('TASKS-4: keeps manual completion intact when editing non-regressing project dates and reopens only on progress regression', () => {
    const manualCompleted = applyManualProjectStatus(
      makeProjectTask({
        startDate: '2026-05-01',
        endDate: '2026-05-31',
        progressConfig: { type: 'count', total: 100, unit: '页', currentCount: 40 },
      }),
      'completed',
      '2026-05-10',
    );

    // 仅调整截止日期与单位，保留 completedAt 与 completionSource，不应回退为进行中
    const editedDates = syncProjectTask(
      {
        ...manualCompleted,
        endDate: '2026-06-15',
        progressConfig: { ...manualCompleted.progressConfig!, unit: '章' },
      },
      '2026-05-15',
    );
    expect(editedDates.task.status).toBe('completed');
    expect(editedDates.task.projectMeta?.status).toBe('completed');
    expect(editedDates.task.projectMeta?.completedAt).toBe('2026-05-10');
    expect(editedDates.task.projectMeta?.completionSource).toBe('manual');
    expect(editedDates.reopened).toBe(false);

    // 调大总目标（100 -> 150）触发进度回退时，正确重新打开为进行中
    const regressed = syncProjectTask(
      {
        ...manualCompleted,
        progressConfig: { ...manualCompleted.progressConfig!, total: 150 },
      },
      '2026-05-15',
    );
    expect(regressed.task.status).toBe('todo');
    expect(regressed.task.projectMeta?.status).toBe('in_progress');
    expect(regressed.reopened).toBe(true);
  });

  it('PC-9: applyManualProjectStatus clears stale completion metadata when leaving completed and respects dayStartHour for default date', () => {
    const manualCompleted = applyManualProjectStatus(
      makeProjectTask({
        startDate: '2026-05-01',
        progressConfig: { type: 'count', total: 10, unit: '次', currentCount: 3 },
      }),
      'completed',
      '2026-05-05',
    );
    expect(manualCompleted.projectMeta?.completedAt).toBe('2026-05-05');
    expect(manualCompleted.projectMeta?.completionSource).toBe('manual');
    expect(manualCompleted.projectMeta?.completedProgressSnapshot).toEqual({ currentBase: 3, totalBase: 10 });

    for (const nextStatus of ['paused', 'not_started', 'in_progress'] as const) {
      const transitioned = applyManualProjectStatus(manualCompleted, nextStatus, '2026-05-10');
      expect(transitioned.status).toBe('todo');
      expect(transitioned.projectMeta?.status).toBe(nextStatus);
      expect(transitioned.projectMeta?.completedAt).toBeUndefined();
      expect(transitioned.projectMeta?.completionSource).toBeUndefined();
      expect(transitioned.projectMeta?.completedProgressSnapshot).toBeUndefined();
      expect(transitioned.projectMeta?.reopenedAt).toBe('2026-05-10');
    }

    // 凌晨 02:30 在 dayStartHour=4 下不传 date 时应使用逻辑日期 2026-05-10 而非物理日期 2026-05-11
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date(2026, 4, 11, 2, 30, 0));
      const completedEarlyMorning = applyManualProjectStatus(
        makeProjectTask({
          startDate: '2026-05-01',
          progressConfig: { type: 'count', total: 10, unit: '次', currentCount: 2 },
        }),
        'completed',
        undefined,
        4,
      );
      expect(completedEarlyMorning.projectMeta?.completedAt).toBe('2026-05-10');
    } finally {
      vi.useRealTimers();
    }
  });

  it('T07-05: preserves persisted currentCount when startDate is moved to the future and restores progress when moved back', () => {
    const countDayProject = makeProjectTask({
      startDate: '2026-05-01',
      progressConfig: {
        type: 'count',
        total: 21,
        unit: '天',
        currentCount: 3,
      },
    });
    const timeDayProject = makeProjectTask({
      id: 'project-time-day',
      startDate: '2026-05-01',
      progressConfig: {
        type: 'time',
        total: 21,
        unit: '天',
        currentCount: 4,
      },
    });

    // Moving startDate into the future relative to 2026-05-10
    const futureCountProject = { ...countDayProject, startDate: '2026-05-20' };
    const futureTimeProject = { ...timeDayProject, startDate: '2026-05-20' };

    const syncedCountFuture = syncProjectTask(futureCountProject, '2026-05-10');
    expect(syncedCountFuture.task.projectMeta?.status).toBe('not_started');
    expect(syncedCountFuture.task.status).toBe('todo');
    expect(syncedCountFuture.task.progressConfig?.currentCount).toBe(3);

    const syncedTimeFuture = syncProjectTask(futureTimeProject, '2026-05-10');
    expect(syncedTimeFuture.task.projectMeta?.status).toBe('not_started');
    expect(syncedTimeFuture.task.status).toBe('todo');
    expect(syncedTimeFuture.task.progressConfig?.currentCount).toBe(4);

    // Second sync remains idempotent and preserves currentCount
    const syncedAgain = syncProjectTask(syncedCountFuture.task, '2026-05-10');
    expect(syncedAgain.changed).toBe(false);
    expect(syncedAgain.task.progressConfig?.currentCount).toBe(3);

    // Moving startDate back to the original past date restores accumulated days
    const restoredCountProject = syncProjectTask(
      { ...syncedCountFuture.task, startDate: '2026-05-01' },
      '2026-05-10',
    );
    expect(restoredCountProject.task.projectMeta?.status).toBe('in_progress');
    expect(restoredCountProject.task.progressConfig?.currentCount).toBe(3);
  });

  it('LM-006 (Q11): does not truncate persisted day-project progress or reopen completed projects when dayStartHour increases', () => {
    const completedDayProject = makeProjectTask({
      id: 'proj-day-5',
      startDate: '2026-05-01',
      status: 'completed',
      progressConfig: {
        type: 'count',
        total: 5,
        unit: '天',
        currentCount: 5,
      },
      projectMeta: {
        kind: 'continuous',
        status: 'completed',
        completedAt: '2026-05-05',
        completionSource: 'auto',
      },
    });

    // 调大 dayStartHour 后逻辑日退回 2026-05-04（距开始仅 4 天），仍保留 5/5 且保持 completed
    const synced = syncProjectTask(completedDayProject, '2026-05-04', 10);
    expect(synced.task.progressConfig?.currentCount).toBe(5);
    expect(synced.task.status).toBe('completed');
    expect(synced.task.projectMeta?.status).toBe('completed');
    expect(synced.reopened).toBe(false);
    expect(isDayProjectAheadOfLogicalDate(completedDayProject, '2026-05-04', 10)).toBe(true);
    expect(isDayProjectAheadOfLogicalDate(completedDayProject, '2026-05-05', 0)).toBe(false);
  });

  it('skips malformed startDate/planDate in resolveProjectStartDate and clears completedAt when syncProjectTask reopens', () => {
    const malformedTask = makeProjectTask({
      startDate: '2026-02-31',
      planDate: 'not-a-date',
      createdAt: '2026-05-03T10:00:00.000Z',
    });
    expect(resolveProjectStartDate(malformedTask, 0)).toBe('2026-05-03');

    const malformedStartValidPlan = makeProjectTask({
      startDate: 'invalid',
      planDate: '2026-05-08',
      createdAt: '2026-05-03T10:00:00.000Z',
    });
    expect(resolveProjectStartDate(malformedStartValidPlan, 0)).toBe('2026-05-08');

    const autoCompleted = makeProjectTask({
      status: 'completed',
      progressConfig: { type: 'count', total: 20, unit: '次', currentCount: 10 },
      projectMeta: {
        kind: 'continuous',
        status: 'completed',
        completedAt: '2026-05-05',
        completionSource: 'auto',
      },
    });
    const reopened = syncProjectTask(autoCompleted, '2026-05-10');
    expect(reopened.reopened).toBe(true);
    expect(reopened.task.status).toBe('todo');
    expect(reopened.task.projectMeta?.status).toBe('in_progress');
    expect(reopened.task.projectMeta?.completedAt).toBeUndefined();
    expect(reopened.task.projectMeta?.reopenedAt).toBe('2026-05-10');
  });
});
