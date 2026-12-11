import { appendDailySummaryDraft, appendTextBlock, confirmWeeklyReviewDraft } from '../commands/aiAssistant';
import { upsertJournalEntry } from '../commands/journals';
import { updateTaskFields } from '../commands/tasks';
import { saveWeeklyReview, softDeleteWeeklyReview } from '../commands/weeklyReviews';
import { rankTaskUpdateTargets } from '../components/AIAssistant/taskUpdateTargetSuggestions';
import { journalRepository } from '../repositories/journalRepository';
import { weeklyReviewRepository } from '../repositories/weeklyReviewRepository';
import { undoAgentActionViaBridge } from './aiAgentBridge';
import { isProjectTask } from './projectRules';
import type { Task, TaskStatus, WeeklyReview } from '../types';
import type {
  AIAssistantEntrySource,
  AIAssistantParsePayload,
  AIAssistantTaskUpdateCandidate,
  AIAssistantTextAppendDraft,
  AIAssistantWeeklyReviewDraft,
} from '../types/ai';

export interface ResolvedAIAssistantTaskStatusUpdate {
  candidateIndex: number;
  taskId: string;
  taskTitle: string;
  previousStatus: TaskStatus;
  nextStatus: TaskStatus;
  candidate: AIAssistantTaskUpdateCandidate;
}

export interface AIAssistantAutoActionPlan {
  taskStatusUpdates: ResolvedAIAssistantTaskStatusUpdate[];
  dailySummaryAppend: boolean;
  weeklyReviewAppend: boolean;
  dailySummaryDraft: AIAssistantTextAppendDraft | null;
  weeklyReviewDraft: AIAssistantWeeklyReviewDraft | null;
}

export interface BuildAIAssistantAutoActionPlanInput {
  payload: AIAssistantParsePayload;
  availableTasks: Task[];
  source: AIAssistantEntrySource;
}

export interface ExecuteAIAssistantAutoActionPlanInput {
  plan: AIAssistantAutoActionPlan;
  activeDate: string;
  weekRange: {
    start: string;
    end: string;
  };
  /** 历史条目来源标记，缺省 drawer（旧调用方行为不变）。 */
  source?: AIAssistantAutoActionSource;
}

export type AIAssistantUndoableAutoAction =
  | {
      id: string;
      kind: 'task-status-update';
      label: string;
      taskId: string;
      previousStatus: TaskStatus;
      nextStatus: TaskStatus;
      executedAt: string;
    }
  | {
      id: string;
      kind: 'daily-summary-append';
      label: string;
      date: string;
      previousLifeLog: string;
      previousShowInLibrary?: boolean;
      /** 本次自动追加的正文段，撤销时用它核对日记是否仍处于「追加后原样」状态。 */
      appendText: string;
      executedAt: string;
    }
  | {
      id: string;
      kind: 'weekly-review-append';
      label: string;
      startDate: string;
      endDate: string;
      previousReview: WeeklyReview | null;
      createdReviewId: string;
      executedAt: string;
    }
  | {
      id: string;
      kind: 'agent-undo-token';
      label: string;
      executionId: string;
      toolName: string;
      undoToken: string;
      executedAt: string;
    };

export type AIAssistantAutoActionSource = 'drawer' | 'chat';

export interface AIAssistantAutoActionExecutionHistoryItem {
  id: string;
  kind: AIAssistantUndoableAutoAction['kind'];
  label: string;
  executedAt: string;
  mode: 'auto-execute' | 'confirm-required';
  /** 来源标记（侧边栏#3 历史合并）：drawer=旧解析抽屉流，chat=对话流。 */
  source: AIAssistantAutoActionSource;
}

export interface ExecuteAIAssistantAutoActionPlanResult {
  consumedTaskUpdateIndexes: number[];
  consumedDailySummaryDraft: boolean;
  consumedWeeklyReviewDraft: boolean;
  undoableActions: AIAssistantUndoableAutoAction[];
  history: AIAssistantAutoActionExecutionHistoryItem[];
  updatedTasks: Task[] | null;
}

const TRIMMABLE_STATUS_SET = new Set<TaskStatus>(['completed', 'todo']);

const hasTrimmedText = (value: string | undefined | null): boolean =>
  Boolean(value?.trim());

