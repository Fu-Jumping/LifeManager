import '@testing-library/jest-dom';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { App as AntdApp } from 'antd';
import dayjs from 'dayjs';
import { describe, expect, it, vi } from 'vitest';
import type { DBData } from '../../../types';
import { buildStatisticsViewModel } from '../../Statistics/statisticsMetrics';
import WeeklyReviewModal from './WeeklyReviewModal';

const { exportPropsSpy } = vi.hoisted(() => ({
  exportPropsSpy: vi.fn(),
}));

vi.mock('../../../components/WeeklySummaryExport', () => ({
  default: (props: Record<string, unknown>) => {
    exportPropsSpy(props);
    return <div data-testid="weekly-summary-export" />;
  },
}));

vi.mock('../../../components/MarkdownEditor', () => ({
  default: ({ value }: { value?: string }) => <textarea readOnly value={value} />,
}));

vi.mock('../../../utils/exportCapture', () => ({
  captureElementToPngDataUrl: vi.fn(async () => 'data:image/png;base64,mock'),
  buildExportHtml2CanvasOptions: vi.fn(() => ({})),
  ExportTooLargeError: class ExportTooLargeErrorMock extends Error {},
}));

vi.mock('../../../utils/defaultExportPathFlow', () => ({
  runExportWithDefaultPath: vi.fn(async () => undefined),
}));

