import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DBData, Habit, HabitRecord, Task } from '../../types';
import type { FocusSelection, UseFocusTargetsOptions } from './types';
import { useFocusTargets } from './useFocusTargets';

const {
  getDBMock,
  saveTaskMock,
  setTaskCompletedMock,
  upsertHabitRecordMock,
  incrementHabitRecordMock,
  setProjectTaskStatusMock,
} = vi.hoisted(() => ({
  getDBMock: vi.fn(),
  saveTaskMock: vi.fn(),
  setTaskCompletedMock: vi.fn(),
  upsertHabitRecordMock: vi.fn(),
  incrementHabitRecordMock: vi.fn(),
  setProjectTaskStatusMock: vi.fn(),
}));

vi.mock('../../services/db', () => ({
  DB_UPDATED_EVENT: 'lifemanager:db-updated',
  getDB: getDBMock,
  updateDB: vi.fn(),
}));

vi.mock('../../commands/tasks', () => ({
  saveTask: saveTaskMock,
  setTaskCompleted: setTaskCompletedMock,
}));

vi.mock('../../commands/taskProgress', () => ({
  setProjectTaskStatus: setProjectTaskStatusMock,
}));

vi.mock('../../commands/habits', () => ({
  upsertHabitRecord: upsertHabitRecordMock,
  incrementHabitRecord: incrementHabitRecordMock,
}));

const currentDate = '2026-05-27';

const createTask = (overrides: Partial<Task> = {}): Task => ({
  id: 'task-1',
  title: '今日任务',
  status: 'todo',
  planDate: currentDate,
  startDate: currentDate,
  isDailyPlan: false,
  timeSpent: 0,
  createdAt: '2026-05-20T08:00:00.000Z',
  updatedAt: '2026-05-20T08:00:00.000Z',
  ...overrides,
});

const createHabit = (overrides: Partial<Habit> = {}): Habit => ({
  id: 'habit-1',
  title: '喝水',
  type: 'boolean',
  goal: 1,
  unit: '次',
  frequency: { type: 'daily' },
  archived: false,
  createdAt: '2026-05-20T08:00:00.000Z',
  ...overrides,
});

const createHabitRecord = (overrides: Partial<HabitRecord> = {}): HabitRecord => ({
  id: 'habit-record-1',
  habitId: 'habit-1',
  date: currentDate,
  value: 0,
  completed: false,
  createdAt: '2026-05-27T08:00:00.000Z',
  ...overrides,
});

const createDb = (overrides: Partial<DBData> = {}): DBData => ({
  tasks: [],
  taskOccurrences: [],
  habits: [],
  habitRecords: [],
  focusLogs: [],
  progressRecords: [],
  countdowns: [],
  journals: {},
  dailyStats: [],
  settings: {},
  ...overrides,
} as DBData);

const renderTargets = (
  db: DBData,
  overrides: Partial<UseFocusTargetsOptions> = {},
) => {
  const onSelectionChange = overrides.onSelectionChange ?? vi.fn();
  const onRequestStartSelection = overrides.onRequestStartSelection ?? vi.fn();
  const rejectExternalStartIfBusy = overrides.rejectExternalStartIfBusy ?? vi.fn(() => false);
  const onOpenTaskDetail = overrides.onOpenTaskDetail ?? vi.fn();

  getDBMock.mockResolvedValue(db);
  saveTaskMock.mockImplementation(async (task: Task) => ({ task, tasks: [task], created: false }));
  setTaskCompletedMock.mockImplementation(async (taskId: string, completed: boolean) => ({
    changed: true,
    task: createTask({ id: taskId, status: completed ? 'completed' : 'todo' }),
  }));
  upsertHabitRecordMock.mockImplementation(async (input: { habitId: string; date: string; value: number }) => ({
    record: createHabitRecord({
      habitId: input.habitId,
      date: input.date,
      value: input.value,
      completed: input.value >= 1,
    }),
    records: [
      createHabitRecord({
        habitId: input.habitId,
        date: input.date,
        value: input.value,
        completed: input.value >= 1,
      }),
    ],
  }));
  incrementHabitRecordMock.mockImplementation(async (input: { habitId: string; date: string; delta: number }) => ({
    record: createHabitRecord({
      habitId: input.habitId,
      date: input.date,
      value: input.delta,
      completed: input.delta >= 1,
    }),
    records: [
      createHabitRecord({
        habitId: input.habitId,
        date: input.date,
        value: input.delta,
        completed: input.delta >= 1,
      }),
    ],
  }));
  setProjectTaskStatusMock.mockImplementation(async (input: { taskId: string; status: Task['status'] }) => ({
    changed: true,
    task: createTask({ id: input.taskId, status: input.status }),
    tasks: [createTask({ id: input.taskId, status: input.status })],
  }));

  const result = renderHook(() => useFocusTargets({
    currentDate,
    selection: null,
    onSelectionChange,
    onRequestStartSelection,
    rejectExternalStartIfBusy,
    onOpenTaskDetail,
    ...overrides,
  }));

  return {
    ...result,
    onSelectionChange,
    onRequestStartSelection,
    rejectExternalStartIfBusy,
    onOpenTaskDetail,
  };
};

