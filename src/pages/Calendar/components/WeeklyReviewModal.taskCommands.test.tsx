import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { App as AntdApp } from 'antd';
import dayjs from 'dayjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import WeeklyReviewModal from './WeeklyReviewModal';

const { setTaskCompletedMock, setProjectTaskStatusMock, softDeleteTaskMock } = vi.hoisted(() => ({
  setTaskCompletedMock: vi.fn(async () => ({ changed: true, tasks: [] })),
  setProjectTaskStatusMock: vi.fn(async () => ({ changed: true, tasks: [] })),
  softDeleteTaskMock: vi.fn(async () => ({ changed: true, tasks: [] })),
}));

vi.mock('../../../commands/tasks', () => ({
  setTaskCompleted: setTaskCompletedMock,
  softDeleteTask: softDeleteTaskMock,
}));

vi.mock('../../../commands/taskProgress', () => ({
  setProjectTaskStatus: setProjectTaskStatusMock,
}));

describe('WeeklyReviewModal task command wiring', () => {
  beforeEach(() => {
    vi.clearAllMocks();

    const db: any = {
      tasks: [
        {
          id: 'next-week-task',
          title: 'Prepare next sprint',
          status: 'todo',
          isDailyPlan: false,
          timeSpent: 0,
          planDate: '2026-03-16',
          startDate: '2026-03-16',
          createdAt: '2026-03-09T00:00:00.000Z',
          updatedAt: '2026-03-09T00:00:00.000Z',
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

  it('updates next-week task status through task command', async () => {
    render(
      <AntdApp>
        <WeeklyReviewModal
          visible
          onCancel={() => undefined}
          startDate={dayjs('2026-03-09')}
          endDate={dayjs('2026-03-15')}
        />
      </AntdApp>,
    );

    fireEvent.click((await screen.findAllByRole('tab'))[1]);
    fireEvent.click(await screen.findByTestId('weekly-review-plan-toggle-next-week-task'));

    await waitFor(() => {
      expect(setTaskCompletedMock).toHaveBeenCalledWith('next-week-task', true);
    });
  });

  it('deletes next-week task through task command', async () => {
    render(
      <AntdApp>
        <WeeklyReviewModal
          visible
          onCancel={() => undefined}
          startDate={dayjs('2026-03-09')}
          endDate={dayjs('2026-03-15')}
        />
      </AntdApp>,
    );

    fireEvent.click((await screen.findAllByRole('tab'))[1]);
    const taskTitleBtn = await screen.findByRole('button', { name: 'Prepare next sprint' });
    expect(taskTitleBtn).toHaveClass('calendar-paper-review-task-btn');

    fireEvent.click(screen.getByTestId('weekly-review-plan-delete-next-week-task'));

    const popconfirm = document.body.querySelector('.ant-popconfirm-buttons');
    expect(popconfirm).toBeTruthy();
    expect(popconfirm).toHaveTextContent(/取\s*消/);
    expect(popconfirm).toHaveTextContent(/删\s*除/);
    const confirmButton = popconfirm!.querySelector('.ant-btn-primary');
    expect(confirmButton).toBeTruthy();
    fireEvent.click(confirmButton as HTMLElement);

    await waitFor(() => {
      expect(softDeleteTaskMock).toHaveBeenCalledWith('next-week-task');
    });
  });

  it('CAL-2: routes progress project toggling in next-week plan through setProjectTaskStatus and blocks reopening 100%-reached projects', async () => {
    const db = await (window as any).electronAPI.dbRead();
    db.tasks.push(
      {
        id: 'next-week-project',
        title: '下周阶段项目',
        status: 'todo',
        isDailyPlan: false,
        timeSpent: 0,
        dateMode: 'progress',
        startDate: '2026-03-16',
        planDate: '2026-03-16',
        endDate: '2026-04-01',
        progressConfig: { type: 'count', total: 10, currentCount: 2, unit: '章' },
        projectMeta: { kind: 'stage', status: 'in_progress', manualStatus: null },
        createdAt: '2026-03-09T00:00:00.000Z',
        updatedAt: '2026-03-09T00:00:00.000Z',
      },
      {
        id: 'next-week-project-full',
        title: '已满进度下周项目',
        status: 'completed',
        isDailyPlan: false,
        timeSpent: 0,
        dateMode: 'progress',
        startDate: '2026-03-16',
        planDate: '2026-03-16',
        endDate: '2026-04-01',
        progressConfig: { type: 'count', total: 5, currentCount: 5, unit: '次' },
        projectMeta: { kind: 'stage', status: 'completed', manualStatus: null, completedAt: '2026-03-15' },
        createdAt: '2026-03-09T00:00:00.000Z',
        updatedAt: '2026-03-15T00:00:00.000Z',
      },
    );

    render(
      <AntdApp>
        <WeeklyReviewModal
          visible
          onCancel={() => undefined}
          startDate={dayjs('2026-03-09')}
          endDate={dayjs('2026-03-15')}
        />
      </AntdApp>,
    );

    fireEvent.click((await screen.findAllByRole('tab'))[1]);
    fireEvent.click(await screen.findByTestId('weekly-review-plan-toggle-next-week-project'));

    await waitFor(() => {
      expect(setProjectTaskStatusMock).toHaveBeenCalledWith(expect.objectContaining({
        taskId: 'next-week-project',
        status: 'completed',
      }));
    });
    expect(setTaskCompletedMock).not.toHaveBeenCalled();

    setProjectTaskStatusMock.mockClear();
    fireEvent.click(screen.getByTestId('weekly-review-plan-toggle-next-week-project-full'));
    expect(await screen.findByText('进度已满，如需重新开启请先调低进度或调大目标')).toBeInTheDocument();
    expect(setProjectTaskStatusMock).not.toHaveBeenCalled();
  });
});
