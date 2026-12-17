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
import Store from 'electron-store';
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

export const AI_WEB_SEARCH_DEFAULT_ENDPOINT = 'https://api.tavily.com/search';

export type AIWebSearchProviderKind = 'native' | 'tavily';

export interface AIWebSearchConfig {
  enabled: boolean;
  provider: AIWebSearchProviderKind;
  endpoint?: string;
}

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

const DEFAULT_WEB_SEARCH_CONFIG: AIWebSearchConfig = {
  enabled: false,
  provider: 'tavily',
  endpoint: undefined,
};

const isWebSearchProviderKind = (value: unknown): value is AIWebSearchProviderKind =>
  value === 'native' || value === 'tavily';

const normalizeWebSearchConfig = (value: unknown): AIWebSearchConfig => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return { ...DEFAULT_WEB_SEARCH_CONFIG };
  }

  const raw = value as Partial<AIWebSearchConfig>;
  const endpoint = typeof raw.endpoint === 'string' && raw.endpoint.trim()
    ? raw.endpoint.trim()
    : undefined;

  return {
    enabled: raw.enabled === true,
    provider: isWebSearchProviderKind(raw.provider) ? raw.provider : 'tavily',
    endpoint,
  };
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

  const lines = results.map((result, index) =>
    `${index + 1}. [${result.title || result.url}](${result.url})\n   ${result.snippet}`);
  return `「${query}」的联网检索结果（${results.length} 条来源）：\n\n${lines.join('\n\n')}`;
};

export interface AIWebSearchService {
  readConfig: () => AIWebSearchConfig;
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
  now?: () => string;
}

export const createAIWebSearchService = (
  deps: CreateAIWebSearchServiceDeps = {},
): AIWebSearchService => {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const secretStore = deps.secretStore ?? null;
  const now = deps.now ?? (() => new Date().toISOString());

  const readConfig = (): AIWebSearchConfig =>
    normalizeWebSearchConfig(deps.configStore?.get(CONFIG_STORE_KEY));

  const tavilySearch = async (
    query: string,
    config: AIWebSearchConfig,
    signal?: AbortSignal,
  ): Promise<AIWebSearchRunResult> => {
    if (signal?.aborted) {
      return buildCancelledSearchResult();
    }
    if (!secretStore) {
      return {
        ok: false,
        status: 'unavailable',
        message: '搜索密钥存储尚未就绪，暂时无法联网搜索。',
        answer: '',
        citations: [],
      };
    }

    const apiKey = secretStore.readSearchApiKey();
    if (!apiKey) {
      return {
        ok: false,
        status: 'unavailable',
        message: '尚未填写联网搜索密钥，暂时无法联网查询，请先在设置中配置。',
        answer: '',
        citations: [],
      };
    }

    if (signal?.aborted) {
      return buildCancelledSearchResult();
    }

    const endpoint = config.endpoint?.trim() || AI_WEB_SEARCH_DEFAULT_ENDPOINT;
    const linked = createLinkedAbortSignal(createAbortSignal(15_000), signal);
    let payload: unknown;
    try {
      const response = await fetchImpl(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          api_key: apiKey,
          query,
          max_results: 5,
        }),
        signal: linked.signal,
      });

      if (signal?.aborted) {
        return buildCancelledSearchResult();
      }

      if (!response.ok) {
        const errorText = await response.text().catch(() => '');
        if (response.status === 401 || response.status === 403) {
          return {
            ok: false,
            status: 'error',
            message: `联网搜索密钥认证失败（HTTP ${response.status}），请在设置中检查联网搜索 API Key 是否有效。`,
            answer: '',
            citations: [],
          };
        }
        return {
          ok: false,
          status: 'error',
          message: toUserFriendlyErrorMessage(
            `HTTP ${response.status} ${errorText.slice(0, 120)}`,
            '联网搜索服务暂时不可用，请稍后重试。',
          ),
          answer: '',
          citations: [],
        };
      }

      payload = await response.json();
      if (signal?.aborted) {
        return buildCancelledSearchResult();
      }
    } catch (error) {
      if (isAIRunCancelledError(error, signal)) {
        return buildCancelledSearchResult();
      }
      return {
        ok: false,
        status: 'error',
        message: toUserFriendlyErrorMessage(error, '联网搜索请求失败，请检查网络连接后重试。'),
        answer: '',
        citations: [],
      };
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
        if (typeof record.url !== 'string' || !record.url.trim()) {
          return null;
        }
        return {
          url: record.url,
          title: typeof record.title === 'string' ? record.title : '',
          snippet: typeof record.content === 'string' ? record.content : '',
        };
      })
      .filter((item): item is AIWebSearchRawResult => item !== null)
      .slice(0, 5);

    const providerAnswer = typeof payload === 'object' && payload !== null
      && typeof (payload as { answer?: unknown }).answer === 'string'
      ? ((payload as { answer: string }).answer || '')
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
      const normalized = normalizeWebSearchConfig(config);
      deps.configStore?.set(CONFIG_STORE_KEY, normalized);
      return normalized;
    },
    runSearch: async (query, options) => {
      const trimmedQuery = typeof query === 'string' ? query.trim() : '';
      if (!trimmedQuery) {
        return {
          ok: false,
          status: 'error',
          message: '搜索内容为空。',
          answer: '',
          citations: [],
        };
      }

      return withRunCancellation(options?.runId, async (runSignal) => {
        const linked = createLinkedAbortSignal(options?.signal, runSignal);
        try {
          if (linked.signal?.aborted) {
            return buildCancelledSearchResult();
          }

          const config = readConfig();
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
            // provider 原生搜索工具面尚未接入（无对应 provider 端点实现），如实返回结构化不可用。
            return {
              ok: false,
              status: 'unavailable',
              message: '当前所选 AI 服务暂不支持直接联网搜索，请在设置中切换为专用搜索服务。',
              answer: '',
              citations: [],
            };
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
    configStore: new Store({ projectName: 'lifemanager' }),
    secretStore: getAiSecretStore(),
  });

  ipcMain.removeHandler('ai:web-search');
  ipcMain.removeHandler('ai:web-search-config:read');
  ipcMain.removeHandler('ai:web-search-config:save');

  ipcMain.handle(
    'ai:web-search',
    async (_event, input: { query?: string; runId?: string }, runId?: string) => {
      const resolvedRunId = typeof runId === 'string' && runId.trim()
        ? runId.trim()
        : typeof input?.runId === 'string' && input.runId.trim()
          ? input.runId.trim()
          : undefined;
      return webSearchService?.runSearch(
        typeof input?.query === 'string' ? input.query : '',
        resolvedRunId ? { runId: resolvedRunId } : undefined,
      );
    },
  );
  ipcMain.handle('ai:web-search-config:read', () => webSearchService?.readConfig());
  ipcMain.handle('ai:web-search-config:save', (_event, config: AIWebSearchConfig) =>
    webSearchService?.saveConfig(config));
};

/** 供 webSearch.test.ts 观测内部行为的确定性回答拼装。 */
export const buildAIWebSearchAnswerForTest = buildAnswerFromResults;
export const normalizeAIWebSearchConfigForTest = normalizeWebSearchConfig;
