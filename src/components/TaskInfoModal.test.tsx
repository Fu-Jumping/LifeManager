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

  it('只读详情不展示编辑和删除入口', () => {
    const today = dayjs().format('YYYY-MM-DD');
    const task: any = {
      id: 'readonly-task',
      title: 'Read only task',
      status: 'todo',
      isDailyPlan: false,
      timeSpent: 60,
      dateMode: 'single',
      startDate: today,
      planDate: today,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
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
    expect(screen.queryByRole('button', { name: '推迟到明天' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '删除任务' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '关闭详情' })).toBeInTheDocument();
  });

  it('detects recurring occurrences via occurrenceMeta, hides postpone when completed, and renders compact empty description', () => {
    const today = dayjs().format('YYYY-MM-DD');
    const completedOccurrence: any = {
      id: 'rec-1:today',
      title: '已完成重复日程',
      status: 'completed',
      isDailyPlan: false,
      timeSpent: 0,
      dateMode: 'single',
      startDate: today,
      planDate: today,
      occurrenceMeta: {
        taskId: 'rec-1',
        occurrenceDate: today,
        effectiveDate: today,
        source: 'resolved-recurring-occurrence',
      },
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    render(
      <TaskInfoModal
        open
        task={completedOccurrence}
        todayDate={today}
        onClose={vi.fn()}
        onEdit={vi.fn()}
      />,
    );

    expect(screen.getByText('重复日程')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '推迟到明天' })).not.toBeInTheDocument();
    expect(screen.getByText('暂无描述')).toBeInTheDocument();
    // TM-18: header action uses '跳过此次' for recurring occurrences
    expect(screen.getByRole('button', { name: '跳过此次' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '删除任务' })).not.toBeInTheDocument();
  });

  it('TM-14 & TM-18: safely handles unknown legacy enums and renders Sunday for byDay=7', () => {
    const legacyTask: any = {
      id: 'legacy-1',
      title: '旧版枚举与周日规则任务',
      status: 'legacy_unknown_status',
      scene: 'habit',
      quadrant: 'legacy_q',
      isDailyPlan: false,
      timeSpent: 0,
      dateMode: 'recurring',
      startDate: '2026-06-01',
      recurringRule: {
        frequency: 'weekly',
        interval: 1,
        byDay: [1, 7],
      },
      createdAt: '2026-06-01T08:00:00.000Z',
      updatedAt: '2026-06-01T08:00:00.000Z',
    };

    render(
      <TaskInfoModal
        open
        task={legacyTask}
        todayDate="2026-06-20"
        onClose={vi.fn()}
        onEdit={vi.fn()}
      />,
    );

    expect(screen.getByTestId('task-info-paper-modal')).toBeInTheDocument();
    expect(screen.getByText('待办')).toBeInTheDocument();
    expect(screen.getByText('每周（周一、周日）')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '删除任务' })).toBeInTheDocument();
  });

  it('does not show false success when postponing a task that was already deleted from DB', async () => {
    const today = dayjs().format('YYYY-MM-DD');
    const deletedTask = (window as any).__test_db__.tasks[0];
    (window as any).__test_db__.tasks = [{ ...deletedTask, deletedAt: new Date().toISOString() }];
    const onClose = vi.fn();
    const onChanged = vi.fn();

    render(
      <TaskInfoModal
        open
        task={deletedTask}
        todayDate={today}
        onClose={onClose}
        onEdit={vi.fn()}
        onChanged={onChanged}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: '推迟到明天' }));
    await waitFor(() => {
      expect(onClose).toHaveBeenCalledTimes(1);
    });
    expect(screen.queryByText('已推迟到明天')).not.toBeInTheDocument();
  });
});
