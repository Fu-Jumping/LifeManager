// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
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
