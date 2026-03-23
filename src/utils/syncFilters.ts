import type { FocusLog, Habit, HabitRecord } from '../types';

type SyncEntity = {
  deletedAt?: string | null;
};

export const isActiveSyncEntity = <T extends SyncEntity>(item: T): boolean => !item.deletedAt;

export const isActiveHabit = (habit: Habit): boolean => !habit.archived && !habit.deletedAt;

export const isActiveHabitRecord = (record: HabitRecord): boolean => !record.deletedAt;

export const isActiveFocusLog = (log: FocusLog): boolean => !log.deletedAt;

export const findActiveHabitRecord = (
  records: HabitRecord[],
  habitId: string,
  date: string,
): HabitRecord | undefined =>
  records.find(
    (record) => record.habitId === habitId && record.date === date && isActiveHabitRecord(record),
  );
