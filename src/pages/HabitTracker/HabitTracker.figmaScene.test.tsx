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
const pcPrototypeCss = nodeFs.readFileSync('src/pages/ProjectCompanion/pc-prototype.css', 'utf8');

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
  it('uses paper tokens and keeps the prototype flat habit row grid', () => {
    expect(pcPrototypeCss).not.toContain('backdrop-filter');
    expect(pcPrototypeCss).not.toContain('--habit-glass');
    // 负向守卫：确认已删除的温室装饰不再出现。
    expect(pcPrototypeCss).not.toContain('greenhouse');
    expect(pcPrototypeCss).not.toContain('linear-gradient');
    expect(pcPrototypeCss).toContain('var(--lm-paper-surface)');
    // 原型习惯行栅格（原型行 16425-16434）与七天点阵（原型行 16489-16493）。
    expect(pcPrototypeCss).toMatch(
      /\.pc-shell \.pc-habit-row\s*\{[\s\S]*?grid-template-columns: 3px minmax\(200px, 1fr\) auto auto;/,
    );
    expect(pcPrototypeCss).toMatch(
      /\.pc-shell \.pc-habit-days\s*\{[\s\S]*?grid-template-columns: repeat\(7, 30px\);/,
    );
  });

  it('renders flat habit rows with real records and preserves scene interactions', () => {
    const onCheckIn = vi.fn();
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
        onAddHabit={vi.fn()}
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

    // 原型 stage-head（3D 贴图 + h2）+ KPI 带。
    expect(screen.getByText('习惯打卡')).toBeInTheDocument();
    expect(container.querySelector('img.board-glyph')).not.toBeNull();
    // 真实连续天数（无假 7 兜底）：calculateStreak mock 返回 7。
    expect(screen.getByTestId('habit-scene-card-habit-1')).toHaveTextContent('连续 7 天');
    expect(screen.getByTestId('habit-scene-card-habit-1')).toHaveAttribute('data-material', 'paper');
    // 近 7 天打卡点（LOCATIONS 4.0.3 合同）：以选中日收尾的滚动 7 天窗口。
    expect(screen.getByLabelText('晨间阅读 最近七天打卡')).toBeInTheDocument();
    expect(screen.getByLabelText(/8月17日 已完成，记录 1次/)).toBeInTheDocument();
    expect(screen.getByLabelText(/8月11日 未打卡/)).toBeInTheDocument();
    // 原型格子下方无小字（原型行 33729-33749），当日数值只进入无障碍名。
    expect(screen.getByTestId('habit-scene-card-habit-1').querySelector('.pc-habit-daycol__val')).toBeNull();

    // 二级页签与日期工具行（决策 P-4 落 stage-head 区）。
    const tabs = screen.getByTestId('habit-tracker-view-tabs');
    expect(tabs).toHaveAttribute('role', 'tablist');
    expect(tabs).toHaveAttribute('aria-label', '习惯页面视图');
    expect(screen.getByRole('tab', { name: /今日打卡/ })).toHaveAttribute('aria-controls', 'habit-tracker-panel-dashboard');
    expect(screen.getByRole('tab', { name: /习惯管理/ })).toHaveAttribute('aria-controls', 'habit-tracker-panel-manage');
    expect(container.querySelector('input[type="date"]')).not.toBeInTheDocument();
    expect(container.querySelector('.habit-tracker-scene__date-picker.ant-picker')).toBeInTheDocument();

    // 打卡月历（跨月导航）与点阵交互。
    expect(screen.getByText('2026年8月')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '上个月' }));
    expect(onDateChange).toHaveBeenCalledWith(expect.objectContaining({}));
    fireEvent.click(screen.getByRole('button', { name: /取消晨间阅读打卡/ }));
    expect(onCheckIn).toHaveBeenCalledWith(habit);
    fireEvent.click(screen.getByRole('button', { name: '晨间阅读统计' }));
    expect(onViewStats).toHaveBeenCalledWith(habit);
    fireEvent.click(screen.getByRole('tab', { name: /习惯管理/ }));
    expect(onTabChange).toHaveBeenCalledWith('manage');
  });

  it('never fakes a 7-day streak when the real streak is zero (铁律 3：不写假数据)', () => {
    render(
      <HabitTrackerScene
        habits={[habit]}
        records={[record]}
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
        getRecord={(_habitId, date) => date.isSame(dayjs('2026-08-17'), 'day') ? record : undefined}
        calculateStreak={() => 0}
        isHabitDue={() => true}
        focusActive={false}
      />,
    );

    // 当天已打卡但真实连续为 0 时，显示真实 0，不再回落旧版写死的 7。
    expect(screen.getByTestId('habit-scene-card-habit-1')).toHaveTextContent('连续 0 天');
    expect(screen.getByTestId('habit-scene-card-habit-1').textContent).not.toContain('连续 7 天');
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
