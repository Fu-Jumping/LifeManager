import { App } from 'antd';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { DB_UPDATED_EVENT } from '../../services/db';
import { invalidateRawDbSnapshot } from '../../services/dbSnapshot';
import type { DBData } from '../../types';
import Statistics from './index';

const {
  authorizeLocalMarkdownMediaMock,
  captureElementToPngDataUrlMock,
  capturedWeeklyProps,
  capturedDailyProps,
} = vi.hoisted(() => ({
  authorizeLocalMarkdownMediaMock: vi.fn(async () => []),
  captureElementToPngDataUrlMock: vi.fn(async () => 'data:image/png;base64,mock'),
  capturedWeeklyProps: [] as Record<string, unknown>[],
  capturedDailyProps: [] as Record<string, unknown>[],
}));

vi.mock('../../services/mediaAuthorization', () => ({
  authorizeLocalMarkdownMedia: authorizeLocalMarkdownMediaMock,
  ensureLocalMediaAuthorized: vi.fn(async () => []),
}));

vi.mock('../../utils/exportCapture', () => ({
  captureElementToPngDataUrl: captureElementToPngDataUrlMock,
  buildExportHtml2CanvasOptions: vi.fn(() => ({
    useCORS: true,
    scale: 2,
    backgroundColor: null,
    width: 1080,
    height: 1600,
    windowWidth: 1080,
    windowHeight: 1600,
    scrollX: 0,
    scrollY: 0,
  })),
  ExportTooLargeError: class ExportTooLargeErrorMock extends Error {
    constructor(msg: string) {
      super(msg);
      this.name = 'ExportTooLargeError';
    }
  },
}));

vi.mock('../../components/DailySummaryExport', () => ({
  default: (props: Record<string, unknown>) => {
    capturedDailyProps.push(props);
    return <div data-testid="daily-summary-export" />;
  },
}));

vi.mock('../../components/WeeklySummaryExport', () => ({
  default: (props: Record<string, unknown>) => {
    capturedWeeklyProps.push(props);
    return <div data-testid="weekly-summary-export" />;
  },
}));

vi.mock('../../components/MonthlySummaryExport', () => ({
  default: () => <div data-testid="monthly-summary-export" />,
}));

vi.mock('../../components/RangeSummaryExport', () => ({
  default: () => <div data-testid="range-summary-export" />,
}));

vi.mock('recharts', () => ({
  ResponsiveContainer: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
  PieChart: ({ children }: { children?: React.ReactNode }) => <svg>{children}</svg>,
  Pie: ({ children }: { children?: React.ReactNode }) => <g>{children}</g>,
  Cell: () => <g />,
  Tooltip: () => null,
  Legend: () => null,
  LineChart: ({ children }: { children?: React.ReactNode }) => <svg>{children}</svg>,
  Line: () => <g />,
  XAxis: () => <g />,
  YAxis: () => <g />,
  CartesianGrid: () => <g />,
  BarChart: ({ children }: { children?: React.ReactNode }) => <svg>{children}</svg>,
  Bar: () => <g />,
  ReferenceLine: () => <g />,
  AreaChart: ({ children }: { children?: React.ReactNode }) => <svg>{children}</svg>,
  Area: () => <g />,
  ComposedChart: ({ children }: { children?: React.ReactNode }) => <svg>{children}</svg>,
  ScatterChart: ({ children }: { children?: React.ReactNode }) => <svg>{children}</svg>,
  Scatter: () => <g />,
  ZAxis: () => <g />,
}));

