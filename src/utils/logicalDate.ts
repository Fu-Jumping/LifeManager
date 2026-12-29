import dayjs from 'dayjs';

const MIN_DAY_START_HOUR = 0;
const MAX_DAY_START_HOUR = 12;
const MINUTES_PER_DAY = 1440;
const HALF_DAY_MINUTES = 720;
const CALENDAR_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const HOUR_MINUTE_PATTERN = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/;
const MIN_CALENDAR_YEAR = 1;
const MAX_CALENDAR_YEAR = 9999;

export function buildLocalDate(
  year: number,
  monthZeroBased: number,
  day: number,
  hour = 0,
  minute = 0,
  second = 0,
  ms = 0,
): Date {
  const date = new Date(0);
  date.setFullYear(year, monthZeroBased, day);
  date.setHours(hour, minute, second, ms);
  return date;
}

function toUtcDayMs(year: number, monthZeroBased: number, day: number): number {
  const utcDate = new Date(0);
  utcDate.setUTCFullYear(year, monthZeroBased, day);
  return utcDate.getTime();
}

export interface ParsedHourMinute {
  hour: number;
  minute: number;
  totalMinutes: number;
}

export interface ParsedCalendarDateParts {
  year: number;
  month: number;
  day: number;
}

const MS_PER_DAY = 86_400_000;

export function normalizeDayStartHour(hour?: number): number {
  if (typeof hour !== 'number' || !Number.isFinite(hour)) {
    return MIN_DAY_START_HOUR;
  }

  const clamped = Math.min(MAX_DAY_START_HOUR, Math.max(MIN_DAY_START_HOUR, Math.floor(hour)));
  return clamped === 0 ? 0 : clamped;
}

export function parsePureCalendarDateParts(ymd: string): ParsedCalendarDateParts | null {
  if (typeof ymd !== 'string') {
    return null;
  }

  const match = CALENDAR_DATE_PATTERN.exec(ymd);
  if (!match) {
    return null;
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (
    year < MIN_CALENDAR_YEAR
    || year > MAX_CALENDAR_YEAR
    || month < 1
    || month > 12
    || day < 1
    || day > 31
  ) {
    return null;
  }

  const utcDate = new Date(0);
  utcDate.setUTCFullYear(year, month - 1, day);
  if (
    utcDate.getUTCFullYear() !== year
    || utcDate.getUTCMonth() !== month - 1
    || utcDate.getUTCDate() !== day
  ) {
    return null;
  }

  return { year, month, day };
}

export function isValidCalendarDate(ymd: string): boolean {
  return parsePureCalendarDateParts(ymd) !== null;
}

export function diffCalendarDaysUtc(fromYmd: string, toYmd: string): number | null {
  const from = parsePureCalendarDateParts(fromYmd);
  const to = parsePureCalendarDateParts(toYmd);
  if (!from || !to) {
    return null;
  }

  return (
    (toUtcDayMs(to.year, to.month - 1, to.day) - toUtcDayMs(from.year, from.month - 1, from.day))
    / MS_PER_DAY
  );
}

export function parseHourMinute(
  timeStr: string,
  opts?: { allow24?: boolean },
): ParsedHourMinute | null {
  if (typeof timeStr !== 'string') {
    return null;
  }

  const trimmed = timeStr.trim();
  const match = HOUR_MINUTE_PATTERN.exec(trimmed);
  if (!match) {
    return null;
  }

  const hour = Number(match[1]);
  const minute = Number(match[2]);
  const second = match[3] !== undefined ? Number(match[3]) : 0;

  if (!Number.isInteger(hour) || !Number.isInteger(minute) || !Number.isInteger(second)) {
    return null;
  }

  if (hour === 24) {
    if (opts?.allow24 && minute === 0 && second === 0) {
      return { hour: 24, minute: 0, totalMinutes: MINUTES_PER_DAY };
    }
    return null;
  }

  if (hour < 0 || hour > 23 || minute < 0 || minute > 59 || second < 0 || second > 59) {
    return null;
  }

  return {
    hour,
    minute,
    totalMinutes: hour * 60 + minute,
  };
}

export function parseStrictDateInput(input: dayjs.ConfigType): dayjs.Dayjs | null {
  if (input === null || input === undefined || input === '') {
    return null;
  }

  if (typeof input === 'string') {
    const trimmed = input.trim();
    if (!trimmed) {
      return null;
    }

    const prefixMatch = /^(\d{4,})[-/](\d{1,2})[-/](\d{1,2})(?:[T\s].*)?$/.exec(trimmed);
    if (prefixMatch) {
      const year = Number(prefixMatch[1]);
      const month = Number(prefixMatch[2]);
      const day = Number(prefixMatch[3]);
      if (
        year < MIN_CALENDAR_YEAR
        || year > MAX_CALENDAR_YEAR
        || month < 1
        || month > 12
        || day < 1
        || day > 31
      ) {
        return null;
      }
      const utcDate = new Date(0);
      utcDate.setUTCFullYear(year, month - 1, day);
      if (
        utcDate.getUTCFullYear() !== year
        || utcDate.getUTCMonth() !== month - 1
        || utcDate.getUTCDate() !== day
      ) {
        return null;
      }

      if (/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/.test(trimmed)) {
        return dayjs(buildLocalDate(year, month - 1, day));
      }

      const dateTimeMatch = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})[T\s](\d{1,2}):(\d{2})(?::(\d{2})(?:\.(\d+))?)?(?:([Zz])|([+-])(\d{2})(?::?(\d{2}))?)?$/.exec(trimmed);
      if (dateTimeMatch) {
        const hour = Number(dateTimeMatch[4]);
        const minute = Number(dateTimeMatch[5]);
        const second = dateTimeMatch[6] !== undefined ? Number(dateTimeMatch[6]) : 0;
        if (hour < 0 || hour > 23 || minute < 0 || minute > 59 || second < 0 || second > 59) {
          return null;
        }
        const hasTzOffset = dateTimeMatch[9] !== undefined;
        if (hasTzOffset) {
          const offsetHour = Number(dateTimeMatch[10]);
          const offsetMinute = dateTimeMatch[11] !== undefined ? Number(dateTimeMatch[11]) : 0;
          if (offsetHour > 23 || offsetMinute > 59) {
            return null;
          }
        }
        const hasTimeZone = dateTimeMatch[8] !== undefined || hasTzOffset;
        if (!hasTimeZone) {
          const rawFraction = dateTimeMatch[7] ?? '';
          const ms = rawFraction
            ? Number(rawFraction.slice(0, 3).padEnd(3, '0'))
            : 0;
          return dayjs(buildLocalDate(year, month - 1, day, hour, minute, second, ms));
        }
      } else if (/[T\s]/.test(trimmed)) {
        return null;
      }
    }

    const parsed = dayjs(trimmed);
    if (!parsed.isValid() || parsed.year() < MIN_CALENDAR_YEAR || parsed.year() > MAX_CALENDAR_YEAR) {
      return null;
    }
    return parsed;
  }

  if (typeof input === 'number' && !Number.isFinite(input)) {
    return null;
  }

  const parsed = dayjs(input);
  if (!parsed.isValid() || parsed.year() < MIN_CALENDAR_YEAR || parsed.year() > MAX_CALENDAR_YEAR) {
    return null;
  }
  return parsed;
}

