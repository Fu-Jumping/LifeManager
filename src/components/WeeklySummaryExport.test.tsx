import React from 'react';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { describe, expect, it, vi } from 'vitest';
import WeeklySummaryExport from './WeeklySummaryExport';
import { ThemeContext, type ThemeContextType } from '../context/ThemeContext';
import { getExportPalette } from './summary-export/exportThemeTokens';

describe('WeeklySummaryExport', () => {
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

  it('follows theme and dark colorMode from props or ThemeContext and uses themed SVG chart colors', () => {
    const darkThemeContext: ThemeContextType = {
      currentTheme: 'sunset',
      resolvedTheme: 'sunset',
      isDarkMode: true,
      userTheme: 'sunset',
      colorModePref: 'dark',
      resolvedColorMode: 'dark',
      themeAccent: 'sunset',
      themeTimeAuto: false,
      tempColorOverride: null,
      setAppearanceMode: async () => undefined,
      setThemeAccent: async () => undefined,
      setThemeTimeAuto: async () => undefined,
      toggleTempColorMode: async () => ({ mode: 'dark', message: '', isTempOverride: false }),
    };

    const { container } = render(
      <ThemeContext.Provider value={darkThemeContext}>
        <WeeklySummaryExport
          startDate="2026-03-10"
          endDate="2026-03-16"
          stats={{ totalFocus: 120, avgFocus: 20, completionRate: '60%', completionDetail: '6/10 项' }}
          dailyFocus={[
            { date: '2026-03-10', value: 80, label: '星期二' },
            { date: '2026-03-11', value: 40, label: '星期三' },
          ]}
          tagDistribution={[
            { name: '短标签', value: 30 },
            { name: '长标签', value: 90 },
          ]}
          habits={[
            { id: 'h1', title: '早起温水', completedDays: 1, goal: 1, unit: '次', dailyChecks: [true, false] },
          ]}
          reviewContent={'## 复盘要点\n- 推进顺利'}
          nextWeekPlan="- 继续复习"
        />
      </ThemeContext.Provider>,
    );

    const root = document.getElementById('weekly-summary-export')!;
    expect(root).toHaveAttribute('data-theme', 'sunset');
    expect(root).toHaveAttribute('data-color-mode', 'dark');
    expect(root).toHaveStyle({ width: '1080px' });

    const expectedPalette = getExportPalette('sunset', 'dark');
    const firstSlice = container.querySelector('[data-chart-fill]');
    expect(firstSlice).toHaveAttribute('data-chart-fill', expectedPalette.chartColors[0]);
    expect(screen.getByText('习惯打卡节奏')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: '复盘要点' })).toBeInTheDocument();
    expect(screen.getByText('6/10 项')).toBeInTheDocument();
  });

  it('does not mutate tagDistribution, renders empty chart fallbacks, and uses Qingzhu footer with timestamp', () => {
    const originalTags = [
      { name: '短标签', value: 10 },
      { name: '长标签', value: 50 },
    ];
    const snapshot = originalTags.map((item) => ({ ...item }));

    const { rerender } = render(
      <WeeklySummaryExport
        startDate="2026-03-10"
        endDate="2026-03-16"
        stats={{ totalFocus: 60, avgFocus: 9, completionRate: '50%' }}
        dailyFocus={[{ date: '2026-03-10', value: 60, label: '周一' }]}
        tagDistribution={originalTags}
        habits={[]}
        reviewContent=""
        nextWeekPlan=""
      />,
    );

    expect(originalTags).toEqual(snapshot);
    expect(screen.getByText('青竹')).toBeInTheDocument();
    expect(screen.getByText(/导出时间 \d{4}-\d{2}-\d{2} \d{2}:\d{2}/)).toBeInTheDocument();
    expect(screen.queryByText(/Generated on/)).not.toBeInTheDocument();
    expect(screen.getByAltText('青竹')).toHaveAttribute('crossorigin', 'anonymous');

    rerender(
      <WeeklySummaryExport
        startDate="2026-03-10"
        endDate="2026-03-16"
        stats={{ totalFocus: 0, avgFocus: 0, completionRate: '0%' }}
        dailyFocus={[{ date: '2026-03-10', value: 0, label: '周一' }]}
        tagDistribution={[{ name: '零值标签', value: 0 }]}
        habits={[]}
        reviewContent=""
        nextWeekPlan=""
      />,
    );

    expect(screen.getByText('暂无趋势数据')).toBeInTheDocument();
    expect(screen.getByText('暂无数据')).toBeInTheDocument();
  });

  it('STAT-16: displays both start and end years for cross-year weekly ranges', () => {
    render(
      <WeeklySummaryExport
        startDate="2026-12-28"
        endDate="2027-01-03"
        stats={{ totalFocus: 0, avgFocus: 0, completionRate: '0%' }}
        dailyFocus={[]}
        tagDistribution={[]}
        habits={[]}
        reviewContent=""
        nextWeekPlan=""
      />,
    );

    expect(screen.getByText('2026 - 2027 年')).toBeInTheDocument();
  });

  it('LM-078: uses logicalToday to clamp future endDate on exported progress project cards', () => {
    render(
      <WeeklySummaryExport
        startDate="2026-05-04"
        endDate="2026-05-10"
        logicalToday="2026-05-06"
        stats={{ totalFocus: 0, avgFocus: 0, completionRate: '0%' }}
        dailyFocus={[]}
        tagDistribution={[]}
        habits={[]}
        reviewContent=""
        nextWeekPlan=""
        progressTasks={[
          {
            id: 'proj-future',
            title: '复习高数',
            status: 'todo',
            isDailyPlan: false,
            timeSpent: 0,
            dateMode: 'progress',
            startDate: '2026-05-04',
            endDate: '2026-05-10',
            createdAt: '2026-05-04T00:00:00.000Z',
            updatedAt: '2026-05-06T00:00:00.000Z',
            progressConfig: { type: 'count', total: 7, unit: '天', currentCount: 3 },
            projectMeta: { kind: 'stage', status: 'in_progress' },
          },
        ]}
      />,
    );

    expect(screen.getByText('复习高数')).toBeInTheDocument();
    // 截止日 2026-05-10 晚于 logicalToday(2026-05-06)，不得显示逾期文案
    expect(screen.queryByText(/逾期/)).not.toBeInTheDocument();
    expect(screen.getByText('2026-05-04 ~ 2026-05-10')).toBeInTheDocument();
  });

  it('ignores invalid logicalToday and falls back to current logical date for day-progress metrics', () => {
    const RealDate = Date;
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new RealDate(2026, 4, 6, 12, 0, 0));

    try {
      render(
        <WeeklySummaryExport
          startDate="2026-05-04"
          endDate="2026-05-10"
          logicalToday="0000-invalid"
          stats={{ totalFocus: 0, avgFocus: 0, completionRate: '0%' }}
          dailyFocus={[]}
          tagDistribution={[]}
          habits={[]}
          reviewContent=""
          nextWeekPlan=""
          progressTasks={[
            {
              id: 'proj-day',
              title: '每日背词',
              status: 'todo',
              isDailyPlan: false,
              timeSpent: 0,
              dateMode: 'progress',
              startDate: '2026-05-04',
              endDate: '2026-05-10',
              createdAt: '2026-05-04T00:00:00.000Z',
              updatedAt: '2026-05-06T00:00:00.000Z',
              progressConfig: { type: 'count', total: 7, unit: '天', currentCount: 3 },
              projectMeta: { kind: 'stage', status: 'in_progress' },
            },
          ]}
        />,
      );

      expect(screen.getByText('3 / 7 天')).toBeInTheDocument();
      expect(screen.getByText('43%')).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it('DC-05/06/10/12/13/15: supports invalid logicalToday fallback, non-exact AI reflection window, snapshot hint, 3-state habit matrix, unrated sleep, and accurate project meta', () => {
    const { container } = render(
      <WeeklySummaryExport
        startDate="2026-04-13"
        endDate="2026-04-19"
        logicalToday="invalid-date"
        usedSnapshotFallback
        stats={{ totalFocus: 600, avgFocus: 86, completionRate: '80%' }}
        dailyFocus={[
          { date: '2026-04-13', value: 0, label: '周一' },
          { date: '2026-04-14', value: 0, label: '周二' },
          { date: '2026-04-15', value: 0, label: '周三' },
        ]}
        tagDistribution={[]}
        habits={[
          {
            id: 'h-3state',
            title: '隔日跑步',
            completedDays: 1,
            dueDays: 2,
            goal: 1,
            unit: '次',
            dailyChecks: [true, false, false],
            dailyStates: ['done', 'missed', 'not_due'],
          },
        ]}
        sleepStats={{
          avgDuration: 450,
          avgQuality: null,
          totalRecords: 4,
        }}
        progressTasks={[
          {
            id: 'p-active',
            title: '进行中项目',
            status: 'todo',
            isDailyPlan: false,
            timeSpent: 0,
            dateMode: 'progress',
            startDate: '2026-04-01',
            endDate: '2026-04-30',
            createdAt: '2026-04-01T00:00:00.000Z',
            updatedAt: '2026-04-15T00:00:00.000Z',
            progressConfig: { type: 'count', total: 10, unit: '章', currentCount: 4 },
            projectMeta: { kind: 'stage', status: 'in_progress' },
          },
          {
            id: 'p-paused',
            title: '已搁置项目',
            status: 'todo',
            isDailyPlan: false,
            timeSpent: 0,
            dateMode: 'progress',
            startDate: '2026-04-01',
            endDate: '2026-04-30',
            createdAt: '2026-04-01T00:00:00.000Z',
            updatedAt: '2026-04-15T00:00:00.000Z',
            progressConfig: { type: 'count', total: 10, unit: '章', currentCount: 2 },
            projectMeta: { kind: 'stage', status: 'paused', manualStatus: 'paused' },
          },
        ]}
        aiReflection={{
          windowStart: '2026-04-09',
          windowEnd: '2026-04-15',
          isExactMatch: false,
          observations: [{ dimension: '专注', status: '稳定', text: '本周节奏保持稳定。' }],
        }}
        reviewContent=""
        nextWeekPlan=""
      />,
    );

    // DC-12: unrated sleep shows 暂无评分 instead of 0.0 分 · 未知
    expect(screen.getByText('暂无评分')).toBeInTheDocument();
    expect(screen.queryByText(/0\.0 分/)).not.toBeInTheDocument();

    // DC-13: snapshot fallback hint shown in focus bar chart
    expect(screen.getByTestId('weekly-export-snapshot-fallback-hint')).toHaveTextContent('历史汇总快照，无逐日明细');

    // DC-15: 3-state habit matrix cells
    const cells = Array.from(container.querySelectorAll('.lm-export-matrix-cell')).map((el) =>
      el.getAttribute('data-habit-state'),
    );
    expect(cells).toEqual(['done', 'missed', 'not_due']);
    expect(container.querySelector('.lm-export-matrix-cell.is-not-due .lm-export-matrix-cell__not-due-dot')).not.toBeNull();

    // DC-05: project section meta distinguishes paused vs in_progress
    expect(screen.getByText('共 2 个项目 · 1 个进行中')).toBeInTheDocument();
    expect(screen.queryByText(/个活跃项目/)).not.toBeInTheDocument();

    // DC-06: non-exact AI reflection annotates actual date window
    expect(screen.getByText('基于 2026-04-09 ~ 2026-04-15 周期记录整理')).toBeInTheDocument();
  });
});
