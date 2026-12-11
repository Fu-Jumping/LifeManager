// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { ProviderValidationHttpError } from '../providerRegistry';
import {
  createSseDeltaFeeder,
  extractChatPlainText,
  extractChatPlainTextWithMeta,
  extractResponsesPlainTextWithMeta,
  parseChatCompletionsAgentStep,
  parseChatCompletionsStructuredBody,
  parseChatCompletionsStructuredBodyWithMeta,
  parseResponsesAgentStep,
  parseResponsesStructuredBodyWithMeta,
} from './structuredOutput';

const STREAM_JSON = '{"ok":true}';

describe('structured output reasoning extraction', () => {
  it('accumulates chat-completions reasoning_content deltas without polluting the content text', () => {
    const sse = [
      'data: {"choices":[{"delta":{"reasoning_content":"让我想想"}}]}',
      '',
      'data: {"choices":[{"delta":{"content":"{\\"ok\\""}}]}',
      '',
      'data: {"choices":[{"delta":{"content":":true}"}}]}',
      '',
      'data: [DONE]',
      '',
    ].join('\n');

    const result = parseChatCompletionsStructuredBodyWithMeta(sse);
    expect(result.value).toEqual({ ok: true });
    expect(result.reasoning).toBe('让我想想');
  });

  it('reads non-streaming chat-completions message.reasoning_content and the reasoning alias', () => {
    const payload = {
      choices: [{
        message: {
          content: STREAM_JSON,
          reasoning_content: '先分析输入',
        },
      }],
    };

    const result = parseChatCompletionsStructuredBodyWithMeta(JSON.stringify(payload));
    expect(result.value).toEqual({ ok: true });
    expect(result.reasoning).toBe('先分析输入');

    const aliasPayload = {
      choices: [{
        message: {
          content: STREAM_JSON,
          reasoning: '别名思考',
        },
      }],
    };
    const aliasResult = parseChatCompletionsStructuredBodyWithMeta(JSON.stringify(aliasPayload));
    expect(aliasResult.reasoning).toBe('别名思考');
  });

  it('extracts plain chat text alongside reasoning deltas', () => {
    const sse = [
      'data: {"choices":[{"delta":{"reasoning_content":"思考中"}}]}',
      '',
      'data: {"choices":[{"delta":{"content":"你好"}}]}',
      '',
      'data: [DONE]',
      '',
    ].join('\n');

    const result = extractChatPlainTextWithMeta(sse);
    expect(result.value).toBe('你好');
    expect(result.reasoning).toBe('思考中');
  });

  it('keeps responses reasoning summary deltas out of the content accumulator', () => {
    const sse = [
      'event: response.reasoning_summary_text.delta',
      'data: {"type":"response.reasoning_summary_text.delta","delta":"第一步"}',
      '',
      'event: response.output_text.delta',
      'data: {"type":"response.output_text.delta","delta":"{\\"ok\\""}',
      '',
      'event: response.output_text.delta',
      'data: {"type":"response.output_text.delta","delta":":true}"}',
      '',
      'event: response.completed',
      'data: {"type":"response.completed","response":{}}',
      '',
    ].join('\n');

    const result = parseResponsesStructuredBodyWithMeta(sse);
    expect(result.value).toEqual({ ok: true });
    expect(result.reasoning).toBe('第一步');
  });

  it('falls back to reasoning summary items in the completed responses payload', () => {
    const completedData = JSON.stringify({
      type: 'response.completed',
      response: {
        output: [
          {
            type: 'reasoning',
            summary: [{ type: 'summary_text', text: '完成事件里的思考' }],
          },
          {
            type: 'message',
            content: [{ type: 'output_text', text: STREAM_JSON }],
          },
        ],
      },
    });
    const sse = [
      'event: response.completed',
      `data: ${completedData}`,
      '',
    ].join('\n');

    const result = parseResponsesStructuredBodyWithMeta(sse);
    expect(result.value).toEqual({ ok: true });
    expect(result.reasoning).toBe('完成事件里的思考');
  });

  it('reads non-streaming responses reasoning output items', () => {
    const payload = {
      output: [
        {
          type: 'reasoning',
          summary: [
            { type: 'summary_text', text: '非流式' },
            { type: 'summary_text', text: '思考' },
          ],
        },
        {
          type: 'message',
          content: [{ type: 'output_text', text: '回答正文' }],
        },
      ],
    };

    const result = extractResponsesPlainTextWithMeta(JSON.stringify(payload));
    expect(result.value).toBe('回答正文');
    expect(result.reasoning).toBe('非流式思考');
  });

  it('omits reasoning when the provider returns none', () => {
    const payload = {
      choices: [{
        message: {
          content: STREAM_JSON,
        },
      }],
    };

    const result = parseChatCompletionsStructuredBodyWithMeta(JSON.stringify(payload));
    expect(result.value).toEqual({ ok: true });
    expect(result.reasoning).toBeUndefined();

    const plainResult = extractChatPlainTextWithMeta('{"choices":[{"message":{"content":"正文"}}]}');
    expect(plainResult.value).toBe('正文');
    expect(plainResult.reasoning).toBeUndefined();
  });

  it('keeps legacy exports behavior-compatible on the delegation path', () => {
    const payload = {
      choices: [{
        message: {
          content: STREAM_JSON,
          reasoning_content: '思考',
        },
      }],
    };

    // 旧导出仍然只返回正文/解析结果，不携带思考字段（调用方零改动）。
    expect(parseChatCompletionsStructuredBody(JSON.stringify(payload))).toEqual({ ok: true });
    expect(extractChatPlainText(JSON.stringify({
      choices: [{ message: { content: '正文', reasoning_content: '思考' } }],
    }))).toBe('正文');
  });
});

