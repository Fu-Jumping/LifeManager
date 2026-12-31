// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { ProviderRunCancelledError } from '../providerRegistry';
import {
  createOpenAICompatibleProvider,
  isNativeToolUnsupportedHttpError,
  resolveStreamingTotalDeadlineMs,
  STREAM_CHUNK_INTERVAL_TIMEOUT_MS,
  STREAM_FIRST_BYTE_TIMEOUT_MS,
  STREAM_TOTAL_DEADLINE_TIMEOUT_MS,
} from './openaiCompatible';
import {
  consumeStreamingBody,
  createStreamTimeoutController,
  getJson,
  isTransientNetworkError,
  joinEndpointPath,
  parseRetryAfterMs,
  postJson,
  readBoundedJsonBody,
} from './httpTransport';
import { ProviderValidationHttpError } from '../providerRegistry';

const createEventStreamResponse = (chunks: string[]) =>
  new Response(chunks.join('\n'), {
    status: 200,
    headers: {
      'content-type': 'text/event-stream',
    },
  });

const createJsonResponse = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json',
    },
  });

const STREAM_JSON = '{"clarifications":[],"clarificationQuestions":[],"tasks":[],"taskUpdates":[],"dailySummaryDraft":null,"weeklyReviewDraft":null,"sleepCandidate":null,"focusCandidates":[],"dietCandidates":[],"habitRecordCandidates":[],"habitCandidates":[],"waterCandidate":null,"memoryDrafts":[],"unclassifiedText":"stream"}';

describe('openai-compatible provider streaming', () => {
  it('lists models from the OpenAI-compatible models endpoint', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toBe('https://api.openai.com/v1/models');
      expect(init?.method).toBe('GET');
      expect(init?.headers).toMatchObject({
        Authorization: 'Bearer sk-openai',
      });

      return new Response(JSON.stringify({
        data: [
          { id: 'gpt-4.1-mini' },
          { id: 'gpt-4.1' },
        ],
      }), {
        status: 200,
        headers: {
          'content-type': 'application/json',
        },
      });
    });

    const provider = createOpenAICompatibleProvider({
      fetchImpl: fetchMock as typeof fetch,
    });

    const result = await provider.listModels({
      providerPreset: 'openai',
      baseUrl: 'https://api.openai.com/v1',
      apiKey: 'sk-openai',
      timeoutMs: 10_000,
    });

    expect(result).toEqual([
      { id: 'gpt-4.1-mini', label: 'gpt-4.1-mini' },
      { id: 'gpt-4.1', label: 'gpt-4.1' },
    ]);
  });

  it('treats malformed models payloads as bad-response', async () => {
    const provider = createOpenAICompatibleProvider({
      fetchImpl: vi.fn(async () => new Response('{', {
        status: 200,
        headers: {
          'content-type': 'application/json',
        },
      })) as typeof fetch,
    });

    await expect(provider.listModels({
      providerPreset: 'openai',
      baseUrl: 'https://api.openai.com/v1',
      apiKey: 'sk-openai',
      timeoutMs: 10_000,
    })).rejects.toThrow('bad-response');
  });

  it('treats models payloads without valid ids as bad-response', async () => {
    const provider = createOpenAICompatibleProvider({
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
      providerPreset: 'openai',
      baseUrl: 'https://api.openai.com/v1',
      apiKey: 'sk-openai',
      timeoutMs: 10_000,
    })).rejects.toThrow('bad-response');
  });

  it('UV-12: returns an empty array for structurally valid empty { data: [] } models payloads', async () => {
    const provider = createOpenAICompatibleProvider({
      fetchImpl: vi.fn(async () => new Response(JSON.stringify({ data: [] }), {
        status: 200,
        headers: {
          'content-type': 'application/json',
        },
      })) as typeof fetch,
    });

    await expect(provider.listModels({
      providerPreset: 'openai',
      baseUrl: 'https://api.openai.com/v1',
      apiKey: 'sk-openai',
      timeoutMs: 10_000,
    })).resolves.toEqual([]);
  });

  it('parses a Responses API event stream when streaming is enabled', async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      expect(JSON.parse(String(init?.body))).toMatchObject({
        model: 'gpt-4.1-mini',
        stream: true,
      });

      return createEventStreamResponse([
        'event: response.output_text.delta',
        `data: ${JSON.stringify({ delta: STREAM_JSON })}`,
        '',
        'event: response.completed',
        'data: {"id":"resp_1"}',
        '',
      ]);
    });

    const provider = createOpenAICompatibleProvider({
      fetchImpl: fetchMock as typeof fetch,
    });

    const result = await provider.parseInput({
      providerPreset: 'openai',
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-4.1-mini',
      apiKey: 'sk-openai',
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
        unclassifiedText: 'stream',
      },
    });
  });

  it('parses a chat-completions event stream after fallback when streaming is enabled', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);

      if (url.endsWith('/responses')) {
        return new Response(JSON.stringify({
          error: {
            message: 'Not Found',
          },
        }), {
          status: 404,
          headers: {
            'content-type': 'application/json',
          },
        });
      }

      expect(JSON.parse(String(init?.body))).toMatchObject({
        model: 'relay-model',
        stream: true,
      });

      return createEventStreamResponse([
        `data: ${JSON.stringify({
          choices: [
            {
              delta: {
                content: STREAM_JSON,
              },
            },
          ],
        })}`,
        '',
        'data: [DONE]',
        '',
      ]);
    });

    const provider = createOpenAICompatibleProvider({
      fetchImpl: fetchMock as typeof fetch,
    });

    const result = await provider.parseInput({
      providerPreset: 'custom-openai-compatible',
      baseUrl: 'https://relay.example.com/v1',
      model: 'relay-model',
      apiKey: 'sk-relay',
      timeoutMs: 10_000,
      enableStreaming: true,
      systemPrompt: 'system',
      userPrompt: 'user',
      schemaName: 'schema',
      schema: {
        type: 'object',
      },
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(result).toMatchObject({
      surface: 'chat-completions',
      message: '解析完成，但当前 endpoint 使用兼容回退链路',
      rawResult: {
        unclassifiedText: 'stream',
      },
    });
  });

  it('extracts JSON from responses streaming payloads that include wrapper text', async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      expect(JSON.parse(String(init?.body))).toMatchObject({
        model: 'gpt-4.1-mini',
        stream: true,
      });

      return createEventStreamResponse([
        'event: response.output_text.delta',
        `data: ${JSON.stringify({
          delta: `先给你整理结果：\n\`\`\`json\n${STREAM_JSON}\n\`\`\`\n以上是结构化结果。`,
        })}`,
        '',
        'event: response.completed',
        'data: {"id":"resp_2"}',
        '',
      ]);
    });

    const provider = createOpenAICompatibleProvider({
      fetchImpl: fetchMock as typeof fetch,
    });

    const result = await provider.parseInput({
      providerPreset: 'openai',
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-4.1-mini',
      apiKey: 'sk-openai',
      timeoutMs: 10_000,
      enableStreaming: true,
      systemPrompt: 'system',
      userPrompt: 'user',
      schemaName: 'schema',
      schema: {
        type: 'object',
      },
    });

    expect(result).toMatchObject({
      surface: 'responses',
      rawResult: {
        unclassifiedText: 'stream',
      },
    });
  });

  it('uses chat completions as the official primary surface for DeepSeek', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      expect(url).toBe('https://api.deepseek.com/chat/completions');

      const body = JSON.parse(String(init?.body));
      if (Array.isArray(body.messages) && body.messages.length === 1) {
        expect(body).toMatchObject({
          model: 'deepseek-chat',
          messages: [{ role: 'user', content: 'ping' }],
          max_tokens: 1,
        });

        return createJsonResponse(200, {
          id: 'chatcmpl_deepseek_validate',
          choices: [],
        });
      }

      expect(body).toMatchObject({
        model: 'deepseek-chat',
        messages: [
          { role: 'system', content: 'system' },
          { role: 'user', content: 'user' },
        ],
        response_format: {
          type: 'json_object',
        },
      });

      return createJsonResponse(200, {
        id: 'chatcmpl_deepseek_parse',
        choices: [
          {
            index: 0,
            message: {
              role: 'assistant',
              content: STREAM_JSON,
            },
          },
        ],
      });
    });

    const provider = createOpenAICompatibleProvider({
      fetchImpl: fetchMock as typeof fetch,
    });

    const validateResult = await provider.validateConnection({
      providerPreset: 'deepseek',
      baseUrl: 'https://api.deepseek.com',
      model: 'deepseek-chat',
      apiKey: 'sk-deepseek',
      timeoutMs: 10_000,
    });

    const parseResult = await provider.parseInput({
      providerPreset: 'deepseek',
      baseUrl: 'https://api.deepseek.com',
      model: 'deepseek-chat',
      apiKey: 'sk-deepseek',
      timeoutMs: 10_000,
      enableStreaming: false,
      systemPrompt: 'system',
      userPrompt: 'user',
      schemaName: 'schema',
      schema: {
        type: 'object',
      },
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(validateResult).toMatchObject({
      surface: 'chat-completions',
      message: '连接成功',
    });
    expect(parseResult).toMatchObject({
      surface: 'chat-completions',
      message: '解析完成',
      rawResult: {
        unclassifiedText: 'stream',
      },
    });
  });

  it('normalizes response-body timeout errors for DeepSeek chat completions', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      expect(url).toBe('https://api.deepseek.com/chat/completions');

      const body = JSON.parse(String(init?.body));
      if (Array.isArray(body.messages) && body.messages.length === 1) {
        return createJsonResponse(200, {
          id: 'chatcmpl_deepseek_validate',
          choices: [],
        });
      }

      return {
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
      } as Response;
    });

    const provider = createOpenAICompatibleProvider({
      fetchImpl: fetchMock as typeof fetch,
    });

    await provider.validateConnection({
      providerPreset: 'deepseek',
      baseUrl: 'https://api.deepseek.com',
      model: 'deepseek-chat',
      apiKey: 'sk-deepseek',
      timeoutMs: 10_000,
    });

    await expect(provider.parseInput({
      providerPreset: 'deepseek',
      baseUrl: 'https://api.deepseek.com',
      model: 'deepseek-chat',
      apiKey: 'sk-deepseek',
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

  it('disables thinking mode for DeepSeek V4 parse requests', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      expect(url).toBe('https://api.deepseek.com/v1/chat/completions');

      const body = JSON.parse(String(init?.body));
      if (Array.isArray(body.messages) && body.messages.length === 1) {
        return createJsonResponse(200, {
          id: 'chatcmpl_deepseek_validate',
          choices: [],
        });
      }

      expect(body).toMatchObject({
        model: 'deepseek-v4-pro',
        response_format: {
          type: 'json_object',
        },
        thinking: {
          type: 'disabled',
        },
      });

      return createJsonResponse(200, {
        id: 'chatcmpl_deepseek_parse',
        choices: [
          {
            index: 0,
            message: {
              role: 'assistant',
              content: STREAM_JSON,
            },
          },
        ],
      });
    });

    const provider = createOpenAICompatibleProvider({
      fetchImpl: fetchMock as typeof fetch,
    });

    await provider.validateConnection({
      providerPreset: 'deepseek',
      baseUrl: 'https://api.deepseek.com/v1',
      model: 'deepseek-v4-pro',
      apiKey: 'sk-deepseek',
      timeoutMs: 10_000,
    });

    const result = await provider.parseInput({
      providerPreset: 'deepseek',
      baseUrl: 'https://api.deepseek.com/v1',
      model: 'deepseek-v4-pro',
      apiKey: 'sk-deepseek',
      timeoutMs: 10_000,
      enableStreaming: false,
      systemPrompt: 'system',
      userPrompt: 'user',
      schemaName: 'schema',
      schema: {
        type: 'object',
      },
    });

    expect(result).toMatchObject({
      surface: 'chat-completions',
      rawResult: {
        unclassifiedText: 'stream',
      },
    });
  });

  it('disables thinking mode for Kimi parse requests', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      expect(url).toBe('https://api.moonshot.ai/v1/chat/completions');

      const body = JSON.parse(String(init?.body));
      if (Array.isArray(body.messages) && body.messages.length === 1) {
        return createJsonResponse(200, {
          id: 'chatcmpl_kimi_validate',
          choices: [],
        });
      }

      expect(body).toMatchObject({
        model: 'kimi-k2-0905-preview',
        response_format: {
          type: 'json_object',
        },
        thinking: {
          type: 'disabled',
        },
      });

      return createJsonResponse(200, {
        id: 'chatcmpl_kimi_parse',
        choices: [
          {
            index: 0,
            message: {
              role: 'assistant',
              content: STREAM_JSON,
            },
          },
        ],
      });
    });

    const provider = createOpenAICompatibleProvider({
      fetchImpl: fetchMock as typeof fetch,
    });

    await provider.validateConnection({
      providerPreset: 'moonshot-kimi',
      baseUrl: 'https://api.moonshot.ai/v1',
      model: 'kimi-k2-0905-preview',
      apiKey: 'sk-kimi',
      timeoutMs: 10_000,
    });

    const result = await provider.parseInput({
      providerPreset: 'moonshot-kimi',
      baseUrl: 'https://api.moonshot.ai/v1',
      model: 'kimi-k2-0905-preview',
      apiKey: 'sk-kimi',
      timeoutMs: 10_000,
      enableStreaming: false,
      systemPrompt: 'system',
      userPrompt: 'user',
      schemaName: 'schema',
      schema: {
        type: 'object',
      },
    });

    expect(result).toMatchObject({
      surface: 'chat-completions',
      rawResult: {
        unclassifiedText: 'stream',
      },
    });
  });

  it('extracts JSON payloads from siliconflow chat completion wrappers', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      expect(url).toBe('https://api.siliconflow.com/v1/chat/completions');

      const body = JSON.parse(String(init?.body));
      if (Array.isArray(body.messages) && body.messages.length === 1) {
        return createJsonResponse(200, {
          id: 'chatcmpl_siliconflow_validate',
          choices: [],
        });
      }

      return createJsonResponse(200, {
        id: 'chatcmpl_siliconflow_parse',
        choices: [
          {
            index: 0,
            message: {
              role: 'assistant',
              content: `这里是整理结果：\n\`\`\`json\n${STREAM_JSON}\n\`\`\``,
            },
          },
        ],
      });
    });

    const provider = createOpenAICompatibleProvider({
      fetchImpl: fetchMock as typeof fetch,
    });

    await provider.validateConnection({
      providerPreset: 'siliconflow',
      baseUrl: 'https://api.siliconflow.com/v1',
      model: 'Qwen/Qwen3-8B',
      apiKey: 'sk-sf',
      timeoutMs: 10_000,
    });

    const result = await provider.parseInput({
      providerPreset: 'siliconflow',
      baseUrl: 'https://api.siliconflow.com/v1',
      model: 'Qwen/Qwen3-8B',
      apiKey: 'sk-sf',
      timeoutMs: 10_000,
      enableStreaming: false,
      systemPrompt: 'system',
      userPrompt: 'user',
      schemaName: 'schema',
      schema: {
        type: 'object',
      },
    });

    expect(result).toMatchObject({
      surface: 'chat-completions',
      rawResult: {
        unclassifiedText: 'stream',
      },
    });
  });
});

