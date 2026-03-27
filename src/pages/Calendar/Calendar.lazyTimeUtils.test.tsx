import { App as AntdApp } from 'antd';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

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

describe('Calendar lightweight date formatting bootstrap', () => {
  afterEach(() => {
    vi.doUnmock('../../utils/timeUtils');
    vi.resetModules();
    vi.clearAllMocks();
    document.body.innerHTML = '';
  });

  it('renders without importing the full timeUtils module during initial render', async () => {
    vi.doMock('./components/WeekView', () => ({
      default: () => <div data-testid="calendar-week-view" />,
    }));
    vi.doMock('../../components/TaskEditModal', () => ({ default: () => null }));
    vi.doMock('../../components/TaskInfoModal', () => ({ default: () => null }));
    vi.doMock('../../components/ProgressTaskInfoModal', () => ({
      default: () => null,
    }));
    vi.doMock('./components/CourseEditModal', () => ({ default: () => null }));
    vi.doMock('./components/CourseDetailModal', () => ({ default: () => null }));
    vi.doMock('./components/WeeklyReviewModal', () => ({ default: () => null }));
    vi.doMock('./components/SemesterConfigModal', () => ({ default: () => null }));
    vi.doMock('../../utils/timeUtils', () => {
      throw new Error('timeUtils should not be imported during initial render');
    });

    const db: any = {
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
        general: {},
        schedule: { startOfWeek: 1 },
        focus: {},
        notifications: {},
        interface: {},
        diet: {},
      },
    };

    (window as any).electronAPI = {
      dbRead: vi.fn(async () => db),
      dbUpdate: vi.fn(async (key: string, value: any) => {
        db[key] = value;
        return db;
      }),
    };

    const { default: CalendarPage } = await import('./index');

    render(
      <AntdApp>
        <CalendarPage />
      </AntdApp>,
    );

    expect(await screen.findByTestId('calendar-week-view')).toBeInTheDocument();
  });
});