describe('structured output streaming callback variant', () => {
  const CHAT_SSE = [
    'data: {"choices":[{"delta":{"reasoning_content":"先想一步"}}]}',
    '',
    'data: {"choices":[{"delta":{"content":"你好"}}]}',
    '',
    'data: {"choices":[{"delta":{"reasoning_content":"再想一步"}}]}',
    '',
    'data: {"choices":[{"delta":{"content":"，世界"}}]}',
    '',
    'data: [DONE]',
    '',
  ].join('\n');

  const RESPONSES_SSE = [
    'event: response.reasoning_summary_text.delta',
    'data: {"delta":"推理一"}',
    '',
    'event: response.output_text.delta',
    'data: {"delta":"结论一"}',
    '',
    'event: response.output_text.delta',
    'data: {"delta":"结论二"}',
    '',
    'event: response.completed',
    'data: {"type":"response.completed","response":{}}',
    '',
  ].join('\n');

  const collectCallbacks = () => {
    const text: string[] = [];
    const reasoning: string[] = [];
    return {
      text,
      reasoning,
      callbacks: {
        onTextDelta: (delta: string) => text.push(delta),
        onReasoningDelta: (delta: string) => reasoning.push(delta),
      },
    };
  };

  it('dispatches per-event deltas on the chat-completions path with identical final results', () => {
    const collected = collectCallbacks();
    const withCallbacks = extractChatPlainTextWithMeta(CHAT_SSE, collected.callbacks);
    const withoutCallbacks = extractChatPlainTextWithMeta(CHAT_SSE);

    expect(collected.text).toEqual(['你好', '，世界']);
    expect(collected.reasoning).toEqual(['先想一步', '再想一步']);
    expect(withCallbacks.value).toBe(withoutCallbacks.value);
    expect(withCallbacks.reasoning).toBe(withoutCallbacks.reasoning);
  });

  it('dispatches per-event deltas on the responses path with identical final results', () => {
    const collected = collectCallbacks();
    const structuredSse = [
      'event: response.reasoning_summary_text.delta',
      'data: {"delta":"推理一"}',
      '',
      'event: response.output_text.delta',
      'data: {"delta":"{\\"ok\\""}',
      '',
      'event: response.output_text.delta',
      'data: {"delta":":true}"}',
      '',
      'event: response.completed',
      'data: {"type":"response.completed","response":{}}',
      '',
    ].join('\n');
    const withCallbacks = parseResponsesStructuredBodyWithMeta(structuredSse, collected.callbacks);
    const withoutCallbacks = parseResponsesStructuredBodyWithMeta(structuredSse);

    expect(collected.text).toEqual(['{"ok"', ':true}']);
    expect(collected.reasoning).toEqual(['推理一']);
    expect(withCallbacks.value).toEqual(withoutCallbacks.value);
    expect(withCallbacks.reasoning).toBe(withoutCallbacks.reasoning);
  });

  it('dispatches structured chat deltas without changing the parsed payload', () => {
    const structuredSse = [
      'data: {"choices":[{"delta":{"content":"{\\"ok\\""}}]}',
      '',
      'data: {"choices":[{"delta":{"content":":true}"}}]}',
      '',
    ].join('\n');
    const collected = collectCallbacks();
    const withCallbacks = parseChatCompletionsStructuredBodyWithMeta(structuredSse, collected.callbacks);
    const withoutCallbacks = parseChatCompletionsStructuredBodyWithMeta(structuredSse);

    expect(collected.text).toEqual(['{"ok"', ':true}']);
    expect(withCallbacks.value).toEqual(withoutCallbacks.value);
  });

  it('feeds chunk-split SSE text through the live delta feeder with the same accumulation', () => {
    const collected = collectCallbacks();
    const feeder = createSseDeltaFeeder({ forResponses: false }, collected.callbacks);
    // 事件边界被拆进不同 chunk：逐段喂入必须与整段解析累积一致。
    const chunks = [
      'data: {"choices":[{"delta":{"reasoning_content":"跨',
      '块思考"}}]}\n\ndata: {"choices":[{"del',
      'ta":{"content":"分段"}}]}\n\n',
      'data: [DONE]\n\n',
    ];
    chunks.forEach((chunk) => feeder.push(chunk));
    feeder.end();

    expect(collected.reasoning).toEqual(['跨块思考']);
    expect(collected.text).toEqual(['分段']);
  });

  it('throws a structured error from the feeder when an SSE error event arrives', () => {
    const feeder = createSseDeltaFeeder({ forResponses: true }, collectCallbacks().callbacks);
    // 错误事件在完整块就绪时立即抛出（push 阶段），与整段路径错误语义一致。
    expect(() => feeder.push('event: response.failed\ndata: {"error":{"message":"boom"}}\n\n')).toThrow('boom');
  });
});

