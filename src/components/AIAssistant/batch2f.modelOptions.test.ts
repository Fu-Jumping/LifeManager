import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AIModelDiscoveryService } from '../../services/aiModelDiscovery';
import {
  clearAIModelOptionsCache,
  useAIChatModelOptions,
} from './useAIChatModelOptions';

const fs = process.getBuiltinModule('fs');
const path = process.getBuiltinModule('path');

describe('Batch 2F AUD-176: useAIChatModelOptions stale cache eviction & failure invalidation', () => {
  beforeEach(() => {
    clearAIModelOptionsCache();
    vi.clearAllMocks();
  });

  it('evicts stale cached models when explicit refresh fails so remount re-fetches instead of serving stale list', async () => {
    let currentTime = 1_000_000;
    const listModels = vi
      .fn<AIModelDiscoveryService['listModels']>()
      .mockResolvedValueOnce({
        ok: true,
        providerPreset: 'openai',
        providerKind: 'openai-compatible',
        normalizedBaseUrl: 'https://api.example.com/v1',
        secretVersion: 1,
        models: [{ id: 'gpt-4o', label: 'gpt-4o' }],
        discoveredAt: '2026-05-10T10:00:00.000Z',
        latencyMs: 20,
        message: 'ok',
        error: null,
      })
      .mockResolvedValueOnce({
        ok: false,
        providerPreset: 'openai',
        providerKind: 'openai-compatible',
        normalizedBaseUrl: 'https://api.example.com/v1',
        secretVersion: 1,
        models: [],
        discoveredAt: '2026-05-10T10:00:01.000Z',
        latencyMs: 20,
        message: 'network error',
        error: {
          code: 'network',
          message: 'network error',
          retryable: true,
        },
      })
      .mockResolvedValueOnce({
        ok: true,
        providerPreset: 'openai',
        providerKind: 'openai-compatible',
        normalizedBaseUrl: 'https://api.example.com/v1',
        secretVersion: 1,
        models: [{ id: 'gpt-4.1', label: 'gpt-4.1' }],
        discoveredAt: '2026-05-10T10:00:02.000Z',
        latencyMs: 20,
        message: 'ok',
        error: null,
      });

    const service: AIModelDiscoveryService = { listModels };
    const input = {
      providerPreset: 'openai',
      baseUrl: 'https://api.example.com/v1',
      secretVersion: 1,
      enabled: true,
    };

    const first = renderHook(
      (props) => useAIChatModelOptions(props, { service, now: () => currentTime }),
      { initialProps: input },
    );

    await waitFor(() => expect(first.result.current.loading).toBe(false));
    expect(first.result.current.models.map((item) => item.id)).toEqual(['gpt-4o']);

    currentTime += 1_000;
    act(() => {
      first.result.current.refresh();
    });

    await waitFor(() => expect(first.result.current.loading).toBe(false));
    expect(first.result.current.error).toBeTruthy();
    first.unmount();

    // Still well within 5-minute TTL, remount must re-fetch rather than resurrecting gpt-4o.
    currentTime += 5_000;
    const second = renderHook(
      (props) => useAIChatModelOptions(props, { service, now: () => currentTime }),
      { initialProps: input },
    );

    await waitFor(() => expect(second.result.current.loading).toBe(false));
    expect(listModels).toHaveBeenCalledTimes(3);
    expect(second.result.current.models.map((item) => item.id)).toEqual(['gpt-4.1']);
    second.unmount();
  });

  it('caps cacheStore at 20 entries using LRU eviction', async () => {
    const currentTime = 2_000_000;
    const listModels = vi.fn<AIModelDiscoveryService['listModels']>(async (req) => ({
      ok: true,
      providerPreset: req.providerPreset,
      providerKind: 'openai-compatible',
      normalizedBaseUrl: req.baseUrl ?? '',
      secretVersion: 1,
      models: [{ id: `model-${req.baseUrl}`, label: `model-${req.baseUrl}` }],
      discoveredAt: '2026-05-10T10:00:00.000Z',
      latencyMs: 5,
      message: 'ok',
      error: null,
    }));
    const service: AIModelDiscoveryService = { listModels };

    const { rerender, unmount } = renderHook(
      ({ idx }: { idx: number }) =>
        useAIChatModelOptions(
          {
            providerPreset: 'openai',
            baseUrl: `https://api-${idx}.example.com/v1`,
            secretVersion: 1,
            enabled: true,
          },
          { service, now: () => currentTime },
        ),
      { initialProps: { idx: 0 } },
    );

    for (let idx = 0; idx < 21; idx += 1) {
      rerender({ idx });
      await waitFor(() => expect(listModels).toHaveBeenCalledTimes(idx + 1));
    }

    // Revisiting idx=0 (evicted as oldest of 21) must trigger a new fetch (#22).
    rerender({ idx: 0 });
    await waitFor(() => expect(listModels).toHaveBeenCalledTimes(22));
    unmount();
  });

  it('wires clearAIModelOptionsCache into AIAssistantPage secret/settings change handlers', () => {
    expect(fs).toBeDefined();
    expect(path).toBeDefined();
    const indexPath = path!.resolve(process.cwd(), 'src/pages/AIAssistant/index.tsx');
    const source = fs!.readFileSync(indexPath, 'utf8');
    expect(source).toContain('clearAIModelOptionsCache');
    expect(source).toMatch(/handleDbUpdate[\s\S]*clearAIModelOptionsCache/);
    expect(source).toMatch(/handleAiSecretStatusChanged[\s\S]*clearAIModelOptionsCache/);
  });
});
