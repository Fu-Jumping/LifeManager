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
      status: 'completed',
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
      source: 'ai-assistant',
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
      const virtualEntries = new Map<string, Buffer>([
        ['manifest.json', Buffer.from(JSON.stringify(manifest), 'utf-8')],
        ['db-snapshot.json', Buffer.from(JSON.stringify(fakeSnapshot), 'utf-8')],
        ['notes/../escaped.md', Buffer.from('evil', 'utf-8')],
      ]);
      const toMetaEntries = () => {
        const entries = new Map<string, any>();
        let totalUncompressedBytes = 0;
        for (const [name, buf] of virtualEntries.entries()) {
          totalUncompressedBytes += buf.length;
          entries.set(name, {
            name,
            method: 0,
            crc32: 0,
            compressedSize: buf.length,
            uncompressedSize: buf.length,
            dataOffset: 0,
          });
        }
        return { totalUncompressedBytes, entries };
      };
      return {
        ...actual,
        readZipBuffer: () => virtualEntries,
        readZipIndexFromFile: async () => toMetaEntries(),
        extractZipEntryToBuffer: async (_zipPath: string, meta: { name: string }) =>
          virtualEntries.get(meta.name) ?? Buffer.alloc(0),
        hashZipEntrySha256: async (_zipPath: string, meta: { name: string }) => {
          const buf = virtualEntries.get(meta.name) ?? Buffer.alloc(0);
          return {
            bytes: buf.length,
            sha256: crypto.createHash('sha256').update(buf).digest('hex'),
          };
        },
        extractZipEntryToFile: async (_zipPath: string, meta: { name: string }, destPath: string) => {
          const buf = virtualEntries.get(meta.name) ?? Buffer.alloc(0);
          fs.mkdirSync(path.dirname(destPath), { recursive: true });
          fs.writeFileSync(destPath, buf);
        },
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
      expect(exported.summary?.memoryItems).toBe(1);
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
      expect(legacyExported.summary?.memoryItems).toBe(1);
    } finally {
      legacyDb.close();
    }
  });

  it('STOR-6: exportBackupPackage fails early with clear Chinese error before writing file when ZIP entry/byte limits are exceeded', async () => {
    const rootDir = makeTempDir('lm-backup-stor6-limits-');
    const userDataDir = path.join(rootDir, 'userData');
    const notesRoot = path.join(rootDir, 'Notes');
    fs.mkdirSync(userDataDir, { recursive: true });
    fs.mkdirSync(notesRoot, { recursive: true });

    // Create 5 note files (exceeds test maxEntries: 6 once db + prefs + manifest = 3 are added)
    for (let i = 0; i < 5; i += 1) {
      fs.writeFileSync(path.join(notesRoot, `note-${i}.md`), `# Note ${i}`, 'utf-8');
    }

    const entryLimitedService = createBackupService({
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
      zipLimits: { maxEntries: 6, maxTotalBytes: 1024 * 1024 },
    });

    const entryOutPath = path.join(rootDir, 'too-many-entries.zip');
    await expect(
      entryLimitedService.exportBackupPackage({ targetPath: entryOutPath }),
    ).rejects.toThrow(/超过安全上限/);
    expect(fs.existsSync(entryOutPath)).toBe(false);

    // Byte limit test with large attachment in notesRoot
    const byteNotesRoot = path.join(rootDir, 'BigNotes');
    fs.mkdirSync(byteNotesRoot, { recursive: true });
    fs.writeFileSync(path.join(byteNotesRoot, 'huge.bin'), Buffer.alloc(16 * 1024, 0xab));

    const byteLimitedService = createBackupService({
      getUserDataDir: () => userDataDir,
      getNotesRoot: () => byteNotesRoot,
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
      zipLimits: { maxEntries: 100, maxTotalBytes: 8 * 1024 },
    });

    const byteOutPath = path.join(rootDir, 'too-many-bytes.zip');
    await expect(
      byteLimitedService.exportBackupPackage({ targetPath: byteOutPath }),
    ).rejects.toThrow(/解压后总大小超过/);
    expect(fs.existsSync(byteOutPath)).toBe(false);
  });

  it('STOR-6: rejects case-insensitive duplicate note paths in inspectBackupFile and restoreBackupFile before modifying data', async () => {
    const rootDir = makeTempDir('lm-backup-stor6-case-');
    const userDataDir = path.join(rootDir, 'userData');
    const notesRoot = path.join(rootDir, 'Notes');
    fs.mkdirSync(userDataDir, { recursive: true });
    fs.mkdirSync(notesRoot, { recursive: true });
    fs.writeFileSync(path.join(notesRoot, 'safe.md'), '# untouched', 'utf-8');

    const fakeSnapshot = createBaseDBData();
    const snapshotBytes = Buffer.from(JSON.stringify(fakeSnapshot), 'utf-8');
    const upperBytes = Buffer.from('# Upper Plan', 'utf-8');
    const lowerBytes = Buffer.from('# Lower Plan', 'utf-8');
    const sha256 = (b: Buffer) => crypto.createHash('sha256').update(b).digest('hex');

    const manifest = {
      formatVersion: BACKUP_FORMAT_VERSION,
      appVersion: '2.3.0',
      exportedAt: new Date().toISOString(),
      storageBackend: 'json',
      schemaVersion: SCHEMA_VERSION,
      secretsExcluded: true,
      summary: {
        tasks: 1, habits: 1, journals: 1, focusLogs: 1, weeklyReviews: 1,
        aiChatSessions: 1, userProfileFields: 0, memoryItems: 0, notesFiles: 2,
      },
      entries: {
        'db-snapshot.json': { bytes: snapshotBytes.length, sha256: sha256(snapshotBytes) },
        'notes/Plan.md': { bytes: upperBytes.length, sha256: sha256(upperBytes) },
        'notes/plan.md': { bytes: lowerBytes.length, sha256: sha256(lowerBytes) },
      },
    };

    const dummyZipPath = path.join(rootDir, 'case-collision.zip');
    fs.writeFileSync(dummyZipPath, Buffer.from([0x50, 0x4b, 0x03, 0x04]));
    const replaceMock = vi.fn(async () => {});

    vi.resetModules();
    vi.doMock('./zipArchive', async () => {
      const actual = await vi.importActual<typeof import('./zipArchive')>('./zipArchive');
      const virtualEntries = new Map<string, Buffer>([
        ['manifest.json', Buffer.from(JSON.stringify(manifest), 'utf-8')],
        ['db-snapshot.json', snapshotBytes],
        ['notes/Plan.md', upperBytes],
        ['notes/plan.md', lowerBytes],
      ]);
      const toMetaEntries = () => {
        const entries = new Map<string, any>();
        let totalUncompressedBytes = 0;
        for (const [name, buf] of virtualEntries.entries()) {
          totalUncompressedBytes += buf.length;
          entries.set(name, {
            name,
            method: 0,
            crc32: 0,
            compressedSize: buf.length,
            uncompressedSize: buf.length,
            dataOffset: 0,
          });
        }
        return { totalUncompressedBytes, entries };
      };
      return {
        ...actual,
        readZipBuffer: () => virtualEntries,
        readZipIndexFromFile: async () => toMetaEntries(),
        extractZipEntryToBuffer: async (_zipPath: string, meta: { name: string }) =>
          virtualEntries.get(meta.name) ?? Buffer.alloc(0),
        hashZipEntrySha256: async (_zipPath: string, meta: { name: string }) => {
          const buf = virtualEntries.get(meta.name) ?? Buffer.alloc(0);
          return {
            bytes: buf.length,
            sha256: crypto.createHash('sha256').update(buf).digest('hex'),
          };
        },
        extractZipEntryToFile: async (_zipPath: string, meta: { name: string }, destPath: string) => {
          const buf = virtualEntries.get(meta.name) ?? Buffer.alloc(0);
          fs.mkdirSync(path.dirname(destPath), { recursive: true });
          fs.writeFileSync(destPath, buf);
        },
      };
    });

    try {
      const { createBackupService: createMockedBackupService } = await import('./backupService');
      const service = createMockedBackupService({
        getUserDataDir: () => userDataDir,
        getNotesRoot: () => notesRoot,
        getAppVersion: () => '2.3.0',
        getSqliteDatabase: () => null,
        getLegacySnapshot: () => fakeSnapshot,
        normalizeSnapshot: normalizeTestSnapshot,
        swapMainSqliteFile: async () => {},
        replaceAllLegacySnapshot: replaceMock,
        reconcileJournalMirror: async () => {},
        syncFtsAfterRestore: async () => {},
        readSafeStorePrefs: () => ({}),
        writeSafeStorePrefs: () => {},
      });

      const inspectRes = await service.inspectBackupFile(dummyZipPath);
      expect(inspectRes.valid).toBe(false);
      expect(inspectRes.error).toContain('仅大小写不同');

      await expect(service.restoreBackupFile(dummyZipPath)).rejects.toThrow(/仅大小写不同/);
      expect(replaceMock).not.toHaveBeenCalled();
      expect(fs.readFileSync(path.join(notesRoot, 'safe.md'), 'utf-8')).toBe('# untouched');
    } finally {
      vi.doUnmock('./zipArchive');
      vi.resetModules();
    }
  });

  it('STOR-6: handles oversized live Notes workspace during pre-restore snapshot and rolls back SQLite + Notes + prefs cleanly via staged local copy on mid-restore failure', async () => {
    const rootDir = makeTempDir('lm-backup-stor6-rollback-');
    const sourceUserData = path.join(rootDir, 'srcUserData');
    const sourceNotes = path.join(rootDir, 'srcNotes');
    const liveUserData = path.join(rootDir, 'liveUserData');
    const liveNotes = path.join(rootDir, 'liveNotes');
    fs.mkdirSync(sourceUserData, { recursive: true });
    fs.mkdirSync(sourceNotes, { recursive: true });
    fs.mkdirSync(liveUserData, { recursive: true });
    fs.mkdirSync(liveNotes, { recursive: true });

    // 1. Export a small valid SQLite ZIP backup representing target restore state
    const sourceDbPath = path.join(sourceUserData, 'lifemanager.db');
    const sourceStore = SqliteStore.open(sourceDbPath);
    const smallBackupZip = path.join(rootDir, 'small-valid-backup.zip');
    try {
      sourceStore.data = normalizeTestSnapshot({
        tasks: [
          {
            id: 'task-restored',
            title: '待恢复的新任务',
            status: 'todo',
            isDailyPlan: false,
            timeSpent: 0,
            createdAt: '2026-12-01T00:00:00.000Z',
            updatedAt: '2026-12-01T00:00:00.000Z',
          },
        ],
        habits: [],
        journals: {},
      });
      await sourceStore.write();
      fs.writeFileSync(path.join(sourceNotes, 'restored.md'), '# Restored Note', 'utf-8');
      fs.writeFileSync(path.join(sourceNotes, 'new-asset.png'), 'newpng', 'utf-8');

      const exporter = createBackupService({
        getUserDataDir: () => sourceUserData,
        getNotesRoot: () => sourceNotes,
        getAppVersion: () => '2.3.0',
        getSqliteDatabase: () => sourceStore.getDatabase(),
        getLegacySnapshot: () => sourceStore.data,
        normalizeSnapshot: normalizeTestSnapshot,
        swapMainSqliteFile: async () => {},
        replaceAllLegacySnapshot: async () => {},
        reconcileJournalMirror: async () => {},
        syncFtsAfterRestore: async () => {},
        readSafeStorePrefs: () => ({
          aiWebSearchConfig: { enabled: true, provider: 'tavily' },
        }),
        writeSafeStorePrefs: () => {},
      });
      await exporter.exportBackupPackage({ targetPath: smallBackupZip });
    } finally {
      sourceStore.close();
    }

    // 2. Prepare live SQLite DB + oversized binary attachment in liveNotes exceeding zipLimits.maxTotalBytes
    const liveDbPath = path.join(liveUserData, 'lifemanager.db');
    let liveStore = SqliteStore.open(liveDbPath);
    try {
      liveStore.data = normalizeTestSnapshot({
        tasks: [
          {
            id: 'task-live-original',
            title: '恢复前原有任务',
            status: 'todo',
            isDailyPlan: true,
            timeSpent: 15,
            createdAt: '2026-12-10T00:00:00.000Z',
            updatedAt: '2026-12-10T00:00:00.000Z',
          },
        ],
        habits: [],
        journals: {},
      });
      await liveStore.write();

      const liveDbSize = fs.statSync(liveDbPath).size;
      const zipTotalLimit = liveDbSize + 128 * 1024;
      // Large binary attachment exceeds zipTotalLimit so full exportBackupPackage rejects with ZipLimitError
      const hugeAttachment = Buffer.alloc(zipTotalLimit + 64 * 1024, 0x5a);
      fs.writeFileSync(path.join(liveNotes, 'huge-video-attachment.bin'), hugeAttachment);
      fs.writeFileSync(path.join(liveNotes, 'live-original.md'), '# 原有笔记内容', 'utf-8');

      let livePrefs: BackupSafeStorePrefs = {
        aiWebSearchConfig: { enabled: false, provider: 'native' },
      };

      // Fail mid-restore AFTER DB swap, Notes mutation, and prefs mutation (simulating post-write lock/error)
      let failOnce = true;
      const failingReconcile = vi.fn(async () => {
        if (failOnce) {
          failOnce = false;
          // Also corrupt any pre-restore ZIP on disk to prove rollback succeeds via staged local copy rather than failing in readZipBuffer
          const backupsDir = path.join(liveUserData, 'backups');
          for (const name of fs.readdirSync(backupsDir)) {
            if (name.endsWith('.zip')) {
              fs.writeFileSync(path.join(backupsDir, name), Buffer.from('corrupted-zip'));
            }
          }
          throw new Error('EBUSY: simulated post-swap failure');
        }
      });

      const liveService = createBackupService({
        getUserDataDir: () => liveUserData,
        getNotesRoot: () => liveNotes,
        getAppVersion: () => '2.3.0',
        getSqliteDatabase: () => liveStore.getDatabase(),
        getLegacySnapshot: () => liveStore.data,
        normalizeSnapshot: normalizeTestSnapshot,
        swapMainSqliteFile: async (srcPath) => {
          liveStore.close();
          await fsp.copyFile(srcPath, liveDbPath);
          liveStore = SqliteStore.open(liveDbPath);
        },
        replaceAllLegacySnapshot: async (snap) => {
          liveStore.data = snap;
          await liveStore.write();
        },
        reconcileJournalMirror: failingReconcile,
        syncFtsAfterRestore: async () => {},
        readSafeStorePrefs: () => livePrefs,
        writeSafeStorePrefs: (next) => {
          livePrefs = { ...next };
        },
        zipLimits: { maxEntries: 500, maxTotalBytes: zipTotalLimit },
      });

      // Direct export on oversized workspace must fail cleanly
      await expect(
        liveService.exportBackupPackage({ targetPath: path.join(rootDir, 'should-fail.zip') }),
      ).rejects.toThrow(/解压后总大小超过/);

      // Mid-restore failure must roll back SQLite DB, Notes, and Prefs via staged local copy without split-brain
      await expect(liveService.restoreBackupFile(smallBackupZip)).rejects.toThrow(/EBUSY/);

      expect(liveStore.data.tasks.map((t) => t.id)).toEqual(['task-live-original']);
      expect(fs.readFileSync(path.join(liveNotes, 'live-original.md'), 'utf-8')).toBe('# 原有笔记内容');
      expect(fs.existsSync(path.join(liveNotes, 'restored.md'))).toBe(false);
      expect(fs.existsSync(path.join(liveNotes, 'new-asset.png'))).toBe(false);
      expect(fs.statSync(path.join(liveNotes, 'huge-video-attachment.bin')).size).toBe(
        hugeAttachment.length,
      );
      expect(livePrefs).toEqual({
        aiWebSearchConfig: { enabled: false, provider: 'native' },
      });

      // Now allow restore to succeed on the oversized live workspace: degraded pre-restore ZIP is valid & inspectable
      const restored = await liveService.restoreBackupFile(smallBackupZip);
      expect(restored.ok).toBe(true);
      expect(restored.warnings.some((w) => w.includes('超出单包上限'))).toBe(true);
      expect(liveStore.data.tasks.map((t) => t.id)).toEqual(['task-restored']);
      expect(fs.readFileSync(path.join(liveNotes, 'restored.md'), 'utf-8')).toBe('# Restored Note');
      expect(fs.existsSync(path.join(liveNotes, 'huge-video-attachment.bin'))).toBe(true);
      const preRestoreInspect = await liveService.inspectBackupFile(restored.preRestoreBackupPath);
      expect(preRestoreInspect.valid).toBe(true);
      expect(preRestoreInspect.summary?.tasks).toBe(1);
    } finally {
      liveStore.close();
    }
  });

  it('STOR-6: surfaces explicit rollback error instead of silently abandoning rollback when both staged and ZIP DB rollback fail', async () => {
    const rootDir = makeTempDir('lm-backup-stor6-rollback-surface-');
    const userDataDir = path.join(rootDir, 'userData');
    const notesRoot = path.join(rootDir, 'Notes');
    fs.mkdirSync(userDataDir, { recursive: true });
    fs.mkdirSync(notesRoot, { recursive: true });

    let liveSnapshot = createBaseDBData();
    let replaceCalls = 0;
    const service = createBackupService({
      getUserDataDir: () => userDataDir,
      getNotesRoot: () => notesRoot,
      getAppVersion: () => '2.3.0',
      getSqliteDatabase: () => null,
      getLegacySnapshot: () => liveSnapshot,
      normalizeSnapshot: normalizeTestSnapshot,
      swapMainSqliteFile: async () => {},
      replaceAllLegacySnapshot: async (next) => {
        replaceCalls += 1;
        if (replaceCalls === 1) {
          liveSnapshot = next;
          return;
        }
        throw new Error('disk full during DB rollback');
      },
      reconcileJournalMirror: async () => {
        throw new Error('reconcile failed after swap');
      },
      syncFtsAfterRestore: async () => {},
      readSafeStorePrefs: () => ({}),
      writeSafeStorePrefs: () => {},
    });

    const jsonBackupPath = path.join(rootDir, 'snap.json');
    await service.exportJsonSnapshot({ targetPath: jsonBackupPath });

    await expect(service.restoreBackupFile(jsonBackupPath)).rejects.toThrow(
      /自动回滚未能完全成功.*数据库回滚失败/,
    );
  });

  it('STOR-7: deduplicates duplicate entity IDs (including numeric vs string IDs) across all 15 non-sync collections during JSON inspect and real SQLite restore', async () => {
    const rootDir = makeTempDir('lm-backup-stor7-dedup-');
    const userDataDir = path.join(rootDir, 'userData');
    const notesRoot = path.join(rootDir, 'Notes');
    fs.mkdirSync(userDataDir, { recursive: true });
    fs.mkdirSync(notesRoot, { recursive: true });

    const dbPath = path.join(userDataDir, 'lifemanager.db');
    const store = SqliteStore.open(dbPath);
    try {
      const jsonWithDuplicates = {
        tasks: [
          {
            id: 1,
            title: '数字ID旧任务',
            status: 'todo',
            isDailyPlan: false,
            timeSpent: 0,
            createdAt: '2026-11-01T00:00:00.000Z',
            updatedAt: '2026-11-01T00:00:00.000Z',
          },
          {
            id: '1',
            title: '字符串ID新任务',
            status: 'done',
            isDailyPlan: true,
            timeSpent: 20,
            createdAt: '2026-11-01T00:00:00.000Z',
            updatedAt: '2026-12-01T00:00:00.000Z',
          },
          {
            id: 'dup-task',
            title: '新版本在前',
            status: 'todo',
            isDailyPlan: false,
            timeSpent: 5,
            createdAt: '2026-12-05T00:00:00.000Z',
            updatedAt: '2026-12-05T00:00:00.000Z',
          },
          {
            id: 'dup-task',
            title: '旧版本在后',
            status: 'todo',
            isDailyPlan: false,
            timeSpent: 0,
            createdAt: '2026-11-05T00:00:00.000Z',
            updatedAt: '2026-11-05T00:00:00.000Z',
          },
        ],
        taskOccurrences: [
          { id: 'occ-1', taskId: '1', occurrenceDate: '2026-12-01', updatedAt: '2026-12-01T00:00:00.000Z' },
          { id: 'occ-1', taskId: '1', occurrenceDate: '2026-12-01', statusOverride: 'completed', updatedAt: '2026-12-02T00:00:00.000Z' },
        ],
        habits: [
          { id: 7, title: '旧习惯', type: 'boolean', goal: 1, unit: '次', frequency: { type: 'daily' }, archived: false, createdAt: '2026-11-01T00:00:00.000Z' },
          { id: '7', title: '新习惯', type: 'boolean', goal: 1, unit: '次', frequency: { type: 'daily' }, archived: false, createdAt: '2026-12-01T00:00:00.000Z' },
        ],
        habitRecords: [
          { id: 'hr-1', habitId: '7', date: '2026-12-01', value: 0, completed: false },
          { id: 'hr-1', habitId: '7', date: '2026-12-01', value: 1, completed: true },
        ],
        focusLogs: [
          { id: 99, date: '2026-12-01', duration: 10, tag: '旧' },
          { id: '99', date: '2026-12-01', duration: 25, tag: '新' },
        ],
        progressRecords: [
          { id: 'pr-1', taskId: '1', date: '2026-12-01', unitType: 'minute', delta: 5 },
          { id: 'pr-1', taskId: '1', date: '2026-12-01', unitType: 'minute', delta: 20 },
        ],
        countdowns: [
          { id: 'cd-1', title: '旧倒数日', targetDate: '2026-12-31' },
          { id: 'cd-1', title: '新倒数日', targetDate: '2026-12-31' },
        ],
        reflectionLetters: [
          { id: 'rl-1', weekStart: '2026-12-01', encouragement: 'old', updatedAt: '2026-12-01T00:00:00.000Z' },
          { id: 'rl-1', weekStart: '2026-12-01', encouragement: 'new', updatedAt: '2026-12-02T00:00:00.000Z' },
        ],
        aiMemoryCards: [
          { id: 'mc-1', title: 'old' },
          { id: 'mc-1', title: 'new' },
        ],
        aiChatSessions: [
          { id: 's-1', title: 'old', updatedAt: '2026-12-01T00:00:00.000Z' },
          { id: 's-1', title: 'new', updatedAt: '2026-12-02T00:00:00.000Z' },
        ],
        aiChatMessages: [
          { id: 'm-1', sessionId: 's-1', text: 'old' },
          { id: 'm-1', sessionId: 's-1', text: 'new' },
        ],
        aiActionProposals: [
          { id: 'p-1', title: 'old' },
          { id: 'p-1', title: 'new' },
        ],
        aiActionExecutions: [
          { id: 'e-1', executedAt: '2026-12-01T00:00:00.000Z', resultSummary: 'old' },
          { id: 'e-1', executedAt: '2026-12-02T00:00:00.000Z', resultSummary: 'new' },
        ],
        aiAssistantProfiles: [
          { id: 'prof-1', name: 'old' },
          { id: 'prof-1', name: 'new' },
        ],
        aiExternalToolConfigs: [
          { id: 'tool-1', name: 'old', enabled: false },
          { id: 'tool-1', name: 'new', enabled: true },
        ],
        journals: {},
      };

      const jsonPath = path.join(rootDir, 'dup-ids.json');
      fs.writeFileSync(jsonPath, JSON.stringify(jsonWithDuplicates, null, 2), 'utf-8');

      const service = createBackupService({
        getUserDataDir: () => userDataDir,
        getNotesRoot: () => notesRoot,
        getAppVersion: () => '2.3.0',
        getSqliteDatabase: () => store.getDatabase(),
        getLegacySnapshot: () => store.data,
        normalizeSnapshot: normalizeTestSnapshot,
        swapMainSqliteFile: async () => {},
        replaceAllLegacySnapshot: async (snapshot) => {
          store.data = snapshot;
          // Real SqliteStore.write() enforces UNIQUE(ext_id) across all 23 entity tables!
          await store.write();
        },
        reconcileJournalMirror: async () => {},
        syncFtsAfterRestore: async () => {},
        readSafeStorePrefs: () => ({}),
        writeSafeStorePrefs: () => {},
      });

      const inspectRes = await service.inspectBackupFile(jsonPath);
      expect(inspectRes.valid).toBe(true);
      expect(inspectRes.summary?.tasks).toBe(2);
      expect(inspectRes.summary?.habits).toBe(1);
      expect(inspectRes.summary?.focusLogs).toBe(1);
      expect(inspectRes.summary?.aiChatSessions).toBe(1);

      const restoreRes = await service.restoreBackupFile(jsonPath);
      expect(restoreRes.ok).toBe(true);

      // Reopen real SQLite DB to verify persisted deduplicated records
      store.close();
      const reopened = SqliteStore.open(dbPath);
      try {
        expect(reopened.data.tasks).toHaveLength(2);
        expect(reopened.data.tasks.find((t) => t.id === '1')?.title).toBe('字符串ID新任务');
        expect(reopened.data.tasks.find((t) => t.id === 'dup-task')?.title).toBe('新版本在前');
        expect(reopened.data.habits).toHaveLength(1);
        expect(reopened.data.habits[0]?.id).toBe('7');
        expect(reopened.data.habits[0]?.title).toBe('新习惯');
        expect(reopened.data.focusLogs).toHaveLength(1);
        expect(reopened.data.focusLogs[0]?.id).toBe('99');
        expect(reopened.data.focusLogs[0]?.duration).toBe(25);
        expect(reopened.data.aiChatSessions).toHaveLength(1);
        expect(reopened.data.aiChatSessions?.[0]?.title).toBe('new');
        expect(reopened.data.reflectionLetters).toHaveLength(1);
        expect(reopened.data.reflectionLetters?.[0]?.encouragement).toBe('new');
      } finally {
        reopened.close();
      }
    } finally {
      store.close();
    }
  });

  it('STOR-10: rejects SQLite backups missing or with invalid meta.schema_version in inspectBackupFile and restoreBackupFile before creating pre-restore backup or swapping DB', async () => {
    const rootDir = makeTempDir('lm-backup-stor10-schema-ver-');
    const userDataDir = path.join(rootDir, 'userData');
    const notesRoot = path.join(rootDir, 'Notes');
    fs.mkdirSync(userDataDir, { recursive: true });
    fs.mkdirSync(notesRoot, { recursive: true });

    const dbPath = path.join(userDataDir, 'lifemanager.db');
    const store = SqliteStore.open(dbPath);
    try {
      store.data = createBaseDBData();
      await store.write();

      const swapMock = vi.fn(async () => {});
      const service = createBackupService({
        getUserDataDir: () => userDataDir,
        getNotesRoot: () => notesRoot,
        getAppVersion: () => '2.3.0',
        getSqliteDatabase: () => store.getDatabase(),
        getLegacySnapshot: () => store.data,
        normalizeSnapshot: normalizeTestSnapshot,
        swapMainSqliteFile: swapMock,
        replaceAllLegacySnapshot: async () => {},
        reconcileJournalMirror: async () => {},
        syncFtsAfterRestore: async () => {},
        readSafeStorePrefs: () => ({}),
        writeSafeStorePrefs: () => {},
      });

      const validZipPath = path.join(rootDir, 'valid-base.zip');
      await service.exportBackupPackage({ targetPath: validZipPath });
      const baseEntries = readZipBuffer(fs.readFileSync(validZipPath));

      const buildMutatedSqliteZip = (
        fileName: string,
        mutateSqlite: (db: Database.Database) => void,
        mutateManifest?: (manifest: Record<string, unknown>) => void,
      ): string => {
        const tempDbPath = path.join(rootDir, `${fileName}.db`);
        fs.writeFileSync(tempDbPath, baseEntries.get('lifemanager.db')!);
        const sqlite = new Database(tempDbPath);
        try {
          mutateSqlite(sqlite);
        } finally {
          sqlite.close();
        }
        const mutatedBytes = fs.readFileSync(tempDbPath);
        const manifest = JSON.parse(baseEntries.get('manifest.json')!.toString('utf-8'));
        mutateManifest?.(manifest);
        manifest.entries['lifemanager.db'] = {
          bytes: mutatedBytes.length,
          sha256: crypto.createHash('sha256').update(mutatedBytes).digest('hex'),
        };
        const mutatedEntries = new Map(baseEntries);
        mutatedEntries.set('lifemanager.db', mutatedBytes);
        mutatedEntries.set('manifest.json', Buffer.from(JSON.stringify(manifest, null, 2), 'utf-8'));
        const zipPath = path.join(rootDir, `${fileName}.zip`);
        fs.writeFileSync(
          zipPath,
          createZipBuffer([...mutatedEntries.entries()].map(([name, data]) => ({ name, data }))),
        );
        return zipPath;
      };

      // 1. 保留 5 张核心表并通过 quick_check，但删除 meta.schema_version 行
      const missingVersionZip = buildMutatedSqliteZip('missing-schema-version', (db) => {
        db.prepare(`DELETE FROM meta WHERE key = 'schema_version'`).run();
      });
      const missingInspect = await service.inspectBackupFile(missingVersionZip);
      expect(missingInspect.valid).toBe(false);
      expect(missingInspect.error).toContain('meta.schema_version');

      await expect(service.restoreBackupFile(missingVersionZip)).rejects.toThrow(/meta\.schema_version/);
      expect(swapMock).not.toHaveBeenCalled();
      expect(fs.existsSync(path.join(userDataDir, 'backups'))).toBe(false);

      // 2. 非法 schema_version 值：0、负数、非整数、非 JSON、高于当前版本
      const invalidCases: Array<{ label: string; rawValue: string }> = [
        { label: 'zero-version', rawValue: '0' },
        { label: 'negative-version', rawValue: '-2' },
        { label: 'float-version', rawValue: '1.5' },
        { label: 'non-json-version', rawValue: 'not-a-number' },
        { label: 'future-db-version', rawValue: String(SCHEMA_VERSION + 1) },
      ];

      for (const testCase of invalidCases) {
        const badZip = buildMutatedSqliteZip(testCase.label, (db) => {
          db.prepare(`INSERT OR REPLACE INTO meta (key, value) VALUES ('schema_version', ?)`).run(
            testCase.rawValue,
          );
        });
        const badInspect = await service.inspectBackupFile(badZip);
        expect(badInspect.valid, `expected ${testCase.label} to be rejected`).toBe(false);
        await expect(service.restoreBackupFile(badZip)).rejects.toThrow();
        expect(swapMock).not.toHaveBeenCalled();
        expect(fs.existsSync(path.join(userDataDir, 'backups'))).toBe(false);
      }

      // 3. 合法旧版本 v1 (1 <= version <= SCHEMA_VERSION) 且 manifest.schemaVersion 一致时仍允许通过预检
      const validV1Zip = buildMutatedSqliteZip(
        'valid-v1-version',
        (db) => {
          db.prepare(`INSERT OR REPLACE INTO meta (key, value) VALUES ('schema_version', '1')`).run();
        },
        (manifest) => {
          manifest.schemaVersion = 1;
        },
      );
      const v1Inspect = await service.inspectBackupFile(validV1Zip);
      expect(v1Inspect.valid).toBe(true);
    } finally {
      store.close();
    }
  });

  it('T04-05, T04-06 & T11-04: exportJsonSnapshot 走 withDBLock，media 目录随备份导出与回滚恢复', async () => {
    const rootDir = makeTempDir('lm-backup-wpb3-');
    const userDataDir = path.join(rootDir, 'userData');
    const notesDir = path.join(rootDir, 'notes');
    const dbPath = path.join(userDataDir, 'lifemanager.db');
    const mediaDir = path.join(userDataDir, 'media', 'diet');
    fs.mkdirSync(notesDir, { recursive: true });
    fs.mkdirSync(mediaDir, { recursive: true });
    fs.writeFileSync(path.join(notesDir, 'hello.md'), '# Hello', 'utf8');
    const mediaBytes = Buffer.from('fake-png-bytes-for-diet');
    fs.writeFileSync(path.join(mediaDir, 'meal-1.png'), mediaBytes);

    let store: SqliteStore | null = SqliteStore.open(dbPath);
    store.data = createBaseDBData();
    await store.write();
    let safePrefs: BackupSafeStorePrefs = { aiWebSearchConfig: { enabled: false, provider: 'native' } };

    try {
      const withDBLockSpy = vi.fn(async (fn: () => Promise<unknown>) => fn());
      const makeDeps = (
        extra: Partial<Parameters<typeof createBackupService>[0]> = {},
      ): Parameters<typeof createBackupService>[0] => ({
        getUserDataDir: () => userDataDir,
        getNotesRoot: () => notesDir,
        getAppVersion: () => '1.0.0',
        getSqliteDatabase: () => store?.getDatabase() ?? null,
        getLegacySnapshot: () => store?.data ?? createBaseDBData(),
        normalizeSnapshot: (raw: unknown) => raw as DBData,
        swapMainSqliteFile: async (stagedSqlitePath: string) => {
          store?.close();
          fs.copyFileSync(stagedSqlitePath, dbPath);
          store = SqliteStore.open(dbPath);
        },
        replaceAllLegacySnapshot: async () => undefined,
        reconcileJournalMirror: async () => undefined,
        syncFtsAfterRestore: async () => undefined,
        readSafeStorePrefs: () => safePrefs,
        writeSafeStorePrefs: (next: BackupSafeStorePrefs) => {
          safePrefs = next;
        },
        withDBLock: <T>(task: () => Promise<T>) => withDBLockSpy(task) as Promise<T>,
        ...extra,
      });

      const service = createBackupService(makeDeps());

      // T04-05: exportJsonSnapshot runs inside withDBLock
      const jsonOut = path.join(rootDir, 'snapshot.json');
      await service.exportJsonSnapshot({ targetPath: jsonOut });
      expect(withDBLockSpy).toHaveBeenCalledTimes(1);
      expect(fs.existsSync(jsonOut)).toBe(true);

      // T11-04: backup includes media/diet/meal-1.png and restores it after local changes
      const zipOut = path.join(rootDir, 'full-with-media.zip');
      await service.exportBackupPackage({ targetPath: zipOut });
      const inspectRes = await service.inspectBackupFile(zipOut);
      expect(inspectRes.valid).toBe(true);

      // Mutate local media & notes, then restore
      fs.writeFileSync(path.join(mediaDir, 'meal-1.png'), Buffer.from('corrupted-local'));
      fs.writeFileSync(path.join(mediaDir, 'extra.png'), Buffer.from('extra-local'));
      fs.writeFileSync(path.join(notesDir, 'hello.md'), '# Modified');

      await service.restoreBackupFile(zipOut);
      expect(fs.readFileSync(path.join(mediaDir, 'meal-1.png'))).toEqual(mediaBytes);
      expect(fs.readFileSync(path.join(mediaDir, 'extra.png'))).toEqual(Buffer.from('extra-local'));
      expect(fs.readFileSync(path.join(notesDir, 'hello.md'), 'utf8')).toBe('# Hello');

      // T04-06 rollback priority: simulate failure after notes & media overwrite;
      // staged rollback files must be restored FIRST on catch rollback.
      const extraNotePath = path.join(notesDir, 'extra-note.md');
      fs.writeFileSync(extraNotePath, '# Extra');
      const failingReconcileService = createBackupService(
        makeDeps({
          reconcileJournalMirror: async () => {
            throw new Error('MIRROR_SYNC_BOOM');
          },
        }),
      );

      fs.writeFileSync(path.join(notesDir, 'hello.md'), '# Pre-Rollback Content');
      await expect(failingReconcileService.restoreBackupFile(zipOut)).rejects.toThrow(/MIRROR_SYNC_BOOM/);
      expect(fs.readFileSync(path.join(notesDir, 'hello.md'), 'utf8')).toBe('# Pre-Rollback Content');
    } finally {
      try {
        store?.close();
      } catch {
        // already closed by swap
      }
    }
  });

  it('T04-10: stores already-compressed media (.png/.mp4/.mp3) via STORED method and reserves manifest bytes within maxTotalBytes', async () => {
    const rootDir = makeTempDir('lm-backup-t0410-');
    const userDataDir = path.join(rootDir, 'userData');
    const notesDir = path.join(rootDir, 'notes');
    const mediaDir = path.join(userDataDir, 'media', 'diet');
    fs.mkdirSync(notesDir, { recursive: true });
    fs.mkdirSync(mediaDir, { recursive: true });

    // Even highly compressible bytes with .png/.mp4/.mp3 extensions must use STORED (method=0) to avoid wasting deflate CPU
    const fakePng = Buffer.alloc(4096, 0x41);
    const fakeMp4 = Buffer.alloc(4096, 0x42);
    const fakeMd = Buffer.from('# Note\n' + '重复文本行\n'.repeat(100), 'utf8');
    fs.writeFileSync(path.join(notesDir, 'note.md'), fakeMd);
    fs.writeFileSync(path.join(notesDir, 'clip.mp4'), fakeMp4);
    fs.writeFileSync(path.join(mediaDir, 'meal.png'), fakePng);

    const makeService = (maxTotalBytes: number) =>
      createBackupService({
        getUserDataDir: () => userDataDir,
        getNotesRoot: () => notesDir,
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
        zipLimits: { maxEntries: 100, maxTotalBytes },
      });

    const zipOut = path.join(rootDir, 'backup-t0410.zip');
    await makeService(1024 * 1024).exportBackupPackage({ targetPath: zipOut });
    const zipRaw = fs.readFileSync(zipOut);

    const readCompressionMethod = (buf: Buffer, entryName: string): number => {
      const eocdOffset = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
      const cdOffset = buf.readUInt32LE(eocdOffset + 16);
      const totalEntries = buf.readUInt16LE(eocdOffset + 10);
      let pos = cdOffset;
      for (let i = 0; i < totalEntries; i += 1) {
        const method = buf.readUInt16LE(pos + 10);
        const nameLen = buf.readUInt16LE(pos + 28);
        const extraLen = buf.readUInt16LE(pos + 30);
        const commentLen = buf.readUInt16LE(pos + 32);
        const name = buf.subarray(pos + 46, pos + 46 + nameLen).toString('utf8');
        if (name === entryName) return method;
        pos += 46 + nameLen + extraLen + commentLen;
      }
      return -1;
    };

    expect(readCompressionMethod(zipRaw, 'media/diet/meal.png')).toBe(0); // STORED
    expect(readCompressionMethod(zipRaw, 'notes/clip.mp4')).toBe(0); // STORED
    expect(readCompressionMethod(zipRaw, 'notes/note.md')).toBe(8); // DEFLATE

    // When maxTotalBytes leaves zero room for reserved manifest bytes, fail early during collection
    const tightEntries = readZipBuffer(zipRaw);
    let nonManifestBytes = 0;
    for (const [name, data] of tightEntries.entries()) {
      if (name !== 'manifest.json') nonManifestBytes += data.length;
    }
    const tightOut = path.join(rootDir, 'backup-tight.zip');
    await expect(makeService(nonManifestBytes + 100).exportBackupPackage({ targetPath: tightOut })).rejects.toThrow(
      /解压后总大小超过/,
    );
    expect(fs.existsSync(tightOut)).toBe(false);
  });

  it('AUD-091: rejects backup note/media paths exceeding 255-byte segment limit or Windows MAX_PATH before modifying data', async () => {
    const rootDir = makeTempDir('lm-backup-aud091-');
    const userDataDir = path.join(rootDir, 'userData');
    const notesRoot = path.join(rootDir, 'Notes');
    fs.mkdirSync(userDataDir, { recursive: true });
    fs.mkdirSync(notesRoot, { recursive: true });
    fs.writeFileSync(path.join(notesRoot, 'safe.md'), '# untouched', 'utf-8');

    const fakeSnapshot = createBaseDBData();
    const snapshotBytes = Buffer.from(JSON.stringify(fakeSnapshot), 'utf-8');
    const longSegmentBytes = Buffer.from('# too long segment', 'utf-8');
    const longSegmentName = `${'汉'.repeat(90)}.md`; // 273 UTF-8 bytes > 255
    const sha256 = (b: Buffer) => crypto.createHash('sha256').update(b).digest('hex');

    const manifest = {
      formatVersion: BACKUP_FORMAT_VERSION,
      appVersion: '2.3.0',
      exportedAt: new Date().toISOString(),
      storageBackend: 'json',
      schemaVersion: SCHEMA_VERSION,
      secretsExcluded: true,
      summary: {
        tasks: 1, habits: 1, journals: 1, focusLogs: 1, weeklyReviews: 1,
        aiChatSessions: 1, userProfileFields: 0, memoryItems: 0, notesFiles: 1,
      },
      entries: {
        'db-snapshot.json': { bytes: snapshotBytes.length, sha256: sha256(snapshotBytes) },
        [`notes/${longSegmentName}`]: { bytes: longSegmentBytes.length, sha256: sha256(longSegmentBytes) },
      },
    };

    const dummyZipPath = path.join(rootDir, 'long-segment.zip');
    fs.writeFileSync(dummyZipPath, Buffer.from([0x50, 0x4b, 0x03, 0x04]));
    const replaceMock = vi.fn(async () => {});

    vi.resetModules();
    vi.doMock('./zipArchive', async () => {
      const actual = await vi.importActual<typeof import('./zipArchive')>('./zipArchive');
      const virtualEntries = new Map<string, Buffer>([
        ['manifest.json', Buffer.from(JSON.stringify(manifest), 'utf-8')],
        ['db-snapshot.json', snapshotBytes],
        [`notes/${longSegmentName}`, longSegmentBytes],
      ]);
      const toMetaEntries = () => {
        const entries = new Map<string, any>();
        let totalUncompressedBytes = 0;
        for (const [name, buf] of virtualEntries.entries()) {
          totalUncompressedBytes += buf.length;
          entries.set(name, {
            name,
            method: 0,
            crc32: 0,
            compressedSize: buf.length,
            uncompressedSize: buf.length,
            dataOffset: 0,
          });
        }
        return { totalUncompressedBytes, entries };
      };
      return {
        ...actual,
        readZipBuffer: () => virtualEntries,
        readZipIndexFromFile: async () => toMetaEntries(),
        extractZipEntryToBuffer: async (_zipPath: string, meta: { name: string }) =>
          virtualEntries.get(meta.name) ?? Buffer.alloc(0),
        hashZipEntrySha256: async (_zipPath: string, meta: { name: string }) => {
          const buf = virtualEntries.get(meta.name) ?? Buffer.alloc(0);
          return {
            bytes: buf.length,
            sha256: crypto.createHash('sha256').update(buf).digest('hex'),
          };
        },
        extractZipEntryToFile: async (_zipPath: string, meta: { name: string }, destPath: string) => {
          const buf = virtualEntries.get(meta.name) ?? Buffer.alloc(0);
          fs.mkdirSync(path.dirname(destPath), { recursive: true });
          fs.writeFileSync(destPath, buf);
        },
      };
    });

    try {
      const { createBackupService: createMockedBackupService } = await import('./backupService');
      const service = createMockedBackupService({
        getUserDataDir: () => userDataDir,
        getNotesRoot: () => notesRoot,
        getAppVersion: () => '2.3.0',
        getSqliteDatabase: () => null,
        getLegacySnapshot: () => fakeSnapshot,
        normalizeSnapshot: normalizeTestSnapshot,
        swapMainSqliteFile: async () => {},
        replaceAllLegacySnapshot: replaceMock,
        reconcileJournalMirror: async () => {},
        syncFtsAfterRestore: async () => {},
        readSafeStorePrefs: () => ({}),
        writeSafeStorePrefs: () => {},
      });

      const inspectRes = await service.inspectBackupFile(dummyZipPath);
      expect(inspectRes.valid).toBe(false);
      expect(inspectRes.error).toContain('255');

      await expect(service.restoreBackupFile(dummyZipPath)).rejects.toThrow(/255/);
      expect(replaceMock).not.toHaveBeenCalled();
      expect(fs.readFileSync(path.join(notesRoot, 'safe.md'), 'utf-8')).toBe('# untouched');
    } finally {
      vi.doUnmock('./zipArchive');
      vi.resetModules();
    }
  });

  it('LM-001: preserves existing local notes and metadata when restoring a ZIP without notes/ or with notesIncluded=false', async () => {
    const rootDir = makeTempDir('lm-backup-lm001-no-notes-');
    const userDataDir = path.join(rootDir, 'userData');
    const notesRoot = path.join(rootDir, 'Notes');
    const metaDir = path.join(notesRoot, '.lifemanager');
    fs.mkdirSync(userDataDir, { recursive: true });
    fs.mkdirSync(metaDir, { recursive: true });

    fs.writeFileSync(path.join(notesRoot, 'keep-me.md'), '# Existing Local Note', 'utf-8');
    fs.writeFileSync(
      path.join(metaDir, 'note-meta.json'),
      JSON.stringify({ version: 1, docs: { 'keep-me.md': { tags: ['重要'], starred: true } } }),
      'utf-8',
    );

    let liveSnapshot = createBaseDBData();
    liveSnapshot.tasks = [
      {
        id: 'task-original',
        title: '原始任务',
        status: 'todo',
        quadrant: 'q1',
        dateMode: 'single',
        planDate: '2026-12-27',
        isDailyPlan: false,
        estimatedTime: 30,
        timeSpent: 0,
        createdAt: '2026-12-27T00:00:00.000Z',
        updatedAt: '2026-12-27T00:00:00.000Z',
      },
    ];

    const service = createBackupService({
      getUserDataDir: () => userDataDir,
      getNotesRoot: () => notesRoot,
      getAppVersion: () => '2.3.0',
      getSqliteDatabase: () => null,
      getLegacySnapshot: () => liveSnapshot,
      normalizeSnapshot: normalizeTestSnapshot,
      swapMainSqliteFile: async () => {},
      replaceAllLegacySnapshot: async (next) => {
        liveSnapshot = next;
      },
      reconcileJournalMirror: async () => {},
      syncFtsAfterRestore: async () => {},
      readSafeStorePrefs: () => ({}),
      writeSafeStorePrefs: () => {},
    });

    const sha256 = (buf: Buffer) => crypto.createHash('sha256').update(buf).digest('hex');
    const snapshotPayload = createBaseDBData();
    snapshotPayload.tasks = [
      {
        id: 'task-from-no-notes-zip',
        title: '无笔记备份任务',
        status: 'todo',
        quadrant: 'q2',
        dateMode: 'single',
        planDate: '2026-12-26',
        isDailyPlan: false,
        estimatedTime: 20,
        timeSpent: 0,
        createdAt: '2026-12-26T00:00:00.000Z',
        updatedAt: '2026-12-26T00:00:00.000Z',
      },
    ];
    const snapshotBytes = Buffer.from(JSON.stringify(snapshotPayload), 'utf-8');

    const buildNoNotesZip = (fileName: string, extraManifest: Record<string, unknown>) => {
      const manifest = {
        formatVersion: BACKUP_FORMAT_VERSION,
        appVersion: '2.3.0',
        exportedAt: '2026-12-27T00:00:00.000Z',
        storageBackend: 'json',
        schemaVersion: SCHEMA_VERSION,
        secretsExcluded: true,
        sourceNotesRootHint: 'D:\\OtherDevice\\Notes',
        summary: {
          tasks: 1,
          habits: 0,
          journals: 0,
          focusLogs: 0,
          weeklyReviews: 0,
          aiChatSessions: 0,
          userProfileFields: 0,
          memoryItems: 0,
          notesFiles: 0,
        },
        entries: {
          'db-snapshot.json': { bytes: snapshotBytes.length, sha256: sha256(snapshotBytes) },
        },
        ...extraManifest,
      };
      const zipPath = path.join(rootDir, fileName);
      fs.writeFileSync(
        zipPath,
        createZipBuffer([
          { name: 'manifest.json', data: Buffer.from(JSON.stringify(manifest), 'utf-8') },
          { name: 'db-snapshot.json', data: snapshotBytes },
        ]),
      );
      return zipPath;
    };

    const explicitFalseZip = buildNoNotesZip('explicit-false.zip', { notesIncluded: false });
    const legacyNoNotesZip = buildNoNotesZip('legacy-empty-notes.zip', {});

    for (const zipPath of [explicitFalseZip, legacyNoNotesZip]) {
      const inspection = await service.inspectBackupFile(zipPath);
      expect(inspection.valid).toBe(true);
      expect(inspection.includesNotes).toBe(false);
      expect(inspection.warnings.some((w) => w.includes('不包含笔记文件') && w.includes('保留当前本机笔记'))).toBe(true);
      expect(inspection.warnings.some((w) => w.includes('恢复时将写入当前设备笔记目录'))).toBe(false);

      const restored = await service.restoreBackupFile(zipPath);
      expect(restored.ok).toBe(true);
      expect(liveSnapshot.tasks.map((t) => t.id)).toEqual(['task-from-no-notes-zip']);
      expect(fs.readFileSync(path.join(notesRoot, 'keep-me.md'), 'utf-8')).toBe('# Existing Local Note');
      expect(JSON.parse(fs.readFileSync(path.join(metaDir, 'note-meta.json'), 'utf-8'))).toEqual({
        version: 1,
        docs: { 'keep-me.md': { tags: ['重要'], starred: true } },
      });
    }

    // Also verify invalid notesIncluded type is rejected during inspection
    const badManifestZip = buildNoNotesZip('bad-notes-included.zip', { notesIncluded: 'yes' });
    const badInspect = await service.inspectBackupFile(badManifestZip);
    expect(badInspect.valid).toBe(false);
    expect(badInspect.error).toContain('notesIncluded');
  });

  it('AUD-002 & AUD-027: invokes onBeforeDestructiveApply only right before destructive writes and returns notesRestored', async () => {
    const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lm-backup-hook-'));
    try {
      const userDataDir = path.join(rootDir, 'userData');
      const notesRoot = path.join(rootDir, 'notes');
      fs.mkdirSync(userDataDir, { recursive: true });
      fs.mkdirSync(notesRoot, { recursive: true });
      fs.writeFileSync(path.join(notesRoot, 'a.md'), '# hello', 'utf-8');

      let liveSnapshot = normalizeTestSnapshot({ tasks: [], habits: [], journals: {} });
      const onBeforeDestructiveApply = vi.fn(async () => {});
      const service = createBackupService({
        getUserDataDir: () => userDataDir,
        getNotesRoot: () => notesRoot,
        getAppVersion: () => '1.0.0',
        getSqliteDatabase: () => null,
        getLegacySnapshot: () => liveSnapshot,
        normalizeSnapshot: normalizeTestSnapshot,
        swapMainSqliteFile: async () => {},
        replaceAllLegacySnapshot: async (snap) => {
          liveSnapshot = snap;
        },
        reconcileJournalMirror: async () => {},
        syncFtsAfterRestore: async () => {},
        readSafeStorePrefs: () => ({}),
        writeSafeStorePrefs: () => {},
      });

      const exported = await service.exportBackupPackage({ targetPath: path.join(rootDir, 'good.zip') });
      const badZipPath = path.join(rootDir, 'bad.zip');
      fs.writeFileSync(badZipPath, Buffer.from('not-a-zip', 'utf-8'));

      await expect(
        service.restoreBackupFile(badZipPath, { onBeforeDestructiveApply }),
      ).rejects.toThrow();
      expect(onBeforeDestructiveApply).not.toHaveBeenCalled();

      expect(exported.filePath).toBeTruthy();
      const okRes = await service.restoreBackupFile(exported.filePath!, { onBeforeDestructiveApply });
      expect(okRes.ok).toBe(true);
      expect(onBeforeDestructiveApply).toHaveBeenCalledTimes(1);
      expect(okRes.notesRestored).toBe(true);
    } finally {
      fs.rmSync(rootDir, { recursive: true, force: true });
    }
  });
});
