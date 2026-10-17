import type { AIProviderCapabilitySnapshot } from '../shared/ai/providerTypes';
import type {
  AIAssistantCitation,
  AIWebSearchPath,
  AIWebSearchResultItem,
} from '../types/ai';

export interface AIWebSearchRawResult {
  url: string;
  title: string;
  snippet: string;
}

export interface AIWebSearchTavilyConfig {
  endpoint: string;
  hasApiKey: boolean;
}

export interface RunAIWebSearchInput {
  query: string;
  enabled: boolean;
  providerCapabilities: AIProviderCapabilitySnapshot;
  tavilyConfig?: AIWebSearchTavilyConfig | null;
  localContextSnippets?: string[];
  consentToSendLocalContext?: boolean;
  nativeSearch?: (input: {
    query: string;
    localContextSnippets?: string[];
  }) => Promise<AIWebSearchRawResult[]>;
  tavilySearch?: (input: {
    query: string;
    localContextSnippets?: string[];
    config: AIWebSearchTavilyConfig;
  }) => Promise<AIWebSearchRawResult[]>;
  nowIso?: string;
}

export interface RunAIWebSearchResult {
  status: 'disabled' | 'requires-consent' | 'unavailable' | 'searched';
  path: AIWebSearchPath | null;
  results: AIWebSearchResultItem[];
  citations: AIAssistantCitation[];
  sentLocalContext: boolean;
}

const normalizeResults = (
  results: AIWebSearchRawResult[],
  fetchedAt: string,
): AIWebSearchResultItem[] =>
  results.map((result) => ({
    url: result.url,
    title: result.title,
    snippet: result.snippet,
    fetchedAt,
  }));

const createCitations = (
  results: AIWebSearchResultItem[],
): AIAssistantCitation[] =>
  results.map((result) => ({
    evidenceId: result.url,
    label: result.title,
    // 侧边栏#3：联网检索来源是网页而非系统摘要，右栏依据页签按「网页来源」标注。
    sourceType: 'web',
    sourceId: result.url,
    excerpt: result.snippet,
  }));

const emptyResult = (
  status: RunAIWebSearchResult['status'],
): RunAIWebSearchResult => ({
  status,
  path: null,
  results: [],
  citations: [],
  sentLocalContext: false,
});

export const runAIWebSearch = async (
  input: RunAIWebSearchInput,
): Promise<RunAIWebSearchResult> => {
  if (!input.enabled) {
    return emptyResult('disabled');
  }

  const hasLocalContext = (input.localContextSnippets ?? []).length > 0;
  if (hasLocalContext && !input.consentToSendLocalContext) {
    return emptyResult('requires-consent');
  }

  const localContextSnippets = hasLocalContext
    ? input.localContextSnippets
    : undefined;
  const nowIso = input.nowIso ?? new Date().toISOString();

  let path: AIWebSearchPath | null = null;
  let rawResults: AIWebSearchRawResult[] | null = null;

  if (input.providerCapabilities.supportsWebSearch && input.nativeSearch) {
    path = 'model-native';
    rawResults = await input.nativeSearch({
      query: input.query,
      localContextSnippets,
    });
  } else if (
    input.tavilyConfig?.endpoint
    && input.tavilyConfig.hasApiKey
    && input.tavilySearch
  ) {
    path = 'tavily-like';
    rawResults = await input.tavilySearch({
      query: input.query,
      localContextSnippets,
      config: input.tavilyConfig,
    });
  }

  if (!path || !rawResults) {
    return emptyResult('unavailable');
  }

  const results = normalizeResults(rawResults, nowIso);
  return {
    status: 'searched',
    path,
    results,
    citations: createCitations(results),
    sentLocalContext: Boolean(localContextSnippets),
  };
};
