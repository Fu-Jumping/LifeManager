import React from 'react';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { describe, expect, it } from 'vitest';

import RangeSummaryExport from './RangeSummaryExport';
import { ThemeContext, type ThemeContextType } from '../context/ThemeContext';

describe('RangeSummaryExport', () => {
  it('uses neutral range wording and auto-switches between weekly (<=14d) and monthly (>14d) layouts', () => {
    const { rerender } = render(
      <RangeSummaryExport
        startDate="2026-04-01"
        endDate="2026-04-08"
        stats={{ totalFocus: 120, avgFocus: 15, completionRate: '50%' }}
        dailyFocus={[]}
        tagDistribution={[]}
        habits={[]}
        progressTasks={[]}
      />,
    );

    expect(screen.getByText('区间总结')).toBeInTheDocument();
    expect(screen.getByTestId('range-summary-export')).toHaveAttribute('data-range-layout', 'weekly');
    expect(screen.queryByText('本周总结')).not.toBeInTheDocument();
    expect(screen.queryByText('本月总结')).not.toBeInTheDocument();
    expect(screen.queryByText('下周计划')).not.toBeInTheDocument();

    rerender(
      <RangeSummaryExport
        startDate="2026-04-01"
        endDate="2026-04-20"
        stats={{ totalFocus: 400, avgFocus: 20, completionRate: '60%' }}
        dailyFocus={[{ date: '2026-04-01', value: 120, label: '04/01' }]}
        tagDistribution={[{ name: '学习', value: 400 }]}
        habits={[]}
        progressTasks={[]}
      />,
    );
    expect(screen.getByTestId('range-summary-export')).toHaveAttribute('data-range-layout', 'monthly');
    expect(screen.getByTestId('export-calendar-heatmap')).toBeInTheDocument();
  });

  it('renders cross-year subtitle, sleep influence, dark mode attributes and Chinese footer', () => {
    const darkThemeContext: ThemeContextType = {
      currentTheme: 'mist',
      resolvedTheme: 'mist',
      isDarkMode: true,
      userTheme: 'mist',
      colorModePref: 'dark',
      resolvedColorMode: 'dark',
      themeAccent: 'mist',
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
        />
      </ThemeContext.Provider>,
    );

    expect(screen.getByTestId('range-summary-export')).toHaveAttribute('data-theme', 'mist');
    expect(screen.getByTestId('range-summary-export')).toHaveAttribute('data-color-mode', 'dark');
    expect(screen.getByText('2025 - 2026 年')).toBeInTheDocument();
    expect(screen.getByText('睡眠关联因素')).toBeInTheDocument();
    expect(screen.getByText('运动')).toBeInTheDocument();
    expect(screen.getByText('+12.5%')).toBeInTheDocument();
    expect(screen.getByText('咖啡因')).toBeInTheDocument();
    expect(screen.getByText('-8.3%')).toBeInTheDocument();
    expect(screen.getByText(/导出时间 \d{4}-\d{2}-\d{2} \d{2}:\d{2}/)).toBeInTheDocument();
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

    const futureCard = screen.getByText('下半年按天项目').closest('[data-project-status]');
    expect(futureCard).toHaveAttribute('data-project-status', 'not_started');
    expect(screen.getByText('0 / 100 天')).toBeInTheDocument();

    // Q11 (LM-006): 已过开始日的持久化按天进度不因日历跨度缩小而被静默截断
    expect(screen.getByText('50 / 100 天')).toBeInTheDocument();
  });

  it('T12-09: renders a visible peak dot for single-point area trend charts and compact 12-month grid for 365-day spans', () => {
    const { container, rerender } = render(
      <RangeSummaryExport
        startDate="2026-04-01"
        endDate="2026-04-20"
        stats={{ totalFocus: 45, avgFocus: 45, completionRate: '100%' }}
        dailyFocus={[{ date: '2026-04-01', value: 45, label: '2026-04-01' }]}
        tagDistribution={[]}
        habits={[]}
        progressTasks={[]}
      />,
    );

    expect(container.querySelector('[data-single-point="true"]')).toBeInTheDocument();
    expect(screen.getByTestId('export-area-peak-dot')).toBeInTheDocument();

    rerender(
      <RangeSummaryExport
        startDate="2026-01-01"
        endDate="2026-12-31"
        stats={{ totalFocus: 600, avgFocus: 2, completionRate: '50%' }}
        dailyFocus={[{ date: '2026-06-01', value: 600, label: '06/01' }]}
        tagDistribution={[{ name: '阅读', value: 600 }]}
        habits={[]}
        progressTasks={[]}
      />,
    );
    expect(screen.getByTestId('export-monthly-heatmap')).toBeInTheDocument();
  });

  it('B-36: keeps compact daily habit matrix for 11-14 day weekly-layout ranges', () => {
    const days = Array.from({ length: 14 }, (_, idx) => {
      const day = String(idx + 1).padStart(2, '0');
      return { date: `2026-04-${day}`, value: 30, label: `04/${day}` };
    });

    const { container } = render(
      <RangeSummaryExport
        startDate="2026-04-01"
        endDate="2026-04-14"
        stats={{ totalFocus: 420, avgFocus: 30, completionRate: '80%' }}
        dailyFocus={days}
        tagDistribution={[{ name: '学习', value: 420 }]}
        habits={[
          {
            id: 'h-14',
            title: '晨读二十分钟',
            completedDays: 12,
            goal: 20,
            unit: '分钟',
            dailyChecks: days.map((_, idx) => idx % 2 === 0),
          },
        ]}
      />,
    );

    expect(screen.getByTestId('range-summary-export')).toHaveAttribute('data-range-layout', 'weekly');
    expect(screen.getByText('逐日完成情况')).toBeInTheDocument();
    const matrix = container.querySelector('table.lm-export-habit-matrix');
    expect(matrix).not.toBeNull();
    expect(matrix).toHaveClass('lm-export-habit-matrix--compact');
    expect(matrix?.querySelectorAll('thead th')).toHaveLength(16);
    expect(screen.getByText('7/14 天')).toBeInTheDocument();
    expect(container.querySelector('.lm-export-monthly-habits-grid')).toBeNull();
  });

  it('B-37: formats dietStats.totalCost with thousands separators and up to two decimals', () => {
    const baseProps = {
      startDate: '2026-04-01',
      endDate: '2026-04-07',
      stats: { totalFocus: 0, avgFocus: 0, completionRate: '0%' },
      dailyFocus: [],
      tagDistribution: [],
      habits: [],
    };

    const { rerender } = render(
      <RangeSummaryExport
        {...baseProps}
        dietStats={{ totalWater: 12000, avgWater: 1714, totalMeals: 14, takeoutRate: 20, totalCost: 0 }}
      />,
    );
    expect(screen.getByText('0 元')).toBeInTheDocument();

    rerender(
      <RangeSummaryExport
        {...baseProps}
        dietStats={{ totalWater: 12000, avgWater: 1714, totalMeals: 14, takeoutRate: 20, totalCost: 12.5 }}
      />,
    );
    expect(screen.getByText('12.5 元')).toBeInTheDocument();

    rerender(
      <RangeSummaryExport
        {...baseProps}
        dietStats={{ totalWater: 12000, avgWater: 1714, totalMeals: 14, takeoutRate: 20, totalCost: 15840.56 }}
      />,
    );
    expect(screen.getByText('15,840.56 元')).toBeInTheDocument();
  });

  it('LM-023: uses dueDays denominator in monthly/range layout and displays 无到期日 for zero dueDays', () => {
    render(
      <RangeSummaryExport
        startDate="2026-03-01"
        endDate="2026-03-31"
        stats={{ totalFocus: 60, avgFocus: 2, completionRate: '50%' }}
        dailyFocus={[{ date: '2026-03-01', value: 60, label: '03-01' }]}
        tagDistribution={[]}
        habits={[
          { id: 'h-w', title: '周日跑', completedDays: 4, dueDays: 4, totalDays: 31, goal: 1, unit: '次' },
          { id: 'h-0', title: '未到期习惯', completedDays: 0, dueDays: 0, totalDays: 31, goal: 1, unit: '次' },
        ]}
      />,
    );

    expect(screen.getByText('4 / 4 天 · 100%')).toBeInTheDocument();
    expect(screen.getByText('无到期日')).toBeInTheDocument();
  });

  it('DC-05 & DC-12 & DC-15: shows 暂无评分 for unrated sleep, 3-state habit matrix in <=14d layout, and accurate project meta', () => {
    const { container } = render(
      <RangeSummaryExport
        startDate="2026-04-01"
        endDate="2026-04-03"
        logicalToday="2026-04-03"
        stats={{ totalFocus: 90, avgFocus: 30, completionRate: '100%' }}
        dailyFocus={[
          { date: '2026-04-01', value: 30, label: '04/01' },
          { date: '2026-04-02', value: 30, label: '04/02' },
          { date: '2026-04-03', value: 30, label: '04/03' },
        ]}
        tagDistribution={[]}
        habits={[
          {
            id: 'rh-1',
            title: '隔日拉伸',
            completedDays: 1,
            dueDays: 2,
            goal: 1,
            unit: '次',
            dailyChecks: [true, false, false],
            dailyStates: ['done', 'not_due', 'missed'],
          },
        ]}
        sleepStats={{ avgDuration: 420, avgQuality: null, totalRecords: 3 }}
        progressTasks={[
          {
            id: 'rp-1',
            title: '历史完成项目',
            status: 'completed',
            isDailyPlan: false,
            timeSpent: 0,
            dateMode: 'progress',
            startDate: '2026-04-01',
            endDate: '2026-04-03',
            createdAt: '2026-04-01T00:00:00.000Z',
            updatedAt: '2026-04-03T00:00:00.000Z',
            progressConfig: { type: 'count', total: 5, unit: '次', currentCount: 5 },
            projectMeta: { kind: 'stage', status: 'completed', completedAt: '2026-04-03' },
          },
        ]}
      />,
    );

    expect(screen.getByText('暂无评分')).toBeInTheDocument();
    expect(screen.queryByText(/0\.0 分/)).not.toBeInTheDocument();
    expect(screen.getByText('共 1 个项目')).toBeInTheDocument();
    const states = Array.from(container.querySelectorAll('.lm-export-matrix-cell')).map((el) =>
      el.getAttribute('data-habit-state'),
    );
    expect(states).toEqual(['done', 'not_due', 'missed']);
  });
});
