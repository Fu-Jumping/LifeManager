// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  isModelNativeToolUnsupported,
  resetAgentModelCapabilityCacheForTests,
  resolveAgentModelToolProfile,
} from '../../../src/shared/ai/agentModelCapabilities';
import type { AgentToolDefinition } from '../agentToolTypes';
import { createProviderRegistry, ProviderRunCancelledError } from '../providerRegistry';
import { createAzureOpenAIProvider } from './azureOpenAI';
import { createOpenAICompatibleProvider } from './openaiCompatible';

const createJsonResponse = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });

const createChunkedSseResponse = (chunks: string[], delayMs = 2) => {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      for (const chunk of chunks) {
        if (delayMs > 0) {
          await new Promise((resolve) => setTimeout(resolve, delayMs));
        }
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

const SAMPLE_TOOLS: AgentToolDefinition[] = [
  {
    name: 'update_task',
    description: 'Update an existing task',
    strict: true,
    parameters: {
      type: 'object',
      required: ['id'],
      properties: {
        title: { type: 'string' },
        id: { type: 'string' },
      },
    },
  },
  {
    name: 'list_tasks',
    description: 'List tasks by date',
    strict: true,
    parameters: {
      type: 'object',
      required: ['date'],
      properties: {
        date: { type: 'string' },
      },
    },
  },
];

describe('provider runAgentStep', () => {
  beforeEach(() => {
    resetAgentModelCapabilityCacheForTests();
  });

  it('handles OpenAI Responses API tool schemas, reasoning effort on o3, history encoding, and frozen schemaHash', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toBe('https://api.openai.com/v1/responses');
      expect(init?.headers).toMatchObject({ Authorization: 'Bearer sk-openai' });

      const body = JSON.parse(String(init?.body));
      expect(body.reasoning).toEqual({ effort: 'medium' });
      expect(body.temperature).toBeUndefined();
      expect(body.tools).toEqual([
        {
          type: 'function',
          name: 'list_tasks',
          description: 'List tasks by date',
          parameters: {
            properties: { date: { type: 'string' } },
            required: ['date'],
            type: 'object',
          },
          strict: true,
        },
        {
          type: 'function',
          name: 'update_task',
          description: 'Update an existing task',
          parameters: {
            properties: { id: { type: 'string' }, title: { type: 'string' } },
            required: ['id'],
            type: 'object',
          },
          strict: true,
        },
      ]);
      expect(body.input).toEqual([
        { role: 'system', content: [{ type: 'input_text', text: 'sys' }] },
        { role: 'user', content: [{ type: 'input_text', text: '查今天任务' }] },
        {
          type: 'function_call',
          call_id: 'call_prev',
          name: 'list_tasks',
          arguments: '{"date":"2026-12-10"}',
        },
        {
          type: 'function_call_output',
          call_id: 'call_prev',
          output: '{"tasks":[{"id":"t1","title":"写代码"}]}',
        },
      ]);

      return createJsonResponse(200, {
        status: 'completed',
        output: [
          {
            type: 'message',
            content: [{ type: 'output_text', text: '今天有 1 个任务：写代码。' }],
          },
        ],
        usage: {
          input_tokens: 450,
          output_tokens: 18,
          input_tokens_details: { cached_tokens: 320 },
        },
      });
    });

    const registry = createProviderRegistry({ fetchImpl: fetchMock as typeof fetch });
    const adapter = registry.get('openai-compatible');
    const result = await adapter.runAgentStep!({
      providerPreset: 'openai',
      baseUrl: 'https://api.openai.com/v1',
      model: 'o3-mini',
      apiKey: 'sk-openai',
      timeoutMs: 10_000,
      reasoningEffort: 'medium',
      systemPrompt: 'sys',
      tools: SAMPLE_TOOLS,
      toolChoice: 'auto',
      messages: [
        { role: 'user', content: '查今天任务' },
        {
          role: 'assistant',
          content: '',
          toolCalls: [
            {
              id: 'call_prev',
              name: 'list_tasks',
              argumentsRaw: '{"date":"2026-12-10"}',
            },
          ],
        },
        {
          role: 'tool',
          toolCallId: 'call_prev',
          toolName: 'list_tasks',
          content: '{"tasks":[{"id":"t1","title":"写代码"}]}',
        },
      ],
    });

    expect(result.surface).toBe('responses');
    expect(result.text).toBe('今天有 1 个任务：写代码。');
    expect(result.toolCalls).toEqual([]);
    expect(result.finishReason).toBe('stop');
    expect(result.usedXmlFallback).toBe(false);
    expect(result.schemaHash).toMatch(/^[0-9a-f]{64}$/);
    expect(result.usage).toEqual({
      promptTokens: 450,
      completionTokens: 18,
      cachedInputTokens: 320,
    });
  });

  it('handles Azure OpenAI Responses API with api-key auth, chat-completions fallback, and XML ReAct fallback on 400', async () => {
    const fetchMock = vi
      .fn()
      .mockImplementationOnce(async (input: RequestInfo | URL, init?: RequestInit) => {
        expect(String(input)).toBe('https://res.openai.azure.com/openai/v1/responses');
        expect(init?.headers).toMatchObject({ 'api-key': 'az-key' });
        const body = JSON.parse(String(init?.body));
        expect(body.tools).toHaveLength(2);
        expect(body.reasoning).toBeUndefined();
        return createJsonResponse(400, {
          error: { message: 'Tools are not supported on this deployment' },
        });
      })
      .mockImplementationOnce(async (input: RequestInfo | URL, init?: RequestInit) => {
        expect(String(input)).toBe('https://res.openai.azure.com/openai/v1/chat/completions');
        expect(init?.headers).toMatchObject({ 'api-key': 'az-key' });
        const body = JSON.parse(String(init?.body));
        expect(body.tools).toHaveLength(2);
        return createJsonResponse(400, {
          error: { message: 'Tools are not supported on this deployment' },
        });
      })
      .mockImplementationOnce(async (_input: RequestInfo | URL, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body));
        expect(body.tools).toBeUndefined();
        expect(body.input[0].content[0].text).toContain('<tool_call>');
        return createJsonResponse(200, {
          status: 'completed',
          output_text: '先查一下<tool_call>{"name":"list_tasks","arguments":{"date":"2026-12-10"}}</tool_call>',
        });
      });

    const azureProvider = createAzureOpenAIProvider({ fetchImpl: fetchMock as typeof fetch });
    const result = await azureProvider.runAgentStep!({
      providerPreset: 'azure-openai',
      baseUrl: 'https://res.openai.azure.com/openai/v1',
      model: 'legacy-gpt-deployment',
      apiKey: 'az-key',
      timeoutMs: 10_000,
      reasoningEffort: 'high',
      systemPrompt: 'azure sys',
      tools: SAMPLE_TOOLS,
      messages: [{ role: 'user', content: '查任务' }],
    });

    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(isModelNativeToolUnsupported('azure-openai', 'legacy-gpt-deployment')).toBe(true);
    expect(result.usedXmlFallback).toBe(true);
    expect(result.text).toBe('先查一下');
    expect(result.finishReason).toBe('tool_calls');
    expect(result.toolCalls).toEqual([
      {
        id: 'xml_call_1',
        name: 'list_tasks',
        argumentsRaw: '{"date":"2026-12-10"}',
        argumentsParsed: { date: '2026-12-10' },
      },
    ]);
  });

  it('enforces DeepSeek thinking loop constraints: converts required to auto, replays reasoning_content, omits strict', async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body));
      expect(body.tool_choice).toBe('auto');
      expect(body.thinking).toBeUndefined();
      expect(body.tools[0].function.strict).toBeUndefined();
      expect(body.messages[2]).toEqual({
        role: 'assistant',
        content: '',
        reasoning_content: '需要先查询任务列表',
        tool_calls: [
          {
            id: 'call_ds_1',
            type: 'function',
            function: {
              name: 'list_tasks',
              arguments: '{"date":"2026-12-10"}',
            },
          },
        ],
      });

      return createJsonResponse(200, {
        choices: [
          {
            finish_reason: 'stop',
            message: {
              role: 'assistant',
              content: '已查到任务。',
              reasoning_content: '整理完成',
            },
          },
        ],
        usage: {
          prompt_tokens: 600,
          completion_tokens: 24,
          prompt_cache_hit_tokens: 512,
          prompt_cache_miss_tokens: 88,
        },
      });
    });

    const provider = createOpenAICompatibleProvider({ fetchImpl: fetchMock as typeof fetch });
    const result = await provider.runAgentStep!({
      providerPreset: 'deepseek',
      baseUrl: 'https://api.deepseek.com/v1',
      model: 'deepseek-reasoner',
      apiKey: 'sk-ds',
      timeoutMs: 10_000,
      systemPrompt: 'ds sys',
      tools: SAMPLE_TOOLS,
      toolChoice: 'required',
      messages: [
        { role: 'user', content: '查任务' },
        {
          role: 'assistant',
          content: '',
          reasoningContent: '需要先查询任务列表',
          toolCalls: [
            {
              id: 'call_ds_1',
              name: 'list_tasks',
              argumentsRaw: '{"date":"2026-12-10"}',
            },
          ],
        },
        {
          role: 'tool',
          toolCallId: 'call_ds_1',
          toolName: 'list_tasks',
          content: '{"tasks":[]}',
        },
      ],
    });

    expect(result.reasoning).toBe('整理完成');
    expect(result.usage).toEqual({
      promptTokens: 600,
      completionTokens: 24,
      cachedInputTokens: 512,
      cacheMissTokens: 88,
    });
  });

  it('passes DashScope enable_thinking on demand and forbids tool_choice required when thinking', async () => {
    const fetchMock = vi
      .fn()
      .mockImplementationOnce(async () => createJsonResponse(404, { error: { message: 'not found' } }))
      .mockImplementationOnce(async (input: RequestInfo | URL, init?: RequestInit) => {
        expect(String(input)).toBe('https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions');
        const body = JSON.parse(String(init?.body));
        expect(body.enable_thinking).toBe(true);
        expect(body.tool_choice).toBe('auto');
        expect(body.reasoning_effort).toBeUndefined();
        return createJsonResponse(200, {
          choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: '完成' } }],
        });
      });

    const provider = createOpenAICompatibleProvider({ fetchImpl: fetchMock as typeof fetch });
    const result = await provider.runAgentStep!({
      providerPreset: 'dashscope-qwen',
      baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
      model: 'qwen-plus',
      apiKey: 'sk-qwen',
      timeoutMs: 10_000,
      reasoningEffort: 'high',
      systemPrompt: 'qwen sys',
      tools: SAMPLE_TOOLS,
      toolChoice: 'required',
      messages: [{ role: 'user', content: '你好' }],
    });

    expect(result.surface).toBe('chat-completions');
    expect(result.text).toBe('完成');
  });

  it('preserves Gemini extra_content and strips foreign providerMeta when switching providers', async () => {
    const geminiMessage = {
      role: 'assistant' as const,
      content: '',
      reasoningContent: 'gemini thought',
      providerMeta: {
        providerPreset: 'gemini-openai' as const,
        extraContent: { google: { thought_signature: 'msg-sig-1' } },
      },
      toolCalls: [
        {
          id: 'gem_call_1',
          name: 'list_tasks',
          argumentsRaw: '{"date":"2026-12-10"}',
          extraContent: { google: { thought_signature: 'tc-sig-1' } },
        },
      ],
    };

    const geminiFetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body));
      expect(body.messages[2].extra_content).toEqual({ google: { thought_signature: 'msg-sig-1' } });
      expect(body.messages[2].tool_calls[0].extra_content).toEqual({
        google: { thought_signature: 'tc-sig-1' },
      });
      return createJsonResponse(200, {
        choices: [
          {
            finish_reason: 'tool_calls',
            message: {
              role: 'assistant',
              content: '',
              tool_calls: [
                {
                  id: 'gem_call_2',
                  type: 'function',
                  extra_content: { google: { thought_signature: 'tc-sig-2' } },
                  function: { name: 'update_task', arguments: '{"id":"t1"}' },
                },
              ],
              extra_content: { google: { thought_signature: 'msg-sig-2' } },
            },
          },
        ],
      });
    });

    const geminiProvider = createOpenAICompatibleProvider({ fetchImpl: geminiFetch as typeof fetch });
    const geminiResult = await geminiProvider.runAgentStep!({
      providerPreset: 'gemini-openai',
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
      model: 'gemini-2.5-flash',
      apiKey: 'sk-gem',
      timeoutMs: 10_000,
      systemPrompt: 'sys',
      tools: SAMPLE_TOOLS,
      messages: [
        { role: 'user', content: '查任务' },
        geminiMessage,
        { role: 'tool', toolCallId: 'gem_call_1', toolName: 'list_tasks', content: '[]' },
      ],
    });
    expect(geminiResult.toolCalls[0].extraContent).toEqual({
      google: { thought_signature: 'tc-sig-2' },
    });
    expect(geminiResult.providerMeta).toEqual({
      providerPreset: 'gemini-openai',
      model: 'gemini-2.5-flash',
      extraContent: { google: { thought_signature: 'msg-sig-2' } },
    });

    // Switching the same history to DeepSeek must strip Gemini-only metadata.
    const crossFetch = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body));
      expect(body.messages[2].extra_content).toBeUndefined();
      expect(body.messages[2].tool_calls[0].extra_content).toBeUndefined();
      expect(body.messages[2].reasoning_content).toBe('gemini thought');
      return createJsonResponse(200, {
        choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: '跨渠道成功' } }],
      });
    });

    const crossProvider = createOpenAICompatibleProvider({ fetchImpl: crossFetch as typeof fetch });
    const crossResult = await crossProvider.runAgentStep!({
      providerPreset: 'deepseek',
      baseUrl: 'https://api.deepseek.com/v1',
      model: 'deepseek-reasoner',
      apiKey: 'sk-ds',
      timeoutMs: 10_000,
      systemPrompt: 'sys',
      tools: SAMPLE_TOOLS,
      messages: [
        { role: 'user', content: '查任务' },
        geminiMessage,
        { role: 'tool', toolCallId: 'gem_call_1', toolName: 'list_tasks', content: '[]' },
      ],
    });
    expect(crossResult.text).toBe('跨渠道成功');
  });

  it('handles Kimi opaque tool_call ids like functions.foo:0 without rewriting', async () => {
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body));
      expect(body.messages[2].tool_calls[0].id).toBe('functions.list_tasks:0');
      expect(body.messages[3].tool_call_id).toBe('functions.list_tasks:0');

      return createJsonResponse(200, {
        choices: [
          {
            finish_reason: 'tool_calls',
            message: {
              role: 'assistant',
              content: '',
              tool_calls: [
                {
                  id: 'functions.update_task:1',
                  type: 'function',
                  function: { name: 'update_task', arguments: '{"id":"t1","title":"Done"}' },
                },
              ],
            },
          },
        ],
      });
    });

    const provider = createOpenAICompatibleProvider({ fetchImpl: fetchMock as typeof fetch });
    const result = await provider.runAgentStep!({
      providerPreset: 'moonshot-kimi',
      baseUrl: 'https://api.moonshot.ai/v1',
      model: 'kimi-k2-0905-preview',
      apiKey: 'sk-kimi',
      timeoutMs: 10_000,
      systemPrompt: 'sys',
      tools: SAMPLE_TOOLS,
      messages: [
        { role: 'user', content: '更新任务' },
        {
          role: 'assistant',
          content: '',
          toolCalls: [
            {
              id: 'functions.list_tasks:0',
              name: 'list_tasks',
              argumentsRaw: '{"date":"2026-12-10"}',
            },
          ],
        },
        {
          role: 'tool',
          toolCallId: 'functions.list_tasks:0',
          toolName: 'list_tasks',
          content: '[{"id":"t1"}]',
        },
      ],
    });

    expect(result.toolCalls[0].id).toBe('functions.update_task:1');
    expect(result.toolCalls[0].argumentsParsed).toEqual({ id: 't1', title: 'Done' });
  });

  it('streams live text, reasoning, and tool-call deltas via onDelta callbacks', async () => {
    const fetchMock = vi.fn(async () => createChunkedSseResponse([
      'data: {"choices":[{"delta":{"reasoning_content":"先想"}}]}\n\n',
      'data: {"choices":[{"delta":{"content":"好的，"}}]}\n\n',
      'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_stream","function":{"name":"list_tasks","arguments":"{\\"date\\":"}}]}}]}\n\n',
      'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_stream","function":{"name":"list_tasks","arguments":"\\"2026-12-10\\"}"}}]},"finish_reason":"tool_calls"}]}\n\ndata: [DONE]\n\n',
    ]));

    const textDeltas: string[] = [];
    const reasoningDeltas: string[] = [];
    const toolCallDeltas: Array<{ index: number; id?: string; nameDelta?: string; argumentsDelta?: string }> = [];

    const provider = createOpenAICompatibleProvider({ fetchImpl: fetchMock as typeof fetch });
    const result = await provider.runAgentStep!({
      providerPreset: 'deepseek',
      baseUrl: 'https://api.deepseek.com/v1',
      model: 'deepseek-chat',
      apiKey: 'sk-ds',
      timeoutMs: 10_000,
      enableStreaming: true,
      systemPrompt: 'sys',
      tools: SAMPLE_TOOLS,
      messages: [{ role: 'user', content: '查任务' }],
      onDelta: {
        onTextDelta: (chunk) => textDeltas.push(chunk),
        onReasoningDelta: (chunk) => reasoningDeltas.push(chunk),
        onToolCallDelta: (delta) => toolCallDeltas.push(delta),
      },
    });

    expect(reasoningDeltas).toEqual(['先想']);
    expect(textDeltas).toEqual(['好的，']);
    expect(toolCallDeltas).toEqual([
      { index: 0, id: 'call_stream', nameDelta: 'list_tasks', argumentsDelta: '{"date":' },
      { index: 0, argumentsDelta: '"2026-12-10"}' },
    ]);
    expect(result.text).toBe('好的，');
    expect(result.reasoning).toBe('先想');
    expect(result.toolCalls).toEqual([
      {
        id: 'call_stream',
        name: 'list_tasks',
        argumentsRaw: '{"date":"2026-12-10"}',
        argumentsParsed: { date: '2026-12-10' },
      },
    ]);
  });

  it('auto-falls back to chat-completions then XML ReAct on HTTP 400 unsupported tools, filters split <tool_call> tags during streaming, and caches unsupported state', async () => {
    const fetchMock = vi
      .fn()
      .mockImplementationOnce(async (input: RequestInfo | URL, init?: RequestInit) => {
        expect(String(input)).toContain('/responses');
        const body = JSON.parse(String(init?.body));
        expect(body.tools).toBeDefined();
        return createJsonResponse(400, {
          error: { message: 'Model does not support function calling tools' },
        });
      })
      .mockImplementationOnce(async (input: RequestInfo | URL, init?: RequestInit) => {
        // AI-063: try /chat/completions native tools before degrading to XML fallback
        expect(String(input)).toContain('/chat/completions');
        const body = JSON.parse(String(init?.body));
        expect(body.tools).toBeDefined();
        return createJsonResponse(422, {
          error: { message: 'tools parameter is unsupported on this gateway' },
        });
      })
      .mockImplementationOnce(async (_input: RequestInfo | URL, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body));
        expect(body.tools).toBeUndefined();
        expect(body.input[0].content[0].text).toContain('<tool_call>');
        return createChunkedSseResponse([
          'event: response.output_text.delta\ndata: {"delta":"开始"}\n\n',
          'event: response.output_text.delta\ndata: {"delta":"<to"}\n\n',
          'event: response.output_text.delta\ndata: {"delta":"ol_call>{\\"name\\":\\"list_tasks\\",\\"arguments\\":{\\"date\\":\\"2026-12-10\\"}}</to"}\n\n',
          'event: response.output_text.delta\ndata: {"delta":"ol_call>结束"}\n\n',
          'event: response.completed\ndata: {"type":"response.completed","response":{"status":"completed"}}\n\n',
        ]);
      })
      .mockImplementationOnce(async (_input: RequestInfo | URL, init?: RequestInit) => {
        // Subsequent step should go directly to XML ReAct without probing native tools again.
        const body = JSON.parse(String(init?.body));
        expect(body.tools).toBeUndefined();
        expect(body.input[2].role).toBe('assistant');
        expect(body.input[2].content[0].text).toContain('<tool_call>');
        expect(body.input[3].role).toBe('user');
        expect(body.input[3].content[0].text).toBe('<tool_result name="list_tasks">[]</tool_result>');
        return createChunkedSseResponse([
          'event: response.output_text.delta\ndata: {"delta":"没有任务。"}\n\n',
          'event: response.completed\ndata: {"type":"response.completed","response":{"status":"completed"}}\n\n',
        ]);
      });

    const visibleDeltas: string[] = [];
    const provider = createOpenAICompatibleProvider({ fetchImpl: fetchMock as typeof fetch });

    const step1 = await provider.runAgentStep!({
      providerPreset: 'new-api',
      baseUrl: 'https://relay.example.com/v1',
      model: 'no-tools-model',
      apiKey: 'sk-relay',
      timeoutMs: 10_000,
      enableStreaming: true,
      systemPrompt: 'sys',
      tools: SAMPLE_TOOLS,
      messages: [{ role: 'user', content: '查今天任务' }],
      onDelta: {
        onTextDelta: (chunk) => visibleDeltas.push(chunk),
      },
    });

    expect(visibleDeltas.join('')).toBe('开始结束');
    expect(step1.usedXmlFallback).toBe(true);
    expect(step1.text).toBe('开始结束');
    expect(step1.toolCalls).toEqual([
      {
        id: 'xml_call_1',
        name: 'list_tasks',
        argumentsRaw: '{"date":"2026-12-10"}',
        argumentsParsed: { date: '2026-12-10' },
      },
    ]);
    expect(isModelNativeToolUnsupported('new-api', 'no-tools-model')).toBe(true);

    const step2 = await provider.runAgentStep!({
      providerPreset: 'new-api',
      baseUrl: 'https://relay.example.com/v1',
      model: 'no-tools-model',
      apiKey: 'sk-relay',
      timeoutMs: 10_000,
      enableStreaming: true,
      systemPrompt: 'sys',
      tools: SAMPLE_TOOLS,
      messages: [
        { role: 'user', content: '查今天任务' },
        { role: 'assistant', content: step1.text, toolCalls: step1.toolCalls },
        { role: 'tool', toolCallId: step1.toolCalls[0].id, toolName: 'list_tasks', content: '[]' },
      ],
    });

    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(step2.usedXmlFallback).toBe(true);
    expect(step2.text).toBe('没有任务。');
  });

  it('aborts with ProviderRunCancelledError when external AbortSignal fires and does not fall back', async () => {
    const controller = new AbortController();
    const fetchMock = vi.fn((_input: RequestInfo | URL, init?: RequestInit) => new Promise<Response>(
      (_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          const abortError = new Error('aborted');
          abortError.name = 'AbortError';
          reject(abortError);
        });
      },
    ));

    const provider = createOpenAICompatibleProvider({ fetchImpl: fetchMock as typeof fetch });
    const pending = provider.runAgentStep!({
      providerPreset: 'new-api',
      baseUrl: 'https://relay.example.com/v1',
      model: 'some-model',
      apiKey: 'sk-relay',
      timeoutMs: 10_000,
      signal: controller.signal,
      systemPrompt: 'sys',
      tools: SAMPLE_TOOLS,
      messages: [{ role: 'user', content: 'hi' }],
    });

    controller.abort();
    await expect(pending).rejects.toBeInstanceOf(ProviderRunCancelledError);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const preAborted = new AbortController();
    preAborted.abort();
    await expect(provider.runAgentStep!({
      providerPreset: 'openai',
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-4.1-mini',
      apiKey: 'sk-openai',
      timeoutMs: 10_000,
      signal: preAborted.signal,
      systemPrompt: 'sys',
      messages: [{ role: 'user', content: 'hi' }],
    })).rejects.toThrow(ProviderRunCancelledError);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('filters leaked DSML markup during native streaming and salvages DSML tool calls (ISS-024)', async () => {
    const sseChunks = [
      'data: {"choices":[{"delta":{"content":"先核对一下。\\n<｜DSML｜"}}]}\n\n',
      'data: {"choices":[{"delta":{"content":" calls>\\n<｜DSML｜ invoke name=\\"get_tasks\\">\\n<｜DSML｜ parameter name=\\"date\\" string=\\"true\\">2026-12-10</｜DSML｜ parameter>\\n</｜DSML｜ invoke>\\n</｜DSML｜ calls>"}}]}\n\n',
      'data: {"choices":[{"delta":{"content":"\\n稍候。"}}]}\n\n',
      'data: [DONE]\n\n',
    ];
    const fetchMock = vi.fn(async () => new Response(sseChunks.join(''), {
      status: 200,
      headers: { 'content-type': 'text/event-stream' },
    }));

    const streamedText: string[] = [];
    const provider = createOpenAICompatibleProvider({ fetchImpl: fetchMock as typeof fetch });
    const result = await provider.runAgentStep!({
      providerPreset: 'siliconflow',
      baseUrl: 'https://api.siliconflow.cn/v1',
      model: 'deepseek-ai/DeepSeek-V4.1-Flash',
      apiKey: 'sk-sf',
      timeoutMs: 10_000,
      enableStreaming: true,
      systemPrompt: 'sys',
      tools: SAMPLE_TOOLS,
      messages: [{ role: 'user', content: '查任务' }],
      onDelta: {
        onTextDelta: (chunk) => streamedText.push(chunk),
      },
    });

    expect(streamedText.join('')).not.toContain('DSML');
    expect(streamedText.join('')).not.toContain('invoke');
    expect(result.text).toBe('先核对一下。\n\n稍候。');
    expect(result.finishReason).toBe('tool_calls');
    expect(result.toolCalls).toEqual([
      {
        id: 'dsml_call_1',
        name: 'get_tasks',
        argumentsRaw: '{"date":"2026-12-10"}',
        argumentsParsed: { date: '2026-12-10' },
      },
    ]);
  });

  it('injects enable_thinking: false for SiliconFlow Qwen3/GLM-5/Kimi by default and preserves explicit reasoningEffort (ISS-053)', async () => {
    const capturedBodies: Array<Record<string, unknown>> = [];
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      capturedBodies.push(JSON.parse(String(init?.body)));
      return createJsonResponse(200, {
        choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: 'OK' } }],
      });
    });

    const provider = createOpenAICompatibleProvider({ fetchImpl: fetchMock as typeof fetch });
    for (const model of ['Qwen/Qwen3.8-27B', 'zai-org/GLM-5.3-Flash', 'Pro/moonshotai/Kimi-K2.6']) {
      await provider.runAgentStep!({
        providerPreset: 'siliconflow',
        baseUrl: 'https://api.siliconflow.cn/v1',
        model,
        apiKey: 'sk-sf',
        timeoutMs: 10_000,
        systemPrompt: 'sys',
        tools: SAMPLE_TOOLS,
        messages: [{ role: 'user', content: '你好' }],
      });
    }

    expect(capturedBodies[0].enable_thinking).toBe(false);
    expect(capturedBodies[1].enable_thinking).toBe(false);
    expect(capturedBodies[2].enable_thinking).toBe(false);

    // Explicit reasoningEffort must keep thinking enabled (no enable_thinking: false)
    await provider.runAgentStep!({
      providerPreset: 'siliconflow',
      baseUrl: 'https://api.siliconflow.cn/v1',
      model: 'Qwen/Qwen3.8-27B',
      apiKey: 'sk-sf',
      timeoutMs: 10_000,
      reasoningEffort: 'high',
      systemPrompt: 'sys',
      tools: SAMPLE_TOOLS,
      messages: [{ role: 'user', content: '仔细想' }],
    });
    expect(capturedBodies[3].enable_thinking).toBe(true);
    expect(capturedBodies[3].reasoning_effort).toBeUndefined();

    // Zhipu GLM-5 uses thinking: { type: 'disabled' }
    await provider.runAgentStep!({
      providerPreset: 'zhipu',
      baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
      model: 'glm-5.3-flash',
      apiKey: 'sk-zp',
      timeoutMs: 10_000,
      systemPrompt: 'sys',
      tools: SAMPLE_TOOLS,
      messages: [{ role: 'user', content: '你好' }],
    });
    expect(capturedBodies[4].thinking).toEqual({ type: 'disabled' });
  });

  it('encodes dot tool names for Kimi on wire and decodes native + leaked Kimi calls cleanly (ISS-054)', async () => {
    const dotTools: AgentToolDefinition[] = [
      {
        name: 'records.query',
        description: 'Query local records',
        parameters: { type: 'object', properties: { domain: { type: 'string' } } },
      },
      {
        name: 'skills.load',
        description: 'Load skill guide',
        parameters: { type: 'object', properties: { name: { type: 'string' } } },
      },
    ];

    const capturedRequestBodies: Array<Record<string, unknown>> = [];
    let callIdx = 0;
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      capturedRequestBodies.push(JSON.parse(String(init?.body)));
      callIdx += 1;
      if (callIdx === 1) {
        return createJsonResponse(200, {
          choices: [
            {
              finish_reason: 'tool_calls',
              message: {
                role: 'assistant',
                content: '',
                tool_calls: [
                  {
                    id: 'functions.records__query:0',
                    type: 'function',
                    function: { name: 'functions.records__query:0', arguments: '{"domain":"tasks"}' },
                  },
                ],
              },
            },
          ],
        });
      }

      const sseChunks = [
        'data: {"choices":[{"delta":{"content":"收到。<|tool_calls_section_begin|><|tool_call_begin|>functions.skills.load:3<|tool_call_argument_begin|>{\\"name\\":\\"quick-capture-organizer\\"}<|tool_call_end|><|tool_calls_section_end|>"}}]}\n\n',
        'data: [DONE]\n\n',
      ];
      return new Response(sseChunks.join(''), {
        status: 200,
        headers: { 'content-type': 'text/event-stream' },
      });
    });

    const provider = createOpenAICompatibleProvider({ fetchImpl: fetchMock as typeof fetch });
    const step1 = await provider.runAgentStep!({
      providerPreset: 'siliconflow',
      baseUrl: 'https://api.siliconflow.cn/v1',
      model: 'Pro/moonshotai/Kimi-K2.6',
      apiKey: 'sk-sf',
      timeoutMs: 10_000,
      systemPrompt: 'sys',
      tools: dotTools,
      messages: [
        { role: 'user', content: '查记录' },
        {
          role: 'assistant',
          content: '',
          toolCalls: [{ id: 'functions.skills__load:0', name: 'skills.load', argumentsRaw: '{"name":"daily"}' }],
        },
        { role: 'tool', toolCallId: 'functions.skills__load:0', toolName: 'skills.load', content: 'ok' },
      ],
    });

    // Outgoing tools & assistant history use __ wire names
    const sentTools = capturedRequestBodies[0].tools as Array<{ function: { name: string } }>;
    expect(sentTools.map((t) => t.function.name)).toEqual(['records__query', 'skills__load']);
    const sentMsgs = capturedRequestBodies[0].messages as Array<{ tool_calls?: Array<{ function: { name: string } }> }>;
    expect(sentMsgs[2].tool_calls?.[0].function.name).toBe('skills__load');
    // Decoded back to canonical dot name
    expect(step1.toolCalls[0].name).toBe('records.query');

    // Step 2: streaming leaked Kimi section stripped from textDelta and salvaged to canonical dot name
    const streamed: string[] = [];
    const step2 = await provider.runAgentStep!({
      providerPreset: 'siliconflow',
      baseUrl: 'https://api.siliconflow.cn/v1',
      model: 'Pro/moonshotai/Kimi-K2.6',
      apiKey: 'sk-sf',
      timeoutMs: 10_000,
      enableStreaming: true,
      systemPrompt: 'sys',
      tools: dotTools,
      messages: [{ role: 'user', content: '拆通知' }],
      onDelta: { onTextDelta: (c) => streamed.push(c) },
    });
    expect(streamed.join('')).toBe('收到。');
    expect(step2.text).toBe('收到。');
    expect(step2.toolCalls[0].name).toBe('skills.load');
    expect(step2.salvagedFromTextMarkup).toBe(true);
  });

  it('filters leaked double-pipe DSML markup across split chunks and salvages all tool calls (ISS-056)', async () => {
    const sseChunks = [
      'data: {"choices":[{"delta":{"content":"<｜"}}]}\n\n',
      'data: {"choices":[{"delta":{"content":"｜DSML｜"}}]}\n\n',
      'data: {"choices":[{"delta":{"content":"｜ calls>\\n<｜｜DSML｜｜ invoke name=\\"context.get_daily_snapshot\\">\\n<｜｜DSML｜｜ parameter name=\\"date\\" string=\\"true\\">2026-12-21</｜｜DSML｜｜ parameter>\\n</｜｜DSML｜｜ invoke>\\n"}}]}\n\n',
      'data: {"choices":[{"delta":{"content":"<｜｜DSML｜｜ invoke name=\\"records.query\\">\\n<｜｜DSML｜｜ parameter name=\\"collection\\" string=\\"true\\">sleepRecords</｜｜DSML｜｜ parameter>\\n<｜｜DSML｜｜ parameter name=\\"dateRange\\" string=\\"false\\">{\\"start\\": \\"2026-12-14\\", \\"end\\": \\"2026-12-21\\"}</｜｜DSML｜｜ parameter>\\n<｜｜DSML｜｜ parameter name=\\"limit\\" string=\\"false\\">14</｜｜DSML｜｜ parameter>\\n</｜｜DSML｜｜ invoke>\\n</｜"}}]}\n\n',
      'data: {"choices":[{"delta":{"content":"｜DSML｜｜ calls>"}}]}\n\n',
      'data: [DONE]\n\n',
    ];
    const fetchMock = vi.fn(async () => new Response(sseChunks.join(''), {
      status: 200,
      headers: { 'content-type': 'text/event-stream' },
    }));

    const streamedText: string[] = [];
    const provider = createOpenAICompatibleProvider({ fetchImpl: fetchMock as typeof fetch });
    const result = await provider.runAgentStep!({
      providerPreset: 'deepseek',
      baseUrl: 'https://api.deepseek.com/v1',
      model: 'deepseek-chat',
      apiKey: 'sk-ds',
      timeoutMs: 10_000,
      enableStreaming: true,
      systemPrompt: 'sys',
      tools: [
        {
          name: 'context.get_daily_snapshot',
          description: 'Daily snapshot',
          parameters: { type: 'object', properties: { date: { type: 'string' } } },
        },
        {
          name: 'records.query',
          description: 'Query records',
          parameters: { type: 'object', properties: { collection: { type: 'string' } } },
        },
      ],
      messages: [{ role: 'user', content: '你能看看我最近的一些记录吗？' }],
      onDelta: {
        onTextDelta: (chunk) => streamedText.push(chunk),
      },
    });

    expect(streamedText.join('')).toBe('');
    expect(result.text).toBe('');
    expect(result.finishReason).toBe('tool_calls');
    expect(result.toolCalls).toEqual([
      {
        id: 'dsml_call_1',
        name: 'context.get_daily_snapshot',
        argumentsRaw: '{"date":"2026-12-21"}',
        argumentsParsed: { date: '2026-12-21' },
      },
      {
        id: 'dsml_call_2',
        name: 'records.query',
        argumentsRaw: '{"collection":"sleepRecords","dateRange":{"start":"2026-12-14","end":"2026-12-21"},"limit":14}',
        argumentsParsed: {
          collection: 'sleepRecords',
          dateRange: { start: '2026-12-14', end: '2026-12-21' },
          limit: 14,
        },
      },
    ]);
  });

  it('preserves salvaged DSML tool calls when tools are omitted and visible text is empty so fast_path can escalate, while stripping stray markup when visible text exists (ISS-057)', async () => {
    const emptyVisibleSse = [
      'data: {"choices":[{"delta":{"reasoning_content":"我先尝试加载技能。"}}]}\n\n',
      'data: {"choices":[{"delta":{"content":"<｜｜DSML｜｜ calls>\\n<｜｜DSML｜｜ invoke name=\\"skills.load\\">\\n<｜｜DSML｜｜ parameter name=\\"name\\" string=\\"true\\">task-and-energy-planning</｜｜DSML｜｜ parameter>\\n</｜｜DSML｜｜ invoke>\\n</｜｜DSML｜｜ calls>"}}]}\n\n',
      'data: [DONE]\n\n',
    ];
    const mixedVisibleSse = [
      'data: {"choices":[{"delta":{"content":"先别慌，我们先把三门课排个复习顺序。<｜｜DSML｜｜ calls><｜｜DSML｜｜ invoke name=\\"skills.load\\"><｜｜DSML｜｜ parameter name=\\"name\\" string=\\"true\\">exam-planning</｜｜DSML｜｜ parameter></｜｜DSML｜｜ invoke></｜｜DSML｜｜ calls>"}}]}\n\n',
      'data: [DONE]\n\n',
    ];
    let idx = 0;
    const fetchMock = vi.fn(async () => {
      idx += 1;
      return new Response((idx === 1 ? emptyVisibleSse : mixedVisibleSse).join(''), {
        status: 200,
        headers: { 'content-type': 'text/event-stream' },
      });
    });

    const provider = createOpenAICompatibleProvider({ fetchImpl: fetchMock as typeof fetch });

    const streamedEmpty: string[] = [];
    const stepEmpty = await provider.runAgentStep!({
      providerPreset: 'deepseek',
      baseUrl: 'https://api.deepseek.com/v1',
      model: 'deepseek-chat',
      apiKey: 'sk-ds',
      timeoutMs: 10_000,
      enableStreaming: true,
      systemPrompt: 'sys',
      tools: undefined,
      messages: [{ role: 'user', content: '随便聊聊' }],
      onDelta: { onTextDelta: (chunk) => streamedEmpty.push(chunk) },
    });

    expect(streamedEmpty.join('')).toBe('');
    expect(stepEmpty.text).toBe('');
    expect(stepEmpty.finishReason).toBe('tool_calls');
    expect(stepEmpty.toolCalls).toEqual([
      {
        id: 'dsml_call_1',
        name: 'skills.load',
        argumentsRaw: '{"name":"task-and-energy-planning"}',
        argumentsParsed: { name: 'task-and-energy-planning' },
      },
    ]);

    const streamedMixed: string[] = [];
    const stepMixed = await provider.runAgentStep!({
      providerPreset: 'deepseek',
      baseUrl: 'https://api.deepseek.com/v1',
      model: 'deepseek-chat',
      apiKey: 'sk-ds',
      timeoutMs: 10_000,
      enableStreaming: true,
      systemPrompt: 'sys',
      tools: [],
      messages: [{ role: 'user', content: '随便聊聊' }],
      onDelta: { onTextDelta: (chunk) => streamedMixed.push(chunk) },
    });

    expect(streamedMixed.join('')).toBe('先别慌，我们先把三门课排个复习顺序。');
    expect(stepMixed.text).toBe('先别慌，我们先把三门课排个复习顺序。');
    expect(stepMixed.toolCalls).toEqual([]);
  });

  it('allocates sufficient tiered max_tokens for thinking models (8192) vs standard models (4096) and recognizes deepseek-flash (ISS-058)', async () => {
    const capturedBodies: Array<Record<string, unknown>> = [];
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      capturedBodies.push(JSON.parse(String(init?.body)));
      return createJsonResponse(200, {
        choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: '好的' } }],
        output_text: '好的',
      });
    });

    const provider = createOpenAICompatibleProvider({ fetchImpl: fetchMock as typeof fetch });

    // 1. Official deepseek-flash (inherent thinking model) -> 8192 and does NOT send thinking: disabled
    await provider.runAgentStep!({
      providerPreset: 'deepseek',
      baseUrl: 'https://api.deepseek.com/v1',
      model: 'deepseek-flash',
      apiKey: 'sk-ds',
      timeoutMs: 10_000,
      systemPrompt: 'sys',
      tools: SAMPLE_TOOLS,
      messages: [{ role: 'user', content: '排期末复习' }],
    });
    expect(capturedBodies[0].max_tokens).toBe(8192);
    expect(capturedBodies[0].thinking).toBeUndefined();

    // 2. Standard OpenAI non-thinking model -> 4096
    await provider.runAgentStep!({
      providerPreset: 'openai',
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-4.1-mini',
      apiKey: 'sk-openai',
      timeoutMs: 10_000,
      systemPrompt: 'sys',
      tools: SAMPLE_TOOLS,
      messages: [{ role: 'user', content: '查任务' }],
    });
    expect(capturedBodies[1].max_output_tokens).toBe(4096);

    // 3. Explicit reasoningEffort on any model -> 8192
    await provider.runAgentStep!({
      providerPreset: 'openai',
      baseUrl: 'https://api.openai.com/v1',
      model: 'o3-mini',
      apiKey: 'sk-openai',
      timeoutMs: 10_000,
      reasoningEffort: 'high',
      systemPrompt: 'sys',
      tools: SAMPLE_TOOLS,
      messages: [{ role: 'user', content: '深度推理' }],
    });
    expect(capturedBodies[2].max_output_tokens).toBe(8192);

    // 4. Explicit maxTokens override is respected
    await provider.runAgentStep!({
      providerPreset: 'deepseek',
      baseUrl: 'https://api.deepseek.com/v1',
      model: 'deepseek-flash',
      apiKey: 'sk-ds',
      timeoutMs: 10_000,
      maxTokens: 2048,
      systemPrompt: 'sys',
      tools: SAMPLE_TOOLS,
      messages: [{ role: 'user', content: '简短回复' }],
    });
    expect(capturedBodies[3].max_tokens).toBe(2048);
  });

  it('encodes dotted tool names on the wire for official DeepSeek so native tool_calls succeed without HTTP 400 XML fallback (ISS-059)', async () => {
    const capturedBodies: Array<Record<string, unknown>> = [];
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      capturedBodies.push(body);
      const sentTools = (body.tools as Array<{ function: { name: string } }>) ?? [];
      for (const t of sentTools) {
        if (!/^[a-zA-Z0-9_-]+$/.test(t.function.name)) {
          return createJsonResponse(400, {
            error: {
              message: `Invalid 'tools[0].function.name': Expected '^[a-zA-Z0-9_-]+$'.`,
            },
          });
        }
      }
      return createJsonResponse(200, {
        choices: [
          {
            finish_reason: 'tool_calls',
            message: {
              role: 'assistant',
              content: '',
              reasoning_content: '先查待办记录。',
              tool_calls: [
                {
                  id: 'call_ds_native_1',
                  type: 'function',
                  function: { name: 'records__query', arguments: '{"collection":"tasks"}' },
                },
              ],
            },
          },
        ],
      });
    });

    const provider = createOpenAICompatibleProvider({ fetchImpl: fetchMock as typeof fetch });
    const step = await provider.runAgentStep!({
      providerPreset: 'deepseek',
      baseUrl: 'https://api.deepseek.com/v1',
      model: 'deepseek-flash',
      apiKey: 'sk-ds',
      timeoutMs: 10_000,
      systemPrompt: 'sys',
      tools: [
        {
          name: 'skills.load',
          description: 'Load skill',
          parameters: { type: 'object', properties: { name: { type: 'string' } } },
        },
        {
          name: 'records.query',
          description: 'Query records',
          parameters: { type: 'object', properties: { collection: { type: 'string' } } },
        },
      ],
      messages: [{ role: 'user', content: '查待办' }],
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(step.usedXmlFallback).toBe(false);
    expect(step.salvagedFromTextMarkup).toBe(false);
    const sentTools = capturedBodies[0].tools as Array<{ function: { name: string } }>;
    expect(sentTools.map((t) => t.function.name)).toEqual(['records__query', 'skills__load']);
    expect(step.toolCalls).toEqual([
      {
        id: 'call_ds_native_1',
        name: 'records.query',
        argumentsRaw: '{"collection":"tasks"}',
        argumentsParsed: { collection: 'tasks' },
      },
    ]);
  });

  it('filters streamed <think> blocks, forwards onOrphanThinkClose, and eliminates fenced DSML empty shells (RC-3)', async () => {
    const thinkSse = [
      'data: {"choices":[{"delta":{"content":"<thi"}}]}\n\n',
      'data: {"choices":[{"delta":{"content":"nk>先核对日期</th"}}]}\n\n',
      'data: {"choices":[{"delta":{"content":"ink>\\n今天有两门课。"}}]}\n\n',
      'data: [DONE]\n\n',
    ];
    const orphanSse = [
      'data: {"choices":[{"delta":{"content":"先查记录再回答。"}}]}\n\n',
      'data: {"choices":[{"delta":{"content":"</thi"}}]}\n\n',
      'data: {"choices":[{"delta":{"content":"nk>  真正回答。"}}]}\n\n',
      'data: [DONE]\n\n',
    ];
    const fencedDsmlSse = [
      'data: {"choices":[{"delta":{"content":"先查一下。\\n```xml\\n<｜DSML｜function_calls>\\n<｜DSML｜invoke name=\\"list_tasks\\">{\\"date\\":\\"2026-12-22\\"}</｜DSML｜invoke>\\n</｜DSML｜function_calls>\\n```\\n稍候。"}}]}\n\n',
      'data: [DONE]\n\n',
    ];
    let callIdx = 0;
    const fetchMock = vi.fn(async () => {
      callIdx += 1;
      const body = callIdx === 1 ? thinkSse : callIdx === 2 ? orphanSse : fencedDsmlSse;
      return new Response(body.join(''), {
        status: 200,
        headers: { 'content-type': 'text/event-stream' },
      });
    });

    const provider = createOpenAICompatibleProvider({ fetchImpl: fetchMock as typeof fetch });

    // 1. 成对 <think> 流式静默过滤
    const thinkDeltas: string[] = [];
    const thinkStep = await provider.runAgentStep!({
      providerPreset: 'deepseek',
      baseUrl: 'https://api.deepseek.com/v1',
      model: 'deepseek-chat',
      apiKey: 'sk-ds',
      timeoutMs: 10_000,
      enableStreaming: true,
      systemPrompt: 'sys',
      tools: SAMPLE_TOOLS,
      messages: [{ role: 'user', content: '今天有课吗' }],
      onDelta: { onTextDelta: (c) => thinkDeltas.push(c) },
    });
    expect(thinkDeltas.join('')).toBe('今天有两门课。');
    expect(thinkStep.text).toBe('今天有两门课。');

    // 2. 孤立 </think> 触发 onOrphanThinkClose 回调且不吐出 </think>
    let orphanVisible = '';
    const onOrphanThinkClose = vi.fn(() => {
      orphanVisible = '';
    });
    const orphanStep = await provider.runAgentStep!({
      providerPreset: 'deepseek',
      baseUrl: 'https://api.deepseek.com/v1',
      model: 'deepseek-chat',
      apiKey: 'sk-ds',
      timeoutMs: 10_000,
      enableStreaming: true,
      systemPrompt: 'sys',
      tools: SAMPLE_TOOLS,
      messages: [{ role: 'user', content: '极简回答' }],
      onDelta: {
        onTextDelta: (c) => { orphanVisible += c; },
        onOrphanThinkClose,
      },
    });
    expect(onOrphanThinkClose).toHaveBeenCalledTimes(1);
    expect(orphanVisible).toBe('真正回答。');
    expect(orphanStep.text).toBe('真正回答。');

    // 3. 围栏包裹 DSML 流式不留 ```xml 空壳；原生工具模式下不把 ```xml 示范块当作真实工具执行（AI-011）
    const fencedDeltas: string[] = [];
    const fencedStep = await provider.runAgentStep!({
      providerPreset: 'deepseek',
      baseUrl: 'https://api.deepseek.com/v1',
      model: 'deepseek-chat',
      apiKey: 'sk-ds',
      timeoutMs: 10_000,
      enableStreaming: true,
      systemPrompt: 'sys',
      tools: SAMPLE_TOOLS,
      messages: [{ role: 'user', content: '查任务' }],
      onDelta: { onTextDelta: (c) => fencedDeltas.push(c) },
    });
    expect(fencedDeltas.join('')).toBe('先查一下。\n\n稍候。');
    expect(fencedDeltas.join('')).not.toContain('```');
    expect(fencedStep.toolCalls).toEqual([]);
  });

  it('AI-063: does not mark probe model supported on salvaged markup, handles 501 fallback, and prefers chat-completions native tools before XML', async () => {
    resetAgentModelCapabilityCacheForTests();
    const fetchMock = vi
      .fn()
      // 1) Salvaged DSML text leak on probe model must NOT cache as supported
      .mockResolvedValueOnce(createJsonResponse(200, {
        output: [{
          type: 'message',
          content: [{ type: 'output_text', text: '<｜DSML｜invoke name="list_tasks">{"date":"2026-12-27"}</｜DSML｜invoke>' }],
        }],
      }))
      // 2) /responses returns 501 tool-unsupported -> /chat/completions native tools succeeds
      .mockResolvedValueOnce(createJsonResponse(501, {
        error: { message: 'tools not supported on responses endpoint' },
      }))
      .mockResolvedValueOnce(createJsonResponse(200, {
        choices: [{
          finish_reason: 'tool_calls',
          message: {
            role: 'assistant',
            content: '',
            tool_calls: [{ id: 'c1', type: 'function', function: { name: 'list_tasks', arguments: '{"date":"2026-12-27"}' } }],
          },
        }],
      }));

    const provider = createOpenAICompatibleProvider({ fetchImpl: fetchMock as typeof fetch });
    const salvaged = await provider.runAgentStep!({
      providerPreset: 'new-api',
      baseUrl: 'https://relay.example.com/v1',
      model: 'probe-model-salvaged',
      apiKey: 'sk-relay',
      timeoutMs: 10_000,
      systemPrompt: 'sys',
      tools: SAMPLE_TOOLS,
      messages: [{ role: 'user', content: '查任务' }],
    });
    expect(salvaged.salvagedFromTextMarkup).toBe(true);
    expect(resolveAgentModelToolProfile('new-api', 'probe-model-salvaged', 'https://relay.example.com/v1').nativeToolsMode).toBe('probe');

    const fallbackNative = await provider.runAgentStep!({
      providerPreset: 'new-api',
      baseUrl: 'https://relay.example.com/v1',
      model: 'chat-native-only',
      apiKey: 'sk-relay',
      timeoutMs: 10_000,
      systemPrompt: 'sys',
      tools: SAMPLE_TOOLS,
      messages: [{ role: 'user', content: '查任务' }],
    });
    expect(fallbackNative.surface).toBe('chat-completions');
    expect(fallbackNative.usedXmlFallback).toBe(false);
    expect(fallbackNative.toolCalls[0]?.name).toBe('list_tasks');
  });

  it('attaches stream_options.include_usage on streaming chat completions when supported and captures trailing usage chunk', async () => {
    const capturedBodies: Array<Record<string, unknown>> = [];
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      capturedBodies.push(JSON.parse(String(init?.body)));
      return createChunkedSseResponse([
        'data: {"choices":[{"delta":{"content":"用量测试"}}]}\n\n',
        'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\n',
        'data: {"choices":[],"usage":{"prompt_tokens":980,"completion_tokens":14,"prompt_cache_hit_tokens":768,"prompt_cache_miss_tokens":212}}\n\n',
        'data: [DONE]\n\n',
      ], 0);
    });

    const provider = createOpenAICompatibleProvider({ fetchImpl: fetchMock as typeof fetch });
    const streamRes = await provider.runAgentStep!({
      providerPreset: 'deepseek',
      baseUrl: 'https://api.deepseek.com/v1',
      model: 'deepseek-chat',
      apiKey: 'sk-ds',
      timeoutMs: 10_000,
      enableStreaming: true,
      systemPrompt: 'sys',
      tools: SAMPLE_TOOLS,
      messages: [{ role: 'user', content: '查用量' }],
    });

    expect(capturedBodies[0].stream).toBe(true);
    expect(capturedBodies[0].stream_options).toEqual({ include_usage: true });
    expect(streamRes.text).toBe('用量测试');
    expect(streamRes.usage).toEqual({
      promptTokens: 980,
      completionTokens: 14,
      cachedInputTokens: 768,
      cacheMissTokens: 212,
    });

    // Non-streaming must NOT include stream_options.
    await provider.runAgentStep!({
      providerPreset: 'deepseek',
      baseUrl: 'https://api.deepseek.com/v1',
      model: 'deepseek-chat',
      apiKey: 'sk-ds',
      timeoutMs: 10_000,
      enableStreaming: false,
      systemPrompt: 'sys',
      tools: SAMPLE_TOOLS,
      messages: [{ role: 'user', content: '非流式' }],
    });
    expect(capturedBodies[1].stream_options).toBeUndefined();

    // Presets with supportsStreamIncludeUsage: false (e.g. zhipu) omit stream_options.
    await provider.runAgentStep!({
      providerPreset: 'zhipu',
      baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
      model: 'glm-4.5-flash',
      apiKey: 'sk-zp',
      timeoutMs: 10_000,
      enableStreaming: true,
      systemPrompt: 'sys',
      tools: SAMPLE_TOOLS,
      messages: [{ role: 'user', content: '智谱流式' }],
    });
    expect(capturedBodies[2].stream).toBe(true);
    expect(capturedBodies[2].stream_options).toBeUndefined();
  });

  it('isolates native-tool unsupported cache across distinct relay baseUrls for the same preset and model', async () => {
    const relayA = 'https://relay-a.example.com/v1';
    const relayB = 'https://relay-b.example.com/v1';

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const body = JSON.parse(String(init?.body));
      if (url.startsWith(relayA) && body.tools) {
        return createJsonResponse(400, {
          error: { message: 'Model does not support function calling tools' },
        });
      }
      return createJsonResponse(200, {
        status: 'completed',
        output_text: url.startsWith(relayA) ? 'relay-a xml ok' : 'relay-b native ok',
      });
    });

    const provider = createOpenAICompatibleProvider({ fetchImpl: fetchMock as typeof fetch });

    const stepA = await provider.runAgentStep!({
      providerPreset: 'new-api',
      baseUrl: relayA,
      model: 'shared-relay-model',
      apiKey: 'sk-a',
      timeoutMs: 10_000,
      systemPrompt: 'sys',
      tools: SAMPLE_TOOLS,
      messages: [{ role: 'user', content: 'hi' }],
    });
    expect(stepA.usedXmlFallback).toBe(true);
    expect(isModelNativeToolUnsupported('new-api', 'shared-relay-model', relayA)).toBe(true);
    expect(isModelNativeToolUnsupported('new-api', 'shared-relay-model', relayB)).toBe(false);

    // Relay B must still attempt and succeed with native tools without being polluted by Relay A.
    const stepB = await provider.runAgentStep!({
      providerPreset: 'new-api',
      baseUrl: relayB,
      model: 'shared-relay-model',
      apiKey: 'sk-b',
      timeoutMs: 10_000,
      systemPrompt: 'sys',
      tools: SAMPLE_TOOLS,
      messages: [{ role: 'user', content: 'hi' }],
    });
    expect(stepB.usedXmlFallback).toBe(false);
    expect(stepB.text).toBe('relay-b native ok');
  });

  it('strips leaked <ds_safety> tags live during streaming runAgentStep and handles non-SSE JSON fallback', async () => {
    const fetchMock = vi
      .fn()
      .mockImplementationOnce(async () => createChunkedSseResponse([
        'data: {"choices":[{"delta":{"content":"<ds_saf"}}]}\n\n',
        'data: {"choices":[{"delta":{"content":"ety>安全标签</ds_sa"}}]}\n\n',
        'data: {"choices":[{"delta":{"content":"fety>\\n\\n你好，今天安排好了。"}}]}\n\n',
        'data: [DONE]\n\n',
      ], 0))
      .mockImplementationOnce(async () => createJsonResponse(200, {
        choices: [
          {
            finish_reason: 'stop',
            message: { role: 'assistant', content: '非SSE回退正文' },
          },
        ],
      }));

    const provider = createOpenAICompatibleProvider({ fetchImpl: fetchMock as typeof fetch });

    const streamed: string[] = [];
    const safetyStep = await provider.runAgentStep!({
      providerPreset: 'deepseek',
      baseUrl: 'https://api.deepseek.com/v1',
      model: 'deepseek-chat',
      apiKey: 'sk-ds',
      timeoutMs: 10_000,
      enableStreaming: true,
      systemPrompt: 'sys',
      tools: [],
      messages: [{ role: 'user', content: '你好' }],
      onDelta: { onTextDelta: (c) => streamed.push(c) },
    });
    expect(streamed.join('')).toBe('你好，今天安排好了。');
    expect(safetyStep.text).toBe('你好，今天安排好了。');

    const fallbackStep = await provider.runAgentStep!({
      providerPreset: 'deepseek',
      baseUrl: 'https://api.deepseek.com/v1',
      model: 'deepseek-chat',
      apiKey: 'sk-ds',
      timeoutMs: 10_000,
      enableStreaming: true,
      systemPrompt: 'sys',
      tools: [],
      messages: [{ role: 'user', content: '回退' }],
    });
    expect(fallbackStep.text).toBe('非SSE回退正文');
  });
});
