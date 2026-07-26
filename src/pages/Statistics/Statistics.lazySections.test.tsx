import { App } from 'antd';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';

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

vi.mock('recharts', () => ({
  ResponsiveContainer: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  PieChart: ({ children }: { children: ReactNode }) => <svg>{children}</svg>,
  Pie: ({ children }: { children: ReactNode }) => <g>{children}</g>,
  Cell: () => <g />,
  Tooltip: () => null,
  Legend: () => null,
  LineChart: ({ children }: { children: ReactNode }) => <svg>{children}</svg>,
  Line: () => <g />,
  XAxis: () => <g />,
  YAxis: () => <g />,
  CartesianGrid: () => <g />,
  BarChart: ({ children }: { children: ReactNode }) => <svg>{children}</svg>,
  Bar: () => <g />,
}));

describe('Statistics Figma scene sections', () => {
  beforeEach(() => {
    const db = {
      tasks: [
        {
          id: 'project-1',
          title: '项目统计',
          status: 'todo',
          isDailyPlan: false,
          timeSpent: 0,
          scene: 'project',
          progressConfig: { type: 'count', target: 10, unit: '次' },
          createdAt: '2026-05-01T08:00:00.000Z',
          updatedAt: '2026-05-01T08:00:00.000Z',
        },
      ],
      habits: [],
      habitRecords: [],
      focusLogs: [],
      progressRecords: [
        {
          id: 'progress-1',
          taskId: 'project-1',
          date: '2026-06-18',
          delta: 1,
          unitType: 'count',
          note: '推进项目',
          createdAt: '2026-06-18T08:00:00.000Z',
          updatedAt: '2026-06-18T08:00:00.000Z',
        },
      ],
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

  it('shows a passive shared greenhouse workspace shell while the initial database load is pending', async () => {
    (window as typeof window & { electronAPI?: unknown }).electronAPI = {
      dbRead: vi.fn(() => new Promise(() => undefined)),
      dbUpdate: vi.fn(),
    };

    const { default: Statistics } = await import('./index');

    render(
      <App>
        <Statistics />
      </App>,
    );

    expect(screen.getByTestId('statistics-loading-shell')).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByTestId('statistics-loading-shell')).toHaveAttribute('data-background-source', 'app-shared-greenhouse');
    expect(screen.getByTestId('statistics-loading-shell')).toHaveAttribute('data-background-asset', 'daily-summary-garden/garden-ground.png');
    expect(screen.queryByTestId('page-loading-state')).not.toBeInTheDocument();
  });

  it('renders the Figma greenhouse shell without importing the old section components', async () => {
    vi.doMock('./components/Focus/FocusStatistics', () => {
      throw new Error('旧 FocusStatistics 不应参与新统计场景首屏');
    });
    vi.doMock('./components/Progress/ProgressStatistics', () => {
      throw new Error('旧 ProgressStatistics 不应参与新统计场景首屏');
    });
    vi.doMock('./components/Sleep/SleepStatistics', () => {
      throw new Error('旧 SleepStatistics 不应参与新统计场景首屏');
    });
    vi.doMock('./components/Diet/DietStatistics', () => {
      throw new Error('旧 DietStatistics 不应参与新统计场景首屏');
    });

    const { default: Statistics } = await import('./index');

    render(
      <App>
        <Statistics />
      </App>,
    );

    const scene = await screen.findByTestId('statistics-figma-scene');
    expect(scene).toHaveAttribute('data-background-source', 'app-shared-greenhouse');
    expect(scene).toHaveAttribute('data-background-asset', 'daily-summary-garden/garden-ground.png');
    expect(scene.getAttribute('style') || '').not.toContain('mq4ojjn5-s4j7p12');
    expect(document.querySelector('.statistics-figma-scene__lower-bg')).not.toBeInTheDocument();
    expect(screen.getByTestId('statistics-horizontal-stage')).toBeInTheDocument();
    expect(screen.getByTestId('statistics-topbar')).toBeInTheDocument();
    expect(screen.getByTestId('statistics-category-nav')).toBeInTheDocument();
    expect(screen.getByTestId('statistics-export-button')).toHaveTextContent('导出统计图');
    expect(document.body.innerHTML).not.toContain('.figma');
  });

  it('switches categories through the Figma category pills and keeps page dots category-local', async () => {
    const { default: Statistics } = await import('./index');

    render(
      <App>
        <Statistics />
      </App>,
    );

    await screen.findByTestId('statistics-figma-scene');

    fireEvent.click(screen.getByRole('button', { name: '进度追踪' }));

    await waitFor(() => {
      expect(screen.getByTestId('statistics-section-pager')).toHaveTextContent('进度追踪');
      expect(screen.getByTestId('statistics-horizontal-stage')).toHaveAttribute('data-active-category', 'progress');
    });

    expect(screen.getAllByRole('button', { name: /分页：进度追踪第 \d 屏/ })).toHaveLength(3);
    expect(screen.queryByTestId('progress-statistics')).not.toBeInTheDocument();
  });

  it('toggles transient scrollbar state only on whitelisted card scroll containers', async () => {
    const { default: Statistics } = await import('./index');

    render(
      <App>
        <Statistics />
      </App>,
    );

    await screen.findByTestId('statistics-figma-scene');
    fireEvent.click(screen.getByRole('button', { name: '进度追踪' }));
    fireEvent.click(screen.getByRole('button', { name: '分页：进度追踪第 2 屏' }));

    const scrollContainer = await screen.findByTestId('statistics-project-list-scroll');
    expect(scrollContainer).toHaveClass('transient-scrollbars');
    expect(scrollContainer).not.toHaveClass('is-scrolling');
    expect(screen.queryByTestId('statistics-scroll-container')).not.toBeInTheDocument();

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
