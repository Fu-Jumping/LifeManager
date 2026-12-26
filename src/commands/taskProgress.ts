import dayjs from 'dayjs';
import { v4 as uuidv4 } from 'uuid';
import type { DBData, ProgressRecord, ProgressUnitType, Task } from '../types';
import { appRepository, type AppRepository } from '../repositories/appRepository';
import { progressRepository, type ProgressRepository } from '../repositories/progressRepository';
import { taskRepository, type TaskRepository } from '../repositories/taskRepository';
import {
  applyManualProjectStatus,
  getProjectStatus,
  isProjectTask,
  resolveProjectStartDate,
  syncProjectTask,
} from '../services/projectRules';
import { clampDaysCount } from '../utils/dayCountProgress';
import { enqueueCollectionOp, enqueueCollectionOps } from '../utils/commandQueue';
import { diffCalendarDaysUtc, formatLogicalDate, normalizeDayStartHour } from '../utils/logicalDate';
import { MAX_SAFE_PROGRESS_VALUE, isSafeProgressValue, toMinutes } from '../utils/progressTime';
import { getUnitTypeForTask } from '../services/progressRecords';
import { invalidateRawDbSnapshot } from '../services/dbSnapshot';
import { isDBGenerationConflictError } from '../services/db';

const DAY_UNIT = '\u5929';

type ProgressUpdateMode = 'absolute' | 'delta';

export interface ApplyTaskProgressInput {
  taskId: string;
  date?: string;
  mode: ProgressUpdateMode;
  value: number;
  source: NonNullable<ProgressRecord['source']>;
  absoluteNote?: string;
  deltaNote?: string;
  /** 原子清除手动搁置/未开始标记后同步推进（避免两步写盘不一致）。 */
  clearManualStatus?: boolean;
}

export interface ApplyTaskProgressResult {
  changed: boolean;
  task?: Task;
  tasks: Task[];
  progressRecords: ProgressRecord[];
  record?: ProgressRecord;
  reopened: boolean;
}

export interface SetProjectTaskStatusInput {
  taskId: string;
  date?: string;
  status: 'not_started' | 'in_progress' | 'paused' | 'completed';
}

export interface SetProjectTaskStatusResult {
  changed: boolean;
  task?: Task;
  tasks: Task[];
}

export interface SoftDeleteProgressRecordResult {
  changed: boolean;
  record?: ProgressRecord;
  progressRecords: ProgressRecord[];
}

export interface SoftDeleteTaskProgressRecordsOptions {
  unitTypes?: ProgressUnitType[];
  excludeUnitType?: ProgressUnitType;
}

export interface SoftDeleteTaskProgressRecordsResult {
  changed: boolean;
  removedCount: number;
  progressRecords: ProgressRecord[];
}

export interface TaskProgressCommands {
  applyTaskProgress: (
    input: ApplyTaskProgressInput,
    nowIso?: string,
  ) => Promise<ApplyTaskProgressResult>;
  setProjectTaskStatus: (
    input: SetProjectTaskStatusInput,
    nowIso?: string,
  ) => Promise<SetProjectTaskStatusResult>;
  softDeleteProgressRecord: (
    recordId: string,
    nowIso?: string,
  ) => Promise<SoftDeleteProgressRecordResult>;
  softDeleteTaskProgressRecords: (
    taskId: string,
    options?: SoftDeleteTaskProgressRecordsOptions,
    nowIso?: string,
  ) => Promise<SoftDeleteTaskProgressRecordsResult>;
}

type TaskProgressSnapshot = {
  totalBase: number;
  currentBase: number;
  rawCurrentBase: number;
  isTime: boolean;
  isDayProgress: boolean;
  unitType: ProgressRecord['unitType'];
};

