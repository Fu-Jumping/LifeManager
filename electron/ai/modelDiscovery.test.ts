// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { createProviderRegistry } from './providerRegistry';
import { discoverAIModels, setupAIModelDiscovery } from './modelDiscovery';
import {
  registerAuxiliaryWindowSender,
  registerMainWindowSender,
  resetIpcSenderRegistryForTests,
  setIpcSenderGuardBypassForTests,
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

const createJsonResponse = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json',
    },
  });

describe('AI model discovery', () => {
  it('discovers models for an OpenAI-compatible preset', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toBe('https://api.openai.com/v1/models');
      expect(init?.method).toBe('GET');
      expect(init?.headers).toMatchObject({
        Authorization: 'Bearer sk-openai',
      });

      return createJsonResponse(200, {
        data: [
          { id: 'gpt-4.1-mini' },
          { id: 'gpt-4.1' },
        ],
      });
    });

    const result = await discoverAIModels(
      {
        providerPreset: 'openai',
        baseUrl: ' https://api.openai.com/v1/ ',
      },
      {
        apiKey: 'sk-openai',
        secretVersion: 7,
        now: () => '2026-04-23T10:00:00.000Z',
        fetchImpl: fetchMock as typeof fetch,
        registry: createProviderRegistry({ fetchImpl: fetchMock as typeof fetch }),
      },
    );

    expect(result).toMatchObject({
      ok: true,
      providerPreset: 'openai',
      providerKind: 'openai-compatible',
      endpointTier: 'official',
      normalizedBaseUrl: 'https://api.openai.com/v1',
      secretVersion: 7,
      discoveredAt: '2026-04-23T10:00:00.000Z',
      message: '已发现 2 个可选模型',
      error: null,
      models: [
        { id: 'gpt-4.1-mini', label: 'gpt-4.1-mini' },
        { id: 'gpt-4.1', label: 'gpt-4.1' },
      ],
    });
  });

  it('excludes embedding and rerank models from discovery results', async () => {
    const fetchMock = vi.fn(async () => createJsonResponse(200, {
      data: [
        { id: 'Qwen/Qwen3-8B' },
        { id: 'BAAI/bge-m3' },
        { id: 'Pro/BAAI/bge-reranker-v2-m3' },
        { id: 'text-embedding-3-small' },
        { id: 'deepseek-ai/DeepSeek-V3' },
      ],
    }));

    const result = await discoverAIModels(
      {
        providerPreset: 'siliconflow',
        baseUrl: 'https://api.siliconflow.cn/v1',
      },
      {
        apiKey: 'sk-siliconflow',
        now: () => '2026-10-12T10:00:00.000Z',
        fetchImpl: fetchMock as typeof fetch,
        registry: createProviderRegistry({ fetchImpl: fetchMock as typeof fetch }),
      },
    );

    expect(result.ok).toBe(true);
    expect(result.models.map((model) => model.id)).toEqual([
      'Qwen/Qwen3-8B',
      'deepseek-ai/DeepSeek-V3',
    ]);
    expect(result.message).toBe('已发现 2 个可选模型');
  });

  it('reports an empty discovery when every returned model is embedding or rerank', async () => {
    const fetchMock = vi.fn(async () => createJsonResponse(200, {
      data: [
        { id: 'BAAI/bge-m3' },
        { id: 'BAAI/bge-reranker-v2-m3' },
      ],
    }));

    const result = await discoverAIModels(
      {
        providerPreset: 'siliconflow',
        baseUrl: 'https://api.siliconflow.cn/v1',
      },
      {
        apiKey: 'sk-siliconflow',
        now: () => '2026-10-12T10:05:00.000Z',
        fetchImpl: fetchMock as typeof fetch,
        registry: createProviderRegistry({ fetchImpl: fetchMock as typeof fetch }),
      },
    );

    expect(result).toMatchObject({
      ok: true,
      message: '未发现可选模型，可继续手动填写',
      models: [],
    });
  });

  it('returns a recoverable failure when the models endpoint is unavailable', async () => {
    const fetchMock = vi.fn(async () => createJsonResponse(404, {
      error: {
        message: 'Not Found',
      },
    }));

    const result = await discoverAIModels(
      {
        providerPreset: 'custom-openai-compatible',
        baseUrl: 'https://relay.example.com/v1',
      },
      {
        apiKey: 'sk-relay',
        now: () => '2026-04-23T10:05:00.000Z',
        fetchImpl: fetchMock as typeof fetch,
        registry: createProviderRegistry({ fetchImpl: fetchMock as typeof fetch }),
      },
    );

    expect(result).toMatchObject({
      ok: false,
      providerPreset: 'custom-openai-compatible',
      endpointTier: 'gateway',
      normalizedBaseUrl: 'https://relay.example.com/v1',
      message: '模型探测失败',
      error: {
        code: 'not-found',
        message: 'Not Found',
      },
      models: [],
    });
    expect(result.warnings).toContain('当前 Base URL 呈现网关/中转特征，已按网关渠道处理。');
    expect(result.warnings).toContain('当前 provider 属于网关/中转渠道，本次结果只代表这条网关 endpoint 的当前能力。');
  });

  it('treats a malformed successful models payload as a discovery failure', async () => {
    const fetchMock = vi.fn(async () => createJsonResponse(200, {
      models: [
        { id: 'not-openai-shape' },
      ],
    }));

    const result = await discoverAIModels(
      {
        providerPreset: 'openai',
        baseUrl: 'https://api.openai.com/v1',
      },
      {
        apiKey: 'sk-openai',
        secretVersion: 7,
        now: () => '2026-04-23T10:10:00.000Z',
        fetchImpl: fetchMock as typeof fetch,
        registry: createProviderRegistry({ fetchImpl: fetchMock as typeof fetch }),
      },
    );

    expect(result).toMatchObject({
      ok: false,
      providerPreset: 'openai',
      normalizedBaseUrl: 'https://api.openai.com/v1',
      message: '模型探测失败',
      error: {
        code: 'bad-response',
        message: '模型列表响应格式无效',
      },
      models: [],
    });
  });

  it('treats a successful payload without valid model ids as a discovery failure', async () => {
    const fetchMock = vi.fn(async () => createJsonResponse(200, {
      data: [{ foo: 'bar' }],
    }));

    const result = await discoverAIModels(
      {
        providerPreset: 'openai',
        baseUrl: 'https://api.openai.com/v1',
      },
      {
        apiKey: 'sk-openai',
        secretVersion: 7,
        now: () => '2026-04-23T10:15:00.000Z',
        fetchImpl: fetchMock as typeof fetch,
        registry: createProviderRegistry({ fetchImpl: fetchMock as typeof fetch }),
      },
    );

    expect(result).toMatchObject({
      ok: false,
      providerPreset: 'openai',
      normalizedBaseUrl: 'https://api.openai.com/v1',
      error: {
        code: 'bad-response',
      },
      models: [],
    });
  });

  it('AI-003: enforces assertMainWindowSender and input validation on ai:list-models', async () => {
    resetIpcSenderRegistryForTests();
    ipcHandlersMock.clear();
    setupAIModelDiscovery();
    const handler = ipcHandlersMock.get('ai:list-models');
    expect(handler).toBeDefined();

    const mainSender = { getURL: () => 'http://localhost:5173/', isDestroyed: () => false };
    const auxSender = { getURL: () => 'http://localhost:5173/?focusFloating=1', isDestroyed: () => false };
    registerMainWindowSender(mainSender);
    registerAuxiliaryWindowSender(auxSender, 'focus-floating');

    await expect(handler!({ sender: null, senderFrame: null }, { providerPreset: 'openai' })).rejects.toThrow('未授权');
    await expect(handler!({ sender: auxSender, senderFrame: { parent: null } }, { providerPreset: 'openai' })).rejects.toThrow('未授权');
    await expect(handler!({ sender: mainSender, senderFrame: { parent: {} } }, { providerPreset: 'openai' })).rejects.toThrow('子框架');
    setIpcSenderGuardBypassForTests(true);
    await expect(handler!({ sender: null }, { providerPreset: '' })).resolves.toMatchObject({
      ok: false,
      error: {
        code: 'bad-request',
        message: '模型探测参数无效',
      },
    });
    resetIpcSenderRegistryForTests();
  });

  it('AI-149 & AI-186: distinguishes missing vs unsafe baseUrl, supports AbortSignal, and surfaces ByteString errors', async () => {
    const emptyRes = await discoverAIModels(
      { providerPreset: 'openai', baseUrl: '  ' },
      { apiKey: 'sk-ok', fetchImpl: vi.fn() as typeof fetch },
    );
    expect(emptyRes.error?.code).toBe('missing-base-url');

    const unsafeRes = await discoverAIModels(
      { providerPreset: 'custom-openai-compatible', baseUrl: 'http://169.254.169.254/v1' },
      { apiKey: 'sk-ok', fetchImpl: vi.fn() as typeof fetch },
    );
    expect(unsafeRes.error?.code).toBe('bad-request');

    const controller = new AbortController();
    controller.abort();
    const cancelledRes = await discoverAIModels(
      { providerPreset: 'openai', baseUrl: 'https://api.openai.com/v1' },
      { apiKey: 'sk-ok', signal: controller.signal, fetchImpl: vi.fn() as typeof fetch },
    );
    expect(cancelledRes.ok).toBe(false);
    expect(cancelledRes.error?.message).toContain('已取消');

    const byteStrRes = await discoverAIModels(
      { providerPreset: 'openai', baseUrl: 'https://api.openai.com/v1' },
      {
        apiKey: 'sk-中文',
        fetchImpl: vi.fn(async () => {
          throw new TypeError('Cannot convert argument to a ByteString');
        }) as typeof fetch,
      },
    );
    expect(byteStrRes.error?.code).toBe('bad-request');
    expect(byteStrRes.error?.message).toContain('非英文');
  });
});
