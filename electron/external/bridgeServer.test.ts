import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  ExternalAgentLeaseState,
  ExternalBridgeStatusSnapshot,
  ExternalRiskLevel,
} from '../../src/shared/externalAgentTypes';
import type {
  BridgeBeginBatchRequest,
  BridgeExecuteToolRequest,
  ExternalBridgeExecutor,
} from './bridgeContract';
import {
  createBridgeAuthManager,
  generateBridgeToken,
  isAllowedLoopbackHost,
  isForbiddenBrowserOrigin,
  narrowBridgeScope,
  resolveClaimedClientId,
  verifyBearerToken,
} from './bridgeAuth';
import {
  getBridgeDiscoveryPath,
  isProcessAlive,
  readBridgeDiscoveryFile,
  removeBridgeDiscoveryFile,
  writeBridgeDiscoveryFile,
} from './discovery';
import { createExternalBridgeServer } from './bridgeServer';
import { createHeadlessBridgeLifecycle } from './headlessLifecycle';

const tempDirs: string[] = [];

function makeTempDir(prefix = 'lm-bridge-test-'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function createStubExecutor(overrides: Partial<ExternalBridgeExecutor> = {}): ExternalBridgeExecutor {
  const defaultLease: ExternalAgentLeaseState = {
    mode: 'idle',
    leaseId: null,
    batchId: null,
    clientId: null,
    readCountActive: 0,
    deferredFocusCount: 0,
  };
  const defaultStatus: ExternalBridgeStatusSnapshot = {
    running: true,
    mode: 'headless',
    host: '127.0.0.1',
    port: 0,
    protocolVersion: '2025-11-25',
    startedAt: '2026-12-18T00:00:00.000Z',
    idleTimeoutMs: 300_000,
    leaseState: defaultLease,
    clientPolicies: {} as ExternalBridgeStatusSnapshot['clientPolicies'],
    recentBatches: [],
  };

  return {
    executeTool: vi.fn(async (req: BridgeExecuteToolRequest) => ({
      ok: true,
      toolName: req.toolName,
      riskLevel: (req.toolName.endsWith('.list') ? 'R0' : 'R1') as ExternalRiskLevel,
      undoAvailable: false,
      outcome: {
        kind: 'ok' as const,
        data: { echoed: req.args },
        summary: `executed ${req.toolName}`,
      },
    })),
    beginBatch: vi.fn(async (req: BridgeBeginBatchRequest) => ({
      ok: true,
      batchId: 'batch-1',
      record: {
        batchId: 'batch-1',
        clientId: req.clientId,
        scope: req.scope,
        status: 'open' as const,
        startedAt: '2026-12-18T00:00:00.000Z',
        summary: req.summary ?? 'batch',
        hasFullSnapshot: true,
        entries: [],
        affectedCollections: [],
        affectedPaths: [],
        undoAvailable: false,
      },
    })),
    commitBatch: vi.fn(async (batchId) => ({ ok: true, batchId })),
    undoBatch: vi.fn(async (batchId) => ({ ok: true, batchId })),
    getStatus: vi.fn(() => defaultStatus),
    getLeaseState: vi.fn(() => defaultLease),
    ...overrides,
  };
}

function sendRawHttpRequest(options: {
  port: number;
  method: string;
  path: string;
  headers?: Record<string, string>;
  body?: string;
}): Promise<{ statusCode: number; headers: http.IncomingHttpHeaders; body: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: '127.0.0.1',
        port: options.port,
        method: options.method,
        path: options.path,
        headers: options.headers,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
        res.on('end', () => {
          resolve({
            statusCode: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks).toString('utf8'),
          });
        });
      },
    );
    req.on('error', reject);
    if (options.body !== undefined) {
      req.write(options.body);
    }
    req.end();
  });
}

let savedUserDataDirEnv: string | undefined;

beforeEach(() => {
  savedUserDataDirEnv = process.env.LM_USER_DATA_DIR;
});

