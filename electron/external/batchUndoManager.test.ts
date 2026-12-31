import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DBData } from '../../src/types';
import { normalizeStoredDBSnapshot } from '../db';
import { reconcileJournalLibraryMirror, syncJournalMirror } from '../journalLibrary';
import { readNotesMetaFromRoot, writeNotesMetaToRoot } from '../shared/notesFsCore';
import { createAgentMemoryRepository } from '../storage/agentMemoryRepository';
import { createFtsIndexRepository } from '../storage/ftsIndexRepository';
import { SqliteStore } from '../storage/sqliteStore';
import { createExternalAuditStore } from './auditStore';
import { createBatchUndoManager } from './batchUndoManager';
import { createExternalSnapshotService } from './snapshotService';
import { attachPostWriteCheckToUndoToken } from '../ai/tools/agentUndo';
import { createMemoryTools } from '../ai/tools/memoryTools';
import { createNotesTools } from '../ai/tools/notesTools';
import { createAgentToolRegistry } from '../ai/tools/toolRegistry';
import { createWriteTools } from '../ai/tools/writeTools';

const tempDirs: string[] = [];

const createTempWorkspace = async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'lm-batch-undo-'));
  tempDirs.push(root);
  const userDataDir = path.join(root, 'userData');
  const notesRoot = path.join(root, 'notes');
  const journalRoot = path.join(root, 'journals');
  await fs.mkdir(userDataDir, { recursive: true });
  await fs.mkdir(notesRoot, { recursive: true });
  await fs.mkdir(journalRoot, { recursive: true });
  return { root, userDataDir, notesRoot, journalRoot };
};

const buildSeedSnapshot = (): DBData =>
  normalizeStoredDBSnapshot({
    tasks: [
      {
        id: 'task-seed-1',
        title: '初始任务：整理周计划',
        status: 'todo',
        quadrant: 'q1',
        dateMode: 'single',
        planDate: '2026-12-18',
        startDate: '2026-12-18',
        isDailyPlan: false,
        timeSpent: 0,
        createdAt: '2026-12-18T08:00:00.000Z',
        updatedAt: '2026-12-18T08:00:00.000Z',
      },
    ],
    journals: {
      '2026-12-18': {
        date: '2026-12-18',
        lifeLog: '初始日记内容：早起完成晨读',
        showInLibrary: true,
        mood: '平静',
        updatedAt: '2026-12-18T08:30:00.000Z',
      },
    },
  });

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      await fs.rm(dir, { recursive: true, force: true });
    }
  }
});

