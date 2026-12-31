import React from 'react';
import dayjs from 'dayjs';
import { isActiveFocusLog } from '../../utils/syncFilters';
import type { FocusLog } from '../../types';

export interface FocusTodayStats {
  /** 累计完成次数（全部有效 focusLogs） */
  totalCount: number;
  /** 今日完成次数 */
  todayCount: number;
  /** 今日专注分钟 */
  todayMinutes: number;
}

const isValidFocusLog = (log: FocusLog): boolean => {
  const duration = Number(log.duration);
  return isActiveFocusLog(log) && Number.isFinite(duration) && duration > 0;
};

export const buildFocusTodayStats = (focusLogs: FocusLog[], todayKey: string): FocusTodayStats => {
  let totalCount = 0;
  let todayCount = 0;
  let todayMinutes = 0;

  focusLogs.forEach((log) => {
    if (!isValidFocusLog(log)) return;
    totalCount += 1;
    if (log.date === todayKey) {
      todayCount += 1;
      todayMinutes += Number(log.duration) || 0;
    }
  });

  return { totalCount, todayCount, todayMinutes };
};

export const useFocusTodayStats = (focusLogs: FocusLog[], currentDate?: string): FocusTodayStats => {
  const todayKey = currentDate ?? dayjs().format('YYYY-MM-DD');
  return React.useMemo(
    () => buildFocusTodayStats(focusLogs, todayKey),
    [focusLogs, todayKey],
  );
};
