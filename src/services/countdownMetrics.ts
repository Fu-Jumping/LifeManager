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
}

export interface CountdownProgressOptions {
  now?: Dayjs | string | Date;
}

const resolveDayjs = (value: Dayjs | string | Date | undefined): Dayjs => (
  dayjs(value ?? undefined)
);

const splitDuration = (durationMs: number) => {
  const totalSeconds = Math.max(0, Math.floor(durationMs / 1000));
  const days = Math.floor(totalSeconds / 86_400);
  const hours = Math.floor((totalSeconds % 86_400) / 3_600);
  const minutes = Math.floor((totalSeconds % 3_600) / 60);
  const seconds = totalSeconds % 60;

  return { days, hours, minutes, seconds };
};

/**
 * Resolves the display duration while preserving the existing all-day rules:
 * future distance uses the target day's 00:00, while elapsed time uses 24:00.
 */
export const getCountdownMetrics = (
  targetDate: string | Dayjs | Date,
  nowValue?: Dayjs | string | Date,
): CountdownMetrics => {
  const now = resolveDayjs(nowValue);
  const target = resolveDayjs(targetDate);
  const isAllDay = target.hour() === 0
    && target.minute() === 0
    && target.second() === 0;
  const isToday = target.isSame(now, 'day');

  let isPast = target.diff(now) <= 0;
  let diffMs = target.diff(now);

  if (isAllDay) {
    if (isToday) {
      isPast = false;
    } else if (now.isAfter(target, 'day')) {
      isPast = true;
    }

    if (isPast) {
      diffMs = now.diff(target.endOf('day'));
    }
  }

  if (!isPast) {
    diffMs = Math.abs(diffMs);
  } else {
    diffMs = Math.max(0, diffMs);
  }

  return {
    ...splitDuration(diffMs),
    diffMs,
    isPast,
    isToday,
    isAllDay,
  };
};

export const calculateCountdownMetrics = getCountdownMetrics;

export const getCountdownProgress = (
  createdAt: string | Dayjs | Date,
  targetDate: string | Dayjs | Date,
  options?: CountdownProgressOptions,
): number => {
  const start = resolveDayjs(createdAt);
  const end = resolveDayjs(targetDate);
  const now = resolveDayjs(options?.now);

  if (now.isAfter(end)) return 100;

  const total = end.diff(start);
  const current = now.diff(start);
  if (total <= 0) return 100;

  return Math.min(100, Math.max(0, Math.floor((current / total) * 100)));
};

export const calculateCountdownProgress = getCountdownProgress;
