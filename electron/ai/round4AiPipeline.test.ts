import { describe, expect, it, vi } from 'vitest';
import { createAIStreamBridge } from './streamBridge';
import { createAIRunCancellationRegistry } from './runCancellation';
import { createXmlToolTagStreamFilter } from './xmlReactFallback';
import { compactConversationHistory, pruneToolObservations } from './agent/contextHygiene';
import { isReflectionGenerationInFlight, runWithReflectionLock } from './reflectionLock';
import { parseResponsesStructuredBodyWithMeta } from './providers/structuredOutput';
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
});
