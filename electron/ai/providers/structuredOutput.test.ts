// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { ProviderValidationHttpError } from '../providerRegistry';
import {
  createSseDeltaFeeder,
  extractChatPlainText,
  extractChatPlainTextWithMeta,
  extractResponsesPlainTextWithMeta,
  parseChatCompletionsStructuredBody,
  parseChatCompletionsStructuredBodyWithMeta,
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
