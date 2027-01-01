import React from 'react';
import '@testing-library/jest-dom';
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import { message } from 'antd';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Task, TaskOccurrenceRecord } from '../../../types';
import { patchTask, saveTask, updateTaskFields } from '../../../commands/tasks';
import TaskManagerScene from '../TaskManagerScene';
import { useTaskManagerActions, PROJECT_PROGRESS_FULL_BLOCK_MESSAGE } from '../hooks/useTaskManagerActions';
import { useTaskManagerDerivedData } from '../hooks/useTaskManagerDerivedData';
import { useTaskManagerViewState } from '../hooks/useTaskManagerViewState';
import TaskManagerCalendarView from '../components/TaskManagerCalendarView';
import TaskManagerDateTaskPopup from '../components/TaskManagerDateTaskPopup';
import TaskManagerDraggableTaskCard from '../components/TaskManagerDraggableTaskCard';
import TaskManagerInspectorPanel from '../components/TaskManagerInspectorPanel';
import TaskManagerQuadrantView from '../components/TaskManagerQuadrantView';
import TaskManagerTaskTableView from '../components/TaskManagerTaskTableView';
import TaskManagerTodayProgress from '../components/TaskManagerTodayProgress';

vi.mock('../../../commands/tasks', () => ({
  saveTask: vi.fn(async (task: Task) => ({
    task,
    tasks: [task],
    created: false,
  })),
  patchTask: vi.fn(async (taskId: string, updater: (latest: Task) => Task | null) => ({
    changed: true,
    task: updater(buildTask({ id: taskId })) ?? undefined,
    tasks: [],
  })),
  softDeleteTask: vi.fn(async () => ({
    changed: true,
    tasks: [],
  })),
  updateTaskFields: vi.fn(async (taskId: string, patch: Partial<Task>) => ({
    changed: true,
    task: buildTask({ id: taskId, ...patch }),
    tasks: [buildTask({ id: taskId, ...patch })],
  })),
}));

const nodeFs = (
  process as unknown as {
    getBuiltinModule: (moduleName: 'fs') => {
      readFileSync: (path: string, encoding: 'utf8') => string;
    };
  }
).getBuiltinModule('fs');

const sceneCss = nodeFs
  .readFileSync('src/pages/task-manager/TaskManagerScene.css', 'utf8')
  .replace(/\r\n/g, '\n');

