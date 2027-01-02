import { randomUUID } from 'node:crypto';
import dayjs from 'dayjs';
import {
  computeFocusMutationDraft,
  createFocusCommands,
  materializeFocusLogs,
  removeFocusSessionLogs,
  replaceFocusSessionLogs,
  type DeleteFocusSessionOptions,
  type FocusCommands,
  type FocusDeleteScope,
  type FocusSessionWriteOptions,
} from '../src/commands/focus';
import type { AppRepository } from '../src/repositories/appRepository';
import type { FocusRepository } from '../src/repositories/focusRepository';
import type { HabitRepository } from '../src/repositories/habitRepository';
import type { ProgressRepository } from '../src/repositories/progressRepository';
import type { TaskRepository } from '../src/repositories/taskRepository';
import type { FocusActiveSegment } from '../src/shared/focusSessionTypes';
import type { DBData, FocusLog, HabitRecord, ProgressRecord, Task } from '../src/types';
import {
  MAX_FOCUS_LOG_SLICES,
  MAX_FOCUS_SESSION_DURATION_MINUTES,
  MAX_FOCUS_SPAN_MS,
} from '../src/utils/focusLogSplit';
import {
  formatLogicalDate,
  isValidCalendarDate,
  normalizeDayStartHour,
  parseHourMinute,
  resolveLogicalDate,
  resolveLogicalDateTime,
} from '../src/utils/logicalDate';
import { broadcastDBUpdated, enqueueMainDBWrite, getMainDB, mutateMainDB } from './db';
import type { FocusStopMutationReceipt } from './focusSessionRuntime';

export type MainProcessFocusPersistInput = Omit<FocusLog, 'id'> & {
  segments?: FocusActiveSegment[];
  startAtMs?: number;
  endAtMs?: number;
};

export interface MainProcessFocusSessionWriteOptions extends FocusSessionWriteOptions {
  externalBatchId?: string;
}

export interface MainProcessFocusSessionCommands extends Omit<FocusCommands, 'addFocusSession'> {
  addFocusSession: (
    log: MainProcessFocusPersistInput,
    writeOptions?: MainProcessFocusSessionWriteOptions,
  ) => Promise<FocusStopMutationReceipt | void>;
}

export interface MainProcessFocusCommandOptions {
  createId?: () => string;
  now?: () => string;
  getDayStartHour?: () => number;
  deferFocusPersistence?: boolean | ((writeOptions?: MainProcessFocusSessionWriteOptions) => boolean);
  onDeferFocusSession?: (log: MainProcessFocusPersistInput) => Promise<void> | void;
  assertCanMutate?: (channel: string) => void;
  bypassExternalWriteLeaseGuard?: boolean;
}

export type FocusLogMutateRequest =
  | {
      action: 'add';
      log: MainProcessFocusPersistInput;
      options?: FocusSessionWriteOptions;
    }
  | {
      action: 'replace';
      recordId: string;
      log: Omit<FocusLog, 'id'>;
      options?: FocusSessionWriteOptions;
    }
  | {
      action: 'delete';
      recordId: string;
      scope?: FocusDeleteScope;
    }
  | {
      action: 'restore';
      logs: FocusLog[];
    };

export type FocusLogMutateResult =
  | { action: 'add'; ok: true }
  | { action: 'replace'; ok: true; changed: boolean }
  | { action: 'delete'; ok: true }
  | { action: 'restore'; ok: true };

const MS_PER_MINUTE = 60 * 1000;
const MS_PER_DAY = 24 * 60 * 60 * 1000;
const MAX_SINGLE_SLICE_MINUTES = 1439;
const MAX_FOCUS_SEGMENTS = 500;
const MAX_SUBDIVIDE_DEPTH = 16;

const MAX_SAFE_DATE_EPOCH_MS = 8_640_000_000_000_000;

const isValidEpochMs = (value: unknown): value is number => {
  if (
    typeof value !== 'number'
    || !Number.isFinite(value)
    || Math.abs(value) > MAX_SAFE_DATE_EPOCH_MS
  ) {
    return false;
  }
  const date = new Date(value);
  const year = date.getUTCFullYear();
  return Number.isFinite(date.getTime()) && year >= 1 && year <= 9999 && dayjs(value).isValid();
};

const pickAllowedFocusLogFields = (raw: FocusLog, restoredAt: string): FocusLog => {
  const clean: FocusLog = {
    id: raw.id,
    date: raw.date,
    startTime: raw.startTime,
    endTime: raw.endTime,
    duration: raw.duration,
    tag: raw.tag,
    updatedAt: restoredAt,
    deletedAt: null,
  };
  if (typeof raw.taskId === 'string') clean.taskId = raw.taskId;
  if (typeof raw.habitId === 'string') clean.habitId = raw.habitId;
  if (typeof raw.sessionId === 'string') clean.sessionId = raw.sessionId;
  if (typeof raw.content === 'string') clean.content = raw.content;
  if (typeof raw.isConcurrent === 'boolean') clean.isConcurrent = raw.isConcurrent;
  if (typeof raw.createdAt === 'string') clean.createdAt = raw.createdAt;
  return clean;
};

interface RawActiveSlice {
  startMs: number;
  endMs: number;
  durationMs: number;
  minutes: number;
}

const shouldSubdivideLongSlice = (startMs: number, endMs: number): boolean => {
  const durationMs = endMs - startMs;
  if (durationMs >= MS_PER_DAY - MS_PER_MINUTE) {
    return true;
  }
  return (
    durationMs >= 12 * 60 * 60 * 1000
    && dayjs(startMs).format('HH:mm') === dayjs(endMs).format('HH:mm')
  );
};