const getTaskProgressSnapshot = (
  task: Task,
  date: string,
  dayStartHour = 0,
): TaskProgressSnapshot | null => {
  const config = task.progressConfig;
  if (!config) {
    return null;
  }

  const totalBase = config.total || 100;
  const isTime = config.type === 'time';
  const isDayProgress = config.unit === DAY_UNIT;
  const rawCurrentBaseCandidate = isTime
    ? isDayProgress
      ? config.currentCount || 0
      : Math.round(task.timeSpent || 0)
    : Math.round(config.currentCount || 0);
  const rawCurrentBase = Number.isFinite(rawCurrentBaseCandidate) ? rawCurrentBaseCandidate : 0;
  const currentBase = isDayProgress
    ? clampDaysCount(Math.max(0, rawCurrentBase), resolveProjectStartDate(task, dayStartHour), date)
    : Math.max(0, rawCurrentBase);
  const convertedTotalBase = isTime && !isDayProgress ? toMinutes(totalBase, config.unit) : totalBase;

  return {
    totalBase: Number.isFinite(convertedTotalBase) ? convertedTotalBase : MAX_SAFE_PROGRESS_VALUE,
    currentBase,
    rawCurrentBase,
    isTime,
    isDayProgress,
    unitType: isDayProgress ? 'day' : isTime ? 'minute' : 'count',
  };
};

const normalizeInputValue = (
  task: Task,
  value: number,
  snapshot: TaskProgressSnapshot,
) => {
  const config = task.progressConfig!;

  if (snapshot.isDayProgress) {
    return Math.round(value);
  }

  if (snapshot.isTime) {
    return toMinutes(value, config.unit);
  }

  return Math.round(value);
};

const buildNextTaskForProgress = (
  task: Task,
  nextBase: number,
  totalBase: number,
  date: string,
  nowIso: string,
  dayStartHour = 0,
): { task: Task; reopened: boolean } => {
  const config = task.progressConfig!;
  const isTime = config.type === 'time';
  const isDayProgress = config.unit === DAY_UNIT;

  const nextTask: Task = isTime
    ? isDayProgress
      ? { ...task, progressConfig: { ...config, currentCount: nextBase }, updatedAt: nowIso }
      : {
          ...task,
          timeSpent: nextBase,
          progressConfig: { ...config, currentCount: nextBase },
          updatedAt: nowIso,
        }
    : { ...task, progressConfig: { ...config, currentCount: nextBase }, updatedAt: nowIso };

  if (isProjectTask(nextTask)) {
    const syncResult = syncProjectTask(nextTask, date, dayStartHour);
    return {
      task: { ...syncResult.task, updatedAt: nowIso },
      reopened: syncResult.reopened,
    };
  }

  return {
    task: {
      ...nextTask,
      status: nextBase >= totalBase ? 'completed' : 'todo',
      updatedAt: nowIso,
    },
    reopened: false,
  };
};