// 解析失败时已累积的思考不能随异常丢弃：挂到错误对象上供上层失败结果透传。
describe('structured output error reasoning attachment', () => {
  const captureThrow = (fn: () => unknown): unknown => {
    try {
      fn();
    } catch (error) {
      return error;
    }
    throw new Error('expected the call to throw');
  };

  it('carries accumulated reasoning on streaming finalize errors (chat-completions face)', () => {
    const sse = [
      'data: {"choices":[{"delta":{"reasoning_content":"先想一步"}}]}',
      '',
      'data: {"choices":[{"delta":{"content":"这不是"}}]}',
      '',
      'data: {"choices":[{"delta":{"content":"JSON"}}]}',
      '',
      'data: [DONE]',
      '',
    ].join('\n');

    const error = captureThrow(() => parseChatCompletionsStructuredBodyWithMeta(sse));
    expect(error).toBeInstanceOf(ProviderValidationHttpError);
    expect((error as { reasoning?: string }).reasoning).toBe('先想一步');
  });

  it('carries accumulated reasoning on streaming finalize errors (responses face)', () => {
    const sse = [
      'event: response.reasoning_summary_text.delta',
      'data: {"delta":"推理一"}',
      '',
      'event: response.output_text.delta',
      'data: {"delta":"也不是"}',
      '',
      'event: response.output_text.delta',
      'data: {"delta":"JSON"}',
      '',
      'event: response.completed',
      'data: {"type":"response.completed","response":{}}',
      '',
    ].join('\n');

    const error = captureThrow(() => parseResponsesStructuredBodyWithMeta(sse));
    expect(error).toBeInstanceOf(ProviderValidationHttpError);
    expect((error as { reasoning?: string }).reasoning).toBe('推理一');
  });

  it('leaves the error object untouched when no reasoning was accumulated', () => {
    const sse = [
      'data: {"choices":[{"delta":{"content":"这不是"}}]}',
      '',
      'data: {"choices":[{"delta":{"content":"JSON"}}]}',
      '',
      'data: [DONE]',
      '',
    ].join('\n');

    const error = captureThrow(() => parseChatCompletionsStructuredBodyWithMeta(sse));
    expect(error).toBeInstanceOf(ProviderValidationHttpError);
    expect('reasoning' in (error as object)).toBe(false);
  });
});

