import dayjs from 'dayjs';
import type { Habit, HabitRecord } from '../types';
import {
  buildLocalDate,
  diffCalendarDaysUtc,
  isValidCalendarDate,
  parseStrictDateInput,
  resolveLogicalDate,
} from './logicalDate';
import { compareIsoTimestamps, isActiveHabit, isActiveHabitRecord } from './syncFilters';

const MAX_STREAK_LOOKBACK_DAYS = 3650;
const CALENDAR_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const FALLBACK_CUSTOM_ANCHOR_YMD = '1970-01-01';

function resolveTargetDay(
  targetDate: string | dayjs.Dayjs,
  dayStartHour = 0,
  targetDateKind?: 'logical' | 'timestamp',
): dayjs.Dayjs | null {
  if (typeof targetDate === 'string') {
    const trimmed = targetDate.trim();
    if (!trimmed) {
      return null;
    }
    if (CALENDAR_DATE_PATTERN.test(trimmed)) {
      if (!isValidCalendarDate(trimmed)) {
        return null;
      }
      const [year, month, day] = trimmed.split('-').map(Number);
      return dayjs(buildLocalDate(year, month - 1, day));
    }
    const parsed = parseStrictDateInput(trimmed);
    if (!parsed) {
      return null;
    }
    return resolveLogicalDate(parsed, dayStartHour);
  }

  const parsed = dayjs(targetDate);
  if (!parsed.isValid() || parsed.year() < 1 || parsed.year() > 9999) {
    return null;
  }
  const hasTimeComponent = parsed.hour() !== 0
    || parsed.minute() !== 0
    || parsed.second() !== 0
    || parsed.millisecond() !== 0;
  if (targetDateKind === 'timestamp' || (targetDateKind !== 'logical' && hasTimeComponent)) {
    return resolveLogicalDate(parsed, dayStartHour);
  }
  return parsed.startOf('day');
}

function resolveCustomAnchorDay(
  habit: Habit,
  dayStartHour = 0,
): { valid: boolean; day: dayjs.Dayjs | null } {
  if (typeof habit.startDate === 'string') {
    const trimmedStart = habit.startDate.trim();
    if (CALENDAR_DATE_PATTERN.test(trimmedStart) && isValidCalendarDate(trimmedStart)) {
      return { valid: true, day: resolveTargetDay(trimmedStart, dayStartHour, 'logical') };
    }
  }
  if (habit.createdAt && habit.createdAt.trim()) {
    const parsed = resolveTargetDay(habit.createdAt, dayStartHour);
    return parsed ? { valid: true, day: parsed } : { valid: false, day: null };
  }
  if (habit.updatedAt && habit.updatedAt.trim()) {
    const parsed = resolveTargetDay(habit.updatedAt, dayStartHour);
    if (parsed) {
      return { valid: true, day: parsed };
    }
  }
  return { valid: true, day: resolveTargetDay(FALLBACK_CUSTOM_ANCHOR_YMD, dayStartHour) };
}

export function isHabitDueOnDate(
  habit: Habit,
  targetDate: string | dayjs.Dayjs,
  dayStartHour = 0,
  options?: { respectCreatedAt?: boolean; hasRecord?: boolean; targetDateKind?: 'logical' | 'timestamp' },
): boolean {
  if (!habit?.frequency || !isActiveHabit(habit)) {
    return false;
  }

  const date = resolveTargetDay(targetDate, dayStartHour, options?.targetDateKind);
  if (!date) {
    return false;
  }

  if (options?.respectCreatedAt && !options?.hasRecord && habit.createdAt && habit.createdAt.trim()) {
    const createdDay = resolveTargetDay(habit.createdAt, dayStartHour);
    if (createdDay && date.isBefore(createdDay, 'day')) {
      return false;
    }
  }

  const { type, days, interval } = habit.frequency;
  if (type === 'daily') {
    return true;
  }

  if (type === 'weekly') {
    if (!Array.isArray(days) || days.length === 0) {
      return false;
    }
    const targetWeekday = date.day();
    return days.some((day) => {
      if (typeof day !== 'number' || !Number.isInteger(day)) {
        return false;
      }
      const normalized = day === 7 ? 0 : day;
      return normalized === targetWeekday;
    });
  }

  if (type === 'monthly') {
    if (!Array.isArray(days) || days.length === 0) {
      return false;
    }
    const daysInMonth = date.daysInMonth();
    const targetDayOfMonth = date.date();
    return days.some((day) => (
      typeof day === 'number'
      && Number.isInteger(day)
      && day >= 1
      && day <= 31
      && Math.min(day, daysInMonth) === targetDayOfMonth
    ));
  }

  if (type === 'custom') {
    if (typeof interval !== 'number' || !Number.isInteger(interval) || interval < 1) {
      return false;
    }
    const step = interval;
    const anchorInfo = resolveCustomAnchorDay(habit, dayStartHour);
    if (!anchorInfo.valid || !anchorInfo.day) {
      return false;
    }
    const diffDays = diffCalendarDaysUtc(
      anchorInfo.day.format('YYYY-MM-DD'),
      date.format('YYYY-MM-DD'),
    );
    return diffDays !== null && diffDays >= 0 && diffDays % step === 0;
  }

  return false;
}

