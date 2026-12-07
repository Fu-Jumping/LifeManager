import { App } from 'antd';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import Statistics from './index';

const {
  authorizeLocalMarkdownMediaMock,
  captureElementToPngDataUrlMock,
  runExportWithDefaultPathMock,
} = vi.hoisted(() => ({
  authorizeLocalMarkdownMediaMock: vi.fn(async () => []),
  captureElementToPngDataUrlMock: vi.fn(async () => 'data:image/png;base64,mock'),
  runExportWithDefaultPathMock: vi.fn(async () => undefined),
}));

vi.mock('../../services/mediaAuthorization', () => ({
  authorizeLocalMarkdownMedia: authorizeLocalMarkdownMediaMock,
}));

vi.mock('../../utils/defaultExportPathFlow', () => ({
  runExportWithDefaultPath: runExportWithDefaultPathMock,
}));

vi.mock('../../utils/exportCapture', () => ({
  captureElementToPngDataUrl: captureElementToPngDataUrlMock,
  buildExportHtml2CanvasOptions: vi.fn((element) => {
    const rect = element?.getBoundingClientRect?.() ?? { width: 0, height: 0 };
    const width = Math.ceil(rect.width || 1600);
    const height = Math.ceil(element?.scrollHeight || rect.height || width);
    return {
      useCORS: true,
      scale: 2,
      backgroundColor: null,
      width,
      height,
      windowWidth: width,
      windowHeight: height,
      scrollX: 0,
      scrollY: 0,
    };
  }),
  ExportTooLargeError: class ExportTooLargeErrorMock extends Error {},
}));

vi.mock('../../components/DailySummaryExport', () => ({
  default: () => <div data-testid="daily-summary-export" />,
}));

vi.mock('../../components/WeeklySummaryExport', () => ({
  default: () => <div data-testid="weekly-summary-export" />,
}));

vi.mock('../../components/MonthlySummaryExport', () => ({
  default: () => <div data-testid="monthly-summary-export" />,
}));

vi.mock('../../components/RangeSummaryExport', () => ({
  default: () => <div data-testid="range-summary-export" />,
}));

vi.mock('recharts', () => ({
  ResponsiveContainer: ({ children }: any) => <div>{children}</div>,
  PieChart: ({ children }: any) => <svg>{children}</svg>,
  Pie: ({ children }: any) => <g>{children}</g>,
  Cell: () => <g />,
  Tooltip: () => null,
  Legend: () => null,
  LineChart: ({ children }: any) => <svg>{children}</svg>,
  Line: () => <g />,
  XAxis: () => <g />,
  YAxis: () => <g />,
  CartesianGrid: () => <g />,
  BarChart: ({ children }: any) => <svg>{children}</svg>,
  Bar: () => <g />,
  ReferenceLine: () => <g />,
  AreaChart: ({ children }: any) => <svg>{children}</svg>,
  Area: () => <g />,
  ComposedChart: ({ children }: any) => <svg>{children}</svg>,
  ScatterChart: ({ children }: any) => <svg>{children}</svg>,
  Scatter: () => <g />,
  ZAxis: () => <g />,
}));

if (!(globalThis as any).ResizeObserver) {
  (globalThis as any).ResizeObserver = class {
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

describe('Statistics export media authorization', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-04-14T10:00:00'));

    authorizeLocalMarkdownMediaMock.mockClear();
    captureElementToPngDataUrlMock.mockClear();
    runExportWithDefaultPathMock.mockClear();

    const db: any = {
      tasks: [],
      habits: [],
      habitRecords: [],
      focusLogs: [],
      progressRecords: [],
      countdowns: [],
      journals: {
        '2026-04-14': {
          date: '2026-04-14',
          lifeLog: '![本地图片](file:///D:/Exports/journal.png)',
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
        general: { exportPath: 'C:\\Exports' },
        schedule: { startOfWeek: 1, dayStartHour: 0 },
        focus: {},
        notifications: {},
        interface: {},
        diet: {},
      },
    };

    (window as any).__test_db__ = db;
    (window as any).electronAPI = {
      dbRead: vi.fn(async () => (window as any).__test_db__),
      dbUpdate: vi.fn(async (key: string, value: any) => {
        (window as any).__test_db__[key] = value;
        return (window as any).__test_db__;
      }),
      saveImage: vi.fn(async () => ({
        canceled: false,
        filePath: 'C:\\Exports\\stats.png',
      })),
      selectMedia: vi.fn(async () => ({
        canceled: false,
        baseDir: 'C:\\Exports',
        filePaths: [],
      })),
    };
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('delegates today journal media to authorizeLocalMarkdownMedia before capturing', async () => {
    render(
      <App>
        <Statistics />
      </App>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('stat-topbar')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /今日/ }));
    fireEvent.click(screen.getByTestId('statistics-export-button'));
    fireEvent.click(await screen.findByTestId('stat-export-confirm'));

    await waitFor(() => {
      expect(authorizeLocalMarkdownMediaMock).toHaveBeenCalledWith(
        '![本地图片](file:///D:/Exports/journal.png)',
      );
      expect(captureElementToPngDataUrlMock).toHaveBeenCalled();
    });

    expect(authorizeLocalMarkdownMediaMock.mock.invocationCallOrder[0]).toBeLessThan(
      captureElementToPngDataUrlMock.mock.invocationCallOrder[0],
    );
  });

  it('delegates remote-only today journal to authorizeLocalMarkdownMedia (helper skips IPC internally)', async () => {
    (window as any).__test_db__ = {
      ...(window as any).__test_db__,
      journals: {
        '2026-04-14': {
          date: '2026-04-14',
          lifeLog: '![远程图片](https://example.com/cover.png)',
        },
      },
    };

    render(
      <App>
        <Statistics />
      </App>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('stat-topbar')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /今日/ }));
    fireEvent.click(screen.getByTestId('statistics-export-button'));
    fireEvent.click(await screen.findByTestId('stat-export-confirm'));

    await waitFor(() => {
      expect(authorizeLocalMarkdownMediaMock).toHaveBeenCalledWith(
        '![远程图片](https://example.com/cover.png)',
      );
      expect(captureElementToPngDataUrlMock).toHaveBeenCalled();
    });
  });
});
