import type { AIValidationSurface } from '../../../src/shared/ai/providerTypes';
import type {
  AgentPromptCacheMetrics,
  AgentStepStreamCallbacks,
  AgentToolCall,
} from '../agentToolTypes';
import { ProviderValidationHttpError } from '../providerRegistry';
import type { ProviderChatRequest, ProviderParseRequest } from '../providerRegistry';

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const looksLikeSsePayload = (text: string): boolean => /(^|\n)(event:|data:)/.test(text);

interface ParsedSseEvent {
  event: string;
  data: string;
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

const extractBalancedJsonCandidate = (text: string, startIndex: number): { candidate: string; endIndex: number } | null => {
  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let index = startIndex; index < text.length; index += 1) {
    const char = text[index];
    if (inString) {
      if (escaped) {
        escaped = false;
        continue;
      }
      if (char === '\\') {
        escaped = true;
        continue;
      }
      if (char === '"') {
        inString = false;
      }
      continue;
    }
    if (char === '"') {
      inString = true;
      continue;
    }
    if (char === '{') {
      depth += 1;
      continue;
    }
    if (char === '}') {
      depth -= 1;
      if (depth === 0) {
        return {
          candidate: text.slice(startIndex, index + 1),
          endIndex: index,
        };
      }
    }
  }
  return null;
};

const extractJsonCandidates = (text: string): string[] => {
  const trimmed = text.trim();
  if (!trimmed) {
    return [];
  }

  const candidates: string[] = [];
  const fenceRegex = /```([A-Za-z0-9_-]*)\s*\n?([\s\S]*?)```/g;
  const preferredFences: string[] = [];
  const otherFences: string[] = [];
  let fenceMatch: RegExpExecArray | null;
  while ((fenceMatch = fenceRegex.exec(trimmed)) !== null) {
    const lang = (fenceMatch[1] ?? '').toLowerCase();
    const inner = (fenceMatch[2] ?? '').trim();
    if (!inner) continue;
    if (lang === 'json' || lang === 'jsonc') {
      preferredFences.push(inner);
    } else if (inner.startsWith('{') || inner.startsWith('[')) {
      otherFences.push(inner);
    }
  }
  candidates.push(...preferredFences, ...otherFences);

  // 若外层代码块内嵌套了反引号（如 Markdown 正文），从首个 `{` 开始向后扫描所有可配平对象。
  let cursor = trimmed.indexOf('{');
  while (cursor >= 0 && cursor < trimmed.length) {
    const extracted = extractBalancedJsonCandidate(trimmed, cursor);
    if (!extracted) {
      break;
    }
    candidates.push(extracted.candidate);
    cursor = trimmed.indexOf('{', cursor + 1);
    if (candidates.length >= 24) {
      break;
    }
  }

  return Array.from(new Set(candidates));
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

const parseSseEvents = (text: string): ParsedSseEvent[] => {
  const normalized = text.replace(/\r\n/g, '\n');
  const blocks = normalized.split('\n\n');
  const events: ParsedSseEvent[] = [];

  for (const block of blocks) {
    const trimmedBlock = block.trim();
    if (!trimmedBlock) {
      continue;
    }

    let event = 'message';
    const dataLines: string[] = [];

    trimmedBlock.split('\n').forEach((line) => {
      if (line.startsWith(':')) {
        return;
      }

      if (line.startsWith('event:')) {
        event = line.slice(6).trim() || 'message';
        return;
      }

      if (line.startsWith('data:')) {
        dataLines.push(line.slice(5).trimStart());
      }
    });

    if (dataLines.length === 0) {
      continue;
    }

    events.push({
      event,
      data: dataLines.join('\n'),
    });
  }

  return events;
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

  if (typeof payload.message === 'string' && payload.message.trim()) {
    return payload.message.trim();
  }

  return null;
};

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

  return content
    .map((part) => {
      if (!isPlainObject(part)) {
        return '';
      }

      if (typeof part.text === 'string') {
        return part.text;
      }

      if (isPlainObject(part.text) && typeof part.text.value === 'string') {
        return part.text.value;
      }

      return '';
    })
    .join('');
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

  return readNonEmptyString(firstChoice.delta.reasoning_content)
    || readNonEmptyString(firstChoice.delta.reasoning);
};

