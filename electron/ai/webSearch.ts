// electron/ai/webSearch.ts
// 联网搜索 IPC 面（计划 §8.3 步骤 7）：
// - Tavily HTTP 路径：endpoint 可配置（默认 https://api.tavily.com/search），key 走 secretStore 独立槽。
// - provider 原生搜索路径：当前 provider 面尚未接入真实原生搜索工具，配置为 native 时
//   返回结构化不可用错误（不抛穿），待独立轮次接入。
// - 配置（enabled/provider/endpoint）为设备本地项，存 electron-store（与 secretStore 同一
//   persistent store 机制）；不进 lowdb settings JSON，key 永不进任何明文配置。
//
// 说明：计划原文为「settings ai 段新增 webSearch」，但 AppSettings['ai'] 类型位于
// src/types/index.ts（本工作包文件清单之外），为不越界改为设备本地配置槽，语义等价
// （enabled/provider/endpoint 非 secret，key 走 secretStore），已在交付说明中记录。

import * as electron from 'electron';
import { getSharedConfigStore } from '../safeStore';
import { assertMainWindowSender } from '../ipcSenderGuard';
import {
  fetchWithPinnedDns,
  formatSafeErrorSnippet,
  isRedirectStatus,
  resolveAndAssertSafeUrl,
  resolveProxyConfigForUrl,
  type HostLookupFn,
  type ResolvedHostAddress,
} from './networkSafety';
import {
  readBoundedJsonBody,
  readBoundedTextWithAbort,
} from './providers/httpTransport';

const MAX_WEB_SEARCH_BYTES = 2 * 1024 * 1024;
const MAX_RESULT_TITLE_CHARS = 200;
const MAX_RESULT_SNIPPET_CHARS = 1000;
const MAX_ANSWER_CHARS = 6000;
import type {
  AIAssistantCitation,
  AIAssistantParseErrorCode,
} from '../../src/types/ai';
import { getAiSecretStore, type AISecretStore } from './secretStore';
import { toUserFriendlyErrorMessage } from '../../src/shared/ai/userFacingCopy';
import { createAbortSignal, createLinkedAbortSignal } from './providers/openaiCompatible';
import {
  AI_RUN_CANCELLED_MESSAGE,
  isAIRunCancelledError,
  withRunCancellation,
} from './runCancellation';

const { ipcMain } = electron;

import {
  AI_WEB_SEARCH_DEFAULT_ENDPOINT,
  AI_WEB_SEARCH_INVALID_ENDPOINT_MESSAGE,
  AI_WEB_SEARCH_LEGACY_NATIVE_NOTICE,
  extractInvalidWebSearchEndpoint,
  isLegacyNativeWebSearchProvider,
  migrateLegacyWebSearchConfig,
  normalizeWebSearchConfig,
  normalizeWebSearchEndpoint,
  type AIWebSearchConfig,
  type AIWebSearchConfigReadResult,
  type AIWebSearchProviderKind,
} from './webSearchConfig';

export {
  AI_WEB_SEARCH_DEFAULT_ENDPOINT,
  AI_WEB_SEARCH_LEGACY_NATIVE_NOTICE,
  migrateLegacyWebSearchConfig,
  normalizeWebSearchEndpoint,
  type AIWebSearchConfig,
  type AIWebSearchConfigReadResult,
  type AIWebSearchProviderKind,
};

export type AIWebSearchRunStatus =
  | 'searched'
  | 'disabled'
  | 'unavailable'
  | 'error'
  | 'cancelled';

export interface AIWebSearchRunResult {
  ok: boolean;
  status: AIWebSearchRunStatus;
  message?: string;
  /** 检索摘要文本（Tavily answer 或结果清单的确定性拼装）。 */
  answer: string;
  citations: AIAssistantCitation[];
  error?: {
    code: AIAssistantParseErrorCode;
    retryable: boolean;
    message: string;
  } | null;
}

const buildCancelledSearchResult = (): AIWebSearchRunResult => ({
  ok: false,
  status: 'cancelled',
  message: AI_RUN_CANCELLED_MESSAGE,
  answer: '',
  citations: [],
  error: {
    code: 'cancelled',
    retryable: false,
    message: AI_RUN_CANCELLED_MESSAGE,
  },
});

