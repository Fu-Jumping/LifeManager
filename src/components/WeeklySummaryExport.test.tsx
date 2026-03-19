import React from 'react';
import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import WeeklySummaryExport from './WeeklySummaryExport';

const captured = {
  pieProps: [] as Record<string, any>[],
  lineProps: [] as Record<string, any>[],
};

vi.mock('recharts', () => ({
  ResponsiveContainer: ({ children }: any) => <div>{children}</div>,
  PieChart: ({ children }: any) => <div>{children}</div>,
  Pie: (props: any) => {
    captured.pieProps.push(props);
    return <div>{props.children}</div>;
  },
  Cell: () => <div />,
  Tooltip: () => <div />,
  Legend: () => <div />,
  LineChart: ({ children }: any) => <div>{children}</div>,
  Line: (props: any) => {
    captured.lineProps.push(props);
    return <div />;
  },
  XAxis: () => <div />,
  YAxis: () => <div />,
  CartesianGrid: () => <div />,
  BarChart: ({ children }: any) => <div>{children}</div>,
  Bar: () => <div />,
  ReferenceLine: () => <div />,
}));

vi.mock('./MarkdownEditor', () => ({
  default: ({ value }: { value?: string }) => <div>{value || ''}</div>,
}));

describe('WeeklySummaryExport', () => {
  beforeEach(() => {
    captured.pieProps = [];
    captured.lineProps = [];
  });

  it('renders project date summary instead of project kind and status on weekly export cards', () => {
    render(
      <WeeklySummaryExport
        startDate="2026-03-10"
        endDate="2026-03-16"
        stats={{ totalFocus: 0, avgFocus: 0, completionRate: '0%' }}
        dailyFocus={[]}
        tagDistribution={[]}
        habits={[]}
        reviewContent=""
        nextWeekPlan=""
        progressTasks={[
          {
            id: 'project-1',
            title: 'HTML、CSS',
            status: 'todo',
            isDailyPlan: false,
            timeSpent: 0,
            dateMode: 'progress',
            startDate: '2026-03-08',
            endDate: '2026-03-21',
            createdAt: '2026-03-08T00:00:00.000Z',
            updatedAt: '2026-03-12T00:00:00.000Z',
            progressConfig: { type: 'count', total: 100, unit: '集', currentCount: 34 },
            projectMeta: { kind: 'stage', status: 'in_progress' },
          },
        ]}
      />,
    );

    expect(screen.getByText('2026-03-08 ~ 2026-03-21')).toBeInTheDocument();
    expect(screen.queryByText(/阶段型项目/)).not.toBeInTheDocument();
    expect(screen.queryByText(/^进行中$/)).not.toBeInTheDocument();
  });

  it('disables animation for exported charts', () => {
    render(
      <WeeklySummaryExport
        startDate="2026-03-10"
        endDate="2026-03-16"
        stats={{ totalFocus: 120, avgFocus: 20, completionRate: '60%' }}
        dailyFocus={[
          { date: '2026-03-10', value: 30, label: '周一' },
          { date: '2026-03-11', value: 20, label: '周二' },
        ]}
        tagDistribution={[
          { name: '深度工作', value: 80 },
          { name: '复习', value: 40 },
        ]}
        habits={[]}
        reviewContent=""
        nextWeekPlan=""
        progressTasks={[
          {
            id: 'project-2',
            title: '算法训练',
            status: 'todo',
            isDailyPlan: false,
            timeSpent: 0,
            dateMode: 'progress',
            startDate: '2026-03-08',
            endDate: '2026-03-21',
            createdAt: '2026-03-08T00:00:00.000Z',
            updatedAt: '2026-03-12T00:00:00.000Z',
            progressConfig: { type: 'count', total: 100, unit: '题', currentCount: 34 },
            projectMeta: { kind: 'stage', status: 'in_progress' },
            trend: [5, 8, 13, 21],
          },
        ]}
      />,
    );

    expect(captured.pieProps).not.toHaveLength(0);
    expect(captured.lineProps).not.toHaveLength(0);
    expect(captured.pieProps.every((props) => props.isAnimationActive === false)).toBe(true);
    expect(captured.lineProps.every((props) => props.isAnimationActive === false)).toBe(true);
  });
});
