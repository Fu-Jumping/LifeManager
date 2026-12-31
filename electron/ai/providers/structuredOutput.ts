import type { AIValidationSurface } from '../../../src/shared/ai/providerTypes';
import type {
  AgentPromptCacheMetrics,
  AgentStepStreamCallbacks,
  AgentToolCall,
} from '../agentToolTypes';
import {
  extractBalancedJsonAt,
  extractFirstBalancedJsonObject,
  extractJsonCandidates,
  stripOuterMarkdownFence,
} from '../jsonRecovery';
import { formatSafeErrorSnippet } from '../networkSafety';
import { ProviderValidationHttpError } from '../providerRegistry';
import type { ProviderChatRequest, ProviderParseRequest } from '../providerRegistry';

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const looksLikeSsePayload = (text: string): boolean => /(^|\n)(event:|data:)/.test(text);

/**
 * SSE 流在收到合法结束标记（Chat Completions 的 `finish_reason` / `[DONE]` 或
 * Responses API 的 `response.completed` / `response.incomplete`）之前发生连接 EOF 截断时抛出，
 * 避免半截回复或半截工具调用被静默伪装成 `finishReason: 'stop'`。
 */
export class ProviderStreamTruncatedError extends Error {
  readonly surface: AIValidationSurface;
  readonly code = 'stream-truncated' as const;
  reasoning?: string;

  constructor(
    surface: AIValidationSurface,
    message = '模型回复在传输中途意外中断，内容不完整',
  ) {
    super(message);
    this.name = 'ProviderStreamTruncatedError';
    this.surface = surface;
  }
}

interface ParsedSseEvent {
  event: string;
  data: string;
  /** 是否来自流尾缺少 `\n\n` 分隔符的残留片段。 */
  trailingRemainder?: boolean;
}

const readNonEmptyString = (value: unknown): string =>
  typeof value === 'string' && value.length > 0 ? value : '';

const parseJsonPayload = (text: string, surface: AIValidationSurface): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    throw new ProviderValidationHttpError(
      200,
      'Provider returned invalid JSON content',
      surface,
    );
  }
};

const parseStructuredJsonText = (
  text: string,
  surface: AIValidationSurface,
): unknown => {
  let firstError: ProviderValidationHttpError | null = null;
  try {
    return parseJsonPayload(text, surface);
  } catch (error) {
    if (!(error instanceof ProviderValidationHttpError)) {
      throw error;
    }
    firstError = error;
  }

  const trimmed = text.trim();
  const candidates = extractJsonCandidates(trimmed);
  for (const candidate of candidates) {
    if (candidate === trimmed) continue;
    try {
      return parseJsonPayload(candidate, surface);
    } catch {
      // 继续尝试下一个代码块或配平 JSON 候选（跳过说明文字里的 {占位符}）。
    }
  }

  throw firstError;
};

const parseSingleSseBlock = (block: string): ParsedSseEvent | null => {
  const trimmedBlock = block.trim();
  if (!trimmedBlock) {
    return null;
  }

  let event = 'message';
  const dataLines: string[] = [];

  for (const line of trimmedBlock.split('\n')) {
    if (line.startsWith(':')) {
      continue;
    }

    if (line.startsWith('event:')) {
      event = line.slice(6).trim() || 'message';
      continue;
    }

    if (line.startsWith('data:')) {
      const rawValue = line.slice(5);
      dataLines.push(rawValue.startsWith(' ') ? rawValue.slice(1) : rawValue);
    }
  }

  if (dataLines.length === 0) {
    return null;
  }

  return {
    event,
    data: dataLines.join('\n'),
  };
};

const extractStreamErrorMessage = (payload: unknown): string | null => {
  if (!isPlainObject(payload)) {
    return null;
  }

  if (
    isPlainObject(payload.error)
    && typeof payload.error.message === 'string'
    && payload.error.message.trim()
  ) {
    return payload.error.message.trim();
  }

  if (typeof payload.error === 'string' && payload.error.trim()) {
    return payload.error.trim();
  }

  if (isPlainObject(payload.response)) {
    if (
      isPlainObject(payload.response.error)
      && typeof payload.response.error.message === 'string'
      && payload.response.error.message.trim()
    ) {
      return payload.response.error.message.trim();
    }
    if (typeof payload.response.error === 'string' && payload.response.error.trim()) {
      return payload.response.error.trim();
    }
  }

  if (typeof payload.message === 'string' && payload.message.trim()) {
    return payload.message.trim();
  }

  return null;
};

const extractStreamErrorStatusCode = (payload: unknown): number => {
  if (!isPlainObject(payload)) {
    return 502;
  }
  const candidates = [
    isPlainObject(payload.error) ? payload.error.status ?? payload.error.status_code ?? payload.error.code : undefined,
    isPlainObject(payload.response) && isPlainObject(payload.response.error)
      ? payload.response.error.status ?? payload.response.error.status_code ?? payload.response.error.code
      : undefined,
    payload.status,
    payload.statusCode,
  ];
  for (const candidate of candidates) {
    const num = typeof candidate === 'number'
      ? candidate
      : (typeof candidate === 'string' && /^\d{3}$/.test(candidate.trim()) ? Number(candidate.trim()) : NaN);
    if (Number.isInteger(num) && num >= 400 && num <= 599) {
      return num;
    }
  }
  return 502;
};

const REASONING_CONTENT_PART_TYPES = new Set(['thinking', 'reasoning', 'reasoning_content']);
const TEXT_CONTENT_PART_TYPES = new Set(['text', 'output_text']);

const extractChatContentPartText = (part: unknown): string => {
  if (!isPlainObject(part)) {
    return '';
  }
  if (typeof part.type === 'string' && !TEXT_CONTENT_PART_TYPES.has(part.type)) {
    return '';
  }
  if (typeof part.text === 'string') {
    return part.text;
  }
  if (isPlainObject(part.text) && typeof part.text.value === 'string') {
    return part.text.value;
  }
  return '';
};

const extractChatContentPartReasoning = (part: unknown): string => {
  if (!isPlainObject(part)) {
    return '';
  }
  if (typeof part.type !== 'string' || !REASONING_CONTENT_PART_TYPES.has(part.type)) {
    return '';
  }
  if (typeof part.text === 'string') {
    return part.text;
  }
  if (typeof part.thinking === 'string') {
    return part.thinking;
  }
  if (isPlainObject(part.text) && typeof part.text.value === 'string') {
    return part.text.value;
  }
  return '';
};

const mergeReasoningPair = (primary: unknown, secondary: unknown): string => {
  const a = readNonEmptyString(primary);
  const b = readNonEmptyString(secondary);
  if (a && b) {
    return a === b ? a : `${a}\n${b}`;
  }
  return a || b;
};

const extractChatContentReasoningArray = (content: unknown): string => {
  if (!Array.isArray(content)) {
    return '';
  }
  return content.map(extractChatContentPartReasoning).filter(Boolean).join('');
};

const mergeUsageMetrics = (
  current: AgentPromptCacheMetrics | undefined,
  incoming: AgentPromptCacheMetrics,
): AgentPromptCacheMetrics => ({
  ...(current ?? {}),
  ...incoming,
});

const extractResponsesDeltaText = (payload: unknown): string => {
  if (!isPlainObject(payload)) {
    return '';
  }

  return typeof payload.delta === 'string' ? payload.delta : '';
};

const extractChatDeltaText = (payload: unknown): string => {
  if (!isPlainObject(payload) || !Array.isArray(payload.choices) || payload.choices.length === 0) {
    return '';
  }

  const firstChoice = payload.choices[0];
  if (!isPlainObject(firstChoice) || !isPlainObject(firstChoice.delta)) {
    return '';
  }

  const { content } = firstChoice.delta;
  if (typeof content === 'string') {
    return content;
  }

  if (!Array.isArray(content)) {
    return '';
  }

  return content.map(extractChatContentPartText).join('');
};

/* ---------- 思考内容提取（推理模型的 reasoning 输出，正文之外并行累积） ---------- */

