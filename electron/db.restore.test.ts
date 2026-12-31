// @vitest-environment node
import fs from 'node:fs';
import os from 'node:os';
import { pathToFileURL } from 'node:url';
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
          getURL: () => pathToFileURL(path.resolve('dist/index.html')).href,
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

afterEach(async () => {
  try {
    const { resetIpcSenderRegistryForTests } = await import('./ipcSenderGuard');
    resetIpcSenderRegistryForTests();
  } catch {
    // ignore if module wasn't loaded
  }
  vi.restoreAllMocks();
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
    const { registerMainWindowSender } = await import('./ipcSenderGuard');
    const mainSender = { getURL: () => pathToFileURL(path.resolve('dist/index.html')).href, isDestroyed: () => false };
    registerMainWindowSender(mainSender);
    const mainEv = { sender: mainSender, senderFrame: { parent: null } };

    const clearHandler = mockHandlers.get('db:clear-all');
    expect(clearHandler).toBeDefined();
    const cleared = await clearHandler!(mainEv, { keepSettings: false });
    expect(Array.isArray(cleared.taskOccurrences)).toBe(true);
    expect(Array.isArray(cleared.aiMemoryCards)).toBe(true);

    const liveHandle = mod.getMainDB() as unknown as { close?: () => void };
    liveHandle.close?.();
  });

  it('real SQLite db:update UNIQUE constraint failure rolls back in-memory db.data so subsequent saves succeed (STOR-1)', async () => {
    vi.resetModules();
    const userDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lm-db-unique-rollback-'));
    cleanupPaths.push(userDir);
    mockUserDataDir = userDir;

    const mod = await import('./db');
    await mod.setupDB();

    const { registerMainWindowSender } = await import('./ipcSenderGuard');
    const mainSender = { getURL: () => pathToFileURL(path.resolve('dist/index.html')).href, isDestroyed: () => false };
    registerMainWindowSender(mainSender);
    const mainEv = { sender: mainSender, senderFrame: { parent: null } };

    const iso = '2026-12-24T09:00:00.000Z';
    const updateHandler = mockHandlers.get('db:update')!;
    const readHandler = mockHandlers.get('db:read')!;

    await updateHandler(mainEv, 'tasks', [
      {
        id: 'task-valid-1',
        title: '有效任务',
        status: 'todo',
        isDailyPlan: false,
        timeSpent: 0,
        createdAt: iso,
        updatedAt: iso,
      },
    ]);

    // T03-08: Duplicate task id is deduplicated cleanly during live normalization ('B' wins)
    await updateHandler(mainEv, 'tasks', [
      { id: 'dup-task', title: 'A', status: 'todo', isDailyPlan: false, timeSpent: 0, createdAt: iso, updatedAt: iso },
      { id: 'dup-task', title: 'B', status: 'todo', isDailyPlan: false, timeSpent: 0, createdAt: iso, updatedAt: iso },
    ]);
    const afterDedup = await readHandler(mainEv);
    expect(afterDedup.tasks.map((t: { id: string; title: string }) => [t.id, t.title])).toEqual([
      ['dup-task', 'B'],
    ]);

    // Real SQLite db:update write failure (BigInt fails JSON.stringify inside SqliteStore.write)
    // rolls back in-memory db.data so subsequent saves succeed (STOR-1)
    await expect(
      updateHandler(mainEv, 'tasks', [
        {
          id: 'bad-task',
          title: '坏任务',
          status: 'todo',
          isDailyPlan: false,
          timeSpent: 0,
          createdAt: iso,
          updatedAt: iso,
          extraBad: 1n as unknown as string,
        },
      ]),
    ).rejects.toThrow();

    expect((await readHandler(mainEv)).tasks.map((t: { id: string }) => t.id)).toEqual(['dup-task']);

    // Unrelated subsequent save must succeed cleanly instead of failing on poisoned state
    await updateHandler(mainEv, 'journals', {
      '2026-12-24': { date: '2026-12-24', lifeLog: '后续保存成功', updatedAt: iso },
    });
    const afterFollowup = await readHandler(mainEv);
    expect(afterFollowup.tasks.map((t: { id: string }) => t.id)).toEqual(['dup-task']);
    expect(afterFollowup.journals['2026-12-24']?.lifeLog).toBe('后续保存成功');

    // T03-08: Filter non-plain-object elements (null/primitives) across collections and safely clean orphaned task dependents
    const taskCleanupMod = await import('../src/shared/taskCleanup');
    const cleaned = taskCleanupMod.cleanupOrphanedTaskDependentsInCollections({
      remainingTaskIds: new Set(['t1']),
      tasks: [null as unknown as never, 'bad' as unknown as never, { id: 't1', title: 'Keep', status: 'todo', isDailyPlan: false, timeSpent: 0, createdAt: iso, updatedAt: iso }],
      focusLogs: [null as unknown as never, 123 as unknown as never, { id: 'f1', taskId: 'missing-task', date: '2026-12-24', startTime: iso, endTime: iso, duration: 10, tag: '专注' }],
      progressRecords: [null as unknown as never, { id: 'p1', taskId: 't1', date: '2026-12-24', unitType: 'count', delta: 1, createdAt: iso, updatedAt: iso }],
      taskOccurrences: ['oops' as unknown as never, { id: 'o1', taskId: 'missing-task', occurrenceDate: '2026-12-24', statusOverride: 'todo', createdAt: iso, updatedAt: iso }],
      courses: [],
    });
    expect(cleaned.focusLogs.map((l) => l.taskId)).toEqual([undefined]);
    expect(cleaned.taskOccurrences).toEqual([]);
    expect(cleaned.progressRecords.map((p) => p.id)).toEqual(['p1']);

    await expect(
      updateHandler(mainEv, 'progressRecords', [null, 'bad', { id: 'pr-1', taskId: 'dup-task', date: '2026-12-24', content: 'ok', createdAt: iso, updatedAt: iso }]),
    ).rejects.toThrow(/Invalid collection value/);
    await updateHandler(mainEv, 'progressRecords', [{ id: 'pr-1', taskId: 'dup-task', date: '2026-12-24', content: 'ok', createdAt: iso, updatedAt: iso }, { id: 'pr-1', taskId: 'dup-task', date: '2026-12-24', content: 'ok-2', createdAt: iso, updatedAt: iso }]);
    await updateHandler(mainEv, 'taskOccurrences', [{ id: 'occ-1', taskId: 'dup-task', occurrenceDate: '2026-12-24', statusOverride: 'todo', updatedAt: iso }, { id: 'occ-1', taskId: 'dup-task', occurrenceDate: '2026-12-24', statusOverride: 'done', updatedAt: iso }]);
    await updateHandler(mainEv, 'countdowns', [{ id: 'cd-1', title: 'A', targetDate: '2026-12-31', createdAt: iso, updatedAt: iso }, { id: 'cd-1', title: 'B', targetDate: '2026-12-31', createdAt: iso, updatedAt: iso }]);
    await updateHandler(mainEv, 'dailyStats', [{ date: '2026-12-24', waterMl: 500, updatedAt: iso }]);
    await updateHandler(mainEv, 'reflectionLetters', [{ id: 'rl-1', title: 'L1', content: 'c', createdAt: iso, updatedAt: iso }, { id: 'rl-1', title: 'L2', content: 'c2', createdAt: iso, updatedAt: iso }]);
    const sanitized = await readHandler(mainEv);
    expect(sanitized.progressRecords.map((r: { id: string; content?: string }) => [r.id, r.content])).toEqual([['pr-1', 'ok-2']]);
    expect(sanitized.taskOccurrences.map((r: { id: string; statusOverride?: string }) => [r.id, r.statusOverride])).toEqual([['occ-1', 'done']]);
    expect(sanitized.countdowns.map((r: { id: string; title?: string }) => [r.id, r.title])).toEqual([['cd-1', 'B']]);
    expect(sanitized.dailyStats.map((r: { date: string; waterMl?: number }) => [r.date, r.waterMl])).toEqual([['2026-12-24', 500]]);
    expect(sanitized.reflectionLetters.map((r: { id: string; title?: string }) => [r.id, r.title])).toEqual([['rl-1', 'L2']]);

    const liveHandle = mod.getMainDB() as unknown as { close?: () => void };
    liveHandle.close?.();
  });

  it('swapMainSqliteFile succeeds and runs onSqliteSwapped + broadcasts even when unlinking .swap-prev throws EBUSY (STOR-2)', async () => {
    vi.resetModules();
    const userDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lm-db-swap-ebusy-user-'));
    const srcDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lm-db-swap-ebusy-src-'));
    cleanupPaths.push(userDir, srcDir);
    mockUserDataDir = userDir;

    const mod = await import('./db');
    await mod.setupDB();

    const iso = '2026-12-24T09:00:00.000Z';
    await mod.mutateMainDB((draft) => {
      draft.tasks.push({
        id: 'orig-before-ebusy',
        title: 'Original',
        status: 'todo',
        isDailyPlan: false,
        timeSpent: 0,
        createdAt: iso,
        updatedAt: iso,
      } as any);
      return { changedKeys: ['tasks'], result: undefined };
    });

    const candidateDbPath = path.join(srcDir, 'candidate.db');
    const candidateStore = SqliteStore.open(candidateDbPath);
    candidateStore.data.tasks = [
      {
        id: 'restored-despite-ebusy',
        title: 'Restored',
        status: 'completed',
        isDailyPlan: false,
        timeSpent: 30,
        createdAt: iso,
        updatedAt: iso,
      } as any,
    ];
    await candidateStore.write();
    candidateStore.close();

    const onSqliteSwapped = vi.fn();
    mod.setDbLifecycleHooks({ onSqliteSwapped });
    mockSend.mockClear();

    const prevBackupPath = path.join(userDir, 'lifemanager.db.swap-prev');
    const realUnlinkSync = fs.unlinkSync;
    let swapPrevUnlinkAttempts = 0;
    const unlinkSpy = vi.spyOn(fs, 'unlinkSync').mockImplementation((targetPath) => {
      if (path.resolve(String(targetPath)) === path.resolve(prevBackupPath)) {
        swapPrevUnlinkAttempts += 1;
        throw Object.assign(new Error('EBUSY: resource busy or locked'), { code: 'EBUSY' });
      }
      return realUnlinkSync(targetPath);
    });
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    try {
      await mod.swapMainSqliteFile(candidateDbPath);

      expect(swapPrevUnlinkAttempts).toBeGreaterThanOrEqual(4);
      expect(warnSpy).toHaveBeenCalledWith(
        expect.stringContaining('swap-prev'),
        expect.objectContaining({ code: 'EBUSY' }),
      );
      expect(onSqliteSwapped).toHaveBeenCalledTimes(1);
      expect(mockSend).toHaveBeenCalledWith('db:updated', expect.objectContaining({ key: 'tasks' }));
      expect(mod.getMainSqliteDatabase()?.open).toBe(true);
      expect(mod.getMainDB().data.tasks.map((t) => t.id)).toEqual(['restored-despite-ebusy']);

      // Subsequent write on the newly committed DB works cleanly
      await mod.mutateMainDB((draft) => {
        draft.tasks.push({
          id: 'post-swap-task',
          title: 'After Swap',
          status: 'todo',
          isDailyPlan: false,
          timeSpent: 0,
          createdAt: iso,
          updatedAt: iso,
        } as any);
        return { changedKeys: ['tasks'], result: undefined };
      });
      expect(mod.getMainDB().data.tasks.map((t) => t.id)).toEqual([
        'restored-despite-ebusy',
        'post-swap-task',
      ]);
    } finally {
      unlinkSpy.mockRestore();
      warnSpy.mockRestore();
      const liveHandle = mod.getMainDB() as unknown as { close?: () => void };
      liveHandle.close?.();
    }
  });

  it('swapMainSqliteFile pre-commit renameSync failure reopens original DB cleanly without leaving a closed handle (STOR-2)', async () => {
    vi.resetModules();
    const userDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lm-db-swap-rename-ok-user-'));
    const srcDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lm-db-swap-rename-ok-src-'));
    cleanupPaths.push(userDir, srcDir);
    mockUserDataDir = userDir;

    const mod = await import('./db');
    await mod.setupDB();

    const iso = '2026-12-24T09:00:00.000Z';
    await mod.mutateMainDB((draft) => {
      draft.tasks.push({
        id: 'orig-rename-rollback',
        title: 'Original Kept',
        status: 'todo',
        isDailyPlan: false,
        timeSpent: 0,
        createdAt: iso,
        updatedAt: iso,
      } as any);
      return { changedKeys: ['tasks'], result: undefined };
    });

    const candidateDbPath = path.join(srcDir, 'candidate.db');
    const candidateStore = SqliteStore.open(candidateDbPath);
    candidateStore.data.tasks = [
      {
        id: 'never-committed',
        title: 'Candidate',
        status: 'todo',
        isDailyPlan: false,
        timeSpent: 0,
        createdAt: iso,
        updatedAt: iso,
      } as any,
    ];
    await candidateStore.write();
    candidateStore.close();

    const onSqliteSwapped = vi.fn();
    mod.setDbLifecycleHooks({ onSqliteSwapped });
    mockSend.mockClear();

    const sqlitePath = path.join(userDir, 'lifemanager.db');
    const realRenameSync = fs.renameSync;
    const renameSpy = vi.spyOn(fs, 'renameSync').mockImplementation((oldPath, newPath) => {
      if (path.resolve(String(oldPath)) === path.resolve(sqlitePath)) {
        throw Object.assign(new Error('EACCES: rename denied'), { code: 'EACCES' });
      }
      return realRenameSync(oldPath, newPath);
    });

    try {
      await expect(mod.swapMainSqliteFile(candidateDbPath)).rejects.toThrow(/EACCES: rename denied/);

      expect(onSqliteSwapped).not.toHaveBeenCalled();
      expect(mockSend).not.toHaveBeenCalled();
      expect(mod.getMainSqliteDatabase()?.open).toBe(true);
      expect(mod.getMainDB().data.tasks.map((t) => t.id)).toEqual(['orig-rename-rollback']);

      // Reopened DB handle is healthy for subsequent writes
      await mod.mutateMainDB((draft) => {
        draft.tasks.push({
          id: 'still-writable-after-rollback',
          title: 'Still Writable',
          status: 'todo',
          isDailyPlan: false,
          timeSpent: 0,
          createdAt: iso,
          updatedAt: iso,
        } as any);
        return { changedKeys: ['tasks'], result: undefined };
      });
      expect(mod.getMainDB().data.tasks.map((t) => t.id)).toEqual([
        'orig-rename-rollback',
        'still-writable-after-rollback',
      ]);
    } finally {
      renameSpy.mockRestore();
      const liveHandle = mod.getMainDB() as unknown as { close?: () => void };
      liveHandle.close?.();
    }
  });

  it('swapMainSqliteFile clears db to null instead of leaving a closed SqliteStore when both renameSync and rollback reopen fail (STOR-2)', async () => {
    vi.resetModules();
    const userDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lm-db-swap-reopen-fail-user-'));
    const srcDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lm-db-swap-reopen-fail-src-'));
    cleanupPaths.push(userDir, srcDir);
    mockUserDataDir = userDir;

    const { SqliteStore: FreshSqliteStore } = await import('./storage/sqliteStore');
    const mod = await import('./db');
    await mod.setupDB();

    const iso = '2026-12-24T09:00:00.000Z';
    const candidateDbPath = path.join(srcDir, 'candidate.db');
    const candidateStore = FreshSqliteStore.open(candidateDbPath);
    candidateStore.data.tasks = [
      {
        id: 'candidate-task',
        title: 'Candidate',
        status: 'todo',
        isDailyPlan: false,
        timeSpent: 0,
        createdAt: iso,
        updatedAt: iso,
      } as any,
    ];
    await candidateStore.write();
    candidateStore.close();

    const sqlitePath = path.join(userDir, 'lifemanager.db');
    const realRenameSync = fs.renameSync;
    const renameSpy = vi.spyOn(fs, 'renameSync').mockImplementation((oldPath, newPath) => {
      if (path.resolve(String(oldPath)) === path.resolve(sqlitePath)) {
        throw Object.assign(new Error('EPERM: rename blocked'), { code: 'EPERM' });
      }
      return realRenameSync(oldPath, newPath);
    });
    const openSpy = vi.spyOn(FreshSqliteStore, 'open').mockImplementation(() => {
      throw Object.assign(new Error('SQLITE_BUSY: cannot reopen original db'), { code: 'SQLITE_BUSY' });
    });
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    try {
      await expect(mod.swapMainSqliteFile(candidateDbPath)).rejects.toThrow(
        /切换数据库失败.*EPERM: rename blocked.*恢复原数据库失败.*SQLITE_BUSY: cannot reopen original db/,
      );

      // Must NOT leave a closed SqliteStore handle in db (which would throw "SqliteStore is closed")
      expect(mod.getMainSqliteDatabase()).toBeNull();
      expect(() => mod.getMainDB()).toThrow('Database has not been initialized');
    } finally {
      renameSpy.mockRestore();
      openSpy.mockRestore();
      errorSpy.mockRestore();
    }
  });

  it('swapMainSqliteFile closes nextStore before unlinking failed candidate when pre-commit normalization write fails (STOR-2)', async () => {
    vi.resetModules();
    const userDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lm-db-swap-write-fail-user-'));
    const srcDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lm-db-swap-write-fail-src-'));
    cleanupPaths.push(userDir, srcDir);
    mockUserDataDir = userDir;

    const { SqliteStore: FreshSqliteStore } = await import('./storage/sqliteStore');
    const mod = await import('./db');
    await mod.setupDB();

    const iso = '2026-12-24T09:00:00.000Z';
    await mod.mutateMainDB((draft) => {
      draft.tasks.push({
        id: 'orig-before-norm-fail',
        title: 'Original',
        status: 'todo',
        isDailyPlan: false,
        timeSpent: 0,
        createdAt: iso,
        updatedAt: iso,
      } as any);
      return { changedKeys: ['tasks'], result: undefined };
    });

    // Candidate has unnormalized task (missing dateMode & quadrant) so swapMainSqliteFile calls nextStore.write()
    const candidateDbPath = path.join(srcDir, 'candidate-unnormalized.db');
    const candidateStore = FreshSqliteStore.open(candidateDbPath);
    candidateStore.data.tasks = [
      {
        id: 'unnormalized-candidate',
        title: 'Needs normalization',
        status: 'todo',
        isDailyPlan: false,
        timeSpent: 0,
        createdAt: iso,
        updatedAt: iso,
      } as any,
    ];
    await candidateStore.write();
    candidateStore.close();

    const writeSpy = vi
      .spyOn(FreshSqliteStore.prototype, 'write')
      .mockRejectedValueOnce(new Error('SQLITE_FULL: normalization write failed'));

    try {
      await expect(mod.swapMainSqliteFile(candidateDbPath)).rejects.toThrow(
        /SQLITE_FULL: normalization write failed/,
      );

      expect(fs.existsSync(path.join(userDir, 'lifemanager.db.swap-prev'))).toBe(false);
      expect(mod.getMainSqliteDatabase()?.open).toBe(true);
      expect(mod.getMainDB().data.tasks.map((t) => t.id)).toEqual(['orig-before-norm-fail']);
    } finally {
      writeSpy.mockRestore();
      const liveHandle = mod.getMainDB() as unknown as { close?: () => void };
      liveHandle.close?.();
    }
  });

  it('swapMainSqliteFile rejects SQLite files missing or with invalid meta.schema_version BEFORE closing live DB or touching .swap-prev (STOR-10)', async () => {
    vi.resetModules();
    const userDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lm-db-stor10-user-'));
    const srcDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lm-db-stor10-src-'));
    cleanupPaths.push(userDir, srcDir);
    mockUserDataDir = userDir;

    const { SqliteStore: FreshSqliteStore } = await import('./storage/sqliteStore');
    const { SCHEMA_VERSION } = await import('./storage/schema');
    const mod = await import('./db');
    await mod.setupDB();

    const iso = '2026-12-24T09:00:00.000Z';
    await mod.mutateMainDB((draft) => {
      draft.tasks.push({
        id: 'orig-stor10-task',
        title: 'Live DB Task',
        status: 'todo',
        isDailyPlan: false,
        timeSpent: 0,
        createdAt: iso,
        updatedAt: iso,
      } as any);
      return { changedKeys: ['tasks'], result: undefined };
    });

    const createCandidateWithSchemaMutation = async (
      name: string,
      mutate: (db: Database.Database) => void,
    ): Promise<string> => {
      const candidatePath = path.join(srcDir, `${name}.db`);
      const candidateStore = FreshSqliteStore.open(candidatePath);
      candidateStore.data.tasks = [
        {
          id: `candidate-${name}`,
          title: 'Candidate',
          status: 'todo',
          isDailyPlan: false,
          timeSpent: 0,
          createdAt: iso,
          updatedAt: iso,
        } as any,
      ];
      await candidateStore.write();
      candidateStore.close();

      const rawDb = new Database(candidatePath);
      try {
        mutate(rawDb);
      } finally {
        rawDb.close();
      }
      return candidatePath;
    };

    const missingVersionDb = await createCandidateWithSchemaMutation('missing-ver', (db) => {
      db.prepare(`DELETE FROM meta WHERE key = 'schema_version'`).run();
    });
    const zeroVersionDb = await createCandidateWithSchemaMutation('zero-ver', (db) => {
      db.prepare(`INSERT OR REPLACE INTO meta (key, value) VALUES ('schema_version', '0')`).run();
    });
    const floatVersionDb = await createCandidateWithSchemaMutation('float-ver', (db) => {
      db.prepare(`INSERT OR REPLACE INTO meta (key, value) VALUES ('schema_version', '1.5')`).run();
    });
    const corruptJsonVersionDb = await createCandidateWithSchemaMutation('corrupt-json-ver', (db) => {
      db.prepare(`INSERT OR REPLACE INTO meta (key, value) VALUES ('schema_version', 'not-json')`).run();
    });
    const futureVersionDb = await createCandidateWithSchemaMutation('future-ver', (db) => {
      db.prepare(`INSERT OR REPLACE INTO meta (key, value) VALUES ('schema_version', ?)`).run(
        String(SCHEMA_VERSION + 1),
      );
    });

    const onSqliteSwapped = vi.fn();
    mod.setDbLifecycleHooks({ onSqliteSwapped });
    mockSend.mockClear();

    const liveHandle = mod.getMainDB() as unknown as { close: () => void };
    const closeSpy = vi.spyOn(liveHandle, 'close');
    const renameSpy = vi.spyOn(fs, 'renameSync');

    try {
      await expect(mod.swapMainSqliteFile(missingVersionDb)).rejects.toThrow(/meta\.schema_version/);
      await expect(mod.swapMainSqliteFile(zeroVersionDb)).rejects.toThrow(/meta\.schema_version/);
      await expect(mod.swapMainSqliteFile(floatVersionDb)).rejects.toThrow(/meta\.schema_version/);
      await expect(mod.swapMainSqliteFile(corruptJsonVersionDb)).rejects.toThrow(/meta\.schema_version/);
      await expect(mod.swapMainSqliteFile(futureVersionDb)).rejects.toThrow(/高于当前应用支持版本/);

      // Must reject BEFORE closing live DB or touching .swap-prev
      expect(closeSpy).not.toHaveBeenCalled();
      expect(renameSpy).not.toHaveBeenCalled();
      expect(onSqliteSwapped).not.toHaveBeenCalled();
      expect(mockSend).not.toHaveBeenCalled();
      expect(fs.existsSync(path.join(userDir, 'lifemanager.db.swap-prev'))).toBe(false);
      expect(mod.getMainSqliteDatabase()?.open).toBe(true);
      expect(mod.getMainDB().data.tasks.map((t) => t.id)).toEqual(['orig-stor10-task']);
    } finally {
      closeSpy.mockRestore();
      renameSpy.mockRestore();
      const currentLive = mod.getMainDB() as unknown as { close?: () => void };
      currentLive.close?.();
    }
  });

  it('T03-03: setupDB syncs fts_records after startup normalization and expired-trash purge', async () => {
    vi.resetModules();
    const userDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lm-db-t0303-fts-'));
    cleanupPaths.push(userDir);
    mockUserDataDir = userDir;

    const sqlitePath = path.join(userDir, 'lifemanager.db');
    const seed = SqliteStore.open(sqlitePath);
    const oldDeletedAt = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000).toISOString();
    const activeIso = '2026-12-25T08:00:00.000Z';
    seed.data.tasks = [
      {
        id: 't0303-active',
        title: '启动保留任务检索',
        status: 'todo',
        isDailyPlan: false,
        timeSpent: 0,
        createdAt: activeIso,
        updatedAt: activeIso,
        deletedAt: null,
      },
      {
        id: 't0303-expired',
        title: '过期应移除检索任务',
        status: 'todo',
        isDailyPlan: false,
        timeSpent: 0,
        createdAt: activeIso,
        updatedAt: activeIso,
        deletedAt: oldDeletedAt,
      },
    ];
    seed.data.journals = {
      '2026-12-25': {
        date: '2026-12-25',
        lifeLog: '启动同步全文索引日记',
        updatedAt: activeIso,
      },
    };
    await seed.write();
    // Seed a stale FTS row for the expired task to ensure setupDB purge removes it
    const { getSharedFtsIndexRepository } = await import('./storage/ftsIndexRepository');
    getSharedFtsIndexRepository(seed.getDatabase()).syncRecordsFromSnapshot({
      ...seed.data,
      tasks: seed.data.tasks.map((t) => ({ ...t, deletedAt: null })),
    });
    seed.close();

    const mod = await import('./db');
    await mod.setupDB();

    const liveSqlite = mod.getMainSqliteDatabase()!;
    const ftsKeys = (
      liveSqlite.prepare('SELECT record_key FROM "fts_records" ORDER BY record_key').all() as Array<{
        record_key: string;
      }>
    ).map((r) => r.record_key);

    expect(ftsKeys).toContain('task:t0303-active');
    expect(ftsKeys).toContain('journal:2026-12-25');
    expect(ftsKeys).not.toContain('task:t0303-expired');

    const currentLive = mod.getMainDB() as unknown as { close?: () => void };
    currentLive.close?.();
  });

  it('swapMainSqliteFile restores previous legacy JSON db handle when pre-commit normalization write fails', async () => {
    vi.resetModules();
    const userDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lm-db-swap-legacy-rollback-user-'));
    const srcDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lm-db-swap-legacy-rollback-src-'));
    cleanupPaths.push(userDir, srcDir);
    mockUserDataDir = userDir;

    const { SqliteStore: FreshSqliteStore } = await import('./storage/sqliteStore');
    const iso = '2026-12-24T09:00:00.000Z';
    const candidateDbPath = path.join(srcDir, 'candidate-legacy-rollback.db');
    const candidateStore = FreshSqliteStore.open(candidateDbPath);
    candidateStore.data.tasks = [
      {
        id: 'candidate-unnormalized-task',
        title: 'Needs normalization write',
        status: 'todo',
        isDailyPlan: false,
        timeSpent: 0,
        createdAt: iso,
        updatedAt: iso,
      } as any,
    ];
    await candidateStore.write();
    candidateStore.close();

    const mod = await import('./db');
    const openSpy = vi.spyOn(FreshSqliteStore, 'open').mockImplementationOnce(() => {
      throw new Error('SQLITE_UNAVAILABLE: force legacy JSON fallback');
    });
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    try {
      await mod.setupDB();
    } finally {
      openSpy.mockRestore();
    }

    expect(mod.getMainSqliteDatabase()).toBeNull();
    await mod.mutateMainDB((draft) => {
      draft.tasks.push({
        id: 'legacy-orig-task',
        title: 'Legacy Original',
        status: 'todo',
        isDailyPlan: false,
        timeSpent: 0,
        createdAt: iso,
        updatedAt: iso,
      } as any);
      return { changedKeys: ['tasks'], result: undefined };
    });

    const writeSpy = vi
      .spyOn(FreshSqliteStore.prototype, 'write')
      .mockRejectedValueOnce(new Error('SQLITE_FULL: normalization write failed'));

    try {
      await expect(mod.swapMainSqliteFile(candidateDbPath)).rejects.toThrow(
        /SQLITE_FULL: normalization write failed/,
      );

      expect(mod.getMainSqliteDatabase()).toBeNull();
      expect(mod.getMainDB().data.tasks.map((t) => t.id)).toEqual(['legacy-orig-task']);
      expect(fs.existsSync(path.join(userDir, 'lifemanager.db'))).toBe(false);
    } finally {
      writeSpy.mockRestore();
      errorSpy.mockRestore();
    }
  });
});
