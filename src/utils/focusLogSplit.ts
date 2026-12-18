import dayjs from 'dayjs';
import { v4 as uuidv4 } from 'uuid';
import type { FocusLog } from '../types';
import {
  formatLogicalDate,
  normalizeDayStartHour,
  resolveLogicalDate,
} from './logicalDate';

export type FocusSpanInput = Omit<FocusLog, 'id'>;

export function splitFocusSpanAcrossMidnight(
  input: FocusSpanInput,
  options?: { dayStartHour?: number },
): Omit<FocusLog, 'id'>[] {
  const dayStartHour = normalizeDayStartHour(options?.dayStartHour);
  const start = dayjs(`${input.date}T${input.startTime}:00`);
  let end = dayjs(`${input.date}T${input.endTime}:00`);
  if (end.isBefore(start)) {
    end = end.add(1, 'day');
  }

  const sessionId = input.sessionId || uuidv4();
  const totalMinutes = Math.max(0, input.duration);
  const actualMinutes = Math.max(0, end.diff(start, 'minute'));

  if (actualMinutes === 0 || totalMinutes === 0) {
    return [
      {
        ...input,
        date: start.isValid() ? formatLogicalDate(start, dayStartHour) : input.date,
        sessionId,
      },
    ];
  }

  const slices: Array<{ start: dayjs.Dayjs; end: dayjs.Dayjs; actualMinutes: number }> = [];
  let cursor = start;
  while (cursor.isBefore(end)) {
    const logicalDay = resolveLogicalDate(cursor, dayStartHour);
    const nextBoundary = logicalDay
      .add(1, 'day')
      .hour(dayStartHour)
      .minute(0)
      .second(0)
      .millisecond(0);
    const sliceEnd = end.isBefore(nextBoundary) ? end : nextBoundary;
    slices.push({
      start: cursor,
      end: sliceEnd,
      actualMinutes: sliceEnd.diff(cursor, 'minute'),
    });
    cursor = sliceEnd;
  }

  let assigned = 0;
  return slices.map((slice, index) => {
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
}
