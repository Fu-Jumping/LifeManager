import type { AIProviderPreset } from './providerTypes';

export type NativeToolsMode = 'supported' | 'probe' | 'xml-fallback';

export interface AgentModelToolProfile {
  nativeToolsMode: NativeToolsMode;
  preserveReasoningContentInToolLoop: boolean;
  forbidToolChoiceRequiredWhenThinking: boolean;
  preserveExtraContent: boolean;
  opaqueToolCallId: boolean;
  encodeDotToolNames: boolean;
  allowStrictToolSchema: boolean;
  supportsDashscopeEnableThinking: boolean;
  supportsReasoningEffort: boolean;
  /** 是否支持通过 thinking/enable_thinking 开关显式切换思考模式（如 Kimi/Zhipu/SiliconFlow）。 */
  supportsThinkingToggle: boolean;
  /** 模型上下文窗口大小（token），用于精确估算压缩阈值与预算。 */
  contextWindowTokens: number;
  /** Chat Completions 流式请求是否支持 `stream_options: { include_usage: true }` 以回传准确用量与缓存命中指标。 */
  supportsStreamIncludeUsage: boolean;
  /** 是否支持在保留 `tools` 定义的前提下发送 `tool_choice: 'none'`（软着陆时保住 100% KV 前缀缓存）。 */
  supportsToolChoiceNone: boolean;
}

type CachedCapabilityState = 'supported' | 'xml-fallback';

interface CachedCapabilityEntry {
  state: CachedCapabilityState;
  expiresAt: number;
}

/** 运行时原生工具能力缓存默认有效期（30 分钟），避免网关临时故障导致进程内永久降级。 */
export const MODEL_NATIVE_TOOL_CAPABILITY_CACHE_TTL_MS = 30 * 60 * 1000;

const runtimeCapabilityCache = new Map<string, CachedCapabilityEntry>();

const readCachedCapabilityState = (key: string): CachedCapabilityState | undefined => {
  const entry = runtimeCapabilityCache.get(key);
  if (!entry) {
    return undefined;
  }
  if (Date.now() >= entry.expiresAt) {
    runtimeCapabilityCache.delete(key);
    return undefined;
  }
  return entry.state;
};

const writeCachedCapabilityState = (key: string, state: CachedCapabilityState): void => {
  runtimeCapabilityCache.set(key, {
    state,
    expiresAt: Date.now() + MODEL_NATIVE_TOOL_CAPABILITY_CACHE_TTL_MS,
  });
};

const normalizeModelKey = (model: string): string => model.trim().toLowerCase();

const normalizeBaseUrlKey = (baseUrl?: string): string => {
  if (typeof baseUrl !== 'string') {
    return '';
  }
  return baseUrl.trim().replace(/\/+$/, '').toLowerCase();
};

const normalizeCacheKey = (
  providerPreset: AIProviderPreset,
  model: string,
  baseUrl?: string,
): string | null => {
  const normalizedModel = normalizeModelKey(model);
  if (!normalizedModel) {
    return null;
  }

  const normalizedBaseUrl = normalizeBaseUrlKey(baseUrl);
  if (normalizedBaseUrl) {
    return `${providerPreset}::${normalizedBaseUrl}::${normalizedModel}`;
  }

  return `${providerPreset}::${normalizedModel}`;
};

const isOpenAIReasoningModel = (normalizedModel: string): boolean =>
  /(?:^|[/_-])(?:o[134](?:$|[/_-])|gpt-5(?:$|[/_.-]))/.test(normalizedModel);

