import { sumTaskProgress } from '../../../../src/services/progressRecords';
import {
  applyManualProjectStatus,
  getProjectStatus,
  isProjectTask,
  resolveProjectStartDate,
  syncProjectTask,
} from '../../../../src/services/projectRules';
import type { DBData, ProgressRecord, Task } from '../../../../src/types';
import { clampDaysCount } from '../../../../src/utils/dayCountProgress';
import { formatLogicalDate, normalizeDayStartHour } from '../../../../src/utils/logicalDate';
import {
  fromMinutes,
  isSafeProgressValue,
  MAX_SAFE_PROGRESS_VALUE,
  toMinutes,
} from '../../../../src/utils/progressTime';
import { containsSensitiveCredential } from '../../memory/memoryGuards';
import { resolveLogicalTodayDate } from '../readTools';
import {
  blockedOutcome,
  buildObjectSchema,
  isNonEmptyString,
  isValidIsoDate,
  resolveDefaultDate,
} from '../sharedToolUtils';
import type { AgentRegisteredTool } from '../toolContract';
import type { DbWriteToolFactory } from '../toolMiddleware';
import { serializeTypedUndoToken } from '../undoTypes';

export const createProgressWriteTools = (
  factory: DbWriteToolFactory,
): AgentRegisteredTool[] => {
  const { buildWriteTool } = factory;

  const progressLogTool = buildWriteTool({
    name: 'progress.log',
    description: '记录任务或项目进度（支持按任务编号或唯一标题定位）',
    label: '记录进度',
    defaultRiskTier: 'tier_a',
    parameters: buildObjectSchema(['value'], {
      taskId: { type: 'string' },
      taskTitle: { type: 'string' },
      value: { type: 'number' },
      mode: { type: 'string', enum: ['delta', 'absolute'] },
      date: { type: 'string' },
      note: { type: 'string' },
    }),
    validateArgs: (args) => {
      if (!isNonEmptyString(args.taskId) && !isNonEmptyString(args.taskTitle)) {
        return { ok: false, error: 'progress.log 缺少有效 taskId 或 taskTitle' };
      }
      if (typeof args.value !== 'number' || !Number.isFinite(args.value)) {
        return { ok: false, error: 'progress.log value 必须为有限数字' };
      }
      const mode = args.mode === undefined ? 'delta' : args.mode;
      if (mode !== 'delta' && mode !== 'absolute') {
        return { ok: false, error: 'progress.log mode 仅支持 delta 或 absolute' };
      }
      if (mode === 'absolute' && args.value < 0) {
        return { ok: false, error: 'progress.log absolute 模式下 value 不能为负数' };
      }
      if (mode === 'delta' && args.value === 0) {
        return { ok: false, error: 'progress.log delta 模式下 value 不能为 0' };
      }
      if (args.date !== undefined && !isValidIsoDate(args.date)) {
        return { ok: false, error: 'progress.log date 必须为 YYYY-MM-DD' };
      }
      if (args.note !== undefined && typeof args.note !== 'string') {
        return { ok: false, error: 'progress.log note 必须为字符串' };
      }

      return {
        ok: true,
        normalized: {
          ...(isNonEmptyString(args.taskId) ? { taskId: args.taskId.trim() } : {}),
          ...(isNonEmptyString(args.taskTitle) ? { taskTitle: args.taskTitle.trim() } : {}),
          value: args.value,
          mode,
          ...(typeof args.date === 'string' ? { date: args.date.trim() } : {}),
          ...(isNonEmptyString(args.note) ? { note: args.note.trim() } : {}),
        },
      };
    },
    prepare: (args, snapshot, ctx, nowIso) => {
      const activeTasks = (snapshot.tasks ?? []).filter((t) => !t.deletedAt);
      const rawTaskId = args.taskId as string | undefined;
      let task = rawTaskId ? activeTasks.find((t) => t.id === rawTaskId) : undefined;

      if (!task && rawTaskId) {
        const linkedProgress = (snapshot.progressRecords ?? []).find(
          (r) => !r.deletedAt && r.id === rawTaskId,
        );
        if (linkedProgress?.taskId) {
          task = activeTasks.find((t) => t.id === linkedProgress.taskId);
        }
      }

      if (!task) {
        const lookupTitle = (args.taskTitle as string | undefined) ?? rawTaskId;
        if (!lookupTitle) {
          return {
            ok: false,
            outcome: blockedOutcome('invalid_args', 'progress.log 缺少有效 taskId 或 taskTitle', true),
          };
        }
        const progressTasks = activeTasks.filter((t) => Boolean(t.progressConfig));
        const lowerLookup = lookupTitle.toLowerCase();
        const exactMatches = progressTasks.filter(
          (t) => t.title.trim().toLowerCase() === lowerLookup,
        );
        if (exactMatches.length === 1) {
          task = exactMatches[0];
        } else if (exactMatches.length > 1) {
          return {
            ok: false,
            outcome: blockedOutcome(
              'invalid_args',
              `命中多个同名进度任务（${exactMatches.map((t) => t.title).join('、')}），请先调用 records.query({ collection: "tasks" }) 获取准确 taskId。`,
              true,
            ),
          };
        } else {
          const fuzzyMatches = progressTasks.filter((t) =>
            t.title.toLowerCase().includes(lowerLookup),
          );
          if (fuzzyMatches.length === 1) {
            task = fuzzyMatches[0];
          } else if (fuzzyMatches.length > 1) {
            return {
              ok: false,
              outcome: blockedOutcome(
                'invalid_args',
                `命中多个相似进度任务（${fuzzyMatches.map((t) => t.title).join('、')}），请先调用 records.query({ collection: "tasks" }) 获取准确 taskId。`,
                true,
              ),
            };
          } else {
            return {
              ok: false,
              outcome: blockedOutcome(
                'not_found',
                `未找到可记录进度的任务：${lookupTitle}（请先确认任务是否存在且开启了进度跟踪）。`,
                true,
              ),
            };
          }
        }
      }

      if (typeof args.note === 'string' && containsSensitiveCredential(args.note).matched) {
        return {
          ok: false,
          outcome: blockedOutcome(
            'permission_denied',
            '检测到疑似明文密码、密钥或敏感凭证，出于安全红线禁止写入项目进度备注。',
            false,
          ),
        };
      }

      if (!task.progressConfig) {
        return {
          ok: false,
          outcome: blockedOutcome('invalid_args', `任务「${task.title}」未配置进度跟踪`, true),
        };
      }

      const resolvedTaskId = task.id;
      const dayStartHour = normalizeDayStartHour(snapshot.settings?.schedule?.dayStartHour);
      const logicalToday = resolveLogicalTodayDate(ctx.nowIso, nowIso, dayStartHour);
      const date = (args.date as string | undefined) ?? logicalToday;
      const mode = args.mode as 'delta' | 'absolute';
      const value = args.value as number;

      if (date > logicalToday) {
        return {
          ok: false,
          outcome: blockedOutcome('invalid_args', `不能记录未来日期（${date}）的进度，当前逻辑日期为 ${logicalToday}`, true),
        };
      }
      const configSnap = task.progressConfig;
      const isTimeSnap = configSnap.type === 'time';
      const isDaySnap = configSnap.unit === '天';
      if ((isDaySnap || !isTimeSnap) && !Number.isInteger(value)) {
        return {
          ok: false,
          outcome: blockedOutcome('invalid_args', '计次或按天进度任务的 value 必须为整数', true),
        };
      }
      const inputBaseSnap = isDaySnap
        ? value
        : isTimeSnap
          ? toMinutes(value, configSnap.unit)
          : value;
      if (!isSafeProgressValue(inputBaseSnap)) {
        return {
          ok: false,
          outcome: blockedOutcome('invalid_args', `进度数值超出安全上限（${MAX_SAFE_PROGRESS_VALUE}）`, true),
        };
      }
      const projectStartSnap = resolveProjectStartDate(task, dayStartHour);
      const rawCurrentSnap = isTimeSnap
        ? (isDaySnap ? configSnap.currentCount || 0 : Math.round(task.timeSpent || 0))
        : Math.round(configSnap.currentCount || 0);
      const currentBaseSnap = isDaySnap
        ? clampDaysCount(Math.max(0, rawCurrentSnap), projectStartSnap, logicalToday)
        : Math.max(0, rawCurrentSnap);
      const rawNextSnap = mode === 'absolute' ? inputBaseSnap : currentBaseSnap + inputBaseSnap;
      if (!Number.isFinite(rawNextSnap) || rawNextSnap < 0 || rawNextSnap > MAX_SAFE_PROGRESS_VALUE) {
        return {
          ok: false,
          outcome: blockedOutcome('invalid_args', `累计进度超出安全范围（0..${MAX_SAFE_PROGRESS_VALUE}）`, true),
        };
      }
      if (
        projectStartSnap
        && logicalToday < projectStartSnap
        && (rawNextSnap > currentBaseSnap || (mode === 'delta' && value > 0))
      ) {
        return {
          ok: false,
          outcome: blockedOutcome(
            'invalid_args',
            `项目「${task.title}」尚未到开始日期（${projectStartSnap}），暂不能提前记录正进度`,
            true,
          ),
        };
      }

      return {
        ok: true,
        plan: {
          versionRefs: [{ collection: 'tasks', entityId: resolvedTaskId }],
          targetCount: 1,
          label: '记录项目进度',
          summary: `记录「${task.title}」进度（${mode === 'absolute' ? '=' : '+'}${value}）`,
          mutate: (draft, writeNowIso, makeId) => {
            const taskIdx = (draft.tasks ?? []).findIndex((t) => t.id === resolvedTaskId && !t.deletedAt);
            if (taskIdx < 0) {
              return {
                changedKeys: [],
                data: { missing: true, taskId: resolvedTaskId },
                summary: `项目任务已不存在：${resolvedTaskId}`,
                mutatedCollections: [],
              };
            }
            const currentTask = draft.tasks[taskIdx];
            const config = currentTask.progressConfig!;
            const draftDayStartHour = normalizeDayStartHour(draft.settings?.schedule?.dayStartHour);
            const draftLogicalToday = resolveLogicalTodayDate(ctx.nowIso, writeNowIso, draftDayStartHour);
            const projectStartDate = resolveProjectStartDate(currentTask, draftDayStartHour);
            const isTime = config.type === 'time';
            const isDayProgress = config.unit === '天';
            const unitType: ProgressRecord['unitType'] = isDayProgress
              ? 'day'
              : isTime
                ? 'minute'
                : 'count';

            const rawCurrentBase = isTime
              ? isDayProgress
                ? config.currentCount || 0
                : Math.round(currentTask.timeSpent || 0)
              : Math.round(config.currentCount || 0);
            const currentBase = isDayProgress
              ? clampDaysCount(Math.max(0, rawCurrentBase), projectStartDate, draftLogicalToday)
              : Math.max(0, rawCurrentBase);
            const inputValueBase = isDayProgress
              ? value
              : isTime
                ? toMinutes(value, config.unit)
                : value;
            const rawNext = mode === 'absolute' ? inputValueBase : currentBase + inputValueBase;
            const nextCount = isDayProgress
              ? clampDaysCount(Math.max(0, Math.min(MAX_SAFE_PROGRESS_VALUE, rawNext)), projectStartDate, draftLogicalToday)
              : Math.max(0, Math.min(MAX_SAFE_PROGRESS_VALUE, rawNext));
            const delta = nextCount - currentBase;

            if (delta === 0) {
              const displayCurrent = isTime && !isDayProgress
                ? fromMinutes(currentBase, config.unit)
                : currentBase;
              return {
                changedKeys: [],
                data: { task: currentTask, unchanged: true },
                summary: `「${currentTask.title}」当前进度已为 ${displayCurrent}/${config.total}${config.unit}，未新增空记录`,
                mutatedCollections: [],
              };
            }

            const record: ProgressRecord = {
              id: makeId(),
              taskId: currentTask.id,
              date,
              unitType,
              delta,
              ...(args.note !== undefined ? { note: args.note as string } : {}),
              source: 'manual',
              createdAt: writeNowIso,
              updatedAt: writeNowIso,
            };
            draft.progressRecords = [...(draft.progressRecords ?? []), record];

            let nextTask: Task = {
              ...currentTask,
              ...(isTime && !isDayProgress ? { timeSpent: nextCount } : {}),
              progressConfig: {
                ...config,
                currentCount: nextCount,
              },
              updatedAt: writeNowIso,
            };

            if (isProjectTask(nextTask)) {
              nextTask = { ...syncProjectTask(nextTask, draftLogicalToday, draftDayStartHour).task, updatedAt: writeNowIso };
            } else {
              const totalBase = isTime && !isDayProgress
                ? toMinutes(config.total || 100, config.unit)
                : config.total || 100;
              nextTask = {
                ...nextTask,
                status: nextCount >= totalBase ? 'completed' : 'todo',
              };
            }

            draft.tasks = draft.tasks.map((item, i) => (i === taskIdx ? nextTask : item));

            const displayCurrent = isTime && !isDayProgress
              ? fromMinutes(nextCount, config.unit)
              : nextCount;

            return {
              changedKeys: ['progressRecords', 'tasks'],
              data: { record, task: nextTask },
              summary: `已记录「${nextTask.title}」进度（当前 ${displayCurrent}/${config.total}${config.unit}）`,
              undoToken: serializeTypedUndoToken({
                kind: 'snapshot-restore',
                domain: 'progressRecords',
                recordId: record.id,
                previousTask: currentTask,
              }),
              mutatedCollections: ['progressRecords', 'tasks'],
            };
          },
        },
      };
    },
  });

  const taskProgressSetStatusTool = buildWriteTool({
    name: 'taskProgress.set_status',
    description: '手动设置项目进度任务状态（支持按任务编号或标题定位）',
    label: '调整项目任务状态',
    defaultRiskTier: 'tier_a',
    parameters: buildObjectSchema(['status'], {
      taskId: { type: 'string' },
      taskTitle: { type: 'string' },
      status: {
        type: 'string',
        enum: ['not_started', 'in_progress', 'paused', 'completed'],
      },
      date: { type: 'string' },
    }),
    validateArgs: (args) => {
      if (!isNonEmptyString(args.taskId) && !isNonEmptyString(args.taskTitle)) {
        return { ok: false, error: 'taskProgress.set_status 需要提供有效 taskId 或 taskTitle' };
      }
      if (!['not_started', 'in_progress', 'paused', 'completed'].includes(String(args.status))) {
        return { ok: false, error: 'status 必须是 not_started、in_progress、paused 或 completed' };
      }
      if (args.date !== undefined && !isValidIsoDate(args.date)) {
        return { ok: false, error: 'date 必须为 YYYY-MM-DD' };
      }
      return {
        ok: true,
        normalized: {
          ...(isNonEmptyString(args.taskId) ? { taskId: args.taskId.trim() } : {}),
          ...(isNonEmptyString(args.taskTitle) ? { taskTitle: args.taskTitle.trim() } : {}),
          status: args.status,
          ...(typeof args.date === 'string' ? { date: args.date.trim() } : {}),
        },
      };
    },
    prepare: (args, snapshot, ctx, nowIso) => {
      const activeProjects = (snapshot.tasks ?? []).filter((t) => !t.deletedAt && isProjectTask(t));
      let target: Task | undefined;
      if (isNonEmptyString(args.taskId)) {
        const needle = args.taskId.trim();
        target = activeProjects.find((t) => t.id === needle);
      }
      if (!target && isNonEmptyString(args.taskTitle)) {
        const titleNeedle = args.taskTitle.trim().toLowerCase();
        const exact = activeProjects.filter((t) => t.title.trim().toLowerCase() === titleNeedle);
        const partial = exact.length > 0
          ? exact
          : activeProjects.filter((t) => t.title.trim().toLowerCase().includes(titleNeedle));
        if (partial.length > 1) {
          return {
            ok: false,
            outcome: blockedOutcome(
              'conflict',
              `找到多个匹配的项目任务（${partial.map((t) => `「${t.title}」`).join('、')}），请提供更精确的标题或 taskId。`,
              true,
            ),
          };
        }
        target = partial[0];
      }
      if (!target) {
        return {
          ok: false,
          outcome: blockedOutcome(
            'not_found',
            `未找到可用项目进度任务：${String(args.taskId ?? args.taskTitle ?? '')}`,
            true,
          ),
        };
      }
      const effectiveDate = (args.date as string | undefined)
        ?? resolveDefaultDate(ctx, nowIso, snapshot.settings?.schedule?.dayStartHour);
      const dayStartHour = normalizeDayStartHour(snapshot.settings?.schedule?.dayStartHour);
      const nextManualStatus = args.status as 'not_started' | 'in_progress' | 'paused' | 'completed';
      if (nextManualStatus !== 'completed') {
        const manuallyUpdatedProbe = applyManualProjectStatus(
          target,
          nextManualStatus,
          effectiveDate,
          dayStartHour,
        );
        const effectiveStatus = getProjectStatus(
          { ...manuallyUpdatedProbe, updatedAt: target.updatedAt },
          effectiveDate,
          dayStartHour,
        );
        if (effectiveStatus === 'completed') {
          return {
            ok: false,
            outcome: blockedOutcome(
              'conflict',
              '当前项目进度已达到目标值，无法直接改回未完成或进行中；如需重新开启，请先调高目标值或撤销多余进度记录。',
              true,
            ),
          };
        }
        if (nextManualStatus === 'in_progress' && effectiveStatus !== 'in_progress') {
          return {
            ok: false,
            outcome: blockedOutcome(
              'conflict',
              '当前日期早于项目开始日期，暂时无法调整为进行中。',
              true,
            ),
          };
        }
      }
      const projectStatusLabels: Record<'not_started' | 'in_progress' | 'paused' | 'completed', string> = {
        not_started: '未开始',
        in_progress: '进行中',
        paused: '已搁置',
        completed: '已完成',
      };
      const statusLabel = projectStatusLabels[nextManualStatus];

      return {
        ok: true,
        plan: {
          versionRefs: [{ collection: 'tasks', entityId: target.id }],
          targetCount: 1,
          label: '调整项目任务状态',
          summary: `将项目「${target.title}」状态调整为${statusLabel}`,
          mutate: (draft, writeNowIso) => {
            const idx = (draft.tasks ?? []).findIndex((t) => t.id === target.id);
            if (idx < 0) {
              return {
                changedKeys: [],
                data: { missing: true, taskId: target.id },
                summary: `项目任务已不存在：${target.id}`,
                mutatedCollections: [],
              };
            }
            const prev = draft.tasks[idx];
            const updated: Task = {
              ...applyManualProjectStatus(prev, nextManualStatus, effectiveDate, dayStartHour),
              updatedAt: writeNowIso,
            };
            draft.tasks = (draft.tasks ?? []).map((t, i) => (i === idx ? updated : t));
            return {
              changedKeys: ['tasks'],
              data: { task: updated },
              summary: `已将项目「${updated.title}」状态调整为${statusLabel}`,
              undoToken: serializeTypedUndoToken({
                kind: 'snapshot-restore',
                domain: 'tasks',
                previousSnapshot: prev,
              }),
              mutatedCollections: ['tasks'],
            };
          },
        },
      };
    },
  });

  const taskProgressSoftDeleteTool = buildWriteTool({
    name: 'taskProgress.soft_delete',
    description: '软删除项目进度记录',
    label: '删除项目进度记录',
    defaultRiskTier: 'tier_b',
    parameters: buildObjectSchema(['recordId'], {
      recordId: { type: 'string' },
    }),
    validateArgs: (args) => {
      if (!isNonEmptyString(args.recordId)) {
        return { ok: false, error: 'taskProgress.soft_delete 缺少有效 recordId' };
      }
      return { ok: true, normalized: { recordId: args.recordId.trim() } };
    },
    prepare: (args, snapshot) => {
      const recordId = args.recordId as string;
      const target = (snapshot.progressRecords ?? []).find((r) => r.id === recordId && !r.deletedAt);
      if (!target) {
        return {
          ok: false,
          outcome: blockedOutcome('not_found', `未找到可删除的进度记录：${recordId}`, true),
        };
      }
      const ownerSnapshot = (snapshot.tasks ?? []).find(
        (item) => item.id === target.taskId && !item.deletedAt && Boolean(item.progressConfig),
      );
      const deltaLabel = target.unitType === 'minute'
        ? `${target.delta} 分钟`
        : target.unitType === 'day'
          ? `${target.delta} 天`
          : `${target.delta}${ownerSnapshot?.progressConfig?.unit ? ` ${ownerSnapshot.progressConfig.unit}` : ''}`;
      return {
        ok: true,
        plan: {
          versionRefs: [
            { collection: 'progressRecords', entityId: target.id },
            ...(ownerSnapshot ? [{ collection: 'tasks' as const, entityId: ownerSnapshot.id }] : []),
          ],
          targetCount: 1,
          label: '删除项目进度记录',
          summary: ownerSnapshot
            ? `删除项目「${ownerSnapshot.title}」在 ${target.date} 的进度记录（${deltaLabel}）`
            : `删除 ${target.date} 的项目进度记录（${deltaLabel}）`,
          mutate: (draft, writeNowIso) => {
            const list = draft.progressRecords ?? [];
            const idx = list.findIndex((r) => r.id === target.id && !r.deletedAt);
            if (idx < 0) {
              return {
                changedKeys: [],
                data: { missing: true, recordId: target.id },
                summary: `项目进度记录已不存在：${target.id}`,
                mutatedCollections: [],
              };
            }
            const prev = list[idx];
            const deleted: ProgressRecord = {
              ...prev,
              updatedAt: writeNowIso,
              deletedAt: writeNowIso,
            };
            draft.progressRecords = list.map((r, i) => (i === idx ? deleted : r));

            const changedKeys: Array<keyof DBData> = ['progressRecords'];
            const mutatedCollections: string[] = ['progressRecords'];
            let previousTask: Task | undefined;
            const owner = (draft.tasks ?? []).find((item) => item.id === deleted.taskId && !item.deletedAt && Boolean(item.progressConfig));
            if (owner && owner.progressConfig) {
              previousTask = structuredClone(owner);
              const dayStartHour = normalizeDayStartHour(draft.settings?.schedule?.dayStartHour);
              const effectiveDate = formatLogicalDate(writeNowIso, dayStartHour);
              let nextOwner: Task = owner;
              if (owner.progressConfig.type === 'time' && owner.progressConfig.unit !== '天') {
                const focusMinutes = (draft.focusLogs ?? [])
                  .filter((log) => !log.deletedAt && log.taskId === owner.id)
                  .reduce((sum, log) => sum + (Number.isFinite(Number(log.duration)) ? Number(log.duration) : 0), 0);
                const manualMinutes = sumTaskProgress(owner.id, draft.progressRecords, 'minute');
                const recomputedMinutes = Math.max(0, focusMinutes + manualMinutes);
                nextOwner = {
                  ...owner,
                  timeSpent: recomputedMinutes,
                  progressConfig: {
                    ...owner.progressConfig,
                    currentCount: recomputedMinutes,
                  },
                  updatedAt: writeNowIso,
                };
              } else {
                const unitType = owner.progressConfig.unit === '天' ? 'day' : 'count';
                const recomputedCount = Math.max(0, sumTaskProgress(owner.id, draft.progressRecords, unitType));
                nextOwner = {
                  ...owner,
                  progressConfig: {
                    ...owner.progressConfig,
                    currentCount: recomputedCount,
                  },
                  updatedAt: writeNowIso,
                };
              }
              const synced = syncProjectTask(nextOwner, effectiveDate, dayStartHour).task;
              draft.tasks = draft.tasks.map((item) => (item.id === owner.id ? synced : item));
              changedKeys.push('tasks');
              mutatedCollections.push('tasks');
            }

            return {
              changedKeys,
              data: { record: deleted },
              summary: `已删除项目进度记录（${target.date}）`,
              undoToken: serializeTypedUndoToken({
                kind: 'restore-soft-delete',
                domain: 'progressRecords',
                previousSnapshot: prev,
                ...(previousTask ? { previousTask } : {}),
              }),
              mutatedCollections,
            };
          },
        },
      };
    },
  });

  return [progressLogTool, taskProgressSetStatusTool, taskProgressSoftDeleteTool];
};
