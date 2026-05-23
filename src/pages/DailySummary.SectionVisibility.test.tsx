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
      constructor(...args: ConstructorParameters<typeof Date>) {
        if (args.length === 0) return fixed;
        return new RealDate(...args);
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

    expect(await screen.findByText('今日专注')).toBeInTheDocument();
    expect(await screen.findByText('昨夜睡眠')).toBeInTheDocument();
    expect(await screen.findByText('今日饮食')).toBeInTheDocument();
    expect(screen.queryByTestId('daily-summary-sleep-chip')).not.toBeInTheDocument();
    const focusEmptyState = await screen.findByTestId('daily-summary-focus-empty-state');
    expect(focusEmptyState).toBeInTheDocument();
    expect(focusEmptyState).toHaveTextContent('暂无专注记录，开始学习吧！');
    expect(await screen.findByText('项目进度')).toBeInTheDocument();
    expect(await screen.findByText('习惯打卡')).toBeInTheDocument();
    expect(await screen.findByText('今日暂无计时习惯')).toBeInTheDocument();

    expect(screen.queryByText('今日记录')).not.toBeInTheDocument();
    expect(screen.queryByText('明日计划')).not.toBeInTheDocument();
    expect(screen.queryByTestId('daily-summary-journal-header')).not.toBeInTheDocument();
    expect(screen.queryByTestId('daily-summary-tomorrow-header')).not.toBeInTheDocument();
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

    const gardenRoot = await screen.findByTestId('daily-summary-garden');
    const stageBoard = within(gardenRoot).getByTestId('daily-summary-stage-board');

    expect(screen.queryByText('昨夜睡眠')).not.toBeInTheDocument();
    expect(screen.queryByText('今日饮食')).not.toBeInTheDocument();
    expect(screen.getByText('今日专注')).toBeInTheDocument();
    expect(screen.getByText('今日记录')).toBeInTheDocument();
    expect(stageBoard).toHaveAttribute('data-stage-column-count', '4');
    expect(within(stageBoard).getAllByTestId('daily-summary-stage-card').map((node) => node.getAttribute('data-slot-key'))).toEqual([
      'focus',
      'journal',
      'goals',
      'tomorrow',
    ]);
  });
});
