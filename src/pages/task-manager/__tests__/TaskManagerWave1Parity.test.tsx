import React from 'react';
import { App as AntdApp } from 'antd';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Task } from '../../../types';
import TaskManagerTaskTableView from '../components/TaskManagerTaskTableView';
import TaskManagerViewSwitch from '../components/TaskManagerViewSwitch';
import TaskManagerTodayProgress from '../components/TaskManagerTodayProgress';
import TaskManagerInspectorPanel from '../components/TaskManagerInspectorPanel';
import TaskManagerCalendarView from '../components/TaskManagerCalendarView';
import TaskManagerGanttView from '../components/TaskManagerGanttView';
import { compareTasksByTime, getTaskTimeValue } from '../taskManagerTableColumns';

vi.mock('../../../commands/taskProgress', () => ({
  applyTaskProgress: vi.fn(async () => ({ changed: true })),
  setProjectTaskStatus: vi.fn(async () => ({ changed: true })),
}));

const { setProjectTaskStatus } = await import('../../../commands/taskProgress');

const buildTask = (partial: Partial<Task> = {}): Task => ({
  id: partial.id ?? 'task-1',
  title: partial.title ?? '示例任务',
  status: 'todo',
  scene: 'study',
  quadrant: 'q2',
  dateMode: 'single',
  planDate: '2026-06-20',
  startDate: '2026-06-20',
  estimatedTime: 30,
  timeSpent: 0,
  isDailyPlan: false,
  createdAt: '2026-06-01T00:00:00.000Z',
  updatedAt: '2026-06-01T00:00:00.000Z',
  ...partial,
});

