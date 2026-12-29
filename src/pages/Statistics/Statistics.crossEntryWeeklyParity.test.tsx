import { App as AntdApp } from 'antd';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import dayjs from 'dayjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { invalidateRawDbSnapshot } from '../../services/dbSnapshot';
import type { DBData } from '../../types';
import WeeklyReviewModal from '../Calendar/components/WeeklyReviewModal';
import CalendarPage from '../Calendar/index';
import Statistics from './index';

const {
  capturedWeeklyExportCalls,
  runExportWithDefaultPathMock,
  captureElementToPngDataUrlMock,
} = vi.hoisted(() => ({
  capturedWeeklyExportCalls: [] as Record<string, unknown>[],
  runExportWithDefaultPathMock: vi.fn(async () => undefined),
  captureElementToPngDataUrlMock: vi.fn(async () => 'data:image/png;base64,mock'),
}));

vi.mock('../../components/WeeklySummaryExport', () => ({
  default: (props: Record<string, unknown>) => {
    capturedWeeklyExportCalls.push(props);
    return <div data-testid="weekly-summary-export" />;
  },
}));

vi.mock('../../components/DailySummaryExport', () => ({
  default: () => <div data-testid="daily-summary-export" />,
}));

vi.mock('../../components/MonthlySummaryExport', () => ({
  default: () => <div data-testid="monthly-summary-export" />,
}));

vi.mock('../../components/RangeSummaryExport', () => ({
  default: () => <div data-testid="range-summary-export" />,
}));

vi.mock('../../components/MarkdownEditor', () => ({
  default: ({ value }: { value?: string }) => <textarea readOnly value={value} />,
}));

vi.mock('../Calendar/components/WeekView', () => ({
  default: () => <div data-testid="calendar-week-view" />,
}));

