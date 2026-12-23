import type { AIChatBlock } from '../../types/ai';
import type { AIChatStreamEvent } from '../../types/aiStream';

/** 流式思考增量软上限：异常服务商无限吐思考时防撑爆渲染层。 */
export const THINKING_STREAM_CAP = 20000;

export interface StreamDeltaSnapshot {
  text: string;
  thinking: string;
  statusText: string;
  blocks: AIChatBlock[];
}

export interface StreamDeltaPump {
  handleEvent: (event: AIChatStreamEvent) => void;
  getSnapshot: () => StreamDeltaSnapshot;
  clearTimer: () => void;
}

/**
 * 共享流式增量泵（leading-edge 首帧上屏 + 100ms 节流合并 + stepIndex 防乱序 + reset/replace-final-reply 立即刷新）。
 * 供 useAgentTurnRunner（run + resume）与 useAIChatController 共用，零重复实现。
 */
export const createStreamDeltaPump = (params: {
  shouldIgnore: () => boolean;
  onFlush: (snapshot: StreamDeltaSnapshot) => void;
  initialText?: string;
  initialThinking?: string;
  initialStatusText?: string;
}): StreamDeltaPump => {
  const state = {
    text: params.initialText ?? '',
    thinking: params.initialThinking ?? '',
    statusText: params.initialStatusText ?? '',
    dirty: false,
  };
  let flushTimer: ReturnType<typeof setTimeout> | null = null;
  let leadingFlushDone = false;
  let activeStepIndex = -1;

  const clearTimer = () => {
    if (flushTimer !== null) {
      clearTimeout(flushTimer);
      flushTimer = null;
    }
  };

  const buildSnapshot = (): StreamDeltaSnapshot => {
    const nextBlocks: AIChatBlock[] = [
      ...(state.thinking.trim() ? [{ kind: 'thinking' as const, text: state.thinking }] : []),
      { kind: 'text' as const, text: state.text },
    ];
    return {
      text: state.text,
      thinking: state.thinking,
      statusText: state.statusText,
      blocks: nextBlocks,
    };
  };

  const flush = () => {
    flushTimer = null;
    if (params.shouldIgnore() || !state.dirty) {
      return;
    }
    state.dirty = false;
    params.onFlush(buildSnapshot());
  };

  const handleEvent = (event: AIChatStreamEvent) => {
    if (params.shouldIgnore()) {
      return;
    }

    const stepIndex = (event as AIChatStreamEvent & { stepIndex?: unknown }).stepIndex;
    if (typeof stepIndex === 'number' && Number.isFinite(stepIndex)) {
      if (stepIndex < activeStepIndex) {
        return;
      }
      if (stepIndex > activeStepIndex) {
        activeStepIndex = stepIndex;
      }
    }

    if (event.kind === 'text-delta') {
      state.text += event.payload;
    } else if (event.kind === 'reasoning-delta') {
      state.thinking = (state.thinking + event.payload).slice(0, THINKING_STREAM_CAP);
    } else if (event.kind === 'status') {
      state.statusText = event.payload;
    } else if (event.kind === 'reset') {
      clearTimer();
      state.text = '';
      state.thinking = '';
      leadingFlushDone = false;
      state.dirty = true;
      flush();
      return;
    } else if (event.kind === 'replace-final-reply') {
      clearTimer();
      state.text = event.payload;
      leadingFlushDone = event.payload.length > 0;
      state.dirty = true;
      flush();
      return;
    } else {
      return;
    }

    state.dirty = true;
    if (flushTimer === null) {
      if (!leadingFlushDone) {
        leadingFlushDone = true;
        flush();
      } else {
        flushTimer = setTimeout(flush, 100);
      }
    }
  };

  return {
    handleEvent,
    getSnapshot: buildSnapshot,
    clearTimer,
  };
};