describe('Batch 1D M3 — AUD-042 WeeklyReviewModal alignment with Statistics', () => {
  it('matches Statistics task completion (excluding skipped), sleep avg (deduped, no nap-only, net latency), and habit counts for both current week and lastWeekExportData', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date('2026-06-17T10:00:00.000Z'));

    try {
      const db: DBData = {
        tasks: [
          {
            id: 'cur-rec',
            title: '本周每日练习',
            status: 'todo',
            isDailyPlan: false,
            dateMode: 'recurring',
            startDate: '2026-06-15',
            endDate: '2026-06-21',
            recurringRule: { frequency: 'daily', interval: 1 },
            timeSpent: 0,
            createdAt: '2026-06-15T00:00:00.000Z',
            updatedAt: '2026-06-15T00:00:00.000Z',
          },
          {
            id: 'lw-rec',
            title: '上周每日练习',
            status: 'todo',
            isDailyPlan: false,
            dateMode: 'recurring',
            startDate: '2026-06-08',
            endDate: '2026-06-14',
            recurringRule: { frequency: 'daily', interval: 1 },
            timeSpent: 0,
            createdAt: '2026-06-08T00:00:00.000Z',
            updatedAt: '2026-06-08T00:00:00.000Z',
          },
        ],
        taskOccurrences: [
          // Current week (06-15..06-21): 2 completed, 2 skipped, 3 pending -> activeTotal = 5, rate = 40%
          { id: 'cur-rec:2026-06-15', taskId: 'cur-rec', occurrenceDate: '2026-06-15', statusOverride: 'completed', createdAt: '', updatedAt: '' },
          { id: 'cur-rec:2026-06-16', taskId: 'cur-rec', occurrenceDate: '2026-06-16', statusOverride: 'completed', createdAt: '', updatedAt: '' },
          { id: 'cur-rec:2026-06-17', taskId: 'cur-rec', occurrenceDate: '2026-06-17', statusOverride: 'skipped', createdAt: '', updatedAt: '' },
          { id: 'cur-rec:2026-06-18', taskId: 'cur-rec', occurrenceDate: '2026-06-18', statusOverride: 'skipped', createdAt: '', updatedAt: '' },
          // Last week (06-08..06-14): 3 completed, 2 skipped, 2 pending -> activeTotal = 5, rate = 60%
          { id: 'lw-rec:2026-06-08', taskId: 'lw-rec', occurrenceDate: '2026-06-08', statusOverride: 'completed', createdAt: '', updatedAt: '' },
          { id: 'lw-rec:2026-06-09', taskId: 'lw-rec', occurrenceDate: '2026-06-09', statusOverride: 'completed', createdAt: '', updatedAt: '' },
          { id: 'lw-rec:2026-06-10', taskId: 'lw-rec', occurrenceDate: '2026-06-10', statusOverride: 'completed', createdAt: '', updatedAt: '' },
          { id: 'lw-rec:2026-06-11', taskId: 'lw-rec', occurrenceDate: '2026-06-11', statusOverride: 'skipped', createdAt: '', updatedAt: '' },
          { id: 'lw-rec:2026-06-12', taskId: 'lw-rec', occurrenceDate: '2026-06-12', statusOverride: 'skipped', createdAt: '', updatedAt: '' },
        ],
        habits: [
          {
            id: 'h-mwf',
            title: '周一三五训练',
            type: 'boolean',
            goal: 1,
            unit: '次',
            frequency: { type: 'weekly', days: [1, 3, 5] },
            archived: false,
            createdAt: '2026-06-01T00:00:00.000Z',
          },
        ],
        habitRecords: [
          // Current week: duplicate on Mon (06-15), off-schedule check-in on Tue (06-16, must be ignored!), valid Wed (06-17) -> 2
          { id: 'hr-c1', habitId: 'h-mwf', date: '2026-06-15', value: 1, completed: true, createdAt: '', updatedAt: '2026-06-15T08:00:00.000Z' },
          { id: 'hr-c1-dup', habitId: 'h-mwf', date: '2026-06-15', value: 1, completed: true, createdAt: '', updatedAt: '2026-06-15T09:00:00.000Z' },
          { id: 'hr-c-tue', habitId: 'h-mwf', date: '2026-06-16', value: 1, completed: true, createdAt: '', updatedAt: '' },
          { id: 'hr-c3', habitId: 'h-mwf', date: '2026-06-17', value: 1, completed: true, createdAt: '', updatedAt: '' },
          // Last week: Mon (06-08) + Fri (06-12) + off-schedule Sat (06-13) -> 2
          { id: 'hr-l1', habitId: 'h-mwf', date: '2026-06-08', value: 1, completed: true, createdAt: '', updatedAt: '' },
          { id: 'hr-l2', habitId: 'h-mwf', date: '2026-06-12', value: 1, completed: true, createdAt: '', updatedAt: '' },
          { id: 'hr-l-sat', habitId: 'h-mwf', date: '2026-06-13', value: 1, completed: true, createdAt: '', updatedAt: '' },
        ],
        sleepRecords: [
          // Current week: 06-15 net=460 (480 - 20 latency), 06-16 nap-only (excluded from avg), 06-15 stale older duplicate (deduped)
          { id: 'sc-old', date: '2026-06-15', bedTime: '23:00', wakeTime: '06:00', duration: 420, quality: 2, tags: [], createdAt: '', updatedAt: '2026-06-15T07:00:00.000Z' },
          { id: 'sc-new', date: '2026-06-15', bedTime: '23:00', wakeTime: '07:00', duration: 480, sleepLatencyMinutes: 20, quality: 5, tags: [], createdAt: '', updatedAt: '2026-06-15T08:00:00.000Z' },
          { id: 'sc-nap', date: '2026-06-16', bedTime: '00:00', wakeTime: '00:00', duration: 0, quality: 1, tags: [], naps: [{ id: 'n1', startTime: '13:00', endTime: '13:30', duration: 30 }], createdAt: '', updatedAt: '' },
          // Last week: 06-09 net=440 (450 - 10 latency), 06-10 nap-only (excluded)
          { id: 'sl-1', date: '2026-06-09', bedTime: '23:30', wakeTime: '07:00', duration: 450, sleepLatencyMinutes: 10, quality: 4, tags: [], createdAt: '', updatedAt: '' },
          { id: 'sl-nap', date: '2026-06-10', bedTime: '00:00', wakeTime: '00:00', duration: 0, quality: 1, tags: [], naps: [{ id: 'n2', startTime: '13:00', endTime: '13:30', duration: 30 }], createdAt: '', updatedAt: '' },
        ],
        focusLogs: [
          { id: 'f1', date: '2026-06-16', startTime: '09:00', endTime: '10:30', duration: 90, tag: '深度', createdAt: '', updatedAt: '' },
          { id: 'f2', date: '2026-06-10', startTime: '09:00', endTime: '11:00', duration: 120, tag: '深度', createdAt: '', updatedAt: '' },
        ],
        progressRecords: [],
        countdowns: [],
        journals: {},
        dailyStats: [],
        courses: [],
        courseExceptions: [],
        semesters: [],
        weeklyReviews: [],
        dietRecords: [],
        waterRecords: [],
        settings: {
          general: { theme: 'emerald' },
          schedule: { startOfWeek: 1, dayStartHour: 0 },
          focus: {},
          notifications: {},
          interface: {},
        } as unknown as DBData['settings'],
      };

      const statCurrentWeek = buildStatisticsViewModel({
        data: db,
        dateRange: [dayjs('2026-06-15'), dayjs('2026-06-21')],
        rangeLabel: '2026.06.15 - 06.21',
        rangeType: 'week',
        today: dayjs('2026-06-17'),
      });
      const statLastWeek = buildStatisticsViewModel({
        data: db,
        dateRange: [dayjs('2026-06-08'), dayjs('2026-06-14')],
        rangeLabel: '2026.06.08 - 06.14',
        rangeType: 'week',
        today: dayjs('2026-06-14'),
      });

      (window as unknown as { electronAPI?: unknown }).electronAPI = {
        dbRead: vi.fn(async () => db),
        dbUpdate: vi.fn(async () => db),
        saveImage: vi.fn(async () => ({ canceled: false, filePath: 'out.png' })),
      };

      render(
        <AntdApp>
          <WeeklyReviewModal
            visible
            onCancel={() => undefined}
            startDate={dayjs('2026-06-15')}
            endDate={dayjs('2026-06-21')}
          />
        </AntdApp>,
      );

      // Current week UI stats match Statistics (Q6: elapsed 3/7 days up to 2026-06-17)
      expect(await screen.findByText(`${statCurrentWeek.taskCompletionRate}%`)).toBeInTheDocument();
      expect(screen.getByText(/已过 3\/7 天/)).toBeInTheDocument();
      expect(screen.getByText(`${statCurrentWeek.habitStats.checkinCount} 次`)).toBeInTheDocument();
      expect(Math.round(statCurrentWeek.sleepAvgDurationMinutes ?? 0)).toBe(460);

      // Export last week -> lastWeekExportData matches Statistics for last week
      exportPropsSpy.mockClear();
      fireEvent.click(await screen.findByTestId('weekly-review-export-button'));
      await waitFor(() => {
        expect(exportPropsSpy).toHaveBeenCalled();
      });
      const exported = exportPropsSpy.mock.calls[0][0] as {
        stats: {
          completionRate: string;
          completionDetail: string;
        };
        sleepStats: { avgDuration: number; avgQuality: number; totalRecords: number };
        habits: Array<{ completedDays: number; dailyChecks: boolean[] }>;
      };

      expect(exported.stats.completionRate).toBe(`${statLastWeek.taskCompletionRate}%`);
      expect(exported.stats.completionDetail).toBe(`${statLastWeek.taskSummary.completed}/${statLastWeek.taskSummary.activeTotal} 项`);
      expect(exported.habits.reduce((sum, h) => sum + h.completedDays, 0)).toBe(statLastWeek.habitStats.checkinCount);
      expect(exported.sleepStats.avgDuration).toBe(440);
      expect(exported.sleepStats.avgQuality).toBe(4);
      expect(exported.sleepStats.totalRecords).toBe(1);
      expect(exported.habits[0].completedDays).toBe(2);
      expect(exported.habits[0].dailyChecks).toEqual([true, false, false, false, true, false, false]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('LM-021: lastWeekExportData uses snapshot completionDetail without contradictory 0/0 项 when historical tasks are cleared', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date('2026-06-17T10:00:00.000Z'));
    try {
      const db: DBData = {
        tasks: [],
        taskOccurrences: [],
        habits: [],
        habitRecords: [],
        sleepRecords: [],
        focusLogs: [],
        progressRecords: [],
        countdowns: [],
        journals: {},
        dailyStats: [],
        courses: [],
        courseExceptions: [],
        semesters: [],
        weeklyReviews: [
          {
            id: 'wr-last-week',
            startDate: '2026-06-08',
            endDate: '2026-06-14',
            content: '上周总结',
            statsSnapshot: {
              totalFocusMinutes: 300,
              completedTasks: 4,
              completionRate: 80,
            },
            createdAt: '2026-06-14T20:00:00.000Z',
            updatedAt: '2026-06-14T20:00:00.000Z',
          },
        ],
        dietRecords: [],
        waterRecords: [],
        settings: {
          general: { theme: 'emerald' },
          schedule: { startOfWeek: 1, dayStartHour: 0 },
          focus: {},
          notifications: {},
          interface: {},
        } as unknown as DBData['settings'],
      };
      (window as unknown as { electronAPI?: unknown }).electronAPI = {
        dbRead: vi.fn(async () => db),
        dbUpdate: vi.fn(async () => db),
        saveImage: vi.fn(async () => ({ canceled: false, filePath: 'out.png' })),
      };
      exportPropsSpy.mockClear();
      render(
        <AntdApp>
          <WeeklyReviewModal
            visible
            onCancel={() => undefined}
            startDate={dayjs('2026-06-15')}
            endDate={dayjs('2026-06-21')}
          />
        </AntdApp>,
      );

      fireEvent.click(await screen.findByTestId('weekly-review-export-button'));
      await waitFor(() => {
        expect(exportPropsSpy).toHaveBeenCalled();
      });
      const exported = exportPropsSpy.mock.calls[0][0] as {
        stats: { completionRate: string; completionDetail: string };
      };
      expect(exported.stats.completionRate).toBe('80%');
      expect(exported.stats.completionDetail).toContain('4 项');
      expect(exported.stats.completionDetail).not.toBe('0/0 项');
    } finally {
      vi.useRealTimers();
    }
  });
});
