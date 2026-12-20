import { App } from 'antd';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import Statistics from './index';

const { runExportWithDefaultPathMock, captureElementToPngDataUrlMock, capturedWeeklyProps } = vi.hoisted(() => ({
  runExportWithDefaultPathMock: vi.fn(async () => undefined),
  captureElementToPngDataUrlMock: vi.fn(async () => 'data:image/png;base64,mock'),
  capturedWeeklyProps: [] as Record<string, any>[],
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
  default: (props: Record<string, any>) => {
    capturedWeeklyProps.push(props);
    return <div data-testid="weekly-summary-export">本周总结</div>;
  },
}));

vi.mock('../../components/MonthlySummaryExport', () => ({
  default: () => <div data-testid="monthly-summary-export" />,
}));

vi.mock('../../components/RangeSummaryExport', () => ({
  default: () => <div data-testid="range-summary-export">区间总结</div>,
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

describe('Statistics custom export', () => {
  beforeEach(() => {
    runExportWithDefaultPathMock.mockClear();
    captureElementToPngDataUrlMock.mockClear();
    capturedWeeklyProps.length = 0;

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

  it('exports year ranges through the dedicated range component with a start-end filename', async () => {
    render(
      <App>
        <Statistics />
      </App>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('statistics-figma-scene')).toBeInTheDocument();
    });

    // 决策 S-2：本年页签与自定义区间（日历钮）都走 range 模板；
    // 自定义区间的解析口径由 exportLogic.test.ts 单测覆盖，这里回归 range 组件渲染链。
    fireEvent.click(screen.getByRole('button', { name: /本年/ }));
    fireEvent.click(screen.getByTestId('statistics-export-button'));
    fireEvent.click(await screen.findByTestId('stat-export-confirm'));

    const year = new Date().getFullYear();
    await waitFor(() => {
      expect(runExportWithDefaultPathMock).toHaveBeenCalledWith(
        expect.objectContaining({
          fileName: `LifeManager_Statistics_year_${year}-01-01_${year}-12-31.png`,
        }),
      );
      const capturedElement = captureElementToPngDataUrlMock.mock.calls[0]?.[0];
      expect(capturedElement?.getAttribute('data-testid')).toBe('range-summary-export');
    }, { timeout: 10000 });

    expect(screen.queryByText('本周总结')).not.toBeInTheDocument();
  });

  it('keeps the custom range entry behind the topbar calendar button', async () => {
    render(
      <App>
        <Statistics />
      </App>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('statistics-figma-scene')).toBeInTheDocument();
    });

    expect(screen.queryByRole('tab', { name: /自定义/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('stat-custom-range-button'));

    await waitFor(() => {
      expect(document.querySelector('.ant-picker-dropdown:not(.ant-picker-dropdown-hidden)')).toBeInTheDocument();
    });
  });

  it('passes matching weeklyReviews content and nextWeekPlan to WeeklySummaryExport', async () => {
    const RealDate = Date;
    const fixed = new RealDate('2026-04-12T12:00:00');
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(fixed);

    try {
      const dbReadMock = (window as any).electronAPI.dbRead;
      const baseDb = await dbReadMock();
      baseDb.weeklyReviews = [
        {
          id: 'wr-1',
          startDate: '2026-04-06',
          endDate: '2026-04-12',
          content: '本周深度复盘内容',
          nextWeekPlan: '下周核心计划',
          createdAt: '',
          updatedAt: '',
        },
      ];

      render(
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
        expect(capturedWeeklyProps.at(-1)).toEqual(
          expect.objectContaining({
            reviewContent: '本周深度复盘内容',
            nextWeekPlan: '下周核心计划',
          }),
        );
      });
    } finally {
      vi.useRealTimers();
    }
  });
});
