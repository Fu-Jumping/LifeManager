import type { AgentToolCall, AgentToolDefinition } from './agentToolTypes';

const TOOL_CALL_OPEN_TAG = '<tool_call';
const TOOL_CALL_OPEN_REGEX = /<tool_call(?:\s[^>]*)?>/i;
const TOOL_CALL_CLOSE_TAG = '</tool_call>';
const TOOL_CALL_BLOCK_REGEX = /```(?:xml|json)?\s*<tool_call\b[^>]*>([\s\S]*?)<\/tool_call>\s*```|<tool_call\b[^>]*>([\s\S]*?)<\/tool_call>/gi;
const DSML_CALLS_BLOCK_REGEX = /```(?:xml|dsml)?\s*<[｜|]{1,4}DSML[｜|]{1,4}\s*(?:(?:function|tool)_)?calls?\b[^>]*>([\s\S]*?)<\/[｜|]{1,4}DSML[｜|]{1,4}\s*(?:(?:function|tool)_)?calls?\s*>\s*```|<[｜|]{1,4}DSML[｜|]{1,4}\s*(?:(?:function|tool)_)?calls?\b[^>]*>([\s\S]*?)<\/[｜|]{1,4}DSML[｜|]{1,4}\s*(?:(?:function|tool)_)?calls?\s*>/gi;
const DSML_INVOKE_REGEX = /<[｜|]{1,4}DSML[｜|]{1,4}\s*invoke\b([^>]*)>([\s\S]*?)<\/[｜|]{1,4}DSML[｜|]{1,4}\s*invoke\s*>/gi;
const DSML_PARAMETER_REGEX = /<[｜|]{1,4}DSML[｜|]{1,4}\s*parameter\b([^>]*)>([\s\S]*?)<\/[｜|]{1,4}DSML[｜|]{1,4}\s*parameter\s*>/gi;
const DSML_OPEN_TAG_REGEX = /<[｜|]{1,4}DSML[｜|]{1,4}\s*(?:(?:(?:function|tool)_)?calls?|invoke)\b/i;
const DSML_CALLS_CLOSE_TAG_REGEX = /<\/[｜|]{1,4}DSML[｜|]{1,4}\s*(?:(?:function|tool)_)?calls?\s*>/i;
const DSML_INVOKE_CLOSE_TAG_REGEX = /<\/[｜|]{1,4}DSML[｜|]{1,4}\s*invoke\s*>/i;
const DSML_STRAY_TAG_REGEX = /<\/?[｜|]{1,4}DSML[｜|]{1,4}[^>]*>/gi;
const DSML_STRAY_CLOSE_TAG_REGEX = /<\/[｜|]{1,4}DSML[｜|]{1,4}[^>]*>/i;
const KIMI_CALLS_BLOCK_REGEX = /```(?:xml|json|kimi)?\s*<[｜|]{1,4}tool_calls?_section_begin[｜|]{1,4}>([\s\S]*?)<[｜|]{1,4}tool_calls?_section_end[｜|]{1,4}>\s*```|<[｜|]{1,4}tool_calls?_section_begin[｜|]{1,4}>([\s\S]*?)<[｜|]{1,4}tool_calls?_section_end[｜|]{1,4}>/gi;
const KIMI_SINGLE_CALL_REGEX = /<[｜|]{1,4}tool_call_begin[｜|]{1,4}>([^<\n]+?)<[｜|]{1,4}tool_call_argument_begin[｜|]{1,4}>([\s\S]*?)<[｜|]{1,4}tool_call_end[｜|]{1,4}>/gi;
const KIMI_SECTION_OPEN_REGEX = /<[｜|]{1,4}tool_calls?_section_begin[｜|]{1,4}>/i;
const KIMI_SECTION_CLOSE_REGEX = /<[｜|]{1,4}tool_calls?_section_end[｜|]{1,4}>/i;
const KIMI_CALL_OPEN_REGEX = /<[｜|]{1,4}tool_call_begin[｜|]{1,4}>/i;
const KIMI_CALL_CLOSE_REGEX = /<[｜|]{1,4}tool_call_end[｜|]{1,4}>/i;
const KIMI_STRAY_TAG_REGEX = /<[｜|]{1,4}tool_call(?:s?_section|_argument)?_(?:begin|end)[｜|]{1,4}>/gi;
const UNCLOSED_TOOL_MARKUP_REGEX = /(?:<tool_call\b[\s\S]*$|<[｜|]{1,4}DSML[｜|]{1,4}[\s\S]*$|<[｜|]{1,4}tool_calls?_section_begin[｜|]{1,4}>[\s\S]*$|<[｜|]{1,4}tool_call_begin[｜|]{1,4}>[\s\S]*$)/gi;
const INTERNAL_TOOL_OR_THINKING_MARKUP_REGEX = /(?:<tool_call\b|<\/?[｜|]{1,4}DSML[｜|]{1,4}|<[｜|]{1,4}tool_calls?_section_begin[｜|]{1,4}>|<[｜|]{1,4}tool_call_begin[｜|]{1,4}>|<\/?think\b)/i;

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const stripOuterMarkdownFence = (text: string): string => {
  const trimmed = text.trim();
  const fencedMatch = trimmed.match(/^```(?:json|xml)?\s*([\s\S]*?)\s*```$/i);
  return fencedMatch?.[1] ? fencedMatch[1].trim() : trimmed;
};