describe('agent step parsing (chat-completions & responses)', () => {
  it('parses non-streaming chat-completions tool_calls, opaque ids, extra_content, and cache usage', () => {
    const payload = {
      choices: [
        {
          finish_reason: 'tool_calls',
          message: {
            role: 'assistant',
            content: null,
            reasoning_content: '需要先查日程',
            extra_content: { google: { thought_signature: 'msg-sig' } },
            tool_calls: [
              {
                id: 'functions.list_tasks:0',
                type: 'function',
                extra_content: { google: { thought_signature: 'tc-sig' } },
                function: {
                  name: 'list_tasks',
                  arguments: '{"date":"2026-12-10"}',
                },
              },
              {
                id: 'ping:1',
                type: 'function',
                function: {
                  name: 'ping',
                  arguments: '',
                },
              },
            ],
          },
        },
      ],
      usage: {
        prompt_tokens: 1200,
        completion_tokens: 45,
        prompt_cache_hit_tokens: 1024,
        prompt_cache_miss_tokens: 176,
      },
    };

    const result = parseChatCompletionsAgentStep(JSON.stringify(payload));
    expect(result.text).toBe('');
    expect(result.reasoning).toBe('需要先查日程');
    expect(result.finishReason).toBe('tool_calls');
    expect(result.extraContent).toEqual({ google: { thought_signature: 'msg-sig' } });
    expect(result.usage).toEqual({
      promptTokens: 1200,
      completionTokens: 45,
      cachedInputTokens: 1024,
      cacheMissTokens: 176,
    });
    expect(result.toolCalls).toEqual([
      {
        id: 'functions.list_tasks:0',
        name: 'list_tasks',
        argumentsRaw: '{"date":"2026-12-10"}',
        argumentsParsed: { date: '2026-12-10' },
        extraContent: { google: { thought_signature: 'tc-sig' } },
      },
      {
        id: 'ping:1',
        name: 'ping',
        argumentsRaw: '',
        argumentsParsed: {},
      },
    ]);
  });

  it('handles streaming chat-completions deltas with omitted index, repeated function name, doubled JSON, and parse errors', () => {
    const toolDeltas: Array<{ index: number; id?: string; nameDelta?: string; argumentsDelta?: string }> = [];
    const sse = [
      // Gateway omits index on first tool call and repeats full function.name across chunks.
      'data: {"choices":[{"delta":{"reasoning":"思考一下","tool_calls":[{"id":"opaque_0","function":{"name":"create_task","arguments":"{\\"title\\":"}}]}}]}',
      '',
      'data: {"choices":[{"delta":{"tool_calls":[{"id":"opaque_0","function":{"name":"create_task","arguments":"\\"写测试\\"}{\\"title\\":\\"写测试\\"}"}}]}}]}',
      '',
      // Second tool call without index, identified by a new id.
      'data: {"choices":[{"delta":{"tool_calls":[{"id":"opaque_1","function":{"name":"broken","arguments":"{not-json"}}]}}]}',
      '',
      'data: {"choices":[{"delta":{},"finish_reason":"tool_calls"}],"usage":{"prompt_tokens":500,"completion_tokens":30,"prompt_tokens_details":{"cached_tokens":256}}}',
      '',
      'data: [DONE]',
      '',
    ].join('\n');

    const result = parseChatCompletionsAgentStep(sse, {
      onToolCallDelta: (delta) => toolDeltas.push(delta),
    });

    expect(result.reasoning).toBe('思考一下');
    expect(result.finishReason).toBe('tool_calls');
    expect(result.usage).toEqual({
      promptTokens: 500,
      completionTokens: 30,
      cachedInputTokens: 256,
    });
    expect(result.toolCalls).toHaveLength(2);
    expect(result.toolCalls[0]).toEqual({
      id: 'opaque_0',
      name: 'create_task',
      argumentsRaw: '{"title":"写测试"}{"title":"写测试"}',
      argumentsParsed: { title: '写测试' },
    });
    expect(result.toolCalls[1].id).toBe('opaque_1');
    expect(result.toolCalls[1].name).toBe('broken');
    expect(result.toolCalls[1].parseError).toBeTruthy();

    expect(toolDeltas).toEqual([
      { index: 0, id: 'opaque_0', nameDelta: 'create_task', argumentsDelta: '{"title":' },
      { index: 0, argumentsDelta: '"写测试"}{"title":"写测试"}' },
      { index: 1, id: 'opaque_1', nameDelta: 'broken', argumentsDelta: '{not-json' },
    ]);
  });

  it('parses non-streaming and streaming Responses API function_call outputs and cache usage', () => {
    const nonStreamingPayload = {
      status: 'completed',
      output: [
        {
          type: 'reasoning',
          summary: [{ type: 'summary_text', text: '先检查习惯记录' }],
        },
        {
          type: 'function_call',
          id: 'fc_1',
          call_id: 'call_resp_1',
          name: 'get_habits',
          arguments: '{"date":"2026-12-10"}',
        },
      ],
      usage: {
        input_tokens: 900,
        output_tokens: 28,
        input_tokens_details: { cached_tokens: 640 },
      },
    };

    const nonStreamResult = parseResponsesAgentStep(JSON.stringify(nonStreamingPayload));
    expect(nonStreamResult.reasoning).toBe('先检查习惯记录');
    expect(nonStreamResult.finishReason).toBe('tool_calls');
    expect(nonStreamResult.usage).toEqual({
      promptTokens: 900,
      completionTokens: 28,
      cachedInputTokens: 640,
    });
    expect(nonStreamResult.toolCalls).toEqual([
      {
        id: 'call_resp_1',
        name: 'get_habits',
        argumentsRaw: '{"date":"2026-12-10"}',
        argumentsParsed: { date: '2026-12-10' },
      },
    ]);

    const toolDeltas: Array<{ index: number; id?: string; nameDelta?: string; argumentsDelta?: string }> = [];
    const textDeltas: string[] = [];
    const sse = [
      'event: response.output_item.added',
      'data: {"type":"response.output_item.added","output_index":0,"item":{"id":"fc_s1","type":"function_call","call_id":"call_s1","name":"get_habits","arguments":""}}',
      '',
      'event: response.function_call_arguments.delta',
      'data: {"type":"response.function_call_arguments.delta","item_id":"fc_s1","output_index":0,"delta":"{\\"date\\":"}',
      '',
      'event: response.function_call_arguments.delta',
      'data: {"type":"response.function_call_arguments.delta","item_id":"fc_s1","output_index":0,"delta":"\\"2026-12-10\\"}"}',
      '',
      'event: response.output_item.done',
      'data: {"type":"response.output_item.done","output_index":0,"item":{"id":"fc_s1","type":"function_call","call_id":"call_s1","name":"get_habits","arguments":"{\\"date\\":\\"2026-12-10\\"}"}}',
      '',
      'event: response.output_text.delta',
      'data: {"type":"response.output_text.delta","delta":"正在查询"}',
      '',
      'event: response.completed',
      'data: {"type":"response.completed","response":{"status":"completed","usage":{"input_tokens":800,"output_tokens":20,"input_tokens_details":{"cached_tokens":512}}}}',
      '',
    ].join('\n');

    const streamResult = parseResponsesAgentStep(sse, {
      onTextDelta: (chunk) => textDeltas.push(chunk),
      onToolCallDelta: (delta) => toolDeltas.push(delta),
    });

    expect(textDeltas).toEqual(['正在查询']);
    expect(toolDeltas).toEqual([
      { index: 0, id: 'call_s1', nameDelta: 'get_habits' },
      { index: 0, argumentsDelta: '{"date":' },
      { index: 0, argumentsDelta: '"2026-12-10"}' },
    ]);
    expect(streamResult.toolCalls).toEqual([
      {
        id: 'call_s1',
        name: 'get_habits',
        argumentsRaw: '{"date":"2026-12-10"}',
        argumentsParsed: { date: '2026-12-10' },
      },
    ]);
    expect(streamResult.usage).toEqual({
      promptTokens: 800,
      completionTokens: 20,
      cachedInputTokens: 512,
    });
  });

  it('dispatches live tool-call deltas via createSseDeltaFeeder across split chunks', () => {
    const toolDeltas: Array<{ index: number; id?: string; nameDelta?: string; argumentsDelta?: string }> = [];
    const feeder = createSseDeltaFeeder(
      { forResponses: false },
      { onToolCallDelta: (delta) => toolDeltas.push(delta) },
    );

    feeder.push('data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_live","function":{"na');
    feeder.push('me":"ping","arguments":"{\\"a\\":"}}]}}]}\n\n');
    feeder.push('data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"1}"}}]}}]}\n\n');
    feeder.end();

    expect(toolDeltas).toEqual([
      { index: 0, id: 'call_live', nameDelta: 'ping', argumentsDelta: '{"a":' },
      { index: 0, argumentsDelta: '1}' },
    ]);
  });
});
