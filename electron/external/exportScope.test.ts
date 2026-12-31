// @vitest-environment node
import http from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  BridgeDiscoveryRecord,
  ExternalAgentLeaseState,
  ExternalBridgeStatusSnapshot,
} from '../../src/shared/externalAgentTypes';
import type { DBData } from '../../src/types';
import { mergeSettings } from '../../src/shared/settings';
import { createSummaryTools } from '../ai/tools/summaryTools';
import { createAgentToolRegistry } from '../ai/tools/toolRegistry';
import {
  createBridgeAuthManager,
  narrowBridgeScope,
  narrowExportScope,
  parseExportScopeHeader,
} from './bridgeAuth';
import {
  matchToolDomainGroup,
  type BridgeExecuteToolRequest,
  type BridgeExecuteToolResponse,
  type ExternalBridgeExecutor,
} from './bridgeContract';
import { generateClientConfig } from './clientConfigs';
import { CLI_EXIT_CODES, runCli } from './lmCli';
import { runMcpStdioProxy } from './mcpStdioProxy';
import { createMcpHttpHandler } from './mcpServer';
import {
  assertExportScopeAllowed,
  classifyExternalRisk,
  classifyExternalToolAccess,
  ExternalRiskError,
  isExportActionTool,
} from './riskEngine';

const NOW_ISO = '2026-12-25T15:00:00.000Z';
const activeServers: http.Server[] = [];

afterEach(async () => {
  while (activeServers.length > 0) {
    const srv = activeServers.pop();
    if (srv) {
      await new Promise<void>((resolve) => srv.close(() => resolve()));
    }
  }
});

