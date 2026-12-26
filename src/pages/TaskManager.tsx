import React, { Suspense, lazy, useCallback, useEffect, useMemo, useState } from 'react';
import { App, message as staticMessage } from 'antd';
import dayjs from 'dayjs';
import 'dayjs/locale/zh-cn';
import localeData from 'dayjs/plugin/localeData';
import type { Task } from '../types';
import type {
  AIAssistantLaunchRequest,
  AIAssistantTaskManagerSourceState,
  AIAssistantTaskManagerView,
} from '../types/ai';
import { resolveRecurringOccurrenceTask } from '../services/recurringTasks';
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
  const [selectedTarget, setSelectedTarget] = useState<{
    id: string;
    occurrenceMeta?: Task['occurrenceMeta'];
  } | null>(null);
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
  useEffect(() => {
    if (!data.loading && !derived.hasProjectTasks) {
      if (objectTypeFilter === 'project') {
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
        onEditTask={handleEdit}
        onViewTask={handleViewDetail}
        onTaskUpdate={actions.handleTaskUpdate}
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
