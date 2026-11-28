import {
  updateTaskFields as defaultUpdateTaskFields,
  restoreDeletedTask as defaultRestoreDeletedTask,
  softDeleteTask as defaultSoftDeleteTask,
  saveTask as defaultSaveTask,
  type UpdateTaskFieldsPatch,
} from '../commands/tasks';
import {
  applyTaskProgress as defaultApplyTaskProgress,
  softDeleteProgressRecord as defaultSoftDeleteProgressRecord,
} from '../commands/taskProgress';
import {
  saveCourse as defaultSaveCourse,
  softDeleteCourse as defaultSoftDeleteCourse,
  saveSemesterConfig as defaultSaveSemesterConfig,
  softDeleteSemester as defaultSoftDeleteSemester,
  getCurrentSemester as defaultGetCurrentSemester,
  saveCourseException as defaultSaveCourseException,
  softDeleteCourseException as defaultSoftDeleteCourseException,
} from '../commands/calendar';
import {
  saveCountdown as defaultSaveCountdown,
  deleteCountdown as defaultDeleteCountdown,
} from '../commands/countdowns';
import { v4 as uuidv4 } from 'uuid';
import {
  appendDailySummaryDraft as defaultAppendDailySummaryDraft,
  confirmWeeklyReviewDraft as defaultConfirmWeeklyReviewDraft,
  confirmTaskCandidate as defaultConfirmTaskCandidate,
  confirmSleepCandidate as defaultConfirmSleepCandidate,
  confirmDietCandidate as defaultConfirmDietCandidate,
  confirmHabitRecordCandidate as defaultConfirmHabitRecordCandidate,
  confirmHabitCandidate as defaultConfirmHabitCandidate,
  confirmFocusCandidate as defaultConfirmFocusCandidate,
  confirmCourseException as defaultConfirmCourseException,
} from '../commands/aiAssistant';
import {
  upsertHabitRecord as defaultUpsertHabitRecord,
  softDeleteHabitRecord as defaultSoftDeleteHabitRecord,
  saveHabit as defaultSaveHabit,
  archiveHabit as defaultArchiveHabit,
} from '../commands/habits';
import {
  addFocusSession as defaultAddFocusSession,
  deleteFocusSession as defaultDeleteFocusSession,
  restoreFocusSessions as defaultRestoreFocusSessions,
} from '../commands/focus';
import {
  saveSleepRecord as defaultSaveSleepRecord,
  softDeleteSleepRecord as defaultSoftDeleteSleepRecord,
  saveDietRecord as defaultSaveDietRecord,
  softDeleteDietRecord as defaultSoftDeleteDietRecord,
  addWaterIntake as defaultAddWaterIntake,
  softDeleteWaterIntake as defaultSoftDeleteWaterIntake,
  restoreWaterIntake as defaultRestoreWaterIntake,
} from '../commands/wellness';
import { upsertJournalEntry as defaultUpsertJournalEntry } from '../commands/journals';
import {
  saveWeeklyReview as defaultSaveWeeklyReview,
  softDeleteWeeklyReview as defaultSoftDeleteWeeklyReview,
} from '../commands/weeklyReviews';
import { getAIActionDefinition } from '../shared/ai/actionRegistry';
import { normalizeDateRange } from '../shared/ai/dateRangePhraseLexicon';
import { decideAIActionExecutionMode } from './aiActionRiskPolicy';
import { taskRepository } from '../repositories/taskRepository';
import { journalRepository } from '../repositories/journalRepository';
import { weeklyReviewRepository } from '../repositories/weeklyReviewRepository';
import { wellnessRepository } from '../repositories/wellnessRepository';
import { habitRepository } from '../repositories/habitRepository';
import { focusRepository } from '../repositories/focusRepository';
import { calendarRepository } from '../repositories/calendarRepository';
import { countdownRepository } from '../repositories/countdownRepository';
import { progressRepository } from '../repositories/progressRepository';
import type {
  Countdown,
  Course,
  CourseSchedule,
  DietRecord,
  FocusLog,
  Habit,
  HabitRecord,
  ProgressRecord,
  Semester,
  SleepRecord,
  Task,
  WaterIntake,
  WeeklyReview,
} from '../types';
import type {
  AIActionExecution,
  AIActionProposal,
  AIAssistantDietCandidate,
  AIAssistantFocusCandidate,
  AIAssistantHabitCandidate,
  AIAssistantSleepCandidate,
  AIAssistantTaskCandidate,
} from '../types/ai';

export interface ExecuteAIActionProposalInput {
  proposal: AIActionProposal;
  activeDate: string;
  weekRange: { start: string; end: string };
  executor: AIActionExecution['executor'];
  nowIso?: string;
}

export interface ExecuteAIActionProposalResult {
  proposal: AIActionProposal;
  execution: AIActionExecution;
}

export interface UndoAIActionExecutionOptions {
  nowIso?: string;
}

interface TaskUndoPayload {
  kind: 'task.updateFields';
  taskId: string;
  previousFields: UpdateTaskFieldsPatch;
  nextFields: UpdateTaskFieldsPatch;
  /** 周期字段（dateMode/recurringRule）变更前的旧值，仅在补丁携带时出现。 */
  previousRecurringFields?: AIActionTaskRecurringFields | null;
}

interface DailySummaryUndoPayload {
  kind: 'journal.appendDailySummary';
  date: string;
  previousLifeLog: string;
  previousShowInLibrary?: boolean;
  appendText: string;
}

interface WeeklyReviewUndoPayload {
  kind: 'weeklyReview.append';
  startDate: string;
  endDate: string;
  previousReview: WeeklyReview | null;
  createdReviewId: string;
}

export type AIActionDomain =
  | 'task'
  | 'focusLog'
  | 'habit'
  | 'habitRecord'
  | 'sleep'
  | 'diet'
  | 'water'
  | 'journal'
  | 'weeklyReview'
  | 'course'
  | 'courseException'
  | 'semester'
  | 'countdown'
  | 'progress';

export interface SnapshotRestoreUndoPayload {
  kind: 'snapshot-restore';
  domain: AIActionDomain;
  record: Record<string, unknown>;
}

export interface CreateRollbackUndoPayload {
  kind: 'create-rollback';
  domain: AIActionDomain;
  recordId: string;
  context?: Record<string, unknown>;
}

type AIActionUndoPayload =
  | TaskUndoPayload
  | DailySummaryUndoPayload
  | WeeklyReviewUndoPayload
  | SnapshotRestoreUndoPayload
  | CreateRollbackUndoPayload;

export interface AIActionExecutorDeps {
  taskRepo?: Pick<typeof taskRepository, 'findById'>;
  taskCommands?: {
    updateTaskFields: typeof defaultUpdateTaskFields;
    restoreDeletedTask: typeof defaultRestoreDeletedTask;
    softDeleteTask: typeof defaultSoftDeleteTask;
    saveTask: typeof defaultSaveTask;
  };
  progressCommands?: {
    applyTaskProgress: typeof defaultApplyTaskProgress;
    softDeleteProgressRecord: typeof defaultSoftDeleteProgressRecord;
  };
  calendarRepo?: Pick<typeof calendarRepository, 'readCourses' | 'readSemesters'>;
  calendarCommands?: {
    saveCourse: typeof defaultSaveCourse;
    softDeleteCourse: typeof defaultSoftDeleteCourse;
    saveSemesterConfig: typeof defaultSaveSemesterConfig;
    softDeleteSemester: typeof defaultSoftDeleteSemester;
    getCurrentSemester: typeof defaultGetCurrentSemester;
    saveCourseException: typeof defaultSaveCourseException;
    softDeleteCourseException: typeof defaultSoftDeleteCourseException;
  };
  countdownRepo?: Pick<typeof countdownRepository, 'readAll'>;
  countdownCommands?: {
    saveCountdown: typeof defaultSaveCountdown;
    deleteCountdown: typeof defaultDeleteCountdown;
  };
  journalRepo?: Pick<typeof journalRepository, 'readAll'>;
  journalCommands?: {
    upsertJournalEntry: typeof defaultUpsertJournalEntry;
  };
  weeklyReviewRepo?: Pick<typeof weeklyReviewRepository, 'readAll'>;
  weeklyReviewCommands?: {
    saveWeeklyReview: typeof defaultSaveWeeklyReview;
    softDeleteWeeklyReview: typeof defaultSoftDeleteWeeklyReview;
  };
  aiAssistantCommands?: {
    appendDailySummaryDraft: typeof defaultAppendDailySummaryDraft;
    confirmWeeklyReviewDraft: typeof defaultConfirmWeeklyReviewDraft;
    confirmTaskCandidate: typeof defaultConfirmTaskCandidate;
    confirmSleepCandidate: typeof defaultConfirmSleepCandidate;
    confirmDietCandidate: typeof defaultConfirmDietCandidate;
    confirmHabitRecordCandidate: typeof defaultConfirmHabitRecordCandidate;
    confirmHabitCandidate: typeof defaultConfirmHabitCandidate;
    confirmFocusCandidate: typeof defaultConfirmFocusCandidate;
    confirmCourseException: typeof defaultConfirmCourseException;
  };
  habitRepo?: Pick<typeof habitRepository, 'readHabits' | 'readHabitRecords'>;
  habitCommands?: {
    upsertHabitRecord: typeof defaultUpsertHabitRecord;
    softDeleteHabitRecord: typeof defaultSoftDeleteHabitRecord;
    saveHabit: typeof defaultSaveHabit;
    archiveHabit: typeof defaultArchiveHabit;
  };
  focusRepo?: Pick<typeof focusRepository, 'readAll'>;
  focusCommands?: {
    addFocusSession: typeof defaultAddFocusSession;
    deleteFocusSession: typeof defaultDeleteFocusSession;
    restoreFocusSessions: typeof defaultRestoreFocusSessions;
  };
  wellnessRepo?: Pick<
    typeof wellnessRepository,
    'readSleepRecords' | 'readDietRecords' | 'readWaterRecords'
  >;
  wellnessCommands?: {
    saveSleepRecord: typeof defaultSaveSleepRecord;
    softDeleteSleepRecord: typeof defaultSoftDeleteSleepRecord;
    saveDietRecord: typeof defaultSaveDietRecord;
    softDeleteDietRecord: typeof defaultSoftDeleteDietRecord;
    addWaterIntake: typeof defaultAddWaterIntake;
    softDeleteWaterIntake: typeof defaultSoftDeleteWaterIntake;
    restoreWaterIntake: typeof defaultRestoreWaterIntake;
  };
  createRecordId?: () => string;
  createId?: () => string;
}