export interface AIWebSearchRawResult {
  url: string;
  title: string;
  snippet: string;
}

interface PersistentConfigStore {
  get: (key: string) => unknown;
  set: (key: string, value: unknown) => void;
}

const CONFIG_STORE_KEY = 'ai.webSearch.config';

const truncatePreservingSurrogates = (value: string, maxLength: number): string => {
  if (value.length <= maxLength) {
    return value;
  }
  let cut = maxLength;
  const code = value.charCodeAt(cut - 1);
  if (code >= 0xd800 && code <= 0xdbff) {
    cut -= 1;
  }
  return `${value.slice(0, cut)}…`;
};

const sanitizeSearchResultUrl = (rawUrl: unknown): string | null => {
  if (typeof rawUrl !== 'string') {
    return null;
  }
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return null;
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return null;
  }
  if (parsed.username || parsed.password) {
    return null;
  }
  return parsed.toString();
};

const buildErrorSearchResult = (
  status: Extract<AIWebSearchRunStatus, 'unavailable' | 'error'>,
  code: AIAssistantParseErrorCode,
  retryable: boolean,
  message: string,
): AIWebSearchRunResult => ({
  ok: false,
  status,
  message,
  answer: '',
  citations: [],
  error: {
    code,
    retryable,
    message,
  },
});

const mapWebSearchHttpStatusError = (
  statusCode: number,
  apiKey: string,
  errorText: string,
): AIWebSearchRunResult => {
  if (statusCode === 401) {
    return buildErrorSearchResult(
      'error',
      'unauthorized',
      false,
      `联网搜索密钥认证失败（HTTP ${statusCode}），请在设置中检查联网搜索 API Key 是否有效。`,
    );
  }
  if (statusCode === 403) {
    return buildErrorSearchResult(
      'error',
      'forbidden',
      false,
      `联网搜索密钥认证失败（HTTP ${statusCode}），请在设置中检查联网搜索 API Key 是否有效。`,
    );
  }
  if (statusCode === 429) {
    return buildErrorSearchResult(
      'error',
      'rate-limit',
      true,
      '联网搜索请求过于频繁（HTTP 429），已触发限流，请稍后再试。',
    );
  }
  const code: AIAssistantParseErrorCode = statusCode >= 500
    ? 'server-error'
    : statusCode === 400
      ? 'bad-request'
      : statusCode === 404
        ? 'not-found'
        : 'unknown';
  const retryable = statusCode >= 500;
  const message = toUserFriendlyErrorMessage(
    `HTTP ${statusCode} ${formatSafeErrorSnippet(errorText, [apiKey], 120)}`,
    '联网搜索服务暂时不可用，请稍后重试。',
  );
  return buildErrorSearchResult('error', code, retryable, message);
};

const buildResultCitations = (results: AIWebSearchRawResult[]): AIAssistantCitation[] =>
  results.map((result) => ({
    evidenceId: result.url,
    label: result.title || result.url,
    sourceType: 'systemSummary',
    sourceId: result.url,
    excerpt: result.snippet,
  }));

const buildAnswerFromResults = (query: string, results: AIWebSearchRawResult[]): string => {
  if (results.length === 0) {
    return `「${query}」的联网检索没有返回可用结果，可以换个关键词再试。`;
  }

  const lines = results.map((result, index) => {
    const rawTitle = (result.title || result.url).replace(/[\r\n]+/g, ' ').trim();
    const safeTitle = rawTitle.replace(/[[\]]/g, (ch) => `\\${ch}`);
    const safeUrl = result.url.replace(/\(/g, '%28').replace(/\)/g, '%29').replace(/[\r\n\s]+/g, '');
    return `${index + 1}. [${safeTitle}](${safeUrl})\n   ${result.snippet}`;
  });
  return truncatePreservingSurrogates(
    `「${query}」的联网检索结果（${results.length} 条来源）：\n\n${lines.join('\n\n')}`,
    MAX_ANSWER_CHARS,
  );
};

export interface AIWebSearchService {
  readConfig: () => AIWebSearchConfigReadResult;
  saveConfig: (config: AIWebSearchConfig) => AIWebSearchConfig;
  runSearch: (
    query: string,
    options?: { runId?: string; signal?: AbortSignal },
  ) => Promise<AIWebSearchRunResult>;
}

