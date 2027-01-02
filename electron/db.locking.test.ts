// @vitest-environment node
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { SqliteStore } from './storage/sqliteStore';

const handlers = new Map<string, (...args: any[]) => Promise<any>>();
const browserWindowInstances: any[] = [];
let currentUserData = '';

const ipcMainMock = {
  handle: vi.fn((channel: string, handler: (...args: any[]) => Promise<any>) => {
    handlers.set(channel, handler);
  }),
};

class BrowserWindowMock {
  static getAllWindows = vi.fn(() => browserWindowInstances);
  webContents = {
    send: vi.fn(),
    getURL: vi.fn(() => pathToFileURL(path.resolve('dist/index.html')).href),
    isDestroyed: vi.fn(() => false),
  };
  isDestroyed = vi.fn(() => false);
  constructor() {
    browserWindowInstances.push(this);
  }
}

const createMainSenderEvent = async () => {
  const { registerMainWindowSender } = await import('./ipcSenderGuard');
  const win = browserWindowInstances[0] ?? new BrowserWindowMock();
  registerMainWindowSender(win.webContents);
  return { sender: win.webContents, senderFrame: { parent: null } };
};

const appMock = {
  getPath: vi.fn(() => currentUserData),
  getVersion: vi.fn(() => '2.3.0-test'),
};

vi.mock('electron', () => ({
  app: appMock,
  BrowserWindow: BrowserWindowMock,
  ipcMain: ipcMainMock,
}));

const tempDirs: string[] = [];

const makeTempDir = (prefix = 'lm-db-locking-'): string => {
  const dir = fs.mkdtempSync(path.join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
};

afterAll(() => {
  for (const dir of tempDirs) {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // Ignore transient Windows handle release delays
    }
  }
});

afterEach(async () => {
  try {
    const { resetIpcSenderRegistryForTests } = await import('./ipcSenderGuard');
    resetIpcSenderRegistryForTests();
  } catch {
    // ignore if module wasn't loaded
  }
  vi.restoreAllMocks();
  vi.resetModules();
  vi.doUnmock('./storage/sqliteStore');
  vi.doUnmock('./storage/jsonMigrator');
  handlers.clear();
  browserWindowInstances.length = 0;
  currentUserData = '';
});

