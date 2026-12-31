import { describe, expect, it } from 'vitest';
import { resolveTaskProgressMetrics, resolveTaskProgressMetricsAsOf } from './taskProgressMetrics';
import type { FocusLog, ProgressRecord, Task } from '../types';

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
  it('LM-006 (Q11): preserves persisted day-based progress after startDate while flagging exceedsLogicalDateSpan', () => {
    const task = buildProgressTask({
      progressConfig: { type: 'count', total: 10, unit: '天', currentCount: 8 },
    });

    expect(resolveTaskProgressMetrics(task, '2026-03-11')).toMatchObject({
      unit: '天',
      totalDisplay: 10,
      currentBase: 8,
      currentDisplay: 8,
      percent: 80,
      exceedsLogicalDateSpan: true,
    });

    // 早于开始日仍展示为 0
    expect(resolveTaskProgressMetrics(task, '2026-03-09')).toMatchObject({
      currentBase: 0,
      currentDisplay: 0,
      percent: 0,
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

  it('sanitizes negative or non-finite totals and progress values to 0', () => {
    const negativeCountTask = buildProgressTask({
      progressConfig: { type: 'count', total: -10, unit: '次', currentCount: -4 },
    });
    expect(resolveTaskProgressMetrics(negativeCountTask, '2026-03-11')).toMatchObject({
      totalDisplay: 0,
      totalBase: 0,
      currentBase: 0,
      currentDisplay: 0,
      percent: 0,
    });

    const infiniteCountTask = buildProgressTask({
      progressConfig: { type: 'count', total: Number.POSITIVE_INFINITY, unit: '次', currentCount: Number.NaN },
    });
    expect(resolveTaskProgressMetrics(infiniteCountTask, '2026-03-11')).toMatchObject({
      totalDisplay: 0,
      totalBase: 0,
      currentBase: 0,
      currentDisplay: 0,
      percent: 0,
    });

    const negativeTimeTask = buildProgressTask({
      timeSpent: -30,
      progressConfig: { type: 'time', total: -2, unit: '小时', currentCount: 0 },
    });
    expect(resolveTaskProgressMetrics(negativeTimeTask, '2026-03-11')).toMatchObject({
      totalDisplay: 0,
      totalBase: 0,
      currentBase: 0,
      currentDisplay: 0,
      percent: 0,
    });
  });

  it('compares calendar days rather than raw strings when startDate includes an ISO timestamp', () => {
    const isoStartDayTask = buildProgressTask({
      startDate: '2026-03-10T08:00:00.000Z',
      progressConfig: { type: 'count', total: 10, unit: '天', currentCount: 1 },
    });

    expect(resolveTaskProgressMetrics(isoStartDayTask, '2026-03-10')).toMatchObject({
      currentBase: 1,
      currentDisplay: 1,
      percent: 10,
    });
  });

  it('DC-05: resolveTaskProgressMetricsAsOf reconstructs historical cumulative values for count and time projects', () => {
    const countProject = buildProgressTask({
      id: 'proj-count',
      startDate: '2026-01-01',
      progressConfig: { type: 'count', total: 10, unit: '章', currentCount: 10 },
    });
    const countRecords: ProgressRecord[] = [
      { id: 'r1', taskId: 'proj-count', date: '2026-01-10', unitType: 'count', delta: 3, createdAt: '2026-01-10T08:00:00Z' },
      { id: 'r2', taskId: 'proj-count', date: '2026-04-05', unitType: 'count', delta: 7, createdAt: '2026-04-05T08:00:00Z' },
    ];
    expect(
      resolveTaskProgressMetricsAsOf(countProject, countRecords, [], '2026-01-31', 0, { isHistoricalPeriod: true }),
    ).toMatchObject({
      currentBase: 3,
      currentDisplay: 3,
      percent: 30,
      metricsScope: 'as_of',
    });

    const timeProject = buildProgressTask({
      id: 'proj-time',
      startDate: '2026-01-01',
      timeSpent: 240,
      progressConfig: { type: 'time', total: 4, unit: '小时', currentCount: 240 },
    });
    const timeRecords: ProgressRecord[] = [
      { id: 't1', taskId: 'proj-time', date: '2026-01-12', unitType: 'minute', delta: 30, source: 'manual', createdAt: '2026-01-12T08:00:00Z' },
      { id: 't-focus-dup', taskId: 'proj-time', date: '2026-01-12', unitType: 'minute', delta: 60, source: 'focus', createdAt: '2026-01-12T09:00:00Z' },
      { id: 't2', taskId: 'proj-time', date: '2026-04-02', unitType: 'minute', delta: 150, source: 'manual', createdAt: '2026-04-02T08:00:00Z' },
    ];
    const focusLogs: FocusLog[] = [
      { id: 'f1', taskId: 'proj-time', date: '2026-01-12', startTime: '09:00', endTime: '10:00', duration: 60, tag: '项目' },
    ];
    expect(
      resolveTaskProgressMetricsAsOf(timeProject, timeRecords, focusLogs, '2026-01-31', 0, { isHistoricalPeriod: true }),
    ).toMatchObject({
      currentBase: 90,
      currentDisplay: 1.5,
      percent: 38,
      metricsScope: 'as_of',
    });

    // Without detail records, falls back to current value with metricsScope = 'current'
    expect(
      resolveTaskProgressMetricsAsOf(countProject, [], [], '2026-01-31', 0, { isHistoricalPeriod: true }),
    ).toMatchObject({
      currentBase: 10,
      metricsScope: 'current',
    });
  });
});
