import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mergeSettings } from '../shared/settings';
import { getDB } from './db';
import { resetRawDbSnapshotForTests } from './dbSnapshot';

describe('db.getDB expanded sync backfill', () => {
  const baseDb = {
    tasks: [],
    habits: [],
    habitRecords: [],
    focusLogs: [],
    countdowns: [],
    journals: {},
    dailyStats: [],
  };

  beforeEach(() => {
    resetRawDbSnapshotForTests();
    delete window.__lmRawDbSnapshotPromise;
    (window as any).electronAPI = {
      dbRead: vi.fn(),
      dbUpdate: vi.fn(async () => ({})),
      dbWrite: vi.fn(),
      getPathForFile: vi.fn(),
      minimize: vi.fn(),
      toggleMaximize: vi.fn(),
      close: vi.fn(),
      onMaximizedChange: vi.fn(),
    };
  });

  afterEach(() => {
    vi.restoreAllMocks();
    delete (window as any).electronAPI;
  });

  it('backfills expanded-domain metadata and stable water IDs when legacy data is read', async () => {
    (window as any).electronAPI.dbRead.mockResolvedValue({
      ...baseDb,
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
          bedTime: '23:30',
          wakeTime: '07:30',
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
      waterRecords: [
        {
          date: '2026-03-01',
          amount: 500,
          goal: 2500,
          intakes: [
            { time: '09:00', amount: 200 },
            { time: '10:00', amount: 300 },
          ],
        },
      ],
      settings: mergeSettings({
        diet: {
          dailyWaterGoal: 2500,
        },
      }),
    });

    const db = await getDB();

    expect(db.courses[0]).toMatchObject({
      updatedAt: '2026-03-01T08:00:00.000Z',
      deletedAt: null,
    });
    expect(db.courseExceptions[0]).toMatchObject({
      createdAt: '2026-03-02T00:00:00.000Z',
      updatedAt: '2026-03-02T00:00:00.000Z',
      deletedAt: null,
    });
    expect(db.semesters[0]).toMatchObject({
      createdAt: '2026-03-01T00:00:00.000Z',
      updatedAt: '2026-03-01T00:00:00.000Z',
      deletedAt: null,
    });
    expect(db.weeklyReviews[0]).toMatchObject({
      deletedAt: null,
    });
    expect(db.sleepRecords[0]).toMatchObject({
      deletedAt: null,
    });
    expect(db.dietRecords[0]).toMatchObject({
      deletedAt: null,
    });
    expect(db.waterRecords[0]).toMatchObject({
      id: 'water:2026-03-01',
      amount: 500,
      goal: 2500,
      goalUpdatedAt: expect.any(String),
      deletedAt: null,
    });
    expect(db.waterRecords[0].intakes).toEqual([
      expect.objectContaining({
        intakeId: expect.any(String),
        time: '09:00',
        amount: 200,
        createdAt: expect.any(String),
        updatedAt: expect.any(String),
        deletedAt: null,
      }),
      expect.objectContaining({
        intakeId: expect.any(String),
        time: '10:00',
        amount: 300,
        createdAt: expect.any(String),
        updatedAt: expect.any(String),
        deletedAt: null,
      }),
    ]);
    expect((window as any).electronAPI.dbUpdate).toHaveBeenCalledWith(
      'waterRecords',
      expect.any(Array),
    );
    expect((window as any).electronAPI.dbUpdate).toHaveBeenCalledWith(
      'courses',
      expect.any(Array),
    );
  });

  it('does not rewrite normalized water IDs or intake IDs on subsequent reads', async () => {
    (window as any).electronAPI.dbRead.mockResolvedValue({
      ...baseDb,
      courses: [],
      courseExceptions: [],
      semesters: [],
      weeklyReviews: [],
      sleepRecords: [],
      dietRecords: [],
      waterRecords: [
        {
          id: 'water:2026-03-01',
          date: '2026-03-01',
          amount: 200,
          goal: 2500,
          goalUpdatedAt: '2026-03-01T08:00:00.000Z',
          createdAt: '2026-03-01T00:00:00.000Z',
          updatedAt: '2026-03-01T10:00:00.000Z',
          deletedAt: null,
          intakes: [
            {
              intakeId: 'water:2026-03-01:intake:0:09:00:200',
              time: '09:00',
              amount: 200,
              createdAt: '2026-03-01T09:00:00.000Z',
              updatedAt: '2026-03-01T09:00:00.000Z',
              deletedAt: null,
            },
          ],
        },
      ],
      settings: mergeSettings({
        diet: {
          dailyWaterGoal: 2500,
        },
      }),
    });

    const db = await getDB();

    expect(db.waterRecords[0].id).toBe('water:2026-03-01');
    expect(db.waterRecords[0].intakes[0]?.intakeId).toBe(
      'water:2026-03-01:intake:0:09:00:200',
    );
    expect((window as any).electronAPI.dbUpdate).not.toHaveBeenCalled();
  });

  it('does not rewrite normalized diet records that simply omit optional fields', async () => {
    (window as any).electronAPI.dbRead.mockResolvedValue({
      ...baseDb,
      courses: [],
      courseExceptions: [],
      semesters: [],
      weeklyReviews: [],
      sleepRecords: [],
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
          deletedAt: null,
        },
      ],
      dietFavorites: [
        {
          id: 'favorite-1',
          name: 'Meal',
          icons: [],
          tags: [],
          createdAt: '2026-03-01T12:00:00.000Z',
          updatedAt: '2026-03-01T12:00:00.000Z',
          deletedAt: null,
          lastUsedAt: null,
        },
      ],
      waterRecords: [],
      settings: mergeSettings({}),
    });

    const db = await getDB();

    expect(db.dietRecords[0]).toEqual({
      id: 'diet-1',
      date: '2026-03-01',
      time: '12:00',
      type: 'lunch',
      name: 'Meal',
      tags: [],
      createdAt: '2026-03-01T12:00:00.000Z',
      updatedAt: '2026-03-01T12:00:00.000Z',
      deletedAt: null,
    });
    expect((window as any).electronAPI.dbUpdate).not.toHaveBeenCalled();
  });

  it('fills missing expanded-domain collections in memory without persisting empty arrays', async () => {
    (window as any).electronAPI.dbRead.mockResolvedValue({
      ...baseDb,
      settings: mergeSettings({}),
    });

    const db = await getDB();

    expect(db.courses).toEqual([]);
    expect(db.courseExceptions).toEqual([]);
    expect(db.semesters).toEqual([]);
    expect(db.weeklyReviews).toEqual([]);
    expect(db.sleepRecords).toEqual([]);
    expect(db.dietRecords).toEqual([]);
    expect(db.dietFavorites).toEqual([]);
    expect(db.waterRecords).toEqual([]);
    expect((window as any).electronAPI.dbUpdate).not.toHaveBeenCalled();
  });

  it('keeps read-only snapshots usable when dbUpdate is unavailable', async () => {
    (window as any).electronAPI = {
      dbRead: vi.fn(async () => ({
        ...baseDb,
        waterRecords: [
          {
            date: '2026-03-01',
            amount: 500,
            goal: 2500,
            intakes: [
              { time: '09:00', amount: 200 },
              { time: '10:00', amount: 300 },
            ],
          },
        ],
        settings: mergeSettings({
          diet: {
            dailyWaterGoal: 2500,
          },
        }),
      })),
    };

    const db = await getDB();

    expect(db.waterRecords[0]).toMatchObject({
      id: 'water:2026-03-01',
      goal: 2500,
      amount: 500,
      deletedAt: null,
    });
    expect(db.waterRecords[0]?.intakes).toEqual([
      expect.objectContaining({
        intakeId: expect.any(String),
        time: '09:00',
        amount: 200,
      }),
      expect.objectContaining({
        intakeId: expect.any(String),
        time: '10:00',
        amount: 300,
      }),
    ]);
  });

  it('TASK-04: passes logicalToday and dayStartHour when migrating and syncing project tasks in getDB()', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 4, 11, 2, 0, 0));
    try {
      (window as any).electronAPI.dbRead.mockResolvedValue({
        ...baseDb,
        tasks: [
          {
            id: 'proj-1',
            title: '熬夜项目',
            status: 'todo',
            dateMode: 'progress',
            startDate: '2026-05-11',
            progressConfig: { type: 'count', total: 5, unit: '项', currentCount: 0 },
            createdAt: '2026-05-10T10:00:00.000Z',
            updatedAt: '2026-05-10T10:00:00.000Z',
          },
        ],
        settings: mergeSettings({
          schedule: {
            dayStartHour: 4,
          },
        }),
      });

      const db = await getDB();
      // 物理时间 2026-05-11 02:00、dayStartHour = 4 => 逻辑今天 2026-05-10，startDate 2026-05-11 的项目尚未开始
      expect(db.tasks[0]?.projectMeta?.status).toBe('not_started');
    } finally {
      vi.useRealTimers();
    }
  });
});
