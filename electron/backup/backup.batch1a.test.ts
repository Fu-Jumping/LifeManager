// @vitest-environment node
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  extractZipEntryToBuffer,
  extractZipEntryToFile,
  hashZipEntrySha256,
  readZipIndexFromFile,
  writeZipFileFromEntries,
  ZipLimitError,
} from './zipArchive';
import {
  createBackupService,
  getRelativeWithinBackupRoot,
  isPathWithinRoot,
} from './backupService';
import { SqliteStore } from '../storage/sqliteStore';
import { mergeSettings } from '../../src/shared/settings';
import type { DBData } from '../../src/types';

const iso = '2026-12-26T10:00:00.000Z';

const makeSnapshot = (taskTitle = 'Backup Task'): DBData => ({
  tasks: [
    {
      id: 'task-1',
      title: taskTitle,
      status: 'todo',
      isDailyPlan: false,
      timeSpent: 0,
      createdAt: iso,
      updatedAt: iso,
    },
  ],
  habits: [],
  habitRecords: [],
  focusLogs: [],
  progressRecords: [],
  taskOccurrences: [],
  countdowns: [],
  journals: {},
  dailyStats: [],
  courses: [],
  courseExceptions: [],
  semesters: [],
  weeklyReviews: [],
  sleepRecords: [],
  dietRecords: [],
  waterRecords: [],
  dietFavorites: [],
  aiChatSessions: [],
  aiChatMessages: [],
  aiActionProposals: [],
  aiActionExecutions: [],
  aiAssistantProfiles: [],
  aiExternalToolConfigs: [],
  reflectionLetters: [],
  settings: mergeSettings({
    diet: { dailyWaterGoal: 2000 },
    schedule: { dayStartHour: 0 },
  }),
});

const normalizeTestSnapshot = (raw: unknown): DBData => {
  const obj = (raw && typeof raw === 'object' ? raw : {}) as Partial<DBData>;
  return {
    ...makeSnapshot(),
    ...obj,
    tasks: Array.isArray(obj.tasks) ? obj.tasks : [],
  };
};

