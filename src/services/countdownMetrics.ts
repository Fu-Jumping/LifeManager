import dayjs, { type Dayjs } from 'dayjs';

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
}

export interface CountdownProgressSummary {
  progress: number;
  elapsedDays: number;
  totalDays: number;
  metrics: CountdownMetrics;
}

const resolveDayjs = (value: Dayjs | string | Date | undefined): Dayjs => (
  value === undefined ? dayjs() : dayjs(value)
);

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

/**
 * Resolves the display duration:
 * all-day countdowns use calendar startOf('day') differences,
 * while timed countdowns use exact timestamps and expose hours/minutes when under 24h.
 */
export const getCountdownMetrics = (
  targetDate: string | Dayjs | Date,
  nowValue?: Dayjs | string | Date,
): CountdownMetrics => {
  const parsedNow = resolveDayjs(nowValue);
  const now = parsedNow.isValid() ? parsedNow : dayjs();
  const target = resolveDayjs(targetDate);

  if (!target.isValid()) {
    return INVALID_COUNTDOWN_METRICS;
  }

  const isAllDay = target.hour() === 0
    && target.minute() === 0
    && target.second() === 0
    && target.millisecond() === 0;
  const isToday = target.isSame(now, 'day');

  if (isAllDay) {
    const targetDay = target.startOf('day');
    const nowDay = now.startOf('day');
    const calendarDayDiff = targetDay.diff(nowDay, 'day');

    if (calendarDayDiff === 0) {
      const diffMs = Math.max(0, now.diff(targetDay));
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
      const diffMs = Math.max(0, targetDay.diff(nowDay));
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

    const diffMs = Math.max(0, now.diff(targetDay));
    const timeOfDay = splitDuration(Math.max(0, now.diff(nowDay)));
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
): CountdownProgressSummary => {
  const parsedNow = resolveDayjs(options?.now);
  const now = parsedNow.isValid() ? parsedNow : dayjs();
  const metrics = getCountdownMetrics(targetDate, now);

  if (!metrics.isValid) {
    return {
      progress: 0,
      elapsedDays: 0,
      totalDays: 0,
      metrics,
    };
  }

  const parsedStart = resolveDayjs(createdAt);
  const start = parsedStart.isValid() ? parsedStart : now;
  const end = resolveDayjs(targetDate);

  const totalDays = Math.max(1, end.startOf('day').diff(start.startOf('day'), 'day'));
  const elapsedDays = metrics.isPast
    ? totalDays
    : Math.min(totalDays, Math.max(0, now.startOf('day').diff(start.startOf('day'), 'day')));

  let progress: number;
  if (metrics.isPast || now.isAfter(end)) {
    progress = 100;
  } else {
    const total = end.diff(start);
    const current = now.diff(start);
    progress = total <= 0
      ? 100
      : Math.min(100, Math.max(0, Math.floor((current / total) * 100)));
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
