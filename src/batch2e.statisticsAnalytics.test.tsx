import React from 'react';
import { App as AntdApp } from 'antd';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import dayjs from 'dayjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DBData, FocusLog, Habit, HabitRecord, ProgressRecord, SleepRecord, Task } from './types';
import { DEFAULT_SETTINGS, mergeSettings } from './shared/settings';
import { isHabitDueOnDate } from './utils/habitSchedule';
import {
  buildHabitRangeStats,
  buildStatisticsViewModel,
} from './pages/Statistics/statisticsMetrics';
import { buildCountProgressTrend } from './pages/Statistics/exportLogic';
import { ExportCancelledError } from './utils/exportCapture';

const ANCHOR_DATE = '2026-12-26';
const ANCHOR_MONTH_START = '2026-12-01';
const ANCHOR_MONTH_END = '2026-12-31';

const mockGetDB = vi.fn<() => Promise<DBData>>();
const mockEnsureLocalMediaAuthorized = vi.fn();
const mockAuthorizeLocalMarkdownMedia = vi.fn();
const mockCaptureElementToPngDataUrl = vi.fn();
const mockRunExportWithDefaultPath = vi.fn();
const mockWaitForExportContainerReady = vi.fn();
const mockLoadingClose = vi.fn();
const mockMessageError = vi.fn();
const mockMessageWarning = vi.fn();
const capturedMonthlyExportProps = vi.fn();

vi.mock('./services/db', () => ({
  DB_UPDATED_EVENT: 'lifemanager:db-updated',
  getDB: () => mockGetDB(),
  updateDB: vi.fn(),
}));

vi.mock('./hooks/useLogicalToday', () => ({
  useLogicalToday: () => ANCHOR_DATE,
}));

vi.mock('./context/ThemeContext', () => ({
  useTheme: () => ({
    currentTheme: 'emerald',
    resolvedColorMode: 'light',
  }),
}));

vi.mock('./services/mediaAuthorization', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./services/mediaAuthorization')>();
  return {
    ...actual,
    ensureLocalMediaAuthorized: (...args: unknown[]) => mockEnsureLocalMediaAuthorized(...args),
    authorizeLocalMarkdownMedia: (...args: unknown[]) => mockAuthorizeLocalMarkdownMedia(...args),
  };
});

vi.mock('./utils/exportCapture', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./utils/exportCapture')>();
  return {
    ...actual,
    captureElementToPngDataUrl: (...args: unknown[]) => mockCaptureElementToPngDataUrl(...args),
    buildExportHtml2CanvasOptions: () => ({ scale: 2 }),
  };
});

vi.mock('./utils/defaultExportPathFlow', () => ({
  runExportWithDefaultPath: (...args: unknown[]) => mockRunExportWithDefaultPath(...args),
}));

vi.mock('./utils/exportRender', () => ({
  waitForExportContainerReady: (...args: unknown[]) => mockWaitForExportContainerReady(...args),
}));

vi.mock('./components/DailySummaryExport', () => ({
  default: (props: Record<string, unknown>) => (
    <div id="daily-summary-export" data-testid="daily-summary-export" data-date={String(props.date ?? '')} />
  ),
}));

vi.mock('./components/MonthlySummaryExport', () => ({
  default: (props: Record<string, unknown>) => {
    capturedMonthlyExportProps(props);
    return <div id="monthly-summary-export" data-testid="monthly-summary-export" />;
  },
}));

vi.mock('./components/WeeklySummaryExport', () => ({
  default: () => <div id="weekly-summary-export" data-testid="weekly-summary-export" />,
}));

vi.mock('./components/RangeSummaryExport', () => ({
  default: () => <div id="range-summary-export" data-testid="range-summary-export" />,
}));

vi.mock('antd', async (importOriginal) => {
  const actual = await importOriginal<typeof import('antd')>();
  const MockApp = Object.assign(
    (props: React.ComponentProps<typeof actual.App>) => React.createElement(actual.App, props),
    actual.App,
    {
      useApp: () => ({
        message: {
          error: mockMessageError,
          warning: mockMessageWarning,
          success: vi.fn(),
          info: vi.fn(),
          loading: vi.fn(() => mockLoadingClose),
        },
        modal: {
          confirm: vi.fn(),
        },
      }),
    },
  );
  return {
    ...actual,
    App: MockApp,
  };
});

