import { describe, expect, it, vi } from 'vitest';
import { createAIStreamBridge } from './streamBridge';
import { createAIRunCancellationRegistry } from './runCancellation';
import { createXmlToolTagStreamFilter, parseXmlToolCalls } from './xmlReactFallback';
import { compactConversationHistory, pruneToolObservations } from './agent/contextHygiene';
import { isReflectionGenerationInFlight, runWithReflectionLock } from './reflectionLock';
import {
  ChatCompletionsSseAccumulator,
  ProviderStreamTruncatedError,
  ResponsesSseAccumulator,
  parseChatCompletionsAgentStep,
  parseResponsesAgentStep,
  parseResponsesStructuredBodyWithMeta,
} from './providers/structuredOutput';
import {
  createStreamTimeoutController,
  getJson,
  postJson,
  readAgentStepStreamingBody,
  readAndParseStreamingBody,
} from './providers/httpTransport';
import { applyAgentUndoTokenToDraft } from './tools/agentUndo';
import type { DBData } from '../../src/types';

describe('Round 4 Slice B — AI pipeline hardening', () => {
  it('A-05: parses fenced JSON inside response.completed and skips prose braces', () => {
    const sse = [
      'event: response.completed',
      'data: {"response":{"output":[{"type":"message","content":[{"type":"output_text","text":"说明 {示例占位} 如下：\\n```json\\n{\\"summary\\":\\"完成\\"}\\n```"}]}]}}',
      '',
    ].join('\n');
    const parsed = parseResponsesStructuredBodyWithMeta(sse);
    expect(parsed.value).toEqual({ summary: '完成' });
  });

  it('A-06: streamBridge drops late deltas after terminal done/error and allows stream after reset', () => {
    const sent: Array<{ runId: string; kind: string; payload: string }> = [];
    const bridge = createAIStreamBridge({
      getWindow: () => ({
        isDestroyed: () => false,
        webContents: {
          isDestroyed: () => false,
          send: (_ch, ev) => { sent.push({ runId: ev.runId, kind: ev.kind, payload: ev.payload }); },
        },
      }),
    });

    bridge.send('r1', { kind: 'text-delta', payload: 'hello' });
    bridge.send('r1', { kind: 'done', payload: '' });
    bridge.send('r1', { kind: 'text-delta', payload: 'late' });
    expect(sent.map((e) => e.payload)).toEqual(['hello', '']);

    bridge.send('r1', { kind: 'reset', payload: '' });
    bridge.send('r1', { kind: 'text-delta', payload: 'fresh' });
    expect(sent.at(-1)?.payload).toBe('fresh');
  });

  it('A-06: cancelAllAIRuns aborts all active controllers', () => {
    const reg = createAIRunCancellationRegistry();
    const a = reg.registerAIRun('run-a');
    const b = reg.registerAIRun('run-b');
    expect(reg.cancelAllAIRuns()).toBe(2);
    expect(a.signal?.aborted).toBe(true);
    expect(b.signal?.aborted).toBe(true);
    a.cleanup();
    b.cleanup();
  });

  it('A-09: agentUndo patch-restore blocks prototype pollution keys and normalizes settings', () => {
    const draft = { settings: {} } as DBData;
    const payload = JSON.stringify({
      kind: 'patch-restore',
      domain: 'settings',
      previousPatch: JSON.parse('{"__proto__":{"polluted":true},"focus":{"defaultDuration":30}}'),
    });
    const res = applyAgentUndoTokenToDraft(draft, payload, '2026-12-20T00:00:00.000Z');
    expect(res.ok).toBe(true);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(draft.settings?.focus?.defaultDuration).toBe(30);
    expect(draft.settings?.focus?.pomodoro?.rounds).toBeGreaterThanOrEqual(1);
  });

  it('A-11 & A-12: caps giant recent tool results and keeps emoji surrogate pairs intact', () => {
    const giant = '🎉'.repeat(12_000); // 24,000 UTF-16 code units
    const pruned = pruneToolObservations([
      { role: 'tool', toolCallId: 't1', toolName: 'records.query', content: giant },
    ]);
    expect(pruned[0] && pruned[0].role === 'tool' ? pruned[0].content.length : 0).toBeLessThan(giant.length);
    const compacted = compactConversationHistory(
      [{ role: 'user', content: '🚀'.repeat(4000) }],
      { maxTokens: 500, triggerRatio: 0.5, keepTailTurns: 3 },
    );
    expect(compacted.compacted).toBe(true);
    const content = compacted.messages[0] && compacted.messages[0].role === 'user' ? compacted.messages[0].content : '';
    expect(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/.test(content)).toBe(false);
  });

  it('A-14: runWithReflectionLock rejects concurrent calls cleanly', async () => {
    let release!: () => void;
    const first = runWithReflectionLock(() => new Promise<string>((resolve) => { release = () => resolve('ok'); }));
    expect(isReflectionGenerationInFlight()).toBe(true);
    const second = await runWithReflectionLock(async () => 'dup');
    expect(second).toEqual({ busy: true });
    release();
    expect(await first).toBe('ok');
    expect(isReflectionGenerationInFlight()).toBe(false);
  });

  it('A-16: xmlReactFallback filter strips attributed tool_call tags and standalone DSML invoke without eating later prose', () => {
    const chunks: string[] = [];
    const filter = createXmlToolTagStreamFilter((c) => chunks.push(c));
    filter.push('前置文本<tool_call id="1">{"name":"x"}</tool_call>中间');
    filter.push('<｜DSML｜invoke name="foo"></｜DSML｜invoke>后置文本');
    filter.flush();
    expect(chunks.join('')).toBe('前置文本中间后置文本');
    expect(vi.isMockFunction(vi.fn())).toBe(true);
  });

  it('AIBE-3: rejects truncated nested tool-call JSON across structuredOutput and xmlReactFallback instead of stealing inner sub-object', () => {
    const truncatedArgs = '{"title":"外层","sub":{"title":"内层"},"extra":"cut';

    const chatStep = parseChatCompletionsAgentStep(JSON.stringify({
      choices: [{
        finish_reason: 'tool_calls',
        message: {
          role: 'assistant',
          content: '',
          tool_calls: [{
            id: 'call_trunc_1',
            type: 'function',
            function: { name: 'task.create', arguments: truncatedArgs },
          }],
        },
      }],
    }));
    expect(chatStep.toolCalls).toHaveLength(1);
    expect(chatStep.toolCalls[0]?.argumentsParsed).toBeUndefined();
    expect(chatStep.toolCalls[0]?.parseError).toBeTruthy();

    const responsesStep = parseResponsesAgentStep(JSON.stringify({
      output: [{
        type: 'function_call',
        call_id: 'call_trunc_2',
        name: 'focus.start',
        arguments: '{"mode":"custom","selection":{"type":"custom","label":"x"},"extra":"cut',
      }],
    }));
    expect(responsesStep.toolCalls).toHaveLength(1);
    expect(responsesStep.toolCalls[0]?.argumentsParsed).toBeUndefined();
    expect(responsesStep.toolCalls[0]?.parseError).toBeTruthy();

    const xmlTruncEnvelope = parseXmlToolCalls(
      '<tool_call>{"name":"task.create","arguments":{"title":"外层"},"extra":"cut</tool_call>',
    );
    expect(xmlTruncEnvelope.toolCalls).toHaveLength(1);
    expect(xmlTruncEnvelope.toolCalls[0]?.argumentsParsed).toBeUndefined();
    expect(xmlTruncEnvelope.toolCalls[0]?.parseError).toBeTruthy();

    const xmlTruncArgsStr = parseXmlToolCalls(
      '<tool_call>{"name":"task.create","arguments":"{\\"title\\":\\"x\\",\\"nested\\":{\\"a\\":1}"}</tool_call>',
    );
    expect(xmlTruncArgsStr.toolCalls).toHaveLength(1);
    expect(xmlTruncArgsStr.toolCalls[0]?.argumentsParsed).toBeUndefined();
    expect(xmlTruncArgsStr.toolCalls[0]?.parseError).toBeTruthy();

    const dsmlTruncBody = parseXmlToolCalls(
      '<｜DSML｜ invoke name="task.create">{"title":"x","nested":{"a":1}</｜DSML｜ invoke>',
    );
    expect(dsmlTruncBody.toolCalls).toHaveLength(1);
    expect(dsmlTruncBody.toolCalls[0]?.argumentsParsed).toBeUndefined();
    expect(dsmlTruncBody.toolCalls[0]?.parseError).toBeTruthy();
  });

  it('AIBE-2: enforces URL safety defense-in-depth in httpTransport postJson/getJson while allowing loopback local providers', async () => {
    const fetchSpy = vi.fn(async () => new Response('{"ok":true}', { status: 200 }));
    const blockedUrls = [
      'http://169.254.169.254/latest/responses',
      'https://[fd00:ec2::254]/v1/responses',
      'https://100.100.100.200/v1/responses',
      'http://0.0.0.0:8080/v1/responses',
      'https://[::127.0.0.1]/v1/responses',
      'https://[::169.254.169.254]/v1/responses',
      'https://user:pass@api.example.com/v1/responses',
      'http://api.example.com/v1/responses',
    ];

    for (const url of blockedUrls) {
      await expect(
        postJson(fetchSpy as unknown as typeof fetch, url, { Authorization: 'Bearer sk-test' }, {}, 5000, 'responses'),
      ).rejects.toThrow();
      await expect(
        getJson(fetchSpy as unknown as typeof fetch, url, { Authorization: 'Bearer sk-test' }, 5000, 'responses'),
      ).rejects.toThrow();
    }
    expect(fetchSpy).not.toHaveBeenCalled();

    const allowedUrls = [
      'http://127.0.0.1:11434/v1/chat/completions',
      'http://localhost:1234/v1/chat/completions',
      'http://[::1]:11434/v1/chat/completions',
      'https://api.openai.com/v1/responses',
    ];
    for (const url of allowedUrls) {
      const res = await postJson(
        fetchSpy as unknown as typeof fetch,
        url,
        { Authorization: 'Bearer sk-test' },
        { ping: true },
        5000,
        'chat-completions',
      );
      expect(res.status).toBe(200);
    }
    expect(fetchSpy).toHaveBeenCalledTimes(allowedUrls.length);
  });

  it('AIBE-9: detects premature SSE EOF without stream terminator across Chat Completions and Responses API instead of masking as finishReason stop', async () => {
    // 1. Chat Completions SSE truncated after partial delta (no finish_reason, no [DONE])
    const truncatedChatSse = [
      'data: {"choices":[{"delta":{"reasoning_content":"先整理思路"}}]}',
      '',
      'data: {"choices":[{"delta":{"content":"今天帮你整理了三件事：1."}}]}',
      '',
    ].join('\n');
    expect(() => parseChatCompletionsAgentStep(truncatedChatSse)).toThrow(ProviderStreamTruncatedError);
    try {
      parseChatCompletionsAgentStep(truncatedChatSse);
    } catch (error) {
      expect(error).toBeInstanceOf(ProviderStreamTruncatedError);
      expect((error as { reasoning?: string }).reasoning).toBe('先整理思路');
    }

    // 2. Chat Completions mid-frame truncated JSON at EOF throws ProviderStreamTruncatedError
    const midFrameChatAcc = new ChatCompletionsSseAccumulator();
    midFrameChatAcc.push('data: {"choices":[{"delta":{"content":"前半句"}}]}\n\n');
    midFrameChatAcc.push('data: {"choices":[{"delta":{"content":"被腰斩');
    expect(() => midFrameChatAcc.finalizeAgentStep()).toThrow(ProviderStreamTruncatedError);

    // 3. Responses API SSE truncated without response.completed / response.incomplete
    const truncatedResponsesSse = [
      'event: response.reasoning_summary_text.delta',
      'data: {"delta":"思考到一半"}',
      '',
      'event: response.output_text.delta',
      'data: {"delta":"回复到一半"}',
      '',
    ].join('\n');
    expect(() => parseResponsesAgentStep(truncatedResponsesSse)).toThrow(ProviderStreamTruncatedError);
    try {
      parseResponsesAgentStep(truncatedResponsesSse);
    } catch (error) {
      expect(error).toBeInstanceOf(ProviderStreamTruncatedError);
      expect((error as { reasoning?: string }).reasoning).toBe('思考到一半');
    }

    // 4. httpTransport readAgentStepStreamingBody rejects truncated half-XML stream and empty text/event-stream EOF
    const makeStreamRes = (chunks: string[]) => {
      const encoder = new TextEncoder();
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          for (const chunk of chunks) {
            controller.enqueue(encoder.encode(chunk));
          }
          controller.close();
        },
      });
      return new Response(body, {
        status: 200,
        headers: { 'content-type': 'text/event-stream' },
      });
    };

    const emittedVisible: string[] = [];
    await expect(
      readAgentStepStreamingBody(
        makeStreamRes([
          'data: {"choices":[{"delta":{"content":"好的<tool_call>{\\"name\\":\\"task.create\\""}}]}\n\n',
        ]),
        'chat-completions',
        createStreamTimeoutController(),
        { onTextDelta: (c) => emittedVisible.push(c) },
        false,
      ),
    ).rejects.toBeInstanceOf(ProviderStreamTruncatedError);
    expect(emittedVisible.join('')).not.toContain('<tool_call>');

    await expect(
      readAgentStepStreamingBody(
        makeStreamRes([]),
        'responses',
        createStreamTimeoutController(),
        undefined,
        false,
      ),
    ).rejects.toBeInstanceOf(ProviderStreamTruncatedError);

    await expect(
      readAndParseStreamingBody(
        makeStreamRes([
          'event: response.output_text.delta\ndata: {"delta":"{\\"ok\\":true}"}\n\n',
        ]),
        'responses',
        createStreamTimeoutController(),
        undefined,
        'structured',
      ),
    ).rejects.toBeInstanceOf(ProviderStreamTruncatedError);

    // 5. Standard valid terminators keep working 100% (finish_reason-only, [DONE]-only, response.completed, response.incomplete)
    const chatFinishOnly = parseChatCompletionsAgentStep(
      'data: {"choices":[{"delta":{"content":"完成"},"finish_reason":"stop"}]}\n\n',
    );
    expect(chatFinishOnly.text).toBe('完成');
    expect(chatFinishOnly.finishReason).toBe('stop');

    const chatDoneOnly = parseChatCompletionsAgentStep(
      'data: {"choices":[{"delta":{"content":"完成"}}]}\n\ndata: [DONE]\n\n',
    );
    expect(chatDoneOnly.text).toBe('完成');
    expect(chatDoneOnly.finishReason).toBe('stop');

    const respIncAcc = new ResponsesSseAccumulator();
    respIncAcc.push(
      'event: response.output_text.delta\ndata: {"delta":"部分"}\n\nevent: response.incomplete\ndata: {"response":{"incomplete_details":{"reason":"max_output_tokens"}}}\n\n',
    );
    expect(respIncAcc.finalizeAgentStep()).toMatchObject({
      text: '部分',
      finishReason: 'max_output_tokens',
    });
  });
});
