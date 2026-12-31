import React from 'react';
import { App as AntdApp } from 'antd';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DBData, ProjectTask, Task } from './types';
import { DEFAULT_SETTINGS } from './shared/settings';
import TaskManager from './pages/TaskManager';
import TaskManagerTaskTableView from './pages/task-manager/components/TaskManagerTaskTableView';
import TaskManagerGanttView from './pages/task-manager/components/TaskManagerGanttView';
import TaskManagerQuadrantView from './pages/task-manager/components/TaskManagerQuadrantView';
import TaskManagerInspectorPanel from './pages/task-manager/components/TaskManagerInspectorPanel';
import { TASK_MANAGER_SCROLL_TEST_IDS } from './pages/task-manager/taskManagerScrollContracts';
import { DB_UPDATED_EVENT, getDB } from './services/db';
import { setProjectTaskStatus } from './commands/taskProgress';

vi.mock('./services/db', async () => {
  const actual = await vi.importActual<typeof import('./services/db')>('./services/db');
  return {
    ...actual,
    getDB: vi.fn(),
  };
});

vi.mock('./commands/taskProgress', async () => {
  const actual = await vi.importActual<typeof import('./commands/taskProgress')>('./commands/taskProgress');
  return {
    ...actual,
    setProjectTaskStatus: vi.fn(async () => ({ changed: false, tasks: [] })),
  };
});

const makeBaseDB = (overrides: Partial<DBData> = {}): DBData => ({
  tasks: [],
  habits: [],
  habitRecords: [],
  focusLogs: [],
  countdowns: [],
  journals: {},
  dailyStats: [],
  sleepRecords: [],
  dietRecords: [],
  dietFavorites: [],
  waterRecords: [],
  courses: [],
  courseExceptions: [],
  semesters: [],
  weeklyReviews: [],
  progressRecords: [],
  taskOccurrences: [],
  settings: DEFAULT_SETTINGS,
  ...overrides,
});

const makeTask = (overrides: Partial<Task> = {}): Task => ({
  id: 'task-1',
  title: 'Task 1',
  status: 'todo',
  isDailyPlan: false,
  timeSpent: 0,
  createdAt: '2026-12-01T08:00:00.000Z',
  updatedAt: '2026-12-01T08:00:00.000Z',
  ...overrides,
});

const makeProjectTask = (overrides: Partial<ProjectTask> = {}): ProjectTask => ({
  id: 'proj-1',
  title: 'Future Project',
  status: 'todo',
  dateMode: 'progress',
  startDate: '2026-12-20',
  endDate: '2026-12-30',
  projectMeta: {
    kind: 'stage',
    status: 'not_started',
  },
  progressConfig: {
    type: 'count',
    total: 10,
    unit: '章',
    currentCount: 0,
  },
  isDailyPlan: false,
  timeSpent: 0,
  createdAt: '2026-12-01T08:00:00.000Z',
  updatedAt: '2026-12-01T08:00:00.000Z',
  ...overrides,
});

const renderWithApp = (ui: React.ReactElement) => render(<AntdApp>{ui}</AntdApp>);

