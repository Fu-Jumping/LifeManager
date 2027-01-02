import { randomUUID } from 'node:crypto';
import { computeFocusMutationDraft } from '../../../src/commands/focus';
import { sumTaskProgress } from '../../../src/services/progressRecords';
import { isProjectTask, syncProjectTask } from '../../../src/services/projectRules';
import {
  buildTaskOccurrenceRecordId,
  resolveRecurringOccurrenceTask,
} from '../../../src/services/recurringTasks';
import { normalizeAIAssistantTaskScene } from '../../../src/shared/taskDefaults';
import { sanitizeTaskTitle } from '../../../src/shared/taskTitle';
import type {
  DateMode,
  DBData,
  DietFeeling,
  FocusLog,
  FoodSource,
  Habit,
  HabitRecord,
  MealType,
  ProgressRecord,
  ProjectKind,
  SleepQuality,
  Task,
  TaskOccurrenceRecord,
  TaskOccurrenceStatusOverride,
  TaskQuadrant,
  TaskScene,
  TaskStatus,
} from '../../../src/types';
import { isValidCalendarDate } from '../../../src/utils/logicalDate';
import { MAX_SAFE_PROGRESS_VALUE, toMinutes } from '../../../src/utils/progressTime';
import { resolveLogicalTodayDate } from './readTools';
import type { AgentToolContext, AgentToolExecutionOutcome } from './toolContract';

export const VALID_TASK_STATUSES: readonly TaskStatus[] = [
  'todo',
  'blocked',
  'in_review',
  'completed',
];
export const VALID_OCCURRENCE_STATUSES: readonly Exclude<TaskOccurrenceStatusOverride, null>[] = [
  ...VALID_TASK_STATUSES,
  'skipped',
];
export const VALID_TASK_QUADRANTS: readonly TaskQuadrant[] = [
  'q1',
  'q2',
  'q3',
  'q4',
  'someday',
];
export const VALID_TASK_SCENES: readonly TaskScene[] = [
  'life',
  'study',
  'internship',
  'club',
  'self_growth',
  'finance',
];
export const VALID_DATE_MODES: readonly DateMode[] = ['single', 'range', 'recurring', 'progress'];
export const VALID_PROGRESS_TYPES = ['count', 'time'] as const;
export const VALID_PROJECT_KINDS: readonly ProjectKind[] = ['stage', 'continuous'];
export const VALID_TIME_PROGRESS_UNITS = ['分钟', '小时', '天'] as const;
export const VALID_RECURRING_FREQUENCIES = ['daily', 'weekly', 'monthly', 'yearly'] as const;
export const VALID_MEAL_TYPES: readonly MealType[] = ['breakfast', 'lunch', 'dinner', 'snack'];
export const VALID_FOOD_SOURCES: readonly FoodSource[] = [
  'canteen',
  'takeout',
  'homemade',
  'restaurant',
  'fruit',
  'snack',
  'drink',
  'other',
  'healthy',
  'unhealthy',
  'high-protein',
  'low-carb',
  'vegan',
  'spicy',
  'sweet',
  'salty',
  'greasy',
  'light',
];
const VALID_FOOD_SOURCE_SET = new Set<string>(VALID_FOOD_SOURCES);

export const VALID_DIET_FEELINGS: readonly DietFeeling[] = [
  'hungry',
  'perfect',
  'full',
  'stuffed',
  'greasy',
  'light',
];
export const VALID_HABIT_TYPES = ['boolean', 'count', 'time'] as const;
export const VALID_HABIT_TIMES = ['morning', 'afternoon', 'evening', 'any'] as const;
export const VALID_HABIT_FREQUENCIES = ['daily', 'weekly', 'monthly', 'custom'] as const;
export const VALID_COURSE_WEEK_TYPES = ['all', 'odd', 'even'] as const;
export const VALID_COURSE_EXCEPTION_TYPES = ['cancel', 'modify', 'note'] as const;
export const OCCURRENCE_SERIES_ONLY_FIELDS = new Set<string>([
  'dateMode',
  'recurringRule',
  'progressConfig',
  'projectKind',
  'startDate',
  'endDate',
  'isDailyPlan',
]);

export const TASK_PATCH_ALLOWED_KEYS = new Set<string>([
  'title',
  'description',
  'planDate',
  'startDate',
  'endDate',
  'dateMode',
  'recurringRule',
  'progressConfig',
  'projectKind',
  'estimatedTime',
  'startTime',
  'endTime',
  'color',
  'scene',
  'quadrant',
  'status',
  'isDailyPlan',
]);

export interface NormalizedProgressConfigInput {
  type: 'count' | 'time';
  total: number;
  unit: string;
  currentCount?: number;
}

export const PROGRESS_CONFIG_SCHEMA = {
  type: 'object',
  properties: {
    type: { type: 'string', enum: [...VALID_PROGRESS_TYPES] },
    total: { type: 'number' },
    unit: { type: 'string' },
    currentCount: { type: 'number' },
  },
  required: ['total', 'unit'],
};