const getChatDeltaReasoning = (payload: unknown): string => {
  if (!isPlainObject(payload) || !Array.isArray(payload.choices) || payload.choices.length === 0) {
    return '';
  }

  const firstChoice = payload.choices[0];
  if (!isPlainObject(firstChoice) || !isPlainObject(firstChoice.delta)) {
    return '';
  }

  const fromFields = mergeReasoningPair(
    firstChoice.delta.reasoning_content,
    firstChoice.delta.reasoning,
  );
  const fromContentParts = extractChatContentReasoningArray(firstChoice.delta.content);
  return mergeReasoningPair(fromFields, fromContentParts);
};

const getChatMessageReasoning = (payload: unknown): string => {
  if (!isPlainObject(payload) || !Array.isArray(payload.choices) || payload.choices.length === 0) {
    return '';
  }

  const firstChoice = payload.choices[0];
  if (!isPlainObject(firstChoice) || !isPlainObject(firstChoice.message)) {
    return '';
  }

  const fromFields = mergeReasoningPair(
    firstChoice.message.reasoning_content,
    firstChoice.message.reasoning,
  );
  const fromContentParts = extractChatContentReasoningArray(firstChoice.message.content);
  return mergeReasoningPair(fromFields, fromContentParts);
};

const getResponsesOutputReasoning = (payload: unknown): string => {
  if (!isPlainObject(payload)) {
    return '';
  }

  const parts: string[] = [];
  for (const source of [payload, isPlainObject(payload.response) ? payload.response : null]) {
    if (!source || !Array.isArray(source.output)) {
      continue;
    }

    for (const item of source.output) {
      if (!isPlainObject(item) || item.type !== 'reasoning' || !Array.isArray(item.summary)) {
        continue;
      }

      for (const part of item.summary) {
        if (isPlainObject(part) && typeof part.text === 'string' && part.text) {
          parts.push(part.text);
        }
      }
    }
  }

  return parts.join('');
};

const isResponsesReasoningEventName = (eventName: string): boolean =>
  eventName.startsWith('response.reasoning');

const readSseDeltaText = (payload: unknown): string =>
  isPlainObject(payload) && typeof payload.delta === 'string' ? payload.delta : '';

export const extractResponsesOutputText = (payload: unknown): string | null => {
  if (!isPlainObject(payload)) {
    return null;
  }

  if (typeof payload.output_text === 'string' && payload.output_text.trim()) {
    return payload.output_text;
  }

  // response.completed 事件体是 { type, response: {...} } 包装形状，回退时解包。
  const sources: unknown[] = [payload];
  if (isPlainObject(payload.response)) {
    sources.push(payload.response);
  }

  for (const source of sources) {
    if (!isPlainObject(source) || !Array.isArray(source.output)) {
      continue;
    }

    const parts: string[] = [];
    for (const item of source.output) {
      if (!isPlainObject(item) || !Array.isArray(item.content)) {
        continue;
      }

      for (const part of item.content) {
        if (!isPlainObject(part)) {
          continue;
        }

        if (
          (part.type === 'output_text' || part.type === 'text')
          && typeof part.text === 'string'
        ) {
          parts.push(part.text);
        }
      }
    }

    const joined = parts.join('');
    if (joined.trim()) {
      return joined;
    }
  }

  return null;
};

export const extractChatCompletionText = (payload: unknown): string | null => {
  if (!isPlainObject(payload) || !Array.isArray(payload.choices) || payload.choices.length === 0) {
    return null;
  }

  const firstChoice = payload.choices[0];
  if (!isPlainObject(firstChoice) || !isPlainObject(firstChoice.message)) {
    return null;
  }

  const { content } = firstChoice.message;
  if (typeof content === 'string' && content.trim()) {
    return content;
  }

  if (!Array.isArray(content)) {
    return null;
  }

  return content
    .map(extractChatContentPartText)
    .join('')
    .trim() || null;
};

/* ---------- 带思考内容的返回合同与流式回调 ---------- */

export interface ExtractedPayloadWithReasoning<T> {
  value: T;
  reasoning?: string;
}

export type StructuredBodyWithReasoning = ExtractedPayloadWithReasoning<unknown>;
export type PlainTextWithReasoning = ExtractedPayloadWithReasoning<string>;

/**
 * provider 层流式回调合同：正文与思考增量在 SSE 事件解析时逐事件派发。
 */
export interface ProviderStreamDeltaCallbacks {
  onTextDelta?: (text: string) => void;
  onReasoningDelta?: (text: string) => void;
  /** 流式正文过滤到代码块外的孤立 `</think>` 时回调，便于上层回溯清理前置独白。 */
  onOrphanThinkClose?: () => void;
}

/**
 * provider 请求合同的流式扩展：注册表请求合同保持不变（ProviderParseRequest /
 * ProviderChatRequest 未增删字段），onDelta 作为可选扩展字段经本扩展类型传入。
 */
export interface ProviderParseRequestWithStream extends ProviderParseRequest {
  onDelta?: ProviderStreamDeltaCallbacks;
}

export interface ProviderChatRequestWithStream extends ProviderChatRequest {
  onDelta?: ProviderStreamDeltaCallbacks;
}

/**
 * 把已累积的思考挂到即将重抛的错误对象上（供上层失败结果透传给渲染端）；
 * 没有思考时不挂，错误对象保持原样。
 */
const attachReasoningToError = (error: unknown, reasoning: unknown): unknown => {
  const trimmed = typeof reasoning === 'string' ? reasoning.trim() : '';
  if (trimmed) {
    (error as { reasoning?: string }).reasoning = trimmed;
  }
  return error;
};

/* ---------- Agent Step 共享解析原语（Chat Completions & Responses） ---------- */

export interface AgentStepParsedResult {
  text: string;
  reasoning?: string;
  toolCalls: AgentToolCall[];
  finishReason: string;
  usage?: AgentPromptCacheMetrics;
  extraContent?: Record<string, unknown>;
}

const readFiniteNumber = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) ? value : undefined;

const UNSAFE_MERGE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

const mergePlainObjectsRecursive = (
  base: Record<string, unknown>,
  incoming: Record<string, unknown>,
  seen = new WeakSet<object>(),
): Record<string, unknown> => {
  if (seen.has(incoming)) {
    return { ...base };
  }
  seen.add(incoming);

  const merged: Record<string, unknown> = { ...base };
  try {
    for (const key of Object.keys(incoming)) {
      if (UNSAFE_MERGE_KEYS.has(key)) {
        continue;
      }
      const nextVal = incoming[key];
      const prevVal = merged[key];
      if (isPlainObject(prevVal) && isPlainObject(nextVal)) {
        // 避免后帧空子对象（如 `{ google: {} }`）覆盖前帧已有字段。
        merged[key] = Object.keys(nextVal).length === 0
          ? mergePlainObjectsRecursive(prevVal, {}, seen)
          : mergePlainObjectsRecursive(prevVal, nextVal, seen);
      } else {
        merged[key] = nextVal;
      }
    }
  } finally {
    seen.delete(incoming);
  }
  return merged;
};

const mergePlainExtraContent = (
  existing: Record<string, unknown> | undefined,
  incoming: unknown,
): Record<string, unknown> | undefined => {
  if (!isPlainObject(incoming)) {
    return existing;
  }

  return existing
    ? mergePlainObjectsRecursive(existing, incoming)
    : mergePlainObjectsRecursive({}, incoming);
};

const parseToolCallArguments = (
  raw: string,
): { argumentsParsed?: Record<string, unknown>; parseError?: string } => {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { argumentsParsed: {} };
  }

  const candidate = stripOuterMarkdownFence(trimmed);
  if (!candidate) {
    return { argumentsParsed: {} };
  }

  try {
    const parsed = JSON.parse(candidate);
    if (isPlainObject(parsed)) {
      return { argumentsParsed: parsed };
    }
    return { parseError: 'Tool call arguments must be a JSON object' };
  } catch (directError) {
    const firstObject = candidate.startsWith('{')
      ? extractBalancedJsonAt(candidate, 0)
      : extractFirstBalancedJsonObject(candidate);
    if (firstObject) {
      try {
        const salvaged = JSON.parse(firstObject.candidate);
        if (isPlainObject(salvaged)) {
          return { argumentsParsed: salvaged };
        }
        return { parseError: 'Tool call arguments must be a JSON object' };
      } catch (salvageError) {
        return {
          parseError: salvageError instanceof Error
            ? salvageError.message
            : 'Invalid tool call arguments JSON',
        };
      }
    }

    return {
      parseError: directError instanceof Error
        ? directError.message
        : 'Invalid tool call arguments JSON',
    };
  }
};

