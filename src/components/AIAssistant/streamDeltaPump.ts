import { formatToolProgressStatus } from '../../shared/ai/userFacingCopy';
import { truncateUtf16Safe } from '../../shared/textTruncate';
import type { AIChatBlock, AIToolCallTrace } from '../../types/ai';
import type { AIChatStreamEvent } from '../../types/aiStream';

/** 流式思考增量软上限（20000 字符，当前前后端唯一思考截断上限；异常服务商无限吐思考时防撑爆渲染层，STR-07）。 */
export const THINKING_STREAM_CAP = 20000;

/** 未携带显式 stepIndex 的传统单步流事件键位（输出块时省略 step 字段以兼容既有测试契约）。 */
const UNSTEPPED_KEY = -1;

export interface StreamDeltaSnapshot {
  text: string;
  thinking: string;
  statusText: string;
  blocks: AIChatBlock[];
  /** 是否刚由 replace-final-reply 触发整段替换：消费方据此跳过首段闪暗淡入动画（STR-12）。 */
  replacedFinalReply?: boolean;
}

export interface StreamDeltaPump {
  handleEvent: (event: AIChatStreamEvent) => void;
  getSnapshot: () => StreamDeltaSnapshot;
  /** 读取当前已经推进到屏幕上的帧快照，不会偷跑未渲染的目标缓冲。 */
  getDisplayedSnapshot: () => StreamDeltaSnapshot;
  /** 停止/取消时停在当前已显示帧并丢弃尚未渲染的目标缓冲（STR-29）。 */
  freezeAtDisplayed: () => StreamDeltaSnapshot;
  clearTimer: () => void;
}

interface ParsedToolEventPayload {
  toolCallId?: string;
  toolName?: string;
  status?: string;
  summary?: string;
  error?: string;
}

const isPlainRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);

const parseToolEventPayload = (payload: string): ParsedToolEventPayload => {
  const trimmed = typeof payload === 'string' ? payload.trim() : '';
  if (!trimmed) {
    return {};
  }
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    if (isPlainRecord(parsed)) {
      const toolCallId =
        typeof parsed.toolCallId === 'string' && parsed.toolCallId.trim()
          ? parsed.toolCallId.trim()
          : typeof parsed.id === 'string' && parsed.id.trim()
            ? parsed.id.trim()
            : undefined;
      const toolName =
        typeof parsed.toolName === 'string' && parsed.toolName.trim()
          ? parsed.toolName.trim()
          : typeof parsed.name === 'string' && parsed.name.trim()
            ? parsed.name.trim()
            : undefined;
      const status =
        typeof parsed.status === 'string' && parsed.status.trim()
          ? parsed.status.trim()
          : undefined;
      const summary =
        typeof parsed.summary === 'string' && parsed.summary.trim()
          ? parsed.summary.trim()
          : typeof parsed.resultSummary === 'string' && parsed.resultSummary.trim()
            ? parsed.resultSummary.trim()
            : undefined;
      const error =
        typeof parsed.error === 'string' && parsed.error.trim()
          ? parsed.error.trim()
          : typeof parsed.errorMessage === 'string' && parsed.errorMessage.trim()
            ? parsed.errorMessage.trim()
            : undefined;
      return { toolCallId, toolName, status, summary, error };
    }
    if (typeof parsed === 'string' && parsed.trim()) {
      return { toolName: parsed.trim() };
    }
  } catch {
    // 非 JSON 字符串按工具名兜底解析
  }
  return { toolName: trimmed };
};

const normalizeToolResultStatus = (
  rawStatus: string | undefined,
  hasError: boolean,
): AIToolCallTrace['status'] => {
  switch (rawStatus) {
    case 'succeeded':
      return 'succeeded';
    case 'failed':
      return 'failed';
    case 'blocked':
      return 'blocked';
    case 'pending':
    case 'awaiting_approval':
      return 'pending';
    case 'running':
      return 'running';
    default:
      return hasError ? 'failed' : 'succeeded';
  }
};

