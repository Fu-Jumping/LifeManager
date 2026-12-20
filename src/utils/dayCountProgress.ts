import dayjs from 'dayjs';

export function maxDaysInclusive(startDate?: string, date?: string): number {
  if (!startDate || !date) return Infinity;
  const s = dayjs(startDate).startOf('day');
  const d = dayjs(date).startOf('day');
  if (!s.isValid() || !d.isValid()) return Infinity;
  if (d.isBefore(s, 'day')) return 0;
  return d.diff(s, 'day') + 1;
}

export function clampDaysCount(count: number, startDate?: string, date?: string): number {
  const max = maxDaysInclusive(startDate, date);
  if (max === Infinity) return count;
  return Math.min(count, max);
}

