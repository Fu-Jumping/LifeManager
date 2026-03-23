import type { DailyStat, FocusLog } from '../types';
import { isActiveFocusLog } from '../utils/syncFilters';

export const buildDailyStatsFromFocusLogs = (logs: FocusLog[]): DailyStat[] => {
  const byDate = new Map<string, number>();

  logs.filter(isActiveFocusLog).forEach((log) => {
    byDate.set(log.date, (byDate.get(log.date) || 0) + log.duration);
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
