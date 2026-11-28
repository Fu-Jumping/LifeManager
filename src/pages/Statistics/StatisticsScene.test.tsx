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
const statisticsSource = nodeFs.readFileSync('src/pages/Statistics/StatisticsScene.tsx', 'utf8');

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

describe('StatisticsScene paper contracts', () => {
  it('renders a full-bleed paper workbench without any greenhouse background contract', () => {
    renderScene();

    const scene = screen.getByTestId('statistics-figma-scene');
    expect(scene).toHaveAttribute('data-surface', 'paper');
    expect(scene).not.toHaveAttribute('data-background-source');
    expect(scene).not.toHaveAttribute('data-background-asset');
    expect(scene).toHaveClass('paper-page--workbench');
    expect(document.querySelector('.statistics-figma-scene__lower-bg')).not.toBeInTheDocument();
    expect(screen.getByTestId('statistics-workspace')).toBeInTheDocument();
    expect(screen.getByTestId('statistics-export-button')).toHaveTextContent('导出统计图');
    expect(screen.getByTestId('statistics-export-button')).toHaveClass('paper-button');
    expect(screen.getByTestId('statistics-export-button').querySelector('img')).not.toBeInTheDocument();
    expect(document.body.innerHTML).not.toContain('.figma');
    expect(document.body.innerHTML).not.toContain('data-asset-name=');
  });

  it('keeps short category labels and full accessible names', () => {
    renderScene();

    expect(screen.getByRole('tab', { name: '全部总览' })).toHaveTextContent('全部');
    expect(screen.getByRole('tab', { name: '专注与习惯' })).toHaveTextContent('专注');
    expect(screen.getByRole('tab', { name: '进度追踪' })).toHaveTextContent('项目');
    expect(screen.getByRole('tab', { name: '睡眠分析' })).toHaveTextContent('睡眠');
    expect(screen.getByRole('tab', { name: '饮食健康' })).toHaveTextContent('饮食');
    expect(screen.getByTestId('statistics-category-nav')).toHaveAttribute('aria-label', '统计分类');
  });

  it('uses only paper tokens and paper chart accents in CSS and source', () => {
    const sceneBlock = getCssBlock(statisticsCss, /\.statistics-figma-scene\s*\{([\s\S]*?)\n\}/);
    expect(sceneBlock).toContain('background: var(--lm-paper-bg)');
    expect(sceneBlock).toContain('animation: statistics-paper-enter var(--lm-paper-motion-base)');
    expect(sceneBlock).not.toContain('backdrop-filter');

    const workspaceBlock = getCssBlock(statisticsCss, /\.statistics-workspace\s*\{([\s\S]*?)\n\}/);
    expect(workspaceBlock).toContain('width: min(calc(100% - 32px), 1500px)');
    expect(workspaceBlock).toContain('transform: translateX(-50%)');
    expect(workspaceBlock).not.toContain('var(--greenhouse-');
    expect(workspaceBlock).not.toContain('box-shadow');

    const cardBlock = getCssBlock(
      statisticsCss,
      /\.statistics-metric-card,\s*\.statistics-chart-card,\s*\.statistics-detail-card,\s*\.statistics-progress-kpi\s*\{([\s\S]*?)\n\}/,
    );
    expect(cardBlock).toContain('border-radius: var(--lm-paper-radius-md, 12px)');
    expect(cardBlock).toContain('background: var(--lm-paper-surface, #fff)');
    expect(cardBlock).toContain('box-shadow: none');

    expect(statisticsCss).not.toContain('condensation');
    expect(statisticsCss).not.toContain('backdrop-filter');
    // 负向守卫：确认已删除的温室素材路径与变量不再出现。
    expect(statisticsCss).not.toContain('figma-greenhouse');
    expect(statisticsCss).not.toContain('--greenhouse-');
    expect(statisticsCss).not.toContain('--statistics-glass-');
    expect(statisticsCss).not.toContain('linear-gradient');
    expect(statisticsCss).toContain('var(--lm-paper-accent');

    expect(statisticsSource).not.toContain('figmaGreenhouseAssets');
    expect(statisticsSource).not.toContain('figmaGreenhouseAssetGroups');
    expect(statisticsSource).not.toContain('GreenhouseSegmentedControl');
    // 负向守卫：确认已删除的温室浮动面板引用不再出现。
    expect(statisticsSource).not.toContain('greenhouseModalFloatingPanelClassNames');
    expect(statisticsSource).not.toContain('data-background-source');
    expect(statisticsSource).toContain("getPropertyValue('--lm-paper-accent')");
  });

  it('pages horizontally with arrows and keyboard without cycling', () => {
    renderScene();

    fireEvent.click(screen.getByRole('tab', { name: '进度追踪' }));
    expect(screen.getByTestId('statistics-section-pager')).toHaveTextContent('项目摘要');
    expect(screen.getByRole('tab', { name: '进度追踪' })).toHaveAttribute('aria-selected', 'true');

    fireEvent.click(screen.getByRole('button', { name: '下一屏' }));
    expect(screen.getByTestId('statistics-section-pager')).toHaveTextContent('项目明细');

    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(screen.getByTestId('statistics-section-pager')).toHaveTextContent('贡献热力');

    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(screen.getByTestId('statistics-section-pager')).toHaveTextContent('贡献热力');
    expect(screen.getByRole('button', { name: '下一屏' })).toBeDisabled();

    fireEvent.keyDown(window, { key: 'ArrowLeft' });
    expect(screen.getByTestId('statistics-section-pager')).toHaveTextContent('项目明细');

    expect(screen.getByTestId('statistics-horizontal-stage')).toHaveAttribute('data-active-category', 'progress');
  });

  it('does not intercept arrow keys while the date picker input is focused', () => {
    renderScene();

    fireEvent.click(screen.getByRole('tab', { name: '进度追踪' }));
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
    fireEvent.click(screen.getByRole('tab', { name: '进度追踪' }));
    fireEvent.click(screen.getByRole('button', { name: '分页：进度追踪第 2 屏' }));

    expect(screen.getByTestId('statistics-project-list-scroll')).toHaveClass('transient-scrollbars');
    expect(screen.getByTestId('statistics-progress-records-scroll')).toHaveClass('transient-scrollbars');
  });

  it('keeps category and pager button accessible names distinct', () => {
    renderScene();

    fireEvent.click(screen.getByRole('tab', { name: '进度追踪' }));

    expect(screen.getByTestId('statistics-category-nav').querySelector('[aria-label="进度追踪"]')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '分页：进度追踪第 1 屏' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '进度追踪第 1 屏' })).not.toBeInTheDocument();
  });
});
