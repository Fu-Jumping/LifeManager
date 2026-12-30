// @vitest-environment node
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import type { DBData } from '../../src/types';

const ipcHandlers = new Map<string, (...args: unknown[]) => unknown>();
const browserWindowInstances: BrowserWindowMock[] = [];
let currentUserDataDir = '';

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

const ipcMainMock = {
  handle: vi.fn((channel: string, handler: (...args: unknown[]) => unknown) => {
    ipcHandlers.set(channel, handler);
  }),
  removeHandler: vi.fn((channel: string) => {
    ipcHandlers.delete(channel);
  }),
};

const appMock = {
  getPath: vi.fn((name: string) => {
    if (name === 'documents') {
      return path.join(currentUserDataDir, 'Documents');
    }
    return currentUserDataDir;
  }),
  getVersion: vi.fn(() => '2.3.0-test'),
};

vi.mock('electron', () => ({
  app: appMock,
  BrowserWindow: BrowserWindowMock,
  ipcMain: ipcMainMock,
  shell: {
    openPath: vi.fn(),
    showItemInFolder: vi.fn(),
    trashItem: vi.fn(),
  },
  dialog: {
    showSaveDialog: vi.fn(),
  },
  safeStorage: {
    isEncryptionAvailable: vi.fn(() => false),
    encryptString: vi.fn((value: string) => Buffer.from(value, 'utf8')),
    decryptString: vi.fn((buf: Buffer) => buf.toString('utf8')),
  },
}));

const tempDirs: string[] = [];

const makeTempDir = (prefix: string): string => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
};

const sendHttpJson = (options: {
  port: number;
  method: 'GET' | 'POST';
  path: string;
  headers?: Record<string, string>;
  body?: unknown;
}): Promise<{ statusCode: number; body: Record<string, unknown> }> =>
  new Promise((resolve, reject) => {
    const rawBody = options.body !== undefined ? JSON.stringify(options.body) : '';
    const req = http.request(
      {
        host: '127.0.0.1',
        port: options.port,
        method: options.method,
        path: options.path,
        headers: {
          Host: `127.0.0.1:${options.port}`,
          ...(rawBody
            ? {
                'Content-Type': 'application/json',
                'Content-Length': Buffer.byteLength(rawBody),
              }
            : {}),
          ...options.headers,
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let parsed: Record<string, unknown> = {};
          try {
            parsed = text ? (JSON.parse(text) as Record<string, unknown>) : {};
          } catch {
            parsed = { raw: text };
          }
          resolve({ statusCode: res.statusCode ?? 0, body: parsed });
        });
      },
    );
    req.on('error', reject);
    if (rawBody) {
      req.write(rawBody);
    }
    req.end();
  });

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
    const dbMod = await import('../db');
    dbMod.setExternalWriteLeaseGuard(null);
    const sqlite = dbMod.getMainSqliteDatabase();
    if (sqlite && sqlite.open) {
      sqlite.close();
    }
  } catch {
    // ignore cleanup error
  }
  try {
    const agentIpcMod = await import('../ai/agentIpc');
    agentIpcMod.setExternalWriteLeaseGuard(null);
    agentIpcMod.setActiveExternalBatchChecker(null);
  } catch {
    // ignore cleanup error
  }
  try {
    const { resetIpcSenderRegistryForTests } = await import('../ipcSenderGuard');
    resetIpcSenderRegistryForTests();
  } catch {
    // ignore cleanup error
  }
  vi.restoreAllMocks();
  vi.resetModules();
  ipcHandlers.clear();
  browserWindowInstances.length = 0;
  currentUserDataDir = '';
});