interface MutableToolCallSlot {
  index: number;
  id: string;
  name: string;
  argumentsRaw: string;
  argumentsFromPlaceholder?: boolean;
  argumentsFromItemAdded?: boolean;
  hasReceivedArgumentDelta?: boolean;
  extraContent?: Record<string, unknown>;
}

const mergeFunctionNameDelta = (
  currentName: string,
  incomingName: string,
): { nextName: string; delta: string | undefined } => {
  if (!incomingName) {
    return { nextName: currentName, delta: undefined };
  }

  if (!currentName) {
    return { nextName: incomingName, delta: incomingName };
  }

  // 部分兼容网关会在每个 delta chunk 重复发送完整 function.name：禁止重复拼接。
  if (incomingName === currentName) {
    return { nextName: currentName, delta: undefined };
  }

  if (incomingName.startsWith(currentName) && incomingName.length > currentName.length) {
    return {
      nextName: incomingName,
      delta: incomingName.slice(currentName.length),
    };
  }

  return {
    nextName: currentName + incomingName,
    delta: incomingName,
  };
};

const isLengthTruncatedFinishReasonText = (finishReason?: string): boolean => {
  if (!finishReason) {
    return false;
  }
  const normalized = finishReason.trim().toLowerCase();
  return normalized === 'length'
    || normalized === 'max_output_tokens'
    || normalized === 'max_tokens';
};

const finalizeToolCallSlots = (
  slots: Iterable<MutableToolCallSlot>,
  finishReason?: string,
): AgentToolCall[] => {
  const truncatedByLength = isLengthTruncatedFinishReasonText(finishReason);
  return [...slots]
    .sort((left, right) => left.index - right.index)
    .map((slot) => {
      const parsedArgs = truncatedByLength && (!slot.argumentsRaw.trim() || slot.argumentsFromPlaceholder === true)
        ? { parseError: 'Tool call arguments truncated by output length limit' }
        : parseToolCallArguments(slot.argumentsRaw);
      return {
        id: slot.id,
        name: slot.name,
        argumentsRaw: slot.argumentsRaw,
        ...(parsedArgs.argumentsParsed !== undefined
          ? { argumentsParsed: parsedArgs.argumentsParsed }
          : {}),
        ...(parsedArgs.parseError !== undefined ? { parseError: parsedArgs.parseError } : {}),
        ...(slot.extraContent ? { extraContent: slot.extraContent } : {}),
      };
    });
};

const extractChatDeltaToolCalls = (payload: unknown): unknown[] | null => {
  if (!isPlainObject(payload) || !Array.isArray(payload.choices) || payload.choices.length === 0) {
    return null;
  }

  const firstChoice = payload.choices[0];
  if (!isPlainObject(firstChoice) || !isPlainObject(firstChoice.delta)) {
    return null;
  }

  return Array.isArray(firstChoice.delta.tool_calls) ? firstChoice.delta.tool_calls : null;
};

const createChatToolCallAccumulator = () => {
  const slots = new Map<number, MutableToolCallSlot>();

  const getOrCreateSlot = (index: number): MutableToolCallSlot => {
    const existing = slots.get(index);
    if (existing) {
      return existing;
    }
    const created: MutableToolCallSlot = {
      index,
      id: '',
      name: '',
      argumentsRaw: '',
    };
    slots.set(index, created);
    return created;
  };

  const resolveSlotIndex = (
    rawIndex: unknown,
    rawId: string,
    incomingName = '',
  ): number => {
    if (typeof rawIndex === 'number' && Number.isInteger(rawIndex) && rawIndex >= 0) {
      return rawIndex;
    }

    if (slots.size === 0) {
      return 0;
    }

    if (rawId) {
      for (const slot of slots.values()) {
        if (slot.id === rawId) {
          return slot.index;
        }
      }
    }

    const allSlots = [...slots.values()];
    const lastSlot = allSlots[allSlots.length - 1]!;
    if (rawId && lastSlot.id && rawId !== lastSlot.id) {
      return lastSlot.index + 1;
    }
    if (
      !rawId
      && incomingName
      && lastSlot.name
      && incomingName !== lastSlot.name
      && !incomingName.startsWith(lastSlot.name)
      && lastSlot.argumentsRaw.trim().length > 0
    ) {
      return lastSlot.index + 1;
    }

    return lastSlot.index;
  };

  const pushDeltaArray = (
    items: unknown[],
    callbacks?: AgentStepStreamCallbacks,
  ): void => {
    for (const item of items) {
      if (!isPlainObject(item)) {
        continue;
      }

      const rawId = typeof item.id === 'string' ? item.id : '';
      const incomingName = isPlainObject(item.function) && typeof item.function.name === 'string'
        ? item.function.name
        : '';
      const resolvedIndex = resolveSlotIndex(item.index, rawId, incomingName);
      const slot = getOrCreateSlot(resolvedIndex);

      let newlyCapturedId: string | undefined;
      if (rawId && !slot.id) {
        slot.id = rawId;
        newlyCapturedId = rawId;
      }

      let nameDelta: string | undefined;
      let argumentsDelta: string | undefined;
      if (isPlainObject(item.function)) {
        if (incomingName) {
          const merged = mergeFunctionNameDelta(slot.name, incomingName);
          slot.name = merged.nextName;
          nameDelta = merged.delta;
        }

        const incomingArguments = typeof item.function.arguments === 'string'
          ? item.function.arguments
          : (isPlainObject(item.function.arguments) ? JSON.stringify(item.function.arguments) : '');
        if (incomingArguments) {
          slot.argumentsRaw += incomingArguments;
          argumentsDelta = incomingArguments;
        }
      }

      slot.extraContent = mergePlainExtraContent(slot.extraContent, item.extra_content);

      if (newlyCapturedId || nameDelta || argumentsDelta) {
        callbacks?.onToolCallDelta?.({
          index: resolvedIndex,
          ...(newlyCapturedId ? { id: newlyCapturedId } : {}),
          ...(nameDelta ? { nameDelta } : {}),
          ...(argumentsDelta ? { argumentsDelta } : {}),
        });
      }
    }
  };

  /**
   * 消费非流式 `message.tool_calls` 完整数组：每个元素独立分配槽位，
   * 即使服务商省略 `id` 或返回重复 `id`（如 `call_0`）也不会把多个工具调用拼接损坏。
   */
  const pushCompleteArray = (
    items: unknown[],
    callbacks?: AgentStepStreamCallbacks,
  ): void => {
    let nextSlotIndex = slots.size === 0
      ? 0
      : Math.max(...slots.keys()) + 1;

    for (const item of items) {
      if (!isPlainObject(item)) {
        continue;
      }

      const rawId = typeof item.id === 'string' ? item.id : '';
      const resolvedIndex = nextSlotIndex;
      nextSlotIndex += 1;
      const slot = getOrCreateSlot(resolvedIndex);

      let newlyCapturedId: string | undefined;
      if (rawId) {
        slot.id = rawId;
        newlyCapturedId = rawId;
      }

      let nameDelta: string | undefined;
      let argumentsDelta: string | undefined;
      if (isPlainObject(item.function)) {
        const incomingName = typeof item.function.name === 'string' ? item.function.name : '';
        if (incomingName) {
          slot.name = incomingName;
          nameDelta = incomingName;
        }

        const incomingArguments = typeof item.function.arguments === 'string'
          ? item.function.arguments
          : (isPlainObject(item.function.arguments) ? JSON.stringify(item.function.arguments) : '');
        if (incomingArguments) {
          slot.argumentsRaw = incomingArguments;
          argumentsDelta = incomingArguments;
        }
      }

      slot.extraContent = mergePlainExtraContent(slot.extraContent, item.extra_content);

      if (newlyCapturedId || nameDelta || argumentsDelta) {
        callbacks?.onToolCallDelta?.({
          index: resolvedIndex,
          ...(newlyCapturedId ? { id: newlyCapturedId } : {}),
          ...(nameDelta ? { nameDelta } : {}),
          ...(argumentsDelta ? { argumentsDelta } : {}),
        });
      }
    }
  };

  return {
    pushDeltaArray,
    pushCompleteArray,
    size: () => slots.size,
    finalize: (finishReason?: string) => finalizeToolCallSlots(slots.values(), finishReason),
  };
};