export const TASK_CHANGES_SCHEMA = {
  type: 'object',
  properties: {
    title: { type: 'string' },
    description: { type: 'string' },
    planDate: { type: 'string' },
    startDate: { type: 'string' },
    endDate: { type: ['string', 'null'] },
    dateMode: { type: 'string', enum: [...VALID_DATE_MODES] },
    recurringRule: {
      type: 'object',
      description: '{ frequency: "daily"|"weekly"|"monthly", interval: number, byDay?: number[], until?: "YYYY-MM-DD" }',
    },
    progressConfig: PROGRESS_CONFIG_SCHEMA,
    projectKind: { type: 'string', enum: [...VALID_PROJECT_KINDS] },
    estimatedTime: { type: 'number' },
    startTime: { type: ['string', 'null'] },
    endTime: { type: ['string', 'null'] },
    color: { type: 'string' },
    scene: { type: 'string', enum: [...VALID_TASK_SCENES, 'habit'] },
    quadrant: { type: 'string', enum: [...VALID_TASK_QUADRANTS] },
    status: { type: 'string', enum: [...VALID_TASK_STATUSES] },
    isDailyPlan: { type: 'boolean' },
  },
};

export const buildObjectSchema = (
  required: string[],
  properties: Record<string, unknown>,
): Record<string, unknown> => ({
  type: 'object',
  ...(required.length > 0 ? { required } : {}),
  properties,
});

export const blockedOutcome = (
  code: Extract<AgentToolExecutionOutcome, { kind: 'blocked' }>['code'],
  message: string,
  recoverable: boolean,
): Extract<AgentToolExecutionOutcome, { kind: 'blocked' }> => ({
  kind: 'blocked',
  code,
  message,
  recoverable,
});

export const isPlainRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);

export const isNonEmptyString = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0;

export const isValidIsoDate = (value: unknown): value is string =>
  typeof value === 'string' && isValidCalendarDate(value.trim());

export const normalizeClockTime = (
  value: unknown,
  opts?: { allow24?: boolean },
): string | null => {
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  if (opts?.allow24 && /^24:00(?::00)?$/.test(trimmed)) {
    return '24:00';
  }
  const match = /^([01]?\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$/.exec(trimmed);
  if (!match) {
    return null;
  }
  return `${match[1]!.padStart(2, '0')}:${match[2]}`;
};

export const isValidClockTime = (value: unknown): value is string =>
  normalizeClockTime(value) !== null;

export const isFiniteNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

export const toMinutesOfDay = (clockTime: string): number => {
  const [hours, minutes] = clockTime.split(':').map(Number);
  return hours * 60 + minutes;
};

export const computeClockDurationMinutes = (startTime: string, endTime: string): number => {
  const start = toMinutesOfDay(startTime);
  const end = toMinutesOfDay(endTime);
  return end > start ? end - start : end + 24 * 60 - start;
};

export const isPlausibleCrossMidnightRange = (startTime: string, endTime: string): boolean => {
  const start = toMinutesOfDay(startTime);
  const end = toMinutesOfDay(endTime);
  if (end >= start) {
    return false;
  }
  const span = end + 24 * 60 - start;
  return start >= 12 * 60 && span > 0 && span <= 12 * 60;
};

export const clampIntRange = (value: number, min: number, max: number): number => {
  if (!Number.isFinite(value)) {
    return min;
  }
  return Math.min(max, Math.max(min, Math.round(value)));
};

const MIN_CLAMPED_UTC_MS = Date.UTC(100, 0, 1);
const MAX_CLAMPED_UTC_MS = Date.UTC(9999, 11, 31);

export const addDaysIso = (isoDate: string, days: number): string => {
  const [year, month, day] = isoDate.split('-').map(Number);
  const rawMs = Date.UTC(year, month - 1, day + days);
  const clampedMs = Math.min(MAX_CLAMPED_UTC_MS, Math.max(MIN_CLAMPED_UTC_MS, rawMs));
  return new Date(clampedMs).toISOString().slice(0, 10);
};

export const getWeekRangeForDate = (
  isoDate: string,
  startOfWeek: 0 | 1 = 1,
): { startDate: string; endDate: string } => {
  const [year, month, day] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(year, month - 1, day));
  const dow = dt.getUTCDay();
  const offsetToStart = (dow - startOfWeek + 7) % 7;
  const startDate = addDaysIso(isoDate, -offsetToStart);
  return {
    startDate,
    endDate: addDaysIso(startDate, 6),
  };
};

export const resolveDefaultDate = (
  ctx: AgentToolContext,
  fallbackIso: string,
  dayStartHour?: number,
): string => {
  if (ctx.activeViewContext?.selectedDate && isValidIsoDate(ctx.activeViewContext.selectedDate)) {
    return ctx.activeViewContext.selectedDate.trim();
  }
  return resolveLogicalTodayDate(ctx.nowIso, fallbackIso, dayStartHour);
};

export const appendTextBlock = (existingText: string | undefined, appendText: string): string => {
  const existing = existingText?.trim() ?? '';
  const incoming = appendText.trim();
  if (!existing) {
    return incoming;
  }
  if (!incoming) {
    return existing;
  }
  return `${existing}\n\n${incoming}`;
};