const resolveModelContextWindowTokens = (
  providerPreset: AIProviderPreset,
  normalizedModel: string,
): number => {
  if (/(?:^|\/|models\/)gemini-(?:2\.5|3|2\.0|1\.5)/.test(normalizedModel)) {
    return 1_000_000;
  }

  if (/(?:^|\/)claude-/.test(normalizedModel)) {
    return 200_000;
  }

  if (/(?:^|\/)(?:gpt-4\.1|gpt-4o|gpt-5|o[134](?:$|[-_./]))/.test(normalizedModel)) {
    return 128_000;
  }

  if (/(?:deepseek|qwen|qwq|kimi|moonshot|glm)/.test(normalizedModel)) {
    return 128_000;
  }

  switch (providerPreset) {
    case 'gemini-openai':
      return 1_000_000;
    case 'openai':
    case 'azure-openai':
    case 'deepseek':
    case 'dashscope-qwen':
    case 'moonshot-kimi':
    case 'zhipu':
      return 128_000;
    default:
      return 64_000;
  }
};

const createBaseProfile = (
  overrides: Partial<AgentModelToolProfile> = {},
): AgentModelToolProfile => ({
  nativeToolsMode: 'probe',
  preserveReasoningContentInToolLoop: false,
  forbidToolChoiceRequiredWhenThinking: false,
  preserveExtraContent: false,
  opaqueToolCallId: false,
  // OpenAI 及主流兼容接口均要求函数名严格满足 ^[a-zA-Z0-9_-]+$（不允许英文点号），
  // 全渠道默认在传输边界将 `records.query` 编码为 `records__query` 并在回包解码还原（ISS-054/059）。
  encodeDotToolNames: true,
  allowStrictToolSchema: false,
  supportsDashscopeEnableThinking: false,
  supportsReasoningEffort: false,
  supportsThinkingToggle: false,
  contextWindowTokens: 64_000,
  supportsStreamIncludeUsage: false,
  supportsToolChoiceNone: true,
  ...overrides,
});

