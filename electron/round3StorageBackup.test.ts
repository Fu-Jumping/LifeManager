// @vitest-environment node
import fs from 'node:fs';
import os from 'node:os';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  clearV2Tables,
  getMainDB,
  normalizeImportedDBSnapshot,
  normalizeStoredDBSnapshot,
  replaceAllDBData,
  setBackupOperationInFlight,
  setDbLifecycleHooks,
  setupDB,
} from './db';
import { registerAIRun, resetAIRunCancellationForTests } from './ai/runCancellation';
import { setupNotesHandlers } from './notes';
import { setupJournalLibraryHandlers } from './journalLibrary';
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

const { ipcHandlersMap, mockElectronTempRoot } = vi.hoisted(() => ({
  ipcHandlersMap: new Map<string, (...args: any[]) => any>(),
  mockElectronTempRoot: { value: '' },
}));

vi.mock('electron', () => {
  const electronMock = {
    app: {
      getPath: (name: string) => {
        const base = mockElectronTempRoot.value || os.tmpdir();
        return name === 'documents' ? path.join(base, 'Documents') : base;
      },
      getVersion: () => '2.3.0',
    },
    BrowserWindow: {
      getAllWindows: () => [],
      fromWebContents: vi.fn(),
    },
    ipcMain: {
      handle: vi.fn((channel: string, handler: (...args: any[]) => any) => {
        ipcHandlersMap.set(channel, handler);
      }),
      removeHandler: vi.fn((channel: string) => {
        ipcHandlersMap.delete(channel);
      }),
      on: vi.fn(),
      removeListener: vi.fn(),
    },
    shell: {
      trashItem: vi.fn(),
      showItemInFolder: vi.fn(),
      openPath: vi.fn(async () => ''),
    },
    dialog: {
      showSaveDialog: vi.fn(async () => ({ canceled: true, filePath: '' })),
    },
    safeStorage: {
      isEncryptionAvailable: () => false,
      encryptString: (value: string) => Buffer.from(value, 'utf8'),
      decryptString: (buffer: Buffer) => buffer.toString('utf8'),
    },
  };
  return {
    ...electronMock,
    default: electronMock,
  };
});