describe('SQLite error classification, busy retry, and external write lease guard', () => {
  it('classifies SQLITE_BUSY/LOCKED, SQLITE_CORRUPT/NOTADB, and newer-schema downgrade errors accurately', async () => {
    const {
      SqliteSchemaVersionTooNewError,
      isSqliteBusyOrLockedError,
      isSqliteCorruptError,
      isSqliteSchemaVersionTooNewError,
    } = await import('./storage/sqliteErrors');

    expect(isSqliteBusyOrLockedError(Object.assign(new Error('database is locked'), { code: 'SQLITE_BUSY' }))).toBe(true);
    expect(isSqliteBusyOrLockedError(Object.assign(new Error('table locked'), { code: 'SQLITE_LOCKED' }))).toBe(true);
    expect(isSqliteBusyOrLockedError(new Error('SQLITE_BUSY: database is locked'))).toBe(true);
    expect(isSqliteBusyOrLockedError(new Error('SQLITE_NOTADB: file is not a database'))).toBe(false);

    expect(isSqliteCorruptError(Object.assign(new Error('file is not a database'), { code: 'SQLITE_NOTADB' }))).toBe(true);
    expect(isSqliteCorruptError(Object.assign(new Error('malformed'), { code: 'SQLITE_CORRUPT' }))).toBe(true);
    expect(isSqliteCorruptError(new Error('SQLite schema marker missing: storage tables exist but meta.schema_version is absent'))).toBe(true);
    expect(isSqliteCorruptError(new Error('SQLite schema marker is unreadable: meta.schema_version is not valid JSON'))).toBe(true);
    expect(isSqliteCorruptError(new Error('SQLite schema marker is invalid: meta.schema_version = 0 is not a positive integer'))).toBe(true);
    expect(isSqliteCorruptError(Object.assign(new Error('database is locked'), { code: 'SQLITE_BUSY' }))).toBe(false);

    const tooNewErr = new SqliteSchemaVersionTooNewError(3, 2);
    expect(isSqliteSchemaVersionTooNewError(tooNewErr)).toBe(true);
    expect(isSqliteSchemaVersionTooNewError(new Error('SQLite schema version 9 is newer than supported version 2'))).toBe(true);
    expect(isSqliteCorruptError(tooNewErr)).toBe(false);
    expect(isSqliteBusyOrLockedError(tooNewErr)).toBe(false);
  });

  it('waits out a brief concurrent BEGIN EXCLUSIVE lock via busy_timeout = 5000', async () => {
    const dir = makeTempDir();
    const sqlitePath = path.join(dir, 'lifemanager.db');

    const seed = SqliteStore.open(sqlitePath);
    seed.data.tasks.push({
      id: 'task-locked-1',
      title: 'Before lock',
      status: 'todo',
      isDailyPlan: false,
      timeSpent: 0,
      createdAt: '2026-12-18T00:00:00.000Z',
      updatedAt: '2026-12-18T00:00:00.000Z',
    });
    await seed.write();
    seed.close();

    const lockScript = `
      import Database from 'better-sqlite3';
      const db = new Database(process.env.LOCK_DB_PATH);
      db.exec('BEGIN EXCLUSIVE');
      process.stdout.write('LOCKED\\n');
      setTimeout(() => {
        try { db.exec('COMMIT'); } finally { db.close(); }
      }, 250);
    `;

    const child = spawn(process.execPath, ['--input-type=module', '-e', lockScript], {
      cwd: process.cwd(),
      env: { ...process.env, LOCK_DB_PATH: sqlitePath },
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    const childClosed = new Promise<void>((resolve, reject) => {
      let stderr = '';
      child.stderr.on('data', (chunk) => {
        stderr += String(chunk);
      });
      child.on('error', reject);
      child.on('close', (code) => {
        if (code !== 0) {
          reject(new Error(`Locker child exited with code ${code}: ${stderr}`));
          return;
        }
        resolve();
      });
    });

    await new Promise<void>((resolve, reject) => {
      let stdout = '';
      child.stdout.on('data', (chunk) => {
        stdout += String(chunk);
        if (stdout.includes('LOCKED')) {
          resolve();
        }
      });
      child.on('error', reject);
      child.on('close', (code) => {
        if (!stdout.includes('LOCKED')) {
          reject(new Error(`Locker child exited before locking (code=${code})`));
        }
      });
    });

    const reopened = SqliteStore.open(sqlitePath);
    try {
      expect(reopened.data.tasks.map((task) => task.id)).toEqual(['task-locked-1']);
    } finally {
      reopened.close();
      await childClosed;
    }
  });

  it('openSqliteWithBusyRetry retries 150ms/300ms/600ms on SQLITE_BUSY and succeeds when lock clears', async () => {
    const dir = makeTempDir();
    currentUserData = dir;
    const mod = await import('./db');

    let attempts = 0;
    const fakeStore = { data: {}, write: async () => {} } as unknown as SqliteStore;
    const delays: number[] = [];
    const originalSetTimeout = globalThis.setTimeout;
    vi.spyOn(globalThis, 'setTimeout').mockImplementation(((fn: (...args: any[]) => void, ms?: number) => {
      delays.push(ms ?? 0);
      return originalSetTimeout(fn, 0);
    }) as typeof setTimeout);

    const store = await mod.openSqliteWithBusyRetry(
      path.join(dir, 'lifemanager.db'),
      () => {
        attempts += 1;
        if (attempts <= 3) {
          throw Object.assign(new Error('database is locked'), { code: 'SQLITE_BUSY' });
        }
        return fakeStore;
      },
    );

    expect(store).toBe(fakeStore);
    expect(attempts).toBe(4);
    expect(delays).toEqual([150, 300, 600]);
  });

  it('T03-01: rejects setupDB without archiveCorruptSqliteFile, .corrupt-*, or db.json fallback when SQLITE_BUSY/LOCKED persists', async () => {
    const dir = makeTempDir();
    currentUserData = dir;
    const sqlitePath = path.join(dir, 'lifemanager.db');
    const jsonPath = path.join(dir, 'db.json');

    const seed = SqliteStore.open(sqlitePath);
    seed.data.tasks.push({
      id: 'preserve-me',
      title: 'Must not be archived',
      status: 'todo',
      isDailyPlan: false,
      timeSpent: 0,
      createdAt: '2026-12-18T00:00:00.000Z',
      updatedAt: '2026-12-18T00:00:00.000Z',
    });
    await seed.write();
    seed.close();
    const originalBytes = fs.readFileSync(sqlitePath);

    const busyError = Object.assign(new Error('SQLITE_BUSY: database is locked'), { code: 'SQLITE_BUSY' });
    vi.doMock('./storage/sqliteStore', () => ({
      SqliteStore: {
        open: vi.fn(() => {
          throw busyError;
        }),
      },
    }));
    const archiveSpy = vi.fn();
    vi.doMock('./storage/jsonMigrator', async (importOriginal) => {
      const actual = await importOriginal<typeof import('./storage/jsonMigrator')>();
      return {
        ...actual,
        archiveCorruptSqliteFile: archiveSpy,
      };
    });

    const originalSetTimeout = globalThis.setTimeout;
    vi.spyOn(globalThis, 'setTimeout').mockImplementation(((fn: (...args: any[]) => void) => {
      return originalSetTimeout(fn, 0);
    }) as typeof setTimeout);
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    const mod = await import('./db');
    await expect(mod.setupDB()).rejects.toThrow(/SQLITE_BUSY/);

    const dirFiles = fs.readdirSync(dir);
    expect(archiveSpy).not.toHaveBeenCalled();
    expect(dirFiles.filter((file) => file.includes('corrupt-'))).toEqual([]);
    expect(fs.existsSync(jsonPath)).toBe(false);
    expect(fs.existsSync(sqlitePath)).toBe(true);
    expect(fs.readFileSync(sqlitePath)).toEqual(originalBytes);
    expect(errorSpy.mock.calls.flat().map(String).join('\n')).toContain('refusing to archive or fall back to legacy JSON');
  });

  it('archives truly corrupted SQLite bytes to .corrupt-* and creates a fresh empty database', async () => {
    const dir = makeTempDir();
    currentUserData = dir;
    const sqlitePath = path.join(dir, 'lifemanager.db');
    fs.writeFileSync(sqlitePath, 'corrupted non-sqlite garbage bytes'.repeat(64), 'utf8');

    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const mod = await import('./db');
    await mod.setupDB();

    const corruptFiles = fs.readdirSync(dir).filter((file) => file.includes('lifemanager.db.corrupt-'));
    expect(corruptFiles).toHaveLength(1);
    expect(errorSpy.mock.calls.flat().map(String).join('\n')).toContain('NEW EMPTY');

    const candidate = mod.getMainDB() as unknown as { close?: () => void };
    candidate.close?.();
  });

  it('migrateJsonToSqlite step 1 rethrows SQLITE_BUSY without archiving or deleting existing lifemanager.db', async () => {
    const dir = makeTempDir();
    const jsonPath = path.join(dir, 'db.json');
    const sqlitePath = path.join(dir, 'lifemanager.db');
    fs.writeFileSync(jsonPath, JSON.stringify({ tasks: [], habits: [] }), 'utf8');
    fs.writeFileSync(sqlitePath, 'locked-db-placeholder', 'utf8');

    const busyError = Object.assign(new Error('SQLITE_LOCKED: database table is locked'), { code: 'SQLITE_LOCKED' });
    vi.doMock('./storage/sqliteStore', () => ({
      SqliteStore: {
        open: vi.fn(() => {
          throw busyError;
        }),
      },
    }));

    const { migrateJsonToSqlite } = await import('./storage/jsonMigrator');
    await expect(migrateJsonToSqlite(jsonPath, sqlitePath)).rejects.toThrow(/SQLITE_LOCKED/);

    expect(fs.readdirSync(dir).filter((file) => file.includes('corrupt-'))).toEqual([]);
    expect(fs.existsSync(sqlitePath)).toBe(true);
    expect(fs.readFileSync(sqlitePath, 'utf8')).toBe('locked-db-placeholder');
  });

  it('enforces external write lease guard on renderer write IPC and default mutateMainDB, allowing explicit bypass for trusted bridge', async () => {
    const dir = makeTempDir();
    currentUserData = dir;
    const mod = await import('./db');
    await mod.setupDB();

    const win = new BrowserWindowMock();
    const mainEv = await createMainSenderEvent();
    expect(typeof mod.broadcastAllDBCollections).toBe('function');
    mod.broadcastAllDBCollections(null);
    expect(win.webContents.send).toHaveBeenCalled();
    win.webContents.send.mockClear();

    const blockedChannels: string[] = [];
    mod.setExternalWriteLeaseGuard((channel) => {
      blockedChannels.push(channel);
      throw new Error('外部 AI 正在协同整理记录，当前处于只读观战模式，暂不能保存本地修改。');
    });

    await expect(handlers.get('db:write')!(mainEv, { tasks: [] })).rejects.toThrow(/只读观战模式/);
    await expect(handlers.get('db:update')!(mainEv, 'tasks', [])).rejects.toThrow(/只读观战模式/);
    await expect(handlers.get('db:chat-mutate')!(mainEv, { type: 'delete-session', sessionId: 's1' })).rejects.toThrow(/只读观战模式/);
    await expect(handlers.get('db:replace-all')!(mainEv, { tasks: [], habits: [] })).rejects.toThrow(/只读观战模式/);
    await expect(handlers.get('db:clear-all')!(mainEv, { keepSettings: true })).rejects.toThrow(/只读观战模式/);
    await expect(
      mod.mutateMainDB((draft) => {
        draft.tasks.push({
          id: 'blocked-main-mutated-task',
          title: 'Should be blocked without explicit bypass',
          status: 'todo',
          isDailyPlan: false,
          timeSpent: 0,
          createdAt: '2026-12-18T00:00:00.000Z',
          updatedAt: '2026-12-18T00:00:00.000Z',
        });
        return { changedKeys: ['tasks'], result: 'blocked' };
      }),
    ).rejects.toThrow(/只读观战模式/);
    expect(blockedChannels).toEqual([
      'db:write',
      'db:update',
      'db:chat-mutate',
      'db:replace-all',
      'db:clear-all',
      'db:mutate-main',
    ]);

    // Read IPC and trusted external bridge writes (explicit bypass) must remain unblocked
    expect(handlers.get('db:read')!(mainEv)).toBeTruthy();
    const createdId = await mod.mutateMainDB(
      (draft) => {
        draft.tasks.push({
          id: 'main-mutated-task',
          title: 'External agent write via mutateMainDB',
          status: 'todo',
          isDailyPlan: false,
          timeSpent: 0,
          createdAt: '2026-12-18T00:00:00.000Z',
          updatedAt: '2026-12-18T00:00:00.000Z',
        });
        return { changedKeys: ['tasks'], result: 'main-mutated-task' };
      },
      { channel: 'external-bridge:mutate-db', bypassExternalWriteLeaseGuard: true },
    );
    expect(createdId).toBe('main-mutated-task');

    // Clearing guard restores renderer write IPC
    mod.setExternalWriteLeaseGuard(null);
    const afterClear = await handlers.get('db:update')!(mainEv, 'tasks', []);
    expect(afterClear.tasks).toEqual([]);

    const candidate = mod.getMainDB() as unknown as { close?: () => void };
    candidate.close?.();
  });

  it('validates bridgeContract scope permissions and domain group matching', async () => {
    const { isAllowedByBridgeScope, matchToolDomainGroup } = await import('./external/bridgeContract');

    expect(isAllowedByBridgeScope('R0', 'read')).toBe(true);
    expect(isAllowedByBridgeScope('R1', 'read')).toBe(false);
    expect(isAllowedByBridgeScope('R2', 'read')).toBe(false);
    expect(isAllowedByBridgeScope('R3', 'read')).toBe(false);

    expect(isAllowedByBridgeScope('R0', 'write_r1')).toBe(true);
    expect(isAllowedByBridgeScope('R1', 'write_r1')).toBe(true);
    expect(isAllowedByBridgeScope('R2', 'write_r1')).toBe(false);
    expect(isAllowedByBridgeScope('R3', 'write_r1')).toBe(false);

    expect(isAllowedByBridgeScope('R0', 'write_r2_trusted_snapshot')).toBe(true);
    expect(isAllowedByBridgeScope('R1', 'write_r2_trusted_snapshot')).toBe(true);
    expect(isAllowedByBridgeScope('R2', 'write_r2_trusted_snapshot')).toBe(true);
    expect(isAllowedByBridgeScope('R3', 'write_r2_trusted_snapshot')).toBe(false);

    expect(matchToolDomainGroup('task.create', 'all')).toBe(true);
    expect(matchToolDomainGroup('task.create', 'core')).toBe(true);
    expect(matchToolDomainGroup('task.create', 'notes')).toBe(false);
    expect(matchToolDomainGroup('notes.read', 'notes')).toBe(true);
    expect(matchToolDomainGroup('sleep.upsert', 'wellness')).toBe(true);
    expect(matchToolDomainGroup('focus.start', 'focus')).toBe(true);
    expect(matchToolDomainGroup('focusLog.create', 'focus')).toBe(true);
    expect(matchToolDomainGroup('memory.search', 'memory')).toBe(true);
    expect(matchToolDomainGroup('settings.get_public', 'system')).toBe(true);
  });

  it('swapMainSqliteFile removes stale wal/shm/journal sidecar files before opening restored backup', async () => {
    const dir = makeTempDir();
    currentUserData = dir;
    const backupPath = path.join(dir, 'backup.db');
    const sqlitePath = path.join(dir, 'lifemanager.db');

    const seed = SqliteStore.open(backupPath);
    seed.data.tasks.push({
      id: 'task-from-backup',
      title: '来自备份',
      status: 'todo',
      isDailyPlan: false,
      timeSpent: 0,
      createdAt: '2026-12-18T00:00:00.000Z',
      updatedAt: '2026-12-18T00:00:00.000Z',
    });
    await seed.write();
    seed.close();

    const mod = await import('./db');
    await mod.setupDB();
    fs.writeFileSync(`${sqlitePath}-wal`, 'stale-wal', 'utf8');
    fs.writeFileSync(`${sqlitePath}-shm`, 'stale-shm', 'utf8');
    fs.writeFileSync(`${sqlitePath}-journal`, 'stale-journal', 'utf8');

    await mod.swapMainSqliteFile(backupPath);

    expect(fs.existsSync(`${sqlitePath}-wal`)).toBe(false);
    expect(fs.existsSync(`${sqlitePath}-shm`)).toBe(false);
    expect(fs.existsSync(`${sqlitePath}-journal`)).toBe(false);
    expect(mod.getMainDB().data.tasks.map((task) => task.id)).toEqual(['task-from-backup']);

    const checkRow = mod.getMainSqliteDatabase()?.prepare('PRAGMA quick_check').get() as Record<string, unknown>;
    expect(String(Object.values(checkRow)[0] ?? '').toLowerCase()).toBe('ok');

    const candidate = mod.getMainDB() as unknown as { close?: () => void };
    candidate.close?.();
  });

  it('CORE-3: rejects setupDB without JSON fallback or .corrupt archiving when lifemanager.db has a newer schema_version', async () => {
    const Database = (await import('better-sqlite3')).default;
    const { SCHEMA_VERSION } = await import('./storage/schema');
    const { isSqliteSchemaVersionTooNewError } = await import('./storage/sqliteErrors');

    const dir = makeTempDir('lm-core3-newer-');
    currentUserData = dir;
    const sqlitePath = path.join(dir, 'lifemanager.db');
    const jsonPath = path.join(dir, 'db.json');

    const seed = SqliteStore.open(sqlitePath);
    seed.data.tasks.push({
      id: 'future-task-1',
      title: '来自新版本的任务',
      status: 'todo',
      isDailyPlan: false,
      timeSpent: 0,
      createdAt: '2026-12-24T00:00:00.000Z',
      updatedAt: '2026-12-24T00:00:00.000Z',
    });
    await seed.write();
    seed.close();

    const rawDb = new Database(sqlitePath);
    rawDb
      .prepare(`UPDATE meta SET value = ? WHERE key = 'schema_version'`)
      .run(JSON.stringify(SCHEMA_VERSION + 1));
    rawDb.close();
    const originalBytes = fs.readFileSync(sqlitePath);

    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const mod = await import('./db');
    let caughtError: unknown;
    try {
      await mod.setupDB();
    } catch (error) {
      caughtError = error;
    }

    expect(caughtError).toBeDefined();
    expect(isSqliteSchemaVersionTooNewError(caughtError)).toBe(true);
    expect(fs.existsSync(jsonPath)).toBe(false);
    expect(fs.readdirSync(dir).filter((file) => file.includes('corrupt-'))).toEqual([]);
    expect(fs.existsSync(sqlitePath)).toBe(true);
    expect(fs.readFileSync(sqlitePath)).toEqual(originalBytes);
    expect(errorSpy.mock.calls.flat().map(String).join('\n')).toContain('newer schema');
  });

  it('CORE-3: archives lifemanager.db with unreadable or invalid meta.schema_version instead of falling back to db.json', async () => {
    const Database = (await import('better-sqlite3')).default;

    for (const badMarker of ['{not-valid-json', '0']) {
      vi.resetModules();
      handlers.clear();
      const dir = makeTempDir('lm-core3-bad-marker-');
      currentUserData = dir;
      const sqlitePath = path.join(dir, 'lifemanager.db');
      const jsonPath = path.join(dir, 'db.json');

      const seed = SqliteStore.open(sqlitePath);
      await seed.write();
      seed.close();

      const rawDb = new Database(sqlitePath);
      rawDb.prepare(`UPDATE meta SET value = ? WHERE key = 'schema_version'`).run(badMarker);
      rawDb.close();

      vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const mod = await import('./db');
      await mod.setupDB();

      expect(fs.existsSync(jsonPath)).toBe(false);
      expect(fs.readdirSync(dir).filter((file) => file.includes('lifemanager.db.corrupt-'))).toHaveLength(1);

      const candidate = mod.getMainDB() as unknown as { close?: () => void };
      candidate.close?.();
    }
  });

  it('CORE-3: migrateJsonToSqlite step 1 refuses newer-schema lifemanager.db without archiving it as .corrupt-', async () => {
    const Database = (await import('better-sqlite3')).default;
    const { SCHEMA_VERSION } = await import('./storage/schema');
    const { isSqliteSchemaVersionTooNewError } = await import('./storage/sqliteErrors');
    const { migrateJsonToSqlite } = await import('./storage/jsonMigrator');

    const dir = makeTempDir('lm-core3-migrator-');
    const jsonPath = path.join(dir, 'db.json');
    const sqlitePath = path.join(dir, 'lifemanager.db');
    fs.writeFileSync(jsonPath, JSON.stringify({ tasks: [], habits: [] }), 'utf8');

    const seed = SqliteStore.open(sqlitePath);
    await seed.write();
    seed.close();

    const rawDb = new Database(sqlitePath);
    rawDb
      .prepare(`UPDATE meta SET value = ? WHERE key = 'schema_version'`)
      .run(JSON.stringify(SCHEMA_VERSION + 2));
    rawDb.close();
    const originalBytes = fs.readFileSync(sqlitePath);

    let caughtError: unknown;
    try {
      await migrateJsonToSqlite(jsonPath, sqlitePath);
    } catch (error) {
      caughtError = error;
    }

    expect(caughtError).toBeDefined();
    expect(isSqliteSchemaVersionTooNewError(caughtError)).toBe(true);
    expect(fs.readdirSync(dir).filter((file) => file.includes('corrupt-'))).toEqual([]);
    expect(fs.existsSync(sqlitePath)).toBe(true);
    expect(fs.readFileSync(sqlitePath)).toEqual(originalBytes);
    expect(fs.existsSync(jsonPath)).toBe(true);
  });

  it('EXT-7: swapMainSqliteFile keeps getMainDB() initialized during async normalized nextStore.write()', async () => {
    const dir = makeTempDir('lm-ext7-swap-window-');
    currentUserData = dir;
    const sqlitePath = path.join(dir, 'lifemanager.db');
    const backupPath = path.join(dir, 'backup-needs-norm.db');

    const currentSeed = SqliteStore.open(sqlitePath);
    currentSeed.data.tasks = [];
    await currentSeed.write();
    currentSeed.close();

    // Seed a backup without settings so normalizeSnapshot populates default settings and triggers `await nextStore.write()`
    const backupSeed = SqliteStore.open(backupPath);
    backupSeed.data.tasks = [
      {
        id: 'norm-task-1',
        title: '待规范化任务',
        status: 'todo',
        isDailyPlan: false,
        timeSpent: 0,
        createdAt: '2026-12-20T08:00:00.000Z',
        updatedAt: '2026-12-20T08:00:00.000Z',
      },
    ];
    backupSeed.data.settings = undefined;
    await backupSeed.write();
    backupSeed.close();

    const mod = await import('./db');
    const { SqliteStore: FreshSqliteStore } = await import('./storage/sqliteStore');
    await mod.setupDB();

    let observedDbDuringWrite: boolean | null = null;
    const origWrite = FreshSqliteStore.prototype.write;
    const writeSpy = vi.spyOn(FreshSqliteStore.prototype, 'write').mockImplementation(async function (this: SqliteStore) {
      await Promise.resolve();
      // During the async write window, getMainDB() must NOT throw "Database has not been initialized"
      observedDbDuringWrite = Boolean(mod.getMainDB()?.data);
      return origWrite.call(this);
    });

    try {
      await mod.swapMainSqliteFile(backupPath);
      expect(observedDbDuringWrite).toBe(true);
      expect(mod.getMainDB().data.tasks).toHaveLength(1);
    } finally {
      writeSpy.mockRestore();
      const candidate = mod.getMainDB() as unknown as { close?: () => void };
      candidate.close?.();
    }
  });

  it('LM-003: mutateMainDB enforces externalWriteLeaseGuard by default and allows explicit bypass', async () => {
    const dir = makeTempDir('lm-lm003-mutate-lease-');
    currentUserData = dir;
    const mod = await import('./db');
    await mod.setupDB();

    const guardCalls: string[] = [];
    let leaseActive = true;
    mod.setExternalWriteLeaseGuard((channel) => {
      guardCalls.push(channel);
      if (leaseActive) {
        throw new Error(`blocked by external write lease: ${channel}`);
      }
    });

    try {
      await expect(
        mod.mutateMainDB((draft) => {
          draft.tasks.push({
            id: 'blocked-task',
            title: '不应写入',
            status: 'todo',
            isDailyPlan: false,
            timeSpent: 0,
            createdAt: '2026-12-27T00:00:00.000Z',
            updatedAt: '2026-12-27T00:00:00.000Z',
          });
          return { changedKeys: ['tasks'], result: undefined };
        }),
      ).rejects.toThrow(/blocked by external write lease/);
      expect(guardCalls).toEqual(['db:mutate-main']);
      expect(mod.getMainDB().data.tasks.some((t) => t.id === 'blocked-task')).toBe(false);

      await mod.mutateMainDB(
        (draft) => {
          draft.tasks.push({
            id: 'bridge-task',
            title: '受信任桥接写入',
            status: 'todo',
            isDailyPlan: false,
            timeSpent: 0,
            createdAt: '2026-12-27T00:00:00.000Z',
            updatedAt: '2026-12-27T00:00:00.000Z',
          });
          return { changedKeys: ['tasks'], result: undefined };
        },
        { channel: 'external-bridge:mutate-db', bypassExternalWriteLeaseGuard: true },
      );
      expect(guardCalls).toEqual(['db:mutate-main']);
      expect(mod.getMainDB().data.tasks.some((t) => t.id === 'bridge-task')).toBe(true);

      leaseActive = false;
      await mod.mutateMainDB((draft) => {
        draft.tasks.push({
          id: 'unlocked-task',
          title: '租约释放后写入',
          status: 'todo',
          isDailyPlan: false,
          timeSpent: 0,
          createdAt: '2026-12-27T00:00:00.000Z',
          updatedAt: '2026-12-27T00:00:00.000Z',
        });
        return { changedKeys: ['tasks'], result: undefined };
      });
      expect(mod.getMainDB().data.tasks.some((t) => t.id === 'unlocked-task')).toBe(true);
    } finally {
      mod.setExternalWriteLeaseGuard(null);
      const candidate = mod.getMainDB() as unknown as { close?: () => void };
      candidate.close?.();
    }
  });

  it('LM-004: db:chat-mutate bumps generations and broadcasts BEFORE releasing the write lock to queued writes', async () => {
    const dir = makeTempDir();
    currentUserData = dir;
    const mod = await import('./db');
    await mod.setupDB();

    new BrowserWindowMock();
    const otherWin = new BrowserWindowMock();
    const mainEv = await createMainSenderEvent();

    const activeDb = mod.getMainDB();
    const originalWrite = activeDb.write.bind(activeDb);
    let releaseFirstWrite!: () => void;
    let firstWriteEntered!: () => void;
    const firstWriteStarted = new Promise<void>((resolve) => { firstWriteEntered = resolve; });
    let blockedOnce = false;
    activeDb.write = async () => {
      if (!blockedOnce) {
        blockedOnce = true;
        firstWriteEntered();
        await new Promise<void>((resolve) => { releaseFirstWrite = resolve; });
      }
      return originalWrite();
    };

    const { registerAuxiliaryWindowSender } = await import('./ipcSenderGuard');
    registerAuxiliaryWindowSender(otherWin.webContents, 'main' as never);
    const events: string[] = [];
    otherWin.webContents.send.mockImplementation((channel: string, payload: { key?: string }) => {
      if (channel === 'db:updated' && payload?.key) {
        events.push(`broadcast:${payload.key}`);
      }
    });

    const chatPromise = handlers.get('db:chat-mutate')!(mainEv, {
      type: 'saveSession',
      session: {
        id: 'sess-lm004',
        title: '锁顺序验证',
        createdAt: '2026-12-28T00:00:00.000Z',
        updatedAt: '2026-12-28T00:00:00.000Z',
      },
    });
    await firstWriteStarted;

    let sessionGenSeenBySecondWrite = -1;
    const secondWritePromise = mod.mutateMainDB((draft) => {
      sessionGenSeenBySecondWrite = mod.getDBGenerationSnapshot().collectionGenerations.aiChatSessions ?? 0;
      events.push('second-write-entered');
      draft.tasks.push({
        id: 'task-after-chat',
        title: '后到的写入',
        status: 'todo',
        isDailyPlan: false,
        timeSpent: 0,
        createdAt: '2026-12-28T00:00:01.000Z',
        updatedAt: '2026-12-28T00:00:01.000Z',
      });
      return { changedKeys: ['tasks'], result: undefined };
    });

    const genBeforeChatFinish = mod.getDBGenerationSnapshot().collectionGenerations.aiChatSessions ?? 0;
    releaseFirstWrite();
    await Promise.all([chatPromise, secondWritePromise]);

    expect(sessionGenSeenBySecondWrite).toBeGreaterThan(genBeforeChatFinish);
    const chatBroadcastIdx = events.indexOf('broadcast:aiChatSessions');
    const secondWriteIdx = events.indexOf('second-write-entered');
    expect(chatBroadcastIdx).toBeGreaterThanOrEqual(0);
    expect(secondWriteIdx).toBeGreaterThan(chatBroadcastIdx);

    const candidate = mod.getMainDB() as unknown as { close?: () => void };
    candidate.close?.();
  });

  it('LM-005: db:update/db:write propagate generations, broadcasts (incl. sender), and notifications for implicitly cascaded collections', async () => {
    const dir = makeTempDir();
    currentUserData = dir;
    const mod = await import('./db');
    await mod.setupDB();

    const senderWin = new BrowserWindowMock();
    const otherWin = new BrowserWindowMock();
    const mainEv = await createMainSenderEvent();

    await mod.mutateMainDB((draft) => {
      draft.tasks.push({
        id: 'task-parent-lm005',
        title: '将被永久移除的父任务',
        status: 'todo',
        isDailyPlan: false,
        timeSpent: 0,
        createdAt: '2026-12-28T00:00:00.000Z',
        updatedAt: '2026-12-28T00:00:00.000Z',
      });
      draft.progressRecords = draft.progressRecords ?? [];
      draft.progressRecords.push({
        id: 'prog-orphan-lm005',
        taskId: 'task-parent-lm005',
        date: '2026-12-28',
        unitType: 'count',
        delta: 1,
        createdAt: '2026-12-28T01:00:00.000Z',
        updatedAt: '2026-12-28T01:00:00.000Z',
      });
      draft.taskOccurrences = draft.taskOccurrences ?? [];
      draft.taskOccurrences.push({
        id: 'occ-orphan-lm005',
        taskId: 'task-parent-lm005',
        date: '2026-12-28',
        completed: true,
        createdAt: '2026-12-28T01:00:00.000Z',
        updatedAt: '2026-12-28T01:00:00.000Z',
      } as never);
      return { changedKeys: ['tasks', 'progressRecords', 'taskOccurrences'], result: undefined };
    });

    const { registerAuxiliaryWindowSender } = await import('./ipcSenderGuard');
    registerAuxiliaryWindowSender(otherWin.webContents, 'main' as never);
    const gensBefore = mod.getDBGenerationSnapshot().collectionGenerations;
    senderWin.webContents.send.mockClear();
    otherWin.webContents.send.mockClear();

    const writtenEvents: Array<ReadonlyArray<string>> = [];
    mod.setDbLifecycleHooks({
      onDbCollectionsWritten: (keys) => {
        writtenEvents.push(keys);
      },
    });
    try {
      await handlers.get('db:update')!(mainEv, 'tasks', []);
    } finally {
      mod.setDbLifecycleHooks({});
    }

    const gensAfter = mod.getDBGenerationSnapshot().collectionGenerations;
    expect(gensAfter.tasks).toBeGreaterThan(gensBefore.tasks ?? 0);
    expect(gensAfter.progressRecords).toBeGreaterThan(gensBefore.progressRecords ?? 0);
    expect(gensAfter.taskOccurrences).toBeGreaterThan(gensBefore.taskOccurrences ?? 0);

    const otherBroadcastKeys = otherWin.webContents.send.mock.calls
      .filter((call) => call[0] === 'db:updated')
      .map((call) => call[1].key);
    expect(otherBroadcastKeys).toEqual(expect.arrayContaining(['tasks', 'progressRecords', 'taskOccurrences']));

    // Implicitly changed collections must also broadcast to the sender window itself
    const senderBroadcastKeys = senderWin.webContents.send.mock.calls
      .filter((call) => call[0] === 'db:updated')
      .map((call) => call[1].key);
    expect(senderBroadcastKeys).toEqual(expect.arrayContaining(['progressRecords', 'taskOccurrences']));
    expect(senderBroadcastKeys).not.toContain('tasks');

    const flatWritten = writtenEvents.flat();
    expect(flatWritten).toEqual(expect.arrayContaining(['tasks', 'progressRecords', 'taskOccurrences']));

    const candidate = mod.getMainDB() as unknown as { close?: () => void };
    candidate.close?.();
  });

  it('LM-048: 0-byte SQLite without db.json creates NEW EMPTY database and refuses blank db.json fallback on transient open failure', async () => {
    const dir = makeTempDir();
    currentUserData = dir;
    const sqlitePath = path.join(dir, 'lifemanager.db');
    fs.writeFileSync(sqlitePath, Buffer.alloc(0));

    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const mod = await import('./db');
    await mod.setupDB();

    expect(fs.readdirSync(dir).some((file) => file.includes('lifemanager.db.corrupt-'))).toBe(true);
    expect(warnSpy.mock.calls.flat().map(String).join('\n')).toContain('NEW EMPTY');
    expect(mod.getMainDB().data.habits).toEqual([]);
    expect(fs.existsSync(path.join(dir, 'db.json'))).toBe(false);
    (mod.getMainDB() as unknown as { close?: () => void }).close?.();
  });

  it('LM-051: updating settings.schedule.dayStartHour resyncs tasks FTS record dates', async () => {
    const dir = makeTempDir();
    currentUserData = dir;
    const mod = await import('./db');
    await mod.setupDB();

    const mainEv = await createMainSenderEvent();
    await handlers.get('db:update')!(mainEv, 'tasks', [
      {
        id: 'task-midnight-fts',
        title: '凌晨复盘任务',
        status: 'todo',
        isDailyPlan: false,
        timeSpent: 0,
        createdAt: new Date(2026, 5, 10, 2, 0, 0).toISOString(),
        updatedAt: new Date(2026, 5, 10, 2, 0, 0).toISOString(),
      },
    ]);

    const sqliteDb = mod.getMainSqliteDatabase()!;
    const beforeRow = sqliteDb
      .prepare('SELECT record_date FROM fts_records WHERE record_key = ?')
      .get('task:task-midnight-fts') as { record_date?: string } | undefined;
    expect(beforeRow?.record_date).toBe('2026-06-10');

    await handlers.get('db:update')!(mainEv, 'settings', { schedule: { dayStartHour: 4 } });

    const afterRow = sqliteDb
      .prepare('SELECT record_date FROM fts_records WHERE record_key = ?')
      .get('task:task-midnight-fts') as { record_date?: string } | undefined;
    expect(afterRow?.record_date).toBe('2026-06-09');
    (mod.getMainDB() as unknown as { close?: () => void }).close?.();
  });
});
