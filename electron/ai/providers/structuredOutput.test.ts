// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { ProviderValidationHttpError } from '../providerRegistry';
import {
  ChatCompletionsSseAccumulator,
  ProviderStreamTruncatedError,
  ResponsesSseAccumulator,
  createSseDeltaFeeder,
  extractChatPlainText,
  extractChatPlainTextWithMeta,
  extractResponsesOutputText,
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
      'data: [DONE]',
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

describe('single-pass SSE accumulators (ChatCompletionsSseAccumulator & ResponsesSseAccumulator)', () => {
  it('streams ChatCompletionsSseAccumulator across fragmented UTF-8 byte splits, CRLF boundaries, tool call deltas, reasoning, and usage chunks', () => {
    const rawSse = [
      ': keep-alive',
      '',
      'data: {"choices":[{"delta":{"reasoning_content":"中文思考过程"}}]}',
      '',
      'data: {"choices":[{"delta":{"content":"你好，"}}]}',
      '',
      'data: {"choices":[{"delta":{"content":"世界！","extra_content":{"google":{"thought_signature":"sig-1"}}}}]}',
      '',
      'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_utf8","function":{"name":"records__query","arguments":"{\\"q\\":"}}]}}]}',
      '',
      'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"\\"睡眠记录\\"}"}}]},"finish_reason":"tool_calls"}]}',
      '',
      'data: {"choices":[],"usage":{"prompt_tokens":1500,"completion_tokens":42,"prompt_tokens_details":{"cached_tokens":1024}}}',
      '',
      'data: [DONE]',
      '',
    ].join('\r\n');

    const textDeltas: string[] = [];
    const reasoningDeltas: string[] = [];
    const toolCallDeltas: Array<{ index: number; id?: string; nameDelta?: string; argumentsDelta?: string }> = [];

    const accumulator = new ChatCompletionsSseAccumulator({
      onTextDelta: (chunk) => textDeltas.push(chunk),
      onReasoningDelta: (chunk) => reasoningDeltas.push(chunk),
      onToolCallDelta: (delta) => toolCallDeltas.push(delta),
    });

    // Slice UTF-8 bytes by 5 bytes so multibyte CJK characters and \r\n are cut mid-sequence.
    const bytes = new TextEncoder().encode(rawSse);
    const decoder = new TextDecoder();
    for (let offset = 0; offset < bytes.length; offset += 5) {
      const piece = decoder.decode(bytes.subarray(offset, offset + 5), { stream: true });
      accumulator.push(piece);
    }
    const tail = decoder.decode();
    if (tail) {
      accumulator.push(tail);
    }

    const result = accumulator.finalize();
    expect(accumulator.isSse).toBe(true);
    expect(reasoningDeltas).toEqual(['中文思考过程']);
    expect(textDeltas).toEqual(['你好，', '世界！']);
    expect(toolCallDeltas).toEqual([
      { index: 0, id: 'call_utf8', nameDelta: 'records__query', argumentsDelta: '{"q":' },
      { index: 0, argumentsDelta: '"睡眠记录"}' },
    ]);
    expect(result).toEqual({
      text: '你好，世界！',
      reasoning: '中文思考过程',
      finishReason: 'tool_calls',
      usage: {
        promptTokens: 1500,
        completionTokens: 42,
        cachedInputTokens: 1024,
      },
      extraContent: { google: { thought_signature: 'sig-1' } },
      toolCalls: [
        {
          id: 'call_utf8',
          name: 'records__query',
          argumentsRaw: '{"q":"睡眠记录"}',
          argumentsParsed: { q: '睡眠记录' },
        },
      ],
    });
  });

  it('falls back cleanly to non-SSE JSON in ChatCompletionsSseAccumulator across all finalize modes', () => {
    const jsonPayload = JSON.stringify({
      choices: [
        {
          finish_reason: 'stop',
          message: {
            role: 'assistant',
            content: '{"ok":true}',
            reasoning_content: '整包推理',
          },
        },
      ],
      usage: { prompt_tokens: 100, completion_tokens: 10 },
    });

    const stepAcc = new ChatCompletionsSseAccumulator();
    stepAcc.push(jsonPayload.slice(0, 17));
    stepAcc.push(jsonPayload.slice(17));
    const step = stepAcc.finalize();
    expect(stepAcc.isSse).toBe(false);
    expect(step.text).toBe('{"ok":true}');
    expect(step.reasoning).toBe('整包推理');
    expect(step.usage).toEqual({ promptTokens: 100, completionTokens: 10 });

    const structuredAcc = new ChatCompletionsSseAccumulator();
    structuredAcc.push(jsonPayload);
    expect(structuredAcc.finalizeStructured()).toEqual({
      value: { ok: true },
      reasoning: '整包推理',
    });

    const plainAcc = new ChatCompletionsSseAccumulator();
    plainAcc.push(jsonPayload);
    expect(plainAcc.finalizePlainText()).toEqual({
      value: '{"ok":true}',
      reasoning: '整包推理',
    });
  });

  it('streams ResponsesSseAccumulator across fragmented UTF-8 chunks with reasoning, tool calls, usage, and non-SSE fallback', () => {
    const rawSse = [
      'event: response.reasoning_summary_text.delta',
      'data: {"delta":"推理摘要"}',
      '',
      'event: response.output_item.added',
      'data: {"type":"response.output_item.added","output_index":0,"item":{"id":"fc_u","type":"function_call","call_id":"call_u","name":"list_tasks","arguments":""}}',
      '',
      'event: response.function_call_arguments.delta',
      'data: {"type":"response.function_call_arguments.delta","item_id":"fc_u","output_index":0,"delta":"{\\"date\\":\\"2026-12-23\\"}"}',
      '',
      'event: response.output_text.delta',
      'data: {"type":"response.output_text.delta","delta":"查询完成"}',
      '',
      'event: response.completed',
      'data: {"type":"response.completed","response":{"status":"completed","usage":{"input_tokens":600,"output_tokens":25,"input_tokens_details":{"cached_tokens":400}}}}',
      '',
    ].join('\r\n');

    const textDeltas: string[] = [];
    const reasoningDeltas: string[] = [];
    const toolDeltas: Array<{ index: number; id?: string; nameDelta?: string; argumentsDelta?: string }> = [];

    const accumulator = new ResponsesSseAccumulator({
      onTextDelta: (c) => textDeltas.push(c),
      onReasoningDelta: (c) => reasoningDeltas.push(c),
      onToolCallDelta: (d) => toolDeltas.push(d),
    });

    const bytes = new TextEncoder().encode(rawSse);
    const decoder = new TextDecoder();
    for (let offset = 0; offset < bytes.length; offset += 7) {
      accumulator.push(decoder.decode(bytes.subarray(offset, offset + 7), { stream: true }));
    }
    const tail = decoder.decode();
    if (tail) {
      accumulator.push(tail);
    }

    const result = accumulator.finalize();
    expect(accumulator.isSse).toBe(true);
    expect(reasoningDeltas).toEqual(['推理摘要']);
    expect(textDeltas).toEqual(['查询完成']);
    expect(toolDeltas).toEqual([
      { index: 0, id: 'call_u', nameDelta: 'list_tasks' },
      { index: 0, argumentsDelta: '{"date":"2026-12-23"}' },
    ]);
    expect(result).toEqual({
      text: '查询完成',
      reasoning: '推理摘要',
      finishReason: 'tool_calls',
      usage: {
        promptTokens: 600,
        completionTokens: 25,
        cachedInputTokens: 400,
      },
      toolCalls: [
        {
          id: 'call_u',
          name: 'list_tasks',
          argumentsRaw: '{"date":"2026-12-23"}',
          argumentsParsed: { date: '2026-12-23' },
        },
      ],
    });

    // Non-SSE JSON fallback on ResponsesSseAccumulator
    const nonSseAcc = new ResponsesSseAccumulator();
    nonSseAcc.push(JSON.stringify({
      status: 'completed',
      output_text: '{"status":"ok"}',
      usage: { input_tokens: 120, output_tokens: 8 },
    }));
    expect(nonSseAcc.finalizeStructured()).toEqual({ value: { status: 'ok' } });
    expect(nonSseAcc.isSse).toBe(false);
  });

  it('throws ProviderStreamTruncatedError on premature SSE EOF without valid terminator (AIBE-9)', () => {
    const chatAcc = new ChatCompletionsSseAccumulator();
    chatAcc.push('data: {"choices":[{"delta":{"reasoning_content":"推理中"}}]}\n\n');
    chatAcc.push('data: {"choices":[{"delta":{"content":"半截正文"}}]}\n\n');
    expect(chatAcc.hasStreamTerminator).toBe(false);
    expect(() => chatAcc.finalizeAgentStep()).toThrow(ProviderStreamTruncatedError);
    expect(() => chatAcc.finalizePlainText()).toThrow(ProviderStreamTruncatedError);

    const chatToolAcc = new ChatCompletionsSseAccumulator();
    chatToolAcc.push(
      'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"c1","function":{"name":"task.create","arguments":"{\\"title\\":\\"未完成"}}]}}]}\n\n',
    );
    expect(() => chatToolAcc.finalizeAgentStep()).toThrow(ProviderStreamTruncatedError);

    const respAcc = new ResponsesSseAccumulator();
    respAcc.push('event: response.output_text.delta\ndata: {"delta":"半截回复"}\n\n');
    expect(respAcc.hasStreamTerminator).toBe(false);
    expect(() => respAcc.finalizeAgentStep()).toThrow(ProviderStreamTruncatedError);
    expect(() => respAcc.finalizePlainText()).toThrow(ProviderStreamTruncatedError);
    expect(() => respAcc.finalizeStructured({ requireStreamTerminator: true })).toThrow(
      ProviderStreamTruncatedError,
    );
  });

  it('AI-062 & AI-008 & AI-186: handles placeholder "{}" args, ignores refusal delta, joins multi-part output text, truncates SSE errors, rejects non-streaming truncated SSE, and deep-merges extra_content', () => {
    const placeholderSse = [
      'event: response.output_item.added',
      'data: {"type":"response.output_item.added","output_index":0,"item":{"id":"fc_p","type":"function_call","call_id":"call_p","name":"task.create","arguments":"{}"}}',
      '',
      'event: response.function_call_arguments.delta',
      'data: {"type":"response.function_call_arguments.delta","item_id":"fc_p","output_index":0,"delta":"{\\"title\\":\\"买菜\\"}"}',
      '',
      'event: response.completed',
      'data: {"type":"response.completed","response":{"status":"completed"}}',
      '',
    ].join('\n');
    const parsedPlaceholder = parseResponsesAgentStep(placeholderSse);
    expect(parsedPlaceholder.toolCalls[0]?.argumentsParsed).toEqual({ title: '买菜' });

    const refusalSse = [
      'data: {"type":"response.refusal.delta","delta":"抱歉无法处理"}',
      '',
      'data: {"type":"response.output_text.delta","delta":"正常回答"}',
      '',
      'event: response.completed',
      'data: {"type":"response.completed","response":{"status":"completed"}}',
      '',
    ].join('\n');
    expect(parseResponsesAgentStep(refusalSse).text).toBe('正常回答');

    expect(extractResponsesOutputText({
      output: [
        { type: 'message', content: [{ type: 'output_text', text: '第一段' }] },
        { type: 'message', content: [{ type: 'output_text', text: '第二段' }] },
      ],
    })).toBe('第一段第二段');

    expect(() => parseResponsesStructuredBodyWithMeta(
      'event: response.output_text.delta\ndata: {"delta":"{\\"ok\\":true}"}\n\n',
    )).toThrow(ProviderStreamTruncatedError);
    expect(() => parseChatCompletionsStructuredBodyWithMeta(
      'data: {"choices":[{"delta":{"content":"{\\"ok\\":true}"}}]}\n\n',
    )).toThrow(ProviderStreamTruncatedError);

    expect(() => parseChatCompletionsAgentStep(
      `event: error\ndata: {"error":{"message":"fail Bearer sk-live-secret-1234567890 ${'x'.repeat(300)}"}}\n\n`,
    )).toThrow(/\[REDACTED\]/);

    const mergedStep = parseChatCompletionsAgentStep([
      'data: {"choices":[{"delta":{"extra_content":{"google":{"thought_signature":"sig-1"}}}}]}',
      '',
      'data: {"choices":[{"delta":{"extra_content":{"google":{}}},"finish_reason":"stop"}]}',
      '',
      'data: [DONE]',
      '',
    ].join('\n'));
    expect(mergedStep.extraContent).toEqual({
      google: { thought_signature: 'sig-1' },
    });
  });

  it('LLM-14 / LLM-15 / LLM-16 / LLM-26: handles nested response.failed errors, reasoning part filtering, plain-text errors, [DONE] whitespace, usage merge, and object arguments', () => {
    // LLM-14: nested response.error.message + preserved reasoning + non-200 status
    let caughtError: (ProviderValidationHttpError & { reasoning?: string }) | null = null;
    try {
      parseResponsesAgentStep([
        'event: response.reasoning_summary_text.delta',
        'data: {"delta":"已有思考"}',
        '',
        'event: response.failed',
        'data: {"response":{"error":{"message":"upstream overloaded","status":503}}}',
        '',
      ].join('\n'));
    } catch (error) {
      caughtError = error as ProviderValidationHttpError & { reasoning?: string };
    }
    expect(caughtError).toBeInstanceOf(ProviderValidationHttpError);
    expect(caughtError?.statusCode).toBe(503);
    expect(caughtError?.message).toContain('upstream overloaded');
    expect(caughtError?.reasoning).toBe('已有思考');

    // LLM-15: array content filters reasoning parts out of visible text
    const chatArray = extractChatPlainText(JSON.stringify({
      choices: [{
        message: {
          content: [
            { type: 'thinking', text: '不要混入正文' },
            { type: 'text', text: '你好' },
          ],
        },
      }],
    }));
    expect(chatArray).toBe('你好');

    // LLM-16: [DONE] with trailing spaces + plain-text event: error
    const doneWithSpaces = extractChatPlainText([
      'data: {"choices":[{"delta":{"content":" ok"}}]}',
      '',
      'data: [DONE]   ',
      '',
    ].join('\n'));
    expect(doneWithSpaces).toBe(' ok');

    expect(() => parseChatCompletionsAgentStep('event: error\ndata: gateway timeout plain text\n\n')).toThrow(
      'gateway timeout plain text',
    );

    // LLM-26: merges usage across chunks, deduplicates output_item.added args, and accepts object tool arguments
    const mergedUsageStep = parseChatCompletionsAgentStep([
      'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"c1","function":{"name":"ping","arguments":{"a":1}}}]},"finish_reason":"tool_calls"}],"usage":{"prompt_tokens":100}}',
      '',
      'data: {"choices":[],"usage":{"completion_tokens":20}}',
      '',
      'data: [DONE]',
      '',
    ].join('\n'));
    expect(mergedUsageStep.usage).toEqual({ promptTokens: 100, completionTokens: 20 });
    expect(mergedUsageStep.toolCalls[0]?.argumentsParsed).toEqual({ a: 1 });

    const dedupRespStep = parseResponsesAgentStep([
      'event: response.output_item.added',
      'data: {"output_index":0,"item":{"id":"fc1","call_id":"call_1","type":"function_call","name":"ping","arguments":"{\\"a\\":1}"}}',
      '',
      'event: response.function_call_arguments.delta',
      'data: {"item_id":"fc1","output_index":0,"delta":"{\\"a\\":1}"}',
      '',
      'event: response.completed',
      'data: {"response":{"status":"completed"}}',
      '',
    ].join('\n'));
    expect(dedupRespStep.toolCalls[0]?.argumentsRaw).toBe('{"a":1}');
  });

  it('extracts array content text and reasoning parts from lastMessageFallback in ChatCompletionsSseAccumulator.finalizeAgentStep', () => {
    const acc = new ChatCompletionsSseAccumulator();
    acc.push([
      'data: {"choices":[{"message":{"role":"assistant","content":[{"type":"thinking","text":"先分析"},{"type":"text","text":"最终答复"}]},"finish_reason":"stop"}]}',
      '',
      'data: [DONE]',
      '',
    ].join('\n'));

    const step = acc.finalizeAgentStep();
    expect(step.text).toBe('最终答复');
    expect(step.reasoning).toBe('先分析');
  });

  it('keeps distinct non-streaming tool_calls separate when ids are missing or duplicated, flags empty args on length truncation, and avoids double-appending multi-chunk Responses delta replays', () => {
    // 1. Non-streaming message.tool_calls with missing and duplicated IDs must NOT fuse into one call
    const missingIdStep = parseChatCompletionsAgentStep(JSON.stringify({
      choices: [{
        message: {
          role: 'assistant',
          content: '',
          tool_calls: [
            { type: 'function', function: { name: 'task.create', arguments: '{"title":"A"}' } },
            { type: 'function', function: { name: 'task.create', arguments: '{"title":"B"}' } },
          ],
        },
        finish_reason: 'tool_calls',
      }],
    }));
    expect(missingIdStep.toolCalls).toHaveLength(2);
    expect(missingIdStep.toolCalls.map((c) => c.argumentsParsed)).toEqual([{ title: 'A' }, { title: 'B' }]);

    const dupIdStep = parseChatCompletionsAgentStep(JSON.stringify({
      choices: [{
        message: {
          role: 'assistant',
          content: '',
          tool_calls: [
            { id: 'call_0', type: 'function', function: { name: 'task.create', arguments: '{"title":"X"}' } },
            { id: 'call_0', type: 'function', function: { name: 'task.create', arguments: '{"title":"Y"}' } },
          ],
        },
        finish_reason: 'tool_calls',
      }],
    }));
    expect(dupIdStep.toolCalls).toHaveLength(2);
    expect(dupIdStep.toolCalls.map((c) => c.argumentsParsed)).toEqual([{ title: 'X' }, { title: 'Y' }]);

    // 2. Empty arguments under length truncation must surface parseError instead of silently defaulting to {}
    const truncatedChat = parseChatCompletionsAgentStep([
      'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"c_len","function":{"name":"notes.create_note","arguments":""}}]}}]}',
      '',
      'data: {"choices":[{"delta":{},"finish_reason":"length"}]}',
      '',
      'data: [DONE]',
      '',
    ].join('\n'));
    expect(truncatedChat.toolCalls).toHaveLength(1);
    expect(truncatedChat.toolCalls[0]?.parseError).toContain('truncated');
    expect(truncatedChat.toolCalls[0]?.argumentsParsed).toBeUndefined();

    const truncatedResponses = parseResponsesAgentStep([
      'event: response.output_item.added',
      'data: {"output_index":0,"item":{"id":"fc_len","call_id":"call_len","type":"function_call","name":"notes.create_note","arguments":""}}',
      '',
      'event: response.incomplete',
      'data: {"response":{"status":"incomplete","incomplete_details":{"reason":"max_output_tokens"}}}',
      '',
    ].join('\n'));
    expect(truncatedResponses.toolCalls).toHaveLength(1);
    expect(truncatedResponses.toolCalls[0]?.parseError).toContain('truncated');
    expect(truncatedResponses.toolCalls[0]?.argumentsParsed).toBeUndefined();

    // 3. Responses API output_item.added full args followed by multi-chunk delta replay must not double-append chunk 2
    const chunkReplayStep = parseResponsesAgentStep([
      'event: response.output_item.added',
      'data: {"output_index":0,"item":{"id":"fc_rep","call_id":"call_rep","type":"function_call","name":"ping","arguments":"{\\"a\\":1}"}}',
      '',
      'event: response.function_call_arguments.delta',
      'data: {"item_id":"fc_rep","output_index":0,"delta":"{\\"a\\""}',
      '',
      'event: response.function_call_arguments.delta',
      'data: {"item_id":"fc_rep","output_index":0,"delta":":1}"}',
      '',
      'event: response.completed',
      'data: {"response":{"status":"completed"}}',
      '',
    ].join('\n'));
    expect(chunkReplayStep.toolCalls).toHaveLength(1);
    expect(chunkReplayStep.toolCalls[0]?.argumentsRaw).toBe('{"a":1}');
    expect(chunkReplayStep.toolCalls[0]?.argumentsParsed).toEqual({ a: 1 });
  });

  it('flags placeholder "{}" arguments on Responses max_output_tokens truncation while allowing normal completed "{}" calls', () => {
    const truncatedPlaceholder = parseResponsesAgentStep([
      'event: response.output_item.added',
      'data: {"output_index":0,"item":{"id":"fc_ph","call_id":"call_ph","type":"function_call","name":"notes.create_note","arguments":"{}"}}',
      '',
      'event: response.incomplete',
      'data: {"response":{"status":"incomplete","incomplete_details":{"reason":"max_output_tokens"}}}',
      '',
    ].join('\n'));
    expect(truncatedPlaceholder.toolCalls).toHaveLength(1);
    expect(truncatedPlaceholder.toolCalls[0]?.parseError).toContain('truncated');
    expect(truncatedPlaceholder.toolCalls[0]?.argumentsParsed).toBeUndefined();

    const completedEmptyArgs = parseResponsesAgentStep([
      'event: response.output_item.added',
      'data: {"output_index":0,"item":{"id":"fc_ok","call_id":"call_ok","type":"function_call","name":"tasks.list","arguments":"{}"}}',
      '',
      'event: response.completed',
      'data: {"response":{"status":"completed"}}',
      '',
    ].join('\n'));
    expect(completedEmptyArgs.toolCalls).toHaveLength(1);
    expect(completedEmptyArgs.toolCalls[0]?.parseError).toBeUndefined();
    expect(completedEmptyArgs.toolCalls[0]?.argumentsParsed).toEqual({});
  });
});
