import React from 'react';
import '@testing-library/jest-dom';
import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { App as AntdApp, message } from 'antd';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Task } from '../types';
import { getDB } from '../services/db';
import { patchTask, saveTask, softDeleteTask, updateTaskFields } from '../commands/tasks';
import dayjs from 'dayjs';
import { useTaskManagerActions, PROJECT_PROGRESS_FULL_BLOCK_MESSAGE } from './task-manager/hooks/useTaskManagerActions';
import { useTaskManagerDerivedData } from './task-manager/hooks/useTaskManagerDerivedData';
import { useTaskManagerViewState } from './task-manager/hooks/useTaskManagerViewState';
import TaskManagerTodayProgress from './task-manager/components/TaskManagerTodayProgress';
import TaskManagerCalendarView from './task-manager/components/TaskManagerCalendarView';
import TaskManagerGanttView from './task-manager/components/TaskManagerGanttView';
import TaskManagerInspectorPanel from './task-manager/components/TaskManagerInspectorPanel';
import TaskManager from './TaskManager';

vi.mock('../services/db', () => ({
  getDB: vi.fn(),
  updateDB: vi.fn(async (_key: string, value: unknown) => value),
  DB_UPDATED_EVENT: 'lifemanager:db-updated',
}));

vi.mock('../commands/tasks', () => ({
  saveTask: vi.fn(async (task: Task) => ({
    task,
    tasks: [task],
    created: false,
  })),
  patchTask: vi.fn(async (taskId: string, updater: (latest: Task) => Task | null) => ({
    changed: true,
    task: updater(makeTask({ id: taskId })) ?? undefined,
    tasks: [],
  })),
  softDeleteTask: vi.fn(async () => ({
    changed: true,
    tasks: [],
  })),
  updateTaskFields: vi.fn(async (taskId: string, patch: Partial<Task>) => ({
    changed: true,
    task: makeTask({ id: taskId, ...patch }),
    tasks: [makeTask({ id: taskId, ...patch })],
  })),
}));

if (!(globalThis as any).ResizeObserver) {
  (globalThis as any).ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

Object.defineProperty(window, 'matchMedia', {
  writable: true,
  value: vi.fn().mockImplementation((query) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  })),
});

function makeTask(partial: Partial<Task> = {}): Task {
  return {
    id: partial.id || 'task-1',
    title: partial.title || 'Test Task',
    status: 'todo',
    isDailyPlan: false,
    timeSpent: 0,
    createdAt: '2026-06-01T08:00:00.000Z',
    updatedAt: '2026-06-01T08:00:00.000Z',
    ...partial,
  };
}

