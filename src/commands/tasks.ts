import type { DBData, Task, TaskOccurrenceRecord } from '../types';
import {
  appRepository,
  readCollectionGeneration,
  writeCollectionWithConflictGuard,
  type AppRepository,
} from '../repositories/appRepository';
import { taskRepository, type TaskRepository } from '../repositories/taskRepository';
import {
  buildTaskOccurrenceRecordId,
  matchesRecurringTaskOnDate,
  resolveRecurringOccurrenceTask,
} from '../services/recurringTasks';
import { invalidateRawDbSnapshot } from '../services/dbSnapshot';
import { isDBGenerationConflictError } from '../services/db';
import { hasRecurringScheduleChanged } from '../shared/recurringOccurrenceReconcile';
import { cleanupOrphanedTaskDependentsInCollections } from '../shared/taskCleanup';
import { sanitizeTaskTitle } from '../shared/taskTitle';
import { enqueueCollectionOp, enqueueCollectionOps } from '../utils/commandQueue';
import { buildFocusDayRecords, resolveFocusTaskTargetId } from './focus';
import { computeNonFocusProgressDeltaWhileDeleted, getUnitTypeForTask } from '../services/progressRecords';
import { isProjectTask, syncProjectTask } from '../services/projectRules';
import { formatLogicalDate, isValidCalendarDate, normalizeDayStartHour } from '../utils/logicalDate';
import { MAX_SAFE_PROGRESS_VALUE } from '../utils/progressTime';
import { isActiveFocusLog } from '../utils/syncFilters';

export interface SetTaskCompletedResult {
  changed: boolean;
  task?: Task;
}

export interface SaveTaskResult {
  task: Task;
  tasks: Task[];
  created: boolean;
  changed?: boolean;
}

export interface SaveTasksResult {
  tasks: Task[];
  savedTasks: Task[];
}

export interface UpdateTaskFieldsPatch {
  title?: string;
  description?: string;
  planDate?: string;
  estimatedTime?: number;
  startTime?: string;
  endTime?: string;
  color?: string;
  scene?: Task['scene'];
  quadrant?: Task['quadrant'];
  status?: Task['status'];
}

export interface SoftDeleteTaskResult extends SetTaskCompletedResult {
  tasks?: Task[];
}

export interface UpdateTaskResult extends SetTaskCompletedResult {
  tasks?: Task[];
}

export interface DeleteTasksResult {
  changed: boolean;
  tasks: Task[];
  removedCount?: number;
}

export interface TaskCommands {
  setTaskCompleted: (taskId: string, completed: boolean, nowIso?: string) => Promise<SetTaskCompletedResult>;
  completeTask: (taskId: string, nowIso?: string) => Promise<SetTaskCompletedResult>;
  uncompleteTask: (taskId: string, nowIso?: string) => Promise<SetTaskCompletedResult>;
  saveTask: (task: Task, nowIso?: string) => Promise<SaveTaskResult>;
  saveTasks: (tasks: Task[], nowIso?: string) => Promise<SaveTasksResult>;
  patchTask: (
    taskId: string,
    updater: (latest: Task) => Task | null,
    nowIso?: string,
  ) => Promise<UpdateTaskResult>;
  updateTaskFields: (
    taskId: string,
    patch: UpdateTaskFieldsPatch,
    nowIso?: string,
  ) => Promise<UpdateTaskResult>;
  softDeleteTask: (taskId: string, nowIso?: string) => Promise<SoftDeleteTaskResult>;
  setTaskPlanDate: (taskId: string, planDate?: string, nowIso?: string) => Promise<UpdateTaskResult>;
  restoreDeletedTask: (taskId: string, nowIso?: string) => Promise<UpdateTaskResult>;
  permanentlyDeleteTask: (taskId: string) => Promise<DeleteTasksResult>;
  clearDeletedTasks: () => Promise<DeleteTasksResult>;
  purgeExpiredDeletedTasks: (retentionDays?: number, now?: Date | string | number) => Promise<DeleteTasksResult>;
}

const RECURRING_TASK_OCCURRENCE_ID_REGEX = /^(.+):(\d{4}-\d{2}-\d{2})$/;

const parseRecurringOccurrenceId = (
  taskId: string,
): { baseTaskId: string; occurrenceDate: string } | null => {
  const match = RECURRING_TASK_OCCURRENCE_ID_REGEX.exec(taskId);
  if (!match) {
    return null;
  }

  const baseTaskId = match[1];
  const occurrenceDate = match[2];
  if (!baseTaskId || !isValidCalendarDate(occurrenceDate)) {
    return null;
  }

  return {
    baseTaskId,
    occurrenceDate,
  };
};