export function resolveLogicalDate(
  now?: dayjs.ConfigType,
  dayStartHour?: number,
): dayjs.Dayjs {
  const normalizedHour = normalizeDayStartHour(dayStartHour);
  if (now === undefined) {
    const resolved = dayjs();
    return (resolved.hour() < normalizedHour ? resolved.subtract(1, 'day') : resolved).startOf('day');
  }
  const parsed = parseStrictDateInput(now);
  if (!parsed) {
    return dayjs(Number.NaN);
  }

  return (parsed.hour() < normalizedHour ? parsed.subtract(1, 'day') : parsed).startOf('day');
}

export function formatLogicalDate(
  now?: dayjs.ConfigType,
  dayStartHour?: number,
): string {
  const resolved = resolveLogicalDate(now, dayStartHour);
  return resolved.isValid() ? resolved.format('YYYY-MM-DD') : '';
}

export function formatLocalDateFromIso(
  input?: string | Date | dayjs.Dayjs | null,
  dayStartHour?: number,
): string {
  if (input === undefined || input === null || input === '') {
    return '';
  }

  if (typeof input === 'string') {
    const trimmed = input.trim();
    if (!trimmed) {
      return '';
    }
    if (CALENDAR_DATE_PATTERN.test(trimmed)) {
      return isValidCalendarDate(trimmed) ? trimmed : '';
    }
  }

  const parsed = parseStrictDateInput(input);
  if (!parsed) {
    return '';
  }
  return formatLogicalDate(parsed, dayStartHour);
}

export function formatLocalClockTime(
  input?: string | Date | dayjs.Dayjs | null,
): string {
  const parsed = parseStrictDateInput(input);
  if (!parsed) {
    return '';
  }
  return `${String(parsed.hour()).padStart(2, '0')}:${String(parsed.minute()).padStart(2, '0')}`;
}

