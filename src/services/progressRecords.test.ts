import { describe, it, expect } from 'vitest';
import { getUnitTypeForTask, sumTaskProgress, migrateLegacyTaskLogsToRecords } from './progressRecords';

describe('progressRecords core', () => {
  it('能为任务推导 unitType，并聚合累计值', () => {
    const task: any = { id: 't1', dateMode: 'progress', progressConfig: { type: 'count', unit: '次', total: 20 } };
    expect(getUnitTypeForTask(task)).toBe('count');

    const records: any[] = [
      { id: 'r1', taskId: 't1', unitType: 'count', delta: 2, date: '2026-03-07', createdAt: '2026-03-07T10:00:00.000Z' },
      { id: 'r2', taskId: 't1', unitType: 'count', delta: 3, date: '2026-03-07', createdAt: '2026-03-07T11:00:00.000Z' },
    ];
    expect(sumTaskProgress('t1', records, 'count')).toBe(5);
  });

  it('迁移旧 logs 时会按任务单位换算 delta（小时→分钟，天→天）且保持幂等', () => {
    const db: any = {
      tasks: [
        {
          id: 't-minute',
          title: 'm',
          dateMode: 'progress',
          progressConfig: {
            type: 'time',
            unit: '分钟',
            total: 120,
            logs: [{ date: '2026-03-07', value: 30, absoluteValue: 30, timestamp: 1710000000000 }],
          },
        },
        {
          id: 't-hour',
          title: 'h',
          dateMode: 'progress',
          progressConfig: {
            type: 'time',
            unit: '小时',
            total: 2,
            logs: [{ date: '2026-03-07', value: 1, absoluteValue: 1, timestamp: 1710000001000 }],
          },
        },
        {
          id: 't-day',
          title: 'd',
          dateMode: 'progress',
          progressConfig: {
            type: 'count',
            unit: '天',
            total: 10,
            logs: [{ date: '2026-03-07', value: 2, absoluteValue: 2, timestamp: 1710000002000 }],
          },
        },
      ],
      progressRecords: [],
    };

    const once = migrateLegacyTaskLogsToRecords(db);
    const recMinute = once.progressRecords.find((r: any) => r.taskId === 't-minute');
    const recHour = once.progressRecords.find((r: any) => r.taskId === 't-hour');
    const recDay = once.progressRecords.find((r: any) => r.taskId === 't-day');

    expect(recMinute.unitType).toBe('minute');
    expect(recMinute.delta).toBe(30);

    expect(recHour.unitType).toBe('minute');
    expect(recHour.delta).toBe(60);

    expect(recDay.unitType).toBe('day');
    expect(recDay.delta).toBe(2);

    const twice = migrateLegacyTaskLogsToRecords(once);
    expect(twice.progressRecords).toHaveLength(3);
  });
});
