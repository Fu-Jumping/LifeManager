import React from 'react';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { describe, expect, it } from 'vitest';
import MonthlySummaryExport from './MonthlySummaryExport';
import { ThemeContext, type ThemeContextType } from '../context/ThemeContext';
import { getExportPalette } from './summary-export/exportThemeTokens';

describe('MonthlySummaryExport', () => {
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

  it('renders calendar heatmap, area trend, themed donut and dark mode palette from ThemeContext', () => {
    const darkThemeContext: ThemeContextType = {
      currentTheme: 'soil',
      resolvedTheme: 'soil',
      isDarkMode: true,
      userTheme: 'soil',
      colorModePref: 'dark',
      resolvedColorMode: 'dark',
      themeAccent: 'soil',
      themeTimeAuto: false,
      tempColorOverride: null,
      setAppearanceMode: async () => undefined,
      setThemeAccent: async () => undefined,
      setThemeTimeAuto: async () => undefined,
      toggleTempColorMode: async () => ({ mode: 'dark', message: '', isTempOverride: false }),
    };

    const { container } = render(
      <ThemeContext.Provider value={darkThemeContext}>
        <MonthlySummaryExport
          startDate="2026-03-01"
          endDate="2026-03-31"
          stats={{ totalFocus: 800, avgFocus: 26, completionRate: '75%', completionDetail: '15/20 项' }}
          dailyFocus={[
            { date: '2026-03-01', value: 120, label: '03-01' },
            { date: '2026-03-02', value: 240, label: '03-02' },
          ]}
          tagDistribution={[
            { name: '深度工作', value: 500 },
            { name: '复习', value: 300 },
          ]}
          habits={[{ id: 'mh-1', title: '早起温水', completedDays: 20, totalDays: 31, goal: 1, unit: '次' }]}
        />
      </ThemeContext.Provider>,
    );

    const root = document.getElementById('monthly-summary-export')!;
    expect(root).toHaveAttribute('data-theme', 'soil');
    expect(root).toHaveAttribute('data-color-mode', 'dark');
    expect(root).toHaveStyle({ width: '1080px' });
    expect(screen.getByTestId('export-calendar-heatmap')).toBeInTheDocument();
    expect(screen.getByText('习惯月度坚持度')).toBeInTheDocument();
    expect(screen.getByText('20 / 31 天 · 65%')).toBeInTheDocument();
    const expectedPalette = getExportPalette('soil', 'dark');
    expect(container.querySelector('[data-chart-fill]')).toHaveAttribute('data-chart-fill', expectedPalette.chartColors[0]);
  });

  it('does not mutate tagDistribution, renders empty chart fallbacks, and uses Chinese footer timestamp', () => {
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
    expect(screen.getByText('青竹')).toBeInTheDocument();
    expect(screen.getByText(/导出时间 \d{4}-\d{2}-\d{2} \d{2}:\d{2}/)).toBeInTheDocument();
    expect(screen.queryByText(/Generated on/)).not.toBeInTheDocument();
    expect(screen.getByAltText('青竹')).toHaveAttribute('crossorigin', 'anonymous');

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

    expect(screen.getByText('暂无趋势数据')).toBeInTheDocument();
    expect(screen.getByText('暂无数据')).toBeInTheDocument();
  });

  it('LM-023: uses dueDays denominator for habit completion rates and shows 无到期日 when dueDays is 0', () => {
    render(
      <MonthlySummaryExport
        startDate="2026-03-01"
        endDate="2026-03-31"
        stats={{ totalFocus: 60, avgFocus: 2, completionRate: '50%' }}
        dailyFocus={[{ date: '2026-03-01', value: 60, label: '03-01' }]}
        tagDistribution={[]}
        habits={[
          { id: 'h-weekly', title: '每周复盘', completedDays: 4, dueDays: 4, totalDays: 31, goal: 1, unit: '次' },
          { id: 'h-zero', title: '暂停新习惯', completedDays: 0, dueDays: 0, totalDays: 31, goal: 1, unit: '次' },
        ]}
      />,
    );

    expect(screen.getByText('4 / 4 天 · 100%')).toBeInTheDocument();
    expect(screen.getByText('无到期日')).toBeInTheDocument();
  });

  it('DC-05 & DC-12: shows 暂无评分 for unrated sleep and accurate project count without hard-coding 活跃项目', () => {
    render(
      <MonthlySummaryExport
        startDate="2026-03-01"
        endDate="2026-03-31"
        logicalToday="2026-03-31"
        stats={{ totalFocus: 120, avgFocus: 4, completionRate: '50%' }}
        dailyFocus={[{ date: '2026-03-01', value: 120, label: '03-01' }]}
        tagDistribution={[]}
        habits={[]}
        sleepStats={{ avgDuration: 460, avgQuality: 0, totalRecords: 5 }}
        progressTasks={[
          {
            id: 'm-done',
            title: '已完成月度项目',
            status: 'completed',
            isDailyPlan: false,
            timeSpent: 0,
            dateMode: 'progress',
            startDate: '2026-03-01',
            endDate: '2026-03-20',
            createdAt: '2026-03-01T00:00:00.000Z',
            updatedAt: '2026-03-20T00:00:00.000Z',
            progressConfig: { type: 'count', total: 10, unit: '章', currentCount: 10 },
            projectMeta: { kind: 'stage', status: 'completed', completedAt: '2026-03-20' },
          },
          {
            id: 'm-paused',
            title: '搁置中项目',
            status: 'todo',
            isDailyPlan: false,
            timeSpent: 0,
            dateMode: 'progress',
            startDate: '2026-03-01',
            endDate: '2026-03-31',
            createdAt: '2026-03-01T00:00:00.000Z',
            updatedAt: '2026-03-10T00:00:00.000Z',
            progressConfig: { type: 'count', total: 10, unit: '章', currentCount: 3 },
            projectMeta: { kind: 'stage', status: 'paused', manualStatus: 'paused' },
          },
        ]}
      />,
    );

    expect(screen.getByText('暂无评分')).toBeInTheDocument();
    expect(screen.queryByText(/0\.0 分/)).not.toBeInTheDocument();
    expect(screen.getByText('共 2 个项目')).toBeInTheDocument();
    expect(screen.queryByText(/活跃项目/)).not.toBeInTheDocument();
  });
});