const getChatMessageReasoning = (payload: unknown): string => {
  if (!isPlainObject(payload) || !Array.isArray(payload.choices) || payload.choices.length === 0) {
    return '';
  }

  const firstChoice = payload.choices[0];
  if (!isPlainObject(firstChoice) || !isPlainObject(firstChoice.message)) {
    return '';
  }

  return readNonEmptyString(firstChoice.message.reasoning_content)
    || readNonEmptyString(firstChoice.message.reasoning);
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
          && part.text.trim()
        ) {
          return part.text;
        }
      }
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
    .map((part) => {
      if (!isPlainObject(part)) {
        return '';
      }

      if (typeof part.text === 'string') {
        return part.text;
      }

      if (isPlainObject(part.text) && typeof part.text.value === 'string') {
        return part.text.value;
      }

      return '';
    })
    .join('')
    .trim() || null;
};

/* ---------- 带思考内容的 SSE 累积器（正文与思考分流，互不污染） ---------- */

export interface ExtractedPayloadWithReasoning<T> {
  value: T;
  reasoning?: string;
}

interface SseAccumulateOptions {
  extractDeltaText: (payload: unknown) => string;
  /** 按事件体识别思考增量（chat-completions 面：reasoning_content 在 delta 内）。 */
  extractDeltaReasoning?: (payload: unknown) => string;
  /** 按事件名识别思考增量（responses 面：response.reasoning* 事件）。 */
  isReasoningDeltaEvent?: (eventName: string) => boolean;
  extractCompletedText?: (payload: unknown) => string | null;
  extractCompletedReasoning?: (payload: unknown) => string;
  completedEventName?: string;
  failureEventNames?: string[];
}

/**
 * provider 层流式回调合同：正文与思考增量在 SSE 事件解析时逐事件派发。
 * 回调只承担「实时上屏」职责；最终结果仍由整段累积路径产出，二者互不依赖。
 */