vi.mock('electron-store', () => ({
  default: class {
    get = vi.fn(() => undefined);
    set = vi.fn();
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

  afterEach(async () => {
    try {
      const { resetIpcSenderRegistryForTests } = await import('./ipcSenderGuard');
      resetIpcSenderRegistryForTests();
    } catch {
      // ignore
    }
    setBackupOperationInFlight(false);
    setDbLifecycleHooks({});
    resetAIRunCancellationForTests();
    mockElectronTempRoot.value = '';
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
      await snapshotSvc.captureSnapshot({ batchId: 'b1', clientId: 'codex', capturedAt: '2026-12-24T00:00:00.000Z' });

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
        data: {},
        summary: 'wrote',
        mutatedCollections: ['tasks'],
      }),
    });

    const response = await manager.executeTool({
      toolName: 'task.create',
      args: { title: 'Test' },
      context: {
        clientId: 'codex',
        scope: 'write_r1',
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

  it('STOR-7: normalizeImportedDBSnapshot and replaceAllDBData deduplicate numeric/string duplicate IDs across all 24 entity collections', async () => {
    const dir = makeTempDir('r3-stor7-');
    const store = SqliteStore.open(path.join(dir, 'lifemanager.db'));
    const isoOld = '2026-12-20T08:00:00.000Z';
    const isoNew = '2026-12-24T08:00:00.000Z';
    try {
      const imported = {
        tasks: [
          { id: 1 as unknown as string, title: 'Old Task', status: 'todo', isDailyPlan: false, timeSpent: 0, createdAt: isoOld, updatedAt: isoOld },
          { id: '1', title: 'New Task', status: 'completed', isDailyPlan: false, timeSpent: 25, createdAt: isoOld, updatedAt: isoNew },
        ],
        taskOccurrences: [
          { id: 'occ-1', taskId: '1', occurrenceDate: '2026-12-24', createdAt: isoOld, updatedAt: isoOld },
          { id: 'occ-1', taskId: '1', occurrenceDate: '2026-12-24', statusOverride: 'completed', createdAt: isoOld, updatedAt: isoNew },
        ],
        habits: [
          { id: 2 as unknown as string, title: 'Old Habit', type: 'boolean', goal: 1, unit: '次', frequency: { type: 'daily' }, archived: false, createdAt: isoOld, updatedAt: isoOld },
          { id: '2', title: 'New Habit', type: 'boolean', goal: 1, unit: '次', frequency: { type: 'daily' }, archived: false, createdAt: isoOld, updatedAt: isoNew },
        ],
        habitRecords: [
          { id: 'hr-1', habitId: '2', date: '2026-12-24', value: 0, completed: false, createdAt: isoOld, updatedAt: isoOld },
          { id: 'hr-1', habitId: '2', date: '2026-12-24', value: 1, completed: true, createdAt: isoOld, updatedAt: isoNew },
        ],
        focusLogs: [
          { id: 'fl-1', date: '2026-12-24', startTime: '09:00', endTime: '09:25', duration: 25, tag: '旧', createdAt: isoOld, updatedAt: isoOld },
          { id: 'fl-1', date: '2026-12-24', startTime: '09:00', endTime: '09:30', duration: 30, tag: '新', createdAt: isoOld, updatedAt: isoNew },
        ],
        progressRecords: [
          { id: 'pr-1', taskId: '1', date: '2026-12-24', unitType: 'count', delta: 1, createdAt: isoOld },
          { id: 'pr-1', taskId: '1', date: '2026-12-24', unitType: 'count', delta: 3, createdAt: isoNew },
        ],
        countdowns: [
          { id: 'cd-1', title: '旧倒计时', targetDate: '2027-01-01', category: '考试', createdAt: isoOld },
          { id: 'cd-1', title: '新倒计时', targetDate: '2027-01-01', category: '考试', createdAt: isoNew },
        ],
        reflectionLetters: [
          { id: 'rl-1', weekStart: '2026-12-14', weekEnd: '2026-12-20', title: '旧信', content: 'old', createdAt: isoOld },
          { id: 'rl-1', weekStart: '2026-12-14', weekEnd: '2026-12-20', title: '新信', content: 'new', createdAt: isoNew },
        ],
        aiMemoryCards: [
          { id: 'mc-1', title: '旧卡', content: 'old', kind: 'preference', status: 'active', createdAt: isoOld, updatedAt: isoOld },
          { id: 'mc-1', title: '新卡', content: 'new', kind: 'preference', status: 'active', createdAt: isoOld, updatedAt: isoNew },
        ],
        aiChatSessions: [
          { id: 's-1', title: '旧会话', source: 'ai-assistant', createdAt: isoOld, updatedAt: isoOld },
          { id: 's-1', title: '新会话', source: 'ai-assistant', createdAt: isoOld, updatedAt: isoNew },
        ],
        aiChatMessages: [
          { id: 'm-1', sessionId: 's-1', role: 'user', status: 'complete', text: 'old', createdAt: isoOld },
          { id: 'm-1', sessionId: 's-1', role: 'user', status: 'complete', text: 'new', createdAt: isoNew },
        ],
        aiActionProposals: [
          { id: 'ap-1', toolName: 'task.create', status: 'pending', createdAt: isoOld, updatedAt: isoOld },
          { id: 'ap-1', toolName: 'task.create', status: 'executed', createdAt: isoOld, updatedAt: isoNew },
        ],
        aiActionExecutions: [
          { id: 'ae-1', commandName: 'task.create', executedAt: isoOld },
          { id: 'ae-1', commandName: 'task.create', executedAt: isoNew },
        ],
        aiAssistantProfiles: [
          { id: 'prof-1', name: '旧助手', updatedAt: isoOld },
          { id: 'prof-1', name: '新助手', updatedAt: isoNew },
        ],
        aiExternalToolConfigs: [
          { id: 'tc-1', kind: 'mcp', enabled: false, updatedAt: isoOld },
          { id: 'tc-1', kind: 'mcp', enabled: true, updatedAt: isoNew },
        ],
      } as unknown as Partial<DBData>;

      const normalized = normalizeImportedDBSnapshot(imported);
      expect(normalized.tasks).toHaveLength(1);
      expect(normalized.tasks[0]?.id).toBe('1');
      expect(normalized.tasks[0]?.title).toBe('New Task');
      expect(normalized.taskOccurrences).toHaveLength(1);
      expect(normalized.habits).toHaveLength(1);
      expect(normalized.habits[0]?.id).toBe('2');
      expect(normalized.habitRecords).toHaveLength(1);
      expect(normalized.focusLogs).toHaveLength(1);
      expect(normalized.progressRecords).toHaveLength(1);
      expect(normalized.countdowns).toHaveLength(1);
      expect(normalized.reflectionLetters).toHaveLength(1);
      expect(normalized.aiMemoryCards).toHaveLength(1);
      expect(normalized.aiChatSessions).toHaveLength(1);
      expect(normalized.aiChatMessages).toHaveLength(1);
      expect(normalized.aiActionProposals).toHaveLength(1);
      expect(normalized.aiActionExecutions).toHaveLength(1);
      expect(normalized.aiAssistantProfiles).toHaveLength(1);
      expect(normalized.aiExternalToolConfigs).toHaveLength(1);

      // Must persist cleanly to real SQLite without SQLITE_CONSTRAINT_UNIQUE
      await expect(replaceAllDBData(store, imported)).resolves.toBeDefined();
      expect(store.data.tasks.map((t) => t.id)).toEqual(['1']);
    } finally {
      store.close();
    }
  });

  it('STOR-5: notes and journalLibrary mutating IPC handlers reject writes while backupOperationInFlight is true', async () => {
    const dir = makeTempDir('r3-stor5-guards-');
    mockElectronTempRoot.value = dir;
    setupNotesHandlers();
    setupJournalLibraryHandlers();

    const notesRoot = path.join(dir, 'Documents', '青竹', 'Notes');
    const journalsRoot = path.join(dir, 'Documents', '青竹', 'Journals');
    fs.mkdirSync(notesRoot, { recursive: true });
    fs.mkdirSync(journalsRoot, { recursive: true });
    const noteFile = path.join(notesRoot, 'existing.md');
    fs.writeFileSync(noteFile, '# Existing', 'utf-8');

    const { registerMainWindowSender } = await import('./ipcSenderGuard');
    const mainSender = { getURL: () => pathToFileURL(path.resolve('dist/index.html')).href, isDestroyed: () => false };
    registerMainWindowSender(mainSender);
    const mainEv = { sender: mainSender, senderFrame: { parent: null } };

    setBackupOperationInFlight(true);
    try {
      const noteWrites = await Promise.all([
        ipcHandlersMap.get('notes:write-meta')!(mainEv, { docs: {}, folders: {} }),
        ipcHandlersMap.get('notes:write-file')!(mainEv, noteFile, '# Updated'),
        ipcHandlersMap.get('notes:create')!(mainEv, path.join(notesRoot, 'new.md'), 'file'),
        ipcHandlersMap.get('notes:rename')!(mainEv, noteFile, path.join(notesRoot, 'renamed.md')),
        ipcHandlersMap.get('notes:delete')!(mainEv, noteFile),
        ipcHandlersMap.get('notes:move')!(mainEv, noteFile, path.join(notesRoot, 'moved.md')),
        ipcHandlersMap.get('notes:import')!(mainEv, noteFile, notesRoot),
        ipcHandlersMap.get('notes:set-root')!(mainEv, notesRoot),
      ]);
      for (const res of noteWrites) {
        expect(res).toMatchObject({ success: false });
        expect(String((res as { error?: string }).error)).toContain('备份或恢复');
      }

      const journalWrites = await Promise.all([
        ipcHandlersMap.get('journal-library:write-file')!(
          mainEv,
          path.join(journalsRoot, '2026', '2026-12', '2026-12-24.md'),
          'content',
        ),
        ipcHandlersMap.get('journal-library:upsert-entry')!(
          mainEv,
          { date: '2026-12-24', lifeLog: 'content' },
        ),
        ipcHandlersMap.get('journal-library:update-meta')!(
          mainEv,
          { date: '2026-12-24', starred: true },
        ),
      ]);
      for (const res of journalWrites) {
        expect(res).toMatchObject({ success: false });
        expect(String((res as { error?: string }).error)).toContain('备份或恢复');
      }
    } finally {
      setBackupOperationInFlight(false);
    }
  });

  it('STOR-8/AIBE-4: db:replace-all and db:clear-all cancel active AI runs and invoke full lifecycle reset hooks', async () => {
    const dir = makeTempDir('r3-stor8-db-');
    mockElectronTempRoot.value = dir;
    await setupDB();

    try {
      const { registerMainWindowSender } = await import('./ipcSenderGuard');
      const mainSender = { getURL: () => pathToFileURL(path.resolve('dist/index.html')).href, isDestroyed: () => false };
      registerMainWindowSender(mainSender);
      const mainEv = { sender: mainSender, senderFrame: { parent: null } };

      const prepareForDestructiveChange = vi.fn(async () => {});
      const purgeExternalUndoHistory = vi.fn(async () => {});
      const clearFocusDeferralTray = vi.fn(async () => {});
      const onDatabaseCleared = vi.fn();
      setDbLifecycleHooks({
        prepareForDestructiveChange,
        purgeExternalUndoHistory,
        clearFocusDeferralTray,
        onDatabaseCleared,
      });

      const replaceHandler = ipcHandlersMap.get('db:replace-all')!;
      const clearHandler = ipcHandlersMap.get('db:clear-all')!;

      // 1) db:replace-all cancels active AI run and invokes all reset hooks
      const run1 = registerAIRun('run-during-replace');
      expect(run1.signal?.aborted).toBe(false);
      await replaceHandler(mainEv, { tasks: [], habits: [] });
      expect(run1.signal?.aborted).toBe(true);
      expect(prepareForDestructiveChange).toHaveBeenCalledWith('replace-all');
      expect(purgeExternalUndoHistory).toHaveBeenCalledTimes(1);
      expect(clearFocusDeferralTray).toHaveBeenCalledTimes(1);
      expect(onDatabaseCleared).toHaveBeenCalledTimes(1);
      run1.cleanup();

      // 2) db:clear-all cancels active AI run and invokes all reset hooks
      prepareForDestructiveChange.mockClear();
      purgeExternalUndoHistory.mockClear();
      clearFocusDeferralTray.mockClear();
      onDatabaseCleared.mockClear();

      const run2 = registerAIRun('run-during-clear');
      expect(run2.signal?.aborted).toBe(false);
      await clearHandler(mainEv, { keepSettings: true });
      expect(run2.signal?.aborted).toBe(true);
      expect(prepareForDestructiveChange).toHaveBeenCalledWith('clear-all');
      expect(purgeExternalUndoHistory).toHaveBeenCalledTimes(1);
      expect(clearFocusDeferralTray).toHaveBeenCalledTimes(1);
      expect(onDatabaseCleared).toHaveBeenCalledTimes(1);
      run2.cleanup();
    } finally {
      try {
        (getMainDB() as unknown as { close?: () => void }).close?.();
      } catch {
        // Ignore if not initialized
      }
    }
  });
});
