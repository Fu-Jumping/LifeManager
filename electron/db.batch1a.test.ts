// @vitest-environment node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SqliteStore } from './storage/sqliteStore';
import {
  archiveCorruptSqliteFile,
  MIGRATION_META_KEY,
  migrateJsonToSqlite,
} from './storage/jsonMigrator';

let mockUserDataDir = '';
const handlers = new Map<string, (...args: any[]) => Promise<any>>();
const sendMock = vi.fn();
const cancelAllAIRunsMock = vi.fn();
let registeredMainSender: {
  isDestroyed: () => boolean;
  getURL: () => string;
  send: typeof sendMock;
} | null = null;
let registeredPeerSender: {
  isDestroyed: () => boolean;
  getURL: () => string;
  send: typeof sendMock;
} | null = null;

vi.mock('electron', () => ({
  app: {
    getPath: vi.fn((name: string) =>
      name === 'userData' ? mockUserDataDir : path.dirname(mockUserDataDir),
    ),
    getVersion: vi.fn(() => '2.3.0'),
  },
  ipcMain: {
    handle: vi.fn((channel: string, handler: (...args: any[]) => Promise<any>) => {
      handlers.set(channel, handler);
    }),
    removeHandler: vi.fn((channel: string) => {
      handlers.delete(channel);
    }),
  },
  BrowserWindow: {
    getAllWindows: vi.fn(() => [
      {
        isDestroyed: () => false,
        webContents: registeredMainSender ?? {
          isDestroyed: () => false,
          getURL: () => pathToFileURL(path.resolve('dist/index.html')).href,
          send: sendMock,
        },
      },
      {
        isDestroyed: () => false,
        webContents: registeredPeerSender ?? {
          isDestroyed: () => false,
          getURL: () => pathToFileURL(path.resolve('dist/index.html')).href,
          send: sendMock,
        },
      },
    ]),
  },
  default: {},
}));

vi.mock('./ai/runCancellation', () => ({
  cancelAllAIRuns: cancelAllAIRunsMock,
}));

const createTrustedMainEvent = async () => {
  const { registerMainWindowSender, registerAuxiliaryWindowSender } = await import('./ipcSenderGuard');
  const sender = {
    getURL: () => 'http://localhost:5173/',
    isDestroyed: () => false,
    send: sendMock,
  };
  const peer = {
    getURL: () => 'http://localhost:5173/',
    isDestroyed: () => false,
    send: sendMock,
  };
  registeredMainSender = sender;
  registeredPeerSender = peer;
  registerMainWindowSender(sender);
  registerAuxiliaryWindowSender(peer, 'main' as never);
  return { sender, senderFrame: { parent: null } };
};