const FOOD_SOURCE_ZH_ALIASES: Readonly<Record<string, FoodSource>> = {
  食堂: 'canteen',
  外卖: 'takeout',
  自制: 'homemade',
  自己做: 'homemade',
  家常: 'homemade',
  下馆子: 'restaurant',
  餐厅: 'restaurant',
  堂食: 'restaurant',
  水果: 'fruit',
  零食: 'snack',
  加餐: 'snack',
  饮料: 'drink',
  饮品: 'drink',
  其他: 'other',
  健康: 'healthy',
  不健康: 'unhealthy',
  高蛋白: 'high-protein',
  低碳: 'low-carb',
  低碳水: 'low-carb',
  素食: 'vegan',
  纯素: 'vegan',
  辣: 'spicy',
  微辣: 'spicy',
  甜: 'sweet',
  甜食: 'sweet',
  咸: 'salty',
  油腻: 'greasy',
  清淡: 'light',
  少油: 'light',
};

export const normalizeFoodSourceTags = (
  rawTags: unknown,
  toolName: string,
): { ok: true; tags: FoodSource[] } | { ok: false; error: string } => {
  if (!Array.isArray(rawTags) || !rawTags.every((t) => typeof t === 'string')) {
    return { ok: false, error: `${toolName} tags 必须为字符串数组` };
  }
  const normalized: FoodSource[] = [];
  const invalid: string[] = [];
  for (const raw of rawTags) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const mapped = VALID_FOOD_SOURCE_SET.has(trimmed)
      ? (trimmed as FoodSource)
      : FOOD_SOURCE_ZH_ALIASES[trimmed] ?? FOOD_SOURCE_ZH_ALIASES[trimmed.toLowerCase()];
    if (!mapped) {
      invalid.push(trimmed);
      continue;
    }
    if (!normalized.includes(mapped)) {
      normalized.push(mapped);
    }
  }
  if (invalid.length > 0) {
    return {
      ok: false,
      error: `${toolName} 包含不受支持的饮食标签（${invalid.join('、')}）；tags 为可选字段，可省略不传或改用受支持标签：${VALID_FOOD_SOURCES.join(' / ')}`,
    };
  }
  return { ok: true, tags: normalized };
};

export const normalizeSleepQualityInput = (
  rawQuality: number,
): { quality: SleepQuality; originalPercentageScore?: number } => {
  if (Number.isFinite(rawQuality) && rawQuality > 10 && rawQuality <= 100) {
    const roundedScore = Math.round(rawQuality);
    let quality: SleepQuality;
    if (roundedScore >= 90) {
      quality = 5;
    } else if (roundedScore >= 75) {
      quality = 4;
    } else if (roundedScore >= 60) {
      quality = 3;
    } else if (roundedScore >= 40) {
      quality = 2;
    } else {
      quality = 1;
    }
    return { quality, originalPercentageScore: roundedScore };
  }
  return { quality: clampIntRange(rawQuality, 1, 5) as SleepQuality };
};

export const normalizeHabitFrequency = (
  raw: unknown,
  toolName: string,
): { ok: true; value: Habit['frequency'] } | { ok: false; error: string } => {
  if (typeof raw === 'string') {
    const trimmed = raw.trim().toLowerCase();
    if (trimmed === 'daily') {
      return { ok: true, value: { type: 'daily' } };
    }
    if (trimmed === 'monthly') {
      return {
        ok: false,
        error: `${toolName} monthly 频率需以对象提供具体日期（如 { type: "monthly", days: [1, 15] }）`,
      };
    }
  }
  if (!isPlainRecord(raw)) {
    return { ok: false, error: `${toolName} frequency 必须为对象（如 { type: "daily" }、{ type: "weekly", days: [1,3,5] } 或 { type: "monthly", days: [1,15] }）` };
  }
  const fType = raw.type;
  if (typeof fType !== 'string' || !(VALID_HABIT_FREQUENCIES as readonly string[]).includes(fType)) {
    return { ok: false, error: `${toolName} frequency.type 无效` };
  }
  if (fType === 'weekly') {
    if (
      !Array.isArray(raw.days)
      || raw.days.length === 0
      || !raw.days.every((d) => typeof d === 'number' && Number.isInteger(d) && d >= 0 && d <= 7)
    ) {
      return {
        ok: false,
        error: `${toolName} weekly 频率的 days 必须为 0..7（0 或 7 均代表周日）的整数数组`,
      };
    }
    return {
      ok: true,
      value: {
        type: 'weekly',
        days: Array.from(new Set((raw.days as number[]).map((d) => (d === 7 ? 0 : d)))),
      },
    };
  }
  if (fType === 'monthly') {
    if (
      !Array.isArray(raw.days)
      || raw.days.length === 0
      || !raw.days.every((d) => typeof d === 'number' && Number.isInteger(d) && d >= 1 && d <= 31)
    ) {
      return { ok: false, error: `${toolName} monthly 频率的 days 必须为 1..31 的整数数组` };
    }
    return {
      ok: true,
      value: { type: 'monthly', days: Array.from(new Set(raw.days as number[])) },
    };
  }
  if (fType === 'custom') {
    if (typeof raw.interval !== 'number' || !Number.isInteger(raw.interval) || raw.interval <= 0) {
      return { ok: false, error: `${toolName} custom 频率必须提供正整数 interval` };
    }
    return { ok: true, value: { type: 'custom', interval: raw.interval } };
  }
  return { ok: true, value: { type: 'daily' } };
};

export const parseTaskOccurrenceId = (
  rawId: string,
): { baseTaskId: string; occurrenceDate: string } | null => {
  const sep = rawId.lastIndexOf(':');
  if (sep <= 0) {
    return null;
  }
  const baseTaskId = rawId.slice(0, sep).trim();
  const occurrenceDate = rawId.slice(sep + 1).trim();
  if (!baseTaskId || !isValidIsoDate(occurrenceDate)) {
    return null;
  }
  return { baseTaskId, occurrenceDate };
};