export interface ProviderStreamDeltaCallbacks {
  onTextDelta?: (text: string) => void;
  onReasoningDelta?: (text: string) => void;
  /** 流式正文过滤到代码块外的孤立 `</think>` 时回调，便于上层回溯清理前置独白。 */
  onOrphanThinkClose?: () => void;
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

/** 单个 SSE 事件的处理：返回增量片段（正文/思考），失败事件直接抛错。 */
const consumeSseEvent = (
  event: ParsedSseEvent,
  surface: AIValidationSurface,
  options: SseAccumulateOptions,
  callbacks?: ProviderStreamDeltaCallbacks,
): { text: string; reasoning: string } => {
  if (!event.data || event.data === '[DONE]') {
    return { text: '', reasoning: '' };
  }

  const payload = parseJsonPayload(event.data, surface);

  if (event.event === 'error' || options.failureEventNames?.includes(event.event)) {
    throw new ProviderValidationHttpError(
      200,
      extractStreamErrorMessage(payload) ?? 'Provider returned an error event',
      surface,
    );
  }

  if (options.completedEventName && event.event === options.completedEventName) {
    return { text: '', reasoning: '' };
  }

  if (options.isReasoningDeltaEvent?.(event.event)) {
    const reasoning = readSseDeltaText(payload);
    if (reasoning) {
      callbacks?.onReasoningDelta?.(reasoning);
    }
    return { text: '', reasoning };
  }

  const reasoning = options.extractDeltaReasoning?.(payload) ?? '';
  const text = options.extractDeltaText(payload);
  if (reasoning) {
    callbacks?.onReasoningDelta?.(reasoning);
  }
  if (text) {
    callbacks?.onTextDelta?.(text);
  }
  return { text, reasoning };
};

const accumulateFromSse = <T>(
  text: string,
  surface: AIValidationSurface,
  options: SseAccumulateOptions,
  finalize: (accumulatedText: string, completedPayload: unknown) => T,
  callbacks?: ProviderStreamDeltaCallbacks,
): ExtractedPayloadWithReasoning<T> => {
  let accumulatedText = '';
  let reasoningText = '';
  let completedPayload: unknown = null;

  parseSseEvents(text).forEach((event) => {
    if (options.completedEventName && event.event === options.completedEventName) {
      if (event.data && event.data !== '[DONE]') {
        completedPayload = parseJsonPayload(event.data, surface);
      }
      return;
    }

    const deltas = consumeSseEvent(event, surface, options, callbacks);
    reasoningText += deltas.reasoning;
    accumulatedText += deltas.text;
  });

  if (!reasoningText.trim() && completedPayload && options.extractCompletedReasoning) {
    reasoningText = options.extractCompletedReasoning(completedPayload);
  }

  // finalize（JSON 解析等）抛错时已累积的思考随异常丢失：挂到错误对象上再重抛。
  let value: T;
  try {
    value = finalize(accumulatedText, completedPayload);
  } catch (error) {
    throw attachReasoningToError(error, reasoningText);
  }

  return {
    value,
    ...(reasoningText.trim() ? { reasoning: reasoningText.trim() } : {}),
  };
};

/**
 * provider 请求合同的流式扩展：注册表请求合同保持不变（ProviderParseRequest /
 * ProviderChatRequest 未增删字段），onDelta 作为可选扩展字段经本扩展类型传入。
 * 调用方构造扩展类型对象后传给注册表 parseInput/runChat（协变兼容），provider
 * 侧以本类型读回 onDelta（缺省 undefined 走旧整段路径）。
 */
export interface ProviderParseRequestWithStream extends ProviderParseRequest {
  onDelta?: ProviderStreamDeltaCallbacks;
}

export interface ProviderChatRequestWithStream extends ProviderChatRequest {
  onDelta?: ProviderStreamDeltaCallbacks;
}

/**
 * SSE 增量派发器：provider 在逐 chunk 读取响应体时喂入原始文本，
 * 器内缓冲跨 chunk 的事件边界，完整事件一到即派发回调（真流式的实时性来源）。
 * `forResponses` 选择 responses / chat-completions 两套事件判定规则。
 */
export interface SseDeltaFeeder {
  push: (chunk: string) => void;
  end: () => void;
}

export const createSseDeltaFeeder = (
  deps: { forResponses: boolean },
  callbacks: AgentStepStreamCallbacks,
): SseDeltaFeeder => {
  const surface: AIValidationSurface = deps.forResponses ? 'responses' : 'chat-completions';
  const chatToolAccumulator = deps.forResponses ? null : createChatToolCallAccumulator();
  const responsesToolTracker = deps.forResponses ? createResponsesToolCallTracker() : null;
  let buffer = '';

  const dispatchEvent = (event: ParsedSseEvent) => {
    if (!event.data || event.data === '[DONE]') {
      return;
    }

    if (deps.forResponses) {
      const payload = parseJsonPayload(event.data, surface);
      const effectiveEventName = resolveResponsesEventName(event.event, payload);

      if (effectiveEventName === 'error' || effectiveEventName === 'response.failed') {
        throw new ProviderValidationHttpError(
          200,
          extractStreamErrorMessage(payload) ?? 'Provider returned an error event',
          surface,
        );
      }

      if (effectiveEventName === 'response.completed') {
        return;
      }

      if (isResponsesReasoningEventName(effectiveEventName)) {
        const reasoning = readSseDeltaText(payload);
        if (reasoning) {
          callbacks.onReasoningDelta?.(reasoning);
        }
        return;
      }

      if (responsesToolTracker?.handleEvent(effectiveEventName, payload, callbacks)) {
        return;
      }

      if (effectiveEventName === 'response.output_text.delta' || event.event === 'message') {
        const deltaText = extractResponsesDeltaText(payload);
        if (deltaText) {
          callbacks.onTextDelta?.(deltaText);
        }
      }
      return;
    }

    const payload = parseJsonPayload(event.data, surface);
    if (event.event === 'error') {
      throw new ProviderValidationHttpError(
        200,
        extractStreamErrorMessage(payload) ?? 'Provider returned an error event',
        surface,
      );
    }

    const reasoning = getChatDeltaReasoning(payload);
    if (reasoning) {
      callbacks.onReasoningDelta?.(reasoning);
    }

    const deltaText = extractChatDeltaText(payload);
    if (deltaText) {
      callbacks.onTextDelta?.(deltaText);
    }

    const toolCallsDelta = extractChatDeltaToolCalls(payload);
    if (toolCallsDelta) {
      chatToolAccumulator?.pushDeltaArray(toolCallsDelta, callbacks);
    }
  };

  const consumeBuffer = (finalBlock: boolean) => {
    let separatorIndex = buffer.indexOf('\n\n');
    while (separatorIndex >= 0) {
      const block = buffer.slice(0, separatorIndex);
      buffer = buffer.slice(separatorIndex + 2);
      for (const event of parseSseEvents(block)) {
        dispatchEvent(event);
      }
      separatorIndex = buffer.indexOf('\n\n');
    }

    if (finalBlock && buffer.trim()) {
      for (const event of parseSseEvents(buffer)) {
        dispatchEvent(event);
      }
      buffer = '';
    }
  };

  return {
    push: (chunk) => {
      if (!chunk) {
        return;
      }
      buffer += chunk.replace(/\r\n/g, '\n');
      consumeBuffer(false);
    },
    end: () => {
      consumeBuffer(true);
    },
  };
};

/* ---------- 结构化输出：带思考内容变体（旧导出委托 .data，行为零变化） ---------- */

export type StructuredBodyWithReasoning = ExtractedPayloadWithReasoning<unknown>;

export const parseResponsesStructuredBodyWithMeta = (
  text: string,
  callbacks?: ProviderStreamDeltaCallbacks,
): StructuredBodyWithReasoning => {
  if (!looksLikeSsePayload(text)) {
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
    // 整段 JSON 解析失败发生在思考读取之后：同样把已读思考挂到错误对象上。
    try {
      return {
        value: parseStructuredJsonText(outputText, 'responses'),
        ...(reasoning.trim() ? { reasoning } : {}),
      };
    } catch (error) {
      throw attachReasoningToError(error, reasoning);
    }
  }

  return accumulateFromSse(text, 'responses', {
    extractDeltaText: extractResponsesDeltaText,
    isReasoningDeltaEvent: isResponsesReasoningEventName,
    extractCompletedText: extractResponsesOutputText,
    extractCompletedReasoning: getResponsesOutputReasoning,
    completedEventName: 'response.completed',
    failureEventNames: ['response.failed'],
  }, (accumulatedText, completedPayload) => {
    if (accumulatedText.trim()) {
      return parseStructuredJsonText(accumulatedText, 'responses');
    }

    if (completedPayload) {
      const completedText = extractResponsesOutputText(completedPayload);
      if (completedText) {
        return parseStructuredJsonText(completedText, 'responses');
      }
    }

    throw new ProviderValidationHttpError(
      200,
      'Provider returned an empty structured response',
      'responses',
    );
  }, callbacks);
};

export const parseChatCompletionsStructuredBodyWithMeta = (
  text: string,
  callbacks?: ProviderStreamDeltaCallbacks,
): StructuredBodyWithReasoning => {
    if (!looksLikeSsePayload(text)) {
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
      // 整段 JSON 解析失败发生在思考读取之后：同样把已读思考挂到错误对象上。
      try {
        return {
          value: parseStructuredJsonText(outputText, 'chat-completions'),
          ...(reasoning.trim() ? { reasoning } : {}),
        };
      } catch (error) {
        throw attachReasoningToError(error, reasoning);
      }
    }

    return accumulateFromSse(text, 'chat-completions', {
      extractDeltaText: extractChatDeltaText,
      extractDeltaReasoning: getChatDeltaReasoning,
    }, (accumulatedText) => {
      if (accumulatedText.trim()) {
        return parseStructuredJsonText(accumulatedText, 'chat-completions');
      }

      throw new ProviderValidationHttpError(
        200,
        'Provider returned an empty structured response',
        'chat-completions',
      );
    }, callbacks);
  };

export const parseResponsesStructuredBody = (text: string): unknown =>
  parseResponsesStructuredBodyWithMeta(text).value;

export const parseChatCompletionsStructuredBody = (text: string): unknown =>
  parseChatCompletionsStructuredBodyWithMeta(text).value;

/* ---------- 纯文本输出：带思考内容变体（freeform 对话面） ---------- */

export type PlainTextWithReasoning = ExtractedPayloadWithReasoning<string>;

export const extractResponsesPlainTextWithMeta = (
  text: string,
  callbacks?: ProviderStreamDeltaCallbacks,
): PlainTextWithReasoning => {
  if (!looksLikeSsePayload(text)) {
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
  }

  return accumulateFromSse(text, 'responses', {
    extractDeltaText: extractResponsesDeltaText,
    isReasoningDeltaEvent: isResponsesReasoningEventName,
    extractCompletedText: extractResponsesOutputText,
    extractCompletedReasoning: getResponsesOutputReasoning,
    completedEventName: 'response.completed',
    failureEventNames: ['response.failed'],
  }, (accumulatedText, completedPayload) => {
    if (accumulatedText.trim()) {
      return accumulatedText;
    }

    if (completedPayload) {
      const completedText = extractResponsesOutputText(completedPayload);
      if (completedText) {
        return completedText;
      }
    }

    throw new ProviderValidationHttpError(
      200,
      'Provider returned an empty response',
      'responses',
    );
  }, callbacks);
};

export const extractChatPlainTextWithMeta = (
  text: string,
  callbacks?: ProviderStreamDeltaCallbacks,
): PlainTextWithReasoning => {
  if (!looksLikeSsePayload(text)) {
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
  }

  return accumulateFromSse(text, 'chat-completions', {
    extractDeltaText: extractChatDeltaText,
    extractDeltaReasoning: getChatDeltaReasoning,
  }, (accumulatedText) => {
    if (accumulatedText.trim()) {
      return accumulatedText;
    }

    throw new ProviderValidationHttpError(
      200,
      'Provider returned an empty response',
      'chat-completions',
    );
  }, callbacks);
};

export const extractResponsesPlainText = (text: string): string =>
  extractResponsesPlainTextWithMeta(text).value;

export const extractChatPlainText = (text: string): string =>
  extractChatPlainTextWithMeta(text).value;

/* ---------- Agent Step 解析（Chat Completions & Responses 原生工具调用与缓存指标） ---------- */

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

const mergePlainExtraContent = (
  existing: Record<string, unknown> | undefined,
  incoming: unknown,
): Record<string, unknown> | undefined => {
  if (!isPlainObject(incoming)) {
    return existing;
  }

  return existing ? { ...existing, ...incoming } : { ...incoming };
};

const scanFirstBalancedJsonObject = (text: string): string | null => {
  const firstBraceIndex = text.indexOf('{');
  if (firstBraceIndex < 0) {
    return null;
  }

  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let index = firstBraceIndex; index < text.length; index += 1) {
    const char = text[index];

    if (inString) {
      if (escaped) {
        escaped = false;
        continue;
      }
      if (char === '\\') {
        escaped = true;
        continue;
      }
      if (char === '"') {
        inString = false;
      }
      continue;
    }

    if (char === '"') {
      inString = true;
      continue;
    }

    if (char === '{') {
      depth += 1;
      continue;
    }

    if (char === '}') {
      depth -= 1;
      if (depth === 0) {
        return text.slice(firstBraceIndex, index + 1);
      }
    }
  }

