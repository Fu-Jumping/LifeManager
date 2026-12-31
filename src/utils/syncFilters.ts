import type { FocusLog, Habit, HabitRecord } from '../types';

type SyncEntity = {
  deletedAt?: string | null;
};

export const isSoftDeleted = (deletedAt?: string | null): deletedAt is string =>
  typeof deletedAt === 'string' && deletedAt.trim().length > 0;

export const isActiveSyncEntity = <T extends SyncEntity>(item: T | null | undefined): item is T =>
  Boolean(item && typeof item === 'object') && !isSoftDeleted(item.deletedAt);

export const isActiveHabit = (habit: Habit | null | undefined): habit is Habit =>
  Boolean(habit && typeof habit === 'object') && !habit.archived && !isSoftDeleted(habit.deletedAt);

export const isActiveHabitRecord = (record: HabitRecord | null | undefined): record is HabitRecord =>
  Boolean(record && typeof record === 'object') && !isSoftDeleted(record.deletedAt);

export const isActiveFocusLog = (log: FocusLog | null | undefined): log is FocusLog =>
  Boolean(log && typeof log === 'object') && !isSoftDeleted(log.deletedAt);

export const compareIsoTimestamps = (
  left?: string | null,
  right?: string | null,
): number => {
  const leftMs = typeof left === 'string' && left.trim() ? Date.parse(left) : Number.NaN;
  const rightMs = typeof right === 'string' && right.trim() ? Date.parse(right) : Number.NaN;
  const leftValid = Number.isFinite(leftMs);
  const rightValid = Number.isFinite(rightMs);
  if (leftValid && rightValid) {
    return leftMs - rightMs;
  }
  if (leftValid !== rightValid) {
    return leftValid ? 1 : -1;
  }
  return 0;
};

export const findActiveHabitRecord = (
  records: HabitRecord[],
  habitId: string,
  date: string,
): HabitRecord | undefined => {
  if (!Array.isArray(records)) {
    return undefined;
  }
  let latest: HabitRecord | undefined;
  for (const record of records) {
    if (!record || record.habitId !== habitId || record.date !== date || !isActiveHabitRecord(record)) {
      continue;
    }
    if (!latest || compareIsoTimestamps(record.updatedAt, latest.updatedAt) >= 0) {
      latest = record;
    }
  }
  return latest;
};
