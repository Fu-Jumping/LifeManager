// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { ProviderRunCancelledError } from '../providerRegistry';
import { createAzureOpenAIProvider } from './azureOpenAI';

const createEventStreamResponse = (chunks: string[]) =>
  new Response(chunks.join('\n'), {
    status: 200,
    headers: {
      'content-type': 'text/event-stream',
    },
  });

const STREAM_JSON = '{"clarifications":[],"clarificationQuestions":[],"tasks":[],"taskUpdates":[],"dailySummaryDraft":null,"weeklyReviewDraft":null,"sleepCandidate":null,"focusCandidates":[],"dietCandidates":[],"habitRecordCandidates":[],"habitCandidates":[],"waterCandidate":null,"memoryDrafts":[],"unclassifiedText":"azure-stream"}';

describe('azure-openai provider streaming', () => {
  it('lists models from the Azure OpenAI models endpoint', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toBe('https://example-resource.openai.azure.com/openai/v1/models');
      expect(init?.method).toBe('GET');
      expect(init?.headers).toMatchObject({
        'api-key': 'azure-secret',
      });

      return new Response(JSON.stringify({
        data: [
          { id: 'deployment-alpha' },
          { id: 'deployment-beta' },
        ],
      }), {
        status: 200,
        headers: {
          'content-type': 'application/json',
        },
      });
    });

    const provider = createAzureOpenAIProvider({
      fetchImpl: fetchMock as typeof fetch,
    });

    const result = await provider.listModels({
      providerPreset: 'azure-openai',
      baseUrl: 'https://example-resource.openai.azure.com/openai/v1',
      apiKey: 'azure-secret',
      timeoutMs: 10_000,
    });

    expect(result).toEqual([
      { id: 'deployment-alpha', label: 'deployment-alpha' },
      { id: 'deployment-beta', label: 'deployment-beta' },
    ]);
  });

  it('treats malformed Azure models payloads as bad-response', async () => {
    const provider = createAzureOpenAIProvider({
      fetchImpl: vi.fn(async () => new Response('{', {
        status: 200,
        headers: {
          'content-type': 'application/json',
        },
      })) as typeof fetch,
    });

    await expect(provider.listModels({
      providerPreset: 'azure-openai',
      baseUrl: 'https://example-resource.openai.azure.com/openai/v1',
      apiKey: 'azure-secret',
      timeoutMs: 10_000,
    })).rejects.toThrow('bad-response');
  });

  it('treats Azure models payloads without valid ids as bad-response', async () => {
    const provider = createAzureOpenAIProvider({
      fetchImpl: vi.fn(async () => new Response(JSON.stringify({
        data: [{ foo: 'bar' }],
      }), {
        status: 200,
        headers: {
          'content-type': 'application/json',
        },
      })) as typeof fetch,
    });

    await expect(provider.listModels({
      providerPreset: 'azure-openai',
      baseUrl: 'https://example-resource.openai.azure.com/openai/v1',
      apiKey: 'azure-secret',
      timeoutMs: 10_000,
    })).rejects.toThrow('bad-response');
  });

  it('UV-12: returns an empty array for structurally valid empty Azure { data: [] } models payloads', async () => {
    const provider = createAzureOpenAIProvider({
      fetchImpl: vi.fn(async () => new Response(JSON.stringify({ data: [] }), {
        status: 200,
        headers: {
          'content-type': 'application/json',
        },
      })) as typeof fetch,
    });

    await expect(provider.listModels({
      providerPreset: 'azure-openai',
      baseUrl: 'https://example-resource.openai.azure.com/openai/v1',
      apiKey: 'azure-secret',
      timeoutMs: 10_000,
    })).resolves.toEqual([]);
  });

  it('parses a Responses API event stream when streaming is enabled', async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      expect(init?.headers).toMatchObject({
        'api-key': 'azure-secret',
      });
      expect(JSON.parse(String(init?.body))).toMatchObject({
        model: 'deployment-name',
        stream: true,
      });

      return createEventStreamResponse([
        'event: response.output_text.delta',
        `data: ${JSON.stringify({ delta: STREAM_JSON })}`,
        '',
        'event: response.completed',
        'data: {"id":"resp_azure"}',
        '',
      ]);
    });

    const provider = createAzureOpenAIProvider({
      fetchImpl: fetchMock as typeof fetch,
    });

    const result = await provider.parseInput({
      providerPreset: 'azure-openai',
      baseUrl: 'https://example-resource.openai.azure.com/openai/v1',
      model: 'deployment-name',
      apiKey: 'azure-secret',
      timeoutMs: 10_000,
      enableStreaming: true,
      systemPrompt: 'system',
      userPrompt: 'user',
      schemaName: 'schema',
      schema: {
        type: 'object',
      },
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({
      surface: 'responses',
      message: '解析完成',
      rawResult: {
        unclassifiedText: 'azure-stream',
      },
    });
  });

  it('normalizes response-body timeout errors for Azure responses parsing', async () => {
    const provider = createAzureOpenAIProvider({
      fetchImpl: vi.fn(async () => ({
        ok: true,
        status: 200,
        headers: new Headers({
          'content-type': 'application/json',
        }),
        text: async () => {
          const error = new Error('The operation was aborted due to timeout');
          error.name = 'TimeoutError';
          throw error;
        },
      } as Response)) as typeof fetch,
    });

    await expect(provider.parseInput({
      providerPreset: 'azure-openai',
      baseUrl: 'https://example-resource.openai.azure.com/openai/v1',
      model: 'deployment-name',
      apiKey: 'azure-secret',
      timeoutMs: 10_000,
      enableStreaming: false,
      systemPrompt: 'system',
      userPrompt: 'user',
      schemaName: 'schema',
      schema: {
        type: 'object',
      },
    })).rejects.toThrow('timeout');
  });

  it('maps an explicit reasoning effort to reasoning.effort on parse requests', async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      expect(JSON.parse(String(init?.body))).toMatchObject({
        model: 'o4-mini',
        reasoning: {
          effort: 'high',
        },
      });

      return createEventStreamResponse([
        'event: response.output_text.delta',
        `data: ${JSON.stringify({ delta: STREAM_JSON })}`,
        '',
        'event: response.completed',
        'data: {"id":"resp_azure_effort"}',
        '',
      ]);
    });

    const provider = createAzureOpenAIProvider({
      fetchImpl: fetchMock as typeof fetch,
    });

    const result = await provider.parseInput({
      providerPreset: 'azure-openai',
      baseUrl: 'https://example-resource.openai.azure.com/openai/v1',
      model: 'o4-mini',
      apiKey: 'azure-secret',
      timeoutMs: 10_000,
      enableStreaming: false,
      reasoningEffort: 'high',
      systemPrompt: 'system',
      userPrompt: 'user',
      schemaName: 'schema',
      schema: {
        type: 'object',
      },
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({
      surface: 'responses',
      rawResult: {
        unclassifiedText: 'azure-stream',
      },
    });
  });
});

