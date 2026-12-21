import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { describe, expect, it, vi } from 'vitest';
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
      naps: [
        {
          startTime: '13:10',
          endTime: '13:40',
          duration: 30,
          note: '午睡恢复',
        },
      ],
    },
    dietCandidates: [
      {
        date: '2026-04-19',
        mealType: 'lunch',
        name: '米饭和鸡胸肉',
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

  it('keeps sleep -> diet -> water ordering for health-record entry', () => {
    render(<CandidateCards result={createDietRecordResult()} entrySource="health-record" />);

    const sleepTitle = screen.getByText('睡眠补记候选');
    const dietTitle = screen.getByText('饮食补记候选');
    const waterTitle = screen.getByText('饮水补记候选');

    expect(
      sleepTitle.compareDocumentPosition(dietTitle) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      dietTitle.compareDocumentPosition(waterTitle) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('renders localized meal labels for diet candidates', () => {
    render(<CandidateCards result={createDietRecordResult()} entrySource="diet-record" />);

    expect(screen.getByText('午餐')).toBeInTheDocument();
  });

  it('renders sleep nap summary labels and allows appending nap rows in sleep edit mode', () => {
    const onSleepChange = vi.fn();
    render(
      <CandidateCards
        result={createDietRecordResult()}
        onConfirmSleep={() => {}}
        onSleepChange={onSleepChange}
      />,
    );

    expect(screen.getByText('午睡 13:10-13:40 (30 分钟)')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('ai-sleep-toggle-edit'));
    fireEvent.click(screen.getByTestId('ai-sleep-add-nap'));

    expect(onSleepChange).toHaveBeenCalledWith(expect.objectContaining({
      naps: [
        expect.objectContaining({
          startTime: '13:10',
          endTime: '13:40',
          duration: 30,
        }),
        {},
      ],
    }));
  });

  it('only exposes the six official diet feeling options when editing diet candidates', async () => {
    const getSelectTrigger = (container: HTMLElement): HTMLElement =>
      (container.querySelector('.ant-select-selector') as HTMLElement | null) ?? container;

    render(
      <CandidateCards
        result={createDietRecordResult()}
        onConfirmDiet={() => {}}
        onDietChange={() => {}}
      />,
    );

    fireEvent.click(screen.getByTestId('ai-diet-toggle-edit-0'));
    fireEvent.mouseDown(getSelectTrigger(screen.getByTestId('ai-diet-feeling-0')));

    expect(await screen.findByText('没饱')).toBeInTheDocument();
    expect(screen.getByText('正好')).toBeInTheDocument();
    expect(screen.getByText('饱了')).toBeInTheDocument();
    expect(screen.getByText('吃撑')).toBeInTheDocument();
    expect(screen.getByText('难吃')).toBeInTheDocument();
    expect(screen.getByText('好吃')).toBeInTheDocument();
    expect(screen.queryByText('一般')).not.toBeInTheDocument();
    expect(screen.queryByText('精力充沛')).not.toBeInTheDocument();
    expect(screen.queryByText('疲惫')).not.toBeInTheDocument();
  });

  it('disables focus confirmation for zero-duration time ranges', () => {
    render(<CandidateCards result={createZeroDurationFocusResult()} onConfirmFocus={() => {}} />);

    expect(screen.getByRole('button')).toBeDisabled();
  });

  it('disables focus confirmation when only duration is provided', () => {
    render(<CandidateCards result={createDurationOnlyFocusResult()} onConfirmFocus={() => {}} />);

    expect(screen.getByRole('button')).toBeDisabled();
    expect(screen.getByText('缺少开始或结束时间')).toBeInTheDocument();
  });

  it('keeps focus confirmation enabled when an explicit time boundary and duration are provided', () => {
    render(
      <CandidateCards
        result={{
          ...createDurationOnlyFocusResult(),
          parsed: {
            ...createDurationOnlyFocusResult().parsed,
            focusCandidates: [
              {
                date: '2026-04-19',
                startTime: '10:00',
                duration: 30,
                tag: 'start-time-only',
              },
            ],
          },
        }}
        onConfirmFocus={() => {}}
      />,
    );

    expect(screen.getByRole('button')).toBeEnabled();
  });
});

describe('CandidateCards P2-3: weekly review week target', () => {
  it('marks the weekly review draft card when the append targets last week', () => {
    const base = createResult();
    render(
      <CandidateCards
        result={{
          ...base,
          parsed: {
            ...base.parsed,
            tasks: [],
            dailySummaryDraft: null,
            weeklyReviewDraft: {
              contentAppend: '那周其实挺充实的',
              weekTarget: 'previous',
            },
          },
        }}
      />,
    );

    expect(screen.getByText('周回顾草稿（追加到上周）')).toBeInTheDocument();
    expect(screen.getByText('那周其实挺充实的')).toBeInTheDocument();
  });

  it('normalizes non-standard quadrant enum strings like important_not_urgent into Chinese labels', () => {
    const base = createResult();
    render(
      <CandidateCards
        result={{
          ...base,
          parsed: {
            ...base.parsed,
            dailySummaryDraft: null,
            tasks: [
              {
                title: '整理高数错题',
                isDailyPlan: false,
                quadrant: 'important_not_urgent' as unknown as 'q2',
              },
            ],
          },
        }}
      />,
    );

    expect(screen.getByText('重要不紧急')).toBeInTheDocument();
    expect(screen.queryByText('important_not_urgent')).toBeNull();
  });
});