export interface AIActionExecutor {
  executeAIActionProposal: (
    input: ExecuteAIActionProposalInput,
  ) => Promise<ExecuteAIActionProposalResult>;
  undoAIActionExecution: (
    execution: AIActionExecution,
    options?: UndoAIActionExecutionOptions,
  ) => Promise<AIActionExecution>;
}

const TASK_PATCH_KEYS = [
  'title',
  'description',
  'planDate',
  'estimatedTime',
  'startTime',
  'endTime',
  'color',
  'scene',
  'quadrant',
  'status',
] satisfies Array<keyof UpdateTaskFieldsPatch>;

// 契约导出：actionRegistry.test.ts 用它校验注册表 changes schema ⊆ 执行白名单。
export const AI_ACTION_TASK_PATCH_KEYS: readonly string[] = TASK_PATCH_KEYS;

// 周期任务字段（能力#6）：UpdateTaskFieldsPatch 未含这两个字段（commands/tasks
// 属命令层合同），executor 在 patch 之外单独读写，undo 载荷单独携带旧值。
interface AIActionTaskRecurringFields {
  dateMode?: Task['dateMode'];
  recurringRule?: Task['recurringRule'];
}

const RECURRING_FIELD_KEYS = ['dateMode', 'recurringRule'] as const;

// 契约导出：周期字段经 saveTask 单独读写（不在 UpdateTaskFieldsPatch 内）。
export const AI_ACTION_TASK_RECURRING_KEYS: readonly string[] = RECURRING_FIELD_KEYS;

const hasRecurringFields = (fields: AIActionTaskRecurringFields): boolean =>
  fields.dateMode !== undefined || fields.recurringRule !== undefined;

const extractTaskRecurringFields = (
  changes: Record<string, unknown>,
): AIActionTaskRecurringFields => {
  const fields: AIActionTaskRecurringFields = {};
  for (const key of RECURRING_FIELD_KEYS) {
    if (key in changes) {
      (fields as Record<string, unknown>)[key] = changes[key];
    }
  }
  return fields;
};

const readOptionalRecurringFields = (
  args: Record<string, unknown>,
): AIActionTaskRecurringFields => {
  const fields: AIActionTaskRecurringFields = {};
  const dateMode = readOptionalString(args, 'dateMode');
  if ('dateMode' in args) {
    fields.dateMode = (dateMode ?? undefined) as Task['dateMode'];
  }
  if ('recurringRule' in args) {
    fields.recurringRule = args.recurringRule as Task['recurringRule'];
  }
  return fields;
};

const pickPreviousRecurringFields = (
  task: Task,
  fields: AIActionTaskRecurringFields,
): AIActionTaskRecurringFields => {
  const previous: AIActionTaskRecurringFields = {};
  if ('dateMode' in fields) {
    previous.dateMode = task.dateMode;
  }
  if ('recurringRule' in fields) {
    previous.recurringRule = task.recurringRule;
  }
  return previous;
};

// 周期字段写入/还原都按「补丁携带该键」语义：显式写入 undefined 以清除旧值。
const mergeRecurringFields = (
  task: Task,
  fields: AIActionTaskRecurringFields,
): Task => ({
  ...task,
  ...('dateMode' in fields ? { dateMode: fields.dateMode } : {}),
  ...('recurringRule' in fields ? { recurringRule: fields.recurringRule } : {}),
});

const asRecord = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('AI action arguments must be an object');
  }

  return value as Record<string, unknown>;
};

const readRequiredString = (
  record: Record<string, unknown>,
  key: string,
): string => {
  const value = record[key];
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error(`AI action argument "${key}" is required`);
  }

  return value.trim();
};

const readOptionalString = (
  record: Record<string, unknown>,
  key: string,
): string | undefined => {
  const value = record[key];
  return typeof value === 'string' && value.trim()
    ? value.trim()
    : undefined;
};

const readOptionalNumber = (
  record: Record<string, unknown>,
  key: string,
): number | undefined => {
  const value = record[key];
  return typeof value === 'number' && Number.isFinite(value)
    ? value
    : undefined;
};

// 能力#3：habit.create 工具参数按候选合同的宽容规则归一化（对齐
// src/shared/ai/schemas.ts normalizeHabitCandidate 的映射口径；
// 该函数为 schemas 模块私有，无法直接导入，故按同一规则内联）。
const HABIT_CANDIDATE_TYPES: readonly AIAssistantHabitCandidate['type'][] = [
  'count',
  'boolean',
  'time',
];

const HABIT_CANDIDATE_TIME_OF_DAY: readonly NonNullable<AIAssistantHabitCandidate['timeOfDay']>[] = [
  'morning',
  'afternoon',
  'evening',
  'any',
];

const HABIT_CANDIDATE_FREQUENCY_TYPES: readonly AIAssistantHabitCandidate['frequency']['type'][] = [
  'daily',
  'weekly',
  'monthly',
  'custom',
];

const buildHabitCandidateFromToolArgs = (
  args: Record<string, unknown>,
  base: Pick<AIAssistantHabitCandidate, 'title' | 'goal' | 'unit'>,
): AIAssistantHabitCandidate => {
  const rawType = typeof args.type === 'string' ? args.type : '';
  const type = HABIT_CANDIDATE_TYPES.includes(rawType as AIAssistantHabitCandidate['type'])
    ? rawType as AIAssistantHabitCandidate['type']
    : 'count';

  const frequencyValue = typeof args.frequency === 'object' && args.frequency !== null && !Array.isArray(args.frequency)
    ? args.frequency as Record<string, unknown>
    : undefined;
  const rawFrequencyType = typeof frequencyValue?.type === 'string' ? frequencyValue.type : '';
  const frequencyType = HABIT_CANDIDATE_FREQUENCY_TYPES.includes(
    rawFrequencyType as AIAssistantHabitCandidate['frequency']['type'],
  )
    ? rawFrequencyType as AIAssistantHabitCandidate['frequency']['type']
    : 'daily';

  const days = Array.isArray(frequencyValue?.days)
    ? frequencyValue.days.filter(
      (day): day is number => typeof day === 'number' && Number.isInteger(day) && day >= 0,
    )
    : [];
  const interval = typeof frequencyValue?.interval === 'number'
    && Number.isInteger(frequencyValue.interval)
    && frequencyValue.interval > 0
    ? frequencyValue.interval
    : undefined;

  // weekly/monthly 缺 days、custom 缺 interval 时回退每日（宽容归一化，不抛错）。
  const frequency: AIAssistantHabitCandidate['frequency'] =
    (frequencyType === 'weekly' || frequencyType === 'monthly') && days.length > 0
      ? { type: frequencyType, days }
      : frequencyType === 'custom' && interval !== undefined
        ? { type: 'custom', interval }
        : { type: 'daily' };

  const rawTimeOfDay = typeof args.timeOfDay === 'string' ? args.timeOfDay : '';
  const timeOfDay = HABIT_CANDIDATE_TIME_OF_DAY.includes(
    rawTimeOfDay as NonNullable<AIAssistantHabitCandidate['timeOfDay']>,
  )
    ? rawTimeOfDay as NonNullable<AIAssistantHabitCandidate['timeOfDay']>
    : undefined;

  return {
    ...base,
    type,
    frequency,
    ...(timeOfDay ? { timeOfDay } : {}),
  };
};

const extractTaskPatch = (
  changes: Record<string, unknown>,
): UpdateTaskFieldsPatch => {
  const patch: UpdateTaskFieldsPatch = {};

  for (const key of TASK_PATCH_KEYS) {
    if (key in changes) {
      (patch as Record<string, unknown>)[key] = changes[key];
    }
  }

  return patch;
};

const pickPreviousTaskFields = (
  task: Task,
  patch: UpdateTaskFieldsPatch,
): UpdateTaskFieldsPatch => {
  const previous: UpdateTaskFieldsPatch = {};

  for (const key of TASK_PATCH_KEYS) {
    if (key in patch) {
      (previous as Record<string, unknown>)[key] = task[key];
    }
  }

  return previous;
};

const hasPatchFields = (patch: UpdateTaskFieldsPatch): boolean =>
  Object.keys(patch).length > 0;