const pushNormalizedLogicalDayRawSlices = (
  slices: RawActiveSlice[],
  startMs: number,
  endMs: number,
) => {
  if (endMs <= startMs) {
    return;
  }
  if (shouldSubdivideLongSlice(startMs, endMs)) {
    const rawMidMs = Math.floor((startMs + endMs) / 2);
    const alignedMidMs = Math.floor(rawMidMs / MS_PER_MINUTE) * MS_PER_MINUTE;
    const midMs = alignedMidMs > startMs && alignedMidMs < endMs ? alignedMidMs : rawMidMs;
    if (midMs > startMs && midMs < endMs) {
      slices.push({
        startMs,
        endMs: midMs,
        durationMs: midMs - startMs,
        minutes: 0,
      });
      slices.push({
        startMs: midMs,
        endMs,
        durationMs: endMs - midMs,
        minutes: 0,
      });
      return;
    }
  }
  slices.push({
    startMs,
    endMs,
    durationMs: endMs - startMs,
    minutes: 0,
  });
};

const normalizeAllocatedSliceBounds = (
  slice: RawActiveSlice,
  safeHour: number,
  depth = 0,
): RawActiveSlice[] => {
  const targetMinutes = Math.max(1, Math.min(MAX_FOCUS_SESSION_DURATION_MINUTES, Math.round(slice.minutes)));

  if (depth >= MAX_SUBDIVIDE_DEPTH) {
    return [{ ...slice, minutes: Math.min(MAX_SINGLE_SLICE_MINUTES, targetMinutes) }];
  }

  // If allocated minutes somehow still exceed the 1439-minute single-record ceiling,
  // subdivide into two valid slices inside the same logical day.
  if (targetMinutes > MAX_SINGLE_SLICE_MINUTES) {
    const firstMinutes = Math.floor(targetMinutes / 2);
    const secondMinutes = targetMinutes - firstMinutes;
    const rawMidMs = Math.floor((slice.startMs + slice.endMs) / 2);
    const alignedMidMs = Math.floor(rawMidMs / MS_PER_MINUTE) * MS_PER_MINUTE;
    const midMs = alignedMidMs > slice.startMs && alignedMidMs < slice.endMs
      ? alignedMidMs
      : slice.startMs + Math.max(MS_PER_MINUTE, Math.floor((slice.endMs - slice.startMs) / 2));
    return [
      ...normalizeAllocatedSliceBounds(
        { startMs: slice.startMs, endMs: midMs, durationMs: Math.max(0, midMs - slice.startMs), minutes: firstMinutes },
        safeHour,
        depth + 1,
      ),
      ...normalizeAllocatedSliceBounds(
        { startMs: midMs, endMs: slice.endMs, durationMs: Math.max(0, slice.endMs - midMs), minutes: secondMinutes },
        safeHour,
        depth + 1,
      ),
    ];
  }

  const logicalDay = resolveLogicalDate(slice.startMs, safeHour);
  const logicalDayStart = logicalDay.hour(safeHour).minute(0).second(0).millisecond(0);
  const logicalDayEnd = logicalDayStart.add(1, 'day');

  let startFloor = dayjs(slice.startMs).startOf('minute');
  let endFloor = dayjs(slice.endMs).startOf('minute');
  const sameClockMinute = startFloor.format('HH:mm') === endFloor.format('HH:mm');
  const formattedSpanMinutes = endFloor.diff(startFloor, 'minute');

  if (sameClockMinute || formattedSpanMinutes < targetMinutes) {
    let adjustedEnd = startFloor.add(targetMinutes, 'minute');
    let adjustedStart = startFloor;
    if (adjustedEnd.isAfter(logicalDayEnd)) {
      adjustedEnd = logicalDayEnd;
      const pulledStart = adjustedEnd.subtract(targetMinutes, 'minute');
      adjustedStart = pulledStart.isBefore(logicalDayStart) ? logicalDayStart : pulledStart;
    }
    startFloor = adjustedStart;
    endFloor = adjustedEnd;
    return [
      {
        startMs: startFloor.valueOf(),
        endMs: endFloor.valueOf(),
        durationMs: Math.max(0, endFloor.valueOf() - startFloor.valueOf()),
        minutes: targetMinutes,
      },
    ];
  }

  return [{ ...slice, minutes: targetMinutes }];
};

