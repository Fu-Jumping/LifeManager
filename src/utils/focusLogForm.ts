import dayjs from 'dayjs';
import type { FocusLog } from '../types';
import {
  buildLocalDate,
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

export type ResolvedFocusFormTimeRange =
  | {
      ok: true;
      startAt: dayjs.Dayjs;
      endAt: dayjs.Dayjs;
      durationMinutes: number;
      isLogicalEndBoundary: boolean;
    }
  | {
      ok: false;
      reason: 'invalid' | 'same' | 'end_before_start';
      message: string;
    };

export const isLogicalDayEndBoundary = (
  timeStr: string | null | undefined,
  dayStartHour: number,
  dateKind: 'physical' | 'logical',
): boolean => {
  const normalizedHour = normalizeDayStartHour(dayStartHour);
  if (dateKind !== 'logical' || normalizedHour <= 0 || !timeStr) {
    return false;
  }
  const parsed = parseHourMinute(timeStr, { allow24: true });
  return Boolean(parsed && parsed.hour === normalizedHour && parsed.minute === 0);
};

export function resolveFocusFormTimeRange(params: {
  date: string;
  startTime: string;
  endTime: string;
  allowCrossMidnight?: boolean;
  dayStartHour?: number;
  dateKind?: 'physical' | 'logical';
}): ResolvedFocusFormTimeRange {
  const { date, startTime, endTime, allowCrossMidnight = false } = params;
  if (!isValidCalendarDate(date)) {
    return { ok: false, reason: 'invalid', message: '日期格式无效' };
  }
  const parsedStart = parseHourMinute(startTime, { allow24: false });
  const parsedEnd = parseHourMinute(endTime, { allow24: true });
  if (!parsedStart || !parsedEnd) {
    return { ok: false, reason: 'invalid', message: '时间格式无效' };
  }

  const dayStartHour = normalizeDayStartHour(params.dayStartHour);
  const dateKind = params.dateKind ?? 'logical';
  const startAt = resolveLogicalDateTime(date, startTime, dayStartHour, dateKind, { rejectDstGap: true });
  if (!startAt.isValid()) {
    return { ok: false, reason: 'invalid', message: '所选时间因夏令时跳变不存在，请重新选择' };
  }

  // TM-10: 先按逻辑/物理分钟顺序确定结束时刻的实际日历日（含逻辑终界与跨午夜 +1 天），再对该目标日执行 DST 缺口校验
  const isEndBoundary =
    parsedStart.totalMinutes !== parsedEnd.totalMinutes
    && isLogicalDayEndBoundary(endTime, dayStartHour, dateKind);

  const normalizedEndHour = parsedEnd.hour === 24 ? 0 : parsedEnd.hour;
  const sameClock =
    parsedStart.hour === normalizedEndHour
    && parsedStart.minute === parsedEnd.minute;
  if (sameClock && !isEndBoundary) {
    return { ok: false, reason: 'same', message: '开始时间与结束时间不能相同' };
  }

  const rawStartOrderMin = dateKind === 'logical'
    ? toLogicalMinutes(startTime, dayStartHour, false)!
    : parsedStart.totalMinutes;
  const rawEndOrderMin = dateKind === 'logical'
    ? (
      isEndBoundary || (dayStartHour === 0 && parsedEnd.hour === 24 && parsedEnd.minute === 0)
        ? 1440
        : toLogicalMinutes(endTime, dayStartHour, false)!
    )
    : parsedEnd.totalMinutes;

  if (rawStartOrderMin === rawEndOrderMin && !isEndBoundary) {
    return { ok: false, reason: 'same', message: '开始时间与结束时间不能相同' };
  }

  const [year, month, day] = date.split('-').map(Number);
  let endDate = dayjs(buildLocalDate(year, month - 1, day));
  if (dateKind === 'logical' && parsedEnd.totalMinutes < dayStartHour * 60) {
    endDate = endDate.add(1, 'day');
  }
  if (isEndBoundary) {
    endDate = endDate.add(1, 'day');
  }
  if (rawEndOrderMin < rawStartOrderMin) {
    if (!allowCrossMidnight) {
      return {
        ok: false,
        reason: 'end_before_start',
        message: '结束时间不能早于开始时间；如跨零点请勾选“跨午夜”',
      };
    }
    endDate = endDate.add(1, 'day');
  }

  const endAt = resolveLogicalDateTime(
    endDate.format('YYYY-MM-DD'),
    endTime,
    dayStartHour,
    'physical',
    { rejectDstGap: true },
  );
  if (!endAt.isValid()) {
    return { ok: false, reason: 'invalid', message: '所选时间因夏令时跳变不存在，请重新选择' };
  }

  const expectedEndHour = parsedEnd.hour === 24 ? 0 : parsedEnd.hour;
  if (endAt.hour() !== expectedEndHour || endAt.minute() !== parsedEnd.minute) {
    return { ok: false, reason: 'invalid', message: '所选时间因夏令时跳变不存在，请重新选择' };
  }

  const durationMinutes = endAt.diff(startAt, 'minute');
  if (
    durationMinutes <= 0
    || endAt.valueOf() === startAt.valueOf()
    || (
      durationMinutes >= 1440
      && expectedEndHour === parsedStart.hour
      && parsedEnd.minute === parsedStart.minute
    )
  ) {
    return { ok: false, reason: 'same', message: '开始时间与结束时间不能相同' };
  }

  return {
    ok: true,
    startAt,
    endAt,
    durationMinutes,
    isLogicalEndBoundary: isEndBoundary,
  };
}

const toLogicalMinutes = (timeStr: string, dayStartHour: number, isEnd = false): number | null => {
  const parsed = parseHourMinute(timeStr, { allow24: true });
  if (!parsed) return null;
  if (isEnd && dayStartHour > 0 && parsed.hour === dayStartHour && parsed.minute === 0) {
    return 1440;
  }
  const raw = parsed.hour * 60 + parsed.minute;
  const offset = dayStartHour * 60;
  return (raw - offset + 1440) % 1440;
};

/**
 * 按逻辑日边界判断一条专注记录是否跨午夜（endTime 等于 dayStartHour:00 视为当日收尾，不跨日）。
 */
export function isFocusLogCrossMidnight(
  startTime?: string | null,
  endTime?: string | null,
  dayStartHour = 0,
): boolean {
  if (!startTime || !endTime) return false;
  const normalizedHour = normalizeDayStartHour(dayStartHour);
  if (normalizedHour <= 0) {
    const parsedStart = parseHourMinute(startTime, { allow24: true });
    const parsedEnd = parseHourMinute(endTime, { allow24: true });
    if (!parsedStart || !parsedEnd) return false;
    return parsedEnd.totalMinutes < parsedStart.totalMinutes;
  }
  const startMin = toLogicalMinutes(startTime, normalizedHour, false);
  const endMin = toLogicalMinutes(endTime, normalizedHour, true);
  if (startMin === null || endMin === null) return false;
  return endMin < startMin;
}

export function resolveFocusLogAbsoluteInterval(
  log: Pick<FocusLog, 'date' | 'startTime' | 'endTime'> & { duration?: number },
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

  // TM-33: 24 小时整日切片（startTime === endTime 且 duration > 0 或落在换日边界）向后推移 1 天
  const isFullLogicalDaySlice =
    log.startTime === log.endTime
    && (
      (typeof log.duration === 'number' && Number.isFinite(log.duration) && log.duration > 0)
      || (parsedStart.hour === dayStartHour && parsedStart.minute === 0)
    );
  if (endAt.isBefore(startAt) || (endAt.isSame(startAt) && isFullLogicalDaySlice)) {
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
  const isDurationValid = Number.isInteger(duration) && duration > 0 && duration < 1440;

  let startAt: dayjs.Dayjs;
  let endAt: dayjs.Dayjs;
  if (startTime && endTime) {
    const resolvedRange = resolveFocusFormTimeRange({
      date,
      startTime,
      endTime,
      allowCrossMidnight: Boolean(input.allowCrossMidnight),
      dayStartHour,
      dateKind,
    });
    if (!resolvedRange.ok) {
      throw new Error(resolvedRange.message);
    }
    startAt = resolvedRange.startAt;
    endAt = resolvedRange.endAt;
    if (!isDurationValid) {
      throw new Error('专注时长须在 1 到 1439 分钟之间');
    }
    if (duration > resolvedRange.durationMinutes) {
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
    startAt = resolveLogicalDateTime(date, startTime, dayStartHour, dateKind, { rejectDstGap: true });
    if (!startAt.isValid()) {
      throw new Error('所选时间因夏令时跳变不存在，请重新选择');
    }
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
    // TM-06 / TM-10: 仅填结束时间时支持跨午夜勾选与零点换日 00:00 结束，并先定实际目标日再做 DST 缺口校验
    const isZeroDayEndMidnight =
      dayStartHour === 0 && parsedEnd.hour === 0 && parsedEnd.minute === 0;
    const isEndNextDayBoundary =
      isLogicalDayEndBoundary(endTime, dayStartHour, dateKind) || isZeroDayEndMidnight;
    const shouldAdvanceEndDay =
      (parsedEnd.hour !== 24) && (Boolean(input.allowCrossMidnight) || isEndNextDayBoundary);

    const [year, month, day] = date.split('-').map(Number);
    let endDate = dayjs(buildLocalDate(year, month - 1, day));
    const alreadyNextPhysicalDay = dateKind === 'logical' && parsedEnd.totalMinutes < dayStartHour * 60;
    if (alreadyNextPhysicalDay || shouldAdvanceEndDay) {
      endDate = endDate.add(1, 'day');
    }
    endAt = resolveLogicalDateTime(
      endDate.format('YYYY-MM-DD'),
      endTime!,
      dayStartHour,
      'physical',
      { rejectDstGap: true },
    );
    if (!endAt.isValid()) {
      throw new Error('所选时间因夏令时跳变不存在，请重新选择');
    }
    startAt = endAt.subtract(duration, 'minute');
    if (endAt.isSame(startAt)) {
      throw new Error('开始时间与结束时间不能相同');
    }
  }

  if (endAt.diff(startAt, 'minute') <= 0 || endAt.valueOf() === startAt.valueOf()) {
    throw new Error('开始时间与结束时间不能相同');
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