const createJsonResponse = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json',
    },
  });

describe('azure-openai provider runChat', () => {
  it('runs plain responses chat without a text format', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toBe('https://example-resource.openai.azure.com/openai/v1/responses');
      expect(init?.headers).toMatchObject({
        'api-key': 'azure-secret',
      });

      const body = JSON.parse(String(init?.body));
      expect(body.text).toBeUndefined();
      expect(body.max_output_tokens).toBe(4096);
      expect(body.reasoning).toBeUndefined();
      expect(body.input).toEqual([
        {
          role: 'system',
          content: [{ type: 'input_text', text: 'system-prompt' }],
        },
        {
          role: 'user',
          content: [{ type: 'input_text', text: '你好' }],
        },
      ]);

      return createJsonResponse(200, {
        id: 'resp_azure_chat',
        output_text: '你好呀，我在。',
      });
    });

    const provider = createAzureOpenAIProvider({
      fetchImpl: fetchMock as typeof fetch,
    });

    const result = await provider.runChat({
      providerPreset: 'azure-openai',
      baseUrl: 'https://example-resource.openai.azure.com/openai/v1',
      model: 'deployment-name',
      apiKey: 'azure-secret',
      timeoutMs: 10_000,
      systemPrompt: 'system-prompt',
      messages: [{ role: 'user', content: '你好' }],
    });

    expect(result).toMatchObject({
      surface: 'responses',
      message: '对话完成',
      text: '你好呀，我在。',
    });
  });

  it('maps an explicit reasoning effort to reasoning.effort for runChat', async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body));
      expect(body.reasoning).toEqual({ effort: 'high' });

      return createJsonResponse(200, {
        id: 'resp_azure_chat_effort',
        output_text: '好的。',
      });
    });

    const provider = createAzureOpenAIProvider({
      fetchImpl: fetchMock as typeof fetch,
    });

    const result = await provider.runChat({
      providerPreset: 'azure-openai',
      baseUrl: 'https://example-resource.openai.azure.com/openai/v1',
      model: 'o4-mini',
      apiKey: 'azure-secret',
      timeoutMs: 10_000,
      reasoningEffort: 'high',
      systemPrompt: 'system-prompt',
      messages: [{ role: 'user', content: '你好' }],
    });

    expect(result.text).toBe('好的。');
  });
});