describe('openai-compatible provider reasoning effort', () => {
  it('injects reasoning_effort on chat-completions when explicitly selected for reasoning-capable preset', async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body));
      expect(body.reasoning_effort).toBe('high');
      expect(body.temperature).toBeUndefined();

      return createJsonResponse(200, {
        id: 'chatcmpl_effort',
        choices: [
          {
            index: 0,
            message: {
              role: 'assistant',
              content: STREAM_JSON,
            },
          },
        ],
      });
    });

    const provider = createOpenAICompatibleProvider({
      fetchImpl: fetchMock as typeof fetch,
    });

    const result = await provider.parseInput({
      providerPreset: 'deepseek',
      baseUrl: 'https://api.deepseek.com/v1',
      model: 'deepseek-v4-pro',
      apiKey: 'sk-ds',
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

    expect(result).toMatchObject({
      surface: 'chat-completions',
      rawResult: {
        unclassifiedText: 'stream',
      },
    });
  });

  it('lets an explicit reasoning effort override the automatic thinking disable', async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body));
      expect(body.reasoning_effort).toBe('medium');
      expect(body.thinking).toBeUndefined();

      return createJsonResponse(200, {
        id: 'chatcmpl_effort_override',
        choices: [
          {
            index: 0,
            message: {
              role: 'assistant',
              content: STREAM_JSON,
            },
          },
        ],
      });
    });

    const provider = createOpenAICompatibleProvider({
      fetchImpl: fetchMock as typeof fetch,
    });

    await provider.parseInput({
      providerPreset: 'deepseek',
      baseUrl: 'https://api.deepseek.com/v1',
      model: 'deepseek-v4-pro',
      apiKey: 'sk-deepseek',
      timeoutMs: 10_000,
      enableStreaming: false,
      reasoningEffort: 'medium',
      systemPrompt: 'system',
      userPrompt: 'user',
      schemaName: 'schema',
      schema: {
        type: 'object',
      },
    });
  });

  it('sends no reasoning parameters for default effort and keeps the thinking disable', async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body));
      expect(body).not.toHaveProperty('reasoning_effort');
      expect(body).not.toHaveProperty('reasoning');
      expect(body).toMatchObject({
        thinking: {
          type: 'disabled',
        },
      });

      return createJsonResponse(200, {
        id: 'chatcmpl_default_effort',
        choices: [
          {
            index: 0,
            message: {
              role: 'assistant',
              content: STREAM_JSON,
            },
          },
        ],
      });
    });

    const provider = createOpenAICompatibleProvider({
      fetchImpl: fetchMock as typeof fetch,
    });

    await provider.parseInput({
      providerPreset: 'deepseek',
      baseUrl: 'https://api.deepseek.com/v1',
      model: 'deepseek-v4-pro',
      apiKey: 'sk-deepseek',
      timeoutMs: 10_000,
      enableStreaming: false,
      reasoningEffort: 'default',
      systemPrompt: 'system',
      userPrompt: 'user',
      schemaName: 'schema',
      schema: {
        type: 'object',
      },
    });
  });

  it('maps an explicit effort to reasoning.effort on the Responses surface', async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body));
      expect(body.reasoning).toEqual({ effort: 'low' });

      return createEventStreamResponse([
        'event: response.output_text.delta',
        `data: ${JSON.stringify({ delta: STREAM_JSON })}`,
        '',
        'event: response.completed',
        'data: {"id":"resp_effort"}',
        '',
      ]);
    });

    const provider = createOpenAICompatibleProvider({
      fetchImpl: fetchMock as typeof fetch,
    });

    const result = await provider.parseInput({
      providerPreset: 'openai',
      baseUrl: 'https://api.openai.com/v1',
      model: 'o4-mini',
      apiKey: 'sk-openai',
      timeoutMs: 10_000,
      enableStreaming: false,
      reasoningEffort: 'low',
      systemPrompt: 'system',
      userPrompt: 'user',
      schemaName: 'schema',
      schema: {
        type: 'object',
      },
    });

    expect(result).toMatchObject({
      surface: 'responses',
      rawResult: {
        unclassifiedText: 'stream',
      },
    });
  });
});

