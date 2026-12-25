import React from 'react';
import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import MonthlySummaryExport from './MonthlySummaryExport';
import { ThemeContext, type ThemeContextType } from '../context/ThemeContext';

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

describe('MonthlySummaryExport', () => {
  beforeEach(() => {
    captured.pieProps = [];
    captured.cellProps = [];
    captured.lineProps = [];
    captured.gridProps = [];
  });

  it('renders project date summary instead of project kind and status on monthly export cards', () => {
    render(
      <MonthlySummaryExport
        startDate="2026-03-01"
        endDate="2026-03-31"
        stats={{ totalFocus: 0, avgFocus: 0, completionRate: '0%' }}
        dailyFocus={[]}
        tagDistribution={[]}
        habits={[]}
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
      <MonthlySummaryExport
        startDate="2026-03-01"
        endDate="2026-03-31"
        stats={{ totalFocus: 800, avgFocus: 26, completionRate: '75%' }}
        dailyFocus={[
          { date: '2026-03-01', value: 30, label: '03-01' },
          { date: '2026-03-02', value: 40, label: '03-02' },
        ]}
        tagDistribution={[
          { name: '深度工作', value: 300 },
          { name: '复习', value: 200 },
        ]}
        habits={[]}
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

  it('keeps chart colors light while preserving accent theme metadata', () => {
    render(
      <MonthlySummaryExport
        startDate="2026-03-01"
        endDate="2026-03-31"
        stats={{ totalFocus: 800, avgFocus: 26, completionRate: '75%' }}
        dailyFocus={[{ date: '2026-03-01', value: 30, label: '03-01' }]}
        tagDistribution={[{ name: '深度工作', value: 300 }]}
        habits={[]}
        theme="sunset"
      />,
    );

    expect(document.getElementById('monthly-summary-export')).toHaveAttribute('data-theme', 'sunset');
    expect(captured.cellProps.at(0)?.fill).toBe('#0EA5E9');
    expect(captured.gridProps.at(0)?.stroke).toBe('#E5E7EB');
  });

  it('preserves task borderLeft color and uses adaptive paper divider stroke in dark mode', () => {
    const darkThemeContext: ThemeContextType = {
      currentTheme: 'emerald',
      resolvedTheme: 'emerald',
      isDarkMode: true,
      userTheme: 'emerald',
      colorModePref: 'dark',
      resolvedColorMode: 'dark',
      themeAccent: 'emerald',
      themeTimeAuto: false,
      tempColorOverride: null,
      setAppearanceMode: async () => undefined,
      setThemeAccent: async () => undefined,
      setThemeTimeAuto: async () => undefined,
      toggleTempColorMode: async () => ({ mode: 'dark', message: '', isTempOverride: false }),
    };

    render(
      <ThemeContext.Provider value={darkThemeContext}>
        <MonthlySummaryExport
          startDate="2026-03-01"
          endDate="2026-03-31"
          stats={{ totalFocus: 120, avgFocus: 4, completionRate: '60%' }}
          dailyFocus={[{ date: '2026-03-01', value: 30, label: '03-01' }]}
          tagDistribution={[]}
          habits={[]}
          progressTasks={[
            {
              id: 'project-color',
              title: '月度彩色边框项目',
              status: 'todo',
              isDailyPlan: false,
              timeSpent: 0,
              color: '#123456',
              dateMode: 'progress',
              startDate: '2026-03-08',
              endDate: '2026-03-21',
              createdAt: '2026-03-08T00:00:00.000Z',
              updatedAt: '2026-03-12T00:00:00.000Z',
              progressConfig: { type: 'count', total: 10, unit: '次', currentCount: 3 },
            },
          ]}
        />
      </ThemeContext.Provider>,
    );

    const titleNode = screen.getByText('月度彩色边框项目');
    const cardNode = titleNode.parentElement?.parentElement?.parentElement as HTMLElement;
    expect(cardNode.style.borderLeftColor).toBe('rgb(18, 52, 86)');
    expect(captured.gridProps.at(0)?.stroke).toBe('var(--lm-paper-line)');
  });

  it('does not mutate tagDistribution, renders empty chart fallbacks for zero/empty series, and sets crossOrigin + Chinese footer', () => {
    const originalTags = [
      { name: '短标签', value: 15 },
      { name: '长标签', value: 45 },
    ];
    const snapshot = originalTags.map((item) => ({ ...item }));

    const { rerender } = render(
      <MonthlySummaryExport
        startDate="2026-03-01"
        endDate="2026-03-31"
        stats={{ totalFocus: 60, avgFocus: 2, completionRate: '50%' }}
        dailyFocus={[{ date: '2026-03-01', value: 60, label: '03-01' }]}
        tagDistribution={originalTags}
        habits={[]}
      />,
    );

    expect(originalTags).toEqual(snapshot);
    expect(captured.pieProps[0].data.map((d: any) => d.name)).toEqual(['长标签', '短标签']);
    expect(screen.getByText('LifeManager')).toBeInTheDocument();
    expect(screen.queryByText(/LifeManager Botanical/)).not.toBeInTheDocument();
    expect(screen.getByText(/生成于/)).toBeInTheDocument();
    expect(screen.queryByText(/Generated on/)).not.toBeInTheDocument();
    const brandIcon = screen.getByTestId('monthly-summary-export-brand-icon');
    expect(brandIcon.tagName.toLowerCase()).toBe('svg');
    expect(document.getElementById('monthly-summary-export')?.querySelector('img[crossorigin]')).toBeNull();

    captured.pieProps = [];
    captured.lineProps = [];
    rerender(
      <MonthlySummaryExport
        startDate="2026-03-01"
        endDate="2026-03-31"
        stats={{ totalFocus: 0, avgFocus: 0, completionRate: '0%' }}
        dailyFocus={[{ date: '2026-03-01', value: 0, label: '03-01' }]}
        tagDistribution={[{ name: '零值标签', value: 0 }]}
        habits={[]}
      />,
    );

    expect(captured.lineProps).toHaveLength(0);
    expect(captured.pieProps).toHaveLength(0);
    expect(screen.getByText('暂无趋势数据')).toBeInTheDocument();
    expect(screen.getByText('暂无数据')).toBeInTheDocument();
  });
});
