import dayjs from 'dayjs';
import type { StatisticsRangeType } from '../Statistics/exportLogic';
import { resolveWeekBounds } from '../Statistics/exportLogic';
import { diffCalendarDaysUtc, resolveLogicalDate } from '../../utils/logicalDate';

export type StatisticsDateRange = [dayjs.Dayjs, dayjs.Dayjs];

export const MAX_CUSTOM_RANGE_DAYS = 366;
export const MAX_ENUMERATED_RANGE_DAYS = 400;

export const resolveRangeDaysCount = (dateRange: StatisticsDateRange): number => {
  const diff = diffCalendarDaysUtc(dateRange[0].format('YYYY-MM-DD'), dateRange[1].format('YYYY-MM-DD'));
  if (diff !== null) {
    return Math.max(1, diff + 1);
  }
  return Math.max(1, dateRange[1].startOf('day').diff(dateRange[0].startOf('day'), 'day') + 1);
};

export const isCustomRangeDateDisabled = (
  current: dayjs.Dayjs,
  from?: dayjs.Dayjs | null,
  maxDays = MAX_CUSTOM_RANGE_DAYS,
): boolean => {
  if (!from) return false;
  const diff = diffCalendarDaysUtc(from.format('YYYY-MM-DD'), current.format('YYYY-MM-DD'));
  const dayDistance = diff !== null
    ? Math.abs(diff)
    : Math.abs(current.startOf('day').diff(from.startOf('day'), 'day'));
  return dayDistance >= maxDays;
};

export const toDateRangeTuple = (range: { start: dayjs.Dayjs; end: dayjs.Dayjs }): StatisticsDateRange => [
  range.start,
  range.end,
];

export const resolveInitialStatisticsRange = (
  startOfWeek: 0 | 1,
  dayStartHour = 0,
): StatisticsDateRange =>
  toDateRangeTuple(resolveWeekBounds(resolveLogicalDate(undefined, dayStartHour), startOfWeek));

export const resolveStatisticsRangeForType = ({
  rangeType,
  startOfWeek,
  dayStartHour,
  currentRange,
}: {
  rangeType: StatisticsRangeType;
  startOfWeek: 0 | 1;
  dayStartHour: number;
  currentRange: StatisticsDateRange;
}): StatisticsDateRange => {
  const logicalDate = resolveLogicalDate(undefined, dayStartHour);

  if (rangeType === 'today') {
    return [logicalDate.startOf('day'), logicalDate.endOf('day')];
  }

  if (rangeType === 'week') {
    return toDateRangeTuple(resolveWeekBounds(logicalDate, startOfWeek));
  }

  if (rangeType === 'month') {
    return [logicalDate.startOf('month'), logicalDate.endOf('month')];
  }

  if (rangeType === 'year') {
    return [logicalDate.startOf('year'), logicalDate.endOf('year')];
  }

  return currentRange;
};

export const enumerateDatesInRange = (dateRange: StatisticsDateRange): string[] => {
  const [rawStart, rawEnd] = dateRange;
  const start = rawStart.isAfter(rawEnd, 'day') ? rawEnd : rawStart;
  const end = rawStart.isAfter(rawEnd, 'day') ? rawStart : rawEnd;
  const dates: string[] = [];
  let current = start.startOf('day');
  let guard = 0;

  while ((current.isBefore(end, 'day') || current.isSame(end, 'day')) && guard < MAX_ENUMERATED_RANGE_DAYS) {
    dates.push(current.format('YYYY-MM-DD'));
    current = current.add(1, 'day');
    guard += 1;
  }

  return dates;
};

const formatDotDate = (date: dayjs.Dayjs) => date.format('YYYY.MM.DD');

/**
 * 区间文案，格式照原型（原型行 34216-34221）：
 * 今天 2026.11.29（今天）／本周 2026.11.23 - 11.29／本月 2026 年 11 月／本年 2026 全年；
 * 自定义区间沿用「起点 - 终点」，跨年时两端都带年份。
 */
export const formatStatisticsRangeLabel = (rangeType: StatisticsRangeType, dateRange: StatisticsDateRange): string => {
  if (rangeType === 'today') {
    return `${formatDotDate(dateRange[0])}（今天）`;
  }

  if (rangeType === 'week' || rangeType === 'custom') {
    const [start, end] = dateRange;
    const sameYear = start.year() === end.year();
    return `${formatDotDate(start)} - ${sameYear ? end.format('MM.DD') : formatDotDate(end)}`;
  }

  if (rangeType === 'month') {
    return `${dateRange[0].format('YYYY')} 年 ${dateRange[0].month() + 1} 月`;
  }

  if (rangeType === 'year') {
    return `${dateRange[0].format('YYYY')} 全年`;
  }

  return `${formatDotDate(dateRange[0])} - ${formatDotDate(dateRange[1])}`;
};