describe('external independent export scope (AI-08)', () => {
  it('riskEngine classifies summary.export_image as R0 + requiresExportScope without write lease, and summary.get_export_payload as plain R0', () => {
    expect(isExportActionTool('summary.export_image')).toBe(true);
    expect(isExportActionTool('summary.get_export_payload')).toBe(false);

    expect(classifyExternalRisk({ toolName: 'summary.get_export_payload' })).toBe('R0');
    expect(classifyExternalRisk({ toolName: 'summary.export_image' })).toBe('R0');
    expect(
      classifyExternalRisk({ toolName: 'summary.export_image', args: { hardDelete: true } }),
    ).toBe('R3');

    expect(classifyExternalToolAccess({ toolName: 'summary.get_export_payload' })).toEqual({
      riskLevel: 'R0',
      requiresExportScope: false,
      requiresWriteLease: false,
    });
    expect(classifyExternalToolAccess({ toolName: 'summary.export_image' })).toEqual({
      riskLevel: 'R0',
      requiresExportScope: true,
      requiresWriteLease: false,
    });
    expect(
      classifyExternalToolAccess({ toolName: 'summary.export_image', args: { clearAll: true } }),
    ).toEqual({
      riskLevel: 'R3',
      requiresExportScope: false,
      requiresWriteLease: false,
    });
    expect(matchToolDomainGroup('summary.get_export_payload', 'core')).toBe(true);
    expect(matchToolDomainGroup('summary.export_image', 'core')).toBe(true);

    expect(() => assertExportScopeAllowed(false, 'write_r2_trusted_snapshot')).toThrow(ExternalRiskError);
    expect(() => assertExportScopeAllowed(undefined, 'read')).toThrow(ExternalRiskError);
    try {
      assertExportScopeAllowed(false, 'read');
    } catch (error) {
      expect(error).toBeInstanceOf(ExternalRiskError);
      expect((error as ExternalRiskError).code).toBe('EXPORT_SCOPE_REQUIRED');
      expect((error as ExternalRiskError).statusCode).toBe(403);
    }
    expect(() => assertExportScopeAllowed(true, 'read')).not.toThrow();
  });

  it('bridgeAuth defaults allowExport=false, enforces one-way X-LM-Export-Scope narrowing, and never elevates DB writes via export sugar', () => {
    const auth = createBridgeAuthManager({
      masterToken: 'master-tok-123',
      defaultScope: 'read',
    });

    // Default policies have allowExport === false
    expect(auth.getClientPolicy('claude').allowExport).toBe(false);
    expect(narrowBridgeScope('write_r2_trusted_snapshot', 'export')).toBe('read');
    expect(narrowBridgeScope('read', 'export')).toBe('read');
    expect(parseExportScopeHeader('0')).toBe(false);
    expect(parseExportScopeHeader('false')).toBe(false);
    expect(parseExportScopeHeader('1')).toBe(true);
    expect(parseExportScopeHeader('weird')).toBe(false);
    expect(narrowExportScope(false, '1')).toBe(false);
    expect(narrowExportScope(true, '0')).toBe(false);
    expect(narrowExportScope(true, 'false')).toBe(false);
    expect(narrowExportScope(true, '1')).toBe(true);

    // Master token with X-LM-Export-Scope: 1 CANNOT elevate when policy.allowExport === false
    const deniedAuth = auth.authenticateRequest({
      authorization: 'Bearer master-tok-123',
      'x-lm-client-id': 'claude',
      'x-lm-export-scope': '1',
    });
    expect(deniedAuth.ok).toBe(true);
    if (deniedAuth.ok) {
      expect(deniedAuth.allowExport).toBe(false);
    }

    // Enable allowExport on claude while keeping scope='read' (orthogonal!)
    auth.updateClientPolicy('claude', { scope: 'read', allowExport: true });
    const grantedAuth = auth.authenticateRequest({
      authorization: 'Bearer master-tok-123',
      'x-lm-client-id': 'claude',
    });
    expect(grantedAuth.ok).toBe(true);
    if (grantedAuth.ok) {
      expect(grantedAuth.scope).toBe('read');
      expect(grantedAuth.allowExport).toBe(true);
    }

    // Request header X-LM-Export-Scope: false narrows it down to false
    const narrowedAuth = auth.authenticateRequest({
      authorization: 'Bearer master-tok-123',
      'x-lm-client-id': 'claude',
      'x-lm-export-scope': 'false',
    });
    expect(narrowedAuth.ok).toBe(true);
    if (narrowedAuth.ok) {
      expect(narrowedAuth.allowExport).toBe(false);
    }

    // Scoped token persists allowExport and respects live policy revocation
    const { token: scopedTok } = auth.issueClientToken('codex', {
      scope: 'read',
      allowExport: true,
    });
    const scopedOk = auth.authenticateRequest({ authorization: `Bearer ${scopedTok}` });
    expect(scopedOk.ok).toBe(true);
    if (scopedOk.ok) {
      expect(scopedOk.allowExport).toBe(true);
      expect(scopedOk.scope).toBe('read');
    }

    // Persisted snapshot restores allowExport
    const persisted = auth.exportScopedTokens();
    const restoredAuth = createBridgeAuthManager({
      masterToken: 'master-tok-123',
      initialPolicies: auth.getClientPolicies(),
      initialScopedTokens: persisted,
    });
    const restoredCheck = restoredAuth.authenticateRequest({
      authorization: `Bearer ${scopedTok}`,
    });
    expect(restoredCheck.ok).toBe(true);
    if (restoredCheck.ok) {
      expect(restoredCheck.allowExport).toBe(true);
    }

    // Turning off policy.allowExport immediately blocks existing scoped token
    restoredAuth.updateClientPolicy('codex', { allowExport: false });
    const revokedExportCheck = restoredAuth.authenticateRequest({
      authorization: `Bearer ${scopedTok}`,
    });
    expect(revokedExportCheck.ok).toBe(true);
    if (revokedExportCheck.ok) {
      expect(revokedExportCheck.allowExport).toBe(false);
    }
  });

  it('mcpServer exposes summary_export_image without _batchId, rejects with -32003 EXPORT_SCOPE_REQUIRED by default, and allows under read + allowExport without write batch', async () => {
    const db: DBData = {
      tasks: [],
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
      settings: mergeSettings(),
    };
    const toolBus = createAgentToolRegistry(createSummaryTools({ getSnapshot: () => db, now: () => NOW_ISO }));

    let claudeAllowExport = false;
    const beginBatchMock = vi.fn();
    const executeToolMock = vi.fn(
      async (req: BridgeExecuteToolRequest): Promise<BridgeExecuteToolResponse> => ({
        ok: true,
        toolName: req.toolName,
        riskLevel: 'R0',
        undoAvailable: false,
        outcome: {
          kind: 'ok',
          data: { ok: true, allowExport: req.context.allowExport },
          summary: `executed ${req.toolName}`,
        },
      }),
    );

    const leaseState: ExternalAgentLeaseState = {
      mode: 'idle',
      leaseId: null,
      batchId: null,
      clientId: null,
      readCountActive: 0,
      deferredFocusCount: 0,
    };

    const executor: ExternalBridgeExecutor = {
      executeTool: executeToolMock,
      beginBatch: beginBatchMock,
      commitBatch: vi.fn(),
      undoBatch: vi.fn(),
      getStatus: (): ExternalBridgeStatusSnapshot => ({
        running: true,
        mode: 'headless',
        host: '127.0.0.1',
        port: 43120,
        protocolVersion: '2025-11-25',
        startedAt: NOW_ISO,
        idleTimeoutMs: 300_000,
        leaseState,
        clientPolicies: {
          claude: {
            clientId: 'claude',
            enabled: true,
            scope: 'read',
            allowExport: claudeAllowExport,
            updatedAt: NOW_ISO,
          },
        } as ExternalBridgeStatusSnapshot['clientPolicies'],
        recentBatches: [],
      }),
      getLeaseState: () => leaseState,
    };

    const mcpHandler = createMcpHttpHandler({
      executor,
      toolBus,
      defaultClientId: 'claude',
      defaultScope: 'read',
      resolveClientPolicy: (clientId) => ({
        clientId,
        enabled: true,
        scope: 'read',
        allowExport: claudeAllowExport,
        updatedAt: NOW_ISO,
      }),
    });

    const server = http.createServer(async (req, res) => {
      await mcpHandler.handleHttpRequest(req, res, {
        clientId: 'claude',
        scope: 'read',
        tokenType: 'master',
      });
    });
    activeServers.push(server);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('expected port');
    const url = `http://127.0.0.1:${address.port}/mcp?group=core`;

    // 1. tools/list check: summary_export_image has _dryRun, NO _batchId, readOnlyHint=false
    const listRes = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    });
    const listJson = (await listRes.json()) as {
      result: {
        tools: Array<{
          name: string;
          inputSchema?: { properties?: Record<string, unknown> };
          annotations?: Record<string, unknown>;
        }>;
      };
    };
    const exportTool = listJson.result.tools.find((t) => t.name === 'summary_export_image');
    expect(exportTool).toBeDefined();
    expect(exportTool?.inputSchema?.properties?._batchId).toBeUndefined();
    expect(exportTool?.inputSchema?.properties?._dryRun).toBeDefined();
    expect(exportTool?.annotations).toEqual({
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    });

    // 2. Default allowExport=false -> JSON-RPC -32003 + EXPORT_SCOPE_REQUIRED
    const deniedRes = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-LM-Export-Scope': '1' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: { name: 'summary_export_image', arguments: { template: 'daily', date: '2026-12-25' } },
      }),
    });
    const deniedJson = (await deniedRes.json()) as {
      error?: { code: number; data?: { errorCode?: string } };
    };
    expect(deniedJson.error?.code).toBe(-32003);
    expect(deniedJson.error?.data?.errorCode).toBe('EXPORT_SCOPE_REQUIRED');
    expect(executeToolMock).not.toHaveBeenCalled();

    // 3. summary_get_export_payload works even while allowExport=false
    const payloadRes = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: { name: 'summary_get_export_payload', arguments: { template: 'daily', date: '2026-12-25' } },
      }),
    });
    const payloadJson = (await payloadRes.json()) as { result?: { isError?: boolean } };
    expect(payloadJson.result?.isError).toBe(false);
    expect(executeToolMock).toHaveBeenCalledTimes(1);

    // 4. Enable allowExport=true under read scope -> succeeds WITHOUT beginBatch
    claudeAllowExport = true;
    const okRes = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 4,
        method: 'tools/call',
        params: { name: 'summary_export_image', arguments: { template: 'daily', date: '2026-12-25' } },
      }),
    });
    const okJson = (await okRes.json()) as {
      result?: { isError?: boolean; structuredContent?: { ok: boolean } };
    };
    expect(okJson.result?.isError).toBe(false);
    expect(okJson.result?.structuredContent?.ok).toBe(true);
    expect(beginBatchMock).not.toHaveBeenCalled();
    expect(executeToolMock).toHaveBeenLastCalledWith(
      expect.objectContaining({
        toolName: 'summary.export_image',
        context: expect.objectContaining({
          scope: 'read',
          allowExport: true,
        }),
      }),
    );

    // 5. One-way narrowing via X-LM-Export-Scope: 0 blocks even when policy.allowExport=true
    const narrowedRes = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-LM-Export-Scope': '0' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 5,
        method: 'tools/call',
        params: { name: 'summary_export_image', arguments: { template: 'daily', date: '2026-12-25' } },
      }),
    });
    const narrowedJson = (await narrowedRes.json()) as {
      error?: { code: number; data?: { errorCode?: string } };
    };
    expect(narrowedJson.error?.code).toBe(-32003);
    expect(narrowedJson.error?.data?.errorCode).toBe('EXPORT_SCOPE_REQUIRED');
  });

  it('lmCli supports summary payload/export, --allow-export, --scope export (never elevating DB writes), and exit code 4 on EXPORT_SCOPE_REQUIRED', async () => {
    const fakeBridge: BridgeDiscoveryRecord = {
      pid: process.pid,
      port: 49999,
      host: '127.0.0.1',
      mode: 'headless',
      token: 'tok-cli',
      protocolVersion: '2025-11-25',
      startedAt: NOW_ISO,
    };

    const requests: Array<{ headers: Record<string, string>; body: Record<string, unknown> }> = [];
    const mockFetch = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      const headers = (init?.headers ?? {}) as Record<string, string>;
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
      requests.push({ headers, body });

      if (body.toolName === 'summary.export_image' && headers['X-LM-Export-Scope'] !== '1') {
        return new Response(
          JSON.stringify({
            ok: false,
            toolName: 'summary.export_image',
            riskLevel: 'R0',
            undoAvailable: false,
            errorCode: 'EXPORT_SCOPE_REQUIRED',
            errorMessage: '未开启允许导出总结图权限',
          }),
          { status: 403, headers: { 'Content-Type': 'application/json' } },
        );
      }

      return new Response(
        JSON.stringify({
          ok: true,
          toolName: body.toolName,
          riskLevel: 'R0',
          undoAvailable: false,
          outcome: { kind: 'ok', data: { ok: true }, summary: 'done' },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }) as unknown as typeof fetch;

    const out: string[] = [];
    const err: string[] = [];

    // 1. lm summary payload
    const code1 = await runCli(
      ['summary', 'payload', '--template', 'daily', '--date', '2026-12-25', '--json'],
      {
        ensureBridgeOnline: async () => fakeBridge,
        fetchFn: mockFetch,
        stdout: (s) => out.push(s),
        stderr: (s) => err.push(s),
      },
    );
    expect(code1).toBe(CLI_EXIT_CODES.SUCCESS);
    expect(requests[0]?.body.toolName).toBe('summary.get_export_payload');
    expect(requests[0]?.body.args).toEqual({ template: 'daily', date: '2026-12-25' });

    // 2. lm summary export without --allow-export -> server returns EXPORT_SCOPE_REQUIRED -> exit code 4
    const code2 = await runCli(
      ['summary', 'export', '--template', 'daily', '--date', '2026-12-25', '--json'],
      {
        ensureBridgeOnline: async () => fakeBridge,
        fetchFn: mockFetch,
        stdout: (s) => out.push(s),
        stderr: (s) => err.push(s),
      },
    );
    expect(code2).toBe(CLI_EXIT_CODES.FORBIDDEN_OR_SCOPE_DENIED);

    // 3. lm summary export --scope export -> X-LM-Scope: read (never write!) + X-LM-Export-Scope: 1
    const code3 = await runCli(
      [
        'summary',
        'export',
        '--template',
        'weekly',
        '--start-date',
        '2026-12-14',
        '--end-date',
        '2026-12-20',
        '--scope',
        'export',
        '--theme',
        'emerald',
        '--color-mode',
        'dark',
        '--json',
      ],
      {
        ensureBridgeOnline: async () => fakeBridge,
        fetchFn: mockFetch,
        stdout: (s) => out.push(s),
        stderr: (s) => err.push(s),
      },
    );
    expect(code3).toBe(CLI_EXIT_CODES.SUCCESS);
    expect(requests[2]?.headers['X-LM-Scope']).toBe('read');
    expect(requests[2]?.headers['X-LM-Export-Scope']).toBe('1');
    expect(requests[2]?.body.toolName).toBe('summary.export_image');
    expect(requests[2]?.body.args).toEqual({
      template: 'weekly',
      startDate: '2026-12-14',
      endDate: '2026-12-20',
      theme: 'emerald',
      colorMode: 'dark',
    });

    // 4. clientConfigs includes independent export permission guidance and optional X-LM-Export-Scope header
    const snippet = generateClientConfig({
      clientId: 'claude',
      transport: 'http',
      scopePreset: 'read',
      allowExport: true,
      bridgeUrl: 'http://127.0.0.1:43120/mcp',
      bearerToken: 'tok-1',
    });
    expect(snippet.allowExport).toBe(true);
    expect(snippet.content).toContain('"X-LM-Export-Scope": "1"');
    expect((snippet.notes ?? []).join('\n')).toContain('允许导出总结图');
  });

  it('MC-01: allows live Hub allowExport upgrade on the same session unless initialized with explicit X-LM-Export-Scope: 0', async () => {
    const db: DBData = {
      tasks: [],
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
      settings: mergeSettings(),
    };
    const toolBus = createAgentToolRegistry(createSummaryTools({ getSnapshot: () => db, now: () => NOW_ISO }));

    let claudeAllowExport = false;
    const executeToolMock = vi.fn(
      async (req: BridgeExecuteToolRequest): Promise<BridgeExecuteToolResponse> => ({
        ok: true,
        toolName: req.toolName,
        riskLevel: 'R0',
        undoAvailable: false,
        outcome: { kind: 'ok', data: { ok: true }, summary: `executed ${req.toolName}` },
      }),
    );
    const leaseState: ExternalAgentLeaseState = {
      mode: 'idle',
      leaseId: null,
      batchId: null,
      clientId: null,
      readCountActive: 0,
      deferredFocusCount: 0,
    };
    const executor: ExternalBridgeExecutor = {
      executeTool: executeToolMock,
      beginBatch: vi.fn(),
      commitBatch: vi.fn(),
      undoBatch: vi.fn(),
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
        recentBatches: [],
      }),
      getLeaseState: () => leaseState,
    };

    const mcpHandler = createMcpHttpHandler({
      executor,
      toolBus,
      defaultClientId: 'claude',
      defaultScope: 'read',
      resolveClientPolicy: (clientId) => ({
        clientId,
        enabled: true,
        scope: 'read',
        allowExport: claudeAllowExport,
        updatedAt: NOW_ISO,
      }),
    });

    const server = http.createServer(async (req, res) => {
      await mcpHandler.handleHttpRequest(req, res, {
        clientId: 'claude',
        scope: 'read',
        allowExport: claudeAllowExport,
        tokenType: 'master',
      });
    });
    activeServers.push(server);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('expected port');
    const url = `http://127.0.0.1:${address.port}/mcp?group=core`;

    try {
      // Session A: initialized WITHOUT X-LM-Export-Scope while server has allowExport=false
      const initARes = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }),
      });
      const sidA = initARes.headers.get('mcp-session-id')!;

      // Session B: initialized WITH explicit X-LM-Export-Scope: 0
      const initBRes = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-LM-Export-Scope': '0' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'initialize', params: {} }),
      });
      const sidB = initBRes.headers.get('mcp-session-id')!;

      // Hub upgrades allowExport to true live
      claudeAllowExport = true;

      // Session A immediately gains export permission
      const callARes = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Mcp-Session-Id': sidA },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 3,
          method: 'tools/call',
          params: { name: 'summary_export_image', arguments: { template: 'daily', date: '2026-12-25' } },
        }),
      });
      const callAJson = (await callARes.json()) as { result?: { isError?: boolean } };
      expect(callAJson.result?.isError).toBe(false);

      // Session B stays pinned to false because client explicitly narrowed on initialize
      const callBRes = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Mcp-Session-Id': sidB },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 4,
          method: 'tools/call',
          params: { name: 'summary_export_image', arguments: { template: 'daily', date: '2026-12-25' } },
        }),
      });
      const callBJson = (await callBRes.json()) as { error?: { code: number; data?: { errorCode?: string } } };
      expect(callBJson.error?.code).toBe(-32003);
      expect(callBJson.error?.data?.errorCode).toBe('EXPORT_SCOPE_REQUIRED');
    } finally {
      mcpHandler.close();
    }
  });

  it('MC-03: lmCli forwards allowExport to runMcpStdioProxy and proxy emits X-LM-Export-Scope header', async () => {
    const capturedOpts: Array<Record<string, unknown>> = [];
    const runStdioProxy = vi.fn(async (opts?: Parameters<typeof runMcpStdioProxy>[0]) => {
      capturedOpts.push((opts ?? {}) as Record<string, unknown>);
    });

    await runCli(['mcp-stdio', '--allow-export'], { runStdioProxy });
    await runCli(['mcp-stdio', '--allow-export=false'], { runStdioProxy });
    await runCli(['mcp-stdio', '--scope', 'export'], { runStdioProxy });
    await runCli(['mcp-stdio', '--scope', 'read'], { runStdioProxy });

    expect(capturedOpts[0]?.allowExport).toBe(true);
    expect(capturedOpts[1]?.allowExport).toBe(false);
    expect(capturedOpts[2]?.scope).toBe('read');
    expect(capturedOpts[2]?.allowExport).toBe(true);
    expect('allowExport' in (capturedOpts[3] ?? {})).toBe(false);

    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'lm-mc03-proxy-'));
    try {
      const discoveryPath = path.join(tmpDir, 'bridge-discovery.json');
      await fs.writeFile(
        discoveryPath,
        JSON.stringify({
          pid: process.pid,
          port: 49998,
          host: '127.0.0.1',
          mode: 'headless',
          token: 'tok-mc03',
          protocolVersion: '2025-11-25',
          startedAt: NOW_ISO,
        }),
        'utf8',
      );

      for (const [allowExport, expectedHeader] of [
        [true, '1'],
        [false, '0'],
        [undefined, null],
      ] as const) {
        const seenHeaders: Array<string | null> = [];
        const fakeFetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
          const url = String(input);
          if (url.endsWith('/health')) {
            return new Response(
              JSON.stringify({ ok: true, status: 'ok', protocolVersion: '2025-11-25', pid: process.pid }),
              { status: 200 },
            );
          }
          seenHeaders.push(new Headers(init?.headers).get('x-lm-export-scope'));
          return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: {} }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        });

        const stdin = new PassThrough();
        const proxyPromise = runMcpStdioProxy({
          discoveryPath,
          ...(allowExport !== undefined ? { allowExport } : {}),
          fetchFn: fakeFetch as unknown as typeof fetch,
          inputStream: stdin,
          outputStream: new PassThrough(),
          errorStream: new PassThrough(),
        });
        stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' })}\n`);
        stdin.end();
        await proxyPromise;

        expect(seenHeaders).toEqual([expectedHeader]);
      }
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});
