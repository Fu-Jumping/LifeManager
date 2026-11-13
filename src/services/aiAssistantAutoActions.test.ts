import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AIAssistantTaskUpdateCandidate } from '../types/ai';
import type { Task } from '../types';
const { upsertJournalEntryMock, journalReadAllMock } = vi.hoisted(() => ({
  upsertJournalEntryMock: vi.fn(async () => ({ success: true, journals: {} })),
  journalReadAllMock: vi.fn(async () => ({})),
}));

vi.mock('../commands/journals', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../commands/journals')>();
  return {
    ...actual,
    upsertJournalEntry: upsertJournalEntryMock,
  };
});

vi.mock('../repositories/journalRepository', () => ({
  journalRepository: {
    readAll: journalReadAllMock,
  },
}));

import {
  buildAIAssistantAutoActionPlan,
  isLowRiskTaskStatusUpdateCandidate,
  undoAIAssistantAutoAction,
} from './aiAssistantAutoActions';

const buildTask = (overrides: Partial<Task> = {}): Task => ({
  id: 'task-1',
  title: '统计页导出问题',
  description: '收尾',
  status: 'todo',
  isDailyPlan: false,
  timeSpent: 0,
  createdAt: '2026-05-06T08:00:00.000Z',
  updatedAt: '2026-05-06T08:00:00.000Z',
  ...overrides,
});

describe('aiAssistantAutoActions', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('treats a status-only task update as low risk', () => {
    const candidate: AIAssistantTaskUpdateCandidate = {
      targetHint: '统计页导出问题',
      status: 'completed',
    };

    expect(isLowRiskTaskStatusUpdateCandidate(candidate)).toBe(true);
  });

  it('does not treat title edits as low risk task updates', () => {
    const candidate: AIAssistantTaskUpdateCandidate = {
      targetHint: '统计页导出问题',
      title: '新的标题',
      status: 'completed',
    };

    expect(isLowRiskTaskStatusUpdateCandidate(candidate)).toBe(false);
  });

  it('builds an auto-action plan for safe task status updates and append-only drafts', () => {
    const plan = buildAIAssistantAutoActionPlan({
      payload: {
        clarifications: [],
        clarificationQuestions: [],
        tasks: [],
        taskUpdates: [
          {
            targetHint: '统计页导出问题',
            status: 'completed',
          },
        ],
        dailySummaryDraft: {
          appendText: '今天把统计页导出问题处理掉了。',
        },
        weeklyReviewDraft: {
          contentAppend: '这周把统计页导出问题处理掉了。',
        },
        sleepCandidate: null,
        focusCandidates: [],
        dietCandidates: [],
        habitRecordCandidates: [],
        habitCandidates: [],
        waterCandidate: null,
        memoryDrafts: [],
        unclassifiedText: '',
      },
      availableTasks: [buildTask()],
      source: 'weekly-review',
    });

    expect(plan.taskStatusUpdates).toHaveLength(1);
    expect(plan.taskStatusUpdates[0]).toMatchObject({
      taskId: 'task-1',
      nextStatus: 'completed',
    });
    expect(plan.dailySummaryAppend).toBe(true);
    expect(plan.weeklyReviewAppend).toBe(true);
  });

  it('retains daily summary visibility metadata inside the auto-action plan', () => {
    const plan = buildAIAssistantAutoActionPlan({
      payload: {
        clarifications: [],
        clarificationQuestions: [],
        tasks: [],
        taskUpdates: [],
        dailySummaryDraft: {
          appendText: 'Auto summary line',
          showInLibrary: false,
        },
        weeklyReviewDraft: null,
        sleepCandidate: null,
        focusCandidates: [],
        dietCandidates: [],
        habitRecordCandidates: [],
        habitCandidates: [],
        waterCandidate: null,
        memoryDrafts: [],
        unclassifiedText: '',
      },
      availableTasks: [],
      source: 'daily-summary',
    });

    expect(plan.dailySummaryDraft).toEqual({
      appendText: 'Auto summary line',
      showInLibrary: false,
    });
    expect(plan.dailySummaryAppend).toBe(true);
  });

  it('does not auto-execute project task status candidates through the legacy task update path', () => {
    const plan = buildAIAssistantAutoActionPlan({
      payload: {
        clarifications: [],
        clarificationQuestions: [],
        tasks: [],
        taskUpdates: [
          {
            targetHint: 'sync beta',
            selectedTaskId: 'task-project-1',
            status: 'completed',
          },
        ],
        dailySummaryDraft: null,
        weeklyReviewDraft: null,
        sleepCandidate: null,
        focusCandidates: [],
        dietCandidates: [],
        habitRecordCandidates: [],
        habitCandidates: [],
        waterCandidate: null,
        memoryDrafts: [],
        unclassifiedText: '',
      },
      availableTasks: [buildTask({
        id: 'task-project-1',
        title: 'sync beta',
        dateMode: 'progress',
        progressConfig: {
          type: 'count',
          total: 10,
          unit: '次',
          currentCount: 4,
        },
        projectMeta: {
          kind: 'continuous',
          status: 'in_progress',
        },
      })],
      source: 'daily-summary',
    });

    expect(plan.taskStatusUpdates).toHaveLength(0);
  });

  it('restores daily summary visibility metadata when undoing an auto append', async () => {
    // 2026-11-12 撤销保护：日记仍处于「追加后原样」状态时才允许回滚。
    journalReadAllMock.mockResolvedValue({
      '2026-05-07': {
        date: '2026-05-07',
        lifeLog: 'existing text\n\nauto appended',
        showInLibrary: false,
      },
    });
    await undoAIAssistantAutoAction({
      id: 'undo-1',
      kind: 'daily-summary-append',
      label: 'undo daily summary append',
      date: '2026-05-07',
      previousLifeLog: 'existing text',
      previousShowInLibrary: false,
      appendText: 'auto appended',
      executedAt: '2026-05-07T08:00:00.000Z',
    });

    expect(upsertJournalEntryMock).toHaveBeenCalledWith({
      date: '2026-05-07',
      lifeLog: 'existing text',
      showInLibrary: false,
    });
  });

  it('refuses to undo a daily summary append when the journal was edited afterwards', async () => {
    journalReadAllMock.mockResolvedValue({
      '2026-05-07': {
        date: '2026-05-07',
        lifeLog: 'existing text\n\nauto appended\n\n手工补充',
        showInLibrary: false,
      },
    });
    await expect(
      undoAIAssistantAutoAction({
        id: 'undo-2',
        kind: 'daily-summary-append',
        label: 'undo daily summary append',
        date: '2026-05-07',
        previousLifeLog: 'existing text',
        previousShowInLibrary: false,
        appendText: 'auto appended',
        executedAt: '2026-05-07T08:00:00.000Z',
      }),
    ).rejects.toThrow('日记在追加后已有修改，撤销未执行');
    expect(upsertJournalEntryMock).not.toHaveBeenCalled();
  });
});
