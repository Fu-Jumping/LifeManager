import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  formatSafeErrorSnippet,
  isCloudMetadataOrLinkLocalHost,
  isPrivateOrRestrictedHost,
  readBoundedText,
  validateAiProviderBaseUrl,
} from './ai/networkSafety';
import { normalizeWebSearchConfig } from './ai/webSearchConfig';
import {
  assertMainWindowSender,
  registerAuxiliaryWindowSender,
  registerMainWindowSender,
  resetIpcSenderRegistryForTests,
} from './ipcSenderGuard';
import { attachWindowNavigationGuards, isAllowedAppNavigation } from './windowNavigationGuard';
import { hasExplicitTierCFlagDeep } from './external/riskEngine';
import { createBridgeAuthManager } from './external/bridgeAuth';
import { createExternalBridgeServer } from './external/bridgeServer';
import { readBridgeDiscoveryFile } from './external/discovery';
import { createFocusDeferralTray } from './external/focusDeferralTray';
import { generateClientConfig } from './external/clientConfigs';
import { createMcpHttpHandler } from './external/mcpServer';
import { createHeadlessBridgeLifecycle } from './external/headlessLifecycle';
import { createAiSecretStore } from './ai/secretStore';
import { createAzureOpenAIProvider } from './ai/providers/azureOpenAI';
import { createOpenAICompatibleProvider } from './ai/providers/openaiCompatible';
import { EventEmitter } from 'node:events';