const extractBalancedJsonObject = (text: string): string | null => {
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

const parseJsonObjectLenient = (rawText: string): unknown => {
  const candidate = stripOuterMarkdownFence(rawText);
  if (!candidate) {
    throw new Error('Empty JSON object');
  }

  try {
    return JSON.parse(candidate);
  } catch (directError) {
    const balanced = extractBalancedJsonObject(candidate);
    if (!balanced) {
      throw directError;
    }
    return JSON.parse(balanced);
  }
};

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

const parseDsmlInvokesFromContent = (
  innerContent: string,
  toolCalls: AgentToolCall[],
): boolean => {
  let matchedAny = false;
  DSML_INVOKE_REGEX.lastIndex = 0;
  let invokeMatch: RegExpExecArray | null = DSML_INVOKE_REGEX.exec(innerContent);
  while (invokeMatch !== null) {
    matchedAny = true;
    const invokeAttrs = invokeMatch[1] ?? '';
    let resolvedName = readTagAttribute(invokeAttrs, 'name');
    const body = invokeMatch[2] ?? '';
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
    if (!hasParamTag) {
      const trimmedBody = body.trim();
      const isPlaceholderName = DSML_PLACEHOLDER_INVOKE_NAMES.has(resolvedName.toLowerCase());
      if (!trimmedBody && isPlaceholderName) {
        invokeMatch = DSML_INVOKE_REGEX.exec(innerContent);
        continue;
      }
      if (trimmedBody) {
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
                } catch {
                  normalizedArgs = {};
                }
              } else {
                normalizedArgs = {};
              }
            } else if (!isPlaceholderName) {
              normalizedArgs = parsedBody;
            }
          }
        } catch {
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
    } else {
      toolCalls.push({
        id,
        name: resolvedName,
        argumentsRaw: JSON.stringify(normalizedArgs),
        argumentsParsed: normalizedArgs,
      });
    }
    invokeMatch = DSML_INVOKE_REGEX.exec(innerContent);
  }
  return matchedAny;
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

