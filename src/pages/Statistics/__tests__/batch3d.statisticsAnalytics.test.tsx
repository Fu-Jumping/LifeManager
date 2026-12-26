import '@testing-library/jest-dom';
import { App as AntdApp } from 'antd';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import dayjs from 'dayjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DBData, DietRecord, FocusLog, SleepRecord, Task } from '../../../types';
import type { WeeklySummaryExportProps } from '../../../components/WeeklySummaryExport';
import Statistics from '../index';
import StatisticsScene from '../StatisticsScene';
import {
  buildSleepTagFrequency,
  buildStatisticsViewModel,
  buildTodayBuckets,
} from '../statisticsMetrics';
import { isCustomRangeDateDisabled } from '../statisticsRange';
import { STATISTICS_SCROLL_TEST_IDS } from '../statisticsScrollContracts';
import { DB_UPDATED_EVENT } from '../../../services/dbEvents';

const ANCHOR_DATE = '2026-12-02';
const ANCHOR_NOW_ISO = '2026-12-02T10:00:00.000Z';

const {
  mockDbState,
  getDBMock,
  weeklyExportSpy,
  runExportWithDefaultPathMock,
} = vi.hoisted(() => {
  const createEmptyDb = (): DBData => ({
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
    waterRecords: [],
    settings: {
      general: { username: '测试用户' },
      schedule: { startOfWeek: 1, dayStartHour: 0 },
      focus: {},
      notifications: {},
      interface: {},
      diet: { dailyWaterGoal: 2000 },
    } as unknown as DBData['settings'],
  });

  const state: { current: DBData } = { current: createEmptyDb() };
  return {
    mockDbState: state,
    getDBMock: vi.fn(async () => state.current),
    weeklyExportSpy: vi.fn<(props: WeeklySummaryExportProps) => void>(),
    runExportWithDefaultPathMock: vi.fn(async () => undefined),
  };
});

vi.mock('../../../services/db', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../services/db')>();
  return {
    ...actual,
    getDB: getDBMock,
  };
});

vi.mock('../../../utils/exportCapture', () => ({
  captureElementToPngDataUrl: vi.fn(async () => 'data:image/png;base64,mock'),
  buildExportHtml2CanvasOptions: vi.fn(() => ({
    useCORS: true,
    scale: 2,
    backgroundColor: '#ffffff',
    width: 1080,
    height: 1200,
    windowWidth: 1080,
    windowHeight: 1200,
    scrollX: 0,
    scrollY: 0,
  })),
}));

vi.mock('../../../utils/exportRender', () => ({
  waitForExportContainerReady: vi.fn(async () => document.createElement('div')),
}));

vi.mock('../../../utils/defaultExportPathFlow', () => ({
  runExportWithDefaultPath: runExportWithDefaultPathMock,
}));

vi.mock('../../../components/WeeklySummaryExport', () => ({
  default: (props: WeeklySummaryExportProps) => {
    weeklyExportSpy(props);
    return <div data-testid="weekly-summary-export-mock" />;
  },
}));

const readWorkspaceText = (filePath: string): string => {
  const nodeProcess = process as NodeJS.Process & {
    getBuiltinModule?: (name: 'fs') => typeof import('node:fs');
  };
  return nodeProcess.getBuiltinModule?.('fs').readFileSync(filePath, 'utf8') ?? '';
};

const makeBaseDb = (overrides: Partial<DBData> = {}): DBData => ({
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
  waterRecords: [],
  settings: {
    general: { username: '测试用户' },
    schedule: { startOfWeek: 1, dayStartHour: 0 },
    focus: {},
    notifications: {},
    interface: {},
    diet: { dailyWaterGoal: 2000 },
  } as unknown as DBData['settings'],
  ...overrides,
});

const makeTask = (overrides: Partial<Task> = {}): Task => ({
  id: 'task-1',
  title: '任务',
  status: 'todo',
  isDailyPlan: false,
  timeSpent: 0,
  startDate: ANCHOR_DATE,
  endDate: ANCHOR_DATE,
  createdAt: ANCHOR_NOW_ISO,
  updatedAt: ANCHOR_NOW_ISO,
  deletedAt: null,
  ...overrides,
});

