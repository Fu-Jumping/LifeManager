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
const TOOL_CALL_BLOCK_REGEX = /(?:```|~~~)(?:xml|json)?\s*<tool_call\b[^>]*>([\s\S]*?)<\/tool_call>\s*(?:```|~~~)|<tool_call\b[^>]*>([\s\S]*?)<\/tool_call>/gi;
const DSML_CALLS_BLOCK_REGEX = /(?:```|~~~)(?:xml|dsml)?\s*<[｜|]{1,4}DSML[｜|]{1,4}\s*(?:(?:function|tool)_)?calls?\b[^>]*>([\s\S]*?)<\/[｜|]{1,4}DSML[｜|]{1,4}\s*(?:(?:function|tool)_)?calls?\s*>\s*(?:```|~~~)|<[｜|]{1,4}DSML[｜|]{1,4}\s*(?:(?:function|tool)_)?calls?\b[^>]*>([\s\S]*?)<\/[｜|]{1,4}DSML[｜|]{1,4}\s*(?:(?:function|tool)_)?calls?\s*>/gi;
const DSML_INVOKE_OPEN_TAG_REGEX = /<[｜|]{1,4}DSML[｜|]{1,4}\s*invoke\b([^>]*)>/gi;
const DSML_INVOKE_CLOSE_GLOBAL_REGEX = /<\/[｜|]{1,4}DSML[｜|]{1,4}\s*invoke\s*>/gi;
const DSML_PARAMETER_OPEN_TAG_REGEX = /<[｜|]{1,4}DSML[｜|]{1,4}\s*parameter\b[^>]*>/gi;
const DSML_PARAMETER_CLOSE_TAG_REGEX = /<\/[｜|]{1,4}DSML[｜|]{1,4}\s*parameter\s*>/gi;
const DSML_PARAMETER_OPEN_SINGLE_REGEX = /<[｜|]{1,4}DSML[｜|]{1,4}\s*parameter\b[^>]*>/i;
const DSML_PARAMETER_CLOSE_SINGLE_REGEX = /<\/[｜|]{1,4}DSML[｜|]{1,4}\s*parameter\s*>/i;
const DSML_PARAMETER_REGEX = /<[｜|]{1,4}DSML[｜|]{1,4}\s*parameter\b([^>]*)>([\s\S]*?)<\/[｜|]{1,4}DSML[｜|]{1,4}\s*parameter\s*>/gi;
const DSML_OPEN_TAG_REGEX = /<[｜|]{1,4}DSML[｜|]{1,4}\s*(?:(?:(?:function|tool)_)?calls?|invoke)\b/i;
const DSML_CALLS_CLOSE_TAG_REGEX = /<\/[｜|]{1,4}DSML[｜|]{1,4}\s*(?:(?:function|tool)_)?calls?\s*>/i;
const DSML_INVOKE_CLOSE_TAG_REGEX = /<\/[｜|]{1,4}DSML[｜|]{1,4}\s*invoke\s*>/i;
const DSML_STRAY_TAG_REGEX = /<\/?[｜|]{1,4}DSML[｜|]{1,4}[^>]*>/gi;
const DSML_STRAY_CLOSE_TAG_REGEX = /<\/[｜|]{1,4}DSML[｜|]{1,4}[^>]*>/i;
const KIMI_CALLS_BLOCK_REGEX = /(?:```|~~~)(?:xml|json|kimi)?\s*<[｜|]{1,4}tool_calls?_section_begin[｜|]{1,4}>([\s\S]*?)<[｜|]{1,4}tool_calls?_section_end[｜|]{1,4}>\s*(?:```|~~~)|<[｜|]{1,4}tool_calls?_section_begin[｜|]{1,4}>([\s\S]*?)<[｜|]{1,4}tool_calls?_section_end[｜|]{1,4}>/gi;
const KIMI_SINGLE_CALL_REGEX = /<[｜|]{1,4}tool_call_begin[｜|]{1,4}>([^<\n]+?)<[｜|]{1,4}tool_call_argument_begin[｜|]{1,4}>([\s\S]*?)<[｜|]{1,4}tool_call_end[｜|]{1,4}>/gi;
const KIMI_SECTION_OPEN_REGEX = /<[｜|]{1,4}tool_calls?_section_begin[｜|]{1,4}>/i;
const KIMI_SECTION_CLOSE_REGEX = /<[｜|]{1,4}tool_calls?_section_end[｜|]{1,4}>/i;
const KIMI_CALL_OPEN_REGEX = /<[｜|]{1,4}tool_call_begin[｜|]{1,4}>/i;
const KIMI_CALL_CLOSE_REGEX = /<[｜|]{1,4}tool_call_end[｜|]{1,4}>/i;
const KIMI_STRAY_TAG_REGEX = /<[｜|]{1,4}tool_call(?:s?_section|_argument)?_(?:begin|end)[｜|]{1,4}>/gi;
const BARE_FUNCTION_CALLS_BLOCK_REGEX = /(?:```|~~~)(?:xml|json)?\s*<(?:antml:)?function_calls\b[^>]*>([\s\S]*?)<\/(?:antml:)?function_calls\s*>\s*(?:```|~~~)|<(?:antml:)?function_calls\b[^>]*>([\s\S]*?)<\/(?:antml:)?function_calls\s*>/gi;
const BARE_INVOKE_OPEN_TAG_REGEX = /<(?:antml:)?invoke\b([^>]*\bname\s*=\s*(?:"[^"]+"|'[^']+')[^>]*)>/gi;
const BARE_INVOKE_CLOSE_GLOBAL_REGEX = /<\/(?:antml:)?invoke\s*>/gi;
const BARE_PARAMETER_OPEN_TAG_REGEX = /<(?:antml:)?parameter\b[^>]*>/gi;
const BARE_PARAMETER_CLOSE_TAG_REGEX = /<\/(?:antml:)?parameter\s*>/gi;
const BARE_PARAMETER_OPEN_SINGLE_REGEX = /<(?:antml:)?parameter\b[^>]*>/i;
const BARE_PARAMETER_CLOSE_SINGLE_REGEX = /<\/(?:antml:)?parameter\s*>/i;
const BARE_PARAMETER_REGEX = /<(?:antml:)?parameter\b([^>]*)>([\s\S]*?)<\/(?:antml:)?parameter\s*>/gi;
const BARE_FUNCTION_CALLS_OPEN_TAG_REGEX = /<(?:antml:)?function_calls\b[^>]*>/i;
const BARE_FUNCTION_CALLS_CLOSE_TAG_REGEX = /<\/(?:antml:)?function_calls\s*>/i;
const BARE_INVOKE_OPEN_SINGLE_REGEX = /<(?:antml:)?invoke\b[^>]*\bname\s*=\s*(?:"[^"]+"|'[^']+')[^>]*>/i;
const BARE_INVOKE_CLOSE_TAG_REGEX = /<\/(?:antml:)?invoke\s*>/i;
const BARE_TOOL_STRAY_CLOSE_TAG_REGEX = /<\/(?:(?:antml:)?function_calls|(?:antml:)?invoke|(?:antml:)?parameter|result)\s*>/gi;
const BARE_TOOL_STRAY_CLOSE_SINGLE_REGEX = /<\/(?:(?:antml:)?function_calls|(?:antml:)?invoke|(?:antml:)?parameter|result)\s*>/i;
const UNCLOSED_TOOL_MARKUP_REGEX = /(?:<tool_call\b[\s\S]*$|<[｜|]{1,4}DSML[｜|]{1,4}[\s\S]*$|<[｜|]{1,4}tool_calls?_section_begin[｜|]{1,4}>[\s\S]*$|<[｜|]{1,4}tool_call_begin[｜|]{1,4}>[\s\S]*$|<(?:antml:)?function_calls\b[\s\S]*$|<(?:antml:)?invoke\b[^>]*\bname\s*=\s*(?:"[^"]+"|'[^']+')[\s\S]*$)/gi;
const INTERNAL_TOOL_OR_THINKING_MARKUP_REGEX = /(?:<tool_call\b|<\/?[｜|]{1,4}DSML[｜|]{1,4}|<[｜|]{1,4}tool_calls?_section_begin[｜|]{1,4}>|<[｜|]{1,4}tool_call_begin[｜|]{1,4}>|<(?:antml:)?function_calls\b|<(?:antml:)?invoke\b[^>]*\bname\s*=\s*(?:"[^"]+"|'[^']+')|<\/?think\b|<\/?ds_safety\b)/i;

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const parseSingleXmlToolCallBlock = (
  innerContent: string,
  index: number,
): AgentToolCall => {
  const id = `xml_call_${index + 1}`;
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
const extractDsmlInvokeBlocks = (text: string): DsmlInvokeBlockMatch[] => {
  const blocks: DsmlInvokeBlockMatch[] = [];
  let cursor = 0;

  while (cursor < text.length) {
    const openMatch = findNextRegexMatch(DSML_INVOKE_OPEN_TAG_REGEX, text, cursor);
    if (!openMatch) {
      break;
    }

    const attrs = openMatch[1] ?? '';
    const bodyStart = openMatch.index + openMatch[0].length;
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
        const nextParamOpen = findNextRegexMatch(DSML_PARAMETER_OPEN_TAG_REGEX, text, scanPos);
        const nextInvokeClose = findNextRegexMatch(DSML_INVOKE_CLOSE_GLOBAL_REGEX, text, scanPos);
        if (!nextInvokeClose) {
          break;
        }
        if (nextParamOpen && nextParamOpen.index < nextInvokeClose.index) {
          const paramBodyStart = nextParamOpen.index + nextParamOpen[0].length;
          const nextParamClose = findNextRegexMatch(DSML_PARAMETER_CLOSE_TAG_REGEX, text, paramBodyStart);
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
      start: openMatch.index,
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
const extractBareInvokeBlocks = (text: string): DsmlInvokeBlockMatch[] => {
  const codeRanges = computeFencedCodeRanges(text);
  const blocks: DsmlInvokeBlockMatch[] = [];
  let cursor = 0;

  while (cursor < text.length) {
    const openMatch = findNextRegexMatch(BARE_INVOKE_OPEN_TAG_REGEX, text, cursor);
    if (!openMatch) {
      break;
    }
    if (isIndexInsideCodeFence(codeRanges, openMatch.index)) {
      cursor = openMatch.index + openMatch[0].length;
      continue;
    }

    const attrs = openMatch[1] ?? '';
    const bodyStart = openMatch.index + openMatch[0].length;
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
        const nextParamOpen = findNextRegexMatch(BARE_PARAMETER_OPEN_TAG_REGEX, text, scanPos);
        const nextInvokeClose = findNextRegexMatch(BARE_INVOKE_CLOSE_GLOBAL_REGEX, text, scanPos);
        if (!nextInvokeClose) {
          break;
        }
        if (nextParamOpen && nextParamOpen.index < nextInvokeClose.index) {
          const paramBodyStart = nextParamOpen.index + nextParamOpen[0].length;
          const nextParamClose = findNextRegexMatch(BARE_PARAMETER_CLOSE_TAG_REGEX, text, paramBodyStart);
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
      start: openMatch.index,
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
): boolean => {
  const blocks = extractBareInvokeBlocks(innerContent);
  if (blocks.length === 0) {
    return false;
  }

  for (const block of blocks) {
    let resolvedName = readTagAttribute(block.attrs, 'name');
    const body = block.body;
    const args: Record<string, unknown> = {};
    let hasParamTag = false;

    BARE_PARAMETER_REGEX.lastIndex = 0;
    let paramMatch: RegExpExecArray | null = BARE_PARAMETER_REGEX.exec(body);
    while (paramMatch !== null) {
      const paramAttrs = paramMatch[1] ?? '';
      const paramName = readTagAttribute(paramAttrs, 'name');
      const isStringAttr = readTagAttribute(paramAttrs, 'string').toLowerCase();
      const rawParamValue = (paramMatch[2] ?? '').trim();
      if (paramName) {
        hasParamTag = true;
        args[paramName] = coerceBareParameterValue(rawParamValue, isStringAttr);
      }
      paramMatch = BARE_PARAMETER_REGEX.exec(body);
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
              normalizedArgs = isPlainObject(parsedBody.arguments) ? parsedBody.arguments : {};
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

    const id = `xml_invoke_${toolCalls.length + 1}`;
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

const replaceOutsideCodeFences = (text: string, regex: RegExp): string => {
  const ranges = computeFencedCodeRanges(text);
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

const parseDsmlInvokesFromContent = (
  innerContent: string,
  toolCalls: AgentToolCall[],
): boolean => {
  const blocks = extractDsmlInvokeBlocks(innerContent);
  if (blocks.length === 0) {
    return false;
  }

  for (const block of blocks) {
    const invokeAttrs = block.attrs;
    let resolvedName = readTagAttribute(invokeAttrs, 'name');
    const body = block.body;
    const args: Record<string, unknown> = {};
    let hasParamTag = false;

    DSML_PARAMETER_REGEX.lastIndex = 0;
    let paramMatch: RegExpExecArray | null = DSML_PARAMETER_REGEX.exec(body);
    while (paramMatch !== null) {
      const paramAttrs = paramMatch[1] ?? '';
      const paramName = readTagAttribute(paramAttrs, 'name');
      const isStringAttr = readTagAttribute(paramAttrs, 'string').toLowerCase();
      const rawParamValue = (paramMatch[2] ?? '').trim();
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
      paramMatch = DSML_PARAMETER_REGEX.exec(body);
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
              if (isPlainObject(parsedBody.arguments)) {
                normalizedArgs = parsedBody.arguments;
              } else if (typeof parsedBody.arguments === 'string' && parsedBody.arguments.trim()) {
                try {
                  const nestedArgs = parseJsonObjectLenient(parsedBody.arguments);
                  if (isPlainObject(nestedArgs)) {
                    normalizedArgs = nestedArgs;
                  }
                } catch (error) {
                  if (stripOuterMarkdownFence(parsedBody.arguments).startsWith('{')) {
                    bodyParseError = error instanceof Error ? error.message : 'Invalid JSON arguments in DSML invoke block';
                  }
                  normalizedArgs = {};
                }
              } else {
                normalizedArgs = {};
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

    const id = `dsml_call_${toolCalls.length + 1}`;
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
): boolean => {
  let matchedAny = false;
  KIMI_SINGLE_CALL_REGEX.lastIndex = 0;
  let callMatch: RegExpExecArray | null = KIMI_SINGLE_CALL_REGEX.exec(innerContent);
  while (callMatch !== null) {
    matchedAny = true;
    const rawName = (callMatch[1] ?? '').trim();
    const cleanedName = rawName.replace(/^functions\./i, '').replace(/:\d+$/, '').trim();
    const rawArgs = (callMatch[2] ?? '').trim() || '{}';
    const id = `kimi_call_${toolCalls.length + 1}`;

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
    callMatch = KIMI_SINGLE_CALL_REGEX.exec(innerContent);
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
 * 剥离模型正文中意外泄漏的思考过程标记（成对 `<think>...</think>` 及无开标签的孤立 `</think>`）。
 * 仅在围栏代码块（``` 与 ~~~）外生效，避免误删代码示例中的标签。
 */
const stripLeakedThinkingMarkup = (text: string): string => {
  if (!text) {
    return '';
  }

  const initialRanges = computeFencedCodeRanges(text);

  // 1) 剥离代码块外成对出现的 `<think>...</think>`
  const pairedThinkRegex = /<think(?:\s[^>]*)?>[\s\S]*?<\/think\s*>[ \t]*/gi;
  let cleaned = '';
  let lastIndex = 0;
  let pairedMatch: RegExpExecArray | null = pairedThinkRegex.exec(text);
  while (pairedMatch !== null) {
    if (!isIndexInsideCodeFence(initialRanges, pairedMatch.index)) {
      cleaned += text.slice(lastIndex, pairedMatch.index);
      lastIndex = pairedMatch.index + pairedMatch[0].length;
    }
    pairedMatch = pairedThinkRegex.exec(text);
  }
  cleaned += text.slice(lastIndex);

  // 2) 若仍残留代码块外无开标签的孤立 `</think>`（模型跳过开标签直接在正文里思考并输出闭合标签），
  //    裁掉最后一个代码块外 `</think>` 及之前全部思考独白与同行前缀空格，保留后面的 Markdown 表格/正文。
  const cleanedRanges = computeFencedCodeRanges(cleaned);
  const orphanCloseRegex = /<\/think\s*>/gi;
  let lastOutsideCloseEnd = -1;
  let closeMatch: RegExpExecArray | null = orphanCloseRegex.exec(cleaned);
  while (closeMatch !== null) {
    if (!isIndexInsideCodeFence(cleanedRanges, closeMatch.index)) {
      lastOutsideCloseEnd = closeMatch.index + closeMatch[0].length;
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
 * 仅在围栏代码块（``` 与 ~~~）外生效，不破坏代码示例。
 */
export const stripProviderSafetyTags = (text: string): string => {
  if (typeof text !== 'string' || !text) {
    return '';
  }

  if (!/<\/?ds_safety\b/i.test(text)) {
    return text;
  }

  const initialRanges = computeFencedCodeRanges(text);
  const pairedSafetyRegex = /<ds_safety(?:\s[^>]*)?>[\s\S]*?<\/ds_safety\s*>/gi;
  let cleaned = '';
  let lastIndex = 0;
  let removedAny = false;
  let match: RegExpExecArray | null = pairedSafetyRegex.exec(text);
  while (match !== null) {
    if (!isIndexInsideCodeFence(initialRanges, match.index)) {
      cleaned += text.slice(lastIndex, match.index);
      lastIndex = match.index + match[0].length;
      removedAny = true;
    }
    match = pairedSafetyRegex.exec(text);
  }
  cleaned += text.slice(lastIndex);

  const afterPairedRanges = computeFencedCodeRanges(cleaned);
  const unclosedSafetyRegex = /<ds_safety(?:\s[^>]*)?>[\s\S]*$/gi;
  const unclosedMatch = unclosedSafetyRegex.exec(cleaned);
  if (unclosedMatch && !isIndexInsideCodeFence(afterPairedRanges, unclosedMatch.index)) {
    cleaned = cleaned.slice(0, unclosedMatch.index);
    removedAny = true;
  }

  const afterUnclosedRanges = computeFencedCodeRanges(cleaned);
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
  cleaned = cleaned.replace(TOOL_CALL_BLOCK_REGEX, '');
  cleaned = cleaned.replace(DSML_CALLS_BLOCK_REGEX, '');
  cleaned = stripDsmlInvokeBlocks(cleaned);
  cleaned = cleaned.replace(KIMI_CALLS_BLOCK_REGEX, '');
  cleaned = cleaned.replace(KIMI_SINGLE_CALL_REGEX, '');
  cleaned = replaceOutsideCodeFences(cleaned, BARE_FUNCTION_CALLS_BLOCK_REGEX);
  cleaned = stripBareInvokeBlocks(cleaned);
  cleaned = replaceOutsideCodeFences(cleaned, UNCLOSED_TOOL_MARKUP_REGEX);
  cleaned = cleaned.replace(DSML_STRAY_TAG_REGEX, '');
  cleaned = cleaned.replace(KIMI_STRAY_TAG_REGEX, '');
  cleaned = replaceOutsideCodeFences(cleaned, BARE_TOOL_STRAY_CLOSE_TAG_REGEX);
  return normalizeVisibleMarkupText(cleaned);
};

/**
 * 提取响应文本中的全部 <tool_call>...</tool_call>、DeepSeek DSML、Kimi 与裸 XML <invoke> 工具调用块，并返回去除标签后的可见文本。
 */
export const parseXmlToolCalls = (
  text: string,
): { visibleText: string; toolCalls: AgentToolCall[] } => {
  if (!text) {
    return { visibleText: '', toolCalls: [] };
  }

  const toolCalls: AgentToolCall[] = [];
  let visibleIndex = 0;
  let visibleText = '';
  const xmlCodeRanges = computeFencedCodeRanges(text, { excludeWrapperLangs: true });

  TOOL_CALL_BLOCK_REGEX.lastIndex = 0;
  let match: RegExpExecArray | null = TOOL_CALL_BLOCK_REGEX.exec(text);
  while (match !== null) {
    // 跳过普通编程语言/Markdown 示例代码块内的 <tool_call>（保留 ```xml/```json/裸 ``` 包裹块）
    if (!isIndexInsideCodeFence(xmlCodeRanges, match.index)) {
      visibleText += text.slice(visibleIndex, match.index);
      const inner = match[1] ?? match[2] ?? '';
      toolCalls.push(parseSingleXmlToolCallBlock(inner, toolCalls.length));
      visibleIndex = match.index + match[0].length;
    }
    match = TOOL_CALL_BLOCK_REGEX.exec(text);
  }
  visibleText += text.slice(visibleIndex);

  let afterDsmlVisible = '';
  let dsmlVisibleIndex = 0;
  const dsmlCodeRanges = computeFencedCodeRanges(visibleText, { excludeWrapperLangs: true });
  DSML_CALLS_BLOCK_REGEX.lastIndex = 0;
  let dsmlMatch: RegExpExecArray | null = DSML_CALLS_BLOCK_REGEX.exec(visibleText);
  while (dsmlMatch !== null) {
    if (!isIndexInsideCodeFence(dsmlCodeRanges, dsmlMatch.index)) {
      afterDsmlVisible += visibleText.slice(dsmlVisibleIndex, dsmlMatch.index);
      const inner = dsmlMatch[1] ?? dsmlMatch[2] ?? '';
      parseDsmlInvokesFromContent(inner, toolCalls);
      dsmlVisibleIndex = dsmlMatch.index + dsmlMatch[0].length;
    }
    dsmlMatch = DSML_CALLS_BLOCK_REGEX.exec(visibleText);
  }
  afterDsmlVisible += visibleText.slice(dsmlVisibleIndex);

  const afterDsmlCodeRanges = computeFencedCodeRanges(afterDsmlVisible, { excludeWrapperLangs: true });
  const strayDsmlOpenMatch = DSML_OPEN_TAG_REGEX.exec(afterDsmlVisible);
  if (strayDsmlOpenMatch && !isIndexInsideCodeFence(afterDsmlCodeRanges, strayDsmlOpenMatch.index)) {
    parseDsmlInvokesFromContent(afterDsmlVisible, toolCalls);
  }

  let afterKimiVisible = '';
  let kimiVisibleIndex = 0;
  const kimiCodeRanges = computeFencedCodeRanges(afterDsmlVisible, { excludeWrapperLangs: true });
  KIMI_CALLS_BLOCK_REGEX.lastIndex = 0;
  let kimiMatch: RegExpExecArray | null = KIMI_CALLS_BLOCK_REGEX.exec(afterDsmlVisible);
  while (kimiMatch !== null) {
    if (!isIndexInsideCodeFence(kimiCodeRanges, kimiMatch.index)) {
      afterKimiVisible += afterDsmlVisible.slice(kimiVisibleIndex, kimiMatch.index);
      const inner = kimiMatch[1] ?? kimiMatch[2] ?? '';
      parseKimiInvokesFromContent(inner, toolCalls);
      kimiVisibleIndex = kimiMatch.index + kimiMatch[0].length;
    }
    kimiMatch = KIMI_CALLS_BLOCK_REGEX.exec(afterDsmlVisible);
  }
  afterKimiVisible += afterDsmlVisible.slice(kimiVisibleIndex);

  const afterKimiCodeRanges = computeFencedCodeRanges(afterKimiVisible, { excludeWrapperLangs: true });
  const strayKimiMatch =
    KIMI_SECTION_OPEN_REGEX.exec(afterKimiVisible)
    ?? KIMI_CALL_OPEN_REGEX.exec(afterKimiVisible);
  if (strayKimiMatch && !isIndexInsideCodeFence(afterKimiCodeRanges, strayKimiMatch.index)) {
    parseKimiInvokesFromContent(afterKimiVisible, toolCalls);
  }

  let afterBareVisible = '';
  let bareVisibleIndex = 0;
  const bareCodeRanges = computeFencedCodeRanges(afterKimiVisible);
  BARE_FUNCTION_CALLS_BLOCK_REGEX.lastIndex = 0;
  let bareCallsMatch: RegExpExecArray | null = BARE_FUNCTION_CALLS_BLOCK_REGEX.exec(afterKimiVisible);
  while (bareCallsMatch !== null) {
    if (!isIndexInsideCodeFence(bareCodeRanges, bareCallsMatch.index)) {
      afterBareVisible += afterKimiVisible.slice(bareVisibleIndex, bareCallsMatch.index);
      const inner = bareCallsMatch[1] ?? bareCallsMatch[2] ?? '';
      parseBareInvokesFromContent(inner, toolCalls);
      bareVisibleIndex = bareCallsMatch.index + bareCallsMatch[0].length;
    }
    bareCallsMatch = BARE_FUNCTION_CALLS_BLOCK_REGEX.exec(afterKimiVisible);
  }
  afterBareVisible += afterKimiVisible.slice(bareVisibleIndex);

  if (BARE_INVOKE_OPEN_SINGLE_REGEX.test(afterBareVisible)) {
    parseBareInvokesFromContent(afterBareVisible, toolCalls);
  }

  return {
    visibleText: stripInternalToolMarkup(afterBareVisible),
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
  let hasEmittedVisibleText = false;
  let trimLeadingWhitespaceMode: 'none' | 'horizontal' | 'all' = 'none';
  let activeMarkupKind: ActiveMarkupKind | null = null;
  let insideDsmlParameter = false;
  let insideBareParameter = false;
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

    if (kind === 'dsml-invoke') {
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

    if (kind === 'bare-invoke') {
      const lastLtIndex = candidateBuffer.lastIndexOf('<');
      if (lastLtIndex >= 0) {
        const tailLower = candidateBuffer.slice(lastLtIndex).toLowerCase();
        if (!tailLower.includes('>')) {
          const isClose = tailLower.startsWith('</');
          const body = tailLower.slice(isClose ? 2 : 1);
          if (!body) {
            return lastLtIndex;
          }
          const spaceIdx = body.search(/\s/);
          if (spaceIdx >= 0) {
            const tagName = body.slice(0, spaceIdx);
            if ((BARE_INVOKE_INNER_TAG_NAMES as readonly string[]).includes(tagName)) {
              return lastLtIndex;
            }
          } else if (BARE_INVOKE_INNER_TAG_NAMES.some((name) => name.startsWith(body))) {
            return lastLtIndex;
          }
        }
      }
      return -1;
    }

    if (kind === 'bare-function-calls') {
      const lastClosePrefixIndex = candidateBuffer.lastIndexOf('</');
      if (lastClosePrefixIndex >= 0) {
        const tailLower = candidateBuffer.slice(lastClosePrefixIndex).toLowerCase();
        if (isPartialBareToolStrayClosePrefix(tailLower)) {
          return lastClosePrefixIndex;
        }
      }
      return candidateBuffer.endsWith('<') ? candidateBuffer.length - 1 : -1;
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
          const closeMatch = THINK_CLOSE_TAG_REGEX.exec(buffer);
          if (closeMatch) {
            buffer = buffer.slice(closeMatch.index + closeMatch[0].length);
            activeMarkupKind = null;
            trimLeadingWhitespaceMode = hasEmittedVisibleText ? 'horizontal' : 'all';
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
          if (insideDsmlParameter) {
            const paramCloseMatch = DSML_PARAMETER_CLOSE_SINGLE_REGEX.exec(buffer);
            if (paramCloseMatch) {
              buffer = buffer.slice(paramCloseMatch.index + paramCloseMatch[0].length);
              insideDsmlParameter = false;
              continue;
            }
          } else {
            const paramOpenMatch = DSML_PARAMETER_OPEN_SINGLE_REGEX.exec(buffer);
            const closeMatch = DSML_CALLS_CLOSE_TAG_REGEX.exec(buffer);
            if (paramOpenMatch && (!closeMatch || paramOpenMatch.index < closeMatch.index)) {
              buffer = buffer.slice(paramOpenMatch.index + paramOpenMatch[0].length);
              insideDsmlParameter = true;
              continue;
            }
            if (closeMatch) {
              buffer = buffer.slice(closeMatch.index + closeMatch[0].length);
              activeMarkupKind = null;
              continue;
            }
          }
        } else if (activeMarkupKind === 'dsml-invoke') {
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
              continue;
            }
          }
        } else if (activeMarkupKind === 'bare-function-calls') {
          const closeMatch = BARE_FUNCTION_CALLS_CLOSE_TAG_REGEX.exec(buffer);
          if (closeMatch) {
            buffer = buffer.slice(closeMatch.index + closeMatch[0].length);
            activeMarkupKind = null;
            continue;
          }
        } else if (activeMarkupKind === 'bare-invoke') {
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
          // 未闭合的内部调用/思考标签在流结束时丢弃残留缓冲区，避免把内部指令残片吐给用户界面。
          buffer = '';
          pendingClosingFenceForTool = null;
          return;
        }

        const partialCloseStart = findPartialCloseTailStart(buffer, activeMarkupKind);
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
              | 'ds-safety-stray-close';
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

      candidates.sort((a, b) => a.index - b.index);
      const earliest = candidates[0];

      if (earliest) {
        if (earliest.kind === 'orphan-think-close') {
          // 孤立闭合 `</think>`：丢弃当前缓冲区内前置独白与闭合标签及紧随前导空白，并通知上层回溯清理
          buffer = buffer.slice(earliest.index + earliest.length);
          hasEmittedVisibleText = false;
          atLineStart = true;
          trimLeadingWhitespaceMode = 'all';
          options?.onOrphanThinkClose?.();
          continue;
        }

        const visibleBefore = buffer.slice(0, earliest.index);
        if (visibleBefore) {
          emitVisible(visibleBefore);
        }

        if (earliest.kind === 'code-fence') {
          const headerRaw = buffer.slice(earliest.index, earliest.index + earliest.length);
          buffer = buffer.slice(earliest.index + earliest.length);
          const lang = earliest.info.trim().toLowerCase();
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
          insideDsmlParameter = false;
          insideBareParameter = false;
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
      let holdStart = -1;
      if (partialTagStart >= 0 && partialFenceStart >= 0) {
        holdStart = Math.min(partialTagStart, partialFenceStart);
      } else if (partialTagStart >= 0) {
        holdStart = partialTagStart;
      } else if (partialFenceStart >= 0) {
        holdStart = partialFenceStart;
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

export const formatXmlToolResultMessage = (
  toolName: string,
  content: string,
): string => {
  const safeName = toolName.replace(/"/g, '&quot;');
  return `<tool_result name="${safeName}">${content}</tool_result>`;
};
