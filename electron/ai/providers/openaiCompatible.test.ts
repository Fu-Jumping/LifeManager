// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { ProviderRunCancelledError } from '../providerRegistry';
import { createOpenAICompatibleProvider } from './openaiCompatible';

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
  it('injects reasoning_effort on chat-completions when explicitly selected', async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body));
      expect(body.reasoning_effort).toBe('high');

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
      providerPreset: 'siliconflow',
      baseUrl: 'https://api.siliconflow.com/v1',
      model: 'Qwen/Qwen3-8B',
      apiKey: 'sk-sf',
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
      model: 'gpt-4.1-mini',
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
});