describe('Batch 1A M2 — SQLite migration safety, sidecar cleanup, validation, concurrency & non-silent warnings', () => {
  const tempDirs: string[] = [];

  const makeTempDir = (prefix: string): string => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
    tempDirs.push(dir);
    return dir;
  };

  let prevDevServerUrl: string | undefined;

  beforeEach(() => {
    prevDevServerUrl = process.env.VITE_DEV_SERVER_URL;
    process.env.VITE_DEV_SERVER_URL = 'http://localhost:5173/';
    vi.resetModules();
    handlers.clear();
    registeredMainSender = null;
    registeredPeerSender = null;
    sendMock.mockClear();
    cancelAllAIRunsMock.mockClear();
  });

  afterEach(async () => {
    try {
      const { resetIpcSenderRegistryForTests } = await import('./ipcSenderGuard');
      resetIpcSenderRegistryForTests();
    } catch {
      // ignore
    }
    if (prevDevServerUrl === undefined) {
      delete process.env.VITE_DEV_SERVER_URL;
    } else {
      process.env.VITE_DEV_SERVER_URL = prevDevServerUrl;
    }
    try {
      const dbMod = await import('./db');
      const liveDb = dbMod.getMainDB() as unknown as { close?: () => void };
      liveDb?.close?.();
    } catch {
      // Ignore if not initialized.
    }
    vi.restoreAllMocks();
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop()!;
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('AUD-006: failed migrateJsonToSqlite cleans .migrating-* temp files and leaves db.json unmasked; 0-byte & orphan empty SQLite DBs archive and recover from db.json', async () => {
    const iso = '2026-12-26T08:00:00.000Z';
    const sampleJson = {
      tasks: [
        {
          id: 'migrated-task-1',
          title: '待迁移任务',
          status: 'todo',
          isDailyPlan: false,
          timeSpent: 0,
          createdAt: iso,
          updatedAt: iso,
        },
      ],
      habits: [],
      journals: {},
    };

    // 1. Mid-migration failure leaves no lifemanager.db and no .migrating-* files
    const failDir = makeTempDir('lm-aud006-fail-');
    const failJsonPath = path.join(failDir, 'db.json');
    const failSqlitePath = path.join(failDir, 'lifemanager.db');
    fs.writeFileSync(failJsonPath, JSON.stringify(sampleJson), 'utf-8');

    const writeSpy = vi
      .spyOn(SqliteStore.prototype, 'write')
      .mockRejectedValueOnce(new Error('Simulated disk full during migration'));
    await expect(migrateJsonToSqlite(failJsonPath, failSqlitePath, { appVersion: '2.3.0' })).rejects.toThrow(
      /Simulated disk full/,
    );
    writeSpy.mockRestore();

    expect(fs.existsSync(failSqlitePath)).toBe(false);
    expect(fs.existsSync(failJsonPath)).toBe(true);
    expect(fs.readdirSync(failDir).some((name) => name.includes('.migrating-'))).toBe(false);

    // 2. Empty orphan SQLite DB (valid schema, 0 rows, no migration_from_json) alongside db.json
    const orphanDir = makeTempDir('lm-aud006-orphan-');
    const orphanJsonPath = path.join(orphanDir, 'db.json');
    const orphanSqlitePath = path.join(orphanDir, 'lifemanager.db');
    fs.writeFileSync(orphanJsonPath, JSON.stringify(sampleJson), 'utf-8');
    const orphanStore = SqliteStore.open(orphanSqlitePath);
    orphanStore.close();

    const migratedStore = await migrateJsonToSqlite(orphanJsonPath, orphanSqlitePath, { appVersion: '2.3.0' });
    expect(migratedStore.data.tasks.map((t) => t.id)).toEqual(['migrated-task-1']);
    (migratedStore as unknown as { close?: () => void }).close?.();
    expect(fs.readdirSync(orphanDir).some((name) => name.includes('.corrupt-'))).toBe(true);

    // 3. setupDB recovers from 0-byte lifemanager.db when db.json exists
    const zeroDir = makeTempDir('lm-aud006-zero-');
    mockUserDataDir = zeroDir;
    fs.writeFileSync(path.join(zeroDir, 'lifemanager.db'), Buffer.alloc(0));
    fs.writeFileSync(path.join(zeroDir, 'db.json'), JSON.stringify(sampleJson), 'utf-8');

    const dbMod = await import('./db');
    await dbMod.setupDB();
    expect(dbMod.getMainDB().data.tasks.map((t) => t.id)).toEqual(['migrated-task-1']);
    expect(fs.readdirSync(zeroDir).some((name) => name.includes('.corrupt-'))).toBe(true);
    expect(dbMod.getMainSqliteDatabase()?.prepare('SELECT value FROM meta WHERE key = ?').get(MIGRATION_META_KEY)).toBeTruthy();
  });

  it('AUD-007: archiveCorruptSqliteFile retries sidecars and throws if a locked sidecar remains on disk', () => {
    const dir = makeTempDir('lm-aud007-sidecar-');
    const sqlitePath = path.join(dir, 'lifemanager.db');
    const walPath = `${sqlitePath}-wal`;
    fs.writeFileSync(sqlitePath, 'corrupt-db');
    fs.writeFileSync(walPath, 'stale-wal');

    const origRename = fs.renameSync;
    const origRm = fs.rmSync;
    const renameSpy = vi.spyOn(fs, 'renameSync').mockImplementation((oldP, newP) => {
      if (path.resolve(String(oldP)) === path.resolve(walPath)) {
        throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' });
      }
      return origRename(oldP, newP);
    });
    const rmSpy = vi.spyOn(fs, 'rmSync').mockImplementation((targetP, opts) => {
      if (path.resolve(String(targetP)) === path.resolve(walPath)) {
        throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' });
      }
      return origRm(targetP, opts);
    });

    try {
      expect(() => archiveCorruptSqliteFile(sqlitePath)).toThrow(/EBUSY|sidecar|wal/i);
      expect(fs.existsSync(walPath)).toBe(true);
    } finally {
      renameSpy.mockRestore();
      rmSpy.mockRestore();
    }
  });

  it('AUD-051: db:write and db:update reject invalid container shapes and arrays with null/non-objects without wiping collections', async () => {
    const dir = makeTempDir('lm-aud051-');
    mockUserDataDir = dir;
    const dbMod = await import('./db');
    await dbMod.setupDB();
    const mainEvent = await createTrustedMainEvent();

    const iso = '2026-12-26T09:00:00.000Z';
    const writeHandler = handlers.get('db:write')!;
    const updateHandler = handlers.get('db:update')!;
    const readHandler = handlers.get('db:read')!;

    await updateHandler(mainEvent, 'tasks', [
      {
        id: 'keep-task',
        title: '保留任务',
        status: 'todo',
        isDailyPlan: false,
        timeSpent: 0,
        createdAt: iso,
        updatedAt: iso,
      },
    ]);

    await expect(updateHandler(mainEvent, 'tasks', null)).rejects.toThrow(/Invalid collection value/);
    await expect(updateHandler(mainEvent, 'tasks', [{ id: 'ok' }, null])).rejects.toThrow(/Invalid collection value/);
    await expect(updateHandler(mainEvent, 'journals', ['not-a-map'])).rejects.toThrow(/Invalid collection value/);
    await expect(updateHandler(mainEvent, 'settings', 'bad-settings')).rejects.toThrow(/Invalid collection value/);

    await expect(writeHandler(mainEvent, { tasks: 'bad' })).rejects.toThrow(/Invalid collection value/);
    await expect(writeHandler(mainEvent, { journals: { '2026-12-26': null } })).rejects.toThrow(/Invalid collection value/);
    await expect(writeHandler(mainEvent, null)).rejects.toThrow(/Invalid DB payload/);

    const snapshot = await readHandler({});
    expect(snapshot.tasks.map((t: { id: string }) => t.id)).toEqual(['keep-task']);
  });

  it('AUD-028: merge-by-id preserves equal/missing timestamps, keeps higher dailyStats focusDuration, and rejects settings conflicts', async () => {
    const dir = makeTempDir('lm-aud028-db-');
    mockUserDataDir = dir;
    const dbMod = await import('./db');
    await dbMod.setupDB();
    const mainEvent = await createTrustedMainEvent();

    const iso = '2026-12-26T10:00:00.000Z';
    const writeHandler = handlers.get('db:write')!;
    const updateHandler = handlers.get('db:update')!;
    const getGenerations = handlers.get('db:get-generations')!;

    await writeHandler(
      mainEvent,
      {
        tasks: [
          {
            id: 't1',
            title: '服务器新标题',
            status: 'todo',
            isDailyPlan: false,
            timeSpent: 0,
            createdAt: iso,
            updatedAt: iso,
          },
        ],
        dailyStats: [{ date: '2026-12-26', focusDuration: 90 }],
        settings: { interface: { uiZoomFactor: 1.25 } },
      },
    );

    const genBefore = await getGenerations(mainEvent);
    // Bump tasks, dailyStats, settings generations by doing a newer write
    await updateHandler(mainEvent, 'tasks', [
      {
        id: 't1',
        title: '当前最新标题',
        status: 'todo',
        isDailyPlan: false,
        timeSpent: 0,
        createdAt: iso,
        updatedAt: iso,
      },
    ]);
    await updateHandler(mainEvent, 'dailyStats', [{ date: '2026-12-26', focusDuration: 120 }]);
    await updateHandler(mainEvent, 'settings', { interface: { uiZoomFactor: 1.4 } });

    // Stale merge-by-id write with EQUAL updatedAt must NOT overwrite existing task
    await writeHandler(
      mainEvent,
      {
        tasks: [
          {
            id: 't1',
            title: '过期同时间戳标题',
            status: 'todo',
            isDailyPlan: false,
            timeSpent: 0,
            createdAt: iso,
            updatedAt: iso,
          },
        ],
        dailyStats: [{ date: '2026-12-26', focusDuration: 30 }],
      },
      {
        expectedGenerations: {
          tasks: genBefore.collectionGenerations.tasks,
          dailyStats: genBefore.collectionGenerations.dailyStats,
        },
        conflictMode: 'merge-by-id',
      },
    );

    expect(dbMod.getMainDB().data.tasks[0]?.title).toBe('当前最新标题');
    expect(dbMod.getMainDB().data.dailyStats?.find((d) => d.date === '2026-12-26')?.focusDuration).toBe(120);

    // Stale settings merge-by-id write must throw DB_GENERATION_CONFLICT
    await expect(
      updateHandler(
        mainEvent,
        'settings',
        { interface: { uiZoomFactor: 0.9 } },
        {
          expectedGeneration: genBefore.collectionGenerations.settings,
          conflictMode: 'merge-by-id',
        },
      ),
    ).rejects.toThrow(/并发更新冲突/);

    // Stale journals merge-by-id write must strip dangerous prototype keys while merging valid entries
    const genBeforeJournals = await getGenerations(mainEvent);
    await updateHandler(mainEvent, 'journals', {
      '2026-12-26': {
        date: '2026-12-26',
        lifeLog: '已有日记',
        updatedAt: '2026-12-26T10:00:00.000Z',
      },
    });
    const craftedJournals = JSON.parse(
      '{"__proto__":{"date":"__proto__","lifeLog":"bad","updatedAt":"2026-12-27T00:00:00.000Z"},"constructor":{"date":"constructor","lifeLog":"bad","updatedAt":"2026-12-27T00:00:00.000Z"},"2026-12-27":{"date":"2026-12-27","lifeLog":"新日记","updatedAt":"2026-12-27T00:00:00.000Z"}}',
    );
    await updateHandler(mainEvent, 'journals', craftedJournals, {
      expectedGeneration: genBeforeJournals.collectionGenerations.journals,
      conflictMode: 'merge-by-id',
    });
    expect(Object.keys(dbMod.getMainDB().data.journals).sort()).toEqual(['2026-12-26', '2026-12-27']);
    expect(Object.getPrototypeOf(dbMod.getMainDB().data.journals)).toBe(Object.prototype);
  });

  it('AUD-008: db:replace-all rejects invalid snapshots before destructive hooks, and db:replace-all / db:clear-all run all cleanup hooks & return warnings when v2 cleanup fails', async () => {
    const dir = makeTempDir('lm-aud008-db-');
    mockUserDataDir = dir;
    const dbMod = await import('./db');
    await dbMod.setupDB();
    const mainEvent = await createTrustedMainEvent();

    const prepareForDestructiveChange = vi.fn(async () => {});
    const reconcileJournalMirror = vi.fn(async () => undefined);
    const purgeExternalUndoHistory = vi.fn(async () => {});
    const clearFocusDeferralTray = vi.fn(async () => {});
    const clearManagedMediaDir = vi.fn(async () => {});
    const onDatabaseCleared = vi.fn();

    dbMod.setDbLifecycleHooks({
      prepareForDestructiveChange,
      reconcileJournalMirror,
      purgeExternalUndoHistory,
      clearFocusDeferralTray,
      clearManagedMediaDir,
      onDatabaseCleared,
    });

    const replaceAllHandler = handlers.get('db:replace-all')!;
    const clearAllHandler = handlers.get('db:clear-all')!;

    // Invalid payloads reject BEFORE cancelAllAIRuns / prepareForDestructiveChange
    await expect(replaceAllHandler(mainEvent, null)).rejects.toThrow(/Invalid data format/);
    await expect(replaceAllHandler(mainEvent, { tasks: [] })).rejects.toThrow(/Invalid data format/);
    expect(cancelAllAIRunsMock).not.toHaveBeenCalled();
    expect(prepareForDestructiveChange).not.toHaveBeenCalled();

    // Normal success returns pure DBData without `warnings` key
    const cleanOk = await replaceAllHandler(mainEvent, { tasks: [], habits: [], journals: {} });
    expect('warnings' in cleanOk).toBe(false);
    expect(clearManagedMediaDir).not.toHaveBeenCalled();

    // Force an error inside clearV2Tables using a BEFORE DELETE trigger on agent_committed_idempotency
    const sqliteDb = dbMod.getMainSqliteDatabase() as Database.Database;
    sqliteDb.exec(`
      CREATE TABLE IF NOT EXISTS agent_committed_idempotency (key TEXT PRIMARY KEY);
      INSERT INTO agent_committed_idempotency (key) VALUES ('k1');
      CREATE TRIGGER fail_v2_clear BEFORE DELETE ON agent_committed_idempotency
      BEGIN
        SELECT RAISE(ABORT, 'simulated v2 cleanup failure');
      END;
    `);

    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    reconcileJournalMirror.mockClear();
    purgeExternalUndoHistory.mockClear();
    clearFocusDeferralTray.mockClear();
    onDatabaseCleared.mockClear();
    sendMock.mockClear();

    const warnedReplace = await replaceAllHandler(mainEvent, { tasks: [], habits: [], journals: {} });
    expect(warnedReplace.warnings?.length).toBeGreaterThan(0);
    expect(reconcileJournalMirror).toHaveBeenCalledTimes(1);
    expect(purgeExternalUndoHistory).toHaveBeenCalledTimes(1);
    expect(clearFocusDeferralTray).toHaveBeenCalledTimes(1);
    expect(onDatabaseCleared).toHaveBeenCalledTimes(1);
    expect(sendMock).toHaveBeenCalledWith('db:updated', expect.anything());
    // replace-all must NOT clear managed media dir
    expect(clearManagedMediaDir).not.toHaveBeenCalled();

    // db:clear-all DOES clear managed media dir and surfaces warnings
    const warnedClear = await clearAllHandler(mainEvent, { keepSettings: true });
    expect(warnedClear.warnings?.length).toBeGreaterThan(0);
    expect(clearManagedMediaDir).toHaveBeenCalledTimes(1);
    errorSpy.mockRestore();
  });
});
