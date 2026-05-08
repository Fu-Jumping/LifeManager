import { App } from 'antd';
import { act, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

if (!(globalThis as { ResizeObserver?: unknown }).ResizeObserver) {
  (globalThis as { ResizeObserver: new () => { observe: () => void; unobserve: () => void; disconnect: () => void } }).ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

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

describe('Statistics lazy section loading', () => {
  beforeEach(() => {
    const db = {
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

    (window as typeof window & { __test_db__?: unknown; electronAPI?: unknown }).__test_db__ = db;
    (window as typeof window & { electronAPI?: unknown }).electronAPI = {
      dbRead: vi.fn(async () => db),
      dbUpdate: vi.fn(async (key: string, value: unknown) => {
        (db as Record<string, unknown>)[key] = value;
        return db;
      }),
    };
  });

  afterEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    document.body.innerHTML = '';
    vi.useRealTimers();
  });

  it('renders initial statistics shell without importing deferred sections immediately', async () => {
    vi.doMock('./components/Focus/FocusStatistics', () => ({
      default: () => <div data-testid="focus-statistics">focus statistics</div>,
    }));
    vi.doMock('./components/Progress/ProgressStatistics', () => {
      throw new Error('ProgressStatistics should not be imported during initial render');
    });
    vi.doMock('./components/Sleep/SleepStatistics', () => {
      throw new Error('SleepStatistics should not be imported during initial render');
    });
    vi.doMock('./components/Diet/DietStatistics', () => {
      throw new Error('DietStatistics should not be imported during initial render');
    });

    const { default: Statistics } = await import('./index');

    render(
      <App>
        <Statistics />
      </App>,
    );

    expect(await screen.findByTestId('focus-statistics')).toBeInTheDocument();
    expect(screen.queryByTestId('progress-statistics')).not.toBeInTheDocument();
  });

  it('imports the progress section when switching to progress mode', async () => {
    vi.doMock('./components/Focus/FocusStatistics', () => ({
      default: () => <div data-testid="focus-statistics">focus statistics</div>,
    }));
    vi.doMock('./components/Progress/ProgressStatistics', () => ({
      default: () => <div data-testid="progress-statistics">progress statistics</div>,
    }));
    vi.doMock('./components/Sleep/SleepStatistics', () => ({
      default: () => <div data-testid="sleep-statistics">sleep statistics</div>,
    }));
    vi.doMock('./components/Diet/DietStatistics', () => ({
      default: () => <div data-testid="diet-statistics">diet statistics</div>,
    }));

    const { default: Statistics } = await import('./index');

    render(
      <App>
        <Statistics />
      </App>,
    );

    expect(await screen.findByTestId('focus-statistics')).toBeInTheDocument();
    expect(screen.queryByTestId('progress-statistics')).not.toBeInTheDocument();

    fireEvent.click(await screen.findByRole('radio', { name: /进度追踪/ }));

    expect(await screen.findByTestId('progress-statistics')).toBeInTheDocument();
  });

  it('toggles transient scrollbar state on the main statistics scroll container', async () => {
    vi.doMock('./components/Focus/FocusStatistics', () => ({
      default: () => <div data-testid="focus-statistics">focus statistics</div>,
    }));
    vi.doMock('./components/Progress/ProgressStatistics', () => ({
      default: () => <div data-testid="progress-statistics">progress statistics</div>,
    }));
    vi.doMock('./components/Sleep/SleepStatistics', () => ({
      default: () => <div data-testid="sleep-statistics">sleep statistics</div>,
    }));
    vi.doMock('./components/Diet/DietStatistics', () => ({
      default: () => <div data-testid="diet-statistics">diet statistics</div>,
    }));

    const { default: Statistics } = await import('./index');

    render(
      <App>
        <Statistics />
      </App>,
    );

    const scrollContainer = await screen.findByTestId('statistics-scroll-container');
    expect(scrollContainer).toHaveClass('transient-scrollbars');
    expect(scrollContainer).not.toHaveClass('is-scrolling');

    vi.useFakeTimers();
    try {
      fireEvent.scroll(scrollContainer, { target: { scrollTop: 180 } });
      expect(scrollContainer).toHaveClass('is-scrolling');

      act(() => {
        vi.advanceTimersByTime(1000);
      });

      expect(scrollContainer).not.toHaveClass('is-scrolling');
    } finally {
      vi.useRealTimers();
    }
  });
});
