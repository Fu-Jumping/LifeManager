import '@testing-library/jest-dom';
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { App as AntdApp } from 'antd';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTaskCommands } from '../../../commands/tasks';
import TaskDateConfigModal, { type TaskDateValue } from '../../../components/TaskDateConfigModal';
import type { AppRepository } from '../../../repositories/appRepository';
import type { TaskRepository } from '../../../repositories/taskRepository';
import { getTaskDateRangeViews } from '../../../services/recurringTaskRangeSummary';
import { resolveTasksForDate } from '../../../services/recurringTasks';
import { mergeSettings } from '../../../shared/settings';
import type { DBData, Task } from '../../../types';
import { isCollectionLockActive } from '../../../utils/commandQueue';
import { filterTaskManagerTasks } from '../../taskManagerFilters';
import TaskManagerCalendarView from '../components/TaskManagerCalendarView';
import TaskManagerGanttView from '../components/TaskManagerGanttView';
import TaskManagerTaskTableView from '../components/TaskManagerTaskTableView';
import { useTaskManagerActions } from '../hooks/useTaskManagerActions';
import { useTaskManagerDerivedData } from '../hooks/useTaskManagerDerivedData';

const ANCHOR_ISO = '2026-12-26T10:00:00';
const ANCHOR_DATE = '2026-12-26';

const nodeFs = (
  process as unknown as {
    getBuiltinModule: (moduleName: 'fs') => {
      readFileSync: (path: string, encoding: 'utf8') => string;
    };
  }
).getBuiltinModule('fs');

const createEmptyDb = (overrides: Partial<DBData> = {}): DBData => ({
  tasks: [],
  taskOccurrences: [],
  habits: [],
  habitRecords: [],
  focusLogs: [],
  progressRecords: [],
  countdowns: [],
  journals: {},
  dailyStats: [],
  courses: [],
  courseExceptions: [],
  semesters: [],
  weeklyReviews: [],
  sleepRecords: [],
  dietRecords: [],
  dietFavorites: [],
  waterRecords: [],
  settings: mergeSettings(undefined),
  ...overrides,
});

const {
  dbState,
  getDbMock,
  updateDbMock,
  writeDbMock,
  pendingSoftDelete,
} = vi.hoisted(() => ({
  dbState: {
    current: null as DBData | null,
  },
  getDbMock: vi.fn<() => Promise<DBData>>(),
  updateDbMock: vi.fn<(key: keyof DBData, value: unknown) => Promise<DBData>>(),
  writeDbMock: vi.fn<(patch: Partial<DBData>) => Promise<DBData>>(),
  pendingSoftDelete: {
    defer: false,
    resolve: null as (() => void) | null,
  },
}));

vi.mock('../../../services/db', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../services/db')>();
  return {
    ...actual,
    getDB: () => getDbMock(),
    updateDB: (key: keyof DBData, value: unknown) => updateDbMock(key, value),
    writeDB: (patch: Partial<DBData>) => writeDbMock(patch),
  };
});

const makeTask = (overrides: Partial<Task> & Pick<Task, 'id' | 'title'>): Task => ({
  status: 'todo',
  isDailyPlan: false,
  timeSpent: 0,
  createdAt: '2026-12-20T10:00:00.000Z',
  updatedAt: '2026-12-20T10:00:00.000Z',
  ...overrides,
});

const makeProject = (overrides: Partial<Task> & Pick<Task, 'id' | 'title'>): Task => makeTask({
  dateMode: 'progress',
  projectMeta: { kind: 'continuous', status: 'in_progress' },
  progressConfig: { type: 'count', total: 10, currentCount: 2, unit: '次' },
  ...overrides,
});

