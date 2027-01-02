import React from 'react';
import { DB_UPDATED_EVENT, getDB } from '../../services/db';
import { incrementHabitRecord, upsertHabitRecord } from '../../commands/habits';
import { resolveFocusTaskTargetId } from '../../commands/focus';
import { setTaskCompleted } from '../../commands/tasks';
import { setProjectTaskStatus } from '../../commands/taskProgress';
import { getDailyProjectCollections } from '../../services/projectCollections';
import { getProjectStatus, isProjectTask } from '../../services/projectRules';
import { resolveTasksForDate } from '../../services/recurringTasks';
import { isHabitDueOnDate } from '../../utils/habitSchedule';
import { isRegularTaskVisibleOnDate } from '../../utils/taskDateVisibility';
import { findActiveHabitRecord, isActiveHabit } from '../../utils/syncFilters';
import { formatLogicalDate } from '../../utils/logicalDate';
import { mergeSettings } from '../../shared/settings';
import { toAppUserFriendlyError } from '../../shared/userFacingErrors';
import type { AppSettings, DBData, Habit, HabitRecord, Task } from '../../types';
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

const buildTaskTimeLabel = (task: Task): string | undefined => {
  if (task.startTime && task.endTime) return `${task.startTime} - ${task.endTime}`;
  return task.startTime || task.endTime || undefined;
};

