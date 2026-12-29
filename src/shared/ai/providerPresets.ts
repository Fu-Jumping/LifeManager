import type {
  AIProviderCapabilities,
  AIProviderPreset,
  AIProviderPresetDefinition,
} from './providerTypes';
import openAiLogo from '../../assets/ai-providers/openai.svg';
import azureOpenAiLogo from '../../assets/ai-providers/azure-openai.ico';
import deepSeekLogo from '../../assets/ai-providers/deepseek.svg';
import dashScopeQwenLogo from '../../assets/ai-providers/dashscope-qwen.svg';
import geminiLogo from '../../assets/ai-providers/gemini-logo.svg';
import moonshotKimiLogo from '../../assets/ai-providers/moonshot-kimi.ico';
import newApiLogo from '../../assets/ai-providers/new-api-icon.ico';
import siliconFlowLogo from '../../assets/ai-providers/siliconflow-icon.ico';
import zhipuLogo from '../../assets/ai-providers/zhipu.png';

const GREEN_CAPABILITIES: AIProviderCapabilities = {
  structuredOutputs: true,
  toolCalling: true,
  streaming: true,
  multiTurn: true,
  chineseStable: true,
};

const CHAT_PRIMARY_CAPABILITIES: AIProviderCapabilities = {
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

export interface AIProviderRegionalBaseUrl {
  id: 'cn' | 'intl';
  label: string;
  baseUrl: string;
}

export type AIProviderPresetEntry = AIProviderPresetDefinition & {
  /** 国内 / 国际等官方区域备选地址，供设置页提供一键切换（不改变 defaultBaseUrl 兼容行为）。 */
  regionalBaseUrls?: readonly AIProviderRegionalBaseUrl[];
};

export const AI_PROVIDER_REGIONAL_BASE_URLS: Partial<Record<
  AIProviderPreset,
  readonly AIProviderRegionalBaseUrl[]
>> = {
  'dashscope-qwen': [
    { id: 'cn', label: '国内区', baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1' },
    { id: 'intl', label: '国际区', baseUrl: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1' },
  ],
  'moonshot-kimi': [
    { id: 'cn', label: '国内区 (.cn)', baseUrl: 'https://api.moonshot.cn/v1' },
    { id: 'intl', label: '国际区 (.ai)', baseUrl: 'https://api.moonshot.ai/v1' },
  ],
  siliconflow: [
    { id: 'cn', label: '国内区 (.cn)', baseUrl: 'https://api.siliconflow.cn/v1' },
    { id: 'intl', label: '国际区 (.com)', baseUrl: 'https://api.siliconflow.com/v1' },
  ],
  zhipu: [
    { id: 'cn', label: '国内区 (bigmodel.cn)', baseUrl: 'https://open.bigmodel.cn/api/paas/v4' },
    { id: 'intl', label: '国际区 (z.ai)', baseUrl: 'https://api.z.ai/api/paas/v4' },
  ],
};

export const AI_PROVIDER_PRESETS: AIProviderPresetEntry[] = [
  {
    id: 'openai',
    kind: 'openai-compatible',
    endpointTier: 'official',
    label: 'OpenAI',
    description: 'Official OpenAI endpoint with the most complete capability baseline.',
    logoSrc: openAiLogo,
    logoAlt: 'OpenAI logo',
    logoKind: 'image',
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
    logoSrc: azureOpenAiLogo,
    logoAlt: 'Azure OpenAI logo',
    logoKind: 'image',
    defaultBaseUrl: 'https://your-resource.openai.azure.com/openai/v1',
    defaultBaseUrlIsPlaceholder: true,
    modelPlaceholder: '输入部署名称',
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
    logoSrc: deepSeekLogo,
    logoAlt: 'DeepSeek logo',
    logoKind: 'image',
    defaultBaseUrl: 'https://api.deepseek.com/v1',
    // 待人工联网核实：占位模型别名与默认上下文预算（128k）须定期对照官方最新接口文档确认。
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
    logoSrc: dashScopeQwenLogo,
    logoAlt: 'Qwen DashScope logo',
    logoKind: 'image',
    defaultBaseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    regionalBaseUrls: AI_PROVIDER_REGIONAL_BASE_URLS['dashscope-qwen'],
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
    logoSrc: geminiLogo,
    logoAlt: 'Gemini logo',
    logoKind: 'image',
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
    logoSrc: moonshotKimiLogo,
    logoAlt: 'Kimi Moonshot logo',
    logoKind: 'image',
    defaultBaseUrl: 'https://api.moonshot.ai/v1',
    regionalBaseUrls: AI_PROVIDER_REGIONAL_BASE_URLS['moonshot-kimi'],
    // 待人工联网核实：占位模型名需对照 Moonshot 官方当前在售列表确认。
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
    logoSrc: siliconFlowLogo,
    logoAlt: 'SiliconFlow logo',
    logoKind: 'image',
    defaultBaseUrl: 'https://api.siliconflow.com/v1',
    regionalBaseUrls: AI_PROVIDER_REGIONAL_BASE_URLS.siliconflow,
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
    logoSrc: zhipuLogo,
    logoAlt: 'Zhipu logo',
    logoKind: 'image',
    defaultBaseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    regionalBaseUrls: AI_PROVIDER_REGIONAL_BASE_URLS.zhipu,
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
    logoSrc: newApiLogo,
    logoAlt: 'New API logo',
    logoKind: 'image',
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
    logoKind: 'text-badge',
    logoText: 'BYO',
    logoAlt: 'Custom OpenAI Compatible text badge',
    modelPlaceholder: '输入模型名称',
    readiness: 'yellow',
    capabilities: YELLOW_CAPABILITIES,
    primarySurface: 'responses',
    fallbackSurface: 'chat-completions',
  },
];

export const AI_PROVIDER_PRESET_MAP = Object.fromEntries(
  AI_PROVIDER_PRESETS.map((preset) => [preset.id, preset]),
) as Record<AIProviderPreset, AIProviderPresetEntry>;

export const getAIProviderPreset = (
  preset: AIProviderPreset | null | undefined,
): AIProviderPresetEntry | null =>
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
