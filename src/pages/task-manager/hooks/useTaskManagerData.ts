import { useCallback, useEffect, useRef, useState } from 'react';
import { DB_UPDATED_EVENT, getDB } from '../../../services/db';
import type { AppSettings, DBData, ProgressRecord, Task } from '../../../types';

type UseTaskManagerDataOptions = {
  isTaskEditModalVisible: boolean;
  onLoadError: () => void;
};

export function useTaskManagerData({
  isTaskEditModalVisible,
  onLoadError,
}: UseTaskManagerDataOptions) {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [taskOccurrences, setTaskOccurrences] = useState<NonNullable<DBData['taskOccurrences']>>([]);
  const [progressRecords, setProgressRecords] = useState<ProgressRecord[]>([]);
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const hasLoadedOnceRef = useRef(false);
  const fetchSeqRef = useRef(0);
  const isModalVisibleRef = useRef(isTaskEditModalVisible);

  useEffect(() => {
    isModalVisibleRef.current = isTaskEditModalVisible;
  }, [isTaskEditModalVisible]);

  const fetchTasks = useCallback(async (options?: { silent?: boolean }) => {
    const seq = ++fetchSeqRef.current;
    const isInitialLoad = !hasLoadedOnceRef.current && !options?.silent;
    if (isInitialLoad) {
      setLoading(true);
      setLoadError(false);
    }
    try {
      const dbData = await getDB();
      if (seq !== fetchSeqRef.current) {
        return;
      }
      if (dbData?.tasks) {
        setTasks(dbData.tasks);
      }
      setTaskOccurrences(dbData.taskOccurrences || []);
      setProgressRecords(dbData.progressRecords || []);
      setSettings(dbData?.settings ?? null);
      hasLoadedOnceRef.current = true;
      setLoadError(false);
    } catch (error) {
      if (seq !== fetchSeqRef.current) {
        return;
      }
      console.error('Failed to fetch tasks:', error);
      if (!hasLoadedOnceRef.current) {
        setLoadError(true);
      }
      onLoadError();
    } finally {
      if (seq === fetchSeqRef.current) {
        setLoading(false);
      }
    }
  }, [onLoadError]);

  useEffect(() => {
    void fetchTasks();

    const handleFocus = () => {
      if (isModalVisibleRef.current) return;
      void fetchTasks({ silent: true });
    };

    window.addEventListener('focus', handleFocus);
    return () => {
      fetchSeqRef.current += 1;
      window.removeEventListener('focus', handleFocus);
    };
  }, [fetchTasks]);

  useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent).detail as { key?: keyof DBData; value?: unknown } | undefined;
      if (!detail?.key) return;
      if (!hasLoadedOnceRef.current) return;
      if (
        detail.key === 'settings'
        || detail.key === 'tasks'
        || detail.key === 'taskOccurrences'
        || detail.key === 'progressRecords'
      ) {
        fetchSeqRef.current += 1;
      }
      if (detail.key === 'settings') {
        const nextSettings =
          detail.value && typeof detail.value === 'object' && !Array.isArray(detail.value)
            ? (detail.value as AppSettings)
            : null;
        setSettings(nextSettings);
      }
      if (detail.key === 'tasks' && Array.isArray(detail.value)) setTasks(detail.value as Task[]);
      if (detail.key === 'taskOccurrences' && Array.isArray(detail.value)) {
        setTaskOccurrences(detail.value as NonNullable<DBData['taskOccurrences']>);
      }
      if (detail.key === 'progressRecords' && Array.isArray(detail.value)) {
        setProgressRecords(detail.value as ProgressRecord[]);
      }
    };

    window.addEventListener(DB_UPDATED_EVENT, handler as EventListener);
    return () => window.removeEventListener(DB_UPDATED_EVENT, handler as EventListener);
  }, []);

  return {
    tasks,
    setTasks,
    taskOccurrences,
    progressRecords,
    settings,
    loading,
    loadError,
    fetchTasks,
  };
}