describe('useFocusTargets', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it('includes regular visible tasks, recurring occurrences, and project collection tasks for today', async () => {
    const regularTask = createTask({ id: 'regular-task', title: '普通任务' });
    const recurringTask = createTask({
      id: 'recurring-task',
      title: '每日复盘',
      dateMode: 'recurring',
      recurringRule: { frequency: 'daily', interval: 1 },
      planDate: undefined,
      startDate: '2026-05-01',
    });
    const projectTask = createTask({
      id: 'project-task',
      title: '项目推进',
      dateMode: 'progress',
      startDate: '2026-05-01',
      progressConfig: { type: 'count', total: 10, unit: '项', currentCount: 3 },
      projectMeta: { kind: 'continuous', status: 'in_progress' },
    });

    const { result } = renderTargets(createDb({ tasks: [regularTask, recurringTask, projectTask] }));

    await waitFor(() => expect(result.current.state.dbLoaded).toBe(true));

    expect(result.current.state.tasks.map((task) => task.title)).toEqual([
      '普通任务',
      '每日复盘',
      '项目推进',
    ]);
    expect(result.current.state.tasks[1].id).toBe('recurring-task:2026-05-27');
  });

  it('toggles regular task completion and project manual completion through existing commands', async () => {
    const regularTask = createTask({ id: 'regular-task', title: '普通任务' });
    const projectTask = createTask({
      id: 'project-task',
      title: '项目推进',
      dateMode: 'progress',
      startDate: '2026-05-01',
      progressConfig: { type: 'count', total: 10, unit: '项', currentCount: 3 },
      projectMeta: { kind: 'continuous', status: 'in_progress' },
    });

    const { result } = renderTargets(createDb({ tasks: [regularTask, projectTask] }));
    await waitFor(() => expect(result.current.state.tasks).toHaveLength(2));

    await act(async () => {
      await result.current.actions.completeTask(result.current.state.tasks[0]);
      await result.current.actions.completeTask(result.current.state.tasks[1]);
    });

    expect(setTaskCompletedMock).toHaveBeenCalledWith('regular-task', true);
    expect(setProjectTaskStatusMock).toHaveBeenCalledWith({
      taskId: 'project-task',
      status: 'completed',
      date: currentDate,
    });
  });

  it('toggles boolean habits and increments count habits for today', async () => {
    const booleanHabit = createHabit({ id: 'habit-bool', title: '冥想', type: 'boolean', goal: 1 });
    const countHabit = createHabit({ id: 'habit-count', title: '喝水', type: 'count', goal: 8, unit: '杯' });
    const existingRecord = createHabitRecord({
      id: 'count-record',
      habitId: 'habit-count',
      value: 3,
      completed: false,
    });

    const { result } = renderTargets(createDb({
      habits: [booleanHabit, countHabit],
      habitRecords: [existingRecord],
    }));
    await waitFor(() => expect(result.current.state.habits).toHaveLength(2));

    await act(async () => {
      await result.current.actions.toggleBooleanHabit(result.current.state.habits[0]);
      await result.current.actions.incrementCountHabit(result.current.state.habits[1]);
    });

    expect(upsertHabitRecordMock).toHaveBeenCalledWith({
      id: undefined,
      habitId: 'habit-bool',
      date: currentDate,
      value: 1,
    });
    expect(incrementHabitRecordMock).toHaveBeenCalledWith({
      habitId: 'habit-count',
      date: currentDate,
      delta: 1,
    });
  });

  it('selects a time habit for focus without fabricating completion records', async () => {
    const timeHabit = createHabit({ id: 'habit-time', title: '阅读', type: 'time', goal: 30, unit: '分钟' });
    const { result, onRequestStartSelection } = renderTargets(createDb({ habits: [timeHabit] }));
    await waitFor(() => expect(result.current.state.habits).toHaveLength(1));

    act(() => {
      result.current.actions.startHabitFocus(result.current.state.habits[0]);
    });

    expect(onRequestStartSelection).toHaveBeenCalledWith<Parameters<typeof onRequestStartSelection>>({
      type: 'habit',
      habitId: 'habit-time',
      label: '阅读',
    });
    expect(upsertHabitRecordMock).not.toHaveBeenCalled();
  });

  it('external quick-start sets task selection and starts only when no active or paused session exists', async () => {
    const task = createTask({ id: 'event-task', title: '事件任务' });
    const { onRequestStartSelection, rejectExternalStartIfBusy } = renderTargets(createDb({ tasks: [task] }));

    await act(async () => {
      window.dispatchEvent(new CustomEvent('focus-timer-start-task', { detail: task }));
      await Promise.resolve();
    });

    expect(rejectExternalStartIfBusy).toHaveBeenCalled();
    expect(onRequestStartSelection).toHaveBeenCalledWith<Parameters<typeof onRequestStartSelection>>({
      type: 'task',
      taskId: 'event-task',
      label: '事件任务',
    });
  });

  it('external quick-start habit is blocked while an active or paused session exists', async () => {
    const habit = createHabit({ id: 'blocked-habit', title: '被阻止习惯', type: 'time' });
    const onRequestStartSelection = vi.fn();
    const rejectExternalStartIfBusy = vi.fn(() => true);

    renderTargets(createDb({ habits: [habit] }), {
      onRequestStartSelection,
      rejectExternalStartIfBusy,
    });

    await act(async () => {
      window.dispatchEvent(new CustomEvent('focus-timer-start-habit', { detail: habit }));
      await Promise.resolve();
    });

    expect(rejectExternalStartIfBusy).toHaveBeenCalled();
    expect(onRequestStartSelection).not.toHaveBeenCalled();
  });

  it('clears selected task or habit when the source item no longer exists', async () => {
    const onSelectionChange = vi.fn();

    renderTargets(createDb(), {
      selection: { type: 'task', taskId: 'missing-task', label: '消失任务' } as FocusSelection,
      onSelectionChange,
    });

    await waitFor(() => expect(onSelectionChange).toHaveBeenCalledWith(null));
  });

  it('consumes and cleans up focus_initial_task / pendingFocusTaskId and focus_initial_habit / pendingFocusHabitId after dbLoaded', async () => {
    const task = createTask({ id: 'init-task-1', title: '跨页启动任务', startDate: '2026-05-01', planDate: '2026-05-01' });
    localStorage.setItem('focus_initial_task', JSON.stringify(task));
    localStorage.setItem('pendingFocusTaskId', task.id);

    const onRequestStartSelection = vi.fn();
    renderTargets(createDb({ tasks: [task] }), { onRequestStartSelection });

    await waitFor(() => {
      expect(onRequestStartSelection).toHaveBeenCalledWith({
        type: 'task',
        taskId: 'init-task-1',
        label: '跨页启动任务',
      });
    });
    expect(localStorage.getItem('focus_initial_task')).toBeNull();
    expect(localStorage.getItem('pendingFocusTaskId')).toBeNull();

    const habit = createHabit({ id: 'init-habit-1', title: '跨页启动习惯', type: 'time' });
    localStorage.setItem('focus_initial_habit', JSON.stringify(habit));
    localStorage.setItem('pendingFocusHabitId', habit.id);

    const onHabitStart = vi.fn();
    renderTargets(createDb({ habits: [habit] }), { onRequestStartSelection: onHabitStart });

    await waitFor(() => {
      expect(onHabitStart).toHaveBeenCalledWith({
        type: 'habit',
        habitId: 'init-habit-1',
        label: '跨页启动习惯',
      });
    });
    expect(localStorage.getItem('focus_initial_habit')).toBeNull();
    expect(localStorage.getItem('pendingFocusHabitId')).toBeNull();
  });

  it('uses formatLogicalDate with settings.schedule.dayStartHour when currentDate is omitted', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-05-28T02:30:00'));

    const logicalYesterdayTask = createTask({
      id: 'task-logical-yesterday',
      title: '凌晨逻辑昨天任务',
      planDate: '2026-05-27',
      startDate: '2026-05-27',
    });
    const naturalTodayTask = createTask({
      id: 'task-natural-today',
      title: '自然日今天任务',
      planDate: '2026-05-28',
      startDate: '2026-05-28',
    });

    const { result } = renderTargets(createDb({
      tasks: [logicalYesterdayTask, naturalTodayTask],
      settings: { schedule: { dayStartHour: 4 } } as DBData['settings'],
    }), { currentDate: undefined });

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(result.current.state.dbLoaded).toBe(true);
    expect(result.current.state.tasks.map((task) => task.title)).toEqual(['凌晨逻辑昨天任务']);
  });

  it('FOC-13: aligns custom-interval habit due dates to logical created day via shared habitSchedule', async () => {
    const customHabit = createHabit({
      id: 'habit-every-2-days',
      title: '隔日复盘',
      frequency: { type: 'custom', interval: 2 },
      createdAt: '2026-04-10T18:00:00',
    });
    const db = createDb({
      habits: [customHabit],
      settings: { schedule: { dayStartHour: 4 } } as DBData['settings'],
    });

    const day0 = renderTargets(db, { currentDate: '2026-04-10' });
    await waitFor(() => expect(day0.result.current.state.dbLoaded).toBe(true));
    expect(day0.result.current.state.habits.map((h) => h.id)).toEqual(['habit-every-2-days']);
    day0.unmount();

    const day1 = renderTargets(db, { currentDate: '2026-04-11' });
    await waitFor(() => expect(day1.result.current.state.dbLoaded).toBe(true));
    expect(day1.result.current.state.habits).toEqual([]);
    day1.unmount();

    const day2 = renderTargets(db, { currentDate: '2026-04-12' });
    await waitFor(() => expect(day2.result.current.state.dbLoaded).toBe(true));
    expect(day2.result.current.state.habits.map((h) => h.id)).toEqual(['habit-every-2-days']);
  });

  it('LM-015: keeps colon-containing task selections intact and resolves valid recurring date suffixes', async () => {
    const colonTask = createTask({ id: 'import:123', title: '外部导入任务' });
    const onSelectionChange = vi.fn();

    const directSelection: FocusSelection = { type: 'task', taskId: 'import:123', label: '外部导入任务' };
    const r1 = renderTargets(createDb({ tasks: [colonTask] }), {
      selection: directSelection,
      onSelectionChange,
    });
    await waitFor(() => expect(r1.result.current.state.dbLoaded).toBe(true));
    expect(onSelectionChange).not.toHaveBeenCalledWith(null);
    r1.unmount();

    const occurrenceSelection: FocusSelection = {
      type: 'task',
      taskId: 'import:123:2026-05-27',
      label: '外部导入任务',
    };
    const r2 = renderTargets(createDb({ tasks: [colonTask] }), {
      selection: occurrenceSelection,
      onSelectionChange,
    });
    await waitFor(() => expect(r2.result.current.state.dbLoaded).toBe(true));
    expect(onSelectionChange).not.toHaveBeenCalledWith(null);
    r2.unmount();
  });

  it('clears archived task selections when idle, skips clearing while session selection is locked, and ignores archived initial task hydration', async () => {
    const archivedTask = createTask({ id: 'archived-task', title: '已归档任务', archived: true });
    const onSelectionChange = vi.fn();

    // 1. 空闲态选中已归档任务 -> 自动清空
    const idleHook = renderTargets(createDb({ tasks: [archivedTask] }), {
      selection: { type: 'task', taskId: 'archived-task', label: '已归档任务' },
      onSelectionChange,
    });
    await waitFor(() => expect(onSelectionChange).toHaveBeenCalledWith(null));
    idleHook.unmount();

    // 2. 计时进行中（isSelectionLocked=true）任务被删/归档 -> 不得清空选区，防止与控制器快照同步形成死循环；结束后立即清空
    onSelectionChange.mockClear();
    const lockedSelection: FocusSelection = { type: 'task', taskId: 'archived-task', label: '已归档任务' };
    getDBMock.mockResolvedValue(createDb({ tasks: [archivedTask] }));
    const { result, rerender, unmount } = renderHook(
      ({ isSelectionLocked }: { isSelectionLocked: boolean }) => useFocusTargets({
        currentDate,
        selection: lockedSelection,
        isSelectionLocked,
        onSelectionChange,
        onRequestStartSelection: vi.fn(),
        rejectExternalStartIfBusy: vi.fn(() => false),
        onOpenTaskDetail: vi.fn(),
      }),
      { initialProps: { isSelectionLocked: true } },
    );
    await waitFor(() => expect(result.current.state.dbLoaded).toBe(true));
    expect(onSelectionChange).not.toHaveBeenCalled();

    rerender({ isSelectionLocked: false });
    await waitFor(() => expect(onSelectionChange).toHaveBeenCalledWith(null));
    unmount();

    // 3. focus_initial_task 指向已归档任务时不得启动
    localStorage.setItem('focus_initial_task', JSON.stringify(archivedTask));
    const onRequestStartSelection = vi.fn();
    const hydrationHook = renderTargets(createDb({ tasks: [archivedTask] }), {
      onRequestStartSelection,
    });
    await waitFor(() => expect(hydrationHook.result.current.state.dbLoaded).toBe(true));
    expect(onRequestStartSelection).not.toHaveBeenCalled();
    hydrationHook.unmount();
  });
});
