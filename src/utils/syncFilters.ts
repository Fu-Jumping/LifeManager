import type { FocusLog, Habit, HabitRecord } from '../types';

type SyncEntity = {
  deletedAt?: string | null;
};

export const isSoftDeleted = (deletedAt?: string | null): deletedAt is string =>
  typeof deletedAt === 'string' && deletedAt.trim().length > 0;

export const isActiveSyncEntity = <T extends SyncEntity>(item: T): boolean =>
  !isSoftDeleted(item.deletedAt);

export const isActiveHabit = (habit: Habit): boolean =>
  !habit.archived && !isSoftDeleted(habit.deletedAt);

export const isActiveHabitRecord = (record: HabitRecord): boolean =>
  !isSoftDeleted(record.deletedAt);

export const isActiveFocusLog = (log: FocusLog): boolean =>
  !isSoftDeleted(log.deletedAt);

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
  let latest: HabitRecord | undefined;
  for (const record of records) {
    if (record.habitId !== habitId || record.date !== date || !isActiveHabitRecord(record)) {
      continue;
    }
    if (!latest || compareIsoTimestamps(record.updatedAt, latest.updatedAt) >= 0) {
      latest = record;
    }
  }
  return latest;
};
