import { randomUUID } from 'node:crypto';
import { isCourseVisibleInSemester } from '../../../src/shared/courseVisibility';
import { runWithReflectionLock } from '../reflectionLock';
import { computeFocusMutationDraft, materializeFocusLogs } from '../../../src/commands/focus';
import { buildDailyStatsFromFocusLogs } from '../../../src/commands/focusDerived';
import { sumTaskProgress } from '../../../src/services/progressRecords';
import {
  addWaterIntakeToRecords,
  restoreWaterIntakeToRecords,
  setWaterGoalOnRecords,
  softDeleteWaterIntakeFromRecords,
} from '../../../src/commands/waterModel';
import {
  applyManualProjectStatus,
  getProjectStatus,
  isProjectTask,
  syncProjectTask,
} from '../../../src/services/projectRules';
import {
  buildTaskOccurrenceRecordId,
  resolveRecurringOccurrenceTask,
} from '../../../src/services/recurringTasks';
import { mergeSettingsPatch } from '../../../src/shared/settings';
import {
  getDefaultTaskColorFromSettings,
  getFallbackTaskQuadrant,
  getFallbackTaskScene,
  inferTaskSceneFromText,
  normalizeAIAssistantTaskScene,
} from '../../../src/shared/taskDefaults';
import {
  COURSE_EXCEPTION_ACTION_LABELS,
  formatToolDisplayName,
  formatVersionConflictMessage as formatUserFacingConflictMessage,
  TASK_FIELD_LABELS,
  TASK_STATUS_LABELS,
} from '../../../src/shared/ai/userFacingCopy';
import type {
  AppSettingsPatch,
  Countdown,
  Course,
  CourseException,
  CourseSchedule,
  DailyJournal,
  DateMode,
  DBData,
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
  ReflectionLetterActionStatus,
  ReflectionLetterObservation,
  Semester,
  SleepNapSession,
  SleepQuality,
  SleepRecord,
  Task,
  TaskOccurrenceRecord,
  TaskOccurrenceStatusOverride,
  TaskQuadrant,
  TaskScene,
  TaskStatus,
  WeeklyReview,
} from '../../../src/types';
import type {
  AgentExpectedVersion,
  AgentToolRiskTier,
} from '../../../src/types/aiAgent';
import dayjs from 'dayjs';
import { clampDaysCount } from '../../../src/utils/dayCountProgress';
import {
  buildFocusLogDraftFromForm,
  findFocusLogConflicts,
  isFocusLogDraftInFuture,
} from '../../../src/utils/focusLogForm';
import {
  formatLocalClockTime,
  formatLogicalDate,
  normalizeDayStartHour,
} from '../../../src/utils/logicalDate';
import { projectPublicSettings, resolveLogicalTodayDate } from './readTools';
import { fromMinutes, toMinutes } from '../../../src/utils/progressTime';
import { containsSensitiveCredential } from '../memory/memoryGuards';
import { attachPostWriteCheckToUndoToken } from './agentUndo';
import {
  captureExpectedVersions,
  classifyWriteRisk,
  computeIdempotencyKey,
  findSensitiveSettingsField,
  PUBLIC_SETTINGS_SECTIONS,
  verifyExpectedVersions,
  verifyExpectedVersionsSync,
  type ExpectedVersionRef,
  type VersionConflict,
} from './hitlGate';
import type {
  AgentRegisteredTool,
  AgentToolContext,
  AgentToolExecutionOutcome,
  AgentToolValidationResult,
} from './toolContract';

export interface WriteToolsDeps {
  getSnapshot: () => DBData;
  mutateDB: <T>(
    mutator: (draft: DBData) => { changedKeys: Array<keyof DBData>; result: T },
  ) => Promise<T>;
  createId?: () => string;
  now?: () => string;
  getExpectedVersions?: (
    idempotencyKey: string,
    toolCallId: string,
  ) => AgentExpectedVersion[] | undefined;
  hasExecutedIdempotencyKey?: (idempotencyKey: string) => boolean;
  onJournalMutated?: (date: string, entry: DailyJournal | undefined) => Promise<void> | void;
  generateReflectionLetter?: (input: {
    weekStart?: string;
    weekEnd?: string;
  }) => Promise<unknown>;
}

interface RuntimeContextWithVersions extends AgentToolContext {
  expectedVersions?: AgentExpectedVersion[];
  expectedVersionsByToolCallId?: Record<string, AgentExpectedVersion[]>;
}

const VALID_TASK_STATUSES: readonly TaskStatus[] = [
  'todo',
  'blocked',
  'in_review',
  'completed',
];
const VALID_OCCURRENCE_STATUSES: readonly Exclude<TaskOccurrenceStatusOverride, null>[] = [
  ...VALID_TASK_STATUSES,
  'skipped',
];
const VALID_TASK_QUADRANTS: readonly TaskQuadrant[] = [
  'q1',
  'q2',
  'q3',
  'q4',
  'someday',
];
const VALID_TASK_SCENES: readonly TaskScene[] = [
  'life',
  'study',
  'internship',
  'club',
  'self_growth',
  'finance',
];
const VALID_DATE_MODES: readonly DateMode[] = ['single', 'range', 'recurring', 'progress'];
const VALID_PROGRESS_TYPES = ['count', 'time'] as const;
const VALID_PROJECT_KINDS: readonly ProjectKind[] = ['stage', 'continuous'];
const VALID_TIME_PROGRESS_UNITS = ['分钟', '小时', '天'] as const;
const VALID_RECURRING_FREQUENCIES = ['daily', 'weekly', 'monthly', 'yearly'] as const;
const VALID_MEAL_TYPES: readonly MealType[] = ['breakfast', 'lunch', 'dinner', 'snack'];
const VALID_FOOD_SOURCES: readonly FoodSource[] = [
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
const normalizeFoodSourceTags = (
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
    if (!VALID_FOOD_SOURCE_SET.has(trimmed)) {
      invalid.push(trimmed);
      continue;
    }
    if (!normalized.includes(trimmed as FoodSource)) {
      normalized.push(trimmed as FoodSource);
    }
  }
  if (invalid.length > 0) {
    return {
      ok: false,
      error: `${toolName} 包含不受支持的饮食标签（${invalid.join('、')}），受支持标签：${VALID_FOOD_SOURCES.join(' / ')}`,
    };
  }
  return { ok: true, tags: normalized };
};
const VALID_DIET_FEELINGS: readonly DietFeeling[] = [
  'hungry',
  'perfect',
  'full',
  'stuffed',
  'greasy',
  'light',
];
const VALID_HABIT_TYPES = ['boolean', 'count', 'time'] as const;
const VALID_HABIT_TIMES = ['morning', 'afternoon', 'evening', 'any'] as const;
const VALID_HABIT_FREQUENCIES = ['daily', 'weekly', 'monthly', 'custom'] as const;
const VALID_COURSE_WEEK_TYPES = ['all', 'odd', 'even'] as const;
const VALID_COURSE_EXCEPTION_TYPES = ['cancel', 'modify', 'note'] as const;
const OCCURRENCE_SERIES_ONLY_FIELDS = new Set<string>([
  'dateMode',
  'recurringRule',
  'progressConfig',
  'projectKind',
  'startDate',
  'endDate',
  'isDailyPlan',
]);

