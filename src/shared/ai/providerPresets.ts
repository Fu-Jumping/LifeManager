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
  },
  {
    id: 'azure-openai',
    kind: 'azure-openai',
    endpointTier: 'official',
    label: 'Azure OpenAI',
    description: 'Azure-hosted OpenAI endpoint using api-key authentication.',
    defaultBaseUrl: 'https://your-resource.openai.azure.com/openai/v1',
    modelPlaceholder: 'your-deployment-name',
    readiness: 'green',
    capabilities: GREEN_CAPABILITIES,
  },
  {
    id: 'deepseek',
    kind: 'openai-compatible',
    endpointTier: 'official',
    label: 'DeepSeek',
    description: 'DeepSeek official endpoint through the OpenAI-compatible adapter.',
    defaultBaseUrl: 'https://api.deepseek.com/v1',
    modelPlaceholder: 'deepseek-chat',
    readiness: 'green',
    capabilities: GREEN_CAPABILITIES,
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
    capabilities: GREEN_CAPABILITIES,
  },
  {
    id: 'moonshot-kimi',
    kind: 'openai-compatible',
    endpointTier: 'official',
    label: 'Kimi / Moonshot',
    description: 'Moonshot endpoint through the OpenAI-compatible adapter.',
    defaultBaseUrl: 'https://api.moonshot.cn/v1',
    modelPlaceholder: 'kimi-k2-0905-preview',
    readiness: 'green',
    capabilities: GREEN_CAPABILITIES,
  },
  {
    id: 'new-api',
    kind: 'openai-compatible',
    endpointTier: 'gateway',
    label: 'New API',
    description: 'Relay or aggregated OpenAI-compatible gateway with limited guarantees.',
    defaultBaseUrl: 'https://your-newapi-host/v1',
    modelPlaceholder: 'gpt-4.1-mini',
    readiness: 'yellow',
    capabilities: YELLOW_CAPABILITIES,
    allowChatCompletionsFallback: true,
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
    allowChatCompletionsFallback: true,
  },
];

export const AI_PROVIDER_PRESET_MAP = Object.fromEntries(
  AI_PROVIDER_PRESETS.map((preset) => [preset.id, preset]),
) as Record<AIProviderPreset, AIProviderPresetDefinition>;

export const getAIProviderPreset = (
  preset: AIProviderPreset | null | undefined,
): AIProviderPresetDefinition | null =>
  preset ? AI_PROVIDER_PRESET_MAP[preset] ?? null : null;
