import type { DBData } from '../types';
import {
  buildDailySummaryDisplayFocusLogs,
  buildDailySummaryPayload,
  formatDailySummaryDurationText,
  getTomorrowPlanTasks,
  resolveDailySummaryLogicalDate,
} from '../shared/summaryAggregation/daily';
import type { SummaryDailyDisplayFocusLog } from '../shared/summaryAggregation/types';

export type DailySummaryDisplayFocusLog = SummaryDailyDisplayFocusLog;

export {
  buildDailySummaryDisplayFocusLogs,
  formatDailySummaryDurationText,
  getTomorrowPlanTasks,
  resolveDailySummaryLogicalDate,
};

export function buildDailySummaryExportData(
  data: DBData,
  targetDate: string,
  dayStartHour?: number,
) {
  return buildDailySummaryPayload(data, targetDate, {
    ...(dayStartHour !== undefined ? { dayStartHour } : {}),
  });
}
