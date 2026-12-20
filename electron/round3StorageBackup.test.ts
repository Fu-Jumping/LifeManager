// @vitest-environment node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { clearV2Tables, normalizeStoredDBSnapshot } from './db';
import { createAgentMemoryRepository } from './storage/agentMemoryRepository';
import { normalizeColumnValue } from './storage/collectionCodec';
import { getSharedFtsIndexRepository } from './storage/ftsIndexRepository';
import { archiveCorruptSqliteFile } from './storage/jsonMigrator';
import { SqliteStore } from './storage/sqliteStore';
import { createZipBuffer } from './backup/zipArchive';
import { createBackupService } from './backup/backupService';
import { createExternalSnapshotService } from './external/snapshotService';
import { createExternalAgentLeaseManager } from './external/leaseManager';
import { createExternalAuditStore } from './external/auditStore';
import { createBatchUndoManager } from './external/batchUndoManager';
import { BACKUP_FORMAT_VERSION } from '../src/types/backup';
import { SCHEMA_VERSION } from './storage/schema';
import type { DBData } from '../src/types';

vi.mock('electron', () => ({
  app: {
    getPath: () => os.tmpdir(),
    getVersion: () => '2.3.0',
  },
  BrowserWindow: {
    getAllWindows: () => [],
  },
  ipcMain: {
    handle: vi.fn(),
  },
}));

const createEmptyData = (): DBData => normalizeStoredDBSnapshot({});

