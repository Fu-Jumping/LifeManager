import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { describe, expect, it, vi } from 'vitest';
import type { AIAssistantParseResult } from '../../types/ai';
import CandidateCards from './CandidateCards';

const createResult = (
  parsedOverrides: Record<string, unknown> = {},
): AIAssistantParseResult => ({
  ok: true,
  providerPreset: 'openai',
  providerKind: 'openai-compatible',
  normalizedBaseUrl: 'https://api.openai.com/v1',
  normalizedModel: 'gpt-4.1-mini',
  surface: 'responses',
  readiness: 'green',
  parsedAt: '2026-04-24T12:00:00.000Z',
  latencyMs: 120,
  message: '解析完成',
  warnings: [],
  error: null,
  parsed: {
    clarifications: ['请先确认这是安排在今天还是明天'],
    clarificationQuestions: [
      {
        id: 'schedule-day',
        question: '这件事要安排在今天还是明天？',
        selectionMode: 'single',
        options: [
          { id: 'today', label: '今天', contextAppend: '这件事安排在今天处理。' },
          { id: 'tomorrow', label: '明天', contextAppend: '这件事安排在明天处理。' },
        ],
      },
      {
        id: 'task-type',
        question: '这更像新任务还是已有安排调整？',
        selectionMode: 'multiple',
        options: [
          { id: 'new-task', label: '新任务', contextAppend: '按新任务候选处理。' },
          { id: 'task-update', label: '已有安排调整', contextAppend: '优先按任务更新候选处理。' },
        ],
      },
    ],
    tasks: [],
    taskUpdates: [],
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
    ...parsedOverrides,
  },
});

describe('CandidateCards clarification questions', () => {
  it('renders single and multiple choice clarification controls and keeps submit disabled until answered', () => {
    const onSelectionChange = vi.fn();
    render(
      <CandidateCards
        result={createResult()}
        clarificationSelections={{}}
        onClarificationSelectionChange={onSelectionChange}
        followUpValue=""
        onFollowUpChange={vi.fn()}
        onFollowUpSubmit={vi.fn()}
        followUpSubmitDisabled
      />,
    );

    expect(screen.getByText('这件事要安排在今天还是明天？')).toBeInTheDocument();
    expect(screen.getByText('这更像新任务还是已有安排调整？')).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: '明天' })).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: '新任务' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '带着这些回答继续解析' })).toBeDisabled();

    fireEvent.click(screen.getByRole('radio', { name: '明天' }));
    expect(onSelectionChange).toHaveBeenCalledWith('schedule-day', ['tomorrow']);
  });

  it('falls back to the current text-only follow-up flow when no clarification questions are present', () => {
    render(
      <CandidateCards
        result={createResult({ clarificationQuestions: [] })}
        followUpValue=""
        onFollowUpChange={vi.fn()}
        onFollowUpSubmit={vi.fn()}
      />,
    );

    expect(screen.queryByText('这件事要安排在今天还是明天？')).not.toBeInTheDocument();
    expect(screen.getByText('AI 还需要你补充的信息')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '带着补充重新解析' })).toBeDisabled();
  });
});
