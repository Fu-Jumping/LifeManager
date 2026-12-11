// @vitest-environment node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SqliteStore } from './storage/sqliteStore';

let mockUserDataDir = '';
const mockHandlers = new Map<string, (...args: any[]) => Promise<any>>();
const mockSend = vi.fn();

vi.mock('electron', () => ({
  app: {
    getPath: (name: string) => (name === 'userData' ? mockUserDataDir : mockUserDataDir),
    getVersion: () => '2.3.0',
  },
  BrowserWindow: {
    getAllWindows: () => [
      {
        isDestroyed: () => false,
        webContents: {
          send: mockSend,
        },
      },
    ],
  },
  ipcMain: {
    handle: (channel: string, handler: (...args: any[]) => Promise<any>) => {
      mockHandlers.set(channel, handler);
    },
  },
}));

const cleanupPaths: string[] = [];

const removeTempDirFiles = (dir: string) => {
  if (!dir || !fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      removeTempDirFiles(full);
    } else {
      try {
        fs.unlinkSync(full);
      } catch {
        // Ignore transient locks on Windows
      }
    }
  }
  try {
    fs.rmdirSync(dir);
  } catch {
    // Ignore transient locks on Windows
  }
};

afterEach(() => {
  mockSend.mockReset();
  mockHandlers.clear();
  while (cleanupPaths.length > 0) {
    const dir = cleanupPaths.pop()!;
    removeTempDirFiles(dir);
  }
});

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

  it('swapMainSqliteFile 原子替换主库并广播集合更新，坏库拦截不破坏原库', async () => {
    vi.resetModules();
    const userDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lm-db-swap-user-'));
    const srcDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lm-db-swap-src-'));
    cleanupPaths.push(userDir, srcDir);
    mockUserDataDir = userDir;

    const mod = await import('./db');
    await mod.setupDB();

    // 先写入原库一条标识任务
    const iso = '2026-06-01T10:00:00.000Z';
    await mod.mutateMainDB((draft) => {
      draft.tasks.push({
        id: 'orig-task',
        title: 'Original Task',
        status: 'todo',
        isDailyPlan: false,
        timeSpent: 0,
        createdAt: iso,
        updatedAt: iso,
      } as any);
      return { changedKeys: ['tasks'], result: undefined };
    });

    // 构造一个有效的新 SQLite 备份文件
    const candidateDbPath = path.join(srcDir, 'candidate.db');
    const candidateStore = SqliteStore.open(candidateDbPath);
    candidateStore.data.tasks = [
      {
        id: 'restored-task',
        title: 'Restored Task',
        status: 'completed',
        isDailyPlan: false,
        timeSpent: 25,
        createdAt: iso,
        updatedAt: iso,
      } as any,
    ];
    await candidateStore.write();
    candidateStore.close();

    // 1) 损坏文件必须被校验拦截，原库保持完整
    const corruptDbPath = path.join(srcDir, 'corrupt.db');
    fs.writeFileSync(corruptDbPath, 'not-a-sqlite-file', 'utf8');
    await expect(mod.swapMainSqliteFile(corruptDbPath)).rejects.toThrow();
    expect(mod.getMainDB().data.tasks.map((task) => task.id)).toEqual(['orig-task']);

    // 2) 缺少核心表的空 SQLite 也必须被拦截
    const incompleteDbPath = path.join(srcDir, 'incomplete.db');
    const incompleteDb = new Database(incompleteDbPath);
    incompleteDb.exec('CREATE TABLE random_only (id TEXT PRIMARY KEY);');
    incompleteDb.close();
    await expect(mod.swapMainSqliteFile(incompleteDbPath)).rejects.toThrow('缺少必要数据表');
    expect(mod.getMainDB().data.tasks.map((task) => task.id)).toEqual(['orig-task']);

    // 3) 合法 SQLite 原子替换并广播所有集合键
    mockSend.mockClear();
    await mod.swapMainSqliteFile(candidateDbPath);
    expect(mod.getMainDB().data.tasks.map((task) => task.id)).toEqual(['restored-task']);
    expect(mockSend).toHaveBeenCalledWith('db:updated', expect.objectContaining({ key: 'tasks' }));
    expect(fs.existsSync(path.join(userDir, 'lifemanager.db.swap-prev'))).toBe(false);

    // 4) db:clear-all 产生完整 26 集合键（含 taskOccurrences 与 aiMemoryCards）
    const clearHandler = mockHandlers.get('db:clear-all');
    expect(clearHandler).toBeDefined();
    const cleared = await clearHandler!({}, { keepSettings: false });
    expect(Array.isArray(cleared.taskOccurrences)).toBe(true);
    expect(Array.isArray(cleared.aiMemoryCards)).toBe(true);

    const liveHandle = mod.getMainDB() as unknown as { close?: () => void };
    liveHandle.close?.();
  });
});
