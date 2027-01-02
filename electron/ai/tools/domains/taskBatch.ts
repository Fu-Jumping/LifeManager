import { syncProjectTask } from '../../../../src/services/projectRules';
import {
  buildTaskOccurrenceRecordId,
  matchesRecurringTaskOnDate,
} from '../../../../src/services/recurringTasks';
import type {
  DBData,
  ProgressRecord,
  Task,
  TaskOccurrenceRecord,
  TaskOccurrenceStatusOverride,
  TaskQuadrant,
  TaskScene,
} from '../../../../src/types';
import { reconcileUpdatedTaskSideEffects } from './tasks';
import {
  isValidCalendarDate,
  normalizeDayStartHour,
} from '../../../../src/utils/logicalDate';
import { sanitizeTaskTitle } from '../../../../src/shared/taskTitle';
import type { ExpectedVersionRef } from '../hitlGate';
import { resolveLogicalTodayDate } from '../readTools';
import {
  applyTaskChangesToRecord,
  blockedOutcome,
  buildObjectSchema,
  buildOccurrenceRecordFromChanges,
  isFiniteNumber,
  isNonEmptyString,
  isPlainRecord,
  isValidClockTime,
  isValidIsoDate,
  normalizeClockTime,
  OCCURRENCE_SERIES_ONLY_FIELDS,
  parseTaskOccurrenceId,
  resolveRecurringOccurrenceTarget,
  syncInitialProgressRecordIfNeeded,
  TASK_CHANGES_SCHEMA,
  upsertTaskOccurrenceInDraft,
  VALID_OCCURRENCE_STATUSES,
  VALID_TASK_QUADRANTS,
  VALID_TASK_SCENES,
  validateMergedTaskUpdate,
  validateTaskPatchObject,
  type NormalizedProgressConfigInput,
} from '../sharedToolUtils';
import type { AgentRegisteredTool } from '../toolContract';
import type { DbWriteToolFactory } from '../toolMiddleware';
import { serializeTypedUndoToken } from '../undoTypes';

const MAX_BATCH_TASK_ITEMS = 100;

const getRecurringUntilBlockReason = (
  task: Task,
  targetDate: string,
  status: string | undefined,
): 'corrupt' | 'exceeded' | null => {
  const until = task.recurringRule?.until;
  if (!until) {
    return null;
  }
  if (!isValidCalendarDate(until)) {
    return 'corrupt';
  }
  return status !== 'completed' && targetDate > until ? 'exceeded' : null;
};

const findCorruptRecurringUntilBaseTask = (
  snapshot: DBData,
  rawId: string,
): Task | null => {
  if ((snapshot.tasks ?? []).some((t) => t.id === rawId && !t.deletedAt)) {
    return null;
  }
  const parsed = parseTaskOccurrenceId(rawId);
  if (!parsed) {
    return null;
  }
  const baseTask = (snapshot.tasks ?? []).find(
    (t) => t.id === parsed.baseTaskId && !t.deletedAt && !t.archived && t.dateMode === 'recurring',
  );
  const until = baseTask?.recurringRule?.until;
  return baseTask && until && !isValidCalendarDate(until) ? baseTask : null;
};

const buildBatchRescheduleTaskChanges = (
  task: Task,
  patch: { planDate: string; startTime?: string; endTime?: string },
): Record<string, unknown> => {
  const taskChanges: Record<string, unknown> = {
    planDate: patch.planDate,
    ...(patch.startTime !== undefined ? { startTime: patch.startTime } : {}),
    ...(patch.endTime !== undefined ? { endTime: patch.endTime } : {}),
  };
  if (
    task.dateMode === undefined
    || task.dateMode === 'single'
    || task.dateMode === 'range'
    || task.dateMode === 'progress'
  ) {
    taskChanges.startDate = patch.planDate;
  }
  return taskChanges;
};

