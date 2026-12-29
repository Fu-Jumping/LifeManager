import dayjs from 'dayjs';
import isoWeek from 'dayjs/plugin/isoWeek';
import type { ProgressRecord } from '../../types';
import { resolveLogicalDate } from '../../utils/logicalDate';
import {
  MAX_RANGE_DAILY_ENUM_DAYS,
  resolveSummaryExportWindow,
} from '../../shared/summaryAggregation/windowRules';

dayjs.extend(isoWeek);

export const MAX_TREND_DAYS = MAX_RANGE_DAILY_ENUM_DAYS;

export type StatisticsRangeType = 'today' | 'week' | 'month' | 'year' | 'custom';
export type StatisticsExportTemplate = 'daily' | 'weekly' | 'monthly' | 'range';

export type StatisticsRange = {
  start: dayjs.Dayjs;
  end: dayjs.Dayjs;
};

export type ResolveStatisticsExportTargetOptions = {
  rangeType: StatisticsRangeType;
  dateRange: StatisticsRange;
  now: dayjs.Dayjs;
  startOfWeek: 0 | 1;
  dayStartHour?: number;
};

export type StatisticsExportTarget = {
  effectiveRange: StatisticsRange;
  warningMessage?: string;
  noticeMessage?: string;
  restrictionHint?: string;
  exportTemplate: StatisticsExportTemplate;
  fileNameToken: string;
};

export const buildCountProgressTrend = ({
  taskId,
  rangeStart,
  rangeEnd,
  records,
  unitType,
  effectiveEndStr,
}: {
  taskId: string;
  rangeStart: dayjs.Dayjs;
  rangeEnd: dayjs.Dayjs;
  records: readonly ProgressRecord[];
  unitType?: ProgressRecord['unitType'];
  effectiveEndStr?: string;
}): number[] => {
  if (!rangeStart?.isValid() || !rangeEnd?.isValid()) {
    return [];
  }

  const valuesByDate = new Map<string, number>();

  for (const record of records) {
    if (!record || record.deletedAt || record.taskId !== taskId || !Number.isFinite(record.delta)) {
      continue;
    }
    if (unitType && record.unitType && record.unitType !== unitType) {
      continue;
    }

    valuesByDate.set(record.date, (valuesByDate.get(record.date) ?? 0) + record.delta);
  }

  const trend: number[] = [];
  let current = rangeStart.startOf('day');
  const normalizedEnd = rangeEnd.startOf('day');
  let guard = 0;

  while (
    (current.isBefore(normalizedEnd, 'day') || current.isSame(normalizedEnd, 'day'))
    && guard < MAX_TREND_DAYS
  ) {
    const currentDateStr = current.format('YYYY-MM-DD');
    if (effectiveEndStr && currentDateStr > effectiveEndStr) {
      trend.push(0);
    } else {
      trend.push(valuesByDate.get(currentDateStr) ?? 0);
    }
    current = current.add(1, 'day');
    guard += 1;
  }

  return trend;
};

const formatRangeToken = (range: StatisticsRange) => {
  return `${range.start.format('YYYY-MM-DD')}_${range.end.format('YYYY-MM-DD')}`;
};

const normalizeRange = (range: StatisticsRange): StatisticsRange => {
  if (range.start.isAfter(range.end, 'day')) {
    return {
      start: range.end.startOf('day'),
      end: range.start.endOf('day'),
    };
  }

  return {
    start: range.start.startOf('day'),
    end: range.end.endOf('day'),
  };
};

export const resolveWeekBounds = (value: dayjs.Dayjs, startOfWeek: 0 | 1): StatisticsRange => {
  if (startOfWeek === 1) {
    return {
      start: value.startOf('isoWeek'),
      end: value.endOf('isoWeek'),
    };
  }

  const start = value.startOf('day').subtract(value.day(), 'day');

  return {
    start,
    end: start.add(6, 'day').endOf('day'),
  };
};

