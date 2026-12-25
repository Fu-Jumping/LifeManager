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
  }: {
    visible: boolean;
    startDate: { format: (pattern: string) => string };
    endDate: { format: (pattern: string) => string };
  }) =>
    visible ? (
      <div data-testid="weekly-review-props">
        {startDate.format('YYYY-MM-DD')}|{endDate.format('YYYY-MM-DD')}
      </div>
    ) : null,
}));

describe('CalendarPage weekly review entry', () => {
  const RealDate = Date;
  const findCommonAncestor = (a: HTMLElement, b: HTMLElement) => {
    let current: HTMLElement | null = a;
    while (current && !current.contains(b)) {
      current = current.parentElement;
    }
    return current;
  };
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
      constructor(...args: unknown[]) {
        if (args.length === 0) {
          super('2026-03-16T10:00:00.000Z');
        } else if (args.length === 1) {
          super(args[0] as string | number | Date);
        } else {
          super(...(args as [number, number, number?, number?, number?, number?, number?]));
        }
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

  it('opens the reflection launcher from the weekly summary button and keeps handwritten review reachable', async () => {
    render(
      <AntdApp>
        <CalendarPage />
      </AntdApp>,
    );

    fireEvent.click(await screen.findByRole('button', { name: '本周概览' }));
    fireEvent.click(await screen.findByRole('button', { name: '打开本周总结' }));

    expect(await screen.findByTestId('weekly-reflection-launcher-modal', {}, { timeout: 15000 })).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('weekly-reflection-open-handwritten'));

    expect(await screen.findByTestId('weekly-review-props')).toHaveTextContent(
      '2026-03-09|2026-03-15',
    );
  });

  it('does not render legacy calendar AI entries or reminders', async () => {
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
          sourceRefs: [],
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
        <CalendarPage />
      </AntdApp>,
    );

    await screen.findByRole('button', { name: '本周概览' });

    expect(screen.queryByTestId('calendar-ai-entry')).not.toBeInTheDocument();
    expect(screen.queryByTestId('calendar-ai-coach-entry')).not.toBeInTheDocument();
    expect(screen.queryByTestId('calendar-pending-memory-reminder')).not.toBeInTheDocument();
    expect(screen.queryByTestId('calendar-pending-memory-ai-button')).not.toBeInTheDocument();
  });

  it('wraps the calendar header controls for narrow layouts', async () => {
    const nodeFs = (
      process as unknown as {
        getBuiltinModule: (moduleName: 'fs') => { readFileSync: (path: string, encoding: 'utf8') => string };
      }
    ).getBuiltinModule('fs');

    render(
      <AntdApp>
        <CalendarPage />
      </AntdApp>,
    );

    const todayButton = await screen.findByRole('button', { name: '回到本周' });
    const manageButton = screen.getByRole('button', { name: '课程表管理' });
    const header = findCommonAncestor(todayButton, manageButton);

    expect(header).not.toBeNull();
    expect(header).toHaveClass('cal-topbar');
    const css = nodeFs.readFileSync('src/pages/Calendar/calendar-prototype.css', 'utf8');
    expect(css).toMatch(/\.cal-topbar\s*\{[\s\S]*?flex-wrap:\s*wrap/);
  });

  it('opens chat assistant with coach-friendly calendar context', async () => {
    const onOpenAIAssistant = vi.fn();
    (window as any).electronAPI.dbRead.mockResolvedValueOnce(buildCalendarDb({
      tasks: [
        {
          id: 'task-1',
          title: '提交数据库作业',
          status: 'todo',
          scene: 'study',
          planDate: '2026-04-21',
          startDate: '2026-04-21',
          createdAt: '2026-04-18T08:00:00.000Z',
          updatedAt: '2026-04-18T08:00:00.000Z',
        },
      ],
      courses: [
        {
          id: 'course-1',
          name: '数据库系统',
          semesterId: 'semester-1',
          color: '#10b981',
          schedules: [],
          createdAt: '2026-04-01T08:00:00.000Z',
          updatedAt: '2026-04-01T08:00:00.000Z',
          deletedAt: null,
        },
      ],
      semesters: [
        {
          id: 'semester-1',
          name: '2026 春季学期',
          startDate: '2026-02-23',
          totalWeeks: 18,
          isCurrent: true,
          createdAt: '2026-02-01T08:00:00.000Z',
          updatedAt: '2026-02-01T08:00:00.000Z',
        },
      ],
    }));

    render(
      <AntdApp>
        <CalendarPage
          onOpenAIAssistant={onOpenAIAssistant}
          restoreState={{ viewedDate: '2026-04-20' }}
        />
      </AntdApp>,
    );

    fireEvent.click(await screen.findByRole('button', { name: '本周概览' }));
    fireEvent.click(await screen.findByRole('button', { name: 'AI 分析本周' }));

    expect(onOpenAIAssistant).toHaveBeenCalledWith(expect.objectContaining({
      source: 'calendar',
      currentPage: 'calendar',
      initialIntent: 'coach',
      activeDate: '2026-04-20',
      suggestedInput: expect.stringContaining('本周课程、任务和周回顾'),
      contextSummary: expect.stringContaining('当前周：2026-04-20 至 2026-04-26'),
      sourceState: {
        viewedDate: '2026-04-20',
      },
    }));
    expect(onOpenAIAssistant).toHaveBeenCalledWith(expect.objectContaining({
      contextSummary: expect.stringContaining('提交数据库作业'),
    }));
  });
});
