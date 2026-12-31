import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { App, message as staticMessage } from 'antd';
import dayjs from 'dayjs';
import 'dayjs/locale/zh-cn';
import localeData from 'dayjs/plugin/localeData';
import { v4 as uuidv4 } from 'uuid';
import type { Task } from '../types';
import { saveTask } from '../commands/tasks';
import { sanitizeTaskTitle } from '../shared/taskTitle';
import type {
  AIAssistantLaunchRequest,
  AIAssistantTaskManagerSourceState,
  AIAssistantTaskManagerView,
} from '../types/ai';
import { resolveRecurringOccurrenceTask } from '../services/recurringTasks';
import { isProjectTask } from '../services/projectRules';
import { useTaskManagerData } from './task-manager/hooks/useTaskManagerData';
import { useTaskManagerViewState } from './task-manager/hooks/useTaskManagerViewState';
import { useTaskManagerDerivedData } from './task-manager/hooks/useTaskManagerDerivedData';
import { useTaskManagerActions } from './task-manager/hooks/useTaskManagerActions';
import TaskManagerScene from './task-manager/TaskManagerScene';
import { buildTaskManagerAIAssistantLaunchRequest } from './task-manager/taskManagerAIContext';

dayjs.extend(localeData);
dayjs.locale('zh-cn');

const TaskEditModal = lazy(() => import('../components/TaskEditModal'));
const RecycleBinModal = lazy(() => import('../components/RecycleBinModal'));

const dialogFallback = null;

interface TaskManagerProps {
  onOpenAIAssistant?: (request: AIAssistantLaunchRequest) => void;
  initialSelectedTaskId?: string;
  onInitialSelectedTaskConsumed?: () => void;
  restoreState?: AIAssistantTaskManagerSourceState | null;
  onRestoreStateApplied?: () => void;
  onAIContextStateChange?: (ctx: {
    activeView: AIAssistantTaskManagerView;
    activeDate: string;
    contextSummary: string;
  } | null) => void;
}

