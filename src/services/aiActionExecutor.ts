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
} from '../commands/aiAssistant';
import { upsertJournalEntry as defaultUpsertJournalEntry } from '../commands/journals';
import {
  saveWeeklyReview as defaultSaveWeeklyReview,
  softDeleteWeeklyReview as defaultSoftDeleteWeeklyReview,
} from '../commands/weeklyReviews';
import { getAIActionDefinition } from '../shared/ai/actionRegistry';
import { taskRepository } from '../repositories/taskRepository';
import { journalRepository } from '../repositories/journalRepository';
import { weeklyReviewRepository } from '../repositories/weeklyReviewRepository';
import type { Task, WeeklyReview } from '../types';
import type {
  AIActionExecution,
  AIActionProposal,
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
