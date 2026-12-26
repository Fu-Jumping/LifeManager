import '@testing-library/jest-dom';
import { fireEvent, render, screen } from '@testing-library/react';
import dayjs from 'dayjs';
import { describe, expect, it, vi } from 'vitest';
import type { DBData } from '../../types';
import { buildStatisticsViewModel, buildSleepQualityDistribution } from './statisticsMetrics';
import StatisticsScene from './StatisticsScene';
import { buildCountProgressTrend } from './exportLogic';
import { buildWeeklyReflectionPack } from '../../services/weeklyReflectionPack';
import { sumTaskProgress } from '../../services/progressRecords';
import { createFocusCommands } from '../../commands/focus';
import {
  AreaTrendChart,
  DailyBarTrendChart,
  FocusDonutChart,
  ProjectSparkline,
} from '../../components/summary-export/exportSvgCharts';
import { getExportPalette } from '../../components/summary-export/exportThemeTokens';
import DailySummaryExport from '../../components/DailySummaryExport';

vi.mock('../../hooks/useAphorism', () => ({
  useDailyQuote: () => '保持专注',
}));

const makeDb = (overrides: Partial<DBData> = {}): DBData => ({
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
    general: { username: 'Tester', theme: 'emerald' },
    schedule: { startOfWeek: 1, dayStartHour: 0 },
    focus: { defaultDuration: 25 },
    notifications: {},
    interface: {},
    diet: { dailyWaterGoal: 2000 },
  } as unknown as DBData['settings'],
  ...overrides,
});

