import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { DBData, Task } from '../types';
import { addSupplementaryRecord } from './focusService';

vi.mock('./db', () => ({
  getDB: vi.fn(),
  replaceAllData: vi.fn(),
  updateDB: vi.fn(),
}));

import { getDB, updateDB } from './db';

describe('focusService day-progress task', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('手动补录关联任务时，写入 focusLogs/dailyStats，并累积任务投入与天数进度', async () => {
    const task: Task = {
      id: 't1',
      title: 'Day Task',
      status: 'todo',
      isDailyPlan: false,
      timeSpent: 0,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      dateMode: 'progress',
      startDate: '2026-03-07',
      progressConfig: { type: 'time', total: 10, unit: '天', currentCount: 0 },
    } as Task;

    const db: DBData = {
      tasks: [task],
      habits: [],
      habitRecords: [],
      focusLogs: [],
      progressRecords: [],
      countdowns: [],
      journals: {},
      dailyStats: [],
      courses: [],
      courseExceptions: [],
      semesters: [],
      weeklyReviews: [],
      sleepRecords: [],
      dietRecords: [],
      waterRecords: [],
    };

    (getDB as any).mockResolvedValue(db);

    await addSupplementaryRecord({
      date: '2026-03-07',
      startTime: '10:00',
      endTime: '10:02',
      duration: 2,
      tag: 'x',
      taskId: 't1',
    });

    const updateCalls = (updateDB as any).mock.calls as any[];
    const tasksCall = updateCalls.find(c => c[0] === 'tasks');
    const recordsCall = updateCalls.find(c => c[0] === 'progressRecords');

    expect(tasksCall).toBeTruthy();
    expect(recordsCall).toBeTruthy();

    const savedTasks: Task[] = tasksCall[1];
    const saved = savedTasks.find(t => t.id === 't1')!;
    expect(saved.timeSpent).toBe(2);
    expect(saved.progressConfig?.currentCount).toBe(1);

    const savedRecords = recordsCall[1];
    expect(savedRecords).toHaveLength(1);
    expect(savedRecords[0].unitType).toBe('day');
    expect(savedRecords[0].delta).toBe(1);
  });
});
