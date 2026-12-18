import dayjs from 'dayjs';

const MIN_DAY_START_HOUR = 0;
const MAX_DAY_START_HOUR = 12;

export function normalizeDayStartHour(hour?: number): number {
  if (typeof hour !== 'number' || !Number.isFinite(hour)) {
    return MIN_DAY_START_HOUR;
  }

  const clamped = Math.min(MAX_DAY_START_HOUR, Math.max(MIN_DAY_START_HOUR, Math.floor(hour)));
  return clamped === 0 ? 0 : clamped;
}

export function resolveLogicalDate(
  now?: dayjs.ConfigType,
  dayStartHour?: number,
): dayjs.Dayjs {
  const normalizedHour = normalizeDayStartHour(dayStartHour);
  const parsed = now === undefined ? dayjs() : dayjs(now);
  const resolved = parsed.isValid() ? parsed : dayjs();

  return (resolved.hour() < normalizedHour ? resolved.subtract(1, 'day') : resolved).startOf('day');
}

export function formatLogicalDate(
  now?: dayjs.ConfigType,
  dayStartHour?: number,
): string {
  return resolveLogicalDate(now, dayStartHour).format('YYYY-MM-DD');
}

export function isLogicalToday(
  dateStr: string,
  dayStartHour?: number,
  now?: dayjs.ConfigType,
): boolean {
  if (typeof dateStr !== 'string') {
    return false;
  }

  return dateStr === formatLogicalDate(now, dayStartHour);
}
