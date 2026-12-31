import React from 'react';
import dayjs from 'dayjs';
import { DB_UPDATED_EVENT, getDB } from '../../services/db';
import { resolveLogicalDateTime } from '../../utils/logicalDate';
import { stripMarkdownToPlainText } from '../../utils/markdownPlainText';
import { isActiveFocusLog } from '../../utils/syncFilters';
import type { AppSettings, DBData, FocusLog } from '../../types';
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

const isValidFocusLog = (log: FocusLog): boolean => {
  const duration = Number(log.duration);
  return isActiveFocusLog(log) && Number.isFinite(duration) && duration > 0;
};

const getLogEndTimestampMs = (log: FocusLog, dayStartHour: number): number => {
  const endTime = log.endTime || log.startTime;
  if (!endTime) return Number.NEGATIVE_INFINITY;

  const startAt = log.startTime
    ? resolveLogicalDateTime(log.date, log.startTime, dayStartHour, 'logical')
    : null;
  let endAt = resolveLogicalDateTime(log.date, endTime, dayStartHour, 'logical');

  // 23:50-00:00 首片或跨午夜片段：物理 endAt 若严格早于 startAt，结束时刻视为次日；
  // 若历史脏数据出现 startTime === endTime，则按 duration 推导真实结束时刻（仅 duration >= 1440 才视为满 24 小时），避免同分钟记录被置顶 24 小时。
  if (startAt?.isValid() && endAt.isValid()) {
    if (endAt.isBefore(startAt)) {
      endAt = endAt.add(1, 'day');
    } else if (endAt.isSame(startAt)) {
      const durationMinutes = Number(log.duration);
      if (Number.isFinite(durationMinutes) && durationMinutes >= 1440) {
        endAt = startAt.add(1, 'day');
      } else if (Number.isFinite(durationMinutes) && durationMinutes > 0) {
        endAt = startAt.add(Math.round(durationMinutes), 'minute');
      }
    }
  }

  return endAt.isValid() ? endAt.valueOf() : Number.NEGATIVE_INFINITY;
};

const compareLogsDesc = (a: FocusLog, b: FocusLog, dayStartHour: number): number => {
  const endDiff = getLogEndTimestampMs(b, dayStartHour) - getLogEndTimestampMs(a, dayStartHour);
  if (endDiff !== 0) {
    return endDiff;
  }

  const createdAMs = a.createdAt ? dayjs(a.createdAt).valueOf() : Number.NaN;
  const createdBMs = b.createdAt ? dayjs(b.createdAt).valueOf() : Number.NaN;
  if (Number.isFinite(createdAMs) && Number.isFinite(createdBMs) && createdBMs !== createdAMs) {
    return createdBMs - createdAMs;
  }
  return (b.createdAt || '').localeCompare(a.createdAt || '');
};

const getLogLabel = (log: FocusLog): string => {
  const label = log.tag?.trim() || stripMarkdownToPlainText(log.content);
  return label || '专注';
};

const buildRecentRecords = (focusLogs: FocusLog[], dayStartHour: number): FocusRecentRecordView[] =>
  focusLogs
    .filter(isValidFocusLog)
    .slice()
    .sort((a, b) => compareLogsDesc(a, b, dayStartHour))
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

export const useFocusRecords = (dayStartHourOverride?: number): UseFocusRecordsResult => {
  const [focusLogs, setFocusLogs] = React.useState<FocusLog[]>([]);
  const [dayStartHour, setDayStartHour] = React.useState<number>(0);
  const mountedRef = React.useRef(true);
  const logsSeqRef = React.useRef(0);
  const settingsSeqRef = React.useRef(0);

  React.useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const refreshFocusRecords = React.useCallback(async () => {
    const logsSeq = ++logsSeqRef.current;
    const settingsSeq = ++settingsSeqRef.current;
    try {
      const dbData = await getDB();
      if (!mountedRef.current) return;
      if (logsSeq === logsSeqRef.current) {
        setFocusLogs(dbData.focusLogs || []);
      }
      if (settingsSeq === settingsSeqRef.current) {
        setDayStartHour(dbData.settings?.schedule?.dayStartHour ?? 0);
      }
    } catch (error) {
      if (mountedRef.current) {
        console.error('Failed to refresh focus records:', error);
      }
    }
  }, []);

  React.useEffect(() => {
    void refreshFocusRecords();
  }, [refreshFocusRecords]);

  React.useEffect(() => {
    const applyFocusLogsUpdate = (key?: keyof DBData | 'all', value?: unknown) => {
      if (key === 'focusLogs' && Array.isArray(value)) {
        logsSeqRef.current += 1;
        setFocusLogs(value as FocusLog[]);
        return;
      }
      if (key === 'settings') {
        settingsSeqRef.current += 1;
        setDayStartHour(
          value && typeof value === 'object'
            ? ((value as AppSettings).schedule?.dayStartHour ?? 0)
            : 0,
        );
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

    return () => {
      window.removeEventListener(DB_UPDATED_EVENT, handler);
    };
  }, [refreshFocusRecords]);

  const resolvedDayStartHour = dayStartHourOverride ?? dayStartHour;
  const recentRecords = React.useMemo(
    () => buildRecentRecords(focusLogs, resolvedDayStartHour),
    [focusLogs, resolvedDayStartHour],
  );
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
