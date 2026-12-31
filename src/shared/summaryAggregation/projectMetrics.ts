import type { FocusLog, ProgressRecord, ProjectStatus, Task } from '../../types';
import { getProjectStatus } from '../../services/projectRules';
import { resolveTaskProgressMetricsAsOf } from '../../services/taskProgressMetrics';
import { isValidCalendarDate } from '../../utils/logicalDate';
import { toSafePositiveNumber } from '../../utils/numberSanitize';
import { isActiveFocusLog } from '../../utils/syncFilters';
import type { SummaryProgressTask } from './types';
import { enumerateCalendarDates, MAX_RANGE_DAILY_ENUM_DAYS } from './windowRules';

const DAY_UNIT = '天';

export interface BuildProjectDailyTrendInput {
  task: Task;
  rangeStart: string;
  rangeEnd: string;
  focusLogs: readonly FocusLog[];
  progressRecords: readonly ProgressRecord[];
  effectiveEndStr: string;
}

const buildDateValuesMap = (
  task: Task,
  focusLogs: readonly FocusLog[],
  progressRecords: readonly ProgressRecord[],
  effectiveEndStr: string,
): Map<string, number> => {
  const valuesByDate = new Map<string, number>();
  const config = task.progressConfig;
  if (!config) {
    return valuesByDate;
  }

  const isDayProgress = config.unit === DAY_UNIT;
  const isTimeProgress = config.type === 'time' && !isDayProgress;

  if (isTimeProgress) {
    // DC-04：计时型（非天数）合并 focusLogs 与 progressRecords(unitType === 'minute' && source !== 'focus')
    for (const log of focusLogs) {
      if (
        !log
        || !isActiveFocusLog(log)
        || log.taskId !== task.id
        || !isValidCalendarDate(log.date)
        || log.date > effectiveEndStr
      ) {
        continue;
      }
      const duration = toSafePositiveNumber(log.duration);
      if (duration <= 0) continue;
      valuesByDate.set(log.date, (valuesByDate.get(log.date) ?? 0) + duration);
    }

    for (const record of progressRecords) {
      if (
        !record
        || record.deletedAt
        || record.taskId !== task.id
        || record.unitType !== 'minute'
        || record.source === 'focus'
        || !Number.isFinite(record.delta)
        || !isValidCalendarDate(record.date)
        || record.date > effectiveEndStr
      ) {
        continue;
      }
      valuesByDate.set(record.date, (valuesByDate.get(record.date) ?? 0) + record.delta);
    }

    return valuesByDate;
  }

  const targetUnitType: ProgressRecord['unitType'] = isDayProgress ? 'day' : 'count';
  for (const record of progressRecords) {
    if (
      !record
      || record.deletedAt
      || record.taskId !== task.id
      || !Number.isFinite(record.delta)
      || !isValidCalendarDate(record.date)
      || record.date > effectiveEndStr
    ) {
      continue;
    }
    if (record.unitType && record.unitType !== targetUnitType) {
      continue;
    }
    valuesByDate.set(record.date, (valuesByDate.get(record.date) ?? 0) + record.delta);
  }

  return valuesByDate;
};

/**
 * DC-04 & DC-16#3：统一计算项目每日推进趋势（天数 / 计次 / 计时），带迭代上限保护。
 */
export function buildProjectDailyTrend({
  task,
  rangeStart,
  rangeEnd,
  focusLogs,
  progressRecords,
  effectiveEndStr,
}: BuildProjectDailyTrendInput): number[] {
  const dates = enumerateCalendarDates(rangeStart, rangeEnd, MAX_RANGE_DAILY_ENUM_DAYS);
  if (dates.length === 0) {
    return [];
  }
  const valuesByDate = buildDateValuesMap(task, focusLogs, progressRecords, effectiveEndStr);
  return dates.map((date) => (
    date > effectiveEndStr ? 0 : (valuesByDate.get(date) ?? 0)
  ));
}

/**
 * 超长区间（> 1100 天）按月聚合项目推进趋势，与按月分桶的 dailyFocus 对齐。
 */
