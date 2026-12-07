import dayjs from 'dayjs';
import type { StatisticsRangeType } from '../Statistics/exportLogic';
import { resolveWeekBounds } from '../Statistics/exportLogic';

export type StatisticsDateRange = [dayjs.Dayjs, dayjs.Dayjs];

export const toDateRangeTuple = (range: { start: dayjs.Dayjs; end: dayjs.Dayjs }): StatisticsDateRange => [
  range.start,
  range.end,
];

export const resolveInitialStatisticsRange = (startOfWeek: 0 | 1): StatisticsDateRange =>
  toDateRangeTuple(resolveWeekBounds(dayjs(), startOfWeek));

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
  if (rangeType === 'today') {
    const now = dayjs();
    const logicalDate = now.hour() < dayStartHour ? now.subtract(1, 'day') : now;
    return [logicalDate.startOf('day'), logicalDate.endOf('day')];
  }

  if (rangeType === 'week') {
    return toDateRangeTuple(resolveWeekBounds(dayjs(), startOfWeek));
  }

  if (rangeType === 'month') {
    return [dayjs().startOf('month'), dayjs().endOf('month')];
  }

  if (rangeType === 'year') {
    return [dayjs().startOf('year'), dayjs().endOf('year')];
  }

  return currentRange;
};

export const enumerateDatesInRange = (dateRange: StatisticsDateRange): string[] => {
  const [start, end] = dateRange;
  const dates: string[] = [];
  let current = start.startOf('day');
  let guard = 0;

  while ((current.isBefore(end, 'day') || current.isSame(end, 'day')) && guard < 366) {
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