const readChatMessageRawText = (payload: unknown): string => {
  if (!isPlainObject(payload) || !Array.isArray(payload.choices) || payload.choices.length === 0) {
    return '';
  }

  const firstChoice = payload.choices[0];
  if (!isPlainObject(firstChoice) || !isPlainObject(firstChoice.message)) {
    return '';
  }

  const { content } = firstChoice.message;
  if (typeof content === 'string') {
    return content;
  }

  if (!Array.isArray(content)) {
    return '';
  }

  return content.map(extractChatContentPartText).join('');
};

const extractChatUsage = (payload: unknown): AgentPromptCacheMetrics | undefined => {
  if (!isPlainObject(payload) || !isPlainObject(payload.usage)) {
    return undefined;
  }

  const { usage } = payload;
  const promptTokens = readFiniteNumber(usage.prompt_tokens);
  const completionTokens = readFiniteNumber(usage.completion_tokens);
  const cachedFromHit = readFiniteNumber(usage.prompt_cache_hit_tokens);
  const cachedFromDetails = isPlainObject(usage.prompt_tokens_details)
    ? readFiniteNumber(usage.prompt_tokens_details.cached_tokens)
    : undefined;
  const cachedInputTokens = cachedFromHit ?? cachedFromDetails;
  const cacheMissTokens = readFiniteNumber(usage.prompt_cache_miss_tokens);

  if (
    promptTokens === undefined
    && completionTokens === undefined
    && cachedInputTokens === undefined
    && cacheMissTokens === undefined
  ) {
    return undefined;
  }

  return {
    ...(promptTokens !== undefined ? { promptTokens } : {}),
    ...(completionTokens !== undefined ? { completionTokens } : {}),
    ...(cachedInputTokens !== undefined ? { cachedInputTokens } : {}),
    ...(cacheMissTokens !== undefined ? { cacheMissTokens } : {}),
  };
};

const buildMetricsResult = (
  text: string,
  reasoning: string,
  toolCalls: AgentToolCall[],
  finishReason: string,
  usage: AgentPromptCacheMetrics | undefined,
  extraContent: Record<string, unknown> | undefined,
): AgentStepParsedResult => ({
  text,
  ...(reasoning.trim() ? { reasoning: reasoning.trim() } : {}),
  toolCalls,
  finishReason,
  ...(usage ? { usage } : {}),
  ...(extraContent ? { extraContent } : {}),
});

const resolveResponsesEventName = (eventName: string, payload: unknown): string => {
  if (eventName && eventName !== 'message') {
    return eventName;
  }

  if (isPlainObject(payload) && typeof payload.type === 'string' && payload.type) {
    return payload.type;
  }

  return eventName;
};

const createResponsesToolCallTracker = () => {
  const slots: MutableToolCallSlot[] = [];
  const itemIdToSlot = new Map<string, number>();
  const outputIndexToSlot = new Map<number, number>();

  const allocateSlot = (itemId: string, outputIndex: number | undefined): MutableToolCallSlot => {
    const slotIndex = slots.length;
    const slot: MutableToolCallSlot = {
      index: slotIndex,
      id: '',
      name: '',
      argumentsRaw: '',
    };
    slots.push(slot);
    if (itemId) {
      itemIdToSlot.set(itemId, slotIndex);
    }
    if (outputIndex !== undefined) {
      outputIndexToSlot.set(outputIndex, slotIndex);
    }
    return slot;
  };

  const resolveOrCreateSlot = (
    itemId: string,
    outputIndex: number | undefined,
  ): MutableToolCallSlot => {
    if (itemId && itemIdToSlot.has(itemId)) {
      return slots[itemIdToSlot.get(itemId) as number]!;
    }
    if (outputIndex !== undefined && outputIndexToSlot.has(outputIndex)) {
      const slot = slots[outputIndexToSlot.get(outputIndex) as number]!;
      if (itemId) {
        itemIdToSlot.set(itemId, slot.index);
      }
      return slot;
    }
    return allocateSlot(itemId, outputIndex);
  };

  const applyFunctionCallItem = (
    item: Record<string, unknown>,
    outputIndex: number | undefined,
    callbacks?: AgentStepStreamCallbacks,
    isItemAdded = false,
  ): void => {
    const itemId = readNonEmptyString(item.id);
    const explicitCallId = readNonEmptyString(item.call_id);
    const callId = explicitCallId || itemId;
    const slot = resolveOrCreateSlot(itemId, outputIndex);

    let newlyCapturedId: string | undefined;
    if (callId && !slot.id) {
      slot.id = callId;
      newlyCapturedId = callId;
    } else if (explicitCallId && slot.id === itemId && explicitCallId !== itemId) {
      slot.id = explicitCallId;
      newlyCapturedId = explicitCallId;
    }

    let nameDelta: string | undefined;
    const incomingName = readNonEmptyString(item.name);
    if (incomingName) {
      const merged = mergeFunctionNameDelta(slot.name, incomingName);
      slot.name = merged.nextName;
      nameDelta = merged.delta;
    }

    let argumentsDelta: string | undefined;
    const incomingArgs = typeof item.arguments === 'string' ? item.arguments : '';
    if (incomingArgs) {
      if (!slot.argumentsRaw) {
        slot.argumentsRaw = incomingArgs;
        slot.argumentsFromPlaceholder = isItemAdded && incomingArgs.trim() === '{}';
        slot.argumentsFromItemAdded = isItemAdded && !slot.argumentsFromPlaceholder;
        if (!slot.argumentsFromPlaceholder) {
          argumentsDelta = incomingArgs;
        }
      } else if (!isItemAdded && slot.argumentsFromPlaceholder && !slot.hasReceivedArgumentDelta && incomingArgs.trim() !== '{}') {
        slot.argumentsRaw = incomingArgs;
        slot.argumentsFromPlaceholder = false;
        argumentsDelta = incomingArgs;
      }
    }

    if (newlyCapturedId || nameDelta || argumentsDelta) {
      callbacks?.onToolCallDelta?.({
        index: slot.index,
        ...(newlyCapturedId ? { id: newlyCapturedId } : {}),
        ...(nameDelta ? { nameDelta } : {}),
        ...(argumentsDelta ? { argumentsDelta } : {}),
      });
    }
  };

  const handleEvent = (
    eventName: string,
    payload: unknown,
    callbacks?: AgentStepStreamCallbacks,
  ): boolean => {
    if (!isPlainObject(payload)) {
      return false;
    }

    const outputIndex = typeof payload.output_index === 'number'
      ? payload.output_index
      : undefined;

    if (eventName === 'response.output_item.added' || eventName === 'response.output_item.done') {
      if (isPlainObject(payload.item) && payload.item.type === 'function_call') {
        applyFunctionCallItem(
          payload.item,
          outputIndex,
          callbacks,
          eventName === 'response.output_item.added',
        );
        return true;
      }
      return false;
    }

    if (eventName === 'response.function_call_arguments.delta') {
      const itemId = readNonEmptyString(payload.item_id);
      const slot = resolveOrCreateSlot(itemId, outputIndex);
      const delta = typeof payload.delta === 'string' ? payload.delta : '';
      if (delta) {
        if (!slot.hasReceivedArgumentDelta && slot.argumentsFromPlaceholder) {
          slot.argumentsRaw = delta;
          slot.argumentsFromPlaceholder = false;
        } else if (slot.argumentsFromItemAdded && !slot.hasReceivedArgumentDelta) {
          // 网关在 output_item.added 已给出完整 arguments 时：
          // 1) 单帧整段重放（===）直接跳过；
          // 2) 分片重放（startsWith 且为前缀）以首个分片重置累加基线，防止后续分片双份拼接。
          if (slot.argumentsRaw === delta) {
            slot.hasReceivedArgumentDelta = true;
            slot.argumentsFromItemAdded = false;
            return true;
          }
          if (slot.argumentsRaw.startsWith(delta)) {
            slot.argumentsRaw = delta;
            slot.argumentsFromItemAdded = false;
            slot.hasReceivedArgumentDelta = true;
            return true;
          }
          slot.argumentsRaw += delta;
          slot.argumentsFromItemAdded = false;
        } else {
          slot.argumentsRaw += delta;
        }
        slot.hasReceivedArgumentDelta = true;
        callbacks?.onToolCallDelta?.({
          index: slot.index,
          argumentsDelta: delta,
        });
      }
      return true;
    }

    if (eventName === 'response.function_call_arguments.done') {
      const itemId = readNonEmptyString(payload.item_id);
      const slot = resolveOrCreateSlot(itemId, outputIndex);
      const finalArgs = typeof payload.arguments === 'string' ? payload.arguments : '';
      if (finalArgs && (!slot.argumentsRaw || slot.argumentsFromPlaceholder)) {
        slot.argumentsRaw = finalArgs;
        slot.argumentsFromPlaceholder = false;
        callbacks?.onToolCallDelta?.({
          index: slot.index,
          argumentsDelta: finalArgs,
        });
      }
      return true;
    }

    return false;
  };

  const mergeFromOutputItems = (
    output: unknown,
    callbacks?: AgentStepStreamCallbacks,
  ): void => {
    if (!Array.isArray(output)) {
      return;
    }

    output.forEach((item, index) => {
      if (isPlainObject(item) && item.type === 'function_call') {
        applyFunctionCallItem(item, index, callbacks);
      }
    });
  };

  return {
    handleEvent,
    mergeFromOutputItems,
    size: () => slots.length,
    finalize: (finishReason?: string) => finalizeToolCallSlots(slots, finishReason),
  };
};

