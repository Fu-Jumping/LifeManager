// @vitest-environment node
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DBData } from '../../src/types';
import { normalizeStoredDBSnapshot } from '../db';
import { reconcileJournalLibraryMirror } from '../journalLibrary';
import { readNotesMetaFromRoot, writeNotesMetaToRoot } from '../shared/notesFsCore';
import { createAgentMemoryRepository } from '../storage/agentMemoryRepository';
import { createFtsIndexRepository } from '../storage/ftsIndexRepository';
import { SqliteStore } from '../storage/sqliteStore';
import { createMemoryTools } from '../ai/tools/memoryTools';
import { createNotesTools } from '../ai/tools/notesTools';
import { createWriteTools } from '../ai/tools/writeTools';
import { createExternalAuditStore } from './auditStore';
import { createBatchUndoManager } from './batchUndoManager';
import { createFocusDeferralTray } from './focusDeferralTray';
import { createExternalAgentLeaseManager } from './leaseManager';
import { createExternalSnapshotService } from './snapshotService';

const tempDirs: string[] = [];

const createTempWorkspace = async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'lm-b1b-m3-'));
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
        title: '初始任务',
        status: 'todo',
        quadrant: 'q1',
        dateMode: 'single',
        planDate: '2026-12-26',
        startDate: '2026-12-26',
        isDailyPlan: false,
        timeSpent: 0,
        createdAt: '2026-12-26T08:00:00.000Z',
        updatedAt: '2026-12-26T08:00:00.000Z',
      },
    ],
    journals: {
      '2026-12-26': {
        date: '2026-12-26',
        lifeLog: '初始日记内容',
        showInLibrary: true,
        updatedAt: '2026-12-26T08:00:00.000Z',
      },
    },
  });

afterEach(async () => {
  vi.useRealTimers();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      await fs.rm(dir, { recursive: true, force: true });
    }
  }
});

