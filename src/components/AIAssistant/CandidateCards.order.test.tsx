import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { describe, expect, it } from 'vitest';
import type { AIAssistantParseResult } from '../../types/ai';
import CandidateCards from './CandidateCards';

const createResult = (): AIAssistantParseResult => ({
  ok: true,
  providerPreset: 'openai',
  providerKind: 'openai-compatible',
  normalizedBaseUrl: 'https://api.openai.com/v1',
  normalizedModel: 'gpt-4.1-mini',
  surface: 'responses',
  readiness: 'green',
  parsedAt: '2026-04-18T12:00:00.000Z',
  latencyMs: 100,
  message: '解析完成',
  warnings: [],
  error: null,
  parsed: {
    clarifications: [],
    tasks: [
      {
        title: '处理统计页导出问题',
        isDailyPlan: false,
      },
    ],
    taskUpdates: [],
    dailySummaryDraft: {
      appendText: '今天完成了统计页导出问题处理。',
    },
    tomorrowPlanDraft: {
      appendText: '明天联系导师。',
    },
    weeklyReviewDraft: null,
    memoryDrafts: [],
    sleepCandidate: null,
    dietCandidates: [],
    waterCandidate: null,
    unclassifiedText: '',
  },
});

describe('CandidateCards section ordering', () => {
  it('prioritizes summary drafts ahead of task cards for daily-summary entry', () => {
    render(<CandidateCards result={createResult()} entrySource="daily-summary" />);

    const dailySummaryTitle = screen.getByText('今日总结草稿');
    const taskTitle = screen.getByText('任务候选');

    expect(
      dailySummaryTitle.compareDocumentPosition(taskTitle) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('keeps task cards ahead of summary drafts for task-manager entry', () => {
    render(<CandidateCards result={createResult()} entrySource="task-manager" />);

    const taskTitle = screen.getByText('任务候选');
    const dailySummaryTitle = screen.getByText('今日总结草稿');

    expect(
      taskTitle.compareDocumentPosition(dailySummaryTitle) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });
});
