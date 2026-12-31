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
export const canonicalizeJsonValue = (
  value: unknown,
  seen = new WeakSet<object>(),
): unknown => {
  if (value === null || typeof value !== 'object') {
    return value;
  }

  if (seen.has(value)) {
    throw new Error('Cannot canonicalize circular JSON structure');
  }
  seen.add(value);

  try {
    if (Array.isArray(value)) {
      return value.map((item) => (item === undefined ? null : canonicalizeJsonValue(item, seen)));
    }

    const record = value as Record<string, unknown>;
    const sortedKeys = Object.keys(record).sort(compareLexicographical);
    const canonicalObject: Record<string, unknown> = {};

    for (const key of sortedKeys) {
      const propertyValue = record[key];
      if (propertyValue === undefined) {
        continue;
      }
      canonicalObject[key] = canonicalizeJsonValue(propertyValue, seen);
    }

    return canonicalObject;
  } finally {
    seen.delete(value);
  }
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

export interface FreezeToolDefinitionsOptions {
  /**
   * 为 true 时保留调用方传入的工具顺序（适用于「冻结 Core 前缀 + 严格尾部追加扩展工具」以最大化 KV 前缀缓存）；
   * 默认 false（按工具名词典升序排列，保持向后兼容）。
   */
  preserveOrder?: boolean;
}

interface FrozenCacheEntry {
  result: FrozenToolDefinitions;
  isAlphabeticallySorted: boolean;
}

const frozenToolDefinitionsCache = new WeakMap<
  readonly AgentToolDefinition[],
  FrozenCacheEntry
>();

const EMPTY_FROZEN_TOOLS_ARRAY: readonly AgentToolDefinition[] = Object.freeze([]);
const EMPTY_FROZEN_TOOLS_JSON = '[]';
const EMPTY_FROZEN_TOOLS_HASH = createHash('sha256')
  .update(EMPTY_FROZEN_TOOLS_JSON, 'utf8')
  .digest('hex');
const EMPTY_FROZEN_RESULT: FrozenToolDefinitions = Object.freeze({
  tools: EMPTY_FROZEN_TOOLS_ARRAY,
  schemaHash: EMPTY_FROZEN_TOOLS_HASH,
  serializedToolsJson: EMPTY_FROZEN_TOOLS_JSON,
});

frozenToolDefinitionsCache.set(EMPTY_FROZEN_TOOLS_ARRAY, {
  result: EMPTY_FROZEN_RESULT,
  isAlphabeticallySorted: true,
});

const isSortedByToolName = (tools: readonly AgentToolDefinition[]): boolean => {
  for (let index = 1; index < tools.length; index += 1) {
    if (compareLexicographical(tools[index - 1]!.name, tools[index]!.name) > 0) {
      return false;
    }
  }
  return true;
};

/**
 * 冻结工具定义列表：深层规范化 parameters 并生成稳定 sha256 哈希，以确保多轮前缀缓存字节级一致。
 * - 默认按 name 字典升序排列；传入 `{ preserveOrder: true }` 时保留调用方顺序（Core 前缀 + 尾部追加）。
 * - 对已经冻结过的工具数组（通过 WeakMap 记忆）在 O(1) 内直接返回缓存结果，避免重复排序、克隆与哈希。
 */
export const freezeToolDefinitions = (
  tools: readonly AgentToolDefinition[],
  options?: FreezeToolDefinitionsOptions,
): FrozenToolDefinitions => {
  const cached = frozenToolDefinitionsCache.get(tools);
  if (cached) {
    // 未显式要求按字典重排，或已按字典有序时，O(1) 返回原冻结结果（保留已有顺序与哈希）。
    if (options?.preserveOrder !== false || cached.isAlphabeticallySorted) {
      return cached.result;
    }
  }

  if (tools.length === 0) {
    return EMPTY_FROZEN_RESULT;
  }

  const preserveOrder = options?.preserveOrder === true;
  const orderedTools = preserveOrder
    ? tools
    : [...tools].sort((left, right) => compareLexicographical(left.name, right.name));

  const normalizedTools: AgentToolDefinition[] = orderedTools.map((tool) => {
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

  const result: FrozenToolDefinitions = Object.freeze({
    tools: frozenList,
    schemaHash,
    serializedToolsJson,
  });

  frozenToolDefinitionsCache.set(frozenList, {
    result,
    isAlphabeticallySorted: !preserveOrder || isSortedByToolName(frozenList),
  });

  return result;
};

/**
 * 清洗跨渠道或跨模型历史助手消息元数据：
 * - 当消息来自不同于 targetPreset 的渠道时，剥离 providerMeta、extraContent 与 toolCalls[].extraContent；
 * - 携带 extraContent 却缺失 sourcePreset 时默认 fail-closed 剥离；
 * - 同 preset 下若同时记录了 sourceModel 与 targetModel 且不一致，也剥离模型私有 extraContent。
 */
export const stripForeignProviderMeta = (
  messages: readonly AgentMessage[],
  targetPreset: AIProviderPreset,
  targetModel?: string,
): AgentMessage[] => messages.map((message) => {
  if (message.role !== 'assistant') {
    return message;
  }

  const hasExtraContent = Boolean(message.providerMeta?.extraContent)
    || Boolean(message.toolCalls?.some((toolCall) => Boolean(toolCall.extraContent)));
  const sourcePreset = message.providerMeta?.providerPreset;
  const sourceModel = message.providerMeta?.model?.trim().toLowerCase() ?? '';
  const normalizedTargetModel = targetModel?.trim().toLowerCase() ?? '';

  const isForeignPreset = sourcePreset
    ? sourcePreset !== targetPreset
    : hasExtraContent;
  const isForeignModel = Boolean(
    sourceModel && normalizedTargetModel && sourceModel !== normalizedTargetModel,
  );

  if (!isForeignPreset && !isForeignModel) {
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

const STRICT_UNSUPPORTED_SCHEMA_KEYWORDS = new Set([
  'minItems',
  'maxItems',
  'minimum',
  'maximum',
  'exclusiveMinimum',
  'exclusiveMaximum',
  'minLength',
  'maxLength',
  'pattern',
  'uniqueItems',
  'default',
]);

export interface AdaptToolSchemaOptions {
  strict?: boolean;
  stripUnsupportedKeywords?: boolean;
  allowNullableUnion?: boolean;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const NULLABLE_UNION_BRANCH_KEYWORDS = new Set([
  'properties',
  'required',
  'additionalProperties',
  'items',
  'enum',
  'const',
  'format',
  'minItems',
  'maxItems',
  'minimum',
  'maximum',
  'minLength',
  'maxLength',
  'pattern',
  'uniqueItems',
]);

const adaptSchemaNode = (
  node: unknown,
  options: AdaptToolSchemaOptions,
  state: { hasOpenObject: boolean },
  seen = new WeakSet<object>(),
): unknown => {
  if (Array.isArray(node)) {
    return node.map((item) => adaptSchemaNode(item, options, state, seen));
  }
  if (!isRecord(node) || seen.has(node)) {
    return node;
  }
  seen.add(node);

  try {
    const strict = options.strict === true;
    const stripKeywords = options.stripUnsupportedKeywords === true || strict;
    const allowNullableUnion = options.allowNullableUnion !== false;
    const adapted: Record<string, unknown> = {};
    let nullableUnionPrimaryBranch: Record<string, unknown> | null = null;

    for (const [key, value] of Object.entries(node)) {
      if (stripKeywords && STRICT_UNSUPPORTED_SCHEMA_KEYWORDS.has(key)) {
        continue;
      }
      if (key === 'type' && Array.isArray(value) && !allowNullableUnion) {
        const types = value.filter((item): item is string => typeof item === 'string');
        const nonNullTypes = types.filter((item) => item !== 'null');
        if (nonNullTypes.length === 1 && types.includes('null')) {
          nullableUnionPrimaryBranch = { type: nonNullTypes[0] };
          adapted.anyOf = [nullableUnionPrimaryBranch, { type: 'null' }];
        } else if (nonNullTypes.length === 1) {
          adapted.type = nonNullTypes[0];
        } else if (nonNullTypes.length > 1) {
          adapted.anyOf = types.map((t) => ({ type: t }));
        } else {
          adapted.type = value;
        }
        continue;
      }
      if (key === 'properties' && isRecord(value)) {
        const nextProps: Record<string, unknown> = {};
        for (const [propName, propSchema] of Object.entries(value)) {
          nextProps[propName] = adaptSchemaNode(propSchema, options, state, seen);
        }
        adapted.properties = nextProps;
        continue;
      }
      if (key === 'items') {
        adapted.items = adaptSchemaNode(value, options, state, seen);
        continue;
      }
      if ((key === 'anyOf' || key === 'oneOf' || key === 'allOf') && Array.isArray(value)) {
        adapted[key] = value.map((item) => adaptSchemaNode(item, options, state, seen));
        continue;
      }
      adapted[key] = value;
    }

    if (nullableUnionPrimaryBranch) {
      for (const siblingKey of Object.keys(adapted)) {
        if (NULLABLE_UNION_BRANCH_KEYWORDS.has(siblingKey)) {
          nullableUnionPrimaryBranch[siblingKey] = adapted[siblingKey];
          delete adapted[siblingKey];
        }
      }
      if (
        nullableUnionPrimaryBranch.type === 'object'
        && !isRecord(nullableUnionPrimaryBranch.properties)
        && strict
      ) {
        state.hasOpenObject = true;
      }
    }

    const nodeType = adapted.type;
    const isObjectNode = nodeType === 'object'
      || (Array.isArray(nodeType) && nodeType.includes('object'));
    if (isObjectNode) {
      const hasProperties = isRecord(adapted.properties);
      if (!hasProperties && strict) {
        state.hasOpenObject = true;
      }
    } else if (strict && Array.isArray(adapted.anyOf)) {
      for (const branch of adapted.anyOf) {
        if (isRecord(branch) && branch.type === 'object' && !isRecord(branch.properties)) {
          state.hasOpenObject = true;
        }
      }
    }

    return adapted;
  } finally {
    seen.delete(node);
  }
};

/**
 * 按目标服务商能力在发送边界裁剪工具 JSON Schema（不修改原始冻结定义及 schemaHash）：
 * - 严格模式下移除 `minItems`/`minimum`/`maximum` 等易引发 400 的校验约束；
 * - 若存在无 `properties` 的自由对象节点（如 `recurringRule`），自动降级取消 `strict: true` 防止误拒合法字段；
 * - 当 `allowNullableUnion: false` 时，将 `type: ['string', 'null']` 转为 `anyOf`。
 */
export const adaptToolSchemaForProvider = (
  parameters: Record<string, unknown>,
  options: AdaptToolSchemaOptions = {},
): { parameters: Record<string, unknown>; strictCompatible: boolean } => {
  const state = { hasOpenObject: false };
  const adapted = adaptSchemaNode(parameters, options, state);
  return {
    parameters: isRecord(adapted) ? adapted : {},
    strictCompatible: !state.hasOpenObject,
  };
};

export const adaptToolDefinitionForProvider = (
  tool: AgentToolDefinition,
  options: {
    allowStrictToolSchema: boolean;
    stripUnsupportedKeywords?: boolean;
    allowNullableUnion?: boolean;
  },
): { parameters: Record<string, unknown>; strict?: boolean } => {
  const useStrict = options.allowStrictToolSchema && tool.strict === true;
  const adapted = adaptToolSchemaForProvider(tool.parameters, {
    strict: useStrict,
    stripUnsupportedKeywords: options.stripUnsupportedKeywords ?? useStrict,
    allowNullableUnion: options.allowNullableUnion ?? true,
  });
  const effectiveStrict = useStrict && adapted.strictCompatible
    ? true
    : (options.allowStrictToolSchema && tool.strict === false ? false : undefined);
  return {
    parameters: adapted.parameters,
    ...(effectiveStrict !== undefined ? { strict: effectiveStrict } : {}),
  };
};