const splitSegmentsIntoLogicalDaySlices = (
  segments: FocusActiveSegment[],
  totalDurationMinutes: number,
  dayStartHour: number,
): RawActiveSlice[] => {
  const safeHour = normalizeDayStartHour(dayStartHour);
  const rawSlices: RawActiveSlice[] = [];

  for (const segment of segments) {
    let cursorMs = segment.startMs;
    const endMs = segment.endMs;
    while (cursorMs < endMs) {
      const logicalDay = resolveLogicalDate(cursorMs, safeHour);
      const nextBoundaryMs = logicalDay
        .add(1, 'day')
        .hour(safeHour)
        .minute(0)
        .second(0)
        .millisecond(0)
        .valueOf();
      const sliceEndMs = nextBoundaryMs > cursorMs && nextBoundaryMs < endMs ? nextBoundaryMs : endMs;
      if (sliceEndMs <= cursorMs) {
        break;
      }
      pushNormalizedLogicalDayRawSlices(rawSlices, cursorMs, sliceEndMs);
      cursorMs = sliceEndMs;
    }
  }

  // 分段过多（> MAX_FOCUS_LOG_SLICES）时按逻辑日归并精确活跃毫秒，严禁提前截断丢弃后续天，也不让暂停空隙膨胀权重
  let slices: RawActiveSlice[] = rawSlices;
  if (rawSlices.length > MAX_FOCUS_LOG_SLICES) {
    const dayBuckets = new Map<string, { startMs: number; endMs: number; activeDurationMs: number }>();
    for (const slice of rawSlices) {
      const dayKey = formatLogicalDate(slice.startMs, safeHour);
      const existing = dayBuckets.get(dayKey);
      if (existing) {
        existing.startMs = Math.min(existing.startMs, slice.startMs);
        existing.endMs = Math.max(existing.endMs, slice.endMs);
        existing.activeDurationMs += slice.durationMs;
      } else {
        dayBuckets.set(dayKey, {
          startMs: slice.startMs,
          endMs: slice.endMs,
          activeDurationMs: slice.durationMs,
        });
      }
    }

    slices = [];
    const orderedBuckets = Array.from(dayBuckets.entries()).sort((a, b) => a[0].localeCompare(b[0]));
    for (const [, bucket] of orderedBuckets) {
      if (bucket.activeDurationMs <= 0 || bucket.endMs <= bucket.startMs) {
        continue;
      }
      if (shouldSubdivideLongSlice(bucket.startMs, bucket.endMs)) {
        const rawMidMs = Math.floor((bucket.startMs + bucket.endMs) / 2);
        const alignedMidMs = Math.floor(rawMidMs / MS_PER_MINUTE) * MS_PER_MINUTE;
        const midMs = alignedMidMs > bucket.startMs && alignedMidMs < bucket.endMs
          ? alignedMidMs
          : rawMidMs;
        if (midMs > bucket.startMs && midMs < bucket.endMs) {
          const firstDurationMs = Math.floor(bucket.activeDurationMs / 2);
          const secondDurationMs = bucket.activeDurationMs - firstDurationMs;
          if (firstDurationMs > 0) {
            slices.push({
              startMs: bucket.startMs,
              endMs: midMs,
              durationMs: firstDurationMs,
              minutes: 0,
            });
          }
          if (secondDurationMs > 0) {
            slices.push({
              startMs: midMs,
              endMs: bucket.endMs,
              durationMs: secondDurationMs,
              minutes: 0,
            });
          }
          continue;
        }
      }
      slices.push({
        startMs: bucket.startMs,
        endMs: bucket.endMs,
        durationMs: bucket.activeDurationMs,
        minutes: 0,
      });
    }
  }

  const totalMs = slices.reduce((sum, slice) => sum + slice.durationMs, 0);
  if (slices.length === 0 || totalMs <= 0) {
    return [];
  }

  const targetMinutes = Math.min(
    MAX_FOCUS_SESSION_DURATION_MINUTES,
    Math.max(1, Math.round(totalDurationMinutes)),
  );
  const remainders = slices.map((slice, index) => {
    const exact = (slice.durationMs / totalMs) * targetMinutes;
    const floored = Math.floor(exact);
    slice.minutes = floored;
    return { index, remainder: exact - floored };
  });
  let deficit = targetMinutes - slices.reduce((sum, slice) => sum + slice.minutes, 0);
  remainders.sort((a, b) => (b.remainder - a.remainder) || (a.index - b.index));
  for (let i = 0; i < remainders.length && deficit > 0; i += 1) {
    slices[remainders[i]!.index]!.minutes += 1;
    deficit -= 1;
  }

  return slices
    .filter((slice) => slice.minutes > 0)
    .flatMap((slice) => normalizeAllocatedSliceBounds(slice, safeHour));
};

const sanitizePersistedFocusLogs = (
  logs: FocusLog[],
  dayStartHour: number,
  createId: () => string,
  depth = 0,
): FocusLog[] => {
  const safeHour = normalizeDayStartHour(dayStartHour);
  const sanitized: FocusLog[] = [];

  for (const log of logs) {
    if (!Number.isFinite(log.duration) || log.duration <= 0) {
      sanitized.push(log);
      continue;
    }

    const startAt = resolveLogicalDateTime(log.date, log.startTime, safeHour, 'logical');
    if (!startAt.isValid()) {
      sanitized.push(log);
      continue;
    }

    const logicalDayStart = resolveLogicalDate(startAt, safeHour)
      .hour(safeHour)
      .minute(0)
      .second(0)
      .millisecond(0);
    const logicalDayEnd = logicalDayStart.add(1, 'day');

    if (log.duration > MAX_SINGLE_SLICE_MINUTES) {
      if (depth >= MAX_SUBDIVIDE_DEPTH) {
        const clampedMinutes = MAX_SINGLE_SLICE_MINUTES;
        const clampedEnd = startAt.add(clampedMinutes, 'minute');
        sanitized.push({
          ...log,
          startTime: startAt.format('HH:mm'),
          endTime: clampedEnd.format('HH:mm'),
          duration: clampedMinutes,
        });
        continue;
      }
      const totalMinutes = Math.min(MAX_FOCUS_SESSION_DURATION_MINUTES, Math.round(log.duration));
      const firstMinutes = Math.floor(totalMinutes / 2);
      const secondMinutes = totalMinutes - firstMinutes;
      const midAt = startAt.add(firstMinutes, 'minute');
      const endAt = midAt.add(secondMinutes, 'minute');
      const sessionId = log.sessionId || randomUUID();
      sanitized.push(
        ...sanitizePersistedFocusLogs(
          [
            {
              ...log,
              date: formatLogicalDate(startAt, safeHour),
              sessionId,
              startTime: startAt.format('HH:mm'),
              endTime: midAt.format('HH:mm'),
              duration: firstMinutes,
            },
            {
              ...log,
              id: createId(),
              date: formatLogicalDate(midAt, safeHour),
              sessionId,
              startTime: midAt.format('HH:mm'),
              endTime: endAt.format('HH:mm'),
              duration: secondMinutes,
            },
          ],
          safeHour,
          createId,
          depth + 1,
        ),
      );
      continue;
    }

    if (log.startTime === log.endTime) {
      const targetMinutes = Math.max(1, Math.min(MAX_SINGLE_SLICE_MINUTES, Math.round(log.duration)));
      let adjustedStart = startAt;
      let adjustedEnd = startAt.add(targetMinutes, 'minute');
      if (adjustedEnd.isAfter(logicalDayEnd)) {
        adjustedEnd = logicalDayEnd;
        const pulledStart = adjustedEnd.subtract(targetMinutes, 'minute');
        adjustedStart = pulledStart.isBefore(logicalDayStart) ? logicalDayStart : pulledStart;
      }
      sanitized.push({
        ...log,
        startTime: adjustedStart.format('HH:mm'),
        endTime: adjustedEnd.format('HH:mm'),
        duration: targetMinutes,
      });
      continue;
    }

    sanitized.push(log);
  }

  return sanitized;
};

