import { describe, expect, it } from 'vitest';
import type { AIAssistantTaskUpdateCandidate } from '../types/ai';
import type { Task } from '../types';
import {
  buildAIAssistantAutoActionPlan,
  isLowRiskTaskStatusUpdateCandidate,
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
});
