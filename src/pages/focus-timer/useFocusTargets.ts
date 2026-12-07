import React from 'react';
import dayjs from 'dayjs';
import { DB_UPDATED_EVENT, getDB } from '../../services/db';
import { upsertHabitRecord } from '../../commands/habits';
import { saveTask, setTaskCompleted } from '../../commands/tasks';
import { getDailyProjectCollections } from '../../services/projectCollections';
import { applyManualProjectStatus, getProjectStatus, isProjectTask } from '../../services/projectRules';
import { resolveTasksForDate } from '../../services/recurringTasks';
import { isRegularTaskVisibleOnDate } from '../../utils/taskDateVisibility';
import { findActiveHabitRecord, isActiveHabit } from '../../utils/syncFilters';
import type { DBData, Habit, HabitRecord, Task } from '../../types';
import type {
  FocusHabitView,
  FocusSelection,
  FocusTargetsActions,
  FocusTargetsState,
  FocusTaskView,
  UseFocusTargetsOptions,
  UseFocusTargetsResult,
} from './types';

type TargetsSnapshot = Pick<DBData, 'tasks' | 'taskOccurrences' | 'habits' | 'habitRecords'>;

const isHabitDueOnDate = (habit: Habit, targetDate: string): boolean => {
  if (!isActiveHabit(habit)) return false;
  const { type, days, interval } = habit.frequency;
  const date = dayjs(targetDate);

  if (type === 'daily') return true;
  if (type === 'weekly') return !days || days.length === 0 ? true : days.includes(date.day());
  if (type === 'monthly') return !days || days.length === 0 ? true : days.includes(date.date());
  if (type === 'custom') {
    if (!interval) return true;
    const created = dayjs(habit.createdAt);
    const diff = date.diff(created, 'day');
    return diff >= 0 && diff % interval === 0;
  }
  return true;
};

const buildTaskTimeLabel = (task: Task): string | undefined => {
  if (task.startTime && task.endTime) return `${task.startTime} - ${task.endTime}`;
  return task.startTime || task.endTime || undefined;
};

const toTaskView = (task: Task, currentDate: string): FocusTaskView => ({
  id: task.id,
  title: task.title,
  timeLabel: buildTaskTimeLabel(task),
  scene: task.scene,
  estimatedMinutes: task.estimatedTime,
  completed: isProjectTask(task)
    ? getProjectStatus(task, currentDate) === 'completed'
    : task.status === 'completed',
  sourceTask: task,
});

const toHabitView = (
  habit: Habit,
  habitRecords: HabitRecord[],
  currentDate: string,
): FocusHabitView => {
  const record = findActiveHabitRecord(habitRecords, habit.id, currentDate);
  const currentValue = record?.value ?? 0;
  return {
    id: habit.id,
    title: habit.title,
    type: habit.type,
    unit: habit.unit,
    goal: habit.goal,
    currentValue,
    completed: Boolean(record?.completed) || currentValue >= habit.goal,
    sourceHabit: habit,
  };
};

const resolveTodayTasks = (
  snapshot: Pick<TargetsSnapshot, 'tasks' | 'taskOccurrences'>,
  currentDate: string,
): Task[] => {
  const regularTasks = [
    ...snapshot.tasks.filter(
      (task) =>
        task.dateMode !== 'recurring'
        && isRegularTaskVisibleOnDate(task, currentDate),
    ),
    ...resolveTasksForDate(snapshot, currentDate),
  ];
  const projects = getDailyProjectCollections(snapshot.tasks, currentDate);
  return [...regularTasks, ...projects];
};

const selectionFromTask = (task: Task): Exclude<FocusSelection, null> => ({
  type: 'task',
  taskId: task.id,
  label: task.title,
});

const selectionFromHabit = (habit: Habit): Exclude<FocusSelection, null> => ({
  type: 'habit',
  habitId: habit.id,
  label: habit.title,
});