const cloneDBValue = <T>(value: T): T => {
  if (value === undefined) return value;

  try {
    return structuredClone(value);
  } catch {
    return JSON.parse(JSON.stringify(value)) as T;
  }
};

const fallbackSerialQueue = (() => {
  let tail: Promise<unknown> = Promise.resolve();
  return <T>(task: () => Promise<T>): Promise<T> => {
    const run = tail.then(task, task);
    tail = run.catch(() => undefined);
    return run;
  };
})();

const runMainProcessMutation = async <T>(
  mutator: (draft: DBData) => { changedKeys: Array<keyof DBData>; result: T },
  options?: { channel?: string; bypassExternalWriteLeaseGuard?: boolean },
): Promise<T> => {
  if (typeof mutateMainDB === 'function') {
    try {
      return await mutateMainDB(mutator, {
        channel: options?.channel ?? 'focus-log:mutate',
        bypassExternalWriteLeaseGuard: options?.bypassExternalWriteLeaseGuard,
      });
    } catch (error) {
      if (!(error instanceof Error) || error.message !== 'Database has not been initialized') {
        throw error;
      }
      // Fall through only when tests inject a custom getMainDB() without initializing db.ts internals.
    }
  }

  const enqueue = typeof enqueueMainDBWrite === 'function' ? enqueueMainDBWrite : fallbackSerialQueue;
  return enqueue(async () => {
    const db = getMainDB();
    const draft = cloneDBValue(db.data);
    const { changedKeys, result } = mutator(draft);
    const previous = db.data;
    db.data = draft;

    try {
      await db.write();
    } catch (error) {
      db.data = previous;
      throw error;
    }

    if (typeof broadcastDBUpdated === 'function') {
      for (const key of new Set(changedKeys)) {
        broadcastDBUpdated(null, key, cloneDBValue(db.data[key]));
      }
    }

    return result;
  });
};

const createMainProcessAppRepository = (
  mutationOptions?: { bypassExternalWriteLeaseGuard?: boolean },
): AppRepository => ({
  readSnapshot: async () => cloneDBValue(getMainDB().data),
  readCollection: async <K extends keyof DBData>(key: K) => cloneDBValue(getMainDB().data[key]),
  writeCollection: async <K extends keyof DBData>(key: K, value: DBData[K]) =>
    runMainProcessMutation((draft) => {
      draft[key] = value;
      return {
        changedKeys: [key],
        result: cloneDBValue(draft),
      };
    }, mutationOptions),
  replaceSnapshot: async (snapshot: Partial<DBData>) =>
    runMainProcessMutation((draft) => {
      const changedKeys = Object.keys(snapshot) as Array<keyof DBData>;
      Object.assign(draft, snapshot);
      return {
        changedKeys,
        result: cloneDBValue(draft),
      };
    }, mutationOptions),
  updateCollection: async <K extends keyof DBData>(
    key: K,
    updater: (current: DBData[K], snapshot: DBData) => DBData[K],
  ) =>
    runMainProcessMutation((draft) => {
      const snapshotCopy = cloneDBValue(draft);
      draft[key] = updater(draft[key], snapshotCopy);
      return {
        changedKeys: [key],
        result: cloneDBValue(draft),
      };
    }, mutationOptions),
});

