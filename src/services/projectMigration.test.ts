import { describe, expect, it } from 'vitest';
import type { Task } from '../types';
import { migrateTasksToProjectModel, syncProjectTasks } from './projectMigration';
import { syncProjectTask } from './projectRules';

function makeTask(partial: Partial<Task>): Task {
  return {
    id: 'task-1',
    title: 'Task',
    status: 'todo',
    isDailyPlan: false,
    timeSpent: 0,
    createdAt: '2026-03-01T00:00:00.000Z',
    updatedAt: '2026-03-01T00:00:00.000Z',
    ...partial,
  };
}

describe('projectMigration', () => {
  it('将有结束日期的旧进度任务迁移为阶段型项目', () => {
    const legacyTask = makeTask({
      id: 'stage-project',
      dateMode: 'progress',
      startDate: '2026-03-10',
      endDate: '2026-03-20',
      progressConfig: {
        type: 'count',
        total: 10,
        unit: '次',
        currentCount: 2,
      },
    });

    const { tasks, changed } = migrateTasksToProjectModel([legacyTask], '2026-03-12');

    expect(changed).toBe(true);
    expect(tasks[0].projectMeta?.kind).toBe('stage');
    expect(tasks[0].projectMeta?.status).toBe('in_progress');
  });

  it('将无结束日期的旧进度任务迁移为持续型项目', () => {
    const legacyTask = makeTask({
      id: 'continuous-project',
      dateMode: 'progress',
      startDate: '2026-03-10',
      progressConfig: {
        type: 'count',
        total: 10,
        unit: '次',
        currentCount: 0,
      },
    });

    const { tasks } = migrateTasksToProjectModel([legacyTask], '2026-03-12');

    expect(tasks[0].projectMeta?.kind).toBe('continuous');
    expect(tasks[0].projectMeta?.status).toBe('in_progress');
  });

  it('已有项目元数据的任务不会重复迁移或改坏手动状态', () => {
    const existingProject = makeTask({
      id: 'existing-project',
      dateMode: 'progress',
      startDate: '2026-03-10',
      progressConfig: {
        type: 'count',
        total: 10,
        unit: '次',
        currentCount: 1,
      },
      projectMeta: {
        kind: 'continuous',
        status: 'paused',
        manualStatus: 'paused',
      },
    });

    const { tasks, changed } = migrateTasksToProjectModel([existingProject], '2026-03-12');

    expect(changed).toBe(false);
    expect(tasks[0].projectMeta).toEqual(existingProject.projectMeta);
  });

  it('普通任务不受迁移影响', () => {
    const normalTask = makeTask({
      id: 'normal-task',
      dateMode: 'single',
      startDate: '2026-03-12',
    });

    const { tasks, changed } = migrateTasksToProjectModel([normalTask], '2026-03-12');

    expect(changed).toBe(false);
    expect(tasks[0].projectMeta).toBeUndefined();
  });

  it('uses local logical date instead of UTC slice when migrating completedAt', () => {
    const earlyMorningLocalIso = new Date(2026, 4, 11, 2, 0, 0).toISOString();
    const completedLegacy = makeTask({
      id: 'legacy-done',
      status: 'completed',
      dateMode: 'progress',
      startDate: '2026-05-01',
      updatedAt: earlyMorningLocalIso,
      progressConfig: {
        type: 'count',
        total: 10,
        unit: '次',
        currentCount: 5,
      },
    });

    const { tasks } = migrateTasksToProjectModel([completedLegacy], '2026-05-10', 4);
    expect(tasks[0].projectMeta?.completedAt).toBe('2026-05-10');
  });

  it('PC-8: populates completedProgressSnapshot or auto completionSource on migrated completed projects so regression reopens them', () => {
    const legacyBelowTarget = makeTask({
      id: 'legacy-manual-done',
      status: 'completed',
      dateMode: 'progress',
      startDate: '2026-05-01',
      updatedAt: '2026-05-08T10:00:00.000Z',
      progressConfig: {
        type: 'count',
        total: 10,
        unit: '次',
        currentCount: 5,
      },
    });
    const legacyFullTarget = makeTask({
      id: 'legacy-auto-done',
      status: 'completed',
      dateMode: 'progress',
      startDate: '2026-05-01',
      updatedAt: '2026-05-08T10:00:00.000Z',
      progressConfig: {
        type: 'count',
        total: 10,
        unit: '次',
        currentCount: 10,
      },
    });

    const { tasks } = migrateTasksToProjectModel([legacyBelowTarget, legacyFullTarget], '2026-05-10');
    const [migratedManual, migratedAuto] = tasks;

    expect(migratedManual.projectMeta?.completionSource).toBe('manual');
    expect(migratedManual.projectMeta?.completedProgressSnapshot).toEqual({ currentBase: 5, totalBase: 10 });
    expect(migratedAuto.projectMeta?.completionSource).toBe('auto');

    // 进度调低（5 -> 3）或调大目标（10 -> 15）都能自动重开为进行中
    const reopenedManual = syncProjectTask(
      { ...migratedManual, progressConfig: { ...migratedManual.progressConfig!, currentCount: 3 } },
      '2026-05-11',
    );
    expect(reopenedManual.reopened).toBe(true);
    expect(reopenedManual.task.projectMeta?.status).toBe('in_progress');
    expect(reopenedManual.task.status).toBe('todo');

    const reopenedAuto = syncProjectTask(
      { ...migratedAuto, progressConfig: { ...migratedAuto.progressConfig!, total: 15 } },
      '2026-05-11',
    );
    expect(reopenedAuto.reopened).toBe(true);
    expect(reopenedAuto.task.projectMeta?.status).toBe('in_progress');
    expect(reopenedAuto.task.status).toBe('todo');
  });

  it('T07-14: skips deletedAt and archived projects during backfill and sync, and maps legacy blocked status to paused', () => {
    const deletedLegacy = makeTask({
      id: 'deleted-legacy',
      dateMode: 'progress',
      deletedAt: '2026-05-09T00:00:00.000Z',
      progressConfig: { type: 'count', total: 10, unit: '次', currentCount: 1 },
    });
    const archivedLegacy = makeTask({
      id: 'archived-legacy',
      dateMode: 'progress',
      archived: true,
      progressConfig: { type: 'count', total: 10, unit: '次', currentCount: 1 },
    });
    const blockedLegacy = makeTask({
      id: 'blocked-legacy',
      status: 'blocked',
      dateMode: 'progress',
      startDate: '2026-05-01',
      progressConfig: { type: 'count', total: 10, unit: '次', currentCount: 2 },
    });

    const migrated = migrateTasksToProjectModel([deletedLegacy, archivedLegacy, blockedLegacy], '2026-05-10');
    expect(migrated.changed).toBe(true);
    expect(migrated.tasks[0].projectMeta).toBeUndefined();
    expect(migrated.tasks[1].projectMeta).toBeUndefined();
    expect(migrated.tasks[2].projectMeta).toMatchObject({
      status: 'paused',
      manualStatus: 'paused',
    });

    const archivedWithMeta = makeTask({
      id: 'archived-with-meta',
      dateMode: 'progress',
      archived: true,
      startDate: '2026-05-01',
      progressConfig: { type: 'count', total: 10, unit: '次', currentCount: 10 },
      projectMeta: { kind: 'continuous', status: 'in_progress' },
    });
    const synced = syncProjectTasks([archivedWithMeta], '2026-05-10');
    expect(synced.changed).toBe(false);
    expect(synced.tasks[0].projectMeta?.status).toBe('in_progress');
  });
});
