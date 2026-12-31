import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import { describe, expect, it, vi } from 'vitest';
import dayjs from 'dayjs';
import TaskManagerCalendarView from '../components/TaskManagerCalendarView';
import TaskManagerDateTaskPopup from '../components/TaskManagerDateTaskPopup';
import type { Task } from '../../../types';

const tasks: Task[] = [
  {
    id: 'task-1',
    title: '准备周会材料',
    status: 'todo',
    isDailyPlan: false,
    timeSpent: 0,
    startDate: dayjs().format('YYYY-MM-DD'),
    startTime: '09:30',
    createdAt: '2026-06-20T08:00:00.000Z',
    updatedAt: '2026-06-20T08:00:00.000Z',
  },
  {
    id: 'task-2',
    title: '复盘任务列表',
    status: 'completed',
    isDailyPlan: false,
    timeSpent: 0,
    startDate: dayjs().format('YYYY-MM-DD'),
    startTime: '14:00',
    endTime: '15:00',
    createdAt: '2026-06-20T08:00:00.000Z',
    updatedAt: '2026-06-20T08:00:00.000Z',
  },
];

describe('TaskManagerDateTaskPopup', () => {
  it('renders the lightweight date task popup with title, status, time and transient scrollbar', () => {
    const onTaskClick = vi.fn();

    render(<TaskManagerDateTaskPopup dateLabel="6月20日" tasks={tasks} onTaskClick={onTaskClick} />);

    const popup = screen.getByRole('dialog', { name: '6月20日任务' });
    const scroll = screen.getByTestId('task-manager-date-task-popup-scroll');
    expect(scroll).toHaveClass('transient-scrollbars');
    expect(within(popup).getByText('准备周会材料')).toBeInTheDocument();
    expect(within(popup).getByText('待办')).toBeInTheDocument();
    expect(within(popup).getByText('09:30')).toBeInTheDocument();
    expect(within(popup).getByText('已完成')).toBeInTheDocument();
    expect(within(popup).getByText('14:00-15:00')).toBeInTheDocument();
  });

  it('opens the existing task detail path by calling the provided task handler', () => {
    const onTaskClick = vi.fn();

    render(<TaskManagerDateTaskPopup dateLabel="6月20日" tasks={tasks} onTaskClick={onTaskClick} />);

    fireEvent.click(screen.getByRole('button', { name: /准备周会材料/ }));
    expect(onTaskClick).toHaveBeenCalledWith(tasks[0]);
  });

  it('supports close button and Escape key to close the popup (TM-04)', () => {
    const onClose = vi.fn();

    render(
      <TaskManagerDateTaskPopup
        dateLabel="6月20日"
        tasks={tasks}
        onTaskClick={vi.fn()}
        onClose={onClose}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: '关闭任务列表' }));
    expect(onClose).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('renders range tasks across days, keeps rescheduled occurrences single-indexed, and derives live popup tasks via PaperPopover (TM-03 & TM-04)', async () => {
    const baseMonth = '2026-06-15';
    const calendarTasks: Task[] = [
      {
        id: 'range-1',
        title: '跨天冲刺',
        status: 'todo',
        isDailyPlan: false,
        timeSpent: 0,
        dateMode: 'range',
        startDate: '2026-06-10',
        endDate: '2026-06-12',
        createdAt: '2026-06-01T08:00:00.000Z',
        updatedAt: '2026-06-01T08:00:00.000Z',
      },
      {
        id: 'rec-1:2026-06-10',
        title: '改期晨会',
        status: 'todo',
        isDailyPlan: false,
        timeSpent: 0,
        dateMode: 'single',
        planDate: '2026-06-12',
        startDate: '2026-06-12',
        occurrenceMeta: {
          taskId: 'rec-1',
          occurrenceDate: '2026-06-10',
          effectiveDate: '2026-06-12',
          source: 'resolved-recurring-occurrence',
        },
        createdAt: '2026-06-01T08:00:00.000Z',
        updatedAt: '2026-06-01T08:00:00.000Z',
      },
      ...Array.from({ length: 5 }, (_, idx) => ({
        id: `dense-${idx + 1}`,
        title: `日程-${idx + 1}`,
        status: 'todo' as const,
        isDailyPlan: false,
        timeSpent: 0,
        dateMode: 'single' as const,
        planDate: '2026-06-15',
        createdAt: '2026-06-01T08:00:00.000Z',
        updatedAt: '2026-06-01T08:00:00.000Z',
      })),
    ];

    const { rerender, container } = render(
      <div>
        <div data-testid="outside-area">outside</div>
        <TaskManagerCalendarView
          tasks={calendarTasks}
          panelDate={baseMonth}
          panelMode="month"
          onView={vi.fn()}
        />
      </div>,
    );

    const june10Cell = container.querySelector('[title="2026-06-10"]') as HTMLElement;
    const june11Cell = container.querySelector('[title="2026-06-11"]') as HTMLElement;
    const june12Cell = container.querySelector('[title="2026-06-12"]') as HTMLElement;

    expect(within(june10Cell).getByText('跨天冲刺')).toBeInTheDocument();
    expect(within(june11Cell).getByText('跨天冲刺')).toBeInTheDocument();
    expect(within(june12Cell).getByText('跨天冲刺')).toBeInTheDocument();

    expect(within(june10Cell).queryByText('改期晨会')).not.toBeInTheDocument();
    expect(within(june12Cell).getByText('改期晨会')).toBeInTheDocument();

    const moreButton = screen.getByRole('button', { name: /更多/ });
    fireEvent.click(moreButton);

    const dialog = await screen.findByRole('dialog', { name: '6月15日任务' });
    expect(dialog.closest('.ant-picker-calendar-date-content')).toBeNull();
    expect(within(dialog).getByText('日程-5')).toBeInTheDocument();

    // 更新任务标题后，打开的小框内容应实时更新
    rerender(
      <div>
        <div data-testid="outside-area">outside</div>
        <TaskManagerCalendarView
          tasks={calendarTasks.map((t) => (t.id === 'dense-5' ? { ...t, title: '日程-5-已改名' } : t))}
          panelDate={baseMonth}
          panelMode="month"
          onView={vi.fn()}
        />
      </div>,
    );

    await waitFor(() => {
      expect(within(screen.getByRole('dialog', { name: '6月15日任务' })).getByText('日程-5-已改名')).toBeInTheDocument();
    });

    // Escape 关闭
    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: '6月15日任务' })).not.toBeInTheDocument();
    });

    // 点击框外区域关闭
    fireEvent.click(screen.getByRole('button', { name: /更多/ }));
    expect(await screen.findByRole('dialog', { name: '6月15日任务' })).toBeInTheDocument();
    fireEvent.mouseDown(screen.getByTestId('outside-area'));
    fireEvent.click(screen.getByTestId('outside-area'));
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: '6月15日任务' })).not.toBeInTheDocument();
    });
  });

  it('shows project status and 12h time in popup, renders year-mode month badges, and closes popup on scroll (P2-1)', async () => {
    const projectTask: Task = {
      id: 'proj-cal',
      title: '日历项目',
      status: 'todo',
      isDailyPlan: false,
      timeSpent: 0,
      dateMode: 'progress',
      startDate: '2026-06-15',
      endDate: '2026-06-16',
      startTime: '14:00',
      progressConfig: { type: 'count', total: 5, unit: '次', currentCount: 2 },
      projectMeta: { kind: 'stage', status: 'paused', manualStatus: 'paused' },
      createdAt: '2026-06-01T08:00:00.000Z',
      updatedAt: '2026-06-01T08:00:00.000Z',
    };

    render(
      <TaskManagerDateTaskPopup
        dateLabel="6月15日"
        dateKey="2026-06-15"
        tasks={[projectTask]}
        settings={{
          general: {},
          schedule: { timeFormat: '12h' },
          focus: {},
          notifications: {},
          interface: {},
          diet: {},
        } as any}
        onTaskClick={vi.fn()}
      />,
    );

    expect(screen.getByText('搁置')).toBeInTheDocument();
    expect(screen.getByText('02:00 PM')).toBeInTheDocument();

    cleanup();

    const { rerender } = render(
      <TaskManagerCalendarView
        tasks={[projectTask]}
        panelDate="2026-06-15"
        panelMode="year"
        onView={vi.fn()}
      />,
    );
    expect(screen.getByTestId('task-manager-calendar-month-count-2026-06')).toHaveTextContent('1 项任务');

    const denseTasks: Task[] = Array.from({ length: 5 }, (_, idx) => ({
      id: `scroll-task-${idx + 1}`,
      title: `滚动任务-${idx + 1}`,
      status: 'todo',
      isDailyPlan: false,
      timeSpent: 0,
      dateMode: 'single',
      planDate: '2026-06-15',
      createdAt: '2026-06-01T08:00:00.000Z',
      updatedAt: '2026-06-01T08:00:00.000Z',
    }));

    rerender(
      <TaskManagerCalendarView
        tasks={denseTasks}
        panelDate="2026-06-15"
        panelMode="month"
        onView={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /更多/ }));
    expect(await screen.findByRole('dialog', { name: '6月15日任务' })).toBeInTheDocument();
    fireEvent.scroll(screen.getByTestId('task-manager-calendar-scroll'), { target: { scrollTop: 40 } });
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: '6月15日任务' })).not.toBeInTheDocument();
    });
  });

  it('keeps the newly clicked date popup open when switching directly from another open date popup', async () => {
    const twoDenseDays: Task[] = [
      ...Array.from({ length: 5 }, (_, idx) => ({
        id: `d15-${idx + 1}`,
        title: `十五日任务-${idx + 1}`,
        status: 'todo' as const,
        isDailyPlan: false,
        timeSpent: 0,
        dateMode: 'single' as const,
        planDate: '2026-06-15',
        createdAt: '2026-06-01T08:00:00.000Z',
        updatedAt: '2026-06-01T08:00:00.000Z',
      })),
      ...Array.from({ length: 5 }, (_, idx) => ({
        id: `d16-${idx + 1}`,
        title: `十六日任务-${idx + 1}`,
        status: 'todo' as const,
        isDailyPlan: false,
        timeSpent: 0,
        dateMode: 'single' as const,
        planDate: '2026-06-16',
        createdAt: '2026-06-01T08:00:00.000Z',
        updatedAt: '2026-06-01T08:00:00.000Z',
      })),
    ];

    const { container } = render(
      <TaskManagerCalendarView
        tasks={twoDenseDays}
        panelDate="2026-06-15"
        panelMode="month"
        onView={vi.fn()}
      />,
    );

    const june15Cell = container.querySelector('[title="2026-06-15"]') as HTMLElement;
    const june16Cell = container.querySelector('[title="2026-06-16"]') as HTMLElement;

    fireEvent.click(within(june15Cell).getByRole('button', { name: /更多/ }));
    expect(await screen.findByRole('dialog', { name: '6月15日任务' })).toBeInTheDocument();

    fireEvent.click(within(june16Cell).getByRole('button', { name: /更多/ }));
    expect(await screen.findByRole('dialog', { name: '6月16日任务' })).toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: '6月15日任务' })).not.toBeInTheDocument();
  });
});