describe('Batch 2C TaskManager (AUD-134, AUD-135, AUD-192, AUD-193, AUD-194)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('AUD-134: TaskManagerTaskTableView resets scrollTop and topPad when list shrinks <= 200 and restores cleanly', async () => {
    const clientHeightSpy = vi
      .spyOn(HTMLElement.prototype, 'clientHeight', 'get')
      .mockReturnValue(500);

    try {
      const largeTasks = Array.from({ length: 250 }, (_, index) =>
        makeTask({
          id: `t-${String(index).padStart(3, '0')}`,
          title: `Table Task ${String(index).padStart(3, '0')}`,
          planDate: '2026-12-10',
          startDate: '2026-12-10',
        }),
      );

      const { container, rerender } = renderWithApp(
        <TaskManagerTaskTableView
          tasks={largeTasks}
          logicalDate="2026-12-10"
          onEdit={vi.fn()}
          onView={vi.fn()}
          onTaskUpdate={vi.fn()}
          onDelete={vi.fn()}
          onAddTask={vi.fn()}
        />,
      );

      const scrollEl = screen.getByTestId('task-manager-table-scroll');
      await act(async () => {
        window.dispatchEvent(new Event('resize'));
      });

      // Scroll deep into virtualized list
      await act(async () => {
        scrollEl.scrollTop = 14000;
        fireEvent.scroll(scrollEl);
      });

      await waitFor(() => {
        const bodyEl = container.querySelector('.task-manager-table-body') as HTMLElement;
        expect(Number.parseInt(bodyEl.style.paddingTop || '0', 10)).toBeGreaterThan(0);
      });

      // Shrink list <= 200 (30 items)
      const smallTasks = largeTasks.slice(0, 30);
      rerender(
        <AntdApp>
          <TaskManagerTaskTableView
            tasks={smallTasks}
            logicalDate="2026-12-10"
            onEdit={vi.fn()}
            onView={vi.fn()}
            onTaskUpdate={vi.fn()}
            onDelete={vi.fn()}
            onAddTask={vi.fn()}
          />
        </AntdApp>,
      );

      await waitFor(() => {
        const bodyEl = container.querySelector('.task-manager-table-body') as HTMLElement;
        expect(scrollEl.scrollTop).toBe(0);
        expect(bodyEl.style.paddingTop || '0px').toMatch(/^0(px)?$/);
      });

      // Restore 250 items -> starts cleanly at top with topPad === 0 and first item visible
      rerender(
        <AntdApp>
          <TaskManagerTaskTableView
            tasks={largeTasks}
            logicalDate="2026-12-10"
            onEdit={vi.fn()}
            onView={vi.fn()}
            onTaskUpdate={vi.fn()}
            onDelete={vi.fn()}
            onAddTask={vi.fn()}
          />
        </AntdApp>,
      );

      await waitFor(() => {
        const bodyEl = container.querySelector('.task-manager-table-body') as HTMLElement;
        expect(bodyEl.style.paddingTop || '0px').toMatch(/^0(px)?$/);
        expect(screen.getByText('Table Task 000')).toBeInTheDocument();
      });
    } finally {
      clientHeightSpy.mockRestore();
    }
  });

  it('AUD-135: TaskManagerGanttView virtualizes 300+ rows when viewportHeight > 0, resizes via CSS var, and resolves distant yearly recurring tasks quickly', async () => {
    const ganttTasks = Array.from({ length: 300 }, (_, index) =>
      makeTask({
        id: `gantt-${index}`,
        title: `Gantt Row ${index}`,
        dateMode: 'single',
        planDate: '2026-12-10',
        startDate: '2026-12-10',
      }),
    );

    const clientHeightSpy = vi
      .spyOn(HTMLElement.prototype, 'clientHeight', 'get')
      .mockReturnValue(400);

    try {
      const { container } = renderWithApp(
        <TaskManagerGanttView
          tasks={ganttTasks}
          logicalDate="2026-12-10"
          onView={vi.fn()}
        />,
      );

      await act(async () => {
        window.dispatchEvent(new Event('resize'));
      });

      await waitFor(() => {
        const renderedRows = container.querySelectorAll('.task-manager-gantt__row');
        expect(renderedRows.length).toBeGreaterThan(0);
        expect(renderedRows.length).toBeLessThan(120);
      });

      // Resize label column via pointer drag -> CSS variable updates & segment uses calc(var(--task-manager-gantt-label-width) + ...)
      const handle = screen.getByTestId('task-gantt-label-resize-handle');
      await act(async () => {
        fireEvent.pointerDown(handle, { clientX: 200, pointerId: 1 });
        fireEvent.pointerMove(window, { clientX: 260, pointerId: 1 });
        fireEvent.pointerUp(window, { pointerId: 1 });
      });

      const sectionEl = container.querySelector('.task-manager-gantt') as HTMLElement;
      expect(sectionEl.style.getPropertyValue('--task-manager-gantt-label-width')).toBe('260px');

      const firstSegment = container.querySelector('.task-manager-gantt__segment') as HTMLElement | null;
      expect(firstSegment).not.toBeNull();
      expect(firstSegment!.style.left).toContain('var(--task-manager-gantt-label-width)');
    } finally {
      clientHeightSpy.mockRestore();
    }

    // Distant yearly recurring task outside default 32-day window resolves anchor cleanly
    const yearlyRecurring = makeTask({
      id: 'yearly-rec',
      title: 'Annual Review',
      dateMode: 'recurring',
      startDate: '2025-03-15',
      recurringRule: { frequency: 'yearly', interval: 1 },
    });

    renderWithApp(
      <TaskManagerGanttView
        tasks={[yearlyRecurring]}
        recurringTemplates={[yearlyRecurring]}
        logicalDate="2026-12-10"
        onView={vi.fn()}
      />,
    );

    const contentEl = screen.getAllByTestId('task-gantt-content').at(-1)!;
    const rangeStart = contentEl.getAttribute('data-range-start')!;
    const rangeEnd = contentEl.getAttribute('data-range-end')!;
    expect('2027-03-15' >= rangeStart && '2027-03-15' <= rangeEnd).toBe(true);
  });

  it('AUD-135: TaskManagerGanttView terminates fast on weekly recurring task with invalid byDay=[8] and no until', () => {
    const invalidByDayWeekly = makeTask({
      id: 'weekly-invalid-byday',
      title: 'Invalid ByDay Weekly',
      dateMode: 'recurring',
      startDate: '2026-01-01',
      recurringRule: { frequency: 'weekly', interval: 1, byDay: [8] },
    });

    const startMs = Date.now();
    renderWithApp(
      <TaskManagerGanttView
        tasks={[invalidByDayWeekly]}
        recurringTemplates={[invalidByDayWeekly]}
        logicalDate="2026-12-10"
        onView={vi.fn()}
      />,
    );
    const elapsedMs = Date.now() - startMs;
    expect(elapsedMs).toBeLessThan(2000);
    expect(screen.getByTestId('task-gantt-content')).toBeInTheDocument();
  });

  it('AUD-192: Quadrant grid registers task-manager-quadrant-grid-scroll contract, uses transient scrollbars, and removes scrollbar-width: none', () => {
    expect(TASK_MANAGER_SCROLL_TEST_IDS).toContain('task-manager-quadrant-grid-scroll');

    renderWithApp(
      <TaskManagerQuadrantView
        tasks={[makeTask({ id: 'q1-task', title: 'Urgent', quadrant: 'q1' })]}
        logicalDate="2026-12-10"
        onEdit={vi.fn()}
        onView={vi.fn()}
        onDragEnd={vi.fn()}
        onAddTask={vi.fn()}
      />,
    );

    const gridScroll = screen.getByTestId('task-manager-quadrant-grid-scroll');
    expect(gridScroll).toHaveClass('task-manager-quadrant');
    expect(gridScroll).toHaveClass('transient-scrollbars');

    const fs = process.getBuiltinModule('fs');
    const path = process.getBuiltinModule('path');
    const cssText = fs.readFileSync(
      path.resolve(process.cwd(), 'src/pages/task-manager/TaskManagerScene.css'),
      'utf8',
    );
    const container1240Match = cssText.match(/@container\s+tm-stage\s*\(inline-size\s*<\s*1240px\)\s*\{[\s\S]*?\.task-manager-quadrant\s*\{([^}]*)\}/);
    expect(container1240Match).not.toBeNull();
    expect(container1240Match![1]).not.toMatch(/scrollbar-width\s*:\s*none/);
  });

  it('AUD-193: enforces filter mutual exclusivity, resets timeScopeFilter on clear all, auto-clears stale project filters, and expands recurring occurrences in week scope', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date('2026-12-10T10:00:00'));

    const projectTask = makeProjectTask({
      id: 'proj-1',
      title: 'Reading Project',
      startDate: '2026-12-01',
      endDate: '2026-12-30',
      projectMeta: { kind: 'stage', status: 'in_progress' },
    });
    const dailyRecurring = makeTask({
      id: 'daily-rec',
      title: 'Daily Standup',
      dateMode: 'recurring',
      startDate: '2026-12-10',
      recurringRule: { frequency: 'daily', interval: 1 },
    });
    const singleTask = makeTask({
      id: 'single-1',
      title: 'Single Task',
      dateMode: 'single',
      planDate: '2026-12-12',
      startDate: '2026-12-12',
    });

    vi.mocked(getDB).mockResolvedValue(
      makeBaseDB({
        tasks: [projectTask, dailyRecurring, singleTask],
      }),
    );

    renderWithApp(<TaskManager />);

    await waitFor(() => {
      expect(screen.getByTestId('task-manager-time-scope-week')).toBeInTheDocument();
    });

    // Week scope count must include 7 recurring occurrences (Dec 10..16) + 1 single task + 1 project = 9
    const weekButton = screen.getByTestId('task-manager-time-scope-week');
    await waitFor(() => {
      expect(weekButton).toHaveTextContent('9');
    });

    // Click '最近 7 天' -> table view shows all 7 recurring occurrences + single + project
    await act(async () => {
      fireEvent.click(weekButton);
    });
    await waitFor(() => {
      expect(screen.getAllByText('Daily Standup')).toHaveLength(7);
      expect(screen.getByText('Single Task')).toBeInTheDocument();
    });

    // Open filter panel
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '筛选' }));
    });

    // Select objectTypeFilter = 'project' -> regular status ('状态') select becomes disabled
    const objectTypeSelect = screen.getByRole('combobox', { name: '任务类型' });
    await act(async () => {
      fireEvent.mouseDown(objectTypeSelect);
    });
    await act(async () => {
      fireEvent.click(screen.getByTitle('项目'));
    });

    await waitFor(() => {
      expect(screen.getByRole('combobox', { name: '状态' })).toBeDisabled();
      expect(screen.getByRole('combobox', { name: '项目类型' })).not.toBeDisabled();
    });

    // Set projectKindFilter = 'stage'
    const projectKindSelect = screen.getByRole('combobox', { name: '项目类型' });
    await act(async () => {
      fireEvent.mouseDown(projectKindSelect);
    });
    await act(async () => {
      fireEvent.click(screen.getByTitle('阶段型项目'));
    });

    // Switch objectTypeFilter = 'task' -> clears & disables projectKindFilter / projectStatusFilter, enables regular status
    await act(async () => {
      fireEvent.mouseDown(objectTypeSelect);
    });
    await act(async () => {
      fireEvent.click(screen.getByTitle('普通任务'));
    });

    await waitFor(() => {
      expect(screen.getByRole('combobox', { name: '状态' })).not.toBeDisabled();
      expect(screen.getByRole('combobox', { name: '项目类型' })).toBeDisabled();
      expect(screen.getByRole('combobox', { name: '项目状态' })).toBeDisabled();
    });

    // Click '清空' -> resets timeScopeFilter back to 'all' too!
    await act(async () => {
      fireEvent.click(screen.getByTestId('task-manager-filter-clear'));
    });

    await waitFor(() => {
      expect(screen.getByTestId('task-manager-time-scope-all')).toHaveAttribute('aria-pressed', 'true');
      expect(screen.getByTestId('task-manager-time-scope-week')).toHaveAttribute('aria-pressed', 'false');
    });

    // Auto-clear stale project filters when all projects are removed
    await act(async () => {
      fireEvent.mouseDown(objectTypeSelect);
    });
    await act(async () => {
      fireEvent.click(screen.getByTitle('项目'));
    });
    await act(async () => {
      fireEvent.mouseDown(screen.getByRole('combobox', { name: '项目类型' }));
    });
    await act(async () => {
      fireEvent.click(screen.getByTitle('阶段型项目'));
    });

    vi.mocked(getDB).mockResolvedValue(
      makeBaseDB({
        tasks: [singleTask],
      }),
    );
    await act(async () => {
      window.dispatchEvent(new CustomEvent(DB_UPDATED_EVENT, { detail: { key: 'tasks', value: [singleTask] } }));
    });

    await waitFor(() => {
      expect(screen.getByText('Single Task')).toBeInTheDocument();
      expect(within(screen.getByTestId('task-manager-time-scope-all')).getByText('1')).toBeInTheDocument();
    });
  });

  it('AUD-194: TaskManagerInspectorPanel blocks in_progress on future-start projects and blocks clearing recurring occurrence date', async () => {
    const futureProject = makeProjectTask({
      id: 'proj-future',
      startDate: '2026-12-20',
      endDate: '2026-12-30',
      projectMeta: { kind: 'stage', status: 'not_started' },
    });

    const { rerender } = renderWithApp(
      <TaskManagerInspectorPanel
        task={futureProject}
        logicalDate="2026-12-10"
        dayStartHour={0}
        onClose={vi.fn()}
        onEdit={vi.fn()}
        onTaskUpdate={vi.fn()}
        onDelete={vi.fn()}
        onTaskRefresh={vi.fn()}
      />,
    );

    const statusSelect = screen.getByTestId('task-manager-inspector-status') as HTMLSelectElement;
    expect(statusSelect.value).toBe('not_started');

    await act(async () => {
      fireEvent.change(statusSelect, { target: { value: 'in_progress' } });
    });

    expect(setProjectTaskStatus).not.toHaveBeenCalled();
    expect(statusSelect.value).toBe('not_started');
    await waitFor(() => {
      expect(screen.getByText('开始日期晚于今天时，项目状态不能设为进行中')).toBeInTheDocument();
    });

    // Recurring occurrence date input: required & blocks clearing date
    const recurringOccurrence = makeTask({
      id: 'rec-1:2026-12-10',
      title: 'Daily Walk',
      dateMode: 'single',
      planDate: '2026-12-11',
      startDate: '2026-12-11',
      occurrenceMeta: {
        taskId: 'rec-1',
        occurrenceDate: '2026-12-10',
        effectiveDate: '2026-12-11',
        source: 'resolved-recurring-occurrence',
      },
    });
    const onTaskUpdate = vi.fn();

    rerender(
      <AntdApp>
        <TaskManagerInspectorPanel
          task={recurringOccurrence}
          logicalDate="2026-12-10"
          dayStartHour={0}
          onClose={vi.fn()}
          onEdit={vi.fn()}
          onTaskUpdate={onTaskUpdate}
          onDelete={vi.fn()}
          onTaskRefresh={vi.fn()}
        />
      </AntdApp>,
    );

    const dateInput = screen.getByTestId('task-manager-inspector-date') as HTMLInputElement;
    expect(dateInput.required).toBe(true);

    await act(async () => {
      fireEvent.change(dateInput, { target: { value: '' } });
    });

    expect(onTaskUpdate).not.toHaveBeenCalled();
    expect(dateInput.value).toBe('2026-12-11');
    await waitFor(() => {
      expect(screen.getByText('重复日程实例不能清空日期，如需取消请点击底部「跳过此次重复日程」')).toBeInTheDocument();
    });
  });
});
