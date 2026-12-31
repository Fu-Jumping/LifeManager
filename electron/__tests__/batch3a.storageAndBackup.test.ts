import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DBData } from '../../src/types';
import {
  filePathToCanonicalLifeManagerUrl,
  isSafeImageSrc,
} from '../../src/utils/urlUtils';

const notificationInstances: Array<{
  title: string;
  body: string;
  handlers: Map<string, Array<(...args: unknown[]) => void>>;
  show: ReturnType<typeof vi.fn>;
  close: ReturnType<typeof vi.fn>;
  emit: (event: string, ...args: unknown[]) => void;
}> = [];

let testUserDataDir = '';

vi.mock('electron', () => {
  class MockNotification {
    title: string;
    body: string;
    handlers = new Map<string, Array<(...args: unknown[]) => void>>();
    show = vi.fn();
    close = vi.fn(() => {
      this.emit('close');
    });

    static isSupported = () => true;

    constructor(opts: { title: string; body: string }) {
      this.title = opts.title;
      this.body = opts.body;
      notificationInstances.push(this);
    }

    on(event: string, handler: (...args: unknown[]) => void) {
      const list = this.handlers.get(event) ?? [];
      list.push(handler);
      this.handlers.set(event, list);
      return this;
    }

    emit(event: string, ...args: unknown[]) {
      for (const handler of this.handlers.get(event) ?? []) {
        handler(...args);
      }
    }
  }

  return {
    app: {
      getPath: (name: string) => (name === 'userData' ? testUserDataDir : os.tmpdir()),
      getVersion: () => '2.3.0',
    },
    BrowserWindow: {
      getAllWindows: () => [],
    },
    ipcMain: {
      handle: vi.fn(),
    },
    Notification: MockNotification,
  };
});

import {
  createBackupService,
  sanitizeSafeStorePrefs,
} from '../backup/backupService';
import {
  createZipBuffer,
  readZipBuffer,
  readZipIndexFromFile,
  writeZipFileFromEntries,
  ZipLimitError,
} from '../backup/zipArchive';
import {
  getMainSqliteDatabase,
  setupDB,
  swapMainSqliteFile,
} from '../db';
import { createNotificationManager } from '../notifications';
import { deduplicateEntityRecords } from '../storage/collectionCodec';
import * as jsonMigrator from '../storage/jsonMigrator';
import { ARRAY_COLLECTIONS, SCHEMA_VERSION } from '../storage/schema';
import { BACKUP_FORMAT_VERSION } from '../../src/types/backup';
import { SqliteStore } from '../storage/sqliteStore';
import { getZoomAction } from '../zoom';

