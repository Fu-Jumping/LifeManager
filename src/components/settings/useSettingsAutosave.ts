import { useCallback, useEffect, useRef, useState } from 'react';
import { saveSettings } from '../../commands/settings';
import {
  clearRendererDirty,
  markRendererDirty,
  trackInflightRendererFlush,
} from '../../services/externalAgentLeaseState';
import { DEFAULT_SETTINGS, mergeSettingsWithBase, normalizeSettings } from '../../shared/settings';
import { toAppUserFriendlyError } from '../../shared/userFacingErrors';
import { getElectronAPIWithAIStream, type AIWebSearchSettingsConfig } from '../../types/aiStream';
import type { AppSettings, AppSettingsPatch } from '../../types';

export interface AIWebSearchSettingsDisplayConfig extends AIWebSearchSettingsConfig {
  invalidEndpoint?: string;
  invalidEndpointError?: string;
  legacyProviderNotice?: string;
}

export type SettingsSaveStatus =
  | 'saved'
  | 'saving'
  | 'just-saved'
  | 'unsaved-secret'
  | 'error';

export interface CommitSettingsOptions {
  immediate?: boolean;
  webSearchPatch?: Partial<AIWebSearchSettingsConfig>;
  onError?: (revertedSettings: AppSettings) => void;
}

const DEFAULT_WEB_SEARCH_CONFIG: AIWebSearchSettingsConfig = {
  enabled: false,
  provider: 'tavily',
  endpoint: '',
};

const SETTINGS_CENTER_DIRTY_SOURCE_ID = 'settings-center';
const SETTINGS_CENTER_DIRTY_LABEL = '设置中心';

const isExternalWriteLeaseError = (error: unknown): boolean => Boolean(
  error
  && typeof error === 'object'
  && (error as { code?: unknown }).code === 'EXTERNAL_WRITE_LEASE_ACTIVE',
);

const ensureSettingsShape = (raw: Partial<AppSettings>): AppSettings => {
  const normalized = normalizeSettings(raw).settings satisfies AppSettings;
  return {
    ...normalized,
    ai: {
      ...normalized.ai,
      baseUrl: normalized.ai.baseUrl,
      model: normalized.ai.model,
      replyLength: normalized.ai.replyLength ?? 'detailed',
    },
  };
};

const isPlainObject = (value: unknown): value is Record<string, unknown> => (
  Boolean(value) && typeof value === 'object' && !Array.isArray(value)
);

const isFullSettingsSnapshot = (candidate: unknown): candidate is AppSettings => {
  if (!isPlainObject(candidate)) return false;
  return (
    isPlainObject(candidate.general)
    && isPlainObject(candidate.schedule)
    && isPlainObject(candidate.focus)
    && isPlainObject(candidate.notifications)
    && isPlainObject(candidate.interface)
    && isPlainObject(candidate.dailySummary)
  );
};

// 整体替换而不按字段合并的对象键（例如验证快照对象、自定义问候语字典、记录模板库需要完整替换）
const ATOMIC_PATCH_KEYS = new Set(['lastValidation', 'greetings', 'journalTemplates']);

const mergePlainObjectPatches = (
  prev: Record<string, unknown>,
  next: Record<string, unknown>,
): Record<string, unknown> => {
  const merged: Record<string, unknown> = { ...prev };
  for (const [key, value] of Object.entries(next)) {
    if (value === undefined) continue;
    const prevValue = merged[key];
    if (!ATOMIC_PATCH_KEYS.has(key) && isPlainObject(prevValue) && isPlainObject(value)) {
      merged[key] = mergePlainObjectPatches(prevValue, value);
    } else {
      merged[key] = value;
    }
  }
  return merged;
};

const mergeSettingsPatches = (
  prev: AppSettingsPatch | null,
  next: AppSettingsPatch,
): AppSettingsPatch => (
  prev
    ? mergePlainObjectPatches(prev as Record<string, unknown>, next as Record<string, unknown>) as AppSettingsPatch
    : mergePlainObjectPatches({}, next as Record<string, unknown>) as AppSettingsPatch
);

