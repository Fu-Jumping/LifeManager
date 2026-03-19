// @vitest-environment node
import { describe, expect, it } from 'vitest';

describe('electron db replace-all helpers', () => {
  it('normalizes imported snapshots by filling current collections', async () => {
    const mod = await import('./db');

    const restored = mod.normalizeImportedDBSnapshot({
      tasks: [
        {
          id: 'task-1',
          title: 'Restore me',
          status: 'todo',
          isDailyPlan: false,
          timeSpent: 0,
          createdAt: '2026-03-19T00:00:00.000Z',
          updatedAt: '2026-03-19T00:00:00.000Z',
        },
      ],
      habits: [],
      progressRecords: [
        {
          id: 'progress-1',
          taskId: 'task-1',
          date: '2026-03-19',
          unitType: 'count',
          delta: 1,
          createdAt: '2026-03-19T00:00:00.000Z',
        },
      ],
      sleepRecords: [
        {
          id: 'sleep-1',
          date: '2026-03-19',
          bedTime: '23:00',
          wakeTime: '07:00',
          duration: 480,
          quality: 4,
          tags: [],
          createdAt: '2026-03-19T00:00:00.000Z',
          updatedAt: '2026-03-19T00:00:00.000Z',
        },
      ],
      dietRecords: [
        {
          id: 'diet-1',
          date: '2026-03-19',
          time: '12:00',
          type: 'lunch',
          name: 'Meal',
          tags: [],
          createdAt: '2026-03-19T00:00:00.000Z',
          updatedAt: '2026-03-19T00:00:00.000Z',
        },
      ],
      waterRecords: [
        {
          date: '2026-03-19',
          amount: 500,
          goal: 2000,
          intakes: [],
        },
      ],
      settings: {
        general: { username: 'Sky', theme: 'auto' },
        schedule: { startHour: 7, endHour: 23, startOfWeek: 1, dayStartHour: 0, timeFormat: '24h', dateFormat: 'YYYY-MM-DD', dateSeparator: '-' },
        focus: { defaultDuration: 25, allowManualEntry: true, sounds: { enabled: true, volume: 50 } },
        notifications: { dailySummary: { enabled: true, time: '21:00' }, focusReminder: { enabled: true, interval: 120 } },
        interface: { showSplashScreen: true, buttonSfxEnabled: true },
        diet: { dailyWaterGoal: 2000 },
      },
    } as any);

    expect(restored.progressRecords).toHaveLength(1);
    expect(restored.sleepRecords).toHaveLength(1);
    expect(restored.dietRecords).toHaveLength(1);
    expect(restored.waterRecords).toHaveLength(1);
    expect(restored.focusLogs).toEqual([]);
    expect(restored.countdowns).toEqual([]);
    expect(restored.journals).toEqual({});
    expect(restored.dailyStats).toEqual([]);
    expect(restored.courses).toEqual([]);
    expect(restored.courseExceptions).toEqual([]);
    expect(restored.semesters).toEqual([]);
    expect(restored.weeklyReviews).toEqual([]);
    expect(restored.settings?.general.username).toBe('Sky');
  });

  it('restores atomically by rolling back in-memory state when write fails', async () => {
    const mod = await import('./db');

    const existing = mod.normalizeImportedDBSnapshot({
      tasks: [],
      habits: [],
      journals: {},
      progressRecords: [],
      sleepRecords: [],
      dietRecords: [],
      waterRecords: [],
    } as any);
    const before = structuredClone(existing);
    const db = {
      data: existing,
      write: async () => {
        throw new Error('disk write failed');
      },
    };

    await expect(
      mod.replaceAllDBData(db as any, {
        tasks: [
          {
            id: 'task-2',
            title: 'New data',
            status: 'todo',
            isDailyPlan: false,
            timeSpent: 0,
            createdAt: '2026-03-19T00:00:00.000Z',
            updatedAt: '2026-03-19T00:00:00.000Z',
          },
        ],
        habits: [],
      } as any),
    ).rejects.toThrow('disk write failed');

    expect(db.data).toEqual(before);
  });
});
