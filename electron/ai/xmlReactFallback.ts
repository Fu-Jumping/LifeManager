import type { AgentToolCall, AgentToolDefinition } from './agentToolTypes';

const TOOL_CALL_OPEN_TAG = '<tool_call>';
const TOOL_CALL_CLOSE_TAG = '</tool_call>';
const TOOL_CALL_BLOCK_REGEX = /```(?:xml|json)?\s*<tool_call\b[^>]*>([\s\S]*?)<\/tool_call>\s*```|<tool_call\b[^>]*>([\s\S]*?)<\/tool_call>/gi;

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

/**
 * 提取响应文本中的全部 <tool_call>...</tool_call> 块并返回去除标签后的可见文本。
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

  const normalizedVisible = visibleText
    .replace(/\r\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return {
    visibleText: normalizedVisible,
    toolCalls,
  };
};

export interface XmlToolTagStreamFilter {
  push: (chunk: string) => void;
  flush: () => void;
}

/**
 * 创建流式 XML 工具标签过滤器：即使 <tool_call> 或 </tool_call> 被从任意位置切断跨 chunk 到达，
 * 也不会把标签及其内部 JSON 提前透传给 onVisibleDelta。
 */
export const createXmlToolTagStreamFilter = (
  onVisibleDelta: (chunk: string) => void,
): XmlToolTagStreamFilter => {
  let buffer = '';
  let inToolCall = false;

  const findPartialTagTailStart = (candidateBuffer: string, targetTag: string): number => {
    const lastLtIndex = candidateBuffer.lastIndexOf('<');
    if (lastLtIndex < 0) {
      return -1;
    }

    const tailLower = candidateBuffer.slice(lastLtIndex).toLowerCase();
    if (tailLower.length < targetTag.length && targetTag.startsWith(tailLower)) {
      return lastLtIndex;
    }

    return -1;
  };

  const drain = (isFlush: boolean): void => {
    for (;;) {
      if (!inToolCall) {
        const lowerBuffer = buffer.toLowerCase();
        const openIndex = lowerBuffer.indexOf(TOOL_CALL_OPEN_TAG);
        if (openIndex >= 0) {
          const visibleBefore = buffer.slice(0, openIndex);
          if (visibleBefore) {
            onVisibleDelta(visibleBefore);
          }
          buffer = buffer.slice(openIndex + TOOL_CALL_OPEN_TAG.length);
          inToolCall = true;
          continue;
        }

        if (isFlush) {
          if (buffer) {
            onVisibleDelta(buffer);
            buffer = '';
          }
          return;
        }

        const partialStart = findPartialTagTailStart(buffer, TOOL_CALL_OPEN_TAG);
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

      const lowerBuffer = buffer.toLowerCase();
      const closeIndex = lowerBuffer.indexOf(TOOL_CALL_CLOSE_TAG);
      if (closeIndex >= 0) {
        buffer = buffer.slice(closeIndex + TOOL_CALL_CLOSE_TAG.length);
        inToolCall = false;
        continue;
      }

      if (isFlush) {
        // 未闭合的 <tool_call> 在流结束时丢弃残留缓冲区，避免把残片 JSON 吐给用户界面。
        buffer = '';
        return;
      }

      const partialCloseStart = findPartialTagTailStart(buffer, TOOL_CALL_CLOSE_TAG);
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
