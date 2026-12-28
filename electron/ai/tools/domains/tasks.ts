import { buildFocusDayRecords, resolveFocusTaskTargetId } from '../../../../src/commands/focus';
import { computeNonFocusProgressDeltaWhileDeleted } from '../../../../src/services/progressRecords';
import {
  applyManualProjectStatus,
  getProjectStatus,
  isProjectTask,
  resolveProjectStartDate,
  syncProjectTask,
} from '../../../../src/services/projectRules';
import { matchesRecurringTaskOnDate } from '../../../../src/services/recurringTasks';
import {
  TASK_FIELD_LABELS,
  TASK_STATUS_LABELS,
} from '../../../../src/shared/ai/userFacingCopy';
import {
  getDefaultTaskColorFromSettings,
  getFallbackTaskQuadrant,
  getFallbackTaskScene,
  inferTaskSceneFromText,
  normalizeAIAssistantTaskScene,
} from '../../../../src/shared/taskDefaults';
import { sanitizeTaskTitle } from '../../../../src/shared/taskTitle';
import type {
  DateMode,
  DBData,
  ProgressRecord,
  ProjectKind,
  Task,
  TaskOccurrenceRecord,
  TaskQuadrant,
  TaskScene,
  TaskStatus,
} from '../../../../src/types';
import { clampDaysCount } from '../../../../src/utils/dayCountProgress';
import { formatLogicalDate, normalizeDayStartHour } from '../../../../src/utils/logicalDate';
import { MAX_SAFE_PROGRESS_VALUE, toMinutes } from '../../../../src/utils/progressTime';
import { containsSensitiveCredential } from '../../memory/memoryGuards';
import { resolveLogicalTodayDate } from '../readTools';
import {
  applyTaskChangesToRecord,
  blockedOutcome,
  buildObjectSchema,
  buildOccurrenceRecordFromChanges,
  isNonEmptyString,
  isValidIsoDate,
  normalizeClockTime,
  OCCURRENCE_SERIES_ONLY_FIELDS,
  PROGRESS_CONFIG_SCHEMA,
  resolveRecurringOccurrenceTarget,
  syncInitialProgressRecordIfNeeded,
  TASK_CHANGES_SCHEMA,
  upsertTaskOccurrenceInDraft,
  VALID_DATE_MODES,
  VALID_PROJECT_KINDS,
  VALID_TASK_QUADRANTS,
  VALID_TASK_SCENES,
  VALID_TASK_STATUSES,
  validateMergedTaskUpdate,
  validateProgressConfig,
  validateRecurringRule,
  validateTaskPatchObject,
  type NormalizedProgressConfigInput,
} from '../sharedToolUtils';
import type { AgentRegisteredTool } from '../toolContract';
import type { DbWriteToolFactory } from '../toolMiddleware';
import { serializeTypedUndoToken } from '../undoTypes';

const getTaskProgressUnitType = (task: Task): ProgressRecord['unitType'] | null => {
  if (!isProjectTask(task) || !task.progressConfig) {
    return null;
  }
  if (task.progressConfig.unit === '天') return 'day';
  return task.progressConfig.type === 'time' ? 'minute' : 'count';
};

const hasRecurringScheduleChanged = (prev: Task, next: Task): boolean =>
  prev.startDate !== next.startDate
  || prev.planDate !== next.planDate
  || JSON.stringify(prev.recurringRule ?? null) !== JSON.stringify(next.recurringRule ?? null);

/**
 * 统一处理任务更新后的副表对账与周期母任务保护（供 `task.updateFields` 与 `tasks.batch_update` 复用）：
 * - 非周期任务清空残留 `recurringRule`；
 * - 周期母任务禁置 `completed`；
 * - 周期规则变更或退出周期模式时软删孤儿 `taskOccurrences`；
 * - 任务模式/进度单位变化时软删失配 `progressRecords`；
 * - 普通有 `timeSpent` 任务转为非天数时间进度型且未传 `currentCount` 时，对齐初始 `currentCount = round(timeSpent)`。
 */
export const reconcileUpdatedTaskSideEffects = (
  draft: DBData,
  previousTask: Task,
  updatedTask: Task,
  changes: Record<string, unknown>,
  nowIso: string,
  dayStartHour: number,
  logicalToday: string,
): {
  task: Task;
  previousTaskOccurrences: TaskOccurrenceRecord[];
  previousProgressRecords: ProgressRecord[];
  changedOccurrences: boolean;
  changedProgress: boolean;
} => {
  let nextTask: Task = { ...updatedTask };
  const startOfWeek: 0 | 1 = draft.settings?.schedule?.startOfWeek === 0 ? 0 : 1;

  if (nextTask.dateMode !== 'recurring' && nextTask.recurringRule !== undefined) {
    delete nextTask.recurringRule;
  }

  if (
    previousTask.dateMode === 'recurring'
    && !previousTask.occurrenceMeta
    && !nextTask.occurrenceMeta
    && nextTask.dateMode === 'recurring'
    && nextTask.status === 'completed'
  ) {
    nextTask = { ...nextTask, status: 'todo' };
  }

  const incomingProg = changes.progressConfig as NormalizedProgressConfigInput | undefined;
  if (
    previousTask.dateMode !== 'progress'
    && nextTask.dateMode === 'progress'
    && nextTask.progressConfig?.type === 'time'
    && nextTask.progressConfig.unit !== '天'
    && incomingProg?.currentCount === undefined
    && Number(previousTask.timeSpent || 0) > 0
    && (nextTask.progressConfig.currentCount || 0) === 0
  ) {
    const baselineMinutes = Math.round(Number(previousTask.timeSpent || 0));
    nextTask = {
      ...nextTask,
      timeSpent: baselineMinutes,
      progressConfig: {
        ...nextTask.progressConfig,
        currentCount: baselineMinutes,
      },
    };
    nextTask = {
      ...syncProjectTask(nextTask, logicalToday, dayStartHour).task,
      updatedAt: nowIso,
    };
  }

  const previousTaskOccurrences: TaskOccurrenceRecord[] = [];
  let changedOccurrences = false;
  if (
    previousTask.dateMode === 'recurring'
    && !previousTask.occurrenceMeta
    && !nextTask.occurrenceMeta
    && Array.isArray(draft.taskOccurrences)
    && draft.taskOccurrences.length > 0
    && (nextTask.dateMode !== 'recurring' || hasRecurringScheduleChanged(previousTask, nextTask))
  ) {
    draft.taskOccurrences = draft.taskOccurrences.map((record) => {
      if (record.deletedAt || record.taskId !== nextTask.id) {
        return record;
      }
      if (nextTask.dateMode !== 'recurring') {
        changedOccurrences = true;
        previousTaskOccurrences.push(structuredClone(record));
        return { ...record, updatedAt: nowIso, deletedAt: nowIso };
      }
      if (
        !record.effectiveDate
        && !matchesRecurringTaskOnDate(nextTask, record.occurrenceDate, { startOfWeek })
      ) {
        changedOccurrences = true;
        previousTaskOccurrences.push(structuredClone(record));
        return { ...record, updatedAt: nowIso, deletedAt: nowIso };
      }
      return record;
    });
  }

  const previousProgressRecords: ProgressRecord[] = [];
  let changedProgress = false;
  const prevUnitType = getTaskProgressUnitType(previousTask);
  const nextUnitType = getTaskProgressUnitType(nextTask);
  if (
    prevUnitType !== nextUnitType
    && Array.isArray(draft.progressRecords)
    && draft.progressRecords.length > 0
  ) {
    draft.progressRecords = draft.progressRecords.map((record) => {
      if (record.taskId !== nextTask.id || record.deletedAt) {
        return record;
      }
      if (nextUnitType !== null && record.unitType === nextUnitType) {
        return record;
      }
      changedProgress = true;
      previousProgressRecords.push(structuredClone(record));
      return { ...record, updatedAt: nowIso, deletedAt: nowIso };
    });
  }

  return {
    task: nextTask,
    previousTaskOccurrences,
    previousProgressRecords,
    changedOccurrences,
    changedProgress,
  };
};

