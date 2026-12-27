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
        firstByteTimeoutMs: 150,
        chunkIntervalTimeoutMs: 150,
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
});
