import { describe, it, expect } from 'vitest';
import type { ProgressRecord, Task } from '../types';
import { applyFocusLogToDayProgress } from './focusToDayProgress';

function baseTask(overrides: Partial<Task> = {}): Task {
  return {
    id: 't1',
    title: 'T',
    status: 'todo',
    isDailyPlan: false,
    timeSpent: 0,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    dateMode: 'progress',
    startDate: '2026-03-07',
    progressConfig: { type: 'time', total: 10, unit: '天', currentCount: 0 },
    ...overrides,
  } as Task;
}

describe('applyFocusLogToDayProgress', () => {
  it('当天首次产生专注记录时，自动 +1 天并写入 day 记录', () => {
    const task = baseTask({ startDate: '2026-03-07' });
    const records: ProgressRecord[] = [];
    const res = applyFocusLogToDayProgress({ task, records, date: '2026-03-07' });

    expect(res.updatedTask.progressConfig?.currentCount).toBe(1);
    expect(res.addedRecords).toHaveLength(1);
    expect(res.addedRecords[0].unitType).toBe('day');
    expect(res.addedRecords[0].delta).toBe(1);
    expect(res.addedRecords[0].date).toBe('2026-03-07');
  });

  it('同一天已有 day 记录时，不重复累积', () => {
    const task = baseTask({ startDate: '2026-03-07' });
    const records: ProgressRecord[] = [
      { id: 'r1', taskId: task.id, date: '2026-03-07', unitType: 'day', delta: 1, createdAt: new Date().toISOString(), source: 'focus' },
    ];
    const res = applyFocusLogToDayProgress({ task, records, date: '2026-03-07' });
    expect(res.updatedTask.progressConfig?.currentCount).toBe(0);
    expect(res.addedRecords).toHaveLength(0);
  });

  it('累计天数不得超过开始日期到当天的天数（含当天），到上限后无法再增加', () => {
    const task = baseTask({ startDate: '2026-03-07', progressConfig: { type: 'time', total: 10, unit: '天', currentCount: 2 } });
    const res = applyFocusLogToDayProgress({ task, records: [], date: '2026-03-08' });
    expect(res.updatedTask.progressConfig?.currentCount).toBe(2);
    expect(res.addedRecords).toHaveLength(0);
  });

  it('当累计天数超过上限时应自动回收并修正完成状态', () => {
    const task = baseTask({ status: 'completed', startDate: '2026-03-07', progressConfig: { type: 'time', total: 5, unit: '天', currentCount: 10 } });
    const res = applyFocusLogToDayProgress({ task, records: [], date: '2026-03-07' });
    expect(res.updatedTask.progressConfig?.currentCount).toBe(1);
    expect(res.updatedTask.status).toBe('todo');
    expect(res.addedRecords).toHaveLength(0);
  });
});