export function resolveLogicalDateTime(
  dateStr: string,
  timeStr: string,
  dayStartHour?: number,
  dateKind: 'physical' | 'logical' = 'physical',
  options?: { rejectDstGap?: boolean },
): dayjs.Dayjs {
  if (!isValidCalendarDate(dateStr)) {
    return dayjs(NaN);
  }

  const parsedTime = parseHourMinute(timeStr, { allow24: true });
  if (!parsedTime) {
    return dayjs(NaN);
  }

  const [year, month, day] = dateStr.split('-').map(Number);
  const normalizedHour = normalizeDayStartHour(dayStartHour);
  let dateObj = dayjs(buildLocalDate(year, month - 1, day));

  if (dateKind === 'logical' && parsedTime.totalMinutes < normalizedHour * 60) {
    dateObj = dateObj.add(1, 'day');
  }

  if (parsedTime.hour === 24) {
    const resolved24 = dateObj.add(1, 'day').hour(0).minute(0).second(0).millisecond(0);
    if (options?.rejectDstGap && (resolved24.hour() !== 0 || resolved24.minute() !== 0)) {
      return dayjs(NaN);
    }
    return resolved24;
  }

  const resolved = dateObj.hour(parsedTime.hour).minute(parsedTime.minute).second(0).millisecond(0);
  if (
    options?.rejectDstGap
    && (resolved.hour() !== parsedTime.hour || resolved.minute() !== parsedTime.minute)
  ) {
    return dayjs(NaN);
  }
  return resolved;
}

export function toLogicalDayMinutes(timeStr: string, dayStartHour?: number): number {
  const parsed = parseHourMinute(timeStr, { allow24: true });
  if (!parsed) {
    return Number.POSITIVE_INFINITY;
  }

  const normalizedHour = normalizeDayStartHour(dayStartHour);
  return parsed.totalMinutes < normalizedHour * 60
    ? parsed.totalMinutes + MINUTES_PER_DAY
    : parsed.totalMinutes;
}

export function computeCircularMeanMinutes(values: number[]): number | null {
  const valid = values.filter((value) => Number.isFinite(value));
  if (valid.length === 0) {
    return null;
  }

  let sinSum = 0;
  let cosSum = 0;
  for (const value of valid) {
    const wrapped = ((value % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY;
    const theta = (wrapped / MINUTES_PER_DAY) * 2 * Math.PI;
    sinSum += Math.sin(theta);
    cosSum += Math.cos(theta);
  }

  if (Math.hypot(sinSum, cosSum) < 1e-12) {
    return null;
  }

  let angle = Math.atan2(sinSum, cosSum);
  if (angle < 0) {
    angle += 2 * Math.PI;
  }

  const minutes = (angle / (2 * Math.PI)) * MINUTES_PER_DAY;
  return minutes >= MINUTES_PER_DAY ? minutes % MINUTES_PER_DAY : minutes;
}

export function computeCircularStdDevMinutes(values: number[]): number | null {
  const valid = values.filter((value) => Number.isFinite(value));
  if (valid.length < 2) {
    return null;
  }

  const mean = computeCircularMeanMinutes(valid);
  if (mean === null) {
    return null;
  }

  let squaredErrorSum = 0;
  for (const value of valid) {
    const wrapped = ((value % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY;
    const delta = (((wrapped - mean + HALF_DAY_MINUTES) % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY - HALF_DAY_MINUTES;
    squaredErrorSum += delta * delta;
  }

  return Math.sqrt(squaredErrorSum / valid.length);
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

/**
 * 纯 UTC 日历算术计算年度周次（零夏令时误差，无需 dayjs isoWeek 插件）：
 * - startOfWeek === 1：标准 ISO-8601 周（包含周四的年份为周所属年份；1 月 4 日所在周一为第 1 周）；
 * - startOfWeek === 0：包含 1 月 1 日的周日~周六为第 1 周（与首页 homeModel.ts 口径严格对齐）。
 */
export function resolveYearWeekNumber(
  input: dayjs.ConfigType,
  startOfWeek: 0 | 1,
): { year: number; week: number } {
  const parsed = parseStrictDateInput(input);
  if (!parsed) {
    return { year: Number.NaN, week: Number.NaN };
  }

  const year = parsed.year();
  const monthZeroBased = parsed.month();
  const day = parsed.date();
  const currentUtcMs = toUtcDayMs(year, monthZeroBased, day);

  if (startOfWeek === 1) {
    const isoDay = new Date(currentUtcMs).getUTCDay() || 7;
    const thursdayMs = currentUtcMs + (4 - isoDay) * MS_PER_DAY;
    const weekYear = new Date(thursdayMs).getUTCFullYear();
    const jan4Ms = toUtcDayMs(weekYear, 0, 4);
    const jan4IsoDay = new Date(jan4Ms).getUTCDay() || 7;
    const week1MondayMs = jan4Ms - (jan4IsoDay - 1) * MS_PER_DAY;
    const week = Math.floor((thursdayMs - week1MondayMs) / (7 * MS_PER_DAY)) + 1;
    return { year: weekYear, week };
  }

  const jan1Ms = toUtcDayMs(year, 0, 1);
  const jan1Dow = new Date(jan1Ms).getUTCDay();
  const firstWeekStartMs = jan1Ms - jan1Dow * MS_PER_DAY;
  const currentDow = new Date(currentUtcMs).getUTCDay();
  const currentWeekStartMs = currentUtcMs - currentDow * MS_PER_DAY;
  const week = Math.floor((currentWeekStartMs - firstWeekStartMs) / (7 * MS_PER_DAY)) + 1;
  return { year, week };
}