export const createMainProcessFocusSessionCommands = (
  options: MainProcessFocusCommandOptions = {},
): MainProcessFocusSessionCommands => {
  const mutationOptions = options.bypassExternalWriteLeaseGuard
    ? { bypassExternalWriteLeaseGuard: true }
    : undefined;
  const appRepo = createMainProcessAppRepository(mutationOptions);
  const focusRepo: Pick<FocusRepository, 'writeAll'> = {
    writeAll: async (logs: FocusLog[]) => {
      await appRepo.writeCollection('focusLogs', logs);
      return logs;
    },
  };
  const taskRepo: Pick<TaskRepository, 'writeAll'> = {
    writeAll: async (tasks: Task[]) => {
      await appRepo.writeCollection('tasks', tasks);
      return tasks;
    },
  };
  const progressRepo: Pick<ProgressRepository, 'writeAll'> = {
    writeAll: async (records: ProgressRecord[]) => {
      await appRepo.writeCollection('progressRecords', records);
      return records;
    },
  };
  const habitRepo: Pick<HabitRepository, 'writeHabitRecords'> = {
    writeHabitRecords: async (records: HabitRecord[]) => {
      await appRepo.writeCollection('habitRecords', records);
      return records;
    },
  };

  const getDayStartHour = options.getDayStartHour ?? (() => getMainDB().data.settings?.schedule?.dayStartHour ?? 0);
  const deps: Parameters<typeof createFocusCommands>[0] & { getDayStartHour?: () => number } = {
    appRepo,
    focusRepo,
    taskRepo,
    progressRepo,
    habitRepo,
    createId: options.createId,
    now: options.now,
    getDayStartHour,
  };

  const commands = createFocusCommands(deps);
  const shouldDeferPersistence = (writeOptions?: MainProcessFocusSessionWriteOptions): boolean => {
    if (typeof options.deferFocusPersistence === 'function') {
      return Boolean(options.deferFocusPersistence(writeOptions));
    }
    return Boolean(options.deferFocusPersistence);
  };

  const createId = options.createId ?? randomUUID;
  const now = options.now ?? (() => new Date().toISOString());
  const applyDraftToDB = (draft: DBData, result: ReturnType<typeof computeFocusMutationDraft>) => {
    draft.focusLogs = result.nextFocusLogs;
    draft.dailyStats = result.updatedDailyStats;
    if (result.updatedTasks && result.updatedProgressRecords) {
      draft.tasks = result.updatedTasks;
      draft.progressRecords = result.updatedProgressRecords;
    }
    if (result.updatedHabitRecords) {
      draft.habitRecords = result.updatedHabitRecords;
    }
    return {
      changedKeys: result.changedKeys,
      result: undefined,
    };
  };

  const buildFocusStopMutationReceipt = (
    createdLogs: readonly FocusLog[],
    previousTasksSnapshot: readonly Task[],
    previousProgressSnapshot: readonly ProgressRecord[],
    previousHabitsSnapshot: readonly HabitRecord[],
    mutation: ReturnType<typeof computeFocusMutationDraft>,
  ): FocusStopMutationReceipt => {
    const createdFocusLogIds = createdLogs.map((entry) => entry.id);
    const persistedDurationMinutes = createdLogs.reduce(
      (sum, entry) => sum + (Number.isFinite(entry.duration) ? Math.max(0, Math.round(entry.duration)) : 0),
      0,
    );
    const previousTasks: Task[] = [];
    if (mutation.updatedTasks) {
      const prevTaskById = new Map(previousTasksSnapshot.map((task) => [task.id, task]));
      for (const nextTask of mutation.updatedTasks) {
        const prevTask = prevTaskById.get(nextTask.id);
        if (prevTask && JSON.stringify(prevTask) !== JSON.stringify(nextTask)) {
          previousTasks.push(cloneDBValue(prevTask));
        }
      }
    }

    const createdProgressIds: string[] = [];
    const previousProgressRecords: ProgressRecord[] = [];
    if (mutation.updatedProgressRecords) {
      const prevProgressById = new Map(previousProgressSnapshot.map((rec) => [rec.id, rec]));
      const nextProgressById = new Map(mutation.updatedProgressRecords.map((rec) => [rec.id, rec]));
      for (const nextRec of mutation.updatedProgressRecords) {
        const prevRec = prevProgressById.get(nextRec.id);
        if (!prevRec) {
          createdProgressIds.push(nextRec.id);
        } else if (JSON.stringify(prevRec) !== JSON.stringify(nextRec)) {
          previousProgressRecords.push(cloneDBValue(prevRec));
        }
      }
      for (const prevRec of previousProgressSnapshot) {
        if (!nextProgressById.has(prevRec.id)) {
          previousProgressRecords.push(cloneDBValue(prevRec));
        }
      }
    }

    const createdHabitIds: string[] = [];
    const previousHabitRecords: HabitRecord[] = [];
    if (mutation.updatedHabitRecords) {
      const prevHabitById = new Map(previousHabitsSnapshot.map((rec) => [rec.id, rec]));
      const nextHabitById = new Map(mutation.updatedHabitRecords.map((rec) => [rec.id, rec]));
      for (const nextRec of mutation.updatedHabitRecords) {
        const prevRec = prevHabitById.get(nextRec.id);
        if (!prevRec) {
          createdHabitIds.push(nextRec.id);
        } else if (JSON.stringify(prevRec) !== JSON.stringify(nextRec)) {
          previousHabitRecords.push(cloneDBValue(prevRec));
        }
      }
      for (const prevRec of previousHabitsSnapshot) {
        if (!nextHabitById.has(prevRec.id)) {
          previousHabitRecords.push(cloneDBValue(prevRec));
        }
      }
    }

    return {
      createdFocusLogIds,
      persistedDurationMinutes,
      previousTasks,
      createdProgressIds,
      previousProgressRecords,
      createdHabitIds,
      previousHabitRecords,
    };
  };

  return {
    ...commands,
    addFocusSession: async (
      log: MainProcessFocusPersistInput,
      writeOptions?: MainProcessFocusSessionWriteOptions,
    ) => {
      if (options.onDeferFocusSession && shouldDeferPersistence(writeOptions)) {
        await options.onDeferFocusSession(cloneDBValue(log));
        return;
      }

      const {
        segments,
        startAtMs: payloadStartAtMs,
        endAtMs: payloadEndAtMs,
        ...baseLog
      } = log;
      const validSegments = Array.isArray(segments)
        ? segments.filter(
            (seg) =>
              seg
              && Number.isFinite(seg.startMs)
              && Number.isFinite(seg.endMs)
              && seg.endMs > seg.startMs,
          )
        : [];
      const sortedSegments = validSegments.sort((a, b) => a.startMs - b.startMs);
      const shouldSplitSegments = sortedSegments.length > 1
        || (sortedSegments.length === 1 && sortedSegments[0]!.endMs - sortedSegments[0]!.startMs >= MS_PER_DAY - MS_PER_MINUTE);

      return runMainProcessMutation((draft) => {
        const nowIso = now();
        const dayStartHour = normalizeDayStartHour(
          getDayStartHour() ?? draft.settings?.schedule?.dayStartHour,
        );
        const previousLogs = draft.focusLogs ?? [];
        const previousTasksSnapshot = draft.tasks ?? [];
        const previousProgressSnapshot = draft.progressRecords ?? [];
        const previousHabitsSnapshot = draft.habitRecords ?? [];
        const logsToInsert: FocusLog[] = [];
        const dateKind = writeOptions?.dateKind ?? 'physical';

        if (!shouldSplitSegments) {
          const singleSeg = sortedSegments.length === 1 ? sortedSegments[0] : undefined;
          const hasValidPayloadMsPair = (
            isValidEpochMs(payloadStartAtMs)
            && isValidEpochMs(payloadEndAtMs)
            && payloadEndAtMs >= payloadStartAtMs
          );
          // TM-07: 单段连续专注优先复用 segments 或 payload 透传的毫秒边界，向后兼容旧调用方 writeOptions
          const startAtMs = singleSeg
            ? singleSeg.startMs
            : (hasValidPayloadMsPair ? payloadStartAtMs : writeOptions?.startAtMs);
          const endAtMs = singleSeg
            ? singleSeg.endMs
            : (hasValidPayloadMsPair ? payloadEndAtMs : writeOptions?.endAtMs);
          logsToInsert.push(
            ...materializeFocusLogs(
              baseLog,
              nowIso,
              createId,
              {
                dayStartHour,
                dateKind,
                ...(startAtMs !== undefined ? { startAtMs } : {}),
                ...(endAtMs !== undefined ? { endAtMs } : {}),
              },
            ),
          );
        } else {
          const slices = splitSegmentsIntoLogicalDaySlices(
            sortedSegments,
            baseLog.duration,
            dayStartHour,
          );
          if (slices.length === 0) {
            logsToInsert.push(
              ...materializeFocusLogs(baseLog, nowIso, createId, {
                dayStartHour,
                dateKind,
              }),
            );
          } else {
            const sessionId = baseLog.sessionId || randomUUID();
            for (const slice of slices) {
              logsToInsert.push(
                ...materializeFocusLogs(
                  {
                    ...baseLog,
                    sessionId,
                    date: dayjs(slice.startMs).format('YYYY-MM-DD'),
                    startTime: dayjs(slice.startMs).format('HH:mm'),
                    endTime: dayjs(slice.endMs).format('HH:mm'),
                    duration: slice.minutes,
                  },
                  nowIso,
                  createId,
                  {
                    dayStartHour,
                    dateKind: 'physical',
                    startAtMs: slice.startMs,
                    endAtMs: slice.endMs,
                  },
                ),
              );
            }
          }
        }

        const sanitizedLogs = sanitizePersistedFocusLogs(logsToInsert, dayStartHour, createId);
        const nextFocusLogs = [...previousLogs, ...sanitizedLogs];
        const mutation = computeFocusMutationDraft(draft, nextFocusLogs, previousLogs, nowIso, createId);
        const receipt = buildFocusStopMutationReceipt(
          sanitizedLogs,
          previousTasksSnapshot,
          previousProgressSnapshot,
          previousHabitsSnapshot,
          mutation,
        );
        const applied = applyDraftToDB(draft, mutation);
        return {
          changedKeys: applied.changedKeys,
          result: receipt,
        };
      }, mutationOptions);
    },
    replaceFocusSession: async (recordId, log, writeOptions) => {
      return runMainProcessMutation((draft) => {
        const previousLogs = draft.focusLogs ?? [];
        const existingRecord = previousLogs.find((item) => item.id === recordId && !item.deletedAt);
        if (!existingRecord) {
          return { changedKeys: [], result: { changed: false } };
        }
        const nowIso = now();
        const dayStartHour = normalizeDayStartHour(
          getDayStartHour() ?? draft.settings?.schedule?.dayStartHour,
        );
        const {
          segments: _ignoredSegments,
          startAtMs: _ignoredStartAtMs,
          endAtMs: _ignoredEndAtMs,
          ...baseLog
        } = log as MainProcessFocusPersistInput;
        void _ignoredSegments;
        void _ignoredStartAtMs;
        void _ignoredEndAtMs;
        const resolvedSessionId = baseLog.sessionId || existingRecord.sessionId;
        const logsToInsert = materializeFocusLogs(
          {
            ...baseLog,
            sessionId: resolvedSessionId,
          },
          nowIso,
          createId,
          {
            preserveFirstId: recordId,
            preserveCreatedAt: existingRecord.createdAt,
            dayStartHour,
            dateKind: writeOptions?.dateKind ?? 'logical',
            startAtMs: writeOptions?.startAtMs,
            endAtMs: writeOptions?.endAtMs,
          },
        );
        const sanitizedLogs = sanitizePersistedFocusLogs(logsToInsert, dayStartHour, createId);
        const nextFocusLogs = replaceFocusSessionLogs(
          previousLogs,
          recordId,
          sanitizedLogs,
          existingRecord.sessionId,
          createId,
        );
        const mutation = computeFocusMutationDraft(draft, nextFocusLogs, previousLogs, nowIso, createId);
        const applied = applyDraftToDB(draft, mutation);
        return {
          changedKeys: applied.changedKeys,
          result: { changed: applied.changedKeys.length > 0 },
        };
      }, mutationOptions);
    },
    deleteFocusSession: async (recordId, deleteOptions) => {
      const scope: FocusDeleteScope = deleteOptions?.scope === 'single' ? 'single' : 'session';
      await runMainProcessMutation((draft) => {
        const previousLogs = draft.focusLogs ?? [];
        const existingRecord = previousLogs.find((item) => item.id === recordId && !item.deletedAt);
        if (!existingRecord) {
          return { changedKeys: [], result: undefined };
        }
        const nowIso = now();
        const nextFocusLogs = removeFocusSessionLogs(previousLogs, existingRecord, recordId, nowIso, scope);
        const mutation = computeFocusMutationDraft(draft, nextFocusLogs, previousLogs, nowIso, createId);
        return applyDraftToDB(draft, mutation);
      }, mutationOptions);
    },
    restoreFocusSessions: async (logs) => {
      if (logs.length === 0) {
        return;
      }
      await runMainProcessMutation((draft) => {
        const previousLogs = draft.focusLogs ?? [];
        const snapshotById = new Map(logs.map((item) => [item.id, item]));
        const restoredAt = now();
        let changed = false;
        const nextFocusLogs = previousLogs.map((item) => {
          const snapshotLog = snapshotById.get(item.id);
          if (!snapshotLog || !item.deletedAt) {
            return item;
          }
          changed = true;
          return pickAllowedFocusLogFields(snapshotLog, restoredAt);
        });
        if (!changed) {
          return { changedKeys: [], result: undefined };
        }
        const mutation = computeFocusMutationDraft(draft, nextFocusLogs, previousLogs, restoredAt, createId);
        return applyDraftToDB(draft, mutation);
      }, mutationOptions);
    },
  };
};

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const assertValidWriteOptions = (raw: unknown): FocusSessionWriteOptions | undefined => {
  if (raw === undefined) return undefined;
  if (!isPlainObject(raw)) {
    throw new Error('专注写入选项格式无效');
  }
  if (raw.dateKind !== undefined && raw.dateKind !== 'physical' && raw.dateKind !== 'logical') {
    throw new Error('专注写入日期类型无效');
  }
  if (raw.startAtMs !== undefined && !isValidEpochMs(raw.startAtMs)) {
    throw new Error('专注开始时间戳无效');
  }
  if (raw.endAtMs !== undefined && !isValidEpochMs(raw.endAtMs)) {
    throw new Error('专注结束时间戳无效');
  }
  if (typeof raw.startAtMs === 'number' && typeof raw.endAtMs === 'number') {
    if (raw.endAtMs < raw.startAtMs) {
      throw new Error('专注结束时间戳不能早于开始时间戳');
    }
    if (raw.endAtMs - raw.startAtMs > MAX_FOCUS_SPAN_MS) {
      throw new Error('单次专注时间跨度不能超过 7 天');
    }
  }
  return raw as FocusSessionWriteOptions;
};

