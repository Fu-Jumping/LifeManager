import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { describe, expect, it, vi } from 'vitest';
import dayjs from 'dayjs';
import TaskManagerGanttView from '../components/TaskManagerGanttView';
import type { Task } from '../../../types';

const tasks: Task[] = [
  {
    id: 'task-1',
    title: '甘特任务',
    status: 'todo',
    isDailyPlan: false,
    timeSpent: 0,
    startDate: dayjs().format('YYYY-MM-DD'),
    endDate: dayjs().add(2, 'day').format('YYYY-MM-DD'),
    createdAt: '2026-06-20T08:00:00.000Z',
    updatedAt: '2026-06-20T08:00:00.000Z',
  },
];

describe('TaskManagerGanttView visual contract', () => {
  it('defaults to yesterday through the next 30 days and uses a 10-day forward step', async () => {
    render(<TaskManagerGanttView tasks={tasks} onView={vi.fn()} />);

    const content = await screen.findByTestId('task-gantt-content');
    expect(content).toHaveAttribute('data-range-start', dayjs().subtract(1, 'day').format('YYYY-MM-DD'));
    expect(content).toHaveAttribute('data-range-end', dayjs().add(30, 'day').format('YYYY-MM-DD'));
    expect(content).toHaveAttribute('data-visible-day-count', '32');
    expect(document.querySelectorAll('.task-manager-gantt__header-day')).toHaveLength(32);
    expect(screen.getByRole('button', { name: /后10天/ })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /前30天/ }));
    expect(content).toHaveAttribute('data-range-start', dayjs().subtract(31, 'day').format('YYYY-MM-DD'));

    fireEvent.click(screen.getByRole('button', { name: '今天' }));
    expect(content).toHaveAttribute('data-range-start', dayjs().subtract(1, 'day').format('YYYY-MM-DD'));
    expect(content).toHaveAttribute('data-range-end', dayjs().add(30, 'day').format('YYYY-MM-DD'));
  });

  it('uses matching material classes for the left task column and timeline header', async () => {
    render(<TaskManagerGanttView tasks={tasks} onView={vi.fn()} />);

    const headerLabel = await screen.findByTestId('task-gantt-header-label');
    expect(headerLabel).toHaveClass('task-manager-gantt__material');
    expect(document.querySelector('.task-manager-gantt__header-day')).toHaveClass('task-manager-gantt__material');
    expect(document.querySelector('.task-manager-gantt__row-label')).toHaveClass('task-manager-gantt__material');
  });

  it('marks weekend and today columns lightly and exposes a resize handle without persisting width', async () => {
    const setItemSpy = vi.spyOn(window.localStorage.__proto__, 'setItem');
    render(<TaskManagerGanttView tasks={tasks} onView={vi.fn()} />);

    await screen.findByTestId('task-gantt-content');
    expect(document.querySelector('.task-manager-gantt__header-day--weekend')).toBeInTheDocument();
    expect(document.querySelector('.task-manager-gantt__grid-day--weekend')).toBeInTheDocument();
    expect(document.querySelector('.task-manager-gantt__header-day--today')).toBeInTheDocument();
    expect(document.querySelector('.task-manager-gantt__grid-day--today')).toBeInTheDocument();

    const handle = screen.getByTestId('task-gantt-label-resize-handle');
    expect(handle).toHaveAttribute('aria-label', '调整任务列宽');
    fireEvent.mouseDown(handle, { clientX: 200 });
    fireEvent.mouseMove(window, { clientX: 260 });
    fireEvent.mouseUp(window);

    expect(screen.getByTestId('task-gantt-header-label')).toHaveStyle({ width: '260px' });
    expect(setItemSpy).not.toHaveBeenCalled();
    setItemSpy.mockRestore();
  });

  it('keeps the timeline table visible when the selected range has no task rows', async () => {
    render(<TaskManagerGanttView tasks={[]} onView={vi.fn()} />);

    expect(await screen.findByTestId('task-gantt-content')).toBeInTheDocument();
    expect(screen.getByTestId('task-gantt-grid-background')).toBeInTheDocument();
    expect(screen.getByTestId('task-gantt-header-label')).toBeInTheDocument();
    expect(screen.queryByTestId('task-gantt-empty-grid-note')).not.toBeInTheDocument();
    expect(screen.queryByText('当前范围暂无任务')).not.toBeInTheDocument();
    expect(screen.queryByText('暂无带日期的任务')).not.toBeInTheDocument();
  });
});