export const resolveRecurringOccurrenceTarget = (
  snapshot: DBData,
  rawId: string,
): {
  baseTask: Task;
  occurrenceDate: string;
  occurrenceId: string;
  occurrenceTask: Task;
  existingRecord?: TaskOccurrenceRecord;
} | null => {
  const parsed = parseTaskOccurrenceId(rawId);
  if (!parsed) {
    return null;
  }
  const baseTask = (snapshot.tasks ?? []).find(
    (t) => t.id === parsed.baseTaskId && !t.deletedAt && t.dateMode === 'recurring',
  );
  if (!baseTask) {
    return null;
  }
  const startOfWeek: 0 | 1 = snapshot.settings?.schedule?.startOfWeek === 0 ? 0 : 1;
  const occurrenceTask = resolveRecurringOccurrenceTask(
    snapshot,
    baseTask.id,
    parsed.occurrenceDate,
    { startOfWeek },
  );
  if (!occurrenceTask) {
    return null;
  }
  const occurrenceId = buildTaskOccurrenceRecordId(baseTask.id, parsed.occurrenceDate);
  const existingRecord = (snapshot.taskOccurrences ?? []).find((o) => o.id === occurrenceId);
  return {
    baseTask,
    occurrenceDate: parsed.occurrenceDate,
    occurrenceId,
    occurrenceTask,
    existingRecord,
  };
};

export const buildOccurrenceRecordFromChanges = (
  baseTask: Task,
  occurrenceDate: string,
  existingRecord: TaskOccurrenceRecord | undefined,
  changes: Record<string, unknown>,
  nowIso: string,
): TaskOccurrenceRecord => {
  const occurrenceId = buildTaskOccurrenceRecordId(baseTask.id, occurrenceDate);
  const next: TaskOccurrenceRecord = {
    ...(existingRecord ?? {}),
    id: occurrenceId,
    taskId: baseTask.id,
    occurrenceDate,
    createdAt: existingRecord?.createdAt ?? nowIso,
    updatedAt: nowIso,
    deletedAt: undefined,
  };
  if (typeof changes.planDate === 'string') {
    if (changes.planDate !== occurrenceDate) {
      next.effectiveDate = changes.planDate;
    } else {
      delete next.effectiveDate;
    }
  }
  if (typeof changes.status === 'string') {
    next.statusOverride = changes.status as TaskOccurrenceStatusOverride;
  }
  if (typeof changes.title === 'string') {
    next.titleOverride = changes.title;
  }
  if (typeof changes.description === 'string') {
    next.descriptionOverride = changes.description;
  }
  if (changes.startTime === null) {
    delete next.startTimeOverride;
  } else if (typeof changes.startTime === 'string') {
    next.startTimeOverride = changes.startTime;
  }
  if (changes.endTime === null) {
    delete next.endTimeOverride;
  } else if (typeof changes.endTime === 'string') {
    next.endTimeOverride = changes.endTime;
  }
  if (typeof changes.estimatedTime === 'number') {
    next.estimatedTimeOverride = changes.estimatedTime;
  }
  if (typeof changes.scene === 'string') {
    next.sceneOverride = changes.scene as TaskScene;
  }
  if (typeof changes.quadrant === 'string') {
    next.quadrantOverride = changes.quadrant as TaskQuadrant;
  }
  if (typeof changes.color === 'string') {
    next.colorOverride = changes.color;
  }
  return next;
};

export const upsertTaskOccurrenceInDraft = (
  draft: DBData,
  record: TaskOccurrenceRecord,
): TaskOccurrenceRecord | undefined => {
  const list = draft.taskOccurrences ?? [];
  const idx = list.findIndex((o) => o.id === record.id);
  const prev = idx >= 0 ? structuredClone(list[idx]) : undefined;
  draft.taskOccurrences = idx >= 0
    ? list.map((item, i) => (i === idx ? record : item))
    : [...list, record];
  return prev;
};

export const syncInitialProgressRecordIfNeeded = (
  draft: DBData,
  task: Task,
  date: string,
  nowIso: string,
  makeId: () => string,
  note: string,
): ProgressRecord | null => {
  if (!isProjectTask(task) || !task.progressConfig) {
    return null;
  }
  const cfg = task.progressConfig;
  const isTime = cfg.type === 'time';
  const isDay = cfg.unit === '天';
  const unitType: ProgressRecord['unitType'] = isDay ? 'day' : isTime ? 'minute' : 'count';
  const targetTotal = isTime && !isDay ? Math.round(task.timeSpent || 0) : Math.max(0, cfg.currentCount || 0);
  const existingRecordSum = sumTaskProgress(task.id, draft.progressRecords ?? [], unitType);
  const focusMinutes = isTime && !isDay
    ? (draft.focusLogs ?? [])
      .filter((l) => !l.deletedAt && l.taskId === task.id)
      .reduce((sum, l) => sum + (Number.isFinite(Number(l.duration)) ? Number(l.duration) : 0), 0)
    : 0;
  const delta = targetTotal - (existingRecordSum + focusMinutes);
  if (delta === 0) {
    return null;
  }
  const record: ProgressRecord = {
    id: makeId(),
    taskId: task.id,
    date,
    unitType,
    delta,
    note,
    source: 'manual',
    createdAt: nowIso,
    updatedAt: nowIso,
  };
  draft.progressRecords = [...(draft.progressRecords ?? []), record];
  return record;
};

