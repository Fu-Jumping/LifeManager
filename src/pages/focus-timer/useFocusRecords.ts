import React from 'react';
import { DB_UPDATED_EVENT, getDB } from '../../services/db';
import { isActiveFocusLog } from '../../utils/syncFilters';
import type { DBData, FocusLog } from '../../types';
import type {
  FocusAchievementView,
  FocusRecentRecordPlantAsset,
  FocusRecentRecordView,
  UseFocusRecordsResult,
} from './types';

const RECENT_RECORD_PLANTS: FocusRecentRecordPlantAsset[] = [
  'mpnkv0zu-vhh5w3e.png',
  'mpnkv0zu-fu4329x.png',
  'mpnkv0zu-d1w8whw.png',
  'mpnkv0zu-v4qpckq.png',
];

const ACHIEVEMENT_DEFINITIONS: Array<Omit<FocusAchievementView, 'unlocked' | 'progressText'>> = [
  {
    key: 'sprout',
    title: '专注新芽',
    threshold: 10,
    assetName: 'mpnkv0zu-giaj6in.png',
  },
  {
    key: 'growth',
    title: '成长之叶',
    threshold: 50,
    assetName: 'mpnkv0zu-jjjualy.png',
  },
  {
    key: 'bloom',
    title: '繁花似锦',
    threshold: 100,
    assetName: 'mpnkv0zu-qggw76n.png',
  },
];

const isValidFocusLog = (log: FocusLog): boolean => isActiveFocusLog(log) && Number(log.duration) > 0;

const getLogSortKey = (log: FocusLog): string => `${log.date} ${log.endTime || log.startTime}`;

const getLogLabel = (log: FocusLog): string => {
  const label = log.tag?.trim() || log.content?.trim();
  return label || '专注';
};

const buildRecentRecords = (focusLogs: FocusLog[]): FocusRecentRecordView[] =>
  focusLogs
    .filter(isValidFocusLog)
    .slice()
    .sort((a, b) => getLogSortKey(b).localeCompare(getLogSortKey(a)))
    .slice(0, 5)
    .map((log, index) => ({
      id: log.id,
      date: log.date,
      label: getLogLabel(log),
      duration: log.duration,
      plantAssetName: RECENT_RECORD_PLANTS[index % RECENT_RECORD_PLANTS.length],
      log,
    }));

const buildAchievements = (completedFocusCount: number): FocusAchievementView[] =>
  ACHIEVEMENT_DEFINITIONS.map((definition) => {
    const unlocked = completedFocusCount >= definition.threshold;
    return {
      ...definition,
      unlocked,
      progressText: unlocked
        ? '已解锁'
        : `${Math.min(completedFocusCount, definition.threshold)}/${definition.threshold}`,
    };
  });

export const useFocusRecords = (): UseFocusRecordsResult => {
  const [focusLogs, setFocusLogs] = React.useState<FocusLog[]>([]);

  const refreshFocusRecords = React.useCallback(async () => {
    const dbData = await getDB();
    setFocusLogs(dbData.focusLogs || []);
  }, []);

  React.useEffect(() => {
    void refreshFocusRecords();
  }, [refreshFocusRecords]);

  React.useEffect(() => {
    const applyFocusLogsUpdate = (key?: keyof DBData | 'all', value?: unknown) => {
      if (key === 'focusLogs' && Array.isArray(value)) {
        setFocusLogs(value as FocusLog[]);
        return;
      }
      if (!key || key === 'all' || key === 'focusLogs') {
        void refreshFocusRecords();
      }
    };

    const handler = (event: Event) => {
      const detail = (event as CustomEvent).detail as { key?: keyof DBData | 'all'; value?: unknown } | undefined;
      applyFocusLogsUpdate(detail?.key, detail?.value);
    };

    window.addEventListener(DB_UPDATED_EVENT, handler);
    const unsubscribeIpc = window.electronAPI?.dbSubscribeUpdated?.((payload) => {
      applyFocusLogsUpdate(payload?.key, payload?.value);
    });

    return () => {
      window.removeEventListener(DB_UPDATED_EVENT, handler);
      unsubscribeIpc?.();
    };
  }, [refreshFocusRecords]);

  const recentRecords = React.useMemo(() => buildRecentRecords(focusLogs), [focusLogs]);
  const completedFocusCount = React.useMemo(
    () => focusLogs.filter(isValidFocusLog).length,
    [focusLogs],
  );
  const achievements = React.useMemo(
    () => buildAchievements(completedFocusCount),
    [completedFocusCount],
  );

  return {
    focusLogs,
    recentRecords,
    completedFocusCount,
    achievements,
    refreshFocusRecords,
  };
};
