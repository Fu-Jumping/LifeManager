import { describe, expect, it } from 'vitest';
import { resolveTaskProgressMetrics } from './taskProgressMetrics';
import type { Task } from '../types';

const buildProgressTask = (overrides: Partial<Task> = {}): Task => ({
  id: 'project-1',
  title: 'Project',
  status: 'todo',
  isDailyPlan: false,
  timeSpent: 0,
  color: '#10b981',
  dateMode: 'progress',
  startDate: '2026-03-10',
  createdAt: '2026-03-10T00:00:00.000Z',
  updatedAt: '2026-03-10T00:00:00.000Z',
  progressConfig: { type: 'count', total: 10, unit: '次', currentCount: 4 },
  projectMeta: { kind: 'stage', status: 'in_progress' },
  ...overrides,
});

describe('resolveTaskProgressMetrics', () => {
  it('clamps day-based progress to the available inclusive day count', () => {
    const task = buildProgressTask({
      progressConfig: { type: 'count', total: 10, unit: '天', currentCount: 8 },
    });

    expect(resolveTaskProgressMetrics(task, '2026-03-11')).toMatchObject({
      unit: '天',
      totalDisplay: 10,
      currentBase: 2,
      currentDisplay: 2,
      percent: 20,
    });
  });

  it('converts time totals and current values using the configured unit', () => {
    const task = buildProgressTask({
      timeSpent: 90,
      progressConfig: { type: 'time', total: 2, unit: '小时', currentCount: 0 },
    });

    expect(resolveTaskProgressMetrics(task, '2026-03-11')).toMatchObject({
      unit: '小时',
      totalBase: 120,
      totalDisplay: 2,
      currentBase: 90,
      currentDisplay: 1.5,
      percent: 75,
    });
  });

  it('returns null for non-progress tasks', () => {
    const task = buildProgressTask({
      dateMode: 'single',
      progressConfig: undefined,
    });

    expect(resolveTaskProgressMetrics(task, '2026-03-11')).toBeNull();
  });

  it('T07-09: caps display percentage at 99% whenever currentBase < totalBase', () => {
    const countTask = buildProgressTask({
      progressConfig: { type: 'count', total: 1000, unit: '次', currentCount: 996 },
    });
    expect(resolveTaskProgressMetrics(countTask, '2026-03-11')?.percent).toBe(99);

    const exactDoneTask = buildProgressTask({
      progressConfig: { type: 'count', total: 1000, unit: '次', currentCount: 1000 },
    });
    expect(resolveTaskProgressMetrics(exactDoneTask, '2026-03-11')?.percent).toBe(100);

    const timeTask = buildProgressTask({
      timeSpent: 598,
      progressConfig: { type: 'time', total: 10, unit: '小时', currentCount: 0 },
    });
    expect(resolveTaskProgressMetrics(timeTask, '2026-03-11')?.percent).toBe(99);
  });
});
