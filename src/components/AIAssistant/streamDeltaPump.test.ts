import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createStreamDeltaPump,
  THINKING_STREAM_CAP,
  type StreamDeltaSnapshot,
} from './streamDeltaPump';

describe('streamDeltaPump', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('clears statusText immediately on the first non-empty text-delta (STR-09)', () => {
    const flushed: StreamDeltaSnapshot[] = [];
    const pump = createStreamDeltaPump({
      shouldIgnore: () => false,
      onFlush: (snapshot) => flushed.push(snapshot),
    });

    pump.handleEvent({ runId: 'r-str09', kind: 'status', payload: '正在加载技能…', at: 't1' });
    expect(flushed[flushed.length - 1]?.statusText).toBe('正在加载技能…');

    // 空 text-delta 不提前清空
    pump.handleEvent({ runId: 'r-str09', kind: 'text-delta', payload: '', at: 't2' });
    expect(pump.getSnapshot().statusText).toBe('正在加载技能…');

    // 首个非空 text-delta 立即清空并同步刷屏
    pump.handleEvent({ runId: 'r-str09', kind: 'text-delta', payload: '你好，', at: 't3' });
    expect(flushed[flushed.length - 1]).toMatchObject({
      text: '你好，',
      statusText: '',
    });
    expect(pump.getSnapshot().statusText).toBe('');
    pump.clearTimer();
  });

  it('exposes replacedFinalReply marker on replace-final-reply and resets it on subsequent text-delta (STR-12)', () => {
    const flushed: StreamDeltaSnapshot[] = [];
    const pump = createStreamDeltaPump({
      shouldIgnore: () => false,
      onFlush: (snapshot) => flushed.push(snapshot),
    });

    pump.handleEvent({ runId: 'r-str12', kind: 'text-delta', payload: '草稿内容', at: 't1' });
    expect(flushed[flushed.length - 1]?.replacedFinalReply).toBeUndefined();

    pump.handleEvent({
      runId: 'r-str12',
      kind: 'replace-final-reply',
      payload: '修正后的正式回答。',
      at: 't2',
    });
    expect(flushed[flushed.length - 1]).toMatchObject({
      text: '修正后的正式回答。',
      replacedFinalReply: true,
    });

    pump.handleEvent({ runId: 'r-str12', kind: 'text-delta', payload: '补充说明。', at: 't3' });
    expect(pump.getSnapshot().replacedFinalReply).toBeUndefined();
    pump.clearTimer();
  });

  it('stops at currently displayed frame without flushing buffered target text on freezeAtDisplayed (STR-29)', () => {
    vi.useFakeTimers();
    const flushed: StreamDeltaSnapshot[] = [];
    const pump = createStreamDeltaPump({
      shouldIgnore: () => false,
      onFlush: (snapshot) => flushed.push(snapshot),
    });

    // 首帧立即显示
    pump.handleEvent({ runId: 'r-str29', kind: 'text-delta', payload: '开头', at: 't1' });
    expect(pump.getDisplayedSnapshot().text).toBe('开头');

    // 后续长增量进入目标缓冲，尚未推进到画面
    pump.handleEvent({
      runId: 'r-str29',
      kind: 'text-delta',
      payload: '这是还没渲染到屏幕上的很长一段后续缓冲内容',
      at: 't2',
    });
    expect(pump.getDisplayedSnapshot().text).toBe('开头');
    expect(pump.getSnapshot().text.length).toBeGreaterThan('开头'.length);

    // 停止/取消时冻结在当前已显示帧，不冲刷后续未渲染缓冲，且忽略后续迟到事件
    const frozen = pump.freezeAtDisplayed();
    expect(frozen.text).toBe('开头');
    expect(pump.getSnapshot().text).toBe('开头');

    pump.handleEvent({ runId: 'r-str29', kind: 'text-delta', payload: '迟到内容', at: 't3' });
    vi.advanceTimersByTime(100);
    expect(pump.getSnapshot().text).toBe('开头');
    expect(flushed[flushed.length - 1]?.text).toBe('开头');
  });

  it('keeps THINKING_STREAM_CAP aligned at 20000 characters (STR-07)', () => {
    expect(THINKING_STREAM_CAP).toBe(20000);
  });
});
