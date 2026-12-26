import { diffCalendarDaysUtc, parseStrictDateInput } from './logicalDate';

function toCalendarYmd(value?: string): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const parsed = parseStrictDateInput(trimmed);
  return parsed ? parsed.format('YYYY-MM-DD') : null;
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
  const safeCount = Number.isFinite(count) ? Math.max(0, count) : 0;
  const max = maxDaysInclusive(startDate, date);
  if (max === Infinity) return safeCount;
  return Math.min(safeCount, max);
}

