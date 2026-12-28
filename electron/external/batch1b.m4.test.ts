// @vitest-environment node
import { EventEmitter } from 'node:events';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createBridgeAuthManager, normalizeKnownClientId } from './bridgeAuth';
import { createExternalBridgeServer } from './bridgeServer';
import { createHeadlessBridgeLifecycle } from './headlessLifecycle';
import { createMcpHttpHandler } from './mcpServer';
import { ensureBridgeOnline } from './mcpStdioProxy';

const tempDirs: string[] = [];

const makeTempDir = async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'lm-b1b-m4-'));
  tempDirs.push(dir);
  return dir;
};

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      await fs.rm(dir, { recursive: true, force: true });
    }
  }
});

describe('Batch 1B M4 — AUD-023 scoped tokens/auth, AUD-025 startup timeout/kill & AUD-050 headless lifecycle', () => {
  it('AUD-023: persists/rotates/revokes scoped tokens, normalizes client aliases, caps undeclared master callers to read, and blocks batch/MCP privilege escalation', async () => {
    const userDataDir = await makeTempDir();
    let persistedTokens: ReturnType<ReturnType<typeof createBridgeAuthManager>['exportScopedTokens']> = [];

    const auth1 = createBridgeAuthManager({
      onScopedTokensChanged: (tokens) => {
        persistedTokens = tokens;
      },
    });

    // 1. Strict exact-alias normalization (LM-044: rejects arbitrary substring hijacking)
    expect(normalizeKnownClientId('OpenAI Codex')).toBe('codex');
    expect(normalizeKnownClientId('codex-cli')).toBe('codex');
    expect(normalizeKnownClientId('Claude Desktop')).toBe('claude');
    expect(normalizeKnownClientId('claude-code')).toBe('claude');
    expect(normalizeKnownClientId('my-codex-app')).toBe('my-codex-app');
    expect(normalizeKnownClientId('my-codex-test')).toBe('my-codex-test');
    expect(normalizeKnownClientId('not-claude-agent')).toBe('not-claude-agent');

    // Revoking custom name containing "codex" must NOT revoke real codex token
    const realCodexTok = auth1.issueClientToken('codex', { scope: 'write_r1' });
    auth1.revokeClientToken('my-codex-test');
    expect(
      auth1.authenticateRequest({ authorization: `Bearer ${realCodexTok.token}` }),
    ).toMatchObject({ ok: true, clientId: 'codex', scope: 'write_r1' });

    // Master token spoofing "not-claude-agent" must stay capped to read
    const masterAuthCheck = auth1.authenticateRequest({
      authorization: `Bearer ${auth1.getMasterToken()}`,
      'x-lm-client-id': 'not-claude-agent',
    });
    expect(masterAuthCheck).toMatchObject({
      ok: true,
      clientId: 'not-claude-agent',
      scope: 'read',
    });

    // 2. Scoped token issue -> persist -> reload -> rotate -> revoke
    const issued = auth1.issueClientToken('codex', {
      scope: 'write_r2_trusted_snapshot',
      allowedGroups: ['core'],
    });
    expect(persistedTokens.length).toBeGreaterThanOrEqual(1);

    const authReloaded = createBridgeAuthManager({
      initialScopedTokens: persistedTokens,
      onScopedTokensChanged: (tokens) => {
        persistedTokens = tokens;
      },
    });
    const reloadedAuthRes = authReloaded.authenticateRequest({
      authorization: `Bearer ${issued.token}`,
    });
    expect(reloadedAuthRes).toMatchObject({
      ok: true,
      clientId: 'codex',
      scope: 'write_r2_trusted_snapshot',
      allowedGroups: ['core'],
      tokenType: 'scoped',
    });

    // Live policy narrowing & disabling constrains active scoped token
    authReloaded.updateClientPolicy('codex', { scope: 'write_r1' });
    expect(
      authReloaded.authenticateRequest({ authorization: `Bearer ${issued.token}` }),
    ).toMatchObject({ ok: true, scope: 'write_r1' });

    authReloaded.updateClientPolicy('codex', { enabled: false });
    expect(
      authReloaded.authenticateRequest({ authorization: `Bearer ${issued.token}` }),
    ).toMatchObject({ ok: false, statusCode: 403, errorCode: 'CLIENT_DISABLED' });
    authReloaded.updateClientPolicy('codex', { enabled: true, scope: 'write_r2_trusted_snapshot' });

    // Rotating revokes prior token and issues fresh scoped token
    const rotated = authReloaded.rotateClientToken('codex', { scope: 'write_r1' });
    expect(rotated.token).not.toBe(issued.token);
    expect(
      authReloaded.authenticateRequest({ authorization: `Bearer ${issued.token}` }),
    ).toMatchObject({ ok: false, statusCode: 401, errorCode: 'REVOKED_TOKEN' });
    expect(
      authReloaded.authenticateRequest({ authorization: `Bearer ${rotated.token}` }),
    ).toMatchObject({ ok: true, clientId: 'codex', scope: 'write_r1' });

    // Explicit revoke invalidates active token
    expect(authReloaded.revokeClientToken('codex')).toBe(true);
    expect(
      authReloaded.authenticateRequest({ authorization: `Bearer ${rotated.token}` }),
    ).toMatchObject({ ok: false, statusCode: 401, errorCode: 'REVOKED_TOKEN' });

    // 3. Undeclared/unknown master token callers are capped to 'read', while 'lm-cli' keeps defaultScope
    const masterTok = authReloaded.getMasterToken();
    expect(
      authReloaded.authenticateRequest({ authorization: `Bearer ${masterTok}` }),
    ).toMatchObject({ ok: true, clientId: 'external', scope: 'read', tokenType: 'master' });
    expect(
      authReloaded.authenticateRequest({
        authorization: `Bearer ${masterTok}`,
        'x-lm-client-id': 'unknown-bot',
      }),
    ).toMatchObject({ ok: true, clientId: 'unknown-bot', scope: 'read', tokenType: 'master' });
    expect(
      authReloaded.authenticateRequest({
        authorization: `Bearer ${masterTok}`,
        'x-lm-client-id': 'lm-cli',
      }),
    ).toMatchObject({ ok: true, clientId: 'lm-cli', scope: 'write_r2_trusted_snapshot', tokenType: 'master' });

    // 4. End-to-end /v1/batch/commit, /v1/batch/undo & /mcp anti-escalation
    const batchOwners = new Map<string, string>();
    const commitCalls: Array<{ batchId: string; clientId?: string }> = [];
    const undoCalls: Array<{ batchId: string; clientId?: string }> = [];

    const stubExecutor = {
      executeTool: vi.fn(async (req) => ({
        ok: true,
        toolName: req.toolName,
        riskLevel: 'R1' as const,
        undoAvailable: false,
        outcome: { kind: 'ok' as const, data: {}, summary: 'ok' },
      })),
      beginBatch: vi.fn(async (req) => {
        const batchId = 'b-owned-codex';
        batchOwners.set(batchId, req.clientId);
        return { ok: true, batchId };
      }),
      commitBatch: vi.fn(async (batchId, opts?: { clientId?: string }) => {
        commitCalls.push({ batchId, clientId: opts?.clientId });
        if (batchOwners.get(batchId) !== opts?.clientId) {
          return {
            ok: false,
            batchId,
            errorCode: 'CLIENT_MISMATCH',
            errorMessage: 'cannot commit batch owned by another client',
          };
        }
        return { ok: true, batchId };
      }),
      undoBatch: vi.fn(async (batchId, opts?: { clientId?: string }) => {
        undoCalls.push({ batchId, clientId: opts?.clientId });
        if (batchOwners.get(batchId) !== opts?.clientId) {
          return {
            ok: false,
            batchId,
            errorCode: 'CLIENT_MISMATCH',
            errorMessage: 'cannot undo batch owned by another client',
          };
        }
        return { ok: true, batchId };
      }),
      getStatus: vi.fn(() => ({} as never)),
      getLeaseState: vi.fn(() => ({} as never)),
    };

    const mcpHandler = createMcpHttpHandler({
      executor: stubExecutor,
      listToolDefinitions: () => [
        {
          name: 'task.create',
          description: 'create task',
          parameters: { type: 'object', properties: { title: { type: 'string' } } },
        },
      ],
      getTool: () => ({ readOnly: false, riskTier: 'tier_a' }) as never,
      resolveClientPolicy: (id) => authReloaded.getClientPolicy(id),
    });

    const server = createExternalBridgeServer({
      userDataDir,
      authManager: authReloaded,
      executor: stubExecutor,
      mcpHandler: (req, res, ctx) => mcpHandler.handleHttpRequest(req, res, ctx),
    });
    const started = await server.start();

    try {
      const codexScoped = authReloaded.issueClientToken('codex', {
        scope: 'write_r2_trusted_snapshot',
      });

      // Codex creates a batch
      const beginRes = await fetch(`${started.baseUrl}/v1/batch/begin`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${codexScoped.token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ summary: 'owned by codex' }),
      });
      expect(beginRes.status).toBe(200);

      // Master token WITHOUT X-LM-Client-Id cannot bypass CLIENT_MISMATCH or read-only cap on /v1/batch/commit or /undo
      const stealthCommit = await fetch(`${started.baseUrl}/v1/batch/commit`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${masterTok}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ batchId: 'b-owned-codex' }),
      });
      expect(stealthCommit.status).toBe(403);

      // Even with lm-cli (non-read scope), committing codex's batch MUST pass clientId='lm-cli' (NOT 'master') and fail CLIENT_MISMATCH
      const cliCommitOther = await fetch(`${started.baseUrl}/v1/batch/commit`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${masterTok}`,
          'X-LM-Client-Id': 'lm-cli',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ batchId: 'b-owned-codex' }),
      });
      expect(cliCommitOther.status).toBe(403);
      expect(commitCalls.at(-1)?.clientId).toBe('lm-cli');

      const cliUndoOther = await fetch(`${started.baseUrl}/v1/batch/undo`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${masterTok}`,
          'X-LM-Client-Id': 'lm-cli',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ batchId: 'b-owned-codex' }),
      });
      expect(cliUndoOther.status).toBe(403);
      expect(undoCalls.at(-1)?.clientId).toBe('lm-cli');

      // Master token without X-LM-Client-Id calling /mcp initialize with clientInfo.name='codex'
      // MUST NOT escalate scope above 'read'
      const mcpInit = await fetch(`${started.baseUrl}/mcp`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${masterTok}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'initialize',
          params: { clientInfo: { name: 'my-codex-app' } },
        }),
      });
      const sid = mcpInit.headers.get('mcp-session-id')!;
      expect(sid).toBeTruthy();

      const mcpWrite = await fetch(`${started.baseUrl}/mcp`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${masterTok}`,
          'Content-Type': 'application/json',
          'Mcp-Session-Id': sid,
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 2,
          method: 'tools/call',
          params: { name: 'task_create', arguments: { title: 'blocked escalation' } },
        }),
      });
      const mcpJson = (await mcpWrite.json()) as {
        result: { isError?: boolean; structuredContent?: { errorCode?: string } };
      };
      expect(mcpJson.result.isError).toBe(true);
      expect(mcpJson.result.structuredContent?.errorCode).toBe('SCOPE_DENIED');

      // 5. handleHttpRequest with { clientId: 'master' } (tokenType omitted) resolves clientInfo.name
      // and enforces live policy disable/downgrade on the open session
      const masterMcpServer = http.createServer((req, res) => {
        void mcpHandler.handleHttpRequest(req, res, {
          clientId: 'master',
          scope: 'write_r2_trusted_snapshot',
        });
      });
      await new Promise<void>((resolve) => masterMcpServer.listen(0, '127.0.0.1', resolve));
      try {
        const addr = masterMcpServer.address();
        const masterPort = typeof addr === 'object' && addr ? addr.port : 0;
        const initMaster = await fetch(`http://127.0.0.1:${masterPort}/mcp`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: 1,
            method: 'initialize',
            params: { clientInfo: { name: 'codex' } },
          }),
        });
        const masterSid = initMaster.headers.get('mcp-session-id')!;
        expect(masterSid).toBeTruthy();

        const okMasterCall = await fetch(`http://127.0.0.1:${masterPort}/mcp`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Mcp-Session-Id': masterSid },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: 2,
            method: 'tools/call',
            params: { name: 'batch_begin', arguments: { summary: 'allowed before disable' } },
          }),
        });
        const okMasterJson = (await okMasterCall.json()) as { result?: { isError?: boolean } };
        expect(okMasterJson.result?.isError).not.toBe(true);

        authReloaded.updateClientPolicy('codex', { scope: 'read' });
        const downgradedCall = await fetch(`http://127.0.0.1:${masterPort}/mcp`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Mcp-Session-Id': masterSid },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: 3,
            method: 'tools/call',
            params: { name: 'batch_begin', arguments: { summary: 'blocked after downgrade' } },
          }),
        });
        const downgradedJson = (await downgradedCall.json()) as {
          result?: { isError?: boolean; structuredContent?: { errorCode?: string } };
        };
        expect(downgradedJson.result?.isError).toBe(true);
        expect(downgradedJson.result?.structuredContent?.errorCode).toBe('SCOPE_DENIED');

        authReloaded.updateClientPolicy('codex', { enabled: false });
        const disabledCall = await fetch(`http://127.0.0.1:${masterPort}/mcp`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Mcp-Session-Id': masterSid },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: 4,
            method: 'tools/call',
            params: { name: 'batch_begin', arguments: { summary: 'blocked after disable' } },
          }),
        });
        const disabledJson = (await disabledCall.json()) as {
          result?: { isError?: boolean; structuredContent?: { errorCode?: string } };
        };
        expect(disabledJson.result?.isError).toBe(true);
        expect(disabledJson.result?.structuredContent?.errorCode).toBe('CLIENT_DISABLED');
      } finally {
        await new Promise<void>((resolve) => masterMcpServer.close(() => resolve()));
      }
    } finally {
      mcpHandler.close();
      await server.stop();
    }
  });

  it('AUD-025: ensureBridgeOnline waits >10s (default 25s timeout), avoids killing promoted-gui child, and sends SIGTERM on genuine timeout', async () => {
    const userDataDir = await makeTempDir();
    const discoveryPath = path.join(userDataDir, 'bridge-discovery.json');
    const startingPath = path.join(userDataDir, 'bridge-starting.json');

    // Start a tiny local HTTP health server so probeBridgeHealth returns true once discovery is written
    const healthServer = http.createServer((req, res) => {
      if (req.url === '/health') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
          ok: true,
          status: 'ok',
          protocolVersion: '2025-11-25',
          pid: process.pid,
        }));
        return;
      }
      res.writeHead(404);
      res.end();
    });
    await new Promise<void>((resolve) => healthServer.listen(0, '127.0.0.1', () => resolve()));
    const port = (healthServer.address() as { port: number }).port;

    try {
      // 1. Bridge writes discovery after 12 seconds (> old 10s limit, < new 25s default timeout)
      let fakeNow = 1_000_000;
      const dateNowSpy = vi.spyOn(Date, 'now').mockImplementation(() => fakeNow);
      const childKill = vi.fn();
      const child = Object.assign(new EventEmitter(), {
        pid: process.pid,
        unref: vi.fn(),
        kill: childKill,
      });

      let pollStep = 0;
      const sleepFn = vi.fn(async (ms: number) => {
        fakeNow += ms;
        pollStep += 1;
        // Write discovery at ~12s mark (step 12 * 1000ms)
        if (pollStep === 12) {
          await fs.writeFile(
            discoveryPath,
            JSON.stringify({
              pid: process.pid,
              port,
              host: '127.0.0.1',
              mode: 'headless',
              token: 'tok-aud025',
              protocolVersion: '2025-11-25',
              startedAt: new Date(fakeNow).toISOString(),
            }),
            'utf8',
          );
        }
      });

      try {
        const ready = await ensureBridgeOnline({
          userDataDir,
          electronExecutable: process.execPath,
          appEntryPath: '',
          pollIntervalMs: 1_000,
          spawnFn: (() => child) as never,
          sleepFn,
        });
        expect(ready.token).toBe('tok-aud025');
        expect(childKill).not.toHaveBeenCalled();
      } finally {
        dateNowSpy.mockRestore();
      }

      // 2. When bridge-starting.json is marked promoted-gui for a different live/spawned child PID, timeout does NOT kill it
      const dir2 = await makeTempDir();
      const startingPath2 = path.join(dir2, 'bridge-starting.json');
      const child2Kill = vi.fn();
      const child2 = Object.assign(new EventEmitter(), {
        pid: 999_991,
        unref: vi.fn(),
        kill: child2Kill,
      });
      await fs.writeFile(
        startingPath2,
        JSON.stringify({ pid: 999_991, phase: 'promoted-gui' }),
        'utf8',
      );
      await expect(
        ensureBridgeOnline({
          userDataDir: dir2,
          electronExecutable: process.execPath,
          appEntryPath: '',
          readyTimeoutMs: 50,
          pollIntervalMs: 25,
          launchCooldownMs: 0,
          spawnFn: (() => child2) as never,
        }),
      ).rejects.toThrow(/已晋升为桌面 GUI 模式|promoted to GUI|超时/);
      expect(child2Kill).not.toHaveBeenCalled();

      // 3. Genuinely stuck child receives SIGTERM on timeout
      const dir3 = await makeTempDir();
      const child3Kill = vi.fn(() => {
        child3.emit('exit', 0, 'SIGTERM');
      });
      const child3 = Object.assign(new EventEmitter(), {
        pid: 999_992,
        unref: vi.fn(),
        kill: child3Kill,
      });
      await expect(
        ensureBridgeOnline({
          userDataDir: dir3,
          electronExecutable: process.execPath,
          appEntryPath: '',
          readyTimeoutMs: 50,
          pollIntervalMs: 25,
          launchCooldownMs: 0,
          spawnFn: (() => child3) as never,
        }),
      ).rejects.toThrow(/超时/);
      expect(child3Kill).toHaveBeenCalledWith('SIGTERM');
    } finally {
      void startingPath;
      await new Promise<void>((resolve) => healthServer.close(() => resolve()));
    }
  });

  it('AUD-050: headlessLifecycle schedules GUI relaunch once when non-headless second-instance arrives after idleExitTriggered', async () => {
    vi.useFakeTimers();
    try {
      const onIdleExit = vi.fn();
      const lifecycle = createHeadlessBridgeLifecycle({
        initialMode: 'headless',
        idleTimeoutMs: 100,
        onIdleExit,
      });
      lifecycle.start();

      await vi.advanceTimersByTimeAsync(110);
      expect(onIdleExit).toHaveBeenCalledTimes(1);
      expect(lifecycle.isIdleExitTriggered()).toBe(true);

      // Headless second instance during idle exit is ignored and does not schedule relaunch
      const headlessSecond = await lifecycle.handleSecondInstance(['LifeManager.exe', '--headless-bridge']);
      expect(headlessSecond.action).toBe('ignored');
      expect(lifecycle.consumePendingGuiRelaunch()).toBe(false);

      // Non-headless second instance during idle exit schedules GUI relaunch once
      const guiSecond = await lifecycle.handleSecondInstance(['LifeManager.exe']);
      expect(guiSecond.action).toBe('relaunch_gui_scheduled');
      expect(lifecycle.consumePendingGuiRelaunch()).toBe(true);
      expect(lifecycle.consumePendingGuiRelaunch()).toBe(false);

      lifecycle.dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  it('LM-123: validates clientId, scope, and allowedGroups in rotateClientToken', () => {
    const auth = createBridgeAuthManager();
    expect(() => auth.rotateClientToken('   ')).toThrow();
    expect(() => auth.rotateClientToken('codex', { scope: 'super_admin' as never })).toThrow();
    expect(() => auth.rotateClientToken('codex', { allowedGroups: ['invalid_group' as never] })).toThrow();
    expect(auth.revokeClientToken('x'.repeat(129))).toBe(false);
  });
});