describe('external batchUndoManager + snapshotService + auditStore', () => {
  it('restores DB collections, Journals/*.md, Notes/*.md + note-meta.json, memory_items, and FTS5 indexes on undoBatch', async () => {
    const { userDataDir, notesRoot, journalRoot } = await createTempWorkspace();
    const dbPath = path.join(userDataDir, 'lifemanager.db');

    const store = SqliteStore.open(dbPath);
    store.data = buildSeedSnapshot();
    await store.write();

    const sqliteDb = store.getDatabase();
    const ftsRepo = createFtsIndexRepository(sqliteDb);
    const memoryRepo = createAgentMemoryRepository(sqliteDb);

    // Seed initial disk mirrors & notes & FTS5
    await reconcileJournalLibraryMirror(journalRoot, store.data.journals);
    await fs.writeFile(path.join(notesRoot, 'note-a.md'), '# Note A\n原始内容\n', 'utf-8');
    await writeNotesMetaToRoot(notesRoot, {
      version: 1,
      docs: {
        'note-a.md': { tags: ['初始标签'], starred: false },
      },
    });
    ftsRepo.syncRecordsFromSnapshot(store.data);
    ftsRepo.upsertNoteIndex({
      notePath: 'note-a.md',
      title: 'Note A',
      content: '原始内容',
      tags: ['初始标签'],
    });
    try {
      memoryRepo.addMemoryItem({
        id: 'mem-seed-1',
        memoryType: 'semantic',
        domain: 'study',
        title: '初始记忆',
        content: '每天早上 8 点学习效率最高',
      });

      const auditStore = createExternalAuditStore({ getUserDataDir: () => userDataDir });
      const snapshotService = createExternalSnapshotService({
        getUserDataDir: () => userDataDir,
        getSqliteDatabase: () => store.getDatabase(),
        getDBData: () => store.data,
        setDBData: async (nextData) => {
          store.data = normalizeStoredDBSnapshot(nextData);
          await store.write();
        },
        getNotesRoot: () => notesRoot,
        getJournalRoot: () => journalRoot,
        reconcileJournalMirror: reconcileJournalLibraryMirror,
        ftsRepo,
      });

      const batchUndoManager = createBatchUndoManager({
        auditStore,
        snapshotService,
        mutateDB: async (mutator) => {
          const { result } = mutator(store.data);
          store.data = normalizeStoredDBSnapshot(store.data);
          await store.write();
          return result;
        },
        getDBData: () => store.data,
        getNotesRoot: () => notesRoot,
        getJournalRoot: () => journalRoot,
        reconcileJournalMirror: reconcileJournalLibraryMirror,
        ftsRepo,
      });

      const batchId = 'batch-mixed-1';
      await batchUndoManager.beginBatch({
        batchId,
        clientId: 'codex',
        scope: 'write_r2_trusted_snapshot',
        summary: '混合批操作：新建任务、替换日记、改笔记、存记忆',
      });

      // 1. task.create
      store.data.tasks.push({
        id: 'task-added-2',
        title: 'AI 新增任务：夜间复盘',
        status: 'todo',
        quadrant: 'q2',
        dateMode: 'single',
        planDate: '2026-12-18',
        startDate: '2026-12-18',
        isDailyPlan: false,
        timeSpent: 0,
        createdAt: '2026-12-18T10:00:00.000Z',
        updatedAt: '2026-12-18T10:00:00.000Z',
      });
      await batchUndoManager.recordMutation(batchId, {
        toolName: 'task.create',
        riskLevel: 'R1',
        summary: '新建任务：AI 新增任务：夜间复盘',
        mutatedCollections: ['tasks'],
        executedAt: '2026-12-18T10:00:00.000Z',
      });

      // 2. journal.replaceDay (+ new day mirror)
      store.data.journals['2026-12-18'] = {
        date: '2026-12-18',
        lifeLog: 'AI 改写后的日记内容',
        showInLibrary: true,
        mood: '专注',
        updatedAt: '2026-12-18T10:01:00.000Z',
      };
      store.data.journals['2026-12-19'] = {
        date: '2026-12-19',
        lifeLog: '新增的一天日记',
        showInLibrary: true,
        updatedAt: '2026-12-18T10:01:00.000Z',
      };
      await store.write();
      await syncJournalMirror(journalRoot, '2026-12-18', 'AI 改写后的日记内容', { showInLibrary: true });
      await syncJournalMirror(journalRoot, '2026-12-19', '新增的一天日记', { showInLibrary: true });
      ftsRepo.syncRecordsFromSnapshot(store.data);
      await batchUndoManager.recordMutation(batchId, {
        toolName: 'journal.replaceDay',
        riskLevel: 'R2',
        summary: '替换 2026-12-18 日记',
        mutatedCollections: ['journals'],
        executedAt: '2026-12-18T10:01:00.000Z',
      });

      // 3. notes.update_note + new nested note + meta_set
      await fs.writeFile(path.join(notesRoot, 'note-a.md'), '# Note A\n被 AI 改写的内容\n', 'utf-8');
      await fs.mkdir(path.join(notesRoot, 'sub'), { recursive: true });
      await fs.writeFile(path.join(notesRoot, 'sub', 'note-b.md'), '# Note B\n新建的嵌套笔记\n', 'utf-8');
      await writeNotesMetaToRoot(notesRoot, {
        version: 1,
        docs: {
          'note-a.md': { tags: ['AI标签'], starred: true },
          'sub/note-b.md': { tags: ['新增'], starred: false },
        },
      });
      ftsRepo.upsertNoteIndex({
        notePath: 'note-a.md',
        title: 'Note A',
        content: '被 AI 改写的内容',
        tags: ['AI标签'],
      });
      ftsRepo.upsertNoteIndex({
        notePath: 'sub/note-b.md',
        title: 'Note B',
        content: '新建的嵌套笔记',
        tags: ['新增'],
      });
      await batchUndoManager.recordMutation(batchId, {
        toolName: 'notes.update_note',
        riskLevel: 'R2',
        summary: '更新笔记并新增嵌套笔记',
        affectedPaths: ['note-a.md', 'sub/note-b.md'],
        executedAt: '2026-12-18T10:02:00.000Z',
      });

      // 4. memory.save_fact
      memoryRepo.addMemoryItem({
        id: 'mem-added-2',
        memoryType: 'semantic',
        domain: 'diet',
        title: '新增饮水偏好',
        content: '用户下午三点习惯喝温水',
      });
      await batchUndoManager.recordMutation(batchId, {
        toolName: 'memory.save_fact',
        riskLevel: 'R1',
        summary: '保存长期记忆：新增饮水偏好',
        executedAt: '2026-12-18T10:03:00.000Z',
      });

      const committed = await batchUndoManager.commitBatch(batchId);
      expect(committed.ok).toBe(true);
      expect(committed.record?.status).toBe('committed');
      expect(committed.record?.hasFullSnapshot).toBe(true);
      expect(committed.record?.undoAvailable).toBe(true);
      expect(committed.record?.entries).toHaveLength(4);

      // Verify audit file persisted and readable by a fresh auditStore
      const reloadedAuditStore = createExternalAuditStore({ getUserDataDir: () => userDataDir });
      const persistedBatch = await reloadedAuditStore.getBatchRecord(batchId);
      expect(persistedBatch?.status).toBe('committed');

      // Execute 1-click batch undo!
      const undoResult = await batchUndoManager.undoBatch(batchId);
      expect(undoResult.ok).toBe(true);
      expect(undoResult.record?.status).toBe('undone');
      expect(undoResult.record?.undoAvailable).toBe(false);

      // Verify DB collections restored 100%
      expect(store.data.tasks.map((t) => t.id)).toEqual(['task-seed-1']);
      expect(store.data.journals['2026-12-18']?.lifeLog).toBe('初始日记内容：早起完成晨读');
      expect(store.data.journals['2026-12-19']).toBeUndefined();

      // Verify Journals/*.md restored 100%
      const journal18Text = await fs.readFile(
        path.join(journalRoot, '2026', '2026-12', '2026-12-18.md'),
        'utf-8',
      );
      expect(journal18Text).toBe('初始日记内容：早起完成晨读');
      await expect(
        fs.access(path.join(journalRoot, '2026', '2026-12', '2026-12-19.md')),
      ).rejects.toThrow();

      // Verify Notes/*.md and .lifemanager/note-meta.json restored 100%
      const noteAText = await fs.readFile(path.join(notesRoot, 'note-a.md'), 'utf-8');
      expect(noteAText).toBe('# Note A\n原始内容\n');
      await expect(fs.access(path.join(notesRoot, 'sub', 'note-b.md'))).rejects.toThrow();
      const restoredMeta = await readNotesMetaFromRoot(notesRoot);
      expect(restoredMeta.docs).toEqual({
        'note-a.md': { tags: ['初始标签'] },
      });

      // Verify memory_items restored 100%
      expect(memoryRepo.getMemoryItem('mem-seed-1')?.title).toBe('初始记忆');
      expect(memoryRepo.getMemoryItem('mem-added-2')).toBeNull();

      // Verify FTS5 indexes refreshed
      const ftsAddedTask = ftsRepo.searchRecords({ query: '夜间复盘' });
      expect(ftsAddedTask).toHaveLength(0);
      const ftsOriginalJournal = ftsRepo.searchRecords({ query: '早起完成晨读' });
      expect(ftsOriginalJournal.some((r) => r.recordKey === 'journal:2026-12-18')).toBe(true);
      const ftsRemovedNote = ftsRepo.searchNotes({ query: '嵌套笔记' });
      expect(ftsRemovedNote).toHaveLength(0);
      const ftsOriginalNote = ftsRepo.searchNotes({ query: '原始内容' });
      expect(ftsOriginalNote.some((n) => n.notePath === 'note-a.md')).toBe(true);

      // Second undo is rejected
      const secondUndo = await batchUndoManager.undoBatch(batchId);
      expect(secondUndo.ok).toBe(false);
      expect(secondUndo.errorCode).toBe('BATCH_ALREADY_UNDONE');
    } finally {
      store.close();
    }
  });

  it('prunes older snapshots beyond maxSnapshots and removes note-meta.json if absent at capture time', async () => {
    const { userDataDir, notesRoot } = await createTempWorkspace();
    let memoryDbData = buildSeedSnapshot();

    const snapshotService = createExternalSnapshotService({
      getUserDataDir: () => userDataDir,
      getDBData: () => memoryDbData,
      setDBData: async (next) => {
        memoryDbData = next;
      },
      getNotesRoot: () => notesRoot,
      maxSnapshots: 3,
    });

    await snapshotService.captureSnapshot({ batchId: 'b1', clientId: 'claude', capturedAt: '2026-12-18T01:00:00.000Z' });
    // Create note-meta.json after b1
    await writeNotesMetaToRoot(notesRoot, {
      version: 1,
      docs: { 'new.md': { tags: ['tag'], starred: true } },
    });
    await snapshotService.restoreSnapshot('b1');
    await expect(fs.access(path.join(notesRoot, '.lifemanager', 'note-meta.json'))).rejects.toThrow();

    await snapshotService.captureSnapshot({ batchId: 'b2', clientId: 'claude', capturedAt: '2026-12-18T02:00:00.000Z' });
    await snapshotService.captureSnapshot({ batchId: 'b3', clientId: 'claude', capturedAt: '2026-12-18T03:00:00.000Z' });
    await snapshotService.captureSnapshot({ batchId: 'b4', clientId: 'claude', capturedAt: '2026-12-18T04:00:00.000Z' });
    await snapshotService.captureSnapshot({ batchId: 'b5', clientId: 'claude', capturedAt: '2026-12-18T05:00:00.000Z' });

    const remainingDirs = await fs.readdir(path.join(userDataDir, 'bridge-undo'));
    expect(remainingDirs.sort()).toEqual(['b3', 'b4', 'b5']);
  });

  it('survives multiple rounds of swapMainSqliteFile closing old connections during undoBatch and subsequent writes', async () => {
    const { userDataDir, notesRoot, journalRoot } = await createTempWorkspace();
    const dbPath = path.join(userDataDir, 'lifemanager.db');

    let store = SqliteStore.open(dbPath);
    store.data = buildSeedSnapshot();
    await store.write();

    await reconcileJournalLibraryMirror(journalRoot, store.data.journals);
    await fs.writeFile(path.join(notesRoot, 'note-a.md'), '# Note A\n原始内容\n', 'utf-8');
    await writeNotesMetaToRoot(notesRoot, {
      version: 1,
      docs: { 'note-a.md': { tags: ['初始标签'], starred: false } },
    });

    let cachedDb: ReturnType<typeof store.getDatabase> | null = null;
    let cachedFts: ReturnType<typeof createFtsIndexRepository> | null = null;
    const getLiveFtsRepo = () => {
      const db = store.getDatabase();
      if (!db || !db.open) {
        cachedDb = null;
        cachedFts = null;
        return null;
      }
      if (cachedDb !== db || !cachedFts) {
        cachedDb = db;
        cachedFts = createFtsIndexRepository(db);
      }
      return cachedFts;
    };

    getLiveFtsRepo()?.syncRecordsFromSnapshot(store.data);
    getLiveFtsRepo()?.upsertNoteIndex({
      notePath: 'note-a.md',
      title: 'Note A',
      content: '原始内容',
      tags: ['初始标签'],
    });

    const swapMainSqliteFile = async (sourceDbPath: string) => {
      store.close();
      await fs.copyFile(sourceDbPath, dbPath);
      store = SqliteStore.open(dbPath);
    };

    try {
      const auditStore = createExternalAuditStore({ getUserDataDir: () => userDataDir });
      const snapshotService = createExternalSnapshotService({
        getUserDataDir: () => userDataDir,
        getSqliteDatabase: () => store.getDatabase(),
        getDBData: () => store.data,
        setDBData: async (nextData) => {
          store.data = normalizeStoredDBSnapshot(nextData);
          await store.write();
        },
        swapMainSqliteFile,
        getNotesRoot: () => notesRoot,
        getJournalRoot: () => journalRoot,
        reconcileJournalMirror: reconcileJournalLibraryMirror,
        getFtsRepo: getLiveFtsRepo,
      });

      const batchUndoManager = createBatchUndoManager({
        auditStore,
        snapshotService,
        mutateDB: async (mutator) => {
          const { result } = mutator(store.data);
          store.data = normalizeStoredDBSnapshot(store.data);
          await store.write();
          return result;
        },
        getDBData: () => store.data,
        getNotesRoot: () => notesRoot,
        getJournalRoot: () => journalRoot,
        reconcileJournalMirror: reconcileJournalLibraryMirror,
        getSqliteDatabase: () => store.getDatabase(),
        getFtsRepo: getLiveFtsRepo,
      });

      // Round 1: write -> commit -> undo (swaps SQLite file and closes db1)
      const db1 = store.getDatabase();
      await batchUndoManager.beginBatch({
        batchId: 'swap-r1',
        clientId: 'codex',
        scope: 'write_r2_trusted_snapshot',
        summary: '第一轮混合写入',
      });
      store.data.tasks.push({
        id: 'task-r1',
        title: '星海夜航复盘',
        status: 'todo',
        quadrant: 'q2',
        dateMode: 'single',
        planDate: '2026-12-18',
        startDate: '2026-12-18',
        isDailyPlan: false,
        timeSpent: 0,
        createdAt: '2026-12-18T10:00:00.000Z',
        updatedAt: '2026-12-18T10:00:00.000Z',
      });
      await store.write();
      await fs.writeFile(path.join(notesRoot, 'note-a.md'), '# Note A\n星海夜航改写\n', 'utf-8');
      getLiveFtsRepo()?.syncRecordsFromSnapshot(store.data);
      getLiveFtsRepo()?.upsertNoteIndex({
        notePath: 'note-a.md',
        title: 'Note A',
        content: '星海夜航改写',
        tags: ['初始标签'],
      });
      await batchUndoManager.commitBatch('swap-r1');

      const undo1 = await batchUndoManager.undoBatch('swap-r1');
      expect(undo1.ok).toBe(true);
      expect(db1.open).toBe(false);
      const db2 = store.getDatabase();
      expect(db2).not.toBe(db1);
      expect(db2.open).toBe(true);
      expect(getLiveFtsRepo()?.searchRecords({ query: '星海夜航复盘' })).toHaveLength(0);
      expect(
        getLiveFtsRepo()?.searchNotes({ query: '原始内容' }).some((n) => n.notePath === 'note-a.md'),
      ).toBe(true);

      // Round 2: write -> commit -> undo again (closes db2 and opens db3)
      await batchUndoManager.beginBatch({
        batchId: 'swap-r2',
        clientId: 'codex',
        scope: 'write_r2_trusted_snapshot',
        summary: '第二轮混合写入',
      });
      store.data.journals['2026-12-18'] = {
        date: '2026-12-18',
        lifeLog: '极光晨练覆盖',
        showInLibrary: true,
        updatedAt: '2026-12-18T11:00:00.000Z',
      };
      await store.write();
      await syncJournalMirror(journalRoot, '2026-12-18', '极光晨练覆盖', { showInLibrary: true });
      getLiveFtsRepo()?.syncRecordsFromSnapshot(store.data);
      await batchUndoManager.commitBatch('swap-r2');

      const undo2 = await batchUndoManager.undoBatch('swap-r2');
      expect(undo2.ok).toBe(true);
      expect(db2.open).toBe(false);
      const db3 = store.getDatabase();
      expect(db3).not.toBe(db2);
      expect(db3.open).toBe(true);
      expect(getLiveFtsRepo()?.searchRecords({ query: '极光晨练覆盖' })).toHaveLength(0);
      expect(
        getLiveFtsRepo()?.searchRecords({ query: '早起完成晨读' }).some((r) => r.recordKey === 'journal:2026-12-18'),
      ).toBe(true);

      // Round 3: write -> commit -> verify new connection works smoothly
      await batchUndoManager.beginBatch({
        batchId: 'swap-r3',
        clientId: 'codex',
        scope: 'write_r2_trusted_snapshot',
        summary: '第三轮提交保留',
      });
      store.data.tasks.push({
        id: 'task-r3',
        title: '深蓝潜航保留',
        status: 'todo',
        quadrant: 'q1',
        dateMode: 'single',
        planDate: '2026-12-18',
        startDate: '2026-12-18',
        isDailyPlan: false,
        timeSpent: 0,
        createdAt: '2026-12-18T12:00:00.000Z',
        updatedAt: '2026-12-18T12:00:00.000Z',
      });
      await store.write();
      getLiveFtsRepo()?.syncRecordsFromSnapshot(store.data);
      const commit3 = await batchUndoManager.commitBatch('swap-r3');
      expect(commit3.ok).toBe(true);
      expect(getLiveFtsRepo()?.searchRecords({ query: '深蓝潜航保留' })).toHaveLength(1);
    } finally {
      store.close();
    }
  });

  it('ignores stale static ftsRepo after swapMainSqliteFile when getSqliteDatabase returns the new open connection', async () => {
    const { userDataDir, notesRoot, journalRoot } = await createTempWorkspace();
    const dbPath = path.join(userDataDir, 'lifemanager.db');

    let store = SqliteStore.open(dbPath);
    store.data = buildSeedSnapshot();
    await store.write();
    const staleStaticFtsRepo = createFtsIndexRepository(store.getDatabase());
    staleStaticFtsRepo.syncRecordsFromSnapshot(store.data);
    await fs.writeFile(path.join(notesRoot, 'note-a.md'), '# Note A\n静态兼容原始内容\n', 'utf-8');

    const swapMainSqliteFile = async (sourceDbPath: string) => {
      store.close();
      await fs.copyFile(sourceDbPath, dbPath);
      store = SqliteStore.open(dbPath);
    };

    try {
      const snapshotService = createExternalSnapshotService({
        getUserDataDir: () => userDataDir,
        getSqliteDatabase: () => store.getDatabase(),
        getDBData: () => store.data,
        setDBData: async (nextData) => {
          store.data = normalizeStoredDBSnapshot(nextData);
          await store.write();
        },
        swapMainSqliteFile,
        getNotesRoot: () => notesRoot,
        getJournalRoot: () => journalRoot,
        reconcileJournalMirror: reconcileJournalLibraryMirror,
        ftsRepo: staleStaticFtsRepo,
      });

      const oldDb = store.getDatabase();
      await snapshotService.captureSnapshot({
        batchId: 'compat-1',
        clientId: 'claude',
      });

      store.data.tasks.push({
        id: 'task-compat',
        title: '琥珀星辰清除项',
        status: 'todo',
        quadrant: 'q2',
        dateMode: 'single',
        planDate: '2026-12-18',
        startDate: '2026-12-18',
        isDailyPlan: false,
        timeSpent: 0,
        createdAt: '2026-12-18T10:00:00.000Z',
        updatedAt: '2026-12-18T10:00:00.000Z',
      });
      await store.write();
      await fs.writeFile(path.join(notesRoot, 'note-a.md'), '# Note A\n将被覆盖的笔记\n', 'utf-8');

      const restoreRes = await snapshotService.restoreSnapshot('compat-1');
      expect(restoreRes.ok).toBe(true);
      expect(restoreRes.syncedFts).toBe(true);
      expect(oldDb.open).toBe(false);
      expect(store.getDatabase().open).toBe(true);

      const liveFtsRepo = createFtsIndexRepository(store.getDatabase());
      expect(liveFtsRepo.searchRecords({ query: '琥珀星辰清除项' })).toHaveLength(0);
      expect(
        liveFtsRepo.searchNotes({ query: '静态兼容原始内容' }).some((n) => n.notePath === 'note-a.md'),
      ).toBe(true);
    } finally {
      store.close();
    }
  });

  it('rejects path-traversal entries in notes-manifest.json before cleaning notesRoot (N-2)', async () => {
    const { userDataDir, notesRoot } = await createTempWorkspace();
    const outsideEscape = path.join(path.dirname(notesRoot), 'escape.md');
    await fs.writeFile(path.join(notesRoot, 'keep.md'), '# 必须完好保留', 'utf-8');

    const snapshotService = createExternalSnapshotService({
      getUserDataDir: () => userDataDir,
      getNotesRoot: () => notesRoot,
      getDBData: () => buildSeedSnapshot(),
      setDBData: async () => {},
    });

    await snapshotService.captureSnapshot({
      batchId: 'traversal-test',
      clientId: 'antigravity',
    });

    const manifestPath = path.join(
      snapshotService.getSnapshotDir('traversal-test'),
      'notes-manifest.json',
    );
    await fs.writeFile(
      manifestPath,
      JSON.stringify({ files: ['../escape.md'], hasNoteMeta: false }, null, 2),
      'utf-8',
    );

    const restoreRes = await snapshotService.restoreSnapshot('traversal-test');
    expect(restoreRes.ok).toBe(false);
    expect(await fs.readFile(path.join(notesRoot, 'keep.md'), 'utf-8')).toBe('# 必须完好保留');
    await expect(fs.access(outsideEscape)).rejects.toThrow();
  });

  it('RC-5 / LM-038: token-based fallback undoBatch blocks post-commit drift by default and restores when force: true', async () => {
    const { userDataDir } = await createTempWorkspace();
    let db = buildSeedSnapshot();
    const auditStore = createExternalAuditStore({ getUserDataDir: () => userDataDir });
    const batchUndoManager = createBatchUndoManager({
      auditStore,
      mutateDB: async (mutator) => {
        const { result } = mutator(db);
        db = normalizeStoredDBSnapshot(db);
        return result;
      },
      getDBData: () => db,
      now: () => '2026-12-18T12:00:00.000Z',
    });

    const batchId = 'batch-token-force-1';
    await batchUndoManager.beginBatch({
      batchId,
      clientId: 'codex',
      scope: 'write_r1',
      summary: '两次修改同一任务（退回逐条 token 回滚）',
    });

    // Step 1: update task title A -> attach postWriteCheck
    const prev0 = structuredClone(db.tasks[0]);
    db.tasks[0] = { ...db.tasks[0], title: '第一步修改标题', updatedAt: '2026-12-18T10:00:00.000Z' };
    const token1 = attachPostWriteCheckToUndoToken(
      db,
      JSON.stringify({ kind: 'snapshot-restore', domain: 'tasks', previousTask: prev0 }),
    );
    await batchUndoManager.recordMutation(batchId, {
      toolName: 'task.updateFields',
      riskLevel: 'R1',
      summary: '第一步修改标题',
      undoToken: token1,
      mutatedCollections: ['tasks'],
    });

    // Step 2: update task title B -> attach postWriteCheck
    const prev1 = structuredClone(db.tasks[0]);
    db.tasks[0] = { ...db.tasks[0], title: '第二步修改标题', updatedAt: '2026-12-18T10:05:00.000Z' };
    const token2 = attachPostWriteCheckToUndoToken(
      db,
      JSON.stringify({ kind: 'snapshot-restore', domain: 'tasks', previousTask: prev1 }),
    );
    await batchUndoManager.recordMutation(batchId, {
      toolName: 'task.updateFields',
      riskLevel: 'R1',
      summary: '第二步修改标题',
      undoToken: token2,
      mutatedCollections: ['tasks'],
    });

    await batchUndoManager.commitBatch(batchId);

    // Post-commit manual drift must block default undoBatch (force defaults to false per LM-038)
    db.tasks[0].updatedAt = '2026-12-18T10:06:00.000Z';

    const blockedRes = await batchUndoManager.undoBatch(batchId);
    expect(blockedRes.ok).toBe(false);
    expect(blockedRes.conflict).toBe(true);
    expect(blockedRes.errorCode).toBe('POST_BATCH_CONFLICT');
    expect(db.tasks[0].title).toBe('第二步修改标题');

    // Explicit { force: true } restores cleanly through step 2 -> step 1
    const undoRes = await batchUndoManager.undoBatch(batchId, { force: true });
    expect(undoRes.ok).toBe(true);
    expect(db.tasks[0].title).toBe('初始任务：整理周计划');
    expect(db.tasks[0].updatedAt).toBe('2026-12-18T08:00:00.000Z');
  });

  it('expired-snapshot token fallback delegates to executeAgentUndoToken and restores DB + Notes + Memory cleanly', async () => {
    const { userDataDir, notesRoot, journalRoot } = await createTempWorkspace();
    const dbPath = path.join(userDataDir, 'lifemanager.db');
    const store = SqliteStore.open(dbPath);
    store.data = buildSeedSnapshot();
    await store.write();

    const ftsRepo = createFtsIndexRepository(store.getDatabase());
    const memoryRepo = createAgentMemoryRepository(store.getDatabase());
    await fs.writeFile(path.join(notesRoot, 'existing.md'), '# 原笔记\n原始内容。\n', 'utf-8');
    await writeNotesMetaToRoot(notesRoot, {
      version: 1,
      docs: { 'existing.md': { tags: ['旧标签'], starred: false } },
    });

    const mutateDB = async <T>(
      mutator: (draft: DBData) => { changedKeys: Array<keyof DBData>; result: T },
    ): Promise<T> => {
      const draft = structuredClone(store.data);
      const { changedKeys, result } = mutator(draft);
      if (changedKeys.length > 0) {
        store.data = normalizeStoredDBSnapshot(draft);
        await store.write();
      }
      return result;
    };

    const nowIso = '2026-12-18T11:00:00.000Z';
    const ctx = {
      runId: 'fallback-run',
      sessionId: 'fallback-session',
      nowIso,
      userInput: 'expired fallback test',
      bypassHitlWithSnapshot: true,
    };

    const writeTools = createWriteTools({
      getSnapshot: () => store.data,
      mutateDB,
      now: () => nowIso,
    });
    const notesTools = createNotesTools({
      getNotesRoot: () => notesRoot,
      ftsRepo,
      now: () => nowIso,
    });
    const memoryTools = createMemoryTools({
      memoryRepo,
      getSnapshot: () => store.data,
    });

    const runTool = async (
      list: ReturnType<typeof createWriteTools>,
      name: string,
      args: Record<string, unknown>,
    ) => {
      const tool = list.find((item) => item.definition.name === name)!;
      const validated = tool.validateArgs ? tool.validateArgs(args) : { ok: true as const, normalized: args };
      if (!validated.ok) throw new Error(validated.error);
      const outcome = await tool.execute(validated.normalized, ctx);
      if (outcome.kind !== 'ok') throw new Error(`Tool ${name} failed: ${JSON.stringify(outcome)}`);
      return outcome;
    };

    try {
      const seedMemory = memoryRepo.addMemoryItem({
        id: 'mem-fallback-seed',
        memoryType: 'semantic',
        domain: 'study',
        title: '原复习习惯',
        content: '原本每天晚上复习 30 分钟。',
      });

      const auditStore = createExternalAuditStore({ getUserDataDir: () => userDataDir });
      const snapshotService = createExternalSnapshotService({
        getUserDataDir: () => userDataDir,
        getSqliteDatabase: () => store.getDatabase(),
        getDBData: () => store.data,
        setDBData: async (next) => {
          store.data = normalizeStoredDBSnapshot(next);
          await store.write();
        },
        getNotesRoot: () => notesRoot,
        getJournalRoot: () => journalRoot,
        reconcileJournalMirror: reconcileJournalLibraryMirror,
        ftsRepo,
      });

      // Pass getSqliteDatabase (without explicit memoryRepo) to verify auto-resolution from SQLite DB
      const batchUndoManager = createBatchUndoManager({
        auditStore,
        snapshotService,
        mutateDB,
        getDBData: () => store.data,
        getNotesRoot: () => notesRoot,
        getJournalRoot: () => journalRoot,
        reconcileJournalMirror: reconcileJournalLibraryMirror,
        getSqliteDatabase: () => store.getDatabase(),
        ftsRepo,
        now: () => nowIso,
      });

      const batchId = 'batch-expired-mixed';
      await batchUndoManager.beginBatch({
        batchId,
        clientId: 'codex',
        scope: 'write_r2_trusted_snapshot',
        summary: '快照过期后的 DB + Notes + Memory 混合令牌回滚',
      });

      // 1. DB mutation: task.create
      const taskOut = await runTool(writeTools, 'task.create', {
        title: '待通过令牌回滚的任务',
        planDate: '2026-12-18',
      });
      await batchUndoManager.recordMutation(batchId, {
        toolName: 'task.create',
        riskLevel: 'R1',
        summary: taskOut.summary,
        undoToken: taskOut.undoToken,
        mutatedCollections: taskOut.mutatedCollections,
      });

      // 2. Notes mutations: create_note + update_note + meta_set
      const noteCreateOut = await runTool(notesTools, 'notes.create_note', {
        relativePath: 'added-by-ai.md',
        content: '# AI 新增笔记\n测试内容\n',
      });
      await batchUndoManager.recordMutation(batchId, {
        toolName: 'notes.create_note',
        riskLevel: 'R2',
        summary: noteCreateOut.summary,
        undoToken: noteCreateOut.undoToken,
        affectedPaths: ['added-by-ai.md'],
      });

      const noteUpdateOut = await runTool(notesTools, 'notes.update_note', {
        relativePath: 'existing.md',
        searchReplace: { oldText: '原始内容。', newText: '被 AI 改写的内容。' },
      });
      await batchUndoManager.recordMutation(batchId, {
        toolName: 'notes.update_note',
        riskLevel: 'R2',
        summary: noteUpdateOut.summary,
        undoToken: noteUpdateOut.undoToken,
        affectedPaths: ['existing.md'],
      });

      const noteMetaOut = await runTool(notesTools, 'notes.meta_set', {
        relativePath: 'existing.md',
        tags: ['新标签'],
        starred: true,
      });
      await batchUndoManager.recordMutation(batchId, {
        toolName: 'notes.meta_set',
        riskLevel: 'R2',
        summary: noteMetaOut.summary,
        undoToken: noteMetaOut.undoToken,
        affectedPaths: ['existing.md'],
      });

      // 3. Memory mutations: save_fact + update
      const memCreateOut = await runTool(memoryTools, 'memory.save_fact', {
        domain: 'diet',
        title: '晚间不喝浓茶',
        content: '用户晚上 8 点后喝浓茶会影响入睡。',
      });
      const createdMemId = (memCreateOut.data as { memoryId: string }).memoryId;
      await batchUndoManager.recordMutation(batchId, {
        toolName: 'memory.save_fact',
        riskLevel: 'R1',
        summary: memCreateOut.summary,
        undoToken: memCreateOut.undoToken,
      });

      const memUpdateOut = await runTool(memoryTools, 'memory.update', {
        memoryId: seedMemory.id,
        content: '改为每天晚上复习 90 分钟。',
      });
      await batchUndoManager.recordMutation(batchId, {
        toolName: 'memory.update',
        riskLevel: 'R2',
        summary: memUpdateOut.summary,
        undoToken: memUpdateOut.undoToken,
      });

      await batchUndoManager.commitBatch(batchId);

      // Simulate snapshot expiration/pruning by removing bridge-undo snapshot folder
      await fs.rm(snapshotService.getSnapshotDir(batchId), { recursive: true, force: true });
      expect(await snapshotService.hasSnapshot(batchId)).toBe(false);

      // Undo must fall back to executeAgentUndoToken across DB + Notes + Memory
      const undoRes = await batchUndoManager.undoBatch(batchId);
      expect(undoRes.ok).toBe(true);
      expect(undoRes.record?.status).toBe('undone');

      // DB restored
      expect(store.data.tasks.map((t) => t.id)).toEqual(['task-seed-1']);

      // Notes & note-meta restored
      await expect(fs.access(path.join(notesRoot, 'added-by-ai.md'))).rejects.toThrow();
      expect(await fs.readFile(path.join(notesRoot, 'existing.md'), 'utf-8')).toBe(
        '# 原笔记\n原始内容。\n',
      );
      const restoredMeta = await readNotesMetaFromRoot(notesRoot);
      expect(restoredMeta.docs).toEqual({ 'existing.md': { tags: ['旧标签'] } });

      // Memory restored
      expect(memoryRepo.getMemoryItem(createdMemId)).toBeNull();
      expect(memoryRepo.getMemoryItem(seedMemory.id)?.content).toBe('原本每天晚上复习 30 分钟。');
    } finally {
      store.close();
    }
  });

  it('post-batch watermark conflict guard blocks undo on post-commit DB or Notes manual edits unless force: true, and ignores read-only memory searches', async () => {
    const { userDataDir, notesRoot, journalRoot } = await createTempWorkspace();
    const dbPath = path.join(userDataDir, 'lifemanager.db');
    const store = SqliteStore.open(dbPath);
    store.data = buildSeedSnapshot();
    await store.write();

    const ftsRepo = createFtsIndexRepository(store.getDatabase());
    const memoryRepo = createAgentMemoryRepository(store.getDatabase());
    memoryRepo.addMemoryItem({
      id: 'mem-wm-1',
      memoryType: 'semantic',
      domain: 'study',
      title: '专注偏好',
      content: '番茄钟 25 分钟节奏最合适',
    });
    await fs.writeFile(path.join(notesRoot, 'work.md'), '# Work\n初始版本\n', 'utf-8');

    const auditStore = createExternalAuditStore({ getUserDataDir: () => userDataDir });
    const snapshotService = createExternalSnapshotService({
      getUserDataDir: () => userDataDir,
      getSqliteDatabase: () => store.getDatabase(),
      getDBData: () => store.data,
      setDBData: async (next) => {
        store.data = normalizeStoredDBSnapshot(next);
        await store.write();
      },
      getNotesRoot: () => notesRoot,
      getJournalRoot: () => journalRoot,
      reconcileJournalMirror: reconcileJournalLibraryMirror,
      ftsRepo,
    });
    const batchUndoManager = createBatchUndoManager({
      auditStore,
      snapshotService,
      getDBData: () => store.data,
      getNotesRoot: () => notesRoot,
      getJournalRoot: () => journalRoot,
      reconcileJournalMirror: reconcileJournalLibraryMirror,
      ftsRepo,
    });

    try {
      // Case A: Clean commit + read-only memory search (updates last_accessed_at) -> undo succeeds without force
      await batchUndoManager.beginBatch({
        batchId: 'wm-clean',
        clientId: 'codex',
        scope: 'write_r2_trusted_snapshot',
        summary: '干净提交测试',
      });
      store.data.tasks.push({
        id: 't-wm-clean',
        title: '临时批次任务',
        status: 'todo',
        quadrant: 'q2',
        dateMode: 'single',
        planDate: '2026-12-18',
        startDate: '2026-12-18',
        isDailyPlan: false,
        timeSpent: 0,
        createdAt: '2026-12-18T10:00:00.000Z',
        updatedAt: '2026-12-18T10:00:00.000Z',
      });
      await store.write();
      await batchUndoManager.commitBatch('wm-clean');

      // Read-only memory search updates last_accessed_at and MUST NOT trigger conflict
      const searched = memoryRepo.searchMemories({ query: '番茄钟', touchLastAccessed: true });
      expect(searched.some((item) => item.id === 'mem-wm-1')).toBe(true);

      const cleanUndo = await batchUndoManager.undoBatch('wm-clean');
      expect(cleanUndo.ok).toBe(true);
      expect(store.data.tasks.map((t) => t.id)).toEqual(['task-seed-1']);

      // Case B: Commit -> user manually edits DB -> undo without force returns POST_BATCH_CONFLICT & preserves edits -> force: true restores
      await batchUndoManager.beginBatch({
        batchId: 'wm-db-drift',
        clientId: 'codex',
        scope: 'write_r2_trusted_snapshot',
        summary: 'DB 漂移冲突测试',
      });
      store.data.tasks.push({
        id: 't-ai-batch',
        title: 'AI 写入任务',
        status: 'todo',
        quadrant: 'q2',
        dateMode: 'single',
        planDate: '2026-12-18',
        startDate: '2026-12-18',
        isDailyPlan: false,
        timeSpent: 0,
        createdAt: '2026-12-18T10:00:00.000Z',
        updatedAt: '2026-12-18T10:00:00.000Z',
      });
      await store.write();
      await batchUndoManager.commitBatch('wm-db-drift');

      // User manually edits DB after commit
      store.data.tasks.push({
        id: 't-manual-user',
        title: '用户手动新增的重要任务',
        status: 'todo',
        quadrant: 'q1',
        dateMode: 'single',
        planDate: '2026-12-18',
        startDate: '2026-12-18',
        isDailyPlan: true,
        timeSpent: 0,
        createdAt: '2026-12-18T10:05:00.000Z',
        updatedAt: '2026-12-18T10:05:00.000Z',
      });
      await store.write();

      const blockedDbUndo = await batchUndoManager.undoBatch('wm-db-drift');
      expect(blockedDbUndo).toMatchObject({
        ok: false,
        conflict: true,
        errorCode: 'POST_BATCH_CONFLICT',
        batchId: 'wm-db-drift',
      });
      expect(blockedDbUndo.errorMessage).toContain('force: true');
      // User manual edit MUST be preserved and batch stays committed/undoable
      expect(store.data.tasks.some((t) => t.id === 't-manual-user')).toBe(true);
      expect((await batchUndoManager.getBatch('wm-db-drift'))?.status).toBe('committed');

      const forcedDbUndo = await batchUndoManager.undoBatch('wm-db-drift', { force: true });
      expect(forcedDbUndo.ok).toBe(true);
      expect(store.data.tasks.map((t) => t.id)).toEqual(['task-seed-1']);

      // Case C: Commit -> user manually edits Notes -> undo without force returns POST_BATCH_CONFLICT & preserves note -> force: true restores
      await batchUndoManager.beginBatch({
        batchId: 'wm-notes-drift',
        clientId: 'codex',
        scope: 'write_r2_trusted_snapshot',
        summary: 'Notes 漂移冲突测试',
      });
      await fs.writeFile(path.join(notesRoot, 'work.md'), '# Work\nAI 修改版本\n', 'utf-8');
      await batchUndoManager.commitBatch('wm-notes-drift');

      // User manually edits notes after commit
      await fs.writeFile(path.join(notesRoot, 'work.md'), '# Work\n用户手动补充的重要内容\n', 'utf-8');

      const blockedNotesUndo = await batchUndoManager.undoBatch('wm-notes-drift');
      expect(blockedNotesUndo).toMatchObject({
        ok: false,
        conflict: true,
        errorCode: 'POST_BATCH_CONFLICT',
        batchId: 'wm-notes-drift',
      });
      expect(await fs.readFile(path.join(notesRoot, 'work.md'), 'utf-8')).toBe(
        '# Work\n用户手动补充的重要内容\n',
      );

      const forcedNotesUndo = await batchUndoManager.undoBatch('wm-notes-drift', { force: true });
      expect(forcedNotesUndo.ok).toBe(true);
      expect(await fs.readFile(path.join(notesRoot, 'work.md'), 'utf-8')).toBe('# Work\n初始版本\n');
    } finally {
      store.close();
    }
  });

  it('SHELL-3: persists flushedDeferredFocusItems in snapshot-meta.json across restart and returns them on undoBatch', async () => {
    const { userDataDir, notesRoot, journalRoot } = await createTempWorkspace();
    const dbPath = path.join(userDataDir, 'lifemanager.db');
    const store = SqliteStore.open(dbPath);
    store.data = buildSeedSnapshot();
    await store.write();

    const createManagers = () => {
      const auditStore = createExternalAuditStore({ getUserDataDir: () => userDataDir });
      const snapshotService = createExternalSnapshotService({
        getUserDataDir: () => userDataDir,
        getSqliteDatabase: () => store.getDatabase(),
        getDBData: () => store.data,
        setDBData: async (next) => {
          store.data = normalizeStoredDBSnapshot(next);
          await store.write();
        },
        getNotesRoot: () => notesRoot,
        getJournalRoot: () => journalRoot,
        reconcileJournalMirror: reconcileJournalLibraryMirror,
      });
      const batchUndoManager = createBatchUndoManager({
        auditStore,
        snapshotService,
        getDBData: () => store.data,
        getNotesRoot: () => notesRoot,
        getJournalRoot: () => journalRoot,
        reconcileJournalMirror: reconcileJournalLibraryMirror,
        getSqliteDatabase: () => store.getDatabase(),
      });
      return { batchUndoManager };
    };

    try {
      const { batchUndoManager: mgr1 } = createManagers();
      await mgr1.beginBatch({
        batchId: 'batch-deferred-focus-persist',
        clientId: 'codex',
        scope: 'write_r2_trusted_snapshot',
        summary: '跨重启保留延后专注记录',
      });
      store.data.tasks.push({
        id: 't-temp-ai',
        title: '临时 AI 任务',
        status: 'todo',
        quadrant: 'q2',
        dateMode: 'single',
        planDate: '2026-12-18',
        startDate: '2026-12-18',
        isDailyPlan: false,
        timeSpent: 0,
        createdAt: '2026-12-18T10:00:00.000Z',
        updatedAt: '2026-12-18T10:00:00.000Z',
      });
      store.data.focusLogs.push({
        id: 'focus-flushed-1',
        taskId: 'task-seed-1',
        date: '2026-12-18',
        startTime: '10:00',
        endTime: '10:25',
        duration: 25,
        tag: '深度专注',
        createdAt: '2026-12-18T10:25:00.000Z',
        updatedAt: '2026-12-18T10:25:00.000Z',
        deletedAt: null,
      });
      await store.write();

      const deferredItems = [
        {
          id: 'defer-1',
          enqueuedAt: '2026-12-18T10:25:00.000Z',
          focusLog: {
            taskId: 'task-seed-1',
            date: '2026-12-18',
            startTime: '10:00',
            endTime: '10:25',
            duration: 25,
            tag: '深度专注',
          },
          summary: '深度专注 25 分钟',
        },
      ];

      const commitRes = await mgr1.commitBatch('batch-deferred-focus-persist', {
        flushedDeferredFocusItems: deferredItems,
      });
      expect(commitRes.ok).toBe(true);

      // Simulate restart with fresh service instances
      const { batchUndoManager: mgr2 } = createManagers();
      const undoRes = await mgr2.undoBatch('batch-deferred-focus-persist');
      expect(undoRes.ok).toBe(true);
      expect(undoRes.preservedDeferredFocusItems).toEqual(deferredItems);
      expect(store.data.tasks.map((t) => t.id)).toEqual(['task-seed-1']);
    } finally {
      store.close();
    }
  });

  it('EXT-8: aborts restoreSnapshot with SNAPSHOT_CORRUPTED without wiping live notes or mutating DB when a snapshot note file or note-meta is missing', async () => {
    const { userDataDir, notesRoot, journalRoot } = await createTempWorkspace();
    const dbPath = path.join(userDataDir, 'lifemanager.db');
    const store = SqliteStore.open(dbPath);
    store.data = buildSeedSnapshot();
    await store.write();

    try {
      await fs.writeFile(path.join(notesRoot, 'work.md'), '# Work\n初始版本\n', 'utf-8');
      await writeNotesMetaToRoot(notesRoot, {
        version: 1,
        docs: {
          'work.md': { tags: ['work'], starred: true },
        },
      });

      const snapshotService = createExternalSnapshotService({
        getUserDataDir: () => userDataDir,
        getSqliteDatabase: () => store.getDatabase(),
        getDBData: () => store.data,
        setDBData: async (next) => {
          store.data = next;
          await store.write();
        },
        getNotesRoot: () => notesRoot,
        getJournalRoot: () => journalRoot,
      });

      const snap1 = await snapshotService.captureSnapshot({
        batchId: 'corrupt-note-batch',
        clientId: 'codex',
        capturedAt: '2026-12-18T10:00:00.000Z',
      });

      // Mutate live DB and live Notes after snapshot
      store.data.tasks.push({
        id: 't-live-keep',
        title: '现存任务不应被破坏',
        status: 'todo',
        quadrant: 'q1',
        dateMode: 'single',
        planDate: '2026-12-18',
        startDate: '2026-12-18',
        isDailyPlan: true,
        timeSpent: 0,
        createdAt: '2026-12-18T10:05:00.000Z',
        updatedAt: '2026-12-18T10:05:00.000Z',
      });
      await store.write();
      await fs.writeFile(path.join(notesRoot, 'work.md'), '# Work\n用户现存重要笔记\n', 'utf-8');

      // Delete a backed-up note file inside the snapshot directory
      expect(snap1.snapshotDir).toBeTruthy();
      await fs.rm(path.join(snap1.snapshotDir!, 'notes', 'work.md'));

      const corruptedRes = await snapshotService.restoreSnapshot('corrupt-note-batch');
      expect(corruptedRes).toMatchObject({
        ok: false,
        errorCode: 'SNAPSHOT_CORRUPTED',
        restoredDb: false,
        restoredNotes: false,
      });
      // Both live note AND live DB must remain 100% untouched!
      expect(await fs.readFile(path.join(notesRoot, 'work.md'), 'utf-8')).toBe(
        '# Work\n用户现存重要笔记\n',
      );
      expect(store.data.tasks.some((t) => t.id === 't-live-keep')).toBe(true);

      // Also verify missing note-meta.json triggers SNAPSHOT_CORRUPTED without wiping notes
      const snap2 = await snapshotService.captureSnapshot({
        batchId: 'corrupt-meta-batch',
        clientId: 'codex',
        capturedAt: '2026-12-18T10:06:00.000Z',
      });
      expect(snap2.snapshotDir).toBeTruthy();
      await fs.rm(path.join(snap2.snapshotDir!, 'notes', '.lifemanager', 'note-meta.json'));

      const corruptedMetaRes = await snapshotService.restoreSnapshot('corrupt-meta-batch');
      expect(corruptedMetaRes).toMatchObject({
        ok: false,
        errorCode: 'SNAPSHOT_CORRUPTED',
        restoredDb: false,
        restoredNotes: false,
      });
      expect(await fs.readFile(path.join(notesRoot, 'work.md'), 'utf-8')).toBe(
        '# Work\n用户现存重要笔记\n',
      );
    } finally {
      store.close();
    }
  });

  it('EXT-20: reconciles hasFullSnapshot and undoAvailable when expired snapshots are pruned', async () => {
    const { userDataDir, notesRoot, journalRoot } = await createTempWorkspace();
    const dbPath = path.join(userDataDir, 'lifemanager.db');
    const store = SqliteStore.open(dbPath);
    store.data = buildSeedSnapshot();
    await store.write();

    try {
      const prunedIds: string[] = [];
      const auditStore = createExternalAuditStore({ getUserDataDir: () => userDataDir });
      const snapshotService = createExternalSnapshotService({
        getUserDataDir: () => userDataDir,
        getSqliteDatabase: () => store.getDatabase(),
        getDBData: () => store.data,
        getNotesRoot: () => notesRoot,
        getJournalRoot: () => journalRoot,
        maxSnapshots: 2,
        onSnapshotsPruned: (ids) => {
          prunedIds.push(...ids);
        },
      });
      const batchUndoManager = createBatchUndoManager({
        auditStore,
        snapshotService,
      });

      // Batch 1: contains a non-token tool -> once snapshot pruned, undoAvailable MUST become false
      await batchUndoManager.beginBatch({
        batchId: 'prune-b1',
        clientId: 'codex',
        scope: 'write_r2_trusted_snapshot',
        summary: '含无令牌操作',
        startedAt: '2026-12-18T08:00:00.000Z',
      });
      await batchUndoManager.recordMutation('prune-b1', {
        toolName: 'profile.propose_update',
        riskLevel: 'R1',
        summary: '更新画像建议',
      });
      await batchUndoManager.commitBatch('prune-b1');

      // Batch 2: every entry has an undoToken -> once snapshot pruned, hasFullSnapshot=false but undoAvailable stays true
      await batchUndoManager.beginBatch({
        batchId: 'prune-b2',
        clientId: 'codex',
        scope: 'write_r2_trusted_snapshot',
        summary: '全含令牌操作',
        startedAt: '2026-12-18T09:00:00.000Z',
      });
      await batchUndoManager.recordMutation('prune-b2', {
        toolName: 'task.create',
        riskLevel: 'R1',
        summary: '新增任务',
        undoToken: JSON.stringify({ kind: 'v1', domain: 'tasks' }),
      });
      await batchUndoManager.commitBatch('prune-b2');

      // Batch 3 & 4 trigger pruning of prune-b1 and prune-b2 (maxSnapshots = 2)
      await batchUndoManager.beginBatch({
        batchId: 'prune-b3',
        clientId: 'codex',
        scope: 'write_r2_trusted_snapshot',
        summary: '批次 3',
        startedAt: '2026-12-18T10:00:00.000Z',
      });
      await batchUndoManager.commitBatch('prune-b3');
      await batchUndoManager.beginBatch({
        batchId: 'prune-b4',
        clientId: 'codex',
        scope: 'write_r2_trusted_snapshot',
        summary: '批次 4',
        startedAt: '2026-12-18T11:00:00.000Z',
      });
      await batchUndoManager.commitBatch('prune-b4');

      expect(prunedIds).toEqual(expect.arrayContaining(['prune-b1', 'prune-b2']));

      const listed = await batchUndoManager.listBatches(10);
      const b1 = listed.find((item) => item.batchId === 'prune-b1');
      const b2 = listed.find((item) => item.batchId === 'prune-b2');
      const b4 = listed.find((item) => item.batchId === 'prune-b4');

      expect(b1).toMatchObject({ hasFullSnapshot: false, undoAvailable: false });
      expect(b2).toMatchObject({ hasFullSnapshot: false, undoAvailable: true });
      expect(b4).toMatchObject({ hasFullSnapshot: true, undoAvailable: true });
    } finally {
      store.close();
    }
  });

  it('LM-003: preserves concurrent DB writes during async note undo and aborts with note compensation on same-record conflict', async () => {
    const { userDataDir, notesRoot, journalRoot } = await createTempWorkspace();
    const dbPath = path.join(userDataDir, 'lifemanager.db');
    const store = SqliteStore.open(dbPath);
    store.data = buildSeedSnapshot();
    await store.write();

    const sqliteDb = store.getDatabase();
    const ftsRepo = createFtsIndexRepository(sqliteDb);
    await fs.writeFile(path.join(notesRoot, 'concurrent.md'), '# 原文\n', 'utf-8');

    try {
      const auditStore = createExternalAuditStore({ getUserDataDir: () => userDataDir });
      const mutateLiveDB = async <T>(
        mutator: (draft: DBData) => { changedKeys: Array<keyof DBData>; result: T },
      ): Promise<T> => {
        const draft = structuredClone(store.data);
        const { result } = mutator(draft);
        store.data = normalizeStoredDBSnapshot(draft);
        await store.write();
        return result;
      };

      let onNoteUndoHook: (() => Promise<void>) | null = null;
      const hookedGetNotesRoot = async () => {
        if (onNoteUndoHook) {
          const hook = onNoteUndoHook;
          onNoteUndoHook = null;
          await hook();
        }
        return notesRoot;
      };

      // Omit snapshotService so undoBatch executes the token replay path (LM-003 target)
      const batchUndoManager = createBatchUndoManager({
        auditStore,
        mutateDB: mutateLiveDB,
        getDBData: () => store.data,
        getNotesRoot: hookedGetNotesRoot,
        getJournalRoot: () => journalRoot,
        reconcileJournalMirror: reconcileJournalLibraryMirror,
        getSqliteDatabase: () => store.getDatabase(),
        getFtsRepo: () => ftsRepo,
      });

      const writeTools = createWriteTools({
        getSnapshot: () => store.data,
        mutateDB: mutateLiveDB,
      });
      const notesTools = createNotesTools({
        getNotesRoot: () => notesRoot,
        ftsRepo,
      });

      const toolCtx = {
        runId: 'lm003-test',
        sessionId: 'lm003-session',
        nowIso: '2026-12-27T10:00:00.000Z',
        userInput: 'lm003 test',
        bypassHitlWithSnapshot: true,
      };
      const runLm003Tool = async (
        list: ReturnType<typeof createWriteTools> | ReturnType<typeof createNotesTools>,
        name: string,
        args: Record<string, unknown>,
      ) => {
        const tool = list.find((item) => item.definition.name === name)!;
        const validated = tool.validateArgs ? tool.validateArgs(args) : { ok: true as const, normalized: args };
        if (!validated.ok) throw new Error(validated.error);
        const outcome = await tool.execute(validated.normalized, toolCtx);
        if (outcome.kind !== 'ok') throw new Error(`Tool ${name} failed: ${JSON.stringify(outcome)}`);
        return outcome;
      };

      // Case A: unrelated concurrent focusLog write during async note undo MUST survive
      await batchUndoManager.beginBatch({
        batchId: 'lm003-preserve',
        clientId: 'codex',
        scope: 'write_r2_trusted_snapshot',
        summary: '改任务与笔记',
      });
      const tRes = await runLm003Tool(writeTools, 'task.updateFields', {
        taskId: 'task-seed-1',
        changes: { title: '被外部改后的任务' },
      });
      const nRes = await runLm003Tool(notesTools, 'notes.update_note', {
        relativePath: 'concurrent.md',
        searchReplace: { oldText: '# 原文', newText: '# 外部修改后' },
      });
      await batchUndoManager.recordMutation('lm003-preserve', {
        toolName: 'task.updateFields',
        riskLevel: 'R1',
        summary: '改任务标题',
        undoToken: attachPostWriteCheckToUndoToken(store.data, tRes.undoToken!),
      });
      await batchUndoManager.recordMutation('lm003-preserve', {
        toolName: 'notes.update_note',
        riskLevel: 'R1',
        summary: '改笔记',
        undoToken: nRes.undoToken,
        affectedPaths: ['concurrent.md'],
      });
      await batchUndoManager.commitBatch('lm003-preserve');

      onNoteUndoHook = async () => {
        await mutateLiveDB((draft) => {
          draft.focusLogs = [
            ...(draft.focusLogs ?? []),
            {
              id: 'focus-concurrent-1',
              date: '2026-12-27',
              duration: 25,
              tag: '并发完成的专注',
              startTime: '2026-12-27T09:35:00.000Z',
              endTime: '2026-12-27T10:00:00.000Z',
            },
          ];
          return { changedKeys: ['focusLogs'], result: undefined };
        });
      };

      const undoA = await batchUndoManager.undoBatch('lm003-preserve', { force: false });
      expect(undoA.ok, JSON.stringify(undoA)).toBe(true);
      expect(onNoteUndoHook).toBeNull();
      expect(store.data.tasks.find((t) => t.id === 'task-seed-1')?.title).toBe('初始任务：整理周计划');
      expect(store.data.focusLogs?.some((l) => l.id === 'focus-concurrent-1')).toBe(true);
      expect(await fs.readFile(path.join(notesRoot, 'concurrent.md'), 'utf-8')).toBe('# 原文\n');

      // Case B: concurrent edit to the SAME task during async note undo with force=false MUST abort and compensate note
      await batchUndoManager.beginBatch({
        batchId: 'lm003-conflict',
        clientId: 'codex',
        scope: 'write_r2_trusted_snapshot',
        summary: '再次改任务与笔记',
      });
      const tRes2 = await runLm003Tool(writeTools, 'task.updateFields', {
        taskId: 'task-seed-1',
        changes: { title: '第二次外部修改' },
      });
      const nRes2 = await runLm003Tool(notesTools, 'notes.update_note', {
        relativePath: 'concurrent.md',
        searchReplace: { oldText: '# 原文', newText: '# 第二次外部笔记' },
      });
      await batchUndoManager.recordMutation('lm003-conflict', {
        toolName: 'task.updateFields',
        riskLevel: 'R1',
        summary: '改任务标题',
        undoToken: attachPostWriteCheckToUndoToken(store.data, tRes2.undoToken!),
      });
      await batchUndoManager.recordMutation('lm003-conflict', {
        toolName: 'notes.update_note',
        riskLevel: 'R1',
        summary: '改笔记',
        undoToken: nRes2.undoToken,
        affectedPaths: ['concurrent.md'],
      });
      await batchUndoManager.commitBatch('lm003-conflict');

      onNoteUndoHook = async () => {
        await mutateLiveDB((draft) => {
          draft.tasks = draft.tasks.map((t) =>
            t.id === 'task-seed-1'
              ? { ...t, title: '用户并发手改的新标题', updatedAt: '2026-12-27T10:06:00.000Z' }
              : t,
          );
          return { changedKeys: ['tasks'], result: undefined };
        });
      };

      const undoB = await batchUndoManager.undoBatch('lm003-conflict', { force: false });
      expect(undoB.ok).toBe(false);
      expect(onNoteUndoHook).toBeNull();
      expect(undoB.conflict).toBe(true);
      expect(undoB.errorCode).toBe('POST_BATCH_CONFLICT');
      expect(store.data.tasks.find((t) => t.id === 'task-seed-1')?.title).toBe('用户并发手改的新标题');
      expect(await fs.readFile(path.join(notesRoot, 'concurrent.md'), 'utf-8')).toBe('# 第二次外部笔记\n');
    } finally {
      store.close();
    }
  });

  it('LM-037: extracts relativePath from note undoToken when args omit paths and compensates restored note on DB undo failure', async () => {
    const { userDataDir, notesRoot } = await createTempWorkspace();
    const dbPath = path.join(userDataDir, 'lifemanager.db');
    const store = SqliteStore.open(dbPath);
    store.data = buildSeedSnapshot();
    await store.write();

    try {
      const ftsRepo = createFtsIndexRepository(store.getDatabase());
      await fs.writeFile(path.join(notesRoot, 'trashed.md'), '# 待删除笔记\n原始正文\n', 'utf-8');

      const notesTools = createNotesTools({
        getNotesRoot: () => notesRoot,
        ftsRepo,
        now: () => '2026-12-28T09:00:00.000Z',
      });
      const registry = createAgentToolRegistry(notesTools);
      const delRes = await registry.executeToolCall(
        { id: 'del-1', name: 'notes.soft_delete', args: { relativePath: 'trashed.md' } },
        { runId: 'r1', sessionId: 's1', nowIso: '2026-12-28T09:00:00.000Z', userInput: 'del', bypassHitlWithSnapshot: true },
      );
      expect(delRes.kind, JSON.stringify(delRes)).toBe('ok');
      const trashId = delRes.kind === 'ok' ? (delRes.data as { trashId?: string }).trashId! : '';

      const restoreRes = await registry.executeToolCall(
        { id: 'res-1', name: 'notes.restore', args: { trashId } },
        { runId: 'r1', sessionId: 's1', nowIso: '2026-12-28T09:01:00.000Z', userInput: 'restore', bypassHitlWithSnapshot: true },
      );
      expect(restoreRes.kind, JSON.stringify(restoreRes)).toBe('ok');
      expect(await fs.readFile(path.join(notesRoot, 'trashed.md'), 'utf-8')).toBe('# 待删除笔记\n原始正文\n');

      const auditStore = createExternalAuditStore({ getUserDataDir: () => userDataDir });
      const batchUndoManager = createBatchUndoManager({
        auditStore,
        getNotesRoot: () => notesRoot,
        getDBData: () => store.data,
        mutateDB: async () => {
          throw new Error('forced DB failure for LM-037 compensation');
        },
        now: () => '2026-12-28T09:05:00.000Z',
      });

      const batchId = 'lm037-relative-path';
      await batchUndoManager.beginBatch({
        batchId,
        clientId: 'codex',
        scope: 'write_r1',
        summary: '仅传 trashId 的恢复与任务修改',
      });

      // Intentionally omit affectedPaths to mimic old args-only extraction
      await batchUndoManager.recordMutation(batchId, {
        toolName: 'task.updateFields',
        riskLevel: 'R1',
        summary: '任务修改',
        undoToken: JSON.stringify({
          kind: 'snapshot-restore',
          domain: 'tasks',
          previousTask: structuredClone(store.data.tasks[0]),
        }),
        mutatedCollections: ['tasks'],
      });
      await batchUndoManager.recordMutation(batchId, {
        toolName: 'notes.restore',
        riskLevel: 'R1',
        summary: '按 trashId 恢复笔记',
        undoToken: restoreRes.kind === 'ok' ? restoreRes.undoToken : undefined,
      });
      await batchUndoManager.commitBatch(batchId);

      const undoOut = await batchUndoManager.undoBatch(batchId, { force: true });
      expect(undoOut.ok).toBe(false);
      expect(undoOut.errorMessage).not.toContain('forced DB failure');
      expect(undoOut.errorMessage).toContain('数据库撤销失败');
      // Because relativePath was backed up from undoToken, trashed.md MUST be restored back to post-restore state!
      expect(await fs.readFile(path.join(notesRoot, 'trashed.md'), 'utf-8')).toBe('# 待删除笔记\n原始正文\n');
    } finally {
      store.close();
    }
  });

  it('LU-01 & LU-14: passes allowDuringFocusLock on rollback/DB-fallback swap, stages under .restore-staging, and prunes stale staging dirs', async () => {
    const { userDataDir, notesRoot } = await createTempWorkspace();
    const store = SqliteStore.open(path.join(userDataDir, 'lifemanager.db'));
    store.data = buildSeedSnapshot();
    await store.write();

    try {
      await fs.writeFile(path.join(notesRoot, 'a.md'), 'v1', 'utf-8');
      const swapCalls: Array<{ sourceDbPath: string; options?: { allowDuringFocusLock?: boolean } }> = [];
      const failNotesReadOnce = false;
      const snapshotService = createExternalSnapshotService({
        getUserDataDir: () => userDataDir,
        getSqliteDatabase: () => store.getDatabase(),
        getDBData: () => store.data,
        swapMainSqliteFile: async (sourceDbPath, options) => {
          swapCalls.push({ sourceDbPath, options });
          if (swapCalls.length === 1 && failNotesReadOnce) {
            // Mutate live note backup path check inside notes restore by making notesRoot read fail
            await fs.rm(path.join(snapshotService.getSnapshotDir('b-lu01'), 'notes', 'a.md'));
          }
        },
        getNotesRoot: () => notesRoot,
      });

      const auditStore = createExternalAuditStore({ getUserDataDir: () => userDataDir });
      const batchUndoManager = createBatchUndoManager({
        auditStore,
        snapshotService,
      });
      await batchUndoManager.beginBatch({
        batchId: 'b-lu01',
        clientId: 'codex',
        scope: 'write_r2_trusted_snapshot',
        summary: 'rollback lock bypass test',
      });

      // Stale staging dir should be cleaned on pruneExpiredSnapshots (via next captureSnapshot)
      const staleDir = path.join(userDataDir, 'bridge-undo', '.restore-staging', 'stale-uuid');
      await fs.mkdir(staleDir, { recursive: true });
      const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60 * 1000);
      await fs.utimes(staleDir, twoHoursAgo, twoHoursAgo);

      await snapshotService.captureSnapshot({ batchId: 'b-lu01-prune', clientId: 'codex' });
      await expect(fs.access(staleDir)).rejects.toThrow();
      const rootEntriesAfterPrune = await fs.readdir(path.join(userDataDir, 'bridge-undo'));
      expect(rootEntriesAfterPrune).not.toContain('.restore-staging');

      // rollbackBatch always passes allowDuringFocusLock: true
      const rollbackRes = await batchUndoManager.rollbackBatch('b-lu01');
      expect(rollbackRes.ok).toBe(true);
      expect(swapCalls[0]?.options).toEqual({ allowDuringFocusLock: true });
      void failNotesReadOnce;
    } finally {
      store.close();
    }
  });

  it('LU-01 (DB rollback staging check): rolls back DB with allowDuringFocusLock:true inside .restore-staging when notes restore throws', async () => {
    const { userDataDir, notesRoot } = await createTempWorkspace();
    const store = SqliteStore.open(path.join(userDataDir, 'lifemanager.db'));
    store.data = buildSeedSnapshot();
    await store.write();

    try {
      await fs.writeFile(path.join(notesRoot, 'a.md'), 'v1', 'utf-8');
      const swapCalls: Array<{ sourceDbPath: string; options?: { allowDuringFocusLock?: boolean } }> = [];
      const snapService: ReturnType<typeof createExternalSnapshotService> = createExternalSnapshotService({
        getUserDataDir: () => userDataDir,
        getSqliteDatabase: () => store.getDatabase(),
        getDBData: () => store.data,
        swapMainSqliteFile: async (sourceDbPath, options) => {
          swapCalls.push({ sourceDbPath, options });
          if (swapCalls.length === 1) {
            await fs.rm(path.join(snapService.getSnapshotDir('b-stage'), 'notes', 'a.md'));
          }
        },
        getNotesRoot: () => notesRoot,
      });

      await snapService.captureSnapshot({ batchId: 'b-stage', clientId: 'codex' });
      await expect(snapService.restoreSnapshot('b-stage', { force: true })).rejects.toThrow(/快照笔记文件缺失/);
      expect(swapCalls).toHaveLength(2);
      expect(swapCalls[0]?.options).toBeUndefined();
      expect(swapCalls[1]?.options).toEqual({ allowDuringFocusLock: true });
      expect(swapCalls[1]?.sourceDbPath).toContain(path.join('bridge-undo', '.restore-staging'));
      expect(swapCalls[1]?.sourceDbPath.startsWith(userDataDir)).toBe(true);
      await expect(fs.access(path.join(userDataDir, 'bridge-undo', '.restore-staging'))).rejects.toThrow();
    } finally {
      store.close();
    }
  });

  it('LU-03 & LU-09: backs up trash buckets/sidecars, removes newly created trash buckets, cleans FTS for removed directories, and strips undoToken on terminal status', async () => {
    const { userDataDir, notesRoot } = await createTempWorkspace();
    const store = SqliteStore.open(path.join(userDataDir, 'lifemanager.db'));
    store.data = buildSeedSnapshot();
    await store.write();

    try {
      const ftsRepo = createFtsIndexRepository(store.getDatabase());
      const notesTools = createNotesTools({
        getNotesRoot: () => notesRoot,
        ftsRepo,
        now: () => '2026-12-28T09:00:00.000Z',
      });
      const registry = createAgentToolRegistry(notesTools);

      // Prepare existing trash bucket via soft_delete and a large note sidecar
      await fs.writeFile(path.join(notesRoot, 'old.md'), 'old content', 'utf-8');
      const delOld = await registry.executeToolCall(
        { id: 'd1', name: 'notes.soft_delete', args: { relativePath: 'old.md' } },
        { runId: 'r1', sessionId: 's1', nowIso: '2026-12-28T09:00:00.000Z', userInput: 'del', bypassHitlWithSnapshot: true },
      );
      expect(delOld.kind).toBe('ok');
      const oldTrashId = delOld.kind === 'ok' ? (delOld.data as { trashId?: string }).trashId! : '';

      const bigContent = `HEAD\n${'A'.repeat(140 * 1024)}\nTAIL`;
      await fs.writeFile(path.join(notesRoot, 'big.md'), bigContent, 'utf-8');
      const editBig = await registry.executeToolCall(
        { id: 'e1', name: 'notes.update_note', args: { relativePath: 'big.md', content: 'updated small' } },
        { runId: 'r1', sessionId: 's1', nowIso: '2026-12-28T09:01:00.000Z', userInput: 'upd', bypassHitlWithSnapshot: true },
      );
      expect(editBig.kind, JSON.stringify(editBig)).toBe('ok');
      const parsedBigToken = JSON.parse(editBig.kind === 'ok' ? editBig.undoToken! : '{}') as {
        previousContentSnapshotId?: string;
      };
      expect(parsedBigToken.previousContentSnapshotId).toBeTruthy();

      // Create directory with nested markdown indexed in FTS
      const dirRes = await registry.executeToolCall(
        { id: 'c1', name: 'notes.create_note', args: { relativePath: 'newdir/nested.md', content: '嵌套全文检索词XYZ99' } },
        { runId: 'r1', sessionId: 's1', nowIso: '2026-12-28T09:02:00.000Z', userInput: 'create', bypassHitlWithSnapshot: true },
      );
      expect(dirRes.kind, JSON.stringify(dirRes)).toBe('ok');
      expect(ftsRepo.searchNotes({ query: 'XYZ99' }).map((r) => r.notePath)).toContain('newdir/nested.md');

      // Now create a batch that undoes those 3 note ops + a failing DB op so compensating rollback runs
      const auditStore = createExternalAuditStore({ getUserDataDir: () => userDataDir });
      const batchUndoManager = createBatchUndoManager({
        auditStore,
        getNotesRoot: () => notesRoot,
        getSqliteDatabase: () => store.getDatabase(),
        ftsRepo,
        getDBData: () => store.data,
        mutateDB: async () => {
          throw new Error('forced DB failure');
        },
        now: () => '2026-12-28T09:05:00.000Z',
      });

      const batchId = 'b-lu03';
      await batchUndoManager.beginBatch({
        batchId,
        clientId: 'codex',
        scope: 'write_r1',
        summary: 'LU-03 rollback test Bearer secret-abc123',
      });
      await batchUndoManager.recordMutation(batchId, {
        toolName: 'task.updateFields',
        riskLevel: 'R1',
        summary: 'db mutation sk-1234567890abcdef',
        undoToken: JSON.stringify({
          kind: 'snapshot-restore',
          domain: 'tasks',
          previousTask: structuredClone(store.data.tasks[0]),
        }),
      });
      await batchUndoManager.recordMutation(batchId, {
        toolName: 'notes.soft_delete',
        riskLevel: 'R1',
        summary: 'soft delete old',
        undoToken: delOld.kind === 'ok' ? delOld.undoToken : undefined,
      });
      await batchUndoManager.recordMutation(batchId, {
        toolName: 'notes.update',
        riskLevel: 'R1',
        summary: 'update big',
        undoToken: editBig.kind === 'ok' ? editBig.undoToken : undefined,
      });
      // Inject a directory affected path pretending newdir didn't exist prior to rollback
      await batchUndoManager.recordMutation(batchId, {
        toolName: 'notes.create',
        riskLevel: 'R1',
        summary: 'create dir note',
        affectedPaths: ['newdir'],
        undoToken: dirRes.kind === 'ok' ? dirRes.undoToken : undefined,
      });
      await batchUndoManager.commitBatch(batchId);

      // Verify auditStore redacted secrets in summary (LU-09)
      const storedBefore = await batchUndoManager.getBatch(batchId);
      expect(storedBefore?.summary).not.toContain('secret-abc123');
      expect(storedBefore?.summary).toContain('Bearer [REDACTED]');
      expect(storedBefore?.entries[0]?.summary).not.toContain('sk-1234567890abcdef');

      // Seed a fake extra trash bucket that would be created during step 3
      const trashRoot = path.join(notesRoot, '.lifemanager', 'trash');
      const sidecarPath = path.join(
        notesRoot,
        '.lifemanager',
        'undo-snapshots',
        `${parsedBigToken.previousContentSnapshotId}.md`,
      );
      const originalSidecar = await fs.readFile(sidecarPath, 'utf-8');
      expect(originalSidecar).toBe(bigContent);

      // Simulate rollback failure: DB throws after notes undo runs (which consumes sidecar & restores old.md from trash)
      const undoRes = await batchUndoManager.undoBatch(batchId, { force: true });
      expect(undoRes.ok).toBe(false);

      // Trash bucket and sidecar snapshot MUST be restored back to pre-undo state
      const trashBucketsAfter = await fs.readdir(trashRoot);
      expect(trashBucketsAfter).toContain(oldTrashId);
      expect(await fs.readFile(sidecarPath, 'utf-8')).toBe(bigContent);

      // Verify LU-09: when a batch succeeds undoBatch, undoToken is stripped from entries
      const stripNoteRes = await registry.executeToolCall(
        { id: 'c-strip', name: 'notes.create_note', args: { relativePath: 'temp-strip.md', content: 'strip me' } },
        { runId: 'r1', sessionId: 's1', nowIso: '2026-12-28T09:03:00.000Z', userInput: 'strip', bypassHitlWithSnapshot: true },
      );
      expect(stripNoteRes.kind).toBe('ok');
      const okBatchId = 'b-lu09-strip';
      await batchUndoManager.beginBatch({
        batchId: okBatchId,
        clientId: 'codex',
        scope: 'write_r1',
        summary: 'strip token test',
      });
      await batchUndoManager.recordMutation(okBatchId, {
        toolName: 'notes.create_note',
        riskLevel: 'R1',
        summary: 'note op',
        undoToken: stripNoteRes.kind === 'ok' ? stripNoteRes.undoToken : undefined,
      });
      await batchUndoManager.commitBatch(okBatchId);
      const stripUndo = await batchUndoManager.undoBatch(okBatchId, { force: true });
      expect(stripUndo.ok, JSON.stringify(stripUndo)).toBe(true);
      const strippedRecord = await auditStore.getBatchRecord(okBatchId);
      expect(strippedRecord?.status).toBe('undone');
      expect(strippedRecord?.entries[0]?.undoToken).toBeUndefined();

      // Verify FTS removal for a newly created directory during compensating rollback
      const dirRollbackBatch = 'b-lu03-dir-fts';
      await batchUndoManager.beginBatch({
        batchId: dirRollbackBatch,
        clientId: 'codex',
        scope: 'write_r1',
        summary: 'dir fts cleanup',
      });
      await batchUndoManager.recordMutation(dirRollbackBatch, {
        toolName: 'task.updateFields',
        riskLevel: 'R1',
        summary: 'db fail',
        undoToken: JSON.stringify({
          kind: 'snapshot-restore',
          domain: 'tasks',
          previousTask: structuredClone(store.data.tasks[0]),
        }),
      });
      await batchUndoManager.recordMutation(dirRollbackBatch, {
        toolName: 'notes.create',
        riskLevel: 'R1',
        summary: 'create phantom-dir',
        affectedPaths: ['phantom-dir'],
        undoToken: JSON.stringify({
          kind: 'notes-write',
          domain: 'notes',
          relativePath: 'phantom-dir/gone.md',
          existed: false,
          postWriteHash: 'abc',
        }),
      });
      await batchUndoManager.commitBatch(dirRollbackBatch);
      // Insert orphan FTS entry under phantom-dir that would linger without prefix cleanup
      ftsRepo.upsertNoteIndex({
        notePath: 'phantom-dir/gone.md',
        title: 'gone',
        content: '幽灵全文TOKEN777',
      });
      expect(ftsRepo.searchNotes({ query: 'TOKEN777' })).toHaveLength(1);
      await batchUndoManager.undoBatch(dirRollbackBatch, { force: true });
      expect(ftsRepo.searchNotes({ query: 'TOKEN777' })).toHaveLength(0);
    } finally {
      store.close();
    }
  });

  it('LU-04, LU-05 & LU-06: fails closed on corrupted manifests, blocks symlinks/junctions, preserves empty directories and strict I/O errors', async () => {
    const { root, userDataDir, notesRoot } = await createTempWorkspace();
    const store = SqliteStore.open(path.join(userDataDir, 'lifemanager.db'));
    store.data = buildSeedSnapshot();
    await store.write();

    try {
      await fs.mkdir(path.join(notesRoot, 'empty-folder'), { recursive: true });
      await fs.writeFile(path.join(notesRoot, 'keep.md'), 'keep', 'utf-8');
      const setDBData = vi.fn();
      const snapshotService = createExternalSnapshotService({
        getUserDataDir: () => userDataDir,
        getSqliteDatabase: () => store.getDatabase(),
        getDBData: () => store.data,
        setDBData,
        getNotesRoot: () => notesRoot,
      });

      // LU-06: captures empty-folder and recreates it on restore; new empty dir triggers conflict
      await snapshotService.captureSnapshot({ batchId: 'b-lu06', clientId: 'codex' });
      const manifestRaw = JSON.parse(
        await fs.readFile(path.join(snapshotService.getSnapshotDir('b-lu06'), 'notes-manifest.json'), 'utf-8'),
      ) as { files: string[]; directories?: string[]; hasNoteMeta: boolean };
      expect(manifestRaw.directories).toContain('empty-folder');
      await snapshotService.recordPostBatchWatermark('b-lu06');

      await fs.mkdir(path.join(notesRoot, 'extra-empty'), { recursive: true });
      const conflictRes = await snapshotService.restoreSnapshot('b-lu06');
      expect(conflictRes.ok).toBe(false);
      expect(conflictRes.conflict).toBe(true);
      expect(conflictRes.errorCode).toBe('POST_BATCH_CONFLICT');

      const forceRes = await snapshotService.restoreSnapshot('b-lu06', { force: true });
      expect(forceRes.ok).toBe(true);
      expect((await fs.stat(path.join(notesRoot, 'empty-folder'))).isDirectory()).toBe(true);
      await expect(fs.access(path.join(notesRoot, 'extra-empty'))).rejects.toThrow();

      // Old manifest lacking `directories` (with legacy watermark computed without includeDirectories)
      // does NOT falsely conflict when extra empty dir is added
      const oldMetaPath = path.join(snapshotService.getSnapshotDir('b-lu06'), 'snapshot-meta.json');
      const oldNotesManifestPath = path.join(snapshotService.getSnapshotDir('b-lu06'), 'notes-manifest.json');
      const legacyWatermark = await snapshotService.computePostBatchWatermark({ includeDirectories: false });
      const metaObj = JSON.parse(await fs.readFile(oldMetaPath, 'utf-8')) as Record<string, unknown>;
      metaObj.postBatchWatermark = legacyWatermark;
      await fs.writeFile(oldMetaPath, JSON.stringify(metaObj, null, 2), 'utf-8');
      delete manifestRaw.directories;
      await fs.writeFile(oldNotesManifestPath, JSON.stringify(manifestRaw, null, 2), 'utf-8');
      await fs.mkdir(path.join(notesRoot, 'old-compat-empty'), { recursive: true });
      const oldCompatRes = await snapshotService.restoreSnapshot('b-lu06');
      expect(oldCompatRes.ok).toBe(true);

      // LU-04 (a): hasSqliteBackup true but lifemanager.db missing -> SNAPSHOT_CORRUPTED
      setDBData.mockClear();
      await snapshotService.captureSnapshot({ batchId: 'b-lu04-a', clientId: 'codex' });
      await fs.rm(path.join(snapshotService.getSnapshotDir('b-lu04-a'), 'lifemanager.db'));
      const missingSqliteRes = await snapshotService.restoreSnapshot('b-lu04-a', { force: true });
      expect(missingSqliteRes.ok).toBe(false);
      expect(missingSqliteRes.errorCode).toBe('SNAPSHOT_CORRUPTED');
      expect(setDBData).not.toHaveBeenCalled();

      // LU-04 (b): !hasSqliteBackup && hasJsonSnapshot but db-snapshot.json missing -> SNAPSHOT_CORRUPTED
      const jsonOnlyService = createExternalSnapshotService({
        getUserDataDir: () => userDataDir,
        getDBData: () => store.data,
        setDBData,
        getNotesRoot: () => notesRoot,
      });
      await jsonOnlyService.captureSnapshot({ batchId: 'b-lu04-b', clientId: 'codex' });
      await fs.rm(path.join(jsonOnlyService.getSnapshotDir('b-lu04-b'), 'db-snapshot.json'));
      const missingJsonRes = await jsonOnlyService.restoreSnapshot('b-lu04-b', { force: true });
      expect(missingJsonRes.ok).toBe(false);
      expect(missingJsonRes.errorCode).toBe('SNAPSHOT_CORRUPTED');

      // LU-04 (c): invalid notes-manifest fields -> SNAPSHOT_CORRUPTED
      await snapshotService.captureSnapshot({ batchId: 'b-lu04-c', clientId: 'codex' });
      await fs.writeFile(
        path.join(snapshotService.getSnapshotDir('b-lu04-c'), 'notes-manifest.json'),
        JSON.stringify({ files: 'not-an-array', hasNoteMeta: 'nope' }),
        'utf-8',
      );
      const badManifestRes = await snapshotService.restoreSnapshot('b-lu04-c', { force: true });
      expect(badManifestRes.ok).toBe(false);
      expect(badManifestRes.errorCode).toBe('SNAPSHOT_CORRUPTED');

      // LU-05: rejects symlink/junction notesRoot and intermediate directory junction
      const outsideDir = path.join(root, 'outside');
      await fs.mkdir(outsideDir, { recursive: true });
      const linkedNotesRoot = path.join(root, 'linked-notes-root');
      await fs.symlink(outsideDir, linkedNotesRoot, 'junction');
      const symlinkRootService = createExternalSnapshotService({
        getUserDataDir: () => userDataDir,
        getSqliteDatabase: () => store.getDatabase(),
        getDBData: () => store.data,
        getNotesRoot: () => linkedNotesRoot,
      });
      const symRootRes = await symlinkRootService.restoreSnapshot('b-lu04-c', { force: true });
      expect(symRootRes.ok).toBe(false);
      expect(symRootRes.errorCode).toBe('RESTORE_PATH_UNSAFE');

      await fs.mkdir(path.join(notesRoot, 'junction-dir'), { recursive: true });
      await fs.writeFile(path.join(notesRoot, 'junction-dir', 'child.md'), 'child', 'utf-8');
      await snapshotService.captureSnapshot({ batchId: 'b-lu05-mid', clientId: 'codex' });
      await fs.rm(path.join(notesRoot, 'junction-dir'), { recursive: true, force: true });
      await fs.symlink(outsideDir, path.join(notesRoot, 'junction-dir'), 'junction');
      const symMidRes = await snapshotService.restoreSnapshot('b-lu05-mid', { force: true });
      expect(symMidRes.ok).toBe(false);
      expect(symMidRes.errorCode).toBe('SNAPSHOT_CORRUPTED');

      // LU-06: strict non-ENOENT error on notesRoot aborts before cleanNotesDirectory
      const fileAsNotesRoot = path.join(root, 'not-a-dir');
      await fs.writeFile(fileAsNotesRoot, 'plain file', 'utf-8');
      const strictErrService = createExternalSnapshotService({
        getUserDataDir: () => userDataDir,
        getDBData: () => store.data,
        getNotesRoot: () => fileAsNotesRoot,
      });
      await snapshotService.captureSnapshot({ batchId: 'b-lu06-err', clientId: 'codex' });
      const strictErrRes = await strictErrService.restoreSnapshot('b-lu06-err', { force: true });
      expect(strictErrRes.ok).toBe(false);
      expect(strictErrRes.errorCode).toBe('RESTORE_PATH_UNSAFE');
    } finally {
      store.close();
    }
  });

  it('LU-07 & LU-08: auditStore updateBatchRecord is atomic/skip-unchanged, failed writes keep state intact, and malformed arrays recover as corrupt', async () => {
    const { userDataDir } = await createTempWorkspace();
    const auditPath = path.join(userDataDir, 'bridge-audit.json');

    // LU-08: malformed non-array batches recovers to .corrupt-* backup
    await fs.writeFile(auditPath, JSON.stringify({ version: 1, batches: {}, auditEntries: [] }), 'utf-8');
    const onCorrupt = vi.fn();
    const auditStore = createExternalAuditStore({
      getUserDataDir: () => userDataDir,
      onCorruptRecovered: onCorrupt,
    });
    expect(await auditStore.listBatchRecords()).toEqual([]);
    expect(onCorrupt).toHaveBeenCalledTimes(1);

    // Also null entry inside auditEntries recovers
    await fs.writeFile(auditPath, JSON.stringify({ version: 1, batches: [], auditEntries: [null] }), 'utf-8');
    const onCorrupt2 = vi.fn();
    const auditStore2 = createExternalAuditStore({
      getUserDataDir: () => userDataDir,
      onCorruptRecovered: onCorrupt2,
    });
    expect(await auditStore2.listAuditEntries()).toEqual([]);
    expect(onCorrupt2).toHaveBeenCalledTimes(1);

    // LU-07: updateBatchRecord skips write when returning same ref or null, and serializes concurrent recordMutation calls
    const b = await auditStore2.upsertBatchRecord({
      batchId: 'b-atomic',
      clientId: 'codex',
      scope: 'write_r1',
      status: 'open',
      startedAt: '2026-12-28T09:00:00.000Z',
      summary: 'concurrent',
      hasFullSnapshot: false,
      entries: [],
      affectedCollections: [],
      affectedPaths: [],
      undoAvailable: false,
    });
    const statBefore = await fs.stat(auditPath);
    const sameRes = await auditStore2.updateBatchRecord?.(b.batchId, (curr) => curr);
    expect(sameRes?.batchId).toBe(b.batchId);
    const nullRes = await auditStore2.updateBatchRecord?.('missing-id', () => null);
    expect(nullRes).toBeNull();
    const statAfter = await fs.stat(auditPath);
    expect(statAfter.mtimeMs).toBe(statBefore.mtimeMs);

    const mgr = createBatchUndoManager({ auditStore: auditStore2 });
    await Promise.all([
      mgr.recordMutation('b-atomic', { toolName: 't1', riskLevel: 'R1', summary: 's1' }),
      mgr.recordMutation('b-atomic', { toolName: 't2', riskLevel: 'R1', summary: 's2' }),
      mgr.recordMutation('b-atomic', { toolName: 't3', riskLevel: 'R1', summary: 's3' }),
    ]);
    const finalBatch = await auditStore2.getBatchRecord('b-atomic');
    expect(finalBatch?.entries).toHaveLength(3);
    expect(finalBatch?.entries.map((e) => e.seq)).toEqual([1, 2, 3]);

    // LU-08: write failure must NOT mutate in-memory state (including clearAll)
    const renameSpy = vi.spyOn(fs, 'rename').mockRejectedValueOnce(new Error('disk full'));
    await expect(auditStore2.clearAll()).rejects.toThrow('disk full');
    renameSpy.mockRestore();
    expect(auditStore2.getCachedSnapshot().batches).toHaveLength(1);
  });
});
