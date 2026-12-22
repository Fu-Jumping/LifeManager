// @vitest-environment node
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { afterAll, describe, expect, it, vi } from 'vitest';
import type { DBData } from '../../src/types';
import { BACKUP_FORMAT_VERSION, type BackupSafeStorePrefs } from '../../src/types/backup';
import { createAgentMemoryRepository } from '../storage/agentMemoryRepository';
import { createFtsIndexRepository } from '../storage/ftsIndexRepository';
import { SCHEMA_VERSION } from '../storage/schema';
import { SqliteStore } from '../storage/sqliteStore';
import { createBackupService, sanitizeSafeStorePrefs } from './backupService';
import { createZipBuffer, readZipBuffer } from './zipArchive';

const tempDirs: string[] = [];

const makeTempDir = (prefix = 'lm-backup-test-'): string => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
};

const safeRemoveDirSync = (dirPath: string): void => {
  let entries: string[];
  try {
    entries = fs.readdirSync(dirPath);
  } catch {
    return;
  }

  for (const name of entries) {
    const fullPath = path.join(dirPath, name);
    try {
      const stat = fs.lstatSync(fullPath);
      if (stat.isDirectory() && !stat.isSymbolicLink()) {
        safeRemoveDirSync(fullPath);
      } else {
        fs.unlinkSync(fullPath);
      }
    } catch {
      // ignore cleanup failures
    }
  }

  try {
    fs.rmdirSync(dirPath);
  } catch {
    // ignore cleanup failures
  }
};

afterAll(() => {
  for (const dir of tempDirs) {
    safeRemoveDirSync(dir);
  }
});

const createBaseDBData = (): DBData => ({
  tasks: [
    {
      id: 'task-1',
      title: '完成本地备份模块',
      status: 'todo',
      isDailyPlan: true,
      timeSpent: 0,
      createdAt: '2026-12-01T08:00:00.000Z',
      updatedAt: '2026-12-01T08:00:00.000Z',
    },
    {
      id: 'task-deleted',
      title: '已删除任务',
      status: 'done',
      isDailyPlan: false,
      timeSpent: 10,
      createdAt: '2026-12-01T08:00:00.000Z',
      updatedAt: '2026-12-01T08:00:00.000Z',
      deletedAt: '2026-12-02T00:00:00.000Z',
    },
  ],
  habits: [
    {
      id: 'habit-1',
      title: '早睡',
      type: 'boolean',
      goal: 1,
      unit: '次',
      frequency: { type: 'daily' },
      archived: false,
      createdAt: '2026-12-01T08:00:00.000Z',
    },
  ],
  habitRecords: [],
  focusLogs: [
    {
      id: 'focus-1',
      date: '2026-12-01',
      startTime: '09:00',
      endTime: '09:25',
      duration: 25,
      tag: '编码',
    },
  ],
  progressRecords: [],
  countdowns: [],
  journals: {
    '2026-12-01': {
      date: '2026-12-01',
      lifeLog: '今天实现了 ZIP 归档与备份服务。',
      showInLibrary: true,
    },
    '2026-12-02': {
      date: '2026-12-02',
      lifeLog: '   ',
    },
  },
  dailyStats: [],
  courses: [],
  courseExceptions: [],
  semesters: [],
  weeklyReviews: [
    {
      id: 'wr-1',
      startDate: '2026-12-01',
      endDate: '2026-12-07',
      content: '稳步推进',
      createdAt: '2026-12-07T20:00:00.000Z',
      updatedAt: '2026-12-07T20:00:00.000Z',
    },
  ],
  sleepRecords: [],
  dietRecords: [],
  dietFavorites: [],
  waterRecords: [],
  aiMemoryCards: [],
  aiChatSessions: [
    {
      id: 'chat-1',
      title: '复盘对话',
      source: 'sidebar',
      createdAt: '2026-12-01T10:00:00.000Z',
      updatedAt: '2026-12-01T10:00:00.000Z',
      archivedAt: null,
    },
  ],
  aiChatMessages: [],
  aiActionProposals: [],
  aiActionExecutions: [],
  aiAssistantProfiles: [],
  aiExternalToolConfigs: [],
  reflectionLetters: [],
});

const normalizeTestSnapshot = (raw: unknown): DBData => {
  const base = createBaseDBData();
  const obj = (raw && typeof raw === 'object' ? raw : {}) as Partial<DBData>;
  return {
    ...base,
    ...obj,
    tasks: Array.isArray(obj.tasks) ? obj.tasks : [],
    habits: Array.isArray(obj.habits) ? obj.habits : [],
    habitRecords: Array.isArray(obj.habitRecords) ? obj.habitRecords : [],
    focusLogs: Array.isArray(obj.focusLogs) ? obj.focusLogs : [],
    journals: obj.journals && typeof obj.journals === 'object' ? obj.journals : {},
    weeklyReviews: Array.isArray(obj.weeklyReviews) ? obj.weeklyReviews : [],
    aiChatSessions: Array.isArray(obj.aiChatSessions) ? obj.aiChatSessions : [],
  };
};

