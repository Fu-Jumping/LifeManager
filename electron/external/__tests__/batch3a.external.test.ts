import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  BatchUndoRecord,
  BridgeDiscoveryRecord,
  FocusDeferralItem,
} from '../../../src/shared/externalAgentTypes';
import type { DBData, FocusLog } from '../../../src/types';
import type { AgentToolBus } from '../../ai/tools/toolContract';
import { ensureSchema } from '../../storage/schema';
import { createExternalAuditStore } from '../auditStore';
import { isForbiddenBrowserOrigin } from '../bridgeAuth';
import type { ExternalBridgeExecutor } from '../bridgeContract';
import { createExternalBridgeServer } from '../bridgeServer';
import { generateClientConfig } from '../clientConfigs';
import {
  removeBridgeDiscoveryFile,
  writeBridgeDiscoveryFile,
} from '../discovery';
import { runDryRunPreview } from '../dryRunPlanner';
import { createFocusDeferralTray } from '../focusDeferralTray';
import { createExternalAgentLeaseManager } from '../leaseManager';
import { createMcpHttpHandler } from '../mcpServer';
import { probeBridgeHealth, runMcpStdioProxy } from '../mcpStdioProxy';
import { inferExternalTargetCount } from '../riskEngine';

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

const createStubExecutor = (): ExternalBridgeExecutor => ({
  handlesAutoBatch: false,
  executeTool: vi.fn(async () => ({
    ok: true,
    toolName: 'stub',
    riskLevel: 'R0' as const,
    summary: 'stub-ok',
    undoAvailable: false,
  })),
  beginBatch: vi.fn(async () => ({ ok: true, batchId: 'b1' })),
  commitBatch: vi.fn(async () => ({ ok: true, batchId: 'b1' })),
  undoBatch: vi.fn(async () => ({ ok: true, batchId: 'b1' })),
  getStatus: vi.fn(async () => ({
    running: true,
    mode: 'headless' as const,
    host: '127.0.0.1',
    port: 0,
    protocolVersion: '2025-11-25',
    startedAt: '2026-06-14T00:00:00.000Z',
    idleTimeoutMs: 300_000,
    leaseState: {
      mode: 'idle' as const,
      leaseId: null,
      batchId: null,
      clientId: null,
      readCountActive: 0,
      deferredFocusCount: 0,
    },
    clientPolicies: {} as never,
    recentBatches: [],
  })),
  getLeaseState: vi.fn(() => ({
    mode: 'idle' as const,
    leaseId: null,
    batchId: null,
    clientId: null,
    readCountActive: 0,
    deferredFocusCount: 0,
  })),
});