const createEmptyDbData = (overrides: Partial<DBData> = {}): DBData => ({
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

interface RawZipSpec {
  cdNameBytes: Buffer;
  localNameBytes?: Buffer;
  data: Buffer;
  cdFlags?: number;
  localFlags?: number;
  method?: number;
  compressedSizeOverride?: number;
  uncompressedSizeOverride?: number;
  localHeaderOffsetOverride?: number;
}

const buildRawZipBuffer = (specs: RawZipSpec[]): Buffer => {
  const localParts: Buffer[] = [];
  const cdParts: Buffer[] = [];
  let offset = 0;

  for (const spec of specs) {
    const localName = spec.localNameBytes ?? spec.cdNameBytes;
    const method = spec.method ?? 0;
    const cdFlags = spec.cdFlags ?? 0x0800;
    const localFlags = spec.localFlags ?? cdFlags;
    const crc = zlib.crc32(spec.data) >>> 0;
    const compSize = spec.compressedSizeOverride ?? spec.data.length;
    const uncompSize = spec.uncompressedSizeOverride ?? spec.data.length;
    const localOffset = spec.localHeaderOffsetOverride ?? offset;

    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(localFlags, 6);
    lh.writeUInt16LE(method, 8);
    lh.writeUInt16LE(0, 10);
    lh.writeUInt16LE(0, 12);
    lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(compSize, 18);
    lh.writeUInt32LE(uncompSize, 22);
    lh.writeUInt16LE(localName.length, 26);
    lh.writeUInt16LE(0, 28);
    localParts.push(lh, localName, spec.data);

    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE((3 << 8) | 20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(cdFlags, 8);
    cd.writeUInt16LE(method, 10);
    cd.writeUInt16LE(0, 12);
    cd.writeUInt16LE(0, 14);
    cd.writeUInt32LE(crc, 16);
    cd.writeUInt32LE(compSize, 20);
    cd.writeUInt32LE(uncompSize, 24);
    cd.writeUInt16LE(spec.cdNameBytes.length, 28);
    cd.writeUInt16LE(0, 30);
    cd.writeUInt16LE(0, 32);
    cd.writeUInt16LE(0, 34);
    cd.writeUInt16LE(0, 36);
    cd.writeUInt32LE(0, 38);
    cd.writeUInt32LE(localOffset, 42);
    cdParts.push(cd, spec.cdNameBytes);

    offset += 30 + localName.length + spec.data.length;
  }

  const cdBuf = Buffer.concat(cdParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(specs.length, 8);
  eocd.writeUInt16LE(specs.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, cdBuf, eocd]);
};

describe('Wave 3 Batch 3A — Storage, Backup, Notifications & Zoom', () => {
  const tempRoots: string[] = [];

  const createTempDir = (prefix: string): string => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
    tempRoots.push(dir);
    return dir;
  };

  beforeEach(() => {
    vi.restoreAllMocks();
    notificationInstances.length = 0;
    testUserDataDir = createTempDir('lm-batch3a-userdata-');
  });

  afterEach(() => {
    try {
      const openDb = getMainSqliteDatabase();
      if (openDb?.open) {
        openDb.close();
      }
    } catch {
      // Ignore if DB not initialized
    }
    while (tempRoots.length > 0) {
      const dir = tempRoots.pop()!;
      try {
        fs.rmSync(dir, { recursive: true, force: true });
      } catch {
        // Best-effort cleanup
      }
    }
  });

  describe('AUD-212: swapMainSqliteFile 27-table verification, db.json archival & FTS sync', () => {
    it('rejects candidate SQLite database missing any of the 27 v1 tables', async () => {
      const candidateDir = createTempDir('lm-batch3a-swap-bad-');
      const badDbPath = path.join(candidateDir, 'missing-table.db');
      const store = SqliteStore.open(badDbPath);
      store.close();

      const rawDb = new Database(badDbPath);
      rawDb.exec('DROP TABLE "dietFavorites"');
      rawDb.close();

      await expect(
        swapMainSqliteFile(badDbPath, { allowReopenWhenClosed: true }),
      ).rejects.toThrow(/dietFavorites/);
    });

    it('archives db.json and syncs fts_records when swapping from legacy JSON fallback', async () => {
      const jsonPath = path.join(testUserDataDir, 'db.json');
      fs.writeFileSync(jsonPath, JSON.stringify(createEmptyDbData()), 'utf8');

      // Force initial setupDB to fall back to JSONFilePreset on db.json
      vi.spyOn(jsonMigrator, 'migrateJsonToSqlite').mockRejectedValueOnce(
        new Error('simulated transient migration failure'),
      );
      await setupDB();

      const candidateDir = createTempDir('lm-batch3a-swap-good-');
      const goodDbPath = path.join(candidateDir, 'good.db');
      const candidateStore = SqliteStore.open(goodDbPath);
      candidateStore.data = createEmptyDbData({
        tasks: [
          {
            id: 't-swap-fts',
            title: 'SwappedFtsUniqueKeyword',
            status: 'todo',
            isDailyPlan: false,
            timeSpent: 0,
            createdAt: '2026-06-14T08:00:00.000Z',
            updatedAt: '2026-06-14T08:00:00.000Z',
          },
        ],
      });
      await candidateStore.write();
      candidateStore.close();

      await swapMainSqliteFile(goodDbPath);

      expect(fs.existsSync(jsonPath)).toBe(false);
      const archived = fs
        .readdirSync(testUserDataDir)
        .filter((name) => name.startsWith('db.json.pre-sqlite-'));
      expect(archived).toHaveLength(1);

      const activeSqlite = getMainSqliteDatabase();
      expect(activeSqlite).not.toBeNull();
      const ftsHit = activeSqlite!
        .prepare("SELECT record_key FROM fts_records WHERE title = 'SwappedFtsUniqueKeyword'")
        .all() as Array<{ record_key: string }>;
      expect(ftsHit.length).toBe(1);
    });
  });

  describe('AUD-213: backupService metadata consistency, JSON limits, prefs sanitization & rollback cleanup', () => {
    const createDeps = (opts: {
      userDataDir: string;
      notesRoot: string;
      sqliteDb: Database.Database | null;
      snapshot?: DBData;
      reconcileJournalMirror?: () => Promise<void>;
      maxBackupFileBytes?: number;
    }) => {
      let currentSnapshot = opts.snapshot ?? createEmptyDbData();
      let writtenPrefs: unknown = null;
      const deps = {
        getUserDataDir: () => opts.userDataDir,
        getNotesRoot: () => opts.notesRoot,
        getAppVersion: () => '2.3.0',
        getSqliteDatabase: () => opts.sqliteDb,
        getLegacySnapshot: () => currentSnapshot,
        normalizeSnapshot: (raw: unknown) => raw as DBData,
        swapMainSqliteFile: vi.fn(async () => {}),
        replaceAllLegacySnapshot: vi.fn(async (next: DBData) => {
          currentSnapshot = next;
        }),
        reconcileJournalMirror: opts.reconcileJournalMirror ?? vi.fn(async () => {}),
        syncFtsAfterRestore: vi.fn(async () => {}),
        readSafeStorePrefs: () => ({}),
        writeSafeStorePrefs: vi.fn((prefs: unknown) => {
          writtenPrefs = prefs;
        }),
        maxBackupFileBytes: opts.maxBackupFileBytes,
      };
      return { deps, getWrittenPrefs: () => writtenPrefs };
    };

    const sha256 = async (buf: Buffer) => {
      const crypto = await import('node:crypto');
      return crypto.createHash('sha256').update(buf).digest('hex');
    };

    it('rejects manifest storageBackend mismatch and schemaVersion vs dbSchemaVer mismatch', async () => {
      const root = createTempDir('lm-batch3a-bkp-manifest-');
      const userDataDir = path.join(root, 'userData');
      const notesRoot = path.join(root, 'notes');
      fs.mkdirSync(userDataDir, { recursive: true });
      fs.mkdirSync(notesRoot, { recursive: true });

      const sqlitePath = path.join(root, 'sample.db');
      const store = SqliteStore.open(sqlitePath);
      store.close();
      const sqliteBuf = fs.readFileSync(sqlitePath);
      const sqliteHash = await sha256(sqliteBuf);

      const snapshotBuf = Buffer.from(JSON.stringify(createEmptyDbData()), 'utf8');
      const snapshotHash = await sha256(snapshotBuf);

      const baseSummary = {
        tasks: 0,
        habits: 0,
        journals: 0,
        focusLogs: 0,
        weeklyReviews: 0,
        aiChatSessions: 0,
        userProfileFields: 0,
        memoryItems: 0,
        notesFiles: 0,
      };

      const service = createBackupService(
        createDeps({ userDataDir, notesRoot, sqliteDb: null }).deps,
      );

      // 1. manifest says schemaVersion 1, embedded lifemanager.db has schema_version 2
      const schemaMismatchZip = path.join(root, 'schema-mismatch.zip');
      fs.writeFileSync(
        schemaMismatchZip,
        createZipBuffer([
          {
            name: 'manifest.json',
            data: Buffer.from(
              JSON.stringify({
                formatVersion: 1,
                appVersion: '2.3.0',
                exportedAt: '2026-06-14T00:00:00.000Z',
                storageBackend: 'sqlite',
                schemaVersion: 1,
                secretsExcluded: true,
                summary: baseSummary,
                entries: {
                  'lifemanager.db': { bytes: sqliteBuf.length, sha256: sqliteHash },
                },
              }),
            ),
          },
          { name: 'lifemanager.db', data: sqliteBuf },
        ]),
      );
      const schemaInspect = await service.inspectBackupFile(schemaMismatchZip);
      expect(schemaInspect.valid).toBe(false);

      // 2. manifest says storageBackend: 'sqlite', zip only has db-snapshot.json
      const backendMismatchZip1 = path.join(root, 'backend-mismatch-1.zip');
      fs.writeFileSync(
        backendMismatchZip1,
        createZipBuffer([
          {
            name: 'manifest.json',
            data: Buffer.from(
              JSON.stringify({
                formatVersion: 1,
                appVersion: '2.3.0',
                exportedAt: '2026-06-14T00:00:00.000Z',
                storageBackend: 'sqlite',
                schemaVersion: 2,
                secretsExcluded: true,
                summary: baseSummary,
                entries: {
                  'db-snapshot.json': { bytes: snapshotBuf.length, sha256: snapshotHash },
                },
              }),
            ),
          },
          { name: 'db-snapshot.json', data: snapshotBuf },
        ]),
      );
      expect((await service.inspectBackupFile(backendMismatchZip1)).valid).toBe(false);

      // 3. manifest says storageBackend: 'json', zip only has lifemanager.db
      const backendMismatchZip2 = path.join(root, 'backend-mismatch-2.zip');
      fs.writeFileSync(
        backendMismatchZip2,
        createZipBuffer([
          {
            name: 'manifest.json',
            data: Buffer.from(
              JSON.stringify({
                formatVersion: 1,
                appVersion: '2.3.0',
                exportedAt: '2026-06-14T00:00:00.000Z',
                storageBackend: 'json',
                schemaVersion: 2,
                secretsExcluded: true,
                summary: baseSummary,
                entries: {
                  'lifemanager.db': { bytes: sqliteBuf.length, sha256: sqliteHash },
                },
              }),
            ),
          },
          { name: 'lifemanager.db', data: sqliteBuf },
        ]),
      );
      expect((await service.inspectBackupFile(backendMismatchZip2)).valid).toBe(false);
    });

    it('validates typed collections in .json backups and enforces maxBackupFileBytes in exportJsonSnapshot', async () => {
      const root = createTempDir('lm-batch3a-bkp-json-');
      const userDataDir = path.join(root, 'userData');
      const notesRoot = path.join(root, 'notes');
      fs.mkdirSync(userDataDir, { recursive: true });
      fs.mkdirSync(notesRoot, { recursive: true });

      const service = createBackupService(
        createDeps({ userDataDir, notesRoot, sqliteDb: null, maxBackupFileBytes: 128 }).deps,
      );

      const badJournalsPath = path.join(root, 'bad-journals.json');
      fs.writeFileSync(
        badJournalsPath,
        JSON.stringify({ tasks: [], habits: [], journals: ['invalid'] }),
      );
      expect((await service.inspectBackupFile(badJournalsPath)).valid).toBe(false);

      const badSettingsPath = path.join(root, 'bad-settings.json');
      fs.writeFileSync(
        badSettingsPath,
        JSON.stringify({ tasks: [], habits: [], settings: ['invalid'] }),
      );
      expect((await service.inspectBackupFile(badSettingsPath)).valid).toBe(false);

      const badCollectionPath = path.join(root, 'bad-focusLogs.json');
      fs.writeFileSync(
        badCollectionPath,
        JSON.stringify({ tasks: [], habits: [], focusLogs: { not: 'array' } }),
      );
      expect((await service.inspectBackupFile(badCollectionPath)).valid).toBe(false);

      await expect(
        service.exportJsonSnapshot({ targetPath: path.join(root, 'too-big.json') }),
      ).rejects.toThrow(ZipLimitError);
    });

    it('normalizes valid focusFloatingWindowDisplay and drops non-object garbage in sanitizeSafeStorePrefs', () => {
      const valid = sanitizeSafeStorePrefs({
        focusFloatingWindowDisplay: {
          layoutPreset: 'compact',
          showTargetName: false,
          width: 999,
          height: 10,
        },
      });
      expect(valid.focusFloatingWindowDisplay).toEqual({
        layoutPreset: 'compact',
        showTargetName: false,
        width: 420,
        height: 72,
      });

      const garbage = sanitizeSafeStorePrefs({
        focusFloatingWindowDisplay: 'not-an-object',
      });
      expect(garbage.focusFloatingWindowDisplay).toBeUndefined();
    });

    it('captures rendererPrefs in pre-restore-*.zip and prunes newly created empty directories on rollback', async () => {
      const root = createTempDir('lm-batch3a-bkp-restore-');
      const userDataDir = path.join(root, 'userData');
      const notesRoot = path.join(root, 'notes');
      fs.mkdirSync(userDataDir, { recursive: true });
      fs.mkdirSync(notesRoot, { recursive: true });

      const activeDbPath = path.join(userDataDir, 'lifemanager.db');
      const activeStore = SqliteStore.open(activeDbPath);
      const activeSqliteDb = activeStore.getDatabase();

      try {
        // Export a clean zip with nested new notes and media dirs
        const sourceNotesDir = path.join(root, 'src-notes');
        fs.mkdirSync(path.join(sourceNotesDir, 'new-folder', 'deep'), { recursive: true });
        fs.writeFileSync(
          path.join(sourceNotesDir, 'new-folder', 'deep', 'entry.md'),
          '# New Note',
        );
        const sourceMediaDir = path.join(root, 'src-userData', 'media', 'diet', '2026');
        fs.mkdirSync(sourceMediaDir, { recursive: true });
        fs.writeFileSync(path.join(sourceMediaDir, 'meal.png'), Buffer.from([1, 2, 3, 4]));

        const exportService = createBackupService(
          createDeps({
            userDataDir: path.join(root, 'src-userData'),
            notesRoot: sourceNotesDir,
            sqliteDb: activeSqliteDb,
          }).deps,
        );
        const pkgPath = path.join(root, 'backup.zip');
        await exportService.exportBackupPackage({ targetPath: pkgPath });

        // 1. Verify rendererPrefs passed to restoreBackupFile are written into pre-restore-*.zip
        const restoreOkService = createBackupService(
          createDeps({
            userDataDir,
            notesRoot,
            sqliteDb: activeSqliteDb,
          }).deps,
        );
        const restoreResult = await restoreOkService.restoreBackupFile(pkgPath, {
          rendererPrefs: { focusSettings: '{"preserved":true}' },
        });
        expect(restoreResult.ok).toBe(true);
        const preRestoreEntries = readZipBuffer(
          fs.readFileSync(restoreResult.preRestoreBackupPath),
        );
        const prefsRaw = preRestoreEntries.get('backup-prefs.json')?.toString('utf8');
        expect(prefsRaw).toBeDefined();
        const prefsJson = JSON.parse(prefsRaw!) as { renderer?: { focusSettings?: string } };
        expect(prefsJson.renderer?.focusSettings).toBe('{"preserved":true}');

        // 2. Clean notes & media, then trigger rollback on reconcileJournalMirror failure
        fs.rmSync(path.join(notesRoot, 'new-folder'), { recursive: true, force: true });
        fs.rmSync(path.join(userDataDir, 'media'), { recursive: true, force: true });

        const rollbackService = createBackupService(
          createDeps({
            userDataDir,
            notesRoot,
            sqliteDb: activeSqliteDb,
            reconcileJournalMirror: async () => {
              throw new Error('simulated mirror error');
            },
          }).deps,
        );

        await expect(rollbackService.restoreBackupFile(pkgPath)).rejects.toThrow(
          /simulated mirror error/,
        );
        expect(fs.existsSync(path.join(notesRoot, 'new-folder'))).toBe(false);
        expect(fs.existsSync(path.join(userDataDir, 'media', 'diet'))).toBe(false);
      } finally {
        activeStore.close();
      }
    });
  });

  describe('AUD-214: canonical lifemanager-file:// helper consistency', () => {
    it('outputs lifemanager-file:// URLs that pass isSafeImageSrc', () => {
      const url = filePathToCanonicalLifeManagerUrl('D:\\Media\\2026\\photo.webp');
      expect(url.startsWith('lifemanager-file://')).toBe(true);
      expect(isSafeImageSrc(url)).toBe(true);
    });
  });

  describe('AUD-223: zipArchive directory entries, header cross-checks, overlaps & strict decoding', () => {
    it('skips empty directory entries while rejecting non-empty directory entries', async () => {
      const dirBuf = buildRawZipBuffer([
        {
          cdNameBytes: Buffer.from('notes/', 'utf8'),
          data: Buffer.alloc(0),
          method: 0,
        },
        {
          cdNameBytes: Buffer.from('notes/hello.txt', 'utf8'),
          data: Buffer.from('world', 'utf8'),
          method: 0,
        },
      ]);

      const parsedMap = readZipBuffer(dirBuf);
      expect(Array.from(parsedMap.keys())).toEqual(['notes/hello.txt']);
      expect(parsedMap.get('notes/hello.txt')?.toString('utf8')).toBe('world');

      const zipFile = path.join(createTempDir('lm-batch3a-zip-dir-'), 'dir.zip');
      fs.writeFileSync(zipFile, dirBuf);
      const index = await readZipIndexFromFile(zipFile);
      expect(Array.from(index.entries.keys())).toEqual(['notes/hello.txt']);

      const nonEmptyDirBuf = buildRawZipBuffer([
        {
          cdNameBytes: Buffer.from('notes/', 'utf8'),
          data: Buffer.from('not-empty', 'utf8'),
          method: 0,
        },
      ]);
      expect(() => readZipBuffer(nonEmptyDirBuf)).toThrow();
    });

    it('rejects local vs central directory flags/name mismatch and local encrypted flag', async () => {
      const flagMismatchBuf = buildRawZipBuffer([
        {
          cdNameBytes: Buffer.from('a.txt', 'utf8'),
          data: Buffer.from('abc', 'utf8'),
          cdFlags: 0x0800,
          localFlags: 0x0000,
        },
      ]);
      expect(() => readZipBuffer(flagMismatchBuf)).toThrow();

      const localEncBuf = buildRawZipBuffer([
        {
          cdNameBytes: Buffer.from('a.txt', 'utf8'),
          data: Buffer.from('abc', 'utf8'),
          cdFlags: 0x0800,
          localFlags: 0x0801,
        },
      ]);
      expect(() => readZipBuffer(localEncBuf)).toThrow();

      const nameMismatchBuf = buildRawZipBuffer([
        {
          cdNameBytes: Buffer.from('a.txt', 'utf8'),
          localNameBytes: Buffer.from('b.txt', 'utf8'),
          data: Buffer.from('abc', 'utf8'),
        },
      ]);
      expect(() => readZipBuffer(nameMismatchBuf)).toThrow();

      const zipFile = path.join(createTempDir('lm-batch3a-zip-hdr-'), 'mismatch.zip');
      fs.writeFileSync(zipFile, nameMismatchBuf);
      await expect(readZipIndexFromFile(zipFile)).rejects.toThrow();
    });

    it('rejects overlapping compressed payload ranges in both readZipBuffer and readZipIndexFromFile', async () => {
      const overlapBuf = buildRawZipBuffer([
        {
          cdNameBytes: Buffer.from('one.txt', 'utf8'),
          data: Buffer.from('hello-world', 'utf8'),
          localHeaderOffsetOverride: 0,
        },
        {
          cdNameBytes: Buffer.from('two.txt', 'utf8'),
          data: Buffer.from('hello-world', 'utf8'),
          localHeaderOffsetOverride: 0,
        },
      ]);

      expect(() => readZipBuffer(overlapBuf)).toThrow();
      const zipFile = path.join(createTempDir('lm-batch3a-zip-ovl-'), 'overlap.zip');
      fs.writeFileSync(zipFile, overlapBuf);
      await expect(readZipIndexFromFile(zipFile)).rejects.toThrow();
    });

    it('throws strictly on invalid UTF-8 and invalid legacy filename bytes without emitting replacement char', () => {
      const invalidUtf8Flagged = buildRawZipBuffer([
        {
          cdNameBytes: Buffer.from([0xff, 0xfe, 0x61]),
          data: Buffer.from('x', 'utf8'),
          cdFlags: 0x0800,
        },
      ]);
      expect(() => readZipBuffer(invalidUtf8Flagged)).toThrow();

      const invalidLegacy = buildRawZipBuffer([
        {
          cdNameBytes: Buffer.from([0xff, 0x81]),
          data: Buffer.from('x', 'utf8'),
          cdFlags: 0x0000,
        },
      ]);
      expect(() => readZipBuffer(invalidLegacy)).toThrow();
    });

    it('enforces PKZIP 2.0 bounds in createZipBuffer', () => {
      expect(() =>
        createZipBuffer([{ name: 'a'.repeat(70_000), data: Buffer.from('x') }]),
      ).toThrow(ZipLimitError);
    });
  });

  describe('AUD-247: OS notification lifecycle & idle reset', () => {
    it('tracks active notifications, handles failed events safely, closes on dispose, and resets on idle', () => {
      const openPage = vi.fn();
      const manager = createNotificationManager({
        getSettings: () => ({
          notifications: {
            dailySummary: { enabled: true, time: '21:00' },
            focusReminder: { enabled: true, interval: 1 },
          },
        }),
        openPage,
        now: () => new Date(2026, 5, 14, 21, 5, 0, 0),
      });

      manager.tickDailySummaryReminder();
      expect(notificationInstances).toHaveLength(1);

      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      try {
        notificationInstances[0]!.emit('failed', new Error('OS toast failure'));
      } finally {
        errorSpy.mockRestore();
      }

      // Trigger focus reminder notification and verify idle payload resets state for next session
      manager.syncFocusReminderState({
        enabled: true,
        intervalMinutes: 1,
        isRunning: true,
        startedAtMs: 1_000_000,
        elapsedMs: 65_000,
        pageVisible: false,
      });
      expect(notificationInstances).toHaveLength(2);
      const secondNotif = notificationInstances[1]!;

      // Reset on idle payload allows firing again on next session before dispose
      manager.syncFocusReminderState({
        enabled: true,
        intervalMinutes: 1,
        isRunning: false,
        startedAtMs: null,
        elapsedMs: 0,
        pageVisible: false,
      });
      manager.syncFocusReminderState({
        enabled: true,
        intervalMinutes: 1,
        isRunning: true,
        startedAtMs: 1_000_000,
        elapsedMs: 65_000,
        pageVisible: false,
      });
      expect(notificationInstances).toHaveLength(3);
      const thirdNotif = notificationInstances[2]!;

      // dispose() closes active notifications, skips already-failed ones, and blocks post-dispose triggers
      manager.dispose();
      expect(secondNotif.close).toHaveBeenCalledTimes(1);
      expect(thirdNotif.close).toHaveBeenCalledTimes(1);
      expect(notificationInstances[0]!.close).not.toHaveBeenCalled();

      manager.syncFocusReminderState({
        enabled: true,
        intervalMinutes: 1,
        isRunning: false,
        startedAtMs: null,
        elapsedMs: 0,
        pageVisible: false,
      });
      manager.syncFocusReminderState({
        enabled: true,
        intervalMinutes: 1,
        isRunning: true,
        startedAtMs: 2_000_000,
        elapsedMs: 65_000,
        pageVisible: false,
      });
      expect(notificationInstances).toHaveLength(3);
    });
  });

  describe('AUD-258: corrupt-row sidecar backup & dailyStats deduplication', () => {
    it('writes .corrupt-rows-*.log sidecar when SqliteStore.open encounters corrupt JSON payloads', () => {
      const dir = createTempDir('lm-batch3a-corrupt-');
      const dbPath = path.join(dir, 'corrupt.db');
      const initial = SqliteStore.open(dbPath);
      initial.close();

      const rawDb = new Database(dbPath);
      rawDb
        .prepare('INSERT INTO "tasks" (ext_id, payload) VALUES (?, ?)')
        .run('bad-task', '{corrupt-task-json');
      rawDb
        .prepare('INSERT INTO "journals" (date, payload) VALUES (?, ?)')
        .run('2026-06-14', '{corrupt-journal-json');
      rawDb
        .prepare('INSERT INTO "settings_kv" (key, value) VALUES (?, ?)')
        .run('general', '{corrupt-settings-json');
      rawDb.close();

      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
      let reopened: SqliteStore | null = null;
      try {
        reopened = SqliteStore.open(dbPath);
      } finally {
        errorSpy.mockRestore();
      }
      reopened?.close();

      const logs = fs
        .readdirSync(dir)
        .filter((name) => name.startsWith('corrupt.db.corrupt-rows-') && name.endsWith('.log'));
      expect(logs).toHaveLength(1);
      const logContent = fs.readFileSync(path.join(dir, logs[0]!), 'utf8');
      expect(logContent).toContain('{corrupt-task-json');
      expect(logContent).toContain('{corrupt-journal-json');
      expect(logContent).toContain('{corrupt-settings-json');
    });

    it('deduplicates dailyStats by date keeping greater finite focusDuration', () => {
      expect(ARRAY_COLLECTIONS).toContain('dailyStats');
      const deduped = deduplicateEntityRecords('dailyStats', [
        { date: '2026-06-14', focusDuration: 25, completedTasks: 1 },
        { date: '2026-06-14', focusDuration: 60, completedTasks: 2 },
        { date: '2026-06-14', focusDuration: 30, completedTasks: 1 },
        { date: '2026-06-15', focusDuration: 45, completedTasks: 3 },
      ]) as Array<{ date: string; focusDuration: number }>;

      expect(deduped).toHaveLength(2);
      expect(deduped.find((d) => d.date === '2026-06-14')?.focusDuration).toBe(60);
      expect(deduped.find((d) => d.date === '2026-06-15')?.focusDuration).toBe(45);
    });
  });

  describe('AUD-290: zoom AltGr / Ctrl+Alt guard', () => {
    it('returns null when alt is true even if control and zoom keys are pressed', () => {
      expect(getZoomAction({ type: 'keyDown', control: true, alt: true, key: '0' })).toBeNull();
      expect(getZoomAction({ type: 'keyDown', control: true, alt: true, key: '=' })).toBeNull();
      expect(getZoomAction({ type: 'keyDown', control: true, alt: true, key: '-' })).toBeNull();

      expect(getZoomAction({ type: 'keyDown', control: true, alt: false, key: '0' })).toBe('reset');
      expect(getZoomAction({ type: 'keyDown', control: true, key: '=' })).toBe('zoomIn');
      expect(getZoomAction({ type: 'keyDown', control: true, key: '-' })).toBe('zoomOut');
    });
  });

  describe('LM-049 & LM-050: full 27-table inspect check and symlink-segment restore precheck', () => {
    it('rejects backup ZIP missing any of the 27 required tables during inspectBackupFile (LM-049)', async () => {
      const dir = createTempDir('lm-lm049-');
      const dbPath = path.join(dir, 'partial.db');
      const store = SqliteStore.open(dbPath);
      store.close();
      const rawDb = new Database(dbPath);
      rawDb.exec('DROP TABLE "sleepRecords"');
      rawDb.close();

      const zipPath = path.join(dir, 'partial.zip');
      const dbBytes = fs.readFileSync(dbPath);
      const manifest = {
        formatVersion: BACKUP_FORMAT_VERSION,
        appVersion: '2.3.0',
        exportedAt: new Date().toISOString(),
        storageBackend: 'sqlite',
        schemaVersion: SCHEMA_VERSION,
        notesIncluded: false,
        secretsExcluded: true,
        summary: {
          tasks: 0, habits: 0, journals: 0, focusLogs: 0, weeklyReviews: 0,
          aiChatSessions: 0, userProfileFields: 0, memoryItems: 0, notesFiles: 0,
        },
        entries: {
          'lifemanager.db': {
            bytes: dbBytes.byteLength,
            sha256: crypto.createHash('sha256').update(dbBytes).digest('hex'),
          },
        },
      };
      await writeZipFileFromEntries(zipPath, [
        { name: 'lifemanager.db', kind: 'file', filePath: dbPath },
        { name: 'manifest.json', kind: 'buffer', data: Buffer.from(JSON.stringify(manifest), 'utf8') },
      ] as any);

      const service = createBackupService({
        getUserDataDir: () => dir,
        getNotesRoot: () => path.join(dir, 'notes'),
        getAppVersion: () => '2.3.0',
        getSqliteDatabase: () => null,
        getLegacySnapshot: () => ({} as any),
        normalizeSnapshot: (raw) => raw as any,
        swapMainSqliteFile: async () => {},
        replaceAllLegacySnapshot: async () => {},
        readSafeStorePrefs: () => ({}),
        writeSafeStorePrefs: async () => {},
        reconcileJournalMirror: async () => {},
        syncFtsAfterRestore: async () => {},
      });

      const inspected = await service.inspectBackupFile(zipPath);
      expect(inspected.valid).toBe(false);
      expect(inspected.error).toContain('备份数据库缺少核心表：sleepRecords');
    });

    it('rejects restoring note or media files through a symlink/junction directory even when target exists (LM-050)', async () => {
      const dir = createTempDir('lm-lm050-');
      const userDataDir = path.join(dir, 'userData');
      const notesRoot = path.join(dir, 'notes');
      const outsideDir = path.join(dir, 'outside');
      const mediaRoot = path.join(userDataDir, 'media');
      fs.mkdirSync(notesRoot, { recursive: true });
      fs.mkdirSync(mediaRoot, { recursive: true });
      fs.mkdirSync(outsideDir, { recursive: true });
      fs.writeFileSync(path.join(outsideDir, 'target.md'), 'outside', 'utf8');
      fs.writeFileSync(path.join(outsideDir, 'pic.png'), 'png', 'utf8');

      const linkedNotes = path.join(notesRoot, 'linked');
      const linkedMedia = path.join(mediaRoot, 'linked');
      fs.symlinkSync(outsideDir, linkedNotes, process.platform === 'win32' ? 'junction' : 'dir');
      fs.symlinkSync(outsideDir, linkedMedia, process.platform === 'win32' ? 'junction' : 'dir');

      const dbPath = path.join(dir, 'valid.db');
      const store = SqliteStore.open(dbPath);
      store.close();
      const dbBytes = fs.readFileSync(dbPath);
      const noteBytes = Buffer.from('injected', 'utf8');
      const mediaBytes = Buffer.from('png2', 'utf8');
      const zipPath = path.join(dir, 'linked.zip');
      const sha = (b: Buffer) => crypto.createHash('sha256').update(b).digest('hex');
      const manifest = {
        formatVersion: BACKUP_FORMAT_VERSION,
        appVersion: '2.3.0',
        exportedAt: new Date().toISOString(),
        storageBackend: 'sqlite',
        schemaVersion: SCHEMA_VERSION,
        notesIncluded: true,
        secretsExcluded: true,
        summary: {
          tasks: 0, habits: 0, journals: 0, focusLogs: 0, weeklyReviews: 0,
          aiChatSessions: 0, userProfileFields: 0, memoryItems: 0, notesFiles: 1,
        },
        entries: {
          'lifemanager.db': { bytes: dbBytes.byteLength, sha256: sha(dbBytes) },
          'notes/linked/target.md': { bytes: noteBytes.byteLength, sha256: sha(noteBytes) },
          'media/linked/pic.png': { bytes: mediaBytes.byteLength, sha256: sha(mediaBytes) },
        },
      };
      await writeZipFileFromEntries(zipPath, [
        { name: 'lifemanager.db', kind: 'file', filePath: dbPath },
        { name: 'notes/linked/target.md', kind: 'buffer', data: noteBytes },
        { name: 'media/linked/pic.png', kind: 'buffer', data: mediaBytes },
        { name: 'manifest.json', kind: 'buffer', data: Buffer.from(JSON.stringify(manifest), 'utf8') },
      ] as any);

      const service = createBackupService({
        getUserDataDir: () => userDataDir,
        getNotesRoot: () => notesRoot,
        getAppVersion: () => '2.3.0',
        getSqliteDatabase: () => null,
        getLegacySnapshot: () => ({} as any),
        normalizeSnapshot: (raw) => raw as any,
        swapMainSqliteFile: async () => {},
        replaceAllLegacySnapshot: async () => {},
        readSafeStorePrefs: () => ({}),
        writeSafeStorePrefs: async () => {},
        reconcileJournalMirror: async () => {},
        syncFtsAfterRestore: async () => {},
      });

      await expect(service.restoreBackupFile(zipPath)).rejects.toThrow(/符号链接|目录联接/);
      expect(fs.readFileSync(path.join(outsideDir, 'target.md'), 'utf8')).toBe('outside');
      expect(fs.readFileSync(path.join(outsideDir, 'pic.png'), 'utf8')).toBe('png');
    });
  });
});
