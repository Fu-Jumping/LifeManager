import dayjs, { type Dayjs } from 'dayjs';
import {
  buildLocalDate,
  diffCalendarDaysUtc,
  isValidCalendarDate,
  normalizeDayStartHour,
  resolveLogicalDate,
} from '../utils/logicalDate';

export interface CountdownMetrics {
  days: number;
  hours: number;
  minutes: number;
  seconds: number;
  diffMs: number;
  isPast: boolean;
  isToday: boolean;
  isAllDay: boolean;
  isValid: boolean;
  isWithin24Hours: boolean;
}

export interface CountdownProgressOptions {
  now?: Dayjs | string | Date;
  isAllDay?: boolean;
  dayStartHour?: number;
  repeatYearly?: boolean;
}

export interface CountdownOccurrenceOptions {
  now?: Dayjs | string | Date;
  isAllDay?: boolean;
  dayStartHour?: number;
  repeatYearly?: boolean;
}

export interface CountdownProgressSummary {
  progress: number;
  elapsedDays: number;
  totalDays: number;
  metrics: CountdownMetrics;
}

const MIN_CALENDAR_YEAR = 1;
const MAX_CALENDAR_YEAR = 9999;
const PURE_DATE_PATTERN = /^(\d{4}-\d{2}-\d{2})$/;
const UTC_MIDNIGHT_ISO_PATTERN = /^(\d{4}-\d{2}-\d{2})T00:00:00(?:\.000)?Z$/;
const ISO_DATE_PREFIX_PATTERN = /^(\d{4,}-\d{2}-\d{2})(?:[T\s]|$)/;
const LOCAL_DATETIME_PATTERN = /^(\d{4})-(\d{2})-(\d{2})\s+(\d{1,2}):(\d{2})(?::(\d{2}))?$/;

const parseLocalDateOnly = (ymd: string): Dayjs => {
  if (!isValidCalendarDate(ymd)) {
    return dayjs(NaN);
  }
  const [year, month, day] = ymd.split('-').map(Number);
  return dayjs(buildLocalDate(year, month - 1, day));
};

export const parseCountdownTarget = (
  value: Dayjs | string | Date | undefined,
  explicitIsAllDay?: boolean,
): Dayjs => {
  if (value === undefined) {
    return dayjs();
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) {
      return dayjs(NaN);
    }
    if (PURE_DATE_PATTERN.test(trimmed)) {
      return parseLocalDateOnly(trimmed);
    }
    if (explicitIsAllDay !== false) {
      const utcMidnightMatch = UTC_MIDNIGHT_ISO_PATTERN.exec(trimmed);
      if (utcMidnightMatch) {
        return parseLocalDateOnly(utcMidnightMatch[1]);
      }
    }
    const prefixMatch = ISO_DATE_PREFIX_PATTERN.exec(trimmed);
    if (prefixMatch && !isValidCalendarDate(prefixMatch[1]!)) {
      return dayjs(NaN);
    }
    const localDateTimeMatch = LOCAL_DATETIME_PATTERN.exec(trimmed);
    if (localDateTimeMatch) {
      const year = Number(localDateTimeMatch[1]);
      const month = Number(localDateTimeMatch[2]);
      const day = Number(localDateTimeMatch[3]);
      const hour = Number(localDateTimeMatch[4]);
      const minute = Number(localDateTimeMatch[5]);
      const second = localDateTimeMatch[6] !== undefined ? Number(localDateTimeMatch[6]) : 0;
      if (hour < 0 || hour > 23 || minute < 0 || minute > 59 || second < 0 || second > 59) {
        return dayjs(NaN);
      }
      return dayjs(buildLocalDate(year, month - 1, day, hour, minute, second));
    }
    const parsed = dayjs(trimmed);
    if (!parsed.isValid() || parsed.year() < MIN_CALENDAR_YEAR || parsed.year() > MAX_CALENDAR_YEAR) {
      return dayjs(NaN);
    }
    return parsed;
  }
  const parsed = dayjs(value);
  if (!parsed.isValid() || parsed.year() < MIN_CALENDAR_YEAR || parsed.year() > MAX_CALENDAR_YEAR) {
    return dayjs(NaN);
  }
  return parsed;
};

const resolveDayjs = parseCountdownTarget;

const resolveNowDayjs = (nowValue?: Dayjs | string | Date): Dayjs => {
  const nowIsAllDay = typeof nowValue === 'string' && PURE_DATE_PATTERN.test(nowValue.trim());
  const parsedNow = parseCountdownTarget(nowValue, nowIsAllDay);
  return parsedNow.isValid() ? parsedNow : dayjs();
};

