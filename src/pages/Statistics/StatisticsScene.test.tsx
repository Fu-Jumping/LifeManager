import dayjs from 'dayjs';
import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { describe, expect, it, vi } from 'vitest';

import type { DBData } from '../../types';
import StatisticsScene from './StatisticsScene';
import { STATISTICS_SCROLL_TEST_IDS, isAllowedStatisticsScrollTestId } from './statisticsScrollContracts';

const nodeFs = (
  process as unknown as {
    getBuiltinModule: (moduleName: 'fs') => {
      readFileSync: (path: string, encoding: 'utf8') => string;
    };
  }
).getBuiltinModule('fs');
const statCss = nodeFs.readFileSync('src/pages/Statistics/stat-prototype.css', 'utf8');
const statisticsSource = nodeFs.readFileSync('src/pages/Statistics/StatisticsScene.tsx', 'utf8');

const today = dayjs();

const createDb = (): DBData => ({
  tasks: [
    {
      id: 'project-1',
      title: '项目统计',
      status: 'todo',
      isDailyPlan: false,
      timeSpent: 0,
      scene: 'project',
      dateMode: 'progress',
      progressConfig: { type: 'count', target: 10, unit: '次' },
      createdAt: '2026-06-01T08:00:00.000Z',
      updatedAt: '2026-06-01T08:00:00.000Z',
    },
  ],
  taskOccurrences: [],
  habits: [],
  habitRecords: [],
  focusLogs: [
    {
      id: 'focus-1',
      taskId: 'task-1',
      date: today.format('YYYY-MM-DD'),
      startTime: '09:00',
      endTime: '10:00',
      duration: 60,
      tag: '学习',
      createdAt: today.format('YYYY-MM-DDT08:00:00.000Z'),
      updatedAt: today.format('YYYY-MM-DDT08:00:00.000Z'),
    },
  ],
  progressRecords: [
    {
      id: 'progress-1',
      taskId: 'project-1',
      date: today.format('YYYY-MM-DD'),
      delta: 8,
      unitType: 'count',
      note: '推进项目',
      createdAt: today.format('YYYY-MM-DDT08:00:00.000Z'),
      updatedAt: today.format('YYYY-MM-DDT08:00:00.000Z'),
    },
    {
      id: 'progress-2',
      taskId: 'project-1',
      date: today.subtract(1, 'day').format('YYYY-MM-DD'),
      delta: 2,
      unitType: 'count',
      createdAt: today.subtract(1, 'day').format('YYYY-MM-DDT08:00:00.000Z'),
      updatedAt: today.subtract(1, 'day').format('YYYY-MM-DDT08:00:00.000Z'),
    },
  ],
  countdowns: [],
  journals: {},
  dailyStats: [],
  courses: [],
  courseExceptions: [],
  semesters: [],
  weeklyReviews: [],
  sleepRecords: [],
  dietRecords: [],
  waterRecords: [],
  settings: {
    general: {},
    schedule: { startOfWeek: 1 },
    focus: {},
    notifications: {},
    interface: {},
    diet: {},
  },
});

const renderScene = (overrides: Partial<React.ComponentProps<typeof StatisticsScene>> = {}) => render(
  <StatisticsScene
    data={overrides.data ?? createDb()}
    rangeType={overrides.rangeType ?? 'week'}
    dateRange={overrides.dateRange ?? [dayjs().startOf('week'), dayjs().endOf('week')]}
    onRangeTypeChange={overrides.onRangeTypeChange ?? vi.fn()}
    onDateRangeChange={overrides.onDateRangeChange ?? vi.fn()}
    onExport={overrides.onExport ?? vi.fn()}
    startOfWeek={overrides.startOfWeek ?? 1}
    initialCategoryKey={overrides.initialCategoryKey}
  />,
);