import StatisticsScene from './pages/Statistics/StatisticsScene';
import Statistics from './pages/Statistics';

const buildEmptyDb = (overrides: Partial<DBData> = {}): DBData => ({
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
  sleepRecords: [],
  dietRecords: [],
  dietFavorites: [],
  waterRecords: [],
  settings: mergeSettings(DEFAULT_SETTINGS),
  ...overrides,
});

const makeHabit = (overrides: Partial<Habit> = {}): Habit => ({
  id: 'habit-1',
  title: '晨读',
  type: 'boolean',
  goal: 1,
  unit: '次',
  frequency: { type: 'daily' },
  archived: false,
  createdAt: ANCHOR_DATE,
  ...overrides,
});

describe('Wave 2 Batch 2E — Statistics Analytics Acceptance/Regression', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-26T12:00:00'));
    vi.clearAllMocks();
    mockEnsureLocalMediaAuthorized.mockResolvedValue([]);
    mockAuthorizeLocalMarkdownMedia.mockResolvedValue([]);
    mockCaptureElementToPngDataUrl.mockResolvedValue('data:image/png;base64,iVBORw0KGgo=');
    mockRunExportWithDefaultPath.mockResolvedValue(undefined);
    mockWaitForExportContainerReady.mockImplementation(async (ref: React.RefObject<HTMLElement | null>) => {
      return ref.current?.firstElementChild as HTMLElement;
    });
    mockGetDB.mockResolvedValue(buildEmptyDb());
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      writable: true,
      value: {
        saveImage: vi.fn().mockResolvedValue({ success: true }),
        selectDirectory: vi.fn().mockResolvedValue({ canceled: false, filePaths: ['C:\\exports'] }),
      },
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('AUD-141: Habit schedule respectCreatedAt opt-in without breaking manual backfilling', () => {
    it('excludes pre-creation dates when respectCreatedAt is true unless backfilled hasRecord is true, while default preserves backfilling', () => {
      const dailyHabit = makeHabit({ id: 'h-daily', frequency: { type: 'daily' }, createdAt: ANCHOR_DATE });
      const weeklyHabit = makeHabit({
        id: 'h-weekly',
        frequency: { type: 'weekly', days: [1, 3, 5, 6] },
        createdAt: ANCHOR_DATE,
      });
      const monthlyHabit = makeHabit({
        id: 'h-monthly',
        frequency: { type: 'monthly', days: [10, 26] },
        createdAt: ANCHOR_DATE,
      });
      const legacyHabit = makeHabit({ id: 'h-legacy', frequency: { type: 'daily' }, createdAt: '' });

      for (const [habit, backfilledDate] of [
        [dailyHabit, '2026-12-20'],
        [weeklyHabit, '2026-12-21'],
        [monthlyHabit, '2026-12-10'],
      ] as const) {
        expect(isHabitDueOnDate(habit, backfilledDate, 0, { respectCreatedAt: true })).toBe(false);
        expect(isHabitDueOnDate(habit, '2026-12-25', 0, { respectCreatedAt: true })).toBe(false);
        expect(isHabitDueOnDate(habit, ANCHOR_DATE, 0, { respectCreatedAt: true })).toBe(true);
        // Backfilled record on a scheduled pre-creation date counts when hasRecord: true
        expect(
          isHabitDueOnDate(habit, backfilledDate, 0, { respectCreatedAt: true, hasRecord: true }),
        ).toBe(true);
      }

      // Default opt-out preserves HabitTracker 7-day matrix manual backfilling
      expect(isHabitDueOnDate(dailyHabit, '2026-12-20', 0)).toBe(true);

      // Legacy fixture with empty createdAt remains due
      expect(isHabitDueOnDate(legacyHabit, '2026-12-01', 0, { respectCreatedAt: true })).toBe(true);
    });

    it('produces zero missed days before creation date in month StatisticsViewModel', () => {
      const newHabit = makeHabit({ id: 'h-new', createdAt: ANCHOR_DATE });
      const record: HabitRecord = {
        id: 'hr-today',
        habitId: 'h-new',
        date: ANCHOR_DATE,
        value: 1,
        completed: true,
      };
      const vm = buildStatisticsViewModel({
        data: buildEmptyDb({ habits: [newHabit], habitRecords: [record] }),
        dateRange: [dayjs(ANCHOR_MONTH_START), dayjs(ANCHOR_MONTH_END)],
        rangeLabel: '2026年12月',
        rangeType: 'month',
        today: dayjs(ANCHOR_DATE),
      });

      expect(vm.habitStats.dueCount).toBe(1);
      expect(vm.habitStats.checkinCount).toBe(1);
    });
  });

  describe('AUD-133: 365-day single-pass statistics aggregation & dead sleepFactors removal', () => {
    it('computes accurate 365-day StatisticsViewModel with empty sleepFactors and bounded runtime', () => {
      const anchor = dayjs(ANCHOR_DATE);
      const start = anchor.subtract(364, 'day');
      const habits = [makeHabit({ id: 'h-year', createdAt: start.format('YYYY-MM-DD') })];
      const habitRecords: HabitRecord[] = [];
      const focusLogs: FocusLog[] = [];
      const sleepRecords: SleepRecord[] = [];
      const waterRecords = [];
      const progressRecords: ProgressRecord[] = [];

      const projectTask: Task = {
        id: 'proj-365',
        title: '全年阅读',
        status: 'todo',
        dateMode: 'progress',
        progressConfig: { type: 'count', total: 365, unit: '次', currentCount: 365 },
        isDailyPlan: false,
        timeSpent: 0,
        createdAt: start.format('YYYY-MM-DD'),
        updatedAt: ANCHOR_DATE,
      };

      for (let i = 0; i < 365; i += 1) {
        const d = start.add(i, 'day').format('YYYY-MM-DD');
        habitRecords.push({ id: `hr-${i}`, habitId: 'h-year', date: d, value: 1, completed: true });
        focusLogs.push({
          id: `fl-${i}`,
          date: d,
          startTime: '09:00',
          endTime: '09:30',
          duration: 30,
          tag: '阅读',
        });
        sleepRecords.push({
          id: `sl-${i}`,
          date: d,
          bedTime: '23:00',
          wakeTime: '07:00',
          duration: 480,
          quality: 4,
          tags: ['reading'],
          createdAt: d,
          updatedAt: d,
        });
        waterRecords.push({
          id: `wt-${i}`,
          date: d,
          amount: 2000,
          goal: 2000,
          goalUpdatedAt: d,
          intakes: [],
          createdAt: d,
          updatedAt: d,
        });
        progressRecords.push({
          id: `pr-${i}`,
          taskId: 'proj-365',
          date: d,
          unitType: 'count',
          delta: 1,
          createdAt: d,
        });
      }

      const t0 = performance.now();
      const vm = buildStatisticsViewModel({
        data: buildEmptyDb({
          tasks: [projectTask],
          habits,
          habitRecords,
          focusLogs,
          sleepRecords,
          waterRecords,
          progressRecords,
        }),
        dateRange: [start, anchor],
        rangeLabel: '2026年',
        rangeType: 'year',
        today: anchor,
      });
      const elapsed = performance.now() - t0;

      expect(vm.focusTotalMinutes).toBe(365 * 30);
      expect(vm.habitStats.checkinCount).toBe(365);
      expect(vm.sleepFactors).toEqual([]);
      expect(elapsed).toBeLessThan(2000);
    });
  });

  describe('AUD-142: Habit range streak copy & currentStreak surfacing', () => {
    it('displays 区间最长连续 + 当前连胜 N 天 and 区间连续记录 for 30-day streak on today/week views', () => {
      const anchor = dayjs(ANCHOR_DATE);
      const createdAt = anchor.subtract(40, 'day').format('YYYY-MM-DD');
      const habit = makeHabit({ id: 'h-30', title: '冥想', createdAt });
      const habitRecords: HabitRecord[] = [];
      for (let i = 0; i < 30; i += 1) {
        const d = anchor.subtract(i, 'day').format('YYYY-MM-DD');
        habitRecords.push({ id: `hr30-${i}`, habitId: 'h-30', date: d, value: 1, completed: true });
      }

      const stats = buildHabitRangeStats([habit], habitRecords, [ANCHOR_DATE], 0);
      expect(stats.longestStreak).toBe(1);
      expect((stats as { currentStreak?: number }).currentStreak).toBe(30);

      render(
        <AntdApp>
          <StatisticsScene
            data={buildEmptyDb({ habits: [habit], habitRecords })}
            rangeType="today"
            dateRange={[anchor, anchor]}
            onRangeTypeChange={vi.fn()}
            onDateRangeChange={vi.fn()}
            onExport={vi.fn()}
            startOfWeek={1}
            logicalToday={ANCHOR_DATE}
            initialCategoryKey="habits"
          />
        </AntdApp>,
      );

      expect(screen.getByText('区间最长连续')).toBeInTheDocument();
      expect(screen.getByText('当前连胜 30 天')).toBeInTheDocument();
      expect(screen.getByText('区间连续记录')).toBeInTheDocument();
    });
  });

  describe('AUD-143: Heatmap window-independent streak & unit-accurate progress readout', () => {
    it('keeps heatRecentStreakDays at 90 across 60/half/year windows and formats minute progress accurately', () => {
      const anchor = dayjs(ANCHOR_DATE);
      const projectTask: Task = {
        id: 'proj-min',
        title: '数学刷题',
        status: 'todo',
        dateMode: 'progress',
        progressConfig: { type: 'time', total: 1000, unit: '分钟', currentCount: 120 },
        isDailyPlan: false,
        timeSpent: 0,
        createdAt: '2026-01-01',
        updatedAt: ANCHOR_DATE,
      };
      const progressRecords: ProgressRecord[] = [];
      for (let i = 0; i < 90; i += 1) {
        const d = anchor.subtract(i, 'day').format('YYYY-MM-DD');
        progressRecords.push({
          id: `p90-${i}`,
          taskId: 'proj-min',
          date: d,
          unitType: 'minute',
          delta: 120,
          createdAt: d,
        });
      }
      const db = buildEmptyDb({ tasks: [projectTask], progressRecords });

      for (const win of ['60', 'half', 'year'] as const) {
        const vm = buildStatisticsViewModel({
          data: db,
          dateRange: [anchor.subtract(6, 'day'), anchor],
          rangeLabel: '本周',
          rangeType: 'week',
          heatWindow: win,
          today: anchor,
        });
        expect(vm.heatRecentStreakDays).toBe(90);
      }

      render(
        <AntdApp>
          <StatisticsScene
            data={db}
            rangeType="week"
            dateRange={[anchor.subtract(6, 'day'), anchor]}
            onRangeTypeChange={vi.fn()}
            onDateRangeChange={vi.fn()}
            onExport={vi.fn()}
            startOfWeek={1}
            logicalToday={ANCHOR_DATE}
            initialCategoryKey="all"
          />
        </AntdApp>,
      );

      expect(screen.getByText('连续保持 90 天')).toBeInTheDocument();
      const readout = screen.getByTestId('stat-heat-readout');
      expect(readout).toHaveTextContent('+120 分钟');
      expect(readout).not.toHaveTextContent('+4 次');

      fireEvent.click(screen.getByRole('tab', { name: '近半年' }));
      expect(screen.getByTestId('stat-heat-readout')).toHaveTextContent('+120 分钟');
    });
  });

  describe('AUD-144: HiddenExportArea future cutoff, unitType isolation & day-progress projects', () => {
    it('filters buildCountProgressTrend by unitType and caps dates after effectiveEndStr', () => {
      const records: ProgressRecord[] = [
        { id: 'r1', taskId: 't1', date: '2026-12-25', unitType: 'count', delta: 3, createdAt: '2026-12-25' },
        { id: 'r2', taskId: 't1', date: '2026-12-25', unitType: 'minute', delta: 60, createdAt: '2026-12-25' },
        { id: 'r3', taskId: 't1', date: '2026-12-28', unitType: 'count', delta: 9, createdAt: '2026-12-28' },
      ];
      const trend = (
        buildCountProgressTrend as unknown as (args: {
          taskId: string;
          rangeStart: dayjs.Dayjs;
          rangeEnd: dayjs.Dayjs;
          records: ProgressRecord[];
          unitType?: ProgressRecord['unitType'];
          effectiveEndStr?: string;
        }) => number[]
      )({
        taskId: 't1',
        rangeStart: dayjs('2026-12-25'),
        rangeEnd: dayjs('2026-12-29'),
        records,
        unitType: 'count',
        effectiveEndStr: ANCHOR_DATE,
      });

      expect(trend).toEqual([3, 0, 0, 0, 0]);
    });

    it('excludes future (>ANCHOR_DATE) records and uses progressRecords for day-unit time projects in HiddenExportArea', async () => {
      const dayProject: Task = {
        id: 'proj-day',
        title: '连续打卡项目',
        status: 'todo',
        dateMode: 'progress',
        progressConfig: { type: 'time', total: 30, unit: '天', currentCount: 2 },
        isDailyPlan: false,
        timeSpent: 0,
        createdAt: '2026-12-01',
        updatedAt: ANCHOR_DATE,
      };
      const habit = makeHabit({ id: 'h-exp', createdAt: '2026-12-01' });
      const db = buildEmptyDb({
        tasks: [dayProject],
        habits: [habit],
        habitRecords: [
          { id: 'hr-past', habitId: 'h-exp', date: ANCHOR_DATE, value: 1, completed: true },
          { id: 'hr-future', habitId: 'h-exp', date: '2026-12-30', value: 1, completed: true },
        ],
        focusLogs: [
          { id: 'f-past', taskId: 'proj-day', date: ANCHOR_DATE, startTime: '09:00', endTime: '09:30', duration: 30, tag: '学习' },
          { id: 'f-future', date: '2026-12-30', startTime: '10:00', endTime: '11:00', duration: 60, tag: '学习' },
        ],
        progressRecords: [
          { id: 'p-day-1', taskId: 'proj-day', date: ANCHOR_DATE, unitType: 'day', delta: 1, createdAt: ANCHOR_DATE },
          { id: 'p-day-fut', taskId: 'proj-day', date: '2026-12-30', unitType: 'day', delta: 5, createdAt: '2026-12-30' },
        ],
        sleepRecords: [
          { id: 's-fut', date: '2026-12-30', bedTime: '23:00', wakeTime: '07:00', duration: 480, quality: 5, tags: [], createdAt: '2026-12-30', updatedAt: '2026-12-30' },
        ],
        dietRecords: [
          { id: 'd-fut', date: '2026-12-30', time: '12:00', type: 'lunch', name: '未来餐', tags: [], cost: 99, createdAt: '2026-12-30', updatedAt: '2026-12-30' },
        ],
        waterRecords: [
          { id: 'w-fut', date: '2026-12-30', amount: 2500, goal: 2000, goalUpdatedAt: '2026-12-30', intakes: [], createdAt: '2026-12-30', updatedAt: '2026-12-30' },
        ],
      });
      mockGetDB.mockResolvedValue(db);

      render(
        <AntdApp>
          <Statistics />
        </AntdApp>,
      );

      await waitFor(() => {
        expect(screen.getByTestId('statistics-export-button')).toBeInTheDocument();
      });

      // Switch to month view (2026-12-01..2026-12-31, exported on Dec 26? Wait: month restriction allows last 3 days of month?
      // Dec has 31 days; 31 - 2 = 29, so Dec 26 would be restricted unless we set fake timer to Dec 29 OR select previous month.
      // Let's switch to range/year or use fake timer or test custom range! Wait: let's click month tab after setting system time to 2026-12-30?
      // Wait: if logicalToday is mocked to '2026-12-26', Statistics/index.tsx line 284 passes `now: dayjs()`.
      // Let's use custom range 2026-12-25..2026-12-30 via month tab? No, let's set fake timer to 2026-12-30 or test custom!
      // Wait: if system time is 2026-12-30, `resolveStatisticsExportTarget` for `month` allows Dec 29-31, while `logicalToday` is still ANCHOR_DATE='2026-12-26'!
      vi.setSystemTime(new Date('2026-12-30T10:00:00Z'));
      try {
        fireEvent.click(document.querySelector('[data-stat-range="month"]') as HTMLElement);
        fireEvent.click(screen.getByTestId('statistics-export-button'));

        await waitFor(() => {
          expect(screen.getByTestId('stat-export-confirm')).toBeInTheDocument();
        });
        fireEvent.click(screen.getByTestId('stat-export-confirm'));

        await waitFor(() => {
          expect(capturedMonthlyExportProps).toHaveBeenCalled();
        });

        const props = capturedMonthlyExportProps.mock.calls[0][0] as {
          stats: { totalFocus: number };
          sleepStats?: unknown;
          dietStats?: { totalWater: number; totalCost: number };
          habits: Array<{ completedDays: number; dueDays?: number; dailyChecks?: boolean[] }>;
          progressTasks: Array<{ id: string; trend: number[] }>;
        };

        expect(props.stats.totalFocus).toBe(30); // excludes f-future (60)
        expect(props.sleepStats).toBeUndefined(); // excludes s-fut
        expect(props.dietStats).toBeUndefined(); // excludes w-fut & d-fut (DC-08: empty diet hides module)
        // Dec 30 future habit record must be excluded from monthly completedDays & dueDays
        expect(props.habits[0].completedDays).toBe(1);
        expect(props.habits[0].dueDays).toBe(26);
        // Day-progress time project uses progressRecords (1 on Dec 26, 0 on Dec 30) instead of focusLogs (30)
        const dayProjExport = props.progressTasks.find((t) => t.id === 'proj-day');
        expect(dayProjExport?.trend[25]).toBe(1);
        expect(dayProjExport?.trend[29]).toBe(0);
      } finally {
        vi.useRealTimers();
      }
    });
  });

  describe('AUD-145: Unallocated focus duration transparency in today view', () => {
    it('surfaces focusUnallocatedMinutes across all focus charts and unallocated empty message', () => {
      const anchor = dayjs(ANCHOR_DATE);
      const untimedLog: FocusLog = {
        id: 'f-untimed',
        date: ANCHOR_DATE,
        startTime: '',
        endTime: '',
        duration: 45,
        tag: '阅读',
      };
      const db = buildEmptyDb({ focusLogs: [untimedLog] });

      const vm = buildStatisticsViewModel({
        data: db,
        dateRange: [anchor, anchor],
        rangeLabel: '今日',
        rangeType: 'today',
        today: anchor,
      });
      expect(vm.focusTotalMinutes).toBe(45);
      expect((vm as { focusUnallocatedMinutes?: number }).focusUnallocatedMinutes).toBe(45);

      render(
        <AntdApp>
          <StatisticsScene
            data={db}
            rangeType="today"
            dateRange={[anchor, anchor]}
            onRangeTypeChange={vi.fn()}
            onDateRangeChange={vi.fn()}
            onExport={vi.fn()}
            startOfWeek={1}
            logicalToday={ANCHOR_DATE}
            initialCategoryKey="all"
          />
        </AntdApp>,
      );

      expect(
        screen.getAllByText(/45 分钟专注未记录开始时间|含 45 分未记开始时间/).length,
      ).toBeGreaterThanOrEqual(1);

      fireEvent.click(document.querySelector('[data-stat-cat="focus"]') as HTMLElement);
      const unallocatedNotes = screen.getAllByText(/45 分钟专注未记录开始时间|含 45 分未记开始时间/);
      expect(unallocatedNotes.length).toBeGreaterThanOrEqual(2);
    });
  });

  describe('AUD-172: stat-tooltip dismissal on resize, capture scroll & sidebar toggle', () => {
    it('hides stat-tooltip on window resize, container capture scroll, and toggling leftOpen', async () => {
      const anchor = dayjs(ANCHOR_DATE);
      const db = buildEmptyDb({
        focusLogs: [
          {
            id: 'f-tip',
            date: ANCHOR_DATE,
            startTime: '09:00',
            endTime: '09:45',
            duration: 45,
            tag: '编码',
          },
        ],
      });

      render(
        <AntdApp>
          <StatisticsScene
            data={db}
            rangeType="today"
            dateRange={[anchor, anchor]}
            onRangeTypeChange={vi.fn()}
            onDateRangeChange={vi.fn()}
            onExport={vi.fn()}
            startOfWeek={1}
            logicalToday={ANCHOR_DATE}
            initialCategoryKey="focus"
          />
        </AntdApp>,
      );

      const trigger = screen.getByLabelText(/累计专注 45 分钟/);
      fireEvent.mouseEnter(trigger);
      await waitFor(() => {
        expect(screen.getByRole('tooltip')).toBeInTheDocument();
      });

      fireEvent(window, new Event('resize'));
      await waitFor(() => {
        expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
      });

      fireEvent.mouseEnter(trigger);
      await waitFor(() => {
        expect(screen.getByRole('tooltip')).toBeInTheDocument();
      });
      fireEvent.scroll(document.body);
      await waitFor(() => {
        expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
      });

      fireEvent.mouseEnter(trigger);
      await waitFor(() => {
        expect(screen.getByRole('tooltip')).toBeInTheDocument();
      });
      fireEvent.click(screen.getByTestId('stat-toggle-left-btn'));
      await waitFor(() => {
        expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
      });
    });
  });

  describe('AUD-173 & AUD-174 (Statistics): meal image pre-auth, ExportCancelledError, immediate unmount & desktop guard', () => {
    it('authorizes target-day dietRecords[].image on today export, unmounts export DOM before confirm, and exits silently on ExportCancelledError', async () => {
      const db = buildEmptyDb({
        dietRecords: [
          {
            id: 'd-img',
            date: ANCHOR_DATE,
            time: '12:00',
            type: 'lunch',
            name: '轻食沙拉',
            image: 'lifemanager-file:///C:/media/salad.jpg',
            tags: [],
            createdAt: ANCHOR_DATE,
            updatedAt: ANCHOR_DATE,
          },
        ],
      });
      mockGetDB.mockResolvedValue(db);

      let resolveExportFlow!: () => void;
      mockRunExportWithDefaultPath.mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            resolveExportFlow = resolve;
          }),
      );

      render(
        <AntdApp>
          <Statistics />
        </AntdApp>,
      );

      await waitFor(() => {
        expect(screen.getByTestId('statistics-export-button')).toBeInTheDocument();
      });

      fireEvent.click(document.querySelector('[data-stat-range="today"]') as HTMLElement);
      fireEvent.click(screen.getByTestId('statistics-export-button'));
      await waitFor(() => {
        expect(screen.getByTestId('stat-export-confirm')).toBeInTheDocument();
      });
      fireEvent.click(screen.getByTestId('stat-export-confirm'));

      await waitFor(() => {
        expect(mockRunExportWithDefaultPath).toHaveBeenCalled();
      });

      // AUD-173: pre-authorized meal image
      expect(mockEnsureLocalMediaAuthorized).toHaveBeenCalledWith(['lifemanager-file:///C:/media/salad.jpg']);
      // AUD-174: loading closed & hidden export DOM unmounted BEFORE awaiting confirm dialog
      expect(mockLoadingClose).toHaveBeenCalled();
      expect(screen.queryByTestId('daily-summary-export')).not.toBeInTheDocument();

      await act(async () => {
        resolveExportFlow();
        await Promise.resolve();
      });

      // AUD-174: ExportCancelledError must not trigger error toast
      mockCaptureElementToPngDataUrl.mockRejectedValueOnce(new ExportCancelledError());
      fireEvent.click(screen.getByTestId('statistics-export-button'));
      await waitFor(() => {
        expect(screen.getByTestId('stat-export-confirm')).toBeInTheDocument();
      });
      fireEvent.click(screen.getByTestId('stat-export-confirm'));

      await waitFor(() => {
        expect(mockCaptureElementToPngDataUrl).toHaveBeenCalledTimes(2);
      });
      expect(mockMessageError).not.toHaveBeenCalled();
    });

    it('falls back to browser download when saveImage exists without selectDirectory/selectMedia and exportPath is empty', async () => {
      mockGetDB.mockResolvedValue(
        buildEmptyDb({
          settings: mergeSettings({
            ...DEFAULT_SETTINGS,
            general: { ...DEFAULT_SETTINGS.general, exportPath: '' },
          }),
        }),
      );
      Object.defineProperty(window, 'electronAPI', {
        configurable: true,
        writable: true,
        value: {
          saveImage: vi.fn(),
        },
      });
      const anchorClickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

      render(
        <AntdApp>
          <Statistics />
        </AntdApp>,
      );

      await waitFor(() => {
        expect(screen.getByTestId('statistics-export-button')).toBeInTheDocument();
      });
      fireEvent.click(document.querySelector('[data-stat-range="today"]') as HTMLElement);
      fireEvent.click(screen.getByTestId('statistics-export-button'));
      await waitFor(() => {
        expect(screen.getByTestId('stat-export-confirm')).toBeInTheDocument();
      });
      fireEvent.click(screen.getByTestId('stat-export-confirm'));

      await waitFor(() => {
        expect(anchorClickSpy).toHaveBeenCalled();
      });
      expect(mockRunExportWithDefaultPath).not.toHaveBeenCalled();
      anchorClickSpy.mockRestore();
    });
  });
});