export const resolveStatisticsExportTarget = ({
  rangeType,
  dateRange,
  now,
  startOfWeek,
  dayStartHour = 0,
}: ResolveStatisticsExportTargetOptions): StatisticsExportTarget => {
  const logicalNow = resolveLogicalDate(now, dayStartHour);
  const logicalTodayStr = logicalNow.format('YYYY-MM-DD');

  if (rangeType === 'today') {
    const window = resolveSummaryExportWindow({
      template: 'daily',
      date: logicalTodayStr,
      logicalToday: logicalTodayStr,
      dayStartHour,
      startOfWeek,
    });
    return {
      effectiveRange: {
        start: dayjs(window.startDate).startOf('day'),
        end: dayjs(window.endDate).endOf('day'),
      },
      warningMessage: window.warningMessage,
      noticeMessage: window.noticeMessage,
      restrictionHint: window.restrictionHint,
      exportTemplate: 'daily',
      fileNameToken: window.fileNameToken,
    };
  }

  if (rangeType === 'custom') {
    const normalized = normalizeRange(dateRange);
    const window = resolveSummaryExportWindow({
      template: 'range',
      startDate: normalized.start.format('YYYY-MM-DD'),
      endDate: normalized.end.format('YYYY-MM-DD'),
      logicalToday: logicalTodayStr,
      dayStartHour,
      startOfWeek,
    });

    return {
      effectiveRange: window.startDate && window.endDate
        ? {
            start: dayjs(window.startDate).startOf('day'),
            end: dayjs(window.endDate).endOf('day'),
          }
        : normalized,
      warningMessage: window.warningMessage,
      noticeMessage: window.noticeMessage,
      restrictionHint: window.restrictionHint,
      exportTemplate: 'range',
      fileNameToken: window.fileNameToken || formatRangeToken(normalized),
    };
  }

  if (rangeType === 'year') {
    // 决策 S-2：本年区间取所选年份的 1 月 1 日至 12 月 31 日，复用自定义区间模板与文件名口径；DC-08 拦截未来年份。
    const year = dateRange.start.year();
    const effectiveRange = normalizeRange({
      start: dayjs(`${year}-01-01`),
      end: dayjs(`${year}-12-31`),
    });
    const token = formatRangeToken(effectiveRange);

    if (year > logicalNow.year()) {
      return {
        effectiveRange,
        warningMessage: '未来年份不可导出',
        restrictionHint: '请选择今年或已结束的历史年份进行导出。',
        exportTemplate: 'range',
        fileNameToken: token,
      };
    }

    return {
      effectiveRange,
      warningMessage: undefined,
      exportTemplate: 'range',
      fileNameToken: token,
    };
  }

  if (rangeType === 'week') {
    const selectedRange = resolveWeekBounds(dateRange.start, startOfWeek);
    const window = resolveSummaryExportWindow({
      template: 'weekly',
      startDate: selectedRange.start.format('YYYY-MM-DD'),
      endDate: selectedRange.end.format('YYYY-MM-DD'),
      logicalToday: logicalTodayStr,
      dayStartHour,
      startOfWeek,
    });

    return {
      effectiveRange: window.startDate && window.endDate
        ? {
            start: dayjs(window.startDate).startOf('day'),
            end: dayjs(window.endDate).endOf('day'),
          }
        : selectedRange,
      warningMessage: window.warningMessage,
      noticeMessage: window.noticeMessage,
      restrictionHint: window.restrictionHint,
      exportTemplate: 'weekly',
      fileNameToken: window.fileNameToken || formatRangeToken(selectedRange),
    };
  }

  const selectedMonth = {
    start: dateRange.start.startOf('month'),
    end: dateRange.start.endOf('month'),
  };
  const window = resolveSummaryExportWindow({
    template: 'monthly',
    startDate: selectedMonth.start.format('YYYY-MM-DD'),
    endDate: selectedMonth.end.format('YYYY-MM-DD'),
    logicalToday: logicalTodayStr,
    dayStartHour,
    startOfWeek,
  });

  return {
    effectiveRange: window.startDate && window.endDate
      ? {
          start: dayjs(window.startDate).startOf('day'),
          end: dayjs(window.endDate).endOf('day'),
        }
      : selectedMonth,
    warningMessage: window.warningMessage,
    noticeMessage: window.noticeMessage,
    restrictionHint: window.restrictionHint,
    exportTemplate: 'monthly',
    fileNameToken: window.fileNameToken || formatRangeToken(selectedMonth),
  };
};
