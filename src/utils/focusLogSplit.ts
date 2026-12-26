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

  const slices: Array<{ start: dayjs.Dayjs; end: dayjs.Dayjs; actualMinutes: number }> = [];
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
      actualMinutes: Math.max(0, sliceEnd.diff(cursor, 'minute')),
    });
    cursor = sliceEnd;
  }

  if (slices.length === 0) {
    return [
      {
        ...input,
        date: formatLogicalDate(start, dayStartHour),
        duration: totalMinutes,
        sessionId,
      },
    ];
  }

  let assigned = 0;
  const allocated = slices.map((slice, index) => {
    const duration =
      index === slices.length - 1
        ? totalMinutes - assigned
        : Math.round((slice.actualMinutes / actualMinutes) * totalMinutes);
    assigned += duration;

    return {
      ...input,
      sessionId,
      date: formatLogicalDate(slice.start, dayStartHour),
      startTime: slice.start.format('HH:mm'),
      endTime: slice.end.format('HH:mm'),
      duration,
    };
  });

  const nonZeroSlices = allocated.filter((slice) => slice.duration > 0);
  if (nonZeroSlices.length === 0) {
    const fallbackSlice = allocated[0];
    return [
      {
        ...fallbackSlice,
        duration: totalMinutes,
      },
    ];
  }

  const sumDuration = nonZeroSlices.reduce((sum, slice) => sum + slice.duration, 0);
  const diff = totalMinutes - sumDuration;
  if (diff !== 0) {
    let targetIndex = 0;
    for (let index = 1; index < nonZeroSlices.length; index += 1) {
      if (nonZeroSlices[index].duration > nonZeroSlices[targetIndex].duration) {
        targetIndex = index;
      }
    }
    nonZeroSlices[targetIndex] = {
      ...nonZeroSlices[targetIndex],
      duration: Math.max(1, nonZeroSlices[targetIndex].duration + diff),
    };
  }

  return nonZeroSlices;
}