const TaskManager: React.FC<TaskManagerProps> = ({
  onOpenAIAssistant,
  initialSelectedTaskId,
  onInitialSelectedTaskConsumed,
  restoreState,
  onRestoreStateApplied,
  onAIContextStateChange,
}) => {
  const { message } = App.useApp();
  const [isTaskEditModalVisible, setIsTaskEditModalVisible] = useState(false);
  const [hasOpenedTaskEditModal, setHasOpenedTaskEditModal] = useState(false);
  const [isRecycleBinVisible, setIsRecycleBinVisible] = useState(false);
  const [hasOpenedRecycleBinModal, setHasOpenedRecycleBinModal] = useState(false);
  const [editingTask, setEditingTask] = useState<Task | null>(null);
  const [recentlyCreatedTaskId, setRecentlyCreatedTaskId] = useState<string | null>(null);
  const highlightTimerRef = useRef<number | null>(null);
  const [selectedTarget, setSelectedTarget] = useState<{
    id: string;
    occurrenceMeta?: Task['occurrenceMeta'];
  } | null>(null);

  useEffect(() => () => {
    if (highlightTimerRef.current !== null) {
      window.clearTimeout(highlightTimerRef.current);
    }
  }, []);
  const handleLoadError = useCallback(() => {
    if (typeof message?.error === 'function') {
      message.error('加载任务失败');
    } else {
      staticMessage.error('加载任务失败');
    }
  }, [message]);

  const data = useTaskManagerData({
    isTaskEditModalVisible,
    onLoadError: handleLoadError,
  });
  const dayStartHour = data.settings?.schedule?.dayStartHour;
  const startOfWeek = data.settings?.schedule?.startOfWeek;
  const viewState = useTaskManagerViewState({
    restoreState,
    onRestoreStateApplied,
    dayStartHour,
  });
  const derived = useTaskManagerDerivedData({
    tasks: data.tasks,
    taskOccurrences: data.taskOccurrences,
    viewState,
    dayStartHour,
    startOfWeek,
  });
  const {
    objectTypeFilter,
    projectKindFilter,
    projectStatusFilter,
    setObjectTypeFilter,
    setProjectKindFilter,
    setProjectStatusFilter,
  } = viewState;
  const prevHasProjectTasksRef = useRef<boolean | null>(null);
  useEffect(() => {
    if (data.loading) {
      return;
    }
    const hadProjects = prevHasProjectTasksRef.current;
    prevHasProjectTasksRef.current = derived.hasProjectTasks;
    if (!derived.hasProjectTasks) {
      if (hadProjects === true && objectTypeFilter === 'project') {
        setObjectTypeFilter('all');
      }
      if (projectKindFilter !== null) {
        setProjectKindFilter(null);
      }
      if (projectStatusFilter !== null) {
        setProjectStatusFilter(null);
      }
    }
  }, [
    data.loading,
    derived.hasProjectTasks,
    objectTypeFilter,
    projectKindFilter,
    projectStatusFilter,
    setObjectTypeFilter,
    setProjectKindFilter,
    setProjectStatusFilter,
  ]);
  const handleDeleteSuccess = useCallback((deletedTask: Task) => {
    const isOccurrence = deletedTask.occurrenceMeta?.source === 'resolved-recurring-occurrence';
    const text = isOccurrence ? '已跳过此次重复日程' : '任务已移至回收站';
    if (typeof message?.success === 'function') {
      message.success(text);
    } else {
      staticMessage.success(text);
    }
  }, [message]);
  const handleActionWarning = useCallback((text: string) => {
    if (typeof message?.warning === 'function') {
      message.warning(text);
    } else {
      staticMessage.warning(text);
    }
  }, [message]);
  const handleActionError = useCallback((text: string) => {
    if (typeof message?.error === 'function') {
      message.error(text);
    } else {
      staticMessage.error(text);
    }
  }, [message]);
  const { fetchTasks } = data;
  const handleSilentRefresh = useCallback(() => fetchTasks({ silent: true }), [fetchTasks]);
  const actions = useTaskManagerActions({
    tasks: data.tasks,
    lookupTasks: derived.filteredTasks,
    setTasks: data.setTasks,
    kanbanGroupBy: viewState.kanbanGroupBy,
    logicalDate: viewState.logicalDate,
    dayStartHour,
    onDeleteSuccess: handleDeleteSuccess,
    onWarning: handleActionWarning,
    onError: handleActionError,
    onRefreshData: handleSilentRefresh,
  });

  useEffect(() => {
    const handleOpenDetail = (event: Event) => {
      const task = (event as CustomEvent<Task>).detail;
      if (task) {
        setSelectedTarget({
          id: task.id,
          occurrenceMeta: task.occurrenceMeta,
        });
      }
    };

    window.addEventListener('open-task-detail', handleOpenDetail);
    return () => window.removeEventListener('open-task-detail', handleOpenDetail);
  }, []);

  useEffect(() => {
    if (!initialSelectedTaskId || data.loading) {
      return;
    }
    const target = data.tasks.find((task) => task.id === initialSelectedTaskId && !task.deletedAt);
    if (target) {
      setSelectedTarget({
        id: target.id,
        occurrenceMeta: target.occurrenceMeta,
      });
    }
    onInitialSelectedTaskConsumed?.();
  }, [data.loading, data.tasks, initialSelectedTaskId, onInitialSelectedTaskConsumed]);

  const selectedTask = useMemo(() => {
    if (!selectedTarget) {
      return null;
    }

    if (selectedTarget.occurrenceMeta) {
      return resolveRecurringOccurrenceTask(
        {
          tasks: data.tasks,
          taskOccurrences: data.taskOccurrences,
        },
        selectedTarget.occurrenceMeta.taskId,
        selectedTarget.occurrenceMeta.occurrenceDate,
        { startOfWeek },
      ) ?? null;
    }

    const updated = data.tasks.find((task) => task.id === selectedTarget.id);
    if (!updated || updated.deletedAt) {
      return null;
    }

    return updated;
  }, [data.taskOccurrences, data.tasks, selectedTarget, startOfWeek]);

  const handleAdd = useCallback(() => {
    setHasOpenedTaskEditModal(true);
    setEditingTask(null);
    setIsTaskEditModalVisible(true);
  }, []);

  const handleEdit = useCallback((task: Task) => {
    setHasOpenedTaskEditModal(true);
    setEditingTask(task);
    setIsTaskEditModalVisible(true);
  }, []);

  const handleOpenRecycleBin = useCallback(() => {
    setHasOpenedRecycleBinModal(true);
    setIsRecycleBinVisible(true);
  }, []);

  const handleViewDetail = useCallback((task: Task) => {
    setSelectedTarget({
      id: task.id,
      occurrenceMeta: task.occurrenceMeta,
    });
  }, []);

  const handleQuickAddTask = useCallback(async (rawTitle: string): Promise<string | null> => {
    const title = sanitizeTaskTitle(rawTitle);
    if (!title) return null;
    const scope = viewState.timeScopeFilter ?? 'all';
    const isUnscheduled = scope === 'unscheduled';
    const dateValue = isUnscheduled
      ? undefined
      : (scope === 'tomorrow'
          ? dayjs(viewState.logicalDate).add(1, 'day').format('YYYY-MM-DD')
          : viewState.logicalDate);
    const nowIso = new Date().toISOString();
    const newId = uuidv4();
    const newTask: Task = {
      id: newId,
      title,
      status: 'todo',
      scene: viewState.sceneFilter ?? 'life',
      quadrant: isUnscheduled ? 'someday' : 'q2',
      dateMode: 'single',
      planDate: dateValue,
      startDate: dateValue,
      estimatedTime: 30,
      timeSpent: 0,
      isDailyPlan: false,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    try {
      const result = await saveTask(newTask, nowIso);
      data.setTasks(result.tasks);
      setSelectedTarget({ id: newId });
      setRecentlyCreatedTaskId(newId);
      if (highlightTimerRef.current !== null) {
        window.clearTimeout(highlightTimerRef.current);
      }
      highlightTimerRef.current = window.setTimeout(() => {
        setRecentlyCreatedTaskId((prev) => (prev === newId ? null : prev));
        highlightTimerRef.current = null;
      }, 2200);
      if (typeof message?.success === 'function') {
        message.success('任务创建成功');
      } else {
        staticMessage.success('任务创建成功');
      }
      return newId;
    } catch (error) {
      console.error('Quick add task failed:', error);
      handleActionError('创建任务失败，请重试');
      return null;
    }
  }, [data, handleActionError, message, viewState.logicalDate, viewState.sceneFilter, viewState.timeScopeFilter]);

  const handlePostponeTask = useCallback(async (task: Task): Promise<boolean> => {
    if (
      isProjectTask(task)
      || task.dateMode === 'range'
      || (task.dateMode === 'recurring' && !task.occurrenceMeta)
    ) {
      return false;
    }
    const tomorrow = dayjs(viewState.logicalDate).add(1, 'day').format('YYYY-MM-DD');
    const updated = await actions.handleTaskUpdate({
      ...task,
      dateMode: 'single',
      startDate: tomorrow,
      planDate: tomorrow,
      endDate: undefined,
      quadrant: task.quadrant === 'someday' ? 'q2' : task.quadrant,
    });
    if (updated) {
      if (typeof message?.success === 'function') {
        message.success('已改期到明天');
      } else {
        staticMessage.success('已改期到明天');
      }
    }
    return updated;
  }, [actions, message, viewState.logicalDate]);

  const handleStartFocusTask = useCallback((task: Task) => {
    window.dispatchEvent(new CustomEvent('start-focus-task', { detail: task }));
  }, []);

  const aiLaunchRequest = useMemo(() => (
    buildTaskManagerAIAssistantLaunchRequest({
      activeView: viewState.activeTab,
      activeDate: viewState.calendarPanelDate,
      contextSummary: derived.taskManagerAIContextSummary,
    })
  ), [derived.taskManagerAIContextSummary, viewState.activeTab, viewState.calendarPanelDate]);

  useEffect(() => {
    const handleOpenTaskManagerAIAssistant = () => {
      onOpenAIAssistant?.(aiLaunchRequest);
    };

    window.addEventListener('task-manager-open-ai-assistant', handleOpenTaskManagerAIAssistant);
    return () => window.removeEventListener('task-manager-open-ai-assistant', handleOpenTaskManagerAIAssistant);
  }, [aiLaunchRequest, onOpenAIAssistant]);

  useEffect(() => {
    if (!onAIContextStateChange) return;
    if (data.loading) {
      onAIContextStateChange(null);
      return;
    }
    onAIContextStateChange({
      activeView: viewState.activeTab,
      activeDate: viewState.calendarPanelDate,
      contextSummary: derived.taskManagerAIContextSummary,
    });
  }, [
    data.loading,
    derived.taskManagerAIContextSummary,
    onAIContextStateChange,
    viewState.activeTab,
    viewState.calendarPanelDate,
  ]);

  useEffect(() => () => {
    onAIContextStateChange?.(null);
  }, [onAIContextStateChange]);

  return (
    <div className="task-manager-page-root">
      <TaskManagerScene
        loading={data.loading}
        loadError={data.loadError}
        viewState={viewState}
        filteredTasks={derived.filteredTasks}
        scopeCounts={derived.scopeCounts}
        activeTasks={derived.activeTasks}
        calendarViewTasks={derived.calendarViewTasks}
        taskOccurrences={data.taskOccurrences}
        progressRecords={data.progressRecords}
        settings={data.settings}
        hasProjectTasks={derived.hasProjectTasks}
        aiContextSummary={derived.taskManagerAIContextSummary}
        selectedTask={selectedTask}
        onCloseInspector={() => setSelectedTarget(null)}
        onAddTask={handleAdd}
        onQuickAddTask={handleQuickAddTask}
        recentlyCreatedTaskId={recentlyCreatedTaskId}
        onEditTask={handleEdit}
        onViewTask={handleViewDetail}
        onTaskUpdate={actions.handleTaskUpdate}
        onPostponeTask={handlePostponeTask}
        onStartFocusTask={handleStartFocusTask}
        onDeleteTask={actions.handleDelete}
        onKanbanDragEnd={actions.onDragEnd}
        onQuadrantDragEnd={actions.onQuadrantDragEnd}
        onOpenRecycleBin={handleOpenRecycleBin}
        onTaskRefresh={data.fetchTasks}
      />

      {hasOpenedTaskEditModal ? (
        <Suspense fallback={dialogFallback}>
          <TaskEditModal
            visible={isTaskEditModalVisible}
            task={editingTask}
            initialDate={viewState.logicalDate}
            dayStartHour={dayStartHour}
            onCancel={() => {
              setIsTaskEditModalVisible(false);
            }}
            onSuccess={() => {
              setIsTaskEditModalVisible(false);
              void data.fetchTasks();
            }}
          />
        </Suspense>
      ) : null}

      {hasOpenedRecycleBinModal ? (
        <Suspense fallback={dialogFallback}>
          <RecycleBinModal
            visible={isRecycleBinVisible}
            dayStartHour={dayStartHour}
            onCancel={() => setIsRecycleBinVisible(false)}
            onSuccess={() => {
              void data.fetchTasks();
            }}
          />
        </Suspense>
      ) : null}
    </div>
  );
};

export default TaskManager;
