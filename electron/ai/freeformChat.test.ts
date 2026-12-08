// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { createProviderRegistry } from './providerRegistry';
import { freeformChatWithAI } from './freeformChat';
import { cancelAIRun, resetAIRunCancellationForTests } from './runCancellation';
import type { AIFreeformChatInput } from '../../src/types/ai';

const createJsonResponse = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json',
    },
  });

const createChatCompletionResponse = (content: string) =>
  createJsonResponse(200, {
    id: 'chatcmpl-1',
    choices: [
      {
        message: {
          role: 'assistant',
          content,
        },
        finish_reason: 'stop',
      },
    ],
  });

const createBaseInput = (
  overrides: Partial<AIFreeformChatInput> = {},
): AIFreeformChatInput => ({
  providerPreset: 'siliconflow',
  baseUrl: 'https://api.siliconflow.cn/v1',
  model: 'Qwen/Qwen3-8B',
  enableStreaming: false,
  input: '你好',
  history: [],
  context: {
    currentDate: '2026-10-12',
    timezone: 'Asia/Shanghai',
    currentPage: 'ai-assistant',
    sourceLabel: 'AI 助手',
  },
  ...overrides,
});

describe('AI freeform chat', () => {
  it('runs plain chat completions without a JSON response format', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toBe('https://api.siliconflow.cn/v1/chat/completions');
      expect(init?.method).toBe('POST');

      const body = JSON.parse(String(init?.body));
      expect(body).toMatchObject({
        model: 'Qwen/Qwen3-8B',
        temperature: 0.6,
        max_tokens: 1200,
      });
      expect(body.response_format).toBeUndefined();
      expect(body.messages).toEqual([
        { role: 'system', content: expect.stringContaining('AI 助手') },
        { role: 'user', content: '你好' },
      ]);

      return createChatCompletionResponse('你好呀，我在。今天想聊点什么？');
    });

    const result = await freeformChatWithAI(createBaseInput(), {
      apiKey: 'sk-test',
      now: () => '2026-10-12T12:00:00.000Z',
      registry: createProviderRegistry({ fetchImpl: fetchMock as typeof fetch }),
    });

    expect(result).toMatchObject({
      ok: true,
      providerPreset: 'siliconflow',
      surface: 'chat-completions',
      replyText: '你好呀，我在。今天想聊点什么？',
      error: null,
    });
  });

  it('sends trimmed history plus the current input as the final user message', async () => {
    const fetchMock = vi.fn(async () => {
      const body = { choices: [{ message: { content: '接着聊。' } }] };
      return createJsonResponse(200, body);
    });

    const result = await freeformChatWithAI(
      createBaseInput({
        input: '继续刚才的话题',
        history: [
          { role: 'user', content: '你好' },
          { role: 'assistant', content: '你好呀。' },
        ],
      }),
      {
        apiKey: 'sk-test',
        registry: createProviderRegistry({ fetchImpl: fetchMock as typeof fetch }),
      },
    );

    expect(result.ok).toBe(true);
    const body = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body));
    expect(body.messages.map((message: { role: string; content: string }) => ({
      role: message.role,
      content: message.content,
    }))).toEqual([
      { role: 'system', content: expect.any(String) },
      { role: 'user', content: '你好' },
      { role: 'assistant', content: '你好呀。' },
      { role: 'user', content: '继续刚才的话题' },
    ]);
  });

  it('keeps only the last 12 valid history entries', async () => {
    const fetchMock = vi.fn(async () =>
      createJsonResponse(200, { choices: [{ message: { content: '好的。' } }] }));

    const history = Array.from({ length: 20 }, (_, index) => ({
      role: (index % 2 === 0 ? 'user' : 'assistant') as 'user' | 'assistant',
      content: `消息-${index}`,
    }));

    await freeformChatWithAI(
      createBaseInput({ history }),
      {
        apiKey: 'sk-test',
        registry: createProviderRegistry({ fetchImpl: fetchMock as typeof fetch }),
      },
    );

    const body = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body));
    const nonSystemMessages = body.messages.filter(
      (message: { role: string }) => message.role !== 'system',
    );
    expect(nonSystemMessages).toHaveLength(13);
    expect(nonSystemMessages[0]?.content).toBe('消息-8');
    expect(nonSystemMessages[12]?.content).toBe('你好');
  });

  it('supports streamed SSE responses by accumulating content deltas', async () => {
    const sseBody = [
      'data: {"choices":[{"delta":{"content":"你好"}}]}',
      '',
      'data: {"choices":[{"delta":{"content":"，我在。"}}]}',
      '',
      'data: [DONE]',
      '',
    ].join('\n');

    const fetchMock = vi.fn(async () =>
      new Response(sseBody, {
        status: 200,
        headers: { 'content-type': 'text/event-stream' },
      }));

    const result = await freeformChatWithAI(
      createBaseInput({ enableStreaming: true }),
      {
        apiKey: 'sk-test',
        registry: createProviderRegistry({ fetchImpl: fetchMock as typeof fetch }),
        runId: 'run-freeform-stream',
      },
    );

    expect(result.ok).toBe(true);
    expect(result.replyText).toBe('你好，我在。');
  });

  it('forces non-streaming when enableStreaming is set but no runId subscriber exists', async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body));
      // 流式为增量上屏服务：无 runId 无订阅者，请求体不得再带 stream 标记。
      expect(body.stream).toBeUndefined();
      return createChatCompletionResponse('你好呀，我在。');
    });

    const result = await freeformChatWithAI(
      createBaseInput({ enableStreaming: true }),
      {
        apiKey: 'sk-test',
        registry: createProviderRegistry({ fetchImpl: fetchMock as typeof fetch }),
      },
    );

    expect(result).toMatchObject({
      ok: true,
      replyText: '你好呀，我在。',
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('keeps streaming on when a runId subscriber exists', async () => {
    const sseBody = [
      'data: {"choices":[{"delta":{"content":"你好，我在。"}}]}',
      '',
      'data: [DONE]',
      '',
    ].join('\n');
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body));
      expect(body.stream).toBe(true);
      return new Response(sseBody, {
        status: 200,
        headers: { 'content-type': 'text/event-stream' },
      });
    });

    const result = await freeformChatWithAI(
      createBaseInput({ enableStreaming: true }),
      {
        apiKey: 'sk-test',
        registry: createProviderRegistry({ fetchImpl: fetchMock as typeof fetch }),
        runId: 'run-freeform-stream-flag',
      },
    );

    expect(result).toMatchObject({
      ok: true,
      replyText: '你好，我在。',
    });
  });

  it('runs through the responses surface for responses-primary presets', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toBe('https://api.openai.com/v1/responses');

      const body = JSON.parse(String(init?.body));
      expect(body.text).toBeUndefined();
      expect(body.input).toEqual([
        {
          role: 'system',
          content: [{ type: 'input_text', text: expect.stringContaining('AI 助手') }],
        },
        {
          role: 'user',
          content: [{ type: 'input_text', text: '你好' }],
        },
      ]);

      return createJsonResponse(200, {
        id: 'resp-1',
        output_text: '你好呀，我在。',
      });
    });

    const result = await freeformChatWithAI(
      createBaseInput({
        providerPreset: 'openai',
        baseUrl: 'https://api.openai.com/v1',
        model: 'gpt-4.1-mini',
      }),
      {
        apiKey: 'sk-test',
        registry: createProviderRegistry({ fetchImpl: fetchMock as typeof fetch }),
      },
    );

    expect(result).toMatchObject({
      ok: true,
      surface: 'responses',
      replyText: '你好呀，我在。',
    });
  });

  it('fails preflight when the API key is missing', async () => {
    const result = await freeformChatWithAI(createBaseInput(), {
      apiKey: '  ',
      now: () => '2026-10-12T12:00:00.000Z',
    });

    expect(result).toMatchObject({
      ok: false,
      message: '请先保存 API Key',
      error: { code: 'missing-api-key', retryable: false },
    });
  });

  it('fails preflight when the input is blank', async () => {
    const result = await freeformChatWithAI(createBaseInput({ input: '   ' }), {
      apiKey: 'sk-test',
    });

    expect(result).toMatchObject({
      ok: false,
      message: '请输入你想聊的内容',
      error: { code: 'missing-input' },
    });
  });

  it('maps unauthorized responses to a retryable=false failure', async () => {
    const fetchMock = vi.fn(async () =>
      createJsonResponse(401, { message: 'Invalid API key' }));

    const result = await freeformChatWithAI(createBaseInput(), {
      apiKey: 'sk-bad',
      registry: createProviderRegistry({ fetchImpl: fetchMock as typeof fetch }),
    });

    expect(result).toMatchObject({
      ok: false,
      message: 'Invalid API key',
      error: { code: 'unauthorized', statusCode: 401, retryable: false },
    });
  });

  it('maps provider timeouts to a retryable timeout failure', async () => {
    const fetchMock = vi.fn(async () => {
      const timeoutError = new Error('The operation was aborted due to timeout');
      timeoutError.name = 'TimeoutError';
      throw timeoutError;
    });

    const result = await freeformChatWithAI(createBaseInput(), {
      apiKey: 'sk-test',
      registry: createProviderRegistry({ fetchImpl: fetchMock as typeof fetch }),
    });

    expect(result).toMatchObject({
      ok: false,
      message: '对话生成超时',
      error: { code: 'timeout', retryable: true },
    });
  });

  it('maps empty provider replies to a failure instead of a blank success', async () => {
    const fetchMock = vi.fn(async () =>
      createJsonResponse(200, {
        id: 'chatcmpl-empty',
        choices: [{ message: { role: 'assistant', content: '' }, finish_reason: 'stop' }],
      }));

    const result = await freeformChatWithAI(createBaseInput(), {
      apiKey: 'sk-test',
      registry: createProviderRegistry({ fetchImpl: fetchMock as typeof fetch }),
    });

    expect(result.ok).toBe(false);
    expect(result.replyText).toBe('');
    expect(result.error?.code).toBe('invalid-json');
  });
});

