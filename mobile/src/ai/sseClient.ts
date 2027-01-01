import type { AIProviderPreset } from '@/shared/desktopCore';

export const DEFAULT_AGENT_STEP_MAX_TOKENS = 4096;
export const THINKING_AGENT_STEP_MAX_TOKENS = 8192;

export interface AgentToolJsonSchema {
  type: 'object';
  properties?: Record<string, unknown>;
  required?: string[];
  additionalProperties?: boolean;
}

export interface AgentToolDefinition {
  name: string;
  description: string;
  parameters: AgentToolJsonSchema;
}

export interface AgentWireToolCall {
  id: string;
  name: string;
  argumentsRaw: string;
  argumentsParsed?: Record<string, unknown>;
  parseError?: string;
}

export type AgentChatMessage =
  | { role: 'system'; content: string }
  | { role: 'user'; content: string }
  | {
      role: 'assistant';
      content: string;
      reasoningContent?: string;
      toolCalls?: AgentWireToolCall[];
    }
  | {
      role: 'tool';
      toolCallId: string;
      toolName: string;
      content: string;
    };

export interface ToolWireNameCodec {
  encodeDots: boolean;
  toWireName: (canonicalName: string) => string;
  toCanonicalName: (rawName: string) => string;
}

export interface ProviderStepError {
  code:
    | 'missing-api-key'
    | 'missing-base-url'
    | 'missing-model'
    | 'unauthorized'
    | 'forbidden'
    | 'not-found'
    | 'rate-limit'
    | 'bad-request'
    | 'server-error'
    | 'timeout'
    | 'network'
    | 'cancelled'
    | 'bad-response';
  statusCode?: number;
  retryable: boolean;
  message: string;
}

export interface ProviderStepRequest {
  providerPreset: AIProviderPreset;
  baseUrl?: string;
  apiKey: string;
  model: string;
  messages: AgentChatMessage[];
  tools?: readonly AgentToolDefinition[];
  toolChoice?: 'auto' | 'none' | 'required';
  maxTokens?: number;
  thinkingActive?: boolean;
  encodeDotToolNames?: boolean;
  stream?: boolean;
  stepIndex?: number;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
  onTextDelta?: (chunk: string) => void;
  onReasoningDelta?: (chunk: string) => void;
}

export interface ProviderStepUsage {
  promptTokens: number;
  completionTokens: number;
  cachedInputTokens: number;
}

export interface ProviderStepResult {
  ok: boolean;
  text: string;
  reasoning: string;
  toolCalls: AgentWireToolCall[];
  finishReason: string;
  usage: ProviderStepUsage;
  error?: ProviderStepError;
}

const DEFAULT_BASE_URLS: Partial<Record<AIProviderPreset, string>> = {
  openai: 'https://api.openai.com/v1',
  deepseek: 'https://api.deepseek.com/v1',
  'dashscope-qwen': 'https://dashscope.aliyuncs.com/compatible-mode/v1',
  'gemini-openai': 'https://generativelanguage.googleapis.com/v1beta/openai',
  'moonshot-kimi': 'https://api.moonshot.cn/v1',
  siliconflow: 'https://api.siliconflow.cn/v1',
  zhipu: 'https://open.bigmodel.cn/api/paas/v4',
};

const THINKING_MODEL_PATTERN =
  /(?:deepseek|reasoner|r1|qwq|thinking|qwen3|glm[-_/. ]?(?:4\.[567]|5|z1)|kimi|gemini-2\.5|gemini-3|(?:^|[/_-])(?:o[134](?:$|[/_-])|gpt-5(?:$|[/_.-])))/;

/**
 * 依据 ISS-058 选择单步 max_tokens：普通模型 4096，思考/推理模型及显式思考态 8192。
 */
export const resolveDefaultAgentStepMaxTokens = (
  providerPreset: AIProviderPreset,
  model: string,
  thinkingActive = false,
): number => {
  if (thinkingActive) {
    return THINKING_AGENT_STEP_MAX_TOKENS;
  }
  const normalizedModel = model.trim().toLowerCase();
  if (providerPreset === 'deepseek' || THINKING_MODEL_PATTERN.test(normalizedModel)) {
    return THINKING_AGENT_STEP_MAX_TOKENS;
  }
  return DEFAULT_AGENT_STEP_MAX_TOKENS;
};

/**
 * 依据 ISS-059 将工具名点号编码为双下划线，兼容禁止点号的模型接口。
 */
export const encodeToolWireName = (canonicalName: string): string =>
  canonicalName.replace(/\./g, '__');

const stripProviderFunctionNameDecorators = (rawName: string): string => {
  let cleaned = rawName.trim();
  if (/^functions\./i.test(cleaned)) {
    cleaned = cleaned.slice('functions.'.length);
  }
  return cleaned.replace(/:\d+$/, '').trim();
};

/**
 * 构建工具外部传输名与内部标准名的双向编解码器（默认启用点号编码，含冲突检测）。
 */
export const buildToolWireNameCodec = (
  tools: readonly AgentToolDefinition[],
  encodeDots = true,
): ToolWireNameCodec => {
  const canonicalSet = new Set<string>();
  const wireToCanonical = new Map<string, string>();

  for (const tool of tools) {
    canonicalSet.add(tool.name);
    if (encodeDots) {
      const wireName = encodeToolWireName(tool.name);
      const existing = wireToCanonical.get(wireName);
      if (existing && existing !== tool.name) {
        throw new Error(
          `Tool wire name collision: "${existing}" and "${tool.name}" both encode to "${wireName}"`,
        );
      }
      wireToCanonical.set(wireName, tool.name);
    }
  }

  return {
    encodeDots,
    toWireName: (canonicalName: string): string =>
      encodeDots ? encodeToolWireName(canonicalName) : canonicalName,
    toCanonicalName: (rawName: string): string => {
      const stripped = stripProviderFunctionNameDecorators(rawName);
      if (!stripped) {
        return '';
      }
      const mapped = wireToCanonical.get(stripped);
      if (mapped) {
        return mapped;
      }
      if (canonicalSet.has(stripped)) {
        return stripped;
      }
      if (encodeDots && stripped.includes('__')) {
        return stripped.replace(/__/g, '.');
      }
      return stripped;
    },
  };
};

interface TextRange {
  start: number;
  end: number;
}

