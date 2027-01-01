import type {
  AppSettingsPatch,
  Countdown,
  Course,
  CourseException,
  DailyJournal,
  DailyWater,
  DateMode,
  DietFavorite,
  DietFeeling,
  DietRecord,
  FocusLog,
  FoodSource,
  Habit,
  HabitRecord,
  MealType,
  ProgressRecord,
  ProjectKind,
  ReflectionLetter,
  Semester,
  SleepQuality,
  SleepRecord,
  Task,
  TaskOccurrenceRecord,
  TaskQuadrant,
  TaskScene,
  TaskStatus,
  WaterIntake,
  WeeklyReview,
} from '@/shared/desktopCore';
import { applyGuardedProfileMutation, consolidateMemories, saveGuardedMemoryFact } from './memoryEngine';
import { findSensitiveSettingsField, hasExplicitTierCFlagDeep } from './riskPolicyAndOcc';
import {
  generateStableId,
  isNotDeletedRecord,
  isPlainRecord,
  isValidIsoDate,
  type MobileRegisteredTool,
  type MobileToolExecutionContext,
  type MobileToolOutcome,
} from './toolTypes';
import { createEntityUndoOp } from './undoEngine';

const VALID_DATE_MODES: readonly DateMode[] = ['single', 'range', 'recurring', 'progress'];
const VALID_PROJECT_KINDS: readonly ProjectKind[] = ['stage', 'continuous'];
const VALID_TASK_STATUSES: readonly TaskStatus[] = ['todo', 'blocked', 'in_review', 'completed'];
const VALID_TASK_SCENES: readonly TaskScene[] = ['life', 'study', 'internship', 'club', 'self_growth', 'finance'];
const VALID_TASK_QUADRANTS: readonly TaskQuadrant[] = ['q1', 'q2', 'q3', 'q4', 'someday'];
const VALID_MEAL_TYPES: readonly MealType[] = ['breakfast', 'lunch', 'dinner', 'snack'];
const VALID_FEELINGS: readonly DietFeeling[] = ['hungry', 'perfect', 'full', 'stuffed', 'greasy', 'light'];

let idCounter = 0;
const nextId = (prefix: string, nowIso: string): string => {
  idCounter += 1;
  return generateStableId(prefix, nowIso, idCounter);
};

const toMinutes = (val: number, unit: string): number => {
  if (unit === '小时' || unit === 'h' || unit === 'hr' || unit === 'hrs') {
    return Math.round(val * 60);
  }
  return Math.round(val);
};

export interface TaskDateModeValidationResult {
  ok: true;
  normalized: Record<string, unknown>;
}

/**
 * 严格遵循 ISS-060 的任务 `dateMode` 与 `progressConfig` / `projectKind` 校验器。
 */
export const validateTaskDateModeArgs = (
  raw: Record<string, unknown>,
  requireChangesNonEmpty = false,
): TaskDateModeValidationResult | { ok: false; error: string } => {
  const source = isPlainRecord(raw.changes) ? raw.changes : raw;
  const normalized: Record<string, unknown> = {};

  const copyString = (key: string): { ok: true } | { ok: false; error: string } => {
    const val = source[key];
    if (val === undefined) return { ok: true };
    if (typeof val !== 'string') return { ok: false, error: `${key} 必须是字符串` };
    normalized[key] = val.trim();
    return { ok: true };
  };

  for (const key of ['title', 'description', 'color']) {
    const check = copyString(key);
    if (!check.ok) return check;
  }

  for (const dateKey of ['planDate', 'startDate']) {
    const val = source[dateKey];
    if (val !== undefined) {
      if (!isValidIsoDate(val)) return { ok: false, error: `${dateKey} 必须是合法的 YYYY-MM-DD 日期` };
      normalized[dateKey] = val;
    }
  }

  if (source.endDate !== undefined) {
    if (source.endDate === null) {
      normalized.endDate = null;
    } else if (!isValidIsoDate(source.endDate)) {
      return { ok: false, error: 'endDate 必须是合法的 YYYY-MM-DD 日期或 null' };
    } else {
      normalized.endDate = source.endDate;
    }
  }

  if (source.dateMode !== undefined) {
    if (
      typeof source.dateMode !== 'string'
      || !(VALID_DATE_MODES as readonly string[]).includes(source.dateMode)
    ) {
      return { ok: false, error: 'dateMode 仅支持 single / range / recurring / progress' };
    }
    normalized.dateMode = source.dateMode;
  }

  if (source.projectKind !== undefined) {
    if (
      typeof source.projectKind !== 'string'
      || !(VALID_PROJECT_KINDS as readonly string[]).includes(source.projectKind)
    ) {
      return { ok: false, error: 'projectKind 仅支持 stage 或 continuous' };
    }
    normalized.projectKind = source.projectKind;
  }

  if (source.progressConfig !== undefined) {
    if (!isPlainRecord(source.progressConfig)) {
      return { ok: false, error: 'progressConfig 必须是对象' };
    }
    const type = source.progressConfig.type === 'time' ? 'time' : 'count';
    const total = Number(source.progressConfig.total);
    const unit = typeof source.progressConfig.unit === 'string' && source.progressConfig.unit.trim()
      ? source.progressConfig.unit.trim()
      : type === 'time'
        ? '分钟'
        : '次';
    if (!Number.isFinite(total) || total <= 0) {
      return { ok: false, error: 'progressConfig.total 必须是大于 0 的数字' };
    }
    const rawCurrent = source.progressConfig.currentCount;
    const currentCount =
      typeof rawCurrent === 'number' && Number.isFinite(rawCurrent) && rawCurrent >= 0
        ? rawCurrent
        : undefined;
    normalized.progressConfig = {
      type,
      total,
      unit,
      ...(currentCount !== undefined ? { currentCount } : {}),
    };
  }

  if (source.recurringRule !== undefined) {
    if (!isPlainRecord(source.recurringRule)) {
      return { ok: false, error: 'recurringRule 必须是对象' };
    }
    const freq = source.recurringRule.frequency;
    const interval = Number(source.recurringRule.interval ?? 1);
    if (
      freq !== 'daily'
      && freq !== 'weekly'
      && freq !== 'monthly'
      && freq !== 'yearly'
    ) {
      return { ok: false, error: 'recurringRule.frequency 仅支持 daily / weekly / monthly / yearly' };
    }
    if (!Number.isInteger(interval) || interval < 1) {
      return { ok: false, error: 'recurringRule.interval 必须是正整数' };
    }
    normalized.recurringRule = {
      frequency: freq,
      interval,
      ...(Array.isArray(source.recurringRule.byDay) ? { byDay: source.recurringRule.byDay } : {}),
      ...(isValidIsoDate(source.recurringRule.until) ? { until: source.recurringRule.until } : {}),
    };
  }

  if (source.estimatedTime !== undefined) {
    const val = Number(source.estimatedTime);
    if (!Number.isFinite(val) || val < 0 || val > 100_000) {
      return { ok: false, error: 'estimatedTime 必须是 0..100000 的数字' };
    }
    normalized.estimatedTime = Math.round(val);
  }
  if (typeof source.startTime === 'string') normalized.startTime = source.startTime.trim();
  if (typeof source.endTime === 'string') normalized.endTime = source.endTime.trim();
  if (
    typeof source.scene === 'string'
    && (VALID_TASK_SCENES as readonly string[]).includes(source.scene)
  ) {
    normalized.scene = source.scene;
  }
  if (
    typeof source.quadrant === 'string'
    && (VALID_TASK_QUADRANTS as readonly string[]).includes(source.quadrant)
  ) {
    normalized.quadrant = source.quadrant;
  }
  if (
    typeof source.status === 'string'
    && (VALID_TASK_STATUSES as readonly string[]).includes(source.status)
  ) {
    normalized.status = source.status;
  }
  if (typeof source.isDailyPlan === 'boolean') {
    normalized.isDailyPlan = source.isDailyPlan;
  }

  if (requireChangesNonEmpty && Object.keys(normalized).length === 0) {
    return { ok: false, error: 'changes 不能为空' };
  }

  if (
    typeof normalized.startDate === 'string'
    && typeof normalized.endDate === 'string'
    && normalized.endDate < normalized.startDate
  ) {
    return { ok: false, error: 'endDate 不能早于 startDate' };
  }

  if (
    normalized.dateMode === 'range'
    && (typeof normalized.startDate !== 'string' || typeof normalized.endDate !== 'string')
  ) {
    return { ok: false, error: 'range 模式必须同时提供 startDate 与 endDate' };
  }

  if (normalized.dateMode === 'recurring' && normalized.endDate !== undefined && normalized.endDate !== null) {
    return { ok: false, error: 'recurring 模式不能同时设置 endDate' };
  }

  if (
    normalized.dateMode !== undefined
    && normalized.dateMode !== 'progress'
    && (normalized.progressConfig !== undefined || normalized.projectKind !== undefined)
  ) {
    return { ok: false, error: '非 progress 模式不能设置 progressConfig 或 projectKind' };
  }

  if (normalized.projectKind === 'continuous' && typeof normalized.endDate === 'string') {
    return { ok: false, error: '持续型进度任务（continuous）不能设置 endDate' };
  }

  return { ok: true, normalized };
};

const applyTaskPatchToEntity = (
  current: Task | null,
  patch: Record<string, unknown>,
  nowIso: string,
  logicalToday: string,
): Task => {
  const base: Task = current ?? {
    id: nextId('task', nowIso),
    title: typeof patch.title === 'string' && patch.title ? patch.title : '新任务',
    status: 'todo',
    isDailyPlan: true,
    timeSpent: 0,
    planDate: logicalToday,
    startDate: logicalToday,
    dateMode: 'single',
    createdAt: nowIso,
    updatedAt: nowIso,
    deletedAt: null,
  };

  const incomingProgress = isPlainRecord(patch.progressConfig) ? patch.progressConfig : undefined;
  const incomingProjectKind =
    patch.projectKind === 'stage' || patch.projectKind === 'continuous'
      ? patch.projectKind
      : undefined;
  const effectiveDateMode: DateMode =
    typeof patch.dateMode === 'string'
      ? (patch.dateMode as DateMode)
      : incomingProgress || incomingProjectKind
        ? 'progress'
        : base.dateMode ?? 'single';

  const {
    progressConfig: _rawProg,
    projectKind: _rawKind,
    endDate: rawEndDate,
    ...rest
  } = patch;

  const nextTask: Task = {
    ...base,
    ...(rest as Partial<Task>),
    dateMode: effectiveDateMode,
    ...(typeof rawEndDate === 'string' ? { endDate: rawEndDate } : {}),
    updatedAt: nowIso,
  };

  if (rawEndDate === null || incomingProjectKind === 'continuous') {
    delete nextTask.endDate;
  }

  if (effectiveDateMode === 'progress') {
    const resolvedStart = nextTask.startDate ?? nextTask.planDate ?? logicalToday;
    nextTask.startDate = resolvedStart;
    nextTask.planDate = nextTask.planDate ?? resolvedStart;
    const prevCfg = base.progressConfig;
    const type = incomingProgress?.type === 'time' ? 'time' : (prevCfg?.type ?? 'count');
    const unit = typeof incomingProgress?.unit === 'string' ? incomingProgress.unit : (prevCfg?.unit ?? '次');
    const total = typeof incomingProgress?.total === 'number' ? incomingProgress.total : (prevCfg?.total ?? 10);
    const isNonDayTime = type === 'time' && unit !== '天';
    let currentCount = prevCfg?.currentCount ?? 0;
    if (typeof incomingProgress?.currentCount === 'number') {
      currentCount = isNonDayTime ? toMinutes(incomingProgress.currentCount, unit) : incomingProgress.currentCount;
      if (isNonDayTime) nextTask.timeSpent = currentCount;
    }
    nextTask.progressConfig = {
      type,
      total,
      unit,
      currentCount,
      logs: prevCfg?.logs ? [...prevCfg.logs] : [],
    };
    const kind: ProjectKind = incomingProjectKind ?? (nextTask.endDate ? 'stage' : 'continuous');
    if (kind === 'continuous') {
      delete nextTask.endDate;
    }
    nextTask.projectMeta = {
      kind,
      status: currentCount >= total ? 'completed' : currentCount > 0 ? 'in_progress' : 'not_started',
      manualStatus: null,
    };
  } else if (patch.dateMode !== undefined) {
    delete nextTask.progressConfig;
    delete nextTask.projectMeta;
    if (effectiveDateMode === 'single' || effectiveDateMode === 'recurring') {
      if (rawEndDate === undefined) delete nextTask.endDate;
    }
  }

  return nextTask;
};

const blocked = (code: string, message: string, recoverable = true): MobileToolOutcome => ({
  kind: 'blocked',
  code,
  message,
  recoverable,
});