describe('azure-openai provider reasoning capture', () => {
  it('carries reasoning output items from parse success', async () => {
    const fetchMock = vi.fn(async () => createJsonResponse(200, {
      output: [
        {
          type: 'reasoning',
          summary: [{ type: 'summary_text', text: '解析前的思考' }],
        },
        {
          type: 'message',
          content: [{ type: 'output_text', text: STREAM_JSON }],
        },
      ],
    }));

    const provider = createAzureOpenAIProvider({
      fetchImpl: fetchMock as typeof fetch,
    });

    const result = await provider.parseInput({
      providerPreset: 'azure-openai',
      baseUrl: 'https://example-resource.openai.azure.com/openai/v1',
      model: 'deployment-name',
      apiKey: 'azure-secret',
      timeoutMs: 10_000,
      enableStreaming: false,
      systemPrompt: 'system',
      userPrompt: 'user',
      schemaName: 'schema',
      schema: { type: 'object' },
    });

    expect(result.reasoning).toBe('解析前的思考');
    expect(result).toMatchObject({
      surface: 'responses',
      rawResult: {
        unclassifiedText: 'azure-stream',
      },
    });
  });

  it('carries reasoning from responses runChat success', async () => {
    const fetchMock = vi.fn(async () => createJsonResponse(200, {
      output: [
        {
          type: 'reasoning',
          summary: [{ type: 'summary_text', text: '对话前的思考' }],
        },
        {
          type: 'message',
          content: [{ type: 'output_text', text: '你好呀。' }],
        },
      ],
    }));

    const provider = createAzureOpenAIProvider({
      fetchImpl: fetchMock as typeof fetch,
    });

    const result = await provider.runChat({
      providerPreset: 'azure-openai',
      baseUrl: 'https://example-resource.openai.azure.com/openai/v1',
      model: 'deployment-name',
      apiKey: 'azure-secret',
      timeoutMs: 10_000,
      systemPrompt: 'system-prompt',
      messages: [{ role: 'user', content: '你好' }],
    });

    expect(result.text).toBe('你好呀。');
    expect(result.reasoning).toBe('对话前的思考');
  });
});

