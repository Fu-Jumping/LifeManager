import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AIModelDiscoveryService } from '../../services/aiModelDiscovery';
import type { AIModelDiscoveryResult } from '../../shared/ai/providerTypes';
import {
  clearAIModelOptionsCache,
  useAIChatModelOptions,
} from './useAIChatModelOptions';

const createResult = (overrides: Partial<AIModelDiscoveryResult> = {}): AIModelDiscoveryResult => ({
  ok: true,
  providerPreset: 'siliconflow',
  providerKind: 'openai-compatible',
  endpointTier: 'official',
  normalizedBaseUrl: 'https://api.siliconflow.cn/v1',
  secretVersion: 1,
  discoveredAt: '2026-10-12T00:00:00.000Z',
  latencyMs: 100,
  message: '已发现 2 个可选模型',
  warnings: [],
  models: [
    { id: 'Qwen/Qwen3-8B', label: 'Qwen/Qwen3-8B' },
    { id: 'THUDM/GLM-4-9B', label: 'THUDM/GLM-4-9B' },
  ],
  error: null,
  ...overrides,
});

const createService = (
  impl: () => Promise<AIModelDiscoveryResult>,
): AIModelDiscoveryService & { listModels: ReturnType<typeof vi.fn> } => ({
  listModels: vi.fn(impl),
});