afterEach(() => {
  if (savedUserDataDirEnv !== undefined) {
    process.env.LM_USER_DATA_DIR = savedUserDataDirEnv;
  } else {
    delete process.env.LM_USER_DATA_DIR;
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('bridgeAuth', () => {
  it('generates 256-bit hex tokens and verifies them in constant time', () => {
    const tokenA = generateBridgeToken();
    const tokenB = generateBridgeToken();

    expect(tokenA).toMatch(/^[0-9a-f]{64}$/);
    expect(tokenB).toMatch(/^[0-9a-f]{64}$/);
    expect(tokenA).not.toBe(tokenB);

    expect(verifyBearerToken(tokenA, tokenA)).toBe(true);
    expect(verifyBearerToken(tokenA, tokenB)).toBe(false);
    expect(verifyBearerToken(`${tokenA}x`, tokenA)).toBe(false);
    expect(verifyBearerToken('', tokenA)).toBe(false);
    expect(verifyBearerToken(undefined, tokenA)).toBe(false);
  });

  it('validates loopback Host headers and blocks non-loopback or spoofing Host headers', () => {
    expect(isAllowedLoopbackHost('127.0.0.1')).toBe(true);
    expect(isAllowedLoopbackHost('127.0.0.1:43123')).toBe(true);
    expect(isAllowedLoopbackHost('localhost')).toBe(true);
    expect(isAllowedLoopbackHost('localhost:5173')).toBe(true);
    expect(isAllowedLoopbackHost('[::1]')).toBe(true);
    expect(isAllowedLoopbackHost('[::1]:8080')).toBe(true);

    expect(isAllowedLoopbackHost(undefined)).toBe(false);
    expect(isAllowedLoopbackHost('')).toBe(false);
    expect(isAllowedLoopbackHost('evil.com')).toBe(false);
    expect(isAllowedLoopbackHost('127.0.0.1.evil.com:43123')).toBe(false);
    expect(isAllowedLoopbackHost('localhost.attacker.test:80')).toBe(false);
    expect(isAllowedLoopbackHost('192.168.1.50:3000')).toBe(false);
    expect(isAllowedLoopbackHost('user@127.0.0.1:3000')).toBe(false);
  });

  it('blocks untrusted browser Origin headers to prevent DNS rebinding', () => {
    const trusted = ['http://127.0.0.1:5173', 'http://localhost:5173', 'http://[::1]:5173'];
    expect(isForbiddenBrowserOrigin(undefined)).toBe(false);
    expect(isForbiddenBrowserOrigin('http://127.0.0.1:5173', trusted)).toBe(false);
    expect(isForbiddenBrowserOrigin('http://localhost:5173', trusted)).toBe(false);
    expect(isForbiddenBrowserOrigin('http://[::1]:5173', trusted)).toBe(false);

    expect(isForbiddenBrowserOrigin('http://127.0.0.1:5173')).toBe(true);
    expect(isForbiddenBrowserOrigin('https://evil.com', trusted)).toBe(true);
    expect(isForbiddenBrowserOrigin('http://localhost.evil.com:5173', trusted)).toBe(true);
    expect(isForbiddenBrowserOrigin('null', trusted)).toBe(true);
    expect(isForbiddenBrowserOrigin('file://', trusted)).toBe(true);
    expect(isForbiddenBrowserOrigin('', trusted)).toBe(true);
  });

  it('manages per-client policies and revocable scoped tokens', () => {
    const auth = createBridgeAuthManager();
    const { token: readToken, tokenId } = auth.issueClientToken('codex', { scope: 'read' });

    const authed = auth.authenticateRequest({ authorization: `Bearer ${readToken}` });
    expect(authed.ok).toBe(true);
    if (authed.ok) {
      expect(authed.clientId).toBe('codex');
      expect(authed.scope).toBe('read');
      expect(authed.tokenId).toBe(tokenId);
    }

    expect(auth.revokeClientToken(tokenId)).toBe(true);
    const afterRevoke = auth.authenticateRequest({ authorization: `Bearer ${readToken}` });
    expect(afterRevoke.ok).toBe(false);
    if (!afterRevoke.ok) {
      expect(afterRevoke.statusCode).toBe(401);
    }

    auth.updateClientPolicy('claude', { enabled: false });
    const disabledAttempt = auth.authenticateRequest(
      { authorization: `Bearer ${auth.getMasterToken()}` },
      'claude',
    );
    expect(disabledAttempt.ok).toBe(false);
    if (!disabledAttempt.ok) {
      expect(disabledAttempt.statusCode).toBe(403);
    }
  });

  it('resolves x-lm-client-id and x-lifemanager-client with priority and trim/lowercase normalization', () => {
    expect(resolveClaimedClientId({ 'x-lm-client-id': '  CODEX  ' })).toBe('codex');
    expect(resolveClaimedClientId({ 'x-lifemanager-client': '  Claude ' })).toBe('claude');
    expect(
      resolveClaimedClientId({
        'x-lm-client-id': 'antigravity',
        'x-lifemanager-client': 'codex',
      }),
    ).toBe('antigravity');
    expect(
      resolveClaimedClientId({
        'x-lm-client-id': '   ',
        'x-lifemanager-client': 'WorkBuddy',
      }),
    ).toBe('workbuddy');
    expect(resolveClaimedClientId({})).toBe('external');

    const auth = createBridgeAuthManager();
    auth.updateClientPolicy('codex', { scope: 'read' });
    auth.updateClientPolicy('claude', { enabled: false });

    const codexAuth = auth.authenticateRequest({
      authorization: `Bearer ${auth.getMasterToken()}`,
      'x-lm-client-id': '  Codex ',
    });
    expect(codexAuth.ok).toBe(true);
    if (codexAuth.ok) {
      expect(codexAuth.clientId).toBe('codex');
      expect(codexAuth.scope).toBe('read');
    }

    const claudeAuth = auth.authenticateRequest({
      authorization: `Bearer ${auth.getMasterToken()}`,
      'x-lm-client-id': 'CLAUDE',
    });
    expect(claudeAuth.ok).toBe(false);
    if (!claudeAuth.ok) {
      expect(claudeAuth.statusCode).toBe(403);
      expect(claudeAuth.errorCode).toBe('CLIENT_DISABLED');
    }
  });

  it('narrows bridge scope monotonically without allowing escalation and fails closed on invalid input', () => {
    expect(narrowBridgeScope('write_r2_trusted_snapshot')).toBe('write_r2_trusted_snapshot');
    expect(narrowBridgeScope('write_r2_trusted_snapshot', null)).toBe('write_r2_trusted_snapshot');
    expect(narrowBridgeScope('write_r2_trusted_snapshot', '   ')).toBe('write_r2_trusted_snapshot');
    expect(narrowBridgeScope('write_r2_trusted_snapshot', ' READ ')).toBe('read');
    expect(narrowBridgeScope('write_r2_trusted_snapshot', 'write_r1')).toBe('write_r1');
    expect(narrowBridgeScope('write_r1', 'read')).toBe('read');

    // Never escalate
    expect(narrowBridgeScope('read', 'write_r1')).toBe('read');
    expect(narrowBridgeScope('read', 'write_r2_trusted_snapshot')).toBe('read');
    expect(narrowBridgeScope('write_r1', 'write_r2_trusted_snapshot')).toBe('write_r1');

    // Unknown / illegal values safely narrow to read
    expect(narrowBridgeScope('write_r2_trusted_snapshot', 'admin')).toBe('read');
    expect(narrowBridgeScope('write_r1', 'write_r3')).toBe('read');
  });

  it('revokes prior scoped token on reissue and enforces live policy narrowing on active scoped tokens', () => {
    const auth = createBridgeAuthManager();
    const first = auth.issueClientToken('codex', { scope: 'write_r2_trusted_snapshot' });
    const second = auth.issueClientToken('codex', { scope: 'write_r2_trusted_snapshot' });

    const firstAuth = auth.authenticateRequest({ authorization: `Bearer ${first.token}` });
    expect(firstAuth.ok).toBe(false);
    if (!firstAuth.ok) {
      expect(firstAuth.statusCode).toBe(401);
      expect(firstAuth.errorCode).toBe('REVOKED_TOKEN');
    }

    auth.updateClientPolicy('codex', {
      scope: 'read',
      allowedGroups: ['focus'],
    });
    const secondAuth = auth.authenticateRequest({ authorization: `Bearer ${second.token}` });
    expect(secondAuth.ok).toBe(true);
    if (secondAuth.ok) {
      expect(secondAuth.scope).toBe('read');
      expect(secondAuth.allowedGroups).toEqual(['focus']);
    }
  });
});

describe('discovery', () => {
  it('resolves discovery path honoring LM_USER_DATA_DIR and writes atomically with 0o600', () => {
    const customDir = makeTempDir();
    process.env.LM_USER_DATA_DIR = customDir;

    expect(getBridgeDiscoveryPath()).toBe(path.join(customDir, 'bridge-discovery.json'));

    const explicitDir = makeTempDir();
    const discoveryPath = getBridgeDiscoveryPath(explicitDir);
    expect(discoveryPath).toBe(path.join(explicitDir, 'bridge-discovery.json'));

    writeBridgeDiscoveryFile(discoveryPath, {
      pid: process.pid,
      port: 43210,
      host: '127.0.0.1',
      mode: 'headless',
      token: 'abc123',
      protocolVersion: '2025-11-25',
      startedAt: '2026-12-18T00:00:00.000Z',
      userDataDir: explicitDir,
    });

    const files = fs.readdirSync(explicitDir);
    expect(files).toEqual(['bridge-discovery.json']);

    const readBack = readBridgeDiscoveryFile(discoveryPath);
    expect(readBack).toMatchObject({
      pid: process.pid,
      port: 43210,
      host: '127.0.0.1',
      mode: 'headless',
      token: 'abc123',
      protocolVersion: '2025-11-25',
    });

    if (process.platform !== 'win32') {
      const mode = fs.statSync(discoveryPath).mode & 0o777;
      expect(mode).toBe(0o600);
    }

    expect(isProcessAlive(process.pid)).toBe(true);
    expect(isProcessAlive(999_999_999)).toBe(false);

    // Should not remove file belonging to a different PID
    expect(removeBridgeDiscoveryFile(discoveryPath, process.pid + 1)).toBe(false);
    expect(fs.existsSync(discoveryPath)).toBe(true);

    expect(removeBridgeDiscoveryFile(discoveryPath, process.pid)).toBe(true);
    expect(fs.existsSync(discoveryPath)).toBe(false);
  });
});

describe('createExternalBridgeServer', () => {
  it('binds strictly to 127.0.0.1, writes discovery file, enforces 403 Host/Origin and 401 Bearer auth, and cleans up on stop', async () => {
    const userDataDir = makeTempDir();
    const onActivity = vi.fn();
    const executor = createStubExecutor();
    const mcpHandler = vi.fn(async (_req, res, ctx) => {
      res.statusCode = 200;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ ok: true, clientId: ctx.clientId, scope: ctx.scope }));
    });

    const server = createExternalBridgeServer({
      userDataDir,
      mode: 'headless',
      executor,
      mcpHandler,
      onActivity,
    });

    const started = await server.start();
    try {
      expect(started.host).toBe('127.0.0.1');
      expect(started.port).toBeGreaterThan(0);
      expect(started.baseUrl).toBe(`http://127.0.0.1:${started.port}`);
      expect(fs.existsSync(started.discoveryPath)).toBe(true);

      const discovery = readBridgeDiscoveryFile(started.discoveryPath);
      expect(discovery?.port).toBe(started.port);
      expect(discovery?.token).toBe(started.token);
      expect(discovery?.mode).toBe('headless');

      // 1. Illegal Host -> 403
      const badHostRes = await sendRawHttpRequest({
        port: started.port,
        method: 'GET',
        path: '/health',
        headers: { Host: 'evil.com:1234' },
      });
      expect(badHostRes.statusCode).toBe(403);

      // 2. Untrusted Origin -> 403
      const badOriginRes = await sendRawHttpRequest({
        port: started.port,
        method: 'GET',
        path: '/v1/status',
        headers: {
          Host: `127.0.0.1:${started.port}`,
          Origin: 'https://attacker.example',
          Authorization: `Bearer ${started.token}`,
        },
      });
      expect(badOriginRes.statusCode).toBe(403);

      // 3. Lightweight /health succeeds without leaking sensitive data
      const healthRes = await sendRawHttpRequest({
        port: started.port,
        method: 'GET',
        path: '/health',
        headers: { Host: `127.0.0.1:${started.port}` },
      });
      expect(healthRes.statusCode).toBe(200);
      const healthJson = JSON.parse(healthRes.body) as Record<string, unknown>;
      expect(healthJson.ok).toBe(true);
      expect(healthJson.protocolVersion).toBe('2025-11-25');
      expect(healthJson).not.toHaveProperty('token');

      // 4. Missing or invalid Bearer token -> 401
      const noTokenRes = await sendRawHttpRequest({
        port: started.port,
        method: 'GET',
        path: '/v1/status',
        headers: { Host: `127.0.0.1:${started.port}` },
      });
      expect(noTokenRes.statusCode).toBe(401);

      const wrongTokenRes = await sendRawHttpRequest({
        port: started.port,
        method: 'GET',
        path: '/v1/status',
        headers: {
          Host: `127.0.0.1:${started.port}`,
          Authorization: 'Bearer wrong-token',
        },
      });
      expect(wrongTokenRes.statusCode).toBe(401);

      // 5. Valid master token -> 200 and triggers onActivity
      const beforeActivityCount = onActivity.mock.calls.length;
      const statusRes = await sendRawHttpRequest({
        port: started.port,
        method: 'GET',
        path: '/v1/status',
        headers: {
          Host: `127.0.0.1:${started.port}`,
          Authorization: `Bearer ${started.token}`,
        },
      });
      expect(statusRes.statusCode).toBe(200);
      expect(onActivity.mock.calls.length).toBeGreaterThan(beforeActivityCount);

      // 6. /mcp forwards POST/GET/DELETE to injected mcpHandler
      for (const method of ['POST', 'GET', 'DELETE'] as const) {
        const mcpRes = await sendRawHttpRequest({
          port: started.port,
          method,
          path: '/mcp',
          headers: {
            Host: `127.0.0.1:${started.port}`,
            Authorization: `Bearer ${started.token}`,
            'Content-Type': 'application/json',
          },
          body: method === 'POST' ? JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }) : undefined,
        });
        expect(mcpRes.statusCode).toBe(200);
      }
      expect(mcpHandler).toHaveBeenCalledTimes(3);
    } finally {
      await server.stop();
    }

    expect(fs.existsSync(started.discoveryPath)).toBe(false);
  });

  it('enforces BridgeScope on /v1/tools/call and /v1/batch/* and permanently blocks R3', async () => {
    const userDataDir = makeTempDir();
    const authManager = createBridgeAuthManager();
    const { token: readToken } = authManager.issueClientToken('antigravity', { scope: 'read' });
    const { token: r1Token } = authManager.issueClientToken('codex', { scope: 'write_r1' });
    const { token: r2Token } = authManager.issueClientToken('claude', {
      scope: 'write_r2_trusted_snapshot',
    });

    const executor = createStubExecutor();
    const server = createExternalBridgeServer({
      userDataDir,
      authManager,
      executor,
      trustedOrigins: ['http://localhost:5173'],
    });

    const started = await server.start();
    try {
      // Read token can call R0 tool
      const r0Res = await sendRawHttpRequest({
        port: started.port,
        method: 'POST',
        path: '/v1/tools/call',
        headers: {
          Host: `127.0.0.1:${started.port}`,
          Authorization: `Bearer ${readToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ toolName: 'taskOccurrences.list', args: {} }),
      });
      expect(r0Res.statusCode).toBe(200);

      // Read token cannot call R1 or R2 tool (even if body claims higher scope) -> 403
      const readToR1Res = await sendRawHttpRequest({
        port: started.port,
        method: 'POST',
        path: '/v1/tools/call',
        headers: {
          Host: `127.0.0.1:${started.port}`,
          Authorization: `Bearer ${readToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          toolName: 'task.create',
          args: { title: 'Test' },
          context: { scope: 'write_r2_trusted_snapshot' },
        }),
      });
      expect(readToR1Res.statusCode).toBe(403);

      // Read token cannot begin batch -> 403
      const readBatchRes = await sendRawHttpRequest({
        port: started.port,
        method: 'POST',
        path: '/v1/batch/begin',
        headers: {
          Host: `127.0.0.1:${started.port}`,
          Authorization: `Bearer ${readToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ summary: 'nope' }),
      });
      expect(readBatchRes.statusCode).toBe(403);

      // R1 token can call R1 tool, cannot call R2 tool -> 403
      const r1OkRes = await sendRawHttpRequest({
        port: started.port,
        method: 'POST',
        path: '/v1/tools/call',
        headers: {
          Host: `127.0.0.1:${started.port}`,
          Authorization: `Bearer ${r1Token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ toolName: 'task.create', args: { title: 'R1' } }),
      });
      expect(r1OkRes.statusCode).toBe(200);

      const r1ToR2Res = await sendRawHttpRequest({
        port: started.port,
        method: 'POST',
        path: '/v1/tools/call',
        headers: {
          Host: `127.0.0.1:${started.port}`,
          Authorization: `Bearer ${r1Token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ toolName: 'notes.update_note', args: { path: 'a.md', content: 'hi' } }),
      });
      expect(r1ToR2Res.statusCode).toBe(403);

      // R2 token can call R2 tool and batch begin/commit/undo
      const r2OkRes = await sendRawHttpRequest({
        port: started.port,
        method: 'POST',
        path: '/v1/tools/call',
        headers: {
          Host: `127.0.0.1:${started.port}`,
          Authorization: `Bearer ${r2Token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ toolName: 'notes.update_note', args: { path: 'a.md', content: 'hi' } }),
      });
      expect(r2OkRes.statusCode).toBe(200);

      const batchBeginRes = await sendRawHttpRequest({
        port: started.port,
        method: 'POST',
        path: '/v1/batch/begin',
        headers: {
          Host: `127.0.0.1:${started.port}`,
          Authorization: `Bearer ${r2Token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ summary: 'batch' }),
      });
      expect(batchBeginRes.statusCode).toBe(200);

      // R2 token is permanently blocked from R3 tools & flags -> 403
      const r3ToolRes = await sendRawHttpRequest({
        port: started.port,
        method: 'POST',
        path: '/v1/tools/call',
        headers: {
          Host: `127.0.0.1:${started.port}`,
          Authorization: `Bearer ${r2Token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ toolName: 'tasks.hard_delete', args: { id: 't1' } }),
      });
      expect(r3ToolRes.statusCode).toBe(403);

      const r3FlagRes = await sendRawHttpRequest({
        port: started.port,
        method: 'POST',
        path: '/v1/tools/call',
        headers: {
          Host: `127.0.0.1:${started.port}`,
          Authorization: `Bearer ${r2Token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ toolName: 'task.delete', args: { id: 't1', hardDelete: true } }),
      });
      expect(r3FlagRes.statusCode).toBe(403);
    } finally {
      await server.stop();
    }
  });

  it('narrows scope via X-LM-Scope and body.context.scope, enforces X-LM-Client-Id policies, and prevents header/body escalation', async () => {
    const userDataDir = makeTempDir();
    const authManager = createBridgeAuthManager();
    authManager.updateClientPolicy('codex', { scope: 'read', enabled: true });
    authManager.updateClientPolicy('claude', { enabled: false });

    const { token: scopedReadToken } = authManager.issueClientToken('antigravity', {
      scope: 'read',
    });

    const executor = createStubExecutor();
    const mcpCalls: Array<{ clientId: string; scope: string }> = [];
    const mcpHandler = vi.fn(async (_req, res, ctx) => {
      mcpCalls.push({ clientId: ctx.clientId, scope: ctx.scope });
      res.statusCode = 200;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ ok: true, clientId: ctx.clientId, scope: ctx.scope }));
    });

    const server = createExternalBridgeServer({
      userDataDir,
      authManager,
      executor,
      mcpHandler,
    });

    const started = await server.start();
    try {
      const masterToken = started.token;

      // 1. X-LM-Scope: read narrows master token -> R0 succeeds, R1 & R2 return 403
      const r0WithReadHeader = await sendRawHttpRequest({
        port: started.port,
        method: 'POST',
        path: '/v1/tools/call',
        headers: {
          Host: `127.0.0.1:${started.port}`,
          Authorization: `Bearer ${masterToken}`,
          'Content-Type': 'application/json',
          'X-LM-Client-Id': 'workbuddy',
          'X-LM-Scope': 'read',
        },
        body: JSON.stringify({ toolName: 'taskOccurrences.list', args: {} }),
      });
      expect(r0WithReadHeader.statusCode).toBe(200);
      expect(executor.executeTool).toHaveBeenLastCalledWith(
        expect.objectContaining({
          context: expect.objectContaining({
            clientId: 'workbuddy',
            scope: 'read',
          }),
        }),
      );

      for (const writeCall of [
        { toolName: 'task.create', args: { title: 'blocked r1' } },
        { toolName: 'journal.replaceDay', args: { date: '2026-12-18', content: 'blocked r2' } },
      ]) {
        const blockedRes = await sendRawHttpRequest({
          port: started.port,
          method: 'POST',
          path: '/v1/tools/call',
          headers: {
            Host: `127.0.0.1:${started.port}`,
            Authorization: `Bearer ${masterToken}`,
            'Content-Type': 'application/json',
            'X-LM-Scope': 'read',
          },
          body: JSON.stringify({
            ...writeCall,
            // Attempting to re-escalate via body.context.scope must fail
            context: { scope: 'write_r2_trusted_snapshot' },
          }),
        });
        expect(blockedRes.statusCode).toBe(403);
        expect(JSON.parse(blockedRes.body)).toMatchObject({
          ok: false,
          errorCode: 'SCOPE_FORBIDDEN',
        });
      }

      // 2. X-LM-Scope: write_r1 allows R1 for declared lm-cli/client but blocks R2, while undeclared master stays capped at read (AUD-023)
      const undeclaredMasterBlocked = await sendRawHttpRequest({
        port: started.port,
        method: 'POST',
        path: '/v1/tools/call',
        headers: {
          Host: `127.0.0.1:${started.port}`,
          Authorization: `Bearer ${masterToken}`,
          'Content-Type': 'application/json',
          'X-LM-Scope': 'write_r1',
        },
        body: JSON.stringify({ toolName: 'task.create', args: { title: 'undeclared blocked' } }),
      });
      expect(undeclaredMasterBlocked.statusCode).toBe(403);

      const r1HeaderOk = await sendRawHttpRequest({
        port: started.port,
        method: 'POST',
        path: '/v1/tools/call',
        headers: {
          Host: `127.0.0.1:${started.port}`,
          Authorization: `Bearer ${masterToken}`,
          'Content-Type': 'application/json',
          'X-LM-Client-Id': 'lm-cli',
          'X-LM-Scope': 'write_r1',
        },
        body: JSON.stringify({ toolName: 'task.create', args: { title: 'r1 ok' } }),
      });
      expect(r1HeaderOk.statusCode).toBe(200);

      const r1HeaderBlockR2 = await sendRawHttpRequest({
        port: started.port,
        method: 'POST',
        path: '/v1/tools/call',
        headers: {
          Host: `127.0.0.1:${started.port}`,
          Authorization: `Bearer ${masterToken}`,
          'Content-Type': 'application/json',
          'X-LM-Client-Id': 'lm-cli',
          'X-LM-Scope': 'write_r1',
        },
        body: JSON.stringify({
          toolName: 'journal.replaceDay',
          args: { date: '2026-12-18', content: 'no r2' },
        }),
      });
      expect(r1HeaderBlockR2.statusCode).toBe(403);

      // 3. body.context.scope: 'read' narrows master token even without X-LM-Scope header
      const bodyScopeReadRes = await sendRawHttpRequest({
        port: started.port,
        method: 'POST',
        path: '/v1/tools/call',
        headers: {
          Host: `127.0.0.1:${started.port}`,
          Authorization: `Bearer ${masterToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          toolName: 'task.create',
          args: { title: 'blocked by body context scope' },
          context: { scope: 'read' },
        }),
      });
      expect(bodyScopeReadRes.statusCode).toBe(403);
      expect(JSON.parse(bodyScopeReadRes.body)).toMatchObject({
        ok: false,
        errorCode: 'SCOPE_FORBIDDEN',
      });

      // 4. X-LM-Scope: read / body.context.scope: 'read' blocks /v1/batch/begin, commit, undo
      for (const batchEndpoint of ['/v1/batch/begin', '/v1/batch/commit', '/v1/batch/undo']) {
        const byHeader = await sendRawHttpRequest({
          port: started.port,
          method: 'POST',
          path: batchEndpoint,
          headers: {
            Host: `127.0.0.1:${started.port}`,
            Authorization: `Bearer ${masterToken}`,
            'Content-Type': 'application/json',
            'X-LM-Scope': 'read',
          },
          body: JSON.stringify({ batchId: 'b-1', summary: 'nope' }),
        });
        expect(byHeader.statusCode).toBe(403);

        const byBody = await sendRawHttpRequest({
          port: started.port,
          method: 'POST',
          path: batchEndpoint,
          headers: {
            Host: `127.0.0.1:${started.port}`,
            Authorization: `Bearer ${masterToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            batchId: 'b-1',
            summary: 'nope',
            context: { scope: 'read' },
          }),
        });
        expect(byBody.statusCode).toBe(403);
      }

      // 5. /mcp forwards narrowed scope and X-LM-Client-Id attribution
      const mcpReadRes = await sendRawHttpRequest({
        port: started.port,
        method: 'POST',
        path: '/mcp',
        headers: {
          Host: `127.0.0.1:${started.port}`,
          Authorization: `Bearer ${masterToken}`,
          'Content-Type': 'application/json',
          'X-LM-Client-Id': 'zcode',
          'X-LM-Scope': 'read',
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }),
      });
      expect(mcpReadRes.statusCode).toBe(200);
      expect(mcpCalls[mcpCalls.length - 1]).toEqual({ clientId: 'zcode', scope: 'read' });

      // 6. Client policy & scoped token cannot escalate via X-LM-Scope or X-LM-Client-Id or body.context
      const codexEscalateRes = await sendRawHttpRequest({
        port: started.port,
        method: 'POST',
        path: '/v1/tools/call',
        headers: {
          Host: `127.0.0.1:${started.port}`,
          Authorization: `Bearer ${masterToken}`,
          'Content-Type': 'application/json',
          'X-LM-Client-Id': 'codex',
          'X-LM-Scope': 'write_r2_trusted_snapshot',
        },
        body: JSON.stringify({
          toolName: 'task.create',
          args: { title: 'codex cannot escalate' },
          context: { clientId: 'antigravity', scope: 'write_r2_trusted_snapshot' },
        }),
      });
      expect(codexEscalateRes.statusCode).toBe(403);

      const scopedEscalateRes = await sendRawHttpRequest({
        port: started.port,
        method: 'POST',
        path: '/v1/tools/call',
        headers: {
          Host: `127.0.0.1:${started.port}`,
          Authorization: `Bearer ${scopedReadToken}`,
          'Content-Type': 'application/json',
          'X-LM-Client-Id': 'workbuddy',
          'X-LM-Scope': 'write_r2_trusted_snapshot',
        },
        body: JSON.stringify({
          toolName: 'task.create',
          args: { title: 'scoped token cannot escalate' },
          context: { scope: 'write_r2_trusted_snapshot' },
        }),
      });
      expect(scopedEscalateRes.statusCode).toBe(403);

      // 7. Disabled client identified via X-LM-Client-Id is blocked with 403 CLIENT_DISABLED
      const disabledClientRes = await sendRawHttpRequest({
        port: started.port,
        method: 'POST',
        path: '/v1/tools/call',
        headers: {
          Host: `127.0.0.1:${started.port}`,
          Authorization: `Bearer ${masterToken}`,
          'Content-Type': 'application/json',
          'X-LM-Client-Id': 'claude',
        },
        body: JSON.stringify({ toolName: 'taskOccurrences.list', args: {} }),
      });
      expect(disabledClientRes.statusCode).toBe(403);
      expect(JSON.parse(disabledClientRes.body)).toMatchObject({
        ok: false,
        errorCode: 'CLIENT_DISABLED',
      });

      // 8. Unknown X-LM-Scope fails closed to read (blocks write)
      const invalidScopeRes = await sendRawHttpRequest({
        port: started.port,
        method: 'POST',
        path: '/v1/tools/call',
        headers: {
          Host: `127.0.0.1:${started.port}`,
          Authorization: `Bearer ${masterToken}`,
          'Content-Type': 'application/json',
          'X-LM-Scope': 'super_admin',
        },
        body: JSON.stringify({ toolName: 'task.create', args: { title: 'unknown scope' } }),
      });
      expect(invalidScopeRes.statusCode).toBe(403);
    } finally {
      await server.stop();
    }
  });

  it('classifies all read suffixes as R0, camelCase high-impact writes as R2, and nested Tier C flags as R3', async () => {
    const userDataDir = makeTempDir();
    const authManager = createBridgeAuthManager();
    const { token: readToken } = authManager.issueClientToken('antigravity', { scope: 'read' });
    const { token: r1Token } = authManager.issueClientToken('codex', { scope: 'write_r1' });
    const { token: r2Token } = authManager.issueClientToken('claude', {
      scope: 'write_r2_trusted_snapshot',
    });

    const executor = createStubExecutor();
    const server = createExternalBridgeServer({
      userDataDir,
      authManager,
      executor,
      trustedOrigins: ['http://localhost:5173'],
    });

    const started = await server.start();
    try {
      for (const readTool of [
        'notes.list_tree',
        'records.search_fulltext',
        'journal.read_range',
        'planning.get_energy_budget',
        'memory.list_commitments',
      ]) {
        const res = await sendRawHttpRequest({
          port: started.port,
          method: 'POST',
          path: '/v1/tools/call',
          headers: {
            Host: `127.0.0.1:${started.port}`,
            Authorization: `Bearer ${readToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ toolName: readTool, args: {} }),
        });
        expect(res.statusCode, `expected 200 for ${readTool}`).toBe(200);
      }

      for (const r2Tool of [
        'task.softDelete',
        'focusLog.delete',
        'habit.archive',
        'weeklyReview.replace',
        'tasks.batch_update',
      ]) {
        const res = await sendRawHttpRequest({
          port: started.port,
          method: 'POST',
          path: '/v1/tools/call',
          headers: {
            Host: `127.0.0.1:${started.port}`,
            Authorization: `Bearer ${r1Token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ toolName: r2Tool, args: {} }),
        });
        expect(res.statusCode, `expected 403 for ${r2Tool} under write_r1`).toBe(403);
        expect(JSON.parse(res.body)).toMatchObject({ ok: false, errorCode: 'SCOPE_FORBIDDEN' });
      }

      const nestedR3Res = await sendRawHttpRequest({
        port: started.port,
        method: 'POST',
        path: '/v1/tools/call',
        headers: {
          Host: `127.0.0.1:${started.port}`,
          Authorization: `Bearer ${r2Token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          toolName: 'task.updateFields',
          args: { id: 't1', changes: { hardDelete: true } },
        }),
      });
      expect(nestedR3Res.statusCode).toBe(403);
      expect(JSON.parse(nestedR3Res.body)).toMatchObject({ ok: false, errorCode: 'R3_FORBIDDEN' });

      // Internal-only meta-tools (both dotted and underscored) are blocked with 403 TOOL_FORBIDDEN
      for (const internalTool of ['skills.load', 'skills_load', 'skills.read_reference', 'tools_load_extra']) {
        const forbiddenRes = await sendRawHttpRequest({
          port: started.port,
          method: 'POST',
          path: '/v1/tools/call',
          headers: {
            Host: `127.0.0.1:${started.port}`,
            Authorization: `Bearer ${r2Token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ toolName: internalTool, args: {} }),
        });
        expect(forbiddenRes.statusCode, `expected 403 for ${internalTool}`).toBe(403);
        expect(JSON.parse(forbiddenRes.body)).toMatchObject({
          ok: false,
          errorCode: 'TOOL_FORBIDDEN',
        });
      }
    } finally {
      await server.stop();
    }
  });

  it('forwards allowedGroups in executor context, maps POST_BATCH_CONFLICT to 409, and forwards force on /v1/batch/undo', async () => {
    const userDataDir = makeTempDir();
    const authManager = createBridgeAuthManager();
    const { token } = authManager.issueClientToken('codex', {
      scope: 'write_r2_trusted_snapshot',
      allowedGroups: ['core'],
    });
    const undoBatch = vi.fn(async (batchId: string, options?: { force?: boolean }) =>
      options?.force
        ? { ok: true, batchId }
        : {
            ok: false,
            batchId,
            conflict: true,
            errorCode: 'POST_BATCH_CONFLICT',
            errorMessage: 'post batch conflict',
          },
    );
    const executor = createStubExecutor({ undoBatch });
    const server = createExternalBridgeServer({ userDataDir, authManager, executor });
    const started = await server.start();
    try {
      const okRes = await sendRawHttpRequest({
        port: started.port,
        method: 'POST',
        path: '/v1/tools/call',
        headers: {
          Host: `127.0.0.1:${started.port}`,
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ toolName: 'records.query', args: {} }),
      });
      expect(okRes.statusCode).toBe(200);
      expect(executor.executeTool).toHaveBeenLastCalledWith(
        expect.objectContaining({
          context: expect.objectContaining({
            allowedGroups: ['core'],
          }),
        }),
      );

      const conflictUndo = await sendRawHttpRequest({
        port: started.port,
        method: 'POST',
        path: '/v1/batch/undo',
        headers: {
          Host: `127.0.0.1:${started.port}`,
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ batchId: 'b-conflict' }),
      });
      expect(conflictUndo.statusCode).toBe(409);
      expect(JSON.parse(conflictUndo.body)).toMatchObject({
        ok: false,
        conflict: true,
        errorCode: 'POST_BATCH_CONFLICT',
      });
      expect(undoBatch).toHaveBeenCalledWith('b-conflict', {
        clientId: 'codex',
        scope: 'write_r2_trusted_snapshot',
      });

      const forceUndo = await sendRawHttpRequest({
        port: started.port,
        method: 'POST',
        path: '/v1/batch/undo',
        headers: {
          Host: `127.0.0.1:${started.port}`,
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ batchId: 'b-conflict', force: true }),
      });
      expect(forceUndo.statusCode).toBe(200);
      expect(undoBatch).toHaveBeenLastCalledWith('b-conflict', {
        force: true,
        clientId: 'codex',
        scope: 'write_r2_trusted_snapshot',
      });
    } finally {
      await server.stop();
    }
  });
});

describe('createHeadlessBridgeLifecycle', () => {
  it('triggers onIdleExit after idle timeout when not busy, and defers exit while isBusy is true', async () => {
    vi.useFakeTimers();
    try {
      let busy = true;
      const onIdleExit = vi.fn();

      const lifecycle = createHeadlessBridgeLifecycle({
        argv: ['LifeManager.exe', '--headless-bridge'],
        idleTimeoutMs: 100,
        busyRetryDelayMs: 50,
        isBusy: () => busy,
        onIdleExit,
      });

      lifecycle.start();
      await vi.advanceTimersByTimeAsync(100);
      expect(onIdleExit).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(50);
      expect(onIdleExit).not.toHaveBeenCalled();

      // Still resets on activity
      lifecycle.recordActivity();
      busy = false;

      await vi.advanceTimersByTimeAsync(99);
      expect(onIdleExit).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(2);
      expect(onIdleExit).toHaveBeenCalledTimes(1);

      lifecycle.dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  it('deduplicates concurrent promoteHeadlessToGui calls and cancels pending idle exit', async () => {
    vi.useFakeTimers();
    try {
      const promoteControl: { resolve: (() => void) | null } = { resolve: null };
      const onPromoteToGui = vi.fn(
        () =>
          new Promise<void>((resolve) => {
            promoteControl.resolve = resolve;
          }),
      );
      const onIdleExit = vi.fn();

      const lifecycle = createHeadlessBridgeLifecycle({
        argv: ['LifeManager.exe', '--headless-bridge'],
        idleTimeoutMs: 100,
        onPromoteToGui,
        onIdleExit,
      });

      lifecycle.start();

      const p1 = lifecycle.promoteHeadlessToGui();
      const p2 = lifecycle.promoteHeadlessToGui();
      await Promise.resolve();

      expect(onPromoteToGui).toHaveBeenCalledTimes(1);

      // Even if idle timeout elapses while promotion is in progress, idle exit must not fire
      await vi.advanceTimersByTimeAsync(200);
      expect(onIdleExit).not.toHaveBeenCalled();

      promoteControl.resolve?.();
      const [r1, r2] = await Promise.all([p1, p2]);
      expect(r1).toEqual({ promoted: true, mode: 'gui' });
      expect(r2).toEqual({ promoted: true, mode: 'gui' });
      expect(lifecycle.getMode()).toBe('gui');

      await vi.advanceTimersByTimeAsync(500);
      expect(onIdleExit).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('maps conflict/duplicate_idempotency to 409 and path_denied/tool_not_allowed to 403', async () => {
    const userDataDir = makeTempDir();
    const authManager = createBridgeAuthManager();
    const { token } = authManager.issueClientToken('antigravity', {
      scope: 'write_r2_trusted_snapshot',
    });

    const cases: Array<{ code: string; expectedStatus: number }> = [
      { code: 'conflict', expectedStatus: 409 },
      { code: 'duplicate_idempotency', expectedStatus: 409 },
      { code: 'path_denied', expectedStatus: 403 },
      { code: 'tool_not_allowed', expectedStatus: 403 },
    ];

    let currentCode = 'conflict';
    const executor = createStubExecutor({
      executeTool: vi.fn(async (req: BridgeExecuteToolRequest) => ({
        ok: false,
        toolName: req.toolName,
        riskLevel: 'R1' as ExternalRiskLevel,
        undoAvailable: false,
        errorCode: currentCode,
        errorMessage: `blocked: ${currentCode}`,
      })),
    });

    const server = createExternalBridgeServer({
      userDataDir,
      authManager,
      executor,
      trustedOrigins: ['http://localhost:5173'],
    });
    const started = await server.start();
    try {
      for (const item of cases) {
        currentCode = item.code;
        const res = await sendRawHttpRequest({
          port: started.port,
          method: 'POST',
          path: '/v1/tools/call',
          headers: {
            Host: `127.0.0.1:${started.port}`,
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
            'X-LM-Client-Id': 'antigravity',
          },
          body: JSON.stringify({
            toolName: 'focusLog.create',
            args: { date: '2026-12-11', startTime: '09:00', endTime: '10:00' },
          }),
        });
        expect(res.statusCode).toBe(item.expectedStatus);
      }
    } finally {
      await server.stop();
    }
  });

  it('EXT-6 & AI-097: allows non-R3 dryRun previews under write_r1 scope while blocking read dryRun, R3, and group violations', async () => {
    const userDataDir = makeTempDir();
    const authManager = createBridgeAuthManager();
    const { token: writeR1Token } = authManager.issueClientToken('claude', {
      scope: 'write_r1',
      allowedGroups: ['core'],
    });
    const { token: readToken } = authManager.issueClientToken('workbuddy', {
      scope: 'read',
      allowedGroups: ['core'],
    });

    const executeTool = vi.fn(async (req: BridgeExecuteToolRequest) => ({
      ok: true,
      toolName: req.toolName,
      riskLevel: 'R2' as ExternalRiskLevel,
      undoAvailable: false,
      dryRunSummary: {
        dryRun: true as const,
        toolName: req.toolName,
        riskLevel: 'R2' as ExternalRiskLevel,
        willRequireLease: true,
        affectedCollections: ['tasks'],
        affectedPaths: [],
        summary: '【预演·未落盘】预计更新任务',
        diffs: [],
      },
    }));

    const server = createExternalBridgeServer({
      userDataDir,
      authManager,
      executor: createStubExecutor({ executeTool }),
    });
    const started = await server.start();
    try {
      // Non-R3 write tool with dryRun: true under write_r1 scope -> allowed
      const dryRunRes = await sendRawHttpRequest({
        port: started.port,
        method: 'POST',
        path: '/v1/tools/call',
        headers: {
          Host: `127.0.0.1:${started.port}`,
          Authorization: `Bearer ${writeR1Token}`,
          'Content-Type': 'application/json',
          'X-LM-Client-Id': 'claude',
        },
        body: JSON.stringify({
          toolName: 'task.create',
          args: { title: '干跑预览任务', planDate: '2026-12-20' },
          context: { dryRun: true },
        }),
      });
      expect(dryRunRes.statusCode).toBe(200);
      expect(executeTool).toHaveBeenCalledTimes(1);

      // AI-097: read scope dryRun on write tool -> 403 SCOPE_INSUFFICIENT
      const readDryRunRes = await sendRawHttpRequest({
        port: started.port,
        method: 'POST',
        path: '/v1/tools/call',
        headers: {
          Host: `127.0.0.1:${started.port}`,
          Authorization: `Bearer ${readToken}`,
          'Content-Type': 'application/json',
          'X-LM-Client-Id': 'workbuddy',
        },
        body: JSON.stringify({
          toolName: 'task.create',
          args: { title: '只读预览拦截', planDate: '2026-12-20' },
          context: { dryRun: true },
        }),
      });
      expect(readDryRunRes.statusCode).toBe(403);
      expect(JSON.parse(readDryRunRes.body)).toMatchObject({ errorCode: 'SCOPE_INSUFFICIENT' });

      // R3 tool even with dryRun: true -> still 403 R3_FORBIDDEN
      const r3DryRunRes = await sendRawHttpRequest({
        port: started.port,
        method: 'POST',
        path: '/v1/tools/call',
        headers: {
          Host: `127.0.0.1:${started.port}`,
          Authorization: `Bearer ${writeR1Token}`,
          'Content-Type': 'application/json',
          'X-LM-Client-Id': 'claude',
        },
        body: JSON.stringify({
          toolName: 'task.create',
          args: { title: 'x', hardDelete: true },
          context: { dryRun: true },
        }),
      });
      expect(r3DryRunRes.statusCode).toBe(403);
      expect(JSON.parse(r3DryRunRes.body)).toMatchObject({ errorCode: 'R3_FORBIDDEN' });

      // Disallowed group even with dryRun: true -> still 403 GROUP_FORBIDDEN
      const groupDryRunRes = await sendRawHttpRequest({
        port: started.port,
        method: 'POST',
        path: '/v1/tools/call',
        headers: {
          Host: `127.0.0.1:${started.port}`,
          Authorization: `Bearer ${writeR1Token}`,
          'Content-Type': 'application/json',
          'X-LM-Client-Id': 'claude',
        },
        body: JSON.stringify({
          toolName: 'notes.append_to_note',
          args: { path: 'a.md', content: 'hi' },
          context: { dryRun: true },
        }),
      });
      expect(groupDryRunRes.statusCode).toBe(403);
      expect(JSON.parse(groupDryRunRes.body)).toMatchObject({ errorCode: 'GROUP_FORBIDDEN' });
    } finally {
      await server.stop();
    }
  });

  it('EXT-10 & EXT-19: maps LEASE_BUSY/BATCH_*/runtime errors to non-200 HTTP statuses and exposes MCP-Protocol-Version CORS headers', async () => {
    const userDataDir = makeTempDir();
    const authManager = createBridgeAuthManager();
    const { token } = authManager.issueClientToken('antigravity', {
      scope: 'write_r2_trusted_snapshot',
    });

    const cases: Array<{ code: string; expectedStatus: number }> = [
      { code: 'LEASE_BUSY', expectedStatus: 409 },
      { code: 'LEASE_NOT_ACTIVE', expectedStatus: 409 },
      { code: 'BATCH_ALREADY_EXISTS', expectedStatus: 409 },
      { code: 'BATCH_NOT_OPEN', expectedStatus: 409 },
      { code: 'BATCH_ALREADY_UNDONE', expectedStatus: 409 },
      { code: 'DEFERRED_FOCUS_CONFIRMATION_REQUIRED', expectedStatus: 409 },
      { code: 'BATCH_NOT_FOUND', expectedStatus: 404 },
      { code: 'INVALID_ARGS', expectedStatus: 400 },
      { code: 'TOOL_EXCEPTION', expectedStatus: 500 },
      { code: 'COMMIT_FAILED', expectedStatus: 500 },
      { code: 'ROLLBACK_FAILED', expectedStatus: 500 },
      { code: 'UNDO_FAILED', expectedStatus: 500 },
      { code: 'DRY_RUN_FAILED', expectedStatus: 500 },
      { code: 'SNAPSHOT_CORRUPTED', expectedStatus: 500 },
      { code: 'UNKNOWN_UNMAPPED_FAILURE', expectedStatus: 500 },
    ];

    let currentCode = 'LEASE_BUSY';
    const executor = createStubExecutor({
      executeTool: vi.fn(async (req: BridgeExecuteToolRequest) => ({
        ok: false,
        toolName: req.toolName,
        riskLevel: 'R1' as ExternalRiskLevel,
        undoAvailable: false,
        errorCode: currentCode,
        errorMessage: `err: ${currentCode}`,
      })),
    });

    const server = createExternalBridgeServer({
      userDataDir,
      authManager,
      executor,
      trustedOrigins: ['http://localhost:5173'],
    });
    const started = await server.start();
    try {
      for (const item of cases) {
        currentCode = item.code;
        const res = await sendRawHttpRequest({
          port: started.port,
          method: 'POST',
          path: '/v1/tools/call',
          headers: {
            Host: `127.0.0.1:${started.port}`,
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
            'X-LM-Client-Id': 'antigravity',
          },
          body: JSON.stringify({
            toolName: 'focusLog.create',
            args: { date: '2026-12-11', startTime: '09:00', endTime: '10:00' },
          }),
        });
        expect(res.statusCode, `expected ${item.expectedStatus} for ${item.code}`).toBe(item.expectedStatus);
      }

      // EXT-19: trusted loopback origin gets MCP-Protocol-Version in Allow-Headers and Expose-Headers
      const preflightRes = await sendRawHttpRequest({
        port: started.port,
        method: 'OPTIONS',
        path: '/mcp',
        headers: {
          Host: `127.0.0.1:${started.port}`,
          Origin: 'http://localhost:5173',
        },
      });
      expect(preflightRes.statusCode).toBe(204);
      expect(String(preflightRes.headers['access-control-allow-headers'] ?? '')).toContain('MCP-Protocol-Version');
      expect(String(preflightRes.headers['access-control-expose-headers'] ?? '')).toContain('Mcp-Session-Id');
      expect(String(preflightRes.headers['access-control-expose-headers'] ?? '')).toContain('MCP-Protocol-Version');
    } finally {
      await server.stop();
    }
  });

  it('LM-117: returns 413 with Connection: close for oversized JSON payloads', async () => {
    const userDataDir = makeTempDir();
    const authManager = createBridgeAuthManager();
    const server = createExternalBridgeServer({
      userDataDir,
      authManager,
      executor: createStubExecutor(),
    });
    const started = await server.start();
    try {
      const hugePayload = JSON.stringify({ pad: 'x'.repeat(2 * 1024 * 1024 + 4096) });
      const res = await sendRawHttpRequest({
        port: started.port,
        method: 'POST',
        path: '/v1/tools/call',
        headers: {
          Host: `127.0.0.1:${started.port}`,
          Authorization: `Bearer ${started.token}`,
          'Content-Type': 'application/json',
        },
        body: hugePayload,
      });
      expect(res.statusCode).toBe(413);
      expect(String(res.headers.connection ?? '').toLowerCase()).toBe('close');
      expect(JSON.parse(res.body)).toMatchObject({ ok: false, errorCode: 'PAYLOAD_TOO_LARGE' });
    } finally {
      await server.stop();
    }
  });

  it('EXT-12: returns 400 on malformed URL, intersects allowedGroups for dual master clientIds, and uses SCOPE_INSUFFICIENT on read dryRun', async () => {
    const userDataDir = makeTempDir();
    const authManager = createBridgeAuthManager();
    authManager.updateClientPolicy('codex', { scope: 'write_r2_trusted_snapshot', allowedGroups: ['notes', 'core'] });
    authManager.updateClientPolicy('claude', { scope: 'write_r2_trusted_snapshot', allowedGroups: ['core', 'focus'] });
    authManager.updateClientPolicy('workbuddy', { scope: 'read' });

    const executor = createStubExecutor();
    const server = createExternalBridgeServer({
      userDataDir,
      authManager,
      executor,
    });
    const started = await server.start();
    try {
      const badUrlRes = await sendRawHttpRequest({
        port: started.port,
        method: 'GET',
        path: 'http://[::1',
        headers: { Host: `127.0.0.1:${started.port}` },
      });
      expect(badUrlRes.statusCode).toBe(400);
      expect(JSON.parse(badUrlRes.body)).toMatchObject({ ok: false, errorCode: 'INVALID_URL' });

      // master 双 clientId：header=codex (notes,core) + body=claude (core,focus) -> 交集仅 ['core']
      const dualRes = await sendRawHttpRequest({
        port: started.port,
        method: 'POST',
        path: '/v1/tools/call',
        headers: {
          Host: `127.0.0.1:${started.port}`,
          Authorization: `Bearer ${started.token}`,
          'Content-Type': 'application/json',
          'X-LM-Client-Id': 'codex',
        },
        body: JSON.stringify({
          toolName: 'notes.update_note',
          args: { path: 'a.md', content: 'x' },
          context: { clientId: 'claude' },
        }),
      });
      expect(dualRes.statusCode).toBe(403);
      expect(JSON.parse(dualRes.body)).toMatchObject({ ok: false, errorCode: 'GROUP_FORBIDDEN' });

      // read scope dryRun 写工具统一返回 SCOPE_INSUFFICIENT
      const dryRunRes = await sendRawHttpRequest({
        port: started.port,
        method: 'POST',
        path: '/v1/tools/call',
        headers: {
          Host: `127.0.0.1:${started.port}`,
          Authorization: `Bearer ${started.token}`,
          'Content-Type': 'application/json',
          'X-LM-Client-Id': 'workbuddy',
        },
        body: JSON.stringify({
          toolName: 'task.create',
          args: { title: 'preview' },
          context: { dryRun: true },
        }),
      });
      expect(dryRunRes.statusCode).toBe(403);
      expect(JSON.parse(dryRunRes.body)).toMatchObject({ ok: false, errorCode: 'SCOPE_INSUFFICIENT' });
    } finally {
      await server.stop();
    }
  });

  it('coalesces concurrent start() calls onto a single socket and aborts fallback binding if stop() runs mid-start', async () => {
    const userDataDir = makeTempDir('lm-bridge-concurrent-start-');
    const server = createExternalBridgeServer({
      userDataDir,
      executor: createStubExecutor(),
    });

    const [first, second] = await Promise.all([server.start(), server.start()]);
    expect(first.port).toBe(second.port);
    expect(first.baseUrl).toBe(second.baseUrl);
    expect(first.startedAt).toBe(second.startedAt);
    await server.stop();
    expect(server.getPort()).toBeNull();

    // Verify stop() called immediately during preferredPorts fallback does not bind a fallback port
    const blocker = http.createServer((_req, res) => res.end('ok'));
    await new Promise<void>((resolve) => blocker.listen(0, '127.0.0.1', () => resolve()));
    const blockerAddr = blocker.address();
    const occupiedPort = typeof blockerAddr === 'object' && blockerAddr ? blockerAddr.port : 0;
    try {
      const server2 = createExternalBridgeServer({
        userDataDir: makeTempDir('lm-bridge-stop-mid-start-'),
        preferredPorts: [occupiedPort, 0],
        executor: createStubExecutor(),
      });
      const startAttempt = server2.start();
      const stopAttempt = server2.stop();
      await expect(startAttempt).rejects.toThrow(/stopped before startup finished/i);
      await stopAttempt;
      expect(server2.getPort()).toBeNull();

      // Round 3 diff re-audit (#150 #2): start() #2 waiting for start() #1 abort must NOT start after stop() #2 runs
      const server3 = createExternalBridgeServer({
        userDataDir: makeTempDir('lm-bridge-stop2-epoch-'),
        preferredPorts: [occupiedPort, 0],
        executor: createStubExecutor(),
      });
      const start1 = server3.start();
      const stop1 = server3.stop();
      const start2 = server3.start();
      const stop2 = server3.stop();
      await expect(start1).rejects.toThrow(/stopped before startup finished/i);
      await expect(start2).rejects.toThrow(/stopped before startup finished/i);
      await Promise.all([stop1, stop2]);
      expect(server3.getPort()).toBeNull();
    } finally {
      await new Promise<void>((resolve) => blocker.close(() => resolve()));
    }
  });

  it('rejects /v1/batch/begin, /commit, and /undo with 403 GROUP_FORBIDDEN when client has empty allowedGroups', async () => {
    const authManager = createBridgeAuthManager();
    authManager.updateClientPolicy('codex', {
      scope: 'write_r2_trusted_snapshot',
      allowedGroups: [],
    });
    const issued = authManager.issueClientToken('codex', {
      scope: 'write_r2_trusted_snapshot',
      allowedGroups: [],
    });
    const executor = createStubExecutor();
    const server = createExternalBridgeServer({
      userDataDir: makeTempDir('lm-bridge-empty-groups-batch-'),
      authManager,
      executor,
    });
    const started = await server.start();
    try {
      for (const endpoint of ['/v1/batch/begin', '/v1/batch/commit', '/v1/batch/undo']) {
        const res = await sendRawHttpRequest({
          port: started.port,
          method: 'POST',
          path: endpoint,
          headers: {
            Host: `127.0.0.1:${started.port}`,
            Authorization: `Bearer ${issued.token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ batchId: 'b-1', summary: 'blocked batch' }),
        });
        expect(res.statusCode, endpoint).toBe(403);
        expect(JSON.parse(res.body)).toMatchObject({
          ok: false,
          errorCode: 'GROUP_FORBIDDEN',
        });
      }
      expect(executor.beginBatch).not.toHaveBeenCalled();
      expect(executor.commitBatch).not.toHaveBeenCalled();
      expect(executor.undoBatch).not.toHaveBeenCalled();
    } finally {
      await server.stop();
    }
  });

  it('allows body-claimed client allowExport when header X-LM-Client-Id is absent, while intersecting dual clientIds', async () => {
    const executor = createStubExecutor();
    const authManager = createBridgeAuthManager({
      initialPolicies: {
        codex: { enabled: true, scope: 'read', allowExport: true },
        claude: { enabled: true, scope: 'read', allowExport: false },
      },
    });
    const server = createExternalBridgeServer({
      userDataDir: makeTempDir(),
      port: 0,
      mode: 'gui',
      authManager,
      executor,
    });
    const started = await server.start();

    try {
      // 1. master token + 无 X-LM-Client-Id + body context.clientId='codex'（allowExport=true）-> 放行
      const bodyOnlyRes = await sendRawHttpRequest({
        port: started.port,
        method: 'POST',
        path: '/v1/tools/call',
        headers: {
          Host: `127.0.0.1:${started.port}`,
          Authorization: `Bearer ${started.token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          toolName: 'summary.export_image',
          args: { template: 'daily', date: '2026-12-25' },
          context: { clientId: 'codex' },
        }),
      });
      expect(bodyOnlyRes.statusCode).toBe(200);
      expect(JSON.parse(bodyOnlyRes.body)).toMatchObject({ ok: true, toolName: 'summary.export_image' });
      const lastCallArg = vi.mocked(executor.executeTool).mock.calls.at(-1)?.[0];
      expect(lastCallArg?.context.clientId).toBe('codex');
      expect(lastCallArg?.context.allowExport).toBe(true);

      // 2. master token + 双不同 clientId（header=codex allowExport=true, body=claude allowExport=false）-> 交集收窄拒绝
      const dualRes = await sendRawHttpRequest({
        port: started.port,
        method: 'POST',
        path: '/v1/tools/call',
        headers: {
          Host: `127.0.0.1:${started.port}`,
          Authorization: `Bearer ${started.token}`,
          'Content-Type': 'application/json',
          'X-LM-Client-Id': 'codex',
        },
        body: JSON.stringify({
          toolName: 'summary.export_image',
          args: { template: 'daily', date: '2026-12-25' },
          context: { clientId: 'claude' },
        }),
      });
      expect(dualRes.statusCode).toBe(403);
      expect(JSON.parse(dualRes.body)).toMatchObject({
        ok: false,
        errorCode: 'EXPORT_SCOPE_REQUIRED',
      });
    } finally {
      await server.stop();
    }
  });

  it('BA-01: redacts /v1/status for scoped and narrowed callers while preserving full status for unnarrowed master', async () => {
    const userDataDir = makeTempDir();
    const authManager = createBridgeAuthManager();
    const { token: codexToken, tokenId: codexTokenId } = authManager.issueClientToken('codex', {
      scope: 'write_r1',
      allowedGroups: ['core'],
    });
    authManager.updateClientPolicy('claude', { scope: 'read' });

    const statusSnapshot: ExternalBridgeStatusSnapshot = {
      running: true,
      mode: 'headless',
      host: '127.0.0.1',
      port: 0,
      protocolVersion: '2025-11-25',
      startedAt: '2026-12-30T00:00:00.000Z',
      idleTimeoutMs: 300_000,
      leaseState: {
        mode: 'active_write_lease',
        leaseId: 'lease-claude-1',
        batchId: 'batch-claude-1',
        clientId: 'claude',
        currentActionSummary: 'secret claude action',
        deferredFocusItems: [
          {
            id: 'df-1',
            enqueuedAt: '2026-12-30T00:00:00.000Z',
            focusLog: {
              date: '2026-12-30',
              startTime: '09:00',
              endTime: '09:25',
              duration: 1500,
              tag: '工作',
            },
          },
        ],
        dirtySourceIds: ['notes-editor'],
        readCountActive: 1,
        deferredFocusCount: 1,
        expiresAt: '2026-12-30T00:05:00.000Z',
      },
      clientPolicies: authManager.getClientPolicies(),
      recentBatches: [
        {
          batchId: 'batch-codex-1',
          clientId: 'codex',
          scope: 'write_r1',
          status: 'committed',
          startedAt: '2026-12-30T00:00:00.000Z',
          committedAt: '2026-12-30T00:01:00.000Z',
          summary: 'codex batch',
          snapshotDir: 'C:\\secret\\snapshots\\batch-codex-1',
          hasFullSnapshot: true,
          entries: [
            {
              seq: 1,
              toolName: 'task.create',
              riskLevel: 'R1',
              summary: 'created task',
              undoToken: 'secret-undo-token',
              mutatedCollections: ['tasks'],
              executedAt: '2026-12-30T00:00:30.000Z',
            },
            {
              seq: 2,
              toolName: 'notes.update_note',
              riskLevel: 'R2',
              summary: 'updated note',
              undoToken: 'secret-note-undo',
              mutatedCollections: [],
              affectedPaths: ['private.md'],
              executedAt: '2026-12-30T00:00:45.000Z',
            },
          ],
          affectedCollections: ['tasks'],
          affectedPaths: ['private.md'],
          undoAvailable: true,
        },
        {
          batchId: 'batch-claude-1',
          clientId: 'claude',
          scope: 'write_r1',
          status: 'open',
          startedAt: '2026-12-30T00:02:00.000Z',
          summary: 'claude secret batch',
          snapshotDir: 'C:\\secret\\snapshots\\batch-claude-1',
          hasFullSnapshot: true,
          entries: [],
          affectedCollections: ['journals'],
          affectedPaths: [],
          undoAvailable: false,
        },
      ],
      recentAuditEntries: [
        {
          id: 'aud-codex-core',
          timestamp: '2026-12-30T00:00:30.000Z',
          clientId: 'codex',
          toolName: 'task.create',
          riskLevel: 'R1',
          scope: 'write_r1',
          outcome: 'ok',
          summary: 'ok task',
          durationMs: 10,
        },
        {
          id: 'aud-codex-notes',
          timestamp: '2026-12-30T00:00:45.000Z',
          clientId: 'codex',
          toolName: 'notes.update_note',
          riskLevel: 'R2',
          scope: 'write_r1',
          outcome: 'ok',
          summary: 'ok note',
          durationMs: 12,
        },
        {
          id: 'aud-claude-core',
          timestamp: '2026-12-30T00:02:00.000Z',
          clientId: 'claude',
          toolName: 'task.create',
          riskLevel: 'R1',
          scope: 'read',
          outcome: 'blocked',
          summary: 'claude blocked',
          durationMs: 2,
        },
      ],
    };

    const server = createExternalBridgeServer({
      userDataDir,
      authManager,
      executor: createStubExecutor({ getStatus: vi.fn(() => statusSnapshot) }),
    });
    const started = await server.start();
    try {
      // 1. Scoped token sees redacted status scoped to codex + core
      const scopedRes = await sendRawHttpRequest({
        port: started.port,
        method: 'GET',
        path: '/v1/status',
        headers: {
          Host: `127.0.0.1:${started.port}`,
          Authorization: `Bearer ${codexToken}`,
        },
      });
      expect(scopedRes.statusCode).toBe(200);
      const scopedJson = JSON.parse(scopedRes.body) as Record<string, unknown>;
      const scopedPolicies = scopedJson.clientPolicies as Record<string, Record<string, unknown>>;
      expect(Object.keys(scopedPolicies)).toEqual(['codex']);
      expect(scopedPolicies.codex).not.toHaveProperty('tokenId');
      expect(scopedJson.leaseState).toEqual({
        mode: 'active_write_lease',
        leaseId: null,
        batchId: null,
        clientId: null,
        readCountActive: 1,
        deferredFocusCount: 1,
        expiresAt: '2026-12-30T00:05:00.000Z',
      });
      const scopedBatches = scopedJson.recentBatches as Array<Record<string, unknown>>;
      expect(scopedBatches).toHaveLength(1);
      expect(scopedBatches[0]!.batchId).toBe('batch-codex-1');
      expect(scopedBatches[0]).not.toHaveProperty('snapshotDir');
      const scopedEntries = scopedBatches[0]!.entries as Array<Record<string, unknown>>;
      expect(scopedEntries).toHaveLength(1);
      expect(scopedEntries[0]!.toolName).toBe('task.create');
      expect(scopedEntries[0]).not.toHaveProperty('undoToken');
      expect(scopedEntries[0]!.mutatedCollections).toEqual(['tasks']);
      expect(scopedBatches[0]!.affectedCollections).toEqual(['tasks']);
      expect(scopedBatches[0]!.affectedPaths).toEqual([]);
      const scopedAudits = scopedJson.recentAuditEntries as Array<{ id: string }>;
      expect(scopedAudits.map((e) => e.id)).toEqual(['aud-codex-core']);

      // 2. Narrowed master token with X-LM-Scope: read strips affectedCollections/affectedPaths/mutatedCollections
      const narrowedRes = await sendRawHttpRequest({
        port: started.port,
        method: 'GET',
        path: '/v1/status',
        headers: {
          Host: `127.0.0.1:${started.port}`,
          Authorization: `Bearer ${codexToken}`,
          'X-LM-Scope': 'read',
        },
      });
      expect(narrowedRes.statusCode).toBe(200);
      const narrowedJson = JSON.parse(narrowedRes.body) as Record<string, unknown>;
      const narrowedBatch = (narrowedJson.recentBatches as Array<Record<string, unknown>>)[0]!;
      expect(narrowedBatch.affectedCollections).toEqual([]);
      expect(narrowedBatch.affectedPaths).toEqual([]);
      expect((narrowedBatch.entries as Array<Record<string, unknown>>)[0]).not.toHaveProperty(
        'mutatedCollections',
      );

      // 3. Unnarrowed master token (lm-cli) gets full status
      const fullRes = await sendRawHttpRequest({
        port: started.port,
        method: 'GET',
        path: '/v1/status',
        headers: {
          Host: `127.0.0.1:${started.port}`,
          Authorization: `Bearer ${started.token}`,
          'X-LM-Client-Id': 'lm-cli',
        },
      });
      expect(fullRes.statusCode).toBe(200);
      const fullJson = JSON.parse(fullRes.body) as ExternalBridgeStatusSnapshot;
      expect(fullJson.clientPolicies.codex.tokenId).toBe(codexTokenId);
      expect(Object.keys(fullJson.clientPolicies)).toContain('claude');
      expect(fullJson.leaseState.clientId).toBe('claude');
      expect(fullJson.leaseState.currentActionSummary).toBe('secret claude action');
      expect(fullJson.recentBatches).toHaveLength(2);
      expect(fullJson.recentBatches[0]!.snapshotDir).toBe('C:\\secret\\snapshots\\batch-codex-1');
      expect(fullJson.recentAuditEntries).toHaveLength(3);
    } finally {
      await server.stop();
    }
  });

  it('BA-04: rejects /v1/batch/begin, commit, and undo with 403 GROUP_FORBIDDEN when allowedGroups is empty', async () => {
    const userDataDir = makeTempDir();
    const authManager = createBridgeAuthManager();
    const { token: emptyGroupToken } = authManager.issueClientToken('codex', {
      scope: 'write_r2_trusted_snapshot',
      allowedGroups: [],
    });
    const executor = createStubExecutor();
    const server = createExternalBridgeServer({ userDataDir, authManager, executor });
    const started = await server.start();
    try {
      for (const endpoint of ['/v1/batch/begin', '/v1/batch/commit', '/v1/batch/undo']) {
        const res = await sendRawHttpRequest({
          port: started.port,
          method: 'POST',
          path: endpoint,
          headers: {
            Host: `127.0.0.1:${started.port}`,
            Authorization: `Bearer ${emptyGroupToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ batchId: 'b-1', summary: 'blocked' }),
        });
        expect(res.statusCode, `expected 403 for ${endpoint}`).toBe(403);
        expect(JSON.parse(res.body)).toMatchObject({
          ok: false,
          errorCode: 'GROUP_FORBIDDEN',
        });
      }
      expect(executor.beginBatch).not.toHaveBeenCalled();
      expect(executor.commitBatch).not.toHaveBeenCalled();
      expect(executor.undoBatch).not.toHaveBeenCalled();
    } finally {
      await server.stop();
    }
  });

  it('BA-05: deduplicates concurrent start() calls and aborts pending listen cleanly on stop()', async () => {
    const userDataDir = makeTempDir();
    const server = createExternalBridgeServer({
      userDataDir,
      executor: createStubExecutor(),
    });
    const [info1, info2] = await Promise.all([server.start(), server.start()]);
    expect(info1.port).toBe(info2.port);
    expect(info1.startedAt).toBe(info2.startedAt);
    await server.stop();

    const abortServer = createExternalBridgeServer({
      userDataDir,
      preferredPorts: [0, 0],
      executor: createStubExecutor(),
    });
    const startPromise = abortServer.start();
    const stopPromise = abortServer.stop();
    await expect(startPromise).rejects.toThrow(/stopped before startup finished/i);
    await expect(stopPromise).resolves.toBeUndefined();
    expect(abortServer.getPort()).toBeNull();
  });

  it('BA-07: ends response cleanly without throwing ERR_HTTP_HEADERS_SENT when handler throws after sending headers', async () => {
    const userDataDir = makeTempDir();
    const mcpHandler = vi.fn(async (_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.flushHeaders();
      res.write('{"partial":true}');
      throw new Error('stream failed mid-response');
    });
    const server = createExternalBridgeServer({
      userDataDir,
      executor: createStubExecutor(),
      mcpHandler,
    });
    const started = await server.start();
    try {
      const res = await sendRawHttpRequest({
        port: started.port,
        method: 'POST',
        path: '/mcp',
        headers: {
          Host: `127.0.0.1:${started.port}`,
          Authorization: `Bearer ${started.token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' }),
      });
      expect(res.statusCode).toBe(200);
      expect(res.body).toBe('{"partial":true}');
    } finally {
      await server.stop();
    }
  });

  it('BA-08: returns 408 REQUEST_TIMEOUT with Connection: close when request body stalls past timeout', async () => {
    const userDataDir = makeTempDir();
    const server = createExternalBridgeServer({
      userDataDir,
      bodyReadTimeoutMs: 80,
      executor: createStubExecutor(),
    });
    const started = await server.start();
    try {
      const response = await new Promise<{
        statusCode: number;
        headers: http.IncomingHttpHeaders;
        body: string;
      }>((resolve, reject) => {
        const req = http.request(
          {
            host: '127.0.0.1',
            port: started.port,
            method: 'POST',
            path: '/v1/tools/call',
            headers: {
              Host: `127.0.0.1:${started.port}`,
              Authorization: `Bearer ${started.token}`,
              'Content-Type': 'application/json',
              'Content-Length': '100',
            },
          },
          (res) => {
            const chunks: Buffer[] = [];
            res.on('data', (chunk) =>
              chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)),
            );
            res.on('end', () => {
              resolve({
                statusCode: res.statusCode ?? 0,
                headers: res.headers,
                body: Buffer.concat(chunks).toString('utf8'),
              });
            });
          },
        );
        req.on('error', reject);
        req.write('{"toolName":');
        req.flushHeaders();
      });

      expect(response.statusCode).toBe(408);
      expect(String(response.headers.connection ?? '').toLowerCase()).toBe('close');
      expect(JSON.parse(response.body)).toMatchObject({
        ok: false,
        errorCode: 'REQUEST_TIMEOUT',
      });
    } finally {
      await server.stop();
    }
  });

  it('BA-02: re-arms idle timer after sync throw or async rejection in onPromoteToGui and catches sync throw in onIdleExit', async () => {
    vi.useFakeTimers();
    try {
      // 1. Sync throw in onPromoteToGui
      let shouldThrowSync = true;
      const onPromoteSync = vi.fn(() => {
        if (shouldThrowSync) {
          throw new Error('sync boom');
        }
      });
      const onIdleExit1 = vi.fn(() => {
        throw new Error('idle exit sync boom');
      });
      const lifecycle1 = createHeadlessBridgeLifecycle({
        argv: ['LifeManager.exe', '--headless-bridge'],
        idleTimeoutMs: 100,
        onPromoteToGui: onPromoteSync,
        onIdleExit: onIdleExit1,
      });
      lifecycle1.start();

      await expect(lifecycle1.promoteHeadlessToGui()).rejects.toThrow('sync boom');
      expect(lifecycle1.getMode()).toBe('headless');

      // Retry succeeds (proves promotingPromise was not leaked permanently)
      shouldThrowSync = false;
      const retryRes = await lifecycle1.promoteHeadlessToGui();
      expect(retryRes).toEqual({ promoted: true, mode: 'gui' });

      // Now test idle exit re-arm after sync throw (separate instance)
      const errSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      try {
        const lifecycle2 = createHeadlessBridgeLifecycle({
          argv: ['LifeManager.exe', '--headless-bridge'],
          idleTimeoutMs: 100,
          onPromoteToGui: () => {
            throw new Error('sync fail');
          },
          onIdleExit: onIdleExit1,
        });
        lifecycle2.start();
        await expect(lifecycle2.promoteHeadlessToGui()).rejects.toThrow('sync fail');
        await vi.advanceTimersByTimeAsync(100);
        expect(onIdleExit1).toHaveBeenCalledTimes(1);
        expect(errSpy).toHaveBeenCalled();

        // 2. Async rejection in onPromoteToGui re-arms idle timer
        const onIdleExit2 = vi.fn();
        const lifecycle3 = createHeadlessBridgeLifecycle({
          argv: ['LifeManager.exe', '--headless-bridge'],
          idleTimeoutMs: 100,
          onPromoteToGui: async () => {
            throw new Error('async fail');
          },
          onIdleExit: onIdleExit2,
        });
        lifecycle3.start();
        await expect(lifecycle3.promoteHeadlessToGui()).rejects.toThrow('async fail');
        await vi.advanceTimersByTimeAsync(100);
        expect(onIdleExit2).toHaveBeenCalledTimes(1);

        lifecycle1.dispose();
        lifecycle2.dispose();
        lifecycle3.dispose();
      } finally {
        errSpy.mockRestore();
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it('BA-03 & BA-06: persists migrated/dropped/pruned tokens on hydration and normalizes custom clientIds consistently', () => {
    const onChangedPlaintext = vi.fn();
    const authPlaintext = createBridgeAuthManager({
      initialScopedTokens: [
        {
          tokenId: 'tok_legacy_1',
          token: 'raw-legacy-token',
          clientId: 'CustomApp',
          scope: 'read',
          revoked: false,
        },
        {
          tokenId: '',
          token: 'invalid',
          clientId: 'codex',
          scope: 'read',
          revoked: false,
        },
      ],
      onScopedTokensChanged: onChangedPlaintext,
    });
    expect(onChangedPlaintext).toHaveBeenCalledTimes(1);
    const exported = authPlaintext.exportScopedTokens();
    expect(exported).toHaveLength(1);
    expect(exported[0]!.token.startsWith('sha256v1:')).toBe(true);
    expect(exported[0]!.clientId).toBe('customapp');

    // Already hashed, valid, normalized tokens within retention limit do NOT trigger unnecessary persist
    const onChangedClean = vi.fn();
    createBridgeAuthManager({
      initialScopedTokens: exported,
      onScopedTokensChanged: onChangedClean,
    });
    expect(onChangedClean).not.toHaveBeenCalled();

    // Pruning > 64 revoked tokens triggers persist
    const onChangedPrune = vi.fn();
    const revokedBatch = Array.from({ length: 66 }, (_, i) => ({
      tokenId: `tok_rev_${i}`,
      token: exported[0]!.token,
      clientId: 'customapp',
      scope: 'read' as const,
      revoked: true,
    }));
    const prunedAuth = createBridgeAuthManager({
      initialScopedTokens: revokedBatch,
      onScopedTokensChanged: onChangedPrune,
    });
    expect(onChangedPrune).toHaveBeenCalledTimes(1);
    expect(prunedAuth.exportScopedTokens()).toHaveLength(64);

    // Custom clientId normalization on issue & revoke
    const { token: customToken } = authPlaintext.issueClientToken('MyCustomTool', { scope: 'read' });
    const authed = authPlaintext.authenticateRequest({ authorization: `Bearer ${customToken}` });
    expect(authed.ok).toBe(true);
    if (authed.ok) {
      expect(authed.clientId).toBe('mycustomtool');
    }
    expect(authPlaintext.revokeClientToken('MYCUSTOMTOOL')).toBe(true);
    const afterRevoke = authPlaintext.authenticateRequest({ authorization: `Bearer ${customToken}` });
    expect(afterRevoke.ok).toBe(false);
    if (!afterRevoke.ok) {
      expect(afterRevoke.errorCode).toBe('REVOKED_TOKEN');
    }
    expect(authPlaintext.revokeClientToken('CUSTOMAPP')).toBe(true);
  });

  it('BA-09: discovery writes temp files exclusively with wx, retries EEXIST, and chmods only before rename', () => {
    const dir = makeTempDir();
    const discoveryPath = path.join(dir, 'bridge-discovery.json');
    const origWriteFileSync = fs.writeFileSync.bind(fs);
    const flagsSeen: Array<string | undefined> = [];
    const chmodTargets: string[] = [];
    let writeCalls = 0;

    const writeSpy = vi.spyOn(fs, 'writeFileSync').mockImplementation((filePath, data, opts) => {
      writeCalls += 1;
      const optionsObj = opts && typeof opts === 'object' ? (opts as fs.WriteFileOptions) : undefined;
      flagsSeen.push(
        optionsObj && typeof optionsObj === 'object' && 'flag' in optionsObj
          ? String(optionsObj.flag)
          : undefined,
      );
      if (writeCalls === 1) {
        const err = new Error('exists') as NodeJS.ErrnoException;
        err.code = 'EEXIST';
        throw err;
      }
      return origWriteFileSync(filePath, data, opts as fs.WriteFileOptions);
    });
    const chmodSpy = vi.spyOn(fs, 'chmodSync').mockImplementation((targetPath) => {
      chmodTargets.push(String(targetPath));
    });

    try {
      writeBridgeDiscoveryFile(discoveryPath, {
        pid: process.pid,
        port: 43211,
        host: '127.0.0.1',
        mode: 'headless',
        token: 'tok-ba09',
        protocolVersion: '2025-11-25',
        startedAt: '2026-12-30T00:00:00.000Z',
      });
      expect(writeCalls).toBe(2);
      expect(flagsSeen).toEqual(['wx', 'wx']);
      expect(chmodTargets).toHaveLength(1);
      expect(chmodTargets[0]).not.toBe(discoveryPath);
    } finally {
      writeSpy.mockRestore();
      chmodSpy.mockRestore();
    }
  });
});
