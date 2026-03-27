import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import dayjs from 'dayjs';

vi.mock('recharts', () => ({
  ResponsiveContainer: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  AreaChart: () => <div />,
  Area: () => <div />,
}));

vi.mock('../../../../components/Heatmap/GitHubHeatmap', () => ({
  default: () => <div>heatmap</div>,
}));

describe('ProgressStatistics lazy modal loading', () => {
  afterEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    document.body.innerHTML = '';
  });

  it('renders without importing task detail dialogs before they are requested', async () => {
    vi.doMock('../../../../components/ProgressTaskInfoModal', () => {
      throw new Error(
        'ProgressTaskInfoModal should not be imported during initial render',
      );
    });
    vi.doMock('../../../../components/TaskEditModal', () => {
      throw new Error(
        'TaskEditModal should not be imported during initial render',
      );
    });

    const { default: ProgressStatistics } = await import('./ProgressStatistics');

    render(
      <ProgressStatistics
        tasks={[
          {
            id: 'project-1',
            title: '训练计划',
            status: 'todo',
            isDailyPlan: false,
            timeSpent: 0,
            color: '#10b981',
            dateMode: 'progress',
            startDate: '2026-03-08',
            endDate: '2026-03-21',
            createdAt: '2026-03-08T00:00:00.000Z',
            updatedAt: '2026-03-12T00:00:00.000Z',
            progressConfig: { type: 'count', total: 100, unit: '次', currentCount: 34 },
            projectMeta: { kind: 'stage', status: 'in_progress' },
          },
        ]}
        records={[
          {
            id: 'record-1',
            taskId: 'project-1',
            date: '2026-03-12',
            unitType: 'count',
            delta: 34,
            createdAt: '2026-03-12T00:00:00.000Z',
          },
        ]}
        dateRange={[dayjs('2026-03-01'), dayjs('2026-03-31')]}
      />,
    );

    expect(await screen.findByText('任务矩阵')).toBeInTheDocument();
  });
});