describe('Batch 1B M3 — AUD-024 transactional token-fallback undo & AUD-047 monotonic watchdogs', () => {
  it('AUD-024 atomicity: aborts cleanly with zero DB/Notes/Memory drift when Notes undo fails or Memory undo fails mid-batch', async () => {
    const { userDataDir, notesRoot, journalRoot } = await createTempWorkspace();
    const dbPath = path.join(userDataDir, 'lifemanager.db');
    const store = SqliteStore.open(dbPath);
    store.data = buildSeedSnapshot();
    await store.write();

    const ftsRepo = createFtsIndexRepository(store.getDatabase());
    const memoryRepo = createAgentMemoryRepository(store.getDatabase());
    await fs.writeFile(path.join(notesRoot, 'existing.md'), '# 原笔记\n原始内容\n', 'utf-8');
    await writeNotesMetaToRoot(notesRoot, {
      version: 1,
      docs: { 'existing.md': { tags: ['初始'], starred: false } },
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

    const nowIso = '2026-12-26T09:00:00.000Z';
    const ctx = {
      runId: 'm3-atomicity',
      sessionId: 'm3-session',
      nowIso,
      userInput: 'atomicity',
      bypassHitlWithSnapshot: true,
    };

    const writeTools = createWriteTools({ getSnapshot: () => store.data, mutateDB, now: () => nowIso });
    const notesTools = createNotesTools({ getNotesRoot: () => notesRoot, ftsRepo, now: () => nowIso });
    const memoryTools = createMemoryTools({ memoryRepo, getSnapshot: () => store.data });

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
      const seedMem = memoryRepo.addMemoryItem({
        id: 'mem-atom-seed',
        memoryType: 'semantic',
        domain: 'study',
        title: '初始习惯',
        content: '初始记忆内容',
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

      // Case 1: Mixed batch (DB + Notes + Memory) where a memory entry fails mid-undo AFTER notes already ran
      const batchId1 = 'batch-fail-mid-memory';
      await batchUndoManager.beginBatch({
        batchId: batchId1,
        clientId: 'codex',
        scope: 'write_r2_trusted_snapshot',
        summary: 'DB + Notes + Memory 混合批次中途失败测试',
      });

      const taskOut = await runTool(writeTools, 'task.create', {
        title: '不应被半途回滚的任务',
        planDate: '2026-12-26',
      });
      await batchUndoManager.recordMutation(batchId1, {
        toolName: 'task.create',
        riskLevel: 'R1',
        summary: taskOut.summary,
        undoToken: taskOut.undoToken,
        mutatedCollections: taskOut.mutatedCollections,
      });

      const noteCreateOut = await runTool(notesTools, 'notes.create_note', {
        relativePath: 'created-in-batch.md',
        content: '# 新笔记\n批次内容\n',
      });
      await batchUndoManager.recordMutation(batchId1, {
        toolName: 'notes.create_note',
        riskLevel: 'R2',
        summary: noteCreateOut.summary,
        undoToken: noteCreateOut.undoToken,
        affectedPaths: ['created-in-batch.md'],
      });

      const noteUpdateOut = await runTool(notesTools, 'notes.update_note', {
        relativePath: 'existing.md',
        searchReplace: { oldText: '原始内容', newText: '批次改写内容' },
      });
      await batchUndoManager.recordMutation(batchId1, {
        toolName: 'notes.update_note',
        riskLevel: 'R2',
        summary: noteUpdateOut.summary,
        undoToken: noteUpdateOut.undoToken,
        affectedPaths: ['existing.md'],
      });

      const memUpdateOut = await runTool(memoryTools, 'memory.update', {
        memoryId: seedMem.id,
        content: '批次更新后的记忆内容',
      });
      await batchUndoManager.recordMutation(batchId1, {
        toolName: 'memory.update',
        riskLevel: 'R2',
        summary: memUpdateOut.summary,
        undoToken: memUpdateOut.undoToken,
      });

      // Add a failing memory undoToken (executed first during reverse nonDb rollback or after notes depending on order)
      await batchUndoManager.recordMutation(batchId1, {
        toolName: 'memory.save_fact',
        riskLevel: 'R1',
        summary: '损坏的记忆令牌',
        undoToken: JSON.stringify({
          kind: 'v1',
          domain: 'memoryItems',
          action: 'delete',
          memoryId: 'non-existent-memory-id',
        }),
      });

      // Add a second notes mutation AFTER memory so notes runs FIRST in reverse order, then memory fails!
      const noteMetaOut = await runTool(notesTools, 'notes.meta_set', {
        relativePath: 'existing.md',
        tags: ['新标签'],
        starred: true,
      });
      await batchUndoManager.recordMutation(batchId1, {
        toolName: 'notes.meta_set',
        riskLevel: 'R2',
        summary: noteMetaOut.summary,
        undoToken: noteMetaOut.undoToken,
        affectedPaths: ['existing.md'],
      });

      await batchUndoManager.commitBatch(batchId1);
      // Expire full snapshot to force token-fallback path
      await fs.rm(snapshotService.getSnapshotDir(batchId1), { recursive: true, force: true });

      const failedUndo = await batchUndoManager.undoBatch(batchId1);
      expect(failedUndo.ok).toBe(false);
      expect((await batchUndoManager.getBatch(batchId1))?.status).toBe('committed');

      // DB was NEVER touched!
      expect(store.data.tasks.some((t) => t.title === '不应被半途回滚的任务')).toBe(true);
      // Notes (including note-meta.json & existing.md & created-in-batch.md) MUST be compensated back to pre-undo state!
      expect(await fs.readFile(path.join(notesRoot, 'existing.md'), 'utf-8')).toBe('# 原笔记\n批次改写内容\n');
      expect(await fs.readFile(path.join(notesRoot, 'created-in-batch.md'), 'utf-8')).toBe('# 新笔记\n批次内容\n');
      expect((await readNotesMetaFromRoot(notesRoot)).docs['existing.md']).toEqual({
        tags: ['新标签'],
        starred: true,
      });
      // Memory MUST also remain at pre-undo state and FTS5 must remain consistent!
      expect(memoryRepo.getMemoryItem(seedMem.id)?.content).toBe('批次更新后的记忆内容');
      const ftsHits = memoryRepo.searchMemories({ query: '批次更新后的记忆内容' });
      expect(ftsHits.some((item) => item.id === seedMem.id)).toBe(true);
    } finally {
      store.close();
    }
  });

  it('AUD-024 fallback without getDBData + mutateDB rollback + non-silent reconcileJournalMirror warning', async () => {
    const { userDataDir, notesRoot, journalRoot } = await createTempWorkspace();
    let db = buildSeedSnapshot();
    await fs.writeFile(path.join(notesRoot, 'doc.md'), '# Doc\n初始\n', 'utf-8');

    const auditStore = createExternalAuditStore({ getUserDataDir: () => userDataDir });
    let shouldFailMutate = false;
    const mutateDB = async <T>(
      mutator: (draft: DBData) => { changedKeys: Array<keyof DBData>; result: T },
    ): Promise<T> => {
      if (shouldFailMutate) {
        throw new Error('simulated mutateDB failure');
      }
      const draft = structuredClone(db);
      const { changedKeys, result } = mutator(draft);
      if (changedKeys.length > 0) {
        db = normalizeStoredDBSnapshot(draft);
      }
      return result;
    };

    const writeTools = createWriteTools({ getSnapshot: () => db, mutateDB, now: () => '2026-12-26T10:00:00.000Z' });
    const notesTools = createNotesTools({ getNotesRoot: () => notesRoot, now: () => '2026-12-26T10:00:00.000Z' });

    const runTool = async (
      list: ReturnType<typeof createWriteTools>,
      name: string,
      args: Record<string, unknown>,
    ) => {
      const tool = list.find((item) => item.definition.name === name)!;
      const validated = tool.validateArgs ? tool.validateArgs(args) : { ok: true as const, normalized: args };
      if (!validated.ok) throw new Error(validated.error);
      const outcome = await tool.execute(validated.normalized, {
        runId: 'r',
        sessionId: 's',
        nowIso: '2026-12-26T10:00:00.000Z',
        userInput: 'test',
        bypassHitlWithSnapshot: true,
      });
      if (outcome.kind !== 'ok') throw new Error('tool failed');
      return outcome;
    };

    // Manager intentionally omits getDBData to exercise the fallback path AND injects failing reconcileJournalMirror
    const batchUndoManagerNoGetDb = createBatchUndoManager({
      auditStore,
      mutateDB,
      getNotesRoot: () => notesRoot,
      now: () => '2026-12-26T10:00:00.000Z',
    });

    const batchId = 'batch-fallback-no-getdb';
    await batchUndoManagerNoGetDb.beginBatch({
      batchId,
      clientId: 'codex',
      scope: 'write_r2_trusted_snapshot',
      summary: '无 getDBData 兜底路径测试',
    });

    const taskOut = await runTool(writeTools, 'task.create', {
      title: '兜底任务',
      planDate: '2026-12-26',
    });
    await batchUndoManagerNoGetDb.recordMutation(batchId, {
      toolName: 'task.create',
      riskLevel: 'R1',
      summary: taskOut.summary,
      undoToken: taskOut.undoToken,
      mutatedCollections: taskOut.mutatedCollections,
    });

    const noteOut = await runTool(notesTools, 'notes.update_note', {
      relativePath: 'doc.md',
      searchReplace: { oldText: '初始', newText: '改写' },
    });
    await batchUndoManagerNoGetDb.recordMutation(batchId, {
      toolName: 'notes.update_note',
      riskLevel: 'R2',
      summary: noteOut.summary,
      undoToken: noteOut.undoToken,
      affectedPaths: ['doc.md'],
    });

    await batchUndoManagerNoGetDb.commitBatch(batchId);

    // Force mutateDB to fail AFTER notes undo succeeds -> notes MUST be compensated back!
    shouldFailMutate = true;
    const failedUndo = await batchUndoManagerNoGetDb.undoBatch(batchId);
    expect(failedUndo.ok).toBe(false);
    expect(failedUndo.errorMessage).not.toContain('simulated mutateDB failure');
    expect(failedUndo.errorMessage).toContain('数据库撤销失败，请稍后重试');
    expect(await fs.readFile(path.join(notesRoot, 'doc.md'), 'utf-8')).toBe('# Doc\n改写\n');
    expect(db.tasks.some((t) => t.title === '兜底任务')).toBe(true);
    shouldFailMutate = false;

    // Now test non-silent reconcileJournalMirror failure surfacing warnings
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const onRestoredSpy = vi.fn();
      const managerWithFailingReconcile = createBatchUndoManager({
        auditStore,
        mutateDB,
        getDBData: () => db,
        getNotesRoot: () => notesRoot,
        getJournalRoot: () => journalRoot,
        reconcileJournalMirror: async () => {
          throw new Error('journal disk full');
        },
        onRestored: onRestoredSpy,
        now: () => '2026-12-26T10:00:00.000Z',
      });

      const reconcileWarnRes = await managerWithFailingReconcile.undoBatch(batchId);
      expect(reconcileWarnRes.ok).toBe(false);
      expect(reconcileWarnRes.errorCode).toBe('JOURNAL_RECONCILE_FAILED');
      expect(reconcileWarnRes.warnings?.length).toBeGreaterThan(0);
      expect(reconcileWarnRes.warnings?.[0]).not.toContain('journal disk full');
      expect(reconcileWarnRes.warnings?.[0]).toContain('日记镜像目录同步失败（日记镜像同步未完成）');
      expect(reconcileWarnRes.record?.status).toBe('undone');
      expect(reconcileWarnRes.record?.undoAvailable).toBe(false);
      expect(onRestoredSpy).toHaveBeenCalledTimes(1);

      const secondUndo = await managerWithFailingReconcile.undoBatch(batchId);
      expect(secondUndo.ok).toBe(false);
      expect(secondUndo.errorCode).toBe('BATCH_ALREADY_UNDONE');
    } finally {
      errSpy.mockRestore();
    }
  });

  it('AUD-047: heartbeat, idle, and deferred watchdogs reschedule instead of stalling on backward clock jumps', async () => {
    vi.useFakeTimers();
    const { userDataDir } = await createTempWorkspace();
    let fakeMonotonicMs = 10_000;
    const fakeWallMs = Date.parse('2026-12-26T10:00:00.000Z');

    const auditStore = createExternalAuditStore({ getUserDataDir: () => userDataDir });
    const snapshotService = createExternalSnapshotService({ getUserDataDir: () => userDataDir });
    const batchUndoManager = createBatchUndoManager({ auditStore, snapshotService });
    const focusDeferralTray = createFocusDeferralTray({ persistFocusSession: async () => undefined });

    let focusStatus = 'idle';
    const leaseManager = createExternalAgentLeaseManager({
      auditStore,
      snapshotService,
      batchUndoManager,
      focusDeferralTray,
      executeToolCall: async () => ({
        kind: 'ok',
        data: {},
        summary: 'ok',
      }),
      getFocusSnapshot: () => ({ status: focusStatus }),
      focusDeferralPolicy: 'prompt',
      heartbeatTtlMs: 200,
      idleTtlMs: 500,
      nowMs: () => fakeMonotonicMs,
      now: () => new Date(fakeWallMs).toISOString(),
    });

    try {
      // 1. Active write lease: jump clock backward when heartbeat timer fires -> reschedules and still rolls back!
      const began = await leaseManager.beginBatch({
        clientId: 'codex',
        scope: 'write_r2_trusted_snapshot',
        summary: '时钟回跳心跳看门狗测试',
      });
      expect(began.ok).toBe(true);
      expect(leaseManager.getLeaseState().mode).toBe('active_write_lease');

      // Jump clock backward by 100ms BEFORE advancing the 200ms timer
      fakeMonotonicMs -= 100;
      await vi.advanceTimersByTimeAsync(200);
      // Deadline is still 100ms away (clamped to ttlMs=200), so lease must NOT abort prematurely and must reschedule
      expect(leaseManager.getLeaseState().mode).toBe('active_write_lease');

      // Now advance clock past deadline and advance timer -> watchdog fires and rolls back!
      fakeMonotonicMs += 250;
      await vi.advanceTimersByTimeAsync(250);
      await vi.waitFor(() => {
        expect(leaseManager.getLeaseState().mode).toBe('idle');
      });

      // 2. Deferred focus active: jump clock backward -> reschedules and still expires/releases!
      focusStatus = 'running';
      const deferred = await leaseManager.beginBatch({
        clientId: 'codex',
        scope: 'write_r2_trusted_snapshot',
        summary: '时钟回跳延后写入看门狗测试',
      });
      expect(deferred.ok).toBe(false);
      expect(deferred.errorCode).toBe('DEFERRED_FOCUS_CONFIRMATION_REQUIRED');
      expect(leaseManager.getLeaseState().mode).toBe('deferred_focus_active');

      // Jump clock backward by 300ms right as 500ms timer fires
      fakeMonotonicMs -= 300;
      await vi.advanceTimersByTimeAsync(500);
      expect(leaseManager.getLeaseState().mode).toBe('deferred_focus_active');

      // Now advance clock & timers past remaining TTL -> deferred lease releases back to idle
      fakeMonotonicMs += 600;
      await vi.advanceTimersByTimeAsync(600);
      await vi.waitFor(() => {
        expect(leaseManager.getLeaseState().mode).toBe('idle');
      });
    } finally {
      leaseManager.dispose();
    }
  });
});
