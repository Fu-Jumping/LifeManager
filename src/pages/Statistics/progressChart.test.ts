import { describe, it, expect } from 'vitest';
import { buildProjectProgressSeries } from './progressChart';

describe('buildProjectProgressSeries', () => {
  it('按日期聚合项目进度 records 并补齐空日期', () => {
    const datesInView = ['2026-03-05', '2026-03-06', '2026-03-07'];
    const tasks: any[] = [
      { id: 't1', title: 'A', dateMode: 'progress', progressConfig: { type: 'count', total: 10, unit: '次', currentCount: 0 } },
      { id: 't2', title: 'B', dateMode: 'single' },
    ];
    const records: any[] = [
      { id: 'r1', taskId: 't1', unitType: 'count', delta: 2, date: '2026-03-06', createdAt: '2026-03-06T10:00:00.000Z' },
      { id: 'r2', taskId: 't1', unitType: 'count', delta: 3, date: '2026-03-07', createdAt: '2026-03-07T10:00:00.000Z' },
      { id: 'r3', taskId: 't2', unitType: 'count', delta: 99, date: '2026-03-07', createdAt: '2026-03-07T10:00:00.000Z' },
      { id: 'r4', taskId: 't1', unitType: 'count', delta: 100, date: '2026-03-07', deletedAt: '2026-03-07T12:00:00.000Z', createdAt: '2026-03-07T11:00:00.000Z' },
    ];

    expect(buildProjectProgressSeries({ datesInView, tasks, records, unitType: 'count' })).toEqual([
      { date: '03-05', value: 0 },
      { date: '03-06', value: 2 },
      { date: '03-07', value: 3 },
    ]);
  });
});