  return null;
};

const parseToolCallArguments = (
  raw: string,
): { argumentsParsed?: Record<string, unknown>; parseError?: string } => {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { argumentsParsed: {} };
  }

  const fencedMatch = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  const candidate = fencedMatch?.[1]?.trim() || trimmed;

  try {
    const parsed = JSON.parse(candidate);
    if (isPlainObject(parsed)) {
      return { argumentsParsed: parsed };
    }
    return { parseError: 'Tool call arguments must be a JSON object' };
  } catch (directError) {
    const firstObject = scanFirstBalancedJsonObject(candidate);
    if (firstObject) {
      try {
        const salvaged = JSON.parse(firstObject);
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

const finalizeToolCallSlots = (
  slots: Iterable<MutableToolCallSlot>,
): AgentToolCall[] => [...slots]
  .sort((left, right) => left.index - right.index)
  .map((slot) => {
    const parsedArgs = parseToolCallArguments(slot.argumentsRaw);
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

  const resolveSlotIndex = (rawIndex: unknown, rawId: string): number => {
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
    const lastSlot = allSlots[allSlots.length - 1];
    if (rawId && lastSlot.id && rawId !== lastSlot.id) {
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
      const resolvedIndex = resolveSlotIndex(item.index, rawId);
      const slot = getOrCreateSlot(resolvedIndex);

      let newlyCapturedId: string | undefined;
      if (rawId && !slot.id) {
        slot.id = rawId;
        newlyCapturedId = rawId;
      }

      let nameDelta: string | undefined;
      let argumentsDelta: string | undefined;
      if (isPlainObject(item.function)) {
        const incomingName = typeof item.function.name === 'string' ? item.function.name : '';
        if (incomingName) {
          const merged = mergeFunctionNameDelta(slot.name, incomingName);
          slot.name = merged.nextName;
          nameDelta = merged.delta;
        }

        const incomingArguments = typeof item.function.arguments === 'string'
          ? item.function.arguments
          : '';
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

  return {
    pushDeltaArray,
    size: () => slots.size,
    finalize: () => finalizeToolCallSlots(slots.values()),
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

  return content
    .map((part) => {
      if (!isPlainObject(part)) {
        return '';
      }
      if (typeof part.text === 'string') {
        return part.text;
      }
      if (isPlainObject(part.text) && typeof part.text.value === 'string') {
        return part.text.value;
      }
      return '';
    })
    .join('');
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

export const parseChatCompletionsAgentStep = (
  text: string,
  callbacks?: AgentStepStreamCallbacks,
): AgentStepParsedResult => {
  if (!looksLikeSsePayload(text)) {
    const payload = parseJsonPayload(text, 'chat-completions');
    const firstChoice = isPlainObject(payload) && Array.isArray(payload.choices)
      ? payload.choices[0]
      : null;
    const message = isPlainObject(firstChoice) && isPlainObject(firstChoice.message)
      ? firstChoice.message
      : null;

    const accumulator = createChatToolCallAccumulator();
    if (message && Array.isArray(message.tool_calls)) {
      accumulator.pushDeltaArray(message.tool_calls);
    }

    const toolCalls = accumulator.finalize();
    const messageText = readChatMessageRawText(payload);
    const reasoning = getChatMessageReasoning(payload);
    const rawFinishReason = isPlainObject(firstChoice)
      ? readNonEmptyString(firstChoice.finish_reason)
      : '';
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
  }

  const accumulator = createChatToolCallAccumulator();
  let accumulatedText = '';
  let reasoningText = '';
  let finishReason = '';
  let usage: AgentPromptCacheMetrics | undefined;
  let extraContent: Record<string, unknown> | undefined;
  let lastMessageFallback: Record<string, unknown> | null = null;

  for (const event of parseSseEvents(text)) {
    if (!event.data || event.data === '[DONE]') {
      continue;
    }

    const payload = parseJsonPayload(event.data, 'chat-completions');
    if (event.event === 'error') {
      throw new ProviderValidationHttpError(
        200,
        extractStreamErrorMessage(payload) ?? 'Provider returned an error event',
        'chat-completions',
      );
    }

    const chunkUsage = extractChatUsage(payload);
    if (chunkUsage) {
      usage = chunkUsage;
    }

    const reasoningDelta = getChatDeltaReasoning(payload);
    if (reasoningDelta) {
      reasoningText += reasoningDelta;
      callbacks?.onReasoningDelta?.(reasoningDelta);
    }

    const textDelta = extractChatDeltaText(payload);
    if (textDelta) {
      accumulatedText += textDelta;
      callbacks?.onTextDelta?.(textDelta);
    }

    const toolCallsDelta = extractChatDeltaToolCalls(payload);
    if (toolCallsDelta) {
      accumulator.pushDeltaArray(toolCallsDelta, callbacks);
    }

    if (isPlainObject(payload) && Array.isArray(payload.choices) && payload.choices.length > 0) {
      const firstChoice = payload.choices[0];
      if (isPlainObject(firstChoice)) {
        const chunkFinish = readNonEmptyString(firstChoice.finish_reason);
        if (chunkFinish) {
          finishReason = chunkFinish;
        }
        if (isPlainObject(firstChoice.delta)) {
          extraContent = mergePlainExtraContent(extraContent, firstChoice.delta.extra_content);
        }
        if (isPlainObject(firstChoice.message)) {
          lastMessageFallback = firstChoice.message;
          extraContent = mergePlainExtraContent(extraContent, firstChoice.message.extra_content);
        }
      }
    }
  }

  if (accumulator.size() === 0 && lastMessageFallback && Array.isArray(lastMessageFallback.tool_calls)) {
    accumulator.pushDeltaArray(lastMessageFallback.tool_calls, callbacks);
  }
  if (!accumulatedText && lastMessageFallback && typeof lastMessageFallback.content === 'string') {
    accumulatedText = lastMessageFallback.content;
  }
  if (!reasoningText && lastMessageFallback) {
    reasoningText = readNonEmptyString(lastMessageFallback.reasoning_content)
      || readNonEmptyString(lastMessageFallback.reasoning);
  }

  const toolCalls = accumulator.finalize();
  return buildMetricsResult(
    accumulatedText,
    reasoningText,
    toolCalls,
    finishReason || (toolCalls.length > 0 ? 'tool_calls' : 'stop'),
    usage,
    extraContent,
  );
};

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
      return slots[itemIdToSlot.get(itemId) as number];
    }
    if (outputIndex !== undefined && outputIndexToSlot.has(outputIndex)) {
      const slot = slots[outputIndexToSlot.get(outputIndex) as number];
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
    if (incomingArgs && !slot.argumentsRaw) {
      slot.argumentsRaw = incomingArgs;
      argumentsDelta = incomingArgs;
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
        applyFunctionCallItem(payload.item, outputIndex, callbacks);
        return true;
      }
      return false;
    }

    if (eventName === 'response.function_call_arguments.delta') {
      const itemId = readNonEmptyString(payload.item_id);
      const slot = resolveOrCreateSlot(itemId, outputIndex);
      const delta = typeof payload.delta === 'string' ? payload.delta : '';
      if (delta) {
        slot.argumentsRaw += delta;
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
      if (finalArgs && !slot.argumentsRaw) {
        slot.argumentsRaw = finalArgs;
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
    finalize: () => finalizeToolCallSlots(slots),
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

export const parseResponsesAgentStep = (
  text: string,
  callbacks?: AgentStepStreamCallbacks,
): AgentStepParsedResult => {
  if (!looksLikeSsePayload(text)) {
    const payload = parseJsonPayload(text, 'responses');
    const tracker = createResponsesToolCallTracker();
    const target = isPlainObject(payload) && isPlainObject(payload.response)
      ? payload.response
      : payload;

    if (isPlainObject(target)) {
      tracker.mergeFromOutputItems(target.output);
    }

    const toolCalls = tracker.finalize();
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
  }

  const tracker = createResponsesToolCallTracker();
  let accumulatedText = '';
  let reasoningText = '';
  let completedPayload: unknown = null;
  let usage: AgentPromptCacheMetrics | undefined;

  for (const event of parseSseEvents(text)) {
    if (!event.data || event.data === '[DONE]') {
      continue;
    }

    const payload = parseJsonPayload(event.data, 'responses');
    const effectiveEventName = resolveResponsesEventName(event.event, payload);

    if (effectiveEventName === 'error' || effectiveEventName === 'response.failed') {
      throw new ProviderValidationHttpError(
        200,
        extractStreamErrorMessage(payload) ?? 'Provider returned an error event',
        'responses',
      );
    }

    const eventUsage = extractResponsesUsage(payload);
    if (eventUsage) {
      usage = eventUsage;
    }

    if (effectiveEventName === 'response.completed') {
      completedPayload = payload;
      continue;
    }

    if (isResponsesReasoningEventName(effectiveEventName)) {
      const delta = readSseDeltaText(payload);
      if (delta) {
        reasoningText += delta;
        callbacks?.onReasoningDelta?.(delta);
      }
      continue;
    }

    if (tracker.handleEvent(effectiveEventName, payload, callbacks)) {
      continue;
    }

    if (effectiveEventName === 'response.output_text.delta' || event.event === 'message') {
      const deltaText = extractResponsesDeltaText(payload);
      if (deltaText) {
        accumulatedText += deltaText;
        callbacks?.onTextDelta?.(deltaText);
      }
    }
  }

  const completedTarget = isPlainObject(completedPayload) && isPlainObject(completedPayload.response)
    ? completedPayload.response
    : completedPayload;

  if (tracker.size() === 0 && isPlainObject(completedTarget)) {
    tracker.mergeFromOutputItems(completedTarget.output, callbacks);
  }

  if (!accumulatedText && completedPayload) {
    accumulatedText = extractResponsesAllOutputText(completedPayload);
  }

  if (!reasoningText.trim() && completedPayload) {
    reasoningText = getResponsesOutputReasoning(completedPayload);
  }

  if (!usage && completedPayload) {
    usage = extractResponsesUsage(completedPayload);
  }

  const toolCalls = tracker.finalize();
  const finishReason = resolveResponsesFinishReason(completedPayload, toolCalls.length);

  return buildMetricsResult(
    accumulatedText,
    reasoningText,
    toolCalls,
    finishReason,
    usage,
    undefined,
  );
};