export interface CreateAIWebSearchServiceDeps {
  configStore?: PersistentConfigStore;
  secretStore?: AISecretStore;
  fetchImpl?: typeof fetch;
  lookupHost?: HostLookupFn;
  now?: () => string;
}

export const createAIWebSearchService = (
  deps: CreateAIWebSearchServiceDeps = {},
): AIWebSearchService => {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const shouldRunDnsGuard = Boolean(deps.lookupHost) || fetchImpl === globalThis.fetch;
  const secretStore = deps.secretStore ?? null;
  const now = deps.now ?? (() => new Date().toISOString());

  const readConfig = (): AIWebSearchConfigReadResult => {
    const rawConfig = deps.configStore?.get(CONFIG_STORE_KEY);
    const normalized = normalizeWebSearchConfig(rawConfig);
    const invalidEndpoint = extractInvalidWebSearchEndpoint(rawConfig);
    const legacyNative = isLegacyNativeWebSearchProvider(normalized.provider);
    if (!invalidEndpoint && !legacyNative) {
      return normalized;
    }
    return {
      ...normalized,
      ...(invalidEndpoint
        ? {
            invalidEndpoint: invalidEndpoint.rawEndpoint,
            invalidEndpointError: invalidEndpoint.message,
          }
        : {}),
      ...(legacyNative
        ? {
            legacyProviderNotice: AI_WEB_SEARCH_LEGACY_NATIVE_NOTICE,
          }
        : {}),
    };
  };

  const tavilySearch = async (
    query: string,
    config: AIWebSearchConfig,
    signal?: AbortSignal,
  ): Promise<AIWebSearchRunResult> => {
    if (signal?.aborted) {
      return buildCancelledSearchResult();
    }
    if (!secretStore) {
      return buildErrorSearchResult(
        'unavailable',
        'missing-api-key',
        false,
        '搜索密钥存储尚未就绪，暂时无法联网搜索。',
      );
    }

    const keySnapshot = typeof secretStore.readSearchApiKeySnapshot === 'function'
      ? secretStore.readSearchApiKeySnapshot()
      : undefined;
    const apiKey = keySnapshot ? keySnapshot.apiKey : secretStore.readSearchApiKey();
    if (!apiKey) {
      if (keySnapshot?.status?.decryptFailed) {
        return buildErrorSearchResult(
          'unavailable',
          'missing-api-key',
          false,
          '已保存的联网搜索密钥暂时无法解密读取，请在设置中重新填写或清除后重填。',
        );
      }
      return buildErrorSearchResult(
        'unavailable',
        'missing-api-key',
        false,
        '尚未填写联网搜索密钥，暂时无法联网查询，请先在设置中配置。',
      );
    }

    if (signal?.aborted) {
      return buildCancelledSearchResult();
    }

    const endpoint = config.endpoint?.trim() || AI_WEB_SEARCH_DEFAULT_ENDPOINT;
    const linked = createLinkedAbortSignal(createAbortSignal(15_000), signal);
    const serializedBody = JSON.stringify({
      api_key: apiKey,
      query,
      max_results: 5,
    });
    let payload: unknown;
    try {
      let pinnedAddresses: readonly ResolvedHostAddress[] = [];
      if (shouldRunDnsGuard) {
        try {
          pinnedAddresses = await resolveAndAssertSafeUrl(endpoint, {
            mode: 'web-search',
            lookupHost: deps.lookupHost,
            timeoutMs: 15_000,
            signal: linked.signal,
          });
        } catch (error) {
          if (isAIRunCancelledError(error, signal)) {
            return buildCancelledSearchResult();
          }
          const isTimeout = error instanceof Error
            && (error.name === 'TimeoutError' || error.name === 'AbortError' || error.message === 'timeout');
          if (isTimeout) {
            return buildErrorSearchResult(
              'error',
              'timeout',
              true,
              '联网搜索域名解析超时，请稍后重试。',
            );
          }
          return buildErrorSearchResult(
            'error',
            'forbidden',
            false,
            formatSafeErrorSnippet(
              error instanceof Error ? error.message : '联网搜索地址不安全，已拦截请求。',
              [apiKey],
            ),
          );
        }
        if (signal?.aborted) {
          return buildCancelledSearchResult();
        }
      }

      let effectiveFetch = fetchImpl;
      let usePinnedFetch = fetchImpl === globalThis.fetch && pinnedAddresses.length > 0;
      if (fetchImpl === globalThis.fetch) {
        const proxyConfig = await resolveProxyConfigForUrl(endpoint, { signal: linked.signal });
        if (signal?.aborted) {
          return buildCancelledSearchResult();
        }
        if (proxyConfig.useProxy) {
          if (proxyConfig.netFetch) {
            usePinnedFetch = false;
            effectiveFetch = proxyConfig.netFetch;
          } else {
            // SEC-12: 缺少 netFetch 代理适配器时保持 DNS 固定路径，避免静默回退裸 globalThis.fetch 丢失防重绑定保护。
            usePinnedFetch = pinnedAddresses.length > 0;
          }
        }
      }

      const response = usePinnedFetch
        ? await fetchWithPinnedDns(
            endpoint,
            {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
              },
              body: serializedBody,
              signal: linked.signal,
            },
            pinnedAddresses,
          )
        : await effectiveFetch(endpoint, {
            method: 'POST',
            redirect: 'manual',
            headers: {
              'Content-Type': 'application/json',
            },
            body: serializedBody,
            signal: linked.signal,
          });

      if (signal?.aborted) {
        void response.body?.cancel?.().catch(() => undefined);
        return buildCancelledSearchResult();
      }

      if (isRedirectStatus(response.status)) {
        void response.body?.cancel?.().catch(() => undefined);
        return buildErrorSearchResult(
          'error',
          'forbidden',
          false,
          '联网搜索接口发生了重定向，为防止密钥泄露已拒绝请求，请填写最终地址。',
        );
      }

      if (!response.ok) {
        const errorText = await readBoundedTextWithAbort(response, 64 * 1024, {
          signal: linked.signal,
          externalSignal: signal,
        }).catch((readErr) => {
          if (
            isAIRunCancelledError(readErr, signal)
            || (readErr instanceof Error && readErr.message === 'timeout')
          ) {
            throw readErr;
          }
          return '';
        });
        return mapWebSearchHttpStatusError(response.status, apiKey, errorText);
      }

      payload = await readBoundedJsonBody(response, MAX_WEB_SEARCH_BYTES, {
        signal: linked.signal,
        externalSignal: signal,
      });
      if (signal?.aborted) {
        return buildCancelledSearchResult();
      }
    } catch (error) {
      if (isAIRunCancelledError(error, signal)) {
        return buildCancelledSearchResult();
      }
      const isTimeout = error instanceof Error
        && (error.name === 'TimeoutError' || error.name === 'AbortError' || error.message === 'timeout');
      const code: AIAssistantParseErrorCode = isTimeout ? 'timeout' : 'network';
      // Tavily api_key 位于 JSON 请求体而非 HTTP 请求头，不得将 ByteString 等底层请求错误误归因给密钥字符。
      const message = toUserFriendlyErrorMessage(
        formatSafeErrorSnippet(
          error instanceof Error ? error.message : String(error ?? ''),
          [apiKey],
        ),
        '联网搜索请求失败，请检查网络连接后重试。',
      );
      return buildErrorSearchResult('error', code, true, message);
    } finally {
      linked.dispose();
    }

    const rawResults = typeof payload === 'object' && payload !== null
      && Array.isArray((payload as { results?: unknown }).results)
      ? (payload as { results: unknown[] }).results
      : [];
    const results: AIWebSearchRawResult[] = rawResults
      .map((item): AIWebSearchRawResult | null => {
        if (typeof item !== 'object' || item === null) {
          return null;
        }
        const record = item as { title?: unknown; url?: unknown; content?: unknown };
        const safeUrl = sanitizeSearchResultUrl(record.url);
        if (!safeUrl) {
          return null;
        }
        return {
          url: safeUrl,
          title: truncatePreservingSurrogates(
            typeof record.title === 'string' ? record.title.trim() : '',
            MAX_RESULT_TITLE_CHARS,
          ),
          snippet: truncatePreservingSurrogates(
            typeof record.content === 'string' ? record.content.trim() : '',
            MAX_RESULT_SNIPPET_CHARS,
          ),
        };
      })
      .filter((item): item is AIWebSearchRawResult => item !== null)
      .slice(0, 5);

    const providerAnswerRaw = typeof payload === 'object' && payload !== null
      && typeof (payload as { answer?: unknown }).answer === 'string'
      ? ((payload as { answer: string }).answer || '').trim()
      : '';
    const providerAnswer = providerAnswerRaw
      ? truncatePreservingSurrogates(providerAnswerRaw, MAX_ANSWER_CHARS)
      : '';

    return {
      ok: true,
      status: 'searched',
      answer: providerAnswer || buildAnswerFromResults(query, results),
      citations: buildResultCitations(results),
    };
  };

  return {
    readConfig,
    saveConfig: (config) => {
      if (config && typeof config === 'object' && !Array.isArray(config)) {
        const rawEndpoint = (config as { endpoint?: unknown }).endpoint;
        if (rawEndpoint !== undefined && rawEndpoint !== null) {
          if (typeof rawEndpoint !== 'string') {
            throw new Error('自定义联网搜索服务地址格式无效，请填写有效的 HTTPS 网址。');
          }
          const trimmedEndpoint = rawEndpoint.trim();
          if (trimmedEndpoint && !normalizeWebSearchEndpoint(trimmedEndpoint)) {
            throw new Error('自定义联网搜索服务地址无效，请填写有效的 HTTPS 网址（不支持本机、内网或带账号密码的地址）。');
          }
        }
      }
      const normalized = normalizeWebSearchConfig(config);
      deps.configStore?.set(CONFIG_STORE_KEY, normalized);
      return normalized;
    },
    runSearch: async (query, options) => {
      const trimmedQuery = typeof query === 'string' ? query.trim() : '';
      if (!trimmedQuery) {
        return buildErrorSearchResult('error', 'missing-input', false, '搜索内容为空。');
      }

      return withRunCancellation(options?.runId, async (runSignal) => {
        const linked = createLinkedAbortSignal(options?.signal, runSignal);
        try {
          if (linked.signal?.aborted) {
            return buildCancelledSearchResult();
          }

          const rawConfig = deps.configStore?.get(CONFIG_STORE_KEY);
          const invalidEndpoint = extractInvalidWebSearchEndpoint(rawConfig);
          if (invalidEndpoint) {
            return buildErrorSearchResult(
              'error',
              'bad-request',
              false,
              invalidEndpoint.message || AI_WEB_SEARCH_INVALID_ENDPOINT_MESSAGE,
            );
          }

          const config = normalizeWebSearchConfig(rawConfig);
          if (!config.enabled) {
            return {
              ok: true,
              status: 'disabled',
              message: '联网搜索未开启。',
              answer: '',
              citations: [],
            };
          }

          if (config.provider === 'native') {
            // provider 原生搜索工具面尚未接入（无对应 provider 端点实现），如实返回结构化不可用并指引重新保存切换。
            return buildErrorSearchResult(
              'unavailable',
              'unknown',
              false,
              AI_WEB_SEARCH_LEGACY_NATIVE_NOTICE,
            );
          }

          return await tavilySearch(trimmedQuery, config, linked.signal);
        } finally {
          linked.dispose();
        }
      });
    },
  };
};

let webSearchService: AIWebSearchService | null = null;

export const getAIWebSearchService = (): AIWebSearchService | null => webSearchService;

export const setupAIWebSearch = (): void => {
  webSearchService = createAIWebSearchService({
    configStore: getSharedConfigStore('lifemanager'),
    secretStore: getAiSecretStore(),
  });

  ipcMain.removeHandler('ai:web-search-config:read');
  ipcMain.removeHandler('ai:web-search-config:save');

  ipcMain.handle('ai:web-search-config:read', (event) => {
    assertMainWindowSender(event, 'ai:web-search-config:read');
    return webSearchService?.readConfig();
  });
  ipcMain.handle('ai:web-search-config:save', (event, config: AIWebSearchConfig) => {
    assertMainWindowSender(event, 'ai:web-search-config:save');
    return webSearchService?.saveConfig(config);
  });
};

/** 供 webSearch.test.ts 观测内部行为的确定性回答拼装。 */
export const buildAIWebSearchAnswerForTest = buildAnswerFromResults;
export const normalizeAIWebSearchConfigForTest = normalizeWebSearchConfig;