const extractResponsesUsage = (payload: unknown): AgentPromptCacheMetrics | undefined => {
  if (!isPlainObject(payload)) {
    return undefined;
  }

  const rawUsage = isPlainObject(payload.usage)
    ? payload.usage
    : (isPlainObject(payload.response) && isPlainObject(payload.response.usage)
      ? payload.response.usage
      : null);

  if (!rawUsage) {
    return undefined;
  }

  const promptTokens = readFiniteNumber(rawUsage.input_tokens)
    ?? readFiniteNumber(rawUsage.prompt_tokens);
  const completionTokens = readFiniteNumber(rawUsage.output_tokens)
    ?? readFiniteNumber(rawUsage.completion_tokens);
  const cachedInputTokens = isPlainObject(rawUsage.input_tokens_details)
    ? readFiniteNumber(rawUsage.input_tokens_details.cached_tokens)
    : (isPlainObject(rawUsage.prompt_tokens_details)
      ? readFiniteNumber(rawUsage.prompt_tokens_details.cached_tokens)
      : undefined);

  if (
    promptTokens === undefined
    && completionTokens === undefined
    && cachedInputTokens === undefined
  ) {
    return undefined;
  }

  return {
    ...(promptTokens !== undefined ? { promptTokens } : {}),
    ...(completionTokens !== undefined ? { completionTokens } : {}),
    ...(cachedInputTokens !== undefined ? { cachedInputTokens } : {}),
  };
};

const extractResponsesAllOutputText = (payload: unknown): string => {
  if (!isPlainObject(payload)) {
    return '';
  }

  if (typeof payload.output_text === 'string' && payload.output_text) {
    return payload.output_text;
  }

  const target = isPlainObject(payload.response) ? payload.response : payload;
  if (!isPlainObject(target) || !Array.isArray(target.output)) {
    return '';
  }

  const parts: string[] = [];
  for (const item of target.output) {
    if (!isPlainObject(item) || !Array.isArray(item.content)) {
      continue;
    }

    for (const part of item.content) {
      if (!isPlainObject(part)) {
        continue;
      }
      if ((part.type === 'output_text' || part.type === 'text') && typeof part.text === 'string') {
        parts.push(part.text);
      }
    }
  }

  return parts.join('');
};

const resolveResponsesFinishReason = (
  payload: unknown,
  toolCallsCount: number,
): string => {
  const source = isPlainObject(payload) && isPlainObject(payload.response)
    ? payload.response
    : payload;

  if (isPlainObject(source)) {
    if (
      isPlainObject(source.incomplete_details)
      && typeof source.incomplete_details.reason === 'string'
      && source.incomplete_details.reason
    ) {
      return source.incomplete_details.reason;
    }

    if (typeof source.status === 'string' && source.status && source.status !== 'completed') {
      return source.status;
    }
  }

  return toolCallsCount > 0 ? 'tool_calls' : 'stop';
};

/* ---------- 单遍 SSE 状态累积器（零整段拼接、零二次 JSON.parse，兼容非 SSE JSON 回退） ---------- */

const SSE_HEADER_PREFIXES = ['data:', 'event:', 'id:', 'retry:'] as const;

/**
 * 增量 SSE 帧切分器：
 * - 首包自动判别 SSE vs 非 SSE JSON（兼容忽略 `stream: true` 返回整段 JSON 的网关）；
 * - SSE 模式下每到达一个 `\n\n` 帧即单遍解析并立刻释放原始块文本，避免 16MB 原始串累积；
 * - 正确处理跨 chunk 的 `\r` + `\n` 换行符切分与 UTF-8 解码后的任意分片边界。
 */
class IncrementalSseBlockDecoder {
  private mode: 'detecting' | 'sse' | 'non-sse' = 'detecting';
  private detectBuffer = '';
  private sseBuffer = '';
  private nonSseBuffer = '';
  private pendingCarriageReturn = false;
  private ended = false;
  private readonly onEvent: (event: ParsedSseEvent) => void;

  constructor(onEvent: (event: ParsedSseEvent) => void) {
    this.onEvent = onEvent;
  }

  get isSse(): boolean {
    return this.mode === 'sse';
  }

  getNonSsePayload(): string | null {
    return this.mode === 'non-sse' ? this.nonSseBuffer : null;
  }

  private normalizeNewlines(chunk: string): string {
    let text = chunk;
    if (this.pendingCarriageReturn) {
      this.pendingCarriageReturn = false;
      if (text.startsWith('\n')) {
        text = text.slice(1);
      }
    }
    if (text.endsWith('\r')) {
      this.pendingCarriageReturn = true;
      text = `${text.slice(0, -1)}\n`;
    }
    return text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  }

  private drainSseBlocks(flushRemainder: boolean): void {
    let separatorIndex = this.sseBuffer.indexOf('\n\n');
    while (separatorIndex >= 0) {
      const block = this.sseBuffer.slice(0, separatorIndex);
      this.sseBuffer = this.sseBuffer.slice(separatorIndex + 2);
      const parsed = parseSingleSseBlock(block);
      if (parsed) {
        this.onEvent(parsed);
      }
      separatorIndex = this.sseBuffer.indexOf('\n\n');
    }

    if (flushRemainder && this.sseBuffer.trim()) {
      const remainder = this.sseBuffer;
      this.sseBuffer = '';
      const parsed = parseSingleSseBlock(remainder);
      if (parsed) {
        this.onEvent({ ...parsed, trailingRemainder: true });
      }
    } else if (flushRemainder) {
      this.sseBuffer = '';
    }
  }

  private tryClassifyDetectBuffer(): void {
    const withoutBom = this.detectBuffer.replace(/^\uFEFF/, '');
    const trimmed = withoutBom.trimStart();
    if (!trimmed) {
      return;
    }

    if (
      trimmed.startsWith(':')
      || SSE_HEADER_PREFIXES.some((prefix) => trimmed.startsWith(prefix))
    ) {
      this.mode = 'sse';
      this.sseBuffer = withoutBom;
      this.detectBuffer = '';
      this.drainSseBlocks(false);
      return;
    }

    if (SSE_HEADER_PREFIXES.some((prefix) => prefix.startsWith(trimmed))) {
      return;
    }

    this.mode = 'non-sse';
    this.nonSseBuffer = this.detectBuffer;
    this.detectBuffer = '';
  }

  push(chunk: string): void {
    if (!chunk) {
      return;
    }

    const normalized = this.normalizeNewlines(chunk);
    if (!normalized) {
      return;
    }

    if (this.mode === 'sse') {
      this.sseBuffer += normalized;
      this.drainSseBlocks(false);
      return;
    }

    if (this.mode === 'non-sse') {
      this.nonSseBuffer += normalized;
      return;
    }

    this.detectBuffer += normalized;
    this.tryClassifyDetectBuffer();
  }

