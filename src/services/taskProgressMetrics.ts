import type { Task } from '../types';
import { clampDaysCount } from '../utils/dayCountProgress';
import { diffCalendarDaysUtc, parseStrictDateInput } from '../utils/logicalDate';
import { fromMinutes, toMinutes } from '../utils/progressTime';
import { resolveProjectStartDate } from './projectRules';

const DAY_UNIT = '天';

const isCalendarDateBefore = (targetDate: string, startDate?: string): boolean => {
  if (!startDate) return false;
  const diff = diffCalendarDaysUtc(startDate, targetDate);
  if (diff !== null) {
    return diff < 0;
  }
  const target = parseStrictDateInput(targetDate);
  const start = parseStrictDateInput(startDate);
  return Boolean(target && start && target.isBefore(start, 'day'));
};

export interface TaskProgressMetrics {
  unit: string;
  totalBase: number;
  totalDisplay: number;
  currentBase: number;
  currentDisplay: number;
  percent: number;
  isTime: boolean;
  isDayProgress: boolean;
  exceedsLogicalDateSpan?: boolean;
}

export const resolveTaskProgressMetrics = (
  task: Task,
  asOfDate: string,
  dayStartHour = 0,
): TaskProgressMetrics | null => {
  const config = task.progressConfig;
  if (!config || task.dateMode !== 'progress') {
    return null;
  }

  const isTime = config.type === 'time';
  const unit = config.unit || (isTime ? '分钟' : '次');
  const isDayProgress = unit === DAY_UNIT;
  const startDate = resolveProjectStartDate(task, dayStartHour);
  const rawTotalDisplay = Number(config.total);
  const totalDisplay = Number.isFinite(rawTotalDisplay) && rawTotalDisplay > 0 ? rawTotalDisplay : 0;
  const rawTotalBase = isTime && !isDayProgress
    ? toMinutes(totalDisplay, unit)
    : totalDisplay;
  const totalBase = Number.isFinite(rawTotalBase) && rawTotalBase > 0 ? rawTotalBase : 0;
  const persistedDays = Number.isFinite(Number(config.currentCount))
    ? Math.max(0, Math.round(Number(config.currentCount)))
    : 0;
  const beforeStart = isDayProgress && isCalendarDateBefore(asOfDate, startDate);
  const exceedsLogicalDateSpan = isDayProgress
    && !beforeStart
    && persistedDays > clampDaysCount(persistedDays, startDate, asOfDate);
  const rawCurrentBase = isTime
    ? isDayProgress
      ? (beforeStart ? 0 : persistedDays)
      : Math.round(task.timeSpent || 0)
    : isDayProgress
      ? (beforeStart ? 0 : persistedDays)
      : config.currentCount || 0;
  const currentBase = Number.isFinite(rawCurrentBase) && rawCurrentBase > 0 ? rawCurrentBase : 0;
  const currentDisplay = isTime && !isDayProgress
    ? fromMinutes(currentBase, unit)
    : currentBase;
  const rawPercent = totalBase > 0 && Number.isFinite(totalBase)
    ? Math.max(0, Math.min(100, Math.round((currentBase / totalBase) * 100)))
    : 0;
  const percent = totalBase > 0 && Number.isFinite(totalBase) && currentBase < totalBase
    ? Math.min(99, rawPercent)
    : rawPercent;

  return {
    unit,
    totalBase,
    totalDisplay,
    currentBase,
    currentDisplay,
    percent,
    isTime,
    isDayProgress,
    ...(exceedsLogicalDateSpan ? { exceedsLogicalDateSpan: true } : {}),
  };
};