export const applyFocusDraftAndCollectUndo = (
  draft: DBData,
  nextFocusLogs: FocusLog[],
  previousLogs: FocusLog[],
  writeNowIso: string,
): {
  changedKeys: Array<keyof DBData>;
  mutatedCollections: string[];
  previousTasks: Task[];
  previousProgressRecords: ProgressRecord[];
  createdProgressIds: string[];
  previousHabitRecords: HabitRecord[];
  createdHabitIds: string[];
} => {
  const prevTasks = draft.tasks ?? [];
  const prevProgress = draft.progressRecords ?? [];
  const prevHabits = draft.habitRecords ?? [];
  const prevProgressById = new Map(prevProgress.map((r) => [r.id, r]));
  const prevHabitsById = new Map(prevHabits.map((r) => [r.id, r]));

  const result = computeFocusMutationDraft(
    draft,
    nextFocusLogs,
    previousLogs,
    writeNowIso,
    () => randomUUID(),
  );

  draft.focusLogs = result.nextFocusLogs;
  draft.dailyStats = result.updatedDailyStats;

  const previousTasks: Task[] = [];
  if (result.updatedTasks) {
    result.updatedTasks.forEach((nextTask, i) => {
      const prevTask = prevTasks[i];
      if (prevTask && nextTask !== prevTask) {
        previousTasks.push(structuredClone(prevTask));
      }
    });
    draft.tasks = result.updatedTasks;
  }

  const previousProgressRecords: ProgressRecord[] = [];
  const createdProgressIds: string[] = [];
  if (result.updatedProgressRecords) {
    const nextIds = new Set(result.updatedProgressRecords.map((r) => r.id));
    for (const prevRec of prevProgress) {
      if (!nextIds.has(prevRec.id)) {
        previousProgressRecords.push(structuredClone(prevRec));
      }
    }
    for (const nextRec of result.updatedProgressRecords) {
      const prevRec = prevProgressById.get(nextRec.id);
      if (!prevRec) {
        createdProgressIds.push(nextRec.id);
      } else if (nextRec !== prevRec) {
        previousProgressRecords.push(structuredClone(prevRec));
      }
    }
    draft.progressRecords = result.updatedProgressRecords;
  }

  const previousHabitRecords: HabitRecord[] = [];
  const createdHabitIds: string[] = [];
  if (result.updatedHabitRecords) {
    for (const nextRec of result.updatedHabitRecords) {
      const prevRec = prevHabitsById.get(nextRec.id);
      if (!prevRec) {
        createdHabitIds.push(nextRec.id);
      } else if (nextRec !== prevRec) {
        previousHabitRecords.push(structuredClone(prevRec));
      }
    }
    draft.habitRecords = result.updatedHabitRecords;
  }

  const mutatedCollections = result.changedKeys.filter((k) => k !== 'dailyStats');
  return {
    changedKeys: result.changedKeys,
    mutatedCollections,
    previousTasks,
    previousProgressRecords,
    createdProgressIds,
    previousHabitRecords,
    createdHabitIds,
  };
};

export const validateRecurringRule = (
  value: unknown,
): { ok: true; value: NonNullable<Task['recurringRule']> } | { ok: false; error: string } => {
  if (!isPlainRecord(value)) {
    return { ok: false, error: 'recurringRule 必须为对象' };
  }
  const frequency = value.frequency;
  const interval = value.interval;
  if (
    typeof frequency !== 'string'
    || !(VALID_RECURRING_FREQUENCIES as readonly string[]).includes(frequency)
  ) {
    return { ok: false, error: 'recurringRule.frequency 无效' };
  }
  if (typeof interval !== 'number' || !Number.isInteger(interval) || interval <= 0) {
    return { ok: false, error: 'recurringRule.interval 必须为正整数' };
  }
  let normalizedByDay: number[] | undefined;
  if (value.byDay !== undefined) {
    if (
      !Array.isArray(value.byDay)
      || !value.byDay.every((day) => typeof day === 'number' && Number.isInteger(day) && day >= 0 && day <= 7)
    ) {
      return { ok: false, error: 'recurringRule.byDay 必须为 0..6 的整数数组' };
    }
    normalizedByDay = Array.from(new Set((value.byDay as number[]).map((day) => (day === 7 ? 0 : day))));
  }
  if (value.until !== undefined && !isValidIsoDate(value.until)) {
    return { ok: false, error: 'recurringRule.until 必须为 YYYY-MM-DD' };
  }

  return {
    ok: true,
    value: {
      frequency: frequency as NonNullable<Task['recurringRule']>['frequency'],
      interval,
      ...(normalizedByDay ? { byDay: normalizedByDay } : {}),
      ...(typeof value.until === 'string' ? { until: value.until.trim() } : {}),
    },
  };
};

