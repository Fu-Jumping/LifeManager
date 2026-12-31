import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { describe, expect, it, vi } from 'vitest';
import { FocusLeftRail } from './FocusLeftRail';
import { useFocusRecentResizer } from './useFocusRecentResizer';
import type { FocusTargetsActions } from './types';

const saveTask = vi.fn(async () => ({
  task: { id: 'new-task', title: '背单词' },
  tasks: [],
  created: true,
}));

vi.mock('../../commands/tasks', () => ({
  saveTask: (...args: unknown[]) => saveTask(...(args as [])),
}));

const noop = vi.fn();

const createActions = (): FocusTargetsActions => ({
  setActiveTab: noop,
  completeTask: vi.fn(async () => void 0),
  openTaskDetail: noop,
  startTaskFocus: noop,
  toggleBooleanHabit: vi.fn(async () => void 0),
  incrementCountHabit: vi.fn(async () => void 0),
  startHabitFocus: noop,
});

const renderRail = (overrides: Partial<Parameters<typeof FocusLeftRail>[0]> = {}) => {
  const props: Parameters<typeof FocusLeftRail>[0] = {
    targets: { tasks: [], habits: [], activeTab: 'tasks', dbLoaded: true },
    rawTasks: [],
    actions: createActions(),
    refreshTargets: vi.fn(async () => void 0),
    selection: null,
    setSelection: vi.fn(),
    recentRecords: [],
    allowManualEntry: false,
    onManualEntry: noop,
    onOpenRecord: noop,
    hasStarted: false,
    onToast: noop,
    currentDate: '2026-12-06',
    ...overrides,
  };
  return render(<FocusLeftRail {...props} />);
};