const mergeRanges = (ranges: TextRange[]): TextRange[] => {
  if (ranges.length <= 1) {
    return ranges;
  }
  const sorted = [...ranges].sort((a, b) => a.start - b.start || a.end - b.end);
  const merged: TextRange[] = [sorted[0]];
  for (let i = 1; i < sorted.length; i += 1) {
    const current = sorted[i];
    const last = merged[merged.length - 1];
    if (current.start <= last.end) {
      if (current.end > last.end) {
        last.end = current.end;
      }
    } else {
      merged.push({ ...current });
    }
  }
  return merged;
};

const stripRanges = (text: string, ranges: readonly TextRange[]): string => {
  if (ranges.length === 0) {
    return text;
  }
  let out = '';
  let cursor = 0;
  for (const range of ranges) {
    out += text.slice(cursor, range.start);
    cursor = range.end;
  }
  out += text.slice(cursor);
  return out;
};

const findLinearPairedTagRanges = (
  text: string,
  openPrefix: RegExp,
  closeRegex: RegExp,
  requireClosingGt: boolean,
): TextRange[] => {
  const ranges: TextRange[] = [];
  let cursor = 0;
  while (cursor < text.length) {
    openPrefix.lastIndex = cursor;
    const openMatch = openPrefix.exec(text);
    if (!openMatch) {
      break;
    }
    const openEnd = requireClosingGt
      ? (() => {
          const gt = text.indexOf('>', openMatch.index + openMatch[0].length);
          return gt === -1 ? -1 : gt + 1;
        })()
      : openMatch.index + openMatch[0].length;
    if (openEnd === -1) {
      // 未闭合的内部标签从起始处截断，防止原始协议文本漏给用户。
      ranges.push({ start: openMatch.index, end: text.length });
      break;
    }
    closeRegex.lastIndex = openEnd;
    const closeMatch = closeRegex.exec(text);
    if (!closeMatch) {
      ranges.push({ start: openMatch.index, end: text.length });
      break;
    }
    const closeEnd = closeMatch.index + closeMatch[0].length;
    ranges.push({ start: openMatch.index, end: closeEnd });
    cursor = closeEnd;
  }
  return ranges;
};

/**
 * 线性时间剥离 XML `<tool_call>`、`<think>`、`<ds_safety>`、DSML、Kimi 与裸 `<invoke>` 内部标记，
 * 避免正则回溯退化并确保原始协议标记绝不展示给用户。
 */
export const stripInternalToolMarkup = (rawText: string): string => {
  if (!rawText) {
    return '';
  }

  const ranges: TextRange[] = [
    ...findLinearPairedTagRanges(rawText, /<tool_call\b/gi, /<\/tool_call\s*>/gi, true),
    ...findLinearPairedTagRanges(rawText, /<think(?=\s|>)/gi, /<\/think\s*>/gi, true),
    ...findLinearPairedTagRanges(rawText, /<ds_safety(?=\s|>)/gi, /<\/ds_safety\s*>/gi, true),
    ...findLinearPairedTagRanges(
      rawText,
      /<[｜|]{1,4}DSML[｜|]{1,4}\s*(?:(?:function|tool)_)?calls?\b/gi,
      /<\/[｜|]{1,4}DSML[｜|]{1,4}\s*(?:(?:function|tool)_)?calls?\s*>/gi,
      true,
    ),
    ...findLinearPairedTagRanges(
      rawText,
      /<[｜|]{1,4}DSML[｜|]{1,4}\s*invoke\b/gi,
      /<\/[｜|]{1,4}DSML[｜|]{1,4}\s*invoke\s*>/gi,
      true,
    ),
    ...findLinearPairedTagRanges(
      rawText,
      /<[｜|]{1,4}tool_calls?_section_begin[｜|]{1,4}>/gi,
      /<[｜|]{1,4}tool_calls?_section_end[｜|]{1,4}>/gi,
      false,
    ),
    ...findLinearPairedTagRanges(
      rawText,
      /<[｜|]{1,4}tool_call_begin[｜|]{1,4}>/gi,
      /<[｜|]{1,4}tool_call_end[｜|]{1,4}>/gi,
      false,
    ),
    ...findLinearPairedTagRanges(
      rawText,
      /<(?:antml:)?function_calls\b/gi,
      /<\/(?:antml:)?function_calls\s*>/gi,
      true,
    ),
    ...findLinearPairedTagRanges(
      rawText,
      /<(?:antml:)?invoke\b[^>]*\bname\s*=\s*(?:"[^"]+"|'[^']+')/gi,
      /<\/(?:antml:)?invoke\s*>/gi,
      true,
    ),
  ];

  const stripped = stripRanges(rawText, mergeRanges(ranges))
    .replace(/<\/?(?:tool_call|think|ds_safety|(?:antml:)?function_calls|(?:antml:)?invoke|(?:antml:)?parameter)\b[^>]*>/gi, '')
    .replace(/<\/?[｜|]{1,4}DSML[｜|]{1,4}[^>]*>/gi, '')
    .replace(/<[｜|]{1,4}tool_call(?:s?_section|_argument)?_(?:begin|end)[｜|]{1,4}>/gi, '')
    .replace(/<(?:\/?(?:tool_call|think|ds_safety|(?:antml:)?function_calls|(?:antml:)?invoke|(?:antml:)?parameter)(?:\s[^>]*)?|[｜|]{1,4}(?:DSML|tool_call)[^>]*)$/i, '')
    .replace(/\r\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return stripped;
};

const isPlainRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const parseJsonObjectSafe = (
  raw: string,
): { parsed?: Record<string, unknown>; error?: string } => {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { parsed: {} };
  }
  try {
    const value: unknown = JSON.parse(trimmed);
    if (isPlainRecord(value)) {
      return { parsed: value };
    }
    return { error: '工具参数必须是 JSON 对象' };
  } catch (err) {
    return {
      error: err instanceof Error ? err.message : '工具参数 JSON 解析失败',
    };
  }
};

/**
 * 从模型输出文本中线性提取 XML `<tool_call>{...}</tool_call>` 调用，用于不支持原生 tools 的回退通道。
 */
