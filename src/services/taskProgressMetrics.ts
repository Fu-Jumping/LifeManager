import type { FocusLog, ProgressRecord, Task } from '../types';
import { clampDaysCount } from '../utils/dayCountProgress';
import { diffCalendarDaysUtc, isValidCalendarDate, parseStrictDateInput } from '../utils/logicalDate';
import { toSafePositiveNumber } from '../utils/numberSanitize';
import { fromMinutes, toMinutes } from '../utils/progressTime';
import { isActiveFocusLog } from '../utils/syncFilters';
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

export interface HistoricalTaskProgressMetrics extends TaskProgressMetrics {
  metricsScope: 'as_of' | 'current';
}

const computeProgressPercent = (currentBase: number, totalBase: number): number => {
  if (!(totalBase > 0 && Number.isFinite(totalBase))) {
    return 0;
  }
  const rawPercent = Math.max(0, Math.min(100, Math.round((currentBase / totalBase) * 100)));
  return currentBase < totalBase ? Math.min(99, rawPercent) : rawPercent;
};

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
  const percent = computeProgressPercent(currentBase, totalBase);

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

/**
 * DC-05：按截止日期 `effectiveEndStr` 还原项目累计进度。
 * - 存在明细记录时还原截至 `effectiveEndStr` 的真实推进值并标 `metricsScope: 'as_of'`；
 * - 无明细记录时回退现值并标 `metricsScope: 'current'`；
 * - 计时型（非天数）同步合并 `focusLogs` 与非 `source: 'focus'` 的 `unitType === 'minute'` 推进记录。
 */
export const resolveTaskProgressMetricsAsOf = (
  task: Task,
  progressRecords: readonly ProgressRecord[] | null | undefined,
  focusLogs: readonly FocusLog[] | null | undefined,
  effectiveEndStr: string,
  dayStartHour = 0,
  options?: { isHistoricalPeriod?: boolean },
): HistoricalTaskProgressMetrics | null => {
  const base = resolveTaskProgressMetrics(task, effectiveEndStr, dayStartHour);
  if (!base) {
    return null;
  }

  const trimmedEnd = typeof effectiveEndStr === 'string' ? effectiveEndStr.trim() : '';
  if (!isValidCalendarDate(trimmedEnd)) {
    return { ...base, metricsScope: 'current' };
  }

  const startDate = resolveProjectStartDate(task, dayStartHour);
  const beforeStart = isCalendarDateBefore(trimmedEnd, startDate);

  const unitType: ProgressRecord['unitType'] = base.isDayProgress
    ? 'day'
    : base.isTime
      ? 'minute'
      : 'count';

  let trackedCount = 0;
  let asOfSum = 0;
  let futureSum = 0;
  let hasFuture = false;

  const safeRecords = Array.isArray(progressRecords) ? progressRecords : [];
  for (const record of safeRecords) {
    if (
      !record
      || record.deletedAt
      || record.taskId !== task.id
      || !Number.isFinite(record.delta)
      || !isValidCalendarDate(record.date)
    ) {
      continue;
    }
    if (record.unitType !== unitType) {
      continue;
    }
    if (unitType === 'minute' && record.source === 'focus') {
      continue;
    }
    trackedCount += 1;
    if (record.date <= trimmedEnd) {
      asOfSum += record.delta;
    } else {
      futureSum += record.delta;
      hasFuture = true;
    }
  }

  if (base.isTime && !base.isDayProgress) {
    const safeFocusLogs = Array.isArray(focusLogs) ? focusLogs : [];
    for (const log of safeFocusLogs) {
      if (
        !log
        || !isActiveFocusLog(log)
        || log.taskId !== task.id
        || !isValidCalendarDate(log.date)
      ) {
        continue;
      }
      const duration = toSafePositiveNumber(log.duration);
      if (duration <= 0) {
        continue;
      }
      trackedCount += 1;
      if (log.date <= trimmedEnd) {
        asOfSum += duration;
      } else {
        futureSum += duration;
        hasFuture = true;
      }
    }
  }

  if (beforeStart && trackedCount === 0) {
    return {
      ...base,
      currentBase: 0,
      currentDisplay: 0,
      percent: 0,
      metricsScope: 'as_of',
    };
  }

  if (trackedCount === 0) {
    return {
      ...base,
      metricsScope: 'current',
    };
  }

  if (options?.isHistoricalPeriod === false && !hasFuture) {
    return {
      ...base,
      metricsScope: 'current',
    };
  }

  const totalTracked = asOfSum + futureSum;
  let resolvedCurrentBase: number;
  if (hasFuture && base.currentBase >= totalTracked) {
    // 保留无明细初始基线（baselineOffset = currentBase - totalTracked），再扣除截止日之后的增量
    resolvedCurrentBase = Math.max(0, Math.round(base.currentBase - futureSum));
  } else {
    resolvedCurrentBase = Math.max(0, Math.round(asOfSum));
  }

  const resolvedCurrentDisplay = base.isTime && !base.isDayProgress
    ? fromMinutes(resolvedCurrentBase, base.unit)
    : resolvedCurrentBase;
  const resolvedPercent = computeProgressPercent(resolvedCurrentBase, base.totalBase);
  const exceedsLogicalDateSpan = base.isDayProgress
    && !beforeStart
    && resolvedCurrentBase > clampDaysCount(resolvedCurrentBase, startDate, trimmedEnd);

  return {
    unit: base.unit,
    totalBase: base.totalBase,
    totalDisplay: base.totalDisplay,
    currentBase: resolvedCurrentBase,
    currentDisplay: resolvedCurrentDisplay,
    percent: resolvedPercent,
    isTime: base.isTime,
    isDayProgress: base.isDayProgress,
    ...(exceedsLogicalDateSpan ? { exceedsLogicalDateSpan: true } : {}),
    metricsScope: 'as_of',
  };
};
