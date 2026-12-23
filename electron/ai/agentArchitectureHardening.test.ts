// @vitest-environment node
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DBData } from '../../src/types';
import { ensureSchema } from '../storage/schema';
import { createAgentPendingRunRepository } from '../storage/agentPendingRunRepository';
import { createAgentMemoryRepository } from '../storage/agentMemoryRepository';
import { hasForbiddenIdentityArgModification } from './agent/checkpointState';
import {
  detectUnverifiedWriteClaim,
  hasExplicitWriteRequest,
  isReadOnlyVerificationQuery,
} from './agent/responseGuards';
import { compactConversationHistory } from './agent/contextHygiene';
import { ResponsesSseAccumulator } from './providers/structuredOutput';
import { resolveScheduledCoursesForDate } from './tools/sharedCourseSchedule';
import { assertRealRelativePathSafe } from './tools/notes/notesSecurity';
import { createMemoryTools } from './tools/memoryTools';
import { createFocusControlTools } from './tools/focusControlTools';
import { createFocusSessionRuntime } from '../focusSessionRuntime';
import { createAgentToolRegistry } from './tools/toolRegistry';
import { classifyExternalRisk } from '../external/riskEngine';
import { createMcpHttpHandler } from '../external/mcpServer';
import { createExternalAuditStore } from '../external/auditStore';
import { createBatchUndoManager } from '../external/batchUndoManager';
import { createExternalSnapshotService } from '../external/snapshotService';
import { createExternalAgentLeaseManager } from '../external/leaseManager';
import { createFocusDeferralTray } from '../external/focusDeferralTray';
import { runDryRunPreview } from '../external/dryRunPlanner';
import { SqliteStore } from '../storage/sqliteStore';
import { normalizeStoredDBSnapshot } from '../db';
import type { ExternalBridgeExecutor } from '../external/bridgeContract';

const tempDirs: string[] = [];

const makeTempDir = async (prefix: string): Promise<string> => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
};

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      await fs.rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
  }
});

