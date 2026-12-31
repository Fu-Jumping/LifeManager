import '@testing-library/jest-dom';
import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DropResult } from '@hello-pangea/dnd';
import dayjs from 'dayjs';
import type { Task } from '../../../types';
import { patchTask } from '../../../commands/tasks';
import TaskManagerToolbar from '../components/TaskManagerToolbar';
import { useTaskManagerActions } from '../hooks/useTaskManagerActions';
import { useTaskManagerDerivedData } from '../hooks/useTaskManagerDerivedData';
import { useTaskManagerViewState } from '../hooks/useTaskManagerViewState';

vi.mock('../../../commands/tasks', () => ({
  saveTask: vi.fn(async (task: Task) => ({ task, tasks: [task], created: false })),
  patchTask: vi.fn(async (taskId: string, updater: (latest: Task) => Task | null) => ({
    changed: true,
    task: updater({
      id: taskId,
      title: '重复例会',
      status: 'todo',
      isDailyPlan: false,
      timeSpent: 0,
      createdAt: '2026-06-01T08:00:00.000Z',
      updatedAt: '2026-06-01T08:00:00.000Z',
    }) ?? undefined,
    tasks: [],
  })),
  softDeleteTask: vi.fn(async () => ({ changed: true, tasks: [] })),
  updateTaskFields: vi.fn(async (taskId: string, patch: Partial<Task>) => ({
    changed: true,
    task: {
      id: taskId,
      title: '普通任务',
      status: 'todo',
      isDailyPlan: false,
      timeSpent: 0,
      createdAt: '2026-06-01T08:00:00.000Z',
      updatedAt: '2026-06-01T08:00:00.000Z',
      ...patch,
    },
    tasks: [],
  })),
}));

const buildTask = (overrides: Partial<Task> = {}): Task => ({
  id: 'task-1',
  title: '示例任务',
  status: 'todo',
  isDailyPlan: false,
  timeSpent: 0,
  createdAt: '2026-06-01T08:00:00.000Z',
  updatedAt: '2026-06-01T08:00:00.000Z',
  ...overrides,
});