describe('Round 3 Slice A — storage, backup, FTS, and lease hardening', () => {
  const tempDirs: string[] = [];
  const makeTempDir = (prefix: string) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
    tempDirs.push(dir);
    return dir;
  };

  afterEach(() => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir && fs.existsSync(dir)) {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    }
  });

  it('M-01: clearV2Tables wipes all v2 entity tables and memory_items_fts with foreign keys on', () => {
    const dir = makeTempDir('r3-m01-');
    const store = SqliteStore.open(path.join(dir, 'lifemanager.db'));
    try {
      const db = store.getDatabase();
      const repo = createAgentMemoryRepository(db);
      repo.upsertProfileField({
        fieldKey: 'goal',
        category: 'goals',
        label: '目标',
        valueText: '每日阅读',
        actor: 'user',
        authority: 'user_locked',
      });
      const memA = repo.addMemoryItem({
        id: 'mem-a',
        memoryType: 'semantic',
        domain: 'study',
        title: 'A',
        content: 'old memory',
      });
      repo.addMemoryItem({
        id: 'mem-b',
        memoryType: 'semantic',
        domain: 'study',
        title: 'B',
        content: 'new memory',
      });
      db.prepare('UPDATE memory_items SET superseded_by = ? WHERE id = ?').run('mem-b', memA.id);
      db.prepare(
        `INSERT INTO "agent_pending_runs" (run_id, session_id, assistant_message_id, state_json, expected_versions_json, status, expires_at, created_at, updated_at)
         VALUES ('r1', 's1', 'm1', '{}', '[]', 'awaiting_approval', '2026-12-31T00:00:00.000Z', '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z')`,
      ).run();

      clearV2Tables(db);

      expect(db.pragma('foreign_keys', { simple: true })).toBe(1);
      expect((db.prepare('SELECT COUNT(*) AS c FROM memory_items').get() as { c: number }).c).toBe(0);
      expect((db.prepare('SELECT COUNT(*) AS c FROM memory_items_fts').get() as { c: number }).c).toBe(0);
      expect((db.prepare('SELECT COUNT(*) AS c FROM user_profile_fields').get() as { c: number }).c).toBe(0);
      expect((db.prepare('SELECT COUNT(*) AS c FROM agent_pending_runs').get() as { c: number }).c).toBe(0);
      expect((db.prepare('SELECT COUNT(*) AS c FROM memory_audit_log').get() as { c: number }).c).toBe(0);
    } finally {
      store.close();
    }
  });

  it('M-02: archiveCorruptSqliteFile moves -wal/-shm/-journal sidecars alongside the corrupt DB', () => {
    const dir = makeTempDir('r3-m02-');
    const sqlitePath = path.join(dir, 'lifemanager.db');
    fs.writeFileSync(sqlitePath, 'bad');
    fs.writeFileSync(`${sqlitePath}-wal`, 'wal');
    fs.writeFileSync(`${sqlitePath}-shm`, 'shm');
    fs.writeFileSync(`${sqlitePath}-journal`, 'journal');

    const archived = archiveCorruptSqliteFile(sqlitePath);
    expect(fs.existsSync(archived)).toBe(true);
    expect(fs.existsSync(`${archived}-wal`)).toBe(true);
    expect(fs.existsSync(`${archived}-shm`)).toBe(true);
    expect(fs.existsSync(`${archived}-journal`)).toBe(true);
    expect(fs.existsSync(`${sqlitePath}-wal`)).toBe(false);
    expect(fs.existsSync(`${sqlitePath}-shm`)).toBe(false);
    expect(fs.existsSync(`${sqlitePath}-journal`)).toBe(false);
  });

  it('M-05: inspectBackupFile rejects unlisted ZIP entries and hidden dot-directories', async () => {
    const dir = makeTempDir('r3-m05-');
    const userDataDir = path.join(dir, 'userData');
    const notesRoot = path.join(dir, 'notes');
    fs.mkdirSync(userDataDir, { recursive: true });
    fs.mkdirSync(notesRoot, { recursive: true });

    const service = createBackupService({
      getUserDataDir: () => userDataDir,
      getNotesRoot: () => notesRoot,
      getAppVersion: () => '2.3.0',
      getSqliteDatabase: () => null,
      getLegacySnapshot: () => createEmptyData(),
      normalizeSnapshot: (raw) => ({ ...createEmptyData(), ...(raw as Partial<DBData>) }),
      swapMainSqliteFile: async () => {},
      replaceAllLegacySnapshot: async () => {},
      reconcileJournalMirror: async () => {},
      syncFtsAfterRestore: async () => {},
      readSafeStorePrefs: () => ({}),
      writeSafeStorePrefs: () => {},
    });

    const snapshotBytes = Buffer.from(JSON.stringify(createEmptyData()), 'utf-8');
    const crypto = await import('node:crypto');
    const sha256 = (b: Buffer) => crypto.createHash('sha256').update(b).digest('hex');

    const unlistedZip = path.join(dir, 'unlisted.zip');
    fs.writeFileSync(
      unlistedZip,
      createZipBuffer([
        {
          name: 'manifest.json',
          data: Buffer.from(JSON.stringify({
            formatVersion: BACKUP_FORMAT_VERSION,
            appVersion: '2.3.0',
            exportedAt: new Date().toISOString(),
            storageBackend: 'json',
            schemaVersion: SCHEMA_VERSION,
            secretsExcluded: true,
            summary: {
              tasks: 0, habits: 0, journals: 0, focusLogs: 0, weeklyReviews: 0,
              aiChatSessions: 0, userProfileFields: 0, memoryItems: 0, notesFiles: 0,
            },
            entries: {
              'db-snapshot.json': { bytes: snapshotBytes.length, sha256: sha256(snapshotBytes) },
            },
          }), 'utf-8'),
        },
        { name: 'db-snapshot.json', data: snapshotBytes },
        { name: 'lifemanager.db', data: Buffer.from('unlisted-db') },
      ]),
    );
    const unlistedResult = await service.inspectBackupFile(unlistedZip);
    expect(unlistedResult.valid).toBe(false);
    expect(unlistedResult.error).toContain('未登记');

    const hiddenBytes = Buffer.from('evil', 'utf-8');
    const dotDirZip = path.join(dir, 'dotdir.zip');
    fs.writeFileSync(
      dotDirZip,
      createZipBuffer([
        {
          name: 'manifest.json',
          data: Buffer.from(JSON.stringify({
            formatVersion: BACKUP_FORMAT_VERSION,
            appVersion: '2.3.0',
            exportedAt: new Date().toISOString(),
            storageBackend: 'json',
            schemaVersion: SCHEMA_VERSION,
            secretsExcluded: true,
            summary: {
              tasks: 0, habits: 0, journals: 0, focusLogs: 0, weeklyReviews: 0,
              aiChatSessions: 0, userProfileFields: 0, memoryItems: 0, notesFiles: 1,
            },
            entries: {
              'db-snapshot.json': { bytes: snapshotBytes.length, sha256: sha256(snapshotBytes) },
              'notes/.hidden/a.md': { bytes: hiddenBytes.length, sha256: sha256(hiddenBytes) },
            },
          }), 'utf-8'),
        },
        { name: 'db-snapshot.json', data: snapshotBytes },
        { name: 'notes/.hidden/a.md', data: hiddenBytes },
      ]),
    );
    const dotResult = await service.inspectBackupFile(dotDirZip);
    expect(dotResult.valid).toBe(false);
    expect(dotResult.error).toContain('非法笔记路径');
  });

  it('M-06: restoreV2TablesFromSqliteBackup disables foreign_keys outside transaction for self-referential rows', async () => {
    const dir = makeTempDir('r3-m06-');
    const userDataDir = path.join(dir, 'userData');
    fs.mkdirSync(userDataDir, { recursive: true });
    const liveStore = SqliteStore.open(path.join(userDataDir, 'lifemanager.db'));
    try {
      const liveDb = liveStore.getDatabase();
      const repo = createAgentMemoryRepository(liveDb);
      const a = repo.addMemoryItem({ id: 'a', memoryType: 'semantic', domain: 'work', title: 'A', content: 'first' });
      repo.addMemoryItem({ id: 'b', memoryType: 'semantic', domain: 'work', title: 'B', content: 'second' });
      // Self-referential FK where earlier row A references later row B
      liveDb.prepare('UPDATE memory_items SET superseded_by = ? WHERE id = ?').run('b', a.id);

      const snapshotSvc = createExternalSnapshotService({
        getUserDataDir: () => userDataDir,
        getSqliteDatabase: () => liveDb,
        getDBData: () => liveStore.data,
        setDBData: async (next) => {
          liveStore.data = next;
          await liveStore.write();
        },
      });
      await snapshotSvc.captureSnapshot({ batchId: 'b1', toolName: 'test', riskLevel: 'r1' });

      // Mutate and restore via fallback path (no swapMainSqliteFile)
      liveDb.prepare('DELETE FROM memory_items').run();
      const restored = await snapshotSvc.restoreSnapshot('b1');
      expect(restored.restoredDb).toBe(true);
      expect(liveDb.pragma('foreign_keys', { simple: true })).toBe(1);
      const rows = liveDb.prepare('SELECT id, superseded_by FROM memory_items ORDER BY id').all();
      expect(rows).toEqual([
        { id: 'a', superseded_by: 'b' },
        { id: 'b', superseded_by: null },
      ]);
    } finally {
      liveStore.close();
    }
  });

  it('M-07: leaseManager.executeTool reports ok:false when auto-batch commit fails', async () => {
    const dir = makeTempDir('r3-m07-');
    let snapshot = createEmptyData();
    const auditStore = createExternalAuditStore({ getUserDataDir: () => dir });
    const snapshotService = createExternalSnapshotService({
      getUserDataDir: () => dir,
      getDBData: () => snapshot,
      setDBData: async (next) => {
        snapshot = next;
      },
    });
    const batchUndoManager = createBatchUndoManager({
      auditStore,
      snapshotService,
      mutateDB: async (mutator) => {
        const res = mutator(snapshot);
        return res.result;
      },
      getDBData: () => snapshot,
    });
    vi.spyOn(batchUndoManager, 'commitBatch').mockRejectedValueOnce(new Error('commit boom'));

    const manager = createExternalAgentLeaseManager({
      auditStore,
      batchUndoManager,
      snapshotService,
      focusDeferralTray: {
        getPendingCount: () => 0,
        getPendingItems: () => [],
        enqueueFocusCompletion: () => {},
        flushPendingFocusCompletions: async () => 0,
        listPendingFocusCompletions: () => [],
        getPendingFocusCompletions: () => [],
        clearPendingFocusCompletions: () => {},
      } as any,
      getDBData: () => snapshot,
      mutateDB: async (mutator) => mutator(snapshot).result,
      executeToolCall: async () => ({
        kind: 'ok',
        summary: 'wrote',
        mutatedCollections: ['tasks'],
      }),
      isRendererDirty: () => false,
    });

    const response = await manager.executeTool({
      toolName: 'task.create',
      args: { title: 'Test' },
      riskLevel: 'r1',
      context: {
        clientId: 'codex',
        scope: 'write_r1',
        tokenType: 'scoped',
      },
    });
    expect(response).toMatchObject({ ok: false, undoAvailable: false, errorCode: 'COMMIT_FAILED' });
  });

  it('M-08: normalizeColumnValue maps whitespace-only strings to null', () => {
    expect(normalizeColumnValue('')).toBeNull();
    expect(normalizeColumnValue('   ')).toBeNull();
    expect(normalizeColumnValue('abc')).toBe('abc');
  });

  it('M-09 & Q-01: shared FTS repo deduplicates duplicate rows and uses raw fallback on cold cache', () => {
    const dir = makeTempDir('r3-m09-');
    const db = new Database(path.join(dir, 'fts.db'));
    try {
      db.exec(`
        CREATE VIRTUAL TABLE fts_notes USING fts5(
          note_path UNINDEXED, content_hash UNINDEXED, title, segmented_text, tags_text
        );
        CREATE VIRTUAL TABLE fts_records USING fts5(
          record_key UNINDEXED, source_type UNINDEXED, record_date UNINDEXED, content_hash UNINDEXED, title, segmented_text
        );
      `);
      const repo1 = getSharedFtsIndexRepository(db);
      const repo2 = getSharedFtsIndexRepository(db);
      expect(repo1).toBe(repo2);

      // Seed duplicate rows directly
      const ins = db.prepare('INSERT INTO fts_notes (note_path, content_hash, title, segmented_text, tags_text) VALUES (?, ?, ?, ?, ?)');
      ins.run('a.md', 'h1', '高数', '高 数 数学 笔记', '高 数 高数 作业');
      ins.run('a.md', 'h2', '高数', '高 数 数学 笔记', '高 数 高数 作业');

      repo1.setNoteRawFallback((notePath) =>
        notePath === 'a.md'
          ? { content: '高数学习笔记原文内容', tags: ['高数作业', '期中复习'] }
          : null,
      );

      const hits = repo2.searchNotes({ query: '高数', limit: 5 });
      expect(hits.length).toBeGreaterThan(0);
      expect(hits[0]!.excerpt).toContain('高数学习笔记原文内容');
      expect(hits[0]!.tags).toEqual(['高数作业', '期中复习']);

      repo1.syncNotesBatch([]);
      expect((db.prepare('SELECT COUNT(*) AS c FROM fts_notes').get() as { c: number }).c).toBe(0);
    } finally {
      db.close();
    }
  });

  it('Q-10: agentMemoryRepository handles NaN limit and FTS failure without crashing', () => {
    const dir = makeTempDir('r3-q10-');
    const store = SqliteStore.open(path.join(dir, 'mem.db'));
    try {
      const db = store.getDatabase();
      const repo = createAgentMemoryRepository(db);
      repo.addMemoryItem({
        id: 'm1',
        memoryType: 'semantic',
        domain: 'study',
        title: '阅读习惯',
        content: '睡前读纸质书三十分钟',
      });
      const res = repo.searchMemories({ query: '纸质书', limit: Number.NaN });
      expect(Array.isArray(res)).toBe(true);
      expect(res.length).toBe(1);
      const audits = repo.listAuditLogs({ limit: Number.NaN });
      expect(Array.isArray(audits)).toBe(true);

      // Corrupt FTS table reference to force fallback to LIKE
      db.exec('DROP TABLE memory_items_fts');
      const likeRes = repo.searchMemories({ query: '纸质书', limit: 10 });
      expect(likeRes.length).toBe(1);
    } finally {
      store.close();
    }
  });
});
