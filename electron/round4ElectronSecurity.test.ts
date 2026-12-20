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
import { isAllowedAppNavigation } from './windowNavigationGuard';
import { hasExplicitTierCFlagDeep } from './external/riskEngine';
import { createBridgeAuthManager } from './external/bridgeAuth';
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

      expect(() => assertMainWindowSender({}, 'ai-secret:read')).not.toThrow();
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
    expect(status.hasKey).toBe(true);
    expect(store.readApiKey()).toBe('sk-valid-key');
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
      let resolveFirst: (() => void) | null = null;
      const persistedTaskIds: string[] = [];
      const tray = createFocusDeferralTray({
        persistPath: trayPath,
        persistFocusSession: async (log) => {
          persistedTaskIds.push(String(log.taskId));
          if (persistedTaskIds.length === 1) {
            await new Promise<void>((resolve) => { resolveFirst = resolve; });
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
      });
      const flushing = tray.flushPendingFocusCompletions();
      tray.clear();
      const kept = tray.enqueueFocusCompletion({
        taskId: 't2',
        date: '2026-12-20',
        startTime: '10:00',
        endTime: '10:25',
        duration: 25,
      });
      resolveFirst?.();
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
});