const parseMinutesBetween = (bedTime: string, wakeTime: string): number => {
  const b = bedTime.match(/^(\d{1,2}):(\d{2})/);
  const w = wakeTime.match(/^(\d{1,2}):(\d{2})/);
  if (!b || !w) return 0;
  const bm = Number(b[1]) * 60 + Number(b[2]);
  const wm = Number(w[1]) * 60 + Number(w[2]);
  return wm >= bm ? wm - bm : 1440 - bm + wm;
};

const saveTaskAndEmit = async (
  ctx: MobileToolExecutionContext,
  toolName: string,
  summary: string,
  before: Task | null,
  after: Task,
): Promise<MobileToolOutcome> => {
  await ctx.internals.collections.upsertEntity('tasks', after);
  ctx.internals.emitChange('tasks', after.id);
  const undoToken = ctx.undoEngine.register({
    toolName,
    summary,
    createdAt: ctx.nowIso,
    operations: [createEntityUndoOp('tasks', after.id, before, after)],
  });
  return {
    kind: 'ok',
    data: { task: after },
    summary,
    undoToken,
    changedKeys: [`tasks:${after.id}`],
  };
};

export const createWriteTools = (): MobileRegisteredTool[] => [
  // ============ CORE WRITES (26) ============
  {
    definition: {
      name: 'task.create',
      description: '创建一条任务（支持 single / range / recurring / progress 四种 dateMode）。',
      parameters: {
        type: 'object',
        required: ['title'],
        properties: {
          title: { type: 'string' },
          description: { type: 'string' },
          planDate: { type: 'string' },
          startDate: { type: 'string' },
          endDate: { type: 'string' },
          dateMode: { type: 'string', enum: [...VALID_DATE_MODES] },
          projectKind: { type: 'string', enum: [...VALID_PROJECT_KINDS] },
          progressConfig: { type: 'object' },
          recurringRule: { type: 'object' },
          estimatedTime: { type: 'number' },
          startTime: { type: 'string' },
          endTime: { type: 'string' },
          scene: { type: 'string' },
          quadrant: { type: 'string' },
          isDailyPlan: { type: 'boolean' },
        },
      },
    },
    riskTier: 'tier_a',
    readOnly: false,
    validateArgs: (args) => {
      if (typeof args.title !== 'string' || !args.title.trim()) {
        return { ok: false, error: 'title 不能为空' };
      }
      const check = validateTaskDateModeArgs(args, false);
      return check.ok ? { ok: true, normalized: check.normalized } : check;
    },
    execute: async (args, ctx) => {
      const check = validateTaskDateModeArgs(args, false);
      if (!check.ok) return blocked('invalid_args', check.error);
      const task = applyTaskPatchToEntity(null, check.normalized, ctx.nowIso, ctx.logicalToday);
      return saveTaskAndEmit(ctx, 'task.create', `已创建任务「${task.title}」`, null, task);
    },
  },
  {
    definition: {
      name: 'task.updateFields',
      description: '更新任务字段（标题/日期/dateMode/progressConfig 等高影响变更会升级为待审批）。',
      parameters: {
        type: 'object',
        required: ['taskId'],
        properties: {
          taskId: { type: 'string' },
          changes: { type: 'object' },
        },
      },
    },
    riskTier: 'tier_a',
    readOnly: false,
    validateArgs: (args) => {
      if (typeof args.taskId !== 'string' || !args.taskId.trim()) {
        return { ok: false, error: 'taskId 不能为空' };
      }
      const check = validateTaskDateModeArgs(args, true);
      return check.ok ? { ok: true, normalized: { taskId: args.taskId.trim(), changes: check.normalized } } : check;
    },
    execute: async (args, ctx) => {
      const taskId = typeof args.taskId === 'string' ? args.taskId.trim() : '';
      const before = await ctx.internals.collections.getEntityById('tasks', taskId);
      if (!before || !isNotDeletedRecord(before)) return blocked('not_found', `未找到任务 ${taskId}`);
      const check = validateTaskDateModeArgs(args, true);
      if (!check.ok) return blocked('invalid_args', check.error);
      const after = applyTaskPatchToEntity(before, check.normalized, ctx.nowIso, ctx.logicalToday);
      return saveTaskAndEmit(ctx, 'task.updateFields', `已更新任务「${after.title}」`, before, after);
    },
  },
  {
    definition: {
      name: 'task.markStatus',
      description: '修改任务完成状态。',
      parameters: {
        type: 'object',
        required: ['taskId', 'status'],
        properties: {
          taskId: { type: 'string' },
          status: { type: 'string', enum: [...VALID_TASK_STATUSES] },
        },
      },
    },
    riskTier: 'tier_a',
    readOnly: false,
    execute: async (args, ctx) => {
      const taskId = typeof args.taskId === 'string' ? args.taskId.trim() : '';
      const status = args.status as TaskStatus;
      if (!(VALID_TASK_STATUSES as readonly string[]).includes(status)) {
        return blocked('invalid_args', 'status 仅支持 todo / blocked / in_review / completed');
      }
      const before = await ctx.internals.collections.getEntityById('tasks', taskId);
      if (!before || !isNotDeletedRecord(before)) return blocked('not_found', `未找到任务 ${taskId}`);
      const after: Task = { ...before, status, updatedAt: ctx.nowIso };
      return saveTaskAndEmit(ctx, 'task.markStatus', `已将「${after.title}」状态更新为 ${status}`, before, after);
    },
  },
  {
    definition: {
      name: 'task.softDelete',
      description: '将任务软删除移入回收站（需用户确认）。',
      parameters: {
        type: 'object',
        required: ['taskId'],
        properties: { taskId: { type: 'string' } },
      },
    },
    riskTier: 'tier_b',
    readOnly: false,
    execute: async (args, ctx) => {
      const taskId = typeof args.taskId === 'string' ? args.taskId.trim() : '';
      const before = await ctx.internals.collections.getEntityById('tasks', taskId);
      if (!before || !isNotDeletedRecord(before)) return blocked('not_found', `未找到任务 ${taskId}`);
      await ctx.internals.collections.softDeleteEntity('tasks', taskId, ctx.nowIso);
      ctx.internals.emitChange('tasks', taskId);
      const after: Task = { ...before, deletedAt: ctx.nowIso, updatedAt: ctx.nowIso };
      const undoToken = ctx.undoEngine.register({
        toolName: 'task.softDelete',
        summary: `已删除任务「${before.title}」`,
        createdAt: ctx.nowIso,
        operations: [createEntityUndoOp('tasks', taskId, before, after)],
      });
      return {
        kind: 'ok',
        data: { taskId, deletedAt: ctx.nowIso },
        summary: `已将任务「${before.title}」移入回收站。`,
        undoToken,
        changedKeys: [`tasks:${taskId}`],
      };
    },
  },
  {
    definition: {
      name: 'tasks.batch_reschedule',
      description: '批量顺延或改期多个任务（需用户确认）。',
      parameters: {
        type: 'object',
        required: ['taskIds', 'planDate'],
        properties: {
          taskIds: { type: 'array', items: { type: 'string' } },
          planDate: { type: 'string' },
        },
      },
    },
    riskTier: 'tier_b',
    readOnly: false,
    execute: async (args, ctx) => {
      const taskIds = Array.isArray(args.taskIds) ? args.taskIds.filter((x): x is string => typeof x === 'string') : [];
      const planDate = isValidIsoDate(args.planDate) ? args.planDate : null;
      if (taskIds.length === 0 || !planDate) return blocked('invalid_args', '需提供非空 taskIds 与合法 planDate');
      const ops = [];
      const updatedIds: string[] = [];
      for (const id of taskIds) {
        const before = await ctx.internals.collections.getEntityById('tasks', id);
        if (!before || !isNotDeletedRecord(before)) continue;
        const after: Task = { ...before, planDate, startDate: planDate, updatedAt: ctx.nowIso };
        await ctx.internals.collections.upsertEntity('tasks', after);
        ctx.internals.emitChange('tasks', id);
        ops.push(createEntityUndoOp('tasks', id, before, after));
        updatedIds.push(id);
      }
      const undoToken = ctx.undoEngine.register({
        toolName: 'tasks.batch_reschedule',
        summary: `已批量改期 ${updatedIds.length} 项任务至 ${planDate}`,
        createdAt: ctx.nowIso,
        operations: ops,
      });
      return {
        kind: 'ok',
        data: { updatedIds, planDate },
        summary: `已将 ${updatedIds.length} 项任务改期至 ${planDate}。`,
        undoToken,
        changedKeys: updatedIds.map((id) => `tasks:${id}`),
      };
    },
  },
  {
    definition: {
      name: 'progress.log',
      description: '为进度型任务追加一条进度增量记录。',
      parameters: {
        type: 'object',
        required: ['taskId', 'delta'],
        properties: {
          taskId: { type: 'string' },
          delta: { type: 'number' },
          note: { type: 'string' },
          date: { type: 'string' },
        },
      },
    },
    riskTier: 'tier_a',
    readOnly: false,
    execute: async (args, ctx) => {
      const taskId = typeof args.taskId === 'string' ? args.taskId.trim() : '';
      const delta = Number(args.delta);
      if (!taskId || !Number.isFinite(delta) || delta === 0) {
        return blocked('invalid_args', '需提供有效 taskId 与非零 delta');
      }
      const task = await ctx.internals.collections.getEntityById('tasks', taskId);
      if (!task || !isNotDeletedRecord(task)) return blocked('not_found', `未找到任务 ${taskId}`);
      const date = isValidIsoDate(args.date) ? args.date : ctx.logicalToday;
      const unitType = task.progressConfig?.type === 'time'
        ? task.progressConfig.unit === '天' ? 'day' : 'minute'
        : 'count';
      const rec: ProgressRecord = {
        id: nextId('pr', ctx.nowIso),
        taskId,
        date,
        unitType,
        delta,
        note: typeof args.note === 'string' ? args.note.trim() : undefined,
        source: 'daily',
        createdAt: ctx.nowIso,
        updatedAt: ctx.nowIso,
      };
      await ctx.internals.collections.upsertEntity('progressRecords', rec);
      const nextCount = Math.max(0, (task.progressConfig?.currentCount ?? 0) + delta);
      const updatedTask: Task = task.progressConfig
        ? {
            ...task,
            progressConfig: { ...task.progressConfig, currentCount: nextCount },
            updatedAt: ctx.nowIso,
          }
        : { ...task, updatedAt: ctx.nowIso };
      await ctx.internals.collections.upsertEntity('tasks', updatedTask);
      ctx.internals.emitChange('progressRecords', rec.id);
      ctx.internals.emitChange('tasks', taskId);
      const undoToken = ctx.undoEngine.register({
        toolName: 'progress.log',
        summary: `已为「${task.title}」记录进度 ${delta > 0 ? `+${delta}` : delta}`,
        createdAt: ctx.nowIso,
        operations: [
          createEntityUndoOp('progressRecords', rec.id, null, rec),
          createEntityUndoOp('tasks', taskId, task, updatedTask),
        ],
      });
      return {
        kind: 'ok',
        data: { record: rec, currentCount: nextCount },
        summary: `已记录「${task.title}」进度变化 ${delta}。`,
        undoToken,
      };
    },
  },
  {
    definition: {
      name: 'taskProgress.set_status',
      description: '更新进度型任务的手动阶段状态。',
      parameters: {
        type: 'object',
        required: ['taskId', 'status'],
        properties: {
          taskId: { type: 'string' },
          status: { type: 'string', enum: ['not_started', 'in_progress', 'paused', 'completed'] },
        },
      },
    },
    riskTier: 'tier_a',
    readOnly: false,
    execute: async (args, ctx) => {
      const taskId = typeof args.taskId === 'string' ? args.taskId.trim() : '';
      const before = await ctx.internals.collections.getEntityById('tasks', taskId);
      if (!before || !isNotDeletedRecord(before)) return blocked('not_found', `未找到任务 ${taskId}`);
      const status = args.status as 'not_started' | 'in_progress' | 'paused' | 'completed';
      const after: Task = {
        ...before,
        projectMeta: {
          ...(before.projectMeta ?? { kind: before.endDate ? 'stage' : 'continuous', status }),
          status,
          manualStatus: status === 'paused' || status === 'not_started' ? status : null,
        },
        updatedAt: ctx.nowIso,
      };
      return saveTaskAndEmit(ctx, 'taskProgress.set_status', `已更新进度状态为 ${status}`, before, after);
    },
  },
  {
    definition: {
      name: 'sleep.upsert',
      description: '新增或更新某日睡眠记录。',
      parameters: {
        type: 'object',
        required: ['date', 'bedTime', 'wakeTime'],
        properties: {
          date: { type: 'string' },
          bedTime: { type: 'string' },
          wakeTime: { type: 'string' },
          quality: { type: 'number' },
          memo: { type: 'string' },
        },
      },
    },
    riskTier: 'tier_a',
    readOnly: false,
    execute: async (args, ctx) => {
      const date = isValidIsoDate(args.date) ? args.date : ctx.logicalToday;
      const bedTime = typeof args.bedTime === 'string' ? args.bedTime.trim() : '23:30';
      const wakeTime = typeof args.wakeTime === 'string' ? args.wakeTime.trim() : '07:30';
      const existingList = await ctx.internals.collections.listCollection('sleepRecords', { includeDeleted: false });
      const before = existingList.find((r) => r.date === date) ?? null;
      const duration = parseMinutesBetween(bedTime, wakeTime);
      const q = Number(args.quality ?? before?.quality ?? 4);
      const quality = Math.min(5, Math.max(1, Math.round(Number.isFinite(q) ? q : 4))) as SleepQuality;
      const after: SleepRecord = {
        id: before?.id ?? nextId('sl', ctx.nowIso),
        date,
        bedTime,
        wakeTime,
        duration,
        quality,
        tags: before?.tags ?? [],
        memo: typeof args.memo === 'string' ? args.memo.trim() : before?.memo,
        source: 'manual',
        createdAt: before?.createdAt ?? ctx.nowIso,
        updatedAt: ctx.nowIso,
        deletedAt: null,
      };
      await ctx.internals.collections.upsertEntity('sleepRecords', after);
      ctx.internals.emitChange('sleepRecords', after.id);
      const undoToken = ctx.undoEngine.register({
        toolName: 'sleep.upsert',
        summary: `已记录 ${date} 睡眠 ${Math.round((duration / 60) * 10) / 10} 小时`,
        createdAt: ctx.nowIso,
        operations: [createEntityUndoOp('sleepRecords', after.id, before, after)],
      });
      return {
        kind: 'ok',
        data: { record: after },
        summary: `已保存 ${date} 睡眠记录（${bedTime}–${wakeTime}）。`,
        undoToken,
      };
    },
  },
  {
    definition: {
      name: 'diet.create',
      description: '新增一条饮食记录。',
      parameters: {
        type: 'object',
        required: ['name'],
        properties: {
          date: { type: 'string' },
          time: { type: 'string' },
          type: { type: 'string', enum: [...VALID_MEAL_TYPES] },
          name: { type: 'string' },
          calories: { type: 'number' },
          cost: { type: 'number' },
          feeling: { type: 'string', enum: [...VALID_FEELINGS] },
          tags: { type: 'array', items: { type: 'string' } },
        },
      },
    },
    riskTier: 'tier_a',
    readOnly: false,
    execute: async (args, ctx) => {
      const name = typeof args.name === 'string' ? args.name.trim() : '';
      if (!name) return blocked('invalid_args', '饮食名称不能为空');
      const date = isValidIsoDate(args.date) ? args.date : ctx.logicalToday;
      const type: MealType = (VALID_MEAL_TYPES as readonly string[]).includes(String(args.type))
        ? (args.type as MealType)
        : 'lunch';
      const rec: DietRecord = {
        id: nextId('diet', ctx.nowIso),
        date,
        time: typeof args.time === 'string' && args.time ? args.time : '12:30',
        type,
        name,
        tags: Array.isArray(args.tags) ? (args.tags as FoodSource[]) : ['light'],
        feeling: (VALID_FEELINGS as readonly string[]).includes(String(args.feeling))
          ? (args.feeling as DietFeeling)
          : undefined,
        calories: typeof args.calories === 'number' && Number.isFinite(args.calories) ? Math.round(args.calories) : undefined,
        cost: typeof args.cost === 'number' && Number.isFinite(args.cost) ? args.cost : undefined,
        createdAt: ctx.nowIso,
        updatedAt: ctx.nowIso,
        deletedAt: null,
      };
      await ctx.internals.collections.upsertEntity('dietRecords', rec);
      ctx.internals.emitChange('dietRecords', rec.id);
      const undoToken = ctx.undoEngine.register({
        toolName: 'diet.create',
        summary: `已记录饮食「${rec.name}」`,
        createdAt: ctx.nowIso,
        operations: [createEntityUndoOp('dietRecords', rec.id, null, rec)],
      });
      return { kind: 'ok', data: { record: rec }, summary: `已记录饮食「${rec.name}」。`, undoToken };
    },
  },
  {
    definition: {
      name: 'diet.update',
      description: '更新饮食记录（calories 与 cost 允许传 null 清空）。',
      parameters: {
        type: 'object',
        required: ['recordId'],
        properties: {
          recordId: { type: 'string' },
          name: { type: 'string' },
          calories: { type: ['number', 'null'] },
          cost: { type: ['number', 'null'] },
          time: { type: 'string' },
        },
      },
    },
    riskTier: 'tier_a',
    readOnly: false,
    execute: async (args, ctx) => {
      const recordId = typeof args.recordId === 'string' ? args.recordId.trim() : '';
      const before = await ctx.internals.collections.getEntityById('dietRecords', recordId);
      if (!before || !isNotDeletedRecord(before)) return blocked('not_found', `未找到饮食记录 ${recordId}`);
      const after: DietRecord = {
        ...before,
        ...(typeof args.name === 'string' && args.name.trim() ? { name: args.name.trim() } : {}),
        ...(typeof args.time === 'string' && args.time.trim() ? { time: args.time.trim() } : {}),
        ...(args.calories === null
          ? { calories: undefined }
          : typeof args.calories === 'number' && Number.isFinite(args.calories)
            ? { calories: Math.round(args.calories) }
            : {}),
        ...(args.cost === null
          ? { cost: undefined }
          : typeof args.cost === 'number' && Number.isFinite(args.cost)
            ? { cost: args.cost }
            : {}),
        updatedAt: ctx.nowIso,
      };
      await ctx.internals.collections.upsertEntity('dietRecords', after);
      ctx.internals.emitChange('dietRecords', recordId);
      const undoToken = ctx.undoEngine.register({
        toolName: 'diet.update',
        summary: `已更新饮食「${after.name}」`,
        createdAt: ctx.nowIso,
        operations: [createEntityUndoOp('dietRecords', recordId, before, after)],
      });
      return { kind: 'ok', data: { record: after }, summary: `已更新饮食记录「${after.name}」。`, undoToken };
    },
  },
  {
    definition: {
      name: 'water.setAmount',
      description: '设置或追加某日饮水量（毫升）。',
      parameters: {
        type: 'object',
        required: ['amount'],
        properties: {
          date: { type: 'string' },
          amount: { type: 'number' },
          mode: { type: 'string', enum: ['set', 'add'] },
        },
      },
    },
    riskTier: 'tier_a',
    readOnly: false,
    execute: async (args, ctx) => {
      const date = isValidIsoDate(args.date) ? args.date : ctx.logicalToday;
      const amountVal = Number(args.amount);
      if (!Number.isFinite(amountVal) || amountVal < 0) {
        return blocked('invalid_args', '饮水量必须是大于等于 0 的数字');
      }
      const list = await ctx.internals.collections.listCollection('waterRecords', { includeDeleted: false });
      const before = list.find((r) => r.date === date) ?? null;
      const mode = args.mode === 'add' ? 'add' : 'set';
      const nextAmount = mode === 'add' ? (before?.amount ?? 0) + Math.round(amountVal) : Math.round(amountVal);
      const intake: WaterIntake = {
        intakeId: nextId('wi', ctx.nowIso),
        time: '12:00',
        amount: mode === 'add' ? Math.round(amountVal) : nextAmount,
        createdAt: ctx.nowIso,
        updatedAt: ctx.nowIso,
        deletedAt: null,
      };
      const after: DailyWater = {
        id: before?.id ?? nextId('water', ctx.nowIso),
        date,
        amount: nextAmount,
        goal: before?.goal ?? (ctx.settings.diet?.dailyWaterGoal || 2000),
        goalUpdatedAt: before?.goalUpdatedAt ?? ctx.nowIso,
        intakes: mode === 'add' ? [...(before?.intakes ?? []), intake] : [intake],
        createdAt: before?.createdAt ?? ctx.nowIso,
        updatedAt: ctx.nowIso,
        deletedAt: null,
      };
      await ctx.internals.collections.upsertEntity('waterRecords', after);
      ctx.internals.emitChange('waterRecords', after.id);
      const undoToken = ctx.undoEngine.register({
        toolName: 'water.setAmount',
        summary: `已将 ${date} 饮水量更新为 ${nextAmount}ml`,
        createdAt: ctx.nowIso,
        operations: [createEntityUndoOp('waterRecords', after.id, before, after)],
      });
      return {
        kind: 'ok',
        data: { record: after },
        summary: `已将 ${date} 饮水量记为 ${nextAmount}ml。`,
        undoToken,
      };
    },
  },
  {
    definition: {
      name: 'habit.checkIn',
      description: '完成或更新某项习惯的当日打卡。',
      parameters: {
        type: 'object',
        required: ['habitId'],
        properties: {
          habitId: { type: 'string' },
          date: { type: 'string' },
          value: { type: 'number' },
          completed: { type: 'boolean' },
        },
      },
    },
    riskTier: 'tier_a',
    readOnly: false,
    execute: async (args, ctx) => {
      const habitId = typeof args.habitId === 'string' ? args.habitId.trim() : '';
      const date = isValidIsoDate(args.date) ? args.date : ctx.logicalToday;
      const habit = await ctx.internals.collections.getEntityById('habits', habitId);
      if (!habit || !isNotDeletedRecord(habit)) return blocked('not_found', `未找到习惯 ${habitId}`);
      const list = await ctx.internals.collections.listCollection('habitRecords', { includeDeleted: false });
      const before = list.find((r) => r.habitId === habitId && r.date === date) ?? null;
      const value = typeof args.value === 'number' && Number.isFinite(args.value) ? args.value : habit.goal || 1;
      const after: HabitRecord = {
        id: before?.id ?? nextId('hr', ctx.nowIso),
        habitId,
        date,
        value,
        completed: args.completed !== false,
        createdAt: before?.createdAt ?? ctx.nowIso,
        updatedAt: ctx.nowIso,
        deletedAt: null,
      };
      await ctx.internals.collections.upsertEntity('habitRecords', after);
      ctx.internals.emitChange('habitRecords', after.id);
      const undoToken = ctx.undoEngine.register({
        toolName: 'habit.checkIn',
        summary: `已打卡习惯「${habit.title}」`,
        createdAt: ctx.nowIso,
        operations: [createEntityUndoOp('habitRecords', after.id, before, after)],
      });
      return { kind: 'ok', data: { record: after }, summary: `已完成「${habit.title}」${date} 打卡。`, undoToken };
    },
  },
  {
    definition: {
      name: 'focusLog.create',
      description: '补录一条专注日志。',
      parameters: {
        type: 'object',
        required: ['duration'],
        properties: {
          date: { type: 'string' },
          startTime: { type: 'string' },
          endTime: { type: 'string' },
          duration: { type: 'number' },
          tag: { type: 'string' },
          content: { type: 'string' },
          taskId: { type: 'string' },
        },
      },
    },
    riskTier: 'tier_a',
    readOnly: false,
    execute: async (args, ctx) => {
      const duration = Math.round(Number(args.duration));
      if (!Number.isFinite(duration) || duration <= 0) {
        return blocked('invalid_args', '专注时长必须是大于 0 的分钟数');
      }
      const date = isValidIsoDate(args.date) ? args.date : ctx.logicalToday;
      const log: FocusLog = {
        id: nextId('fl', ctx.nowIso),
        date,
        startTime: typeof args.startTime === 'string' ? args.startTime : '10:00',
        endTime: typeof args.endTime === 'string' ? args.endTime : '10:45',
        duration,
        tag: typeof args.tag === 'string' && args.tag.trim() ? args.tag.trim() : '专注',
        content: typeof args.content === 'string' ? args.content.trim() : undefined,
        taskId: typeof args.taskId === 'string' ? args.taskId : undefined,
        createdAt: ctx.nowIso,
        updatedAt: ctx.nowIso,
        deletedAt: null,
      };
      await ctx.internals.collections.upsertEntity('focusLogs', log);
      ctx.internals.emitChange('focusLogs', log.id);
      const undoToken = ctx.undoEngine.register({
        toolName: 'focusLog.create',
        summary: `已补录 ${duration} 分钟专注`,
        createdAt: ctx.nowIso,
        operations: [createEntityUndoOp('focusLogs', log.id, null, log)],
      });
      return { kind: 'ok', data: { log }, summary: `已记录 ${date} 专注 ${duration} 分钟。`, undoToken };
    },
  },
  {
    definition: {
      name: 'journal.appendDailySummary',
      description: '向某日日记追加一段记录（不覆盖已有内容）。',
      parameters: {
        type: 'object',
        required: ['content'],
        properties: {
          date: { type: 'string' },
          content: { type: 'string' },
          mood: { type: 'string' },
        },
      },
    },
    riskTier: 'tier_a',
    readOnly: false,
    execute: async (args, ctx) => {
      const date = isValidIsoDate(args.date) ? args.date : ctx.logicalToday;
      const content = typeof args.content === 'string' ? args.content.trim() : '';
      if (!content) return blocked('invalid_args', '追加内容不能为空');
      const journals = await ctx.internals.collections.getJournals();
      const before = journals[date] ?? null;
      const lifeLog = before?.lifeLog ? `${before.lifeLog}\n\n${content}` : content;
      const after = await ctx.internals.collections.upsertJournal(date, {
        date,
        lifeLog,
        mood: typeof args.mood === 'string' ? args.mood : before?.mood,
        starred: before?.starred ?? false,
        showInLibrary: true,
        updatedAt: ctx.nowIso,
      });
      ctx.internals.emitChange('journals', date);
      const undoToken = ctx.undoEngine.register({
        toolName: 'journal.appendDailySummary',
        summary: `已向 ${date} 日记追加记录`,
        createdAt: ctx.nowIso,
        operations: [{ kind: 'journal', date, before, after }],
      });
      return { kind: 'ok', data: { journal: after }, summary: `已向 ${date} 日记追加一段内容。`, undoToken };
    },
  },
  {
    definition: {
      name: 'journal.replaceDay',
      description: '整篇替换某日日记内容（高影响覆写，需用户确认）。',
      parameters: {
        type: 'object',
        required: ['date', 'content'],
        properties: {
          date: { type: 'string' },
          content: { type: 'string' },
          mood: { type: 'string' },
        },
      },
    },
    riskTier: 'tier_b',
    readOnly: false,
    execute: async (args, ctx) => {
      const date = isValidIsoDate(args.date) ? args.date : ctx.logicalToday;
      const content = typeof args.content === 'string' ? args.content.trim() : '';
      if (!content) return blocked('invalid_args', '日记内容不能为空');
      const journals = await ctx.internals.collections.getJournals();
      const before = journals[date] ?? null;
      const after: DailyJournal = await ctx.internals.collections.upsertJournal(date, {
        date,
        lifeLog: content,
        mood: typeof args.mood === 'string' ? args.mood : before?.mood,
        starred: before?.starred ?? false,
        showInLibrary: true,
        updatedAt: ctx.nowIso,
      });
      ctx.internals.emitChange('journals', date);
      const undoToken = ctx.undoEngine.register({
        toolName: 'journal.replaceDay',
        summary: `已替换 ${date} 日记正文`,
        createdAt: ctx.nowIso,
        operations: [{ kind: 'journal', date, before, after }],
      });
      return { kind: 'ok', data: { journal: after }, summary: `已替换 ${date} 日记内容。`, undoToken };
    },
  },
  {
    definition: {
      name: 'course.setException',
      description: '添加调课/停课/备注异常（需用户确认）。',
      parameters: {
        type: 'object',
        required: ['courseId', 'originalDate', 'type'],
        properties: {
          courseId: { type: 'string' },
          originalDate: { type: 'string' },
          type: { type: 'string', enum: ['cancel', 'modify', 'note'] },
          newStartTime: { type: 'string' },
          newEndTime: { type: 'string' },
          newLocation: { type: 'string' },
          note: { type: 'string' },
        },
      },
    },
    riskTier: 'tier_b',
    readOnly: false,
    execute: async (args, ctx) => {
      const courseId = typeof args.courseId === 'string' ? args.courseId.trim() : '';
      const originalDate = isValidIsoDate(args.originalDate) ? args.originalDate : null;
      if (!courseId || !originalDate) return blocked('invalid_args', '需提供有效 courseId 与 originalDate');
      const rec: CourseException = {
        id: nextId('ce', ctx.nowIso),
        courseId,
        originalDate,
        type: args.type === 'modify' || args.type === 'note' ? args.type : 'cancel',
        newStartTime: typeof args.newStartTime === 'string' ? args.newStartTime : undefined,
        newEndTime: typeof args.newEndTime === 'string' ? args.newEndTime : undefined,
        newLocation: typeof args.newLocation === 'string' ? args.newLocation : undefined,
        note: typeof args.note === 'string' ? args.note : undefined,
        createdAt: ctx.nowIso,
        updatedAt: ctx.nowIso,
        deletedAt: null,
      };
      await ctx.internals.collections.upsertEntity('courseExceptions', rec);
      ctx.internals.emitChange('courseExceptions', rec.id);
      const undoToken = ctx.undoEngine.register({
        toolName: 'course.setException',
        summary: `已登记 ${originalDate} 课程调整`,
        createdAt: ctx.nowIso,
        operations: [createEntityUndoOp('courseExceptions', rec.id, null, rec)],
      });
      return { kind: 'ok', data: { exception: rec }, summary: `已登记 ${originalDate} 课程变动。`, undoToken };
    },
  },
  {
    definition: {
      name: 'countdown.upsert',
      description: '新增或更新倒计时条目。',
      parameters: {
        type: 'object',
        required: ['title', 'targetDate'],
        properties: {
          id: { type: 'string' },
          title: { type: 'string' },
          targetDate: { type: 'string' },
          category: { type: 'string' },
          motto: { type: 'string' },
        },
      },
    },
    riskTier: 'tier_a',
    readOnly: false,
    execute: async (args, ctx) => {
      const title = typeof args.title === 'string' ? args.title.trim() : '';
      const targetDate = isValidIsoDate(args.targetDate) ? args.targetDate : null;
      if (!title || !targetDate) return blocked('invalid_args', '需提供非空 title 与合法 targetDate');
      const existingId = typeof args.id === 'string' ? args.id.trim() : '';
      const before = existingId ? await ctx.internals.collections.getEntityById('countdowns', existingId) : null;
      const after: Countdown = {
        id: before?.id ?? nextId('cd', ctx.nowIso),
        title,
        targetDate,
        isAllDay: true,
        category: typeof args.category === 'string' && args.category ? args.category : before?.category ?? '成长',
        motto: typeof args.motto === 'string' ? args.motto : before?.motto,
        createdAt: before?.createdAt ?? ctx.nowIso,
        updatedAt: ctx.nowIso,
        deletedAt: null,
      };
      await ctx.internals.collections.upsertEntity('countdowns', after);
      ctx.internals.emitChange('countdowns', after.id);
      const undoToken = ctx.undoEngine.register({
        toolName: 'countdown.upsert',
        summary: `已保存倒计时「${after.title}」`,
        createdAt: ctx.nowIso,
        operations: [createEntityUndoOp('countdowns', after.id, before, after)],
      });
      return { kind: 'ok', data: { countdown: after }, summary: `已保存倒计时「${after.title}」（${targetDate}）。`, undoToken };
    },
  },
  {
    definition: {
      name: 'notes.create_note',
      description: '新建 Markdown 笔记（需用户确认）。',
      parameters: {
        type: 'object',
        required: ['relativePath', 'content'],
        properties: { relativePath: { type: 'string' }, content: { type: 'string' } },
      },
    },
    riskTier: 'tier_b',
    readOnly: false,
    execute: async (args, ctx) => {
      const path = typeof args.relativePath === 'string' ? args.relativePath.trim() : '';
      const content = typeof args.content === 'string' ? args.content : '';
      const existing = await ctx.internals.notesFs.readNote(path);
      if (existing) return blocked('already_exists', `笔记「${path}」已存在`);
      const doc = await ctx.internals.notesFs.writeNote(path, content);
      ctx.internals.emitChange('notes', doc.path);
      const undoToken = ctx.undoEngine.register({
        toolName: 'notes.create_note',
        summary: `已创建笔记「${doc.path}」`,
        createdAt: ctx.nowIso,
        operations: [{ kind: 'note', path: doc.path, beforeContent: null, afterContent: doc.content, afterSha256: doc.sha256 }],
      });
      return { kind: 'ok', data: { document: doc }, summary: `已创建笔记「${doc.path}」。`, undoToken };
    },
  },
  {
    definition: {
      name: 'notes.append_to_note',
      description: '向已有笔记末尾追加内容（需用户确认）。',
      parameters: {
        type: 'object',
        required: ['relativePath', 'content'],
        properties: { relativePath: { type: 'string' }, content: { type: 'string' } },
      },
    },
    riskTier: 'tier_b',
    readOnly: false,
    execute: async (args, ctx) => {
      const path = typeof args.relativePath === 'string' ? args.relativePath.trim() : '';
      const appendText = typeof args.content === 'string' ? args.content : '';
      const before = await ctx.internals.notesFs.readNote(path);
      if (!before) return blocked('not_found', `未找到笔记「${path}」`);
      const nextContent = `${before.content.trimEnd()}\n\n${appendText}`;
      const doc = await ctx.internals.notesFs.writeNote(path, nextContent);
      ctx.internals.emitChange('notes', doc.path);
      const undoToken = ctx.undoEngine.register({
        toolName: 'notes.append_to_note',
        summary: `已向笔记「${doc.path}」追加内容`,
        createdAt: ctx.nowIso,
        operations: [{ kind: 'note', path: doc.path, beforeContent: before.content, afterContent: doc.content, afterSha256: doc.sha256 }],
      });
      return { kind: 'ok', data: { document: doc }, summary: `已向「${doc.path}」追加内容。`, undoToken };
    },
  },
  {
    definition: {
      name: 'notes.update_note',
      description: '更新已有笔记全文（需用户确认）。',
      parameters: {
        type: 'object',
        required: ['relativePath', 'content'],
        properties: { relativePath: { type: 'string' }, content: { type: 'string' } },
      },
    },
    riskTier: 'tier_b',
    readOnly: false,
    execute: async (args, ctx) => {
      const path = typeof args.relativePath === 'string' ? args.relativePath.trim() : '';
      const content = typeof args.content === 'string' ? args.content : '';
      const before = await ctx.internals.notesFs.readNote(path);
      const doc = await ctx.internals.notesFs.writeNote(path, content);
      ctx.internals.emitChange('notes', doc.path);
      const undoToken = ctx.undoEngine.register({
        toolName: 'notes.update_note',
        summary: `已更新笔记「${doc.path}」`,
        createdAt: ctx.nowIso,
        operations: [{ kind: 'note', path: doc.path, beforeContent: before?.content ?? null, afterContent: doc.content, afterSha256: doc.sha256 }],
      });
      return { kind: 'ok', data: { document: doc }, summary: `已更新笔记「${doc.path}」。`, undoToken };
    },
  },
  {
    definition: {
      name: 'memory.save_fact',
      description: '保存一条带有具体行为锚点的离散记忆（自动拦截巴纳姆空话与敏感凭证）。',
      parameters: {
        type: 'object',
        required: ['title', 'content'],
        properties: {
          title: { type: 'string' },
          content: { type: 'string' },
          domain: { type: 'string' },
          memoryType: { type: 'string', enum: ['episodic', 'semantic', 'procedural'] },
          tags: { type: 'array', items: { type: 'string' } },
        },
      },
    },
    riskTier: 'tier_a',
    readOnly: false,
    execute: async (args, ctx) => {
      const result = await saveGuardedMemoryFact(ctx.internals.aiMemory, {
        memoryType:
          args.memoryType === 'semantic' || args.memoryType === 'procedural' ? args.memoryType : 'episodic',
        domain: typeof args.domain === 'string' && args.domain.trim() ? args.domain.trim() : 'general',
        title: typeof args.title === 'string' ? args.title : '',
        content: typeof args.content === 'string' ? args.content : '',
        tags: Array.isArray(args.tags) ? args.tags.filter((t): t is string => typeof t === 'string') : [],
        validFrom: ctx.logicalToday,
        sourceType: 'chat',
        sourceId: ctx.runId,
        sourceDate: ctx.logicalToday,
        nowIso: ctx.nowIso,
      });
      if (!result.ok) return blocked(result.code, result.message);
      ctx.internals.emitChange('memory', result.item.id);
      const undoToken = ctx.undoEngine.register({
        toolName: 'memory.save_fact',
        summary: `已记住「${result.item.title}」`,
        createdAt: ctx.nowIso,
        operations: [{ kind: 'memory', memoryId: result.item.id, mode: 'create' }],
      });
      return { kind: 'ok', data: { memory: result.item }, summary: `已写入长期记忆「${result.item.title}」。`, undoToken };
    },
  },
  {
    definition: {
      name: 'memory.save_commitment',
      description: '记录一条用户的软承诺约定。',
      parameters: {
        type: 'object',
        required: ['title', 'content'],
        properties: {
          title: { type: 'string' },
          content: { type: 'string' },
          dueDate: { type: 'string' },
        },
      },
    },
    riskTier: 'tier_a',
    readOnly: false,
    execute: async (args, ctx) => {
      const result = await saveGuardedMemoryFact(ctx.internals.aiMemory, {
        memoryType: 'semantic',
        domain: 'commitment',
        title: typeof args.title === 'string' ? args.title : '',
        content: typeof args.content === 'string' ? args.content : '',
        tags: ['commitment'],
        validFrom: ctx.logicalToday,
        validTo: isValidIsoDate(args.dueDate) ? args.dueDate : null,
        importance: 7,
        nowIso: ctx.nowIso,
      });
      if (!result.ok) return blocked(result.code, result.message);
      ctx.internals.emitChange('memory', result.item.id);
      const undoToken = ctx.undoEngine.register({
        toolName: 'memory.save_commitment',
        summary: `已记下约定「${result.item.title}」`,
        createdAt: ctx.nowIso,
        operations: [{ kind: 'memory', memoryId: result.item.id, mode: 'create' }],
      });
      return { kind: 'ok', data: { memory: result.item }, summary: `已保存软承诺「${result.item.title}」。`, undoToken };
    },
  },
  {
    definition: {
      name: 'memory.forget',
      description: '忘掉（软删除）一条长期记忆。',
      parameters: {
        type: 'object',
        required: ['memoryId'],
        properties: { memoryId: { type: 'string' }, reason: { type: 'string' } },
      },
    },
    riskTier: 'tier_b',
    readOnly: false,
    execute: async (args, ctx) => {
      const id = typeof args.memoryId === 'string' ? args.memoryId.trim() : '';
      const ok = await ctx.internals.aiMemory.forgetMemoryItem(id, {
        soft: true,
        reason: typeof args.reason === 'string' ? args.reason : 'user_requested',
        actor: 'ai',
        nowIso: ctx.nowIso,
      });
      if (!ok) return blocked('not_found', `未找到记忆 ${id}`);
      ctx.internals.emitChange('memory', id);
      const undoToken = ctx.undoEngine.register({
        toolName: 'memory.forget',
        summary: `已遗忘记忆 ${id}`,
        createdAt: ctx.nowIso,
        operations: [{ kind: 'memory', memoryId: id, mode: 'forget' }],
      });
      return { kind: 'ok', data: { forgotten: true, memoryId: id }, summary: '已将该记忆移出活跃记忆库。', undoToken };
    },
  },
  {
    definition: {
      name: 'profile.propose_update',
      description: '向用户画像发起更新（已锁定的 user_locked 字段自动转为修订建议）。',
      parameters: {
        type: 'object',
        required: ['fieldKey', 'proposedValue'],
        properties: {
          fieldKey: { type: 'string' },
          category: { type: 'string' },
          label: { type: 'string' },
          proposedValue: { type: 'string' },
          rationale: { type: 'string' },
        },
      },
    },
    riskTier: 'tier_a',
    readOnly: false,
    execute: async (args, ctx) => {
      const fieldKey = typeof args.fieldKey === 'string' ? args.fieldKey.trim() : '';
      const proposedValue = typeof args.proposedValue === 'string' ? args.proposedValue.trim() : '';
      if (!fieldKey || !proposedValue) return blocked('invalid_args', 'fieldKey 与 proposedValue 不能为空');
      const before = await ctx.internals.aiMemory.getProfileField(fieldKey);
      const outcome = await applyGuardedProfileMutation(ctx.internals.aiMemory, {
        fieldKey,
        category: typeof args.category === 'string' && args.category ? args.category : '生活偏好',
        label: typeof args.label === 'string' && args.label ? args.label : fieldKey,
        proposedValue,
        rationale: typeof args.rationale === 'string' ? args.rationale : '依据对话记录整理',
        evidenceRefs: [{ sourceType: 'chat', sourceId: ctx.runId, date: ctx.logicalToday }],
        actor: 'ai',
        nowIso: ctx.nowIso,
      });
      if (outcome.kind === 'blocked') return blocked(outcome.code, outcome.message);
      ctx.internals.emitChange('memory', fieldKey);
      if (outcome.kind === 'proposal_created') {
        return {
          kind: 'ok',
          data: { proposalCreated: true, result: outcome.result },
          summary: `字段「${fieldKey}」已被你锁定，已生成修订建议等待你审批。`,
        };
      }
      const field = outcome.result.field;
      const undoToken = before
        ? ctx.undoEngine.register({
            toolName: 'profile.propose_update',
            summary: `已更新画像字段「${field.label}」`,
            createdAt: ctx.nowIso,
            operations: [{ kind: 'profile', fieldKey, before, afterUpdatedAt: field.updatedAt }],
          })
        : undefined;
      return {
        kind: 'ok',
        data: { field },
        summary: `已更新画像字段「${field.label}」。`,
        ...(undoToken ? { undoToken } : {}),
      };
    },
  },
  {
    definition: {
      name: 'settings.update_public',
      description: '更新公开偏好设置（严禁写入密钥与敏感路径）。',
      parameters: {
        type: 'object',
        required: ['patch'],
        properties: { patch: { type: 'object' } },
      },
    },
    riskTier: 'tier_a',
    readOnly: false,
    execute: async (args, ctx) => {
      if (hasExplicitTierCFlagDeep(args)) return blocked('tier_c_blocked', '拒绝包含高危系统标志的参数');
      const sensitive = findSensitiveSettingsField(args);
      if (sensitive) return blocked('sensitive_field', `禁止通过智能体修改敏感字段：${sensitive}`);
      const patch = isPlainRecord(args.patch) ? (args.patch as AppSettingsPatch) : null;
      if (!patch) return blocked('invalid_args', 'patch 必须是对象');
      const before = await ctx.internals.collections.getSettings();
      const after = await ctx.internals.collections.updateSettings(patch);
      ctx.internals.emitChange('settings');
      const undoToken = ctx.undoEngine.register({
        toolName: 'settings.update_public',
        summary: '已更新公开偏好设置',
        createdAt: ctx.nowIso,
        operations: [{ kind: 'settings', before, after }],
      });
      return { kind: 'ok', data: { settings: after }, summary: '已更新公开偏好设置。', undoToken };
    },
  },
  {
    definition: {
      name: 'summary.export_image',
      description: '准备并导出 1080px 每日/每周总结长图预览（不开放任意路径输入）。',
      parameters: {
        type: 'object',
        properties: {
          template: { type: 'string', enum: ['daily', 'weekly', 'monthly', 'range'] },
          date: { type: 'string' },
        },
      },
    },
    riskTier: 'tier_a',
    readOnly: false,
    execute: async (args, ctx) => {
      const template = typeof args.template === 'string' ? args.template : 'daily';
      const date = isValidIsoDate(args.date) ? args.date : ctx.logicalToday;
      return {
        kind: 'ok',
        data: { template, date, fileName: `qingzhu-summary-${template}-${date}.png` },
        summary: `已生成 ${date} ${template} 总结长图导出任务。`,
      };
    },
  },

  // ============ EXTRA: focus_live writes (9) ============
  {
    definition: {
      name: 'focus.start',
      description: '启动实时专注计时器。',
      parameters: {
        type: 'object',
        properties: {
          mode: { type: 'string', enum: ['pomodoro', 'stopwatch'] },
          durationMinutes: { type: 'number' },
          label: { type: 'string' },
          taskId: { type: 'string' },
        },
      },
    },
    riskTier: 'tier_a',
    readOnly: false,
    execute: async (args, ctx) => {
      ctx.liveFocus.status = 'running';
      ctx.liveFocus.mode = args.mode === 'stopwatch' ? 'stopwatch' : 'pomodoro';
      ctx.liveFocus.durationMinutes = typeof args.durationMinutes === 'number' ? Math.max(1, Math.round(args.durationMinutes)) : 25;
      ctx.liveFocus.label = typeof args.label === 'string' ? args.label : '深度专注';
      ctx.liveFocus.taskId = typeof args.taskId === 'string' ? args.taskId : null;
      ctx.liveFocus.startedAt = ctx.nowIso;
      ctx.liveFocus.updatedAt = ctx.nowIso;
      return { kind: 'ok', data: { liveFocus: { ...ctx.liveFocus } }, summary: `已启动${ctx.liveFocus.label}计时（${ctx.liveFocus.durationMinutes} 分钟）。` };
    },
  },
  {
    definition: { name: 'focus.pause', description: '暂停当前专注计时器。', parameters: { type: 'object', properties: {} } },
    riskTier: 'tier_a',
    readOnly: false,
    execute: async (_args, ctx) => {
      ctx.liveFocus.status = 'paused';
      ctx.liveFocus.updatedAt = ctx.nowIso;
      return { kind: 'ok', data: { liveFocus: { ...ctx.liveFocus } }, summary: '已暂停专注计时。' };
    },
  },
  {
    definition: { name: 'focus.resume', description: '恢复已暂停的专注计时器。', parameters: { type: 'object', properties: {} } },
    riskTier: 'tier_a',
    readOnly: false,
    execute: async (_args, ctx) => {
      ctx.liveFocus.status = 'running';
      ctx.liveFocus.updatedAt = ctx.nowIso;
      return { kind: 'ok', data: { liveFocus: { ...ctx.liveFocus } }, summary: '已恢复专注计时。' };
    },
  },
  {
    definition: { name: 'focus.stop', description: '停止并重置当前专注计时器。', parameters: { type: 'object', properties: {} } },
    riskTier: 'tier_a',
    readOnly: false,
    execute: async (_args, ctx) => {
      ctx.liveFocus.status = 'idle';
      ctx.liveFocus.elapsedSeconds = 0;
      ctx.liveFocus.startedAt = null;
      ctx.liveFocus.updatedAt = ctx.nowIso;
      return { kind: 'ok', data: { liveFocus: { ...ctx.liveFocus } }, summary: '已结束当前专注计时。' };
    },
  },
  {
    definition: {
      name: 'focus.set_idle_preview',
      description: '设置空闲预览倒计时分钟数。',
      parameters: { type: 'object', required: ['minutes'], properties: { minutes: { type: 'number' } } },
    },
    riskTier: 'tier_a',
    readOnly: false,
    execute: async (args, ctx) => {
      const minutes = Math.max(5, Math.min(180, Math.round(Number(args.minutes) || 25)));
      ctx.liveFocus.idlePreviewMinutes = minutes;
      ctx.liveFocus.updatedAt = ctx.nowIso;
      return { kind: 'ok', data: { idlePreviewMinutes: minutes }, summary: `已设置专注预览时长为 ${minutes} 分钟。` };
    },
  },
  {
    definition: {
      name: 'focus.floating_control',
      description: '控制专注悬浮条状态（移动端返回状态或切换显示标记）。',
      parameters: { type: 'object', properties: { action: { type: 'string' } } },
    },
    riskTier: 'tier_a',
    readOnly: false,
    execute: async (args, ctx) => {
      const action = typeof args.action === 'string' ? args.action : 'get_settings';
      if (action === 'show') ctx.liveFocus.floatingVisible = true;
      if (action === 'hide') ctx.liveFocus.floatingVisible = false;
      ctx.liveFocus.updatedAt = ctx.nowIso;
      return { kind: 'ok', data: { floatingVisible: ctx.liveFocus.floatingVisible }, summary: `专注悬浮条状态：${ctx.liveFocus.floatingVisible ? '显示' : '隐藏'}。` };
    },
  },
  {
    definition: {
      name: 'focusLog.replace',
      description: '替换历史专注日志（content 允许传 null 清空）。',
      parameters: {
        type: 'object',
        required: ['logId'],
        properties: {
          logId: { type: 'string' },
          duration: { type: 'number' },
          tag: { type: 'string' },
          content: { type: ['string', 'null'] },
        },
      },
    },
    riskTier: 'tier_a',
    readOnly: false,
    execute: async (args, ctx) => {
      const logId = typeof args.logId === 'string' ? args.logId : '';
      const before = await ctx.internals.collections.getEntityById('focusLogs', logId);
      if (!before || !isNotDeletedRecord(before)) return blocked('not_found', `未找到专注日志 ${logId}`);
      const after: FocusLog = {
        ...before,
        ...(typeof args.duration === 'number' && args.duration > 0 ? { duration: Math.round(args.duration) } : {}),
        ...(typeof args.tag === 'string' ? { tag: args.tag } : {}),
        ...(args.content === null ? { content: undefined } : typeof args.content === 'string' ? { content: args.content } : {}),
        updatedAt: ctx.nowIso,
      };
      await ctx.internals.collections.upsertEntity('focusLogs', after);
      ctx.internals.emitChange('focusLogs', logId);
      const undoToken = ctx.undoEngine.register({
        toolName: 'focusLog.replace',
        summary: `已更新专注日志 ${logId}`,
        createdAt: ctx.nowIso,
        operations: [createEntityUndoOp('focusLogs', logId, before, after)],
      });
      return { kind: 'ok', data: { log: after }, summary: '已更新专注日志。', undoToken };
    },
  },
  {
    definition: {
      name: 'focusLog.delete',
      description: '软删除历史专注日志（需确认）。',
      parameters: { type: 'object', required: ['logId'], properties: { logId: { type: 'string' } } },
    },
    riskTier: 'tier_b',
    readOnly: false,
    execute: async (args, ctx) => {
      const logId = typeof args.logId === 'string' ? args.logId : '';
      const before = await ctx.internals.collections.getEntityById('focusLogs', logId);
      if (!before || !isNotDeletedRecord(before)) return blocked('not_found', `未找到专注日志 ${logId}`);
      await ctx.internals.collections.softDeleteEntity('focusLogs', logId, ctx.nowIso);
      ctx.internals.emitChange('focusLogs', logId);
      const undoToken = ctx.undoEngine.register({
        toolName: 'focusLog.delete',
        summary: `已删除专注日志 ${logId}`,
        createdAt: ctx.nowIso,
        operations: [createEntityUndoOp('focusLogs', logId, before, { ...before, deletedAt: ctx.nowIso })],
      });
      return { kind: 'ok', data: { deleted: true, logId }, summary: '已将专注日志移入回收站。', undoToken };
    },
  },
  {
    definition: {
      name: 'focusLog.restore',
      description: '恢复已删除的专注日志。',
      parameters: { type: 'object', required: ['logId'], properties: { logId: { type: 'string' } } },
    },
    riskTier: 'tier_a',
    readOnly: false,
    execute: async (args, ctx) => {
      const logId = typeof args.logId === 'string' ? args.logId : '';
      const ok = await ctx.internals.collections.restoreEntity('focusLogs', logId, ctx.nowIso);
      if (!ok) return blocked('not_found', `未找到专注日志 ${logId}`);
      ctx.internals.emitChange('focusLogs', logId);
      return { kind: 'ok', data: { restored: true, logId }, summary: '已恢复专注日志。' };
    },
  },

  // ============ EXTRA: habits_manage writes (4) ============
  {
    definition: {
      name: 'habit.create',
      description: '创建新习惯。',
      parameters: {
        type: 'object',
        required: ['title'],
        properties: {
          title: { type: 'string' },
          goal: { type: 'number' },
          unit: { type: 'string' },
          timeOfDay: { type: 'string' },
        },
      },
    },
    riskTier: 'tier_a',
    readOnly: false,
    execute: async (args, ctx) => {
      const title = typeof args.title === 'string' ? args.title.trim() : '';
      if (!title) return blocked('invalid_args', '习惯标题不能为空');
      const habit: Habit = {
        id: nextId('habit', ctx.nowIso),
        title,
        type: 'boolean',
        goal: typeof args.goal === 'number' && args.goal > 0 ? args.goal : 1,
        unit: typeof args.unit === 'string' && args.unit ? args.unit : '次',
        frequency: { type: 'daily' },
        timeOfDay: args.timeOfDay === 'morning' || args.timeOfDay === 'afternoon' || args.timeOfDay === 'evening' ? args.timeOfDay : 'any',
        archived: false,
        startDate: ctx.logicalToday,
        createdAt: ctx.nowIso,
        updatedAt: ctx.nowIso,
        deletedAt: null,
      };
      await ctx.internals.collections.upsertEntity('habits', habit);
      ctx.internals.emitChange('habits', habit.id);
      const undoToken = ctx.undoEngine.register({
        toolName: 'habit.create',
        summary: `已创建习惯「${title}」`,
        createdAt: ctx.nowIso,
        operations: [createEntityUndoOp('habits', habit.id, null, habit)],
      });
      return { kind: 'ok', data: { habit }, summary: `已创建习惯「${title}」。`, undoToken };
    },
  },
  {
    definition: {
      name: 'habit.update',
      description: '更新习惯目标或时段。',
      parameters: {
        type: 'object',
        required: ['habitId'],
        properties: { habitId: { type: 'string' }, title: { type: 'string' }, goal: { type: 'number' }, archived: { type: 'boolean' } },
      },
    },
    riskTier: 'tier_a',
    readOnly: false,
    execute: async (args, ctx) => {
      const habitId = typeof args.habitId === 'string' ? args.habitId : '';
      const before = await ctx.internals.collections.getEntityById('habits', habitId);
      if (!before || !isNotDeletedRecord(before)) return blocked('not_found', `未找到习惯 ${habitId}`);
      const after: Habit = {
        ...before,
        ...(typeof args.title === 'string' && args.title.trim() ? { title: args.title.trim() } : {}),
        ...(typeof args.goal === 'number' && args.goal > 0 ? { goal: args.goal } : {}),
        ...(typeof args.archived === 'boolean' ? { archived: args.archived } : {}),
        updatedAt: ctx.nowIso,
      };
      await ctx.internals.collections.upsertEntity('habits', after);
      ctx.internals.emitChange('habits', habitId);
      const undoToken = ctx.undoEngine.register({
        toolName: 'habit.update',
        summary: `已更新习惯「${after.title}」`,
        createdAt: ctx.nowIso,
        operations: [createEntityUndoOp('habits', habitId, before, after)],
      });
      return { kind: 'ok', data: { habit: after }, summary: `已更新习惯「${after.title}」。`, undoToken };
    },
  },
  {
    definition: {
      name: 'habit.archive',
      description: '归档习惯（需确认）。',
      parameters: { type: 'object', required: ['habitId'], properties: { habitId: { type: 'string' } } },
    },
    riskTier: 'tier_b',
    readOnly: false,
    execute: async (args, ctx) => {
      const habitId = typeof args.habitId === 'string' ? args.habitId : '';
      const before = await ctx.internals.collections.getEntityById('habits', habitId);
      if (!before || !isNotDeletedRecord(before)) return blocked('not_found', `未找到习惯 ${habitId}`);
      const after: Habit = { ...before, archived: true, updatedAt: ctx.nowIso };
      await ctx.internals.collections.upsertEntity('habits', after);
      ctx.internals.emitChange('habits', habitId);
      const undoToken = ctx.undoEngine.register({
        toolName: 'habit.archive',
        summary: `已归档习惯「${after.title}」`,
        createdAt: ctx.nowIso,
        operations: [createEntityUndoOp('habits', habitId, before, after)],
      });
      return { kind: 'ok', data: { habit: after }, summary: `已归档习惯「${after.title}」。`, undoToken };
    },
  },
  {
    definition: {
      name: 'habitRecord.soft_delete',
      description: '软删除某次习惯打卡记录（需确认）。',
      parameters: { type: 'object', required: ['recordId'], properties: { recordId: { type: 'string' } } },
    },
    riskTier: 'tier_b',
    readOnly: false,
    execute: async (args, ctx) => {
      const id = typeof args.recordId === 'string' ? args.recordId : '';
      const before = await ctx.internals.collections.getEntityById('habitRecords', id);
      if (!before || !isNotDeletedRecord(before)) return blocked('not_found', `未找到打卡记录 ${id}`);
      await ctx.internals.collections.softDeleteEntity('habitRecords', id, ctx.nowIso);
      ctx.internals.emitChange('habitRecords', id);
      return { kind: 'ok', data: { deleted: true, recordId: id }, summary: '已删除该条习惯打卡记录。' };
    },
  },

  // ============ EXTRA: wellness_manage writes (8) ============
  {
    definition: {
      name: 'sleep.batch_upsert',
      description: '批量补录睡眠记录。',
      parameters: { type: 'object', required: ['records'], properties: { records: { type: 'array' } } },
    },
    riskTier: 'tier_a',
    readOnly: false,
    execute: async (args, ctx) => {
      const records = Array.isArray(args.records) ? args.records : [];
      let count = 0;
      for (const raw of records) {
        if (!isPlainRecord(raw) || !isValidIsoDate(raw.date)) continue;
        const bedTime = typeof raw.bedTime === 'string' ? raw.bedTime : '23:30';
        const wakeTime = typeof raw.wakeTime === 'string' ? raw.wakeTime : '07:30';
        const rec: SleepRecord = {
          id: nextId('sl', ctx.nowIso),
          date: raw.date,
          bedTime,
          wakeTime,
          duration: parseMinutesBetween(bedTime, wakeTime),
          quality: 4,
          tags: [],
          source: 'manual',
          createdAt: ctx.nowIso,
          updatedAt: ctx.nowIso,
          deletedAt: null,
        };
        await ctx.internals.collections.upsertEntity('sleepRecords', rec);
        count += 1;
      }
      ctx.internals.emitChange('sleepRecords');
      return { kind: 'ok', data: { count }, summary: `已批量补录 ${count} 条睡眠记录。` };
    },
  },
  {
    definition: {
      name: 'sleep.softDelete',
      description: '软删除睡眠记录（需确认）。',
      parameters: { type: 'object', required: ['recordId'], properties: { recordId: { type: 'string' } } },
    },
    riskTier: 'tier_b',
    readOnly: false,
    execute: async (args, ctx) => {
      const id = typeof args.recordId === 'string' ? args.recordId : '';
      const ok = await ctx.internals.collections.softDeleteEntity('sleepRecords', id, ctx.nowIso);
      if (!ok) return blocked('not_found', `未找到睡眠记录 ${id}`);
      ctx.internals.emitChange('sleepRecords', id);
      return { kind: 'ok', data: { deleted: true, recordId: id }, summary: '已删除睡眠记录。' };
    },
  },
  {
    definition: {
      name: 'diet.softDelete',
      description: '软删除饮食记录（需确认）。',
      parameters: { type: 'object', required: ['recordId'], properties: { recordId: { type: 'string' } } },
    },
    riskTier: 'tier_b',
    readOnly: false,
    execute: async (args, ctx) => {
      const id = typeof args.recordId === 'string' ? args.recordId : '';
      const ok = await ctx.internals.collections.softDeleteEntity('dietRecords', id, ctx.nowIso);
      if (!ok) return blocked('not_found', `未找到饮食记录 ${id}`);
      ctx.internals.emitChange('dietRecords', id);
      return { kind: 'ok', data: { deleted: true, recordId: id }, summary: '已删除饮食记录。' };
    },
  },
  {
    definition: {
      name: 'dietFavorite.upsert',
      description: '新增或更新常用饮食收藏。',
      parameters: { type: 'object', required: ['name'], properties: { id: { type: 'string' }, name: { type: 'string' } } },
    },
    riskTier: 'tier_a',
    readOnly: false,
    execute: async (args, ctx) => {
      const name = typeof args.name === 'string' ? args.name.trim() : '';
      if (!name) return blocked('invalid_args', '收藏名称不能为空');
      const fav: DietFavorite = {
        id: typeof args.id === 'string' && args.id ? args.id : nextId('df', ctx.nowIso),
        name,
        icons: [],
        tags: ['homemade'],
        createdAt: ctx.nowIso,
        updatedAt: ctx.nowIso,
        deletedAt: null,
      };
      await ctx.internals.collections.upsertEntity('dietFavorites', fav);
      ctx.internals.emitChange('dietFavorites', fav.id);
      return { kind: 'ok', data: { favorite: fav }, summary: `已收藏常吃「${name}」。` };
    },
  },
  {
    definition: {
      name: 'dietFavorite.soft_delete',
      description: '软删除饮食收藏（需确认）。',
      parameters: { type: 'object', required: ['favoriteId'], properties: { favoriteId: { type: 'string' } } },
    },
    riskTier: 'tier_b',
    readOnly: false,
    execute: async (args, ctx) => {
      const id = typeof args.favoriteId === 'string' ? args.favoriteId : '';
      await ctx.internals.collections.softDeleteEntity('dietFavorites', id, ctx.nowIso);
      ctx.internals.emitChange('dietFavorites', id);
      return { kind: 'ok', data: { deleted: true, favoriteId: id }, summary: '已删除饮食收藏。' };
    },
  },
  {
    definition: {
      name: 'water.set_goal',
      description: '调整每日饮水目标（毫升）。',
      parameters: { type: 'object', required: ['goal'], properties: { goal: { type: 'number' } } },
    },
    riskTier: 'tier_a',
    readOnly: false,
    execute: async (args, ctx) => {
      const goal = Math.max(500, Math.min(6000, Math.round(Number(args.goal) || 2000)));
      await ctx.internals.collections.updateSettings({ diet: { dailyWaterGoal: goal } });
      ctx.internals.emitChange('settings');
      return { kind: 'ok', data: { goal }, summary: `已将每日饮水目标设为 ${goal}ml。` };
    },
  },
  {
    definition: {
      name: 'water.softDeleteIntake',
      description: '软删除单笔饮水记录（需确认）。',
      parameters: { type: 'object', required: ['date', 'intakeId'], properties: { date: { type: 'string' }, intakeId: { type: 'string' } } },
    },
    riskTier: 'tier_b',
    readOnly: false,
    execute: async (args, ctx) => {
      const date = isValidIsoDate(args.date) ? args.date : ctx.logicalToday;
      const intakeId = typeof args.intakeId === 'string' ? args.intakeId : '';
      const list = await ctx.internals.collections.listCollection('waterRecords', { includeDeleted: false });
      const rec = list.find((r) => r.date === date);
      if (!rec) return blocked('not_found', `未找到 ${date} 饮水记录`);
      const intakes = (rec.intakes ?? []).map((i) =>
        i.intakeId === intakeId ? { ...i, deletedAt: ctx.nowIso, updatedAt: ctx.nowIso } : i,
      );
      const amount = intakes.filter((i) => !i.deletedAt).reduce((s, i) => s + i.amount, 0);
      await ctx.internals.collections.upsertEntity('waterRecords', { ...rec, intakes, amount, updatedAt: ctx.nowIso });
      ctx.internals.emitChange('waterRecords', rec.id);
      return { kind: 'ok', data: { date, intakeId, amount }, summary: '已删除单笔饮水记录。' };
    },
  },
  {
    definition: {
      name: 'water.restore_intake',
      description: '恢复已删除的单笔饮水记录。',
      parameters: { type: 'object', required: ['date', 'intakeId'], properties: { date: { type: 'string' }, intakeId: { type: 'string' } } },
    },
    riskTier: 'tier_a',
    readOnly: false,
    execute: async (args, ctx) => {
      const date = isValidIsoDate(args.date) ? args.date : ctx.logicalToday;
      const intakeId = typeof args.intakeId === 'string' ? args.intakeId : '';
      const list = await ctx.internals.collections.listCollection('waterRecords', { includeDeleted: false });
      const rec = list.find((r) => r.date === date);
      if (!rec) return blocked('not_found', `未找到 ${date} 饮水记录`);
      const intakes = (rec.intakes ?? []).map((i) =>
        i.intakeId === intakeId ? { ...i, deletedAt: null, updatedAt: ctx.nowIso } : i,
      );
      const amount = intakes.filter((i) => !i.deletedAt).reduce((s, i) => s + i.amount, 0);
      await ctx.internals.collections.upsertEntity('waterRecords', { ...rec, intakes, amount, updatedAt: ctx.nowIso });
      ctx.internals.emitChange('waterRecords', rec.id);
      return { kind: 'ok', data: { date, intakeId, amount }, summary: '已恢复单笔饮水记录。' };
    },
  },

  // ============ EXTRA: notes_manage writes (6) ============
  {
    definition: {
      name: 'notes.meta_set',
      description: '设置笔记标签与星标元信息（需确认）。',
      parameters: {
        type: 'object',
        required: ['relativePath'],
        properties: { relativePath: { type: 'string' }, tags: { type: 'array', items: { type: 'string' } }, starred: { type: 'boolean' } },
      },
    },
    riskTier: 'tier_b',
    readOnly: false,
    execute: async (args, ctx) => {
      const path = typeof args.relativePath === 'string' ? args.relativePath : '';
      const tags = Array.isArray(args.tags) ? args.tags.filter((t): t is string => typeof t === 'string') : [];
      await ctx.internals.notesFs.writeMeta(path, { tags, starred: args.starred === true });
      ctx.internals.emitChange('notes', path);
      return { kind: 'ok', data: { path, tags, starred: args.starred === true }, summary: `已更新笔记「${path}」元信息。` };
    },
  },
  {
    definition: {
      name: 'notes.create_dir',
      description: '通过写入目录占位文件创建笔记文件夹。',
      parameters: { type: 'object', required: ['dirPath'], properties: { dirPath: { type: 'string' } } },
    },
    riskTier: 'tier_b',
    readOnly: false,
    execute: async (args, ctx) => {
      const dir = typeof args.dirPath === 'string' ? args.dirPath.replace(/\/+$/, '') : '';
      if (!dir) return blocked('invalid_args', '目录名不能为空');
      await ctx.internals.notesFs.writeNote(`${dir}/README.md`, `# ${dir.split('/').pop() ?? dir}\n`);
      ctx.internals.emitChange('notes', dir);
      return { kind: 'ok', data: { dirPath: dir }, summary: `已创建笔记目录「${dir}」。` };
    },
  },
  {
    definition: {
      name: 'notes.rename',
      description: '重命名笔记文件（需确认）。',
      parameters: { type: 'object', required: ['sourcePath', 'targetPath'], properties: { sourcePath: { type: 'string' }, targetPath: { type: 'string' } } },
    },
    riskTier: 'tier_b',
    readOnly: false,
    execute: async (args, ctx) => {
      const sourcePath = typeof args.sourcePath === 'string' ? args.sourcePath : '';
      const targetPath = typeof args.targetPath === 'string' ? args.targetPath : '';
      const doc = await ctx.internals.notesFs.readNote(sourcePath);
      if (!doc) return blocked('not_found', `未找到源笔记「${sourcePath}」`);
      await ctx.internals.notesFs.writeNote(targetPath, doc.content);
      await ctx.internals.notesFs.deleteNote(sourcePath);
      ctx.internals.emitChange('notes', targetPath);
      return { kind: 'ok', data: { sourcePath, targetPath }, summary: `已重命名笔记为「${targetPath}」。` };
    },
  },
  {
    definition: {
      name: 'notes.move',
      description: '移动笔记到目标路径（需确认）。',
      parameters: { type: 'object', required: ['sourcePath', 'targetPath'], properties: { sourcePath: { type: 'string' }, targetPath: { type: 'string' } } },
    },
    riskTier: 'tier_b',
    readOnly: false,
    execute: async (args, ctx) => {
      const sourcePath = typeof args.sourcePath === 'string' ? args.sourcePath : '';
      const targetPath = typeof args.targetPath === 'string' ? args.targetPath : '';
      const doc = await ctx.internals.notesFs.readNote(sourcePath);
      if (!doc) return blocked('not_found', `未找到源笔记「${sourcePath}」`);
      await ctx.internals.notesFs.writeNote(targetPath, doc.content);
      await ctx.internals.notesFs.deleteNote(sourcePath);
      ctx.internals.emitChange('notes', targetPath);
      return { kind: 'ok', data: { sourcePath, targetPath }, summary: `已将笔记移动至「${targetPath}」。` };
    },
  },
  {
    definition: {
      name: 'notes.soft_delete',
      description: '将笔记移入内存回收站（需确认）。',
      parameters: { type: 'object', required: ['relativePath'], properties: { relativePath: { type: 'string' } } },
    },
    riskTier: 'tier_b',
    readOnly: false,
    execute: async (args, ctx) => {
      const path = typeof args.relativePath === 'string' ? args.relativePath : '';
      const doc = await ctx.internals.notesFs.readNote(path);
      if (!doc) return blocked('not_found', `未找到笔记「${path}」`);
      const trashId = nextId('ntrash', ctx.nowIso);
      ctx.notesTrash.set(trashId, { path: doc.path, content: doc.content, deletedAt: ctx.nowIso });
      await ctx.internals.notesFs.deleteNote(doc.path);
      ctx.internals.emitChange('notes', doc.path);
      return { kind: 'ok', data: { trashId, path: doc.path }, summary: `已将笔记「${doc.path}」移入回收站。` };
    },
  },
  {
    definition: {
      name: 'notes.restore',
      description: '从回收站恢复笔记（需确认）。',
      parameters: { type: 'object', required: ['trashId'], properties: { trashId: { type: 'string' } } },
    },
    riskTier: 'tier_b',
    readOnly: false,
    execute: async (args, ctx) => {
      const trashId = typeof args.trashId === 'string' ? args.trashId : '';
      const entry = ctx.notesTrash.get(trashId);
      if (!entry) return blocked('not_found', `未找到回收站条目 ${trashId}`);
      await ctx.internals.notesFs.writeNote(entry.path, entry.content);
      ctx.notesTrash.delete(trashId);
      ctx.internals.emitChange('notes', entry.path);
      return { kind: 'ok', data: { restoredPath: entry.path }, summary: `已恢复笔记「${entry.path}」。` };
    },
  },

  // ============ EXTRA: calendar_admin writes (6) ============
  {
    definition: {
      name: 'semester.upsert',
      description: '创建或更新学期配置（需确认）。',
      parameters: {
        type: 'object',
        required: ['name', 'startDate', 'totalWeeks'],
        properties: { id: { type: 'string' }, name: { type: 'string' }, startDate: { type: 'string' }, totalWeeks: { type: 'number' }, isCurrent: { type: 'boolean' } },
      },
    },
    riskTier: 'tier_b',
    readOnly: false,
    execute: async (args, ctx) => {
      const name = typeof args.name === 'string' ? args.name.trim() : '';
      const startDate = isValidIsoDate(args.startDate) ? args.startDate : ctx.logicalToday;
      const semester: Semester = {
        id: typeof args.id === 'string' && args.id ? args.id : nextId('sem', ctx.nowIso),
        name,
        startDate,
        totalWeeks: Math.max(1, Math.min(30, Math.round(Number(args.totalWeeks) || 18))),
        isCurrent: args.isCurrent === true,
        createdAt: ctx.nowIso,
        updatedAt: ctx.nowIso,
        deletedAt: null,
      };
      await ctx.internals.collections.upsertEntity('semesters', semester);
      ctx.internals.emitChange('semesters', semester.id);
      return { kind: 'ok', data: { semester }, summary: `已保存学期「${name}」。` };
    },
  },
  {
    definition: {
      name: 'semester.soft_delete',
      description: '软删除学期（需确认）。',
      parameters: { type: 'object', required: ['semesterId'], properties: { semesterId: { type: 'string' } } },
    },
    riskTier: 'tier_b',
    readOnly: false,
    execute: async (args, ctx) => {
      const id = typeof args.semesterId === 'string' ? args.semesterId : '';
      await ctx.internals.collections.softDeleteEntity('semesters', id, ctx.nowIso);
      ctx.internals.emitChange('semesters', id);
      return { kind: 'ok', data: { deleted: true, semesterId: id }, summary: '已删除学期配置。' };
    },
  },
  {
    definition: {
      name: 'course.upsert',
      description: '创建或更新课程。',
      parameters: {
        type: 'object',
        required: ['name', 'semesterId'],
        properties: { id: { type: 'string' }, name: { type: 'string' }, semesterId: { type: 'string' }, color: { type: 'string' }, teacher: { type: 'string' } },
      },
    },
    riskTier: 'tier_a',
    readOnly: false,
    execute: async (args, ctx) => {
      const name = typeof args.name === 'string' ? args.name.trim() : '';
      const semesterId = typeof args.semesterId === 'string' ? args.semesterId.trim() : '';
      const course: Course = {
        id: typeof args.id === 'string' && args.id ? args.id : nextId('course', ctx.nowIso),
        name,
        semesterId,
        color: typeof args.color === 'string' ? args.color : '#247D4A',
        teacher: typeof args.teacher === 'string' ? args.teacher : undefined,
        schedule: [],
        createdAt: ctx.nowIso,
        updatedAt: ctx.nowIso,
        deletedAt: null,
      };
      await ctx.internals.collections.upsertEntity('courses', course);
      ctx.internals.emitChange('courses', course.id);
      return { kind: 'ok', data: { course }, summary: `已保存课程「${name}」。` };
    },
  },
  {
    definition: {
      name: 'course.softDelete',
      description: '软删除课程（需确认）。',
      parameters: { type: 'object', required: ['courseId'], properties: { courseId: { type: 'string' } } },
    },
    riskTier: 'tier_b',
    readOnly: false,
    execute: async (args, ctx) => {
      const id = typeof args.courseId === 'string' ? args.courseId : '';
      await ctx.internals.collections.softDeleteEntity('courses', id, ctx.nowIso);
      ctx.internals.emitChange('courses', id);
      return { kind: 'ok', data: { deleted: true, courseId: id }, summary: '已删除课程。' };
    },
  },
  {
    definition: {
      name: 'courseException.soft_delete',
      description: '软删除调停课记录（需确认）。',
      parameters: { type: 'object', required: ['exceptionId'], properties: { exceptionId: { type: 'string' } } },
    },
    riskTier: 'tier_b',
    readOnly: false,
    execute: async (args, ctx) => {
      const id = typeof args.exceptionId === 'string' ? args.exceptionId : '';
      await ctx.internals.collections.softDeleteEntity('courseExceptions', id, ctx.nowIso);
      ctx.internals.emitChange('courseExceptions', id);
      return { kind: 'ok', data: { deleted: true, exceptionId: id }, summary: '已删除调停课记录。' };
    },
  },
  {
    definition: {
      name: 'countdown.softDelete',
      description: '软删除倒计时（需确认）。',
      parameters: { type: 'object', required: ['countdownId'], properties: { countdownId: { type: 'string' } } },
    },
    riskTier: 'tier_b',
    readOnly: false,
    execute: async (args, ctx) => {
      const id = typeof args.countdownId === 'string' ? args.countdownId : '';
      await ctx.internals.collections.softDeleteEntity('countdowns', id, ctx.nowIso);
      ctx.internals.emitChange('countdowns', id);
      return { kind: 'ok', data: { deleted: true, countdownId: id }, summary: '已删除倒计时。' };
    },
  },

  // ============ EXTRA: tasks_advanced writes (4) ============
  {
    definition: {
      name: 'tasks.batch_update',
      description: '批量更新多个任务字段（需确认）。',
      parameters: {
        type: 'object',
        required: ['taskIds', 'changes'],
        properties: { taskIds: { type: 'array', items: { type: 'string' } }, changes: { type: 'object' } },
      },
    },
    riskTier: 'tier_b',
    readOnly: false,
    execute: async (args, ctx) => {
      const check = validateTaskDateModeArgs(args, true);
      if (!check.ok) return blocked('invalid_args', check.error);
      const ids = Array.isArray(args.taskIds) ? args.taskIds.filter((x): x is string => typeof x === 'string') : [];
      let updated = 0;
      for (const id of ids) {
        const before = await ctx.internals.collections.getEntityById('tasks', id);
        if (!before || !isNotDeletedRecord(before)) continue;
        const after = applyTaskPatchToEntity(before, check.normalized, ctx.nowIso, ctx.logicalToday);
        await ctx.internals.collections.upsertEntity('tasks', after);
        updated += 1;
      }
      ctx.internals.emitChange('tasks');
      return { kind: 'ok', data: { updated }, summary: `已批量更新 ${updated} 项任务。` };
    },
  },
  {
    definition: {
      name: 'task.restore',
      description: '恢复回收站中的已删除任务。',
      parameters: { type: 'object', required: ['taskId'], properties: { taskId: { type: 'string' } } },
    },
    riskTier: 'tier_a',
    readOnly: false,
    execute: async (args, ctx) => {
      const id = typeof args.taskId === 'string' ? args.taskId : '';
      const ok = await ctx.internals.collections.restoreEntity('tasks', id, ctx.nowIso);
      if (!ok) return blocked('not_found', `未找到任务 ${id}`);
      ctx.internals.emitChange('tasks', id);
      return { kind: 'ok', data: { restored: true, taskId: id }, summary: '已恢复任务。' };
    },
  },
  {
    definition: {
      name: 'taskOccurrence.upsert',
      description: '新增或更新重复任务的单次实例覆写。',
      parameters: {
        type: 'object',
        required: ['taskId', 'occurrenceDate'],
        properties: { taskId: { type: 'string' }, occurrenceDate: { type: 'string' }, statusOverride: { type: 'string' } },
      },
    },
    riskTier: 'tier_a',
    readOnly: false,
    execute: async (args, ctx) => {
      const taskId = typeof args.taskId === 'string' ? args.taskId : '';
      const occDate = isValidIsoDate(args.occurrenceDate) ? args.occurrenceDate : null;
      if (!taskId || !occDate) return blocked('invalid_args', '需提供有效 taskId 与 occurrenceDate');
      const occ: TaskOccurrenceRecord = {
        id: nextId('occ', ctx.nowIso),
        taskId,
        occurrenceDate: occDate,
        effectiveDate: occDate,
        statusOverride: typeof args.statusOverride === 'string' ? (args.statusOverride as TaskStatus) : undefined,
        createdAt: ctx.nowIso,
        updatedAt: ctx.nowIso,
      };
      await ctx.internals.collections.upsertEntity('taskOccurrences', occ);
      ctx.internals.emitChange('taskOccurrences', occ.id);
      return { kind: 'ok', data: { occurrence: occ }, summary: `已更新重复任务在 ${occDate} 的单次实例。` };
    },
  },
  {
    definition: {
      name: 'taskProgress.soft_delete',
      description: '软删除单条进度记录（需确认）。',
      parameters: { type: 'object', required: ['recordId'], properties: { recordId: { type: 'string' } } },
    },
    riskTier: 'tier_b',
    readOnly: false,
    execute: async (args, ctx) => {
      const id = typeof args.recordId === 'string' ? args.recordId : '';
      await ctx.internals.collections.softDeleteEntity('progressRecords', id, ctx.nowIso);
      ctx.internals.emitChange('progressRecords', id);
      return { kind: 'ok', data: { deleted: true, recordId: id }, summary: '已删除该条进度记录。' };
    },
  },

  // ============ EXTRA: reviews_and_memory_admin writes (9) ============
  {
    definition: {
      name: 'journal.update_meta',
      description: '更新日记心情或星标状态。',
      parameters: {
        type: 'object',
        required: ['date'],
        properties: { date: { type: 'string' }, mood: { type: 'string' }, starred: { type: 'boolean' } },
      },
    },
    riskTier: 'tier_a',
    readOnly: false,
    execute: async (args, ctx) => {
      const date = isValidIsoDate(args.date) ? args.date : ctx.logicalToday;
      const journals = await ctx.internals.collections.getJournals();
      const before = journals[date] ?? { date, lifeLog: '', showInLibrary: true };
      const after = await ctx.internals.collections.upsertJournal(date, {
        ...before,
        ...(typeof args.mood === 'string' ? { mood: args.mood } : {}),
        ...(typeof args.starred === 'boolean' ? { starred: args.starred } : {}),
        updatedAt: ctx.nowIso,
      });
      ctx.internals.emitChange('journals', date);
      return { kind: 'ok', data: { journal: after }, summary: `已更新 ${date} 日记元信息。` };
    },
  },
  {
    definition: {
      name: 'weeklyReview.append',
      description: '向某周复盘追加内容。',
      parameters: { type: 'object', required: ['startDate', 'endDate', 'content'], properties: { startDate: { type: 'string' }, endDate: { type: 'string' }, content: { type: 'string' } } },
    },
    riskTier: 'tier_a',
    readOnly: false,
    execute: async (args, ctx) => {
      const startDate = isValidIsoDate(args.startDate) ? args.startDate : ctx.logicalToday;
      const endDate = isValidIsoDate(args.endDate) ? args.endDate : ctx.logicalToday;
      const content = typeof args.content === 'string' ? args.content.trim() : '';
      const list = await ctx.internals.collections.listCollection('weeklyReviews', { includeDeleted: false });
      const existing = list.find((r) => r.startDate === startDate);
      const after: WeeklyReview = {
        id: existing?.id ?? nextId('wr', ctx.nowIso),
        startDate,
        endDate,
        content: existing?.content ? `${existing.content}\n\n${content}` : content,
        createdAt: existing?.createdAt ?? ctx.nowIso,
        updatedAt: ctx.nowIso,
        deletedAt: null,
      };
      await ctx.internals.collections.upsertEntity('weeklyReviews', after);
      ctx.internals.emitChange('weeklyReviews', after.id);
      return { kind: 'ok', data: { review: after }, summary: `已追加 ${startDate} 周复盘。` };
    },
  },
  {
    definition: {
      name: 'weeklyReview.replace',
      description: '替换某周复盘内容（需确认）。',
      parameters: { type: 'object', required: ['startDate', 'endDate', 'content'], properties: { startDate: { type: 'string' }, endDate: { type: 'string' }, content: { type: 'string' } } },
    },
    riskTier: 'tier_b',
    readOnly: false,
    execute: async (args, ctx) => {
      const startDate = isValidIsoDate(args.startDate) ? args.startDate : ctx.logicalToday;
      const endDate = isValidIsoDate(args.endDate) ? args.endDate : ctx.logicalToday;
      const list = await ctx.internals.collections.listCollection('weeklyReviews', { includeDeleted: false });
      const existing = list.find((r) => r.startDate === startDate);
      const after: WeeklyReview = {
        id: existing?.id ?? nextId('wr', ctx.nowIso),
        startDate,
        endDate,
        content: typeof args.content === 'string' ? args.content : '',
        createdAt: existing?.createdAt ?? ctx.nowIso,
        updatedAt: ctx.nowIso,
        deletedAt: null,
      };
      await ctx.internals.collections.upsertEntity('weeklyReviews', after);
      ctx.internals.emitChange('weeklyReviews', after.id);
      return { kind: 'ok', data: { review: after }, summary: `已替换 ${startDate} 周复盘。` };
    },
  },
  {
    definition: {
      name: 'weeklyReview.softDelete',
      description: '软删除周复盘（需确认）。',
      parameters: { type: 'object', required: ['reviewId'], properties: { reviewId: { type: 'string' } } },
    },
    riskTier: 'tier_b',
    readOnly: false,
    execute: async (args, ctx) => {
      const id = typeof args.reviewId === 'string' ? args.reviewId : '';
      await ctx.internals.collections.softDeleteEntity('weeklyReviews', id, ctx.nowIso);
      ctx.internals.emitChange('weeklyReviews', id);
      return { kind: 'ok', data: { deleted: true, reviewId: id }, summary: '已删除周复盘。' };
    },
  },
  {
    definition: {
      name: 'reflectionLetter.generate_or_save',
      description: '生成或保存一封每周回顾信。',
      parameters: {
        type: 'object',
        required: ['weekStart', 'weekEnd'],
        properties: { weekStart: { type: 'string' }, weekEnd: { type: 'string' }, encouragement: { type: 'string' }, actionTitle: { type: 'string' } },
      },
    },
    riskTier: 'tier_a',
    readOnly: false,
    execute: async (args, ctx) => {
      const weekStart = isValidIsoDate(args.weekStart) ? args.weekStart : ctx.logicalToday;
      const weekEnd = isValidIsoDate(args.weekEnd) ? args.weekEnd : ctx.logicalToday;
      const letter: ReflectionLetter = {
        id: nextId('rl', ctx.nowIso),
        weekStart,
        weekEnd,
        generatedAt: ctx.nowIso,
        observations: [],
        suggestedAction: {
          title: typeof args.actionTitle === 'string' && args.actionTitle ? args.actionTitle : '保留一段不被打扰的复盘时间',
          status: 'suggested',
        },
        encouragement: typeof args.encouragement === 'string' && args.encouragement ? args.encouragement : '你这周已经很认真地在推进自己的节奏了。',
        privacyLevel: 'S1-local',
        derivedFrom: [],
        createdAt: ctx.nowIso,
        updatedAt: ctx.nowIso,
        deletedAt: null,
      };
      await ctx.internals.collections.upsertEntity('reflectionLetters', letter);
      ctx.internals.emitChange('reflectionLetters', letter.id);
      return { kind: 'ok', data: { letter }, summary: `已保存 ${weekStart} 每周回顾信。` };
    },
  },
  {
    definition: {
      name: 'reflectionLetter.act',
      description: '回应每周回顾信建议行动。',
      parameters: { type: 'object', required: ['letterId', 'status'], properties: { letterId: { type: 'string' }, status: { type: 'string', enum: ['confirmed', 'rejected', 'rewritten'] } } },
    },
    riskTier: 'tier_a',
    readOnly: false,
    execute: async (args, ctx) => {
      const id = typeof args.letterId === 'string' ? args.letterId : '';
      const before = await ctx.internals.collections.getEntityById('reflectionLetters', id);
      if (!before || !isNotDeletedRecord(before)) return blocked('not_found', `未找到回顾信 ${id}`);
      const status = args.status === 'rejected' || args.status === 'rewritten' ? args.status : 'confirmed';
      const after: ReflectionLetter = {
        ...before,
        suggestedAction: { ...before.suggestedAction, status },
        updatedAt: ctx.nowIso,
      };
      await ctx.internals.collections.upsertEntity('reflectionLetters', after);
      ctx.internals.emitChange('reflectionLetters', id);
      return { kind: 'ok', data: { letter: after }, summary: `已更新回顾信建议状态为 ${status}。` };
    },
  },
  {
    definition: {
      name: 'reflectionLetter.soft_delete',
      description: '软删除每周回顾信（需确认）。',
      parameters: { type: 'object', required: ['letterId'], properties: { letterId: { type: 'string' } } },
    },
    riskTier: 'tier_b',
    readOnly: false,
    execute: async (args, ctx) => {
      const id = typeof args.letterId === 'string' ? args.letterId : '';
      await ctx.internals.collections.softDeleteEntity('reflectionLetters', id, ctx.nowIso);
      ctx.internals.emitChange('reflectionLetters', id);
      return { kind: 'ok', data: { deleted: true, letterId: id }, summary: '已删除每周回顾信。' };
    },
  },
  {
    definition: {
      name: 'memory.update',
      description: '更新一条已有记忆的标题、内容或置顶状态。',
      parameters: {
        type: 'object',
        required: ['memoryId'],
        properties: { memoryId: { type: 'string' }, title: { type: 'string' }, content: { type: 'string' }, pinned: { type: 'boolean' } },
      },
    },
    riskTier: 'tier_a',
    readOnly: false,
    execute: async (args, ctx) => {
      const id = typeof args.memoryId === 'string' ? args.memoryId : '';
      const updated = await ctx.internals.aiMemory.updateMemoryItem(id, {
        ...(typeof args.title === 'string' ? { title: args.title } : {}),
        ...(typeof args.content === 'string' ? { content: args.content } : {}),
        ...(typeof args.pinned === 'boolean' ? { pinned: args.pinned } : {}),
        nowIso: ctx.nowIso,
        actor: 'ai',
      });
      if (!updated) return blocked('not_found', `未找到记忆 ${id}`);
      ctx.internals.emitChange('memory', id);
      return { kind: 'ok', data: { memory: updated }, summary: `已更新记忆「${updated.title}」。` };
    },
  },
  {
    definition: {
      name: 'memory.consolidate',
      description: '执行记忆沉淀晋升（跨 >= 3 个不同日期的情景记忆晋升为语义记忆）。',
      parameters: { type: 'object', properties: {} },
    },
    riskTier: 'tier_a',
    readOnly: false,
    execute: async (_args, ctx) => {
      const result = await consolidateMemories(ctx.internals.aiMemory, ctx.nowIso);
      ctx.internals.emitChange('memory');
      return {
        kind: 'ok',
        data: { ...result },
        summary: `已完成记忆整理：扫描 ${result.scanned} 条，晋升 ${result.promotedToSemantic} 条长期语义记忆。`,
      };
    },
  },
];