export const useFocusTargets = ({
  currentDate,
  selection,
  onSelectionChange,
  onRequestStartSelection,
  rejectExternalStartIfBusy,
  onOpenTaskDetail,
}: UseFocusTargetsOptions): UseFocusTargetsResult => {
  const [tasks, setTasks] = React.useState<Task[]>([]);
  const [taskOccurrences, setTaskOccurrences] = React.useState<NonNullable<DBData['taskOccurrences']>>([]);
  const [habits, setHabits] = React.useState<Habit[]>([]);
  const [habitRecords, setHabitRecords] = React.useState<HabitRecord[]>([]);
  const [activeTab, setActiveTab] = React.useState<'tasks' | 'habits'>('tasks');
  const [dbLoaded, setDbLoaded] = React.useState(false);

  const refreshTargets = React.useCallback(async () => {
    const dbData = await getDB();
    setTasks(dbData.tasks || []);
    setTaskOccurrences(dbData.taskOccurrences || []);
    setHabits(dbData.habits || []);
    setHabitRecords(dbData.habitRecords || []);
    setDbLoaded(true);
  }, []);

  React.useEffect(() => {
    void refreshTargets();
  }, [refreshTargets]);

  React.useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent).detail as { key?: keyof DBData; value?: unknown } | undefined;
      if (!detail?.key) return;

      if (detail.key === 'tasks' && Array.isArray(detail.value)) {
        setTasks(detail.value as Task[]);
      }
      if (detail.key === 'taskOccurrences' && Array.isArray(detail.value)) {
        setTaskOccurrences(detail.value as NonNullable<DBData['taskOccurrences']>);
      }
      if (detail.key === 'habits' && Array.isArray(detail.value)) {
        setHabits(detail.value as Habit[]);
      }
      if (detail.key === 'habitRecords' && Array.isArray(detail.value)) {
        setHabitRecords(detail.value as HabitRecord[]);
      }
    };

    window.addEventListener(DB_UPDATED_EVENT, handler);
    return () => window.removeEventListener(DB_UPDATED_EVENT, handler);
  }, []);

  const todayTasks = React.useMemo(
    () => resolveTodayTasks({ tasks, taskOccurrences }, currentDate).map((task) => toTaskView(task, currentDate)),
    [currentDate, taskOccurrences, tasks],
  );

  const todayHabits = React.useMemo(
    () =>
      habits
        .filter((habit) => isHabitDueOnDate(habit, currentDate))
        .map((habit) => toHabitView(habit, habitRecords, currentDate)),
    [currentDate, habitRecords, habits],
  );

  React.useEffect(() => {
    if (!dbLoaded || !selection) return;

    // 选区清理只针对「来源条目已不存在 / 已删除」；非今日但仍在库中的任务允许
    // 经左栏「显示全部未完成任务」范围继续作为专注目标（原型 rail 范围切换）。
    if (selection.type === 'task') {
      const sourceTask = tasks.find((task) => task.id === selection.taskId);
      if (!sourceTask || sourceTask.deletedAt) {
        onSelectionChange(null);
      }
    }
    if (selection.type === 'habit') {
      const sourceHabit = habits.find((habit) => habit.id === selection.habitId);
      if (!sourceHabit || sourceHabit.archived) {
        onSelectionChange(null);
      }
    }
  }, [dbLoaded, habits, onSelectionChange, selection, tasks]);

  const requestStartSelection = React.useCallback((nextSelection: Exclude<FocusSelection, null>) => {
    if (rejectExternalStartIfBusy()) return;
    onSelectionChange(nextSelection);
    onRequestStartSelection(nextSelection);
  }, [onRequestStartSelection, onSelectionChange, rejectExternalStartIfBusy]);

  const persistHabitValue = React.useCallback(async (habit: FocusHabitView, value: number) => {
    const existing = findActiveHabitRecord(habitRecords, habit.id, currentDate);
    const result = await upsertHabitRecord({
      id: existing?.id,
      habitId: habit.id,
      date: currentDate,
      value,
    });
    setHabitRecords(result.records);
  }, [currentDate, habitRecords]);

  const actions = React.useMemo<FocusTargetsActions>(() => ({
    setActiveTab,
    completeTask: async (taskView) => {
      const task = taskView.sourceTask;
      if (isProjectTask(task)) {
        const nextStatus = getProjectStatus(task, currentDate) === 'completed' ? 'in_progress' : 'completed';
        const result = await saveTask(applyManualProjectStatus(task, nextStatus, currentDate));
        setTasks(result.tasks);
        return;
      }

      const result = await setTaskCompleted(task.id, !taskView.completed);
      if (!result.task) {
        await refreshTargets();
        return;
      }
      if (result.task && !result.task.occurrenceMeta) {
        setTasks((previous) => previous.map((item) => (item.id === result.task?.id ? result.task : item)));
      }
    },
    openTaskDetail: (taskView) => onOpenTaskDetail(taskView.sourceTask),
    startTaskFocus: (taskView) => requestStartSelection(selectionFromTask(taskView.sourceTask)),
    toggleBooleanHabit: async (habitView) => {
      const nextValue = habitView.completed ? 0 : Math.max(1, habitView.goal || 1);
      await persistHabitValue(habitView, nextValue);
    },
    incrementCountHabit: async (habitView) => {
      await persistHabitValue(habitView, habitView.currentValue + 1);
    },
    startHabitFocus: (habitView) => requestStartSelection(selectionFromHabit(habitView.sourceHabit)),
  }), [currentDate, onOpenTaskDetail, persistHabitValue, refreshTargets, requestStartSelection]);

  React.useEffect(() => {
    const handleStartFocusTask = (event: Event) => {
      const task = (event as CustomEvent).detail as Task | undefined;
      if (!task) return;
      requestStartSelection(selectionFromTask(task));
      localStorage.removeItem('focus_initial_task');
    };

    const handleStartFocusHabit = (event: Event) => {
      const habit = (event as CustomEvent).detail as Habit | undefined;
      if (!habit) return;
      requestStartSelection(selectionFromHabit(habit));
      localStorage.removeItem('focus_initial_habit');
    };

    window.addEventListener('focus-timer-start-task', handleStartFocusTask);
    window.addEventListener('focus-timer-start-habit', handleStartFocusHabit);

    return () => {
      window.removeEventListener('focus-timer-start-task', handleStartFocusTask);
      window.removeEventListener('focus-timer-start-habit', handleStartFocusHabit);
    };
  }, [requestStartSelection]);

  React.useEffect(() => {
    if (!dbLoaded) return;

    const pendingTaskId = localStorage.getItem('pendingFocusTaskId');
    if (pendingTaskId) {
      const task = todayTasks.find((item) => item.id === pendingTaskId || item.sourceTask.id === pendingTaskId);
      if (task) {
        requestStartSelection(selectionFromTask(task.sourceTask));
        localStorage.removeItem('pendingFocusTaskId');
      }
    }

    const pendingHabitId = localStorage.getItem('pendingFocusHabitId');
    if (pendingHabitId) {
      const habit = todayHabits.find((item) => item.id === pendingHabitId);
      if (habit) {
        requestStartSelection(selectionFromHabit(habit.sourceHabit));
        localStorage.removeItem('pendingFocusHabitId');
      }
    }
  }, [dbLoaded, requestStartSelection, todayHabits, todayTasks]);

  const state = React.useMemo<FocusTargetsState>(() => ({
    tasks: todayTasks,
    habits: todayHabits,
    activeTab,
    dbLoaded,
  }), [activeTab, dbLoaded, todayHabits, todayTasks]);

  return {
    state,
    actions,
    refreshTargets,
    raw: {
      tasks,
      habits,
      habitRecords,
    },
  };
};