const MS_PER_DAY = 86_400_000;

const buildYearlyCandidate = (
  year: number,
  monthZeroBased: number,
  dayOfMonth: number,
  hour = 0,
  minute = 0,
  second = 0,
  millisecond = 0,
): Dayjs => {
  if (!Number.isInteger(year) || year < MIN_CALENDAR_YEAR || year > MAX_CALENDAR_YEAR) {
    return dayjs(NaN);
  }
  const monthEnd = new Date(0);
  monthEnd.setFullYear(year, monthZeroBased + 1, 0);
  const daysInTargetMonth = monthEnd.getDate();
  const clampedDay = Math.min(dayOfMonth, daysInTargetMonth);
  return dayjs(buildLocalDate(year, monthZeroBased, clampedDay, hour, minute, second, millisecond));
};

export const normalizeAllDayTargetDate = (value: Dayjs | string | Date): string => {
  const parsed = parseCountdownTarget(value);
  return parsed.isValid() ? parsed.format('YYYY-MM-DD') : '';
};

export const isCountdownAllDay = (
  targetDate: string | Dayjs | Date,
  explicitIsAllDay?: boolean,
): boolean => {
  if (typeof explicitIsAllDay === 'boolean') {
    return explicitIsAllDay;
  }

  if (typeof targetDate === 'string') {
    const trimmed = targetDate.trim();
    if (PURE_DATE_PATTERN.test(trimmed) || UTC_MIDNIGHT_ISO_PATTERN.test(trimmed)) {
      return true;
    }
  }

  const target = resolveDayjs(targetDate);
  if (!target.isValid()) {
    return false;
  }

  return target.hour() === 0
    && target.minute() === 0
    && target.second() === 0
    && target.millisecond() === 0;
};

const splitDuration = (durationMs: number) => {
  const totalSeconds = Math.max(0, Math.floor(durationMs / 1000));
  const days = Math.floor(totalSeconds / 86_400);
  const hours = Math.floor((totalSeconds % 86_400) / 3_600);
  const minutes = Math.floor((totalSeconds % 3_600) / 60);
  const seconds = totalSeconds % 60;

  return { days, hours, minutes, seconds };
};

const INVALID_COUNTDOWN_METRICS: CountdownMetrics = {
  days: 0,
  hours: 0,
  minutes: 0,
  seconds: 0,
  diffMs: 0,
  isPast: false,
  isToday: false,
  isAllDay: false,
  isValid: false,
  isWithin24Hours: false,
};

export const resolveCountdownNextTarget = (
  targetDate: string | Dayjs | Date,
  options?: CountdownOccurrenceOptions,
): Dayjs => {
  const baseTarget = resolveDayjs(targetDate, options?.isAllDay);
  if (!baseTarget.isValid() || !options?.repeatYearly) {
    return baseTarget;
  }

  const now = resolveNowDayjs(options.now);
  const isAllDay = isCountdownAllDay(targetDate, options.isAllDay);
  const normalizedHour = normalizeDayStartHour(options.dayStartHour);

  if (isAllDay) {
    const effectiveNowDay = resolveLogicalDate(now, normalizedHour);
    const nowYmd = effectiveNowDay.format('YYYY-MM-DD');
    const baseYmd = baseTarget.format('YYYY-MM-DD');
    const diffFromBase = diffCalendarDaysUtc(nowYmd, baseYmd);
    if (diffFromBase === null) {
      return dayjs(NaN);
    }
    if (diffFromBase >= 0) {
      return baseTarget.startOf('day');
    }

    let year = Math.max(baseTarget.year(), effectiveNowDay.year());
    if (year > MAX_CALENDAR_YEAR) {
      return dayjs(NaN);
    }
    let candidate = buildYearlyCandidate(year, baseTarget.month(), baseTarget.date());
    if (!candidate.isValid()) {
      return dayjs(NaN);
    }
    const diffCandidate = diffCalendarDaysUtc(nowYmd, candidate.format('YYYY-MM-DD'));
    if (diffCandidate === null) {
      return dayjs(NaN);
    }
    if (diffCandidate < 0) {
      year += 1;
      if (year > MAX_CALENDAR_YEAR) {
        return candidate;
      }
      candidate = buildYearlyCandidate(year, baseTarget.month(), baseTarget.date());
      if (!candidate.isValid()) {
        return dayjs(NaN);
      }
      const diffNextCandidate = diffCalendarDaysUtc(nowYmd, candidate.format('YYYY-MM-DD'));
      if (diffNextCandidate === null) {
        return dayjs(NaN);
      }
    }
    return candidate;
  }

  if (baseTarget.isAfter(now)) {
    return baseTarget;
  }

  let year = Math.max(baseTarget.year(), now.year());
  if (year > MAX_CALENDAR_YEAR) {
    return dayjs(NaN);
  }
  let candidate = buildYearlyCandidate(
    year,
    baseTarget.month(),
    baseTarget.date(),
    baseTarget.hour(),
    baseTarget.minute(),
    baseTarget.second(),
    baseTarget.millisecond(),
  );
  if (!candidate.isValid()) {
    return dayjs(NaN);
  }
  if (!candidate.isAfter(now)) {
    year += 1;
    if (year > MAX_CALENDAR_YEAR) {
      return candidate;
    }
    candidate = buildYearlyCandidate(
      year,
      baseTarget.month(),
      baseTarget.date(),
      baseTarget.hour(),
      baseTarget.minute(),
      baseTarget.second(),
      baseTarget.millisecond(),
    );
    if (!candidate.isValid()) {
      return dayjs(NaN);
    }
  }
  return candidate;
};

