import { buildTaskOccurrenceRecordId } from '../../../../src/services/recurringTasks';
import type {
  DBData,
  Task,
  TaskOccurrenceRecord,
  TaskOccurrenceStatusOverride,
  TaskQuadrant,
  TaskScene,
} from '../../../../src/types';
import { normalizeDayStartHour } from '../../../../src/utils/logicalDate';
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
        const endTime = entry.endTime !== undefined ? normalizeClockTime(entry.endTime) : undefined;
        if (entry.endTime !== undefined && !endTime) {
          return { ok: false, error: `任务 ${taskId} 的 endTime 格式无效` };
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
    prepare: (args, snapshot) => {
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
          resolvedOccMap.set(item.taskId, occTarget);
          summaryTitles.push(`${occTarget.baseTask.title}(${occTarget.occurrenceDate})`);
          versionRefs.push({ collection: 'tasks', entityId: occTarget.baseTask.id });
          if (occTarget.existingRecord) {
            versionRefs.push({ collection: 'taskOccurrences', entityId: occTarget.occurrenceId });
          }
          continue;
        }
        const found = tasks.find((t) => t.id === item.taskId && !t.deletedAt);
        if (!found) {
          return {
            ok: false,
            outcome: blockedOutcome('not_found', `未找到任务：${item.taskId}`, true),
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
              updatedAt: string;
            }> = [];
            const updatedTasks: Task[] = [];

            if (regularById.size > 0) {
              draft.tasks = (draft.tasks ?? []).map((task) => {
                const patch = regularById.get(task.id);
                if (!patch || task.deletedAt) {
                  return task;
                }

                previousItems.push({
                  taskId: task.id,
                  planDate: task.planDate,
                  startDate: task.startDate,
                  startTime: task.startTime,
                  endTime: task.endTime,
                  updatedAt: task.updatedAt,
                });

                const syncStart = task.dateMode === undefined || task.dateMode === 'single';
                const nextTask: Task = {
                  ...task,
                  planDate: patch.planDate,
                  ...(syncStart ? { startDate: patch.planDate } : {}),
                  ...(patch.startTime !== undefined ? { startTime: patch.startTime } : {}),
                  ...(patch.endTime !== undefined ? { endTime: patch.endTime } : {}),
                  updatedAt: nowIso,
                };
                updatedTasks.push(nextTask);
                return nextTask;
              });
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
            if (updatedOccurrences.length > 0) changedKeys.push('taskOccurrences');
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
                ...(previousTaskOccurrences.length > 0 ? { previousTaskOccurrences } : {}),
                ...(createdTaskOccurrenceIds.length > 0 ? { createdTaskOccurrenceIds } : {}),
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
          resolvedOccMap.set(item.taskId, occTarget);
          summaryTitles.push(`${occTarget.baseTask.title}(${occTarget.occurrenceDate})`);
          versionRefs.push({ collection: 'tasks', entityId: occTarget.baseTask.id });
          if (occTarget.existingRecord) {
            versionRefs.push({ collection: 'taskOccurrences', entityId: occTarget.occurrenceId });
          }
          continue;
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
        summaryTitles.push(found.title);
        versionRefs.push({ collection: 'tasks', entityId: item.taskId });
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
            const dayStartHour = normalizeDayStartHour(draft.settings?.schedule?.dayStartHour);
            const logicalToday = resolveLogicalTodayDate(ctx.nowIso, nowIso, dayStartHour);

            if (regularById.size > 0) {
              draft.tasks = (draft.tasks ?? []).map((task) => {
                const changes = regularById.get(task.id);
                if (!changes || task.deletedAt) {
                  return task;
                }
                previousItems.push(structuredClone(task));

                const nextTask = applyTaskChangesToRecord(
                  task,
                  changes,
                  nowIso,
                  dayStartHour,
                  logicalToday,
                );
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
            const previousTaskOccurrences: TaskOccurrenceRecord[] = [];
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
                previousTaskOccurrences.push(prevRec);
              } else {
                createdTaskOccurrenceIds.push(nextRec.id);
              }
              updatedOccurrences.push(nextRec);
            }

            const changedKeys: Array<keyof DBData> = [];
            if (updatedTasks.length > 0) changedKeys.push('tasks');
            if (updatedOccurrences.length > 0) changedKeys.push('taskOccurrences');
            if (createdProgressIds.length > 0) changedKeys.push('progressRecords');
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
    description: '更新周期任务单日实例',
    label: '更新周期任务单日实例',
    defaultRiskTier: 'tier_a',
    parameters: buildObjectSchema(['taskId', 'date'], {
      taskId: { type: 'string' },
      date: { type: 'string' },
      effectiveDate: { type: ['string', 'null'] },
      status: { type: 'string', enum: [...VALID_OCCURRENCE_STATUSES] },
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
      if (!isValidIsoDate(args.date)) {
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
      if (
        args.status !== undefined
        && !VALID_OCCURRENCE_STATUSES.includes(args.status as Exclude<TaskOccurrenceStatusOverride, null>)
      ) {
        return { ok: false, error: 'status 取值不合法' };
      }
      if (
        args.startTime !== undefined
        && args.startTime !== null
        && args.startTime !== ''
        && !isValidClockTime(args.startTime)
      ) {
        return { ok: false, error: 'startTime 必须为 HH:mm 或 null' };
      }
      if (
        args.endTime !== undefined
        && args.endTime !== null
        && args.endTime !== ''
        && !isValidClockTime(args.endTime)
      ) {
        return { ok: false, error: 'endTime 必须为 HH:mm 或 null' };
      }
      if (args.estimatedTime !== undefined && !isFiniteNumber(args.estimatedTime)) {
        return { ok: false, error: 'estimatedTime 必须是数字' };
      }
      if (args.scene !== undefined && !VALID_TASK_SCENES.includes(args.scene as TaskScene)) {
        return { ok: false, error: 'scene 取值不合法' };
      }
      if (args.quadrant !== undefined && !VALID_TASK_QUADRANTS.includes(args.quadrant as TaskQuadrant)) {
        return { ok: false, error: 'quadrant 取值不合法' };
      }
      const trimNullable = (val: unknown): string | null =>
        val === null || (typeof val === 'string' && val.trim() === '') ? null : (val as string).trim();
      return {
        ok: true,
        normalized: {
          taskId: args.taskId.trim(),
          date: args.date.trim(),
          ...(args.effectiveDate !== undefined ? { effectiveDate: trimNullable(args.effectiveDate) } : {}),
          ...(args.status !== undefined ? { status: args.status } : {}),
          ...(typeof args.title === 'string' ? { title: args.title } : {}),
          ...(args.description !== undefined
            ? { description: args.description === null || (typeof args.description === 'string' && args.description.trim() === '') ? null : (args.description as string) }
            : {}),
          ...(args.estimatedTime !== undefined ? { estimatedTime: args.estimatedTime } : {}),
          ...(args.startTime !== undefined ? { startTime: trimNullable(args.startTime) } : {}),
          ...(args.endTime !== undefined ? { endTime: trimNullable(args.endTime) } : {}),
          ...(args.color !== undefined
            ? { color: args.color === null || (typeof args.color === 'string' && args.color.trim() === '') ? null : (args.color as string) }
            : {}),
          ...(args.scene !== undefined ? { scene: args.scene } : {}),
          ...(args.quadrant !== undefined ? { quadrant: args.quadrant } : {}),
          ...(args.deletedAt !== undefined ? { deletedAt: args.deletedAt } : {}),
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
      const occId = buildTaskOccurrenceRecordId(taskId, date);
      const existing = (snapshot.taskOccurrences ?? []).find((o) => o.id === occId);

      return {
        ok: true,
        plan: {
          versionRefs: existing ? [{ collection: 'taskOccurrences', entityId: occId }] : [],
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
                : { deletedAt: undefined }),
              updatedAt: writeNowIso,
            };
            if (args.effectiveDate === null) delete nextRecord.effectiveDate;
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
