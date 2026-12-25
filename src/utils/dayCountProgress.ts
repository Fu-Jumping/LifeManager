import dayjs from 'dayjs';
import { diffCalendarDaysUtc, isValidCalendarDate } from './logicalDate';

const PURE_YMD_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function toCalendarYmd(value?: string): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (PURE_YMD_PATTERN.test(trimmed)) {
    return isValidCalendarDate(trimmed) ? trimmed : null;
  }
  const parsed = dayjs(trimmed);
  return parsed.isValid() ? parsed.format('YYYY-MM-DD') : null;
}

export function maxDaysInclusive(startDate?: string, date?: string): number {
  if (!startDate || !date) return Infinity;
  const startYmd = toCalendarYmd(startDate);
  const targetYmd = toCalendarYmd(date);
  if (!startYmd || !targetYmd) return Infinity;
  const diff = diffCalendarDaysUtc(startYmd, targetYmd);
  if (diff === null) return Infinity;
  if (diff < 0) return 0;
  return diff + 1;
}

export function clampDaysCount(count: number, startDate?: string, date?: string): number {
  const max = maxDaysInclusive(startDate, date);
  if (max === Infinity) return count;
  return Math.min(count, max);
}

