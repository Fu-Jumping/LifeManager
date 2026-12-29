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

  it('DC-07: delegates to resolveTaskDateBounds (startDate precedes stale planDate, planDate+endDate ranges, invalid date fallback)', () => {
    // 1. Single-day task aligns with resolveTaskDateBounds (startDate takes precedence over stale planDate, ignores residual endDate)
    const singleWithBoth = makeTask({
      dateMode: 'single',
      startDate: '2026-05-10',
      planDate: '2026-05-11',
      endDate: '2026-05-20',
    });
    expect(isRegularTaskVisibleOnDate(singleWithBoth, '2026-05-10')).toBe(true);
    expect(isRegularTaskVisibleOnDate(singleWithBoth, '2026-05-11')).toBe(false);
    expect(isRegularTaskVisibleOnDate(singleWithBoth, '2026-05-20')).toBe(false);

    // 2. Cross-day range task with only planDate + endDate (no startDate)
    const planEndRange = makeTask({
      dateMode: 'range',
      planDate: '2026-05-10',
      endDate: '2026-05-12',
    });
    expect(isRegularTaskVisibleOnDate(planEndRange, '2026-05-10')).toBe(true);
    expect(isRegularTaskVisibleOnDate(planEndRange, '2026-05-11')).toBe(true);
    expect(isRegularTaskVisibleOnDate(planEndRange, '2026-05-12')).toBe(true);
    expect(isRegularTaskVisibleOnDate(planEndRange, '2026-05-13')).toBe(false);

    // Implicit range when dateMode is omitted and planDate !== endDate
    const implicitPlanEndRange = makeTask({
      planDate: '2026-05-10',
      endDate: '2026-05-12',
    });
    expect(isRegularTaskVisibleOnDate(implicitPlanEndRange, '2026-05-11')).toBe(true);

    // 3. Invalid planDate falls back to valid startDate, and invalid targetDate returns false
    const invalidPlan = makeTask({
      dateMode: 'single',
      planDate: '2026-02-30',
      startDate: '2026-05-10',
    });
    expect(isRegularTaskVisibleOnDate(invalidPlan, '2026-05-10')).toBe(true);
    expect(isRegularTaskVisibleOnDate(invalidPlan, '2026-02-30')).toBe(false);
  });
});