describe('AI freeform chat reasoning capture', () => {
  it('carries reasoning_content from the provider into the success result', async () => {
    const fetchMock = vi.fn(async () => createJsonResponse(200, {
      id: 'chatcmpl_reasoning',
      choices: [{
        message: {
          role: 'assistant',
          content: '你好呀，我在。',
          reasoning_content: '  用户在打招呼  ',
        },
      }],
    }));

    const result = await freeformChatWithAI(createBaseInput(), {
      apiKey: 'sk-test',
      now: () => '2026-10-12T12:00:00.000Z',
      registry: createProviderRegistry({ fetchImpl: fetchMock as typeof fetch }),
    });

    expect(result).toMatchObject({
      ok: true,
      replyText: '你好呀，我在。',
      reasoning: '用户在打招呼',
    });
  });

  it('carries accumulated reasoning into the failure result when parsing fails', async () => {
    // 只有思考增量、没有正文增量：provider 解析抛错时把已累积思考挂到错误对象上，
    // freeform 的 catch 路径透传进失败结果。
    const sseBody = [
      'data: {"choices":[{"delta":{"reasoning_content":"用户在打招呼"}}]}',
      '',
      'data: [DONE]',
      '',
    ].join('\n');
    const fetchMock = vi.fn(async () =>
      new Response(sseBody, {
        status: 200,
        headers: { 'content-type': 'text/event-stream' },
      }));

    const result = await freeformChatWithAI(createBaseInput(), {
      apiKey: 'sk-test',
      registry: createProviderRegistry({ fetchImpl: fetchMock as typeof fetch }),
    });

    expect(result).toMatchObject({
      ok: false,
      error: { code: 'invalid-json' },
      reasoning: '用户在打招呼',
    });
  });

  it('cancels in-flight freeform chat requests via runId and maps to cancelled', async () => {
    resetAIRunCancellationForTests();
    const fetchMock = vi.fn((_input: RequestInfo | URL, init?: RequestInit) => new Promise<Response>(
      (_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          const err = new Error('aborted');
          err.name = 'AbortError';
          reject(err);
        });
      },
    ));

    const pending = freeformChatWithAI(
      createBaseInput({ enableStreaming: false }),
      {
        apiKey: 'sk-test',
        registry: createProviderRegistry({ fetchImpl: fetchMock as typeof fetch }),
        runId: 'run-freeform-cancel',
      },
    );

    expect(cancelAIRun('run-freeform-cancel')).toBe(true);
    const result = await pending;

    expect(result).toMatchObject({
      ok: false,
      message: '已手动停止生成。',
      error: {
        code: 'cancelled',
        retryable: false,
        message: '已手动停止生成。',
      },
    });
  });
});
