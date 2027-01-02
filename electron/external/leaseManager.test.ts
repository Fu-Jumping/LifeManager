import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildDailyStatsFromFocusLogs } from '../../src/commands/focusDerived';
import type { DBData, FocusLog } from '../../src/types';
import type { AgentToolContext, AgentToolExecutionOutcome } from '../ai/tools/toolContract';
import { normalizeStoredDBSnapshot } from '../db';
import { reconcileJournalLibraryMirror, syncJournalMirror } from '../journalLibrary';
import { createFtsIndexRepository } from '../storage/ftsIndexRepository';
import { SqliteStore } from '../storage/sqliteStore';
import { createExternalAuditStore } from './auditStore';
import { createBatchUndoManager } from './batchUndoManager';
import { createFocusDeferralTray } from './focusDeferralTray';
import { createExternalAgentLeaseManager } from './leaseManager';
import { DryRunBlockedError } from './dryRunPlanner';
import { createExternalSnapshotService } from './snapshotService';

const tempDirs: string[] = [];

const createLeaseHarness = async (options?: {
  heartbeatTtlMs?: number;
  idleTtlMs?: number;
  focusStatus?: 'idle' | 'running' | 'paused';
  focusDeferralPolicy?: 'auto' | 'prompt';
  reconcileJournalMirror?: typeof reconcileJournalLibraryMirror;
  hasActiveInternalAgentRun?: () => boolean;
  assertNoBackupInFlight?: () => void;
}) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'lm-lease-mgr-'));
  tempDirs.push(root);
  const userDataDir = path.join(root, 'userData');
  const notesRoot = path.join(root, 'notes');
  const journalRoot = path.join(root, 'journals');
  await fs.mkdir(userDataDir, { recursive: true });
  await fs.mkdir(notesRoot, { recursive: true });
  await fs.mkdir(journalRoot, { recursive: true });

  const store = SqliteStore.open(path.join(userDataDir, 'lifemanager.db'));
  store.data = normalizeStoredDBSnapshot({
    tasks: [
      {
        id: 't-init',
        title: '初始任务',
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
        lifeLog: '初始日志',
        showInLibrary: true,
        updatedAt: '2026-12-18T08:00:00.000Z',
      },
    },
  });
  await store.write();
  await reconcileJournalLibraryMirror(journalRoot, store.data.journals);
  await fs.writeFile(path.join(notesRoot, 'inbox.md'), '初始笔记\n', 'utf-8');

  const ftsRepo = createFtsIndexRepository(store.getDatabase());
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

  const mutateDB = async <T>(
    mutator: (draft: DBData) => { changedKeys: Array<keyof DBData>; result: T },
  ): Promise<T> => {
    const { result } = mutator(store.data);
    store.data = normalizeStoredDBSnapshot(store.data);
    await store.write();
    return result;
  };

  const batchUndoManager = createBatchUndoManager({
    auditStore,
    snapshotService,
    mutateDB,
    getDBData: () => store.data,
    getNotesRoot: () => notesRoot,
    getJournalRoot: () => journalRoot,
    reconcileJournalMirror: reconcileJournalLibraryMirror,
    ftsRepo,
  });

  const focusTray = createFocusDeferralTray({
    persistFocusSession: async (log: Omit<FocusLog, 'id'>) => {
      await mutateDB((draft) => {
        draft.focusLogs.push({
          ...log,
          id: `focus-${draft.focusLogs.length + 1}`,
          createdAt: '2026-12-18T12:00:00.000Z',
          updatedAt: '2026-12-18T12:00:00.000Z',
          deletedAt: null,
        });
        return { changedKeys: ['focusLogs'], result: undefined };
      });
    },
  });

  const broadcastAllRefresh = vi.fn();
  const capturedContexts: AgentToolContext[] = [];
  let currentFocusStatus: 'idle' | 'running' | 'paused' = options?.focusStatus ?? 'idle';

  const executeToolCall = vi.fn(
    async (
      call: { id: string; name: string; args: Record<string, unknown> },
      ctx: AgentToolContext,
    ): Promise<AgentToolExecutionOutcome> => {
      capturedContexts.push(ctx);
      if (call.name === 'tasks.list') {
        return {
          kind: 'ok',
          data: store.data.tasks,
          summary: '读取任务列表',
        };
      }
      if (call.name === 'task.create') {
        const title = String(call.args.title ?? '新任务');
        await mutateDB((draft) => {
          draft.tasks.push({
            id: `t-${draft.tasks.length + 1}`,
            title,
            status: 'todo',
            quadrant: 'q2',
            dateMode: 'single',
            planDate: '2026-12-18',
            startDate: '2026-12-18',
            isDailyPlan: false,
            timeSpent: 0,
            createdAt: '2026-12-18T09:00:00.000Z',
            updatedAt: '2026-12-18T09:00:00.000Z',
          });
          return { changedKeys: ['tasks'], result: undefined };
        });
        return {
          kind: 'ok',
          data: { title },
          summary: `创建任务：${title}`,
          mutatedCollections: ['tasks'],
        };
      }
      if (call.name === 'journal.replaceDay') {
        const lifeLog = String(call.args.lifeLog ?? '');
        await mutateDB((draft) => {
          draft.journals['2026-12-18'] = {
            date: '2026-12-18',
            lifeLog,
            showInLibrary: true,
            updatedAt: '2026-12-18T09:05:00.000Z',
          };
          return { changedKeys: ['journals'], result: undefined };
        });
        await syncJournalMirror(journalRoot, '2026-12-18', lifeLog, { showInLibrary: true });
        return {
          kind: 'ok',
          data: { date: '2026-12-18' },
          summary: '替换 2026-12-18 日记',
          mutatedCollections: ['journals'],
        };
      }
      if (call.name === 'focusLog.create') {
        const duration = Number(call.args.duration ?? 25);
        await mutateDB((draft) => {
          draft.focusLogs.push({
            id: `fl-${draft.focusLogs.length + 1}`,
            date: '2026-12-18',
            startTime: '09:00',
            endTime: '09:25',
            duration,
            tag: '专注',
            createdAt: '2026-12-18T09:25:00.000Z',
            updatedAt: '2026-12-18T09:25:00.000Z',
            deletedAt: null,
          });
          return { changedKeys: ['focusLogs'], result: undefined };
        });
        return {
          kind: 'ok',
          data: { duration },
          summary: '补录专注记录',
          mutatedCollections: ['focusLogs'],
        };
      }
      if (call.name === 'notes.update_note') {
        const content = String(call.args.content ?? '更新后笔记');
        await fs.writeFile(path.join(notesRoot, 'inbox.md'), content, 'utf-8');
        return {
          kind: 'ok',
          data: { path: 'inbox.md' },
          summary: '更新 inbox.md',
        };
      }
      return {
        kind: 'blocked',
        code: 'not_found',
        message: `未知工具 ${call.name}`,
      };
    },
  );

  const getToolMeta = (toolName: string) => ({
    readOnly: toolName === 'tasks.list',
  });

  const leaseManager = createExternalAgentLeaseManager({
    auditStore,
    snapshotService,
    batchUndoManager,
    focusDeferralTray: focusTray,
    executeToolCall,
    getToolMeta,
    mutateDB,
    getDBData: () => store.data,
    getJournalRoot: () => journalRoot,
    reconcileJournalMirror: options?.reconcileJournalMirror ?? reconcileJournalLibraryMirror,
    ftsRepo,
    getFocusSnapshot: () => ({ status: currentFocusStatus }),
    hasActiveInternalAgentRun: options?.hasActiveInternalAgentRun,
    assertNoBackupInFlight: options?.assertNoBackupInFlight,
    focusDeferralPolicy: options?.focusDeferralPolicy ?? 'auto',
    heartbeatTtlMs: options?.heartbeatTtlMs ?? 30_000,
    idleTtlMs: options?.idleTtlMs ?? 120_000,
    broadcastAllRefresh,
  });

  return {
    root,
    userDataDir,
    notesRoot,
    journalRoot,
    store,
    ftsRepo,
    focusTray,
    auditStore,
    snapshotService,
    batchUndoManager,
    leaseManager,
    broadcastAllRefresh,
    capturedContexts,
    executeToolCall,
    setFocusStatus: (next: 'idle' | 'running' | 'paused') => {
      currentFocusStatus = next;
    },
  };
};

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      await fs.rm(dir, { recursive: true, force: true });
    }
  }
});

