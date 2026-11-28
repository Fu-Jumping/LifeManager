import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { describe, expect, it } from 'vitest';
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

// 双澄清面收口（2026-11-11 拍板）：候选页签澄清问题只读展示，
// 回答入口唯一为对话输入框上方的提问卡片（Dock）。
describe('CandidateCards clarification questions', () => {
  it('renders clarification questions read-only with option labels and a dock hint', () => {
    render(<CandidateCards result={createResult()} />);

    expect(screen.getByText('这件事要安排在今天还是明天？')).toBeInTheDocument();
    expect(screen.getByText('这更像新任务还是已有安排调整？')).toBeInTheDocument();
    // 选项以纯文本列出，不再有可点选控件。
    expect(screen.getByText('可选项：今天 / 明天')).toBeInTheDocument();
    expect(screen.getByText('可选项：新任务 / 已有安排调整')).toBeInTheDocument();
    expect(screen.queryByRole('radio', { name: '明天' })).not.toBeInTheDocument();
    expect(screen.queryByRole('checkbox', { name: '新任务' })).not.toBeInTheDocument();
    // 只读问题节点携带 question id 供定位。
    const questions = screen.getAllByTestId('ai-clarification-readonly-question');
    expect(questions).toHaveLength(2);
    expect(questions[0]).toHaveAttribute('data-question-id', 'schedule-day');
    expect(questions[1]).toHaveAttribute('data-question-id', 'task-type');
  });

  it('points users to the dock above the composer as the single answer entry', () => {
    render(<CandidateCards result={createResult()} />);

    expect(
      screen.getByText('请在对话输入框上方的提问卡片中回答；回答后会连同本轮内容重新整理。'),
    ).toBeInTheDocument();
    // 旧「补充信息后继续解析」追问卡（TextArea + 提交按钮）已随收口移除。
    expect(screen.queryByTestId('ai-follow-up-input')).not.toBeInTheDocument();
    expect(screen.queryByTestId('ai-follow-up-submit')).not.toBeInTheDocument();
  });

  it('keeps the free-text notes alert and skips the question card when no questions exist', () => {
    render(<CandidateCards result={createResult({ clarificationQuestions: [] })} />);

    expect(screen.queryByText('这件事要安排在今天还是明天？')).not.toBeInTheDocument();
    expect(screen.getByText('AI 还需要你补充的信息')).toBeInTheDocument();
    expect(screen.queryByTestId('ai-clarification-readonly-question')).not.toBeInTheDocument();
  });
});
