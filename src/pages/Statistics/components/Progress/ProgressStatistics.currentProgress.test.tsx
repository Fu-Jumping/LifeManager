import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import dayjs from 'dayjs';
import { describe, expect, it, vi } from 'vitest';
import ProgressStatistics from './ProgressStatistics';

vi.mock('recharts', () => ({
  ResponsiveContainer: ({ children }: any) => <div>{children}</div>,
  AreaChart: () => <div />,
  Area: () => <div />,
}));

vi.mock('../../../../components/Heatmap/GitHubHeatmap', () => ({
  default: () => <div>heatmap</div>,
}));

vi.mock('../../../../components/ProgressTaskInfoModal', () => ({
  default: () => null,
}));

vi.mock('../../../../components/TaskEditModal', () => ({
  default: () => null,
}));

describe('ProgressStatistics current progress semantics', () => {
  it('shows the live task progress in the matrix instead of deriving it from history records', () => {
    render(
      <ProgressStatistics
        tasks={[
          {
            id: 'project-1',
            title: 'Live progress task',
            status: 'todo',
            isDailyPlan: false,
            timeSpent: 0,
            color: '#10b981',
            dateMode: 'progress',
            startDate: '2026-03-08',
            endDate: '2026-03-21',
            createdAt: '2026-03-08T00:00:00.000Z',
            updatedAt: '2026-03-12T00:00:00.000Z',
            progressConfig: { type: 'count', total: 10, unit: '次', currentCount: 7 },
            projectMeta: { kind: 'stage', status: 'in_progress' },
          },
        ]}
        records={[
          {
            id: 'record-1',
            taskId: 'project-1',
            date: '2026-03-12',
            unitType: 'count',
            delta: 4,
            createdAt: '2026-03-12T00:00:00.000Z',
          },
        ]}
        dateRange={[dayjs('2026-03-01'), dayjs('2026-03-31')]}
      />,
    );

    expect(screen.getByText('7 次')).toBeInTheDocument();
    expect(screen.queryByText('4 次')).not.toBeInTheDocument();
  });

  it('shows the selected task current total in the KPI card instead of raw history deltas', async () => {
    render(
      <ProgressStatistics
        tasks={[
          {
            id: 'project-1',
            title: 'Live progress task',
            status: 'todo',
            isDailyPlan: false,
            timeSpent: 0,
            color: '#10b981',
            dateMode: 'progress',
            startDate: '2026-03-08',
            endDate: '2026-03-21',
            createdAt: '2026-03-08T00:00:00.000Z',
            updatedAt: '2026-03-12T00:00:00.000Z',
            progressConfig: { type: 'count', total: 10, unit: '次', currentCount: 7 },
            projectMeta: { kind: 'stage', status: 'in_progress' },
          },
        ]}
        records={[
          {
            id: 'record-1',
            taskId: 'project-1',
            date: '2026-03-12',
            unitType: 'count',
            delta: 4,
            createdAt: '2026-03-12T00:00:00.000Z',
          },
        ]}
        dateRange={[dayjs('2026-03-01'), dayjs('2026-03-31')]}
      />,
    );

    fireEvent.mouseDown(screen.getAllByRole('combobox')[0]);
    const taskOptions = await screen.findAllByText('Live progress task');
    fireEvent.click(taskOptions[taskOptions.length - 1]);

    expect(screen.getAllByText('7').length).toBeGreaterThan(0);
    expect(screen.queryByText('4')).not.toBeInTheDocument();
  });
});