vi.mock('../../utils/defaultExportPathFlow', () => ({
  runExportWithDefaultPath: runExportWithDefaultPathMock,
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
  ExportTooLargeError: class ExportTooLargeErrorMock extends Error {},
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

const buildParityDb = (): DBData => ({
  tasks: [
    {
      id: 'task-done',
      title: '完成周报整理',
      status: 'completed',
      isDailyPlan: false,
      dateMode: 'single',
      startDate: '2026-04-08',
      planDate: '2026-04-08',
      timeSpent: 0,
      createdAt: '2026-04-06T08:00:00Z',
      updatedAt: '2026-04-08T10:00:00Z',
    },
    {
      id: 'task-todo',
      title: '准备下周演讲',
      status: 'todo',
      isDailyPlan: false,
      dateMode: 'single',
      startDate: '2026-04-10',
      planDate: '2026-04-10',
      timeSpent: 0,
      createdAt: '2026-04-06T08:00:00Z',
      updatedAt: '2026-04-10T10:00:00Z',
    },
    {
      id: 'proj-time',
      title: '算法专项计时项目',
      status: 'todo',
      isDailyPlan: false,
      dateMode: 'progress',
      startDate: '2026-04-01',
      endDate: '2026-04-30',
      timeSpent: 150,
      progressConfig: { type: 'time', total: 600, unit: '分钟' },
      projectMeta: { kind: 'stage', status: 'in_progress' },
      createdAt: '2026-04-01T08:00:00Z',
      updatedAt: '2026-04-10T10:00:00Z',
    },
    {
      id: 'next-week-task',
      title: '下周一评审会',
      status: 'todo',
      isDailyPlan: false,
      dateMode: 'single',
      startDate: '2026-04-13',
      planDate: '2026-04-13',
      timeSpent: 0,
      createdAt: '2026-04-10T08:00:00Z',
      updatedAt: '2026-04-10T08:00:00Z',
    },
  ],
  taskOccurrences: [],
  habits: [
    {
      id: 'habit-mwf',
      title: '周一三五拉伸',
      type: 'boolean',
      goal: 1,
      unit: '次',
      frequency: { type: 'weekly', days: [1, 3, 5] },
      archived: false,
      createdAt: '2026-04-01T00:00:00Z',
    },
  ],
  habitRecords: [
    { id: 'hr-1', habitId: 'habit-mwf', date: '2026-04-06', value: 1, completed: true, createdAt: '', updatedAt: '' },
    { id: 'hr-2', habitId: 'habit-mwf', date: '2026-04-10', value: 1, completed: true, createdAt: '', updatedAt: '' },
  ],
  focusLogs: [
    {
      id: 'fl-1',
      taskId: 'proj-time',
      date: '2026-04-07',
      startTime: '09:00',
      endTime: '10:30',
      duration: 90,
      tag: '  算法  ',
      createdAt: '',
      updatedAt: '',
    },
    {
      id: 'fl-2',
      date: '2026-04-09',
      startTime: '14:00',
      endTime: '15:00',
      duration: 60,
      tag: 'toString',
      createdAt: '',
      updatedAt: '',
    },
  ],
  progressRecords: [
    // DC-04: manual minute progress on timed project must be added into daily trend
    {
      id: 'pr-manual-min',
      taskId: 'proj-time',
      date: '2026-04-08',
      delta: 45,
      unitType: 'minute',
      source: 'manual',
      createdAt: '2026-04-08T18:00:00Z',
      updatedAt: '2026-04-08T18:00:00Z',
    },
  ],
  countdowns: [],
  journals: {},
  dailyStats: [],
  courses: [],
  courseExceptions: [],
  semesters: [],
  weeklyReviews: [
    {
      id: 'wr-1',
      startDate: '2026-04-06',
      endDate: '2026-04-12',
      content: '双入口对拍周复盘',
      nextWeekPlan: '补充说明：\n保持节奏',
      createdAt: '2026-04-12T10:00:00Z',
      updatedAt: '2026-04-12T10:00:00Z',
    },
  ],
  reflectionLetters: [
    {
      id: 'rl-1',
      weekStart: '2026-04-06',
      weekEnd: '2026-04-12',
      generatedAt: '2026-04-12T11:00:00Z',
      observations: [
        {
          dimension: 'focus',
          dataStatus: 'sufficient',
          text: '本周算法推进扎实。',
          evidence: ['周二周三连续投入'],
        },
      ],
      suggestedAction: { title: '继续保持早间算法块', status: 'confirmed' },
      encouragement: '状态很稳。',
      privacyLevel: 'S1-local',
      derivedFrom: ['focusLogs'],
      createdAt: '2026-04-12T11:00:00Z',
      updatedAt: '2026-04-12T11:00:00Z',
      deletedAt: null,
    },
  ],
  // 5 nights with canonical & alias tags ('exercise' positive; '酒精' + 'alcohol' -> '饮酒' negative) + prototype key 'toString'
  sleepRecords: [
    { id: 's1', date: '2026-04-06', bedTime: '23:00', wakeTime: '07:00', duration: 480, quality: 5, tags: ['exercise', 'toString'], createdAt: '', updatedAt: '' },
    { id: 's2', date: '2026-04-07', bedTime: '23:00', wakeTime: '07:00', duration: 480, quality: 5, tags: ['exercise'], createdAt: '', updatedAt: '' },
    { id: 's3', date: '2026-04-08', bedTime: '01:00', wakeTime: '07:00', duration: 360, quality: 2, tags: ['酒精'], createdAt: '', updatedAt: '' },
    { id: 's4', date: '2026-04-09', bedTime: '01:30', wakeTime: '07:00', duration: 330, quality: 2, tags: ['alcohol'], createdAt: '', updatedAt: '' },
    { id: 's5', date: '2026-04-10', bedTime: '23:30', wakeTime: '07:00', duration: 450, quality: 4, tags: [], createdAt: '', updatedAt: '' },
  ],
  // DC-08: empty meals + zero water -> BOTH entries must emit dietStats: undefined
  dietRecords: [],
  dietFavorites: [],
  waterRecords: [],
  settings: {
    general: { username: 'ParityUser', theme: 'emerald', exportPath: 'C:\\Exports' },
    schedule: { startOfWeek: 1, dayStartHour: 0, startHour: 8, endHour: 22, timeFormat: '24h', dateFormat: 'YYYY-MM-DD', dateSeparator: '-' },
    focus: {},
    notifications: {},
    interface: {},
    diet: { dailyWaterGoal: 2000 },
  } as unknown as DBData['settings'],
});

describe('Blind Spot 2 — Cross-entry WeeklySummaryExport parity (WeeklyReviewModal vs Statistics)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    // Sunday 2026-04-12 so 2026-04-06..2026-04-12 is exportable from both entries
    vi.setSystemTime(new Date('2026-04-12T12:00:00'));

    invalidateRawDbSnapshot();
    capturedWeeklyExportCalls.length = 0;
    runExportWithDefaultPathMock.mockClear();
    captureElementToPngDataUrlMock.mockClear();

    const sharedDb = buildParityDb();
    (window as unknown as { electronAPI: unknown }).electronAPI = {
      dbRead: vi.fn(async () => sharedDb),
      dbUpdate: vi.fn(async () => sharedDb),
      saveImage: vi.fn(async () => ({ canceled: false, success: true, filePath: 'C:\\Exports\\w.png' })),
      selectDirectory: vi.fn(async () => ({ canceled: true, filePaths: [], baseDir: null })),
      selectMedia: vi.fn(async () => ({ canceled: true, filePaths: [], baseDir: null })),
    };
  });

  afterEach(() => {
    cleanup();
    invalidateRawDbSnapshot();
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  it('produces identical WeeklySummaryExport props (project trend, sleepStats.influence, empty dietStats undefined, habits dailyStates, logicalToday, review & nextWeekPlan) from both WeeklyReviewModal and Statistics(week)', async () => {
    // 1. Export via Statistics (week)
    const statView = render(
      <AntdApp>
        <Statistics />
      </AntdApp>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('statistics-figma-scene')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByTestId('statistics-export-button'));
    fireEvent.click(await screen.findByTestId('stat-export-confirm'));

    await waitFor(() => {
      expect(capturedWeeklyExportCalls.length).toBeGreaterThanOrEqual(1);
    });
    const statisticsExportProps = capturedWeeklyExportCalls.at(-1)!;
    statView.unmount();

    // 2. Export via WeeklyReviewModal for the exact same week & DBData
    capturedWeeklyExportCalls.length = 0;
    const modalView = render(
      <AntdApp>
        <WeeklyReviewModal
          visible
          onCancel={() => undefined}
          startDate={dayjs('2026-04-06')}
          endDate={dayjs('2026-04-12')}
        />
      </AntdApp>,
    );

    fireEvent.click(await screen.findByTestId('weekly-review-export-button'));

    await waitFor(() => {
      expect(capturedWeeklyExportCalls.length).toBeGreaterThanOrEqual(1);
    });
    const modalExportProps = capturedWeeklyExportCalls.at(-1)!;
    modalView.unmount();

    // Full parity check across every domain!
    expect(modalExportProps).toEqual(statisticsExportProps);

    // Explicit domain assertions for DC-01, DC-04, DC-08, DC-10, DC-11, DC-13, DC-15
    const timedProject = (modalExportProps.progressTasks as Array<{ id: string; trend?: number[] }>)
      .find((item) => item.id === 'proj-time');
    // Mon 04-06: 0, Tue 04-07: 90 (focus), Wed 04-08: 45 (manual progressRecord), Thu..Sun: 0
    expect(timedProject?.trend).toEqual([0, 90, 45, 0, 0, 0, 0]);

    const sleepStats = modalExportProps.sleepStats as {
      avgDuration: number;
      avgQuality: number | null;
      totalRecords: number;
      influence?: {
        positive: Array<{ name: string; impact: number }>;
        negative: Array<{ name: string; impact: number }>;
      };
    };
    expect(sleepStats.totalRecords).toBe(5);
    expect(sleepStats.influence?.positive.map((item) => item.name)).toContain('运动');
    expect(sleepStats.influence?.negative.map((item) => item.name)).toContain('饮酒');

    expect(modalExportProps.dietStats).toBeUndefined();
    expect(modalExportProps.logicalToday).toBe('2026-04-12');
    expect(modalExportProps.reviewContent).toBe('双入口对拍周复盘');
    expect(modalExportProps.nextWeekPlan).toBe('- [04-01] 算法专项计时项目\n- [04-13] 下周一评审会\n\n补充说明：\n保持节奏');
    expect((modalExportProps.habits as Array<{ dailyStates?: string[] }>)[0]?.dailyStates).toEqual([
      'done',
      'not_due',
      'missed',
      'not_due',
      'done',
      'not_due',
      'not_due',
    ]);
  });

  it('DC-03: blocks future week export consistently in WeeklyReviewModal and clamps CalendarPage future-week review entry to current reviewable week', async () => {
    // 1. WeeklyReviewModal directly opened on future week 2026-04-13..2026-04-19 disables export
    const futureModal = render(
      <AntdApp>
        <WeeklyReviewModal
          visible
          onCancel={() => undefined}
          startDate={dayjs('2026-04-13')}
          endDate={dayjs('2026-04-19')}
        />
      </AntdApp>,
    );
    const futureExportBtn = await screen.findByTestId('weekly-review-export-button');
    await waitFor(() => {
      expect(futureExportBtn).toBeDisabled();
    });
    futureModal.unmount();

    // 2. CalendarPage viewing future week 2026-04-20 -> opening weekly summary clamps to real current week 2026-04-06..2026-04-12
    render(
      <AntdApp>
        <CalendarPage restoreState={{ viewedDate: '2026-04-20' }} />
      </AntdApp>,
    );

    fireEvent.click(await screen.findByRole('button', { name: '本周概览' }));
    fireEvent.click(await screen.findByRole('button', { name: '打开本周总结' }));
    expect(await screen.findByTestId('weekly-reflection-launcher-modal', {}, { timeout: 10000 })).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('weekly-reflection-open-handwritten'));

    expect(await screen.findByText('2026-04-06 - 2026-04-12')).toBeInTheDocument();
    expect(screen.queryByText('2026-04-20 - 2026-04-26')).not.toBeInTheDocument();
  });
});
