// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { createAIActionExecutor } from './aiActionExecutor';
import {
  AI_CHAT_FIXTURE_ACTIVE_DATE,
  AI_CHAT_FIXTURE_NOW,
  AI_CHAT_FIXTURE_TOMORROW,
  createAIChatTaskFixtures,
} from '../shared/ai/chatScenarioFixtures';
import type { Task, WeeklyReview } from '../types';
import type { AIActionProposal } from '../types/ai';

const WEEK_RANGE = {
  start: '2026-05-18',
  end: AI_CHAT_FIXTURE_ACTIVE_DATE,
};

const createProposal = (
  overrides: Partial<AIActionProposal> = {},
): AIActionProposal => ({
  id: 'proposal-1',
  sessionId: 'session-1',
  messageId: 'message-1',
  toolName: 'task.markStatus',
  title: '标记任务完成',
  summary: '将“统计页导出”标记为完成',
  arguments: {
    taskId: 'task-export-1',
    status: 'completed',
  },
  riskLevel: 'low',
  executionMode: 'auto',
  confidence: 0.9,
  targetRefs: [
    {
      sourceType: 'task',
      sourceId: 'task-export-1',
      label: '统计页导出',
      date: AI_CHAT_FIXTURE_ACTIVE_DATE,
    },
  ],
  createdAt: AI_CHAT_FIXTURE_NOW,
  status: 'pending',
  ...overrides,
});

const createHarness = () => {
  const taskFixtures = createAIChatTaskFixtures();
  const tasks: Task[] = [{ ...taskFixtures.uniqueExportTask }];
  const journals = {
    [AI_CHAT_FIXTURE_ACTIVE_DATE]: {
      date: AI_CHAT_FIXTURE_ACTIVE_DATE,
      lifeLog: '旧记录',
      showInLibrary: true,
      updatedAt: AI_CHAT_FIXTURE_NOW,
    },
  };
  const weeklyReviews: WeeklyReview[] = [
    {
      id: 'weekly-review-1',
      startDate: WEEK_RANGE.start,
      endDate: WEEK_RANGE.end,
      content: '旧周回顾',
      nextWeekPlan: '旧计划',
      createdAt: AI_CHAT_FIXTURE_NOW,
      updatedAt: AI_CHAT_FIXTURE_NOW,
      deletedAt: null,
    },
  ];

  const taskCommands = {
    updateTaskFields: vi.fn(async (
      taskId: string,
      patch: Partial<Task>,
      nowIso?: string,
    ) => {
      const index = tasks.findIndex((task) => task.id === taskId);
      if (index < 0) {
        return { changed: false, tasks };
      }

      tasks[index] = {
        ...tasks[index],
        ...patch,
        updatedAt: nowIso ?? tasks[index].updatedAt,
      };
      return {
        changed: true,
        task: tasks[index],
        tasks,
      };
    }),
    restoreDeletedTask: vi.fn(async (taskId: string) => ({
      changed: true,
      task: tasks.find((task) => task.id === taskId),
      tasks,
    })),
    softDeleteTask: vi.fn(async (taskId: string) => ({
      changed: true,
      task: tasks.find((task) => task.id === taskId),
      tasks,
    })),
  };
  const journalCommands = {
    upsertJournalEntry: vi.fn(async (payload: {
      date: string;
      lifeLog: string;
      showInLibrary?: boolean;
    }) => {
      journals[payload.date] = {
        date: payload.date,
        lifeLog: payload.lifeLog,
        showInLibrary: payload.showInLibrary,
        updatedAt: AI_CHAT_FIXTURE_NOW,
      };
      return {
        entry: journals[payload.date],
        journals,
      };
    }),
  };
  const aiAssistantCommands = {
    confirmTaskCandidate: vi.fn(async (
      candidate: { title: string },
      _options?: unknown,
    ) => {
      const createdTask: Task = {
        id: 'task-created-1',
        title: candidate.title,
        status: 'todo',
        isDailyPlan: false,
        timeSpent: 0,
        createdAt: AI_CHAT_FIXTURE_NOW,
        updatedAt: AI_CHAT_FIXTURE_NOW,
      };
      tasks.push(createdTask);
      return {
        task: createdTask,
        tasks,
        created: true,
      };
    }),
    appendDailySummaryDraft: vi.fn(async (input: {
      date: string;
      appendText: string;
      showInLibrary?: boolean;
    }) => {
      const previous = journals[input.date]?.lifeLog ?? '';
      journals[input.date] = {
        date: input.date,
        lifeLog: previous ? `${previous}\n\n${input.appendText}` : input.appendText,
        showInLibrary: input.showInLibrary ?? journals[input.date]?.showInLibrary,
        updatedAt: AI_CHAT_FIXTURE_NOW,
      };
      return {
        entry: journals[input.date],
        journals,
      };
    }),
    confirmWeeklyReviewDraft: vi.fn(async (input: {
      startDate: string;
      endDate: string;
      draft: {
        contentAppend?: string;
        nextWeekPlanAppend?: string;
      };
    }) => {
      const review = weeklyReviews[0];
      weeklyReviews[0] = {
        ...review,
        content: `${review.content}\n\n${input.draft.contentAppend ?? ''}`.trim(),
        nextWeekPlan: `${review.nextWeekPlan ?? ''}\n\n${input.draft.nextWeekPlanAppend ?? ''}`.trim(),
        updatedAt: AI_CHAT_FIXTURE_NOW,
      };
      return {
        review: weeklyReviews[0],
        reviews: weeklyReviews,
        created: false,
      };
    }),
  };
  const weeklyReviewCommands = {
    saveWeeklyReview: vi.fn(async (input: {
      id?: string;
      startDate: string;
      endDate: string;
      content: string;
      nextWeekPlan?: string;
    }) => {
      const index = weeklyReviews.findIndex((review) => review.id === input.id);
      const nextReview: WeeklyReview = {
        id: input.id ?? 'weekly-review-created',
        startDate: input.startDate,
        endDate: input.endDate,
        content: input.content,
        nextWeekPlan: input.nextWeekPlan,
        createdAt: AI_CHAT_FIXTURE_NOW,
        updatedAt: AI_CHAT_FIXTURE_NOW,
        deletedAt: null,
      };
      if (index >= 0) {
        weeklyReviews[index] = nextReview;
      } else {
        weeklyReviews.push(nextReview);
      }
      return {
        review: nextReview,
        reviews: weeklyReviews,
        created: index < 0,
      };
    }),
    softDeleteWeeklyReview: vi.fn(),
  };
  const executor = createAIActionExecutor({
    taskRepo: {
      findById: vi.fn(async (taskId: string) => tasks.find((task) => task.id === taskId)),
    },
    taskCommands,
    journalRepo: {
      readAll: vi.fn(async () => journals),
    },
    journalCommands,
    weeklyReviewRepo: {
      readAll: vi.fn(async () => weeklyReviews),
    },
    weeklyReviewCommands,
    aiAssistantCommands,
    createId: () => 'execution-1',
  });

  return {
    executor,
    tasks,
    journals,
    weeklyReviews,
    taskCommands,
    journalCommands,
    aiAssistantCommands,
    weeklyReviewCommands,
  };
};