describe('external leaseManager', () => {
  it('allows R0 read calls without locking UI and permanently blocks R3 or insufficient scope', async () => {
    const h = await createLeaseHarness();

    const readRes = await h.leaseManager.executeTool({
      toolName: 'tasks.list',
      args: {},
      context: { clientId: 'antigravity', scope: 'read' },
    });
    expect(readRes.ok).toBe(true);
    expect(readRes.riskLevel).toBe('R0');
    expect((await h.leaseManager.getLeaseState()).mode).toBe('idle');
    expect(() => h.leaseManager.assertCanHumanEdit('db:update')).not.toThrow();

    const r3Res = await h.leaseManager.executeTool({
      toolName: 'system.clear_all',
      args: {},
      context: { clientId: 'antigravity', scope: 'write_r2_trusted_snapshot' },
    });
    expect(r3Res.ok).toBe(false);
    expect(r3Res.riskLevel).toBe('R3');
    expect(r3Res.errorCode).toBe('R3_FORBIDDEN');

    const scopeErr = await h.leaseManager.executeTool({
      toolName: 'journal.replaceDay',
      args: { lifeLog: 'x' },
      context: { clientId: 'antigravity', scope: 'write_r1' },
    });
    expect(scopeErr.ok).toBe(false);
    expect(scopeErr.riskLevel).toBe('R2');
    expect(scopeErr.errorCode).toBe('SCOPE_INSUFFICIENT');

    h.leaseManager.dispose();
    h.store.close();
  });

  it('rejects write takeover with DIRTY_RENDERER_STATE when renderer has unsaved drafts', async () => {
    const h = await createLeaseHarness();

    h.leaseManager.reportDirtyState({
      dirtySourceIds: ['journal-editor'],
      isDirty: true,
      updatedAt: '2026-12-18T10:00:00.000Z',
    });

    const dirtyBegin = await h.leaseManager.beginBatch({
      clientId: 'claude',
      scope: 'write_r2_trusted_snapshot',
      summary: '准备写任务',
    });
    expect(dirtyBegin.ok).toBe(false);
    expect(dirtyBegin.errorCode).toBe('DIRTY_RENDERER_STATE');
    expect((await h.leaseManager.getLeaseState()).mode).toBe('idle');

    // Clear dirty state -> takeover succeeds
    h.leaseManager.reportDirtyState({
      dirtySourceIds: [],
      isDirty: false,
      updatedAt: '2026-12-18T10:01:00.000Z',
    });
    const cleanBegin = await h.leaseManager.beginBatch({
      clientId: 'claude',
      scope: 'write_r2_trusted_snapshot',
      summary: '准备写任务',
    });
    expect(cleanBegin.ok).toBe(true);
    expect((await h.leaseManager.getLeaseState()).mode).toBe('active_write_lease');

    await h.leaseManager.commitBatch(cleanBegin.batchId);
    h.leaseManager.dispose();
    h.store.close();
  });

  it('captures pre-op snapshot, guards human edits during lease, reconciles derived stats/FTS/journals on commit, and unlocks', async () => {
    const h = await createLeaseHarness();

    const begin = await h.leaseManager.beginBatch({
      clientId: 'codex',
      scope: 'write_r2_trusted_snapshot',
      summary: '批量写入并校准派生统计',
    });
    expect(begin.ok).toBe(true);
    expect((await h.leaseManager.getLeaseState()).mode).toBe('active_write_lease');
    expect(() => h.leaseManager.assertCanHumanEdit('db:update')).toThrow(/观战/);

    const r2Exec = await h.leaseManager.executeTool({
      toolName: 'journal.replaceDay',
      args: { lifeLog: '租约批内改写的日记' },
      context: { clientId: 'codex', scope: 'write_r2_trusted_snapshot', batchId: begin.batchId },
    });
    expect(r2Exec.ok).toBe(true);
    expect(h.capturedContexts[0]?.bypassHitlWithSnapshot).toBe(true);

    const focusExec = await h.leaseManager.executeTool({
      toolName: 'focusLog.create',
      args: { duration: 40 },
      context: { clientId: 'codex', scope: 'write_r2_trusted_snapshot', batchId: begin.batchId },
    });
    expect(focusExec.ok).toBe(true);

    const commit = await h.leaseManager.commitBatch(begin.batchId);
    expect(commit.ok).toBe(true);
    expect(commit.record?.status).toBe('committed');
    expect(commit.record?.hasFullSnapshot).toBe(true);
    expect((await h.leaseManager.getLeaseState()).mode).toBe('idle');
    expect(() => h.leaseManager.assertCanHumanEdit('db:update')).not.toThrow();

    // Post-batch reconciliation verified: dailyStats recomputed + FTS5 synced + Journals/*.md synced
    expect(h.store.data.dailyStats).toEqual([{ date: '2026-12-18', focusDuration: 40 }]);
    const mirrorText = await fs.readFile(
      path.join(h.journalRoot, '2026', '2026-12', '2026-12-18.md'),
      'utf-8',
    );
    expect(mirrorText).toBe('租约批内改写的日记');
    expect(h.ftsRepo.searchRecords({ query: '租约批内改写' })).toHaveLength(1);

    h.leaseManager.dispose();
    h.store.close();
  });

  it('enters deferred_focus_active when focus is running under prompt policy, transitions on approveDeferredWrite, and flushes Pending Tray on commit', async () => {
    const h = await createLeaseHarness({
      focusStatus: 'running',
      focusDeferralPolicy: 'prompt',
    });

    const begin = await h.leaseManager.beginBatch({
      clientId: 'workbuddy',
      scope: 'write_r2_trusted_snapshot',
      summary: '专注中请求写入',
    });
    expect(begin.ok).toBe(false);
    expect(begin.errorCode).toBe('DEFERRED_FOCUS_CONFIRMATION_REQUIRED');
    expect((await h.leaseManager.getLeaseState()).mode).toBe('deferred_focus_active');
    expect(() => h.leaseManager.assertCanHumanEdit('db:update')).not.toThrow();

    const approved = await h.leaseManager.approveDeferredWrite();
    expect(approved.ok).toBe(true);
    expect((await h.leaseManager.getLeaseState()).mode).toBe('active_write_lease');
    expect(() => h.leaseManager.assertCanHumanEdit('db:update')).toThrow();

    // Simulate focus phase completion buffered into Pending Tray during lease
    h.focusTray.enqueueFocusCompletion(
      {
        date: '2026-12-18',
        startTime: '10:00',
        endTime: '10:25',
        duration: 25,
        tag: '深度工作',
      },
      '番茄专注 25 分钟完成',
    );
    expect((await h.leaseManager.getLeaseState()).deferredFocusCount).toBe(1);
    expect(h.store.data.focusLogs).toHaveLength(0);

    const exec = await h.leaseManager.executeTool({
      toolName: 'task.create',
      args: { title: '批内新任务' },
      context: { clientId: 'workbuddy', scope: 'write_r2_trusted_snapshot', batchId: approved.batchId },
    });
    expect(exec.ok).toBe(true);

    await h.leaseManager.commitBatch(approved.batchId);
    expect((await h.leaseManager.getLeaseState()).mode).toBe('idle');
    expect(h.focusTray.getPendingCount()).toBe(0);
    expect(h.store.data.focusLogs).toHaveLength(1);
    expect(h.store.data.focusLogs[0]?.duration).toBe(25);

    h.leaseManager.dispose();
    h.store.close();
  });

  it('auto-rolls back uncommitted dirty batch when heartbeat TTL expires and supports forceAbortAndRestore', async () => {
    const h = await createLeaseHarness({ heartbeatTtlMs: 120, idleTtlMs: 5_000 });

    // Scenario A: heartbeat TTL timeout auto-rollback
    const b1 = await h.leaseManager.beginBatch({
      clientId: 'zcode',
      scope: 'write_r2_trusted_snapshot',
      summary: '会超时的写批次',
    });
    expect(b1.ok).toBe(true);
    await h.leaseManager.executeTool({
      toolName: 'task.create',
      args: { title: '未提交脏任务' },
      context: { clientId: 'zcode', scope: 'write_r2_trusted_snapshot', batchId: b1.batchId },
    });
    expect(h.store.data.tasks).toHaveLength(2);

    await vi.waitFor(
      async () => {
        expect((await h.leaseManager.getLeaseState()).mode).toBe('idle');
      },
      { timeout: 5000 },
    );
    expect(h.store.data.tasks.map((t) => t.id)).toEqual(['t-init']);
    expect(h.broadcastAllRefresh).toHaveBeenCalled();

    // Scenario B: forceAbortAndRestore mid-batch
    const b2 = await h.leaseManager.beginBatch({
      clientId: 'zcode',
      scope: 'write_r2_trusted_snapshot',
      summary: '强行收回测试',
    });
    expect(b2.ok).toBe(true);
    await h.leaseManager.executeTool({
      toolName: 'notes.update_note',
      args: { content: '被强行收回前篡改的笔记' },
      context: { clientId: 'zcode', scope: 'write_r2_trusted_snapshot', batchId: b2.batchId },
    });
    h.focusTray.enqueueFocusCompletion({
      date: '2026-12-18',
      startTime: '11:00',
      endTime: '11:15',
      duration: 15,
      tag: '专注',
    });

    const aborted = await h.leaseManager.forceAbortAndRestore('用户手动收回');
    expect(aborted.ok).toBe(true);
    expect(aborted.restored).toBe(true);
    expect((await h.leaseManager.getLeaseState()).mode).toBe('idle');
    expect(await fs.readFile(path.join(h.notesRoot, 'inbox.md'), 'utf-8')).toBe('初始笔记\n');
    expect(h.focusTray.getPendingCount()).toBe(0);
    expect(h.store.data.focusLogs).toHaveLength(1);

    h.leaseManager.dispose();
    h.store.close();
  });

  it('survives multiple rounds of write -> undoBatch/forceAbortAndRestore (swapMainSqliteFile) -> write -> commitBatch without stale ftsRepo errors', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'lm-lease-swap-'));
    tempDirs.push(root);
    const userDataDir = path.join(root, 'userData');
    const notesRoot = path.join(root, 'notes');
    const journalRoot = path.join(root, 'journals');
    await fs.mkdir(userDataDir, { recursive: true });
    await fs.mkdir(notesRoot, { recursive: true });
    await fs.mkdir(journalRoot, { recursive: true });

    const dbPath = path.join(userDataDir, 'lifemanager.db');
    let store = SqliteStore.open(dbPath);
    store.data = normalizeStoredDBSnapshot({
      tasks: [
        {
          id: 't-seed',
          title: '初始种子任务',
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
          lifeLog: '初始种子日记',
          showInLibrary: true,
          updatedAt: '2026-12-18T08:00:00.000Z',
        },
      },
    });
    await store.write();
    await reconcileJournalLibraryMirror(journalRoot, store.data.journals);
    await fs.writeFile(path.join(notesRoot, 'inbox.md'), '初始种子笔记\n', 'utf-8');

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

    const swapMainSqliteFile = async (sourceDbPath: string) => {
      store.close();
      await fs.copyFile(sourceDbPath, dbPath);
      store = SqliteStore.open(dbPath);
    };

    const mutateDB = async <T>(
      mutator: (draft: DBData) => { changedKeys: Array<keyof DBData>; result: T },
    ): Promise<T> => {
      const { result } = mutator(store.data);
      store.data = normalizeStoredDBSnapshot(store.data);
      await store.write();
      return result;
    };

    const auditStore = createExternalAuditStore({ getUserDataDir: () => userDataDir });
    const snapshotService = createExternalSnapshotService({
      getUserDataDir: () => userDataDir,
      getSqliteDatabase: () => store.getDatabase(),
      getDBData: () => store.data,
      setDBData: async (next) => {
        store.data = normalizeStoredDBSnapshot(next);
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
      mutateDB,
      getDBData: () => store.data,
      getNotesRoot: () => notesRoot,
      getJournalRoot: () => journalRoot,
      reconcileJournalMirror: reconcileJournalLibraryMirror,
      getSqliteDatabase: () => store.getDatabase(),
      getFtsRepo: getLiveFtsRepo,
    });

    const focusTray = createFocusDeferralTray({
      persistFocusSession: async () => undefined,
    });

    const executeToolCall = vi.fn(
      async (call: { id: string; name: string; args: Record<string, unknown> }): Promise<AgentToolExecutionOutcome> => {
        if (call.name === 'journal.replaceDay') {
          const lifeLog = String(call.args.lifeLog ?? '');
          await mutateDB((draft) => {
            draft.journals['2026-12-18'] = {
              date: '2026-12-18',
              lifeLog,
              showInLibrary: true,
              updatedAt: '2026-12-18T09:05:00.000Z',
            };
            return { changedKeys: ['journals'], result: undefined };
          });
          await syncJournalMirror(journalRoot, '2026-12-18', lifeLog, { showInLibrary: true });
          return {
            kind: 'ok',
            data: { date: '2026-12-18' },
            summary: `替换日记：${lifeLog}`,
            mutatedCollections: ['journals'],
          };
        }
        if (call.name === 'task.create') {
          const title = String(call.args.title ?? '新任务');
          await mutateDB((draft) => {
            draft.tasks.push({
              id: `t-${draft.tasks.length + 1}`,
              title,
              status: 'todo',
              quadrant: 'q2',
              dateMode: 'single',
              planDate: '2026-12-18',
              startDate: '2026-12-18',
              isDailyPlan: false,
              timeSpent: 0,
              createdAt: '2026-12-18T09:00:00.000Z',
              updatedAt: '2026-12-18T09:00:00.000Z',
            });
            return { changedKeys: ['tasks'], result: undefined };
          });
          return {
            kind: 'ok',
            data: { title },
            summary: `创建任务：${title}`,
            mutatedCollections: ['tasks'],
          };
        }
        return {
          kind: 'blocked',
          code: 'not_found',
          message: `未知工具 ${call.name}`,
        };
      },
    );

    const leaseManager = createExternalAgentLeaseManager({
      auditStore,
      snapshotService,
      batchUndoManager,
      focusDeferralTray: focusTray,
      executeToolCall,
      getToolMeta: () => ({ readOnly: false }),
      mutateDB,
      getDBData: () => store.data,
      getJournalRoot: () => journalRoot,
      reconcileJournalMirror: reconcileJournalLibraryMirror,
      getSqliteDatabase: () => store.getDatabase(),
      getFtsRepo: getLiveFtsRepo,
    });

    try {
      // Round 1: write -> commit -> undoBatch (swaps SQLite file, closing db1)
      const db1 = store.getDatabase();
      const b1 = await leaseManager.beginBatch({
        clientId: 'codex',
        scope: 'write_r2_trusted_snapshot',
        summary: '压测轮次 1',
      });
      expect(b1.ok).toBe(true);
      await leaseManager.executeTool({
        toolName: 'journal.replaceDay',
        args: { lifeLog: '翡翠森林漫步' },
        context: { clientId: 'codex', scope: 'write_r2_trusted_snapshot', batchId: b1.batchId },
      });
      const c1 = await leaseManager.commitBatch(b1.batchId);
      expect(c1.ok).toBe(true);
      expect(getLiveFtsRepo()?.searchRecords({ query: '翡翠森林漫步' })).toHaveLength(1);

      const u1 = await leaseManager.undoBatch(b1.batchId);
      expect(u1.ok).toBe(true);
      expect(db1.open).toBe(false);
      const db2 = store.getDatabase();
      expect(db2).not.toBe(db1);
      expect(db2.open).toBe(true);
      expect(getLiveFtsRepo()?.searchRecords({ query: '翡翠森林漫步' })).toHaveLength(0);
      expect(
        getLiveFtsRepo()
          ?.searchRecords({ query: '初始种子日记' })
          .some((r) => r.recordKey === 'journal:2026-12-18'),
      ).toBe(true);

      // Round 2: write -> forceAbortAndRestore (swaps SQLite file, closing db2)
      const b2 = await leaseManager.beginBatch({
        clientId: 'codex',
        scope: 'write_r2_trusted_snapshot',
        summary: '压测轮次 2',
      });
      expect(b2.ok).toBe(true);
      await leaseManager.executeTool({
        toolName: 'task.create',
        args: { title: '珊瑚礁探索收回项' },
        context: { clientId: 'codex', scope: 'write_r2_trusted_snapshot', batchId: b2.batchId },
      });
      const abortRes = await leaseManager.forceAbortAndRestore('压测强制收回');
      expect(abortRes.ok).toBe(true);
      expect(abortRes.restored).toBe(true);
      expect(db2.open).toBe(false);
      const db3 = store.getDatabase();
      expect(db3).not.toBe(db2);
      expect(db3.open).toBe(true);
      expect(getLiveFtsRepo()?.searchRecords({ query: '珊瑚礁探索收回项' })).toHaveLength(0);

      // Round 3: fresh write -> commitBatch (runs runPostBatchReconciliation against db3)
      const b3 = await leaseManager.beginBatch({
        clientId: 'codex',
        scope: 'write_r2_trusted_snapshot',
        summary: '压测轮次 3',
      });
      expect(b3.ok).toBe(true);
      const exec3 = await leaseManager.executeTool({
        toolName: 'journal.replaceDay',
        args: { lifeLog: '银河观测终局记录' },
        context: { clientId: 'codex', scope: 'write_r2_trusted_snapshot', batchId: b3.batchId },
      });
      expect(exec3.ok).toBe(true);
      const c3 = await leaseManager.commitBatch(b3.batchId);
      expect(c3.ok).toBe(true);
      expect(getLiveFtsRepo()?.searchRecords({ query: '银河观测终局记录' })).toHaveLength(1);
    } finally {
      leaseManager.dispose();
      store.close();
    }
  });

  it('auto-expires deferred_focus_active via timer and lazily rejects expired approveDeferredWrite (FOC-09)', async () => {
    const h = await createLeaseHarness({
      focusStatus: 'running',
      focusDeferralPolicy: 'prompt',
      heartbeatTtlMs: 80,
      idleTtlMs: 120,
    });

    try {
      const begin = await h.leaseManager.beginBatch({
        clientId: 'codex',
        scope: 'write_r2_trusted_snapshot',
        summary: '会过期的专注挂起请求',
      });
      expect(begin.ok).toBe(false);
      expect(begin.errorCode).toBe('DEFERRED_FOCUS_CONFIRMATION_REQUIRED');
      expect(h.leaseManager.getLeaseState().mode).toBe('deferred_focus_active');

      await vi.waitFor(
        () => {
          expect(h.leaseManager.getLeaseState().mode).toBe('idle');
        },
        { timeout: 3000 },
      );

      const lateApprove = await h.leaseManager.approveDeferredWrite();
      expect(lateApprove.ok).toBe(false);

      // 重新挂起，并验证手动超过 expiresAt 后调用 approveDeferredWrite 会被惰性清理
      const begin2 = await h.leaseManager.beginBatch({
        clientId: 'codex',
        scope: 'write_r2_trusted_snapshot',
        summary: '第二次挂起',
      });
      expect(begin2.errorCode).toBe('DEFERRED_FOCUS_CONFIRMATION_REQUIRED');
      await new Promise((resolve) => setTimeout(resolve, 160));
      const nextBegin = await h.leaseManager.beginBatch({
        clientId: 'claude',
        scope: 'write_r2_trusted_snapshot',
        summary: '新请求应不再被 LEASE_BUSY 永久堵死',
      });
      expect(nextBegin.errorCode).toBe('DEFERRED_FOCUS_CONFIRMATION_REQUIRED');
      expect(h.leaseManager.getLeaseState().clientId).toBe('claude');
    } finally {
      h.leaseManager.dispose();
      h.store.close();
    }
  });

  it('ignores stale queued heartbeat timer after slow tool completes, and empty heartbeat does not extend idle timeout (FOC-10)', async () => {
    const h = await createLeaseHarness({
      heartbeatTtlMs: 100,
      idleTtlMs: 260,
    });

    try {
      // 场景 1：慢工具耗时 160ms > heartbeatTtlMs (100ms)，成功后排队的旧超时回调不得撤销批次
      const b1 = await h.leaseManager.beginBatch({
        clientId: 'codex',
        scope: 'write_r2_trusted_snapshot',
        summary: '慢工具测试',
      });
      expect(b1.ok).toBe(true);

      h.executeToolCall.mockImplementationOnce(async () => {
        await new Promise((resolve) => setTimeout(resolve, 160));
        return {
          kind: 'ok',
          data: { ok: true },
          summary: '慢工具执行成功',
        };
      });

      const slowExec = await h.leaseManager.executeTool({
        toolName: 'task.create',
        args: { title: '慢任务' },
        context: { clientId: 'codex', scope: 'write_r2_trusted_snapshot', batchId: b1.batchId },
      });
      expect(slowExec.ok).toBe(true);
      await new Promise((resolve) => setTimeout(resolve, 40));
      expect(h.leaseManager.getLeaseState().mode).toBe('active_write_lease');
      expect(h.leaseManager.getLeaseState().batchId).toBe(b1.batchId);
      await h.leaseManager.commitBatch(b1.batchId);

      // 场景 2：持续空心跳只能续期 heartbeatTimer，不得重置 idleTimer，到 idleTtlMs 仍自动回收
      const b2 = await h.leaseManager.beginBatch({
        clientId: 'claude',
        scope: 'write_r2_trusted_snapshot',
        summary: '空心跳霸占测试',
      });
      expect(b2.ok).toBe(true);
      const hbInterval = setInterval(() => {
        h.leaseManager.heartbeat(b2.batchId);
      }, 60);
      try {
        await vi.waitFor(
          () => {
            expect(h.leaseManager.getLeaseState().mode).toBe('idle');
          },
          { timeout: 3000 },
        );
      } finally {
        clearInterval(hbInterval);
      }
    } finally {
      h.leaseManager.dispose();
      h.store.close();
    }
  });

  it('prevents deadlock when commitBatch reconciliation throws and skips reconciliation for empty batches', async () => {
    let shouldFailReconcile = false;
    const reconcileSpy = vi.fn(async (root: string, journals: DBData['journals']) => {
      if (shouldFailReconcile) {
        throw new Error('journal mirror disk busy');
      }
      return reconcileJournalLibraryMirror(root, journals);
    });
    const h = await createLeaseHarness({ reconcileJournalMirror: reconcileSpy });
    try {
      // 1. Empty 0-mutation batch skips reconciliation and releases lease cleanly
      reconcileSpy.mockClear();
      const emptyBatch = await h.leaseManager.beginBatch({
        clientId: 'codex',
        scope: 'write_r2_trusted_snapshot',
        summary: '空批次',
      });
      expect(emptyBatch.ok).toBe(true);
      const emptyCommit = await h.leaseManager.commitBatch(emptyBatch.batchId);
      expect(emptyCommit.ok).toBe(true);
      expect(reconcileSpy).not.toHaveBeenCalled();
      expect(h.leaseManager.getLeaseState().mode).toBe('idle');

      // 2. Non-empty batch whose reconciliation throws must return COMMIT_FAILED and reset to idle
      const bFail = await h.leaseManager.beginBatch({
        clientId: 'codex',
        scope: 'write_r2_trusted_snapshot',
        summary: '提交异常测试',
      });
      await h.leaseManager.executeTool({
        toolName: 'journal.replaceDay',
        args: { date: '2026-12-11', content: '异常批次日记' },
        context: { clientId: 'codex', scope: 'write_r2_trusted_snapshot', batchId: bFail.batchId },
      });
      shouldFailReconcile = true;
      const failCommit = await h.leaseManager.commitBatch(bFail.batchId);
      expect(failCommit.ok).toBe(false);
      expect(failCommit.errorCode).toBe('COMMIT_FAILED');
      expect(h.leaseManager.getLeaseState().mode).toBe('idle');
      expect(h.leaseManager.isWriteLeaseActive()).toBe(false);
    } finally {
      h.leaseManager.dispose();
      h.store.close();
    }
  });

  it('enters rolling_back guard window while undoing a historical committed batch', async () => {
    const h = await createLeaseHarness();
    try {
      const b1 = await h.leaseManager.beginBatch({
        clientId: 'antigravity',
        scope: 'write_r2_trusted_snapshot',
        summary: '历史批次',
      });
      await h.leaseManager.executeTool({
        toolName: 'task.create',
        args: { title: '待撤销历史任务' },
        context: { clientId: 'antigravity', scope: 'write_r2_trusted_snapshot', batchId: b1.batchId },
      });
      await h.leaseManager.commitBatch(b1.batchId);

      const observedModes: string[] = [];
      let blockedDuringHistoricalUndo = false;
      const unsub = h.leaseManager.subscribeLeaseState((state) => {
        observedModes.push(state.mode);
        if (state.mode === 'rolling_back') {
          try {
            h.leaseManager.assertCanHumanEdit('db:update');
          } catch {
            blockedDuringHistoricalUndo = true;
          }
        }
      });

      const undoRes = await h.leaseManager.undoBatch(b1.batchId);
      unsub();

      expect(undoRes.ok).toBe(true);
      expect(observedModes).toContain('rolling_back');
      expect(blockedDuringHistoricalUndo).toBe(true);
      expect(h.leaseManager.getLeaseState().mode).toBe('idle');
    } finally {
      h.leaseManager.dispose();
      h.store.close();
    }
  });

  it('catches DryRunBlockedError and unexpected dry-run errors without throwing HTTP 500', async () => {
    const h = await createLeaseHarness();
    const dryRunSpy = vi.fn<() => Promise<never>>();
    const lm = createExternalAgentLeaseManager({
      auditStore: h.auditStore,
      snapshotService: h.snapshotService,
      batchUndoManager: h.batchUndoManager,
      focusDeferralTray: h.focusTray,
      executeToolCall: h.executeToolCall,
      getToolMeta: () => ({ readOnly: false }),
      executeDryRun: dryRunSpy,
    });

    try {
      dryRunSpy.mockRejectedValueOnce(
        new DryRunBlockedError('未找到笔记文件', 'not_found', 'R2', {
          kind: 'blocked',
          code: 'not_found',
          message: '未找到笔记文件',
          recoverable: true,
        }),
      );
      const blockedRes = await lm.executeTool({
        toolName: 'notes.update_note',
        args: { relativePath: 'missing.md' },
        context: {
          clientId: 'codex',
          scope: 'write_r2_trusted_snapshot',
          dryRun: true,
        },
      });
      expect(blockedRes).toMatchObject({
        ok: false,
        toolName: 'notes.update_note',
        errorCode: 'not_found',
        errorMessage: '未找到笔记文件',
        undoAvailable: false,
      });

      dryRunSpy.mockRejectedValueOnce(new Error('磁盘临时目录已满'));
      const crashRes = await lm.executeTool({
        toolName: 'notes.update_note',
        args: { relativePath: 'inbox.md' },
        context: {
          clientId: 'codex',
          scope: 'write_r2_trusted_snapshot',
          dryRun: true,
        },
      });
      expect(crashRes).toMatchObject({
        ok: false,
        toolName: 'notes.update_note',
        errorCode: 'DRY_RUN_FAILED',
        undoAvailable: false,
      });
      expect(crashRes.errorMessage).toContain('磁盘临时目录已满');

      const entries = await lm.listAuditEntries(10);
      expect(entries.some((e) => e.outcome === 'blocked' && e.errorCode === 'not_found')).toBe(true);
      expect(entries.some((e) => e.outcome === 'failed' && e.errorCode === 'DRY_RUN_FAILED')).toBe(true);
    } finally {
      lm.dispose();
      h.leaseManager.dispose();
      h.store.close();
    }
  });

  it('blocks beginBatch, single-step R1/R2 executeTool, and undoBatch while internal AI agent is active, then resumes when idle (WC-05)', async () => {
    let internalAgentBusy = false;
    const h = await createLeaseHarness({
      hasActiveInternalAgentRun: () => internalAgentBusy,
    });

    try {
      // 1. 先在空闲期提交一个历史批次，用于后续验证 undoBatch 在内置 AI 忙碌时同样被拦截
      const seedBatch = await h.leaseManager.beginBatch({
        clientId: 'codex',
        scope: 'write_r2_trusted_snapshot',
        summary: '空闲期初始批次',
      });
      expect(seedBatch.ok).toBe(true);
      const seedExec = await h.leaseManager.executeTool({
        toolName: 'task.create',
        args: { title: '双向锁基线任务' },
        context: { clientId: 'codex', scope: 'write_r2_trusted_snapshot', batchId: seedBatch.batchId },
      });
      expect(seedExec.ok).toBe(true);
      const seedCommit = await h.leaseManager.commitBatch(seedBatch.batchId);
      expect(seedCommit.ok).toBe(true);

      // 2. 切换内置 AI 助手为在途忙碌态：beginBatch、单步 R1/R2 executeTool 与 undoBatch 均必须立即被 LEASE_BUSY 拦截
      internalAgentBusy = true;
      h.executeToolCall.mockClear();

      const busyBegin = await h.leaseManager.beginBatch({
        clientId: 'claude',
        scope: 'write_r2_trusted_snapshot',
        summary: '内置忙碌期尝试开启批写',
      });
      expect(busyBegin).toMatchObject({
        ok: false,
        errorCode: 'LEASE_BUSY',
        errorMessage: '内置 AI 助手正在处理对话，请稍后再试',
      });
      expect(h.leaseManager.getLeaseState().mode).toBe('idle');

      const busySingleR1 = await h.leaseManager.executeTool({
        toolName: 'task.create',
        args: { title: '忙碌期单步 R1 写入' },
        context: { clientId: 'claude', scope: 'write_r2_trusted_snapshot' },
      });
      expect(busySingleR1).toMatchObject({
        ok: false,
        toolName: 'task.create',
        errorCode: 'LEASE_BUSY',
        errorMessage: '内置 AI 助手正在处理对话，请稍后再试',
        undoAvailable: false,
      });

      const busySingleR2 = await h.leaseManager.executeTool({
        toolName: 'journal.replaceDay',
        args: { lifeLog: '忙碌期单步 R2 覆写' },
        context: { clientId: 'claude', scope: 'write_r2_trusted_snapshot' },
      });
      expect(busySingleR2).toMatchObject({
        ok: false,
        toolName: 'journal.replaceDay',
        errorCode: 'LEASE_BUSY',
        errorMessage: '内置 AI 助手正在处理对话，请稍后再试',
        undoAvailable: false,
      });

      const busyUndo = await h.leaseManager.undoBatch(seedBatch.batchId);
      expect(busyUndo).toEqual({
        ok: false,
        batchId: seedBatch.batchId,
        errorCode: 'LEASE_BUSY',
        errorMessage: '内置 AI 助手正在处理对话，请稍后再试',
      });
      expect(h.executeToolCall).not.toHaveBeenCalled();

      // R0 只读查询不受内置 AI 忙碌阻塞
      const busyRead = await h.leaseManager.executeTool({
        toolName: 'tasks.list',
        args: {},
        context: { clientId: 'claude', scope: 'read' },
      });
      expect(busyRead.ok).toBe(true);

      // 3. 内置 AI 空闲后全部恢复正常放行
      internalAgentBusy = false;

      const resumedBegin = await h.leaseManager.beginBatch({
        clientId: 'claude',
        scope: 'write_r2_trusted_snapshot',
        summary: '空闲恢复后批写',
      });
      expect(resumedBegin.ok).toBe(true);
      const resumedCommit = await h.leaseManager.commitBatch(resumedBegin.batchId);
      expect(resumedCommit.ok).toBe(true);

      const resumedSingleWrite = await h.leaseManager.executeTool({
        toolName: 'task.create',
        args: { title: '空闲恢复后单步写入' },
        context: { clientId: 'claude', scope: 'write_r2_trusted_snapshot' },
      });
      expect(resumedSingleWrite.ok).toBe(true);

      // Because resumedSingleWrite mutated DB after seedBatch committed, watermark guard blocks without force
      const conflictUndo = await h.leaseManager.undoBatch(seedBatch.batchId);
      expect(conflictUndo).toMatchObject({
        ok: false,
        conflict: true,
        errorCode: 'POST_BATCH_CONFLICT',
      });

      const resumedUndo = await h.leaseManager.undoBatch(seedBatch.batchId, { force: true });
      expect(resumedUndo.ok).toBe(true);
    } finally {
      h.leaseManager.dispose();
      h.store.close();
    }
  });

  it('enforces allowedGroups and blocks internal-only meta-tools directly in leaseManager.executeTool', async () => {
    const h = await createLeaseHarness();
    try {
      expect(h.leaseManager.handlesAutoBatch).toBe(true);

      const internalBlocked = await h.leaseManager.executeTool({
        toolName: 'skills.load',
        args: { name: 'daily-planning' },
        context: { clientId: 'codex', scope: 'write_r2_trusted_snapshot' },
      });
      expect(internalBlocked).toMatchObject({
        ok: false,
        errorCode: 'TOOL_FORBIDDEN',
        undoAvailable: false,
      });

      const groupBlocked = await h.leaseManager.executeTool({
        toolName: 'task.create',
        args: { title: '超出权限组' },
        context: {
          clientId: 'codex',
          scope: 'write_r2_trusted_snapshot',
          allowedGroups: ['wellness'],
        },
      });
      expect(groupBlocked).toMatchObject({
        ok: false,
        errorCode: 'GROUP_FORBIDDEN',
        undoAvailable: false,
      });
      expect(h.executeToolCall).not.toHaveBeenCalled();

      const groupAllowed = await h.leaseManager.executeTool({
        toolName: 'task.create',
        args: { title: '权限组内允许' },
        context: {
          clientId: 'codex',
          scope: 'write_r2_trusted_snapshot',
          allowedGroups: ['core'],
        },
      });
      expect(groupAllowed.ok).toBe(true);
    } finally {
      h.leaseManager.dispose();
      h.store.close();
    }
  });

  it('SHELL-2: locks human edits and defers focus persistence before captureSnapshot starts, aborts on mid-snapshot dirty state, and unlocks in finally', async () => {
    const h = await createLeaseHarness();
    const captureState: {
      startedResolve: (() => void) | null;
      continueResolve: (() => void) | null;
    } = {
      startedResolve: null,
      continueResolve: null,
    };
    let shouldFailCapture = false;

    const realCapture = h.snapshotService.captureSnapshot.bind(h.snapshotService);
    const wrappedSnapshotService = {
      ...h.snapshotService,
      captureSnapshot: vi.fn(async (input: Parameters<typeof realCapture>[0]) => {
        captureState.startedResolve?.();
        await new Promise<void>((resolve) => {
          captureState.continueResolve = resolve;
        });
        if (shouldFailCapture) {
          throw new Error('simulated sqlite backup disk error');
        }
        return realCapture(input);
      }),
    };

    const lm = createExternalAgentLeaseManager({
      auditStore: h.auditStore,
      snapshotService: wrappedSnapshotService,
      batchUndoManager: h.batchUndoManager,
      focusDeferralTray: h.focusTray,
      executeToolCall: h.executeToolCall,
      getToolMeta: (toolName) => ({ readOnly: toolName === 'tasks.list' }),
      mutateDB: async (mutator) => {
        const { result } = mutator(h.store.data);
        h.store.data = normalizeStoredDBSnapshot(h.store.data);
        await h.store.write();
        return result;
      },
      getDBData: () => h.store.data,
      getJournalRoot: () => h.journalRoot,
      reconcileJournalMirror: reconcileJournalLibraryMirror,
      ftsRepo: h.ftsRepo,
    });

    try {
      // Case 1: During captureSnapshot window, isWriteLeaseActive() is true and assertCanHumanEdit() throws
      const started1 = new Promise<void>((resolve) => {
        captureState.startedResolve = resolve;
      });
      const beginPromise1 = lm.beginBatch({
        clientId: 'codex',
        scope: 'write_r2_trusted_snapshot',
        summary: '快照窗口锁验证',
      });
      await started1;

      expect(lm.isWriteLeaseActive()).toBe(true);
      expect(() => lm.assertCanHumanEdit('db:update')).toThrow(/观战/);

      // Focus completion landing during captureSnapshot sees isWriteLeaseActive() === true -> defers to tray
      if (lm.isWriteLeaseActive()) {
        h.focusTray.enqueueFocusCompletion({
          date: '2026-12-18',
          startTime: '14:00',
          endTime: '14:25',
          duration: 25,
          tag: '快照窗口专注',
        });
      }
      expect(h.store.data.focusLogs).toHaveLength(0);
      expect(h.focusTray.getPendingCount()).toBe(1);

      captureState.continueResolve?.();
      const beginRes1 = await beginPromise1;
      expect(beginRes1.ok).toBe(true);
      expect(lm.getLeaseState().mode).toBe('active_write_lease');
      expect(h.store.data.focusLogs).toHaveLength(0);

      const commit1 = await lm.commitBatch(beginRes1.batchId);
      expect(commit1.ok).toBe(true);
      expect(h.store.data.focusLogs).toHaveLength(1);
      expect(h.focusTray.getPendingCount()).toBe(0);

      // Case 2: Renderer reports dirty draft during captureSnapshot -> aborts takeover, clears lock, and flushes any focus item deferred mid-snapshot
      const started2 = new Promise<void>((resolve) => {
        captureState.startedResolve = resolve;
      });
      const beginPromise2 = lm.beginBatch({
        clientId: 'claude',
        scope: 'write_r2_trusted_snapshot',
        summary: '快照期脏草稿中止测试',
      });
      await started2;

      expect(lm.isWriteLeaseActive()).toBe(true);
      h.focusTray.enqueueFocusCompletion({
        date: '2026-12-18',
        startTime: '15:00',
        endTime: '15:20',
        duration: 20,
        tag: '中止窗口专注',
      });
      lm.reportDirtyState({
        dirtySourceIds: ['journal-editor'],
        isDirty: true,
        updatedAt: '2026-12-18T15:20:00.000Z',
      });

      captureState.continueResolve?.();
      const beginRes2 = await beginPromise2;
      expect(beginRes2).toMatchObject({
        ok: false,
        errorCode: 'DIRTY_RENDERER_STATE',
      });
      expect(lm.getLeaseState().mode).toBe('idle');
      expect(lm.isWriteLeaseActive()).toBe(false);
      expect(() => lm.assertCanHumanEdit('db:update')).not.toThrow();
      // Deferred focus item from the aborted capture window was flushed and not stranded
      expect(h.focusTray.getPendingCount()).toBe(0);
      expect(h.store.data.focusLogs).toHaveLength(2);

      // Clear dirty state
      lm.reportDirtyState({
        dirtySourceIds: [],
        isDirty: false,
        updatedAt: '2026-12-18T15:21:00.000Z',
      });

      // Case 3: captureSnapshot throws -> lock is always released in finally
      shouldFailCapture = true;
      const started3 = new Promise<void>((resolve) => {
        captureState.startedResolve = resolve;
      });
      const beginPromise3 = lm.beginBatch({
        clientId: 'codex',
        scope: 'write_r2_trusted_snapshot',
        summary: '快照抛错解锁测试',
      });
      await started3;
      expect(lm.isWriteLeaseActive()).toBe(true);
      captureState.continueResolve?.();
      await expect(beginPromise3).rejects.toThrow('simulated sqlite backup disk error');
      expect(lm.isWriteLeaseActive()).toBe(false);
      expect(() => lm.assertCanHumanEdit('db:update')).not.toThrow();
    } finally {
      lm.dispose();
      h.leaseManager.dispose();
      h.store.close();
    }
  });

  it('STOR-5: blocks write lease acquisition and undoBatch when assertNoBackupInFlight throws', async () => {
    let backupInFlight = false;
    const h = await createLeaseHarness({
      assertNoBackupInFlight: () => {
        if (backupInFlight) {
          throw new Error('正在执行备份或恢复操作，请等待完成后再试');
        }
      },
    });

    try {
      const seedBatch = await h.leaseManager.beginBatch({
        clientId: 'codex',
        scope: 'write_r2_trusted_snapshot',
        summary: '备份互斥基线批次',
      });
      expect(seedBatch.ok).toBe(true);
      await h.leaseManager.executeTool({
        toolName: 'task.create',
        args: { title: '基线任务' },
        context: {
          clientId: 'codex',
          scope: 'write_r2_trusted_snapshot',
          batchId: seedBatch.batchId,
        },
      });
      expect((await h.leaseManager.commitBatch(seedBatch.batchId)).ok).toBe(true);

      backupInFlight = true;
      h.executeToolCall.mockClear();

      const blockedBegin = await h.leaseManager.beginBatch({
        clientId: 'claude',
        scope: 'write_r2_trusted_snapshot',
        summary: '备份中尝试批写',
      });
      expect(blockedBegin).toMatchObject({
        ok: false,
        errorCode: 'LEASE_BUSY',
        errorMessage: '正在执行备份或恢复操作，请等待完成后再试',
      });
      expect(h.leaseManager.isWriteLeaseActive()).toBe(false);

      const blockedSingleWrite = await h.leaseManager.executeTool({
        toolName: 'task.create',
        args: { title: '备份中尝试单步写入' },
        context: { clientId: 'claude', scope: 'write_r2_trusted_snapshot' },
      });
      expect(blockedSingleWrite).toMatchObject({
        ok: false,
        errorCode: 'LEASE_BUSY',
        errorMessage: '正在执行备份或恢复操作，请等待完成后再试',
      });
      expect(h.executeToolCall).not.toHaveBeenCalled();

      const blockedUndo = await h.leaseManager.undoBatch(seedBatch.batchId);
      expect(blockedUndo).toMatchObject({
        ok: false,
        batchId: seedBatch.batchId,
        errorCode: 'LEASE_BUSY',
        errorMessage: '正在执行备份或恢复操作，请等待完成后再试',
      });

      // R0 read remains allowed
      const readDuringBackup = await h.leaseManager.executeTool({
        toolName: 'tasks.list',
        args: {},
        context: { clientId: 'claude', scope: 'read' },
      });
      expect(readDuringBackup.ok).toBe(true);

      // Once backup finishes, undo and new write batches resume normally
      backupInFlight = false;
      const undoRes = await h.leaseManager.undoBatch(seedBatch.batchId);
      expect(undoRes.ok).toBe(true);
      expect(h.store.data.tasks.map((t) => t.id)).toEqual(['t-init']);
    } finally {
      h.leaseManager.dispose();
      h.store.close();
    }
  });

  it('SHELL-3: focus completion deferred during write lease commits cleanly, one-click undo succeeds without POST_BATCH_CONFLICT, and completed focus session is preserved', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'lm-shell3-'));
    tempDirs.push(root);
    const userDataDir = path.join(root, 'userData');
    const notesRoot = path.join(root, 'notes');
    const journalRoot = path.join(root, 'journals');
    await fs.mkdir(userDataDir, { recursive: true });
    await fs.mkdir(notesRoot, { recursive: true });
    await fs.mkdir(journalRoot, { recursive: true });

    const dbPath = path.join(userDataDir, 'lifemanager.db');
    let store = SqliteStore.open(dbPath);
    store.data = normalizeStoredDBSnapshot({
      tasks: [
        {
          id: 't-init',
          title: '已有专注目标任务',
          status: 'todo',
          quadrant: 'q1',
          dateMode: 'single',
          planDate: '2026-12-18',
          startDate: '2026-12-18',
          isDailyPlan: false,
          timeSpent: 10,
          createdAt: '2026-12-18T08:00:00.000Z',
          updatedAt: '2026-12-18T08:00:00.000Z',
        },
      ],
      journals: {
        '2026-12-18': {
          date: '2026-12-18',
          lifeLog: '初始日志',
          showInLibrary: true,
          updatedAt: '2026-12-18T08:00:00.000Z',
        },
      },
    });
    await store.write();
    await reconcileJournalLibraryMirror(journalRoot, store.data.journals);

    const swapMainSqliteFile = async (sourceDbPath: string) => {
      store.close();
      await fs.copyFile(sourceDbPath, dbPath);
      store = SqliteStore.open(dbPath);
    };

    const mutateDB = async <T>(
      mutator: (draft: DBData) => { changedKeys: Array<keyof DBData>; result: T },
    ): Promise<T> => {
      const { result } = mutator(store.data);
      store.data = normalizeStoredDBSnapshot(store.data);
      await store.write();
      return result;
    };

    const auditStore = createExternalAuditStore({ getUserDataDir: () => userDataDir });
    const snapshotService = createExternalSnapshotService({
      getUserDataDir: () => userDataDir,
      getSqliteDatabase: () => store.getDatabase(),
      getDBData: () => store.data,
      setDBData: async (next) => {
        store.data = normalizeStoredDBSnapshot(next);
        await store.write();
      },
      swapMainSqliteFile,
      getNotesRoot: () => notesRoot,
      getJournalRoot: () => journalRoot,
      reconcileJournalMirror: reconcileJournalLibraryMirror,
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
    });

    // Realistic focus persistence: inserts focusLog, recomputes dailyStats, and increments linked task.timeSpent
    const focusTray = createFocusDeferralTray({
      persistFocusSession: async (log: Omit<FocusLog, 'id'>) => {
        await mutateDB((draft) => {
          draft.focusLogs.push({
            ...log,
            id: `focus-${draft.focusLogs.length + 1}`,
            createdAt: '2026-12-18T12:00:00.000Z',
            updatedAt: '2026-12-18T12:00:00.000Z',
            deletedAt: null,
          });
          draft.dailyStats = buildDailyStatsFromFocusLogs(draft.focusLogs);
          if (log.taskId) {
            const target = draft.tasks.find((t) => t.id === log.taskId);
            if (target) {
              target.timeSpent = (target.timeSpent ?? 0) + log.duration;
            }
          }
          return { changedKeys: ['focusLogs', 'dailyStats', 'tasks'], result: undefined };
        });
      },
    });

    const leaseManager = createExternalAgentLeaseManager({
      auditStore,
      snapshotService,
      batchUndoManager,
      focusDeferralTray: focusTray,
      executeToolCall: async (call) => {
        if (call.name === 'task.create') {
          const title = String(call.args.title ?? 'AI 任务');
          await mutateDB((draft) => {
            draft.tasks.push({
              id: `t-ai-${draft.tasks.length + 1}`,
              title,
              status: 'todo',
              quadrant: 'q2',
              dateMode: 'single',
              planDate: '2026-12-18',
              startDate: '2026-12-18',
              isDailyPlan: false,
              timeSpent: 0,
              createdAt: '2026-12-18T11:00:00.000Z',
              updatedAt: '2026-12-18T11:00:00.000Z',
            });
            return { changedKeys: ['tasks'], result: undefined };
          });
          return {
            kind: 'ok',
            data: { title },
            summary: `创建任务：${title}`,
            mutatedCollections: ['tasks'],
          };
        }
        return { kind: 'blocked', code: 'not_found', message: 'not found' };
      },
      getToolMeta: () => ({ readOnly: false }),
      mutateDB,
      getDBData: () => store.data,
      getJournalRoot: () => journalRoot,
      reconcileJournalMirror: reconcileJournalLibraryMirror,
      getSqliteDatabase: () => store.getDatabase(),
    });

    try {
      // 1. Agent begins batch and creates an AI task
      const began = await leaseManager.beginBatch({
        clientId: 'codex',
        scope: 'write_r2_trusted_snapshot',
        summary: '专注期间外部写入批次',
      });
      expect(began.ok).toBe(true);

      const created = await leaseManager.executeTool({
        toolName: 'task.create',
        args: { title: '待撤销的 AI 新任务' },
        context: {
          clientId: 'codex',
          scope: 'write_r2_trusted_snapshot',
          batchId: began.batchId,
        },
      });
      expect(created.ok).toBe(true);

      // 2. Focus session finishes during active write lease -> buffered into focusDeferralTray
      expect(leaseManager.isWriteLeaseActive()).toBe(true);
      focusTray.enqueueFocusCompletion(
        {
          taskId: 't-init',
          date: '2026-12-18',
          startTime: '11:00',
          endTime: '11:25',
          duration: 25,
          tag: '深度工作',
        },
        '番茄专注 25 分钟完成',
      );
      expect(store.data.focusLogs).toHaveLength(0);

      // 3. Agent commits batch -> deferred focus tray flushes BEFORE postBatchWatermark is recorded
      const committed = await leaseManager.commitBatch(began.batchId);
      expect(committed.ok).toBe(true);
      expect(focusTray.getPendingCount()).toBe(0);
      expect(store.data.tasks).toHaveLength(2);
      expect(store.data.focusLogs).toHaveLength(1);
      expect(store.data.focusLogs[0]?.duration).toBe(25);
      expect(store.data.dailyStats).toEqual([{ date: '2026-12-18', focusDuration: 25 }]);
      expect(store.data.tasks.find((t) => t.id === 't-init')?.timeSpent).toBe(35);

      // 4. GUI one-click undo (NO force flag!) succeeds without POST_BATCH_CONFLICT,
      //    reverts AI task, AND preserves the completed focus session + dailyStats + task.timeSpent!
      const undone = await leaseManager.undoBatch(began.batchId);
      expect(undone.ok).toBe(true);
      expect(undone.conflict).toBeUndefined();
      expect(undone.errorCode).toBeUndefined();
      expect(focusTray.getPendingCount()).toBe(0);
      expect(store.data.tasks.map((t) => t.id)).toEqual(['t-init']);
      expect(store.data.focusLogs).toHaveLength(1);
      expect(store.data.focusLogs[0]).toMatchObject({
        taskId: 't-init',
        date: '2026-12-18',
        duration: 25,
        tag: '深度工作',
      });
      expect(store.data.dailyStats).toEqual([{ date: '2026-12-18', focusDuration: 25 }]);
      expect(store.data.tasks.find((t) => t.id === 't-init')?.timeSpent).toBe(35);

      // 5. Genuine post-commit manual edits STILL trigger POST_BATCH_CONFLICT, and force: true still preserves deferred focus
      const began2 = await leaseManager.beginBatch({
        clientId: 'codex',
        scope: 'write_r2_trusted_snapshot',
        summary: '二次批次验证手动编辑冲突保护',
      });
      expect(began2.ok).toBe(true);
      await leaseManager.executeTool({
        toolName: 'task.create',
        args: { title: '第二批 AI 任务' },
        context: {
          clientId: 'codex',
          scope: 'write_r2_trusted_snapshot',
          batchId: began2.batchId,
        },
      });
      focusTray.enqueueFocusCompletion({
        taskId: 't-init',
        date: '2026-12-18',
        startTime: '12:00',
        endTime: '12:15',
        duration: 15,
        tag: '第二段专注',
      });
      expect((await leaseManager.commitBatch(began2.batchId)).ok).toBe(true);
      expect(store.data.focusLogs).toHaveLength(2);

      // User manually edits DB after commit
      await mutateDB((draft) => {
        draft.tasks.push({
          id: 't-user-manual',
          title: '提交后手动新增的任务',
          status: 'todo',
          quadrant: 'q1',
          dateMode: 'single',
          planDate: '2026-12-18',
          startDate: '2026-12-18',
          isDailyPlan: false,
          timeSpent: 0,
          createdAt: '2026-12-18T12:30:00.000Z',
          updatedAt: '2026-12-18T12:30:00.000Z',
        });
        return { changedKeys: ['tasks'], result: undefined };
      });

      const conflictUndo = await leaseManager.undoBatch(began2.batchId);
      expect(conflictUndo).toMatchObject({
        ok: false,
        conflict: true,
        errorCode: 'POST_BATCH_CONFLICT',
      });
      expect(store.data.focusLogs).toHaveLength(2);

      const forcedUndo = await leaseManager.undoBatch(began2.batchId, { force: true });
      expect(forcedUndo.ok).toBe(true);
      expect(store.data.tasks.map((t) => t.id)).toEqual(['t-init']);
      // Both the earlier 25-min focus and the batch-2 deferred 15-min focus are preserved!
      expect(store.data.focusLogs).toHaveLength(2);
      expect(store.data.dailyStats).toEqual([{ date: '2026-12-18', focusDuration: 40 }]);
      expect(store.data.tasks.find((t) => t.id === 't-init')?.timeSpent).toBe(50);
    } finally {
      leaseManager.dispose();
      store.close();
    }
  });

  it('EXT-2, EXT-6, EXT-7, EXT-16: blocks 1-item sleep.batch_upsert under write_r1, allows read dry-run, rejects R0 reads during rolling_back, and records sourcePath/targetPath', async () => {
    const {
      leaseManager,
      batchUndoManager,
      snapshotService,
      store,
    } = await createLeaseHarness();

    const dryRunSpy = vi.fn(async (request: { toolName: string }) => ({
      dryRun: true as const,
      toolName: request.toolName,
      riskLevel: 'R2' as const,
      willRequireLease: true,
      affectedCollections: ['tasks'],
      affectedPaths: [],
      summary: '【预演·未落盘】预演成功',
      diffs: [],
    }));
    const customExecuteToolCall = vi.fn(
      async (call: { id: string; name: string; args: Record<string, unknown> }): Promise<AgentToolExecutionOutcome> => ({
        kind: 'ok',
        data: { tool: call.name },
        summary: `执行 ${call.name}`,
        mutatedCollections: call.name.startsWith('sleep.') ? ['sleepRecords'] : [],
      }),
    );

    const customLeaseManager = createExternalAgentLeaseManager({
      auditStore: createExternalAuditStore({ getUserDataDir: () => path.dirname(snapshotService.getSnapshotsRootDir()) }),
      snapshotService,
      batchUndoManager,
      focusDeferralTray: createFocusDeferralTray({ persistFocusSession: async () => undefined }),
      executeToolCall: customExecuteToolCall,
      executeDryRun: dryRunSpy,
      now: () => '2026-12-18T11:00:00.000Z',
    });

    try {
      // EXT-2: 1-item sleep.batch_upsert blocked under write_r1, allowed under write_r2_trusted_snapshot
      const sleepR1Res = await customLeaseManager.executeTool({
        toolName: 'sleep.batch_upsert',
        args: { records: [{ date: '2026-12-20', bedTime: '23:00', wakeTime: '07:00' }] },
        context: { clientId: 'codex', scope: 'write_r1' },
      });
      expect(sleepR1Res.ok).toBe(false);
      expect(sleepR1Res.riskLevel).toBe('R2');
      expect(sleepR1Res.errorCode).toBe('SCOPE_INSUFFICIENT');

      const sleepR2Res = await customLeaseManager.executeTool({
        toolName: 'sleep.batch_upsert',
        args: { records: [{ date: '2026-12-20', bedTime: '23:00', wakeTime: '07:00' }] },
        context: { clientId: 'codex', scope: 'write_r2_trusted_snapshot' },
      });
      expect(sleepR2Res.ok).toBe(true);
      expect(sleepR2Res.riskLevel).toBe('R2');

      // AI-097: read scope is forbidden from dry-running R1/R2 write tools; write_r1/R2 dryRun still works while R3 stays blocked
      const readDryRunRes = await customLeaseManager.executeTool({
        toolName: 'journal.replaceDay',
        args: { date: '2026-12-18', lifeLog: 'preview' },
        context: { clientId: 'claude', scope: 'read', dryRun: true },
      });
      expect(readDryRunRes.ok).toBe(false);
      expect(readDryRunRes.errorCode).toBe('SCOPE_INSUFFICIENT');
      expect(dryRunSpy).toHaveBeenCalledTimes(0);

      const writeDryRunRes = await customLeaseManager.executeTool({
        toolName: 'journal.replaceDay',
        args: { date: '2026-12-18', lifeLog: 'preview' },
        context: { clientId: 'codex', scope: 'write_r2_trusted_snapshot', dryRun: true },
      });
      expect(writeDryRunRes.ok).toBe(true);
      expect(writeDryRunRes.dryRunSummary?.dryRun).toBe(true);
      expect(dryRunSpy).toHaveBeenCalledTimes(1);

      const r3DryRunRes = await customLeaseManager.executeTool({
        toolName: 'task.create',
        args: { title: 'x', hardDelete: true },
        context: { clientId: 'claude', scope: 'read', dryRun: true },
      });
      expect(r3DryRunRes.ok).toBe(false);
      expect(r3DryRunRes.errorCode).toBe('R3_FORBIDDEN');

      // EXT-16: notes.rename / notes.move records sourcePath and targetPath into affectedPaths
      const renameRes = await customLeaseManager.executeTool({
        toolName: 'notes.rename',
        args: { sourcePath: 'inbox/old.md', targetPath: 'archive/new.md' },
        context: { clientId: 'codex', scope: 'write_r2_trusted_snapshot' },
      });
      expect(renameRes.ok).toBe(true);
      const renameBatch = await batchUndoManager.getBatch(renameRes.batchId!);
      expect(renameBatch?.affectedPaths).toEqual(['inbox/old.md', 'archive/new.md']);

      // EXT-7: concurrent R0 read during rolling_back is rejected with LEASE_BUSY instead of running mid-restore
      let releaseUndo!: () => void;
      const undoStarted = new Promise<void>((resolve) => {
        const origUndo = batchUndoManager.undoBatch;
        vi.spyOn(batchUndoManager, 'undoBatch').mockImplementationOnce(async (batchId, opts) => {
          resolve();
          await new Promise<void>((r) => {
            releaseUndo = r;
          });
          return origUndo(batchId, opts);
        });
      });

      const undoPromise = customLeaseManager.undoBatch(renameRes.batchId!);
      await undoStarted;
      expect(customLeaseManager.getLeaseState().mode).toBe('rolling_back');

      const callsBeforeR0 = customExecuteToolCall.mock.calls.length;
      const concurrentR0 = await customLeaseManager.executeTool({
        toolName: 'records.query',
        args: { collection: 'tasks' },
        context: { clientId: 'claude', scope: 'read' },
      });
      expect(concurrentR0.ok).toBe(false);
      expect(concurrentR0.errorCode).toBe('LEASE_BUSY');
      expect(customExecuteToolCall.mock.calls.length).toBe(callsBeforeR0);

      releaseUndo();
      const undoDone = await undoPromise;
      expect(undoDone.ok).toBe(true);

      // Once back to idle, R0 read succeeds again
      const afterUndoR0 = await customLeaseManager.executeTool({
        toolName: 'records.query',
        args: { collection: 'tasks' },
        context: { clientId: 'claude', scope: 'read' },
      });
      expect(afterUndoR0.ok).toBe(true);
    } finally {
      customLeaseManager.dispose();
      leaseManager.dispose();
      store.close();
    }
  });

  it('refuses to resurrect heartbeat-expired leases on heartbeat/executeTool/commitBatch and rolls back when commitBatch returns ok:false', async () => {
    const h = await createLeaseHarness({ heartbeatTtlMs: 30_000, idleTtlMs: 120_000 });
    let clockMs = 1_000;
    const lm = createExternalAgentLeaseManager({
      auditStore: h.auditStore,
      snapshotService: h.snapshotService,
      batchUndoManager: h.batchUndoManager,
      focusDeferralTray: h.focusTray,
      executeToolCall: h.executeToolCall,
      getToolMeta: (toolName) => ({ readOnly: toolName === 'tasks.list' }),
      mutateDB: async (mutator) => {
        const { result } = mutator(h.store.data);
        h.store.data = normalizeStoredDBSnapshot(h.store.data);
        await h.store.write();
        return result;
      },
      getDBData: () => h.store.data,
      getJournalRoot: () => h.journalRoot,
      reconcileJournalMirror: reconcileJournalLibraryMirror,
      ftsRepo: h.ftsRepo,
      heartbeatTtlMs: 30_000,
      idleTtlMs: 120_000,
      nowMs: () => clockMs,
      broadcastAllRefresh: h.broadcastAllRefresh,
    });

    try {
      // 1. Heartbeat TTL expires before timer fires -> heartbeat() returns false, executeTool rolls back & returns LEASE_NOT_ACTIVE
      const b1 = await lm.beginBatch({
        clientId: 'codex',
        scope: 'write_r2_trusted_snapshot',
        summary: 'heartbeat expiry race',
      });
      expect(b1.ok).toBe(true);
      const write1 = await lm.executeTool({
        toolName: 'task.create',
        args: { title: '将要超时的任务' },
        context: { clientId: 'codex', scope: 'write_r2_trusted_snapshot', batchId: b1.batchId },
      });
      expect(write1.ok).toBe(true);
      expect(h.store.data.tasks.some((t) => t.title === '将要超时的任务')).toBe(true);

      // Advance monotonic clock past heartbeat TTL (30s) while still below idle TTL (120s)
      clockMs += 35_000;
      expect(lm.heartbeat(b1.batchId)).toBe(false);

      const staleWrite = await lm.executeTool({
        toolName: 'task.create',
        args: { title: '过期租约绝不能写入' },
        context: { clientId: 'codex', scope: 'write_r2_trusted_snapshot', batchId: b1.batchId },
      });
      expect(staleWrite.ok).toBe(false);
      expect(staleWrite.errorCode).toBe('LEASE_NOT_ACTIVE');
      expect(lm.getLeaseState().mode).toBe('idle');
      expect(h.store.data.tasks.some((t) => t.title === '将要超时的任务')).toBe(false);
      expect(h.store.data.tasks.some((t) => t.title === '过期租约绝不能写入')).toBe(false);

      // 2. commitBatch after heartbeat TTL expires must roll back instead of committing
      const b2 = await lm.beginBatch({
        clientId: 'codex',
        scope: 'write_r2_trusted_snapshot',
        summary: 'expired commit race',
      });
      expect(b2.ok).toBe(true);
      await lm.executeTool({
        toolName: 'task.create',
        args: { title: '过期提交前任务' },
        context: { clientId: 'codex', scope: 'write_r2_trusted_snapshot', batchId: b2.batchId },
      });
      clockMs += 35_000;
      const expiredCommit = await lm.commitBatch(b2.batchId, { clientId: 'codex' });
      expect(expiredCommit.ok).toBe(false);
      expect(expiredCommit.errorCode).toBe('LEASE_NOT_ACTIVE');
      expect(lm.getLeaseState().mode).toBe('idle');
      expect(h.store.data.tasks.some((t) => t.title === '过期提交前任务')).toBe(false);

      // 3. If batchUndoManager.commitBatch returns { ok: false } without throwing, leaseManager must roll back dirty mutations
      const b3 = await lm.beginBatch({
        clientId: 'codex',
        scope: 'write_r2_trusted_snapshot',
        summary: 'non-throwing commit failure',
      });
      expect(b3.ok).toBe(true);
      await lm.executeTool({
        toolName: 'task.create',
        args: { title: '提交返回失败应回滚' },
        context: { clientId: 'codex', scope: 'write_r2_trusted_snapshot', batchId: b3.batchId },
      });
      expect(h.store.data.tasks.some((t) => t.title === '提交返回失败应回滚')).toBe(true);

      const commitSpy = vi.spyOn(h.batchUndoManager, 'commitBatch').mockResolvedValueOnce({
        ok: false,
        batchId: b3.batchId,
        errorCode: 'BATCH_NOT_OPEN',
        errorMessage: 'simulated non-throwing commit failure',
      });
      const failedCommit = await lm.commitBatch(b3.batchId, { clientId: 'codex' });
      commitSpy.mockRestore();

      expect(failedCommit.ok).toBe(false);
      expect(failedCommit.errorCode).toBe('BATCH_NOT_OPEN');
      expect(lm.getLeaseState().mode).toBe('idle');
      expect(h.store.data.tasks.some((t) => t.title === '提交返回失败应回滚')).toBe(false);
    } finally {
      lm.dispose();
      h.leaseManager.dispose();
      h.store.close();
    }
  });

  it('AUD-001: blocks external undoBatch with FOCUS_LOCKED during both offscreen and distraction lock modes', async () => {
    const {
      auditStore,
      snapshotService,
      batchUndoManager,
      focusTray,
      leaseManager,
      store,
    } = await createLeaseHarness();
    let lockMode: 'none' | 'offscreen' | 'distraction' = 'none';
    const lm = createExternalAgentLeaseManager({
      auditStore,
      snapshotService,
      batchUndoManager,
      focusDeferralTray: focusTray,
      executeToolCall: async () => ({ kind: 'ok', data: {}, summary: 'ok', mutatedCollections: [] }),
      checkFocusLockGate: () =>
        lockMode === 'offscreen'
          ? { allowed: false, mode: 'offscreen', reason: '离屏锁定中' }
          : { allowed: true },
      checkDestructiveFocusLockGate: () =>
        lockMode !== 'none'
          ? { allowed: false, mode: lockMode, reason: `专注锁定中（${lockMode}）` }
          : { allowed: true },
    });
    try {
      lockMode = 'distraction';
      const distractionRes = await lm.undoBatch('batch-any');
      expect(distractionRes.ok).toBe(false);
      expect(distractionRes.errorCode).toBe('FOCUS_LOCKED');

      lockMode = 'offscreen';
      const offscreenRes = await lm.undoBatch('batch-any');
      expect(offscreenRes.ok).toBe(false);
      expect(offscreenRes.errorCode).toBe('FOCUS_LOCKED');
    } finally {
      lm.dispose();
      leaseManager.dispose();
      store.close();
    }
  });

  it('LU-01, LU-02, LU-09, LU-10, LU-11 & LU-12: active lease abort bypasses focus lock, JOURNAL_RECONCILE_FAILED still restores focus items/broadcasts, redacts secrets, returns batchId on deferred executeTool, guards flushTraySafely, and drains reads before undo', async () => {
    const {
      auditStore,
      snapshotService,
      batchUndoManager,
      focusTray,
      leaseManager,
      store,
    } = await createLeaseHarness();
    let backupInFlight = false;
    let internalAgentRunning = false;
    let focusLockBlocked = false;
    let focusStatus: 'idle' | 'running' = 'idle';
    let focusPolicy: 'auto' | 'prompt' = 'auto';
    let releaseRead!: () => void;
    let signalReadStarted!: () => void;
    const readStarted = new Promise<void>((resolve) => {
      signalReadStarted = resolve;
    });
    const broadcastAllRefresh = vi.fn(async () => {
      throw new Error('broadcast failed Bearer secret-tok-99');
    });
    const onHubUpdated = vi.fn();

    const lm = createExternalAgentLeaseManager({
      auditStore,
      snapshotService,
      batchUndoManager,
      focusDeferralTray: focusTray,
      executeToolCall: async (call) => {
        if (call.name === 'tasks.slow_read') {
          signalReadStarted();
          await new Promise<void>((resolve) => {
            releaseRead = resolve;
          });
          return { kind: 'ok', data: {}, summary: 'slow read done' };
        }
        if (call.name === 'task.fail_boom') {
          throw new Error('boom Authorization Bearer top-secret-xyz');
        }
        return { kind: 'ok', data: {}, summary: 'ok', mutatedCollections: [] };
      },
      getToolMeta: (name) =>
        name === 'tasks.slow_read' ? { readOnly: true } : { readOnly: false, riskTier: 'tier_a' },
      checkDestructiveFocusLockGate: () =>
        focusLockBlocked
          ? { allowed: false, mode: 'offscreen', reason: '专注锁中' }
          : { allowed: true },
      assertNoBackupInFlight: () => {
        if (backupInFlight) {
          throw new Error('backup running');
        }
      },
      hasActiveInternalAgentRun: () => internalAgentRunning,
      getFocusSnapshot: () => ({ status: focusStatus }),
      getFocusDeferralPolicy: () => focusPolicy,
      broadcastAllRefresh,
      onHubUpdated,
    });

    try {
      // LU-10: single-step executeTool returns batchId when deferred confirmation is required
      focusStatus = 'running';
      focusPolicy = 'prompt';
      const deferredToolRes = await lm.executeTool({
        toolName: 'task.create',
        args: { title: 'deferred' },
        context: { clientId: 'codex', scope: 'write_r1' },
      });
      expect(deferredToolRes.ok).toBe(false);
      expect(deferredToolRes.errorCode).toBe('DEFERRED_FOCUS_CONFIRMATION_REQUIRED');
      expect(deferredToolRes.batchId).toBeTruthy();
      await lm.rejectDeferredWrite();
      focusStatus = 'idle';
      focusPolicy = 'auto';

      // LU-01: open uncommitted active lease can be aborted via undoBatch even while destructive focus lock is active
      const beginOpen = await lm.beginBatch({
        clientId: 'codex',
        scope: 'write_r2_trusted_snapshot',
        summary: 'active lease during focus lock',
      });
      expect(beginOpen.ok).toBe(true);
      focusLockBlocked = true;
      const abortOpenRes = await lm.undoBatch(beginOpen.batchId);
      expect(abortOpenRes.ok).toBe(true);
      expect(lm.getLeaseState().mode).toBe('idle');
      focusLockBlocked = false;

      // LU-09: secret tokens redacted from lastError / errorMessage
      const secretFailRes = await lm.executeTool({
        toolName: 'task.fail_boom',
        args: {},
        context: { clientId: 'codex', scope: 'write_r2_trusted_snapshot' },
      });
      expect(secretFailRes.ok).toBe(false);
      expect(secretFailRes.errorMessage).not.toContain('top-secret-xyz');
      expect(secretFailRes.errorMessage).toContain('Bearer [REDACTED]');
      expect(lm.getLeaseState().lastError ?? '').not.toContain('top-secret-xyz');

      // Also verify redacted lastError when rollback itself returns a secret error
      const beginRedactedRollback = await lm.beginBatch({
        clientId: 'codex',
        scope: 'write_r2_trusted_snapshot',
        summary: 'redacted lastError check',
      });
      expect(beginRedactedRollback.ok).toBe(true);
      vi.spyOn(batchUndoManager, 'rollbackBatch').mockResolvedValueOnce({
        ok: false,
        batchId: beginRedactedRollback.batchId,
        errorCode: 'ROLLBACK_FAILED',
        errorMessage: 'rollback boom Bearer secret-rb-77',
      });
      const redactedAbort = await lm.forceAbortAndRestore('abort sk-9876543210abcdef');
      expect(redactedAbort.ok).toBe(false);
      expect(redactedAbort.errorMessage).toContain('Bearer [REDACTED]');
      expect(lm.getLeaseState().lastError).toContain('Bearer [REDACTED]');
      expect(lm.getLeaseState().lastError).not.toContain('secret-rb-77');

      // LU-02: JOURNAL_RECONCILE_FAILED in undoBatch still re-enqueues preserved focus items, calls broadcastAllRefresh & onHubUpdated
      const preservedFocusItem = {
        id: 'pf-1',
        enqueuedAt: '2026-12-18T12:00:00.000Z',
        focusLog: {
          date: '2026-12-18',
          startTime: '11:30',
          endTime: '11:55',
          duration: 25,
          tag: '保留专注',
        },
        summary: '保留专注 25m',
      };
      const enqueueSpy = vi.spyOn(focusTray, 'enqueueFocusCompletion');
      const flushSpy = vi.spyOn(focusTray, 'flushPendingFocusCompletions');
      vi.spyOn(batchUndoManager, 'undoBatch').mockResolvedValueOnce({
        ok: false,
        batchId: 'b-jrf',
        errorCode: 'JOURNAL_RECONCILE_FAILED',
        errorMessage: 'mirror sync failed',
        preservedDeferredFocusItems: [preservedFocusItem],
      });
      broadcastAllRefresh.mockClear();
      onHubUpdated.mockClear();
      const jrfUndo = await lm.undoBatch('b-jrf');
      expect(jrfUndo.ok).toBe(false);
      expect(jrfUndo.errorCode).toBe('JOURNAL_RECONCILE_FAILED');
      expect(enqueueSpy).toHaveBeenCalledWith(preservedFocusItem.focusLog, preservedFocusItem.summary);
      expect(broadcastAllRefresh).toHaveBeenCalledTimes(1);
      expect(broadcastAllRefresh).toHaveBeenCalledWith({
        forceNotesReload: true,
        forceJournalReload: true,
        reason: 'external-undo',
      });
      expect(onHubUpdated).toHaveBeenCalledTimes(1);
      expect(lm.getLeaseState().mode).toBe('idle');

      // LU-02 (commitBatchInternal): when rollbackBatch returns JOURNAL_RECONCILE_FAILED,
      // restored is true so flushedDeferredFocusItems are re-enqueued and flushed
      const beginCommitFail = await lm.beginBatch({
        clientId: 'codex',
        scope: 'write_r2_trusted_snapshot',
        summary: 'commit rollback jrf',
      });
      expect(beginCommitFail.ok).toBe(true);
      focusTray.enqueueFocusCompletion(
        {
          date: '2026-12-18',
          startTime: '14:00',
          endTime: '14:20',
          duration: 20,
          tag: '提交回滚专注',
        },
        '提交回滚专注 20m',
      );
      vi.spyOn(batchUndoManager, 'commitBatch').mockRejectedValueOnce(new Error('commit boom'));
      vi.spyOn(batchUndoManager, 'rollbackBatch').mockResolvedValueOnce({
        ok: false,
        batchId: beginCommitFail.batchId,
        errorCode: 'JOURNAL_RECONCILE_FAILED',
        errorMessage: 'mirror warn on rollback',
      });
      enqueueSpy.mockClear();
      const failedCommitRes = await lm.commitBatch(beginCommitFail.batchId);
      expect(failedCommitRes.ok).toBe(false);
      expect(failedCommitRes.errorCode).toBe('COMMIT_FAILED');
      expect(enqueueSpy).toHaveBeenCalledWith(
        expect.objectContaining({ tag: '提交回滚专注', duration: 20 }),
        '提交回滚专注 20m',
      );
      expect(lm.getLeaseState().mode).toBe('idle');

      // LU-11: flushTraySafely skips flushing when backup is in flight
      flushSpy.mockClear();
      backupInFlight = true;
      vi.spyOn(batchUndoManager, 'undoBatch').mockResolvedValueOnce({
        ok: true,
        batchId: 'b-backup-skip',
      });
      const skipFlushRes = await lm.undoBatch('b-backup-skip');
      expect(skipFlushRes.errorCode).toBe('LEASE_BUSY');
      expect(flushSpy).not.toHaveBeenCalled();
      backupInFlight = false;

      // LU-12: undoBatch waits for in-flight R0 read to drain before invoking batchUndoManager.undoBatch
      let undoInvokedWhileReadActive = false;
      const origUndo = batchUndoManager.undoBatch;
      vi.spyOn(batchUndoManager, 'undoBatch').mockImplementationOnce(async (id, opts) => {
        undoInvokedWhileReadActive = lm.getLeaseState().readCountActive > 0;
        return origUndo(id, opts);
      });
      const slowReadPromise = lm.executeTool({
        toolName: 'tasks.slow_read',
        args: {},
        context: { clientId: 'claude', scope: 'read' },
      });
      await readStarted;
      expect(lm.getLeaseState().readCountActive).toBe(1);

      const undoWithDrainPromise = lm.undoBatch('b-drain');
      // Give event loop a chance to enter rolling_back and block on drain
      await new Promise((r) => setTimeout(r, 25));
      expect(lm.getLeaseState().mode).toBe('rolling_back');
      const blockedRead = await lm.executeTool({
        toolName: 'tasks.slow_read',
        args: {},
        context: { clientId: 'claude', scope: 'read' },
      });
      expect(blockedRead.ok).toBe(false);
      expect(blockedRead.errorCode).toBe('LEASE_BUSY');

      releaseRead();
      await slowReadPromise;
      await undoWithDrainPromise;
      expect(undoInvokedWhileReadActive).toBe(false);
      expect(lm.getLeaseState().readCountActive).toBe(0);
      expect(lm.getLeaseState().mode).toBe('idle');

      // LU-12: re-check hasActiveInternalAgentRun right before rolling_back
      let checkCount = 0;
      const lmInternalCheck = createExternalAgentLeaseManager({
        auditStore,
        snapshotService,
        batchUndoManager,
        focusDeferralTray: focusTray,
        executeToolCall: async () => ({ kind: 'ok', data: {}, summary: 'ok' }),
        hasActiveInternalAgentRun: () => {
          checkCount += 1;
          return checkCount >= 2;
        },
      });
      try {
        const blockedByRecheck = await lmInternalCheck.undoBatch('b-recheck');
        expect(blockedByRecheck.ok).toBe(false);
        expect(blockedByRecheck.errorCode).toBe('LEASE_BUSY');
        expect(checkCount).toBeGreaterThanOrEqual(2);
      } finally {
        lmInternalCheck.dispose();
      }
      internalAgentRunning = false;
      void internalAgentRunning;
    } finally {
      lm.dispose();
      leaseManager.dispose();
      store.close();
    }
  });

  it('blocks non-forced undoBatch with POST_BATCH_CONFLICT when unsaved dirtySourceIds exist, without entering rolling_back or altering disk, and allows forced undo with forceReload broadcast', async () => {
    const h = await createLeaseHarness();
    try {
      const initialTaskCount = h.store.data.tasks.length;
      const beginRes = await h.leaseManager.beginBatch({
        clientId: 'codex',
        scope: 'write_r2_trusted_snapshot',
        summary: '添加测试任务',
      });
      expect(beginRes.ok).toBe(true);
      const execRes = await h.leaseManager.executeTool({
        toolName: 'task.create',
        args: { title: '批次任务' },
        context: { clientId: 'codex', scope: 'write_r2_trusted_snapshot', batchId: beginRes.batchId },
      });
      expect(execRes.ok).toBe(true);
      const commitRes = await h.leaseManager.commitBatch(beginRes.batchId);
      expect(commitRes.ok).toBe(true);
      const committedTaskCount = h.store.data.tasks.length;
      expect(committedTaskCount).toBe(initialTaskCount + 1);

      const leaseModes: string[] = [];
      const unsubscribe = h.leaseManager.subscribeLeaseState((state) => {
        leaseModes.push(state.mode);
      });

      // 模拟用户在笔记编辑器有尚未保存的手工修改
      h.leaseManager.reportDirtyState({
        isDirty: true,
        dirtySourceIds: ['notes-editor'],
        updatedAt: new Date().toISOString(),
      });

      // 非强制撤销必须拦截为 POST_BATCH_CONFLICT，不进入 rolling_back，不修改数据
      const blockedUndo = await h.leaseManager.undoBatch(beginRes.batchId);
      expect(blockedUndo.ok).toBe(false);
      expect(blockedUndo.conflict).toBe(true);
      expect(blockedUndo.errorCode).toBe('POST_BATCH_CONFLICT');
      expect(blockedUndo.errorMessage).toContain('本地笔记');
      expect(blockedUndo.errorMessage).toContain('尚未保存');
      expect(leaseModes).not.toContain('rolling_back');
      expect(h.store.data.tasks.length).toBe(initialTaskCount + 1);
      unsubscribe();

      // 强制撤销允许覆盖未保存草稿并恢复快照，且广播带 forceNotesReload & forceJournalReload
      h.broadcastAllRefresh.mockClear();
      const forcedUndo = await h.leaseManager.undoBatch(beginRes.batchId, { force: true });
      expect(forcedUndo.ok).toBe(true);
      expect(h.store.data.tasks.length).toBe(initialTaskCount);
      expect(h.broadcastAllRefresh).toHaveBeenCalledWith({
        forceNotesReload: true,
        forceJournalReload: true,
        reason: 'external-undo',
      });

      // 已撤销批次即使仍存在脏标记也不应误报未保存草稿冲突
      const repeatUndo = await h.leaseManager.undoBatch(beginRes.batchId);
      expect(repeatUndo.ok).toBe(false);
      expect(repeatUndo.conflict).not.toBe(true);
      expect(repeatUndo.errorCode).not.toBe('POST_BATCH_CONFLICT');
    } finally {
      h.leaseManager.dispose();
      h.store.close();
    }
  });

  it('R2-5-06: guards dryRun with backup-in-flight and rolling_back checks, tracks readCountActive, and avoids export write probe', async () => {
    const h = await createLeaseHarness();
    let backupInFlight = false;
    let releaseDryRun!: () => void;
    let dryRunStartedResolve!: () => void;
    const dryRunStarted = new Promise<void>((resolve) => {
      dryRunStartedResolve = resolve;
    });
    const dryRunGate = new Promise<void>((resolve) => {
      releaseDryRun = resolve;
    });
    let shouldRejectDryRun = false;

    const executeDryRun = vi.fn(async (req: { toolName: string }) => {
      dryRunStartedResolve();
      await dryRunGate;
      if (shouldRejectDryRun) {
        throw new Error('模拟预演失败');
      }
      return {
        dryRun: true as const,
        toolName: req.toolName,
        riskLevel: 'R1' as const,
        willRequireLease: true,
        affectedCollections: ['tasks'],
        affectedPaths: [],
        summary: '【预演·未落盘】将创建任务',
        diffs: [],
      };
    });

    const lm = createExternalAgentLeaseManager({
      auditStore: h.auditStore,
      snapshotService: h.snapshotService,
      batchUndoManager: h.batchUndoManager,
      focusDeferralTray: h.focusTray,
      executeToolCall: h.executeToolCall,
      executeDryRun,
      getToolMeta: (toolName) => ({ readOnly: toolName === 'tasks.list' }),
      getDBData: () => h.store.data,
      getUserDataDir: () => h.userDataDir,
      assertNoBackupInFlight: () => {
        if (backupInFlight) {
          throw new Error('备份进行中');
        }
      },
      broadcastAllRefresh: h.broadcastAllRefresh,
    });

    try {
      // 1. Backup in flight blocks dryRun before executeDryRun runs
      backupInFlight = true;
      const backupBlockedRes = await lm.executeTool({
        toolName: 'task.create',
        args: { title: 'backup-blocked' },
        context: { clientId: 'codex', scope: 'write_r1', dryRun: true },
      });
      expect(backupBlockedRes.ok).toBe(false);
      expect(backupBlockedRes.errorCode).toBe('LEASE_BUSY');
      expect(executeDryRun).not.toHaveBeenCalled();
      backupInFlight = false;

      // 2. Active dryRun increments readCountActive and blocks rolling_back until drained; rolling_back blocks new dryRun
      const beginRes = await lm.beginBatch({
        clientId: 'codex',
        scope: 'write_r1',
        summary: 'seed batch',
      });
      expect(beginRes.ok).toBe(true);
      await lm.executeTool({
        toolName: 'task.create',
        args: { title: 'seed' },
        context: { clientId: 'codex', scope: 'write_r1', batchId: beginRes.batchId },
      });
      await lm.commitBatch(beginRes.batchId);

      const inFlightDryRun = lm.executeTool({
        toolName: 'task.create',
        args: { title: 'dry-run-inflight' },
        context: { clientId: 'codex', scope: 'write_r1', dryRun: true },
      });
      await dryRunStarted;
      expect(lm.getLeaseState().readCountActive).toBe(1);

      const undoPromise = lm.undoBatch(beginRes.batchId);
      await new Promise((r) => setTimeout(r, 25));
      expect(lm.getLeaseState().mode).toBe('rolling_back');

      const blockedDuringRollback = await lm.executeTool({
        toolName: 'task.create',
        args: { title: 'blocked-by-rollback' },
        context: { clientId: 'codex', scope: 'write_r1', dryRun: true },
      });
      expect(blockedDuringRollback.ok).toBe(false);
      expect(blockedDuringRollback.errorCode).toBe('LEASE_BUSY');
      expect(executeDryRun).toHaveBeenCalledTimes(1);

      releaseDryRun();
      const firstDryRunRes = await inFlightDryRun;
      await undoPromise;
      expect(firstDryRunRes.ok).toBe(true);
      expect(lm.getLeaseState().readCountActive).toBe(0);

      // 3. Rejecting dryRun still restores readCountActive to 0
      shouldRejectDryRun = true;
      const failedDryRun = await lm.executeTool({
        toolName: 'task.create',
        args: { title: 'dry-run-fail' },
        context: { clientId: 'codex', scope: 'write_r1', dryRun: true },
      });
      expect(failedDryRun.ok).toBe(false);
      expect(failedDryRun.errorCode).toBe('DRY_RUN_FAILED');
      expect(lm.getLeaseState().readCountActive).toBe(0);

      // 4. Export dryRun passes checkWritable: false so no temp write probe file is opened in exportPath
      const exportDir = path.join(h.root, 'exports');
      await fs.mkdir(exportDir, { recursive: true });
      h.store.data.settings = {
        ...(h.store.data.settings ?? {}),
        general: {
          ...(h.store.data.settings?.general ?? {}),
          exportPath: exportDir,
        },
      } as DBData['settings'];
      const openSpy = vi.spyOn(fs, 'open');
      try {
        const exportDryRun = await lm.executeTool({
          toolName: 'summary.export_image',
          args: { template: 'daily', date: '2026-12-20' },
          context: { clientId: 'codex', scope: 'read', allowExport: true, dryRun: true },
        });
        expect(exportDryRun.ok).toBe(true);
        expect(exportDryRun.dryRunSummary?.affectedPaths[0]?.startsWith(exportDir)).toBe(true);
        expect(openSpy.mock.calls.some(([target]) => String(target).startsWith(exportDir))).toBe(false);
      } finally {
        openSpy.mockRestore();
      }
    } finally {
      lm.dispose();
      h.leaseManager.dispose();
      h.store.close();
    }
  });
});
