import dayjs from 'dayjs';
import { v4 as uuidv4 } from 'uuid';
import type { FocusLog } from '../types';

export type FocusSpanInput = Omit<FocusLog, 'id'>;

export function splitFocusSpanAcrossMidnight(input: FocusSpanInput): Omit<FocusLog, 'id'>[] {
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
        sessionId,
      },
    ];
  }

  const slices: Array<{ start: dayjs.Dayjs; end: dayjs.Dayjs; actualMinutes: number }> = [];
  let cursor = start;
  while (cursor.isBefore(end)) {
    const nextMidnight = cursor.startOf('day').add(1, 'day');
    const sliceEnd = end.isBefore(nextMidnight) ? end : nextMidnight;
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
      date: slice.start.format('YYYY-MM-DD'),
      startTime: slice.start.format('HH:mm'),
      endTime: slice.end.format('HH:mm'),
      duration,
    };
  });
}
