import dayjs from 'dayjs';
import { act, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';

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
const statisticsCss = nodeFs.readFileSync('src/pages/Statistics/StatisticsScene.css', 'utf8');

const getCssBlock = (cssText: string, selectorPattern: RegExp) => {
  const match = cssText.match(selectorPattern);
  expect(match).not.toBeNull();
  return match?.[1] ?? '';
};

vi.mock('recharts', () => ({
  ResponsiveContainer: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  PieChart: ({ children }: { children: ReactNode }) => <svg>{children}</svg>,
  Pie: ({ children }: { children: ReactNode }) => <g>{children}</g>,
  Cell: () => <g />,
  Tooltip: () => null,
  Legend: () => null,
  LineChart: ({ children }: { children: ReactNode }) => <svg>{children}</svg>,
  Line: () => <g />,
  XAxis: () => <g />,
  YAxis: () => <g />,
  CartesianGrid: () => <g />,
  BarChart: ({ children }: { children: ReactNode }) => <svg>{children}</svg>,
  Bar: () => <g />,
}));

const createDb = (): DBData => ({
  tasks: [
    {
      id: 'project-1',
      title: '项目统计',
      status: 'todo',
      isDailyPlan: false,
      timeSpent: 0,
      scene: 'project',
      progressConfig: { type: 'count', target: 10, unit: '次' },
      createdAt: '2026-06-01T08:00:00.000Z',
      updatedAt: '2026-06-01T08:00:00.000Z',
    },
  ],
  taskOccurrences: [],
  habits: [],
  habitRecords: [],
  focusLogs: [],
  progressRecords: [
    {
      id: 'progress-1',
      taskId: 'project-1',
      date: '2026-06-18',
      delta: 1,
      unitType: 'count',
      note: '推进项目',
      createdAt: '2026-06-18T08:00:00.000Z',
      updatedAt: '2026-06-18T08:00:00.000Z',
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
    data={createDb()}
    rangeType={overrides.rangeType ?? 'week'}
    dateRange={overrides.dateRange ?? [dayjs('2026-06-15'), dayjs('2026-06-21')]}
    onRangeTypeChange={vi.fn()}
    onDateRangeChange={overrides.onDateRangeChange ?? vi.fn()}
    onExport={vi.fn()}
    startOfWeek={overrides.startOfWeek ?? 1}
  />,
);

describe('StatisticsScene Figma contracts', () => {
  it('uses migrated Figma assets for the scene, category nav, summary shelf, and export button', () => {
    renderScene();

    expect(screen.getByTestId('statistics-figma-scene')).toHaveAttribute('data-background-source', 'app-shared-greenhouse');
    expect(screen.getByTestId('statistics-figma-scene')).toHaveAttribute('data-background-asset', 'daily-summary-garden/garden-ground.png');
    expect(screen.getByTestId('statistics-figma-scene').getAttribute('style') || '').not.toContain('mq4ojjn5-s4j7p12');
    expect(document.querySelector('.statistics-figma-scene__lower-bg')).not.toBeInTheDocument();
    expect(screen.getByTestId('statistics-workspace')).toBeInTheDocument();
    expect(screen.getByTestId('statistics-export-button')).toHaveTextContent('导出统计图');
    expect(screen.getByRole('button', { name: '全部总览' })).toHaveTextContent('全部');
    expect(screen.getByRole('button', { name: '专注与习惯' })).toHaveTextContent('专注');
    expect(screen.getByRole('button', { name: '进度追踪' })).toHaveTextContent('项目');
    expect(screen.getByTestId('statistics-category-nav').querySelector('.statistics-category-nav__thumb')).toBeInTheDocument();
    expect(screen.getByTestId('statistics-range-tabs-thumb')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '全部总览' }).querySelector('img')).toHaveAttribute('data-asset-name', 'mq4ojjmp-yivdz8r.svg');
    expect(screen.getByRole('button', { name: '专注与习惯' }).querySelector('img')).toHaveAttribute('data-asset-name', 'mq4ojjmp-1njztdi.svg');
    expect(screen.getByRole('button', { name: '进度追踪' }).querySelector('img')).toHaveAttribute('data-asset-name', 'mq4ojjmp-88h1hkm.svg');
    expect(screen.getByRole('button', { name: '睡眠分析' }).querySelector('img')).toHaveAttribute('data-asset-name', 'mq4ojjmp-79zr3a9.svg');
    expect(screen.getByRole('button', { name: '饮食健康' }).querySelector('img')).toHaveAttribute('data-asset-name', 'mq4ojjmp-c2lsbt5.svg');
    expect(screen.getByTestId('statistics-export-button').querySelector('img')).toHaveAttribute('data-asset-name', 'mq4ojjmp-h3u2yq2.svg');
    expect(document.querySelector('[data-summary-floor-asset="mq4ojjn5-zqx2td3.png"]')).toBeInTheDocument();
    expect(document.querySelector('[data-chart-title="专注趋势"]')).toBeInTheDocument();
    expect(document.querySelector('[data-chart-title="习惯趋势"]')).toBeInTheDocument();
    expect(document.querySelector('[data-chart-title="睡眠趋势"]')).toBeInTheDocument();
    expect(document.body.innerHTML).not.toContain('.figma');
  });

  it('uses shared greenhouse glass only on the workspace, controls, and second-level card shells', () => {
    expect(statisticsCss).toContain('--statistics-stone-top-offset: var(--greenhouse-stone-top-offset);');
    expect(statisticsCss).toContain('--statistics-page-inset: var(--greenhouse-page-inset);');
    expect(statisticsCss).toContain('--statistics-glass-condensation-mist: var(--greenhouse-glass-condensation-mist);');
    expect(statisticsCss).toContain('--statistics-glass-condensation-droplets: var(--greenhouse-glass-condensation-droplets);');
    expect(statisticsCss).toContain('--statistics-glass-condensation-streaks: var(--greenhouse-glass-condensation-streaks);');

    const sceneBlock = getCssBlock(statisticsCss, /\.statistics-figma-scene\s*\{([\s\S]*?)\n\}/);
    expect(sceneBlock).toContain('background: transparent');

    const workspaceBlock = getCssBlock(statisticsCss, /\.statistics-workspace\s*\{([\s\S]*?)\n\}/);
    expect(workspaceBlock).toContain('bottom: var(--statistics-stone-top-offset)');
    expect(workspaceBlock).toContain('var(--statistics-page-inset)');
    expect(workspaceBlock).toContain('var(--statistics-glass-condensation-mist)');
    expect(workspaceBlock).toContain('var(--statistics-glass-condensation-droplets)');
    expect(workspaceBlock).toContain('var(--statistics-glass-condensation-streaks)');
    expect(workspaceBlock).toContain('backdrop-filter');
    expect(workspaceBlock).toContain('inset 0 2px 0');

    const topbarBlock = getCssBlock(statisticsCss, /\.statistics-topbar\s*\{([\s\S]*?)\n\}/);
    expect(topbarBlock).toContain('var(--statistics-glass-condensation-mist)');
    expect(topbarBlock).toContain('backdrop-filter');

    const controlBlock = getCssBlock(
      statisticsCss,
      /\.statistics-range-tabs,\s*\.statistics-range-picker,\s*\.statistics-export-button\s*\{([\s\S]*?)\n\}/,
    );
    expect(controlBlock).toContain('var(--statistics-glass-condensation-droplets)');
    expect(controlBlock).toContain('var(--statistics-glass-condensation-streaks)');
    expect(controlBlock).toContain('backdrop-filter');

    const categoryBlock = getCssBlock(statisticsCss, /\.statistics-category-nav\s*\{([\s\S]*?)\n\}/);
    expect(categoryBlock).toContain('var(--statistics-glass-condensation-mist)');
    expect(categoryBlock).toContain('backdrop-filter');

    const summaryBlock = getCssBlock(statisticsCss, /^\.statistics-summary-band\s*\{([\s\S]*?)\n\}/m);
    expect(summaryBlock).toContain('var(--statistics-glass-condensation-mist)');
    expect(summaryBlock).toContain('backdrop-filter');

    const cardShellBlock = getCssBlock(
      statisticsCss,
      /\.statistics-metric-card,\s*\.statistics-chart-card,\s*\.statistics-detail-card,\s*\.statistics-progress-kpi\s*\{([\s\S]*?)\n\}/,
    );
    expect(cardShellBlock).toContain('var(--statistics-glass-condensation-mist)');
    expect(cardShellBlock).toContain('var(--statistics-glass-condensation-droplets)');
    expect(cardShellBlock).toContain('var(--statistics-glass-condensation-streaks)');
    expect(cardShellBlock).toContain('backdrop-filter');

    const projectRowsBlock = getCssBlock(
      statisticsCss,
      /\.statistics-project-row,\s*\.statistics-record-row,\s*\.statistics-factor-row\s*\{([\s\S]*?)\n\}/,
    );
    expect(projectRowsBlock).not.toContain('statistics-glass-condensation');
    expect(projectRowsBlock).not.toContain('backdrop-filter');

    const heatmapCellBlock = getCssBlock(statisticsCss, /\.statistics-heatmap-grid span\s*\{([\s\S]*?)\n\}/);
    expect(heatmapCellBlock).not.toContain('statistics-glass-condensation');
    expect(heatmapCellBlock).not.toContain('backdrop-filter');

    const chartPlotBlock = getCssBlock(statisticsCss, /\.statistics-chart-card__plot\s*\{([\s\S]*?)\n\}/);
    expect(chartPlotBlock).not.toContain('statistics-glass-condensation');
    expect(chartPlotBlock).not.toContain('backdrop-filter');
  });

  it('pages horizontally with arrows and keyboard without cycling', () => {
    renderScene();

    fireEvent.click(screen.getByRole('button', { name: '进度追踪' }));
    expect(screen.getByTestId('statistics-section-pager')).toHaveTextContent('项目摘要');
    expect(screen.getByTestId('statistics-category-nav')).toHaveStyle('--statistics-category-index: 2');

    fireEvent.click(screen.getByRole('button', { name: '下一屏' }));
    expect(screen.getByTestId('statistics-section-pager')).toHaveTextContent('项目明细');

    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(screen.getByTestId('statistics-section-pager')).toHaveTextContent('贡献热力');

    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(screen.getByTestId('statistics-section-pager')).toHaveTextContent('贡献热力');

    fireEvent.keyDown(window, { key: 'ArrowLeft' });
    expect(screen.getByTestId('statistics-section-pager')).toHaveTextContent('项目明细');
  });

  it('does not intercept arrow keys while the date picker input is focused', () => {
    renderScene();

    fireEvent.click(screen.getByRole('button', { name: '进度追踪' }));
    const weekInput = screen.getByPlaceholderText('Select week');
    act(() => {
      weekInput.focus();
      fireEvent.keyDown(weekInput, { key: 'ArrowRight' });
    });

    expect(screen.getByTestId('statistics-section-pager')).toHaveTextContent('项目摘要');
  });

  it('keeps week and month range selectors from rendering duplicate range labels', () => {
    const { rerender } = renderScene();

    const weekPicker = screen.getByTestId('statistics-range-picker');
    expect(weekPicker).toHaveClass('statistics-range-picker--week');
    expect(weekPicker.querySelector('[data-testid="statistics-range-label"]')).not.toBeInTheDocument();
    expect(screen.getByPlaceholderText('Select week')).toHaveValue('2026 第 25 周');
    expect(screen.getByPlaceholderText('Select week')).not.toHaveValue(expect.stringMatching(/(?:st|nd|rd|th)/i));

    rerender(
      <StatisticsScene
        data={createDb()}
        rangeType="month"
        dateRange={[dayjs('2026-06-01'), dayjs('2026-06-30')]}
        onRangeTypeChange={vi.fn()}
        onDateRangeChange={vi.fn()}
        onExport={vi.fn()}
        startOfWeek={1}
      />,
    );

    const monthPicker = screen.getByTestId('statistics-range-picker');
    expect(monthPicker).toHaveClass('statistics-range-picker--month');
    expect(monthPicker.querySelector('[data-testid="statistics-range-label"]')).not.toBeInTheDocument();
    expect(screen.getByPlaceholderText('Select month')).toHaveValue('2026 年 06 月');
  });

  it('uses a single readable label for today and only the range picker for custom ranges', () => {
    const { rerender } = renderScene({
      rangeType: 'today',
      dateRange: [dayjs('2026-06-18'), dayjs('2026-06-18').endOf('day')],
    });

    expect(screen.getByTestId('statistics-range-picker')).toHaveClass('statistics-range-picker--today');
    expect(screen.getByTestId('statistics-range-label')).toHaveTextContent('2026-06-18');
    expect(screen.queryByPlaceholderText('Select week')).not.toBeInTheDocument();

    rerender(
      <StatisticsScene
        data={createDb()}
        rangeType="custom"
        dateRange={[dayjs('2026-06-01'), dayjs('2026-06-21')]}
        onRangeTypeChange={vi.fn()}
        onDateRangeChange={vi.fn()}
        onExport={vi.fn()}
        startOfWeek={1}
      />,
    );

    const customPicker = screen.getByTestId('statistics-range-picker');
    expect(customPicker).toHaveClass('statistics-range-picker--custom');
    expect(customPicker.querySelector('[data-testid="statistics-range-label"]')).not.toBeInTheDocument();
    expect(screen.getAllByPlaceholderText(/Start date|End date/)).toHaveLength(2);
  });

  it('keeps scroll containers restricted to the explicit card-level whitelist', () => {
    expect(STATISTICS_SCROLL_TEST_IDS).toContain('statistics-project-list-scroll');
    expect(isAllowedStatisticsScrollTestId('statistics-project-list-scroll')).toBe(true);
    expect(isAllowedStatisticsScrollTestId('statistics-horizontal-stage')).toBe(false);
    expect(isAllowedStatisticsScrollTestId('statistics-scroll-container')).toBe(false);

    renderScene();
    fireEvent.click(screen.getByRole('button', { name: '进度追踪' }));
    fireEvent.click(screen.getByRole('button', { name: '分页：进度追踪第 2 屏' }));

    expect(screen.getByTestId('statistics-project-list-scroll')).toHaveClass('transient-scrollbars');
    expect(screen.getByTestId('statistics-progress-records-scroll')).toHaveClass('transient-scrollbars');
  });

  it('keeps category and pager button accessible names distinct', () => {
    renderScene();

    fireEvent.click(screen.getByRole('button', { name: '进度追踪' }));

    expect(screen.getByTestId('statistics-category-nav').querySelector('[aria-label="进度追踪"]')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '分页：进度追踪第 1 屏' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '进度追踪第 1 屏' })).not.toBeInTheDocument();
  });
});
