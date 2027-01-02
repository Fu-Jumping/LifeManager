import dayjs from 'dayjs';
import { v4 as uuidv4 } from 'uuid';
import type { DBData, FocusLog, ProgressRecord, ProgressUnitType, Task, TaskOccurrenceRecord } from '../types';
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
import {
  hasRecurringScheduleChanged,
  reconcileRecurringOccurrencesForTaskChange,
} from '../shared/recurringOccurrenceReconcile';
import { resolveFocusTaskTargetId } from './focus';
import { maxDaysInclusive } from '../utils/dayCountProgress';
import { enqueueCollectionOp, enqueueCollectionOps } from '../utils/commandQueue';
import { diffCalendarDaysUtc, formatLogicalDate, isValidCalendarDate, normalizeDayStartHour } from '../utils/logicalDate';
import { MAX_SAFE_PROGRESS_VALUE, isSafeProgressValue, toMinutes } from '../utils/progressTime';
import { computeRevertedProjectTaskForDeletedProgressRecord, getUnitTypeForTask } from '../services/progressRecords';
import { invalidateRawDbSnapshot } from '../services/dbSnapshot';
import { isDBGenerationConflictError } from '../services/db';
import { isActiveFocusLog } from '../utils/syncFilters';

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

export interface SoftDeleteProgressRecordOptions {
  restoreManualStatus?: 'paused' | 'not_started' | null;
}

export interface SoftDeleteProgressRecordResult {
  changed: boolean;
  record?: ProgressRecord;
  task?: Task;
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

export interface CommitTaskProgressTransitionInput {
  taskId?: string;
  buildNextTask: (
    latestTask: Task | undefined,
    context: { logicalToday: string; dayStartHour: number; nowIso: string },
  ) => Task;
  cleanupMismatchedProgressRecords?: boolean;
  clearFocusLogTaskLinks?: boolean;
}

export interface CommitTaskProgressTransitionResult {
  changed: boolean;
  notFound?: boolean;
  task?: Task;
  tasks: Task[];
  progressRecords: ProgressRecord[];
  taskOccurrences?: TaskOccurrenceRecord[];
  focusLogs?: FocusLog[];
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
    options?: SoftDeleteProgressRecordOptions,
  ) => Promise<SoftDeleteProgressRecordResult>;
  softDeleteTaskProgressRecords: (
    taskId: string,
    options?: SoftDeleteTaskProgressRecordsOptions,
    nowIso?: string,
  ) => Promise<SoftDeleteTaskProgressRecordsResult>;
  commitTaskEditWithProgressReconcile: (
    input: CommitTaskProgressTransitionInput,
    nowIso?: string,
  ) => Promise<CommitTaskProgressTransitionResult>;
  saveProjectTaskModeUpdate: (
    input: CommitTaskProgressTransitionInput,
    nowIso?: string,
  ) => Promise<CommitTaskProgressTransitionResult>;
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
  _dayStartHour = 0,
): TaskProgressSnapshot | null => {
  const config = task.progressConfig;
  if (!config) {
    return null;
  }

  const totalBase = typeof config.total === 'number' && Number.isFinite(config.total) && config.total >= 0
    ? config.total
    : 0;
  const isTime = config.type === 'time';
  const isDayProgress = config.unit === DAY_UNIT;
  const rawCurrentBaseCandidate = isTime
    ? isDayProgress
      ? config.currentCount || 0
      : Math.round(task.timeSpent || 0)
    : Math.round(config.currentCount || 0);
  const rawCurrentBase = Number.isFinite(rawCurrentBaseCandidate) ? rawCurrentBaseCandidate : 0;
  // TM-15：以真实持久化值作为基准，避免调大 dayStartHour / 逻辑日回退时破坏性截断历史进度
  const currentBase = Math.max(0, rawCurrentBase);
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
      status: totalBase > 0 && nextBase >= totalBase ? 'completed' : 'todo',
      updatedAt: nowIso,
    },
    reopened: false,
  };
};

