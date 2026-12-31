import { v4 as uuidv4 } from 'uuid';
import type { DBData, Habit, HabitRecord } from '../types';
import { appRepository, type AppRepository } from '../repositories/appRepository';
import { habitRepository, type HabitRepository } from '../repositories/habitRepository';
import { invalidateRawDbSnapshot } from '../services/dbSnapshot';
import { isDBGenerationConflictError } from '../services/db';
import { enqueueCollectionOp, enqueueCollectionsOp } from '../utils/commandQueue';
import { formatLogicalDate, isValidCalendarDate, normalizeDayStartHour } from '../utils/logicalDate';
import { MAX_SAFE_PROGRESS_VALUE } from '../utils/progressTime';
import { findActiveHabitRecord, isActiveHabit } from '../utils/syncFilters';

export interface UpsertHabitRecordInput {
  id?: string;
  habitId: string;
  date: string;
  value: number;
  note?: string;
}

export interface UpsertHabitRecordResult {
  record: HabitRecord;
  records: HabitRecord[];
}

export interface SaveHabitResult {
  habit: Habit;
  habits: Habit[];
  created: boolean;
  records?: HabitRecord[];
}

export interface ArchiveHabitResult {
  changed: boolean;
  habit?: Habit;
  habits?: Habit[];
}

export interface IncrementHabitRecordInput {
  habitId: string;
  date: string;
  delta: number;
  note?: string;
}

export interface HabitCommands {
  upsertHabitRecord: (input: UpsertHabitRecordInput, nowIso?: string) => Promise<UpsertHabitRecordResult>;
  incrementHabitRecord: (input: IncrementHabitRecordInput, nowIso?: string) => Promise<UpsertHabitRecordResult>;
  softDeleteHabitRecord: (recordId: string, nowIso?: string) => Promise<SoftDeleteHabitRecordResult>;
  saveHabit: (habit: Habit, nowIso?: string, options?: { rejectIfDeleted?: boolean }) => Promise<SaveHabitResult>;
  archiveHabit: (habitId: string, nowIso?: string) => Promise<ArchiveHabitResult>;
}

export interface SoftDeleteHabitRecordResult {
  changed: boolean;
  record?: HabitRecord;
  records: HabitRecord[];
}

export const MIN_HABIT_GOAL = 0.01;

const normalizeHabitNumericValue = (value: number): number =>
  Math.round(value * 1_000_000) / 1_000_000;

const isHabitGoalReached = (value: number, goal: number): boolean =>
  Number.isFinite(goal) && goal > 0 && value + 1e-9 >= goal;

const normalizeHabitGoal = (goal: unknown, type?: Habit['type']): number => {
  if (type === 'boolean') {
    return 1;
  }
  if (typeof goal !== 'number' || !Number.isFinite(goal) || goal <= 0) {
    return 1;
  }
  const normalized = normalizeHabitNumericValue(goal);
  return normalized >= MIN_HABIT_GOAL ? normalized : 1;
};

const parseStrictDayNumber = (
  day: unknown,
  options: { allowSevenAsZero?: boolean; min: number; max: number },
): number | null => {
  if (typeof day !== 'number' && typeof day !== 'string') {
    return null;
  }
  if (typeof day === 'string' && day.trim() === '') {
    return null;
  }
  const parsed = Number(day);
  if (!Number.isInteger(parsed)) {
    return null;
  }
  const normalized = options.allowSevenAsZero && parsed === 7 ? 0 : parsed;
  if (normalized < options.min || normalized > options.max) {
    return null;
  }
  return normalized;
};

const normalizeHabitFrequency = (frequency: Habit['frequency']): Habit['frequency'] => {
  if (!frequency) {
    return { type: 'daily' };
  }
  if (frequency.type === 'weekly') {
    const days = Array.isArray(frequency.days)
      ? Array.from(
          new Set(
            frequency.days
              .map((day) => parseStrictDayNumber(day, { allowSevenAsZero: true, min: 0, max: 6 }))
              .filter((day): day is number => day !== null),
          ),
        ).sort((a, b) => a - b)
      : undefined;
    return {
      type: 'weekly',
      ...(days && days.length > 0 ? { days } : {}),
    };
  }
  if (frequency.type === 'monthly') {
    const days = Array.isArray(frequency.days)
      ? Array.from(
          new Set(
            frequency.days
              .map((day) => parseStrictDayNumber(day, { min: 1, max: 31 }))
              .filter((day): day is number => day !== null),
          ),
        ).sort((a, b) => a - b)
      : undefined;
    return {
      type: 'monthly',
      ...(days && days.length > 0 ? { days } : {}),
    };
  }
  if (frequency.type === 'custom') {
    const interval = typeof frequency.interval === 'number' && Number.isFinite(frequency.interval) && frequency.interval >= 1
      ? Math.min(3650, Math.floor(frequency.interval))
      : undefined;
    return {
      type: 'custom',
      ...(interval !== undefined ? { interval } : {}),
    };
  }
  return { type: 'daily' };
};