describe('openai-compatible provider runChat', () => {
  it('sends plain chat completions with history and without response_format', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toBe('https://api.siliconflow.com/v1/chat/completions');

      const body = JSON.parse(String(init?.body));
      expect(body.response_format).toBeUndefined();
      expect(body.temperature).toBe(0.6);
      expect(body.max_tokens).toBe(8192);
      expect(body.messages).toEqual([
        { role: 'system', content: 'system-prompt' },
        { role: 'user', content: '你好' },
        { role: 'assistant', content: '你好呀。' },
        { role: 'user', content: '继续聊' },
      ]);

      return createJsonResponse(200, {
        id: 'chatcmpl_chat',
        choices: [
          {
            index: 0,
            message: {
              role: 'assistant',
              content: '好的，我们接着聊。',
            },
          },
        ],
      });
    });

    const provider = createOpenAICompatibleProvider({
      fetchImpl: fetchMock as typeof fetch,
    });

    const result = await provider.runChat({
      providerPreset: 'siliconflow',
      baseUrl: 'https://api.siliconflow.com/v1',
      model: 'Qwen/Qwen3-8B',
      apiKey: 'sk-sf',
      timeoutMs: 10_000,
      enableStreaming: false,
      systemPrompt: 'system-prompt',
      messages: [
        { role: 'user', content: '你好' },
        { role: 'assistant', content: '你好呀。' },
        { role: 'user', content: '继续聊' },
      ],
    });

    expect(result).toMatchObject({
      surface: 'chat-completions',
      message: '对话完成',
      text: '好的，我们接着聊。',
    });
  });

  it('accumulates plain text from chat-completions SSE streams', async () => {
    const fetchMock = vi.fn(async () => createEventStreamResponse([
      'data: {"choices":[{"delta":{"content":"你好"}}]}',
      '',
      'data: {"choices":[{"delta":{"content":"，我在。"}}]}',
      '',
      'data: [DONE]',
      '',
    ]));

    const provider = createOpenAICompatibleProvider({
      fetchImpl: fetchMock as typeof fetch,
    });

    const result = await provider.runChat({
      providerPreset: 'siliconflow',
      baseUrl: 'https://api.siliconflow.com/v1',
      model: 'Qwen/Qwen3-8B',
      apiKey: 'sk-sf',
      timeoutMs: 10_000,
      enableStreaming: true,
      systemPrompt: 'system-prompt',
      messages: [{ role: 'user', content: '你好' }],
    });

    expect(result.text).toBe('你好，我在。');
  });

  it('keeps reasoning effort and thinking-disable semantics for runChat', async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body));
      expect(body.reasoning_effort).toBeUndefined();
      expect(body.thinking).toEqual({ type: 'disabled' });

      return createJsonResponse(200, {
        choices: [{ message: { role: 'assistant', content: '好的。' } }],
      });
    });

    const provider = createOpenAICompatibleProvider({
      fetchImpl: fetchMock as typeof fetch,
    });

    await provider.runChat({
      providerPreset: 'deepseek',
      baseUrl: 'https://api.deepseek.com/v1',
      model: 'deepseek-v4-pro',
      apiKey: 'sk-deepseek',
      timeoutMs: 10_000,
      systemPrompt: 'system-prompt',
      messages: [{ role: 'user', content: '你好' }],
    });

    const explicitEffortMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body));
      expect(body.reasoning_effort).toBe('high');
      expect(body.thinking).toBeUndefined();

      return createJsonResponse(200, {
        choices: [{ message: { role: 'assistant', content: '好的。' } }],
      });
    });

    const explicitProvider = createOpenAICompatibleProvider({
      fetchImpl: explicitEffortMock as typeof fetch,
    });

    await explicitProvider.runChat({
      providerPreset: 'deepseek',
      baseUrl: 'https://api.deepseek.com/v1',
      model: 'deepseek-v4-pro',
      apiKey: 'sk-deepseek',
      timeoutMs: 10_000,
      reasoningEffort: 'high',
      systemPrompt: 'system-prompt',
      messages: [{ role: 'user', content: '你好' }],
    });
  });

  it('uses the responses surface without a text format for runChat', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toBe('https://api.openai.com/v1/responses');

      const body = JSON.parse(String(init?.body));
      expect(body.text).toBeUndefined();
      expect(body.input).toHaveLength(2);

      return createJsonResponse(200, {
        id: 'resp_chat',
        output_text: '你好呀，我在。',
      });
    });

    const provider = createOpenAICompatibleProvider({
      fetchImpl: fetchMock as typeof fetch,
    });

    const result = await provider.runChat({
      providerPreset: 'openai',
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-4.1-mini',
      apiKey: 'sk-openai',
      timeoutMs: 10_000,
      systemPrompt: 'system-prompt',
      messages: [{ role: 'user', content: '你好' }],
    });

    expect(result).toMatchObject({
      surface: 'responses',
      text: '你好呀，我在。',
    });
  });
});

describe('openai-compatible provider reasoning capture', () => {
  it('carries reasoning_content from chat-completions parse success', async () => {
    const fetchMock = vi.fn(async () => createJsonResponse(200, {
      choices: [{
        message: {
          role: 'assistant',
          content: STREAM_JSON,
          reasoning_content: '先识别录入意图',
        },
      }],
    }));

    const provider = createOpenAICompatibleProvider({
      fetchImpl: fetchMock as typeof fetch,
    });

    const result = await provider.parseInput({
      providerPreset: 'deepseek',
      baseUrl: 'https://api.deepseek.com/v1',
      model: 'deepseek-v4-flash',
      apiKey: 'sk-deepseek',
      timeoutMs: 10_000,
      enableStreaming: false,
      systemPrompt: 'system',
      userPrompt: 'user',
      schemaName: 'schema',
      schema: { type: 'object' },
    });

    expect(result.reasoning).toBe('先识别录入意图');
    expect(result).toMatchObject({
      surface: 'chat-completions',
      rawResult: {
        unclassifiedText: 'stream',
      },
    });
  });

  it('carries reasoning deltas from streaming runChat without polluting the text', async () => {
    const fetchMock = vi.fn(async () => createEventStreamResponse([
      'data: {"choices":[{"delta":{"reasoning_content":"用户在打招呼"}}]}',
      '',
      'data: {"choices":[{"delta":{"content":"你好"}}]}',
      '',
      'data: {"choices":[{"delta":{"reasoning_content":"，回复问候"}}]}',
      '',
      'data: {"choices":[{"delta":{"content":"，我在。"}}]}',
      '',
      'data: [DONE]',
      '',
    ]));

    const provider = createOpenAICompatibleProvider({
      fetchImpl: fetchMock as typeof fetch,
    });

    const result = await provider.runChat({
      providerPreset: 'siliconflow',
      baseUrl: 'https://api.siliconflow.com/v1',
      model: 'deepseek-ai/DeepSeek-R1',
      apiKey: 'sk-sf',
      timeoutMs: 10_000,
      enableStreaming: true,
      reasoningEffort: 'medium',
      systemPrompt: 'system-prompt',
      messages: [{ role: 'user', content: '你好' }],
    });

    expect(result.text).toBe('你好，我在。');
    expect(result.reasoning).toBe('用户在打招呼，回复问候');
  });
});