const normalizeTransitionTask = (
  builtTask: Task,
  nowIso: string,
  existingTask?: Task,
): Task => {
  const normalizedTask: Task = {
    ...(existingTask ?? {}),
    ...builtTask,
    createdAt: builtTask.createdAt ?? existingTask?.createdAt ?? nowIso,
    updatedAt: nowIso,
  };

  if (normalizedTask.dateMode === 'recurring' && !normalizedTask.occurrenceMeta) {
    normalizedTask.status = 'todo';
    normalizedTask.endDate = undefined;
    normalizedTask.projectMeta = undefined;
    normalizedTask.progressConfig = undefined;
    if ('completedAt' in normalizedTask) {
      delete (normalizedTask as Task & { completedAt?: unknown }).completedAt;
    }
  } else if (!normalizedTask.occurrenceMeta) {
    normalizedTask.recurringRule = undefined;
    if (normalizedTask.dateMode === 'single') {
      normalizedTask.endDate = undefined;
    }
    if (normalizedTask.dateMode !== 'progress') {
      normalizedTask.projectMeta = undefined;
      normalizedTask.progressConfig = undefined;
    } else if (normalizedTask.projectMeta?.kind === 'continuous') {
      normalizedTask.endDate = undefined;
    }
  }

  if (builtTask.deletedAt !== undefined) {
    normalizedTask.deletedAt = builtTask.deletedAt;
  } else if (existingTask?.deletedAt !== undefined) {
    normalizedTask.deletedAt = existingTask.deletedAt;
  }

  return normalizedTask;
};

