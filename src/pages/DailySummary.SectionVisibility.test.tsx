import { render, screen, within } from '@testing-library/react';
import { App as AntdApp } from 'antd';
import '@testing-library/jest-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import DailySummary from './DailySummary';
import { getDB, updateDB } from '../services/db';

vi.mock('../services/db', () => ({
  DB_UPDATED_EVENT: 'lifemanager:db-updated',
  getDB: vi.fn(),
  updateDB: vi.fn(),
}));

vi.mock('../hooks/useAphorism', () => ({ useDailyQuote: () => 'Test Quote' }));

vi.mock('html2canvas', () => ({
  default: vi.fn(() => Promise.resolve({ toDataURL: () => 'data:image/png;base64,mock' })),
}));

Object.defineProperty(window, 'matchMedia', {
  writable: true,
  value: vi.fn().mockImplementation((query) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  })),
});

if (!(globalThis as any).ResizeObserver) {
  (globalThis as any).ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

describe('DailySummary section visibility', () => {
  const RealDate = Date;

  beforeEach(() => {
    vi.clearAllMocks();

    const fixed = new RealDate('2026-04-13T10:00:00');
    class MockDate extends RealDate {
      constructor(...args: unknown[]) {
        if (args.length === 0) {
          super(fixed.getTime());
        } else if (args.length === 1) {
          super(args[0] as string | number | Date);
        } else {
          super(...(args as [number, number, number?, number?, number?, number?, number?]));
        }
      }
      static now() {
        return fixed.getTime();
      }
    }

    globalThis.Date = MockDate as unknown as DateConstructor;

    (getDB as any).mockResolvedValue({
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
        general: { username: 'Tester', theme: 'light' },
        companion: {
          useCustomName: false,
          customName: '',
          tone: 'gentle',
          nameUsage: 'balanced',
          lateNightCare: true,
          focusCare: true,
        },
        schedule: {
          startHour: 8,
          endHour: 22,
          startOfWeek: 1,
          dayStartHour: 0,
          timeFormat: '24h',
          dateFormat: 'YYYY-MM-DD',
          dateSeparator: '-',
        },
        focus: {
          defaultDuration: 25,
          allowManualEntry: true,
          sounds: { enabled: true, volume: 50 },
        },
        notifications: {
          dailySummary: { enabled: false, time: '21:00' },
          focusReminder: { enabled: false, interval: 120 },
        },
        interface: { showSplashScreen: false, buttonSfxEnabled: true, closeAction: 'ask' },
        diet: { dailyWaterGoal: 2000 },
        dailySummary: {
          sections: {
            sleep: true,
            focus: true,
            diet: true,
            journal: false,
            tasks: true,
            projectProgress: true,
            habits: true,
            tomorrowTasks: false,
          },
        },
      },
    });

    (updateDB as any).mockResolvedValue({});
  });

  afterEach(() => {
    globalThis.Date = RealDate;
  });

  it('hides disabled sections while keeping enabled empty states visible', async () => {
    render(
      <AntdApp>
        <DailySummary />
      </AntdApp>,
    );

    // 纸面首页按六张白卡承载分区：启用分区渲染卡片，禁用分区整卡隐藏。
    expect(await screen.findByTestId('home-focus-card')).toBeInTheDocument();
    expect(screen.getByTestId('home-sleep-card')).toBeInTheDocument();
    expect(screen.getByTestId('home-diet-card')).toBeInTheDocument();
    expect(screen.queryByTestId('daily-summary-sleep-chip')).not.toBeInTheDocument();

    // 专注无记录时卡片内显示空状态文案（纸面等价断言）。
    expect(screen.getByTestId('home-focus-card')).toHaveTextContent('今天还没有专注记录');
    expect(screen.getByTestId('home-habits-card')).toBeInTheDocument();
    expect(screen.getByTestId('home-habits-card')).toHaveTextContent('今天没有到期的习惯');

    expect(screen.queryByTestId('home-journal-card')).not.toBeInTheDocument();
    expect(screen.queryByText('明日计划')).not.toBeInTheDocument();
    expect(within(screen.getByTestId('home-summary-metrics')).queryByText('添加计划')).not.toBeInTheDocument();
    expect(screen.queryByTestId('daily-summary-journal-header')).not.toBeInTheDocument();
    expect(screen.queryByTestId('daily-summary-tomorrow-header')).not.toBeInTheDocument();
  });

  it('T05-02: renders project progress section on Home when projectProgress is enabled and hides it when disabled', async () => {
    const baseDb = await (getDB as any)();
    const projectTask = {
      id: 'proj-home-1',
      title: '英语六级备考',
      status: 'todo',
      isDailyPlan: false,
      dateMode: 'progress',
      startDate: '2026-04-01',
      endDate: '2026-04-30',
      timeSpent: 0,
      createdAt: '2026-04-01T08:00:00.000Z',
      updatedAt: '2026-04-13T08:00:00.000Z',
      progressConfig: {
        type: 'count',
        total: 20,
        currentCount: 8,
        unit: '套',
      },
      projectMeta: {
        kind: 'stage',
        status: 'in_progress',
      },
    };

    (getDB as any).mockResolvedValueOnce({
      ...baseDb,
      tasks: [projectTask],
      settings: {
        ...baseDb.settings,
        dailySummary: {
          sections: {
            ...baseDb.settings.dailySummary.sections,
            projectProgress: true,
          },
        },
      },
    });

    const first = render(
      <AntdApp>
        <DailySummary />
      </AntdApp>,
    );

    const projectCard = await screen.findByTestId('home-project-progress-card');
    expect(projectCard).toHaveTextContent('英语六级备考');
    expect(projectCard).toHaveTextContent('8/20套');
    first.unmount();

    (getDB as any).mockResolvedValueOnce({
      ...baseDb,
      tasks: [projectTask],
      settings: {
        ...baseDb.settings,
        dailySummary: {
          sections: {
            ...baseDb.settings.dailySummary.sections,
            projectProgress: false,
          },
        },
      },
    });

    render(
      <AntdApp>
        <DailySummary />
      </AntdApp>,
    );

    await screen.findByTestId('home-goals-card');
    expect(screen.queryByTestId('home-project-progress-card')).not.toBeInTheDocument();
  });

  it('hides sleep and diet cards when their display options are disabled', async () => {
    (getDB as any).mockResolvedValueOnce({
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
        general: { username: 'Tester', theme: 'light' },
        companion: {
          useCustomName: false,
          customName: '',
          tone: 'gentle',
          nameUsage: 'balanced',
          lateNightCare: true,
          focusCare: true,
        },
        schedule: {
          startHour: 8,
          endHour: 22,
          startOfWeek: 1,
          dayStartHour: 0,
          timeFormat: '24h',
          dateFormat: 'YYYY-MM-DD',
          dateSeparator: '-',
        },
        focus: {
          defaultDuration: 25,
          allowManualEntry: true,
          sounds: { enabled: true, volume: 50 },
        },
        notifications: {
          dailySummary: { enabled: false, time: '21:00' },
          focusReminder: { enabled: false, interval: 120 },
        },
        interface: { showSplashScreen: false, buttonSfxEnabled: true, closeAction: 'ask' },
        diet: { dailyWaterGoal: 2000 },
        dailySummary: {
          sections: {
            sleep: false,
            focus: true,
            diet: false,
            journal: true,
            tasks: true,
            projectProgress: true,
            habits: true,
            tomorrowTasks: true,
          },
        },
      },
    });

    render(
      <AntdApp>
        <DailySummary />
      </AntdApp>,
    );

    // 纸面等价断言：关闭的分区整卡隐藏，开启的分区保留（温室舞台列结构已拆除）。
    expect(await screen.findByTestId('home-focus-card')).toBeInTheDocument();
    expect(screen.queryByTestId('home-sleep-card')).not.toBeInTheDocument();
    expect(screen.queryByTestId('home-diet-card')).not.toBeInTheDocument();
    expect(screen.getByTestId('home-journal-card')).toBeInTheDocument();
  });
});
