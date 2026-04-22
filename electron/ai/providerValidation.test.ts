// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { createProviderRegistry } from './providerRegistry';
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
        expect(body).toMatchObject({
          model: 'gpt-4.1-mini',
          max_output_tokens: 1,
        });

        return createJsonResponse(200, {
          id: 'resp_1',
          output: [],
        });
      }

      if (body.tool_choice) {
        expect(body).toMatchObject({
          model: 'gpt-4.1-mini',
          input: 'Call the validation_probe_tool function with {"ok":true}.',
          tool_choice: {
            type: 'function',
            name: 'validation_probe_tool',
          },
          tools: [
            expect.objectContaining({
              type: 'function',
              name: 'validation_probe_tool',
            }),
          ],
        });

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
        expect(body).toMatchObject({
          model: 'gpt-4.1-mini',
          input: expect.any(Array),
          text: {
            format: {
              type: 'json_schema',
              strict: true,
            },
          },
        });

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

      expect(body).toMatchObject({
        model: 'gpt-4.1-mini',
        input: expect.any(Array),
        text: {
          format: {
            type: 'json_schema',
            strict: true,
          },
        },
      });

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
        expect(body).toMatchObject({
          model: 'relay-model',
          messages: [{ role: 'user', content: 'ping' }],
          max_tokens: 1,
        });

        return createJsonResponse(200, {
          id: 'chatcmpl_1',
          choices: [],
        });
      }

      expect(body).toMatchObject({
        model: 'relay-model',
        messages: expect.any(Array),
        response_format: {
          type: 'json_object',
        },
      });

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
    expect(result.capabilities.structuredOutputs).toBe(false);
    expect(result.capabilities.streaming).toBe(false);
    expect(result.capabilities.multiTurn).toBe(false);
    expect(result.capabilities.chineseStable).toBe(false);
    expect(result.capabilityChecks?.structuredOutputs).toMatchObject({
      available: false,
      level: 'limited',
    });
    expect(result.capabilityChecks?.streaming).toMatchObject({
      available: false,
      level: 'limited',
    });
    expect(result.capabilityChecks?.multiTurn).toMatchObject({
      available: false,
      level: 'limited',
    });
    expect(result.capabilityChecks?.chineseStable).toMatchObject({
      available: false,
      level: 'limited',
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
    expect(result.capabilityChecks?.structuredOutputs).toMatchObject({
      available: false,
      level: 'limited',
    });
    expect(result.capabilityChecks?.toolCalling).toMatchObject({
      available: false,
      level: 'limited',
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
    expect(result.capabilityChecks?.structuredOutputs).toMatchObject({
      available: true,
      level: 'verified',
    });
    expect(result.capabilityChecks?.toolCalling).toMatchObject({
      available: false,
      level: 'limited',
    });
    expect(result.capabilityChecks?.streaming).toMatchObject({
      available: false,
      level: 'limited',
    });
    expect(result.capabilityChecks?.multiTurn).toMatchObject({
      available: false,
      level: 'limited',
    });
    expect(result.capabilityChecks?.chineseStable).toMatchObject({
      available: false,
      level: 'limited',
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

  it('keeps gateway and fallback diagnostics when fallback validation still fails', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const body = JSON.parse(String(init?.body));

      if (url.endsWith('/responses')) {
        expect(body).toMatchObject({
          model: 'relay-model',
          input: 'ping',
        });

        return createJsonResponse(404, {
          error: {
            message: 'Responses API is unavailable',
          },
        });
      }

      expect(url).toBe('https://relay.example.com/v1/chat/completions');
      expect(body).toMatchObject({
        model: 'relay-model',
        messages: [{ role: 'user', content: 'ping' }],
      });

      return createJsonResponse(401, {
        error: {
          message: 'Relay key is invalid',
        },
      });
    });

    const result = await validateAIConnection(
      {
        providerPreset: 'custom-openai-compatible',
        baseUrl: 'https://relay.example.com/v1',
        model: 'relay-model',
      },
      {
        apiKey: 'sk-relay',
        now: () => '2026-04-19T09:00:00.000Z',
        fetchImpl: fetchMock as typeof fetch,
        registry: createProviderRegistry({ fetchImpl: fetchMock as typeof fetch }),
      },
    );

    expect(result).toMatchObject({
      ok: false,
      providerPreset: 'custom-openai-compatible',
      endpointTier: 'gateway',
      surface: 'chat-completions',
      message: '连接失败',
      error: {
        code: 'unauthorized',
        statusCode: 401,
        retryable: false,
        message: 'Relay key is invalid',
      },
    });
    expect(result.warnings).toContain('当前 Base URL 呈现网关/中转特征，已按网关渠道处理。');
    expect(result.warnings).toContain('当前 provider 属于网关/中转渠道，本次结果只代表这条网关 endpoint 的当前能力。');
    expect(result.warnings).toContain('当前使用兼容回退链路，严格结构化输出和工具调用按受限处理。');
  });

  it('normalizes provider HTTP failures into stable error codes', async () => {
    const fetchMock = vi.fn(async () =>
      createJsonResponse(401, {
        error: {
          message: 'Invalid API key',
        },
      }));

    const result = await validateAIConnection(
      {
        providerPreset: 'openai',
        baseUrl: 'https://api.openai.com/v1',
        model: 'gpt-4.1-mini',
      },
      {
        apiKey: 'sk-bad',
        now: () => '2026-04-17T10:15:00.000Z',
        fetchImpl: fetchMock as typeof fetch,
        registry: createProviderRegistry({ fetchImpl: fetchMock as typeof fetch }),
      },
    );

    expect(result.ok).toBe(false);
    expect(result.message).toBe('连接失败');
    expect(result.error).toMatchObject({
      code: 'unauthorized',
      statusCode: 401,
      retryable: false,
      message: 'Invalid API key',
    });
  });

  it('keeps gateway tier warnings on validation failures for relay-style endpoints', async () => {
    const fetchMock = vi.fn(async () =>
      createJsonResponse(401, {
        error: {
          message: 'Invalid relay key',
        },
      }));

    const result = await validateAIConnection(
      {
        providerPreset: 'custom-openai-compatible',
        baseUrl: 'https://relay.example.com/v1',
        model: 'relay-model',
      },
      {
        apiKey: 'sk-bad',
        now: () => '2026-04-19T10:15:00.000Z',
        fetchImpl: fetchMock as typeof fetch,
        registry: createProviderRegistry({ fetchImpl: fetchMock as typeof fetch }),
      },
    );

    expect(result.ok).toBe(false);
    expect(result.endpointTier).toBe('gateway');
    expect(result.warnings).toContain('当前 Base URL 呈现网关/中转特征，已按网关渠道处理。');
    expect(result.warnings).toContain('当前 provider 属于网关/中转渠道，本次结果只代表这条网关 endpoint 的当前能力。');
  });
});