describe('TaskManager Batch 1C black-box regressions', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('AUD-053: switching from status-kanban with completed filter and showCompleted=false to table/quadrant/gantt/scene-kanban clears completed filter and un-deadlocks tasks', async () => {
    const todoTask = buildTask({ id: 'todo-1', title: '待办任务', status: 'todo' });
    const doneTask = buildTask({ id: 'done-1', title: '已完成任务', status: 'completed' });

    const { result } = renderHook(() => {
      const viewState = useTaskManagerViewState({ dayStartHour: 0 });
      const derived = useTaskManagerDerivedData({
        tasks: [todoTask, doneTask],
        taskOccurrences: [],
        viewState,
        dayStartHour: 0,
      });
      return { viewState, derived };
    });

    // 在按状态分组的看板下开启「已完成」筛选且 showCompleted=false
    act(() => {
      result.current.viewState.setActiveTab('kanban');
      result.current.viewState.setKanbanGroupBy('status');
      result.current.viewState.setShowCompleted(false);
      result.current.viewState.setRegularStatusFilter('completed');
      result.current.viewState.setProjectStatusFilter('completed');
    });
    expect(result.current.viewState.enabledFilterCount).toBe(2);

    // 1. 切到 table：自动清除 completed 筛选，徽标归零，待办任务可见不空锁死
    act(() => {
      result.current.viewState.setActiveTab('table');
    });
    expect(result.current.viewState.regularStatusFilter).toBeNull();
    expect(result.current.viewState.projectStatusFilter).toBeNull();
    expect(result.current.viewState.enabledFilterCount).toBe(0);
    expect(result.current.derived.filteredTasks.map((t) => t.id)).toEqual(['todo-1']);

    // 2. 切回 status-kanban 再设 completed -> 切到 quadrant / gantt / scene-kanban 均自动清零
    for (const transition of [
      () => result.current.viewState.setActiveTab('quadrant'),
      () => result.current.viewState.setActiveTab('gantt'),
      () => result.current.viewState.setKanbanGroupBy('scene'),
    ]) {
      act(() => {
        result.current.viewState.setActiveTab('kanban');
        result.current.viewState.setKanbanGroupBy('status');
        result.current.viewState.setRegularStatusFilter('completed');
        result.current.viewState.setProjectStatusFilter('completed');
      });
      expect(result.current.viewState.enabledFilterCount).toBe(2);

      act(transition);
      expect(result.current.viewState.regularStatusFilter).toBeNull();
      expect(result.current.viewState.projectStatusFilter).toBeNull();
      expect(result.current.viewState.enabledFilterCount).toBe(0);
    }

    // 3. TaskManagerToolbar 切视图后打开筛选浮层应展示最新已清零状态（fresh popover）
    function ToolbarHarness() {
      const viewState = useTaskManagerViewState({ dayStartHour: 0 });
      return (
        <TaskManagerToolbar
          activeView={viewState.activeTab}
          onViewChange={viewState.setActiveTab}
          showCompleted={viewState.showCompleted}
          onShowCompletedChange={viewState.setShowCompleted}
          kanbanGroupBy={viewState.kanbanGroupBy}
          onKanbanGroupByChange={viewState.setKanbanGroupBy}
          enabledFilterCount={viewState.enabledFilterCount}
          hasProjectTasks={false}
          sceneFilter={viewState.sceneFilter}
          onSceneFilterChange={viewState.setSceneFilter}
          quadrantFilter={viewState.quadrantFilter}
          onQuadrantFilterChange={viewState.setQuadrantFilter}
          regularStatusFilter={viewState.regularStatusFilter}
          onRegularStatusFilterChange={viewState.setRegularStatusFilter}
          objectTypeFilter={viewState.objectTypeFilter}
          onObjectTypeFilterChange={viewState.setObjectTypeFilter}
          projectKindFilter={viewState.projectKindFilter}
          onProjectKindFilterChange={viewState.setProjectKindFilter}
          projectStatusFilter={viewState.projectStatusFilter}
          onProjectStatusFilterChange={viewState.setProjectStatusFilter}
          onOpenRecycleBin={vi.fn()}
          onAddTask={vi.fn()}
          todayProgress={null}
        />
      );
    }

    render(<ToolbarHarness />);
    fireEvent.click(screen.getByRole('tab', { name: /看\s*板/ }));
    fireEvent.click(screen.getByRole('button', { name: /筛选|全部/ }));
    const statusSelect = await screen.findByRole('combobox', { name: '状态' });
    fireEvent.mouseDown(statusSelect);
    const doneOpt = await waitFor(() => {
      const opt = Array.from(document.querySelectorAll('.ant-select-item-option')).find(
        (n) => n.textContent?.includes('已完成'),
      );
      expect(opt).toBeTruthy();
      return opt as HTMLElement;
    });
    fireEvent.click(doneOpt);
    expect(screen.getByRole('button', { name: /筛选|全部/ })).toHaveTextContent('1');

    // 切到列表视图后重新打开筛选浮层：计数归零且状态筛选恢复为空
    fireEvent.click(screen.getByRole('tab', { name: /列\s*表/ }));
    expect(screen.getByRole('button', { name: /筛选|全部/ })).toHaveTextContent('0');
    fireEvent.click(screen.getByRole('button', { name: /筛选|全部/ }));
    await waitFor(() => {
      const reopenedPanel = document.querySelector('.task-manager-filter-panel');
      expect(reopenedPanel).toBeTruthy();
      expect(reopenedPanel?.querySelector('.task-manager-filter-panel__count')?.textContent).toBe('0');
    });
  });

  it('AUD-063: dragging today/tomorrow recurring occurrences in Kanban (status & scene) and Quadrant routes via patchTask and refreshes', async () => {
    const todayStr = dayjs().format('YYYY-MM-DD');
    const tomorrowStr = dayjs().add(1, 'day').format('YYYY-MM-DD');
    const recurringTask = buildTask({
      id: 'rec-1',
      title: '每日早起例会',
      dateMode: 'recurring',
      startDate: todayStr,
      scene: 'study',
      quadrant: 'q2',
      recurringRule: { frequency: 'daily', interval: 1 },
    });

    const onRefreshData = vi.fn(async () => undefined);
    const setTasks = vi.fn();

    for (const scope of ['today', 'tomorrow'] as const) {
      const targetDate = scope === 'today' ? todayStr : tomorrowStr;
      const expectedOccurrenceId = `rec-1:${targetDate}`;

      const { result } = renderHook(() => {
        const viewState = useTaskManagerViewState({ dayStartHour: 0 });
        const derived = useTaskManagerDerivedData({
          tasks: [recurringTask],
          taskOccurrences: [],
          viewState,
          dayStartHour: 0,
        });
        const actions = useTaskManagerActions({
          tasks: [recurringTask],
          lookupTasks: derived.filteredTasks,
          setTasks,
          kanbanGroupBy: viewState.kanbanGroupBy,
          logicalDate: todayStr,
          dayStartHour: 0,
          onRefreshData,
        });
        return { viewState, derived, actions };
      });

      act(() => {
        result.current.viewState.setActiveTab('kanban');
        result.current.viewState.setTimeScopeFilter(scope);
      });

      expect(result.current.derived.filteredTasks.some((t) => t.id === expectedOccurrenceId)).toBe(true);

      // 1) 状态分组看板拖拽：todo -> in_review
      await act(async () => {
        await result.current.actions.onDragEnd({
          draggableId: expectedOccurrenceId,
          source: { droppableId: 'todo', index: 0 },
          destination: { droppableId: 'in_review', index: 0 },
        } as DropResult);
      });
      expect(patchTask).toHaveBeenLastCalledWith(expectedOccurrenceId, expect.any(Function));

      // 2) 场景分组看板拖拽：study -> internship
      act(() => {
        result.current.viewState.setKanbanGroupBy('scene');
      });
      await act(async () => {
        await result.current.actions.onDragEnd({
          draggableId: expectedOccurrenceId,
          source: { droppableId: 'study', index: 0 },
          destination: { droppableId: 'internship', index: 0 },
        } as DropResult);
      });
      expect(patchTask).toHaveBeenLastCalledWith(expectedOccurrenceId, expect.any(Function));

      // 3) 四象限拖拽：q2 -> q1
      await act(async () => {
        await result.current.actions.onQuadrantDragEnd({
          draggableId: expectedOccurrenceId,
          source: { droppableId: 'q2', index: 0 },
          destination: { droppableId: 'q1', index: 0 },
        } as DropResult);
      });
      expect(patchTask).toHaveBeenLastCalledWith(expectedOccurrenceId, expect.any(Function));
    }

    expect(patchTask).toHaveBeenCalledTimes(6);
    expect(onRefreshData).toHaveBeenCalledTimes(6);
  });
});
