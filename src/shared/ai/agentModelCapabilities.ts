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
}

type CachedCapabilityState = 'supported' | 'xml-fallback';

const runtimeCapabilityCache = new Map<string, CachedCapabilityState>();

const normalizeCacheKey = (
  providerPreset: AIProviderPreset,
  model: string,
): string | null => {
  const normalizedModel = model.trim().toLowerCase();
  if (!normalizedModel) {
    return null;
  }

  return `${providerPreset}::${normalizedModel}`;
};

const isOpenAIReasoningModel = (normalizedModel: string): boolean =>
  /(?:^|[/_-])(?:o[134](?:$|[/_-])|gpt-5(?:$|[/_.-]))/.test(normalizedModel);

const createBaseProfile = (
  overrides: Partial<AgentModelToolProfile> = {},
): AgentModelToolProfile => ({
  nativeToolsMode: 'probe',
  preserveReasoningContentInToolLoop: false,
  forbidToolChoiceRequiredWhenThinking: false,
  preserveExtraContent: false,
  opaqueToolCallId: false,
  encodeDotToolNames: false,
  allowStrictToolSchema: false,
  supportsDashscopeEnableThinking: false,
  supportsReasoningEffort: false,
  ...overrides,
});

const resolveDefaultToolProfile = (
  providerPreset: AIProviderPreset,
  model: string,
): AgentModelToolProfile => {
  const normalizedModel = model.trim().toLowerCase();

  switch (providerPreset) {
    case 'openai':
    case 'azure-openai':
      return createBaseProfile({
        nativeToolsMode: 'supported',
        allowStrictToolSchema: true,
        supportsReasoningEffort: isOpenAIReasoningModel(normalizedModel),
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
      });
    }

    case 'dashscope-qwen': {
      const isKnownSupported = /^(?:qwen|qwq)/.test(normalizedModel);
      return createBaseProfile({
        nativeToolsMode: isKnownSupported ? 'supported' : 'probe',
        preserveReasoningContentInToolLoop: true,
        forbidToolChoiceRequiredWhenThinking: true,
        supportsDashscopeEnableThinking: true,
      });
    }

    case 'gemini-openai': {
      const isKnownSupported = /^(?:models\/)?gemini-[23]/.test(normalizedModel);
      return createBaseProfile({
        nativeToolsMode: isKnownSupported ? 'supported' : 'probe',
        preserveExtraContent: true,
        preserveReasoningContentInToolLoop: true,
        supportsReasoningEffort: true,
      });
    }

    case 'moonshot-kimi': {
      const isKnownSupported = /^(?:kimi|moonshot)/.test(normalizedModel);
      return createBaseProfile({
        nativeToolsMode: isKnownSupported ? 'supported' : 'probe',
        opaqueToolCallId: true,
        encodeDotToolNames: true,
        preserveReasoningContentInToolLoop: true,
      });
    }

    case 'zhipu': {
      const isKnownSupported = /^glm-(?:4|5|z1)/.test(normalizedModel);
      return createBaseProfile({
        nativeToolsMode: isKnownSupported ? 'supported' : 'probe',
        preserveReasoningContentInToolLoop: true,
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
        encodeDotToolNames: /(?:kimi|moonshot)/.test(normalizedModel),
        forbidToolChoiceRequiredWhenThinking: /(?:deepseek|qwen|qwq|glm)/.test(normalizedModel),
      });
    }

    case 'new-api':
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
        encodeDotToolNames: /(?:kimi|moonshot)/.test(normalizedModel),
        allowStrictToolSchema: /(?:^|\/)(?:gpt-4o|gpt-4\.1|gpt-5|o[134](?:$|[-_]))/.test(
          normalizedModel,
        ),
        supportsReasoningEffort: isOpenAIReasoningModel(normalizedModel)
          || /(?:deepseek|gemini)/.test(normalizedModel),
      });
  }
};

export const markModelNativeToolUnsupported = (
  providerPreset: AIProviderPreset,
  model: string,
): void => {
  const key = normalizeCacheKey(providerPreset, model);
  if (!key) {
    return;
  }

  runtimeCapabilityCache.set(key, 'xml-fallback');
};

export const markModelNativeToolSupported = (
  providerPreset: AIProviderPreset,
  model: string,
): void => {
  const key = normalizeCacheKey(providerPreset, model);
  if (!key) {
    return;
  }

  runtimeCapabilityCache.set(key, 'supported');
};

export const isModelNativeToolUnsupported = (
  providerPreset: AIProviderPreset,
  model: string,
): boolean => {
  const key = normalizeCacheKey(providerPreset, model);
  if (!key) {
    return false;
  }

  return runtimeCapabilityCache.get(key) === 'xml-fallback';
};

export const resolveAgentModelToolProfile = (
  providerPreset: AIProviderPreset,
  model: string,
): AgentModelToolProfile => {
  const baseProfile = resolveDefaultToolProfile(providerPreset, model);
  const key = normalizeCacheKey(providerPreset, model);
  if (!key) {
    return baseProfile;
  }

  const cachedState = runtimeCapabilityCache.get(key);
  if (cachedState === 'xml-fallback') {
    return {
      ...baseProfile,
      nativeToolsMode: 'xml-fallback',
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
