import { randomUUID } from 'node:crypto';
import dayjs from 'dayjs';
import {
  computeFocusMutationDraft,
  createFocusCommands,
  materializeFocusLogs,
  removeFocusSessionLogs,
  replaceFocusSessionLogs,
  type FocusCommands,
} from '../src/commands/focus';
import type { AppRepository } from '../src/repositories/appRepository';
import type { FocusRepository } from '../src/repositories/focusRepository';
import type { HabitRepository } from '../src/repositories/habitRepository';
import type { ProgressRepository } from '../src/repositories/progressRepository';
import type { TaskRepository } from '../src/repositories/taskRepository';
import type { FocusActiveSegment } from '../src/shared/focusSessionTypes';
import type { DBData, FocusLog, HabitRecord, ProgressRecord, Task } from '../src/types';
import { normalizeDayStartHour, resolveLogicalDate } from '../src/utils/logicalDate';
import { broadcastDBUpdated, enqueueMainDBWrite, getMainDB, mutateMainDB } from './db';

export type MainProcessFocusPersistInput = Omit<FocusLog, 'id'> & {
  segments?: FocusActiveSegment[];
};

export interface MainProcessFocusSessionCommands extends Omit<FocusCommands, 'addFocusSession'> {
  addFocusSession: (log: MainProcessFocusPersistInput) => Promise<void>;
}

export interface MainProcessFocusCommandOptions {
  createId?: () => string;
  now?: () => string;
  getDayStartHour?: () => number;
  deferFocusPersistence?: boolean | (() => boolean);
  onDeferFocusSession?: (log: MainProcessFocusPersistInput) => Promise<void> | void;
}

const MS_PER_DAY = 24 * 60 * 60 * 1000;

interface RawActiveSlice {
  startMs: number;
  endMs: number;
  durationMs: number;
  minutes: number;
}

const splitSegmentsIntoLogicalDaySlices = (
  segments: FocusActiveSegment[],
  totalDurationMinutes: number,
  dayStartHour: number,
): RawActiveSlice[] => {
  const safeHour = normalizeDayStartHour(dayStartHour);
  const slices: RawActiveSlice[] = [];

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
      slices.push({
        startMs: cursorMs,
        endMs: sliceEndMs,
        durationMs: sliceEndMs - cursorMs,
        minutes: 0,
      });
      cursorMs = sliceEndMs;
    }
  }

  const totalMs = slices.reduce((sum, slice) => sum + slice.durationMs, 0);
  if (slices.length === 0 || totalMs <= 0) {
    return [];
  }

  const targetMinutes = Math.max(1, Math.round(totalDurationMinutes));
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

  return slices.filter((slice) => slice.minutes > 0);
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
): Promise<T> => {
  if (typeof mutateMainDB === 'function') {
    try {
      return await mutateMainDB(mutator);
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

const createMainProcessAppRepository = (): AppRepository => ({
  readSnapshot: async () => cloneDBValue(getMainDB().data),
  readCollection: async <K extends keyof DBData>(key: K) => cloneDBValue(getMainDB().data[key]),
  writeCollection: async <K extends keyof DBData>(key: K, value: DBData[K]) =>
    runMainProcessMutation((draft) => {
      draft[key] = value;
      return {
        changedKeys: [key],
        result: cloneDBValue(draft),
      };
    }),
  replaceSnapshot: async (snapshot: Partial<DBData>) =>
    runMainProcessMutation((draft) => {
      const changedKeys = Object.keys(snapshot) as Array<keyof DBData>;
      Object.assign(draft, snapshot);
      return {
        changedKeys,
        result: cloneDBValue(draft),
      };
    }),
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
    }),
});

export const createMainProcessFocusSessionCommands = (
  options: MainProcessFocusCommandOptions = {},
): MainProcessFocusSessionCommands => {
  const appRepo = createMainProcessAppRepository();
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
  const shouldDeferPersistence = (): boolean => {
    if (typeof options.deferFocusPersistence === 'function') {
      return Boolean(options.deferFocusPersistence());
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

  return {
    ...commands,
    addFocusSession: async (log: MainProcessFocusPersistInput) => {
      if (options.onDeferFocusSession && shouldDeferPersistence()) {
        await options.onDeferFocusSession(cloneDBValue(log));
        return;
      }

      const { segments, ...baseLog } = log;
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
        || (sortedSegments.length === 1 && sortedSegments[0]!.endMs - sortedSegments[0]!.startMs >= MS_PER_DAY);

      await runMainProcessMutation((draft) => {
        const nowIso = now();
        const dayStartHour = normalizeDayStartHour(
          getDayStartHour() ?? draft.settings?.schedule?.dayStartHour,
        );
        const previousLogs = draft.focusLogs ?? [];
        const logsToInsert: FocusLog[] = [];

        if (!shouldSplitSegments) {
          const singleSeg = sortedSegments.length === 1 ? sortedSegments[0] : undefined;
          logsToInsert.push(
            ...materializeFocusLogs(
              baseLog,
              nowIso,
              createId,
              {
                dayStartHour,
                dateKind: 'physical',
                ...(singleSeg ? { startAtMs: singleSeg.startMs, endAtMs: singleSeg.endMs } : {}),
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
                dateKind: 'physical',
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

        const nextFocusLogs = [...previousLogs, ...logsToInsert];
        const mutation = computeFocusMutationDraft(draft, nextFocusLogs, previousLogs, nowIso, createId);
        return applyDraftToDB(draft, mutation);
      });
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
        const resolvedSessionId = log.sessionId || existingRecord.sessionId;
        const logsToInsert = materializeFocusLogs(
          {
            ...log,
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
        const nextFocusLogs = replaceFocusSessionLogs(
          previousLogs,
          recordId,
          logsToInsert,
          existingRecord.sessionId,
        );
        const mutation = computeFocusMutationDraft(draft, nextFocusLogs, previousLogs, nowIso, createId);
        const applied = applyDraftToDB(draft, mutation);
        return {
          changedKeys: applied.changedKeys,
          result: { changed: applied.changedKeys.length > 0 },
        };
      });
    },
    deleteFocusSession: async (recordId) => {
      await runMainProcessMutation((draft) => {
        const previousLogs = draft.focusLogs ?? [];
        const existingRecord = previousLogs.find((item) => item.id === recordId && !item.deletedAt);
        const nowIso = now();
        const nextFocusLogs = removeFocusSessionLogs(previousLogs, existingRecord, recordId, nowIso);
        const mutation = computeFocusMutationDraft(draft, nextFocusLogs, previousLogs, nowIso, createId);
        return applyDraftToDB(draft, mutation);
      });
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
          if (!snapshotLog || (!item.deletedAt && snapshotLog.deletedAt === item.deletedAt)) {
            return item;
          }
          changed = true;
          return {
            ...snapshotLog,
            updatedAt: restoredAt,
            deletedAt: null,
          };
        });
        if (!changed) {
          return { changedKeys: [], result: undefined };
        }
        const mutation = computeFocusMutationDraft(draft, nextFocusLogs, previousLogs, restoredAt, createId);
        return applyDraftToDB(draft, mutation);
      });
    },
  };
};
