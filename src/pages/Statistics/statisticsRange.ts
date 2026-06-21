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

export const formatStatisticsRangeLabel = (rangeType: StatisticsRangeType, dateRange: StatisticsDateRange): string => {
  if (rangeType === 'today') {
    return dateRange[0].format('YYYY-MM-DD');
  }

  if (rangeType === 'week') {
    return `${dateRange[0].format('YYYY')} 第 ${dateRange[0].isoWeek()} 周`;
  }

  if (rangeType === 'month') {
    return dateRange[0].format('YYYY-MM');
  }

  return `${dateRange[0].format('YYYY-MM-DD')} ~ ${dateRange[1].format('YYYY-MM-DD')}`;
};
