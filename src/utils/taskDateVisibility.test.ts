import { describe, expect, it } from 'vitest';
import type { Task } from '../types';
import { isRegularTaskVisibleOnDate } from './taskDateVisibility';

const makeTask = (overrides: Partial<Task> = {}): Task => ({
  id: 'task-1',
  title: '任务',
  status: 'todo',
  isDailyPlan: false,
  timeSpent: 0,
  createdAt: '2026-05-01T00:00:00.000Z',
  updatedAt: '2026-05-01T00:00:00.000Z',
  ...overrides,
});

describe('taskDateVisibility', () => {
  it('normalizes inverted range startDate/endDate and matches with day granularity', () => {
    const inverted = makeTask({
      dateMode: 'range',
      startDate: '2026-05-15',
      endDate: '2026-05-10',
    });

    expect(isRegularTaskVisibleOnDate(inverted, '2026-05-10')).toBe(true);
    expect(isRegularTaskVisibleOnDate(inverted, '2026-05-12')).toBe(true);
    expect(isRegularTaskVisibleOnDate(inverted, '2026-05-15')).toBe(true);
    expect(isRegularTaskVisibleOnDate(inverted, '2026-05-09')).toBe(false);
    expect(isRegularTaskVisibleOnDate(inverted, '2026-05-16')).toBe(false);
  });

  it('prefers planDate over stale startDate for single-day tasks', () => {
    const moved = makeTask({
      dateMode: 'single',
      startDate: '2026-05-10',
      planDate: '2026-05-11',
    });

    expect(isRegularTaskVisibleOnDate(moved, '2026-05-11')).toBe(true);
    expect(isRegularTaskVisibleOnDate(moved, '2026-05-10')).toBe(false);
  });
});
