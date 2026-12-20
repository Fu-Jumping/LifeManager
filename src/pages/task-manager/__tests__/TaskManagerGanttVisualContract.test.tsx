import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { describe, expect, it, vi } from 'vitest';
import dayjs from 'dayjs';
import TaskManagerGanttView from '../components/TaskManagerGanttView';
import type { Task } from '../../../types';
import { homeV1Assets } from '../../../assets/home-v1/homeV1AssetManifest';

const nodeFs = (
  process as unknown as {
    getBuiltinModule: (moduleName: 'fs') => {
      readFileSync: (path: string, encoding: 'utf8') => string;
    };
  }
).getBuiltinModule('fs');
const ganttSceneCss = nodeFs
  .readFileSync('src/pages/task-manager/TaskManagerScene.css', 'utf8')
  .replace(/\r\n/g, '\n');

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

  it('anchors the initial range around recent past tasks when the today range is empty', async () => {
    const pastEnd = dayjs().subtract(45, 'day').startOf('day');
    const pastTasks: Task[] = [
      {
        ...tasks[0],
        id: 'past-task',
        title: '过去阶段任务',
        startDate: pastEnd.subtract(5, 'day').format('YYYY-MM-DD'),
        endDate: pastEnd.format('YYYY-MM-DD'),
      },
    ];

    render(<TaskManagerGanttView tasks={pastTasks} onView={vi.fn()} />);

    const content = await screen.findByTestId('task-gantt-content');
    expect(content).toHaveAttribute('data-range-start', pastEnd.subtract(30, 'day').format('YYYY-MM-DD'));
    expect(screen.getByTestId('task-gantt-row-label-past-task')).toBeInTheDocument();
    expect(screen.getByTestId('task-gantt-segment-past-task')).toBeInTheDocument();
  });

  it('keeps the today marker when nearby past tasks still fit in the initial range', async () => {
    const recentEnd = dayjs().subtract(10, 'day').startOf('day');
    const recentPastTasks: Task[] = [
      {
        ...tasks[0],
        id: 'recent-past-task',
        title: '近期历史任务',
        startDate: recentEnd.subtract(4, 'day').format('YYYY-MM-DD'),
        endDate: recentEnd.format('YYYY-MM-DD'),
      },
    ];

    render(<TaskManagerGanttView tasks={recentPastTasks} onView={vi.fn()} />);

    const content = await screen.findByTestId('task-gantt-content');
    expect(content).toHaveAttribute('data-range-start', dayjs().subtract(31, 'day').format('YYYY-MM-DD'));
    expect(content).toHaveAttribute('data-range-end', dayjs().format('YYYY-MM-DD'));
    expect(document.querySelector('.task-manager-gantt__header-day--today')).toBeInTheDocument();
    expect(document.querySelector('.task-manager-gantt__grid-day--today')).toBeInTheDocument();
    expect(screen.getByTestId('task-gantt-segment-recent-past-task')).toBeInTheDocument();
  });

  it('uses the active paper accent for uncolored task markers and bars', async () => {
    render(<TaskManagerGanttView tasks={tasks} onView={vi.fn()} />);

    const segment = await screen.findByTestId('task-gantt-segment-task-1');
    const marker = screen.getByTestId('task-gantt-row-label-task-1').querySelector('.task-manager-gantt__row-copy > span');
    expect(segment.style.getPropertyValue('--gantt-bar-accent')).toBe('var(--lm-paper-accent)');
    expect(marker).toHaveStyle({ backgroundColor: 'var(--lm-paper-accent)' });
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
    expect(screen.getByText('当前时间范围暂无任务')).toBeInTheDocument();
    expect(document.querySelector('.task-manager-empty-state__icon')).toHaveAttribute('src', homeV1Assets.metricTasks);
    expect(screen.queryByTestId('task-gantt-empty-grid-note')).not.toBeInTheDocument();
    expect(screen.queryByText('当前范围暂无任务')).not.toBeInTheDocument();
    expect(screen.queryByText('暂无带日期的任务')).not.toBeInTheDocument();
  });

  it('normalizes reversed task dates and cleans up resize listeners on Escape and blur (TM-09 & TM-10)', async () => {
    const reversedTask: Task = {
      ...tasks[0],
      id: 'reversed-task',
      title: '逆序任务',
      startDate: dayjs().add(3, 'day').format('YYYY-MM-DD'),
      endDate: dayjs().format('YYYY-MM-DD'),
    };
    const { unmount } = render(<TaskManagerGanttView tasks={[reversedTask]} onView={vi.fn()} />);

    const segment = await screen.findByTestId('task-gantt-segment-reversed-task');
    const widthPx = parseFloat(segment.style.width);
    expect(Number.isFinite(widthPx)).toBe(true);
    expect(widthPx).toBeGreaterThan(40);

    const handle = screen.getByTestId('task-gantt-label-resize-handle');
    const headerLabel = screen.getByTestId('task-gantt-header-label');

    fireEvent.mouseDown(handle, { clientX: 200 });
    expect(headerLabel).toHaveClass('task-manager-gantt__header-label--resizing');
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(headerLabel).not.toHaveClass('task-manager-gantt__header-label--resizing');

    fireEvent.mouseDown(handle, { clientX: 200 });
    expect(headerLabel).toHaveClass('task-manager-gantt__header-label--resizing');
    fireEvent.blur(window);
    expect(headerLabel).not.toHaveClass('task-manager-gantt__header-label--resizing');

    unmount();
  });

  it('aligns gantt border-box geometry, fixes dark-contrast bars, supports continuous projects, and resets width on double-click (P0-2 & P1-7)', async () => {
    const today = '2026-06-20';
    const monthStartTask: Task = {
      id: 'clipped-task',
      title: '跨月任务',
      status: 'completed',
      isDailyPlan: false,
      timeSpent: 0,
      startDate: '2026-06-10',
      endDate: '2026-08-10',
      createdAt: '2026-06-01T08:00:00.000Z',
      updatedAt: '2026-06-01T08:00:00.000Z',
    };
    const continuousProject: Task = {
      id: 'proj-cont',
      title: '持续型项目条',
      status: 'todo',
      isDailyPlan: false,
      timeSpent: 0,
      dateMode: 'progress',
      startDate: '2026-06-19',
      progressConfig: { type: 'count', total: 10, unit: '次', currentCount: 3 },
      projectMeta: { kind: 'continuous', status: 'in_progress', manualStatus: null },
      createdAt: '2026-06-01T08:00:00.000Z',
      updatedAt: '2026-06-01T08:00:00.000Z',
    };

    const { container } = render(
      <TaskManagerGanttView
        tasks={[monthStartTask, continuousProject]}
        logicalDate={today}
        onView={vi.fn()}
      />,
    );

    const ganttSection = container.querySelector('.task-manager-gantt') as HTMLElement;
    expect(ganttSection.style.getPropertyValue('--task-manager-gantt-label-width')).toBe('200px');

    const completedSegment = await screen.findByTestId('task-gantt-segment-clipped-task');
    expect(completedSegment).toHaveClass(
      'task-manager-gantt__segment--completed',
      'task-manager-gantt__segment--clipped-left',
      'task-manager-gantt__segment--clipped-right',
    );
    expect(completedSegment.style.getPropertyValue('--gantt-bar-accent')).toBe('var(--lm-ds-success-base)');

    const projectSegment = screen.getByTestId('task-gantt-segment-proj-cont');
    expect(parseFloat(projectSegment.style.width)).toBe(72);

    expect(container.querySelector('.task-manager-gantt__header-day--month-start')).toHaveTextContent('7月');
    expect(container.querySelector('.task-manager-gantt__grid-day--month-start')).toBeInTheDocument();

    const handle = screen.getByTestId('task-gantt-label-resize-handle');
    fireEvent.mouseDown(handle, { clientX: 200 });
    fireEvent.mouseMove(window, { clientX: 280 });
    fireEvent.mouseUp(window);
    expect(screen.getByTestId('task-gantt-header-label')).toHaveStyle({ width: '280px' });

    fireEvent.doubleClick(handle);
    expect(screen.getByTestId('task-gantt-header-label')).toHaveStyle({ width: '200px' });

    expect(ganttSceneCss).toContain('box-shadow: inset 2px 0 0 var(--lm-paper-accent);');
    expect(ganttSceneCss).not.toContain('border-left: 2px solid');
    expect(ganttSceneCss).not.toContain('#52c41a');
  });
});
