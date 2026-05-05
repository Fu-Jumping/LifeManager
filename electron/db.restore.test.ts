// @vitest-environment node
import { describe, expect, it } from 'vitest';

describe('electron db replace-all helpers', () => {
  it('normalizes imported snapshots by filling current collections', async () => {
    const mod = await import('./db');
    const habitCreatedAt = '2026-03-18T08:00:00.000Z';
    const logCreatedAt = '2026-03-19T09:00:00.000Z';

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
      habits: [
        {
          id: 'habit-1',
          title: 'Read',
          type: 'time',
          goal: 30,
          unit: 'minute',
          frequency: { type: 'daily' },
          archived: false,
          createdAt: habitCreatedAt,
        },
      ],
      habitRecords: [
        {
          id: 'habit-record-1',
          habitId: 'habit-1',
          date: '2026-03-19',
          value: 20,
          completed: false,
        },
      ],
      focusLogs: [
        {
          id: 'focus-1',
          date: '2026-03-19',
          startTime: '09:00',
          endTime: '09:30',
          duration: 30,
          tag: 'Read',
          createdAt: logCreatedAt,
        },
      ],
      journals: {
        '2026-03-19': {
          date: '2026-03-19',
          lifeLog: 'hello',
          tomorrowPlan: 'next',
        },
      },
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
        general: { username: 'Sky', theme: 'auto', exportPath: 'C:\\Exports' },
        schedule: { startHour: 7, endHour: 23, startOfWeek: 1, dayStartHour: 0, timeFormat: '24h', dateFormat: 'YYYY-MM-DD', dateSeparator: '-' },
        focus: { defaultDuration: 25, allowManualEntry: true, sounds: { volume: 30 } },
        notifications: { dailySummary: { enabled: true, time: '21:00' }, focusReminder: { enabled: true, interval: 120 } },
        interface: { showSplashScreen: true, buttonSfxEnabled: true },
        diet: { dailyWaterGoal: 2000 },
      },
    } as any);

    expect(restored.progressRecords).toHaveLength(1);
    expect(restored.habits).toEqual([
      expect.objectContaining({
        id: 'habit-1',
        createdAt: habitCreatedAt,
        updatedAt: expect.any(String),
        deletedAt: null,
      }),
    ]);
    expect(restored.habitRecords).toEqual([
      expect.objectContaining({
        id: 'habit-record-1',
        createdAt: expect.any(String),
        updatedAt: expect.any(String),
        deletedAt: null,
      }),
    ]);
    expect(restored.focusLogs).toEqual([
      expect.objectContaining({
        id: 'focus-1',
        createdAt: logCreatedAt,
        updatedAt: expect.any(String),
        deletedAt: null,
      }),
    ]);
    expect(restored.journals['2026-03-19']).toEqual(
      expect.objectContaining({
        date: '2026-03-19',
        updatedAt: expect.any(String),
      }),
    );
    expect(restored.journals['2026-03-19']).not.toHaveProperty('tomorrowPlan');
    expect(restored.sleepRecords).toHaveLength(1);
    expect(restored.sleepRecords[0]).toMatchObject({
      deletedAt: null,
    });
    expect(restored.dietRecords).toHaveLength(1);
    expect(restored.dietRecords[0]).toMatchObject({
      deletedAt: null,
    });
    expect(restored.waterRecords).toEqual([
      expect.objectContaining({
        id: 'water:2026-03-19',
        date: '2026-03-19',
        amount: 500,
        goal: 2000,
        goalUpdatedAt: expect.any(String),
        createdAt: expect.any(String),
        updatedAt: expect.any(String),
        deletedAt: null,
        intakes: [
          expect.objectContaining({
            intakeId: expect.any(String),
            amount: 500,
            createdAt: expect.any(String),
            updatedAt: expect.any(String),
            deletedAt: null,
          }),
        ],
      }),
    ]);
    expect(restored.countdowns).toEqual([]);
    expect(restored.dailyStats).toEqual([]);
    expect(restored.courses).toEqual([]);
    expect(restored.courseExceptions).toEqual([]);
    expect(restored.semesters).toEqual([]);
    expect(restored.weeklyReviews).toEqual([]);
    expect(restored.settings?.general.username).toBe('Sky');
    expect(restored.settings?.general.exportPath).toBe('C:\\Exports');
    expect(restored.settings?.focus.sounds.enabled).toBe(true);
    expect(restored.settings?.focus.sounds.volume).toBe(30);
    expect(restored.settings?.interface.closeAction).toBe('ask');
    expect(restored.settings?.companion.useCustomName).toBe(false);
  });

  it('backfills metadata for expanded sync collections when importing legacy snapshots', async () => {
    const mod = await import('./db');

    const restored = mod.normalizeImportedDBSnapshot({
      tasks: [],
      habits: [],
      journals: {},
      progressRecords: [],
      courses: [
        {
          id: 'course-1',
          name: 'Math',
          color: '#1677ff',
          schedule: [],
          semesterId: 'semester-1',
          createdAt: '2026-03-01T08:00:00.000Z',
        },
      ],
      courseExceptions: [
        {
          id: 'exception-1',
          courseId: 'course-1',
          originalDate: '2026-03-02',
          type: 'cancel',
        },
      ],
      semesters: [
        {
          id: 'semester-1',
          name: 'Spring 2026',
          startDate: '2026-03-01',
          totalWeeks: 16,
          isCurrent: true,
        },
      ],
      weeklyReviews: [
        {
          id: 'review-1',
          startDate: '2026-03-01',
          endDate: '2026-03-07',
          content: 'Good week',
          createdAt: '2026-03-07T08:00:00.000Z',
          updatedAt: '2026-03-07T08:00:00.000Z',
        },
      ],
      sleepRecords: [
        {
          id: 'sleep-1',
          date: '2026-03-01',
          bedTime: '23:00',
          wakeTime: '07:00',
          duration: 480,
          quality: 4,
          tags: [],
          createdAt: '2026-03-01T08:00:00.000Z',
          updatedAt: '2026-03-01T08:00:00.000Z',
        },
      ],
      dietRecords: [
        {
          id: 'diet-1',
          date: '2026-03-01',
          time: '12:00',
          type: 'lunch',
          name: 'Meal',
          tags: [],
          createdAt: '2026-03-01T12:00:00.000Z',
          updatedAt: '2026-03-01T12:00:00.000Z',
        },
      ],
      waterRecords: [],
    } as any);

    expect(restored.courses[0]).toMatchObject({
      updatedAt: '2026-03-01T08:00:00.000Z',
      deletedAt: null,
    });
    expect(restored.courseExceptions[0]).toMatchObject({
      createdAt: '2026-03-02T00:00:00.000Z',
      updatedAt: '2026-03-02T00:00:00.000Z',
      deletedAt: null,
    });
    expect(restored.semesters[0]).toMatchObject({
      createdAt: '2026-03-01T00:00:00.000Z',
      updatedAt: '2026-03-01T00:00:00.000Z',
      deletedAt: null,
    });
    expect(restored.weeklyReviews[0]).toMatchObject({
      deletedAt: null,
    });
    expect(restored.sleepRecords[0]).toMatchObject({
      deletedAt: null,
    });
    expect(restored.dietRecords[0]).toMatchObject({
      deletedAt: null,
    });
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