describe('backupService', () => {
  it('exports SQLite + Notes + safe prefs into ZIP, excludes secrets/ignored paths, expires pending runs only on copy, and restores end-to-end', async () => {
    const rootDir = makeTempDir();
    const userDataDir = path.join(rootDir, 'userData');
    const notesRoot = path.join(rootDir, 'Notes');
    const exportDir = path.join(rootDir, 'Exports');
    fs.mkdirSync(userDataDir, { recursive: true });
    fs.mkdirSync(notesRoot, { recursive: true });

    const dbPath = path.join(userDataDir, 'lifemanager.db');
    let store = SqliteStore.open(dbPath);
    try {
      store.data = createBaseDBData();
      await store.write();

      // Seed v2 tables: user_profile_fields, memory_items (1 active + 1 invalidated), agent_pending_runs
      const memoryRepo = createAgentMemoryRepository(store.getDatabase());
      memoryRepo.upsertProfileField({
        fieldKey: 'preferred_focus_window',
        category: 'habits',
        label: '专注时段',
        valueText: '上午 9:00 - 11:30',
        actor: 'user',
        authority: 'user_locked',
      });
      memoryRepo.addMemoryItem({
        id: 'mem-active-1',
        memoryType: 'semantic',
        domain: 'study',
        title: '喜欢番茄钟',
        content: '偏好 25 分钟专注',
      });
      const oldMem = memoryRepo.addMemoryItem({
        id: 'mem-old-1',
        memoryType: 'semantic',
        domain: 'study',
        title: '旧记忆',
        content: '即将失效',
      });
      memoryRepo.invalidateMemoryItem(oldMem.id, { reason: 'superseded' });

      store
        .getDatabase()
        .prepare(
          `INSERT INTO "agent_pending_runs" (run_id, session_id, assistant_message_id, state_json, expected_versions_json, status, expires_at, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          'run-awaiting',
          'chat-1',
          'msg-1',
          '{"step":1}',
          '[]',
          'awaiting_approval',
          '2026-12-31T00:00:00.000Z',
          '2026-12-01T00:00:00.000Z',
          '2026-12-01T00:00:00.000Z',
        );

      // Seed Notes including Chinese folder, note-meta.json with Windows backslashes, and ignored entries
      fs.mkdirSync(path.join(notesRoot, '工作'), { recursive: true });
      fs.writeFileSync(path.join(notesRoot, '工作', '周报.md'), '# 周报\n\n完成 Track 1', 'utf-8');
      fs.writeFileSync(path.join(notesRoot, 'inbox.md'), '# 收件箱', 'utf-8');
      fs.mkdirSync(path.join(notesRoot, '.lifemanager'), { recursive: true });
      fs.writeFileSync(
        path.join(notesRoot, '.lifemanager', 'note-meta.json'),
        JSON.stringify({
          version: 1,
          docs: {
            '工作\\周报.md': { tags: ['工作'], starred: true },
          },
        }),
        'utf-8',
      );
      fs.writeFileSync(
        path.join(notesRoot, '.lifemanager', 'cache.json'),
        '{"ignore":true}',
        'utf-8',
      );
      fs.mkdirSync(path.join(notesRoot, '.git'), { recursive: true });
      fs.writeFileSync(path.join(notesRoot, '.git', 'HEAD'), 'ref: refs/heads/main', 'utf-8');
      fs.mkdirSync(path.join(notesRoot, 'node_modules', 'pkg'), { recursive: true });
      fs.writeFileSync(path.join(notesRoot, 'node_modules', 'pkg', 'index.js'), 'module.exports = {}', 'utf-8');
      fs.mkdirSync(path.join(notesRoot, '.obsidian'), { recursive: true });
      fs.writeFileSync(path.join(notesRoot, '.obsidian', 'workspace.json'), '{}', 'utf-8');
      fs.writeFileSync(path.join(notesRoot, '.DS_Store'), 'junk', 'utf-8');
      fs.writeFileSync(path.join(notesRoot, 'Thumbs.db'), 'junk', 'utf-8');

      // Also test symlink/junction skip if allowed on this OS
      const outsideSecretDir = path.join(rootDir, 'outside-secret');
      fs.mkdirSync(outsideSecretDir, { recursive: true });
      fs.writeFileSync(path.join(outsideSecretDir, 'secret.md'), 'do not leak', 'utf-8');
      try {
        fs.symlinkSync(outsideSecretDir, path.join(notesRoot, 'linked-outside'), 'junction');
      } catch {
        // Ignore if OS policy disallows symlinks/junctions
      }

      let safeStorePrefs: BackupSafeStorePrefs & Record<string, unknown> = {
        aiWebSearchConfig: { enabled: true, provider: 'tavily' },
        focusFloatingWindowDisplay: { layoutPreset: 'standard', showTargetName: true, width: 320, height: 120 },
        'ai.apiKey.encrypted': 'SHOULD_NOT_EXPORT',
        'ai.searchApiKey.encrypted': 'SHOULD_NOT_EXPORT_2',
        notesRootPath: notesRoot,
      };

      const reconcileMock = vi.fn(async () => {});
      const syncFtsMock = vi.fn(async () => {
        createFtsIndexRepository(store.getDatabase()).syncRecordsFromSnapshot(store.data);
      });

      const service = createBackupService({
        getUserDataDir: () => userDataDir,
        getNotesRoot: () => notesRoot,
        getAppVersion: () => '2.3.0',
        getSqliteDatabase: () => store.getDatabase(),
        getLegacySnapshot: () => store.data,
        normalizeSnapshot: normalizeTestSnapshot,
        swapMainSqliteFile: async (sourceDbPath) => {
          store.close();
          await fsp.copyFile(sourceDbPath, dbPath);
          store = SqliteStore.open(dbPath);
        },
        replaceAllLegacySnapshot: async (snapshot) => {
          store.data = snapshot;
          await store.write();
        },
        reconcileJournalMirror: reconcileMock,
        syncFtsAfterRestore: syncFtsMock,
        readSafeStorePrefs: () => safeStorePrefs,
        writeSafeStorePrefs: (next) => {
          safeStorePrefs = { ...next };
        },
      });

      const backupZipPath = path.join(exportDir, 'backup-full.zip');
      const exportResult = await service.exportBackupPackage({
        targetPath: backupZipPath,
        rendererPrefs: {
          dailyJournalTemplate: '## 今日三件事',
          sidebarCollapsed: 'true',
          // Inject non-whitelisted key to confirm sanitizer strips it
          ...({ rogueSecret: 'secret-token' } as Record<string, string>),
        },
      });

      expect(exportResult).toMatchObject({
        canceled: false,
        filePath: path.resolve(backupZipPath),
        kind: 'zip',
        secretsExcluded: true,
        summary: {
          tasks: 1,
          habits: 1,
          journals: 1,
          focusLogs: 1,
          weeklyReviews: 1,
          aiChatSessions: 1,
          userProfileFields: 1,
          memoryItems: 1,
          notesFiles: 2,
        },
      });
      expect(fs.existsSync(`${backupZipPath}.tmp`)).toBe(false);

      // Live DB agent_pending_runs must remain untouched ('awaiting_approval')
      const liveRun = store
        .getDatabase()
        .prepare('SELECT status FROM "agent_pending_runs" WHERE run_id = ?')
        .get('run-awaiting') as { status: string };
      expect(liveRun.status).toBe('awaiting_approval');

      // Inspect ZIP contents directly
      const zipEntries = readZipBuffer(fs.readFileSync(backupZipPath));
      expect(zipEntries.has('manifest.json')).toBe(true);
      expect(zipEntries.has('lifemanager.db')).toBe(true);
      expect(zipEntries.has('backup-prefs.json')).toBe(true);
      expect(zipEntries.has('notes/工作/周报.md')).toBe(true);
      expect(zipEntries.has('notes/inbox.md')).toBe(true);
      expect(zipEntries.has('notes/.lifemanager/note-meta.json')).toBe(true);

      // Excluded items must NOT be inside ZIP
      for (const key of zipEntries.keys()) {
        expect(key).not.toContain('.git');
        expect(key).not.toContain('node_modules');
        expect(key).not.toContain('.obsidian');
        expect(key).not.toContain('.DS_Store');
        expect(key).not.toContain('Thumbs.db');
        expect(key).not.toContain('cache.json');
        expect(key).not.toContain('linked-outside');
      }

      // note-meta.json keys must be normalized to POSIX '/'
      const exportedMeta = JSON.parse(
        zipEntries.get('notes/.lifemanager/note-meta.json')!.toString('utf-8'),
      );
      expect(exportedMeta.docs['工作/周报.md']).toEqual({ tags: ['工作'], starred: true });
      expect(exportedMeta.docs['工作\\周报.md']).toBeUndefined();

      // backup-prefs.json must not include secrets or rogue keys
      const exportedPrefs = JSON.parse(zipEntries.get('backup-prefs.json')!.toString('utf-8'));
      expect(exportedPrefs.store).toEqual({
        aiWebSearchConfig: { enabled: true, provider: 'tavily' },
        focusFloatingWindowDisplay: { layoutPreset: 'standard', showTargetName: true, width: 320, height: 120 },
      });
      expect(exportedPrefs.renderer).toEqual({
        dailyJournalTemplate: '## 今日三件事',
        sidebarCollapsed: 'true',
      });

      // Inspect via inspectBackupFile
      const inspection = await service.inspectBackupFile(backupZipPath);
      expect(inspection).toMatchObject({
        valid: true,
        kind: 'zip',
        appVersion: '2.3.0',
        schemaVersion: SCHEMA_VERSION,
        storageBackend: 'sqlite',
        includesNotes: true,
        includesPrefs: true,
        secretsExcluded: true,
        summary: exportResult.summary,
      });

      // Now mutate live state before restoring
      store.data = normalizeTestSnapshot({ tasks: [], habits: [], journals: {} });
      await store.write();
      fs.writeFileSync(path.join(notesRoot, 'stale.md'), '# stale', 'utf-8');
      fs.mkdirSync(path.join(notesRoot, 'keep-folder'), { recursive: true });
      fs.writeFileSync(path.join(notesRoot, 'keep-folder', 'keep.png'), 'pngbytes', 'utf-8');
      fs.writeFileSync(path.join(notesRoot, '工作', '周报.md'), '# mutated', 'utf-8');
      safeStorePrefs = { aiWebSearchConfig: { enabled: false, provider: 'native' } };

      const restoreResult = await service.restoreBackupFile(backupZipPath);
      expect(restoreResult.ok).toBe(true);
      expect(restoreResult.kind).toBe('zip');
      expect(restoreResult.apiKeysExcludedNotice).toBe(true);
      expect(restoreResult.rendererPrefs).toEqual({
        dailyJournalTemplate: '## 今日三件事',
        sidebarCollapsed: 'true',
      });
      expect(fs.existsSync(restoreResult.preRestoreBackupPath)).toBe(true);
      expect(path.dirname(restoreResult.preRestoreBackupPath)).toBe(path.join(userDataDir, 'backups'));

      // Verify pre-restore backup contains the pre-restore mutated state (0 tasks)
      const preRestoreInspection = await service.inspectBackupFile(restoreResult.preRestoreBackupPath);
      expect(preRestoreInspection.valid).toBe(true);
      expect(preRestoreInspection.summary?.tasks).toBe(0);

      // Verify restored SQLite DB has original data & expired pending run
      expect(store.data.tasks.some((t) => t.id === 'task-1')).toBe(true);
      expect(store.data.journals['2026-12-01']?.lifeLog).toBe('今天实现了 ZIP 归档与备份服务。');
      const restoredMem = createAgentMemoryRepository(store.getDatabase()).getMemoryItem('mem-active-1');
      expect(restoredMem?.title).toBe('喜欢番茄钟');
      const restoredRun = store
        .getDatabase()
        .prepare('SELECT status FROM "agent_pending_runs" WHERE run_id = ?')
        .get('run-awaiting') as { status: string };
      expect(restoredRun.status).toBe('expired');

      // Verify notes restored cleanly, stale.md removed, unrelated keep.png preserved, note-meta keys converted to path.sep
      expect(fs.existsSync(path.join(notesRoot, 'stale.md'))).toBe(false);
      expect(fs.readFileSync(path.join(notesRoot, '工作', '周报.md'), 'utf-8')).toBe('# 周报\n\n完成 Track 1');
      expect(fs.readFileSync(path.join(notesRoot, 'keep-folder', 'keep.png'), 'utf-8')).toBe('pngbytes');
      const restoredMeta = JSON.parse(
        fs.readFileSync(path.join(notesRoot, '.lifemanager', 'note-meta.json'), 'utf-8'),
      );
      expect(restoredMeta.docs[path.join('工作', '周报.md')]).toEqual({ tags: ['工作'], starred: true });

      // Verify safe prefs restored & reconcile/FTS hooks called
      expect(safeStorePrefs).toEqual({
        aiWebSearchConfig: { enabled: true, provider: 'tavily' },
        focusFloatingWindowDisplay: { layoutPreset: 'standard', showTargetName: true, width: 320, height: 120 },
      });
      expect(reconcileMock).toHaveBeenCalledTimes(1);
      expect(syncFtsMock).toHaveBeenCalledTimes(1);
    } finally {
      store.close();
    }
  });

  it('rejects tampered digests, newer schemaVersion, missing manifest, and corrupted SQLite DB without mutating live data', async () => {
    const rootDir = makeTempDir();
    const userDataDir = path.join(rootDir, 'userData');
    const notesRoot = path.join(rootDir, 'Notes');
    fs.mkdirSync(userDataDir, { recursive: true });
    fs.mkdirSync(notesRoot, { recursive: true });

    const dbPath = path.join(userDataDir, 'lifemanager.db');
    const store = SqliteStore.open(dbPath);
    try {
      store.data = createBaseDBData();
      await store.write();

      const service = createBackupService({
        getUserDataDir: () => userDataDir,
        getNotesRoot: () => notesRoot,
        getAppVersion: () => '2.3.0',
        getSqliteDatabase: () => store.getDatabase(),
        getLegacySnapshot: () => store.data,
        normalizeSnapshot: normalizeTestSnapshot,
        swapMainSqliteFile: async () => {},
        replaceAllLegacySnapshot: async () => {},
        reconcileJournalMirror: async () => {},
        syncFtsAfterRestore: async () => {},
        readSafeStorePrefs: () => ({}),
        writeSafeStorePrefs: () => {},
      });

      const validZipPath = path.join(rootDir, 'valid.zip');
      await service.exportBackupPackage({ targetPath: validZipPath });
      const originalEntries = readZipBuffer(fs.readFileSync(validZipPath));

      // 1. Tamper entry bytes without updating manifest digest
      const tamperedEntries = new Map(originalEntries);
      const dbBytes = Buffer.from(tamperedEntries.get('lifemanager.db')!);
      dbBytes[dbBytes.length - 1] ^= 0xff;
      tamperedEntries.set('lifemanager.db', dbBytes);
      const tamperedZipPath = path.join(rootDir, 'tampered.zip');
      fs.writeFileSync(
        tamperedZipPath,
        createZipBuffer([...tamperedEntries.entries()].map(([name, data]) => ({ name, data }))),
      );
      const tamperedResult = await service.inspectBackupFile(tamperedZipPath);
      expect(tamperedResult.valid).toBe(false);
      expect(tamperedResult.error).toContain('校验');

      // 2. Future schemaVersion
      const futureManifest = JSON.parse(originalEntries.get('manifest.json')!.toString('utf-8'));
      futureManifest.schemaVersion = SCHEMA_VERSION + 10;
      const futureEntries = new Map(originalEntries);
      futureEntries.set('manifest.json', Buffer.from(JSON.stringify(futureManifest), 'utf-8'));
      const futureZipPath = path.join(rootDir, 'future.zip');
      fs.writeFileSync(
        futureZipPath,
        createZipBuffer([...futureEntries.entries()].map(([name, data]) => ({ name, data }))),
      );
      const futureResult = await service.inspectBackupFile(futureZipPath);
      expect(futureResult.valid).toBe(false);
      expect(futureResult.error).toContain('高于当前应用支持版本');

      // 3. Corrupted SQLite bytes WITH matching manifest digest (catches quick_check failure)
      const corruptDbBytes = Buffer.from('not a sqlite database at all');
      const corruptManifest = JSON.parse(originalEntries.get('manifest.json')!.toString('utf-8'));
      corruptManifest.entries['lifemanager.db'] = {
        bytes: corruptDbBytes.length,
        sha256: crypto.createHash('sha256').update(corruptDbBytes).digest('hex'),
      };
      const corruptZipPath = path.join(rootDir, 'corrupt-sqlite.zip');
      fs.writeFileSync(
        corruptZipPath,
        createZipBuffer([
          { name: 'lifemanager.db', data: corruptDbBytes },
          { name: 'manifest.json', data: Buffer.from(JSON.stringify(corruptManifest), 'utf-8') },
        ]),
      );
      const corruptResult = await service.inspectBackupFile(corruptZipPath);
      expect(corruptResult.valid).toBe(false);

      // 4. Missing manifest.json
      const noManifestPath = path.join(rootDir, 'no-manifest.zip');
      fs.writeFileSync(
        noManifestPath,
        createZipBuffer([{ name: 'lifemanager.db', data: originalEntries.get('lifemanager.db')! }]),
      );
      expect((await service.inspectBackupFile(noManifestPath)).valid).toBe(false);

      // 5. restoreBackupFile rejects invalid file without creating pre-restore backup
      await expect(service.restoreBackupFile(tamperedZipPath)).rejects.toThrow();
      expect(fs.existsSync(path.join(userDataDir, 'backups'))).toBe(false);
    } finally {
      store.close();
    }
  });

  it('appends collision suffixes for pre-restore snapshots and aborts restore if pre-restore backup fails', async () => {
    const rootDir = makeTempDir();
    const userDataDir = path.join(rootDir, 'userData');
    const notesRoot = path.join(rootDir, 'Notes');
    fs.mkdirSync(userDataDir, { recursive: true });
    fs.mkdirSync(notesRoot, { recursive: true });

    let liveSnapshot = createBaseDBData();
    const replaceMock = vi.fn(async (snap: DBData) => {
      liveSnapshot = snap;
    });

    const service = createBackupService({
      getUserDataDir: () => userDataDir,
      getNotesRoot: () => notesRoot,
      getAppVersion: () => '2.3.0',
      getSqliteDatabase: () => null,
      getLegacySnapshot: () => liveSnapshot,
      normalizeSnapshot: normalizeTestSnapshot,
      swapMainSqliteFile: async () => {},
      replaceAllLegacySnapshot: replaceMock,
      reconcileJournalMirror: async () => {},
      syncFtsAfterRestore: async () => {},
      readSafeStorePrefs: () => ({}),
      writeSafeStorePrefs: () => {},
    });

    const jsonBackupPath = path.join(rootDir, 'snap.json');
    await service.exportJsonSnapshot({ targetPath: jsonBackupPath });

    // Pre-create collision file for current second + next second just in case clock ticks across second boundary
    const backupsDir = path.join(userDataDir, 'backups');
    fs.mkdirSync(backupsDir, { recursive: true });
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    const fmt = (d: Date) =>
      `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
    fs.writeFileSync(path.join(backupsDir, `pre-restore-${fmt(now)}.zip`), 'existing');
    fs.writeFileSync(
      path.join(backupsDir, `pre-restore-${fmt(new Date(now.getTime() + 1000))}.zip`),
      'existing',
    );

    const restore1 = await service.restoreBackupFile(jsonBackupPath);
    expect(restore1.preRestoreBackupPath).toMatch(/-1\.zip$/);
    expect(fs.existsSync(restore1.preRestoreBackupPath)).toBe(true);

    // Now simulate pre-restore backup failure by placing a regular file where 'backups' dir should be
    const blockedUserData = path.join(rootDir, 'blockedUserData');
    fs.mkdirSync(blockedUserData, { recursive: true });
    fs.writeFileSync(path.join(blockedUserData, 'backups'), 'not-a-directory');

    const replaceShouldNotRun = vi.fn(async () => {});
    const failingService = createBackupService({
      getUserDataDir: () => blockedUserData,
      getNotesRoot: () => notesRoot,
      getAppVersion: () => '2.3.0',
      getSqliteDatabase: () => null,
      getLegacySnapshot: () => liveSnapshot,
      normalizeSnapshot: normalizeTestSnapshot,
      swapMainSqliteFile: async () => {},
      replaceAllLegacySnapshot: replaceShouldNotRun,
      reconcileJournalMirror: async () => {},
      syncFtsAfterRestore: async () => {},
      readSafeStorePrefs: () => ({}),
      writeSafeStorePrefs: () => {},
    });

    await expect(failingService.restoreBackupFile(jsonBackupPath)).rejects.toThrow(/创建恢复前安全快照失败/);
    expect(replaceShouldNotRun).not.toHaveBeenCalled();
  });

  it('supports JSON snapshot export/inspect/restore, JSON-mode ZIP package, and cross-notesRoot warning without changing notesRootPath', async () => {
    const rootDir = makeTempDir();
    const userDataDir = path.join(rootDir, 'userData');
    const sourceNotesRoot = path.join(rootDir, 'NotesSource');
    const targetNotesRoot = path.join(rootDir, 'NotesTarget');
    fs.mkdirSync(userDataDir, { recursive: true });
    fs.mkdirSync(sourceNotesRoot, { recursive: true });
    fs.mkdirSync(targetNotesRoot, { recursive: true });
    fs.writeFileSync(path.join(sourceNotesRoot, 'note.md'), '# hello', 'utf-8');

    let currentNotesRoot = sourceNotesRoot;
    let snapshot = createBaseDBData();
    const reconcileMock = vi.fn(async () => {});
    const syncFtsMock = vi.fn(async () => {});

    const service = createBackupService({
      getUserDataDir: () => userDataDir,
      getNotesRoot: () => currentNotesRoot,
      getAppVersion: () => '2.3.0',
      getSqliteDatabase: () => null,
      getLegacySnapshot: () => snapshot,
      normalizeSnapshot: normalizeTestSnapshot,
      swapMainSqliteFile: async () => {},
      replaceAllLegacySnapshot: async (next) => {
        snapshot = next;
      },
      reconcileJournalMirror: reconcileMock,
      syncFtsAfterRestore: syncFtsMock,
      readSafeStorePrefs: () => ({}),
      writeSafeStorePrefs: () => {},
    });

    // Export JSON snapshot
    const jsonPath = path.join(rootDir, 'legacy.json');
    const jsonExport = await service.exportJsonSnapshot({ targetPath: jsonPath });
    expect(jsonExport).toMatchObject({
      canceled: false,
      kind: 'json',
      secretsExcluded: true,
    });

    const jsonInspect = await service.inspectBackupFile(jsonPath);
    expect(jsonInspect).toMatchObject({
      valid: true,
      kind: 'json',
      includesNotes: false,
      includesPrefs: false,
      secretsExcluded: true,
    });

    // Export JSON-mode ZIP package from sourceNotesRoot
    const jsonZipPath = path.join(rootDir, 'legacy-pack.zip');
    await service.exportBackupPackage({ targetPath: jsonZipPath });

    // Switch notes root on "target device" and inspect/restore
    currentNotesRoot = targetNotesRoot;
    const crossRootInspect = await service.inspectBackupFile(jsonZipPath);
    expect(crossRootInspect.valid).toBe(true);
    expect(crossRootInspect.storageBackend).toBe('json');
    expect(crossRootInspect.warnings.length).toBeGreaterThanOrEqual(2);
    expect(crossRootInspect.warnings.some((w) => w.includes('不会修改笔记路径设置'))).toBe(true);

    // Mutate snapshot and restore
    snapshot = normalizeTestSnapshot({ tasks: [], habits: [], journals: {} });
    const restoreRes = await service.restoreBackupFile(jsonZipPath);
    expect(restoreRes.ok).toBe(true);
    expect(snapshot.tasks.some((t) => t.id === 'task-1')).toBe(true);
    expect(fs.readFileSync(path.join(targetNotesRoot, 'note.md'), 'utf-8')).toBe('# hello');
    expect(currentNotesRoot).toBe(targetNotesRoot);
    expect(reconcileMock).toHaveBeenCalledTimes(1);
    expect(syncFtsMock).toHaveBeenCalledTimes(1);
  });

  it('restores a SQLite ZIP backup into a legacy JSON fallback runtime cleanly', async () => {
    const rootDir = makeTempDir();
    const userDataDir = path.join(rootDir, 'userData');
    const notesRoot = path.join(rootDir, 'Notes');
    fs.mkdirSync(userDataDir, { recursive: true });
    fs.mkdirSync(notesRoot, { recursive: true });

    const sqliteDbPath = path.join(userDataDir, 'source.db');
    const sourceStore = SqliteStore.open(sqliteDbPath);
    try {
      sourceStore.data = createBaseDBData();
      await sourceStore.write();

      const sqliteService = createBackupService({
        getUserDataDir: () => userDataDir,
        getNotesRoot: () => notesRoot,
        getAppVersion: () => '2.3.0',
        getSqliteDatabase: () => sourceStore.getDatabase(),
        getLegacySnapshot: () => sourceStore.data,
        normalizeSnapshot: normalizeTestSnapshot,
        swapMainSqliteFile: async () => {},
        replaceAllLegacySnapshot: async () => {},
        reconcileJournalMirror: async () => {},
        syncFtsAfterRestore: async () => {},
        readSafeStorePrefs: () => ({}),
        writeSafeStorePrefs: () => {},
      });

      const sqliteZipPath = path.join(rootDir, 'sqlite-backup.zip');
      await sqliteService.exportBackupPackage({ targetPath: sqliteZipPath });
      sourceStore.close();

      // Target runtime has getSqliteDatabase() === null (legacy JSON fallback)
      let fallbackSnapshot = normalizeTestSnapshot({ tasks: [], habits: [], journals: {} });
      const fallbackService = createBackupService({
        getUserDataDir: () => userDataDir,
        getNotesRoot: () => notesRoot,
        getAppVersion: () => '2.3.0',
        getSqliteDatabase: () => null,
        getLegacySnapshot: () => fallbackSnapshot,
        normalizeSnapshot: normalizeTestSnapshot,
        swapMainSqliteFile: async () => {
          throw new Error('Should not call swapMainSqliteFile in JSON fallback mode');
        },
        replaceAllLegacySnapshot: async (next) => {
          fallbackSnapshot = next;
        },
        reconcileJournalMirror: async () => {},
        syncFtsAfterRestore: async () => {},
        readSafeStorePrefs: () => ({}),
        writeSafeStorePrefs: () => {},
      });

      const result = await fallbackService.restoreBackupFile(sqliteZipPath);
      expect(result.ok).toBe(true);
      expect(fallbackSnapshot.tasks.some((t) => t.id === 'task-1')).toBe(true);
      expect(result.warnings.some((w) => w.includes('JSON 存储模式'))).toBe(true);
    } finally {
      sourceStore.close();
    }
  });

  it('rejects notes path traversal in inspectBackupFile and restoreBackupFile before touching DB or existing notes', async () => {
    const rootDir = makeTempDir();
    const userDataDir = path.join(rootDir, 'userData');
    const notesRoot = path.join(rootDir, 'Notes');
    fs.mkdirSync(userDataDir, { recursive: true });
    fs.mkdirSync(notesRoot, { recursive: true });
    const existingNotePath = path.join(notesRoot, 'existing.md');
    fs.writeFileSync(existingNotePath, '# keep me safe', 'utf-8');

    const dbPath = path.join(userDataDir, 'lifemanager.db');
    const store = SqliteStore.open(dbPath);
    store.data = createBaseDBData();
    await store.write();
    store.close();

    // First verify legitimate '..todo.md' inside notesRoot is accepted and not misclassified as traversal.
    const validDoubleDotZip = path.join(rootDir, 'double-dot-note.zip');
    fs.writeFileSync(path.join(notesRoot, '..todo.md'), '# valid note', 'utf-8');
    const realService = createBackupService({
      getUserDataDir: () => userDataDir,
      getNotesRoot: () => notesRoot,
      getAppVersion: () => '2.3.0',
      getSqliteDatabase: () => null,
      getLegacySnapshot: () => createBaseDBData(),
      normalizeSnapshot: normalizeTestSnapshot,
      swapMainSqliteFile: async () => {},
      replaceAllLegacySnapshot: async () => {},
      reconcileJournalMirror: async () => {},
      syncFtsAfterRestore: async () => {},
      readSafeStorePrefs: () => ({}),
      writeSafeStorePrefs: () => {},
    });
    await realService.exportBackupPackage({ targetPath: validDoubleDotZip });
    const doubleDotInspect = await realService.inspectBackupFile(validDoubleDotZip);
    expect(doubleDotInspect.valid).toBe(true);

    // Now test traversal entries returned by zip reader before any destructive swap/delete happens.
    const dummyZipPath = path.join(rootDir, 'malicious.zip');
    fs.writeFileSync(dummyZipPath, Buffer.from([0x50, 0x4b, 0x03, 0x04]));

    const swapMock = vi.fn(async () => {});
    const replaceMock = vi.fn(async () => {});
    const fakeSnapshot = createBaseDBData();
    const manifest = {
      formatVersion: BACKUP_FORMAT_VERSION,
      appVersion: '2.3.0',
      exportedAt: new Date().toISOString(),
      storageBackend: 'json',
      schemaVersion: SCHEMA_VERSION,
      secretsExcluded: true,
      summary: {
        tasks: 1,
        habits: 1,
        journals: 1,
        focusLogs: 1,
        weeklyReviews: 1,
        aiChatSessions: 1,
        userProfileFields: 0,
        memoryItems: 0,
        notesFiles: 1,
      },
      entries: {
        'db-snapshot.json': {
          bytes: Buffer.byteLength(JSON.stringify(fakeSnapshot)),
          sha256: crypto.createHash('sha256').update(JSON.stringify(fakeSnapshot)).digest('hex'),
        },
        'notes/../escaped.md': {
          bytes: 4,
          sha256: crypto.createHash('sha256').update('evil').digest('hex'),
        },
      },
    };

    vi.resetModules();
    vi.doMock('./zipArchive', async () => {
      const actual = await vi.importActual<typeof import('./zipArchive')>('./zipArchive');
      return {
        ...actual,
        readZipBuffer: () =>
          new Map<string, Buffer>([
            ['manifest.json', Buffer.from(JSON.stringify(manifest), 'utf-8')],
            ['db-snapshot.json', Buffer.from(JSON.stringify(fakeSnapshot), 'utf-8')],
            ['notes/../escaped.md', Buffer.from('evil', 'utf-8')],
          ]),
      };
    });

    try {
      const { createBackupService: createMockedBackupService } = await import('./backupService');
      const guardedService = createMockedBackupService({
        getUserDataDir: () => userDataDir,
        getNotesRoot: () => notesRoot,
        getAppVersion: () => '2.3.0',
        getSqliteDatabase: () => null,
        getLegacySnapshot: () => fakeSnapshot,
        normalizeSnapshot: normalizeTestSnapshot,
        swapMainSqliteFile: swapMock,
        replaceAllLegacySnapshot: replaceMock,
        reconcileJournalMirror: async () => {},
        syncFtsAfterRestore: async () => {},
        readSafeStorePrefs: () => ({}),
        writeSafeStorePrefs: () => {},
      });

      const inspectResult = await guardedService.inspectBackupFile(dummyZipPath);
      expect(inspectResult.valid).toBe(false);
      expect(inspectResult.error).toContain('非法笔记路径');

      await expect(guardedService.restoreBackupFile(dummyZipPath)).rejects.toThrow(/非法笔记路径/);
      expect(swapMock).not.toHaveBeenCalled();
      expect(replaceMock).not.toHaveBeenCalled();
      expect(fs.readFileSync(existingNotePath, 'utf-8')).toBe('# keep me safe');
      expect(fs.existsSync(path.join(rootDir, 'escaped.md'))).toBe(false);
    } finally {
      vi.doUnmock('./zipArchive');
      vi.resetModules();
    }
  });

  it('retries atomic backup write on transient Windows EPERM rename lock and leaves no .tmp residue (K-2)', async () => {
    const rootDir = makeTempDir('lm-backup-retry-');
    const userDataDir = path.join(rootDir, 'user-data');
    const notesRoot = path.join(rootDir, 'notes');
    fs.mkdirSync(userDataDir, { recursive: true });
    fs.mkdirSync(notesRoot, { recursive: true });

    const targetZip = path.join(rootDir, 'retry-backup.zip');
    const originalRename = fsp.rename.bind(fsp);
    let renameCalls = 0;
    const renameSpy = vi.spyOn(fsp, 'rename').mockImplementation(async (oldPath, newPath) => {
      renameCalls += 1;
      if (renameCalls === 1) {
        const err = new Error('transient EPERM lock') as NodeJS.ErrnoException;
        err.code = 'EPERM';
        throw err;
      }
      return originalRename(oldPath, newPath);
    });

    try {
      const snapshot = createBaseDBData();
      const service = createBackupService({
        getUserDataDir: () => userDataDir,
        getNotesRoot: () => notesRoot,
        getAppVersion: () => '2.3.0',
        getSqliteDatabase: () => null,
        getLegacySnapshot: () => snapshot,
        normalizeSnapshot: normalizeTestSnapshot,
        swapMainSqliteFile: async () => {},
        replaceAllLegacySnapshot: async () => {},
        reconcileJournalMirror: async () => {},
        syncFtsAfterRestore: async () => {},
        readSafeStorePrefs: () => ({}),
        writeSafeStorePrefs: () => {},
      });

      const exported = await service.exportBackupPackage({ targetPath: targetZip });
      expect(exported.filePath).toBe(path.resolve(targetZip));
      expect(renameCalls).toBe(2);
      expect(fs.existsSync(targetZip)).toBe(true);
      const leftoverTmp = fs.readdirSync(rootDir).filter((name) => name.includes('.tmp'));
      expect(leftoverTmp).toEqual([]);
    } finally {
      renameSpy.mockRestore();
    }
  });

  it('sanitizes aiWebSearchConfig in backup store prefs and leaves no .tmp residue when restoring notes (N-1, N-2)', async () => {
    expect(
      sanitizeSafeStorePrefs({
        aiWebSearchConfig: {
          enabled: true,
          provider: 'tavily',
          endpoint: 'http://127.0.0.1:43120/v1/tools/call',
          injectedExtra: 'should-drop',
        },
      }),
    ).toEqual({
      aiWebSearchConfig: {
        enabled: true,
        provider: 'tavily',
      },
    });

    expect(
      sanitizeSafeStorePrefs({
        aiWebSearchConfig: {
          enabled: true,
          provider: 'tavily',
          endpoint: 'https://tavily.example.com/search',
          injectedExtra: 'drop-me',
        },
      }),
    ).toEqual({
      aiWebSearchConfig: {
        enabled: true,
        provider: 'tavily',
        endpoint: 'https://tavily.example.com/search',
      },
    });

    const rootDir = makeTempDir('lm-backup-notes-atomic-');
    const sourceUserData = path.join(rootDir, 'src-data');
    const sourceNotes = path.join(rootDir, 'src-notes');
    const destUserData = path.join(rootDir, 'dst-data');
    const destNotes = path.join(rootDir, 'dst-notes');
    fs.mkdirSync(sourceUserData, { recursive: true });
    fs.mkdirSync(path.join(sourceNotes, '.lifemanager'), { recursive: true });
    fs.mkdirSync(destUserData, { recursive: true });
    fs.mkdirSync(destNotes, { recursive: true });
    fs.writeFileSync(path.join(sourceNotes, 'demo.md'), '# 原子恢复笔记', 'utf-8');
    fs.writeFileSync(
      path.join(sourceNotes, '.lifemanager', 'note-meta.json'),
      JSON.stringify({ version: 1, docs: { 'demo.md': { tags: ['安全'] } } }),
      'utf-8',
    );

    const snapshot = createBaseDBData();
    const srcService = createBackupService({
      getUserDataDir: () => sourceUserData,
      getNotesRoot: () => sourceNotes,
      getAppVersion: () => '2.3.0',
      getSqliteDatabase: () => null,
      getLegacySnapshot: () => snapshot,
      normalizeSnapshot: normalizeTestSnapshot,
      swapMainSqliteFile: async () => {},
      replaceAllLegacySnapshot: async () => {},
      reconcileJournalMirror: async () => {},
      syncFtsAfterRestore: async () => {},
      readSafeStorePrefs: () => ({}),
      writeSafeStorePrefs: () => {},
    });
    const backupZip = path.join(rootDir, 'notes-backup.zip');
    await srcService.exportBackupPackage({ targetPath: backupZip });

    const dstService = createBackupService({
      getUserDataDir: () => destUserData,
      getNotesRoot: () => destNotes,
      getAppVersion: () => '2.3.0',
      getSqliteDatabase: () => null,
      getLegacySnapshot: () => snapshot,
      normalizeSnapshot: normalizeTestSnapshot,
      swapMainSqliteFile: async () => {},
      replaceAllLegacySnapshot: async () => {},
      reconcileJournalMirror: async () => {},
      syncFtsAfterRestore: async () => {},
      readSafeStorePrefs: () => ({}),
      writeSafeStorePrefs: () => {},
    });
    const restored = await dstService.restoreBackupFile(backupZip);
    expect(restored.ok).toBe(true);
    expect(fs.readFileSync(path.join(destNotes, 'demo.md'), 'utf-8')).toBe('# 原子恢复笔记');
    expect(fs.readdirSync(destNotes).filter((name) => name.includes('.tmp'))).toEqual([]);
    expect(
      fs.readdirSync(path.join(destNotes, '.lifemanager')).filter((name) => name.includes('.tmp')),
    ).toEqual([]);
  });

  it('RC-5: excludes soft-forgotten memories from summary.memoryItems and falls back cleanly on legacy v2 DB without deleted_at', async () => {
    const rootDir = makeTempDir('lm-backup-soft-forget-');
    const userDataDir = path.join(rootDir, 'userData');
    const notesRoot = path.join(rootDir, 'Notes');
    fs.mkdirSync(userDataDir, { recursive: true });
    fs.mkdirSync(notesRoot, { recursive: true });

    const dbPath = path.join(userDataDir, 'lifemanager.db');
    const store = SqliteStore.open(dbPath);
    try {
      store.data = createBaseDBData();
      await store.write();

      const repo = createAgentMemoryRepository(store.getDatabase());
      repo.addMemoryItem({
        id: 'mem-live-1',
        memoryType: 'semantic',
        domain: 'study',
        title: '保留记忆',
        content: '应该计入备份统计',
      });
      const softTarget = repo.addMemoryItem({
        id: 'mem-soft-1',
        memoryType: 'semantic',
        domain: 'study',
        title: '已软遗忘记忆',
        content: '不应计入有效记忆统计',
      });
      const softRes = repo.softForgetMemoryItem!(softTarget.id, {
        reason: '测试软遗忘统计排除',
        nowIso: '2026-12-22T08:00:00.000Z',
      });
      expect(softRes.ok).toBe(true);

      const service = createBackupService({
        getUserDataDir: () => userDataDir,
        getNotesRoot: () => notesRoot,
        getAppVersion: () => '2.3.0',
        getSqliteDatabase: () => store.getDatabase(),
        getLegacySnapshot: () => store.data,
        normalizeSnapshot: normalizeTestSnapshot,
        swapMainSqliteFile: async () => {},
        replaceAllLegacySnapshot: async () => {},
        reconcileJournalMirror: async () => {},
        syncFtsAfterRestore: async () => {},
        readSafeStorePrefs: () => ({}),
        writeSafeStorePrefs: () => {},
      });

      const zipPath = path.join(rootDir, 'soft-forget-backup.zip');
      const exported = await service.exportBackupPackage({ targetPath: zipPath });
      expect(exported.summary.memoryItems).toBe(1);
    } finally {
      store.close();
    }

    // Legacy v2 SQLite DB without deleted_at column on memory_items
    const legacyDir = makeTempDir('lm-backup-legacy-v2-');
    const legacyDbPath = path.join(legacyDir, 'legacy.db');
    const legacyDb = new Database(legacyDbPath);
    try {
      const { SCHEMA_DDL } = await import('../storage/schema');
      for (const ddl of SCHEMA_DDL) {
        if (ddl.includes('CREATE TABLE IF NOT EXISTS "memory_items"')) {
          legacyDb.exec(ddl.replace(/\s*deleted_at TEXT,\r?\n/, '\n'));
        } else {
          legacyDb.exec(ddl);
        }
      }
      legacyDb
        .prepare(`INSERT OR REPLACE INTO meta (key, value) VALUES ('schema_version', '2')`)
        .run();
      legacyDb
        .prepare(`
          INSERT INTO "memory_items" (
            id, memory_type, domain, title, content, segmented_text, tags_json,
            valid_from, valid_to, created_at, invalid_at, superseded_by, status,
            importance, confidence, evidence_count, last_accessed_at, last_confirmed_at,
            pinned, authority, privacy_level, embedding_blob
          ) VALUES (
            'legacy-mem-1', 'semantic', 'study', '老库有效记忆', '测试老库无 deleted_at 统计',
            '老库 有效 记忆', '[]', '2026-10-01T00:00:00.000Z', NULL, '2026-10-01T00:00:00.000Z',
            NULL, NULL, 'active', 5, 0.8, 1, NULL, '2026-10-01T00:00:00.000Z',
            0, 'ai_inferred', 'standard', NULL
          )
        `)
        .run();

      const legacyService = createBackupService({
        getUserDataDir: () => legacyDir,
        getNotesRoot: () => notesRoot,
        getAppVersion: () => '2.3.0',
        getSqliteDatabase: () => legacyDb,
        getLegacySnapshot: () => createBaseDBData(),
        normalizeSnapshot: normalizeTestSnapshot,
        swapMainSqliteFile: async () => {},
        replaceAllLegacySnapshot: async () => {},
        reconcileJournalMirror: async () => {},
        syncFtsAfterRestore: async () => {},
        readSafeStorePrefs: () => ({}),
        writeSafeStorePrefs: () => {},
      });

      const legacyZip = path.join(legacyDir, 'legacy-v2.zip');
      const legacyExported = await legacyService.exportBackupPackage({ targetPath: legacyZip });
      expect(legacyExported.summary.memoryItems).toBe(1);
    } finally {
      legacyDb.close();
    }
  });
});
