import type { DailyStat, FocusLog } from '../types';
import { isActiveFocusLog } from '../utils/syncFilters';

export const buildDailyStatsFromFocusLogs = (logs: FocusLog[]): DailyStat[] => {
  const byDate = new Map<string, number>();

  logs.filter((log) => isActiveFocusLog(log) && Number(log.duration) > 0).forEach((log) => {
    byDate.set(log.date, (byDate.get(log.date) || 0) + Number(log.duration));
  });

  return [...byDate.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, focusDuration]) => ({
      date,
      focusDuration,
    }));
};

export const resolveDailyStatsForDisplay = (
  dailyStats: DailyStat[] | undefined,
  logs: FocusLog[],
): DailyStat[] => {
  if (dailyStats && dailyStats.length > 0) {
    return dailyStats;
  }

  return buildDailyStatsFromFocusLogs(logs);
};
