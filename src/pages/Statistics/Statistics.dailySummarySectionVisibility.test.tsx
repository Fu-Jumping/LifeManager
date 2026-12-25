import { App } from 'antd';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Statistics from './index';

const { capturedDailySummaryExportProps } = vi.hoisted(() => ({
  capturedDailySummaryExportProps: [] as Record<string, any>[],
}));

vi.mock('../../commands/settings', () => ({
  updateDeviceSettings: vi.fn(async () => ({
    settings: {
      general: { exportPath: 'D:\\Exports' },
    },
  })),
}));

vi.mock('../../utils/exportCapture', () => ({
  captureElementToPngDataUrl: vi.fn(async () => 'data:image/png;base64,mock'),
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
  default: (props: Record<string, any>) => {
    capturedDailySummaryExportProps.push(props);
    return <div data-testid="daily-summary-export" />;
  },
}));

vi.mock('../../components/WeeklySummaryExport', () => ({
  default: () => <div data-testid="weekly-summary-export" />,
}));

vi.mock('../../components/MonthlySummaryExport', () => ({
  default: () => <div data-testid="monthly-summary-export" />,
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

describe('Statistics daily summary export section visibility', () => {
  const RealDate = Date;

  beforeEach(() => {
    capturedDailySummaryExportProps.length = 0;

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
        general: { username: 'User', exportPath: 'C:\\Exports' },
        companion: {},
        schedule: { startOfWeek: 1, dayStartHour: 0 },
        focus: {},
        notifications: {},
        interface: {},
        diet: {},
        dailySummary: {
          sections: {
            sleep: true,
            focus: false,
            diet: true,
            journal: true,
            tasks: true,
            projectProgress: true,
            habits: true,
            tomorrowTasks: false,
          },
        },
      },
    };

    (window as any).__test_db__ = db;
    (window as any).electronAPI = {
      dbRead: vi.fn(async () => (window as any).__test_db__),
      dbUpdate: vi.fn(async (key: string, value: unknown) => {
        (window as any).__test_db__[key] = value;
        return (window as any).__test_db__;
      }),
      saveImage: vi.fn(async () => ({
        canceled: false,
        filePath: 'D:\\Exports\\stats.png',
        normalizedDir: 'D:\\Exports',
      })),
    };
  });

  afterEach(() => {
    globalThis.Date = RealDate;
  });

  it('passes daily summary section visibility settings to the today export component', async () => {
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
      expect(capturedDailySummaryExportProps.at(-1)?.sectionVisibility).toEqual(
        expect.objectContaining({
          focus: false,
          tomorrowTasks: false,
          sleep: true,
        }),
      );
    });
  });

  it('uses the same logical date and merged focus session range as the daily summary page when exporting today', async () => {
    const fixed = new RealDate('2026-04-13T02:30:00');
    class MockDate extends RealDate {
      constructor(...args: unknown[]) {
        if (args.length === 0) {
          super(fixed.getTime());
        } else if (args.length === 1) {
          super(args[0] as string | number | Date);
        } else {
          super(...(args as [number, number, number?, number?, number?, number?, number?]));
        }
      }
      static now() {
        return fixed.getTime();
      }
    }
    globalThis.Date = MockDate as unknown as DateConstructor;

    (window as any).__test_db__ = {
      ...(window as any).__test_db__,
      focusLogs: [
        {
          id: 'focus-1',
          sessionId: 'session-1',
          date: '2026-04-12',
          startTime: '23:50',
          endTime: '00:00',
          duration: 10,
          tag: 'Night Study',
        },
        {
          id: 'focus-2',
          sessionId: 'session-1',
          date: '2026-04-13',
          startTime: '00:00',
          endTime: '00:10',
          duration: 10,
          tag: 'Night Study',
        },
      ],
      journals: {
        '2026-04-12': {
          date: '2026-04-12',
          lifeLog: 'Yesterday journal',
        },
      },
      settings: {
        ...(window as any).__test_db__.settings,
        schedule: {
          startOfWeek: 1,
          dayStartHour: 4,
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
      expect(capturedDailySummaryExportProps.at(-1)).toEqual(
        expect.objectContaining({
          date: '2026-04-12',
          stats: expect.objectContaining({
            focus: '10min',
          }),
        }),
      );
    });

    expect(capturedDailySummaryExportProps.at(-1)?.focusLogs).toEqual([
      expect.objectContaining({
        date: '2026-04-12',
        startTime: '23:50',
        endTime: '00:00',
        sessionStartTime: '23:50',
        sessionEndTime: '00:10',
        duration: 10,
      }),
    ]);
  });
});
