import React from 'react';
import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import RangeSummaryExport from './RangeSummaryExport';

const captured = {
  pieProps: [] as Record<string, any>[],
  cellProps: [] as Record<string, any>[],
  lineProps: [] as Record<string, any>[],
  gridProps: [] as Record<string, any>[],
};

vi.mock('recharts', () => ({
  ResponsiveContainer: ({ children }: any) => <div>{children}</div>,
  PieChart: ({ children }: any) => <div>{children}</div>,
  Pie: (props: any) => {
    captured.pieProps.push(props);
    return <div>{props.children}</div>;
  },
  Cell: (props: any) => {
    captured.cellProps.push(props);
    return <div />;
  },
  Tooltip: () => <div />,
  Legend: () => <div />,
  LineChart: ({ children }: any) => <div>{children}</div>,
  Line: (props: any) => {
    captured.lineProps.push(props);
    return <div />;
  },
  XAxis: () => <div />,
  YAxis: () => <div />,
  CartesianGrid: (props: any) => {
    captured.gridProps.push(props);
    return <div />;
  },
  BarChart: ({ children }: any) => <div>{children}</div>,
  Bar: () => <div />,
  ReferenceLine: () => <div />,
}));

describe('RangeSummaryExport', () => {
  beforeEach(() => {
    captured.pieProps = [];
    captured.cellProps = [];
    captured.lineProps = [];
    captured.gridProps = [];
  });

  it('uses neutral range wording instead of weekly or monthly copy', () => {
    render(
      <RangeSummaryExport
        startDate="2026-04-01"
        endDate="2026-04-10"
        stats={{ totalFocus: 120, avgFocus: 12, completionRate: '50%' }}
        dailyFocus={[]}
        tagDistribution={[]}
        habits={[]}
        progressTasks={[]}
      />,
    );

    expect(screen.getByText('区间总结')).toBeInTheDocument();
    expect(screen.getByText('2026-04-01 ~ 2026-04-10')).toBeInTheDocument();
    expect(screen.queryByText('本周总结')).not.toBeInTheDocument();
    expect(screen.queryByText('本月总结')).not.toBeInTheDocument();
    expect(screen.queryByText('下周计划')).not.toBeInTheDocument();
  });

  it('disables chart animation in export mode', () => {
    render(
      <RangeSummaryExport
        startDate="2026-04-01"
        endDate="2026-04-10"
        stats={{ totalFocus: 300, avgFocus: 30, completionRate: '60%' }}
        dailyFocus={[
          { date: '2026-04-01', value: 30, label: '2026-04-01' },
          { date: '2026-04-02', value: 40, label: '2026-04-02' },
        ]}
        tagDistribution={[
          { name: '深度工作', value: 180 },
          { name: '复习', value: 120 },
        ]}
        habits={[]}
        progressTasks={[]}
      />,
    );

    expect(captured.pieProps).not.toHaveLength(0);
    expect(captured.lineProps).not.toHaveLength(0);
    expect(captured.pieProps.every((props) => props.isAnimationActive === false)).toBe(true);
    expect(captured.lineProps.every((props) => props.isAnimationActive === false)).toBe(true);
  });

  it('keeps chart colors light while preserving accent theme metadata', () => {
    render(
      <RangeSummaryExport
        startDate="2026-04-01"
        endDate="2026-04-10"
        stats={{ totalFocus: 300, avgFocus: 30, completionRate: '60%' }}
        dailyFocus={[{ date: '2026-04-01', value: 30, label: '2026-04-01' }]}
        tagDistribution={[{ name: '深度工作', value: 180 }]}
        habits={[]}
        progressTasks={[]}
        theme="sunset"
      />,
    );

    expect(screen.getByTestId('range-summary-export')).toHaveAttribute('data-theme', 'sunset');
    expect(captured.cellProps.at(0)?.fill).toBe('#0EA5E9');
    expect(captured.gridProps.at(0)?.stroke).toBe('#E5E7EB');
  });
});
