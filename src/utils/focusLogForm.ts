import dayjs from 'dayjs';
import type { FocusLog } from '../types';
import { splitFocusSpanAcrossMidnight } from './focusLogSplit';
import { isActiveFocusLog } from './syncFilters';
import { checkTimeConflict } from './timeUtils';

export type FocusLogFormInput = {
  date: string;
  startTime?: string | null;
  endTime?: string | null;
  duration: number;
  tag: string;
  content?: string;
  taskId?: string;
  habitId?: string;
  sessionId?: string;
  isConcurrent?: boolean;
  allowCrossMidnight?: boolean;
};

function parseTime(date: string, time: string) {
  return dayjs(`${date}T${time}:00`);
}

export function getFocusLogDraftBounds(draft: Omit<FocusLog, 'id'>) {
  const startAt = parseTime(draft.date, draft.startTime);
  let endAt = parseTime(draft.date, draft.endTime);
  if (endAt.isBefore(startAt)) {
    endAt = endAt.add(1, 'day');
  }
  return { startAt, endAt };
}

export function buildFocusLogDraftFromForm(input: FocusLogFormInput): Omit<FocusLog, 'id'> {
  const { date, startTime, endTime, duration } = input;
  if (!startTime && !endTime) {
    throw new Error('Either startTime or endTime is required');
  }

  let startAt;
  let endAt;
  if (startTime && endTime) {
    startAt = parseTime(date, startTime);
    endAt = parseTime(date, endTime);
    if (endAt.isSame(startAt)) {
      throw new Error('开始时间与结束时间不能相同');
    }
    if (endAt.isBefore(startAt)) {
      if (!input.allowCrossMidnight) {
        throw new Error('结束时间不能早于开始时间；如跨零点请勾选“跨午夜”');
      }
      endAt = endAt.add(1, 'day');
    }
  } else if (startTime) {
    startAt = parseTime(date, startTime);
    endAt = startAt.add(duration, 'minute');
  } else {
    endAt = parseTime(date, endTime!);
    startAt = endAt.subtract(duration, 'minute');
  }

  return {
    date: startAt.format('YYYY-MM-DD'),
    startTime: startAt.format('HH:mm'),
    endTime: endAt.format('HH:mm'),
    duration,
    tag: input.tag,
    content: input.content,
    taskId: input.taskId,
    habitId: input.habitId,
    sessionId: input.sessionId,
    isConcurrent: input.isConcurrent,
  };
}

export function isFocusLogDraftInFuture(draft: Omit<FocusLog, 'id'>, now = dayjs()) {
  const { endAt } = getFocusLogDraftBounds(draft);
  return endAt.isAfter(now);
}

function expandFocusLog(log: FocusLog): FocusLog[] {
  const { id, ...draft } = log;
  return splitFocusSpanAcrossMidnight(draft).map((slice) => ({
    ...log,
    ...slice,
    id,
  }));
}

export function findFocusLogConflicts(
  draft: Omit<FocusLog, 'id'>,
  existingLogs: FocusLog[],
  opts?: { excludeIds?: string[]; excludeSessionIds?: string[] },
): FocusLog[] {
  const excludeIds = new Set(opts?.excludeIds || []);
  const excludeSessionIds = new Set(opts?.excludeSessionIds || []);
  const expandedExistingLogs = existingLogs
    .filter(isActiveFocusLog)
    .filter((log) => !excludeIds.has(log.id))
    .filter((log) => !log.sessionId || !excludeSessionIds.has(log.sessionId))
    .flatMap((log) => expandFocusLog(log));

  const conflicts: FocusLog[] = [];
  const seen = new Set<string>();

  splitFocusSpanAcrossMidnight(draft).forEach((slice) => {
    const sameDateLogs = expandedExistingLogs.filter((log) => log.date === slice.date);
    const sliceConflicts = checkTimeConflict(slice.startTime, slice.endTime, sameDateLogs);
    sliceConflicts.forEach((conflict) => {
      const key = `${conflict.id}:${conflict.date}:${conflict.startTime}:${conflict.endTime}`;
      if (!seen.has(key)) {
        seen.add(key);
        conflicts.push(conflict);
      }
    });
  });

  return conflicts;
}
