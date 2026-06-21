import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import { describe, expect, it, vi } from 'vitest';
import dayjs from 'dayjs';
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
});