export const createHabitCommands = (
  deps: {
    habitRepository?: HabitRepository;
    appRepo?: Pick<AppRepository, 'readSnapshot'>;
  } = {},
): HabitCommands => {
  const repository = deps.habitRepository ?? habitRepository;
  const appRepo = deps.appRepo;

  const readDayStartHour = async (): Promise<number> => {
    if (appRepo && typeof appRepo.readSnapshot === 'function') {
      const snapshot = await appRepo.readSnapshot().catch(() => undefined);
      return normalizeDayStartHour(snapshot?.settings?.schedule?.dayStartHour);
    }
    if (deps.habitRepository) {
      return 0;
    }
    const snapshot = await appRepository.readSnapshot().catch(() => undefined);
    return normalizeDayStartHour(snapshot?.settings?.schedule?.dayStartHour);
  };

  const normalizeHabitForSave = (
    habit: Habit,
    nowIso: string,
    existingHabit?: Habit,
  ): Habit => ({
    ...(existingHabit ?? {}),
    ...habit,
    frequency: normalizeHabitFrequency(habit.frequency ?? existingHabit?.frequency),
    goal: normalizeHabitGoal(habit.goal ?? existingHabit?.goal, habit.type ?? existingHabit?.type),
    archived: habit.archived ?? existingHabit?.archived ?? false,
    createdAt: habit.createdAt ?? existingHabit?.createdAt ?? nowIso,
    updatedAt: nowIso,
    deletedAt: habit.deletedAt !== undefined
      ? habit.deletedAt
      : (existingHabit?.deletedAt ?? null),
  });

  return {
    upsertHabitRecord: (input, nowIso = new Date().toISOString()) =>
      enqueueCollectionOp('habitRecords', async () => {
        if (!deps.habitRepository) {
          invalidateRawDbSnapshot();
        }
        if (typeof input.value !== 'number' || !Number.isFinite(input.value)) {
          throw new Error('习惯记录数值无效');
        }
        if (input.value > MAX_SAFE_PROGRESS_VALUE) {
          throw new Error('习惯记录数值超出允许范围');
        }
        if (!isValidCalendarDate(input.date)) {
          throw new Error('打卡日期格式无效');
        }
        const dayStartHour = await readDayStartHour();
        const logicalToday = formatLogicalDate(nowIso, dayStartHour);
        if (input.date > logicalToday) {
          throw new Error('未来日期不可打卡');
        }
        const safeValue = normalizeHabitNumericValue(Math.max(0, input.value));
        const [habits, records] = await Promise.all([
          repository.readHabits(),
          repository.readHabitRecords(),
        ]);
        const habit = habits.find((item) => item.id === input.habitId);
        if (!habit || !isActiveHabit(habit)) {
          throw new Error('该习惯不存在或已归档删除');
        }

        const sanitizedInputId =
          input.id && !input.id.startsWith('optimistic:') ? input.id : undefined;

        const existing =
          (sanitizedInputId
            ? records.find(
                (record) =>
                  record.id === sanitizedInputId
                  && record.habitId === input.habitId
                  && record.date === input.date,
              )
            : undefined)
          ?? findActiveHabitRecord(records, input.habitId, input.date)
          ?? [...records]
            .reverse()
            .find(
              (record) => record.habitId === input.habitId && record.date === input.date,
            );

        const isReusingDeleted = Boolean(existing?.deletedAt);
        const completed = isHabitGoalReached(
          safeValue,
          normalizeHabitGoal(habit.goal, habit.type),
        );
        const record: HabitRecord = existing
          ? {
              ...existing,
              habitId: input.habitId,
              date: input.date,
              value: safeValue,
              completed,
              note: isReusingDeleted
                ? input.note
                : (input.note !== undefined ? input.note : existing.note),
              createdAt: isReusingDeleted ? nowIso : (existing.createdAt ?? nowIso),
              updatedAt: nowIso,
              deletedAt: null,
            }
          : {
              id: sanitizedInputId && !records.some((item) => item.id === sanitizedInputId)
                ? sanitizedInputId
                : uuidv4(),
              habitId: input.habitId,
              date: input.date,
              value: safeValue,
              completed,
              note: input.note,
              createdAt: nowIso,
              updatedAt: nowIso,
              deletedAt: null,
            };

        const mappedRecords = records.map((item) => {
          if (existing && item.id === existing.id) {
            return record;
          }
          if (
            !item.deletedAt
            && item.habitId === input.habitId
            && item.date === input.date
            && item.id !== record.id
          ) {
            return {
              ...item,
              updatedAt: nowIso,
              deletedAt: nowIso,
            };
          }
          return item;
        });
        const nextRecords = existing ? mappedRecords : [...mappedRecords, record];

        await repository.writeHabitRecords(nextRecords);

        return {
          record,
          records: nextRecords,
        };
      }),
    incrementHabitRecord: (input, nowIso = new Date().toISOString()) =>
      enqueueCollectionOp('habitRecords', async () => {
        if (!deps.habitRepository) {
          invalidateRawDbSnapshot();
        }
        if (typeof input.delta !== 'number' || !Number.isFinite(input.delta)) {
          throw new Error('习惯增量数值无效');
        }
        if (Math.abs(input.delta) > MAX_SAFE_PROGRESS_VALUE) {
          throw new Error('习惯增量数值超出允许范围');
        }
        if (!isValidCalendarDate(input.date)) {
          throw new Error('打卡日期格式无效');
        }
        const dayStartHour = await readDayStartHour();
        const logicalToday = formatLogicalDate(nowIso, dayStartHour);
        if (input.date > logicalToday) {
          throw new Error('未来日期不可打卡');
        }
        const [habits, records] = await Promise.all([
          repository.readHabits(),
          repository.readHabitRecords(),
        ]);
        const habit = habits.find((item) => item.id === input.habitId);
        if (!habit || !isActiveHabit(habit)) {
          throw new Error('该习惯不存在或已归档删除');
        }
        const activeExisting = findActiveHabitRecord(records, input.habitId, input.date);
        const fallbackExisting = activeExisting
          ?? [...records]
            .reverse()
            .find(
              (record) => record.habitId === input.habitId && record.date === input.date,
            );
        const baseValue =
          activeExisting && typeof activeExisting.value === 'number' && Number.isFinite(activeExisting.value)
            ? Math.max(0, activeExisting.value)
            : 0;
        const nextValue = normalizeHabitNumericValue(Math.max(0, baseValue + input.delta));
        if (!Number.isFinite(nextValue) || nextValue > MAX_SAFE_PROGRESS_VALUE) {
          throw new Error('习惯增量数值超出允许范围');
        }
        const isReusingDeleted = Boolean(fallbackExisting?.deletedAt);
        const completed = isHabitGoalReached(
          nextValue,
          normalizeHabitGoal(habit.goal, habit.type),
        );
        const record: HabitRecord = fallbackExisting
          ? {
              ...fallbackExisting,
              habitId: input.habitId,
              date: input.date,
              value: nextValue,
              completed,
              note: isReusingDeleted
                ? input.note
                : (input.note !== undefined ? input.note : fallbackExisting.note),
              createdAt: isReusingDeleted ? nowIso : (fallbackExisting.createdAt ?? nowIso),
              updatedAt: nowIso,
              deletedAt: null,
            }
          : {
              id: uuidv4(),
              habitId: input.habitId,
              date: input.date,
              value: nextValue,
              completed,
              note: input.note,
              createdAt: nowIso,
              updatedAt: nowIso,
              deletedAt: null,
            };

        const mappedRecords = records.map((item) => {
          if (fallbackExisting && item.id === fallbackExisting.id) {
            return record;
          }
          if (
            !item.deletedAt
            && item.habitId === input.habitId
            && item.date === input.date
            && item.id !== record.id
          ) {
            return {
              ...item,
              updatedAt: nowIso,
              deletedAt: nowIso,
            };
          }
          return item;
        });
        const nextRecords = fallbackExisting ? mappedRecords : [...mappedRecords, record];

        await repository.writeHabitRecords(nextRecords);

        return {
          record,
          records: nextRecords,
        };
      }),
    softDeleteHabitRecord: (recordId, nowIso = new Date().toISOString()) =>
      enqueueCollectionOp('habitRecords', async () => {
        if (!deps.habitRepository) {
          invalidateRawDbSnapshot();
        }
        const records = await repository.readHabitRecords();
        let changed = false;
        let deletedRecord: HabitRecord | undefined;

        const nextRecords = records.map((record) => {
          if (record.id !== recordId || record.deletedAt) {
            return record;
          }

          changed = true;
          deletedRecord = {
            ...record,
            updatedAt: nowIso,
            deletedAt: nowIso,
          };
          return deletedRecord;
        });

        if (changed) {
          await repository.writeHabitRecords(nextRecords);
        }

        return {
          changed,
          record: deletedRecord,
          records: changed ? nextRecords : records,
        };
      }),
    saveHabit: (habit, nowIso = new Date().toISOString(), options) =>
      enqueueCollectionsOp(['habits', 'habitRecords'], async () => {
        const MAX_CONFLICT_ATTEMPTS = 3;
        const useAtomicWrite =
          !deps.habitRepository
          && !deps.appRepo
          && typeof window !== 'undefined'
          && typeof window.electronAPI?.dbWrite === 'function'
          && typeof appRepository.writeCollections === 'function';

        const computeNextHabitRecords = (
          existingHabit: Habit | undefined,
          normalizedHabit: Habit,
          records: HabitRecord[],
          dayStartHour: number,
        ): HabitRecord[] | undefined => {
          const goalOrTypeChanged = Boolean(
            existingHabit
            && !normalizedHabit.deletedAt
            && !normalizedHabit.archived
            && (
              normalizeHabitGoal(existingHabit.goal, existingHabit.type) !== normalizedHabit.goal
              || existingHabit.type !== normalizedHabit.type
            ),
          );
          if (!goalOrTypeChanged) {
            return undefined;
          }
          const logicalToday = formatLogicalDate(nowIso, dayStartHour);
          let recordsChanged = false;
          const nextRecords = records.map((record) => {
            if (
              record.habitId !== normalizedHabit.id
              || record.date !== logicalToday
              || record.deletedAt
            ) {
              return record;
            }
            const safeValue =
              typeof record.value === 'number' && Number.isFinite(record.value)
                ? normalizeHabitNumericValue(Math.max(0, record.value))
                : 0;
            const nextCompleted = isHabitGoalReached(safeValue, normalizedHabit.goal);
            if (record.completed === nextCompleted) {
              return record;
            }
            recordsChanged = true;
            return {
              ...record,
              completed: nextCompleted,
              updatedAt: nowIso,
            };
          });
          return recordsChanged ? nextRecords : undefined;
        };

        if (useAtomicWrite) {
          for (let attempt = 0; attempt < MAX_CONFLICT_ATTEMPTS; attempt += 1) {
            invalidateRawDbSnapshot();
            const [snapshot, genSnap] = await Promise.all([
              appRepository.readSnapshot(),
              typeof window !== 'undefined' ? window.electronAPI?.dbGetGenerations?.() : undefined,
            ]);
            const habits = Array.isArray(snapshot.habits) ? snapshot.habits : [];
            const existingHabit = habits.find((item) => item.id === habit.id);
            if (
              options?.rejectIfDeleted
              && (!existingHabit || existingHabit.deletedAt || existingHabit.archived)
            ) {
              throw new Error('该习惯已被删除或归档');
            }
            const resolvedType = habit.type ?? existingHabit?.type;
            if (
              resolvedType !== 'boolean'
              && typeof habit.goal === 'number'
            ) {
              if (!Number.isFinite(habit.goal) || habit.goal > MAX_SAFE_PROGRESS_VALUE) {
                throw new Error('习惯目标数值超出允许范围');
              }
              if (normalizeHabitNumericValue(habit.goal) < MIN_HABIT_GOAL) {
                throw new Error(`目标数值不能小于 ${MIN_HABIT_GOAL}`);
              }
            }
            const normalizedHabit = normalizeHabitForSave(habit, nowIso, existingHabit);
            const created = !existingHabit;
            const nextHabits = existingHabit
              ? habits.map((item) => (item.id === normalizedHabit.id ? normalizedHabit : item))
              : [...habits, normalizedHabit];

            const dayStartHour = normalizeDayStartHour(snapshot?.settings?.schedule?.dayStartHour);
            const records = Array.isArray(snapshot.habitRecords) ? snapshot.habitRecords : [];
            const updatedRecords = computeNextHabitRecords(
              existingHabit,
              normalizedHabit,
              records,
              dayStartHour,
            );

            const patch: Partial<DBData> = {
              habits: nextHabits,
              ...(updatedRecords ? { habitRecords: updatedRecords } : {}),
            };
            const expectedGenerations: Partial<Record<keyof DBData, number>> = {};
            for (const key of Object.keys(patch) as Array<keyof DBData>) {
              const gen = genSnap?.collectionGenerations?.[key];
              if (typeof gen === 'number') {
                expectedGenerations[key] = gen;
              }
            }

            try {
              await appRepository.writeCollections!(patch, {
                ...(Object.keys(expectedGenerations).length > 0 ? { expectedGenerations } : {}),
                conflictMode: 'reject',
              });
              return {
                habit: normalizedHabit,
                habits: nextHabits,
                created,
                ...(updatedRecords ? { records: updatedRecords } : {}),
              };
            } catch (error) {
              if (isDBGenerationConflictError(error) && attempt + 1 < MAX_CONFLICT_ATTEMPTS) {
                continue;
              }
              throw error;
            }
          }
          throw new Error('Failed to save habit after conflict retries');
        }

        if (!deps.habitRepository) {
          invalidateRawDbSnapshot();
        }
        const habits = await repository.readHabits();
        const existingHabit = habits.find((item) => item.id === habit.id);
        if (
          options?.rejectIfDeleted
          && (!existingHabit || existingHabit.deletedAt || existingHabit.archived)
        ) {
          throw new Error('该习惯已被删除或归档');
        }
        const resolvedType = habit.type ?? existingHabit?.type;
        if (
          resolvedType !== 'boolean'
          && typeof habit.goal === 'number'
        ) {
          if (!Number.isFinite(habit.goal) || habit.goal > MAX_SAFE_PROGRESS_VALUE) {
            throw new Error('习惯目标数值超出允许范围');
          }
          if (normalizeHabitNumericValue(habit.goal) < MIN_HABIT_GOAL) {
            throw new Error(`目标数值不能小于 ${MIN_HABIT_GOAL}`);
          }
        }
        const normalizedHabit = normalizeHabitForSave(habit, nowIso, existingHabit);
        const created = !existingHabit;
        const nextHabits = existingHabit
          ? habits.map((item) => (item.id === normalizedHabit.id ? normalizedHabit : item))
          : [...habits, normalizedHabit];

        await repository.writeHabits(nextHabits);

        let updatedRecords: HabitRecord[] | undefined;
        const goalOrTypeChanged = Boolean(
          existingHabit
          && !normalizedHabit.deletedAt
          && !normalizedHabit.archived
          && (
            normalizeHabitGoal(existingHabit.goal, existingHabit.type) !== normalizedHabit.goal
            || existingHabit.type !== normalizedHabit.type
          ),
        );

        if (goalOrTypeChanged) {
          const dayStartHour = await readDayStartHour();
          const records = await repository.readHabitRecords();
          const nextRecords = computeNextHabitRecords(
            existingHabit,
            normalizedHabit,
            records,
            dayStartHour,
          );
          if (nextRecords) {
            try {
              await repository.writeHabitRecords(nextRecords);
              updatedRecords = nextRecords;
            } catch (error) {
              await repository.writeHabits(habits).catch(() => undefined);
              throw error;
            }
          }
        }

        return {
          habit: normalizedHabit,
          habits: nextHabits,
          created,
          ...(updatedRecords ? { records: updatedRecords } : {}),
        };
      }),
    archiveHabit: (habitId, nowIso = new Date().toISOString()) =>
      enqueueCollectionOp('habits', async () => {
        if (!deps.habitRepository) {
          invalidateRawDbSnapshot();
        }
        const habits = await repository.readHabits();
        let changed = false;
        let archivedHabit: Habit | undefined;

        const nextHabits = habits.map((habit) => {
          if (habit.id !== habitId) {
            return habit;
          }

          archivedHabit =
            habit.archived && habit.deletedAt
              ? habit
              : {
                  ...habit,
                  archived: true,
                  updatedAt: nowIso,
                  deletedAt: nowIso,
                };

          changed = !(habit.archived && habit.deletedAt);
          return archivedHabit;
        });

        if (changed) {
          await repository.writeHabits(nextHabits);
        }

        return {
          changed,
          habit: archivedHabit,
          habits: changed ? nextHabits : habits,
        };
      }),
  };
};

const defaultHabitCommands = createHabitCommands();

export const upsertHabitRecord = defaultHabitCommands.upsertHabitRecord;
export const incrementHabitRecord = defaultHabitCommands.incrementHabitRecord;
export const softDeleteHabitRecord = defaultHabitCommands.softDeleteHabitRecord;
export const saveHabit = defaultHabitCommands.saveHabit;
export const archiveHabit = defaultHabitCommands.archiveHabit;
