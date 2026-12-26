import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mergeSettings, mergeSettingsPatch } from '../shared/settings';
import { createSettingsCommands } from '../commands/settings';
import { DB_UPDATED_EVENT } from './dbEvents';
import { clearAllData, getDB } from './db';
import { resetRawDbSnapshotForTests } from './dbSnapshot';
import { enqueueCollectionOp } from '../utils/commandQueue';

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
    expect((window as any).electronAPI.dbWrite).toHaveBeenCalledTimes(1);
    expect((window as any).electronAPI.dbWrite).toHaveBeenCalledWith(
      expect.objectContaining({
        courses: expect.any(Array),
        courseExceptions: expect.any(Array),
        semesters: expect.any(Array),
        weeklyReviews: expect.any(Array),
        sleepRecords: expect.any(Array),
        dietRecords: expect.any(Array),
        waterRecords: expect.any(Array),
      }),
      { conflictMode: 'reject' },
    );
    expect((window as any).electronAPI.dbUpdate).not.toHaveBeenCalled();
  });

  it('AUD-086: falls back to sequential dbUpdate when dbWrite is unavailable and degrades gracefully on backup/lease lock', async () => {
    delete (window as any).electronAPI.dbWrite;
    (window as any).electronAPI.dbRead.mockResolvedValue({
      ...baseDb,
      courses: [
        {
          id: 'course-fallback-1',
          name: 'Physics',
          color: '#1677ff',
          schedule: [],
          semesterId: 'sem-1',
          createdAt: '2026-03-01T08:00:00.000Z',
        },
      ],
      waterRecords: [
        {
          date: '2026-03-01',
          amount: 200,
          goal: 2000,
          intakes: [{ time: '09:00', amount: 200 }],
        },
      ],
      settings: mergeSettings({}),
    });

    const dbFallback = await getDB();
    expect(dbFallback.courses[0]?.deletedAt).toBeNull();
    expect((window as any).electronAPI.dbUpdate).toHaveBeenCalledWith('courses', expect.any(Array));
    expect((window as any).electronAPI.dbUpdate).toHaveBeenCalledWith('waterRecords', expect.any(Array));

    // When dbWrite rejects with EXTERNAL_WRITE_LEASE_ACTIVE or backup lock, getDB resolves normalized snapshot without throwing
    resetRawDbSnapshotForTests();
    (window as any).electronAPI.dbWrite = vi.fn().mockRejectedValue(
      Object.assign(new Error('正在执行备份或恢复操作，请稍后再试'), { code: 'EXTERNAL_WRITE_LEASE_ACTIVE' }),
    );
    const dbBlocked = await getDB();
    expect(dbBlocked.courses[0]?.deletedAt).toBeNull();
    expect(dbBlocked.waterRecords[0]?.id).toBe('water:2026-03-01');
  });

  it('AUD-086: clearAllData({ keepSettings: false }) dispatches settings: undefined via lifemanager:db-updated', async () => {
    (window as any).electronAPI.dbClearAll = vi.fn(async () => ({
      tasks: [],
      habits: [],
      habitRecords: [],
      focusLogs: [],
      countdowns: [],
      journals: {},
      dailyStats: [],
    }));

    const events: Array<{ key: string; value: unknown }> = [];
    const listener = (event: Event) => {
      events.push((event as CustomEvent).detail);
    };
    window.addEventListener(DB_UPDATED_EVENT, listener);
    try {
      await clearAllData({ keepSettings: false });
      expect(events).toContainEqual({ key: 'settings', value: undefined });
    } finally {
      window.removeEventListener(DB_UPDATED_EVENT, listener);
    }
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

  it('STOR-3: getDB() project migration re-reads fresh tasks inside lock and does not overwrite concurrent edits committed while awaiting', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 4, 11, 10, 0, 0));
    try {
      const initialTasks = [
        {
          id: 'proj-1',
          title: '旧项目',
          status: 'todo',
          dateMode: 'progress',
          startDate: '2026-05-10',
          progressConfig: { type: 'count', total: 5, unit: '项', currentCount: 0 },
          createdAt: '2026-05-10T08:00:00.000Z',
          updatedAt: '2026-05-10T08:00:00.000Z',
        },
        {
          id: 'task-a',
          title: '普通任务',
          status: 'todo',
          timeSpent: 0,
          createdAt: '2026-05-10T08:00:00.000Z',
          updatedAt: '2026-05-10T08:00:00.000Z',
        },
      ];

      let liveDb: any = {
        ...baseDb,
        tasks: structuredClone(initialTasks),
        settings: mergeSettings({}),
      };

      let releaseInitialRead!: (snapshot: any) => void;
      const initialReadPromise = new Promise((resolve) => {
        releaseInitialRead = resolve;
      });
      let readCallCount = 0;

      (window as any).electronAPI.dbRead = vi.fn(() => {
        readCallCount += 1;
        if (readCallCount === 1) {
          return initialReadPromise;
        }
        return Promise.resolve(structuredClone(liveDb));
      });

      (window as any).electronAPI.dbUpdate = vi.fn(async (key: string, value: any) => {
        liveDb = { ...liveDb, [key]: structuredClone(value) };
        return structuredClone(liveDb);
      });

      // 启动 getDB()，此时停留在第一次 dbRead 等待中
      const staleSnapshot = structuredClone(liveDb);
      const getDbPromise = getDB();

      // 在 getDB() 等待期间，并发写入提交了对 task-a 的完成状态与新增 task-b
      await enqueueCollectionOp('tasks', async () => {
        liveDb = {
          ...liveDb,
          tasks: [
            liveDb.tasks[0],
            { ...liveDb.tasks[1], status: 'completed', timeSpent: 30, updatedAt: '2026-05-11T09:30:00.000Z' },
            {
              id: 'task-b',
              title: '并发新增任务',
              status: 'todo',
              createdAt: '2026-05-11T09:31:00.000Z',
              updatedAt: '2026-05-11T09:31:00.000Z',
            },
          ],
        };
      });

      // 放行旧快照给 getDB()
      releaseInitialRead(staleSnapshot);

      const result = await getDbPromise;

      // proj-1 完成迁移，且并发修改的 task-a 与新增的 task-b 完好无损
      expect(liveDb.tasks.find((t: any) => t.id === 'proj-1')?.projectMeta?.status).toBe('in_progress');
      expect(liveDb.tasks.find((t: any) => t.id === 'task-a')).toMatchObject({
        status: 'completed',
        timeSpent: 30,
      });
      expect(liveDb.tasks.find((t: any) => t.id === 'task-b')?.title).toBe('并发新增任务');
      expect(result.tasks.find((t: any) => t.id === 'task-a')?.status).toBe('completed');
      expect(result.tasks.find((t: any) => t.id === 'task-b')?.title).toBe('并发新增任务');
    } finally {
      vi.useRealTimers();
    }
  });

  it('STOR-3: getDB() expanded backfill skips stale write if concurrent edit already normalized the collection', async () => {
    const staleCourse = {
      id: 'course-1',
      name: 'Old Name',
      color: '#1677ff',
      schedule: [],
      semesterId: 'sem-1',
      createdAt: '2026-03-01T08:00:00.000Z',
    };
    let liveDb: any = {
      ...baseDb,
      courses: [staleCourse],
      courseExceptions: [],
      semesters: [],
      weeklyReviews: [],
      sleepRecords: [],
      dietRecords: [],
      dietFavorites: [],
      waterRecords: [],
      settings: mergeSettings({}),
    };

    let releaseFirstRead!: (snapshot: any) => void;
    const firstReadPromise = new Promise((resolve) => {
      releaseFirstRead = resolve;
    });
    let calls = 0;

    (window as any).electronAPI.dbRead = vi.fn(() => {
      calls += 1;
      if (calls === 1) {
        return firstReadPromise;
      }
      return Promise.resolve(structuredClone(liveDb));
    });
    (window as any).electronAPI.dbUpdate = vi.fn(async (key: string, value: any) => {
      liveDb = { ...liveDb, [key]: structuredClone(value) };
      return structuredClone(liveDb);
    });
    (window as any).electronAPI.dbWrite = vi.fn(async (patch: Record<string, any>) => {
      liveDb = { ...liveDb, ...structuredClone(patch) };
      return structuredClone(liveDb);
    });

    const staleSnapshot = structuredClone(liveDb);
    const getDbPromise = getDB();

    // 并发操作已将 courses 更新并规范化
    liveDb = {
      ...liveDb,
      courses: [
        {
          ...staleCourse,
          name: 'Updated Name',
          updatedAt: '2026-03-02T09:00:00.000Z',
          deletedAt: null,
        },
      ],
    };

    releaseFirstRead(staleSnapshot);
    const result = await getDbPromise;

    expect((window as any).electronAPI.dbUpdate).not.toHaveBeenCalled();
    expect(liveDb.courses[0].name).toBe('Updated Name');
    expect(result.courses[0].name).toBe('Updated Name');
  });

  it('STOR-3: getDB() recurring legacy migration re-reads under multi-collection lock and preserves concurrent task and occurrence edits', async () => {
    let liveDb: any = {
      ...baseDb,
      tasks: [
        {
          id: 'rec-1',
          title: '每日阅读',
          status: 'todo',
          dateMode: 'recurring',
          startDate: '2026-05-01',
          recurringRule: { frequency: 'daily', interval: 1 },
          createdAt: '2026-05-01T08:00:00.000Z',
          updatedAt: '2026-05-01T08:00:00.000Z',
        },
        {
          id: 'legacy-child-1',
          parentTaskId: 'rec-1',
          title: '每日阅读',
          status: 'completed',
          startDate: '2026-05-02',
          planDate: '2026-05-02',
          createdAt: '2026-05-02T08:00:00.000Z',
          updatedAt: '2026-05-02T09:00:00.000Z',
        },
      ],
      taskOccurrences: [],
      settings: mergeSettings({}),
    };

    let releaseFirstRead!: (snapshot: any) => void;
    const firstReadPromise = new Promise((resolve) => {
      releaseFirstRead = resolve;
    });
    let calls = 0;

    (window as any).electronAPI.dbRead = vi.fn(() => {
      calls += 1;
      if (calls === 1) {
        return firstReadPromise;
      }
      return Promise.resolve(structuredClone(liveDb));
    });
    (window as any).electronAPI.dbUpdate = vi.fn(async (key: string, value: any) => {
      liveDb = { ...liveDb, [key]: structuredClone(value) };
      return structuredClone(liveDb);
    });
    (window as any).electronAPI.dbWrite = vi.fn(async (patch: Record<string, any>) => {
      liveDb = { ...liveDb, ...structuredClone(patch) };
      return structuredClone(liveDb);
    });

    const staleSnapshot = structuredClone(liveDb);
    const getDbPromise = getDB();

    // 在 getDB() 等待期间，并发新增了一个独立任务与另一条日程实例覆写
    liveDb = {
      ...liveDb,
      tasks: [
        ...liveDb.tasks,
        {
          id: 'concurrent-task',
          title: '并发任务',
          status: 'todo',
          createdAt: '2026-05-03T08:00:00.000Z',
          updatedAt: '2026-05-03T08:00:00.000Z',
        },
      ],
      taskOccurrences: [
        {
          id: 'rec-1:2026-05-03',
          taskId: 'rec-1',
          occurrenceDate: '2026-05-03',
          statusOverride: 'skipped',
          createdAt: '2026-05-03T08:00:00.000Z',
          updatedAt: '2026-05-03T08:00:00.000Z',
        },
      ],
    };

    releaseFirstRead(staleSnapshot);
    const result = await getDbPromise;

    expect(liveDb.tasks.map((t: any) => t.id)).toEqual(['rec-1', 'concurrent-task']);
    expect(liveDb.taskOccurrences.map((o: any) => o.id)).toEqual([
      'rec-1:2026-05-02',
      'rec-1:2026-05-03',
    ]);
    expect(result.tasks.map((t: any) => t.id)).toEqual(['rec-1', 'concurrent-task']);
    expect(result.taskOccurrences?.map((o: any) => o.id)).toEqual([
      'rec-1:2026-05-02',
      'rec-1:2026-05-03',
    ]);
  });

  it('STOR-3: getDB() exportPath normalization sends a minimal patch without clobbering concurrent uiZoomFactor', async () => {
    let liveDb: any = {
      ...baseDb,
      settings: mergeSettings({
        general: { exportPath: '  D:\\Exports\\sub\\  ' },
        interface: { uiZoomFactor: 1.1, colorModePref: 'light' },
      }),
    };

    let releaseFirstRead!: (snapshot: any) => void;
    const firstReadPromise = new Promise((resolve) => {
      releaseFirstRead = resolve;
    });
    let calls = 0;

    (window as any).electronAPI.dbRead = vi.fn(() => {
      calls += 1;
      if (calls === 1) {
        return firstReadPromise;
      }
      return Promise.resolve(structuredClone(liveDb));
    });
    (window as any).electronAPI.dbUpdate = vi.fn(async (key: string, value: any) => {
      if (key === 'settings') {
        // 模拟主进程在 dbRead -> dbUpdate 窗口内并发修改了 uiZoomFactor 与深色模式
        liveDb = {
          ...liveDb,
          settings: mergeSettingsPatch(
            mergeSettingsPatch(liveDb.settings, {
              interface: { uiZoomFactor: 1.35, colorModePref: 'dark' },
            }),
            value,
          ),
        };
      } else {
        liveDb = { ...liveDb, [key]: structuredClone(value) };
      }
      return structuredClone(liveDb);
    });

    const dispatchedSettings: any[] = [];
    const listener = (event: Event) => {
      const detail = (event as CustomEvent).detail;
      if (detail?.key === 'settings') {
        dispatchedSettings.push(detail.value);
      }
    };
    window.addEventListener(DB_UPDATED_EVENT, listener);

    try {
      const staleSnapshot = structuredClone(liveDb);
      const getDbPromise = getDB();
      releaseFirstRead(staleSnapshot);
      const result = await getDbPromise;

      expect((window as any).electronAPI.dbUpdate).toHaveBeenCalledWith('settings', {
        general: { exportPath: 'D:\\Exports\\sub' },
      });
      expect(liveDb.settings.general.exportPath).toBe('D:\\Exports\\sub');
      expect(liveDb.settings.interface.uiZoomFactor).toBe(1.35);
      expect(liveDb.settings.interface.colorModePref).toBe('dark');
      expect(result.settings?.interface.uiZoomFactor).toBe(1.35);
      expect(dispatchedSettings.at(-1)?.interface?.uiZoomFactor).toBe(1.35);
    } finally {
      window.removeEventListener(DB_UPDATED_EVENT, listener);
    }
  });

  it('STOR-3: concurrent settings updates (renderer patch/full save + background uiZoomFactor/appearance change) do not clobber each other', async () => {
    let liveDb: any = {
      ...baseDb,
      settings: mergeSettings({
        general: { username: 'Alice', theme: 'emerald' },
        schedule: { dayStartHour: 0 },
        interface: { uiZoomFactor: 1.1, colorModePref: 'light', closeAction: 'ask' },
      }),
    };

    let injectedBackgroundZoom = false;

    (window as any).electronAPI.dbRead = vi.fn(async () => structuredClone(liveDb));
    (window as any).electronAPI.dbUpdate = vi.fn(async (key: string, value: any) => {
      if (key === 'settings') {
        // 首次写入前模拟主进程后台缩放防抖与外观变更已落盘（跨进程竞态窗口）
        if (!injectedBackgroundZoom) {
          injectedBackgroundZoom = true;
          liveDb = {
            ...liveDb,
            settings: mergeSettingsPatch(liveDb.settings, {
              interface: { uiZoomFactor: 1.3, colorModePref: 'dark', closeAction: 'tray' },
            }),
          };
        }
        liveDb = {
          ...liveDb,
          settings: mergeSettingsPatch(liveDb.settings, value),
        };
      } else {
        liveDb = { ...liveDb, [key]: structuredClone(value) };
      }
      return structuredClone(liveDb);
    });

    const settingsCommands = createSettingsCommands();

    // 1) 渲染层并发执行用户设置与设备设置更新，同时主进程后台修改了 uiZoomFactor/colorModePref/closeAction
    const [userRes, deviceRes] = await Promise.all([
      settingsCommands.updateUserSettings({ schedule: { dayStartHour: 4 } }),
      settingsCommands.updateDeviceSettings({ general: { exportPath: 'E:\\ExportDir' } }),
    ]);

    expect(userRes.settings.schedule.dayStartHour).toBe(4);
    expect(userRes.settings.interface.uiZoomFactor).toBe(1.3);
    expect(deviceRes.settings.general.exportPath).toBe('E:\\ExportDir');
    expect(liveDb.settings.schedule.dayStartHour).toBe(4);
    expect(liveDb.settings.general.exportPath).toBe('E:\\ExportDir');
    expect(liveDb.settings.interface.uiZoomFactor).toBe(1.3);
    expect(liveDb.settings.interface.colorModePref).toBe('dark');
    expect(liveDb.settings.interface.closeAction).toBe('tray');

    // 2) 全量表单保存（仅修改 username，其余字段与当前值相同）期间，主进程再并发调整 uiZoomFactor 到 1.45
    const formPayload = structuredClone(liveDb.settings);
    formPayload.general.username = 'Bob';

    (window as any).electronAPI.dbUpdate = vi.fn(async (key: string, value: any) => {
      if (key === 'settings') {
        liveDb = {
          ...liveDb,
          settings: mergeSettingsPatch(
            mergeSettingsPatch(liveDb.settings, {
              interface: { uiZoomFactor: 1.45 },
            }),
            value,
          ),
        };
      }
      return structuredClone(liveDb);
    });

    const fullSaveRes = await settingsCommands.saveSettings(formPayload);

    expect((window as any).electronAPI.dbUpdate).toHaveBeenCalledWith('settings', {
      general: { username: 'Bob' },
    });
    expect(fullSaveRes.settings.general.username).toBe('Bob');
    expect(fullSaveRes.settings.interface.uiZoomFactor).toBe(1.45);
    expect(liveDb.settings.general.username).toBe('Bob');
    expect(liveDb.settings.interface.uiZoomFactor).toBe(1.45);
    expect(liveDb.settings.interface.colorModePref).toBe('dark');
  });
});