const appendTextBlock = (
  existingText: string | undefined,
  appendText: string,
): string => {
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

const getActiveWeeklyReview = (
  reviews: WeeklyReview[],
  weekRange: { start: string; end: string },
): WeeklyReview | null =>
  reviews.find((review) =>
    !review.deletedAt
    && review.startDate === weekRange.start
    && review.endDate === weekRange.end) ?? null;

const createExecution = (
  input: ExecuteAIActionProposalInput,
  createId: () => string,
  resultSummary: string,
  undoPayload: AIActionUndoPayload,
): AIActionExecution => ({
  id: createId(),
  proposalId: input.proposal.id,
  executedAt: input.nowIso ?? new Date().toISOString(),
  executor: input.executor,
  commandName: input.proposal.toolName,
  resultSummary,
  undoAvailable: true,
  undoPayload,
});

// M7（2026-10-28 高危速修）→ 阶段 2（统一工具合同）：撤销能力信号由工具合同
// 声明派生（undo.available）。此前风险裁决调用点三处硬编码 undoAvailable:true，
// 使「自动执行仅限可撤销」防线恒真形同虚设；当前全部非 blocked 工具的执行分支
// （含经 executeTaskPatch 的任务分支）都在构造执行记录时携带 undoPayload，
// 合同声明与实现一一对应，新增执行分支时须同步合同 undo 声明。
export const isAIActionToolUndoable = (toolName: string): boolean =>
  getAIActionDefinition(toolName)?.undo.available === true;

const assertExecutableProposal = (proposal: AIActionProposal): void => {
  if (proposal.executionMode === 'blocked' || proposal.riskLevel === 'blocked') {
    throw new Error('Blocked AI action cannot be executed');
  }

  if (!getAIActionDefinition(proposal.toolName)) {
    throw new Error(`Unsupported AI action tool: ${proposal.toolName}`);
  }

  // M7 确认时复验：手动确认路径此前不复跑参数校验与风险裁决，旧提案跨天或规则
  // 演进后仍按构建时刻的裁决执行。执行前按当前规则复验，blocked 拒绝执行；
  // confirm 语义已由调用方满足（用户确认 / 自动链路在途裁决），不再二次拦截。
  const recheck = decideAIActionExecutionMode(proposal, {
    undoAvailable: isAIActionToolUndoable(proposal.toolName),
  });
  if (recheck.executionMode === 'blocked') {
    throw new Error(`执行前复验未通过：${recheck.reason}`);
  }
};

export const createAIActionExecutor = (
  deps: AIActionExecutorDeps = {},
): AIActionExecutor => {
  const taskRepo = deps.taskRepo ?? taskRepository;
  const taskCommands = deps.taskCommands ?? {
    updateTaskFields: defaultUpdateTaskFields,
    restoreDeletedTask: defaultRestoreDeletedTask,
    softDeleteTask: defaultSoftDeleteTask,
    saveTask: defaultSaveTask,
  };
  const progressCommands = deps.progressCommands ?? {
    applyTaskProgress: defaultApplyTaskProgress,
    softDeleteProgressRecord: defaultSoftDeleteProgressRecord,
  };
  const calendarRepo = deps.calendarRepo ?? calendarRepository;
  const calendarCommands = deps.calendarCommands ?? {
    saveCourse: defaultSaveCourse,
    softDeleteCourse: defaultSoftDeleteCourse,
    saveSemesterConfig: defaultSaveSemesterConfig,
    softDeleteSemester: defaultSoftDeleteSemester,
    getCurrentSemester: defaultGetCurrentSemester,
    saveCourseException: defaultSaveCourseException,
    softDeleteCourseException: defaultSoftDeleteCourseException,
  };
  const countdownRepo = deps.countdownRepo ?? countdownRepository;
  const countdownCommands = deps.countdownCommands ?? {
    saveCountdown: defaultSaveCountdown,
    deleteCountdown: defaultDeleteCountdown,
  };
  const createRecordId = deps.createRecordId ?? uuidv4;
  const journalRepo = deps.journalRepo ?? journalRepository;
  const journalCommands = deps.journalCommands ?? {
    upsertJournalEntry: defaultUpsertJournalEntry,
  };
  const weeklyReviewRepo = deps.weeklyReviewRepo ?? weeklyReviewRepository;
  const weeklyReviewCommands = deps.weeklyReviewCommands ?? {
    saveWeeklyReview: defaultSaveWeeklyReview,
    softDeleteWeeklyReview: defaultSoftDeleteWeeklyReview,
  };
  const aiAssistantCommands = deps.aiAssistantCommands ?? {
    appendDailySummaryDraft: defaultAppendDailySummaryDraft,
    confirmWeeklyReviewDraft: defaultConfirmWeeklyReviewDraft,
    confirmTaskCandidate: defaultConfirmTaskCandidate,
    confirmSleepCandidate: defaultConfirmSleepCandidate,
    confirmDietCandidate: defaultConfirmDietCandidate,
    confirmHabitRecordCandidate: defaultConfirmHabitRecordCandidate,
    confirmHabitCandidate: defaultConfirmHabitCandidate,
    confirmFocusCandidate: defaultConfirmFocusCandidate,
    confirmCourseException: defaultConfirmCourseException,
  };
  const habitRepo = deps.habitRepo ?? habitRepository;
  const habitCommands = deps.habitCommands ?? {
    upsertHabitRecord: defaultUpsertHabitRecord,
    softDeleteHabitRecord: defaultSoftDeleteHabitRecord,
    saveHabit: defaultSaveHabit,
    archiveHabit: defaultArchiveHabit,
  };
  const focusRepo = deps.focusRepo ?? focusRepository;
  const focusCommands = deps.focusCommands ?? {
    addFocusSession: defaultAddFocusSession,
    deleteFocusSession: defaultDeleteFocusSession,
    restoreFocusSessions: defaultRestoreFocusSessions,
  };
  const wellnessRepo = deps.wellnessRepo ?? wellnessRepository;
  const wellnessCommands = deps.wellnessCommands ?? {
    saveSleepRecord: defaultSaveSleepRecord,
    softDeleteSleepRecord: defaultSoftDeleteSleepRecord,
    saveDietRecord: defaultSaveDietRecord,
    softDeleteDietRecord: defaultSoftDeleteDietRecord,
    addWaterIntake: defaultAddWaterIntake,
    softDeleteWaterIntake: defaultSoftDeleteWaterIntake,
    restoreWaterIntake: defaultRestoreWaterIntake,
  };
  const createId = deps.createId ?? (() =>
    `execution:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`);

  const executeTaskPatch = async (
    input: ExecuteAIActionProposalInput,
    taskId: string,
    patch: UpdateTaskFieldsPatch,
    resultSummary: string,
    recurringFields?: AIActionTaskRecurringFields,
  ): Promise<ExecuteAIActionProposalResult> => {
    if (!hasPatchFields(patch) && !(recurringFields && hasRecurringFields(recurringFields))) {
      throw new Error('AI task action patch is empty');
    }

    const previousTask = await taskRepo.findById(taskId);
    if (!previousTask) {
      throw new Error(`Task not found for AI action: ${taskId}`);
    }

    const nowIso = input.nowIso ?? new Date().toISOString();
    if (hasPatchFields(patch)) {
      await taskCommands.updateTaskFields(taskId, patch, input.nowIso);
    }

    if (recurringFields && hasRecurringFields(recurringFields)) {
      // 周期字段不在 UpdateTaskFieldsPatch 命令合同内，经 saveTask 全量写入；
      // 撤销经 undo 载荷里的 previousRecurringFields 还原。
      const currentTask = await taskRepo.findById(taskId);
      if (!currentTask) {
        throw new Error(`Task not found for AI action: ${taskId}`);
      }
      await taskCommands.saveTask({
        ...mergeRecurringFields(currentTask, recurringFields),
        updatedAt: nowIso,
      }, nowIso);
    }

    const execution = createExecution(input, createId, resultSummary, {
      kind: 'task.updateFields',
      taskId,
      previousFields: pickPreviousTaskFields(previousTask, patch),
      nextFields: patch,
      previousRecurringFields: recurringFields && hasRecurringFields(recurringFields)
        ? pickPreviousRecurringFields(previousTask, recurringFields)
        : null,
    });

    return {
      proposal: {
        ...input.proposal,
        status: 'executed',
      },
      execution,
    };
  };

  const executeTaskMarkStatus = async (
    input: ExecuteAIActionProposalInput,
    args: Record<string, unknown>,
  ): Promise<ExecuteAIActionProposalResult> => {
  const taskId = readRequiredString(args, 'taskId');
  const status = readRequiredString(args, 'status') as Task['status'];
  return executeTaskPatch(input, taskId, { status }, `已更新任务状态为 ${status}`);
  };

  const executeTaskUpdateFields = async (
    input: ExecuteAIActionProposalInput,
    args: Record<string, unknown>,
  ): Promise<ExecuteAIActionProposalResult> => {
  const taskId = readRequiredString(args, 'taskId');
  const changes = asRecord(args.changes);
  const patch = extractTaskPatch(changes);
  const recurringFields = extractTaskRecurringFields(changes);
  return executeTaskPatch(input, taskId, patch, '已更新任务字段', recurringFields);
  };

  const executeTaskCreate = async (
    input: ExecuteAIActionProposalInput,
    args: Record<string, unknown>,
  ): Promise<ExecuteAIActionProposalResult> => {
  const nowIso = input.nowIso ?? new Date().toISOString();
  // 2026-11-11 R2：有限区间任务（dateMode:'range' + 起止日期）还原成候选区间对象，
  // 由 confirmTaskCandidate 落 dateMode/startDate/endDate；非区间任务为 undefined。
  const dateRange = args.dateMode === 'range'
    ? normalizeDateRange({ startDate: args.startDate, endDate: args.endDate }) ?? undefined
    : undefined;
  const candidate: AIAssistantTaskCandidate = {
    title: readRequiredString(args, 'title'),
    description: readOptionalString(args, 'description'),
    planDate: readOptionalString(args, 'planDate'),
    // 注册表 schema 已统一为 estimatedTime（与 executor 白名单一致），
    // 候选合同字段名保持 estimatedMinutes 不变，在此处映射。
    estimatedMinutes: readOptionalNumber(args, 'estimatedTime'),
    startTime: readOptionalString(args, 'startTime'),
    endTime: readOptionalString(args, 'endTime'),
    quadrant: readOptionalString(args, 'quadrant') as Task['quadrant'] | undefined,
    scene: readOptionalString(args, 'scene') as Task['scene'] | undefined,
    // H5 审计化：候选卡确认走本执行分支，isDailyPlan 须随合成提案透传
    //（此前硬编码 false，会丢失每日计划任务的归属）；color/status 同样透传，
    // 命令侧对缺省值有回退。
    color: readOptionalString(args, 'color'),
    status: readOptionalString(args, 'status') as Task['status'] | undefined,
    isDailyPlan: args.isDailyPlan === true,
    // 2026-11-10 G3 立项①：周期候选（dateMode/recurringRule 为合同字段；
    // recurringPhrase 为审计原短语，仅透传展示）。合同名 recurringRule → 候选字段 recurring。
    ...(args.dateMode === 'recurring' && readOptionalString(args, 'recurringPhrase')
      ? { recurringPhrase: readOptionalString(args, 'recurringPhrase') }
      : {}),
    ...((() => {
      const rule = args.recurringRule;
      if (!rule || typeof rule !== 'object') {
        return {};
      }
      const typed = rule as { frequency?: string; interval?: number; byDay?: number[] };
      if (typed.frequency !== 'daily' && typed.frequency !== 'weekly' && typed.frequency !== 'monthly') {
        return {};
      }
      if (typeof typed.interval !== 'number' || typed.interval < 1) {
        return {};
      }
      return {
        recurring: {
          frequency: typed.frequency,
          interval: typed.interval,
          ...(Array.isArray(typed.byDay) && typed.byDay.length > 0 ? { byDay: typed.byDay } : {}),
        } as NonNullable<AIAssistantTaskCandidate['recurring']>,
      };
    })()),
    // 2026-11-11 R2：区间任务随候选透传（dateMode/startDate/endDate 由命令层写入）。
    ...(dateRange ? { dateRange } : {}),
  };
  const result = await aiAssistantCommands.confirmTaskCandidate(
    candidate,
    {
      defaultPlanDate: input.activeDate,
      nowIso,
    },
  );

  // 周期任务字段（能力#6）：候选合同没有这两个字段，创建后经 saveTask 补写。
  const recurringFields = readOptionalRecurringFields(args);
  if (hasRecurringFields(recurringFields)) {
    await taskCommands.saveTask({
      ...mergeRecurringFields(result.task, recurringFields),
      updatedAt: nowIso,
    }, nowIso);
  }

  const execution = createExecution(input, createId, `已创建任务「${result.task.title}」`, {
    kind: 'create-rollback',
    domain: 'task',
    recordId: result.task.id,
  });

  return {
    proposal: {
      ...input.proposal,
      status: 'executed',
    },
    execution,
  };
  };

  const executeTaskSoftDelete = async (
    input: ExecuteAIActionProposalInput,
    args: Record<string, unknown>,
  ): Promise<ExecuteAIActionProposalResult> => {
  const taskId = readRequiredString(args, 'taskId');
  const previousTask = await taskRepo.findById(taskId);
  if (!previousTask) {
    throw new Error(`Task not found for AI action: ${taskId}`);
  }
  if (previousTask.deletedAt) {
    throw new Error(`Task is already in the recycle bin: ${taskId}`);
  }

  await taskCommands.softDeleteTask(taskId, input.nowIso);
  const execution = createExecution(
    input,
    createId,
    `已将任务「${previousTask.title}」移入回收站`,
    {
      kind: 'snapshot-restore',
      domain: 'task',
      record: { ...previousTask } as unknown as Record<string, unknown>,
    },
  );

  return {
    proposal: {
      ...input.proposal,
      status: 'executed',
    },
    execution,
  };
  };

  const executeSleepUpsert = async (
    input: ExecuteAIActionProposalInput,
    args: Record<string, unknown>,
  ): Promise<ExecuteAIActionProposalResult> => {
  const nowIso = input.nowIso ?? new Date().toISOString();
  const date = readOptionalString(args, 'date') ?? input.activeDate;
  const previousRecord = (await wellnessRepo.readSleepRecords())
    .find((record) => record.date === date && !record.deletedAt) ?? null;
  // 睡眠细节字段（能力#5）走候选命令既有的宽容归一化，不在这里二次校验。
  const rawTags = args.tags;
  const rawNaps = args.naps;
  const result = await aiAssistantCommands.confirmSleepCandidate({
    date,
    bedtime: readRequiredString(args, 'bedtime'),
    wakeTime: readRequiredString(args, 'wakeTime'),
    quality: readOptionalNumber(args, 'quality') as AIAssistantSleepCandidate['quality'],
    note: readOptionalString(args, 'note'),
    ...(Array.isArray(rawTags)
      ? { tags: rawTags.filter((tag): tag is string => typeof tag === 'string') }
      : {}),
    ...(readOptionalNumber(args, 'sleepLatencyMinutes') !== undefined
      ? { sleepLatencyMinutes: readOptionalNumber(args, 'sleepLatencyMinutes') }
      : {}),
    ...(readOptionalNumber(args, 'nightAwakenings') !== undefined
      ? { nightAwakenings: readOptionalNumber(args, 'nightAwakenings') }
      : {}),
    ...(readOptionalNumber(args, 'wakeEnergy') !== undefined
      ? { wakeEnergy: readOptionalNumber(args, 'wakeEnergy') as AIAssistantSleepCandidate['wakeEnergy'] }
      : {}),
    ...(Array.isArray(rawNaps)
      ? {
          naps: rawNaps.flatMap((nap) => {
            if (!nap || typeof nap !== 'object') {
              return [];
            }
            const record = nap as Record<string, unknown>;
            const startTime = typeof record.startTime === 'string' ? record.startTime : undefined;
            const endTime = typeof record.endTime === 'string' ? record.endTime : undefined;
            if (!startTime || !endTime) {
              return [];
            }
            return [{
              startTime,
              endTime,
              ...(typeof record.duration === 'number' ? { duration: record.duration } : {}),
              ...(typeof record.note === 'string' ? { note: record.note } : {}),
            }];
          }),
        }
      : {}),
  }, { defaultDate: input.activeDate, nowIso });

  const execution = createExecution(
    input,
    createId,
    previousRecord
      ? `已更新 ${date} 的睡眠记录`
      : `已记录 ${date} 的睡眠`,
    previousRecord
      ? {
          kind: 'snapshot-restore',
          domain: 'sleep',
          record: previousRecord as unknown as Record<string, unknown>,
        }
      : {
          kind: 'create-rollback',
          domain: 'sleep',
          recordId: result.record.id,
        },
  );

  return {
    proposal: {
      ...input.proposal,
      status: 'executed',
    },
    execution,
  };
  };

  const executeSleepSoftDelete = async (
    input: ExecuteAIActionProposalInput,
    args: Record<string, unknown>,
  ): Promise<ExecuteAIActionProposalResult> => {
  const nowIso = input.nowIso ?? new Date().toISOString();
  const records = await wellnessRepo.readSleepRecords();
  const recordId = readOptionalString(args, 'recordId');
  const date = readOptionalString(args, 'date') ?? input.activeDate;
  const target = recordId
    ? records.find((record) => record.id === recordId && !record.deletedAt)
    : records.find((record) => record.date === date && !record.deletedAt);
  if (!target) {
    throw new Error(`Sleep record not found for AI action: ${recordId ?? date}`);
  }

  await wellnessCommands.softDeleteSleepRecord(target.id, nowIso);
  const execution = createExecution(
    input,
    createId,
    `已删除 ${target.date} 的睡眠记录`,
    {
      kind: 'snapshot-restore',
      domain: 'sleep',
      record: target as unknown as Record<string, unknown>,
    },
  );

  return {
    proposal: {
      ...input.proposal,
      status: 'executed',
    },
    execution,
  };
  };

  const executeDietCreate = async (
    input: ExecuteAIActionProposalInput,
    args: Record<string, unknown>,
  ): Promise<ExecuteAIActionProposalResult> => {
  const nowIso = input.nowIso ?? new Date().toISOString();
  const rawTags = args.tags;
  const rawIcons = args.icons;
  const feeling = readOptionalString(args, 'feeling');
  // 候选合同的 tags 是 FoodSource 枚举数组（确认命令会再做宽容归一化）。
  const FOOD_SOURCE_VALUES: readonly string[] = [
    'canteen',
    'takeout',
    'homemade',
    'restaurant',
    'fruit',
    'snack',
    'drink',
    'other',
    'healthy',
  ];
  const candidate: AIAssistantDietCandidate = {
    date: readOptionalString(args, 'date'),
    time: readOptionalString(args, 'time'),
    mealType: readOptionalString(args, 'mealType') as AIAssistantDietCandidate['mealType'],
    name: readRequiredString(args, 'name'),
    cost: readOptionalNumber(args, 'cost'),
    ...(Array.isArray(rawTags)
      ? {
          tags: rawTags.filter(
            (tag) => typeof tag === 'string' && FOOD_SOURCE_VALUES.includes(tag),
          ) as AIAssistantDietCandidate['tags'],
        }
      : {}),
    ...(feeling
      ? { feeling: feeling as AIAssistantDietCandidate['feeling'] }
      : {}),
    ...(Array.isArray(rawIcons)
      ? { icons: rawIcons.filter((icon): icon is string => typeof icon === 'string') }
      : {}),
  };
  const result = await aiAssistantCommands.confirmDietCandidate(
    candidate,
    { defaultDate: input.activeDate, nowIso },
  );

  const execution = createExecution(
    input,
    createId,
    `已记录饮食「${result.record.name}」`,
    {
      kind: 'create-rollback',
      domain: 'diet',
      recordId: result.record.id,
    },
  );

  return {
    proposal: {
      ...input.proposal,
      status: 'executed',
    },
    execution,
  };
  };

  const executeDietSoftDelete = async (
    input: ExecuteAIActionProposalInput,
    args: Record<string, unknown>,
  ): Promise<ExecuteAIActionProposalResult> => {
  const nowIso = input.nowIso ?? new Date().toISOString();
  const recordId = readRequiredString(args, 'recordId');
  const records = await wellnessRepo.readDietRecords();
  const target = records.find((record) => record.id === recordId && !record.deletedAt);
  if (!target) {
    throw new Error(`Diet record not found for AI action: ${recordId}`);
  }

  await wellnessCommands.softDeleteDietRecord(target.id, nowIso);
  const execution = createExecution(
    input,
    createId,
    `已删除饮食记录「${target.name}」`,
    {
      kind: 'snapshot-restore',
      domain: 'diet',
      record: target as unknown as Record<string, unknown>,
    },
  );

  return {
    proposal: {
      ...input.proposal,
      status: 'executed',
    },
    execution,
  };
  };

  const executeWaterSetAmount = async (
    input: ExecuteAIActionProposalInput,
    args: Record<string, unknown>,
  ): Promise<ExecuteAIActionProposalResult> => {
  const nowIso = input.nowIso ?? new Date().toISOString();
  const amount = readOptionalNumber(args, 'amount');
  if (amount === undefined || amount <= 0) {
    throw new Error('AI water action requires a positive amount');
  }
  const date = readOptionalString(args, 'date') ?? input.activeDate;
  const result = await wellnessCommands.addWaterIntake(
    {
      date,
      amount,
      time: readOptionalString(args, 'time'),
    },
    { nowIso },
  );

  const execution = createExecution(
    input,
    createId,
    `已记录 ${date} 饮水 ${amount}ml`,
    {
      kind: 'create-rollback',
      domain: 'water',
      recordId: result.intake.intakeId,
      context: { date },
    },
  );

  return {
    proposal: {
      ...input.proposal,
      status: 'executed',
    },
    execution,
  };
  };

  const executeWaterSoftDeleteIntake = async (
    input: ExecuteAIActionProposalInput,
    args: Record<string, unknown>,
  ): Promise<ExecuteAIActionProposalResult> => {
  const nowIso = input.nowIso ?? new Date().toISOString();
  const date = readOptionalString(args, 'date') ?? input.activeDate;
  const intakeId = readOptionalString(args, 'intakeId');
  const dayRecord = (await wellnessRepo.readWaterRecords())
    .find((record) => record.date === date);
  const activeIntakes = (dayRecord?.intakes ?? []).filter((intake) => !intake.deletedAt);
  const target = intakeId
    ? activeIntakes.find((intake) => intake.intakeId === intakeId)
    : activeIntakes.length === 1
      ? activeIntakes[0]
      : undefined;
  if (!target) {
    throw new Error(`Water intake not found for AI action: ${date}`);
  }

  const intakeSnapshot: WaterIntake = { ...target };
  await wellnessCommands.softDeleteWaterIntake(
    { date, intakeId: target.intakeId },
    { nowIso },
  );
  const execution = createExecution(
    input,
    createId,
    `已删除 ${date} 的饮水记录（${target.amount}ml）`,
    {
      kind: 'snapshot-restore',
      domain: 'water',
      record: {
        date,
        intake: intakeSnapshot,
      } as unknown as Record<string, unknown>,
    },
  );

  return {
    proposal: {
      ...input.proposal,
      status: 'executed',
    },
    execution,
  };
  };

  const executeHabitCheckIn = async (
    input: ExecuteAIActionProposalInput,
    args: Record<string, unknown>,
  ): Promise<ExecuteAIActionProposalResult> => {
  const nowIso = input.nowIso ?? new Date().toISOString();
  const habitId = readRequiredString(args, 'habitId');
  const date = readOptionalString(args, 'date') ?? input.activeDate;
  const value = readOptionalNumber(args, 'value') ?? 1;
  const previousRecord = (await habitRepo.readHabitRecords())
    .find((record) => record.habitId === habitId && record.date === date && !record.deletedAt)
    ?? null;
  const result = await aiAssistantCommands.confirmHabitRecordCandidate({
    habitTargetHint: habitId,
    selectedHabitId: habitId,
    date,
    value,
    note: readOptionalString(args, 'note'),
  }, { defaultDate: input.activeDate, nowIso });

  const execution = createExecution(
    input,
    createId,
    previousRecord
      ? `已更新习惯打卡（${date}，${value}）`
      : `已完成习惯打卡（${date}，${value}）`,
    previousRecord
      ? {
          kind: 'snapshot-restore',
          domain: 'habitRecord',
          record: previousRecord as unknown as Record<string, unknown>,
        }
      : {
          kind: 'create-rollback',
          domain: 'habitRecord',
          recordId: result.record.id,
        },
  );

  return {
    proposal: {
      ...input.proposal,
      status: 'executed',
    },
    execution,
  };
  };

  const executeHabitCreate = async (
    input: ExecuteAIActionProposalInput,
    args: Record<string, unknown>,
  ): Promise<ExecuteAIActionProposalResult> => {
  const nowIso = input.nowIso ?? new Date().toISOString();
  const goal = readOptionalNumber(args, 'goal');
  const candidate = buildHabitCandidateFromToolArgs(args, {
    title: readRequiredString(args, 'title'),
    goal: goal !== undefined && goal > 0 ? goal : 1,
    unit: readOptionalString(args, 'unit') ?? '次',
  });
  const result = await aiAssistantCommands.confirmHabitCandidate(
    candidate,
    { defaultDate: input.activeDate, nowIso },
  );

  const execution = createExecution(
    input,
    createId,
    `已创建习惯「${result.habitResult.habit.title}」`,
    {
      kind: 'create-rollback',
      domain: 'habit',
      recordId: result.habitResult.habit.id,
    },
  );

  return {
    proposal: {
      ...input.proposal,
      status: 'executed',
    },
    execution,
  };
  };

  const executeHabitArchive = async (
    input: ExecuteAIActionProposalInput,
    args: Record<string, unknown>,
  ): Promise<ExecuteAIActionProposalResult> => {
  const nowIso = input.nowIso ?? new Date().toISOString();
  const habitId = readRequiredString(args, 'habitId');
  const habits = await habitRepo.readHabits();
  const target = habits.find((habit) => habit.id === habitId && !habit.deletedAt);
  if (!target) {
    throw new Error(`Habit not found for AI action: ${habitId}`);
  }

  const habitSnapshot: Habit = { ...target };
  await habitCommands.archiveHabit(habitId, nowIso);
  const execution = createExecution(
    input,
    createId,
    `已归档习惯「${target.title}」`,
    {
      kind: 'snapshot-restore',
      domain: 'habit',
      record: habitSnapshot as unknown as Record<string, unknown>,
    },
  );

  return {
    proposal: {
      ...input.proposal,
      status: 'executed',
    },
    execution,
  };
  };

  const executeFocusLogCreate = async (
    input: ExecuteAIActionProposalInput,
    args: Record<string, unknown>,
  ): Promise<ExecuteAIActionProposalResult> => {
  const nowIso = input.nowIso ?? new Date().toISOString();
  const date = readOptionalString(args, 'date') ?? input.activeDate;
  const startTime = readRequiredString(args, 'startTime');
  const endTime = readRequiredString(args, 'endTime');
  const beforeLogIds = new Set((await focusRepo.readAll()).map((log) => log.id));
  const result = await aiAssistantCommands.confirmFocusCandidate({
    date,
    startTime,
    endTime,
    duration: readOptionalNumber(args, 'duration'),
    tag: readOptionalString(args, 'tag') || '专注补记',
    // 能力#4：关联字段映射到既有确认命令的 selectedTaskId/selectedHabitId 入参
    // （与候选路径 aiAssistant.ts confirmFocusCandidate 的形态一致）。
    ...(readOptionalString(args, 'taskId')
      ? { selectedTaskId: readOptionalString(args, 'taskId') }
      : {}),
    ...(readOptionalString(args, 'habitId')
      ? { selectedHabitId: readOptionalString(args, 'habitId') }
      : {}),
  }, { defaultDate: input.activeDate, nowIso });

  const createdLog = result.focusLogs.find((log) => !beforeLogIds.has(log.id));
  if (!createdLog) {
    throw new Error('Focus session was not created for AI action');
  }

  const execution = createExecution(
    input,
    createId,
    `已补记 ${date} ${startTime}-${endTime} 的专注`,
    {
      kind: 'create-rollback',
      domain: 'focusLog',
      recordId: createdLog.id,
    },
  );

  return {
    proposal: {
      ...input.proposal,
      status: 'executed',
    },
    execution,
  };
  };

  const executeFocusLogDelete = async (
    input: ExecuteAIActionProposalInput,
    args: Record<string, unknown>,
  ): Promise<ExecuteAIActionProposalResult> => {
  const nowIso = input.nowIso ?? new Date().toISOString();
  const date = readOptionalString(args, 'date') ?? input.activeDate;
  const recordId = readOptionalString(args, 'recordId');
  const logs = await focusRepo.readAll();
  const activeLogs = logs.filter((log) => log.date === date && !log.deletedAt);
  const target = recordId
    ? activeLogs.find((log) => log.id === recordId)
    : activeLogs.length === 1
      ? activeLogs[0]
      : undefined;
  if (!target) {
    throw new Error(`Focus log not found for AI action: ${recordId ?? date}`);
  }

  const relatedLogs = target.sessionId
    ? logs.filter((log) => log.sessionId === target.sessionId && !log.deletedAt)
    : [target];
  const logSnapshots = relatedLogs.map((log) => ({ ...log }));
  await focusCommands.deleteFocusSession(target.id);
  const execution = createExecution(
    input,
    createId,
    `已删除 ${date} ${target.startTime}-${target.endTime} 的专注记录`,
    {
      kind: 'snapshot-restore',
      domain: 'focusLog',
      record: {
        logs: logSnapshots,
      } as unknown as Record<string, unknown>,
    },
  );

  return {
    proposal: {
      ...input.proposal,
      status: 'executed',
    },
    execution,
  };
  };

  const executeJournalReplaceDay = async (
    input: ExecuteAIActionProposalInput,
    args: Record<string, unknown>,
  ): Promise<ExecuteAIActionProposalResult> => {
  const date = readOptionalString(args, 'date') ?? input.activeDate;
  const content = readRequiredString(args, 'content');
  const journals = await journalRepo.readAll();
  const previousJournal = journals[date];

  await journalCommands.upsertJournalEntry({
    date,
    lifeLog: content,
    showInLibrary: previousJournal?.showInLibrary,
  });

  const execution = createExecution(
    input,
    createId,
    `已覆写 ${date} 的今日总结`,
    {
      kind: 'snapshot-restore',
      domain: 'journal',
      record: {
        date,
        lifeLog: previousJournal?.lifeLog ?? '',
        showInLibrary: previousJournal?.showInLibrary,
      } as unknown as Record<string, unknown>,
    },
  );

  return {
    proposal: {
      ...input.proposal,
      status: 'executed',
    },
    execution,
  };
  };

  const executeWeeklyReviewReplace = async (
    input: ExecuteAIActionProposalInput,
    args: Record<string, unknown>,
  ): Promise<ExecuteAIActionProposalResult> => {
  const nowIso = input.nowIso ?? new Date().toISOString();
  const content = readRequiredString(args, 'content');
  const nextWeekPlan = readOptionalString(args, 'nextWeekPlan');
  const reviews = await weeklyReviewRepo.readAll();
  const previousReview = getActiveWeeklyReview(reviews, input.weekRange);
  const result = await weeklyReviewCommands.saveWeeklyReview({
    startDate: input.weekRange.start,
    endDate: input.weekRange.end,
    content,
    nextWeekPlan: nextWeekPlan ?? previousReview?.nextWeekPlan,
    statsSnapshot: previousReview?.statsSnapshot,
  }, nowIso);

  const execution = createExecution(
    input,
    createId,
    previousReview
      ? `已覆写 ${input.weekRange.start} 的周回顾`
      : `已创建 ${input.weekRange.start} 的周回顾`,
    previousReview
      ? {
          kind: 'snapshot-restore',
          domain: 'weeklyReview',
          record: previousReview as unknown as Record<string, unknown>,
        }
      : {
          kind: 'create-rollback',
          domain: 'weeklyReview',
          recordId: result.review.id,
        },
  );

  return {
    proposal: {
      ...input.proposal,
      status: 'executed',
    },
    execution,
  };
  };

  const executeWeeklyReviewSoftDelete = async (
    input: ExecuteAIActionProposalInput,
    args: Record<string, unknown>,
  ): Promise<ExecuteAIActionProposalResult> => {
  const nowIso = input.nowIso ?? new Date().toISOString();
  const recordId = readOptionalString(args, 'recordId');
  const reviews = await weeklyReviewRepo.readAll();
  const target = recordId
    ? reviews.find((review) => review.id === recordId && !review.deletedAt)
    : getActiveWeeklyReview(reviews, input.weekRange);
  if (!target) {
    throw new Error(`Weekly review not found for AI action: ${recordId ?? input.weekRange.start}`);
  }

  await weeklyReviewCommands.softDeleteWeeklyReview(target.id, nowIso);
  const execution = createExecution(
    input,
    createId,
    `已删除 ${target.startDate} 的周回顾`,
    {
      kind: 'snapshot-restore',
      domain: 'weeklyReview',
      record: target as unknown as Record<string, unknown>,
    },
  );

  return {
    proposal: {
      ...input.proposal,
      status: 'executed',
    },
    execution,
  };
  };

  const executeJournalAppendDailySummary = async (
    input: ExecuteAIActionProposalInput,
    args: Record<string, unknown>,
  ): Promise<ExecuteAIActionProposalResult> => {
  const date = readOptionalString(args, 'date') ?? input.activeDate;
  const appendText = readRequiredString(args, 'appendText');
  const journals = await journalRepo.readAll();
  const previousJournal = journals[date];

  await aiAssistantCommands.appendDailySummaryDraft({
    date,
    appendText,
    showInLibrary: typeof args.showInLibrary === 'boolean'
      ? args.showInLibrary
      : undefined,
  });

  const execution = createExecution(input, createId, '已追加到今日总结', {
    kind: 'journal.appendDailySummary',
    date,
    previousLifeLog: previousJournal?.lifeLog ?? '',
    previousShowInLibrary: previousJournal?.showInLibrary,
    appendText,
  });

  return {
    proposal: {
      ...input.proposal,
      status: 'executed',
    },
    execution,
  };
  };

  const executeWeeklyReviewAppend = async (
    input: ExecuteAIActionProposalInput,
    args: Record<string, unknown>,
  ): Promise<ExecuteAIActionProposalResult> => {
  const appendText = readRequiredString(args, 'appendText');
  const nextWeekPlanAppend = readOptionalString(args, 'nextWeekPlanAppend');
  const reviews = await weeklyReviewRepo.readAll();
  const previousReview = getActiveWeeklyReview(reviews, input.weekRange);
  const result = await aiAssistantCommands.confirmWeeklyReviewDraft({
    startDate: input.weekRange.start,
    endDate: input.weekRange.end,
    draft: {
      contentAppend: appendText,
      ...(nextWeekPlanAppend ? { nextWeekPlanAppend } : {}),
    },
  }, input.nowIso);

  const execution = createExecution(input, createId, '已追加到周回顾', {
    kind: 'weeklyReview.append',
    startDate: input.weekRange.start,
    endDate: input.weekRange.end,
    previousReview,
    createdReviewId: result.review.id,
  });

  return {
    proposal: {
      ...input.proposal,
      status: 'executed',
    },
    execution,
  };
  };

  const executeCourseUpsert = async (
    input: ExecuteAIActionProposalInput,
    args: Record<string, unknown>,
  ): Promise<ExecuteAIActionProposalResult> => {
  const nowIso = input.nowIso ?? new Date().toISOString();
  const courses = await calendarRepo.readCourses();
  const courseId = readOptionalString(args, 'courseId');
  const name = readRequiredString(args, 'name');
  const existing = courseId
    ? courses.find((course) => course.id === courseId && !course.deletedAt)
    : courses.find(
        (course) => !course.deletedAt && course.name.trim() === name.trim(),
      );

  // H4（2026-10-28 高危速修）：schedule 缺省时保留既有课表——此前缺省一律按空
  // 数组整体替换，模型漏给课表会静默清空原上课时间；只有显式提供 schedule
  // （含空数组）才是整组替换，且该形状已被风险层识别为覆写、升确认后才到这里。
  const currentSemester = await calendarCommands.getCurrentSemester();
  const schedule: CourseSchedule[] = Array.isArray(args.schedule)
    ? args.schedule.map((slot) => {
      const record = slot as Record<string, unknown>;
      const startWeek = typeof record.startWeek === 'number' && record.startWeek > 0
        ? record.startWeek
        : 1;
      // 单双周与周区间对齐 CourseSchedule 数据模型（能力#2）；
      // 缺省保持既有默认 all/1/totalWeeks，endWeek 低于 startWeek 时回退学期总周数。
      const endWeek = typeof record.endWeek === 'number' && record.endWeek >= startWeek
        ? record.endWeek
        : currentSemester?.totalWeeks ?? 16;
      const rawWeekType = typeof record.weekType === 'string' ? record.weekType : 'all';
      const weekType = rawWeekType === 'odd' || rawWeekType === 'even'
        ? rawWeekType
        : 'all';
      return {
        id: createRecordId(),
        dayOfWeek: typeof record.dayOfWeek === 'number' ? record.dayOfWeek : 1,
        startTime: typeof record.startTime === 'string' ? record.startTime : '08:00',
        endTime: typeof record.endTime === 'string' ? record.endTime : '09:40',
        location: readOptionalString(record, 'location'),
        weekType,
        startWeek,
        endWeek,
      };
    })
    : existing?.schedule ?? [];

  const result = await calendarCommands.saveCourse({
    id: existing?.id ?? createRecordId(),
    name,
    teacher: readOptionalString(args, 'teacher'),
    color: readOptionalString(args, 'color') ?? existing?.color ?? '#10B981',
    defaultLocation: readOptionalString(args, 'location'),
    schedule,
    semesterId: existing?.semesterId ?? currentSemester?.id ?? 'default',
    createdAt: existing?.createdAt ?? nowIso,
    updatedAt: nowIso,
    deletedAt: existing?.deletedAt ?? null,
  }, nowIso);

  const execution = createExecution(
    input,
    createId,
    existing
      ? `已更新课程「${result.course.name}」`
      : `已创建课程「${result.course.name}」`,
    existing
      ? {
          kind: 'snapshot-restore',
          domain: 'course',
          record: existing as unknown as Record<string, unknown>,
        }
      : {
          kind: 'create-rollback',
          domain: 'course',
          recordId: result.course.id,
        },
  );

  return {
    proposal: {
      ...input.proposal,
      status: 'executed',
    },
    execution,
  };
  };

  const executeCourseSoftDelete = async (
    input: ExecuteAIActionProposalInput,
    args: Record<string, unknown>,
  ): Promise<ExecuteAIActionProposalResult> => {
  const nowIso = input.nowIso ?? new Date().toISOString();
  const courseId = readRequiredString(args, 'courseId');
  const courses = await calendarRepo.readCourses();
  const target = courses.find((course) => course.id === courseId && !course.deletedAt);
  if (!target) {
    throw new Error(`Course not found for AI action: ${courseId}`);
  }

  await calendarCommands.softDeleteCourse(target.id, nowIso);
  const execution = createExecution(
    input,
    createId,
    `已删除课程「${target.name}」`,
    {
      kind: 'snapshot-restore',
      domain: 'course',
      record: target as unknown as Record<string, unknown>,
    },
  );

  return {
    proposal: {
      ...input.proposal,
      status: 'executed',
    },
    execution,
  };
  };

  const executeSemesterUpsert = async (
    input: ExecuteAIActionProposalInput,
    args: Record<string, unknown>,
  ): Promise<ExecuteAIActionProposalResult> => {
  const nowIso = input.nowIso ?? new Date().toISOString();
  const semesters = await calendarRepo.readSemesters();
  const semesterId = readOptionalString(args, 'semesterId');
  const name = readRequiredString(args, 'name');
  const existing = semesterId
    ? semesters.find((semester) => semester.id === semesterId && !semester.deletedAt)
    : semesters.find(
        (semester) => !semester.deletedAt && semester.name.trim() === name.trim(),
      );
  const previousCurrent = existing
    ? undefined
    : semesters.find((semester) => semester.isCurrent && !semester.deletedAt);

  const result = await calendarCommands.saveSemesterConfig({
    id: existing?.id,
    name,
    startDate: readRequiredString(args, 'startDate'),
    totalWeeks: readOptionalNumber(args, 'totalWeeks') ?? 16,
    isCurrent: args.isCurrent === undefined ? true : args.isCurrent === true,
    ...(existing ? { deletedAt: existing.deletedAt ?? null } : {}),
  }, nowIso);

  const execution = createExecution(
    input,
    createId,
    existing
      ? `已更新学期「${result.semester.name}」`
      : `已创建学期「${result.semester.name}」`,
    existing
      ? {
          kind: 'snapshot-restore',
          domain: 'semester',
          record: existing as unknown as Record<string, unknown>,
        }
      : {
          kind: 'create-rollback',
          domain: 'semester',
          recordId: result.semester.id,
          context: previousCurrent
            ? { previousCurrent: previousCurrent as unknown as Record<string, unknown> }
            : undefined,
        },
  );

  return {
    proposal: {
      ...input.proposal,
      status: 'executed',
    },
    execution,
  };
  };

  const executeCountdownUpsert = async (
    input: ExecuteAIActionProposalInput,
    args: Record<string, unknown>,
  ): Promise<ExecuteAIActionProposalResult> => {
  const nowIso = input.nowIso ?? new Date().toISOString();
  const countdowns = await countdownRepo.readAll();
  const countdownId = readOptionalString(args, 'countdownId');
  const title = readRequiredString(args, 'title');
  const existing = countdownId
    ? countdowns.find((countdown) => countdown.id === countdownId)
    : countdowns.find(
        (countdown) => countdown.title.trim() === title.trim(),
      );

  const result = await countdownCommands.saveCountdown({
    ...(existing ? { id: existing.id } : {}),
    title,
    targetDate: readRequiredString(args, 'targetDate'),
    category: readOptionalString(args, 'category') ?? existing?.category ?? 'custom',
    color: readOptionalString(args, 'color') ?? existing?.color,
    createdAt: existing?.createdAt ?? nowIso,
  }, nowIso);

  const execution = createExecution(
    input,
    createId,
    existing
      ? `已更新倒计时「${result.countdown.title}」`
      : `已创建倒计时「${result.countdown.title}」`,
    existing
      ? {
          kind: 'snapshot-restore',
          domain: 'countdown',
          record: existing as unknown as Record<string, unknown>,
        }
      : {
          kind: 'create-rollback',
          domain: 'countdown',
          recordId: result.countdown.id,
        },
  );

  return {
    proposal: {
      ...input.proposal,
      status: 'executed',
    },
    execution,
  };
  };

  const executeCountdownSoftDelete = async (
    input: ExecuteAIActionProposalInput,
    args: Record<string, unknown>,
  ): Promise<ExecuteAIActionProposalResult> => {
  const countdownId = readRequiredString(args, 'countdownId');
  const target = (await countdownRepo.readAll())
    .find((countdown) => countdown.id === countdownId);
  if (!target) {
    throw new Error(`Countdown not found for AI action: ${countdownId}`);
  }

  await countdownCommands.deleteCountdown(target.id);
  const execution = createExecution(
    input,
    createId,
    `已删除倒计时「${target.title}」`,
    {
      kind: 'snapshot-restore',
      domain: 'countdown',
      record: target as unknown as Record<string, unknown>,
    },
  );

  return {
    proposal: {
      ...input.proposal,
      status: 'executed',
    },
    execution,
  };
  };

  const executeCourseSetException = async (
    input: ExecuteAIActionProposalInput,
    args: Record<string, unknown>,
  ): Promise<ExecuteAIActionProposalResult> => {
  const courseId = readRequiredString(args, 'courseId');
  const exceptionDate = readRequiredString(args, 'date');
  const rawAction = readRequiredString(args, 'action');
  const exceptionType = rawAction === 'cancel'
    ? 'cancel'
    : rawAction === 'note'
      ? 'note'
      : 'modify';
  const newStartTime = readOptionalString(args, 'newStartTime');
  const newEndTime = readOptionalString(args, 'newEndTime');
  const newLocation = readOptionalString(args, 'newLocation');
  const note = readOptionalString(args, 'note');

  const result = await aiAssistantCommands.confirmCourseException({
    courseId,
    date: exceptionDate,
    type: exceptionType,
    ...(newStartTime ? { newStartTime } : {}),
    ...(newEndTime ? { newEndTime } : {}),
    ...(newLocation ? { newLocation } : {}),
    ...(note ? { note } : {}),
  }, input.nowIso);

  const actionLabel = exceptionType === 'cancel'
    ? '停课'
    : exceptionType === 'modify'
      ? '调课'
      : '备注';
  const execution = createExecution(
    input,
    createId,
    `已为课程「${result.courseName}」记录 ${exceptionDate} 的${actionLabel}例外`,
    {
      kind: 'create-rollback',
      domain: 'courseException',
      recordId: result.courseException.id,
    },
  );

  return {
    proposal: {
      ...input.proposal,
      status: 'executed',
    },
    execution,
  };
  };

  const executeProgressLog = async (
    input: ExecuteAIActionProposalInput,
    args: Record<string, unknown>,
  ): Promise<ExecuteAIActionProposalResult> => {
  const nowIso = input.nowIso ?? new Date().toISOString();
  const taskId = readRequiredString(args, 'taskId');
  const value = readOptionalNumber(args, 'value');
  if (value === undefined) {
    throw new Error('AI progress action requires a numeric value');
  }
  const previousTask = await taskRepo.findById(taskId);
  if (!previousTask) {
    throw new Error(`Task not found for AI action: ${taskId}`);
  }

  const result = await progressCommands.applyTaskProgress({
    taskId,
    date: readOptionalString(args, 'date') ?? input.activeDate,
    mode: readOptionalString(args, 'mode') === 'absolute' ? 'absolute' : 'delta',
    value,
    source: 'manual',
    deltaNote: readOptionalString(args, 'note'),
    absoluteNote: readOptionalString(args, 'note'),
  }, nowIso);

  if (!result.changed || !result.record) {
    throw new Error('Progress action did not change any record');
  }

  const execution = createExecution(
    input,
    createId,
    `已记录「${previousTask.title}」的进度（${value}）`,
    {
      kind: 'snapshot-restore',
      domain: 'progress',
      record: {
        recordId: result.record.id,
        task: previousTask,
      } as unknown as Record<string, unknown>,
    },
  );

  return {
    proposal: {
      ...input.proposal,
      status: 'executed',
    },
    execution,
  };
  };

  // 阶段 2（统一工具合同）：执行映射表——每工具一个执行函数，分派不再走 if 级联；
  // 新增执行分支时在此注册并同步合同 undo/overwriteShape 声明。
  const TOOL_EXECUTORS: Readonly<Record<string, (
    input: ExecuteAIActionProposalInput,
    args: Record<string, unknown>,
  ) => Promise<ExecuteAIActionProposalResult>>> = {
    'task.markStatus': executeTaskMarkStatus,
    'task.updateFields': executeTaskUpdateFields,
    'task.create': executeTaskCreate,
    'task.softDelete': executeTaskSoftDelete,
    'sleep.upsert': executeSleepUpsert,
    'sleep.softDelete': executeSleepSoftDelete,
    'diet.create': executeDietCreate,
    'diet.softDelete': executeDietSoftDelete,
    'water.setAmount': executeWaterSetAmount,
    'water.softDeleteIntake': executeWaterSoftDeleteIntake,
    'habit.checkIn': executeHabitCheckIn,
    'habit.create': executeHabitCreate,
    'habit.archive': executeHabitArchive,
    'focusLog.create': executeFocusLogCreate,
    'focusLog.delete': executeFocusLogDelete,
    'journal.replaceDay': executeJournalReplaceDay,
    'weeklyReview.replace': executeWeeklyReviewReplace,
    'weeklyReview.softDelete': executeWeeklyReviewSoftDelete,
    'journal.appendDailySummary': executeJournalAppendDailySummary,
    'weeklyReview.append': executeWeeklyReviewAppend,
    'course.upsert': executeCourseUpsert,
    'course.softDelete': executeCourseSoftDelete,
    'semester.upsert': executeSemesterUpsert,
    'countdown.upsert': executeCountdownUpsert,
    'countdown.softDelete': executeCountdownSoftDelete,
    'course.setException': executeCourseSetException,
    'progress.log': executeProgressLog,
  };

  const executeAIActionProposal = async (
    input: ExecuteAIActionProposalInput,
  ): Promise<ExecuteAIActionProposalResult> => {
    assertExecutableProposal(input.proposal);

    const toolExecutor = TOOL_EXECUTORS[input.proposal.toolName];
    if (!toolExecutor) {
      throw new Error(`Unsupported AI action tool: ${input.proposal.toolName}`);
    }

    const args = asRecord(input.proposal.arguments);
    return toolExecutor(input, args);
  };


  const undoSnapshotRestore = async (
    payload: SnapshotRestoreUndoPayload,
    nowIso: string,
  ): Promise<void> => {
    const record = payload.record;
    const recordId = typeof record.id === 'string' ? record.id : '';

    if (payload.domain === 'task') {
      if (!recordId) {
        throw new Error('Snapshot restore payload is missing task id');
      }
      await taskCommands.restoreDeletedTask(recordId, nowIso);
      return;
    }

    if (payload.domain === 'weeklyReview') {
      await weeklyReviewCommands.saveWeeklyReview({
        id: recordId || undefined,
        startDate: typeof record.startDate === 'string' ? record.startDate : '',
        endDate: typeof record.endDate === 'string' ? record.endDate : '',
        content: typeof record.content === 'string' ? record.content : '',
        nextWeekPlan: typeof record.nextWeekPlan === 'string' ? record.nextWeekPlan : undefined,
        statsSnapshot: record.statsSnapshot as WeeklyReview['statsSnapshot'] | undefined,
      }, nowIso);
      return;
    }

    if (payload.domain === 'sleep') {
      await wellnessCommands.saveSleepRecord(
        {
          ...(record as unknown as SleepRecord),
          deletedAt: null,
        },
        nowIso,
      );
      return;
    }

    if (payload.domain === 'diet') {
      await wellnessCommands.saveDietRecord(
        {
          ...(record as unknown as DietRecord),
          deletedAt: null,
        },
        nowIso,
      );
      return;
    }

    if (payload.domain === 'water') {
      const date = typeof record.date === 'string' ? record.date : '';
      const intake = record.intake as WaterIntake | undefined;
      if (!date || !intake?.intakeId) {
        throw new Error('Water snapshot restore payload is missing date or intake');
      }
      await wellnessCommands.restoreWaterIntake({ date, intake }, { nowIso });
      return;
    }

    if (payload.domain === 'habitRecord') {
      await habitCommands.upsertHabitRecord({
        habitId: typeof record.habitId === 'string' ? record.habitId : '',
        date: typeof record.date === 'string' ? record.date : '',
        value: typeof record.value === 'number' ? record.value : 1,
        note: typeof record.note === 'string' ? record.note : undefined,
      }, nowIso);
      return;
    }

    if (payload.domain === 'habit') {
      await habitCommands.saveHabit(
        {
          ...(record as unknown as Habit),
          archived: false,
        },
        nowIso,
      );
      return;
    }

    if (payload.domain === 'journal') {
      await journalCommands.upsertJournalEntry({
        date: typeof record.date === 'string' ? record.date : '',
        lifeLog: typeof record.lifeLog === 'string' ? record.lifeLog : '',
        showInLibrary: typeof record.showInLibrary === 'boolean'
          ? record.showInLibrary
          : undefined,
      });
      return;
    }

    if (payload.domain === 'focusLog') {
      const logs = Array.isArray(record.logs)
        ? (record.logs as FocusLog[])
        : [];
      if (logs.length === 0) {
        throw new Error('Focus log snapshot restore payload is missing logs');
      }
      await focusCommands.restoreFocusSessions(logs);
      return;
    }

    if (payload.domain === 'course') {
      await calendarCommands.saveCourse(
        {
          ...(record as unknown as Course),
          deletedAt: null,
        },
        nowIso,
      );
      return;
    }

    if (payload.domain === 'semester') {
      await calendarCommands.saveSemesterConfig(
        {
          id: typeof record.id === 'string' ? record.id : undefined,
          name: typeof record.name === 'string' ? record.name : '',
          startDate: typeof record.startDate === 'string' ? record.startDate : '',
          totalWeeks: typeof record.totalWeeks === 'number' ? record.totalWeeks : 16,
          isCurrent: record.isCurrent === true,
          deletedAt: null,
        },
        nowIso,
      );
      return;
    }

    if (payload.domain === 'countdown') {
      await countdownCommands.saveCountdown(
        record as unknown as Parameters<typeof countdownCommands.saveCountdown>[0],
        nowIso,
      );
      return;
    }

    if (payload.domain === 'progress') {
      const recordId = typeof record.recordId === 'string' ? record.recordId : '';
      const previousTask = record.task as Task | undefined;
      if (!recordId || !previousTask) {
        throw new Error('Progress snapshot restore payload is missing recordId or task');
      }
      await progressCommands.softDeleteProgressRecord(recordId, nowIso);
      await taskCommands.saveTask(previousTask, nowIso);
      return;
    }

    throw new Error(`Snapshot restore is not supported for domain: ${payload.domain}`);
  };

  const undoCreateRollback = async (
    payload: CreateRollbackUndoPayload,
    nowIso: string,
  ): Promise<void> => {
    if (payload.domain === 'task') {
      await taskCommands.softDeleteTask(payload.recordId, nowIso);
      return;
    }

    if (payload.domain === 'sleep') {
      await wellnessCommands.softDeleteSleepRecord(payload.recordId, nowIso);
      return;
    }

    if (payload.domain === 'diet') {
      await wellnessCommands.softDeleteDietRecord(payload.recordId, nowIso);
      return;
    }

    if (payload.domain === 'water') {
      const date = typeof payload.context?.date === 'string' ? payload.context.date : '';
      if (!date) {
        throw new Error('Water create rollback payload is missing date');
      }
      await wellnessCommands.softDeleteWaterIntake(
        { date, intakeId: payload.recordId },
        { nowIso },
      );
      return;
    }

    if (payload.domain === 'habitRecord') {
      await habitCommands.softDeleteHabitRecord(payload.recordId, nowIso);
      return;
    }

    if (payload.domain === 'habit') {
      await habitCommands.archiveHabit(payload.recordId, nowIso);
      return;
    }

    if (payload.domain === 'focusLog') {
      await focusCommands.deleteFocusSession(payload.recordId);
      return;
    }

    if (payload.domain === 'weeklyReview') {
      await weeklyReviewCommands.softDeleteWeeklyReview(payload.recordId, nowIso);
      return;
    }

    if (payload.domain === 'course') {
      await calendarCommands.softDeleteCourse(payload.recordId, nowIso);
      return;
    }

    if (payload.domain === 'courseException') {
      await calendarCommands.softDeleteCourseException(payload.recordId, nowIso);
      return;
    }

    if (payload.domain === 'semester') {
      await calendarCommands.softDeleteSemester(payload.recordId, nowIso);
      const previousCurrent = payload.context?.previousCurrent as Semester | undefined;
      if (previousCurrent) {
        await calendarCommands.saveSemesterConfig({
          id: previousCurrent.id,
          name: previousCurrent.name,
          startDate: previousCurrent.startDate,
          totalWeeks: previousCurrent.totalWeeks,
          isCurrent: true,
          deletedAt: previousCurrent.deletedAt ?? null,
        }, nowIso);
      }
      return;
    }

    if (payload.domain === 'countdown') {
      await countdownCommands.deleteCountdown(payload.recordId);
      return;
    }

    throw new Error(`Create rollback is not supported for domain: ${payload.domain}`);
  };

  const undoAIActionExecution = async (
    execution: AIActionExecution,
    options: UndoAIActionExecutionOptions = {},
  ): Promise<AIActionExecution> => {
    const undoPayload = execution.undoPayload as AIActionUndoPayload | undefined;
    if (!undoPayload) {
      throw new Error('AI action execution has no undo payload');
    }

    const nowIso = options.nowIso ?? new Date().toISOString();

    if (undoPayload.kind === 'task.updateFields') {
      await taskCommands.updateTaskFields(
        undoPayload.taskId,
        undoPayload.previousFields,
        nowIso,
      );
      const previousRecurringFields = undoPayload.previousRecurringFields;
      if (previousRecurringFields && hasRecurringFields(previousRecurringFields)) {
        const currentTask = await taskRepo.findById(undoPayload.taskId);
        if (currentTask) {
          await taskCommands.saveTask({
            ...mergeRecurringFields(currentTask, previousRecurringFields),
            updatedAt: nowIso,
          }, nowIso);
        }
      }
    } else if (undoPayload.kind === 'journal.appendDailySummary') {
      // 2026-11-12 撤销保护：整篇快照覆盖会把追加之后的手工编辑一起冲掉。
      // 只在「当前正文 = 追加前正文 + 本次追加段」时回滚；不匹配说明用户
      // 在追加后编辑过日记，如实报错不写库，由调用方的 catch 展示反馈。
      const journals = await journalRepo.readAll();
      const currentLifeLog = journals[undoPayload.date]?.lifeLog ?? '';
      const expectedLifeLog = appendTextBlock(undoPayload.previousLifeLog, undoPayload.appendText);
      if (currentLifeLog !== expectedLifeLog) {
        throw new Error('日记在追加后已有修改，撤销未执行');
      }
      await journalCommands.upsertJournalEntry({
        date: undoPayload.date,
        lifeLog: undoPayload.previousLifeLog,
        showInLibrary: undoPayload.previousShowInLibrary,
      });
    } else if (undoPayload.kind === 'snapshot-restore') {
      await undoSnapshotRestore(undoPayload, nowIso);
    } else if (undoPayload.kind === 'create-rollback') {
      await undoCreateRollback(undoPayload, nowIso);
    } else if (undoPayload.previousReview) {
      await weeklyReviewCommands.saveWeeklyReview({
        id: undoPayload.previousReview.id,
        startDate: undoPayload.previousReview.startDate,
        endDate: undoPayload.previousReview.endDate,
        content: undoPayload.previousReview.content,
        nextWeekPlan: undoPayload.previousReview.nextWeekPlan,
        statsSnapshot: undoPayload.previousReview.statsSnapshot,
      }, nowIso);
    } else {
      await weeklyReviewCommands.softDeleteWeeklyReview(
        undoPayload.createdReviewId,
        nowIso,
      );
    }

    return {
      ...execution,
      undoneAt: nowIso,
    };
  };

  return {
    executeAIActionProposal,
    undoAIActionExecution,
  };
};

const defaultAIActionExecutor = createAIActionExecutor();

export const executeAIActionProposal =
  defaultAIActionExecutor.executeAIActionProposal;
export const undoAIActionExecution =
  defaultAIActionExecutor.undoAIActionExecution;

export const createDailySummaryUndoPreview = (
  previousLifeLog: string | undefined,
  appendText: string,
): string => appendTextBlock(previousLifeLog, appendText);
