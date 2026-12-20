import dayjs from 'dayjs';
import type { Habit, HabitRecord } from '../types';
import { isValidCalendarDate, resolveLogicalDate } from './logicalDate';
import { isActiveHabit, isActiveHabitRecord } from './syncFilters';

const MAX_STREAK_LOOKBACK_DAYS = 3650;
const CALENDAR_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function resolveTargetDay(
  targetDate: string | dayjs.Dayjs,
  dayStartHour = 0,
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
      return dayjs(new Date(year, month - 1, day, 0, 0, 0, 0));
    }
    const parsed = dayjs(trimmed);
    if (!parsed.isValid()) {
      return null;
    }
    return resolveLogicalDate(parsed, dayStartHour);
  }

  const parsed = dayjs(targetDate);
  if (!parsed.isValid()) {
    return null;
  }
  return parsed.startOf('day');
}

function resolveHabitCreatedDay(
  createdAt: string | undefined,
  dayStartHour = 0,
): { hasValue: boolean; day: dayjs.Dayjs | null } {
  if (!createdAt || !createdAt.trim()) {
    return { hasValue: false, day: null };
  }
  const parsed = dayjs(createdAt);
  if (!parsed.isValid()) {
    return { hasValue: true, day: null };
  }
  return { hasValue: true, day: resolveLogicalDate(parsed, dayStartHour).startOf('day') };
}

export function isHabitDueOnDate(
  habit: Habit,
  targetDate: string | dayjs.Dayjs,
  dayStartHour = 0,
): boolean {
  if (!habit?.frequency || !isActiveHabit(habit)) {
    return false;
  }

  const date = resolveTargetDay(targetDate, dayStartHour);
  if (!date) {
    return false;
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
    if (typeof interval !== 'number' || !Number.isFinite(interval)) {
      return false;
    }
    const step = Math.floor(interval);
    if (step < 1) {
      return false;
    }
    const createdInfo = resolveHabitCreatedDay(habit.createdAt, dayStartHour);
    if (!createdInfo.hasValue) {
      return true;
    }
    if (!createdInfo.day) {
      return false;
    }
    const diffDays = date.diff(createdInfo.day, 'day');
    return diffDays >= 0 && diffDays % step === 0;
  }

  return false;
}

export function calculateHabitStreak(
  habit: Habit,
  records: HabitRecord[],
  refDate: string | dayjs.Dayjs,
  dayStartHour = 0,
): number {
  if (!habit?.frequency || !isActiveHabit(habit)) {
    return 0;
  }

  const refDay = resolveTargetDay(refDate, dayStartHour);
  if (!refDay) {
    return 0;
  }

  const createdInfo = resolveHabitCreatedDay(habit.createdAt, dayStartHour);
  if (habit.frequency.type === 'custom' && createdInfo.hasValue && !createdInfo.day) {
    return 0;
  }
  if (habit.frequency.type === 'custom' && createdInfo.day && refDay.isBefore(createdInfo.day, 'day')) {
    return 0;
  }

  const activeRecordsByDate = new Map<string, HabitRecord>();
  for (const record of records) {
    if (!isActiveHabitRecord(record) || record.habitId !== habit.id) {
      continue;
    }
    const existing = activeRecordsByDate.get(record.date);
    if (!existing || (record.updatedAt ?? '') >= (existing.updatedAt ?? '')) {
      activeRecordsByDate.set(record.date, record);
    }
  }

  const isTodayDue = isHabitDueOnDate(habit, refDay, dayStartHour);
  const isTodayCompleted = Boolean(activeRecordsByDate.get(refDay.format('YYYY-MM-DD'))?.completed);
  let current = isTodayDue && !isTodayCompleted ? refDay.subtract(1, 'day') : refDay;
  let streak = 0;

  for (let scanned = 0; scanned < MAX_STREAK_LOOKBACK_DAYS; scanned += 1) {
    if (habit.frequency.type === 'custom' && createdInfo.day && current.isBefore(createdInfo.day, 'day')) {
      break;
    }
    if (!isHabitDueOnDate(habit, current, dayStartHour)) {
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