const assertValidFocusLogPayload = (raw: unknown): MainProcessFocusPersistInput => {
  if (!isPlainObject(raw)) {
    throw new Error('专注记录参数无效');
  }
  if (typeof raw.date !== 'string' || !isValidCalendarDate(raw.date)) {
    throw new Error('专注记录日期无效');
  }
  if (typeof raw.startTime !== 'string' || !parseHourMinute(raw.startTime, { allow24: false })) {
    throw new Error('专注开始时间无效');
  }
  if (typeof raw.endTime !== 'string' || !parseHourMinute(raw.endTime, { allow24: true })) {
    throw new Error('专注结束时间无效');
  }
  if (
    typeof raw.duration !== 'number'
    || !Number.isInteger(raw.duration)
    || raw.duration < 1
    || raw.duration > MAX_FOCUS_SESSION_DURATION_MINUTES
  ) {
    throw new Error('专注时长无效');
  }
  if (typeof raw.tag !== 'string') {
    throw new Error('专注标签无效');
  }
  const trimmedTag = raw.tag.trim();
  if (!trimmedTag) {
    throw new Error('专注内容不能为空');
  }
  if (Array.from(trimmedTag).length > 200) {
    throw new Error('专注内容不能超过 200 个字符');
  }
  if (raw.content !== undefined && typeof raw.content !== 'string') {
    throw new Error('专注笔记内容格式无效');
  }
  if (raw.taskId !== undefined && typeof raw.taskId !== 'string') {
    throw new Error('专注关联任务 ID 格式无效');
  }
  if (raw.habitId !== undefined && typeof raw.habitId !== 'string') {
    throw new Error('专注关联习惯 ID 格式无效');
  }
  if (raw.sessionId !== undefined && typeof raw.sessionId !== 'string') {
    throw new Error('专注会话 ID 格式无效');
  }
  if (raw.isConcurrent !== undefined && typeof raw.isConcurrent !== 'boolean') {
    throw new Error('专注并发标记格式无效');
  }
  if (raw.startAtMs !== undefined && !isValidEpochMs(raw.startAtMs)) {
    throw new Error('专注开始时间戳无效');
  }
  if (raw.endAtMs !== undefined && !isValidEpochMs(raw.endAtMs)) {
    throw new Error('专注结束时间戳无效');
  }
  if (typeof raw.startAtMs === 'number' && typeof raw.endAtMs === 'number') {
    if (raw.endAtMs < raw.startAtMs) {
      throw new Error('专注结束时间戳不能早于开始时间戳');
    }
    if (raw.endAtMs - raw.startAtMs > MAX_FOCUS_SPAN_MS) {
      throw new Error('单次专注时间跨度不能超过 7 天');
    }
  }
  if (raw.segments !== undefined) {
    if (!Array.isArray(raw.segments)) {
      throw new Error('专注分段格式无效');
    }
    if (raw.segments.length > MAX_FOCUS_SEGMENTS) {
      throw new Error('专注分段数量超出上限');
    }
    let totalSegmentMs = 0;
    let minStartMs = Number.POSITIVE_INFINITY;
    let maxEndMs = Number.NEGATIVE_INFINITY;
    for (const seg of raw.segments) {
      if (
        !isPlainObject(seg)
        || !isValidEpochMs(seg.startMs)
        || !isValidEpochMs(seg.endMs)
        || seg.endMs <= seg.startMs
      ) {
        throw new Error('专注分段时间戳无效');
      }
      const segSpanMs = seg.endMs - seg.startMs;
      if (segSpanMs > MAX_FOCUS_SPAN_MS) {
        throw new Error('单个专注分段跨度不能超过 7 天');
      }
      if (seg.startMs < minStartMs) minStartMs = seg.startMs;
      if (seg.endMs > maxEndMs) maxEndMs = seg.endMs;
      totalSegmentMs += segSpanMs;
      if (totalSegmentMs > MAX_FOCUS_SPAN_MS || maxEndMs - minStartMs > MAX_FOCUS_SPAN_MS) {
        throw new Error('专注分段总跨度不能超过 7 天');
      }
    }
  }
  return raw as unknown as MainProcessFocusPersistInput;
};

