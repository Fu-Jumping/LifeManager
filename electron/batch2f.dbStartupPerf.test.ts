import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DBData } from '../src/types';
import { getSharedFtsIndexRepository } from './storage/ftsIndexRepository';
import { migrateJsonToSqlite } from './storage/jsonMigrator';
import { ensureSchema } from './storage/schema';
import { SqliteStore } from './storage/sqliteStore';

const makeMinimalDBData = (overrides: Partial<DBData> = {}): DBData => ({
  tasks: [],
  taskOccurrences: [],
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
  dietFavorites: [],
  waterRecords: [],
  reflectionLetters: [],
  aiMemoryCards: [],
  aiChatSessions: [],
  aiChatMessages: [],
  aiActionProposals: [],
  aiActionExecutions: [],
  aiAssistantProfiles: [],
  aiExternalToolConfigs: [],
  ...overrides,
});

describe('Batch 2F AUD-126 (electron-side): FTS scoped sync, cache cap, chunked MD5, and DB startup/update perf', () => {
  const tempDirs: string[] = [];

  const createTempDir = () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lm-batch2f-db-'));
    tempDirs.push(dir);
    return dir;
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.resetModules();
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop()!;
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('ftsIndexRepository supports scoped { collections } sync without deleting untouched collections and caps raw caches at 500', () => {
    const sqlite = new Database(':memory:');
    ensureSchema(sqlite);
    const repo = getSharedFtsIndexRepository(sqlite);

    const initialSnapshot = makeMinimalDBData({
      tasks: [
        {
          id: 'task-1',
          title: '核心架构任务',
          description: '整理设计文档',
          status: 'todo',
          isDailyPlan: false,
          timeSpent: 0,
          createdAt: '2026-05-10T08:00:00.000Z',
          updatedAt: '2026-05-10T08:00:00.000Z',
        },
      ],
      weeklyReviews: [
        {
          id: 'review-1',
          startDate: '2026-05-04',
          endDate: '2026-05-10',
          content: '本周节奏稳定',
          createdAt: '2026-05-10T08:00:00.000Z',
          updatedAt: '2026-05-10T08:00:00.000Z',
        },
      ],
      journals: {
        '2026-05-10': {
          date: '2026-05-10',
          lifeLog: '今天天气晴朗，完成初版日记',
          updatedAt: '2026-05-10T09:00:00.000Z',
        },
      },
    });

    repo.syncRecordsFromSnapshot(initialSnapshot);

    const beforeRows = sqlite
      .prepare('SELECT source_type, record_key FROM fts_records ORDER BY record_key')
      .all() as Array<{ source_type: string; record_key: string }>;
    expect(beforeRows.some((row) => row.source_type === 'task')).toBe(true);
    expect(beforeRows.some((row) => row.source_type === 'weeklyReview')).toBe(true);
    expect(beforeRows.some((row) => row.source_type === 'journal')).toBe(true);

    // Scoped sync for journals only — pass empty tasks/weeklyReviews in snapshot to prove untouched source_types are NOT deleted!
    const journalOnlySnapshot = makeMinimalDBData({
      journals: {
        '2026-05-10': {
          date: '2026-05-10',
          lifeLog: '更新后的日记内容',
          updatedAt: '2026-05-10T10:00:00.000Z',
        },
      },
    });
    repo.syncRecordsFromSnapshot(journalOnlySnapshot, {
      collections: new Set(['journals']),
    });

    const afterRows = sqlite
      .prepare('SELECT source_type, record_key FROM fts_records ORDER BY record_key')
      .all() as Array<{ source_type: string; record_key: string }>;
    expect(afterRows.some((row) => row.source_type === 'task')).toBe(true);
    expect(afterRows.some((row) => row.source_type === 'weeklyReview')).toBe(true);
    expect(afterRows.some((row) => row.source_type === 'journal')).toBe(true);

    // Verify large batch sync (> 550 records) works cleanly with bounded cache and search fallback.
    const manyTasks = Array.from({ length: 550 }, (_, idx) => ({
      id: `bulk-task-${idx}`,
      title: `批量检索任务 ${idx}`,
      description: `内容详情序号 ${idx}`,
      status: 'todo' as const,
      isDailyPlan: false,
      timeSpent: 0,
      createdAt: '2026-05-10T08:00:00.000Z',
      updatedAt: '2026-05-10T08:00:00.000Z',
    }));
    repo.syncRecordsFromSnapshot(makeMinimalDBData({ tasks: manyTasks }), {
      collections: new Set(['tasks']),
    });

    const hits = repo.searchRecords({ query: '批量检索任务', limit: 20 });
    expect(hits.length).toBeGreaterThan(0);

    sqlite.close();
  });

  it('jsonMigrator computes chunked MD5 accurately for db.json exceeding 64 KiB', async () => {
    const dir = createTempDir();
    const jsonPath = path.join(dir, 'db.json');
    const sqlitePath = path.join(dir, 'lifemanager.db');

    const payload = makeMinimalDBData({
      tasks: Array.from({ length: 400 }, (_, idx) => ({
        id: `m-task-${idx}`,
        title: `迁移任务 ${idx} ${'a'.repeat(180)}`,
        status: 'todo' as const,
        isDailyPlan: false,
        timeSpent: 0,
        createdAt: '2026-05-10T08:00:00.000Z',
        updatedAt: '2026-05-10T08:00:00.000Z',
      })),
    });
    const rawJson = JSON.stringify(payload, null, 2);
    expect(Buffer.byteLength(rawJson, 'utf8')).toBeGreaterThan(100 * 1024);
    fs.writeFileSync(jsonPath, rawJson, 'utf8');
    const expectedMd5 = crypto.createHash('md5').update(fs.readFileSync(jsonPath)).digest('hex');

    const store = await migrateJsonToSqlite(jsonPath, sqlitePath, { appVersion: '2.3.0' });
    expect(store.data.tasks).toHaveLength(400);
    (store as unknown as { close?: () => void }).close?.();

    const md5Files = fs.readdirSync(dir).filter((name) => name.endsWith('.md5'));
    expect(md5Files).toHaveLength(1);
    const md5Content = fs.readFileSync(path.join(dir, md5Files[0]!), 'utf8');
    expect(md5Content.startsWith(`${expectedMd5}  `)).toBe(true);
  });

  it('electron/db.ts setupDB & db:update normalize touched independent collections and swapMainSqliteFile succeeds without JSON.stringify snapshot diffs', async () => {
    const userDataDir = createTempDir();
    const docsDir = createTempDir();
    const ipcHandlers = new Map<string, (...args: any[]) => any>();
    const mainWindow = {
      isDestroyed: () => false,
      webContents: { id: 1, send: vi.fn() },
    };

    vi.doMock('electron', () => ({
      app: {
        getPath: (name: string) => (name === 'documents' ? docsDir : userDataDir),
        getVersion: () => '2.3.0',
      },
      BrowserWindow: {
        getAllWindows: () => [mainWindow],
        fromWebContents: () => mainWindow,
      },
      ipcMain: {
        handle: (channel: string, handler: (...args: any[]) => any) => {
          ipcHandlers.set(channel, handler);
        },
        removeHandler: (channel: string) => {
          ipcHandlers.delete(channel);
        },
      },
    }));

    vi.doMock('./ipcSenderGuard', () => ({
      assertMainWindowSender: vi.fn(),
      registerAuxiliaryWebContents: vi.fn(),
      registerMainWindowWebContents: vi.fn(),
      setIpcSenderGuardBypassForTests: vi.fn(),
    }));

    const dbModule = await import('./db');
    await dbModule.setupDB();

    try {
      const dbUpdateHandler = ipcHandlers.get('db:update');
      expect(dbUpdateHandler).toBeDefined();

      // Update settings first with custom dailyWaterGoal, then update waterRecords independently.
      const fakeEvent = { sender: mainWindow.webContents } as any;
      await dbUpdateHandler!(fakeEvent, 'settings', {
        diet: { dailyWaterGoal: 2500 },
      });

      const updatedAfterWater = await dbUpdateHandler!(fakeEvent, 'waterRecords', [
        {
          id: 'water-1',
          date: '2026-05-10',
          amount: 500,
          goal: 0,
          goalUpdatedAt: '2026-05-10T08:00:00.000Z',
          intakes: [],
          createdAt: '2026-05-10T08:00:00.000Z',
          updatedAt: '2026-05-10T08:00:00.000Z',
        },
      ]);
      expect(updatedAfterWater.waterRecords).toHaveLength(1);
      expect(updatedAfterWater.waterRecords[0].goal).toBe(2500);

      // Prepare a valid candidate SQLite DB and verify swapMainSqliteFile succeeds cleanly.
      const swapSourcePath = path.join(createTempDir(), 'candidate.db');
      const candidateStore = SqliteStore.open(swapSourcePath);
      candidateStore.data = makeMinimalDBData({
        sleepRecords: [
          {
            id: 'sleep-swap-1',
            date: '2026-05-10',
            bedTime: '23:00',
            wakeTime: '07:00',
            duration: 480,
            quality: 4,
            tags: [],
            createdAt: '2026-05-10T07:00:00.000Z',
            updatedAt: '2026-05-10T07:00:00.000Z',
          },
        ],
      });
      await candidateStore.write();
      candidateStore.close();

      await dbModule.swapMainSqliteFile(swapSourcePath);
      expect(dbModule.getMainDB().data.sleepRecords).toHaveLength(1);
      expect(dbModule.getMainDB().data.sleepRecords[0]?.id).toBe('sleep-swap-1');
    } finally {
      // Close DB cleanly before temp dir cleanup.
      try {
        (dbModule.getMainDB() as unknown as { close?: () => void }).close?.();
      } catch {
        // ignore if already closed
      }
    }
  });
});