export const parseXmlFallbackToolCalls = (
  rawText: string,
  codec: ToolWireNameCodec,
  stepIndex = 0,
): AgentWireToolCall[] => {
  if (!rawText) {
    return [];
  }
  const calls: AgentWireToolCall[] = [];
  const openRegex = /<tool_call\b/gi;
  const closeRegex = /<\/tool_call\s*>/gi;
  let cursor = 0;
  let count = 0;

  while (cursor < rawText.length) {
    openRegex.lastIndex = cursor;
    const openMatch = openRegex.exec(rawText);
    if (!openMatch) {
      break;
    }
    const gt = rawText.indexOf('>', openMatch.index + openMatch[0].length);
    if (gt === -1) {
      break;
    }
    closeRegex.lastIndex = gt + 1;
    const closeMatch = closeRegex.exec(rawText);
    if (!closeMatch) {
      break;
    }
    const inner = rawText.slice(gt + 1, closeMatch.index).trim();
    cursor = closeMatch.index + closeMatch[0].length;
    count += 1;

    const id = `xml_tc_${stepIndex}_${count}`;
    const cleaned = inner
      .replace(/^```(?:json|xml)?\s*/i, '')
      .replace(/\s*```$/, '')
      .trim();

    const parsedBlock = parseJsonObjectSafe(cleaned);
    if (parsedBlock.error || !parsedBlock.parsed) {
      calls.push({
        id,
        name: '',
        argumentsRaw: cleaned,
        parseError: parsedBlock.error ?? '工具调用 JSON 无效',
      });
      continue;
    }

    const rawName = typeof parsedBlock.parsed.name === 'string' ? parsedBlock.parsed.name : '';
    const canonicalName = codec.toCanonicalName(rawName);
    const rawArgs = parsedBlock.parsed.arguments;
    if (isPlainRecord(rawArgs)) {
      calls.push({
        id,
        name: canonicalName,
        argumentsRaw: JSON.stringify(rawArgs),
        argumentsParsed: rawArgs,
      });
    } else if (typeof rawArgs === 'string') {
      const nested = parseJsonObjectSafe(rawArgs);
      calls.push({
        id,
        name: canonicalName,
        argumentsRaw: rawArgs,
        ...(nested.parsed ? { argumentsParsed: nested.parsed } : { parseError: nested.error }),
      });
    } else if (rawArgs === undefined || rawArgs === null) {
      calls.push({
        id,
        name: canonicalName,
        argumentsRaw: '{}',
        argumentsParsed: {},
      });
    } else {
      calls.push({
        id,
        name: canonicalName,
        argumentsRaw: JSON.stringify(rawArgs),
        parseError: 'arguments 必须是 JSON 对象',
      });
    }
  }

  return calls;
};

/**
 * 将 HTTP 状态码或运行时异常分类为用户可理解的结构化错误。
 */
export const classifyProviderHttpError = (
  statusCode: number,
  bodyText = '',
): ProviderStepError => {
  const detail = bodyText.trim().slice(0, 180);
  if (statusCode === 401) {
    return {
      code: 'unauthorized',
      statusCode,
      retryable: false,
      message: 'API 密钥无效或已过期，请检查安全密钥设置。',
    };
  }
  if (statusCode === 403) {
    return {
      code: 'forbidden',
      statusCode,
      retryable: false,
      message: '当前账号无权访问该模型接口或额度受限。',
    };
  }
  if (statusCode === 404) {
    return {
      code: 'not-found',
      statusCode,
      retryable: false,
      message: '接口地址或模型名称不存在，请核对配置。',
    };
  }
  if (statusCode === 429) {
    return {
      code: 'rate-limit',
      statusCode,
      retryable: true,
      message: '请求过于频繁或触发限流，请稍后再试。',
    };
  }
  if (statusCode >= 500) {
    return {
      code: 'server-error',
      statusCode,
      retryable: true,
      message: `模型服务暂时异常（HTTP ${statusCode}），可稍后重试。`,
    };
  }
  return {
    code: 'bad-request',
    statusCode,
    retryable: false,
    message: detail
      ? `模型请求被拒绝（HTTP ${statusCode}）：${detail}`
      : `模型请求参数不被接口接受（HTTP ${statusCode}）。`,
  };
};

export const classifyTransportError = (error: unknown, aborted: boolean): ProviderStepError => {
  if (aborted) {
    return {
      code: 'cancelled',
      retryable: false,
      message: '本次对话请求已取消。',
    };
  }
  if (error instanceof Error) {
    const name = error.name.toLowerCase();
    const message = error.message.toLowerCase();
    if (name === 'aborterror' || message.includes('abort')) {
      return {
        code: 'cancelled',
        retryable: false,
        message: '本次对话请求已取消。',
      };
    }
    if (name === 'timeouterror' || message.includes('timeout')) {
      return {
        code: 'timeout',
        retryable: true,
        message: '模型响应超时，请检查网络或稍后重试。',
      };
    }
    return {
      code: 'network',
      retryable: true,
      message: `网络连接失败：${error.message}`,
    };
  }
  return {
    code: 'network',
    retryable: true,
    message: '网络连接失败，请稍后重试。',
  };
};

const resolveCompletionsUrl = (providerPreset: AIProviderPreset, baseUrl?: string): string | null => {
  const rawBase = (baseUrl?.trim() || DEFAULT_BASE_URLS[providerPreset] || '').replace(/\/+$/, '');
  if (!rawBase) {
    return null;
  }
  if (/\/chat\/completions$/i.test(rawBase)) {
    return rawBase;
  }
  return `${rawBase}/chat/completions`;
};

const buildWireMessages = (
  messages: readonly AgentChatMessage[],
  codec: ToolWireNameCodec,
): Array<Record<string, unknown>> =>
  messages.map((message) => {
    if (message.role === 'tool') {
      return {
        role: 'tool',
        tool_call_id: message.toolCallId,
        name: codec.toWireName(message.toolName),
        content: message.content,
      };
    }
    if (message.role === 'assistant') {
      const entry: Record<string, unknown> = {
        role: 'assistant',
        content: message.content || null,
      };
      if (message.reasoningContent) {
        entry.reasoning_content = message.reasoningContent;
      }
      if (message.toolCalls && message.toolCalls.length > 0) {
        entry.tool_calls = message.toolCalls.map((call) => ({
          id: call.id,
          type: 'function',
          function: {
            name: codec.toWireName(call.name),
            arguments: call.argumentsRaw,
          },
        }));
      }
      return entry;
    }
    return {
      role: message.role,
      content: message.content,
    };
  });

const readNumberField = (obj: Record<string, unknown>, key: string): number => {
  const value = obj[key];
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0;
};

export interface AccumulatingToolCall {
  id: string;
  name: string;
  argumentsRaw: string;
}

export interface SseParseState {
  text: string;
  reasoning: string;
  finishReason: string;
  usage: ProviderStepUsage;
  toolCalls: Map<number, AccumulatingToolCall>;
  lastToolCallIndex: number | null;
  nextFallbackToolCallIndex: number;
  suppressTextDelta: boolean;
  activeHiddenCloseRegex: RegExp | null;
  pendingDeltaTail: string;
  streamError: { message: string; statusCode?: number } | null;
  sawChoiceChunk: boolean;
}

