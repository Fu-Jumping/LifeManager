import dayjs from 'dayjs';
import isoWeek from 'dayjs/plugin/isoWeek';
import type { ProgressRecord } from '../../types';

dayjs.extend(isoWeek);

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
  exportTemplate: StatisticsExportTemplate;
  fileNameToken: string;
};

export const buildCountProgressTrend = ({
  taskId,
  rangeStart,
  rangeEnd,
  records,
}: {
  taskId: string;
  rangeStart: dayjs.Dayjs;
  rangeEnd: dayjs.Dayjs;
  records: ProgressRecord[];
}): number[] => {
  const valuesByDate: Record<string, number> = {};

  records.forEach((record) => {
    if (record.deletedAt || record.taskId !== taskId) {
      return;
    }

    valuesByDate[record.date] = (valuesByDate[record.date] || 0) + record.delta;
  });

  const trend: number[] = [];
  let current = rangeStart.clone();
  while (current.isBefore(rangeEnd) || current.isSame(rangeEnd, 'day')) {
    const currentDateStr = current.format('YYYY-MM-DD');
    trend.push(valuesByDate[currentDateStr] || 0);
    current = current.add(1, 'day');
  }

  return trend;
};

const toDayRange = (value: dayjs.Dayjs): StatisticsRange => ({
  start: value.startOf('day'),
  end: value.endOf('day'),
});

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

const resolveLogicalDate = (now: dayjs.Dayjs, dayStartHour = 0) => {
  return now.hour() < dayStartHour ? now.subtract(1, 'day') : now;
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
  if (rangeType === 'today') {
    const logicalDate = resolveLogicalDate(now, dayStartHour);
    const effectiveRange = toDayRange(logicalDate);

    return {
      effectiveRange,
      exportTemplate: 'daily',
      fileNameToken: logicalDate.format('YYYY-MM-DD'),
    };
  }

  if (rangeType === 'custom') {
    const effectiveRange = normalizeRange(dateRange);

    return {
      effectiveRange,
      exportTemplate: 'range',
      fileNameToken: formatRangeToken(effectiveRange),
    };
  }

  if (rangeType === 'year') {
    // 决策 S-2：本年区间取所选年份的 1 月 1 日至 12 月 31 日，复用自定义区间模板与文件名口径。
    const year = dateRange.start.year();
    const effectiveRange = normalizeRange({
      start: dayjs(`${year}-01-01`),
      end: dayjs(`${year}-12-31`),
    });

    return {
      effectiveRange,
      exportTemplate: 'range',
      fileNameToken: formatRangeToken(effectiveRange),
    };
  }

  if (rangeType === 'week') {
    const selectedRange = resolveWeekBounds(dateRange.start, startOfWeek);
    const currentRange = resolveWeekBounds(now, startOfWeek);

    if (selectedRange.start.isAfter(currentRange.start, 'day')) {
      return {
        effectiveRange: selectedRange,
        warningMessage: '未来周不可导出',
        exportTemplate: 'weekly',
        fileNameToken: formatRangeToken(selectedRange),
      };
    }

    if (selectedRange.start.isBefore(currentRange.start, 'day')) {
      return {
        effectiveRange: selectedRange,
        warningMessage: undefined,
        exportTemplate: 'weekly',
        fileNameToken: formatRangeToken(selectedRange),
      };
    }

    if (now.isSame(currentRange.start, 'day')) {
      const previousWeek = resolveWeekBounds(currentRange.start.subtract(1, 'day'), startOfWeek);

      return {
        effectiveRange: previousWeek,
        warningMessage: undefined,
        exportTemplate: 'weekly',
        fileNameToken: formatRangeToken(previousWeek),
      };
    }

    if (!now.isSame(currentRange.end, 'day')) {
      return {
        effectiveRange: selectedRange,
        warningMessage: '当前周仅可在本周最后一天导出',
        exportTemplate: 'weekly',
        fileNameToken: formatRangeToken(selectedRange),
      };
    }

    return {
      effectiveRange: selectedRange,
      warningMessage: undefined,
      exportTemplate: 'weekly',
      fileNameToken: formatRangeToken(selectedRange),
    };
  }

  const selectedMonth = {
    start: dateRange.start.startOf('month'),
    end: dateRange.start.endOf('month'),
  };
  const currentMonthStart = now.startOf('month');

  if (selectedMonth.start.isAfter(currentMonthStart, 'month')) {
    return {
      effectiveRange: selectedMonth,
      warningMessage: '未来月不可导出',
      exportTemplate: 'monthly',
      fileNameToken: formatRangeToken(selectedMonth),
    };
  }

  if (selectedMonth.start.isBefore(currentMonthStart, 'month')) {
    return {
      effectiveRange: selectedMonth,
      warningMessage: undefined,
      exportTemplate: 'monthly',
      fileNameToken: formatRangeToken(selectedMonth),
    };
  }

  if (now.date() === 1) {
    const previousMonthStart = currentMonthStart.subtract(1, 'month');
    const previousMonth = {
      start: previousMonthStart.startOf('month'),
      end: previousMonthStart.endOf('month'),
    };

    return {
      effectiveRange: previousMonth,
      warningMessage: undefined,
      exportTemplate: 'monthly',
      fileNameToken: formatRangeToken(previousMonth),
    };
  }

  const monthEnd = currentMonthStart.endOf('month');
  const exportStartDay = monthEnd.date() - 2;

  if (now.date() < exportStartDay) {
    return {
      effectiveRange: selectedMonth,
      warningMessage: '当前月仅可在月末最后 3 天或次月 1 日导出',
      exportTemplate: 'monthly',
      fileNameToken: formatRangeToken(selectedMonth),
    };
  }

  return {
    effectiveRange: selectedMonth,
    warningMessage: undefined,
    exportTemplate: 'monthly',
    fileNameToken: formatRangeToken(selectedMonth),
  };
};