export const isLowRiskTaskStatusUpdateCandidate = (
  candidate: AIAssistantTaskUpdateCandidate,
): boolean =>
  TRIMMABLE_STATUS_SET.has(candidate.status ?? 'todo')
  && !hasTrimmedText(candidate.title)
  && !hasTrimmedText(candidate.description)
  && !hasTrimmedText(candidate.planDate)
  && candidate.estimatedMinutes === undefined
  && candidate.scene === undefined
  && candidate.quadrant === undefined;

const resolveTaskStatusUpdate = (
  candidate: AIAssistantTaskUpdateCandidate,
  candidateIndex: number,
  tasks: Task[],
): ResolvedAIAssistantTaskStatusUpdate | null => {
  if (!isLowRiskTaskStatusUpdateCandidate(candidate) || !candidate.status) {
    return null;
  }

  const activeTasks = tasks.filter((task) => !task.deletedAt);
  const selectedTaskId = candidate.selectedTaskId?.trim();
  const selectedTask = selectedTaskId
    ? activeTasks.find((task) => task.id === selectedTaskId)
    : undefined;
  const rankedTask = selectedTask
    ? { task: selectedTask, score: Number.MAX_SAFE_INTEGER }
    : rankTaskUpdateTargets(candidate, activeTasks)[0];

  if (!rankedTask || rankedTask.score <= 0) {
    return null;
  }

  if (isProjectTask(rankedTask.task)) {
    return null;
  }

  if (rankedTask.task.status === candidate.status) {
    return null;
  }

  return {
    candidateIndex,
    taskId: rankedTask.task.id,
    taskTitle: rankedTask.task.title,
    previousStatus: rankedTask.task.status,
    nextStatus: candidate.status,
    candidate,
  };
};

export const buildAIAssistantAutoActionPlan = ({
  payload,
  availableTasks,
}: BuildAIAssistantAutoActionPlanInput): AIAssistantAutoActionPlan => {
  const taskStatusUpdates = (payload.taskUpdates ?? [])
    .map((candidate, candidateIndex) => resolveTaskStatusUpdate(candidate, candidateIndex, availableTasks))
    .filter((item): item is ResolvedAIAssistantTaskStatusUpdate => Boolean(item));
  const dailySummaryDraft = hasTrimmedText(payload.dailySummaryDraft?.appendText)
    ? payload.dailySummaryDraft
    : null;
  const weeklyReviewDraft = (
    hasTrimmedText(payload.weeklyReviewDraft?.contentAppend)
    || hasTrimmedText(payload.weeklyReviewDraft?.nextWeekPlanAppend)
  )
    ? payload.weeklyReviewDraft
    : null;

  return {
    taskStatusUpdates,
    dailySummaryAppend: Boolean(dailySummaryDraft),
    weeklyReviewAppend: Boolean(weeklyReviewDraft),
    dailySummaryDraft,
    weeklyReviewDraft,
  };
};

const createAutoActionId = (prefix: string): string =>
  `${prefix}:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`;

