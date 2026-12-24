// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { createProviderRegistry } from './providerRegistry';
import {
  isCloudMetadataOrLinkLocalHost,
  isPrivateOrRestrictedHost,
  validateAiProviderBaseUrl,
} from './networkSafety';
import { validateAIConnection } from './providerValidation';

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

    expect(fetchMock).toHaveBeenCalledTimes(4);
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

      if (Array.isArray(body.messages) && body.messages.length === 1) {
        return createJsonResponse(200, {
          id: 'chatcmpl_deepseek_ping',
          choices: [],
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
      toolCalling: false,
      streaming: true,
      multiTurn: true,
      chineseStable: true,
    });
    expect(result.capabilityChecks?.structuredOutputs).toMatchObject({
      available: true,
      level: 'preset',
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
      timeoutMs: 20_000,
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
      expect(res.error?.code).toBe('missing-base-url');
    }
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
