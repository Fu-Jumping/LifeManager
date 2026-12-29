import type { DBData } from '../../types';
import { buildPeriodAggregationCore } from './periodCore';
import type { RangeSummaryExportPayload, SummaryAggregationOptions } from './types';

export function buildRangeSummaryPayload(
  data: DBData,
  startDate: string,
  endDate: string,
  opts?: SummaryAggregationOptions,
): RangeSummaryExportPayload {
  const core = buildPeriodAggregationCore({
    data,
    startDate,
    endDate,
    mode: 'range',
    opts,
  });

  return {
    startDate: core.startDate,
    endDate: core.endDate,
    effectiveEndDate: core.effectiveEndDate,
    dayStartHour: core.dayStartHour,
    startOfWeek: core.startOfWeek,
    logicalToday: core.logicalToday,
    username: core.username,
    stats: core.stats,
    dailyFocus: core.dailyFocus,
    tagDistribution: core.tagDistribution,
    habits: core.habits,
    sleepStats: core.sleepStats,
    dietStats: core.dietStats,
    progressTasks: core.progressTasks,
    activeProjectCount: core.activeProjectCount,
    rangeTruncated: core.rangeTruncated,
    aggregationGranularity: core.aggregationGranularity,
    ...(core.rangeWarning ? { rangeWarning: core.rangeWarning } : {}),
  };
}
