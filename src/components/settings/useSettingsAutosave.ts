import { useCallback, useEffect, useRef, useState } from 'react';
import { saveSettings } from '../../commands/settings';
import { DEFAULT_SETTINGS, mergeSettingsWithBase, normalizeSettings } from '../../shared/settings';
import { toAppUserFriendlyError } from '../../shared/userFacingErrors';
import { getElectronAPIWithAIStream, type AIWebSearchSettingsConfig } from '../../types/aiStream';
import type { AppSettings, AppSettingsPatch } from '../../types';

export type SettingsSaveStatus =
  | 'saved'
  | 'saving'
  | 'just-saved'
  | 'unsaved-secret'
  | 'error';

export interface CommitSettingsOptions {
  immediate?: boolean;
  webSearchPatch?: Partial<AIWebSearchSettingsConfig>;
  onError?: () => void;
}

const DEFAULT_WEB_SEARCH_CONFIG: AIWebSearchSettingsConfig = {
  enabled: false,
  provider: 'tavily',
  endpoint: '',
};

const DEFAULT_AI_SETTINGS: AppSettings['ai'] = {
  providerPreset: 'openai',
  baseUrl: 'https://api.openai.com/v1',
  model: undefined,
  enableStreaming: true,
  allowWellnessWrites: true,
  replyLength: 'detailed',
  lastValidatedAt: null,
  lastValidation: null,
  weeklyReflectionSchedule: {
    enabled: false,
    weekday: 'sunday',
    lastPromptedDate: null,
  },
};

