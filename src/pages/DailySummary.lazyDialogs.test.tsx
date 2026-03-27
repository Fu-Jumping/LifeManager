import { App as AntdApp } from 'antd';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import dayjs from 'dayjs';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../hooks/useAphorism', () => ({ useDailyQuote: () => 'Test Quote' }));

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

describe('DailySummary lazy dialog loading', () => {
  afterEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    localStorage.clear();
    document.body.innerHTML = '';
  });

  it('renders without importing low-frequency dialogs before they are opened', async () => {
    vi.doMock('../components/SupplementaryFocusModal', () => {
      throw new Error(
        'SupplementaryFocusModal should not be imported during initial render',
      );
    });
    vi.doMock('../components/TomorrowPlanningModal', () => {
      throw new Error(
        'TomorrowPlanningModal should not be imported during initial render',
      );
    });
    vi.doMock('../components/TaskEditModal', () => {
      throw new Error('TaskEditModal should not be imported during initial render');
    });
    vi.doMock('../components/TaskInfoModal', () => {
      throw new Error('TaskInfoModal should not be imported during initial render');
    });
    vi.doMock('../components/ProgressTaskInfoModal', () => {
      throw new Error(
        'ProgressTaskInfoModal should not be imported during initial render',
      );
    });
    vi.doMock('../components/FocusRecordDetailModal', () => {
      throw new Error(
        'FocusRecordDetailModal should not be imported during initial render',
      );
    });

    const todayStr = dayjs().format('YYYY-MM-DD');

    const db: any = {
      tasks: [],
      habits: [],
      habitRecords: [],
      focusLogs: [],
      countdowns: [],
      journals: {
        [todayStr]: {
          date: todayStr,
          lifeLog: '',
          tomorrowPlan: '',
        },
      },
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
          defaultDuration: 30,
          allowManualEntry: true,
          sounds: { enabled: true, volume: 50 },
        },
        notifications: {
          dailySummary: { enabled: false, time: '21:00' },
          focusReminder: { enabled: false, interval: 30 },
        },
        interface: { showSplashScreen: false, closeAction: 'ask' },
        diet: { dailyWaterGoal: 2000 },
      },
    };

    (window as any).electronAPI = {
      dbRead: vi.fn(async () => db),
      dbUpdate: vi.fn(async (key: string, value: any) => {
        db[key] = value;
        return db;
      }),
    };

    const { default: DailySummary } = await import('./DailySummary');

    render(
      <AntdApp>
        <DailySummary />
      </AntdApp>,
    );

    expect(await screen.findByTestId('daily-summary-export-button')).toBeInTheDocument();
  });
});
