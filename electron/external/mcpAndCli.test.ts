// @vitest-environment node
import { spawnSync } from 'node:child_process';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { createHash } from 'node:crypto';
import { PassThrough } from 'node:stream';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  BatchUndoRecord,
  BridgeDiscoveryRecord,
  ExternalAgentLeaseState,
  ExternalBridgeStatusSnapshot,
} from '../../src/shared/externalAgentTypes';
import type { DBData } from '../../src/types';
import { createReadTools } from '../ai/tools/readTools';
import { createAgentToolRegistry } from '../ai/tools/toolRegistry';
import { createWriteTools } from '../ai/tools/writeTools';
import { normalizeStoredDBSnapshot } from '../db';
import type {
  BridgeBatchOperationResult,
  BridgeExecuteToolRequest,
  BridgeExecuteToolResponse,
  ExternalBridgeExecutor,
} from './bridgeContract';
import { createExternalAuditStore } from './auditStore';
import { createBatchUndoManager } from './batchUndoManager';
import { createBridgeAuthManager } from './bridgeAuth';
import { createExternalBridgeServer } from './bridgeServer';
import { createFocusDeferralTray } from './focusDeferralTray';
import { createExternalAgentLeaseManager } from './leaseManager';
import { createExternalSnapshotService } from './snapshotService';
import { CLI_EXIT_CODES, runCli } from './lmCli';
import { createMcpHttpHandler } from './mcpServer';
import {
  ensureBridgeOnline,
  formatUrlHost,
  probeBridgeHealth,
  runMcpStdioProxy,
  type SpawnFn,
} from './mcpStdioProxy';
import { resolvePackageRoot } from './cliPaths';

const NOW_ISO = '2026-12-18T10:00:00.000Z';

const createSeedDb = (): DBData => ({
  tasks: [
    {
      id: 't-1',
      title: '准备周会汇报',
      status: 'todo',
      scene: 'study',
      quadrant: 'q1',
      planDate: '2026-12-18',
      startDate: '2026-12-18',
      dateMode: 'single',
      isDailyPlan: true,
      timeSpent: 0,
      createdAt: NOW_ISO,
      updatedAt: NOW_ISO,
    },
  ],
  habits: [],
  habitRecords: [],
  focusLogs: [],
  countdowns: [],
  journals: {
    '2026-12-18': {
      date: '2026-12-18',
      lifeLog: '初始日记内容。',
      showInLibrary: true,
      updatedAt: NOW_ISO,
    },
  },
  dailyStats: [],
  courses: [],
  courseExceptions: [],
  semesters: [],
  weeklyReviews: [],
  sleepRecords: [],
  dietRecords: [],
  waterRecords: [],
});

const createInMemoryBridgeHarness = () => {
  let db = createSeedDb();
  let seq = 0;
  const batches = new Map<string, { record: BatchUndoRecord; snapshotBefore: DBData }>();
  const callLog: string[] = [];

  const toolBus = createAgentToolRegistry([
    ...createReadTools({ getSnapshot: () => db, now: () => NOW_ISO }),
    ...createWriteTools({
      getSnapshot: () => db,
      mutateDB: async (mutator) => {
        const draft = structuredClone(db);
        const { changedKeys, result } = mutator(draft);
        if (changedKeys.length > 0) {
          db = draft;
        }
        return result;
      },
      createId: () => `gen-${++seq}`,
      now: () => NOW_ISO,
    }),
  ]);

  const leaseState: ExternalAgentLeaseState = {
    mode: 'idle',
    leaseId: null,
    batchId: null,
    clientId: null,
    readCountActive: 0,
    deferredFocusCount: 0,
  };

  const executor: ExternalBridgeExecutor = {
    beginBatch: async (req): Promise<BridgeBatchOperationResult> => {
      const batchId = `batch-${++seq}`;
      callLog.push(`begin:${batchId}`);
      const record: BatchUndoRecord = {
        batchId,
        clientId: req.clientId,
        scope: req.scope,
        status: 'open',
        startedAt: NOW_ISO,
        summary: req.summary ?? 'batch',
        hasFullSnapshot: true,
        entries: [],
        affectedCollections: [],
        affectedPaths: [],
        undoAvailable: false,
      };
      batches.set(batchId, { record, snapshotBefore: structuredClone(db) });
      leaseState.mode = 'active_write_lease';
      leaseState.batchId = batchId;
      leaseState.clientId = req.clientId;
      return { ok: true, batchId, record };
    },
    commitBatch: async (batchId): Promise<BridgeBatchOperationResult> => {
      callLog.push(`commit:${batchId}`);
      const entry = batches.get(batchId);
      if (!entry) {
        return { ok: false, batchId, errorCode: 'NOT_FOUND', errorMessage: 'batch not found' };
      }
      entry.record.status = 'committed';
      entry.record.committedAt = NOW_ISO;
      entry.record.undoAvailable = true;
      leaseState.mode = 'idle';
      leaseState.batchId = null;
      leaseState.clientId = null;
      return { ok: true, batchId, record: entry.record };
    },
    undoBatch: async (batchId): Promise<BridgeBatchOperationResult> => {
      callLog.push(`undo:${batchId}`);
      const entry = batches.get(batchId);
      if (!entry) {
        return { ok: false, batchId, errorCode: 'NOT_FOUND', errorMessage: 'batch not found' };
      }
      db = structuredClone(entry.snapshotBefore);
      entry.record.status = 'undone';
      entry.record.undoneAt = NOW_ISO;
      entry.record.undoAvailable = false;
      return { ok: true, batchId, record: entry.record };
    },
    executeTool: async (request: BridgeExecuteToolRequest): Promise<BridgeExecuteToolResponse> => {
      callLog.push(`exec:${request.toolName}`);
      const tool = toolBus.getTool(request.toolName);
      if (!tool) {
        return {
          ok: false,
          toolName: request.toolName,
          riskLevel: 'R0',
          undoAvailable: false,
          errorCode: 'not_found',
          errorMessage: `未知工具: ${request.toolName}`,
        };
      }
      if (tool.riskTier === 'tier_c' || request.args.hardDelete === true) {
        return {
          ok: false,
          toolName: request.toolName,
          riskLevel: 'R3',
          undoAvailable: false,
          errorCode: 'R3_FORBIDDEN',
          errorMessage: 'R3 高风险禁区永久阻断',
        };
      }

      const riskLevel = tool.readOnly
        ? 'R0'
        : tool.riskTier === 'tier_a'
          ? 'R1'
          : 'R2';

      if (riskLevel === 'R1' && request.context.scope === 'read') {
        return {
          ok: false,
          toolName: request.toolName,
          riskLevel,
          undoAvailable: false,
          errorCode: 'SCOPE_DENIED',
          errorMessage: '只读作用域禁止 R1 写入',
        };
      }
      if (riskLevel === 'R2' && request.context.scope !== 'write_r2_trusted_snapshot') {
        return {
          ok: false,
          toolName: request.toolName,
          riskLevel,
          undoAvailable: false,
          errorCode: 'SCOPE_DENIED',
          errorMessage: '当前作用域禁止 R2 高风险写入',
        };
      }

      const callId = `call-${++seq}`;
      const outcome = await toolBus.executeToolCall(
        { id: callId, name: request.toolName, args: request.args },
        {
          runId: `run-${seq}`,
          sessionId: 'mcp-test',
          nowIso: NOW_ISO,
          userInput: request.toolName,
          bypassHitlWithSnapshot: request.context.bypassHitlWithSnapshot,
          approvedToolCallIds: riskLevel === 'R2' && request.context.bypassHitlWithSnapshot ? new Set([callId]) : undefined,
          currentToolCallId: callId,
        },
      );

      if (outcome.kind !== 'ok') {
        return {
          ok: false,
          toolName: request.toolName,
          riskLevel,
          outcome,
          undoAvailable: false,
          errorCode: outcome.kind === 'blocked' ? outcome.code : 'needs_approval',
          errorMessage: outcome.kind === 'blocked' ? outcome.message : '需要人工确认',
        };
      }

      if (request.context.batchId) {
        const entry = batches.get(request.context.batchId);
        if (entry) {
          entry.record.entries.push({
            seq: entry.record.entries.length + 1,
            toolName: request.toolName,
            riskLevel,
            summary: outcome.summary,
            undoToken: outcome.undoToken,
            mutatedCollections: outcome.mutatedCollections,
            executedAt: NOW_ISO,
          });
        }
      }

      return {
        ok: true,
        toolName: request.toolName,
        riskLevel,
        outcome,
        batchId: request.context.batchId,
        undoToken: outcome.undoToken,
        undoAvailable: Boolean(request.context.batchId || outcome.undoToken),
      };
    },
    getStatus: (): ExternalBridgeStatusSnapshot => ({
      running: true,
      mode: 'headless',
      host: '127.0.0.1',
      port: 43120,
      protocolVersion: '2025-11-25',
      startedAt: NOW_ISO,
      idleTimeoutMs: 300_000,
      leaseState,
      clientPolicies: {} as ExternalBridgeStatusSnapshot['clientPolicies'],
      recentBatches: Array.from(batches.values()).map((item) => item.record),
    }),
    getLeaseState: () => leaseState,
  };

  return {
    toolBus,
    executor,
    callLog,
    getDb: () => db,
  };
};

const activeServers: http.Server[] = [];
const tempDirs: string[] = [];

afterEach(async () => {
  while (activeServers.length > 0) {
    const srv = activeServers.pop();
    if (srv) {
      await new Promise<void>((resolve) => srv.close(() => resolve()));
    }
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      await fs.rm(dir, { recursive: true, force: true });
    }
  }
});