  end(): void {
    if (this.ended) {
      return;
    }
    this.ended = true;
    this.pendingCarriageReturn = false;

    if (this.mode === 'detecting') {
      const withoutBom = this.detectBuffer.replace(/^\uFEFF/, '');
      if (looksLikeSsePayload(withoutBom)) {
        this.mode = 'sse';
        this.sseBuffer = withoutBom;
        this.detectBuffer = '';
      } else {
        this.mode = 'non-sse';
        this.nonSseBuffer = this.detectBuffer;
        this.detectBuffer = '';
      }
    }

    if (this.mode === 'sse') {
      this.drainSseBlocks(true);
    }
  }
}

export interface SseStreamAccumulator<TResult> {
  readonly isSse: boolean;
  push: (chunk: string) => void;
  end: () => void;
  finalize: () => TResult;
}

const parseNonSseChatAgentStep = (text: string): AgentStepParsedResult => {
  const payload = parseJsonPayload(text, 'chat-completions');
  const firstChoice = isPlainObject(payload) && Array.isArray(payload.choices)
    ? payload.choices[0]
    : null;
  const message = isPlainObject(firstChoice) && isPlainObject(firstChoice.message)
    ? firstChoice.message
    : null;

  const accumulator = createChatToolCallAccumulator();
  if (message && Array.isArray(message.tool_calls)) {
    accumulator.pushCompleteArray(message.tool_calls);
  }

  const rawFinishReason = isPlainObject(firstChoice)
    ? readNonEmptyString(firstChoice.finish_reason)
    : '';
  const toolCalls = accumulator.finalize(rawFinishReason);
  const messageText = readChatMessageRawText(payload);
  const reasoning = getChatMessageReasoning(payload);
  const finishReason = rawFinishReason || (toolCalls.length > 0 ? 'tool_calls' : 'stop');
  const usage = extractChatUsage(payload);
  const extraContent = message && isPlainObject(message.extra_content)
    ? { ...message.extra_content }
    : undefined;

  return buildMetricsResult(
    messageText,
    reasoning,
    toolCalls,
    finishReason,
    usage,
    extraContent,
  );
};

const parseNonSseChatPlainText = (text: string): PlainTextWithReasoning => {
  const payload = parseJsonPayload(text, 'chat-completions');
  const outputText = extractChatCompletionText(payload);

  if (!outputText) {
    throw new ProviderValidationHttpError(
      200,
      'Provider returned an empty response',
      'chat-completions',
    );
  }

  const reasoning = getChatMessageReasoning(payload);
  return {
    value: outputText,
    ...(reasoning.trim() ? { reasoning } : {}),
  };
};

const parseNonSseChatStructured = (text: string): StructuredBodyWithReasoning => {
  const payload = parseJsonPayload(text, 'chat-completions');
  const outputText = extractChatCompletionText(payload);

  if (!outputText) {
    throw new ProviderValidationHttpError(
      200,
      'Provider returned an empty structured response',
      'chat-completions',
    );
  }

  const reasoning = getChatMessageReasoning(payload);
  try {
    return {
      value: parseStructuredJsonText(outputText, 'chat-completions'),
      ...(reasoning.trim() ? { reasoning } : {}),
    };
  } catch (error) {
    throw attachReasoningToError(error, reasoning);
  }
};

export interface SseFinalizeStructuredOptions {
  requireStreamTerminator?: boolean;
}

/**
 * Chat Completions 单遍 SSE 状态累积器：
 * 逐事件派发实时回调并就地累积正文、思考、工具调用、结束原因、用量与扩展元数据，
 * 无需拼接完整原始 SSE 文本与二次 `JSON.parse`，同时自动兼容非 SSE JSON 回退。
 */
export class ChatCompletionsSseAccumulator implements SseStreamAccumulator<AgentStepParsedResult> {
  private readonly callbacks?: AgentStepStreamCallbacks;
  private readonly decoder: IncrementalSseBlockDecoder;
  private readonly toolCallAccumulator = createChatToolCallAccumulator();
  private accumulatedText = '';
  private reasoningText = '';
  private finishReason = '';
  private sawStreamTerminator = false;
  private usage: AgentPromptCacheMetrics | undefined;
  private extraContent: Record<string, unknown> | undefined;
  private lastMessageFallback: Record<string, unknown> | null = null;

  constructor(callbacks?: AgentStepStreamCallbacks) {
    this.callbacks = callbacks;
    this.decoder = new IncrementalSseBlockDecoder((event) => this.handleEvent(event));
  }

  get isSse(): boolean {
    return this.decoder.isSse;
  }

  get hasStreamTerminator(): boolean {
    return !this.decoder.isSse || this.sawStreamTerminator;
  }

  private assertStreamTerminated(): void {
    if (this.decoder.isSse && !this.sawStreamTerminator) {
      throw attachReasoningToError(
        new ProviderStreamTruncatedError('chat-completions'),
        this.reasoningText,
      );
    }
  }

  private handleEvent(event: ParsedSseEvent): void {
    if (!event.data) {
      return;
    }
    if (event.data.trim() === '[DONE]') {
      this.sawStreamTerminator = true;
      return;
    }

    let payload: unknown;
    try {
      payload = parseJsonPayload(event.data, 'chat-completions');
    } catch (error) {
      if (event.event === 'error') {
        throw attachReasoningToError(
          new ProviderValidationHttpError(
            502,
            formatSafeErrorSnippet(event.data.trim() || 'Provider returned an error event'),
            'chat-completions',
          ),
          this.reasoningText,
        );
      }
      if (event.trailingRemainder && !this.sawStreamTerminator) {
        throw attachReasoningToError(
          new ProviderStreamTruncatedError('chat-completions'),
          this.reasoningText,
        );
      }
      throw error;
    }
    if (
      event.event === 'error'
      || (isPlainObject(payload) && isPlainObject(payload.error) && !Array.isArray(payload.choices))
    ) {
      throw attachReasoningToError(
        new ProviderValidationHttpError(
          extractStreamErrorStatusCode(payload),
          formatSafeErrorSnippet(extractStreamErrorMessage(payload) ?? 'Provider returned an error event'),
          'chat-completions',
        ),
        this.reasoningText,
      );
    }

    const chunkUsage = extractChatUsage(payload);
    if (chunkUsage) {
      this.usage = mergeUsageMetrics(this.usage, chunkUsage);
    }

    const reasoningDelta = getChatDeltaReasoning(payload);
    if (reasoningDelta) {
      this.reasoningText += reasoningDelta;
      this.callbacks?.onReasoningDelta?.(reasoningDelta);
    }

    const textDelta = extractChatDeltaText(payload);
    if (textDelta) {
      this.accumulatedText += textDelta;
      this.callbacks?.onTextDelta?.(textDelta);
    }

    const toolCallsDelta = extractChatDeltaToolCalls(payload);
    if (toolCallsDelta) {
      this.toolCallAccumulator.pushDeltaArray(toolCallsDelta, this.callbacks);
    }

    if (isPlainObject(payload) && Array.isArray(payload.choices) && payload.choices.length > 0) {
      const firstChoice = payload.choices[0];
      if (isPlainObject(firstChoice)) {
        const chunkFinish = readNonEmptyString(firstChoice.finish_reason);
        if (chunkFinish) {
          this.finishReason = chunkFinish;
          this.sawStreamTerminator = true;
        }
        if (isPlainObject(firstChoice.delta)) {
          this.extraContent = mergePlainExtraContent(
            this.extraContent,
            firstChoice.delta.extra_content,
          );
        }
        if (isPlainObject(firstChoice.message)) {
          this.lastMessageFallback = firstChoice.message;
          this.extraContent = mergePlainExtraContent(
            this.extraContent,
            firstChoice.message.extra_content,
          );
        }
      }
    }
  }

  push(chunk: string): void {
    this.decoder.push(chunk);
  }

  end(): void {
    this.decoder.end();
  }

  finalizeAgentStep(): AgentStepParsedResult {
    this.end();
    const nonSsePayload = this.decoder.getNonSsePayload();
    if (nonSsePayload !== null) {
      return parseNonSseChatAgentStep(nonSsePayload);
    }

    this.assertStreamTerminated();

    if (
      this.toolCallAccumulator.size() === 0
      && this.lastMessageFallback
      && Array.isArray(this.lastMessageFallback.tool_calls)
    ) {
      this.toolCallAccumulator.pushCompleteArray(this.lastMessageFallback.tool_calls, this.callbacks);
    }
    if (!this.accumulatedText && this.lastMessageFallback) {
      this.accumulatedText = this.readLastMessageFallbackText();
    }
    if (!this.reasoningText && this.lastMessageFallback) {
      this.reasoningText = this.readLastMessageFallbackReasoning();
    }

    const toolCalls = this.toolCallAccumulator.finalize(this.finishReason);
    return buildMetricsResult(
      this.accumulatedText,
      this.reasoningText,
      toolCalls,
      this.finishReason || (toolCalls.length > 0 ? 'tool_calls' : 'stop'),
      this.usage,
      this.extraContent,
    );
  }