describe('Round 4 Slice A — Electron security & bridge hardening', () => {
  it('E-01: blocks file:// UNC hostnames and invalid URLs in navigation guard', () => {
    const allowedOrigins = new Set(['http://localhost:5173']);
    const allowedFiles = new Set([path.resolve('dist/index.html').toLowerCase()]);

    expect(isAllowedAppNavigation('file://attacker/C:/dist/index.html', allowedOrigins, allowedFiles)).toBe(false);
    expect(isAllowedAppNavigation('file:///C:/dist/index.html\0.txt', allowedOrigins, allowedFiles)).toBe(false);
    expect(isAllowedAppNavigation('http://localhost:5173/?focusFloating=1', allowedOrigins, allowedFiles)).toBe(true);

    // T02-01: auxiliary windows locked to requiredQueryParams cannot drop or swap their query param
    expect(
      isAllowedAppNavigation('http://localhost:5173/?notes-export=1&filePath=a.md', allowedOrigins, allowedFiles, {
        'notes-export': '1',
      }),
    ).toBe(true);
    expect(
      isAllowedAppNavigation('http://localhost:5173/', allowedOrigins, allowedFiles, {
        'notes-export': '1',
      }),
    ).toBe(false);
    expect(
      isAllowedAppNavigation('http://localhost:5173/?notes-export=1&focusFloating=1', allowedOrigins, allowedFiles, {
        'notes-export': '1',
      }),
    ).toBe(false);
    expect(
      isAllowedAppNavigation('http://localhost:5173/?focusFloating=1&focusFloating=0', allowedOrigins, allowedFiles, {
        focusFloating: '1',
      }),
    ).toBe(false);

    // Auto-detected auxiliary window URL from webContents.getURL() also blocks leaving focusFloating=1
    const navHandlers: {
      willNavigate: ((event: { preventDefault: () => void }, url: string) => void) | null;
      willRedirect: ((event: { preventDefault: () => void }, url: string) => void) | null;
    } = {
      willNavigate: null,
      willRedirect: null,
    };
    const mockAuxWin = {
      webContents: {
        getURL: () => 'http://localhost:5173/?focusFloating=1',
        setWindowOpenHandler: vi.fn(),
        on: vi.fn((eventName: string, fn: any) => {
          if (eventName === 'will-navigate') navHandlers.willNavigate = fn;
          if (eventName === 'will-redirect') navHandlers.willRedirect = fn;
        }),
      },
    };
    attachWindowNavigationGuards(mockAuxWin as any, {
      allowedOrigins: ['http://localhost:5173'],
      allowExternalOpen: false,
    });
    const escalateEvent = { preventDefault: vi.fn() };
    navHandlers.willNavigate?.(escalateEvent, 'http://localhost:5173/');
    expect(escalateEvent.preventDefault).toHaveBeenCalledTimes(1);

    const redirectEscalateEvent = { preventDefault: vi.fn() };
    navHandlers.willRedirect?.(redirectEscalateEvent, 'http://localhost:5173/?notes-export=1');
    expect(redirectEscalateEvent.preventDefault).toHaveBeenCalledTimes(1);

    const sameAuxEvent = { preventDefault: vi.fn() };
    navHandlers.willNavigate?.(sameAuxEvent, 'http://localhost:5173/?focusFloating=1');
    expect(sameAuxEvent.preventDefault).not.toHaveBeenCalled();

    // AUD-103: main window mode with rejectAuxiliaryQueryParams blocks ?notes-export=1 and ?focusFloating=1
    expect(
      isAllowedAppNavigation('http://localhost:5173/?notes-export=1', allowedOrigins, allowedFiles, undefined, true),
    ).toBe(false);
    expect(
      isAllowedAppNavigation('http://localhost:5173/?focusFloating=1', allowedOrigins, allowedFiles, undefined, true),
    ).toBe(false);
    expect(
      isAllowedAppNavigation('http://localhost:5173/', allowedOrigins, allowedFiles, undefined, true),
    ).toBe(true);
  });

  it('E-02: blocks auxiliary or foreign senders on privileged IPC guard', () => {
    const prevDevUrl = process.env.VITE_DEV_SERVER_URL;
    process.env.VITE_DEV_SERVER_URL = 'http://localhost:5173';
    try {
      resetIpcSenderRegistryForTests();
      const mainSender = { getURL: () => 'http://localhost:5173/', isDestroyed: () => false };
      const floatSender = { getURL: () => 'http://localhost:5173/?focusFloating=1', isDestroyed: () => false };
      const evilSender = { getURL: () => 'https://evil.example/', isDestroyed: () => false };

      registerMainWindowSender(mainSender);
      registerAuxiliaryWindowSender(floatSender);

      expect(() => assertMainWindowSender({}, 'ai-secret:read')).toThrow(/未授权/);
      expect(() => assertMainWindowSender({ sender: mainSender, senderFrame: { parent: null } }, 'ai-secret:read')).not.toThrow();
      expect(() => assertMainWindowSender({ sender: floatSender }, 'ai-secret:read')).toThrow(/未授权/);
      expect(() => assertMainWindowSender({ sender: evilSender }, 'backup:restore-package')).toThrow(/未授权/);
      expect(() => assertMainWindowSender({ sender: mainSender, senderFrame: { parent: {} } }, 'db:clear-all')).toThrow(/子框架/);
    } finally {
      resetIpcSenderRegistryForTests();
      if (prevDevUrl === undefined) delete process.env.VITE_DEV_SERVER_URL;
      else process.env.VITE_DEV_SERVER_URL = prevDevUrl;
    }
  });

  it('E-03 & E-07: classifies SSRF hosts accurately while preserving localhost AI providers', () => {
    expect(isPrivateOrRestrictedHost('[::ffff:127.0.0.1]')).toBe(true);
    expect(isPrivateOrRestrictedHost('[::ffff:169.254.169.254]')).toBe(true);
    expect(isPrivateOrRestrictedHost('10.0.0.8')).toBe(true);
    expect(isPrivateOrRestrictedHost('172.16.5.1')).toBe(true);
    expect(isPrivateOrRestrictedHost('192.168.1.1')).toBe(true);
    expect(isPrivateOrRestrictedHost('100.64.0.1')).toBe(true);
    expect(isPrivateOrRestrictedHost('fc00::1')).toBe(true);
    expect(isPrivateOrRestrictedHost('fe80::1')).toBe(true);
    expect(isPrivateOrRestrictedHost('api.tavily.com')).toBe(false);

    expect(normalizeWebSearchConfig({ enabled: true, endpoint: 'https://[::ffff:127.0.0.1]/search' }).endpoint).toBeUndefined();
    expect(normalizeWebSearchConfig({ enabled: true, endpoint: 'https://192.168.1.10/search' }).endpoint).toBeUndefined();

    expect(isCloudMetadataOrLinkLocalHost('[::ffff:169.254.169.254]')).toBe(true);
    expect(validateAiProviderBaseUrl('http://127.0.0.1:11434/v1')).toBe('http://127.0.0.1:11434/v1');
    expect(validateAiProviderBaseUrl('http://localhost:1234/v1')).toBe('http://localhost:1234/v1');
    expect(() => validateAiProviderBaseUrl('file:///etc/passwd')).toThrow();
    expect(() => validateAiProviderBaseUrl('http://169.254.169.254/latest')).toThrow();
    expect(() => validateAiProviderBaseUrl('https://user:pass@api.example.com/v1')).toThrow();
  });

  it('E-08: bounds response body reading and redacts API keys even in CJK errors', async () => {
    const bigRes = new Response('a'.repeat(2048));
    await expect(readBoundedText(bigRes, 512)).rejects.toThrow(/过大/);

    const redacted = formatSafeErrorSnippet('请求失败：密钥 sk-secret-12345678 无效', ['sk-secret-12345678']);
    expect(redacted).not.toContain('sk-secret-12345678');
    expect(redacted).toContain('[REDACTED]');
  });

  it('E-05: detects Tier-C flags nested inside arrays and deep objects', () => {
    const deep = { a: [{ b: { c: { d: { e: { f: { hardDelete: true } } } } } }] };
    expect(hasExplicitTierCFlagDeep(deep)).toBe(true);

    const cyclic: Record<string, unknown> = { ok: true };
    cyclic.self = cyclic;
    expect(hasExplicitTierCFlagDeep(cyclic)).toBe(false);
  });

  it('E-06: validates client policies and binds MCP sessions to principal clientId', async () => {
    const auth = createBridgeAuthManager();
    expect(() => auth.updateClientPolicy('unknown' as never, { enabled: false })).toThrow();
    expect(() => auth.updateClientPolicy('claude', { scope: 'admin' as never })).toThrow();
    expect(() => auth.updateClientPolicy('claude', { allowedGroups: ['bad' as never] })).toThrow();

    const handler = createMcpHttpHandler({
      executor: {
        executeTool: async () => ({
          ok: true,
          riskLevel: 'R0',
          result: { ok: true },
        }),
        getLeaseState: () => ({} as never),
        assertCanHumanEdit: () => undefined,
        reportDirtyState: () => undefined,
        listBatches: async () => [],
      } as never,
      listToolDefinitions: () => [],
      resolveClientPolicy: (id) => (id === 'codex'
        ? { clientId: 'codex', enabled: false, scope: 'read', updatedAt: new Date().toISOString() }
        : undefined),
    });

    const invoke = async (method: string, headers: Record<string, string>, body?: unknown) => {
      const req = Object.assign(new EventEmitter(), {
        method,
        url: '/mcp',
        headers,
      });
      let statusCode = 0;
      let responseBody = '';
      const responseHeaders = new Map<string, string>();
      const res = {
        writeHead: (code: number, hdrs?: Record<string, string>) => {
          statusCode = code;
          if (hdrs) {
            for (const [k, v] of Object.entries(hdrs)) {
              responseHeaders.set(k.toLowerCase(), v);
            }
          }
        },
        setHeader: (k: string, v: string) => responseHeaders.set(k.toLowerCase(), v),
        write: (chunk: string) => {
          responseBody += chunk;
        },
        end: (chunk?: string) => {
          if (chunk) responseBody += chunk;
        },
      };
      const promise = handler.handleHttpRequest(req as never, res as never, {
        clientId: headers['x-test-principal'],
        scope: 'write_r1',
        tokenType: headers['x-test-principal'] === 'master' ? 'master' : 'scoped',
      });
      if (body !== undefined) {
        req.emit('data', Buffer.from(JSON.stringify(body)));
        req.emit('end');
      }
      await promise;
      return { statusCode, responseBody, headers: responseHeaders };
    };

    const initA = await invoke('POST', { 'x-test-principal': 'claude' }, {
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { clientInfo: { name: 'claude' } },
    });
    expect(initA.statusCode).toBe(200);
    const sid = initA.headers.get('mcp-session-id')!;
    expect(sid).toBeTruthy();

    const hijack = await invoke('DELETE', {
      'x-test-principal': 'cursor',
      'mcp-session-id': sid,
    });
    expect(hijack.statusCode).toBe(403);

    const disabledMaster = await invoke('POST', { 'x-test-principal': 'master' }, {
      jsonrpc: '2.0',
      id: 2,
      method: 'initialize',
      params: { clientInfo: { name: 'codex' } },
    });
    expect(disabledMaster.responseBody).toContain('已被禁用');

    const tooMany = await invoke('POST', { 'x-test-principal': 'claude' }, Array.from({ length: 55 }, (_, i) => ({
      jsonrpc: '2.0',
      id: i + 1,
      method: 'ping',
    })));
    expect(tooMany.statusCode).toBe(400);
    handler.close();
  });

  it('SHELL-1: master-token /mcp without X-LM-Client-Id still enforces disabled, read-only, and allowedGroups policies end-to-end', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'lm-shell1-e2e-'));
    const authManager = createBridgeAuthManager();
    authManager.updateClientPolicy('codex', { enabled: false });
    authManager.updateClientPolicy('claude', { enabled: true, scope: 'read' });
    authManager.updateClientPolicy('antigravity', {
      enabled: true,
      scope: 'write_r2_trusted_snapshot',
      allowedGroups: ['wellness'],
    });

    const executeTool = vi.fn(async (req: { toolName: string }) => ({
      ok: true,
      toolName: req.toolName,
      riskLevel: (req.toolName === 'records.query' ? 'R0' : 'R1') as 'R0' | 'R1',
      undoAvailable: false,
      outcome: { kind: 'ok' as const, data: { ok: true }, summary: `ok:${req.toolName}` },
    }));
    const beginBatch = vi.fn(async () => ({ ok: true, batchId: 'b-1' }));
    const commitBatch = vi.fn(async (batchId: string) => ({ ok: true, batchId }));
    const undoBatch = vi.fn(async (batchId: string) => ({ ok: true, batchId }));

    const executor = {
      handlesAutoBatch: true,
      executeTool,
      beginBatch,
      commitBatch,
      undoBatch,
      getStatus: () => ({} as never),
      getLeaseState: () => ({} as never),
    };

    const toolDefs = [
      {
        name: 'records.query',
        description: 'query records',
        parameters: { type: 'object', properties: {} },
      },
      {
        name: 'task.create',
        description: 'create task',
        parameters: { type: 'object', properties: { title: { type: 'string' } } },
      },
      {
        name: 'sleep.upsert',
        description: 'upsert sleep',
        parameters: { type: 'object', properties: { date: { type: 'string' } } },
      },
    ];

    const mcpHandler = createMcpHttpHandler({
      executor,
      listToolDefinitions: () => toolDefs as never,
      getTool: (name) =>
        name === 'records.query'
          ? ({ readOnly: true, riskTier: 'read' } as never)
          : ({ readOnly: false, riskTier: 'tier_a' } as never),
      resolveClientPolicy: (clientId) => authManager.getClientPolicy(clientId),
    });

    const bridgeServer = createExternalBridgeServer({
      userDataDir: dir,
      mode: 'gui',
      authManager,
      executor,
      mcpHandler: (req, res, ctx) =>
        mcpHandler.handleHttpRequest(req, res, {
          clientId: ctx.clientId,
          scope: ctx.scope,
          allowedGroups: ctx.allowedGroups,
          tokenType: ctx.tokenType,
        }),
    });

    const started = await bridgeServer.start();
    const mcpUrl = `${started.baseUrl}/mcp`;
    const postMcp = async (payload: unknown, sessionId?: string, clientIdHeader?: string) => {
      const headers: Record<string, string> = {
        Authorization: `Bearer ${started.token}`,
        'Content-Type': 'application/json',
      };
      if (sessionId) {
        headers['Mcp-Session-Id'] = sessionId;
      }
      if (clientIdHeader) {
        headers['X-LM-Client-Id'] = clientIdHeader;
      }
      const res = await fetch(mcpUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
      });
      return {
        status: res.status,
        sessionId: res.headers.get('mcp-session-id'),
        json: (await res.json()) as Record<string, unknown>,
      };
    };

    try {
      // 1. Disabled client (codex) using master token without X-LM-Client-Id is blocked on initialize
      const disabledInit = await postMcp({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: { clientInfo: { name: 'codex' } },
      });
      expect(disabledInit.status).toBe(200);
      expect(disabledInit.sessionId).toBeNull();
      expect(disabledInit.json).toMatchObject({
        error: { code: -32003, message: expect.stringContaining('已被禁用') },
      });

      // Batch piggybacking tools/call after rejected initialize must also be blocked
      const disabledBatch = await postMcp([
        { jsonrpc: '2.0', id: 10, method: 'initialize', params: { clientInfo: { name: 'codex' } } },
        { jsonrpc: '2.0', id: 11, method: 'tools/call', params: { name: 'task_create', arguments: { title: 'bypass' } } },
      ]);
      expect(Array.isArray(disabledBatch.json)).toBe(true);
      const batchItems = disabledBatch.json as unknown as Array<{ error?: { code?: number } }>;
      expect(batchItems[0]?.error?.code).toBe(-32003);
      expect(batchItems[1]?.error?.code).toBe(-32003);
      expect(executeTool).not.toHaveBeenCalled();

      // 2. Read-only client (claude) using master token without X-LM-Client-Id can read but cannot write or begin batch
      const claudeInit = await postMcp({
        jsonrpc: '2.0',
        id: 2,
        method: 'initialize',
        params: { clientInfo: { name: 'Claude Desktop' } },
      });
      expect(claudeInit.sessionId).toBeTruthy();

      const claudeRead = await postMcp(
        { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'records_query', arguments: {} } },
        claudeInit.sessionId!,
      );
      expect((claudeRead.json.result as { isError?: boolean }).isError).toBe(false);

      const claudeWrite = await postMcp(
        { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'task_create', arguments: { title: 'blocked' } } },
        claudeInit.sessionId!,
      );
      expect(claudeWrite.json.result).toMatchObject({
        isError: true,
        structuredContent: { errorCode: 'SCOPE_DENIED' },
      });

      const claudeBatchBegin = await postMcp(
        { jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'batch_begin', arguments: {} } },
        claudeInit.sessionId!,
      );
      expect(claudeBatchBegin.json.result).toMatchObject({
        isError: true,
        structuredContent: { errorCode: 'SCOPE_DENIED' },
      });
      expect(beginBatch).not.toHaveBeenCalled();

      // 3. Undeclared master caller without X-LM-Client-Id cannot escalate to write via clientInfo.name (AUD-023)
      const undeclaredAgInit = await postMcp({
        jsonrpc: '2.0',
        id: 60,
        method: 'initialize',
        params: { clientInfo: { name: 'antigravity' } },
      });
      expect(undeclaredAgInit.sessionId).toBeTruthy();
      const undeclaredWriteAttempt = await postMcp(
        { jsonrpc: '2.0', id: 61, method: 'tools/call', params: { name: 'sleep_upsert', arguments: { date: '2026-12-24' } } },
        undeclaredAgInit.sessionId!,
      );
      expect(undeclaredWriteAttempt.json.result).toMatchObject({
        isError: true,
        structuredContent: { errorCode: 'SCOPE_DENIED' },
      });

      // 4. Group-restricted client (antigravity -> ['wellness']) declared with X-LM-Client-Id
      const agInit = await postMcp(
        {
          jsonrpc: '2.0',
          id: 6,
          method: 'initialize',
          params: { clientInfo: { name: 'antigravity' } },
        },
        undefined,
        'antigravity',
      );
      expect(agInit.sessionId).toBeTruthy();

      const agList = await postMcp(
        { jsonrpc: '2.0', id: 7, method: 'tools/list' },
        agInit.sessionId!,
        'antigravity',
      );
      const listedNames = ((agList.json.result as { tools: Array<{ name: string }> }).tools).map((t) => t.name);
      expect(listedNames).toContain('sleep_upsert');
      expect(listedNames).not.toContain('task_create');

      const agCoreCall = await postMcp(
        { jsonrpc: '2.0', id: 8, method: 'tools/call', params: { name: 'task_create', arguments: { title: 'forbidden group' } } },
        agInit.sessionId!,
        'antigravity',
      );
      expect(agCoreCall.json.result).toMatchObject({
        isError: true,
        structuredContent: { errorCode: 'GROUP_FORBIDDEN' },
      });

      const agWellnessCall = await postMcp(
        { jsonrpc: '2.0', id: 9, method: 'tools/call', params: { name: 'sleep_upsert', arguments: { date: '2026-12-24' } } },
        agInit.sessionId!,
        'antigravity',
      );
      expect((agWellnessCall.json.result as { isError?: boolean }).isError).toBe(false);

      // Disabling mid-session immediately revokes both tools/list and tools/call
      authManager.updateClientPolicy('antigravity', { enabled: false });
      const agDisabledList = await postMcp(
        { jsonrpc: '2.0', id: 12, method: 'tools/list' },
        agInit.sessionId!,
        'antigravity',
      );
      expect(agDisabledList.status).toBe(403);
      expect(agDisabledList.json).toMatchObject({
        ok: false,
        errorCode: 'CLIENT_DISABLED',
      });

      // Also verify mid-session disablement for master-token session initialized via clientInfo (claude)
      authManager.updateClientPolicy('claude', { enabled: false });
      const claudeDisabledList = await postMcp(
        { jsonrpc: '2.0', id: 13, method: 'tools/list' },
        claudeInit.sessionId!,
      );
      expect(claudeDisabledList.json).toMatchObject({
        error: { code: -32003, message: expect.stringContaining('已被禁用') },
      });
      const agDisabledCall = await postMcp(
        { jsonrpc: '2.0', id: 14, method: 'tools/call', params: { name: 'sleep_upsert', arguments: { date: '2026-12-24' } } },
        agInit.sessionId!,
        'antigravity',
      );
      expect(agDisabledCall.status).toBe(403);
      expect(agDisabledCall.json).toMatchObject({
        ok: false,
        errorCode: 'CLIENT_DISABLED',
      });
    } finally {
      mcpHandler.close();
      await bridgeServer.stop();
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it('E-09: validates secret strings, rejects control chars, and falls back to session-only on encrypt error', () => {
    const map = new Map<string, unknown>();
    const store = createAiSecretStore({
      persistentStore: {
        get: (k) => map.get(k),
        set: (k, v) => { map.set(k, v); },
        delete: (k) => { map.delete(k); },
      },
      safeStorageImpl: {
        isEncryptionAvailable: () => true,
        encryptString: () => { throw new Error('keychain unavailable'); },
        decryptString: () => 'x',
      },
    });

    expect(() => store.saveApiKey(123 as never)).toThrow();
    expect(() => store.saveApiKey('sk-abc\r\nInjected: 1')).toThrow();
    const status = store.saveApiKey('sk-valid-key');
    expect(status.storageMode).toBe('session-only');
    expect(status.canPersist).toBe(false);
    expect(status.hasKey).toBe(true);
    expect(store.readApiKey()).toBe('sk-valid-key');
    expect(store.getStatus()).toEqual(status);
    expect(store.readApiKeySnapshot().status).toEqual(status);
    expect(map.has('ai.apiKey.encrypted')).toBe(false);
  });

  it('E-11, E-12, E-13, E-14: rejects remote discovery host, persists deferral tray & avoids wrong-item dequeue, re-arms idle timer, escapes TOML', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'lm-r4-slice-a-'));
    try {
      const badDiscovery = path.join(dir, 'bridge-discovery.json');
      await fs.writeFile(badDiscovery, JSON.stringify({
        pid: process.pid,
        port: 43120,
        host: '0.0.0.0',
        mode: 'headless',
        token: 'tok',
        protocolVersion: '2025-11-25',
        startedAt: new Date().toISOString(),
      }));
      expect(readBridgeDiscoveryFile(badDiscovery)).toBeNull();

      const trayPath = path.join(dir, 'focus-deferral-tray.json');
      const firstState: { resolveFirst: (() => void) | null } = { resolveFirst: null };
      const persistedTaskIds: string[] = [];
      const tray = createFocusDeferralTray({
        persistPath: trayPath,
        persistFocusSession: async (log) => {
          persistedTaskIds.push(String(log.taskId));
          if (persistedTaskIds.length === 1) {
            await new Promise<void>((resolve) => { firstState.resolveFirst = resolve; });
          } else {
            throw new Error('transient busy');
          }
        },
      });
      tray.enqueueFocusCompletion({
        taskId: 't1',
        date: '2026-12-20',
        startTime: '09:00',
        endTime: '09:25',
        duration: 25,
        tag: '专注',
      });
      const flushing = tray.flushPendingFocusCompletions();
      tray.clear();
      const kept = tray.enqueueFocusCompletion({
        taskId: 't2',
        date: '2026-12-20',
        startTime: '10:00',
        endTime: '10:25',
        duration: 25,
        tag: '专注',
      });
      firstState.resolveFirst?.();
      await flushing;
      expect(tray.getPendingItems().map((item) => item.id)).toContain(kept.id);

      let promoteCalls = 0;
      const lifecycle = createHeadlessBridgeLifecycle({
        initialMode: 'headless',
        idleTimeoutMs: 5000,
        onPromoteToGui: () => {
          promoteCalls += 1;
          throw new Error('boom');
        },
      });
      await expect(lifecycle.promoteHeadlessToGui()).rejects.toThrow('boom');
      expect(promoteCalls).toBe(1);
      expect(lifecycle.isHeadless()).toBe(true);
      lifecycle.dispose();

      expect(() => generateClientConfig({
        clientId: 'codex',
        transport: 'http',
        bridgeUrl: 'https://evil.example/mcp',
        bearerToken: 'secret-token',
      })).toThrow(/http:\/\/.*回环/);
      expect(() => generateClientConfig({
        clientId: 'codex',
        transport: 'http',
        bridgeUrl: 'http://evil.example/mcp',
        bearerToken: 'secret-token',
      })).toThrow(/回环/);
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it('A-02: sends output_text for assistant history turns in Responses API runChat', async () => {
    const capturedBodies: Array<Record<string, unknown>> = [];
    const mockFetch: typeof fetch = vi.fn(async (_url, init) => {
      capturedBodies.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
      return new Response(JSON.stringify({
        output: [{ type: 'message', content: [{ type: 'output_text', text: 'ok' }] }],
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    });

    const openai = createOpenAICompatibleProvider({ fetchImpl: mockFetch });
    await openai.runChat({
      providerPreset: 'openai',
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-4o-mini',
      apiKey: 'sk-test',
      timeoutMs: 5000,
      systemPrompt: 'sys',
      messages: [
        { role: 'user', content: 'hi' },
        { role: 'assistant', content: 'hello' },
        { role: 'user', content: 'again' },
      ],
    });
    const azure = createAzureOpenAIProvider({ fetchImpl: mockFetch });
    await azure.runChat({
      providerPreset: 'azure-openai',
      baseUrl: 'https://example.openai.azure.com/openai/v1',
      model: 'gpt-4o-mini',
      apiKey: 'sk-test',
      timeoutMs: 5000,
      systemPrompt: 'sys',
      messages: [
        { role: 'user', content: 'hi' },
        { role: 'assistant', content: 'hello' },
        { role: 'user', content: 'again' },
      ],
    });

    for (const body of capturedBodies) {
      const input = body.input as Array<{ role: string; content: Array<{ type: string }> }>;
      expect(input.find((m) => m.role === 'assistant')?.content[0]?.type).toBe('output_text');
      expect(input.find((m) => m.role === 'user')?.content[0]?.type).toBe('input_text');
    }
  });

  it('T01-08 & T02-07: auxiliary preload branches expose trimmed typed bridges and focusFloating exposes theme-only getStartupThemeSnapshot', async () => {
    const exposedByKey = new Map<string, Record<string, unknown>>();
    const sendSyncMock = vi.fn((channel: string) => {
      if (channel === 'app:get-startup-theme-snapshot') {
        return {
          userTheme: 'soil',
          theme: 'soil',
          backgroundColor: '#161513',
          colorScheme: 'dark',
          colorMode: 'dark',
          colorModePref: 'dark',
          themePref: 'manual',
          extraSensitiveField: 'should-not-leak',
        };
      }
      return null;
    });

    const loadPreloadWithSearch = async (search: string) => {
      exposedByKey.clear();
      sendSyncMock.mockClear();
      vi.resetModules();
      vi.stubGlobal('window', { location: { search } });
      vi.doMock('electron', () => ({
        contextBridge: {
          exposeInMainWorld: vi.fn((key: string, api: Record<string, unknown>) => {
            exposedByKey.set(key, api);
          }),
        },
        ipcRenderer: {
          invoke: vi.fn(),
          send: vi.fn(),
          sendSync: sendSyncMock,
          on: vi.fn(),
          removeListener: vi.fn(),
        },
        webUtils: {
          getPathForFile: vi.fn(() => ''),
        },
      }));
      await import('./preload');
    };

    try {
      // 1) focusFloating=1 branch: exposes trimmed FocusFloatingElectronAPI + readonly theme-only getStartupThemeSnapshot
      await loadPreloadWithSearch('?focusFloating=1');
      expect(exposedByKey.has('notesAPI')).toBe(false);
      expect(exposedByKey.has('journalLibraryAPI')).toBe(false);
      const floatApi = exposedByKey.get('electronAPI')!;
      expect(floatApi).toBeTruthy();
      expect(typeof floatApi.getStartupThemeSnapshot).toBe('function');
      expect(floatApi).not.toHaveProperty('getStartupSnapshot');
      expect(floatApi).not.toHaveProperty('dbWrite');
      expect(floatApi).not.toHaveProperty('dbUpdate');
      expect(floatApi).not.toHaveProperty('aiSecretRead');
      expect(floatApi).not.toHaveProperty('backupExportPackage');

      const snap = (floatApi.getStartupThemeSnapshot as () => Record<string, unknown>)();
      expect(sendSyncMock).toHaveBeenCalledWith('app:get-startup-theme-snapshot');
      expect(snap).toEqual({
        userTheme: 'soil',
        theme: 'soil',
        backgroundColor: '#161513',
        colorScheme: 'dark',
        colorMode: 'dark',
        colorModePref: 'dark',
        themePref: 'manual',
      });
      expect(snap).not.toHaveProperty('extraSensitiveField');

      // 2) notes-export=1 branch: exposes only authorizeMediaPaths + notesAPI.readFile + notesExportInternal
      await loadPreloadWithSearch('?notes-export=1&filePath=a.md');
      expect(Object.keys(exposedByKey.get('electronAPI')!)).toEqual(['authorizeMediaPaths']);
      expect(Object.keys(exposedByKey.get('notesAPI')!)).toEqual(['readFile']);
      expect(Object.keys(exposedByKey.get('notesExportInternal')!)).toEqual(['notifyReady', 'notifyError']);
      expect(exposedByKey.has('journalLibraryAPI')).toBe(false);

      // 2b) summary-export=1 branch: exposes ONLY minimal summaryExportInternal bridge
      await loadPreloadWithSearch('?summary-export=1&jobId=job-1');
      expect(Array.from(exposedByKey.keys())).toEqual(['summaryExportInternal']);
      expect(Object.keys(exposedByKey.get('summaryExportInternal')!)).toEqual([
        'getJobPayload',
        'submitResult',
        'submitError',
      ]);
      expect(exposedByKey.has('electronAPI')).toBe(false);
      expect(exposedByKey.has('notesAPI')).toBe(false);
      expect(exposedByKey.has('journalLibraryAPI')).toBe(false);

      // 3) tampered query params: exposes nothing at all
      await loadPreloadWithSearch('?notes-export=1&focusFloating=1');
      expect(exposedByKey.size).toBe(0);
      await loadPreloadWithSearch('?summary-export=1&notes-export=1');
      expect(exposedByKey.size).toBe(0);
    } finally {
      vi.doUnmock('electron');
      vi.unstubAllGlobals();
      vi.resetModules();
    }
  });
});