export const createTaskProgressCommands = (
  deps: {
    taskRepo?: TaskRepository;
    progressRepo?: ProgressRepository;
    appRepo?: Pick<AppRepository, 'readSnapshot'>;
  } = {},
): TaskProgressCommands => {
  const taskRepo = deps.taskRepo ?? taskRepository;
  const progressRepo = deps.progressRepo ?? progressRepository;
  const appRepo = deps.appRepo;

  const readDayStartHour = async (): Promise<number> => {
    if (appRepo && typeof appRepo.readSnapshot === 'function') {
      const snapshot = await appRepo.readSnapshot().catch(() => undefined);
      return normalizeDayStartHour(snapshot?.settings?.schedule?.dayStartHour);
    }
    if (deps.taskRepo || deps.progressRepo) {
      return 0;
    }
    const snapshot = await appRepository.readSnapshot().catch(() => undefined);
    return normalizeDayStartHour(snapshot?.settings?.schedule?.dayStartHour);
  };

  const resolveEffectiveContext = async (
    explicitDate: string | undefined,
    nowIso: string,
  ): Promise<{ date: string; logicalToday: string; dayStartHour: number }> => {
    const dayStartHour = await readDayStartHour();
    const logicalToday = formatLogicalDate(nowIso, dayStartHour);
    return {
      date: explicitDate ?? logicalToday,
      logicalToday,
      dayStartHour,
    };
  };

  const MAX_CONFLICT_ATTEMPTS = 3;

  const buildRevertedTasksForDeletedProgressRecord = (
    tasks: Task[],
    deletedRecord: ProgressRecord,
    effectiveDate: string,
    dayStartHour: number,
    nowIso: string,
  ): Task[] | null => {
    const ownerId = deletedRecord.taskId;
    const owner = tasks.find((item) => item.id === ownerId && !item.deletedAt && isProjectTask(item));
    if (!owner || !owner.progressConfig) {
      return null;
    }

    const ownerUnitType = getUnitTypeForTask(owner);
    const delta = Number.isFinite(Number(deletedRecord.delta)) ? Number(deletedRecord.delta) : 0;
    if (deletedRecord.unitType !== ownerUnitType || delta === 0) {
      return null;
    }

    let nextOwner: Task = owner;
    if (ownerUnitType === 'minute') {
      const rawCurrent = Math.round(owner.timeSpent || 0);
      const currentMinutes = Number.isFinite(rawCurrent) ? Math.max(0, rawCurrent) : 0;
      const revertedMinutes = Math.min(MAX_SAFE_PROGRESS_VALUE, Math.max(0, currentMinutes - delta));
      nextOwner = {
        ...owner,
        timeSpent: revertedMinutes,
        progressConfig: {
          ...owner.progressConfig,
          currentCount: revertedMinutes,
        },
        updatedAt: nowIso,
      };
    } else if (ownerUnitType === 'day') {
      const startDate = resolveProjectStartDate(owner, dayStartHour);
      const rawCurrentDays = Math.round(owner.progressConfig.currentCount || 0);
      const currentDays = clampDaysCount(
        Number.isFinite(rawCurrentDays) ? Math.max(0, rawCurrentDays) : 0,
        startDate,
        effectiveDate,
      );
      const revertedDays = clampDaysCount(
        Math.min(MAX_SAFE_PROGRESS_VALUE, Math.max(0, currentDays - delta)),
        startDate,
        effectiveDate,
      );
      nextOwner = {
        ...owner,
        progressConfig: {
          ...owner.progressConfig,
          currentCount: revertedDays,
        },
        updatedAt: nowIso,
      };
    } else {
      const rawCurrentCount = Math.round(owner.progressConfig.currentCount || 0);
      const currentCount = Number.isFinite(rawCurrentCount) ? Math.max(0, rawCurrentCount) : 0;
      const revertedCount = Math.min(MAX_SAFE_PROGRESS_VALUE, Math.max(0, currentCount - delta));
      nextOwner = {
        ...owner,
        progressConfig: {
          ...owner.progressConfig,
          currentCount: revertedCount,
        },
        updatedAt: nowIso,
      };
    }

    const synced = syncProjectTask(nextOwner, effectiveDate, dayStartHour).task;
    return tasks.map((item) => (item.id === ownerId ? synced : item));
  };

  return {
    applyTaskProgress: (input, nowIso = new Date().toISOString()) =>
      enqueueCollectionOps(['progressRecords', 'tasks'], async () => {
        if (!deps.taskRepo && !deps.progressRepo) {
          invalidateRawDbSnapshot();
        }
        const { date: recordDate, logicalToday, dayStartHour } = await resolveEffectiveContext(input.date, nowIso);
        const clampDate = recordDate > logicalToday ? recordDate : logicalToday;
        const [tasks, progressRecords] = await Promise.all([
          taskRepo.readAll(),
          progressRepo.readAll(),
        ]);
      const task = tasks.find((item) => item.id === input.taskId && !item.deletedAt);

      if (!task?.progressConfig) {
        return {
          changed: false,
          task,
          tasks,
          progressRecords,
          reopened: false,
        };
      }

      const snapshot = getTaskProgressSnapshot(task, clampDate, dayStartHour);
      if (!snapshot) {
        return {
          changed: false,
          task,
          tasks,
          progressRecords,
          reopened: false,
        };
      }

      if (typeof input.value !== 'number' || !Number.isFinite(input.value)) {
        return {
          changed: false,
          task,
          tasks,
          progressRecords,
          reopened: false,
        };
      }

      if (input.mode === 'absolute' && input.value < 0) {
        return {
          changed: false,
          task,
          tasks,
          progressRecords,
          reopened: false,
        };
      }

      if ((snapshot.isDayProgress || !snapshot.isTime) && !Number.isInteger(input.value)) {
        return {
          changed: false,
          task,
          tasks,
          progressRecords,
          reopened: false,
        };
      }

      const nextValueBase = normalizeInputValue(task, input.value, snapshot);
      if (!isSafeProgressValue(nextValueBase)) {
        return {
          changed: false,
          task,
          tasks,
          progressRecords,
          reopened: false,
        };
      }

      const rawNextBase =
        input.mode === 'absolute'
          ? nextValueBase
          : snapshot.currentBase + nextValueBase;
      if (!Number.isFinite(rawNextBase) || rawNextBase < 0 || rawNextBase > MAX_SAFE_PROGRESS_VALUE) {
        return {
          changed: false,
          task,
          tasks,
          progressRecords,
          reopened: false,
        };
      }

      const startDate = resolveProjectStartDate(task, dayStartHour);
      const startDiff = startDate ? diffCalendarDaysUtc(clampDate, startDate) : null;
      const isBeforeStart = startDiff !== null
        ? startDiff > 0
        : Boolean(startDate && dayjs(clampDate).isBefore(dayjs(startDate), 'day'));
      if (isBeforeStart && (rawNextBase > snapshot.currentBase || (input.mode === 'delta' && input.value > 0))) {
        return {
          changed: false,
          task,
          tasks,
          progressRecords,
          reopened: false,
        };
      }

      const nextBase = snapshot.isDayProgress
        ? clampDaysCount(Math.max(0, rawNextBase), startDate, clampDate)
        : Math.max(0, rawNextBase);
      const delta = nextBase - snapshot.currentBase;
      if (!isSafeProgressValue(nextBase) || !isSafeProgressValue(delta)) {
        return {
          changed: false,
          task,
          tasks,
          progressRecords,
          reopened: false,
        };
      }
      const needsNormalization = snapshot.rawCurrentBase !== snapshot.currentBase
        || (!snapshot.isTime && typeof task.progressConfig.currentCount === 'number' && !Number.isInteger(task.progressConfig.currentCount));

      if (delta === 0 && !needsNormalization) {
        return {
          changed: false,
          task,
          tasks,
          progressRecords,
          reopened: false,
        };
      }

      const taskForProgress: Task = input.clearManualStatus && task.projectMeta?.manualStatus
        ? {
            ...task,
            projectMeta: {
              ...task.projectMeta,
              manualStatus: null,
            },
          }
        : task;

      const { task: nextTask, reopened } = buildNextTaskForProgress(
        taskForProgress,
        delta === 0 ? snapshot.currentBase : nextBase,
        snapshot.totalBase,
        clampDate,
        nowIso,
        dayStartHour,
      );
      const nextTasks = tasks.map((item) => (item.id === nextTask.id ? nextTask : item));
      await taskRepo.writeAll(nextTasks);

      if (delta === 0) {
        return {
          changed: true,
          task: nextTask,
          tasks: nextTasks,
          progressRecords,
          reopened,
        };
      }

      const record: ProgressRecord = {
        id: uuidv4(),
        taskId: task.id,
        date: recordDate,
        unitType: snapshot.unitType,
        delta,
        note: input.mode === 'absolute' ? input.absoluteNote : input.deltaNote,
        source: input.source,
        createdAt: nowIso,
      };
      const nextProgressRecords = [...progressRecords, record];
      try {
        await progressRepo.writeAll(nextProgressRecords);
      } catch (error) {
        await taskRepo.writeAll(tasks).catch(() => undefined);
        throw error;
      }

        return {
          changed: true,
          task: nextTask,
          tasks: nextTasks,
          progressRecords: nextProgressRecords,
          record,
          reopened,
        };
      }),
    setProjectTaskStatus: (input, nowIso = new Date().toISOString()) =>
      enqueueCollectionOp('tasks', async () => {
        if (!deps.taskRepo) {
          invalidateRawDbSnapshot();
        }
        const { date: effectiveDate, dayStartHour } = await resolveEffectiveContext(input.date, nowIso);
        const tasks = await taskRepo.readAll();
      const task = tasks.find((item) => item.id === input.taskId && !item.deletedAt);

      if (!task || !isProjectTask(task)) {
        return {
          changed: false,
          task,
          tasks,
        };
      }

      const prevManualStatus = task.projectMeta?.manualStatus ?? null;
      const prevStatus = getProjectStatus(task, effectiveDate, dayStartHour);
      let manuallyUpdatedTask = applyManualProjectStatus(task, input.status, effectiveDate, dayStartHour);

      if (input.status !== 'completed') {
        const effectiveStatus = getProjectStatus(
          {
            ...manuallyUpdatedTask,
            updatedAt: task.updatedAt,
          },
          effectiveDate,
          dayStartHour,
        );

        if (effectiveStatus === 'completed') {
          return {
            changed: false,
            task,
            tasks,
          };
        }

        if (input.status === 'in_progress' && effectiveStatus !== 'in_progress') {
          const canClearManualOrReopen =
            prevManualStatus !== null || prevStatus === 'completed';
          if (!canClearManualOrReopen) {
            return {
              changed: false,
              task,
              tasks,
            };
          }
          manuallyUpdatedTask = {
            ...manuallyUpdatedTask,
            projectMeta: manuallyUpdatedTask.projectMeta
              ? {
                  ...manuallyUpdatedTask.projectMeta,
                  status: effectiveStatus,
                }
              : manuallyUpdatedTask.projectMeta,
          };
        }
      }

      const nextTask = {
        ...manuallyUpdatedTask,
        updatedAt: nowIso,
      };
      const changed = JSON.stringify({
        ...nextTask,
        updatedAt: task.updatedAt,
      }) !== JSON.stringify(task);

      if (!changed) {
        return {
          changed: false,
          task,
          tasks,
        };
      }

      const nextTasks = tasks.map((item) => (item.id === nextTask.id ? nextTask : item));
      await taskRepo.writeAll(nextTasks);

        return {
          changed: true,
          task: nextTask,
          tasks: nextTasks,
        };
      }),
    softDeleteProgressRecord: (recordId, nowIso = new Date().toISOString()) =>
      enqueueCollectionOps(['progressRecords', 'tasks'], async () => {
        const useAtomicWrite =
          !deps.progressRepo
          && !deps.taskRepo
          && !deps.appRepo
          && typeof window !== 'undefined'
          && typeof window.electronAPI?.dbWrite === 'function'
          && typeof appRepository.writeCollections === 'function';

        if (useAtomicWrite) {
          for (let attempt = 0; attempt < MAX_CONFLICT_ATTEMPTS; attempt += 1) {
            invalidateRawDbSnapshot();
            const [snapshot, genSnap] = await Promise.all([
              appRepository.readSnapshot(),
              typeof window !== 'undefined' ? window.electronAPI?.dbGetGenerations?.() : undefined,
            ]);
            const dayStartHour = normalizeDayStartHour(snapshot?.settings?.schedule?.dayStartHour);
            const effectiveDate = formatLogicalDate(nowIso, dayStartHour);
            const progressRecords = Array.isArray(snapshot.progressRecords) ? snapshot.progressRecords : [];
            const tasks = Array.isArray(snapshot.tasks) ? snapshot.tasks : [];

            let changed = false;
            let deletedRecord: ProgressRecord | undefined;
            const nextProgressRecords = progressRecords.map((record) => {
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

            if (!changed) {
              return {
                changed: false,
                record: undefined,
                progressRecords,
              };
            }

            const nextTasks = deletedRecord
              ? buildRevertedTasksForDeletedProgressRecord(
                  tasks,
                  deletedRecord,
                  effectiveDate,
                  dayStartHour,
                  nowIso,
                )
              : null;

            const patch: Partial<DBData> = {
              progressRecords: nextProgressRecords,
              ...(nextTasks ? { tasks: nextTasks } : {}),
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
                changed: true,
                record: deletedRecord,
                progressRecords: nextProgressRecords,
              };
            } catch (error) {
              if (isDBGenerationConflictError(error) && attempt + 1 < MAX_CONFLICT_ATTEMPTS) {
                continue;
              }
              throw error;
            }
          }
          throw new Error('Failed to soft-delete progress record after conflict retries');
        }

        if (!deps.progressRepo || !deps.taskRepo) {
          invalidateRawDbSnapshot();
        }
        const { date: effectiveDate, dayStartHour } = await resolveEffectiveContext(undefined, nowIso);
        const [progressRecords, tasks] = await Promise.all([
          progressRepo.readAll(),
          taskRepo.readAll(),
        ]);
        let changed = false;
        let deletedRecord: ProgressRecord | undefined;

        const nextProgressRecords = progressRecords.map((record) => {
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
          await progressRepo.writeAll(nextProgressRecords);

          if (deletedRecord) {
            const nextTasks = buildRevertedTasksForDeletedProgressRecord(
              tasks,
              deletedRecord,
              effectiveDate,
              dayStartHour,
              nowIso,
            );
            if (nextTasks) {
              try {
                await taskRepo.writeAll(nextTasks);
              } catch (error) {
                await progressRepo.writeAll(progressRecords).catch(() => undefined);
                throw error;
              }
            }
          }
        }

        return {
          changed,
          record: deletedRecord,
          progressRecords: changed ? nextProgressRecords : progressRecords,
        };
      }),
    softDeleteTaskProgressRecords: (taskId, options, nowIso = new Date().toISOString()) =>
      enqueueCollectionOp('progressRecords', async () => {
        if (!deps.progressRepo) {
          invalidateRawDbSnapshot();
        }
        const progressRecords = await progressRepo.readAll();
        const unitTypeFilter = options?.unitTypes ? new Set(options.unitTypes) : null;
        const excludeUnitType = options?.excludeUnitType;
        let removedCount = 0;

        const nextProgressRecords = progressRecords.map((record) => {
          if (record.taskId !== taskId || record.deletedAt) {
            return record;
          }
          if (unitTypeFilter && !unitTypeFilter.has(record.unitType)) {
            return record;
          }
          if (excludeUnitType && record.unitType === excludeUnitType) {
            return record;
          }
          removedCount += 1;
          return {
            ...record,
            updatedAt: nowIso,
            deletedAt: nowIso,
          };
        });

        if (removedCount > 0) {
          await progressRepo.writeAll(nextProgressRecords);
        }

        return {
          changed: removedCount > 0,
          removedCount,
          progressRecords: removedCount > 0 ? nextProgressRecords : progressRecords,
        };
      }),
  };
};

const defaultTaskProgressCommands = createTaskProgressCommands();

export const applyTaskProgress = defaultTaskProgressCommands.applyTaskProgress;
export const setProjectTaskStatus = defaultTaskProgressCommands.setProjectTaskStatus;
export const softDeleteProgressRecord = defaultTaskProgressCommands.softDeleteProgressRecord;
export const softDeleteTaskProgressRecords = defaultTaskProgressCommands.softDeleteTaskProgressRecords;
