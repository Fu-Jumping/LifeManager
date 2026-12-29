import React from 'react';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

describe('summary export lazy local imports', () => {
  afterEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    document.body.innerHTML = '';
  });

  it('renders WeeklySummaryExport standalone without MarkdownEditor or recharts', async () => {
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

  it('renders MonthlySummaryExport standalone without recharts', async () => {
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

  it('TM-81: shows elapsedDays === 0 and uses elapsedDays for habit and health summary day counts', async () => {
    const { default: RangeSummaryExport } = await import('./RangeSummaryExport');
    const { default: MonthlySummaryExport } = await import('./MonthlySummaryExport');
    const { default: WeeklySummaryExport } = await import('./WeeklySummaryExport');

    const { unmount: unmountRange } = render(
      <RangeSummaryExport
        startDate="2026-06-01"
        endDate="2026-08-31"
        stats={{ totalFocus: 0, avgFocus: 0, completionRate: '0%', elapsedDays: 0 }}
        dailyFocus={[]}
        tagDistribution={[]}
        habits={[{ id: 'h1', title: '阅读', completedDays: 0, goal: 1, unit: '次' }]}
        dietStats={{ totalWater: 0, avgWater: 0, totalMeals: 0, takeoutRate: 0, totalCost: 0 }}
      />,
    );
    expect(screen.getByText('已过 0/92 天')).toBeInTheDocument();
    expect(screen.getByText('统计天数 0 天')).toBeInTheDocument();
    expect(screen.getByText('统计周期 0 天')).toBeInTheDocument();
    unmountRange();

    const { unmount: unmountMonthly } = render(
      <MonthlySummaryExport
        startDate="2026-06-01"
        endDate="2026-06-30"
        stats={{ totalFocus: 300, avgFocus: 30, completionRate: '50%', elapsedDays: 10 }}
        dailyFocus={[]}
        tagDistribution={[]}
        habits={[{ id: 'h1', title: '运动', completedDays: 5, goal: 1, unit: '次' }]}
        dietStats={{ totalWater: 5000, avgWater: 500, totalMeals: 10, takeoutRate: 20, totalCost: 200 }}
      />,
    );
    expect(screen.getByText('已过 10/30 天')).toBeInTheDocument();
    expect(screen.getByText('统计天数 10 天')).toBeInTheDocument();
    expect(screen.getByText('统计周期 10 天')).toBeInTheDocument();
    unmountMonthly();

    render(
      <WeeklySummaryExport
        startDate="2026-06-29"
        endDate="2026-07-05"
        stats={{ totalFocus: 0, avgFocus: 0, completionRate: '0%', elapsedDays: 0 }}
        dailyFocus={[]}
        tagDistribution={[]}
        habits={[{ id: 'h1', title: '早睡', completedDays: 0, goal: 1, unit: '次' }]}
        dietStats={{ totalWater: 0, avgWater: 0, totalMeals: 0, takeoutRate: 0, totalCost: 0 }}
        reviewContent=""
        nextWeekPlan=""
      />,
    );
    expect(screen.getByText('已过 0/7 天')).toBeInTheDocument();
    expect(screen.getAllByText('统计周期 0 天')).toHaveLength(2);
  });
});