if (!(globalThis as unknown as { ResizeObserver?: unknown }).ResizeObserver) {
  (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

Object.defineProperty(window, 'matchMedia', {
  writable: true,
  value: vi.fn().mockImplementation((query: string) => ({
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

const buildBaseDb = (overrides: Partial<DBData> = {}): DBData => ({
  tasks: [],
  taskOccurrences: [],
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
  reflectionLetters: [],
  sleepRecords: [],
  dietRecords: [],
  dietFavorites: [],
  waterRecords: [],
  settings: {
    general: { username: 'Tester', exportPath: 'C:\\Exports' },
    schedule: { startOfWeek: 1, dayStartHour: 0 },
    focus: {},
    notifications: {},
    interface: {},
    diet: { dailyWaterGoal: 2000 },
  } as unknown as DBData['settings'],
  ...overrides,
});

describe('Statistics refresh, pre-export force sync, and unmount lifecycle', () => {
  let currentDb: DBData;
  let dbReadMock: ReturnType<typeof vi.fn>;
  let saveImageMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    // Sunday 2026-04-12 so week 2026-04-06..2026-04-12 is exportable
    vi.setSystemTime(new Date('2026-04-12T12:00:00'));

    invalidateRawDbSnapshot();
    authorizeLocalMarkdownMediaMock.mockReset().mockResolvedValue([]);
    captureElementToPngDataUrlMock.mockReset().mockResolvedValue('data:image/png;base64,mock');
    capturedWeeklyProps.length = 0;
    capturedDailyProps.length = 0;

    currentDb = buildBaseDb();
    dbReadMock = vi.fn(async () => currentDb);
    saveImageMock = vi.fn(async () => ({
      canceled: false,
      success: true,
      filePath: 'C:\\Exports\\stats.png',
    }));

    (window as unknown as { electronAPI: unknown }).electronAPI = {
      dbRead: dbReadMock,
      dbUpdate: vi.fn(async (key: keyof DBData, value: unknown) => {
        (currentDb as unknown as Record<string, unknown>)[key] = value;
        return currentDb;
      }),
      saveImage: saveImageMock,
      selectDirectory: vi.fn(async () => ({ canceled: true, filePaths: [], baseDir: null })),
      selectMedia: vi.fn(async () => ({ canceled: true, filePaths: [], baseDir: null })),
    };
  });

  afterEach(() => {
    invalidateRawDbSnapshot();
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  it('XV-01: listens to weeklyReviews, dietFavorites, and all DB_UPDATED_EVENT broadcasts to refresh data', async () => {
    render(
      <App>
        <Statistics />
      </App>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('statistics-figma-scene')).toBeInTheDocument();
    });
    const initialReads = dbReadMock.mock.calls.length;

    // Broadcast weeklyReviews -> triggers debounced reload
    currentDb = buildBaseDb({
      weeklyReviews: [
        {
          id: 'wr-new',
          startDate: '2026-04-06',
          endDate: '2026-04-12',
          content: '广播写入的新周复盘',
          createdAt: '2026-04-12T10:00:00Z',
          updatedAt: '2026-04-12T10:00:00Z',
        },
      ],
    });
    act(() => {
      window.dispatchEvent(new CustomEvent(DB_UPDATED_EVENT, {
        detail: { key: 'weeklyReviews', value: currentDb.weeklyReviews },
      }));
    });

    await waitFor(() => {
      expect(dbReadMock.mock.calls.length).toBeGreaterThan(initialReads);
    }, { timeout: 2000 });

    const afterWeeklyReviewReads = dbReadMock.mock.calls.length;

    // Broadcast dietFavorites -> also triggers reload
    act(() => {
      window.dispatchEvent(new CustomEvent(DB_UPDATED_EVENT, {
        detail: { key: 'dietFavorites', value: [] },
      }));
    });

    await waitFor(() => {
      expect(dbReadMock.mock.calls.length).toBeGreaterThan(afterWeeklyReviewReads);
    }, { timeout: 2000 });

    const afterDietFavReads = dbReadMock.mock.calls.length;

    // Broadcast 'all' (full restore / external undoBatch) -> triggers reload
    act(() => {
      window.dispatchEvent(new CustomEvent(DB_UPDATED_EVENT, {
        detail: { key: 'all', value: null },
      }));
    });

    await waitFor(() => {
      expect(dbReadMock.mock.calls.length).toBeGreaterThan(afterDietFavReads);
    }, { timeout: 2000 });
  });

  it('XV-01 + DC-08 + DC-10 + RC-03: force-refreshes authoritative DB snapshot before export, forwards logicalToday, hides empty dietStats, and tolerates media auth failure', async () => {
    authorizeLocalMarkdownMediaMock.mockRejectedValueOnce(new Error('UNC path rejected'));

    render(
      <App>
        <Statistics />
      </App>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('statistics-figma-scene')).toBeInTheDocument();
    });

    // Mutate backing DB WITHOUT dispatching DB_UPDATED_EVENT (simulates missed broadcast or <250ms race)
    currentDb = buildBaseDb({
      weeklyReviews: [
        {
          id: 'wr-fresh',
          startDate: '2026-04-06',
          endDate: '2026-04-12',
          content: '![bad](\\\\server\\share\\x.png)\n导出前强刷拿到的最新复盘',
          createdAt: '2026-04-12T11:30:00Z',
          updatedAt: '2026-04-12T11:30:00Z',
        },
      ],
      focusLogs: [
        {
          id: 'f-fresh',
          date: '2026-04-10',
          startTime: '09:00',
          endTime: '11:00',
          duration: 120,
          tag: '深度工作',
          createdAt: '',
          updatedAt: '',
        },
      ],
    });

    fireEvent.click(screen.getByTestId('statistics-export-button'));
    fireEvent.click(await screen.findByTestId('stat-export-confirm'));

    await waitFor(() => {
      expect(saveImageMock).toHaveBeenCalledTimes(1);
    });

    const exportedProps = capturedWeeklyProps.at(-1)!;
    expect(exportedProps.reviewContent).toContain('导出前强刷拿到的最新复盘');
    expect(exportedProps.logicalToday).toBe('2026-04-12');
    expect(exportedProps.dietStats).toBeUndefined();
    expect((exportedProps.stats as { totalFocus: number }).totalFocus).toBe(120);
    expect(authorizeLocalMarkdownMediaMock).toHaveBeenCalledTimes(1);
  });

  it('RC-05: unmounting mid-export aborts capture/save, destroys open confirm modal, and shows no error toast', async () => {
    currentDb = buildBaseDb({
      settings: {
        general: { username: 'Tester', exportPath: '' },
        schedule: { startOfWeek: 1, dayStartHour: 0 },
        focus: {},
        notifications: {},
        interface: {},
        diet: { dailyWaterGoal: 2000 },
      } as unknown as DBData['settings'],
    });

    // Case 1: unmount while default-path confirm dialog is open
    const view1 = render(
      <App>
        <Statistics />
      </App>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('statistics-figma-scene')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId('statistics-export-button'));
    fireEvent.click(await screen.findByTestId('stat-export-confirm'));

    expect(await screen.findByText(/您尚未设置默认图片导出路径/, {}, { timeout: 5000 })).toBeInTheDocument();

    view1.unmount();

    await waitFor(() => {
      expect(screen.queryByText(/您尚未设置默认图片导出路径/)).not.toBeInTheDocument();
    });
    expect(saveImageMock).not.toHaveBeenCalled();

    // Case 2: unmount while captureElementToPngDataUrl is pending and later rejects -> no error toast
    let rejectCapture!: (err: Error) => void;
    captureElementToPngDataUrlMock.mockImplementationOnce(
      () => new Promise<string>((_resolve, reject) => {
        rejectCapture = reject;
      }),
    );

    const view2 = render(
      <App>
        <Statistics />
      </App>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('statistics-figma-scene')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId('statistics-export-button'));
    fireEvent.click(await screen.findByTestId('stat-export-confirm'));

    await waitFor(() => {
      expect(captureElementToPngDataUrlMock).toHaveBeenCalledTimes(2);
    });

    view2.unmount();

    await act(async () => {
      rejectCapture(new Error('canvas exploded after unmount'));
      await Promise.resolve();
    });

    expect(screen.queryByText(/导出失败|canvas exploded/)).not.toBeInTheDocument();
    expect(saveImageMock).not.toHaveBeenCalled();
  });
});