if (!(globalThis as any).ResizeObserver) {
  (globalThis as any).ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

function buildTask(overrides: Partial<Task> = {}): Task {
  return {
    id: overrides.id ?? 'task-1',
    title: overrides.title ?? '示例任务',
    status: overrides.status ?? 'todo',
    isDailyPlan: false,
    timeSpent: 0,
    createdAt: '2026-06-01T08:00:00.000Z',
    updatedAt: '2026-06-01T08:00:00.000Z',
    ...overrides,
  };
}

function buildViewState(overrides: Record<string, unknown> = {}) {
  return {
    activeTab: 'table' as const,
    setActiveTab: vi.fn(),
    kanbanGroupBy: 'status' as const,
    setKanbanGroupBy: vi.fn(),
    showCompleted: false,
    setShowCompleted: vi.fn(),
    sceneFilter: null,
    setSceneFilter: vi.fn(),
    quadrantFilter: null,
    setQuadrantFilter: vi.fn(),
    regularStatusFilter: null,
    setRegularStatusFilter: vi.fn(),
    objectTypeFilter: 'all' as const,
    setObjectTypeFilter: vi.fn(),
    projectKindFilter: null,
    setProjectKindFilter: vi.fn(),
    projectStatusFilter: null,
    setProjectStatusFilter: vi.fn(),
    timeScopeFilter: 'all' as const,
    setTimeScopeFilter: vi.fn(),
    leftRailOpen: true,
    setLeftRailOpen: vi.fn(),
    toggleLeftRail: vi.fn(),
    logicalDate: '2026-06-20',
    calendarPanelDate: '2026-06-20',
    setCalendarPanelDate: vi.fn(),
    calendarPanelMode: 'month' as const,
    setCalendarPanelMode: vi.fn(),
    enabledFilterCount: 0,
    ...overrides,
  };
}

describe('TaskManager Wave 1 regressions (TM-1..TM-19)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('TM-1: applies occurrence-level filters (status, timeScope, scene/quadrant overrides, objectType) in Calendar derived data', () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date(2026, 5, 20, 10, 0, 0));
    try {
      const recurringTask = buildTask({
        id: 'rec-1',
        title: '每日练习',
        dateMode: 'recurring',
        startDate: '2026-06-18',
        scene: 'life',
        quadrant: 'q2',
        recurringRule: { frequency: 'daily', interval: 1 },
      });
      const occurrences: TaskOccurrenceRecord[] = [
        {
          id: 'rec-1:2026-06-20',
          taskId: 'rec-1',
          occurrenceDate: '2026-06-20',
          statusOverride: 'completed',
          sceneOverride: 'study',
          quadrantOverride: 'q1',
          createdAt: '2026-06-20T08:00:00.000Z',
          updatedAt: '2026-06-20T08:00:00.000Z',
        },
        {
          id: 'rec-1:2026-06-21',
          taskId: 'rec-1',
          occurrenceDate: '2026-06-21',
          statusOverride: 'blocked',
          createdAt: '2026-06-20T08:00:00.000Z',
          updatedAt: '2026-06-20T08:00:00.000Z',
        },
      ];

      const { result } = renderHook(() => {
        const viewState = useTaskManagerViewState({
          restoreState: { activeView: 'calendar', activeDate: '2026-06-20' },
        });
        const derived = useTaskManagerDerivedData({
          tasks: [recurringTask],
          taskOccurrences: occurrences,
          viewState,
        });
        return { viewState, derived };
      });

      // 1. regularStatusFilter = 'completed' surfaces completed occurrence
      act(() => {
        result.current.viewState.setRegularStatusFilter('completed');
      });
      expect(result.current.derived.calendarViewTasks.map((t) => t.id)).toEqual(['rec-1:2026-06-20']);

      // 2. regularStatusFilter = 'todo' excludes completed & blocked occurrences
      act(() => {
        result.current.viewState.setRegularStatusFilter('todo');
      });
      expect(result.current.derived.calendarViewTasks.map((t) => t.id)).not.toContain('rec-1:2026-06-20');
      expect(result.current.derived.calendarViewTasks.map((t) => t.id)).not.toContain('rec-1:2026-06-21');

      // 3. timeScopeFilter = 'today' scopes Calendar to only today's occurrence
      act(() => {
        result.current.viewState.setRegularStatusFilter(null);
        result.current.viewState.setTimeScopeFilter('today');
      });
      expect(result.current.derived.calendarViewTasks.map((t) => t.id)).toEqual(['rec-1:2026-06-20']);

      // 4. sceneFilter / quadrantFilter match occurrence overrides (study / q1)
      act(() => {
        result.current.viewState.setTimeScopeFilter('all');
        result.current.viewState.setSceneFilter('study');
        result.current.viewState.setQuadrantFilter('q1');
      });
      expect(result.current.derived.calendarViewTasks.map((t) => t.id)).toEqual(['rec-1:2026-06-20']);

      // 5. objectTypeFilter = 'project' excludes recurring occurrences
      act(() => {
        result.current.viewState.setSceneFilter(null);
        result.current.viewState.setQuadrantFilter(null);
        result.current.viewState.setObjectTypeFilter('project');
      });
      expect(result.current.derived.calendarViewTasks).toHaveLength(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('TM-1: applies showCompleted, regularStatusFilter, timeScopeFilter, and sceneOverride to Gantt recurring occurrences', () => {
    const recurringTask = buildTask({
      id: 'rec-gantt',
      title: '甘特每日任务',
      dateMode: 'recurring',
      startDate: '2026-06-19',
      scene: 'life',
      recurringRule: { frequency: 'daily', interval: 1, until: '2026-06-22' },
    });
    const occurrences: TaskOccurrenceRecord[] = [
      {
        id: 'rec-gantt:2026-06-20',
        taskId: 'rec-gantt',
        occurrenceDate: '2026-06-20',
        statusOverride: 'completed',
        sceneOverride: 'study',
        createdAt: '2026-06-20T08:00:00.000Z',
        updatedAt: '2026-06-20T08:00:00.000Z',
      },
      {
        id: 'rec-gantt:2026-06-21',
        taskId: 'rec-gantt',
        occurrenceDate: '2026-06-21',
        statusOverride: 'blocked',
        createdAt: '2026-06-20T08:00:00.000Z',
        updatedAt: '2026-06-20T08:00:00.000Z',
      },
    ];

    const renderGantt = (viewOverrides: Record<string, unknown>, filteredTasks = [recurringTask]) =>
      render(
        <TaskManagerScene
          loading={false}
          loadError={false}
          viewState={buildViewState({ activeTab: 'gantt', ...viewOverrides }) as any}
          filteredTasks={filteredTasks}
          activeTasks={[recurringTask]}
          calendarViewTasks={[]}
          taskOccurrences={occurrences}
          progressRecords={[]}
          settings={null}
          hasProjectTasks={false}
          aiContextSummary="甘特"
          onAddTask={vi.fn()}
          onEditTask={vi.fn()}
          onViewTask={vi.fn()}
          onTaskUpdate={vi.fn()}
          onDeleteTask={vi.fn()}
          onKanbanDragEnd={vi.fn()}
          onQuadrantDragEnd={vi.fn()}
          onOpenRecycleBin={vi.fn()}
          onTaskRefresh={vi.fn()}
        />,
      );

    // 1. showCompleted=false hides completed 2026-06-20 occurrence (3 remaining: 19, 21, 22)
    renderGantt({ showCompleted: false });
    expect(screen.getAllByTestId('task-gantt-segment-rec-gantt')).toHaveLength(3);
    cleanup();

    // 2. showCompleted=true + regularStatusFilter='completed' shows only 2026-06-20 even if template was filtered out of filteredTasks
    renderGantt({ showCompleted: true, regularStatusFilter: 'completed' }, []);
    expect(screen.getAllByTestId('task-gantt-segment-rec-gantt')).toHaveLength(1);
    cleanup();

    // 3. timeScopeFilter='today' + showCompleted=true shows only 2026-06-20
    renderGantt({ showCompleted: true, timeScopeFilter: 'today' });
    expect(screen.getAllByTestId('task-gantt-segment-rec-gantt')).toHaveLength(1);
    cleanup();

    // 4. sceneFilter='study' matches occurrence sceneOverride even though template is 'life'
    renderGantt({ showCompleted: true, sceneFilter: 'study' }, []);
    expect(screen.getAllByTestId('task-gantt-segment-rec-gantt')).toHaveLength(1);
  });

  it('TM-2: does not silently write estimatedTime=60 on unestimated tasks until user edits the input', () => {
    const unestimated = buildTask({
      id: 'task-no-est',
      title: '无预估任务',
      estimatedTime: undefined,
      planDate: '2026-06-20',
      startDate: '2026-06-20',
    });
    const onTaskUpdate = vi.fn();

    render(
      <TaskManagerInspectorPanel
        task={unestimated}
        logicalDate="2026-06-20"
        onClose={vi.fn()}
        onEdit={vi.fn()}
        onTaskUpdate={onTaskUpdate}
        onDelete={vi.fn()}
        onTaskRefresh={vi.fn()}
      />,
    );

    // Focus and blur estimated time input without changing -> no write
    const estInput = screen.getByLabelText('预估时长（分钟）');
    fireEvent.focus(estInput);
    fireEvent.blur(estInput);
    expect(onTaskUpdate).not.toHaveBeenCalled();

    // Toggle completion -> estimatedTime remains undefined
    fireEvent.click(screen.getByTestId('task-manager-inspector-check'));
    expect(onTaskUpdate).toHaveBeenCalledTimes(1);
    expect(onTaskUpdate.mock.calls[0][0].estimatedTime).toBeUndefined();

    // Explicit edit -> writes estimatedTime: 45
    fireEvent.change(estInput, { target: { value: '45' } });
    fireEvent.blur(estInput);
    expect(onTaskUpdate).toHaveBeenCalledTimes(2);
    expect(onTaskUpdate.mock.calls[1][0].estimatedTime).toBe(45);
  });

  it('TM-3: clicking a month cell in Calendar Year mode switches to that month', () => {
    const onPanelChange = vi.fn();
    const { container } = render(
      <TaskManagerCalendarView
        tasks={[]}
        logicalDate="2026-06-20"
        panelDate="2026-06-20"
        panelMode="year"
        onPanelChange={onPanelChange}
        onView={vi.fn()}
      />,
    );

    const marchCell = container.querySelector('td[title="2026-03"]') as HTMLElement;
    expect(marchCell).toBeInTheDocument();
    fireEvent.click(marchCell);

    expect(onPanelChange).toHaveBeenCalledWith(expect.stringMatching(/^2026-03-/), 'month');
  });

  it('TM-4: ignores same-column kanban/quadrant drops and blocks dragging projects into in_review', async () => {
    const completedProject = buildTask({
      id: 'proj-done',
      title: '自动完成项目',
      status: 'completed',
      dateMode: 'progress',
      startDate: '2026-06-01',
      progressConfig: { type: 'count', total: 5, unit: '次', currentCount: 5 },
      projectMeta: {
        kind: 'continuous',
        status: 'completed',
        manualStatus: null,
        completedAt: '2026-06-10',
        completionSource: 'auto',
      },
    });
    const pausedProject = buildTask({
      id: 'proj-paused',
      title: '搁置中项目',
      status: 'todo',
      dateMode: 'progress',
      startDate: '2026-06-01',
      progressConfig: { type: 'count', total: 5, unit: '次', currentCount: 1 },
      projectMeta: { kind: 'continuous', status: 'paused', manualStatus: 'paused' },
    });
    const onWarning = vi.fn();

    const { result } = renderHook(() =>
      useTaskManagerActions({
        tasks: [completedProject, pausedProject],
        setTasks: vi.fn(),
        kanbanGroupBy: 'status',
        logicalDate: '2026-06-20',
        onWarning,
      }),
    );

    // Same-column drag (index 0 -> index 1) is a no-op
    await act(async () => {
      await result.current.onDragEnd({
        draggableId: 'proj-done',
        type: 'DEFAULT',
        source: { droppableId: 'completed', index: 0 },
        destination: { droppableId: 'completed', index: 1 },
        reason: 'DROP',
        mode: 'FLUID',
        combine: null,
      });
    });
    expect(patchTask).not.toHaveBeenCalled();
    expect(updateTaskFields).not.toHaveBeenCalled();

    // Same-quadrant drag (index 0 -> index 1) is also a no-op
    await act(async () => {
      await result.current.onQuadrantDragEnd({
        draggableId: 'proj-done',
        type: 'DEFAULT',
        source: { droppableId: 'q1', index: 0 },
        destination: { droppableId: 'q1', index: 1 },
        reason: 'DROP',
        mode: 'FLUID',
        combine: null,
      });
    });
    expect(patchTask).not.toHaveBeenCalled();
    expect(updateTaskFields).not.toHaveBeenCalled();

    // Dropping a paused project into in_review warns and aborts
    await act(async () => {
      await result.current.onDragEnd({
        draggableId: 'proj-paused',
        type: 'DEFAULT',
        source: { droppableId: 'blocked', index: 0 },
        destination: { droppableId: 'in_review', index: 0 },
        reason: 'DROP',
        mode: 'FLUID',
        combine: null,
      });
    });
    expect(onWarning).toHaveBeenCalledWith('项目任务不支持移入待审核/复习');
    expect(patchTask).not.toHaveBeenCalled();
  });

  it('TM-5: syncs future-start project back to not_started on reopen and guards 100%-reached project even with status drift', async () => {
    const futureCompletedProject = buildTask({
      id: 'proj-future',
      title: '未来阶段项目',
      status: 'completed',
      dateMode: 'progress',
      startDate: '2026-07-01',
      endDate: '2026-07-10',
      progressConfig: { type: 'count', total: 5, unit: '次', currentCount: 0 },
      projectMeta: {
        kind: 'stage',
        status: 'completed',
        manualStatus: null,
        completedAt: '2026-06-20',
        completionSource: 'manual',
        completedProgressSnapshot: { currentBase: 0, totalBase: 5 },
      },
    });
    const driftedFullProject = buildTask({
      id: 'proj-drifted-full',
      title: '状态漂移已满项目',
      status: 'todo',
      dateMode: 'progress',
      startDate: '2026-06-01',
      progressConfig: { type: 'count', total: 3, unit: '次', currentCount: 3 },
      projectMeta: { kind: 'continuous', status: 'in_progress', manualStatus: null },
    });
    const onWarning = vi.fn();

    const { result } = renderHook(() =>
      useTaskManagerActions({
        tasks: [futureCompletedProject, driftedFullProject],
        setTasks: vi.fn(),
        logicalDate: '2026-06-20',
        dayStartHour: 4,
        onWarning,
      }),
    );

    // 1. Reopening future-start project persists not_started & clears completionSource via patchTask (LM-008)
    vi.mocked(patchTask).mockClear();
    vi.mocked(patchTask).mockImplementationOnce(async (taskId, updater) => {
      const latest = { ...futureCompletedProject, id: taskId, timeSpent: 99 };
      const next = updater(latest);
      return { changed: Boolean(next), task: next ?? latest, tasks: [next ?? latest, driftedFullProject] };
    });
    await act(async () => {
      const ok = await result.current.handleTaskUpdate({ ...futureCompletedProject, status: 'todo' });
      expect(ok).toBe(true);
    });
    expect(patchTask).toHaveBeenCalledWith('proj-future', expect.any(Function));
    const reopenUpdater = vi.mocked(patchTask).mock.calls[0]?.[1];
    expect(reopenUpdater?.({ ...futureCompletedProject, timeSpent: 99 })).toEqual(
      expect.objectContaining({
        id: 'proj-future',
        status: 'todo',
        timeSpent: 99,
        projectMeta: expect.objectContaining({
          status: 'not_started',
          completionSource: undefined,
        }),
      }),
    );

    // 2. Uncompleting 100%-reached project whose raw status drifted to 'todo' still warns & blocks
    vi.mocked(patchTask).mockClear();
    vi.mocked(patchTask).mockImplementationOnce(async (taskId, updater) => {
      const latest = { ...driftedFullProject, id: taskId };
      const next = updater(latest);
      return { changed: Boolean(next), task: next ?? latest, tasks: [next ?? latest] };
    });
    await act(async () => {
      const ok = await result.current.handleTaskUpdate({ ...driftedFullProject, status: 'todo' });
      expect(ok).toBe(false);
    });
    expect(onWarning).toHaveBeenCalledWith(PROJECT_PROGRESS_FULL_BLOCK_MESSAGE);
    expect(saveTask).not.toHaveBeenCalled();
  });

  it('TM-6: Calendar cells and DatePopup evaluate project status against logicalDate instead of cell date', () => {
    const completedDayProject = buildTask({
      id: 'proj-10d',
      title: '10天打卡项目',
      status: 'completed',
      dateMode: 'progress',
      startDate: '2026-06-10',
      endDate: '2026-06-19',
      progressConfig: { type: 'count', total: 10, unit: '天', currentCount: 10 },
      projectMeta: {
        kind: 'stage',
        status: 'completed',
        manualStatus: null,
        completedAt: '2026-06-19',
        completionSource: 'auto',
      },
    });
    const futureProject = buildTask({
      id: 'proj-fut',
      title: '未来阶段计划',
      status: 'todo',
      dateMode: 'progress',
      startDate: '2026-06-25',
      endDate: '2026-06-28',
      progressConfig: { type: 'count', total: 4, unit: '天', currentCount: 0 },
      projectMeta: { kind: 'stage', status: 'not_started', manualStatus: null },
    });

    const { container } = render(
      <TaskManagerCalendarView
        tasks={[completedDayProject, futureProject]}
        logicalDate="2026-06-20"
        panelDate="2026-06-20"
        panelMode="month"
        onView={vi.fn()}
      />,
    );

    const day1Cell = container.querySelector('[title="2026-06-10"]') as HTMLElement;
    expect(within(day1Cell).getByText('完成')).toBeInTheDocument();

    const futureCell = container.querySelector('[title="2026-06-25"]') as HTMLElement;
    expect(within(futureCell).getByText('未开始')).toBeInTheDocument();

    cleanup();

    render(
      <TaskManagerDateTaskPopup
        dateLabel="6月10日"
        dateKey="2026-06-10"
        logicalDate="2026-06-20"
        tasks={[completedDayProject]}
        onTaskClick={vi.fn()}
      />,
    );
    expect(screen.getByText('完成')).toBeInTheDocument();
  });

  it('TM-7: preserves unsaved Inspector drafts when background refreshes update task props on the same ID', async () => {
    const initialTask = buildTask({
      id: 'task-draft',
      title: '原标题',
      description: '原说明',
      estimatedTime: 30,
    });

    const { rerender } = render(
      <TaskManagerInspectorPanel
        task={initialTask}
        logicalDate="2026-06-20"
        onClose={vi.fn()}
        onEdit={vi.fn()}
        onTaskUpdate={vi.fn()}
        onDelete={vi.fn()}
        onTaskRefresh={vi.fn()}
      />,
    );

    const titleInput = screen.getByLabelText('任务标题');
    const descWrap = screen.getByLabelText('任务说明');
    const descEditable = await waitFor(() => {
      const el = descWrap.querySelector('.block-content-editable') as HTMLElement | null;
      expect(el).toBeInTheDocument();
      return el!;
    });
    const estInput = screen.getByLabelText('预估时长（分钟）');

    fireEvent.change(titleInput, { target: { value: '未保存的新标题' } });
    descEditable.textContent = '正在输入的详细复盘';
    fireEvent.input(descEditable);
    fireEvent.change(estInput, { target: { value: '90' } });

    // Background refresh delivers a new object reference for the same task ID
    rerender(
      <TaskManagerInspectorPanel
        task={{ ...initialTask, timeSpent: 15, updatedAt: '2026-06-20T12:00:00.000Z' }}
        logicalDate="2026-06-20"
        onClose={vi.fn()}
        onEdit={vi.fn()}
        onTaskUpdate={vi.fn()}
        onDelete={vi.fn()}
        onTaskRefresh={vi.fn()}
      />,
    );

    expect(titleInput).toHaveValue('未保存的新标题');
    expect(descWrap.querySelector('.block-content-editable')?.textContent).toBe('正在输入的详细复盘');
    expect(estInput).toHaveValue(90);
  });

  it('TM-8: does not show false success toast on postpone failure, but shows success when update returns undefined', async () => {
    const successSpy = vi.spyOn(message, 'success').mockImplementation(() => (() => {}) as never);
    const errorSpy = vi.spyOn(message, 'error').mockImplementation(() => (() => {}) as never);
    const task = buildTask({
      id: 'task-postpone',
      title: '待推迟任务',
      dateMode: 'single',
      startDate: '2026-06-20',
      planDate: '2026-06-20',
    });

    const { rerender } = render(
      <TaskManagerInspectorPanel
        task={task}
        logicalDate="2026-06-20"
        onClose={vi.fn()}
        onEdit={vi.fn()}
        onTaskUpdate={vi.fn(async () => false)}
        onDelete={vi.fn()}
        onTaskRefresh={vi.fn()}
      />,
    );

    await act(async () => {
      fireEvent.click(screen.getByTestId('task-manager-inspector-postpone'));
    });
    expect(successSpy).not.toHaveBeenCalledWith('已推迟到明天');

    // Rejected promise also suppresses false success toast
    rerender(
      <TaskManagerInspectorPanel
        task={task}
        logicalDate="2026-06-20"
        onClose={vi.fn()}
        onEdit={vi.fn()}
        onTaskUpdate={vi.fn(async () => {
          throw new Error('IPC error');
        })}
        onDelete={vi.fn()}
        onTaskRefresh={vi.fn()}
      />,
    );
    await act(async () => {
      fireEvent.click(screen.getByTestId('task-manager-inspector-postpone'));
    });
    expect(successSpy).not.toHaveBeenCalledWith('已推迟到明天');
    expect(errorSpy).toHaveBeenCalled();

    // Returning undefined (sync vi.fn()) counts as success
    rerender(
      <TaskManagerInspectorPanel
        task={task}
        logicalDate="2026-06-20"
        onClose={vi.fn()}
        onEdit={vi.fn()}
        onTaskUpdate={vi.fn()}
        onDelete={vi.fn()}
        onTaskRefresh={vi.fn()}
      />,
    );
    await act(async () => {
      fireEvent.click(screen.getByTestId('task-manager-inspector-postpone'));
    });
    expect(successSpy).toHaveBeenCalledWith('已推迟到明天');
  });

  it('TM-14: safely renders DraggableTaskCard and QuadrantView when tasks contain unknown/legacy enum values', () => {
    const legacyTask = buildTask({
      id: 'legacy-enum',
      title: '旧枚举任务',
      status: 'unknown_status' as any,
      scene: 'habit' as any,
      quadrant: 'unknown_quadrant' as any,
    });

    render(
      <TaskManagerDraggableTaskCard
        task={legacyTask}
        variant="kanban"
        logicalDate="2026-06-20"
        onEdit={vi.fn()}
        onView={vi.fn()}
      />,
    );
    expect(screen.getByText('旧枚举任务')).toBeInTheDocument();
    expect(screen.getByText('待办')).toBeInTheDocument();

    cleanup();

    render(
      <TaskManagerQuadrantView
        tasks={[legacyTask]}
        logicalDate="2026-06-20"
        onEdit={vi.fn()}
        onView={vi.fn()}
        onDragEnd={vi.fn()}
        onAddTask={vi.fn()}
      />,
    );
    expect(within(screen.getByTestId('task-manager-quadrant-q2')).getByText('旧枚举任务')).toBeInTheDocument();
  });

  it('TM-15: Calendar today CSS highlight targets logical .ant-picker-calendar-date-today instead of wall-clock .ant-picker-cell-today', () => {
    expect(sceneCss).toContain('.task-manager-calendar .ant-picker-calendar-date-today');
    expect(sceneCss).not.toContain('.task-manager-calendar .ant-picker-cell-today .ant-picker-cell-inner');
  });

  it('TM-16: Table column resize under narrow viewport expands 1:1 without shrinking siblings and cleans up on pointercancel', () => {
    const originalClientWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth');
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
      configurable: true,
      get() {
        return this.getAttribute?.('data-testid') === 'task-manager-list-card' ? 760 : 0;
      },
    });

    try {
      render(
        <TaskManagerTaskTableView
          tasks={[buildTask({ id: 'narrow-1', title: '窄屏表格任务', planDate: '2026-06-20' })]}
          logicalDate="2026-06-20"
          onEdit={vi.fn()}
          onView={vi.fn()}
          onTaskUpdate={vi.fn()}
          onDelete={vi.fn()}
          onAddTask={vi.fn()}
        />,
      );

      const header = screen.getByTestId('task-manager-table-header');
      const beforeCols = (header.getAttribute('data-column-template') ?? '')
        .split(' ')
        .map((v) => parseInt(v, 10));
      expect(beforeCols).toHaveLength(7);
      // Initial auto-fit shrunk natural width (308 -> <308) to fit 760px
      expect(beforeCols[0]).toBeLessThan(308);

      const handle = screen.getByRole('separator', { name: '调整任务列宽' });
      const releaseSpy = vi.fn();
      handle.setPointerCapture = vi.fn();
      handle.hasPointerCapture = vi.fn(() => true);
      handle.releasePointerCapture = releaseSpy;

      act(() => {
        fireEvent.pointerDown(handle, { clientX: 100, pointerId: 7 });
        fireEvent.pointerMove(window, { clientX: 200, pointerId: 7 });
      });

      const afterCols = (header.getAttribute('data-column-template') ?? '')
        .split(' ')
        .map((v) => parseInt(v, 10));
      // Dragged column moved 1:1 (+100px) and sibling columns did NOT shrink
      expect(afterCols[0]).toBe(beforeCols[0] + 100);
      expect(afterCols.slice(1)).toEqual(beforeCols.slice(1));

      // pointercancel ends resize and releases pointer capture
      act(() => {
        fireEvent.pointerCancel(window, { pointerId: 7 });
      });
      expect(releaseSpy).toHaveBeenCalledWith(7);
      expect(handle.closest('.task-manager-table-header__cell')).not.toHaveClass(
        'task-manager-table-header__cell--resizing',
      );
    } finally {
      if (originalClientWidth) {
        Object.defineProperty(HTMLElement.prototype, 'clientWidth', originalClientWidth);
      } else {
        delete (HTMLElement.prototype as any).clientWidth;
      }
    }
  });

  it('TM-18 & TM-19: Inspector formats byDay=7 as Sunday and disables start-focus for recurring templates only', () => {
    const focusHandler = vi.fn();
    window.addEventListener('start-focus-task', focusHandler);

    const recurringTemplate = buildTask({
      id: 'rec-tpl-focus',
      title: '每周日复盘规则',
      dateMode: 'recurring',
      startDate: '2026-06-01',
      recurringRule: { frequency: 'weekly', interval: 1, byDay: [1, 7] },
    });

    const { rerender } = render(
      <TaskManagerInspectorPanel
        task={recurringTemplate}
        logicalDate="2026-06-20"
        onClose={vi.fn()}
        onEdit={vi.fn()}
        onTaskUpdate={vi.fn()}
        onDelete={vi.fn()}
        onTaskRefresh={vi.fn()}
      />,
    );

    expect(screen.getByText('每周（周一、周日）')).toBeInTheDocument();
    const startFocusBtn = screen.getByTestId('task-manager-inspector-start-focus');
    expect(startFocusBtn).toBeDisabled();
    expect(startFocusBtn).toHaveAttribute('title', '请从今日或日历中的具体重复日程发起专注');
    fireEvent.click(startFocusBtn);
    expect(focusHandler).not.toHaveBeenCalled();

    // Resolved recurring occurrence keeps start-focus enabled
    const occurrenceTask = buildTask({
      id: 'rec-tpl-focus:2026-06-21',
      title: '每周日复盘规则',
      dateMode: 'single',
      startDate: '2026-06-21',
      planDate: '2026-06-21',
      occurrenceMeta: {
        taskId: 'rec-tpl-focus',
        occurrenceDate: '2026-06-21',
        effectiveDate: '2026-06-21',
        source: 'resolved-recurring-occurrence',
      },
    });
    rerender(
      <TaskManagerInspectorPanel
        task={occurrenceTask}
        logicalDate="2026-06-20"
        onClose={vi.fn()}
        onEdit={vi.fn()}
        onTaskUpdate={vi.fn()}
        onDelete={vi.fn()}
        onTaskRefresh={vi.fn()}
      />,
    );

    const enabledBtn = screen.getByTestId('task-manager-inspector-start-focus');
    expect(enabledBtn).not.toBeDisabled();
    fireEvent.click(enabledBtn);
    expect(focusHandler).toHaveBeenCalledTimes(1);

    window.removeEventListener('start-focus-task', focusHandler);
  });

  it('T06-07: prevents progress/task overflow, expands columns cleanly when widening after narrow drag, resets on double-click, and syncs reverse header scroll', () => {
    let mockFrameWidth = 760;
    const resizeCallbacks: Array<() => void> = [];
    const originalResizeObserver = (globalThis as any).ResizeObserver;
    const originalClientWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth');

    (globalThis as any).ResizeObserver = class {
      constructor(cb: () => void) {
        resizeCallbacks.push(cb);
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    };
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
      configurable: true,
      get() {
        return this.getAttribute?.('data-testid') === 'task-manager-list-card' ? mockFrameWidth : 0;
      },
    });

    try {
      const projectTask = buildTask({
        id: 'proj-overflow',
        title: '超长项目标题用于测试列宽裁剪',
        description: 'https://example.com/very-long-unbroken-segment-without-spaces-for-wrap-check',
        dateMode: 'progress',
        startDate: '2026-06-01',
        progressConfig: { type: 'time', total: 300, unit: '分钟', currentCount: 120 },
        timeSpent: 120,
        projectMeta: { kind: 'continuous', status: 'in_progress' },
      });

      render(
        <TaskManagerTaskTableView
          tasks={[projectTask]}
          logicalDate="2026-06-20"
          onEdit={vi.fn()}
          onView={vi.fn()}
          onTaskUpdate={vi.fn()}
          onDelete={vi.fn()}
          onAddTask={vi.fn()}
        />,
      );

      const row = screen.getByTestId('task-manager-table-row');
      expect(row.querySelector('[data-column-key="task"]')).toHaveClass('task-manager-table-row__cell');
      expect(row.querySelector('[data-column-key="progress"]')).toHaveClass('task-manager-table-row__cell');
      expect(row.querySelector('.task-manager-table-row__progress-text')).toHaveTextContent('120 / 300 分钟');
      expect(sceneCss).toContain('overflow-wrap: anywhere;');

      const header = screen.getByTestId('task-manager-table-header');
      const narrowCols = (header.getAttribute('data-column-template') ?? '')
        .split(' ')
        .map((v) => parseInt(v, 10));

      const taskHandle = screen.getByRole('separator', { name: '调整任务列宽' });
      act(() => {
        fireEvent.pointerDown(taskHandle, { clientX: 100, pointerId: 2 });
        fireEvent.pointerMove(window, { clientX: 140, pointerId: 2 });
        fireEvent.pointerUp(window, { pointerId: 2 });
      });

      const draggedCols = (header.getAttribute('data-column-template') ?? '')
        .split(' ')
        .map((v) => parseInt(v, 10));
      expect(draggedCols[0]).toBe(narrowCols[0] + 40);

      // Widen viewport to 1400 -> surplus distributes proportionally across content columns and dragged task column keeps +40
      mockFrameWidth = 1400;
      act(() => {
        resizeCallbacks.forEach((cb) => cb());
      });

      const widenedCols = (header.getAttribute('data-column-template') ?? '')
        .split(' ')
        .map((v) => parseInt(v, 10));
      expect(widenedCols.slice(1)).toEqual([182, 150, 133, 141, 155, 162]);
      expect(widenedCols[0]).toBe(469);

      // Double-click divider resets column back to auto-fitted width for the 1400px viewport
      act(() => {
        fireEvent.doubleClick(taskHandle);
      });
      expect(header).toHaveAttribute('data-column-template', '429px 182px 150px 133px 141px 155px 162px');

      // Reverse header scroll syncs body scrollLeft
      const headerViewport = screen.getByTestId('task-manager-table-header-viewport');
      const bodyScroll = screen.getByTestId('task-manager-table-scroll');
      headerViewport.scrollLeft = 84;
      fireEvent.scroll(headerViewport);
      expect(bodyScroll.scrollLeft).toBe(84);
    } finally {
      (globalThis as any).ResizeObserver = originalResizeObserver;
      if (originalClientWidth) {
        Object.defineProperty(HTMLElement.prototype, 'clientWidth', originalClientWidth);
      } else {
        delete (HTMLElement.prototype as any).clientWidth;
      }
    }
  });

  it('T06-11: resolves recurring occurrences for today filter, clarifies today progress vs template count, checks active-month calendar empty overlay, supports inspector backdrop click, and chunks >200 table rows', () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date(2026, 5, 20, 10, 0, 0));
    try {
      const recurringTask = buildTask({
        id: 'rec-today',
        title: '每日阅读',
        dateMode: 'recurring',
        startDate: '2026-06-01',
        recurringRule: { frequency: 'daily', interval: 1 },
      });
      const occurrences: TaskOccurrenceRecord[] = [
        {
          id: 'rec-today:2026-06-20',
          taskId: 'rec-today',
          occurrenceDate: '2026-06-20',
          statusOverride: 'todo',
          createdAt: '2026-06-20T08:00:00.000Z',
          updatedAt: '2026-06-20T08:00:00.000Z',
        },
      ];

      const { result } = renderHook(() => {
        const viewState = useTaskManagerViewState({
          restoreState: { activeView: 'table', activeDate: '2026-06-20' },
        });
        const derived = useTaskManagerDerivedData({
          tasks: [recurringTask],
          taskOccurrences: occurrences,
          viewState,
        });
        return { viewState, derived };
      });

      act(() => {
        result.current.viewState.setTimeScopeFilter('today');
      });

      expect(result.current.derived.filteredTasks).toHaveLength(1);
      expect(result.current.derived.filteredTasks[0].id).toBe('rec-today:2026-06-20');
      expect(result.current.derived.filteredTasks[0].occurrenceMeta?.source).toBe('resolved-recurring-occurrence');
      expect(result.current.derived.scopeCounts.timeScopes.today).toBe(1);

      render(
        <TaskManagerTodayProgress
          tasks={[recurringTask]}
          logicalDate="2026-06-20"
          taskOccurrences={occurrences}
        />,
      );
      expect(screen.getByTestId('task-manager-today-progress')).toHaveAttribute(
        'title',
        expect.stringContaining('1 条今日重复日程'),
      );
      cleanup();

      // Calendar empty overlay depends on active month tasks, not global tasks.length
      const janTask = buildTask({ id: 'jan-1', title: '一月任务', planDate: '2026-01-05', startDate: '2026-01-05' });
      const { rerender } = render(
        <TaskManagerCalendarView
          tasks={[janTask]}
          logicalDate="2026-06-20"
          panelDate="2026-06-20"
          panelMode="month"
          onView={vi.fn()}
          onAddTask={vi.fn()}
        />,
      );
      expect(screen.getByTestId('task-manager-empty-state-calendar')).toBeInTheDocument();

      rerender(
        <TaskManagerCalendarView
          tasks={[janTask]}
          logicalDate="2026-06-20"
          panelDate="2026-01-10"
          panelMode="month"
          onView={vi.fn()}
          onAddTask={vi.fn()}
        />,
      );
      expect(screen.queryByTestId('task-manager-empty-state-calendar')).not.toBeInTheDocument();
      cleanup();

      // Floating inspector backdrop click closes inspector
      const onCloseInspector = vi.fn();
      render(
        <TaskManagerScene
          loading={false}
          loadError={false}
          viewState={buildViewState() as any}
          filteredTasks={[janTask]}
          activeTasks={[janTask]}
          calendarViewTasks={[janTask]}
          taskOccurrences={[]}
          progressRecords={[]}
          settings={null}
          hasProjectTasks={false}
          aiContextSummary="列表"
          selectedTask={janTask}
          onCloseInspector={onCloseInspector}
          onAddTask={vi.fn()}
          onEditTask={vi.fn()}
          onViewTask={vi.fn()}
          onTaskUpdate={vi.fn()}
          onDeleteTask={vi.fn()}
          onKanbanDragEnd={vi.fn()}
          onQuadrantDragEnd={vi.fn()}
          onOpenRecycleBin={vi.fn()}
          onTaskRefresh={vi.fn()}
        />,
      );
      fireEvent.click(screen.getByTestId('task-manager-inspector-backdrop'));
      expect(onCloseInspector).toHaveBeenCalledTimes(1);
      cleanup();

      // Large list (>200 rows) chunks rendering while preserving row selectors
      const manyTasks = Array.from({ length: 240 }, (_, index) => buildTask({
        id: `bulk-${index}`,
        title: `批量任务-${index}`,
        planDate: '2026-06-20',
      }));
      render(
        <TaskManagerTaskTableView
          tasks={manyTasks}
          logicalDate="2026-06-20"
          onEdit={vi.fn()}
          onView={vi.fn()}
          onTaskUpdate={vi.fn()}
          onDelete={vi.fn()}
          onAddTask={vi.fn()}
        />,
      );
      expect(screen.getAllByTestId('task-manager-table-row')).toHaveLength(60);
      fireEvent.click(screen.getByRole('button', { name: /加载更多/ }));
      expect(screen.getAllByTestId('task-manager-table-row')).toHaveLength(120);
    } finally {
      vi.useRealTimers();
    }
  });

  it('flushes pending debounced title edits before closing or opening full edit in TaskManagerInspectorPanel and preserves X->Y->X diffs in useTaskManagerActions', async () => {
    const baseTask = buildTask({ id: 'insp-flush', title: '原始标题', planDate: '2026-06-20', startDate: '2026-06-20' });
    const onTaskUpdate = vi.fn(() => true);
    const onClose = vi.fn();
    const onEdit = vi.fn();

    render(
      <TaskManagerInspectorPanel
        task={baseTask}
        logicalDate="2026-06-20"
        onClose={onClose}
        onEdit={onEdit}
        onTaskUpdate={onTaskUpdate}
        onDelete={vi.fn()}
        onTaskRefresh={vi.fn()}
      />,
    );

    const titleInput = screen.getByRole('textbox', { name: '任务标题' });
    fireEvent.change(titleInput, { target: { value: '草稿新标题' } });
    // Immediately click full edit before 450ms debounce fires -> must flush draft & pass updated task
    fireEvent.click(screen.getByTestId('task-manager-inspector-full-edit'));
    expect(onTaskUpdate).toHaveBeenCalledWith(expect.objectContaining({ id: 'insp-flush', title: '草稿新标题' }));
    expect(onEdit).toHaveBeenCalledWith(expect.objectContaining({ id: 'insp-flush', title: '草稿新标题' }));
    cleanup();

    // Sequential X -> Y -> X updates before React re-render must not drop the second write
    let currentTasks = [buildTask({ id: 'seq-1', title: 'X' })];
    const setTasks = vi.fn((next: Task[]) => {
      currentTasks = next;
    });
    vi.mocked(patchTask).mockReset();
    vi.mocked(patchTask).mockImplementation(async (taskId, updater) => {
      const latest = currentTasks.find((t) => t.id === taskId)!;
      const updated = updater(latest)!;
      const next = currentTasks.map((t) => (t.id === taskId ? updated : t));
      return { changed: true, task: updated, tasks: next };
    });

    const { result } = renderHook(() =>
      useTaskManagerActions({
        tasks: currentTasks,
        setTasks,
        logicalDate: '2026-06-20',
      }),
    );

    const ok1 = await result.current.handleTaskUpdate(buildTask({ id: 'seq-1', title: 'Y' }));
    expect(ok1).toBe(true);
    expect(currentTasks[0].title).toBe('Y');

    // Call second update X -> Y -> X without rerendering hook first
    const ok2 = await result.current.handleTaskUpdate(buildTask({ id: 'seq-1', title: 'X' }));
    expect(ok2).toBe(true);
    expect(currentTasks[0].title).toBe('X');

    // Returns false when patchTask reports changed: false (e.g., deleted task)
    vi.mocked(patchTask).mockResolvedValueOnce({ changed: false, task: undefined, tasks: [] });
    const deletedOk = await result.current.handleTaskUpdate(buildTask({ id: 'seq-1', title: 'Z' }));
    expect(deletedOk).toBe(false);
  });

  it('R4: flushes pending inspector drafts on task switch & backdrop close, blocks -1 before project start, and ignores invalid droppableIds on DnD', async () => {
    const taskA = buildTask({ id: 'insp-a', title: '任务A', planDate: '2026-06-20', startDate: '2026-06-20' });
    const taskB = buildTask({ id: 'insp-b', title: '任务B', planDate: '2026-06-20', startDate: '2026-06-20' });
    const futureProject = buildTask({
      id: 'proj-future',
      title: '未开始项目',
      dateMode: 'progress',
      startDate: '2026-06-25',
      progressConfig: { type: 'count', total: 10, unit: '次', currentCount: 2 },
      projectMeta: { kind: 'continuous', status: 'not_started', manualStatus: null },
    });
    const onTaskUpdate = vi.fn(() => true);

    const { rerender } = render(
      <TaskManagerInspectorPanel
        task={taskA}
        logicalDate="2026-06-20"
        onClose={vi.fn()}
        onEdit={vi.fn()}
        onTaskUpdate={onTaskUpdate}
        onDelete={vi.fn()}
        onTaskRefresh={vi.fn()}
      />,
    );

    // Edit Task A without waiting for 450ms debounce, then switch directly to Task B -> Task A draft flushes
    fireEvent.change(screen.getByRole('textbox', { name: '任务标题' }), { target: { value: '任务A-切任务保存' } });
    rerender(
      <TaskManagerInspectorPanel
        task={taskB}
        logicalDate="2026-06-20"
        onClose={vi.fn()}
        onEdit={vi.fn()}
        onTaskUpdate={onTaskUpdate}
        onDelete={vi.fn()}
        onTaskRefresh={vi.fn()}
      />,
    );
    await waitFor(() => {
      expect(onTaskUpdate).toHaveBeenCalledWith(expect.objectContaining({ id: 'insp-a', title: '任务A-切任务保存' }));
    });

    // Edit Task B without waiting for debounce, then close via backdrop (task -> null) -> Task B draft flushes
    fireEvent.change(screen.getByRole('textbox', { name: '任务标题' }), { target: { value: '任务B-点空白保存' } });
    rerender(
      <TaskManagerInspectorPanel
        task={null}
        logicalDate="2026-06-20"
        onClose={vi.fn()}
        onEdit={vi.fn()}
        onTaskUpdate={onTaskUpdate}
        onDelete={vi.fn()}
        onTaskRefresh={vi.fn()}
      />,
    );
    await waitFor(() => {
      expect(onTaskUpdate).toHaveBeenCalledWith(expect.objectContaining({ id: 'insp-b', title: '任务B-点空白保存' }));
    });

    // Project starting in the future disables both +1 and -1 buttons
    rerender(
      <TaskManagerInspectorPanel
        task={futureProject}
        logicalDate="2026-06-20"
        onClose={vi.fn()}
        onEdit={vi.fn()}
        onTaskUpdate={onTaskUpdate}
        onDelete={vi.fn()}
        onTaskRefresh={vi.fn()}
      />,
    );
    expect(screen.getByRole('button', { name: '减少一个进度单位' })).toBeDisabled();
    expect(screen.getByTestId('task-manager-inspector-checkin')).toBeDisabled();
    cleanup();

    // Invalid droppableIds during rapid groupBy/view switches must not call updateTaskFields/patchTask
    vi.mocked(patchTask).mockClear();
    vi.mocked(updateTaskFields).mockClear();
    const { result } = renderHook(() =>
      useTaskManagerActions({
        tasks: [taskA],
        setTasks: vi.fn(),
        kanbanGroupBy: 'status',
        logicalDate: '2026-06-20',
      }),
    );
    await result.current.onDragEnd({
      draggableId: 'insp-a',
      source: { droppableId: 'todo', index: 0 },
      destination: { droppableId: 'study', index: 0 },
    } as any);
    await result.current.onQuadrantDragEnd({
      draggableId: 'insp-a',
      source: { droppableId: 'q1', index: 0 },
      destination: { droppableId: 'invalid-quadrant', index: 0 },
    } as any);
    expect(patchTask).not.toHaveBeenCalled();
    expect(updateTaskFields).not.toHaveBeenCalled();
  });
});