export function buildProjectMonthlyTrend(
  task: Task,
  monthKeys: readonly string[],
  focusLogs: readonly FocusLog[],
  progressRecords: readonly ProgressRecord[],
  effectiveEndStr: string,
): number[] {
  if (monthKeys.length === 0) {
    return [];
  }
  const valuesByDate = buildDateValuesMap(task, focusLogs, progressRecords, effectiveEndStr);
  const valuesByMonth = new Map<string, number>();
  valuesByDate.forEach((value, date) => {
    const monthKey = date.slice(0, 7);
    valuesByMonth.set(monthKey, (valuesByMonth.get(monthKey) ?? 0) + value);
  });
  return monthKeys.map((monthKey) => valuesByMonth.get(monthKey) ?? 0);
}

/**
 * DC-05：基于截止日期 `effectiveEndStr` 克隆并投影历史项目进度与状态（绝不修改原 DBData 对象）。
 */
export function projectHistoricalTaskForExport(params: {
  task: Task;
  progressRecords: readonly ProgressRecord[];
  focusLogs: readonly FocusLog[];
  effectiveEndStr: string;
  dayStartHour: number;
  isHistoricalPeriod: boolean;
  trend: number[];
}): SummaryProgressTask {
  const {
    task,
    progressRecords,
    focusLogs,
    effectiveEndStr,
    dayStartHour,
    isHistoricalPeriod,
    trend,
  } = params;

  const asOf = resolveTaskProgressMetricsAsOf(
    task,
    progressRecords,
    focusLogs,
    effectiveEndStr,
    dayStartHour,
    { isHistoricalPeriod },
  );

  let projectedTask: Task = task;
  if (asOf && asOf.metricsScope === 'as_of' && task.progressConfig) {
    const nextProgressConfig = {
      ...task.progressConfig,
      currentCount: asOf.currentBase,
    };
    const nextTimeSpent = asOf.isTime && !asOf.isDayProgress
      ? asOf.currentBase
      : task.timeSpent;

    const completedAfterCutoff = Boolean(
      task.projectMeta?.completedAt
      && isValidCalendarDate(task.projectMeta.completedAt)
      && task.projectMeta.completedAt > effectiveEndStr,
    );
    const reachedTargetAsOf = asOf.totalBase > 0 && asOf.currentBase >= asOf.totalBase;

    const nextProjectMeta = task.projectMeta
      ? (completedAfterCutoff && !reachedTargetAsOf
          ? {
              ...task.projectMeta,
              status: (task.projectMeta.manualStatus ?? 'in_progress') as ProjectStatus,
              completedAt: undefined,
              completionSource: undefined,
              completedProgressSnapshot: undefined,
            }
          : { ...task.projectMeta })
      : undefined;

    projectedTask = {
      ...task,
      status: completedAfterCutoff && !reachedTargetAsOf ? 'todo' : task.status,
      timeSpent: nextTimeSpent,
      progressConfig: nextProgressConfig,
      ...(nextProjectMeta ? { projectMeta: nextProjectMeta } : {}),
    };
  } else if (
    isHistoricalPeriod
    && task.projectMeta?.completedAt
    && isValidCalendarDate(task.projectMeta.completedAt)
    && task.projectMeta.completedAt > effectiveEndStr
  ) {
    projectedTask = {
      ...task,
      status: 'todo',
      projectMeta: {
        ...task.projectMeta,
        status: (task.projectMeta.manualStatus ?? 'in_progress') as ProjectStatus,
        completedAt: undefined,
        completionSource: undefined,
        completedProgressSnapshot: undefined,
      },
    };
  }

  const historicalStatus = getProjectStatus(projectedTask, effectiveEndStr, dayStartHour);

  return {
    ...projectedTask,
    trend,
    metricsScope: asOf?.metricsScope ?? 'current',
    historicalStatus,
  };
}

/** 统计真实活跃项目数（排除 paused / not_started，供月/区间海报标题准确计数）。 */
export function countActiveProjects(tasks: readonly SummaryProgressTask[]): number {
  let count = 0;
  for (const task of tasks) {
    if (task.historicalStatus !== 'paused' && task.historicalStatus !== 'not_started') {
      count += 1;
    }
  }
  return count;
}
