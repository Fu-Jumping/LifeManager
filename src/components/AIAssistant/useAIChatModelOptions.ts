import { useCallback, useEffect, useRef, useState } from 'react';
import type { AIModelDiscoveryService } from '../../services/aiModelDiscovery';
import { aiModelDiscoveryService } from '../../services/aiModelDiscovery';
import { toUserFriendlyErrorMessage } from '../../shared/ai/userFacingCopy';
import {
  buildAIModelOptionsCacheKey,
  isAIModelOptionsCacheFresh,
  type AIModelOptionsCacheEntry,
} from './modelSelectUtils';

export interface UseAIChatModelOptionsInput {
  providerPreset: string;
  baseUrl: string;
  secretVersion?: number;
  /** API Key 与 Base URL 均就绪才发起发现；否则进入 notConfigured 态且不请求。 */
  enabled: boolean;
}

export interface UseAIChatModelOptionsResult {
  models: AIModelDiscoveryServiceResultModels;
  loading: boolean;
  error: string | null;
  notConfigured: boolean;
  refresh: () => void;
}

type AIModelDiscoveryServiceResultModels = Awaited<ReturnType<AIModelDiscoveryService['listModels']>>['models'];

const MAX_MODEL_CACHE_ENTRIES = 20;

const cacheStore = new Map<string, AIModelOptionsCacheEntry>();

const setCachedModelOptions = (key: string, entry: AIModelOptionsCacheEntry): void => {
  if (cacheStore.has(key)) {
    cacheStore.delete(key);
  }
  cacheStore.set(key, entry);
  while (cacheStore.size > MAX_MODEL_CACHE_ENTRIES) {
    const oldestKey = cacheStore.keys().next().value;
    if (oldestKey === undefined) {
      break;
    }
    cacheStore.delete(oldestKey);
  }
};

export const clearAIModelOptionsCache = (): void => {
  cacheStore.clear();
};

export const useAIChatModelOptions = (
  {
    providerPreset,
    baseUrl,
    secretVersion,
    enabled,
  }: UseAIChatModelOptionsInput,
  deps: {
    service?: AIModelDiscoveryService;
    now?: () => number;
  } = {},
): UseAIChatModelOptionsResult => {
  const [modelsState, setModelsState] = useState<{
    key: string;
    models: AIModelDiscoveryServiceResultModels;
  }>({ key: '', models: [] });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const requestIdRef = useRef(0);
  // refresh 递增会让 effect 重跑并仅在本次跳过缓存，不永久污染后续切换。
  const [refreshTick, setRefreshTick] = useState(0);
  const consumedRefreshTickRef = useRef(0);
  const serviceRef = useRef<AIModelDiscoveryService>(deps.service ?? aiModelDiscoveryService);
  const nowRef = useRef(deps.now ?? Date.now);

  const cacheKey = enabled
    ? buildAIModelOptionsCacheKey(providerPreset, baseUrl, secretVersion ?? 0)
    : '';

  useEffect(() => {
    if (!enabled) {
      requestIdRef.current += 1;
      setLoading(false);
      setError(null);
      setModelsState({ key: '', models: [] });
      return undefined;
    }

    const cached = cacheStore.get(cacheKey);
    const forceRefresh = refreshTick !== consumedRefreshTickRef.current;
    consumedRefreshTickRef.current = refreshTick;
    // 仅在本次用户显式点击刷新时跳过缓存；后续切换 preset/baseUrl 仍正常命中缓存。
    if (!forceRefresh && cached && isAIModelOptionsCacheFresh(cached.cachedAt, nowRef.current())) {
      requestIdRef.current += 1;
      setCachedModelOptions(cacheKey, cached);
      setModelsState({ key: cacheKey, models: cached.models });
      setLoading(false);
      setError(null);
      return () => {
        requestIdRef.current += 1;
      };
    }

    const requestId = requestIdRef.current + 1;
    requestIdRef.current = requestId;
    setModelsState((prev) => (prev.key === cacheKey ? prev : { key: cacheKey, models: [] }));
    setLoading(true);
    setError(null);

    void (async () => {
      try {
        const result = await serviceRef.current.listModels({
          // providerPreset 为 AIProviderPreset 联合；页面传入的即设置中的合法值。
          providerPreset: providerPreset as Parameters<AIModelDiscoveryService['listModels']>[0]['providerPreset'],
          baseUrl,
        });

        if (requestIdRef.current !== requestId) {
          return;
        }

        setModelsState({ key: cacheKey, models: result.models });
        if (result.ok) {
          // 只缓存成功结果：失败不落缓存，下次进入页面自动重试而不是静默展示空列表。
          setCachedModelOptions(cacheKey, { cachedAt: nowRef.current(), models: result.models });
        } else {
          cacheStore.delete(cacheKey);
          setError(
            toUserFriendlyErrorMessage(
              result.error?.message ?? result.message,
              '模型列表获取失败，请检查网络或配置',
            ),
          );
        }
      } catch (caught) {
        if (requestIdRef.current !== requestId) {
          return;
        }
        cacheStore.delete(cacheKey);
        setModelsState({ key: cacheKey, models: [] });
        setError(toUserFriendlyErrorMessage(caught, '模型列表获取失败，请检查网络或配置'));
      } finally {
        if (requestIdRef.current === requestId) {
          setLoading(false);
        }
      }
    })();

    return () => {
      requestIdRef.current += 1;
    };
  }, [baseUrl, cacheKey, enabled, providerPreset, refreshTick]);

  const refresh = useCallback(() => {
    setRefreshTick((tick) => tick + 1);
  }, []);

  return {
    models: modelsState.key === cacheKey ? modelsState.models : [],
    loading,
    error,
    notConfigured: !enabled,
    refresh,
  };
};