describe('AI-03 & AI-09 & XV-01: real production wiring of setupAIAgent + leaseManager + mutateMainDB + bridgeServer', () => {
  const bootstrapRealWiring = async (options?: {
    focusStatus?: () => 'idle' | 'running' | 'paused';
    focusLockAllowed?: () => { allowed: boolean; reason?: string; mode?: string };
    focusDeferralPolicy?: () => 'auto' | 'prompt' | 'confirm';
  }) => {
    currentUserDataDir = makeTempDir('lm-ext-real-wiring-');
    const notesRoot = path.join(currentUserDataDir, 'Notes');
    const journalRoot = path.join(currentUserDataDir, 'Journals');
    fs.mkdirSync(notesRoot, { recursive: true });
    fs.mkdirSync(journalRoot, { recursive: true });

    const mainWin = new BrowserWindowMock();

    const dbMod = await import('../db');
    await dbMod.setupDB();

    const { setupAIAgent, setExternalWriteLeaseGuard: setAgentLeaseGuard } = await import('../ai/agentIpc');
    const { createExternalAuditStore } = await import('./auditStore');
    const { createExternalSnapshotService } = await import('./snapshotService');
    const { createBatchUndoManager } = await import('./batchUndoManager');
    const { createFocusDeferralTray } = await import('./focusDeferralTray');
    const { createExternalAgentLeaseManager } = await import('./leaseManager');
    const { createAgentMemoryRepository } = await import('../storage/agentMemoryRepository');
    const { getSharedFtsIndexRepository } = await import('../storage/ftsIndexRepository');

    let leaseManager: ReturnType<typeof createExternalAgentLeaseManager> | null = null;
    const broadcastAllRefreshSpy = vi.fn(async () => {
      dbMod.broadcastAllDBCollections(null);
    });

    // Real production wiring: setupAIAgent initialized BEFORE setupExternalAgentRuntime,
    // referencing leaseManager via lazy closure just like electron/main.ts buildAIAgentService.
    const agentService = setupAIAgent({
      getNotesRoot: () => notesRoot,
      isActiveExternalBatch: (batchId) => leaseManager?.isActiveExternalBatch(batchId) === true,
    });

    const auditStore = createExternalAuditStore({
      getUserDataDir: () => currentUserDataDir,
    });

    const getLiveFtsRepo = () => {
      const sqlite = dbMod.getMainSqliteDatabase();
      return sqlite && sqlite.open ? getSharedFtsIndexRepository(sqlite) : null;
    };

    const snapshotService = createExternalSnapshotService({
      getUserDataDir: () => currentUserDataDir,
      getSqliteDatabase: dbMod.getMainSqliteDatabase,
      getDBData: () => dbMod.getMainDB().data,
      setDBData: async (next) => {
        await dbMod.runWithMainDBWriteLock(async () => {
          await dbMod.replaceAllDBData(dbMod.getMainDB(), next);
          dbMod.broadcastAllDBCollections(null);
        });
      },
      withDBLock: dbMod.runWithMainDBWriteLock,
      swapMainSqliteFile: dbMod.swapMainSqliteFile,
      getNotesRoot: () => notesRoot,
      getJournalRoot: () => journalRoot,
      getFtsRepo: getLiveFtsRepo,
    });

    const mutateMainDBForExternalBridge: typeof dbMod.mutateMainDB = (mutator) =>
      dbMod.mutateMainDB(mutator, {
        channel: 'external-bridge:mutate-db',
        bypassExternalWriteLeaseGuard: true,
      });

    const batchUndoManager = createBatchUndoManager({
      auditStore,
      snapshotService,
      mutateDB: mutateMainDBForExternalBridge,
      getDBData: () => dbMod.getMainDB().data,
      getNotesRoot: () => notesRoot,
      getJournalRoot: () => journalRoot,
      getSqliteDatabase: dbMod.getMainSqliteDatabase,
      getFtsRepo: getLiveFtsRepo,
    });

    const focusDeferralTray = createFocusDeferralTray({
      persistFocusSession: async () => undefined,
      persistPath: path.join(currentUserDataDir, 'focus-deferral-tray.json'),
    });

    leaseManager = createExternalAgentLeaseManager({
      auditStore,
      snapshotService,
      batchUndoManager,
      focusDeferralTray,
      // Real ToolBus execution — NO mock of executeToolCall!
      executeToolCall: (call, ctx) => agentService.getToolBus().executeToolCall(call, ctx),
      getToolMeta: (toolName) => {
        const tool = agentService.getToolBus().getTool(toolName);
        if (!tool) return undefined;
        return {
          readOnly: tool.readOnly || tool.riskTier === 'read',
          riskTier: tool.riskTier,
          internalOnly: tool.internalOnly === true,
        };
      },
      mutateDB: mutateMainDBForExternalBridge,
      getDBData: () => dbMod.getMainDB().data,
      getJournalRoot: () => journalRoot,
      getSqliteDatabase: dbMod.getMainSqliteDatabase,
      getFtsRepo: getLiveFtsRepo,
      getFocusSnapshot: () => ({ status: options?.focusStatus?.() ?? 'idle' }),
      checkFocusLockGate: options?.focusLockAllowed,
      getFocusDeferralPolicy: options?.focusDeferralPolicy,
      hasActiveInternalAgentRun: () => agentService.hasActiveRun(),
      broadcastAllRefresh: broadcastAllRefreshSpy,
    });

    const humanEditGuard = (channel: string) => {
      leaseManager!.assertCanHumanEdit(channel);
    };
    dbMod.setExternalWriteLeaseGuard(humanEditGuard);
    setAgentLeaseGuard(humanEditGuard);

    return {
      dbMod,
      mainWin,
      agentService,
      leaseManager,
      broadcastAllRefreshSpy,
      getMemoryRepo: () => createAgentMemoryRepository(dbMod.getMainSqliteDatabase()!),
    };
  };

  it('AI-03 & XV-01: executes real DB write tools and memory write tools through external lease without self-locking and broadcasts full refresh on commit', async () => {
    const env = await bootstrapRealWiring();
    try {
      // 1. Single-step auto-batch: task.create
      const taskRes = await env.leaseManager.executeTool({
        toolName: 'task.create',
        args: { title: '外部AI真实接线测试任务', planDate: '2026-12-25' },
        context: {
          clientId: 'codex',
          scope: 'write_r2_trusted_snapshot',
          nowIso: '2026-12-25T10:00:00.000Z',
        },
      });
      expect(taskRes.ok, `task.create failed: ${taskRes.errorCode} ${taskRes.errorMessage}`).toBe(true);
      expect(env.dbMod.getMainDB().data.tasks.some((t) => t.title === '外部AI真实接线测试任务')).toBe(true);
      expect(env.broadcastAllRefreshSpy).toHaveBeenCalledTimes(1);
      expect(env.mainWin.webContents.send).toHaveBeenCalledWith('db:updated', {
        key: 'all',
        value: null,
      });

      // 2. Explicit batch: journal.appendDailySummary + memory.save_fact + memory.consolidate
      const begin = await env.leaseManager.beginBatch({
        clientId: 'claude',
        scope: 'write_r2_trusted_snapshot',
        summary: '补写日记与长期记忆',
      });
      expect(begin.ok).toBe(true);
      expect(env.leaseManager.isActiveExternalBatch(begin.batchId)).toBe(true);
      expect(env.leaseManager.isActiveExternalBatch('forged-batch-id')).toBe(false);
      expect(env.leaseManager.isActiveExternalBatch(undefined)).toBe(false);

      // While batch is active, human/direct DB write without bypass MUST still be blocked!
      await expect(
        env.dbMod.mutateMainDB((draft: DBData) => {
          draft.tasks.push({
            id: 'human-blocked',
            title: '观战期间人工写',
            status: 'todo',
            isDailyPlan: false,
            timeSpent: 0,
            createdAt: '2026-12-25T10:01:00.000Z',
            updatedAt: '2026-12-25T10:01:00.000Z',
          });
          return { changedKeys: ['tasks'], result: true };
        }),
      ).rejects.toThrow(/只读观战模式/);

      // Direct tool bus call with forged externalBatchId MUST still fail (cannot bypass guard)
      const forgedTaskRes = await env.agentService.getToolBus().executeToolCall(
        { id: 'forged-task', name: 'task.create', args: { title: '伪造批次写' } },
        {
          runId: 'forged-run',
          sessionId: 'external:forged',
          nowIso: '2026-12-25T10:02:00.000Z',
          userInput: 'forged',
          bypassHitlWithSnapshot: true,
          externalClientId: 'forged',
          externalBatchId: 'wrong-batch-id',
        },
      );
      expect(forgedTaskRes).toMatchObject({
        kind: 'blocked',
        message: expect.stringMatching(/只读观战模式/),
      });
      expect(env.dbMod.getMainDB().data.tasks.some((t) => t.title === '伪造批次写')).toBe(false);

      const forgedMemRes = await env.agentService.getToolBus().executeToolCall(
        {
          id: 'forged-mem',
          name: 'memory.save_fact',
          args: { domain: 'study', title: '伪造记忆', content: '每天晚上九点复盘算法错题' },
        },
        {
          runId: 'forged-run-mem',
          sessionId: 'external:forged',
          nowIso: '2026-12-25T10:02:30.000Z',
          userInput: 'forged-mem',
          bypassHitlWithSnapshot: true,
          externalClientId: 'forged',
          externalBatchId: 'wrong-batch-id',
        },
      );
      expect(forgedMemRes).toMatchObject({
        kind: 'blocked',
        code: 'permission_denied',
      });

      // Legitimate external batch writes succeed end-to-end
      const journalRes = await env.leaseManager.executeTool({
        toolName: 'journal.appendDailySummary',
        args: { date: '2026-12-25', appendText: '外部 AI 真实写入的当日总结。' },
        context: {
          clientId: 'claude',
          scope: 'write_r2_trusted_snapshot',
          batchId: begin.batchId,
          nowIso: '2026-12-25T10:03:00.000Z',
        },
      });
      expect(journalRes.ok, `journal.appendDailySummary failed: ${journalRes.errorMessage}`).toBe(true);

      const memSaveRes = await env.leaseManager.executeTool({
        toolName: 'memory.save_fact',
        args: {
          domain: 'study',
          title: '晚间复习习惯',
          content: '每周五晚上 20:00 固定整理本周错题本。',
        },
        context: {
          clientId: 'claude',
          scope: 'write_r2_trusted_snapshot',
          batchId: begin.batchId,
          nowIso: '2026-12-25T10:04:00.000Z',
        },
      });
      expect(memSaveRes.ok, `memory.save_fact failed: ${memSaveRes.errorMessage}`).toBe(true);

      const memConsolidateRes = await env.leaseManager.executeTool({
        toolName: 'memory.consolidate',
        args: { lookbackDays: 7 },
        context: {
          clientId: 'claude',
          scope: 'write_r2_trusted_snapshot',
          batchId: begin.batchId,
          nowIso: '2026-12-25T10:05:00.000Z',
        },
      });
      expect(memConsolidateRes.ok, `memory.consolidate failed: ${memConsolidateRes.errorMessage}`).toBe(true);

      env.broadcastAllRefreshSpy.mockClear();
      env.mainWin.webContents.send.mockClear();
      const commitRes = await env.leaseManager.commitBatch(begin.batchId, { clientId: 'claude' });
      expect(commitRes.ok).toBe(true);
      expect(env.leaseManager.isActiveExternalBatch(begin.batchId)).toBe(false);
      expect(env.broadcastAllRefreshSpy).toHaveBeenCalledTimes(1);
      expect(env.mainWin.webContents.send).toHaveBeenCalledWith('db:updated', {
        key: 'all',
        value: null,
      });

      expect(env.dbMod.getMainDB().data.journals['2026-12-25']?.lifeLog).toContain('外部 AI 真实写入的当日总结');
      const memories = env.getMemoryRepo().searchMemories({ query: '错题本', limit: 10 });
      expect(memories.some((m) => m.title === '晚间复习习惯')).toBe(true);
    } finally {
      env.leaseManager.dispose();
    }
  });

  it('AI-09: blocks external writes with FOCUS_LOCK_ACTIVE under strict offscreen lock and honors configurable confirm focusDeferralPolicy', async () => {
    let focusStatus: 'idle' | 'running' | 'paused' = 'running';
    let lockAllowed = false;
    let policy: 'auto' | 'prompt' | 'confirm' = 'confirm';

    const env = await bootstrapRealWiring({
      focusStatus: () => focusStatus,
      focusLockAllowed: () =>
        lockAllowed
          ? { allowed: true }
          : { allowed: false, mode: 'offscreen', reason: '严格离屏专注锁屏中，暂停外部写入' },
      focusDeferralPolicy: () => policy,
    });

    try {
      // 1. Strict offscreen focus lock blocks both beginBatch and auto-batch executeTool
      const blockedBegin = await env.leaseManager.beginBatch({
        clientId: 'codex',
        scope: 'write_r2_trusted_snapshot',
        summary: '锁屏期尝试写入',
      });
      expect(blockedBegin).toMatchObject({
        ok: false,
        errorCode: 'FOCUS_LOCK_ACTIVE',
        errorMessage: expect.stringContaining('严格离屏专注锁屏'),
      });

      const blockedExec = await env.leaseManager.executeTool({
        toolName: 'task.create',
        args: { title: '锁屏期不应落库的任务' },
        context: {
          clientId: 'codex',
          scope: 'write_r2_trusted_snapshot',
          nowIso: '2026-12-25T11:00:00.000Z',
        },
      });
      expect(blockedExec).toMatchObject({
        ok: false,
        errorCode: 'FOCUS_LOCK_ACTIVE',
      });
      expect(env.dbMod.getMainDB().data.tasks.some((t) => t.title === '锁屏期不应落库的任务')).toBe(false);

      // 2. When offscreen lock is lifted, configurable 'confirm' focusDeferralPolicy defers external writes during active focus
      lockAllowed = true;
      const deferredBegin = await env.leaseManager.beginBatch({
        clientId: 'codex',
        scope: 'write_r2_trusted_snapshot',
        summary: '专注期确认延后写入',
      });
      expect(deferredBegin).toMatchObject({
        ok: false,
        errorCode: 'DEFERRED_FOCUS_CONFIRMATION_REQUIRED',
      });
      expect(env.leaseManager.getLeaseState().mode).toBe('deferred_focus_active');
      await env.leaseManager.rejectDeferredWrite();

      // 3. Switching policy dynamically to 'auto' permits write lease without restart
      policy = 'auto';
      focusStatus = 'running';
      const autoExec = await env.leaseManager.executeTool({
        toolName: 'task.create',
        args: { title: '动态切换auto策略写入成功' },
        context: {
          clientId: 'codex',
          scope: 'write_r2_trusted_snapshot',
          nowIso: '2026-12-25T11:05:00.000Z',
        },
      });
      expect(autoExec.ok).toBe(true);
      expect(env.dbMod.getMainDB().data.tasks.some((t) => t.title === '动态切换auto策略写入成功')).toBe(true);
    } finally {
      env.leaseManager.dispose();
    }
  });

  it('AI-09: bridgeServer rejects dynamic internalOnly tools at HTTP boundary with 403 TOOL_FORBIDDEN and maps FOCUS_LOCK_ACTIVE to 409', async () => {
    const userDataDir = makeTempDir('lm-ext-bridge-ai09-');
    const { createBridgeAuthManager } = await import('./bridgeAuth');
    const { createExternalBridgeServer } = await import('./bridgeServer');

    const authManager = createBridgeAuthManager();
    const { token } = authManager.issueClientToken('codex', {
      scope: 'write_r2_trusted_snapshot',
    });

    const executeToolSpy = vi.fn(async (req: { toolName: string }) => ({
      ok: false,
      toolName: req.toolName,
      riskLevel: 'R1' as const,
      undoAvailable: false,
      errorCode: 'FOCUS_LOCK_ACTIVE',
      errorMessage: '严格专注锁定中',
    }));

    const server = createExternalBridgeServer({
      userDataDir,
      authManager,
      isInternalOnlyTool: (toolName) => toolName === 'internal.dynamic_meta_tool',
      executor: {
        executeTool: executeToolSpy as never,
        beginBatch: vi.fn() as never,
        commitBatch: vi.fn() as never,
        undoBatch: vi.fn() as never,
        getStatus: vi.fn() as never,
        getLeaseState: vi.fn() as never,
      },
    });

    const started = await server.start();
    try {
      // Dynamic internalOnly tool (not in static INTERNAL_ONLY_TOOL_NAMES) must be blocked before hitting executor
      const blockedDynamic = await sendHttpJson({
        port: started.port,
        method: 'POST',
        path: '/v1/tools/call',
        headers: {
          Authorization: `Bearer ${token}`,
          'X-LM-Client-Id': 'codex',
        },
        body: {
          toolName: 'internal.dynamic_meta_tool',
          args: {},
        },
      });
      expect(blockedDynamic.statusCode).toBe(403);
      expect(blockedDynamic.body).toMatchObject({
        ok: false,
        errorCode: 'TOOL_FORBIDDEN',
      });
      expect(executeToolSpy).not.toHaveBeenCalled();

      // FOCUS_LOCK_ACTIVE from executor maps cleanly to HTTP 409
      const lockRes = await sendHttpJson({
        port: started.port,
        method: 'POST',
        path: '/v1/tools/call',
        headers: {
          Authorization: `Bearer ${token}`,
          'X-LM-Client-Id': 'codex',
        },
        body: {
          toolName: 'task.create',
          args: { title: 'x' },
        },
      });
      expect(lockRes.statusCode).toBe(409);
      expect(lockRes.body).toMatchObject({
        ok: false,
        errorCode: 'FOCUS_LOCK_ACTIVE',
      });
    } finally {
      await server.stop();
    }
  });

  it('RW-03 / LU-15: external focus.stop writes directly into active batch with real receipt/undoToken and reverts on abort while passive stop stays deferred', async () => {
    currentUserDataDir = makeTempDir('lm-ext-rw03-');
    const notesRoot = path.join(currentUserDataDir, 'Notes');
    const journalRoot = path.join(currentUserDataDir, 'Journals');
    fs.mkdirSync(notesRoot, { recursive: true });
    fs.mkdirSync(journalRoot, { recursive: true });
    new BrowserWindowMock();

    const dbMod = await import('../db');
    await dbMod.setupDB();

    const { setupAIAgent, setExternalWriteLeaseGuard: setAgentLeaseGuard } = await import('../ai/agentIpc');
    const { createFocusSessionRuntime } = await import('../focusSessionRuntime');
    const { createMainProcessFocusSessionCommands } = await import('../focusSessionCommandAdapter');
    const { createExternalAuditStore } = await import('./auditStore');
    const { createExternalSnapshotService } = await import('./snapshotService');
    const { createBatchUndoManager } = await import('./batchUndoManager');
    const { createFocusDeferralTray } = await import('./focusDeferralTray');
    const { createExternalAgentLeaseManager } = await import('./leaseManager');
    const { getSharedFtsIndexRepository } = await import('../storage/ftsIndexRepository');

    let leaseManager: ReturnType<typeof createExternalAgentLeaseManager> | null = null;
    const focusDeferralTray = createFocusDeferralTray({
      persistFocusSession: async () => undefined,
      persistPath: path.join(currentUserDataDir, 'focus-deferral-tray.json'),
    });

    const focusCommands = createMainProcessFocusSessionCommands({
      deferFocusPersistence: () => leaseManager?.isWriteLeaseActive() ?? false,
      onDeferFocusSession: async (log) => {
        focusDeferralTray.enqueueFocusCompletion(log, log.tag || '专注完成');
      },
    });
    const directExternalBatchFocusCommands = createMainProcessFocusSessionCommands({
      bypassExternalWriteLeaseGuard: true,
    });

    let fakeNowMs = Date.parse('2026-12-25T12:00:00.000Z');
    const focusRuntime = createFocusSessionRuntime({
      addFocusSession: async (log, writeOptions) => {
        if (
          writeOptions?.externalBatchId
          && leaseManager?.isActiveExternalBatch(writeOptions.externalBatchId)
        ) {
          return directExternalBatchFocusCommands.addFocusSession(log, writeOptions);
        }
        return focusCommands.addFocusSession(log, writeOptions);
      },
      now: () => fakeNowMs,
      monotonicNow: () => fakeNowMs,
      setInterval: (() => 0) as unknown as typeof setInterval,
      clearInterval: (() => undefined) as unknown as typeof clearInterval,
    });

    const agentService = setupAIAgent({
      getNotesRoot: () => notesRoot,
      focusRuntime,
      getLiveFocusSnapshot: () => focusRuntime.getSnapshot(),
      isActiveExternalBatch: (batchId) => leaseManager?.isActiveExternalBatch(batchId) === true,
    });

    const auditStore = createExternalAuditStore({ getUserDataDir: () => currentUserDataDir });
    const getLiveFtsRepo = () => {
      const sqlite = dbMod.getMainSqliteDatabase();
      return sqlite && sqlite.open ? getSharedFtsIndexRepository(sqlite) : null;
    };
    const snapshotService = createExternalSnapshotService({
      getUserDataDir: () => currentUserDataDir,
      getSqliteDatabase: dbMod.getMainSqliteDatabase,
      getDBData: () => dbMod.getMainDB().data,
      setDBData: async (next) => {
        await dbMod.runWithMainDBWriteLock(async () => {
          await dbMod.replaceAllDBData(dbMod.getMainDB(), next);
        });
      },
      withDBLock: dbMod.runWithMainDBWriteLock,
      swapMainSqliteFile: dbMod.swapMainSqliteFile,
      getNotesRoot: () => notesRoot,
      getJournalRoot: () => journalRoot,
      getFtsRepo: getLiveFtsRepo,
    });
    const mutateMainDBForExternalBridge: typeof dbMod.mutateMainDB = (mutator) =>
      dbMod.mutateMainDB(mutator, {
        channel: 'external-bridge:mutate-db',
        bypassExternalWriteLeaseGuard: true,
      });
    const batchUndoManager = createBatchUndoManager({
      auditStore,
      snapshotService,
      mutateDB: mutateMainDBForExternalBridge,
      getDBData: () => dbMod.getMainDB().data,
      getNotesRoot: () => notesRoot,
      getJournalRoot: () => journalRoot,
      getSqliteDatabase: dbMod.getMainSqliteDatabase,
      getFtsRepo: getLiveFtsRepo,
    });
    leaseManager = createExternalAgentLeaseManager({
      auditStore,
      snapshotService,
      batchUndoManager,
      focusDeferralTray,
      executeToolCall: (call, ctx) => agentService.getToolBus().executeToolCall(call, ctx),
      getToolMeta: (toolName) => {
        const tool = agentService.getToolBus().getTool(toolName);
        if (!tool) return undefined;
        return {
          readOnly: tool.readOnly || tool.riskTier === 'read',
          riskTier: tool.riskTier,
          internalOnly: tool.internalOnly === true,
        };
      },
      mutateDB: mutateMainDBForExternalBridge,
      getDBData: () => dbMod.getMainDB().data,
      getJournalRoot: () => journalRoot,
      getSqliteDatabase: dbMod.getMainSqliteDatabase,
      getFtsRepo: getLiveFtsRepo,
      getFocusSnapshot: () => ({ status: focusRuntime.getSnapshot().status }),
      getFocusDeferralPolicy: () => 'auto',
      hasActiveInternalAgentRun: () => agentService.hasActiveRun(),
    });
    const humanEditGuard = (channel: string) => {
      leaseManager!.assertCanHumanEdit(channel);
    };
    dbMod.setExternalWriteLeaseGuard(humanEditGuard);
    setAgentLeaseGuard(humanEditGuard);

    try {
      // 1. Start a 10-minute focus session and stop via active external batch -> writes directly, no deferral, real undoToken
      await focusRuntime.start({
        mode: 'custom',
        customMinutes: 25,
        initialTimeSeconds: 1500,
        selection: { type: 'custom', label: '外部批次直写专注' },
        soundsEnabled: false,
      });
      fakeNowMs += 10 * 60_000;

      const begin = await leaseManager.beginBatch({
        clientId: 'codex',
        scope: 'write_r2_trusted_snapshot',
        summary: '结束专注并记录',
      });
      expect(begin.ok).toBe(true);

      const stopRes = await leaseManager.executeTool({
        toolName: 'focus.stop',
        args: { save: true, completed: false },
        context: {
          clientId: 'codex',
          scope: 'write_r2_trusted_snapshot',
          batchId: begin.batchId,
          nowIso: new Date(fakeNowMs).toISOString(),
        },
      });
      expect(stopRes.ok, `focus.stop failed: ${stopRes.errorMessage}`).toBe(true);
      expect(focusDeferralTray.getPendingCount()).toBe(0);
      expect(dbMod.getMainDB().data.focusLogs).toHaveLength(1);
      expect(stopRes.undoToken).toBeTruthy();
      expect(stopRes.outcome).toMatchObject({
        kind: 'ok',
        data: { saved: true, persistedDurationMinutes: 10 },
        mutatedCollections: expect.arrayContaining(['focusLogs']),
      });

      // Abort rolls back the focus log created inside the batch
      const abortRes = await leaseManager.forceAbortAndRestore('测试回滚');
      expect(abortRes.ok).toBe(true);
      expect(dbMod.getMainDB().data.focusLogs).toHaveLength(0);

      // 2. Unrelated passive stop during another active batch stays deferred in tray
      await focusRuntime.start({
        mode: 'custom',
        customMinutes: 25,
        initialTimeSeconds: 1500,
        selection: { type: 'custom', label: '人工停止应延后' },
        soundsEnabled: false,
      });
      fakeNowMs += 5 * 60_000;

      const begin2 = await leaseManager.beginBatch({
        clientId: 'codex',
        scope: 'write_r2_trusted_snapshot',
        summary: '独立批处理',
      });
      expect(begin2.ok).toBe(true);

      await focusRuntime.stop({ save: true, completed: false });
      expect(focusDeferralTray.getPendingCount()).toBe(1);
      expect(dbMod.getMainDB().data.focusLogs).toHaveLength(0);

      await leaseManager.forceAbortAndRestore('清理批次2');
    } finally {
      focusRuntime.dispose();
      leaseManager.dispose();
    }
  });
});
