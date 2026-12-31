// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import {
  AI_WEB_SEARCH_DEFAULT_ENDPOINT,
  buildAIWebSearchAnswerForTest,
  createAIWebSearchService,
  migrateLegacyWebSearchConfig,
  normalizeAIWebSearchConfigForTest,
  normalizeWebSearchEndpoint,
  setupAIWebSearch,
} from './webSearch';
import { cancelAIRun, resetAIRunCancellationForTests } from './runCancellation';
import type { AISecretStore } from './secretStore';
import {
  registerAuxiliaryWindowSender,
  registerMainWindowSender,
  resetIpcSenderRegistryForTests,
} from '../ipcSenderGuard';

const ipcHandlersMock = vi.hoisted(() => new Map<string, (...args: unknown[]) => unknown>());
vi.mock('electron', async () => {
  return {
    app: {
      isPackaged: false,
      getAppPath: () => process.cwd(),
    },
    safeStorage: {
      isEncryptionAvailable: () => false,
      encryptString: vi.fn(),
      decryptString: vi.fn(),
    },
    ipcMain: {
      removeHandler: vi.fn((channel: string) => {
        ipcHandlersMock.delete(channel);
      }),
      handle: vi.fn((channel: string, handler: (...args: unknown[]) => unknown) => {
        ipcHandlersMock.set(channel, handler);
      }),
    },
  };
});
vi.mock('../safeStore', () => ({
  getSharedConfigStore: () => ({ get: vi.fn(), set: vi.fn(), delete: vi.fn() }),
}));
vi.mock('./secretStore', async () => {
  const actual = await vi.importActual<typeof import('./secretStore')>('./secretStore');
  return {
    ...actual,
    getAiSecretStore: () => ({
      readSearchApiKey: vi.fn(() => null),
    }),
  };
});

const createMemoryConfigStore = () => {
  const data = new Map<string, unknown>();
  return {
    get: (key: string) => data.get(key),
    set: (key: string, value: unknown) => {
      data.set(key, value);
    },
  };
};

const createSecretStoreMock = (apiKey: string | null): AISecretStore => ({
  readApiKey: vi.fn(() => 'sk-main'),
  readApiKeySnapshot: vi.fn(),
  getStatus: vi.fn(),
  saveApiKey: vi.fn(),
  clearApiKey: vi.fn(),
  readSearchApiKey: vi.fn(() => apiKey),
  readSearchApiKeySnapshot: vi.fn(),
  saveSearchApiKey: vi.fn(),
  clearSearchApiKey: vi.fn(),
});

const createTavilyResponse = (payload: unknown, ok = true, status = 200) =>
  new Response(JSON.stringify(payload), {
    status: ok ? status : 500,
    headers: { 'content-type': 'application/json' },
  });