describe('aiActionExecutor', () => {
  it('executes task.markStatus through task commands and records undo state', async () => {
    const { executor, tasks, taskCommands } = createHarness();

    const result = await executor.executeAIActionProposal({
      proposal: createProposal(),
      activeDate: AI_CHAT_FIXTURE_ACTIVE_DATE,
      weekRange: WEEK_RANGE,
      executor: 'auto',
      nowIso: AI_CHAT_FIXTURE_NOW,
    });

    expect(taskCommands.updateTaskFields).toHaveBeenCalledWith(
      'task-export-1',
      { status: 'completed' },
      AI_CHAT_FIXTURE_NOW,
    );
    expect(tasks[0]?.status).toBe('completed');
    expect(result.execution.undoPayload).toMatchObject({
      kind: 'task.updateFields',
      taskId: 'task-export-1',
      previousFields: {
        status: 'todo',
      },
      nextFields: {
        status: 'completed',
      },
    });
  });

  it('executes task.updateFields for planDate and undo restores the previous date', async () => {
    const { executor, tasks } = createHarness();

    const result = await executor.executeAIActionProposal({
      proposal: createProposal({
        toolName: 'task.updateFields',
        arguments: {
          taskId: 'task-export-1',
          changes: {
            planDate: AI_CHAT_FIXTURE_TOMORROW,
          },
        },
      }),
      activeDate: AI_CHAT_FIXTURE_ACTIVE_DATE,
      weekRange: WEEK_RANGE,
      executor: 'auto',
      nowIso: AI_CHAT_FIXTURE_NOW,
    });

    expect(tasks[0]?.planDate).toBe(AI_CHAT_FIXTURE_TOMORROW);

    const undone = await executor.undoAIActionExecution(result.execution, {
      nowIso: '2026-05-24T10:00:00.000Z',
    });

    expect(tasks[0]?.planDate).toBe(AI_CHAT_FIXTURE_ACTIVE_DATE);
    expect(undone.undoneAt).toBe('2026-05-24T10:00:00.000Z');
  });

  it('executes journal.appendDailySummary and undo restores the previous text', async () => {
    const { executor, journals, aiAssistantCommands, journalCommands } = createHarness();

    const result = await executor.executeAIActionProposal({
      proposal: createProposal({
        toolName: 'journal.appendDailySummary',
        arguments: {
          date: AI_CHAT_FIXTURE_ACTIVE_DATE,
          appendText: '追加内容',
        },
      }),
      activeDate: AI_CHAT_FIXTURE_ACTIVE_DATE,
      weekRange: WEEK_RANGE,
      executor: 'auto',
      nowIso: AI_CHAT_FIXTURE_NOW,
    });

    expect(aiAssistantCommands.appendDailySummaryDraft).toHaveBeenCalled();
    expect(journals[AI_CHAT_FIXTURE_ACTIVE_DATE]?.lifeLog).toContain('追加内容');

    await executor.undoAIActionExecution(result.execution, {
      nowIso: '2026-05-24T10:00:00.000Z',
    });

    expect(journalCommands.upsertJournalEntry).toHaveBeenCalled();
    expect(journals[AI_CHAT_FIXTURE_ACTIVE_DATE]?.lifeLog).toBe('旧记录');
  });

  it('executes weeklyReview.append through AI assistant commands', async () => {
    const { executor, weeklyReviews, aiAssistantCommands } = createHarness();

    await executor.executeAIActionProposal({
      proposal: createProposal({
        toolName: 'weeklyReview.append',
        arguments: {
          weekStartDate: WEEK_RANGE.start,
          appendText: '新周回顾',
        },
      }),
      activeDate: AI_CHAT_FIXTURE_ACTIVE_DATE,
      weekRange: WEEK_RANGE,
      executor: 'user-confirmed',
      nowIso: AI_CHAT_FIXTURE_NOW,
    });

    expect(aiAssistantCommands.confirmWeeklyReviewDraft).toHaveBeenCalledWith(
      {
        startDate: WEEK_RANGE.start,
        endDate: WEEK_RANGE.end,
        draft: {
          contentAppend: '新周回顾',
        },
      },
      AI_CHAT_FIXTURE_NOW,
    );
    expect(weeklyReviews[0]?.content).toContain('新周回顾');
  });

  it('undo restores a snapshot-restore payload through the task restore command', async () => {
    const { executor, taskCommands } = createHarness();

    const undone = await executor.undoAIActionExecution({
      id: 'execution-snapshot-task',
      proposalId: 'proposal-1',
      executedAt: AI_CHAT_FIXTURE_NOW,
      executor: 'user-confirmed',
      commandName: 'task.softDelete',
      resultSummary: '已将任务移入回收站',
      undoAvailable: true,
      undoPayload: {
        kind: 'snapshot-restore',
        domain: 'task',
        record: { id: 'task-export-1' },
      },
    }, { nowIso: '2026-05-24T10:00:00.000Z' });

    expect(taskCommands.restoreDeletedTask).toHaveBeenCalledWith(
      'task-export-1',
      '2026-05-24T10:00:00.000Z',
    );
    expect(undone.undoneAt).toBe('2026-05-24T10:00:00.000Z');
  });

  it('undo restores a snapshot-restore payload through weekly review save command', async () => {
    const { executor, weeklyReviews, weeklyReviewCommands } = createHarness();

    await executor.undoAIActionExecution({
      id: 'execution-snapshot-review',
      proposalId: 'proposal-1',
      executedAt: AI_CHAT_FIXTURE_NOW,
      executor: 'user-confirmed',
      commandName: 'weeklyReview.softDelete',
      resultSummary: '已删除周回顾',
      undoAvailable: true,
      undoPayload: {
        kind: 'snapshot-restore',
        domain: 'weeklyReview',
        record: {
          id: 'weekly-review-1',
          startDate: WEEK_RANGE.start,
          endDate: WEEK_RANGE.end,
          content: '旧周回顾',
          nextWeekPlan: '旧计划',
        },
      },
    }, { nowIso: '2026-05-24T10:00:00.000Z' });

    expect(weeklyReviewCommands.saveWeeklyReview).toHaveBeenCalledWith(
      {
        id: 'weekly-review-1',
        startDate: WEEK_RANGE.start,
        endDate: WEEK_RANGE.end,
        content: '旧周回顾',
        nextWeekPlan: '旧计划',
        statsSnapshot: undefined,
      },
      '2026-05-24T10:00:00.000Z',
    );
    expect(weeklyReviews[0]?.content).toBe('旧周回顾');
  });

  it('rejects snapshot restore for domains without a registered undo command', async () => {
    const { executor } = createHarness();

    await expect(executor.undoAIActionExecution({
      id: 'execution-snapshot-unknown',
      proposalId: 'proposal-1',
      executedAt: AI_CHAT_FIXTURE_NOW,
      executor: 'user-confirmed',
      commandName: 'sleep.softDelete',
      resultSummary: '已删除睡眠记录',
      undoAvailable: true,
      undoPayload: {
        kind: 'snapshot-restore',
        domain: 'sleep',
        record: { id: 'sleep-1' },
      },
    })).rejects.toThrow('Snapshot restore is not supported for domain: sleep');
  });

  it('creates a task via task.create and rolls it back into the recycle bin on undo', async () => {
    const { executor, tasks, aiAssistantCommands, taskCommands } = createHarness();

    const result = await executor.executeAIActionProposal({
      proposal: createProposal({
        toolName: 'task.create',
        title: '新建任务',
        summary: '新建任务「写周报」',
        arguments: {
          title: '写周报',
        },
      }),
      activeDate: AI_CHAT_FIXTURE_ACTIVE_DATE,
      weekRange: WEEK_RANGE,
      executor: 'auto',
      nowIso: AI_CHAT_FIXTURE_NOW,
    });

    expect(aiAssistantCommands.confirmTaskCandidate).toHaveBeenCalledWith(
      expect.objectContaining({
        title: '写周报',
        isDailyPlan: false,
      }),
      expect.objectContaining({
        defaultPlanDate: AI_CHAT_FIXTURE_ACTIVE_DATE,
      }),
    );
    expect(tasks.some((task) => task.id === 'task-created-1')).toBe(true);
    expect(result.execution.undoPayload).toMatchObject({
      kind: 'create-rollback',
      domain: 'task',
      recordId: 'task-created-1',
    });

    await executor.undoAIActionExecution(result.execution, {
      nowIso: '2026-05-24T10:00:00.000Z',
    });

    expect(taskCommands.softDeleteTask).toHaveBeenCalledWith(
      'task-created-1',
      '2026-05-24T10:00:00.000Z',
    );
  });

  it('soft-deletes a task via task.softDelete and restores the snapshot on undo', async () => {
    const { executor, taskCommands } = createHarness();

    const result = await executor.executeAIActionProposal({
      proposal: createProposal({
        toolName: 'task.softDelete',
        title: '删除任务',
        summary: '将“统计页导出”移入回收站',
        riskLevel: 'high',
        executionMode: 'confirm',
        arguments: {
          taskId: 'task-export-1',
        },
      }),
      activeDate: AI_CHAT_FIXTURE_ACTIVE_DATE,
      weekRange: WEEK_RANGE,
      executor: 'user-confirmed',
      nowIso: AI_CHAT_FIXTURE_NOW,
    });

    expect(taskCommands.softDeleteTask).toHaveBeenCalledWith(
      'task-export-1',
      AI_CHAT_FIXTURE_NOW,
    );
    expect(result.execution.undoPayload).toMatchObject({
      kind: 'snapshot-restore',
      domain: 'task',
      record: {
        id: 'task-export-1',
      },
    });

    await executor.undoAIActionExecution(result.execution, {
      nowIso: '2026-05-24T10:00:00.000Z',
    });

    expect(taskCommands.restoreDeletedTask).toHaveBeenCalledWith(
      'task-export-1',
      '2026-05-24T10:00:00.000Z',
    );
  });

  it('rejects soft-deleting a task that does not exist', async () => {
    const { executor, taskCommands } = createHarness();

    await expect(executor.executeAIActionProposal({
      proposal: createProposal({
        toolName: 'task.softDelete',
        title: '删除任务',
        summary: '将“统计页导出”移入回收站',
        riskLevel: 'high',
        executionMode: 'confirm',
        arguments: {
          taskId: 'task-missing-1',
        },
      }),
      activeDate: AI_CHAT_FIXTURE_ACTIVE_DATE,
      weekRange: WEEK_RANGE,
      executor: 'user-confirmed',
      nowIso: AI_CHAT_FIXTURE_NOW,
    })).rejects.toThrow('Task not found for AI action');

    expect(taskCommands.softDeleteTask).not.toHaveBeenCalled();
  });

  it('rejects unknown and blocked proposals', async () => {
    const { executor, taskCommands } = createHarness();

    await expect(executor.executeAIActionProposal({
      proposal: createProposal({ toolName: 'unknown.tool' }),
      activeDate: AI_CHAT_FIXTURE_ACTIVE_DATE,
      weekRange: WEEK_RANGE,
      executor: 'auto',
      nowIso: AI_CHAT_FIXTURE_NOW,
    })).rejects.toThrow('Unsupported AI action tool');

    await expect(executor.executeAIActionProposal({
      proposal: createProposal({
        toolName: 'blocked.delete',
        riskLevel: 'blocked',
        executionMode: 'blocked',
      }),
      activeDate: AI_CHAT_FIXTURE_ACTIVE_DATE,
      weekRange: WEEK_RANGE,
      executor: 'auto',
      nowIso: AI_CHAT_FIXTURE_NOW,
    })).rejects.toThrow('Blocked AI action cannot be executed');

    expect(taskCommands.updateTaskFields).not.toHaveBeenCalled();
  });
});