export interface SseDecodedStepResult extends Omit<ProviderStepResult, 'ok' | 'error'> {
  streamError: { message: string; statusCode?: number } | null;
  sawChoiceChunk: boolean;
}

const createInitialSseParseState = (): SseParseState => ({
  text: '',
  reasoning: '',
  finishReason: 'stop',
  usage: { promptTokens: 0, completionTokens: 0, cachedInputTokens: 0 },
  toolCalls: new Map<number, AccumulatingToolCall>(),
  lastToolCallIndex: null,
  nextFallbackToolCallIndex: 0,
  suppressTextDelta: false,
  activeHiddenCloseRegex: null,
  pendingDeltaTail: '',
  streamError: null,
  sawChoiceChunk: false,
});

const INTERNAL_MARKUP_STREAM_PREFIXES: readonly string[] = [
  '<think',
  '<tool_call',
  '<ds_safety',
  '<|dsml',
  '<|tool_call',
  '<function_calls',
  '<antml:',
  '<invoke',
  '</think',
  '</ds_safety',
  '</tool_call',
];

const PERMANENT_MARKUP_STREAM_REGEX =
  /<(?:tool_call(?=\s|>)|function_calls(?=\s|>)|antml:|invoke(?=\s|>)|[｜|]+(?:dsml|tool_call))/i;

const THINK_OPEN_STREAM_REGEX = /<think(?=\s|>)/i;
const THINK_CLOSE_STREAM_REGEX = /<\/think\s*>/i;
const DS_SAFETY_OPEN_STREAM_REGEX = /<ds_safety(?=\s|>)/i;
const DS_SAFETY_CLOSE_STREAM_REGEX = /<\/ds_safety\s*>/i;
const STRAY_HIDDEN_CLOSE_STREAM_REGEX = /<\/(?:think|ds_safety|tool_call)\s*>/i;

const normalizeStreamMarkupTail = (rawTailLower: string): string =>
  rawTailLower.replace(/｜/g, '|').replace(/^<\|+/, '<|');

const couldBeHiddenClosePrefix = (rawTailLower: string, closeRegex: RegExp): boolean => {
  const tagName = closeRegex === DS_SAFETY_CLOSE_STREAM_REGEX ? '</ds_safety' : '</think';
  if (tagName.startsWith(rawTailLower)) {
    return true;
  }
  return closeRegex === DS_SAFETY_CLOSE_STREAM_REGEX
    ? /^<\/ds_safety\s*$/i.test(rawTailLower)
    : /^<\/think\s*$/i.test(rawTailLower);
};

const couldBeOpeningMarkupPrefix = (rawTail: string): boolean => {
  const lower = rawTail.toLowerCase();
  if (/^<(?:think|ds_safety)(?:\s[^>]*|$)$/i.test(lower)) {
    return true;
  }
  if (/^<\/(?:think|ds_safety|tool_call)\s*$/i.test(lower)) {
    return true;
  }
  const normalized = normalizeStreamMarkupTail(lower);
  return INTERNAL_MARKUP_STREAM_PREFIXES.some((prefix) => prefix.startsWith(normalized));
};

const emitFilteredTextDelta = (
  chunk: string,
  state: SseParseState,
  onTextDelta?: (chunk: string) => void,
  flushAll = false,
): void => {
  if (!onTextDelta || state.suppressTextDelta) {
    return;
  }
  let remaining = state.pendingDeltaTail + chunk;
  state.pendingDeltaTail = '';
  if (!remaining) {
    return;
  }

  while (remaining.length > 0) {
    if (state.activeHiddenCloseRegex !== null) {
      const closeMatch = state.activeHiddenCloseRegex.exec(remaining);
      if (closeMatch) {
        state.activeHiddenCloseRegex = null;
        remaining = remaining.slice(closeMatch.index + closeMatch[0].length);
        continue;
      }
      if (!flushAll) {
        const lastLt = remaining.lastIndexOf('<');
        if (lastLt >= 0) {
          const tailLower = remaining.slice(lastLt).toLowerCase();
          if (couldBeHiddenClosePrefix(tailLower, state.activeHiddenCloseRegex)) {
            state.pendingDeltaTail = remaining.slice(lastLt);
          }
        }
      }
      return;
    }

    const permMatch = PERMANENT_MARKUP_STREAM_REGEX.exec(remaining);
    const thinkMatch = THINK_OPEN_STREAM_REGEX.exec(remaining);
    const dsSafetyMatch = DS_SAFETY_OPEN_STREAM_REGEX.exec(remaining);
    const strayCloseMatch = STRAY_HIDDEN_CLOSE_STREAM_REGEX.exec(remaining);

    type StreamTokenCandidate = {
      kind: 'perm' | 'think' | 'ds_safety' | 'stray_close';
      match: RegExpExecArray;
    };
    const candidates: StreamTokenCandidate[] = [];
    if (permMatch) candidates.push({ kind: 'perm', match: permMatch });
    if (thinkMatch) candidates.push({ kind: 'think', match: thinkMatch });
    if (dsSafetyMatch) candidates.push({ kind: 'ds_safety', match: dsSafetyMatch });
    if (strayCloseMatch) candidates.push({ kind: 'stray_close', match: strayCloseMatch });
    candidates.sort((a, b) => a.match.index - b.match.index);
    const earliest = candidates[0];

    if (earliest) {
      if (earliest.match.index > 0) {
        onTextDelta(remaining.slice(0, earliest.match.index));
      }
      if (earliest.kind === 'perm') {
        state.suppressTextDelta = true;
        return;
      }
      if (earliest.kind === 'stray_close') {
        remaining = remaining.slice(earliest.match.index + earliest.match[0].length);
        continue;
      }
      const gt = remaining.indexOf('>', earliest.match.index + earliest.match[0].length);
      if (gt === -1) {
        if (!flushAll) {
          state.pendingDeltaTail = remaining.slice(earliest.match.index);
        }
        return;
      }
      state.activeHiddenCloseRegex =
        earliest.kind === 'ds_safety' ? DS_SAFETY_CLOSE_STREAM_REGEX : THINK_CLOSE_STREAM_REGEX;
      remaining = remaining.slice(gt + 1);
      continue;
    }

    const lastLt = remaining.lastIndexOf('<');
    if (lastLt >= 0) {
      const tail = remaining.slice(lastLt);
      if (couldBeOpeningMarkupPrefix(tail)) {
        if (lastLt > 0) {
          onTextDelta(remaining.slice(0, lastLt));
        }
        if (!flushAll) {
          state.pendingDeltaTail = tail;
        }
        return;
      }
    }

    onTextDelta(remaining);
    return;
  }
};

