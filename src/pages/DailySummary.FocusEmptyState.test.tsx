import { render, screen } from '@testing-library/react';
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

describe('DailySummary 今日专注空状态', () => {
  const RealDate = Date;

  beforeEach(() => {
    vi.clearAllMocks();

    const fixed = new RealDate('2026-03-22T10:00:00');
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
        interface: { showSplashScreen: false, buttonSfxEnabled: true },
        diet: { dailyWaterGoal: 2000 },
      },
    });

    (updateDB as any).mockResolvedValue({});
  });

  afterEach(() => {
    globalThis.Date = RealDate;
  });

  it('renders the empty state directly after the focus summary instead of after an empty flex list', async () => {
    render(
      <AntdApp>
        <DailySummary />
      </AntdApp>,
    );

    const focusCardTitle = await screen.findByText('今日专注');
    const emptyLead = await screen.findByText('暂无专注记录，');
    const emptyTail = await screen.findByText('开始学习吧！');
    const emptyRoot = await screen.findByTestId('daily-summary-focus-empty-state');
    const focusPanel = await screen.findByTestId('daily-summary-focus-panel');
    const cardBody = screen.getByTestId('daily-summary-focus-body');
    const focusCard = cardBody.querySelector('.daily-summary-focus-card');

    expect(focusCardTitle).toBeInTheDocument();
    expect(emptyRoot).toBeInTheDocument();
    expect(emptyRoot).toContainElement(emptyLead);
    expect(emptyRoot).toContainElement(emptyTail);
    expect(focusPanel.querySelector('.ant-empty')).toBeNull();
    expect(cardBody).toContainElement(focusCard as HTMLElement);
    expect(focusCard?.querySelector('.daily-summary-focus-card__summary')).toBeInTheDocument();
    expect(focusCard?.children.length ?? 0).toBeGreaterThanOrEqual(2);
    expect(focusCard?.lastElementChild).toContainElement(emptyRoot);
  });

  it('does not render tombstoned habits in the daily habit area', async () => {
    (getDB as any).mockResolvedValueOnce({
      tasks: [],
      habits: [
        {
          id: 'habit-1',
          title: 'Active Habit',
          type: 'boolean',
          goal: 1,
          unit: '次',
          frequency: { type: 'daily' },
          archived: false,
          createdAt: '2026-03-21T00:00:00.000Z',
        },
        {
          id: 'habit-2',
          title: 'Deleted Habit',
          type: 'boolean',
          goal: 1,
          unit: '次',
          frequency: { type: 'daily' },
          archived: false,
          createdAt: '2026-03-21T00:00:00.000Z',
          deletedAt: '2026-03-22T08:00:00.000Z',
        },
      ],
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
        interface: { showSplashScreen: false, buttonSfxEnabled: true },
        diet: { dailyWaterGoal: 2000 },
      },
    });

    render(
      <AntdApp>
        <DailySummary />
      </AntdApp>,
    );

    expect((await screen.findAllByText('Active Habit')).length).toBeGreaterThan(0);
    expect(screen.queryByText('Deleted Habit')).not.toBeInTheDocument();
  });
});