export const createTaskBatchWriteTools = (
  factory: DbWriteToolFactory,
): AgentRegisteredTool[] => {
  const { buildWriteTool } = factory;

  const tasksBatchRescheduleTool = buildWriteTool({
    name: 'tasks.batch_reschedule',
    description: '批量调整多个任务的计划日期与时间',
    label: '批量改期任务',
    defaultRiskTier: 'tier_b',
    acceptedArgAliases: ['tasks', 'reschedules'],
    parameters: buildObjectSchema(['items'], {
      items: {
        type: 'array',
        items: buildObjectSchema(['taskId', 'planDate'], {
          taskId: { type: 'string' },
          planDate: { type: 'string' },
          startTime: { type: 'string' },
          endTime: { type: 'string' },
        }),
      },
    }),
    validateArgs: (args) => {
      const rawItems = args.items ?? args.tasks ?? args.reschedules;
      if (!Array.isArray(rawItems) || rawItems.length === 0) {
        return { ok: false, error: 'tasks.batch_reschedule 需要非空 items 数组' };
      }
      if (rawItems.length > MAX_BATCH_TASK_ITEMS) {
        return { ok: false, error: `tasks.batch_reschedule 单次最多支持 ${MAX_BATCH_TASK_ITEMS} 个任务` };
      }

      const seenIds = new Set<string>();
      const normalizedItems: Array<{
        taskId: string;
        planDate: string;
        startTime?: string;
        endTime?: string;
      }> = [];

      for (const entry of rawItems) {
        if (!isPlainRecord(entry) || !isNonEmptyString(entry.taskId)) {
          return { ok: false, error: '批量改期条目缺少有效 taskId' };
        }
        const taskId = entry.taskId.trim();
        if (seenIds.has(taskId)) {
          return { ok: false, error: `批量改期包含重复 taskId：${taskId}` };
        }
        seenIds.add(taskId);

        if (!isValidIsoDate(entry.planDate)) {
          return { ok: false, error: `任务 ${taskId} 的 planDate 必须为 YYYY-MM-DD` };
        }

        const startTime = entry.startTime !== undefined ? normalizeClockTime(entry.startTime) : undefined;
        if (entry.startTime !== undefined && !startTime) {
          return { ok: false, error: `任务 ${taskId} 的 startTime 格式无效` };
        }
        const endTime = entry.endTime !== undefined ? normalizeClockTime(entry.endTime, { allow24: true }) : undefined;
        if (entry.endTime !== undefined && !endTime) {
          return { ok: false, error: `任务 ${taskId} 的 endTime 格式无效` };
        }

        if (startTime && endTime && startTime === endTime) {
          return { ok: false, error: `任务 ${taskId} 的 startTime 与 endTime 不能相同` };
        }

        normalizedItems.push({
          taskId,
          planDate: entry.planDate.trim(),
          ...(startTime ? { startTime } : {}),
          ...(endTime ? { endTime } : {}),
        });
      }

      return { ok: true, normalized: { items: normalizedItems } };
    },
    prepare: (args, snapshot, ctx) => {
      const items = args.items as Array<{
        taskId: string;
        planDate: string;
        startTime?: string;
        endTime?: string;
      }>;
      const tasks = snapshot.tasks ?? [];
      const summaryTitles: string[] = [];
      const versionRefs: ExpectedVersionRef[] = [];
      const resolvedOccMap = new Map<string, NonNullable<ReturnType<typeof resolveRecurringOccurrenceTarget>>>();

      for (const item of items) {
        const occTarget = resolveRecurringOccurrenceTarget(snapshot, item.taskId);
        if (occTarget) {
          const mergedOccStart = item.startTime
            ?? occTarget.existingRecord?.startTimeOverride
            ?? occTarget.baseTask.startTime;
          const mergedOccEnd = item.endTime
            ?? occTarget.existingRecord?.endTimeOverride
            ?? occTarget.baseTask.endTime;
          if (mergedOccStart && mergedOccEnd && mergedOccStart === mergedOccEnd) {
            return {
              ok: false,
              outcome: blockedOutcome(
                'invalid_args',
                `周期任务「${occTarget.baseTask.title}」(${occTarget.occurrenceDate}) 的开始时间（${mergedOccStart}）与结束时间（${mergedOccEnd}）不能相同`,
                true,
              ),
            };
          }
          const effectiveOccStatus = occTarget.existingRecord?.statusOverride ?? occTarget.baseTask.status;
          const untilBlock = getRecurringUntilBlockReason(occTarget.baseTask, item.planDate, effectiveOccStatus);
          if (untilBlock) {
            return {
              ok: false,
              outcome: blockedOutcome(
                'invalid_args',
                untilBlock === 'corrupt'
                  ? `周期任务「${occTarget.baseTask.title}」的重复截止日期格式损坏，请先修复`
                  : `周期任务「${occTarget.baseTask.title}」的重复截止日期为 ${occTarget.baseTask.recurringRule?.until}，未完成单日实例不能改期到 ${item.planDate}`,
                true,
              ),
            };
          }
          resolvedOccMap.set(item.taskId, occTarget);
          summaryTitles.push(`${occTarget.baseTask.title}(${occTarget.occurrenceDate})`);
          versionRefs.push({ collection: 'tasks', entityId: occTarget.baseTask.id });
          versionRefs.push({ collection: 'taskOccurrences', entityId: occTarget.occurrenceId });
          continue;
        }
        const corruptUntilBaseTask = findCorruptRecurringUntilBaseTask(snapshot, item.taskId);
        if (corruptUntilBaseTask) {
          return {
            ok: false,
            outcome: blockedOutcome(
              'invalid_args',
              `周期任务「${corruptUntilBaseTask.title}」的重复截止日期格式损坏，请先修复`,
              true,
            ),
          };
        }
        const found = tasks.find((t) => t.id === item.taskId && !t.deletedAt);
        if (!found) {
          return {
            ok: false,
            outcome: blockedOutcome('not_found', `未找到任务：${item.taskId}`, true),
          };
        }
        if (found.dateMode === 'recurring' && !found.occurrenceMeta) {
          return {
            ok: false,
            outcome: blockedOutcome(
              'invalid_args',
              `周期母任务「${found.title}」不支持直接批量改期；请改传单日实例 ID（${found.id}:YYYY-MM-DD）`,
              true,
            ),
          };
        }
        const mergedCheck = validateMergedTaskUpdate(found, buildBatchRescheduleTaskChanges(found, item));
        if (!mergedCheck.ok) {
          return {
            ok: false,
            outcome: blockedOutcome('invalid_args', `任务「${found.title}」：${mergedCheck.error}`, true),
          };
        }
        const mergedStart = item.startTime ?? found.startTime;
        const mergedEnd = item.endTime ?? found.endTime;
        if (mergedStart && mergedEnd && mergedStart === mergedEnd) {
          return {
            ok: false,
            outcome: blockedOutcome('invalid_args', `任务「${found.title}」的开始时间（${mergedStart}）与结束时间（${mergedEnd}）不能相同`, true),
          };
        }
        summaryTitles.push(found.title);
        versionRefs.push({ collection: 'tasks', entityId: item.taskId });
      }

      return {
        ok: true,
        plan: {
          versionRefs,
          targetCount: items.length,
          label: '批量改期任务',
          summary: `批量改期 ${items.length} 个任务：${summaryTitles.join('、')}`,
          mutate: (draft, nowIso) => {
            const regularById = new Map<string, (typeof items)[number]>();
            const occItems: Array<(typeof items)[number]> = [];
            for (const item of items) {
              if (resolvedOccMap.has(item.taskId)) {
                occItems.push(item);
              } else {
                regularById.set(item.taskId, item);
              }
            }

            const previousItems: Array<{
              taskId: string;
              planDate?: string;
              startDate?: string;
              startTime?: string;
              endTime?: string;
              previousFields: Partial<Task>;
              unsetFields: string[];
              updatedAt: string;
            }> = [];
            const updatedTasks: Task[] = [];
            const sideEffectPrevOccurrences: TaskOccurrenceRecord[] = [];
            const sideEffectPrevProgress: ProgressRecord[] = [];
            const dayStartHour = normalizeDayStartHour(draft.settings?.schedule?.dayStartHour);
            const logicalToday = resolveLogicalTodayDate(ctx.nowIso, nowIso, dayStartHour);

            if (regularById.size > 0) {
              const targetSnapshots = new Map<string, Task>();
              const targetChanges = new Map<string, Record<string, unknown>>();
              draft.tasks = (draft.tasks ?? []).map((task) => {
                const patch = regularById.get(task.id);
                if (!patch || task.deletedAt) {
                  return task;
                }

                targetSnapshots.set(task.id, structuredClone(task));
                const trackedFields: Array<keyof Task> = [
                  'planDate',
                  'startDate',
                  'endDate',
                  'startTime',
                  'endTime',
                  'status',
                  'projectMeta',
                ];
                const unsetFields = trackedFields.filter((key) => task[key] === undefined);

                previousItems.push({
                  taskId: task.id,
                  planDate: task.planDate,
                  startDate: task.startDate,
                  startTime: task.startTime,
                  endTime: task.endTime,
                  previousFields: {
                    planDate: task.planDate,
                    startDate: task.startDate,
                    endDate: task.endDate,
                    startTime: task.startTime,
                    endTime: task.endTime,
                    status: task.status,
                    ...(task.projectMeta !== undefined
                      ? { projectMeta: structuredClone(task.projectMeta) }
                      : {}),
                  },
                  unsetFields,
                  updatedAt: task.updatedAt,
                });

                const taskChanges = buildBatchRescheduleTaskChanges(task, patch);
                targetChanges.set(task.id, taskChanges);
                const nextTask = applyTaskChangesToRecord(task, taskChanges, nowIso, dayStartHour, logicalToday);
                updatedTasks.push(nextTask);
                return nextTask;
              });

              for (let i = 0; i < updatedTasks.length; i += 1) {
                const nextTask = updatedTasks[i]!;
                const prevTask = targetSnapshots.get(nextTask.id);
                const taskChanges = targetChanges.get(nextTask.id) ?? {};
                if (!prevTask) continue;
                const reconciled = reconcileUpdatedTaskSideEffects(
                  draft,
                  prevTask,
                  nextTask,
                  taskChanges,
                  nowIso,
                  dayStartHour,
                  logicalToday,
                );
                updatedTasks[i] = reconciled.task;
                draft.tasks = (draft.tasks ?? []).map((t) =>
                  t.id === reconciled.task.id ? reconciled.task : t,
                );
                if (reconciled.changedOccurrences) {
                  sideEffectPrevOccurrences.push(...reconciled.previousTaskOccurrences);
                }
                if (reconciled.changedProgress) {
                  sideEffectPrevProgress.push(...reconciled.previousProgressRecords);
                }
              }
            }

            const updatedOccurrences: TaskOccurrenceRecord[] = [];
            const previousTaskOccurrences: TaskOccurrenceRecord[] = [];
            const createdTaskOccurrenceIds: string[] = [];
            for (const item of occItems) {
              const occTarget = resolvedOccMap.get(item.taskId)!;
              const existingInDraft = (draft.taskOccurrences ?? []).find((o) => o.id === occTarget.occurrenceId);
              const nextRec = buildOccurrenceRecordFromChanges(
                occTarget.baseTask,
                occTarget.occurrenceDate,
                existingInDraft,
                {
                  planDate: item.planDate,
                  ...(item.startTime !== undefined ? { startTime: item.startTime } : {}),
                  ...(item.endTime !== undefined ? { endTime: item.endTime } : {}),
                },
                nowIso,
              );
              const prevRec = upsertTaskOccurrenceInDraft(draft, nextRec);
              if (prevRec) {
                previousTaskOccurrences.push(prevRec);
              } else {
                createdTaskOccurrenceIds.push(nextRec.id);
              }
              updatedOccurrences.push(nextRec);
            }

            const changedKeys: Array<keyof DBData> = [];
            if (updatedTasks.length > 0) changedKeys.push('tasks');
            const allPrevOccurrences = [...sideEffectPrevOccurrences, ...previousTaskOccurrences];
            if (updatedOccurrences.length > 0 || sideEffectPrevOccurrences.length > 0) {
              changedKeys.push('taskOccurrences');
            }
            if (sideEffectPrevProgress.length > 0) {
              changedKeys.push('progressRecords');
            }
            const totalUpdated = updatedTasks.length + updatedOccurrences.length;

            return {
              changedKeys,
              data: {
                tasks: updatedTasks,
                ...(updatedOccurrences.length > 0 ? { taskOccurrences: updatedOccurrences } : {}),
                count: totalUpdated,
              },
              summary: `已批量改期 ${totalUpdated} 个任务`,
              undoToken: serializeTypedUndoToken({
                kind: 'batch-restore-fields',
                domain: 'tasks',
                items: previousItems,
                ...(allPrevOccurrences.length > 0 ? { previousTaskOccurrences: allPrevOccurrences } : {}),
                ...(createdTaskOccurrenceIds.length > 0 ? { createdTaskOccurrenceIds } : {}),
                ...(sideEffectPrevProgress.length > 0 ? { previousProgressRecords: sideEffectPrevProgress } : {}),
              }),
              mutatedCollections: [...changedKeys],
            };
          },
        },
      };
    },
  });

  const tasksBatchUpdateTool = buildWriteTool({
    name: 'tasks.batch_update',
    description: '批量更新多个任务字段',
    label: '批量更新任务',
    defaultRiskTier: 'tier_b',
    acceptedArgAliases: ['updates', 'tasks'],
    parameters: buildObjectSchema(['items'], {
      items: {
        type: 'array',
        items: buildObjectSchema(['taskId', 'changes'], {
          taskId: { type: 'string' },
          changes: TASK_CHANGES_SCHEMA,
        }),
      },
    }),
    validateArgs: (args) => {
      const rawItems = args.items ?? args.updates ?? args.tasks;
      if (!Array.isArray(rawItems) || rawItems.length === 0) {
        return { ok: false, error: 'tasks.batch_update 需要非空 items 数组' };
      }
      if (rawItems.length > MAX_BATCH_TASK_ITEMS) {
        return { ok: false, error: `tasks.batch_update 单次最多支持 ${MAX_BATCH_TASK_ITEMS} 个任务` };
      }

      const seenIds = new Set<string>();
      const normalizedItems: Array<{ taskId: string; changes: Record<string, unknown> }> = [];
      for (const entry of rawItems) {
        if (!isPlainRecord(entry) || !isNonEmptyString(entry.taskId)) {
          return { ok: false, error: '批量更新条目缺少有效 taskId' };
        }
        const taskId = entry.taskId.trim();
        if (seenIds.has(taskId)) {
          return { ok: false, error: `批量更新包含重复 taskId：${taskId}` };
        }
        seenIds.add(taskId);

        const patchCheck = validateTaskPatchObject(entry.changes, true);
        if (!patchCheck.ok) {
          return { ok: false, error: `任务 ${taskId}：${patchCheck.error}` };
        }
        normalizedItems.push({ taskId, changes: patchCheck.changes });
      }

      return { ok: true, normalized: { items: normalizedItems } };
    },
    prepare: (args, snapshot, ctx) => {
      const items = args.items as Array<{ taskId: string; changes: Record<string, unknown> }>;
      const tasks = snapshot.tasks ?? [];
      const summaryTitles: string[] = [];
      const versionRefs: ExpectedVersionRef[] = [];
      const resolvedOccMap = new Map<string, NonNullable<ReturnType<typeof resolveRecurringOccurrenceTarget>>>();

      for (const item of items) {
        const occTarget = resolveRecurringOccurrenceTarget(snapshot, item.taskId);
        if (occTarget) {
          const seriesOnlyKeys = Object.keys(item.changes).filter((k) => OCCURRENCE_SERIES_ONLY_FIELDS.has(k));
          if (seriesOnlyKeys.length > 0) {
            return {
              ok: false,
              outcome: blockedOutcome(
                'invalid_args',
                `周期任务单日实例（${item.taskId}）不支持修改系列结构字段（${seriesOnlyKeys.join('、')}），请改传母任务 ID：${occTarget.baseTask.id}`,
                true,
              ),
            };
          }
          const mergedOccStart = 'startTime' in item.changes
            ? (item.changes.startTime === null ? undefined : item.changes.startTime as string | undefined)
            : (occTarget.existingRecord?.startTimeOverride ?? occTarget.baseTask.startTime);
          const mergedOccEnd = 'endTime' in item.changes
            ? (item.changes.endTime === null ? undefined : item.changes.endTime as string | undefined)
            : (occTarget.existingRecord?.endTimeOverride ?? occTarget.baseTask.endTime);
          if (mergedOccStart && mergedOccEnd && mergedOccStart === mergedOccEnd) {
            return {
              ok: false,
              outcome: blockedOutcome(
                'invalid_args',
                `周期任务「${occTarget.baseTask.title}」(${occTarget.occurrenceDate}) 的开始时间（${mergedOccStart}）与结束时间（${mergedOccEnd}）不能相同`,
                true,
              ),
            };
          }
          const nextOccTargetDate = typeof item.changes.planDate === 'string'
            ? item.changes.planDate
            : (occTarget.existingRecord?.effectiveDate ?? occTarget.occurrenceDate);
          const nextOccStatus = typeof item.changes.status === 'string'
            ? item.changes.status
            : (occTarget.existingRecord?.statusOverride ?? occTarget.baseTask.status);
          if (item.changes.planDate !== undefined || item.changes.status !== undefined) {
            const untilBlock = getRecurringUntilBlockReason(occTarget.baseTask, nextOccTargetDate, nextOccStatus);
            if (untilBlock) {
              return {
                ok: false,
                outcome: blockedOutcome(
                  'invalid_args',
                  untilBlock === 'corrupt'
                    ? `周期任务「${occTarget.baseTask.title}」的重复截止日期格式损坏，请先修复`
                    : `周期任务「${occTarget.baseTask.title}」的重复截止日期为 ${occTarget.baseTask.recurringRule?.until}，未完成单日实例不能放到 ${nextOccTargetDate}`,
                  true,
                ),
              };
            }
          }
          resolvedOccMap.set(item.taskId, occTarget);
          summaryTitles.push(`${occTarget.baseTask.title}(${occTarget.occurrenceDate})`);
          versionRefs.push({ collection: 'tasks', entityId: occTarget.baseTask.id });
          versionRefs.push({ collection: 'taskOccurrences', entityId: occTarget.occurrenceId });
          continue;
        }
        const corruptUntilBaseTask = findCorruptRecurringUntilBaseTask(snapshot, item.taskId);
        if (corruptUntilBaseTask) {
          return {
            ok: false,
            outcome: blockedOutcome(
              'invalid_args',
              `周期任务「${corruptUntilBaseTask.title}」的重复截止日期格式损坏，请先修复`,
              true,
            ),
          };
        }
        const found = tasks.find((t) => t.id === item.taskId && !t.deletedAt);
        if (!found) {
          return {
            ok: false,
            outcome: blockedOutcome('not_found', `未找到任务：${item.taskId}`, true),
          };
        }
        const mergedCheck = validateMergedTaskUpdate(found, item.changes);
        if (!mergedCheck.ok) {
          return {
            ok: false,
            outcome: blockedOutcome('invalid_args', `任务 ${found.title}：${mergedCheck.error}`, true),
          };
        }
        const mergedStart = 'startTime' in item.changes
          ? (item.changes.startTime === null ? undefined : item.changes.startTime as string | undefined)
          : found.startTime;
        const mergedEnd = 'endTime' in item.changes
          ? (item.changes.endTime === null ? undefined : item.changes.endTime as string | undefined)
          : found.endTime;
        if (mergedStart && mergedEnd && mergedStart === mergedEnd) {
          return {
            ok: false,
            outcome: blockedOutcome(
              'invalid_args',
              `任务「${found.title}」的开始时间（${mergedStart}）与结束时间（${mergedEnd}）不能相同`,
              true,
            ),
          };
        }
        if (
          found.dateMode === 'recurring'
          && !found.occurrenceMeta
          && ((item.changes.dateMode as string | undefined) ?? found.dateMode) === 'recurring'
          && item.changes.status === 'completed'
        ) {
          return {
            ok: false,
            outcome: blockedOutcome(
              'invalid_args',
              `周期母任务「${found.title}」不能直接标为已完成；请改传单日实例 ID（${found.id}:YYYY-MM-DD）`,
              true,
            ),
          };
        }
        const effectiveNextMode =
          (item.changes.dateMode as string | undefined)
          ?? (item.changes.progressConfig !== undefined || item.changes.projectKind !== undefined
            ? 'progress'
            : found.dateMode);
        if (
          effectiveNextMode === 'progress'
          && item.changes.status !== undefined
          && item.changes.status !== 'completed'
          && (found.progressConfig || item.changes.progressConfig !== undefined)
        ) {
          const dayStartHour = normalizeDayStartHour(snapshot.settings?.schedule?.dayStartHour);
          const logicalToday = resolveLogicalTodayDate(ctx.nowIso, ctx.nowIso, dayStartHour);
          const simulated = applyTaskChangesToRecord(
            found,
            item.changes,
            ctx.nowIso,
            dayStartHour,
            logicalToday,
          );
          if (simulated.status === 'completed') {
            return {
              ok: false,
              outcome: blockedOutcome(
                'conflict',
                `进度任务「${found.title}」已达到目标（${simulated.progressConfig?.currentCount ?? 0}/${simulated.progressConfig?.total ?? 0}），无法直接改回未完成；如需重开请先调低当前进度或提高目标值`,
                true,
              ),
            };
          }
        }
        summaryTitles.push(found.title);
        versionRefs.push({ collection: 'tasks', entityId: item.taskId });
      }

      const regularTaskIds = new Set(
        items.filter((item) => !resolvedOccMap.has(item.taskId)).map((item) => item.taskId),
      );
      for (const occTarget of resolvedOccMap.values()) {
        if (regularTaskIds.has(occTarget.baseTask.id)) {
          return {
            ok: false,
            outcome: blockedOutcome(
              'invalid_args',
              `同一批更新中不能同时修改周期母任务「${occTarget.baseTask.title}」和它的单日实例（${occTarget.occurrenceDate}），请分两次操作`,
              true,
            ),
          };
        }
      }

      return {
        ok: true,
        plan: {
          versionRefs,
          targetCount: items.length,
          label: '批量更新任务',
          summary: `批量更新 ${items.length} 个任务：${summaryTitles.join('、')}`,
          mutate: (draft, nowIso, makeId) => {
            const regularById = new Map<string, Record<string, unknown>>();
            const occItems: Array<(typeof items)[number]> = [];
            for (const item of items) {
              if (resolvedOccMap.has(item.taskId)) {
                occItems.push(item);
              } else {
                regularById.set(item.taskId, item.changes);
              }
            }

            const previousItems: Task[] = [];
            const updatedTasks: Task[] = [];
            const createdProgressIds: string[] = [];
            const previousProgressRecords: ProgressRecord[] = [];
            const previousTaskOccurrences: TaskOccurrenceRecord[] = [];
            const seenPreviousOccIds = new Set<string>();
            const pushFirstPreviousOcc = (record: TaskOccurrenceRecord): void => {
              if (seenPreviousOccIds.has(record.id)) {
                return;
              }
              seenPreviousOccIds.add(record.id);
              previousTaskOccurrences.push(record);
            };
            let occurrencesChangedByTemplate = false;
            let progressChangedByTemplate = false;
            const dayStartHour = normalizeDayStartHour(draft.settings?.schedule?.dayStartHour);
            const logicalToday = resolveLogicalTodayDate(ctx.nowIso, nowIso, dayStartHour);

            if (regularById.size > 0) {
              draft.tasks = (draft.tasks ?? []).map((task) => {
                const changes = regularById.get(task.id);
                if (!changes || task.deletedAt) {
                  return task;
                }
                const prevClone = structuredClone(task);
                previousItems.push(prevClone);

                const rawNextTask = applyTaskChangesToRecord(
                  task,
                  changes,
                  nowIso,
                  dayStartHour,
                  logicalToday,
                );
                const reconciled = reconcileUpdatedTaskSideEffects(
                  draft,
                  prevClone,
                  rawNextTask,
                  changes,
                  nowIso,
                  dayStartHour,
                  logicalToday,
                );
                if (reconciled.changedOccurrences) {
                  occurrencesChangedByTemplate = true;
                  for (const prevOcc of reconciled.previousTaskOccurrences) {
                    pushFirstPreviousOcc(prevOcc);
                  }
                }
                if (reconciled.changedProgress) {
                  progressChangedByTemplate = true;
                  previousProgressRecords.push(...reconciled.previousProgressRecords);
                }
                const nextTask = reconciled.task;
                const incomingProg = changes.progressConfig as NormalizedProgressConfigInput | undefined;
                if (
                  incomingProg?.currentCount !== undefined
                  && nextTask.dateMode === 'progress'
                  && nextTask.progressConfig
                ) {
                  const baselineRec = syncInitialProgressRecordIfNeeded(
                    draft,
                    nextTask,
                    nextTask.startDate ?? logicalToday,
                    nowIso,
                    makeId,
                    '进度基线调整',
                  );
                  if (baselineRec) {
                    createdProgressIds.push(baselineRec.id);
                  }
                }
                updatedTasks.push(nextTask);
                return nextTask;
              });
            }

            const updatedOccurrences: TaskOccurrenceRecord[] = [];
            const createdTaskOccurrenceIds: string[] = [];
            for (const item of occItems) {
              const occTarget = resolvedOccMap.get(item.taskId)!;
              const existingInDraft = (draft.taskOccurrences ?? []).find((o) => o.id === occTarget.occurrenceId);
              const nextRec = buildOccurrenceRecordFromChanges(
                occTarget.baseTask,
                occTarget.occurrenceDate,
                existingInDraft,
                item.changes,
                nowIso,
              );
              const prevRec = upsertTaskOccurrenceInDraft(draft, nextRec);
              if (prevRec) {
                pushFirstPreviousOcc(prevRec);
              } else {
                createdTaskOccurrenceIds.push(nextRec.id);
              }
              updatedOccurrences.push(nextRec);
            }

            const changedKeys: Array<keyof DBData> = [];
            if (updatedTasks.length > 0) changedKeys.push('tasks');
            if (updatedOccurrences.length > 0 || occurrencesChangedByTemplate) changedKeys.push('taskOccurrences');
            if (createdProgressIds.length > 0 || progressChangedByTemplate) changedKeys.push('progressRecords');
            const totalUpdated = updatedTasks.length + updatedOccurrences.length;

            return {
              changedKeys,
              data: {
                tasks: updatedTasks,
                ...(updatedOccurrences.length > 0 ? { taskOccurrences: updatedOccurrences } : {}),
                count: totalUpdated,
              },
              summary: `已批量更新 ${totalUpdated} 个任务`,
              undoToken: serializeTypedUndoToken({
                kind: 'batch-snapshot-restore',
                domain: 'tasks',
                previousSnapshots: previousItems,
                ...(previousTaskOccurrences.length > 0 ? { previousTaskOccurrences } : {}),
                ...(createdTaskOccurrenceIds.length > 0 ? { createdTaskOccurrenceIds } : {}),
                ...(createdProgressIds.length > 0 ? { createdProgressIds } : {}),
                ...(previousProgressRecords.length > 0 ? { previousProgressRecords } : {}),
              }),
              mutatedCollections: [...changedKeys],
            };
          },
        },
      };
    },
  });

  const taskOccurrenceUpsertTool = buildWriteTool({
    name: 'taskOccurrence.upsert',
    description: '更新周期任务单日实例（支持传入母任务 ID 或展开实例 ID）',
    label: '更新周期任务单日实例',
    defaultRiskTier: 'tier_a',
    acceptedArgAliases: ['occurrenceDate', 'statusOverride'],
    parameters: buildObjectSchema(['taskId', 'date'], {
      taskId: { type: 'string' },
      date: { type: 'string' },
      effectiveDate: { type: ['string', 'null'] },
      status: { type: ['string', 'null'], enum: [...VALID_OCCURRENCE_STATUSES, null] },
      title: { type: 'string' },
      description: { type: ['string', 'null'] },
      estimatedTime: { type: 'number' },
      startTime: { type: ['string', 'null'] },
      endTime: { type: ['string', 'null'] },
      color: { type: ['string', 'null'] },
      scene: { type: 'string', enum: [...VALID_TASK_SCENES] },
      quadrant: { type: 'string', enum: [...VALID_TASK_QUADRANTS] },
      deletedAt: { type: ['string', 'null'] },
    }),
    validateArgs: (args) => {
      if (!isNonEmptyString(args.taskId)) {
        return { ok: false, error: 'taskOccurrence.upsert 缺少有效 taskId' };
      }
      const rawTaskId = args.taskId.trim();
      const compositeMatch = /^(.+):(\d{4}-\d{2}-\d{2})$/.exec(rawTaskId);
      const unwrappedTaskId = compositeMatch ? compositeMatch[1]!.trim() : rawTaskId;
      const rawDate = args.date ?? args.occurrenceDate ?? compositeMatch?.[2];
      if (!isValidIsoDate(rawDate)) {
        return { ok: false, error: 'taskOccurrence.upsert date 必须为 YYYY-MM-DD' };
      }
      if (
        args.effectiveDate !== undefined
        && args.effectiveDate !== null
        && args.effectiveDate !== ''
        && !isValidIsoDate(args.effectiveDate)
      ) {
        return { ok: false, error: 'taskOccurrence.upsert effectiveDate 必须为 YYYY-MM-DD 或 null' };
      }
      const rawStatus = args.status !== undefined ? args.status : args.statusOverride;
      if (
        rawStatus !== undefined
        && rawStatus !== null
        && !VALID_OCCURRENCE_STATUSES.includes(rawStatus as Exclude<TaskOccurrenceStatusOverride, null>)
      ) {
        return { ok: false, error: 'status 取值不合法' };
      }
      if (args.title !== undefined && !isNonEmptyString(args.title)) {
        return { ok: false, error: 'taskOccurrence.upsert title 必须为非空字符串' };
      }
      const sanitizedOccTitle = typeof args.title === 'string' ? sanitizeTaskTitle(args.title) : undefined;
      if (args.title !== undefined && !sanitizedOccTitle) {
        return { ok: false, error: 'taskOccurrence.upsert title 不能为空' };
      }
      if (typeof args.description === 'string' && args.description.length > 10_000) {
        return { ok: false, error: 'description 不能超过 10000 个字符' };
      }
      const normalizedStart = args.startTime !== undefined && args.startTime !== null && args.startTime !== ''
        ? normalizeClockTime(args.startTime)
        : undefined;
      if (args.startTime !== undefined && args.startTime !== null && args.startTime !== '' && !normalizedStart) {
        return { ok: false, error: 'startTime 必须为 HH:mm 或 null' };
      }
      const normalizedEnd = args.endTime !== undefined && args.endTime !== null && args.endTime !== ''
        ? normalizeClockTime(args.endTime, { allow24: true })
        : undefined;
      if (args.endTime !== undefined && args.endTime !== null && args.endTime !== '' && !normalizedEnd) {
        return { ok: false, error: 'endTime 必须为 HH:mm（支持 24:00）或 null' };
      }
      if (normalizedStart && normalizedEnd && normalizedStart === normalizedEnd) {
        return { ok: false, error: 'startTime 与 endTime 不能相同' };
      }
      if (
        args.estimatedTime !== undefined
        && (!isFiniteNumber(args.estimatedTime) || !Number.isInteger(args.estimatedTime) || args.estimatedTime < 0 || args.estimatedTime > 100_000)
      ) {
        return { ok: false, error: 'estimatedTime 必须为 0..100000 之间的整数' };
      }
      if (args.scene !== undefined && !VALID_TASK_SCENES.includes(args.scene as TaskScene)) {
        return { ok: false, error: 'scene 取值不合法' };
      }
      if (args.quadrant !== undefined && !VALID_TASK_QUADRANTS.includes(args.quadrant as TaskQuadrant)) {
        return { ok: false, error: 'quadrant 取值不合法' };
      }
      if (args.deletedAt !== undefined && args.deletedAt !== null) {
        if (typeof args.deletedAt !== 'string' || !Number.isFinite(Date.parse(args.deletedAt.trim()))) {
          return { ok: false, error: 'deletedAt 必须为有效 ISO 时间戳或 null' };
        }
      }
      const trimNullable = (val: unknown): string | null =>
        val === null || (typeof val === 'string' && val.trim() === '') ? null : (val as string).trim();
      return {
        ok: true,
        normalized: {
          taskId: unwrappedTaskId,
          date: rawDate.trim(),
          ...(args.effectiveDate !== undefined ? { effectiveDate: trimNullable(args.effectiveDate) } : {}),
          ...(rawStatus !== undefined ? { status: rawStatus } : {}),
          ...(sanitizedOccTitle !== undefined ? { title: sanitizedOccTitle } : {}),
          ...(args.description !== undefined
            ? { description: args.description === null || (typeof args.description === 'string' && args.description.trim() === '') ? null : (args.description as string) }
            : {}),
          ...(args.estimatedTime !== undefined ? { estimatedTime: Math.round(args.estimatedTime) } : {}),
          ...(args.startTime !== undefined ? { startTime: normalizedStart ?? null } : {}),
          ...(args.endTime !== undefined ? { endTime: normalizedEnd ?? null } : {}),
          ...(args.color !== undefined
            ? { color: args.color === null || (typeof args.color === 'string' && args.color.trim() === '') ? null : (args.color as string) }
            : {}),
          ...(args.scene !== undefined ? { scene: args.scene } : {}),
          ...(args.quadrant !== undefined ? { quadrant: args.quadrant } : {}),
          ...(args.deletedAt !== undefined ? { deletedAt: args.deletedAt === null ? null : (args.deletedAt as string).trim() } : {}),
        },
      };
    },
    prepare: (args, snapshot) => {
      const taskId = args.taskId as string;
      const date = args.date as string;
      const baseTask = (snapshot.tasks ?? []).find((t) => t.id === taskId && !t.deletedAt);
      if (!baseTask) {
        return {
          ok: false,
          outcome: blockedOutcome('not_found', `未找到父任务：${taskId}`, true),
        };
      }
      if (baseTask.dateMode !== 'recurring') {
        return {
          ok: false,
          outcome: blockedOutcome(
            'invalid_args',
            `任务「${baseTask.title}」不是周期重复任务，不能使用 taskOccurrence.upsert，请改用 task.updateFields。`,
            true,
          ),
        };
      }
      const occId = buildTaskOccurrenceRecordId(taskId, date);
      const existing = (snapshot.taskOccurrences ?? []).find((o) => o.id === occId);
      // CTR-08: 已软删除的周期实例在未显式传 deletedAt: null 时禁止静默复活。
      if (existing?.deletedAt && args.deletedAt !== null) {
        return {
          ok: false,
          outcome: blockedOutcome(
            'not_found',
            `周期任务「${baseTask.title}」在 ${date} 的单日实例已被删除，如需恢复请显式传入 deletedAt: null。`,
            true,
          ),
        };
      }
      const startOfWeek: 0 | 1 = snapshot.settings?.schedule?.startOfWeek === 0 ? 0 : 1;
      const effectiveDateForMatch = args.effectiveDate === null
        ? undefined
        : (typeof args.effectiveDate === 'string' ? args.effectiveDate : existing?.effectiveDate);
      const isActiveOccurrenceWrite = args.deletedAt !== undefined ? args.deletedAt === null : !existing?.deletedAt;
      if (isActiveOccurrenceWrite && baseTask.recurringRule?.until && !isValidCalendarDate(baseTask.recurringRule.until)) {
        return {
          ok: false,
          outcome: blockedOutcome(
            'invalid_args',
            `周期任务「${baseTask.title}」的重复截止日期格式损坏，请先修复`,
            true,
          ),
        };
      }
      if (!effectiveDateForMatch && !matchesRecurringTaskOnDate(baseTask, date, { startOfWeek })) {
        return {
          ok: false,
          outcome: blockedOutcome(
            'invalid_args',
            `日期 ${date} 不在周期任务「${baseTask.title}」的重复规则内；如需挪到该日请同时传入 effectiveDate。`,
            true,
          ),
        };
      }
      const nextOccStatus = args.status === null
        ? baseTask.status
        : (typeof args.status === 'string'
            ? args.status
            : (existing?.statusOverride ?? baseTask.status));
      const targetOccDateForUntil = effectiveDateForMatch ?? date;
      if (
        args.deletedAt !== undefined ? args.deletedAt === null : !existing?.deletedAt
      ) {
        const untilBlock = getRecurringUntilBlockReason(baseTask, targetOccDateForUntil, nextOccStatus);
        if (untilBlock) {
          return {
            ok: false,
            outcome: blockedOutcome(
              'invalid_args',
              untilBlock === 'corrupt'
                ? `周期任务「${baseTask.title}」的重复截止日期格式损坏，请先修复`
                : `周期任务「${baseTask.title}」的重复截止日期为 ${baseTask.recurringRule?.until}，未完成单日实例不能放到 ${targetOccDateForUntil}`,
              true,
            ),
          };
        }
      }
      const mergedStart = args.startTime === null ? undefined : (args.startTime as string | undefined) ?? existing?.startTimeOverride ?? baseTask.startTime;
      const mergedEnd = args.endTime === null ? undefined : (args.endTime as string | undefined) ?? existing?.endTimeOverride ?? baseTask.endTime;
      if (mergedStart && mergedEnd && mergedStart === mergedEnd) {
        return {
          ok: false,
          outcome: blockedOutcome('invalid_args', `单日实例开始时间（${mergedStart}）与结束时间（${mergedEnd}）不能相同`, true),
        };
      }

      return {
        ok: true,
        plan: {
          versionRefs: [
            { collection: 'tasks', entityId: baseTask.id },
            { collection: 'taskOccurrences', entityId: occId },
          ],
          targetCount: 1,
          label: '更新周期任务单日实例',
          summary: `更新周期任务「${baseTask.title}」在 ${date} 的状态或字段`,
          mutate: (draft, writeNowIso) => {
            const list = draft.taskOccurrences ?? [];
            const idx = list.findIndex((o) => o.id === occId);
            const prev = idx >= 0 ? list[idx] : undefined;
            const nextRecord: TaskOccurrenceRecord = {
              ...(prev ?? {
                id: occId,
                taskId,
                occurrenceDate: date,
                createdAt: writeNowIso,
                updatedAt: writeNowIso,
              }),
              id: occId,
              taskId,
              occurrenceDate: prev?.occurrenceDate ?? date,
              ...(typeof args.effectiveDate === 'string' ? { effectiveDate: args.effectiveDate.trim() } : {}),
              ...(args.status !== undefined ? { statusOverride: args.status as TaskOccurrenceStatusOverride } : {}),
              ...(typeof args.title === 'string' ? { titleOverride: args.title.trim() } : {}),
              ...(typeof args.description === 'string' ? { descriptionOverride: args.description.trim() } : {}),
              ...(typeof args.estimatedTime === 'number'
                ? { estimatedTimeOverride: Math.max(0, Math.round(args.estimatedTime)) }
                : {}),
              ...(typeof args.startTime === 'string' ? { startTimeOverride: args.startTime.trim() } : {}),
              ...(typeof args.endTime === 'string' ? { endTimeOverride: args.endTime.trim() } : {}),
              ...(typeof args.color === 'string' ? { colorOverride: args.color.trim() } : {}),
              ...(args.scene !== undefined ? { sceneOverride: args.scene as TaskScene } : {}),
              ...(args.quadrant !== undefined ? { quadrantOverride: args.quadrant as TaskQuadrant } : {}),
              ...(typeof args.deletedAt === 'string' && args.deletedAt.trim()
                ? { deletedAt: args.deletedAt.trim() }
                : args.deletedAt === null
                  ? { deletedAt: undefined }
                  : prev?.deletedAt
                    ? { deletedAt: prev.deletedAt }
                    : { deletedAt: undefined }),
              updatedAt: writeNowIso,
            };
            if (args.effectiveDate === null) delete nextRecord.effectiveDate;
            if (args.status === null) delete nextRecord.statusOverride;
            if (args.description === null) delete nextRecord.descriptionOverride;
            if (args.startTime === null) delete nextRecord.startTimeOverride;
            if (args.endTime === null) delete nextRecord.endTimeOverride;
            if (args.color === null) delete nextRecord.colorOverride;

            draft.taskOccurrences = idx >= 0
              ? list.map((o, i) => (i === idx ? nextRecord : o))
              : [...list, nextRecord];

            return {
              changedKeys: ['taskOccurrences'],
              data: { occurrence: nextRecord },
              summary: `已更新 ${date} 的周期任务实例`,
              undoToken: serializeTypedUndoToken(
                prev
                  ? { kind: 'snapshot-restore', domain: 'taskOccurrences', previousSnapshot: prev }
                  : { kind: 'create-rollback', domain: 'taskOccurrences', entityId: occId },
              ),
              mutatedCollections: ['taskOccurrences'],
            };
          },
        },
      };
    },
  });

  return [taskOccurrenceUpsertTool, tasksBatchRescheduleTool, tasksBatchUpdateTool];
};
