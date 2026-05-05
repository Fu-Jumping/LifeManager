import type {
  AIProviderCapabilities,
  AIProviderPreset,
  AIProviderPresetDefinition,
} from './providerTypes';

const GREEN_CAPABILITIES: AIProviderCapabilities = {
  structuredOutputs: true,
  toolCalling: true,
  streaming: true,
  multiTurn: true,
  chineseStable: true,
};

const CHAT_PRIMARY_CAPABILITIES: AIProviderCapabilities = {
  structuredOutputs: true,
  toolCalling: false,
  streaming: true,
  multiTurn: true,
  chineseStable: true,
};

const YELLOW_CAPABILITIES: AIProviderCapabilities = {
  structuredOutputs: false,
  toolCalling: false,
  streaming: true,
  multiTurn: true,
  chineseStable: true,
};

export const AI_PROVIDER_PRESETS: AIProviderPresetDefinition[] = [
  {
    id: 'openai',
    kind: 'openai-compatible',
    endpointTier: 'official',
    label: 'OpenAI',
    description: 'Official OpenAI endpoint with the most complete capability baseline.',
    defaultBaseUrl: 'https://api.openai.com/v1',
    modelPlaceholder: 'gpt-4.1-mini',
    readiness: 'green',
    capabilities: GREEN_CAPABILITIES,
    primarySurface: 'responses',
  },
  {
    id: 'azure-openai',
    kind: 'azure-openai',
    endpointTier: 'official',
    label: 'Azure OpenAI',
    description: 'Azure-hosted OpenAI endpoint using api-key authentication.',
    defaultBaseUrl: 'https://your-resource.openai.azure.com/openai/v1',
    defaultBaseUrlIsPlaceholder: true,
    modelPlaceholder: 'your-deployment-name',
    readiness: 'green',
    capabilities: GREEN_CAPABILITIES,
    primarySurface: 'responses',
  },
  {
    id: 'deepseek',
    kind: 'openai-compatible',
    endpointTier: 'official',
    label: 'DeepSeek',
    description: 'DeepSeek official endpoint through the OpenAI-compatible adapter.',
    defaultBaseUrl: 'https://api.deepseek.com/v1',
    modelPlaceholder: 'deepseek-v4-flash',
    readiness: 'green',
    capabilities: CHAT_PRIMARY_CAPABILITIES,
    primarySurface: 'chat-completions',
  },
  {
    id: 'dashscope-qwen',
    kind: 'openai-compatible',
    endpointTier: 'official',
    label: 'Qwen / DashScope',
    description: 'DashScope OpenAI-compatible endpoint for Qwen models.',
    defaultBaseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    modelPlaceholder: 'qwen-plus',
    readiness: 'green',
    capabilities: GREEN_CAPABILITIES,
    primarySurface: 'responses',
    fallbackSurface: 'chat-completions',
  },
  {
    id: 'gemini-openai',
    kind: 'openai-compatible',
    endpointTier: 'official',
    label: 'Gemini OpenAI Compatible',
    description: 'Gemini endpoint exposed through the OpenAI compatibility surface.',
    defaultBaseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    modelPlaceholder: 'gemini-2.5-flash',
    readiness: 'green',
    capabilities: CHAT_PRIMARY_CAPABILITIES,
    primarySurface: 'chat-completions',
  },
  {
    id: 'moonshot-kimi',
    kind: 'openai-compatible',
    endpointTier: 'official',
    label: 'Kimi / Moonshot',
    description: 'Moonshot endpoint through the OpenAI-compatible adapter.',
    defaultBaseUrl: 'https://api.moonshot.ai/v1',
    modelPlaceholder: 'kimi-k2-0905-preview',
    readiness: 'green',
    capabilities: CHAT_PRIMARY_CAPABILITIES,
    primarySurface: 'chat-completions',
  },
  {
    id: 'siliconflow',
    kind: 'openai-compatible',
    endpointTier: 'official',
    label: 'SiliconFlow',
    description: 'SiliconFlow official OpenAI-compatible endpoint.',
    defaultBaseUrl: 'https://api.siliconflow.com/v1',
    modelPlaceholder: 'Qwen/Qwen3-8B',
    readiness: 'green',
    capabilities: CHAT_PRIMARY_CAPABILITIES,
    primarySurface: 'chat-completions',
  },
  {
    id: 'zhipu',
    kind: 'openai-compatible',
    endpointTier: 'official',
    label: 'Zhipu / GLM',
    description: 'Zhipu official OpenAI-compatible endpoint for GLM models.',
    defaultBaseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    modelPlaceholder: 'glm-4.5-flash',
    readiness: 'green',
    capabilities: CHAT_PRIMARY_CAPABILITIES,
    primarySurface: 'chat-completions',
  },
  {
    id: 'new-api',
    kind: 'openai-compatible',
    endpointTier: 'gateway',
    label: 'New API',
    description: 'Relay or aggregated OpenAI-compatible gateway with limited guarantees.',
    defaultBaseUrl: 'https://your-newapi-host/v1',
    defaultBaseUrlIsPlaceholder: true,
    modelPlaceholder: 'gpt-4.1-mini',
    readiness: 'yellow',
    capabilities: YELLOW_CAPABILITIES,
    primarySurface: 'responses',
    fallbackSurface: 'chat-completions',
  },
  {
    id: 'custom-openai-compatible',
    kind: 'openai-compatible',
    endpointTier: 'custom',
    label: 'Custom OpenAI Compatible',
    description: 'Bring your own OpenAI-compatible endpoint and model name.',
    modelPlaceholder: 'your-model-name',
    readiness: 'yellow',
    capabilities: YELLOW_CAPABILITIES,
    primarySurface: 'responses',
    fallbackSurface: 'chat-completions',
  },
];

export const AI_PROVIDER_PRESET_MAP = Object.fromEntries(
  AI_PROVIDER_PRESETS.map((preset) => [preset.id, preset]),
) as Record<AIProviderPreset, AIProviderPresetDefinition>;

export const getAIProviderPreset = (
  preset: AIProviderPreset | null | undefined,
): AIProviderPresetDefinition | null =>
  preset ? AI_PROVIDER_PRESET_MAP[preset] ?? null : null;

export const isPlaceholderProviderBaseUrl = (
  providerPreset: AIProviderPreset,
  baseUrl?: string | null,
): boolean => {
  const preset = getAIProviderPreset(providerPreset);
  if (!preset?.defaultBaseUrlIsPlaceholder || !preset.defaultBaseUrl) {
    return false;
  }

  const normalizedBaseUrl = typeof baseUrl === 'string'
    ? baseUrl.trim().replace(/\/+$/, '')
    : '';
  const normalizedDefaultBaseUrl = preset.defaultBaseUrl.replace(/\/+$/, '');

  return normalizedBaseUrl === normalizedDefaultBaseUrl;
};