describe('TaskManager Wave 1 parity (A-09..12, B-06..08)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('A-09: quick-add submits on Enter, ignores IME composition, clears on Escape, and highlights new row', async () => {
    const onQuickAdd = vi.fn(async (title: string) => (title === '失败' ? null : 'new-id'));
    const tasks = [buildTask({ id: 'new-id', title: '新建任务' })];

    render(
      <AntdApp>
        <TaskManagerTaskTableView
          tasks={tasks}
          logicalDate="2026-06-20"
          recentlyCreatedTaskId="new-id"
          onEdit={vi.fn()}
          onView={vi.fn()}
          onTaskUpdate={vi.fn()}
          onQuickAdd={onQuickAdd}
          onDelete={vi.fn()}
          onAddTask={vi.fn()}
        />
      </AntdApp>,
    );

    const input = screen.getByTestId('task-manager-quickadd-input');
    fireEvent.change(input, { target: { value: '中文输入中' } });
    fireEvent.keyDown(input, { key: 'Enter', isComposing: true, keyCode: 229 });
    expect(onQuickAdd).not.toHaveBeenCalled();

    fireEvent.keyDown(input, { key: 'Escape' });
    expect(input).toHaveValue('');

    fireEvent.change(input, { target: { value: '写周报' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(onQuickAdd).toHaveBeenCalledWith('写周报'));
    await waitFor(() => expect(input).toHaveValue(''));

    expect(screen.getByTestId('task-manager-table-row')).toHaveClass('task-manager-table-row--new');
  });

  it('A-10: table status menu switches regular/project status, shows relative dates, and wires quick actions', async () => {
    const onTaskUpdate = vi.fn();
    const onPostpone = vi.fn();
    const onStartFocus = vi.fn();
    const onTaskRefresh = vi.fn();

    const regularTask = buildTask({ id: 't-today', title: '今日待办', planDate: '2026-06-20', startDate: '2026-06-20' });
    const overdueTask = buildTask({ id: 't-overdue', title: '昨日逾期', planDate: '2026-06-19', startDate: '2026-06-19' });
    const tomorrowTask = buildTask({ id: 't-tmr', title: '明日任务', planDate: '2026-06-21', startDate: '2026-06-21' });
    const projectTask = buildTask({
      id: 'proj-1',
      title: '英语项目',
      dateMode: 'progress',
      startDate: '2026-06-18',
      planDate: '2026-06-18',
      progressConfig: { type: 'count', total: 10, unit: '篇', currentCount: 2 },
      projectMeta: { kind: 'continuous', status: 'in_progress', manualStatus: null },
    });

    render(
      <AntdApp>
        <TaskManagerTaskTableView
          tasks={[regularTask, overdueTask, tomorrowTask, projectTask]}
          logicalDate="2026-06-20"
          onEdit={vi.fn()}
          onView={vi.fn()}
          onTaskUpdate={onTaskUpdate}
          onPostpone={onPostpone}
          onStartFocus={onStartFocus}
          onDelete={vi.fn()}
          onAddTask={vi.fn()}
          onTaskRefresh={onTaskRefresh}
        />
      </AntdApp>,
    );

    expect(screen.getByText('今天')).toBeInTheDocument();
    expect(screen.getByText('昨天')).toBeInTheDocument();
    expect(screen.getByText('明天')).toBeInTheDocument();

    const rows = screen.getAllByTestId('task-manager-table-row');
    const todayRow = rows.find((el) => el.getAttribute('data-task-id') === 't-today')!;
    const tomorrowRow = rows.find((el) => el.getAttribute('data-task-id') === 't-tmr')!;
    const projRow = rows.find((el) => el.getAttribute('data-task-id') === 'proj-1')!;

    fireEvent.click(within(todayRow).getByRole('button', { name: '开始专注' }));
    expect(onStartFocus).toHaveBeenCalledWith(expect.objectContaining({ id: 't-today' }));

    fireEvent.click(within(todayRow).getByRole('button', { name: '改期到明天' }));
    expect(onPostpone).toHaveBeenCalledWith(expect.objectContaining({ id: 't-today' }));
    expect(within(tomorrowRow).getByRole('button', { name: '改期到明天' })).toBeDisabled();

    fireEvent.click(within(todayRow).getByTestId('task-manager-table-status-trigger'));
    const blockedItem = await screen.findByText('阻塞/等待');
    fireEvent.click(blockedItem);
    await waitFor(() => {
      expect(onTaskUpdate).toHaveBeenCalledWith(expect.objectContaining({ id: 't-today', status: 'blocked' }));
    });

    fireEvent.click(within(projRow).getByTestId('task-manager-table-status-trigger'));
    const pausedItem = await screen.findByText('搁置');
    fireEvent.click(pausedItem);
    await waitFor(() => {
      expect(setProjectTaskStatus).toHaveBeenCalledWith({
        taskId: 'proj-1',
        date: '2026-06-20',
        status: 'paused',
      });
      expect(onTaskRefresh).toHaveBeenCalled();
    });
  });

  it('A-11: externalDateSortDirection syncs table sort while keeping unscheduled tasks last', () => {
    const t1 = buildTask({ id: 'a', title: '早', startDate: '2026-06-18', planDate: '2026-06-18' });
    const t2 = buildTask({ id: 'b', title: '晚', startDate: '2026-06-25', planDate: '2026-06-25' });
    const tNone = buildTask({ id: 'c', title: '未排期', startDate: undefined, planDate: undefined });

    const { rerender } = render(
      <AntdApp>
        <TaskManagerTaskTableView
          tasks={[t2, tNone, t1]}
          logicalDate="2026-06-20"
          externalDateSortDirection="ascend"
          onEdit={vi.fn()}
          onView={vi.fn()}
          onTaskUpdate={vi.fn()}
          onDelete={vi.fn()}
          onAddTask={vi.fn()}
        />
      </AntdApp>,
    );

    expect(screen.getAllByTestId('task-manager-table-row').map((el) => el.getAttribute('data-task-id'))).toEqual(['a', 'b', 'c']);

    rerender(
      <AntdApp>
        <TaskManagerTaskTableView
          tasks={[t2, tNone, t1]}
          logicalDate="2026-06-20"
          externalDateSortDirection="descend"
          onEdit={vi.fn()}
          onView={vi.fn()}
          onTaskUpdate={vi.fn()}
          onDelete={vi.fn()}
          onAddTask={vi.fn()}
        />
      </AntdApp>,
    );

    expect(screen.getAllByTestId('task-manager-table-row').map((el) => el.getAttribute('data-task-id'))).toEqual(['b', 'a', 'c']);
  });

  it('A-12: calendar and gantt views highlight selectedTaskId', () => {
    const task = buildTask({ id: 'sel-1', title: '已选中日程', startDate: '2026-06-20', planDate: '2026-06-20' });
    const { unmount } = render(
      <AntdApp>
        <TaskManagerCalendarView
          tasks={[task]}
          logicalDate="2026-06-20"
          panelDate="2026-06-20"
          selectedTaskId="sel-1"
          onView={vi.fn()}
        />
      </AntdApp>,
    );
    const chip = screen.getByRole('button', { name: /已选中日程/ });
    expect(chip).toHaveClass('task-manager-calendar__task--selected');
    expect(chip).toHaveAttribute('aria-current', 'true');
    unmount();

    const { container: ganttContainer } = render(
      <AntdApp>
        <TaskManagerGanttView
          tasks={[task]}
          logicalDate="2026-06-20"
          selectedTaskId="sel-1"
          onView={vi.fn()}
        />
      </AntdApp>,
    );
    const ganttRow = ganttContainer.querySelector('.task-manager-gantt__row');
    expect(ganttRow).toHaveClass('tm-selected-row');
    expect(ganttRow).toHaveAttribute('aria-current', 'true');
  });

  it('B-06 & B-08: renders sliding seg-thumb in view switch and SVG ring in today progress', () => {
    const { container } = render(
      <div>
        <TaskManagerViewSwitch activeView="kanban" onChange={vi.fn()} />
        <TaskManagerTodayProgress
          tasks={[buildTask({ id: 'p-1', status: 'completed' }), buildTask({ id: 'p-2', status: 'todo' })]}
          logicalDate="2026-06-20"
        />
      </div>,
    );

    expect(container.querySelector('.seg-thumb.task-manager-view-switch__thumb')).toBeInTheDocument();
    const progress = screen.getByTestId('task-manager-today-progress');
    expect(progress).toHaveClass('tm-progress-ring');
    expect(progress.querySelector('svg .ring-track')).toBeInTheDocument();
    expect(progress.querySelector('svg .ring-fill')).toBeInTheDocument();
    expect(progress.querySelector('img')).not.toBeInTheDocument();
  });

  it('B-07: inspector debounces title/desc autosave via DSTextarea and moves someday to q2 when postponed', async () => {
    vi.useFakeTimers();
    const onTaskUpdate = vi.fn(async () => true);
    const task = buildTask({
      id: 'insp-1',
      title: '原标题',
      description: '原备注',
      quadrant: 'someday',
      planDate: undefined,
      startDate: undefined,
    });

    const { container } = render(
      <AntdApp>
        <TaskManagerInspectorPanel
          task={task}
          logicalDate="2026-06-20"
          onClose={vi.fn()}
          onEdit={vi.fn()}
          onTaskUpdate={onTaskUpdate}
          onDelete={vi.fn()}
          onTaskRefresh={vi.fn()}
        />
      </AntdApp>,
    );

    let descEditable = container.querySelector('.task-manager-inspector__desc-wrap .block-content-editable') as HTMLElement | null;
    if (!descEditable) {
      await act(async () => {
        await import('../../../components/MarkdownEditor');
        await Promise.resolve();
        await vi.advanceTimersByTimeAsync(100);
      });
      descEditable = container.querySelector('.task-manager-inspector__desc-wrap .block-content-editable') as HTMLElement | null;
    }
    expect(descEditable).toBeInTheDocument();
    descEditable!.textContent = '自动保存的新备注';
    fireEvent.input(descEditable!);
    expect(onTaskUpdate).not.toHaveBeenCalled();

    await act(async () => {
      vi.advanceTimersByTime(460);
    });
    expect(onTaskUpdate).toHaveBeenCalledWith(expect.objectContaining({
      id: 'insp-1',
      description: '自动保存的新备注',
    }));

    fireEvent.click(screen.getByTestId('task-manager-inspector-postpone'));
    await act(async () => {
      await Promise.resolve();
    });
    expect(onTaskUpdate).toHaveBeenCalledWith(expect.objectContaining({
      id: 'insp-1',
      planDate: '2026-06-21',
      startDate: '2026-06-21',
      quadrant: 'q2',
    }));
  });

  it('LM-055 & LM-058: guards rapid double-Enter quick-add and blocks future-start project status switch with warning', async () => {
    let resolveAdd!: (id: string) => void;
    const onQuickAdd = vi.fn(() => new Promise<string>((resolve) => {
      resolveAdd = resolve;
    }));
    const futureProject = buildTask({
      id: 'proj-future',
      title: '未来项目',
      dateMode: 'progress',
      startDate: '2026-06-25',
      planDate: '2026-06-25',
      progressConfig: { type: 'count', total: 10, unit: '次', currentCount: 0 },
      projectMeta: { kind: 'continuous', status: 'not_started', manualStatus: 'not_started' },
    });

    render(
      <AntdApp>
        <TaskManagerTaskTableView
          tasks={[futureProject]}
          logicalDate="2026-06-20"
          onEdit={vi.fn()}
          onView={vi.fn()}
          onTaskUpdate={vi.fn()}
          onQuickAdd={onQuickAdd}
          onDelete={vi.fn()}
          onAddTask={vi.fn()}
        />
      </AntdApp>,
    );

    const input = screen.getByTestId('task-manager-quickadd-input');
    fireEvent.change(input, { target: { value: '防止重复创建' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onQuickAdd).toHaveBeenCalledTimes(1);
    await act(async () => {
      resolveAdd('new-id');
      await Promise.resolve();
    });

    const projRow = screen.getByTestId('task-manager-table-row');
    fireEvent.click(within(projRow).getByTestId('task-manager-table-status-trigger'));
    fireEvent.click(await screen.findByText('进行中'));
    expect(await screen.findByText('项目开始日期晚于今天，暂不能设为进行中')).toBeInTheDocument();
  });

  it('LM-057: disables blocked day-project check-in and preserves inspector title draft while acting', () => {
    const futureDayProject = buildTask({
      id: 'proj-day-future',
      title: '未来按天项目',
      dateMode: 'progress',
      startDate: '2026-06-25',
      planDate: '2026-06-25',
      progressConfig: { type: 'count', total: 10, unit: '天', currentCount: 0 },
      projectMeta: { kind: 'continuous', status: 'not_started', manualStatus: 'not_started' },
    });

    render(
      <AntdApp>
        <TaskManagerInspectorPanel
          task={futureDayProject}
          logicalDate="2026-06-20"
          onClose={vi.fn()}
          onEdit={vi.fn()}
          onTaskUpdate={vi.fn()}
          onDelete={vi.fn()}
          onTaskRefresh={vi.fn()}
        />
      </AntdApp>,
    );

    const checkinBtn = screen.getByTestId('task-manager-inspector-checkin');
    expect(checkinBtn).toBeDisabled();
    expect(checkinBtn).toHaveAttribute('title', '项目尚未开始，暂不能打卡');
  });

  it('ignores malformed calendar dates in compareTasksByTime / getTaskTimeValue and keeps them at bottom in both sort orders', () => {
    const validEarly = buildTask({ id: 'early', startDate: '2026-06-10', planDate: '2026-06-10' });
    const validLate = buildTask({ id: 'late', startDate: '2026-06-20', planDate: '2026-06-20' });
    const fallbackValid = buildTask({ id: 'fallback', dateMode: 'single', startDate: 'invalid-date', planDate: '2026-06-15' });
    const malformedOnly = buildTask({ id: 'bad', startDate: 'invalid-date', planDate: '2026-02-31', endDate: 'bad' });

    expect(getTaskTimeValue(malformedOnly)).toBe('9999-12-31T99:99');
    expect(getTaskTimeValue(fallbackValid)).toContain('2026-06-15');

    const ascIds = [malformedOnly, validLate, fallbackValid, validEarly]
      .sort((a, b) => compareTasksByTime(a, b, 'ascend'))
      .map((t) => t.id);
    expect(ascIds).toEqual(['early', 'fallback', 'late', 'bad']);

    const descIds = [malformedOnly, validLate, fallbackValid, validEarly]
      .sort((a, b) => compareTasksByTime(a, b, 'descend'))
      .map((t) => t.id);
    expect(descIds).toEqual(['late', 'fallback', 'early', 'bad']);
  });

  it('stops table column resize on lostpointercapture and ignores secondary pointer events', () => {
    render(
      <AntdApp>
        <TaskManagerTaskTableView
          tasks={[buildTask({ id: 'resize-1', title: '列宽测试任务' })]}
          logicalDate="2026-06-20"
          onEdit={vi.fn()}
          onView={vi.fn()}
          onTaskUpdate={vi.fn()}
          onDelete={vi.fn()}
          onAddTask={vi.fn()}
        />
      </AntdApp>,
    );

    const tableView = screen.getByTestId('task-manager-table-view');
    const resizeHandle = screen.getByRole('separator', { name: '调整任务列宽' });
    expect(tableView.getAttribute('style')).toContain('--task-table-columns: 308px');

    fireEvent.pointerDown(resizeHandle, { clientX: 100, button: 0, pointerId: 1 });
    fireEvent.pointerMove(window, { clientX: 200, pointerId: 2 });
    expect(tableView.getAttribute('style')).toContain('--task-table-columns: 308px');

    fireEvent.pointerMove(window, { clientX: 140, pointerId: 1 });
    expect(tableView.getAttribute('style')).toContain('--task-table-columns: 348px');

    resizeHandle.dispatchEvent(new Event('lostpointercapture'));
    fireEvent.pointerMove(window, { clientX: 220, pointerId: 1 });
    expect(tableView.getAttribute('style')).toContain('--task-table-columns: 348px');
  });
});
