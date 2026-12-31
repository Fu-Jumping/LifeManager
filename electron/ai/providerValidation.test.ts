// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { createProviderRegistry, ProviderRunCancelledError } from './providerRegistry';
import {
  isCloudMetadataOrLinkLocalHost,
  isPrivateOrRestrictedHost,
  resolveAndAssertSafeUrl,
  validateAiProviderBaseUrl,
} from './networkSafety';
import {
  setupAIProviderValidation,
  validateAIConnection,
} from './providerValidation';
import {
  markModelNativeToolUnsupported,
  isModelNativeToolUnsupported,
  resetAgentModelCapabilityCacheForTests,
} from '../../src/shared/ai/agentModelCapabilities';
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

describe('AI provider validation', () => {
  it('validates an OpenAI-compatible preset through the Responses API', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toBe('https://api.openai.com/v1/responses');
      expect(init?.method).toBe('POST');
      expect(init?.headers).toMatchObject({
        Authorization: 'Bearer sk-openai',
      });

      const body = JSON.parse(String(init?.body));

      if (body.input === 'ping') {
        return createJsonResponse(200, {
          id: 'resp_1',
          output: [],
        });
      }

      if (body.tool_choice) {
        return createJsonResponse(200, {
          id: 'resp_tool_probe',
          output: [
            {
              type: 'function_call',
              call_id: 'call_validation_probe',
              name: 'validation_probe_tool',
              arguments: '{"ok":true}',
            },
          ],
        });
      }

      if (body.stream === true) {
        return createJsonResponse(200, {
          id: 'resp_stream_probe',
          output_text: '{"mode":"streaming-ok"}',
        });
      }

      const userPrompt = body.input?.[1]?.content?.[0]?.text;
      if (typeof userPrompt === 'string' && userPrompt.includes('简体中文')) {
        return createJsonResponse(200, {
          id: 'resp_zh_probe',
          output_text: '{"text":"中文稳定"}',
        });
      }

      return createJsonResponse(200, {
        id: 'resp_probe',
        output_text: '{"ok":true}',
      });
    });

    const result = await validateAIConnection(
      {
        providerPreset: 'openai',
        baseUrl: ' https://api.openai.com/v1/ ',
        model: ' gpt-4.1-mini ',
      },
      {
        apiKey: 'sk-openai',
        secretVersion: 3,
        now: () => '2026-04-17T10:00:00.000Z',
        fetchImpl: fetchMock as typeof fetch,
        registry: createProviderRegistry({ fetchImpl: fetchMock as typeof fetch }),
      },
    );

    expect(result).toMatchObject({
      ok: true,
      providerPreset: 'openai',
      providerKind: 'openai-compatible',
      normalizedBaseUrl: 'https://api.openai.com/v1',
      normalizedModel: 'gpt-4.1-mini',
      secretVersion: 3,
      surface: 'responses',
      readiness: 'green',
      message: '连接成功',
      error: null,
      endpointTier: 'official',
    });
    expect(fetchMock).toHaveBeenCalledTimes(5);
    expect(result.warnings).toEqual([]);
    expect(result.capabilityChecks?.structuredOutputs).toMatchObject({
      available: true,
      level: 'verified',
    });
    expect(result.capabilityChecks?.toolCalling).toMatchObject({
      available: true,
      level: 'verified',
    });
    expect(result.capabilityChecks?.streaming).toMatchObject({
      available: true,
      level: 'verified',
    });
    expect(result.capabilityChecks?.chineseStable).toMatchObject({
      available: true,
      level: 'verified',
    });
  });

  it('falls back to chat completions for custom OpenAI-compatible endpoints when Responses is unavailable', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const body = JSON.parse(String(init?.body));

      if (url.endsWith('/responses')) {
        return createJsonResponse(404, {
          error: {
            message: 'Not Found',
          },
        });
      }

      expect(url).toBe('https://relay.example.com/v1/chat/completions');
      if (Array.isArray(body.messages) && body.messages.length === 1) {
        return createJsonResponse(200, {
          id: 'chatcmpl_1',
          choices: [],
        });
      }

      return createJsonResponse(200, {
        id: 'chatcmpl_probe',
        choices: [
          {
            index: 0,
            message: {
              role: 'assistant',
              content: '{"ok":true}',
            },
          },
        ],
      });
    });

    const result = await validateAIConnection(
      {
        providerPreset: 'custom-openai-compatible',
        baseUrl: 'https://relay.example.com/v1/',
        model: 'relay-model',
      },
      {
        apiKey: 'sk-relay',
        now: () => '2026-04-17T10:05:00.000Z',
        fetchImpl: fetchMock as typeof fetch,
        registry: createProviderRegistry({ fetchImpl: fetchMock as typeof fetch }),
      },
    );

    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(result).toMatchObject({
      ok: true,
      providerPreset: 'custom-openai-compatible',
      surface: 'chat-completions',
      readiness: 'yellow',
      message: '连接成功，但当前 endpoint 使用兼容回退链路',
      error: null,
      endpointTier: 'gateway',
    });
    expect(result.capabilities).toMatchObject({
      structuredOutputs: false,
      toolCalling: false,
      streaming: false,
      multiTurn: false,
      chineseStable: false,
    });
    expect(result.warnings).toContain('当前使用兼容回退链路，严格结构化输出和工具调用按受限处理。');
    expect(result.warnings).toContain('当前 Base URL 呈现网关/中转特征，已按网关渠道处理。');
    expect(result.warnings).toContain('当前 provider 属于网关/中转渠道，本次结果只代表这条网关 endpoint 的当前能力。');
    expect(result.warnings).toContain('当前属于网关/兼容渠道，只有已验证的能力建议直接依赖，其余能力按受限处理。');
  });

  it('fails validation when the minimal structured parse probe cannot run', async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body));

      if (body.input === 'ping') {
        return createJsonResponse(200, {
          id: 'resp_ping',
          output: [],
        });
      }

      return createJsonResponse(400, {
        error: {
          message: 'Structured outputs are not supported by this model',
        },
      });
    });

    const result = await validateAIConnection(
      {
        providerPreset: 'openai',
        baseUrl: 'https://api.openai.com/v1',
        model: 'gpt-4.1-mini',
      },
      {
        apiKey: 'sk-openai',
        now: () => '2026-04-17T10:20:00.000Z',
        fetchImpl: fetchMock as typeof fetch,
        registry: createProviderRegistry({ fetchImpl: fetchMock as typeof fetch }),
      },
    );

    expect(result.ok).toBe(false);
    expect(result.message).toBe('结构化解析探测失败');
    expect(result.error).toMatchObject({
      code: 'bad-request',
      retryable: false,
      message: 'Structured outputs are not supported by this model',
    });
  });

  it('downgrades official presets to gateway tier when the base URL points to a relay-style endpoint', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toBe('https://relay.example.com/v1/responses');

      const body = JSON.parse(String(init?.body));
      if (body.input === 'ping') {
        return createJsonResponse(200, {
          id: 'resp_relay_ping',
          output: [],
        });
      }

      return createJsonResponse(200, {
        id: 'resp_relay_probe',
        output_text: '{"ok":true}',
      });
    });

    const result = await validateAIConnection(
      {
        providerPreset: 'openai',
        baseUrl: 'https://relay.example.com/v1',
        model: 'relay-model',
      },
      {
        apiKey: 'sk-relay',
        now: () => '2026-04-18T12:00:00.000Z',
        fetchImpl: fetchMock as typeof fetch,
        registry: createProviderRegistry({ fetchImpl: fetchMock as typeof fetch }),
      },
    );

    expect(result).toMatchObject({
      ok: true,
      providerPreset: 'openai',
      endpointTier: 'gateway',
      normalizedBaseUrl: 'https://relay.example.com/v1',
      normalizedModel: 'relay-model',
      readiness: 'yellow',
      error: null,
    });
    expect(result.capabilities).toMatchObject({
      structuredOutputs: true,
      toolCalling: false,
      streaming: false,
      multiTurn: false,
      chineseStable: false,
    });
    expect(result.warnings).toContain('当前 Base URL 不属于所选 provider 的官方 endpoint，已按网关/兼容渠道处理。');
    expect(result.warnings).toContain('当前 provider 属于网关/中转渠道，本次结果只代表这条网关 endpoint 的当前能力。');
    expect(result.warnings).toContain('当前属于网关/兼容渠道，只有已验证的能力建议直接依赖，其余能力按受限处理。');
  });

  it('validates Azure OpenAI with api-key authentication', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toBe('https://example-resource.openai.azure.com/openai/v1/responses');
      expect(init?.headers).toMatchObject({
        'api-key': 'azure-secret',
      });

      const body = JSON.parse(String(init?.body));

      if (body.input === 'ping') {
        return createJsonResponse(200, {
          id: 'resp_azure',
          output: [],
        });
      }

      if (body.tool_choice) {
        return createJsonResponse(200, {
          id: 'resp_azure_tool_probe',
          output: [
            {
              type: 'function_call',
              call_id: 'call_validation_probe',
              name: 'validation_probe_tool',
              arguments: '{"ok":true}',
            },
          ],
        });
      }

      if (body.stream === true) {
        return createJsonResponse(200, {
          id: 'resp_azure_stream_probe',
          output_text: '{"mode":"streaming-ok"}',
        });
      }

      const userPrompt = body.input?.[1]?.content?.[0]?.text;
      if (typeof userPrompt === 'string' && userPrompt.includes('简体中文')) {
        return createJsonResponse(200, {
          id: 'resp_azure_chinese_probe',
          output_text: '{"text":"中文稳定"}',
        });
      }

      return createJsonResponse(200, {
        id: 'resp_azure_probe',
        output_text: '{"ok":true}',
      });
    });

    const result = await validateAIConnection(
      {
        providerPreset: 'azure-openai',
        baseUrl: 'https://example-resource.openai.azure.com/openai/v1/',
        model: 'my-deployment',
      },
      {
        apiKey: 'azure-secret',
        now: () => '2026-04-17T10:10:00.000Z',
        fetchImpl: fetchMock as typeof fetch,
        registry: createProviderRegistry({ fetchImpl: fetchMock as typeof fetch }),
      },
    );

    expect(result).toMatchObject({
      ok: true,
      providerPreset: 'azure-openai',
      providerKind: 'azure-openai',
      surface: 'responses',
      message: '连接成功',
      error: null,
    });
  });

  it('keeps official chat-completions providers green when their primary surface is chat completions', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toBe('https://api.deepseek.com/chat/completions');
      const body = JSON.parse(String(init?.body));

      if (Array.isArray(body.messages) && body.messages.length === 1 && !body.tools) {
        return createJsonResponse(200, {
          id: 'chatcmpl_deepseek_ping',
          choices: [],
        });
      }

      if (Array.isArray(body.tools) && body.tools.length > 0) {
        return createJsonResponse(200, {
          id: 'chatcmpl_deepseek_tool_probe',
          choices: [
            {
              index: 0,
              message: {
                role: 'assistant',
                tool_calls: [
                  {
                    id: 'call_validation_probe',
                    type: 'function',
                    function: {
                      name: 'validation_probe_tool',
                      arguments: '{"ok":true}',
                    },
                  },
                ],
              },
            },
          ],
        });
      }

      if (body.stream === true) {
        return createJsonResponse(200, {
          id: 'chatcmpl_deepseek_stream_probe',
          choices: [
            {
              index: 0,
              message: {
                role: 'assistant',
                content: '{"mode":"streaming-ok"}',
              },
            },
          ],
        });
      }

      const lastUserMessage = body.messages?.[body.messages.length - 1]?.content;
      if (typeof lastUserMessage === 'string' && lastUserMessage.includes('中文稳定')) {
        return createJsonResponse(200, {
          id: 'chatcmpl_deepseek_zh_probe',
          choices: [
            {
              index: 0,
              message: {
                role: 'assistant',
                content: '{"text":"中文稳定"}',
              },
            },
          ],
        });
      }

      return createJsonResponse(200, {
        id: 'chatcmpl_deepseek_probe',
        choices: [
          {
            index: 0,
            message: {
              role: 'assistant',
              content: '{"ok":true}',
            },
          },
        ],
      });
    });

    const result = await validateAIConnection(
      {
        providerPreset: 'deepseek',
        baseUrl: 'https://api.deepseek.com/',
        model: 'deepseek-chat',
      },
      {
        apiKey: 'sk-deepseek',
        now: () => '2026-05-05T10:00:00.000Z',
        fetchImpl: fetchMock as typeof fetch,
        registry: createProviderRegistry({ fetchImpl: fetchMock as typeof fetch }),
      },
    );

    expect(result).toMatchObject({
      ok: true,
      providerPreset: 'deepseek',
      endpointTier: 'official',
      normalizedBaseUrl: 'https://api.deepseek.com',
      normalizedModel: 'deepseek-chat',
      surface: 'chat-completions',
      readiness: 'green',
      message: '连接成功',
      error: null,
    });
    expect(result.warnings).toEqual([]);
    expect(result.capabilities).toMatchObject({
      structuredOutputs: true,
      toolCalling: true,
      streaming: true,
      multiTurn: true,
      chineseStable: true,
    });
    expect(result.capabilityChecks?.structuredOutputs).toMatchObject({
      available: true,
      level: 'verified',
    });
    expect(result.capabilityChecks?.toolCalling).toMatchObject({
      available: true,
      level: 'verified',
    });
  });

  it('uses a longer parse probe timeout for official chat-primary providers', async () => {
    const validateConnectionMock = vi.fn(async () => ({
      surface: 'chat-completions' as const,
      message: '连接成功',
    }));
    const parseInputMock = vi.fn(async () => ({
      surface: 'chat-completions' as const,
      message: '解析完成',
      rawResult: { ok: true },
    }));

    const result = await validateAIConnection(
      {
        providerPreset: 'zhipu',
        baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
        model: 'glm-4.5-flash',
      },
      {
        apiKey: 'sk-zhipu',
        now: () => '2026-05-05T12:05:00.000Z',
        registry: {
          get: () => ({
            kind: 'openai-compatible',
            listModels: vi.fn(),
            validateConnection: validateConnectionMock,
            parseInput: parseInputMock,
          }),
        },
      },
    );

    expect(result.ok).toBe(true);
    expect(validateConnectionMock).toHaveBeenCalled();
    expect(parseInputMock).toHaveBeenCalledWith(expect.objectContaining({
      timeoutMs: 15_000,
      totalDeadlineTimeoutMs: 15_000,
    }));
  });

  it('AIBE-2: blocks cloud metadata IPs, 0.0.0.0, IPv4-compatible IPv6, embedded credentials, and non-loopback plaintext HTTP while preserving local loopback HTTP', async () => {
    expect(isCloudMetadataOrLinkLocalHost('169.254.169.254')).toBe(true);
    expect(isCloudMetadataOrLinkLocalHost('fd00:ec2::254')).toBe(true);
    expect(isCloudMetadataOrLinkLocalHost('100.100.100.200')).toBe(true);
    expect(isCloudMetadataOrLinkLocalHost('0.0.0.0')).toBe(true);
    expect(isCloudMetadataOrLinkLocalHost('[::169.254.169.254]')).toBe(true);
    expect(isCloudMetadataOrLinkLocalHost('[::ffff:100.100.100.200]')).toBe(true);
    expect(isPrivateOrRestrictedHost('[::127.0.0.1]')).toBe(true);
    expect(isPrivateOrRestrictedHost('[::169.254.169.254]')).toBe(true);
    expect(isPrivateOrRestrictedHost('fd00:ec2::254')).toBe(true);
    expect(isPrivateOrRestrictedHost('100.100.100.200')).toBe(true);

    expect(validateAiProviderBaseUrl('http://127.0.0.1:11434/v1')).toBe('http://127.0.0.1:11434/v1');
    expect(validateAiProviderBaseUrl('http://localhost:1234/v1')).toBe('http://localhost:1234/v1');
    expect(validateAiProviderBaseUrl('http://[::1]:11434/v1')).toBe('http://[::1]:11434/v1');
    expect(validateAiProviderBaseUrl('https://api.openai.com/v1')).toBe('https://api.openai.com/v1');

    const blockedUrls = [
      'http://169.254.169.254/latest',
      'https://[fd00:ec2::254]/v1',
      'https://100.100.100.200/v1',
      'http://0.0.0.0:8080/v1',
      'https://[::127.0.0.1]/v1',
      'https://[::169.254.169.254]/v1',
      'https://user:pass@evil.example/v1',
      'http://evil.example/v1',
      'http://192.168.1.50:11434/v1',
    ];

    const fetchSpy = vi.fn();
    for (const baseUrl of blockedUrls) {
      expect(() => validateAiProviderBaseUrl(baseUrl)).toThrow();
      const res = await validateAIConnection(
        {
          providerPreset: 'custom-openai-compatible',
          baseUrl,
          model: 'test-model',
        },
        {
          apiKey: 'sk-test',
          fetchImpl: fetchSpy as unknown as typeof fetch,
          registry: createProviderRegistry({ fetchImpl: fetchSpy as unknown as typeof fetch }),
        },
      );
      expect(res.ok).toBe(false);
      expect(res.error?.code).toBe('bad-request');
    }
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('AI-007: blocks IPv6 transition ranges and DNS-resolved private/loopback/metadata IPs', async () => {
    expect(isCloudMetadataOrLinkLocalHost('[64:ff9b::169.254.169.254]')).toBe(true);
    expect(isCloudMetadataOrLinkLocalHost('[64:ff9b:1::1]')).toBe(true);
    expect(isCloudMetadataOrLinkLocalHost('[2002:a9fe:a9fe::1]')).toBe(true);
    expect(isCloudMetadataOrLinkLocalHost('[2001:0:4136:e378:8000:63bf:5601:5601]')).toBe(true);
    expect(isPrivateOrRestrictedHost('[64:ff9b::127.0.0.1]')).toBe(true);
    expect(isPrivateOrRestrictedHost('[2002:7f00:1::1]')).toBe(true);
    expect(isPrivateOrRestrictedHost('[64:ff9b:1::1]')).toBe(true);
    expect(isPrivateOrRestrictedHost('[2001:0:4136:e378:8000:63bf:c0a8:0101]')).toBe(true);

    expect(() => validateAiProviderBaseUrl('https://[64:ff9b::169.254.169.254]/v1')).toThrow();
    expect(() => validateAiProviderBaseUrl('https://[2002:a9fe:a9fe::1]/v1')).toThrow();

    await expect(resolveAndAssertSafeUrl('https://169.254.169.254.nip.io/v1', {
      mode: 'ai-provider',
      lookupHost: async () => [{ address: '169.254.169.254', family: 4 }],
    })).rejects.toThrow();

    await expect(resolveAndAssertSafeUrl('https://rebind.example/v1', {
      mode: 'ai-provider',
      lookupHost: async () => [{ address: '93.184.216.34', family: 4 }, { address: '127.0.0.1', family: 4 }],
    })).rejects.toThrow();

    await expect(resolveAndAssertSafeUrl('https://safe.example/v1', {
      mode: 'ai-provider',
      lookupHost: async () => [{ address: '93.184.216.34', family: 4 }],
    })).resolves.toHaveLength(1);
  });

  it('AI-003: enforces assertMainWindowSender and input validation on ai:validate-connection', async () => {
    resetIpcSenderRegistryForTests();
    ipcHandlersMock.clear();
    setupAIProviderValidation();
    const handler = ipcHandlersMock.get('ai:validate-connection');
    expect(handler).toBeDefined();

    const mainSender = { getURL: () => 'http://localhost:5173/', isDestroyed: () => false };
    const auxSender = { getURL: () => 'http://localhost:5173/?notes-export=1', isDestroyed: () => false };
    registerMainWindowSender(mainSender);
    registerAuxiliaryWindowSender(auxSender, 'notes-export');

    await expect(handler!({ sender: null, senderFrame: null }, { providerPreset: 'openai' })).rejects.toThrow('未授权');
    await expect(handler!({ sender: auxSender, senderFrame: { parent: null } }, { providerPreset: 'openai' })).rejects.toThrow('未授权');
    await expect(handler!({ sender: mainSender, senderFrame: { parent: {} } }, { providerPreset: 'openai' })).rejects.toThrow('子框架');

    setIpcSenderGuardBypassForTests(true);
    await expect(handler!({ sender: null }, null)).resolves.toMatchObject({
      ok: false,
      error: {
        code: 'bad-request',
        message: '连接校验参数无效',
      },
    });
    await expect(handler!({ sender: null }, { providerPreset: 'openai', baseUrl: 123 })).resolves.toMatchObject({
      ok: false,
      error: {
        code: 'bad-request',
        message: '连接校验参数无效',
      },
    });
    resetIpcSenderRegistryForTests();
  });

  it('AI-008 & AI-063 & AI-061: redacts echoed apiKey in tool-calling probe, raises max_output_tokens for reasoning models, clears capability cache on ok, and hints classic Azure URLs', async () => {
    resetAgentModelCapabilityCacheForTests();
    const secretKey = 'sk-echoed-secret-key-99887766';
    markModelNativeToolUnsupported('openai', 'o4-mini', 'https://api.openai.com/v1');
    expect(isModelNativeToolUnsupported('openai', 'o4-mini', 'https://api.openai.com/v1')).toBe(true);

    let capturedToolProbeMaxTokens = 0;
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body));
      if (body.input === 'ping') {
        return createJsonResponse(200, { id: 'ping', output: [] });
      }
      if (body.tool_choice) {
        capturedToolProbeMaxTokens = body.max_output_tokens;
        return createJsonResponse(400, { error: { message: `Incorrect API key: ${secretKey}` } });
      }
      if (body.stream === true) {
        return createJsonResponse(200, { output_text: '{"mode":"streaming-ok"}' });
      }
      const userPrompt = body.input?.[1]?.content?.[0]?.text;
      if (typeof userPrompt === 'string' && userPrompt.includes('简体中文')) {
        return createJsonResponse(200, { output_text: '{"text":"中文稳定"}' });
      }
      return createJsonResponse(200, { output_text: '{"ok":true}' });
    });

    const result = await validateAIConnection(
      {
        providerPreset: 'openai',
        baseUrl: 'https://api.openai.com/v1',
        model: 'o4-mini',
      },
      {
        apiKey: secretKey,
        fetchImpl: fetchMock as typeof fetch,
      },
    );
    expect(result.ok).toBe(true);
    expect(capturedToolProbeMaxTokens).toBe(512);
    expect(result.capabilityChecks?.toolCalling.detail).not.toContain(secretKey);
    expect(result.capabilityChecks?.toolCalling.detail).toContain('[REDACTED]');
    // UV-17(5): 工具探测失败时不得清空 30 分钟不支持缓存。
    expect(isModelNativeToolUnsupported('openai', 'o4-mini', 'https://api.openai.com/v1')).toBe(true);

    const azureHintRes = await validateAIConnection(
      {
        providerPreset: 'azure-openai',
        baseUrl: 'https://example-resource.openai.azure.com/openai/deployments/gpt4?api-version=2025-01-01-preview',
        model: 'gpt-4.1-mini',
      },
      {
        apiKey: 'az-key',
        fetchImpl: vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
          expect(String(input)).toBe(
            'https://example-resource.openai.azure.com/openai/deployments/gpt4/responses?api-version=2025-01-01-preview',
          );
          const body = JSON.parse(String(init?.body));
          if (body.input === 'ping') {
            return createJsonResponse(200, { id: 'ping', output: [] });
          }
          return createJsonResponse(200, { output_text: '{"ok":true}' });
        }) as typeof fetch,
      },
    );
    expect(azureHintRes.ok).toBe(true);
    expect(azureHintRes.warnings?.some((w) => w.includes('api-version'))).toBe(true);
  });

  it('AI-186: supports AbortSignal cancellation and surfaces ByteString key errors clearly', async () => {
    const controller = new AbortController();
    controller.abort();
    const cancelledRes = await validateAIConnection(
      {
        providerPreset: 'openai',
        baseUrl: 'https://api.openai.com/v1',
        model: 'gpt-4.1-mini',
      },
      {
        apiKey: 'sk-ok',
        signal: controller.signal,
        fetchImpl: vi.fn() as typeof fetch,
      },
    );
    expect(cancelledRes.ok).toBe(false);
    expect(cancelledRes.error?.message).toContain('已取消');

    const byteStrRes = await validateAIConnection(
      {
        providerPreset: 'openai',
        baseUrl: 'https://api.openai.com/v1',
        model: 'gpt-4.1-mini',
      },
      {
        apiKey: 'sk-中文',
        fetchImpl: vi.fn(async () => {
          throw new TypeError('Cannot convert argument to a ByteString');
        }) as typeof fetch,
      },
    );
    expect(byteStrRes.ok).toBe(false);
    expect(byteStrRes.error?.code).toBe('bad-request');
    expect(byteStrRes.error?.message).toContain('非英文');
  });

  it('LM-106: fetchWithPinnedDns connects via pinned IP and does not auto-follow 302 redirects', async () => {
    const http = await import('node:http');
    const { fetchWithPinnedDns } = await import('./networkSafety');
    const server = http.createServer((req, res) => {
      if (req.url === '/redirect') {
        res.statusCode = 302;
        res.setHeader('Location', 'http://127.0.0.1:1/never-follow');
        res.end('redirect');
        return;
      }
      res.statusCode = 200;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ host: req.headers.host ?? '' }));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = (server.address() as { port: number }).port;
    try {
      const okRes = await fetchWithPinnedDns(
        `http://pinned.local:${port}/ok`,
        { method: 'GET' },
        [{ address: '127.0.0.1', family: 4 }],
      );
      expect(okRes.status).toBe(200);
      const data = await okRes.json() as { host: string };
      expect(data.host).toBe(`pinned.local:${port}`);

      const redirRes = await fetchWithPinnedDns(
        `http://pinned.local:${port}/redirect`,
        { method: 'GET' },
        [{ address: '127.0.0.1', family: 4 }],
      );
      expect(redirRes.status).toBe(302);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('UV-02 & UV-04: rejects loose non-matching parseProbe payloads and falls back Azure /deployments/ tool probe to /chat/completions', async () => {
    const looseResult = await validateAIConnection(
      {
        providerPreset: 'openai',
        baseUrl: 'https://api.openai.com/v1',
        model: 'gpt-4.1-mini',
      },
      {
        apiKey: 'sk-loose',
        registry: {
          get: () => ({
            kind: 'openai-compatible',
            listModels: vi.fn(),
            validateConnection: vi.fn(async () => ({ surface: 'responses' as const, message: '连接成功' })),
            parseInput: vi.fn(async () => ({
              surface: 'responses' as const,
              message: '解析完成',
              rawResult: { ok: false, extra: 'ignored' },
            })),
            runChat: vi.fn(),
          }),
        },
        fetchImpl: vi.fn(async () => createJsonResponse(200, { output: [] })) as typeof fetch,
      },
    );
    expect(looseResult.ok).toBe(true);
    expect(looseResult.readiness).toBe('yellow');
    expect(looseResult.capabilities.structuredOutputs).toBe(false);
    expect(looseResult.capabilityChecks?.structuredOutputs.level).toBe('unsupported');

    const requestedUrls: string[] = [];
    const azureFallbackRes = await validateAIConnection(
      {
        providerPreset: 'azure-openai',
        baseUrl: 'https://example-resource.openai.azure.com/openai/deployments/gpt4?api-version=2025-01-01-preview',
        model: 'gpt4',
      },
      {
        apiKey: 'az-key',
        fetchImpl: vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
          const url = String(input);
          requestedUrls.push(url);
          const body = JSON.parse(String(init?.body));
          if (url.includes('/responses')) {
            return createJsonResponse(404, { error: { message: 'Not Found' } });
          }
          if (Array.isArray(body.tools)) {
            return createJsonResponse(200, {
              choices: [{
                message: {
                  tool_calls: [{ id: 'c1', type: 'function', function: { name: 'validation_probe_tool', arguments: '{"ok":true}' } }],
                },
              }],
            });
          }
          if (Array.isArray(body.messages) && body.messages.length === 1) {
            return createJsonResponse(200, { choices: [] });
          }
          return createJsonResponse(200, { choices: [{ message: { content: '{"ok":true}' } }] });
        }) as typeof fetch,
      },
    );
    expect(azureFallbackRes.ok).toBe(true);
    expect(azureFallbackRes.surface).toBe('chat-completions');
    expect(requestedUrls.some((url) => url.includes('/chat/completions?api-version=2025-01-01-preview'))).toBe(true);
  });

  it('distinguishes 35s budgetSignal timeout from user external AbortSignal cancellation across primary and official probes', async () => {
    const budgetController = new AbortController();
    const timeoutSpy = vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms: number) => {
      if (ms >= 35_000) {
        return budgetController.signal;
      }
      return new AbortController().signal;
    });

    try {
      // 1. Budget timeout during primary validateConnection -> retryable timeout (not user cancellation)
      const primaryTimeoutRes = await validateAIConnection(
        {
          providerPreset: 'openai',
          baseUrl: 'https://api.openai.com/v1',
          model: 'gpt-4.1-mini',
        },
        {
          apiKey: 'sk-budget-1',
          registry: {
            get: () => ({
              kind: 'openai-compatible',
              listModels: vi.fn(),
              validateConnection: vi.fn(async ({ signal }: { signal?: AbortSignal }) => {
                budgetController.abort(Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' }));
                expect(signal?.aborted).toBe(true);
                throw new ProviderRunCancelledError();
              }),
              parseInput: vi.fn(),
            }),
          },
        },
      );
      expect(primaryTimeoutRes.ok).toBe(false);
      expect(primaryTimeoutRes.error?.code).toBe('timeout');
      expect(primaryTimeoutRes.error?.retryable).toBe(true);
      expect(primaryTimeoutRes.error?.message).toBe('连接超时');

      // 2. Real user external signal abort during official capability probes -> cancels cleanly and stops subsequent probes
      const userController = new AbortController();
      const freshBudget = new AbortController();
      timeoutSpy.mockImplementation((ms: number) => (ms >= 35_000 ? freshBudget.signal : new AbortController().signal));
      const parseSpy = vi.fn(async () => ({
        surface: 'responses' as const,
        message: '解析完成',
        rawResult: { ok: true },
      }));
      const fetchSpy = vi.fn(async () => {
        userController.abort();
        throw Object.assign(new Error('user aborted'), { name: 'AbortError' });
      });

      const userCancelledRes = await validateAIConnection(
        {
          providerPreset: 'openai',
          baseUrl: 'https://api.openai.com/v1',
          model: 'gpt-4.1-mini',
        },
        {
          apiKey: 'sk-user-cancel',
          signal: userController.signal,
          fetchImpl: fetchSpy as unknown as typeof fetch,
          registry: {
            get: () => ({
              kind: 'openai-compatible',
              listModels: vi.fn(),
              validateConnection: vi.fn(async () => ({ surface: 'responses' as const, message: '连接成功' })),
              parseInput: parseSpy,
            }),
          },
        },
      );
      expect(userCancelledRes.ok).toBe(false);
      expect(userCancelledRes.error?.message).toBe('已取消连接校验');
      expect(parseSpy).toHaveBeenCalledTimes(1);
    } finally {
      timeoutSpy.mockRestore();
    }
  });
});