const parseTaskOccurrenceId = (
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

const resolveRecurringOccurrenceTarget = (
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

const buildOccurrenceRecordFromChanges = (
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
    deletedAt: null,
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
  if (typeof changes.startTime === 'string') {
    next.startTimeOverride = changes.startTime;
  }
  if (typeof changes.endTime === 'string') {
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

const upsertTaskOccurrenceInDraft = (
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

const syncInitialProgressRecordIfNeeded = (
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

const TASK_PATCH_ALLOWED_KEYS = new Set<string>([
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

interface NormalizedProgressConfigInput {
  type: 'count' | 'time';
  total: number;
  unit: string;
  currentCount?: number;
}

const PROGRESS_CONFIG_SCHEMA = {
  type: 'object',
  description:
    '进度型任务（dateMode="progress"）的进度配置：type 为 count（按次数/章/块/题等）或 time（按分钟/小时/天），total 为大于 0 的目标总量，unit 为单位（如"章""块""题""次""天""小时""分钟"），currentCount 可选（默认 0）。',
  properties: {
    type: { type: 'string', enum: [...VALID_PROGRESS_TYPES] },
    total: { type: 'number' },
    unit: { type: 'string' },
    currentCount: { type: 'number' },
  },
  required: ['total', 'unit'],
};

const TASK_CHANGES_SCHEMA = {
  type: 'object',
  description:
    '要修改的任务字段集合；将普通任务原地升级为进度型时传 dateMode: "progress" 与 progressConfig（保留原起止日期，无需重建）；切回普通模式时传 dateMode: "single"|"range"|"recurring"。',
  properties: {
    title: { type: 'string' },
    description: { type: 'string' },
    planDate: { type: 'string' },
    startDate: { type: 'string' },
    endDate: { type: ['string', 'null'] },
    dateMode: { type: 'string', enum: [...VALID_DATE_MODES] },
    recurringRule: { type: 'object' },
    progressConfig: PROGRESS_CONFIG_SCHEMA,
    projectKind: { type: 'string', enum: [...VALID_PROJECT_KINDS] },
    estimatedTime: { type: 'number' },
    startTime: { type: 'string' },
    endTime: { type: 'string' },
    color: { type: 'string' },
    scene: { type: 'string', enum: [...VALID_TASK_SCENES, 'habit'] },
    quadrant: { type: 'string', enum: [...VALID_TASK_QUADRANTS] },
    status: { type: 'string', enum: [...VALID_TASK_STATUSES] },
    isDailyPlan: { type: 'boolean' },
  },
};

const isPlainRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);

const isNonEmptyString = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0;

const isValidIsoDate = (value: unknown): value is string => {
  if (typeof value !== 'string') {
    return false;
  }
  const trimmed = value.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return false;
  }
  const [year, month, day] = trimmed.split('-').map(Number);
  const dt = new Date(Date.UTC(year, month - 1, day));
  return (
    dt.getUTCFullYear() === year
    && dt.getUTCMonth() === month - 1
    && dt.getUTCDate() === day
  );
};

const normalizeClockTime = (value: unknown): string | null => {
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  const match = /^([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$/.exec(trimmed);
  if (!match) {
    return null;
  }
  return `${match[1]}:${match[2]}`;
};

const isValidClockTime = (value: unknown): value is string =>
  normalizeClockTime(value) !== null;

const isFiniteNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

const toMinutesOfDay = (clockTime: string): number => {
  const [hours, minutes] = clockTime.split(':').map(Number);
  return hours * 60 + minutes;
};

const computeClockDurationMinutes = (startTime: string, endTime: string): number => {
  const start = toMinutesOfDay(startTime);
  const end = toMinutesOfDay(endTime);
  return end > start ? end - start : end + 24 * 60 - start;
};

const isPlausibleCrossMidnightRange = (startTime: string, endTime: string): boolean => {
  const start = toMinutesOfDay(startTime);
  const end = toMinutesOfDay(endTime);
  if (end >= start) {
    return false;
  }
  const span = end + 24 * 60 - start;
  return start >= 12 * 60 && span > 0 && span <= 12 * 60;
};

const clampIntRange = (value: number, min: number, max: number): number => {
  if (!Number.isFinite(value)) {
    return min;
  }
  return Math.min(max, Math.max(min, Math.round(value)));
};

const applyFocusDraftAndCollectUndo = (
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

const addDaysIso = (isoDate: string, days: number): string => {
  const [year, month, day] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(year, month - 1, day + days));
  return dt.toISOString().slice(0, 10);
};

const getWeekRangeForDate = (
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

const resolveDefaultDate = (
  ctx: AgentToolContext,
  fallbackIso: string,
  dayStartHour?: number,
): string => {
  if (ctx.activeViewContext?.selectedDate && isValidIsoDate(ctx.activeViewContext.selectedDate)) {
    return ctx.activeViewContext.selectedDate.trim();
  }
  return resolveLogicalTodayDate(ctx.nowIso, fallbackIso, dayStartHour);
};

const appendTextBlock = (existingText: string | undefined, appendText: string): string => {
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

const validateRecurringRule = (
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
    // AI-14：统一将周日编码 7 归一化为 dayjs 惯例 0，并去重。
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

const validateProgressConfig = (
  value: unknown,
): { ok: true; value: NormalizedProgressConfigInput } | { ok: false; error: string } => {
  if (!isPlainRecord(value)) {
    return { ok: false, error: 'progressConfig 必须为对象（含 type、total、unit）' };
  }

  const total = value.total;
  if (typeof total !== 'number' || !Number.isFinite(total) || total <= 0) {
    return { ok: false, error: 'progressConfig.total 必须为大于 0 的数字' };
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
  } else {
    unit = trimmedUnit ?? '次';
  }

  let currentCount: number | undefined;
  if (value.currentCount !== undefined) {
    if (
      typeof value.currentCount !== 'number'
      || !Number.isFinite(value.currentCount)
      || value.currentCount < 0
    ) {
      return { ok: false, error: 'progressConfig.currentCount 必须为非负数字' };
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

const validateMergedTaskUpdate = (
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

  if (effectiveStartDate && effectiveEndDate && effectiveEndDate < effectiveStartDate) {
    return { ok: false, error: 'endDate 不能早于 startDate' };
  }

  return { ok: true };
};

const applyTaskChangesToRecord = (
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

  if (effectiveDateMode === 'progress') {
    const resolvedStartDate = nextTask.startDate ?? nextTask.planDate ?? logicalToday;
    nextTask.startDate = resolvedStartDate;
    nextTask.planDate = nextTask.planDate ?? resolvedStartDate;

    if (incomingProgressConfig) {
      const prevCfg = current.progressConfig;
      const isNonDayTime =
        incomingProgressConfig.type === 'time' && incomingProgressConfig.unit !== '天';
      let resolvedCurrentCount: number;
      if (isNonDayTime) {
        if (incomingProgressConfig.currentCount !== undefined) {
          const mins = toMinutes(incomingProgressConfig.currentCount, incomingProgressConfig.unit);
          nextTask.timeSpent = mins;
          resolvedCurrentCount = mins;
        } else {
          resolvedCurrentCount =
            prevCfg?.type === 'time' && prevCfg.unit !== '天'
              ? (prevCfg.currentCount ?? 0)
              : 0;
        }
      } else {
        resolvedCurrentCount =
          incomingProgressConfig.currentCount !== undefined
            ? incomingProgressConfig.currentCount
            : (prevCfg?.currentCount ?? 0);
      }
      nextTask.progressConfig = {
        type: incomingProgressConfig.type,
        total: incomingProgressConfig.total,
        unit: incomingProgressConfig.unit,
        currentCount: resolvedCurrentCount,
        logs: prevCfg?.logs ? structuredClone(prevCfg.logs) : [],
      };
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
      ...(current.projectMeta ?? { status: 'not_started', manualStatus: null }),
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

const validateTaskPatchObject = (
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
        normalized.title = value.trim();
        break;
      }
      case 'description':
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
        if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
          return { ok: false, error: 'estimatedTime 必须为非负数字' };
        }
        normalized.estimatedTime = value;
        break;
      }
      case 'startTime':
      case 'endTime': {
        const clock = normalizeClockTime(value);
        if (!clock) {
          return { ok: false, error: `${key} 必须为有效的 HH:MM 时间` };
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

const formatVersionConflictMessage = (conflicts: readonly VersionConflict[]): string =>
  formatUserFacingConflictMessage(conflicts);

const resolveApprovalExpectedVersions = (
  ctx: AgentToolContext,
  deps: WriteToolsDeps,
  args: Record<string, unknown>,
  idempotencyKey: string,
  toolCallId: string,
  pendingCache: Map<string, AgentExpectedVersion[]>,
  pendingByCallCache: Map<string, AgentExpectedVersion[]>,
): AgentExpectedVersion[] | undefined => {
  const runtimeCtx = ctx as RuntimeContextWithVersions;
  if (
    toolCallId.length > 0
    && runtimeCtx.expectedVersionsByToolCallId
    && Array.isArray(runtimeCtx.expectedVersionsByToolCallId[toolCallId])
  ) {
    return runtimeCtx.expectedVersionsByToolCallId[toolCallId];
  }
  if (Array.isArray(runtimeCtx.expectedVersions)) {
    return runtimeCtx.expectedVersions;
  }
  const fromDeps = deps.getExpectedVersions?.(idempotencyKey, toolCallId);
  if (Array.isArray(fromDeps)) {
    return fromDeps;
  }
  if (Array.isArray(args.expectedVersions)) {
    return args.expectedVersions as AgentExpectedVersion[];
  }
  return (
    pendingCache.get(idempotencyKey)
    ?? (toolCallId.length > 0 ? pendingByCallCache.get(`${ctx.runId}:${toolCallId}`) : undefined)
  );
};

interface PreparedWritePlan {
  versionRefs: ExpectedVersionRef[];
  targetCount?: number;
  overwritesExisting?: boolean;
  label: string;
  summary: string;
  mutate: (
    draft: DBData,
    nowIso: string,
    createId: () => string,
  ) => {
    changedKeys: Array<keyof DBData>;
    data: unknown;
    summary: string;
    undoToken: string;
    mutatedCollections: string[];
    afterCommit?: () => Promise<void> | void;
  };
}

type PrepareWriteResult =
  | { ok: true; plan: PreparedWritePlan }
  | { ok: false; outcome: Extract<AgentToolExecutionOutcome, { kind: 'blocked' }> };

interface TieredWriteToolSpec {
  name: string;
  description: string;
  label: string;
  parameters: Record<string, unknown>;
  acceptedArgAliases?: readonly string[];
  defaultRiskTier: Exclude<AgentToolRiskTier, 'read' | 'tier_c'>;
  validateArgs: (args: Record<string, unknown>) => AgentToolValidationResult;
  prepare: (
    normalizedArgs: Record<string, unknown>,
    snapshot: DBData,
    ctx: AgentToolContext,
    nowIso: string,
  ) => PrepareWriteResult;
  prepareAsync?: (
    normalizedArgs: Record<string, unknown>,
    snapshot: DBData,
    ctx: AgentToolContext,
    nowIso: string,
    approved?: boolean,
  ) => Promise<PrepareWriteResult>;
}

const buildObjectSchema = (
  required: string[],
  properties: Record<string, unknown>,
): Record<string, unknown> => ({
  type: 'object',
  required,
  properties,
});

const blockedOutcome = (
  code: Extract<AgentToolExecutionOutcome, { kind: 'blocked' }>['code'],
  message: string,
  recoverable: boolean,
): Extract<AgentToolExecutionOutcome, { kind: 'blocked' }> => ({
  kind: 'blocked',
  code,
  message,
  recoverable,
});

/**
 * Creates all write tools for the Phase B AI Agent across tasks, wellness, habits,
 * focus logs, journals, weekly reviews, courses, semesters, countdowns, project progress,
 * and explicit Tier C hard-blocked safety guards.
 */
export const createWriteTools = (deps: WriteToolsDeps): AgentRegisteredTool[] => {
  const createId = deps.createId ?? (() => randomUUID());
  const nowFallback = deps.now ?? (() => new Date().toISOString());

  const pendingExpectedVersionsByKey = new Map<string, AgentExpectedVersion[]>();
  const pendingExpectedVersionsByRunCall = new Map<string, AgentExpectedVersion[]>();
  const executedIdempotencyKeys = new Set<string>();

  const rememberPendingVersions = (
    key: string,
    runCallKey: string | null,
    versions: AgentExpectedVersion[],
  ): void => {
    if (pendingExpectedVersionsByKey.size >= 1000) {
      const oldestKey = pendingExpectedVersionsByKey.keys().next().value;
      if (oldestKey !== undefined) {
        pendingExpectedVersionsByKey.delete(oldestKey);
      }
    }
    pendingExpectedVersionsByKey.set(key, versions);

    if (runCallKey) {
      if (pendingExpectedVersionsByRunCall.size >= 1000) {
        const oldestCallKey = pendingExpectedVersionsByRunCall.keys().next().value;
        if (oldestCallKey !== undefined) {
          pendingExpectedVersionsByRunCall.delete(oldestCallKey);
        }
      }
      pendingExpectedVersionsByRunCall.set(runCallKey, versions);
    }
  };

  const createTierCGuardTool = (
    name: string,
    description: string,
  ): AgentRegisteredTool => ({
    definition: {
      name,
      description,
      parameters: buildObjectSchema([], {
        reason: { type: 'string' },
      }),
    },
    riskTier: 'tier_c',
    readOnly: false,
    validateArgs: (args) => ({ ok: true, normalized: args }),
    execute: async () =>
      blockedOutcome(
        'tier_c_forbidden',
        '出于数据与隐私安全考虑，助手不允许执行这项高风险操作。',
        false,
      ),
  });

  const buildWriteTool = (spec: TieredWriteToolSpec): AgentRegisteredTool => ({
    definition: {
      name: spec.name,
      description: spec.description,
      parameters: spec.parameters,
    },
    riskTier: spec.defaultRiskTier,
    readOnly: false,
    ...(spec.acceptedArgAliases ? { acceptedArgAliases: spec.acceptedArgAliases } : {}),
    validateArgs: spec.validateArgs,
    execute: async (rawArgs, ctx): Promise<AgentToolExecutionOutcome> => {
      const preClassification = classifyWriteRisk({
        toolName: spec.name,
        args: rawArgs,
        isProactiveSuggestion: ctx.isProactiveSuggestion,
      });
      if (preClassification === 'tier_c') {
        return blockedOutcome(
          'tier_c_forbidden',
          '出于数据与隐私安全考虑，助手不允许执行这项高风险操作。',
          false,
        );
      }

      if (ctx.allowedTools !== undefined && !ctx.allowedTools.has(spec.name)) {
        return blockedOutcome(
          'tool_not_allowed',
          `当前对话状态下暂不允许执行「${formatToolDisplayName(spec.name)}」。`,
          false,
        );
      }

      if (ctx.signal?.aborted) {
        return blockedOutcome('error', '当前运行已取消，未执行写入。', false);
      }

      const validation = spec.validateArgs(rawArgs);
      if (!validation.ok) {
        return blockedOutcome('invalid_args', validation.error, true);
      }
      const normalizedArgs = validation.normalized;

      const nowIso = ctx.nowIso?.trim() ? ctx.nowIso.trim() : nowFallback();
      const toolCallId = ctx.currentToolCallId?.trim() ?? '';
      const idempotencyKey = computeIdempotencyKey(
        ctx.runId,
        toolCallId,
        spec.name,
        normalizedArgs,
      );

      if (
        deps.hasExecutedIdempotencyKey?.(idempotencyKey)
        || executedIdempotencyKeys.has(idempotencyKey)
      ) {
        return blockedOutcome(
          'duplicate_idempotency',
          '这项操作刚刚已经执行过了，已自动防止重复保存。',
          false,
        );
      }

      const approved =
        ctx.bypassHitlWithSnapshot === true
        || (toolCallId.length > 0 && Boolean(ctx.approvedToolCallIds?.has(toolCallId)))
        || Boolean(ctx.approvedIdempotencyKeys?.has(idempotencyKey));

      const snapshot = deps.getSnapshot();

      const runCallKey = toolCallId.length > 0 ? `${ctx.runId}:${toolCallId}` : null;

      const storedExpectedVersions = approved
        ? resolveApprovalExpectedVersions(
          ctx,
          deps,
          rawArgs,
          idempotencyKey,
          toolCallId,
          pendingExpectedVersionsByKey,
          pendingExpectedVersionsByRunCall,
        )
        : undefined;

      if (approved && storedExpectedVersions && storedExpectedVersions.length > 0) {
        const occCheck = await verifyExpectedVersions({
          snapshot,
          expectedVersions: storedExpectedVersions,
        });
        if (!occCheck.ok) {
          return blockedOutcome(
            'version_conflict',
            formatVersionConflictMessage(occCheck.conflicts),
            false,
          );
        }
      }

      const prepared = spec.prepareAsync
        ? await spec.prepareAsync(normalizedArgs, snapshot, ctx, nowIso, approved)
        : spec.prepare(normalizedArgs, snapshot, ctx, nowIso);
      if (!prepared.ok) {
        return prepared.outcome;
      }

      const { plan } = prepared;
      const hitlRisk = classifyWriteRisk({
        toolName: spec.name,
        args: normalizedArgs,
        isProactiveSuggestion: ctx.isProactiveSuggestion,
        targetCount: plan.targetCount,
        overwritesExisting: plan.overwritesExisting,
      });

      if (hitlRisk === 'tier_c') {
        return blockedOutcome(
          'tier_c_forbidden',
          '出于数据与隐私安全考虑，助手不允许执行这项高风险操作。',
          false,
        );
      }

      const resolvedRiskTier: Exclude<AgentToolRiskTier, 'read' | 'tier_c'> =
        spec.defaultRiskTier === 'tier_b' || hitlRisk === 'tier_b'
          ? 'tier_b'
          : 'tier_a';

      const expectedVersions = captureExpectedVersions(snapshot, plan.versionRefs);

      if (approved && storedExpectedVersions !== undefined && plan.versionRefs.length > 0) {
        const storedTargetKeys = new Set(
          storedExpectedVersions
            .filter(
              (item) =>
                typeof item.collection === 'string'
                && typeof item.entityId === 'string'
                && item.entityId.trim().length > 0,
            )
            .map((item) => `${item.collection}:${item.entityId.trim()}`),
        );
        const hasSwappedOrUncoveredTarget = expectedVersions.some((currentVer) => {
          const entityId = currentVer.entityId.trim();
          if (!entityId) {
            return false;
          }
          if (storedTargetKeys.has(`${currentVer.collection}:${entityId}`)) {
            return false;
          }
          if (storedExpectedVersions.length > 0) {
            return true;
          }
          return (
            currentVer.expectedUpdatedAt !== null
            || (currentVer.expectedContentHash !== undefined && currentVer.expectedContentHash !== null)
          );
        });
        if (hasSwappedOrUncoveredTarget) {
          return blockedOutcome(
            'version_conflict',
            '待确认操作的目标记录已变化，与审批前不一致，请取消后重新发起。',
            false,
          );
        }
      }

      if (resolvedRiskTier === 'tier_b' && !approved) {
        rememberPendingVersions(idempotencyKey, runCallKey, expectedVersions);
        return {
          kind: 'needs_approval',
          draft: {
            toolCallId,
            toolName: spec.name,
            riskTier: 'tier_b',
            label: plan.label,
            summary: plan.summary,
            args: normalizedArgs,
            expectedVersions,
            idempotencyKey,
          },
        };
      }

      const expectedVersionsToVerify = approved
        ? (storedExpectedVersions ?? expectedVersions)
        : [];

      let pendingAfterCommit: (() => Promise<void> | void) | undefined;
      const outcome = await deps.mutateDB<AgentToolExecutionOutcome>((draft) => {
        if (resolvedRiskTier === 'tier_b' && expectedVersionsToVerify.length > 0) {
          const draftOcc = verifyExpectedVersionsSync(draft, expectedVersionsToVerify);
          if (!draftOcc.ok) {
            return {
              changedKeys: [],
              result: blockedOutcome(
                'version_conflict',
                formatVersionConflictMessage(draftOcc.conflicts),
                false,
              ),
            };
          }
        }

        const mutation = plan.mutate(draft, nowIso, createId);
        pendingAfterCommit = mutation.afterCommit;
        return {
          changedKeys: mutation.changedKeys,
          result: {
            kind: 'ok',
            data: mutation.data,
            summary: mutation.summary,
            undoToken: mutation.undoToken,
            mutatedCollections: mutation.mutatedCollections,
          },
        };
      });

      if (outcome.kind === 'ok') {
        pendingExpectedVersionsByKey.delete(idempotencyKey);
        if (runCallKey) {
          pendingExpectedVersionsByRunCall.delete(runCallKey);
        }
        if (resolvedRiskTier === 'tier_b' || toolCallId.length > 0) {
          executedIdempotencyKeys.add(idempotencyKey);
        }
        if (pendingAfterCommit) {
          await pendingAfterCommit();
        }
        if (outcome.undoToken) {
          return {
            ...outcome,
            undoToken: attachPostWriteCheckToUndoToken(deps.getSnapshot(), outcome.undoToken),
          };
        }
      }

      return outcome;
    },
  });

  // ── 1. Tasks ──────────────────────────────────────────────────────────────

  const taskCreateTool = buildWriteTool({
    name: 'task.create',
    description:
      '创建单个任务（支持单日/时间段/重复/进度型；从日记模板或长文主动提炼衍生待办时传 requireConfirmation: true 以打包进同一张可勾选确认卡）',
    label: '新建任务',
    defaultRiskTier: 'tier_a',
    parameters: buildObjectSchema(['title'], {
      title: { type: 'string' },
      description: { type: 'string' },
      planDate: { type: 'string' },
      startDate: { type: 'string' },
      endDate: { type: 'string' },
      dateMode: { type: 'string', enum: [...VALID_DATE_MODES] },
      recurringRule: { type: 'object' },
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
      requireConfirmation: {
        type: 'boolean',
        description: '为 true 时不直接落库，进入待确认卡片供用户勾选确认（多条衍生待办可同轮合并进一张卡片）',
      },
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
          return { ok: false, error: 'recurring 模式不能设置 endDate（如需截止日期请写在 recurringRule.untilDate 中）' };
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
      if (args.isDailyPlan !== undefined && typeof args.isDailyPlan !== 'boolean') {
        return { ok: false, error: 'isDailyPlan 必须为布尔值' };
      }
      if (
        args.estimatedTime !== undefined
        && (typeof args.estimatedTime !== 'number' || !Number.isFinite(args.estimatedTime) || args.estimatedTime < 0)
      ) {
        return { ok: false, error: 'estimatedTime 必须为非负数字' };
      }
      const startTime = args.startTime !== undefined ? normalizeClockTime(args.startTime) : undefined;
      if (args.startTime !== undefined && !startTime) {
        return { ok: false, error: 'startTime 必须为有效的 HH:MM' };
      }
      const endTime = args.endTime !== undefined ? normalizeClockTime(args.endTime) : undefined;
      if (args.endTime !== undefined && !endTime) {
        return { ok: false, error: 'endTime 必须为有效的 HH:MM' };
      }
      if (args.description !== undefined && typeof args.description !== 'string') {
        return { ok: false, error: 'description 必须为字符串' };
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

      return {
        ok: true,
        normalized: {
          title: args.title.trim(),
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
        ? `新建任务「${title}」（${dateHint}${timeHint}）`
        : `新建任务「${title}」`;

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
              undoToken: JSON.stringify({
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
    description:
      '修改单个任务字段（支持原地将普通任务升级为进度型任务，或按参数表修改已有进度配置）',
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
                undoToken: JSON.stringify(
                  prevRec
                    ? { kind: 'snapshot-restore', domain: 'taskOccurrences', previousRecord: prevRec }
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

            const updatedTask = applyTaskChangesToRecord(
              current,
              changes,
              nowIso,
              dayStartHour,
              logicalToday,
            );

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

            const changedKeys: Array<keyof DBData> = createdProgressIds.length > 0
              ? ['tasks', 'progressRecords']
              : ['tasks'];
            return {
              changedKeys,
              data: { task: updatedTask },
              summary: `已更新任务「${updatedTask.title}」`,
              undoToken: JSON.stringify({
                kind: 'snapshot-restore',
                domain: 'tasks',
                previousTask,
                ...(createdProgressIds.length > 0 ? { createdProgressIds } : {}),
              }),
              mutatedCollections: createdProgressIds.length > 0 ? ['tasks', 'progressRecords'] : ['tasks'],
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
                undoToken: JSON.stringify(
                  prevRec
                    ? { kind: 'snapshot-restore', domain: 'taskOccurrences', previousRecord: prevRec }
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

      const dayStartHour = normalizeDayStartHour(snapshot.settings?.schedule?.dayStartHour);
      const logicalToday = resolveLogicalTodayDate(ctx.nowIso, nowIso, dayStartHour);
      if (isProjectTask(target) && status !== 'completed') {
        const probeTask = applyManualProjectStatus(target, 'in_progress', logicalToday);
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
              const manuallyUpdated = applyManualProjectStatus(current, nextProjStatus, logicalToday);
              const synced = syncProjectTask(manuallyUpdated, logicalToday, dayStartHour).task;
              const updatedTask: Task = {
                ...synced,
                ...(status !== 'completed' && status !== 'todo' ? { status } : {}),
                updatedAt: writeNowIso,
              };
              draft.tasks = draft.tasks.map((item, i) => (i === idx ? updatedTask : item));
              return {
                changedKeys: ['tasks'],
                data: { task: updatedTask },
                summary: `已将项目任务「${updatedTask.title}」状态更新为「${statusLabel}」`,
                undoToken: JSON.stringify({
                  kind: 'snapshot-restore',
                  domain: 'tasks',
                  previousTask,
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
              undoToken: JSON.stringify({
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
                undoToken: JSON.stringify(
                  prevRec
                    ? { kind: 'snapshot-restore', domain: 'taskOccurrences', previousRecord: prevRec }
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
              undoToken: JSON.stringify({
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
              undoToken: JSON.stringify({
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
    description: '批量更新多个任务字段（支持批量升级为进度型任务）',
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
              undoToken: JSON.stringify({
                kind: 'batch-snapshot-restore',
                domain: 'tasks',
                previousTasks: previousItems,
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

  // ── 2. Sleep / Diet / Water ───────────────────────────────────────────────

  const normalizeSleepQualityInput = (
    rawQuality: number,
  ): { quality: SleepQuality; originalPercentageScore?: number } => {
    if (Number.isInteger(rawQuality) && rawQuality >= 20 && rawQuality <= 100) {
      let quality: SleepQuality;
      if (rawQuality >= 90) {
        quality = 5;
      } else if (rawQuality >= 75) {
        quality = 4;
      } else if (rawQuality >= 60) {
        quality = 3;
      } else if (rawQuality >= 40) {
        quality = 2;
      } else {
        quality = 1;
      }
      return { quality, originalPercentageScore: rawQuality };
    }
    return { quality: clampIntRange(rawQuality, 1, 5) as SleepQuality };
  };

  const sleepUpsertTool = buildWriteTool({
    name: 'sleep.upsert',
    description: '记录或更新睡眠（新建夜间睡眠必须由用户明确告知具体入睡/起床时刻，严禁在用户只说“睡了几个钟”时自行编造时刻；仅记录午睡时可只传非空 naps；quality 为 1-5 星制；更新已有日期睡眠时支持仅改评分、备注、标签或午睡且自动保留未传字段）',
    label: '记录/更新睡眠',
    defaultRiskTier: 'tier_a',
    parameters: buildObjectSchema([], {
      date: { type: 'string' },
      bedtime: { type: 'string' },
      bedTime: { type: 'string' },
      wakeTime: { type: 'string' },
      quality: {
        type: 'number',
        description: '睡眠质量评分（1-5 星制，1 最差、5 最好；若传入 20-100 百分制整数将自动按分段换算为 1-5 星并在备注标注原分）',
      },
      memo: { type: ['string', 'null'] },
      note: { type: ['string', 'null'] },
      tags: { type: 'array', items: { type: 'string' } },
      sleepLatencyMinutes: { type: ['number', 'null'] },
      nightAwakenings: { type: ['number', 'null'] },
      wakeEnergy: { type: ['number', 'null'] },
      naps: { type: 'array' },
    }),
    validateArgs: (args) => {
      const rawBedTime = args.bedTime ?? args.bedtime;
      const hasBedTime = rawBedTime !== undefined;
      const hasWakeTime = args.wakeTime !== undefined;
      const bedTime = hasBedTime ? normalizeClockTime(rawBedTime) : undefined;
      const wakeTime = hasWakeTime ? normalizeClockTime(args.wakeTime) : undefined;
      if (hasBedTime && !bedTime) {
        return { ok: false, error: 'sleep.upsert 缺少有效的 bedtime/bedTime (HH:MM)' };
      }
      if (hasWakeTime && !wakeTime) {
        return { ok: false, error: 'sleep.upsert 缺少有效的 wakeTime (HH:MM)' };
      }
      if (bedTime && wakeTime && bedTime === wakeTime) {
        return { ok: false, error: 'sleep.upsert 的 bedTime 与 wakeTime 不能相同' };
      }
      const hasMetaField =
        args.quality !== undefined
        || args.tags !== undefined
        || args.memo !== undefined
        || args.note !== undefined
        || args.sleepLatencyMinutes !== undefined
        || args.nightAwakenings !== undefined
        || args.wakeEnergy !== undefined
        || args.naps !== undefined;
      if (!bedTime && !wakeTime && !hasMetaField) {
        return { ok: false, error: 'sleep.upsert 缺少有效的 bedtime/wakeTime 或要更新的睡眠字段' };
      }
      if (args.date !== undefined && !isValidIsoDate(args.date)) {
        return { ok: false, error: 'sleep.upsert date 必须为 YYYY-MM-DD' };
      }
      if (args.quality !== undefined && (typeof args.quality !== 'number' || !Number.isFinite(args.quality))) {
        return { ok: false, error: 'sleep.upsert quality 必须为数字' };
      }
      if (
        args.wakeEnergy !== undefined
        && args.wakeEnergy !== null
        && (typeof args.wakeEnergy !== 'number' || !Number.isFinite(args.wakeEnergy))
      ) {
        return { ok: false, error: 'sleep.upsert wakeEnergy 必须为数字或 null' };
      }
      if (
        args.sleepLatencyMinutes !== undefined
        && args.sleepLatencyMinutes !== null
        && (typeof args.sleepLatencyMinutes !== 'number'
          || !Number.isFinite(args.sleepLatencyMinutes)
          || args.sleepLatencyMinutes < 0)
      ) {
        return { ok: false, error: 'sleepLatencyMinutes 必须为非负数字或 null' };
      }
      if (
        args.nightAwakenings !== undefined
        && args.nightAwakenings !== null
        && (typeof args.nightAwakenings !== 'number'
          || !Number.isFinite(args.nightAwakenings)
          || args.nightAwakenings < 0)
      ) {
        return { ok: false, error: 'nightAwakenings 必须为非负数字或 null' };
      }
      if (
        args.tags !== undefined
        && (!Array.isArray(args.tags) || !args.tags.every((tag) => typeof tag === 'string'))
      ) {
        return { ok: false, error: 'tags 必须为字符串数组' };
      }
      const rawMemo = args.memo !== undefined ? args.memo : args.note;
      if (rawMemo !== undefined && rawMemo !== null && typeof rawMemo !== 'string') {
        return { ok: false, error: 'memo/note 必须为字符串或 null' };
      }
      const naps: Array<Omit<SleepNapSession, 'id'>> = [];
      if (args.naps !== undefined) {
        if (!Array.isArray(args.naps)) {
          return { ok: false, error: 'naps 必须为数组' };
        }
        for (const nap of args.naps) {
          if (!isPlainRecord(nap)) {
            return { ok: false, error: 'naps 条目必须为对象' };
          }
          const napStart = normalizeClockTime(nap.startTime);
          const napEnd = normalizeClockTime(nap.endTime);
          if (!napStart || !napEnd) {
            return { ok: false, error: 'naps 条目必须包含有效的 startTime 与 endTime' };
          }
          if (napStart === napEnd) {
            return { ok: false, error: 'naps 条目的 startTime 与 endTime 不能相同' };
          }
          const napDuration = nap.duration !== undefined
            ? Number(nap.duration)
            : computeClockDurationMinutes(napStart, napEnd);
          if (!Number.isFinite(napDuration) || napDuration <= 0) {
            return { ok: false, error: 'naps 时长必须大于 0' };
          }
          naps.push({
            startTime: napStart,
            endTime: napEnd,
            duration: Math.round(napDuration),
            ...(typeof nap.note === 'string' && nap.note.trim() ? { note: nap.note.trim() } : {}),
            source: 'manual',
          });
        }
      }

      const qualityResult = args.quality !== undefined
        ? normalizeSleepQualityInput(args.quality as number)
        : undefined;
      const quality = qualityResult?.quality;
      const percentageScoreNote = qualityResult?.originalPercentageScore !== undefined
        ? `原睡眠评分 ${qualityResult.originalPercentageScore}/100（已换算为 ${qualityResult.quality} 星）`
        : undefined;
      const normalizedMemo: string | null | undefined = (() => {
        if (rawMemo === undefined) {
          return percentageScoreNote;
        }
        if (rawMemo === null || (typeof rawMemo === 'string' && rawMemo.trim() === '')) {
          return percentageScoreNote ?? null;
        }
        const trimmedMemo = (rawMemo as string).trim();
        if (percentageScoreNote && !trimmedMemo.includes(percentageScoreNote)) {
          return `${trimmedMemo}；${percentageScoreNote}`;
        }
        return trimmedMemo;
      })();
      const wakeEnergy = args.wakeEnergy === null
        ? null
        : args.wakeEnergy !== undefined
          ? (clampIntRange(args.wakeEnergy as number, 1, 5) as 1 | 2 | 3 | 4 | 5)
          : undefined;

      return {
        ok: true,
        normalized: {
          ...(typeof args.date === 'string' ? { date: args.date.trim() } : {}),
          ...(bedTime !== undefined ? { bedTime } : {}),
          ...(wakeTime !== undefined ? { wakeTime } : {}),
          ...(quality !== undefined ? { quality } : {}),
          ...(Array.isArray(args.tags)
            ? { tags: args.tags.map((t) => t.trim()).filter(Boolean) }
            : {}),
          ...(normalizedMemo !== undefined ? { memo: normalizedMemo } : {}),
          ...(args.sleepLatencyMinutes !== undefined
            ? { sleepLatencyMinutes: args.sleepLatencyMinutes === null ? null : Math.round(args.sleepLatencyMinutes as number) }
            : {}),
          ...(args.nightAwakenings !== undefined
            ? { nightAwakenings: args.nightAwakenings === null ? null : Math.round(args.nightAwakenings as number) }
            : {}),
          ...(wakeEnergy !== undefined ? { wakeEnergy } : {}),
          ...(args.naps !== undefined ? { naps } : {}),
        },
      };
    },
    prepare: (args, snapshot, ctx, nowIso) => {
      const date = (args.date as string | undefined)
        ?? resolveDefaultDate(ctx, nowIso, snapshot.settings?.schedule?.dayStartHour);
      const existing = (snapshot.sleepRecords ?? []).find(
        (record) => record.date === date && !record.deletedAt,
      );
      const hasProvidedNaps = Array.isArray(args.naps) && args.naps.length > 0;
      const isMetadataOnlyUpdate =
        Boolean(existing) && args.bedTime === undefined && args.wakeTime === undefined;
      const isNapOnlyCreate =
        !existing && args.bedTime === undefined && args.wakeTime === undefined && hasProvidedNaps;

      if (!existing && !isNapOnlyCreate && (!args.bedTime || !args.wakeTime)) {
        return {
          ok: false,
          outcome: blockedOutcome(
            'invalid_args',
            `新建 ${date} 的睡眠记录必须同时提供具体的 bedtime 与 wakeTime (HH:MM)，或提供非空的午睡记录 naps。`,
            true,
          ),
        };
      }

      const userText = (ctx.userInput ?? '').trim();
      const isApprovedResume = Boolean(ctx.approvedToolCallIds?.has(ctx.currentToolCallId ?? ''));
      const mentionsNapWithArgs =
        hasProvidedNaps && /(?:午睡|午休|小睡|打盹|眯一会|眯了)/u.test(userText);
      if (!isMetadataOnlyUpdate && !isNapOnlyCreate && !mentionsNapWithArgs) {
        const mentionsFuzzySleepDuration =
          /(?:睡了|睡觉|昨晚睡|睡).{0,10}(?:[一二三四五六七八九十两半\d]+(?:\.\d+)?)\s*(?:个?多?小?时|个?多?钟头?)/u.test(userText);
        const hasExplicitSleepClock =
          /(?:[01]?\d|2[0-3])[:：][0-5]\d/u.test(userText)
          || /(?:[零一二三四五六七八九十两\d]+)\s*点(?:\s*(?:半|\d{1,2}\s*分?))?/u.test(userText);
        if (!isApprovedResume && userText && mentionsFuzzySleepDuration && !hasExplicitSleepClock) {
          return {
            ok: false,
            outcome: blockedOutcome(
              'invalid_args',
              '用户只说了大致睡眠时长，未提供具体的入睡或起床时间点。严禁自行推算或编造时刻，请先温柔追问具体大概几点睡、几点起后再记录。',
              false,
            ),
          };
        }
        const mentionsPartialSleepState =
          hasExplicitSleepClock
          || /(?:晚睡|睡着|入睡|躺下|起得[很太]?晚|醒得|失眠|熬夜)/u.test(userText);
        const clockPattern = '(?:(?:[01]?\\d|2[0-3])[:：][0-5]\\d|(?:[零一二三四五六七八九十两\\d]+)\\s*点(?:\\s*(?:半|一刻|三刻|\\d{1,2}\\s*分?))?)';
        const hasExplicitWakeClock =
          new RegExp(`(?:睡到|睡至|[-~～])\\s*${clockPattern}(?!.{0,6}(?:睡着|入睡|才睡|躺下))`, 'u').test(userText)
          || new RegExp(`${clockPattern}\\s*(?:到|至|—|–|-|~|～)\\s*(?:今早|早上|清晨|上午|次日|第二天|凌晨)?\\s*${clockPattern}(?!.{0,6}(?:睡着|入睡|才睡|躺下))`, 'u').test(userText)
          || new RegExp(`${clockPattern}.{0,6}(?:醒|起|起床)`, 'u').test(userText)
          || new RegExp(`(?:醒|起|起床).{0,6}${clockPattern}`, 'u').test(userText)
          || new RegExp(`(?:今早|早上|清晨|上午)\\s*${clockPattern}(?!.{0,6}(?:睡着|入睡|才睡|躺下))`, 'u').test(userText);
        if (!isApprovedResume && userText && mentionsPartialSleepState && !hasExplicitWakeClock) {
          return {
            ok: false,
            outcome: blockedOutcome(
              'invalid_args',
              '用户未提供具体的起床时间点（可能只是在吐槽晚睡）。严禁套用个人画像中的目标起床时间或自行编造时刻，请先自然回应或温柔确认具体入睡与起床时间后再记录。',
              false,
            ),
          };
        }
      }

      const bedTime = isNapOnlyCreate ? '' : ((args.bedTime as string | undefined) ?? existing!.bedTime);
      const wakeTime = isNapOnlyCreate ? '' : ((args.wakeTime as string | undefined) ?? existing!.wakeTime);
      if ((bedTime && !wakeTime) || (!bedTime && wakeTime)) {
        return {
          ok: false,
          outcome: blockedOutcome('invalid_args', 'sleep.upsert 必须同时提供有效的 bedtime 与 wakeTime (HH:MM)', true),
        };
      }
      const hasMainSleepWindow = Boolean(bedTime && wakeTime);
      if (hasMainSleepWindow && bedTime === wakeTime) {
        return {
          ok: false,
          outcome: blockedOutcome('invalid_args', 'sleep.upsert 的 bedTime 与 wakeTime 不能相同', true),
        };
      }
      const duration = hasMainSleepWindow ? computeClockDurationMinutes(bedTime, wakeTime) : 0;
      const napTotalMinutes = Array.isArray(args.naps)
        ? (args.naps as Array<Omit<SleepNapSession, 'id'>>).reduce((sum, nap) => sum + nap.duration, 0)
        : (existing?.naps ?? []).reduce((sum, nap) => sum + nap.duration, 0);
      const percentageScoreMatch = typeof args.memo === 'string'
        ? args.memo.match(/原睡眠评分 (\d+)\/100（已换算为 ([1-5]) 星）/u)
        : null;
      const percentageSummarySuffix = percentageScoreMatch
        ? `，原评分 ${percentageScoreMatch[1]}/100 已换算为 ${percentageScoreMatch[2]} 星`
        : '';

      return {
        ok: true,
        plan: {
          versionRefs: [
            existing
              ? { collection: 'sleepRecords', entityId: existing.id, date }
              : { collection: 'sleepRecords', entityId: date, date },
          ],
          targetCount: 1,
          overwritesExisting: Boolean(existing),
          label: existing ? '覆盖睡眠记录' : (isNapOnlyCreate ? '记录午睡' : '记录睡眠'),
          summary: hasMainSleepWindow
            ? (existing
                ? `覆盖 ${date} 已有睡眠记录（${bedTime} - ${wakeTime}，${duration} 分钟${percentageSummarySuffix}）`
                : `记录 ${date} 睡眠（${bedTime} - ${wakeTime}，${duration} 分钟${percentageSummarySuffix}）`)
            : (existing
                ? `更新 ${date} 午睡记录（共 ${napTotalMinutes} 分钟${percentageSummarySuffix}）`
                : `记录 ${date} 午睡（共 ${napTotalMinutes} 分钟${percentageSummarySuffix}）`),
          mutate: (draft, writeNowIso, makeId) => {
            const list = draft.sleepRecords ?? [];
            const idx = list.findIndex((r) => r.date === date && !r.deletedAt);
            const prev = idx >= 0 ? list[idx] : undefined;
            const naps = Array.isArray(args.naps)
              ? (args.naps as Array<Omit<SleepNapSession, 'id'>>).map((nap) => ({
                  ...nap,
                  id: makeId(),
                }))
              : prev?.naps ?? [];
            const resolvedMemo = (() => {
              if (args.memo !== undefined) {
                if (typeof args.memo === 'string' && args.memo) {
                  if (
                    prev?.memo
                    && /^原睡眠评分 \d+\/100（已换算为 [1-5] 星）$/u.test(args.memo)
                    && !prev.memo.includes(args.memo)
                  ) {
                    return `${prev.memo}；${args.memo}`;
                  }
                  return args.memo;
                }
                return undefined;
              }
              return prev?.memo || undefined;
            })();

            const record: SleepRecord = {
              id: prev?.id ?? makeId(),
              date,
              bedTime,
              wakeTime,
              duration,
              quality: (args.quality as SleepQuality | undefined) ?? prev?.quality ?? 3,
              tags: (args.tags as string[] | undefined) ?? prev?.tags ?? [],
              ...(resolvedMemo ? { memo: resolvedMemo } : {}),
              ...(args.sleepLatencyMinutes !== undefined
                ? (typeof args.sleepLatencyMinutes === 'number' ? { sleepLatencyMinutes: args.sleepLatencyMinutes } : {})
                : prev?.sleepLatencyMinutes !== undefined
                  ? { sleepLatencyMinutes: prev.sleepLatencyMinutes }
                  : {}),
              ...(args.nightAwakenings !== undefined
                ? (typeof args.nightAwakenings === 'number' ? { nightAwakenings: args.nightAwakenings } : {})
                : prev?.nightAwakenings !== undefined
                  ? { nightAwakenings: prev.nightAwakenings }
                  : {}),
              ...(args.wakeEnergy !== undefined
                ? (typeof args.wakeEnergy === 'number' ? { wakeEnergy: args.wakeEnergy as 1 | 2 | 3 | 4 | 5 } : {})
                : prev?.wakeEnergy !== undefined
                  ? { wakeEnergy: prev.wakeEnergy }
                  : {}),
              naps,
              source: prev?.source ?? 'manual',
              sourceUpdatedAt: writeNowIso,
              createdAt: prev?.createdAt ?? writeNowIso,
              updatedAt: writeNowIso,
              deletedAt: null,
            };

            draft.sleepRecords = idx >= 0
              ? list.map((item, i) => (i === idx ? record : item))
              : [...list, record];

            const effectiveNapMinutes = naps.reduce((sum, nap) => sum + nap.duration, 0);

            return {
              changedKeys: ['sleepRecords'],
              data: { record, overwritten: Boolean(prev) },
              summary: hasMainSleepWindow
                ? (prev
                    ? `已更新 ${date} 的睡眠记录（${duration} 分钟${percentageSummarySuffix}）`
                    : `已记录 ${date} 的睡眠（${duration} 分钟${percentageSummarySuffix}）`)
                : (prev
                    ? `已更新 ${date} 的午睡记录（共 ${effectiveNapMinutes} 分钟${percentageSummarySuffix}）`
                    : `已记录 ${date} 的午睡（共 ${effectiveNapMinutes} 分钟${percentageSummarySuffix}）`),
              undoToken: JSON.stringify(
                prev
                  ? { kind: 'snapshot-restore', domain: 'sleepRecords', previousRecord: prev }
                  : { kind: 'create-rollback', domain: 'sleepRecords', entityId: record.id },
              ),
              mutatedCollections: ['sleepRecords'],
            };
          },
        },
      };
    },
  });

  const sleepSoftDeleteTool = buildWriteTool({
    name: 'sleep.softDelete',
    description: '软删除睡眠记录',
    label: '删除睡眠记录',
    defaultRiskTier: 'tier_b',
    parameters: buildObjectSchema([], {
      recordId: { type: 'string' },
      date: { type: 'string' },
    }),
    validateArgs: (args) => {
      const hasId = isNonEmptyString(args.recordId);
      const hasDate = args.date !== undefined;
      if (!hasId && !hasDate) {
        return { ok: false, error: 'sleep.softDelete 必须提供 recordId 或 date' };
      }
      if (hasDate && !isValidIsoDate(args.date)) {
        return { ok: false, error: 'sleep.softDelete date 必须为 YYYY-MM-DD' };
      }
      return {
        ok: true,
        normalized: {
          ...(hasId ? { recordId: (args.recordId as string).trim() } : {}),
          ...(hasDate ? { date: (args.date as string).trim() } : {}),
        },
      };
    },
    prepare: (args, snapshot) => {
      const records = snapshot.sleepRecords ?? [];
      const target = args.recordId
        ? records.find((r) => r.id === args.recordId && !r.deletedAt)
        : records.find((r) => r.date === args.date && !r.deletedAt);
      if (!target) {
        return {
          ok: false,
          outcome: blockedOutcome('not_found', '未找到可删除的睡眠记录', true),
        };
      }

      return {
        ok: true,
        plan: {
          versionRefs: [{ collection: 'sleepRecords', entityId: target.id }],
          targetCount: 1,
          label: '删除睡眠记录',
          summary: `删除 ${target.date} 的睡眠记录`,
          mutate: (draft, nowIso) => {
            const deleted: SleepRecord = {
              ...target,
              updatedAt: nowIso,
              deletedAt: nowIso,
            };
            draft.sleepRecords = (draft.sleepRecords ?? []).map((item) =>
              item.id === target.id ? deleted : item,
            );
            return {
              changedKeys: ['sleepRecords'],
              data: { record: deleted },
              summary: `已删除 ${target.date} 的睡眠记录`,
              undoToken: JSON.stringify({
                kind: 'restore-soft-delete',
                domain: 'sleepRecords',
                previousRecord: target,
              }),
              mutatedCollections: ['sleepRecords'],
            };
          },
        },
      };
    },
  });

  const dietCreateTool = buildWriteTool({
    name: 'diet.create',
    description: '记录饮食',
    label: '记录饮食',
    defaultRiskTier: 'tier_a',
    parameters: buildObjectSchema(['name'], {
      name: { type: 'string' },
      date: { type: 'string' },
      time: { type: 'string' },
      type: { type: 'string', enum: [...VALID_MEAL_TYPES] },
      mealType: { type: 'string', enum: [...VALID_MEAL_TYPES] },
      tags: { type: 'array', items: { type: 'string' } },
      feeling: { type: 'string', enum: [...VALID_DIET_FEELINGS] },
      cost: { type: 'number' },
      calories: { type: 'number', description: '热量（千卡/kcal，可选非负整数）' },
      healthScore: { type: 'number' },
      icons: { type: 'array', items: { type: 'string' } },
    }),
    validateArgs: (args) => {
      if (!isNonEmptyString(args.name)) {
        return { ok: false, error: 'diet.create 缺少有效 name' };
      }
      if (args.date !== undefined && !isValidIsoDate(args.date)) {
        return { ok: false, error: 'diet.create date 必须为 YYYY-MM-DD' };
      }
      const time = args.time !== undefined ? normalizeClockTime(args.time) : undefined;
      if (args.time !== undefined && !time) {
        return { ok: false, error: 'diet.create time 必须为有效 HH:MM' };
      }
      const rawType = args.type ?? args.mealType ?? 'snack';
      if (typeof rawType !== 'string' || !(VALID_MEAL_TYPES as readonly string[]).includes(rawType)) {
        return { ok: false, error: 'diet.create type/mealType 必须为 breakfast|lunch|dinner|snack' };
      }
      if (
        args.feeling !== undefined
        && (typeof args.feeling !== 'string' || !(VALID_DIET_FEELINGS as readonly string[]).includes(args.feeling))
      ) {
        return { ok: false, error: 'diet.create feeling 值无效' };
      }
      if (
        args.cost !== undefined
        && (typeof args.cost !== 'number' || !Number.isFinite(args.cost) || args.cost < 0)
      ) {
        return { ok: false, error: 'diet.create cost 必须为非负数字' };
      }
      if (
        args.calories !== undefined
        && (typeof args.calories !== 'number' || !Number.isFinite(args.calories) || args.calories < 0)
      ) {
        return { ok: false, error: 'diet.create calories 必须为非负整数' };
      }
      if (
        args.healthScore !== undefined
        && (typeof args.healthScore !== 'number' || !Number.isFinite(args.healthScore))
      ) {
        return { ok: false, error: 'diet.create healthScore 必须为数字' };
      }
      let normalizedTags: FoodSource[] = [];
      if (args.tags !== undefined) {
        const tagRes = normalizeFoodSourceTags(args.tags, 'diet.create');
        if (!tagRes.ok) {
          return { ok: false, error: tagRes.error };
        }
        normalizedTags = tagRes.tags;
      }
      if (
        args.icons !== undefined
        && (!Array.isArray(args.icons) || !args.icons.every((i) => typeof i === 'string'))
      ) {
        return { ok: false, error: 'diet.create icons 必须为字符串数组' };
      }

      return {
        ok: true,
        normalized: {
          name: args.name.trim(),
          ...(typeof args.date === 'string' ? { date: args.date.trim() } : {}),
          ...(time ? { time } : {}),
          type: rawType,
          tags: normalizedTags,
          ...(args.feeling ? { feeling: args.feeling } : {}),
          ...(args.cost !== undefined ? { cost: args.cost } : {}),
          ...(args.calories !== undefined ? { calories: Math.round(args.calories as number) } : {}),
          ...(args.healthScore !== undefined
            ? { healthScore: clampIntRange(args.healthScore, 1, 5) }
            : {}),
          ...(Array.isArray(args.icons) && args.icons.length > 0 ? { icons: args.icons } : {}),
        },
      };
    },
    prepare: (args, snapshot, ctx, nowIso) => {
      const date = (args.date as string | undefined)
        ?? resolveDefaultDate(ctx, nowIso, snapshot.settings?.schedule?.dayStartHour);
      const mealType = args.type as MealType;
      const normalizeDietName = (raw: string): string => raw.trim().replace(/\s+/g, '').toLowerCase();
      const targetName = normalizeDietName(args.name as string);
      const isConfirmedRepeat = /(?:确实|真的|再记|重复记录|再来一|继续记|仍然记)/u.test(ctx.userInput ?? '');
      const duplicateMeal = !isConfirmedRepeat
        ? (snapshot.dietRecords ?? []).find(
            (rec) =>
              !rec.deletedAt
              && rec.date === date
              && rec.type === mealType
              && normalizeDietName(rec.name) === targetName,
          )
        : undefined;
      if (duplicateMeal) {
        const costNote = typeof duplicateMeal.cost === 'number' ? `（${duplicateMeal.cost} 元）` : '';
        return {
          ok: false,
          outcome: blockedOutcome(
            'invalid_args',
            `检测到 ${date} 同餐次已存在完全相同的饮食记录「${duplicateMeal.name}」${costNote}，请先向用户查重提醒并核实是否为重复记账，切勿直接重复写入。`,
            false,
          ),
        };
      }
      const defaultTimeMap: Record<MealType, string> = {
        breakfast: '08:00',
        lunch: '12:00',
        dinner: '18:00',
        snack: normalizeClockTime(formatLocalClockTime(nowIso)) ?? '15:00',
      };
      const time = (args.time as string | undefined) ?? defaultTimeMap[mealType];

      return {
        ok: true,
        plan: {
          versionRefs: [],
          targetCount: 1,
          label: '记录饮食',
          summary: `记录饮食「${args.name as string}」`,
          mutate: (draft, writeNowIso, makeId) => {
            const icons = args.icons as string[] | undefined;
            const record: DietRecord = {
              id: makeId(),
              date,
              time,
              type: mealType,
              name: args.name as string,
              ...(icons && icons.length > 0 ? { icons, icon: icons[0] } : {}),
              tags: args.tags as FoodSource[],
              ...(args.feeling !== undefined ? { feeling: args.feeling as DietFeeling } : {}),
              ...(args.cost !== undefined ? { cost: args.cost as number } : {}),
              ...(args.calories !== undefined ? { calories: args.calories as number } : {}),
              ...(args.healthScore !== undefined
                ? { healthScore: args.healthScore as 1 | 2 | 3 | 4 | 5 }
                : {}),
              createdAt: writeNowIso,
              updatedAt: writeNowIso,
              deletedAt: null,
            };
            draft.dietRecords = [...(draft.dietRecords ?? []), record];
            return {
              changedKeys: ['dietRecords'],
              data: { record },
              summary: `已记录饮食「${record.name}」`,
              undoToken: JSON.stringify({
                kind: 'create-rollback',
                domain: 'dietRecords',
                entityId: record.id,
              }),
              mutatedCollections: ['dietRecords'],
            };
          },
        },
      };
    },
  });

  const dietUpdateTool = buildWriteTool({
    name: 'diet.update',
    description: '修改已有饮食记录的餐名、日期、时间、餐次、标签、餐后感受、花费、热量、健康评分或图标（可选字段传 null 可清空）',
    label: '修改饮食记录',
    defaultRiskTier: 'tier_a',
    parameters: buildObjectSchema(['recordId'], {
      recordId: { type: 'string' },
      name: { type: 'string' },
      date: { type: 'string' },
      time: { type: 'string' },
      type: { type: 'string', enum: [...VALID_MEAL_TYPES] },
      mealType: { type: 'string', enum: [...VALID_MEAL_TYPES] },
      tags: { type: 'array', items: { type: 'string', enum: [...VALID_FOOD_SOURCES] } },
      feeling: { type: ['string', 'null'] },
      cost: { type: ['number', 'null'] },
      calories: { type: ['number', 'null'], description: '热量（千卡/kcal，可选非负整数，传 null 可清空）' },
      healthScore: { type: ['number', 'null'] },
      icons: { type: ['array', 'null'] },
    }),
    validateArgs: (args) => {
      if (!isNonEmptyString(args.recordId)) {
        return { ok: false, error: 'diet.update 缺少有效 recordId' };
      }
      const rawType = args.type !== undefined ? args.type : args.mealType;
      const hasAnyPatch =
        args.name !== undefined
        || args.date !== undefined
        || args.time !== undefined
        || rawType !== undefined
        || args.tags !== undefined
        || args.feeling !== undefined
        || args.cost !== undefined
        || args.calories !== undefined
        || args.healthScore !== undefined
        || args.icons !== undefined;
      if (!hasAnyPatch) {
        return { ok: false, error: 'diet.update 至少需要提供一个要修改的字段' };
      }
      if (args.name !== undefined && !isNonEmptyString(args.name)) {
        return { ok: false, error: 'diet.update name 必须为非空字符串' };
      }
      if (args.date !== undefined && !isValidIsoDate(args.date)) {
        return { ok: false, error: 'diet.update date 必须为 YYYY-MM-DD' };
      }
      const time = args.time !== undefined ? normalizeClockTime(args.time) : undefined;
      if (args.time !== undefined && !time) {
        return { ok: false, error: 'diet.update time 必须为有效 HH:MM' };
      }
      if (
        rawType !== undefined
        && (typeof rawType !== 'string' || !(VALID_MEAL_TYPES as readonly string[]).includes(rawType))
      ) {
        return { ok: false, error: 'diet.update type/mealType 必须为 breakfast|lunch|dinner|snack' };
      }
      let normalizedTags: FoodSource[] | undefined;
      if (args.tags !== undefined) {
        const tagRes = normalizeFoodSourceTags(args.tags, 'diet.update');
        if (!tagRes.ok) {
          return { ok: false, error: tagRes.error };
        }
        normalizedTags = tagRes.tags;
      }
      if (
        args.feeling !== undefined
        && args.feeling !== null
        && (typeof args.feeling !== 'string' || !(VALID_DIET_FEELINGS as readonly string[]).includes(args.feeling))
      ) {
        return { ok: false, error: 'diet.update feeling 值无效' };
      }
      if (
        args.cost !== undefined
        && args.cost !== null
        && (typeof args.cost !== 'number' || !Number.isFinite(args.cost) || args.cost < 0)
      ) {
        return { ok: false, error: 'diet.update cost 必须为非负数字或 null' };
      }
      if (
        args.calories !== undefined
        && args.calories !== null
        && (typeof args.calories !== 'number' || !Number.isFinite(args.calories) || args.calories < 0)
      ) {
        return { ok: false, error: 'diet.update calories 必须为非负整数或 null' };
      }
      if (
        args.healthScore !== undefined
        && args.healthScore !== null
        && (typeof args.healthScore !== 'number' || !Number.isFinite(args.healthScore))
      ) {
        return { ok: false, error: 'diet.update healthScore 必须为数字或 null' };
      }
      if (
        args.icons !== undefined
        && args.icons !== null
        && (!Array.isArray(args.icons) || !args.icons.every((i) => typeof i === 'string'))
      ) {
        return { ok: false, error: 'diet.update icons 必须为字符串数组或 null' };
      }
      return {
        ok: true,
        normalized: {
          recordId: args.recordId.trim(),
          ...(typeof args.name === 'string' ? { name: args.name.trim() } : {}),
          ...(typeof args.date === 'string' ? { date: args.date.trim() } : {}),
          ...(time ? { time } : {}),
          ...(rawType !== undefined ? { type: rawType } : {}),
          ...(normalizedTags !== undefined ? { tags: normalizedTags } : {}),
          ...(args.feeling !== undefined ? { feeling: args.feeling } : {}),
          ...(args.cost !== undefined ? { cost: args.cost } : {}),
          ...(args.calories !== undefined
            ? { calories: args.calories === null ? null : Math.round(args.calories as number) }
            : {}),
          ...(args.healthScore !== undefined
            ? { healthScore: args.healthScore === null ? null : clampIntRange(args.healthScore as number, 1, 5) }
            : {}),
          ...(args.icons !== undefined ? { icons: args.icons } : {}),
        },
      };
    },
    prepare: (args, snapshot) => {
      const recordId = args.recordId as string;
      if (typeof args.name === 'string' && containsSensitiveCredential(args.name).matched) {
        return {
          ok: false,
          outcome: blockedOutcome('permission_denied', '检测到疑似敏感凭证，禁止写入饮食记录。', false),
        };
      }
      const target = (snapshot.dietRecords ?? []).find((r) => r.id === recordId && !r.deletedAt);
      if (!target) {
        return {
          ok: false,
          outcome: blockedOutcome('not_found', `未找到可修改的饮食记录：${recordId}`, true),
        };
      }
      return {
        ok: true,
        plan: {
          versionRefs: [{ collection: 'dietRecords', entityId: target.id }],
          targetCount: 1,
          label: '修改饮食记录',
          summary: `修改饮食记录「${(args.name as string | undefined) ?? target.name}」`,
          mutate: (draft, writeNowIso) => {
            const list = draft.dietRecords ?? [];
            const idx = list.findIndex((r) => r.id === target.id && !r.deletedAt);
            if (idx < 0) {
              return {
                changedKeys: [],
                data: { missing: true, recordId: target.id },
                summary: `饮食记录已不存在：${target.id}`,
                undoToken: '',
                mutatedCollections: [],
              };
            }
            const prev = list[idx];
            const nextIcons = args.icons === null
              ? undefined
              : Array.isArray(args.icons)
                ? (args.icons as string[])
                : prev.icons;
            const updated: DietRecord = {
              ...prev,
              name: (args.name as string | undefined) ?? prev.name,
              date: (args.date as string | undefined) ?? prev.date,
              time: (args.time as string | undefined) ?? prev.time,
              type: (args.type as MealType | undefined) ?? prev.type,
              tags: (args.tags as FoodSource[] | undefined) ?? prev.tags,
              updatedAt: writeNowIso,
            };
            if (args.feeling === null) {
              delete updated.feeling;
            } else if (typeof args.feeling === 'string') {
              updated.feeling = args.feeling as DietFeeling;
            }
            if (args.cost === null) {
              delete updated.cost;
            } else if (typeof args.cost === 'number') {
              updated.cost = args.cost;
            }
            if (args.calories === null) {
              delete updated.calories;
            } else if (typeof args.calories === 'number') {
              updated.calories = args.calories;
            }
            if (args.healthScore === null) {
              delete updated.healthScore;
            } else if (typeof args.healthScore === 'number') {
              updated.healthScore = args.healthScore as 1 | 2 | 3 | 4 | 5;
            }
            if (args.icons === null) {
              delete updated.icons;
              delete updated.icon;
            } else if (Array.isArray(nextIcons)) {
              updated.icons = nextIcons;
              if (nextIcons.length > 0) {
                updated.icon = nextIcons[0];
              } else {
                delete updated.icon;
              }
            }

            draft.dietRecords = list.map((item, i) => (i === idx ? updated : item));
            return {
              changedKeys: ['dietRecords'],
              data: { record: updated },
              summary: `已更新饮食记录「${updated.name}」`,
              undoToken: JSON.stringify({
                kind: 'snapshot-restore',
                domain: 'dietRecords',
                previousRecord: prev,
              }),
              mutatedCollections: ['dietRecords'],
            };
          },
        },
      };
    },
  });

  const dietSoftDeleteTool = buildWriteTool({
    name: 'diet.softDelete',
    description: '软删除饮食记录',
    label: '删除饮食记录',
    defaultRiskTier: 'tier_b',
    parameters: buildObjectSchema(['recordId'], {
      recordId: { type: 'string' },
    }),
    validateArgs: (args) => {
      if (!isNonEmptyString(args.recordId)) {
        return { ok: false, error: 'diet.softDelete 缺少有效 recordId' };
      }
      return { ok: true, normalized: { recordId: args.recordId.trim() } };
    },
    prepare: (args, snapshot) => {
      const recordId = args.recordId as string;
      const target = (snapshot.dietRecords ?? []).find((r) => r.id === recordId && !r.deletedAt);
      if (!target) {
        return {
          ok: false,
          outcome: blockedOutcome('not_found', `未找到饮食记录：${recordId}`, true),
        };
      }

      return {
        ok: true,
        plan: {
          versionRefs: [{ collection: 'dietRecords', entityId: target.id }],
          targetCount: 1,
          label: '删除饮食记录',
          summary: `删除饮食记录「${target.name}」`,
          mutate: (draft, nowIso) => {
            const deleted: DietRecord = {
              ...target,
              updatedAt: nowIso,
              deletedAt: nowIso,
            };
            draft.dietRecords = (draft.dietRecords ?? []).map((item) =>
              item.id === target.id ? deleted : item,
            );
            return {
              changedKeys: ['dietRecords'],
              data: { record: deleted },
              summary: `已删除饮食记录「${target.name}」`,
              undoToken: JSON.stringify({
                kind: 'restore-soft-delete',
                domain: 'dietRecords',
                previousRecord: target,
              }),
              mutatedCollections: ['dietRecords'],
            };
          },
        },
      };
    },
  });

  const waterSetAmountTool = buildWriteTool({
    name: 'water.setAmount',
    description: '新增饮水记录条目并更新当日饮水总量（用户只说“一杯水/一大杯水”未给毫升数时严禁估算，先追问具体毫升数）',
    label: '记录饮水',
    defaultRiskTier: 'tier_a',
    parameters: buildObjectSchema(['amount'], {
      date: { type: 'string' },
      amount: { type: 'number' },
      time: { type: 'string' },
      goal: { type: 'number' },
      intakeId: { type: 'string' },
    }),
    validateArgs: (args) => {
      if (typeof args.amount !== 'number' || !Number.isFinite(args.amount) || args.amount <= 0) {
        return { ok: false, error: 'water.setAmount amount 必须为正数' };
      }
      if (args.date !== undefined && !isValidIsoDate(args.date)) {
        return { ok: false, error: 'water.setAmount date 必须为 YYYY-MM-DD' };
      }
      const time = args.time !== undefined ? normalizeClockTime(args.time) : undefined;
      if (args.time !== undefined && !time) {
        return { ok: false, error: 'water.setAmount time 必须为有效 HH:MM' };
      }
      if (
        args.goal !== undefined
        && (typeof args.goal !== 'number' || !Number.isFinite(args.goal) || args.goal <= 0)
      ) {
        return { ok: false, error: 'water.setAmount goal 必须为正数' };
      }
      if (args.intakeId !== undefined && !isNonEmptyString(args.intakeId)) {
        return { ok: false, error: 'water.setAmount intakeId 不能为空字符串' };
      }

      return {
        ok: true,
        normalized: {
          amount: args.amount,
          ...(typeof args.date === 'string' ? { date: args.date.trim() } : {}),
          ...(time ? { time } : {}),
          ...(args.goal !== undefined ? { goal: args.goal } : {}),
          ...(isNonEmptyString(args.intakeId) ? { intakeId: args.intakeId.trim() } : {}),
        },
      };
    },
    prepare: (args, snapshot, ctx, nowIso) => {
      const userText = (ctx.userInput ?? '').trim();
      const mentionsFuzzyContainer =
        /(?:喝|灌)了?.{0,8}(?:一|两|二|三|四|五|几|\d+)\s*(?:大|小|满|温|热|冰)?(?:杯|瓶|口|壶)/u.test(userText);
      const hasExplicitWaterVolume =
        /(?:\d+(?:\.\d+)?|半)\s*(?:ml|毫升|cc|l|升)/iu.test(userText)
        || /(?:杯|瓶).{0,4}\d{2,4}/u.test(userText);
      if (userText && mentionsFuzzyContainer && !hasExplicitWaterVolume) {
        return {
          ok: false,
          outcome: blockedOutcome(
            'invalid_args',
            '用户只描述了大致杯数或一口，未提供具体饮水毫升数。严禁自行按 250ml/300ml/750ml 估算写入，请先温柔追问大概多少毫升后再记录饮水。',
            false,
          ),
        };
      }
      const date = (args.date as string | undefined)
        ?? resolveDefaultDate(ctx, nowIso, snapshot.settings?.schedule?.dayStartHour);
      const amount = args.amount as number;
      const defaultGoal = snapshot.settings?.diet?.dailyWaterGoal ?? 2000;

      return {
        ok: true,
        plan: {
          versionRefs: [],
          targetCount: 1,
          label: '记录饮水',
          summary: `记录 ${date} 饮水 ${amount}ml`,
          mutate: (draft, writeNowIso, makeId) => {
            let currentRecords = draft.waterRecords ?? [];
            const prevDayBeforeGoal = currentRecords.find((r) => r.date === date);
            const previousGoal = typeof args.goal === 'number'
              ? (prevDayBeforeGoal?.goal ?? defaultGoal)
              : undefined;
            if (typeof args.goal === 'number') {
              currentRecords = setWaterGoalOnRecords(
                currentRecords,
                { date, goal: args.goal },
                { defaultGoal, nowIso: writeNowIso },
              ).records;
            }
            const intakeId = (args.intakeId as string | undefined) ?? `water:${date}:intake:${makeId()}`;
            const time = (args.time as string | undefined)
              ?? normalizeClockTime(formatLocalClockTime(writeNowIso))
              ?? '12:00';
            const added = addWaterIntakeToRecords(
              currentRecords,
              { date, amount, time, intakeId },
              { defaultGoal, nowIso: writeNowIso },
            );
            draft.waterRecords = added.records;

            return {
              changedKeys: ['waterRecords'],
              data: { record: added.record, intake: added.intake },
              summary: `已记录 ${date} 饮水 ${amount}ml（当日累计 ${added.record.amount}ml）`,
              undoToken: JSON.stringify({
                kind: 'create-rollback',
                domain: 'waterRecords',
                date,
                intakeId: added.intake.intakeId,
                ...(previousGoal !== undefined ? { previousGoal } : {}),
              }),
              mutatedCollections: ['waterRecords'],
            };
          },
        },
      };
    },
  });

  const waterSoftDeleteIntakeTool = buildWriteTool({
    name: 'water.softDeleteIntake',
    description: '软删除指定饮水记录条目',
    label: '删除饮水记录',
    defaultRiskTier: 'tier_b',
    parameters: buildObjectSchema([], {
      date: { type: 'string' },
      intakeId: { type: 'string' },
    }),
    validateArgs: (args) => {
      const hasIntakeId = isNonEmptyString(args.intakeId);
      const hasDate = args.date !== undefined;
      if (!hasIntakeId && !hasDate) {
        return { ok: false, error: 'water.softDeleteIntake 必须提供 intakeId 或 date' };
      }
      if (hasDate && !isValidIsoDate(args.date)) {
        return { ok: false, error: 'water.softDeleteIntake date 必须为 YYYY-MM-DD' };
      }
      return {
        ok: true,
        normalized: {
          ...(hasIntakeId ? { intakeId: (args.intakeId as string).trim() } : {}),
          ...(hasDate ? { date: (args.date as string).trim() } : {}),
        },
      };
    },
    prepare: (args, snapshot, ctx, nowIso) => {
      const waterRecords = snapshot.waterRecords ?? [];
      const intakeId = args.intakeId as string | undefined;
      let targetDate = args.date as string | undefined;
      let targetIntake: { intakeId: string; amount: number } | undefined;

      if (intakeId) {
        const days = targetDate
          ? waterRecords.filter((r) => r.date === targetDate && !r.deletedAt)
          : waterRecords.filter((r) => !r.deletedAt);
        for (const day of days) {
          const match = (day.intakes ?? []).find((i) => i.intakeId === intakeId && !i.deletedAt);
          if (match) {
            targetDate = day.date;
            targetIntake = match;
            break;
          }
        }
        if (!targetIntake) {
          const dayById = days.find((day) => day.id === intakeId);
          if (dayById) {
            const active = (dayById.intakes ?? []).filter((i) => !i.deletedAt);
            if (active.length > 1) {
              return {
                ok: false,
                outcome: blockedOutcome(
                  'invalid_args',
                  `${dayById.date} 存在多条饮水记录，请提供具体的 intakeId（而非按日汇总记录 id）以明确删除目标`,
                  true,
                ),
              };
            }
            if (active.length === 1) {
              targetDate = dayById.date;
              targetIntake = active[0];
            }
          }
        }
      } else {
        targetDate = targetDate
          ?? resolveDefaultDate(ctx, nowIso, snapshot.settings?.schedule?.dayStartHour);
        const day = waterRecords.find((r) => r.date === targetDate && !r.deletedAt);
        const active = (day?.intakes ?? []).filter((i) => !i.deletedAt);
        if (active.length > 1) {
          return {
            ok: false,
            outcome: blockedOutcome(
              'invalid_args',
              `${targetDate} 存在多条饮水记录，请提供 intakeId 以明确删除目标`,
              true,
            ),
          };
        }
        targetIntake = active[0];
      }

      if (!targetIntake || !targetDate) {
        return {
          ok: false,
          outcome: blockedOutcome('not_found', '未找到可删除的饮水记录条目', true),
        };
      }

      const resolvedDate = targetDate;
      const resolvedIntakeId = targetIntake.intakeId;
      const defaultGoal = snapshot.settings?.diet?.dailyWaterGoal ?? 2000;

      return {
        ok: true,
        plan: {
          versionRefs: [
            { collection: 'waterRecords', entityId: resolvedIntakeId, date: resolvedDate },
          ],
          targetCount: 1,
          label: '删除饮水记录',
          summary: `删除 ${resolvedDate} 的 ${targetIntake.amount}ml 饮水记录`,
          mutate: (draft, writeNowIso) => {
            const res = softDeleteWaterIntakeFromRecords(
              draft.waterRecords ?? [],
              { date: resolvedDate, intakeId: resolvedIntakeId },
              { defaultGoal, nowIso: writeNowIso },
            );
            draft.waterRecords = res.records;
            return {
              changedKeys: ['waterRecords'],
              data: { record: res.record, intake: res.intake },
              summary: `已删除 ${resolvedDate} 的饮水记录`,
              undoToken: JSON.stringify({
                kind: 'restore-water-intake',
                domain: 'waterRecords',
                date: resolvedDate,
                intake: res.intake,
              }),
              mutatedCollections: ['waterRecords'],
            };
          },
        },
      };
    },
  });

  // ── 3. Habits & Focus ─────────────────────────────────────────────────────

  const habitCreateTool = buildWriteTool({
    name: 'habit.create',
    description: '新建习惯',
    label: '新建习惯',
    defaultRiskTier: 'tier_a',
    parameters: buildObjectSchema(['title'], {
      title: { type: 'string' },
      type: { type: 'string', enum: [...VALID_HABIT_TYPES] },
      goal: { type: 'number' },
      unit: { type: 'string' },
      timeOfDay: { type: 'string', enum: [...VALID_HABIT_TIMES] },
      frequency: { type: 'object' },
      icon: { type: 'string' },
      color: { type: 'string' },
    }),
    validateArgs: (args) => {
      if (!isNonEmptyString(args.title)) {
        return { ok: false, error: 'habit.create 缺少有效 title' };
      }
      if (
        args.type !== undefined
        && (typeof args.type !== 'string' || !(VALID_HABIT_TYPES as readonly string[]).includes(args.type))
      ) {
        return { ok: false, error: 'habit.create type 无效' };
      }
      if (
        args.goal !== undefined
        && (typeof args.goal !== 'number' || !Number.isFinite(args.goal) || args.goal <= 0)
      ) {
        return { ok: false, error: 'habit.create goal 必须为正数' };
      }
      if (args.unit !== undefined && !isNonEmptyString(args.unit)) {
        return { ok: false, error: 'habit.create unit 必须为非空字符串' };
      }
      if (
        args.timeOfDay !== undefined
        && (typeof args.timeOfDay !== 'string'
          || !(VALID_HABIT_TIMES as readonly string[]).includes(args.timeOfDay))
      ) {
        return { ok: false, error: 'habit.create timeOfDay 无效' };
      }

      let frequency: Habit['frequency'] = { type: 'daily' };
      if (args.frequency !== undefined) {
        if (!isPlainRecord(args.frequency)) {
          return { ok: false, error: 'habit.create frequency 必须为对象' };
        }
        const fType = args.frequency.type;
        if (typeof fType !== 'string' || !(VALID_HABIT_FREQUENCIES as readonly string[]).includes(fType)) {
          return { ok: false, error: 'habit.create frequency.type 无效' };
        }
        if (fType === 'weekly') {
          if (
            !Array.isArray(args.frequency.days)
            || args.frequency.days.length === 0
            || !args.frequency.days.every((d) => typeof d === 'number' && Number.isInteger(d) && d >= 0 && d <= 7)
          ) {
            return { ok: false, error: 'habit.create weekly 频率的 days 必须为 0..7（0 或 7 均代表周日）的整数数组' };
          }
          const normalizedWeekDays = Array.from(
            new Set((args.frequency.days as number[]).map((d) => (d === 7 ? 0 : d))),
          );
          frequency = { type: 'weekly', days: normalizedWeekDays };
        } else if (fType === 'monthly') {
          if (
            !Array.isArray(args.frequency.days)
            || args.frequency.days.length === 0
            || !args.frequency.days.every((d) => typeof d === 'number' && Number.isInteger(d) && d >= 1 && d <= 31)
          ) {
            return { ok: false, error: 'habit.create monthly 频率的 days 必须为 1..31 的整数数组' };
          }
          frequency = { type: 'monthly', days: Array.from(new Set(args.frequency.days as number[])) };
        } else if (fType === 'custom') {
          if (
            typeof args.frequency.interval !== 'number'
            || !Number.isInteger(args.frequency.interval)
            || args.frequency.interval <= 0
          ) {
            return { ok: false, error: 'habit.create custom 频率必须提供正整数 interval' };
          }
          frequency = { type: 'custom', interval: args.frequency.interval };
        }
      }

      const goal = args.goal ?? 1;
      const type = (args.type as Habit['type'] | undefined) ?? (goal > 1 ? 'count' : 'boolean');
      const defaultUnit = type === 'time' ? '分钟' : '次';

      return {
        ok: true,
        normalized: {
          title: args.title.trim(),
          type,
          goal,
          unit: isNonEmptyString(args.unit) ? args.unit.trim() : defaultUnit,
          frequency,
          timeOfDay: (args.timeOfDay as Habit['timeOfDay'] | undefined) ?? 'any',
          ...(isNonEmptyString(args.icon) ? { icon: args.icon.trim() } : {}),
          ...(isNonEmptyString(args.color) ? { color: args.color.trim() } : {}),
        },
      };
    },
    prepare: (args, snapshot) => {
      const title = args.title as string;
      if (containsSensitiveCredential(title).matched) {
        return {
          ok: false,
          outcome: blockedOutcome(
            'permission_denied',
            '检测到疑似明文密码、密钥或敏感凭证，出于安全红线禁止写入习惯。',
            false,
          ),
        };
      }
      const normalizedTitle = title.replace(/\s+/g, ' ').toLocaleLowerCase();
      const duplicate = (snapshot.habits ?? []).find(
        (h) =>
          !h.deletedAt
          && !h.archived
          && h.title.trim().replace(/\s+/g, ' ').toLocaleLowerCase() === normalizedTitle,
      );
      if (duplicate) {
        return {
          ok: false,
          outcome: blockedOutcome('invalid_args', `已存在同名习惯「${duplicate.title}」`, true),
        };
      }

      return {
        ok: true,
        plan: {
          versionRefs: [],
          targetCount: 1,
          label: '新建习惯',
          summary: `新建习惯「${title}」`,
          mutate: (draft, nowIso, makeId) => {
            const habit: Habit = {
              id: makeId(),
              title,
              type: args.type as Habit['type'],
              goal: args.goal as number,
              unit: args.unit as string,
              frequency: args.frequency as Habit['frequency'],
              timeOfDay: args.timeOfDay as Habit['timeOfDay'],
              ...(args.icon ? { icon: args.icon as string } : {}),
              ...(args.color ? { color: args.color as string } : {}),
              archived: false,
              createdAt: nowIso,
              updatedAt: nowIso,
              deletedAt: null,
            };
            draft.habits = [...(draft.habits ?? []), habit];
            return {
              changedKeys: ['habits'],
              data: { habit },
              summary: `已创建习惯「${habit.title}」`,
              undoToken: JSON.stringify({
                kind: 'create-rollback',
                domain: 'habits',
                entityId: habit.id,
              }),
              mutatedCollections: ['habits'],
            };
          },
        },
      };
    },
  });

  const habitCheckInTool = buildWriteTool({
    name: 'habit.checkIn',
    description: '习惯打卡并自动计算是否达成目标（支持 mode="set" 设置总值或 mode="increment" 在当日已有进度上增量累加，未传 note 时保留原备注）',
    label: '习惯打卡',
    defaultRiskTier: 'tier_a',
    parameters: buildObjectSchema(['habitId'], {
      habitId: { type: 'string' },
      date: { type: 'string' },
      value: { type: 'number' },
      mode: { type: 'string', enum: ['set', 'increment'] },
      note: { type: ['string', 'null'] },
    }),
    validateArgs: (args) => {
      if (!isNonEmptyString(args.habitId)) {
        return { ok: false, error: 'habit.checkIn 缺少有效 habitId' };
      }
      if (args.date !== undefined && !isValidIsoDate(args.date)) {
        return { ok: false, error: 'habit.checkIn date 必须为 YYYY-MM-DD' };
      }
      if (
        args.value !== undefined
        && (typeof args.value !== 'number' || !Number.isFinite(args.value) || args.value < 0)
      ) {
        return { ok: false, error: 'habit.checkIn value 必须为非负数字' };
      }
      if (args.mode !== undefined && args.mode !== 'set' && args.mode !== 'increment') {
        return { ok: false, error: 'habit.checkIn mode 仅支持 set 或 increment' };
      }
      if (args.note !== undefined && args.note !== null && typeof args.note !== 'string') {
        return { ok: false, error: 'habit.checkIn note 必须为字符串或 null' };
      }

      return {
        ok: true,
        normalized: {
          habitId: args.habitId.trim(),
          ...(typeof args.date === 'string' ? { date: args.date.trim() } : {}),
          value: args.value ?? 1,
          ...(args.mode !== undefined ? { mode: args.mode } : {}),
          ...(args.note !== undefined
            ? { note: args.note === null || (typeof args.note === 'string' && args.note.trim() === '') ? null : (args.note as string).trim() }
            : {}),
        },
      };
    },
    prepare: (args, snapshot, ctx, nowIso) => {
      const habitId = args.habitId as string;
      const date = (args.date as string | undefined)
        ?? resolveDefaultDate(ctx, nowIso, snapshot.settings?.schedule?.dayStartHour);
      const inputValue = args.value as number;
      const mode = (args.mode as 'set' | 'increment' | undefined) ?? 'set';
      const habit = (snapshot.habits ?? []).find(
        (h) => h.id === habitId && !h.deletedAt && !h.archived,
      );
      if (!habit) {
        return {
          ok: false,
          outcome: blockedOutcome('not_found', `未找到可用习惯：${habitId}`, true),
        };
      }

      return {
        ok: true,
        plan: {
          versionRefs: [{ collection: 'habits', entityId: habit.id }],
          targetCount: 1,
          label: '习惯打卡',
          summary: mode === 'increment'
            ? `为习惯「${habit.title}」追加打卡 +${inputValue}${habit.unit}`
            : `为习惯「${habit.title}」打卡 ${inputValue}${habit.unit}`,
          mutate: (draft, writeNowIso, makeId) => {
            const records = draft.habitRecords ?? [];
            const existingIdx = records.findIndex(
              (r) => r.habitId === habitId && r.date === date && !r.deletedAt,
            );
            const fallbackDeletedIdx = existingIdx >= 0
              ? -1
              : records.findIndex((r) => r.habitId === habitId && r.date === date);
            const targetIdx = existingIdx >= 0 ? existingIdx : fallbackDeletedIdx;
            const prev = targetIdx >= 0 ? records[targetIdx] : undefined;
            const activePrev = existingIdx >= 0 ? records[existingIdx] : undefined;
            const nextValue = mode === 'increment'
              ? Math.max(0, (activePrev?.value ?? 0) + inputValue)
              : inputValue;
            const completed = nextValue >= habit.goal;

            const resolvedNote = args.note !== undefined
              ? (typeof args.note === 'string' && args.note.length > 0 ? args.note : undefined)
              : activePrev?.note;

            const record: HabitRecord = {
              id: prev?.id ?? makeId(),
              habitId,
              date,
              value: nextValue,
              completed,
              ...(resolvedNote !== undefined ? { note: resolvedNote } : {}),
              createdAt: prev?.createdAt ?? writeNowIso,
              updatedAt: writeNowIso,
              deletedAt: null,
            };

            draft.habitRecords = targetIdx >= 0
              ? records.map((item, i) => (i === targetIdx ? record : item))
              : [...records, record];

            return {
              changedKeys: ['habitRecords'],
              data: { record, habit },
              summary: `已完成习惯「${habit.title}」${date} 打卡（${nextValue}/${habit.goal} ${habit.unit}）`,
              undoToken: JSON.stringify(
                prev
                  ? { kind: 'snapshot-restore', domain: 'habitRecords', previousRecord: prev }
                  : { kind: 'create-rollback', domain: 'habitRecords', entityId: record.id },
              ),
              mutatedCollections: ['habitRecords'],
            };
          },
        },
      };
    },
  });

  const habitArchiveTool = buildWriteTool({
    name: 'habit.archive',
    description: '归档习惯',
    label: '归档习惯',
    defaultRiskTier: 'tier_b',
    parameters: buildObjectSchema(['habitId'], {
      habitId: { type: 'string' },
    }),
    validateArgs: (args) => {
      if (!isNonEmptyString(args.habitId)) {
        return { ok: false, error: 'habit.archive 缺少有效 habitId' };
      }
      return { ok: true, normalized: { habitId: args.habitId.trim() } };
    },
    prepare: (args, snapshot) => {
      const habitId = args.habitId as string;
      const target = (snapshot.habits ?? []).find((h) => h.id === habitId && !h.deletedAt && !h.archived);
      if (!target) {
        return {
          ok: false,
          outcome: blockedOutcome('not_found', `未找到可归档的习惯：${habitId}`, true),
        };
      }

      return {
        ok: true,
        plan: {
          versionRefs: [{ collection: 'habits', entityId: target.id }],
          targetCount: 1,
          label: '归档习惯',
          summary: `归档习惯「${target.title}」`,
          mutate: (draft, nowIso) => {
            const archivedHabit: Habit = {
              ...target,
              archived: true,
              updatedAt: nowIso,
            };
            draft.habits = (draft.habits ?? []).map((item) =>
              item.id === target.id ? archivedHabit : item,
            );
            return {
              changedKeys: ['habits'],
              data: { habit: archivedHabit },
              summary: `已归档习惯「${target.title}」`,
              undoToken: JSON.stringify({
                kind: 'snapshot-restore',
                domain: 'habits',
                previousHabit: target,
              }),
              mutatedCollections: ['habits'],
            };
          },
        },
      };
    },
  });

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
    }),
    validateArgs: (args) => {
      const startTime = normalizeClockTime(args.startTime);
      const endTime = normalizeClockTime(args.endTime);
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
      if (typeof duration !== 'number' || !Number.isFinite(duration) || duration <= 0 || duration >= 1440) {
        return { ok: false, error: 'focusLog.create 时长须在 1 到 1439 分钟之间' };
      }
      if (duration > computedDuration) {
        return { ok: false, error: 'focusLog.create 时长不能超过起止时间跨度' };
      }
      if (args.taskId !== undefined && !isNonEmptyString(args.taskId)) {
        return { ok: false, error: 'focusLog.create taskId 不能为空字符串' };
      }
      if (args.habitId !== undefined && !isNonEmptyString(args.habitId)) {
        return { ok: false, error: 'focusLog.create habitId 不能为空字符串' };
      }
      if (args.tag !== undefined && typeof args.tag !== 'string') {
        return { ok: false, error: 'focusLog.create tag 必须为字符串' };
      }
      if (args.content !== undefined && typeof args.content !== 'string') {
        return { ok: false, error: 'focusLog.create content 必须为字符串' };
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

      return {
        ok: true,
        plan: {
          versionRefs: [],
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
              undoToken: JSON.stringify({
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

  const focusLogDeleteTool = buildWriteTool({
    name: 'focusLog.delete',
    description: '软删除专注记录',
    label: '删除专注记录',
    defaultRiskTier: 'tier_b',
    parameters: buildObjectSchema([], {
      recordId: { type: 'string' },
      date: { type: 'string' },
    }),
    validateArgs: (args) => {
      const hasId = isNonEmptyString(args.recordId);
      const hasDate = args.date !== undefined;
      if (!hasId && !hasDate) {
        return { ok: false, error: 'focusLog.delete 必须提供 recordId 或 date' };
      }
      if (hasDate && !isValidIsoDate(args.date)) {
        return { ok: false, error: 'focusLog.delete date 必须为 YYYY-MM-DD' };
      }
      return {
        ok: true,
        normalized: {
          ...(hasId ? { recordId: (args.recordId as string).trim() } : {}),
          ...(hasDate ? { date: (args.date as string).trim() } : {}),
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

      const targetId = target.id;
      const targetSessionId = target.sessionId;
      const related = targetSessionId
        ? logs.filter((l) => l.sessionId === targetSessionId)
        : [target];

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
              undoToken: JSON.stringify({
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

  // ── 4. Journals & Weekly Reviews ──────────────────────────────────────────

  const journalAppendDailySummaryTool = buildWriteTool({
    name: 'journal.appendDailySummary',
    description: '向每日总结追加文本（保留既有内容）',
    label: '追加每日总结',
    defaultRiskTier: 'tier_a',
    parameters: buildObjectSchema(['appendText'], {
      date: { type: 'string' },
      appendText: { type: 'string' },
      showInLibrary: { type: 'boolean' },
      mood: { type: 'string' },
      starred: { type: 'boolean' },
    }),
    validateArgs: (args) => {
      if (!isNonEmptyString(args.appendText)) {
        return { ok: false, error: 'journal.appendDailySummary 缺少有效 appendText' };
      }
      if (args.date !== undefined && !isValidIsoDate(args.date)) {
        return { ok: false, error: 'journal.appendDailySummary date 必须为 YYYY-MM-DD' };
      }
      if (args.showInLibrary !== undefined && typeof args.showInLibrary !== 'boolean') {
        return { ok: false, error: 'showInLibrary 必须为布尔值' };
      }
      if (args.mood !== undefined && typeof args.mood !== 'string') {
        return { ok: false, error: 'mood 必须为字符串' };
      }
      if (args.starred !== undefined && typeof args.starred !== 'boolean') {
        return { ok: false, error: 'starred 必须为布尔值' };
      }
      return {
        ok: true,
        normalized: {
          ...(typeof args.date === 'string' ? { date: args.date.trim() } : {}),
          appendText: args.appendText.trim(),
          ...(args.showInLibrary !== undefined ? { showInLibrary: args.showInLibrary } : {}),
          ...(typeof args.mood === 'string' && args.mood.trim() ? { mood: args.mood.trim() } : {}),
          ...(args.starred !== undefined ? { starred: args.starred } : {}),
        },
      };
    },
    prepare: (args, snapshot, ctx, nowIso) => {
      const date = (args.date as string | undefined)
        ?? resolveDefaultDate(ctx, nowIso, snapshot.settings?.schedule?.dayStartHour);
      const appendText = args.appendText as string;
      if (containsSensitiveCredential(appendText).matched) {
        return {
          ok: false,
          outcome: blockedOutcome(
            'permission_denied',
            '检测到疑似明文密码、密钥或敏感凭证，出于安全红线禁止写入日记。',
            false,
          ),
        };
      }
      const existing = snapshot.journals?.[date];

      return {
        ok: true,
        plan: {
          versionRefs: [{ collection: 'journals', entityId: date, date }],
          targetCount: 1,
          label: '追加每日总结',
          summary: `向 ${date} 每日总结追加内容`,
          mutate: (draft, writeNowIso) => {
            const current = draft.journals?.[date];
            const previousJournal = current ? structuredClone(current) : null;
            const previousLength = (current?.lifeLog ?? '').trim().length;
            const nextLifeLog = appendTextBlock(current?.lifeLog, appendText);
            const nextJournal: DailyJournal = {
              date,
              lifeLog: nextLifeLog,
              ...(args.showInLibrary !== undefined
                ? { showInLibrary: args.showInLibrary as boolean }
                : current?.showInLibrary !== undefined
                  ? { showInLibrary: current.showInLibrary }
                  : {}),
              ...(args.mood !== undefined
                ? { mood: args.mood as string }
                : current?.mood !== undefined
                  ? { mood: current.mood }
                  : {}),
              ...(args.starred !== undefined
                ? { starred: args.starred as boolean }
                : current?.starred !== undefined
                  ? { starred: current.starred }
                  : {}),
              updatedAt: writeNowIso,
            };
            draft.journals = {
              ...(draft.journals ?? {}),
              [date]: nextJournal,
            };

            return {
              changedKeys: ['journals'],
              data: {
                journal: nextJournal,
                hadPreviousContent: previousLength > 0,
                previousLength,
                totalLength: nextLifeLog.length,
              },
              summary: previousLength > 0
                ? `已向 ${date} 每日总结追加内容（保留原有 ${previousLength} 字，当前共 ${nextLifeLog.length} 字）`
                : `已向 ${date} 每日总结写入内容（该日原本为空，当前共 ${nextLifeLog.length} 字）`,
              undoToken: JSON.stringify({
                kind: 'journal.appendDailySummary',
                domain: 'journals',
                date,
                existed: Boolean(current),
                previousLifeLog: current?.lifeLog ?? '',
                previousShowInLibrary: current?.showInLibrary,
                previousUpdatedAt: current?.updatedAt ?? null,
                ...(previousJournal ? { previousJournal } : {}),
                appendText,
              }),
              mutatedCollections: ['journals'],
              afterCommit: () => deps.onJournalMutated?.(date, nextJournal),
            };
          },
        },
      };
    },
  });

  const journalReplaceDayTool = buildWriteTool({
    name: 'journal.replaceDay',
    description: '替换指定日期的每日总结',
    label: '替换每日总结',
    defaultRiskTier: 'tier_b',
    parameters: buildObjectSchema(['content'], {
      date: { type: 'string' },
      content: { type: 'string' },
      showInLibrary: { type: 'boolean' },
    }),
    validateArgs: (args) => {
      if (!isNonEmptyString(args.content)) {
        return { ok: false, error: 'journal.replaceDay 缺少有效 content' };
      }
      if (args.date !== undefined && !isValidIsoDate(args.date)) {
        return { ok: false, error: 'journal.replaceDay date 必须为 YYYY-MM-DD' };
      }
      if (args.showInLibrary !== undefined && typeof args.showInLibrary !== 'boolean') {
        return { ok: false, error: 'showInLibrary 必须为布尔值' };
      }
      return {
        ok: true,
        normalized: {
          ...(typeof args.date === 'string' ? { date: args.date.trim() } : {}),
          content: args.content.trim(),
          ...(args.showInLibrary !== undefined ? { showInLibrary: args.showInLibrary } : {}),
        },
      };
    },
    prepare: (args, snapshot, ctx, nowIso) => {
      const date = (args.date as string | undefined)
        ?? resolveDefaultDate(ctx, nowIso, snapshot.settings?.schedule?.dayStartHour);
      const content = args.content as string;
      if (containsSensitiveCredential(content).matched) {
        return {
          ok: false,
          outcome: blockedOutcome(
            'permission_denied',
            '检测到疑似明文密码、密钥或敏感凭证，出于安全红线禁止写入日记。',
            false,
          ),
        };
      }

      return {
        ok: true,
        plan: {
          versionRefs: [{ collection: 'journals', entityId: date, date }],
          targetCount: 1,
          label: '替换每日总结',
          summary: `替换 ${date} 的每日总结`,
          mutate: (draft, writeNowIso) => {
            const previous = draft.journals?.[date] ?? null;
            const nextJournal: DailyJournal = {
              date,
              lifeLog: content,
              ...(args.showInLibrary !== undefined
                ? { showInLibrary: args.showInLibrary as boolean }
                : previous?.showInLibrary !== undefined
                  ? { showInLibrary: previous.showInLibrary }
                  : {}),
              ...(previous?.mood !== undefined ? { mood: previous.mood } : {}),
              ...(previous?.starred !== undefined ? { starred: previous.starred } : {}),
              updatedAt: writeNowIso,
            };
            draft.journals = {
              ...(draft.journals ?? {}),
              [date]: nextJournal,
            };

            return {
              changedKeys: ['journals'],
              data: { journal: nextJournal },
              summary: `已替换 ${date} 的每日总结`,
              undoToken: JSON.stringify({
                kind: 'snapshot-restore',
                domain: 'journals',
                date,
                previousJournal: previous,
              }),
              mutatedCollections: ['journals'],
              afterCommit: () => deps.onJournalMutated?.(date, nextJournal),
            };
          },
        },
      };
    },
  });

  const weeklyReviewAppendTool = buildWriteTool({
    name: 'weeklyReview.append',
    description: '向周回顾追加内容',
    label: '追加周回顾',
    defaultRiskTier: 'tier_a',
    parameters: buildObjectSchema(['appendText'], {
      weekStartDate: { type: 'string' },
      startDate: { type: 'string' },
      weekEndDate: { type: 'string' },
      endDate: { type: 'string' },
      appendText: { type: 'string' },
      targetSection: { type: 'string', enum: ['content', 'nextWeekPlan'] },
    }),
    validateArgs: (args) => {
      if (!isNonEmptyString(args.appendText)) {
        return { ok: false, error: 'weeklyReview.append 缺少有效 appendText' };
      }
      const rawStart = args.weekStartDate ?? args.startDate;
      if (rawStart !== undefined && !isValidIsoDate(rawStart)) {
        return { ok: false, error: 'weeklyReview.append weekStartDate 必须为 YYYY-MM-DD' };
      }
      const rawEnd = args.weekEndDate ?? args.endDate;
      if (rawEnd !== undefined && !isValidIsoDate(rawEnd)) {
        return { ok: false, error: 'weeklyReview.append weekEndDate 必须为 YYYY-MM-DD' };
      }
      if (
        typeof rawStart === 'string'
        && typeof rawEnd === 'string'
        && rawEnd.trim() < rawStart.trim()
      ) {
        return { ok: false, error: 'weekEndDate 不能早于 weekStartDate' };
      }
      if (
        args.targetSection !== undefined
        && args.targetSection !== 'content'
        && args.targetSection !== 'nextWeekPlan'
      ) {
        return { ok: false, error: 'targetSection 仅支持 content 或 nextWeekPlan' };
      }

      return {
        ok: true,
        normalized: {
          ...(typeof rawStart === 'string' ? { weekStartDate: rawStart.trim() } : {}),
          ...(typeof rawEnd === 'string' ? { weekEndDate: rawEnd.trim() } : {}),
          appendText: args.appendText.trim(),
          targetSection: args.targetSection ?? 'content',
        },
      };
    },
    prepare: (args, snapshot, ctx, nowIso) => {
      const appendText = args.appendText as string;
      if (containsSensitiveCredential(appendText).matched) {
        return {
          ok: false,
          outcome: blockedOutcome(
            'permission_denied',
            '检测到疑似明文密码、密钥或敏感凭证，出于安全红线禁止写入周回顾。',
            false,
          ),
        };
      }
      const dayStartHour = snapshot.settings?.schedule?.dayStartHour;
      const startOfWeek: 0 | 1 = snapshot.settings?.schedule?.startOfWeek === 0 ? 0 : 1;
      const fallbackRange = getWeekRangeForDate(
        resolveDefaultDate(ctx, nowIso, dayStartHour),
        startOfWeek,
      );
      const startDate = (args.weekStartDate as string | undefined) ?? fallbackRange.startDate;
      const endDate = (args.weekEndDate as string | undefined) ?? addDaysIso(startDate, 6);
      if (endDate < startDate) {
        return {
          ok: false,
          outcome: blockedOutcome('invalid_args', 'weekEndDate 不能早于 weekStartDate', true),
        };
      }
      const targetSection = args.targetSection as 'content' | 'nextWeekPlan';
      const existing = (snapshot.weeklyReviews ?? []).find(
        (r) => !r.deletedAt && r.startDate === startDate,
      );

      return {
        ok: true,
        plan: {
          versionRefs: [
            existing
              ? { collection: 'weeklyReviews', entityId: existing.id }
              : { collection: 'weeklyReviews', entityId: startDate, date: startDate },
          ],
          targetCount: 1,
          label: '追加周回顾',
          summary: `向 ${startDate} ~ ${endDate} 周回顾追加内容`,
          mutate: (draft, writeNowIso, makeId) => {
            const list = draft.weeklyReviews ?? [];
            const idx = list.findIndex((r) => !r.deletedAt && r.startDate === startDate);
            const prev = idx >= 0 ? list[idx] : undefined;

            const nextReview: WeeklyReview = {
              id: prev?.id ?? makeId(),
              startDate,
              endDate: prev?.endDate ?? endDate,
              content: targetSection === 'content'
                ? appendTextBlock(prev?.content, appendText)
                : (prev?.content ?? ''),
              ...(targetSection === 'nextWeekPlan'
                ? { nextWeekPlan: appendTextBlock(prev?.nextWeekPlan, appendText) }
                : prev?.nextWeekPlan !== undefined
                  ? { nextWeekPlan: prev.nextWeekPlan }
                  : {}),
              ...(prev?.statsSnapshot !== undefined ? { statsSnapshot: prev.statsSnapshot } : {}),
              createdAt: prev?.createdAt ?? writeNowIso,
              updatedAt: writeNowIso,
              deletedAt: null,
            };

            draft.weeklyReviews = idx >= 0
              ? list.map((item, i) => (i === idx ? nextReview : item))
              : [...list, nextReview];

            return {
              changedKeys: ['weeklyReviews'],
              data: { review: nextReview },
              summary: `已追加到 ${startDate} 周回顾`,
              undoToken: JSON.stringify(
                prev
                  ? { kind: 'snapshot-restore', domain: 'weeklyReviews', previousReview: prev }
                  : { kind: 'create-rollback', domain: 'weeklyReviews', entityId: nextReview.id },
              ),
              mutatedCollections: ['weeklyReviews'],
            };
          },
        },
      };
    },
  });

  const weeklyReviewReplaceTool = buildWriteTool({
    name: 'weeklyReview.replace',
    description: '替换周回顾内容',
    label: '替换周回顾',
    defaultRiskTier: 'tier_b',
    parameters: buildObjectSchema(['content'], {
      recordId: { type: 'string' },
      weekStartDate: { type: 'string' },
      startDate: { type: 'string' },
      weekEndDate: { type: 'string' },
      endDate: { type: 'string' },
      content: { type: 'string' },
      nextWeekPlan: { type: 'string' },
    }),
    validateArgs: (args) => {
      if (!isNonEmptyString(args.content)) {
        return { ok: false, error: 'weeklyReview.replace 缺少有效 content' };
      }
      if (args.recordId !== undefined && !isNonEmptyString(args.recordId)) {
        return { ok: false, error: 'weeklyReview.replace recordId 不能为空字符串' };
      }
      const rawStart = args.weekStartDate ?? args.startDate;
      if (rawStart !== undefined && !isValidIsoDate(rawStart)) {
        return { ok: false, error: 'weeklyReview.replace weekStartDate 必须为 YYYY-MM-DD' };
      }
      const rawEnd = args.weekEndDate ?? args.endDate;
      if (rawEnd !== undefined && !isValidIsoDate(rawEnd)) {
        return { ok: false, error: 'weeklyReview.replace weekEndDate 必须为 YYYY-MM-DD' };
      }
      if (
        typeof rawStart === 'string'
        && typeof rawEnd === 'string'
        && rawEnd.trim() < rawStart.trim()
      ) {
        return { ok: false, error: 'weekEndDate 不能早于 weekStartDate' };
      }
      if (args.nextWeekPlan !== undefined && typeof args.nextWeekPlan !== 'string') {
        return { ok: false, error: 'nextWeekPlan 必须为字符串' };
      }

      return {
        ok: true,
        normalized: {
          ...(isNonEmptyString(args.recordId) ? { recordId: args.recordId.trim() } : {}),
          ...(typeof rawStart === 'string' ? { weekStartDate: rawStart.trim() } : {}),
          ...(typeof rawEnd === 'string' ? { weekEndDate: rawEnd.trim() } : {}),
          content: args.content.trim(),
          ...(typeof args.nextWeekPlan === 'string' ? { nextWeekPlan: args.nextWeekPlan.trim() } : {}),
        },
      };
    },
    prepare: (args, snapshot, ctx, nowIso) => {
      const reviewContent = typeof args.content === 'string' ? args.content : '';
      const nextPlan = typeof args.nextWeekPlan === 'string' ? args.nextWeekPlan : '';
      if (containsSensitiveCredential(`${reviewContent}\n${nextPlan}`).matched) {
        return {
          ok: false,
          outcome: blockedOutcome(
            'permission_denied',
            '检测到疑似明文密码、密钥或敏感凭证，出于安全红线禁止写入周回顾。',
            false,
          ),
        };
      }
      const reviews = snapshot.weeklyReviews ?? [];
      const dayStartHour = snapshot.settings?.schedule?.dayStartHour;
      const startOfWeek: 0 | 1 = snapshot.settings?.schedule?.startOfWeek === 0 ? 0 : 1;
      const fallbackRange = getWeekRangeForDate(
        resolveDefaultDate(ctx, nowIso, dayStartHour),
        startOfWeek,
      );
      const startDate = (args.weekStartDate as string | undefined) ?? fallbackRange.startDate;
      const endDate = (args.weekEndDate as string | undefined) ?? addDaysIso(startDate, 6);
      if (endDate < startDate) {
        return {
          ok: false,
          outcome: blockedOutcome('invalid_args', 'weekEndDate 不能早于 weekStartDate', true),
        };
      }

      let existing: WeeklyReview | undefined;
      if (args.recordId) {
        existing = reviews.find((r) => r.id === args.recordId && !r.deletedAt);
        if (!existing) {
          return {
            ok: false,
            outcome: blockedOutcome('not_found', `未找到周回顾：${args.recordId as string}`, true),
          };
        }
        const mergedStart = (args.weekStartDate as string | undefined) ?? existing.startDate;
        const mergedEnd = (args.weekEndDate as string | undefined) ?? existing.endDate;
        if (mergedStart && mergedEnd && mergedEnd < mergedStart) {
          return {
            ok: false,
            outcome: blockedOutcome('invalid_args', 'weekEndDate 不能早于 weekStartDate', true),
          };
        }
      } else {
        existing = reviews.find((r) => !r.deletedAt && r.startDate === startDate);
      }

      return {
        ok: true,
        plan: {
          versionRefs: [
            existing
              ? { collection: 'weeklyReviews', entityId: existing.id }
              : { collection: 'weeklyReviews', entityId: startDate, date: startDate },
          ],
          targetCount: 1,
          label: '替换周回顾',
          summary: existing
            ? `替换 ${existing.startDate} ~ ${existing.endDate} 的周回顾`
            : `新建 ${startDate} ~ ${endDate} 的周回顾`,
          mutate: (draft, writeNowIso, makeId) => {
            const list = draft.weeklyReviews ?? [];
            const idx = existing
              ? list.findIndex((r) => r.id === existing.id && !r.deletedAt)
              : list.findIndex((r) => !r.deletedAt && r.startDate === startDate);
            const prev = idx >= 0 ? list[idx] : undefined;

            const nextReview: WeeklyReview = {
              id: prev?.id ?? makeId(),
              startDate: (args.weekStartDate as string | undefined) ?? prev?.startDate ?? startDate,
              endDate: (args.weekEndDate as string | undefined) ?? prev?.endDate ?? endDate,
              content: args.content as string,
              ...(args.nextWeekPlan !== undefined
                ? { nextWeekPlan: args.nextWeekPlan as string }
                : prev?.nextWeekPlan !== undefined
                  ? { nextWeekPlan: prev.nextWeekPlan }
                  : {}),
              ...(prev?.statsSnapshot !== undefined ? { statsSnapshot: prev.statsSnapshot } : {}),
              createdAt: prev?.createdAt ?? writeNowIso,
              updatedAt: writeNowIso,
              deletedAt: null,
            };

            draft.weeklyReviews = idx >= 0
              ? list.map((item, i) => (i === idx ? nextReview : item))
              : [...list, nextReview];

            return {
              changedKeys: ['weeklyReviews'],
              data: { review: nextReview },
              summary: `已替换 ${nextReview.startDate} 的周回顾`,
              undoToken: JSON.stringify(
                prev
                  ? { kind: 'snapshot-restore', domain: 'weeklyReviews', previousReview: prev }
                  : { kind: 'create-rollback', domain: 'weeklyReviews', entityId: nextReview.id },
              ),
              mutatedCollections: ['weeklyReviews'],
            };
          },
        },
      };
    },
  });

  const weeklyReviewSoftDeleteTool = buildWriteTool({
    name: 'weeklyReview.softDelete',
    description: '软删除周回顾',
    label: '删除周回顾',
    defaultRiskTier: 'tier_b',
    parameters: buildObjectSchema([], {
      recordId: { type: 'string' },
      weekStartDate: { type: 'string' },
      startDate: { type: 'string' },
    }),
    validateArgs: (args) => {
      const hasId = isNonEmptyString(args.recordId);
      const rawStart = args.weekStartDate ?? args.startDate;
      const hasStart = rawStart !== undefined;
      if (hasStart && !isValidIsoDate(rawStart)) {
        return { ok: false, error: 'weeklyReview.softDelete weekStartDate 必须为 YYYY-MM-DD' };
      }
      return {
        ok: true,
        normalized: {
          ...(hasId ? { recordId: (args.recordId as string).trim() } : {}),
          ...(typeof rawStart === 'string' ? { weekStartDate: rawStart.trim() } : {}),
        },
      };
    },
    prepare: (args, snapshot, ctx, nowIso) => {
      const reviewContent = typeof args.content === 'string' ? args.content : '';
      const nextPlan = typeof args.nextWeekPlan === 'string' ? args.nextWeekPlan : '';
      if (containsSensitiveCredential(`${reviewContent}\n${nextPlan}`).matched) {
        return {
          ok: false,
          outcome: blockedOutcome(
            'permission_denied',
            '检测到疑似明文密码、密钥或敏感凭证，出于安全红线禁止写入周回顾。',
            false,
          ),
        };
      }
      const reviews = snapshot.weeklyReviews ?? [];
      const dayStartHour = snapshot.settings?.schedule?.dayStartHour;
      const startOfWeek: 0 | 1 = snapshot.settings?.schedule?.startOfWeek === 0 ? 0 : 1;
      const fallbackRange = getWeekRangeForDate(
        resolveDefaultDate(ctx, nowIso, dayStartHour),
        startOfWeek,
      );
      const startDate = (args.weekStartDate as string | undefined) ?? fallbackRange.startDate;
      const target = args.recordId
        ? reviews.find((r) => r.id === args.recordId && !r.deletedAt)
        : reviews.find((r) => !r.deletedAt && r.startDate === startDate);
      if (!target) {
        return {
          ok: false,
          outcome: blockedOutcome('not_found', '未找到可删除的周回顾', true),
        };
      }

      return {
        ok: true,
        plan: {
          versionRefs: [{ collection: 'weeklyReviews', entityId: target.id }],
          targetCount: 1,
          label: '删除周回顾',
          summary: `删除 ${target.startDate} ~ ${target.endDate} 的周回顾`,
          mutate: (draft, writeNowIso) => {
            const deleted: WeeklyReview = {
              ...target,
              updatedAt: writeNowIso,
              deletedAt: writeNowIso,
            };
            draft.weeklyReviews = (draft.weeklyReviews ?? []).map((item) =>
              item.id === target.id ? deleted : item,
            );
            return {
              changedKeys: ['weeklyReviews'],
              data: { review: deleted },
              summary: `已删除 ${target.startDate} 的周回顾`,
              undoToken: JSON.stringify({
                kind: 'restore-soft-delete',
                domain: 'weeklyReviews',
                previousReview: target,
              }),
              mutatedCollections: ['weeklyReviews'],
            };
          },
        },
      };
    },
  });

  // ── 5. Courses / Semesters / Countdowns / Progress ────────────────────────

  const courseUpsertTool = buildWriteTool({
    name: 'course.upsert',
    description: '新建或更新课程（需要有效的学期）',
    label: '新建/更新课程',
    defaultRiskTier: 'tier_a',
    parameters: buildObjectSchema(['name'], {
      courseId: { type: 'string' },
      semesterId: { type: 'string' },
      name: { type: 'string' },
      teacher: { type: ['string', 'null'] },
      location: { type: ['string', 'null'] },
      defaultLocation: { type: ['string', 'null'] },
      color: { type: 'string' },
      note: { type: ['string', 'null'] },
      linkedTaskIds: { type: 'array', items: { type: 'string' }, description: '关联的待办或进度任务 ID 列表（传空数组 [] 可清空）' },
      schedule: { type: 'array' },
    }),
    validateArgs: (args) => {
      if (!isNonEmptyString(args.name)) {
        return { ok: false, error: 'course.upsert 缺少有效 name' };
      }
      if (args.courseId !== undefined && !isNonEmptyString(args.courseId)) {
        return { ok: false, error: 'course.upsert courseId 不能为空字符串' };
      }
      if (args.semesterId !== undefined && !isNonEmptyString(args.semesterId)) {
        return { ok: false, error: 'course.upsert semesterId 不能为空字符串' };
      }

      let schedule: Array<Omit<CourseSchedule, 'id'> & { id?: string }> | undefined;
      if (args.schedule !== undefined) {
        if (!Array.isArray(args.schedule)) {
          return { ok: false, error: 'course.upsert schedule 必须为数组' };
        }
        schedule = [];
        for (const slot of args.schedule) {
          if (!isPlainRecord(slot)) {
            return { ok: false, error: 'schedule 槽位必须为对象' };
          }
          if (
            typeof slot.dayOfWeek !== 'number'
            || !Number.isInteger(slot.dayOfWeek)
            || slot.dayOfWeek < 1
            || slot.dayOfWeek > 7
          ) {
            return { ok: false, error: 'schedule.dayOfWeek 必须为 1~7 的整数' };
          }
          const startTime = normalizeClockTime(slot.startTime);
          const endTime = normalizeClockTime(slot.endTime);
          if (!startTime || !endTime || startTime >= endTime) {
            return { ok: false, error: 'schedule 起止时间必须有效且 startTime < endTime' };
          }
          if (
            slot.weekType !== undefined
            && (typeof slot.weekType !== 'string'
              || !(VALID_COURSE_WEEK_TYPES as readonly string[]).includes(slot.weekType))
          ) {
            return { ok: false, error: 'schedule.weekType 仅支持 all|odd|even' };
          }
          if (
            slot.startWeek !== undefined
            && (typeof slot.startWeek !== 'number' || !Number.isInteger(slot.startWeek) || slot.startWeek <= 0)
          ) {
            return { ok: false, error: 'schedule.startWeek 必须为正整数' };
          }
          if (
            slot.endWeek !== undefined
            && (typeof slot.endWeek !== 'number' || !Number.isInteger(slot.endWeek) || slot.endWeek <= 0)
          ) {
            return { ok: false, error: 'schedule.endWeek 必须为正整数' };
          }
          if (
            typeof slot.startWeek === 'number'
            && typeof slot.endWeek === 'number'
            && slot.endWeek < slot.startWeek
          ) {
            return { ok: false, error: 'schedule.endWeek 不能小于 startWeek' };
          }
          schedule.push({
            ...(isNonEmptyString(slot.id) ? { id: slot.id.trim() } : {}),
            dayOfWeek: slot.dayOfWeek,
            startTime,
            endTime,
            ...(isNonEmptyString(slot.location) ? { location: slot.location.trim() } : {}),
            weekType: (slot.weekType as CourseSchedule['weekType'] | undefined) ?? 'all',
            startWeek: (slot.startWeek as number | undefined) ?? 1,
            ...(slot.endWeek !== undefined ? { endWeek: slot.endWeek as number } : {}),
          } as Omit<CourseSchedule, 'id'> & { id?: string; endWeek?: number });
        }
      }

      let linkedTaskIds: string[] | undefined;
      if (args.linkedTaskIds !== undefined) {
        if (!Array.isArray(args.linkedTaskIds) || !args.linkedTaskIds.every((id) => typeof id === 'string')) {
          return { ok: false, error: 'course.upsert linkedTaskIds 必须为字符串数组' };
        }
        linkedTaskIds = Array.from(
          new Set(args.linkedTaskIds.map((id) => id.trim()).filter(Boolean)),
        );
      }

      const rawDefaultLocation = args.defaultLocation !== undefined ? args.defaultLocation : args.location;
      if (args.teacher !== undefined && args.teacher !== null && typeof args.teacher !== 'string') {
        return { ok: false, error: 'course.upsert teacher 必须为字符串或 null' };
      }
      if (rawDefaultLocation !== undefined && rawDefaultLocation !== null && typeof rawDefaultLocation !== 'string') {
        return { ok: false, error: 'course.upsert defaultLocation/location 必须为字符串或 null' };
      }
      if (args.note !== undefined && args.note !== null && typeof args.note !== 'string') {
        return { ok: false, error: 'course.upsert note 必须为字符串或 null' };
      }

      return {
        ok: true,
        normalized: {
          name: args.name.trim(),
          ...(isNonEmptyString(args.courseId) ? { courseId: args.courseId.trim() } : {}),
          ...(isNonEmptyString(args.semesterId) ? { semesterId: args.semesterId.trim() } : {}),
          ...(args.teacher !== undefined
            ? { teacher: args.teacher === null || (typeof args.teacher === 'string' && args.teacher.trim() === '') ? null : (args.teacher as string).trim() }
            : {}),
          ...(rawDefaultLocation !== undefined
            ? { defaultLocation: rawDefaultLocation === null || (typeof rawDefaultLocation === 'string' && rawDefaultLocation.trim() === '') ? null : (rawDefaultLocation as string).trim() }
            : {}),
          ...(isNonEmptyString(args.color) ? { color: args.color.trim() } : {}),
          ...(args.note !== undefined
            ? { note: args.note === null || (typeof args.note === 'string' && args.note.trim() === '') ? null : (args.note as string).trim() }
            : {}),
          ...(linkedTaskIds !== undefined ? { linkedTaskIds } : {}),
          ...(schedule !== undefined ? { schedule } : {}),
        },
      };
    },
    prepare: (args, snapshot) => {
      const semesters = (snapshot.semesters ?? []).filter((s) => !s.deletedAt);
      let targetSemester: Semester | undefined;
      if (args.semesterId) {
        targetSemester = semesters.find((s) => s.id === args.semesterId);
        if (!targetSemester) {
          return {
            ok: false,
            outcome: blockedOutcome(
              'not_found',
              `未找到指定学期：${args.semesterId as string}`,
              true,
            ),
          };
        }
      } else {
        targetSemester = semesters.find((s) => s.isCurrent) ?? semesters[0];
        if (!targetSemester) {
          return {
            ok: false,
            outcome: blockedOutcome(
              'not_found',
              '未找到可用学期，请先创建或指定有效学期',
              true,
            ),
          };
        }
      }

      const courses = snapshot.courses ?? [];
      let existing: Course | undefined;
      if (args.courseId) {
        existing = courses.find((c) => c.id === args.courseId && !c.deletedAt);
        if (!existing) {
          return {
            ok: false,
            outcome: blockedOutcome('not_found', `未找到课程：${args.courseId as string}`, true),
          };
        }
      } else {
        const name = (args.name as string).trim();
        existing = courses.find(
          (c) => !c.deletedAt && c.semesterId === targetSemester.id && c.name.trim() === name,
        );
      }

      const resolvedSemesterId = args.semesterId
        ? targetSemester.id
        : (existing?.semesterId ?? targetSemester.id);
      const defaultTotalWeeks = Math.min(52, Math.max(1, targetSemester.totalWeeks || 16));
      const rawScheduleForCheck = args.schedule as
        | Array<Omit<CourseSchedule, 'id' | 'endWeek'> & { id?: string; endWeek?: number }>
        | undefined;
      if (rawScheduleForCheck) {
        for (const slot of rawScheduleForCheck) {
          const resolvedEndWeek = slot.endWeek !== undefined ? slot.endWeek : defaultTotalWeeks;
          if (resolvedEndWeek < slot.startWeek || resolvedEndWeek > 52) {
            return {
              ok: false,
              outcome: blockedOutcome(
                'invalid_args',
                `课程周次范围无效（${slot.startWeek}-${resolvedEndWeek}），需满足 startWeek <= endWeek 且不超过 52 周。`,
                true,
              ),
            };
          }
        }
      }

      return {
        ok: true,
        plan: {
          versionRefs: existing ? [{ collection: 'courses', entityId: existing.id }] : [],
          targetCount: 1,
          overwritesExisting: Boolean(existing),
          label: existing ? '更新课程' : '新建课程',
          summary: `${existing ? '更新' : '创建'}课程「${args.name as string}」`,
          mutate: (draft, nowIso, makeId) => {
            const list = draft.courses ?? [];
            const idx = existing ? list.findIndex((c) => c.id === existing.id) : -1;
            const prev = idx >= 0 ? list[idx] : undefined;

            const rawSchedule = args.schedule as
              | Array<Omit<CourseSchedule, 'id' | 'endWeek'> & { id?: string; endWeek?: number }>
              | undefined;
            const nextSchedule: CourseSchedule[] = rawSchedule
              ? rawSchedule.map((slot) => ({
                  ...slot,
                  id: slot.id ?? makeId(),
                  endWeek: slot.endWeek !== undefined ? slot.endWeek : defaultTotalWeeks,
                }))
              : prev?.schedule ?? [];

            const course: Course = {
              id: prev?.id ?? makeId(),
              name: args.name as string,
              ...(args.teacher !== undefined
                ? (typeof args.teacher === 'string' && args.teacher ? { teacher: args.teacher } : {})
                : prev?.teacher !== undefined
                  ? { teacher: prev.teacher }
                  : {}),
              color: (args.color as string | undefined) ?? prev?.color ?? '#10b981',
              ...(args.defaultLocation !== undefined
                ? (typeof args.defaultLocation === 'string' && args.defaultLocation ? { defaultLocation: args.defaultLocation } : {})
                : prev?.defaultLocation !== undefined
                  ? { defaultLocation: prev.defaultLocation }
                  : {}),
              schedule: nextSchedule,
              semesterId: resolvedSemesterId,
              ...(args.note !== undefined
                ? (typeof args.note === 'string' && args.note ? { note: args.note } : {})
                : prev?.note !== undefined
                  ? { note: prev.note }
                  : {}),
              ...(args.linkedTaskIds !== undefined
                ? { linkedTaskIds: args.linkedTaskIds as string[] }
                : prev?.linkedTaskIds !== undefined
                  ? { linkedTaskIds: prev.linkedTaskIds }
                  : {}),
              createdAt: prev?.createdAt ?? nowIso,
              updatedAt: nowIso,
              deletedAt: null,
            };

            draft.courses = idx >= 0
              ? list.map((item, i) => (i === idx ? course : item))
              : [...list, course];

            return {
              changedKeys: ['courses'],
              data: { course },
              summary: `已${prev ? '更新' : '创建'}课程「${course.name}」`,
              undoToken: JSON.stringify(
                prev
                  ? { kind: 'snapshot-restore', domain: 'courses', previousCourse: prev }
                  : { kind: 'create-rollback', domain: 'courses', entityId: course.id },
              ),
              mutatedCollections: ['courses'],
            };
          },
        },
      };
    },
  });

  const courseSoftDeleteTool = buildWriteTool({
    name: 'course.softDelete',
    description: '软删除课程',
    label: '删除课程',
    defaultRiskTier: 'tier_b',
    parameters: buildObjectSchema(['courseId'], {
      courseId: { type: 'string' },
    }),
    validateArgs: (args) => {
      if (!isNonEmptyString(args.courseId)) {
        return { ok: false, error: 'course.softDelete 缺少有效 courseId' };
      }
      return { ok: true, normalized: { courseId: args.courseId.trim() } };
    },
    prepare: (args, snapshot) => {
      const courseId = args.courseId as string;
      const target = (snapshot.courses ?? []).find((c) => c.id === courseId && !c.deletedAt);
      if (!target) {
        return {
          ok: false,
          outcome: blockedOutcome('not_found', `未找到课程：${courseId}`, true),
        };
      }

      return {
        ok: true,
        plan: {
          versionRefs: [{ collection: 'courses', entityId: target.id }],
          targetCount: 1,
          label: '删除课程',
          summary: `删除课程「${target.name}」`,
          mutate: (draft, nowIso) => {
            const deleted: Course = {
              ...target,
              updatedAt: nowIso,
              deletedAt: nowIso,
            };
            draft.courses = (draft.courses ?? []).map((item) =>
              item.id === target.id ? deleted : item,
            );
            return {
              changedKeys: ['courses'],
              data: { course: deleted },
              summary: `已删除课程「${target.name}」`,
              undoToken: JSON.stringify({
                kind: 'restore-soft-delete',
                domain: 'courses',
                previousCourse: target,
              }),
              mutatedCollections: ['courses'],
            };
          },
        },
      };
    },
  });

  const courseSetExceptionTool = buildWriteTool({
    name: 'course.setException',
    description: '为课程设置单次调课、停课或备注例外',
    label: '设置调课/停课',
    defaultRiskTier: 'tier_b',
    parameters: buildObjectSchema(['date', 'action'], {
      courseId: { type: 'string' },
      courseName: { type: 'string' },
      date: { type: 'string' },
      action: { type: 'string', enum: [...VALID_COURSE_EXCEPTION_TYPES] },
      type: { type: 'string', enum: [...VALID_COURSE_EXCEPTION_TYPES] },
      newStartTime: { type: 'string' },
      newEndTime: { type: 'string' },
      newLocation: { type: 'string' },
      reason: { type: 'string' },
      note: { type: 'string' },
    }),
    validateArgs: (args) => {
      if (!isNonEmptyString(args.courseId) && !isNonEmptyString(args.courseName)) {
        return { ok: false, error: 'course.setException 缺少有效 courseId 或 courseName' };
      }
      if (!isValidIsoDate(args.date)) {
        return { ok: false, error: 'course.setException date 必须为 YYYY-MM-DD' };
      }
      const rawAction = args.action ?? args.type;
      if (
        typeof rawAction !== 'string'
        || !(VALID_COURSE_EXCEPTION_TYPES as readonly string[]).includes(rawAction)
      ) {
        return { ok: false, error: 'course.setException action 必须为 cancel|modify|note' };
      }
      const newStartTime = args.newStartTime !== undefined
        ? normalizeClockTime(args.newStartTime)
        : undefined;
      if (args.newStartTime !== undefined && !newStartTime) {
        return { ok: false, error: 'newStartTime 必须为有效 HH:MM' };
      }
      const newEndTime = args.newEndTime !== undefined
        ? normalizeClockTime(args.newEndTime)
        : undefined;
      if (args.newEndTime !== undefined && !newEndTime) {
        return { ok: false, error: 'newEndTime 必须为有效 HH:MM' };
      }
      if (rawAction === 'modify') {
        const hasPartialTime = (newStartTime !== undefined) !== (newEndTime !== undefined);
        if (hasPartialTime) {
          return {
            ok: false,
            error: '调课 modify 操作必须同时提供 newStartTime 与 newEndTime，避免产生跨夜异常时段',
          };
        }
        if (!newStartTime && !newEndTime && !isNonEmptyString(args.newLocation) && !isNonEmptyString(args.note) && !isNonEmptyString(args.reason)) {
          return { ok: false, error: '调课 modify 操作至少需提供一项变更内容（时间/地点/备注）' };
        }
      }
      if (newStartTime && newEndTime && newStartTime >= newEndTime) {
        return { ok: false, error: 'newStartTime 必须早于 newEndTime' };
      }

      return {
        ok: true,
        normalized: {
          ...(isNonEmptyString(args.courseId) ? { courseId: args.courseId.trim() } : {}),
          ...(isNonEmptyString(args.courseName) ? { courseName: args.courseName.trim() } : {}),
          date: args.date.trim(),
          action: rawAction,
          ...(newStartTime ? { newStartTime } : {}),
          ...(newEndTime ? { newEndTime } : {}),
          ...(isNonEmptyString(args.newLocation) ? { newLocation: args.newLocation.trim() } : {}),
          ...(isNonEmptyString(args.reason) ? { reason: args.reason.trim() } : {}),
          ...(isNonEmptyString(args.note) ? { note: args.note.trim() } : {}),
        },
      };
    },
    prepare: (args, snapshot) => {
      const activeCourses = (snapshot.courses ?? []).filter((c) =>
        isCourseVisibleInSemester(c, null, snapshot.semesters ?? []),
      );
      const courseId = args.courseId as string | undefined;
      let course = courseId ? activeCourses.find((c) => c.id === courseId) : undefined;

      if (!course) {
        const lookupName = (args.courseName as string | undefined) ?? courseId;
        if (!lookupName) {
          return {
            ok: false,
            outcome: blockedOutcome(
              'invalid_args',
              'course.setException 缺少有效 courseId 或 courseName',
              true,
            ),
          };
        }

        const lowerLookup = lookupName.toLowerCase();
        const exactMatches = activeCourses.filter(
          (c) => c.name.trim().toLowerCase() === lowerLookup,
        );
        if (exactMatches.length === 1) {
          course = exactMatches[0];
        } else if (exactMatches.length > 1) {
          return {
            ok: false,
            outcome: blockedOutcome(
              'invalid_args',
              `命中多门同名课程（${exactMatches.map((c) => c.name).join('、')}），请先调用 records.query({ collection: "courses" }) 获取并指定准确的 courseId。`,
              true,
            ),
          };
        } else {
          const fuzzyMatches = activeCourses.filter((c) =>
            c.name.toLowerCase().includes(lowerLookup),
          );
          if (fuzzyMatches.length === 1) {
            course = fuzzyMatches[0];
          } else if (fuzzyMatches.length > 1) {
            return {
              ok: false,
              outcome: blockedOutcome(
                'invalid_args',
                `命中多门相似课程（${fuzzyMatches.map((c) => c.name).join('、')}），请先调用 records.query({ collection: "courses" }) 获取并指定准确的 courseId。`,
                true,
              ),
            };
          } else {
            return {
              ok: false,
              outcome: blockedOutcome(
                'not_found',
                `未找到课程「${lookupName}」，请先调用 records.query({ collection: "courses" }) 查看现有课程。`,
                true,
              ),
            };
          }
        }
      }

      const date = args.date as string;
      const action = args.action as CourseException['type'];
      const actionLabel = COURSE_EXCEPTION_ACTION_LABELS[action] ?? '课程调整';

      return {
        ok: true,
        plan: {
          versionRefs: [{ collection: 'courses', entityId: course.id }],
          targetCount: 1,
          label: '设置调课或停课',
          summary: `为课程「${course.name}」在 ${date} 登记${actionLabel}`,
          mutate: (draft, nowIso, makeId) => {
            const list = draft.courseExceptions ?? [];
            const prevIdx = list.findIndex(
              (item) =>
                !item.deletedAt
                && item.courseId === course.id
                && item.originalDate === date
                && item.type === action,
            );
            const prev = prevIdx >= 0 ? list[prevIdx] : undefined;
            const exception: CourseException = {
              ...(prev ?? {}),
              id: prev?.id ?? makeId(),
              courseId: course.id,
              originalDate: date,
              type: action,
              ...(args.newStartTime !== undefined
                ? { newStartTime: args.newStartTime as string }
                : {}),
              ...(args.newEndTime !== undefined ? { newEndTime: args.newEndTime as string } : {}),
              ...(args.newLocation !== undefined
                ? { newLocation: args.newLocation as string }
                : {}),
              ...(args.reason !== undefined ? { reason: args.reason as string } : {}),
              ...(args.note !== undefined ? { note: args.note as string } : {}),
              createdAt: prev?.createdAt ?? nowIso,
              updatedAt: nowIso,
              deletedAt: null,
            };
            draft.courseExceptions = prevIdx >= 0
              ? list.map((item, i) => (i === prevIdx ? exception : item))
              : [...list, exception];
            return {
              changedKeys: ['courseExceptions'],
              data: { courseException: exception },
              summary: `已为课程「${course.name}」设置 ${date} 调课/停课例外`,
              undoToken: JSON.stringify(
                prev
                  ? {
                      kind: 'snapshot-restore',
                      domain: 'courseExceptions',
                      previousCourseException: prev,
                    }
                  : {
                      kind: 'create-rollback',
                      domain: 'courseExceptions',
                      entityId: exception.id,
                    },
              ),
              mutatedCollections: ['courseExceptions'],
            };
          },
        },
      };
    },
  });

  const semesterUpsertTool = buildWriteTool({
    name: 'semester.upsert',
    description: '新建或更新学期配置',
    label: '配置学期',
    defaultRiskTier: 'tier_b',
    parameters: buildObjectSchema(['name', 'startDate', 'totalWeeks'], {
      semesterId: { type: 'string' },
      name: { type: 'string' },
      startDate: { type: 'string' },
      totalWeeks: { type: 'number' },
      isCurrent: { type: 'boolean' },
    }),
    validateArgs: (args) => {
      if (!isNonEmptyString(args.name)) {
        return { ok: false, error: 'semester.upsert 缺少有效 name' };
      }
      if (!isValidIsoDate(args.startDate)) {
        return { ok: false, error: 'semester.upsert startDate 必须为 YYYY-MM-DD' };
      }
      if (
        typeof args.totalWeeks !== 'number'
        || !Number.isInteger(args.totalWeeks)
        || args.totalWeeks <= 0
        || args.totalWeeks > 52
      ) {
        return { ok: false, error: 'semester.upsert totalWeeks 必须为 1–52 的正整数' };
      }
      if (args.semesterId !== undefined && !isNonEmptyString(args.semesterId)) {
        return { ok: false, error: 'semester.upsert semesterId 不能为空字符串' };
      }
      if (args.isCurrent !== undefined && typeof args.isCurrent !== 'boolean') {
        return { ok: false, error: 'semester.upsert isCurrent 必须为布尔值' };
      }

      return {
        ok: true,
        normalized: {
          ...(isNonEmptyString(args.semesterId) ? { semesterId: args.semesterId.trim() } : {}),
          name: args.name.trim(),
          startDate: args.startDate.trim(),
          totalWeeks: args.totalWeeks,
          ...(args.isCurrent !== undefined ? { isCurrent: args.isCurrent } : {}),
        },
      };
    },
    prepare: (args, snapshot) => {
      const semesters = snapshot.semesters ?? [];
      let existing: Semester | undefined;
      if (args.semesterId) {
        existing = semesters.find((s) => s.id === args.semesterId && !s.deletedAt);
        if (!existing) {
          return {
            ok: false,
            outcome: blockedOutcome('not_found', `未找到学期：${args.semesterId as string}`, true),
          };
        }
      } else {
        existing = semesters.find(
          (s) => !s.deletedAt && s.name.trim() === (args.name as string),
        );
      }

      return {
        ok: true,
        plan: {
          versionRefs: existing ? [{ collection: 'semesters', entityId: existing.id }] : [],
          targetCount: 1,
          label: existing ? '更新学期' : '新建学期',
          summary: `${existing ? '更新' : '创建'}学期「${args.name as string}」`,
          mutate: (draft, nowIso, makeId) => {
            const list = draft.semesters ?? [];
            const isCurrent = args.isCurrent !== undefined
              ? args.isCurrent === true
              : (existing ? existing.isCurrent : true);
            const targetId = existing?.id ?? makeId();
            const semester: Semester = {
              id: targetId,
              name: args.name as string,
              startDate: args.startDate as string,
              totalWeeks: args.totalWeeks as number,
              isCurrent,
              createdAt: existing?.createdAt ?? nowIso,
              updatedAt: nowIso,
              deletedAt: null,
            };

            const previousSemesters: Semester[] = [];
            if (existing) {
              previousSemesters.push(structuredClone(existing));
            }
            const nextSemesters = list.map((item) => {
              if (item.id === targetId) {
                return semester;
              }
              if (isCurrent && item.isCurrent && !item.deletedAt) {
                previousSemesters.push(structuredClone(item));
                return { ...item, isCurrent: false, updatedAt: nowIso };
              }
              return item;
            });
            if (!existing) {
              nextSemesters.push(semester);
            }
            draft.semesters = nextSemesters;

            return {
              changedKeys: ['semesters'],
              data: { semester },
              summary: `已${existing ? '更新' : '创建'}学期「${semester.name}」`,
              undoToken: JSON.stringify(
                existing
                  ? {
                      kind: 'snapshot-restore',
                      domain: 'semesters',
                      previousSemester: existing,
                      previousSemesters,
                    }
                  : {
                      kind: 'create-rollback',
                      domain: 'semesters',
                      entityId: semester.id,
                      previousSemesters,
                    },
              ),
              mutatedCollections: ['semesters'],
            };
          },
        },
      };
    },
  });

  const countdownUpsertTool = buildWriteTool({
    name: 'countdown.upsert',
    description: '新建或更新倒计时',
    label: '新建/更新倒计时',
    defaultRiskTier: 'tier_a',
    parameters: buildObjectSchema(['title', 'targetDate'], {
      countdownId: { type: 'string' },
      title: { type: 'string' },
      targetDate: { type: 'string' },
      isAllDay: { type: 'boolean' },
      category: {
        type: 'string',
        description: '分类（标准值：Exam / Holiday / Birthday / Anniversary / Work / Travel / Event / Goal / Other，亦兼容自定义分类）',
      },
      color: { type: ['string', 'null'] },
      motto: { type: ['string', 'null'] },
    }),
    validateArgs: (args) => {
      if (!isNonEmptyString(args.title)) {
        return { ok: false, error: 'countdown.upsert 缺少有效 title' };
      }
      const rawTargetDate = typeof args.targetDate === 'string' ? args.targetDate.trim() : '';
      const isDateOnly = isValidIsoDate(rawTargetDate);
      const isDateTime = /^(\d{4}-\d{2}-\d{2})\s+(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(rawTargetDate)
        && isValidIsoDate(rawTargetDate.slice(0, 10));
      if (!isDateOnly && !isDateTime) {
        return { ok: false, error: 'countdown.upsert targetDate 必须为 YYYY-MM-DD 或 YYYY-MM-DD HH:mm[:ss]' };
      }
      if (args.countdownId !== undefined && !isNonEmptyString(args.countdownId)) {
        return { ok: false, error: 'countdown.upsert countdownId 不能为空字符串' };
      }
      if (args.isAllDay !== undefined && typeof args.isAllDay !== 'boolean') {
        return { ok: false, error: 'countdown.upsert isAllDay 必须为布尔值' };
      }
      if (args.color !== undefined && args.color !== null && typeof args.color !== 'string') {
        return { ok: false, error: 'countdown.upsert color 必须为字符串或 null' };
      }
      if (args.motto !== undefined && args.motto !== null && typeof args.motto !== 'string') {
        return { ok: false, error: 'countdown.upsert motto 必须为字符串或 null' };
      }
      return {
        ok: true,
        normalized: {
          ...(isNonEmptyString(args.countdownId)
            ? { countdownId: args.countdownId.trim() }
            : {}),
          title: args.title.trim(),
          targetDate: rawTargetDate,
          ...(args.isAllDay !== undefined ? { isAllDay: args.isAllDay } : {}),
          ...(isNonEmptyString(args.category) ? { category: args.category.trim() } : {}),
          ...(args.color !== undefined
            ? { color: args.color === null || (typeof args.color === 'string' && args.color.trim() === '') ? null : (args.color as string).trim() }
            : {}),
          ...(args.motto !== undefined
            ? { motto: args.motto === null || (typeof args.motto === 'string' && args.motto.trim() === '') ? null : (args.motto as string).trim() }
            : {}),
        },
      };
    },
    prepare: (args, snapshot) => {
      if (
        containsSensitiveCredential(`${args.title as string}\n${(args.motto as string | undefined) ?? ''}`).matched
      ) {
        return {
          ok: false,
          outcome: blockedOutcome(
            'permission_denied',
            '检测到疑似明文密码、密钥或敏感凭证，出于安全红线禁止写入倒计时。',
            false,
          ),
        };
      }
      const countdowns = snapshot.countdowns ?? [];
      let existing: Countdown | undefined;
      if (args.countdownId) {
        existing = countdowns.find((c) => c.id === args.countdownId);
        if (!existing) {
          return {
            ok: false,
            outcome: blockedOutcome(
              'not_found',
              `未找到倒计时：${args.countdownId as string}`,
              true,
            ),
          };
        }
      } else {
        existing = countdowns.find((c) => c.title.trim() === (args.title as string));
      }

      return {
        ok: true,
        plan: {
          versionRefs: existing ? [{ collection: 'countdowns', entityId: existing.id }] : [],
          targetCount: 1,
          label: existing ? '更新倒计时' : '新建倒计时',
          summary: `${existing ? '更新' : '创建'}倒计时「${args.title as string}」`,
          mutate: (draft, nowIso, makeId) => {
            const list = draft.countdowns ?? [];
            const idx = existing ? list.findIndex((c) => c.id === existing.id) : -1;
            const prev = idx >= 0 ? list[idx] : undefined;

            const countdown: Countdown = {
              id: prev?.id ?? makeId(),
              title: args.title as string,
              targetDate: args.targetDate as string,
              ...(args.isAllDay !== undefined
                ? { isAllDay: args.isAllDay as boolean }
                : prev?.isAllDay !== undefined
                  ? { isAllDay: prev.isAllDay }
                  : {}),
              category: (args.category as string | undefined) ?? prev?.category ?? 'Other',
              ...(args.color !== undefined
                ? (typeof args.color === 'string' && args.color ? { color: args.color } : {})
                : prev?.color !== undefined
                  ? { color: prev.color }
                  : {}),
              ...(args.motto !== undefined
                ? (typeof args.motto === 'string' && args.motto ? { motto: args.motto } : {})
                : prev?.motto !== undefined
                  ? { motto: prev.motto }
                  : {}),
              createdAt: prev?.createdAt ?? nowIso,
            };

            draft.countdowns = idx >= 0
              ? list.map((item, i) => (i === idx ? countdown : item))
              : [...list, countdown];

            return {
              changedKeys: ['countdowns'],
              data: { countdown },
              summary: `已${prev ? '更新' : '创建'}倒计时「${countdown.title}」`,
              undoToken: JSON.stringify(
                prev
                  ? { kind: 'snapshot-restore', domain: 'countdowns', previousCountdown: prev }
                  : { kind: 'create-rollback', domain: 'countdowns', entityId: countdown.id },
              ),
              mutatedCollections: ['countdowns'],
            };
          },
        },
      };
    },
  });

  const countdownSoftDeleteTool = buildWriteTool({
    name: 'countdown.softDelete',
    description: '删除倒计时',
    label: '删除倒计时',
    defaultRiskTier: 'tier_b',
    parameters: buildObjectSchema(['countdownId'], {
      countdownId: { type: 'string' },
    }),
    validateArgs: (args) => {
      if (!isNonEmptyString(args.countdownId)) {
        return { ok: false, error: 'countdown.softDelete 缺少有效 countdownId' };
      }
      return { ok: true, normalized: { countdownId: args.countdownId.trim() } };
    },
    prepare: (args, snapshot) => {
      const countdownId = args.countdownId as string;
      const target = (snapshot.countdowns ?? []).find((c) => c.id === countdownId);
      if (!target) {
        return {
          ok: false,
          outcome: blockedOutcome('not_found', `未找到倒计时：${countdownId}`, true),
        };
      }

      return {
        ok: true,
        plan: {
          versionRefs: [{ collection: 'countdowns', entityId: target.id }],
          targetCount: 1,
          label: '删除倒计时',
          summary: `删除倒计时「${target.title}」`,
          mutate: (draft) => {
            draft.countdowns = (draft.countdowns ?? []).filter((c) => c.id !== countdownId);
            return {
              changedKeys: ['countdowns'],
              data: { countdown: target },
              summary: `已删除倒计时「${target.title}」`,
              undoToken: JSON.stringify({
                kind: 'snapshot-restore',
                domain: 'countdowns',
                previousCountdown: target,
              }),
              mutatedCollections: ['countdowns'],
            };
          },
        },
      };
    },
  });

  const progressLogTool = buildWriteTool({
    name: 'progress.log',
    description: '记录任务/项目进度并同步更新任务累计进度与历史记录（支持按任务编号、进度记录编号或唯一任务名定位）',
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
      const date = (args.date as string | undefined)
        ?? resolveDefaultDate(ctx, nowIso, snapshot.settings?.schedule?.dayStartHour);
      const mode = args.mode as 'delta' | 'absolute';
      const value = args.value as number;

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
            const isTime = config.type === 'time';
            const isDayProgress = config.unit === '天';
            const unitType: ProgressRecord['unitType'] = isDayProgress
              ? 'day'
              : isTime
                ? 'minute'
                : 'count';

            const currentBase = isTime && !isDayProgress
              ? Math.round(currentTask.timeSpent || 0)
              : Math.max(0, config.currentCount || 0);
            const inputValueBase = isDayProgress
              ? Math.round(value)
              : isTime
                ? toMinutes(value, config.unit)
                : value;
            const rawNext = mode === 'absolute' ? inputValueBase : currentBase + inputValueBase;
            const nextCount = isDayProgress
              ? clampDaysCount(Math.max(0, rawNext), currentTask.startDate, date)
              : Math.max(0, rawNext);
            const delta = nextCount - currentBase;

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

            const timestamp = Number.isFinite(Date.parse(writeNowIso))
              ? Date.parse(writeNowIso)
              : Date.now();
            const nextLogs = [
              ...(config.logs ?? []),
              {
                date,
                value: delta,
                absoluteValue: nextCount,
                timestamp,
              },
            ];

            let nextTask: Task = {
              ...currentTask,
              ...(isTime && !isDayProgress ? { timeSpent: nextCount } : {}),
              progressConfig: {
                ...config,
                currentCount: nextCount,
                logs: nextLogs,
              },
              updatedAt: writeNowIso,
            };

            if (isProjectTask(nextTask)) {
              const dayStartHour = normalizeDayStartHour(draft.settings?.schedule?.dayStartHour);
              nextTask = { ...syncProjectTask(nextTask, date, dayStartHour).task, updatedAt: writeNowIso };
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
              undoToken: JSON.stringify({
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

  // ── 5B. Parity Write Tools Across Remaining Domain Mutations ──────────────

  const taskRestoreTool = buildWriteTool({
    name: 'task.restore',
    description: '从回收站恢复已软删除的任务',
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
            const prevProgressRecords = (draft.progressRecords ?? []).map((record) => ({ ...record }));
            let restored: Task = {
              ...prev,
              deletedAt: null,
              updatedAt: writeNowIso,
            };
            const changedKeys: Array<keyof DBData> = ['tasks'];
            const focusLogs = Array.isArray(draft.focusLogs) ? draft.focusLogs : [];
            const focusDuration = focusLogs
              .filter((log) => !log.deletedAt && log.taskId === prev.id && Number(log.duration) > 0)
              .reduce((sum, log) => sum + Number(log.duration || 0), 0);
            if (focusDuration > Number(restored.timeSpent || 0)) {
              restored = { ...restored, timeSpent: focusDuration };
            }
            if (restored.dateMode === 'progress' && restored.progressConfig?.unit === '天') {
              const dayStartHour = normalizeDayStartHour(draft.settings?.schedule?.dayStartHour);
              const logicalToday = formatLogicalDate(new Date(writeNowIso), dayStartHour);
              const existing = draft.progressRecords ?? [];
              const dates = new Set(
                focusLogs
                  .filter((log) => !log.deletedAt && log.taskId === prev.id && Number(log.duration) > 0)
                  .map((log) => log.date),
              );
              const existingFocusMap = new Map(
                existing
                  .filter((record) => record.taskId === prev.id && record.source === 'focus' && record.unitType === 'day')
                  .map((record) => [record.id, record]),
              );
              const rebuilt = [...dates].sort().map((date) => {
                const id = `${prev.id}:${date}:focus-day`;
                const prevRec = existingFocusMap.get(id);
                return {
                  id,
                  taskId: prev.id,
                  date,
                  unitType: 'day' as const,
                  delta: 1,
                  note: '专注计时',
                  source: 'focus' as const,
                  createdAt: prevRec?.createdAt || writeNowIso,
                  updatedAt: writeNowIso,
                  ...(prevRec?.deletedAt ? { deletedAt: prevRec.deletedAt } : {}),
                };
              });
              const others = existing.filter(
                (record) => !(record.taskId === prev.id && record.source === 'focus' && record.unitType === 'day'),
              );
              const nextProgress = [...others, ...rebuilt];
              if (nextProgress.length !== existing.length || rebuilt.length > 0) {
                draft.progressRecords = nextProgress;
                changedKeys.push('progressRecords');
              }
              const totalDays = nextProgress
                .filter((record) => record.taskId === prev.id && record.unitType === 'day' && !record.deletedAt)
                .reduce((sum, record) => sum + Number(record.delta || 0), 0);
              const nextCount = clampDaysCount(totalDays, restored.startDate, logicalToday);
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
            }
            draft.tasks = (draft.tasks ?? []).map((t, i) => (i === idx ? restored : t));
            return {
              changedKeys,
              data: { task: restored },
              summary: `已恢复任务「${restored.title}」`,
              undoToken: JSON.stringify({
                kind: 'restore-fields',
                domain: 'tasks',
                entityId: prev.id,
                previousFields: {
                  deletedAt: prev.deletedAt ?? null,
                  timeSpent: prev.timeSpent,
                  status: prev.status,
                  ...(prev.progressConfig ? { progressConfig: prev.progressConfig } : {}),
                  ...(prev.projectMeta ? { projectMeta: prev.projectMeta } : {}),
                },
                previousUpdatedAt: prev.updatedAt,
                ...(changedKeys.includes('progressRecords') ? { previousProgressRecords: prevProgressRecords } : {}),
              }),
              mutatedCollections: changedKeys,
            };
          },
        },
      };
    },
  });

  const taskOccurrenceUpsertTool = buildWriteTool({
    name: 'taskOccurrence.upsert',
    description: '新增或覆盖周期任务的单日实例状态或字段',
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
      return {
        ok: true,
        normalized: {
          taskId: args.taskId.trim(),
          date: args.date.trim(),
          ...(args.effectiveDate !== undefined
            ? { effectiveDate: args.effectiveDate === null || (typeof args.effectiveDate === 'string' && args.effectiveDate.trim() === '') ? null : (args.effectiveDate as string).trim() }
            : {}),
          ...(args.status !== undefined ? { status: args.status } : {}),
          ...(typeof args.title === 'string' ? { title: args.title } : {}),
          ...(args.description !== undefined
            ? { description: args.description === null || (typeof args.description === 'string' && args.description.trim() === '') ? null : (args.description as string) }
            : {}),
          ...(args.estimatedTime !== undefined ? { estimatedTime: args.estimatedTime } : {}),
          ...(args.startTime !== undefined
            ? { startTime: args.startTime === null || (typeof args.startTime === 'string' && args.startTime.trim() === '') ? null : (args.startTime as string).trim() }
            : {}),
          ...(args.endTime !== undefined
            ? { endTime: args.endTime === null || (typeof args.endTime === 'string' && args.endTime.trim() === '') ? null : (args.endTime as string).trim() }
            : {}),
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
              undoToken: JSON.stringify(
                prev
                  ? { kind: 'snapshot-restore', domain: 'taskOccurrences', previousRecord: prev }
                  : { kind: 'create-rollback', domain: 'taskOccurrences', entityId: occId },
              ),
              mutatedCollections: ['taskOccurrences'],
            };
          },
        },
      };
    },
  });

  const taskProgressSetStatusTool = buildWriteTool({
    name: 'taskProgress.set_status',
    description: '手动设置项目进度型任务的状态（未开始 / 进行中 / 已暂停 / 已完成）',
    label: '调整项目任务状态',
    defaultRiskTier: 'tier_a',
    parameters: buildObjectSchema(['taskId', 'status'], {
      taskId: { type: 'string' },
      status: {
        type: 'string',
        enum: ['not_started', 'in_progress', 'paused', 'completed'],
      },
      date: { type: 'string' },
    }),
    validateArgs: (args) => {
      if (!isNonEmptyString(args.taskId)) {
        return { ok: false, error: 'taskProgress.set_status 缺少有效 taskId' };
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
          taskId: args.taskId.trim(),
          status: args.status,
          ...(typeof args.date === 'string' ? { date: args.date.trim() } : {}),
        },
      };
    },
    prepare: (args, snapshot, ctx, nowIso) => {
      const taskId = args.taskId as string;
      const target = (snapshot.tasks ?? []).find((t) => t.id === taskId && !t.deletedAt);
      if (!target || !isProjectTask(target)) {
        return {
          ok: false,
          outcome: blockedOutcome('not_found', `未找到可用项目进度任务：${taskId}`, true),
        };
      }
      const effectiveDate = (args.date as string | undefined)
        ?? resolveDefaultDate(ctx, nowIso, snapshot.settings?.schedule?.dayStartHour);
      const dayStartHour = normalizeDayStartHour(snapshot.settings?.schedule?.dayStartHour);
      const nextManualStatus = args.status as 'not_started' | 'in_progress' | 'paused' | 'completed';
      if (nextManualStatus !== 'completed') {
        const manuallyUpdatedProbe = applyManualProjectStatus(target, nextManualStatus, effectiveDate);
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
              ...applyManualProjectStatus(prev, nextManualStatus, effectiveDate),
              updatedAt: writeNowIso,
            };
            draft.tasks = (draft.tasks ?? []).map((t, i) => (i === idx ? updated : t));
            return {
              changedKeys: ['tasks'],
              data: { task: updated },
              summary: `已将项目「${updated.title}」状态调整为${statusLabel}`,
              undoToken: JSON.stringify({
                kind: 'snapshot-restore',
                domain: 'tasks',
                previousTask: prev,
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
    description: '软删除指定项目进度记录',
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
      return {
        ok: true,
        plan: {
          versionRefs: [{ collection: 'progressRecords', entityId: target.id }],
          targetCount: 1,
          label: '删除项目进度记录',
          summary: `删除 ${target.date} 的项目进度记录`,
          mutate: (draft, writeNowIso) => {
            const list = draft.progressRecords ?? [];
            const idx = list.findIndex((r) => r.id === target.id);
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
            const owner = (draft.tasks ?? []).find((item) => item.id === deleted.taskId && !item.deletedAt && isProjectTask(item));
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
                nextOwner = {
                  ...owner,
                  timeSpent: Math.max(0, focusMinutes + manualMinutes),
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
              undoToken: JSON.stringify({
                kind: 'restore-soft-delete',
                domain: 'progressRecords',
                previousRecord: prev,
                ...(previousTask ? { previousTask } : {}),
              }),
              mutatedCollections,
            };
          },
        },
      };
    },
  });

  const focusLogReplaceTool = buildWriteTool({
    name: 'focusLog.replace',
    description: '替换已有专注记录的内容、起止时间或时长，并重算当日统计与关联任务累计耗时',
    label: '修改专注记录',
    defaultRiskTier: 'tier_b',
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
    }),
    validateArgs: (args) => {
      if (!isNonEmptyString(args.recordId)) {
        return { ok: false, error: 'focusLog.replace 缺少有效 recordId' };
      }
      if (args.date !== undefined && !isValidIsoDate(args.date)) {
        return { ok: false, error: 'date 必须为 YYYY-MM-DD' };
      }
      if (!isValidClockTime(args.startTime) || !isValidClockTime(args.endTime)) {
        return { ok: false, error: 'startTime 与 endTime 必须为 HH:mm' };
      }
      const startTime = normalizeClockTime(args.startTime)!;
      const endTime = normalizeClockTime(args.endTime)!;
      if (startTime === endTime) {
        return { ok: false, error: 'startTime 与 endTime 不能相同' };
      }
      const allowCrossMidnight = args.allowCrossMidnight === true
        || isPlausibleCrossMidnightRange(startTime, endTime);
      if (toMinutesOfDay(endTime) < toMinutesOfDay(startTime) && !allowCrossMidnight) {
        return { ok: false, error: '结束时间早于开始时间，疑似起止倒挂；如确系跨午夜请显式传入 allowCrossMidnight: true' };
      }
      const spanMinutes = computeClockDurationMinutes(startTime, endTime);
      if (args.duration !== undefined && (!isFiniteNumber(args.duration) || args.duration <= 0 || args.duration >= 1440)) {
        return { ok: false, error: 'duration 须在 1 到 1439 分钟之间' };
      }
      if (typeof args.duration === 'number' && args.duration > spanMinutes) {
        return { ok: false, error: 'duration 不能超过起止时间跨度' };
      }
      return {
        ok: true,
        normalized: {
          recordId: args.recordId.trim(),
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

      const relatedActive = target.sessionId
        ? (snapshot.focusLogs ?? []).filter((l) => !l.deletedAt && l.sessionId === target.sessionId)
        : [target];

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

      return {
        ok: true,
        plan: {
          versionRefs: relatedActive.map((l) => ({ collection: 'focusLogs' as const, entityId: l.id })),
          targetCount: relatedActive.length,
          overwritesExisting: true,
          label: '修改专注记录',
          summary: `更新 ${args.date ?? target.date} ${args.startTime}-${args.endTime} 专注记录`,
          mutate: (draft, writeNowIso, makeId) => {
            const list = draft.focusLogs ?? [];
            const activeGroup = target.sessionId
              ? list.filter((l) => !l.deletedAt && l.sessionId === target.sessionId)
              : list.filter((l) => !l.deletedAt && l.id === target.id);
            const prevPrimary = activeGroup.find((l) => l.id === target.id) ?? activeGroup[0];
            if (!prevPrimary) {
              return {
                changedKeys: [],
                data: { missing: true, recordId: target.id },
                summary: `专注记录已不存在：${target.id}`,
                undoToken: '',
                mutatedCollections: [],
              };
            }
            const previousLogs = activeGroup.map((l) => structuredClone(l));
            const resolvedSessionId = prevPrimary.sessionId ?? makeId();
            const replacements = materializeFocusLogs(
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
              // 软删除已被缩短或不再需要的多余旧切片，杜绝孤儿切片重复计时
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
              undoToken: JSON.stringify({
                kind: 'snapshot-restore',
                domain: 'focusLogs',
                previousRecord: prevPrimary,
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

  const focusLogRestoreTool = buildWriteTool({
    name: 'focusLog.restore',
    description: '恢复已软删除的专注记录（自动关联同 sessionId 跨午夜切片），并重算每日统计',
    label: '恢复专注记录',
    defaultRiskTier: 'tier_a',
    parameters: buildObjectSchema(['recordId'], {
      recordId: { type: 'string' },
    }),
    validateArgs: (args) => {
      if (!isNonEmptyString(args.recordId)) {
        return { ok: false, error: 'focusLog.restore 缺少有效 recordId' };
      }
      return { ok: true, normalized: { recordId: args.recordId.trim() } };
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
              undoToken: JSON.stringify({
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

  const habitUpdateTool = buildWriteTool({
    name: 'habit.update',
    description: '修改习惯的名称、类型、目标值、单位、频率、时段、图标、颜色或归档/取消归档状态',
    label: '更新习惯设置',
    defaultRiskTier: 'tier_a',
    parameters: buildObjectSchema(['habitId'], {
      habitId: { type: 'string' },
      title: { type: 'string' },
      type: { type: 'string', enum: [...VALID_HABIT_TYPES] },
      goal: { type: 'number' },
      target: { type: 'number' },
      unit: { type: 'string' },
      frequency: {
        type: 'object',
        required: ['type'],
        properties: {
          type: { type: 'string', enum: [...VALID_HABIT_FREQUENCIES] },
          days: { type: 'array', items: { type: 'number' } },
          interval: { type: 'number' },
        },
      },
      timeOfDay: { type: 'string', enum: [...VALID_HABIT_TIMES] },
      icon: { type: 'string' },
      color: { type: 'string' },
      archived: { type: 'boolean' },
    }),
    validateArgs: (args) => {
      if (!isNonEmptyString(args.habitId)) {
        return { ok: false, error: 'habit.update 缺少有效 habitId' };
      }
      const goalValue = args.goal !== undefined ? args.goal : args.target;
      const hasPatch =
        args.title !== undefined
        || args.type !== undefined
        || goalValue !== undefined
        || args.unit !== undefined
        || args.frequency !== undefined
        || args.timeOfDay !== undefined
        || args.icon !== undefined
        || args.color !== undefined
        || args.archived !== undefined;
      if (!hasPatch) {
        return { ok: false, error: 'habit.update 至少需要提供一个修改字段' };
      }
      if (args.title !== undefined && !isNonEmptyString(args.title)) {
        return { ok: false, error: 'title 必须是非空字符串' };
      }
      if (
        args.type !== undefined
        && (typeof args.type !== 'string' || !(VALID_HABIT_TYPES as readonly string[]).includes(args.type))
      ) {
        return { ok: false, error: 'habit.update type 仅支持 boolean / count / time' };
      }
      if (goalValue !== undefined && (!isFiniteNumber(goalValue) || goalValue <= 0)) {
        return { ok: false, error: 'goal 必须是正数' };
      }
      if (args.unit !== undefined && typeof args.unit !== 'string') {
        return { ok: false, error: 'unit 必须是字符串' };
      }
      if (
        args.timeOfDay !== undefined
        && (typeof args.timeOfDay !== 'string' || !(VALID_HABIT_TIMES as readonly string[]).includes(args.timeOfDay))
      ) {
        return { ok: false, error: 'timeOfDay 仅支持 morning / afternoon / evening / any' };
      }
      if (args.icon !== undefined && typeof args.icon !== 'string') {
        return { ok: false, error: 'icon 必须是字符串' };
      }
      if (args.color !== undefined && typeof args.color !== 'string') {
        return { ok: false, error: 'color 必须是字符串' };
      }
      if (args.archived !== undefined && typeof args.archived !== 'boolean') {
        return { ok: false, error: 'archived 必须是布尔值' };
      }
      let normalizedFrequency: Habit['frequency'] | undefined;
      if (args.frequency !== undefined) {
        if (!isPlainRecord(args.frequency)) {
          return { ok: false, error: 'habit.update frequency 必须为对象 { type, days?, interval? }' };
        }
        const fType = args.frequency.type;
        if (typeof fType !== 'string' || !(VALID_HABIT_FREQUENCIES as readonly string[]).includes(fType)) {
          return { ok: false, error: 'habit.update frequency.type 无效' };
        }
        if (fType === 'weekly') {
          if (
            !Array.isArray(args.frequency.days)
            || args.frequency.days.length === 0
            || !args.frequency.days.every((d) => typeof d === 'number' && Number.isInteger(d) && d >= 0 && d <= 7)
          ) {
            return { ok: false, error: 'habit.update weekly 频率的 days 必须为 0..7（0 或 7 均代表周日）的整数数组' };
          }
          normalizedFrequency = {
            type: 'weekly',
            days: Array.from(new Set((args.frequency.days as number[]).map((d) => (d === 7 ? 0 : d)))),
          };
        } else if (fType === 'monthly') {
          if (
            !Array.isArray(args.frequency.days)
            || args.frequency.days.length === 0
            || !args.frequency.days.every((d) => typeof d === 'number' && Number.isInteger(d) && d >= 1 && d <= 31)
          ) {
            return { ok: false, error: 'habit.update monthly 频率的 days 必须为 1..31 的整数数组' };
          }
          normalizedFrequency = { type: 'monthly', days: Array.from(new Set(args.frequency.days as number[])) };
        } else if (fType === 'custom') {
          if (
            typeof args.frequency.interval !== 'number'
            || !Number.isInteger(args.frequency.interval)
            || args.frequency.interval <= 0
          ) {
            return { ok: false, error: 'habit.update custom 频率必须提供正整数 interval' };
          }
          normalizedFrequency = { type: 'custom', interval: args.frequency.interval };
        } else {
          normalizedFrequency = { type: 'daily' };
        }
      }
      const normalizedArgs: Record<string, unknown> = {
        habitId: args.habitId.trim(),
        ...(typeof args.title === 'string' ? { title: args.title.trim() } : {}),
        ...(args.type !== undefined ? { type: args.type } : {}),
        ...(goalValue !== undefined ? { goal: goalValue } : {}),
        ...(typeof args.unit === 'string' ? { unit: args.unit.trim() } : {}),
        ...(normalizedFrequency ? { frequency: normalizedFrequency } : {}),
        ...(args.timeOfDay !== undefined ? { timeOfDay: args.timeOfDay } : {}),
        ...(typeof args.icon === 'string' ? { icon: args.icon.trim() } : {}),
        ...(typeof args.color === 'string' ? { color: args.color.trim() } : {}),
        ...(typeof args.archived === 'boolean' ? { archived: args.archived } : {}),
      };
      return { ok: true, normalized: normalizedArgs };
    },
    prepare: (args, snapshot) => {
      const habitId = args.habitId as string;
      const target = (snapshot.habits ?? []).find((h) => h.id === habitId && (!h.deletedAt || h.archived));
      if (!target) {
        return {
          ok: false,
          outcome: blockedOutcome('not_found', `未找到习惯：${habitId}`, true),
        };
      }
      return {
        ok: true,
        plan: {
          versionRefs: [{ collection: 'habits', entityId: target.id }],
          targetCount: 1,
          label: '更新习惯',
          summary: `更新习惯「${target.title}」的设置`,
          mutate: (draft, writeNowIso) => {
            const list = draft.habits ?? [];
            const idx = list.findIndex((h) => h.id === target.id);
            if (idx < 0) {
              return {
                changedKeys: [],
                data: { missing: true, habitId: target.id },
                summary: `习惯已不存在：${target.id}`,
                undoToken: '',
                mutatedCollections: [],
              };
            }
            const prev = list[idx];
            const updated: Habit = {
              ...prev,
              ...(typeof args.title === 'string' ? { title: args.title.trim() } : {}),
              ...(args.type !== undefined ? { type: args.type as Habit['type'] } : {}),
              ...(typeof args.goal === 'number' ? { goal: Math.max(1, args.goal) } : {}),
              ...(typeof args.unit === 'string' ? { unit: args.unit.trim() } : {}),
              ...(args.frequency !== undefined ? { frequency: args.frequency as Habit['frequency'] } : {}),
              ...(args.timeOfDay !== undefined ? { timeOfDay: args.timeOfDay as Habit['timeOfDay'] } : {}),
              ...(typeof args.icon === 'string' ? { icon: args.icon.trim() } : {}),
              ...(typeof args.color === 'string' ? { color: args.color.trim() } : {}),
              ...(typeof args.archived === 'boolean' ? { archived: args.archived } : {}),
              ...(args.archived === false ? { deletedAt: null } : {}),
              updatedAt: writeNowIso,
            };
            draft.habits = list.map((h, i) => (i === idx ? updated : h));
            return {
              changedKeys: ['habits'],
              data: { habit: updated },
              summary: `已更新习惯「${updated.title}」`,
              undoToken: JSON.stringify({
                kind: 'snapshot-restore',
                domain: 'habits',
                previousHabit: prev,
              }),
              mutatedCollections: ['habits'],
            };
          },
        },
      };
    },
  });

  const habitRecordSoftDeleteTool = buildWriteTool({
    name: 'habitRecord.soft_delete',
    description: '软删除或撤销一条习惯打卡记录',
    label: '撤销习惯打卡记录',
    defaultRiskTier: 'tier_b',
    parameters: buildObjectSchema([], {
      recordId: { type: 'string' },
      habitId: { type: 'string' },
      date: { type: 'string' },
    }),
    validateArgs: (args) => {
      if (!isNonEmptyString(args.recordId) && !isNonEmptyString(args.habitId)) {
        return { ok: false, error: 'habitRecord.soft_delete 需要提供 recordId 或 habitId' };
      }
      if (args.date !== undefined && !isValidIsoDate(args.date)) {
        return { ok: false, error: 'date 必须为 YYYY-MM-DD' };
      }
      return {
        ok: true,
        normalized: {
          ...(isNonEmptyString(args.recordId) ? { recordId: args.recordId.trim() } : {}),
          ...(isNonEmptyString(args.habitId) ? { habitId: args.habitId.trim() } : {}),
          ...(typeof args.date === 'string' ? { date: args.date.trim() } : {}),
        },
      };
    },
    prepare: (args, snapshot, ctx, nowIso) => {
      const records = snapshot.habitRecords ?? [];
      const fallbackDate = resolveDefaultDate(ctx, nowIso, snapshot.settings?.schedule?.dayStartHour);
      const target = args.recordId
        ? records.find((r) => r.id === args.recordId && !r.deletedAt)
        : records.find(
            (r) =>
              !r.deletedAt
              && r.habitId === args.habitId
              && r.date === ((args.date as string | undefined) ?? fallbackDate),
          );
      if (!target) {
        return {
          ok: false,
          outcome: blockedOutcome('not_found', '未找到可撤销的习惯打卡记录', true),
        };
      }
      return {
        ok: true,
        plan: {
          versionRefs: [{ collection: 'habitRecords', entityId: target.id }],
          targetCount: 1,
          label: '撤销习惯打卡',
          summary: `撤销 ${target.date} 的习惯打卡记录`,
          mutate: (draft, writeNowIso) => {
            const list = draft.habitRecords ?? [];
            const idx = list.findIndex((r) => r.id === target.id);
            if (idx < 0) {
              return {
                changedKeys: [],
                data: { missing: true, recordId: target.id },
                summary: `习惯打卡记录已不存在：${target.id}`,
                mutatedCollections: [],
              };
            }
            const prev = list[idx];
            const deleted: HabitRecord = {
              ...prev,
              updatedAt: writeNowIso,
              deletedAt: writeNowIso,
            };
            draft.habitRecords = list.map((r, i) => (i === idx ? deleted : r));
            return {
              changedKeys: ['habitRecords'],
              data: { record: deleted },
              summary: `已撤销 ${target.date} 的习惯打卡记录`,
              undoToken: JSON.stringify({
                kind: 'restore-soft-delete',
                domain: 'habitRecords',
                previousRecord: prev,
              }),
              mutatedCollections: ['habitRecords'],
            };
          },
        },
      };
    },
  });

  const dietFavoriteUpsertTool = buildWriteTool({
    name: 'dietFavorite.upsert',
    description: '新增或更新常吃饮食收藏项',
    label: '保存饮食常吃收藏',
    defaultRiskTier: 'tier_a',
    parameters: buildObjectSchema(['name'], {
      id: { type: 'string' },
      name: { type: 'string' },
      icons: { type: 'array', items: { type: 'string' } },
      tags: { type: 'array', items: { type: 'string' } },
      feeling: { type: 'string', enum: [...VALID_DIET_FEELINGS] },
      lastUsedAt: { type: ['string', 'null'] },
    }),
    validateArgs: (args) => {
      if (!isNonEmptyString(args.name)) {
        return { ok: false, error: 'dietFavorite.upsert 缺少有效 name' };
      }
      if (args.icons !== undefined && (!Array.isArray(args.icons) || !args.icons.every((x) => typeof x === 'string'))) {
        return { ok: false, error: 'icons 必须是字符串数组' };
      }
      let normalizedFavTags: FoodSource[] | undefined;
      if (args.tags !== undefined) {
        const tagRes = normalizeFoodSourceTags(args.tags, 'dietFavorite.upsert');
        if (!tagRes.ok) {
          return { ok: false, error: tagRes.error };
        }
        normalizedFavTags = tagRes.tags;
      }
      if (args.feeling !== undefined && !VALID_DIET_FEELINGS.includes(args.feeling as DietFeeling)) {
        return { ok: false, error: 'feeling 取值不合法' };
      }
      return {
        ok: true,
        normalized: {
          name: args.name.trim(),
          ...(typeof args.id === 'string' && args.id.trim() ? { id: args.id.trim() } : {}),
          ...(args.icons !== undefined ? { icons: args.icons } : {}),
          ...(normalizedFavTags !== undefined ? { tags: normalizedFavTags } : {}),
          ...(args.feeling !== undefined ? { feeling: args.feeling } : {}),
          ...(args.lastUsedAt !== undefined ? { lastUsedAt: args.lastUsedAt } : {}),
        },
      };
    },
    prepare: (args, snapshot) => {
      const name = args.name as string;
      if (containsSensitiveCredential(name).matched) {
        return {
          ok: false,
          outcome: blockedOutcome('permission_denied', '检测到疑似敏感凭证，禁止写入饮食收藏。', false),
        };
      }
      const list = snapshot.dietFavorites ?? [];
      let existing: DietFavorite | undefined;
      if (args.id) {
        existing = list.find((f) => f.id === args.id && !f.deletedAt);
        if (!existing) {
          return {
            ok: false,
            outcome: blockedOutcome('not_found', `未找到要更新的饮食常吃收藏：${args.id as string}`, true),
          };
        }
      } else {
        existing = list.find((f) => !f.deletedAt && f.name.trim().toLowerCase() === name.toLowerCase());
      }

      return {
        ok: true,
        plan: {
          versionRefs: existing ? [{ collection: 'dietFavorites', entityId: existing.id }] : [],
          targetCount: 1,
          label: '保存饮食常吃收藏',
          summary: `保存饮食常吃「${name}」`,
          mutate: (draft, writeNowIso, makeId) => {
            const current = draft.dietFavorites ?? [];
            const idx = existing ? current.findIndex((f) => f.id === existing.id) : -1;
            const prev = idx >= 0 ? current[idx] : undefined;
            const nextFav: DietFavorite = {
              id: prev?.id ?? (isNonEmptyString(args.id) ? args.id.trim() : makeId()),
              name,
              icons: Array.isArray(args.icons)
                ? (args.icons as string[])
                : prev?.icons ?? ['🍽️'],
              tags: Array.isArray(args.tags)
                ? (args.tags as FoodSource[])
                : prev?.tags ?? ['other'],
              ...(args.feeling !== undefined
                ? { feeling: args.feeling as DietFeeling }
                : prev?.feeling !== undefined
                  ? { feeling: prev.feeling }
                  : {}),
              lastUsedAt:
                args.lastUsedAt !== undefined
                  ? (args.lastUsedAt as string | null)
                  : prev?.lastUsedAt ?? null,
              createdAt: prev?.createdAt ?? writeNowIso,
              updatedAt: writeNowIso,
              deletedAt: null,
            };
            draft.dietFavorites = idx >= 0
              ? current.map((f, i) => (i === idx ? nextFav : f))
              : [...current, nextFav];

            return {
              changedKeys: ['dietFavorites'],
              data: { favorite: nextFav },
              summary: `已保存饮食常吃收藏「${nextFav.name}」`,
              undoToken: JSON.stringify(
                prev
                  ? { kind: 'snapshot-restore', domain: 'dietFavorites', previousRecord: prev }
                  : { kind: 'create-rollback', domain: 'dietFavorites', entityId: nextFav.id },
              ),
              mutatedCollections: ['dietFavorites'],
            };
          },
        },
      };
    },
  });

  const dietFavoriteSoftDeleteTool = buildWriteTool({
    name: 'dietFavorite.soft_delete',
    description: '软删除常吃饮食收藏项',
    label: '删除饮食常吃收藏',
    defaultRiskTier: 'tier_b',
    parameters: buildObjectSchema(['favoriteId'], {
      favoriteId: { type: 'string' },
    }),
    validateArgs: (args) => {
      if (!isNonEmptyString(args.favoriteId)) {
        return { ok: false, error: 'dietFavorite.soft_delete 缺少有效 favoriteId' };
      }
      return { ok: true, normalized: { favoriteId: args.favoriteId.trim() } };
    },
    prepare: (args, snapshot) => {
      const favoriteId = args.favoriteId as string;
      const target = (snapshot.dietFavorites ?? []).find((f) => f.id === favoriteId && !f.deletedAt);
      if (!target) {
        return {
          ok: false,
          outcome: blockedOutcome('not_found', `未找到饮食收藏项：${favoriteId}`, true),
        };
      }
      return {
        ok: true,
        plan: {
          versionRefs: [{ collection: 'dietFavorites', entityId: target.id }],
          targetCount: 1,
          label: '删除饮食常吃收藏',
          summary: `删除饮食收藏「${target.name}」`,
          mutate: (draft, writeNowIso) => {
            const list = draft.dietFavorites ?? [];
            const idx = list.findIndex((f) => f.id === target.id);
            if (idx < 0) {
              return {
                changedKeys: [],
                data: { missing: true, favoriteId: target.id },
                summary: `饮食收藏已不存在：${target.id}`,
                mutatedCollections: [],
              };
            }
            const prev = list[idx];
            const deleted: DietFavorite = {
              ...prev,
              updatedAt: writeNowIso,
              deletedAt: writeNowIso,
            };
            draft.dietFavorites = list.map((f, i) => (i === idx ? deleted : f));
            return {
              changedKeys: ['dietFavorites'],
              data: { favorite: deleted },
              summary: `已删除饮食常吃收藏「${target.name}」`,
              undoToken: JSON.stringify({
                kind: 'restore-soft-delete',
                domain: 'dietFavorites',
                previousRecord: prev,
              }),
              mutatedCollections: ['dietFavorites'],
            };
          },
        },
      };
    },
  });

  const waterSetGoalTool = buildWriteTool({
    name: 'water.set_goal',
    description: '设置指定日期（默认逻辑今天）的饮水目标毫升数',
    label: '调整每日饮水目标',
    defaultRiskTier: 'tier_a',
    parameters: buildObjectSchema(['goal'], {
      date: { type: 'string' },
      goal: { type: 'number' },
      syncGlobalDefault: { type: 'boolean', description: '是否同步更新全局每日默认饮水目标设置（默认 false）' },
    }),
    validateArgs: (args) => {
      if (args.date !== undefined && !isValidIsoDate(args.date)) {
        return { ok: false, error: 'date 必须为 YYYY-MM-DD' };
      }
      if (!isFiniteNumber(args.goal) || args.goal < 100 || args.goal > 10000) {
        return { ok: false, error: 'goal 必须是 100..10000 毫升之间的数字' };
      }
      if (args.syncGlobalDefault !== undefined && typeof args.syncGlobalDefault !== 'boolean') {
        return { ok: false, error: 'syncGlobalDefault 必须为布尔值' };
      }
      return {
        ok: true,
        normalized: {
          ...(typeof args.date === 'string' ? { date: args.date.trim() } : {}),
          goal: Math.round(args.goal),
          ...(typeof args.syncGlobalDefault === 'boolean' ? { syncGlobalDefault: args.syncGlobalDefault } : {}),
        },
      };
    },
    prepare: (args, snapshot, ctx, nowIso) => {
      const date = (args.date as string | undefined)
        ?? resolveDefaultDate(ctx, nowIso, snapshot.settings?.schedule?.dayStartHour);
      const goal = args.goal as number;
      const syncGlobalDefault = args.syncGlobalDefault === true;
      const defaultGoal = snapshot.settings?.diet?.dailyWaterGoal ?? 2000;
      const existing = (snapshot.waterRecords ?? []).find((r) => r.date === date);

      return {
        ok: true,
        plan: {
          versionRefs: existing ? [{ collection: 'waterRecords', entityId: existing.id, date }] : [],
          targetCount: 1,
          label: '调整饮水目标',
          summary: `将 ${date} 饮水目标调整为 ${goal}ml`,
          mutate: (draft, writeNowIso, makeId) => {
            const current = draft.waterRecords ?? [];
            const prev = current.find((r) => r.date === date) ?? null;
            const prevDefaultGoal = draft.settings?.diet?.dailyWaterGoal ?? 2000;
            const res = setWaterGoalOnRecords(
              current,
              { date, goal },
              { defaultGoal, nowIso: writeNowIso, createId: makeId },
            );
            draft.waterRecords = res.records;
            const changedKeys: Array<keyof DBData> = ['waterRecords'];
            if (syncGlobalDefault) {
              draft.settings = mergeSettingsPatch(draft.settings ?? {}, {
                diet: { dailyWaterGoal: goal },
              } as AppSettingsPatch);
              changedKeys.push('settings');
            }
            return {
              changedKeys,
              data: { water: res.record, ...(syncGlobalDefault ? { globalDefaultGoal: goal } : {}) },
              summary: `已将 ${date} 饮水目标调整为 ${goal}ml${syncGlobalDefault ? '（并同步全局默认目标）' : ''}`,
              undoToken: JSON.stringify({
                kind: 'snapshot-restore',
                domain: 'waterRecords',
                date,
                previousRecord: prev,
                ...(syncGlobalDefault ? { previousDefaultGoal: prevDefaultGoal } : {}),
              }),
              mutatedCollections: [...changedKeys],
            };
          },
        },
      };
    },
  });

  const waterRestoreIntakeTool = buildWriteTool({
    name: 'water.restore_intake',
    description: '恢复此前软删除的单次饮水明细记录',
    label: '恢复饮水记录',
    defaultRiskTier: 'tier_a',
    parameters: buildObjectSchema(['intakeId'], {
      date: { type: 'string' },
      intakeId: { type: 'string' },
    }),
    validateArgs: (args) => {
      if (!isNonEmptyString(args.intakeId)) {
        return { ok: false, error: 'water.restore_intake 缺少有效 intakeId' };
      }
      if (args.date !== undefined && !isValidIsoDate(args.date)) {
        return { ok: false, error: 'date 必须为 YYYY-MM-DD' };
      }
      return {
        ok: true,
        normalized: {
          intakeId: args.intakeId.trim(),
          ...(typeof args.date === 'string' ? { date: args.date.trim() } : {}),
        },
      };
    },
    prepare: (args, snapshot) => {
      const intakeId = args.intakeId as string;
      const dateHint = args.date as string | undefined;
      const dayRecord = (snapshot.waterRecords ?? []).find((r) =>
        (!dateHint || r.date === dateHint)
        && (r.intakes ?? []).some((i) => i.intakeId === intakeId && Boolean(i.deletedAt)),
      );
      const targetIntake = dayRecord?.intakes.find((i) => i.intakeId === intakeId && Boolean(i.deletedAt));
      if (!dayRecord || !targetIntake) {
        return {
          ok: false,
          outcome: blockedOutcome('not_found', `未找到可恢复的饮水记录：${intakeId}`, true),
        };
      }
      const targetDate = dayRecord.date;
      const defaultGoal = snapshot.settings?.diet?.dailyWaterGoal ?? 2000;

      return {
        ok: true,
        plan: {
          versionRefs: [{ collection: 'waterRecords', entityId: dayRecord.id, date: targetDate }],
          targetCount: 1,
          label: '恢复饮水记录',
          summary: `恢复 ${targetDate} 的 ${targetIntake.amount}ml 饮水记录`,
          mutate: (draft, writeNowIso) => {
            const current = draft.waterRecords ?? [];
            const prev = current.find((r) => r.date === targetDate) ?? null;
            const res = restoreWaterIntakeToRecords(
              current,
              { date: targetDate, intake: targetIntake },
              { defaultGoal, nowIso: writeNowIso },
            );
            draft.waterRecords = res.records;
            return {
              changedKeys: ['waterRecords'],
              data: { water: res.record, restoredIntakeId: intakeId },
              summary: `已恢复 ${targetDate} 的 ${targetIntake.amount}ml 饮水记录`,
              undoToken: JSON.stringify({
                kind: 'snapshot-restore',
                domain: 'waterRecords',
                date: targetDate,
                previousRecord: prev,
              }),
              mutatedCollections: ['waterRecords'],
            };
          },
        },
      };
    },
  });

  const sleepBatchUpsertTool = buildWriteTool({
    name: 'sleep.batch_upsert',
    description: '批量新增或更新多条睡眠记录（常用于导入或补录多日作息）',
    label: '批量保存睡眠记录',
    defaultRiskTier: 'tier_a',
    parameters: buildObjectSchema(['records'], {
      records: {
        type: 'array',
        items: {
          type: 'object',
          required: ['date', 'bedTime', 'wakeTime'],
          properties: {
            date: { type: 'string' },
            bedTime: { type: 'string' },
            wakeTime: { type: 'string' },
            quality: { type: 'number' },
            tags: { type: 'array', items: { type: 'string' } },
            memo: { type: 'string' },
            sleepLatencyMinutes: { type: 'number' },
            nightAwakenings: { type: 'number' },
            wakeEnergy: { type: 'number' },
          },
        },
      },
    }),
    validateArgs: (args) => {
      if (!Array.isArray(args.records) || args.records.length === 0 || args.records.length > 31) {
        return { ok: false, error: 'records 必须是长度 1..31 的睡眠记录数组' };
      }
      const normalizedRecords: Array<{
        date: string;
        bedTime: string;
        wakeTime: string;
        quality?: SleepQuality;
        tags?: string[];
        memo?: string;
        sleepLatencyMinutes?: number;
        nightAwakenings?: number;
        wakeEnergy?: 1 | 2 | 3 | 4 | 5;
      }> = [];
      const seenDates = new Set<string>();
      for (const item of args.records) {
        if (!isPlainRecord(item) || !isValidIsoDate(item.date) || !isValidClockTime(item.bedTime) || !isValidClockTime(item.wakeTime)) {
          return { ok: false, error: '每条睡眠记录必须包含有效 date (YYYY-MM-DD)、bedTime 与 wakeTime (HH:mm)' };
        }
        const trimmedDate = item.date.trim();
        if (seenDates.has(trimmedDate)) {
          return { ok: false, error: `同一批次内存在重复日期的睡眠记录：${trimmedDate}` };
        }
        seenDates.add(trimmedDate);
        const bedTime = normalizeClockTime(item.bedTime)!;
        const wakeTime = normalizeClockTime(item.wakeTime)!;
        if (bedTime === wakeTime) {
          return { ok: false, error: '每条睡眠记录的 bedTime 与 wakeTime 不能相同' };
        }
        let quality: SleepQuality | undefined;
        if (item.quality !== undefined && item.quality !== null) {
          const parsedQuality = Number(item.quality);
          if (!Number.isFinite(parsedQuality)) {
            return { ok: false, error: '睡眠质量必须是 1 到 5 之间的有效数字' };
          }
          quality = clampIntRange(parsedQuality, 1, 5) as SleepQuality;
        }
        const tags = Array.isArray(item.tags)
          ? item.tags.filter((t): t is string => typeof t === 'string' && t.trim().length > 0).map((t) => t.trim())
          : undefined;
        const memo = isNonEmptyString(item.memo) ? item.memo.trim() : undefined;
        if (memo && containsSensitiveCredential(memo).matched) {
          return { ok: false, error: '睡眠备注包含敏感凭证，已拒绝写入' };
        }
        if (
          item.sleepLatencyMinutes !== undefined
          && (typeof item.sleepLatencyMinutes !== 'number' || !Number.isFinite(item.sleepLatencyMinutes) || item.sleepLatencyMinutes < 0)
        ) {
          return { ok: false, error: 'sleepLatencyMinutes 必须为非负数字' };
        }
        if (
          item.nightAwakenings !== undefined
          && (typeof item.nightAwakenings !== 'number' || !Number.isFinite(item.nightAwakenings) || item.nightAwakenings < 0)
        ) {
          return { ok: false, error: 'nightAwakenings 必须为非负数字' };
        }
        if (
          item.wakeEnergy !== undefined
          && (typeof item.wakeEnergy !== 'number' || !Number.isFinite(item.wakeEnergy))
        ) {
          return { ok: false, error: 'wakeEnergy 必须为有效数字' };
        }
        normalizedRecords.push({
          date: item.date.trim(),
          bedTime,
          wakeTime,
          ...(quality !== undefined ? { quality } : {}),
          ...(tags !== undefined ? { tags } : {}),
          ...(memo !== undefined ? { memo } : {}),
          ...(item.sleepLatencyMinutes !== undefined ? { sleepLatencyMinutes: Math.round(item.sleepLatencyMinutes) } : {}),
          ...(item.nightAwakenings !== undefined ? { nightAwakenings: Math.round(item.nightAwakenings) } : {}),
          ...(item.wakeEnergy !== undefined ? { wakeEnergy: clampIntRange(item.wakeEnergy, 1, 5) as 1 | 2 | 3 | 4 | 5 } : {}),
        });
      }
      return { ok: true, normalized: { records: normalizedRecords } };
    },
    prepare: (args, snapshot) => {
      const items = args.records as Array<{
        date: string;
        bedTime: string;
        wakeTime: string;
        quality?: SleepQuality;
        tags?: string[];
        memo?: string;
        sleepLatencyMinutes?: number;
        nightAwakenings?: number;
        wakeEnergy?: 1 | 2 | 3 | 4 | 5;
      }>;
      const existingByDate = new Map<string, SleepRecord>();
      for (const rec of snapshot.sleepRecords ?? []) {
        if (!rec.deletedAt) existingByDate.set(rec.date, rec);
      }
      const versionRefs: ExpectedVersionRef[] = [];
      for (const item of items) {
        const hit = existingByDate.get(item.date);
        if (hit) versionRefs.push({ collection: 'sleepRecords', entityId: hit.id });
      }
      return {
        ok: true,
        plan: {
          versionRefs,
          targetCount: items.length,
          overwritesExisting: versionRefs.length > 0,
          label: '批量保存睡眠记录',
          summary: `批量保存 ${items.length} 条睡眠记录`,
          mutate: (draft, writeNowIso, makeId) => {
            const list = [...(draft.sleepRecords ?? [])];
            const previousRecords: SleepRecord[] = [];
            const createdIds: string[] = [];
            const savedRecords: SleepRecord[] = [];

            for (const item of items) {
              const idx = list.findIndex((r) => !r.deletedAt && r.date === item.date);
              const prev = idx >= 0 ? list[idx] : undefined;
              if (prev) {
                previousRecords.push(structuredClone(prev));
              }
              const nextRec: SleepRecord = {
                id: prev?.id ?? makeId(),
                date: item.date,
                bedTime: item.bedTime,
                wakeTime: item.wakeTime,
                duration: computeClockDurationMinutes(item.bedTime, item.wakeTime),
                quality: item.quality ?? prev?.quality ?? 3,
                tags: item.tags ?? prev?.tags ?? [],
                ...(item.memo !== undefined ? { memo: item.memo } : prev?.memo !== undefined ? { memo: prev.memo } : {}),
                ...(item.sleepLatencyMinutes !== undefined
                  ? { sleepLatencyMinutes: item.sleepLatencyMinutes }
                  : prev?.sleepLatencyMinutes !== undefined
                    ? { sleepLatencyMinutes: prev.sleepLatencyMinutes }
                    : {}),
                ...(item.nightAwakenings !== undefined
                  ? { nightAwakenings: item.nightAwakenings }
                  : prev?.nightAwakenings !== undefined
                    ? { nightAwakenings: prev.nightAwakenings }
                    : {}),
                ...(item.wakeEnergy !== undefined
                  ? { wakeEnergy: item.wakeEnergy }
                  : prev?.wakeEnergy !== undefined
                    ? { wakeEnergy: prev.wakeEnergy }
                    : {}),
                ...(prev?.naps ? { naps: prev.naps } : {}),
                source: prev?.source ?? 'manual',
                sourceUpdatedAt: writeNowIso,
                createdAt: prev?.createdAt ?? writeNowIso,
                updatedAt: writeNowIso,
                deletedAt: null,
              };
              if (!prev) createdIds.push(nextRec.id);
              savedRecords.push(nextRec);
              if (idx >= 0) {
                list[idx] = nextRec;
              } else {
                list.push(nextRec);
              }
            }

            draft.sleepRecords = list;
            return {
              changedKeys: ['sleepRecords'],
              data: { savedRecords, count: savedRecords.length },
              summary: `已批量保存 ${savedRecords.length} 条睡眠记录`,
              undoToken: JSON.stringify({
                kind: 'batch-snapshot-restore',
                domain: 'sleepRecords',
                previousRecords,
                createdIds,
              }),
              mutatedCollections: ['sleepRecords'],
            };
          },
        },
      };
    },
  });

  const semesterSoftDeleteTool = buildWriteTool({
    name: 'semester.soft_delete',
    description: '软删除指定学期配置',
    label: '删除学期',
    defaultRiskTier: 'tier_b',
    parameters: buildObjectSchema(['semesterId'], {
      semesterId: { type: 'string' },
    }),
    validateArgs: (args) => {
      if (!isNonEmptyString(args.semesterId)) {
        return { ok: false, error: 'semester.soft_delete 缺少有效 semesterId' };
      }
      return { ok: true, normalized: { semesterId: args.semesterId.trim() } };
    },
    prepare: (args, snapshot) => {
      const semesterId = args.semesterId as string;
      const target = (snapshot.semesters ?? []).find((s) => s.id === semesterId && !s.deletedAt);
      if (!target) {
        return {
          ok: false,
          outcome: blockedOutcome('not_found', `未找到学期：${semesterId}`, true),
        };
      }
      return {
        ok: true,
        plan: {
          versionRefs: [{ collection: 'semesters', entityId: target.id }],
          targetCount: 1,
          label: '删除学期',
          summary: `删除学期「${target.name}」`,
          mutate: (draft, writeNowIso) => {
            const list = draft.semesters ?? [];
            const idx = list.findIndex((s) => s.id === target.id);
            const prev = list[idx];
            const deleted: Semester = {
              ...prev,
              isCurrent: false,
              updatedAt: writeNowIso,
              deletedAt: writeNowIso,
            };
            draft.semesters = list.map((s, i) => (i === idx ? deleted : s));
            return {
              changedKeys: ['semesters'],
              data: { semester: deleted },
              summary: `已删除学期「${target.name}」`,
              undoToken: JSON.stringify({
                kind: 'restore-soft-delete',
                domain: 'semesters',
                previousSemester: prev,
              }),
              mutatedCollections: ['semesters'],
            };
          },
        },
      };
    },
  });

  const courseExceptionSoftDeleteTool = buildWriteTool({
    name: 'courseException.soft_delete',
    description: '软删除指定课程例外（调课/停课）记录',
    label: '删除课程例外',
    defaultRiskTier: 'tier_b',
    parameters: buildObjectSchema(['exceptionId'], {
      exceptionId: { type: 'string' },
    }),
    validateArgs: (args) => {
      if (!isNonEmptyString(args.exceptionId)) {
        return { ok: false, error: 'courseException.soft_delete 缺少有效 exceptionId' };
      }
      return { ok: true, normalized: { exceptionId: args.exceptionId.trim() } };
    },
    prepare: (args, snapshot) => {
      const exceptionId = args.exceptionId as string;
      const target = (snapshot.courseExceptions ?? []).find((e) => e.id === exceptionId && !e.deletedAt);
      if (!target) {
        return {
          ok: false,
          outcome: blockedOutcome('not_found', `未找到课程例外记录：${exceptionId}`, true),
        };
      }
      return {
        ok: true,
        plan: {
          versionRefs: [{ collection: 'courseExceptions', entityId: target.id }],
          targetCount: 1,
          label: '删除课程例外',
          summary: `删除 ${target.originalDate} 的课程例外记录`,
          mutate: (draft, writeNowIso) => {
            const list = draft.courseExceptions ?? [];
            const idx = list.findIndex((e) => e.id === target.id);
            const prev = list[idx];
            const deleted: CourseException = {
              ...prev,
              updatedAt: writeNowIso,
              deletedAt: writeNowIso,
            };
            draft.courseExceptions = list.map((e, i) => (i === idx ? deleted : e));
            return {
              changedKeys: ['courseExceptions'],
              data: { courseException: deleted },
              summary: `已删除 ${target.originalDate} 的课程例外记录`,
              undoToken: JSON.stringify({
                kind: 'restore-soft-delete',
                domain: 'courseExceptions',
                previousRecord: prev,
              }),
              mutatedCollections: ['courseExceptions'],
            };
          },
        },
      };
    },
  });

  const journalUpdateMetaTool = buildWriteTool({
    name: 'journal.update_meta',
    description: '更新指定日期每日总结的元信息（心情 mood、星标 starred、日记库展示开关 showInLibrary），并触发镜像同步',
    label: '更新日记元信息',
    defaultRiskTier: 'tier_a',
    parameters: buildObjectSchema([], {
      date: { type: 'string' },
      mood: { type: 'string' },
      starred: { type: 'boolean' },
      showInLibrary: { type: 'boolean' },
    }),
    validateArgs: (args) => {
      if (args.date !== undefined && !isValidIsoDate(args.date)) {
        return { ok: false, error: 'date 必须为 YYYY-MM-DD' };
      }
      if (
        args.mood === undefined
        && args.starred === undefined
        && args.showInLibrary === undefined
      ) {
        return { ok: false, error: 'mood、starred、showInLibrary 至少需要提供一项' };
      }
      if (args.mood !== undefined && typeof args.mood !== 'string') {
        return { ok: false, error: 'mood 必须是字符串' };
      }
      if (args.starred !== undefined && typeof args.starred !== 'boolean') {
        return { ok: false, error: 'starred 必须是布尔值' };
      }
      if (args.showInLibrary !== undefined && typeof args.showInLibrary !== 'boolean') {
        return { ok: false, error: 'showInLibrary 必须是布尔值' };
      }
      return {
        ok: true,
        normalized: {
          ...(typeof args.date === 'string' ? { date: args.date.trim() } : {}),
          ...(typeof args.mood === 'string' ? { mood: args.mood.trim() } : {}),
          ...(typeof args.starred === 'boolean' ? { starred: args.starred } : {}),
          ...(typeof args.showInLibrary === 'boolean' ? { showInLibrary: args.showInLibrary } : {}),
        },
      };
    },
    prepare: (args, snapshot, ctx, nowIso) => {
      const date = (args.date as string | undefined)
        ?? resolveDefaultDate(ctx, nowIso, snapshot.settings?.schedule?.dayStartHour);
      if (typeof args.mood === 'string' && containsSensitiveCredential(args.mood).matched) {
        return {
          ok: false,
          outcome: blockedOutcome('permission_denied', '检测到疑似敏感凭证，禁止写入日记元信息。', false),
        };
      }
      return {
        ok: true,
        plan: {
          versionRefs: [{ collection: 'journals', entityId: date, date }],
          targetCount: 1,
          label: '更新日记元信息',
          summary: `更新 ${date} 的日记心情/星标等元信息`,
          mutate: (draft, writeNowIso) => {
            const previous = draft.journals?.[date] ?? null;
            const nextJournal: DailyJournal = {
              date,
              lifeLog: previous?.lifeLog ?? '',
              ...(args.mood !== undefined
                ? { mood: args.mood as string }
                : previous?.mood !== undefined
                  ? { mood: previous.mood }
                  : {}),
              ...(args.starred !== undefined
                ? { starred: args.starred as boolean }
                : previous?.starred !== undefined
                  ? { starred: previous.starred }
                  : {}),
              ...(args.showInLibrary !== undefined
                ? { showInLibrary: args.showInLibrary as boolean }
                : previous?.showInLibrary !== undefined
                  ? { showInLibrary: previous.showInLibrary }
                  : {}),
              updatedAt: writeNowIso,
            };
            draft.journals = {
              ...(draft.journals ?? {}),
              [date]: nextJournal,
            };
            return {
              changedKeys: ['journals'],
              data: { journal: nextJournal },
              summary: `已更新 ${date} 的日记元信息`,
              undoToken: JSON.stringify({
                kind: 'snapshot-restore',
                domain: 'journals',
                date,
                previousJournal: previous,
              }),
              mutatedCollections: ['journals'],
              afterCommit: () => deps.onJournalMutated?.(date, nextJournal),
            };
          },
        },
      };
    },
  });

  const reflectionLetterGenerateOrSaveTool = buildWriteTool({
    name: 'reflectionLetter.generate_or_save',
    description: '生成或保存每周回顾信（若传入完整结构字段则直接保存，否则调用注入的回顾信生成器生成后保存）',
    label: '生成或保存每周回顾信',
    defaultRiskTier: 'tier_a',
    parameters: buildObjectSchema([], {
      id: { type: 'string' },
      weekStart: { type: 'string' },
      weekEnd: { type: 'string' },
      observations: { type: 'array', items: { type: 'object' } },
      suggestedAction: { type: 'object' },
      encouragement: { type: 'string' },
      derivedFrom: { type: 'array', items: { type: 'string' } },
      providerModel: { type: 'string' },
    }),
    validateArgs: (args) => {
      if (args.weekStart !== undefined && !isValidIsoDate(args.weekStart)) {
        return { ok: false, error: 'weekStart 必须为 YYYY-MM-DD' };
      }
      if (args.weekEnd !== undefined && !isValidIsoDate(args.weekEnd)) {
        return { ok: false, error: 'weekEnd 必须为 YYYY-MM-DD' };
      }
      return {
        ok: true,
        normalized: {
          ...(typeof args.id === 'string' && args.id.trim() ? { id: args.id.trim() } : {}),
          ...(typeof args.weekStart === 'string' ? { weekStart: args.weekStart.trim() } : {}),
          ...(typeof args.weekEnd === 'string' ? { weekEnd: args.weekEnd.trim() } : {}),
          ...(args.observations !== undefined ? { observations: args.observations } : {}),
          ...(args.suggestedAction !== undefined ? { suggestedAction: args.suggestedAction } : {}),
          ...(typeof args.encouragement === 'string' ? { encouragement: args.encouragement } : {}),
          ...(args.derivedFrom !== undefined ? { derivedFrom: args.derivedFrom } : {}),
          ...(typeof args.providerModel === 'string' ? { providerModel: args.providerModel } : {}),
        },
      };
    },
    prepare: () => ({
      ok: false,
      outcome: blockedOutcome('error', '请通过异步路径生成或保存回顾信', false),
    }),
    prepareAsync: async (args, snapshot, ctx, nowIso, approved) => {
      const dayStartHour = snapshot.settings?.schedule?.dayStartHour;
      const startOfWeek: 0 | 1 = snapshot.settings?.schedule?.startOfWeek === 0 ? 0 : 1;
      const fallbackRange = getWeekRangeForDate(
        resolveDefaultDate(ctx, nowIso, dayStartHour),
        startOfWeek,
      );
      let weekStart = (args.weekStart as string | undefined) ?? fallbackRange.startDate;
      let weekEnd = (args.weekEnd as string | undefined) ?? addDaysIso(weekStart, 6);
      if (weekEnd < weekStart) {
        return {
          ok: false,
          outcome: blockedOutcome('invalid_args', 'weekEnd 不能早于 weekStart', true),
        };
      }
      let observations = args.observations as ReflectionLetterObservation[] | undefined;
      let suggestedAction = args.suggestedAction as { title: string; note?: string } | undefined;
      let encouragement = args.encouragement as string | undefined;
      let derivedFrom = Array.isArray(args.derivedFrom) ? (args.derivedFrom as string[]) : undefined;
      let providerModel = typeof args.providerModel === 'string' ? args.providerModel : undefined;

      const hasFullDirectPayload =
        Array.isArray(observations)
        && isPlainRecord(suggestedAction)
        && isNonEmptyString(suggestedAction.title)
        && isNonEmptyString(encouragement);

      if (hasFullDirectPayload) {
        const directText = [
          encouragement ?? '',
          suggestedAction?.title ?? '',
          suggestedAction?.note ?? '',
          ...(observations ?? []).map((o) => o?.text ?? ''),
        ].join('\n');
        if (containsSensitiveCredential(directText).matched) {
          return {
            ok: false,
            outcome: blockedOutcome(
              'permission_denied',
              '检测到疑似明文密码、密钥或敏感凭证，出于安全红线禁止写入每周回顾信。',
              false,
            ),
          };
        }
      }

      const preExisting = (snapshot.reflectionLetters ?? []).find(
        (l) => !l.deletedAt && l.weekStart === weekStart,
      );

      // 若目标周已有回顾信且尚未获得用户确认，先返回待确认草案，避免在审批前浪费一次 LLM 生成调用
      if (!hasFullDirectPayload && preExisting && !approved) {
        return {
          ok: true,
          plan: {
            versionRefs: [{ collection: 'reflectionLetters', entityId: preExisting.id }],
            targetCount: 1,
            overwritesExisting: true,
            label: '重新生成并覆盖每周回顾信',
            summary: `重新生成并覆盖 ${weekStart} ~ ${weekEnd} 的每周回顾信`,
            mutate: () => ({
              changedKeys: [],
              data: { letter: preExisting },
              summary: `待确认覆盖 ${weekStart} ~ ${weekEnd} 每周回顾信`,
              undoToken: '',
              mutatedCollections: [],
            }),
          },
        };
      }

      if (!hasFullDirectPayload) {
        if (!deps.generateReflectionLetter) {
          return {
            ok: false,
            outcome: blockedOutcome(
              'error',
              '当前未配置回顾信自动生成服务，且未提供完整回顾信正文内容。',
              true,
            ),
          };
        }
        const locked = await runWithReflectionLock(() => deps.generateReflectionLetter({ weekStart, weekEnd }));
        if (locked && typeof locked === 'object' && 'busy' in locked && locked.busy === true) {
          return {
            ok: false,
            outcome: blockedOutcome('error', '正在生成回顾信，请稍候再试。', true),
          };
        }
        const generated = locked;
        if (!isPlainRecord(generated)) {
          return {
            ok: false,
            outcome: blockedOutcome('error', '回顾信生成结果格式异常，请稍后重试。', true),
          };
        }
        const letterPayload = isPlainRecord(generated.letter) ? generated.letter : generated;
        if (typeof letterPayload.weekStart === 'string' && isValidIsoDate(letterPayload.weekStart)) {
          weekStart = letterPayload.weekStart;
        }
        if (typeof letterPayload.weekEnd === 'string' && isValidIsoDate(letterPayload.weekEnd)) {
          weekEnd = letterPayload.weekEnd;
        }
        if (!isValidIsoDate(weekStart) || !isValidIsoDate(weekEnd) || weekStart > weekEnd) {
          return {
            ok: false,
            outcome: blockedOutcome('invalid_args', '回顾信日期范围无效，需为有效日历日期且起始日不晚于结束日。', true),
          };
        }
        observations = Array.isArray(letterPayload.observations)
          ? (letterPayload.observations as ReflectionLetterObservation[])
          : [];
        suggestedAction = isPlainRecord(letterPayload.suggestedAction)
          ? {
              title: String(letterPayload.suggestedAction.title ?? '下周一个小调整'),
              ...(typeof letterPayload.suggestedAction.note === 'string'
                ? { note: letterPayload.suggestedAction.note }
                : {}),
            }
          : { title: '下周一个小调整' };
        encouragement = typeof letterPayload.encouragement === 'string' && letterPayload.encouragement.trim()
          ? letterPayload.encouragement.trim()
          : '慢慢来，保持节奏。';
        derivedFrom = Array.isArray(letterPayload.derivedFrom)
          ? (letterPayload.derivedFrom as string[])
          : [];
        if (typeof letterPayload.providerModel === 'string') {
          providerModel = letterPayload.providerModel;
        }
      }

      const existing = (snapshot.reflectionLetters ?? []).find(
        (l) => !l.deletedAt && l.weekStart === weekStart,
      );

      return {
        ok: true,
        plan: {
          versionRefs: existing ? [{ collection: 'reflectionLetters', entityId: existing.id }] : [],
          targetCount: 1,
          overwritesExisting: Boolean(existing),
          label: '保存每周回顾信',
          summary: `保存 ${weekStart} ~ ${weekEnd} 的每周回顾信`,
          mutate: (draft, writeNowIso, makeId) => {
            const list = draft.reflectionLetters ?? [];
            const idx = list.findIndex((l) => !l.deletedAt && l.weekStart === weekStart);
            const prev = idx >= 0 ? list[idx] : undefined;
            const nextLetter: ReflectionLetter = {
              id: prev?.id ?? (isNonEmptyString(args.id) ? args.id.trim() : makeId()),
              weekStart,
              weekEnd,
              generatedAt: writeNowIso,
              ...(providerModel ? { providerModel } : {}),
              observations: observations ?? [],
              suggestedAction: {
                title: suggestedAction!.title,
                ...(suggestedAction?.note ? { note: suggestedAction.note } : {}),
                status: 'suggested',
              },
              encouragement: encouragement!,
              privacyLevel: 'S1-local',
              derivedFrom: derivedFrom ?? [],
              ...(prev?.lastWeekReview ? { lastWeekReview: prev.lastWeekReview } : {}),
              ...(prev?.aiOperationDigest ? { aiOperationDigest: prev.aiOperationDigest } : {}),
              createdAt: prev?.createdAt ?? writeNowIso,
              updatedAt: writeNowIso,
              deletedAt: null,
            };
            draft.reflectionLetters = idx >= 0
              ? list.map((l, i) => (i === idx ? nextLetter : l))
              : [...list, nextLetter];
            return {
              changedKeys: ['reflectionLetters'],
              data: { letter: nextLetter },
              summary: `已保存 ${weekStart} ~ ${weekEnd} 每周回顾信`,
              undoToken: JSON.stringify(
                prev
                  ? { kind: 'snapshot-restore', domain: 'reflectionLetters', previousRecord: prev }
                  : { kind: 'create-rollback', domain: 'reflectionLetters', entityId: nextLetter.id },
              ),
              mutatedCollections: ['reflectionLetters'],
            };
          },
        },
      };
    },
  });

  const reflectionLetterActTool = buildWriteTool({
    name: 'reflectionLetter.act',
    description: '对每周回顾信的行动建议执行确认、拒绝或改写操作（可选自动创建对应待办任务）',
    label: '响应回顾信行动建议',
    defaultRiskTier: 'tier_a',
    parameters: buildObjectSchema(['letterId', 'action'], {
      letterId: { type: 'string' },
      action: { type: 'string', enum: ['confirm', 'reject', 'rewrite'] },
      rewrittenTitle: { type: 'string' },
      createTask: { type: 'boolean' },
    }),
    validateArgs: (args) => {
      if (!isNonEmptyString(args.letterId)) {
        return { ok: false, error: 'reflectionLetter.act 缺少有效 letterId' };
      }
      if (!['confirm', 'reject', 'rewrite'].includes(String(args.action))) {
        return { ok: false, error: 'action 必须是 confirm、reject 或 rewrite' };
      }
      if (args.action === 'rewrite' && !isNonEmptyString(args.rewrittenTitle)) {
        return { ok: false, error: 'action 为 rewrite 时必须提供 rewrittenTitle' };
      }
      return {
        ok: true,
        normalized: {
          letterId: args.letterId.trim(),
          action: args.action,
          ...(isNonEmptyString(args.rewrittenTitle)
            ? { rewrittenTitle: args.rewrittenTitle.trim() }
            : {}),
          ...(typeof args.createTask === 'boolean' ? { createTask: args.createTask } : {}),
        },
      };
    },
    prepare: (args, snapshot, ctx, nowIso) => {
      if (typeof args.rewrittenTitle === 'string' && containsSensitiveCredential(args.rewrittenTitle).matched) {
        return {
          ok: false,
          outcome: blockedOutcome(
            'permission_denied',
            '检测到疑似明文密码、密钥或敏感凭证，出于安全红线禁止写入回顾信行动建议。',
            false,
          ),
        };
      }
      const letterId = args.letterId as string;
      const target = (snapshot.reflectionLetters ?? []).find((l) => l.id === letterId && !l.deletedAt);
      if (!target) {
        return {
          ok: false,
          outcome: blockedOutcome('not_found', `未找到每周回顾信：${letterId}`, true),
        };
      }
      const action = args.action as 'confirm' | 'reject' | 'rewrite';
      const statusMap: Record<'confirm' | 'reject' | 'rewrite', ReflectionLetterActionStatus> = {
        confirm: 'confirmed',
        reject: 'rejected',
        rewrite: 'rewritten',
      };
      const actionLabels: Record<'confirm' | 'reject' | 'rewrite', string> = {
        confirm: '确认',
        reject: '婉拒',
        rewrite: '改写',
      };
      const statusLabels: Record<ReflectionLetterActionStatus, string> = {
        pending: '待决定',
        confirmed: '已确认',
        rejected: '已婉拒',
        rewritten: '已改写',
      };
      const nextStatus = statusMap[action];
      const defaultDate = resolveDefaultDate(ctx, nowIso, snapshot.settings?.schedule?.dayStartHour);

      return {
        ok: true,
        plan: {
          versionRefs: [{ collection: 'reflectionLetters', entityId: target.id }],
          targetCount: 1,
          label: '响应回顾信行动建议',
          summary: `${actionLabels[action]}回顾信行动建议「${target.suggestedAction.title}」`,
          mutate: (draft, writeNowIso, makeId) => {
            const list = draft.reflectionLetters ?? [];
            const idx = list.findIndex((l) => l.id === target.id);
            if (idx < 0) {
              return {
                changedKeys: [],
                data: { missing: true, letterId: target.id },
                summary: `回顾信已不存在：${target.id}`,
                mutatedCollections: [],
              };
            }
            const prev = list[idx];
            let createdTaskId: string | undefined;
            const changedKeys: Array<keyof DBData> = ['reflectionLetters'];

            if (args.createTask === true && (action === 'confirm' || action === 'rewrite')) {
              const title = action === 'rewrite'
                ? (args.rewrittenTitle as string)
                : prev.suggestedAction.title;
              const inferredScene = inferTaskSceneFromText(title, prev.suggestedAction.note)
                ?? getFallbackTaskScene();
              const defaultColor = getDefaultTaskColorFromSettings(draft.settings);
              createdTaskId = makeId();
              const newTask: Task = {
                id: createdTaskId,
                title,
                ...(prev.suggestedAction.note ? { description: prev.suggestedAction.note } : {}),
                status: 'todo',
                planDate: defaultDate,
                startDate: defaultDate,
                dateMode: 'single',
                scene: inferredScene,
                quadrant: getFallbackTaskQuadrant(),
                color: defaultColor,
                isDailyPlan: true,
                timeSpent: 0,
                createdAt: writeNowIso,
                updatedAt: writeNowIso,
                deletedAt: null,
              };
              draft.tasks = [...(draft.tasks ?? []), newTask];
              changedKeys.push('tasks');
            }

            const updated: ReflectionLetter = {
              ...prev,
              suggestedAction: {
                ...prev.suggestedAction,
                status: nextStatus,
                ...(action === 'rewrite' ? { rewrittenTitle: args.rewrittenTitle as string } : {}),
                ...(createdTaskId ? { confirmedTaskId: createdTaskId } : {}),
              },
              updatedAt: writeNowIso,
            };
            draft.reflectionLetters = list.map((l, i) => (i === idx ? updated : l));

            return {
              changedKeys,
              data: { letter: updated, ...(createdTaskId ? { createdTaskId } : {}) },
              summary: `已将回顾信行动建议标记为${statusLabels[nextStatus]}`,
              undoToken: JSON.stringify({
                kind: 'snapshot-restore',
                domain: 'reflectionLetters',
                previousRecord: prev,
                ...(createdTaskId ? { createdTaskId } : {}),
              }),
              mutatedCollections: createdTaskId ? ['reflectionLetters', 'tasks'] : ['reflectionLetters'],
            };
          },
        },
      };
    },
  });

  const reflectionLetterSoftDeleteTool = buildWriteTool({
    name: 'reflectionLetter.soft_delete',
    description: '软删除指定每周回顾信',
    label: '删除每周回顾信',
    defaultRiskTier: 'tier_b',
    parameters: buildObjectSchema(['letterId'], {
      letterId: { type: 'string' },
    }),
    validateArgs: (args) => {
      if (!isNonEmptyString(args.letterId)) {
        return { ok: false, error: 'reflectionLetter.soft_delete 缺少有效 letterId' };
      }
      return { ok: true, normalized: { letterId: args.letterId.trim() } };
    },
    prepare: (args, snapshot) => {
      const letterId = args.letterId as string;
      const target = (snapshot.reflectionLetters ?? []).find((l) => l.id === letterId && !l.deletedAt);
      if (!target) {
        return {
          ok: false,
          outcome: blockedOutcome('not_found', `未找到每周回顾信：${letterId}`, true),
        };
      }
      return {
        ok: true,
        plan: {
          versionRefs: [{ collection: 'reflectionLetters', entityId: target.id }],
          targetCount: 1,
          label: '删除每周回顾信',
          summary: `删除 ${target.weekStart} ~ ${target.weekEnd} 的每周回顾信`,
          mutate: (draft, writeNowIso) => {
            const list = draft.reflectionLetters ?? [];
            const idx = list.findIndex((l) => l.id === target.id);
            const prev = list[idx];
            const deleted: ReflectionLetter = {
              ...prev,
              updatedAt: writeNowIso,
              deletedAt: writeNowIso,
            };
            draft.reflectionLetters = list.map((l, i) => (i === idx ? deleted : l));
            return {
              changedKeys: ['reflectionLetters'],
              data: { letter: deleted },
              summary: `已删除 ${target.weekStart} 的每周回顾信`,
              undoToken: JSON.stringify({
                kind: 'restore-soft-delete',
                domain: 'reflectionLetters',
                previousRecord: prev,
              }),
              mutatedCollections: ['reflectionLetters'],
            };
          },
        },
      };
    },
  });

  const PUBLIC_SETTINGS_SECTION_LABELS: Record<string, string> = {
    general: '基础资料',
    companion: '陪伴风格',
    schedule: '日程与换日',
    focus: '专注设置',
    notifications: '提醒设置',
    interface: '界面外观',
    diet: '饮食与饮水',
    dailySummary: '每日总结',
    ai: '助手偏好',
  };

  const settingsUpdatePublicTool = buildWriteTool({
    name: 'settings.update_public',
    description: '更新非敏感公开应用设置（昵称、外观、陪伴风格、日程换日、专注默认值、饮水目标、AI 回复偏好；涉及健康数据自动写入权限开关时请与常规设置分开调用，严禁修改密钥或本机路径）',
    label: '更新公开应用设置',
    defaultRiskTier: 'tier_a',
    acceptedArgAliases: PUBLIC_SETTINGS_SECTIONS,
    parameters: buildObjectSchema(['patch'], {
      patch: { type: 'object', description: '允许修改的非敏感设置字段补丁' },
    }),
    validateArgs: (args) => {
      if (args.patch !== undefined) {
        if (!isPlainRecord(args.patch) || Object.keys(args.patch).length === 0) {
          return { ok: false, error: 'settings.update_public 需要非空 patch 对象' };
        }
        return { ok: true, normalized: { patch: args.patch } };
      }
      const pickedPatch: Record<string, unknown> = {};
      for (const section of PUBLIC_SETTINGS_SECTIONS) {
        if (args[section] !== undefined) {
          pickedPatch[section] = args[section];
        }
      }
      if (Object.keys(pickedPatch).length === 0) {
        return { ok: false, error: 'settings.update_public 需要非空 patch 对象' };
      }
      return { ok: true, normalized: { patch: pickedPatch } };
    },
    prepare: (args, snapshot) => {
      const rawPatch = args.patch as Record<string, unknown>;
      const sensitiveKey = findSensitiveSettingsField(rawPatch);
      if (sensitiveKey) {
        return {
          ok: false,
          outcome: blockedOutcome(
            'permission_denied',
            `不允许通过公开设置工具修改敏感配置字段（${sensitiveKey}）。`,
            false,
          ),
        };
      }

      const safePatch: Record<string, unknown> = {};
      if (isPlainRecord(rawPatch.general)) {
        const g: Record<string, unknown> = {};
        if (typeof rawPatch.general.username === 'string') g.username = rawPatch.general.username.trim();
        if (typeof rawPatch.general.theme === 'string') g.theme = rawPatch.general.theme;
        if (typeof rawPatch.general.signature === 'string') g.signature = rawPatch.general.signature;
        if (isPlainRecord(rawPatch.general.greetings)) g.greetings = rawPatch.general.greetings;
        if (Object.keys(g).length > 0) safePatch.general = g;
      }
      if (isPlainRecord(rawPatch.companion)) {
        const allowedCompanionKeys = new Set([
          'useCustomName',
          'customName',
          'tone',
          'nameUsage',
          'lateNightCare',
          'focusCare',
        ]);
        const unknownCompanionKeys = Object.keys(rawPatch.companion).filter(
          (k) => rawPatch.companion![k] !== undefined && !allowedCompanionKeys.has(k),
        );
        if (unknownCompanionKeys.length > 0) {
          return {
            ok: false,
            outcome: blockedOutcome(
              'invalid_args',
              `companion 包含不支持的字段（${unknownCompanionKeys.join('、')}），受支持字段为：useCustomName、customName、tone、nameUsage、lateNightCare、focusCare。`,
              true,
            ),
          };
        }
        const safeCompanion: Record<string, unknown> = {};
        if (rawPatch.companion.useCustomName !== undefined) {
          if (typeof rawPatch.companion.useCustomName !== 'boolean') {
            return { ok: false, outcome: blockedOutcome('invalid_args', 'companion.useCustomName 必须为布尔值。', true) };
          }
          safeCompanion.useCustomName = rawPatch.companion.useCustomName;
        }
        if (rawPatch.companion.customName !== undefined) {
          if (typeof rawPatch.companion.customName !== 'string') {
            return { ok: false, outcome: blockedOutcome('invalid_args', 'companion.customName 必须为字符串。', true) };
          }
          safeCompanion.customName = rawPatch.companion.customName.trim().slice(0, 64);
        }
        if (rawPatch.companion.tone !== undefined) {
          if (
            rawPatch.companion.tone !== 'gentle'
            && rawPatch.companion.tone !== 'calm'
            && rawPatch.companion.tone !== 'light'
          ) {
            return { ok: false, outcome: blockedOutcome('invalid_args', 'companion.tone 仅支持 gentle / calm / light。', true) };
          }
          safeCompanion.tone = rawPatch.companion.tone;
        }
        if (rawPatch.companion.nameUsage !== undefined) {
          if (
            rawPatch.companion.nameUsage !== 'balanced'
            && rawPatch.companion.nameUsage !== 'always'
            && rawPatch.companion.nameUsage !== 'minimal'
          ) {
            return { ok: false, outcome: blockedOutcome('invalid_args', 'companion.nameUsage 仅支持 balanced / always / minimal。', true) };
          }
          safeCompanion.nameUsage = rawPatch.companion.nameUsage;
        }
        if (rawPatch.companion.lateNightCare !== undefined) {
          if (typeof rawPatch.companion.lateNightCare !== 'boolean') {
            return { ok: false, outcome: blockedOutcome('invalid_args', 'companion.lateNightCare 必须为布尔值。', true) };
          }
          safeCompanion.lateNightCare = rawPatch.companion.lateNightCare;
        }
        if (rawPatch.companion.focusCare !== undefined) {
          if (typeof rawPatch.companion.focusCare !== 'boolean') {
            return { ok: false, outcome: blockedOutcome('invalid_args', 'companion.focusCare 必须为布尔值。', true) };
          }
          safeCompanion.focusCare = rawPatch.companion.focusCare;
        }
        if (Object.keys(safeCompanion).length > 0) safePatch.companion = safeCompanion;
      }
      if (isPlainRecord(rawPatch.schedule)) {
        const safeSchedule: Record<string, unknown> = {};
        if (rawPatch.schedule.startOfWeek === 0 || rawPatch.schedule.startOfWeek === 1) {
          safeSchedule.startOfWeek = rawPatch.schedule.startOfWeek;
        }
        for (const hourKey of ['startHour', 'endHour'] as const) {
          const val = rawPatch.schedule[hourKey];
          if (val !== undefined) {
            if (typeof val !== 'number' || !Number.isFinite(val)) {
              return {
                ok: false,
                outcome: blockedOutcome('invalid_args', `schedule.${hourKey} 必须为有效数字。`, true),
              };
            }
            safeSchedule[hourKey] = clampIntRange(val, 0, hourKey === 'endHour' ? 24 : 23);
          }
        }
        if (rawPatch.schedule.timeFormat === '12h' || rawPatch.schedule.timeFormat === '24h') {
          safeSchedule.timeFormat = rawPatch.schedule.timeFormat;
        }
        if (
          rawPatch.schedule.dateFormat === 'YYYY-MM-DD'
          || rawPatch.schedule.dateFormat === 'YYYY年MM月DD日'
          || rawPatch.schedule.dateFormat === 'MM/DD/YYYY'
          || rawPatch.schedule.dateFormat === 'DD.MM.YYYY'
        ) {
          safeSchedule.dateFormat = rawPatch.schedule.dateFormat;
        }
        if (
          rawPatch.schedule.dateSeparator === '-'
          || rawPatch.schedule.dateSeparator === '/'
          || rawPatch.schedule.dateSeparator === '.'
        ) {
          safeSchedule.dateSeparator = rawPatch.schedule.dateSeparator;
        }
        if (rawPatch.schedule.dayStartHour !== undefined) {
          const rawHour =
            typeof rawPatch.schedule.dayStartHour === 'number'
              ? rawPatch.schedule.dayStartHour
              : Number(rawPatch.schedule.dayStartHour);
          if (!Number.isFinite(rawHour)) {
            return {
              ok: false,
              outcome: blockedOutcome('invalid_args', 'schedule.dayStartHour 必须为有效数字。', true),
            };
          }
          safeSchedule.dayStartHour = normalizeDayStartHour(rawHour);
        }
        if (Object.keys(safeSchedule).length > 0) safePatch.schedule = safeSchedule;
      }
      if (isPlainRecord(rawPatch.focus)) {
        const safeFocus: Record<string, unknown> = { ...rawPatch.focus };
        if (safeFocus.defaultDuration !== undefined) {
          if (typeof safeFocus.defaultDuration !== 'number' || !Number.isFinite(safeFocus.defaultDuration)) {
            return {
              ok: false,
              outcome: blockedOutcome('invalid_args', 'focus.defaultDuration 必须为有效数字。', true),
            };
          }
          safeFocus.defaultDuration = clampIntRange(safeFocus.defaultDuration, 1, 360);
        }
        if (isPlainRecord(safeFocus.sounds)) {
          const safeSounds: Record<string, unknown> = { ...safeFocus.sounds };
          if (safeSounds.volume !== undefined) {
            if (typeof safeSounds.volume !== 'number' || !Number.isFinite(safeSounds.volume)) {
              return {
                ok: false,
                outcome: blockedOutcome('invalid_args', 'focus.sounds.volume 必须为有效数字。', true),
              };
            }
            safeSounds.volume = clampIntRange(safeSounds.volume, 0, 100);
          }
          safeFocus.sounds = safeSounds;
        }
        if (isPlainRecord(safeFocus.pomodoro)) {
          const safePomodoro: Record<string, unknown> = {};
          const rawPomodoro = safeFocus.pomodoro;
          if (typeof rawPomodoro.enabled === 'boolean') safePomodoro.enabled = rawPomodoro.enabled;
          if (typeof rawPomodoro.autoStartNext === 'boolean') safePomodoro.autoStartNext = rawPomodoro.autoStartNext;
          const bounds: Record<string, [number, number]> = {
            rounds: [1, 12],
            shortBreakMinutes: [1, 60],
            longBreakMinutes: [0, 60],
            sets: [0, 12],
          };
          for (const [key, [min, max]] of Object.entries(bounds)) {
            const val = rawPomodoro[key];
            if (val !== undefined) {
              if (typeof val !== 'number' || !Number.isFinite(val)) {
                return {
                  ok: false,
                  outcome: blockedOutcome('invalid_args', `focus.pomodoro.${key} 必须为有效数字。`, true),
                };
              }
              safePomodoro[key] = clampIntRange(val, min, max);
            }
          }
          safeFocus.pomodoro = safePomodoro;
        }
        safePatch.focus = safeFocus;
      }
      if (isPlainRecord(rawPatch.notifications)) {
        const safeNotifications: Record<string, unknown> = { ...rawPatch.notifications };
        if (isPlainRecord(safeNotifications.focusReminder)) {
          const safeReminder: Record<string, unknown> = { ...safeNotifications.focusReminder };
          if (safeReminder.interval !== undefined) {
            if (typeof safeReminder.interval !== 'number' || !Number.isFinite(safeReminder.interval)) {
              return {
                ok: false,
                outcome: blockedOutcome('invalid_args', 'notifications.focusReminder.interval 必须为有效数字。', true),
              };
            }
            safeReminder.interval = clampIntRange(safeReminder.interval, 1, 480);
          }
          safeNotifications.focusReminder = safeReminder;
        }
        safePatch.notifications = safeNotifications;
      }
      if (isPlainRecord(rawPatch.interface)) {
        const safeInterface: Record<string, unknown> = {};
        const rawIf = rawPatch.interface;
        if (
          rawIf.colorModePref === 'system'
          || rawIf.colorModePref === 'light'
          || rawIf.colorModePref === 'dark'
          || rawIf.colorModePref === 'schedule'
        ) {
          safeInterface.colorModePref = rawIf.colorModePref;
        }
        if (typeof rawIf.themeAccent === 'string') safeInterface.themeAccent = rawIf.themeAccent;
        if (typeof rawIf.themeTimeAuto === 'boolean') safeInterface.themeTimeAuto = rawIf.themeTimeAuto;
        if (typeof rawIf.showSplashScreen === 'boolean') safeInterface.showSplashScreen = rawIf.showSplashScreen;
        if (typeof rawIf.buttonSfxEnabled === 'boolean') safeInterface.buttonSfxEnabled = rawIf.buttonSfxEnabled;
        if (rawIf.closeAction === 'ask' || rawIf.closeAction === 'quit' || rawIf.closeAction === 'tray') {
          safeInterface.closeAction = rawIf.closeAction;
        }
        if (typeof rawIf.uiZoomFactor === 'number' && Number.isFinite(rawIf.uiZoomFactor)) {
          safeInterface.uiZoomFactor = Math.min(2, Math.max(0.5, rawIf.uiZoomFactor));
        }
        if (Object.keys(safeInterface).length > 0) safePatch.interface = safeInterface;
      }
      if (isPlainRecord(rawPatch.diet) && rawPatch.diet.dailyWaterGoal !== undefined) {
        if (typeof rawPatch.diet.dailyWaterGoal !== 'number' || !Number.isFinite(rawPatch.diet.dailyWaterGoal)) {
          return {
            ok: false,
            outcome: blockedOutcome('invalid_args', 'diet.dailyWaterGoal 必须为有效数字。', true),
          };
        }
        safePatch.diet = { dailyWaterGoal: Math.max(100, Math.round(rawPatch.diet.dailyWaterGoal)) };
      }
      if (isPlainRecord(rawPatch.dailySummary) && isPlainRecord(rawPatch.dailySummary.sections)) {
        safePatch.dailySummary = { sections: rawPatch.dailySummary.sections };
      }
      if (isPlainRecord(rawPatch.ai)) {
        const safeAi: Record<string, unknown> = {};
        if (typeof rawPatch.ai.enableStreaming === 'boolean') safeAi.enableStreaming = rawPatch.ai.enableStreaming;
        if (typeof rawPatch.ai.allowWellnessWrites === 'boolean') safeAi.allowWellnessWrites = rawPatch.ai.allowWellnessWrites;
        if (typeof rawPatch.ai.replyLength === 'string') safeAi.replyLength = rawPatch.ai.replyLength;
        if (isPlainRecord(rawPatch.ai.weeklyReflectionSchedule)) safeAi.weeklyReflectionSchedule = rawPatch.ai.weeklyReflectionSchedule;
        if (Object.keys(safeAi).length > 0) safePatch.ai = safeAi;
      }

      if (Object.keys(safePatch).length === 0) {
        return {
          ok: false,
          outcome: blockedOutcome('invalid_args', '未包含受支持的公开设置字段。', true),
        };
      }

      const sectionNames = Object.keys(safePatch).map(
        (section) => PUBLIC_SETTINGS_SECTION_LABELS[section] ?? '应用设置',
      );
      const wellnessToggle =
        isPlainRecord(safePatch.ai) && typeof safePatch.ai.allowWellnessWrites === 'boolean'
          ? safePatch.ai.allowWellnessWrites
          : undefined;
      const isOnlyWellnessToggle =
        wellnessToggle !== undefined
        && Object.keys(safePatch).length === 1
        && Object.keys(safePatch.ai as Record<string, unknown>).length === 1;
      const planLabel = isOnlyWellnessToggle ? '更改健康数据写入权限' : '更新公开设置';
      const planSummary = isOnlyWellnessToggle
        ? `${wellnessToggle ? '开启' : '关闭'}「允许助手自动记录睡眠、饮食、饮水等健康数据」权限`
        : `更新公开应用设置（${sectionNames.join('、')}）`;
      const doneSummary = isOnlyWellnessToggle
        ? `已${wellnessToggle ? '开启' : '关闭'}「允许助手自动记录睡眠、饮食、饮水等健康数据」权限`
        : `已更新公开应用设置（${sectionNames.join('、')}）`;
      return {
        ok: true,
        plan: {
          versionRefs: [],
          targetCount: 1,
          label: planLabel,
          summary: planSummary,
          mutate: (draft) => {
            const currentSettings = (draft.settings ?? {}) as Record<string, unknown>;
            const previousPatch: Record<string, unknown> = {};
            for (const [section, sectionValues] of Object.entries(safePatch)) {
              if (isPlainRecord(sectionValues)) {
                const currentSection = isPlainRecord(currentSettings[section])
                  ? (currentSettings[section] as Record<string, unknown>)
                  : {};
                const prevSection: Record<string, unknown> = {};
                for (const key of Object.keys(sectionValues)) {
                  prevSection[key] =
                    currentSection[key] === undefined
                      ? null
                      : structuredClone(currentSection[key]);
                }
                previousPatch[section] = prevSection;
              } else {
                previousPatch[section] =
                  currentSettings[section] === undefined
                    ? null
                    : structuredClone(currentSettings[section]);
              }
            }
            const merged = mergeSettingsPatch(draft.settings ?? {}, safePatch as AppSettingsPatch);
            draft.settings = merged;
            return {
              changedKeys: ['settings'],
              data: { updatedSections: Object.keys(safePatch), settings: projectPublicSettings(merged) },
              summary: doneSummary,
              undoToken: JSON.stringify({
                kind: 'patch-restore',
                domain: 'settings',
                previousPatch,
              }),
              mutatedCollections: ['settings'],
            };
          },
        },
      };
    },
  });

  // ── 6. Explicit Tier C Hard-Blocked Guard Tools ───────────────────────────

  const tierCGuardTools: AgentRegisteredTool[] = [
    createTierCGuardTool('records.hard_delete', '永久硬删除记录（Tier C 永久禁用）'),
    createTierCGuardTool('system.clear_all', '清空全库数据（Tier C 永久禁用）'),
    createTierCGuardTool('settings.api_key', '修改模型 API Key / 密钥配置（Tier C 永久禁用）'),
    createTierCGuardTool('settings.privacy', '修改隐私与数据外发开关（Tier C 永久禁用）'),
  ];

  return [
    taskCreateTool,
    taskUpdateFieldsTool,
    taskMarkStatusTool,
    taskSoftDeleteTool,
    taskRestoreTool,
    taskOccurrenceUpsertTool,
    tasksBatchRescheduleTool,
    tasksBatchUpdateTool,
    sleepUpsertTool,
    sleepBatchUpsertTool,
    sleepSoftDeleteTool,
    dietCreateTool,
    dietUpdateTool,
    dietSoftDeleteTool,
    dietFavoriteUpsertTool,
    dietFavoriteSoftDeleteTool,
    waterSetAmountTool,
    waterSoftDeleteIntakeTool,
    waterSetGoalTool,
    waterRestoreIntakeTool,
    habitCreateTool,
    habitUpdateTool,
    habitCheckInTool,
    habitArchiveTool,
    habitRecordSoftDeleteTool,
    focusLogCreateTool,
    focusLogReplaceTool,
    focusLogDeleteTool,
    focusLogRestoreTool,
    journalAppendDailySummaryTool,
    journalReplaceDayTool,
    journalUpdateMetaTool,
    weeklyReviewAppendTool,
    weeklyReviewReplaceTool,
    weeklyReviewSoftDeleteTool,
    reflectionLetterGenerateOrSaveTool,
    reflectionLetterActTool,
    reflectionLetterSoftDeleteTool,
    courseUpsertTool,
    courseSoftDeleteTool,
    courseSetExceptionTool,
    courseExceptionSoftDeleteTool,
    semesterUpsertTool,
    semesterSoftDeleteTool,
    countdownUpsertTool,
    countdownSoftDeleteTool,
    progressLogTool,
    taskProgressSetStatusTool,
    taskProgressSoftDeleteTool,
    settingsUpdatePublicTool,
    ...tierCGuardTools,
  ];
};
