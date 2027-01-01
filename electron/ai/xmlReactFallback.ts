import type { AgentToolCall, AgentToolDefinition } from './agentToolTypes';
import {
  extractBalancedJsonAt,
  parseJsonObjectLenient,
  stripOuterMarkdownFence,
} from './jsonRecovery';

const TOOL_CALL_OPEN_TAG = '<tool_call';
const TOOL_CALL_OPEN_REGEX = /<tool_call(?:\s[^>]*)?>/i;
const TOOL_CALL_CLOSE_TAG = '</tool_call>';
const THINK_OPEN_TAG = '<think';
const THINK_OPEN_TAG_REGEX = /<think(?:\s[^>]*)?>/i;
const THINK_CLOSE_TAG = '</think>';
const THINK_CLOSE_TAG_REGEX = /<\/think\s*>/i;
const DS_SAFETY_OPEN_TAG = '<ds_safety';
const DS_SAFETY_OPEN_TAG_REGEX = /<ds_safety(?:\s[^>]*)?>/i;
const DS_SAFETY_CLOSE_TAG = '</ds_safety>';
const DS_SAFETY_CLOSE_TAG_REGEX = /<\/ds_safety\s*>/i;
const TOOL_CALL_OPEN_PREFIX_REGEX = /<tool_call\b/gi;
const TOOL_CALL_CLOSE_TAG_REGEX = /<\/tool_call>/gi;
const THINK_OPEN_PREFIX_REGEX = /<think(?=\s|>)/gi;
const THINK_CLOSE_TAG_GLOBAL_REGEX = /<\/think\s*>/gi;
const DS_SAFETY_OPEN_PREFIX_REGEX = /<ds_safety(?=\s|>)/gi;
const DS_SAFETY_CLOSE_TAG_GLOBAL_REGEX = /<\/ds_safety\s*>/gi;
const DSML_CALLS_OPEN_PREFIX_REGEX = /<[｜|]{1,4}DSML[｜|]{1,4}\s*(?:(?:function|tool)_)?calls?\b/gi;
const DSML_CALLS_CLOSE_GLOBAL_REGEX = /<\/[｜|]{1,4}DSML[｜|]{1,4}\s*(?:(?:function|tool)_)?calls?\s*>/gi;
const DSML_INVOKE_OPEN_PREFIX_REGEX = /<[｜|]{1,4}DSML[｜|]{1,4}\s*invoke\b/gi;
const DSML_INVOKE_CLOSE_GLOBAL_REGEX = /<\/[｜|]{1,4}DSML[｜|]{1,4}\s*invoke\s*>/gi;
const DSML_PARAMETER_OPEN_PREFIX_REGEX = /<[｜|]{1,4}DSML[｜|]{1,4}\s*parameter\b/gi;
const DSML_PARAMETER_CLOSE_TAG_REGEX = /<\/[｜|]{1,4}DSML[｜|]{1,4}\s*parameter\s*>/gi;
const DSML_PARAMETER_OPEN_SINGLE_REGEX = /<[｜|]{1,4}DSML[｜|]{1,4}\s*parameter\b[^>]*>/i;
const DSML_PARAMETER_CLOSE_SINGLE_REGEX = /<\/[｜|]{1,4}DSML[｜|]{1,4}\s*parameter\s*>/i;
const DSML_OPEN_TAG_REGEX = /<[｜|]{1,4}DSML[｜|]{1,4}\s*(?:(?:(?:function|tool)_)?calls?|invoke)\b/i;
const DSML_CALLS_CLOSE_TAG_REGEX = /<\/[｜|]{1,4}DSML[｜|]{1,4}\s*(?:(?:function|tool)_)?calls?\s*>/i;
const DSML_INVOKE_CLOSE_TAG_REGEX = /<\/[｜|]{1,4}DSML[｜|]{1,4}\s*invoke\s*>/i;
const DSML_STRAY_OPEN_PREFIX_REGEX = /<\/?[｜|]{1,4}DSML[｜|]{1,4}/gi;
const DSML_STRAY_CLOSE_TAG_REGEX = /<\/[｜|]{1,4}DSML[｜|]{1,4}[^>]*>/i;
const KIMI_SECTION_OPEN_GLOBAL_REGEX = /<[｜|]{1,4}tool_calls?_section_begin[｜|]{1,4}>/gi;
const KIMI_SECTION_CLOSE_GLOBAL_REGEX = /<[｜|]{1,4}tool_calls?_section_end[｜|]{1,4}>/gi;
const KIMI_CALL_OPEN_GLOBAL_REGEX = /<[｜|]{1,4}tool_call_begin[｜|]{1,4}>/gi;
const KIMI_ARG_BEGIN_STICKY_REGEX = /<[｜|]{1,4}tool_call_argument_begin[｜|]{1,4}>/iy;
const KIMI_CALL_END_GLOBAL_REGEX = /<[｜|]{1,4}tool_call_end[｜|]{1,4}>/gi;
const KIMI_SECTION_OPEN_REGEX = /<[｜|]{1,4}tool_calls?_section_begin[｜|]{1,4}>/i;
const KIMI_SECTION_CLOSE_REGEX = /<[｜|]{1,4}tool_calls?_section_end[｜|]{1,4}>/i;
const KIMI_CALL_OPEN_REGEX = /<[｜|]{1,4}tool_call_begin[｜|]{1,4}>/i;
const KIMI_CALL_CLOSE_REGEX = /<[｜|]{1,4}tool_call_end[｜|]{1,4}>/i;
const KIMI_STRAY_TAG_REGEX = /<[｜|]{1,4}tool_call(?:s?_section|_argument)?_(?:begin|end)[｜|]{1,4}>/gi;
const BARE_FUNCTION_CALLS_OPEN_PREFIX_REGEX = /<(?:antml:)?function_calls\b/gi;
const BARE_FUNCTION_CALLS_CLOSE_GLOBAL_REGEX = /<\/(?:antml:)?function_calls\s*>/gi;
const BARE_INVOKE_OPEN_PREFIX_REGEX = /<(?:antml:)?invoke\b/gi;
const BARE_INVOKE_NAME_ATTR_REGEX = /\bname\s*=\s*(?:"[^"]+"|'[^']+')/i;
const BARE_INVOKE_CLOSE_GLOBAL_REGEX = /<\/(?:antml:)?invoke\s*>/gi;
const BARE_PARAMETER_OPEN_PREFIX_REGEX = /<(?:antml:)?parameter\b/gi;
const BARE_PARAMETER_CLOSE_TAG_REGEX = /<\/(?:antml:)?parameter\s*>/gi;
const BARE_PARAMETER_OPEN_SINGLE_REGEX = /<(?:antml:)?parameter\b[^>]*>/i;
const BARE_PARAMETER_CLOSE_SINGLE_REGEX = /<\/(?:antml:)?parameter\s*>/i;
const BARE_FUNCTION_CALLS_OPEN_TAG_REGEX = /<(?:antml:)?function_calls\b[^>]*>/i;
const BARE_FUNCTION_CALLS_CLOSE_TAG_REGEX = /<\/(?:antml:)?function_calls\s*>/i;
const BARE_INVOKE_OPEN_SINGLE_REGEX = /<(?:antml:)?invoke\b[^>]*\bname\s*=\s*(?:"[^"]+"|'[^']+')[^>]*>/i;
const BARE_INVOKE_CLOSE_TAG_REGEX = /<\/(?:antml:)?invoke\s*>/i;
const BARE_TOOL_STRAY_CLOSE_TAG_REGEX = /<\/(?:(?:antml:)?function_calls|(?:antml:)?invoke|(?:antml:)?parameter|result)\s*>/gi;
const BARE_TOOL_STRAY_CLOSE_SINGLE_REGEX = /<\/(?:(?:antml:)?function_calls|(?:antml:)?invoke|(?:antml:)?parameter|result)\s*>/i;
const UNCLOSED_TOOL_MARKUP_PREFIX_REGEX = /(?:<tool_call\b|<think\b|<[｜|]{1,4}DSML[｜|]{1,4}|<[｜|]{1,4}tool_calls?_section_begin[｜|]{1,4}>|<[｜|]{1,4}tool_call_begin[｜|]{1,4}>|<(?:antml:)?function_calls\b|<(?:antml:)?invoke\b)/gi;
const INTERNAL_TOOL_OR_THINKING_MARKUP_REGEX = /(?:<tool_call\b|<\/?[｜|]{1,4}DSML[｜|]{1,4}|<[｜|]{1,4}tool_calls?_section_begin[｜|]{1,4}>|<[｜|]{1,4}tool_call_begin[｜|]{1,4}>|<(?:antml:)?function_calls\b|<(?:antml:)?invoke\b[^>]*\bname\s*=\s*(?:"[^"]+"|'[^']+')|<\/?think\b|<\/?ds_safety\b)/i;
const XML_JSON_OUTER_FENCE_LANGS = new Set(['', 'xml', 'json']);
const XML_DSML_OUTER_FENCE_LANGS = new Set(['', 'xml', 'dsml']);
const XML_JSON_KIMI_OUTER_FENCE_LANGS = new Set(['', 'xml', 'json', 'kimi']);

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export interface ParseXmlToolCallsOptions {
  /** 可选调用 ID 后缀（用于多轮/步骤隔离，避免不同轮次都从 1 编号撞车）。 */
  callIdSuffix?: string;
  /** 历史已占用调用 ID 集合：检测到冲突时自动避让为唯一 ID。 */
  existingCallIds?: ReadonlySet<string>;
  /** 为 true 时跳过全部 Markdown 围栏代码块（包括 ```xml/```json 演示块），适用于原生工具模式防误执行教学示例。 */
  skipAllCodeFences?: boolean;
}

const createToolCallIdAllocator = (options?: ParseXmlToolCallsOptions) => {
  const used = new Set<string>(options?.existingCallIds);
  const suffix = options?.callIdSuffix?.trim();
  return (prefix: string, seedIndex: number): string => {
    let counter = seedIndex;
    for (;;) {
      const base = suffix ? `${prefix}_${counter}_${suffix}` : `${prefix}_${counter}`;
      if (!used.has(base)) {
        used.add(base);
        return base;
      }
      counter += 1;
    }
  };
};

const parsePlaceholderToolArguments = (
  rawArgs: unknown,
  errorLabel: string,
): { argumentsParsed?: Record<string, unknown>; parseError?: string } => {
  if (rawArgs === undefined || rawArgs === null || rawArgs === '') {
    return { argumentsParsed: {} };
  }
  if (isPlainObject(rawArgs)) {
    return { argumentsParsed: rawArgs };
  }
  if (typeof rawArgs === 'string') {
    const trimmedArgs = rawArgs.trim();
    if (!trimmedArgs) {
      return { argumentsParsed: {} };
    }
    try {
      const nestedArgs = parseJsonObjectLenient(trimmedArgs);
      if (isPlainObject(nestedArgs)) {
        return { argumentsParsed: nestedArgs };
      }
      return { parseError: `Tool arguments must be a JSON object in ${errorLabel}` };
    } catch (error) {
      return {
        parseError: error instanceof Error
          ? error.message
          : `Invalid JSON arguments in ${errorLabel}`,
      };
    }
  }
  return { parseError: `Tool arguments must be a JSON object in ${errorLabel}` };
};

const parseSingleXmlToolCallBlock = (
  innerContent: string,
  id: string,
): AgentToolCall => {
  const cleanedInner = stripOuterMarkdownFence(innerContent);

  let parsedPayload: unknown;
  try {
    parsedPayload = parseJsonObjectLenient(cleanedInner);
  } catch (error) {
    const salvagedNameMatch = cleanedInner.match(/"name"\s*:\s*"([^"]+)"/);
    return {
      id,
      name: salvagedNameMatch?.[1]?.trim() ?? '',
      argumentsRaw: cleanedInner,
      parseError: error instanceof Error ? error.message : 'Invalid JSON in <tool_call>',
    };
  }

  if (!isPlainObject(parsedPayload)) {
    return {
      id,
      name: '',
      argumentsRaw: cleanedInner,
      parseError: '<tool_call> payload must be a JSON object',
    };
  }

  const name = typeof parsedPayload.name === 'string' ? parsedPayload.name.trim() : '';
  if (!name) {
    return {
      id,
      name: '',
      argumentsRaw: cleanedInner,
      parseError: 'Missing tool name in <tool_call> payload',
    };
  }

  const rawArgs = parsedPayload.arguments;
  if (rawArgs === undefined || rawArgs === null || rawArgs === '') {
    return {
      id,
      name,
      argumentsRaw: '{}',
      argumentsParsed: {},
    };
  }

  if (isPlainObject(rawArgs)) {
    return {
      id,
      name,
      argumentsRaw: JSON.stringify(rawArgs),
      argumentsParsed: rawArgs,
    };
  }

  if (typeof rawArgs === 'string') {
    const trimmedArgs = rawArgs.trim();
    if (!trimmedArgs) {
      return {
        id,
        name,
        argumentsRaw: '{}',
        argumentsParsed: {},
      };
    }

    try {
      const parsedStringArgs = parseJsonObjectLenient(trimmedArgs);
      if (isPlainObject(parsedStringArgs)) {
        return {
          id,
          name,
          argumentsRaw: JSON.stringify(parsedStringArgs),
          argumentsParsed: parsedStringArgs,
        };
      }
      return {
        id,
        name,
        argumentsRaw: trimmedArgs,
        parseError: 'Tool arguments must be a JSON object',
      };
    } catch (error) {
      return {
        id,
        name,
        argumentsRaw: trimmedArgs,
        parseError: error instanceof Error ? error.message : 'Invalid tool arguments JSON',
      };
    }
  }

  return {
    id,
    name,
    argumentsRaw: JSON.stringify(rawArgs),
    parseError: 'Tool arguments must be a JSON object',
  };
};

/**
 * 构建精简的 XML ReAct 工具调用系统说明，供不支持原生 tools 的模型/网关使用。
 */
export const buildXmlReactToolInstructions = (
  frozenTools: readonly AgentToolDefinition[],
): string => {
  if (frozenTools.length === 0) {
    return '';
  }

  const toolLines = frozenTools.map((tool) => (
    `- ${tool.name}: ${tool.description}\n  parameters: ${JSON.stringify(tool.parameters)}`
  ));

  return [
    'You have access to the following tools. When you need to call a tool, output one or more blocks using the exact XML format:',
    '<tool_call>{"name":"tool_name","arguments":{...}}</tool_call>',
    'Rules:',
    '1. Inside <tool_call>...</tool_call>, output valid JSON with "name" and "arguments" object.',
    '2. Do not wrap <tool_call> in explanations about the tag format; wait for <tool_result> after emitting tool calls.',
    '3. If no tool is needed, reply directly to the user without <tool_call>.',
    'Available tools:',
    ...toolLines,
  ].join('\n');
};