export const validateFocusLogMutateRequest = (raw: unknown): FocusLogMutateRequest => {
  if (!isPlainObject(raw) || typeof raw.action !== 'string') {
    throw new Error('focus-log:mutate 请求格式无效');
  }

  switch (raw.action) {
    case 'add':
      return {
        action: 'add',
        log: assertValidFocusLogPayload(raw.log),
        options: assertValidWriteOptions(raw.options),
      };
    case 'replace':
      if (typeof raw.recordId !== 'string' || !raw.recordId.trim()) {
        throw new Error('replace 操作缺少有效的 recordId');
      }
      return {
        action: 'replace',
        recordId: raw.recordId,
        log: assertValidFocusLogPayload(raw.log),
        options: assertValidWriteOptions(raw.options),
      };
    case 'delete':
      if (typeof raw.recordId !== 'string' || !raw.recordId.trim()) {
        throw new Error('delete 操作缺少有效的 recordId');
      }
      if (raw.scope !== undefined && raw.scope !== 'single' && raw.scope !== 'session') {
        throw new Error('delete 操作的 scope 无效');
      }
      return {
        action: 'delete',
        recordId: raw.recordId,
        ...(raw.scope !== undefined ? { scope: raw.scope } : {}),
      };
    case 'restore':
      if (!Array.isArray(raw.logs)) {
        throw new Error('restore 操作缺少有效的 logs 数组');
      }
      for (const item of raw.logs) {
        if (!isPlainObject(item) || typeof item.id !== 'string' || !item.id.trim()) {
          throw new Error('restore 操作包含无效的专注记录项');
        }
        assertValidFocusLogPayload(item);
      }
      return {
        action: 'restore',
        logs: raw.logs as FocusLog[],
      };
    default:
      throw new Error(`未知的 focus-log:mutate 操作类型：${String(raw.action)}`);
  }
};

