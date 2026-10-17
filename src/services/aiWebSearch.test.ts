import { describe, expect, it, vi } from 'vitest';
import { runAIWebSearch } from './aiWebSearch';

const NOW = '2026-05-24T09:00:00.000Z';

describe('runAIWebSearch', () => {
  it('returns without external request when web search is disabled', async () => {
    const nativeSearch = vi.fn();

    const result = await runAIWebSearch({
      query: '最新睡眠建议',
      enabled: false,
      providerCapabilities: { supportsWebSearch: true },
      nativeSearch,
      nowIso: NOW,
    });

    expect(result.status).toBe('disabled');
    expect(nativeSearch).not.toHaveBeenCalled();
    expect(result.results).toEqual([]);
  });

  it('uses model-native search when the provider supports web search', async () => {
    const nativeSearch = vi.fn(async () => [
      {
        url: 'https://example.com/native',
        title: 'Native Result',
        snippet: 'native snippet',
      },
    ]);

    const result = await runAIWebSearch({
      query: '最新睡眠建议',
      enabled: true,
      providerCapabilities: { supportsWebSearch: true },
      nativeSearch,
      nowIso: NOW,
    });

    expect(result.path).toBe('model-native');
    expect(nativeSearch).toHaveBeenCalledWith({
      query: '最新睡眠建议',
      localContextSnippets: undefined,
    });
  });

  it('uses Tavily-like search when model-native search is unavailable and config exists', async () => {
    const tavilySearch = vi.fn(async () => [
      {
        url: 'https://example.com/tavily',
        title: 'Tavily Result',
        snippet: 'tavily snippet',
      },
    ]);

    const result = await runAIWebSearch({
      query: '最新睡眠建议',
      enabled: true,
      providerCapabilities: {},
      tavilyConfig: {
        endpoint: 'https://api.tavily.example/search',
        hasApiKey: true,
      },
      tavilySearch,
      nowIso: NOW,
    });

    expect(result.path).toBe('tavily-like');
    expect(tavilySearch).toHaveBeenCalled();
  });

  it('sends only the user query by default', async () => {
    const nativeSearch = vi.fn(async () => []);

    await runAIWebSearch({
      query: '最新睡眠建议',
      enabled: true,
      providerCapabilities: { supportsWebSearch: true },
      nativeSearch,
      nowIso: NOW,
    });

    expect(nativeSearch).toHaveBeenCalledWith({
      query: '最新睡眠建议',
      localContextSnippets: undefined,
    });
  });

  it('requires consent before sending local record snippets', async () => {
    const nativeSearch = vi.fn(async () => []);

    const result = await runAIWebSearch({
      query: '结合我的记录找睡眠建议',
      enabled: true,
      providerCapabilities: { supportsWebSearch: true },
      localContextSnippets: ['昨晚 01:00 入睡'],
      consentToSendLocalContext: false,
      nativeSearch,
      nowIso: NOW,
    });

    expect(result.status).toBe('requires-consent');
    expect(nativeSearch).not.toHaveBeenCalled();
  });

  it('normalizes search results with fetchedAt metadata', async () => {
    const nativeSearch = vi.fn(async () => [
      {
        url: 'https://example.com/sleep',
        title: 'Sleep Guide',
        snippet: '固定起床时间。',
      },
    ]);

    const result = await runAIWebSearch({
      query: '最新睡眠建议',
      enabled: true,
      providerCapabilities: { supportsWebSearch: true },
      nativeSearch,
      nowIso: NOW,
    });

    expect(result.results[0]).toEqual({
      url: 'https://example.com/sleep',
      title: 'Sleep Guide',
      snippet: '固定起床时间。',
      fetchedAt: NOW,
    });
  });

  it('labels web citations with the web source type instead of systemSummary (侧边栏#3)', async () => {
    const nativeSearch = vi.fn(async () => [
      {
        url: 'https://example.com/sleep',
        title: 'Sleep Guide',
        snippet: '固定起床时间。',
      },
    ]);

    const result = await runAIWebSearch({
      query: '最新睡眠建议',
      enabled: true,
      providerCapabilities: { supportsWebSearch: true },
      nativeSearch,
      nowIso: NOW,
    });

    expect(result.citations).toHaveLength(1);
    expect(result.citations[0]).toMatchObject({
      evidenceId: 'https://example.com/sleep',
      label: 'Sleep Guide',
      sourceType: 'web',
      sourceId: 'https://example.com/sleep',
      excerpt: '固定起床时间。',
    });
  });
});
