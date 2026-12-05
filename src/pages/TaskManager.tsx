import React, { Suspense, lazy, useCallback, useEffect, useMemo, useState } from 'react';
import { App } from 'antd';
import dayjs from 'dayjs';
import 'dayjs/locale/zh-cn';
import updateLocale from 'dayjs/plugin/updateLocale';
import localeData from 'dayjs/plugin/localeData';
import type { Task } from '../types';
import type {
  AIAssistantLaunchRequest,
  AIAssistantTaskManagerSourceState,
} from '../types/ai';
import { resolveRecurringOccurrenceTask } from '../services/recurringTasks';
import { useTaskManagerData } from './task-manager/hooks/useTaskManagerData';
import { useTaskManagerViewState } from './task-manager/hooks/useTaskManagerViewState';
import { useTaskManagerDerivedData } from './task-manager/hooks/useTaskManagerDerivedData';
import { useTaskManagerActions } from './task-manager/hooks/useTaskManagerActions';
import TaskManagerScene from './task-manager/TaskManagerScene';
import { buildTaskManagerAIAssistantLaunchRequest } from './task-manager/taskManagerAIContext';

dayjs.extend(updateLocale);
dayjs.extend(localeData);
dayjs.locale('zh-cn');
dayjs.updateLocale('zh-cn', {
  weekStart: 1,
});

const TaskEditModal = lazy(() => import('../components/TaskEditModal'));
const RecycleBinModal = lazy(() => import('../components/RecycleBinModal'));

const dialogFallback = null;

interface TaskManagerProps {
  onOpenAIAssistant?: (request: AIAssistantLaunchRequest) => void;
  restoreState?: AIAssistantTaskManagerSourceState | null;
  onRestoreStateApplied?: () => void;
}

const TaskManager: React.FC<TaskManagerProps> = ({
  onOpenAIAssistant,
  restoreState,
  onRestoreStateApplied,
}) => {
  const { message } = App.useApp();
  const [isTaskEditModalVisible, setIsTaskEditModalVisible] = useState(false);
  const [isRecycleBinVisible, setIsRecycleBinVisible] = useState(false);
  const [editingTask, setEditingTask] = useState<Task | null>(null);
  const [selectedTarget, setSelectedTarget] = useState<{
    id: string;
    occurrenceMeta?: Task['occurrenceMeta'];
  } | null>(null);
  const handleLoadError = useCallback(() => {
    message.error('加载任务失败');
  }, [message]);

  const data = useTaskManagerData({
    isTaskEditModalVisible,
    onLoadError: handleLoadError,
  });
  const viewState = useTaskManagerViewState({
    restoreState,
    onRestoreStateApplied,
  });
  const derived = useTaskManagerDerivedData({
    tasks: data.tasks,
    taskOccurrences: data.taskOccurrences,
    viewState,
  });
  const actions = useTaskManagerActions({
    tasks: data.tasks,
    setTasks: data.setTasks,
    onDeleteSuccess: () => message.success?.('任务已移至回收站'),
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
      ) ?? null;
    }

    const updated = data.tasks.find((task) => task.id === selectedTarget.id);
    if (!updated || updated.deletedAt) {
      return null;
    }

    return updated;
  }, [data.taskOccurrences, data.tasks, selectedTarget]);

  const handleAdd = useCallback(() => {
    setEditingTask(null);
    setIsTaskEditModalVisible(true);
  }, []);

  const handleEdit = useCallback((task: Task) => {
    setEditingTask(task);
    setIsTaskEditModalVisible(true);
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
      activeDate: viewState.logicalDate,
      contextSummary: derived.taskManagerAIContextSummary,
    })
  ), [derived.taskManagerAIContextSummary, viewState.activeTab, viewState.logicalDate]);

  useEffect(() => {
    const handleOpenTaskManagerAIAssistant = () => {
      onOpenAIAssistant?.(aiLaunchRequest);
    };

    window.addEventListener('task-manager-open-ai-assistant', handleOpenTaskManagerAIAssistant);
    return () => window.removeEventListener('task-manager-open-ai-assistant', handleOpenTaskManagerAIAssistant);
  }, [aiLaunchRequest, onOpenAIAssistant]);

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
        onOpenRecycleBin={() => setIsRecycleBinVisible(true)}
        onTaskRefresh={data.fetchTasks}
      />

      {isTaskEditModalVisible ? (
        <Suspense fallback={dialogFallback}>
          <TaskEditModal
            visible={isTaskEditModalVisible}
            task={editingTask}
            onCancel={() => {
              setIsTaskEditModalVisible(false);
              setEditingTask(null);
            }}
            onSuccess={() => {
              setIsTaskEditModalVisible(false);
              setEditingTask(null);
              void data.fetchTasks();
            }}
          />
        </Suspense>
      ) : null}

      {isRecycleBinVisible ? (
        <Suspense fallback={dialogFallback}>
          <RecycleBinModal
            visible={isRecycleBinVisible}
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
