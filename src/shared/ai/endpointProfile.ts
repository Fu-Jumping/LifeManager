import { getAIProviderPreset } from './providerPresets';
import type {
  AIProviderEndpointTier,
  AIProviderPreset,
} from './providerTypes';

const OFFICIAL_HOST_MATCHERS: Partial<Record<
  AIProviderPreset,
  (url: URL) => boolean
>> = {
  openai: (url) => url.hostname === 'api.openai.com',
  'azure-openai': (url) => url.hostname.endsWith('.openai.azure.com'),
  deepseek: (url) => url.hostname === 'api.deepseek.com',
  'dashscope-qwen': (url) =>
    url.hostname === 'dashscope.aliyuncs.com'
    || url.hostname === 'dashscope-intl.aliyuncs.com',
  'gemini-openai': (url) => url.hostname === 'generativelanguage.googleapis.com',
  'moonshot-kimi': (url) => url.hostname === 'api.moonshot.cn' || url.hostname === 'api.moonshot.ai',
  siliconflow: (url) => url.hostname === 'api.siliconflow.cn' || url.hostname === 'api.siliconflow.com',
  zhipu: (url) => url.hostname === 'open.bigmodel.cn' || url.hostname === 'api.z.ai',
};

const GATEWAY_HINTS = [
  'new-api',
  'newapi',
  'one-api',
  'oneapi',
  'relay',
  'gateway',
  'openrouter',
  'api2d',
];

const normalizeBaseUrl = (value: string | null | undefined): string =>
  typeof value === 'string'
    ? value.trim().replace(/\/+$/, '')
    : '';

const tryParseUrl = (value: string): URL | null => {
  try {
    return new URL(value);
  } catch {
    return null;
  }
};

const looksLikeGatewayEndpoint = (
  normalizedBaseUrl: string,
): boolean => {
  const lowerValue = normalizedBaseUrl.toLowerCase();
  return GATEWAY_HINTS.some((hint) => lowerValue.includes(hint));
};

export const resolveAIEndpointProfile = (
  providerPreset: AIProviderPreset,
  baseUrl?: string | null,
): {
  endpointTier: AIProviderEndpointTier;
  warnings: string[];
  normalizedBaseUrl: string;
} => {
  const preset = getAIProviderPreset(providerPreset);
  const normalizedBaseUrl = normalizeBaseUrl(baseUrl);

  if (!preset || !normalizedBaseUrl) {
    return {
      endpointTier: preset?.endpointTier ?? 'custom',
      warnings: [],
      normalizedBaseUrl,
    };
  }

  if (preset.endpointTier === 'gateway') {
    return {
      endpointTier: 'gateway',
      warnings: [],
      normalizedBaseUrl,
    };
  }

  if (preset.endpointTier === 'custom') {
    if (looksLikeGatewayEndpoint(normalizedBaseUrl)) {
      return {
        endpointTier: 'gateway',
        warnings: ['当前 Base URL 呈现网关/中转特征，已按网关渠道处理。'],
        normalizedBaseUrl,
      };
    }

    return {
      endpointTier: 'custom',
      warnings: [],
      normalizedBaseUrl,
    };
  }

  const parsedUrl = tryParseUrl(normalizedBaseUrl);
  const matchesOfficialHost = parsedUrl
    ? OFFICIAL_HOST_MATCHERS[providerPreset]?.(parsedUrl) ?? false
    : false;

  if (matchesOfficialHost) {
    return {
      endpointTier: 'official',
      warnings: [],
      normalizedBaseUrl,
    };
  }

  if (looksLikeGatewayEndpoint(normalizedBaseUrl)) {
    return {
      endpointTier: 'gateway',
      warnings: ['当前 Base URL 不属于所选 provider 的官方 endpoint，已按网关/兼容渠道处理。'],
      normalizedBaseUrl,
    };
  }

  return {
    endpointTier: 'custom',
    warnings: ['当前 Base URL 不属于所选 provider 的官方 endpoint，已按自定义兼容 endpoint 处理。'],
    normalizedBaseUrl,
  };
};