export const validateProgressConfig = (
  value: unknown,
): { ok: true; value: NormalizedProgressConfigInput } | { ok: false; error: string } => {
  if (!isPlainRecord(value)) {
    return { ok: false, error: 'progressConfig 必须为对象（含 type、total、unit）' };
  }

  const total = value.total;
  if (
    typeof total !== 'number'
    || !Number.isFinite(total)
    || total <= 0
    || total > MAX_SAFE_PROGRESS_VALUE
  ) {
    return {
      ok: false,
      error: `progressConfig.total 必须为 0..${MAX_SAFE_PROGRESS_VALUE} 之间的正数`,
    };
  }

  const rawUnit = value.unit;
  if (rawUnit !== undefined && !isNonEmptyString(rawUnit)) {
    return { ok: false, error: 'progressConfig.unit 必须为非空字符串' };
  }
  const trimmedUnit = typeof rawUnit === 'string' ? rawUnit.trim() : undefined;

  const rawType = value.type;
  if (rawType !== undefined && rawType !== 'count' && rawType !== 'time') {
    return { ok: false, error: 'progressConfig.type 仅支持 count 或 time' };
  }
  const type: 'count' | 'time' =
    rawType ?? (trimmedUnit === '分钟' || trimmedUnit === '小时' ? 'time' : 'count');

  let unit: string;
  if (type === 'time') {
    unit = trimmedUnit ?? '分钟';
    if (!(VALID_TIME_PROGRESS_UNITS as readonly string[]).includes(unit)) {
      return { ok: false, error: 'time 类型的 progressConfig.unit 仅支持 分钟 / 小时 / 天' };
    }
    if (unit !== '天') {
      const totalMinutes = toMinutes(total, unit);
      if (!Number.isFinite(totalMinutes) || totalMinutes > MAX_SAFE_PROGRESS_VALUE) {
        return {
          ok: false,
          error: `progressConfig.total 换算为分钟后超过安全上限（${MAX_SAFE_PROGRESS_VALUE}）`,
        };
      }
    }
  } else {
    unit = trimmedUnit ?? '次';
  }

  let currentCount: number | undefined;
  if (value.currentCount !== undefined) {
    if (
      typeof value.currentCount !== 'number'
      || !Number.isFinite(value.currentCount)
      || value.currentCount < 0
      || value.currentCount > MAX_SAFE_PROGRESS_VALUE
    ) {
      return {
        ok: false,
        error: `progressConfig.currentCount 必须为 0..${MAX_SAFE_PROGRESS_VALUE} 之间的非负数字`,
      };
    }
    if (type === 'time' && unit !== '天') {
      const currentMinutes = toMinutes(value.currentCount, unit);
      if (!Number.isFinite(currentMinutes) || currentMinutes > MAX_SAFE_PROGRESS_VALUE) {
        return {
          ok: false,
          error: `progressConfig.currentCount 换算为分钟后超过安全上限（${MAX_SAFE_PROGRESS_VALUE}）`,
        };
      }
    }
    currentCount = value.currentCount;
  }

  return {
    ok: true,
    value: {
      type,
      total,
      unit,
      ...(currentCount !== undefined ? { currentCount } : {}),
    },
  };
};

export const validateMergedTaskUpdate = (
  target: Task,
  changes: Record<string, unknown>,
): { ok: true } | { ok: false; error: string } => {
  const effectiveDateMode: DateMode | undefined =
    changes.dateMode !== undefined
      ? (changes.dateMode as DateMode)
      : changes.progressConfig !== undefined || changes.projectKind !== undefined
        ? 'progress'
        : target.dateMode;

  if (
    effectiveDateMode === 'progress'
    && changes.progressConfig === undefined
    && !target.progressConfig
  ) {
    return { ok: false, error: '转为 progress 模式必须提供 progressConfig（含 type、total、unit）' };
  }

  if (
    effectiveDateMode === 'recurring'
    && changes.recurringRule === undefined
    && !target.recurringRule
  ) {
    return { ok: false, error: '转为 recurring 模式必须提供有效的 recurringRule' };
  }

  const effectiveStartDate =
    changes.startDate !== undefined
      ? (changes.startDate as string | undefined)
      : changes.planDate !== undefined && (effectiveDateMode === undefined || effectiveDateMode === 'single')
        ? (changes.planDate as string | undefined)
        : (target.startDate ?? target.planDate);

  const effectiveEndDate =
    changes.endDate === null || changes.projectKind === 'continuous'
      ? undefined
      : typeof changes.endDate === 'string'
        ? changes.endDate
        : effectiveDateMode === 'single' || effectiveDateMode === 'recurring'
          ? undefined
          : target.endDate;

  if (effectiveDateMode === 'range' && !effectiveEndDate) {
    return { ok: false, error: 'range 模式任务必须保留有效的 endDate' };
  }

  if (effectiveStartDate && effectiveEndDate && effectiveEndDate < effectiveStartDate) {
    return { ok: false, error: 'endDate 不能早于 startDate' };
  }

  const effectiveStartTime =
    changes.startTime === null
      ? undefined
      : typeof changes.startTime === 'string'
        ? changes.startTime
        : target.startTime;
  const effectiveEndTime =
    changes.endTime === null
      ? undefined
      : typeof changes.endTime === 'string'
        ? changes.endTime
        : target.endTime;
  if (effectiveStartTime && effectiveEndTime && effectiveStartTime === effectiveEndTime) {
    return { ok: false, error: 'startTime 与 endTime 不能相同' };
  }

  const effectiveStatus = (changes.status as Task['status'] | undefined) ?? target.status;
  if (
    effectiveDateMode === 'progress'
    && (effectiveStatus === 'blocked' || effectiveStatus === 'in_review')
  ) {
    return { ok: false, error: '进度型任务不支持 blocked 或 in_review 状态' };
  }

  return { ok: true };
};