const resolvePreviousYearlyOccurrence = (
  baseTarget: Dayjs,
  nextTarget: Dayjs,
  isAllDay: boolean,
): Dayjs => {
  const prevYear = nextTarget.year() - 1;
  if (prevYear < MIN_CALENDAR_YEAR) {
    return dayjs(NaN);
  }
  return isAllDay
    ? buildYearlyCandidate(prevYear, baseTarget.month(), baseTarget.date())
    : buildYearlyCandidate(
      prevYear,
      baseTarget.month(),
      baseTarget.date(),
      baseTarget.hour(),
      baseTarget.minute(),
      baseTarget.second(),
      baseTarget.millisecond(),
    );
};

/**
 * Resolves the display duration:
 * all-day countdowns use UTC calendar-day differences,
 * while timed countdowns use exact timestamps and expose hours/minutes when under 24h.
 */
export const getCountdownMetrics = (
  targetDate: string | Dayjs | Date,
  nowValue?: Dayjs | string | Date,
  explicitIsAllDay?: boolean,
  dayStartHour = 0,
  repeatYearly = false,
): CountdownMetrics => {
  const now = resolveNowDayjs(nowValue);
  const rawTarget = resolveDayjs(targetDate, explicitIsAllDay);

  if (!rawTarget.isValid()) {
    return INVALID_COUNTDOWN_METRICS;
  }

  const isAllDay = isCountdownAllDay(targetDate, explicitIsAllDay);
  const normalizedHour = normalizeDayStartHour(dayStartHour);
  const target = repeatYearly
    ? resolveCountdownNextTarget(targetDate, {
      now,
      isAllDay,
      dayStartHour: normalizedHour,
      repeatYearly: true,
    })
    : rawTarget;

  if (!target.isValid()) {
    return INVALID_COUNTDOWN_METRICS;
  }

  const effectiveNowDay = resolveLogicalDate(now, normalizedHour);
  const isToday = isAllDay
    ? target.startOf('day').isSame(effectiveNowDay, 'day')
    : target.isSame(now, 'day');

  if (isAllDay) {
    const targetDay = target.startOf('day');
    const nowDay = effectiveNowDay;
    const logicalDayStart = nowDay.add(normalizedHour, 'hour');
    const calendarDayDiff = diffCalendarDaysUtc(
      nowDay.format('YYYY-MM-DD'),
      targetDay.format('YYYY-MM-DD'),
    );
    if (calendarDayDiff === null) {
      return INVALID_COUNTDOWN_METRICS;
    }

    if (calendarDayDiff === 0) {
      const diffMs = Math.max(0, now.diff(logicalDayStart));
      return {
        ...splitDuration(diffMs),
        days: 0,
        diffMs,
        isPast: false,
        isToday: true,
        isAllDay: true,
        isValid: true,
        isWithin24Hours: false,
      };
    }

    if (calendarDayDiff > 0) {
      const diffMs = calendarDayDiff * MS_PER_DAY;
      return {
        days: calendarDayDiff,
        hours: 0,
        minutes: 0,
        seconds: 0,
        diffMs,
        isPast: false,
        isToday: false,
        isAllDay: true,
        isValid: true,
        isWithin24Hours: false,
      };
    }

    const diffMs = Math.max(0, now.diff(targetDay.add(normalizedHour, 'hour')));
    const timeOfDay = splitDuration(Math.max(0, now.diff(logicalDayStart)));
    return {
      days: Math.abs(calendarDayDiff),
      hours: timeOfDay.hours,
      minutes: timeOfDay.minutes,
      seconds: timeOfDay.seconds,
      diffMs,
      isPast: true,
      isToday: false,
      isAllDay: true,
      isValid: true,
      isWithin24Hours: false,
    };
  }

  const rawDiffMs = target.diff(now);
  const isPast = rawDiffMs <= 0;
  const diffMs = Math.abs(rawDiffMs);
  const parts = splitDuration(diffMs);

  return {
    ...parts,
    diffMs,
    isPast,
    isToday,
    isAllDay: false,
    isValid: true,
    isWithin24Hours: !isPast && parts.days === 0,
  };
};