const CLEARABLE_EMPTY_STRING_PATHS = new Set(['general.avatar', 'general.exportPath', 'ai.baseUrl', 'ai.model']);

const applyPlainObjectOptimistic = (
  base: Record<string, unknown>,
  patch: Record<string, unknown>,
  prefix = '',
): Record<string, unknown> => {
  const next: Record<string, unknown> = { ...base };
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue;
    const path = prefix ? `${prefix}.${key}` : key;
    if (CLEARABLE_EMPTY_STRING_PATHS.has(path) && typeof value === 'string' && value.trim() === '') {
      next[key] = undefined;
      continue;
    }
    const prevValue = next[key];
    if (!ATOMIC_PATCH_KEYS.has(key) && isPlainObject(prevValue) && isPlainObject(value)) {
      next[key] = applyPlainObjectOptimistic(prevValue, value, path);
    } else {
      next[key] = value;
    }
  }
  return next;
};

const applySettingsPatchOptimistically = (
  base: AppSettings,
  patch: AppSettingsPatch | null,
): AppSettings => (
  patch
    ? applyPlainObjectOptimistic(
      base as unknown as Record<string, unknown>,
      patch as unknown as Record<string, unknown>,
    ) as unknown as AppSettings
    : base
);

const AUTOSAVE_DEBOUNCE_MS = 350;
const JUST_SAVED_RESET_MS = 2200;

interface UseSettingsAutosaveOptions {
  onError?: (msg: string) => void;
}

