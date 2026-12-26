import dayjs from 'dayjs';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { DBData } from '../../types';
import StatisticsScene from './StatisticsScene';
import { STATISTICS_CATEGORIES } from './statisticsPageModel';

// 决策 S-4 / S-9：7 维度目录、徽标读数与速览三行全部来自真实区间聚合，不写死演示数值。
const PINNED_TODAY = '2026-12-23';
const today = dayjs(PINNED_TODAY);
const todayStr = today.format('YYYY-MM-DD');

const createDb = (): DBData => ({
  tasks: [
    {
      id: 'task-1',
      title: '阅读 30 页',
      status: 'completed',
      isDailyPlan: false,
      timeSpent: 0,
      dateMode: 'single',
      startDate: todayStr,
      quadrant: 'q1',
      createdAt: `${todayStr}T08:00:00.000Z`,
      updatedAt: `${todayStr}T08:00:00.000Z`,
    },
    {
      id: 'task-2',
      title: '整理周报',
      status: 'todo',
      isDailyPlan: false,
      timeSpent: 0,
      dateMode: 'single',
      startDate: today.startOf('week').add(1, 'day').format('YYYY-MM-DD'),
      quadrant: 'q2',
      createdAt: `${todayStr}T08:00:00.000Z`,
      updatedAt: `${todayStr}T08:00:00.000Z`,
    },
    {
      id: 'task-3',
      title: '买菜做饭',
      status: 'completed',
      isDailyPlan: false,
      timeSpent: 0,
      dateMode: 'single',
      startDate: todayStr,
      quadrant: 'q3',
      createdAt: `${todayStr}T08:00:00.000Z`,
      updatedAt: `${todayStr}T08:00:00.000Z`,
    },
  ],
  taskOccurrences: [],
  habits: [
    { id: 'h1', title: '早起一杯水', type: 'boolean', goal: 1, unit: '次', frequency: { type: 'daily' }, archived: false, createdAt: '' },
    { id: 'h2', title: '阅读', type: 'boolean', goal: 1, unit: '次', frequency: { type: 'daily' }, archived: false, createdAt: '' },
  ],
  habitRecords: [
    { id: 'hr1', habitId: 'h1', date: todayStr, value: 1, completed: true, createdAt: '', updatedAt: '' },
    { id: 'hr2', habitId: 'h2', date: todayStr, value: 1, completed: true, createdAt: '', updatedAt: '' },
  ],
  focusLogs: [
    { id: 'f1', taskId: 'task-1', date: todayStr, startTime: '09:00', endTime: '10:00', duration: 60, tag: '学习', createdAt: '', updatedAt: '' },
    { id: 'f2', taskId: 'task-2', date: todayStr, startTime: '14:00', endTime: '14:30', duration: 30, tag: '工作', createdAt: '', updatedAt: '' },
  ],
  progressRecords: [
    {
      id: 'p1',
      taskId: 'proj-1',
      date: todayStr,
      delta: 4,
      unitType: 'count',
      createdAt: '',
      updatedAt: '',
    },
  ],
  countdowns: [],
  journals: {},
  dailyStats: [],
  courses: [],
  courseExceptions: [],
  semesters: [],
  weeklyReviews: [],
  sleepRecords: [
    {
      id: 's1',
      date: todayStr,
      bedTime: '23:00',
      wakeTime: '07:00',
      duration: 480,
      quality: 4,
      tags: ['exercise'],
      createdAt: '',
      updatedAt: '',
    },
  ],
  dietRecords: [],
  waterRecords: [
    {
      id: 'w1',
      date: todayStr,
      amount: 2100,
      goal: 2000,
      goalUpdatedAt: '',
      intakes: [],
      createdAt: '',
      updatedAt: '',
    },
  ],
  settings: {
    general: {},
    schedule: { startOfWeek: 1 },
    focus: {},
    notifications: {},
    interface: {},
    diet: {},
  } as unknown as DBData['settings'],
});

const renderScene = (overrides: Partial<React.ComponentProps<typeof StatisticsScene>> = {}) => render(
  <StatisticsScene
    data={overrides.data ?? createDb()}
    rangeType={overrides.rangeType ?? 'week'}
    dateRange={overrides.dateRange ?? [today.startOf('week'), today.endOf('week')]}
    onRangeTypeChange={vi.fn()}
    onDateRangeChange={vi.fn()}
    onExport={vi.fn()}
    startOfWeek={1}
    initialCategoryKey={overrides.initialCategoryKey}
  />,
);

describe('StatisticsScene categories（原型 7 维目录）', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(`${PINNED_TODAY}T12:00:00`));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('renders all seven prototype dimensions in order with full labels', () => {
    renderScene();

    const items = document.querySelectorAll('.tm-rail-item');
    expect(items).toHaveLength(STATISTICS_CATEGORIES.length);
    STATISTICS_CATEGORIES.forEach((category, index) => {
      expect(items[index].textContent).toContain(category.fullLabel);
    });
    expect(screen.getByRole('button', { name: /全部总览/ })).toHaveAttribute('aria-pressed', 'true');
  });

  it('derives rail badges from the injected range data', () => {
    renderScene({ rangeType: 'week', dateRange: [today.startOf('week'), today.endOf('week')] });

    expect(screen.getByTestId('stat-badge-all')).toHaveTextContent('总表');
    // 专注 90 分钟 = 1.5h
    expect(screen.getByTestId('stat-badge-focus')).toHaveTextContent('1.5h');
    // 2 / 3 项任务完成 = 67%
    expect(screen.getByTestId('stat-badge-tasks')).toHaveTextContent('67%');
    // 习惯 2 次打卡 /（2 项 × 区间天数）
    expect(screen.getByTestId('stat-badge-habits').textContent).toMatch(/^2 \/ \d+$/);
    // 平均睡眠 480 分钟 = 8.0h
    expect(screen.getByTestId('stat-badge-sleep')).toHaveTextContent('8.0h');
    // 饮水 2100mL = 2.1L
    expect(screen.getByTestId('stat-badge-diet')).toHaveTextContent('2.1L');
  });

  it('updates the highlight title when the range changes to today', () => {
    const { rerender } = renderScene({ rangeType: 'week', dateRange: [today.startOf('week'), today.endOf('week')] });
    expect(screen.getByTestId('stat-rail-highlights-title')).toHaveTextContent('本周速览');

    rerender(
      <StatisticsScene
        data={createDb()}
        rangeType="today"
        dateRange={[today.startOf('day'), today.endOf('day')]}
        onRangeTypeChange={vi.fn()}
        onDateRangeChange={vi.fn()}
        onExport={vi.fn()}
        startOfWeek={1}
      />,
    );

    expect(screen.getByTestId('stat-rail-highlights-title')).toHaveTextContent('今日速览');
    const rows = screen.getByTestId('stat-rail-highlights').querySelectorAll('.stat-rail-highlights__row');
    expect(rows).toHaveLength(3);
    expect(rows[0].textContent).toContain('专注较昨日');
  });

  it('supports the diet initial category from the health page jump (公共导航合同)', () => {
    renderScene({ initialCategoryKey: 'diet' });

    expect(screen.getByTestId('statistics-figma-scene')).toHaveAttribute('data-category', 'diet');
    expect(screen.getByRole('button', { name: /饮食与饮水/ })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('stat-center-stage')).toHaveTextContent('饮水分布');
  });
});
