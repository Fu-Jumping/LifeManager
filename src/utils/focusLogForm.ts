import dayjs from 'dayjs';
import type { FocusLog } from '../types';
import {
  formatLogicalDate,
  isValidCalendarDate,
  normalizeDayStartHour,
  parseHourMinute,
  resolveLogicalDateTime,
} from './logicalDate';
import { isActiveFocusLog } from './syncFilters';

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

export type FocusLogDateOptions = {
  dayStartHour?: number;
  dateKind?: 'physical' | 'logical';
};

export type FocusLogAbsoluteInterval = {
  startAt: dayjs.Dayjs;
  endAt: dayjs.Dayjs;
  startMs: number;
  endMs: number;
};

export function resolveFocusLogAbsoluteInterval(
  log: Pick<FocusLog, 'date' | 'startTime' | 'endTime'>,
  opts?: FocusLogDateOptions,
): FocusLogAbsoluteInterval | null {
  if (!isValidCalendarDate(log.date)) {
    return null;
  }
  const parsedStart = parseHourMinute(log.startTime, { allow24: false });
  const parsedEnd = parseHourMinute(log.endTime, { allow24: true });
  if (!parsedStart || !parsedEnd) {
    return null;
  }

  const dayStartHour = normalizeDayStartHour(opts?.dayStartHour);
  const dateKind = opts?.dateKind ?? 'logical';
  const startAt = resolveLogicalDateTime(log.date, log.startTime, dayStartHour, dateKind);
  if (!startAt.isValid()) {
    return null;
  }

  let endAt = resolveLogicalDateTime(startAt.format('YYYY-MM-DD'), log.endTime, dayStartHour, 'physical');
  if (!endAt.isValid()) {
    return null;
  }

  if (endAt.isBefore(startAt)) {
    endAt = endAt.add(1, 'day');
  }

  return {
    startAt,
    endAt,
    startMs: startAt.valueOf(),
    endMs: endAt.valueOf(),
  };
}

export function getFocusLogDraftBounds(
  draft: Omit<FocusLog, 'id'>,
  opts?: FocusLogDateOptions,
) {
  const interval = resolveFocusLogAbsoluteInterval(draft, {
    dayStartHour: opts?.dayStartHour,
    dateKind: opts?.dateKind ?? 'logical',
  });
  if (!interval) {
    return {
      startAt: dayjs(NaN),
      endAt: dayjs(NaN),
    };
  }
  return {
    startAt: interval.startAt,
    endAt: interval.endAt,
  };
}

export function buildFocusLogDraftFromForm(
  input: FocusLogFormInput,
  opts?: FocusLogDateOptions,
): Omit<FocusLog, 'id'> {
  const { date, startTime, endTime, duration } = input;
  if (!startTime && !endTime) {
    throw new Error('Either startTime or endTime is required');
  }

  if (!isValidCalendarDate(date)) {
    throw new Error('日期格式无效');
  }

  const dayStartHour = normalizeDayStartHour(opts?.dayStartHour);
  const dateKind = opts?.dateKind ?? 'logical';
  const isDurationValid = Number.isFinite(duration) && duration > 0 && duration < 1440;

  let startAt: dayjs.Dayjs;
  let endAt: dayjs.Dayjs;
  if (startTime && endTime) {
    const parsedStart = parseHourMinute(startTime, { allow24: false });
    const parsedEnd = parseHourMinute(endTime, { allow24: true });
    if (!parsedStart || !parsedEnd) {
      throw new Error('时间格式无效');
    }

    startAt = resolveLogicalDateTime(date, startTime, dayStartHour, dateKind);
    endAt = resolveLogicalDateTime(date, endTime, dayStartHour, dateKind);
    if (endAt.isSame(startAt)) {
      throw new Error('开始时间与结束时间不能相同');
    }
    if (endAt.isBefore(startAt)) {
      if (!input.allowCrossMidnight) {
        throw new Error('结束时间不能早于开始时间；如跨零点请勾选“跨午夜”');
      }
      endAt = endAt.add(1, 'day');
    }
    if (!isDurationValid) {
      throw new Error('专注时长须在 1 到 1439 分钟之间');
    }
    const spanMinutes = endAt.diff(startAt, 'minute');
    if (duration > spanMinutes) {
      throw new Error('专注时长不能超过起止时间跨度');
    }
  } else if (startTime) {
    const parsedStart = parseHourMinute(startTime, { allow24: false });
    if (!parsedStart) {
      throw new Error('时间格式无效');
    }
    if (!isDurationValid) {
      throw new Error('专注时长须在 1 到 1439 分钟之间');
    }
    startAt = resolveLogicalDateTime(date, startTime, dayStartHour, dateKind);
    endAt = startAt.add(duration, 'minute');
    if (endAt.isSame(startAt)) {
      throw new Error('开始时间与结束时间不能相同');
    }
  } else {
    const parsedEnd = parseHourMinute(endTime!, { allow24: true });
    if (!parsedEnd) {
      throw new Error('时间格式无效');
    }
    if (!isDurationValid) {
      throw new Error('专注时长须在 1 到 1439 分钟之间');
    }
    endAt = resolveLogicalDateTime(date, endTime!, dayStartHour, dateKind);
    startAt = endAt.subtract(duration, 'minute');
    if (endAt.isSame(startAt)) {
      throw new Error('开始时间与结束时间不能相同');
    }
  }

  return {
    date: formatLogicalDate(startAt, dayStartHour),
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

export function isFocusLogDraftInFuture(
  draft: Omit<FocusLog, 'id'>,
  now = dayjs(),
  opts?: FocusLogDateOptions,
) {
  const { endAt } = getFocusLogDraftBounds(draft, opts);
  if (!endAt.isValid()) {
    return false;
  }
  return endAt.isAfter(now);
}

export function findFocusLogConflicts(
  draft: Omit<FocusLog, 'id'>,
  existingLogs: FocusLog[],
  opts?: {
    excludeIds?: string[];
    excludeSessionIds?: string[];
    dayStartHour?: number;
    draftDateKind?: 'physical' | 'logical';
  },
): FocusLog[] {
  const dayStartHour = normalizeDayStartHour(opts?.dayStartHour);
  const draftInterval = resolveFocusLogAbsoluteInterval(draft, {
    dayStartHour,
    dateKind: opts?.draftDateKind ?? 'logical',
  });
  if (!draftInterval || draftInterval.endMs <= draftInterval.startMs) {
    return [];
  }

  const excludeIds = new Set(opts?.excludeIds || []);
  const excludeSessionIds = new Set(opts?.excludeSessionIds || []);
  const conflicts: FocusLog[] = [];
  const seen = new Set<string>();

  existingLogs
    .filter(isActiveFocusLog)
    .filter((log) => !excludeIds.has(log.id))
    .filter((log) => !log.sessionId || !excludeSessionIds.has(log.sessionId))
    .forEach((log) => {
      const existingInterval = resolveFocusLogAbsoluteInterval(log, {
        dayStartHour,
        dateKind: 'logical',
      });
      if (!existingInterval || existingInterval.endMs <= existingInterval.startMs) {
        return;
      }

      if (draftInterval.startMs < existingInterval.endMs && draftInterval.endMs > existingInterval.startMs) {
        const key = `${log.id}:${log.date}:${log.startTime}:${log.endTime}`;
        if (!seen.has(key)) {
          seen.add(key);
          conflicts.push(log);
        }
      }
    });

  return conflicts;
}