const ensureSettingsShape = (raw: Partial<AppSettings>): AppSettings => {
  const normalized = normalizeSettings(raw).settings satisfies AppSettings;
  return {
    ...DEFAULT_SETTINGS,
    ...normalized,
    ai: {
      ...DEFAULT_AI_SETTINGS,
      ...(DEFAULT_SETTINGS.ai ?? {}),
      ...(normalized.ai ?? {}),
      replyLength: normalized.ai?.replyLength ?? 'detailed',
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

// 整体替换而不按字段合并的对象键（例如验证快照对象本身需要完整替换或设为 null）
const ATOMIC_PATCH_KEYS = new Set(['lastValidation', 'pomodoro']);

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

const CLEARABLE_EMPTY_STRING_PATHS = new Set(['general.exportPath', 'ai.baseUrl', 'ai.model']);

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
  const [webSearchConfig, setWebSearchConfig] = useState<AIWebSearchSettingsConfig>(
    DEFAULT_WEB_SEARCH_CONFIG,
  );
  const [saveStatus, setSaveStatus] = useState<SettingsSaveStatus>('saved');
  const [saveError, setSaveError] = useState<string | null>(null);

  const settingsRef = useRef<AppSettings | null>(null);
  const lastCommittedSettingsRef = useRef<AppSettings>(DEFAULT_SETTINGS);
  const webSearchRef = useRef<AIWebSearchSettingsConfig>(DEFAULT_WEB_SEARCH_CONFIG);
  const queuedSettingsPatchRef = useRef<AppSettingsPatch | null>(null);
  const pendingErrorCallbacksRef = useRef<Array<() => void>>([]);
  const queuedWebSearchDirtyRef = useRef(false);
  const queuedWebSearchSnapshotRef = useRef<AIWebSearchSettingsConfig | null>(null);
  const debounceTimerRef = useRef<number | null>(null);
  const statusResetTimerRef = useRef<number | null>(null);
  const writeQueueRef = useRef<Promise<boolean> | null>(null);
  const lastBatchSucceededRef = useRef(true);
  const sessionEpochRef = useRef(0);
  const mountedRef = useRef(true);
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      sessionEpochRef.current += 1;
      if (debounceTimerRef.current !== null) {
        window.clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
      if (statusResetTimerRef.current !== null) {
        window.clearTimeout(statusResetTimerRef.current);
        statusResetTimerRef.current = null;
      }
    };
  }, []);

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
    const replayed = applySettingsPatchOptimistically(normalized, queuedSettingsPatchRef.current);
    settingsRef.current = replayed;
    if (mountedRef.current) {
      setSettings(replayed);
    }
    return replayed;
  }, []);

  const hydrateWebSearchConfig = useCallback((config?: Partial<AIWebSearchSettingsConfig> | null) => {
    const next: AIWebSearchSettingsConfig = {
      enabled: config?.enabled ?? false,
      provider: config?.provider === 'native' ? 'native' : 'tavily',
      endpoint: typeof config?.endpoint === 'string' ? config.endpoint : '',
    };
    webSearchRef.current = next;
    if (mountedRef.current) {
      setWebSearchConfig(next);
    }
  }, []);

  const applyExternalSnapshot = useCallback((rawSettings: Partial<AppSettings>) => {
    const normalized = ensureSettingsShape(rawSettings);
    lastCommittedSettingsRef.current = normalized;
    const replayed = applySettingsPatchOptimistically(normalized, queuedSettingsPatchRef.current);
    settingsRef.current = replayed;
    if (mountedRef.current) {
      setSettings(replayed);
    }
  }, []);

  const drainWriteQueue = useCallback(async (): Promise<boolean> => {
    const epoch = sessionEpochRef.current;
    let priorOk = true;
    if (writeQueueRef.current) {
      priorOk = await writeQueueRef.current;
    }

    if (epoch !== sessionEpochRef.current || !mountedRef.current) {
      return priorOk;
    }

    if (!queuedSettingsPatchRef.current && !queuedWebSearchDirtyRef.current) {
      return priorOk && lastBatchSucceededRef.current;
    }

    const runLoop = async (): Promise<boolean> => {
      let allSucceeded = true;
      let latestErrorMessage: string | null = null;
      clearStatusResetTimer();
      if (mountedRef.current && epoch === sessionEpochRef.current) {
        setSaveStatus('saving');
      }

      while (queuedSettingsPatchRef.current || queuedWebSearchDirtyRef.current) {
        if (epoch !== sessionEpochRef.current) {
          return allSucceeded;
        }

        const shouldSaveWebSearch = queuedWebSearchDirtyRef.current;
        const webSearchSnapshot = queuedWebSearchSnapshotRef.current;
        queuedWebSearchDirtyRef.current = false;
        queuedWebSearchSnapshotRef.current = null;

        const batchPatch = queuedSettingsPatchRef.current;
        const batchErrorCallbacks = pendingErrorCallbacksRef.current.splice(
          0,
          pendingErrorCallbacksRef.current.length,
        );
        queuedSettingsPatchRef.current = null;

        if (shouldSaveWebSearch && webSearchSnapshot) {
          try {
            const electronAPI = getElectronAPIWithAIStream();
            if (electronAPI?.aiWebSearchSaveConfig) {
              const payload: AIWebSearchSettingsConfig = {
                enabled: webSearchSnapshot.enabled === true,
                provider: webSearchSnapshot.provider === 'native' ? 'native' : 'tavily',
                ...(webSearchSnapshot.endpoint && webSearchSnapshot.endpoint.trim()
                  ? { endpoint: webSearchSnapshot.endpoint.trim() }
                  : {}),
              };
              await electronAPI.aiWebSearchSaveConfig(payload);
            }
          } catch (error) {
            allSucceeded = false;
            latestErrorMessage = '联网搜索配置保存失败';
            if (epoch === sessionEpochRef.current && mountedRef.current) {
              onErrorRef.current?.(latestErrorMessage);
            }
            void error;
          }
        }

        if (epoch !== sessionEpochRef.current) {
          return allSucceeded;
        }

        if (batchPatch) {
          try {
            const result = await saveSettings(batchPatch);
            if (epoch !== sessionEpochRef.current) {
              return allSucceeded;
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
            const nextDisplay = applySettingsPatchOptimistically(
              committed,
              queuedSettingsPatchRef.current,
            );
            settingsRef.current = nextDisplay;
            if (mountedRef.current) {
              setSettings(nextDisplay);
            }
          } catch (error) {
            if (epoch !== sessionEpochRef.current) {
              return false;
            }
            allSucceeded = false;
            const friendly = toAppUserFriendlyError(error, '设置保存失败，请稍后重试');
            latestErrorMessage = friendly;
            const reverted = applySettingsPatchOptimistically(
              lastCommittedSettingsRef.current,
              queuedSettingsPatchRef.current,
            );
            settingsRef.current = reverted;
            if (mountedRef.current) {
              setSettings(reverted);
            }
            for (const callback of batchErrorCallbacks) {
              callback();
            }
            if (mountedRef.current) {
              onErrorRef.current?.(friendly);
            }
          }
        }
      }

      if (epoch !== sessionEpochRef.current) {
        return allSucceeded;
      }

      lastBatchSucceededRef.current = allSucceeded;
      if (allSucceeded) {
        markJustSaved();
      } else if (mountedRef.current) {
        setSaveError(latestErrorMessage ?? '设置保存失败，请稍后重试');
        setSaveStatus('error');
      }
      return allSucceeded;
    };

    const promise = runLoop();
    writeQueueRef.current = promise;
    try {
      return await promise;
    } finally {
      if (writeQueueRef.current === promise) {
        writeQueueRef.current = null;
      }
    }
  }, [clearStatusResetTimer, markJustSaved]);

  const flushPendingSaves = useCallback(async (): Promise<boolean> => {
    clearDebounceTimer();
    return drainWriteQueue();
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
    }

    if (options.webSearchPatch) {
      const nextWebSearch: AIWebSearchSettingsConfig = {
        ...webSearchRef.current,
        ...options.webSearchPatch,
      };
      webSearchRef.current = nextWebSearch;
      if (mountedRef.current) {
        setWebSearchConfig(nextWebSearch);
      }
      queuedWebSearchDirtyRef.current = true;
      queuedWebSearchSnapshotRef.current = nextWebSearch;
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
  }, [clearDebounceTimer, drainWriteQueue]);

  const hasPendingWork = useCallback((): boolean => (
    queuedSettingsPatchRef.current !== null
    || queuedWebSearchDirtyRef.current
    || writeQueueRef.current !== null
  ), []);

  const resetAutosaveState = useCallback(() => {
    sessionEpochRef.current += 1;
    clearDebounceTimer();
    clearStatusResetTimer();
    queuedSettingsPatchRef.current = null;
    pendingErrorCallbacksRef.current = [];
    queuedWebSearchDirtyRef.current = false;
    queuedWebSearchSnapshotRef.current = null;
    lastBatchSucceededRef.current = true;
    lastCommittedSettingsRef.current = DEFAULT_SETTINGS;
    settingsRef.current = null;
    webSearchRef.current = DEFAULT_WEB_SEARCH_CONFIG;
    if (mountedRef.current) {
      setSettings(null);
      setWebSearchConfig(DEFAULT_WEB_SEARCH_CONFIG);
      setSaveStatus('saved');
      setSaveError(null);
    }
  }, [clearDebounceTimer, clearStatusResetTimer]);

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
    commitSettings,
    flushPendingSaves,
    hasPendingWork,
    resetAutosaveState,
  };
};