describe('useAIChatModelOptions', () => {
  beforeEach(() => {
    clearAIModelOptionsCache();
  });

  it('does not request and reports notConfigured when disabled', async () => {
    const service = createService(async () => createResult());

    const { result } = renderHook(() => useAIChatModelOptions(
      { providerPreset: 'siliconflow', baseUrl: '', enabled: false },
      { service },
    ));

    expect(result.current.notConfigured).toBe(true);
    expect(result.current.loading).toBe(false);
    expect(result.current.models).toEqual([]);
    expect(service.listModels).not.toHaveBeenCalled();
  });

  it('loads models on mount and serves the cache on the next mount', async () => {
    const service = createService(async () => createResult());

    const first = renderHook(() => useAIChatModelOptions(
      { providerPreset: 'siliconflow', baseUrl: 'https://api.siliconflow.cn/v1', secretVersion: 1, enabled: true },
      { service },
    ));
    await waitFor(() => expect(first.result.current.loading).toBe(false));
    expect(first.result.current.models).toHaveLength(2);
    expect(service.listModels).toHaveBeenCalledTimes(1);

    first.unmount();

    const second = renderHook(() => useAIChatModelOptions(
      { providerPreset: 'siliconflow', baseUrl: 'https://api.siliconflow.cn/v1', secretVersion: 1, enabled: true },
      { service },
    ));
    expect(second.result.current.loading).toBe(false);
    expect(second.result.current.models).toHaveLength(2);
    expect(service.listModels).toHaveBeenCalledTimes(1);
  });

  it('re-requests when the cache key changes (secret version bump)', async () => {
    const service = createService(async () => createResult());

    const { result, rerender } = renderHook(
      ({ secretVersion }: { secretVersion: number }) => useAIChatModelOptions(
        { providerPreset: 'siliconflow', baseUrl: 'https://api.siliconflow.cn/v1', secretVersion, enabled: true },
        { service },
      ),
      { initialProps: { secretVersion: 1 } },
    );
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(service.listModels).toHaveBeenCalledTimes(1);

    rerender({ secretVersion: 2 });
    await waitFor(() => expect(service.listModels).toHaveBeenCalledTimes(2));
  });

  it('exposes the failure message without caching failed discovery', async () => {
    const service = createService(async () => createResult({
      ok: false,
      models: [],
      message: '模型探测失败',
      error: {
        code: 'unauthorized',
        retryable: false,
        message: 'API Key 无效',
      },
    }));

    const { result } = renderHook(() => useAIChatModelOptions(
      { providerPreset: 'siliconflow', baseUrl: 'https://api.siliconflow.cn/v1', enabled: true },
      { service },
    ));

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.error).toBe('访问密钥无效');
    expect(result.current.models).toEqual([]);

    // 失败不落缓存：重新挂载会再次请求而不是静默复用空列表。
    const again = renderHook(() => useAIChatModelOptions(
      { providerPreset: 'siliconflow', baseUrl: 'https://api.siliconflow.cn/v1', enabled: true },
      { service },
    ));
    await waitFor(() => {
      expect(service.listModels).toHaveBeenCalledTimes(2);
      expect(again.result.current.error).toBe('访问密钥无效');
    });
  });

  it('reports thrown errors as a readable message', async () => {
    const service = createService(async () => {
      throw new Error('network down');
    });

    const { result } = renderHook(() => useAIChatModelOptions(
      { providerPreset: 'siliconflow', baseUrl: 'https://api.siliconflow.cn/v1', enabled: true },
      { service },
    ));

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.error).toBe('模型列表获取失败，请检查网络或配置');
  });

  it('refresh() forces a cache bypass', async () => {
    const service = createService(async () => createResult());

    const { result } = renderHook(() => useAIChatModelOptions(
      { providerPreset: 'siliconflow', baseUrl: 'https://api.siliconflow.cn/v1', enabled: true },
      { service },
    ));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(service.listModels).toHaveBeenCalledTimes(1);

    await act(async () => {
      result.current.refresh();
    });
    await waitFor(() => expect(service.listModels).toHaveBeenCalledTimes(2));
  });

  it('ignores stale responses after inputs change', async () => {
    let resolveFirst: (value: AIModelDiscoveryResult) => void = () => {};
    const firstCall = new Promise<AIModelDiscoveryResult>((resolve) => {
      resolveFirst = resolve;
    });
    let call = 0;
    const service = createService(() => {
      call += 1;
      if (call === 1) {
        return firstCall;
      }
      return Promise.resolve(createResult({
        models: [{ id: 'fresh-model', label: 'fresh-model' }],
      }));
    });

    const { result, rerender } = renderHook(
      ({ baseUrl }: { baseUrl: string }) => useAIChatModelOptions(
        { providerPreset: 'siliconflow', baseUrl, enabled: true },
        { service },
      ),
      { initialProps: { baseUrl: 'https://api.siliconflow.cn/v1' } },
    );

    rerender({ baseUrl: 'https://api.other.cn/v1' });
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.models).toEqual([{ id: 'fresh-model', label: 'fresh-model' }]);

    // 迟到的旧响应不得覆盖新状态。
    await act(async () => {
      resolveFirst(createResult({ models: [{ id: 'stale-model', label: 'stale-model' }] }));
    });
    expect(result.current.models).toEqual([{ id: 'fresh-model', label: 'fresh-model' }]);
  });

  it('AI-042: invalidates in-flight request when switching to a cached provider', async () => {
    let resolveSlowA: (value: AIModelDiscoveryResult) => void = () => {};
    let call = 0;
    const service = createService(() => {
      call += 1;
      if (call === 1) {
        // 先为渠道 B 写入新鲜缓存
        return Promise.resolve(createResult({
          models: [{ id: 'provider-b-model', label: 'provider-b-model' }],
        }));
      }
      // 渠道 A 的慢请求
      return new Promise<AIModelDiscoveryResult>((resolve) => {
        resolveSlowA = resolve;
      });
    });

    const { result, rerender } = renderHook(
      ({ preset, baseUrl }: { preset: string; baseUrl: string }) => useAIChatModelOptions(
        { providerPreset: preset, baseUrl, secretVersion: 1, enabled: true },
        { service },
      ),
      { initialProps: { preset: 'openai', baseUrl: 'https://api.openai.com/v1' } },
    );
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.models).toEqual([{ id: 'provider-b-model', label: 'provider-b-model' }]);

    // 切到慢渠道 A：切换瞬间必须清空上一渠道模型列表
    rerender({ preset: 'siliconflow', baseUrl: 'https://api.siliconflow.cn/v1' });
    expect(result.current.models).toEqual([]);
    expect(result.current.loading).toBe(true);

    // 切回已有新鲜缓存的渠道 B：应立即展示 B 模型并作废 A 的在途请求
    rerender({ preset: 'openai', baseUrl: 'https://api.openai.com/v1' });
    expect(result.current.loading).toBe(false);
    expect(result.current.models).toEqual([{ id: 'provider-b-model', label: 'provider-b-model' }]);

    await act(async () => {
      resolveSlowA(createResult({
        models: [{ id: 'provider-a-stale', label: 'provider-a-stale' }],
      }));
    });
    expect(result.current.models).toEqual([{ id: 'provider-b-model', label: 'provider-b-model' }]);
  });

  it('AI-042: clears previous provider models when next provider throws and invalidates on unmount', async () => {
    let resolveUnmounted: (value: AIModelDiscoveryResult) => void = () => {};
    let call = 0;
    const service = createService(() => {
      call += 1;
      if (call === 1) {
        return Promise.resolve(createResult({
          models: [{ id: 'provider-a-model', label: 'provider-a-model' }],
        }));
      }
      if (call === 2) {
        return Promise.reject(new Error('network fail'));
      }
      return new Promise<AIModelDiscoveryResult>((resolve) => {
        resolveUnmounted = resolve;
      });
    });

    const { result, rerender, unmount } = renderHook(
      ({ preset, baseUrl }: { preset: string; baseUrl: string }) => useAIChatModelOptions(
        { providerPreset: preset, baseUrl, secretVersion: 1, enabled: true },
        { service },
      ),
      { initialProps: { preset: 'openai', baseUrl: 'https://api.openai.com/v1' } },
    );
    await waitFor(() => expect(result.current.models).toHaveLength(1));

    rerender({ preset: 'siliconflow', baseUrl: 'https://api.siliconflow.cn/v1' });
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.error).toBe('模型列表获取失败，请检查网络或配置');
    expect(result.current.models).toEqual([]);

    rerender({ preset: 'deepseek', baseUrl: 'https://api.deepseek.com/v1' });
    unmount();
    await act(async () => {
      resolveUnmounted(createResult({ models: [{ id: 'late-after-unmount', label: 'late-after-unmount' }] }));
    });
  });
});