export function buildActiveHabitRecordsByHabitMap(
  records: readonly HabitRecord[],
): Map<string, Map<string, HabitRecord>> {
  const byHabit = new Map<string, Map<string, HabitRecord>>();
  for (const record of records) {
    if (!isActiveHabitRecord(record)) {
      continue;
    }
    let byDate = byHabit.get(record.habitId);
    if (!byDate) {
      byDate = new Map<string, HabitRecord>();
      byHabit.set(record.habitId, byDate);
    }
    const existing = byDate.get(record.date);
    if (!existing || compareIsoTimestamps(record.updatedAt, existing.updatedAt) >= 0) {
      byDate.set(record.date, record);
    }
  }
  return byHabit;
}

export function calculateHabitStreak(
  habit: Habit,
  records: HabitRecord[],
  refDate: string | dayjs.Dayjs,
  dayStartHour = 0,
  options?: { targetDateKind?: 'logical' | 'timestamp'; preindexedByDate?: Map<string, HabitRecord> },
): number {
  if (!habit?.frequency || !isActiveHabit(habit)) {
    return 0;
  }

  const refDay = resolveTargetDay(refDate, dayStartHour, options?.targetDateKind);
  if (!refDay) {
    return 0;
  }

  const anchorInfo = habit.frequency.type === 'custom'
    ? resolveCustomAnchorDay(habit, dayStartHour)
    : { valid: true, day: null as dayjs.Dayjs | null };
  if (habit.frequency.type === 'custom' && (!anchorInfo.valid || !anchorInfo.day)) {
    return 0;
  }
  if (habit.frequency.type === 'custom' && anchorInfo.day && refDay.isBefore(anchorInfo.day, 'day')) {
    return 0;
  }

  const activeRecordsByDate = options?.preindexedByDate ?? (() => {
    const map = new Map<string, HabitRecord>();
    for (const record of records) {
      if (!isActiveHabitRecord(record) || record.habitId !== habit.id) {
        continue;
      }
      const existing = map.get(record.date);
      if (!existing || compareIsoTimestamps(record.updatedAt, existing.updatedAt) >= 0) {
        map.set(record.date, record);
      }
    }
    return map;
  })();

  const isTodayDue = isHabitDueOnDate(habit, refDay, dayStartHour, { targetDateKind: 'logical' });
  const isTodayCompleted = Boolean(activeRecordsByDate.get(refDay.format('YYYY-MM-DD'))?.completed);
  let current = isTodayDue && !isTodayCompleted ? refDay.subtract(1, 'day') : refDay;
  let streak = 0;

  for (let scanned = 0; scanned < MAX_STREAK_LOOKBACK_DAYS; scanned += 1) {
    if (habit.frequency.type === 'custom' && anchorInfo.day && current.isBefore(anchorInfo.day, 'day')) {
      break;
    }
    if (!isHabitDueOnDate(habit, current, dayStartHour, { targetDateKind: 'logical' })) {
      current = current.subtract(1, 'day');
      continue;
    }
    const record = activeRecordsByDate.get(current.format('YYYY-MM-DD'));
    if (!record?.completed) {
      break;
    }
    streak += 1;
    current = current.subtract(1, 'day');
  }

  return streak;
}
