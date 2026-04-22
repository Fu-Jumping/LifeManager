import React from 'react';
import { render, screen } from '@testing-library/react';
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

describe('ProgressStatistics task matrix layout', () => {
  it('keeps the right-side project total single-line and right-aligned', () => {
    render(
      <ProgressStatistics
        tasks={[
          {
            id: 'project-1',
            title: '一个很长很长很长很长很长的项目标题用于压缩头部空间',
            status: 'todo',
            isDailyPlan: false,
            timeSpent: 0,
            color: '#10b981',
            dateMode: 'progress',
            startDate: '2026-03-08',
            endDate: '2026-03-21',
            createdAt: '2026-03-08T00:00:00.000Z',
            updatedAt: '2026-03-12T00:00:00.000Z',
            progressConfig: { type: 'count', total: 100, unit: '集', currentCount: 34 },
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

    expect(screen.getByText((_, node) => node?.textContent === '34 集')).toHaveStyle({
      whiteSpace: 'nowrap',
      textAlign: 'right',
    });
  });

  it('uses the task current progress display instead of raw minute history in the matrix', () => {
    render(
      <ProgressStatistics
        tasks={[
          {
            id: 'project-time-1',
            title: '小时项目',
            status: 'todo',
            isDailyPlan: false,
            timeSpent: 120,
            color: '#3b82f6',
            dateMode: 'progress',
            startDate: '2026-03-08',
            createdAt: '2026-03-08T00:00:00.000Z',
            updatedAt: '2026-03-12T00:00:00.000Z',
            progressConfig: { type: 'time', total: 10, unit: '小时' },
            projectMeta: { kind: 'continuous', status: 'in_progress' },
          },
        ]}
        records={[
          {
            id: 'record-1',
            taskId: 'project-time-1',
            date: '2026-03-12',
            unitType: 'minute',
            delta: 120,
            createdAt: '2026-03-12T00:00:00.000Z',
          },
        ]}
        dateRange={[dayjs('2026-03-01'), dayjs('2026-03-31')]}
      />,
    );

    expect(screen.getByText((_, node) => node?.textContent === '2 小时')).toBeInTheDocument();
    expect(screen.queryByText((_, node) => node?.textContent === '120 小时')).not.toBeInTheDocument();
  });
});