/** 每帧按积压长度自适应步进，保证流畅度同时确保短文本在 100ms 内追平。 */
const computeAdaptiveStep = (remaining: number): number => {
  if (remaining <= 12) {
    return Math.min(remaining, Math.max(2, Math.ceil(remaining * 0.45)));
  }
  if (remaining <= 60) {
    return Math.min(remaining, Math.max(4, Math.ceil(remaining * 0.28)));
  }
  return Math.min(remaining, Math.ceil(remaining * 0.42));
};

/** UTF-16 代理对安全前向切分，防止切点落在高代理（0xD800..0xDBFF）导致 emoji 拆裂。 */
const advanceSafeSlice = (source: string, currentLen: number, stepChars: number): string => {
  const remaining = source.length - currentLen;
  if (remaining <= 0) {
    return source;
  }
  let nextEnd = Math.min(source.length, currentLen + stepChars);
  if (nextEnd < source.length) {
    const lastCode = source.charCodeAt(nextEnd - 1);
    if (lastCode >= 0xd800 && lastCode <= 0xdbff) {
      nextEnd += 1;
    }
  }
  return source.slice(0, nextEnd);
};

const combineThinkingSteps = (reasoningMap: ReadonlyMap<number, string>): string => {
  if (reasoningMap.size === 0) {
    return '';
  }
  const orderedSteps = Array.from(reasoningMap.keys()).sort((a, b) => a - b);
  const parts: string[] = [];
  for (const step of orderedSteps) {
    const text = reasoningMap.get(step);
    if (text && text.trim()) {
      parts.push(text);
    }
  }
  return parts.join('\n\n');
};

const buildBlocks = (
  text: string,
  reasoningMap: ReadonlyMap<number, string>,
  toolMap: ReadonlyMap<number, readonly AIToolCallTrace[]>,
): AIChatBlock[] => {
  const blocks: AIChatBlock[] = [];
  const allSteps = Array.from(
    new Set<number>([...reasoningMap.keys(), ...toolMap.keys()]),
  ).sort((a, b) => a - b);

  for (const step of allSteps) {
    const thinkingText = reasoningMap.get(step);
    if (thinkingText && thinkingText.trim()) {
      blocks.push(
        step >= 0
          ? { kind: 'thinking', text: thinkingText, step }
          : { kind: 'thinking', text: thinkingText },
      );
    }
    const stepTools = toolMap.get(step);
    if (stepTools && stepTools.length > 0) {
      blocks.push(
        step >= 0
          ? { kind: 'tool-call', toolCalls: [...stepTools], step }
          : { kind: 'tool-call', toolCalls: [...stepTools] },
      );
    }
  }

  blocks.push({ kind: 'text', text });
  return blocks;
};

/**
 * 共享流式增量泵（双缓冲自适应 60fps 平滑推进 + 多步思考/工具时间线实时构建 +
 * leading-edge 首帧上屏 + stepIndex 防乱序 + reset/replace-final-reply 立即刷新）。
 * 供 useAgentTurnRunner（run + resume）与 useAIChatController 共用，零重复实现。
 */