describe('azure-openai provider true streaming deltas & split timeouts', () => {
  it('dispatches live text/reasoning deltas through the request-contract onDelta', async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      expect(JSON.parse(String(init?.body))).toMatchObject({
        model: 'gpt-4.1-mini',
        stream: true,
      });

      return createEventStreamResponse([
        'event: response.reasoning_summary_text.delta',
        'data: {"delta":"azure 思考"}',
        '',
        'event: response.output_text.delta',
        'data: {"delta":"azure 正文"}',
        '',
        'event: response.completed',
        'data: {"type":"response.completed","response":{}}',
        '',
      ]);
    });
    const provider = createAzureOpenAIProvider({
      fetchImpl: fetchMock as typeof fetch,
    });

    const textDeltas: string[] = [];
    const reasoningDeltas: string[] = [];
    const result = await provider.runChat({
      providerPreset: 'azure-openai',
      baseUrl: 'https://example-resource.openai.azure.com/openai/v1',
      model: 'gpt-4.1-mini',
      apiKey: 'azure-secret',
      timeoutMs: 10_000,
      enableStreaming: true,
      systemPrompt: 'system-prompt',
      messages: [{ role: 'user', content: '你好' }],
      onDelta: {
        onTextDelta: (delta) => textDeltas.push(delta),
        onReasoningDelta: (delta) => reasoningDeltas.push(delta),
      },
    } as Parameters<typeof provider.runChat>[0]);

    expect(result.text).toBe('azure 正文');
    expect(result.reasoning).toBe('azure 思考');
    expect(textDeltas).toEqual(['azure 正文']);
    expect(reasoningDeltas).toEqual(['azure 思考']);
  });

  it('reports timeout when the first byte never arrives within the first-byte budget', async () => {
    const fetchMock = vi.fn((_input: RequestInfo | URL, init?: RequestInit) => new Promise<Response>(
      (_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(init.signal?.reason ?? new Error('aborted'));
        });
      },
    ));
    const provider = createAzureOpenAIProvider({
      fetchImpl: fetchMock as typeof fetch,
      streamTimeouts: { firstByteTimeoutMs: 30, chunkIntervalTimeoutMs: 5_000 },
    });

    await expect(provider.runChat({
      providerPreset: 'azure-openai',
      baseUrl: 'https://example-resource.openai.azure.com/openai/v1',
      model: 'gpt-4.1-mini',
      apiKey: 'azure-secret',
      timeoutMs: 10_000,
      enableStreaming: true,
      systemPrompt: 'system-prompt',
      messages: [{ role: 'user', content: '你好' }],
    })).rejects.toThrow('timeout');
  });

  it('keeps the whole-request AbortSignal.timeout for non-streaming requests', async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      expect(init?.signal).toBeDefined();
      return createEventStreamResponse([
        'event: response.output_text.delta',
        `data: ${JSON.stringify({ delta: STREAM_JSON })}`,
        '',
        'event: response.completed',
        'data: {"id":"resp_non_stream_signal"}',
        '',
      ]);
    });
    const provider = createAzureOpenAIProvider({
      fetchImpl: fetchMock as typeof fetch,
    });

    const result = await provider.parseInput({
      providerPreset: 'azure-openai',
      baseUrl: 'https://example-resource.openai.azure.com/openai/v1',
      model: 'gpt-4.1-mini',
      apiKey: 'azure-secret',
      timeoutMs: 10_000,
      enableStreaming: false,
      systemPrompt: 'system-prompt',
      userPrompt: 'user-prompt',
      schemaName: 'schema',
      schema: { type: 'object' },
    });

    expect(result.rawResult).toMatchObject({ unclassifiedText: 'azure-stream' });
  });

  it('throws ProviderRunCancelledError when external signal aborts a pending or streaming Azure request', async () => {
    const controller = new AbortController();
    const fetchMock = vi.fn((_input: RequestInfo | URL, init?: RequestInit) => new Promise<Response>(
      (_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          const abortErr = new Error('aborted');
          abortErr.name = 'AbortError';
          reject(abortErr);
        });
      },
    ));
    const provider = createAzureOpenAIProvider({
      fetchImpl: fetchMock as typeof fetch,
    });

    const pending = provider.runChat({
      providerPreset: 'azure-openai',
      baseUrl: 'https://example-resource.openai.azure.com/openai/v1',
      model: 'gpt-4.1-mini',
      apiKey: 'azure-secret',
      timeoutMs: 10_000,
      enableStreaming: false,
      signal: controller.signal,
      systemPrompt: 'system-prompt',
      messages: [{ role: 'user', content: '你好' }],
    });

    controller.abort();
    await expect(pending).rejects.toBeInstanceOf(ProviderRunCancelledError);

    // 预中止信号直接短路，不再触发 fetch。
    const preAborted = new AbortController();
    preAborted.abort();
    await expect(provider.parseInput({
      providerPreset: 'azure-openai',
      baseUrl: 'https://example-resource.openai.azure.com/openai/v1',
      model: 'gpt-4.1-mini',
      apiKey: 'azure-secret',
      timeoutMs: 10_000,
      enableStreaming: true,
      signal: preAborted.signal,
      systemPrompt: 'system-prompt',
      userPrompt: 'user-prompt',
      schemaName: 'schema',
      schema: { type: 'object' },
    })).rejects.toBeInstanceOf(ProviderRunCancelledError);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('redacts raw apiKey from HTTP and network errors across all Azure OpenAI endpoints (BUG-03b)', async () => {
    const azureKey = 'az-raw-32char-secret-9988776655443322';
    const errorResponse = () =>
      new Response(
        JSON.stringify({
          error: { message: `Invalid subscription api-key: ${azureKey}` },
        }),
        {
          status: 401,
          headers: { 'content-type': 'application/json' },
        },
      );

    const provider = createAzureOpenAIProvider({
      fetchImpl: vi.fn(async () => errorResponse()) as typeof fetch,
    });

    await expect(provider.listModels({
      providerPreset: 'azure-openai',
      baseUrl: 'https://example-resource.openai.azure.com/openai/v1',
      apiKey: azureKey,
      timeoutMs: 10_000,
    })).rejects.toMatchObject({
      statusCode: 401,
      message: expect.not.stringContaining(azureKey),
    });

    await expect(provider.validateConnection({
      providerPreset: 'azure-openai',
      baseUrl: 'https://example-resource.openai.azure.com/openai/v1',
      model: 'gpt-4.1-mini',
      apiKey: azureKey,
      timeoutMs: 10_000,
    })).rejects.toMatchObject({
      statusCode: 401,
      message: expect.not.stringContaining(azureKey),
    });

    await expect(provider.parseInput({
      providerPreset: 'azure-openai',
      baseUrl: 'https://example-resource.openai.azure.com/openai/v1',
      model: 'gpt-4.1-mini',
      apiKey: azureKey,
      timeoutMs: 10_000,
      enableStreaming: false,
      systemPrompt: 'sys',
      userPrompt: 'usr',
      schemaName: 'schema',
      schema: { type: 'object' },
    })).rejects.toMatchObject({
      statusCode: 401,
      message: expect.not.stringContaining(azureKey),
    });

    await expect(provider.runChat({
      providerPreset: 'azure-openai',
      baseUrl: 'https://example-resource.openai.azure.com/openai/v1',
      model: 'gpt-4.1-mini',
      apiKey: azureKey,
      timeoutMs: 10_000,
      enableStreaming: false,
      systemPrompt: 'sys',
      messages: [{ role: 'user', content: 'hi' }],
    })).rejects.toMatchObject({
      statusCode: 401,
      message: expect.not.stringContaining(azureKey),
    });

    await expect(provider.runAgentStep!({
      providerPreset: 'azure-openai',
      baseUrl: 'https://example-resource.openai.azure.com/openai/v1',
      model: 'gpt-4.1-mini',
      apiKey: azureKey,
      timeoutMs: 10_000,
      enableStreaming: false,
      systemPrompt: 'sys',
      messages: [{ role: 'user', content: 'hi' }],
      tools: [],
    })).rejects.toMatchObject({
      statusCode: 401,
      message: expect.not.stringContaining(azureKey),
    });

    const networkFailProvider = createAzureOpenAIProvider({
      fetchImpl: vi.fn(async () => {
        throw new Error(`socket hang up api-key=${azureKey}`);
      }) as typeof fetch,
    });
    await expect(networkFailProvider.runAgentStep!({
      providerPreset: 'azure-openai',
      baseUrl: 'https://example-resource.openai.azure.com/openai/v1',
      model: 'gpt-4.1-mini',
      apiKey: azureKey,
      timeoutMs: 10_000,
      enableStreaming: true,
      systemPrompt: 'sys',
      messages: [{ role: 'user', content: 'hi' }],
      tools: [],
    })).rejects.toThrow('network:responses');
  });

  it('does not clamp Azure streaming totalDeadlineSignal to a short non-streaming timeoutMs', async () => {
    const encoder = new TextEncoder();
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(resolve, 55);
        init?.signal?.addEventListener('abort', () => {
          clearTimeout(timer);
          reject(init.signal?.reason ?? new Error('aborted'));
        }, { once: true });
      });

      const chunks = [
        'event: response.output_text.delta\ndata: {"delta":"azure "}\n\n',
        'event: response.output_text.delta\ndata: {"delta":"stream ok"}\n\n',
        'event: response.completed\ndata: {"type":"response.completed","response":{}}\n\n',
      ];
      const stream = new ReadableStream<Uint8Array>({
        async start(controller) {
          for (const chunk of chunks) {
            await new Promise((resolve) => setTimeout(resolve, 35));
            controller.enqueue(encoder.encode(chunk));
          }
          controller.close();
        },
      });
      return new Response(stream, {
        status: 200,
        headers: { 'content-type': 'text/event-stream' },
      });
    });

    const provider = createAzureOpenAIProvider({
      fetchImpl: fetchMock as typeof fetch,
      streamTimeouts: {
        firstByteTimeoutMs: 600,
        chunkIntervalTimeoutMs: 600,
      },
    });

    const result = await provider.runAgentStep!({
      providerPreset: 'azure-openai',
      baseUrl: 'https://example-resource.openai.azure.com/openai/v1',
      model: 'gpt-4.1-mini',
      apiKey: 'azure-secret',
      timeoutMs: 30,
      enableStreaming: true,
      systemPrompt: 'sys',
      messages: [{ role: 'user', content: '你好' }],
      tools: [],
    });

    expect(result.text).toBe('azure stream ok');
  });

  it('AI-060 & AI-061: omits reasoning on non-reasoning Azure model, raises max_output_tokens for reasoning parse, and preserves query string via joinEndpointPath', async () => {
    const capturedUrls: string[] = [];
    const capturedBodies: Array<Record<string, unknown>> = [];
    const provider = createAzureOpenAIProvider({
      fetchImpl: vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        capturedUrls.push(String(input));
        capturedBodies.push(JSON.parse(String(init?.body)));
        return createJsonResponse(200, { output_text: '{"ok":true}' });
      }) as typeof fetch,
    });

    await provider.parseInput({
      providerPreset: 'azure-openai',
      baseUrl: 'https://res.openai.azure.com/openai/deployments/gpt4?api-version=2025-01-01-preview#frag',
      model: 'gpt-4.1-mini',
      apiKey: 'az-key',
      timeoutMs: 10_000,
      reasoningEffort: 'high',
      systemPrompt: 'sys',
      userPrompt: 'usr',
      schemaName: 'schema',
      schema: { type: 'object' },
    });
    expect(capturedUrls[0]).toBe(
      'https://res.openai.azure.com/openai/deployments/gpt4/responses?api-version=2025-01-01-preview',
    );
    expect(capturedBodies[0]?.reasoning).toBeUndefined();

    await provider.parseInput({
      providerPreset: 'azure-openai',
      baseUrl: 'https://res.openai.azure.com/openai/v1',
      model: 'o4-mini',
      apiKey: 'az-key',
      timeoutMs: 10_000,
      reasoningEffort: 'high',
      systemPrompt: 'sys',
      userPrompt: 'usr',
      schemaName: 'schema',
      schema: { type: 'object' },
    });
    expect(capturedBodies[1]?.reasoning).toEqual({ effort: 'high' });
    expect(capturedBodies[1]?.max_output_tokens).toBe(4096);
  });

  it('LLM-06: skips /models for classic /deployments/ URLs and falls back /responses -> /chat/completions across methods', async () => {
    const deploymentBaseUrl = 'https://res.openai.azure.com/openai/deployments/gpt4?api-version=2024-10-21';
    const listFetch = vi.fn();
    const providerSkipModels = createAzureOpenAIProvider({ fetchImpl: listFetch as typeof fetch });
    await expect(
      providerSkipModels.listModels({
        providerPreset: 'azure-openai',
        baseUrl: deploymentBaseUrl,
        apiKey: 'az-key',
        timeoutMs: 10_000,
      }),
    ).rejects.toThrow('手动填写部署名称');
    expect(listFetch).not.toHaveBeenCalled();

    const calledUrls: string[] = [];
    const fallbackProvider = createAzureOpenAIProvider({
      fetchImpl: vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        calledUrls.push(url);
        if (url.includes('/responses')) {
          return createJsonResponse(404, { error: { message: 'Resource not found' } });
        }
        return createJsonResponse(200, {
          choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: '{"ok":true}' } }],
        });
      }) as typeof fetch,
    });

    const val = await fallbackProvider.validateConnection({
      providerPreset: 'azure-openai',
      baseUrl: deploymentBaseUrl,
      model: 'gpt4',
      apiKey: 'az-key',
      timeoutMs: 10_000,
    });
    expect(val.surface).toBe('chat-completions');

    const parsed = await fallbackProvider.parseInput({
      providerPreset: 'azure-openai',
      baseUrl: deploymentBaseUrl,
      model: 'gpt4',
      apiKey: 'az-key',
      timeoutMs: 10_000,
      systemPrompt: 'sys',
      userPrompt: 'usr',
      schemaName: 'test_schema',
      schema: { type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'] },
    });
    expect(parsed.surface).toBe('chat-completions');
    expect(parsed.rawResult).toEqual({ ok: true });

    const chat = await fallbackProvider.runChat({
      providerPreset: 'azure-openai',
      baseUrl: deploymentBaseUrl,
      model: 'gpt4',
      apiKey: 'az-key',
      timeoutMs: 10_000,
      temperature: 0.3,
      systemPrompt: 'sys',
      messages: [{ role: 'user', content: 'hi' }],
    });
    expect(chat.surface).toBe('chat-completions');
    expect(chat.text).toBe('{"ok":true}');

    const step = await fallbackProvider.runAgentStep!({
      providerPreset: 'azure-openai',
      baseUrl: deploymentBaseUrl,
      model: 'gpt4',
      apiKey: 'az-key',
      timeoutMs: 10_000,
      systemPrompt: 'sys',
      messages: [{ role: 'user', content: 'hi' }],
      tools: [],
    });
    expect(step.surface).toBe('chat-completions');
    expect(calledUrls.filter((u) => u.includes('/chat/completions'))).toHaveLength(4);
  });

  it('enforces timeoutMs in Azure validateConnection with an external signal and bounds listModels response size/cancel', async () => {
    const externalController = new AbortController();
    const stalledValidateProvider = createAzureOpenAIProvider({
      fetchImpl: vi.fn((_input: RequestInfo | URL, init?: RequestInit) => new Promise<Response>(
        (_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(init.signal?.reason ?? Object.assign(new Error('timeout'), { name: 'TimeoutError' }));
          }, { once: true });
        },
      )) as typeof fetch,
    });

    await expect(stalledValidateProvider.validateConnection({
      providerPreset: 'azure-openai',
      baseUrl: 'https://example-resource.openai.azure.com/openai/v1',
      model: 'gpt-4.1-mini',
      apiKey: 'azure-secret',
      timeoutMs: 30,
      signal: externalController.signal,
    })).rejects.toThrow('timeout');

    // Oversized /models response (>16MB) must fail with size-limit error instead of unbounded response.text()
    const oversizedStream = new ReadableStream<Uint8Array>({
      start(controller) {
        const chunk = new Uint8Array(9 * 1024 * 1024);
        chunk.fill(0x20);
        controller.enqueue(chunk);
        controller.enqueue(chunk);
        controller.close();
      },
    });
    const oversizedProvider = createAzureOpenAIProvider({
      fetchImpl: vi.fn(async () => new Response(oversizedStream, {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })) as typeof fetch,
    });
    await expect(oversizedProvider.listModels({
      providerPreset: 'azure-openai',
      baseUrl: 'https://example-resource.openai.azure.com/openai/v1',
      apiKey: 'azure-secret',
      timeoutMs: 10_000,
    })).rejects.toThrow('服务端返回内容过大');

    // External signal aborted during listModels body read must normalize to ProviderRunCancelledError
    const cancelController = new AbortController();
    const abortingProvider = createAzureOpenAIProvider({
      fetchImpl: vi.fn(async () => {
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            cancelController.abort();
            controller.error(Object.assign(new Error('aborted'), { name: 'AbortError' }));
          },
        });
        return new Response(stream, {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }) as typeof fetch,
    });
    await expect(abortingProvider.listModels({
      providerPreset: 'azure-openai',
      baseUrl: 'https://example-resource.openai.azure.com/openai/v1',
      apiKey: 'azure-secret',
      timeoutMs: 10_000,
      signal: cancelController.signal,
    })).rejects.toBeInstanceOf(ProviderRunCancelledError);
  });

  it('enforces timeoutMs and external cancel during stalled Azure listModels response body reads', async () => {
    const stalledStream = () =>
      new ReadableStream<Uint8Array>({
        start() {
          // Never emits or closes after headers arrive.
        },
      });
    const stalledProvider = createAzureOpenAIProvider({
      fetchImpl: vi.fn(async () => new Response(stalledStream(), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })) as typeof fetch,
    });

    await expect(stalledProvider.listModels({
      providerPreset: 'azure-openai',
      baseUrl: 'https://example-resource.openai.azure.com/openai/v1',
      apiKey: 'azure-secret',
      timeoutMs: 30,
    })).rejects.toThrow('timeout');

    const cancelController = new AbortController();
    setTimeout(() => cancelController.abort(), 20);
    await expect(stalledProvider.listModels({
      providerPreset: 'azure-openai',
      baseUrl: 'https://example-resource.openai.azure.com/openai/v1',
      apiKey: 'azure-secret',
      timeoutMs: 10_000,
      signal: cancelController.signal,
    })).rejects.toBeInstanceOf(ProviderRunCancelledError);

    // Non-2xx stalled error body must also respect timeoutMs and external cancel
    const stalledErrorProvider = createAzureOpenAIProvider({
      fetchImpl: vi.fn(async () => new Response(stalledStream(), {
        status: 503,
        headers: { 'content-type': 'application/json' },
      })) as typeof fetch,
    });
    await expect(stalledErrorProvider.listModels({
      providerPreset: 'azure-openai',
      baseUrl: 'https://example-resource.openai.azure.com/openai/v1',
      apiKey: 'azure-secret',
      timeoutMs: 30,
    })).rejects.toThrow('timeout');

    const errorCancelController = new AbortController();
    setTimeout(() => errorCancelController.abort(), 20);
    await expect(stalledErrorProvider.listModels({
      providerPreset: 'azure-openai',
      baseUrl: 'https://example-resource.openai.azure.com/openai/v1',
      apiKey: 'azure-secret',
      timeoutMs: 10_000,
      signal: errorCancelController.signal,
    })).rejects.toBeInstanceOf(ProviderRunCancelledError);
  });

  it('enforces timeoutMs and external cancel on stalled error/non-streaming bodies across validateConnection, parseInput, runChat, and runAgentStep', async () => {
    const stalledStream = () =>
      new ReadableStream<Uint8Array>({
        start() {
          // Never emits or closes after response headers arrive.
        },
      });
    const makeStalledProvider = (status: number) =>
      createAzureOpenAIProvider({
        fetchImpl: vi.fn(async () => new Response(stalledStream(), {
          status,
          headers: { 'content-type': 'application/json' },
        })) as typeof fetch,
      });

    const errProvider = makeStalledProvider(503);
    const okNonStreamProvider = makeStalledProvider(200);
    const baseCfg = {
      providerPreset: 'azure-openai' as const,
      baseUrl: 'https://example-resource.openai.azure.com/openai/v1',
      model: 'gpt-4.1-mini',
      apiKey: 'azure-secret',
    };

    const runWithCancel = async (fn: (signal: AbortSignal) => Promise<unknown>) => {
      const controller = new AbortController();
      setTimeout(() => controller.abort(), 20);
      await expect(fn(controller.signal)).rejects.toBeInstanceOf(ProviderRunCancelledError);
    };

    await expect(errProvider.validateConnection({ ...baseCfg, timeoutMs: 30 })).rejects.toThrow('timeout');
    await runWithCancel((signal) => errProvider.validateConnection({ ...baseCfg, timeoutMs: 10_000, signal }));

    const parseBase = { ...baseCfg, systemPrompt: 'sys', userPrompt: 'hi', schemaName: 'test', schema: {} };
    await expect(errProvider.parseInput({ ...parseBase, timeoutMs: 30 })).rejects.toThrow('timeout');
    await runWithCancel((signal) => errProvider.parseInput({ ...parseBase, timeoutMs: 10_000, signal }));
    await expect(okNonStreamProvider.parseInput({ ...parseBase, timeoutMs: 30 })).rejects.toThrow('timeout');
    await runWithCancel((signal) => okNonStreamProvider.parseInput({ ...parseBase, timeoutMs: 10_000, signal }));

    const chatBase = { ...baseCfg, systemPrompt: 'sys', messages: [{ role: 'user' as const, content: 'hi' }] };
    await expect(errProvider.runChat({ ...chatBase, timeoutMs: 30 })).rejects.toThrow('timeout');
    await runWithCancel((signal) => errProvider.runChat({ ...chatBase, timeoutMs: 10_000, signal }));
    await expect(okNonStreamProvider.runChat({ ...chatBase, timeoutMs: 30 })).rejects.toThrow('timeout');
    await runWithCancel((signal) => okNonStreamProvider.runChat({ ...chatBase, timeoutMs: 10_000, signal }));

    const stepBase = { ...baseCfg, systemPrompt: 'sys', messages: [{ role: 'user' as const, content: 'hi' }], tools: [] };
    await expect(errProvider.runAgentStep({ ...stepBase, timeoutMs: 30 })).rejects.toThrow('timeout');
    await runWithCancel((signal) => errProvider.runAgentStep({ ...stepBase, timeoutMs: 10_000, signal }));
    await expect(okNonStreamProvider.runAgentStep({ ...stepBase, timeoutMs: 30 })).rejects.toThrow('timeout');
    await runWithCancel((signal) => okNonStreamProvider.runAgentStep({ ...stepBase, timeoutMs: 10_000, signal }));
  });
});
