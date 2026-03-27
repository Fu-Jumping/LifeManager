import React from 'react';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

const mockRecharts = () => {
  vi.doMock('recharts', () => ({
    ResponsiveContainer: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
    PieChart: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
    Pie: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
    Cell: () => <div />,
    Tooltip: () => <div />,
    Legend: () => <div />,
    LineChart: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
    Line: () => <div />,
    XAxis: () => <div />,
    YAxis: () => <div />,
    CartesianGrid: () => <div />,
    BarChart: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
    Bar: () => <div />,
    ReferenceLine: () => <div />,
  }));
};

describe('summary export lazy local imports', () => {
  afterEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    document.body.innerHTML = '';
  });

  it('renders WeeklySummaryExport without importing LegendPieChart', async () => {
    mockRecharts();
    vi.doMock('./LegendPieChart', () => {
      throw new Error('LegendPieChart should not be imported by WeeklySummaryExport');
    });
    vi.doMock('./MarkdownEditor', () => ({
      default: ({ value }: { value?: string }) => <div>{value || ''}</div>,
    }));

    const { default: WeeklySummaryExport } = await import('./WeeklySummaryExport');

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
      />,
    );

    expect(screen.getByText('本周总结')).toBeInTheDocument();
  });

  it('renders MonthlySummaryExport without importing LegendPieChart', async () => {
    mockRecharts();
    vi.doMock('./LegendPieChart', () => {
      throw new Error('LegendPieChart should not be imported by MonthlySummaryExport');
    });

    const { default: MonthlySummaryExport } = await import('./MonthlySummaryExport');

    render(
      <MonthlySummaryExport
        startDate="2026-03-01"
        endDate="2026-03-31"
        stats={{ totalFocus: 0, avgFocus: 0, completionRate: '0%' }}
        dailyFocus={[]}
        tagDistribution={[]}
        habits={[]}
      />,
    );

    expect(screen.getByText('本月总结')).toBeInTheDocument();
  });
});
