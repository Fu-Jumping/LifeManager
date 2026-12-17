import { createHash } from 'node:crypto';
import type { AIProviderPreset } from '../../src/shared/ai/providerTypes';
import type {
  AgentMessage,
  AgentToolCall,
  AgentToolDefinition,
} from './agentToolTypes';

const compareLexicographical = (left: string, right: string): number => {
  if (left < right) {
    return -1;
  }
  if (left > right) {
    return 1;
  }
  return 0;
};

/**
 * 递归对 JSON 兼容值做规范化：对象键按字典序稳定排序、跳过 undefined 属性、保留数组原序。
 */
export const canonicalizeJsonValue = (value: unknown): unknown => {
  if (value === null || typeof value !== 'object') {
    return value;
  }

  if (Array.isArray(value)) {
    return value.map((item) => (item === undefined ? null : canonicalizeJsonValue(item)));
  }

  const record = value as Record<string, unknown>;
  const sortedKeys = Object.keys(record).sort(compareLexicographical);
  const canonicalObject: Record<string, unknown> = {};

  for (const key of sortedKeys) {
    const propertyValue = record[key];
    if (propertyValue === undefined) {
      continue;
    }
    canonicalObject[key] = canonicalizeJsonValue(propertyValue);
  }

  return canonicalObject;
};

const deepFreeze = <T>(value: T, seen = new WeakSet<object>()): T => {
  if (value === null || typeof value !== 'object') {
    return value;
  }

  if (seen.has(value)) {
    return value;
  }
  seen.add(value);

  if (Array.isArray(value)) {
    for (const item of value) {
      deepFreeze(item, seen);
    }
  } else {
    const record = value as Record<string, unknown>;
    for (const key of Object.keys(record)) {
      deepFreeze(record[key], seen);
    }
  }

  return Object.freeze(value);
};

export interface FrozenToolDefinitions {
  tools: readonly AgentToolDefinition[];
  schemaHash: string;
  serializedToolsJson: string;
}

/**
 * 冻结工具定义列表：按 name 字典升序排列并深层规范化 parameters，生成稳定 sha256 哈希，
 * 以确保多轮前缀缓存字节级一致。
 */
export const freezeToolDefinitions = (
  tools: readonly AgentToolDefinition[],
): FrozenToolDefinitions => {
  const sortedTools = [...tools].sort((left, right) =>
    compareLexicographical(left.name, right.name));

  const normalizedTools: AgentToolDefinition[] = sortedTools.map((tool) => {
    const normalizedParameters = (canonicalizeJsonValue(tool.parameters ?? {}) ?? {}) as Record<
      string,
      unknown
    >;
    const normalized: AgentToolDefinition = {
      name: tool.name,
      description: tool.description,
      parameters: normalizedParameters,
      ...(tool.strict !== undefined ? { strict: tool.strict } : {}),
    };
    return deepFreeze(normalized);
  });

  const frozenList = Object.freeze(normalizedTools);
  const serializedToolsJson = JSON.stringify(frozenList);
  const schemaHash = createHash('sha256')
    .update(serializedToolsJson, 'utf8')
    .digest('hex');

  return {
    tools: frozenList,
    schemaHash,
    serializedToolsJson,
  };
};

/**
 * 清洗跨渠道历史助手消息元数据：当消息来自不同于 targetPreset 的渠道时，
 * 剥离不兼容的 providerMeta、extraContent 与 toolCalls[].extraContent。
 */
export const stripForeignProviderMeta = (
  messages: readonly AgentMessage[],
  targetPreset: AIProviderPreset,
): AgentMessage[] => messages.map((message) => {
  if (message.role !== 'assistant') {
    return message;
  }

  const sourcePreset = message.providerMeta?.providerPreset;
  if (!sourcePreset || sourcePreset === targetPreset) {
    return message;
  }

  const strippedToolCalls = message.toolCalls?.map((toolCall): AgentToolCall => ({
    id: toolCall.id,
    name: toolCall.name,
    argumentsRaw: toolCall.argumentsRaw,
    ...(toolCall.argumentsParsed !== undefined
      ? { argumentsParsed: toolCall.argumentsParsed }
      : {}),
    ...(toolCall.parseError !== undefined ? { parseError: toolCall.parseError } : {}),
  }));

  return {
    role: 'assistant',
    content: message.content,
    ...(message.reasoningContent !== undefined
      ? { reasoningContent: message.reasoningContent }
      : {}),
    ...(strippedToolCalls ? { toolCalls: strippedToolCalls } : {}),
  };
});

export interface ToolWireNameCodec {
  encodeDots: boolean;
  toWireName: (canonicalName: string) => string;
  toCanonicalName: (rawName: string) => string;
}

/**
 * 将带点号的内部工具名编码为双下划线协议名，避免 Kimi 等按点号拆命名空间的模型截断工具名。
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
 * 构建工具外部传输名与内部标准名双向编解码器。
 */
export const buildToolWireNameCodec = (
  tools: readonly AgentToolDefinition[],
  encodeDots: boolean,
): ToolWireNameCodec => {
  const canonicalSet = new Set<string>();
  const wireToCanonical = new Map<string, string>();

  for (const tool of tools) {
    canonicalSet.add(tool.name);
    if (encodeDots) {
      const wireName = encodeToolWireName(tool.name);
      wireToCanonical.set(wireName, tool.name);
    }
  }

  return {
    encodeDots,
    toWireName: (canonicalName: string): string =>
      (encodeDots ? encodeToolWireName(canonicalName) : canonicalName),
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
      return stripped;
    },
  };
};