export const createStreamDeltaPump = (params: {
  shouldIgnore: () => boolean;
  onFlush: (snapshot: StreamDeltaSnapshot) => void;
  initialText?: string;
  initialThinking?: string;
  initialStatusText?: string;
}): StreamDeltaPump => {
  const initialText = params.initialText ?? '';
  const initialThinking = truncateUtf16Safe(params.initialThinking ?? '', THINKING_STREAM_CAP);

  const targetReasoningByStep = new Map<number, string>();
  const displayedReasoningByStep = new Map<number, string>();
  const toolCallsByStep = new Map<number, AIToolCallTrace[]>();

  if (initialThinking.length > 0) {
    targetReasoningByStep.set(UNSTEPPED_KEY, initialThinking);
    displayedReasoningByStep.set(UNSTEPPED_KEY, initialThinking);
  }

  const state = {
    targetText: initialText,
    displayedText: initialText,
    statusText: params.initialStatusText ?? '',
    dirty: false,
    replacedFinalReply: false,
    frozen: false,
  };

  let rafId: number | null = null;
  let fallbackTimer: ReturnType<typeof setTimeout> | null = null;
  let leadingFlushDone = false;
  let leadingTextFlushDone = initialText.length > 0;
  let activeStepIndex = -1;

  const clearTimer = () => {
    if (rafId !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    if (fallbackTimer !== null) {
      clearTimeout(fallbackTimer);
      fallbackTimer = null;
    }
  };

  const getTotalTargetThinkingLength = (): number => {
    let total = 0;
    for (const value of targetReasoningByStep.values()) {
      total += value.length;
    }
    return total;
  };

  const hasPendingCatchup = (): boolean => {
    if (state.displayedText.length < state.targetText.length) {
      return true;
    }
    for (const [step, target] of targetReasoningByStep.entries()) {
      const displayed = displayedReasoningByStep.get(step) ?? '';
      if (displayed.length < target.length) {
        return true;
      }
    }
    return false;
  };

  const syncDisplayedToTarget = () => {
    state.displayedText = state.targetText;
    displayedReasoningByStep.clear();
    for (const [step, target] of targetReasoningByStep.entries()) {
      displayedReasoningByStep.set(step, target);
    }
  };

  const syncDisplayedReasoningToTarget = () => {
    displayedReasoningByStep.clear();
    for (const [step, target] of targetReasoningByStep.entries()) {
      displayedReasoningByStep.set(step, target);
    }
  };

  const buildSnapshotFrom = (
    text: string,
    reasoningMap: ReadonlyMap<number, string>,
  ): StreamDeltaSnapshot => ({
    text,
    thinking: combineThinkingSteps(reasoningMap),
    statusText: state.statusText,
    blocks: buildBlocks(text, reasoningMap, toolCallsByStep),
    ...(state.replacedFinalReply ? { replacedFinalReply: true } : {}),
  });

  const buildTargetSnapshot = (): StreamDeltaSnapshot =>
    buildSnapshotFrom(state.targetText, targetReasoningByStep);

  const buildDisplayedSnapshot = (): StreamDeltaSnapshot =>
    buildSnapshotFrom(state.displayedText, displayedReasoningByStep);

  const freezeAtDisplayed = (): StreamDeltaSnapshot => {
    clearTimer();
    state.frozen = true;
    state.targetText = state.displayedText;
    targetReasoningByStep.clear();
    for (const [step, displayed] of displayedReasoningByStep.entries()) {
      targetReasoningByStep.set(step, displayed);
    }
    state.dirty = false;
    return buildDisplayedSnapshot();
  };

  const runAnimationFrame = () => {
    if (params.shouldIgnore()) {
      clearTimer();
      return;
    }

    let advanced = false;

    for (const [step, target] of targetReasoningByStep.entries()) {
      const current = displayedReasoningByStep.get(step) ?? '';
      const remaining = target.length - current.length;
      if (remaining > 0) {
        const stepChars = computeAdaptiveStep(remaining);
        displayedReasoningByStep.set(step, advanceSafeSlice(target, current.length, stepChars));
        advanced = true;
      }
    }

    const textRemaining = state.targetText.length - state.displayedText.length;
    if (textRemaining > 0) {
      const stepChars = computeAdaptiveStep(textRemaining);
      state.displayedText = advanceSafeSlice(
        state.targetText,
        state.displayedText.length,
        stepChars,
      );
      advanced = true;
    }

    if (!advanced && !state.dirty) {
      return;
    }

    state.dirty = false;
    params.onFlush(buildDisplayedSnapshot());

    if (hasPendingCatchup() && !params.shouldIgnore()) {
      scheduleNextFrame();
    }
  };

  const scheduleNextFrame = () => {
    if (rafId !== null || fallbackTimer !== null) {
      return;
    }
    if (typeof requestAnimationFrame === 'function') {
      rafId = requestAnimationFrame(() => {
        rafId = null;
        runAnimationFrame();
      });
    } else {
      fallbackTimer = setTimeout(() => {
        fallbackTimer = null;
        runAnimationFrame();
      }, 16);
    }
  };

  const upsertToolCallTrace = (
    step: number,
    event: AIChatStreamEvent,
    kind: 'tool-call-start' | 'tool-call-result',
  ): string => {
    const parsed = parseToolEventPayload(event.payload);
    const existingList = toolCallsByStep.get(step) ?? [];
    const timestamp = event.at || new Date().toISOString();

    let matchIndex = -1;
    if (parsed.toolCallId) {
      matchIndex = existingList.findIndex((item) => item.id === parsed.toolCallId);
    } else if (kind === 'tool-call-result' && parsed.toolName) {
      for (let i = existingList.length - 1; i >= 0; i -= 1) {
        if (existingList[i].toolName === parsed.toolName && existingList[i].status === 'running') {
          matchIndex = i;
          break;
        }
      }
    }

    const previous = matchIndex >= 0 ? existingList[matchIndex] : undefined;
    const resolvedId =
      parsed.toolCallId
      ?? previous?.id
      ?? `tool-${step}-${existingList.length}`;
    const resolvedToolName = parsed.toolName || previous?.toolName || '';
    const resolvedStatus: AIToolCallTrace['status'] =
      kind === 'tool-call-start'
        ? 'running'
        : normalizeToolResultStatus(parsed.status, Boolean(parsed.error));

    const nextTrace: AIToolCallTrace = {
      id: resolvedId,
      toolName: resolvedToolName,
      status: resolvedStatus,
      startedAt: previous?.startedAt ?? timestamp,
      step,
      ...(resolvedStatus !== 'running' && resolvedStatus !== 'pending'
        ? { finishedAt: timestamp }
        : {}),
      ...(previous?.argumentSummary ? { argumentSummary: previous.argumentSummary } : {}),
      ...(parsed.summary
        ? { resultSummary: parsed.summary }
        : previous?.resultSummary
          ? { resultSummary: previous.resultSummary }
          : {}),
      ...(parsed.error
        ? { errorMessage: parsed.error }
        : previous?.errorMessage && resolvedStatus !== 'succeeded'
          ? { errorMessage: previous.errorMessage }
          : {}),
      ...(resolvedToolName === 'web.search' || previous?.externalDataUsed
        ? { externalDataUsed: true }
        : {}),
    };

    const nextList =
      matchIndex >= 0
        ? existingList.map((item, idx) => (idx === matchIndex ? nextTrace : item))
        : [...existingList, nextTrace];
    toolCallsByStep.set(step, nextList);
    return resolvedToolName;
  };

  const handleEvent = (event: AIChatStreamEvent) => {
    if (params.shouldIgnore() || state.frozen) {
      return;
    }

    const rawStepIndex = (event as AIChatStreamEvent & { stepIndex?: unknown }).stepIndex;
    const hasFiniteStepIndex =
      typeof rawStepIndex === 'number' && Number.isFinite(rawStepIndex);
    const isPriorStepUpdate = hasFiniteStepIndex && rawStepIndex < activeStepIndex;

    if (event.kind === 'reset') {
      clearTimer();
      state.targetText = '';
      state.displayedText = '';
      state.statusText = '';
      if (hasFiniteStepIndex) {
        // 仅清理当前重试步及之后的缓冲，保留前序已完成步骤的工具卡与思考过程。
        for (const key of Array.from(targetReasoningByStep.keys())) {
          if (key === UNSTEPPED_KEY || key >= rawStepIndex) {
            targetReasoningByStep.delete(key);
          }
        }
        for (const key of Array.from(displayedReasoningByStep.keys())) {
          if (key === UNSTEPPED_KEY || key >= rawStepIndex) {
            displayedReasoningByStep.delete(key);
          }
        }
        for (const key of Array.from(toolCallsByStep.keys())) {
          if (key >= rawStepIndex) {
            toolCallsByStep.delete(key);
          }
        }
        activeStepIndex = Math.max(-1, rawStepIndex - 1);
        // 同步前序保留步骤尚未追平的思考缓冲，避免取消 rAF 后前序步骤思考文本被截断。
        syncDisplayedReasoningToTarget();
      } else {
        activeStepIndex = -1;
        targetReasoningByStep.clear();
        displayedReasoningByStep.clear();
        toolCallsByStep.clear();
      }
      leadingFlushDone = false;
      leadingTextFlushDone = false;
      state.dirty = false;
      state.replacedFinalReply = false;
      params.onFlush(buildDisplayedSnapshot());
      return;
    }

    if (hasFiniteStepIndex && rawStepIndex > activeStepIndex) {
      activeStepIndex = rawStepIndex;
    }

    if (isPriorStepUpdate && (
      event.kind === 'text-delta'
      || event.kind === 'status'
      || event.kind === 'replace-final-reply'
    )) {
      return;
    }

    if (event.kind === 'replace-final-reply') {
      clearTimer();
      const safeReply = typeof event.payload === 'string' ? event.payload : '';
      state.targetText = safeReply;
      state.displayedText = safeReply;
      syncDisplayedReasoningToTarget();
      leadingFlushDone = safeReply.length > 0;
      leadingTextFlushDone = safeReply.length > 0;
      state.dirty = false;
      state.replacedFinalReply = true;
      params.onFlush(buildDisplayedSnapshot());
      return;
    }

    if (event.kind === 'tool-call-start' || event.kind === 'tool-call-result') {
      const step = hasFiniteStepIndex ? rawStepIndex : Math.max(0, activeStepIndex);
      const toolName = upsertToolCallTrace(step, event, event.kind);
      if (!isPriorStepUpdate) {
        state.statusText =
          event.kind === 'tool-call-start'
            ? formatToolProgressStatus(toolName)
            : '正在整理结果…';
      }
      // 进入工具调用前本步思考已产出完毕，同步该步思考缓冲以保持时间线顺序整洁。
      const stepReasoning = targetReasoningByStep.get(step);
      if (stepReasoning !== undefined) {
        displayedReasoningByStep.set(step, stepReasoning);
      }
      if (!hasFiniteStepIndex) {
        const unsteppedReasoning = targetReasoningByStep.get(UNSTEPPED_KEY);
        if (unsteppedReasoning !== undefined) {
          displayedReasoningByStep.set(UNSTEPPED_KEY, unsteppedReasoning);
        }
      }
      leadingFlushDone = true;
      state.dirty = false;
      params.onFlush(buildDisplayedSnapshot());
      if (hasPendingCatchup()) {
        scheduleNextFrame();
      }
      return;
    }

    const safePayload = typeof event.payload === 'string' ? event.payload : '';
    let clearedStatusOnText = false;
    if (event.kind === 'text-delta') {
      state.targetText += safePayload;
      if (safePayload.length > 0) {
        state.replacedFinalReply = false;
        // 收到首个正文增量即清空旧过程状态，避免正文已流出还挂着跳动圆点与旧状态（STR-09）。
        if (state.statusText.length > 0) {
          state.statusText = '';
          clearedStatusOnText = true;
        }
      }
    } else if (event.kind === 'reasoning-delta') {
      const stepKey = hasFiniteStepIndex
        ? rawStepIndex
        : activeStepIndex >= 0
          ? activeStepIndex
          : UNSTEPPED_KEY;
      const remainingCap = Math.max(0, THINKING_STREAM_CAP - getTotalTargetThinkingLength());
      let appended = false;
      if (remainingCap > 0 && safePayload.length > 0) {
        const accepted = truncateUtf16Safe(safePayload, remainingCap);
        if (accepted.length > 0) {
          targetReasoningByStep.set(stepKey, (targetReasoningByStep.get(stepKey) ?? '') + accepted);
          appended = true;
        }
      }
      if (!appended && leadingFlushDone) {
        return;
      }
    } else if (event.kind === 'status') {
      if (safePayload === state.statusText && leadingFlushDone && !hasPendingCatchup()) {
        return;
      }
      state.statusText = safePayload;
    } else {
      return;
    }

    state.dirty = true;
    const isLeadingTextFrame =
      event.kind === 'text-delta' && !leadingTextFlushDone && state.targetText.length > 0;
    if (!leadingFlushDone || isLeadingTextFrame || clearedStatusOnText) {
      clearTimer();
      syncDisplayedToTarget();
      leadingFlushDone = true;
      if (state.targetText.length > 0) {
        leadingTextFlushDone = true;
      }
      state.dirty = false;
      params.onFlush(buildDisplayedSnapshot());
    } else {
      scheduleNextFrame();
    }
  };

  return {
    handleEvent,
    getSnapshot: buildTargetSnapshot,
    getDisplayedSnapshot: buildDisplayedSnapshot,
    freezeAtDisplayed,
    clearTimer,
  };
};