  finalize(): AgentStepParsedResult {
    return this.finalizeAgentStep();
  }

  private readLastMessageFallbackText(): string {
    if (!this.lastMessageFallback) {
      return '';
    }
    const { content } = this.lastMessageFallback;
    if (typeof content === 'string') {
      return content;
    }
    if (Array.isArray(content)) {
      return content.map(extractChatContentPartText).join('');
    }
    return '';
  }

  private readLastMessageFallbackReasoning(): string {
    if (!this.lastMessageFallback) {
      return '';
    }
    const direct = mergeReasoningPair(
      this.lastMessageFallback.reasoning_content,
      this.lastMessageFallback.reasoning,
    );
    return direct || extractChatContentReasoningArray(this.lastMessageFallback.content);
  }

  finalizePlainText(): PlainTextWithReasoning {
    this.end();
    const nonSsePayload = this.decoder.getNonSsePayload();
    if (nonSsePayload !== null) {
      return parseNonSseChatPlainText(nonSsePayload);
    }

    this.assertStreamTerminated();

    if (!this.accumulatedText.trim() && this.lastMessageFallback) {
      this.accumulatedText = this.readLastMessageFallbackText();
    }
    if (!this.reasoningText && this.lastMessageFallback) {
      this.reasoningText = this.readLastMessageFallbackReasoning();
    }

    try {
      if (!this.accumulatedText.trim()) {
        throw new ProviderValidationHttpError(
          200,
          'Provider returned an empty response',
          'chat-completions',
        );
      }

      return {
        value: this.accumulatedText,
        ...(this.reasoningText.trim() ? { reasoning: this.reasoningText.trim() } : {}),
      };
    } catch (error) {
      throw attachReasoningToError(error, this.reasoningText);
    }
  }

  finalizeStructured(options?: SseFinalizeStructuredOptions): StructuredBodyWithReasoning {
    this.end();
    const nonSsePayload = this.decoder.getNonSsePayload();
    if (nonSsePayload !== null) {
      return parseNonSseChatStructured(nonSsePayload);
    }

    if (options?.requireStreamTerminator !== false) {
      this.assertStreamTerminated();
    }

    if (!this.accumulatedText.trim() && this.lastMessageFallback) {
      this.accumulatedText = this.readLastMessageFallbackText();
    }
    if (!this.reasoningText && this.lastMessageFallback) {
      this.reasoningText = this.readLastMessageFallbackReasoning();
    }

    try {
      if (!this.accumulatedText.trim()) {
        throw new ProviderValidationHttpError(
          200,
          'Provider returned an empty structured response',
          'chat-completions',
        );
      }

      return {
        value: parseStructuredJsonText(this.accumulatedText, 'chat-completions'),
        ...(this.reasoningText.trim() ? { reasoning: this.reasoningText.trim() } : {}),
      };
    } catch (error) {
      throw attachReasoningToError(error, this.reasoningText);
    }
  }
}

const parseNonSseResponsesAgentStep = (text: string): AgentStepParsedResult => {
  const payload = parseJsonPayload(text, 'responses');
  const tracker = createResponsesToolCallTracker();
  const target = isPlainObject(payload) && isPlainObject(payload.response)
    ? payload.response
    : payload;

  if (isPlainObject(target)) {
    tracker.mergeFromOutputItems(target.output);
  }

  const preliminaryFinishReason = resolveResponsesFinishReason(payload, tracker.size());
  const toolCalls = tracker.finalize(preliminaryFinishReason);
  const outputText = extractResponsesAllOutputText(payload);
  const reasoning = getResponsesOutputReasoning(payload);
  const usage = extractResponsesUsage(payload);
  const finishReason = resolveResponsesFinishReason(payload, toolCalls.length);

  return buildMetricsResult(
    outputText,
    reasoning,
    toolCalls,
    finishReason,
    usage,
    undefined,
  );
};

const parseNonSseResponsesPlainText = (text: string): PlainTextWithReasoning => {
  const payload = parseJsonPayload(text, 'responses');
  const outputText = extractResponsesOutputText(payload);

  if (!outputText) {
    throw new ProviderValidationHttpError(
      200,
      'Provider returned an empty response',
      'responses',
    );
  }

  const reasoning = getResponsesOutputReasoning(payload);
  return {
    value: outputText,
    ...(reasoning.trim() ? { reasoning } : {}),
  };
};

const parseNonSseResponsesStructured = (text: string): StructuredBodyWithReasoning => {
  const payload = parseJsonPayload(text, 'responses');
  const outputText = extractResponsesOutputText(payload);

  if (!outputText) {
    throw new ProviderValidationHttpError(
      200,
      'Provider returned an empty structured response',
      'responses',
    );
  }

  const reasoning = getResponsesOutputReasoning(payload);
  try {
    return {
      value: parseStructuredJsonText(outputText, 'responses'),
      ...(reasoning.trim() ? { reasoning } : {}),
    };
  } catch (error) {
    throw attachReasoningToError(error, reasoning);
  }
};

/**
 * Responses API 单遍 SSE 状态累积器：
 * 逐事件派发实时回调并就地累积正文、推理摘要、function_call 工具调用、用量与完成负载，
 * 无需拼接完整原始 SSE 文本与二次 `JSON.parse`，同时自动兼容非 SSE JSON 回退。
 */
export class ResponsesSseAccumulator implements SseStreamAccumulator<AgentStepParsedResult> {
  private readonly callbacks?: AgentStepStreamCallbacks;
  private readonly decoder: IncrementalSseBlockDecoder;
  private readonly tracker = createResponsesToolCallTracker();
  private accumulatedText = '';
  private reasoningText = '';
  private completedPayload: unknown = null;
  private sawStreamTerminator = false;
  private usage: AgentPromptCacheMetrics | undefined;

  constructor(callbacks?: AgentStepStreamCallbacks) {
    this.callbacks = callbacks;
    this.decoder = new IncrementalSseBlockDecoder((event) => this.handleEvent(event));
  }

  get isSse(): boolean {
    return this.decoder.isSse;
  }

  get hasStreamTerminator(): boolean {
    return !this.decoder.isSse || this.sawStreamTerminator;
  }

  private assertStreamTerminated(): void {
    if (this.decoder.isSse && !this.sawStreamTerminator) {
      throw attachReasoningToError(
        new ProviderStreamTruncatedError('responses'),
        this.reasoningText,
      );
    }
  }

  private handleEvent(event: ParsedSseEvent): void {
    if (!event.data || event.data.trim() === '[DONE]') {
      return;
    }

    let payload: unknown;
    try {
      payload = parseJsonPayload(event.data, 'responses');
    } catch (error) {
      if (event.event === 'error' || event.event === 'response.failed') {
        throw attachReasoningToError(
          new ProviderValidationHttpError(
            502,
            formatSafeErrorSnippet(event.data.trim() || 'Provider returned an error event'),
            'responses',
          ),
          this.reasoningText,
        );
      }
      if (event.trailingRemainder && !this.sawStreamTerminator) {
        throw attachReasoningToError(
          new ProviderStreamTruncatedError('responses'),
          this.reasoningText,
        );
      }
      throw error;
    }
    const effectiveEventName = resolveResponsesEventName(event.event, payload);

    if (
      effectiveEventName === 'error'
      || effectiveEventName === 'response.failed'
      || (isPlainObject(payload) && isPlainObject(payload.error) && (!effectiveEventName || effectiveEventName === 'message'))
    ) {
      throw attachReasoningToError(
        new ProviderValidationHttpError(
          extractStreamErrorStatusCode(payload),
          formatSafeErrorSnippet(extractStreamErrorMessage(payload) ?? 'Provider returned an error event'),
          'responses',
        ),
        this.reasoningText,
      );
    }

    const eventUsage = extractResponsesUsage(payload);
    if (eventUsage) {
      this.usage = mergeUsageMetrics(this.usage, eventUsage);
    }

    if (effectiveEventName === 'response.completed' || effectiveEventName === 'response.incomplete') {
      this.completedPayload = payload;
      this.sawStreamTerminator = true;
      return;
    }

    if (isResponsesReasoningEventName(effectiveEventName)) {
      const delta = readSseDeltaText(payload);
      if (delta) {
        this.reasoningText += delta;
        this.callbacks?.onReasoningDelta?.(delta);
      }
      return;
    }

    if (this.tracker.handleEvent(effectiveEventName, payload, this.callbacks)) {
      return;
    }

    const hasExplicitPayloadType = isPlainObject(payload)
      && typeof payload.type === 'string'
      && payload.type.length > 0;
    if (
      effectiveEventName === 'response.output_text.delta'
      || (effectiveEventName === 'message' && !hasExplicitPayloadType)
    ) {
      const deltaText = extractResponsesDeltaText(payload);
      if (deltaText) {
        this.accumulatedText += deltaText;
        this.callbacks?.onTextDelta?.(deltaText);
      }
    }
  }