describe('openai-compatible provider true streaming deltas & split timeouts', () => {
  const CHAT_SSE_CHUNKS = [
    [
      'data: {"choices":[{"delta":{"reasoning_content":"先想"}}]}',
      '',
      '',
    ].join('\n'),
    [
      'data: {"choices":[{"delta":{"content":"分段"}}]}',
      '',
      '',
    ].join('\n'),
    [
      'data: {"choices":[{"delta":{"content":"回复"}}]}',
      '',
      'data: [DONE]',
      '',
    ].join('\n'),
  ];

  const createChunkedStreamResponse = async (chunks: string[], delayMs: number) => {
    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        for (const chunk of chunks) {
          await new Promise((resolve) => setTimeout(resolve, delayMs));
          controller.enqueue(encoder.encode(chunk));
        }
        controller.close();
      },
    });
    return new Response(stream, {
      status: 200,
      headers: { 'content-type': 'text/event-stream' },
    });
  };

  it('dispatches live text/reasoning deltas through the request-contract onDelta', async () => {
    const fetchMock = vi.fn(async () => createChunkedStreamResponse(CHAT_SSE_CHUNKS, 5));
    const provider = createOpenAICompatibleProvider({
      fetchImpl: fetchMock as typeof fetch,
    });

    const textDeltas: string[] = [];
    const reasoningDeltas: string[] = [];
    const result = await provider.runChat({
      providerPreset: 'deepseek',
      baseUrl: 'https://api.deepseek.com',
      model: 'deepseek-chat',
      apiKey: 'sk-relay',
      timeoutMs: 10_000,
      enableStreaming: true,
      systemPrompt: 'system',
      messages: [{ role: 'user', content: '你好' }],
      onDelta: {
        onTextDelta: (delta) => textDeltas.push(delta),
        onReasoningDelta: (delta) => reasoningDeltas.push(delta),
      },
    } as Parameters<typeof provider.runChat>[0]);

    expect(result.text).toBe('分段回复');
    expect(result.reasoning).toBe('先想');
    expect(textDeltas).toEqual(['分段', '回复']);
    expect(reasoningDeltas).toEqual(['先想']);
  });

  it('keeps onDelta silent when the request does not carry one (整段兜底)', async () => {
    const fetchMock = vi.fn(async () => createChunkedStreamResponse(CHAT_SSE_CHUNKS, 1));
    const provider = createOpenAICompatibleProvider({
      fetchImpl: fetchMock as typeof fetch,
    });

    const result = await provider.runChat({
      providerPreset: 'deepseek',
      baseUrl: 'https://api.deepseek.com',
      model: 'deepseek-chat',
      apiKey: 'sk-relay',
      timeoutMs: 10_000,
      enableStreaming: true,
      systemPrompt: 'system',
      messages: [{ role: 'user', content: '你好' }],
    });

    expect(result.text).toBe('分段回复');
  });

  it('reports timeout when the first byte never arrives within the first-byte budget', async () => {
    const fetchMock = vi.fn((_input: RequestInfo | URL, init?: RequestInit) => new Promise<Response>(
      (_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(init.signal?.reason ?? new Error('aborted'));
        });
      },
    ));
    const provider = createOpenAICompatibleProvider({
      fetchImpl: fetchMock as typeof fetch,
      streamTimeouts: { firstByteTimeoutMs: 30, chunkIntervalTimeoutMs: 5_000 },
    });

    await expect(provider.runChat({
      providerPreset: 'deepseek',
      baseUrl: 'https://api.deepseek.com',
      model: 'deepseek-chat',
      apiKey: 'sk-relay',
      timeoutMs: 10_000,
      enableStreaming: true,
      systemPrompt: 'system',
      messages: [{ role: 'user', content: '你好' }],
    })).rejects.toThrow('timeout');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('does not kill a long streaming turn when chunks keep arriving (间隔超时语义)', async () => {
    // 语义按比例缩放：慢首包贴近首字节预算 + 持续 chunk 总时长远超首字节预算，
    // 只要 chunk 间隔小于间隔预算就不误杀（对应首包 5s + 持续 60s 的真实场景）。
    const fetchMock = vi.fn(async () => createChunkedStreamResponse(CHAT_SSE_CHUNKS, 30));
    const provider = createOpenAICompatibleProvider({
      fetchImpl: fetchMock as typeof fetch,
      streamTimeouts: { firstByteTimeoutMs: 20, chunkIntervalTimeoutMs: 5_000 },
    });

    const result = await provider.runChat({
      providerPreset: 'deepseek',
      baseUrl: 'https://api.deepseek.com',
      model: 'deepseek-chat',
      apiKey: 'sk-relay',
      timeoutMs: 10_000,
      enableStreaming: true,
      systemPrompt: 'system',
      messages: [{ role: 'user', content: '你好' }],
    });

    expect(result.text).toBe('分段回复');
  });

  it('aborts mid-stream when the chunk interval budget is exceeded', async () => {
    const encoder = new TextEncoder();
    // 模拟真实 fetch 语义：signal 中断会立即让 body 流出错（挂起的 read 随之拒绝）。
    const fetchMock = vi.fn((_input: RequestInfo | URL, init?: RequestInit) => {
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(encoder.encode(CHAT_SSE_CHUNKS[0]));
          init?.signal?.addEventListener('abort', () => {
            controller.error(init.signal?.reason ?? new Error('aborted'));
          });
        },
      });
      return Promise.resolve(new Response(body, {
        status: 200,
        headers: { 'content-type': 'text/event-stream' },
      }));
    });
    const provider = createOpenAICompatibleProvider({
      fetchImpl: fetchMock as typeof fetch,
      streamTimeouts: { firstByteTimeoutMs: 5_000, chunkIntervalTimeoutMs: 30 },
    });

    await expect(provider.runChat({
      providerPreset: 'deepseek',
      baseUrl: 'https://api.deepseek.com',
      model: 'deepseek-chat',
      apiKey: 'sk-relay',
      timeoutMs: 10_000,
      enableStreaming: true,
      systemPrompt: 'system',
      messages: [{ role: 'user', content: '你好' }],
    })).rejects.toThrow('timeout');
  });

  it('throws ProviderRunCancelledError instead of timeout when external signal aborts non-streaming and streaming calls', async () => {
    const controller = new AbortController();
    const fetchMock = vi.fn((_input: RequestInfo | URL, init?: RequestInit) => new Promise<Response>(
      (_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          const abortErr = new Error('The operation was aborted');
          abortErr.name = 'AbortError';
          reject(abortErr);
        });
      },
    ));
    const provider = createOpenAICompatibleProvider({
      fetchImpl: fetchMock as typeof fetch,
    });

    const pending = provider.parseInput({
      providerPreset: 'openai',
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-4.1-mini',
      apiKey: 'sk-openai',
      timeoutMs: 10_000,
      enableStreaming: false,
      signal: controller.signal,
      systemPrompt: 'system',
      userPrompt: 'user',
      schemaName: 'schema',
      schema: { type: 'object' },
    });

    controller.abort();
    await expect(pending).rejects.toBeInstanceOf(ProviderRunCancelledError);
    // 手动取消不得触发 fallback 二次请求。
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('aborts mid-stream reading with ProviderRunCancelledError when external signal aborts', async () => {
    const controller = new AbortController();
    const encoder = new TextEncoder();
    const fetchMock = vi.fn(async () => {
      const body = new ReadableStream<Uint8Array>({
        start(streamController) {
          streamController.enqueue(encoder.encode(CHAT_SSE_CHUNKS[0]));
        },
      });
      return new Response(body, {
        status: 200,
        headers: { 'content-type': 'text/event-stream' },
      });
    });
    const provider = createOpenAICompatibleProvider({
      fetchImpl: fetchMock as typeof fetch,
      streamTimeouts: { firstByteTimeoutMs: 5_000, chunkIntervalTimeoutMs: 5_000 },
    });

    const pending = provider.runChat({
      providerPreset: 'deepseek',
      baseUrl: 'https://api.deepseek.com',
      model: 'deepseek-chat',
      apiKey: 'sk-relay',
      timeoutMs: 10_000,
      enableStreaming: true,
      signal: controller.signal,
      systemPrompt: 'system',
      messages: [{ role: 'user', content: '你好' }],
    });

    await new Promise((resolve) => setTimeout(resolve, 10));
    controller.abort();
    await expect(pending).rejects.toBeInstanceOf(ProviderRunCancelledError);
  });

  it('strips leaked orphan </think> reasoning prefix from runAgentStep text without DSML tags (ISS-050)', async () => {
    const fetchMock = vi.fn(async () => createEventStreamResponse([
      'data: {"choices":[{"delta":{"content":"内部思考过程。"}}]}\n\n',
      'data: {"choices":[{"delta":{"content":"</think>| 项目 | 值 |\\n| --- | --- |\\n| 起床 | 07:00 |"}}]}\n\n',
      'data: [DONE]\n\n',
    ]));

    const provider = createOpenAICompatibleProvider({
      fetchImpl: fetchMock as typeof fetch,
    });

    const result = await provider.runAgentStep({
      providerPreset: 'siliconflow',
      baseUrl: 'https://api.siliconflow.cn/v1',
      model: 'deepseek-ai/DeepSeek-V4.1-Flash',
      apiKey: 'sk-test',
      timeoutMs: 10_000,
      enableStreaming: true,
      messages: [{ role: 'user', content: '给我一个两行表格' }],
      tools: [],
    });

    expect(result.text).toBe('| 项目 | 值 |\n| --- | --- |\n| 起床 | 07:00 |');
    expect(result.text).not.toContain('</think>');
    expect(result.text).not.toContain('内部思考过程');
  });

  it('redacts raw apiKey from HTTP and network errors across all openai-compatible endpoints (BUG-03b)', async () => {
    const rawKey = 'custom-opaque-secret-token-99887766';
    const errorResponse = () =>
      new Response(
        JSON.stringify({
          error: { message: `Unauthorized credential rejected: ${rawKey}` },
        }),
        {
          status: 401,
          headers: { 'content-type': 'application/json' },
        },
      );

    const provider = createOpenAICompatibleProvider({
      fetchImpl: vi.fn(async () => errorResponse()) as typeof fetch,
    });

    await expect(provider.listModels({
      providerPreset: 'openai',
      baseUrl: 'https://api.openai.com/v1',
      apiKey: rawKey,
      timeoutMs: 10_000,
    })).rejects.toMatchObject({
      statusCode: 401,
      message: expect.not.stringContaining(rawKey),
    });

    await expect(provider.validateConnection({
      providerPreset: 'openai',
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-4.1-mini',
      apiKey: rawKey,
      timeoutMs: 10_000,
    })).rejects.toMatchObject({
      statusCode: 401,
      message: expect.not.stringContaining(rawKey),
    });

    // validateConnection fallback path also redacts apiKey
    const fallbackErrorProvider = createOpenAICompatibleProvider({
      fetchImpl: vi.fn()
        .mockResolvedValueOnce(new Response(JSON.stringify({ error: { message: `bad primary ${rawKey}` } }), { status: 404 }))
        .mockResolvedValueOnce(new Response(JSON.stringify({ error: { message: `bad fallback ${rawKey}` } }), { status: 403 })) as typeof fetch,
    });
    await expect(fallbackErrorProvider.validateConnection({
      providerPreset: 'custom-openai-compatible',
      baseUrl: 'https://relay.example.com/v1',
      model: 'relay-model',
      apiKey: rawKey,
      timeoutMs: 10_000,
    })).rejects.toMatchObject({
      statusCode: 403,
      message: expect.not.stringContaining(rawKey),
    });

    await expect(provider.parseInput({
      providerPreset: 'openai',
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-4.1-mini',
      apiKey: rawKey,
      timeoutMs: 10_000,
      enableStreaming: false,
      systemPrompt: 'sys',
      userPrompt: 'usr',
      schemaName: 'schema',
      schema: { type: 'object' },
    })).rejects.toMatchObject({
      statusCode: 401,
      message: expect.not.stringContaining(rawKey),
    });

    await expect(provider.runChat({
      providerPreset: 'openai',
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-4.1-mini',
      apiKey: rawKey,
      timeoutMs: 10_000,
      enableStreaming: false,
      systemPrompt: 'sys',
      messages: [{ role: 'user', content: 'hi' }],
    })).rejects.toMatchObject({
      statusCode: 401,
      message: expect.not.stringContaining(rawKey),
    });

    await expect(provider.runAgentStep!({
      providerPreset: 'deepseek',
      baseUrl: 'https://api.deepseek.com',
      model: 'deepseek-chat',
      apiKey: rawKey,
      timeoutMs: 10_000,
      enableStreaming: false,
      systemPrompt: 'sys',
      messages: [{ role: 'user', content: 'hi' }],
      tools: [],
    })).rejects.toMatchObject({
      statusCode: 401,
      message: expect.not.stringContaining(rawKey),
    });

    // Network error never leaks raw apiKey either
    const networkFailProvider = createOpenAICompatibleProvider({
      fetchImpl: vi.fn(async () => {
        throw new Error(`ECONNRESET while sending ${rawKey}`);
      }) as typeof fetch,
    });
    await expect(networkFailProvider.runAgentStep!({
      providerPreset: 'deepseek',
      baseUrl: 'https://api.deepseek.com',
      model: 'deepseek-chat',
      apiKey: rawKey,
      timeoutMs: 10_000,
      enableStreaming: true,
      systemPrompt: 'sys',
      messages: [{ role: 'user', content: 'hi' }],
      tools: [],
    })).rejects.toThrow(/^network:/);
  });

  it('does not clamp streaming totalDeadlineSignal to a 30s non-streaming timeout so 40s TTFB and 45s chunk-gap take effect', async () => {
    // 1. Default streaming floor never clamps 30s non-streaming timeout below 40s TTFB + 45s chunk gap / 120s floor
    expect(resolveStreamingTotalDeadlineMs(30_000)).toBeGreaterThanOrEqual(
      Math.max(STREAM_TOTAL_DEADLINE_TIMEOUT_MS, STREAM_FIRST_BYTE_TIMEOUT_MS + STREAM_CHUNK_INTERVAL_TIMEOUT_MS),
    );
    expect(resolveStreamingTotalDeadlineMs(180_000)).toBe(180_000);

    // 2. Runtime behavior: slow first byte (55ms) + chunks (40ms apart) exceed a 30ms non-streaming timeoutMs,
    //    but remain within firstByteTimeoutMs (120ms) and chunkIntervalTimeoutMs (120ms) -> must succeed!
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(resolve, 55);
        init?.signal?.addEventListener('abort', () => {
          clearTimeout(timer);
          reject(init.signal?.reason ?? new Error('aborted'));
        }, { once: true });
      });
      return createChunkedStreamResponse(CHAT_SSE_CHUNKS, 35);
    });

    const provider = createOpenAICompatibleProvider({
      fetchImpl: fetchMock as typeof fetch,
      streamTimeouts: {
        firstByteTimeoutMs: 600,
        chunkIntervalTimeoutMs: 600,
      },
    });

    const result = await provider.runAgentStep!({
      providerPreset: 'deepseek',
      baseUrl: 'https://api.deepseek.com',
      model: 'deepseek-reasoner',
      apiKey: 'sk-relay',
      timeoutMs: 30,
      enableStreaming: true,
      systemPrompt: 'sys',
      messages: [{ role: 'user', content: '你好' }],
      tools: [],
    });

    expect(result.text).toBe('分段回复');
    expect(result.reasoning).toBe('先想');

    // Also test custom-openai-compatible primary Responses surface with Responses SSE
    const responsesChunks = [
      'event: response.reasoning_summary_text.delta\ndata: {"delta":"思考中"}\n\n',
      'event: response.output_text.delta\ndata: {"delta":"响应"}\n\n',
      'event: response.output_text.delta\ndata: {"delta":"完成"}\n\n',
      'event: response.completed\ndata: {"type":"response.completed","response":{}}\n\n',
    ];
    const responsesFetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(resolve, 55);
        init?.signal?.addEventListener('abort', () => {
          clearTimeout(timer);
          reject(init.signal?.reason ?? new Error('aborted'));
        }, { once: true });
      });
      return createChunkedStreamResponse(responsesChunks, 35);
    });
    const responsesProvider = createOpenAICompatibleProvider({
      fetchImpl: responsesFetchMock as typeof fetch,
      streamTimeouts: {
        firstByteTimeoutMs: 600,
        chunkIntervalTimeoutMs: 600,
      },
    });
    const responsesResult = await responsesProvider.runAgentStep!({
      providerPreset: 'custom-openai-compatible',
      baseUrl: 'https://relay.example.com/v1',
      model: 'deepseek-reasoner',
      apiKey: 'sk-relay',
      timeoutMs: 30,
      enableStreaming: true,
      systemPrompt: 'sys',
      messages: [{ role: 'user', content: '你好' }],
      tools: [],
    });
    expect(responsesResult.text).toBe('响应完成');
    expect(responsesResult.reasoning).toBe('思考中');
  });

  it('retries once on transient pre-response transport/socket errors (ECONNRESET / fetch failed) and never retries when aborted or on generic errors', async () => {
    expect(isTransientNetworkError(new Error('read ECONNRESET'))).toBe(true);
    expect(isTransientNetworkError(new Error('socket hang up'))).toBe(true);
    expect(isTransientNetworkError(new Error('other side closed'))).toBe(true);
    expect(
      isTransientNetworkError(
        Object.assign(new TypeError('fetch failed'), {
          cause: { code: 'UND_ERR_SOCKET', message: 'terminated' },
        }),
      ),
    ).toBe(true);
    expect(isTransientNetworkError(new Error('generic offline failure'))).toBe(false);

    // 1. ECONNRESET on first streaming call retries once and succeeds without duplicate deltas
    let econnCalls = 0;
    const econnDeltas: string[] = [];
    const econnFetchMock = vi.fn(async () => {
      econnCalls += 1;
      if (econnCalls === 1) {
        throw Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' });
      }
      return createEventStreamResponse([
        'data: {"choices":[{"delta":{"content":"重连成功"}}]}',
        '',
        'data: [DONE]',
        '',
      ]);
    });
    const econnProvider = createOpenAICompatibleProvider({
      fetchImpl: econnFetchMock as typeof fetch,
    });
    const econnResult = await econnProvider.runAgentStep!({
      providerPreset: 'deepseek',
      baseUrl: 'https://api.deepseek.com',
      model: 'deepseek-chat',
      apiKey: 'sk-deepseek',
      timeoutMs: 10_000,
      enableStreaming: true,
      systemPrompt: 'sys',
      messages: [{ role: 'user', content: 'hi' }],
      tools: [],
      onDelta: {
        onTextDelta: (chunk) => econnDeltas.push(chunk),
      },
    });
    expect(econnFetchMock).toHaveBeenCalledTimes(2);
    expect(econnResult.text).toBe('重连成功');
    expect(econnDeltas.join('')).toBe('重连成功');

    // 2. TypeError('fetch failed') with nested cause retries once and succeeds
    let fetchFailCalls = 0;
    const fetchFailMock = vi.fn(async () => {
      fetchFailCalls += 1;
      if (fetchFailCalls === 1) {
        const err = new TypeError('fetch failed');
        (err as { cause?: unknown }).cause = { code: 'UND_ERR_SOCKET' };
        throw err;
      }
      return createJsonResponse(200, {
        choices: [{ message: { role: 'assistant', content: '恢复成功' }, finish_reason: 'stop' }],
      });
    });
    const fetchFailProvider = createOpenAICompatibleProvider({
      fetchImpl: fetchFailMock as typeof fetch,
    });
    const fetchFailResult = await fetchFailProvider.runAgentStep!({
      providerPreset: 'deepseek',
      baseUrl: 'https://api.deepseek.com',
      model: 'deepseek-chat',
      apiKey: 'sk-deepseek',
      timeoutMs: 10_000,
      enableStreaming: false,
      systemPrompt: 'sys',
      messages: [{ role: 'user', content: 'hi' }],
      tools: [],
    });
    expect(fetchFailMock).toHaveBeenCalledTimes(2);
    expect(fetchFailResult.text).toBe('恢复成功');

    // 3. Non-transient generic error does NOT retry (single fetch call)
    const genericFetchMock = vi.fn(async () => {
      throw new Error('unexpected custom failure');
    });
    const genericProvider = createOpenAICompatibleProvider({
      fetchImpl: genericFetchMock as typeof fetch,
    });
    await expect(genericProvider.runAgentStep!({
      providerPreset: 'deepseek',
      baseUrl: 'https://api.deepseek.com',
      model: 'deepseek-chat',
      apiKey: 'sk-deepseek',
      timeoutMs: 10_000,
      enableStreaming: true,
      systemPrompt: 'sys',
      messages: [{ role: 'user', content: 'hi' }],
      tools: [],
    })).rejects.toThrow('network:chat-completions');
    expect(genericFetchMock).toHaveBeenCalledTimes(1);

    // 4. Aborting during the transient retry backoff cancels immediately without a second fetch
    const abortController = new AbortController();
    const abortedFetchMock = vi.fn(async () => {
      setTimeout(() => abortController.abort(), 30);
      throw new Error('read ECONNRESET');
    });
    const abortedProvider = createOpenAICompatibleProvider({
      fetchImpl: abortedFetchMock as typeof fetch,
    });
    await expect(abortedProvider.runAgentStep!({
      providerPreset: 'deepseek',
      baseUrl: 'https://api.deepseek.com',
      model: 'deepseek-chat',
      apiKey: 'sk-deepseek',
      timeoutMs: 10_000,
      enableStreaming: true,
      signal: abortController.signal,
      systemPrompt: 'sys',
      messages: [{ role: 'user', content: 'hi' }],
      tools: [],
    })).rejects.toBeInstanceOf(ProviderRunCancelledError);
    expect(abortedFetchMock).toHaveBeenCalledTimes(1);
  });

  it('AI-007 & AI-061 & AI-149 & AI-186: blocks DNS-resolved private hosts, preserves query strings, cancels 3xx bodies, distinguishes readBoundedJsonBody errors, and reacts to totalDeadlineSignal', async () => {
    expect(joinEndpointPath('https://my.openai.azure.com/openai/deployments/d1?api-version=2025-01-01#h', '/responses')).toBe(
      'https://my.openai.azure.com/openai/deployments/d1/responses?api-version=2025-01-01',
    );

    const fetchMock = vi.fn();
    await expect(postJson(
      fetchMock as typeof fetch,
      'https://127.0.0.1.nip.io/v1/responses',
      {},
      {},
      5000,
      'responses',
      undefined,
      undefined,
      undefined,
      { lookupHost: async () => [{ address: '127.0.0.1', family: 4 }] },
    )).rejects.toThrow('已拦截');
    expect(fetchMock).not.toHaveBeenCalled();

    const cancelMock = vi.fn(async () => undefined);
    await expect(getJson(
      vi.fn(async () => ({
        status: 302,
        ok: false,
        headers: new Headers({ location: 'https://evil.example' }),
        body: { cancel: cancelMock },
      } as unknown as Response)) as typeof fetch,
      'https://api.openai.com/v1/models',
      {},
      5000,
      'responses',
    )).rejects.toMatchObject({ statusCode: 302 });
    expect(cancelMock).toHaveBeenCalledTimes(1);

    const oversizeRes = new Response('a'.repeat(200), { status: 200 });
    await expect(readBoundedJsonBody(oversizeRes, 50)).rejects.toThrow('过大');

    const badJsonRes = new Response('{not-json', { status: 200 });
    await expect(readBoundedJsonBody(badJsonRes, 500)).rejects.toThrow('bad-response');

    const totalController = new AbortController();
    const hangingReader = {
      read: vi.fn(() => new Promise<ReadableStreamReadResult<Uint8Array>>(() => {})),
      cancel: vi.fn(async () => undefined),
      releaseLock: vi.fn(),
    };
    const streamRes = {
      body: { getReader: () => hangingReader },
    } as unknown as Response;
    const timeout = createStreamTimeoutController({ firstByteTimeoutMs: 5_000, chunkIntervalTimeoutMs: 5_000 });
    setTimeout(() => totalController.abort(new Error('deadline')), 20);
    await expect(consumeStreamingBody(streamRes, {
      timeout,
      totalDeadlineSignal: totalController.signal,
      onChunkText: () => {},
      onEnd: () => {},
    })).rejects.toThrow('timeout');
    expect(hangingReader.cancel).toHaveBeenCalled();
    expect(hangingReader.releaseLock).toHaveBeenCalled();
  });

  it('AI-060 & AI-008: routes DashScope enable_thinking, skips disabling Kimi thinking/R1, and redacts SSE error events with apiKey', async () => {
    const capturedBodies: Array<Record<string, unknown>> = [];
    const capturedUrls: string[] = [];
    const provider = createOpenAICompatibleProvider({
      fetchImpl: vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        capturedUrls.push(String(input));
        capturedBodies.push(JSON.parse(String(init?.body)));
        return createJsonResponse(200, {
          output_text: 'ok',
          choices: [{ message: { role: 'assistant', content: 'ok' } }],
        });
      }) as typeof fetch,
    });

    await provider.runChat({
      providerPreset: 'dashscope-qwen',
      baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
      model: 'qwen-plus',
      apiKey: 'sk-qwen',
      timeoutMs: 10_000,
      reasoningEffort: 'high',
      systemPrompt: 'sys',
      messages: [{ role: 'user', content: 'hi' }],
    });
    expect(capturedUrls[0]).toContain('/responses');
    // LLM-10: enable_thinking 仅属于 chat-completions，不得混入 /responses。
    expect(capturedBodies[0]?.enable_thinking).toBeUndefined();
    expect(capturedBodies[0]?.reasoning_effort).toBeUndefined();

    await provider.runChat({
      providerPreset: 'moonshot-kimi',
      baseUrl: 'https://api.moonshot.cn/v1',
      model: 'kimi-k2-thinking',
      apiKey: 'sk-kimi',
      timeoutMs: 10_000,
      systemPrompt: 'sys',
      messages: [{ role: 'user', content: 'hi' }],
    });
    expect(capturedBodies[1]?.thinking).toBeUndefined();

    await provider.runChat({
      providerPreset: 'siliconflow',
      baseUrl: 'https://api.siliconflow.cn/v1',
      model: 'deepseek-ai/DeepSeek-R1',
      apiKey: 'sk-sf',
      timeoutMs: 10_000,
      systemPrompt: 'sys',
      messages: [{ role: 'user', content: 'hi' }],
    });
    expect(capturedBodies[2]?.thinking).toBeUndefined();
    expect(capturedBodies[2]?.enable_thinking).toBeUndefined();

    const secretKey = 'sk-sse-raw-secret-999888777';
    const sseFailProvider = createOpenAICompatibleProvider({
      fetchImpl: vi.fn(async () => createEventStreamResponse([
        'event: error',
        `data: {"error":{"message":"echoed ${secretKey}"}}`,
        '',
      ])) as typeof fetch,
    });
    await expect(sseFailProvider.runChat({
      providerPreset: 'deepseek',
      baseUrl: 'https://api.deepseek.com/v1',
      model: 'deepseek-chat',
      apiKey: secretKey,
      timeoutMs: 10_000,
      enableStreaming: true,
      systemPrompt: 'sys',
      messages: [{ role: 'user', content: 'hi' }],
    })).rejects.toMatchObject({
      message: expect.not.stringContaining(secretKey),
    });
  });

  it('LM-034: honors explicit totalDeadlineTimeoutMs on streaming runAgentStep instead of inflating to the 120s floor', async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(resolve, 200);
        init?.signal?.addEventListener('abort', () => {
          clearTimeout(timer);
          reject(init.signal?.reason ?? new Error('aborted'));
        }, { once: true });
      });
      return createChunkedStreamResponse(CHAT_SSE_CHUNKS, 10);
    });

    const provider = createOpenAICompatibleProvider({
      fetchImpl: fetchMock as typeof fetch,
      streamTimeouts: {
        firstByteTimeoutMs: 5_000,
        chunkIntervalTimeoutMs: 5_000,
      },
    });

    await expect(
      provider.runAgentStep!({
        providerPreset: 'deepseek',
        baseUrl: 'https://api.deepseek.com',
        model: 'deepseek-chat',
        apiKey: 'sk-relay',
        timeoutMs: 50,
        totalDeadlineTimeoutMs: 50,
        enableStreaming: true,
        systemPrompt: 'sys',
        messages: [{ role: 'user', content: '你好' }],
        tools: [],
      }),
    ).rejects.toThrow(/timeout/i);
  });

  it('LLM-05 / LLM-07 / LLM-09 / LLM-11 / LLM-12 / LLM-13 / LLM-23 / LLM-27 regression checks', async () => {
    // LLM-05: chat-completions parseInput injects detailed JSON schema into systemPrompt
    let capturedSystem = '';
    const schemaProvider = createOpenAICompatibleProvider({
      fetchImpl: vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body));
        capturedSystem = body.messages[0].content;
        return createJsonResponse(200, {
          choices: [{ message: { role: 'assistant', content: '{"ok":true}' } }],
        });
      }) as typeof fetch,
    });
    await schemaProvider.parseInput({
      providerPreset: 'deepseek',
      baseUrl: 'https://api.deepseek.com/v1',
      model: 'deepseek-chat',
      apiKey: 'sk-ds',
      timeoutMs: 10_000,
      systemPrompt: 'sys',
      userPrompt: 'usr',
      schemaName: 'demo_schema',
      schema: {
        type: 'object',
        properties: { ok: { type: 'boolean' } },
        required: ['ok'],
      },
    });
    expect(capturedSystem).toContain('demo_schema');
    expect(capturedSystem).toContain('"ok":{"type":"boolean"}');

    // LLM-07: schema/param validation 400 must NOT trigger XML fallback; genuine unsupported MUST
    expect(
      isNativeToolUnsupportedHttpError(
        new ProviderValidationHttpError(400, "Invalid 'tools[0].function.name': Expected '^[a-zA-Z0-9_-]+$'.", 'chat-completions'),
        true,
      ),
    ).toBe(false);
    expect(
      isNativeToolUnsupportedHttpError(
        new ProviderValidationHttpError(400, 'Invalid schema for function create_task: missing required property', 'responses'),
        true,
      ),
    ).toBe(false);
    expect(
      isNativeToolUnsupportedHttpError(
        new ProviderValidationHttpError(400, 'Tools are not supported by this model', 'responses'),
        true,
      ),
    ).toBe(true);

    // LLM-09: bounded 429/502/503 retry + Retry-After capping on getJson and postJson
    expect(parseRetryAfterMs('120')).toBe(5_000);
    expect(parseRetryAfterMs('0')).toBe(0);
    let getAttempts = 0;
    const retriedGet = await getJson(
      vi.fn(async () => {
        getAttempts += 1;
        if (getAttempts === 1) {
          return new Response('rate limit', { status: 429, headers: { 'Retry-After': '0' } });
        }
        return createJsonResponse(200, { data: [{ id: 'm1' }] });
      }) as typeof fetch,
      'https://api.openai.com/v1/models',
      { Authorization: 'Bearer sk-x' },
      5_000,
      'responses',
    );
    expect(retriedGet.status).toBe(200);
    expect(getAttempts).toBe(2);

    let postAttempts = 0;
    const retriedPost = await postJson(
      vi.fn(async () => {
        postAttempts += 1;
        if (postAttempts === 1) {
          return new Response('bad gateway', { status: 502 });
        }
        return createJsonResponse(200, { ok: true });
      }) as typeof fetch,
      'https://api.openai.com/v1/responses',
      { Authorization: 'Bearer sk-x' },
      { ping: true },
      5_000,
      'responses',
    );
    expect(retriedPost.status).toBe(200);
    expect(postAttempts).toBe(2);

    // LLM-09 + LLM-23: validateConnection falls back on 502/403 and respects abort signal
    const cancelDuringValidate = new AbortController();
    const validateFetch = vi.fn(async () => {
      cancelDuringValidate.abort();
      return createJsonResponse(404, { error: { message: 'not found' } });
    });
    const validateProvider = createOpenAICompatibleProvider({ fetchImpl: validateFetch as typeof fetch });
    await expect(
      validateProvider.validateConnection({
        providerPreset: 'custom-openai-compatible',
        baseUrl: 'https://relay-abort.example.com/v1',
        model: 'm',
        apiKey: 'sk-x',
        timeoutMs: 5_000,
        signal: cancelDuringValidate.signal,
      }),
    ).rejects.toThrow();
    expect(validateFetch).toHaveBeenCalledTimes(1);

    // LLM-11: SiliconFlow Thinking models must not get enable_thinking: false
    // LLM-12: deepseek-chat keeps temperature when reasoningEffort is default; Responses runChat forwards temperature
    const seenBodies: Array<Record<string, unknown>> = [];
    const paramsProvider = createOpenAICompatibleProvider({
      fetchImpl: vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
        seenBodies.push(JSON.parse(String(init?.body)));
        return createJsonResponse(200, {
          output_text: 'ok',
          choices: [{ message: { role: 'assistant', content: 'ok' } }],
        });
      }) as typeof fetch,
    });
    await paramsProvider.runChat({
      providerPreset: 'siliconflow',
      baseUrl: 'https://api.siliconflow.cn/v1',
      model: 'Qwen/Qwen3-235B-A22B-Thinking-2507',
      apiKey: 'sk-sf',
      timeoutMs: 5_000,
      systemPrompt: 'sys',
      messages: [{ role: 'user', content: 'hi' }],
    });
    expect(seenBodies[0].enable_thinking).toBeUndefined();

    await paramsProvider.runChat({
      providerPreset: 'deepseek',
      baseUrl: 'https://api.deepseek.com/v1',
      model: 'deepseek-chat',
      apiKey: 'sk-ds',
      timeoutMs: 5_000,
      temperature: 0.4,
      systemPrompt: 'sys',
      messages: [{ role: 'user', content: 'hi' }],
    });
    expect(seenBodies[1].temperature).toBe(0.4);

    await paramsProvider.runChat({
      providerPreset: 'openai',
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-4.1-mini',
      apiKey: 'sk-oa',
      timeoutMs: 5_000,
      temperature: 0.25,
      systemPrompt: 'sys',
      messages: [{ role: 'user', content: 'hi' }],
    });
    expect(seenBodies[2].temperature).toBe(0.25);

    // LLM-13: streaming chat-completions retries without stream_options when gateway returns 400
    const streamOptBodies: Array<Record<string, unknown>> = [];
    const streamOptProvider = createOpenAICompatibleProvider({
      fetchImpl: vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
        streamOptBodies.push(JSON.parse(String(init?.body)));
        if (streamOptBodies.length === 1) {
          return createJsonResponse(400, { error: { message: 'Unknown parameter: stream_options' } });
        }
        return createEventStreamResponse([
          'data: {"choices":[{"delta":{"content":"ok"},"finish_reason":"stop"}]}',
          '',
          'data: [DONE]',
          '',
        ]);
      }) as typeof fetch,
    });
    const streamStep = await streamOptProvider.runAgentStep!({
      providerPreset: 'deepseek',
      baseUrl: 'https://api.deepseek.com/v1',
      model: 'deepseek-chat',
      apiKey: 'sk-ds',
      timeoutMs: 5_000,
      enableStreaming: true,
      systemPrompt: 'sys',
      messages: [{ role: 'user', content: 'hi' }],
      tools: [],
    });
    expect(streamStep.text).toBe('ok');
    expect(streamOptBodies[0].stream_options).toEqual({ include_usage: true });
    expect(streamOptBodies[1].stream_options).toBeUndefined();

    // LLM-27: createStreamTimeoutController ignores onHeaders/onChunk after dispose
    const setTimeoutSpy = vi.fn(() => 1 as unknown as ReturnType<typeof setTimeout>);
    const clearTimeoutSpy = vi.fn();
    const ctrl = createStreamTimeoutController({
      firstByteTimeoutMs: 100,
      chunkIntervalTimeoutMs: 100,
      setTimeoutImpl: setTimeoutSpy as unknown as typeof setTimeout,
      clearTimeoutImpl: clearTimeoutSpy as unknown as typeof clearTimeout,
    });
    ctrl.dispose();
    const callsAfterDispose = setTimeoutSpy.mock.calls.length;
    ctrl.onHeaders();
    ctrl.onChunk();
    expect(setTimeoutSpy).toHaveBeenCalledTimes(callsAfterDispose);

    // LLM-27: GET /models error reports preset primarySurface instead of hardcoded 'responses'
    const modelsFailProvider = createOpenAICompatibleProvider({
      fetchImpl: vi.fn(async () => createJsonResponse(401, { error: { message: 'bad key' } })) as typeof fetch,
    });
    await expect(
      modelsFailProvider.listModels({
        providerPreset: 'deepseek',
        baseUrl: 'https://api.deepseek.com/v1',
        apiKey: 'sk-ds',
        timeoutMs: 5_000,
      }),
    ).rejects.toMatchObject({ surface: 'chat-completions', statusCode: 401 });
  });

  it('enforces timeoutMs in validateConnection even when an external AbortSignal is provided', async () => {
    const externalController = new AbortController();
    const stalledFetch = vi.fn((_input: RequestInfo | URL, init?: RequestInit) => new Promise<Response>(
      (_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(init.signal?.reason ?? Object.assign(new Error('timeout'), { name: 'TimeoutError' }));
        }, { once: true });
      },
    ));
    const provider = createOpenAICompatibleProvider({ fetchImpl: stalledFetch as typeof fetch });

    await expect(provider.validateConnection({
      providerPreset: 'deepseek',
      baseUrl: 'https://api.deepseek.com/v1',
      model: 'deepseek-chat',
      apiKey: 'sk-ds',
      timeoutMs: 30,
      signal: externalController.signal,
    })).rejects.toThrow('timeout');
  });

  it('rejects immediately in consumeStreamingBody if timeout.signal was already aborted before entry', async () => {
    const preAbortedTimeout = createStreamTimeoutController({
      firstByteTimeoutMs: 5,
      chunkIntervalTimeoutMs: 5_000,
    });
    await new Promise((resolve) => setTimeout(resolve, 25));
    expect(preAbortedTimeout.signal.aborted).toBe(true);

    const stalledStream = new ReadableStream<Uint8Array>({
      start() {
        // Never emits or closes; would hang if pre-aborted timeout.signal were ignored.
      },
    });
    const response = new Response(stalledStream, {
      status: 200,
      headers: { 'content-type': 'text/event-stream' },
    });

    await expect(consumeStreamingBody(response, {
      timeout: preAbortedTimeout,
      onChunkText: () => undefined,
      onEnd: () => undefined,
    })).rejects.toThrow('timeout');
  });

  it('enforces timeoutMs and external cancel during stalled listModels body reads and cancels oversized content-length bodies', async () => {
    const stalledStream = () =>
      new ReadableStream<Uint8Array>({
        start() {
          // Never emits or closes after response headers return.
        },
      });
    const stalledProvider = createOpenAICompatibleProvider({
      fetchImpl: vi.fn(async () => new Response(stalledStream(), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })) as typeof fetch,
    });

    await expect(stalledProvider.listModels({
      providerPreset: 'deepseek',
      baseUrl: 'https://api.deepseek.com/v1',
      apiKey: 'sk-ds',
      timeoutMs: 30,
    })).rejects.toThrow('timeout');

    const cancelController = new AbortController();
    setTimeout(() => cancelController.abort(), 20);
    await expect(stalledProvider.listModels({
      providerPreset: 'deepseek',
      baseUrl: 'https://api.deepseek.com/v1',
      apiKey: 'sk-ds',
      timeoutMs: 10_000,
      signal: cancelController.signal,
    })).rejects.toBeInstanceOf(ProviderRunCancelledError);

    const cancelMock = vi.fn(async () => undefined);
    const oversizedHeaderRes = {
      headers: new Headers({ 'content-length': '999999' }),
      body: { cancel: cancelMock },
      text: async () => '',
    } as unknown as Response;
    await expect(readBoundedJsonBody(oversizedHeaderRes, 128)).rejects.toThrow('过大');
    expect(cancelMock).toHaveBeenCalledTimes(1);

    // Non-2xx stalled error body must also honor timeoutMs and external cancel
    const stalledErrorProvider = createOpenAICompatibleProvider({
      fetchImpl: vi.fn(async () => new Response(stalledStream(), {
        status: 502,
        headers: { 'content-type': 'application/json' },
      })) as typeof fetch,
    });
    await expect(stalledErrorProvider.listModels({
      providerPreset: 'deepseek',
      baseUrl: 'https://api.deepseek.com/v1',
      apiKey: 'sk-ds',
      timeoutMs: 30,
    })).rejects.toThrow('timeout');

    const errorCancelController = new AbortController();
    setTimeout(() => errorCancelController.abort(), 20);
    await expect(stalledErrorProvider.listModels({
      providerPreset: 'deepseek',
      baseUrl: 'https://api.deepseek.com/v1',
      apiKey: 'sk-ds',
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
      createOpenAICompatibleProvider({
        fetchImpl: vi.fn(async () => new Response(stalledStream(), {
          status,
          headers: { 'content-type': 'application/json' },
        })) as typeof fetch,
      });

    const errProvider = makeStalledProvider(500);
    const okNonStreamProvider = makeStalledProvider(200);
    const baseCfg = {
      providerPreset: 'deepseek' as const,
      baseUrl: 'https://api.deepseek.com/v1',
      model: 'deepseek-chat',
      apiKey: 'sk-ds',
    };

    const runWithCancel = async (fn: (signal: AbortSignal) => Promise<unknown>) => {
      const controller = new AbortController();
      setTimeout(() => controller.abort(), 20);
      await expect(fn(controller.signal)).rejects.toBeInstanceOf(ProviderRunCancelledError);
    };

    // 1. validateConnection stalled 500 error body (non-retryable so external-cancel exercises parseErrorMessage)
    await expect(errProvider.validateConnection({ ...baseCfg, timeoutMs: 30 })).rejects.toThrow('timeout');
    await runWithCancel((signal) => errProvider.validateConnection({ ...baseCfg, timeoutMs: 10_000, signal }));

    // 2. parseInput stalled 500 & stalled non-streaming 200
    const parseBase = { ...baseCfg, systemPrompt: 'sys', userPrompt: 'hi', schemaName: 'test', schema: {} };
    await expect(errProvider.parseInput({ ...parseBase, timeoutMs: 30 })).rejects.toThrow('timeout');
    await runWithCancel((signal) => errProvider.parseInput({ ...parseBase, timeoutMs: 10_000, signal }));
    await expect(okNonStreamProvider.parseInput({ ...parseBase, timeoutMs: 30 })).rejects.toThrow('timeout');
    await runWithCancel((signal) => okNonStreamProvider.parseInput({ ...parseBase, timeoutMs: 10_000, signal }));

    // 3. runChat stalled 500 & stalled non-streaming 200
    const chatBase = { ...baseCfg, systemPrompt: 'sys', messages: [{ role: 'user' as const, content: 'hi' }] };
    await expect(errProvider.runChat({ ...chatBase, timeoutMs: 30 })).rejects.toThrow('timeout');
    await runWithCancel((signal) => errProvider.runChat({ ...chatBase, timeoutMs: 10_000, signal }));
    await expect(okNonStreamProvider.runChat({ ...chatBase, timeoutMs: 30 })).rejects.toThrow('timeout');
    await runWithCancel((signal) => okNonStreamProvider.runChat({ ...chatBase, timeoutMs: 10_000, signal }));

    // 4. runAgentStep stalled 500 & stalled non-streaming 200
    const stepBase = {
      ...baseCfg,
      systemPrompt: 'sys',
      messages: [{ role: 'user' as const, content: 'hi' }],
      tools: [],
    };
    await expect(errProvider.runAgentStep({ ...stepBase, timeoutMs: 30 })).rejects.toThrow('timeout');
    await runWithCancel((signal) => errProvider.runAgentStep({ ...stepBase, timeoutMs: 10_000, signal }));
    await expect(okNonStreamProvider.runAgentStep({ ...stepBase, timeoutMs: 30 })).rejects.toThrow('timeout');
    await runWithCancel((signal) => okNonStreamProvider.runAgentStep({ ...stepBase, timeoutMs: 10_000, signal }));
  });

  it('sanitizes truncated/malformed historical tool call arguments into valid JSON for both Chat Completions and Responses repair turns', async () => {
    const capturedBodies: Array<Record<string, unknown>> = [];
    const fetchMock = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      capturedBodies.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
      return createJsonResponse(200, {
        choices: [{ message: { role: 'assistant', content: '已修复并继续' }, finish_reason: 'stop' }],
      });
    });

    const provider = createOpenAICompatibleProvider({ fetchImpl: fetchMock as typeof fetch });
    const historyMessages = [
      { role: 'user' as const, content: '帮我写笔记' },
      {
        role: 'assistant' as const,
        content: '',
        toolCalls: [
          {
            id: 'call_trunc_1',
            name: 'notes.create_note',
            argumentsRaw: '{"relativePath":"a.md","content":"半截内容',
          },
          {
            id: 'call_empty_2',
            name: 'records.query',
            argumentsRaw: '',
          },
        ],
      },
      { role: 'tool' as const, toolCallId: 'call_trunc_1', toolName: 'notes.create_note', content: '{"error":"parse_error"}' },
      { role: 'tool' as const, toolCallId: 'call_empty_2', toolName: 'records.query', content: '{"error":"parse_error"}' },
    ];

    // Chat Completions surface (deepseek)
    await provider.runAgentStep({
      providerPreset: 'deepseek',
      baseUrl: 'https://api.deepseek.com/v1',
      model: 'deepseek-chat',
      apiKey: 'sk-ds',
      systemPrompt: 'sys',
      messages: historyMessages,
      tools: [],
      timeoutMs: 10_000,
    });

    const chatAssistantMsg = (capturedBodies[0]?.messages as Array<{ role: string; tool_calls?: Array<{ function?: { arguments?: string } }> }>)
      .find((m) => m.role === 'assistant');
    const chatArg1 = chatAssistantMsg?.tool_calls?.[0]?.function?.arguments ?? '';
    const chatArg2 = chatAssistantMsg?.tool_calls?.[1]?.function?.arguments ?? '';
    expect(() => JSON.parse(chatArg1)).not.toThrow();
    expect(JSON.parse(chatArg1)).toMatchObject({ _malformedArguments: '{"relativePath":"a.md","content":"半截内容' });
    expect(JSON.parse(chatArg2)).toEqual({});

    // Responses API surface (openai)
    const responsesFetchMock = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
      capturedBodies.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
      return createJsonResponse(200, {
        status: 'completed',
        output: [{ type: 'message', content: [{ type: 'output_text', text: '已修复' }] }],
      });
    });
    const openaiProvider = createOpenAICompatibleProvider({ fetchImpl: responsesFetchMock as typeof fetch });
    await openaiProvider.runAgentStep({
      providerPreset: 'openai',
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-4.1-mini',
      apiKey: 'sk-oa',
      systemPrompt: 'sys',
      messages: historyMessages,
      tools: [],
      timeoutMs: 10_000,
    });
    const respInput = (capturedBodies[1]?.input as Array<{ type?: string; arguments?: string }> ?? [])
      .filter((item) => item.type === 'function_call');
    expect(respInput).toHaveLength(2);
    expect(() => JSON.parse(respInput[0]?.arguments ?? '')).not.toThrow();
    expect(JSON.parse(respInput[0]?.arguments ?? '')).toMatchObject({
      _malformedArguments: '{"relativePath":"a.md","content":"半截内容',
    });
    expect(JSON.parse(respInput[1]?.arguments ?? '')).toEqual({});
  });
});