describe('MCP 2025-11-25 Server, stdio proxy & lmCli', () => {
  it('handles MCP 2025-11-25 lifecycle, domain grouping, R0/R1/R2 execution, R3 block, batchId, resources, prompts, SSE, and DELETE session', async () => {
    const harness = createInMemoryBridgeHarness();
    const mcpHandler = createMcpHttpHandler({
      executor: harness.executor,
      toolBus: harness.toolBus,
      defaultClientId: 'codex',
      defaultScope: 'write_r2_trusted_snapshot',
      heartbeatIntervalMs: 50,
    });

    const server = http.createServer(async (req, res) => {
      await mcpHandler.handleHttpRequest(req, res, { tokenType: 'master' });
    });
    activeServers.push(server);

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const address = server.address();
    if (!address || typeof address === 'string') {
      throw new Error('Expected numeric port');
    }
    const baseUrl = `http://127.0.0.1:${address.port}/mcp`;

    // 1. initialize
    const initRes = await fetch(baseUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2025-11-25',
          clientInfo: { name: 'codex', version: '1.0.0' },
        },
      }),
    });
    expect(initRes.status).toBe(200);
    const sessionId = initRes.headers.get('mcp-session-id');
    expect(sessionId).toBeTruthy();
    expect(initRes.headers.get('mcp-protocol-version')).toBe('2025-11-25');
    const initJson = (await initRes.json()) as {
      result: { protocolVersion: string; serverInfo: { name: string } };
    };
    expect(initJson.result.protocolVersion).toBe('2025-11-25');

    // 2. notifications/initialized -> 202
    const notifRes = await fetch(baseUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Mcp-Session-Id': sessionId! },
      body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
    });
    expect(notifRes.status).toBe(202);

    // 3. Domain group filtering & R3 exclusion (underscored MCP tool names, zero dots)
    const coreListRes = await fetch(`${baseUrl}?group=core`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Mcp-Session-Id': sessionId! },
      body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }),
    });
    const coreTools = ((await coreListRes.json()) as { result: { tools: Array<{ name: string; inputSchema?: { properties?: Record<string, unknown> } }> } }).result.tools;
    const coreNames = coreTools.map((t) => t.name);
    expect(coreNames.every((name) => !name.includes('.') && /^[a-zA-Z0-9_-]{1,64}$/.test(name))).toBe(true);
    expect(coreNames).toContain('task_create');
    expect(coreNames).toContain('journal_replaceDay');
    expect(coreNames).toContain('batch_begin');
    expect(coreNames).toContain('batch_commit');
    expect(coreNames).toContain('batch_undo');
    expect(coreNames).not.toContain('sleep_upsert');
    expect(coreNames).not.toContain('system_clear_all');
    expect(coreNames).not.toContain('system.clear_all');
    expect(coreNames).not.toContain('records_hard_delete');
    expect(coreNames).not.toContain('records.hard_delete');
    const taskCreateTool = coreTools.find((t) => t.name === 'task_create');
    expect(taskCreateTool?.inputSchema?.properties?._batchId).toBeDefined();
    expect(taskCreateTool?.inputSchema?.properties?._dryRun).toBeDefined();

    const wellnessListRes = await fetch(`${baseUrl}?group=wellness`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Mcp-Session-Id': sessionId! },
      body: JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/list' }),
    });
    const wellnessNames = (
      (await wellnessListRes.json()) as { result: { tools: Array<{ name: string }> } }
    ).result.tools.map((t) => t.name);
    expect(wellnessNames.every((name) => !name.includes('.') && /^[a-zA-Z0-9_-]{1,64}$/.test(name))).toBe(true);
    expect(wellnessNames).toContain('sleep_upsert');
    expect(wellnessNames).toContain('batch_begin');
    expect(wellnessNames).not.toContain('task_create');

    // 4. R0 call with underscored name does NOT begin/commit a write batch
    const r0Res = await fetch(baseUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Mcp-Session-Id': sessionId! },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 4,
        method: 'tools/call',
        params: { name: 'records_query', arguments: { collection: 'tasks' } },
      }),
    });
    const r0Json = (await r0Res.json()) as { result: { isError?: boolean; structuredContent?: { mcpToolName?: string } } };
    expect(r0Json.result.isError).not.toBe(true);
    expect(r0Json.result.structuredContent?.mcpToolName).toBe('records_query');
    expect(harness.callLog.some((entry) => entry.startsWith('begin:'))).toBe(false);

    // 5. R2 single call with underscored name auto-begins & commits batch, returns batchId & undoAvailable
    const r2Res = await fetch(baseUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Mcp-Session-Id': sessionId! },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 5,
        method: 'tools/call',
        params: {
          name: 'journal_replaceDay',
          arguments: { date: '2026-12-18', content: 'MCP 自动批写更新后的日记' },
        },
      }),
    });
    const r2Json = (await r2Res.json()) as {
      result: {
        isError?: boolean;
        structuredContent: { batchId: string; undoAvailable: boolean; riskLevel: string; toolName: string; mcpToolName: string };
      };
    };
    expect(r2Json.result.isError).not.toBe(true);
    expect(r2Json.result.structuredContent.riskLevel).toBe('R2');
    expect(r2Json.result.structuredContent.toolName).toBe('journal.replaceDay');
    expect(r2Json.result.structuredContent.mcpToolName).toBe('journal_replaceDay');
    expect(r2Json.result.structuredContent.batchId).toBeTruthy();
    expect(r2Json.result.structuredContent.undoAvailable).toBe(true);
    expect(harness.getDb().journals['2026-12-18'].lifeLog).toBe('MCP 自动批写更新后的日记');

    // 6. Legacy dotted name backward compatibility + explicit batchId across multiple calls + undoBatch restores DB
    const explicitBatch = await harness.executor.beginBatch({
      clientId: 'codex',
      scope: 'write_r2_trusted_snapshot',
      summary: 'cross-call',
    });
    const batchCallRes = await fetch(baseUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Mcp-Session-Id': sessionId! },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 6,
        method: 'tools/call',
        params: {
          name: 'task.create',
          arguments: { title: '跨调用批内任务', planDate: '2026-12-18' },
          batchId: explicitBatch.batchId,
        },
      }),
    });
    const batchCallJson = (await batchCallRes.json()) as {
      result: { structuredContent: { batchId: string } };
    };
    expect(batchCallJson.result.structuredContent.batchId).toBe(explicitBatch.batchId);
    expect(harness.getDb().tasks.some((t) => t.title === '跨调用批内任务')).toBe(true);
    await harness.executor.commitBatch(explicitBatch.batchId);
    await harness.executor.undoBatch(explicitBatch.batchId);
    expect(harness.getDb().tasks.some((t) => t.title === '跨调用批内任务')).toBe(false);

    // 6b. Explicit MCP batch_begin -> task_create(_batchId) + journal_replaceDay(_batchId) -> batch_commit -> batch_undo
    const mcpBeginRes = await fetch(baseUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Mcp-Session-Id': sessionId! },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 601,
        method: 'tools/call',
        params: { name: 'batch_begin', arguments: { summary: '合并 R1+R2 批次' } },
      }),
    });
    const mcpBeginJson = (await mcpBeginRes.json()) as {
      result: { isError?: boolean; structuredContent: { ok: boolean; batchId: string } };
    };
    expect(mcpBeginJson.result.isError).not.toBe(true);
    const mergedBatchId = mcpBeginJson.result.structuredContent.batchId;
    expect(mergedBatchId).toBeTruthy();

    // _dryRun must NOT mutate DB and must NOT leak control keys to tool args
    const dryRunArgRes = await fetch(baseUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Mcp-Session-Id': sessionId! },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 602,
        method: 'tools/call',
        params: {
          name: 'task_create',
          arguments: { title: '干运行不落盘', planDate: '2026-12-18', _dryRun: true },
        },
      }),
    });
    const dryRunArgJson = (await dryRunArgRes.json()) as { result: { isError?: boolean } };
    expect(dryRunArgJson.result.isError).not.toBe(true);

    const mTaskRes = await fetch(baseUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Mcp-Session-Id': sessionId! },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 603,
        method: 'tools/call',
        params: {
          name: 'task_create',
          arguments: { title: '单批合并任务', planDate: '2026-12-18', _batchId: mergedBatchId },
        },
      }),
    });
    expect(((await mTaskRes.json()) as { result: { isError?: boolean } }).result.isError).not.toBe(true);

    const mJournalRes = await fetch(baseUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Mcp-Session-Id': sessionId! },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 604,
        method: 'tools/call',
        params: {
          name: 'journal_replaceDay',
          arguments: { date: '2026-12-18', content: '单批合并日记', _batchId: mergedBatchId },
        },
      }),
    });
    expect(((await mJournalRes.json()) as { result: { isError?: boolean } }).result.isError).not.toBe(true);
    expect(harness.getDb().tasks.some((t) => t.title === '单批合并任务')).toBe(true);
    expect(harness.getDb().journals['2026-12-18'].lifeLog).toBe('单批合并日记');

    const mcpCommitRes = await fetch(baseUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Mcp-Session-Id': sessionId! },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 605,
        method: 'tools/call',
        params: { name: 'batch_commit', arguments: { batchId: mergedBatchId } },
      }),
    });
    expect(((await mcpCommitRes.json()) as { result: { structuredContent: { undoAvailable: boolean } } }).result.structuredContent.undoAvailable).toBe(true);

    const mcpUndoRes = await fetch(baseUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Mcp-Session-Id': sessionId! },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 606,
        method: 'tools/call',
        params: { name: 'batch_undo', arguments: { batchId: mergedBatchId } },
      }),
    });
    expect(((await mcpUndoRes.json()) as { result: { isError?: boolean } }).result.isError).not.toBe(true);
    expect(harness.getDb().tasks.some((t) => t.title === '单批合并任务')).toBe(false);
    expect(harness.getDb().journals['2026-12-18'].lifeLog).toBe('MCP 自动批写更新后的日记');

    // read-only scope cannot call batch_begin
    const readBeginRes = await fetch(baseUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-LM-Scope': 'read' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 607,
        method: 'tools/call',
        params: { name: 'batch_begin', arguments: { summary: 'should fail' } },
      }),
    });
    const readBeginJson = (await readBeginRes.json()) as {
      result: { isError: boolean; structuredContent: { errorCode: string } };
    };
    expect(readBeginJson.result.isError).toBe(true);
    expect(readBeginJson.result.structuredContent.errorCode).toBe('SCOPE_DENIED');

    // 7. R3 hard block (both dotted and underscored names)
    for (const [reqId, blockedToolName] of [
      [7, 'system.clear_all'],
      [701, 'records_hard_delete'],
      [702, 'settings_privacy'],
    ] as const) {
      const r3Res = await fetch(baseUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Mcp-Session-Id': sessionId! },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: reqId,
          method: 'tools/call',
          params: { name: blockedToolName, arguments: {} },
        }),
      });
      const r3Json = (await r3Res.json()) as {
        result: { isError: boolean; structuredContent: { errorCode: string; riskLevel: string } };
      };
      expect(r3Json.result.isError).toBe(true);
      expect(r3Json.result.structuredContent.riskLevel).toBe('R3');
      expect(r3Json.result.structuredContent.errorCode).toBe('R3_FORBIDDEN');
    }

    // 8. Resources & Prompts
    const resRead = await fetch(baseUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Mcp-Session-Id': sessionId! },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 8,
        method: 'resources/read',
        params: { uri: 'lifemanager://schema/invariants' },
      }),
    });
    const resReadJson = (await resRead.json()) as {
      result: { contents: Array<{ uri: string; text: string }> };
    };
    expect(resReadJson.result.contents[0].text).toContain('dayStartHour');

    const promptGet = await fetch(baseUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Mcp-Session-Id': sessionId! },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 9,
        method: 'prompts/get',
        params: { name: 'daily_planning', arguments: { date: '2026-12-18' } },
      }),
    });
    const promptJson = (await promptGet.json()) as {
      result: { messages: Array<{ content: { text: string } }> };
    };
    expect(promptJson.result.messages[0].content.text).toContain('2026-12-18');

    // 9. Optional SSE on POST /mcp
    const ssePostRes = await fetch(baseUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
        'Mcp-Session-Id': sessionId!,
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 10, method: 'ping' }),
    });
    expect(ssePostRes.headers.get('content-type')).toContain('text/event-stream');
    const sseText = await ssePostRes.text();
    expect(sseText).toContain('event: message');
    expect(sseText).toContain('"id":10');

    // 10. GET /mcp opens SSE heartbeat stream and closes cleanly on DELETE /mcp
    const getSseRes = await fetch(baseUrl, {
      method: 'GET',
      headers: { 'Mcp-Session-Id': sessionId! },
    });
    expect(getSseRes.status).toBe(200);
    expect(getSseRes.headers.get('content-type')).toContain('text/event-stream');
    const reader = getSseRes.body!.getReader();
    const firstChunk = await reader.read();
    expect(new TextDecoder().decode(firstChunk.value)).toContain(': connected');

    // 11. DELETE /mcp terminates session -> closes GET stream & subsequent call returns 404
    const delRes = await fetch(baseUrl, {
      method: 'DELETE',
      headers: { 'Mcp-Session-Id': sessionId! },
    });
    expect(delRes.status).toBe(200);
    await reader.cancel().catch(() => {});
    const afterDelRes = await fetch(baseUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Mcp-Session-Id': sessionId! },
      body: JSON.stringify({ jsonrpc: '2.0', id: 11, method: 'ping' }),
    });
    expect(afterDelRes.status).toBe(404);
  });

  it('mcpStdioProxy reuses online bridge, or auto-launches --headless-bridge with LM_USER_DATA_DIR and forwards NDJSON', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'lm-proxy-test-'));
    tempDirs.push(tmpDir);
    const discoveryPath = path.join(tmpDir, 'bridge-discovery.json');

    const record: BridgeDiscoveryRecord = {
      pid: process.pid,
      port: 45123,
      host: '127.0.0.1',
      mode: 'headless',
      token: 'secret-token-xyz',
      protocolVersion: '2025-11-25',
      startedAt: NOW_ISO,
      userDataDir: tmpDir,
    };

    let spawnedCalls = 0;
    const fakeSpawn = vi.fn(() => {
      spawnedCalls += 1;
      void fs.writeFile(discoveryPath, JSON.stringify(record), 'utf8');
      return { unref: vi.fn(), pid: process.pid } as unknown as ReturnType<
        typeof import('node:child_process').spawn
      >;
    });

    let bridgeReady = false;
    const seenAuthHeaders: string[] = [];
    const seenSessionIds: Array<string | null> = [];
    const fakeFetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      const headers = new Headers(init?.headers);
      seenAuthHeaders.push(headers.get('authorization') ?? '');

      if (url.endsWith('/health')) {
        if (!bridgeReady) {
          bridgeReady = true;
          throw new Error('ECONNREFUSED');
        }
        return new Response(JSON.stringify({
          ok: true,
          status: 'ok',
          protocolVersion: '2025-11-25',
          pid: process.pid,
        }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      if (url.includes('/mcp')) {
        if (init?.method === 'DELETE') {
          expect(headers.get('x-lm-client-id')).toBe('antigravity');
          expect(headers.get('x-lm-scope')).toBe('write_r2_trusted_snapshot');
          expect(headers.get('mcp-session-id')).toBe('sess-proxy-1');
          return new Response('', { status: 200 });
        }
        seenSessionIds.push(headers.get('mcp-session-id'));
        const body = JSON.parse(String(init?.body ?? '{}')) as { id?: number; method: string };
        if (body.method === 'initialize') {
          return new Response(
            JSON.stringify({
              jsonrpc: '2.0',
              id: body.id,
              result: { protocolVersion: '2025-11-25' },
            }),
            {
              status: 200,
              headers: {
                'Content-Type': 'application/json',
                'Mcp-Session-Id': 'sess-proxy-1',
              },
            },
          );
        }
        if (body.id === undefined) {
          return new Response('', { status: 202 });
        }
        return new Response(
          JSON.stringify({ jsonrpc: '2.0', id: body.id, result: { ok: true } }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }

      return new Response('not found', { status: 404 });
    });

    const stdin = new PassThrough();
    const stdout = new PassThrough();
    const stderr = new PassThrough();
    const chunks: string[] = [];
    stdout.on('data', (chunk) => chunks.push(chunk.toString('utf8')));

    const proxyPromise = runMcpStdioProxy({
      discoveryPath,
      userDataDir: tmpDir,
      group: 'core',
      clientId: 'antigravity',
      scope: 'write_r2_trusted_snapshot',
      readyTimeoutMs: 2_000,
      pollIntervalMs: 10,
      sleepFn: async () => {},
      spawnFn: fakeSpawn as unknown as SpawnFn,
      fetchFn: fakeFetch as unknown as typeof fetch,
      electronExecutable: 'electron-mock.exe',
      appEntryPath: '.',
      env: { LM_USER_DATA_DIR: tmpDir, LM_JOURNAL_ROOT: path.join(tmpDir, 'Journals') },
      inputStream: stdin,
      outputStream: stdout,
      errorStream: stderr,
    });

    stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize' }) + '\n');
    stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
    stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'ping' }) + '\n');
    stdin.end();

    await proxyPromise;

    expect(spawnedCalls).toBe(1);
    expect(fakeSpawn).toHaveBeenCalledWith(
      'electron-mock.exe',
      expect.arrayContaining(['--headless-bridge']),
      expect.objectContaining({
        detached: true,
        env: expect.objectContaining({ LM_USER_DATA_DIR: tmpDir }),
      }),
    );

    const outputLines = chunks
      .join('')
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as { id: number; result: unknown });
    expect(outputLines).toHaveLength(2);
    expect(outputLines[0].id).toBe(1);
    expect(outputLines[1].id).toBe(2);
    expect(seenSessionIds).toEqual([null, 'sess-proxy-1', 'sess-proxy-1']);
    expect(seenAuthHeaders.every((auth) => auth === 'Bearer secret-token-xyz')).toBe(true);
  });

  it('mcpStdioProxy rejects with timeout error when headless bridge fails to become ready', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'lm-proxy-timeout-'));
    tempDirs.push(tmpDir);

    await expect(
      runMcpStdioProxy({
        discoveryPath: path.join(tmpDir, 'bridge-discovery.json'),
        readyTimeoutMs: 30,
        pollIntervalMs: 10,
        spawnFn: vi.fn(() => ({ unref: vi.fn() })) as unknown as SpawnFn,
        fetchFn: vi.fn(async () => {
          throw new Error('offline');
        }) as unknown as typeof fetch,
        electronExecutable: 'electron-mock.exe',
        inputStream: new PassThrough(),
        outputStream: new PassThrough(),
        errorStream: new PassThrough(),
      }),
    ).rejects.toThrow(/超时/);
  });

  it('lmCli executes subcommands, --dry-run, --undo, config generate, --help, and deterministic exit codes 0/2/3/4/5', async () => {
    const fakeBridge: BridgeDiscoveryRecord = {
      pid: process.pid,
      port: 43999,
      host: '127.0.0.1',
      mode: 'headless',
      token: 'cli-tok',
      protocolVersion: '2025-11-25',
      startedAt: NOW_ISO,
    };

    const runWithMockFetch = async (
      argv: string[],
      fetchHandler: (url: string, init?: RequestInit) => Promise<Response>,
    ) => {
      let out = '';
      let err = '';
      const code = await runCli(argv, {
        ensureBridgeOnline: async () => fakeBridge,
        fetchFn: fetchHandler as unknown as typeof fetch,
        stdout: (text) => {
          out += text;
        },
        stderr: (text) => {
          err += text;
        },
      });
      return { code, out, err };
    };

    // --help -> exit 0 (includes PowerShell 5.1 --args-file / --args-base64 guidance)
    const helpRes = await runWithMockFetch(['--help'], async () => new Response('{}'));
    expect(helpRes.code).toBe(CLI_EXIT_CODES.SUCCESS);
    expect(helpRes.out).toContain('lm');
    expect(helpRes.out).toContain('--args-file');
    expect(helpRes.out).toContain('--args-base64');
    expect(helpRes.out).toContain('PowerShell 5.1');

    // --args-file (with UTF-8 BOM + Chinese JSON) and --args-base64
    const argsTmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'lm-cli-args-'));
    tempDirs.push(argsTmpDir);
    const argsFilePath = path.join(argsTmpDir, 'payload.json');
    await fs.writeFile(
      argsFilePath,
      `\uFEFF${JSON.stringify({ title: '文件传入中文任务', planDate: '2026-12-18' })}`,
      'utf8',
    );
    let capturedArgsBody: Record<string, unknown> | null = null;
    const argsFileRes = await runWithMockFetch(
      ['tool', 'task_create', '--args-file', argsFilePath, '--json'],
      async (_url, init) => {
        capturedArgsBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        return new Response(
          JSON.stringify({
            ok: true,
            toolName: 'task_create',
            riskLevel: 'R1',
            undoAvailable: true,
            outcome: { kind: 'ok', summary: 'ok', data: {} },
          }),
          { status: 200 },
        );
      },
    );
    expect(argsFileRes.code).toBe(CLI_EXIT_CODES.SUCCESS);
    expect((capturedArgsBody as unknown as { args: { title: string } }).args.title).toBe('文件传入中文任务');

    const b64Payload = Buffer.from(JSON.stringify({ title: 'Base64中文任务' }), 'utf8').toString('base64');
    const argsB64Res = await runWithMockFetch(
      ['tool', 'task_create', '--args-base64', b64Payload, '--json'],
      async (_url, init) => {
        capturedArgsBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        return new Response(
          JSON.stringify({
            ok: true,
            toolName: 'task_create',
            riskLevel: 'R1',
            undoAvailable: true,
            outcome: { kind: 'ok', summary: 'ok', data: {} },
          }),
          { status: 200 },
        );
      },
    );
    expect(argsB64Res.code).toBe(CLI_EXIT_CODES.SUCCESS);
    expect((capturedArgsBody as unknown as { args: { title: string } }).args.title).toBe('Base64中文任务');

    const conflictArgsRes = await runWithMockFetch(
      ['tool', 'task_create', '--args', '{}', '--args-base64', b64Payload, '--json'],
      async () => new Response('{}'),
    );
    expect(conflictArgsRes.code).toBe(CLI_EXIT_CODES.INVALID_ARGS);

    // config generate -> exit 0 (pure local)
    const cfgRes = await runWithMockFetch(
      ['config', 'generate', '--client', 'codex', '--scope', 'read', '--json'],
      async () => new Response('{}'),
    );
    expect(cfgRes.code).toBe(CLI_EXIT_CODES.SUCCESS);
    expect(JSON.parse(cfgRes.out)).toMatchObject({
      clientId: 'codex',
      format: 'toml',
      scope: 'read',
    });

    // invalid JSON args -> exit 2
    const badArgsRes = await runWithMockFetch(
      ['tool', 'task.create', '--args', '{bad json'],
      async () => new Response('{}'),
    );
    expect(badArgsRes.code).toBe(CLI_EXIT_CODES.INVALID_ARGS);

    // --dry-run -> sends dryRun: true and exits 0
    let seenDryRunBody: Record<string, unknown> | null = null;
    const dryRes = await runWithMockFetch(
      ['tasks', 'create', '--title', '预演任务', '--dry-run', '--json'],
      async (_url, init) => {
        seenDryRunBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        return new Response(
          JSON.stringify({
            ok: true,
            toolName: 'task.create',
            riskLevel: 'R1',
            undoAvailable: false,
            dryRunSummary: {
              dryRun: true,
              toolName: 'task.create',
              riskLevel: 'R1',
              willRequireLease: true,
              affectedCollections: ['tasks'],
              affectedPaths: [],
              summary: 'dry-run ok',
              diffs: [],
            },
          }),
          { status: 200 },
        );
      },
    );
    expect(dryRes.code).toBe(CLI_EXIT_CODES.SUCCESS);
    expect((seenDryRunBody as unknown as { context: { dryRun: boolean } }).context.dryRun).toBe(true);

    // deferred focus -> exit 3
    const deferredRes = await runWithMockFetch(['tool', 'task.create', '--args', '{}', '--json'], async () =>
      new Response(
        JSON.stringify({
          ok: false,
          errorCode: 'DEFERRED_FOCUS_ACTIVE',
          errorMessage: '专注计时中，等待放行',
        }),
        { status: 200 },
      ),
    );
    expect(deferredRes.code).toBe(CLI_EXIT_CODES.DEFERRED_OR_HUMAN_REQUIRED);

    // R3 forbidden / scope denied -> exit 4
    const forbiddenRes = await runWithMockFetch(['tool', 'system.clear_all', '--json'], async () =>
      new Response(
        JSON.stringify({
          ok: false,
          riskLevel: 'R3',
          errorCode: 'R3_FORBIDDEN',
          errorMessage: 'R3 forbidden',
        }),
        { status: 403 },
      ),
    );
    expect(forbiddenRes.code).toBe(CLI_EXIT_CODES.FORBIDDEN_OR_SCOPE_DENIED);

    // dirty renderer / lease busy -> exit 5
    const conflictRes = await runWithMockFetch(['tool', 'task.create', '--args', '{}', '--json'], async () =>
      new Response(
        JSON.stringify({
          ok: false,
          errorCode: 'DIRTY_RENDERER_STATE',
          errorMessage: '界面有未保存草稿',
        }),
        { status: 409 },
      ),
    );
    expect(conflictRes.code).toBe(CLI_EXIT_CODES.CONFLICT_OR_LOCKED);

    // Additional exit code alignments & mid-request network error handling
    const deferredConfirmRes = await runWithMockFetch(['tool', 'task.create', '--args', '{}', '--json'], async () =>
      new Response(
        JSON.stringify({
          ok: false,
          errorCode: 'DEFERRED_FOCUS_CONFIRMATION_REQUIRED',
          errorMessage: '专注计时中，需用户确认',
        }),
        { status: 200 },
      ),
    );
    expect(deferredConfirmRes.code).toBe(CLI_EXIT_CODES.DEFERRED_OR_HUMAN_REQUIRED);

    for (const errCode of ['SCOPE_FORBIDDEN', 'GROUP_FORBIDDEN', 'SCOPE_INSUFFICIENT', 'CLIENT_DISABLED']) {
      const codeRes = await runWithMockFetch(['tool', 'task.create', '--args', '{}', '--json'], async () =>
        new Response(JSON.stringify({ ok: false, errorCode: errCode, errorMessage: errCode }), { status: 200 }),
      );
      expect(codeRes.code, `expected exit 4 for ${errCode}`).toBe(CLI_EXIT_CODES.FORBIDDEN_OR_SCOPE_DENIED);
    }

    const networkErrRes = await runWithMockFetch(['tool', 'context.get_daily_snapshot', '--json'], async () => {
      throw new Error('socket hang up');
    });
    expect(networkErrRes.code).toBe(CLI_EXIT_CODES.RUNTIME_ERROR);
    expect(JSON.parse(networkErrRes.out)).toMatchObject({
      ok: false,
      exitCode: CLI_EXIT_CODES.RUNTIME_ERROR,
    });
    expect(JSON.parse(networkErrRes.out).errorMessage).toContain('socket hang up');

    // batch undo -> exit 0
    const undoRes = await runWithMockFetch(['batch', 'undo', 'batch-42', '--json'], async (url) => {
      expect(url).toContain('/v1/batch/undo');
      return new Response(JSON.stringify({ ok: true, batchId: 'batch-42' }), { status: 200 });
    });
    expect(undoRes.code).toBe(CLI_EXIT_CODES.SUCCESS);

    // --undo shorthand -> exit 0
    const flagUndoRes = await runWithMockFetch(['--undo', 'batch-42', '--json'], async (url) => {
      expect(url).toContain('/v1/batch/undo');
      return new Response(JSON.stringify({ ok: true, batchId: 'batch-42' }), { status: 200 });
    });
    expect(flagUndoRes.code).toBe(CLI_EXIT_CODES.SUCCESS);

    // Shortcut commands: status, snapshot, query, tasks list/reschedule, notes search/read/meta-set, batch begin/commit
    const recordedCalls: Array<{ url: string; body?: Record<string, unknown> }> = [];
    const recordFetch = async (url: string, init?: RequestInit) => {
      const parsedBody = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined;
      recordedCalls.push({ url, body: parsedBody });
      if (url.endsWith('/v1/status')) {
        return new Response(JSON.stringify({ running: true, mode: 'headless' }), { status: 200 });
      }
      if (url.endsWith('/v1/batch/begin') || url.endsWith('/v1/batch/commit')) {
        return new Response(JSON.stringify({ ok: true, batchId: 'b-9' }), { status: 200 });
      }
      return new Response(
        JSON.stringify({
          ok: true,
          toolName: String(parsedBody?.toolName ?? ''),
          riskLevel: 'R0',
          undoAvailable: false,
          outcome: { kind: 'ok', data: {}, summary: 'ok' },
        }),
        { status: 200 },
      );
    };

    expect((await runWithMockFetch(['status', '--json'], recordFetch)).code).toBe(0);
    expect((await runWithMockFetch(['snapshot', '--date', '2026-12-18', '--json'], recordFetch)).code).toBe(0);
    expect((await runWithMockFetch(['query', '--collection', 'habits', '--limit', '10', '--json'], recordFetch)).code).toBe(0);
    expect((await runWithMockFetch(['tasks', 'list', '--status', 'todo', '--json'], recordFetch)).code).toBe(0);
    expect((await runWithMockFetch(['tasks', 'reschedule', '--ids', 't-1,t-2', '--plan-date', '2026-12-20', '--json'], recordFetch)).code).toBe(0);
    expect((await runWithMockFetch(['notes', 'search', '--query', '数学', '--json'], recordFetch)).code).toBe(0);
    expect((await runWithMockFetch(['notes', 'read', '--path', 'study/plan.md', '--json'], recordFetch)).code).toBe(0);
    expect((await runWithMockFetch(['notes', 'meta-set', '--path', 'study/plan.md', '--tags', 'a,b', '--starred', 'true', '--json'], recordFetch)).code).toBe(0);
    expect((await runWithMockFetch(['batch', 'begin', '--summary', 'test', '--json'], recordFetch)).code).toBe(0);
    expect((await runWithMockFetch(['batch', 'commit', 'b-9', '--json'], recordFetch)).code).toBe(0);

    const toolNames = recordedCalls
      .filter((c) => c.url.endsWith('/v1/tools/call'))
      .map((c) => c.body?.toolName);
    expect(toolNames).toEqual([
      'context.get_daily_snapshot',
      'records.query',
      'records.query',
      'tasks.batch_reschedule',
      'notes.search',
      'notes.read',
      'notes.meta_set',
    ]);
  });

  it('mcpStdioProxy reuses an already-online bridge without spawning', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'lm-proxy-reuse-'));
    tempDirs.push(tmpDir);
    const discoveryPath = path.join(tmpDir, 'bridge-discovery.json');
    await fs.writeFile(
      discoveryPath,
      JSON.stringify({
        pid: process.pid,
        port: 45124,
        host: '127.0.0.1',
        mode: 'gui',
        token: 'online-tok',
        protocolVersion: '2025-11-25',
        startedAt: NOW_ISO,
      }),
      'utf8',
    );

    const spawnSpy = vi.fn();
    const fetchSpy = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.endsWith('/health')) {
        return new Response(JSON.stringify({
          ok: true,
          status: 'ok',
          protocolVersion: '2025-11-25',
          pid: process.pid,
        }), { status: 200 });
      }
      return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: {} }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    const stdin = new PassThrough();
    const stdout = new PassThrough();
    stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }) + '\n');
    stdin.end();

    await runMcpStdioProxy({
      discoveryPath,
      spawnFn: spawnSpy as unknown as SpawnFn,
      fetchFn: fetchSpy as unknown as typeof fetch,
      inputStream: stdin,
      outputStream: stdout,
      errorStream: new PassThrough(),
    });

    expect(spawnSpy).not.toHaveBeenCalled();
  });

  it('ensureBridgeOnline resolves real repo root regardless of process.cwd() and strips ELECTRON_RUN_AS_NODE', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'lm-proxy-cwd-'));
    const foreignCwd = await fs.mkdtemp(path.join(os.tmpdir(), 'lm-foreign-cwd-'));
    tempDirs.push(tmpDir, foreignCwd);
    const discoveryPath = path.join(tmpDir, 'bridge-discovery.json');
    const expectedRoot = resolvePackageRoot(import.meta.url);
    const originalCwd = process.cwd();

    const record: BridgeDiscoveryRecord = {
      pid: process.pid,
      port: 45125,
      host: '127.0.0.1',
      mode: 'headless',
      token: 'tok-cwd',
      protocolVersion: '2025-11-25',
      startedAt: NOW_ISO,
      userDataDir: tmpDir,
    };

    const spawnSpy = vi.fn(() => {
      void fs.writeFile(discoveryPath, JSON.stringify(record), 'utf8');
      return { unref: vi.fn(), pid: process.pid, on: vi.fn(), kill: vi.fn() } as unknown as ReturnType<
        typeof import('node:child_process').spawn
      >;
    });

    const fetchSpy = vi.fn(async () => new Response(JSON.stringify({
      ok: true,
      status: 'ok',
      protocolVersion: '2025-11-25',
      pid: process.pid,
    }), { status: 200 }));

    try {
      process.chdir(foreignCwd);
      await ensureBridgeOnline({
        discoveryPath,
        userDataDir: tmpDir,
        readyTimeoutMs: 2_000,
        pollIntervalMs: 10,
        sleepFn: async () => {},
        spawnFn: spawnSpy as unknown as SpawnFn,
        fetchFn: fetchSpy as unknown as typeof fetch,
        electronExecutable: 'electron-mock.exe',
        env: {
          LM_USER_DATA_DIR: tmpDir,
          ELECTRON_RUN_AS_NODE: '1',
          VITE_DEV_SERVER_URL: 'http://127.0.0.1:5173',
        },
      });
    } finally {
      process.chdir(originalCwd);
    }

    expect(spawnSpy).toHaveBeenCalledTimes(1);
    const [, spawnArgs, spawnOpts] = spawnSpy.mock.calls[0] as unknown as [
      string,
      string[],
      { cwd?: string; env?: Record<string, string | undefined> },
    ];
    expect(spawnArgs[0]).toBe(expectedRoot);
    expect(spawnArgs[0]).not.toBe(foreignCwd);
    expect(spawnArgs).toContain('--headless-bridge');
    expect(spawnOpts.cwd).toBe(expectedRoot);
    expect(spawnOpts.env?.ELECTRON_RUN_AS_NODE).toBeUndefined();
    expect(spawnOpts.env?.VITE_DEV_SERVER_URL).toBeUndefined();
  });

  it('ensureBridgeOnline deduplicates concurrent cold starts using bridge-launch.lock', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'lm-proxy-lock-'));
    tempDirs.push(tmpDir);
    const discoveryPath = path.join(tmpDir, 'bridge-discovery.json');
    const record: BridgeDiscoveryRecord = {
      pid: process.pid,
      port: 45126,
      host: '127.0.0.1',
      mode: 'headless',
      token: 'tok-lock',
      protocolVersion: '2025-11-25',
      startedAt: NOW_ISO,
      userDataDir: tmpDir,
    };

    const spawnSpy = vi.fn(() => {
      setTimeout(() => {
        void fs.writeFile(discoveryPath, JSON.stringify(record), 'utf8');
      }, 40);
      return { unref: vi.fn(), pid: process.pid, on: vi.fn(), kill: vi.fn() } as unknown as ReturnType<
        typeof import('node:child_process').spawn
      >;
    });
    const fetchSpy = vi.fn(async () => new Response(JSON.stringify({
      ok: true,
      status: 'ok',
      protocolVersion: '2025-11-25',
      pid: process.pid,
    }), { status: 200 }));

    const [r1, r2] = await Promise.all([
      ensureBridgeOnline({
        discoveryPath,
        userDataDir: tmpDir,
        readyTimeoutMs: 2_000,
        pollIntervalMs: 15,
        spawnFn: spawnSpy as unknown as SpawnFn,
        fetchFn: fetchSpy as unknown as typeof fetch,
        electronExecutable: 'electron-mock.exe',
      }),
      ensureBridgeOnline({
        discoveryPath,
        userDataDir: tmpDir,
        readyTimeoutMs: 2_000,
        pollIntervalMs: 15,
        spawnFn: spawnSpy as unknown as SpawnFn,
        fetchFn: fetchSpy as unknown as typeof fetch,
        electronExecutable: 'electron-mock.exe',
      }),
    ]);

    expect(spawnSpy).toHaveBeenCalledTimes(1);
    expect(r1.port).toBe(45126);
    expect(r2.port).toBe(45126);
  });

  it('ensureBridgeOnline kills timed-out child safely and enforces launch cooldown against retry storms', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'lm-proxy-cool-'));
    tempDirs.push(tmpDir);
    const discoveryPath = path.join(tmpDir, 'bridge-discovery.json');
    const killSpy = vi.fn();
    const spawnSpy = vi.fn(() => ({
      unref: vi.fn(),
      pid: 999999,
      on: vi.fn(),
      kill: killSpy,
    }) as unknown as ReturnType<typeof import('node:child_process').spawn>);
    const fetchSpy = vi.fn(async () => {
      throw new Error('offline');
    });

    await expect(
      ensureBridgeOnline({
        discoveryPath,
        userDataDir: tmpDir,
        readyTimeoutMs: 40,
        pollIntervalMs: 10,
        launchCooldownMs: 5_000,
        spawnFn: spawnSpy as unknown as SpawnFn,
        fetchFn: fetchSpy as unknown as typeof fetch,
        electronExecutable: 'electron-mock.exe',
      }),
    ).rejects.toThrow(/超时/);

    expect(spawnSpy).toHaveBeenCalledTimes(1);
    expect(killSpy).toHaveBeenCalledTimes(1);

    await expect(
      ensureBridgeOnline({
        discoveryPath,
        userDataDir: tmpDir,
        readyTimeoutMs: 40,
        pollIntervalMs: 10,
        launchCooldownMs: 5_000,
        spawnFn: spawnSpy as unknown as SpawnFn,
        fetchFn: fetchSpy as unknown as typeof fetch,
        electronExecutable: 'electron-mock.exe',
      }),
    ).rejects.toThrow(/冷却/);

    expect(spawnSpy).toHaveBeenCalledTimes(1);
  });

  it('mcpStdioProxy transparently reconnects and replays initialize after bridge restart (network error / 401)', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'lm-proxy-reconn-'));
    tempDirs.push(tmpDir);
    const discoveryPath = path.join(tmpDir, 'bridge-discovery.json');
    const oldRec: BridgeDiscoveryRecord = {
      pid: process.pid,
      port: 46101,
      host: '127.0.0.1',
      mode: 'headless',
      token: 'old-tok',
      protocolVersion: '2025-11-25',
      startedAt: NOW_ISO,
    };
    const newRec: BridgeDiscoveryRecord = {
      pid: process.pid,
      port: 46102,
      host: '127.0.0.1',
      mode: 'gui',
      token: 'new-tok',
      protocolVersion: '2025-11-25',
      startedAt: NOW_ISO,
    };
    await fs.writeFile(discoveryPath, JSON.stringify(oldRec), 'utf8');

    const callTrace: string[] = [];
    let pingFailedOnce = false;
    const fetchSpy = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      const headers = new Headers(init?.headers);
      if (url.endsWith('/health')) {
        return new Response(JSON.stringify({
          ok: true,
          status: 'ok',
          protocolVersion: '2025-11-25',
          pid: process.pid,
        }), { status: 200 });
      }
      if (init?.method === 'DELETE') {
        callTrace.push(`DELETE:${url}:${headers.get('mcp-session-id')}`);
        return new Response('', { status: 200 });
      }
      const body = JSON.parse(String(init?.body ?? '{}')) as { id?: number; method: string };
      callTrace.push(`${body.method}:${url}:${headers.get('authorization')}:${headers.get('mcp-session-id') ?? 'none'}`);

      if (body.method === 'initialize') {
        const sid = url.includes('46101') ? 'sess-old' : 'sess-new';
        return new Response(
          JSON.stringify({ jsonrpc: '2.0', id: body.id, result: { protocolVersion: '2025-11-25' } }),
          { status: 200, headers: { 'Content-Type': 'application/json', 'Mcp-Session-Id': sid } },
        );
      }
      if (body.method === 'notifications/initialized') {
        return new Response('', { status: 202 });
      }
      if (body.method === 'ping' && !pingFailedOnce) {
        pingFailedOnce = true;
        await fs.writeFile(discoveryPath, JSON.stringify(newRec), 'utf8');
        throw Object.assign(new Error('fetch failed: ECONNREFUSED'), { code: 'ECONNREFUSED' });
      }
      if (body.method === 'tools/call' && url.includes('46102') && headers.get('authorization') === 'Bearer new-tok') {
        return new Response(JSON.stringify({ jsonrpc: '2.0', id: body.id, result: { ok: true } }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ jsonrpc: '2.0', id: body.id, result: { pong: true } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    const stdin = new PassThrough();
    const stdout = new PassThrough();
    const chunks: string[] = [];
    stdout.on('data', (c) => chunks.push(c.toString('utf8')));

    const proxyPromise = runMcpStdioProxy({
      discoveryPath,
      spawnFn: vi.fn() as unknown as SpawnFn,
      fetchFn: fetchSpy as unknown as typeof fetch,
      inputStream: stdin,
      outputStream: stdout,
      errorStream: new PassThrough(),
    });

    stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25' } }) + '\n');
    stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
    stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'ping' }) + '\n');
    stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'records_query', arguments: {} } }) + '\n');
    stdin.end();
    await proxyPromise;

    const outputs = chunks.join('').trim().split('\n').map((l) => JSON.parse(l) as { id: number; result?: unknown; error?: unknown });
    expect(outputs).toHaveLength(3);
    expect(outputs[1]).toMatchObject({ id: 2, result: { pong: true } });
    expect(outputs[2]).toMatchObject({ id: 3, result: { ok: true } });
    expect(callTrace.some((t) => t.startsWith('initialize:http://127.0.0.1:46102/mcp:Bearer new-tok:'))).toBe(true);
    expect(callTrace.some((t) => t.startsWith('DELETE:http://127.0.0.1:46102/mcp:sess-new'))).toBe(true);
  });

  it('mcpStdioProxy recreates session on HTTP 404 or 401 and retries the request once', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'lm-proxy-404-'));
    tempDirs.push(tmpDir);
    const discoveryPath = path.join(tmpDir, 'bridge-discovery.json');
    await fs.writeFile(
      discoveryPath,
      JSON.stringify({
        pid: process.pid,
        port: 46103,
        host: '127.0.0.1',
        mode: 'gui',
        token: 'tok-v1',
        protocolVersion: '2025-11-25',
        startedAt: NOW_ISO,
      }),
      'utf8',
    );

    let initCount = 0;
    let firstPingReturned404 = false;
    const fetchSpy = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      const headers = new Headers(init?.headers);
      if (url.endsWith('/health')) {
        return new Response(JSON.stringify({
          ok: true,
          status: 'ok',
          protocolVersion: '2025-11-25',
          pid: process.pid,
        }), { status: 200 });
      }
      if (init?.method === 'DELETE') {
        return new Response('', { status: 200 });
      }
      const body = JSON.parse(String(init?.body ?? '{}')) as { id?: number; method: string };
      if (body.method === 'initialize') {
        initCount += 1;
        return new Response(
          JSON.stringify({ jsonrpc: '2.0', id: body.id, result: { protocolVersion: '2025-11-25' } }),
          { status: 200, headers: { 'Content-Type': 'application/json', 'Mcp-Session-Id': `s-${initCount}` } },
        );
      }
      if (body.method === 'notifications/initialized') {
        return new Response('', { status: 202 });
      }
      if (body.method === 'ping' && !firstPingReturned404 && headers.get('mcp-session-id') === 's-1') {
        firstPingReturned404 = true;
        return new Response(JSON.stringify({ error: 'session expired' }), { status: 404 });
      }
      return new Response(JSON.stringify({ jsonrpc: '2.0', id: body.id, result: { session: headers.get('mcp-session-id') } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    const stdin = new PassThrough();
    const stdout = new PassThrough();
    const chunks: string[] = [];
    stdout.on('data', (c) => chunks.push(c.toString('utf8')));

    const proxyPromise = runMcpStdioProxy({
      discoveryPath,
      spawnFn: vi.fn() as unknown as SpawnFn,
      fetchFn: fetchSpy as unknown as typeof fetch,
      inputStream: stdin,
      outputStream: stdout,
      errorStream: new PassThrough(),
    });
    stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize' }) + '\n');
    stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'ping' }) + '\n');
    stdin.end();
    await proxyPromise;

    const outputs = chunks.join('').trim().split('\n').map((l) => JSON.parse(l) as { id: number; result?: { session?: string } });
    expect(outputs).toHaveLength(2);
    expect(outputs[1].result?.session).toBe('s-2');
    expect(initCount).toBe(2);
  });

  it('mcpServer enforces live scope downgrades and allowedGroups on active sessions', async () => {
    const harness = createInMemoryBridgeHarness();
    const mcpHandler = createMcpHttpHandler({
      executor: harness.executor,
      toolBus: harness.toolBus,
      defaultClientId: 'antigravity',
      defaultScope: 'write_r2_trusted_snapshot',
    });

    let currentScope: 'read' | 'write_r2_trusted_snapshot' = 'write_r2_trusted_snapshot';
    let currentAllowedGroups: Array<'all' | 'core' | 'wellness'> | undefined = undefined;
    const server = http.createServer(async (req, res) => {
      await mcpHandler.handleHttpRequest(req, res, {
        clientId: 'antigravity',
        scope: currentScope,
        ...(currentAllowedGroups ? { allowedGroups: currentAllowedGroups } : {}),
      });
    });
    activeServers.push(server);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const address = server.address();
    if (!address || typeof address === 'string') {
      throw new Error('Expected numeric port');
    }
    const baseUrl = `http://127.0.0.1:${address.port}/mcp`;

    const initRes = await fetch(baseUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { clientInfo: { name: 'antigravity' } } }),
    });
    const sessionId = initRes.headers.get('mcp-session-id')!;

    // Initially writable
    const okWriteRes = await fetch(baseUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Mcp-Session-Id': sessionId },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: { name: 'task_create', arguments: { title: '降权前任务', planDate: '2026-12-18' } },
      }),
    });
    expect(((await okWriteRes.json()) as { result: { isError?: boolean } }).result.isError).not.toBe(true);

    // Live downgrade to read on the SAME active session
    currentScope = 'read';
    const blockedWriteRes = await fetch(baseUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Mcp-Session-Id': sessionId },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: { name: 'task_create', arguments: { title: '降权后任务', planDate: '2026-12-18' } },
      }),
    });
    const blockedWriteJson = (await blockedWriteRes.json()) as { result: { isError: boolean; structuredContent: { errorCode: string } } };
    expect(blockedWriteJson.result.isError).toBe(true);
    expect(blockedWriteJson.result.structuredContent.errorCode).toBe('SCOPE_DENIED');

    const blockedBeginRes = await fetch(baseUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Mcp-Session-Id': sessionId },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 4,
        method: 'tools/call',
        params: { name: 'batch_begin', arguments: { summary: 'should block' } },
      }),
    });
    const blockedBeginJson = (await blockedBeginRes.json()) as { result: { isError: boolean; structuredContent: { errorCode: string } } };
    expect(blockedBeginJson.result.isError).toBe(true);
    expect(blockedBeginJson.result.structuredContent.errorCode).toBe('SCOPE_DENIED');

    // Enforce allowedGroups on both tools/list and tools/call
    currentScope = 'write_r2_trusted_snapshot';
    currentAllowedGroups = ['wellness'];
    const listRes = await fetch(baseUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Mcp-Session-Id': sessionId },
      body: JSON.stringify({ jsonrpc: '2.0', id: 5, method: 'tools/list', params: {} }),
    });
    const toolNames = ((await listRes.json()) as { result: { tools: Array<{ name: string }> } }).result.tools.map((t) => t.name);
    expect(toolNames).toContain('sleep_upsert');
    expect(toolNames).not.toContain('task_create');

    const grpBlockedRes = await fetch(baseUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Mcp-Session-Id': sessionId },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 6,
        method: 'tools/call',
        params: { name: 'task_create', arguments: { title: '跨组任务', planDate: '2026-12-18' } },
      }),
    });
    const grpBlockedJson = (await grpBlockedRes.json()) as { result: { isError: boolean; structuredContent: { errorCode: string } } };
    expect(grpBlockedJson.result.isError).toBe(true);
    expect(grpBlockedJson.result.structuredContent.errorCode).toBe('GROUP_FORBIDDEN');
  });

  it('mcpServer rejects cross-group calls before beginBatch, cleans up auto-batch on throw, surfaces commit failures, and rejects >2MiB bodies with 413', async () => {
    const harness = createInMemoryBridgeHarness();
    const beginSpy = vi.fn(harness.executor.beginBatch);
    const undoSpy = vi.fn(harness.executor.undoBatch);
    const executeSpy = vi.fn(harness.executor.executeTool);
    const commitSpy = vi.fn(harness.executor.commitBatch);

    const mcpHandler = createMcpHttpHandler({
      executor: {
        ...harness.executor,
        beginBatch: beginSpy,
        undoBatch: undoSpy,
        executeTool: executeSpy,
        commitBatch: commitSpy,
      },
      toolBus: harness.toolBus,
      defaultClientId: 'codex',
      defaultScope: 'write_r2_trusted_snapshot',
    });

    const server = http.createServer(async (req, res) => {
      await mcpHandler.handleHttpRequest(req, res, { tokenType: 'master' });
    });
    activeServers.push(server);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const address = server.address();
    if (!address || typeof address === 'string') {
      throw new Error('Expected numeric port');
    }
    const baseUrl = `http://127.0.0.1:${address.port}/mcp`;

    // 1. /mcp?group=focus calling notes_update_note -> GROUP_FORBIDDEN with 0 beginBatch calls
    const focusInit = await fetch(`${baseUrl}?group=focus`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { clientInfo: { name: 'codex' } } }),
    });
    const focusSessionId = focusInit.headers.get('mcp-session-id')!;
    const crossGroupRes = await fetch(`${baseUrl}?group=focus`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Mcp-Session-Id': focusSessionId },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: { name: 'notes_update_note', arguments: { relativePath: 'a.md', content: 'x' } },
      }),
    });
    const crossGroupJson = (await crossGroupRes.json()) as { result: { isError: boolean; structuredContent: { errorCode: string } } };
    expect(crossGroupJson.result.isError).toBe(true);
    expect(crossGroupJson.result.structuredContent.errorCode).toBe('GROUP_FORBIDDEN');
    expect(beginSpy).not.toHaveBeenCalled();

    // 2. executeTool throwing inside autoCreatedBatch -> undoBatch cleans up, returns structured isError
    executeSpy.mockRejectedValueOnce(new Error('executor exploded'));
    const throwRes = await fetch(`${baseUrl}?group=all`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: { name: 'task_create', arguments: { title: 'boom', planDate: '2026-12-18' } },
      }),
    });
    const throwJson = (await throwRes.json()) as { result: { isError: boolean; structuredContent: { errorCode: string; ok: boolean; undoAvailable: boolean } } };
    expect(throwJson.result.isError).toBe(true);
    expect(throwJson.result.structuredContent).toMatchObject({
      ok: false,
      errorCode: 'TOOL_EXCEPTION',
      undoAvailable: false,
    });
    expect(undoSpy).toHaveBeenCalledTimes(1);

    // 3. commitBatch failure inside autoCreatedBatch -> surfaces isError: true & COMMIT_FAILED
    commitSpy.mockResolvedValueOnce({
      ok: false,
      batchId: 'b-fail',
      errorCode: 'COMMIT_FAILED',
      errorMessage: '提交失败',
    });
    const commitFailRes = await fetch(`${baseUrl}?group=all`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 4,
        method: 'tools/call',
        params: { name: 'task_create', arguments: { title: 'commit fail', planDate: '2026-12-18' } },
      }),
    });
    const commitFailJson = (await commitFailRes.json()) as { result: { isError: boolean; structuredContent: { ok: boolean; errorCode: string; undoAvailable: boolean } } };
    expect(commitFailJson.result.isError).toBe(true);
    expect(commitFailJson.result.structuredContent).toMatchObject({
      ok: false,
      errorCode: 'COMMIT_FAILED',
      undoAvailable: false,
    });

    // 4. Body exceeding 2 MiB -> HTTP 413
    const hugeBody = JSON.stringify({
      jsonrpc: '2.0',
      id: 5,
      method: 'ping',
      params: { pad: 'a'.repeat(2 * 1024 * 1024 + 128) },
    });
    const hugeRes = await fetch(baseUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: hugeBody,
    });
    expect(hugeRes.status).toBe(413);
  });

  it('mcpServer isolates internalOnly meta-tools from tools/list and blocks them with TOOL_FORBIDDEN on tools/call', async () => {
    const harness = createInMemoryBridgeHarness();
    const internalTools = [
      {
        definition: {
          name: 'skills.load',
          description: 'internal skill load',
          parameters: { type: 'object', properties: { name: { type: 'string' } } },
        },
        riskTier: 'read' as const,
        readOnly: true,
        internalOnly: true,
        execute: async () => ({ kind: 'ok' as const, data: {}, summary: 'loaded' }),
      },
      {
        definition: {
          name: 'skills.read_reference',
          description: 'internal skill ref',
          parameters: { type: 'object', properties: {} },
        },
        riskTier: 'read' as const,
        readOnly: true,
        internalOnly: true,
        execute: async () => ({ kind: 'ok' as const, data: {}, summary: 'ref' }),
      },
      {
        definition: {
          name: 'tools.load_extra',
          description: 'internal extra tool loader',
          parameters: { type: 'object', properties: {} },
        },
        riskTier: 'read' as const,
        readOnly: true,
        internalOnly: true,
        execute: async () => ({ kind: 'ok' as const, data: {}, summary: 'extra' }),
      },
      {
        definition: {
          name: 'system.custom_internal',
          description: 'custom internal meta tool',
          parameters: { type: 'object', properties: {} },
        },
        riskTier: 'read' as const,
        readOnly: true,
        internalOnly: true,
        execute: async () => ({ kind: 'ok' as const, data: {}, summary: 'custom' }),
      },
    ];
    const extendedBus = createAgentToolRegistry([
      ...createReadTools({ getSnapshot: harness.getDb, now: () => NOW_ISO }),
      ...internalTools,
    ]);

    // Test both toolBus mode AND listToolDefinitions/getTool mode (like main.ts)
    for (const mode of ['toolBus', 'listCallback'] as const) {
      const mcpHandler = createMcpHttpHandler(
        mode === 'toolBus'
          ? {
              executor: harness.executor,
              toolBus: extendedBus,
              defaultClientId: 'codex',
              defaultScope: 'write_r2_trusted_snapshot',
            }
          : {
              executor: harness.executor,
              listToolDefinitions: () => extendedBus.listDefinitions(),
              getTool: (name) => extendedBus.getTool(name),
              defaultClientId: 'codex',
              defaultScope: 'write_r2_trusted_snapshot',
            },
      );

      const server = http.createServer(async (req, res) => {
        await mcpHandler.handleHttpRequest(req, res);
      });
      activeServers.push(server);
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
      const address = server.address();
      if (!address || typeof address === 'string') {
        throw new Error('Expected numeric port');
      }
      const baseUrl = `http://127.0.0.1:${address.port}/mcp`;

      const listRes = await fetch(baseUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
      });
      const listedNames = (
        (await listRes.json()) as { result: { tools: Array<{ name: string }> } }
      ).result.tools.map((t) => t.name);

      expect(listedNames).toContain('records_query');
      expect(listedNames).not.toContain('skills_load');
      expect(listedNames).not.toContain('skills_read_reference');
      expect(listedNames).not.toContain('tools_load_extra');
      expect(listedNames).not.toContain('system_custom_internal');

      for (const blockedName of [
        'skills.load',
        'skills_load',
        'skills.read_reference',
        'skills_read_reference',
        'tools.load_extra',
        'tools_load_extra',
        'system.custom_internal',
        'system_custom_internal',
      ]) {
        const callRes = await fetch(baseUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: 2,
            method: 'tools/call',
            params: { name: blockedName, arguments: {} },
          }),
        });
        const callJson = (await callRes.json()) as {
          result: { isError: boolean; structuredContent: { ok: boolean; errorCode: string } };
        };
        expect(callJson.result.isError, `expected isError for ${blockedName} (${mode})`).toBe(true);
        expect(callJson.result.structuredContent).toMatchObject({
          ok: false,
          errorCode: 'TOOL_FORBIDDEN',
        });
      }
      mcpHandler.close();
    }
  });

  it('mcpServer delegates single-step auto-batch directly to leaseManager when executor.handlesAutoBatch is true', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'lm-mcp-lease-auto-'));
    tempDirs.push(tmpDir);
    let db = normalizeStoredDBSnapshot(createSeedDb());
    let seq = 0;

    const toolBus = createAgentToolRegistry([
      ...createReadTools({ getSnapshot: () => db, now: () => NOW_ISO }),
      ...createWriteTools({
        getSnapshot: () => db,
        mutateDB: async (mutator) => {
          const draft = structuredClone(db);
          const { changedKeys, result } = mutator(draft);
          if (changedKeys.length > 0) {
            db = normalizeStoredDBSnapshot(draft);
          }
          return result;
        },
        createId: () => `lm-auto-${++seq}`,
        now: () => NOW_ISO,
      }),
    ]);

    const auditStore = createExternalAuditStore({ getUserDataDir: () => tmpDir });
    const snapshotService = createExternalSnapshotService({
      getUserDataDir: () => tmpDir,
      getDBData: () => db,
      setDBData: async (next) => {
        db = normalizeStoredDBSnapshot(next);
      },
    });
    const batchUndoManager = createBatchUndoManager({
      auditStore,
      snapshotService,
      mutateDB: async (mutator) => {
        const draft = structuredClone(db);
        const { changedKeys, result } = mutator(draft);
        if (changedKeys.length > 0) {
          db = normalizeStoredDBSnapshot(draft);
        }
        return result;
      },
      getDBData: () => db,
    });
    const leaseManager = createExternalAgentLeaseManager({
      auditStore,
      snapshotService,
      batchUndoManager,
      focusDeferralTray: createFocusDeferralTray({ persistFocusSession: async () => undefined }),
      executeToolCall: (call, ctx) => toolBus.executeToolCall(call, ctx),
      getToolMeta: (name) => {
        const tool = toolBus.getTool(name);
        return tool
          ? { readOnly: tool.readOnly, riskTier: tool.riskTier, internalOnly: tool.internalOnly }
          : undefined;
      },
      getDBData: () => db,
    });

    const beginSpy = vi.spyOn(leaseManager, 'beginBatch');
    const commitSpy = vi.spyOn(leaseManager, 'commitBatch');
    const mcpHandler = createMcpHttpHandler({
      executor: leaseManager,
      toolBus,
      defaultClientId: 'codex',
      defaultScope: 'write_r2_trusted_snapshot',
    });

    const server = http.createServer(async (req, res) => {
      await mcpHandler.handleHttpRequest(req, res, { tokenType: 'master' });
    });
    activeServers.push(server);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const address = server.address();
    if (!address || typeof address === 'string') {
      throw new Error('Expected numeric port');
    }
    const baseUrl = `http://127.0.0.1:${address.port}/mcp`;

    try {
      const writeRes = await fetch(baseUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: {
            name: 'task_create',
            arguments: { title: '租约器原生自动批次任务', planDate: '2026-12-18' },
          },
        }),
      });
      const writeJson = (await writeRes.json()) as {
        result: {
          isError?: boolean;
          structuredContent: { ok: boolean; batchId: string; undoAvailable: boolean };
        };
      };
      expect(writeJson.result.isError).not.toBe(true);
      expect(writeJson.result.structuredContent.ok).toBe(true);
      expect(writeJson.result.structuredContent.batchId).toBeTruthy();
      expect(writeJson.result.structuredContent.undoAvailable).toBe(true);
      // mcpServer must NOT double-wrap with beginBatch/commitBatch when leaseManager.handlesAutoBatch === true
      expect(beginSpy).not.toHaveBeenCalled();
      expect(commitSpy).not.toHaveBeenCalled();
      expect(db.tasks.some((t) => t.title === '租约器原生自动批次任务')).toBe(true);

      // batch_undo cleanly rolls back the auto-created batch
      const undoRes = await fetch(baseUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 2,
          method: 'tools/call',
          params: {
            name: 'batch_undo',
            arguments: { batchId: writeJson.result.structuredContent.batchId },
          },
        }),
      });
      const undoJson = (await undoRes.json()) as {
        result: { isError?: boolean; structuredContent: { ok: boolean } };
      };
      expect(undoJson.result.isError).not.toBe(true);
      expect(undoJson.result.structuredContent.ok).toBe(true);
      expect(db.tasks.some((t) => t.title === '租约器原生自动批次任务')).toBe(false);
    } finally {
      mcpHandler.close();
      leaseManager.dispose();
    }
  });

  it('SHELL-6: mcpStdioProxy sends X-LM-Client-Id on shutdown DELETE /mcp so bridgeServer closes the session instead of returning 403', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'lm-shell6-proxy-'));
    tempDirs.push(tmpDir);

    const harness = createInMemoryBridgeHarness();
    const authManager = createBridgeAuthManager();
    const mcpHandler = createMcpHttpHandler({
      executor: harness.executor,
      toolBus: harness.toolBus,
      resolveClientPolicy: (clientId) => authManager.getClientPolicy(clientId),
    });

    const bridgeServer = createExternalBridgeServer({
      userDataDir: tmpDir,
      mode: 'gui',
      authManager,
      executor: harness.executor,
      mcpHandler: (req, res, ctx) =>
        mcpHandler.handleHttpRequest(req, res, {
          clientId: ctx.clientId,
          scope: ctx.scope,
          allowedGroups: ctx.allowedGroups,
        }),
    });

    const started = await bridgeServer.start();
    const observedDeleteStatuses: number[] = [];
    const observedDeleteClientIds: Array<string | null> = [];
    let capturedSessionId: string | null = null;

    const trackingFetch: typeof fetch = async (input, init) => {
      const response = await fetch(input, init);
      const url = String(input);
      if (url.includes('/mcp')) {
        const returnedSid = response.headers.get('mcp-session-id');
        if (returnedSid) {
          capturedSessionId = returnedSid;
        }
        if (init?.method === 'DELETE') {
          observedDeleteStatuses.push(response.status);
          observedDeleteClientIds.push(new Headers(init.headers).get('x-lm-client-id'));
        }
      }
      return response;
    };

    try {
      const stdin = new PassThrough();
      const stdout = new PassThrough();
      const stderr = new PassThrough();

      const proxyPromise = runMcpStdioProxy({
        discoveryPath: started.discoveryPath,
        userDataDir: tmpDir,
        clientId: 'codex',
        scope: 'write_r1',
        fetchFn: trackingFetch,
        inputStream: stdin,
        outputStream: stdout,
        errorStream: stderr,
      });

      stdin.write(
        `${JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'initialize',
          params: { protocolVersion: '2025-11-25', clientInfo: { name: 'codex', version: '1.0.0' } },
        })}\n`,
      );
      stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'ping' })}\n`);
      stdin.end();

      await proxyPromise;

      expect(capturedSessionId).toBeTruthy();
      expect(observedDeleteClientIds).toEqual(['codex']);
      expect(observedDeleteStatuses).toEqual([200]);

      // Confirm session was genuinely closed on mcpServer (not leaked via 403)
      const afterCloseRes = await fetch(`${started.baseUrl}/mcp`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${started.token}`,
          'Content-Type': 'application/json',
          'X-LM-Client-Id': 'codex',
          'Mcp-Session-Id': capturedSessionId!,
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'ping' }),
      });
      expect(afterCloseRes.status).toBe(404);
    } finally {
      mcpHandler.close();
      await bridgeServer.stop();
    }
  });

  it('EXT-1: ships ESM lm-cli.mjs and runs packaged app.asar.unpacked/bin/lm.mjs --help from typeless tmpdir with zero stderr warnings', async () => {
    const repoRoot = resolvePackageRoot(import.meta.url);
    const pkgRaw = await fs.readFile(path.join(repoRoot, 'package.json'), 'utf8');
    const pkg = JSON.parse(pkgRaw) as { build?: { files?: string[]; asarUnpack?: string[] } };
    expect(pkg.build?.files).toContain('dist-cli/**/*');
    expect(pkg.build?.asarUnpack).toContain('dist-cli/**/*');
    expect(pkg.build?.asarUnpack?.some((entry) => entry.startsWith('dist-electron/'))).toBe(false);
    expect(pkg.build?.asarUnpack).not.toContain('dist-electron/lm-cli.js');

    const buildScriptSrc = await fs.readFile(path.join(repoRoot, 'scripts', 'build-cli.mjs'), 'utf8');
    const binSrc = await fs.readFile(path.join(repoRoot, 'bin', 'lm.mjs'), 'utf8');
    expect(buildScriptSrc).toContain('lm-cli.mjs');
    expect(binSrc).toContain('lm-cli.mjs');

    const builtBundlePath = path.join(repoRoot, 'dist-cli', 'lm-cli.mjs');
    const hasBundle = await fs
      .access(builtBundlePath)
      .then(() => true)
      .catch(() => false);
    if (!hasBundle) {
      const buildRes = spawnSync(process.execPath, [path.join(repoRoot, 'scripts', 'build-cli.mjs')], {
        cwd: repoRoot,
        encoding: 'utf8',
      });
      expect(buildRes.status).toBe(0);
    }

    const tmpRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'lm-ext1-pkg-'));
    tempDirs.push(tmpRoot);
    const unpackedDir = path.join(tmpRoot, 'app.asar.unpacked');
    await fs.mkdir(path.join(unpackedDir, 'bin'), { recursive: true });
    await fs.mkdir(path.join(unpackedDir, 'dist-cli'), { recursive: true });
    await fs.copyFile(path.join(repoRoot, 'bin', 'lm.mjs'), path.join(unpackedDir, 'bin', 'lm.mjs'));
    await fs.copyFile(builtBundlePath, path.join(unpackedDir, 'dist-cli', 'lm-cli.mjs'));

    const runRes = spawnSync(
      process.execPath,
      [path.join(unpackedDir, 'bin', 'lm.mjs'), '--help'],
      { cwd: tmpRoot, encoding: 'utf8' },
    );
    expect(runRes.status).toBe(0);
    expect(runRes.stderr.trim()).toBe('');
    expect(runRes.stdout).toContain('青竹（LifeManager）外部桌面协同 CLI');
    expect(runRes.stdout).toContain('--force');
  });

  it('EXT-3: lm query --search and --keyword map to records.query keyword against real createReadTools + toolRegistry', async () => {
    const seedDb = createSeedDb();
    seedDb.tasks.push({
      id: 't-2',
      title: '购买牛奶与水果',
      status: 'todo',
      scene: 'life',
      quadrant: 'q3',
      planDate: '2026-12-18',
      startDate: '2026-12-18',
      dateMode: 'single',
      isDailyPlan: false,
      timeSpent: 0,
      createdAt: NOW_ISO,
      updatedAt: NOW_ISO,
    });

    const registry = createAgentToolRegistry([
      ...createReadTools({ getSnapshot: () => seedDb }),
    ]);

    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'lm-ext3-query-'));
    tempDirs.push(tmpDir);
    const bridgeServer = createExternalBridgeServer({
      userDataDir: tmpDir,
      masterToken: 'ext3-tok',
      executor: {
        executeTool: async (req) => {
          const outcome = await registry.executeToolCall(
            { id: 'c1', name: req.toolName, args: req.args },
            { runId: 'r1', sessionId: 's1', nowIso: NOW_ISO, userInput: req.toolName },
          );
          if (outcome.kind !== 'ok') {
            return {
              ok: false,
              toolName: req.toolName,
              riskLevel: 'R0',
              outcome,
              undoAvailable: false,
              errorCode: outcome.kind === 'blocked' ? outcome.code : 'TOOL_FAILED',
              errorMessage: outcome.kind === 'blocked' ? outcome.message : 'failed',
            };
          }
          return {
            ok: true,
            toolName: req.toolName,
            riskLevel: 'R0',
            outcome,
            undoAvailable: false,
          };
        },
        beginBatch: async () => ({ ok: true, batchId: 'b1' }),
        commitBatch: async (batchId) => ({ ok: true, batchId }),
        undoBatch: async (batchId) => ({ ok: true, batchId }),
        getStatus: async () => ({
          running: true,
          mode: 'gui',
          host: '127.0.0.1',
          port: 0,
          protocolVersion: '2025-11-25',
          startedAt: NOW_ISO,
          idleTimeoutMs: 300_000,
          leaseState: {
            mode: 'idle',
            leaseId: null,
            batchId: null,
            clientId: null,
            readCountActive: 0,
            deferredFocusCount: 0,
          },
          clientPolicies: {} as ExternalBridgeStatusSnapshot['clientPolicies'],
          recentBatches: [],
        }),
        getLeaseState: () => ({
          mode: 'idle',
          leaseId: null,
          batchId: null,
          clientId: null,
          readCountActive: 0,
          deferredFocusCount: 0,
        }),
      },
    });
    const started = await bridgeServer.start();
    try {
      const out1: string[] = [];
      const err1: string[] = [];
      const code1 = await runCli(
        ['query', '--collection', 'tasks', '--search', '汇报', '--json'],
        {
          ensureBridgeOnline: async () => ({
            pid: process.pid,
            port: started.port,
            host: '127.0.0.1',
            mode: 'gui',
            token: started.token,
            protocolVersion: '2025-11-25',
            startedAt: NOW_ISO,
          }),
          stdout: (t) => out1.push(t),
          stderr: (t) => err1.push(t),
        },
      );
      expect(code1, err1.join('')).toBe(CLI_EXIT_CODES.SUCCESS);
      const parsed1 = JSON.parse(out1.join('')) as {
        ok: boolean;
        outcome?: { kind: string; data?: { items?: Array<{ title: string }> } };
      };
      expect(parsed1.ok).toBe(true);
      expect(parsed1.outcome?.data?.items?.map((t) => t.title)).toEqual(['准备周会汇报']);

      const out2: string[] = [];
      const code2 = await runCli(
        ['query', '--collection', 'tasks', '--keyword', '牛奶', '--json'],
        {
          ensureBridgeOnline: async () => ({
            pid: process.pid,
            port: started.port,
            host: '127.0.0.1',
            mode: 'gui',
            token: started.token,
            protocolVersion: '2025-11-25',
            startedAt: NOW_ISO,
          }),
          stdout: (t) => out2.push(t),
          stderr: () => undefined,
        },
      );
      expect(code2).toBe(CLI_EXIT_CODES.SUCCESS);
      const parsed2 = JSON.parse(out2.join('')) as {
        ok: boolean;
        outcome?: { data?: { items?: Array<{ title: string }> } };
      };
      expect(parsed2.outcome?.data?.items?.map((t) => t.title)).toEqual(['购买牛奶与水果']);
    } finally {
      await bridgeServer.stop();
    }
  });

  it('EXT-4: lm batch undo and lm --undo support --force (in any position) and return CONFLICT_OR_LOCKED on POST_BATCH_CONFLICT', async () => {
    const seenBodies: Array<Record<string, unknown>> = [];
    const fakeBridge: BridgeDiscoveryRecord = {
      pid: process.pid,
      port: 47777,
      host: '127.0.0.1',
      mode: 'gui',
      token: 'tok-ext4',
      protocolVersion: '2025-11-25',
      startedAt: NOW_ISO,
    };
    const fetchSpy = vi.fn(async (_input: string | URL | Request, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      seenBodies.push(body);
      if (body.force === true) {
        return new Response(JSON.stringify({ ok: true, batchId: body.batchId }), { status: 200 });
      }
      return new Response(
        JSON.stringify({
          ok: false,
          conflict: true,
          batchId: body.batchId,
          errorCode: 'POST_BATCH_CONFLICT',
          errorMessage: '检测到后续修改，请传入 force: true 重试。',
        }),
        { status: 409 },
      );
    });

    const outConflict: string[] = [];
    const conflictCode = await runCli(['batch', 'undo', 'batch-ext4', '--json'], {
      ensureBridgeOnline: async () => fakeBridge,
      fetchFn: fetchSpy as unknown as typeof fetch,
      stdout: (t) => outConflict.push(t),
      stderr: () => undefined,
    });
    expect(conflictCode).toBe(CLI_EXIT_CODES.CONFLICT_OR_LOCKED);
    expect(JSON.parse(outConflict.join(''))).toMatchObject({
      ok: false,
      conflict: true,
      errorCode: 'POST_BATCH_CONFLICT',
    });

    // `lm batch undo --force batch-ext4` must treat --force as boolean flag (not consume batchId!)
    const codeBatchForce = await runCli(['batch', 'undo', '--force', 'batch-ext4', '--json'], {
      ensureBridgeOnline: async () => fakeBridge,
      fetchFn: fetchSpy as unknown as typeof fetch,
      stdout: () => undefined,
      stderr: () => undefined,
    });
    expect(codeBatchForce).toBe(CLI_EXIT_CODES.SUCCESS);

    // `lm --undo batch-ext4 --force`
    const codeShorthandForce = await runCli(['--undo', 'batch-ext4', '--force', '--json'], {
      ensureBridgeOnline: async () => fakeBridge,
      fetchFn: fetchSpy as unknown as typeof fetch,
      stdout: () => undefined,
      stderr: () => undefined,
    });
    expect(codeShorthandForce).toBe(CLI_EXIT_CODES.SUCCESS);

    expect(seenBodies).toEqual([
      { batchId: 'batch-ext4' },
      { batchId: 'batch-ext4', force: true },
      { batchId: 'batch-ext4', force: true },
    ]);
  });

  it('EXT-5: mcpStdioProxy never replays mutating tools/call on AbortError or ECONNRESET and cancels discarded 401/404 response bodies', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'lm-ext5-proxy-'));
    tempDirs.push(tmpDir);
    const discoveryPath = path.join(tmpDir, 'bridge-discovery.json');
    await fs.writeFile(
      discoveryPath,
      JSON.stringify({
        pid: process.pid,
        port: 46201,
        host: '127.0.0.1',
        mode: 'gui',
        token: 'tok-ext5',
        protocolVersion: '2025-11-25',
        startedAt: NOW_ISO,
      }),
      'utf8',
    );

    let abortToolCalls = 0;
    let resetToolCalls = 0;
    let cancelled401Body = false;
    let firstPing401 = true;

    const fetchSpy = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/health')) {
        return new Response(JSON.stringify({
          ok: true,
          status: 'ok',
          protocolVersion: '2025-11-25',
          pid: process.pid,
        }), { status: 200 });
      }
      if (init?.method === 'DELETE') {
        return new Response('', { status: 200 });
      }
      const body = JSON.parse(String(init?.body ?? '{}')) as {
        id?: number;
        method: string;
        params?: { name?: string };
      };
      if (body.method === 'initialize') {
        return new Response(
          JSON.stringify({ jsonrpc: '2.0', id: body.id, result: { protocolVersion: '2025-11-25' } }),
          { status: 200, headers: { 'Content-Type': 'application/json', 'Mcp-Session-Id': 's-ext5' } },
        );
      }
      if (body.method === 'notifications/initialized') {
        return new Response('', { status: 202 });
      }
      if (body.method === 'ping' && firstPing401) {
        firstPing401 = false;
        const stream = new ReadableStream({
          start(controller) {
            controller.enqueue(new TextEncoder().encode('unauthorized'));
          },
          cancel() {
            cancelled401Body = true;
          },
        });
        return new Response(stream, { status: 401 });
      }
      if (body.method === 'tools/call' && body.params?.name === 'task_create') {
        abortToolCalls += 1;
        const abortErr = new Error('The operation was aborted');
        abortErr.name = 'AbortError';
        throw abortErr;
      }
      if (body.method === 'tools/call' && body.params?.name === 'diet_create') {
        resetToolCalls += 1;
        const resetErr = Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' });
        throw resetErr;
      }
      return new Response(JSON.stringify({ jsonrpc: '2.0', id: body.id, result: { pong: true } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    const stdin = new PassThrough();
    const stdout = new PassThrough();
    const chunks: string[] = [];
    stdout.on('data', (c) => chunks.push(c.toString('utf8')));

    const proxyPromise = runMcpStdioProxy({
      discoveryPath,
      spawnFn: vi.fn() as unknown as SpawnFn,
      fetchFn: fetchSpy as unknown as typeof fetch,
      inputStream: stdin,
      outputStream: stdout,
      errorStream: new PassThrough(),
    });

    stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize' })}\n`);
    stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'ping' })}\n`);
    stdin.write(
      `${JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'task_create', arguments: { title: 't1' } } })}\n`,
    );
    stdin.write(
      `${JSON.stringify({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'diet_create', arguments: { food: 'apple' } } })}\n`,
    );
    stdin.end();
    await proxyPromise;

    const outputs = chunks
      .join('')
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l) as { id: number; result?: unknown; error?: { code: number } });
    expect(cancelled401Body).toBe(true);
    expect(outputs.find((o) => o.id === 2)?.result).toEqual({ pong: true });
    expect(abortToolCalls).toBe(1);
    expect(resetToolCalls).toBe(1);
    expect(outputs.find((o) => o.id === 3)?.error).toBeDefined();
    expect(outputs.find((o) => o.id === 4)?.error).toBeDefined();
  });

  it('EXT-6 & EXT-9: MCP dry-run works under read scope, session requestedScope prevents escalation, and disabled clients are blocked on resources/prompts', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'lm-ext9-mcp-'));
    tempDirs.push(tmpDir);
    const seedDb = createSeedDb();
    const registry = createAgentToolRegistry([
      ...createReadTools({ getSnapshot: () => seedDb }),
      ...createWriteTools({
        getSnapshot: () => seedDb,
        mutateDB: async (mutator) => mutator(seedDb).result,
      }),
    ]);

    const auditStore = createExternalAuditStore({ getUserDataDir: () => tmpDir });
    const snapshotService = createExternalSnapshotService({ getUserDataDir: () => tmpDir });
    const batchUndoManager = createBatchUndoManager({ auditStore, snapshotService });
    const focusDeferralTray = createFocusDeferralTray({ persistFocusSession: async () => undefined });
    const leaseManager = createExternalAgentLeaseManager({
      auditStore,
      snapshotService,
      batchUndoManager,
      focusDeferralTray,
      executeToolCall: (call, ctx) => registry.executeToolCall(call, ctx),
      getToolMeta: (toolName) => {
        const t = registry.getTool(toolName);
        return t ? { readOnly: t.readOnly || t.riskTier === 'read', riskTier: t.riskTier } : undefined;
      },
      executeDryRun: async (req) => ({
        dryRun: true,
        toolName: req.toolName,
        riskLevel: 'R1',
        willRequireLease: true,
        affectedCollections: ['tasks'],
        affectedPaths: [],
        summary: '【预演·未落盘】将创建任务',
        diffs: [],
      }),
    });

    let claudeEnabled = true;
    const mcpHandler = createMcpHttpHandler({
      executor: leaseManager,
      toolBus: registry,
      defaultClientId: 'master',
      defaultScope: 'write_r2_trusted_snapshot',
      resolveClientPolicy: (clientId) => ({
        clientId,
        enabled: clientId === 'claude' ? claudeEnabled : true,
        scope: 'write_r2_trusted_snapshot',
        updatedAt: NOW_ISO,
      }),
    });

    const server = http.createServer(async (req, res) => {
      await mcpHandler.handleHttpRequest(req, res, { tokenType: 'master' });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const address = server.address();
    const port = typeof address === 'object' && address ? address.port : 0;
    const mcpUrl = `http://127.0.0.1:${port}/mcp`;

    try {
      // 1. Initialize session with X-LM-Scope: read
      const initRes = await fetch(mcpUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-LM-Scope': 'read',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'initialize',
          params: { protocolVersion: '2025-11-25', clientInfo: { name: 'Claude', version: '1.0' } },
        }),
      });
      expect(initRes.status).toBe(200);
      const sid = initRes.headers.get('mcp-session-id')!;
      expect(sid).toBeTruthy();

      // 2. EXT-9: subsequent tools/call omitting X-LM-Scope MUST NOT escalate above session's initial `read` scope
      const escalateRes = await fetch(mcpUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Mcp-Session-Id': sid,
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 2,
          method: 'tools/call',
          params: { name: 'task_create', arguments: { title: '试图越权写入', planDate: '2026-12-18' } },
        }),
      });
      const escalateJson = (await escalateRes.json()) as {
        result: { isError?: boolean; structuredContent?: { errorCode?: string } };
      };
      expect(escalateJson.result.isError).toBe(true);
      expect(escalateJson.result.structuredContent?.errorCode).toBe('SCOPE_DENIED');

      // 3. AI-097: dry-run (`_dryRun: true`) under `read` scope is blocked on R1/R2 write tools
      const dryRunRes = await fetch(mcpUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Mcp-Session-Id': sid,
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 3,
          method: 'tools/call',
          params: {
            name: 'task_create',
            arguments: { title: '只读会话干跑预览', planDate: '2026-12-18', _dryRun: true },
          },
        }),
      });
      const dryRunJson = (await dryRunRes.json()) as {
        result: { isError?: boolean; structuredContent?: { ok?: boolean; errorCode?: string } };
      };
      expect(dryRunJson.result.isError).toBe(true);
      expect(dryRunJson.result.structuredContent?.ok).toBe(false);
      expect(dryRunJson.result.structuredContent?.errorCode).toBe('SCOPE_INSUFFICIENT');

      // 4. EXT-9: disable `claude` -> resources/list, resources/read, prompts/list, prompts/get MUST all reject (-32003)
      claudeEnabled = false;
      for (const reqBody of [
        { jsonrpc: '2.0', id: 4, method: 'resources/list', params: {} },
        { jsonrpc: '2.0', id: 5, method: 'resources/read', params: { uri: 'lifemanager://status/bridge' } },
        { jsonrpc: '2.0', id: 6, method: 'prompts/list', params: {} },
        { jsonrpc: '2.0', id: 7, method: 'prompts/get', params: { name: 'daily_planning', arguments: {} } },
      ]) {
        const res = await fetch(mcpUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Mcp-Session-Id': sid,
          },
          body: JSON.stringify(reqBody),
        });
        const json = (await res.json()) as { error?: { code: number } };
        expect(json.error?.code, `method ${reqBody.method} must reject disabled client`).toBe(-32003);
      }
    } finally {
      mcpHandler.close();
      leaseManager.dispose();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('EXT-12: ensureBridgeOnline overrides inherited LM_USER_DATA_DIR with explicit options.userDataDir', async () => {
    const dirA = await fs.mkdtemp(path.join(os.tmpdir(), 'lm-ext12-a-'));
    const dirB = await fs.mkdtemp(path.join(os.tmpdir(), 'lm-ext12-b-'));
    tempDirs.push(dirA, dirB);

    let spawnedEnv: Record<string, string | undefined> | undefined;
    const spawnSpy = vi.fn((_cmd: string, _args: string[], opts: { env?: Record<string, string | undefined> }) => {
      spawnedEnv = opts.env;
      const targetDiscovery = path.join(opts.env?.LM_USER_DATA_DIR ?? '', 'bridge-discovery.json');
      void fs.writeFile(
        targetDiscovery,
        JSON.stringify({
          pid: process.pid,
          port: 46312,
          host: '127.0.0.1',
          mode: 'headless',
          token: 'ext12-tok',
          protocolVersion: '2025-11-25',
          startedAt: NOW_ISO,
        }),
        'utf8',
      );
      return {
        pid: 99999,
        on: vi.fn(),
        unref: vi.fn(),
        kill: vi.fn(),
      };
    });

    const fetchSpy = vi.fn(async () => new Response(JSON.stringify({
      ok: true,
      status: 'ok',
      protocolVersion: '2025-11-25',
      pid: process.pid,
    }), { status: 200 }));
    const rec = await ensureBridgeOnline({
      userDataDir: dirB,
      env: { LM_USER_DATA_DIR: dirA },
      electronExecutable: 'electron-mock.exe',
      spawnFn: spawnSpy as unknown as SpawnFn,
      fetchFn: fetchSpy as unknown as typeof fetch,
      readyTimeoutMs: 2_000,
      pollIntervalMs: 10,
    });

    expect(spawnedEnv?.LM_USER_DATA_DIR).toBe(dirB);
    expect(rec.token).toBe('ext12-tok');
  });

  it('EXT-17: brackets bare IPv6 ::1 host in probeBridgeHealth, runMcpStdioProxy, and runCli without throwing Invalid URL', async () => {
    expect(formatUrlHost('::1')).toBe('[::1]');
    expect(formatUrlHost('[::1]')).toBe('[::1]');
    expect(formatUrlHost('127.0.0.1')).toBe('127.0.0.1');

    const seenUrls: string[] = [];
    const fetchSpy = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      seenUrls.push(url);
      if (url.endsWith('/health')) {
        return new Response(JSON.stringify({
          ok: true,
          status: 'ok',
          protocolVersion: '2025-11-25',
          pid: process.pid,
        }), { status: 200 });
      }
      if (url.endsWith('/v1/status')) {
        return new Response(JSON.stringify({ running: true, mode: 'gui' }), { status: 200 });
      }
      if (init?.method === 'DELETE') {
        return new Response('', { status: 200 });
      }
      return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { pong: true } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    const ipv6Record: BridgeDiscoveryRecord = {
      pid: process.pid,
      port: 46401,
      host: '::1',
      mode: 'gui',
      token: 'tok-ipv6',
      protocolVersion: '2025-11-25',
      startedAt: NOW_ISO,
    };

    const healthy = await probeBridgeHealth(ipv6Record, fetchSpy as unknown as typeof fetch);
    expect(healthy).toBe(true);

    const cliOut: string[] = [];
    const cliCode = await runCli(['status', '--json'], {
      ensureBridgeOnline: async () => ipv6Record,
      fetchFn: fetchSpy as unknown as typeof fetch,
      stdout: (t) => cliOut.push(t),
      stderr: () => undefined,
    });
    expect(cliCode).toBe(CLI_EXIT_CODES.SUCCESS);

    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'lm-ext17-ipv6-'));
    tempDirs.push(tmpDir);
    const discoveryPath = path.join(tmpDir, 'bridge-discovery.json');
    await fs.writeFile(discoveryPath, JSON.stringify(ipv6Record), 'utf8');

    const stdin = new PassThrough();
    const stdout = new PassThrough();
    const proxyPromise = runMcpStdioProxy({
      discoveryPath,
      fetchFn: fetchSpy as unknown as typeof fetch,
      inputStream: stdin,
      outputStream: stdout,
      errorStream: new PassThrough(),
    });
    stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' })}\n`);
    stdin.end();
    await proxyPromise;

    expect(seenUrls).toEqual(
      expect.arrayContaining([
        'http://[::1]:46401/health',
        'http://[::1]:46401/v1/status',
        'http://[::1]:46401/mcp',
      ]),
    );
  });

  it('AI-097: intersects ?group= on tools/call, hides/blocks batch tools when allowedGroups is empty, and passes clientId on auto-batch commit', async () => {
    const harness = createInMemoryBridgeHarness();
    const commitBatch = vi.fn(async (batchId: string, opts?: { clientId?: string }) => {
      void opts;
      return {
        ok: true,
        batchId,
        record: {
          batchId,
          clientId: 'codex',
          scope: 'write_r2_trusted_snapshot' as const,
          status: 'committed' as const,
          startedAt: '2026-12-27T10:00:00.000Z',
          summary: 'ok',
          hasFullSnapshot: true,
          entries: [],
          affectedCollections: [],
          affectedPaths: [],
          undoAvailable: true,
        },
      };
    });
    const beginBatch = vi.fn(async () => ({ ok: true, batchId: 'b-auto-1' }));
    const executeTool = vi.fn(async (req: { toolName: string }) => ({
      ok: true,
      toolName: req.toolName,
      riskLevel: 'R1' as const,
      undoAvailable: true,
      outcome: { kind: 'ok' as const, data: {}, summary: 'ok' },
    }));
    let allowedGroups: Array<'all' | 'core' | 'wellness'> | undefined = undefined;
    const mcpHandler = createMcpHttpHandler({
      executor: {
        ...harness.executor,
        handlesAutoBatch: false,
        beginBatch,
        commitBatch,
        undoBatch: vi.fn(async (batchId: string) => ({ ok: true, batchId })),
        executeTool,
      },
      toolBus: harness.toolBus,
      defaultClientId: 'codex',
      defaultScope: 'write_r2_trusted_snapshot',
    });

    const server = http.createServer(async (req, res) => {
      await mcpHandler.handleHttpRequest(req, res, {
        clientId: 'codex',
        scope: 'write_r2_trusted_snapshot',
        ...(allowedGroups !== undefined ? { allowedGroups } : {}),
      });
    });
    activeServers.push(server);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const address = server.address() as AddressInfo;
    const mcpUrl = `http://127.0.0.1:${address.port}/mcp`;

    const initRes = await fetch(`${mcpUrl}?group=all`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', clientInfo: { name: 'codex', version: '1' } } }),
    });
    const sid = initRes.headers.get('mcp-session-id')!;

    // Explicit ?group=notes narrows session group=all -> calling memory_search must be blocked
    const narrowBlockedRes = await fetch(`${mcpUrl}?group=notes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Mcp-Session-Id': sid },
      body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'memory_search', arguments: {} } }),
    });
    const narrowBlockedJson = (await narrowBlockedRes.json()) as { result: { isError?: boolean; structuredContent?: { errorCode?: string } } };
    expect(narrowBlockedJson.result.isError).toBe(true);
    expect(narrowBlockedJson.result.structuredContent?.errorCode).toBe('GROUP_FORBIDDEN');

    // Empty allowedGroups hides and blocks batch meta-tools
    allowedGroups = [];
    const listRes = await fetch(mcpUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Mcp-Session-Id': sid },
      body: JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/list', params: {} }),
    });
    const listJson = (await listRes.json()) as { result: { tools: Array<{ name: string }> } };
    expect(listJson.result.tools.map((t) => t.name)).toEqual([]);

    const batchBlockedRes = await fetch(mcpUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Mcp-Session-Id': sid },
      body: JSON.stringify({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'batch_begin', arguments: {} } }),
    });
    const batchBlockedJson = (await batchBlockedRes.json()) as { result: { isError?: boolean; structuredContent?: { errorCode?: string } } };
    expect(batchBlockedJson.result.isError).toBe(true);
    expect(batchBlockedJson.result.structuredContent?.errorCode).toBe('GROUP_FORBIDDEN');

    // Auto-batch commit passes { clientId: activeClientId }
    allowedGroups = undefined;
    const callRes = await fetch(mcpUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Mcp-Session-Id': sid },
      body: JSON.stringify({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'task_create', arguments: { title: 'auto' } } }),
    });
    const callJson = (await callRes.json()) as { result: { isError?: boolean } };
    expect(callJson.result.isError).not.toBe(true);
    expect(commitBatch).toHaveBeenCalledWith('b-auto-1', { clientId: 'codex' });
  });

  it('EXT-07: preserves bridge-discovery.json and avoids duplicate spawn when alive PID health probe times out', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'lm-ext07-busy-'));
    tempDirs.push(tmpDir);
    const discoveryPath = path.join(tmpDir, 'bridge-discovery.json');
    const record: BridgeDiscoveryRecord = {
      pid: process.pid,
      port: 47831,
      host: '127.0.0.1',
      mode: 'gui',
      token: 'alive-token',
      protocolVersion: '2025-11-25',
      startedAt: NOW_ISO,
      userDataDir: tmpDir,
    };
    await fs.writeFile(discoveryPath, JSON.stringify(record), 'utf8');

    const spawnSpy = vi.fn();
    const timeoutFetch = vi.fn(async () => {
      const err = new Error('The operation was aborted.');
      err.name = 'AbortError';
      throw err;
    });

    await expect(
      ensureBridgeOnline({
        discoveryPath,
        userDataDir: tmpDir,
        fetchFn: timeoutFetch as unknown as typeof fetch,
        spawnFn: spawnSpy as unknown as SpawnFn,
        sleepFn: async () => {},
      }),
    ).rejects.toThrow(/已保留发现文件/);

    expect(spawnSpy).not.toHaveBeenCalled();
    expect(timeoutFetch).toHaveBeenCalledTimes(3);
    const stillThere = await fs.readFile(discoveryPath, 'utf8');
    expect(JSON.parse(stillThere).pid).toBe(process.pid);
  });

  it('EXT-08 & EXT-12: returns -32600 for invalid elements/ids, -32602 for invalid params, 413 with Connection: close, 400 on bad URL, and fails closed on invalid scope', async () => {
    const harness = createInMemoryBridgeHarness();
    const mcpHandler = createMcpHttpHandler({
      executor: harness.executor,
      toolBus: harness.toolBus,
      defaultClientId: 'codex',
      defaultScope: 'write_r2_trusted_snapshot',
    });
    const server = http.createServer(async (req, res) => {
      await mcpHandler.handleHttpRequest(req, res, { tokenType: 'master' });
    });
    activeServers.push(server);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const { port } = server.address() as AddressInfo;
    const baseUrl = `http://127.0.0.1:${port}/mcp`;

    // 非法批处理元素 / id: null / 非法 id -> -32600（绝不回 202）
    const batchRes = await fetch(baseUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify([
        123,
        { jsonrpc: '2.0', id: null, method: 'ping' },
        { jsonrpc: '2.0', id: true, method: 'ping' },
        { jsonrpc: '2.0', id: 10, method: 'ping', params: 'not-object' },
      ]),
    });
    expect(batchRes.status).toBe(200);
    const batchJson = (await batchRes.json()) as Array<{ id: unknown; error?: { code: number } }>;
    expect(batchJson).toHaveLength(4);
    expect(batchJson[0]?.error?.code).toBe(-32600);
    expect(batchJson[1]?.error?.code).toBe(-32600);
    expect(batchJson[2]?.error?.code).toBe(-32600);
    expect(batchJson[3]?.error?.code).toBe(-32602);

    // 超 2MiB 请求返回 413 且带 Connection: close
    const oversized = JSON.stringify({ pad: 'a'.repeat(2 * 1024 * 1024 + 2048) });
    const tooLargeRes = await new Promise<{ status: number; connection: string }>((resolve, reject) => {
      const req = http.request(
        {
          host: '127.0.0.1',
          port,
          method: 'POST',
          path: '/mcp',
          headers: { 'Content-Type': 'application/json' },
        },
        (res) => {
          res.resume();
          res.on('end', () => {
            resolve({
              status: res.statusCode ?? 0,
              connection: String(res.headers.connection ?? '').toLowerCase(),
            });
          });
        },
      );
      req.on('error', reject);
      req.write(oversized);
      req.end();
    });
    expect(tooLargeRes.status).toBe(413);
    expect(tooLargeRes.connection).toBe('close');

    // 畸形 URL 回 400
    const badUrlRes = await new Promise<{ status: number }>((resolve, reject) => {
      const req = http.request(
        { host: '127.0.0.1', port, method: 'POST', path: 'http://[::1' },
        (res) => {
          res.resume();
          res.on('end', () => resolve({ status: res.statusCode ?? 0 }));
        },
      );
      req.on('error', reject);
      req.end();
    });
    expect(badUrlRes.status).toBe(400);

    // 非法 X-LM-Scope 必须收窄为 read，不得回退到宽默认权限
    const badScopeRes = await fetch(baseUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-LM-Scope': 'superadmin',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 21,
        method: 'tools/call',
        params: { name: 'task_create', arguments: { title: 'blocked' } },
      }),
    });
    const badScopeJson = (await badScopeRes.json()) as {
      result: { isError?: boolean; structuredContent?: { errorCode?: string } };
    };
    expect(badScopeJson.result.isError).toBe(true);
    expect(badScopeJson.result.structuredContent?.errorCode).toBe('SCOPE_DENIED');

    mcpHandler.close();
  });

  it('EXT-09 & EXT-12: returns -32603 per batch item on failure, keeps non-JSON HTTP 200 off stdout, and sends mcp-stdio --json startup error to stderr', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'lm-ext09-stdio-'));
    tempDirs.push(tmpDir);
    const discoveryPath = path.join(tmpDir, 'bridge-discovery.json');
    await fs.writeFile(
      discoveryPath,
      JSON.stringify({
        pid: process.pid,
        port: 47832,
        host: '127.0.0.1',
        mode: 'headless',
        token: 'tok-ext09',
        protocolVersion: '2025-11-25',
        startedAt: NOW_ISO,
      }),
      'utf8',
    );

    let mcpStep = 0;
    const fakeFetch = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.endsWith('/health')) {
        return new Response(
          JSON.stringify({
            ok: true,
            status: 'ok',
            protocolVersion: '2025-11-25',
            pid: process.pid,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      mcpStep += 1;
      if (mcpStep === 1) {
        // 第 1 条批处理请求返回 HTTP 500 -> 数组内带 id 项逐条回 -32603
        return new Response('Internal Boom', { status: 500, headers: { 'Content-Type': 'text/plain' } });
      }
      // 第 2 条返回 HTTP 200 但非 SSE 非 JSON -> 写 stderr 且 stdout 只回 JSON-RPC -32603
      return new Response('<html>oops</html>', { status: 200, headers: { 'Content-Type': 'text/html' } });
    });

    const stdin = new PassThrough();
    const stdout = new PassThrough();
    const stderr = new PassThrough();
    let outText = '';
    let errText = '';
    stdout.on('data', (c) => { outText += c.toString('utf8'); });
    stderr.on('data', (c) => { errText += c.toString('utf8'); });

    const proxyPromise = runMcpStdioProxy({
      discoveryPath,
      fetchFn: fakeFetch as unknown as typeof fetch,
      inputStream: stdin,
      outputStream: stdout,
      errorStream: stderr,
    });

    stdin.write(`${JSON.stringify([
      { jsonrpc: '2.0', id: 1, method: 'ping' },
      { jsonrpc: '2.0', method: 'notifications/initialized' },
      { jsonrpc: '2.0', id: 'two', method: 'tools/list' },
    ])}\n`);
    stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'ping' })}\n`);
    stdin.end();
    await proxyPromise;

    const outLines = outText.trim().split('\n').map((l) => JSON.parse(l));
    expect(outLines).toHaveLength(2);
    expect(outLines[0]).toHaveLength(2);
    expect(outLines[0][0]).toMatchObject({ jsonrpc: '2.0', id: 1, error: { code: -32603 } });
    expect(outLines[0][1]).toMatchObject({ jsonrpc: '2.0', id: 'two', error: { code: -32603 } });
    expect(outLines[1]).toMatchObject({ jsonrpc: '2.0', id: 3, error: { code: -32603 } });
    expect(outText).not.toContain('<html>');
    expect(errText).toContain('<html>oops</html>');

    // EXT-12: lm mcp-stdio --json 启动失败只写 stderr，stdout 保持空白
    let cliOut = '';
    let cliErr = '';
    const exitCode = await runCli(['mcp-stdio', '--json'], {
      runStdioProxy: async () => {
        throw new Error('startup boom');
      },
      stdout: (s) => { cliOut += s; },
      stderr: (s) => { cliErr += s; },
    });
    expect(exitCode).toBe(CLI_EXIT_CODES.RUNTIME_ERROR);
    expect(cliOut).toBe('');
    expect(cliErr).toContain('startup boom');
  });

  it('mcpStdioProxy strips UTF-8 BOM and sends DELETE /mcp when stdin closes abruptly without end', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'lm-proxy-bom-close-'));
    tempDirs.push(tmpDir);
    const discoveryPath = path.join(tmpDir, 'bridge-discovery.json');
    await fs.writeFile(
      discoveryPath,
      JSON.stringify({
        pid: process.pid,
        port: 47833,
        host: '127.0.0.1',
        mode: 'headless',
        token: 'tok-bom-close',
        protocolVersion: '2025-11-25',
        startedAt: NOW_ISO,
      }),
      'utf8',
    );

    const methodsSeen: string[] = [];
    const fetchSpy = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/health')) {
        return new Response(
          JSON.stringify({
            ok: true,
            status: 'ok',
            protocolVersion: '2025-11-25',
            pid: process.pid,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (init?.method === 'DELETE') {
        const headers = new Headers(init.headers);
        methodsSeen.push(`DELETE:${headers.get('mcp-session-id') ?? ''}`);
        return new Response('', { status: 200 });
      }
      const body = JSON.parse(String(init?.body ?? '{}')) as { id?: number; method?: string };
      methodsSeen.push(`POST:${body.method ?? ''}`);
      return new Response(
        JSON.stringify({ jsonrpc: '2.0', id: body.id, result: { ok: true } }),
        {
          status: 200,
          headers: { 'Content-Type': 'application/json', 'Mcp-Session-Id': 'sess-abrupt-1' },
        },
      );
    });

    const stdin = new PassThrough();
    const stdout = new PassThrough();
    const stderr = new PassThrough();
    let outText = '';
    let resolveFirstResponse!: () => void;
    const firstResponseReceived = new Promise<void>((resolve) => {
      resolveFirstResponse = resolve;
    });
    stdout.on('data', (chunk) => {
      outText += chunk.toString('utf8');
      if (outText.includes('\n')) {
        resolveFirstResponse();
      }
    });

    const proxyPromise = runMcpStdioProxy({
      discoveryPath,
      fetchFn: fetchSpy as unknown as typeof fetch,
      inputStream: stdin,
      outputStream: stdout,
      errorStream: stderr,
    });

    // Leading UTF-8 BOM must be stripped instead of causing JSON-RPC -32700 parse failure
    stdin.write(`\uFEFF${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize' })}\n`);
    await firstResponseReceived;

    // Destroy stdin without emitting 'end' -> proxy must exit cleanly and send DELETE /mcp
    stdin.destroy();
    await proxyPromise;

    const firstOut = JSON.parse(outText.trim()) as { id: number; result?: { ok?: boolean } };
    expect(firstOut).toMatchObject({ id: 1, result: { ok: true } });
    expect(methodsSeen).toContain('POST:initialize');
    expect(methodsSeen).toContain('DELETE:sess-abrupt-1');
  });

  it('runCli rejects non-string --args fields and empty numeric flags with exit 2, redacts bridge tokens in errors, and maps new error codes', async () => {
    const fakeBridge: BridgeDiscoveryRecord = {
      pid: process.pid,
      port: 47834,
      host: '127.0.0.1',
      mode: 'headless',
      token: 'lm-super-secret-token-9999',
      protocolVersion: '2025-11-25',
      startedAt: NOW_ISO,
    };

    const runWithCaptured = async (
      argv: string[],
      fetchFn?: typeof fetch,
    ) => {
      let out = '';
      let err = '';
      const code = await runCli(argv, {
        ensureBridgeOnline: async () => fakeBridge,
        ...(fetchFn ? { fetchFn } : {}),
        stdout: (s) => { out += s; },
        stderr: (s) => { err += s; },
      });
      return { code, out, err };
    };

    // 1. Non-string --args values must return exit 2 instead of crashing with TypeError
    for (const argv of [
      ['tasks', 'create', '--args', '{"title":123}'],
      ['notes', 'search', '--args', '{"query":456}'],
      ['notes', 'read', '--args', '{"relativePath":789}'],
      ['notes', 'meta-set', '--args', '{"relativePath":true}'],
      ['query', '--args', '{"collection":123}'],
      ['tasks', 'create', '--title', 'Test', '--estimated-time='],
      ['tasks', 'create', '--title', 'Test', '--estimated-time', '   '],
      ['tasks', 'list', '--limit='],
    ]) {
      const res = await runWithCaptured(argv);
      expect(res.code, argv.join(' ')).toBe(CLI_EXIT_CODES.INVALID_ARGS);
    }

    // 2. Non-JSON upstream error echoing secret token must be redacted in both stderr and --json output
    const leakingFetch = vi.fn(async () =>
      new Response(
        'Proxy error with Authorization: Bearer lm-super-secret-token-9999 and token=extra_secret_12345',
        { status: 500, headers: { 'Content-Type': 'text/plain' } },
      ),
    ) as unknown as typeof fetch;

    const plainLeak = await runWithCaptured(['status'], leakingFetch);
    expect(plainLeak.code).toBe(CLI_EXIT_CODES.RUNTIME_ERROR);
    expect(plainLeak.err).toContain('[REDACTED]');
    expect(plainLeak.err).not.toContain('lm-super-secret-token-9999');
    expect(plainLeak.err).not.toContain('extra_secret_12345');

    const jsonLeak = await runWithCaptured(['status', '--json'], leakingFetch);
    expect(jsonLeak.code).toBe(CLI_EXIT_CODES.RUNTIME_ERROR);
    expect(jsonLeak.out).toContain('[REDACTED]');
    expect(jsonLeak.out).not.toContain('lm-super-secret-token-9999');
    expect(jsonLeak.out).not.toContain('extra_secret_12345');

    // 3. Newly mapped bridge/lease error codes even without 4xx HTTP status
    const codeMappingCases: Array<{ errorCode: string; expectedExit: number }> = [
      { errorCode: 'VALIDATION_ERROR', expectedExit: CLI_EXIT_CODES.INVALID_ARGS },
      { errorCode: 'TOOL_FORBIDDEN', expectedExit: CLI_EXIT_CODES.FORBIDDEN_OR_SCOPE_DENIED },
      { errorCode: 'BATCH_NOT_OPEN', expectedExit: CLI_EXIT_CODES.CONFLICT_OR_LOCKED },
    ];
    for (const item of codeMappingCases) {
      const res = await runWithCaptured(
        ['tool', 'task.create', '--args', '{"title":"x"}'],
        vi.fn(async () =>
          new Response(
            JSON.stringify({ ok: false, errorCode: item.errorCode, errorMessage: 'mapped failure' }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
        ) as unknown as typeof fetch,
      );
      expect(res.code, item.errorCode).toBe(item.expectedExit);
    }
  });

  it('mcpServer returns -32601 for notifications/* requests with id, strips UTF-8 BOM on POST /mcp, cleans up SSE timers on DELETE /mcp, and blocks disabled clients on anonymous GET /mcp', async () => {
    const { executor, toolBus } = createInMemoryBridgeHarness();
    let codexEnabled = true;
    const mcpHandler = createMcpHttpHandler({
      executor,
      toolBus,
      heartbeatIntervalMs: 60_000,
      resolveClientPolicy: (clientId) => ({
        clientId,
        enabled: clientId === 'codex' ? codexEnabled : true,
        scope: 'write_r2_trusted_snapshot',
        updatedAt: NOW_ISO,
      }),
    });

    const server = http.createServer((req, res) => {
      const clientHeader = typeof req.headers['x-lm-client-id'] === 'string'
        ? req.headers['x-lm-client-id']
        : 'codex';
      void mcpHandler.handleHttpRequest(req, res, {
        clientId: clientHeader,
        scope: 'write_r2_trusted_snapshot',
        tokenType: 'master',
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const port = (server.address() as AddressInfo).port;
    const baseUrl = `http://127.0.0.1:${port}/mcp`;

    try {
      // 1. POST /mcp with leading UTF-8 BOM must parse cleanly
      const initRes = await fetch(baseUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-LM-Client-Id': 'codex' },
        body: `\uFEFF${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} })}`,
      });
      expect(initRes.status).toBe(200);
      const sessionId = initRes.headers.get('mcp-session-id');
      expect(sessionId).toBeTruthy();

      // 2. Notification WITHOUT id -> 202 Accepted; notification WITH id -> JSON-RPC -32601 error (never hangs client)
      const notifyNoId = await fetch(baseUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Mcp-Session-Id': sessionId! },
        body: JSON.stringify({ jsonrpc: '2.0', method: 'notifications/cancelled', params: {} }),
      });
      expect(notifyNoId.status).toBe(202);

      const notifyWithId = await fetch(baseUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Mcp-Session-Id': sessionId! },
        body: JSON.stringify({ jsonrpc: '2.0', id: 99, method: 'notifications/cancelled', params: {} }),
      });
      expect(notifyWithId.status).toBe(200);
      const notifyWithIdJson = await notifyWithId.json() as { id: number; error?: { code: number } };
      expect(notifyWithIdJson.id).toBe(99);
      expect(notifyWithIdJson.error?.code).toBe(-32601);

      // 3. Open SSE stream bound to session -> DELETE /mcp ends stream and cleans up immediately
      let deletePromise: Promise<Response> | null = null;
      const sseEnded = new Promise<void>((resolve) => {
        const sseReq = http.get(
          {
            host: '127.0.0.1',
            port,
            path: '/mcp',
            headers: {
              Accept: 'text/event-stream',
              'Mcp-Session-Id': sessionId!,
              'X-LM-Client-Id': 'codex',
            },
          },
          (sseRes) => {
            sseRes.once('data', () => {
              deletePromise = fetch(baseUrl, {
                method: 'DELETE',
                headers: { 'Mcp-Session-Id': sessionId!, 'X-LM-Client-Id': 'codex' },
              });
            });
            sseRes.on('end', () => resolve());
            sseRes.on('close', () => resolve());
          },
        );
        sseReq.on('error', () => resolve());
      });
      await sseEnded;
      expect(deletePromise).not.toBeNull();
      const delRes = await deletePromise!;
      expect(delRes.status).toBe(200);
      expect(mcpHandler.getActiveSessionCount()).toBe(0);

      // 4. Anonymous GET /mcp without Mcp-Session-Id must reject disabled client with 403
      codexEnabled = false;
      const disabledSseRes = await fetch(baseUrl, {
        method: 'GET',
        headers: { Accept: 'text/event-stream', 'X-LM-Client-Id': 'codex' },
      });
      expect(disabledSseRes.status).toBe(403);
    } finally {
      mcpHandler.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('mcpHandler.close() ends both session-bound and anonymous open SSE streams cleanly without hanging server shutdown', async () => {
    const { executor, toolBus } = createInMemoryBridgeHarness();
    const mcpHandler = createMcpHttpHandler({
      executor,
      toolBus,
      heartbeatIntervalMs: 60_000,
    });

    const server = http.createServer((req, res) => {
      void mcpHandler.handleHttpRequest(req, res, {
        clientId: 'codex',
        scope: 'write_r2_trusted_snapshot',
        tokenType: 'master',
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const port = (server.address() as AddressInfo).port;
    const baseUrl = `http://127.0.0.1:${port}/mcp`;

    const openSseStream = (headers: Record<string, string>) => {
      let ended = false;
      let resolveConnected!: () => void;
      let resolveEnded!: () => void;
      const connectedPromise = new Promise<void>((resolve) => {
        resolveConnected = resolve;
      });
      const endedPromise = new Promise<void>((resolve) => {
        resolveEnded = resolve;
      });
      const req = http.get(
        {
          host: '127.0.0.1',
          port,
          path: '/mcp',
          headers: {
            Accept: 'text/event-stream',
            ...headers,
          },
        },
        (res) => {
          res.once('data', (chunk: Buffer) => {
            if (chunk.toString('utf8').includes(': connected')) {
              resolveConnected();
            }
          });
          res.on('end', () => {
            ended = true;
            resolveEnded();
          });
          res.on('close', () => {
            resolveEnded();
          });
        },
      );
      req.on('error', () => {
        resolveEnded();
      });
      return {
        req,
        connectedPromise,
        endedPromise,
        hasEnded: () => ended,
      };
    };

    try {
      const initRes = await fetch(baseUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }),
      });
      expect(initRes.status).toBe(200);
      const sessionId = initRes.headers.get('mcp-session-id');
      expect(sessionId).toBeTruthy();

      const boundStream = openSseStream({ 'Mcp-Session-Id': sessionId! });
      const anonStream = openSseStream({});

      await Promise.all([boundStream.connectedPromise, anonStream.connectedPromise]);
      expect(boundStream.hasEnded()).toBe(false);
      expect(anonStream.hasEnded()).toBe(false);
      expect(mcpHandler.getActiveSessionCount()).toBe(1);

      mcpHandler.close();

      await Promise.all([boundStream.endedPromise, anonStream.endedPromise]);
      expect(boundStream.hasEnded()).toBe(true);
      expect(anonStream.hasEnded()).toBe(true);
      expect(mcpHandler.getActiveSessionCount()).toBe(0);
    } finally {
      mcpHandler.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('MC-01: live Hub scope upgrade takes effect on same session when X-LM-Scope was omitted at initialize', async () => {
    const harness = createInMemoryBridgeHarness();
    let liveScope: 'read' | 'write_r2_trusted_snapshot' = 'read';
    const mcpHandler = createMcpHttpHandler({
      executor: harness.executor,
      toolBus: harness.toolBus,
      defaultClientId: 'claude',
      defaultScope: 'read',
      resolveClientPolicy: (clientId) => ({
        clientId,
        enabled: true,
        scope: liveScope,
        updatedAt: NOW_ISO,
      }),
    });

    const server = http.createServer(async (req, res) => {
      await mcpHandler.handleHttpRequest(req, res, {
        clientId: 'claude',
        scope: liveScope,
        tokenType: 'master',
      });
    });
    activeServers.push(server);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const { port } = server.address() as AddressInfo;
    const baseUrl = `http://127.0.0.1:${port}/mcp`;

    try {
      const initRes = await fetch(baseUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }),
      });
      const sid = initRes.headers.get('mcp-session-id')!;

      // Before upgrade: read-only hides batch meta-tools
      const listBefore = await fetch(baseUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Mcp-Session-Id': sid },
        body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }),
      });
      const namesBefore = ((await listBefore.json()) as { result: { tools: Array<{ name: string }> } }).result.tools.map((t) => t.name);
      expect(namesBefore).not.toContain('batch_begin');

      // Upgrade Hub policy & overrides live
      liveScope = 'write_r2_trusted_snapshot';

      const listAfter = await fetch(baseUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Mcp-Session-Id': sid },
        body: JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/list' }),
      });
      const namesAfter = ((await listAfter.json()) as { result: { tools: Array<{ name: string }> } }).result.tools.map((t) => t.name);
      expect(namesAfter).toContain('batch_begin');

      const writeAfter = await fetch(baseUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Mcp-Session-Id': sid },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 4,
          method: 'tools/call',
          params: { name: 'task_create', arguments: { title: '升级后可写', planDate: '2026-12-18' } },
        }),
      });
      const writeJson = (await writeAfter.json()) as { result: { isError?: boolean } };
      expect(writeJson.result.isError).not.toBe(true);
    } finally {
      mcpHandler.close();
    }
  });

  it('MC-02 & MC-04: replays underscored read-only tools on pre-connect errors, blocks summary export replay, and sanitizes X-LM-Request-Id', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'lm-mc02-mc04-'));
    tempDirs.push(tmpDir);
    const discoveryPath = path.join(tmpDir, 'bridge-discovery.json');
    await fs.writeFile(
      discoveryPath,
      JSON.stringify({
        pid: process.pid,
        port: 46209,
        host: '127.0.0.1',
        mode: 'headless',
        token: 'tok-mc02',
        protocolVersion: '2025-11-25',
        startedAt: NOW_ISO,
      }),
      'utf8',
    );

    const callCounts = new Map<string, number>();
    const requestIds = new Map<string, string>();
    const unsafeId = 'bad id\r\nX-Inject: 1';
    const expectedUnsafeHash = createHash('sha256').update(unsafeId, 'utf8').digest('hex').slice(0, 16);

    const fetchSpy = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/health')) {
        return new Response(
          JSON.stringify({ ok: true, status: 'ok', protocolVersion: '2025-11-25', pid: process.pid }),
          { status: 200 },
        );
      }
      if (init?.method === 'DELETE') {
        return new Response('', { status: 200 });
      }
      const body = JSON.parse(String(init?.body ?? '{}')) as {
        id?: string | number;
        method: string;
        params?: { name?: string };
      };
      const reqIdHeader = new Headers(init?.headers).get('x-lm-request-id') ?? '';
      if (body.id !== undefined && reqIdHeader) {
        requestIds.set(String(body.id), reqIdHeader);
      }
      if (body.method === 'initialize') {
        return new Response(
          JSON.stringify({ jsonrpc: '2.0', id: body.id, result: { protocolVersion: '2025-11-25' } }),
          { status: 200, headers: { 'Content-Type': 'application/json', 'Mcp-Session-Id': 's-mc02' } },
        );
      }
      if (body.method === 'notifications/initialized') {
        return new Response('', { status: 202 });
      }
      if (body.method === 'tools/call' && body.params?.name) {
        const name = body.params.name;
        const count = (callCounts.get(name) ?? 0) + 1;
        callCounts.set(name, count);
        if (count === 1) {
          throw Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' });
        }
      }
      return new Response(JSON.stringify({ jsonrpc: '2.0', id: body.id, result: { ok: true } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    const stdin = new PassThrough();
    const stdout = new PassThrough();
    const outChunks: string[] = [];
    stdout.on('data', (c) => outChunks.push(c.toString('utf8')));

    const proxyPromise = runMcpStdioProxy({
      discoveryPath,
      spawnFn: vi.fn() as unknown as SpawnFn,
      fetchFn: fetchSpy as unknown as typeof fetch,
      inputStream: stdin,
      outputStream: stdout,
      errorStream: new PassThrough(),
    });

    stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 'req-42_a.b', method: 'initialize' })}\n`);
    stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: unsafeId, method: 'tools/call', params: { name: 'records_query', arguments: { collection: 'tasks' } } })}\n`);
    stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'summary_export_image', arguments: { template: 'daily' } } })}\n`);
    stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'summary.export_image', arguments: { template: 'daily' } } })}\n`);
    stdin.end();
    await proxyPromise;

    expect(callCounts.get('records_query')).toBe(2);
    expect(callCounts.get('summary_export_image')).toBe(1);
    expect(callCounts.get('summary.export_image')).toBe(1);
    expect(requestIds.get('req-42_a.b')?.endsWith('-req-42_a.b')).toBe(true);
    expect(requestIds.get(unsafeId)?.endsWith(`-${expectedUnsafeHash}`)).toBe(true);
    expect(requestIds.get(unsafeId)).not.toContain('\r');
    expect(requestIds.get(unsafeId)).not.toContain('\n');
  });

  it('MC-05: pauses slow request body on timeout, flushes 408 -32600 Connection: close before destroy, and destroys after 1000ms fallback', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const harness = createInMemoryBridgeHarness();
    const mcpHandler = createMcpHttpHandler({
      executor: harness.executor,
      toolBus: harness.toolBus,
    });

    const createMockPair = () => {
      const events: string[] = [];
      const req = Object.assign(new PassThrough(), {
        method: 'POST',
        url: '/mcp',
        headers: { 'content-type': 'application/json' },
        complete: false,
      });
      const pauseSpy = vi.spyOn(req, 'pause').mockImplementation(() => {
        events.push('pause');
        return req;
      });
      const destroySpy = vi.spyOn(req, 'destroy').mockImplementation(() => {
        events.push('destroy');
        return req;
      });

      const resEmitter = new EventEmitter();
      let statusCode = 0;
      let headers: Record<string, string | number> = {};
      let bodyText = '';
      const res = Object.assign(resEmitter, {
        headersSent: false,
        writableEnded: false,
        destroyed: false,
        writeHead(code: number, hdrs: Record<string, string | number>) {
          statusCode = code;
          headers = hdrs;
          res.headersSent = true;
          events.push(`writeHead:${code}`);
        },
        end(chunk?: string) {
          if (chunk) bodyText += chunk;
          res.writableEnded = true;
          events.push('end');
        },
      });
      return {
        req,
        res,
        events,
        pauseSpy,
        destroySpy,
        getStatus: () => statusCode,
        getHeaders: () => headers,
        getBody: () => bodyText,
      };
    };

    try {
      // Case 1: response finishes normally -> destroy happens only AFTER end/finish
      const p1 = createMockPair();
      const handle1 = mcpHandler.handleHttpRequest(
        p1.req as unknown as http.IncomingMessage,
        p1.res as unknown as http.ServerResponse,
      );
      await vi.advanceTimersByTimeAsync(15_000);
      await handle1;

      expect(p1.pauseSpy).toHaveBeenCalledTimes(1);
      expect(p1.destroySpy).not.toHaveBeenCalled();
      expect(p1.getStatus()).toBe(408);
      expect(String(p1.getHeaders().Connection ?? p1.getHeaders().connection).toLowerCase()).toBe('close');
      expect(JSON.parse(p1.getBody())).toMatchObject({ jsonrpc: '2.0', id: null, error: { code: -32600 } });
      expect(p1.events.indexOf('pause')).toBeLessThan(p1.events.indexOf('end'));

      p1.res.emit('finish');
      expect(p1.destroySpy).toHaveBeenCalledTimes(1);

      // Case 2: client never drains and finish/close never fire -> 1000ms fallback destroys req
      const p2 = createMockPair();
      const handle2 = mcpHandler.handleHttpRequest(
        p2.req as unknown as http.IncomingMessage,
        p2.res as unknown as http.ServerResponse,
      );
      await vi.advanceTimersByTimeAsync(15_000);
      await handle2;
      expect(p2.destroySpy).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1_000);
      expect(p2.destroySpy).toHaveBeenCalledTimes(1);
    } finally {
      mcpHandler.close();
      vi.useRealTimers();
    }
  });

  it('MC-06: expires idle sessions lazily on POST/GET/DELETE and cleans up SSE client slots synchronously on closeSession and close()', async () => {
    const harness = createInMemoryBridgeHarness();
    const mcpHandler = createMcpHttpHandler({
      executor: harness.executor,
      toolBus: harness.toolBus,
      defaultClientId: 'codex',
      heartbeatIntervalMs: 60_000,
    });

    const invoke = async (
      method: string,
      headers: Record<string, string> = {},
      bodyObj?: unknown,
      autoEmitClose = true,
    ) => {
      const req = Object.assign(new PassThrough(), {
        method,
        url: '/mcp',
        headers: Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v])),
        complete: true,
      });
      const resEmitter = new EventEmitter();
      let statusCode = 0;
      const resHeaders: Record<string, string> = {};
      let bodyText = '';
      const res = Object.assign(resEmitter, {
        headersSent: false,
        writableEnded: false,
        destroyed: false,
        writeHead(code: number, hdrs: Record<string, string | number>) {
          statusCode = code;
          for (const [k, v] of Object.entries(hdrs)) resHeaders[k.toLowerCase()] = String(v);
          res.headersSent = true;
        },
        write(chunk: string) {
          bodyText += chunk;
          return true;
        },
        end(chunk?: string) {
          if (chunk) bodyText += chunk;
          res.writableEnded = true;
          if (autoEmitClose) res.emit('close');
        },
      });
      const promise = mcpHandler.handleHttpRequest(
        req as unknown as http.IncomingMessage,
        res as unknown as http.ServerResponse,
      );
      if (bodyObj !== undefined) {
        req.end(JSON.stringify(bodyObj));
      } else {
        req.end();
      }
      await promise;
      return { statusCode, headers: resHeaders, bodyText, res };
    };

    const nowSpy = vi.spyOn(Date, 'now');
    try {
      const baseMs = 1_700_000_000_000;
      nowSpy.mockReturnValue(baseMs);

      // 1. Lazy idle TTL expiry across POST / GET / DELETE
      for (const probeMethod of ['POST', 'GET', 'DELETE'] as const) {
        nowSpy.mockReturnValue(baseMs);
        const init = await invoke('POST', { 'content-type': 'application/json' }, {
          jsonrpc: '2.0',
          id: 1,
          method: 'initialize',
        });
        const sid = init.headers['mcp-session-id']!;
        expect(sid).toBeTruthy();

        nowSpy.mockReturnValue(baseMs + 30 * 60 * 1000 + 1_000);
        const expired = await invoke(
          probeMethod,
          { 'mcp-session-id': sid, 'content-type': 'application/json' },
          probeMethod === 'POST' ? { jsonrpc: '2.0', id: 2, method: 'ping' } : undefined,
        );
        expect(expired.statusCode, `expired ${probeMethod} should return 404`).toBe(404);
      }
      expect(mcpHandler.getActiveSessionCount()).toBe(0);

      // 2. Synchronous SSE slot release inside closeSession() (DELETE /mcp without async close event)
      nowSpy.mockReturnValue(baseMs);
      const sessInit = await invoke('POST', { 'content-type': 'application/json' }, {
        jsonrpc: '2.0',
        id: 10,
        method: 'initialize',
      });
      const sessId = sessInit.headers['mcp-session-id']!;
      for (let i = 0; i < 4; i += 1) {
        const sse = await invoke('GET', { 'mcp-session-id': sessId }, undefined, false);
        expect(sse.statusCode).toBe(200);
      }
      const fifth = await invoke('GET', { 'mcp-session-id': sessId }, undefined, false);
      expect(fifth.statusCode).toBe(429);

      const del = await invoke('DELETE', { 'mcp-session-id': sessId });
      expect(del.statusCode).toBe(200);

      // Immediately open a new GET SSE stream without emitting 'close' on prior 4 sockets
      const reopened = await invoke('GET', {}, undefined, false);
      expect(reopened.statusCode).toBe(200);

      // 3. Synchronous SSE slot release inside close()
      for (let i = 0; i < 3; i += 1) {
        const sse = await invoke('GET', {}, undefined, false);
        expect(sse.statusCode).toBe(200);
      }
      mcpHandler.close();
      const afterClose = await invoke('GET', {}, undefined, false);
      expect(afterClose.statusCode).toBe(200);
    } finally {
      nowSpy.mockRestore();
      mcpHandler.close();
    }
  });

  it('MC-07: handles input close without end, drains DELETE body, cleans up process.stdin signal listeners, and SIGKILLs non-win32 spawned children', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'lm-mc07-'));
    tempDirs.push(tmpDir);
    const discoveryPath = path.join(tmpDir, 'bridge-discovery.json');
    await fs.writeFile(
      discoveryPath,
      JSON.stringify({
        pid: process.pid,
        port: 46210,
        host: '127.0.0.1',
        mode: 'headless',
        token: 'tok-mc07',
        protocolVersion: '2025-11-25',
        startedAt: NOW_ISO,
      }),
      'utf8',
    );

    let deleteCount = 0;
    let cancelledDeleteBody = false;
    const makeFetch = () =>
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith('/health')) {
          return new Response(
            JSON.stringify({ ok: true, status: 'ok', protocolVersion: '2025-11-25', pid: process.pid }),
            { status: 200 },
          );
        }
        if (init?.method === 'DELETE') {
          deleteCount += 1;
          const stream = new ReadableStream({
            start(controller) {
              controller.enqueue(new TextEncoder().encode('terminated'));
            },
            cancel() {
              cancelledDeleteBody = true;
            },
          });
          return new Response(stream, { status: 200 });
        }
        return new Response(
          JSON.stringify({ jsonrpc: '2.0', id: 1, result: { protocolVersion: '2025-11-25' } }),
          { status: 200, headers: { 'Content-Type': 'application/json', 'Mcp-Session-Id': 's-mc07' } },
        );
      });

    // 1. destroy() emits 'close' without 'end' -> still sends DELETE and cancels its body
    const stdin = new PassThrough();
    const proxyPromise = runMcpStdioProxy({
      discoveryPath,
      fetchFn: makeFetch() as unknown as typeof fetch,
      inputStream: stdin,
      outputStream: new PassThrough(),
      errorStream: new PassThrough(),
    });
    stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize' })}\n`);
    await new Promise((r) => setTimeout(r, 20));
    stdin.destroy();
    await proxyPromise;
    expect(deleteCount).toBe(1);
    expect(cancelledDeleteBody).toBe(true);

    // 2. Temporary SIGINT/SIGTERM listeners when inputStream === process.stdin are removed via process.off
    const capturedSignals = new Map<string, () => void>();
    const removedSignals = new Map<string, () => void>();
    const onSpy = vi.spyOn(process, 'on').mockImplementation(((event: string, listener: () => void) => {
      if (event === 'SIGINT' || event === 'SIGTERM') {
        capturedSignals.set(event, listener);
      }
      return process;
    }) as typeof process.on);
    const offSpy = vi.spyOn(process, 'off').mockImplementation(((event: string, listener: () => void) => {
      if (event === 'SIGINT' || event === 'SIGTERM') {
        removedSignals.set(event, listener);
      }
      return process;
    }) as typeof process.off);
    try {
      const sigProxy = runMcpStdioProxy({
        discoveryPath,
        fetchFn: makeFetch() as unknown as typeof fetch,
        inputStream: process.stdin,
        outputStream: new PassThrough(),
        errorStream: new PassThrough(),
      });
      await vi.waitFor(() => {
        expect(capturedSignals.has('SIGINT')).toBe(true);
        expect(capturedSignals.has('SIGTERM')).toBe(true);
      });
      capturedSignals.get('SIGTERM')!();
      await sigProxy;
      expect(removedSignals.get('SIGINT')).toBe(capturedSignals.get('SIGINT'));
      expect(removedSignals.get('SIGTERM')).toBe(capturedSignals.get('SIGTERM'));
    } finally {
      onSpy.mockRestore();
      offSpy.mockRestore();
    }

    // 3. Non-win32 terminateSpawnedChildSafely escalates to process.kill(-pid, 'SIGKILL')
    const missingDir = await fs.mkdtemp(path.join(os.tmpdir(), 'lm-mc07-posix-'));
    tempDirs.push(missingDir);
    const fakePid = 54321;
    const origPlatform = process.platform;
    Object.defineProperty(process, 'platform', { value: 'linux', configurable: true });
    const killSpy = vi.spyOn(process, 'kill').mockImplementation(((pid: number, sig?: string | number) => {
      if (sig === 0 && pid === fakePid) return true;
      return true;
    }) as typeof process.kill);
    const childKillSpy = vi.fn();
    const spawnSpy = vi.fn(() => ({
      pid: fakePid,
      on: vi.fn(),
      unref: vi.fn(),
      kill: childKillSpy,
    }));
    try {
      await expect(
        ensureBridgeOnline({
          userDataDir: missingDir,
          electronExecutable: 'electron-mock',
          spawnFn: spawnSpy as unknown as SpawnFn,
          fetchFn: vi.fn(async () => {
            throw new Error('ECONNREFUSED');
          }) as unknown as typeof fetch,
          sleepFn: async () => {},
          readyTimeoutMs: 5,
          pollIntervalMs: 1,
        }),
      ).rejects.toThrow();
      expect(childKillSpy).toHaveBeenCalledWith('SIGTERM');
      expect(killSpy).toHaveBeenCalledWith(-fakePid, 'SIGKILL');
    } finally {
      killSpy.mockRestore();
      Object.defineProperty(process, 'platform', { value: origPlatform, configurable: true });
    }
  });

  it('MC-09: uses 青竹 in user/agent-facing MCP strings while keeping internal lifemanager identifiers', async () => {
    const harness = createInMemoryBridgeHarness();
    const mcpHandler = createMcpHttpHandler({
      executor: harness.executor,
      toolBus: harness.toolBus,
    });
    const server = http.createServer(async (req, res) => {
      await mcpHandler.handleHttpRequest(req, res, { tokenType: 'master' });
    });
    activeServers.push(server);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const { port } = server.address() as AddressInfo;
    const baseUrl = `http://127.0.0.1:${port}/mcp`;

    try {
      const initJson = (await (
        await fetch(baseUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize' }),
        })
      ).json()) as { result: { serverInfo: { name: string }; instructions: string } };
      expect(initJson.result.serverInfo.name).toBe('lifemanager-mcp');
      expect(initJson.result.instructions).toContain('青竹');
      expect(initJson.result.instructions).not.toContain('LifeManager');

      const resListJson = (await (
        await fetch(baseUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'resources/list' }),
        })
      ).json()) as { result: { resources: Array<{ uri: string; name: string }> } };
      expect(resListJson.result.resources.map((r) => r.uri)).toEqual([
        'lifemanager://schema/invariants',
        'lifemanager://status/bridge',
      ]);
      for (const r of resListJson.result.resources) {
        expect(r.name).toContain('青竹');
        expect(r.name).not.toContain('LifeManager');
      }

      const promptJson = (await (
        await fetch(baseUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: 3,
            method: 'prompts/get',
            params: { name: 'daily_planning', arguments: {} },
          }),
        })
      ).json()) as { result: { description: string } };
      expect(promptJson.result.description).toContain('青竹');
      expect(promptJson.result.description).not.toContain('LifeManager');
    } finally {
      mcpHandler.close();
    }
  });

  it('negotiates supported MCP protocol versions and falls back to 2025-11-25 for unknown versions', async () => {
    const harness = createInMemoryBridgeHarness();
    const mcpHandler = createMcpHttpHandler({
      executor: harness.executor,
      toolBus: harness.toolBus,
      defaultScope: 'read',
    });
    const server = http.createServer(async (req, res) => {
      await mcpHandler.handleHttpRequest(req, res, { tokenType: 'master' });
    });
    activeServers.push(server);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const address = server.address() as AddressInfo;
    const baseUrl = `http://127.0.0.1:${address.port}/mcp`;

    try {
      const legacyInit = await fetch(baseUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'initialize',
          params: { protocolVersion: '2024-11-05', clientInfo: { name: 'legacy-client' } },
        }),
      });
      expect(legacyInit.status).toBe(200);
      expect(legacyInit.headers.get('mcp-protocol-version')).toBe('2024-11-05');
      expect(((await legacyInit.json()) as { result: { protocolVersion: string } }).result.protocolVersion).toBe('2024-11-05');

      const unknownInit = await fetch(baseUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 2,
          method: 'initialize',
          params: { protocolVersion: '2099-01-01', clientInfo: { name: 'future-client' } },
        }),
      });
      expect(unknownInit.status).toBe(200);
      expect(unknownInit.headers.get('mcp-protocol-version')).toBe('2025-11-25');
      expect(((await unknownInit.json()) as { result: { protocolVersion: string } }).result.protocolVersion).toBe('2025-11-25');
    } finally {
      mcpHandler.close();
    }
  });

  it('mcpStdioProxy attaches stdin immediately and emits readable Chinese JSON-RPC error when cold-start fails after initialize', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'lm-proxy-booterr-'));
    tempDirs.push(tmpDir);

    const stdin = new PassThrough();
    const stdout = new PassThrough();
    const stderr = new PassThrough();
    const outChunks: string[] = [];
    stdout.on('data', (chunk) => outChunks.push(chunk.toString('utf8')));

    const proxyPromise = runMcpStdioProxy({
      discoveryPath: path.join(tmpDir, 'bridge-discovery.json'),
      readyTimeoutMs: 40,
      pollIntervalMs: 10,
      spawnFn: vi.fn(() => ({ unref: vi.fn() })) as unknown as SpawnFn,
      fetchFn: vi.fn(async () => {
        throw new Error('offline');
      }) as unknown as typeof fetch,
      electronExecutable: 'electron-mock.exe',
      inputStream: stdin,
      outputStream: stdout,
      errorStream: stderr,
    });

    stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 7, method: 'initialize', params: { protocolVersion: '2025-11-25' } }) + '\n');
    stdin.end();

    await proxyPromise;

    const lines = outChunks.join('').trim().split('\n').map((line) => JSON.parse(line) as {
      id: number;
      error?: { code: number; message: string };
    });
    expect(lines).toHaveLength(1);
    expect(lines[0].id).toBe(7);
    expect(lines[0].error?.code).toBe(-32603);
    expect(lines[0].error?.message).toContain('青竹后台桥接启动或连接失败');
  });
});
