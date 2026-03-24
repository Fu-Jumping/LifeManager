import { beforeEach, describe, expect, it, vi } from 'vitest';
import { checkRecurringTasks } from './taskScheduler';

const { saveTasksMock } = vi.hoisted(() => ({
  saveTasksMock: vi.fn(async () => ({ tasks: [], savedTasks: [] })),
}));

vi.mock('../commands/tasks', () => ({
  saveTasks: saveTasksMock,
}));

vi.mock('./db', () => ({
  getDB: vi.fn(),
  updateDB: vi.fn(),
}));

import { getDB } from './db';

describe('taskScheduler command wiring', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-03-23T08:00:00.000Z'));
  });

  it('creates recurring instances through task command', async () => {
    (getDB as any).mockResolvedValue({
      tasks: [
        {
          id: 'recurring-task',
          title: 'Daily review',
          status: 'todo',
          isDailyPlan: false,
          timeSpent: 0,
          dateMode: 'recurring',
          startDate: '2026-03-20',
          recurringRule: {
            frequency: 'daily',
            interval: 1,
          },
          createdAt: '2026-03-20T00:00:00.000Z',
          updatedAt: '2026-03-20T00:00:00.000Z',
        },
      ],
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
    });

    await checkRecurringTasks();

    expect(saveTasksMock).toHaveBeenCalledTimes(1);
    expect(saveTasksMock).toHaveBeenCalledWith([
      expect.objectContaining({
        parentTaskId: 'recurring-task',
        startDate: '2026-03-23',
        planDate: '2026-03-23',
      }),
      expect.objectContaining({
        parentTaskId: 'recurring-task',
        startDate: '2026-03-24',
        planDate: '2026-03-24',
      }),
    ]);
  });
});