const resolveDefaultToolProfile = (
  providerPreset: AIProviderPreset,
  model: string,
): AgentModelToolProfile => {
  const normalizedModel = normalizeModelKey(model);
  const contextWindowTokens = resolveModelContextWindowTokens(providerPreset, normalizedModel);

  switch (providerPreset) {
    case 'openai':
      return createBaseProfile({
        nativeToolsMode: 'supported',
        allowStrictToolSchema: true,
        supportsReasoningEffort: isOpenAIReasoningModel(normalizedModel),
        contextWindowTokens,
        supportsStreamIncludeUsage: true,
        supportsToolChoiceNone: true,
      });

    case 'azure-openai':
      return createBaseProfile({
        nativeToolsMode: 'supported',
        allowStrictToolSchema: true,
        supportsReasoningEffort: isOpenAIReasoningModel(normalizedModel),
        contextWindowTokens,
        supportsStreamIncludeUsage: false,
        supportsToolChoiceNone: true,
      });

    case 'deepseek': {
      const isKnownSupported = /^(?:deepseek-chat|deepseek-reasoner|deepseek-flash|deepseek-v|deepseek-r)/.test(
        normalizedModel,
      );
      return createBaseProfile({
        nativeToolsMode: isKnownSupported ? 'supported' : 'probe',
        preserveReasoningContentInToolLoop: true,
        forbidToolChoiceRequiredWhenThinking: true,
        supportsReasoningEffort: true,
        contextWindowTokens,
        supportsStreamIncludeUsage: true,
        supportsToolChoiceNone: true,
      });
    }

    case 'dashscope-qwen': {
      const isKnownSupported = /^(?:qwen|qwq)/.test(normalizedModel);
      return createBaseProfile({
        nativeToolsMode: isKnownSupported ? 'supported' : 'probe',
        preserveReasoningContentInToolLoop: true,
        forbidToolChoiceRequiredWhenThinking: true,
        supportsDashscopeEnableThinking: true,
        contextWindowTokens,
        supportsStreamIncludeUsage: true,
        supportsToolChoiceNone: true,
      });
    }

    case 'gemini-openai': {
      const isKnownSupported = /^(?:models\/)?gemini-[23]/.test(normalizedModel);
      return createBaseProfile({
        nativeToolsMode: isKnownSupported ? 'supported' : 'probe',
        preserveExtraContent: true,
        preserveReasoningContentInToolLoop: true,
        supportsReasoningEffort: true,
        contextWindowTokens,
        supportsStreamIncludeUsage: true,
        supportsToolChoiceNone: true,
      });
    }

    case 'moonshot-kimi': {
      const isKnownSupported = /^(?:kimi|moonshot)/.test(normalizedModel);
      return createBaseProfile({
        nativeToolsMode: isKnownSupported ? 'supported' : 'probe',
        opaqueToolCallId: true,
        encodeDotToolNames: true,
        preserveReasoningContentInToolLoop: true,
        supportsThinkingToggle: true,
        contextWindowTokens,
        supportsStreamIncludeUsage: true,
        supportsToolChoiceNone: true,
      });
    }

    case 'zhipu': {
      const isKnownSupported = /^glm-(?:4|5|z1)/.test(normalizedModel);
      return createBaseProfile({
        nativeToolsMode: isKnownSupported ? 'supported' : 'probe',
        preserveReasoningContentInToolLoop: true,
        supportsThinkingToggle: true,
        contextWindowTokens,
        supportsStreamIncludeUsage: false,
        supportsToolChoiceNone: true,
      });
    }

    case 'siliconflow': {
      const isMainlineModel = /(?:qwen|qwq|deepseek[-_/. ]?(?:v3|v4|r1|chat|reasoner|flash)|glm[-_/. ]?(?:4|5|z1)|kimi)/.test(
        normalizedModel,
      );
      return createBaseProfile({
        nativeToolsMode: isMainlineModel ? 'supported' : 'probe',
        preserveReasoningContentInToolLoop: true,
        opaqueToolCallId: /(?:kimi|moonshot)/.test(normalizedModel),
        forbidToolChoiceRequiredWhenThinking: /(?:deepseek|qwen|qwq|glm)/.test(normalizedModel),
        supportsThinkingToggle: /(?:qwen3|glm[-_/. ]?(?:4\.[567]|5|z1)|kimi|deepseek|r1|reasoner|qwq|thinking)/.test(
          normalizedModel,
        ),
        contextWindowTokens,
        supportsStreamIncludeUsage: true,
        supportsToolChoiceNone: true,
      });
    }

    case 'new-api':
      return createBaseProfile({
        nativeToolsMode: 'probe',
        preserveReasoningContentInToolLoop: /(?:deepseek|qwen|qwq|glm|kimi|gemini)/.test(
          normalizedModel,
        ),
        forbidToolChoiceRequiredWhenThinking: /(?:deepseek|qwen|qwq|glm)/.test(normalizedModel),
        preserveExtraContent: /gemini/.test(normalizedModel),
        opaqueToolCallId: /(?:kimi|moonshot)/.test(normalizedModel),
        allowStrictToolSchema: /(?:^|\/)(?:gpt-4o|gpt-4\.1|gpt-5|o[134](?:$|[-_]))/.test(
          normalizedModel,
        ),
        supportsReasoningEffort: isOpenAIReasoningModel(normalizedModel)
          || /(?:deepseek|gemini)/.test(normalizedModel),
        contextWindowTokens,
        supportsStreamIncludeUsage: true,
        supportsToolChoiceNone: true,
      });

    case 'custom-openai-compatible':
    default:
      return createBaseProfile({
        nativeToolsMode: 'probe',
        preserveReasoningContentInToolLoop: /(?:deepseek|qwen|qwq|glm|kimi|gemini)/.test(
          normalizedModel,
        ),
        forbidToolChoiceRequiredWhenThinking: /(?:deepseek|qwen|qwq|glm)/.test(normalizedModel),
        preserveExtraContent: /gemini/.test(normalizedModel),
        opaqueToolCallId: /(?:kimi|moonshot)/.test(normalizedModel),
        allowStrictToolSchema: /(?:^|\/)(?:gpt-4o|gpt-4\.1|gpt-5|o[134](?:$|[-_]))/.test(
          normalizedModel,
        ),
        supportsReasoningEffort: isOpenAIReasoningModel(normalizedModel)
          || /(?:deepseek|gemini)/.test(normalizedModel),
        contextWindowTokens,
        supportsStreamIncludeUsage: false,
        supportsToolChoiceNone: true,
      });
  }
};

