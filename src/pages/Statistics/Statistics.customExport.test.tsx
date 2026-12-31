import { App } from 'antd';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import * as dbService from '../../services/db';
import Statistics from './index';

const {
  runExportWithDefaultPathMock,
  captureElementToPngDataUrlMock,
  capturedWeeklyProps,
  capturedMonthlyProps,
  capturedRangeProps,
} = vi.hoisted(() => ({
  runExportWithDefaultPathMock: vi.fn(async () => undefined),
  captureElementToPngDataUrlMock: vi.fn<(element?: HTMLElement | null, ...args: unknown[]) => Promise<string>>(async () => 'data:image/png;base64,mock'),
  capturedWeeklyProps: [] as Record<string, any>[],
  capturedMonthlyProps: [] as Record<string, any>[],
  capturedRangeProps: [] as Record<string, any>[],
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
  default: (props: Record<string, any>) => {
    capturedMonthlyProps.push(props);
    return <div data-testid="monthly-summary-export" />;
  },
}));

vi.mock('../../components/RangeSummaryExport', () => ({
  default: (props: Record<string, any>) => {
    capturedRangeProps.push(props);
    return <div data-testid="range-summary-export">区间总结</div>;
  },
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
    capturedMonthlyProps.length = 0;
    capturedRangeProps.length = 0;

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
          fileName: `青竹_数据统计_本年_${year}-01-01_${year}-12-31.png`,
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
            // DC-13：本周导出统一复用 buildWeeklySummaryPayload -> buildNextWeekPlanDocument 合成格式
            nextWeekPlan: '补充说明：\n下周核心计划',
          }),
        );
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it('HLTHSTAT-8: weekly export deduplicates sleep, subtracts latency, excludes nap-only records, and passes dayStartHour', async () => {
    const RealDate = Date;
    const fixed = new RealDate('2026-04-12T12:00:00');
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(fixed);

    try {
      const dbReadMock = (window as any).electronAPI.dbRead;
      const baseDb = await dbReadMock();
      baseDb.settings.schedule = { startOfWeek: 1, dayStartHour: 4 };
      baseDb.sleepRecords = [
        // 同日旧记录（应被去重）
        {
          id: 'sleep-old',
          date: '2026-04-08',
          bedTime: '22:00',
          wakeTime: '06:20',
          duration: 500,
          sleepLatencyMinutes: 0,
          quality: 5,
          tags: [],
          createdAt: '2026-04-08T07:00:00Z',
          updatedAt: '2026-04-08T07:00:00Z',
          deletedAt: null,
        },
        // 同日新记录（净睡眠 = 480 - 30 = 450）
        {
          id: 'sleep-new',
          date: '2026-04-08',
          bedTime: '23:00',
          wakeTime: '07:00',
          duration: 480,
          sleepLatencyMinutes: 30,
          quality: 4,
          tags: [],
          createdAt: '2026-04-08T08:00:00Z',
          updatedAt: '2026-04-08T09:00:00Z',
          deletedAt: null,
        },
        // 纯午睡记录（duration: 0，不应拉低平均夜间睡眠）
        {
          id: 'sleep-nap-only',
          date: '2026-04-09',
          bedTime: '',
          wakeTime: '',
          duration: 0,
          quality: 3,
          tags: [],
          naps: [{ id: 'n1', startTime: '13:00', endTime: '13:30', duration: 30 }],
          createdAt: '2026-04-09T14:00:00Z',
          updatedAt: '2026-04-09T14:00:00Z',
          deletedAt: null,
        },
      ];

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

      await waitFor(() => {
        expect(runExportWithDefaultPathMock).toHaveBeenCalledTimes(1);
        expect(capturedWeeklyProps.at(-1)).toEqual(
          expect.objectContaining({
            dayStartHour: 4,
            logicalToday: '2026-04-12',
            sleepStats: expect.objectContaining({
              avgDuration: 450,
              avgQuality: 4,
              totalRecords: 1,
            }),
          }),
        );
      });
      view1.unmount();

      // 仅有纯午睡记录时，sleepStats 应为 undefined（渲染为「暂无记录」而非 0m）
      capturedWeeklyProps.length = 0;
      runExportWithDefaultPathMock.mockClear();
      baseDb.sleepRecords = [baseDb.sleepRecords[2]];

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
        expect(runExportWithDefaultPathMock).toHaveBeenCalledTimes(1);
        expect(capturedWeeklyProps.length).toBeGreaterThan(0);
      });
      expect(capturedWeeklyProps.at(-1)?.sleepStats).toBeUndefined();
      expect(capturedWeeklyProps.at(-1)?.dayStartHour).toBe(4);
    } finally {
      vi.useRealTimers();
    }
  });

  it('HLTHSTAT-8: annual and monthly exports divide avgFocus/avgWater by elapsed days up to logicalToday and pass dayStartHour', async () => {
    const RealDate = Date;
    // 2026-01-11 02:00 在 dayStartHour=4 下逻辑日期仍是 2026-01-10（已过 10 天）
    const fixed = new RealDate(2026, 0, 11, 2, 0, 0);
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(fixed);

    try {
      const dbReadMock = (window as any).electronAPI.dbRead;
      const baseDb = await dbReadMock();
      baseDb.settings.schedule = { startOfWeek: 1, dayStartHour: 4 };
      baseDb.focusLogs = Array.from({ length: 10 }, (_, index) => ({
        id: `f-${index + 1}`,
        date: `2026-01-${String(index + 1).padStart(2, '0')}`,
        startTime: '09:00',
        endTime: '11:00',
        duration: 120,
        tag: '学习',
        createdAt: '',
        updatedAt: '',
      }));
      baseDb.waterRecords = Array.from({ length: 10 }, (_, index) => ({
        id: `w-${index + 1}`,
        date: `2026-01-${String(index + 1).padStart(2, '0')}`,
        amount: 2000,
        goal: 2000,
        createdAt: '',
        updatedAt: '',
      }));

      const view = render(
        <App>
          <Statistics />
        </App>,
      );

      await waitFor(() => {
        expect(screen.getByTestId('statistics-figma-scene')).toBeInTheDocument();
      });

      fireEvent.click(screen.getByRole('button', { name: /本年/ }));
      fireEvent.click(screen.getByTestId('statistics-export-button'));
      fireEvent.click(await screen.findByTestId('stat-export-confirm'));

      await waitFor(() => {
        expect(runExportWithDefaultPathMock).toHaveBeenCalledTimes(1);
        expect(capturedRangeProps.at(-1)).toEqual(
          expect.objectContaining({
            dayStartHour: 4,
            stats: expect.objectContaining({
              totalFocus: 1200,
              avgFocus: 120,
            }),
            dietStats: expect.objectContaining({
              totalWater: 20000,
              avgWater: 2000,
            }),
          }),
        );
      });
      view.unmount();

      // 月末导出 MonthlySummaryExport 同样接收 dayStartHour
      runExportWithDefaultPathMock.mockClear();
      vi.setSystemTime(new RealDate(2026, 3, 30, 12, 0, 0));
      render(
        <App>
          <Statistics />
        </App>,
      );

      await waitFor(() => {
        expect(screen.getByTestId('statistics-figma-scene')).toBeInTheDocument();
      });

      fireEvent.click(screen.getByRole('button', { name: /本月/ }));
      fireEvent.click(screen.getByTestId('statistics-export-button'));
      fireEvent.click(await screen.findByTestId('stat-export-confirm'));

      await waitFor(() => {
        expect(runExportWithDefaultPathMock).toHaveBeenCalledTimes(1);
        expect(capturedMonthlyProps.at(-1)).toEqual(
          expect.objectContaining({
            dayStartHour: 4,
          }),
        );
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it('HLT-12 & HLT-13: weekly and annual exports forward dayStartHour to project collections and deduplicate/filter habit completedDays via buildHabitRangeStats', async () => {
    const RealDate = Date;
    // 2026-04-12 (Sunday) is the last day of week 2026-04-06..2026-04-12, so weekly export is permitted
    const fixed = new RealDate(2026, 3, 12, 12, 0, 0);
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(fixed);

    try {
      const dbReadMock = (window as any).electronAPI.dbRead;
      const baseDb = await dbReadMock();
      baseDb.settings.schedule = { startOfWeek: 1, dayStartHour: 4 };
      // Project created at 2026-04-13 01:30 local -> under dayStartHour=4, logical startDate is 2026-04-12 (Sunday, inside week 04-06..04-12)
      const lateNightSundayCreatedAt = new RealDate(2026, 3, 13, 1, 30, 0).toISOString();
      baseDb.tasks = [
        {
          id: 'proj-late-week',
          title: '周日凌晨新建项目',
          status: 'todo',
          isDailyPlan: false,
          dateMode: 'progress',
          progressConfig: { type: 'count', total: 10, currentCount: 2, unit: '次' },
          projectMeta: { kind: 'continuous', status: 'in_progress' },
          timeSpent: 0,
          createdAt: lateNightSundayCreatedAt,
          updatedAt: lateNightSundayCreatedAt,
        },
      ];
      baseDb.habits = [
        {
          id: 'h-mwf',
          title: '周一三五训练',
          type: 'boolean',
          goal: 1,
          unit: '次',
          frequency: { type: 'weekly', days: [1, 3, 5] },
          archived: false,
          createdAt: '2026-04-01T00:00:00.000Z',
        },
      ];
      baseDb.habitRecords = [
        // Monday 2026-04-06 (due): duplicate active completed rows -> must count ONCE
        { id: 'hr-mon-1', habitId: 'h-mwf', date: '2026-04-06', value: 1, completed: true, createdAt: '', updatedAt: '2026-04-06T08:00:00Z' },
        { id: 'hr-mon-2', habitId: 'h-mwf', date: '2026-04-06', value: 1, completed: true, createdAt: '', updatedAt: '2026-04-06T09:00:00Z' },
        // Tuesday 2026-04-07 (NOT due): must NOT count
        { id: 'hr-tue', habitId: 'h-mwf', date: '2026-04-07', value: 1, completed: true, createdAt: '', updatedAt: '2026-04-07T08:00:00Z' },
        // Wednesday 2026-04-08 (due): older completed: true superseded by newer completed: false -> must NOT count
        { id: 'hr-wed-old', habitId: 'h-mwf', date: '2026-04-08', value: 1, completed: true, createdAt: '', updatedAt: '2026-04-08T08:00:00Z' },
        { id: 'hr-wed-new', habitId: 'h-mwf', date: '2026-04-08', value: 0, completed: false, createdAt: '', updatedAt: '2026-04-08T09:00:00Z' },
        // Friday 2026-04-10 (due & elapsed): counts -> weekly total must be 2
        { id: 'hr-fri', habitId: 'h-mwf', date: '2026-04-10', value: 1, completed: true, createdAt: '', updatedAt: '2026-04-10T08:00:00Z' },
        // Future Monday 2026-04-13 (after logicalToday 2026-04-12): must NOT count in annual export
        { id: 'hr-future-mon', habitId: 'h-mwf', date: '2026-04-13', value: 1, completed: true, createdAt: '', updatedAt: '2026-04-13T08:00:00Z' },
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
        expect(runExportWithDefaultPathMock).toHaveBeenCalledTimes(1);
        expect(capturedWeeklyProps.length).toBeGreaterThan(0);
      });

      const lastWeeklyProps = capturedWeeklyProps.at(-1)!;
      expect(lastWeeklyProps.progressTasks.map((t: { id: string }) => t.id)).toContain('proj-late-week');
      expect(lastWeeklyProps.habits).toEqual([
        expect.objectContaining({
          id: 'h-mwf',
          completedDays: 2,
        }),
      ]);

      // Annual (range) export must also exclude future-dated 2026-04-13 habit check-in beyond logicalToday 2026-04-12
      runExportWithDefaultPathMock.mockClear();
      fireEvent.click(screen.getByRole('button', { name: /本年/ }));
      fireEvent.click(screen.getByTestId('statistics-export-button'));
      fireEvent.click(await screen.findByTestId('stat-export-confirm'));

      await waitFor(() => {
        expect(runExportWithDefaultPathMock).toHaveBeenCalledTimes(1);
        expect(capturedRangeProps.length).toBeGreaterThan(0);
      });
      expect(capturedRangeProps.at(-1)?.habits).toEqual([
        expect.objectContaining({
          id: 'h-mwf',
          completedDays: 2,
        }),
      ]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('T04-09, T12-04, T12-05 & T12-07: annual export dedupes water, clamps task completion to logicalToday, excludes skipped occurrences, keeps paused/not_started projects, and passes logicalToday', async () => {
    const RealDate = Date;
    // 2026-06-22 01:30 under dayStartHour=4 -> logicalToday is 2026-06-21
    const fixed = new RealDate(2026, 5, 22, 1, 30, 0);
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(fixed);

    try {
      const dbReadMock = (window as any).electronAPI.dbRead;
      const baseDb = await dbReadMock();
      baseDb.settings.schedule = { startOfWeek: 1, dayStartHour: 4 };
      baseDb.taskOccurrences = [
        {
          id: 't-rec:2026-06-20',
          taskId: 't-rec',
          occurrenceDate: '2026-06-20',
          statusOverride: 'completed',
          createdAt: '',
          updatedAt: '',
        },
        {
          id: 't-rec:2026-06-21',
          taskId: 't-rec',
          occurrenceDate: '2026-06-21',
          statusOverride: 'skipped',
          createdAt: '',
          updatedAt: '',
        },
      ];
      baseDb.tasks = [
        {
          id: 't-rec',
          title: '每日任务',
          status: 'todo',
          isDailyPlan: false,
          dateMode: 'recurring',
          startDate: '2026-06-20',
          recurringRule: { frequency: 'daily', interval: 1 },
          timeSpent: 0,
          createdAt: '',
          updatedAt: '',
        },
        {
          id: 't-future',
          title: '下半年计划任务',
          status: 'todo',
          isDailyPlan: false,
          dateMode: 'single',
          planDate: '2026-10-01',
          startDate: '2026-10-01',
          timeSpent: 0,
          createdAt: '',
          updatedAt: '',
        },
        {
          id: 'proj-paused',
          title: '搁置项目',
          status: 'todo',
          isDailyPlan: false,
          dateMode: 'progress',
          startDate: '2026-03-01',
          progressConfig: { type: 'count', total: 10, currentCount: 3, unit: '次' },
          projectMeta: { kind: 'continuous', status: 'paused', manualStatus: 'paused' },
          timeSpent: 0,
          createdAt: '2026-03-01T08:00:00.000Z',
          updatedAt: '2026-03-01T08:00:00.000Z',
        },
        {
          id: 'proj-not-started',
          title: '未开始项目',
          status: 'todo',
          isDailyPlan: false,
          dateMode: 'progress',
          startDate: '2026-09-01',
          endDate: '2026-11-01',
          progressConfig: { type: 'count', total: 5, currentCount: 0, unit: '章' },
          projectMeta: { kind: 'stage', status: 'not_started' },
          timeSpent: 0,
          createdAt: '2026-06-01T08:00:00.000Z',
          updatedAt: '2026-06-01T08:00:00.000Z',
        },
      ];
      baseDb.waterRecords = [
        { id: 'w-old', date: '2026-06-20', amount: 1200, goal: 2000, createdAt: '', updatedAt: '2026-06-20T08:00:00Z' },
        { id: 'w-new', date: '2026-06-20', amount: 2400, goal: 2000, createdAt: '', updatedAt: '2026-06-20T18:00:00Z' },
      ];

      // Bypass getDB normalization so data.waterRecords reaches Statistics with unmerged duplicate rows
      const getDbSpy = vi.spyOn(dbService, 'getDB').mockResolvedValue(baseDb);

      try {
        render(
          <App>
            <Statistics />
          </App>,
        );

        await waitFor(() => {
          expect(screen.getByTestId('statistics-figma-scene')).toBeInTheDocument();
        });

        fireEvent.click(screen.getByRole('button', { name: /本年/ }));
        fireEvent.click(screen.getByTestId('statistics-export-button'));
        fireEvent.click(await screen.findByTestId('stat-export-confirm'));

        await waitFor(() => {
          expect(runExportWithDefaultPathMock).toHaveBeenCalledTimes(1);
          expect(capturedRangeProps.length).toBeGreaterThan(0);
        });

        const lastRangeProps = capturedRangeProps.at(-1)!;
        // 2026-06-20 completed, 2026-06-21 skipped, 2026-10-01 excluded by logicalToday (2026-06-21) -> 1/1 = 100%
        expect(lastRangeProps.stats.completionRate).toBe('100%');
        // Duplicate water on 2026-06-20 deduplicated to 2400
        expect(lastRangeProps.dietStats.totalWater).toBe(2400);
        // DC-05：保留区间内已开始的搁置项目，剔除 startDate > effectiveEndStr(2026-06-21) 且无推进记录的未来项目
        const exportedProjectIds = lastRangeProps.progressTasks.map((t: { id: string }) => t.id);
        expect(exportedProjectIds).toContain('proj-paused');
        expect(exportedProjectIds).not.toContain('proj-not-started');
        expect(lastRangeProps.logicalToday).toBe('2026-06-21');
      } finally {
        getDbSpy.mockRestore();
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it('T12-09: wires dateRange, startOfWeek, and dayStartHour into StatExportModal so mid-week restrictions disable confirm and Monday surfaces last-week notice', async () => {
    const RealDate = Date;
    vi.useFakeTimers({ toFake: ['Date'] });

    try {
      // Mid-week Wednesday 2026-04-15 -> week export modal shows restriction warning & disables confirm
      vi.setSystemTime(new RealDate(2026, 3, 15, 10, 0, 0));
      const view1 = render(
        <App>
          <Statistics />
        </App>,
      );

      await waitFor(() => {
        expect(screen.getByTestId('statistics-figma-scene')).toBeInTheDocument();
      });

      fireEvent.click(screen.getByTestId('statistics-export-button'));
      const warning = await screen.findByTestId('stat-export-warning');
      expect(warning).toHaveTextContent('当前周仅可在本周最后一天导出');
      expect(screen.getByTestId('stat-export-confirm')).toBeDisabled();
      view1.unmount();

      // Monday 2026-04-13 -> week export modal surfaces previous week range & notice
      vi.setSystemTime(new RealDate(2026, 3, 13, 10, 0, 0));
      render(
        <App>
          <Statistics />
        </App>,
      );

      await waitFor(() => {
        expect(screen.getByTestId('statistics-figma-scene')).toBeInTheDocument();
      });

      fireEvent.click(screen.getByTestId('statistics-export-button'));
      expect(await screen.findByTestId('stat-export-range')).toHaveTextContent('2026.04.06 - 2026.04.12');
      expect(screen.getByTestId('stat-export-notice')).toHaveTextContent('当前为本周第一天，将导出上周完整周期数据');
      expect(screen.getByTestId('stat-export-confirm')).not.toBeDisabled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('B-35: forwards matching active reflectionLetters summary as aiReflection on weekly export', async () => {
    const RealDate = Date;
    vi.useFakeTimers({ toFake: ['Date'] });

    try {
      vi.setSystemTime(new RealDate(2026, 3, 13, 10, 0, 0));
      const getDbSpy = vi.spyOn(dbService, 'getDB').mockResolvedValue({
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
        reflectionLetters: [
          {
            id: 'letter-active',
            weekStart: '2026-04-06',
            weekEnd: '2026-04-12',
            generatedAt: '2026-04-12T20:00:00.000Z',
            observations: [
              {
                dimension: 'focus',
                dataStatus: 'sufficient',
                text: '本周专注时段集中在上午。',
                evidence: ['共 8 小时'],
              },
            ],
            suggestedAction: {
              title: '保持上午深度专注块',
              status: 'confirmed',
              confirmedTaskId: 'task-1',
            },
            encouragement: '下周继续保持节奏。',
            privacyLevel: 'S1-local',
            derivedFrom: ['focusLogs'],
            createdAt: '2026-04-12T20:00:00.000Z',
            updatedAt: '2026-04-12T20:00:00.000Z',
            deletedAt: null,
          },
          {
            id: 'letter-deleted',
            weekStart: '2026-04-06',
            weekEnd: '2026-04-12',
            generatedAt: '2026-04-13T08:00:00.000Z',
            observations: [
              {
                dimension: 'sleep',
                dataStatus: 'limited',
                text: '已删除信件不应导出。',
                evidence: [],
              },
            ],
            privacyLevel: 'S1-local',
            derivedFrom: ['sleepRecords'],
            createdAt: '2026-04-13T08:00:00.000Z',
            updatedAt: '2026-04-13T08:00:00.000Z',
            deletedAt: '2026-04-13T09:00:00.000Z',
          },
        ],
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
      } as any);

      try {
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
          expect(capturedWeeklyProps.length).toBeGreaterThan(0);
        });

        expect(capturedWeeklyProps.at(-1)?.logicalToday).toBe('2026-04-13');
        expect(capturedWeeklyProps.at(-1)!.aiReflection).toEqual({
          observations: [
            {
              dimension: '专注',
              status: '数据充足',
              text: '本周专注时段集中在上午。',
              evidence: '共 8 小时',
            },
          ],
          action: '保持上午深度专注块',
          actionAccepted: true,
          encouragement: '下周继续保持节奏。',
          windowStart: '2026-04-06',
          windowEnd: '2026-04-12',
          isExactMatch: true,
        });
      } finally {
        getDbSpy.mockRestore();
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it('includes manual minute progressRecords alongside focusLogs in time-project sparklines without double-counting focus source', async () => {
    const RealDate = Date;
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new RealDate(2026, 3, 12, 12, 0, 0));

    try {
      const dbReadMock = (window as any).electronAPI.dbRead;
      const baseDb = await dbReadMock();
      baseDb.tasks = [
        {
          id: 'proj-time-mix',
          title: '算法专项',
          status: 'todo',
          isDailyPlan: false,
          dateMode: 'progress',
          startDate: '2026-04-01',
          progressConfig: { type: 'time', total: 10, currentCount: 2, unit: '小时' },
          projectMeta: { kind: 'continuous', status: 'in_progress' },
          timeSpent: 90,
          createdAt: '2026-04-01T08:00:00.000Z',
          updatedAt: '2026-04-07T08:00:00.000Z',
        },
      ];
      baseDb.focusLogs = [
        {
          id: 'fl-1',
          taskId: 'proj-time-mix',
          date: '2026-04-06',
          startTime: '09:00',
          endTime: '09:45',
          duration: 45,
          tag: '学习',
          createdAt: '2026-04-06T09:45:00.000Z',
          updatedAt: '2026-04-06T09:45:00.000Z',
        },
      ];
      baseDb.progressRecords = [
        {
          id: 'pr-focus-dup',
          taskId: 'proj-time-mix',
          date: '2026-04-06',
          unitType: 'minute',
          delta: 45,
          source: 'focus',
          createdAt: '2026-04-06T09:45:00.000Z',
          updatedAt: '2026-04-06T09:45:00.000Z',
        },
        {
          id: 'pr-manual-add',
          taskId: 'proj-time-mix',
          date: '2026-04-06',
          unitType: 'minute',
          delta: 15,
          source: 'manual',
          createdAt: '2026-04-06T10:00:00.000Z',
          updatedAt: '2026-04-06T10:00:00.000Z',
        },
        {
          id: 'pr-manual-only',
          taskId: 'proj-time-mix',
          date: '2026-04-07',
          unitType: 'minute',
          delta: 30,
          source: 'manual',
          createdAt: '2026-04-07T10:00:00.000Z',
          updatedAt: '2026-04-07T10:00:00.000Z',
        },
        {
          id: 'pr-deleted',
          taskId: 'proj-time-mix',
          date: '2026-04-08',
          unitType: 'minute',
          delta: 25,
          source: 'manual',
          createdAt: '2026-04-08T10:00:00.000Z',
          updatedAt: '2026-04-08T10:00:00.000Z',
          deletedAt: '2026-04-08T11:00:00.000Z',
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
        expect(capturedWeeklyProps.length).toBeGreaterThan(0);
      });

      const project = capturedWeeklyProps.at(-1)!.progressTasks.find(
        (task: { id: string }) => task.id === 'proj-time-mix',
      );
      expect(project?.trend).toEqual([60, 30, 0, 0, 0, 0, 0]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('reloads data on weeklyReviews and dietFavorites DB_UPDATED_EVENT and aborts cleanly when unmounted mid-export', async () => {
    const RealDate = Date;
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new RealDate(2026, 3, 12, 12, 0, 0));

    try {
      const dbReadMock = (window as any).electronAPI.dbRead;
      const baseDb = await dbReadMock();
      const getDbSpy = vi.spyOn(dbService, 'getDB').mockResolvedValue(baseDb);

      let resolveCapture!: (value: string) => void;
      captureElementToPngDataUrlMock.mockImplementationOnce(
        () => new Promise<string>((resolve) => {
          resolveCapture = resolve;
        }),
      );

      try {
        const view = render(
          <App>
            <Statistics />
          </App>,
        );

        await waitFor(() => {
          expect(screen.getByTestId('statistics-figma-scene')).toBeInTheDocument();
        });
        const initialCalls = getDbSpy.mock.calls.length;

        window.dispatchEvent(new CustomEvent(dbService.DB_UPDATED_EVENT, { detail: { key: 'weeklyReviews' } }));
        await waitFor(() => {
          expect(getDbSpy.mock.calls.length).toBeGreaterThan(initialCalls);
        });
        const afterReviewCalls = getDbSpy.mock.calls.length;

        window.dispatchEvent(new CustomEvent(dbService.DB_UPDATED_EVENT, { detail: { key: 'dietFavorites' } }));
        await waitFor(() => {
          expect(getDbSpy.mock.calls.length).toBeGreaterThan(afterReviewCalls);
        });

        fireEvent.click(screen.getByTestId('statistics-export-button'));
        fireEvent.click(await screen.findByTestId('stat-export-confirm'));

        await waitFor(() => {
          expect(captureElementToPngDataUrlMock).toHaveBeenCalledTimes(1);
        });

        view.unmount();
        resolveCapture('data:image/png;base64,late');
        await Promise.resolve();
        await Promise.resolve();

        expect(runExportWithDefaultPathMock).not.toHaveBeenCalled();
      } finally {
        getDbSpy.mockRestore();
      }
    } finally {
      vi.useRealTimers();
    }
  });
});
