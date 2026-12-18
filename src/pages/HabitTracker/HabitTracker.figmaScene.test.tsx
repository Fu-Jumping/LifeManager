import '@testing-library/jest-dom';
import { fireEvent, render, screen, within } from '@testing-library/react';
import dayjs from 'dayjs';
import { afterEach, describe, expect, it, vi } from 'vitest';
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

const habit2: Habit = {
  id: 'habit-2',
  title: '晚间复盘',
  type: 'count',
  goal: 2,
  unit: '次',
  frequency: { type: 'daily' },
  timeOfDay: 'evening',
  archived: false,
  createdAt: '2026-08-01T00:00:00.000Z',
};

const archivedHabit: Habit = {
  id: 'habit-archived',
  title: '已归档习惯',
  type: 'boolean',
  goal: 1,
  unit: '次',
  frequency: { type: 'daily' },
  archived: true,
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

  afterEach(() => {
    vi.useRealTimers();
  });

  it('HAB-03 & dayStartHour: disables future check-ins, future calendar days, next month button, and resolves logical today', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 17, 2, 30, 0));

    const onCheckIn = vi.fn();
    const onDateChange = vi.fn();
    render(
      <HabitTrackerScene
        habits={[habit]}
        records={[]}
        selectedDate={dayjs('2026-12-17')}
        dayStartHour={4}
        activeTab="dashboard"
        onTabChange={vi.fn()}
        onDateChange={onDateChange}
        onCheckIn={onCheckIn}
        onViewStats={vi.fn()}
        onStartFocus={vi.fn()}
        onAddHabit={vi.fn()}
        onEditHabit={vi.fn()}
        onDeleteHabit={vi.fn()}
        getRecord={() => undefined}
        calculateStreak={() => 0}
        isHabitDue={() => true}
        focusActive={false}
      />,
    );

    // 2026-12-17 02:30 在 dayStartHour=4 时逻辑今天为 2026-12-16，因此 2026-12-17 属于未来日期
    const mainBtn = screen.getByRole('button', { name: /完成晨间阅读打卡（未到打卡日期）/ });
    expect(mainBtn).toBeDisabled();
    fireEvent.click(mainBtn);
    expect(onCheckIn).not.toHaveBeenCalled();

    // 近 7 天结尾固定不越过逻辑今天（12月16日），不应出现 12月17日 点阵
    expect(screen.getByLabelText(/12月16日 未打卡/)).toBeInTheDocument();
    expect(screen.queryByLabelText(/12月17日 未打卡/)).not.toBeInTheDocument();

    // 打卡月历中 12月17日 与「下个月」按钮不可点击
    const futureCalDay = screen.getByRole('button', { name: '12月17日（未到打卡日期）' });
    expect(futureCalDay).toBeDisabled();
    fireEvent.click(futureCalDay);
    const nextMonthBtn = screen.getByRole('button', { name: '下个月' });
    expect(nextMonthBtn).toBeDisabled();
    fireEvent.click(nextMonthBtn);
    expect(onDateChange).not.toHaveBeenCalled();

    // 点击「今天」按钮应切至逻辑今天 2026-12-16
    fireEvent.click(screen.getByRole('button', { name: /今天/ }));
    expect(onDateChange).toHaveBeenCalledTimes(1);
    expect(onDateChange.mock.calls[0][0].format('YYYY-MM-DD')).toBe('2026-12-16');
  });

  it('HAB-08: aggregates calendar cells across active habits without cancelled-record shadowing and uses real weekly overview stats', () => {
    // 2026-08-17 为周一，选中 2026-08-18（周二）
    const recordsList: HabitRecord[] = [
      // 8月17日：habit 已取消 (value=0, completed=false)，habit2 已完成 (completed=true) -> 应显示 has-record
      { id: 'r1', habitId: habit.id, date: '2026-08-17', value: 0, completed: false },
      { id: 'r2', habitId: habit2.id, date: '2026-08-17', value: 2, completed: true },
      // 重复记录同一 (habit2, 2026-08-17) 应去重
      { id: 'r2-dup', habitId: habit2.id, date: '2026-08-17', value: 2, completed: true },
      // 8月18日：habit 未完成 (value=0)，habit2 部分完成 (value=1 < goal 2) -> 应显示 is-partial
      { id: 'r3', habitId: habit.id, date: '2026-08-18', value: 0, completed: false },
      { id: 'r4', habitId: habit2.id, date: '2026-08-18', value: 1, completed: false },
      // 已归档习惯与已删除记录不应计入有效总打卡次数
      { id: 'r5', habitId: archivedHabit.id, date: '2026-08-10', value: 1, completed: true },
      { id: 'r6', habitId: habit.id, date: '2026-08-11', value: 1, completed: true, deletedAt: '2026-08-12T00:00:00.000Z' },
      // 上周一条有效完成记录（用于区分本周与总计）
      { id: 'r7', habitId: habit.id, date: '2026-08-10', value: 1, completed: true },
    ];

    const getRecord = (habitId: string, date: dayjs.Dayjs) => {
      const dateStr = date.format('YYYY-MM-DD');
      return recordsList.find((r) => r.habitId === habitId && r.date === dateStr && !r.deletedAt);
    };

    render(
      <HabitTrackerScene
        habits={[habit, habit2, archivedHabit]}
        records={recordsList}
        selectedDate={dayjs('2026-08-18')}
        activeTab="dashboard"
        onTabChange={vi.fn()}
        onDateChange={vi.fn()}
        onCheckIn={vi.fn()}
        onViewStats={vi.fn()}
        onStartFocus={vi.fn()}
        onAddHabit={vi.fn()}
        onEditHabit={vi.fn()}
        onDeleteHabit={vi.fn()}
        getRecord={getRecord}
        calculateStreak={() => 0}
        isHabitDue={() => true}
        focusActive={false}
      />,
    );

    const calDay17 = screen.getByRole('button', { name: '8月17日' });
    expect(calDay17).toHaveClass('has-record');
    expect(calDay17).not.toHaveClass('is-partial');

    const calDay18 = screen.getByRole('button', { name: '8月18日' });
    expect(calDay18).toHaveClass('is-partial');
    expect(calDay18).not.toHaveClass('has-record');

    // 本周概览：2 个有效每日习惯 × 7 天 = 14 项；本周完成 1 项（8月17日 habit2），打卡率 7%；有效去重总打卡次数 2 次（r2 + r7）
    const weeklyStrip = screen.getByLabelText('本周概览');
    expect(within(weeklyStrip).getByText('1 / 14')).toBeInTheDocument();
    expect(within(weeklyStrip).getByText((_, node) => node?.textContent === '7%')).toBeInTheDocument();
    expect(within(weeklyStrip).getByText((_, node) => node?.textContent === '2次')).toBeInTheDocument();
  });
});
