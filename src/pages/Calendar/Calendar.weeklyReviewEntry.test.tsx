import { App as AntdApp } from 'antd';
import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import CalendarPage from './index';
import { getAIAssistantEntrySourceUi } from '../../shared/ai/entrySourceUi';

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
      activeDate?: string;
      sourceState?: unknown;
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
            activeDate: startDate.format('YYYY-MM-DD'),
            sourceState: {
              weekStartDate: startDate.format('YYYY-MM-DD'),
            },
            contextSummary: `${startDate.format('YYYY-MM-DD')}|${endDate.format('YYYY-MM-DD')}`,
          })}
        >
          WeeklyReviewAIOpen
        </button>
        <button
          type="button"
          onClick={() => onOpenAIAssistant?.({
            source: 'weekly-review',
            currentPage: 'weekly-review',
            sourceLabel: 'weekly-review',
            description: 'weekly review pending memory',
            suggestedInput: 'pending memory weekly review',
            activeDate: startDate.format('YYYY-MM-DD'),
            sourceState: {
              weekStartDate: startDate.format('YYYY-MM-DD'),
            },
            contextSummary: `${startDate.format('YYYY-MM-DD')}|${endDate.format('YYYY-MM-DD')}|pending`,
          })}
        >
          WeeklyReviewPendingMemoryAIOpen
        </button>
      </div>
    ) : null,
}));

describe('CalendarPage weekly review entry', () => {
  const RealDate = Date;
  const buildCalendarDb = (overrides: Record<string, unknown> = {}) => ({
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
    aiMemoryCards: [],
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
    ...overrides,
  });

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
      dbRead: vi.fn(async () => buildCalendarDb()),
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
        activeDate: '2026-03-09',
        sourceState: {
          weekStartDate: '2026-03-09',
        },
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
        activeDate: '2026-03-16',
        sourceState: {
          viewedDate: '2026-03-16',
        },
      }),
    );

    expect(onOpenAIAssistant).toHaveBeenCalledWith(
      expect.objectContaining({
        source: 'calendar',
        currentPage: 'calendar',
        contextSummary: expect.stringContaining('学业任务 0 项'),
      }),
    );
    expect(onOpenAIAssistant).toHaveBeenCalledWith(
      expect.objectContaining({
        contextSummary: expect.stringContaining('当前入口：本周整理'),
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
        contextSummary: expect.stringContaining('当前入口：学业陪跑'),
        suggestedInput: expect.stringContaining('课程推进建议'),
      }),
    );
    expect(onOpenAIAssistant).toHaveBeenCalledWith(
      expect.objectContaining({
        suggestedInput: expect.stringContaining('复习拆解候选'),
      }),
    );
    expect(onOpenAIAssistant).toHaveBeenCalledWith(
      expect.objectContaining({
        suggestedInput: expect.stringContaining('考试/作业提醒草稿'),
      }),
    );
  });

  it('uses shared calendar entry copy for the main AI entry button label', async () => {
    render(
      <AntdApp>
        <CalendarPage />
      </AntdApp>,
    );

    expect(await screen.findByTestId('calendar-ai-entry')).toHaveTextContent(
      getAIAssistantEntrySourceUi('calendar').entryButtonLabel,
    );
  });

  it('shows pending-memory reminder in calendar and opens AI with pending-memory context', async () => {
    const onOpenAIAssistant = vi.fn();
    (window as any).electronAPI.dbRead.mockResolvedValueOnce(buildCalendarDb({
      aiMemoryCards: [
        {
          id: 'memory-1',
          kind: 'academic_context',
          status: 'pending',
          title: '周中课程切换后要先补一轮预习',
          summary: '连续两次切换课程后，先预习 20 分钟更稳。',
          confidence: 0.74,
          riskLevel: 'medium',
          sourceRefs: [
            {
              sourceType: 'course',
              sourceId: 'course-1',
              label: '线代课程笔记',
              date: '2026-03-15',
              excerpt: '先补预习再上课，状态明显稳定。',
            },
          ],
          createdAt: '2026-03-15T08:00:00.000Z',
          updatedAt: '2026-03-16T08:00:00.000Z',
          deletedAt: null,
          lastConfirmedAt: null,
          lastUsedAt: '2026-03-16T09:00:00.000Z',
        },
      ],
    }));

    render(
      <AntdApp>
        <CalendarPage onOpenAIAssistant={onOpenAIAssistant} />
      </AntdApp>,
    );

    expect(await screen.findByTestId('calendar-pending-memory-reminder')).toBeInTheDocument();
    expect(screen.getByText('周中课程切换后要先补一轮预习')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('calendar-pending-memory-ai-button'));

    expect(onOpenAIAssistant).toHaveBeenCalledWith(expect.objectContaining({
      source: 'calendar',
      currentPage: 'calendar',
      activeDate: '2026-03-16',
      sourceState: {
        viewedDate: '2026-03-16',
      },
    }));

    expect(onOpenAIAssistant).toHaveBeenCalledWith(expect.objectContaining({
      source: 'calendar',
      currentPage: 'calendar',
      contextSummary: expect.stringContaining('当前入口：待确认记忆补全'),
      suggestedInput: expect.stringContaining('待确认记忆线索'),
    }));
    expect(onOpenAIAssistant).toHaveBeenCalledWith(expect.objectContaining({
      suggestedInput: expect.stringContaining('周中课程切换后要先补一轮预习'),
    }));
  });

  it('anchors weekly-review pending-memory AI entry to the reviewed week start date with a stable launcher selector', async () => {
    const onOpenAIAssistant = vi.fn();

    render(
      <AntdApp>
        <CalendarPage onOpenAIAssistant={onOpenAIAssistant} />
      </AntdApp>,
    );

    fireEvent.click(await screen.findByTestId('calendar-open-weekly-review'));
    fireEvent.click(await screen.findByRole('button', { name: 'WeeklyReviewPendingMemoryAIOpen' }));

    expect(onOpenAIAssistant).toHaveBeenCalledWith(
      expect.objectContaining({
        source: 'weekly-review',
        currentPage: 'weekly-review',
        activeDate: '2026-03-09',
        sourceState: {
          weekStartDate: '2026-03-09',
        },
      }),
    );
  });
});