/**
 * 纯 TypeScript 有状态 UTF-8 流式字节解码器（Hermes 无 TextDecoder 环境下的安全回退）。
 */
export const createUtf8StreamDecoder = (): {
  decode: (bytes?: Uint8Array, stream?: boolean) => string;
} => {
  let pending: number[] = [];

  const emitCodePoint = (cp: number): string => {
    if (cp <= 0xffff) {
      return String.fromCharCode(cp);
    }
    const adjusted = cp - 0x10000;
    return String.fromCharCode(0xd800 + (adjusted >> 10), 0xdc00 + (adjusted & 0x3ff));
  };

  return {
    decode(bytes?: Uint8Array, stream = false): string {
      const buf = bytes && bytes.length > 0 ? [...pending, ...bytes] : [...pending];
      pending = [];
      let out = '';
      let i = 0;

      while (i < buf.length) {
        const b0 = buf[i];
        if (b0 < 0x80) {
          out += String.fromCharCode(b0);
          i += 1;
          continue;
        }
        let needed = 0;
        let minCp = 0;
        let cp = 0;
        if (b0 >= 0xc2 && b0 <= 0xdf) {
          needed = 2;
          minCp = 0x80;
          cp = b0 & 0x1f;
        } else if (b0 >= 0xe0 && b0 <= 0xef) {
          needed = 3;
          minCp = 0x800;
          cp = b0 & 0x0f;
        } else if (b0 >= 0xf0 && b0 <= 0xf4) {
          needed = 4;
          minCp = 0x10000;
          cp = b0 & 0x07;
        } else {
          out += '\ufffd';
          i += 1;
          continue;
        }

        if (i + needed > buf.length) {
          if (stream) {
            pending = buf.slice(i);
            break;
          }
          out += '\ufffd';
          i += 1;
          while (i < buf.length && (buf[i] & 0xc0) === 0x80) {
            i += 1;
          }
          continue;
        }

        let valid = true;
        for (let k = 1; k < needed; k += 1) {
          const bk = buf[i + k];
          if ((bk & 0xc0) !== 0x80) {
            valid = false;
            break;
          }
          cp = (cp << 6) | (bk & 0x3f);
        }

        if (!valid || cp < minCp || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) {
          out += '\ufffd';
          i += 1;
          continue;
        }

        out += emitCodePoint(cp);
        i += needed;
      }

      return out;
    },
  };
};

const finalizeAccumulatedToolCalls = (
  entries: Map<number, AccumulatingToolCall>,
  codec: ToolWireNameCodec,
): AgentWireToolCall[] => {
  const sortedKeys = [...entries.keys()].sort((a, b) => a - b);
  return sortedKeys.map((key, idx) => {
    const entry = entries.get(key)!;
    const id = entry.id.trim() || `tc_wire_${idx + 1}`;
    const canonicalName = codec.toCanonicalName(entry.name);
    const parsed = parseJsonObjectSafe(entry.argumentsRaw);
    return {
      id,
      name: canonicalName,
      argumentsRaw: entry.argumentsRaw,
      ...(parsed.parsed !== undefined ? { argumentsParsed: parsed.parsed } : {}),
      ...(parsed.error ? { parseError: parsed.error } : {}),
    };
  });
};

const extractStreamError = (
  rawError: unknown,
): { message: string; statusCode?: number } | null => {
  if (typeof rawError === 'string' && rawError.trim()) {
    return { message: rawError.trim() };
  }
  if (isPlainRecord(rawError)) {
    const msg =
      typeof rawError.message === 'string' && rawError.message.trim()
        ? rawError.message.trim()
        : typeof rawError.error === 'string' && rawError.error.trim()
          ? rawError.error.trim()
          : typeof rawError.code === 'string' && rawError.code.trim()
            ? rawError.code.trim()
            : '模型流式响应返回了错误';
    const rawStatus =
      typeof rawError.status === 'number' && Number.isFinite(rawError.status)
        ? rawError.status
        : typeof rawError.status_code === 'number' && Number.isFinite(rawError.status_code)
          ? rawError.status_code
          : typeof rawError.code === 'number' && Number.isFinite(rawError.code)
            ? rawError.code
            : typeof rawError.code === 'string' && /^\d{3}$/.test(rawError.code.trim())
              ? Number(rawError.code.trim())
              : typeof rawError.status === 'string' && /^\d{3}$/.test(rawError.status.trim())
                ? Number(rawError.status.trim())
                : undefined;
    const statusCode =
      rawStatus !== undefined && rawStatus >= 100 && rawStatus <= 599
        ? Math.floor(rawStatus)
        : undefined;
    return statusCode !== undefined ? { message: msg, statusCode } : { message: msg };
  }
  return null;
};

