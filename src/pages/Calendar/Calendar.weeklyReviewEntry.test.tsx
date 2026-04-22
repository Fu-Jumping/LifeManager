import { App as AntdApp } from 'antd';
import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import CalendarPage from './index';

vi.mock('./components/WeekView', () => ({
  default: () => <div data-testid="calendar-week-view" />,
}));

vi.mock('../../components/TaskEditModal', () => ({ default: () => null }));
vi.mock('../../components/TaskInfoModal', () => ({ default: () => null }));
vi.mock('../../components/ProgressTaskInfoModal', () => ({ default: () => null }));
vi.mock('./components/CourseEditModal', () => ({ default: () => null }));
vi.mock('./components/CourseDetailModal', () => ({ default: () => null }));
vi.mock('./components/SemesterConfigModal', () => ({ default: () => null }));
vi.mock('./components/WeeklyReviewModal', () => ({
  default: ({
    visible,
    startDate,
    endDate,
    onOpenAIAssistant,
  }: {
    visible: boolean;
    startDate: { format: (pattern: string) => string };
    endDate: { format: (pattern: string) => string };
    onOpenAIAssistant?: (request: {
      source: string;
      currentPage: string;
      sourceLabel: string;
      description: string;
      suggestedInput?: string;
      contextSummary?: string;
    }) => void;
  }) =>
    visible ? (
      <div data-testid="weekly-review-props">
        {startDate.format('YYYY-MM-DD')}|{endDate.format('YYYY-MM-DD')}
        <button
          type="button"
          onClick={() => onOpenAIAssistant?.({
            source: 'weekly-review',
            currentPage: 'weekly-review',
            sourceLabel: '周回顾',
            description: '整理本周回顾',
            suggestedInput: '整理本周回顾',
            contextSummary: `${startDate.format('YYYY-MM-DD')}|${endDate.format('YYYY-MM-DD')}`,
          })}
        >
          WeeklyReviewAIOpen
        </button>
      </div>
    ) : null,
}));

describe('CalendarPage weekly review entry', () => {
  const RealDate = Date;

  beforeEach(() => {
    class MockDate extends RealDate {
      constructor(...args: ConstructorParameters<typeof Date>) {
        if (args.length === 0) {
          return new RealDate('2026-03-16T10:00:00.000Z');
        }
        return new RealDate(...args);
      }

      static now() {
        return new RealDate('2026-03-16T10:00:00.000Z').getTime();
      }
    }

    globalThis.Date = MockDate as unknown as DateConstructor;

    (window as any).electronAPI = {
      dbRead: vi.fn(async () => ({
        tasks: [],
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
        settings: {
          general: {
            username: 'Tester',
          },
          companion: {
            useCustomName: false,
            tone: 'gentle',
            nameUsage: 'balanced',
            lateNightCare: true,
            focusCare: true,
          },
          schedule: {
            startHour: 8,
            endHour: 22,
            startOfWeek: 1,
            dayStartHour: 4,
            timeFormat: '24h',
            dateFormat: 'YYYY-MM-DD',
            dateSeparator: '-',
          },
          focus: {
            defaultDuration: 25,
            allowManualEntry: true,
            sounds: {
              enabled: true,
              volume: 50,
            },
          },
          notifications: {
            dailySummary: {
              enabled: false,
              time: '20:00',
            },
            focusReminder: {
              enabled: false,
              interval: 30,
            },
          },
          interface: {
            showSplashScreen: false,
            closeAction: 'ask',
          },
          diet: {
            dailyWaterGoal: 2000,
          },
        },
      })),
      dbUpdate: vi.fn(async (_key: string, value: any) => value),
    };
  });

  afterEach(() => {
    globalThis.Date = RealDate;
    vi.clearAllMocks();
  });

  it('opens weekly review using the configured Monday-based week range', async () => {
    render(
      <AntdApp>
        <CalendarPage />
      </AntdApp>,
    );

    fireEvent.click(await screen.findByRole('button', { name: '本周总结' }));

    expect(await screen.findByTestId('weekly-review-props')).toHaveTextContent(
      '2026-03-09|2026-03-15',
    );
  });

  it('passes a weekly-review AI entry callback into the weekly review modal', async () => {
    const onOpenAIAssistant = vi.fn();

    render(
      <AntdApp>
        <CalendarPage onOpenAIAssistant={onOpenAIAssistant} />
      </AntdApp>,
    );

    fireEvent.click(await screen.findByRole('button', { name: '本周总结' }));
    fireEvent.click(await screen.findByRole('button', { name: 'WeeklyReviewAIOpen' }));

    expect(onOpenAIAssistant).toHaveBeenCalledWith(
      expect.objectContaining({
        source: 'weekly-review',
        currentPage: 'weekly-review',
      }),
    );
  });

  it('passes a week-aware calendar context summary into the calendar AI entry', async () => {
    const onOpenAIAssistant = vi.fn();

    render(
      <AntdApp>
        <CalendarPage onOpenAIAssistant={onOpenAIAssistant} />
      </AntdApp>,
    );

    fireEvent.click(await screen.findByTestId('calendar-ai-entry'));

    expect(onOpenAIAssistant).toHaveBeenCalledWith(
      expect.objectContaining({
        source: 'calendar',
        currentPage: 'calendar',
        contextSummary: '当前周：2026-03-16 至 2026-03-22；学期：未设置；本周课程 0 门；本周任务 0 项；本周周回顾尚未开始；本周任务重点为空；当前入口：本周整理',
      }),
    );
  });

  it('passes a coach-oriented calendar context summary into the dedicated coach entry', async () => {
    const onOpenAIAssistant = vi.fn();

    render(
      <AntdApp>
        <CalendarPage onOpenAIAssistant={onOpenAIAssistant} />
      </AntdApp>,
    );

    fireEvent.click(await screen.findByTestId('calendar-ai-coach-entry'));

    expect(onOpenAIAssistant).toHaveBeenCalledWith(
      expect.objectContaining({
        source: 'calendar',
        currentPage: 'calendar',
        initialIntent: 'coach',
        contextSummary: '当前周：2026-03-16 至 2026-03-22；学期：未设置；本周课程 0 门；本周任务 0 项；本周周回顾尚未开始；课程重点为空；当前入口：学业陪跑',
        suggestedInput: '本周课程还没整理完整，请按现有周历信息帮我给出学习推进建议。\n\n请围绕这周课程、学习任务和周回顾线索，给我一个下周学习推进顺序，并补充需要提前准备的任务候选。',
      }),
    );
  });
});