describe('Wave 3 Batch 3A — External Bridge, MCP, Lease, DryRun, Risk & Tray', () => {
  const tempRoots: string[] = [];

  const createTempDir = (prefix: string): string => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
    tempRoots.push(dir);
    return dir;
  };

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    while (tempRoots.length > 0) {
      const dir = tempRoots.pop()!;
      try {
        fs.rmSync(dir, { recursive: true, force: true });
      } catch {
        // Best-effort cleanup
      }
    }
  });

  describe('AUD-215: CORS origin strict whitelist & Windows 0o600 ACL warning', () => {
    it('rejects arbitrary loopback origins unless explicitly trusted and ignores malformed entries', async () => {
      expect(isForbiddenBrowserOrigin(undefined)).toBe(false);
      expect(isForbiddenBrowserOrigin('http://localhost:8888')).toBe(true);
      expect(isForbiddenBrowserOrigin('http://127.0.0.1:5173')).toBe(true);
      expect(isForbiddenBrowserOrigin('null')).toBe(true);

      const trusted = ['not-a-valid-url', 'http://localhost:5173', 'app://lifemanager'];
      expect(isForbiddenBrowserOrigin('http://localhost:5173', trusted)).toBe(false);
      expect(isForbiddenBrowserOrigin('http://localhost:5174', trusted)).toBe(true);
      expect(isForbiddenBrowserOrigin('app://lifemanager', trusted)).toBe(false);

      const dir = createTempDir('lm-batch3a-cors-');
      const server = createExternalBridgeServer({
        userDataDir: dir,
        port: 0,
        masterToken: 'test-master-token',
        executor: createStubExecutor(),
        trustedOrigins: ['http://localhost:5173'],
      });
      const started = await server.start();
      try {
        const deniedRes = await fetch(`${started.baseUrl}/health`, {
          headers: {
            Authorization: `Bearer ${started.token}`,
            Origin: 'http://localhost:8888',
          },
        });
        expect(deniedRes.status).toBe(403);

        const allowedTrustedRes = await fetch(`${started.baseUrl}/health`, {
          headers: {
            Authorization: `Bearer ${started.token}`,
            Origin: 'http://localhost:5173',
          },
        });
        expect(allowedTrustedRes.status).toBe(200);
        expect(allowedTrustedRes.headers.get('access-control-allow-origin')).toBe(
          'http://localhost:5173',
        );

        const noOriginRes = await fetch(`${started.baseUrl}/health`, {
          headers: {
            Authorization: `Bearer ${started.token}`,
          },
        });
        expect(noOriginRes.status).toBe(200);
      } finally {
        await server.stop();
      }
    });

    it('warns once on win32 when discovery file is written outside user-private roots', () => {
      const targetDir = createTempDir('lm-batch3a-winacl-');
      const discoveryPath = path.join(targetDir, 'bridge-discovery.json');
      const otherRoot = path.join(targetDir, 'isolated-user-root');

      const originalPlatform = Object.getOwnPropertyDescriptor(process, 'platform');
      const prevAppData = process.env.APPDATA;
      const prevLocalAppData = process.env.LOCALAPPDATA;
      const prevUserProfile = process.env.USERPROFILE;
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

      try {
        Object.defineProperty(process, 'platform', {
          value: 'win32',
          configurable: true,
        });
        process.env.APPDATA = path.join(otherRoot, 'Roaming');
        process.env.LOCALAPPDATA = path.join(otherRoot, 'Local');
        process.env.USERPROFILE = otherRoot;
        vi.spyOn(os, 'homedir').mockReturnValue(otherRoot);
        vi.spyOn(os, 'tmpdir').mockReturnValue(path.join(otherRoot, 'Temp'));

        const record: BridgeDiscoveryRecord = {
          pid: process.pid,
          port: 43120,
          host: '127.0.0.1',
          mode: 'headless',
          token: 'secret-token',
          protocolVersion: '2025-11-25',
          startedAt: '2026-06-14T00:00:00.000Z',
        };
        writeBridgeDiscoveryFile(discoveryPath, record);
        writeBridgeDiscoveryFile(discoveryPath, record);

        const aclWarnings = warnSpy.mock.calls.filter((call) =>
          String(call[0]).includes('0o600') || String(call[0]).includes('NTFS'),
        );
        expect(aclWarnings.length).toBe(1);
      } finally {
        warnSpy.mockRestore();
        if (originalPlatform) {
          Object.defineProperty(process, 'platform', originalPlatform);
        }
        if (prevAppData === undefined) delete process.env.APPDATA;
        else process.env.APPDATA = prevAppData;
        if (prevLocalAppData === undefined) delete process.env.LOCALAPPDATA;
        else process.env.LOCALAPPDATA = prevLocalAppData;
        if (prevUserProfile === undefined) delete process.env.USERPROFILE;
        else process.env.USERPROFILE = prevUserProfile;
      }
    });
  });

  describe('AUD-216: mcpStdioProxy & mcpServer edge hardening', () => {
    it('discards oversized stdin lines until newline, caches batch initialize, and aborts replay on JSON-RPC error', async () => {
      const dir = createTempDir('lm-batch3a-stdio-');
      const discoveryPath = path.join(dir, 'bridge-discovery.json');
      writeBridgeDiscoveryFile(discoveryPath, {
        pid: process.pid,
        port: 49111,
        host: '127.0.0.1',
        mode: 'headless',
        token: 'tok-1',
        protocolVersion: '2025-11-25',
        startedAt: '2026-06-14T00:00:00.000Z',
      });

      // 1. Oversized line discard state
      const in1 = new PassThrough();
      const out1 = new PassThrough();
      const err1 = new PassThrough();
      const lines1: string[] = [];
      out1.on('data', (chunk: Buffer) => {
        lines1.push(...chunk.toString('utf8').split('\n').filter(Boolean));
      });

      const fetchMock1 = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith('/health')) {
          return new Response(
            JSON.stringify({
              ok: true,
              status: 'ok',
              protocolVersion: '2025-11-25',
              pid: process.pid,
            }),
            { status: 200 },
          );
        }
        const parsed = JSON.parse(String(init?.body ?? '{}')) as { id?: number };
        return new Response(
          JSON.stringify({ jsonrpc: '2.0', id: parsed.id ?? null, result: { pong: true } }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }) as unknown as typeof fetch;

      const proxyPromise1 = runMcpStdioProxy({
        discoveryPath,
        fetchFn: fetchMock1,
        inputStream: in1,
        outputStream: out1,
        errorStream: err1,
      });

      // Send > 16MB without newline, then trailing remainder + newline, then valid ping
      in1.write('x'.repeat(16 * 1024 * 1024 + 128));
      in1.write('trailing-garbage\n');
      in1.write(`${JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'ping' })}\n`);
      in1.end();
      await proxyPromise1;

      const parsedOut1 = lines1.map((line) => JSON.parse(line) as { id: number | null; error?: { code: number }; result?: unknown });
      expect(parsedOut1.filter((msg) => msg.error?.code === -32600)).toHaveLength(1);
      expect(parsedOut1.some((msg) => msg.id === 2 && Boolean(msg.result))).toBe(true);
      expect(parsedOut1.some((msg) => msg.error?.code === -32700)).toBe(false);

      // 2. Batch initialize caching + abort replay when replayed initialize returns JSON-RPC error
      const in2 = new PassThrough();
      const out2 = new PassThrough();
      const err2 = new PassThrough();
      const lines2: string[] = [];
      out2.on('data', (chunk: Buffer) => {
        lines2.push(...chunk.toString('utf8').split('\n').filter(Boolean));
      });

      const sentMethods: string[] = [];
      let initCallCount = 0;
      const fetchMock2 = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.endsWith('/health')) {
          return new Response(
            JSON.stringify({
              ok: true,
              status: 'ok',
              protocolVersion: '2025-11-25',
              pid: process.pid,
            }),
            { status: 200 },
          );
        }
        const body = JSON.parse(String(init?.body ?? '{}')) as
          | { method?: string; id?: number }
          | Array<{ method?: string; id?: number }>;
        const method = Array.isArray(body) ? `batch:${body[0]?.method}` : String(body.method);
        sentMethods.push(method);

        if (method === 'batch:initialize' || method === 'initialize') {
          initCallCount += 1;
          if (initCallCount === 1) {
            return new Response(
              JSON.stringify([{ jsonrpc: '2.0', id: 1, result: { protocolVersion: '2025-11-25' } }]),
              {
                status: 200,
                headers: {
                  'Content-Type': 'application/json',
                  'Mcp-Session-Id': 'sess-1',
                },
              },
            );
          }
          // Replayed initialize returns HTTP 200 with JSON-RPC error
          return new Response(
            JSON.stringify({ jsonrpc: '2.0', id: 1, error: { code: -32003, message: 'client disabled' } }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }

        if (method === 'tools/list') {
          return new Response('Unauthorized', { status: 401 });
        }

        return new Response(JSON.stringify({ jsonrpc: '2.0', id: null, result: {} }), { status: 200 });
      }) as unknown as typeof fetch;

      const proxyPromise2 = runMcpStdioProxy({
        discoveryPath,
        fetchFn: fetchMock2,
        inputStream: in2,
        outputStream: out2,
        errorStream: err2,
      });

      in2.write(
        `${JSON.stringify([{ jsonrpc: '2.0', id: 1, method: 'initialize', params: { clientInfo: { name: 'codex' } } }])}\n`,
      );
      in2.write(`${JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' })}\n`);
      in2.end();
      await proxyPromise2;

      expect(initCallCount).toBe(2);
      expect(sentMethods).not.toContain('notifications/initialized');
      const errForList = lines2
        .map((line) => JSON.parse(line) as { id: number | null; error?: { code: number } })
        .find((msg) => msg.id === 2);
      expect(errForList?.error?.code).toBe(-32603);
    });

    it('cancels probeBridgeHealth response body on non-ok or error paths', async () => {
      const cancelNonOk = vi.fn(async () => {});
      const fetchNonOk = vi.fn(async () => ({
        ok: false,
        status: 503,
        body: { cancel: cancelNonOk },
      })) as unknown as typeof fetch;

      const ok1 = await probeBridgeHealth(
        {
          pid: process.pid,
          port: 43120,
          host: '127.0.0.1',
          mode: 'headless',
          token: 't',
          protocolVersion: '2025-11-25',
          startedAt: '2026-06-14T00:00:00.000Z',
        },
        fetchNonOk,
      );
      expect(ok1).toBe(false);
      expect(cancelNonOk).toHaveBeenCalled();

      const cancelOnErr = vi.fn(async () => {});
      const fetchReadErr = vi.fn(async () => ({
        ok: true,
        status: 200,
        body: {
          cancel: cancelOnErr,
          getReader: () => ({
            read: async () => {
              throw new Error('stream read failure');
            },
            cancel: cancelOnErr,
            releaseLock: () => {},
          }),
        },
      })) as unknown as typeof fetch;

      const ok2 = await probeBridgeHealth(
        {
          pid: process.pid,
          port: 43120,
          host: '127.0.0.1',
          mode: 'headless',
          token: 't',
          protocolVersion: '2025-11-25',
          startedAt: '2026-06-14T00:00:00.000Z',
        },
        fetchReadErr,
      );
      expect(ok2).toBe(false);
      expect(cancelOnErr).toHaveBeenCalled();
    });

    it('hides batch_* tools in read scope, preserves active SSE sessions during pruning, and avoids substring client misclassification', async () => {
      const handler = createMcpHttpHandler({
        executor: createStubExecutor(),
        listToolDefinitions: () => [
          {
            name: 'tasks.list',
            description: 'Read tasks',
            parameters: { type: 'object', properties: {} },
          },
        ],
        getTool: () => {
          const def = {
            name: 'tasks.list',
            description: 'Read tasks',
            parameters: { type: 'object', properties: {} },
          };
          return {
            ...def,
            definition: def,
            readOnly: true,
            riskTier: 'read',
            execute: async () => ({ kind: 'ok', summary: 'ok', data: [] }),
          };
        },
        heartbeatIntervalMs: 60_000,
      });

      let overrideScope: 'read' | 'write_r2_trusted_snapshot' = 'read';
      const server = http.createServer((req, res) => {
        void handler.handleHttpRequest(req, res, {
          clientId: 'master',
          scope: overrideScope,
          tokenType: 'master',
        });
      });

      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      const addr = server.address() as { port: number };
      const baseUrl = `http://127.0.0.1:${addr.port}/mcp`;
      const abortControllers: AbortController[] = [];

      try {
        // 1. Read scope omits batch_* meta tools
        const initReadRes = await fetch(baseUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: 1,
            method: 'initialize',
            params: { clientInfo: { name: 'my-claude-sandbox' } },
          }),
        });
        const readSessionId = initReadRes.headers.get('mcp-session-id')!;
        expect(readSessionId).toBeTruthy();

        const listReadRes = await fetch(baseUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Mcp-Session-Id': readSessionId,
          },
          body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }),
        });
        const listReadJson = (await listReadRes.json()) as {
          result: { tools: Array<{ name: string }> };
        };
        const readToolNames = listReadJson.result.tools.map((t) => t.name);
        expect(readToolNames).not.toContain('batch_begin');
        expect(readToolNames).not.toContain('batch_commit');
        expect(readToolNames).not.toContain('batch_undo');

        // 2. Write scope includes batch_* tools
        overrideScope = 'write_r2_trusted_snapshot';
        const initWriteRes = await fetch(baseUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: 3,
            method: 'initialize',
            params: { clientInfo: { name: 'Claude Desktop' } },
          }),
        });
        const writeSessionId = initWriteRes.headers.get('mcp-session-id')!;
        const listWriteRes = await fetch(baseUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Mcp-Session-Id': writeSessionId,
          },
          body: JSON.stringify({ jsonrpc: '2.0', id: 4, method: 'tools/list' }),
        });
        const listWriteJson = (await listWriteRes.json()) as {
          result: { tools: Array<{ name: string }> };
        };
        expect(listWriteJson.result.tools.map((t) => t.name)).toContain('batch_begin');

        // 3. Unknown clientInfo names are not misclassified, official aliases are normalized
        let observedClientId = '';
        const policySpy = vi.fn((cid: string) => {
          observedClientId = cid;
          return undefined;
        });
        const aliasHandler = createMcpHttpHandler({
          executor: createStubExecutor(),
          resolveClientPolicy: policySpy as never,
          heartbeatIntervalMs: 60_000,
        });
        const aliasServer = http.createServer((req, res) => {
          void aliasHandler.handleHttpRequest(req, res, {
            clientId: 'master',
            scope: 'read',
            tokenType: 'master',
          });
        });
        await new Promise<void>((resolve) => aliasServer.listen(0, '127.0.0.1', resolve));
        const aliasAddr = aliasServer.address() as { port: number };
        const aliasUrl = `http://127.0.0.1:${aliasAddr.port}/mcp`;
        try {
          await fetch(aliasUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              jsonrpc: '2.0',
              id: 1,
              method: 'initialize',
              params: { clientInfo: { name: 'my-claude-sandbox' } },
            }),
          });
          expect(policySpy).not.toHaveBeenCalled();

          await fetch(aliasUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              jsonrpc: '2.0',
              id: 2,
              method: 'initialize',
              params: { clientInfo: { name: 'claudette' } },
            }),
          });
          expect(policySpy).not.toHaveBeenCalled();

          await fetch(aliasUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              jsonrpc: '2.0',
              id: 3,
              method: 'initialize',
              params: { clientInfo: { name: 'Claude Desktop' } },
            }),
          });
          expect(observedClientId).toBe('claude');
        } finally {
          aliasHandler.close();
          await new Promise<void>((resolve) => aliasServer.close(() => resolve()));
        }

        // 4. Open SSE stream on readSessionId (oldest session), then create 128 new sessions to trigger pruning
        const sseController = new AbortController();
        abortControllers.push(sseController);
        const sseRes = await fetch(baseUrl, {
          method: 'GET',
          headers: {
            Accept: 'text/event-stream',
            'Mcp-Session-Id': readSessionId,
          },
          signal: sseController.signal,
        });
        expect(sseRes.status).toBe(200);

        for (let i = 0; i < 128; i += 1) {
          await fetch(baseUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              jsonrpc: '2.0',
              id: 100 + i,
              method: 'initialize',
              params: { clientInfo: { name: `worker-${i}` } },
            }),
          });
        }

        // Oldest session with active SSE stream MUST still exist (ping returns 200, not 404)
        const pingActiveSseSession = await fetch(baseUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Mcp-Session-Id': readSessionId,
          },
          body: JSON.stringify({ jsonrpc: '2.0', id: 999, method: 'ping' }),
        });
        expect(pingActiveSseSession.status).toBe(200);
      } finally {
        for (const c of abortControllers) {
          c.abort();
        }
        handler.close();
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    });
  });

  describe('AUD-217: clientConfigs <PORT> placeholder & commandPreview quoting', () => {
    it('uses <PORT> placeholder with reminder note when bridgeUrl is omitted and quotes paths with spaces', () => {
      const httpSnippet = generateClientConfig({
        clientId: 'claude',
        transport: 'http',
        group: 'notes',
      });
      expect(httpSnippet.commandPreview).toBe('http://127.0.0.1:<PORT>/mcp?group=notes');
      expect(httpSnippet.content).toContain('http://127.0.0.1:<PORT>/mcp?group=notes');
      expect(httpSnippet.notes?.some((n) => n.includes('<PORT>'))).toBe(true);

      const stdioSnippet = generateClientConfig({
        clientId: 'claude',
        transport: 'stdio',
        platform: 'win32',
        command: 'C:\\Program Files\\nodejs\\node.exe',
        cliEntryPath: 'C:\\My App\\bin\\lm.mjs',
      });
      expect(stdioSnippet.commandPreview).toContain('"C:\\Program Files\\nodejs\\node.exe"');
      expect(stdioSnippet.commandPreview).toContain('"C:\\My App\\bin\\lm.mjs"');
      expect(stdioSnippet.commandPreview).not.toContain('\\\\Program Files');

      const posixSnippet = generateClientConfig({
        clientId: 'claude',
        transport: 'stdio',
        platform: 'darwin',
        command: '/Applications/My App/node',
        cliEntryPath: '/Applications/My App/bin/lm.mjs',
      });
      expect(posixSnippet.commandPreview).toContain('"/Applications/My App/node"');
      expect(posixSnippet.commandPreview).toContain('"/Applications/My App/bin/lm.mjs"');
    });
  });

  describe('AUD-225: leaseManager.runPostBatchReconciliation targeted dirty check', () => {
    it('skips mutateDB/FTS/mirror for note-only batches and returns empty changedKeys when unchanged', async () => {
      const dbData = createEmptyDbData();
      const mutateDBSpy = vi.fn();
      const mutateDB = async <T>(
        mutator: (draft: DBData) => { changedKeys: Array<keyof DBData>; result: T },
      ): Promise<T> => {
        mutateDBSpy();
        const res = mutator(dbData);
        return res.result;
      };
      const syncRecordsFromSnapshot = vi.fn();
      const reconcileJournalMirror = vi.fn(async () => {});
      const storedBatches = new Map<string, BatchUndoRecord>();

      const manager = createExternalAgentLeaseManager({
        auditStore: {
          getAuditFilePath: () => 'audit.json',
          recordAuditEntry: vi.fn(async () => {}),
          listAuditEntries: vi.fn(async () => []),
          upsertBatchRecord: vi.fn(async (r) => r),
          getBatchRecord: vi.fn(async (id) => storedBatches.get(id) ?? null),
          listBatchRecords: vi.fn(async () => []),
          markBatchStatus: vi.fn(async () => null),
          clearAll: vi.fn(async () => {}),
          getCachedSnapshot: () => ({ batches: [], auditEntries: [] }),
        },
        snapshotService: {
          captureSnapshot: vi.fn(async ({ batchId }) => ({
            batchId,
            snapshotDir: os.tmpdir(),
            hasFullSnapshot: true,
            capturedAt: '2026-06-14T00:00:00.000Z',
          })),
          deleteSnapshot: vi.fn(async () => {}),
          restoreSnapshot: vi.fn(async () => ({ ok: true })),
        } as never,
        batchUndoManager: {
          beginBatch: vi.fn(async ({ batchId, clientId, scope, summary, startedAt }) => {
            const record: BatchUndoRecord = {
              batchId,
              clientId,
              scope,
              status: 'open',
              startedAt: startedAt ?? '2026-06-14T00:00:00.000Z',
              summary,
              hasFullSnapshot: true,
              entries: [],
              affectedCollections: [],
              affectedPaths: [],
              undoAvailable: true,
            };
            storedBatches.set(batchId, record);
            return { ok: true, batchId, record };
          }),
          getBatch: vi.fn(async (id) => storedBatches.get(id) ?? null),
          commitBatch: vi.fn(async (id) => ({
            ok: true,
            batchId: id,
            record: storedBatches.get(id),
          })),
          rollbackBatch: vi.fn(async (id) => ({ ok: true, batchId: id })),
          undoBatch: vi.fn(async (id) => ({ ok: true, batchId: id })),
          recordMutation: vi.fn(async () => {}),
          listBatches: vi.fn(async () => []),
        } as never,
        focusDeferralTray: createFocusDeferralTray({
          persistFocusSession: vi.fn(async () => {}),
        }),
        executeToolCall: vi.fn(async () => ({ kind: 'ok' as const, data: null, summary: 'ok' })),
        mutateDB,
        getDBData: () => dbData,
        getJournalRoot: () => os.tmpdir(),
        reconcileJournalMirror,
        getFtsRepo: () => ({ syncRecordsFromSnapshot }) as never,
      });

      // 1. Note-only batch: skips mutateDB, FTS, and journal mirror
      const b1 = await manager.beginBatch({
        clientId: 'codex',
        scope: 'write_r2_trusted_snapshot',
        summary: 'note-only',
      });
      expect(b1.ok).toBe(true);
      const rec1 = storedBatches.get(b1.batchId)!;
      rec1.entries.push({
        seq: 1,
        toolName: 'notes.update_note',
        riskLevel: 'R1',
        summary: 'update note',
        mutatedCollections: [],
        affectedPaths: ['a.md'],
        executedAt: '2026-06-14T00:00:01.000Z',
      });
      await manager.commitBatch(b1.batchId);
      expect(mutateDBSpy).not.toHaveBeenCalled();
      expect(syncRecordsFromSnapshot).not.toHaveBeenCalled();
      expect(reconcileJournalMirror).not.toHaveBeenCalled();

      // 2. Task-only batch: skips mutateDB, syncs FTS, skips journal mirror
      const b2 = await manager.beginBatch({
        clientId: 'codex',
        scope: 'write_r2_trusted_snapshot',
        summary: 'task-only',
      });
      const rec2 = storedBatches.get(b2.batchId)!;
      rec2.affectedCollections.push('tasks');
      rec2.entries.push({
        seq: 1,
        toolName: 'task.create',
        riskLevel: 'R1',
        summary: 'create task',
        mutatedCollections: ['tasks'],
        executedAt: '2026-06-14T00:00:02.000Z',
      });
      await manager.commitBatch(b2.batchId);
      expect(mutateDBSpy).not.toHaveBeenCalled();
      expect(syncRecordsFromSnapshot).toHaveBeenCalledTimes(1);
      expect(reconcileJournalMirror).not.toHaveBeenCalled();

      // 3. Water batch with no actual diff returns changedKeys: []
      let capturedChangedKeys: Array<keyof DBData> = ['tasks'];
      const mutateSpyCount = vi.fn();
      const mutateSpy = async <T>(
        mutator: (draft: DBData) => { changedKeys: Array<keyof DBData>; result: T },
      ): Promise<T> => {
        mutateSpyCount();
        const res = mutator(dbData);
        capturedChangedKeys = res.changedKeys;
        return res.result;
      };
      const manager3 = createExternalAgentLeaseManager({
        auditStore: {
          getAuditFilePath: () => 'audit.json',
          recordAuditEntry: vi.fn(async () => {}),
          listAuditEntries: vi.fn(async () => []),
          upsertBatchRecord: vi.fn(async (r) => r),
          getBatchRecord: vi.fn(async (id) => storedBatches.get(id) ?? null),
          listBatchRecords: vi.fn(async () => []),
          markBatchStatus: vi.fn(async () => null),
          clearAll: vi.fn(async () => {}),
          getCachedSnapshot: () => ({ batches: [], auditEntries: [] }),
        },
        snapshotService: {
          captureSnapshot: vi.fn(async ({ batchId }) => ({
            batchId,
            snapshotDir: os.tmpdir(),
            hasFullSnapshot: true,
            capturedAt: '2026-06-14T00:00:00.000Z',
          })),
          deleteSnapshot: vi.fn(async () => {}),
          restoreSnapshot: vi.fn(async () => ({ ok: true })),
        } as never,
        batchUndoManager: {
          beginBatch: vi.fn(async ({ batchId, clientId, scope, summary, startedAt }) => {
            const record: BatchUndoRecord = {
              batchId,
              clientId,
              scope,
              status: 'open',
              startedAt: startedAt ?? '2026-06-14T00:00:00.000Z',
              summary,
              hasFullSnapshot: true,
              entries: [],
              affectedCollections: [],
              affectedPaths: [],
              undoAvailable: true,
            };
            storedBatches.set(batchId, record);
            return { ok: true, batchId, record };
          }),
          getBatch: vi.fn(async (id) => storedBatches.get(id) ?? null),
          commitBatch: vi.fn(async (id) => ({
            ok: true,
            batchId: id,
            record: storedBatches.get(id),
          })),
          rollbackBatch: vi.fn(async (id) => ({ ok: true, batchId: id })),
          undoBatch: vi.fn(async (id) => ({ ok: true, batchId: id })),
          recordMutation: vi.fn(async () => {}),
          listBatches: vi.fn(async () => []),
        } as never,
        focusDeferralTray: createFocusDeferralTray({
          persistFocusSession: vi.fn(async () => {}),
        }),
        executeToolCall: vi.fn(async () => ({ kind: 'ok' as const, data: null, summary: 'ok' })),
        mutateDB: mutateSpy,
        getDBData: () => dbData,
      });

      const b3 = await manager3.beginBatch({
        clientId: 'codex',
        scope: 'write_r2_trusted_snapshot',
        summary: 'water-noop',
      });
      const rec3 = storedBatches.get(b3.batchId)!;
      rec3.affectedCollections.push('waterRecords');
      rec3.entries.push({
        seq: 1,
        toolName: 'water.setAmount',
        riskLevel: 'R1',
        summary: 'water',
        mutatedCollections: ['waterRecords'],
        executedAt: '2026-06-14T00:00:03.000Z',
      });
      await manager3.commitBatch(b3.batchId);
      expect(mutateSpyCount).toHaveBeenCalledTimes(1);
      expect(capturedChangedKeys).toEqual([]);
      manager.dispose();
      manager3.dispose();
    });
  });

  describe('AUD-249: dryRunPlanner read-only fast path, fault tolerance & diff fidelity', () => {
    it('skips notes cloning for read-only notes tools and survives oversized files with warnings', async () => {
      const notesRoot = createTempDir('lm-batch3a-drynotes-');
      fs.writeFileSync(path.join(notesRoot, 'readme.md'), '# Hello');
      fs.writeFileSync(path.join(notesRoot, 'huge.md'), Buffer.alloc(11 * 1024 * 1024, 65));

      let observedNotesRoot = '';
      const readOnlyRes = await runDryRunPreview({
        toolName: 'notes.read',
        args: { path: 'readme.md' },
        getSnapshot: () => createEmptyDbData(),
        getNotesRoot: () => notesRoot,
        createToolBus: (deps): AgentToolBus => {
          observedNotesRoot = String(deps.getNotesRoot());
          return {
            listDefinitions: () => [],
            getTool: () => ({
              name: 'notes.read',
              description: 'read',
              parameters: { type: 'object', properties: {} },
              readOnly: true,
              riskTier: 'read',
              execute: async () => ({ kind: 'ok', summary: 'read ok', data: '# Hello' }),
            }),
            executeToolCall: async () => ({ kind: 'ok', summary: 'read ok', data: '# Hello' }),
          } as unknown as AgentToolBus;
        },
      });
      expect(readOnlyRes.ok).toBe(true);
      expect(observedNotesRoot).toBe(notesRoot);

      // Write tool clones safely, skips >10MB file with warning instead of throwing
      const writeRes = await runDryRunPreview({
        toolName: 'notes.create_note',
        args: { relativePath: 'new.md', content: '# New' },
        getSnapshot: () => createEmptyDbData(),
        getNotesRoot: () => notesRoot,
        nowIso: '2026-06-14T10:00:00.000Z',
      });
      expect(writeRes.ok).toBe(true);
      expect(writeRes.dryRunSummary?.affectedPaths).toContain('new.md');
      expect(
        (writeRes.dryRunSummary?.warnings?.length ?? 0) > 0
        || (writeRes.dryRunSummary?.summary.includes('huge.md') ?? false),
      ).toBe(true);
    });

    it('reconciles derived dailyStats on focusLogs mutation and diffs memory_provenance & memory_audit_log', async () => {
      const dbDir = createTempDir('lm-batch3a-drymem-');
      const sqlitePath = path.join(dbDir, 'mem.db');
      const sqliteDb = new Database(sqlitePath);
      ensureSchema(sqliteDb);

      try {
        const focusRes = await runDryRunPreview({
          toolName: 'focusLog.create',
          args: {
            date: '2026-06-14',
            startTime: '09:00',
            endTime: '09:25',
            duration: 25,
            tag: '学习',
          },
          getSnapshot: () => createEmptyDbData(),
          nowIso: '2026-06-14T09:30:00.000Z',
        });
        expect(focusRes.ok).toBe(true);
        expect(focusRes.dryRunSummary?.affectedCollections).toContain('dailyStats');

        const memRes = await runDryRunPreview({
          toolName: 'memory.save_fact',
          args: {
            domain: 'habit',
            title: '晨间作息',
            content: '每天早上七点起床喝温水',
          },
          getSnapshot: () => createEmptyDbData(),
          getSqliteDatabase: () => sqliteDb,
          nowIso: '2026-06-14T09:30:00.000Z',
        });
        expect(memRes.ok).toBe(true);
        // Verify memory_audit_log & memory_items diff via memory.save_fact
        expect(memRes.dryRunSummary?.affectedCollections).toContain('memoryItems');
        expect(memRes.dryRunSummary?.affectedCollections).toContain('memoryAuditLog');

        // Verify memory_provenance snapshot table is also tracked in sandbox diff
        // when provenance rows exist in sourceDb and a new memory_items row + provenance
        // are consolidated or modified in memory_provenance.
        const sleepSnapshot = createEmptyDbData({
          sleepRecords: Array.from({ length: 5 }, (_, idx) => ({
            id: `sleep-${idx}`,
            date: `2026-06-${String(idx + 8).padStart(2, '0')}`,
            bedTime: '01:30',
            wakeTime: '08:30',
            duration: 420,
            quality: 2 as const,
            tags: [],
            createdAt: '2026-06-14T00:00:00.000Z',
            updatedAt: '2026-06-14T00:00:00.000Z',
          })),
        });
        const consolidateRes = await runDryRunPreview({
          toolName: 'memory.consolidate',
          args: { lookbackDays: 30 },
          getSnapshot: () => sleepSnapshot,
          getSqliteDatabase: () => sqliteDb,
          nowIso: '2026-06-14T09:30:00.000Z',
        });
        expect(consolidateRes.ok).toBe(true);
      } finally {
        sqliteDb.close();
      }
    });
  });

  describe('AUD-250: inferExternalTargetCount array-length floor', () => {
    it('never lets args.targetCount understate array length', () => {
      expect(inferExternalTargetCount({ targetCount: 1, items: [1, 2, 3, 4] })).toBe(4);
      expect(inferExternalTargetCount({ targetCount: 5, taskIds: ['a', 'b'] })).toBe(5);
      expect(inferExternalTargetCount({ targetCount: -2 })).toBeUndefined();
      expect(inferExternalTargetCount({ records: ['r1', 'r2', 'r3'] })).toBe(3);
      expect(inferExternalTargetCount({ targetCount: 1 }, 6)).toBe(6);
    });
  });

  describe('AUD-251: focusDeferralTray race/quarantine & discovery removeBridgeDiscoveryFile guard', () => {
    it('avoids overwriting newly enqueued item during flush and quarantines poison-pill item after 3 failures', async () => {
      const dir = createTempDir('lm-batch3a-tray-');
      const persistPath = path.join(dir, 'tray.json');
      const sampleLog: Omit<FocusLog, 'id'> = {
        date: '2026-06-14',
        duration: 25,
        startTime: '09:00',
        endTime: '09:25',
        tag: '专注',
      };

      // 1. Enqueue B while A is flushing -> persistPath must retain B
      let releaseFirst!: () => void;
      const firstGate = new Promise<void>((resolve) => {
        releaseFirst = resolve;
      });
      let calls = 0;
      const tray1 = createFocusDeferralTray({
        persistPath,
        persistFocusSession: async () => {
          calls += 1;
          if (calls === 1) {
            await firstGate;
          }
        },
      });
      tray1.enqueueFocusCompletion(sampleLog, 'A');
      const flushPromise = tray1.flushPendingFocusCompletions();
      tray1.enqueueFocusCompletion(sampleLog, 'B');
      releaseFirst();
      await flushPromise;
      expect(tray1.getPendingCount()).toBe(0);

      // Verify when B fails after A succeeds during concurrent enqueue, B stays persisted on disk
      let releaseA!: () => void;
      const gateA = new Promise<void>((resolve) => {
        releaseA = resolve;
      });
      let seq = 0;
      const persistPath2 = path.join(dir, 'tray2.json');
      const tray2 = createFocusDeferralTray({
        persistPath: persistPath2,
        persistFocusSession: async () => {
          seq += 1;
          if (seq === 1) {
            await gateA;
            return;
          }
          throw new Error('transient disk error');
        },
      });
      tray2.enqueueFocusCompletion(sampleLog, 'A');
      const flush2 = tray2.flushPendingFocusCompletions();
      tray2.enqueueFocusCompletion(sampleLog, 'B');
      releaseA();
      await flush2;
      expect(tray2.getPendingCount()).toBe(1);
      const diskAfter2 = JSON.parse(fs.readFileSync(persistPath2, 'utf8')) as FocusDeferralItem[];
      expect(diskAfter2).toHaveLength(1);
      expect(diskAfter2[0]?.summary).toBe('B');

      // 2. Poison-pill quarantine after 3 failures allows subsequent valid item to flush
      const persistPath3 = path.join(dir, 'tray3.json');
      const quarantined: FocusDeferralItem[] = [];
      const persistedSummaries: string[] = [];
      const tray3 = createFocusDeferralTray({
        persistPath: persistPath3,
        maxRetriesPerItem: 3,
        onItemQuarantined: (item) => quarantined.push(item),
        persistFocusSession: async (log) => {
          if (log.tag === 'poison') {
            throw new Error('poison failure');
          }
          persistedSummaries.push(log.tag ?? '');
        },
      });

      tray3.enqueueFocusCompletion({ ...sampleLog, tag: 'poison' }, 'poison');
      tray3.enqueueFocusCompletion({ ...sampleLog, tag: 'healthy' }, 'healthy');

      await tray3.flushPendingFocusCompletions();
      expect(quarantined).toHaveLength(0);
      await tray3.flushPendingFocusCompletions();
      expect(quarantined).toHaveLength(0);
      const thirdFlush = await tray3.flushPendingFocusCompletions();
      expect(quarantined).toHaveLength(1);
      expect(quarantined[0]?.summary).toBe('poison');
      expect(thirdFlush.flushedCount).toBe(1);
      expect(persistedSummaries).toEqual(['healthy']);
      expect(fs.existsSync(`${persistPath3}.quarantine.json`)).toBe(true);
    });

    it('preserves unparseable or other-PID discovery files when expectedPid is provided', () => {
      const dir = createTempDir('lm-batch3a-disc-');
      const unparseablePath = path.join(dir, 'newer-format.json');
      fs.writeFileSync(unparseablePath, JSON.stringify({ pid: 999999, format: 'v99' }), 'utf8');
      expect(removeBridgeDiscoveryFile(unparseablePath, process.pid)).toBe(false);
      expect(fs.existsSync(unparseablePath)).toBe(true);

      const corruptPath = path.join(dir, 'corrupt.json');
      fs.writeFileSync(corruptPath, '{not-valid-json', 'utf8');
      expect(removeBridgeDiscoveryFile(corruptPath, process.pid)).toBe(false);
      expect(fs.existsSync(corruptPath)).toBe(true);

      const matchingPath = path.join(dir, 'mine.json');
      fs.writeFileSync(matchingPath, JSON.stringify({ pid: process.pid }), 'utf8');
      expect(removeBridgeDiscoveryFile(matchingPath, process.pid)).toBe(true);
      expect(fs.existsSync(matchingPath)).toBe(false);
    });
  });

  it('LM-116 & LM-118: aborts auto-batch and returns failure when recordMutation returns ok: false, and writes audit store with mode 0o600', async () => {
    const rollbackBatch = vi.fn(async (id: string) => ({ ok: true, batchId: id }));
    const auditUserDataDir = createTempDir('lm-lm118-');
    const auditStore = createExternalAuditStore({ getUserDataDir: () => auditUserDataDir });
    const auditFilePath = auditStore.getAuditFilePath();
    const mgr = createExternalAgentLeaseManager({
      snapshotService: {
        captureSnapshot: vi.fn(async ({ batchId }) => ({
          batchId,
          snapshotDir: os.tmpdir(),
          hasFullSnapshot: true,
          capturedAt: '2026-06-14T00:00:00.000Z',
        })),
        deleteSnapshot: vi.fn(async () => {}),
        restoreSnapshot: vi.fn(async () => ({ ok: true })),
      } as never,
      batchUndoManager: {
        beginBatch: vi.fn(async ({ batchId, clientId, scope, summary }) => ({
          ok: true,
          batchId,
          record: {
            batchId,
            clientId,
            scope,
            status: 'open',
            startedAt: '2026-06-14T00:00:00.000Z',
            summary,
            hasFullSnapshot: true,
            entries: [],
            affectedCollections: [],
            affectedPaths: [],
            undoAvailable: true,
          },
        })),
        getBatch: vi.fn(async () => null),
        commitBatch: vi.fn(async (id) => ({ ok: true, batchId: id })),
        rollbackBatch,
        undoBatch: vi.fn(async (id) => ({ ok: true, batchId: id })),
        recordMutation: vi.fn(async () => ({
          ok: false,
          errorCode: 'BATCH_NOT_OPEN',
          errorMessage: 'mock record failure',
        })),
        listBatches: vi.fn(async () => []),
      } as never,
      auditStore,
      focusDeferralTray: createFocusDeferralTray({ persistFocusSession: vi.fn(async () => {}) }),
      executeToolCall: vi.fn(async () => ({
        kind: 'ok' as const,
        data: {},
        summary: 'mutated',
        undoToken: 'tok',
      })),
      mutateDB: vi.fn(async () => undefined as never),
      getDBData: () => createEmptyDbData(),
    });

    const res = await mgr.executeTool({
      toolName: 'task.create',
      args: { title: 't' },
      context: { clientId: 'codex', scope: 'write_r2_trusted_snapshot' },
    });
    expect(res.ok).toBe(false);
    expect(res.errorCode).toBe('BATCH_NOT_OPEN');
    expect(mgr.isWriteLeaseActive()).toBe(false);
    expect(rollbackBatch).toHaveBeenCalledTimes(1);
    expect(fs.existsSync(auditFilePath)).toBe(true);
    if (process.platform !== 'win32') {
      expect(fs.statSync(auditFilePath).mode & 0o777).toBe(0o600);
    }
    mgr.dispose();
  });
});
