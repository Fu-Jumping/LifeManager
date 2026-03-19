import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import DailySummary from './DailySummary';

vi.mock('html2canvas', () => ({
  default: vi.fn(() => Promise.resolve({ toDataURL: () => 'data:image/png;base64,mock' })),
}));

vi.mock('../components/DailySummaryExport', () => ({
  default: () => <div data-testid="daily-summary-export" />,
}));

vi.mock('../components/FocusRecordDetailModal', () => ({
  default: ({ visible, record }: { visible: boolean; record: any }) =>
    visible ? (
      <div data-testid="focus-record-detail">
        {record ? `${record.date}|${record.startTime}|${record.endTime}|${record.duration}` : 'empty'}
      </div>
    ) : null,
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

describe('DailySummary focus session display', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-03-20T10:00:00'));

    const db: any = {
      tasks: [],
      habits: [],
      habitRecords: [],
      focusLogs: [
        {
          id: 'focus-1',
          sessionId: 'session-1',
          date: '2026-03-19',
          startTime: '23:50',
          endTime: '00:00',
          duration: 10,
          tag: 'Night Study',
        },
        {
          id: 'focus-2',
          sessionId: 'session-1',
          date: '2026-03-20',
          startTime: '00:00',
          endTime: '00:10',
          duration: 10,
          tag: 'Night Study',
        },
      ],
      countdowns: [],
      journals: {
        '2026-03-20': {
          date: '2026-03-20',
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
          sounds: { volume: 1 },
        },
        notifications: {
          dailySummary: { enabled: false, time: '21:00' },
          focusReminder: { enabled: false, interval: 30 },
        },
        interface: { showSplashScreen: false },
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
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('shows the full cross-midnight session range and opens detail with the full session record', async () => {
    render(<DailySummary />);

    await screen.findByText('23:50-00:10');
    expect(screen.queryByText('00:00-00:10')).not.toBeInTheDocument();

    fireEvent.click(screen.getByText('Night Study'));

    await waitFor(() => {
      expect(screen.getByTestId('focus-record-detail')).toHaveTextContent('2026-03-19|23:50|00:10|20');
    });
  });
});