export const applyTaskChangesToRecord = (
  current: Task,
  changes: Record<string, unknown>,
  nowIso: string,
  dayStartHour: number,
  logicalToday: string,
): Task => {
  const {
    progressConfig: rawProgressConfig,
    projectKind: rawProjectKind,
    endDate: rawEndDate,
    ...restChanges
  } = changes;

  const incomingProgressConfig = rawProgressConfig as NormalizedProgressConfigInput | undefined;
  const incomingProjectKind = rawProjectKind as ProjectKind | undefined;
  const effectiveDateMode: DateMode | undefined =
    changes.dateMode !== undefined
      ? (changes.dateMode as DateMode)
      : incomingProgressConfig !== undefined || incomingProjectKind !== undefined
        ? 'progress'
        : current.dateMode;

  const shouldSyncStartDate =
    changes.planDate !== undefined
    && changes.startDate === undefined
    && (effectiveDateMode === undefined || effectiveDateMode === 'single');

  let nextTask: Task = {
    ...current,
    ...(restChanges as Partial<Task>),
    ...(effectiveDateMode !== undefined ? { dateMode: effectiveDateMode } : {}),
    ...(typeof rawEndDate === 'string' ? { endDate: rawEndDate } : {}),
    ...(shouldSyncStartDate ? { startDate: changes.planDate as string } : {}),
    updatedAt: nowIso,
  };

  if (rawEndDate === null || incomingProjectKind === 'continuous') {
    delete nextTask.endDate;
  }
  if (changes.startTime === null) {
    delete nextTask.startTime;
  }
  if (changes.endTime === null) {
    delete nextTask.endTime;
  }

  if (effectiveDateMode === 'progress') {
    const resolvedStartDate = nextTask.startDate ?? nextTask.planDate ?? logicalToday;
    nextTask.startDate = resolvedStartDate;
    nextTask.planDate = nextTask.planDate ?? resolvedStartDate;

    if (incomingProgressConfig) {
      const prevCfg = current.progressConfig;
      const prevUnitKind = prevCfg
        ? (prevCfg.type === 'time' ? (prevCfg.unit === '天' ? 'day' : 'minute') : 'count')
        : null;
      const nextUnitKind = incomingProgressConfig.type === 'time'
        ? (incomingProgressConfig.unit === '天' ? 'day' : 'minute')
        : 'count';
      const isNonDayTime =
        incomingProgressConfig.type === 'time' && incomingProgressConfig.unit !== '天';
      let resolvedCurrentCount: number;
      if (isNonDayTime) {
        if (incomingProgressConfig.currentCount !== undefined) {
          const mins = toMinutes(incomingProgressConfig.currentCount, incomingProgressConfig.unit);
          nextTask.timeSpent = mins;
          resolvedCurrentCount = mins;
        } else {
          const fallbackSpent = Math.max(
            0,
            Math.round(Number.isFinite(current.timeSpent) ? current.timeSpent : 0),
          );
          resolvedCurrentCount =
            prevCfg?.type === 'time' && prevCfg.unit !== '天'
              ? (prevCfg.currentCount ?? fallbackSpent)
              : fallbackSpent;
        }
      } else {
        resolvedCurrentCount =
          incomingProgressConfig.currentCount !== undefined
            ? incomingProgressConfig.currentCount
            : (prevUnitKind === nextUnitKind ? (prevCfg?.currentCount ?? 0) : 0);
      }
      nextTask.progressConfig = {
        type: incomingProgressConfig.type,
        total: incomingProgressConfig.total,
        unit: incomingProgressConfig.unit,
        currentCount: resolvedCurrentCount,
        logs: prevCfg?.logs ? structuredClone(prevCfg.logs) : [],
      };
      if (prevUnitKind !== null && prevUnitKind !== nextUnitKind && current.projectMeta) {
        const nextProjectMeta = { ...current.projectMeta };
        delete nextProjectMeta.completedAt;
        delete nextProjectMeta.completionSource;
        delete nextProjectMeta.completedProgressSnapshot;
        if (current.projectMeta.status === 'completed' || current.status === 'completed') {
          nextProjectMeta.reopenedAt = nowIso;
          if (nextProjectMeta.status === 'completed') {
            nextProjectMeta.status = 'in_progress';
          }
          if (nextTask.status === 'completed') {
            nextTask.status = 'todo';
          }
        }
        nextTask.projectMeta = nextProjectMeta;
      }
    }

    const nextKind: ProjectKind =
      incomingProjectKind
      ?? (rawEndDate !== undefined || current.dateMode !== 'progress'
        ? (nextTask.endDate ? 'stage' : 'continuous')
        : (current.projectMeta?.kind ?? (nextTask.endDate ? 'stage' : 'continuous')));

    if (nextKind === 'continuous') {
      delete nextTask.endDate;
    }

    nextTask.projectMeta = {
      ...(nextTask.projectMeta ?? current.projectMeta ?? { status: 'not_started', manualStatus: null }),
      kind: nextKind,
    };

    nextTask = {
      ...syncProjectTask(nextTask, logicalToday, dayStartHour).task,
      updatedAt: nowIso,
    };
  } else if (changes.dateMode !== undefined && changes.dateMode !== 'progress') {
    delete nextTask.progressConfig;
    delete nextTask.projectMeta;
    if (
      (changes.dateMode === 'single' || changes.dateMode === 'recurring')
      && rawEndDate === undefined
    ) {
      delete nextTask.endDate;
    }
  }

  return nextTask;
};