export const calculateCountdownMetrics = getCountdownMetrics;

export const getCountdownProgressSummary = (
  createdAt: string | Dayjs | Date,
  targetDate: string | Dayjs | Date,
  options?: CountdownProgressOptions,
  explicitIsAllDay?: boolean,
): CountdownProgressSummary => {
  const now = resolveNowDayjs(options?.now);
  const resolvedIsAllDay = explicitIsAllDay ?? options?.isAllDay;
  const repeatYearly = Boolean(options?.repeatYearly);
  const normalizedHour = normalizeDayStartHour(options?.dayStartHour);
  const metrics = getCountdownMetrics(targetDate, now, resolvedIsAllDay, normalizedHour, repeatYearly);

  if (!metrics.isValid) {
    return {
      progress: 0,
      elapsedDays: 0,
      totalDays: 0,
      metrics,
    };
  }

  const rawEnd = resolveDayjs(targetDate, resolvedIsAllDay);
  const end = repeatYearly
    ? resolveCountdownNextTarget(targetDate, {
      now,
      isAllDay: metrics.isAllDay,
      dayStartHour: normalizedHour,
      repeatYearly: true,
    })
    : rawEnd;
  if (!end.isValid()) {
    return {
      progress: 0,
      elapsedDays: 0,
      totalDays: 0,
      metrics: INVALID_COUNTDOWN_METRICS,
    };
  }
  const rolledYearly = repeatYearly && end.valueOf() > rawEnd.valueOf();

  const parsedStart = parseCountdownTarget(createdAt, false);
  const start = rolledYearly
    ? resolvePreviousYearlyOccurrence(rawEnd, end, metrics.isAllDay)
    : (parsedStart.isValid() ? parsedStart : now);
  const startIsAllDay = rolledYearly
    ? metrics.isAllDay
    : (typeof createdAt === 'string' && PURE_DATE_PATTERN.test(createdAt.trim()));

  const effectiveStartDay = metrics.isAllDay
    ? (startIsAllDay ? start.startOf('day') : resolveLogicalDate(start, normalizedHour))
    : start.startOf('day');
  const effectiveEndDay = end.startOf('day');
  const effectiveNowDay = metrics.isAllDay
    ? resolveLogicalDate(now, normalizedHour)
    : now.startOf('day');

  const totalSpan = diffCalendarDaysUtc(
    effectiveStartDay.format('YYYY-MM-DD'),
    effectiveEndDay.format('YYYY-MM-DD'),
  ) ?? 0;
  const totalDays = Math.max(1, totalSpan);
  const elapsedSpan = diffCalendarDaysUtc(
    effectiveStartDay.format('YYYY-MM-DD'),
    effectiveNowDay.format('YYYY-MM-DD'),
  ) ?? 0;
  const elapsedDays = metrics.isPast
    ? totalDays
    : Math.min(totalDays, Math.max(0, elapsedSpan));

  const effectiveStart = metrics.isAllDay
    ? (startIsAllDay ? start.startOf('day') : start.subtract(normalizedHour, 'hour'))
    : start;
  const effectiveEnd = metrics.isAllDay ? effectiveEndDay : end;
  const effectiveNow = metrics.isAllDay ? now.subtract(normalizedHour, 'hour') : now;

  let progress: number;
  if (metrics.isPast || effectiveNow.isAfter(effectiveEnd)) {
    progress = 100;
  } else {
    const total = effectiveEnd.diff(effectiveStart);
    const current = effectiveNow.diff(effectiveStart);
    if (total <= 0) {
      progress = 0;
    } else {
      const rawProgress = Math.min(100, Math.max(0, Math.floor((current / total) * 100)));
      progress = metrics.isAllDay && !metrics.isToday && rawProgress >= 100 ? 99 : rawProgress;
    }
  }

  return {
    progress,
    elapsedDays,
    totalDays,
    metrics,
  };
};

export const getCountdownProgress = (
  createdAt: string | Dayjs | Date,
  targetDate: string | Dayjs | Date,
  options?: CountdownProgressOptions,
): number => getCountdownProgressSummary(createdAt, targetDate, options).progress;

export const calculateCountdownProgress = getCountdownProgress;