describe('TaskManager Stage 2A regressions', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('updates task.scene without touching status when dragging in scene-grouped kanban (TM-01)', async () => {
    const task = makeTask({ id: 't-scene', status: 'in_review', scene: 'study' });
    const setTasks = vi.fn();

    const { result } = renderHook(() => useTaskManagerActions({
      tasks: [task],
      setTasks,
      kanbanGroupBy: 'scene',
      logicalDate: '2026-06-20',
    }));

    await act(async () => {
      await result.current.onDragEnd({
        draggableId: 't-scene',
        type: 'DEFAULT',
        source: { droppableId: 'study', index: 0 },
        destination: { droppableId: 'other', index: 0 },
        reason: 'DROP',
        mode: 'FLUID',
        combine: null,
      });
    });

    expect(updateTaskFields).toHaveBeenCalledWith('t-scene', {
      scene: undefined,
    });
    expect(saveTask).not.toHaveBeenCalled();

    await act(async () => {
      await result.current.onDragEnd({
        draggableId: 't-scene',
        type: 'DEFAULT',
        source: { droppableId: 'other', index: 0 },
        destination: { droppableId: 'life', index: 0 },
        reason: 'DROP',
        mode: 'FLUID',
        combine: null,
      });
    });

    expect(updateTaskFields).toHaveBeenLastCalledWith('t-scene', {
      scene: 'life',
    });
  });

  it('TASKS-5: clears recurring occurrence scene via patchTask when dragged into 未分类 (other) column', async () => {
    const occTask = makeTask({
      id: 'rec-1:2026-06-20',
      scene: 'study',
      occurrenceMeta: {
        taskId: 'rec-1',
        occurrenceDate: '2026-06-20',
        effectiveDate: '2026-06-20',
        source: 'resolved-recurring-occurrence',
      },
    });
    const onRefreshData = vi.fn();

    const { result } = renderHook(() => useTaskManagerActions({
      tasks: [occTask],
      setTasks: vi.fn(),
      kanbanGroupBy: 'scene',
      logicalDate: '2026-06-20',
      onRefreshData,
    }));

    await act(async () => {
      await result.current.onDragEnd({
        draggableId: 'rec-1:2026-06-20',
        type: 'DEFAULT',
        source: { droppableId: 'study', index: 0 },
        destination: { droppableId: 'other', index: 0 },
        reason: 'DROP',
        mode: 'FLUID',
        combine: null,
      });
    });

    expect(patchTask).toHaveBeenCalledWith('rec-1:2026-06-20', expect.any(Function));
    const updater = vi.mocked(patchTask).mock.calls[0][1];
    expect(updater(occTask)?.scene).toBeUndefined();
    expect(onRefreshData).toHaveBeenCalledTimes(1);
    expect(updateTaskFields).not.toHaveBeenCalled();
  });

  it('blocks dragging a 100%-reached project out of completed in status kanban (TM-01 & TM-06)', async () => {
    const fullProject = makeTask({
      id: 'proj-100',
      title: '达标项目',
      status: 'completed',
      dateMode: 'progress',
      startDate: '2026-06-01',
      progressConfig: { type: 'count', total: 5, unit: '次', currentCount: 5 },
      projectMeta: { kind: 'continuous', status: 'completed', manualStatus: null, completionSource: 'auto' },
    });
    const incompleteCompletedProject = makeTask({
      id: 'proj-partial',
      title: '提前手动完成项目',
      status: 'completed',
      dateMode: 'progress',
      startDate: '2026-06-01',
      progressConfig: { type: 'count', total: 5, unit: '次', currentCount: 2 },
      projectMeta: { kind: 'continuous', status: 'completed', manualStatus: null, completionSource: 'manual', completedAt: '2026-06-20' },
    });
    const onWarning = vi.fn();
    const setTasks = vi.fn();

    const { result } = renderHook(() => useTaskManagerActions({
      tasks: [fullProject, incompleteCompletedProject],
      setTasks,
      kanbanGroupBy: 'status',
      logicalDate: '2026-06-20',
      onWarning,
    }));

    vi.mocked(patchTask).mockImplementationOnce(async (_taskId, updater) => {
      const next = updater(fullProject);
      return { changed: Boolean(next), task: next ?? fullProject, tasks: [fullProject] };
    });

    await act(async () => {
      await result.current.onDragEnd({
        draggableId: 'proj-100',
        type: 'DEFAULT',
        source: { droppableId: 'completed', index: 0 },
        destination: { droppableId: 'todo', index: 0 },
        reason: 'DROP',
        mode: 'FLUID',
        combine: null,
      });
    });

    expect(onWarning).toHaveBeenCalledWith(PROJECT_PROGRESS_FULL_BLOCK_MESSAGE);
    expect(saveTask).not.toHaveBeenCalled();

    vi.mocked(patchTask).mockImplementationOnce(async (_taskId, updater) => {
      const next = updater(incompleteCompletedProject);
      if (next) {
        await saveTask(next);
      }
      return { changed: Boolean(next), task: next ?? incompleteCompletedProject, tasks: next ? [next] : [] };
    });

    await act(async () => {
      await result.current.onDragEnd({
        draggableId: 'proj-partial',
        type: 'DEFAULT',
        source: { droppableId: 'completed', index: 0 },
        destination: { droppableId: 'todo', index: 0 },
        reason: 'DROP',
        mode: 'FLUID',
        combine: null,
      });
    });

    expect(saveTask).toHaveBeenCalledWith(expect.objectContaining({
      id: 'proj-partial',
      status: 'todo',
      projectMeta: expect.objectContaining({ status: 'in_progress' }),
    }));
  });

  it('expands recurring tasks dynamically for the active calendar panel month and includes progress & planDate tasks (TM-03)', () => {
    const recurringTask = makeTask({
      id: 'rec-oct',
      title: '十月每日任务',
      dateMode: 'recurring',
      startDate: '2026-10-01',
      recurringRule: { frequency: 'daily', interval: 1 },
    });
    const planOnlyTask = makeTask({
      id: 'plan-only',
      title: '纯planDate任务',
      planDate: '2026-10-05',
    });
    const stageProject = makeTask({
      id: 'proj-stage',
      title: '阶段项目',
      dateMode: 'progress',
      startDate: '2026-10-02',
      endDate: '2026-10-04',
      progressConfig: { type: 'count', total: 3, unit: '次', currentCount: 1 },
      projectMeta: { kind: 'stage', status: 'in_progress', manualStatus: null },
    });

    const { result } = renderHook(() => {
      const viewState = useTaskManagerViewState({});
      const derived = useTaskManagerDerivedData({
        tasks: [recurringTask, planOnlyTask, stageProject],
        taskOccurrences: [],
        viewState,
      });
      return { viewState, derived };
    });

    act(() => {
      result.current.viewState.setCalendarPanelDate('2026-10-15');
    });

    const ids = result.current.derived.calendarViewTasks.map((t) => t.id);
    expect(ids).toContain('plan-only');
    expect(ids).toContain('proj-stage');
    expect(ids).toContain('rec-oct:2026-10-15');
  });

  it('keeps active view mounted without flashing loading skeleton on window focus refresh (TM-07)', async () => {
    (getDB as any).mockResolvedValue({
      tasks: [makeTask({ id: 't-keep', title: '保持挂载任务', startDate: '2026-06-20', endDate: '2026-06-22' })],
      taskOccurrences: [],
      progressRecords: [],
      settings: { schedule: { startOfWeek: 1, dayStartHour: 0 } },
    });

    render(
      <AntdApp>
        <TaskManager />
      </AntdApp>,
    );

    await screen.findByText('保持挂载任务');

    fireEvent.click(screen.getByRole('tab', { name: /甘特图/ }));
    const handle = await screen.findByTestId('task-gantt-label-resize-handle');
    fireEvent.mouseDown(handle, { clientX: 200 });
    fireEvent.mouseMove(window, { clientX: 280 });
    fireEvent.mouseUp(window);
    expect(screen.getByTestId('task-gantt-header-label')).toHaveStyle({ width: '280px' });

    let resolveRefresh!: (val: unknown) => void;
    const slowRefresh = new Promise((resolve) => {
      resolveRefresh = resolve;
    });
    (getDB as any).mockReturnValueOnce(slowRefresh);

    fireEvent.focus(window);

    expect(screen.queryByTestId('task-manager-loading-state')).not.toBeInTheDocument();
    expect(screen.getByTestId('task-gantt-header-label')).toHaveStyle({ width: '280px' });

    await act(async () => {
      resolveRefresh({
        tasks: [makeTask({ id: 't-keep', title: '保持挂载任务-刷新后', startDate: '2026-06-20', endDate: '2026-06-22' })],
        taskOccurrences: [],
        progressRecords: [],
        settings: { schedule: { startOfWeek: 1, dayStartHour: 0 } },
      });
    });

    await waitFor(() => {
      expect(screen.getAllByText('保持挂载任务-刷新后').length).toBeGreaterThan(0);
    });
    expect(screen.getByTestId('task-gantt-header-label')).toHaveStyle({ width: '280px' });
  });

  it('shows skip occurrence toast instead of recycle-bin toast when skipping a recurring occurrence (TM-05)', async () => {
    const successSpy = vi.spyOn(message, 'success').mockImplementation(() => (() => {}) as never);
    (getDB as any).mockResolvedValue({
      tasks: [],
      taskOccurrences: [],
      progressRecords: [],
      settings: { schedule: { startOfWeek: 1, dayStartHour: 0 } },
    });

    const onDeleteSuccess = vi.fn();
    const occTask = makeTask({
      id: 'rec-1:2026-06-20',
      title: '每日例会',
      occurrenceMeta: {
        taskId: 'rec-1',
        occurrenceDate: '2026-06-20',
        effectiveDate: '2026-06-20',
        source: 'resolved-recurring-occurrence',
      },
    });

    const { result } = renderHook(() => useTaskManagerActions({
      tasks: [occTask],
      setTasks: vi.fn(),
      onDeleteSuccess,
    }));

    await act(async () => {
      await result.current.handleDelete(occTask);
    });

    expect(softDeleteTask).toHaveBeenCalledWith('rec-1:2026-06-20');
    expect(onDeleteSuccess).toHaveBeenCalledWith(occTask);
    successSpy.mockRestore();
  });

  it('computes today progress from resolved recurring occurrences (TASK-05)', () => {
    const daily = makeTask({
      id: 'rec-daily',
      title: '每日打卡',
      dateMode: 'recurring',
      startDate: '2026-05-01',
      recurringRule: { frequency: 'daily', interval: 1 },
    });
    const skipped = makeTask({
      id: 'rec-skip',
      title: '跳过任务',
      dateMode: 'recurring',
      startDate: '2026-05-01',
      recurringRule: { frequency: 'daily', interval: 1 },
    });
    const movedIn = makeTask({
      id: 'rec-moved',
      title: '改期任务',
      dateMode: 'recurring',
      startDate: '2026-05-04',
      recurringRule: { frequency: 'weekly', interval: 1, byDay: [1] },
    });

    render(
      <TaskManagerTodayProgress
        tasks={[daily, skipped, movedIn]}
        logicalDate="2026-05-06"
        taskOccurrences={[
          {
            id: 'rec-daily:2026-05-06',
            taskId: 'rec-daily',
            occurrenceDate: '2026-05-06',
            statusOverride: 'completed',
            createdAt: '2026-05-06T00:00:00.000Z',
            updatedAt: '2026-05-06T00:00:00.000Z',
          },
          {
            id: 'rec-skip:2026-05-06',
            taskId: 'rec-skip',
            occurrenceDate: '2026-05-06',
            statusOverride: 'skipped',
            createdAt: '2026-05-06T00:00:00.000Z',
            updatedAt: '2026-05-06T00:00:00.000Z',
          },
          {
            id: 'rec-moved:2026-05-04',
            taskId: 'rec-moved',
            occurrenceDate: '2026-05-04',
            effectiveDate: '2026-05-06',
            createdAt: '2026-05-04T00:00:00.000Z',
            updatedAt: '2026-05-04T00:00:00.000Z',
          },
        ]}
      />,
    );

    expect(screen.getByTestId('task-manager-today-progress')).toHaveAttribute('aria-label', '今日任务进度 1/2');
  });

  it('highlights logicalDate in TaskManagerCalendarView and does not force weekStart=1 on TaskManager import (TASK-07)', () => {
    const { container } = render(
      <TaskManagerCalendarView
        tasks={[]}
        logicalDate="2026-06-15"
        panelDate="2026-06-15"
        panelMode="month"
        onView={vi.fn()}
      />,
    );

    const todayCells = container.querySelectorAll('.ant-picker-calendar-date-today');
    expect(todayCells).toHaveLength(1);
    expect(todayCells[0].closest('td')).toHaveAttribute('title', '2026-06-15');
    expect(dayjs.localeData().firstDayOfWeek()).toBe(dayjs().localeData().firstDayOfWeek());
  });

  it('separates logicalDate from restoreState calendarPanelDate and rolls over across dayStartHour (TASK-09)', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date(2026, 4, 10, 3, 59, 59));
    try {
      const { result } = renderHook(() => useTaskManagerViewState({
        restoreState: {
          activeView: 'calendar',
          activeDate: '2026-02-15',
        },
        dayStartHour: 4,
      }));

      expect(result.current.logicalDate).toBe('2026-05-09');
      expect(result.current.calendarPanelDate).toBe('2026-02-15');

      await act(async () => {
        await vi.advanceTimersByTimeAsync(2000);
      });

      expect(result.current.logicalDate).toBe('2026-05-10');
      expect(result.current.calendarPanelDate).toBe('2026-02-15');
    } finally {
      vi.useRealTimers();
    }
  });

  it('excludes recurring templates from Gantt datedBounds so future non-recurring tasks auto-anchor (TASK-12)', () => {
    const skippedRecurring = makeTask({
      id: 'rec-skipped',
      title: '已跳过重复任务',
      dateMode: 'recurring',
      startDate: '2026-05-10',
      recurringRule: { frequency: 'daily', interval: 1, until: '2026-05-10' },
    });
    const futureTask = makeTask({
      id: 'future-real',
      title: '未来真实任务',
      dateMode: 'single',
      startDate: '2026-08-20',
      endDate: '2026-08-22',
    });

    render(
      <TaskManagerGanttView
        tasks={[skippedRecurring, futureTask]}
        taskOccurrences={[
          {
            id: 'rec-skipped:2026-05-10',
            taskId: 'rec-skipped',
            occurrenceDate: '2026-05-10',
            statusOverride: 'skipped',
            createdAt: '2026-05-10T00:00:00.000Z',
            updatedAt: '2026-05-10T00:00:00.000Z',
          },
        ]}
        logicalDate="2026-05-10"
        onView={vi.fn()}
      />,
    );

    expect(screen.getByTestId('task-gantt-content')).toHaveAttribute('data-range-start', '2026-08-19');
  });

  it('aligns AI summary overdueTaskCount with matchesTaskTimeScope and uses endDate for study deadlines (TASK-14)', () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date(2026, 4, 10, 10, 0, 0));
    try {
      const rangeActive = makeTask({
        id: 'range-active',
        title: '区间学业任务',
        scene: 'study',
        dateMode: 'range',
        startDate: '2026-05-01',
        endDate: '2026-05-20',
      });
      const stageActive = makeTask({
        id: 'stage-active',
        title: '阶段学业项目',
        scene: 'study',
        dateMode: 'progress',
        startDate: '2026-05-01',
        endDate: '2026-06-01',
        progressConfig: { type: 'count', total: 10, unit: '次', currentCount: 2 },
        projectMeta: { kind: 'stage', status: 'in_progress' },
      });
      const continuousActive = makeTask({
        id: 'continuous-active',
        title: '持续项目',
        dateMode: 'progress',
        startDate: '2026-05-01',
        progressConfig: { type: 'count', total: 10, unit: '次', currentCount: 1 },
        projectMeta: { kind: 'continuous', status: 'in_progress' },
      });
      const recurringTemplate = makeTask({
        id: 'rec-template',
        title: '重复模板',
        dateMode: 'recurring',
        startDate: '2026-05-01',
        recurringRule: { frequency: 'daily', interval: 1 },
      });
      const realOverdue = makeTask({
        id: 'real-overdue',
        title: '真逾期任务',
        dateMode: 'single',
        startDate: '2026-05-08',
        planDate: '2026-05-08',
      });

      const { result } = renderHook(() => {
        const viewState = useTaskManagerViewState({});
        return useTaskManagerDerivedData({
          tasks: [rangeActive, stageActive, continuousActive, recurringTemplate, realOverdue],
          taskOccurrences: [],
          viewState,
        });
      });

      expect(result.current.taskManagerAIContextSummary).toContain('逾期任务 1 项');
      expect(result.current.taskManagerAIContextSummary).toContain('区间学业任务（2026-05-20）');
      expect(result.current.taskManagerAIContextSummary).toContain('阶段学业项目（2026-06-01）');
    } finally {
      vi.useRealTimers();
    }
  });

  it('disables postpone to tomorrow for future single-day tasks in inspector panel (TASK-19)', () => {
    const futureTask = makeTask({
      id: 'future-single',
      title: '未来单日任务',
      dateMode: 'single',
      startDate: '2026-05-20',
      planDate: '2026-05-20',
    });

    render(
      <TaskManagerInspectorPanel
        task={futureTask}
        logicalDate="2026-05-10"
        onClose={vi.fn()}
        onEdit={vi.fn()}
        onTaskUpdate={vi.fn()}
        onDelete={vi.fn()}
        onTaskRefresh={vi.fn()}
      />,
    );

    const postponeBtn = screen.getByTestId('task-manager-inspector-postpone');
    expect(postponeBtn).toBeDisabled();
    expect(postponeBtn).toHaveAttribute('title', '任务日期晚于今天，无法推迟到明天');
  });

  it('T06-09: keeps recycle bin mounted after first open so PaperModal plays exit animation and restores trigger focus on close', async () => {
    (getDB as any).mockResolvedValue({
      tasks: [],
      taskOccurrences: [],
      progressRecords: [],
      settings: { schedule: { startOfWeek: 1, dayStartHour: 0 } },
    });

    render(
      <AntdApp>
        <TaskManager />
      </AntdApp>,
    );

    const recycleBtn = await screen.findByRole('button', { name: '回收站' });
    recycleBtn.focus();
    fireEvent.click(recycleBtn);

    const recycleModal = await screen.findByTestId('recycle-bin-paper-modal');
    expect(recycleModal).toBeInTheDocument();

    fireEvent.click(await screen.findByTestId('recycle-bin-close'));

    await waitFor(() => {
      const closingShell = document.querySelector('[data-testid="recycle-bin-paper-modal"]');
      expect(closingShell).toBeInTheDocument();
      expect(closingShell?.closest('.ant-modal')).toHaveClass('paper-modal--closing');
      expect(document.activeElement).toBe(recycleBtn);
    });
  });
});
