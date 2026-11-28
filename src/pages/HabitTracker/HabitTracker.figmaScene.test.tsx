import '@testing-library/jest-dom';
import { fireEvent, render, screen } from '@testing-library/react';
import dayjs from 'dayjs';
import { describe, expect, it, vi } from 'vitest';
import type { Habit, HabitRecord } from '../../types';
import HabitTrackerScene from './HabitTrackerScene';

const nodeFs = (
  process as unknown as {
    getBuiltinModule: (moduleName: 'fs') => {
      readFileSync: (path: string, encoding: 'utf8') => string;
    };
  }
).getBuiltinModule('fs');
const habitSceneCss = nodeFs.readFileSync('src/pages/HabitTracker/HabitTrackerScene.css', 'utf8');

const habit: Habit = {
  id: 'habit-1',
  title: '晨间阅读',
  type: 'boolean',
  goal: 1,
  unit: '次',
  frequency: { type: 'daily' },
  timeOfDay: 'morning',
  archived: false,
  createdAt: '2026-08-01T00:00:00.000Z',
};

const record: HabitRecord = {
  id: 'record-1',
  habitId: habit.id,
  date: '2026-08-17',
  value: 1,
  completed: true,
};

describe('HabitTracker paper scene', () => {
  it('uses paper surfaces and keeps the desktop five-column habit layout', () => {
    expect(habitSceneCss).not.toContain('backdrop-filter');
    expect(habitSceneCss).not.toContain('--habit-glass');
    // 负向守卫：确认已删除的温室装饰不再出现。
    expect(habitSceneCss).not.toContain('greenhouse');
    expect(habitSceneCss).not.toContain('linear-gradient');
    expect(habitSceneCss).toContain('background: var(--lm-paper-surface)');
    expect(habitSceneCss).toMatch(
      /\.habit-tracker-scene__habit-card\s*\{[\s\S]*grid-template-columns: minmax\(64px, 72px\) minmax\(100px, 1\.05fr\) minmax\(90px, 132px\) minmax\(130px, 1\.15fr\) minmax\(96px, 118px\);/,
    );
    expect(habitSceneCss).not.toMatch(
      /@media \(max-width: 1280px\) \{[\s\S]*\.habit-tracker-scene__habit-card \{[^}]*grid-template-columns:/,
    );
  });

  it('renders paper habits with real records and preserves scene interactions', () => {
    const onCheckIn = vi.fn();
    const onAddHabit = vi.fn();
    const onTabChange = vi.fn();
    const onDateChange = vi.fn();
    const onViewStats = vi.fn();
    const { container } = render(
      <HabitTrackerScene
        habits={[habit]}
        records={[record]}
        selectedDate={dayjs('2026-08-17')}
        activeTab="dashboard"
        onTabChange={onTabChange}
        onDateChange={onDateChange}
        onCheckIn={onCheckIn}
        onViewStats={onViewStats}
        onStartFocus={vi.fn()}
        onAddHabit={onAddHabit}
        onEditHabit={vi.fn()}
        onDeleteHabit={vi.fn()}
        getRecord={(_habitId, date) => date.isSame(dayjs('2026-08-17'), 'day') ? record : undefined}
        calculateStreak={() => 7}
        isHabitDue={() => true}
        focusActive={false}
      />,
    );

    const scene = screen.getByTestId('habit-tracker-figma-scene');
    expect(scene).toHaveAttribute('data-material', 'paper');
    expect(scene).not.toHaveAttribute('data-background-asset');
    expect(screen.getByTestId('habit-scene-card-habit-1')).toHaveTextContent('连续 7 天');
    expect(screen.getByTestId('habit-scene-card-habit-1')).toHaveTextContent('近7天打卡');
    expect(screen.getByTestId('habit-scene-card-habit-1')).toHaveAttribute('data-material', 'paper');
    expect(container.querySelector('[data-figma-asset-name]')).toBeNull();
    expect(container.querySelector('img')).toBeNull();
    expect(screen.queryByText('习惯构成')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /全部展开/ })).not.toBeInTheDocument();
    expect(screen.queryByText(/小贴士/)).not.toBeInTheDocument();
    expect(screen.getByText('2026年8月')).toBeInTheDocument();
    expect(container.querySelector('input[type="date"]')).not.toBeInTheDocument();
    expect(container.querySelector('.habit-tracker-scene__date-picker.ant-picker')).toBeInTheDocument();

    const tabs = screen.getByTestId('habit-tracker-view-tabs');
    expect(tabs).toHaveAttribute('role', 'tablist');
    expect(tabs).toHaveAttribute('aria-label', '习惯页面视图');
    expect(screen.getByRole('tab', { name: /今日打卡/ })).toHaveAttribute('aria-controls', 'habit-tracker-panel-dashboard');
    expect(screen.getByRole('tab', { name: /习惯管理/ })).toHaveAttribute('aria-controls', 'habit-tracker-panel-manage');

    fireEvent.click(screen.getByRole('button', { name: /添加习惯/ }));
    expect(onAddHabit).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole('button', { name: '上个月' }));
    expect(onDateChange).toHaveBeenCalledWith(expect.objectContaining({}));
    fireEvent.click(screen.getByRole('button', { name: /取消晨间阅读打卡/ }));
    expect(onCheckIn).toHaveBeenCalledWith(habit);
    fireEvent.keyDown(screen.getAllByRole('button', { name: /晨间阅读/ })[0], { key: ' ' });
    expect(onViewStats).toHaveBeenCalledWith(habit);
    fireEvent.click(screen.getByRole('tab', { name: /习惯管理/ }));
    expect(onTabChange).toHaveBeenCalledWith('manage');
  });

  it('shows a paper empty state with the home 3D icon when no habits are due or managed', () => {
    const { container } = render(
      <HabitTrackerScene
        habits={[]}
        records={[]}
        selectedDate={dayjs('2026-08-17')}
        activeTab="dashboard"
        onTabChange={vi.fn()}
        onDateChange={vi.fn()}
        onCheckIn={vi.fn()}
        onViewStats={vi.fn()}
        onStartFocus={vi.fn()}
        onAddHabit={vi.fn()}
        onEditHabit={vi.fn()}
        onDeleteHabit={vi.fn()}
        getRecord={vi.fn()}
        calculateStreak={() => 0}
        isHabitDue={() => false}
        focusActive={false}
      />,
    );

    expect(screen.getByTestId('habit-tracker-scene-empty-dashboard')).toHaveAttribute('data-paper-empty-icon', 'cardHabits');
    expect(screen.getByText('今天没有安排习惯任务')).toBeInTheDocument();
    expect(container.querySelector('input[type="date"]')).not.toBeInTheDocument();
    expect(container.querySelector('[data-generated-ui-asset-name]')).toBeNull();
  });
});