describe('Batch 1D M3 — AUD-038, AUD-039, AUD-040 black-box acceptance & regression', () => {
  it('AUD-038: truncates mid-week taskSummary, completionRate, quadrants, typePie, and buckets to logicalToday while preserving upcomingItems', () => {
    const model = buildStatisticsViewModel({
      data: makeDb({
        tasks: [
          {
            id: 't-past-done',
            title: '周一已完成',
            status: 'completed',
            isDailyPlan: false,
            dateMode: 'single',
            startDate: '2026-06-15',
            planDate: '2026-06-15',
            quadrant: 'q1',
            timeSpent: 0,
            createdAt: '2026-06-15T08:00:00.000Z',
            updatedAt: '2026-06-15T10:00:00.000Z',
          },
          {
            id: 't-future-todo',
            title: '周四计划任务',
            status: 'todo',
            isDailyPlan: false,
            dateMode: 'single',
            startDate: '2026-06-18',
            planDate: '2026-06-18',
            quadrant: 'q2',
            timeSpent: 0,
            createdAt: '2026-06-15T08:00:00.000Z',
            updatedAt: '2026-06-15T08:00:00.000Z',
          },
          {
            id: 't-daily',
            title: '周一三五复盘',
            status: 'todo',
            isDailyPlan: false,
            dateMode: 'recurring',
            startDate: '2026-06-15',
            recurringRule: { frequency: 'weekly', interval: 1, byDay: [1, 3, 5] },
            timeSpent: 0,
            createdAt: '2026-06-15T08:00:00.000Z',
            updatedAt: '2026-06-15T08:00:00.000Z',
          },
        ],
      }),
      dateRange: [dayjs('2026-06-15'), dayjs('2026-06-21')],
      rangeLabel: '2026.06.15 - 06.21',
      rangeType: 'week',
      today: dayjs('2026-06-17'), // Wednesday: 3 elapsed days (15, 16, 17)
    });

    // Only Mon single task (1) + 2 elapsed weekly occurrences (Mon 15, Wed 17) = 3 active tasks (Thu single task + Fri future occurrence excluded)
    expect(model.taskSummary.activeTotal).toBe(3);
    expect(model.taskSummary.completed).toBe(1);
    expect(model.taskCompletionRate).toBe(33);
    expect(model.taskTypePie.find((row) => row.name === '常规任务')?.value).toBe(1);
    expect(model.taskTypePie.find((row) => row.name === '重复任务')?.value).toBe(2);
    expect(model.taskQuadrants.find((q) => q.name.includes('重要不紧急'))?.value ?? 0).toBe(0);
    // Upcoming preview still surfaces future scheduled items within the week
    expect(model.taskOverdueItems.some((item) => item.title.includes('周四计划任务'))).toBe(true);
  });

  it('AUD-039: sanitizes NaN/Infinity/negative/zero inputs across Statistics, reflection pack, focus/progress commands, and export SVG charts', async () => {
    const dirtyFocusLogs: DBData['focusLogs'] = [
      { id: 'f-ok', date: '2026-06-16', startTime: '09:00', endTime: '10:00', duration: 60, tag: '深度', createdAt: '', updatedAt: '' },
      { id: 'f-nan', date: '2026-06-16', startTime: '10:30', endTime: '10:30', duration: Number.NaN, tag: '深度', createdAt: '', updatedAt: '' },
      { id: 'f-inf', date: '2026-06-17', startTime: '11:00', endTime: '11:00', duration: Number.POSITIVE_INFINITY, tag: '学习', createdAt: '', updatedAt: '' },
      { id: 'f-neg', date: '2026-06-17', startTime: '12:00', endTime: '12:00', duration: -30, tag: '学习', createdAt: '', updatedAt: '' },
      { id: 'f-zero', date: '2026-06-18', startTime: '13:00', endTime: '13:00', duration: 0, tag: '零时长', createdAt: '', updatedAt: '' },
    ];

    const model = buildStatisticsViewModel({
      data: makeDb({
        focusLogs: dirtyFocusLogs,
        dietRecords: [
          { id: 'd-neg', date: '2026-06-16', time: '12:00', type: 'lunch', name: '午饭', tags: [], cost: -50, createdAt: '', updatedAt: '' },
          { id: 'd-ok', date: '2026-06-16', time: '18:00', type: 'dinner', name: '晚饭', tags: [], cost: 35, createdAt: '', updatedAt: '' },
        ],
        progressRecords: [
          { id: 'p-nan', taskId: 'proj-1', date: '2026-06-16', unitType: 'count', delta: Number.NaN, source: 'manual', createdAt: '' },
          { id: 'p-ok', taskId: 'proj-1', date: '2026-06-16', unitType: 'count', delta: 5, source: 'manual', createdAt: '' },
        ],
      }),
      dateRange: [dayjs('2026-06-15'), dayjs('2026-06-21')],
      rangeLabel: '2026.06.15 - 06.21',
      rangeType: 'week',
      today: dayjs('2026-06-21'),
    });

    expect(model.focusTotalMinutes).toBe(60);
    expect(model.focusSessionCount).toBe(1);
    expect(model.focusLongestSession).toBe(60);
    expect(model.dietMetrics.find((m) => m.id === 'diet-cost')?.value).toBe('35');

    const pack = buildWeeklyReflectionPack(makeDb({ focusLogs: dirtyFocusLogs }), {
      weekStart: '2026-06-15',
      weekEnd: '2026-06-21',
    });
    expect(pack.focusSummary).toContain('本周专注 60 分钟');
    expect(pack.focusSummary).toContain('覆盖 1 天');
    expect(pack.coverage.focus).toBeGreaterThan(0);

    const zeroOnlyPack = buildWeeklyReflectionPack(
      makeDb({
        focusLogs: [
          { id: 'f0', date: '2026-06-15', startTime: '09:00', endTime: '09:00', duration: 0, tag: '', createdAt: '', updatedAt: '' },
          { id: 'fn', date: '2026-06-16', startTime: '09:00', endTime: '09:00', duration: Number.NaN, tag: '', createdAt: '', updatedAt: '' },
        ],
      }),
      { weekStart: '2026-06-15', weekEnd: '2026-06-21' },
    );
    expect(zeroOnlyPack.focusSummary).toBe('本周没有专注记录');
    expect(zeroOnlyPack.coverage.focus).toBe(0);

    expect(
      sumTaskProgress(
        'proj-1',
        [
          { id: 'p1', taskId: 'proj-1', date: '2026-06-16', unitType: 'count', delta: Number.NaN, source: 'manual', createdAt: '' },
          { id: 'p2', taskId: 'proj-1', date: '2026-06-16', unitType: 'count', delta: 3, source: 'manual', createdAt: '' },
        ],
        'count',
      ),
    ).toBe(3);

    expect(
      buildCountProgressTrend({
        taskId: 'proj-1',
        rangeStart: dayjs('2026-06-15'),
        rangeEnd: dayjs('2026-06-16'),
        records: [
          { id: 'p1', taskId: 'proj-1', date: '2026-06-15', unitType: 'count', delta: Number.NaN, source: 'manual', createdAt: '' },
          { id: 'p2', taskId: 'proj-1', date: '2026-06-16', unitType: 'count', delta: 4, source: 'manual', createdAt: '' },
        ],
      }),
    ).toEqual([0, 4]);

    // Focus command duration aggregation ignores NaN/negative/zero logs
    const snapshot = makeDb({
      tasks: [{ id: 't1', title: '任务1', status: 'todo', isDailyPlan: false, timeSpent: 0, createdAt: '', updatedAt: '' }],
      focusLogs: [
        { id: 'bad', date: '2026-06-16', startTime: '08:00', endTime: '08:00', duration: Number.NaN, taskId: 't1', tag: '学习', createdAt: '', updatedAt: '' },
      ],
    });
    const writtenTasks: unknown[] = [];
    const focusCmds = createFocusCommands({
      appRepo: {
        readSnapshot: vi.fn(async () => snapshot),
        writeCollection: vi.fn(async () => snapshot),
      } as never,
      focusRepo: { writeAll: vi.fn(async (logs) => logs) },
      taskRepo: {
        writeAll: vi.fn(async (tasks) => {
          writtenTasks.push(...tasks);
          return tasks;
        }),
      },
      progressRepo: { writeAll: vi.fn(async (recs) => recs) },
      habitRepo: { writeHabitRecords: vi.fn(async (recs) => recs) },
      createId: () => 'new-focus',
      now: () => '2026-06-16T12:00:00.000Z',
    });
    await expect(
      focusCmds.addFocusSession(
        { date: '2026-06-16', startTime: '09:00', endTime: '09:30', duration: 30, taskId: 't1', tag: '学习' },
      ),
    ).resolves.toBeUndefined();
    expect(writtenTasks.at(-1)).toMatchObject({ id: 't1', timeSpent: 30 });

    // SVG export charts & DailySummaryExport must never render NaN attributes
    const palette = getExportPalette('emerald', 'light');
    const { container } = render(
      <div>
        <FocusDonutChart
          items={[
            { name: '深度', value: 60 },
            { name: '坏数据', value: Number.NaN },
          ]}
          totalMinutes={Number.NaN}
          palette={palette}
        />
        <DailyBarTrendChart
          days={[
            { date: '2026-06-15', value: Number.NaN, label: '周一' },
            { date: '2026-06-16', value: 60, label: '周二' },
            { date: '2026-06-17', value: -10, label: '周三' },
          ]}
          avgMinutes={Number.NaN}
          palette={palette}
        />
        <AreaTrendChart
          days={[
            { date: '2026-06-15', value: Number.NaN, label: '15' },
            { date: '2026-06-16', value: 90, label: '16' },
          ]}
          palette={palette}
        />
        <ProjectSparkline values={[Number.NaN, 10, -5, 20]} palette={palette} />
        <DailySummaryExport
          date="2026-06-16"
          stats={{ focus: '1h', words: 0, completion: '0/0', tomorrow: 0 }}
          focusLogs={dirtyFocusLogs}
          tasks={[]}
          habits={[]}
          habitRecords={[]}
          journal=""
          tomorrowTasks={[]}
        />
      </div>,
    );

    container.querySelectorAll('svg *').forEach((el) => {
      for (const attr of Array.from(el.attributes)) {
        expect(attr.value, `SVG attribute ${attr.name} must not contain NaN`).not.toContain('NaN');
      }
    });
    expect(container.textContent).not.toContain('NaN');
  });

  it('AUD-040: filters invalid sleep quality from buildSleepQualityDistribution and uses sleepRecordedNights in StatisticsScene', () => {
    const dist = buildSleepQualityDistribution([
      { id: 's1', date: '2026-06-15', bedTime: '23:00', wakeTime: '07:00', duration: 480, quality: 4, tags: [], createdAt: '', updatedAt: '' },
      { id: 's2', date: '2026-06-16', bedTime: '23:00', wakeTime: '07:00', duration: 480, quality: Number.NaN as never, tags: [], createdAt: '', updatedAt: '' },
      { id: 's3', date: '2026-06-17', bedTime: '23:00', wakeTime: '07:00', duration: 480, quality: 0 as never, tags: [], createdAt: '', updatedAt: '' },
      { id: 's4', date: '2026-06-18', bedTime: '23:00', wakeTime: '07:00', duration: 480, quality: -1 as never, tags: [], createdAt: '', updatedAt: '' },
    ]);
    expect(dist).toEqual([{ name: '4 分', value: 1 }]);

    const db = makeDb({
      sleepRecords: [
        { id: 's1', date: '2026-06-15', bedTime: '23:00', wakeTime: '07:00', duration: 480, quality: 4, tags: ['caffeine'], createdAt: '', updatedAt: '' },
        { id: 's2', date: '2026-06-16', bedTime: '23:15', wakeTime: '07:15', duration: 480, quality: Number.NaN as never, tags: ['screen'], createdAt: '', updatedAt: '' },
      ],
    });

    render(
      <StatisticsScene
        data={db}
        rangeType="week"
        dateRange={[dayjs('2026-06-15'), dayjs('2026-06-21')]}
        onRangeTypeChange={vi.fn()}
        onDateRangeChange={vi.fn()}
        onExport={vi.fn()}
        startOfWeek={1}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /睡眠记录/ }));
    const chartGrid = screen.getByTestId('stat-chart-grid');
    expect(chartGrid.textContent).not.toContain('NaN');
    expect(chartGrid.textContent).toContain('共 2 晚');
  });
});
