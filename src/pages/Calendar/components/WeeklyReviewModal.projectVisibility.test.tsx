import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { App as AntdApp } from 'antd';
import dayjs from 'dayjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import WeeklyReviewModal from './WeeklyReviewModal';

const { exportPropsSpy, progressModalPropsSpy } = vi.hoisted(() => ({
  exportPropsSpy: vi.fn(),
  progressModalPropsSpy: vi.fn(),
}));

vi.mock('../../../components/WeeklySummaryExport', () => ({
  default: (props: any) => {
    exportPropsSpy(props);
    return <div data-testid="weekly-summary-export" />;
  },
}));

vi.mock('../../../components/ProgressTaskInfoModal', () => ({
  default: (props: any) => {
    progressModalPropsSpy(props);
    return props.open ? <div data-testid="progress-task-info-modal" /> : null;
  },
}));

vi.mock('../../../utils/exportCapture', () => ({
  captureElementToPngDataUrl: vi.fn(async () => 'data:image/png;base64,mock'),
  buildExportHtml2CanvasOptions: vi.fn(() => ({})),
  ExportTooLargeError: class ExportTooLargeErrorMock extends Error {},
}));

vi.mock('../../../utils/defaultExportPathFlow', () => ({
  runExportWithDefaultPath: vi.fn(async () => undefined),
}));