describe('Batch 3C — Task Manager', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(ANCHOR_ISO));
    localStorage.clear();
    dbState.current = createEmptyDb();
    pendingSoftDelete.defer = false;
    pendingSoftDelete.resolve = null;
    vi.clearAllMocks();

    getDbMock.mockImplementation(async () => dbState.current ?? createEmptyDb());
    updateDbMock.mockImplementation(async (key, value) => {
      if (key === 'tasks' && pendingSoftDelete.defer) {
        await new Promise<void>((resolve) => {
          pendingSoftDelete.resolve = resolve;
        });
      }
      const next = {
        ...(dbState.current ?? createEmptyDb()),
        [key]: value,
      };
      dbState.current = next;
      return next;
    });
    writeDbMock.mockImplementation(async (patch) => {
      if (patch.tasks && pendingSoftDelete.defer) {
        await new Promise<void>((resolve) => {
          pendingSoftDelete.resolve = resolve;
        });
      }
      const next = {
        ...(dbState.current ?? createEmptyDb()),
        ...patch,
      };
      dbState.current = next;
      return next;
    });
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  describe('AUD-261: consistent project effective range (createdAt fallback, continuous projects, dayStartHour)', () => {
    it('passes dayStartHour in getTaskDateRangeViews and includes continuous & createdAt-only projects in filters/derived/calendar/gantt', () => {
      // Created at 2026-12-26 02:00 local time: with dayStartHour=4, logical start is 2026-12-25
      const earlyMorningCreatedAt = new Date(2026, 11, 26, 2, 0, 0).toISOString();
      const earlyMorningProj = makeProject({
        id: 'proj-early',
        title: '凌晨启动项目',
        createdAt: earlyMorningCreatedAt,
      });
      const continuousProj = makeProject({
        id: 'proj-continuous',
        title: '持续跟进项目',
        startDate: '2026-12-20',
      });

      const snapshot: Pick<DBData, 'tasks' | 'taskOccurrences' | 'settings'> = {
        tasks: [earlyMorningProj, continuousProj],
        taskOccurrences: [],
        settings: mergeSettings({ schedule: { dayStartHour: 4 } }),
      };

      // Range ending 2026-12-25: with dayStartHour=4, earlyMorningProj starts on 2026-12-25 so it IS in range
      const viewsWithDayStart4 = getTaskDateRangeViews(snapshot, {
        startDate: '2026-12-25',
        endDate: '2026-12-25',
        dayStartHour: 4,
      });
      expect(viewsWithDayStart4.map((t) => t.id)).toContain(earlyMorningProj.id);

      // With explicit dayStartHour=0, earlyMorningProj starts on 2026-12-26 so it is NOT in 2026-12-25
      const viewsWithDayStart0 = getTaskDateRangeViews(snapshot, {
        startDate: '2026-12-25',
        endDate: '2026-12-25',
        dayStartHour: 0,
      });
      expect(viewsWithDayStart0.map((t) => t.id)).not.toContain(earlyMorningProj.id);

      // filterTaskManagerTasks: today, week, unscheduled
      const baseFilterOpts = {
        activeTab: 'table' as const,
        kanbanGroupBy: 'status' as const,
        showCompleted: false,
        currentDate: ANCHOR_DATE,
        dayStartHour: 0,
        objectTypeFilter: 'all' as const,
        projectKindFilter: null,
        projectStatusFilter: null,
        regularStatusFilter: null,
        sceneFilter: null,
        quadrantFilter: null,
      };
      const todayFiltered = filterTaskManagerTasks([earlyMorningProj, continuousProj], {
        ...baseFilterOpts,
        timeScopeFilter: 'today',
      });
      expect(todayFiltered.map((t) => t.id)).toEqual([earlyMorningProj.id, continuousProj.id]);

      const weekFiltered = filterTaskManagerTasks([earlyMorningProj, continuousProj], {
        ...baseFilterOpts,
        timeScopeFilter: 'week',
      });
      expect(weekFiltered.map((t) => t.id)).toEqual([earlyMorningProj.id, continuousProj.id]);

      const unscheduledFiltered = filterTaskManagerTasks([earlyMorningProj, continuousProj], {
        ...baseFilterOpts,
        timeScopeFilter: 'unscheduled',
      });
      expect(unscheduledFiltered).toHaveLength(0);

      // useTaskManagerDerivedData keeps createdAt-only & continuous projects in calendarViewTasks
      const viewStateStub = {
        activeTab: 'calendar' as const,
        setActiveTab: vi.fn(),
        timeScopeFilter: 'all' as const,
        setTimeScopeFilter: vi.fn(),
        leftRailOpen: true,
        setLeftRailOpen: vi.fn(),
        toggleLeftRail: vi.fn(),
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
        resetAllFilters: vi.fn(),
        showCompleted: false,
        setShowCompleted: vi.fn(),
        kanbanGroupBy: 'status' as const,
        setKanbanGroupBy: vi.fn(),
        logicalDate: ANCHOR_DATE,
        setLogicalDate: vi.fn(),
        calendarPanelDate: ANCHOR_DATE,
        setCalendarPanelDate: vi.fn(),
        calendarPanelMode: 'month' as const,
        setCalendarPanelMode: vi.fn(),
        dateSortDirection: 'ascend' as const,
        setDateSortDirection: vi.fn(),
        toggleDateSortDirection: vi.fn(),
        enabledFilterCount: 0,
      };
      const { result: derived } = renderHook(() =>
        useTaskManagerDerivedData({
          tasks: [earlyMorningProj, continuousProj],
          taskOccurrences: [],
          viewState: viewStateStub,
          dayStartHour: 0,
        }),
      );
      expect(derived.current.calendarViewTasks.map((t) => t.id)).toEqual([
        continuousProj.id,
        earlyMorningProj.id,
      ]);

      // TaskManagerCalendarView renders continuous & createdAt-only projects
      const { unmount: unmountCal } = render(
        <AntdApp>
          <TaskManagerCalendarView
            tasks={[earlyMorningProj, continuousProj]}
            logicalDate={ANCHOR_DATE}
            panelDate={ANCHOR_DATE}
            onView={() => undefined}
          />
        </AntdApp>,
      );
      expect(screen.getAllByText('凌晨启动项目').length).toBeGreaterThan(0);
      expect(screen.getAllByText('持续跟进项目').length).toBeGreaterThan(0);
      unmountCal();

      // TaskManagerGanttView renders continuous & createdAt-only projects
      render(
        <AntdApp>
          <TaskManagerGanttView
            tasks={[earlyMorningProj, continuousProj]}
            logicalDate={ANCHOR_DATE}
            onView={() => undefined}
          />
        </AntdApp>,
      );
      expect(screen.getAllByText('凌晨启动项目').length).toBeGreaterThan(0);
      expect(screen.getAllByText('持续跟进项目').length).toBeGreaterThan(0);
    });
  });

  describe('AUD-262: commands/tasks.ts & recurringTasks.ts defensive gaps', () => {
    it('clears optional fields via undefined in updateTaskFields, clears endDate on recurring templates & views, and acquires taskOccurrences+tasks locks', async () => {
      let currentDb = createEmptyDb({
        tasks: [
          makeTask({
            id: 't-regular',
            title: '常规任务',
            description: '旧描述',
            quadrant: 'q1',
            scene: 'study',
            planDate: '2026-12-26',
            startDate: '2026-12-26',
          }),
          makeTask({
            id: 't-rec',
            title: '每日复盘',
            dateMode: 'recurring',
            startDate: '2026-12-20',
            endDate: '2026-12-30',
            recurringRule: { frequency: 'daily', interval: 1 },
          }),
          makeTask({
            id: 't-deleted',
            title: '待恢复任务',
            deletedAt: '2026-12-25T10:00:00.000Z',
          }),
        ],
      });

      let observeSaveOccurrenceLocks: { tasks: boolean; occ: boolean } | null = null;
      let observeRestoreLocks: { tasks: boolean; occ: boolean } | null = null;

      const appRepo: AppRepository = {
        readSnapshot: async () => currentDb,
        readCollection: async (key) => currentDb[key],
        writeCollection: async (key, value) => {
          if (key === 'taskOccurrences') {
            observeSaveOccurrenceLocks = {
              tasks: isCollectionLockActive('tasks'),
              occ: isCollectionLockActive('taskOccurrences'),
            };
          }
          currentDb = { ...currentDb, [key]: value };
          return currentDb;
        },
        writeCollections: async (patch) => {
          currentDb = { ...currentDb, ...patch };
          return currentDb;
        },
        replaceSnapshot: async (snap) => {
          currentDb = createEmptyDb(snap);
          return currentDb;
        },
        updateCollection: async (key, updater) => {
          const nextVal = updater(currentDb[key], currentDb);
          currentDb = { ...currentDb, [key]: nextVal };
          return currentDb;
        },
      };

      const taskRepo: TaskRepository = {
        readAll: async () => {
          if (currentDb.tasks.some((t) => t.id === 't-deleted' && t.deletedAt)) {
            observeRestoreLocks = {
              tasks: isCollectionLockActive('tasks'),
              occ: isCollectionLockActive('taskOccurrences'),
            };
          }
          return currentDb.tasks;
        },
        writeAll: async (tasks) => {
          currentDb = { ...currentDb, tasks };
          return tasks;
        },
        findById: async (id) => currentDb.tasks.find((t) => t.id === id),
      };

      const cmds = createTaskCommands({ appRepo, taskRepo });

      // 1. updateTaskFields clears description & quadrant when explicitly passed as undefined
      const fieldResult = await cmds.updateTaskFields(
        't-regular',
        { description: undefined, quadrant: undefined },
        ANCHOR_ISO,
      );
      expect(fieldResult.changed).toBe(true);
      expect(fieldResult.task?.description).toBeUndefined();
      expect(fieldResult.task?.quadrant).toBeUndefined();

      // 2. normalizeTaskForSave clears endDate on recurring template
      const savedRec = await cmds.saveTask(
        makeTask({
          id: 't-rec',
          title: '每日复盘',
          dateMode: 'recurring',
          startDate: '2026-12-20',
          endDate: '2026-12-30',
          recurringRule: { frequency: 'daily', interval: 1 },
        }),
        ANCHOR_ISO,
      );
      expect(savedRec.task.endDate).toBeUndefined();

      // 3. buildOccurrenceTaskView explicitly sets endDate: undefined
      const resolvedOcc = resolveTasksForDate(
        {
          tasks: [
            makeTask({
              id: 't-rec-dirty',
              title: '带脏结束日重复任务',
              dateMode: 'recurring',
              startDate: '2026-12-20',
              endDate: '2026-12-30',
              recurringRule: { frequency: 'daily', interval: 1 },
            }),
          ],
          taskOccurrences: [],
        },
        ANCHOR_DATE,
      );
      expect(resolvedOcc).toHaveLength(1);
      expect(resolvedOcc[0]?.endDate).toBeUndefined();

      // 4. saveTask on occurrence locks both ['taskOccurrences', 'tasks']
      await cmds.saveTask(
        {
          ...resolvedOcc[0]!,
          title: '改名当日实例',
          occurrenceMeta: {
            taskId: 't-rec',
            occurrenceDate: ANCHOR_DATE,
            effectiveDate: ANCHOR_DATE,
            source: 'resolved-recurring-occurrence',
          },
          id: `t-rec:${ANCHOR_DATE}`,
        },
        ANCHOR_ISO,
      );
      expect(observeSaveOccurrenceLocks).toEqual({ tasks: true, occ: true });

      // 5. restoreDeletedTask locks ['focusLogs', 'progressRecords', 'taskOccurrences', 'tasks']
      await cmds.restoreDeletedTask('t-deleted', ANCHOR_ISO);
      expect(observeRestoreLocks).toEqual({ tasks: true, occ: true });
    });
  });

  describe('AUD-263: useTaskManagerActions handleDelete lock & handleTaskUpdate full comparison', () => {
    it('prevents concurrent handleDelete on same task and falls through to saveTask when status+startDate/dateMode change', async () => {
      const targetTask = makeTask({
        id: 'task-actions-1',
        title: '行动项',
        status: 'todo',
        dateMode: 'single',
        planDate: ANCHOR_DATE,
        startDate: ANCHOR_DATE,
      });
      dbState.current = createEmptyDb({
        tasks: [targetTask],
      });

      const setTasks = vi.fn((next: Task[]) => {
        if (dbState.current) {
          dbState.current = { ...dbState.current, tasks: next };
        }
      });

      const { result } = renderHook(() =>
        useTaskManagerActions({
          tasks: [targetTask],
          setTasks,
          logicalDate: ANCHOR_DATE,
        }),
      );

      // Concurrent handleDelete calls while first softDelete is pending
      pendingSoftDelete.defer = true;
      let firstPromise!: Promise<boolean>;
      let secondPromise!: Promise<boolean>;
      act(() => {
        firstPromise = result.current.handleDelete(targetTask);
        secondPromise = result.current.handleDelete(targetTask);
      });

      await waitFor(() => {
        expect(pendingSoftDelete.resolve).not.toBeNull();
      });

      const secondResult = await secondPromise;
      expect(secondResult).toBe(false);

      await act(async () => {
        pendingSoftDelete.resolve?.();
      });
      const firstResult = await firstPromise;
      expect(firstResult).toBe(true);
      expect(updateDbMock).toHaveBeenCalledTimes(1);

      // Now test handleTaskUpdate changing status + startDate + dateMode -> uses saveTask (preserves startDate/dateMode!)
      pendingSoftDelete.defer = false;
      updateDbMock.mockClear();
      dbState.current = createEmptyDb({
        tasks: [targetTask],
      });

      const updatedResult = await act(async () =>
        result.current.handleTaskUpdate({
          ...targetTask,
          status: 'completed',
          dateMode: 'range',
          startDate: '2026-12-27',
          endDate: '2026-12-29',
        }),
      );
      expect(updatedResult).toBe(true);

      const saved = dbState.current?.tasks.find((item) => item.id === targetTask.id);
      expect(saved?.status).toBe('completed');
      expect(saved?.dateMode).toBe('range');
      expect(saved?.startDate).toBe('2026-12-27');
      expect(saved?.endDate).toBe('2026-12-29');
    });
  });

  describe('AUD-282: TaskDateConfigModal whitespace unit rule, unit trimming & 天 elapsed-day validation', () => {
    it('rejects whitespace progressUnit, trims 天, and enforces elapsed-day upper bound', async () => {
      const onChange = vi.fn<(val: TaskDateValue) => void>();
      const baseValue: TaskDateValue = {
        dateMode: 'progress',
        startDate: '2026-12-24',
        projectMeta: { kind: 'continuous', status: 'in_progress' },
        progressConfig: {
          type: 'count',
          total: 30,
          unit: '次',
          currentCount: 1,
        },
      };

      render(
        <AntdApp>
          <TaskDateConfigModal
            open
            value={baseValue}
            logicalToday="2026-12-26"
            onCancel={() => undefined}
            onChange={onChange}
          />
        </AntdApp>,
      );

      const unitInput = await screen.findByLabelText('单位');
      fireEvent.change(unitInput, { target: { value: '   ' } });
      fireEvent.click(screen.getByTestId('task-date-config-save'));

      await waitFor(() => {
        expect(screen.getByText('请输入单位')).toBeInTheDocument();
      }, { timeout: 5000 });
      expect(onChange).not.toHaveBeenCalled();

      // Set unit to padded ' 天 ' and current progress > maxDaysInclusive('2026-12-24', '2026-12-26') = 3
      fireEvent.change(unitInput, { target: { value: ' 天 ' } });
      fireEvent.blur(unitInput);
      await waitFor(() => {
        expect(screen.queryByText('请输入单位')).not.toBeInTheDocument();
      }, { timeout: 5000 });
      const currentInput = await screen.findByLabelText('当前进度');
      fireEvent.change(currentInput, { target: { value: '5' } });
      fireEvent.blur(currentInput);
      fireEvent.click(screen.getByTestId('task-date-config-save'));

      await waitFor(() => {
        const errors = Array.from(document.querySelectorAll('.ant-form-item-explain-error')).map((el) => el.textContent);
        expect(errors).toContain('开始至今最多可填 3 天');
      }, { timeout: 5000 });
      expect(onChange).not.toHaveBeenCalled();

      // Valid current progress <= 3 -> saves with trimmed unit '天'
      fireEvent.change(currentInput, { target: { value: '2' } });
      fireEvent.blur(currentInput);
      fireEvent.click(screen.getByTestId('task-date-config-save'));

      await waitFor(() => {
        expect(onChange).toHaveBeenCalledTimes(1);
      }, { timeout: 5000 });
      expect(onChange.mock.calls[0]?.[0]?.progressConfig?.unit).toBe('天');
      expect(onChange.mock.calls[0]?.[0]?.progressConfig?.currentCount).toBe(2);

      // Verify today-start message ('今天开始最多可填 1 天') and future-start message ('项目尚未开始，当前进度只能为 0 天')
      onChange.mockClear();
      cleanup();
      render(
        <AntdApp>
          <TaskDateConfigModal
            open
            value={{
              ...baseValue,
              startDate: '2026-12-26',
              progressConfig: { type: 'count', total: 10, unit: '天', currentCount: 1 },
            }}
            logicalToday="2026-12-26"
            onCancel={() => undefined}
            onChange={onChange}
          />
        </AntdApp>,
      );

      const todayCurrentInput = await screen.findByLabelText('当前进度');
      fireEvent.change(todayCurrentInput, { target: { value: '2' } });
      fireEvent.blur(todayCurrentInput);
      fireEvent.click(screen.getByTestId('task-date-config-save'));
      await waitFor(() => {
        expect(screen.getByText('今天开始最多可填 1 天')).toBeInTheDocument();
      }, { timeout: 5000 });

      cleanup();
      render(
        <AntdApp>
          <TaskDateConfigModal
            open
            value={{
              ...baseValue,
              startDate: '2026-12-28',
              progressConfig: { type: 'count', total: 10, unit: '天', currentCount: 0 },
            }}
            logicalToday="2026-12-26"
            onCancel={() => undefined}
            onChange={onChange}
          />
        </AntdApp>,
      );

      const futureCurrentInput = await screen.findByLabelText('当前进度');
      fireEvent.change(futureCurrentInput, { target: { value: '1' } });
      fireEvent.blur(futureCurrentInput);
      fireEvent.click(screen.getByTestId('task-date-config-save'));
      await waitFor(() => {
        expect(screen.getByText('项目尚未开始，当前进度只能为 0 天')).toBeInTheDocument();
      }, { timeout: 5000 });
    });
  });

  describe('AUD-283: table & gantt non-left mouse button guard and resize handle height CSS', () => {
    it('ignores non-primary mouse buttons on table & gantt resize handles and keeps resize handle full height in CSS', () => {
      const sampleTask = makeTask({
        id: 't-resize',
        title: '列宽拖拽测试任务',
        planDate: ANCHOR_DATE,
        startDate: ANCHOR_DATE,
      });

      const { unmount: unmountTable } = render(
        <AntdApp>
          <TaskManagerTaskTableView
            tasks={[sampleTask]}
            logicalDate={ANCHOR_DATE}
            onEdit={() => undefined}
            onView={() => undefined}
            onTaskUpdate={() => undefined}
            onDelete={() => undefined}
            onAddTask={() => undefined}
          />
        </AntdApp>,
      );

      const tableHandle = screen.getAllByRole('separator')[0]!;
      const headerCell = tableHandle.closest('.task-manager-table-header__cell') as HTMLElement;

      fireEvent.pointerDown(tableHandle, { button: 2, clientX: 120 });
      expect(headerCell).not.toHaveClass('task-manager-table-header__cell--resizing');

      fireEvent.pointerDown(tableHandle, { button: 0, clientX: 120 });
      expect(headerCell).toHaveClass('task-manager-table-header__cell--resizing');
      fireEvent.pointerUp(window, { clientX: 140 });
      unmountTable();

      render(
        <AntdApp>
          <TaskManagerGanttView
            tasks={[sampleTask]}
            logicalDate={ANCHOR_DATE}
            onView={() => undefined}
          />
        </AntdApp>,
      );

      const ganttHandle = screen.getByTestId('task-gantt-label-resize-handle');
      const ganttHeaderLabel = screen.getByTestId('task-gantt-header-label');

      fireEvent.pointerDown(ganttHandle, { button: 2, clientX: 200 });
      expect(ganttHeaderLabel).not.toHaveClass('task-manager-gantt__header-label--resizing');
      fireEvent.mouseDown(ganttHandle, { button: 2, clientX: 200 });
      expect(ganttHeaderLabel).not.toHaveClass('task-manager-gantt__header-label--resizing');

      fireEvent.pointerDown(ganttHandle, { button: 0, clientX: 200 });
      expect(ganttHeaderLabel).toHaveClass('task-manager-gantt__header-label--resizing');
      fireEvent.pointerUp(window, { clientX: 220 });

      const cssText = nodeFs
        .readFileSync('src/pages/task-manager/TaskManagerScene.css', 'utf8')
        .replace(/\r\n/g, '\n');
      const headerCellCss = cssText.match(/\.task-manager-table-header__cell\s*\{([^}]*)\}/)?.[1] ?? '';
      const resizeHandleCss = cssText.match(/\.task-manager-table-header__resize-handle\s*\{([^}]*)\}/)?.[1] ?? '';
      expect(headerCellCss).toContain('display: flex');
      expect(headerCellCss).toContain('align-items: center');
      expect(headerCellCss).toContain('height: 100%');
      expect(resizeHandleCss).toContain('top: 0');
      expect(resizeHandleCss).toContain('height: 100%');
    });
  });
});