describe('Batch 1A M3 — Streaming ZIP, disk precheck, media precheck, pre-restore retention & closed-DB rollback', () => {
  const tempDirs: string[] = [];

  const makeTempDir = (prefix: string): string => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
    tempDirs.push(dir);
    return dir;
  };

  afterEach(() => {
    vi.restoreAllMocks();
    while (tempDirs.length > 0) {
      fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
    }
  });

  it('AUD-030: writeZipFileFromEntries + readZipIndexFromFile + hashZipEntrySha256 + extractZipEntryToFile stream round-trip and enforce maxArchiveBytes without overwriting existing target', async () => {
    const dir = makeTempDir('lm-aud030-zip-');
    const srcText = path.join(dir, 'src-note.md');
    const srcMedia = path.join(dir, 'src-media.png');
    const largeText = '中文笔记内容重复行\n'.repeat(5_000);
    const mediaBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
    fs.writeFileSync(srcText, largeText, 'utf-8');
    fs.writeFileSync(srcMedia, mediaBytes);

    const zipPath = path.join(dir, 'streaming.zip');
    await writeZipFileFromEntries(zipPath, [
      { name: 'notes/中文标题.md', filePath: srcText, compress: true },
      { name: 'media/diet/pic.png', filePath: srcMedia, compress: false },
      { name: 'manifest.json', data: Buffer.from('{"ok":true}', 'utf-8') },
    ]);

    const index = await readZipIndexFromFile(zipPath);
    expect(Array.from(index.entries.keys())).toEqual([
      'notes/中文标题.md',
      'media/diet/pic.png',
      'manifest.json',
    ]);

    const textMeta = index.entries.get('notes/中文标题.md')!;
    const hashed = await hashZipEntrySha256(zipPath, textMeta);
    expect(hashed.bytes).toBe(Buffer.byteLength(largeText, 'utf-8'));
    expect(hashed.sha256).toBe(crypto.createHash('sha256').update(largeText, 'utf-8').digest('hex'));

    const extractedText = path.join(dir, 'out', 'note.md');
    await extractZipEntryToFile(zipPath, textMeta, extractedText);
    expect(fs.readFileSync(extractedText, 'utf-8')).toBe(largeText);

    const manifestBuf = await extractZipEntryToBuffer(zipPath, index.entries.get('manifest.json')!);
    expect(manifestBuf.toString('utf-8')).toBe('{"ok":true}');

    // maxArchiveBytes rejects on temp file BEFORE clobbering existing zipPath
    const beforeZipBytes = fs.readFileSync(zipPath);
    await expect(
      writeZipFileFromEntries(
        zipPath,
        [
          { name: 'media/diet/pic.png', filePath: srcMedia, compress: false },
          { name: 'notes/中文标题.md', filePath: srcText, compress: false },
        ],
        { maxArchiveBytes: 256 },
      ),
    ).rejects.toBeInstanceOf(ZipLimitError);
    expect(fs.readFileSync(zipPath)).toEqual(beforeZipBytes);
    expect(fs.readdirSync(dir).some((name) => name.endsWith('.tmp'))).toBe(false);
  });

  it('AUD-011 & AUD-008: caps pre-restore backups to 5 on success, cleans pre-restore on pre-mutation abort, leaves untouched media intact, enforces statfs disk precheck, and surfaces pure JSON AI-memory warning', async () => {
    const rootDir = makeTempDir('lm-aud011-');
    const srcUser = path.join(rootDir, 'src-user');
    const srcNotes = path.join(rootDir, 'src-notes');
    const liveUser = path.join(rootDir, 'live-user');
    const liveNotes = path.join(rootDir, 'live-notes');
    fs.mkdirSync(path.join(srcUser, 'media', 'diet'), { recursive: true });
    fs.mkdirSync(srcNotes, { recursive: true });
    fs.mkdirSync(path.join(liveUser, 'media', 'diet'), { recursive: true });
    fs.mkdirSync(liveNotes, { recursive: true });

    // Source backup has meal-a.png
    const srcStore = SqliteStore.open(path.join(srcUser, 'lifemanager.db'));
    srcStore.data = makeSnapshot('Restored Backup');
    await srcStore.write();
    fs.writeFileSync(path.join(srcUser, 'media', 'diet', 'meal-a.png'), Buffer.from('new-meal-a'));
    fs.writeFileSync(path.join(srcNotes, 'n.md'), '# Restored Note', 'utf-8');

    const backupZip = path.join(rootDir, 'backup.zip');
    const srcService = createBackupService({
      getUserDataDir: () => srcUser,
      getNotesRoot: () => srcNotes,
      getAppVersion: () => '2.3.0',
      getSqliteDatabase: () => srcStore.getDatabase(),
      getLegacySnapshot: () => srcStore.data,
      normalizeSnapshot: normalizeTestSnapshot,
      swapMainSqliteFile: async () => {},
      replaceAllLegacySnapshot: async () => {},
      reconcileJournalMirror: async () => {},
      syncFtsAfterRestore: async () => {},
      readSafeStorePrefs: () => ({}),
      writeSafeStorePrefs: () => {},
    });
    await srcService.exportBackupPackage({ targetPath: backupZip, rendererPrefs: {} });
    srcStore.close();

    // Live environment has 6 older pre-restore archives + untouched meal-untouched.png
    const backupsDir = path.join(liveUser, 'backups');
    fs.mkdirSync(backupsDir, { recursive: true });
    for (let i = 1; i <= 6; i += 1) {
      fs.writeFileSync(path.join(backupsDir, `pre-restore-2026120${i}-100000.zip`), `old-${i}`);
    }
    const untouchedMedia = path.join(liveUser, 'media', 'diet', 'meal-untouched.png');
    fs.writeFileSync(untouchedMedia, Buffer.from('keep-me-untouched'));

    const liveStore = SqliteStore.open(path.join(liveUser, 'lifemanager.db'));
    liveStore.data = makeSnapshot('Live Old');
    await liveStore.write();

    const liveService = createBackupService({
      getUserDataDir: () => liveUser,
      getNotesRoot: () => liveNotes,
      getAppVersion: () => '2.3.0',
      getSqliteDatabase: () => liveStore.getDatabase(),
      getLegacySnapshot: () => liveStore.data,
      normalizeSnapshot: normalizeTestSnapshot,
      swapMainSqliteFile: async () => {},
      replaceAllLegacySnapshot: async () => {},
      reconcileJournalMirror: async () => {},
      syncFtsAfterRestore: async () => {},
      readSafeStorePrefs: () => ({}),
      writeSafeStorePrefs: () => {},
    });

    // 1. Pure JSON inspection warning mentions clearing AI memory & profile
    const jsonPath = path.join(rootDir, 'pure.json');
    fs.writeFileSync(jsonPath, JSON.stringify(makeSnapshot('Pure')), 'utf-8');
    const jsonInspect = await liveService.inspectBackupFile(jsonPath);
    expect(jsonInspect.valid).toBe(true);
    expect(jsonInspect.warnings.some((w) => w.includes('AI 记忆') && w.includes('清空'))).toBe(true);

    // 2. Low disk space on deepest existing ancestor aborts export/restore before creating pre-restore
    const statfsSpy = vi.spyOn(fs.promises, 'statfs').mockResolvedValueOnce({
      bavail: 10,
      bsize: 1024,
    } as any);
    await expect(
      liveService.exportBackupPackage({
        targetPath: path.join(rootDir, 'nonexistent-sub', 'out.zip'),
        rendererPrefs: {},
      }),
    ).rejects.toThrow(/磁盘空间不足/);
    statfsSpy.mockRestore();

    // 3. Aborted restore pre-mutation (e.g., staged DB backup failure) cleans its own pre-restore-*.zip
    const countBeforeAbort = fs.readdirSync(backupsDir).filter((f) => f.startsWith('pre-restore-')).length;
    const backupDbSpy = vi
      .spyOn(liveStore.getDatabase(), 'backup')
      .mockRejectedValueOnce(new Error('Simulated pre-mutation staging fail'));
    await expect(liveService.restoreBackupFile(backupZip)).rejects.toThrow(/Simulated pre-mutation staging fail/);
    backupDbSpy.mockRestore();
    const countAfterAbort = fs.readdirSync(backupsDir).filter((f) => f.startsWith('pre-restore-')).length;
    expect(countAfterAbort).toBe(countBeforeAbort);

    // 4. Successful restore leaves untouched media intact and prunes pre-restore-* to <= 5
    const restored = await liveService.restoreBackupFile(backupZip);
    expect(restored.ok).toBe(true);
    expect(fs.readFileSync(untouchedMedia, 'utf-8')).toBe('keep-me-untouched');
    expect(fs.readFileSync(path.join(liveUser, 'media', 'diet', 'meal-a.png'), 'utf-8')).toBe('new-meal-a');
    const remainingPreRestores = fs.readdirSync(backupsDir).filter((f) => f.startsWith('pre-restore-') && f.endsWith('.zip'));
    expect(remainingPreRestores.length).toBeLessThanOrEqual(5);
    expect(remainingPreRestores).toContain(path.basename(restored.preRestoreBackupPath));
    liveStore.close();
  });

  it('AUD-013: catches unwritable media target pre-mutation, rolls back failed writeSafeStorePrefs, and recovers closed DB via allowReopenWhenClosed', async () => {
    const rootDir = makeTempDir('lm-aud013-');
    const srcUser = path.join(rootDir, 'src-user');
    const srcNotes = path.join(rootDir, 'src-notes');
    const liveUser = path.join(rootDir, 'live-user');
    const liveNotes = path.join(rootDir, 'live-notes');
    fs.mkdirSync(path.join(srcUser, 'media', 'diet'), { recursive: true });
    fs.mkdirSync(srcNotes, { recursive: true });
    fs.mkdirSync(path.join(liveUser, 'media', 'diet'), { recursive: true });
    fs.mkdirSync(liveNotes, { recursive: true });

    const srcStore = SqliteStore.open(path.join(srcUser, 'lifemanager.db'));
    srcStore.data = makeSnapshot('Src');
    await srcStore.write();
    fs.writeFileSync(path.join(srcUser, 'media', 'diet', 'collision.png'), Buffer.from('img-bytes'));

    const backupZip = path.join(rootDir, 'b13.zip');
    const srcService = createBackupService({
      getUserDataDir: () => srcUser,
      getNotesRoot: () => srcNotes,
      getAppVersion: () => '2.3.0',
      getSqliteDatabase: () => srcStore.getDatabase(),
      getLegacySnapshot: () => srcStore.data,
      normalizeSnapshot: normalizeTestSnapshot,
      swapMainSqliteFile: async () => {},
      replaceAllLegacySnapshot: async () => {},
      reconcileJournalMirror: async () => {},
      syncFtsAfterRestore: async () => {},
      readSafeStorePrefs: () => ({}),
      writeSafeStorePrefs: () => {},
    });
    await srcService.exportBackupPackage({ targetPath: backupZip, rendererPrefs: {} });
    srcStore.close();

    const liveStore = SqliteStore.open(path.join(liveUser, 'lifemanager.db'));
    try {
      liveStore.data = makeSnapshot('Live');
      await liveStore.write();

      // Case A: Directory collision at media destination caught BEFORE swapMainSqliteFile or notes mutation
      const collisionDir = path.join(liveUser, 'media', 'diet', 'collision.png');
      fs.mkdirSync(collisionDir, { recursive: true });
      const swapSpy = vi.fn(async () => {});
      const serviceA = createBackupService({
        getUserDataDir: () => liveUser,
        getNotesRoot: () => liveNotes,
        getAppVersion: () => '2.3.0',
        getSqliteDatabase: () => liveStore.getDatabase(),
        getLegacySnapshot: () => liveStore.data,
        normalizeSnapshot: normalizeTestSnapshot,
        swapMainSqliteFile: swapSpy,
        replaceAllLegacySnapshot: async () => {},
        reconcileJournalMirror: async () => {},
        syncFtsAfterRestore: async () => {},
        readSafeStorePrefs: () => ({}),
        writeSafeStorePrefs: () => {},
      });
      await expect(serviceA.restoreBackupFile(backupZip)).rejects.toThrow(/非普通文件|collision\.png/);
      expect(swapSpy).not.toHaveBeenCalled();

      // Remove directory collision so restore can proceed to prefs & closed-DB rollback checks
      fs.rmSync(collisionDir, { recursive: true, force: true });

      // Case B: writeSafeStorePrefs failure after swapMainSqliteFile leaves db=null -> rollback passes allowReopenWhenClosed: true & restores prefs
      let currentDbRef: ReturnType<SqliteStore['getDatabase']> | null = liveStore.getDatabase();
      let prefsState: Record<string, unknown> = { focusFloatingWindowDisplay: { width: 260, height: 128 } };
      const swapHistory: Array<{ sourceDbPath: string; options?: { allowReopenWhenClosed?: boolean } }> = [];
      const writePrefsMock = vi.fn((prefs: Record<string, unknown>) => {
        if (writePrefsMock.mock.calls.length === 1) {
          throw new Error('Simulated prefs write error');
        }
        prefsState = prefs;
      });

      const serviceB = createBackupService({
        getUserDataDir: () => liveUser,
        getNotesRoot: () => liveNotes,
        getAppVersion: () => '2.3.0',
        getSqliteDatabase: () => currentDbRef,
        getLegacySnapshot: () => liveStore.data,
        normalizeSnapshot: normalizeTestSnapshot,
        swapMainSqliteFile: async (sourceDbPath, options) => {
          swapHistory.push({ sourceDbPath, options });
          if (swapHistory.length === 1) {
            // Simulate swap succeeding then subsequent prefs failure or closed handle
            currentDbRef = null;
            return;
          }
          currentDbRef = liveStore.getDatabase();
        },
        replaceAllLegacySnapshot: async () => {},
        reconcileJournalMirror: async () => {},
        syncFtsAfterRestore: async () => {},
        readSafeStorePrefs: () => prefsState as any,
        writeSafeStorePrefs: writePrefsMock as any,
      });

      await expect(serviceB.restoreBackupFile(backupZip)).rejects.toThrow(/Simulated prefs write error/);
      // Rollback called swapMainSqliteFile with allowReopenWhenClosed: true AND restored prefs
      expect(swapHistory.length).toBe(2);
      expect(swapHistory[1]?.options).toEqual({ allowReopenWhenClosed: true, allowDuringFocusLock: true });
      expect(writePrefsMock).toHaveBeenCalledTimes(2);
      expect(prefsState).toEqual({
        focusFloatingWindowDisplay: {
          layoutPreset: 'standard',
          showTargetName: true,
          width: 260,
          height: 128,
        },
      });

      // Case C: Clean self-rollback inside swapMainSqliteFile (getSqliteDatabase() !== null & dbSwapped === false) does NOT trigger a redundant second swap!
      const swapSelfRollbackHistory: string[] = [];
      const serviceC = createBackupService({
        getUserDataDir: () => liveUser,
        getNotesRoot: () => liveNotes,
        getAppVersion: () => '2.3.0',
        getSqliteDatabase: () => liveStore.getDatabase(),
        getLegacySnapshot: () => liveStore.data,
        normalizeSnapshot: normalizeTestSnapshot,
        swapMainSqliteFile: async (sourceDbPath) => {
          swapSelfRollbackHistory.push(sourceDbPath);
          throw new Error('Clean self-rollback inside swapMainSqliteFile');
        },
        replaceAllLegacySnapshot: async () => {},
        reconcileJournalMirror: async () => {},
        syncFtsAfterRestore: async () => {},
        readSafeStorePrefs: () => ({}),
        writeSafeStorePrefs: () => {},
      });
      await expect(serviceC.restoreBackupFile(backupZip)).rejects.toThrow(/Clean self-rollback/);
      expect(swapSelfRollbackHistory).toHaveLength(1);
    } finally {
      liveStore.close();
    }
  });

  it('AUD-016/M3: exports, inspects, and restores .lifemanager/note-meta.json with leading UTF-8 BOM cleanly', async () => {
    const rootDir = makeTempDir('lm-bom-meta-');
    const srcUser = path.join(rootDir, 'src-user');
    const srcNotes = path.join(rootDir, 'src-notes');
    const destUser = path.join(rootDir, 'dest-user');
    const destNotes = path.join(rootDir, 'dest-notes');
    fs.mkdirSync(srcUser, { recursive: true });
    fs.mkdirSync(path.join(srcNotes, '.lifemanager'), { recursive: true });
    fs.mkdirSync(destUser, { recursive: true });
    fs.mkdirSync(destNotes, { recursive: true });

    const srcStore = SqliteStore.open(path.join(srcUser, 'lifemanager.db'));
    const destStore = SqliteStore.open(path.join(destUser, 'lifemanager.db'));
    try {
      srcStore.data = makeSnapshot('BOM Meta Task');
      await srcStore.write();
      destStore.data = makeSnapshot('Old Task');
      await destStore.write();

      fs.writeFileSync(path.join(srcNotes, 'study.md'), '# Study', 'utf-8');
      const bomMeta = `\uFEFF${JSON.stringify({
        version: 1,
        docs: {
          'study.md': { tags: ['高数', '复习'], starred: true },
        },
      })}`;
      fs.writeFileSync(path.join(srcNotes, '.lifemanager', 'note-meta.json'), bomMeta, 'utf-8');

      const srcService = createBackupService({
        getUserDataDir: () => srcUser,
        getNotesRoot: () => srcNotes,
        getAppVersion: () => '2.3.0',
        getSqliteDatabase: () => srcStore.getDatabase(),
        getLegacySnapshot: () => srcStore.data,
        normalizeSnapshot: normalizeTestSnapshot,
        swapMainSqliteFile: async () => {},
        replaceAllLegacySnapshot: async () => {},
        reconcileJournalMirror: async () => {},
        syncFtsAfterRestore: async () => {},
        readSafeStorePrefs: () => ({}),
        writeSafeStorePrefs: () => {},
      });
      const zipPath = path.join(rootDir, 'bom-meta-backup.zip');
      await srcService.exportBackupPackage({ targetPath: zipPath, rendererPrefs: {} });

      const destService = createBackupService({
        getUserDataDir: () => destUser,
        getNotesRoot: () => destNotes,
        getAppVersion: () => '2.3.0',
        getSqliteDatabase: () => destStore.getDatabase(),
        getLegacySnapshot: () => destStore.data,
        normalizeSnapshot: normalizeTestSnapshot,
        swapMainSqliteFile: async () => {},
        replaceAllLegacySnapshot: async () => {},
        reconcileJournalMirror: async () => {},
        syncFtsAfterRestore: async () => {},
        readSafeStorePrefs: () => ({}),
        writeSafeStorePrefs: () => {},
      });

      const inspected = await destService.inspectBackupFile(zipPath);
      expect(inspected.valid).toBe(true);

      const restored = await destService.restoreBackupFile(zipPath);
      expect(restored.ok).toBe(true);

      const restoredMetaRaw = fs.readFileSync(
        path.join(destNotes, '.lifemanager', 'note-meta.json'),
        'utf-8',
      );
      expect(restoredMetaRaw.startsWith('\uFEFF')).toBe(false);
      expect(JSON.parse(restoredMetaRaw)).toEqual({
        version: 1,
        docs: {
          'study.md': { tags: ['高数', '复习'], starred: true },
        },
      });
    } finally {
      srcStore.close();
      destStore.close();
    }
  });

  it('exports and restores ..-prefixed note filenames (e.g. ..todo.md) and leaves nested .lifemanager directories untouched', async () => {
    const rootDir = makeTempDir('lm-dotdot-backup-');
    const srcUser = path.join(rootDir, 'src-user');
    const srcNotes = path.join(rootDir, 'src-notes');
    const destUser = path.join(rootDir, 'dest-user');
    const destNotes = path.join(rootDir, 'dest-notes');
    fs.mkdirSync(srcUser, { recursive: true });
    fs.mkdirSync(srcNotes, { recursive: true });
    fs.mkdirSync(destUser, { recursive: true });
    fs.mkdirSync(path.join(destNotes, 'sub', '.lifemanager'), { recursive: true });

    const srcStore = SqliteStore.open(path.join(srcUser, 'lifemanager.db'));
    const destStore = SqliteStore.open(path.join(destUser, 'lifemanager.db'));
    try {
      srcStore.data = makeSnapshot('Double Dot Note');
      await srcStore.write();
      destStore.data = makeSnapshot('Live Before Restore');
      await destStore.write();

      fs.writeFileSync(path.join(srcNotes, '..todo.md'), '# Double-dot note', 'utf-8');
      fs.writeFileSync(path.join(srcNotes, 'normal.md'), '# Normal note', 'utf-8');
      const nestedMetaPath = path.join(destNotes, 'sub', '.lifemanager', 'note-meta.json');
      fs.writeFileSync(nestedMetaPath, '{"nested":true}', 'utf-8');

      const srcService = createBackupService({
        getUserDataDir: () => srcUser,
        getNotesRoot: () => srcNotes,
        getAppVersion: () => '2.3.0',
        getSqliteDatabase: () => srcStore.getDatabase(),
        getLegacySnapshot: () => srcStore.data,
        normalizeSnapshot: normalizeTestSnapshot,
        swapMainSqliteFile: async () => {},
        replaceAllLegacySnapshot: async () => {},
        reconcileJournalMirror: async () => {},
        syncFtsAfterRestore: async () => {},
        readSafeStorePrefs: () => ({}),
        writeSafeStorePrefs: () => {},
      });
      const zipPath = path.join(rootDir, 'dotdot-backup.zip');
      await srcService.exportBackupPackage({ targetPath: zipPath, rendererPrefs: {} });

      const destService = createBackupService({
        getUserDataDir: () => destUser,
        getNotesRoot: () => destNotes,
        getAppVersion: () => '2.3.0',
        getSqliteDatabase: () => destStore.getDatabase(),
        getLegacySnapshot: () => destStore.data,
        normalizeSnapshot: normalizeTestSnapshot,
        swapMainSqliteFile: async () => {},
        replaceAllLegacySnapshot: async () => {},
        reconcileJournalMirror: async () => {},
        syncFtsAfterRestore: async () => {},
        readSafeStorePrefs: () => ({}),
        writeSafeStorePrefs: () => {},
      });

      const inspected = await destService.inspectBackupFile(zipPath);
      expect(inspected.valid).toBe(true);

      const restored = await destService.restoreBackupFile(zipPath);
      expect(restored.ok).toBe(true);
      expect(fs.readFileSync(path.join(destNotes, '..todo.md'), 'utf-8')).toBe('# Double-dot note');
      expect(fs.readFileSync(path.join(destNotes, 'normal.md'), 'utf-8')).toBe('# Normal note');
      expect(fs.readFileSync(nestedMetaPath, 'utf-8')).toBe('{"nested":true}');
    } finally {
      srcStore.close();
      destStore.close();
    }
  });

  it('getRelativeWithinBackupRoot matches case-variant roots on darwin and win32 without sibling prefix collisions', () => {
    expect(
      getRelativeWithinBackupRoot('/Users/Alice/Notes', '/users/alice/Notes/Sub/A.md', 'darwin'),
    ).toBe('Sub/A.md');
    expect(
      getRelativeWithinBackupRoot('/Users/Alice/Notes', '/users/alice/notes', 'darwin'),
    ).toBe('');
    expect(
      getRelativeWithinBackupRoot('/Users/Alice/Notes', '/users/alice/Notes-other/a.md', 'darwin'),
    ).toBeNull();

    expect(
      getRelativeWithinBackupRoot('C:\\Users\\Alice\\Notes', 'c:\\users\\alice\\Notes\\Sub\\A.md', 'win32'),
    ).toBe('Sub\\A.md');
    expect(
      getRelativeWithinBackupRoot('C:\\Users\\Alice\\Notes', 'D:\\Users\\Alice\\Notes\\a.md', 'win32'),
    ).toBeNull();

    expect(
      getRelativeWithinBackupRoot('/Users/Alice/Notes', '/users/alice/Notes/a.md', 'linux'),
    ).toBeNull();
    expect(
      getRelativeWithinBackupRoot('/Users/Alice/Notes', '/Users/Alice/Notes/a.md', 'linux'),
    ).toBe('a.md');

    // isPathWithinRoot must match strict descendants case-insensitively on darwin/win32 and reject root/siblings
    expect(isPathWithinRoot('/users/alice/Notes/Sub', '/Users/Alice/Notes', 'darwin')).toBe(true);
    expect(isPathWithinRoot('/users/alice/notes', '/Users/Alice/Notes', 'darwin')).toBe(false);
    expect(isPathWithinRoot('/users/alice/NotesOther/Sub', '/Users/Alice/Notes', 'darwin')).toBe(false);
    expect(isPathWithinRoot('c:\\users\\alice\\Notes\\Sub', 'C:\\Users\\Alice\\Notes', 'win32')).toBe(true);
    expect(isPathWithinRoot('/users/alice/Notes/Sub', '/Users/Alice/Notes', 'linux')).toBe(false);
  });

  it('aborts restoreBackupFile before DB swap when notesRoot does not exist and its ancestor is not a directory', async () => {
    const rootDir = makeTempDir('lm-b1a-notes-enoent-parent-');
    const srcUser = path.join(rootDir, 'src-user');
    const srcNotes = path.join(rootDir, 'src-notes');
    const destUser = path.join(rootDir, 'dest-user');
    const blockerFile = path.join(rootDir, 'not-a-directory');
    const unusableNotesRoot = path.join(blockerFile, 'nested', 'notes');

    fs.mkdirSync(srcUser, { recursive: true });
    fs.mkdirSync(srcNotes, { recursive: true });
    fs.mkdirSync(destUser, { recursive: true });
    fs.writeFileSync(blockerFile, 'regular file blocking directory creation', 'utf-8');

    const srcStore = SqliteStore.open(path.join(srcUser, 'lifemanager.db'));
    const destStore = SqliteStore.open(path.join(destUser, 'lifemanager.db'));
    try {
      srcStore.data = makeSnapshot('Source Backup Task');
      await srcStore.write();
      destStore.data = makeSnapshot('Live Dest Task');
      await destStore.write();
      fs.writeFileSync(path.join(srcNotes, 'hello.md'), '# Hello', 'utf-8');

      const srcService = createBackupService({
        getUserDataDir: () => srcUser,
        getNotesRoot: () => srcNotes,
        getAppVersion: () => '2.3.0',
        getSqliteDatabase: () => srcStore.getDatabase(),
        getLegacySnapshot: () => srcStore.data,
        normalizeSnapshot: normalizeTestSnapshot,
        swapMainSqliteFile: async () => {},
        replaceAllLegacySnapshot: async () => {},
        reconcileJournalMirror: async () => {},
        syncFtsAfterRestore: async () => {},
        readSafeStorePrefs: () => ({}),
        writeSafeStorePrefs: () => {},
      });
      const zipPath = path.join(rootDir, 'backup.zip');
      await srcService.exportBackupPackage({ targetPath: zipPath, rendererPrefs: {} });

      const swapMainSqliteFile = vi.fn(async () => {});
      const destService = createBackupService({
        getUserDataDir: () => destUser,
        getNotesRoot: () => unusableNotesRoot,
        getAppVersion: () => '2.3.0',
        getSqliteDatabase: () => destStore.getDatabase(),
        getLegacySnapshot: () => destStore.data,
        normalizeSnapshot: normalizeTestSnapshot,
        swapMainSqliteFile,
        replaceAllLegacySnapshot: async () => {},
        reconcileJournalMirror: async () => {},
        syncFtsAfterRestore: async () => {},
        readSafeStorePrefs: () => ({}),
        writeSafeStorePrefs: () => {},
      });

      await expect(destService.restoreBackupFile(zipPath)).rejects.toThrow(/笔记目标路径所在父目录不可用/);
      expect(swapMainSqliteFile).not.toHaveBeenCalled();
    } finally {
      srcStore.close();
      destStore.close();
    }
  });

  it('aborts restoreBackupFile before DB swap when no existing ancestor directory exists up to filesystem root', async () => {
    const rootDir = makeTempDir('lm-b1a-notes-no-root-');
    const srcUser = path.join(rootDir, 'src-user');
    const srcNotes = path.join(rootDir, 'src-notes');
    const destUser = path.join(rootDir, 'dest-user');
    const missingDriveNotesRoot = path.join(rootDir, 'virtual-unmounted', 'nested', 'notes');

    fs.mkdirSync(srcUser, { recursive: true });
    fs.mkdirSync(srcNotes, { recursive: true });
    fs.mkdirSync(destUser, { recursive: true });

    const srcStore = SqliteStore.open(path.join(srcUser, 'lifemanager.db'));
    const destStore = SqliteStore.open(path.join(destUser, 'lifemanager.db'));
    const origLstat = fs.promises.lstat.bind(fs.promises);
    const lstatSpy = vi.spyOn(fs.promises, 'lstat');
    try {
      srcStore.data = makeSnapshot('Source Backup Task');
      await srcStore.write();
      destStore.data = makeSnapshot('Live Dest Task');
      await destStore.write();
      fs.writeFileSync(path.join(srcNotes, 'hello.md'), '# Hello', 'utf-8');

      const srcService = createBackupService({
        getUserDataDir: () => srcUser,
        getNotesRoot: () => srcNotes,
        getAppVersion: () => '2.3.0',
        getSqliteDatabase: () => srcStore.getDatabase(),
        getLegacySnapshot: () => srcStore.data,
        normalizeSnapshot: normalizeTestSnapshot,
        swapMainSqliteFile: async () => {},
        replaceAllLegacySnapshot: async () => {},
        reconcileJournalMirror: async () => {},
        syncFtsAfterRestore: async () => {},
        readSafeStorePrefs: () => ({}),
        writeSafeStorePrefs: () => {},
      });
      const zipPath = path.join(rootDir, 'backup.zip');
      await srcService.exportBackupPackage({ targetPath: zipPath, rendererPrefs: {} });

      // Simulate an unmounted drive / inaccessible filesystem root where every ancestor lstat returns ENOENT.
      const resolvedMissingRoot = path.resolve(missingDriveNotesRoot);
      const ancestorChain = new Set<string>();
      for (let cursor = resolvedMissingRoot; ; ) {
        ancestorChain.add(cursor);
        const parent = path.dirname(cursor);
        if (parent === cursor) break;
        cursor = parent;
      }
      lstatSpy.mockImplementation(async (targetPath, opts) => {
        if (typeof targetPath === 'string' && ancestorChain.has(path.resolve(targetPath))) {
          const err = new Error(`ENOENT: no such file or directory, lstat '${targetPath}'`) as NodeJS.ErrnoException;
          err.code = 'ENOENT';
          throw err;
        }
        return origLstat(targetPath, opts);
      });

      const swapMainSqliteFile = vi.fn(async () => {});
      const destService = createBackupService({
        getUserDataDir: () => destUser,
        getNotesRoot: () => missingDriveNotesRoot,
        getAppVersion: () => '2.3.0',
        getSqliteDatabase: () => destStore.getDatabase(),
        getLegacySnapshot: () => destStore.data,
        normalizeSnapshot: normalizeTestSnapshot,
        swapMainSqliteFile,
        replaceAllLegacySnapshot: async () => {},
        reconcileJournalMirror: async () => {},
        syncFtsAfterRestore: async () => {},
        readSafeStorePrefs: () => ({}),
        writeSafeStorePrefs: () => {},
      });

      await expect(destService.restoreBackupFile(zipPath)).rejects.toThrow(/根目录不存在或不可访问/);
      expect(swapMainSqliteFile).not.toHaveBeenCalled();
    } finally {
      lstatSpy.mockRestore();
      srcStore.close();
      destStore.close();
    }
  });
});
