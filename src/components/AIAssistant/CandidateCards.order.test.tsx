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
    clarificationQuestions: [],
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
    weeklyReviewDraft: null,
    focusCandidates: [],
    habitRecordCandidates: [],
    habitCandidates: [],
    memoryDrafts: [],
    sleepCandidate: null,
    dietCandidates: [],
    waterCandidate: null,
    unclassifiedText: '',
  },
});

const createDietRecordResult = (): AIAssistantParseResult => ({
  ...createResult(),
  parsed: {
    ...createResult().parsed,
    tasks: [],
    dailySummaryDraft: null,
    sleepCandidate: {
      date: '2026-04-19',
      bedtime: '01:30',
      wakeTime: '07:20',
    },
    dietCandidates: [
      {
        date: '2026-04-19',
        mealType: 'lunch',
        itemsText: '米饭和鸡胸肉',
      },
    ],
    waterCandidate: {
      date: '2026-04-19',
      intakes: [
        {
          amount: 300,
        },
      ],
    },
  },
});

const createZeroDurationFocusResult = (): AIAssistantParseResult => ({
  ...createResult(),
  parsed: {
    ...createResult().parsed,
    tasks: [],
    dailySummaryDraft: null,
    focusCandidates: [
      {
        date: '2026-04-19',
        startTime: '10:00',
        endTime: '10:00',
        duration: 30,
        tag: 'zero-duration',
      },
    ],
  },
});

const createDurationOnlyFocusResult = (): AIAssistantParseResult => ({
  ...createResult(),
  parsed: {
    ...createResult().parsed,
    tasks: [],
    dailySummaryDraft: null,
    focusCandidates: [
      {
        date: '2026-04-19',
        duration: 30,
        tag: 'duration-only',
      },
    ],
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

  it('keeps diet -> water -> sleep ordering for diet-record entry', () => {
    render(<CandidateCards result={createDietRecordResult()} entrySource="diet-record" />);

    const dietTitle = screen.getByText('饮食补记候选');
    const waterTitle = screen.getByText('饮水补记候选');
    const sleepTitle = screen.getByText('睡眠补记候选');

    expect(
      dietTitle.compareDocumentPosition(waterTitle) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      waterTitle.compareDocumentPosition(sleepTitle) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('disables focus confirmation for zero-duration time ranges', () => {
    render(<CandidateCards result={createZeroDurationFocusResult()} onConfirmFocus={() => {}} />);

    expect(screen.getByRole('button')).toBeDisabled();
  });

  it('keeps focus confirmation enabled when duration-only input is valid', () => {
    render(<CandidateCards result={createDurationOnlyFocusResult()} onConfirmFocus={() => {}} />);

    expect(screen.getByRole('button')).toBeEnabled();
  });
});
