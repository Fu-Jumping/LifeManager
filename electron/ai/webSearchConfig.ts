import { isPrivateOrRestrictedHost } from './networkSafety';

export const AI_WEB_SEARCH_DEFAULT_ENDPOINT = 'https://api.tavily.com/search';

export type AIWebSearchProviderKind = 'native' | 'tavily';

export interface AIWebSearchConfig {
  enabled: boolean;
  provider: AIWebSearchProviderKind;
  endpoint?: string;
}

export interface AIWebSearchConfigReadResult extends AIWebSearchConfig {
  /** 当磁盘/备份中存在非法自定义地址时保留原始值，供设置界面明确提示而不静默误导为默认官网。 */
  invalidEndpoint?: string;
  invalidEndpointError?: string;
  /** 当磁盘/备份中仍保留已废弃/未实现的 native 模式时给出兼容提示。 */
  legacyProviderNotice?: string;
}

export const AI_WEB_SEARCH_INVALID_ENDPOINT_MESSAGE =
  '自定义联网搜索服务地址无效，请填写有效的 HTTPS 网址（不支持本机、内网或带账号密码的地址）。';

export const AI_WEB_SEARCH_LEGACY_NATIVE_NOTICE =
  '当前所选 AI 服务暂不支持直接联网搜索，请在设置中重新保存以切换为专用搜索服务（Tavily）。';

const DEFAULT_WEB_SEARCH_CONFIG: AIWebSearchConfig = {
  enabled: false,
  provider: 'tavily',
  endpoint: undefined,
};

const isWebSearchProviderKind = (value: unknown): value is AIWebSearchProviderKind =>
  value === 'native' || value === 'tavily';

export const isLegacyNativeWebSearchProvider = (value: unknown): boolean =>
  value === 'native';

const isLoopbackOrLinkLocalHost = (hostname: string): boolean =>
  isPrivateOrRestrictedHost(hostname);

/**
 * 校验并规范化自定义联网搜索接口地址：
 * 仅允许无内嵌账号密码、非回环/非内网/非受限或过渡 IPv6 主机的 HTTPS 网址。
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

/**
 * 检查原始联网搜索配置中是否包含非法自定义地址（字符串无法通过安全校验，或非空非字符串）。
 */
export const extractInvalidWebSearchEndpoint = (
  value: unknown,
): { rawEndpoint: string; message: string } | null => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return null;
  }
  const rawEndpoint = (value as { endpoint?: unknown }).endpoint;
  if (rawEndpoint === undefined || rawEndpoint === null) {
    return null;
  }
  if (typeof rawEndpoint !== 'string') {
    return {
      rawEndpoint: String(rawEndpoint),
      message: AI_WEB_SEARCH_INVALID_ENDPOINT_MESSAGE,
    };
  }
  const trimmed = rawEndpoint.trim();
  if (!trimmed) {
    return null;
  }
  if (!normalizeWebSearchEndpoint(trimmed)) {
    return {
      rawEndpoint: trimmed,
      message: AI_WEB_SEARCH_INVALID_ENDPOINT_MESSAGE,
    };
  }
  return null;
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

/**
 * 显式将历史 'native' 联网搜索配置迁移为 'tavily'，并返回是否发生了迁移。
 */
export const migrateLegacyWebSearchConfig = (
  value: unknown,
): { config: AIWebSearchConfig; migratedFromNative: boolean } => {
  const normalized = normalizeWebSearchConfig(value);
  if (normalized.provider === 'native') {
    return {
      config: {
        ...normalized,
        provider: 'tavily',
      },
      migratedFromNative: true,
    };
  }
  return {
    config: normalized,
    migratedFromNative: false,
  };
};