export const createTaskCommands = (
  deps: { taskRepo?: TaskRepository; appRepo?: AppRepository } = {},
): TaskCommands => {
  const taskRepo = deps.taskRepo ?? taskRepository;
  const appRepo = deps.appRepo ?? appRepository;
  const canAccessAppRepo = Boolean(deps.appRepo) || !deps.taskRepo;

  const isResolvedRecurringOccurrenceTask = (task: Task): boolean =>
    task.occurrenceMeta?.source === 'resolved-recurring-occurrence'
    && task.id === buildTaskOccurrenceRecordId(
      task.occurrenceMeta.taskId,
      task.occurrenceMeta.occurrenceDate,
    );

  const resolveOccurrenceFromSnapshot = (
    snapshot: Pick<DBData, 'tasks' | 'taskOccurrences'> & { settings?: DBData['settings'] },
    taskId: string,
  ): Task | undefined => {
    if (snapshot.tasks.some((task) => task.id === taskId)) {
      return undefined;
    }

    const parsed = parseRecurringOccurrenceId(taskId);
    if (!parsed || !findBaseRecurringTask(snapshot.tasks, parsed.baseTaskId)) {
      return undefined;
    }

    const startOfWeek: 0 | 1 = snapshot.settings?.schedule?.startOfWeek === 0 ? 0 : 1;
    return resolveRecurringOccurrenceTask(
      snapshot,
      parsed.baseTaskId,
      parsed.occurrenceDate,
      { startOfWeek },
    );
  };

  const readAppCollection = async <K extends 'focusLogs' | 'progressRecords' | 'taskOccurrences' | 'courses'>(
    key: K,
  ): Promise<NonNullable<DBData[K]>> => {
    if (typeof appRepo.readCollection === 'function') {
      return ((await appRepo.readCollection(key)) ?? []) as NonNullable<DBData[K]>;
    }
    if (typeof appRepo.readSnapshot === 'function') {
      const snapshot = await appRepo.readSnapshot();
      return (snapshot[key] ?? []) as NonNullable<DBData[K]>;
    }
    return [] as NonNullable<DBData[K]>;
  };

  const invalidateDefaultSnapshot = () => {
    if (!deps.appRepo && !deps.taskRepo) {
      invalidateRawDbSnapshot();
    }
  };

  const MAX_CONFLICT_ATTEMPTS = 3;

  const canUseAtomicPurge = (): boolean =>
    !deps.taskRepo
    && typeof appRepo.readSnapshot === 'function'
    && typeof appRepo.writeCollections === 'function'
    && (
      Boolean(deps.appRepo)
      || (typeof window !== 'undefined' && typeof window.electronAPI?.dbWrite === 'function')
    );

  const canGuardTasksGeneration = (): boolean =>
    !deps.taskRepo
    && !deps.appRepo
    && typeof window !== 'undefined'
    && typeof window.electronAPI?.dbGetGenerations === 'function';

  const readDefaultGenerationsSnapshot = () => (
    !deps.appRepo && typeof window !== 'undefined'
      ? window.electronAPI?.dbGetGenerations?.()
      : undefined
  );

  const collectExpectedGenerations = (
    patch: Partial<DBData>,
    genSnap: { collectionGenerations?: Partial<Record<keyof DBData, number>> } | undefined,
  ): Partial<Record<keyof DBData, number>> => {
    const expectedGenerations: Partial<Record<keyof DBData, number>> = {};
    for (const key of Object.keys(patch) as Array<keyof DBData>) {
      const gen = genSnap?.collectionGenerations?.[key];
      if (typeof gen === 'number') {
        expectedGenerations[key] = gen;
      }
    }
    return expectedGenerations;
  };

  const writeTasksOnlyWithGuardUnlocked = async <T>(
    buildNext: (tasks: Task[]) => { changed: boolean; nextTasks: Task[]; result: T },
  ): Promise<T> => {
    const canGuardGen = canGuardTasksGeneration();
    const maxAttempts = canGuardGen ? MAX_CONFLICT_ATTEMPTS : 1;
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      invalidateDefaultSnapshot();
      const expectedGen = canGuardGen ? await readCollectionGeneration('tasks') : undefined;
      const tasks = await taskRepo.readAll();
      const built = buildNext(tasks);
      if (!built.changed) {
        return built.result;
      }
      if (!canGuardGen) {
        await taskRepo.writeAll(built.nextTasks);
        return built.result;
      }
      try {
        await writeCollectionWithConflictGuard(appRepo, 'tasks', built.nextTasks, expectedGen);
        return built.result;
      } catch (error) {
        if (isDBGenerationConflictError(error) && attempt + 1 < maxAttempts) {
          continue;
        }
        throw error;
      }
    }
    throw new Error('Failed to update tasks after conflict retries');
  };

  const cleanupOrphanedTaskDependentsDirect = async (remainingTaskIds: Set<string>): Promise<void> => {
    if (!canAccessAppRepo || typeof appRepo.writeCollection !== 'function') {
      return;
    }

    if (!deps.appRepo) invalidateRawDbSnapshot();
    const canGuardGenerations = !deps.appRepo;
    const maxCleanupAttempts = canGuardGenerations ? 3 : 1;
    for (let attempt = 0; attempt < maxCleanupAttempts; attempt += 1) {
      if (attempt > 0) invalidateRawDbSnapshot();
      const genSnap = canGuardGenerations && typeof window !== 'undefined'
        ? await window.electronAPI?.dbGetGenerations?.()
        : undefined;
      const [progressRecords, taskOccurrences, courses, focusLogs] = await Promise.all([
        readAppCollection('progressRecords'),
        readAppCollection('taskOccurrences'),
        readAppCollection('courses'),
        readAppCollection('focusLogs'),
      ]);
      const cleaned = cleanupOrphanedTaskDependentsInCollections({
        remainingTaskIds,
        progressRecords,
        taskOccurrences,
        courses,
        focusLogs,
      });

      const patch: Partial<DBData> = {};
      const expectedGenerations: Partial<Record<keyof DBData, number>> = {};
      if (cleaned.progressRecordsChanged) {
        patch.progressRecords = cleaned.progressRecords;
        if (genSnap?.collectionGenerations?.progressRecords !== undefined) {
          expectedGenerations.progressRecords = genSnap.collectionGenerations.progressRecords;
        }
      }
      if (cleaned.taskOccurrencesChanged) {
        patch.taskOccurrences = cleaned.taskOccurrences;
        if (genSnap?.collectionGenerations?.taskOccurrences !== undefined) {
          expectedGenerations.taskOccurrences = genSnap.collectionGenerations.taskOccurrences;
        }
      }
      if (cleaned.coursesChanged) {
        patch.courses = cleaned.courses;
        if (genSnap?.collectionGenerations?.courses !== undefined) {
          expectedGenerations.courses = genSnap.collectionGenerations.courses;
        }
      }
      if (cleaned.focusLogsChanged) {
        patch.focusLogs = cleaned.focusLogs;
        if (genSnap?.collectionGenerations?.focusLogs !== undefined) {
          expectedGenerations.focusLogs = genSnap.collectionGenerations.focusLogs;
        }
      }

      if (Object.keys(patch).length === 0) {
        return;
      }

      try {
        if (canGuardGenerations && typeof appRepo.writeCollections === 'function') {
          await appRepo.writeCollections(patch, {
            ...(Object.keys(expectedGenerations).length > 0
              ? { expectedGenerations, conflictMode: 'reject' as const }
              : {}),
          });
        } else {
          if (cleaned.progressRecordsChanged) {
            await writeCollectionWithConflictGuard(
              appRepo,
              'progressRecords',
              cleaned.progressRecords,
              expectedGenerations.progressRecords,
            );
          }
          if (cleaned.taskOccurrencesChanged) {
            await writeCollectionWithConflictGuard(
              appRepo,
              'taskOccurrences',
              cleaned.taskOccurrences,
              expectedGenerations.taskOccurrences,
            );
          }
          if (cleaned.coursesChanged) {
            await writeCollectionWithConflictGuard(
              appRepo,
              'courses',
              cleaned.courses,
              expectedGenerations.courses,
            );
          }
          if (cleaned.focusLogsChanged) {
            await writeCollectionWithConflictGuard(
              appRepo,
              'focusLogs',
              cleaned.focusLogs,
              expectedGenerations.focusLogs,
            );
          }
        }
        return;
      } catch (error) {
        if (isDBGenerationConflictError(error) && attempt + 1 < maxCleanupAttempts) {
          continue;
        }
        throw error;
      }
    }
  };

  const getRelevantRecurringTemplatesForCleanup = (
    updatedPairs: Array<{ existingTask?: Task; normalizedTask: Task }>,
  ) => updatedPairs.filter(({ existingTask, normalizedTask }) => (
    existingTask?.dateMode === 'recurring'
    && !existingTask.occurrenceMeta
    && !normalizedTask.occurrenceMeta
    && (
      normalizedTask.dateMode !== 'recurring'
      || hasRecurringScheduleChanged(existingTask, normalizedTask)
    )
  ));

  const computeTaskOccurrencesCleanup = (
    relevantTemplates: Array<{ existingTask?: Task; normalizedTask: Task }>,
    existingOccurrences: NonNullable<DBData['taskOccurrences']>,
    startOfWeek: 0 | 1,
    nowIso: string,
  ): { changed: boolean; nextOccurrences: NonNullable<DBData['taskOccurrences']> } => {
    if (relevantTemplates.length === 0 || existingOccurrences.length === 0) {
      return { changed: false, nextOccurrences: existingOccurrences };
    }

    const templateById = new Map(
      relevantTemplates.map(({ normalizedTask }) => [normalizedTask.id, normalizedTask] as const),
    );
    let occurrencesChanged = false;
    const nextOccurrences = existingOccurrences.map((record) => {
      if (record.deletedAt) {
        return record;
      }
      const nextTemplate = templateById.get(record.taskId);
      if (!nextTemplate) {
        return record;
      }

      if (nextTemplate.dateMode !== 'recurring') {
        occurrencesChanged = true;
        return {
          ...record,
          updatedAt: nowIso,
          deletedAt: nowIso,
        };
      }

      if (
        !record.effectiveDate
        && !matchesRecurringTaskOnDate(nextTemplate, record.occurrenceDate, { startOfWeek })
      ) {
        occurrencesChanged = true;
        if (record.statusOverride === 'completed') {
          return {
            ...record,
            effectiveDate: record.occurrenceDate,
            updatedAt: nowIso,
          };
        }
        return {
          ...record,
          updatedAt: nowIso,
          deletedAt: nowIso,
        };
      }

      if (
        record.effectiveDate
        && nextTemplate.recurringRule?.until
        && isValidCalendarDate(nextTemplate.recurringRule.until)
        && record.effectiveDate > nextTemplate.recurringRule.until
        && record.statusOverride !== 'completed'
      ) {
        occurrencesChanged = true;
        return {
          ...record,
          updatedAt: nowIso,
          deletedAt: nowIso,
        };
      }

      return record;
    });

    return { changed: occurrencesChanged, nextOccurrences };
  };

  const cleanupTaskOccurrencesForUpdatedTemplatesUnlocked = async (
    updatedPairs: Array<{ existingTask?: Task; normalizedTask: Task }>,
    nowIso: string,
  ): Promise<void> => {
    if (!canAccessAppRepo || typeof appRepo.writeCollection !== 'function') {
      return;
    }

    const relevantTemplates = getRelevantRecurringTemplatesForCleanup(updatedPairs);
    if (relevantTemplates.length === 0) {
      return;
    }

    const canGuardGen = !deps.appRepo;
    for (let attempt = 0; attempt < (canGuardGen ? MAX_CONFLICT_ATTEMPTS : 1); attempt += 1) {
      if (attempt > 0) invalidateRawDbSnapshot();
      const occGen = canGuardGen ? await readCollectionGeneration('taskOccurrences') : undefined;
      const existingOccurrences = await readAppCollection('taskOccurrences');
      if (existingOccurrences.length === 0) {
        return;
      }

      const needsScheduleContext = relevantTemplates.some(
        ({ normalizedTask }) => normalizedTask.dateMode === 'recurring',
      );
      let startOfWeek: 0 | 1 = 1;
      if (needsScheduleContext && typeof appRepo.readSnapshot === 'function') {
        const snapshot = await appRepo.readSnapshot().catch(() => undefined);
        startOfWeek = snapshot?.settings?.schedule?.startOfWeek === 0 ? 0 : 1;
      }

      const { changed: occurrencesChanged, nextOccurrences } = computeTaskOccurrencesCleanup(
        relevantTemplates,
        existingOccurrences,
        startOfWeek,
        nowIso,
      );

      if (!occurrencesChanged) {
        return;
      }
      try {
        await writeCollectionWithConflictGuard(appRepo, 'taskOccurrences', nextOccurrences, occGen);
        return;
      } catch (error) {
        if (isDBGenerationConflictError(error) && attempt + 1 < MAX_CONFLICT_ATTEMPTS && canGuardGen) {
          continue;
        }
        throw error;
      }
    }
  };

  const buildProgressCleanupMap = (
    updatedPairs: Array<{ existingTask?: Task; normalizedTask: Task }>,
  ): Map<string, ReturnType<typeof getUnitTypeForTask> | null> => {
    const cleanupByTaskId = new Map<string, ReturnType<typeof getUnitTypeForTask> | null>();
    for (const { existingTask, normalizedTask } of updatedPairs) {
      if (!existingTask || existingTask.occurrenceMeta || normalizedTask.occurrenceMeta) {
        continue;
      }
      if (!isProjectTask(existingTask)) {
        continue;
      }
      if (!isProjectTask(normalizedTask)) {
        cleanupByTaskId.set(normalizedTask.id, null);
        continue;
      }
      const prevUnitType = getUnitTypeForTask(existingTask);
      const nextUnitType = getUnitTypeForTask(normalizedTask);
      if (prevUnitType !== nextUnitType) {
        cleanupByTaskId.set(normalizedTask.id, nextUnitType);
      }
    }
    return cleanupByTaskId;
  };

  const computeProgressRecordsCleanup = (
    cleanupByTaskId: Map<string, ReturnType<typeof getUnitTypeForTask> | null>,
    existingRecords: NonNullable<DBData['progressRecords']>,
    nowIso: string,
  ): { changed: boolean; nextRecords: NonNullable<DBData['progressRecords']> } => {
    if (cleanupByTaskId.size === 0 || existingRecords.length === 0) {
      return { changed: false, nextRecords: existingRecords };
    }

    let recordsChanged = false;
    const nextRecords = existingRecords.map((record) => {
      if (record.deletedAt || !cleanupByTaskId.has(record.taskId)) {
        return record;
      }
      const keepUnitType = cleanupByTaskId.get(record.taskId);
      if (keepUnitType === null || record.unitType !== keepUnitType) {
        recordsChanged = true;
        return {
          ...record,
          deletedAt: nowIso,
        };
      }
      return record;
    });

    return { changed: recordsChanged, nextRecords };
  };

  const cleanupProgressRecordsForUpdatedTasksUnlocked = async (
    updatedPairs: Array<{ existingTask?: Task; normalizedTask: Task }>,
    nowIso: string,
  ): Promise<void> => {
    if (!canAccessAppRepo || typeof appRepo.writeCollection !== 'function') {
      return;
    }

    const cleanupByTaskId = buildProgressCleanupMap(updatedPairs);
    if (cleanupByTaskId.size === 0) {
      return;
    }

    const canGuardGen = !deps.appRepo;
    for (let attempt = 0; attempt < (canGuardGen ? MAX_CONFLICT_ATTEMPTS : 1); attempt += 1) {
      if (attempt > 0) invalidateRawDbSnapshot();
      const progGen = canGuardGen ? await readCollectionGeneration('progressRecords') : undefined;
      const existingRecords = await readAppCollection('progressRecords');
      if (existingRecords.length === 0) {
        return;
      }

      const { changed: recordsChanged, nextRecords } = computeProgressRecordsCleanup(
        cleanupByTaskId,
        existingRecords,
        nowIso,
      );

      if (!recordsChanged) {
        return;
      }
      try {
        await writeCollectionWithConflictGuard(appRepo, 'progressRecords', nextRecords, progGen);
        return;
      } catch (error) {
        if (isDBGenerationConflictError(error) && attempt + 1 < MAX_CONFLICT_ATTEMPTS && canGuardGen) {
          continue;
        }
        throw error;
      }
    }
  };

  const writeTasksWithCleanupAtomicUnlocked = async <T>(
    buildNext: (tasks: Task[]) => {
      changed: boolean;
      nextTasks: Task[];
      updatedPairs: Array<{ existingTask?: Task; normalizedTask: Task }>;
      result: T;
    },
    nowIso: string,
  ): Promise<T> => {
    if (canUseAtomicPurge()) {
      for (let attempt = 0; attempt < MAX_CONFLICT_ATTEMPTS; attempt += 1) {
        invalidateDefaultSnapshot();
        const genSnap = await readDefaultGenerationsSnapshot();
        const snapshot = await appRepo.readSnapshot();
        const existingTasks = Array.isArray(snapshot.tasks) ? snapshot.tasks : [];
        const built = buildNext(existingTasks);
        if (!built.changed) {
          return built.result;
        }

        const startOfWeek: 0 | 1 = snapshot.settings?.schedule?.startOfWeek === 0 ? 0 : 1;
        const relevantTemplates = getRelevantRecurringTemplatesForCleanup(built.updatedPairs);
        const occCleanup = computeTaskOccurrencesCleanup(
          relevantTemplates,
          Array.isArray(snapshot.taskOccurrences) ? snapshot.taskOccurrences : [],
          startOfWeek,
          nowIso,
        );
        const progCleanup = computeProgressRecordsCleanup(
          buildProgressCleanupMap(built.updatedPairs),
          Array.isArray(snapshot.progressRecords) ? snapshot.progressRecords : [],
          nowIso,
        );

        const patch: Partial<DBData> = {
          tasks: built.nextTasks,
          ...(occCleanup.changed ? { taskOccurrences: occCleanup.nextOccurrences } : {}),
          ...(progCleanup.changed ? { progressRecords: progCleanup.nextRecords } : {}),
        };
        const expectedGenerations = collectExpectedGenerations(patch, genSnap);

        try {
          await appRepo.writeCollections!(patch, {
            ...(Object.keys(expectedGenerations).length > 0 ? { expectedGenerations } : {}),
            conflictMode: 'reject',
          });
          return built.result;
        } catch (error) {
          if (isDBGenerationConflictError(error) && attempt + 1 < MAX_CONFLICT_ATTEMPTS) {
            continue;
          }
          throw error;
        }
      }
      throw new Error('Failed to save tasks after conflict retries');
    }

    invalidateDefaultSnapshot();
    const existingTasks = await taskRepo.readAll();
    const built = buildNext(existingTasks);
    if (!built.changed) {
      return built.result;
    }

    await taskRepo.writeAll(built.nextTasks);
    await cleanupTaskOccurrencesForUpdatedTemplatesUnlocked(built.updatedPairs, nowIso);
    await cleanupProgressRecordsForUpdatedTasksUnlocked(built.updatedPairs, nowIso);
    return built.result;
  };

  const upsertTaskOccurrenceRecord = async (
    record: TaskOccurrenceRecord,
    options?: { replace?: boolean },
  ): Promise<TaskOccurrenceRecord[]> => {
    const canGuardGen = !deps.appRepo;
    for (let attempt = 0; attempt < (canGuardGen ? 3 : 1); attempt += 1) {
      if (attempt > 0) invalidateRawDbSnapshot();
      const occGen = canGuardGen ? await readCollectionGeneration('taskOccurrences') : undefined;
      const existingRecords = await readAppCollection('taskOccurrences');
      const existingIndex = existingRecords.findIndex((item) => item.id === record.id);
      const nextRecords = [...existingRecords];
      const sanitizedRecord: TaskOccurrenceRecord = { ...record };
      delete sanitizedRecord.deletedAt;

      if (existingIndex >= 0) {
        const existingItem = nextRecords[existingIndex];
        nextRecords[existingIndex] = (options?.replace || Boolean(existingItem.deletedAt))
          ? sanitizedRecord
          : {
              ...existingItem,
              ...sanitizedRecord,
            };
      } else {
        nextRecords.push(sanitizedRecord);
      }

      try {
        await writeCollectionWithConflictGuard(appRepo, 'taskOccurrences', nextRecords, occGen);
        return nextRecords;
      } catch (error) {
        if (isDBGenerationConflictError(error) && attempt + 1 < 3 && canGuardGen) {
          continue;
        }
        throw error;
      }
    }
    throw new Error('更新周期任务实例冲突次数过多，请重试');
  };

  const buildOccurrenceRecordBase = (
    occurrenceTask: Task,
    nowIso: string,
    existingRecord?: TaskOccurrenceRecord,
  ): TaskOccurrenceRecord => ({
    id: occurrenceTask.id,
    taskId: occurrenceTask.occurrenceMeta!.taskId,
    occurrenceDate: occurrenceTask.occurrenceMeta!.occurrenceDate,
    createdAt: existingRecord?.createdAt ?? nowIso,
    updatedAt: nowIso,
  });

  const findBaseRecurringTask = (
    tasks: Task[],
    taskId: string,
  ): Task | undefined => tasks.find(
    (task) => task.id === taskId && task.dateMode === 'recurring' && task.recurringRule && !task.deletedAt && !task.archived,
  );

  const resolveEffectiveDateForOccurrenceSave = (
    baseTask: Task,
    occurrenceDate: string,
    planDate: string | undefined,
    existingRecord: TaskOccurrenceRecord | undefined,
    startOfWeek: 0 | 1,
  ): string | undefined => {
    if (planDate && planDate !== occurrenceDate) {
      return planDate;
    }
    if (
      Boolean(existingRecord?.effectiveDate)
      && !matchesRecurringTaskOnDate(baseTask, occurrenceDate, { startOfWeek })
    ) {
      return occurrenceDate;
    }
    return undefined;
  };

  const assertOccurrenceDateWithinUntil = (
    baseTask: Task,
    effectiveDate: string | undefined,
    status: Task['status'] | undefined,
  ): void => {
    const until = baseTask.recurringRule?.until;
    if (!until) {
      return;
    }
    if (!isValidCalendarDate(until)) {
      if (status !== 'completed') {
        throw new Error('重复日程截止日期无效');
      }
      return;
    }
    if (effectiveDate && status !== 'completed' && effectiveDate > until) {
      throw new Error(`重复日程不能调整到截止日期（${until}）之后`);
    }
  };

  const applyRecurringOccurrenceUpdateUnlocked = async (
    snapshot: Pick<DBData, 'tasks' | 'taskOccurrences'> & { settings?: DBData['settings'] },
    baseTask: Task,
    currentOccurrenceTask: Task,
    updater: (
      baseTask: Task,
      currentOccurrenceTask: Task,
      existingRecord?: TaskOccurrenceRecord,
    ) => TaskOccurrenceRecord | null,
    nowIso: string,
    options?: { replace?: boolean },
  ): Promise<UpdateTaskResult> => {
    const existingRecord = (snapshot.taskOccurrences ?? []).find(
      (item) => item.id === currentOccurrenceTask.id && !item.deletedAt,
    );
    const nextRecord = updater(baseTask, currentOccurrenceTask, existingRecord);
    if (!nextRecord) {
      return {
        changed: false,
        task: currentOccurrenceTask,
        tasks: snapshot.tasks,
      };
    }
    const nextRecords = await upsertTaskOccurrenceRecord(nextRecord, options);
    const startOfWeek: 0 | 1 = snapshot.settings?.schedule?.startOfWeek === 0 ? 0 : 1;
    const nextResolvedTask = resolveRecurringOccurrenceTask(
      {
        tasks: snapshot.tasks,
        taskOccurrences: nextRecords,
        settings: snapshot.settings,
      },
      currentOccurrenceTask.occurrenceMeta!.taskId,
      currentOccurrenceTask.occurrenceMeta!.occurrenceDate,
      { startOfWeek },
    )
      ?? {
        ...currentOccurrenceTask,
        updatedAt: nowIso,
      };

    return {
      changed: true,
      task: nextResolvedTask,
      tasks: snapshot.tasks,
    };
  };

  type ResolvedTaskTarget =
    | { kind: 'regular' }
    | {
        kind: 'recurring';
        snapshot: DBData;
        baseTask: Task;
        currentOccurrenceTask: Task;
      }
    | { kind: 'missing'; tasks: Task[] };

  const resolveTaskTargetUnlocked = async (
    taskId: string,
    parsedOccurrenceId: { baseTaskId: string; occurrenceDate: string },
  ): Promise<ResolvedTaskTarget> => {
    if (deps.taskRepo && !deps.appRepo) {
      const tasks = await taskRepo.readAll();
      if (tasks.some((task) => task.id === taskId)) {
        return { kind: 'regular' };
      }
      if (!findBaseRecurringTask(tasks, parsedOccurrenceId.baseTaskId)) {
        return { kind: 'missing', tasks };
      }
    }

    if (!deps.appRepo) invalidateRawDbSnapshot();
    const snapshot = await appRepo.readSnapshot();
    if (snapshot.tasks.some((task) => task.id === taskId)) {
      return { kind: 'regular' };
    }

    const baseTask = findBaseRecurringTask(snapshot.tasks, parsedOccurrenceId.baseTaskId);
    if (!baseTask) {
      return { kind: 'missing', tasks: snapshot.tasks };
    }

    const currentOccurrenceTask = resolveOccurrenceFromSnapshot(snapshot, taskId);
    if (!currentOccurrenceTask?.occurrenceMeta) {
      return { kind: 'missing', tasks: snapshot.tasks };
    }

    return {
      kind: 'recurring',
      snapshot,
      baseTask,
      currentOccurrenceTask,
    };
  };

  const normalizeTaskForSave = (
    task: Task,
    nowIso: string,
    existingTask?: Task,
  ): Task => {
    const normalizedTask: Task = {
      ...(existingTask ?? {}),
      ...task,
      createdAt: task.createdAt ?? existingTask?.createdAt ?? nowIso,
      updatedAt: nowIso,
    };

    if (typeof normalizedTask.title === 'string') {
      normalizedTask.title =
        sanitizeTaskTitle(normalizedTask.title)
        || existingTask?.title
        || normalizedTask.title.trim();
    }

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
      }
    }

    if (task.deletedAt !== undefined) {
      normalizedTask.deletedAt = task.deletedAt;
    } else if (existingTask?.deletedAt !== undefined) {
      normalizedTask.deletedAt = existingTask.deletedAt;
    }

    return normalizedTask;
  };

  const setTaskCompletedRegularUnlocked = async (
    taskId: string,
    completed: boolean,
    nowIso: string,
  ): Promise<SetTaskCompletedResult> => writeTasksOnlyWithGuardUnlocked((tasks) => {
    let changed = false;
    let updatedTask: Task | undefined;

    const nextTasks = tasks.map((task) => {
      if (task.id !== taskId || task.deletedAt || task.dateMode === 'recurring' || isProjectTask(task)) {
        return task;
      }

      const nextStatus = completed ? 'completed' : 'todo';
      const needsUpdate = task.status !== nextStatus;
      if (!needsUpdate) {
        updatedTask = task;
        return task;
      }

      changed = true;
      updatedTask = {
        ...task,
        status: nextStatus,
        updatedAt: nowIso,
      };
      return updatedTask;
    });

    return {
      changed,
      nextTasks,
      result: {
        changed,
        task: updatedTask,
      },
    };
  });

  const setTaskCompleted = async (
    taskId: string,
    completed: boolean,
    nowIso = new Date().toISOString(),
  ): Promise<SetTaskCompletedResult> => {
    const parsedOccurrenceId = parseRecurringOccurrenceId(taskId);
    if (!parsedOccurrenceId) {
      return enqueueCollectionOp('tasks', () =>
        setTaskCompletedRegularUnlocked(taskId, completed, nowIso),
      );
    }

    return enqueueCollectionOps(['taskOccurrences', 'tasks'], async () => {
      const target = await resolveTaskTargetUnlocked(taskId, parsedOccurrenceId);
      if (target.kind === 'regular') {
        return setTaskCompletedRegularUnlocked(taskId, completed, nowIso);
      }
      if (target.kind === 'missing') {
        return {
          changed: false,
          task: undefined,
        };
      }

      const nextStatus = completed ? 'completed' : 'todo';
      const { snapshot, currentOccurrenceTask } = target;
      if (currentOccurrenceTask.status === nextStatus) {
        return {
          changed: false,
          task: currentOccurrenceTask,
        };
      }

      const existingRecord = (snapshot.taskOccurrences ?? []).find(
        (item) => item.id === currentOccurrenceTask.id && !item.deletedAt,
      );
      const resolvedTargetDate = existingRecord?.effectiveDate ?? currentOccurrenceTask.occurrenceMeta!.occurrenceDate;
      assertOccurrenceDateWithinUntil(target.baseTask, resolvedTargetDate, nextStatus);
      const nextRecord: TaskOccurrenceRecord = {
        ...buildOccurrenceRecordBase(currentOccurrenceTask, nowIso, existingRecord),
        statusOverride: nextStatus,
      };
      const nextRecords = await upsertTaskOccurrenceRecord(nextRecord);
      const startOfWeek: 0 | 1 = snapshot.settings?.schedule?.startOfWeek === 0 ? 0 : 1;
      const nextResolvedTask = resolveRecurringOccurrenceTask(
        {
          tasks: snapshot.tasks,
          taskOccurrences: nextRecords,
          settings: snapshot.settings,
        },
        currentOccurrenceTask.occurrenceMeta!.taskId,
        currentOccurrenceTask.occurrenceMeta!.occurrenceDate,
        { startOfWeek },
      ) ?? {
        ...currentOccurrenceTask,
        status: nextStatus,
        updatedAt: nowIso,
      };

      return {
        changed: true,
        task: nextResolvedTask,
      };
    });
  };

  const saveTaskUnlocked = async (
    task: Task,
    nowIso: string,
  ): Promise<SaveTaskResult> => writeTasksWithCleanupAtomicUnlocked((tasks) => {
    const existingTask = tasks.find((item) => item.id === task.id);
    const normalizedTask = normalizeTaskForSave(task, nowIso, existingTask);
    const created = !existingTask;
    const nextTasks = existingTask
      ? tasks.map((item) => (item.id === normalizedTask.id ? normalizedTask : item))
      : [...tasks, normalizedTask];

    return {
      changed: true,
      nextTasks,
      updatedPairs: [{ existingTask, normalizedTask }],
      result: {
        task: normalizedTask,
        tasks: nextTasks,
        created,
      },
    };
  }, nowIso);

  const saveTask = async (
    task: Task,
    nowIso = new Date().toISOString(),
  ): Promise<SaveTaskResult> => {
    if (isResolvedRecurringOccurrenceTask(task)) {
      return enqueueCollectionOps(['taskOccurrences', 'tasks'], async () => {
        if (!deps.appRepo) invalidateRawDbSnapshot();
        const snapshot = await appRepo.readSnapshot();
        const baseTask = findBaseRecurringTask(snapshot.tasks, task.occurrenceMeta!.taskId);
        if (!baseTask) {
          return {
            task,
            tasks: snapshot.tasks,
            created: false,
            changed: false,
          };
        }

        const existingRecord = (snapshot.taskOccurrences ?? []).find(
          (item) => item.id === task.id && !item.deletedAt,
        );
        if (existingRecord?.statusOverride === 'skipped') {
          return {
            task,
            tasks: snapshot.tasks,
            created: false,
            changed: false,
          };
        }
        const startOfWeek: 0 | 1 = snapshot.settings?.schedule?.startOfWeek === 0 ? 0 : 1;
        const occurrenceDate = task.occurrenceMeta!.occurrenceDate;
        const existingOccurrenceTask = resolveRecurringOccurrenceTask(
          snapshot,
          task.occurrenceMeta!.taskId,
          occurrenceDate,
          { startOfWeek },
        );
        if (!existingOccurrenceTask) {
          return {
            task,
            tasks: snapshot.tasks,
            created: false,
            changed: false,
          };
        }
        const effectiveDate = resolveEffectiveDateForOccurrenceSave(
          baseTask,
          occurrenceDate,
          task.planDate,
          existingRecord,
          startOfWeek,
        );
        if (effectiveDate && !isValidCalendarDate(effectiveDate)) {
          throw new Error('重复日程日期格式无效');
        }
        const nextStatus = task.status ?? existingRecord?.statusOverride ?? 'todo';
        assertOccurrenceDateWithinUntil(baseTask, effectiveDate ?? occurrenceDate, nextStatus);
        const sanitizedTitle = sanitizeTaskTitle(task.title) || baseTask.title;
        const nextRecord: TaskOccurrenceRecord = {
          ...buildOccurrenceRecordBase(task, nowIso, existingRecord),
          ...(effectiveDate ? { effectiveDate } : {}),
          ...(sanitizedTitle !== baseTask.title ? { titleOverride: sanitizedTitle } : {}),
          ...((task.description ?? '') !== (baseTask.description ?? '')
            ? { descriptionOverride: task.description?.length ? task.description : null }
            : {}),
          ...((task.startTime ?? '') !== (baseTask.startTime ?? '')
            ? { startTimeOverride: task.startTime ?? null }
            : {}),
          ...((task.endTime ?? '') !== (baseTask.endTime ?? '')
            ? { endTimeOverride: task.endTime ?? null }
            : {}),
          ...((task.scene ?? null) !== (baseTask.scene ?? null)
            ? { sceneOverride: task.scene ?? null }
            : {}),
          ...((task.quadrant ?? null) !== (baseTask.quadrant ?? null)
            ? { quadrantOverride: task.quadrant ?? null }
            : {}),
          ...((task.estimatedTime ?? null) !== (baseTask.estimatedTime ?? null)
            ? { estimatedTimeOverride: task.estimatedTime ?? null }
            : {}),
          ...((task.color ?? null) !== (baseTask.color ?? null)
            ? { colorOverride: task.color ?? null }
            : {}),
          ...((task.status ?? 'todo') !== 'todo'
            ? { statusOverride: task.status }
            : {}),
        };
        const nextRecords = await upsertTaskOccurrenceRecord(nextRecord, { replace: true });
        const resolvedTask = resolveRecurringOccurrenceTask(
          {
            tasks: snapshot.tasks,
            taskOccurrences: nextRecords,
            settings: snapshot.settings,
          },
          task.occurrenceMeta!.taskId,
          task.occurrenceMeta!.occurrenceDate,
          { startOfWeek },
        ) ?? task;

        return {
          task: resolvedTask,
          tasks: snapshot.tasks,
          created: false,
        };
      });
    }

    return enqueueCollectionOps(['progressRecords', 'taskOccurrences', 'tasks'], () => {
      invalidateDefaultSnapshot();
      return saveTaskUnlocked(task, nowIso);
    });
  };

  const saveTasks = (
    tasksToSave: Task[],
    nowIso = new Date().toISOString(),
  ): Promise<SaveTasksResult> => enqueueCollectionOps(['progressRecords', 'taskOccurrences', 'tasks'], () => (
    writeTasksWithCleanupAtomicUnlocked((existingTasks) => {
      const nextTasks = [...existingTasks];
      const savedTasks: Task[] = [];
      const updatedPairs: Array<{ existingTask?: Task; normalizedTask: Task }> = [];

      tasksToSave.forEach((task) => {
        const existingIndex = nextTasks.findIndex((item) => item.id === task.id);
        const existingTask = existingIndex >= 0 ? nextTasks[existingIndex] : undefined;
        const normalizedTask = normalizeTaskForSave(task, nowIso, existingTask);
        savedTasks.push(normalizedTask);
        updatedPairs.push({ existingTask, normalizedTask });

        if (existingIndex >= 0) {
          nextTasks[existingIndex] = normalizedTask;
          return;
        }

        nextTasks.push(normalizedTask);
      });

      return {
        changed: tasksToSave.length > 0,
        nextTasks,
        updatedPairs,
        result: {
          tasks: nextTasks,
          savedTasks,
        },
      };
    }, nowIso)
  ));

  const buildOccurrencePatchRecord = (
    baseTask: Task,
    nextTask: Task,
    nowIso: string,
    existingRecord: TaskOccurrenceRecord | undefined,
    startOfWeek: 0 | 1,
  ): TaskOccurrenceRecord => {
    const occurrenceDate = nextTask.occurrenceMeta!.occurrenceDate;
    const effectiveDate = resolveEffectiveDateForOccurrenceSave(
      baseTask,
      occurrenceDate,
      nextTask.planDate,
      existingRecord,
      startOfWeek,
    );
    if (effectiveDate && !isValidCalendarDate(effectiveDate)) {
      throw new Error('重复日程日期格式无效');
    }
    const nextStatus = nextTask.status ?? existingRecord?.statusOverride ?? 'todo';
    assertOccurrenceDateWithinUntil(baseTask, effectiveDate ?? occurrenceDate, nextStatus);
    const sanitizedTitle =
      typeof nextTask.title === 'string'
        ? (sanitizeTaskTitle(nextTask.title) || baseTask.title)
        : baseTask.title;
    return {
      ...buildOccurrenceRecordBase(nextTask, nowIso, existingRecord),
      ...(effectiveDate ? { effectiveDate } : {}),
      ...(sanitizedTitle !== baseTask.title ? { titleOverride: sanitizedTitle } : {}),
      ...((nextTask.description ?? '') !== (baseTask.description ?? '')
        ? { descriptionOverride: nextTask.description?.length ? nextTask.description : null }
        : {}),
      ...((nextTask.startTime ?? '') !== (baseTask.startTime ?? '')
        ? { startTimeOverride: nextTask.startTime ?? null }
        : {}),
      ...((nextTask.endTime ?? '') !== (baseTask.endTime ?? '')
        ? { endTimeOverride: nextTask.endTime ?? null }
        : {}),
      ...((nextTask.scene ?? null) !== (baseTask.scene ?? null)
        ? { sceneOverride: nextTask.scene ?? null }
        : {}),
      ...((nextTask.quadrant ?? null) !== (baseTask.quadrant ?? null)
        ? { quadrantOverride: nextTask.quadrant ?? null }
        : {}),
      ...((nextTask.estimatedTime ?? null) !== (baseTask.estimatedTime ?? null)
        ? { estimatedTimeOverride: nextTask.estimatedTime ?? null }
        : {}),
      ...((nextTask.color ?? null) !== (baseTask.color ?? null)
        ? { colorOverride: nextTask.color ?? null }
        : {}),
      ...((nextTask.status ?? 'todo') !== 'todo'
        ? { statusOverride: nextTask.status }
        : {}),
    };
  };

  const patchTaskRegularUnlocked = async (
    taskId: string,
    updater: (latest: Task) => Task | null,
    nowIso: string,
  ): Promise<UpdateTaskResult> => writeTasksWithCleanupAtomicUnlocked<UpdateTaskResult>((tasks) => {
    const existingTask = tasks.find((item) => item.id === taskId);
    if (!existingTask || existingTask.deletedAt) {
      return {
        changed: false,
        nextTasks: tasks,
        updatedPairs: [],
        result: {
          changed: false,
          task: undefined,
          tasks,
        },
      };
    }

    const nextTask = updater(existingTask);
    if (!nextTask) {
      return {
        changed: false,
        nextTasks: tasks,
        updatedPairs: [],
        result: {
          changed: false,
          task: existingTask,
          tasks,
        },
      };
    }

    const normalizedTask = normalizeTaskForSave(nextTask, nowIso, existingTask);
    const nextTasks = tasks.map((item) => (item.id === normalizedTask.id ? normalizedTask : item));
    return {
      changed: true,
      nextTasks,
      updatedPairs: [{ existingTask, normalizedTask }],
      result: {
        changed: true,
        task: normalizedTask,
        tasks: nextTasks,
      },
    };
  }, nowIso);

  const patchTask = (
    taskId: string,
    updater: (latest: Task) => Task | null,
    nowIso = new Date().toISOString(),
  ): Promise<UpdateTaskResult> => {
    const parsedOccurrenceId = parseRecurringOccurrenceId(taskId);
    if (!parsedOccurrenceId) {
      return enqueueCollectionOps(['progressRecords', 'taskOccurrences', 'tasks'], () =>
        patchTaskRegularUnlocked(taskId, updater, nowIso),
      );
    }

    return enqueueCollectionOps(['progressRecords', 'taskOccurrences', 'tasks'], async () => {
      const target = await resolveTaskTargetUnlocked(taskId, parsedOccurrenceId);
      if (target.kind === 'regular') {
        return patchTaskRegularUnlocked(taskId, updater, nowIso);
      }
      if (target.kind === 'missing') {
        return {
          changed: false,
          task: undefined,
          tasks: target.tasks,
        };
      }

      const startOfWeek: 0 | 1 = target.snapshot.settings?.schedule?.startOfWeek === 0 ? 0 : 1;
      return applyRecurringOccurrenceUpdateUnlocked(
        target.snapshot,
        target.baseTask,
        target.currentOccurrenceTask,
        (baseTask, currentOccurrenceTask, existingRecord) => {
          const updated = updater(currentOccurrenceTask);
          if (!updated) {
            return null;
          }
          return buildOccurrencePatchRecord(baseTask, updated, nowIso, existingRecord, startOfWeek);
        },
        nowIso,
        { replace: true },
      );
    });
  };

  const applyTaskFieldsPatch = (
    existingTask: Task,
    patch: UpdateTaskFieldsPatch,
  ): { nextTask: Task; changed: boolean } => {
    const hasDescriptionPatch = Object.prototype.hasOwnProperty.call(patch, 'description');
    const hasPlanDatePatch = Object.prototype.hasOwnProperty.call(patch, 'planDate');
    const hasEstimatedTimePatch = Object.prototype.hasOwnProperty.call(patch, 'estimatedTime');
    const hasStartTimePatch = Object.prototype.hasOwnProperty.call(patch, 'startTime');
    const hasEndTimePatch = Object.prototype.hasOwnProperty.call(patch, 'endTime');
    const hasColorPatch = Object.prototype.hasOwnProperty.call(patch, 'color');
    const hasScenePatch = Object.prototype.hasOwnProperty.call(patch, 'scene');
    const hasQuadrantPatch = Object.prototype.hasOwnProperty.call(patch, 'quadrant');
    const isRecurringTemplate = existingTask.dateMode === 'recurring' && !existingTask.occurrenceMeta;
    const isProject = isProjectTask(existingTask);
    const nextPlanDate = isRecurringTemplate
      ? existingTask.planDate
      : (hasPlanDatePatch ? patch.planDate : existingTask.planDate);
    const nextStatus = isRecurringTemplate
      ? 'todo'
      : isProject
        ? existingTask.status
        : (patch.status ?? existingTask.status);
    const nextTitle = patch.title !== undefined
      ? (sanitizeTaskTitle(patch.title) || existingTask.title)
      : existingTask.title;
    const nextTask: Task = {
      ...existingTask,
      title: nextTitle,
      description: hasDescriptionPatch ? patch.description : existingTask.description,
      planDate: nextPlanDate,
      estimatedTime: hasEstimatedTimePatch ? patch.estimatedTime : existingTask.estimatedTime,
      startTime: hasStartTimePatch ? patch.startTime : existingTask.startTime,
      endTime: hasEndTimePatch ? patch.endTime : existingTask.endTime,
      color: hasColorPatch ? patch.color : existingTask.color,
      scene: hasScenePatch ? (patch.scene ?? undefined) : existingTask.scene,
      quadrant: hasQuadrantPatch ? (patch.quadrant ?? undefined) : existingTask.quadrant,
      status: nextStatus,
      ...(hasPlanDatePatch && (existingTask.dateMode === undefined || existingTask.dateMode === 'single')
        ? { startDate: nextPlanDate, endDate: undefined }
        : {}),
    };

    const changed = (
      nextTask.title !== existingTask.title
      || nextTask.description !== existingTask.description
      || nextTask.planDate !== existingTask.planDate
      || nextTask.estimatedTime !== existingTask.estimatedTime
      || nextTask.startTime !== existingTask.startTime
      || nextTask.endTime !== existingTask.endTime
      || nextTask.color !== existingTask.color
      || nextTask.scene !== existingTask.scene
      || nextTask.quadrant !== existingTask.quadrant
      || nextTask.status !== existingTask.status
      || nextTask.startDate !== existingTask.startDate
      || nextTask.endDate !== existingTask.endDate
    );

    return { nextTask, changed };
  };

  const updateTaskFieldsRegularUnlocked = async (
    taskId: string,
    patch: UpdateTaskFieldsPatch,
    nowIso: string,
  ): Promise<UpdateTaskResult> => writeTasksWithCleanupAtomicUnlocked<UpdateTaskResult>((tasks) => {
    const existingTask = tasks.find((item) => item.id === taskId);

    if (!existingTask || existingTask.deletedAt) {
      return {
        changed: false,
        nextTasks: tasks,
        updatedPairs: [],
        result: {
          changed: false,
          task: undefined,
          tasks,
        },
      };
    }

    const { nextTask, changed } = applyTaskFieldsPatch(existingTask, patch);

    if (!changed) {
      return {
        changed: false,
        nextTasks: tasks,
        updatedPairs: [],
        result: {
          changed: false,
          task: existingTask,
          tasks,
        },
      };
    }

    const normalizedTask = normalizeTaskForSave(nextTask, nowIso, existingTask);
    const nextTasks = tasks.map((item) => (item.id === normalizedTask.id ? normalizedTask : item));

    return {
      changed: true,
      nextTasks,
      updatedPairs: [{ existingTask, normalizedTask }],
      result: {
        changed: true,
        task: normalizedTask,
        tasks: nextTasks,
      },
    };
  }, nowIso);

  const updateTaskFields = (
    taskId: string,
    patch: UpdateTaskFieldsPatch,
    nowIso = new Date().toISOString(),
  ): Promise<UpdateTaskResult> => {
    const parsedOccurrenceId = parseRecurringOccurrenceId(taskId);
    if (!parsedOccurrenceId) {
      return enqueueCollectionOps(['taskOccurrences', 'tasks'], () =>
        updateTaskFieldsRegularUnlocked(taskId, patch, nowIso),
      );
    }

    return enqueueCollectionOps(['taskOccurrences', 'tasks'], async () => {
      const target = await resolveTaskTargetUnlocked(taskId, parsedOccurrenceId);
      if (target.kind === 'regular') {
        return updateTaskFieldsRegularUnlocked(taskId, patch, nowIso);
      }
      if (target.kind === 'missing') {
        return {
          changed: false,
          task: undefined,
          tasks: target.tasks,
        };
      }

      const startOfWeek: 0 | 1 = target.snapshot.settings?.schedule?.startOfWeek === 0 ? 0 : 1;
      return applyRecurringOccurrenceUpdateUnlocked(
        target.snapshot,
        target.baseTask,
        target.currentOccurrenceTask,
        (baseTask, currentOccurrenceTask, existingRecord) => {
          const { nextTask, changed } = applyTaskFieldsPatch(currentOccurrenceTask, patch);
          return changed
            ? buildOccurrencePatchRecord(baseTask, nextTask, nowIso, existingRecord, startOfWeek)
            : null;
        },
        nowIso,
        { replace: true },
      );
    });
  };

  const softDeleteTaskRegularUnlocked = async (
    taskId: string,
    nowIso: string,
  ): Promise<SoftDeleteTaskResult> => writeTasksOnlyWithGuardUnlocked((tasks) => {
    let changed = false;
    let updatedTask: Task | undefined;

    const nextTasks = tasks.map((task) => {
      if (task.id !== taskId) {
        return task;
      }

      updatedTask = task.deletedAt
        ? task
        : {
            ...task,
            updatedAt: nowIso,
            deletedAt: nowIso,
          };

      changed = !task.deletedAt;
      return updatedTask;
    });

    return {
      changed,
      nextTasks,
      result: {
        changed,
        task: updatedTask,
        tasks: changed ? nextTasks : tasks,
      },
    };
  });

  const softDeleteTask = (
    taskId: string,
    nowIso = new Date().toISOString(),
  ): Promise<SoftDeleteTaskResult> => {
    const parsedOccurrenceId = parseRecurringOccurrenceId(taskId);
    if (!parsedOccurrenceId) {
      return enqueueCollectionOp('tasks', () =>
        softDeleteTaskRegularUnlocked(taskId, nowIso),
      );
    }

    return enqueueCollectionOps(['taskOccurrences', 'tasks'], async () => {
      const target = await resolveTaskTargetUnlocked(taskId, parsedOccurrenceId);
      if (target.kind === 'regular') {
        return softDeleteTaskRegularUnlocked(taskId, nowIso);
      }
      if (target.kind === 'missing') {
        return {
          changed: false,
          task: undefined,
          tasks: target.tasks,
        };
      }

      return applyRecurringOccurrenceUpdateUnlocked(
        target.snapshot,
        target.baseTask,
        target.currentOccurrenceTask,
        (_baseTask, occurrenceTask, existingRecord) => ({
          ...buildOccurrenceRecordBase(occurrenceTask, nowIso, existingRecord),
          statusOverride: 'skipped',
        }),
        nowIso,
      );
    });
  };

  const setTaskPlanDateRegularUnlocked = async (
    taskId: string,
    planDate: string | undefined,
    nowIso: string,
  ): Promise<UpdateTaskResult> => writeTasksOnlyWithGuardUnlocked((tasks) => {
    let changed = false;
    let updatedTask: Task | undefined;

    const nextTasks = tasks.map((task) => {
      if (task.id !== taskId || task.deletedAt || task.dateMode === 'recurring') {
        return task;
      }

      const isSingleDayTask = task.dateMode === undefined || task.dateMode === 'single';
      const shouldSyncStartDate = isSingleDayTask && task.startDate !== planDate;
      const shouldClearEndDate = isSingleDayTask && task.endDate !== undefined;

      const needsUpdate = task.planDate !== planDate || shouldSyncStartDate || shouldClearEndDate;
      if (!needsUpdate) {
        updatedTask = task;
        return task;
      }

      changed = true;
      updatedTask = {
        ...task,
        planDate,
        ...(isSingleDayTask ? { startDate: planDate, endDate: undefined } : {}),
        updatedAt: nowIso,
      };
      return updatedTask;
    });

    return {
      changed,
      nextTasks,
      result: {
        changed,
        task: updatedTask,
        tasks: changed ? nextTasks : tasks,
      },
    };
  });

  const setTaskPlanDate = (
    taskId: string,
    planDate?: string,
    nowIso = new Date().toISOString(),
  ): Promise<UpdateTaskResult> => {
    const parsedOccurrenceId = parseRecurringOccurrenceId(taskId);
    if (!parsedOccurrenceId) {
      return enqueueCollectionOp('tasks', () =>
        setTaskPlanDateRegularUnlocked(taskId, planDate, nowIso),
      );
    }

    return enqueueCollectionOps(['taskOccurrences', 'tasks'], async () => {
      const target = await resolveTaskTargetUnlocked(taskId, parsedOccurrenceId);
      if (target.kind === 'regular') {
        return setTaskPlanDateRegularUnlocked(taskId, planDate, nowIso);
      }
      if (target.kind === 'missing') {
        return {
          changed: false,
          task: undefined,
          tasks: target.tasks,
        };
      }

      const startOfWeek: 0 | 1 = target.snapshot.settings?.schedule?.startOfWeek === 0 ? 0 : 1;
      return applyRecurringOccurrenceUpdateUnlocked(
        target.snapshot,
        target.baseTask,
        target.currentOccurrenceTask,
        (baseTask, occurrenceTask, existingRecord) => {
          const { effectiveDate: _removed, ...restExisting } = existingRecord ?? {};
          const occurrenceDate = occurrenceTask.occurrenceMeta!.occurrenceDate;
          const nextEffectiveDate = resolveEffectiveDateForOccurrenceSave(
            baseTask,
            occurrenceDate,
            planDate,
            existingRecord,
            startOfWeek,
          );
          if (nextEffectiveDate && !isValidCalendarDate(nextEffectiveDate)) {
            throw new Error('重复日程日期格式无效');
          }
          assertOccurrenceDateWithinUntil(baseTask, nextEffectiveDate ?? occurrenceDate, occurrenceTask.status);
          return {
            ...restExisting,
            ...buildOccurrenceRecordBase(occurrenceTask, nowIso, existingRecord),
            ...(nextEffectiveDate ? { effectiveDate: nextEffectiveDate } : {}),
          };
        },
        nowIso,
        { replace: true },
      );
    });
  };

  const reconcileRestoredTaskInCollections = (params: {
    tasks: Task[];
    focusLogs: DBData['focusLogs'];
    progressRecords: NonNullable<DBData['progressRecords']>;
    settings: DBData['settings'] | undefined;
    hasLedgerAccess: boolean;
    taskId: string;
    nowIso: string;
  }) => {
    const {
      tasks,
      focusLogs,
      progressRecords: existingProgressRecords,
      settings,
      hasLedgerAccess,
      taskId,
      nowIso,
    } = params;
    let changed = false;
    let updatedTask: Task | undefined;
    const dayStartHour = normalizeDayStartHour(settings?.schedule?.dayStartHour);
    const logicalToday = formatLogicalDate(nowIso, dayStartHour);

    const taskMap = new Map(tasks.map((item) => [item.id, item] as const));
    let nextProgressRecords = existingProgressRecords;
    let progressRecordsChanged = false;

    const nextTasks = tasks.map((task) => {
      if (task.id !== taskId) {
        return task;
      }

      if (!task.deletedAt) {
        updatedTask = task;
        return task;
      }

      changed = true;
      const deletedAtIso = task.deletedAt;
      const deletedAtMs = deletedAtIso ? Date.parse(deletedAtIso) : Number.NaN;
      let candidate: Task = {
        ...task,
        deletedAt: undefined,
        updatedAt: nowIso,
      };

      const activeFocusDuration = focusLogs
        .filter((log) => (
          isActiveFocusLog(log)
          && resolveFocusTaskTargetId(log.taskId, taskMap) === taskId
          && Number(log.duration) > 0
        ))
        .reduce((sum, log) => sum + Number(log.duration || 0), 0);
      const focusDurationAtDelete = focusLogs
        .filter((log) => {
          if (resolveFocusTaskTargetId(log.taskId, taskMap) !== taskId || !(Number(log.duration) > 0)) {
            return false;
          }
          const createdMs = log.createdAt ? Date.parse(log.createdAt) : Number.NaN;
          if (Number.isFinite(deletedAtMs) && Number.isFinite(createdMs) && createdMs > deletedAtMs) {
            return false;
          }
          if (isActiveFocusLog(log)) {
            return true;
          }
          const logDeletedMs = log.deletedAt ? Date.parse(log.deletedAt) : Number.NaN;
          return Number.isFinite(deletedAtMs) && Number.isFinite(logDeletedMs) && logDeletedMs > deletedAtMs;
        })
        .reduce((sum, log) => sum + Number(log.duration || 0), 0);
      const manualTimeSpentBaseline = Math.max(
        0,
        Math.round(Number(candidate.timeSpent || 0)) - Math.round(focusDurationAtDelete),
      );
      const reconciledNonTimeProjectMinutes = Math.min(
        MAX_SAFE_PROGRESS_VALUE,
        Math.max(0, manualTimeSpentBaseline + Math.round(activeFocusDuration)),
      );
      const hasTaskFocusLogs = focusLogs.some(
        (log) => resolveFocusTaskTargetId(log.taskId, taskMap) === taskId,
      );

      if (candidate.dateMode === 'progress' && candidate.progressConfig) {
        const progressConfig = candidate.progressConfig;
        const isDayProject = progressConfig.unit === '天';
        const isTimeProject = progressConfig.type === 'time' && !isDayProject;

        if (isDayProject) {
          const oldFocusDayRecords = existingProgressRecords.filter(
            (record) => record.taskId === taskId && record.source === 'focus' && record.unitType === 'day',
          );
          const rebuiltForTask = buildFocusDayRecords(
            focusLogs.filter((log) => resolveFocusTaskTargetId(log.taskId, taskMap) === taskId),
            existingProgressRecords,
            [candidate],
            nowIso,
          );
          const otherRecords = existingProgressRecords.filter(
            (record) => !(record.taskId === taskId && record.source === 'focus' && record.unitType === 'day'),
          );
          nextProgressRecords = [...otherRecords, ...rebuiltForTask];
          progressRecordsChanged =
            rebuiltForTask.length !== oldFocusDayRecords.length
            || rebuiltForTask.some((record) => !oldFocusDayRecords.some(
              (old) => old.id === record.id && old.delta === record.delta && old.deletedAt === record.deletedAt,
            ));

          const oldFocusDayCount = oldFocusDayRecords
            .filter((record) => !record.deletedAt)
            .reduce((sum, record) => sum + (Number.isFinite(Number(record.delta)) ? Number(record.delta) : 0), 0);
          const newFocusDayCount = rebuiltForTask
            .filter((record) => !record.deletedAt)
            .reduce((sum, record) => sum + (Number.isFinite(Number(record.delta)) ? Number(record.delta) : 0), 0);
          const nonFocusDayDeltaWhileDeleted = computeNonFocusProgressDeltaWhileDeleted(
            existingProgressRecords,
            taskId,
            'day',
            deletedAtMs,
          );

          const rawSavedCount = Math.round(Number(progressConfig.currentCount || 0));
          const savedCurrentCount = Number.isFinite(rawSavedCount) ? Math.max(0, rawSavedCount) : 0;
          const manualBaseline = Math.max(0, savedCurrentCount - oldFocusDayCount);
          const reconciledDays = Math.min(
            MAX_SAFE_PROGRESS_VALUE,
            Math.max(0, manualBaseline + newFocusDayCount + nonFocusDayDeltaWhileDeleted),
          );
          const nextCount = reconciledDays;

          if (hasTaskFocusLogs && reconciledNonTimeProjectMinutes !== Number(candidate.timeSpent || 0)) {
            candidate = { ...candidate, timeSpent: reconciledNonTimeProjectMinutes };
          }

          if (progressConfig.currentCount !== nextCount) {
            candidate = {
              ...candidate,
              progressConfig: {
                ...progressConfig,
                currentCount: nextCount,
              },
            };
          }
          candidate = syncProjectTask(candidate, logicalToday, dayStartHour).task;
        } else if (isTimeProject) {
          if (hasLedgerAccess) {
            const activeManualMinutes = existingProgressRecords
              .filter(
                (record) =>
                  record.taskId === taskId
                  && record.unitType === 'minute'
                  && record.source !== 'focus'
                  && !record.deletedAt,
              )
              .reduce((sum, record) => sum + (Number.isFinite(Number(record.delta)) ? Number(record.delta) : 0), 0);
            const reconciledTimeSpent = Math.min(
              MAX_SAFE_PROGRESS_VALUE,
              Math.max(0, Math.round(activeFocusDuration + activeManualMinutes)),
            );
            candidate = {
              ...candidate,
              timeSpent: reconciledTimeSpent,
              progressConfig: {
                ...progressConfig,
                currentCount: reconciledTimeSpent,
              },
            };
          }
          candidate = syncProjectTask(candidate, logicalToday, dayStartHour).task;
        } else {
          // LM-007: 计次型项目同步对账处于回收站期间新增或被撤销的 count 流水净变化
          if (hasLedgerAccess) {
            const countDeltaWhileDeleted = computeNonFocusProgressDeltaWhileDeleted(
              existingProgressRecords,
              taskId,
              'count',
              deletedAtMs,
            );
            if (countDeltaWhileDeleted !== 0) {
              const rawSavedCount = Math.round(Number(progressConfig.currentCount || 0));
              const savedCount = Number.isFinite(rawSavedCount) ? Math.max(0, rawSavedCount) : 0;
              const nextCount = Math.min(
                MAX_SAFE_PROGRESS_VALUE,
                Math.max(0, savedCount + countDeltaWhileDeleted),
              );
              if (nextCount !== progressConfig.currentCount) {
                candidate = {
                  ...candidate,
                  progressConfig: {
                    ...progressConfig,
                    currentCount: nextCount,
                  },
                };
              }
            }
          }
          if (hasTaskFocusLogs && reconciledNonTimeProjectMinutes !== Number(candidate.timeSpent || 0)) {
            candidate = { ...candidate, timeSpent: reconciledNonTimeProjectMinutes };
          }
          candidate = syncProjectTask(candidate, logicalToday, dayStartHour).task;
        }
      } else if (hasTaskFocusLogs && reconciledNonTimeProjectMinutes !== Number(candidate.timeSpent || 0)) {
        candidate = { ...candidate, timeSpent: reconciledNonTimeProjectMinutes };
      }

      updatedTask = candidate;
      return updatedTask;
    });

    return {
      changed,
      updatedTask,
      nextTasks,
      nextProgressRecords,
      progressRecordsChanged,
    };
  };

  const restoreDeletedTask = (
    taskId: string,
    nowIso = new Date().toISOString(),
  ): Promise<UpdateTaskResult> => enqueueCollectionOps(['focusLogs', 'progressRecords', 'taskOccurrences', 'tasks'], async () => {
    // LM-009: 优先使用单快照读取 + 多集合原子写入 + expectedGenerations 冲突重试
    if (canUseAtomicPurge()) {
      for (let attempt = 0; attempt < MAX_CONFLICT_ATTEMPTS; attempt += 1) {
        invalidateDefaultSnapshot();
        const genSnap = await readDefaultGenerationsSnapshot();
        const snapshot = await appRepo.readSnapshot();
        const tasks = Array.isArray(snapshot.tasks) ? snapshot.tasks : [];
        const focusLogs = Array.isArray(snapshot.focusLogs) ? snapshot.focusLogs : [];
        const progressRecords = Array.isArray(snapshot.progressRecords) ? snapshot.progressRecords : [];
        const reconciled = reconcileRestoredTaskInCollections({
          tasks,
          focusLogs,
          progressRecords,
          settings: snapshot.settings,
          hasLedgerAccess: true,
          taskId,
          nowIso,
        });
        if (!reconciled.changed) {
          return {
            changed: false,
            task: reconciled.updatedTask,
            tasks,
          };
        }

        const patch: Partial<DBData> = {
          tasks: reconciled.nextTasks,
          ...(reconciled.progressRecordsChanged
            ? { progressRecords: reconciled.nextProgressRecords }
            : {}),
        };
        const expectedGenerations: Partial<Record<keyof DBData, number>> = {};
        for (const key of ['tasks', 'progressRecords', 'focusLogs'] as const) {
          const gen = genSnap?.collectionGenerations?.[key];
          if (typeof gen === 'number') {
            expectedGenerations[key] = gen;
          }
        }

        try {
          await appRepo.writeCollections!(patch, {
            ...(Object.keys(expectedGenerations).length > 0 ? { expectedGenerations } : {}),
            conflictMode: 'reject',
          });
          return {
            changed: true,
            task: reconciled.updatedTask,
            tasks: reconciled.nextTasks,
          };
        } catch (error) {
          if (isDBGenerationConflictError(error) && attempt + 1 < MAX_CONFLICT_ATTEMPTS) {
            continue;
          }
          throw error;
        }
      }
      throw new Error('Failed to restore deleted task after conflict retries');
    }

    // 降级路径（自定义 taskRepo 或测试桩无 writeCollections）：写 progressRecords 失败时回滚 tasks
    invalidateDefaultSnapshot();
    const tasks = await taskRepo.readAll();
    const snapshot = typeof appRepo.readSnapshot === 'function' ? await appRepo.readSnapshot() : null;
    const focusLogs = Array.isArray(snapshot?.focusLogs)
      ? snapshot.focusLogs
      : (typeof appRepo.readCollection === 'function' ? await readAppCollection('focusLogs') : []);
    const existingProgressRecords = typeof appRepo.readCollection === 'function'
      ? await readAppCollection('progressRecords')
      : (Array.isArray(snapshot?.progressRecords) ? snapshot.progressRecords : []);
    const hasLedgerAccess = snapshot !== null || typeof appRepo.readCollection === 'function';

    const reconciled = reconcileRestoredTaskInCollections({
      tasks,
      focusLogs,
      progressRecords: existingProgressRecords,
      settings: snapshot?.settings,
      hasLedgerAccess,
      taskId,
      nowIso,
    });

    if (reconciled.changed) {
      await taskRepo.writeAll(reconciled.nextTasks);
      if (reconciled.progressRecordsChanged && typeof appRepo.writeCollection === 'function') {
        try {
          await appRepo.writeCollection('progressRecords', reconciled.nextProgressRecords);
        } catch (error) {
          await taskRepo.writeAll(tasks).catch(() => undefined);
          throw error;
        }
      }
    }

    return {
      changed: reconciled.changed,
      task: reconciled.updatedTask,
      tasks: reconciled.changed ? reconciled.nextTasks : tasks,
    };
  });

  const runAtomicTaskPurgeUnlocked = async (
    selectNextTasks: (tasks: Task[]) => { nextTasks: Task[]; removedCount: number },
  ): Promise<DeleteTasksResult> => {
    for (let attempt = 0; attempt < MAX_CONFLICT_ATTEMPTS; attempt += 1) {
      invalidateDefaultSnapshot();
      const genSnap = await readDefaultGenerationsSnapshot();
      const snapshot = await appRepo.readSnapshot();
      const tasks = Array.isArray(snapshot.tasks) ? snapshot.tasks : [];
      const { nextTasks, removedCount } = selectNextTasks(tasks);
      if (removedCount === 0) {
        return {
          changed: false,
          tasks,
          removedCount: 0,
        };
      }

      const remainingTaskIds = new Set(nextTasks.map((task) => task.id));
      const cleaned = cleanupOrphanedTaskDependentsInCollections({
        remainingTaskIds,
        progressRecords: Array.isArray(snapshot.progressRecords) ? snapshot.progressRecords : [],
        taskOccurrences: Array.isArray(snapshot.taskOccurrences) ? snapshot.taskOccurrences : [],
        courses: Array.isArray(snapshot.courses) ? snapshot.courses : [],
        focusLogs: Array.isArray(snapshot.focusLogs) ? snapshot.focusLogs : [],
        tasks: nextTasks,
      });

      const finalTasks = cleaned.tasksChanged ? cleaned.tasks : nextTasks;
      const patch: Partial<DBData> = {
        tasks: finalTasks,
        ...(cleaned.progressRecordsChanged ? { progressRecords: cleaned.progressRecords } : {}),
        ...(cleaned.taskOccurrencesChanged ? { taskOccurrences: cleaned.taskOccurrences } : {}),
        ...(cleaned.coursesChanged ? { courses: cleaned.courses } : {}),
        ...(cleaned.focusLogsChanged ? { focusLogs: cleaned.focusLogs } : {}),
      };

      const expectedGenerations: Partial<Record<keyof DBData, number>> = {};
      for (const key of Object.keys(patch) as Array<keyof DBData>) {
        const gen = genSnap?.collectionGenerations?.[key];
        if (typeof gen === 'number') {
          expectedGenerations[key] = gen;
        }
      }

      try {
        await appRepo.writeCollections!(patch, {
          ...(Object.keys(expectedGenerations).length > 0 ? { expectedGenerations } : {}),
          conflictMode: 'reject',
        });
        return {
          changed: true,
          tasks: finalTasks,
          removedCount,
        };
      } catch (error) {
        if (isDBGenerationConflictError(error) && attempt + 1 < MAX_CONFLICT_ATTEMPTS) {
          continue;
        }
        throw error;
      }
    }
    throw new Error('Failed to permanently delete tasks after conflict retries');
  };

  const finalizePermanentTaskDeletionUnlocked = async (
    nextTasks: Task[],
  ): Promise<Task[]> => {
    const remainingTaskIds = new Set(nextTasks.map((task) => task.id));
    const cleanedTasksResult = cleanupOrphanedTaskDependentsInCollections({
      remainingTaskIds,
      progressRecords: [],
      taskOccurrences: [],
      courses: [],
      tasks: nextTasks,
    });
    const finalTasks = cleanedTasksResult.tasksChanged ? cleanedTasksResult.tasks : nextTasks;
    await taskRepo.writeAll(finalTasks);
    await cleanupOrphanedTaskDependentsDirect(remainingTaskIds);
    return finalTasks;
  };

  const permanentlyDeleteTask = (
    taskId: string,
  ): Promise<DeleteTasksResult> => enqueueCollectionOps(['courses', 'focusLogs', 'progressRecords', 'taskOccurrences', 'tasks'], async () => {
    if (canUseAtomicPurge()) {
      return runAtomicTaskPurgeUnlocked((tasks) => {
        const nextTasks = tasks.filter((task) => task.id !== taskId);
        return { nextTasks, removedCount: tasks.length - nextTasks.length };
      });
    }
    invalidateDefaultSnapshot();
    const tasks = await taskRepo.readAll();
    const nextTasks = tasks.filter((task) => task.id !== taskId);
    const changed = nextTasks.length !== tasks.length;

    const finalTasks = changed ? await finalizePermanentTaskDeletionUnlocked(nextTasks) : tasks;

    return {
      changed,
      tasks: finalTasks,
      removedCount: changed ? tasks.length - nextTasks.length : 0,
    };
  });

  const clearDeletedTasks = (): Promise<DeleteTasksResult> => enqueueCollectionOps(['courses', 'focusLogs', 'progressRecords', 'taskOccurrences', 'tasks'], async () => {
    if (canUseAtomicPurge()) {
      return runAtomicTaskPurgeUnlocked((tasks) => {
        const nextTasks = tasks.filter((task) => !task.deletedAt);
        return { nextTasks, removedCount: tasks.length - nextTasks.length };
      });
    }
    invalidateDefaultSnapshot();
    const tasks = await taskRepo.readAll();
    const nextTasks = tasks.filter((task) => !task.deletedAt);
    const removedCount = tasks.length - nextTasks.length;
    const changed = removedCount > 0;

    const finalTasks = changed ? await finalizePermanentTaskDeletionUnlocked(nextTasks) : tasks;

    return {
      changed,
      tasks: finalTasks,
      removedCount,
    };
  });

  const purgeExpiredDeletedTasks = (
    retentionDays = 7,
    now: Date | string | number = Date.now(),
  ): Promise<DeleteTasksResult> => enqueueCollectionOps(['courses', 'focusLogs', 'progressRecords', 'taskOccurrences', 'tasks'], async () => {
    const safeDays =
      typeof retentionDays === 'number' && Number.isFinite(retentionDays) && retentionDays >= 0
        ? retentionDays
        : 7;
    const nowMs =
      now instanceof Date
        ? now.getTime()
        : typeof now === 'number'
          ? now
          : Date.parse(now);

    if (!Number.isFinite(nowMs)) {
      invalidateDefaultSnapshot();
      const tasks = await taskRepo.readAll();
      return {
        changed: false,
        tasks,
        removedCount: 0,
      };
    }

    const cutoffMs = nowMs - safeDays * 86_400_000;
    if (canUseAtomicPurge()) {
      return runAtomicTaskPurgeUnlocked((tasks) => {
        const nextTasks = tasks.filter((task) => {
          if (!task.deletedAt) {
            return true;
          }
          const deletedAtMs = Date.parse(task.deletedAt);
          if (!Number.isFinite(deletedAtMs)) {
            return true;
          }
          return deletedAtMs >= cutoffMs;
        });
        return { nextTasks, removedCount: tasks.length - nextTasks.length };
      });
    }

    invalidateDefaultSnapshot();
    const tasks = await taskRepo.readAll();
    const nextTasks = tasks.filter((task) => {
      if (!task.deletedAt) {
        return true;
      }
      const deletedAtMs = Date.parse(task.deletedAt);
      if (!Number.isFinite(deletedAtMs)) {
        return true;
      }
      return deletedAtMs >= cutoffMs;
    });

    const removedCount = tasks.length - nextTasks.length;
    const changed = removedCount > 0;

    const finalTasks = changed ? await finalizePermanentTaskDeletionUnlocked(nextTasks) : tasks;

    return {
      changed,
      tasks: finalTasks,
      removedCount,
    };
  });

  return {
    setTaskCompleted,
    completeTask: (taskId, nowIso) => setTaskCompleted(taskId, true, nowIso),
    uncompleteTask: (taskId, nowIso) => setTaskCompleted(taskId, false, nowIso),
    saveTask,
    saveTasks,
    patchTask,
    updateTaskFields,
    softDeleteTask,
    setTaskPlanDate,
    restoreDeletedTask,
    permanentlyDeleteTask,
    clearDeletedTasks,
    purgeExpiredDeletedTasks,
  };
};

const defaultTaskCommands = createTaskCommands();

export const setTaskCompleted = defaultTaskCommands.setTaskCompleted;
export const completeTask = defaultTaskCommands.completeTask;
export const uncompleteTask = defaultTaskCommands.uncompleteTask;
export const saveTask = defaultTaskCommands.saveTask;
export const saveTasks = defaultTaskCommands.saveTasks;
export const patchTask = defaultTaskCommands.patchTask;
export const updateTaskFields = defaultTaskCommands.updateTaskFields;
export const softDeleteTask = defaultTaskCommands.softDeleteTask;
export const setTaskPlanDate = defaultTaskCommands.setTaskPlanDate;
export const restoreDeletedTask = defaultTaskCommands.restoreDeletedTask;
export const permanentlyDeleteTask = defaultTaskCommands.permanentlyDeleteTask;
export const clearDeletedTasks = defaultTaskCommands.clearDeletedTasks;
export const purgeExpiredDeletedTasks = defaultTaskCommands.purgeExpiredDeletedTasks;
