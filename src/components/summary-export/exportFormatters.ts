import dayjs from 'dayjs';
import 'dayjs/locale/zh-cn';
import type { FocusLog } from '../../types';
import { diffCalendarDaysUtc, parseHourMinute, resolveYearWeekNumber } from '../../utils/logicalDate';
import { QUALITY_OPTIONS } from '../Sleep/constants';

export interface DurationParts {
  hours: number;
  mins: number;
}

export const formatExportDurationParts = (minutes: number): DurationParts => {
  const total = Math.max(0, Math.round(Number.isFinite(minutes) ? minutes : 0));
  return {
    hours: Math.floor(total / 60),
    mins: total % 60,
  };
};

export const formatExportDurationPlain = (minutes: number): string => {
  const { hours, mins } = formatExportDurationParts(minutes);
  if (hours > 0 && mins > 0) return `${hours}h ${mins}m`;
  if (hours > 0) return `${hours}h`;
  return `${mins}m`;
};

export const formatExportDurationCompact = (minutes: number): string => {
  const { hours, mins } = formatExportDurationParts(minutes);
  if (hours > 0 && mins > 0) return `${hours}h ${mins}min`;
  if (hours > 0) return `${hours}h`;
  return `${mins}min`;
};

export const formatExportYearHeader = (startDate: string, endDate: string): string => {
  const start = dayjs(startDate);
  const end = dayjs(endDate);
  if (!start.isValid() || !end.isValid()) {
    return '';
  }
  const startYear = start.format('YYYY');
  const endYear = end.format('YYYY');
  return startYear === endYear ? `${startYear} 年` : `${startYear} - ${endYear} 年`;
};

export const formatExportYearBadge = (startDate: string, endDate: string): string => {
  const start = dayjs(startDate);
  const end = dayjs(endDate);
  if (!start.isValid() || !end.isValid()) {
    return '';
  }
  const startYear = start.format('YYYY');
  const endYear = end.format('YYYY');
  return startYear === endYear ? startYear : `${startYear} - ${endYear}`;
};

export const formatRangeShortSpan = (startDate: string, endDate: string): string => {
  const start = dayjs(startDate);
  const end = dayjs(endDate);
  if (!start.isValid() || !end.isValid()) {
    return `${startDate} — ${endDate}`;
  }
  if (start.isSame(end, 'day')) {
    return start.format('MM.DD');
  }
  return `${start.format('MM.DD')} — ${end.format('MM.DD')}`;
};

export const formatRangeFullSpan = (startDate: string, endDate: string): string => {
  if (startDate === endDate) return startDate;
  return `${startDate} ~ ${endDate}`;
};

export const computeInclusiveDayCount = (startDate: string, endDate: string): number => {
  const diff = diffCalendarDaysUtc(startDate, endDate);
  if (diff !== null) {
    return Math.max(1, diff + 1);
  }
  const start = dayjs(startDate).startOf('day');
  const end = dayjs(endDate).startOf('day');
  if (!start.isValid() || !end.isValid()) {
    return 1;
  }
  return Math.max(1, end.diff(start, 'day') + 1);
};

export const resolveRangeLayoutMode = (startDate: string, endDate: string): 'weekly' | 'monthly' => {
  const dayCount = computeInclusiveDayCount(startDate, endDate);
  return dayCount <= 14 ? 'weekly' : 'monthly';
};

export const formatExportTimestamp = (now?: Date): string =>
  `导出时间 ${dayjs(now).format('YYYY-MM-DD HH:mm')}`;

export const resolveSleepQualityLabel = (quality?: number): string => {
  if (!Number.isFinite(quality) || !quality || quality <= 0) {
    return '未知';
  }
  const rounded = Math.max(1, Math.min(5, Math.round(quality)));
  return QUALITY_OPTIONS.find((item) => item.value === rounded)?.label || '未知';
};

export const formatChineseWeekday = (date: string): string => {
  const parsed = dayjs(date).locale('zh-cn');
  return parsed.isValid() ? parsed.format('dddd') : '';
};

