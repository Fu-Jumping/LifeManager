import { App as AntdApp } from 'antd';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import dayjs from 'dayjs';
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

describe('WeeklyReviewModal lazy export loading', () => {
  afterEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    document.body.innerHTML = '';
  });

  it('renders without importing WeeklySummaryExport before export is requested', async () => {
    vi.doMock('../../../components/MarkdownEditor', () => ({
      default: () => <div data-testid="weekly-review-editor" />,
    }));

    vi.doMock('../../../components/WeeklySummaryExport', () => {
      throw new Error('WeeklySummaryExport should not be imported during initial render');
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
        general: { exportPath: 'C:\\Exports' },
      },
    };

    (window as any).electronAPI = {
      dbRead: vi.fn(async () => db),
      dbUpdate: vi.fn(async (key: string, value: any) => {
        db[key] = value;
        return db;
      }),
    };

    const { default: WeeklyReviewModal } = await import('./WeeklyReviewModal');

    render(
      <AntdApp>
        <WeeklyReviewModal
          visible
          onCancel={() => undefined}
          startDate={dayjs('2026-03-09')}
          endDate={dayjs('2026-03-15')}
        />
      </AntdApp>,
    );

    expect(await screen.findByTestId('weekly-review-export-button')).toBeInTheDocument();
  });
});
