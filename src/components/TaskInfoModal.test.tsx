import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import '@testing-library/jest-dom';
import dayjs from 'dayjs';
import TaskInfoModal from './TaskInfoModal';

if (!(globalThis as any).ResizeObserver) {
  (globalThis as any).ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

describe('TaskInfoModal', () => {
  beforeEach(() => {
    const today = dayjs().format('YYYY-MM-DD');
    const db: any = {
      tasks: [
        {
          id: 't1',
          title: 'Task A',
          status: 'todo',
          isDailyPlan: false,
          timeSpent: 0,
          dateMode: 'single',
          startDate: today,
          planDate: today,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString()
        }
      ],
      habits: [],
      habitRecords: [],
      focusLogs: [],
      progressRecords: [],
      countdowns: [],
      journals: {}
    };

    (window as any).__test_db__ = db;
    (window as any).electronAPI = {
      dbRead: vi.fn(async () => (window as any).__test_db__),
      dbUpdate: vi.fn(async (key: string, value: any) => {
        (window as any).__test_db__[key] = value;
        return (window as any).__test_db__;
      })
    };
  });

  it('详情弹窗接入纸面兼容外壳，并在标题栏显示操作按钮', () => {
    const today = dayjs().format('YYYY-MM-DD');
    const task = (window as any).__test_db__.tasks[0];

    render(
      <TaskInfoModal
        open
        task={task}
        todayDate={today}
        onClose={vi.fn()}
        onEdit={vi.fn()}
      />
    );

    expect(screen.getByTestId('task-info-paper-modal')).toBeInTheDocument();
    expect(screen.getByTestId('task-info-paper-modal').closest('.ant-modal')).toHaveClass('paper-modal');
    expect(screen.getByRole('button', { name: '编辑任务' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '推迟到明天' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '删除任务' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '关闭详情' })).toBeInTheDocument();
    expect(document.querySelector('.paper-modal__danger-divider')).toBeInTheDocument();
  });

  it('点击“推迟到明天”会更新任务日期为明天', async () => {
    const today = dayjs().format('YYYY-MM-DD');
    const tomorrow = dayjs(today).add(1, 'day').format('YYYY-MM-DD');
    const task = (window as any).__test_db__.tasks[0];

    render(
      <TaskInfoModal
        open
        task={task}
        todayDate={today}
        onClose={vi.fn()}
        onEdit={vi.fn()}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: '推迟到明天' }));

    await waitFor(() => {
      expect((window as any).electronAPI.dbUpdate).toHaveBeenCalled();
    });

    const calls = (window as any).electronAPI.dbUpdate.mock.calls;
    const lastCall = calls[calls.length - 1];
    expect(lastCall[0]).toBe('tasks');
    const updated = lastCall[1].find((t: any) => t.id === 't1');
    expect(updated.startDate).toBe(tomorrow);
    expect(updated.planDate).toBe(tomorrow);
  });

  it('进度任务补录提供“修改累计/添加增量”两种模式', async () => {
    const today = dayjs().format('YYYY-MM-DD');
    const task: any = {
      id: 'p1',
      title: 'Progress Time',
      status: 'todo',
      isDailyPlan: false,
      timeSpent: 60,
      dateMode: 'progress',
      startDate: today,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      progressConfig: { type: 'time', total: 120, unit: '分钟' },
    };

    render(
      <TaskInfoModal
        open
        task={task}
        todayDate={today}
        onClose={vi.fn()}
        onEdit={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByText('补录'));
    expect(await screen.findByText('修改累计')).toBeInTheDocument();
    expect(screen.getByText('添加增量')).toBeInTheDocument();

    const supplementModal = screen.getAllByRole('dialog').at(-1) as HTMLElement;
    expect(supplementModal).toHaveClass('paper-modal');
    const supplementModeSwitch = screen.getByTestId('task-info-supplement-mode-switch');
    expect(supplementModeSwitch).toHaveClass('lm-ds-segmented');
    expect(supplementModeSwitch).not.toHaveClass('paper-segmented-control');
    expect(supplementModeSwitch).toHaveAttribute('aria-label', '补录方式');
    expect(screen.getByRole('tab', { name: '修改累计' })).toHaveAttribute('aria-selected', 'true');
    fireEvent.click(screen.getByRole('tab', { name: '添加增量' }));
    expect(screen.getByRole('tab', { name: '添加增量' })).toHaveAttribute('aria-selected', 'true');
  });

  it('进度计数任务点击 + 会写入 progressRecords', async () => {
    const today = dayjs().format('YYYY-MM-DD');
    const countTask: any = {
      id: 'pc1',
      title: 'Progress Count',
      status: 'todo',
      isDailyPlan: false,
      timeSpent: 0,
      dateMode: 'progress',
      startDate: today,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      progressConfig: { type: 'count', total: 20, unit: '次', currentCount: 10 },
    };

    (window as any).__test_db__ = {
      ...(window as any).__test_db__,
      tasks: [countTask],
      progressRecords: [],
    };

    render(
      <TaskInfoModal
        open
        task={countTask}
        todayDate={today}
        onClose={vi.fn()}
        onEdit={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: '增加进度' }));

    await waitFor(() => {
      const calls = (window as any).electronAPI.dbUpdate.mock.calls;
      expect(calls.some((c: any[]) => c[0] === 'progressRecords')).toBe(true);
    });
  });

  it('时长单位为小时时，进度展示应按小时换算而非直接显示分钟', async () => {
    const today = dayjs().format('YYYY-MM-DD');
    const task: any = {
      id: 'ph1',
      title: 'Progress Hour',
      status: 'todo',
      isDailyPlan: false,
      timeSpent: 60,
      dateMode: 'progress',
      startDate: today,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      progressConfig: { type: 'time', total: 10, unit: '小时' },
    };

    render(
      <TaskInfoModal
        open
        task={task}
        todayDate={today}
        onClose={vi.fn()}
        onEdit={vi.fn()}
      />,
    );

    expect(await screen.findByText(/1\s*\/\s*10\s*小时/)).toBeInTheDocument();
    expect(screen.queryByText(/60\s*\/\s*10\s*小时/)).not.toBeInTheDocument();
  });

  it('只读详情不展示编辑、删除和补录入口', () => {
    const today = dayjs().format('YYYY-MM-DD');
    const task: any = {
      id: 'readonly-task',
      title: 'Read only task',
      status: 'todo',
      isDailyPlan: false,
      timeSpent: 60,
      dateMode: 'progress',
      startDate: today,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      progressConfig: { type: 'time', total: 120, unit: '分钟' },
    };

    render(
      <TaskInfoModal
        open
        readonly
        task={task}
        todayDate={today}
        onClose={vi.fn()}
        onEdit={vi.fn()}
      />,
    );

    expect(screen.getByText('只读查看')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '编辑任务' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '删除任务' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '补录' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '关闭详情' })).toBeInTheDocument();
  });
});
