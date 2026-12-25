import { App } from 'antd';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import dayjs from 'dayjs';
import type { DBData } from '../../types';

if (!(globalThis as { ResizeObserver?: unknown }).ResizeObserver) {
  (globalThis as unknown as { ResizeObserver: new () => { observe: () => void; unobserve: () => void; disconnect: () => void } }).ResizeObserver = class {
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

const buildTestDb = (): DBData => ({
  tasks: [
    {
      id: 'project-1',
      title: '项目统计',
      status: 'todo',
      isDailyPlan: false,
      timeSpent: 0,
      scene: 'project' as unknown as DBData['tasks'][number]['scene'],
      dateMode: 'progress',
      progressConfig: { type: 'count', total: 10, unit: '次' },
      createdAt: '2026-05-01T08:00:00.000Z',
      updatedAt: '2026-05-01T08:00:00.000Z',
    },
  ],
  taskOccurrences: [],
  habits: [],
  habitRecords: [],
  focusLogs: [],
  progressRecords: [
    {
      id: 'progress-1',
      taskId: 'project-1',
      date: dayjs().format('YYYY-MM-DD'),
      delta: 1,
      unitType: 'count',
      note: '推进项目',
      createdAt: dayjs().format('YYYY-MM-DDT08:00:00.000Z'),
      updatedAt: dayjs().format('YYYY-MM-DDT08:00:00.000Z'),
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
  } as unknown as DBData['settings'],
});

describe('Statistics Figma scene sections', () => {
  beforeEach(() => {
    const db = buildTestDb();

    (window as typeof window & { __test_db__?: unknown; electronAPI?: unknown }).__test_db__ = db;
    window.electronAPI = {
      dbRead: vi.fn(async () => db),
      dbUpdate: vi.fn(async (key: string, value: unknown) => {
        (db as unknown as Record<string, unknown>)[key] = value;
        return db;
      }),
    } as unknown as Window['electronAPI'];
  });

  afterEach(() => {
    cleanup();
    vi.resetModules();
    vi.clearAllMocks();
    document.body.innerHTML = '';
    vi.useRealTimers();
  });

  it('shows a passive paper workspace shell while the initial database load is pending', async () => {
    window.electronAPI = {
      dbRead: vi.fn(() => new Promise(() => undefined)),
      dbUpdate: vi.fn(),
    } as unknown as Window['electronAPI'];

    const { default: Statistics } = await import('./index');

    render(
      <App>
        <Statistics />
      </App>,
    );

    expect(screen.getByTestId('statistics-loading-shell')).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByTestId('statistics-loading-shell')).toHaveAttribute('data-surface', 'paper');
    expect(screen.getByTestId('statistics-loading-shell')).not.toHaveAttribute('data-background-source');
    expect(screen.queryByTestId('page-loading-state')).not.toBeInTheDocument();
  });

  it('shows a retry state when getDB fails and recovers cleanly on retry', async () => {
    const db: DBData = {
      ...buildTestDb(),
      tasks: [],
      progressRecords: [],
    };
    const dbReadMock = vi.fn<() => Promise<DBData>>()
      .mockRejectedValueOnce(new Error('sqlite failed'))
      .mockResolvedValueOnce(db);

    window.electronAPI = {
      dbRead: dbReadMock,
    } as unknown as Window['electronAPI'];

    const { default: Statistics } = await import('./index');

    render(
      <App>
        <Statistics />
      </App>,
    );

    const errorState = await screen.findByTestId('statistics-error-state');
    expect(errorState).toHaveTextContent('读取统计数据失败');
    fireEvent.click(screen.getByTestId('statistics-retry-button'));

    await waitFor(() => {
      expect(screen.getByTestId('statistics-figma-scene')).toBeInTheDocument();
    });
    expect(dbReadMock).toHaveBeenCalledTimes(2);
  });

  it('renders the prototype workbench shell with topbar, dimension rail and export button', async () => {
    const { default: Statistics } = await import('./index');

    render(
      <App>
        <Statistics />
      </App>,
    );

    const scene = await screen.findByTestId('statistics-figma-scene');
    expect(scene).toHaveAttribute('data-surface', 'paper');
    expect(scene).not.toHaveAttribute('data-background-source');
    expect(scene).toHaveClass('paper-page--workbench');
    expect(document.querySelector('.statistics-figma-scene__lower-bg')).not.toBeInTheDocument();
    expect(screen.getByTestId('stat-shell')).toBeInTheDocument();
    expect(screen.getByTestId('stat-topbar')).toBeInTheDocument();
    expect(screen.getByTestId('stat-left-rail')).toBeInTheDocument();
    expect(screen.getByTestId('stat-center-stage')).toBeInTheDocument();
    expect(screen.getByTestId('statistics-export-button')).toHaveTextContent('导出报告');
    expect(screen.queryByTestId('statistics-horizontal-stage')).not.toBeInTheDocument();
    expect(document.body.innerHTML).not.toContain('.figma');
  });

  it('switches categories through the prototype dimension rail', async () => {
    const { default: Statistics } = await import('./index');

    render(
      <App>
        <Statistics />
      </App>,
    );

    await screen.findByTestId('statistics-figma-scene');

    fireEvent.click(screen.getByRole('button', { name: /项目与热力图/ }));

    await waitFor(() => {
      expect(screen.getByTestId('statistics-figma-scene')).toHaveAttribute('data-category', 'progress');
      expect(screen.getByTestId('stat-center-stage')).toHaveTextContent('项目推进总览');
    });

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
    fireEvent.click(screen.getByRole('button', { name: /项目与热力图/ }));
    fireEvent.click(screen.getByRole('tab', { name: '近半年' }));

    const scrollContainer = await screen.findByTestId('statistics-heatmap-scroll');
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

  it('STAT-01: consumes initialCategoryKey only after loading completes and avoids re-reading db', async () => {
    const db: DBData = {
      ...buildTestDb(),
      tasks: [],
      progressRecords: [],
    };
    let resolveRead!: (value: DBData) => void;
    const dbReadMock = vi.fn(
      () => new Promise<DBData>((resolve) => {
        resolveRead = resolve;
      }),
    );
    window.electronAPI = {
      dbRead: dbReadMock,
    } as unknown as Window['electronAPI'];

    const { default: Statistics } = await import('./index');
    const onConsumed = vi.fn();

    const { rerender } = render(
      <App>
        <Statistics initialCategoryKey="diet" onInitialCategoryConsumed={onConsumed} />
      </App>,
    );

    // 骨架屏期间不得提前清掉 initialCategoryKey
    expect(screen.getByTestId('statistics-loading-shell')).toBeInTheDocument();
    expect(onConsumed).not.toHaveBeenCalled();

    await waitFor(() => {
      expect(dbReadMock).toHaveBeenCalledTimes(1);
    });
    expect(onConsumed).not.toHaveBeenCalled();

    await act(async () => {
      resolveRead(db);
    });

    const scene = await screen.findByTestId('statistics-figma-scene');
    expect(scene).toHaveAttribute('data-category', 'diet');
    expect(onConsumed).toHaveBeenCalledTimes(1);

    // 父组件消费后把 initialCategoryKey 置空并更换回调引用，不应再次触发读库或重置当前分类
    rerender(
      <App>
        <Statistics initialCategoryKey={null} onInitialCategoryConsumed={() => {}} />
      </App>,
    );
    expect(screen.getByTestId('statistics-figma-scene')).toHaveAttribute('data-category', 'diet');
    expect(dbReadMock).toHaveBeenCalledTimes(1);
  });
});