  push(chunk: string): void {
    this.decoder.push(chunk);
  }

  end(): void {
    this.decoder.end();
  }

  finalizeAgentStep(): AgentStepParsedResult {
    this.end();
    const nonSsePayload = this.decoder.getNonSsePayload();
    if (nonSsePayload !== null) {
      return parseNonSseResponsesAgentStep(nonSsePayload);
    }

    this.assertStreamTerminated();

    const completedTarget = isPlainObject(this.completedPayload) && isPlainObject(this.completedPayload.response)
      ? this.completedPayload.response
      : this.completedPayload;

    if (this.tracker.size() === 0 && isPlainObject(completedTarget)) {
      this.tracker.mergeFromOutputItems(completedTarget.output, this.callbacks);
    }

    if (!this.accumulatedText && this.completedPayload) {
      this.accumulatedText = extractResponsesAllOutputText(this.completedPayload);
    }

    if (!this.reasoningText.trim() && this.completedPayload) {
      this.reasoningText = getResponsesOutputReasoning(this.completedPayload);
    }

    if (!this.usage && this.completedPayload) {
      this.usage = extractResponsesUsage(this.completedPayload);
    }

    const preliminaryFinishReason = resolveResponsesFinishReason(this.completedPayload, this.tracker.size());
    const toolCalls = this.tracker.finalize(preliminaryFinishReason);
    const finishReason = resolveResponsesFinishReason(this.completedPayload, toolCalls.length);

    return buildMetricsResult(
      this.accumulatedText,
      this.reasoningText,
      toolCalls,
      finishReason,
      this.usage,
      undefined,
    );
  }

  finalize(): AgentStepParsedResult {
    return this.finalizeAgentStep();
  }

  finalizePlainText(): PlainTextWithReasoning {
    this.end();
    const nonSsePayload = this.decoder.getNonSsePayload();
    if (nonSsePayload !== null) {
      return parseNonSseResponsesPlainText(nonSsePayload);
    }

    this.assertStreamTerminated();

    if (!this.reasoningText.trim() && this.completedPayload) {
      this.reasoningText = getResponsesOutputReasoning(this.completedPayload);
    }

    try {
      let value = '';
      if (this.accumulatedText.trim()) {
        value = this.accumulatedText;
      } else if (this.completedPayload) {
        const completedText = extractResponsesOutputText(this.completedPayload);
        if (completedText) {
          value = completedText;
        }
      }

      if (!value) {
        throw new ProviderValidationHttpError(
          200,
          'Provider returned an empty response',
          'responses',
        );
      }

      return {
        value,
        ...(this.reasoningText.trim() ? { reasoning: this.reasoningText.trim() } : {}),
      };
    } catch (error) {
      throw attachReasoningToError(error, this.reasoningText);
    }
  }

  finalizeStructured(options?: SseFinalizeStructuredOptions): StructuredBodyWithReasoning {
    this.end();
    const nonSsePayload = this.decoder.getNonSsePayload();
    if (nonSsePayload !== null) {
      return parseNonSseResponsesStructured(nonSsePayload);
    }

    if (options?.requireStreamTerminator !== false) {
      this.assertStreamTerminated();
    }

    if (!this.reasoningText.trim() && this.completedPayload) {
      this.reasoningText = getResponsesOutputReasoning(this.completedPayload);
    }

    try {
      let parsedValue: unknown;
      let hasCandidate = false;
      if (this.accumulatedText.trim()) {
        parsedValue = parseStructuredJsonText(this.accumulatedText, 'responses');
        hasCandidate = true;
      } else if (this.completedPayload) {
        const completedText = extractResponsesOutputText(this.completedPayload);
        if (completedText) {
          parsedValue = parseStructuredJsonText(completedText, 'responses');
          hasCandidate = true;
        }
      }

      if (!hasCandidate) {
        throw new ProviderValidationHttpError(
          200,
          'Provider returned an empty structured response',
          'responses',
        );
      }

      return {
        value: parsedValue,
        ...(this.reasoningText.trim() ? { reasoning: this.reasoningText.trim() } : {}),
      };
    } catch (error) {
      throw attachReasoningToError(error, this.reasoningText);
    }
  }
}

/* ---------- 向后兼容的增量派发器与整段解析导出（内部全部委托给单遍累积器） ---------- */

export interface SseDeltaFeeder {
  push: (chunk: string) => void;
  end: () => void;
}

export const createSseDeltaFeeder = (
  deps: { forResponses: boolean },
  callbacks: AgentStepStreamCallbacks,
): SseDeltaFeeder => {
  const accumulator = deps.forResponses
    ? new ResponsesSseAccumulator(callbacks)
    : new ChatCompletionsSseAccumulator(callbacks);
  return {
    push: (chunk) => accumulator.push(chunk),
    end: () => accumulator.end(),
  };
};

export const parseResponsesStructuredBodyWithMeta = (
  text: string,
  callbacks?: ProviderStreamDeltaCallbacks,
): StructuredBodyWithReasoning => {
  const accumulator = new ResponsesSseAccumulator(callbacks);
  accumulator.push(text);
  return accumulator.finalizeStructured();
};

export const parseChatCompletionsStructuredBodyWithMeta = (
  text: string,
  callbacks?: ProviderStreamDeltaCallbacks,
): StructuredBodyWithReasoning => {
  const accumulator = new ChatCompletionsSseAccumulator(callbacks);
  accumulator.push(text);
  return accumulator.finalizeStructured();
};

export const parseResponsesStructuredBody = (text: string): unknown =>
  parseResponsesStructuredBodyWithMeta(text).value;

export const parseChatCompletionsStructuredBody = (text: string): unknown =>
  parseChatCompletionsStructuredBodyWithMeta(text).value;

export const extractResponsesPlainTextWithMeta = (
  text: string,
  callbacks?: ProviderStreamDeltaCallbacks,
): PlainTextWithReasoning => {
  const accumulator = new ResponsesSseAccumulator(callbacks);
  accumulator.push(text);
  return accumulator.finalizePlainText();
};

export const extractChatPlainTextWithMeta = (
  text: string,
  callbacks?: ProviderStreamDeltaCallbacks,
): PlainTextWithReasoning => {
  const accumulator = new ChatCompletionsSseAccumulator(callbacks);
  accumulator.push(text);
  return accumulator.finalizePlainText();
};

export const extractResponsesPlainText = (text: string): string =>
  extractResponsesPlainTextWithMeta(text).value;

export const extractChatPlainText = (text: string): string =>
  extractChatPlainTextWithMeta(text).value;

export const parseChatCompletionsAgentStep = (
  text: string,
  callbacks?: AgentStepStreamCallbacks,
): AgentStepParsedResult => {
  const accumulator = new ChatCompletionsSseAccumulator(callbacks);
  accumulator.push(text);
  return accumulator.finalizeAgentStep();
};

export const parseResponsesAgentStep = (
  text: string,
  callbacks?: AgentStepStreamCallbacks,
): AgentStepParsedResult => {
  const accumulator = new ResponsesSseAccumulator(callbacks);
  accumulator.push(text);
  return accumulator.finalizeAgentStep();
};