const parseSsePayloadChunk = (
  dataLine: string,
  state: SseParseState,
  onTextDelta?: (chunk: string) => void,
  onReasoningDelta?: (chunk: string) => void,
): void => {
  let json: unknown;
  try {
    json = JSON.parse(dataLine);
  } catch {
    return;
  }
  if (!isPlainRecord(json)) {
    return;
  }

  if (json.error !== undefined && json.error !== null) {
    const parsedErr = extractStreamError(json.error);
    if (parsedErr) {
      state.streamError = parsedErr;
      return;
    }
  }

  if (isPlainRecord(json.usage)) {
    state.usage.promptTokens = readNumberField(json.usage, 'prompt_tokens');
    state.usage.completionTokens = readNumberField(json.usage, 'completion_tokens');
    if (isPlainRecord(json.usage.prompt_tokens_details)) {
      state.usage.cachedInputTokens = readNumberField(
        json.usage.prompt_tokens_details,
        'cached_tokens',
      );
    }
  }

  const choices = Array.isArray(json.choices) ? json.choices : [];
  const firstChoice = choices[0];
  if (!isPlainRecord(firstChoice)) {
    return;
  }
  state.sawChoiceChunk = true;

  if (typeof firstChoice.finish_reason === 'string' && firstChoice.finish_reason.length > 0) {
    state.finishReason = firstChoice.finish_reason;
  }

  const delta = isPlainRecord(firstChoice.delta) ? firstChoice.delta : null;
  if (!delta) {
    return;
  }

  if (typeof delta.reasoning_content === 'string' && delta.reasoning_content.length > 0) {
    state.reasoning += delta.reasoning_content;
    onReasoningDelta?.(delta.reasoning_content);
  } else if (typeof delta.reasoning === 'string' && delta.reasoning.length > 0) {
    state.reasoning += delta.reasoning;
    onReasoningDelta?.(delta.reasoning);
  }

  if (typeof delta.content === 'string' && delta.content.length > 0) {
    state.text += delta.content;
    emitFilteredTextDelta(delta.content, state, onTextDelta, false);
  }

  if (Array.isArray(delta.tool_calls)) {
    for (const rawTc of delta.tool_calls) {
      if (!isPlainRecord(rawTc)) continue;
      const incomingId = typeof rawTc.id === 'string' ? rawTc.id.trim() : '';
      let index: number;
      if (typeof rawTc.index === 'number' && Number.isInteger(rawTc.index) && rawTc.index >= 0) {
        index = rawTc.index;
      } else if (incomingId) {
        let matchedIndex: number | null = null;
        for (const [existingIndex, existingEntry] of state.toolCalls.entries()) {
          if (existingEntry.id === incomingId) {
            matchedIndex = existingIndex;
            break;
          }
        }
        if (matchedIndex !== null) {
          index = matchedIndex;
        } else {
          index = state.nextFallbackToolCallIndex;
          state.nextFallbackToolCallIndex += 1;
        }
      } else {
        index = state.lastToolCallIndex ?? 0;
      }
      state.lastToolCallIndex = index;
      state.nextFallbackToolCallIndex = Math.max(state.nextFallbackToolCallIndex, index + 1);
      const current = state.toolCalls.get(index) ?? { id: '', name: '', argumentsRaw: '' };
      if (incomingId) {
        current.id = incomingId;
      }
      if (isPlainRecord(rawTc.function)) {
        if (typeof rawTc.function.name === 'string' && rawTc.function.name.length > 0) {
          current.name += rawTc.function.name;
        }
        if (typeof rawTc.function.arguments === 'string' && rawTc.function.arguments.length > 0) {
          current.argumentsRaw += rawTc.function.arguments;
        }
      }
      state.toolCalls.set(index, current);
    }
  }
};

const createSseLineProcessor = (
  state: SseParseState,
  callbacks?: {
    onTextDelta?: (chunk: string) => void;
    onReasoningDelta?: (chunk: string) => void;
  },
): { push: (chunk: string) => void; finish: () => void } => {
  let bomHandled = false;
  let trailingCr = false;
  let buffer = '';
  let dataLines: string[] = [];
  let currentEventName = '';

  const flushEvent = (): void => {
    const eventName = currentEventName;
    currentEventName = '';
    if (dataLines.length === 0) return;
    const payload = dataLines.join('\n').trim();
    dataLines = [];
    if (!payload || payload === '[DONE]') return;
    if (eventName === 'error') {
      try {
        const parsed: unknown = JSON.parse(payload);
        const extracted = isPlainRecord(parsed) && parsed.error !== undefined
          ? extractStreamError(parsed.error)
          : extractStreamError(parsed);
        state.streamError = extracted ?? { message: payload.slice(0, 300) };
      } catch {
        state.streamError = { message: payload.slice(0, 300) };
      }
      return;
    }
    parseSsePayloadChunk(payload, state, callbacks?.onTextDelta, callbacks?.onReasoningDelta);
  };

  const processLine = (line: string): void => {
    if (line === '') {
      flushEvent();
      return;
    }
    const trimmed = line.trim();
    if (trimmed.startsWith(':')) {
      return;
    }
    if (/^event:/i.test(trimmed)) {
      if (dataLines.length > 0) {
        flushEvent();
      }
      currentEventName = trimmed.slice(6).trim().toLowerCase();
      return;
    }
    if (/^(?:id|retry):/i.test(trimmed)) {
      return;
    }
    if (!trimmed.startsWith('data:')) {
      return;
    }
    const data = trimmed.slice(5).trim();
    if (data === '[DONE]') {
      flushEvent();
      return;
    }
    // 兼容部分网关省略空行、直接用单换行分隔 JSON 事件的情况；仅当累积内容已构成完整 JSON 时才自动 flush。
    if (dataLines.length > 0 && data.startsWith('{')) {
      const pending = dataLines.join('\n').trim();
      if (pending) {
        try {
          JSON.parse(pending);
          flushEvent();
        } catch {
          // 前序 data 行尚未构成完整 JSON，继续拼接多行 SSE data。
        }
      }
    }
    dataLines.push(data);
  };

  return {
    push(chunk: string): void {
      let text = chunk;
      if (!bomHandled) {
        text = text.replace(/^\uFEFF/, '');
        bomHandled = true;
      }
      if (text.length === 0) {
        return;
      }
      if (trailingCr) {
        if (text.startsWith('\n')) {
          text = text.slice(1);
        }
        trailingCr = false;
      }
      if (text.length === 0) {
        return;
      }
      if (text.endsWith('\r')) {
        trailingCr = true;
        buffer += `${text.slice(0, -1).replace(/\r\n?/g, '\n')}\n`;
      } else {
        buffer += text.replace(/\r\n?/g, '\n');
      }
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        processLine(line);
      }
    },
    finish(): void {
      if (buffer.length > 0) {
        processLine(buffer);
        buffer = '';
      }
      flushEvent();
      emitFilteredTextDelta('', state, callbacks?.onTextDelta, true);
    },
  };
};

/**
 * 解析完整 SSE 文本缓冲区（共享给无 ReadableStream 或误标 Content-Type 的回退响应）。
 */
export const parseSseTextBuffer = (
  rawText: string,
  codec: ToolWireNameCodec,
  callbacks?: {
    onTextDelta?: (chunk: string) => void;
    onReasoningDelta?: (chunk: string) => void;
  },
): SseDecodedStepResult => {
  const state = createInitialSseParseState();
  const processor = createSseLineProcessor(state, callbacks);
  processor.push(rawText);
  processor.finish();
  return {
    text: state.text,
    reasoning: state.reasoning,
    toolCalls: finalizeAccumulatedToolCalls(state.toolCalls, codec),
    finishReason: state.finishReason,
    usage: state.usage,
    streamError: state.streamError,
    sawChoiceChunk: state.sawChoiceChunk,
  };
};

/**
 * 纯 Fetch OpenAI 兼容 SSE 流式解析器（支持标准 JSON 回退、AbortSignal、点号工具名编解码与 ISS-058 token 预算）。
 */
