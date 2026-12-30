import dayjs from 'dayjs';
import { materializeFocusLogs } from '../../../../src/commands/focus';
import type { FocusLog } from '../../../../src/types';
import {
  buildFocusLogDraftFromForm,
  findFocusLogConflicts,
  isFocusLogDraftInFuture,
} from '../../../../src/utils/focusLogForm';
import { normalizeDayStartHour } from '../../../../src/utils/logicalDate';
import {
  applyFocusDraftAndCollectUndo,
  blockedOutcome,
  buildObjectSchema,
  computeClockDurationMinutes,
  isFiniteNumber,
  isNonEmptyString,
  isPlausibleCrossMidnightRange,
  isValidClockTime,
  isValidIsoDate,
  normalizeClockTime,
  resolveDefaultDate,
  toMinutesOfDay,
} from '../sharedToolUtils';
import type { AgentRegisteredTool } from '../toolContract';
import type { DbWriteToolFactory } from '../toolMiddleware';
import { serializeTypedUndoToken } from '../undoTypes';

export const createFocusWriteTools = (
  factory: DbWriteToolFactory,
): AgentRegisteredTool[] => {
  const { buildWriteTool } = factory;

  const focusLogCreateTool = buildWriteTool({
    name: 'focusLog.create',
    description: '补记专注日志',
    label: '补记专注',
    defaultRiskTier: 'tier_a',
    parameters: buildObjectSchema(['startTime', 'endTime'], {
      date: { type: 'string' },
      startTime: { type: 'string' },
      endTime: { type: 'string' },
      duration: { type: 'number' },
      tag: { type: 'string' },
      content: { type: ['string', 'null'] },
      taskId: { type: ['string', 'null'] },
      habitId: { type: ['string', 'null'] },
      isConcurrent: { type: 'boolean' },
      allowCrossMidnight: { type: 'boolean' },
      scope: { type: 'string', enum: ['session', 'slice'] },
    }),
    validateArgs: (args) => {
      const startTime = normalizeClockTime(args.startTime);
      const endTime = normalizeClockTime(args.endTime, { allow24: true });
      if (!startTime || !endTime) {
        return { ok: false, error: 'focusLog.create 必须提供有效的 startTime 与 endTime (HH:MM)' };
      }
      if (startTime === endTime) {
        return { ok: false, error: 'focusLog.create 的 startTime 与 endTime 不能相同' };
      }
      if (args.date !== undefined && !isValidIsoDate(args.date)) {
        return { ok: false, error: 'focusLog.create date 必须为 YYYY-MM-DD' };
      }
      const allowCrossMidnight = args.allowCrossMidnight === true
        || isPlausibleCrossMidnightRange(startTime, endTime);
      if (toMinutesOfDay(endTime) < toMinutesOfDay(startTime) && !allowCrossMidnight) {
        return { ok: false, error: '结束时间早于开始时间，疑似起止倒挂；如确系跨午夜请显式传入 allowCrossMidnight: true' };
      }
      const computedDuration = computeClockDurationMinutes(startTime, endTime);
      const duration = args.duration !== undefined ? args.duration : computedDuration;
      if (
        typeof duration !== 'number'
        || !Number.isInteger(duration)
        || duration < 1
        || duration > 1439
      ) {
        return { ok: false, error: 'focusLog.create 时长须为 1 到 1439 之间的整数分钟' };
      }
      if (duration > computedDuration) {
        return { ok: false, error: 'focusLog.create 时长不能超过起止时间跨度' };
      }
      if (args.taskId !== undefined && args.taskId !== null && !isNonEmptyString(args.taskId)) {
        return { ok: false, error: 'focusLog.create taskId 不能为空字符串' };
      }
      if (args.habitId !== undefined && args.habitId !== null && !isNonEmptyString(args.habitId)) {
        return { ok: false, error: 'focusLog.create habitId 不能为空字符串' };
      }
      if (args.tag !== undefined && typeof args.tag !== 'string') {
        return { ok: false, error: 'focusLog.create tag 必须为字符串' };
      }
      if (args.content !== undefined && args.content !== null && typeof args.content !== 'string') {
        return { ok: false, error: 'focusLog.create content 必须为字符串或 null' };
      }

      return {
        ok: true,
        normalized: {
          ...(typeof args.date === 'string' ? { date: args.date.trim() } : {}),
          startTime,
          endTime,
          duration: Math.round(duration),
          tag: isNonEmptyString(args.tag) ? args.tag.trim() : '专注记录',
          ...(isNonEmptyString(args.content) ? { content: args.content.trim() } : {}),
          ...(isNonEmptyString(args.taskId) ? { taskId: args.taskId.trim() } : {}),
          ...(isNonEmptyString(args.habitId) ? { habitId: args.habitId.trim() } : {}),
          ...(typeof args.isConcurrent === 'boolean' ? { isConcurrent: args.isConcurrent } : {}),
          ...(allowCrossMidnight ? { allowCrossMidnight: true } : {}),
        },
      };
    },
    prepare: (args, snapshot, ctx, nowIso) => {
      if (typeof args.taskId === 'string') {
        const taskExists = (snapshot.tasks ?? []).some((t) => t.id === args.taskId && !t.deletedAt);
        if (!taskExists) {
          return { ok: false, outcome: blockedOutcome('not_found', `未找到要关联的任务：${args.taskId}`, true) };
        }
      }
      if (typeof args.habitId === 'string') {
        const habitExists = (snapshot.habits ?? []).some((h) => h.id === args.habitId && !h.deletedAt && !h.archived);
        if (!habitExists) {
          return { ok: false, outcome: blockedOutcome('not_found', `未找到要关联的习惯：${args.habitId}`, true) };
        }
      }
      const dayStartHour = normalizeDayStartHour(snapshot.settings?.schedule?.dayStartHour);
      const date = (args.date as string | undefined)
        ?? resolveDefaultDate(ctx, nowIso, dayStartHour);
      const startTime = args.startTime as string;
      const endTime = args.endTime as string;
      const duration = args.duration as number;
      const tag = args.tag as string;
      const allowCrossMidnight = args.allowCrossMidnight === true;

      let draftLog: Omit<FocusLog, 'id'>;
      try {
        draftLog = buildFocusLogDraftFromForm(
          {
            date,
            startTime,
            endTime,
            duration,
            tag,
            content: args.content as string | undefined,
            taskId: args.taskId as string | undefined,
            habitId: args.habitId as string | undefined,
            isConcurrent: args.isConcurrent as boolean | undefined,
            allowCrossMidnight,
          },
          { dayStartHour, dateKind: 'logical' },
        );
      } catch (error) {
        return {
          ok: false,
          outcome: blockedOutcome(
            'invalid_args',
            error instanceof Error ? error.message : '专注时间范围无效',
            true,
          ),
        };
      }

      if (isFocusLogDraftInFuture(draftLog, dayjs(nowIso), { dayStartHour, dateKind: 'logical' })) {
        return {
          ok: false,
          outcome: blockedOutcome('invalid_args', '不能补录未来的专注记录', true),
        };
      }

      if (!draftLog.isConcurrent) {
        const conflicts = findFocusLogConflicts(draftLog, snapshot.focusLogs ?? [], {
          dayStartHour,
          draftDateKind: 'logical',
        });
        if (conflicts.length > 0) {
          return {
            ok: false,
            outcome: blockedOutcome(
              'conflict',
              `与已有专注记录时间冲突：${conflicts[0].tag} (${conflicts[0].startTime}-${conflicts[0].endTime})`,
              true,
            ),
          };
        }
      }

      const createVersionRefs = [
        ...(typeof args.taskId === 'string'
          ? [{ collection: 'tasks' as const, entityId: args.taskId }]
          : []),
        ...(typeof args.habitId === 'string'
          ? [{ collection: 'habits' as const, entityId: args.habitId }]
          : []),
      ];

      return {
        ok: true,
        plan: {
          versionRefs: createVersionRefs,
          targetCount: 1,
          label: '补记专注',
          summary: `补记 ${date} ${startTime}-${endTime}（${duration} 分钟，${tag}）`,
          mutate: (draft, writeNowIso, makeId) => {
            const sessionId = makeId();
            const createdLogs = materializeFocusLogs(
              {
                ...draftLog,
                sessionId,
              },
              writeNowIso,
              makeId,
              {
                dayStartHour,
                dateKind: 'logical',
              },
            );

            const previousLogs = draft.focusLogs ?? [];
            const nextLogs = [...previousLogs, ...createdLogs];
            const applied = applyFocusDraftAndCollectUndo(draft, nextLogs, previousLogs, writeNowIso);
            const primaryLog = createdLogs[0];

            return {
              changedKeys: applied.changedKeys,
              data: {
                focusLog: primaryLog,
                focusLogs: createdLogs,
                slicesCount: createdLogs.length,
              },
              summary: `已补记 ${date} ${startTime}-${endTime} 的专注（${duration} 分钟）`,
              undoToken: serializeTypedUndoToken({
                kind: 'create-rollback',
                domain: 'focusLogs',
                entityId: primaryLog.id,
                createdIds: createdLogs.map((l) => l.id),
                ...(applied.previousTasks.length > 0 ? { previousTasks: applied.previousTasks } : {}),
                ...(applied.previousProgressRecords.length > 0 ? { previousProgressRecords: applied.previousProgressRecords } : {}),
                ...(applied.createdProgressIds.length > 0 ? { createdProgressIds: applied.createdProgressIds } : {}),
                ...(applied.previousHabitRecords.length > 0 ? { previousHabitRecords: applied.previousHabitRecords } : {}),
                ...(applied.createdHabitIds.length > 0 ? { createdHabitIds: applied.createdHabitIds } : {}),
              }),
              mutatedCollections: applied.mutatedCollections,
            };
          },
        },
      };
    },
  });

  const focusLogReplaceTool = buildWriteTool({
    name: 'focusLog.replace',
    description: '修改专注记录并重算统计与任务耗时',
    label: '修改专注记录',
    defaultRiskTier: 'tier_b',
    acceptedArgAliases: ['id'],
    parameters: buildObjectSchema(['recordId', 'startTime', 'endTime'], {
      recordId: { type: 'string' },
      date: { type: 'string' },
      startTime: { type: 'string' },
      endTime: { type: 'string' },
      duration: { type: 'number' },
      tag: { type: 'string' },
      content: { type: ['string', 'null'] },
      taskId: { type: ['string', 'null'] },
      habitId: { type: ['string', 'null'] },
      isConcurrent: { type: 'boolean' },
      allowCrossMidnight: { type: 'boolean' },
      scope: { type: 'string', enum: ['session', 'slice'] },
    }),
    validateArgs: (args) => {
      const rawRecordId = args.recordId ?? args.id;
      if (!isNonEmptyString(rawRecordId)) {
        return { ok: false, error: 'focusLog.replace 缺少有效 recordId' };
      }
      if (args.date !== undefined && !isValidIsoDate(args.date)) {
        return { ok: false, error: 'date 必须为 YYYY-MM-DD' };
      }
      const startTime = normalizeClockTime(args.startTime);
      const endTime = normalizeClockTime(args.endTime, { allow24: true });
      if (!startTime || !endTime) {
        return { ok: false, error: 'startTime 与 endTime 必须为 HH:mm' };
      }
      if (startTime === endTime) {
        return { ok: false, error: 'startTime 与 endTime 不能相同' };
      }
      const allowCrossMidnight = args.allowCrossMidnight === true
        || isPlausibleCrossMidnightRange(startTime, endTime);
      if (toMinutesOfDay(endTime) < toMinutesOfDay(startTime) && !allowCrossMidnight) {
        return { ok: false, error: '结束时间早于开始时间，疑似起止倒挂；如确系跨午夜请显式传入 allowCrossMidnight: true' };
      }
      const spanMinutes = computeClockDurationMinutes(startTime, endTime);
      if (
        args.duration !== undefined
        && (
          typeof args.duration !== 'number'
          || !Number.isInteger(args.duration)
          || args.duration < 1
          || args.duration > 1439
        )
      ) {
        return { ok: false, error: 'duration 须为 1 到 1439 之间的整数分钟' };
      }
      if (typeof args.duration === 'number' && args.duration > spanMinutes) {
        return { ok: false, error: 'duration 不能超过起止时间跨度' };
      }
      if (args.scope !== undefined && args.scope !== 'session' && args.scope !== 'slice') {
        return { ok: false, error: 'scope 必须为 session 或 slice' };
      }
      return {
        ok: true,
        normalized: {
          recordId: rawRecordId.trim(),
          startTime,
          endTime,
          ...(typeof args.date === 'string' ? { date: args.date.trim() } : {}),
          ...(typeof args.duration === 'number' ? { duration: args.duration } : {}),
          ...(typeof args.tag === 'string' ? { tag: args.tag } : {}),
          ...(args.content !== undefined
            ? { content: args.content === null || (typeof args.content === 'string' && args.content.trim() === '') ? null : (args.content as string) }
            : {}),
          ...(args.taskId !== undefined
            ? { taskId: args.taskId === null || (typeof args.taskId === 'string' && args.taskId.trim() === '') ? null : (args.taskId as string) }
            : {}),
          ...(args.habitId !== undefined
            ? { habitId: args.habitId === null || (typeof args.habitId === 'string' && args.habitId.trim() === '') ? null : (args.habitId as string) }
            : {}),
          ...(typeof args.isConcurrent === 'boolean' ? { isConcurrent: args.isConcurrent } : {}),
          ...(allowCrossMidnight ? { allowCrossMidnight: true } : {}),
          ...(args.scope === 'session' || args.scope === 'slice' ? { scope: args.scope } : {}),
        },
      };
    },
    prepare: (args, snapshot, _ctx, nowIso) => {
      const recordId = args.recordId as string;
      const target = (snapshot.focusLogs ?? []).find((l) => l.id === recordId && !l.deletedAt);
      if (!target) {
        return {
          ok: false,
          outcome: blockedOutcome('not_found', `未找到可修改的专注记录：${recordId}`, true),
        };
      }
      if (typeof args.taskId === 'string') {
        const taskExists = (snapshot.tasks ?? []).some((t) => t.id === args.taskId && !t.deletedAt);
        if (!taskExists) {
          return { ok: false, outcome: blockedOutcome('not_found', `未找到要关联的任务：${args.taskId}`, true) };
        }
      }
      if (typeof args.habitId === 'string') {
        const habitExists = (snapshot.habits ?? []).some((h) => h.id === args.habitId && !h.deletedAt && !h.archived);
        if (!habitExists) {
          return { ok: false, outcome: blockedOutcome('not_found', `未找到要关联的习惯：${args.habitId}`, true) };
        }
      }
      const dayStartHour = normalizeDayStartHour(snapshot.settings?.schedule?.dayStartHour);
      const startTime = args.startTime as string;
      const endTime = args.endTime as string;
      const duration = typeof args.duration === 'number'
        ? Math.round(args.duration)
        : computeClockDurationMinutes(startTime, endTime);
      const nextDate = (args.date as string | undefined) ?? target.date;
      const allowCrossMidnight = args.allowCrossMidnight === true;

      let draftLog: Omit<FocusLog, 'id'>;
      try {
        draftLog = buildFocusLogDraftFromForm(
          {
            date: nextDate,
            startTime,
            endTime,
            duration,
            tag: isNonEmptyString(args.tag) ? args.tag.trim() : target.tag,
            content: args.content === null
              ? undefined
              : isNonEmptyString(args.content)
                ? args.content.trim()
                : target.content,
            taskId: args.taskId === null
              ? undefined
              : isNonEmptyString(args.taskId)
                ? args.taskId.trim()
                : target.taskId,
            habitId: args.habitId === null
              ? undefined
              : isNonEmptyString(args.habitId)
                ? args.habitId.trim()
                : target.habitId,
            isConcurrent: typeof args.isConcurrent === 'boolean' ? args.isConcurrent : target.isConcurrent,
            allowCrossMidnight,
          },
          { dayStartHour, dateKind: 'logical' },
        );
      } catch (error) {
        return {
          ok: false,
          outcome: blockedOutcome(
            'invalid_args',
            error instanceof Error ? error.message : '专注时间范围无效',
            true,
          ),
        };
      }

      if (isFocusLogDraftInFuture(draftLog, dayjs(nowIso), { dayStartHour, dateKind: 'logical' })) {
        return {
          ok: false,
          outcome: blockedOutcome('invalid_args', '不能将专注记录修改为未来时间', true),
        };
      }
      const sessionGroup = target.sessionId
        ? (snapshot.focusLogs ?? []).filter((l) => !l.deletedAt && l.sessionId === target.sessionId)
        : [target];
      // 若跨换日边界会话被拆成多日切片：
      // - 显式 scope='slice'、或保持当前切片同时间窗仅改标签/关联、或贴齐换日边界只调整该切片时，仅替换该切片，绝不误删兄弟切片；
      // - 否则（如把整段跨边界会话改到白天其他时段，或显式 scope='session'），替换整组会话并清掉孤儿切片。
      const boundaryTime = `${String(dayStartHour).padStart(2, '0')}:00`;
      const isActuallyCrossMidnight = toMinutesOfDay(endTime) < toMinutesOfDay(startTime);
      const isPureSameWindowEdit =
        nextDate === target.date && startTime === target.startTime && endTime === target.endTime;
      const isPreMidnightSliceBoundaryEdit =
        nextDate === target.date && target.endTime === boundaryTime && endTime === boundaryTime;
      const isPostMidnightSliceBoundaryEdit =
        nextDate === target.date && target.startTime === boundaryTime && startTime === boundaryTime && !isActuallyCrossMidnight;
      const isSingleSliceOnlyEdit =
        sessionGroup.length > 1 && (
          args.scope === 'slice'
          || (args.scope !== 'session' && (
            isPureSameWindowEdit
            || isPreMidnightSliceBoundaryEdit
            || isPostMidnightSliceBoundaryEdit
          ))
        );
      const relatedActive = isSingleSliceOnlyEdit ? [target] : sessionGroup;

      if (!draftLog.isConcurrent) {
        const conflicts = findFocusLogConflicts(draftLog, snapshot.focusLogs ?? [], {
          excludeIds: relatedActive.map((l) => l.id),
          dayStartHour,
          draftDateKind: 'logical',
        });
        if (conflicts.length > 0) {
          return {
            ok: false,
            outcome: blockedOutcome(
              'conflict',
              `与已有专注记录时间冲突：${conflicts[0].tag} (${conflicts[0].startTime}-${conflicts[0].endTime})`,
              true,
            ),
          };
        }
      }

      const replaceVersionRefs = [
        ...relatedActive.map((l) => ({ collection: 'focusLogs' as const, entityId: l.id })),
        ...(typeof args.taskId === 'string'
          ? [{ collection: 'tasks' as const, entityId: args.taskId }]
          : []),
        ...(typeof args.habitId === 'string'
          ? [{ collection: 'habits' as const, entityId: args.habitId }]
          : []),
      ];

      return {
        ok: true,
        plan: {
          versionRefs: replaceVersionRefs,
          targetCount: relatedActive.length,
          overwritesExisting: true,
          label: '修改专注记录',
          summary: `更新 ${args.date ?? target.date} ${args.startTime}-${args.endTime} 专注记录`,
          mutate: (draft, writeNowIso, makeId) => {
            const list = draft.focusLogs ?? [];
            const activeGroup = isSingleSliceOnlyEdit
              ? list.filter((l) => !l.deletedAt && l.id === target.id)
              : target.sessionId
                ? list.filter((l) => !l.deletedAt && l.sessionId === target.sessionId)
                : list.filter((l) => !l.deletedAt && l.id === target.id);
            const prevPrimary = activeGroup.find((l) => l.id === target.id) ?? activeGroup[0];
            if (!prevPrimary) {
              return {
                changedKeys: [],
                data: { missing: true, recordId: target.id },
                summary: `专注记录已不存在：${target.id}`,
                mutatedCollections: [],
              };
            }
            const previousLogs = activeGroup.map((l) => structuredClone(l));
            const resolvedSessionId = prevPrimary.sessionId ?? makeId();
            const rawReplacements = materializeFocusLogs(
              {
                ...draftLog,
                sessionId: resolvedSessionId,
              },
              writeNowIso,
              makeId,
              {
                preserveFirstId: prevPrimary.id,
                preserveCreatedAt: prevPrimary.createdAt,
                dayStartHour,
                dateKind: 'logical',
              },
            );
            const hasActiveSiblings = isSingleSliceOnlyEdit && sessionGroup.length > 1;
            const replacements =
              hasActiveSiblings && rawReplacements.length > 1
                ? (() => {
                    const detachedSessionId = makeId();
                    return rawReplacements.map((slice) => ({
                      ...slice,
                      sessionId: detachedSessionId,
                    }));
                  })()
                : rawReplacements;

            const replacementById = new Map<string, FocusLog>(replacements.map((item) => [item.id, item]));
            const extraSlicesByDate = new Map<string, FocusLog[]>();
            for (const item of replacements) {
              if (item.id === prevPrimary.id) continue;
              const queue = extraSlicesByDate.get(item.date) ?? [];
              queue.push(item);
              extraSlicesByDate.set(item.date, queue);
            }
            const activeGroupIds = new Set(activeGroup.map((l) => l.id));
            const updatedGroupLogs: FocusLog[] = [];

            const mappedLogs = list.map((item) => {
              if (!activeGroupIds.has(item.id)) {
                return item;
              }
              if (item.id === prevPrimary.id) {
                const replacement = replacementById.get(item.id);
                if (replacement) {
                  replacementById.delete(item.id);
                  updatedGroupLogs.push(replacement);
                  return replacement;
                }
              }
              const queue = extraSlicesByDate.get(item.date);
              const matched = queue?.shift();
              if (matched) {
                replacementById.delete(matched.id);
                const reused: FocusLog = {
                  ...matched,
                  id: item.id,
                  createdAt: item.createdAt || matched.createdAt,
                };
                updatedGroupLogs.push(reused);
                return reused;
              }
              return {
                ...item,
                updatedAt: writeNowIso,
                deletedAt: writeNowIso,
              };
            });

            const newlyAddedSlices = [...replacementById.values()];
            for (const extra of newlyAddedSlices) {
              updatedGroupLogs.push(extra);
            }
            const nextLogs = [...mappedLogs, ...newlyAddedSlices];
            const applied = applyFocusDraftAndCollectUndo(draft, nextLogs, list, writeNowIso);
            const nextPrimary = updatedGroupLogs[0] ?? replacements[0];

            return {
              changedKeys: applied.changedKeys,
              data: { log: nextPrimary, logs: updatedGroupLogs, slicesCount: updatedGroupLogs.length },
              summary: `已更新专注记录（${nextDate} ${startTime}-${endTime}）`,
              undoToken: serializeTypedUndoToken({
                kind: 'snapshot-restore',
                domain: 'focusLogs',
                previousSnapshot: prevPrimary,
                previousLogs,
                ...(newlyAddedSlices.length > 0 ? { createdIds: newlyAddedSlices.map((l) => l.id) } : {}),
                ...(applied.previousTasks.length > 0 ? { previousTasks: applied.previousTasks } : {}),
                ...(applied.previousProgressRecords.length > 0 ? { previousProgressRecords: applied.previousProgressRecords } : {}),
                ...(applied.createdProgressIds.length > 0 ? { createdProgressIds: applied.createdProgressIds } : {}),
                ...(applied.previousHabitRecords.length > 0 ? { previousHabitRecords: applied.previousHabitRecords } : {}),
                ...(applied.createdHabitIds.length > 0 ? { createdHabitIds: applied.createdHabitIds } : {}),
              }),
              mutatedCollections: applied.mutatedCollections,
            };
          },
        },
      };
    },
  });

  const focusLogDeleteTool = buildWriteTool({
    name: 'focusLog.delete',
    description: '软删除专注记录',
    label: '删除专注记录',
    defaultRiskTier: 'tier_b',
    acceptedArgAliases: ['id'],
    parameters: buildObjectSchema([], {
      recordId: { type: 'string' },
      date: { type: 'string' },
      scope: { type: 'string', enum: ['session', 'single'] },
    }),
    validateArgs: (args) => {
      const rawId = args.recordId ?? args.id;
      const hasId = isNonEmptyString(rawId);
      const hasDate = args.date !== undefined;
      if (!hasId && !hasDate) {
        return { ok: false, error: 'focusLog.delete 必须提供 recordId 或 date' };
      }
      if (hasDate && !isValidIsoDate(args.date)) {
        return { ok: false, error: 'focusLog.delete date 必须为 YYYY-MM-DD' };
      }
      if (args.scope !== undefined && args.scope !== 'session' && args.scope !== 'single') {
        return { ok: false, error: 'focusLog.delete scope 仅支持 session 或 single' };
      }
      return {
        ok: true,
        normalized: {
          ...(hasId ? { recordId: (rawId as string).trim() } : {}),
          ...(hasDate ? { date: (args.date as string).trim() } : {}),
          ...(args.scope !== undefined ? { scope: args.scope } : {}),
        },
      };
    },
    prepare: (args, snapshot) => {
      const logs = (snapshot.focusLogs ?? []).filter((l) => !l.deletedAt);
      let target: FocusLog | undefined;
      if (args.recordId) {
        target = logs.find((l) => l.id === args.recordId);
      } else {
        const sameDate = logs.filter((l) => l.date === args.date);
        if (sameDate.length > 1) {
          return {
            ok: false,
            outcome: blockedOutcome(
              'invalid_args',
              `${args.date as string} 存在多条专注记录，请提供 recordId`,
              true,
            ),
          };
        }
        target = sameDate[0];
      }

      if (!target) {
        return {
          ok: false,
          outcome: blockedOutcome('not_found', '未找到可删除的专注记录', true),
        };
      }

      const deleteScope = (args.scope as 'session' | 'single' | undefined) ?? 'session';
      const targetSessionId = target.sessionId;
      const related = deleteScope === 'single' || !targetSessionId
        ? [target]
        : logs.filter((l) => l.sessionId === targetSessionId);

      return {
        ok: true,
        plan: {
          versionRefs: related.map((l) => ({ collection: 'focusLogs', entityId: l.id })),
          targetCount: related.length,
          label: '删除专注记录',
          summary: `删除 ${target.date} ${target.startTime}-${target.endTime} 的专注记录`,
          mutate: (draft, nowIso) => {
            const idsToDelete = new Set(related.map((l) => l.id));
            const previousLogs = draft.focusLogs ?? [];
            const deletedLogs: FocusLog[] = [];
            const nextLogs = previousLogs.map((log) => {
              if (!idsToDelete.has(log.id) || log.deletedAt) {
                return log;
              }
              const nextLog: FocusLog = {
                ...log,
                updatedAt: nowIso,
                deletedAt: nowIso,
              };
              deletedLogs.push(nextLog);
              return nextLog;
            });
            const applied = applyFocusDraftAndCollectUndo(draft, nextLogs, previousLogs, nowIso);

            return {
              changedKeys: applied.changedKeys,
              data: { deletedLogs, deletedIds: [...idsToDelete] },
              summary: `已删除 ${target.date} ${target.startTime}-${target.endTime} 的专注记录`,
              undoToken: serializeTypedUndoToken({
                kind: 'restore-soft-delete',
                domain: 'focusLogs',
                previousLogs: related,
                ...(applied.previousTasks.length > 0 ? { previousTasks: applied.previousTasks } : {}),
                ...(applied.previousProgressRecords.length > 0 ? { previousProgressRecords: applied.previousProgressRecords } : {}),
                ...(applied.createdProgressIds.length > 0 ? { createdProgressIds: applied.createdProgressIds } : {}),
                ...(applied.previousHabitRecords.length > 0 ? { previousHabitRecords: applied.previousHabitRecords } : {}),
                ...(applied.createdHabitIds.length > 0 ? { createdHabitIds: applied.createdHabitIds } : {}),
              }),
              mutatedCollections: applied.mutatedCollections,
            };
          },
        },
      };
    },
  });

  const focusLogRestoreTool = buildWriteTool({
    name: 'focusLog.restore',
    description: '恢复已软删除的专注记录并重算统计',
    label: '恢复专注记录',
    defaultRiskTier: 'tier_a',
    acceptedArgAliases: ['id'],
    parameters: buildObjectSchema(['recordId'], {
      recordId: { type: 'string' },
    }),
    validateArgs: (args) => {
      const rawId = args.recordId ?? args.id;
      if (!isNonEmptyString(rawId)) {
        return { ok: false, error: 'focusLog.restore 缺少有效 recordId' };
      }
      return { ok: true, normalized: { recordId: rawId.trim() } };
    },
    prepare: (args, snapshot) => {
      const recordId = args.recordId as string;
      const target = (snapshot.focusLogs ?? []).find((l) => l.id === recordId && Boolean(l.deletedAt));
      if (!target) {
        return {
          ok: false,
          outcome: blockedOutcome('not_found', `未找到可恢复的专注记录：${recordId}`, true),
        };
      }
      const related = target.sessionId
        ? (snapshot.focusLogs ?? []).filter((l) => l.sessionId === target.sessionId && Boolean(l.deletedAt))
        : [target];

      const dayStartHour = normalizeDayStartHour(snapshot.settings?.schedule?.dayStartHour);
      const activeLogs = (snapshot.focusLogs ?? []).filter((l) => !l.deletedAt);
      for (const item of related) {
        if (item.isConcurrent) continue;
        const conflicts = findFocusLogConflicts(item, activeLogs, {
          dayStartHour,
          draftDateKind: 'logical',
        });
        if (conflicts.length > 0) {
          return {
            ok: false,
            outcome: blockedOutcome(
              'conflict',
              `无法恢复该专注记录：与现有专注「${conflicts[0]!.tag}」(${conflicts[0]!.startTime}-${conflicts[0]!.endTime}) 时间重叠`,
              true,
            ),
          };
        }
      }

      return {
        ok: true,
        plan: {
          versionRefs: related.map((l) => ({ collection: 'focusLogs', entityId: l.id })),
          targetCount: related.length,
          label: '恢复专注记录',
          summary: `恢复 ${target.date} ${target.startTime}-${target.endTime} 专注记录`,
          mutate: (draft, writeNowIso) => {
            const ids = new Set(related.map((l) => l.id));
            const previousLogs = draft.focusLogs ?? [];
            const prevLogs: FocusLog[] = [];
            const restoredLogs: FocusLog[] = [];
            const nextLogs = previousLogs.map((log) => {
              if (!ids.has(log.id)) return log;
              prevLogs.push(structuredClone(log));
              const next: FocusLog = { ...log, deletedAt: null, updatedAt: writeNowIso };
              restoredLogs.push(next);
              return next;
            });
            const applied = applyFocusDraftAndCollectUndo(draft, nextLogs, previousLogs, writeNowIso);
            return {
              changedKeys: applied.changedKeys,
              data: { restoredLogs },
              summary: `已恢复 ${restoredLogs.length} 条专注记录`,
              undoToken: serializeTypedUndoToken({
                kind: 'snapshot-restore',
                domain: 'focusLogs',
                previousLogs: prevLogs,
                ...(applied.previousTasks.length > 0 ? { previousTasks: applied.previousTasks } : {}),
                ...(applied.previousProgressRecords.length > 0 ? { previousProgressRecords: applied.previousProgressRecords } : {}),
                ...(applied.createdProgressIds.length > 0 ? { createdProgressIds: applied.createdProgressIds } : {}),
                ...(applied.previousHabitRecords.length > 0 ? { previousHabitRecords: applied.previousHabitRecords } : {}),
                ...(applied.createdHabitIds.length > 0 ? { createdHabitIds: applied.createdHabitIds } : {}),
              }),
              mutatedCollections: applied.mutatedCollections,
            };
          },
        },
      };
    },
  });

  return [
    focusLogCreateTool,
    focusLogReplaceTool,
    focusLogDeleteTool,
    focusLogRestoreTool,
  ];
};
