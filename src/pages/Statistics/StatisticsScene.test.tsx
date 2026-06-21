import dayjs from 'dayjs';
import { act, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';

import type { DBData } from '../../types';
import StatisticsScene from './StatisticsScene';
import { STATISTICS_SCROLL_TEST_IDS, isAllowedStatisticsScrollTestId } from './statisticsScrollContracts';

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

const renderScene = () => render(
  <StatisticsScene
    data={createDb()}
    rangeType="week"
    dateRange={[dayjs('2026-06-15'), dayjs('2026-06-21')]}
    onRangeTypeChange={vi.fn()}
    onDateRangeChange={vi.fn()}
    onExport={vi.fn()}
    startOfWeek={1}
  />,
);

describe('StatisticsScene Figma contracts', () => {
  it('uses migrated Figma assets for the scene, category nav, summary shelf, and export button', () => {
    renderScene();

    expect(screen.getByTestId('statistics-figma-scene')).toHaveAttribute('data-background-asset', 'mq4ojjn5-s4j7p12.png');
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

  it('keeps scroll containers restricted to the explicit card-level whitelist', () => {
    expect(STATISTICS_SCROLL_TEST_IDS).toContain('statistics-project-list-scroll');
    expect(isAllowedStatisticsScrollTestId('statistics-project-list-scroll')).toBe(true);
    expect(isAllowedStatisticsScrollTestId('statistics-horizontal-stage')).toBe(false);
    expect(isAllowedStatisticsScrollTestId('statistics-scroll-container')).toBe(false);

    renderScene();
    fireEvent.click(screen.getByRole('button', { name: '进度追踪' }));
    fireEvent.click(screen.getByRole('button', { name: '进度追踪第 2 屏' }));

    expect(screen.getByTestId('statistics-project-list-scroll')).toHaveClass('transient-scrollbars');
    expect(screen.getByTestId('statistics-progress-records-scroll')).toHaveClass('transient-scrollbars');
  });
});