export const useSettingsAutosave = ({ onError }: UseSettingsAutosaveOptions = {}) => {
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [webSearchConfig, setWebSearchConfig] = useState<AIWebSearchSettingsDisplayConfig>(
    DEFAULT_WEB_SEARCH_CONFIG,
  );
  const [saveStatus, setSaveStatus] = useState<SettingsSaveStatus>('saved');
  const [saveError, setSaveError] = useState<string | null>(null);

  const settingsRef = useRef<AppSettings | null>(null);
  const lastCommittedSettingsRef = useRef<AppSettings>(DEFAULT_SETTINGS);
  const inFlightSettingsPatchRef = useRef<AppSettingsPatch | null>(null);
  const webSearchRef = useRef<AIWebSearchSettingsDisplayConfig>(DEFAULT_WEB_SEARCH_CONFIG);
  const lastCommittedWebSearchRef = useRef<AIWebSearchSettingsDisplayConfig>(DEFAULT_WEB_SEARCH_CONFIG);
  const inFlightWebSearchPatchRef = useRef<Partial<AIWebSearchSettingsDisplayConfig> | null>(null);
  const queuedSettingsPatchRef = useRef<AppSettingsPatch | null>(null);
  const pendingErrorCallbacksRef = useRef<Array<(revertedSettings: AppSettings) => void>>([]);
  const queuedWebSearchPatchRef = useRef<Partial<AIWebSearchSettingsDisplayConfig> | null>(null);
  const debounceTimerRef = useRef<number | null>(null);
  const statusResetTimerRef = useRef<number | null>(null);
  const writeQueueRef = useRef<Promise<boolean> | null>(null);
  const drainWriteQueueRef = useRef<(options?: { allowUnmounted?: boolean }) => Promise<boolean>>(
    async () => true,
  );
  const hasUnrevertedFailureRef = useRef(false);
  const dirtyReportedRef = useRef(false);
  const sessionEpochRef = useRef(0);
  const mountedRef = useRef(true);
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;

  const markDirty = useCallback(() => {
    if (!dirtyReportedRef.current) {
      dirtyReportedRef.current = true;
      markRendererDirty(SETTINGS_CENTER_DIRTY_SOURCE_ID, SETTINGS_CENTER_DIRTY_LABEL);
    }
  }, []);

  const clearDirty = useCallback(() => {
    if (dirtyReportedRef.current) {
      dirtyReportedRef.current = false;
      clearRendererDirty(SETTINGS_CENTER_DIRTY_SOURCE_ID);
    }
  }, []);

  const buildDisplayedSettings = useCallback((committed: AppSettings): AppSettings => {
    const withInFlight = applySettingsPatchOptimistically(
      committed,
      inFlightSettingsPatchRef.current,
    );
    return applySettingsPatchOptimistically(withInFlight, queuedSettingsPatchRef.current);
  }, []);

  const buildDisplayedWebSearch = useCallback(
    (committed: AIWebSearchSettingsDisplayConfig): AIWebSearchSettingsDisplayConfig => {
      const merged: AIWebSearchSettingsDisplayConfig = {
        ...committed,
        ...(inFlightWebSearchPatchRef.current ?? {}),
        ...(queuedWebSearchPatchRef.current ?? {}),
      };
      return merged;
    },
    [],
  );

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      const hasPending = (
        queuedSettingsPatchRef.current !== null
        || queuedWebSearchPatchRef.current !== null
        || debounceTimerRef.current !== null
        || writeQueueRef.current !== null
      );
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
      if (statusResetTimerRef.current !== null) {
        window.clearTimeout(statusResetTimerRef.current);
        statusResetTimerRef.current = null;
      }
      if (hasPending) {
        const flushPromise = drainWriteQueueRef.current({ allowUnmounted: true });
        void trackInflightRendererFlush('settings-autosave', flushPromise);
      } else {
        sessionEpochRef.current += 1;
        clearDirty();
      }
    };
  }, [clearDirty]);

  const clearDebounceTimer = useCallback(() => {
    if (debounceTimerRef.current !== null) {
      window.clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
  }, []);

  const clearStatusResetTimer = useCallback(() => {
    if (statusResetTimerRef.current !== null) {
      window.clearTimeout(statusResetTimerRef.current);
      statusResetTimerRef.current = null;
    }
  }, []);

  const markJustSaved = useCallback(() => {
    clearStatusResetTimer();
    if (!mountedRef.current) return;
    setSaveError(null);
    setSaveStatus('just-saved');
    statusResetTimerRef.current = window.setTimeout(() => {
      statusResetTimerRef.current = null;
      if (mountedRef.current) {
        setSaveStatus((current) => (current === 'just-saved' ? 'saved' : current));
      }
    }, JUST_SAVED_RESET_MS);
  }, [clearStatusResetTimer]);

  const hydrateSettings = useCallback((rawSettings: Partial<AppSettings>): AppSettings => {
    const normalized = ensureSettingsShape(rawSettings);
    lastCommittedSettingsRef.current = normalized;
    const replayed = buildDisplayedSettings(normalized);
    settingsRef.current = replayed;
    if (mountedRef.current) {
      setSettings(replayed);
    }
    return replayed;
  }, [buildDisplayedSettings]);

  const hydrateWebSearchConfig = useCallback((config?: Partial<AIWebSearchSettingsDisplayConfig> | null) => {
    const rawEndpoint = typeof config?.endpoint === 'string' ? config.endpoint : '';
    const invalidEndpoint = typeof config?.invalidEndpoint === 'string' && config.invalidEndpoint.trim()
      ? config.invalidEndpoint.trim()
      : undefined;
    const invalidEndpointError = typeof config?.invalidEndpointError === 'string' && config.invalidEndpointError.trim()
      ? config.invalidEndpointError.trim()
      : undefined;
    const legacyProviderNotice = typeof config?.legacyProviderNotice === 'string' && config.legacyProviderNotice.trim()
      ? config.legacyProviderNotice.trim()
      : undefined;
    const next: AIWebSearchSettingsDisplayConfig = {
      enabled: config?.enabled ?? false,
      provider: config?.provider === 'native' ? 'native' : 'tavily',
      endpoint: rawEndpoint || invalidEndpoint || '',
      ...(invalidEndpoint ? { invalidEndpoint } : {}),
      ...(invalidEndpointError ? { invalidEndpointError } : {}),
      ...(legacyProviderNotice ? { legacyProviderNotice } : {}),
    };
    lastCommittedWebSearchRef.current = next;
    const replayed = buildDisplayedWebSearch(next);
    webSearchRef.current = replayed;
    if (mountedRef.current) {
      setWebSearchConfig(replayed);
    }
  }, [buildDisplayedWebSearch]);

  const applyExternalSnapshot = useCallback((rawSettings: Partial<AppSettings>) => {
    const normalized = ensureSettingsShape(rawSettings);
    lastCommittedSettingsRef.current = normalized;
    const replayed = buildDisplayedSettings(normalized);
    settingsRef.current = replayed;
    if (mountedRef.current) {
      setSettings(replayed);
    }
  }, [buildDisplayedSettings]);

  const applyExternalZoomFactor = useCallback((factor: number) => {
    if (!settingsRef.current) return;
    const base = lastCommittedSettingsRef.current;
    const nextCommitted = ensureSettingsShape({
      ...base,
      interface: {
        ...base.interface,
        uiZoomFactor: factor,
      },
    });
    lastCommittedSettingsRef.current = nextCommitted;
    const replayed = buildDisplayedSettings(nextCommitted);
    settingsRef.current = replayed;
    if (mountedRef.current) {
      setSettings(replayed);
    }
  }, [buildDisplayedSettings]);

  const drainWriteQueue = useCallback(async (
    options?: { allowUnmounted?: boolean },
  ): Promise<boolean> => {
    const allowUnmounted = Boolean(options?.allowUnmounted);
    const epoch = sessionEpochRef.current;
    let priorOk = true;
    while (writeQueueRef.current) {
      const awaitedOk = await writeQueueRef.current;
      priorOk = priorOk && awaitedOk;
      if (epoch !== sessionEpochRef.current || (!allowUnmounted && !mountedRef.current)) {
        return priorOk;
      }
    }

    if (epoch !== sessionEpochRef.current || (!allowUnmounted && !mountedRef.current)) {
      return priorOk;
    }

    if (!queuedSettingsPatchRef.current && !queuedWebSearchPatchRef.current) {
      if (debounceTimerRef.current === null) {
        clearDirty();
      }
      return priorOk && !hasUnrevertedFailureRef.current;
    }

    const runLoop = async (): Promise<boolean> => {
      let allSucceeded = true;
      let hasUnrevertedFailure = false;
      let latestErrorMessage: string | null = null;
      markDirty();
      clearStatusResetTimer();
      if (mountedRef.current && epoch === sessionEpochRef.current) {
        setSaveStatus('saving');
      }

      while (queuedSettingsPatchRef.current || queuedWebSearchPatchRef.current) {
        if (epoch !== sessionEpochRef.current) {
          return !hasUnrevertedFailure;
        }

        const batchWebSearchPatch = queuedWebSearchPatchRef.current;
        queuedWebSearchPatchRef.current = null;

        let batchPatch = queuedSettingsPatchRef.current;
        const batchErrorCallbacks = pendingErrorCallbacksRef.current.splice(
          0,
          pendingErrorCallbacksRef.current.length,
        );
        queuedSettingsPatchRef.current = null;

        let didCommitWebSearch = false;
        const previousCommittedWebSearch: AIWebSearchSettingsConfig = lastCommittedWebSearchRef.current;
        if (batchWebSearchPatch) {
          inFlightWebSearchPatchRef.current = batchWebSearchPatch;
          const targetWebSearch: AIWebSearchSettingsConfig = {
            ...previousCommittedWebSearch,
            ...batchWebSearchPatch,
          };
          try {
            const electronAPI = getElectronAPIWithAIStream();
            if (electronAPI?.aiWebSearchSaveConfig) {
              const payload: AIWebSearchSettingsConfig = {
                enabled: targetWebSearch.enabled === true,
                provider: targetWebSearch.provider === 'native' ? 'native' : 'tavily',
                ...(targetWebSearch.endpoint && targetWebSearch.endpoint.trim()
                  ? { endpoint: targetWebSearch.endpoint.trim() }
                  : {}),
              };
              await electronAPI.aiWebSearchSaveConfig(payload);
              didCommitWebSearch = true;
            }
            inFlightWebSearchPatchRef.current = null;
            if (epoch !== sessionEpochRef.current) {
              return !hasUnrevertedFailure;
            }
            const committedWebSearch: AIWebSearchSettingsDisplayConfig = {
              enabled: targetWebSearch.enabled === true,
              provider: targetWebSearch.provider === 'native' ? 'native' : 'tavily',
              endpoint: typeof targetWebSearch.endpoint === 'string'
                ? targetWebSearch.endpoint.trim()
                : '',
            };
            lastCommittedWebSearchRef.current = committedWebSearch;
            const nextDisplayWebSearch = buildDisplayedWebSearch(committedWebSearch);
            webSearchRef.current = nextDisplayWebSearch;
            if (mountedRef.current) {
              setWebSearchConfig(nextDisplayWebSearch);
            }
          } catch (error) {
            inFlightWebSearchPatchRef.current = null;
            if (epoch !== sessionEpochRef.current) {
              return !hasUnrevertedFailure;
            }
            allSucceeded = false;
            if (!isExternalWriteLeaseError(error)) {
              hasUnrevertedFailure = true;
            }
            const realErrorMessage = toAppUserFriendlyError(error, '联网搜索配置保存失败');
            latestErrorMessage = realErrorMessage;
            const isLeaseError = isExternalWriteLeaseError(error);
            const hasEndpointEdit = Object.prototype.hasOwnProperty.call(batchWebSearchPatch, 'endpoint');
            if (isLeaseError || !hasEndpointEdit) {
              const revertedWebSearch = buildDisplayedWebSearch(lastCommittedWebSearchRef.current);
              webSearchRef.current = revertedWebSearch;
              if (mountedRef.current) {
                setWebSearchConfig(revertedWebSearch);
              }
            } else {
              // 保留用户刚输入的接口地址，避免校验失败时防抖保存把内容静默清空。
              const keptDisplay: AIWebSearchSettingsDisplayConfig = {
                ...buildDisplayedWebSearch(lastCommittedWebSearchRef.current),
                endpoint: typeof targetWebSearch.endpoint === 'string' ? targetWebSearch.endpoint : '',
                invalidEndpointError: realErrorMessage,
              };
              webSearchRef.current = keptDisplay;
              if (mountedRef.current) {
                setWebSearchConfig(keptDisplay);
              }
            }
            if (batchPatch?.ai && Object.prototype.hasOwnProperty.call(batchPatch.ai, 'enableWebSearch')) {
              const { enableWebSearch: _ignored, ...restAi } = batchPatch.ai;
              const nextBatch: AppSettingsPatch = { ...batchPatch };
              if (Object.keys(restAi).length > 0) {
                nextBatch.ai = restAi;
              } else {
                delete nextBatch.ai;
              }
              batchPatch = Object.keys(nextBatch).length > 0 ? nextBatch : null;
              const revertedSettings = buildDisplayedSettings(lastCommittedSettingsRef.current);
              settingsRef.current = revertedSettings;
              if (mountedRef.current) {
                setSettings(revertedSettings);
              }
            }
            if (!isLeaseError && mountedRef.current) {
              onErrorRef.current?.(realErrorMessage);
            }
          }
        }

        if (epoch !== sessionEpochRef.current) {
          return !hasUnrevertedFailure;
        }

        if (batchPatch) {
          inFlightSettingsPatchRef.current = batchPatch;
          try {
            const result = await saveSettings(batchPatch);
            inFlightSettingsPatchRef.current = null;
            if (epoch !== sessionEpochRef.current) {
              return !hasUnrevertedFailure;
            }
            const rawResultSettings = result?.settings;
            const committed = isFullSettingsSnapshot(rawResultSettings)
              ? ensureSettingsShape(rawResultSettings)
              : ensureSettingsShape(
                mergeSettingsWithBase(
                  lastCommittedSettingsRef.current,
                  (rawResultSettings as AppSettingsPatch | undefined) ?? batchPatch,
                ),
              );
            lastCommittedSettingsRef.current = committed;
            const nextDisplay = buildDisplayedSettings(committed);
            settingsRef.current = nextDisplay;
            if (mountedRef.current) {
              setSettings(nextDisplay);
            }
          } catch (error) {
            inFlightSettingsPatchRef.current = null;
            if (epoch !== sessionEpochRef.current) {
              return !hasUnrevertedFailure;
            }
            allSucceeded = false;
            if (!isExternalWriteLeaseError(error)) {
              hasUnrevertedFailure = true;
            }
            const friendly = toAppUserFriendlyError(error, '设置保存失败，请稍后重试');
            latestErrorMessage = friendly;
            const reverted = buildDisplayedSettings(lastCommittedSettingsRef.current);
            settingsRef.current = reverted;
            if (mountedRef.current) {
              setSettings(reverted);
            }
            if (
              didCommitWebSearch
              && batchPatch.ai
              && Object.prototype.hasOwnProperty.call(batchPatch.ai, 'enableWebSearch')
            ) {
              const electronAPI = getElectronAPIWithAIStream();
              if (electronAPI?.aiWebSearchSaveConfig) {
                try {
                  const rollbackPayload: AIWebSearchSettingsConfig = {
                    enabled: previousCommittedWebSearch.enabled === true,
                    provider: previousCommittedWebSearch.provider === 'native' ? 'native' : 'tavily',
                    ...(previousCommittedWebSearch.endpoint && previousCommittedWebSearch.endpoint.trim()
                      ? { endpoint: previousCommittedWebSearch.endpoint.trim() }
                      : {}),
                  };
                  await electronAPI.aiWebSearchSaveConfig(rollbackPayload);
                  lastCommittedWebSearchRef.current = previousCommittedWebSearch;
                  const revertedWebSearch = buildDisplayedWebSearch(previousCommittedWebSearch);
                  webSearchRef.current = revertedWebSearch;
                  if (mountedRef.current) {
                    setWebSearchConfig(revertedWebSearch);
                  }
                } catch (rollbackError) {
                  console.error('Failed to roll back web search config after settings save failure', rollbackError);
                  latestErrorMessage = '设置保存失败，联网搜索配置未能自动恢复，请重新检查';
                }
              }
            }
            for (const callback of batchErrorCallbacks) {
              callback(reverted);
            }
            if (!isExternalWriteLeaseError(error) && mountedRef.current) {
              onErrorRef.current?.(friendly);
            }
          }
        }
      }

      if (epoch !== sessionEpochRef.current) {
        return !hasUnrevertedFailure;
      }

      hasUnrevertedFailureRef.current = allSucceeded
        ? false
        : (hasUnrevertedFailureRef.current || hasUnrevertedFailure);
      if (allSucceeded) {
        markJustSaved();
      } else if (mountedRef.current) {
        setSaveError(latestErrorMessage ?? '设置保存失败，请稍后重试');
        setSaveStatus('error');
      }
      return !hasUnrevertedFailureRef.current;
    };

    const promise = runLoop();
    writeQueueRef.current = promise;
    try {
      return await promise;
    } finally {
      if (writeQueueRef.current === promise) {
        writeQueueRef.current = null;
      }
      if (
        !queuedSettingsPatchRef.current
        && !queuedWebSearchPatchRef.current
        && !inFlightSettingsPatchRef.current
        && !inFlightWebSearchPatchRef.current
        && debounceTimerRef.current === null
      ) {
        clearDirty();
      }
    }
  }, [
    buildDisplayedSettings,
    buildDisplayedWebSearch,
    clearDirty,
    clearStatusResetTimer,
    markDirty,
    markJustSaved,
  ]);

  drainWriteQueueRef.current = drainWriteQueue;

  const flushPendingSaves = useCallback(async (
    options?: { allowUnmounted?: boolean },
  ): Promise<boolean> => {
    clearDebounceTimer();
    return drainWriteQueue(options);
  }, [clearDebounceTimer, drainWriteQueue]);

  const commitSettings = useCallback((
    patch: AppSettingsPatch | null,
    options: CommitSettingsOptions = {},
  ) => {
    if (patch) {
      const currentBase = settingsRef.current ?? lastCommittedSettingsRef.current ?? DEFAULT_SETTINGS;
      const optimistic = applySettingsPatchOptimistically(currentBase, patch);
      settingsRef.current = optimistic;
      if (mountedRef.current) {
        setSettings(optimistic);
      }
      queuedSettingsPatchRef.current = mergeSettingsPatches(queuedSettingsPatchRef.current, patch);
      if (options.onError) {
        pendingErrorCallbacksRef.current.push(options.onError);
      }
      markDirty();
    }

    if (options.webSearchPatch) {
      queuedWebSearchPatchRef.current = {
        ...(queuedWebSearchPatchRef.current ?? {}),
        ...options.webSearchPatch,
      };
      const nextWebSearch = buildDisplayedWebSearch(lastCommittedWebSearchRef.current);
      webSearchRef.current = nextWebSearch;
      if (mountedRef.current) {
        setWebSearchConfig(nextWebSearch);
      }
      markDirty();
    }

    if (options.immediate) {
      clearDebounceTimer();
      void drainWriteQueue();
      return;
    }

    clearDebounceTimer();
    debounceTimerRef.current = window.setTimeout(() => {
      debounceTimerRef.current = null;
      void drainWriteQueue();
    }, AUTOSAVE_DEBOUNCE_MS);
  }, [buildDisplayedWebSearch, clearDebounceTimer, drainWriteQueue, markDirty]);

  const hasPendingWork = useCallback((): boolean => (
    queuedSettingsPatchRef.current !== null
    || queuedWebSearchPatchRef.current !== null
    || inFlightSettingsPatchRef.current !== null
    || inFlightWebSearchPatchRef.current !== null
    || debounceTimerRef.current !== null
    || writeQueueRef.current !== null
  ), []);

  const cancelPendingAutosave = useCallback(() => {
    sessionEpochRef.current += 1;
    clearDebounceTimer();
    clearStatusResetTimer();
    queuedSettingsPatchRef.current = null;
    inFlightSettingsPatchRef.current = null;
    pendingErrorCallbacksRef.current = [];
    queuedWebSearchPatchRef.current = null;
    inFlightWebSearchPatchRef.current = null;
    clearDirty();
  }, [clearDebounceTimer, clearDirty, clearStatusResetTimer]);

  const resetAutosaveState = useCallback(() => {
    cancelPendingAutosave();
    hasUnrevertedFailureRef.current = false;
    lastCommittedSettingsRef.current = DEFAULT_SETTINGS;
    settingsRef.current = null;
    lastCommittedWebSearchRef.current = DEFAULT_WEB_SEARCH_CONFIG;
    webSearchRef.current = DEFAULT_WEB_SEARCH_CONFIG;
    if (mountedRef.current) {
      setSettings(null);
      setWebSearchConfig(DEFAULT_WEB_SEARCH_CONFIG);
      setSaveStatus('saved');
      setSaveError(null);
    }
  }, [cancelPendingAutosave]);

  return {
    settings,
    settingsRef,
    webSearchConfig,
    webSearchRef,
    saveStatus,
    saveError,
    setSaveStatus,
    hydrateSettings,
    hydrateWebSearchConfig,
    applyExternalSnapshot,
    applyExternalZoomFactor,
    commitSettings,
    flushPendingSaves,
    hasPendingWork,
    cancelPendingAutosave,
    resetAutosaveState,
  };
};
