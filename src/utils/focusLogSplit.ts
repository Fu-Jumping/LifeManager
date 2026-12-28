import dayjs from 'dayjs';
import { v4 as uuidv4 } from 'uuid';
import type { FocusLog } from '../types';
import {
  formatLogicalDate,
  isValidCalendarDate,
  normalizeDayStartHour,
  parseHourMinute,
  resolveLogicalDate,
  resolveLogicalDateTime,
} from './logicalDate';

export const MAX_FOCUS_SESSION_DURATION_MINUTES = 7 * 24 * 60;
export const MAX_FOCUS_SPAN_MS = 7 * 24 * 60 * 60 * 1000;
export const MAX_FOCUS_LOG_SLICES = 64;

export type FocusSpanInput = Omit<FocusLog, 'id'>;

export interface SplitFocusSpanOptions {
  dayStartHour?: number;
  dateKind?: 'physical' | 'logical';
  startAtMs?: number;
  endAtMs?: number;
}

export function splitFocusSpanAcrossMidnight(
  input: FocusSpanInput,
  options?: SplitFocusSpanOptions,
): Omit<FocusLog, 'id'>[] {
  const dayStartHour = normalizeDayStartHour(options?.dayStartHour);
  const dateKind = options?.dateKind ?? 'physical';
  const sessionId = input.sessionId || uuidv4();
  const hasValidDuration = typeof input.duration === 'number' && Number.isFinite(input.duration);
  const totalMinutes = hasValidDuration
    ? Math.min(MAX_FOCUS_SESSION_DURATION_MINUTES, Math.max(0, input.duration))
    : 0;

  const hasMsBounds = (
    typeof options?.startAtMs === 'number'
    && Number.isFinite(options.startAtMs)
    && typeof options?.endAtMs === 'number'
    && Number.isFinite(options.endAtMs)
    && options.endAtMs >= options.startAtMs
  );

  let start: dayjs.Dayjs;
  let end: dayjs.Dayjs;

  if (hasMsBounds) {
    start = dayjs(options!.startAtMs!);
    end = dayjs(options!.endAtMs!);
  } else {
    const validDate = isValidCalendarDate(input.date);
    const parsedStart = parseHourMinute(input.startTime, { allow24: false });
    const parsedEnd = parseHourMinute(input.endTime, { allow24: true });
    if (!validDate || !parsedStart || !parsedEnd) {
      return [
        {
          ...input,
          duration: totalMinutes,
          sessionId,
        },
      ];
    }

    start = resolveLogicalDateTime(input.date, input.startTime, dayStartHour, dateKind);
    const startPhysicalDate = start.format('YYYY-MM-DD');
    end = resolveLogicalDateTime(startPhysicalDate, input.endTime, dayStartHour, 'physical');
    if (end.isBefore(start)) {
      end = end.add(1, 'day');
    }
  }

  if (!start.isValid() || !end.isValid()) {
    return [
      {
        ...input,
        duration: totalMinutes,
        sessionId,
      },
    ];
  }

  if (end.diff(start, 'millisecond') > MAX_FOCUS_SPAN_MS) {
    end = dayjs(start.valueOf() + MAX_FOCUS_SPAN_MS);
  }

  const actualMinutes = Math.max(0, end.diff(start, 'minute'));

  if (!hasValidDuration || actualMinutes === 0 || totalMinutes === 0) {
    return [
      {
        ...input,
        date: formatLogicalDate(start, dayStartHour),
        duration: totalMinutes,
        sessionId,
      },
    ];
  }

  const slices: Array<{ start: dayjs.Dayjs; end: dayjs.Dayjs; spanMs: number }> = [];
  let cursor = start;
  while (cursor.isBefore(end) && slices.length < MAX_FOCUS_LOG_SLICES) {
    const logicalDay = resolveLogicalDate(cursor, dayStartHour);
    const nextBoundary = logicalDay
      .add(1, 'day')
      .hour(dayStartHour)
      .minute(0)
      .second(0)
      .millisecond(0);
    const sliceEnd = end.isBefore(nextBoundary) ? end : nextBoundary;
    if (!sliceEnd.isAfter(cursor)) {
      break;
    }
    slices.push({
      start: cursor,
      end: sliceEnd,
      spanMs: Math.max(0, sliceEnd.valueOf() - cursor.valueOf()),
    });
    cursor = sliceEnd;
  }

  const totalSpanMs = slices.reduce((sum, slice) => sum + slice.spanMs, 0);
  if (slices.length === 0 || totalSpanMs <= 0) {
    return [
      {
        ...input,
        date: formatLogicalDate(start, dayStartHour),
        duration: totalMinutes,
        sessionId,
      },
    ];
  }

  const targetMinutes = Math.max(1, Math.round(totalMinutes));
  const sliceDurations = new Array<number>(slices.length).fill(0);
  const remainders = slices.map((slice, index) => {
    const exact = (slice.spanMs / totalSpanMs) * targetMinutes;
    const floored = Math.floor(exact);
    sliceDurations[index] = floored;
    return { index, remainder: exact - floored };
  });

  let deficit = targetMinutes - sliceDurations.reduce((sum, value) => sum + value, 0);
  remainders.sort((a, b) => (b.remainder - a.remainder) || (a.index - b.index));
  for (let i = 0; i < remainders.length && deficit > 0; i += 1) {
    sliceDurations[remainders[i]!.index] += 1;
    deficit -= 1;
  }

  const allocated = slices.map((slice, index) => ({
    ...input,
    sessionId,
    date: formatLogicalDate(slice.start, dayStartHour),
    startTime: slice.start.format('HH:mm'),
    endTime: slice.end.format('HH:mm'),
    duration: sliceDurations[index] ?? 0,
  }));

  return allocated.filter((slice) => slice.duration > 0);
}