const normalizeVisibleMarkupText = (rawText: string): string =>
  rawText
    .replace(/\r\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

const readTagAttribute = (attrs: string, attrName: string): string => {
  const escaped = attrName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = attrs.match(new RegExp(`(?:^|\\s)${escaped}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i'));
  return (match?.[1] ?? match?.[2] ?? '').trim();
};

const DSML_PLACEHOLDER_INVOKE_NAMES = new Set([
  'tool_call',
  'function_call',
  'tool',
  'function',
  'call',
]);

interface DsmlInvokeBlockMatch {
  start: number;
  end: number;
  attrs: string;
  body: string;
}

interface LinearTagMatch {
  start: number;
  end: number;
  attrs: string;
}

interface LinearPairedBlock {
  start: number;
  end: number;
  attrs: string;
  inner: string;
}

interface KimiSingleCallBlock {
  start: number;
  end: number;
  name: string;
  argsRaw: string;
}

const findNextTagWithAttrs = (
  prefixRegex: RegExp,
  text: string,
  fromIndex: number,
  attrPredicate?: (attrs: string) => boolean,
): LinearTagMatch | null => {
  let cursor = fromIndex;
  while (cursor < text.length) {
    prefixRegex.lastIndex = cursor;
    const match = prefixRegex.exec(text);
    if (!match) {
      return null;
    }
    const attrsStart = match.index + match[0].length;
    const gtIdx = text.indexOf('>', attrsStart);
    if (gtIdx === -1) {
      return null;
    }
    const attrs = text.slice(attrsStart, gtIdx);
    if (!attrPredicate || attrPredicate(attrs)) {
      return {
        start: match.index,
        end: gtIdx + 1,
        attrs,
      };
    }
    cursor = gtIdx + 1;
  }
  return null;
};

const isWhitespaceCharCode = (code: number): boolean =>
  code === 32 || code === 9 || code === 10 || code === 13 || code === 12 || code === 11;

const expandOuterFenceIfWrapped = (
  text: string,
  minStart: number,
  openStart: number,
  closeEnd: number,
  allowedLangs: ReadonlySet<string>,
): { start: number; end: number } | null => {
  // Forward: \s*(```|~~~)
  let afterWs = closeEnd;
  while (afterWs < text.length && isWhitespaceCharCode(text.charCodeAt(afterWs))) {
    afterWs += 1;
  }
  if (afterWs + 3 > text.length) {
    return null;
  }
  const closeFence = text.slice(afterWs, afterWs + 3);
  if (closeFence !== '```' && closeFence !== '~~~') {
    return null;
  }

  // Backward: (```|~~~)(?:lang)?\s*
  let beforeWs = openStart;
  while (beforeWs > minStart && isWhitespaceCharCode(text.charCodeAt(beforeWs - 1))) {
    beforeWs -= 1;
  }
  const scanLimit = Math.max(minStart, beforeWs - 16);
  let fenceStart = -1;
  for (let idx = beforeWs - 3; idx >= scanLimit; idx -= 1) {
    const ch = text[idx];
    if (ch !== '`' && ch !== '~') {
      continue;
    }
    if (text[idx + 1] === ch && text[idx + 2] === ch) {
      const lang = text.slice(idx + 3, beforeWs).toLowerCase();
      if (allowedLangs.has(lang)) {
        fenceStart = idx;
        break;
      }
    }
  }
  if (fenceStart < 0) {
    return null;
  }
  return {
    start: fenceStart,
    end: afterWs + 3,
  };
};

/**
 * LM-033: 单遍线性游标扫描成对标签块，彻底消除 `开标签 [\s\S]*? 闭标签` 与无界 `[^>]*>` 的 O(N^2) 回溯退化。
 */
const scanLinearPairedBlocks = (
  text: string,
  options: {
    openPrefixRegex: RegExp;
    hasClosingBracket: boolean;
    closeTagRegex: RegExp;
    codeRanges?: readonly CodeFenceRange[];
    outerFenceLangs?: ReadonlySet<string>;
    consumeTrailingHorizontalSpaces?: boolean;
  },
): LinearPairedBlock[] => {
  if (!text) {
    return [];
  }
  const {
    openPrefixRegex,
    hasClosingBracket,
    closeTagRegex,
    codeRanges,
    outerFenceLangs,
    consumeTrailingHorizontalSpaces,
  } = options;
  const blocks: LinearPairedBlock[] = [];
  let cursor = 0;
  let lastBlockEnd = 0;

  while (cursor < text.length) {
    let openStart = -1;
    let openEnd = -1;
    let attrs = '';

    if (hasClosingBracket) {
      const tag = findNextTagWithAttrs(openPrefixRegex, text, cursor);
      if (!tag) {
        break;
      }
      openStart = tag.start;
      openEnd = tag.end;
      attrs = tag.attrs;
    } else {
      openPrefixRegex.lastIndex = cursor;
      const match = openPrefixRegex.exec(text);
      if (!match) {
        break;
      }
      openStart = match.index;
      openEnd = match.index + match[0].length;
    }

    if (codeRanges && isIndexInsideCodeFence(codeRanges, openStart)) {
      cursor = openEnd;
      continue;
    }

    closeTagRegex.lastIndex = openEnd;
    const closeMatch = closeTagRegex.exec(text);
    if (!closeMatch) {
      // 后文再无任何闭合标签，直接终止扫描（保证严格线性时间）。
      break;
    }

    const closeStart = closeMatch.index;
    let blockStart = openStart;
    let blockEnd = closeMatch.index + closeMatch[0].length;

    if (outerFenceLangs) {
      const wrapped = expandOuterFenceIfWrapped(text, lastBlockEnd, openStart, blockEnd, outerFenceLangs);
      if (wrapped) {
        blockStart = wrapped.start;
        blockEnd = wrapped.end;
      }
    }

    if (consumeTrailingHorizontalSpaces) {
      while (blockEnd < text.length) {
        const ch = text.charCodeAt(blockEnd);
        if (ch !== 32 && ch !== 9) {
          break;
        }
        blockEnd += 1;
      }
    }

    blocks.push({
      start: blockStart,
      end: blockEnd,
      attrs,
      inner: text.slice(openEnd, closeStart),
    });
    lastBlockEnd = blockEnd;
    cursor = blockEnd;
  }

  return blocks;
};

const scanKimiSingleCalls = (
  text: string,
  codeRanges?: readonly CodeFenceRange[],
): KimiSingleCallBlock[] => {
  if (!text) {
    return [];
  }
  const blocks: KimiSingleCallBlock[] = [];
  let cursor = 0;

  while (cursor < text.length) {
    KIMI_CALL_OPEN_GLOBAL_REGEX.lastIndex = cursor;
    const openMatch = KIMI_CALL_OPEN_GLOBAL_REGEX.exec(text);
    if (!openMatch) {
      break;
    }
    const nameStart = openMatch.index + openMatch[0].length;
    if (codeRanges && isIndexInsideCodeFence(codeRanges, openMatch.index)) {
      cursor = nameStart;
      continue;
    }

    const nextLt = text.indexOf('<', nameStart);
    if (nextLt === -1) {
      break;
    }
    const rawName = text.slice(nameStart, nextLt);
    if (!rawName || rawName.includes('\n')) {
      cursor = nextLt;
      continue;
    }

    KIMI_ARG_BEGIN_STICKY_REGEX.lastIndex = nextLt;
    const argMatch = KIMI_ARG_BEGIN_STICKY_REGEX.exec(text);
    if (!argMatch) {
      cursor = nextLt;
      continue;
    }

    const argStart = nextLt + argMatch[0].length;
    KIMI_CALL_END_GLOBAL_REGEX.lastIndex = argStart;
    const endMatch = KIMI_CALL_END_GLOBAL_REGEX.exec(text);
    if (!endMatch) {
      break;
    }

    blocks.push({
      start: openMatch.index,
      end: endMatch.index + endMatch[0].length,
      name: rawName,
      argsRaw: text.slice(argStart, endMatch.index),
    });
    cursor = endMatch.index + endMatch[0].length;
  }

  return blocks;
};

const stripLinearRanges = (
  text: string,
  ranges: readonly { start: number; end: number }[],
): string => {
  if (ranges.length === 0) {
    return text;
  }
  let out = '';
  let lastEnd = 0;
  for (const range of ranges) {
    out += text.slice(lastEnd, range.start);
    lastEnd = range.end;
  }
  out += text.slice(lastEnd);
  return out;
};

const stripTagWithAttrsOutsideCodeFences = (
  text: string,
  prefixRegex: RegExp,
  fenceOptions?: { excludeWrapperLangs?: boolean },
): string => {
  if (!text) {
    return '';
  }
  const codeRanges = computeProtectedCodeRanges(text, fenceOptions);
  const ranges: Array<{ start: number; end: number }> = [];
  let cursor = 0;
  while (cursor < text.length) {
    const tag = findNextTagWithAttrs(prefixRegex, text, cursor);
    if (!tag) {
      break;
    }
    if (!isIndexInsideCodeFence(codeRanges, tag.start)) {
      ranges.push({ start: tag.start, end: tag.end });
    }
    cursor = tag.end;
  }
  return stripLinearRanges(text, ranges);
};

const findFirstUnclosedToolMarkupIndex = (
  text: string,
  codeRanges: readonly CodeFenceRange[],
): number => {
  let cursor = 0;
  while (cursor < text.length) {
    UNCLOSED_TOOL_MARKUP_PREFIX_REGEX.lastIndex = cursor;
    const match = UNCLOSED_TOOL_MARKUP_PREFIX_REGEX.exec(text);
    if (!match) {
      return -1;
    }
    const token = match[0];
    const tokenEnd = match.index + token.length;
    if (/^<(?:antml:)?invoke\b/i.test(token)) {
      const gtIdx = text.indexOf('>', tokenEnd);
      if (gtIdx === -1) {
        return -1;
      }
      const attrs = text.slice(tokenEnd, gtIdx);
      if (!BARE_INVOKE_NAME_ATTR_REGEX.test(attrs)) {
        cursor = gtIdx + 1;
        continue;
      }
    }
    if (!isIndexInsideCodeFence(codeRanges, match.index)) {
      return match.index;
    }
    cursor = tokenEnd;
  }
  return -1;
};

const findNextRegexMatch = (
  regex: RegExp,
  text: string,
  fromIndex: number,
): RegExpExecArray | null => {
  regex.lastIndex = fromIndex;
  return regex.exec(text);
};

/**
 * 结构化提取 DSML `<invoke ...>...</invoke>` 块：
 * 跳过 `<parameter ...>...</parameter>` 内部及原始 JSON 字符串字面量中的 `</DSML invoke>`，
 * 避免非贪婪正则因参数值包含闭合标签文本而提前截断。
 */
const extractDsmlInvokeBlocks = (
  text: string,
  fenceOptions?: { excludeWrapperLangs?: boolean },
): DsmlInvokeBlockMatch[] => {
  const codeRanges = computeProtectedCodeRanges(text, fenceOptions);
  const blocks: DsmlInvokeBlockMatch[] = [];
  let cursor = 0;

  while (cursor < text.length) {
    const openMatch = findNextTagWithAttrs(DSML_INVOKE_OPEN_PREFIX_REGEX, text, cursor);
    if (!openMatch) {
      break;
    }
    if (isIndexInsideCodeFence(codeRanges, openMatch.start)) {
      cursor = openMatch.end;
      continue;
    }

    const attrs = openMatch.attrs;
    const bodyStart = openMatch.end;
    let scanPos = bodyStart;
    let closeMatch: RegExpExecArray | null = null;

    const leadingBody = text.slice(bodyStart).trimStart();
    if (leadingBody.startsWith('{')) {
      const firstBrace = text.indexOf('{', bodyStart);
      if (firstBrace >= bodyStart) {
        const jsonSlice = extractBalancedJsonAt(text, firstBrace);
        if (jsonSlice) {
          scanPos = jsonSlice.endIndex + 1;
        }
      }
      closeMatch = findNextRegexMatch(DSML_INVOKE_CLOSE_GLOBAL_REGEX, text, scanPos)
        ?? findNextRegexMatch(DSML_INVOKE_CLOSE_GLOBAL_REGEX, text, bodyStart);
    } else {
      while (scanPos < text.length) {
        const nextInvokeClose = findNextRegexMatch(DSML_INVOKE_CLOSE_GLOBAL_REGEX, text, scanPos);
        if (!nextInvokeClose) {
          break;
        }
        const nextParamOpen = findNextTagWithAttrs(DSML_PARAMETER_OPEN_PREFIX_REGEX, text, scanPos);
        if (nextParamOpen && nextParamOpen.start < nextInvokeClose.index) {
          const nextParamClose = findNextRegexMatch(DSML_PARAMETER_CLOSE_TAG_REGEX, text, nextParamOpen.end);
          if (nextParamClose) {
            scanPos = nextParamClose.index + nextParamClose[0].length;
            continue;
          }
          closeMatch = nextInvokeClose;
          break;
        }
        closeMatch = nextInvokeClose;
        break;
      }
    }

    if (!closeMatch) {
      break;
    }

    blocks.push({
      start: openMatch.start,
      end: closeMatch.index + closeMatch[0].length,
      attrs,
      body: text.slice(bodyStart, closeMatch.index),
    });
    cursor = closeMatch.index + closeMatch[0].length;
  }

  return blocks;
};

const stripDsmlInvokeBlocks = (text: string): string => {
  const blocks = extractDsmlInvokeBlocks(text);
  if (blocks.length === 0) {
    return text;
  }
  let out = '';
  let lastEnd = 0;
  for (const block of blocks) {
    out += text.slice(lastEnd, block.start);
    lastEnd = block.end;
  }
  out += text.slice(lastEnd);
  return out;
};

/**
 * 结构化提取裸 XML `<invoke name="...">...</invoke>` 块（兼容部分模型省略 DSML 前缀直接输出 invoke/parameter 标签的场景），
 * 严格跳过围栏代码块内部并支持参数值嵌套。
 */
const extractBareInvokeBlocks = (
  text: string,
  fenceOptions?: { excludeWrapperLangs?: boolean },
): DsmlInvokeBlockMatch[] => {
  const codeRanges = computeProtectedCodeRanges(text, fenceOptions);
  const blocks: DsmlInvokeBlockMatch[] = [];
  let cursor = 0;

  while (cursor < text.length) {
    const openMatch = findNextTagWithAttrs(
      BARE_INVOKE_OPEN_PREFIX_REGEX,
      text,
      cursor,
      (attrs) => BARE_INVOKE_NAME_ATTR_REGEX.test(attrs),
    );
    if (!openMatch) {
      break;
    }
    if (isIndexInsideCodeFence(codeRanges, openMatch.start)) {
      cursor = openMatch.end;
      continue;
    }

    const attrs = openMatch.attrs;
    const bodyStart = openMatch.end;
    let scanPos = bodyStart;
    let closeMatch: RegExpExecArray | null = null;

    const leadingBody = text.slice(bodyStart).trimStart();
    if (leadingBody.startsWith('{')) {
      const firstBrace = text.indexOf('{', bodyStart);
      if (firstBrace >= bodyStart) {
        const jsonSlice = extractBalancedJsonAt(text, firstBrace);
        if (jsonSlice) {
          scanPos = jsonSlice.endIndex + 1;
        }
      }
      closeMatch = findNextRegexMatch(BARE_INVOKE_CLOSE_GLOBAL_REGEX, text, scanPos)
        ?? findNextRegexMatch(BARE_INVOKE_CLOSE_GLOBAL_REGEX, text, bodyStart);
    } else {
      while (scanPos < text.length) {
        const nextInvokeClose = findNextRegexMatch(BARE_INVOKE_CLOSE_GLOBAL_REGEX, text, scanPos);
        if (!nextInvokeClose) {
          break;
        }
        const nextParamOpen = findNextTagWithAttrs(BARE_PARAMETER_OPEN_PREFIX_REGEX, text, scanPos);
        if (nextParamOpen && nextParamOpen.start < nextInvokeClose.index) {
          const nextParamClose = findNextRegexMatch(BARE_PARAMETER_CLOSE_TAG_REGEX, text, nextParamOpen.end);
          if (nextParamClose) {
            scanPos = nextParamClose.index + nextParamClose[0].length;
            continue;
          }
          closeMatch = nextInvokeClose;
          break;
        }
        closeMatch = nextInvokeClose;
        break;
      }
    }

    if (!closeMatch) {
      break;
    }

    blocks.push({
      start: openMatch.start,
      end: closeMatch.index + closeMatch[0].length,
      attrs,
      body: text.slice(bodyStart, closeMatch.index),
    });
    cursor = closeMatch.index + closeMatch[0].length;
  }

  return blocks;
};

const stripBareInvokeBlocks = (text: string): string => {
  const blocks = extractBareInvokeBlocks(text);
  if (blocks.length === 0) {
    return text;
  }
  let out = '';
  let lastEnd = 0;
  for (const block of blocks) {
    out += text.slice(lastEnd, block.start);
    lastEnd = block.end;
  }
  out += text.slice(lastEnd);
  return out;
};

const coerceBareParameterValue = (rawValue: string, isStringAttr: string): unknown => {
  if (isStringAttr === 'true') {
    return rawValue;
  }
  if (isStringAttr === 'false') {
    try {
      return JSON.parse(rawValue);
    } catch {
      return rawValue;
    }
  }
  if (
    rawValue === 'true'
    || rawValue === 'false'
    || rawValue === 'null'
    || /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(rawValue)
    || ((rawValue.startsWith('{') && rawValue.endsWith('}'))
      || (rawValue.startsWith('[') && rawValue.endsWith(']')))
  ) {
    try {
      return JSON.parse(rawValue);
    } catch {
      return rawValue;
    }
  }
  return rawValue;
};

const parseBareInvokesFromContent = (
  innerContent: string,
  toolCalls: AgentToolCall[],
  allocateCallId: (prefix: string, seedIndex: number) => string,
  fenceOptions?: { excludeWrapperLangs?: boolean },
): boolean => {
  const blocks = extractBareInvokeBlocks(innerContent, fenceOptions);
  if (blocks.length === 0) {
    return false;
  }

  for (const block of blocks) {
    let resolvedName = readTagAttribute(block.attrs, 'name');
    const body = block.body;
    const args: Record<string, unknown> = {};
    let hasParamTag = false;

    const paramBlocks = scanLinearPairedBlocks(body, {
      openPrefixRegex: BARE_PARAMETER_OPEN_PREFIX_REGEX,
      hasClosingBracket: true,
      closeTagRegex: BARE_PARAMETER_CLOSE_TAG_REGEX,
    });
    for (const paramBlock of paramBlocks) {
      const paramName = readTagAttribute(paramBlock.attrs, 'name');
      const isStringAttr = readTagAttribute(paramBlock.attrs, 'string').toLowerCase();
      const rawParamValue = paramBlock.inner.trim();
      if (paramName) {
        hasParamTag = true;
        args[paramName] = coerceBareParameterValue(rawParamValue, isStringAttr);
      }
    }

    let normalizedArgs: Record<string, unknown> = args;
    let bodyParseError: string | undefined;
    if (!hasParamTag) {
      const trimmedBody = body.trim();
      const isPlaceholderName = DSML_PLACEHOLDER_INVOKE_NAMES.has(resolvedName.toLowerCase());
      if (!trimmedBody && isPlaceholderName) {
        continue;
      }
      if (trimmedBody) {
        const cleanedBody = stripOuterMarkdownFence(trimmedBody);
        try {
          const parsedBody = parseJsonObjectLenient(trimmedBody);
          if (isPlainObject(parsedBody)) {
            if (
              isPlaceholderName
              && typeof parsedBody.name === 'string'
              && parsedBody.name.trim()
            ) {
              resolvedName = parsedBody.name.trim();
              const parsedPlaceholder = parsePlaceholderToolArguments(
                parsedBody.arguments,
                'XML invoke block',
              );
              if (parsedPlaceholder.parseError) {
                bodyParseError = parsedPlaceholder.parseError;
              } else {
                normalizedArgs = parsedPlaceholder.argumentsParsed ?? {};
              }
            } else if (!isPlaceholderName) {
              normalizedArgs = parsedBody;
            }
          }
        } catch (error) {
          if (cleanedBody.startsWith('{')) {
            bodyParseError = error instanceof Error ? error.message : 'Invalid JSON in XML invoke block';
          }
          // 非 JSON 正文保持既有空对象回退行为
        }
      }
    }

    const id = allocateCallId('xml_invoke', toolCalls.length + 1);
    if (!resolvedName) {
      toolCalls.push({
        id,
        name: '',
        argumentsRaw: body,
        parseError: 'Missing tool name in XML invoke block',
      });
    } else if (bodyParseError) {
      toolCalls.push({
        id,
        name: resolvedName,
        argumentsRaw: body.trim(),
        parseError: bodyParseError,
      });
    } else {
      toolCalls.push({
        id,
        name: resolvedName,
        argumentsRaw: JSON.stringify(normalizedArgs),
        argumentsParsed: normalizedArgs,
      });
    }
  }
  return true;
};

const replaceOutsideCodeFences = (
  text: string,
  regex: RegExp,
  fenceOptions?: { excludeWrapperLangs?: boolean },
): string => {
  const ranges = computeProtectedCodeRanges(text, fenceOptions);
  const cloned = new RegExp(regex.source, regex.flags.includes('g') ? regex.flags : `${regex.flags}g`);
  let out = '';
  let lastIndex = 0;
  let match: RegExpExecArray | null = cloned.exec(text);
  while (match !== null) {
    if (!isIndexInsideCodeFence(ranges, match.index)) {
      out += text.slice(lastIndex, match.index);
      lastIndex = match.index + match[0].length;
    }
    if (match[0].length === 0) {
      cloned.lastIndex += 1;
    }
    match = cloned.exec(text);
  }
  out += text.slice(lastIndex);
  return out;
};

const findFirstMatchOutsideCodeRanges = (
  text: string,
  regex: RegExp,
  ranges: readonly CodeFenceRange[],
): RegExpExecArray | null => {
  const cloned = new RegExp(regex.source, regex.flags.includes('g') ? regex.flags : `${regex.flags}g`);
  let match: RegExpExecArray | null = cloned.exec(text);
  while (match !== null) {
    if (!isIndexInsideCodeFence(ranges, match.index)) {
      return match;
    }
    if (match[0].length === 0) {
      cloned.lastIndex += 1;
    }
    match = cloned.exec(text);
  }
  return null;
};

const parseDsmlInvokesFromContent = (
  innerContent: string,
  toolCalls: AgentToolCall[],
  allocateCallId: (prefix: string, seedIndex: number) => string,
  fenceOptions?: { excludeWrapperLangs?: boolean },
): boolean => {
  const blocks = extractDsmlInvokeBlocks(innerContent, fenceOptions);
  if (blocks.length === 0) {
    return false;
  }

  for (const block of blocks) {
    const invokeAttrs = block.attrs;
    let resolvedName = readTagAttribute(invokeAttrs, 'name');
    const body = block.body;
    const args: Record<string, unknown> = {};
    let hasParamTag = false;

    const paramBlocks = scanLinearPairedBlocks(body, {
      openPrefixRegex: DSML_PARAMETER_OPEN_PREFIX_REGEX,
      hasClosingBracket: true,
      closeTagRegex: DSML_PARAMETER_CLOSE_TAG_REGEX,
    });
    for (const paramBlock of paramBlocks) {
      const paramName = readTagAttribute(paramBlock.attrs, 'name');
      const isStringAttr = readTagAttribute(paramBlock.attrs, 'string').toLowerCase();
      const rawParamValue = paramBlock.inner.trim();
      if (paramName) {
        hasParamTag = true;
        if (isStringAttr === 'false') {
          try {
            args[paramName] = JSON.parse(rawParamValue);
          } catch {
            args[paramName] = rawParamValue;
          }
        } else {
          args[paramName] = rawParamValue;
        }
      }
    }

    let normalizedArgs: Record<string, unknown> = args;
    let bodyParseError: string | undefined;
    if (!hasParamTag) {
      const trimmedBody = body.trim();
      const isPlaceholderName = DSML_PLACEHOLDER_INVOKE_NAMES.has(resolvedName.toLowerCase());
      if (!trimmedBody && isPlaceholderName) {
        continue;
      }
      if (trimmedBody) {
        const cleanedBody = stripOuterMarkdownFence(trimmedBody);
        try {
          const parsedBody = parseJsonObjectLenient(trimmedBody);
          if (isPlainObject(parsedBody)) {
            if (
              isPlaceholderName
              && typeof parsedBody.name === 'string'
              && parsedBody.name.trim()
            ) {
              resolvedName = parsedBody.name.trim();
              const parsedPlaceholder = parsePlaceholderToolArguments(
                parsedBody.arguments,
                'DSML invoke block',
              );
              if (parsedPlaceholder.parseError) {
                bodyParseError = parsedPlaceholder.parseError;
              } else {
                normalizedArgs = parsedPlaceholder.argumentsParsed ?? {};
              }
            } else if (!isPlaceholderName) {
              normalizedArgs = parsedBody;
            }
          }
        } catch (error) {
          if (cleanedBody.startsWith('{')) {
            bodyParseError = error instanceof Error ? error.message : 'Invalid JSON in DSML invoke block';
          }
          // 非 JSON 正文保持既有空对象回退行为
        }
      }
    }

    const argKeys = Object.keys(normalizedArgs);
    if (
      isPlainObject(normalizedArgs.arguments)
      && (
        (argKeys.length === 1 && argKeys[0] === 'arguments')
        || (
          argKeys.length === 2
          && argKeys.includes('name')
          && argKeys.includes('arguments')
          && (typeof normalizedArgs.name !== 'string' || normalizedArgs.name.trim() === resolvedName)
        )
      )
    ) {
      normalizedArgs = normalizedArgs.arguments;
    }

    const id = allocateCallId('dsml_call', toolCalls.length + 1);
    if (!resolvedName) {
      toolCalls.push({
        id,
        name: '',
        argumentsRaw: body,
        parseError: 'Missing tool name in DSML invoke block',
      });
    } else if (bodyParseError) {
      toolCalls.push({
        id,
        name: resolvedName,
        argumentsRaw: body.trim(),
        parseError: bodyParseError,
      });
    } else {
      toolCalls.push({
        id,
        name: resolvedName,
        argumentsRaw: JSON.stringify(normalizedArgs),
        argumentsParsed: normalizedArgs,
      });
    }
  }
  return true;
};

const parseKimiInvokesFromContent = (
  innerContent: string,
  toolCalls: AgentToolCall[],
  allocateCallId: (prefix: string, seedIndex: number) => string,
  fenceOptions?: { excludeWrapperLangs?: boolean },
): boolean => {
  const codeRanges = computeProtectedCodeRanges(innerContent, fenceOptions);
  const kimiCalls = scanKimiSingleCalls(innerContent, codeRanges);
  let matchedAny = false;
  for (const call of kimiCalls) {
    matchedAny = true;
    const rawName = call.name.trim();
    const cleanedName = rawName.replace(/^functions\./i, '').replace(/:\d+$/, '').trim();
    const rawArgs = call.argsRaw.trim() || '{}';
    const id = allocateCallId('kimi_call', toolCalls.length + 1);

    if (!cleanedName) {
      toolCalls.push({
        id,
        name: '',
        argumentsRaw: rawArgs,
        parseError: 'Missing tool name in Kimi tool_call block',
      });
    } else {
      try {
        const parsedArgs = parseJsonObjectLenient(rawArgs);
        if (!isPlainObject(parsedArgs)) {
          toolCalls.push({
            id,
            name: cleanedName,
            argumentsRaw: rawArgs,
            parseError: 'Kimi tool_call arguments must be a JSON object',
          });
        } else {
          toolCalls.push({
            id,
            name: cleanedName,
            argumentsRaw: JSON.stringify(parsedArgs),
            argumentsParsed: parsedArgs,
          });
        }
      } catch (error) {
        toolCalls.push({
          id,
          name: cleanedName,
          argumentsRaw: rawArgs,
          parseError: error instanceof Error ? error.message : 'Invalid JSON in Kimi tool_call',
        });
      }
    }
  }
  return matchedAny;
};

interface CodeFenceRange {
  start: number;
  end: number;
}

const OPENING_FENCE_LINE_REGEX = /^[ ]{0,3}(`{3,}|~{3,})([^\r\n]*)$/;

const isClosingFenceLine = (
  lineWithoutNewline: string,
  fenceChar: '`' | '~',
  minLen: number,
): boolean => {
  let idx = 0;
  while (idx < lineWithoutNewline.length && idx < 3 && lineWithoutNewline[idx] === ' ') {
    idx += 1;
  }
  let count = 0;
  while (idx < lineWithoutNewline.length && lineWithoutNewline[idx] === fenceChar) {
    count += 1;
    idx += 1;
  }
  if (count < minLen) {
    return false;
  }
  while (idx < lineWithoutNewline.length) {
    const ch = lineWithoutNewline[idx];
    if (ch !== ' ' && ch !== '\t') {
      return false;
    }
    idx += 1;
  }
  return true;
};

const couldBeClosingFencePrefix = (
  prefix: string,
  fenceChar: '`' | '~',
  minLen: number,
): boolean => {
  let idx = 0;
  while (idx < prefix.length && idx < 3 && prefix[idx] === ' ') {
    idx += 1;
  }
  if (idx === prefix.length) {
    return true;
  }
  let count = 0;
  while (idx < prefix.length && prefix[idx] === fenceChar) {
    count += 1;
    idx += 1;
  }
  if (count === 0) {
    return false;
  }
  if (idx === prefix.length) {
    return true;
  }
  if (count < minLen) {
    return false;
  }
  return /^[ \t]*\r?$/.test(prefix.slice(idx));
};

const TOOL_FENCE_WRAPPER_LANGS = new Set(['', 'xml', 'json', 'dsml', 'kimi']);

const computeFencedCodeRanges = (
  text: string,
  options?: { excludeWrapperLangs?: boolean },
): CodeFenceRange[] => {
  const ranges: CodeFenceRange[] = [];
  let openFence: { char: '`' | '~'; len: number; start: number; isWrapperLang: boolean } | null = null;
  let lineStart = 0;

  while (lineStart <= text.length) {
    const nlIdx = text.indexOf('\n', lineStart);
    const lineEnd = nlIdx >= 0 ? nlIdx : text.length;
    const lineText = text.slice(lineStart, lineEnd).replace(/\r$/, '');

    if (!openFence) {
      const match = OPENING_FENCE_LINE_REGEX.exec(lineText);
      if (match) {
        const marker = match[1] ?? '';
        const info = match[2] ?? '';
        const fenceChar = marker[0] as '`' | '~';
        if (fenceChar === '~' || !info.includes('`')) {
          const lang = info.trim().split(/\s+/)[0]?.toLowerCase() ?? '';
          openFence = {
            char: fenceChar,
            len: marker.length,
            start: lineStart,
            isWrapperLang: TOOL_FENCE_WRAPPER_LANGS.has(lang),
          };
        }
      }
    } else if (isClosingFenceLine(lineText, openFence.char, openFence.len)) {
      if (!options?.excludeWrapperLangs || !openFence.isWrapperLang) {
        ranges.push({
          start: openFence.start,
          end: nlIdx >= 0 ? nlIdx + 1 : text.length,
        });
      }
      openFence = null;
    }

    if (nlIdx < 0) {
      break;
    }
    lineStart = nlIdx + 1;
  }

  if (openFence && (!options?.excludeWrapperLangs || !openFence.isWrapperLang)) {
    ranges.push({ start: openFence.start, end: text.length });
  }

  return ranges;
};

const isIndexInsideCodeFence = (
  ranges: readonly CodeFenceRange[],
  index: number,
): boolean => ranges.some((range) => index >= range.start && index < range.end);

/**
 * 线性 O(N) 扫描围栏代码块外的行内反引号代码跨度（CommonMark 配对长度规则，限定在同一段落内）。
 */
const computeInlineCodeRanges = (
  text: string,
  fenceRanges: readonly CodeFenceRange[],
): CodeFenceRange[] => {
  if (!text.includes('`')) {
    return [];
  }

  interface BacktickRun {
    start: number;
    end: number;
    len: number;
    para: number;
  }

  const runs: BacktickRun[] = [];
  let para = 0;
  let i = 0;
  while (i < text.length) {
    if (isIndexInsideCodeFence(fenceRanges, i)) {
      const containing = fenceRanges.find((r) => i >= r.start && i < r.end);
      i = containing ? containing.end : i + 1;
      para += 1;
      continue;
    }
    const ch = text[i];
    if (ch === '\n') {
      let j = i + 1;
      while (j < text.length && (text[j] === ' ' || text[j] === '\t' || text[j] === '\r')) {
        j += 1;
      }
      if (j < text.length && text[j] === '\n') {
        para += 1;
        i = j + 1;
        continue;
      }
      i += 1;
      continue;
    }
    if (ch === '`') {
      let end = i + 1;
      while (end < text.length && text[end] === '`') {
        end += 1;
      }
      runs.push({ start: i, end, len: end - i, para });
      i = end;
      continue;
    }
    i += 1;
  }

  const ranges: CodeFenceRange[] = [];
  let unmatchedPara = -1;
  const unmatchedLengths = new Set<number>();
  let idx = 0;
  while (idx < runs.length) {
    const opener = runs[idx]!;
    if (opener.para !== unmatchedPara) {
      unmatchedPara = opener.para;
      unmatchedLengths.clear();
    }
    if (unmatchedLengths.has(opener.len)) {
      idx += 1;
      continue;
    }
    let found = -1;
    for (let j = idx + 1; j < runs.length && runs[j]!.para === opener.para; j += 1) {
      if (runs[j]!.len === opener.len) {
        found = j;
        break;
      }
    }
    if (found >= 0) {
      ranges.push({ start: opener.start, end: runs[found]!.end });
      idx = found + 1;
    } else {
      unmatchedLengths.add(opener.len);
      idx += 1;
    }
  }
  return ranges;
};

const computeProtectedCodeRanges = (
  text: string,
  options?: { excludeWrapperLangs?: boolean },
): CodeFenceRange[] => {
  const allFenceRanges = computeFencedCodeRanges(text);
  const effectiveFenceRanges = options?.excludeWrapperLangs
    ? computeFencedCodeRanges(text, options)
    : allFenceRanges;
  // 计算行内反引号跨度时必须传入完整围栏范围，防止 ```xml 围栏标记被误当成行内反引号配对。
  const inlineRanges = computeInlineCodeRanges(text, allFenceRanges);
  if (inlineRanges.length === 0) {
    return effectiveFenceRanges;
  }
  return [...effectiveFenceRanges, ...inlineRanges].sort((a, b) => a.start - b.start);
};

const isQuotedTagToken = (text: string, start: number, end: number): boolean => {
  const prev = start > 0 ? text[start - 1] : '';
  const next = end < text.length ? text[end] : '';
  return (prev === '"' && next === '"')
    || (prev === "'" && next === "'")
    || (prev === '“' && next === '”')
    || (prev === '`' && next === '`');
};

/**
 * 剥离模型正文中意外泄漏的思考过程标记（成对及嵌套 `<think>...</think>`、未闭合 `<think>` 及无开标签的孤立 `</think>`）。
 * 仅在围栏代码块（``` 与 ~~~）及行内反引号跨度（`...` / ``...``）外生效，避免误删代码示例或引号内讨论的标签。
 */
const stripLeakedThinkingMarkup = (text: string): string => {
  if (!text) {
    return '';
  }

  const initialRanges = computeProtectedCodeRanges(text);
  const thinkTokenRegex = /<think(?:\s[^>]*)?>|<\/think\s*>/gi;
  const pairedThinkRanges: LinearPairedBlock[] = [];
  let depth = 0;
  let outerStart = -1;
  let tokenMatch: RegExpExecArray | null = thinkTokenRegex.exec(text);

  while (tokenMatch !== null) {
    const tokenStart = tokenMatch.index;
    const tokenRaw = tokenMatch[0];
    let tokenEnd = tokenStart + tokenRaw.length;
    if (!isIndexInsideCodeFence(initialRanges, tokenStart)) {
      if (tokenRaw[1] === '/') {
        if (depth > 0) {
          depth -= 1;
          if (depth === 0 && outerStart >= 0) {
            while (tokenEnd < text.length) {
              const ch = text.charCodeAt(tokenEnd);
              if (ch !== 32 && ch !== 9) {
                break;
              }
              tokenEnd += 1;
            }
            pairedThinkRanges.push({
              start: outerStart,
              end: tokenEnd,
              attrs: '',
              inner: '',
            });
            outerStart = -1;
          }
        }
      } else {
        if (depth === 0) {
          outerStart = tokenStart;
        }
        depth += 1;
      }
    }
    tokenMatch = thinkTokenRegex.exec(text);
  }

  if (depth > 0 && outerStart >= 0) {
    pairedThinkRanges.push({
      start: outerStart,
      end: text.length,
      attrs: '',
      inner: '',
    });
  }

  const cleaned = stripLinearRanges(text, pairedThinkRanges);

  // 若仍残留代码外且未被引号包裹的孤立 `</think>`（模型跳过开标签直接在正文里思考并输出闭合标签），
  // 裁掉最后一个有效孤立 `</think>` 及之前全部思考独白与同行前缀空格，保留后面的 Markdown 表格/正文。
  const cleanedRanges = computeProtectedCodeRanges(cleaned);
  const orphanCloseRegex = /<\/think\s*>/gi;
  let lastOutsideCloseEnd = -1;
  let closeMatch: RegExpExecArray | null = orphanCloseRegex.exec(cleaned);
  while (closeMatch !== null) {
    const start = closeMatch.index;
    const end = start + closeMatch[0].length;
    if (!isIndexInsideCodeFence(cleanedRanges, start) && !isQuotedTagToken(cleaned, start, end)) {
      lastOutsideCloseEnd = end;
    }
    closeMatch = orphanCloseRegex.exec(cleaned);
  }

  if (lastOutsideCloseEnd >= 0) {
    return cleaned.slice(lastOutsideCloseEnd).replace(/^[ \t]+/, '');
  }

  return cleaned;
};

/**
 * 清理底层模型偶发吐出的内部安全标注标签（如 `<ds_safety>...</ds_safety>`），避免泄漏到对外回复。
 * 仅在围栏代码块（``` 与 ~~~）及行内反引号跨度外生效，不破坏代码示例。
 */
export const stripProviderSafetyTags = (text: string): string => {
  if (typeof text !== 'string' || !text) {
    return '';
  }

  if (!/<\/?ds_safety\b/i.test(text)) {
    return text;
  }

  const initialRanges = computeProtectedCodeRanges(text);
  const pairedSafetyBlocks = scanLinearPairedBlocks(text, {
    openPrefixRegex: DS_SAFETY_OPEN_PREFIX_REGEX,
    hasClosingBracket: true,
    closeTagRegex: DS_SAFETY_CLOSE_TAG_GLOBAL_REGEX,
    codeRanges: initialRanges,
  });
  let removedAny = pairedSafetyBlocks.length > 0;
  let cleaned = stripLinearRanges(text, pairedSafetyBlocks);

  const afterPairedRanges = computeProtectedCodeRanges(cleaned);
  let safetyScanCursor = 0;
  while (safetyScanCursor < cleaned.length) {
    const unclosedSafetyTag = findNextTagWithAttrs(
      DS_SAFETY_OPEN_PREFIX_REGEX,
      cleaned,
      safetyScanCursor,
    );
    if (!unclosedSafetyTag) {
      break;
    }
    if (!isIndexInsideCodeFence(afterPairedRanges, unclosedSafetyTag.start)) {
      cleaned = cleaned.slice(0, unclosedSafetyTag.start);
      removedAny = true;
      break;
    }
    safetyScanCursor = unclosedSafetyTag.end;
  }

  const afterUnclosedRanges = computeProtectedCodeRanges(cleaned);
  const strayCloseRegex = /<\/ds_safety\s*>/gi;
  let withoutStray = '';
  let strayLastIndex = 0;
  let strayMatch: RegExpExecArray | null = strayCloseRegex.exec(cleaned);
  while (strayMatch !== null) {
    if (!isIndexInsideCodeFence(afterUnclosedRanges, strayMatch.index)) {
      withoutStray += cleaned.slice(strayLastIndex, strayMatch.index);
      strayLastIndex = strayMatch.index + strayMatch[0].length;
      removedAny = true;
    }
    strayMatch = strayCloseRegex.exec(cleaned);
  }
  withoutStray += cleaned.slice(strayLastIndex);

  return removedAny ? withoutStray.replace(/^\s*\n+/, '') : withoutStray;
};

/**
 * 检测文本中是否包含内部工具调用标记（<tool_call>、DeepSeek DSML 单/多竖线、Kimi 调用块）、
 * 泄漏思考标签（<think>）或安全标注标签（<ds_safety>）。
 * 作为 provider 收口与解析层的单一事实源，避免多处正则漂移。
 */
export const containsInternalToolOrThinkingMarkup = (text: string): boolean => {
  if (!text) {
    return false;
  }
  return INTERNAL_TOOL_OR_THINKING_MARKUP_REGEX.test(text);
};

const stripEmptyWrapperFences = (text: string): string =>
  text.replace(
    /^[ \t]{0,3}(`{3,}|~{3,})[ \t]*(?:xml|json|dsml|kimi)?[ \t]*\r?\n[ \t\r\n]*\1[ \t]*(?:\r?\n|$)/gim,
    '',
  );

/**
 * 剥离模型正文中残留的内部工具指令标记（<tool_call>、DeepSeek DSML 单/多竖线调用块、Kimi 调用块）、
 * 泄漏思考标签及 `<ds_safety>` 安全标注标签，防止原样展示给用户。
 */
export const stripInternalToolMarkup = (text: string): string => {
  if (!text) {
    return '';
  }

  let cleaned = stripLeakedThinkingMarkup(text);
  cleaned = stripProviderSafetyTags(cleaned);
  let removedAnyToolBlock = false;
  const stripBlocks = (nextBlocks: LinearPairedBlock[]): void => {
    if (nextBlocks.length > 0) {
      removedAnyToolBlock = true;
      cleaned = stripLinearRanges(cleaned, nextBlocks);
    }
  };
  stripBlocks(
    scanLinearPairedBlocks(cleaned, {
      openPrefixRegex: TOOL_CALL_OPEN_PREFIX_REGEX,
      hasClosingBracket: true,
      closeTagRegex: TOOL_CALL_CLOSE_TAG_REGEX,
      codeRanges: computeProtectedCodeRanges(cleaned, { excludeWrapperLangs: true }),
      outerFenceLangs: XML_JSON_OUTER_FENCE_LANGS,
    }),
  );
  stripBlocks(
    scanLinearPairedBlocks(cleaned, {
      openPrefixRegex: DSML_CALLS_OPEN_PREFIX_REGEX,
      hasClosingBracket: true,
      closeTagRegex: DSML_CALLS_CLOSE_GLOBAL_REGEX,
      codeRanges: computeProtectedCodeRanges(cleaned, { excludeWrapperLangs: true }),
      outerFenceLangs: XML_DSML_OUTER_FENCE_LANGS,
    }),
  );
  const afterDsmlInvoke = stripDsmlInvokeBlocks(cleaned);
  if (afterDsmlInvoke !== cleaned) {
    removedAnyToolBlock = true;
    cleaned = afterDsmlInvoke;
  }
  stripBlocks(
    scanLinearPairedBlocks(cleaned, {
      openPrefixRegex: KIMI_SECTION_OPEN_GLOBAL_REGEX,
      hasClosingBracket: false,
      closeTagRegex: KIMI_SECTION_CLOSE_GLOBAL_REGEX,
      codeRanges: computeProtectedCodeRanges(cleaned, { excludeWrapperLangs: true }),
      outerFenceLangs: XML_JSON_KIMI_OUTER_FENCE_LANGS,
    }),
  );
  stripBlocks(
    scanKimiSingleCalls(cleaned, computeProtectedCodeRanges(cleaned)) as unknown as LinearPairedBlock[],
  );
  stripBlocks(
    scanLinearPairedBlocks(cleaned, {
      openPrefixRegex: BARE_FUNCTION_CALLS_OPEN_PREFIX_REGEX,
      hasClosingBracket: true,
      closeTagRegex: BARE_FUNCTION_CALLS_CLOSE_GLOBAL_REGEX,
      codeRanges: computeProtectedCodeRanges(cleaned, { excludeWrapperLangs: true }),
      outerFenceLangs: XML_JSON_OUTER_FENCE_LANGS,
    }),
  );
  const afterBareInvoke = stripBareInvokeBlocks(cleaned);
  if (afterBareInvoke !== cleaned) {
    removedAnyToolBlock = true;
    cleaned = afterBareInvoke;
  }
  const unclosedIdx = findFirstUnclosedToolMarkupIndex(
    cleaned,
    computeProtectedCodeRanges(cleaned),
  );
  if (unclosedIdx >= 0) {
    cleaned = cleaned.slice(0, unclosedIdx);
    removedAnyToolBlock = true;
  }
  cleaned = stripTagWithAttrsOutsideCodeFences(cleaned, DSML_STRAY_OPEN_PREFIX_REGEX);
  cleaned = replaceOutsideCodeFences(cleaned, KIMI_STRAY_TAG_REGEX);
  cleaned = replaceOutsideCodeFences(cleaned, BARE_TOOL_STRAY_CLOSE_TAG_REGEX);
  if (removedAnyToolBlock) {
    cleaned = stripEmptyWrapperFences(cleaned);
  }
  return normalizeVisibleMarkupText(cleaned);
};

/**
 * 提取响应文本中的全部 <tool_call>...</tool_call>、DeepSeek DSML、Kimi 与裸 XML <invoke> 工具调用块，并返回去除标签后的可见文本。
 */
export const parseXmlToolCalls = (
  text: string,
  options?: ParseXmlToolCallsOptions,
): { visibleText: string; toolCalls: AgentToolCall[] } => {
  if (!text) {
    return { visibleText: '', toolCalls: [] };
  }

  const fenceOptions = options?.skipAllCodeFences
    ? { excludeWrapperLangs: false }
    : { excludeWrapperLangs: true };
  const allocateCallId = createToolCallIdAllocator(options);
  const toolCalls: AgentToolCall[] = [];
  const xmlCodeRanges = computeProtectedCodeRanges(text, fenceOptions);
  const xmlBlocks = scanLinearPairedBlocks(text, {
    openPrefixRegex: TOOL_CALL_OPEN_PREFIX_REGEX,
    hasClosingBracket: true,
    closeTagRegex: TOOL_CALL_CLOSE_TAG_REGEX,
    codeRanges: xmlCodeRanges,
    outerFenceLangs: XML_JSON_OUTER_FENCE_LANGS,
  });
  for (const block of xmlBlocks) {
    toolCalls.push(parseSingleXmlToolCallBlock(block.inner, allocateCallId('xml_call', toolCalls.length + 1)));
  }
  const visibleText = stripLinearRanges(text, xmlBlocks);

  const dsmlCodeRanges = computeProtectedCodeRanges(visibleText, fenceOptions);
  const dsmlBlocks = scanLinearPairedBlocks(visibleText, {
    openPrefixRegex: DSML_CALLS_OPEN_PREFIX_REGEX,
    hasClosingBracket: true,
    closeTagRegex: DSML_CALLS_CLOSE_GLOBAL_REGEX,
    codeRanges: dsmlCodeRanges,
    outerFenceLangs: XML_DSML_OUTER_FENCE_LANGS,
  });
  for (const block of dsmlBlocks) {
    parseDsmlInvokesFromContent(block.inner, toolCalls, allocateCallId, fenceOptions);
  }
  const afterDsmlVisible = stripLinearRanges(visibleText, dsmlBlocks);

  const afterDsmlCodeRanges = computeProtectedCodeRanges(afterDsmlVisible, fenceOptions);
  const strayDsmlOpenMatch = findFirstMatchOutsideCodeRanges(
    afterDsmlVisible,
    DSML_OPEN_TAG_REGEX,
    afterDsmlCodeRanges,
  );
  if (strayDsmlOpenMatch) {
    parseDsmlInvokesFromContent(afterDsmlVisible, toolCalls, allocateCallId, fenceOptions);
  }

  const kimiCodeRanges = computeProtectedCodeRanges(afterDsmlVisible, fenceOptions);
  const kimiBlocks = scanLinearPairedBlocks(afterDsmlVisible, {
    openPrefixRegex: KIMI_SECTION_OPEN_GLOBAL_REGEX,
    hasClosingBracket: false,
    closeTagRegex: KIMI_SECTION_CLOSE_GLOBAL_REGEX,
    codeRanges: kimiCodeRanges,
    outerFenceLangs: XML_JSON_KIMI_OUTER_FENCE_LANGS,
  });
  for (const block of kimiBlocks) {
    parseKimiInvokesFromContent(block.inner, toolCalls, allocateCallId, fenceOptions);
  }
  const afterKimiVisible = stripLinearRanges(afterDsmlVisible, kimiBlocks);

  const afterKimiCodeRanges = computeProtectedCodeRanges(afterKimiVisible, fenceOptions);
  const strayKimiSection = findFirstMatchOutsideCodeRanges(
    afterKimiVisible,
    KIMI_SECTION_OPEN_REGEX,
    afterKimiCodeRanges,
  );
  const strayKimiCall = findFirstMatchOutsideCodeRanges(
    afterKimiVisible,
    KIMI_CALL_OPEN_REGEX,
    afterKimiCodeRanges,
  );
  if (strayKimiSection || strayKimiCall) {
    parseKimiInvokesFromContent(afterKimiVisible, toolCalls, allocateCallId, fenceOptions);
  }

  const bareCodeRanges = computeProtectedCodeRanges(afterKimiVisible, fenceOptions);
  const bareBlocks = scanLinearPairedBlocks(afterKimiVisible, {
    openPrefixRegex: BARE_FUNCTION_CALLS_OPEN_PREFIX_REGEX,
    hasClosingBracket: true,
    closeTagRegex: BARE_FUNCTION_CALLS_CLOSE_GLOBAL_REGEX,
    codeRanges: bareCodeRanges,
    outerFenceLangs: XML_JSON_OUTER_FENCE_LANGS,
  });
  for (const block of bareBlocks) {
    parseBareInvokesFromContent(block.inner, toolCalls, allocateCallId, fenceOptions);
  }
  const afterBareVisible = stripLinearRanges(afterKimiVisible, bareBlocks);

  const strayBareMatch = findNextTagWithAttrs(
    BARE_INVOKE_OPEN_PREFIX_REGEX,
    afterBareVisible,
    0,
    (attrs) => BARE_INVOKE_NAME_ATTR_REGEX.test(attrs),
  );
  const strayBareCodeRanges = strayBareMatch
    ? computeProtectedCodeRanges(afterBareVisible, fenceOptions)
    : [];
  if (strayBareMatch && !isIndexInsideCodeFence(strayBareCodeRanges, strayBareMatch.start)) {
    parseBareInvokesFromContent(afterBareVisible, toolCalls, allocateCallId, fenceOptions);
  }

  const strippedVisible = stripInternalToolMarkup(afterBareVisible);
  return {
    visibleText: toolCalls.length > 0
      ? normalizeVisibleMarkupText(stripEmptyWrapperFences(strippedVisible))
      : strippedVisible,
    toolCalls,
  };
};

export interface XmlToolTagStreamFilter {
  push: (chunk: string) => void;
  flush: () => void;
}

export interface XmlToolTagStreamFilterOptions {
  /** 在代码块外遇到无开标签的孤立 `</think>` 时回调，便于上层同步清理已上屏的前置独白。 */
  onOrphanThinkClose?: () => void;
  /** 在代码块外解析到 `<think>...</think>` 或孤立 `</think>` 前的未上屏独白时转发至思考通道。 */
  onThinkDelta?: (chunk: string) => void;
}

// 复用模块顶部共享的 TOOL_FENCE_WRAPPER_LANGS 常量，确保批量解析与流式围栏策略同源。
const MAX_PENDING_FENCE_LOOKAHEAD = 128;

/**
 * 创建流式内部工具与思考标签过滤器：
 * - 维护 Markdown 围栏代码块态（``` 与 ~~~），代码块内原样透传（不误伤 `<think>` 示例）；
 * - 代码块外跨任意 chunk 切分过滤 `<tool_call>`、DSML、Kimi 及成对 `<think>...</think>`；
 * - 代码块外遇到孤立 `</think>` 时立即丢弃该标签及紧随前导空白，并回调 `onOrphanThinkClose`；
 * - 短缓冲包裹内部工具调用的外层代码围栏，命中工具标签时连同闭合围栏一并吞并，彻底消除空壳围栏。
 */
export const createXmlToolTagStreamFilter = (
  onVisibleDelta: (chunk: string) => void,
  options?: XmlToolTagStreamFilterOptions,
): XmlToolTagStreamFilter => {
  type ActiveMarkupKind =
    | 'xml'
    | 'dsml-calls'
    | 'dsml-invoke'
    | 'kimi-section'
    | 'kimi-single'
    | 'bare-function-calls'
    | 'bare-invoke'
    | 'think'
    | 'ds-safety';
  type ToolMarkupKind = Exclude<ActiveMarkupKind, 'think' | 'ds-safety'>;

  let buffer = '';
  let atLineStart = true;
  let lastEmittedChar = '';
  let hasEmittedVisibleText = false;
  let trimLeadingWhitespaceMode: 'none' | 'horizontal' | 'all' = 'none';
  let activeMarkupKind: ActiveMarkupKind | null = null;
  let insideDsmlParameter = false;
  let insideBareParameter = false;
  let thinkDepth = 0;
  let inlineCodeTickLen = 0;
  let inlineCodeSpanChars = 0;
  const MAX_INLINE_CODE_SPAN_CHARS = 120;
  let jsonBodyState = {
    awaitingStart: false,
    depth: 0,
    inString: false,
    escaped: false,
  };
  const resetJsonBodyState = (): void => {
    jsonBodyState = {
      awaitingStart: false,
      depth: 0,
      inString: false,
      escaped: false,
    };
  };
  const advanceJsonBody = (input: string): { consumed: number; finished: boolean; started: boolean } => {
    let i = 0;
    if (jsonBodyState.awaitingStart) {
      while (i < input.length && (input[i] === ' ' || input[i] === '\t' || input[i] === '\r' || input[i] === '\n')) {
        i += 1;
      }
      if (i >= input.length) {
        return { consumed: i, finished: false, started: false };
      }
      if (input[i] === '{') {
        jsonBodyState.awaitingStart = false;
        jsonBodyState.depth = 1;
        jsonBodyState.inString = false;
        jsonBodyState.escaped = false;
        i += 1;
      } else {
        jsonBodyState.awaitingStart = false;
        return { consumed: 0, finished: true, started: false };
      }
    }

    while (i < input.length && jsonBodyState.depth > 0) {
      const ch = input[i]!;
      i += 1;
      if (jsonBodyState.inString) {
        if (jsonBodyState.escaped) {
          jsonBodyState.escaped = false;
          continue;
        }
        if (ch === '\\') {
          jsonBodyState.escaped = true;
          continue;
        }
        if (ch === '"') {
          jsonBodyState.inString = false;
        }
        continue;
      }
      if (ch === '"') {
        jsonBodyState.inString = true;
        continue;
      }
      if (ch === '{') {
        jsonBodyState.depth += 1;
      } else if (ch === '}') {
        jsonBodyState.depth -= 1;
      }
    }

    return { consumed: i, finished: jsonBodyState.depth === 0, started: true };
  };
  let inCodeFence: {
    char: '`' | '~';
    len: number;
    lineBuf: string;
    lineState: 'start' | 'body';
  } | null = null;
  let pendingFence: {
    headerRaw: string;
    char: '`' | '~';
    len: number;
    bodyBuffer: string;
  } | null = null;
  let pendingClosingFenceForTool: {
    char: '`' | '~';
    len: number;
    swallowBuffer: string;
  } | null = null;

  const KIMI_OPEN_NAMES = [
    'tool_calls_section_begin',
    'tool_call_section_begin',
    'tool_call_begin',
  ];

  const KIMI_SECTION_CLOSE_NAMES = [
    'tool_calls_section_end',
    'tool_call_section_end',
  ];

  const KIMI_CALL_CLOSE_NAMES = [
    'tool_call_end',
  ];

  const emitVisible = (chunk: string): void => {
    if (!chunk) {
      return;
    }
    hasEmittedVisibleText = true;
    atLineStart = chunk.endsWith('\n');
    lastEmittedChar = chunk[chunk.length - 1] ?? '';
    onVisibleDelta(chunk);
  };

  const matchesPartialPipedToken = (
    tailLower: string,
    targetNames: readonly string[],
  ): boolean => {
    if (tailLower === '<') {
      return true;
    }
    const match = tailLower.match(/^<[｜|]{1,4}([a-z_]*)(?:[｜|]{1,4})?$/);
    if (!match) {
      return false;
    }
    const body = match[1] ?? '';
    const hasTrailingPipe = /[｜|]$/.test(tailLower) && body.length > 0;
    return targetNames.some((name) => (
      hasTrailingPipe ? body === name : name.startsWith(body)
    ));
  };

  const BARE_OPEN_TAG_NAMES = [
    'function_calls',
    'antml:function_calls',
    'invoke',
    'antml:invoke',
  ] as const;

  const BARE_CLOSE_TAG_NAMES = [
    'function_calls',
    'antml:function_calls',
    'invoke',
    'antml:invoke',
    'parameter',
    'antml:parameter',
    'result',
  ] as const;

  const BARE_INVOKE_INNER_TAG_NAMES = [
    'parameter',
    'antml:parameter',
    'invoke',
    'antml:invoke',
  ] as const;

  const isPartialBareToolOpenPrefix = (lower: string): boolean => {
    if (!lower.startsWith('<') || lower.includes('>')) {
      return false;
    }
    const body = lower.slice(1);
    if (!body) {
      return true;
    }
    const spaceIdx = body.search(/\s/);
    if (spaceIdx >= 0) {
      const tagName = body.slice(0, spaceIdx);
      return (BARE_OPEN_TAG_NAMES as readonly string[]).includes(tagName);
    }
    return BARE_OPEN_TAG_NAMES.some((name) => name.startsWith(body));
  };

  const isPartialBareToolStrayClosePrefix = (lower: string): boolean => {
    if (!lower.startsWith('</') || lower.includes('>')) {
      return false;
    }
    const body = lower.slice(2);
    const trimmed = body.trimEnd();
    if (!trimmed) {
      return body.length === 0;
    }
    return BARE_CLOSE_TAG_NAMES.some((name) =>
      body.length > trimmed.length ? name === trimmed : name.startsWith(trimmed),
    );
  };

  const isPartialToolOpenPrefix = (text: string): boolean => {
    if (!text.startsWith('<')) {
      return false;
    }
    const lower = text.toLowerCase();
    if (lower.length <= TOOL_CALL_OPEN_TAG.length && TOOL_CALL_OPEN_TAG.startsWith(lower)) {
      return true;
    }
    if (/^<tool_call(?:\s[^>]*)?$/i.test(lower)) {
      return true;
    }
    if (/^<[｜|]{1,4}(?:d(?:s(?:m(?:l(?:[｜|]{1,4}(?:\s*[a-z_]*)?)?)?)?)?)?$/i.test(lower)) {
      return true;
    }
    if (isPartialBareToolOpenPrefix(lower)) {
      return true;
    }
    return matchesPartialPipedToken(lower, KIMI_OPEN_NAMES);
  };

  const matchToolOpenAtStart = (
    text: string,
  ): { kind: ToolMarkupKind; length: number } | null => {
    const xmlMatch = /^<tool_call(?:\s[^>]*)?>/i.exec(text);
    if (xmlMatch) {
      return { kind: 'xml', length: xmlMatch[0].length };
    }
    const dsmlMatch = /^<[｜|]{1,4}DSML[｜|]{1,4}\s*(?:(?:(?:function|tool)_)?calls?|invoke)\b/i.exec(text);
    if (dsmlMatch) {
      const isInvokeOnly = /invoke$/i.test(dsmlMatch[0]);
      return {
        kind: isInvokeOnly ? 'dsml-invoke' : 'dsml-calls',
        length: dsmlMatch[0].length,
      };
    }
    const kimiSectionMatch = /^<[｜|]{1,4}tool_calls?_section_begin[｜|]{1,4}>/i.exec(text);
    if (kimiSectionMatch) {
      return { kind: 'kimi-section', length: kimiSectionMatch[0].length };
    }
    const kimiCallMatch = /^<[｜|]{1,4}tool_call_begin[｜|]{1,4}>/i.exec(text);
    if (kimiCallMatch) {
      return { kind: 'kimi-single', length: kimiCallMatch[0].length };
    }
    const bareCallsMatch = /^<(?:antml:)?function_calls\b[^>]*>/i.exec(text);
    if (bareCallsMatch) {
      return { kind: 'bare-function-calls', length: bareCallsMatch[0].length };
    }
    const bareInvokeMatch = /^<(?:antml:)?invoke\b[^>]*\bname\s*=\s*(?:"[^"]+"|'[^']+')[^>]*>/i.exec(text);
    if (bareInvokeMatch) {
      return { kind: 'bare-invoke', length: bareInvokeMatch[0].length };
    }
    return null;
  };

  const findPartialOpenTailStart = (candidateBuffer: string): number => {
    const lastLtIndex = candidateBuffer.lastIndexOf('<');
    if (lastLtIndex < 0) {
      return -1;
    }

    const tailLower = candidateBuffer.slice(lastLtIndex).toLowerCase();
    if (tailLower.length <= TOOL_CALL_OPEN_TAG.length && TOOL_CALL_OPEN_TAG.startsWith(tailLower)) {
      return lastLtIndex;
    }
    if (/^<tool_call(?:\s[^>]*)?$/i.test(tailLower)) {
      return lastLtIndex;
    }
    if (tailLower.length <= THINK_OPEN_TAG.length && THINK_OPEN_TAG.startsWith(tailLower)) {
      return lastLtIndex;
    }
    if (/^<think\s[^>]*$/i.test(tailLower)) {
      return lastLtIndex;
    }
    if (
      (tailLower.length < THINK_CLOSE_TAG.length && THINK_CLOSE_TAG.startsWith(tailLower))
      || /^<\/think\s*$/i.test(tailLower)
    ) {
      return lastLtIndex;
    }
    if (tailLower.length <= DS_SAFETY_OPEN_TAG.length && DS_SAFETY_OPEN_TAG.startsWith(tailLower)) {
      return lastLtIndex;
    }
    if (/^<ds_safety(?:\s[^>]*)?$/i.test(tailLower)) {
      return lastLtIndex;
    }
    if (
      (tailLower.length < DS_SAFETY_CLOSE_TAG.length && DS_SAFETY_CLOSE_TAG.startsWith(tailLower))
      || /^<\/ds_safety\s*$/i.test(tailLower)
    ) {
      return lastLtIndex;
    }
    // 兼容单/多全角或半角竖线的 DSML 开标签与孤立闭合标签跨 chunk 切分
    if (/^<[｜|]{1,4}(?:d(?:s(?:m(?:l(?:[｜|]{1,4}(?:\s*[a-z_]*)?)?)?)?)?)?$/i.test(tailLower)) {
      return lastLtIndex;
    }
    if (/^<\/(?:[｜|]{1,4}(?:d(?:s(?:m(?:l(?:[｜|]{0,4}[^>]*)?)?)?)?)?)?$/i.test(tailLower)) {
      return lastLtIndex;
    }
    if (matchesPartialPipedToken(tailLower, KIMI_OPEN_NAMES)) {
      return lastLtIndex;
    }
    if (isPartialBareToolOpenPrefix(tailLower) || isPartialBareToolStrayClosePrefix(tailLower)) {
      return lastLtIndex;
    }

    return -1;
  };

  const findEarliestCompleteFenceLine = (
    candidateBuffer: string,
    startsAtLineStart: boolean,
  ): {
    index: number;
    length: number;
    fenceChar: '`' | '~';
    fenceLen: number;
    info: string;
  } | null => {
    let lineStart = startsAtLineStart ? 0 : candidateBuffer.indexOf('\n') + 1;
    if (!startsAtLineStart && lineStart === 0) {
      return null;
    }

    while (lineStart < candidateBuffer.length) {
      const nlIdx = candidateBuffer.indexOf('\n', lineStart);
      if (nlIdx < 0) {
        break;
      }
      const lineText = candidateBuffer.slice(lineStart, nlIdx).replace(/\r$/, '');
      const match = OPENING_FENCE_LINE_REGEX.exec(lineText);
      if (match) {
        const marker = match[1] ?? '';
        const info = match[2] ?? '';
        const fenceChar = marker[0] as '`' | '~';
        if (fenceChar === '~' || !info.includes('`')) {
          return {
            index: lineStart,
            length: nlIdx + 1 - lineStart,
            fenceChar,
            fenceLen: marker.length,
            info,
          };
        }
      }
      lineStart = nlIdx + 1;
    }
    return null;
  };

  const findPartialFenceLineTailStart = (
    candidateBuffer: string,
    startsAtLineStart: boolean,
  ): number => {
    const lastNl = candidateBuffer.lastIndexOf('\n');
    let lineStart: number;
    if (lastNl >= 0) {
      lineStart = lastNl + 1;
    } else if (startsAtLineStart) {
      lineStart = 0;
    } else {
      return -1;
    }
    const tailLine = candidateBuffer.slice(lineStart);
    if (!tailLine) {
      return -1;
    }
    if (
      /^[ ]{1,3}$/.test(tailLine)
      || /^[ ]{0,3}(?:`{1,2}|~{1,2})$/.test(tailLine)
      || /^[ ]{0,3}`{3,}[^`\r\n]*\r?$/.test(tailLine)
      || /^[ ]{0,3}~{3,}[^\r\n]*\r?$/.test(tailLine)
    ) {
      return lineStart;
    }
    return -1;
  };

  const findPartialCloseTailStart = (
    candidateBuffer: string,
    kind: ActiveMarkupKind,
  ): number => {
    if (kind === 'kimi-section' || kind === 'kimi-single') {
      const lastLtIndex = candidateBuffer.lastIndexOf('<');
      if (lastLtIndex < 0) {
        return -1;
      }
      const tailLower = candidateBuffer.slice(lastLtIndex).toLowerCase();
      const targets = kind === 'kimi-section' ? KIMI_SECTION_CLOSE_NAMES : KIMI_CALL_CLOSE_NAMES;
      return matchesPartialPipedToken(tailLower, targets) ? lastLtIndex : -1;
    }

    if (kind === 'dsml-invoke' || kind === 'dsml-calls') {
      const lastLtIndex = candidateBuffer.lastIndexOf('<');
      if (lastLtIndex >= 0) {
        const tailLower = candidateBuffer.slice(lastLtIndex).toLowerCase();
        if (
          /^<\/(?:[｜|]{1,4}(?:d(?:s(?:m(?:l(?:[｜|]{0,4}[^>]*)?)?)?)?)?)?$/i.test(tailLower)
          || /^<[｜|]{0,4}(?:d(?:s(?:m(?:l(?:[｜|]{0,4}[^>]*)?)?)?)?)?$/i.test(tailLower)
        ) {
          return lastLtIndex;
        }
      }
      return -1;
    }

    if (kind === 'bare-invoke' || kind === 'bare-function-calls') {
      const lastLtIndex = candidateBuffer.lastIndexOf('<');
      if (lastLtIndex >= 0) {
        const tailLower = candidateBuffer.slice(lastLtIndex).toLowerCase();
        if (!tailLower.includes('>')) {
          const isClose = tailLower.startsWith('</');
          const body = tailLower.slice(isClose ? 2 : 1);
          if (!body) {
            return lastLtIndex;
          }
          const targets = kind === 'bare-function-calls'
            ? BARE_CLOSE_TAG_NAMES
            : BARE_INVOKE_INNER_TAG_NAMES;
          const spaceIdx = body.search(/\s/);
          if (spaceIdx >= 0) {
            const tagName = body.slice(0, spaceIdx);
            if ((targets as readonly string[]).includes(tagName)) {
              return lastLtIndex;
            }
          } else if (targets.some((name) => name.startsWith(body))) {
            return lastLtIndex;
          }
        }
      }
      return -1;
    }

    const lastClosePrefixIndex = candidateBuffer.lastIndexOf('</');
    if (lastClosePrefixIndex >= 0) {
      const tailLower = candidateBuffer.slice(lastClosePrefixIndex).toLowerCase();
      if (kind === 'xml') {
        if (tailLower.length < TOOL_CALL_CLOSE_TAG.length && TOOL_CALL_CLOSE_TAG.startsWith(tailLower)) {
          return lastClosePrefixIndex;
        }
      } else if (kind === 'think') {
        if (
          (tailLower.length < THINK_CLOSE_TAG.length && THINK_CLOSE_TAG.startsWith(tailLower))
          || /^<\/think\s*$/i.test(tailLower)
        ) {
          return lastClosePrefixIndex;
        }
      } else if (kind === 'ds-safety') {
        if (
          (tailLower.length < DS_SAFETY_CLOSE_TAG.length && DS_SAFETY_CLOSE_TAG.startsWith(tailLower))
          || /^<\/ds_safety\s*$/i.test(tailLower)
        ) {
          return lastClosePrefixIndex;
        }
      } else if (/^<\/(?:[｜|]{1,4}(?:d(?:s(?:m(?:l(?:[｜|]{0,4}[^>]*)?)?)?)?)?)?$/i.test(tailLower)) {
        return lastClosePrefixIndex;
      }
    }

    return candidateBuffer.endsWith('<') ? candidateBuffer.length - 1 : -1;
  };

  const drain = (isFlush: boolean): void => {
    for (;;) {
      // 1) 普通 Markdown 围栏代码块内：原样透传（不剥离 `<think>` 等代码示例），直到匹配闭合围栏。
      if (inCodeFence !== null) {
        if (!buffer) {
          if (isFlush && inCodeFence.lineBuf) {
            const tail = inCodeFence.lineBuf;
            const closesFence = isClosingFenceLine(
              tail.replace(/\r$/, ''),
              inCodeFence.char,
              inCodeFence.len,
            );
            inCodeFence.lineBuf = '';
            if (closesFence) {
              inCodeFence = null;
            }
            emitVisible(tail);
          }
          return;
        }

        if (inCodeFence.lineState === 'body') {
          const nlIdx = buffer.indexOf('\n');
          if (nlIdx >= 0) {
            const linePart = buffer.slice(0, nlIdx + 1);
            buffer = buffer.slice(nlIdx + 1);
            inCodeFence.lineState = 'start';
            emitVisible(linePart);
            continue;
          }
          const rest = buffer;
          buffer = '';
          emitVisible(rest);
          return;
        }

        let consumed = 0;
        let transitioned = false;
        while (consumed < buffer.length) {
          const ch = buffer[consumed]!;
          consumed += 1;
          inCodeFence.lineBuf += ch;
          if (ch === '\n') {
            const fullLine = inCodeFence.lineBuf;
            const trimmedLine = fullLine.slice(0, -1).replace(/\r$/, '');
            const closesFence = isClosingFenceLine(trimmedLine, inCodeFence.char, inCodeFence.len);
            inCodeFence.lineBuf = '';
            buffer = buffer.slice(consumed);
            if (closesFence) {
              inCodeFence = null;
            }
            emitVisible(fullLine);
            transitioned = true;
            break;
          }
          if (!couldBeClosingFencePrefix(inCodeFence.lineBuf, inCodeFence.char, inCodeFence.len)) {
            const fl = inCodeFence.lineBuf;
            inCodeFence.lineBuf = '';
            inCodeFence.lineState = 'body';
            buffer = buffer.slice(consumed);
            emitVisible(fl);
            transitioned = true;
            break;
          }
        }
        if (transitioned) {
          continue;
        }
        buffer = '';
        const fence = inCodeFence;
        if (isFlush && fence && fence.lineBuf) {
          const tail = fence.lineBuf;
          const closesFence = isClosingFenceLine(
            tail.replace(/\r$/, ''),
            fence.char,
            fence.len,
          );
          fence.lineBuf = '';
          if (closesFence) {
            inCodeFence = null;
          }
          emitVisible(tail);
        }
        return;
      }

      // 2) 短缓冲疑似包裹内部工具调用的围栏头（如 ```xml\n / ```json\n）
      if (pendingFence !== null) {
        if (buffer) {
          pendingFence.bodyBuffer += buffer;
          buffer = '';
        }
        const wsMatch = /^[ \t\r\n]*/.exec(pendingFence.bodyBuffer);
        const wsLen = wsMatch?.[0].length ?? 0;
        const rest = pendingFence.bodyBuffer.slice(wsLen);

        if (rest.length === 0) {
          if (isFlush || pendingFence.bodyBuffer.length > 64) {
            const { headerRaw, char, len, bodyBuffer } = pendingFence;
            pendingFence = null;
            emitVisible(headerRaw);
            inCodeFence = { char, len, lineBuf: '', lineState: 'start' };
            buffer = bodyBuffer;
            continue;
          }
          return;
        }

        const matchedTool = matchToolOpenAtStart(rest);
        if (matchedTool) {
          const { char, len } = pendingFence;
          pendingFence = null;
          activeMarkupKind = matchedTool.kind;
          insideDsmlParameter = false;
          insideBareParameter = false;
          resetJsonBodyState();
          if (matchedTool.kind === 'bare-invoke') {
            jsonBodyState.awaitingStart = true;
          }
          pendingClosingFenceForTool = { char, len, swallowBuffer: '' };
          buffer = rest.slice(matchedTool.length);
          continue;
        }

        if (
          !isFlush
          && pendingFence.bodyBuffer.length <= MAX_PENDING_FENCE_LOOKAHEAD
          && isPartialToolOpenPrefix(rest)
        ) {
          return;
        }

        // 确认是普通代码块：立即透传围栏头并切入代码块模式
        const { headerRaw, char, len, bodyBuffer } = pendingFence;
        pendingFence = null;
        emitVisible(headerRaw);
        inCodeFence = { char, len, lineBuf: '', lineState: 'start' };
        buffer = bodyBuffer;
        continue;
      }

      // 3) 内部工具块或成对 `<think>...</think>` 内部：丢弃直到匹配闭合标签
      if (activeMarkupKind !== null) {
        if (activeMarkupKind === 'xml') {
          const closeIndex = buffer.toLowerCase().indexOf(TOOL_CALL_CLOSE_TAG);
          if (closeIndex >= 0) {
            buffer = buffer.slice(closeIndex + TOOL_CALL_CLOSE_TAG.length);
            activeMarkupKind = null;
            continue;
          }
        } else if (activeMarkupKind === 'think') {
          const openMatch = THINK_OPEN_TAG_REGEX.exec(buffer);
          const closeMatch = THINK_CLOSE_TAG_REGEX.exec(buffer);
          if (openMatch && (!closeMatch || openMatch.index < closeMatch.index)) {
            const beforeOpen = buffer.slice(0, openMatch.index);
            if (beforeOpen) {
              options?.onThinkDelta?.(beforeOpen);
            }
            thinkDepth += 1;
            buffer = buffer.slice(openMatch.index + openMatch[0].length);
            continue;
          }
          if (closeMatch) {
            const beforeClose = buffer.slice(0, closeMatch.index);
            if (beforeClose) {
              options?.onThinkDelta?.(beforeClose);
            }
            thinkDepth = Math.max(0, thinkDepth - 1);
            buffer = buffer.slice(closeMatch.index + closeMatch[0].length);
            if (thinkDepth === 0) {
              activeMarkupKind = null;
              trimLeadingWhitespaceMode = hasEmittedVisibleText ? 'horizontal' : 'all';
            }
            continue;
          }
        } else if (activeMarkupKind === 'ds-safety') {
          const closeMatch = DS_SAFETY_CLOSE_TAG_REGEX.exec(buffer);
          if (closeMatch) {
            buffer = buffer.slice(closeMatch.index + closeMatch[0].length);
            activeMarkupKind = null;
            trimLeadingWhitespaceMode = hasEmittedVisibleText ? 'horizontal' : 'all';
            continue;
          }
        } else if (activeMarkupKind === 'dsml-calls') {
          if (jsonBodyState.depth > 0 || jsonBodyState.awaitingStart) {
            const stepped = advanceJsonBody(buffer);
            buffer = buffer.slice(stepped.consumed);
            if (!stepped.finished) {
              return;
            }
            if (stepped.started) {
              continue;
            }
          }
          if (insideDsmlParameter) {
            const paramCloseMatch = DSML_PARAMETER_CLOSE_SINGLE_REGEX.exec(buffer);
            if (paramCloseMatch) {
              buffer = buffer.slice(paramCloseMatch.index + paramCloseMatch[0].length);
              insideDsmlParameter = false;
              continue;
            }
          } else {
            const invokeOpenMatch = /<[｜|]{1,4}DSML[｜|]{1,4}\s*invoke\b[^>]*>/i.exec(buffer);
            const paramOpenMatch = DSML_PARAMETER_OPEN_SINGLE_REGEX.exec(buffer);
            const closeMatch = DSML_CALLS_CLOSE_TAG_REGEX.exec(buffer);
            if (
              invokeOpenMatch
              && (!paramOpenMatch || invokeOpenMatch.index < paramOpenMatch.index)
              && (!closeMatch || invokeOpenMatch.index < closeMatch.index)
            ) {
              buffer = buffer.slice(invokeOpenMatch.index + invokeOpenMatch[0].length);
              jsonBodyState.awaitingStart = true;
              continue;
            }
            if (paramOpenMatch && (!closeMatch || paramOpenMatch.index < closeMatch.index)) {
              buffer = buffer.slice(paramOpenMatch.index + paramOpenMatch[0].length);
              insideDsmlParameter = true;
              continue;
            }
            if (closeMatch) {
              buffer = buffer.slice(closeMatch.index + closeMatch[0].length);
              activeMarkupKind = null;
              resetJsonBodyState();
              continue;
            }
          }
        } else if (activeMarkupKind === 'dsml-invoke') {
          if (jsonBodyState.depth > 0 || jsonBodyState.awaitingStart) {
            const stepped = advanceJsonBody(buffer);
            buffer = buffer.slice(stepped.consumed);
            if (!stepped.finished) {
              return;
            }
            if (stepped.started) {
              continue;
            }
          }
          if (insideDsmlParameter) {
            const paramCloseMatch = DSML_PARAMETER_CLOSE_SINGLE_REGEX.exec(buffer);
            if (paramCloseMatch) {
              buffer = buffer.slice(paramCloseMatch.index + paramCloseMatch[0].length);
              insideDsmlParameter = false;
              continue;
            }
          } else {
            const paramOpenMatch = DSML_PARAMETER_OPEN_SINGLE_REGEX.exec(buffer);
            const invokeCloseMatch = DSML_INVOKE_CLOSE_TAG_REGEX.exec(buffer);
            if (paramOpenMatch && (!invokeCloseMatch || paramOpenMatch.index < invokeCloseMatch.index)) {
              buffer = buffer.slice(paramOpenMatch.index + paramOpenMatch[0].length);
              insideDsmlParameter = true;
              continue;
            }
            if (invokeCloseMatch) {
              buffer = buffer.slice(invokeCloseMatch.index + invokeCloseMatch[0].length);
              activeMarkupKind = null;
              resetJsonBodyState();
              continue;
            }
            // Wait until the opening <invoke ...> tag's closing '>' finishes so raw JSON after it is detected cleanly.
            const gtIndex = buffer.indexOf('>');
            if (gtIndex >= 0 && !buffer.slice(0, gtIndex).includes('<')) {
              buffer = buffer.slice(gtIndex + 1);
              jsonBodyState.awaitingStart = true;
              continue;
            }
          }
        } else if (activeMarkupKind === 'bare-function-calls') {
          if (jsonBodyState.depth > 0 || jsonBodyState.awaitingStart) {
            const stepped = advanceJsonBody(buffer);
            buffer = buffer.slice(stepped.consumed);
            if (!stepped.finished) {
              return;
            }
            if (stepped.started) {
              continue;
            }
          }
          if (insideBareParameter) {
            const paramCloseMatch = BARE_PARAMETER_CLOSE_SINGLE_REGEX.exec(buffer);
            if (paramCloseMatch) {
              buffer = buffer.slice(paramCloseMatch.index + paramCloseMatch[0].length);
              insideBareParameter = false;
              continue;
            }
          } else {
            const invokeOpenMatch = BARE_INVOKE_OPEN_SINGLE_REGEX.exec(buffer);
            const paramOpenMatch = BARE_PARAMETER_OPEN_SINGLE_REGEX.exec(buffer);
            const closeMatch = BARE_FUNCTION_CALLS_CLOSE_TAG_REGEX.exec(buffer);
            if (
              invokeOpenMatch
              && (!paramOpenMatch || invokeOpenMatch.index < paramOpenMatch.index)
              && (!closeMatch || invokeOpenMatch.index < closeMatch.index)
            ) {
              buffer = buffer.slice(invokeOpenMatch.index + invokeOpenMatch[0].length);
              jsonBodyState.awaitingStart = true;
              continue;
            }
            if (paramOpenMatch && (!closeMatch || paramOpenMatch.index < closeMatch.index)) {
              buffer = buffer.slice(paramOpenMatch.index + paramOpenMatch[0].length);
              insideBareParameter = true;
              continue;
            }
            if (closeMatch) {
              buffer = buffer.slice(closeMatch.index + closeMatch[0].length);
              activeMarkupKind = null;
              resetJsonBodyState();
              continue;
            }
          }
        } else if (activeMarkupKind === 'bare-invoke') {
          if (jsonBodyState.depth > 0 || jsonBodyState.awaitingStart) {
            const stepped = advanceJsonBody(buffer);
            buffer = buffer.slice(stepped.consumed);
            if (!stepped.finished) {
              return;
            }
            if (stepped.started) {
              continue;
            }
          }
          if (insideBareParameter) {
            const paramCloseMatch = BARE_PARAMETER_CLOSE_SINGLE_REGEX.exec(buffer);
            if (paramCloseMatch) {
              buffer = buffer.slice(paramCloseMatch.index + paramCloseMatch[0].length);
              insideBareParameter = false;
              continue;
            }
          } else {
            const paramOpenMatch = BARE_PARAMETER_OPEN_SINGLE_REGEX.exec(buffer);
            const invokeCloseMatch = BARE_INVOKE_CLOSE_TAG_REGEX.exec(buffer);
            if (paramOpenMatch && (!invokeCloseMatch || paramOpenMatch.index < invokeCloseMatch.index)) {
              buffer = buffer.slice(paramOpenMatch.index + paramOpenMatch[0].length);
              insideBareParameter = true;
              continue;
            }
            if (invokeCloseMatch) {
              buffer = buffer.slice(invokeCloseMatch.index + invokeCloseMatch[0].length);
              activeMarkupKind = null;
              resetJsonBodyState();
              continue;
            }
          }
        } else if (activeMarkupKind === 'kimi-section') {
          const closeMatch = KIMI_SECTION_CLOSE_REGEX.exec(buffer);
          if (closeMatch) {
            buffer = buffer.slice(closeMatch.index + closeMatch[0].length);
            activeMarkupKind = null;
            continue;
          }
        } else {
          const closeMatch = KIMI_CALL_CLOSE_REGEX.exec(buffer);
          if (closeMatch) {
            buffer = buffer.slice(closeMatch.index + closeMatch[0].length);
            activeMarkupKind = null;
            continue;
          }
        }

        if (isFlush) {
          if (activeMarkupKind === 'think' && buffer) {
            options?.onThinkDelta?.(buffer);
          }
          // 未闭合的内部调用/思考标签在流结束时丢弃残留缓冲区，避免把内部指令残片吐给用户界面。
          buffer = '';
          pendingClosingFenceForTool = null;
          return;
        }

        const partialCloseStart = findPartialCloseTailStart(buffer, activeMarkupKind);
        if (activeMarkupKind === 'think') {
          const lower = buffer.toLowerCase();
          const lastLt = lower.lastIndexOf('<');
          const partialOpenStart =
            lastLt >= 0 && ('<think>'.startsWith(lower.slice(lastLt)) || /^<think\b/.test(lower.slice(lastLt)))
              ? lastLt
              : -1;
          const keepStart =
            partialCloseStart >= 0 && partialOpenStart >= 0
              ? Math.min(partialCloseStart, partialOpenStart)
              : partialCloseStart >= 0
                ? partialCloseStart
                : partialOpenStart;
          const safeChunk = keepStart >= 0 ? buffer.slice(0, keepStart) : buffer;
          if (safeChunk) {
            options?.onThinkDelta?.(safeChunk);
          }
          buffer = keepStart >= 0 ? buffer.slice(keepStart) : '';
          return;
        }
        buffer = partialCloseStart >= 0 ? buffer.slice(partialCloseStart) : '';
        return;
      }

      // 4) 工具块闭合后吞并配对的外层闭合围栏（如 ```），避免残留空壳代码块
      if (pendingClosingFenceForTool !== null) {
        if (buffer) {
          pendingClosingFenceForTool.swallowBuffer += buffer;
          buffer = '';
        }
        const sb = pendingClosingFenceForTool.swallowBuffer;
        const wsMatch = /^[ \t\r\n]*/.exec(sb);
        const wsLen = wsMatch?.[0].length ?? 0;
        const rest = sb.slice(wsLen);

        if (rest.length === 0) {
          if (isFlush) {
            pendingClosingFenceForTool = null;
            return;
          }
          if (sb.length > 64) {
            pendingClosingFenceForTool = null;
            buffer = sb;
            continue;
          }
          return;
        }

        // 同一围栏内紧跟第二个工具调用块时继续吞并
        const chainedTool = matchToolOpenAtStart(rest);
        if (chainedTool) {
          pendingClosingFenceForTool.swallowBuffer = '';
          activeMarkupKind = chainedTool.kind;
          insideDsmlParameter = false;
          insideBareParameter = false;
          resetJsonBodyState();
          if (chainedTool.kind === 'bare-invoke') {
            jsonBodyState.awaitingStart = true;
          }
          buffer = rest.slice(chainedTool.length);
          continue;
        }
        if (
          !isFlush
          && sb.length <= MAX_PENDING_FENCE_LOOKAHEAD
          && isPartialToolOpenPrefix(rest)
        ) {
          return;
        }

        const nlIdx = rest.indexOf('\n');
        if (nlIdx >= 0) {
          const candidateLine = rest.slice(0, nlIdx).replace(/\r$/, '');
          if (
            isClosingFenceLine(
              candidateLine,
              pendingClosingFenceForTool.char,
              pendingClosingFenceForTool.len,
            )
          ) {
            buffer = hasEmittedVisibleText ? rest.slice(nlIdx) : rest.slice(nlIdx + 1);
            pendingClosingFenceForTool = null;
            atLineStart = true;
            continue;
          }
        } else if (isFlush) {
          if (
            isClosingFenceLine(
              rest.replace(/\r$/, ''),
              pendingClosingFenceForTool.char,
              pendingClosingFenceForTool.len,
            )
          ) {
            pendingClosingFenceForTool = null;
            atLineStart = true;
            return;
          }
        } else if (
          couldBeClosingFencePrefix(
            rest,
            pendingClosingFenceForTool.char,
            pendingClosingFenceForTool.len,
          )
        ) {
          return;
        }

        // 未命中闭合围栏（模型省略闭合或直接续写正文）：恢复原样进入正常扫描
        pendingClosingFenceForTool = null;
        buffer = sb;
        continue;
      }

      // 5) 清理刚剥离 `<think>...</think>` 或孤立 `</think>` 后紧随的前导空白
      if (trimLeadingWhitespaceMode !== 'none') {
        if (!buffer) {
          if (isFlush) {
            trimLeadingWhitespaceMode = 'none';
          }
          return;
        }
        const stripped = trimLeadingWhitespaceMode === 'all'
          ? buffer.replace(/^[ \t\r\n]+/, '')
          : buffer.replace(/^[ \t]+/, '');
        buffer = stripped;
        if (!buffer) {
          if (isFlush) {
            trimLeadingWhitespaceMode = 'none';
          }
          return;
        }
        trimLeadingWhitespaceMode = 'none';
      }

      // 5.5) 行内反引号代码跨度（`...` / ``...``）内原样透传，防止 `` `</think>` `` 触发孤立闭合清空回复；
      //      单反引号跨行、遇代码围栏起点或超长未闭合时自动复位，避免内部标签长期失滤。
      if (inlineCodeTickLen > 0) {
        if (!buffer) {
          return;
        }
        const fenceLineInside = findEarliestCompleteFenceLine(buffer, atLineStart);
        const newlineMatch = inlineCodeTickLen === 1
          ? /\r?\n/.exec(buffer)
          : /\r?\n[ \t]*\r?\n/.exec(buffer);
        const tickMatch = /`+/.exec(buffer);

        const resetCandidates: Array<{ kind: 'fence' | 'newline' | 'tick'; index: number; length: number }> = [];
        if (fenceLineInside) {
          resetCandidates.push({ kind: 'fence', index: fenceLineInside.index, length: 0 });
        }
        if (newlineMatch) {
          resetCandidates.push({ kind: 'newline', index: newlineMatch.index, length: newlineMatch[0].length });
        }
        if (tickMatch) {
          resetCandidates.push({ kind: 'tick', index: tickMatch.index, length: tickMatch[0].length });
        }
        resetCandidates.sort((a, b) => a.index - b.index);
        const firstHit = resetCandidates[0];

        if (firstHit) {
          if (firstHit.kind === 'fence') {
            if (firstHit.index > 0) {
              emitVisible(buffer.slice(0, firstHit.index));
              buffer = buffer.slice(firstHit.index);
            }
            inlineCodeTickLen = 0;
            inlineCodeSpanChars = 0;
            continue;
          }
          if (firstHit.kind === 'newline') {
            const emitEnd = firstHit.index + firstHit.length;
            emitVisible(buffer.slice(0, emitEnd));
            buffer = buffer.slice(emitEnd);
            inlineCodeTickLen = 0;
            inlineCodeSpanChars = 0;
            continue;
          }
          const runEnd = firstHit.index + firstHit.length;
          if (!isFlush && runEnd === buffer.length) {
            emitVisible(buffer.slice(0, firstHit.index));
            buffer = buffer.slice(firstHit.index);
            return;
          }
          emitVisible(buffer.slice(0, runEnd));
          buffer = buffer.slice(runEnd);
          inlineCodeSpanChars += runEnd;
          if (firstHit.length === inlineCodeTickLen || inlineCodeSpanChars > MAX_INLINE_CODE_SPAN_CHARS) {
            inlineCodeTickLen = 0;
            inlineCodeSpanChars = 0;
          }
          continue;
        }
        if (!isFlush) {
          const trailingNewlineMatch = /\r?\n[ \t]*\r?$/.exec(buffer);
          if (trailingNewlineMatch) {
            emitVisible(buffer.slice(0, trailingNewlineMatch.index));
            buffer = buffer.slice(trailingNewlineMatch.index);
            return;
          }
        }
        const remaining = MAX_INLINE_CODE_SPAN_CHARS - inlineCodeSpanChars;
        if (remaining <= 0) {
          inlineCodeTickLen = 0;
          inlineCodeSpanChars = 0;
          continue;
        }
        if (buffer.length > remaining) {
          emitVisible(buffer.slice(0, remaining));
          buffer = buffer.slice(remaining);
          inlineCodeTickLen = 0;
          inlineCodeSpanChars = 0;
          continue;
        }
        inlineCodeSpanChars += buffer.length;
        emitVisible(buffer);
        buffer = '';
        if (inlineCodeSpanChars >= MAX_INLINE_CODE_SPAN_CHARS) {
          inlineCodeTickLen = 0;
          inlineCodeSpanChars = 0;
        }
        return;
      }

      // 6) 正常非代码块流式扫描
      const candidates: Array<
        | {
            kind:
              | 'xml'
              | 'dsml-calls'
              | 'dsml-invoke'
              | 'dsml-stray-close'
              | 'kimi-section'
              | 'kimi-single'
              | 'bare-function-calls'
              | 'bare-invoke'
              | 'bare-stray-close'
              | 'think'
              | 'orphan-think-close'
              | 'ds-safety'
              | 'ds-safety-stray-close'
              | 'inline-backtick';
            index: number;
            length: number;
          }
        | {
            kind: 'code-fence';
            index: number;
            length: number;
            fenceChar: '`' | '~';
            fenceLen: number;
            info: string;
          }
      > = [];

      const xmlOpenMatch = TOOL_CALL_OPEN_REGEX.exec(buffer);
      if (xmlOpenMatch) {
        candidates.push({ kind: 'xml', index: xmlOpenMatch.index, length: xmlOpenMatch[0].length });
      }
      const dsmlOpenMatch = DSML_OPEN_TAG_REGEX.exec(buffer);
      if (dsmlOpenMatch) {
        const isInvokeOnly = /invoke$/i.test(dsmlOpenMatch[0]);
        candidates.push({
          kind: isInvokeOnly ? 'dsml-invoke' : 'dsml-calls',
          index: dsmlOpenMatch.index,
          length: dsmlOpenMatch[0].length,
        });
      }
      const dsmlStrayCloseMatch = DSML_STRAY_CLOSE_TAG_REGEX.exec(buffer);
      if (dsmlStrayCloseMatch) {
        candidates.push({
          kind: 'dsml-stray-close',
          index: dsmlStrayCloseMatch.index,
          length: dsmlStrayCloseMatch[0].length,
        });
      }
      const kimiSectionMatch = KIMI_SECTION_OPEN_REGEX.exec(buffer);
      if (kimiSectionMatch) {
        candidates.push({ kind: 'kimi-section', index: kimiSectionMatch.index, length: kimiSectionMatch[0].length });
      }
      const kimiSingleMatch = KIMI_CALL_OPEN_REGEX.exec(buffer);
      if (kimiSingleMatch) {
        candidates.push({ kind: 'kimi-single', index: kimiSingleMatch.index, length: kimiSingleMatch[0].length });
      }
      const bareCallsOpenMatch = BARE_FUNCTION_CALLS_OPEN_TAG_REGEX.exec(buffer);
      if (bareCallsOpenMatch) {
        candidates.push({
          kind: 'bare-function-calls',
          index: bareCallsOpenMatch.index,
          length: bareCallsOpenMatch[0].length,
        });
      }
      const bareInvokeOpenMatch = BARE_INVOKE_OPEN_SINGLE_REGEX.exec(buffer);
      if (bareInvokeOpenMatch) {
        candidates.push({
          kind: 'bare-invoke',
          index: bareInvokeOpenMatch.index,
          length: bareInvokeOpenMatch[0].length,
        });
      }
      const bareStrayCloseMatch = BARE_TOOL_STRAY_CLOSE_SINGLE_REGEX.exec(buffer);
      if (bareStrayCloseMatch) {
        candidates.push({
          kind: 'bare-stray-close',
          index: bareStrayCloseMatch.index,
          length: bareStrayCloseMatch[0].length,
        });
      }
      const thinkOpenMatch = THINK_OPEN_TAG_REGEX.exec(buffer);
      if (thinkOpenMatch) {
        candidates.push({ kind: 'think', index: thinkOpenMatch.index, length: thinkOpenMatch[0].length });
      }
      const orphanThinkCloseMatch = THINK_CLOSE_TAG_REGEX.exec(buffer);
      if (orphanThinkCloseMatch) {
        candidates.push({
          kind: 'orphan-think-close',
          index: orphanThinkCloseMatch.index,
          length: orphanThinkCloseMatch[0].length,
        });
      }
      const dsSafetyOpenMatch = DS_SAFETY_OPEN_TAG_REGEX.exec(buffer);
      if (dsSafetyOpenMatch) {
        candidates.push({
          kind: 'ds-safety',
          index: dsSafetyOpenMatch.index,
          length: dsSafetyOpenMatch[0].length,
        });
      }
      const dsSafetyStrayCloseMatch = DS_SAFETY_CLOSE_TAG_REGEX.exec(buffer);
      if (dsSafetyStrayCloseMatch) {
        candidates.push({
          kind: 'ds-safety-stray-close',
          index: dsSafetyStrayCloseMatch.index,
          length: dsSafetyStrayCloseMatch[0].length,
        });
      }
      const fenceLineMatch = findEarliestCompleteFenceLine(buffer, atLineStart);
      if (fenceLineMatch) {
        candidates.push({
          kind: 'code-fence',
          index: fenceLineMatch.index,
          length: fenceLineMatch.length,
          fenceChar: fenceLineMatch.fenceChar,
          fenceLen: fenceLineMatch.fenceLen,
          info: fenceLineMatch.info,
        });
      }
      const partialFenceForTick = findPartialFenceLineTailStart(buffer, atLineStart);
      const inlineTickMatch = /`+/.exec(buffer);
      if (inlineTickMatch) {
        const tickEnd = inlineTickMatch.index + inlineTickMatch[0].length;
        const isFenceHeaderTick =
          (fenceLineMatch && inlineTickMatch.index >= fenceLineMatch.index && inlineTickMatch.index < fenceLineMatch.index + fenceLineMatch.length)
          || (partialFenceForTick >= 0 && inlineTickMatch.index >= partialFenceForTick);
        if (!isFenceHeaderTick && (isFlush || tickEnd < buffer.length)) {
          candidates.push({
            kind: 'inline-backtick',
            index: inlineTickMatch.index,
            length: inlineTickMatch[0].length,
          });
        }
      }

      candidates.sort((a, b) => a.index - b.index);
      const earliest = candidates[0];

      if (earliest) {
        if (earliest.kind === 'inline-backtick') {
          emitVisible(buffer.slice(0, earliest.index + earliest.length));
          buffer = buffer.slice(earliest.index + earliest.length);
          inlineCodeTickLen = earliest.length;
          inlineCodeSpanChars = 0;
          continue;
        }

        if (earliest.kind === 'orphan-think-close') {
          // 引号内提及的 "</think>" / '</think>'（含跨 chunk 切分）视为普通文本透传，避免误清空此前回复。
          const closeEnd = earliest.index + earliest.length;
          const prevChar = earliest.index > 0 ? buffer[earliest.index - 1] : lastEmittedChar;
          if (!isFlush && closeEnd === buffer.length && (prevChar === '"' || prevChar === "'" || prevChar === '“' || prevChar === '`')) {
            const prefix = buffer.slice(0, earliest.index);
            if (prefix) {
              emitVisible(prefix);
              buffer = buffer.slice(earliest.index);
            }
            return;
          }
          const nextChar = closeEnd < buffer.length ? buffer[closeEnd] : '';
          const quotedOrphan =
            (prevChar === '"' && nextChar === '"')
            || (prevChar === "'" && nextChar === "'")
            || (prevChar === '“' && nextChar === '”')
            || (prevChar === '`' && nextChar === '`');
          if (quotedOrphan) {
            emitVisible(buffer.slice(0, closeEnd));
            buffer = buffer.slice(closeEnd);
            continue;
          }
          // 孤立闭合 `</think>`：丢弃当前缓冲区内前置独白与闭合标签及紧随前导空白，
          // 先通知上层把已上屏前置独白转送思考区并清理正文，再补转未上屏的前置独白片段。
          const droppedPrefix = buffer.slice(0, earliest.index);
          buffer = buffer.slice(closeEnd);
          hasEmittedVisibleText = false;
          atLineStart = true;
          lastEmittedChar = '';
          trimLeadingWhitespaceMode = 'all';
          options?.onOrphanThinkClose?.();
          if (droppedPrefix) {
            options?.onThinkDelta?.(droppedPrefix);
          }
          continue;
        }

        const visibleBefore = buffer.slice(0, earliest.index);
        if (visibleBefore) {
          emitVisible(visibleBefore);
        }

        if (earliest.kind === 'code-fence') {
          const headerRaw = buffer.slice(earliest.index, earliest.index + earliest.length);
          buffer = buffer.slice(earliest.index + earliest.length);
          const lang = earliest.info.trim().split(/\s+/)[0]?.toLowerCase() ?? '';
          if (TOOL_FENCE_WRAPPER_LANGS.has(lang)) {
            pendingFence = {
              headerRaw,
              char: earliest.fenceChar,
              len: earliest.fenceLen,
              bodyBuffer: '',
            };
          } else {
            emitVisible(headerRaw);
            inCodeFence = {
              char: earliest.fenceChar,
              len: earliest.fenceLen,
              lineBuf: '',
              lineState: 'start',
            };
          }
          continue;
        }

        buffer = buffer.slice(earliest.index + earliest.length);
        if (
          earliest.kind !== 'dsml-stray-close'
          && earliest.kind !== 'ds-safety-stray-close'
          && earliest.kind !== 'bare-stray-close'
        ) {
          activeMarkupKind = earliest.kind;
          thinkDepth = earliest.kind === 'think' ? 1 : 0;
          insideDsmlParameter = false;
          insideBareParameter = false;
          resetJsonBodyState();
          if (earliest.kind === 'bare-invoke') {
            jsonBodyState.awaitingStart = true;
          }
        }
        continue;
      }

      if (isFlush) {
        if (buffer) {
          emitVisible(buffer);
          buffer = '';
        }
        return;
      }

      const partialTagStart = findPartialOpenTailStart(buffer);
      const partialFenceStart = findPartialFenceLineTailStart(buffer, atLineStart);
      const trailingBacktickMatch = /`+$/.exec(buffer);
      const partialTickStart = trailingBacktickMatch ? trailingBacktickMatch.index : -1;
      let holdStart = -1;
      for (const candidateStart of [partialTagStart, partialFenceStart, partialTickStart]) {
        if (candidateStart >= 0 && (holdStart < 0 || candidateStart < holdStart)) {
          holdStart = candidateStart;
        }
      }

      if (holdStart >= 0) {
        const safePrefix = buffer.slice(0, holdStart);
        if (safePrefix) {
          emitVisible(safePrefix);
        }
        buffer = buffer.slice(holdStart);
      } else if (buffer) {
        emitVisible(buffer);
        buffer = '';
      }
      return;
    }
  };

  return {
    push: (chunk: string) => {
      if (!chunk) {
        return;
      }
      buffer += chunk;
      drain(false);
    },
    flush: () => {
      drain(true);
    },
  };
};

/**
 * 统一模型标签流式过滤器别名（同时过滤 `<tool_call>`、DSML、Kimi、`<think>` 与 `<ds_safety>`），
 * 供上层运行循环避免重复叠加多套流式标签过滤器。
 */
export const createUnifiedModelTagStreamFilter = createXmlToolTagStreamFilter;

const escapeXmlAttribute = (value: string): string =>
  value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');

const escapeToolResultBoundaryTags = (content: string): string =>
  content.replace(/<(\/?tool_result)\b/gi, '&lt;$1');

export const formatXmlToolResultMessage = (
  toolName: string,
  content: string,
): string => {
  const safeName = escapeXmlAttribute(toolName);
  const safeContent = escapeToolResultBoundaryTags(content);
  return `<tool_result name="${safeName}">${safeContent}</tool_result>`;
};