export const validateTaskPatchObject = (
  rawChanges: unknown,
  requireNonEmpty: boolean,
): { ok: true; changes: Record<string, unknown> } | { ok: false; error: string } => {
  if (!isPlainRecord(rawChanges)) {
    return { ok: false, error: 'changes 必须为对象' };
  }

  const normalized: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(rawChanges)) {
    if (value === undefined) {
      continue;
    }
    if (!TASK_PATCH_ALLOWED_KEYS.has(key)) {
      return { ok: false, error: `不支持修改任务字段 "${key}"` };
    }

    switch (key) {
      case 'title': {
        if (!isNonEmptyString(value)) {
          return { ok: false, error: 'title 不能为空' };
        }
        const sanitizedTitle = sanitizeTaskTitle(value);
        if (!sanitizedTitle) {
          return { ok: false, error: 'title 不能为空' };
        }
        normalized.title = sanitizedTitle;
        break;
      }
      case 'description': {
        if (typeof value !== 'string') {
          return { ok: false, error: 'description 必须为字符串' };
        }
        if (value.length > 10_000) {
          return { ok: false, error: 'description 不能超过 10000 个字符' };
        }
        normalized.description = value.trim();
        break;
      }
      case 'color': {
        if (typeof value !== 'string') {
          return { ok: false, error: `${key} 必须为字符串` };
        }
        normalized[key] = value.trim();
        break;
      }
      case 'planDate':
      case 'startDate': {
        if (!isValidIsoDate(value)) {
          return { ok: false, error: `${key} 必须为有效的 YYYY-MM-DD 日期` };
        }
        normalized[key] = value.trim();
        break;
      }
      case 'endDate': {
        if (value === null) {
          normalized.endDate = null;
          break;
        }
        if (!isValidIsoDate(value)) {
          return { ok: false, error: 'endDate 必须为有效的 YYYY-MM-DD 日期或 null' };
        }
        normalized.endDate = value.trim();
        break;
      }
      case 'dateMode': {
        if (typeof value !== 'string' || !(VALID_DATE_MODES as readonly string[]).includes(value)) {
          return { ok: false, error: 'dateMode 仅支持 single / range / recurring / progress' };
        }
        normalized.dateMode = value;
        break;
      }
      case 'recurringRule': {
        const ruleCheck = validateRecurringRule(value);
        if (!ruleCheck.ok) {
          return ruleCheck;
        }
        normalized.recurringRule = ruleCheck.value;
        break;
      }
      case 'progressConfig': {
        const progressCheck = validateProgressConfig(value);
        if (!progressCheck.ok) {
          return progressCheck;
        }
        normalized.progressConfig = progressCheck.value;
        break;
      }
      case 'projectKind': {
        if (
          typeof value !== 'string'
          || !(VALID_PROJECT_KINDS as readonly string[]).includes(value)
        ) {
          return { ok: false, error: 'projectKind 仅支持 stage 或 continuous' };
        }
        normalized.projectKind = value;
        break;
      }
      case 'estimatedTime': {
        if (
          typeof value !== 'number'
          || !Number.isFinite(value)
          || !Number.isInteger(value)
          || value < 0
          || value > 100_000
        ) {
          return { ok: false, error: 'estimatedTime 必须为 0..100000 之间的整数' };
        }
        normalized.estimatedTime = value;
        break;
      }
      case 'startTime':
      case 'endTime': {
        if (value === null) {
          normalized[key] = null;
          break;
        }
        const clock = normalizeClockTime(value, key === 'endTime' ? { allow24: true } : undefined);
        if (!clock) {
          return { ok: false, error: `${key} 必须为有效的 HH:MM 时间或 null` };
        }
        normalized[key] = clock;
        break;
      }
      case 'scene': {
        if (
          typeof value !== 'string'
          || (!(VALID_TASK_SCENES as readonly string[]).includes(value) && value !== 'habit')
        ) {
          return { ok: false, error: 'scene 值无效' };
        }
        normalized.scene = normalizeAIAssistantTaskScene(value as TaskScene | 'habit');
        break;
      }
      case 'quadrant': {
        if (typeof value !== 'string' || !(VALID_TASK_QUADRANTS as readonly string[]).includes(value)) {
          return { ok: false, error: 'quadrant 值无效' };
        }
        normalized.quadrant = value;
        break;
      }
      case 'status': {
        if (typeof value !== 'string' || !(VALID_TASK_STATUSES as readonly string[]).includes(value)) {
          return { ok: false, error: 'status 值无效' };
        }
        normalized.status = value;
        break;
      }
      case 'isDailyPlan': {
        if (typeof value !== 'boolean') {
          return { ok: false, error: 'isDailyPlan 必须为布尔值' };
        }
        normalized.isDailyPlan = value;
        break;
      }
      default:
        break;
    }
  }

  if (requireNonEmpty && Object.keys(normalized).length === 0) {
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

  return { ok: true, changes: normalized };
};