export const markModelNativeToolUnsupported = (
  providerPreset: AIProviderPreset,
  model: string,
  baseUrl?: string,
): void => {
  const key = normalizeCacheKey(providerPreset, model, baseUrl);
  if (!key) {
    return;
  }

  writeCachedCapabilityState(key, 'xml-fallback');
};

export const markModelNativeToolSupported = (
  providerPreset: AIProviderPreset,
  model: string,
  baseUrl?: string,
): void => {
  const key = normalizeCacheKey(providerPreset, model, baseUrl);
  if (!key) {
    return;
  }

  writeCachedCapabilityState(key, 'supported');
};

export const clearModelNativeToolCapabilityCache = (
  key?:
    | string
    | { providerPreset: AIProviderPreset; model: string; baseUrl?: string },
): void => {
  if (key === undefined) {
    runtimeCapabilityCache.clear();
    return;
  }
  if (typeof key === 'string') {
    const normalized = key.trim().toLowerCase();
    if (normalized) {
      runtimeCapabilityCache.delete(normalized);
    }
    return;
  }
  const cacheKey = normalizeCacheKey(key.providerPreset, key.model, key.baseUrl);
  if (!cacheKey) {
    return;
  }
  runtimeCapabilityCache.delete(cacheKey);
  if (!normalizeBaseUrlKey(key.baseUrl)) {
    const prefix = `${key.providerPreset}::`;
    const suffix = `::${normalizeModelKey(key.model)}`;
    for (const entryKey of Array.from(runtimeCapabilityCache.keys())) {
      if (
        entryKey.startsWith(prefix)
        && entryKey.endsWith(suffix)
        && entryKey.length > prefix.length + suffix.length
      ) {
        runtimeCapabilityCache.delete(entryKey);
      }
    }
  }
};

export const isModelNativeToolUnsupported = (
  providerPreset: AIProviderPreset,
  model: string,
  baseUrl?: string,
): boolean => {
  const normalizedModel = normalizeModelKey(model);
  if (!normalizedModel) {
    return false;
  }

  const normalizedBaseUrl = normalizeBaseUrlKey(baseUrl);
  if (normalizedBaseUrl) {
    const scopedKey = `${providerPreset}::${normalizedBaseUrl}::${normalizedModel}`;
    return readCachedCapabilityState(scopedKey) === 'xml-fallback';
  }

  const unscopedKey = `${providerPreset}::${normalizedModel}`;
  if (readCachedCapabilityState(unscopedKey) === 'xml-fallback') {
    return true;
  }

  // 向后兼容 2 参查询：未提供 baseUrl 时，同时匹配任意 `${preset}::*::${model}` 作用域条目。
  const prefix = `${providerPreset}::`;
  const suffix = `::${normalizedModel}`;
  for (const entryKey of Array.from(runtimeCapabilityCache.keys())) {
    if (
      entryKey.startsWith(prefix)
      && entryKey.endsWith(suffix)
      && entryKey.length > prefix.length + suffix.length
      && readCachedCapabilityState(entryKey) === 'xml-fallback'
    ) {
      return true;
    }
  }

  return false;
};

export const resolveAgentModelToolProfile = (
  providerPreset: AIProviderPreset,
  model: string,
  baseUrl?: string,
): AgentModelToolProfile => {
  const baseProfile = resolveDefaultToolProfile(providerPreset, model);
  const key = normalizeCacheKey(providerPreset, model, baseUrl);
  if (!key) {
    return baseProfile;
  }

  const cachedState = readCachedCapabilityState(key);
  if (cachedState === 'xml-fallback') {
    return {
      ...baseProfile,
      nativeToolsMode: 'xml-fallback',
      supportsToolChoiceNone: false,
    };
  }

  if (cachedState === 'supported') {
    return {
      ...baseProfile,
      nativeToolsMode: 'supported',
    };
  }

  return baseProfile;
};

export const resetAgentModelCapabilityCacheForTests = (): void => {
  runtimeCapabilityCache.clear();
};