export const executeFocusLogMutate = async (
  rawRequest: FocusLogMutateRequest,
  options: MainProcessFocusCommandOptions = {},
): Promise<FocusLogMutateResult> => {
  const request = validateFocusLogMutateRequest(rawRequest);
  options.assertCanMutate?.('focus-log:mutate');
  const commands = createMainProcessFocusSessionCommands(options);

  switch (request.action) {
    case 'add':
      await commands.addFocusSession(request.log, request.options);
      return { action: 'add', ok: true };
    case 'replace': {
      const outcome = await commands.replaceFocusSession(request.recordId, request.log, request.options);
      return { action: 'replace', ok: true, changed: outcome.changed };
    }
    case 'delete':
      await commands.deleteFocusSession(
        request.recordId,
        request.scope ? { scope: request.scope } : undefined,
      );
      return { action: 'delete', ok: true };
    case 'restore':
      await commands.restoreFocusSessions(request.logs);
      return { action: 'restore', ok: true };
  }
};

export const addFocusSessionAtomic = async (
  log: MainProcessFocusPersistInput,
  writeOptions?: FocusSessionWriteOptions,
  options: MainProcessFocusCommandOptions = {},
): Promise<void> => {
  options.assertCanMutate?.('focus-log:mutate');
  await createMainProcessFocusSessionCommands(options).addFocusSession(log, writeOptions);
};

export const replaceFocusSessionAtomic = async (
  recordId: string,
  log: Omit<FocusLog, 'id'>,
  writeOptions?: FocusSessionWriteOptions,
  options: MainProcessFocusCommandOptions = {},
): Promise<{ changed: boolean }> => {
  options.assertCanMutate?.('focus-log:mutate');
  return createMainProcessFocusSessionCommands(options).replaceFocusSession(recordId, log, writeOptions);
};

export const deleteFocusSessionAtomic = async (
  recordId: string,
  options: MainProcessFocusCommandOptions = {},
  deleteOptions?: DeleteFocusSessionOptions,
): Promise<void> => {
  options.assertCanMutate?.('focus-log:mutate');
  await createMainProcessFocusSessionCommands(options).deleteFocusSession(recordId, deleteOptions);
};

export const restoreFocusSessionsAtomic = async (
  logs: FocusLog[],
  options: MainProcessFocusCommandOptions = {},
): Promise<void> => {
  options.assertCanMutate?.('focus-log:mutate');
  await createMainProcessFocusSessionCommands(options).restoreFocusSessions(logs);
};