export const decodeSseEventStream = async (
  body: ReadableStream<Uint8Array>,
  codec: ToolWireNameCodec,
  callbacks?: {
    onTextDelta?: (chunk: string) => void;
    onReasoningDelta?: (chunk: string) => void;
  },
): Promise<SseDecodedStepResult> => {
  const state = createInitialSseParseState();
  const processor = createSseLineProcessor(state, callbacks);
  const reader = body.getReader();
  const nativeDecoder = typeof TextDecoder !== 'undefined' ? new TextDecoder('utf-8') : null;
  const fallbackDecoder = nativeDecoder ? null : createUtf8StreamDecoder();

  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) {
        const tail = nativeDecoder
          ? nativeDecoder.decode()
          : fallbackDecoder!.decode(undefined, false);
        if (tail) {
          processor.push(tail);
        }
        processor.finish();
        break;
      }
      if (chunk.value) {
        const text = nativeDecoder
          ? nativeDecoder.decode(chunk.value, { stream: true })
          : fallbackDecoder!.decode(chunk.value, true);
        if (text) {
          processor.push(text);
        }
      }
    }
  } finally {
    reader.releaseLock();
  }

  return {
    text: state.text,
    reasoning: state.reasoning,
    toolCalls: finalizeAccumulatedToolCalls(state.toolCalls, codec),
    finishReason: state.finishReason,
    usage: state.usage,
    streamError: state.streamError,
    sawChoiceChunk: state.sawChoiceChunk,
  };
};

const parseNonStreamingCompletionJson = (
  rawText: string,
  codec: ToolWireNameCodec,
): Omit<ProviderStepResult, 'ok' | 'error'> => {
  const parsed: unknown = JSON.parse(rawText);
  if (!isPlainRecord(parsed)) {
    throw new Error('响应体不是合法 JSON 对象');
  }
  const usage: ProviderStepUsage = {
    promptTokens: isPlainRecord(parsed.usage) ? readNumberField(parsed.usage, 'prompt_tokens') : 0,
    completionTokens: isPlainRecord(parsed.usage)
      ? readNumberField(parsed.usage, 'completion_tokens')
      : 0,
    cachedInputTokens:
      isPlainRecord(parsed.usage) && isPlainRecord(parsed.usage.prompt_tokens_details)
        ? readNumberField(parsed.usage.prompt_tokens_details, 'cached_tokens')
        : 0,
  };
  const choices = Array.isArray(parsed.choices) ? parsed.choices : [];
  if (choices.length === 0) {
    if (isPlainRecord(parsed.error)) {
      const errMsg =
        typeof parsed.error.message === 'string' && parsed.error.message.trim()
          ? parsed.error.message.trim()
          : '模型服务返回了错误对象';
      throw new Error(errMsg);
    }
    if (typeof parsed.error === 'string' && parsed.error.trim()) {
      throw new Error(parsed.error.trim());
    }
    throw new Error('模型未返回任何候选回复（choices 为空）');
  }
  const firstChoice = isPlainRecord(choices[0]) ? choices[0] : {};
  const message = isPlainRecord(firstChoice.message) ? firstChoice.message : {};
  const text = typeof message.content === 'string' ? message.content : '';
  const reasoning =
    typeof message.reasoning_content === 'string'
      ? message.reasoning_content
      : typeof message.reasoning === 'string'
        ? message.reasoning
        : '';
  const finishReason = typeof firstChoice.finish_reason === 'string'
    ? firstChoice.finish_reason
    : 'stop';
  const toolCalls = new Map<number, AccumulatingToolCall>();
  if (Array.isArray(message.tool_calls)) {
    message.tool_calls.forEach((rawTc, idx) => {
      if (!isPlainRecord(rawTc)) return;
      const fn = isPlainRecord(rawTc.function) ? rawTc.function : {};
      toolCalls.set(idx, {
        id: typeof rawTc.id === 'string' ? rawTc.id : `tc_wire_${idx + 1}`,
        name: typeof fn.name === 'string' ? fn.name : '',
        argumentsRaw: typeof fn.arguments === 'string' ? fn.arguments : JSON.stringify(fn.arguments ?? {}),
      });
    });
  }

  return {
    text,
    reasoning,
    toolCalls: finalizeAccumulatedToolCalls(toolCalls, codec),
    finishReason,
    usage,
  };
};

const adaptSchemaNodeForGemini = (node: unknown): unknown => {
  if (Array.isArray(node)) {
    return node.map((item) => adaptSchemaNodeForGemini(item));
  }
  if (!isPlainRecord(node)) {
    return node;
  }
  const next: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(node)) {
    next[key] = adaptSchemaNodeForGemini(value);
  }
  if (Array.isArray(next.type)) {
    const hasNull = next.type.includes('null');
    const nonNullTypes = next.type.filter((item) => item !== 'null');
    if (hasNull) {
      next.nullable = true;
      if (nonNullTypes.length === 1) {
        next.type = nonNullTypes[0];
      } else if (nonNullTypes.length > 1) {
        next.type = nonNullTypes;
      } else {
        delete next.type;
      }
    }
  }
  return next;
};

/**
 * 递归适配不同服务商对工具参数 JSON Schema 的方言要求（Gemini OpenAI 兼容层不接受 type: [T, 'null']）。
 */
export const adaptToolSchemaForProvider = <T>(
  schema: T,
  providerPreset: AIProviderPreset,
): T => {
  if (providerPreset !== 'gemini-openai') {
    return schema;
  }
  return adaptSchemaNodeForGemini(schema) as T;
};