describe('Batch 3D M2: Statistics & Analytics regressions', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(ANCHOR_NOW_ISO));
    mockDbState.current = makeBaseDb();
    getDBMock.mockClear();
    weeklyExportSpy.mockClear();
    runExportWithDefaultPathMock.mockClear();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  describe('AUD-236: preserve heatmap selected date across range switches & DB_UPDATED_EVENT', () => {
    it('keeps selected heatmap date pinned across week -> month switch and falls back only when window shrinks past it', () => {
      const db = makeBaseDb({
        tasks: [
          makeTask({
            id: 'proj-1',
            title: '统计项目',
            dateMode: 'progress',
            progressConfig: { type: 'count', total: 20, unit: '次' },
          }),
        ],
        progressRecords: [
          {
            id: 'pr-1',
            taskId: 'proj-1',
            date: '2026-11-15',
            delta: 3,
            unitType: 'count',
            createdAt: '2026-11-15T10:00:00.000Z',
            updatedAt: '2026-11-15T10:00:00.000Z',
          },
          {
            id: 'pr-2',
            taskId: 'proj-1',
            date: ANCHOR_DATE,
            delta: 2,
            unitType: 'count',
            createdAt: ANCHOR_NOW_ISO,
            updatedAt: ANCHOR_NOW_ISO,
          },
        ],
      });

      const { rerender } = render(
        <StatisticsScene
          data={db}
          rangeType="week"
          dateRange={[dayjs('2026-11-30'), dayjs('2026-12-06')]}
          onRangeTypeChange={vi.fn()}
          onDateRangeChange={vi.fn()}
          onExport={vi.fn()}
          startOfWeek={1}
          logicalToday={ANCHOR_DATE}
        />,
      );

      const nov15Cell = screen.getByRole('button', { name: /11月15日/ });
      fireEvent.click(nov15Cell);
      expect(nov15Cell).toHaveAttribute('aria-pressed', 'true');
      expect(screen.getByTestId('stat-heat-readout')).toHaveTextContent('11月15日');

      // Switch rangeType week -> month (produces a new cells array reference) and fire DB_UPDATED_EVENT
      rerender(
        <StatisticsScene
          data={{ ...db }}
          rangeType="month"
          dateRange={[dayjs('2026-12-01'), dayjs('2026-12-31')]}
          onRangeTypeChange={vi.fn()}
          onDateRangeChange={vi.fn()}
          onExport={vi.fn()}
          startOfWeek={1}
          logicalToday={ANCHOR_DATE}
        />,
      );
      act(() => {
        window.dispatchEvent(new CustomEvent(DB_UPDATED_EVENT, { detail: { key: 'progressRecords' } }));
      });

      expect(screen.getByRole('button', { name: /11月15日/ })).toHaveAttribute('aria-pressed', 'true');
      expect(screen.getByTestId('stat-heat-readout')).toHaveTextContent('11月15日');

      // Switch to half-year window, select an older date outside 60 days, then shrink back to 60 days -> falls back to today
      fireEvent.click(screen.getByText('近半年'));
      const aug1Cell = screen.getByRole('button', { name: /8月01日/ });
      fireEvent.click(aug1Cell);
      expect(aug1Cell).toHaveAttribute('aria-pressed', 'true');

      fireEvent.click(screen.getByText('近 60 天'));
      expect(screen.getByTestId('stat-heat-readout')).toHaveTextContent('12月02日');
    });
  });

  describe('AUD-237: narrow .tm-tablist eliminates un-whitelisted horizontal scroll', () => {
    it('overrides .tm-tablist overflow-x in <1100px narrow layout and keeps scroll contract whitelist unchanged', () => {
      const statCss = readWorkspaceText('src/pages/Statistics/stat-prototype.css');
      expect(statCss).toMatch(/@container stat-stage \(inline-size < 1100px\)[\s\S]*?\.stat-shell \.wb-topbar \.wb-topbar__left > \.tm-tablist[\s\S]*?(?:overflow|overflow-x):\s*visible/);
      expect(statCss).toMatch(/@container stat-stage \(inline-size < 1100px\)[\s\S]*?\.stat-shell \.wb-topbar \.tm-tablist \.tm-tab \.i[\s\S]*?display:\s*none/);
      expect(STATISTICS_SCROLL_TEST_IDS).toEqual(['statistics-heatmap-scroll', 'statistics-legend-scroll']);
    });
  });

  describe('AUD-238: task overduePct uses activeTotal (excluding skipped)', () => {
    it('computes overduePct against activeTotal rather than total including skipped tasks', () => {
      const skippedTasks = Array.from({ length: 8 }, (_, idx) =>
        makeTask({
          id: `skip-${idx}`,
          title: `跳过任务-${idx}`,
          status: 'todo',
          dateMode: 'recurring',
          startDate: '2026-12-01',
          endDate: undefined,
          recurringRule: { frequency: 'weekly', interval: 1, byDay: [2] },
        }),
      );
      const skippedOccurrences = skippedTasks.map((task) => ({
        id: `${task.id}:2026-12-01`,
        taskId: task.id,
        occurrenceDate: '2026-12-01',
        statusOverride: 'skipped' as const,
        createdAt: ANCHOR_NOW_ISO,
        updatedAt: ANCHOR_NOW_ISO,
      }));
      const db = makeBaseDb({
        tasks: [
          makeTask({
            id: 'overdue-1',
            title: '逾期任务',
            status: 'todo',
            startDate: '2026-11-30',
            endDate: '2026-12-01',
          }),
          makeTask({
            id: 'done-1',
            title: '已完成任务',
            status: 'completed',
            startDate: '2026-12-01',
            endDate: '2026-12-01',
          }),
          ...skippedTasks,
        ],
        taskOccurrences: skippedOccurrences,
      });

      render(
        <StatisticsScene
          data={db}
          rangeType="week"
          dateRange={[dayjs('2026-11-30'), dayjs('2026-12-06')]}
          onRangeTypeChange={vi.fn()}
          onDateRangeChange={vi.fn()}
          onExport={vi.fn()}
          startOfWeek={1}
          logicalToday={ANCHOR_DATE}
          initialCategoryKey="tasks"
        />,
      );

      // activeTotal = 2, overdue = 1 -> 50% (would be 10% if divided by total=10)
      expect(screen.getByText('占总计 50%')).toBeInTheDocument();
      expect(screen.queryByText('占总计 10%')).not.toBeInTheDocument();
    });
  });

  describe('AUD-239: water target line note & unknown DietRecord.type in mealCountDistribution', () => {
    it('clarifies water target line scope and folds unknown meal types into 其他餐次', () => {
      const db = makeBaseDb({
        dietRecords: [
          {
            id: 'd-1',
            date: '2026-12-01',
            time: '08:30',
            type: 'breakfast',
            name: '牛奶燕麦',
            tags: [],
            createdAt: ANCHOR_NOW_ISO,
            updatedAt: ANCHOR_NOW_ISO,
          },
          {
            id: 'd-2',
            date: '2026-12-01',
            time: '10:30',
            type: 'brunch' as unknown as DietRecord['type'],
            name: '早午餐',
            tags: [],
            createdAt: ANCHOR_NOW_ISO,
            updatedAt: ANCHOR_NOW_ISO,
          },
        ],
        waterRecords: [
          {
            id: 'w-1',
            date: '2026-12-01',
            amount: 1800,
            goal: 1800,
            goalUpdatedAt: ANCHOR_NOW_ISO,
            intakes: [],
            createdAt: ANCHOR_NOW_ISO,
            updatedAt: ANCHOR_NOW_ISO,
          },
        ],
      });

      const vm = buildStatisticsViewModel({
        data: db,
        dateRange: [dayjs('2026-11-30'), dayjs('2026-12-06')],
        rangeLabel: '2026.11.30 - 12.06',
        rangeType: 'week',
        today: dayjs(ANCHOR_DATE),
      });

      const mealSum = vm.mealCountDistribution.reduce((sum, item) => sum + item.count, 0);
      expect(mealSum).toBe(vm.dietRecordCount);
      expect(vm.mealCountDistribution).toEqual(
        expect.arrayContaining([
          { name: '早餐', count: 1 },
          { name: '其他餐次', count: 1 },
        ]),
      );

      render(
        <StatisticsScene
          data={db}
          rangeType="week"
          dateRange={[dayjs('2026-11-30'), dayjs('2026-12-06')]}
          onRangeTypeChange={vi.fn()}
          onDateRangeChange={vi.fn()}
          onExport={vi.fn()}
          startOfWeek={1}
          logicalToday={ANCHOR_DATE}
          initialCategoryKey="diet"
        />,
      );

      expect(screen.getByText(/达标线按当前目标展示，历史达标按当日记录目标计算/)).toBeInTheDocument();
    });
  });

  describe('AUD-240: per-night deduplication of SleepRecord.tags', () => {
    it('deduplicates duplicate tags in the same SleepRecord for both buildSleepTagFrequency and export influence', async () => {
      const nights: SleepRecord[] = [
        {
          id: 's-1',
          date: '2026-11-30',
          bedTime: '23:00',
          wakeTime: '07:00',
          duration: 480,
          quality: 2,
          tags: ['caffeine', 'caffeine', 'late_screen'],
          createdAt: ANCHOR_NOW_ISO,
          updatedAt: ANCHOR_NOW_ISO,
        },
        {
          id: 's-2',
          date: '2026-12-01',
          bedTime: '23:00',
          wakeTime: '07:00',
          duration: 480,
          quality: 5,
          tags: ['reading'],
          createdAt: ANCHOR_NOW_ISO,
          updatedAt: ANCHOR_NOW_ISO,
        },
        {
          id: 's-3',
          date: '2026-12-02',
          bedTime: '23:00',
          wakeTime: '07:00',
          duration: 480,
          quality: 5,
          tags: ['reading'],
          createdAt: ANCHOR_NOW_ISO,
          updatedAt: ANCHOR_NOW_ISO,
        },
        {
          id: 's-4',
          date: '2026-12-03',
          bedTime: '23:00',
          wakeTime: '07:00',
          duration: 480,
          quality: 4,
          tags: [],
          createdAt: ANCHOR_NOW_ISO,
          updatedAt: ANCHOR_NOW_ISO,
        },
        {
          id: 's-5',
          date: '2026-12-04',
          bedTime: '23:00',
          wakeTime: '07:00',
          duration: 480,
          quality: 4,
          tags: [],
          createdAt: ANCHOR_NOW_ISO,
          updatedAt: ANCHOR_NOW_ISO,
        },
      ];

      const freq = buildSleepTagFrequency(nights);
      expect(freq.find((item) => item.name === '咖啡因')?.count).toBe(1);
      expect(freq.find((item) => item.name === '阅读')?.count).toBe(2);

      // Anchor on local Sunday noon of the same week (2026-12-06) so week export is unlocked regardless of TZ.
      vi.setSystemTime(new Date('2026-12-06T12:00:00'));
      mockDbState.current = makeBaseDb({ sleepRecords: nights });

      render(
        <AntdApp>
          <Statistics />
        </AntdApp>,
      );

      await waitFor(() => {
        expect(screen.getByTestId('statistics-figma-scene')).toBeInTheDocument();
      });

      fireEvent.click(screen.getByTestId('statistics-export-button'));
      await waitFor(() => {
        expect(screen.getByTestId('stat-export-modal')).toBeInTheDocument();
      });

      const confirmExportBtn = screen.getByTestId('stat-export-confirm');
      await act(async () => {
        fireEvent.click(confirmExportBtn);
      });

      await waitFor(() => {
        expect(weeklyExportSpy).toHaveBeenCalled();
      });

      const exportProps = weeklyExportSpy.mock.calls[weeklyExportSpy.mock.calls.length - 1]?.[0];
      const negativeNames = (exportProps?.sleepStats?.influence?.negative ?? []).map((i) => i.name);
      const positiveNames = (exportProps?.sleepStats?.influence?.positive ?? []).map((i) => i.name);
      // 'caffeine' appeared in only 1 night (duplicated twice), so after dedup count=1 < 2 -> excluded
      expect(negativeNames).not.toContain('咖啡因');
      // 'reading' appeared across 2 distinct nights -> included
      expect(positiveNames).toContain('阅读');
    });
  });

  describe('AUD-241: same-progress period compare & odd dayStartHour bucket labels', () => {
    it('compares ongoing month against same elapsed days of previous month and emits distinct odd dayStartHour labels', () => {
      const focusLogs: FocusLog[] = [
        {
          id: 'f-nov-2',
          date: '2026-11-02',
          startTime: '09:00',
          endTime: '09:30',
          duration: 30,
          tag: '学习',
          createdAt: '2026-11-02T09:30:00.000Z',
          updatedAt: '2026-11-02T09:30:00.000Z',
        },
        {
          id: 'f-nov-20',
          date: '2026-11-20',
          startTime: '09:00',
          endTime: '11:00',
          duration: 120,
          tag: '学习',
          createdAt: '2026-11-20T11:00:00.000Z',
          updatedAt: '2026-11-20T11:00:00.000Z',
        },
        {
          id: 'f-dec-1',
          date: '2026-12-01',
          startTime: '10:00',
          endTime: '10:45',
          duration: 45,
          tag: '学习',
          createdAt: '2026-12-01T10:45:00.000Z',
          updatedAt: '2026-12-01T10:45:00.000Z',
        },
      ];

      const vm = buildStatisticsViewModel({
        data: makeBaseDb({ focusLogs }),
        dateRange: [dayjs('2026-12-01'), dayjs('2026-12-31')],
        rangeLabel: '2026 年 12 月',
        rangeType: 'month',
        today: dayjs(ANCHOR_DATE),
      });

      // Elapsed days in Dec = 2 (Dec 1..2) -> compare against Nov 1..2 (30m), NOT full Nov (150m)
      expect(vm.focusPrevMinutes).toBe(30);

      const oddBuckets = buildTodayBuckets([4, 5, 10], 5);
      const labels = oddBuckets.map((b) => b.label);
      expect(new Set(labels).size).toBe(labels.length);
      expect(labels).toContain('05-06时');
      expect(labels).toContain('次日04时');
    });
  });

  describe('AUD-259: 366-day leap-year range & synchronized enumerateDatesInRange upper bound', () => {
    it('allows full 366-day leap-year custom range and caps filtering to enumerated dates when >400 days', () => {
      const start = dayjs('2024-01-01');
      expect(isCustomRangeDateDisabled(dayjs('2024-12-31'), start)).toBe(false);
      expect(isCustomRangeDateDisabled(dayjs('2025-01-01'), start)).toBe(true);

      const vm = buildStatisticsViewModel({
        data: makeBaseDb({
          focusLogs: [
            {
              id: 'in-bound',
              date: '2025-01-10',
              startTime: '09:00',
              endTime: '09:30',
              duration: 30,
              tag: '学习',
              createdAt: '2025-01-10T09:30:00.000Z',
              updatedAt: '2025-01-10T09:30:00.000Z',
            },
            {
              id: 'beyond-400',
              date: '2026-03-20',
              startTime: '09:00',
              endTime: '11:00',
              duration: 120,
              tag: '学习',
              createdAt: '2026-03-20T11:00:00.000Z',
              updatedAt: '2026-03-20T11:00:00.000Z',
            },
          ],
        }),
        dateRange: [dayjs('2025-01-01'), dayjs('2026-03-26')],
        rangeLabel: '2025.01.01 - 2026.03.26',
        rangeType: 'custom',
        today: dayjs('2026-03-26'),
      });

      expect(vm.dates).toHaveLength(400);
      expect(vm.focusTotalMinutes).toBe(30);
    });
  });
});