export const formatExportIsoWeekBadge = (
  startDate: string,
  endDateOrOptions?: string | { endDate?: string; startOfWeek?: 0 | 1 },
): string => {
  const start = dayjs(startDate);
  if (!start.isValid()) return '周总结';
  const options = typeof endDateOrOptions === 'string'
    ? { endDate: endDateOrOptions }
    : endDateOrOptions;
  const endDate = options?.endDate;
  const end = endDate ? dayjs(endDate) : null;
  const effectiveStartOfWeek: 0 | 1 = options?.startOfWeek === 0
    ? 0
    : options?.startOfWeek === 1
      ? 1
      : (end?.isValid() && start.day() === 0 && end.diff(start, 'day') === 6 ? 0 : 1);

  const anchor = effectiveStartOfWeek === 0 && start.day() === 0
    ? start.add(4, 'day')
    : start;
  const { year, week } = resolveYearWeekNumber(anchor, effectiveStartOfWeek);
  if (!Number.isFinite(year) || !Number.isFinite(week)) {
    return '周总结';
  }
  return `${year} 年 第 ${week} 周`;
};

export const formatExportClockHHMM = (minutes: number): string => {
  const clamped = Math.max(0, Math.min(2880, Math.round(Number.isFinite(minutes) ? minutes : 0)));
  if (clamped > 1440) {
    const nextDay = clamped - 1440;
    const h = Math.floor(nextDay / 60);
    const m = nextDay % 60;
    return `次日 ${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  }
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
};

export const parseExportClockMinutes = (value?: string): number | null =>
  parseHourMinute(value ?? '', { allow24: true })?.totalMinutes ?? null;

export const buildHourlyFocusBuckets = (logs: FocusLog[]): Array<{ hour: number; value: number }> => {
  const buckets = Array.from({ length: 24 }, (_, hour) => ({ hour, value: 0 }));

  logs.forEach((log) => {
    const duration = Number(log.duration);
    if (!Number.isFinite(duration) || duration <= 0) return;
    const start = parseExportClockMinutes(log.startTime);
    if (start === null) return;
    const parsedEnd = parseExportClockMinutes(log.endTime);
    let end = parsedEnd === null ? start + duration : parsedEnd;
    if (end < start) {
      end += 24 * 60;
    } else if (end === start) {
      end = start + duration;
    }
    const span = Math.min(end - start, 24 * 60);
    if (span <= 0) return;
    end = start + span;
    const scale = span > duration ? duration / span : 1;

    for (let hour = 0; hour < 48; hour += 1) {
      const bucketStart = hour * 60;
      const bucketEnd = (hour + 1) * 60;
      const overlapStart = Math.max(start, bucketStart);
      const overlapEnd = Math.min(end, bucketEnd);
      if (overlapEnd > overlapStart) {
        const targetHour = hour % 24;
        const contribution = (overlapEnd - overlapStart) * scale;
        buckets[targetHour].value = Math.min(60, buckets[targetHour].value + contribution);
      }
    }
  });

  return buckets;
};

export const formatShortDayTick = (rawLabel: string, rawDate: string): string => {
  const trimmed = rawLabel.trim();
  if (/^星期|^周/.test(trimmed)) {
    return trimmed.replace(/^星期/, '周');
  }
  const parsed = dayjs(rawDate || trimmed);
  if (parsed.isValid()) {
    return parsed.format('MM/DD');
  }
  return trimmed;
};

export const formatMealMeta = (meal: { tags?: string[]; cost?: number }): string => {
  const parts: string[] = [];
  if (meal.tags?.includes('homemade')) parts.push('自制');
  else if (meal.tags?.includes('canteen')) parts.push('食堂');
  else if (meal.tags?.includes('takeout')) parts.push('外卖');
  else if (meal.tags?.includes('restaurant')) parts.push('外食');

  if (typeof meal.cost === 'number' && Number.isFinite(meal.cost) && meal.cost > 0) {
    const costText = Number.isInteger(meal.cost) ? `${meal.cost}` : meal.cost.toFixed(1).replace(/\.0$/, '');
    parts.push(`¥${costText}`);
  }
  return parts.join(' · ');
};