const toTaskView = (task: Task, currentDate: string, dayStartHour = 0): FocusTaskView => ({
  id: task.id,
  title: task.title,
  timeLabel: buildTaskTimeLabel(task),
  scene: task.scene,
  estimatedMinutes: task.estimatedTime,
  color: task.color,
  completed: isProjectTask(task)
    ? getProjectStatus(task, currentDate, dayStartHour) === 'completed'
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
  startOfWeek: 0 | 1 = 1,
): Task[] => {
  const regularTasks = [
    ...snapshot.tasks.filter(
      (task) =>
        task.dateMode !== 'recurring'
        && isRegularTaskVisibleOnDate(task, currentDate),
    ),
    ...resolveTasksForDate(snapshot, currentDate, { startOfWeek }),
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

const safeStorageGetItem = (key: string): string | null => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};

const safeStorageRemoveItem = (key: string): void => {
  try {
    localStorage.removeItem(key);
  } catch {
    // 忽略存储受限环境异常
  }
};

const parseStoredJson = <T extends { id?: unknown; title?: unknown }>(raw: string | null): T | null => {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as T | null;
    if (parsed && typeof parsed === 'object' && typeof parsed.id === 'string' && typeof parsed.title === 'string') {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
};

export const useFocusTargets = ({
  currentDate,
  bridgeHydrated = true,
  isSelectionLocked = false,
  selection,
  onSelectionChange,
  onRequestStartSelection,
  rejectExternalStartIfBusy,
  onOpenTaskDetail,
  onError,
}: UseFocusTargetsOptions): UseFocusTargetsResult => {
  const [tasks, setTasks] = React.useState<Task[]>([]);
  const [taskOccurrences, setTaskOccurrences] = React.useState<NonNullable<DBData['taskOccurrences']>>([]);
  const [habits, setHabits] = React.useState<Habit[]>([]);
  const [habitRecords, setHabitRecords] = React.useState<HabitRecord[]>([]);
  const [dayStartHour, setDayStartHour] = React.useState<number>(0);
  const [startOfWeek, setStartOfWeek] = React.useState<0 | 1>(1);
  const [activeTab, setActiveTab] = React.useState<'tasks' | 'habits'>('tasks');
  const [dbLoaded, setDbLoaded] = React.useState(false);

  const resolvedDate = currentDate ?? formatLogicalDate(new Date(), dayStartHour);

  const mountedRef = React.useRef(true);
  const onErrorRef = React.useRef(onError);
  React.useEffect(() => {
    onErrorRef.current = onError;
  }, [onError]);
  const tasksSeqRef = React.useRef(0);
  const occSeqRef = React.useRef(0);
  const habitsSeqRef = React.useRef(0);
  const habitRecordsSeqRef = React.useRef(0);
  const settingsSeqRef = React.useRef(0);

  React.useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const refreshTargets = React.useCallback(async () => {
    const tasksSeq = ++tasksSeqRef.current;
    const occSeq = ++occSeqRef.current;
    const habitsSeq = ++habitsSeqRef.current;
    const habitRecordsSeq = ++habitRecordsSeqRef.current;
    const settingsSeq = ++settingsSeqRef.current;
    try {
      const dbData = await getDB();
      if (!mountedRef.current) return;
      if (tasksSeq === tasksSeqRef.current) setTasks(dbData.tasks || []);
      if (occSeq === occSeqRef.current) setTaskOccurrences(dbData.taskOccurrences || []);
      if (habitsSeq === habitsSeqRef.current) setHabits(dbData.habits || []);
      if (habitRecordsSeq === habitRecordsSeqRef.current) setHabitRecords(dbData.habitRecords || []);
      if (settingsSeq === settingsSeqRef.current) {
        setDayStartHour(dbData.settings?.schedule?.dayStartHour ?? 0);
        setStartOfWeek(dbData.settings?.schedule?.startOfWeek === 0 ? 0 : 1);
      }
      setDbLoaded(true);
    } catch (error) {
      if (mountedRef.current) {
        console.error('Failed to refresh focus targets:', error);
        onErrorRef.current?.(toAppUserFriendlyError(error, '加载专注目标失败，请重试'));
      }
    }
  }, []);

  React.useEffect(() => {
    void refreshTargets();
  }, [refreshTargets]);

  React.useEffect(() => {
    const applyDbUpdate = (key?: keyof DBData | 'all', value?: unknown) => {
      if (!key || key === 'all') {
        void refreshTargets();
        return;
      }
      if (key === 'tasks') {
        if (Array.isArray(value)) {
          tasksSeqRef.current += 1;
          setTasks(value as Task[]);
        } else {
          void refreshTargets();
        }
      }
      if (key === 'taskOccurrences') {
        if (Array.isArray(value)) {
          occSeqRef.current += 1;
          setTaskOccurrences(value as NonNullable<DBData['taskOccurrences']>);
        } else {
          void refreshTargets();
        }
      }
      if (key === 'habits') {
        if (Array.isArray(value)) {
          habitsSeqRef.current += 1;
          setHabits(value as Habit[]);
        } else {
          void refreshTargets();
        }
      }
      if (key === 'habitRecords') {
        if (Array.isArray(value)) {
          habitRecordsSeqRef.current += 1;
          setHabitRecords(value as HabitRecord[]);
        } else {
          void refreshTargets();
        }
      }
      if (key === 'settings') {
        if (value && typeof value === 'object' && !Array.isArray(value)) {
          const nextSettings = value as AppSettings;
          settingsSeqRef.current += 1;
          setDayStartHour(nextSettings.schedule?.dayStartHour ?? 0);
          setStartOfWeek(nextSettings.schedule?.startOfWeek === 0 ? 0 : 1);
        } else if (value === undefined) {
          const defaults = mergeSettings();
          settingsSeqRef.current += 1;
          setDayStartHour(defaults.schedule?.dayStartHour ?? 0);
          setStartOfWeek(defaults.schedule?.startOfWeek === 0 ? 0 : 1);
        } else {
          void refreshTargets();
        }
      }
    };

    const handler = (event: Event) => {
      const detail = (event as CustomEvent).detail as { key?: keyof DBData | 'all'; value?: unknown } | undefined;
      applyDbUpdate(detail?.key, detail?.value);
    };

    window.addEventListener(DB_UPDATED_EVENT, handler);

    return () => {
      window.removeEventListener(DB_UPDATED_EVENT, handler);
    };
  }, [refreshTargets]);

  const todayTasks = React.useMemo(
    () => resolveTodayTasks({ tasks, taskOccurrences }, resolvedDate, startOfWeek).map((task) => toTaskView(task, resolvedDate, dayStartHour)),
    [dayStartHour, resolvedDate, startOfWeek, taskOccurrences, tasks],
  );

  const todayHabits = React.useMemo(
    () =>
      habits
        .filter((habit) => isHabitDueOnDate(habit, resolvedDate, dayStartHour))
        .map((habit) => toHabitView(habit, habitRecords, resolvedDate)),
    [dayStartHour, habitRecords, habits, resolvedDate],
  );

  React.useEffect(() => {
    if (!dbLoaded || !selection || isSelectionLocked) return;

    // 选区清理只针对「来源条目已不存在 / 已删除 / 已归档」；非今日但仍在库中的任务允许
    // 经左栏「显示全部未完成任务」范围继续作为专注目标（原型 rail 范围切换）。
    if (selection.type === 'task') {
      if (selection.taskId.startsWith('course-focus-')) {
        // 课程复习目标使用虚拟 ID，不在 tasks 集合内，跳过原始任务校验。
      } else {
        const taskMap = new Map(tasks.map((task) => [task.id, task]));
        const resolvedTaskId = resolveFocusTaskTargetId(selection.taskId, taskMap);
        const sourceTask = resolvedTaskId ? taskMap.get(resolvedTaskId) : undefined;
        if (!sourceTask || sourceTask.deletedAt || sourceTask.archived) {
          onSelectionChange(null);
        }
      }
    }
    if (selection.type === 'habit') {
      const sourceHabit = habits.find((habit) => habit.id === selection.habitId);
      if (!sourceHabit || sourceHabit.archived || sourceHabit.deletedAt) {
        onSelectionChange(null);
      }
    }
  }, [dbLoaded, habits, isSelectionLocked, onSelectionChange, selection, tasks]);

  const requestStartSelection = React.useCallback((nextSelection: Exclude<FocusSelection, null>) => {
    if (rejectExternalStartIfBusy()) return;
    onSelectionChange(nextSelection);
    onRequestStartSelection(nextSelection);
  }, [onRequestStartSelection, onSelectionChange, rejectExternalStartIfBusy]);

  const pendingTaskIdsRef = React.useRef<Set<string>>(new Set());
  const pendingBooleanHabitIdsRef = React.useRef<Set<string>>(new Set());
  const pendingHabitIncrementCountRef = React.useRef<Map<string, number>>(new Map());
  const habitRecordsRef = React.useRef<HabitRecord[]>(habitRecords);
  React.useEffect(() => {
    habitRecordsRef.current = habitRecords;
  }, [habitRecords]);

  const persistHabitValue = React.useCallback(async (habit: FocusHabitView, value: number) => {
    const existing = findActiveHabitRecord(habitRecordsRef.current, habit.id, resolvedDate);
    const result = await upsertHabitRecord({
      id: existing?.id,
      habitId: habit.id,
      date: resolvedDate,
      value,
    });
    if (!mountedRef.current) return;
    habitRecordsSeqRef.current += 1;
    habitRecordsRef.current = result.records;
    setHabitRecords(result.records);
  }, [resolvedDate]);

  const actions = React.useMemo<FocusTargetsActions>(() => ({
    setActiveTab,
    completeTask: async (taskView) => {
      const task = taskView.sourceTask;
      if (pendingTaskIdsRef.current.has(task.id)) return;
      pendingTaskIdsRef.current.add(task.id);
      try {
        if (isProjectTask(task)) {
          const nextStatus = getProjectStatus(task, resolvedDate, dayStartHour) === 'completed' ? 'in_progress' : 'completed';
          const result = await setProjectTaskStatus({
            taskId: task.id,
            date: resolvedDate,
            status: nextStatus,
          });
          if (result.tasks && mountedRef.current) {
            tasksSeqRef.current += 1;
            setTasks(result.tasks);
          }
          return;
        }

        const result = await setTaskCompleted(task.id, !taskView.completed);
        if (!mountedRef.current) return;
        if (!result.task) {
          await refreshTargets();
          return;
        }
        if (result.task && !result.task.occurrenceMeta) {
          tasksSeqRef.current += 1;
          setTasks((previous) => previous.map((item) => (item.id === result.task?.id ? result.task : item)));
        }
      } catch (error) {
        console.error('Failed to update focus task status:', error);
        if (mountedRef.current) {
          onErrorRef.current?.(toAppUserFriendlyError(error, '更新任务状态失败，请重试'));
        }
      } finally {
        pendingTaskIdsRef.current.delete(task.id);
      }
    },
    openTaskDetail: (taskView) => onOpenTaskDetail(taskView.sourceTask),
    startTaskFocus: (taskView) => requestStartSelection(selectionFromTask(taskView.sourceTask)),
    toggleBooleanHabit: async (habitView) => {
      if (pendingBooleanHabitIdsRef.current.has(habitView.id)) return;
      pendingBooleanHabitIdsRef.current.add(habitView.id);
      try {
        const nextValue = habitView.completed ? 0 : Math.max(1, habitView.goal || 1);
        await persistHabitValue(habitView, nextValue);
      } catch (error) {
        console.error('Failed to toggle focus habit:', error);
        if (mountedRef.current) {
          onErrorRef.current?.(toAppUserFriendlyError(error, '更新习惯打卡失败，请重试'));
        }
      } finally {
        pendingBooleanHabitIdsRef.current.delete(habitView.id);
      }
    },
    incrementCountHabit: async (habitView) => {
      const pendingKey = `${habitView.id}::${resolvedDate}`;
      const optimisticId = `optimistic-${habitView.id}-${resolvedDate}`;
      const goal = Math.max(1, habitView.goal || 1);
      pendingHabitIncrementCountRef.current.set(
        pendingKey,
        (pendingHabitIncrementCountRef.current.get(pendingKey) ?? 0) + 1,
      );
      habitRecordsSeqRef.current += 1;
      setHabitRecords((prev) => {
        const existing = findActiveHabitRecord(prev, habitView.id, resolvedDate);
        const optimisticValue = (existing?.value ?? habitView.currentValue) + 1;
        const completed = optimisticValue >= goal;
        const next = existing
          ? prev.map((item) => (item.id === existing.id ? { ...item, value: optimisticValue, completed } : item))
          : [
              ...prev,
              {
                id: optimisticId,
                habitId: habitView.id,
                date: resolvedDate,
                value: optimisticValue,
                completed,
                createdAt: new Date().toISOString(),
                updatedAt: new Date().toISOString(),
                deletedAt: null,
              },
            ];
        habitRecordsRef.current = next;
        return next;
      });
      try {
        const result = await incrementHabitRecord({
          habitId: habitView.id,
          date: resolvedDate,
          delta: 1,
        });
        const remainingPending = Math.max(
          0,
          (pendingHabitIncrementCountRef.current.get(pendingKey) ?? 1) - 1,
        );
        if (remainingPending === 0) {
          pendingHabitIncrementCountRef.current.delete(pendingKey);
          if (!mountedRef.current) return;
          habitRecordsSeqRef.current += 1;
          habitRecordsRef.current = result.records;
          setHabitRecords(result.records);
        } else {
          pendingHabitIncrementCountRef.current.set(pendingKey, remainingPending);
          if (!mountedRef.current) return;
          const merged = (() => {
            const existing = findActiveHabitRecord(result.records, habitView.id, resolvedDate);
            const mergedValue = (existing?.value ?? habitView.currentValue) + remainingPending;
            const completed = mergedValue >= goal;
            return existing
              ? result.records.map((item) =>
                  item.id === existing.id ? { ...item, value: mergedValue, completed } : item,
                )
              : [
                  ...result.records,
                  {
                    id: optimisticId,
                    habitId: habitView.id,
                    date: resolvedDate,
                    value: mergedValue,
                    completed,
                    createdAt: new Date().toISOString(),
                    updatedAt: new Date().toISOString(),
                    deletedAt: null,
                  },
                ];
          })();
          habitRecordsSeqRef.current += 1;
          habitRecordsRef.current = merged;
          setHabitRecords(merged);
        }
      } catch (error) {
        const remainingPending = Math.max(
          0,
          (pendingHabitIncrementCountRef.current.get(pendingKey) ?? 1) - 1,
        );
        if (remainingPending === 0) {
          pendingHabitIncrementCountRef.current.delete(pendingKey);
        } else {
          pendingHabitIncrementCountRef.current.set(pendingKey, remainingPending);
        }
        if (mountedRef.current) {
          habitRecordsSeqRef.current += 1;
          setHabitRecords((prev) => {
            const existing = findActiveHabitRecord(prev, habitView.id, resolvedDate);
            if (!existing) {
              return prev;
            }
            const revertedValue = Math.max(0, existing.value - 1);
            const next = existing.id === optimisticId && revertedValue === 0
              ? prev.filter((item) => item.id !== optimisticId)
              : prev.map((item) =>
                  item.id === existing.id
                    ? { ...item, value: revertedValue, completed: revertedValue >= goal }
                    : item,
                );
            habitRecordsRef.current = next;
            return next;
          });
          if (remainingPending === 0) {
            void refreshTargets();
          }
          onErrorRef.current?.(toAppUserFriendlyError(error, '习惯打卡累加失败，请重试'));
        }
        console.error('Failed to increment focus habit:', error);
      }
    },
    startHabitFocus: (habitView) => requestStartSelection(selectionFromHabit(habitView.sourceHabit)),
  }), [dayStartHour, onOpenTaskDetail, persistHabitValue, refreshTargets, requestStartSelection, resolvedDate]);

  React.useEffect(() => {
    const handleStartFocusTask = (event: Event) => {
      const task = (event as CustomEvent).detail as Task | undefined;
      if (!task || task.deletedAt || task.archived) return;
      requestStartSelection(selectionFromTask(task));
      safeStorageRemoveItem('focus_initial_task');
      safeStorageRemoveItem('pendingFocusTaskId');
    };

    const handleStartFocusHabit = (event: Event) => {
      const habit = (event as CustomEvent).detail as Habit | undefined;
      if (!habit || !isActiveHabit(habit)) return;
      requestStartSelection(selectionFromHabit(habit));
      safeStorageRemoveItem('focus_initial_habit');
      safeStorageRemoveItem('pendingFocusHabitId');
    };

    window.addEventListener('focus-timer-start-task', handleStartFocusTask);
    window.addEventListener('focus-timer-start-habit', handleStartFocusHabit);

    return () => {
      window.removeEventListener('focus-timer-start-task', handleStartFocusTask);
      window.removeEventListener('focus-timer-start-habit', handleStartFocusHabit);
    };
  }, [requestStartSelection]);

  React.useEffect(() => {
    if (!dbLoaded || !bridgeHydrated) return;

    const rawInitialTask = safeStorageGetItem('focus_initial_task');
    const pendingTaskId = safeStorageGetItem('pendingFocusTaskId');
    if (rawInitialTask || pendingTaskId) {
      const parsedTask = parseStoredJson<Task>(rawInitialTask);
      const targetTaskId = pendingTaskId || parsedTask?.id || (rawInitialTask && !rawInitialTask.trim().startsWith('{') ? rawInitialTask : null);
      const taskMap = new Map(tasks.map((item) => [item.id, item]));
      const resolvedTargetTaskId = targetTaskId ? resolveFocusTaskTargetId(targetTaskId, taskMap) : null;
      const dbTargetTask = resolvedTargetTaskId ? taskMap.get(resolvedTargetTaskId) : undefined;
      const isTaskInactiveInDb = Boolean(dbTargetTask && (dbTargetTask.deletedAt || dbTargetTask.archived));
      const matchedTask = (
        (targetTaskId
          ? todayTasks.find((item) => item.id === targetTaskId || item.sourceTask.id === targetTaskId)?.sourceTask
          : undefined)
        ?? (targetTaskId
          ? tasks.find((item) => !item.deletedAt && !item.archived && item.id === targetTaskId)
          : undefined)
        ?? (!isTaskInactiveInDb && parsedTask && !parsedTask.deletedAt && !parsedTask.archived ? parsedTask : undefined)
      );

      safeStorageRemoveItem('focus_initial_task');
      safeStorageRemoveItem('pendingFocusTaskId');
      if (matchedTask) {
        safeStorageRemoveItem('focus_initial_habit');
        safeStorageRemoveItem('pendingFocusHabitId');
        requestStartSelection(selectionFromTask(matchedTask));
        return;
      }
    }

    const rawInitialHabit = safeStorageGetItem('focus_initial_habit');
    const pendingHabitId = safeStorageGetItem('pendingFocusHabitId');
    if (rawInitialHabit || pendingHabitId) {
      const parsedHabit = parseStoredJson<Habit>(rawInitialHabit);
      const targetHabitId = pendingHabitId || parsedHabit?.id || (rawInitialHabit && !rawInitialHabit.trim().startsWith('{') ? rawInitialHabit : null);
      const dbTargetHabit = targetHabitId ? habits.find((item) => item.id === targetHabitId) : undefined;
      const isHabitInactiveInDb = Boolean(dbTargetHabit && !isActiveHabit(dbTargetHabit));
      const matchedHabit = (
        (targetHabitId
          ? todayHabits.find((item) => item.id === targetHabitId)?.sourceHabit
          : undefined)
        ?? (targetHabitId
          ? habits.find((item) => isActiveHabit(item) && item.id === targetHabitId)
          : undefined)
        ?? (!isHabitInactiveInDb && parsedHabit && isActiveHabit(parsedHabit) ? parsedHabit : undefined)
      );

      safeStorageRemoveItem('focus_initial_habit');
      safeStorageRemoveItem('pendingFocusHabitId');
      if (matchedHabit) {
        requestStartSelection(selectionFromHabit(matchedHabit));
      }
    }
  }, [bridgeHydrated, dbLoaded, habits, requestStartSelection, tasks, todayHabits, todayTasks]);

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
