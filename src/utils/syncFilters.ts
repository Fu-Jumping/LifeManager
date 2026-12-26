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
    if (!latest || (record.updatedAt ?? '') >= (latest.updatedAt ?? '')) {
      latest = record;
    }
  }
  return latest;
};
