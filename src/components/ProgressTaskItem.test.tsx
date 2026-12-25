import { App } from 'antd';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import dayjs from 'dayjs';
import ProgressTaskItem from './ProgressTaskItem';
import { applyTaskProgress } from '../commands/taskProgress';

vi.mock('../commands/taskProgress', () => ({
  applyTaskProgress: vi.fn(async () => ({
    changed: false,
    reopened: false,
    tasks: [],
    progressRecords: [],
  })),
}));

if (!(globalThis as any).ResizeObserver) {
  (globalThis as any).ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

describe('ProgressTaskItem', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (window as any).electronAPI = {
      dbRead: vi.fn(async () => ({ tasks: [], progressRecords: [] })),
      dbUpdate: vi.fn(async () => ({ tasks: [], progressRecords: [] })),
    };
  });

  it('时长型项目补录提供修改累计和添加增量两种模式', async () => {
    const task: any = {
      id: 'p1',
      title: 'Progress Time',
      status: 'todo',
      isDailyPlan: false,
      timeSpent: 60,
      dateMode: 'progress',
      startDate: dayjs().format('YYYY-MM-DD'),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      progressConfig: { type: 'time', total: 120, unit: '分钟' },
      projectMeta: { kind: 'continuous', status: 'in_progress' },
    };

    render(<ProgressTaskItem task={task} onUpdate={vi.fn()} onStartFocus={vi.fn()} />);

    fireEvent.click(screen.getByRole('button', { name: 'project-supplement-trigger' }));
    await waitFor(() => {
      expect(screen.getByRole('tab', { name: '修改累计' })).toBeInTheDocument();
    });
    expect(document.querySelector('.paper-floating')).toBeInTheDocument();
    expect(document.querySelector('.progress-task-inline-editor-paper')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: '修改累计' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: '添加增量' })).toBeInTheDocument();
  });

  it('任务管理纸面模式使用 PaperPopover 补录小面板', async () => {
    const task: any = {
      id: 'p-paper',
      title: 'Paper Progress',
      status: 'todo',
      isDailyPlan: false,
      timeSpent: 60,
      dateMode: 'progress',
      startDate: dayjs().format('YYYY-MM-DD'),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      progressConfig: { type: 'time', total: 120, unit: '分钟' },
      projectMeta: { kind: 'continuous', status: 'in_progress' },
    };

    render(<ProgressTaskItem task={task} appearance="paper" onUpdate={vi.fn()} onStartFocus={vi.fn()} />);

    fireEvent.click(screen.getByRole('button', { name: 'project-supplement-trigger' }));

    await waitFor(() => {
      expect(document.querySelector('.paper-floating')).toBeInTheDocument();
      expect(document.querySelector('.progress-task-inline-editor-paper')).toBeInTheDocument();
      expect(document.querySelector('.paper-floating-panel')).toBeInTheDocument();
      expect(document.querySelector('.paper-segmented-control')).not.toBeInTheDocument();
    });
    expect(screen.getByRole('tab', { name: '修改累计' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: '添加增量' })).toBeInTheDocument();
  });

  it('计数型项目编辑小面板使用纸面样式', async () => {
    const task: any = {
      id: 'pc-inline',
      title: 'Count Inline Project',
      status: 'todo',
      isDailyPlan: false,
      timeSpent: 0,
      dateMode: 'progress',
      startDate: dayjs().format('YYYY-MM-DD'),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      progressConfig: { type: 'count', total: 10, unit: '次', currentCount: 2 },
      projectMeta: { kind: 'continuous', status: 'in_progress' },
    };

    render(<ProgressTaskItem task={task} onUpdate={vi.fn()} onStartFocus={vi.fn()} />);

    fireEvent.click(screen.getByRole('button', { name: '修改Count Inline Project进度' }));

    await waitFor(() => {
      expect(document.querySelector('.paper-floating')).toBeInTheDocument();
    });
    expect(document.querySelector('.progress-task-inline-editor-paper')).toBeInTheDocument();
  });

  it('未完成项目卡片仍显示进度百分比', () => {
    const task: any = {
      id: 'p2',
      title: 'Progress Time 2',
      status: 'todo',
      isDailyPlan: false,
      timeSpent: 60,
      dateMode: 'progress',
      startDate: dayjs().format('YYYY-MM-DD'),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      progressConfig: { type: 'time', total: 120, unit: '分钟' },
      projectMeta: { kind: 'continuous', status: 'in_progress' },
    };

    render(<ProgressTaskItem task={task} onUpdate={vi.fn()} onStartFocus={vi.fn()} />);
    expect(screen.getByText('50%')).toBeInTheDocument();
  });

  it('项目卡片展示项目类型与项目状态', () => {
    const task: any = {
      id: 'p3',
      title: 'Stage Project',
      status: 'todo',
      isDailyPlan: false,
      timeSpent: 0,
      dateMode: 'progress',
      startDate: dayjs().format('YYYY-MM-DD'),
      endDate: dayjs().add(7, 'day').format('YYYY-MM-DD'),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      progressConfig: { type: 'count', total: 10, unit: '次', currentCount: 2 },
      projectMeta: { kind: 'stage', status: 'paused', manualStatus: 'paused' },
    };

    render(<ProgressTaskItem task={task} onUpdate={vi.fn()} onStartFocus={vi.fn()} />);

    expect(screen.getByText('阶段型项目')).toBeInTheDocument();
    expect(screen.getByText('搁置')).toBeInTheDocument();
  });

  it('延期中的阶段型项目会显示正确的延期文案', () => {
    const task: any = {
      id: 'p4',
      title: 'Overdue Project',
      status: 'todo',
      isDailyPlan: false,
      timeSpent: 0,
      dateMode: 'progress',
      startDate: dayjs().subtract(10, 'day').format('YYYY-MM-DD'),
      endDate: dayjs().subtract(1, 'day').format('YYYY-MM-DD'),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      progressConfig: { type: 'count', total: 10, unit: '次', currentCount: 2 },
      projectMeta: { kind: 'stage', status: 'in_progress' },
    };

    render(<ProgressTaskItem task={task} onUpdate={vi.fn()} onStartFocus={vi.fn()} />);

    expect(screen.getAllByText('延期进行中').length).toBeGreaterThan(0);
  });

  it('计时型项目卡片保留正常的开始按钮文案', () => {
    const task: any = {
      id: 'p5',
      title: 'Timer Project',
      status: 'todo',
      isDailyPlan: false,
      timeSpent: 20,
      dateMode: 'progress',
      startDate: dayjs().format('YYYY-MM-DD'),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      progressConfig: { type: 'time', total: 60, unit: '分钟' },
      projectMeta: { kind: 'continuous', status: 'in_progress' },
    };

    render(<ProgressTaskItem task={task} onUpdate={vi.fn()} onStartFocus={vi.fn()} />);

    expect(screen.getByRole('button', { name: /开始/ })).toBeInTheDocument();
  });

  it('count progress uses applyTaskProgress command seam', async () => {
    const mockedApplyTaskProgress = vi.mocked(applyTaskProgress);
    mockedApplyTaskProgress.mockResolvedValueOnce({
      changed: true,
      reopened: false,
      tasks: [],
      progressRecords: [],
    });

    const onUpdate = vi.fn();
    const task: any = {
      id: 'pc6',
      title: 'Count Project',
      status: 'todo',
      isDailyPlan: false,
      timeSpent: 0,
      dateMode: 'progress',
      startDate: dayjs().format('YYYY-MM-DD'),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      progressConfig: { type: 'count', total: 10, unit: '次', currentCount: 2 },
      projectMeta: { kind: 'continuous', status: 'in_progress' },
    };

    render(<ProgressTaskItem task={task} onUpdate={onUpdate} onStartFocus={vi.fn()} />);

    fireEvent.click(screen.getByRole('button', { name: '增加Count Project进度' }));

    await waitFor(() => {
      expect(mockedApplyTaskProgress).toHaveBeenCalledTimes(1);
      expect(mockedApplyTaskProgress).toHaveBeenCalledWith(expect.objectContaining({ source: 'daily' }));
      expect(onUpdate).toHaveBeenCalledTimes(1);
    });
  });

  it('supports the project companion manager progress source without changing the default', async () => {
    const mockedApplyTaskProgress = vi.mocked(applyTaskProgress);
    mockedApplyTaskProgress.mockResolvedValueOnce({
      changed: true,
      reopened: false,
      tasks: [],
      progressRecords: [],
    });
    const task: any = {
      id: 'pc-manager-source',
      title: 'Manager Source Project',
      status: 'todo',
      isDailyPlan: false,
      timeSpent: 0,
      dateMode: 'progress',
      startDate: dayjs().format('YYYY-MM-DD'),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      progressConfig: { type: 'count', total: 10, unit: '次', currentCount: 2 },
      projectMeta: { kind: 'continuous', status: 'in_progress' },
    };

    render(
      <ProgressTaskItem
        task={task}
        progressSource="manager"
        onUpdate={vi.fn()}
        onStartFocus={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: '增加Manager Source Project进度' }));

    await waitFor(() => {
      expect(mockedApplyTaskProgress).toHaveBeenCalledWith(expect.objectContaining({ source: 'manager' }));
    });
  });

  it('uses compact action styling without rendering the full project summary block', () => {
    const task: any = {
      id: 'pc-compact',
      title: 'Compact Project',
      status: 'todo',
      isDailyPlan: false,
      timeSpent: 0,
      dateMode: 'progress',
      startDate: dayjs().format('YYYY-MM-DD'),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      progressConfig: { type: 'count', total: 10, unit: '次', currentCount: 2 },
      projectMeta: { kind: 'continuous', status: 'in_progress' },
    };

    const { container } = render(<ProgressTaskItem task={task} compact onUpdate={vi.fn()} onStartFocus={vi.fn()} />);

    expect(container.querySelector('.progress-task-item--compact')).toBeInTheDocument();
    expect(container.querySelector('.progress-task-item__count-actions')).toBeInTheDocument();
    expect(screen.queryByText('Compact Project')).not.toBeInTheDocument();
  });

  it('天数坚持项目当日已达上限后禁用增加进度按钮并展示提示', () => {
    const today = dayjs().format('YYYY-MM-DD');
    const dayTask: any = {
      id: 'pc-day-limit',
      title: 'Day Habit Project',
      status: 'todo',
      isDailyPlan: false,
      timeSpent: 0,
      dateMode: 'progress',
      startDate: today,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      progressConfig: { type: 'count', total: 21, unit: '天', currentCount: 1 },
      projectMeta: { kind: 'continuous', status: 'in_progress' },
    };

    render(<ProgressTaskItem task={dayTask} onUpdate={vi.fn()} onStartFocus={vi.fn()} />);

    const plusBtn = screen.getByRole('button', { name: '增加Day Habit Project进度' });
    expect(plusBtn).toBeDisabled();
    expect(plusBtn).toHaveAttribute('title', '今日天数已记录');
  });

  it('TASK-18 & TASK-11: 未开始的天数项目显示「项目尚未开始」，无 startDate 时按 createdAt 逻辑日计算上限', () => {
    const today = dayjs().format('YYYY-MM-DD');
    const futureTask: any = {
      id: 'pc-day-future',
      title: 'Future Day Project',
      status: 'todo',
      isDailyPlan: false,
      timeSpent: 0,
      dateMode: 'progress',
      startDate: dayjs(today).add(3, 'day').format('YYYY-MM-DD'),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      progressConfig: { type: 'count', total: 21, unit: '天', currentCount: 0 },
      projectMeta: { kind: 'continuous', status: 'not_started' },
    };

    render(<ProgressTaskItem task={futureTask} onUpdate={vi.fn()} onStartFocus={vi.fn()} />);
    const plusBtn = screen.getByRole('button', { name: '增加Future Day Project进度' });
    expect(plusBtn).toBeDisabled();
    expect(plusBtn).toHaveAttribute('title', '项目尚未开始');
  });

  it('TASKS-6: 行内补录输入 1e308 或增量叠加越界时拒绝写入且不调用 applyTaskProgress', async () => {
    const mockedApplyTaskProgress = vi.mocked(applyTaskProgress);
    const hourTask: any = {
      id: 'p-hour-extreme',
      title: 'Extreme Hour Project',
      status: 'todo',
      isDailyPlan: false,
      timeSpent: 999_999_960,
      dateMode: 'progress',
      startDate: dayjs().format('YYYY-MM-DD'),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      progressConfig: { type: 'time', total: 100, unit: '小时', currentCount: 999_999_960 },
      projectMeta: { kind: 'continuous', status: 'in_progress' },
    };

    render(
      <App>
        <ProgressTaskItem task={hourTask} onUpdate={vi.fn()} onStartFocus={vi.fn()} />
      </App>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'project-supplement-trigger' }));
    const absInput = (await screen.findByRole('spinbutton', { name: '修改累计' })) as HTMLInputElement;
    fireEvent.change(absInput, { target: { value: '1e308' } });
    fireEvent.click(screen.getByRole('button', { name: '确认' }));
    await waitFor(() => {
      expect(screen.getAllByText('输入数值超出允许范围').length).toBeGreaterThan(0);
    });
    expect(mockedApplyTaskProgress).not.toHaveBeenCalled();

    // 切换到增量模式，当前已接近上限，再输入 +10 小时叠加越界同样拦截
    fireEvent.click(screen.getByRole('tab', { name: '添加增量' }));
    const deltaInput = (await screen.findByRole('spinbutton', { name: '添加增量' })) as HTMLInputElement;
    fireEvent.change(deltaInput, { target: { value: '10' } });
    fireEvent.click(screen.getByRole('button', { name: '确认' }));
    expect(mockedApplyTaskProgress).not.toHaveBeenCalled();
  });

  it('T07-02: rejects negative numbers and unrounded decimals in inline edit without wiping progress', async () => {
    const mockedApplyTaskProgress = vi.mocked(applyTaskProgress);
    const countTask: any = {
      id: 'pc-validate',
      title: 'Count Validation',
      status: 'todo',
      isDailyPlan: false,
      timeSpent: 0,
      dateMode: 'progress',
      startDate: dayjs().format('YYYY-MM-DD'),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      progressConfig: { type: 'count', total: 100, unit: '次', currentCount: 25 },
      projectMeta: { kind: 'continuous', status: 'in_progress' },
    };

    render(
      <App>
        <ProgressTaskItem task={countTask} onUpdate={vi.fn()} onStartFocus={vi.fn()} />
      </App>,
    );

    fireEvent.click(screen.getByRole('button', { name: '修改Count Validation进度' }));
    const input = (await screen.findByRole('spinbutton', { name: '修改Count Validation进度数值' })) as HTMLInputElement;

    fireEvent.change(input, { target: { value: '-5' } });
    fireEvent.click(screen.getByRole('button', { name: '确认' }));
    await waitFor(() => {
      expect(screen.getByText('进度数值不能为负数')).toBeInTheDocument();
    });
    expect(mockedApplyTaskProgress).not.toHaveBeenCalled();

    fireEvent.change(input, { target: { value: '2.6' } });
    fireEvent.click(screen.getByRole('button', { name: '确认' }));
    await waitFor(() => {
      expect(screen.getByText('次数或天数进度只能输入整数')).toBeInTheDocument();
    });
    expect(mockedApplyTaskProgress).not.toHaveBeenCalled();
  });

  it('T07-12: refreshes day-progress lock automatically across dayStartHour rollover via useLogicalToday', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date(2026, 4, 10, 3, 59, 59));
    try {
      const dayTask: any = {
        id: 'pc-rollover',
        title: 'Rollover Day Project',
        status: 'todo',
        isDailyPlan: false,
        timeSpent: 0,
        dateMode: 'progress',
        startDate: '2026-05-09',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        progressConfig: { type: 'count', total: 21, unit: '天', currentCount: 1 },
        projectMeta: { kind: 'continuous', status: 'in_progress' },
      };

      render(
        <App>
          <ProgressTaskItem task={dayTask} dayStartHour={4} onUpdate={vi.fn()} onStartFocus={vi.fn()} />
        </App>,
      );

      const plusBtn = screen.getByRole('button', { name: '增加Rollover Day Project进度' });
      expect(plusBtn).toBeDisabled();
      expect(plusBtn).toHaveAttribute('title', '今日天数已记录');

      await act(async () => {
        await vi.advanceTimersByTimeAsync(2000);
      });

      await waitFor(() => {
        expect(screen.getByRole('button', { name: '增加Rollover Day Project进度' })).not.toBeDisabled();
      });
    } finally {
      vi.useRealTimers();
    }
  });
});
