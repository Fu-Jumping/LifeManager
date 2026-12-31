import { useCallback, useEffect, useRef, useState } from 'react';

import type { DBData, PersistedJournalTemplateStore } from '../types';
import { getDB, DB_UPDATED_EVENT } from '../services/db';
import { toAppUserFriendlyError } from '../shared/userFacingErrors';
import {
  JOURNAL_TEMPLATES_CHANGED_EVENT,
  loadJournalTemplateStore,
  persistJournalTemplateStore,
  resolveJournalTemplateStore,
  saveJournalTemplateStore,
  type JournalTemplateStore,
} from '../services/dailyJournalTemplates';

export interface UseDailyJournalTemplatesResult {
  store: JournalTemplateStore;
  loading: boolean;
  saveStore: (nextStore: JournalTemplateStore) => Promise<boolean>;
  saveStoreSyncFallback: (nextStore: JournalTemplateStore) => boolean;
  refresh: () => Promise<void>;
  lastError: string | null;
}

export const useDailyJournalTemplates = (
  externalSettingsTemplates?: PersistedJournalTemplateStore | null,
  options?: { skipInitialLoad?: boolean },
): UseDailyJournalTemplatesResult => {
  const skipInitialLoad = Boolean(options?.skipInitialLoad);
  const [store, setStore] = useState<JournalTemplateStore>(() => (
    loadJournalTemplateStore(externalSettingsTemplates)
  ));
  const [loading, setLoading] = useState(!skipInitialLoad);
  const [lastError, setLastError] = useState<string | null>(null);
  const migratedRef = useRef(false);
  const mountedRef = useRef(true);
  const saveSeqRef = useRef(0);
  const inFlightSaveCountRef = useRef(0);
  const lastPersistedStoreRef = useRef<JournalTemplateStore>(store);
  const saveQueueRef = useRef<Promise<void>>(Promise.resolve());

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // 当调用方（如 DailySummary）已从 DB 拿到最新 settings 时立即同步内存态；
  // 若外部 DB 尚无模板记录且本机有旧 localStorage 模板，执行一次无阻塞迁移。
  useEffect(() => {
    if (externalSettingsTemplates === undefined && skipInitialLoad) return;
    if (externalSettingsTemplates) {
      const { store: resolved, needsDbMigration } = resolveJournalTemplateStore(externalSettingsTemplates);
      lastPersistedStoreRef.current = resolved;
      setStore(resolved);
      if (needsDbMigration && !migratedRef.current) {
        migratedRef.current = true;
        void persistJournalTemplateStore(resolved).then((result) => {
          if (!result.ok && mountedRef.current) {
            setLastError(toAppUserFriendlyError(result.error, '模板迁移到数据库失败'));
          }
        });
      }
      return;
    }
    if (skipInitialLoad) {
      const { store: resolved, needsDbMigration } = resolveJournalTemplateStore(null);
      lastPersistedStoreRef.current = resolved;
      setStore(resolved);
      if (needsDbMigration && !migratedRef.current) {
        migratedRef.current = true;
        void persistJournalTemplateStore(resolved).then((result) => {
          if (!result.ok && mountedRef.current) {
            setLastError(toAppUserFriendlyError(result.error, '模板迁移到数据库失败'));
          }
        });
      }
    }
  }, [externalSettingsTemplates, skipInitialLoad]);

  const loadAndMaybeMigrate = useCallback(async () => {
    const seqAtStart = saveSeqRef.current;
    try {
      const db = await getDB();
      if (!mountedRef.current || saveSeqRef.current !== seqAtStart || inFlightSaveCountRef.current > 0) return;
      const persisted = db?.settings?.dailySummary?.journalTemplates;
      const { store: resolved, needsDbMigration } = resolveJournalTemplateStore(persisted);
      lastPersistedStoreRef.current = resolved;
      setStore(resolved);
      if (needsDbMigration && !migratedRef.current) {
        migratedRef.current = true;
        const result = await persistJournalTemplateStore(resolved);
        if (!result.ok && mountedRef.current) {
          setLastError(toAppUserFriendlyError(result.error, '模板迁移到数据库失败'));
        }
      }
    } catch {
      if (!mountedRef.current || saveSeqRef.current !== seqAtStart || inFlightSaveCountRef.current > 0) return;
      setStore(loadJournalTemplateStore());
    } finally {
      if (mountedRef.current) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    if (skipInitialLoad) {
      setLoading(false);
      return;
    }
    void loadAndMaybeMigrate();
  }, [loadAndMaybeMigrate, skipInitialLoad]);

  useEffect(() => {
    const handleDbUpdated = (event: Event) => {
      if (inFlightSaveCountRef.current > 0) {
        return;
      }
      const custom = event as CustomEvent<{ key?: keyof DBData; value?: unknown }>;
      if (custom.detail?.key !== 'settings' && custom.detail?.key !== undefined) {
        return;
      }
      const nextSettings = custom.detail?.value as DBData['settings'] | undefined;
      if (nextSettings?.dailySummary?.journalTemplates) {
        const nextStore = loadJournalTemplateStore(nextSettings.dailySummary.journalTemplates);
        lastPersistedStoreRef.current = nextStore;
        setStore(nextStore);
      } else {
        void loadAndMaybeMigrate();
      }
    };

    const handleLocalTemplatesChanged = (event: Event) => {
      if (inFlightSaveCountRef.current > 0) {
        return;
      }
      const custom = event as CustomEvent<JournalTemplateStore>;
      if (custom.detail && Array.isArray(custom.detail.customTemplates)) {
        lastPersistedStoreRef.current = custom.detail;
        setStore(custom.detail);
      } else {
        void loadAndMaybeMigrate();
      }
    };

    const handleStorage = (event: StorageEvent) => {
      if (
        event.key === 'dailyJournalTemplatesV1'
        || event.key === 'dailyJournalTemplate'
      ) {
        void loadAndMaybeMigrate();
      }
    };

    window.addEventListener(DB_UPDATED_EVENT, handleDbUpdated);
    window.addEventListener(JOURNAL_TEMPLATES_CHANGED_EVENT, handleLocalTemplatesChanged);
    window.addEventListener('storage', handleStorage);
    return () => {
      window.removeEventListener(DB_UPDATED_EVENT, handleDbUpdated);
      window.removeEventListener(JOURNAL_TEMPLATES_CHANGED_EVENT, handleLocalTemplatesChanged);
      window.removeEventListener('storage', handleStorage);
    };
  }, [loadAndMaybeMigrate]);

  const saveStore = useCallback(async (nextStore: JournalTemplateStore): Promise<boolean> => {
    setLastError(null);
    const seq = ++saveSeqRef.current;
    inFlightSaveCountRef.current += 1;
    setStore(nextStore);
    const run = saveQueueRef.current.then(async () => {
      try {
        const result = await persistJournalTemplateStore(nextStore);
        if (!result.ok) {
          if (mountedRef.current && saveSeqRef.current === seq) {
            setStore(lastPersistedStoreRef.current);
            setLastError(toAppUserFriendlyError(result.error, '模板保存失败，请稍后重试'));
          }
          return false;
        }
        lastPersistedStoreRef.current = result.store;
        if (mountedRef.current && saveSeqRef.current === seq) {
          setStore(result.store);
        }
        return true;
      } finally {
        inFlightSaveCountRef.current = Math.max(0, inFlightSaveCountRef.current - 1);
      }
    });
    saveQueueRef.current = run.then(() => undefined, () => undefined);
    return run;
  }, []);

  const saveStoreSyncFallback = useCallback((nextStore: JournalTemplateStore): boolean => {
    const ok = saveJournalTemplateStore(nextStore);
    if (ok) {
      const seq = ++saveSeqRef.current;
      inFlightSaveCountRef.current += 1;
      setStore(nextStore);
      const run = saveQueueRef.current.then(async () => {
        try {
          const res = await persistJournalTemplateStore(nextStore);
          if (!res.ok) {
            if (mountedRef.current && saveSeqRef.current === seq) {
              setLastError(toAppUserFriendlyError(res.error, '模板写入数据库失败'));
            }
            return;
          }
          lastPersistedStoreRef.current = res.store;
          if (mountedRef.current && saveSeqRef.current === seq) {
            setStore(res.store);
          }
        } finally {
          inFlightSaveCountRef.current = Math.max(0, inFlightSaveCountRef.current - 1);
        }
      });
      saveQueueRef.current = run.then(() => undefined, () => undefined);
    }
    return ok;
  }, []);

  return {
    store,
    loading,
    saveStore,
    saveStoreSyncFallback,
    refresh: loadAndMaybeMigrate,
    lastError,
  };
};
