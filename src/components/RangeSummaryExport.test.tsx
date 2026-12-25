import React from 'react';
import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import RangeSummaryExport from './RangeSummaryExport';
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

  it('renders cross-year subtitle, sleep influence, task borderLeft color and dark mode grid stroke', () => {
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
        <RangeSummaryExport
          startDate="2025-12-20"
          endDate="2026-01-10"
          stats={{ totalFocus: 300, avgFocus: 14, completionRate: '60%' }}
          dailyFocus={[{ date: '2025-12-20', value: 30, label: '2025-12-20' }]}
          tagDistribution={[]}
          habits={[]}
          sleepStats={{
            avgDuration: 450,
            avgQuality: 4.2,
            totalRecords: 6,
            influence: {
              positive: [{ name: '运动', impact: 12.5 }],
              negative: [{ name: '咖啡因', impact: -8.3 }],
            },
          }}
          progressTasks={[
            {
              id: 'project-color',
              title: '跨年彩色边框项目',
              status: 'todo',
              isDailyPlan: false,
              timeSpent: 0,
              color: '#123456',
              dateMode: 'progress',
              startDate: '2025-12-20',
              endDate: '2026-01-10',
              createdAt: '2025-12-20T00:00:00.000Z',
              updatedAt: '2026-01-10T00:00:00.000Z',
              progressConfig: { type: 'count', total: 10, unit: '次', currentCount: 4 },
            },
          ]}
        />
      </ThemeContext.Provider>,
    );

    expect(screen.getByText('2025 - 2026')).toBeInTheDocument();
    expect(screen.getByText('睡眠影响因素')).toBeInTheDocument();
    expect(screen.getByText('运动')).toBeInTheDocument();
    expect(screen.getByText('+12.5%')).toBeInTheDocument();
    expect(screen.getByText('咖啡因')).toBeInTheDocument();
    expect(screen.getByText('-8.3%')).toBeInTheDocument();

    const titleNode = screen.getByText('跨年彩色边框项目');
    const cardNode = titleNode.parentElement?.parentElement?.parentElement as HTMLElement;
    expect(cardNode.style.borderLeftColor).toBe('rgb(18, 52, 86)');
    expect(captured.gridProps.at(0)?.stroke).toBe('var(--lm-paper-line)');
    expect(screen.getByText('+12.5%').style.color).toBe('var(--lm-paper-accent-strong)');
    expect(screen.getByText('-8.3%').style.color).toBe('var(--lm-paper-danger)');
  });

  it('copy-sorts tagDistribution, handles zero/empty series fallbacks, and uses inline SVG LifeManager footer without crossOrigin img', () => {
    const originalTags = [
      { name: '短标签', value: 20 },
      { name: '长标签', value: 80 },
    ];
    const snapshot = originalTags.map((item) => ({ ...item }));

    const { rerender } = render(
      <RangeSummaryExport
        startDate="2026-04-01"
        endDate="2026-04-10"
        stats={{ totalFocus: 100, avgFocus: 10, completionRate: '80%' }}
        dailyFocus={[{ date: '2026-04-01', value: 100, label: '2026-04-01' }]}
        tagDistribution={originalTags}
        habits={[]}
        progressTasks={[]}
      />,
    );

    expect(originalTags).toEqual(snapshot);
    expect(captured.pieProps[0].data.map((d: any) => d.name)).toEqual(['长标签', '短标签']);
    expect(screen.getByText('LifeManager')).toBeInTheDocument();
    expect(screen.queryByText(/LifeManager Botanical/)).not.toBeInTheDocument();
    expect(screen.getByText(/生成于/)).toBeInTheDocument();
    expect(screen.queryByText(/Generated on/)).not.toBeInTheDocument();
    const brandIcon = screen.getByTestId('range-summary-export-brand-icon');
    expect(brandIcon.tagName.toLowerCase()).toBe('svg');
    expect(screen.getByTestId('range-summary-export').querySelector('img[crossorigin]')).toBeNull();

    captured.pieProps = [];
    captured.lineProps = [];
    rerender(
      <RangeSummaryExport
        startDate="2026-04-01"
        endDate="2026-04-10"
        stats={{ totalFocus: 0, avgFocus: 0, completionRate: '0%' }}
        dailyFocus={[{ date: '2026-04-01', value: 0, label: '2026-04-01' }]}
        tagDistribution={[{ name: '零值标签', value: 0 }]}
        habits={[]}
        progressTasks={[]}
      />,
    );

    expect(captured.lineProps).toHaveLength(0);
    expect(captured.pieProps).toHaveLength(0);
    expect(screen.getByText('暂无趋势数据')).toBeInTheDocument();
    expect(screen.getByText('暂无数据')).toBeInTheDocument();
  });

  it('T12-05: renders paused and not_started projects and clamps day-progress calculation to min(endDate, logicalToday)', () => {
    render(
      <RangeSummaryExport
        startDate="2026-01-01"
        endDate="2026-12-31"
        logicalToday="2026-06-15"
        stats={{ totalFocus: 0, avgFocus: 0, completionRate: '0%' }}
        dailyFocus={[]}
        tagDistribution={[]}
        habits={[]}
        progressTasks={[
          {
            id: 'proj-paused',
            title: '搁置中项目',
            status: 'todo',
            isDailyPlan: false,
            timeSpent: 0,
            dateMode: 'progress',
            startDate: '2026-01-01',
            endDate: '2026-12-31',
            createdAt: '2026-01-01T00:00:00.000Z',
            updatedAt: '2026-03-01T00:00:00.000Z',
            progressConfig: { type: 'count', total: 10, unit: '章', currentCount: 3 },
            projectMeta: { kind: 'stage', status: 'paused', manualStatus: 'paused' },
          },
          {
            id: 'proj-future-day',
            title: '下半年按天项目',
            status: 'todo',
            isDailyPlan: false,
            timeSpent: 0,
            dateMode: 'progress',
            startDate: '2026-09-01',
            endDate: '2026-12-31',
            createdAt: '2026-01-01T00:00:00.000Z',
            updatedAt: '2026-01-01T00:00:00.000Z',
            progressConfig: { type: 'count', total: 100, unit: '天', currentCount: 120 },
            projectMeta: { kind: 'stage', status: 'not_started' },
          },
          {
            id: 'proj-midyear-day',
            title: '全年按天打卡',
            status: 'todo',
            isDailyPlan: false,
            timeSpent: 0,
            dateMode: 'progress',
            startDate: '2026-06-01',
            endDate: '2026-12-31',
            createdAt: '2026-06-01T00:00:00.000Z',
            updatedAt: '2026-06-15T00:00:00.000Z',
            progressConfig: { type: 'count', total: 100, unit: '天', currentCount: 50 },
            projectMeta: { kind: 'stage', status: 'in_progress' },
          },
        ]}
      />,
    );

    const pausedCard = screen.getByText('搁置中项目').closest('[data-project-status]');
    expect(pausedCard).toHaveAttribute('data-project-status', 'paused');
    expect(screen.getByText('3 / 10 章')).toBeInTheDocument();

    // Future project relative to logicalToday 2026-06-15 must stay at 0% (not clamped to 2026-12-31)
    const futureCard = screen.getByText('下半年按天项目').closest('[data-project-status]');
    expect(futureCard).toHaveAttribute('data-project-status', 'not_started');
    expect(screen.getByText('0 / 100 天')).toBeInTheDocument();

    // Mid-year day project starting 2026-06-01 evaluated at logicalToday 2026-06-15 has 15 days max, not 50
    expect(screen.getByText('15 / 100 天')).toBeInTheDocument();
  });

  it('T12-09: enables dot on Line chart for single-day exports and disables dot when multiple points exist', () => {
    const { rerender } = render(
      <RangeSummaryExport
        startDate="2026-04-01"
        endDate="2026-04-01"
        stats={{ totalFocus: 45, avgFocus: 45, completionRate: '100%' }}
        dailyFocus={[{ date: '2026-04-01', value: 45, label: '2026-04-01' }]}
        tagDistribution={[]}
        habits={[]}
        progressTasks={[]}
      />,
    );

    expect(captured.lineProps.at(-1)?.dot).toBeTruthy();

    captured.lineProps = [];
    rerender(
      <RangeSummaryExport
        startDate="2026-04-01"
        endDate="2026-04-02"
        stats={{ totalFocus: 90, avgFocus: 45, completionRate: '100%' }}
        dailyFocus={[
          { date: '2026-04-01', value: 45, label: '2026-04-01' },
          { date: '2026-04-02', value: 45, label: '2026-04-02' },
        ]}
        tagDistribution={[]}
        habits={[]}
        progressTasks={[]}
      />,
    );

    expect(captured.lineProps.at(-1)?.dot).toBe(false);
  });
});
