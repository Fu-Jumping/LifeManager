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

describe('WeeklyReviewModal AI memory reminder', () => {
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

  it('shows a pending-memory reminder and forwards it into the weekly-review AI entry', async () => {
    const onOpenAIAssistant = vi.fn();

    render(
      <AntdApp>
        <WeeklyReviewModal
          visible
          onCancel={() => undefined}
          startDate={dayjs('2026-04-13')}
          endDate={dayjs('2026-04-19')}
          onOpenAIAssistant={onOpenAIAssistant}
        />
      </AntdApp>,
    );

    expect(await screen.findByTestId('weekly-review-memory-reminder')).toHaveTextContent(
      '有 1 条待确认记忆，适合结合本周回顾一起确认',
    );
    expect(screen.getByText('早课前需要 20 分钟缓冲')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('weekly-review-memory-reminder-ai'));

    expect(onOpenAIAssistant).toHaveBeenCalledWith(expect.objectContaining({
      source: 'weekly-review',
      currentPage: 'weekly-review',
      contextSummary: expect.stringContaining('有 1 条待确认记忆，适合结合本周回顾一起确认'),
      suggestedInput: expect.stringContaining('待确认记忆线索'),
    }));
    expect(onOpenAIAssistant).toHaveBeenCalledWith(expect.objectContaining({
      suggestedInput: expect.stringContaining('早课前需要 20 分钟缓冲'),
    }));
  });
});