describe('WeeklyReviewModal project visibility', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    const db: any = {
      tasks: [
        {
          id: 'project-overlap',
          title: 'Overlap Project',
          status: 'completed',
          isDailyPlan: false,
          timeSpent: 0,
          dateMode: 'progress',
          startDate: '2026-03-01',
          endDate: '2026-03-20',
          createdAt: '2026-03-01T00:00:00.000Z',
          updatedAt: '2026-03-08T00:00:00.000Z',
          progressConfig: { type: 'count', total: 10, unit: '次', currentCount: 10 },
          projectMeta: {
            kind: 'stage',
            status: 'completed',
            manualStatus: null,
            completedAt: '2026-03-08',
            completionSource: 'manual',
          },
        },
        {
          id: 'project-paused',
          title: 'Paused Project',
          status: 'todo',
          isDailyPlan: false,
          timeSpent: 0,
          dateMode: 'progress',
          startDate: '2026-03-10',
          createdAt: '2026-03-10T00:00:00.000Z',
          updatedAt: '2026-03-10T00:00:00.000Z',
          progressConfig: { type: 'count', total: 10, unit: '次', currentCount: 2 },
          projectMeta: {
            kind: 'continuous',
            status: 'paused',
            manualStatus: 'paused',
          },
        },
      ],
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
      settings: undefined,
    };

    (window as any).electronAPI = {
      dbRead: vi.fn(async () => db),
      dbUpdate: vi.fn(async (key: string, value: any) => {
        db[key] = value;
        return db;
      }),
    };
  });

  it('shows overlapping in-progress/completed projects and hides paused projects', async () => {
    render(
      <AntdApp>
        <WeeklyReviewModal
          visible
          onCancel={() => undefined}
          startDate={dayjs('2026-03-16')}
          endDate={dayjs('2026-03-22')}
        />
      </AntdApp>,
    );

    expect((await screen.findAllByText('Overlap Project')).length).toBeGreaterThan(0);
    expect(screen.queryByText('Paused Project')).not.toBeInTheDocument();
  });

  it('CAL-10: forwards resolvedDayStartHour to weekly project collections, WeeklySummaryExport, and ProgressTaskInfoModal', async () => {
    // 2026-03-23 01:30 local time belongs to logical 2026-03-22 when dayStartHour=4 (Sunday of 03-16..03-22)
    const lateNightCreatedAt = new Date(2026, 2, 23, 1, 30, 0).toISOString();
    const db = await (window as any).electronAPI.dbRead();
    db.tasks.push(
      {
        id: 'project-early-morning',
        title: '凌晨新建项目',
        status: 'todo',
        isDailyPlan: false,
        timeSpent: 0,
        dateMode: 'progress',
        createdAt: lateNightCreatedAt,
        updatedAt: lateNightCreatedAt,
        progressConfig: { type: 'count', total: 10, unit: '章', currentCount: 1 },
        projectMeta: { kind: 'continuous', status: 'in_progress', manualStatus: null },
      },
      {
        id: 'next-week-proj',
        title: '下周查看详情项目',
        status: 'todo',
        isDailyPlan: false,
        timeSpent: 0,
        dateMode: 'progress',
        startDate: '2026-03-24',
        planDate: '2026-03-24',
        endDate: '2026-04-10',
        createdAt: '2026-03-16T08:00:00.000Z',
        updatedAt: '2026-03-16T08:00:00.000Z',
        progressConfig: { type: 'count', total: 10, unit: '章', currentCount: 1 },
        projectMeta: { kind: 'stage', status: 'in_progress', manualStatus: null },
      },
    );
    (window as any).electronAPI.saveImage = vi.fn(async () => ({ canceled: false, filePath: 'out.png' }));

    render(
      <AntdApp>
        <WeeklyReviewModal
          visible
          onCancel={() => undefined}
          startDate={dayjs('2026-03-16')}
          endDate={dayjs('2026-03-22')}
          dayStartHour={4}
        />
      </AntdApp>,
    );

    // 凌晨新建项目在 dayStartHour=4 下归属 2026-03-22，应出现在 03-16..03-22 的「本周相关项目」中
    expect((await screen.findAllByText('凌晨新建项目')).length).toBeGreaterThan(0);

    // 打开下周计划中的项目详情弹窗，应透传 dayStartHour=4
    fireEvent.click(screen.getAllByRole('tab')[1]);
    fireEvent.click(await screen.findByRole('button', { name: '下周查看详情项目' }));
    await screen.findByTestId('progress-task-info-modal');
    expect(progressModalPropsSpy).toHaveBeenCalledWith(expect.objectContaining({
      dayStartHour: 4,
    }));

    // 触发导出图片，WeeklySummaryExport 应收到 dayStartHour=4
    fireEvent.click(screen.getByTestId('weekly-review-export-button'));
    await waitFor(() => {
      expect(exportPropsSpy).toHaveBeenCalledWith(expect.objectContaining({
        dayStartHour: 4,
      }));
    });
  });

  it('T09-09: aligns lastWeekExportData header metrics with dailyFocus sum when live records exist after snapshot', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date('2026-03-18T10:00:00.000Z')); // 当前真实本周 2026-03-16 ~ 2026-03-22（周三，导出按钮为导出上周总结）
    try {
      const db = await (window as any).electronAPI.dbRead();
      db.weeklyReviews = [
        {
          id: 'lw-review',
          startDate: '2026-03-09',
          endDate: '2026-03-15',
          content: '上周总结',
          statsSnapshot: {
            totalFocusMinutes: 60,
            completedTasks: 0,
            completionRate: 0,
          },
          createdAt: '2026-03-15T20:00:00.000Z',
          updatedAt: '2026-03-15T20:00:00.000Z',
          deletedAt: null,
        },
      ];
      db.focusLogs = [
        {
          id: 'lw-log-1',
          date: '2026-03-10',
          startTime: '09:00',
          duration: 60,
          tag: '学习',
        },
        {
          id: 'lw-log-2',
          date: '2026-03-12',
          startTime: '14:00',
          duration: 90,
          tag: '学习',
        },
      ];
      db.tasks = [
        {
          id: 'lw-task-1',
          title: '补标完成任务',
          status: 'completed',
          isDailyPlan: false,
          timeSpent: 0,
          dateMode: 'single',
          startDate: '2026-03-11',
          planDate: '2026-03-11',
          createdAt: '2026-03-09T00:00:00.000Z',
          updatedAt: '2026-03-12T00:00:00.000Z',
        },
      ];
      (window as any).electronAPI.saveImage = vi.fn(async () => ({ canceled: false, filePath: 'out.png' }));

      render(
        <AntdApp>
          <WeeklyReviewModal
            visible
            onCancel={() => undefined}
            startDate={dayjs('2026-03-16')}
            endDate={dayjs('2026-03-22')}
          />
        </AntdApp>,
      );

      const exportBtn = await screen.findByTestId('weekly-review-export-button');
      expect(exportBtn).toHaveTextContent('导出上周总结');
      fireEvent.click(exportBtn);

      await waitFor(() => {
        expect(exportPropsSpy).toHaveBeenCalled();
      });
      const exported = exportPropsSpy.mock.calls[0][0];
      const dailySum = exported.dailyFocus.reduce((sum: number, item: { value: number }) => sum + item.value, 0);
      expect(dailySum).toBe(150);
      expect(exported.stats.totalFocus).toBe(150);
      expect(exported.stats.completionRate).toBe('100%');
    } finally {
      vi.useRealTimers();
    }
  });
});