export const createTaskWriteTools = (
  factory: DbWriteToolFactory,
): AgentRegisteredTool[] => {
  const { buildWriteTool } = factory;

  const taskCreateTool = buildWriteTool({
    name: 'task.create',
    description: '创建单个任务（单日/时间段/重复/进度型；衍生待办可设 requireConfirmation: true 合并确认）',
    label: '新建任务',
    defaultRiskTier: 'tier_a',
    parameters: buildObjectSchema(['title'], {
      title: { type: 'string' },
      description: { type: 'string' },
      planDate: { type: 'string' },
      startDate: { type: 'string' },
      endDate: { type: 'string' },
      dateMode: { type: 'string', enum: [...VALID_DATE_MODES] },
      recurringRule: {
        type: 'object',
        description: '{ frequency: "daily"|"weekly"|"monthly", interval: number, byDay?: number[], until?: "YYYY-MM-DD" }',
      },
      progressConfig: PROGRESS_CONFIG_SCHEMA,
      projectKind: { type: 'string', enum: [...VALID_PROJECT_KINDS] },
      quadrant: { type: 'string', enum: [...VALID_TASK_QUADRANTS] },
      scene: { type: 'string', enum: [...VALID_TASK_SCENES, 'habit'] },
      status: { type: 'string', enum: [...VALID_TASK_STATUSES] },
      isDailyPlan: { type: 'boolean' },
      estimatedTime: { type: 'number' },
      startTime: { type: 'string' },
      endTime: { type: 'string' },
      color: { type: 'string' },
      requireConfirmation: { type: 'boolean' },
    }),
    validateArgs: (args) => {
      if (!isNonEmptyString(args.title)) {
        return { ok: false, error: 'task.create 缺少有效 title' };
      }
      if (
        args.progressConfig === undefined
        && typeof args.taskType === 'string'
        && /progress/i.test(args.taskType)
      ) {
        return {
          ok: false,
          error: '创建进度型任务请设置 dateMode: "progress" 并提供 progressConfig（含 type、total、unit），不要使用 taskType',
        };
      }
      const dateMode =
        args.dateMode === undefined
          ? args.progressConfig !== undefined
            ? 'progress'
            : 'single'
          : args.dateMode;
      if (typeof dateMode !== 'string' || !(VALID_DATE_MODES as readonly string[]).includes(dateMode)) {
        return { ok: false, error: 'task.create dateMode 仅支持 single / range / recurring / progress' };
      }
      if (args.planDate !== undefined && !isValidIsoDate(args.planDate)) {
        return { ok: false, error: 'task.create planDate 必须为 YYYY-MM-DD' };
      }
      if (args.startDate !== undefined && !isValidIsoDate(args.startDate)) {
        return { ok: false, error: 'task.create startDate 必须为 YYYY-MM-DD' };
      }
      if (args.endDate !== undefined && !isValidIsoDate(args.endDate)) {
        return { ok: false, error: 'task.create endDate 必须为 YYYY-MM-DD' };
      }
      if (
        args.projectKind !== undefined
        && (typeof args.projectKind !== 'string'
          || !(VALID_PROJECT_KINDS as readonly string[]).includes(args.projectKind))
      ) {
        return { ok: false, error: 'projectKind 仅支持 stage 或 continuous' };
      }
      if (dateMode !== 'progress' && args.projectKind !== undefined) {
        return { ok: false, error: '仅 progress 模式支持设置 projectKind' };
      }
      if (dateMode !== 'progress' && args.progressConfig !== undefined) {
        return {
          ok: false,
          error: '非 progress 模式不能设置 progressConfig，若需进度型任务请将 dateMode 设为 progress',
        };
      }
      if (dateMode === 'range') {
        if (!isValidIsoDate(args.startDate) || !isValidIsoDate(args.endDate)) {
          return { ok: false, error: 'range 模式必须同时提供有效 startDate 与 endDate' };
        }
        if (args.endDate.trim() < args.startDate.trim()) {
          return { ok: false, error: 'endDate 不能早于 startDate' };
        }
      }
      if (dateMode === 'recurring') {
        if (args.endDate !== undefined) {
          return { ok: false, error: 'recurring 模式不能设置 endDate（如需截止日期请写在 recurringRule.until 中）' };
        }
        if (args.recurringRule === undefined) {
          return { ok: false, error: 'recurring 模式必须提供 recurringRule' };
        }
      }
      let progressConfig: NormalizedProgressConfigInput | undefined;
      if (dateMode === 'progress') {
        if (args.progressConfig === undefined) {
          return {
            ok: false,
            error: 'progress 模式必须提供 progressConfig（含 type、total、unit）',
          };
        }
        const progressCheck = validateProgressConfig(args.progressConfig);
        if (!progressCheck.ok) {
          return progressCheck;
        }
        progressConfig = progressCheck.value;
        if (args.recurringRule !== undefined) {
          return { ok: false, error: 'progress 模式不能同时设置 recurringRule' };
        }
        if (args.projectKind === 'continuous' && args.endDate !== undefined) {
          return { ok: false, error: '持续型进度任务（continuous）不能设置 endDate' };
        }
      }
      let recurringRule: Task['recurringRule'];
      if (args.recurringRule !== undefined) {
        const ruleCheck = validateRecurringRule(args.recurringRule);
        if (!ruleCheck.ok) {
          return ruleCheck;
        }
        recurringRule = ruleCheck.value;
      }
      if (
        args.quadrant !== undefined
        && (typeof args.quadrant !== 'string' || !(VALID_TASK_QUADRANTS as readonly string[]).includes(args.quadrant))
      ) {
        return { ok: false, error: 'quadrant 值无效' };
      }
      if (
        args.scene !== undefined
        && (typeof args.scene !== 'string'
          || (!(VALID_TASK_SCENES as readonly string[]).includes(args.scene) && args.scene !== 'habit'))
      ) {
        return { ok: false, error: 'scene 值无效' };
      }
      if (
        args.status !== undefined
        && (typeof args.status !== 'string' || !(VALID_TASK_STATUSES as readonly string[]).includes(args.status))
      ) {
        return { ok: false, error: 'status 值无效' };
      }
      if (dateMode === 'recurring' && args.status === 'completed') {
        return { ok: false, error: '周期母任务不能直接创建为 completed 状态' };
      }
      if (dateMode === 'progress' && (args.status === 'blocked' || args.status === 'in_review')) {
        return { ok: false, error: '进度型任务不支持 blocked 或 in_review 状态' };
      }
      if (args.isDailyPlan !== undefined && typeof args.isDailyPlan !== 'boolean') {
        return { ok: false, error: 'isDailyPlan 必须为布尔值' };
      }
      if (
        args.estimatedTime !== undefined
        && (
          typeof args.estimatedTime !== 'number'
          || !Number.isFinite(args.estimatedTime)
          || !Number.isInteger(args.estimatedTime)
          || args.estimatedTime < 0
          || args.estimatedTime > 100_000
        )
      ) {
        return { ok: false, error: 'estimatedTime 必须为 0..100000 之间的整数' };
      }
      const startTime = args.startTime !== undefined ? normalizeClockTime(args.startTime) : undefined;
      if (args.startTime !== undefined && !startTime) {
        return { ok: false, error: 'startTime 必须为有效的 HH:MM' };
      }
      const endTime = args.endTime !== undefined ? normalizeClockTime(args.endTime, { allow24: true }) : undefined;
      if (args.endTime !== undefined && !endTime) {
        return { ok: false, error: 'endTime 必须为有效的 HH:MM' };
      }
      if (startTime && endTime && startTime === endTime) {
        return { ok: false, error: 'startTime 与 endTime 不能相同' };
      }
      if (args.description !== undefined && typeof args.description !== 'string') {
        return { ok: false, error: 'description 必须为字符串' };
      }
      if (typeof args.description === 'string' && args.description.length > 10_000) {
        return { ok: false, error: 'description 不能超过 10000 个字符' };
      }
      if (args.color !== undefined && typeof args.color !== 'string') {
        return { ok: false, error: 'color 必须为字符串' };
      }

      const planDate = typeof args.planDate === 'string'
        ? args.planDate.trim()
        : (dateMode === 'range' || dateMode === 'progress' || dateMode === 'recurring') && typeof args.startDate === 'string'
          ? args.startDate.trim()
          : undefined;
      const startDate = typeof args.startDate === 'string' ? args.startDate.trim() : planDate;
      const endDate = typeof args.endDate === 'string' ? args.endDate.trim() : undefined;
      if (startDate !== undefined && endDate !== undefined && endDate < startDate) {
        return { ok: false, error: 'endDate 不能早于 startDate' };
      }

      const sanitizedTitle = sanitizeTaskTitle(args.title);
      if (!sanitizedTitle) {
        return { ok: false, error: 'title 不能为空' };
      }
      return {
        ok: true,
        normalized: {
          title: sanitizedTitle,
          ...(typeof args.description === 'string' && args.description.trim()
            ? { description: args.description.trim() }
            : {}),
          ...(planDate !== undefined ? { planDate } : {}),
          ...(startDate !== undefined ? { startDate } : {}),
          ...(endDate !== undefined ? { endDate } : {}),
          dateMode,
          ...(recurringRule ? { recurringRule } : {}),
          ...(progressConfig ? { progressConfig } : {}),
          ...(args.projectKind ? { projectKind: args.projectKind } : {}),
          ...(args.quadrant ? { quadrant: args.quadrant } : {}),
          ...(args.scene ? { scene: args.scene } : {}),
          ...(args.status ? { status: args.status } : {}),
          isDailyPlan: args.isDailyPlan === true,
          ...(args.estimatedTime !== undefined ? { estimatedTime: args.estimatedTime } : {}),
          ...(startTime ? { startTime } : {}),
          ...(endTime ? { endTime } : {}),
          ...(typeof args.color === 'string' && args.color.trim() ? { color: args.color.trim() } : {}),
          ...(args.requireConfirmation === true ? { requireConfirmation: true } : {}),
        },
      };
    },
    prepare: (args, snapshot, ctx, nowIso) => {
      const title = args.title as string;
      const description = args.description as string | undefined;
      if (containsSensitiveCredential(`${title}\n${description ?? ''}`).matched) {
        return {
          ok: false,
          outcome: blockedOutcome(
            'permission_denied',
            '检测到疑似明文密码、密钥或敏感凭证，出于安全红线禁止写入任务。',
            false,
          ),
        };
      }
      const snapshotDayStartHour = normalizeDayStartHour(snapshot.settings?.schedule?.dayStartHour);
      const defaultLogicalToday = resolveLogicalTodayDate(ctx.nowIso, nowIso, snapshotDayStartHour);
      if (args.dateMode === 'progress' && typeof args.endDate === 'string') {
        const effectiveStart = (args.startDate as string | undefined) ?? defaultLogicalToday;
        if (args.endDate < effectiveStart) {
          return {
            ok: false,
            outcome: blockedOutcome('invalid_args', 'endDate 不能早于 startDate', true),
          };
        }
      }
      const scene = normalizeAIAssistantTaskScene(args.scene as TaskScene | 'habit' | undefined)
        ?? inferTaskSceneFromText(title, description)
        ?? getFallbackTaskScene();
      const quadrant = (args.quadrant as TaskQuadrant | undefined) ?? getFallbackTaskQuadrant();
      const status = (args.status as TaskStatus | undefined) ?? 'todo';
      const color = (args.color as string | undefined) ?? getDefaultTaskColorFromSettings(snapshot.settings);

      const dateHint =
        typeof args.planDate === 'string'
          ? args.planDate
          : typeof args.startDate === 'string' && typeof args.endDate === 'string'
            ? `${args.startDate} ~ ${args.endDate}`
            : typeof args.startDate === 'string'
              ? args.startDate
              : '';
      const timeHint =
        typeof args.startTime === 'string' && typeof args.endTime === 'string'
          ? ` ${args.startTime}-${args.endTime}`
          : '';
      const draftSummary = dateHint
        ? `「${title}」（${dateHint}${timeHint}）`
        : `「${title}」`;

      return {
        ok: true,
        plan: {
          versionRefs: [],
          targetCount: 1,
          label: '新建任务',
          summary: draftSummary,
          mutate: (draft, writeNowIso, makeId) => {
            const id = makeId();
            const dayStartHour = normalizeDayStartHour(draft.settings?.schedule?.dayStartHour);
            const logicalToday = resolveLogicalTodayDate(ctx.nowIso, writeNowIso, dayStartHour);
            const resolvedStartDate = args.startDate !== undefined
              ? (args.startDate as string)
              : args.dateMode === 'recurring' || args.dateMode === 'progress'
                ? ((args.planDate as string | undefined) ?? logicalToday)
                : undefined;
            const resolvedPlanDate =
              args.planDate !== undefined
                ? (args.planDate as string)
                : args.dateMode === 'progress'
                  ? resolvedStartDate
                  : undefined;

            let task: Task = {
              id,
              title,
              ...(description !== undefined ? { description } : {}),
              status,
              scene,
              quadrant,
              ...(resolvedPlanDate !== undefined ? { planDate: resolvedPlanDate } : {}),
              dateMode: args.dateMode as DateMode,
              ...(resolvedStartDate !== undefined ? { startDate: resolvedStartDate } : {}),
              ...(args.endDate !== undefined ? { endDate: args.endDate as string } : {}),
              ...(args.recurringRule !== undefined
                ? { recurringRule: args.recurringRule as Task['recurringRule'] }
                : {}),
              isDailyPlan: args.isDailyPlan === true,
              ...(args.estimatedTime !== undefined
                ? { estimatedTime: args.estimatedTime as number }
                : {}),
              timeSpent: 0,
              ...(args.startTime !== undefined ? { startTime: args.startTime as string } : {}),
              ...(args.endTime !== undefined ? { endTime: args.endTime as string } : {}),
              color,
              createdAt: writeNowIso,
              updatedAt: writeNowIso,
              ...({ deletedAt: null } as unknown as Pick<Task, 'deletedAt'>),
            };

            let createdProgressRecordId: string | undefined;
            if (args.dateMode === 'progress' && args.progressConfig) {
              const rawCfg = args.progressConfig as NormalizedProgressConfigInput;
              const isNonDayTime = rawCfg.type === 'time' && rawCfg.unit !== '天';
              const initialTimeSpent =
                isNonDayTime && rawCfg.currentCount !== undefined && rawCfg.currentCount > 0
                  ? toMinutes(rawCfg.currentCount, rawCfg.unit)
                  : 0;
              const projectKind: ProjectKind =
                (args.projectKind as ProjectKind | undefined)
                ?? (task.endDate ? 'stage' : 'continuous');
              task = {
                ...task,
                timeSpent: initialTimeSpent,
                progressConfig: {
                  type: rawCfg.type,
                  total: rawCfg.total,
                  unit: rawCfg.unit,
                  currentCount: isNonDayTime ? initialTimeSpent : (rawCfg.currentCount ?? 0),
                  logs: [],
                },
                projectMeta: {
                  kind: projectKind,
                  status: 'not_started',
                  manualStatus: null,
                },
              };
              task = {
                ...syncProjectTask(task, logicalToday, dayStartHour).task,
                updatedAt: writeNowIso,
              };
              if (rawCfg.currentCount !== undefined && rawCfg.currentCount > 0) {
                const baselineRec = syncInitialProgressRecordIfNeeded(
                  draft,
                  task,
                  resolvedStartDate ?? logicalToday,
                  writeNowIso,
                  makeId,
                  '初始进度',
                );
                if (baselineRec) {
                  createdProgressRecordId = baselineRec.id;
                }
              }
            }

            draft.tasks = [...(draft.tasks ?? []), task];
            const changedKeys: Array<keyof DBData> = createdProgressRecordId
              ? ['tasks', 'progressRecords']
              : ['tasks'];
            return {
              changedKeys,
              data: { task },
              summary:
                task.dateMode === 'progress' && task.progressConfig
                  ? `已创建进度任务「${task.title}」（目标 ${task.progressConfig.total}${task.progressConfig.unit}）`
                  : `已创建任务「${task.title}」`,
              undoToken: serializeTypedUndoToken({
                kind: 'create-rollback',
                domain: 'tasks',
                entityId: task.id,
                ...(createdProgressRecordId ? { createdProgressRecordId } : {}),
              }),
              mutatedCollections: createdProgressRecordId ? ['tasks', 'progressRecords'] : ['tasks'],
            };
          },
        },
      };
    },
  });

  const taskUpdateFieldsTool = buildWriteTool({
    name: 'task.updateFields',
    description: '修改单个任务字段（支持原地转为进度型任务）',
    label: '修改任务字段',
    defaultRiskTier: 'tier_a',
    parameters: buildObjectSchema(['taskId', 'changes'], {
      taskId: { type: 'string' },
      changes: TASK_CHANGES_SCHEMA,
    }),
    validateArgs: (args) => {
      if (!isNonEmptyString(args.taskId)) {
        return { ok: false, error: 'task.updateFields 缺少有效 taskId' };
      }
      const patchCheck = validateTaskPatchObject(args.changes, true);
      if (!patchCheck.ok) {
        return patchCheck;
      }
      return {
        ok: true,
        normalized: {
          taskId: args.taskId.trim(),
          changes: patchCheck.changes,
        },
      };
    },
    prepare: (args, snapshot, ctx) => {
      const taskId = args.taskId as string;
      const changes = args.changes as Record<string, unknown>;
      const patchText = [changes.title, changes.description]
        .filter((v): v is string => typeof v === 'string')
        .join('\n');
      if (containsSensitiveCredential(patchText).matched) {
        return {
          ok: false,
          outcome: blockedOutcome(
            'permission_denied',
            '检测到疑似明文密码、密钥或敏感凭证，出于安全红线禁止写入任务字段。',
            false,
          ),
        };
      }
      const occTarget = resolveRecurringOccurrenceTarget(snapshot, taskId);
      if (occTarget) {
        const seriesOnlyKeys = Object.keys(changes).filter((k) => OCCURRENCE_SERIES_ONLY_FIELDS.has(k));
        if (seriesOnlyKeys.length > 0) {
          return {
            ok: false,
            outcome: blockedOutcome(
              'invalid_args',
              `周期任务单日实例（${taskId}）仅支持修改单日字段，不支持修改系列结构字段（${seriesOnlyKeys.join('、')}）；如需修改整个周期系列，请改传母任务 ID：${occTarget.baseTask.id}`,
              true,
            ),
          };
        }
        const mergedOccStart = 'startTime' in changes
          ? (changes.startTime === null ? undefined : changes.startTime as string | undefined)
          : (occTarget.existingRecord?.startTimeOverride ?? occTarget.baseTask.startTime);
        const mergedOccEnd = 'endTime' in changes
          ? (changes.endTime === null ? undefined : changes.endTime as string | undefined)
          : (occTarget.existingRecord?.endTimeOverride ?? occTarget.baseTask.endTime);
        if (mergedOccStart && mergedOccEnd && mergedOccStart === mergedOccEnd) {
          return {
            ok: false,
            outcome: blockedOutcome(
              'invalid_args',
              `开始时间（${mergedOccStart}）与结束时间（${mergedOccEnd}）不能相同`,
              true,
            ),
          };
        }
        const changedLabels = Object.keys(changes).map((key) => TASK_FIELD_LABELS[key] ?? '相关内容');
        return {
          ok: true,
          plan: {
            versionRefs: [
              { collection: 'tasks', entityId: occTarget.baseTask.id },
              ...(occTarget.existingRecord
                ? [{ collection: 'taskOccurrences' as const, entityId: occTarget.occurrenceId }]
                : []),
            ],
            targetCount: 1,
            label: '修改周期任务单日实例',
            summary: `修改周期任务「${occTarget.baseTask.title}」在 ${occTarget.occurrenceDate} 的${Array.from(new Set(changedLabels)).join('、')}`,
            mutate: (draft, nowIso) => {
              const existingInDraft = (draft.taskOccurrences ?? []).find((o) => o.id === occTarget.occurrenceId);
              const nextRec = buildOccurrenceRecordFromChanges(
                occTarget.baseTask,
                occTarget.occurrenceDate,
                existingInDraft,
                changes,
                nowIso,
              );
              const prevRec = upsertTaskOccurrenceInDraft(draft, nextRec);
              return {
                changedKeys: ['taskOccurrences'],
                data: { occurrence: nextRec, taskId: occTarget.baseTask.id, occurrenceDate: occTarget.occurrenceDate },
                summary: `已更新周期任务「${occTarget.baseTask.title}」在 ${occTarget.occurrenceDate} 的单日安排`,
                undoToken: serializeTypedUndoToken(
                  prevRec
                    ? { kind: 'snapshot-restore', domain: 'taskOccurrences', previousSnapshot: prevRec }
                    : { kind: 'create-rollback', domain: 'taskOccurrences', entityId: nextRec.id },
                ),
                mutatedCollections: ['taskOccurrences'],
              };
            },
          },
        };
      }

      const target = (snapshot.tasks ?? []).find((t) => t.id === taskId && !t.deletedAt);
      if (!target) {
        return {
          ok: false,
          outcome: blockedOutcome('not_found', `未找到可更新的任务：${taskId}`, true),
        };
      }

      const mergedCheck = validateMergedTaskUpdate(target, changes);
      if (!mergedCheck.ok) {
        return {
          ok: false,
          outcome: blockedOutcome('invalid_args', mergedCheck.error, true),
        };
      }
      const mergedStart = 'startTime' in changes
        ? (changes.startTime === null ? undefined : changes.startTime as string | undefined)
        : target.startTime;
      const mergedEnd = 'endTime' in changes
        ? (changes.endTime === null ? undefined : changes.endTime as string | undefined)
        : target.endTime;
      if (mergedStart && mergedEnd && mergedStart === mergedEnd) {
        return {
          ok: false,
          outcome: blockedOutcome(
            'invalid_args',
            `开始时间（${mergedStart}）与结束时间（${mergedEnd}）不能相同`,
            true,
          ),
        };
      }
      const nextDateMode = (changes.dateMode as DateMode | undefined) ?? target.dateMode;
      if (
        target.dateMode === 'recurring'
        && !target.occurrenceMeta
        && nextDateMode === 'recurring'
        && changes.status === 'completed'
      ) {
        return {
          ok: false,
          outcome: blockedOutcome(
            'invalid_args',
            '周期母任务本身不能直接标为已完成；请指定具体日期的单日实例（如 taskId:YYYY-MM-DD）或改用 taskOccurrence.upsert。',
            true,
          ),
        };
      }

      const changedLabels = Object.keys(changes).map((key) => TASK_FIELD_LABELS[key] ?? '相关内容');

      return {
        ok: true,
        plan: {
          versionRefs: [{ collection: 'tasks', entityId: target.id }],
          targetCount: 1,
          label: '修改待办',
          summary: `修改任务「${target.title}」的${Array.from(new Set(changedLabels)).join('、')}`,
          mutate: (draft, nowIso, makeId) => {
            const idx = (draft.tasks ?? []).findIndex((t) => t.id === taskId && !t.deletedAt);
            if (idx < 0) {
              return {
                changedKeys: [],
                data: { missing: true, taskId },
                summary: `任务已不存在：${taskId}`,
                mutatedCollections: [],
              };
            }
            const current = draft.tasks[idx];
            const previousTask = structuredClone(current);
            const dayStartHour = normalizeDayStartHour(draft.settings?.schedule?.dayStartHour);
            const logicalToday = resolveLogicalTodayDate(ctx.nowIso, nowIso, dayStartHour);

            const rawUpdatedTask = applyTaskChangesToRecord(
              current,
              changes,
              nowIso,
              dayStartHour,
              logicalToday,
            );
            const reconciled = reconcileUpdatedTaskSideEffects(
              draft,
              previousTask,
              rawUpdatedTask,
              changes,
              nowIso,
              dayStartHour,
              logicalToday,
            );
            const updatedTask = reconciled.task;

            draft.tasks = draft.tasks.map((item, i) => (i === idx ? updatedTask : item));

            const createdProgressIds: string[] = [];
            const incomingProg = changes.progressConfig as NormalizedProgressConfigInput | undefined;
            if (
              incomingProg?.currentCount !== undefined
              && updatedTask.dateMode === 'progress'
              && updatedTask.progressConfig
            ) {
              const baselineRec = syncInitialProgressRecordIfNeeded(
                draft,
                updatedTask,
                updatedTask.startDate ?? logicalToday,
                nowIso,
                makeId,
                '进度基线调整',
              );
              if (baselineRec) {
                createdProgressIds.push(baselineRec.id);
              }
            }

            const changedKeySet = new Set<keyof DBData>(['tasks']);
            if (reconciled.changedOccurrences) changedKeySet.add('taskOccurrences');
            if (reconciled.changedProgress || createdProgressIds.length > 0) changedKeySet.add('progressRecords');
            const changedKeys = [...changedKeySet];
            return {
              changedKeys,
              data: { task: updatedTask },
              summary: `已更新任务「${updatedTask.title}」`,
              undoToken: serializeTypedUndoToken({
                kind: 'snapshot-restore',
                domain: 'tasks',
                previousSnapshot: previousTask,
                ...(createdProgressIds.length > 0 ? { createdProgressIds } : {}),
                ...(reconciled.previousTaskOccurrences.length > 0
                  ? { previousTaskOccurrences: reconciled.previousTaskOccurrences }
                  : {}),
                ...(reconciled.previousProgressRecords.length > 0
                  ? { previousProgressRecords: reconciled.previousProgressRecords }
                  : {}),
              }),
              mutatedCollections: changedKeys,
            };
          },
        },
      };
    },
  });

  const taskMarkStatusTool = buildWriteTool({
    name: 'task.markStatus',
    description: '标记单个任务状态',
    label: '标记任务状态',
    defaultRiskTier: 'tier_a',
    parameters: buildObjectSchema(['taskId', 'status'], {
      taskId: { type: 'string' },
      status: { type: 'string', enum: [...VALID_TASK_STATUSES] },
    }),
    validateArgs: (args) => {
      if (!isNonEmptyString(args.taskId)) {
        return { ok: false, error: 'task.markStatus 缺少有效 taskId' };
      }
      if (
        typeof args.status !== 'string'
        || !(VALID_TASK_STATUSES as readonly string[]).includes(args.status)
      ) {
        return { ok: false, error: 'task.markStatus status 无效' };
      }
      return {
        ok: true,
        normalized: {
          taskId: args.taskId.trim(),
          status: args.status,
        },
      };
    },
    prepare: (args, snapshot, ctx, nowIso) => {
      const taskId = args.taskId as string;
      const status = args.status as TaskStatus;
      const statusLabel = TASK_STATUS_LABELS[status] ?? '最新状态';

      const occTarget = resolveRecurringOccurrenceTarget(snapshot, taskId);
      if (occTarget) {
        return {
          ok: true,
          plan: {
            versionRefs: [
              { collection: 'tasks', entityId: occTarget.baseTask.id },
              ...(occTarget.existingRecord
                ? [{ collection: 'taskOccurrences' as const, entityId: occTarget.occurrenceId }]
                : []),
            ],
            targetCount: 1,
            label: '更新周期任务单日状态',
            summary: `将周期任务「${occTarget.baseTask.title}」在 ${occTarget.occurrenceDate} 标记为「${statusLabel}」`,
            mutate: (draft, writeNowIso) => {
              const existingInDraft = (draft.taskOccurrences ?? []).find((o) => o.id === occTarget.occurrenceId);
              const nextRec = buildOccurrenceRecordFromChanges(
                occTarget.baseTask,
                occTarget.occurrenceDate,
                existingInDraft,
                { status },
                writeNowIso,
              );
              const prevRec = upsertTaskOccurrenceInDraft(draft, nextRec);
              return {
                changedKeys: ['taskOccurrences'],
                data: { occurrence: nextRec, taskId: occTarget.baseTask.id, occurrenceDate: occTarget.occurrenceDate },
                summary: `已将周期任务「${occTarget.baseTask.title}」在 ${occTarget.occurrenceDate} 的状态更新为「${statusLabel}」`,
                undoToken: serializeTypedUndoToken(
                  prevRec
                    ? { kind: 'snapshot-restore', domain: 'taskOccurrences', previousSnapshot: prevRec }
                    : { kind: 'create-rollback', domain: 'taskOccurrences', entityId: nextRec.id },
                ),
                mutatedCollections: ['taskOccurrences'],
              };
            },
          },
        };
      }

      const target = (snapshot.tasks ?? []).find((t) => t.id === taskId && !t.deletedAt);
      if (!target) {
        return {
          ok: false,
          outcome: blockedOutcome('not_found', `未找到任务：${taskId}`, true),
        };
      }

      if (target.dateMode === 'recurring' && !target.occurrenceMeta && status === 'completed') {
        return {
          ok: false,
          outcome: blockedOutcome(
            'invalid_args',
            '周期母任务本身不能直接标为已完成；请指定具体日期的单日实例（如 taskId:YYYY-MM-DD）或改用 taskOccurrence.upsert。',
            true,
          ),
        };
      }
      if (isProjectTask(target) && (status === 'blocked' || status === 'in_review')) {
        return {
          ok: false,
          outcome: blockedOutcome(
            'invalid_args',
            '项目进度任务不支持 blocked / in_review 状态；如需暂停或搁置项目，请改用 taskProgress.set_status({ status: "paused" })。',
            true,
          ),
        };
      }

      const dayStartHour = normalizeDayStartHour(snapshot.settings?.schedule?.dayStartHour);
      const logicalToday = resolveLogicalTodayDate(ctx.nowIso, nowIso, dayStartHour);
      if (isProjectTask(target) && status !== 'completed') {
        const probeTask = applyManualProjectStatus(target, 'in_progress', logicalToday, dayStartHour);
        const probeStatus = getProjectStatus(
          { ...probeTask, updatedAt: target.updatedAt },
          logicalToday,
          dayStartHour,
        );
        if (probeStatus === 'completed') {
          return {
            ok: false,
            outcome: blockedOutcome(
              'conflict',
              '当前项目进度已达到目标值，无法直接改回未完成；如需重新开启，请先调高目标值或撤销多余进度记录。',
              true,
            ),
          };
        }
      }

      return {
        ok: true,
        plan: {
          versionRefs: [{ collection: 'tasks', entityId: target.id }],
          targetCount: 1,
          label: '更新待办状态',
          summary: `将任务「${target.title}」标记为「${statusLabel}」`,
          mutate: (draft, writeNowIso) => {
            const idx = (draft.tasks ?? []).findIndex((t) => t.id === taskId && !t.deletedAt);
            if (idx < 0) {
              return {
                changedKeys: [],
                data: { missing: true, taskId },
                summary: `任务已不存在：${taskId}`,
                mutatedCollections: [],
              };
            }
            const current = draft.tasks[idx];
            if (isProjectTask(current)) {
              const previousTask = structuredClone(current);
              const nextProjStatus = status === 'completed' ? 'completed' : 'in_progress';
              const manuallyUpdated = applyManualProjectStatus(
                current,
                nextProjStatus,
                logicalToday,
                dayStartHour,
              );
              const synced = syncProjectTask(manuallyUpdated, logicalToday, dayStartHour).task;
              const updatedTask: Task = {
                ...synced,
                updatedAt: writeNowIso,
              };
              draft.tasks = draft.tasks.map((item, i) => (i === idx ? updatedTask : item));
              return {
                changedKeys: ['tasks'],
                data: { task: updatedTask },
                summary: `已将项目任务「${updatedTask.title}」状态更新为「${statusLabel}」`,
                undoToken: serializeTypedUndoToken({
                  kind: 'snapshot-restore',
                  domain: 'tasks',
                  previousSnapshot: previousTask,
                }),
                mutatedCollections: ['tasks'],
              };
            }

            const updatedTask: Task = {
              ...current,
              status,
              updatedAt: writeNowIso,
            };
            draft.tasks = draft.tasks.map((item, i) => (i === idx ? updatedTask : item));

            return {
              changedKeys: ['tasks'],
              data: { task: updatedTask },
              summary: `已将任务「${updatedTask.title}」状态更新为「${statusLabel}」`,
              undoToken: serializeTypedUndoToken({
                kind: 'restore-fields',
                domain: 'tasks',
                entityId: updatedTask.id,
                previousFields: { status: current.status },
                previousUpdatedAt: current.updatedAt,
              }),
              mutatedCollections: ['tasks'],
            };
          },
        },
      };
    },
  });

  const taskSoftDeleteTool = buildWriteTool({
    name: 'task.softDelete',
    description: '软删除任务（移入回收站）',
    label: '删除任务',
    defaultRiskTier: 'tier_b',
    parameters: buildObjectSchema(['taskId'], {
      taskId: { type: 'string' },
    }),
    validateArgs: (args) => {
      if (!isNonEmptyString(args.taskId)) {
        return { ok: false, error: 'task.softDelete 缺少有效 taskId' };
      }
      return { ok: true, normalized: { taskId: args.taskId.trim() } };
    },
    prepare: (args, snapshot) => {
      const taskId = args.taskId as string;
      const occTarget = resolveRecurringOccurrenceTarget(snapshot, taskId);
      if (occTarget) {
        return {
          ok: true,
          plan: {
            versionRefs: [
              { collection: 'tasks', entityId: occTarget.baseTask.id },
              ...(occTarget.existingRecord
                ? [{ collection: 'taskOccurrences' as const, entityId: occTarget.occurrenceId }]
                : []),
            ],
            targetCount: 1,
            label: '跳过周期任务单日实例',
            summary: `跳过周期任务「${occTarget.baseTask.title}」在 ${occTarget.occurrenceDate} 的单日安排`,
            mutate: (draft, nowIso) => {
              const existingInDraft = (draft.taskOccurrences ?? []).find((o) => o.id === occTarget.occurrenceId);
              const nextRec = buildOccurrenceRecordFromChanges(
                occTarget.baseTask,
                occTarget.occurrenceDate,
                existingInDraft,
                { status: 'skipped' },
                nowIso,
              );
              const prevRec = upsertTaskOccurrenceInDraft(draft, nextRec);
              return {
                changedKeys: ['taskOccurrences'],
                data: { occurrence: nextRec, skipped: true },
                summary: `已跳过周期任务「${occTarget.baseTask.title}」在 ${occTarget.occurrenceDate} 的单日安排`,
                undoToken: serializeTypedUndoToken(
                  prevRec
                    ? { kind: 'snapshot-restore', domain: 'taskOccurrences', previousSnapshot: prevRec }
                    : { kind: 'create-rollback', domain: 'taskOccurrences', entityId: nextRec.id },
                ),
                mutatedCollections: ['taskOccurrences'],
              };
            },
          },
        };
      }

      const target = (snapshot.tasks ?? []).find((t) => t.id === taskId && !t.deletedAt);
      if (!target) {
        return {
          ok: false,
          outcome: blockedOutcome('not_found', `未找到可删除的任务：${taskId}`, true),
        };
      }

      return {
        ok: true,
        plan: {
          versionRefs: [{ collection: 'tasks', entityId: target.id }],
          targetCount: 1,
          label: '删除任务（移入回收站）',
          summary: `将任务「${target.title}」移入回收站`,
          mutate: (draft, nowIso) => {
            const idx = (draft.tasks ?? []).findIndex((t) => t.id === taskId && !t.deletedAt);
            if (idx < 0) {
              return {
                changedKeys: [],
                data: { missing: true, taskId },
                summary: `任务已不存在或已被删除：${taskId}`,
                mutatedCollections: [],
              };
            }
            const current = draft.tasks[idx];
            const deletedTask: Task = {
              ...current,
              updatedAt: nowIso,
              deletedAt: nowIso,
            };
            draft.tasks = draft.tasks.map((item, i) => (i === idx ? deletedTask : item));

            return {
              changedKeys: ['tasks'],
              data: { task: deletedTask },
              summary: `已将任务「${deletedTask.title}」移入回收站`,
              undoToken: serializeTypedUndoToken({
                kind: 'restore-soft-delete',
                domain: 'tasks',
                entityId: deletedTask.id,
                previousUpdatedAt: current.updatedAt,
                previousDeletedAt: current.deletedAt ?? null,
              }),
              mutatedCollections: ['tasks'],
            };
          },
        },
      };
    },
  });

  const taskRestoreTool = buildWriteTool({
    name: 'task.restore',
    description: '从回收站恢复已软删除任务',
    label: '恢复已删除任务',
    defaultRiskTier: 'tier_a',
    parameters: buildObjectSchema(['taskId'], {
      taskId: { type: 'string' },
    }),
    validateArgs: (args) => {
      if (!isNonEmptyString(args.taskId)) {
        return { ok: false, error: 'task.restore 缺少有效 taskId' };
      }
      return { ok: true, normalized: { taskId: args.taskId.trim() } };
    },
    prepare: (args, snapshot) => {
      const taskId = args.taskId as string;
      const target = (snapshot.tasks ?? []).find((t) => t.id === taskId && Boolean(t.deletedAt));
      if (!target) {
        return {
          ok: false,
          outcome: blockedOutcome('not_found', `未找到可恢复的已删除任务：${taskId}`, true),
        };
      }
      return {
        ok: true,
        plan: {
          versionRefs: [{ collection: 'tasks', entityId: target.id }],
          targetCount: 1,
          label: '恢复任务',
          summary: `从回收站恢复任务「${target.title}」`,
          mutate: (draft, writeNowIso) => {
            const idx = (draft.tasks ?? []).findIndex((t) => t.id === target.id);
            if (idx < 0) {
              return {
                changedKeys: [],
                data: { missing: true, taskId: target.id },
                summary: `任务已不存在：${target.id}`,
                mutatedCollections: [],
              };
            }
            const prev = draft.tasks[idx];
            const deletedAtMs = prev.deletedAt ? Date.parse(prev.deletedAt) : Number.NaN;
            let restored: Task = {
              ...prev,
              deletedAt: null,
              updatedAt: writeNowIso,
            };
            const changedKeys: Array<keyof DBData> = ['tasks'];
            let createdProgressIds: string[] = [];
            let previousTaskProgressRecords: ProgressRecord[] = [];
            const dayStartHour = normalizeDayStartHour(draft.settings?.schedule?.dayStartHour);
            const logicalToday = formatLogicalDate(new Date(writeNowIso), dayStartHour);
            const taskMap = new Map((draft.tasks ?? []).map((item) => [item.id, item] as const));
            const focusLogs = Array.isArray(draft.focusLogs) ? draft.focusLogs : [];
            const existingProgress = draft.progressRecords ?? [];

            const activeFocusDuration = focusLogs
              .filter((log) => (
                !log.deletedAt
                && resolveFocusTaskTargetId(log.taskId, taskMap) === prev.id
                && Number(log.duration) > 0
              ))
              .reduce((sum, log) => sum + Number(log.duration || 0), 0);
            const focusDurationAtDelete = focusLogs
              .filter((log) => {
                if (resolveFocusTaskTargetId(log.taskId, taskMap) !== prev.id || !(Number(log.duration) > 0)) {
                  return false;
                }
                const createdMs = log.createdAt ? Date.parse(log.createdAt) : Number.NaN;
                if (Number.isFinite(deletedAtMs) && Number.isFinite(createdMs) && createdMs > deletedAtMs) {
                  return false;
                }
                if (!log.deletedAt) {
                  return true;
                }
                const logDeletedMs = Date.parse(log.deletedAt);
                return Number.isFinite(deletedAtMs) && Number.isFinite(logDeletedMs) && logDeletedMs > deletedAtMs;
              })
              .reduce((sum, log) => sum + Number(log.duration || 0), 0);
            const hasTaskFocusLogs = focusLogs.some(
              (log) => resolveFocusTaskTargetId(log.taskId, taskMap) === prev.id,
            );
            const manualTimeSpentBaseline = Math.max(
              0,
              Math.round(Number(prev.timeSpent || 0)) - Math.round(focusDurationAtDelete),
            );
            const reconciledTimeSpent = Math.min(
              MAX_SAFE_PROGRESS_VALUE,
              Math.max(0, manualTimeSpentBaseline + Math.round(activeFocusDuration)),
            );
            if (hasTaskFocusLogs || activeFocusDuration > Number(restored.timeSpent || 0)) {
              restored = { ...restored, timeSpent: reconciledTimeSpent };
            }

            if (restored.dateMode === 'progress' && restored.progressConfig?.type === 'time' && restored.progressConfig.unit !== '天') {
              const manualMinutes = existingProgress
                .filter(
                  (record) =>
                    record.taskId === prev.id
                    && record.unitType === 'minute'
                    && record.source !== 'focus'
                    && !record.deletedAt,
                )
                .reduce((sum, record) => sum + (Number.isFinite(Number(record.delta)) ? Number(record.delta) : 0), 0);
              const totalMinutes = Math.min(
                MAX_SAFE_PROGRESS_VALUE,
                Math.max(0, Math.round(activeFocusDuration + manualMinutes)),
              );
              restored = {
                ...restored,
                timeSpent: totalMinutes,
                progressConfig: {
                  ...restored.progressConfig,
                  currentCount: totalMinutes,
                },
              };
              restored = syncProjectTask(restored, logicalToday, dayStartHour).task;
            } else if (restored.dateMode === 'progress' && restored.progressConfig?.unit === '天') {
              const taskFocusLogs = focusLogs.filter(
                (log) => resolveFocusTaskTargetId(log.taskId, taskMap) === prev.id,
              );
              const existingFocusRecords = existingProgress.filter(
                (record) => record.taskId === prev.id && record.source === 'focus' && record.unitType === 'day',
              );
              const existingFocusMap = new Map(
                existingFocusRecords.map((record) => [record.id, record]),
              );
              previousTaskProgressRecords = existingFocusRecords.map((record) => ({ ...record }));
              const rebuilt = buildFocusDayRecords(
                taskFocusLogs,
                existingProgress,
                [restored],
                writeNowIso,
              );
              createdProgressIds = rebuilt
                .filter((record) => !existingFocusMap.has(record.id))
                .map((record) => record.id);
              const others = existingProgress.filter(
                (record) => !(record.taskId === prev.id && record.source === 'focus' && record.unitType === 'day'),
              );
              const nextProgress = [...others, ...rebuilt];
              const progressChanged =
                rebuilt.length !== existingFocusRecords.length
                || rebuilt.some((record) => !existingFocusRecords.some(
                  (old) => old.id === record.id && old.delta === record.delta && old.deletedAt === record.deletedAt,
                ));
              if (progressChanged) {
                draft.progressRecords = nextProgress;
                changedKeys.push('progressRecords');
              }

              const oldFocusDayCount = existingFocusRecords
                .filter((record) => !record.deletedAt)
                .reduce((sum, record) => sum + (Number.isFinite(Number(record.delta)) ? Number(record.delta) : 0), 0);
              const newFocusDayCount = rebuilt
                .filter((record) => !record.deletedAt)
                .reduce((sum, record) => sum + (Number.isFinite(Number(record.delta)) ? Number(record.delta) : 0), 0);
              const nonFocusDayDeltaWhileDeleted = computeNonFocusProgressDeltaWhileDeleted(
                existingProgress,
                prev.id,
                'day',
                deletedAtMs,
              );

              const savedCurrentCount = Math.max(0, Math.round(Number(prev.progressConfig?.currentCount || 0)));
              const manualBaseline = Math.max(0, savedCurrentCount - oldFocusDayCount);
              const reconciledDays = Math.min(
                MAX_SAFE_PROGRESS_VALUE,
                Math.max(0, manualBaseline + newFocusDayCount + nonFocusDayDeltaWhileDeleted),
              );
              const nextCount = clampDaysCount(
                reconciledDays,
                resolveProjectStartDate(restored, dayStartHour),
                logicalToday,
              );
              if (restored.progressConfig.currentCount !== nextCount) {
                restored = {
                  ...restored,
                  progressConfig: {
                    ...restored.progressConfig,
                    currentCount: nextCount,
                  },
                };
              }
              restored = syncProjectTask(restored, logicalToday, dayStartHour).task;
            } else if (restored.dateMode === 'progress' && restored.progressConfig) {
              // LM-007: AI 端恢复计次型项目同步对账回收站期间新增或撤销的 count 流水净变化
              const countDeltaWhileDeleted = computeNonFocusProgressDeltaWhileDeleted(
                existingProgress,
                prev.id,
                'count',
                deletedAtMs,
              );
              if (countDeltaWhileDeleted !== 0) {
                const rawSavedCount = Math.round(Number(restored.progressConfig.currentCount || 0));
                const savedCount = Number.isFinite(rawSavedCount) ? Math.max(0, rawSavedCount) : 0;
                const nextCount = Math.min(
                  MAX_SAFE_PROGRESS_VALUE,
                  Math.max(0, savedCount + countDeltaWhileDeleted),
                );
                if (nextCount !== restored.progressConfig.currentCount) {
                  restored = {
                    ...restored,
                    progressConfig: {
                      ...restored.progressConfig,
                      currentCount: nextCount,
                    },
                  };
                }
              }
              restored = syncProjectTask(restored, logicalToday, dayStartHour).task;
            }
            draft.tasks = (draft.tasks ?? []).map((t, i) => (i === idx ? restored : t));
            return {
              changedKeys,
              data: { task: restored },
              summary: `已恢复任务「${restored.title}」`,
              undoToken: serializeTypedUndoToken({
                kind: 'restore-fields',
                domain: 'tasks',
                entityId: prev.id,
                previousFields: {
                  deletedAt: prev.deletedAt ?? undefined,
                  timeSpent: prev.timeSpent,
                  status: prev.status,
                  ...(prev.progressConfig ? { progressConfig: prev.progressConfig } : {}),
                  projectMeta: prev.projectMeta,
                },
                previousUpdatedAt: prev.updatedAt,
                ...(createdProgressIds.length > 0 ? { createdProgressIds } : {}),
                ...(changedKeys.includes('progressRecords') && previousTaskProgressRecords.length > 0
                  ? { previousProgressRecords: previousTaskProgressRecords }
                  : {}),
              }),
              mutatedCollections: changedKeys,
            };
          },
        },
      };
    },
  });

  return [
    taskCreateTool,
    taskUpdateFieldsTool,
    taskMarkStatusTool,
    taskSoftDeleteTool,
    taskRestoreTool,
  ];
};
