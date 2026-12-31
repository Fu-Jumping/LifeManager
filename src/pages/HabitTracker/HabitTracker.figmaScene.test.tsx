import '@testing-library/jest-dom';
import { App as AntdApp } from 'antd';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import dayjs from 'dayjs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Habit, HabitRecord } from '../../types';
import { MAX_SAFE_PROGRESS_VALUE } from '../../utils/progressTime';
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
    // T07-01：2 个应打卡习惯仅完成 1 个，应标为部分完成（is-partial）而非全部完成（has-record）
    expect(calDay17).toHaveClass('is-partial');
    expect(calDay17).not.toHaveClass('has-record');

    const calDay18 = screen.getByRole('button', { name: '8月18日' });
    expect(calDay18).toHaveClass('is-partial');
    expect(calDay18).not.toHaveClass('has-record');

    // 本周概览：2 个有效每日习惯 × 7 天 = 14 项；本周完成 1 项（8月17日 habit2），打卡率 7%；有效去重总打卡次数 2 次（r2 + r7）
    const weeklyStrip = screen.getByLabelText('本周概览');
    expect(within(weeklyStrip).getByText('1 / 14')).toBeInTheDocument();
    expect(within(weeklyStrip).getByText((_, node) => node?.textContent === '7%')).toBeInTheDocument();
    expect(within(weeklyStrip).getByText((_, node) => node?.textContent === '2次')).toBeInTheDocument();
  });

  it('shows numeric progress, quick +1 / popover input, Popconfirm delete, past-date 当日 copy, and rail dueHabits sync', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 7, 18, 10, 0, 0));

    const onCheckIn = vi.fn();
    const onDeleteHabit = vi.fn();
    const onTabChange = vi.fn();
    const host = document.createElement('aside');
    document.body.appendChild(host);

    let rerenderScene!: (ui: React.ReactElement) => void;
    try {
      const rendered = render(
        <HabitTrackerScene
          habits={[habit2, { ...habit, id: 'habit-not-due', title: '非今日习惯' }]}
          records={[{ id: 'r-num', habitId: habit2.id, date: '2026-08-17', value: 1, completed: false }]}
          selectedDate={dayjs('2026-08-17')}
          activeTab="manage"
          onTabChange={onTabChange}
          onDateChange={vi.fn()}
          onCheckIn={onCheckIn}
          onViewStats={vi.fn()}
          onStartFocus={vi.fn()}
          onAddHabit={vi.fn()}
          onEditHabit={vi.fn()}
          onDeleteHabit={onDeleteHabit}
          getRecord={(id, date) => (id === habit2.id && date.isSame(dayjs('2026-08-17'), 'day')
            ? { id: 'r-num', habitId: habit2.id, date: '2026-08-17', value: 1, completed: false }
            : undefined)}
          calculateStreak={() => 0}
          isHabitDue={(item) => item.id === habit2.id}
          focusActive={false}
          railNode={host}
          railVisible
        />,
      );
      rerenderScene = rendered.rerender;

      // 左栏徽标对齐 dueHabits.length (1 项) 并显示过去日期「当日」文案
      expect(host.textContent).toContain('1 项');
      expect(host.textContent).toContain('当日待打卡');
      expect(host.textContent).toContain('当日已完成');

      // 在管理页签点击左栏筛选，切回 dashboard
      fireEvent.click(within(host).getByRole('button', { name: /全部习惯/ }));
      expect(onTabChange).toHaveBeenCalledWith('dashboard');
    } finally {
      document.body.removeChild(host);
    }

    // dashboard 渲染数值进度、+1、数值弹窗及 Popconfirm 删除确认
    rerenderScene(
      <HabitTrackerScene
        habits={[habit2]}
        records={[{ id: 'r-num', habitId: habit2.id, date: '2026-08-17', value: 1, completed: false }]}
        selectedDate={dayjs('2026-08-17')}
        activeTab="dashboard"
        onTabChange={vi.fn()}
        onDateChange={vi.fn()}
        onCheckIn={onCheckIn}
        onViewStats={vi.fn()}
        onStartFocus={vi.fn()}
        onAddHabit={vi.fn()}
        onEditHabit={vi.fn()}
        onDeleteHabit={onDeleteHabit}
        getRecord={() => ({ id: 'r-num', habitId: habit2.id, date: '2026-08-17', value: 1, completed: false })}
        calculateStreak={() => 0}
        isHabitDue={() => true}
        focusActive={false}
      />,
    );

    const card = screen.getByTestId('habit-scene-card-habit-2');
    expect(card.textContent).toContain('当日 1 / 2 次');
    expect(card.querySelector('.pc-habit-daycol__val')).toBeNull();
    expect(screen.getByRole('button', { name: /完成晚间复盘打卡/ })).toHaveTextContent('当日打卡');
    expect(screen.getByRole('button', { name: /完成晚间复盘打卡/ })).toHaveAttribute('aria-pressed', 'false');

    fireEvent.click(screen.getByRole('button', { name: '增加晚间复盘进度' }));
    expect(onCheckIn).toHaveBeenCalledWith(habit2, 2);

    // Popconfirm 删除保护
    vi.useRealTimers();
    fireEvent.click(screen.getByRole('button', { name: '删除 晚间复盘' }));
    expect(onDeleteHabit).not.toHaveBeenCalled();
    const confirmDeleteBtn = await screen.findByRole('button', { name: /^删\s*除$/ });
    fireEvent.click(confirmDeleteBtn);
    expect(onDeleteHabit).toHaveBeenCalledWith(habit2);
  });

  it('HLTH-15 & HLTH-16 (D-08): respects startOfWeek=0 for calendar headers and disables non-due rest day dots', () => {
    vi.useFakeTimers();
    // 2026-08-23 为周日 (day=0)
    vi.setSystemTime(new Date(2026, 7, 23, 10, 0, 0));

    const weeklyHabit: Habit = {
      id: 'h-mwf',
      title: '周一三五训练',
      type: 'boolean',
      goal: 1,
      unit: '次',
      frequency: { type: 'weekly', days: [1, 3, 5] },
      archived: false,
      createdAt: '2026-08-01T00:00:00.000Z',
    };
    const onCheckIn = vi.fn();

    render(
      <HabitTrackerScene
        habits={[weeklyHabit]}
        records={[]}
        selectedDate={dayjs('2026-08-21')}
        startOfWeek={0}
        activeTab="dashboard"
        onTabChange={vi.fn()}
        onDateChange={vi.fn()}
        onCheckIn={onCheckIn}
        onViewStats={vi.fn()}
        onStartFocus={vi.fn()}
        onAddHabit={vi.fn()}
        onEditHabit={vi.fn()}
        onDeleteHabit={vi.fn()}
        getRecord={() => undefined}
        calculateStreak={() => 0}
        isHabitDue={(_h, date) => [1, 3, 5].includes(date.day())}
        focusActive={false}
      />,
    );

    // 周日起始表头应为 日 一 二 三 四 五 六
    const headers = Array.from(document.querySelectorAll('.pc-habit-cal-weekday')).map((el) => el.textContent);
    expect(headers).toEqual(['日', '一', '二', '三', '四', '五', '六']);

    // 近 7 天点阵中非排期日（周四 8月20日）应置灰标为休息日并禁用点击
    const restDot = screen.getByRole('button', { name: /8月20日 休息日/ });
    expect(restDot).toHaveClass('is-rest');
    expect(restDot).toBeDisabled();
    fireEvent.click(restDot);
    expect(onCheckIn).not.toHaveBeenCalled();

    // 排期日（周五 8月21日）可正常点击打卡
    const dueDot = screen.getByRole('button', { name: /8月21日 未打卡/ });
    expect(dueDot).not.toBeDisabled();
    fireEvent.click(dueDot);
    expect(onCheckIn).toHaveBeenCalledTimes(1);
  });

  it('PC-11: rejects overflowing or non-numeric popover inputs without silently resetting progress to 0, while allowing intentional 0', async () => {
    const onCheckIn = vi.fn();
    const numericHabit: Habit = {
      ...habit2,
      id: 'h-water',
      title: '喝水',
      goal: 8,
      unit: '杯',
    };
    const existingRecord: HabitRecord = {
      id: 'rec-water',
      habitId: numericHabit.id,
      date: '2026-08-17',
      value: 5,
      completed: false,
    };

    render(
      <AntdApp>
        <HabitTrackerScene
          habits={[numericHabit]}
          records={[existingRecord]}
          selectedDate={dayjs('2026-08-17')}
          activeTab="dashboard"
          onTabChange={vi.fn()}
          onDateChange={vi.fn()}
          onCheckIn={onCheckIn}
          onViewStats={vi.fn()}
          onStartFocus={vi.fn()}
          onAddHabit={vi.fn()}
          onEditHabit={vi.fn()}
          onDeleteHabit={vi.fn()}
          getRecord={() => existingRecord}
          calculateStreak={() => 0}
          isHabitDue={() => true}
          focusActive={false}
        />
      </AntdApp>,
    );

    fireEvent.click(screen.getByRole('button', { name: '修改喝水进度' }));
    const input = (await screen.findByRole('spinbutton', { name: '喝水数值' })) as HTMLInputElement;
    expect(input).toHaveAttribute('aria-valuemax', String(MAX_SAFE_PROGRESS_VALUE));

    // 1. 溢出值 1e309：警告并拦截，不得静默清零为 0
    fireEvent.change(input, { target: { value: '1e309' } });
    fireEvent.click(screen.getByRole('button', { name: '确定' }));
    await waitFor(() => {
      expect(screen.getByText('输入数值超出允许范围')).toBeInTheDocument();
    });
    expect(onCheckIn).not.toHaveBeenCalled();

    // 2. 超大有限值 1e308：同样拦截不落库
    fireEvent.change(input, { target: { value: '1e308' } });
    fireEvent.keyDown(input, { key: 'Enter', code: 'Enter', keyCode: 13 });
    expect(onCheckIn).not.toHaveBeenCalled();

    // 3. 无效文本 'abc'：提示有效数值且不把原进度清零
    fireEvent.change(input, { target: { value: 'abc' } });
    fireEvent.click(screen.getByRole('button', { name: '确定' }));
    await waitFor(() => {
      expect(screen.getByText('请输入有效的打卡数值')).toBeInTheDocument();
    });
    expect(onCheckIn).not.toHaveBeenCalled();

    // 4. 明确输入 0 并确认：正常提交 0 取消打卡
    fireEvent.change(input, { target: { value: '0' } });
    fireEvent.click(screen.getByRole('button', { name: '确定' }));
    expect(onCheckIn).toHaveBeenCalledTimes(1);
    expect(onCheckIn).toHaveBeenCalledWith(numericHabit, 0);
  });

  it('T07-01: applies has-record only when all due habits on that day are completed, and is-partial for partial completion', () => {
    const habit3: Habit = {
      id: 'habit-3',
      title: '夜间拉伸',
      type: 'boolean',
      goal: 1,
      unit: '次',
      frequency: { type: 'daily' },
      archived: false,
      createdAt: '2026-08-01T00:00:00.000Z',
    };
    const recordsList: HabitRecord[] = [
      // 8月16日：3 项应打卡习惯全部完成 -> has-record
      { id: 'full-1', habitId: habit.id, date: '2026-08-16', value: 1, completed: true },
      { id: 'full-2', habitId: habit2.id, date: '2026-08-16', value: 2, completed: true },
      { id: 'full-3', habitId: habit3.id, date: '2026-08-16', value: 1, completed: true },
      // 8月17日：3 项仅完成 1 项 -> is-partial
      { id: 'part-1', habitId: habit.id, date: '2026-08-17', value: 1, completed: true },
    ];

    render(
      <HabitTrackerScene
        habits={[habit, habit2, habit3]}
        records={recordsList}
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
        getRecord={(habitId, date) => recordsList.find((r) => r.habitId === habitId && r.date === date.format('YYYY-MM-DD'))}
        calculateStreak={() => 0}
        isHabitDue={() => true}
        focusActive={false}
      />,
    );

    const fullDay = screen.getByRole('button', { name: '8月16日' });
    expect(fullDay).toHaveClass('has-record');
    expect(fullDay).not.toHaveClass('is-partial');

    const partialDay = screen.getByRole('button', { name: '8月17日' });
    expect(partialDay).toHaveClass('is-partial');
    expect(partialDay).not.toHaveClass('has-record');
  });

  it('T07-11 & T07-13: ignores Enter in numeric popover while pending check-in lock is active without closing, and dismisses popover when tab becomes inactive', async () => {
    const numericHabit: Habit = {
      id: 'habit-num-lock',
      title: '背单词',
      type: 'count',
      goal: 50,
      unit: '个',
      frequency: { type: 'daily' },
      archived: false,
      createdAt: '2026-08-01T00:00:00.000Z',
    };
    const onCheckIn = vi.fn();

    const { rerender } = render(
      <AntdApp>
        <HabitTrackerScene
          habits={[numericHabit]}
          records={[]}
          selectedDate={dayjs('2026-08-17')}
          activeTab="dashboard"
          active
          pendingCheckInKeys={new Set()}
          onTabChange={vi.fn()}
          onDateChange={vi.fn()}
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
        />
      </AntdApp>,
    );

    fireEvent.click(screen.getByRole('button', { name: '修改背单词进度' }));
    const input = (await screen.findByRole('spinbutton', { name: '背单词数值' })) as HTMLInputElement;
    fireEvent.change(input, { target: { value: '30' } });

    // 保存锁激活时：弹出框保持打开不丢输入，按 Enter 不提交也不关闭
    rerender(
      <AntdApp>
        <HabitTrackerScene
          habits={[numericHabit]}
          records={[]}
          selectedDate={dayjs('2026-08-17')}
          activeTab="dashboard"
          active
          pendingCheckInKeys={new Set(['habit-num-lock::2026-08-17'])}
          onTabChange={vi.fn()}
          onDateChange={vi.fn()}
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
        />
      </AntdApp>,
    );

    expect(screen.getByRole('spinbutton', { name: '背单词数值' })).toBeDisabled();
    expect(screen.getByRole('spinbutton', { name: '背单词数值' })).toHaveValue('30');
    fireEvent.keyDown(screen.getByRole('spinbutton', { name: '背单词数值' }), { key: 'Enter', code: 'Enter', keyCode: 13 });
    expect(onCheckIn).not.toHaveBeenCalled();
    expect(screen.getByRole('spinbutton', { name: '背单词数值' })).toBeInTheDocument();

    // T07-13: 切换工作台页签使 active=false 时自动关闭行内数值浮层
    rerender(
      <AntdApp>
        <HabitTrackerScene
          habits={[numericHabit]}
          records={[]}
          selectedDate={dayjs('2026-08-17')}
          activeTab="dashboard"
          active={false}
          pendingCheckInKeys={new Set()}
          onTabChange={vi.fn()}
          onDateChange={vi.fn()}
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
        />
      </AntdApp>,
    );

    await waitFor(() => {
      const triggerBtn = screen.getByRole('button', { name: '修改背单词进度' });
      expect(triggerBtn).not.toHaveClass('ant-popover-open');
      const popoverEl = screen.queryByRole('spinbutton', { name: '背单词数值' })?.closest('.ant-popover');
      expect(
        !popoverEl
        || popoverEl.classList.contains('ant-popover-hidden')
        || popoverEl.classList.contains('ant-zoom-big-leave'),
      ).toBe(true);
    });
  });

  it('keeps the second numeric habit popover open when switching directly from another open numeric popover', async () => {
    const onCheckIn = vi.fn();
    const waterHabit: Habit = {
      id: 'habit-water-switch',
      title: '喝水',
      type: 'count',
      goal: 8,
      unit: '杯',
      frequency: { type: 'daily' },
      archived: false,
      createdAt: '2026-08-01T00:00:00.000Z',
    };

    render(
      <AntdApp>
        <HabitTrackerScene
          habits={[habit2, waterHabit]}
          records={[]}
          selectedDate={dayjs('2026-08-17')}
          activeTab="dashboard"
          active
          onTabChange={vi.fn()}
          onDateChange={vi.fn()}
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
        />
      </AntdApp>,
    );

    fireEvent.click(screen.getByRole('button', { name: '修改晚间复盘进度' }));
    expect(await screen.findByRole('spinbutton', { name: '晚间复盘数值' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '修改喝水进度' }));
    const waterInput = (await screen.findByRole('spinbutton', { name: '喝水数值' })) as HTMLInputElement;
    expect(waterInput).toBeInTheDocument();

    fireEvent.change(waterInput, { target: { value: '6' } });
    const waterPopover = waterInput.closest('.progress-task-inline-editor-paper') as HTMLElement;
    fireEvent.click(within(waterPopover).getByRole('button', { name: '确定' }));
    expect(onCheckIn).toHaveBeenCalledWith(waterHabit, 6);
  });

  it('closes and resets numeric popover when selectedDate or activeTab changes, and avoids floating-point drift on decimal habits', async () => {
    const onCheckIn = vi.fn();
    const decimalHabit: Habit = {
      id: 'habit-decimal',
      title: '精准补水',
      type: 'count',
      goal: 0.25,
      unit: '升',
      frequency: { type: 'daily' },
      archived: false,
      createdAt: '2026-08-01T00:00:00.000Z',
    };
    const decRecord: HabitRecord = {
      id: 'rec-dec',
      habitId: decimalHabit.id,
      date: '2026-08-17',
      value: 0.14,
      completed: false,
    };

    const { rerender } = render(
      <AntdApp>
        <HabitTrackerScene
          habits={[decimalHabit]}
          records={[decRecord]}
          selectedDate={dayjs('2026-08-17')}
          activeTab="dashboard"
          active
          onTabChange={vi.fn()}
          onDateChange={vi.fn()}
          onCheckIn={onCheckIn}
          onViewStats={vi.fn()}
          onStartFocus={vi.fn()}
          onAddHabit={vi.fn()}
          onEditHabit={vi.fn()}
          onDeleteHabit={vi.fn()}
          getRecord={(_id, date) => (date.isSame(dayjs('2026-08-17'), 'day') ? decRecord : undefined)}
          calculateStreak={() => 0}
          isHabitDue={() => true}
          focusActive={false}
        />
      </AntdApp>,
    );

    // 小数进度 +1 不出现 1.1400000000000001 漂移
    fireEvent.click(screen.getByRole('button', { name: '增加精准补水进度' }));
    expect(onCheckIn).toHaveBeenCalledWith(decimalHabit, 1.14);

    // 打开数值浮层并修改后切换日期，再切回原日期时浮层应保持关闭而非带出旧日期草稿
    fireEvent.click(screen.getByRole('button', { name: '修改精准补水进度' }));
    const input = (await screen.findByRole('spinbutton', { name: '精准补水数值' })) as HTMLInputElement;
    fireEvent.change(input, { target: { value: '0.2' } });

    rerender(
      <AntdApp>
        <HabitTrackerScene
          habits={[decimalHabit]}
          records={[decRecord]}
          selectedDate={dayjs('2026-08-16')}
          activeTab="dashboard"
          active
          onTabChange={vi.fn()}
          onDateChange={vi.fn()}
          onCheckIn={onCheckIn}
          onViewStats={vi.fn()}
          onStartFocus={vi.fn()}
          onAddHabit={vi.fn()}
          onEditHabit={vi.fn()}
          onDeleteHabit={vi.fn()}
          getRecord={(_id, date) => (date.isSame(dayjs('2026-08-17'), 'day') ? decRecord : undefined)}
          calculateStreak={() => 0}
          isHabitDue={() => true}
          focusActive={false}
        />
      </AntdApp>,
    );

    await waitFor(() => {
      const triggerBtn = screen.getByRole('button', { name: '修改精准补水进度' });
      expect(triggerBtn).not.toHaveClass('ant-popover-open');
    });

    // 3 位小数展示不被 toFixed(2) 误舍入为 0.13
    const precisionRecord: HabitRecord = {
      id: 'rec-dec-3',
      habitId: decimalHabit.id,
      date: '2026-08-17',
      value: 0.125,
      completed: false,
    };
    rerender(
      <AntdApp>
        <HabitTrackerScene
          habits={[decimalHabit]}
          records={[precisionRecord]}
          selectedDate={dayjs('2026-08-17')}
          activeTab="dashboard"
          active
          onTabChange={vi.fn()}
          onDateChange={vi.fn()}
          onCheckIn={onCheckIn}
          onViewStats={vi.fn()}
          onStartFocus={vi.fn()}
          onAddHabit={vi.fn()}
          onEditHabit={vi.fn()}
          onDeleteHabit={vi.fn()}
          getRecord={() => precisionRecord}
          calculateStreak={() => 0}
          isHabitDue={() => true}
          focusActive={false}
        />
      </AntdApp>,
    );

    expect(screen.getByTestId('habit-scene-card-habit-decimal')).toHaveTextContent('0.125 / 0.25 升');
  });
});