describe('StatisticsScene paper contracts（原型 stat-shell 骨架）', () => {
  it('renders a full-bleed paper workbench without any greenhouse background contract', () => {
    renderScene();

    const scene = screen.getByTestId('statistics-figma-scene');
    expect(scene).toHaveAttribute('data-surface', 'paper');
    expect(scene).not.toHaveAttribute('data-background-source');
    expect(scene).not.toHaveAttribute('data-background-asset');
    expect(scene).toHaveClass('paper-page--workbench');
    expect(document.querySelector('.statistics-figma-scene__lower-bg')).not.toBeInTheDocument();
    expect(screen.getByTestId('stat-shell')).toBeInTheDocument();
    expect(screen.getByTestId('statistics-export-button')).toHaveTextContent('导出报告');
    expect(document.body.innerHTML).not.toContain('.figma');
    expect(document.body.innerHTML).not.toContain('data-asset-name=');
  });

  it('builds the prototype topbar with sidebar toggle, range tablist and export button', () => {
    renderScene();

    const toggle = screen.getByTestId('stat-toggle-left-btn');
    expect(toggle).toHaveClass('sidebar-toggle');
    expect(toggle).toHaveAttribute('aria-expanded', 'true');

    const tablist = screen.getByTestId('stat-range-tabs');
    expect(tablist).toHaveClass('tm-tablist');
    expect(tablist.querySelector('.seg-thumb')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '今日' })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('button', { name: '本周' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: '本月' })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('button', { name: '本年' })).toHaveAttribute('aria-pressed', 'false');

    expect(screen.getByTestId('stat-range-label')).toBeInTheDocument();
    expect(screen.getByTestId('stat-custom-range-button')).toHaveAttribute('aria-label', '选择自定义区间');
    expect(screen.queryByTestId('statistics-horizontal-stage')).not.toBeInTheDocument();
    expect(screen.queryByTestId('statistics-section-pager')).not.toBeInTheDocument();
  });

  it('switches ranges through the prototype tablist and reports back to the page', () => {
    const onRangeTypeChange = vi.fn();
    const { rerender } = renderScene({ onRangeTypeChange });

    fireEvent.click(screen.getByRole('button', { name: '本月' }));
    expect(onRangeTypeChange).toHaveBeenCalledWith('month');

    rerender(
      <StatisticsScene
        data={createDb()}
        rangeType="month"
        dateRange={[dayjs().startOf('month'), dayjs().endOf('month')]}
        onRangeTypeChange={onRangeTypeChange}
        onDateRangeChange={vi.fn()}
        onExport={vi.fn()}
        startOfWeek={1}
      />,
    );
    expect(screen.getByRole('button', { name: '本月' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: '本周' })).toHaveAttribute('aria-pressed', 'false');
  });

  it('renders the seven-item dimension rail with live badges and range highlights', () => {
    renderScene();

    expect(screen.getByTestId('stat-left-rail')).toHaveClass('wb-left-rail');
    expect(screen.getByTestId('stat-badge-all')).toHaveTextContent('总表');
    expect(screen.getByTestId('stat-badge-focus')).toHaveTextContent('1.0h');
    expect(screen.getByTestId('stat-rail-highlights-title')).toHaveTextContent('本周速览');
    expect(screen.getByTestId('stat-rail-highlights')).toHaveTextContent('任务完成率');
    expect(screen.queryByTestId('statistics-category-nav')).not.toBeInTheDocument();
  });

  it('switches categories through the rail and resets the canvas scroll target', () => {
    renderScene();

    const progressItem = screen.getByRole('button', { name: /项目与热力图/ });
    expect(progressItem).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(progressItem);

    expect(screen.getByTestId('statistics-figma-scene')).toHaveAttribute('data-category', 'progress');
    expect(progressItem).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('stat-center-stage')).toHaveTextContent('项目推进总览');
  });

  it('shows the prototype heatmap with a 60-cell grid ending today and a live readout', () => {
    renderScene({ rangeType: 'week', dateRange: [dayjs().startOf('week'), dayjs().endOf('week')] });

    fireEvent.click(screen.getByRole('button', { name: /项目与热力图/ }));

    const grid = screen.getByTestId('stat-heatmap-grid');
    expect(grid.children).toHaveLength(60);

    const lastCell = grid.children[59] as HTMLElement;
    expect(lastCell).toHaveClass('is-selected');
    expect(lastCell).toHaveAttribute('data-lvl', '4');
    expect(lastCell.getAttribute('aria-label')).toContain('推进 8 次');

    const readout = screen.getByTestId('stat-heat-readout');
    expect(readout).toHaveTextContent('当日推进 +8 次');

    fireEvent.click(grid.children[58] as HTMLElement);
    expect(grid.children[58]).toHaveClass('is-selected');
    expect(lastCell).not.toHaveClass('is-selected');
    expect(screen.getByTestId('stat-heat-readout')).toHaveTextContent('当日推进 +2 次');

    expect(screen.getByTestId('stat-heat-window')).toBeInTheDocument();
    expect(screen.getByTestId('stat-heat-footer')).toBeInTheDocument();
  });

  it('switches the heatmap window to the long horizontal form and keeps the transient scrollbar contract', () => {
    renderScene();

    fireEvent.click(screen.getByRole('button', { name: /项目与热力图/ }));
    expect(screen.queryByTestId('statistics-heatmap-scroll')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: '近半年' }));

    const longScroll = screen.getByTestId('statistics-heatmap-scroll');
    expect(longScroll).toHaveClass('transient-scrollbars');
    expect(screen.getByTestId('stat-heatmap-grid--long')).toBeInTheDocument();
    expect(screen.queryByTestId('stat-heatmap-grid')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: '近 60 天' }));
    expect(screen.queryByTestId('statistics-heatmap-scroll')).not.toBeInTheDocument();
    expect(screen.getByTestId('stat-heatmap-grid')).toBeInTheDocument();
  });

  it('shows the unified reading tooltip on bar hover and hides it again', () => {
    renderScene({ rangeType: 'week', dateRange: [dayjs().startOf('week'), dayjs().endOf('week')] });

    const barCols = document.querySelectorAll('.stat-bar-col');
    expect(barCols.length).toBeGreaterThan(0);
    fireEvent.mouseEnter(barCols[0]);
    const tooltip = screen.getByTestId('stat-tooltip');
    expect(tooltip).toHaveClass('is-visible');
    expect(tooltip.getAttribute('aria-hidden')).toBe('false');

    fireEvent.mouseLeave(barCols[0]);
    expect(screen.getByTestId('stat-tooltip')).not.toHaveClass('is-visible');
  });

  it('renders the dimension empty card for a blank workspace', () => {
    const emptyDb = createDb();
    emptyDb.focusLogs = [];
    emptyDb.tasks = [];
    emptyDb.progressRecords = [];

    renderScene({ data: emptyDb, rangeType: 'week', dateRange: [dayjs().startOf('week'), dayjs().endOf('week')] });

    expect(screen.getByTestId('stat-center-stage')).toHaveTextContent('当前还没有统计数据');
  });

  it('keeps the scroll whitelist restricted to the long heatmap container', () => {
    expect(STATISTICS_SCROLL_TEST_IDS).toEqual(['statistics-heatmap-scroll', 'statistics-legend-scroll']);
    expect(isAllowedStatisticsScrollTestId('statistics-heatmap-scroll')).toBe(true);
    expect(isAllowedStatisticsScrollTestId('statistics-horizontal-stage')).toBe(false);
    expect(isAllowedStatisticsScrollTestId('statistics-project-list-scroll')).toBe(false);
  });

  it('uses only paper tokens and keeps the prototype negative guards in CSS and source', () => {
    const shellBlock = getCssBlock(statCss, /\.statistics-figma-scene\s*\{([\s\S]*?)\n\}/);
    expect(shellBlock).toContain('background: var(--lm-paper-surface)');
    expect(shellBlock).toContain('animation: statistics-paper-enter var(--lm-paper-motion-base)');
    expect(shellBlock).toContain('font-family: var(--lm-paper-font)');

    // 负向守卫：温室素材路径、变量与旧玻璃语言不得回归。
    expect(statCss).not.toContain('figma-greenhouse');
    expect(statCss).not.toContain('--greenhouse-');
    expect(statCss).not.toContain('--statistics-glass-');
    expect(statCss).not.toContain('condensation');
    expect(statCss).toContain('var(--lm-paper-accent');

    expect(statisticsSource).not.toContain('figmaGreenhouseAssets');
    expect(statisticsSource).not.toContain('data-background-source');
    // 主题色不写死：强调色全部走 token（usePaperAccent 由 token 渲染图表色）。
    expect(statCss).not.toMatch(/#[0-9a-fA-F]{6}\s*;?\s*\/\*\s*accent/);
    expect(statisticsSource).not.toMatch(/#[0-9a-fA-F]{6}/);
  });
});

function getCssBlock(cssText: string, selectorPattern: RegExp) {
  const match = cssText.match(selectorPattern);
  expect(match).not.toBeNull();
  return match?.[1] ?? '';
}
