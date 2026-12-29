import type { DBData } from '../../types';
import {
  buildDailySummaryDisplayFocusLogs,
  buildDailySummaryPayload,
  collectLocalMediaPaths,
  extractLocalMediaPathsFromMarkdown,
  extractMarkdownImageSourcesPure,
  formatDailySummaryDurationText,
  getTomorrowPlanTasks,
  normalizeLocalMediaPathPure,
  resolveDailySummaryLogicalDate,
} from './daily';
import {
  getAphorismCategories,
  getCoreSpirit,
  getDailyQuoteForDate,
  getDailyQuoteForSeed,
  parseDailyQuoteSeed,
} from './dailyQuote';
import { buildMonthlySummaryPayload } from './monthly';
import {
  buildProjectDailyTrend,
  buildProjectMonthlyTrend,
  countActiveProjects,
  projectHistoricalTaskForExport,
} from './projectMetrics';
import { buildRangeSummaryPayload } from './range';
import type {
  BuildSummaryExportPayloadInput,
  DailySummaryExportPayload,
  MonthlySummaryExportPayload,
  RangeSummaryExportPayload,
  ResolveSummaryExportWindowInput,
  SummaryAggregationOptions,
  SummaryDailyDisplayFocusLog,
  SummaryDailyFocusPoint,
  SummaryDietStats,
  SummaryExportPayload,
  SummaryExportTemplate,
  SummaryExportWindowResult,
  SummaryHabitItem,
  SummaryPeriodStats,
  SummaryProgressTask,
  SummarySleepInfluence,
  SummarySleepStats,
  SummaryTagDistributionItem,
  WeeklyAiReflectionSummary,
  WeeklyHabitDayState,
  WeeklySummaryExportPayload,
} from './types';
import {
  buildNextWeekPlanDocument,
  buildNextWeekTaskDraft,
  buildWeeklySummaryPayload,
  NEXT_WEEK_PLAN_NOTES_HEADER,
  parseNextWeekPlanNotes,
  parseNextWeekPlanTaskDrafts,
  resolveNextWeekTasksForWindow,
  resolveWeeklySnapshotFallback,
  type SavedNextWeekTaskDraft,
  type WeeklySnapshotFallbackParams,
  type WeeklySnapshotFallbackResult,
} from './weekly';
import {
  enumerateCalendarDates,
  formatWeekdayPure,
  isFuturePeriod,
  LARGE_RANGE_NOTICE_DAYS,
  MAX_RANGE_DAILY_ENUM_DAYS,
  resolveMonthBoundsYmd,
  resolveSummaryExportWindow,
  resolveWeekBoundsYmd,
  shiftCalendarDate,
} from './windowRules';

export type {
  BuildSummaryExportPayloadInput,
  DailySummaryExportPayload,
  MonthlySummaryExportPayload,
  RangeSummaryExportPayload,
  ResolveSummaryExportWindowInput,
  SavedNextWeekTaskDraft,
  SummaryAggregationOptions,
  SummaryDailyDisplayFocusLog,
  SummaryDailyFocusPoint,
  SummaryDietStats,
  SummaryExportPayload,
  SummaryExportTemplate,
  SummaryExportWindowResult,
  SummaryHabitItem,
  SummaryPeriodStats,
  SummaryProgressTask,
  SummarySleepInfluence,
  SummarySleepStats,
  SummaryTagDistributionItem,
  WeeklyAiReflectionSummary,
  WeeklyHabitDayState,
  WeeklySnapshotFallbackParams,
  WeeklySnapshotFallbackResult,
  WeeklySummaryExportPayload,
};

export {
  buildDailySummaryDisplayFocusLogs,
  buildDailySummaryPayload,
  buildMonthlySummaryPayload,
  buildNextWeekPlanDocument,
  buildNextWeekTaskDraft,
  buildProjectDailyTrend,
  buildProjectMonthlyTrend,
  buildRangeSummaryPayload,
  buildWeeklySummaryPayload,
  collectLocalMediaPaths,
  countActiveProjects,
  enumerateCalendarDates,
  extractLocalMediaPathsFromMarkdown,
  extractMarkdownImageSourcesPure,
  formatDailySummaryDurationText,
  formatWeekdayPure,
  getAphorismCategories,
  getCoreSpirit,
  getDailyQuoteForDate,
  getDailyQuoteForSeed,
  getTomorrowPlanTasks,
  isFuturePeriod,
  LARGE_RANGE_NOTICE_DAYS,
  MAX_RANGE_DAILY_ENUM_DAYS,
  NEXT_WEEK_PLAN_NOTES_HEADER,
  normalizeLocalMediaPathPure,
  parseDailyQuoteSeed,
  parseNextWeekPlanNotes,
  parseNextWeekPlanTaskDrafts,
  projectHistoricalTaskForExport,
  resolveDailySummaryLogicalDate,
  resolveMonthBoundsYmd,
  resolveNextWeekTasksForWindow,
  resolveSummaryExportWindow,
  resolveWeekBoundsYmd,
  resolveWeeklySnapshotFallback,
  shiftCalendarDate,
};

export function buildSummaryExportPayload(
  data: DBData,
  input: BuildSummaryExportPayloadInput,
  opts?: SummaryAggregationOptions,
): SummaryExportPayload {
  const window = resolveSummaryExportWindow({
    template: input.template,
    date: input.date,
    startDate: input.startDate,
    endDate: input.endDate,
    now: opts?.nowIso,
    logicalToday: opts?.logicalToday,
    dayStartHour: opts?.dayStartHour ?? data?.settings?.schedule?.dayStartHour,
    startOfWeek: opts?.startOfWeek ?? data?.settings?.schedule?.startOfWeek,
  });

  if (input.template === 'daily') {
    const targetDate = window.startDate || (input.date ?? input.startDate ?? '');
    return {
      template: 'daily',
      window,
      payload: buildDailySummaryPayload(data, targetDate, opts),
    };
  }

  if (input.template === 'weekly') {
    return {
      template: 'weekly',
      window,
      payload: buildWeeklySummaryPayload(data, window.startDate, window.endDate, opts),
    };
  }

  if (input.template === 'monthly') {
    return {
      template: 'monthly',
      window,
      payload: buildMonthlySummaryPayload(data, window.startDate, window.endDate, opts),
    };
  }

  return {
    template: 'range',
    window,
    payload: buildRangeSummaryPayload(data, window.startDate, window.endDate, opts),
  };
}