export const callOpenAiCompatibleStep = async (
  request: ProviderStepRequest,
): Promise<ProviderStepResult> => {
  const emptyUsage: ProviderStepUsage = { promptTokens: 0, completionTokens: 0, cachedInputTokens: 0 };
  if (!request.apiKey.trim()) {
    return {
      ok: false,
      text: '',
      reasoning: '',
      toolCalls: [],
      finishReason: 'error',
      usage: emptyUsage,
      error: {
        code: 'missing-api-key',
        retryable: false,
        message: '尚未配置 API 密钥，无法调用外部模型。',
      },
    };
  }
  const url = resolveCompletionsUrl(request.providerPreset, request.baseUrl);
  if (!url) {
    return {
      ok: false,
      text: '',
      reasoning: '',
      toolCalls: [],
      finishReason: 'error',
      usage: emptyUsage,
      error: {
        code: 'missing-base-url',
        retryable: false,
        message: '当前服务商缺少接口地址，请在设置中补全。',
      },
    };
  }
  if (!request.model.trim()) {
    return {
      ok: false,
      text: '',
      reasoning: '',
      toolCalls: [],
      finishReason: 'error',
      usage: emptyUsage,
      error: {
        code: 'missing-model',
        retryable: false,
        message: '尚未选择模型名称，请在设置中填写。',
      },
    };
  }

  const tools = request.tools ?? [];
  const encodeDots = request.encodeDotToolNames ?? true;
  const codec = buildToolWireNameCodec(tools, encodeDots);
  const maxTokens =
    request.maxTokens
    ?? resolveDefaultAgentStepMaxTokens(request.providerPreset, request.model, request.thinkingActive);
  const useStream = request.stream !== false;

  const body: Record<string, unknown> = {
    model: request.model.trim(),
    messages: buildWireMessages(request.messages, codec),
    max_tokens: maxTokens,
    stream: useStream,
  };
  if (tools.length > 0) {
    body.tools = tools.map((tool) => ({
      type: 'function',
      function: {
        name: codec.toWireName(tool.name),
        description: tool.description,
        parameters: adaptToolSchemaForProvider(tool.parameters, request.providerPreset),
      },
    }));
    if (request.toolChoice) {
      body.tool_choice = request.toolChoice;
    }
  }
  if (useStream) {
    body.stream_options = { include_usage: true };
  }

  const fetchFn = request.fetchImpl ?? globalThis.fetch;
  if (typeof fetchFn !== 'function') {
    return {
      ok: false,
      text: '',
      reasoning: '',
      toolCalls: [],
      finishReason: 'error',
      usage: emptyUsage,
      error: {
        code: 'network',
        retryable: false,
        message: '当前运行环境不支持网络请求。',
      },
    };
  }

  try {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${request.apiKey.trim()}`,
    };
    let response = await fetchFn(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: request.signal,
    });

    if (!response.ok) {
      let errorBody = await response.text().catch(() => '');
      const shouldRetryWithoutStreamOptions =
        (response.status === 400 || response.status === 422)
        && body.stream_options !== undefined
        && /stream_options|include_usage/i.test(errorBody);
      if (shouldRetryWithoutStreamOptions) {
        const retryBody = { ...body };
        delete retryBody.stream_options;
        response = await fetchFn(url, {
          method: 'POST',
          headers,
          body: JSON.stringify(retryBody),
          signal: request.signal,
        });
        if (!response.ok) {
          errorBody = await response.text().catch(() => '');
        }
      }
      if (!response.ok) {
        return {
          ok: false,
          text: '',
          reasoning: '',
          toolCalls: [],
          finishReason: 'error',
          usage: emptyUsage,
          error: classifyProviderHttpError(response.status, errorBody),
        };
      }
    }

    const contentType = response.headers.get('content-type') ?? '';
    const isEventStream = contentType.toLowerCase().includes('text/event-stream');
    const canStreamRead = typeof response.body?.getReader === 'function';
    let result: Omit<ProviderStepResult, 'ok' | 'error'>;
    let sseDecoded: SseDecodedStepResult | null = null;
    if (useStream && isEventStream && canStreamRead && response.body) {
      sseDecoded = await decodeSseEventStream(response.body, codec, {
        onTextDelta: request.onTextDelta,
        onReasoningDelta: request.onReasoningDelta,
      });
      result = sseDecoded;
    } else {
      const rawText = await response.text();
      const bomStripped = rawText.replace(/^\uFEFF/, '');
      if (isEventStream || (useStream && /(?:^|\n)\s*data:/m.test(bomStripped))) {
        sseDecoded = parseSseTextBuffer(rawText, codec, {
          onTextDelta: request.onTextDelta,
          onReasoningDelta: request.onReasoningDelta,
        });
        result = sseDecoded;
      } else {
        try {
          result = parseNonStreamingCompletionJson(bomStripped, codec);
        } catch (parseErr) {
          return {
            ok: false,
            text: '',
            reasoning: '',
            toolCalls: [],
            finishReason: 'error',
            usage: emptyUsage,
            error: {
              code: 'bad-response',
              retryable: false,
              message: `模型返回的响应格式无效：${parseErr instanceof Error ? parseErr.message : 'JSON 解析失败'}`,
            },
          };
        }
        if (result.reasoning) request.onReasoningDelta?.(result.reasoning);
        const safeDelta = stripInternalToolMarkup(result.text);
        if (safeDelta) request.onTextDelta?.(safeDelta);
      }
    }

    if (sseDecoded) {
      if (sseDecoded.streamError) {
        const streamErr = sseDecoded.streamError;
        const classified =
          typeof streamErr.statusCode === 'number' && streamErr.statusCode >= 400
            ? classifyProviderHttpError(streamErr.statusCode, streamErr.message)
            : {
                code: 'server-error' as const,
                retryable: true,
                message: streamErr.message,
              };
        return {
          ok: false,
          text: '',
          reasoning: '',
          toolCalls: [],
          finishReason: 'error',
          usage: sseDecoded.usage,
          error: classified,
        };
      }
      if (
        !sseDecoded.sawChoiceChunk
        && !sseDecoded.text
        && !sseDecoded.reasoning
        && sseDecoded.toolCalls.length === 0
      ) {
        return {
          ok: false,
          text: '',
          reasoning: '',
          toolCalls: [],
          finishReason: 'error',
          usage: sseDecoded.usage,
          error: {
            code: 'bad-response',
            retryable: false,
            message: '模型流式响应未返回任何有效候选回复（choices 为空）。',
          },
        };
      }
    }

    let finalToolCalls = result.toolCalls;
    let visibleText = result.text;
    if (finalToolCalls.length === 0 && /<tool_call\b/i.test(result.text)) {
      const salvaged = parseXmlFallbackToolCalls(result.text, codec, request.stepIndex ?? 0);
      if (salvaged.length > 0) {
        finalToolCalls = salvaged;
      }
    }
    visibleText = stripInternalToolMarkup(visibleText);

    return {
      ok: true,
      text: visibleText,
      reasoning: stripInternalToolMarkup(result.reasoning),
      toolCalls: finalToolCalls,
      finishReason: result.finishReason,
      usage: result.usage,
    };
  } catch (error) {
    return {
      ok: false,
      text: '',
      reasoning: '',
      toolCalls: [],
      finishReason: 'error',
      usage: emptyUsage,
      error: classifyTransportError(error, Boolean(request.signal?.aborted)),
    };
  }
};
