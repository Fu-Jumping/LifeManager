import {
  updateTaskFields as defaultUpdateTaskFields,
  restoreDeletedTask as defaultRestoreDeletedTask,
  softDeleteTask as defaultSoftDeleteTask,
  type UpdateTaskFieldsPatch,
} from '../commands/tasks';
import {
  appendDailySummaryDraft as defaultAppendDailySummaryDraft,
  confirmWeeklyReviewDraft as defaultConfirmWeeklyReviewDraft,
  confirmTaskCandidate as defaultConfirmTaskCandidate,
  confirmSleepCandidate as defaultConfirmSleepCandidate,
  confirmDietCandidate as defaultConfirmDietCandidate,
  confirmHabitRecordCandidate as defaultConfirmHabitRecordCandidate,
  confirmHabitCandidate as defaultConfirmHabitCandidate,
  confirmFocusCandidate as defaultConfirmFocusCandidate,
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
import { taskRepository } from '../repositories/taskRepository';
import { journalRepository } from '../repositories/journalRepository';
import { weeklyReviewRepository } from '../repositories/weeklyReviewRepository';
import { wellnessRepository } from '../repositories/wellnessRepository';
import { habitRepository } from '../repositories/habitRepository';
import { focusRepository } from '../repositories/focusRepository';
import type {
  DietRecord,
  FocusLog,
  Habit,
  HabitRecord,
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

const assertExecutableProposal = (proposal: AIActionProposal): void => {
  if (proposal.executionMode === 'blocked' || proposal.riskLevel === 'blocked') {
    throw new Error('Blocked AI action cannot be executed');
  }

  if (!getAIActionDefinition(proposal.toolName)) {
    throw new Error(`Unsupported AI action tool: ${proposal.toolName}`);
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
  };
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
  ): Promise<ExecuteAIActionProposalResult> => {
    if (!hasPatchFields(patch)) {
      throw new Error('AI task action patch is empty');
    }

    const previousTask = await taskRepo.findById(taskId);
    if (!previousTask) {
      throw new Error(`Task not found for AI action: ${taskId}`);
    }

    await taskCommands.updateTaskFields(taskId, patch, input.nowIso);
    const execution = createExecution(input, createId, resultSummary, {
      kind: 'task.updateFields',
      taskId,
      previousFields: pickPreviousTaskFields(previousTask, patch),
      nextFields: patch,
    });

    return {
      proposal: {
        ...input.proposal,
        status: 'executed',
      },
      execution,
    };
  };

  const executeAIActionProposal = async (
    input: ExecuteAIActionProposalInput,
  ): Promise<ExecuteAIActionProposalResult> => {
    assertExecutableProposal(input.proposal);

    const args = asRecord(input.proposal.arguments);

    if (input.proposal.toolName === 'task.markStatus') {
      const taskId = readRequiredString(args, 'taskId');
      const status = readRequiredString(args, 'status') as Task['status'];
      return executeTaskPatch(input, taskId, { status }, `已更新任务状态为 ${status}`);
    }

    if (input.proposal.toolName === 'task.updateFields') {
      const taskId = readRequiredString(args, 'taskId');
      const changes = asRecord(args.changes);
      const patch = extractTaskPatch(changes);
      return executeTaskPatch(input, taskId, patch, '已更新任务字段');
    }

    if (input.proposal.toolName === 'task.create') {
      const nowIso = input.nowIso ?? new Date().toISOString();
      const candidate: AIAssistantTaskCandidate = {
        title: readRequiredString(args, 'title'),
        description: readOptionalString(args, 'description'),
        planDate: readOptionalString(args, 'planDate'),
        estimatedMinutes: readOptionalNumber(args, 'estimatedMinutes'),
        startTime: readOptionalString(args, 'startTime'),
        endTime: readOptionalString(args, 'endTime'),
        quadrant: readOptionalString(args, 'quadrant') as Task['quadrant'] | undefined,
        scene: readOptionalString(args, 'scene') as Task['scene'] | undefined,
        isDailyPlan: false,
      };
      const result = await aiAssistantCommands.confirmTaskCandidate(
        candidate,
        {
          defaultPlanDate: input.activeDate,
          nowIso,
        },
      );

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
    }

    if (input.proposal.toolName === 'task.softDelete') {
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
    }

    if (input.proposal.toolName === 'sleep.upsert') {
      const nowIso = input.nowIso ?? new Date().toISOString();
      const date = readOptionalString(args, 'date') ?? input.activeDate;
      const previousRecord = (await wellnessRepo.readSleepRecords())
        .find((record) => record.date === date && !record.deletedAt) ?? null;
      const result = await aiAssistantCommands.confirmSleepCandidate({
        date,
        bedtime: readRequiredString(args, 'bedtime'),
        wakeTime: readRequiredString(args, 'wakeTime'),
        quality: readOptionalNumber(args, 'quality') as AIAssistantSleepCandidate['quality'],
        note: readOptionalString(args, 'note'),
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
    }

    if (input.proposal.toolName === 'sleep.softDelete') {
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
    }

    if (input.proposal.toolName === 'diet.create') {
      const nowIso = input.nowIso ?? new Date().toISOString();
      const candidate: AIAssistantDietCandidate = {
        date: readOptionalString(args, 'date'),
        time: readOptionalString(args, 'time'),
        mealType: readOptionalString(args, 'mealType') as AIAssistantDietCandidate['mealType'],
        name: readRequiredString(args, 'name'),
        cost: readOptionalNumber(args, 'cost'),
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
    }

    if (input.proposal.toolName === 'diet.softDelete') {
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
    }

    if (input.proposal.toolName === 'water.setAmount') {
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
    }

    if (input.proposal.toolName === 'water.softDeleteIntake') {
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
    }

    if (input.proposal.toolName === 'habit.checkIn') {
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
    }

    if (input.proposal.toolName === 'habit.create') {
      const nowIso = input.nowIso ?? new Date().toISOString();
      const goal = readOptionalNumber(args, 'goal');
      const candidate: AIAssistantHabitCandidate = {
        title: readRequiredString(args, 'title'),
        type: 'count',
        goal: goal !== undefined && goal > 0 ? goal : 1,
        unit: readOptionalString(args, 'unit') ?? '次',
        frequency: {
          type: 'daily',
        },
      };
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
    }

    if (input.proposal.toolName === 'habit.archive') {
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
    }

    if (input.proposal.toolName === 'focusLog.create') {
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
    }

    if (input.proposal.toolName === 'focusLog.delete') {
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
    }

    if (input.proposal.toolName === 'journal.appendDailySummary') {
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
      }, input.nowIso);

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
    }

    if (input.proposal.toolName === 'weeklyReview.append') {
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
    }

    throw new Error(`Unsupported AI action tool: ${input.proposal.toolName}`);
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
    } else if (undoPayload.kind === 'journal.appendDailySummary') {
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
