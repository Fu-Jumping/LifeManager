import { describe, expect, it } from 'vitest';
import type { Task } from '../types';
import { applyFocusLogToDayProgress } from './focusToDayProgress';

function makeDayProject(partial: Partial<Task> = {}): Task {
  return {
    id: 'project-day',
    title: 'Read Daily',
    status: 'todo',
    isDailyPlan: false,
    timeSpent: 0,
    dateMode: 'progress',
    startDate: '2026-03-10',
    createdAt: '2026-03-01T00:00:00.000Z',
    updatedAt: '2026-03-12T08:00:00.000Z',
    progressConfig: {
      type: 'time',
      total: 2,
      unit: '天',
      currentCount: 1,
    },
    projectMeta: {
      kind: 'continuous',
      status: 'in_progress',
      manualStatus: null,
    },
    ...partial,
  };
}

describe('applyFocusLogToDayProgress', () => {
  it('syncs project metadata when focus accumulation reaches the target', () => {
    const { updatedTask, addedRecords } = applyFocusLogToDayProgress({
      task: makeDayProject(),
      records: [],
      date: '2026-03-12',
    });

    expect(addedRecords).toHaveLength(1);
    expect(updatedTask.progressConfig?.currentCount).toBe(2);
    expect(updatedTask.status).toBe('completed');
    expect(updatedTask.projectMeta?.status).toBe('completed');
    expect(updatedTask.projectMeta?.completedAt).toBe('2026-03-12');
  });

  it('reopens a completed project when later focus progress makes it unfinished again before recounting', () => {
    const completedTask = makeDayProject({
      status: 'completed',
      updatedAt: '2026-03-13T09:00:00.000Z',
      progressConfig: {
        type: 'time',
        total: 3,
        unit: '天',
        currentCount: 3,
      },
      projectMeta: {
        kind: 'continuous',
        status: 'completed',
        manualStatus: null,
        completedAt: '2026-03-12',
        completionSource: 'manual',
      },
    });

    const { updatedTask } = applyFocusLogToDayProgress({
      task: {
        ...completedTask,
        progressConfig: {
          ...completedTask.progressConfig!,
          currentCount: 2,
        },
      },
      records: [{ id: 'existing', taskId: 'project-day', date: '2026-03-13', unitType: 'day', delta: 1, createdAt: '2026-03-13T09:00:00.000Z' }],
      date: '2026-03-13',
    });

    expect(updatedTask.status).toBe('todo');
    expect(updatedTask.projectMeta?.status).toBe('in_progress');
    expect(updatedTask.projectMeta?.reopenedAt).toBe('2026-03-13');
  });
});
