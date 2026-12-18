import React from 'react';
import '@testing-library/jest-dom';
import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { App as AntdApp, message } from 'antd';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Task } from '../types';
import { getDB } from '../services/db';
import { saveTask, softDeleteTask } from '../commands/tasks';
import { useTaskManagerActions, PROJECT_PROGRESS_FULL_BLOCK_MESSAGE } from './task-manager/hooks/useTaskManagerActions';
import { useTaskManagerDerivedData } from './task-manager/hooks/useTaskManagerDerivedData';
import { useTaskManagerViewState } from './task-manager/hooks/useTaskManagerViewState';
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
  softDeleteTask: vi.fn(async () => ({
    changed: true,
    tasks: [],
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

    expect(saveTask).toHaveBeenCalledWith(expect.objectContaining({
      id: 't-scene',
      status: 'in_review',
      scene: undefined,
    }));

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

    expect(saveTask).toHaveBeenLastCalledWith(expect.objectContaining({
      id: 't-scene',
      status: 'in_review',
      scene: 'life',
    }));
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
});