export const executeAIAssistantAutoActionPlan = async ({
  plan,
  activeDate,
  weekRange,
  source = 'drawer',
}: ExecuteAIAssistantAutoActionPlanInput): Promise<ExecuteAIAssistantAutoActionPlanResult> => {
  let updatedTasks: Task[] | null = null;
  const consumedTaskUpdateIndexes: number[] = [];
  const undoableActions: AIAssistantUndoableAutoAction[] = [];
  const history: AIAssistantAutoActionExecutionHistoryItem[] = [];

  for (const item of plan.taskStatusUpdates) {
    const result = await updateTaskFields(item.taskId, {
      status: item.nextStatus,
    });

    if (!result.changed) {
      continue;
    }

    updatedTasks = result.tasks ?? updatedTasks;
    const executedAt = new Date().toISOString();
    const actionId = createAutoActionId('task-status');
    consumedTaskUpdateIndexes.push(item.candidateIndex);
    undoableActions.push({
      id: actionId,
      kind: 'task-status-update',
      label: `已更新任务状态：${item.taskTitle}`,
      taskId: item.taskId,
      previousStatus: item.previousStatus,
      nextStatus: item.nextStatus,
      executedAt,
    });
    history.push({
      id: actionId,
      kind: 'task-status-update',
      label: `自动执行任务状态更新：${item.taskTitle}`,
      executedAt,
      mode: 'auto-execute',
      source,
    });
  }

  let consumedDailySummaryDraft = false;
  if (plan.dailySummaryDraft?.appendText.trim()) {
    const previousJournals = await journalRepository.readAll();
    const previousLifeLog = previousJournals[activeDate]?.lifeLog ?? '';
    const previousShowInLibrary = previousJournals[activeDate]?.showInLibrary;
    await appendDailySummaryDraft({
      date: activeDate,
      appendText: plan.dailySummaryDraft.appendText,
      showInLibrary: plan.dailySummaryDraft.showInLibrary,
    });
    const executedAt = new Date().toISOString();
    const actionId = createAutoActionId('daily-summary');
    consumedDailySummaryDraft = true;
    undoableActions.push({
      id: actionId,
      kind: 'daily-summary-append',
      label: '已追加到今日总结',
      date: activeDate,
      previousLifeLog,
      previousShowInLibrary,
      appendText: plan.dailySummaryDraft.appendText,
      executedAt,
    });
    history.push({
      id: actionId,
      kind: 'daily-summary-append',
      label: '自动追加今日总结',
      executedAt,
      mode: 'auto-execute',
      source,
    });
  }

  let consumedWeeklyReviewDraft = false;
  if (
    plan.weeklyReviewDraft
    && (
      hasTrimmedText(plan.weeklyReviewDraft.contentAppend)
      || hasTrimmedText(plan.weeklyReviewDraft.nextWeekPlanAppend)
    )
  ) {
    const existingReviews = await weeklyReviewRepository.readAll();
    const previousReview = existingReviews.find((review) => (
      !review.deletedAt
      && review.startDate === weekRange.start
      && review.endDate === weekRange.end
    )) ?? null;
    const result = await confirmWeeklyReviewDraft({
      startDate: weekRange.start,
      endDate: weekRange.end,
      draft: plan.weeklyReviewDraft,
    });
    const executedAt = new Date().toISOString();
    const actionId = createAutoActionId('weekly-review');
    consumedWeeklyReviewDraft = true;
    undoableActions.push({
      id: actionId,
      kind: 'weekly-review-append',
      label: '已追加到周回顾',
      startDate: weekRange.start,
      endDate: weekRange.end,
      previousReview,
      createdReviewId: result.review.id,
      executedAt,
    });
    history.push({
      id: actionId,
      kind: 'weekly-review-append',
      label: '自动追加周回顾',
      executedAt,
      mode: 'auto-execute',
      source,
    });
  }

  return {
    consumedTaskUpdateIndexes,
    consumedDailySummaryDraft,
    consumedWeeklyReviewDraft,
    undoableActions,
    history,
    updatedTasks,
  };
};

export const undoAIAssistantAutoAction = async (
  action: AIAssistantUndoableAutoAction,
): Promise<void> => {
  if (action.kind === 'task-status-update') {
    await updateTaskFields(action.taskId, {
      status: action.previousStatus,
    });
    return;
  }

  if (action.kind === 'daily-summary-append') {
    // 2026-11-12 撤销保护（与提案撤销同语义）：整篇快照覆盖会把追加之后的
    // 手工编辑一起冲掉。只在「当前正文 = 追加前正文 + 本次追加段」时回滚；
    // 不匹配说明用户在追加后编辑过日记，如实报错不写库。
    const journals = await journalRepository.readAll();
    const currentLifeLog = journals[action.date]?.lifeLog ?? '';
    const expectedLifeLog = appendTextBlock(action.previousLifeLog, action.appendText);
    if (currentLifeLog !== expectedLifeLog) {
      throw new Error('日记在追加后已有修改，撤销未执行');
    }
    await upsertJournalEntry({
      date: action.date,
      lifeLog: action.previousLifeLog,
      showInLibrary: action.previousShowInLibrary,
    });
    return;
  }

  if (action.kind === 'agent-undo-token') {
    const res = await undoAgentActionViaBridge({
      undoToken: action.undoToken,
      toolName: action.toolName,
      summary: action.label,
    });
    if (!res.ok) {
      throw new Error(res.message || '撤销智能体操作失败');
    }
    return;
  }

  if (action.previousReview) {
    await saveWeeklyReview({
      id: action.previousReview.id,
      startDate: action.previousReview.startDate,
      endDate: action.previousReview.endDate,
      content: action.previousReview.content,
      nextWeekPlan: action.previousReview.nextWeekPlan,
      statsSnapshot: action.previousReview.statsSnapshot,
    });
    return;
  }

  await softDeleteWeeklyReview(action.createdReviewId);
};