const countCodeFencesBefore = (text: string, index: number): number =>
  (text.slice(0, Math.max(0, index)).match(/```/g) ?? []).length;

/**
 * 剥离模型正文中意外泄漏的思考过程标记（成对 `<think>...</think>` 及无开标签的孤立 `</think>`）。
 * 仅在围栏代码块（```）外生效，避免误删代码示例中的标签。
 */
const stripLeakedThinkingMarkup = (text: string): string => {
  if (!text) {
    return '';
  }

  // 1) 剥离代码块外成对出现的 `<think>...</think>`
  const pairedThinkRegex = /<think\b[^>]*>[\s\S]*?<\/think>[ \t]*/gi;
  let cleaned = '';
  let lastIndex = 0;
  let pairedMatch: RegExpExecArray | null = pairedThinkRegex.exec(text);
  while (pairedMatch !== null) {
    if (countCodeFencesBefore(text, pairedMatch.index) % 2 === 0) {
      cleaned += text.slice(lastIndex, pairedMatch.index);
      lastIndex = pairedMatch.index + pairedMatch[0].length;
    }
    pairedMatch = pairedThinkRegex.exec(text);
  }
  cleaned += text.slice(lastIndex);

  // 2) 若仍残留代码块外无开标签的孤立 `</think>`（模型跳过开标签直接在正文里思考并输出闭合标签），
  //    裁掉最后一个代码块外 `</think>` 及之前全部思考独白与同行前缀空格，保留后面的 Markdown 表格/正文。
  const orphanCloseRegex = /<\/think>/gi;
  let lastOutsideCloseEnd = -1;
  let closeMatch: RegExpExecArray | null = orphanCloseRegex.exec(cleaned);
  while (closeMatch !== null) {
    if (countCodeFencesBefore(cleaned, closeMatch.index) % 2 === 0) {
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
 * 检测文本中是否包含内部工具调用标记（<tool_call>、DeepSeek DSML 单/多竖线、Kimi 调用块）或泄漏思考标签。
 * 作为 provider 收口与解析层的单一事实源，避免多处正则漂移。
 */
export const containsInternalToolOrThinkingMarkup = (text: string): boolean => {
  if (!text) {
    return false;
  }
  return INTERNAL_TOOL_OR_THINKING_MARKUP_REGEX.test(text);
};

/**
 * 剥离模型正文中残留的内部工具指令标记（<tool_call>、DeepSeek DSML 单/多竖线调用块、Kimi 调用块及泄漏思考标签），防止原样展示给用户。
 */
export const stripInternalToolMarkup = (text: string): string => {
  if (!text) {
    return '';
  }

  let cleaned = stripLeakedThinkingMarkup(text);
  cleaned = cleaned.replace(TOOL_CALL_BLOCK_REGEX, '');
  cleaned = cleaned.replace(DSML_CALLS_BLOCK_REGEX, '');
  cleaned = cleaned.replace(DSML_INVOKE_REGEX, '');
  cleaned = cleaned.replace(KIMI_CALLS_BLOCK_REGEX, '');
  cleaned = cleaned.replace(KIMI_SINGLE_CALL_REGEX, '');
  cleaned = cleaned.replace(UNCLOSED_TOOL_MARKUP_REGEX, '');
  cleaned = cleaned.replace(DSML_STRAY_TAG_REGEX, '');
  cleaned = cleaned.replace(KIMI_STRAY_TAG_REGEX, '');
  return normalizeVisibleMarkupText(cleaned);
};

/**
 * 提取响应文本中的全部 <tool_call>...</tool_call> 与 DeepSeek DSML 工具调用块，并返回去除标签后的可见文本。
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

  TOOL_CALL_BLOCK_REGEX.lastIndex = 0;
  let match: RegExpExecArray | null = TOOL_CALL_BLOCK_REGEX.exec(text);
  while (match !== null) {
    visibleText += text.slice(visibleIndex, match.index);
    const inner = match[1] ?? match[2] ?? '';
    toolCalls.push(parseSingleXmlToolCallBlock(inner, toolCalls.length));
    visibleIndex = match.index + match[0].length;
    match = TOOL_CALL_BLOCK_REGEX.exec(text);
  }
  visibleText += text.slice(visibleIndex);

  let afterDsmlVisible = '';
  let dsmlVisibleIndex = 0;
  DSML_CALLS_BLOCK_REGEX.lastIndex = 0;
  let dsmlMatch: RegExpExecArray | null = DSML_CALLS_BLOCK_REGEX.exec(visibleText);
  while (dsmlMatch !== null) {
    afterDsmlVisible += visibleText.slice(dsmlVisibleIndex, dsmlMatch.index);
    const inner = dsmlMatch[1] ?? dsmlMatch[2] ?? '';
    parseDsmlInvokesFromContent(inner, toolCalls);
    dsmlVisibleIndex = dsmlMatch.index + dsmlMatch[0].length;
    dsmlMatch = DSML_CALLS_BLOCK_REGEX.exec(visibleText);
  }
  afterDsmlVisible += visibleText.slice(dsmlVisibleIndex);

  if (DSML_OPEN_TAG_REGEX.test(afterDsmlVisible)) {
    parseDsmlInvokesFromContent(afterDsmlVisible, toolCalls);
  }

  let afterKimiVisible = '';
  let kimiVisibleIndex = 0;
  KIMI_CALLS_BLOCK_REGEX.lastIndex = 0;
  let kimiMatch: RegExpExecArray | null = KIMI_CALLS_BLOCK_REGEX.exec(afterDsmlVisible);
  while (kimiMatch !== null) {
    afterKimiVisible += afterDsmlVisible.slice(kimiVisibleIndex, kimiMatch.index);
    const inner = kimiMatch[1] ?? kimiMatch[2] ?? '';
    parseKimiInvokesFromContent(inner, toolCalls);
    kimiVisibleIndex = kimiMatch.index + kimiMatch[0].length;
    kimiMatch = KIMI_CALLS_BLOCK_REGEX.exec(afterDsmlVisible);
  }
  afterKimiVisible += afterDsmlVisible.slice(kimiVisibleIndex);

  if (KIMI_SECTION_OPEN_REGEX.test(afterKimiVisible) || KIMI_CALL_OPEN_REGEX.test(afterKimiVisible)) {
    parseKimiInvokesFromContent(afterKimiVisible, toolCalls);
  }

  return {
    visibleText: stripInternalToolMarkup(afterKimiVisible),
    toolCalls,
  };
};

export interface XmlToolTagStreamFilter {
  push: (chunk: string) => void;
  flush: () => void;
}

/**
 * 创建流式内部工具标签过滤器：即使 <tool_call> 或 <｜DSML｜...> 被从任意位置切断跨 chunk 到达，
 * 也不会把标签及其内部指令提前透传给 onVisibleDelta。
 */
export const createXmlToolTagStreamFilter = (
  onVisibleDelta: (chunk: string) => void,
): XmlToolTagStreamFilter => {
  let buffer = '';
  let activeMarkupKind: 'xml' | 'dsml-calls' | 'dsml-invoke' | 'kimi-section' | 'kimi-single' | null = null;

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

    return -1;
  };

  const findPartialCloseTailStart = (
    candidateBuffer: string,
    kind: 'xml' | 'dsml-calls' | 'dsml-invoke' | 'kimi-section' | 'kimi-single',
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

    const lastClosePrefixIndex = candidateBuffer.lastIndexOf('</');
    if (lastClosePrefixIndex >= 0) {
      const tailLower = candidateBuffer.slice(lastClosePrefixIndex).toLowerCase();
      if (kind === 'xml') {
        if (tailLower.length < TOOL_CALL_CLOSE_TAG.length && TOOL_CALL_CLOSE_TAG.startsWith(tailLower)) {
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
      if (activeMarkupKind === null) {
        const candidates: Array<{
          kind: 'xml' | 'dsml-calls' | 'dsml-invoke' | 'dsml-stray-close' | 'kimi-section' | 'kimi-single';
          index: number;
          length: number;
        }> = [];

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

        candidates.sort((a, b) => a.index - b.index);
        const earliest = candidates[0];

        if (earliest) {
          const visibleBefore = buffer.slice(0, earliest.index);
          if (visibleBefore) {
            onVisibleDelta(visibleBefore);
          }
          buffer = buffer.slice(earliest.index + earliest.length);
          if (earliest.kind !== 'dsml-stray-close') {
            activeMarkupKind = earliest.kind;
          }
          continue;
        }

        if (isFlush) {
          if (buffer) {
            onVisibleDelta(buffer);
            buffer = '';
          }
          return;
        }

        const partialStart = findPartialOpenTailStart(buffer);
        if (partialStart >= 0) {
          const safePrefix = buffer.slice(0, partialStart);
          if (safePrefix) {
            onVisibleDelta(safePrefix);
          }
          buffer = buffer.slice(partialStart);
        } else if (buffer) {
          onVisibleDelta(buffer);
          buffer = '';
        }
        return;
      }

      if (activeMarkupKind === 'xml') {
        const closeIndex = buffer.toLowerCase().indexOf(TOOL_CALL_CLOSE_TAG);
        if (closeIndex >= 0) {
          buffer = buffer.slice(closeIndex + TOOL_CALL_CLOSE_TAG.length);
          activeMarkupKind = null;
          continue;
        }
      } else if (activeMarkupKind === 'dsml-calls') {
        const closeMatch = DSML_CALLS_CLOSE_TAG_REGEX.exec(buffer);
        if (closeMatch) {
          buffer = buffer.slice(closeMatch.index + closeMatch[0].length);
          activeMarkupKind = null;
          continue;
        }
      } else if (activeMarkupKind === 'dsml-invoke') {
        const closeMatch = DSML_INVOKE_CLOSE_TAG_REGEX.exec(buffer);
        if (closeMatch) {
          buffer = buffer.slice(closeMatch.index + closeMatch[0].length);
          activeMarkupKind = null;
          continue;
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
        // 未闭合的内部调用标签在流结束时丢弃残留缓冲区，避免把内部指令残片吐给用户界面。
        buffer = '';
        return;
      }

      const partialCloseStart = findPartialCloseTailStart(buffer, activeMarkupKind);
      buffer = partialCloseStart >= 0 ? buffer.slice(partialCloseStart) : '';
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

export const formatXmlToolResultMessage = (
  toolName: string,
  content: string,
): string => {
  const safeName = toolName.replace(/"/g, '&quot;');
  return `<tool_result name="${safeName}">${content}</tool_result>`;
};