describe('Agent Architecture Hardening Regressions (Phases 1–3)', () => {
  it('CAS compareAndUpdatePendingRun rejects stale refreshPending overwriting a newer checkpoint', () => {
    const db = new Database(':memory:');
    try {
      ensureSchema(db);
      const repo = createAgentPendingRunRepository(db);
      repo.savePendingRun({
        runId: 'run-cas-1',
        sessionId: 'sess-1',
        assistantMessageId: 'msg-1',
        status: 'awaiting_approval',
        stateJson: JSON.stringify({ step: 1 }),
        pendingActionsJson: JSON.stringify([]),
        expiresAt: '2026-12-31T00:00:00.000Z',
        createdAt: '2026-12-20T10:00:00.000Z',
        updatedAt: '2026-12-20T10:00:00.000Z',
      });

      // Concurrent update advances checkpoint updatedAt
      const okUpdate = repo.compareAndUpdatePendingRun(
        {
          runId: 'run-cas-1',
          stateJson: JSON.stringify({ step: 2 }),
          pendingActionsJson: JSON.stringify([]),
          updatedAt: '2026-12-20T10:05:00.000Z',
        },
        '2026-12-20T10:00:00.000Z',
      );
      expect(okUpdate.transitioned).toBe(true);

      // Stale refresh with old expectedUpdatedAt must fail CAS and NOT overwrite step 2
      const staleUpdate = repo.compareAndUpdatePendingRun(
        {
          runId: 'run-cas-1',
          stateJson: JSON.stringify({ step: 1, stale: true }),
          pendingActionsJson: JSON.stringify([]),
          updatedAt: '2026-12-20T10:06:00.000Z',
        },
        '2026-12-20T10:00:00.000Z',
      );
      expect(staleUpdate.transitioned).toBe(false);
      expect(JSON.parse(repo.getPendingRun('run-cas-1')!.stateJson)).toEqual({ step: 2 });
    } finally {
      db.close();
    }
  });

  it('locks weekStart/startDate/endDate and nested batch target arrays in hasForbiddenIdentityArgModification', () => {
    expect(
      hasForbiddenIdentityArgModification(
        {
          toolCallId: 'tc-1',
          toolName: 'weeklyReview.replace',
          riskTier: 'tier_b',
          label: '替换周回顾',
          summary: '替换周回顾',
          args: { weekStart: '2026-12-14', content: 'A' },
          expectedVersions: [],
        },
        { weekStart: '2026-12-21', content: 'A' },
      ),
    ).toBe(true);
    expect(
      hasForbiddenIdentityArgModification(
        {
          toolCallId: 'tc-2',
          toolName: 'tasks.batch_update',
          riskTier: 'tier_b',
          label: '批量更新',
          summary: '批量更新',
          args: { updates: [{ taskId: 't-1', changes: { title: 'A' } }] },
          expectedVersions: [],
        },
        { updates: [{ taskId: 't-2', changes: { title: 'A' } }] },
      ),
    ).toBe(true);
    expect(
      hasForbiddenIdentityArgModification(
        {
          toolCallId: 'tc-3',
          toolName: 'tasks.batch_update',
          riskTier: 'tier_b',
          label: '批量更新',
          summary: '批量更新',
          args: { updates: [{ taskId: 't-1', changes: { title: 'A' } }] },
          expectedVersions: [],
        },
        { updates: [{ taskId: 't-1', changes: { title: 'B' } }] },
      ),
    ).toBe(false);
  });

  it('does not misclassify retrospective approval/rejection or read-only verification queries as explicit write requests (P2/P8)', () => {
    expect(isReadOnlyVerificationQuery('帮我核对一下刚才那两条任务现在实际是什么状态')).toBe(true);
    expect(hasExplicitWriteRequest('帮我核对一下刚才那两条任务现在实际是什么状态')).toBe(false);
    expect(
      hasExplicitWriteRequest('我刚刚只同意了把论文初稿移到周四，另一条取消了，帮我确认下现在课表和待办对不对？'),
    ).toBe(false);
    expect(hasExplicitWriteRequest('帮我新建一个明天上午的复盘任务')).toBe(true);
    // W03 live catch: present-tense "先把这 22 块补到中午那碗牛肉面上" must be flagged as unverified write claim
    expect(detectUnverifiedWriteClaim('先把这 22 块补到中午那碗牛肉面上。')).toBe(true);
    expect(detectUnverifiedWriteClaim('要不要我先帮你把这 22 块补到中午那碗牛肉面上？')).toBe(false);
    // S08 live catch: Chinese-numeral / explicit-clock sleep report + "记下来了 / 我这边帮你把睡眠记上"
    expect(hasExplicitWriteRequest('昨晚两点多睡的今早九点半醒，大概02:15到09:30吧')).toBe(true);
    expect(detectUnverifiedWriteClaim('记下来了：昨晚 02:15 入睡，今早 09:30 醒。')).toBe(true);
    expect(detectUnverifiedWriteClaim('我这边帮你把睡眠记上。')).toBe(true);
    expect(detectUnverifiedWriteClaim('我这边还没帮你把睡眠记上。')).toBe(false);
  });

  it('preserves action ledger block across repeated context compactions', () => {
    const firstTurnHistory = [
      { role: 'user' as const, content: '帮我新建任务A' },
      {
        role: 'assistant' as const,
        content: '',
        toolCalls: [{ id: 'tc-a', name: 'task.create', argumentsJson: JSON.stringify({ title: '任务A' }) }],
      },
      { role: 'tool' as const, toolCallId: 'tc-a', toolName: 'task.create', content: '已创建任务A' },
      { role: 'assistant' as const, content: '好的，已经帮你创建了任务A' },
      ...Array.from({ length: 18 }, (_, i) => ({
        role: (i % 2 === 0 ? 'user' : 'assistant') as 'user' | 'assistant',
        content: `长上下文填充内容第${i}轮：${'补充细节'.repeat(80)}`,
      })),
    ];

    const compacted1 = compactConversationHistory(firstTurnHistory, {
      maxTokens: 600,
      keepRecentCount: 4,
    });
    const combined1 = compacted1.messages.map((m) => m.content).join('\n');
    expect(combined1).toContain('【已执行或待确认动作】');
    expect(combined1).toContain('task.create');

    // Second compaction cycle with even more messages must STILL keep ledger lines
    const secondCycle = [
      ...compacted1.messages,
      ...Array.from({ length: 12 }, (_, i) => ({
        role: (i % 2 === 0 ? 'user' : 'assistant') as 'user' | 'assistant',
        content: `第二轮继续追加内容${i}：${'大量背景资料'.repeat(80)}`,
      })),
    ];
    const compacted2 = compactConversationHistory(secondCycle, {
      maxTokens: 600,
      keepRecentCount: 4,
    });
    const combined2 = compacted2.messages.map((m) => m.content).join('\n');
    expect(combined2).toContain('【已执行或待确认动作】');
    expect(combined2).toContain('task.create');
  });

  it('captures response.incomplete and unlabelled error frames in ResponsesSseAccumulator', () => {
    const acc = new ResponsesSseAccumulator();
    acc.push('event: response.incomplete\ndata: {"response":{"incomplete_details":{"reason":"max_output_tokens"}}}\n\n');
    const step = acc.finalizeAgentStep();
    expect(step.finishReason).toBe('max_output_tokens');

    const errAcc = new ResponsesSseAccumulator();
    expect(() =>
      errAcc.push('data: {"error":{"message":"upstream rate limit"}}\n\n'),
    ).toThrow(/upstream rate limit/);
  });

  it('resolves multi-slot courses by originalStartTime and moves newDate reschedules cleanly', () => {
    const snapshot: DBData = normalizeStoredDBSnapshot({
      semesters: [
        {
          id: 'sem-1',
          name: '2026秋',
          startDate: '2026-09-07',
          totalWeeks: 18,
          isCurrent: true,
          createdAt: '2026-09-01T00:00:00.000Z',
          updatedAt: '2026-09-01T00:00:00.000Z',
        },
      ],
      courses: [
        {
          id: 'c-1',
          name: '操作系统',
          color: '#3b82f6',
          semesterId: 'sem-1',
          schedule: [
            { id: 's1', dayOfWeek: 1, startTime: '08:00', endTime: '09:40', weekType: 'all', startWeek: 1, endWeek: 18 },
            { id: 's2', dayOfWeek: 1, startTime: '14:00', endTime: '15:40', weekType: 'all', startWeek: 1, endWeek: 18 },
          ],
          createdAt: '2026-09-01T00:00:00.000Z',
          updatedAt: '2026-09-01T00:00:00.000Z',
        },
      ],
      courseExceptions: [
        {
          id: 'ex-1',
          courseId: 'c-1',
          originalDate: '2026-10-12', // Monday
          originalStartTime: '08:00',
          type: 'modify',
          newDate: '2026-10-13', // Moved to Tuesday
          newStartTime: '10:00',
          newEndTime: '11:40',
          createdAt: '2026-10-10T00:00:00.000Z',
          updatedAt: '2026-10-10T00:00:00.000Z',
        },
      ],
    });

    const monday = resolveScheduledCoursesForDate(snapshot, '2026-10-12');
    // Morning 08:00 slot moved away; afternoon 14:00 slot remains unaffected!
    expect(monday).toHaveLength(1);
    expect(monday[0]!.startTime).toBe('14:00');

    const tuesday = resolveScheduledCoursesForDate(snapshot, '2026-10-13');
    expect(tuesday).toHaveLength(1);
    expect(tuesday[0]!.startTime).toBe('10:00');
    expect(tuesday[0]!.modified).toBe(true);
  });

  it('blocks intra-root symlink targets pointing into .lifemanager hidden directory', () => {
    const root = path.resolve('/tmp/fake-notes-root');
    const sneakyTarget = path.join(root, '.lifemanager', 'note-meta.json');
    expect(assertRealRelativePathSafe(root, sneakyTarget).ok).toBe(false);
    const safeTarget = path.join(root, 'study', 'ok.md');
    expect(assertRealRelativePathSafe(root, safeTarget).ok).toBe(true);
  });

  it('excludes expired soft commitments from the 3-item active quota', async () => {
    const db = new Database(':memory:');
    try {
      ensureSchema(db);
      const memoryRepo = createAgentMemoryRepository(db);
      // Seed 2 active + 1 expired soft commitment
      memoryRepo.addMemoryItem({
        memoryType: 'procedural',
        domain: 'soft_commitment',
        title: '约定1',
        content: '每晚11点放下手机',
        validFrom: '2026-12-01T00:00:00.000Z',
        validTo: '2026-12-30T00:00:00.000Z',
      });
      memoryRepo.addMemoryItem({
        memoryType: 'procedural',
        domain: 'soft_commitment',
        title: '约定2',
        content: '每天喝水 2000ml',
        validFrom: '2026-12-01T00:00:00.000Z',
        validTo: '2026-12-30T00:00:00.000Z',
      });
      memoryRepo.addMemoryItem({
        memoryType: 'procedural',
        domain: 'soft_commitment',
        title: '已过期约定',
        content: '上周每天晨跑 20 分钟',
        validFrom: '2026-11-01T00:00:00.000Z',
        validTo: '2026-12-05T00:00:00.000Z',
      });

      const bus = createAgentToolRegistry(createMemoryTools({ memoryRepo }));
      const outcome = await bus.executeToolCall(
        {
          id: 'sc-new',
          name: 'memory.save_commitment',
          args: { title: '新约定3', content: '每天中午休息 20 分钟' },
        },
        {
          runId: 'r-sc',
          sessionId: 's-sc',
          nowIso: '2026-12-20T10:00:00.000Z',
          userInput: '帮我记个小约定：每天中午休息20分钟',
        },
      );
      expect(outcome.kind).toBe('ok');
    } finally {
      db.close();
    }
  });

  it('prevents focus.stop from creating a phantom 0-second focusLog', async () => {
    const addedLogs: unknown[] = [];
    const fixedNow = Date.parse('2026-12-20T10:00:00.000Z');
    const runtime = createFocusSessionRuntime({
      addFocusSession: async (log) => {
        addedLogs.push(log);
      },
      now: () => fixedNow,
      monotonicNow: () => fixedNow,
      setInterval: (() => 0) as unknown as typeof setInterval,
      clearInterval: (() => undefined) as unknown as typeof clearInterval,
    });
    const bus = createAgentToolRegistry(createFocusControlTools({ focusRuntime: runtime }));

    await runtime.start({
      mode: 'stopwatch',
      selection: { type: 'custom', label: '测试0秒专注' },
      soundsEnabled: false,
    });

    const stopRes = await bus.executeToolCall(
      { id: 'f-stop-0', name: 'focus.stop', args: { save: true } },
      {
        runId: 'r-focus',
        sessionId: 's-focus',
        nowIso: '2026-12-20T10:00:00.000Z',
        userInput: '结束专注',
      },
    );
    expect(stopRes.kind).toBe('ok');
    expect(addedLogs).toHaveLength(0);
    runtime.dispose();
  });

  it('classifies dynamic overwrite-capable upserts conservatively as R2 when overwritesExisting is omitted', () => {
    expect(classifyExternalRisk({ toolName: 'sleep.upsert' })).toBe('R2');
    expect(classifyExternalRisk({ toolName: 'course.upsert' })).toBe('R2');
    expect(classifyExternalRisk({ toolName: 'reflectionLetter.generate_or_save' })).toBe('R2');
    expect(classifyExternalRisk({ toolName: 'sleep.upsert', overwritesExisting: false })).toBe('R1');
  });

  it('enforces live MCP client policy disable/downgrade on open sessions and propagates batch initialize sessionId', async () => {
    let clientEnabled = true;
    const executor: ExternalBridgeExecutor = {
      handlesAutoBatch: true,
      executeTool: vi.fn(async (req) => ({
        ok: true,
        toolName: req.toolName,
        riskLevel: 'R0',
        undoAvailable: false,
        outcome: { kind: 'ok', data: {}, summary: 'ok' },
      })),
      beginBatch: vi.fn(async () => ({ ok: true, batchId: 'b-1' })),
      commitBatch: vi.fn(async (batchId) => ({ ok: true, batchId })),
      undoBatch: vi.fn(async (batchId) => ({ ok: true, batchId })),
      getStatus: () => ({} as never),
      getLeaseState: () => ({} as never),
    };

    const handler = createMcpHttpHandler({
      executor,
      listToolDefinitions: () => [
        {
          name: 'records.query',
          description: '查询记录',
          parameters: { type: 'object', properties: {} },
        },
      ],
      getTool: () => ({
        definition: { name: 'records.query', description: '查询记录', parameters: { type: 'object', properties: {} } },
        riskTier: 'read',
        readOnly: true,
        validateArgs: (a) => ({ ok: true, normalized: a }),
        execute: async () => ({ kind: 'ok', data: {}, summary: 'ok' }),
      }),
      resolveClientPolicy: () => ({
        clientId: 'codex',
        displayName: 'Codex',
        enabled: clientEnabled,
        scope: 'write_r1',
        allowedGroups: ['all'],
        updatedAt: '2026-12-20T00:00:00.000Z',
      }),
    });

    const server = http.createServer((req, res) => {
      void handler.handleHttpRequest(req, res, { clientId: 'master', scope: 'write_r2_trusted_snapshot' });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const port = (server.address() as { port: number }).port;

    try {
      // 1. JSON-RPC batch [initialize, tools/list] propagates newSessionId within batch
      const batchRes = await fetch(`http://127.0.0.1:${port}/mcp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify([
          { jsonrpc: '2.0', id: 1, method: 'initialize', params: { clientInfo: { name: 'codex' } } },
          { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} },
        ]),
      });
      const sessionId = batchRes.headers.get('mcp-session-id');
      expect(sessionId).toBeTruthy();
      const batchBody = (await batchRes.json()) as Array<{ id: number; result?: { tools?: unknown[] } }>;
      expect(batchBody).toHaveLength(2);
      expect(Array.isArray(batchBody[1]?.result?.tools)).toBe(true);

      // 2. Disable codex live -> existing open session immediately blocked on tools/call
      clientEnabled = false;
      const blockedRes = await fetch(`http://127.0.0.1:${port}/mcp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Mcp-Session-Id': sessionId! },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 3,
          method: 'tools/call',
          params: { name: 'records_query', arguments: {} },
        }),
      });
      const blockedBody = (await blockedRes.json()) as {
        result?: { isError?: boolean; structuredContent?: { errorCode?: string } };
      };
      expect(blockedBody.result?.isError).toBe(true);
      expect(blockedBody.result?.structuredContent?.errorCode).toBe('CLIENT_DISABLED');
    } finally {
      handler.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('enforces batch ownerClientId & R2 scope checks in leaseManager and captures .lifemanager/trash + empty dirs in dryRun', async () => {
    const root = await makeTempDir('lm-hardening-p3-');
    const userDataDir = path.join(root, 'userData');
    const notesRoot = path.join(root, 'notes');
    await fs.mkdir(userDataDir, { recursive: true });
    await fs.mkdir(path.join(notesRoot, '.lifemanager', 'trash'), { recursive: true });
    await fs.writeFile(path.join(notesRoot, '.lifemanager', 'trash', 'deleted.md'), '# Trashed', 'utf-8');

    const store = SqliteStore.open(path.join(userDataDir, 'lifemanager.db'));
    store.data = normalizeStoredDBSnapshot({});
    await store.write();

    try {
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
      });
      const batchUndoManager = createBatchUndoManager({
        auditStore,
        snapshotService,
        getDBData: () => store.data,
        getNotesRoot: () => notesRoot,
      });
      const tray = createFocusDeferralTray({
        persistFocusSession: async () => {},
        persistPath: path.join(userDataDir, 'tray.json'),
      });
      const leaseManager = createExternalAgentLeaseManager({
        auditStore,
        snapshotService,
        batchUndoManager,
        focusDeferralTray: tray,
        executeToolCall: async () => ({ kind: 'ok', data: {}, summary: 'ok' }),
        cleanSlateSettleMs: 0,
      });

      const began = await leaseManager.beginBatch({
        clientId: 'codex',
        scope: 'write_r2_trusted_snapshot',
        summary: 'Codex R2 batch',
      });
      expect(began.ok).toBe(true);

      // Client B cannot commit Client A's batch
      const wrongCommit = await leaseManager.commitBatch(began.batchId, { clientId: 'claude-code' });
      expect(wrongCommit.ok).toBe(false);
      expect(wrongCommit.errorCode).toBe('CLIENT_MISMATCH');

      // Delete trash file during batch, then commit and verify snapshot restore brings trash file back
      await fs.rm(path.join(notesRoot, '.lifemanager', 'trash', 'deleted.md'));
      const rightCommit = await leaseManager.commitBatch(began.batchId, { clientId: 'codex' });
      expect(rightCommit.ok).toBe(true);

      // Client B cannot undo Client A's batch; write_r1 cannot undo R2 batch
      const wrongUndo = await leaseManager.undoBatch(began.batchId, {
        clientId: 'claude-code',
        scope: 'write_r2_trusted_snapshot',
      });
      expect(wrongUndo.ok).toBe(false);
      expect(wrongUndo.errorCode).toBe('CLIENT_MISMATCH');

      const lowScopeUndo = await leaseManager.undoBatch(began.batchId, {
        clientId: 'codex',
        scope: 'write_r1',
      });
      expect(lowScopeUndo.ok).toBe(false);
      expect(lowScopeUndo.errorCode).toBe('SCOPE_INSUFFICIENT');

      const rightUndo = await leaseManager.undoBatch(began.batchId, {
        clientId: 'codex',
        scope: 'write_r2_trusted_snapshot',
      });
      expect(rightUndo.ok).toBe(true);
      expect(
        await fs.readFile(path.join(notesRoot, '.lifemanager', 'trash', 'deleted.md'), 'utf-8'),
      ).toBe('# Trashed');

      // dryRunPlanner captures empty directory creation in affectedPaths & diffs
      const dryRunRes = await runDryRunPreview({
        toolName: 'notes.create_dir',
        args: { relativePath: 'empty-folder' },
        getSnapshot: () => store.data,
        getNotesRoot: () => notesRoot,
      });
      expect(dryRunRes.ok).toBe(true);
      expect(dryRunRes.dryRunSummary?.affectedPaths).toContain('empty-folder');
      leaseManager.dispose();
    } finally {
      store.close();
    }
  });
});
