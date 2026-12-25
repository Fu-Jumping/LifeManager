import { App as AntdApp } from 'antd';
import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import dayjs from 'dayjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import WeeklyReviewModal from './WeeklyReviewModal';

vi.mock('../../../components/MarkdownEditor', () => ({
  default: ({
    value,
    onChange,
    readOnly,
  }: {
    value?: string;
    onChange?: (value?: string) => void;
    readOnly?: boolean;
  }) => (
    <textarea
      data-testid="weekly-review-editor"
      value={value}
      readOnly={readOnly}
      onChange={(event) => onChange?.(event.target.value)}
    />
  ),
}));

describe('WeeklyReviewModal legacy AI reminder cleanup', () => {
  beforeEach(() => {
    const db: any = {
      tasks: [
        {
          id: 'next-week-task',
          title: '补完线代作业',
          status: 'todo',
          isDailyPlan: false,
          timeSpent: 0,
          planDate: '2026-04-20',
          startDate: '2026-04-20',
          createdAt: '2026-04-18T08:00:00.000Z',
          updatedAt: '2026-04-18T08:00:00.000Z',
        },
      ],
      habits: [],
      habitRecords: [],
      focusLogs: [],
      progressRecords: [],
      countdowns: [],
      journals: {},
      dailyStats: [],
      courses: [],
      courseExceptions: [],
      semesters: [],
      weeklyReviews: [],
      sleepRecords: [],
      dietRecords: [],
      waterRecords: [],
      aiMemoryCards: [
        {
          id: 'memory-1',
          kind: 'academic_context',
          status: 'pending',
          title: '早课前需要 20 分钟缓冲',
          summary: '如果前一晚睡太晚，第二天第一节课前容易手忙脚乱。',
          confidence: 0.74,
          riskLevel: 'medium',
          sourceRefs: [
            {
              sourceType: 'journal',
              sourceId: '2026-04-18:lifeLog',
              label: '2026-04-18 日记录',
              date: '2026-04-18',
              excerpt: '早课前没有缓冲，结果整个人都很赶。',
            },
          ],
          createdAt: '2026-04-18T09:00:00.000Z',
          updatedAt: '2026-04-18T09:00:00.000Z',
          deletedAt: null,
          lastConfirmedAt: null,
          lastUsedAt: '2026-04-18T09:30:00.000Z',
        },
      ],
      settings: undefined,
    };

    (window as any).electronAPI = {
      dbRead: vi.fn(async () => db),
      dbUpdate: vi.fn(async (key: string, value: any) => {
        db[key] = value;
        return db;
      }),
    };
  });

  it('does not render the pending-memory reminder even when weekly-review memory exists', async () => {
    render(
      <AntdApp>
        <WeeklyReviewModal
          visible
          onCancel={() => undefined}
          startDate={dayjs('2026-04-13')}
          endDate={dayjs('2026-04-19')}
        />
      </AntdApp>,
    );

    await screen.findByTestId('weekly-review-editor');

    expect(screen.queryByTestId('weekly-review-memory-reminder')).not.toBeInTheDocument();
    expect(screen.queryByTestId('weekly-review-memory-reminder-ai')).not.toBeInTheDocument();
    expect(screen.queryByText('早课前需要 20 分钟缓冲')).not.toBeInTheDocument();
  });

  it('T14-04: wires onOpenAIAssistant to continue weekly reflection cleanly and closes modal', async () => {
    const onCancel = vi.fn();
    const onOpenAIAssistant = vi.fn();

    render(
      <AntdApp>
        <WeeklyReviewModal
          visible
          onCancel={onCancel}
          startDate={dayjs('2026-04-13')}
          endDate={dayjs('2026-04-19')}
          onOpenAIAssistant={onOpenAIAssistant}
        />
      </AntdApp>,
    );

    const continueBtn = await screen.findByTestId('weekly-review-open-ai-button');
    fireEvent.click(continueBtn);

    expect(onOpenAIAssistant).toHaveBeenCalledWith(expect.objectContaining({
      source: 'weekly-review',
      currentPage: 'weekly-review',
      activeDate: '2026-04-13',
      sourceState: {
        weekStartDate: '2026-04-13',
      },
      contextSummary: expect.stringContaining('2026-04-13 至 2026-04-19'),
    }));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });
});