export const createTaskProgressCommands = (
  deps: {
    taskRepo?: TaskRepository;
    progressRepo?: ProgressRepository;
    appRepo?: Pick<AppRepository, 'readSnapshot'>
      & Partial<Pick<AppRepository, 'readCollection' | 'writeCollection' | 'writeCollections'>>;
  } = {},
): TaskProgressCommands => {
  const taskRepo = deps.taskRepo ?? taskRepository;
  const progressRepo = deps.progressRepo ?? progressRepository;
  const appRepo = deps.appRepo;
  const effectiveAppRepo = appRepo ?? appRepository;

  const readDayStartHour = async (): Promise<number> => {
    if (appRepo && typeof appRepo.readSnapshot === 'function') {
      const snapshot = await appRepo.readSnapshot();
      return normalizeDayStartHour(snapshot?.settings?.schedule?.dayStartHour);
    }
    if (deps.taskRepo || deps.progressRepo) {
      return 0;
    }
    const snapshot = await appRepository.readSnapshot();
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

  const readTasksList = async (): Promise<Task[]> => {
    if (deps.taskRepo) {
      return deps.taskRepo.readAll();
    }
    if (appRepo) {
      if (typeof appRepo.readCollection === 'function') {
        const list = await appRepo.readCollection('tasks');
        return Array.isArray(list) ? list : [];
      }
      const snapshot = await appRepo.readSnapshot();
      return Array.isArray(snapshot?.tasks) ? snapshot.tasks : [];
    }
    return taskRepo.readAll();
  };

  const writeTasksList = async (nextTasks: Task[]): Promise<void> => {
    if (deps.taskRepo) {
      await deps.taskRepo.writeAll(nextTasks);
      return;
    }
    if (appRepo) {
      if (typeof appRepo.writeCollection === 'function') {
        await appRepo.writeCollection('tasks', nextTasks);
        return;
      }
      if (typeof appRepo.writeCollections === 'function') {
        await appRepo.writeCollections({ tasks: nextTasks });
        return;
      }
    }
    await taskRepo.writeAll(nextTasks);
  };

  const readProgressRecordsList = async (): Promise<ProgressRecord[]> => {
    if (deps.progressRepo) {
      return deps.progressRepo.readAll();
    }
    if (appRepo) {
      if (typeof appRepo.readCollection === 'function') {
        const list = await appRepo.readCollection('progressRecords');
        return Array.isArray(list) ? list : [];
      }
      const snapshot = await appRepo.readSnapshot();
      return Array.isArray(snapshot?.progressRecords) ? snapshot.progressRecords : [];
    }
    return progressRepo.readAll();
  };

  const writeProgressRecordsList = async (nextProgressRecords: ProgressRecord[]): Promise<void> => {
    if (deps.progressRepo) {
      await deps.progressRepo.writeAll(nextProgressRecords);
      return;
    }
    if (appRepo) {
      if (typeof appRepo.writeCollection === 'function') {
        await appRepo.writeCollection('progressRecords', nextProgressRecords);
        return;
      }
      if (typeof appRepo.writeCollections === 'function') {
        await appRepo.writeCollections({ progressRecords: nextProgressRecords });
        return;
      }
    }
    await progressRepo.writeAll(nextProgressRecords);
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
    if (!owner) {
      return null;
    }

    const synced = computeRevertedProjectTaskForDeletedProgressRecord({
      owner,
      deletedRecord,
      effectiveDate,
      dayStartHour,
      nowIso,
      maxSafeProgressValue: MAX_SAFE_PROGRESS_VALUE,
    });
    if (!synced) {
      return null;
    }
    return tasks.map((item) => (item.id === ownerId ? synced : item));
  };

  const commitTaskEditWithProgressReconcile: TaskProgressCommands['commitTaskEditWithProgressReconcile'] = (
    input,
    nowIso = new Date().toISOString(),
  ) =>
    enqueueCollectionOps(['focusLogs', 'progressRecords', 'tasks', 'taskOccurrences'], async () => {
      const buildTransitionPatch = (
        snapshot: Partial<DBData>,
      ): (
        | { notFound: true; tasks: Task[]; progressRecords: ProgressRecord[]; taskOccurrences: TaskOccurrenceRecord[]; focusLogs: FocusLog[] }
        | {
            notFound: false;
            task: Task;
            tasks: Task[];
            progressRecords: ProgressRecord[];
            taskOccurrences: TaskOccurrenceRecord[];
            focusLogs: FocusLog[];
            patch: Partial<DBData>;
            prevSnapshots: {
              tasks: Task[];
              progressRecords: ProgressRecord[];
              taskOccurrences: TaskOccurrenceRecord[];
              focusLogs: FocusLog[];
            };
          }
      ) => {
        const tasks = Array.isArray(snapshot.tasks) ? snapshot.tasks : [];
        const progressRecords = Array.isArray(snapshot.progressRecords) ? snapshot.progressRecords : [];
        const taskOccurrences = Array.isArray(snapshot.taskOccurrences) ? snapshot.taskOccurrences : [];
        const focusLogs = Array.isArray(snapshot.focusLogs) ? snapshot.focusLogs : [];
        const dayStartHour = normalizeDayStartHour(snapshot.settings?.schedule?.dayStartHour);
        const startOfWeek: 0 | 1 = snapshot.settings?.schedule?.startOfWeek === 0 ? 0 : 1;
        const logicalToday = formatLogicalDate(nowIso, dayStartHour);

        const latestTask = input.taskId !== undefined
          ? tasks.find((item) => item.id === input.taskId)
          : undefined;

        if (input.taskId !== undefined && (!latestTask || latestTask.deletedAt)) {
          return {
            notFound: true,
            tasks,
            progressRecords,
            taskOccurrences,
            focusLogs,
          };
        }

        const builtTask = input.buildNextTask(latestTask, {
          logicalToday,
          dayStartHour,
          nowIso,
        });
        const normalizedTask = normalizeTransitionTask(builtTask, nowIso, latestTask);
        const nextTasks = latestTask
          ? tasks.map((item) => (item.id === normalizedTask.id ? normalizedTask : item))
          : [...tasks, normalizedTask];

        let progressRecordsChanged = false;
        let nextProgressRecords = progressRecords;
        if ((input.cleanupMismatchedProgressRecords || input.clearFocusLogTaskLinks) && latestTask) {
          const prevUnitType = isProjectTask(latestTask) ? getUnitTypeForTask(latestTask) : null;
          const nextUnitType = isProjectTask(normalizedTask) ? getUnitTypeForTask(normalizedTask) : null;
          const shouldClearMismatched = Boolean(
            input.cleanupMismatchedProgressRecords && prevUnitType !== nextUnitType,
          );
          const shouldClearMinuteLedger = Boolean(
            input.clearFocusLogTaskLinks && nextUnitType === 'minute',
          );
          if (shouldClearMismatched || shouldClearMinuteLedger) {
            nextProgressRecords = progressRecords.map((record) => {
              if (record.taskId !== normalizedTask.id || record.deletedAt) {
                return record;
              }
              const isResetMinuteRecord = shouldClearMinuteLedger && record.unitType === 'minute';
              const isMismatchedRecord =
                shouldClearMismatched && (nextUnitType === null || record.unitType !== nextUnitType);
              if (!isResetMinuteRecord && !isMismatchedRecord) {
                return record;
              }
              progressRecordsChanged = true;
              return {
                ...record,
                updatedAt: nowIso,
                deletedAt: nowIso,
              };
            });
          }
        }

        let taskOccurrencesChanged = false;
        let nextTaskOccurrences = taskOccurrences;
        if (latestTask) {
          const reconciledOcc = reconcileRecurringOccurrencesForTaskChange({
            previousTask: latestTask,
            nextTask: normalizedTask,
            taskOccurrences,
            startOfWeek,
            logicalToday,
            nowIso,
          });
          nextTaskOccurrences = reconciledOcc.nextTaskOccurrences;
          taskOccurrencesChanged = reconciledOcc.changed;

          // R4: 缩短 until 时一并清理早于 logicalToday 的未完成超期调期实例（已完成历史打卡仍保留）
          if (
            latestTask.dateMode === 'recurring'
            && !latestTask.occurrenceMeta
            && !normalizedTask.occurrenceMeta
            && normalizedTask.dateMode === 'recurring'
            && normalizedTask.recurringRule?.until
            && isValidCalendarDate(normalizedTask.recurringRule.until)
            && hasRecurringScheduleChanged(latestTask, normalizedTask)
          ) {
            const shortenedUntil = normalizedTask.recurringRule.until;
            nextTaskOccurrences = nextTaskOccurrences.map((record) => {
              if (
                record.deletedAt
                || record.taskId !== normalizedTask.id
                || !record.effectiveDate
                || record.effectiveDate <= shortenedUntil
                || record.statusOverride === 'completed'
              ) {
                return record;
              }
              taskOccurrencesChanged = true;
              return {
                ...record,
                updatedAt: nowIso,
                deletedAt: nowIso,
              };
            });
          }
        }

        let focusLogsChanged = false;
        let nextFocusLogs = focusLogs;
        if (input.clearFocusLogTaskLinks && input.taskId && focusLogs.length > 0) {
          const taskMap = new Map(tasks.map((item) => [item.id, item] as const));
          nextFocusLogs = focusLogs.map((log) => {
            if (!isActiveFocusLog(log)) {
              return log;
            }
            if (resolveFocusTaskTargetId(log.taskId, taskMap) !== input.taskId) {
              return log;
            }
            focusLogsChanged = true;
            const { taskId: _removedTaskId, ...rest } = log;
            return {
              ...rest,
              updatedAt: nowIso,
            };
          });
        }

        const patch: Partial<DBData> = {
          tasks: nextTasks,
          ...(progressRecordsChanged ? { progressRecords: nextProgressRecords } : {}),
          ...(taskOccurrencesChanged ? { taskOccurrences: nextTaskOccurrences } : {}),
          ...(focusLogsChanged ? { focusLogs: nextFocusLogs } : {}),
        };

        return {
          notFound: false,
          task: normalizedTask,
          tasks: nextTasks,
          progressRecords: nextProgressRecords,
          taskOccurrences: nextTaskOccurrences,
          focusLogs: nextFocusLogs,
          patch,
          prevSnapshots: {
            tasks,
            progressRecords,
            taskOccurrences,
            focusLogs,
          },
        };
      };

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
          const built = buildTransitionPatch(snapshot);
          if (built.notFound) {
            return {
              changed: false,
              notFound: true,
              task: undefined,
              tasks: built.tasks,
              progressRecords: built.progressRecords,
              taskOccurrences: built.taskOccurrences,
              focusLogs: built.focusLogs,
            };
          }

          const expectedGenerations: Partial<Record<keyof DBData, number>> = {};
          for (const key of Object.keys(built.patch) as Array<keyof DBData>) {
            const gen = genSnap?.collectionGenerations?.[key];
            if (typeof gen === 'number') {
              expectedGenerations[key] = gen;
            }
          }

          try {
            await appRepository.writeCollections!(built.patch, {
              ...(Object.keys(expectedGenerations).length > 0 ? { expectedGenerations } : {}),
              conflictMode: 'reject',
            });
            return {
              changed: true,
              task: built.task,
              tasks: built.tasks,
              progressRecords: built.progressRecords,
              taskOccurrences: built.taskOccurrences,
              focusLogs: built.focusLogs,
            };
          } catch (error) {
            if (isDBGenerationConflictError(error) && attempt + 1 < MAX_CONFLICT_ATTEMPTS) {
              continue;
            }
            throw error;
          }
        }
        throw new Error('Failed to commit task progress transition after conflict retries');
      }

      if (!deps.progressRepo && !deps.taskRepo && !deps.appRepo) {
        invalidateRawDbSnapshot();
      }

      let snapshot: Partial<DBData>;
      if (deps.taskRepo || deps.progressRepo) {
        const baseSnapshot = appRepo && typeof appRepo.readSnapshot === 'function'
          ? await appRepo.readSnapshot()
          : undefined;
        const [tasks, progressRecords] = await Promise.all([
          deps.taskRepo ? taskRepo.readAll() : Promise.resolve(baseSnapshot?.tasks ?? taskRepo.readAll()),
          deps.progressRepo
            ? progressRepo.readAll()
            : Promise.resolve(baseSnapshot?.progressRecords ?? progressRepo.readAll()),
        ]);
        snapshot = {
          ...(baseSnapshot ?? {}),
          tasks,
          progressRecords,
        };
      } else if (appRepo) {
        snapshot = await appRepo.readSnapshot();
      } else {
        snapshot = await appRepository.readSnapshot();
      }

      const built = buildTransitionPatch(snapshot);
      if (built.notFound) {
        return {
          changed: false,
          notFound: true,
          task: undefined,
          tasks: built.tasks,
          progressRecords: built.progressRecords,
          taskOccurrences: built.taskOccurrences,
          focusLogs: built.focusLogs,
        };
      }

      if (appRepo && !deps.taskRepo && !deps.progressRepo && typeof appRepo.writeCollections === 'function') {
        await appRepo.writeCollections(built.patch);
        return {
          changed: true,
          task: built.task,
          tasks: built.tasks,
          progressRecords: built.progressRecords,
          taskOccurrences: built.taskOccurrences,
          focusLogs: built.focusLogs,
        };
      }

      const rollbackStack: Array<() => Promise<unknown>> = [];
      try {
        if (deps.taskRepo || !appRepo?.writeCollection) {
          await taskRepo.writeAll(built.tasks);
          rollbackStack.push(() => taskRepo.writeAll(built.prevSnapshots.tasks));
        } else {
          await appRepo.writeCollection('tasks', built.tasks);
          rollbackStack.push(() => appRepo.writeCollection!('tasks', built.prevSnapshots.tasks));
        }

        if (built.patch.progressRecords) {
          if (deps.progressRepo || !appRepo?.writeCollection) {
            await progressRepo.writeAll(built.progressRecords);
            rollbackStack.push(() => progressRepo.writeAll(built.prevSnapshots.progressRecords));
          } else {
            await appRepo.writeCollection('progressRecords', built.progressRecords);
            rollbackStack.push(() =>
              appRepo.writeCollection!('progressRecords', built.prevSnapshots.progressRecords),
            );
          }
        }

        if (built.patch.taskOccurrences) {
          if (appRepo?.writeCollection) {
            await appRepo.writeCollection('taskOccurrences', built.taskOccurrences);
            rollbackStack.push(() =>
              appRepo.writeCollection!('taskOccurrences', built.prevSnapshots.taskOccurrences),
            );
          } else if (!deps.taskRepo && !deps.progressRepo && typeof effectiveAppRepo.writeCollection === 'function') {
            await effectiveAppRepo.writeCollection('taskOccurrences', built.taskOccurrences);
            rollbackStack.push(() =>
              effectiveAppRepo.writeCollection!('taskOccurrences', built.prevSnapshots.taskOccurrences),
            );
          }
        }

        if (built.patch.focusLogs) {
          if (appRepo?.writeCollection) {
            await appRepo.writeCollection('focusLogs', built.focusLogs);
            rollbackStack.push(() =>
              appRepo.writeCollection!('focusLogs', built.prevSnapshots.focusLogs),
            );
          } else if (!deps.taskRepo && !deps.progressRepo && typeof effectiveAppRepo.writeCollection === 'function') {
            await effectiveAppRepo.writeCollection('focusLogs', built.focusLogs);
            rollbackStack.push(() =>
              effectiveAppRepo.writeCollection!('focusLogs', built.prevSnapshots.focusLogs),
            );
          }
        }
      } catch (error) {
        for (let i = rollbackStack.length - 1; i >= 0; i -= 1) {
          await rollbackStack[i]().catch(() => undefined);
        }
        throw error;
      }

      return {
        changed: true,
        task: built.task,
        tasks: built.tasks,
        progressRecords: built.progressRecords,
        taskOccurrences: built.taskOccurrences,
        focusLogs: built.focusLogs,
      };
    });

  return {
    applyTaskProgress: (input, nowIso = new Date().toISOString()) =>
      enqueueCollectionOps(['progressRecords', 'tasks'], async () => {
        const useDefaultAtomicRepo = !deps.taskRepo && !deps.progressRepo && !appRepo;
        const maxAttempts = useDefaultAtomicRepo ? MAX_CONFLICT_ATTEMPTS : 1;

        for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
          if (useDefaultAtomicRepo) {
            invalidateRawDbSnapshot();
          }
          const genSnap = useDefaultAtomicRepo && typeof window !== 'undefined'
            ? await window.electronAPI?.dbGetGenerations?.()
            : undefined;
          let recordDate: string;
          let logicalToday: string;
          let dayStartHour: number;
          let tasks: Task[];
          let progressRecords: ProgressRecord[];

          if (!deps.taskRepo && !deps.progressRepo) {
            const dbSnapshot = await effectiveAppRepo.readSnapshot();
            dayStartHour = normalizeDayStartHour(dbSnapshot?.settings?.schedule?.dayStartHour);
            logicalToday = formatLogicalDate(nowIso, dayStartHour);
            recordDate = input.date ?? logicalToday;
            tasks = Array.isArray(dbSnapshot?.tasks) ? dbSnapshot.tasks : [];
            progressRecords = Array.isArray(dbSnapshot?.progressRecords) ? dbSnapshot.progressRecords : [];
          } else {
            const ctx = await resolveEffectiveContext(input.date, nowIso);
            recordDate = ctx.date;
            logicalToday = ctx.logicalToday;
            dayStartHour = ctx.dayStartHour;
            [tasks, progressRecords] = await Promise.all([
              readTasksList(),
              readProgressRecordsList(),
            ]);
          }
          const clampDate = logicalToday;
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

          const dateDiff = isValidCalendarDate(recordDate)
            ? diffCalendarDaysUtc(logicalToday, recordDate)
            : null;
          if (dateDiff === null || dateDiff > 0) {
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
          if (startDate && isValidCalendarDate(startDate)) {
            const recordBeforeStart = diffCalendarDaysUtc(startDate, recordDate);
            if (recordBeforeStart !== null && recordBeforeStart < 0) {
              return {
                changed: false,
                task,
                tasks,
                progressRecords,
                reopened: false,
              };
            }
          }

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

          const maxAllowedDays = snapshot.isDayProgress ? maxDaysInclusive(startDate, clampDate) : Infinity;
          const nextBase = snapshot.isDayProgress
            ? (
                rawNextBase > snapshot.currentBase
                  ? Math.min(rawNextBase, Math.max(snapshot.currentBase, maxAllowedDays))
                  : Math.max(0, rawNextBase)
              )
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

          try {
            if (delta === 0) {
              if (useDefaultAtomicRepo) {
                const tasksGen = genSnap?.collectionGenerations?.tasks;
                await appRepository.writeCollection(
                  'tasks',
                  nextTasks,
                  typeof tasksGen === 'number'
                    ? { expectedGeneration: tasksGen, conflictMode: 'reject' }
                    : undefined,
                );
              } else {
                await writeTasksList(nextTasks);
              }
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

            const writeCollections = !deps.taskRepo && !deps.progressRepo
              ? effectiveAppRepo.writeCollections
              : undefined;
            if (typeof writeCollections === 'function') {
              const expectedGenerations: Partial<Record<keyof DBData, number>> = {};
              if (useDefaultAtomicRepo) {
                if (typeof genSnap?.collectionGenerations?.tasks === 'number') {
                  expectedGenerations.tasks = genSnap.collectionGenerations.tasks;
                }
                if (typeof genSnap?.collectionGenerations?.progressRecords === 'number') {
                  expectedGenerations.progressRecords = genSnap.collectionGenerations.progressRecords;
                }
              }
              await writeCollections(
                {
                  tasks: nextTasks,
                  progressRecords: nextProgressRecords,
                },
                useDefaultAtomicRepo && Object.keys(expectedGenerations).length > 0
                  ? { expectedGenerations, conflictMode: 'reject' }
                  : undefined,
              );
            } else {
              await writeTasksList(nextTasks);
              try {
                await writeProgressRecordsList(nextProgressRecords);
              } catch (error) {
                await writeTasksList(tasks).catch(() => undefined);
                throw error;
              }
            }

            return {
              changed: true,
              task: nextTask,
              tasks: nextTasks,
              progressRecords: nextProgressRecords,
              record,
              reopened,
            };
          } catch (error) {
            if (useDefaultAtomicRepo && isDBGenerationConflictError(error) && attempt + 1 < maxAttempts) {
              continue;
            }
            throw error;
          }
        }
        throw new Error('Failed to apply task progress after conflict retries');
      }),
    setProjectTaskStatus: (input, nowIso = new Date().toISOString()) =>
      enqueueCollectionOp('tasks', async () => {
        if (!deps.taskRepo && !appRepo) {
          invalidateRawDbSnapshot();
        }
        let effectiveDate: string;
        let dayStartHour: number;
        let tasks: Task[];
        if (!deps.taskRepo && appRepo) {
          const dbSnapshot = await appRepo.readSnapshot();
          dayStartHour = normalizeDayStartHour(dbSnapshot?.settings?.schedule?.dayStartHour);
          effectiveDate = input.date ?? formatLogicalDate(nowIso, dayStartHour);
          tasks = Array.isArray(dbSnapshot?.tasks) ? dbSnapshot.tasks : [];
        } else {
          const ctx = await resolveEffectiveContext(input.date, nowIso);
          effectiveDate = ctx.date;
          dayStartHour = ctx.dayStartHour;
          tasks = await readTasksList();
        }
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
      await writeTasksList(nextTasks);

        return {
          changed: true,
          task: nextTask,
          tasks: nextTasks,
        };
      }),
    softDeleteProgressRecord: (recordId, nowIso = new Date().toISOString(), options) =>
      enqueueCollectionOps(['progressRecords', 'tasks'], async () => {
        const resolveTasksAfterDelete = (
          tasks: Task[],
          deletedRecord: ProgressRecord | undefined,
          effectiveDate: string,
          dayStartHour: number,
        ): { nextTasks: Task[] | null; updatedTask?: Task } => {
          if (!deletedRecord) {
            return { nextTasks: null };
          }
          const revertedTasks = buildRevertedTasksForDeletedProgressRecord(
            tasks,
            deletedRecord,
            effectiveDate,
            dayStartHour,
            nowIso,
          );
          const baseTasks = revertedTasks ?? tasks;
          const restoreStatus = options?.restoreManualStatus;
          const owner = baseTasks.find(
            (item) => item.id === deletedRecord.taskId && !item.deletedAt && isProjectTask(item),
          );
          if (
            (restoreStatus === 'paused' || restoreStatus === 'not_started')
            && owner
            && getProjectStatus(owner, effectiveDate, dayStartHour) !== 'completed'
          ) {
            const manualOwner: Task = {
              ...applyManualProjectStatus(owner, restoreStatus, effectiveDate, dayStartHour),
              updatedAt: nowIso,
            };
            return {
              nextTasks: baseTasks.map((item) => (item.id === manualOwner.id ? manualOwner : item)),
              updatedTask: manualOwner,
            };
          }
          return {
            nextTasks: revertedTasks,
            updatedTask: revertedTasks ? owner : undefined,
          };
        };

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

            const { nextTasks, updatedTask } = resolveTasksAfterDelete(
              tasks,
              deletedRecord,
              effectiveDate,
              dayStartHour,
            );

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
                ...(updatedTask ? { task: updatedTask } : {}),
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

        if (!deps.progressRepo && !deps.taskRepo && appRepo) {
          const snapshot = await appRepo.readSnapshot();
          const dayStartHour = normalizeDayStartHour(snapshot?.settings?.schedule?.dayStartHour);
          const effectiveDate = formatLogicalDate(nowIso, dayStartHour);
          const progressRecords = Array.isArray(snapshot?.progressRecords) ? snapshot.progressRecords : [];
          const tasks = Array.isArray(snapshot?.tasks) ? snapshot.tasks : [];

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

          const { nextTasks, updatedTask } = resolveTasksAfterDelete(
            tasks,
            deletedRecord,
            effectiveDate,
            dayStartHour,
          );

          if (typeof appRepo.writeCollections === 'function') {
            await appRepo.writeCollections({
              progressRecords: nextProgressRecords,
              ...(nextTasks ? { tasks: nextTasks } : {}),
            });
          } else {
            await writeProgressRecordsList(nextProgressRecords);
            if (nextTasks) {
              try {
                await writeTasksList(nextTasks);
              } catch (error) {
                await writeProgressRecordsList(progressRecords).catch(() => undefined);
                throw error;
              }
            }
          }

          return {
            changed: true,
            record: deletedRecord,
            ...(updatedTask ? { task: updatedTask } : {}),
            progressRecords: nextProgressRecords,
          };
        }

        if ((!deps.progressRepo || !deps.taskRepo) && !appRepo) {
          invalidateRawDbSnapshot();
        }
        const { date: effectiveDate, dayStartHour } = await resolveEffectiveContext(undefined, nowIso);
        const [progressRecords, tasks] = await Promise.all([
          readProgressRecordsList(),
          readTasksList(),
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

        let updatedTask: Task | undefined;
        if (changed) {
          await writeProgressRecordsList(nextProgressRecords);

          const resolved = resolveTasksAfterDelete(
            tasks,
            deletedRecord,
            effectiveDate,
            dayStartHour,
          );
          updatedTask = resolved.updatedTask;
          if (resolved.nextTasks) {
            try {
              await writeTasksList(resolved.nextTasks);
            } catch (error) {
              await writeProgressRecordsList(progressRecords).catch(() => undefined);
              throw error;
            }
          }
        }

        return {
          changed,
          record: deletedRecord,
          ...(updatedTask ? { task: updatedTask } : {}),
          progressRecords: changed ? nextProgressRecords : progressRecords,
        };
      }),
    softDeleteTaskProgressRecords: (taskId, options, nowIso = new Date().toISOString()) =>
      enqueueCollectionOp('progressRecords', async () => {
        if (!deps.progressRepo && !appRepo) {
          invalidateRawDbSnapshot();
        }
        const progressRecords = await readProgressRecordsList();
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
          await writeProgressRecordsList(nextProgressRecords);
        }

        return {
          changed: removedCount > 0,
          removedCount,
          progressRecords: removedCount > 0 ? nextProgressRecords : progressRecords,
        };
      }),
    commitTaskEditWithProgressReconcile,
    saveProjectTaskModeUpdate: commitTaskEditWithProgressReconcile,
  };
};

const defaultTaskProgressCommands = createTaskProgressCommands();

export const applyTaskProgress = defaultTaskProgressCommands.applyTaskProgress;
export const setProjectTaskStatus = defaultTaskProgressCommands.setProjectTaskStatus;
export const softDeleteProgressRecord = defaultTaskProgressCommands.softDeleteProgressRecord;
export const softDeleteTaskProgressRecords = defaultTaskProgressCommands.softDeleteTaskProgressRecords;
export const commitTaskEditWithProgressReconcile = defaultTaskProgressCommands.commitTaskEditWithProgressReconcile;
export const saveProjectTaskModeUpdate = defaultTaskProgressCommands.saveProjectTaskModeUpdate;