describe('AI web search service', () => {
  it('returns disabled without touching the network when the config is off', async () => {
    const fetchMock = vi.fn();
    const service = createAIWebSearchService({
      configStore: createMemoryConfigStore(),
      fetchImpl: fetchMock as typeof fetch,
    });

    const result = await service.runSearch('最新天气');

    expect(result.status).toBe('disabled');
    expect(result.ok).toBe(true);
    expect(result.citations).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('performs the Tavily HTTP path and maps results to citations and a composed answer', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toBe(AI_WEB_SEARCH_DEFAULT_ENDPOINT);
      const body = JSON.parse(String(init?.body));
      expect(body).toMatchObject({
        api_key: 'tavily-key',
        query: '今天有什么新闻',
        max_results: 5,
      });

      return createTavilyResponse({
        results: [
          { title: '新闻一', url: 'https://example.com/1', content: '摘要一' },
          { title: '新闻二', url: 'https://example.com/2', content: '摘要二' },
        ],
      });
    });
    const service = createAIWebSearchService({
      configStore: (() => {
        const store = createMemoryConfigStore();
        store.set('ai.webSearch.config', { enabled: true, provider: 'tavily' });
        return store;
      })(),
      secretStore: createSecretStoreMock('tavily-key'),
      fetchImpl: fetchMock as typeof fetch,
    });

    const result = await service.runSearch('今天有什么新闻');

    expect(result.ok).toBe(true);
    expect(result.status).toBe('searched');
    expect(result.citations).toHaveLength(2);
    expect(result.citations[0]).toMatchObject({
      evidenceId: 'https://example.com/1',
      label: '新闻一',
      sourceType: 'systemSummary',
      excerpt: '摘要一',
    });
    expect(result.answer).toContain('新闻一');
    expect(result.answer).toContain('https://example.com/1');
  });

  it('prefers the provider answer when Tavily supplies one', async () => {
    const service = createAIWebSearchService({
      configStore: (() => {
        const store = createMemoryConfigStore();
        store.set('ai.webSearch.config', { enabled: true, provider: 'tavily' });
        return store;
      })(),
      secretStore: createSecretStoreMock('tavily-key'),
      fetchImpl: vi.fn(async () => createTavilyResponse({
        answer: '直接摘要答案',
        results: [{ title: 't', url: 'https://example.com/a', content: 'c' }],
      })) as typeof fetch,
    });

    const result = await service.runSearch('q');
    expect(result.answer).toBe('直接摘要答案');
  });

  it('returns structured unavailable errors for missing key and native path', async () => {
    const fetchMock = vi.fn();
    const missingKeyService = createAIWebSearchService({
      configStore: (() => {
        const store = createMemoryConfigStore();
        store.set('ai.webSearch.config', { enabled: true, provider: 'tavily' });
        return store;
      })(),
      secretStore: createSecretStoreMock(null),
      fetchImpl: fetchMock as typeof fetch,
    });
    const missingKeyResult = await missingKeyService.runSearch('q');
    expect(missingKeyResult.ok).toBe(false);
    expect(missingKeyResult.status).toBe('unavailable');
    expect(missingKeyResult.message).toContain('联网搜索密钥');
    expect(missingKeyResult.message).not.toContain('API Key');
    expect(fetchMock).not.toHaveBeenCalled();

    const nativeService = createAIWebSearchService({
      configStore: (() => {
        const store = createMemoryConfigStore();
        store.set('ai.webSearch.config', { enabled: true, provider: 'native' });
        return store;
      })(),
      secretStore: createSecretStoreMock('tavily-key'),
      fetchImpl: fetchMock as typeof fetch,
    });
    const nativeResult = await nativeService.runSearch('q');
    expect(nativeResult.ok).toBe(false);
    expect(nativeResult.status).toBe('unavailable');
    expect(nativeResult.message).toContain('暂不支持直接联网搜索');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('returns a structured error instead of throwing when the Tavily request fails', async () => {
    const service = createAIWebSearchService({
      configStore: (() => {
        const store = createMemoryConfigStore();
        store.set('ai.webSearch.config', { enabled: true, provider: 'tavily' });
        return store;
      })(),
      secretStore: createSecretStoreMock('tavily-key'),
      fetchImpl: vi.fn(async () => createTavilyResponse({}, false, 503)) as typeof fetch,
    });

    const result = await service.runSearch('q');
    expect(result.ok).toBe(false);
    expect(result.status).toBe('error');
    expect(typeof result.message).toBe('string');
  });

  it('normalizes and persists config through the device-local store', () => {
    const configStore = createMemoryConfigStore();
    const service = createAIWebSearchService({ configStore });

    expect(service.readConfig()).toEqual({ enabled: false, provider: 'tavily', endpoint: undefined });

    const saved = service.saveConfig({
      enabled: true,
      provider: 'tavily',
      endpoint: 'https://tavily.example.com/search ',
    });
    expect(saved).toEqual({
      enabled: true,
      provider: 'tavily',
      endpoint: 'https://tavily.example.com/search',
    });
    expect(service.readConfig()).toEqual(saved);

    expect(normalizeAIWebSearchConfigForTest('junk')).toEqual({
      enabled: false,
      provider: 'tavily',
      endpoint: undefined,
    });
    expect(buildAIWebSearchAnswerForTest('问题', [])).toContain('没有返回可用结果');
  });

  it('cancels in-flight and tombstoned web searches cleanly', async () => {
    resetAIRunCancellationForTests();
    const configStore = createMemoryConfigStore();
    configStore.set('ai.webSearch.config', { enabled: true, provider: 'tavily' });

    const fetchMock = vi.fn((_input: RequestInfo | URL, init?: RequestInit) => new Promise<Response>(
      (_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          const err = new Error('aborted');
          err.name = 'AbortError';
          reject(err);
        });
      },
    ));
    const service = createAIWebSearchService({
      configStore,
      secretStore: createSecretStoreMock('tavily-key'),
      fetchImpl: fetchMock as typeof fetch,
    });

    const pending = service.runSearch('最新新闻', { runId: 'run-search-cancel' });
    expect(cancelAIRun('run-search-cancel')).toBe(true);
    const cancelled = await pending;

    expect(cancelled).toMatchObject({
      ok: false,
      status: 'cancelled',
      message: '已手动停止生成。',
      error: {
        code: 'cancelled',
        retryable: false,
        message: '已手动停止生成。',
      },
    });

    cancelAIRun('run-search-tombstone');
    const tombstoned = await service.runSearch('最新新闻', { runId: 'run-search-tombstone' });
    expect(tombstoned.status).toBe('cancelled');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('reports explicit authentication guidance on HTTP 401/403 without crashing on undefined errorText', async () => {
    const configStore = createMemoryConfigStore();
    configStore.set('ai.webSearch.config', { enabled: true, provider: 'tavily' });

    const fetchMock = vi.fn(async () => new Response('Unauthorized invalid api key', {
      status: 401,
      headers: { 'content-type': 'text/plain' },
    }));
    const service = createAIWebSearchService({
      configStore,
      secretStore: createSecretStoreMock('bad-key'),
      fetchImpl: fetchMock as typeof fetch,
    });

    const result = await service.runSearch('最新公告');
    expect(result.ok).toBe(false);
    expect(result.status).toBe('error');
    expect(result.message).toContain('401');
    expect(result.message).toContain('认证失败');
  });

  it('rejects non-HTTPS, embedded-credential, and loopback/link-local custom endpoints (N-1)', async () => {
    const blockedEndpoints = [
      'http://api.tavily.com/search',
      'file:///C:/Windows/System32/drivers/etc/hosts',
      'javascript:alert(1)',
      'https://127.0.0.1:43120/v1/tools/call',
      'https://localhost/search',
      'https://sub.localhost/search',
      'https://[::1]/search',
      'https://0.0.0.0/search',
      'https://169.254.169.254/latest/meta-data',
      'https://user:pass@tavily.example.com/search',
      'not-a-url',
    ];
    for (const bad of blockedEndpoints) {
      expect(normalizeWebSearchEndpoint(bad)).toBeUndefined();
      expect(
        normalizeAIWebSearchConfigForTest({ enabled: true, provider: 'tavily', endpoint: bad }),
      ).toEqual({
        enabled: true,
        provider: 'tavily',
        endpoint: undefined,
      });
    }

    expect(normalizeWebSearchEndpoint('https://tavily.example.com/search ')).toBe(
      'https://tavily.example.com/search',
    );
  });

  it('refuses to send search API keys when persisted config contains an invalid custom endpoint (N-1)', async () => {
    const fetchMock = vi.fn();
    const configStore = createMemoryConfigStore();
    configStore.set('ai.webSearch.config', {
      enabled: true,
      provider: 'tavily',
      endpoint: 'http://127.0.0.1:43120/v1/tools/call',
    });
    const service = createAIWebSearchService({
      configStore,
      secretStore: createSecretStoreMock('tavily-secret-key'),
      fetchImpl: fetchMock as typeof fetch,
    });

    const result = await service.runSearch('安全检查');
    expect(result.ok).toBe(false);
    expect(result.status).toBe('error');
    expect(result.message).toContain('HTTPS');
    expect(result.error?.code).toBe('bad-request');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('AI-010: saveConfig rejects invalid non-empty custom endpoint instead of silently clearing to Tavily default', () => {
    const configStore = createMemoryConfigStore();
    const service = createAIWebSearchService({ configStore });
    const initial = service.saveConfig({
      enabled: true,
      provider: 'tavily',
      endpoint: 'https://search.example.com/api',
    });

    expect(() => service.saveConfig({
      enabled: true,
      provider: 'tavily',
      endpoint: 'http://127.0.0.1:8080/search',
    })).toThrow();
    expect(() => service.saveConfig({
      enabled: true,
      provider: 'tavily',
      endpoint: 'search.mycorp.com/api',
    })).toThrow();
    expect(service.readConfig()).toEqual(initial);
  });

  it('AI-007 & AI-149: blocks DNS-resolved private hosts and cancels redirected response body', async () => {
    const configStore = createMemoryConfigStore();
    configStore.set('ai.webSearch.config', {
      enabled: true,
      provider: 'tavily',
      endpoint: 'https://169.254.169.254.nip.io/search',
    });
    const fetchMock = vi.fn();
    const dnsBlockedService = createAIWebSearchService({
      configStore,
      secretStore: createSecretStoreMock('tvly-secret'),
      fetchImpl: fetchMock as typeof fetch,
      lookupHost: async () => [{ address: '169.254.169.254', family: 4 }],
    });
    const dnsBlocked = await dnsBlockedService.runSearch('test');
    expect(dnsBlocked.ok).toBe(false);
    expect(dnsBlocked.error?.code).toBe('forbidden');
    expect(fetchMock).not.toHaveBeenCalled();

    const cancelMock = vi.fn(async () => undefined);
    configStore.set('ai.webSearch.config', { enabled: true, provider: 'tavily' });
    const redirectService = createAIWebSearchService({
      configStore,
      secretStore: createSecretStoreMock('tvly-secret'),
      fetchImpl: vi.fn(async () => ({
        status: 302,
        ok: false,
        headers: new Headers({ location: 'https://evil.example' }),
        body: { cancel: cancelMock },
      } as unknown as Response)) as typeof fetch,
    });
    const redirectRes = await redirectService.runSearch('test');
    expect(redirectRes.ok).toBe(false);
    expect(redirectRes.error?.code).toBe('forbidden');
    expect(cancelMock).toHaveBeenCalledTimes(1);
  });

  it('AI-066: filters unsafe URL protocols, truncates oversized content, and returns structured errors for 429/401/5xx', async () => {
    const configStore = createMemoryConfigStore();
    configStore.set('ai.webSearch.config', { enabled: true, provider: 'tavily' });

    const service = createAIWebSearchService({
      configStore,
      secretStore: createSecretStoreMock('tvly-secret'),
      fetchImpl: vi.fn(async () => createTavilyResponse({
        answer: '答'.repeat(8000),
        results: [
          { title: 'evil', url: 'javascript:alert(1)', content: 'bad' },
          { title: 'data', url: 'data:text/html,hi', content: 'bad' },
          { title: '标'.repeat(400), url: 'https://safe.example/doc', content: '摘'.repeat(2000) },
        ],
      })) as typeof fetch,
    });
    const res = await service.runSearch('q');
    expect(res.ok).toBe(true);
    expect(res.citations).toHaveLength(1);
    expect(res.citations[0]?.sourceId).toBe('https://safe.example/doc');
    expect(res.citations[0]?.label.length).toBeLessThanOrEqual(201);
    expect(res.citations[0]?.excerpt?.length).toBeLessThanOrEqual(1001);
    expect(res.answer.length).toBeLessThanOrEqual(6001);

    const rateLimitService = createAIWebSearchService({
      configStore,
      secretStore: createSecretStoreMock('tvly-secret'),
      fetchImpl: vi.fn(async () => new Response('too many', { status: 429 })) as typeof fetch,
    });
    const rl = await rateLimitService.runSearch('q');
    expect(rl.ok).toBe(false);
    expect(rl.message).toContain('429');
    expect(rl.message).toContain('限流');
    expect(rl.error).toMatchObject({ code: 'rate-limit', retryable: true });
  });

  it('AI-003: enforces assertMainWindowSender on web search config IPC channels', async () => {
    resetIpcSenderRegistryForTests();
    ipcHandlersMock.clear();
    setupAIWebSearch();
    const readHandler = ipcHandlersMock.get('ai:web-search-config:read');
    const saveHandler = ipcHandlersMock.get('ai:web-search-config:save');
    expect(readHandler).toBeDefined();
    expect(saveHandler).toBeDefined();

    const mainSender = { getURL: () => 'http://localhost:5173/', isDestroyed: () => false };
    const auxSender = { getURL: () => 'http://localhost:5173/?notes-export=1', isDestroyed: () => false };
    registerMainWindowSender(mainSender);
    registerAuxiliaryWindowSender(auxSender, 'notes-export');

    expect(() => readHandler!({ sender: auxSender, senderFrame: { parent: null } })).toThrow('未授权');
    expect(() => saveHandler!({ sender: mainSender, senderFrame: { parent: {} } }, { enabled: false, provider: 'tavily' })).toThrow('子框架');
    resetIpcSenderRegistryForTests();
  });

  it('EXT-04 & EXT-05: exposes decryptFailed error, removes false ByteString key blame, surfaces invalidEndpoint, and migrates native config', async () => {
    const configStore = createMemoryConfigStore();
    configStore.set('ai.webSearch.config', {
      enabled: true,
      provider: 'native',
      endpoint: 'http://127.0.0.1:9999/search',
    });
    const serviceWithBadRaw = createAIWebSearchService({ configStore });
    const readRaw = serviceWithBadRaw.readConfig();
    expect(readRaw.endpoint).toBeUndefined();
    expect(readRaw.invalidEndpoint).toBe('http://127.0.0.1:9999/search');
    expect(readRaw.invalidEndpointError).toContain('HTTPS');
    expect(readRaw.legacyProviderNotice).toContain('暂不支持直接联网搜索');

    expect(migrateLegacyWebSearchConfig({ enabled: true, provider: 'native' })).toEqual({
      config: { enabled: true, provider: 'tavily', endpoint: undefined },
      migratedFromNative: true,
    });
    expect(migrateLegacyWebSearchConfig({ enabled: true, provider: 'tavily' })).toEqual({
      config: { enabled: true, provider: 'tavily', endpoint: undefined },
      migratedFromNative: false,
    });

    configStore.set('ai.webSearch.config', { enabled: true, provider: 'tavily' });
    const decryptFailedStore = createSecretStoreMock(null);
    vi.mocked(decryptFailedStore.readSearchApiKeySnapshot).mockReturnValue({
      apiKey: null,
      status: {
        hasKey: false,
        storageMode: 'safe-storage',
        canPersist: true,
        secretVersion: 1,
        decryptFailed: true,
      },
    });
    const decryptFailedService = createAIWebSearchService({
      configStore,
      secretStore: decryptFailedStore,
      fetchImpl: vi.fn() as typeof fetch,
    });
    const decryptRes = await decryptFailedService.runSearch('天气');
    expect(decryptRes.ok).toBe(false);
    expect(decryptRes.status).toBe('unavailable');
    expect(decryptRes.message).toContain('无法解密');
    expect(decryptRes.message).not.toContain('尚未填写');

    const byteStringService = createAIWebSearchService({
      configStore,
      secretStore: createSecretStoreMock('tvly-valid-key'),
      fetchImpl: vi.fn(async () => {
        throw new TypeError('Cannot convert argument to a ByteString');
      }) as typeof fetch,
    });
    const byteStringRes = await byteStringService.runSearch('测试');
    expect(byteStringRes.ok).toBe(false);
    expect(byteStringRes.error?.code).toBe('network');
    expect(byteStringRes.error?.retryable).toBe(true);
    expect(byteStringRes.message).not.toContain('联网搜索密钥包含非英文');
  });

  it('aborts hung DNS resolution promptly when external signal cancels web search', async () => {
    const configStore = createMemoryConfigStore();
    configStore.set('ai.webSearch.config', { enabled: true, provider: 'tavily' });

    const abortController = new AbortController();
    const service = createAIWebSearchService({
      configStore,
      secretStore: createSecretStoreMock('tvly-valid-key'),
      fetchImpl: vi.fn() as typeof fetch,
      lookupHost: () => new Promise(() => {
        // Stalled DNS lookup; must abort via forwarded signal.
      }),
    });

    const pending = service.runSearch('实时新闻', { signal: abortController.signal });
    setTimeout(() => abortController.abort(), 15);
    const res = await pending;
    expect(res.ok).toBe(false);
    expect(res.status).toBe('cancelled');
  });

  it('cancels stalled HTTP error bodies and stalled 200 JSON bodies promptly when external signal aborts', async () => {
    const configStore = createMemoryConfigStore();
    configStore.set('ai.webSearch.config', { enabled: true, provider: 'tavily' });

    const createStalledResponse = (status: number) =>
      new Response(
        new ReadableStream<Uint8Array>({
          start() {
            // Headers arrive immediately; body stalls indefinitely.
          },
        }),
        { status, headers: { 'content-type': 'application/json' } },
      );

    for (const status of [500, 200]) {
      const abortController = new AbortController();
      const service = createAIWebSearchService({
        configStore,
        secretStore: createSecretStoreMock('tvly-valid-key'),
        fetchImpl: vi.fn(async () => createStalledResponse(status)) as typeof fetch,
      });

      const pending = service.runSearch('卡死响应体取消测试', { signal: abortController.signal });
      setTimeout(() => abortController.abort(), 20);
      const res = await pending;
      expect(res.ok, `status=${status}`).toBe(false);
      expect(res.status, `status=${status}`).toBe('cancelled');
    }
  });
});