describe('FocusLeftRail 快速输入（原型 24098-24100）', () => {
  it('Enter 创建任务并选中；Shift+Enter 设为自由主题', async () => {
    const setSelection = vi.fn();
    const refreshTargets = vi.fn(async () => void 0);
    renderRail({ setSelection, refreshTargets });

    const input = screen.getByTestId('focus-quick-input');

    fireEvent.change(input, { target: { value: '背单词' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await vi.waitFor(() => {
      expect(saveTask).toHaveBeenCalledWith(expect.objectContaining({ title: '背单词', planDate: '2026-12-06' }));
      expect(refreshTargets).toHaveBeenCalled();
      expect(setSelection).toHaveBeenCalledWith({ type: 'task', taskId: 'new-task', label: '背单词' });
    });

    fireEvent.change(input, { target: { value: '自由整理' } });
    fireEvent.keyDown(input, { key: 'Enter', shiftKey: true });
    expect(setSelection).toHaveBeenCalledWith({ type: 'custom', label: '自由整理' });
  });

  it('ignores IME composing Enter and shows toast without dropping text on Shift+Enter while running', () => {
    saveTask.mockClear();
    const setSelection = vi.fn();
    const onToast = vi.fn();
    renderRail({ hasStarted: true, setSelection, onToast });

    const input = screen.getByTestId('focus-quick-input') as HTMLInputElement;
    fireEvent.change(input, { target: { value: '拼音输入' } });
    fireEvent.keyDown(input, { key: 'Enter', isComposing: true });
    expect(saveTask).not.toHaveBeenCalled();
    expect(input.value).toBe('拼音输入');

    fireEvent.keyDown(input, { key: 'Enter', shiftKey: true });
    expect(onToast).toHaveBeenCalledWith('计时进行中，请先结束当前专注再切换目标');
    expect(setSelection).not.toHaveBeenCalled();
    expect(input.value).toBe('拼音输入');
  });

  it('quick-creates a task on Enter while running without hijacking the active focus selection', async () => {
    saveTask.mockClear();
    const setSelection = vi.fn();
    const onToast = vi.fn();
    const refreshTargets = vi.fn(async () => void 0);
    renderRail({ hasStarted: true, setSelection, onToast, refreshTargets });

    const input = screen.getByTestId('focus-quick-input') as HTMLInputElement;
    fireEvent.change(input, { target: { value: '顺手记个待办' } });
    fireEvent.keyDown(input, { key: 'Enter' });

    await vi.waitFor(() => {
      expect(saveTask).toHaveBeenCalledWith(expect.objectContaining({ title: '顺手记个待办' }));
      expect(refreshTargets).toHaveBeenCalled();
    });
    expect(setSelection).not.toHaveBeenCalled();
    expect(onToast).toHaveBeenCalledWith('已添加今日任务');
  });

  it('目标二段页签切换触发 setActiveTab', () => {
    const actions = createActions();
    renderRail({ actions });

    fireEvent.click(screen.getByRole('button', { name: '习惯打卡' }));
    expect(actions.setActiveTab).toHaveBeenCalledWith('habits');
    fireEvent.click(screen.getByRole('button', { name: '今日任务' }));
    expect(actions.setActiveTab).toHaveBeenCalledWith('tasks');
  });

  it('空态文案按原型渲染', () => {
    renderRail();
    expect(screen.getByText('今天没有待办任务，输入框回车即可新增。')).toBeInTheDocument();

    renderRail({ targets: { tasks: [], habits: [], activeTab: 'habits', dbLoaded: true } });
    expect(screen.getByText('今天没有打卡习惯。')).toBeInTheDocument();
  });

  it('FOC-13: displays progress subtitle and count column for time-based habits in FocusTargetRow', () => {
    renderRail({
      targets: {
        tasks: [],
        habits: [
          {
            id: 'h-time-1',
            title: '深度阅读',
            type: 'time',
            goal: 30,
            unit: '分钟',
            currentValue: 20,
            completed: false,
            sourceHabit: {
              id: 'h-time-1',
              title: '深度阅读',
              type: 'time',
              goal: 30,
              unit: '分钟',
              frequency: { type: 'daily' },
              archived: false,
              createdAt: '2026-12-06T08:00:00.000Z',
            },
          },
        ],
        activeTab: 'habits',
        dbLoaded: true,
      },
    });

    const row = screen.getByTestId('focus-target-habit');
    expect(row).toHaveTextContent('深度阅读');
    expect(row).toHaveTextContent('20/30 分钟');
    expect(row.querySelector('.focus-target-flat-row__count')).toHaveTextContent('20/30');
  });
});

describe('useFocusRecentResizer 最近记录分隔线（原型 7929-7944）', () => {
  it('拖动分隔线调整高度并持久化；双击恢复默认', () => {
    localStorage.removeItem('focusRecentSectionHeight');

    const Probe: React.FC = () => {
      const { height, resizerProps } = useFocusRecentResizer();
      return (
        <div>
          <span data-testid="height">{height}</span>
          <div data-testid="resizer" {...resizerProps} />
        </div>
      );
    };

    const { getByTestId } = render(<Probe />);
    expect(getByTestId('height')).toHaveTextContent('196');

    const resizer = getByTestId('resizer');
    fireEvent.pointerDown(resizer, { clientY: 200 });
    fireEvent.pointerMove(window, { clientY: 160 });
    fireEvent.pointerUp(window);

    expect(getByTestId('height')).toHaveTextContent('236');
    expect(localStorage.getItem('focusRecentSectionHeight')).toBe('236');

    fireEvent.dblClick(resizer);
    expect(getByTestId('height')).toHaveTextContent('196');
  });

  it('损坏的非数字缓存值会在初始化与拖动后自愈并落盘', () => {
    localStorage.setItem('focusRecentSectionHeight', 'not-a-number');

    const Probe: React.FC = () => {
      const { height, resizerProps } = useFocusRecentResizer();
      return (
        <div>
          <span data-testid="height">{height}</span>
          <div data-testid="resizer" {...resizerProps} />
        </div>
      );
    };

    const { getByTestId } = render(<Probe />);
    expect(getByTestId('height')).toHaveTextContent('196');
    expect(localStorage.getItem('focusRecentSectionHeight')).toBe('196');

    const resizer = getByTestId('resizer');
    fireEvent.pointerDown(resizer, { clientY: 220 });
    fireEvent.pointerMove(window, { clientY: 180 });
    fireEvent.pointerUp(window);

    expect(getByTestId('height')).toHaveTextContent('236');
    expect(localStorage.getItem('focusRecentSectionHeight')).toBe('236');
  });

  it('窗口失焦结束拖动、右键按下不触发拖动，且 localStorage 读取异常时安全回退默认高度', () => {
    const getItemSpy = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('storage blocked');
    });

    const Probe: React.FC = () => {
      const { height, resizerProps } = useFocusRecentResizer();
      return (
        <div>
          <span data-testid="height">{height}</span>
          <div data-testid="resizer" {...resizerProps} />
        </div>
      );
    };

    try {
      const { getByTestId } = render(<Probe />);
      expect(getByTestId('height')).toHaveTextContent('196');

      const resizer = getByTestId('resizer');
      // 右键按下不得启动拖动
      fireEvent.pointerDown(resizer, { clientY: 220, button: 2 });
      fireEvent.pointerMove(window, { clientY: 160 });
      expect(getByTestId('height')).toHaveTextContent('196');

      // 主键拖动中途窗口 blur 必须立刻结束拖动，后续 pointerMove 不再改高度
      fireEvent.pointerDown(resizer, { clientY: 220, button: 0 });
      fireEvent.pointerMove(window, { clientY: 190 });
      expect(getByTestId('height')).toHaveTextContent('226');

      fireEvent.blur(window);
      fireEvent.pointerMove(window, { clientY: 140 });
      expect(getByTestId('height')).toHaveTextContent('226');
    } finally {
      getItemSpy.mockRestore();
    }
  });
});
