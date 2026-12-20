export const AI_WEB_SEARCH_DEFAULT_ENDPOINT = 'https://api.tavily.com/search';

export type AIWebSearchProviderKind = 'native' | 'tavily';

export interface AIWebSearchConfig {
  enabled: boolean;
  provider: AIWebSearchProviderKind;
  endpoint?: string;
}

const DEFAULT_WEB_SEARCH_CONFIG: AIWebSearchConfig = {
  enabled: false,
  provider: 'tavily',
  endpoint: undefined,
};

const isWebSearchProviderKind = (value: unknown): value is AIWebSearchProviderKind =>
  value === 'native' || value === 'tavily';

const isLoopbackOrLinkLocalHost = (hostname: string): boolean => {
  const lower = hostname.toLowerCase().trim();
  const unbracketed = lower.startsWith('[') && lower.endsWith(']')
    ? lower.slice(1, -1)
    : lower;

  if (
    unbracketed === 'localhost'
    || unbracketed.endsWith('.localhost')
    || unbracketed === '0.0.0.0'
    || unbracketed === '::1'
    || unbracketed === '::'
    || unbracketed.startsWith('127.')
    || unbracketed.startsWith('169.254.')
    || unbracketed.startsWith('fe80:')
  ) {
    return true;
  }
  return false;
};

/**
 * 校验并规范化自定义联网搜索接口地址：
 * 仅允许无内嵌账号密码、非回环/非链路本地主机的 HTTPS 网址。
 */
export const normalizeWebSearchEndpoint = (rawEndpoint: unknown): string | undefined => {
  if (typeof rawEndpoint !== 'string') {
    return undefined;
  }
  const trimmed = rawEndpoint.trim();
  if (!trimmed) {
    return undefined;
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return undefined;
  }

  if (parsed.protocol !== 'https:') {
    return undefined;
  }
  if (parsed.username || parsed.password) {
    return undefined;
  }
  if (!parsed.hostname || isLoopbackOrLinkLocalHost(parsed.hostname)) {
    return undefined;
  }

  return trimmed;
};

export const normalizeWebSearchConfig = (value: unknown): AIWebSearchConfig => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return { ...DEFAULT_WEB_SEARCH_CONFIG };
  }

  const raw = value as Partial<AIWebSearchConfig>;
  return {
    enabled: raw.enabled === true,
    provider: isWebSearchProviderKind(raw.provider) ? raw.provider : 'tavily',
    endpoint: normalizeWebSearchEndpoint(raw.endpoint),
  };
};
