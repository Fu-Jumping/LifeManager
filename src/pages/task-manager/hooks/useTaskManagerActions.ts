import { useCallback } from 'react';
import dayjs from 'dayjs';
import type { DropResult } from '@hello-pangea/dnd';
import type { Task, TaskQuadrant, TaskScene, TaskStatus } from '../../../types';
import { saveTask, softDeleteTask } from '../../../commands/tasks';
import {
  applyManualProjectStatus,
  isProjectTask,
  syncProjectTask,
} from '../../../services/projectRules';
import { resolveTaskProgressMetrics } from '../../../services/taskProgressMetrics';

export const PROJECT_PROGRESS_FULL_BLOCK_MESSAGE = '进度已满，如需重新开启请先调低进度或调大目标';

export const hasProjectReachedTarget = (task: Task, date: string): boolean => {
  if (!isProjectTask(task)) return false;
  const metrics = resolveTaskProgressMetrics(task, date);
  return Boolean(metrics && metrics.totalBase > 0 && metrics.currentBase >= metrics.totalBase);
};

type UseTaskManagerActionsOptions = {
  tasks: Task[];
  setTasks: (tasks: Task[]) => void;
  kanbanGroupBy?: 'status' | 'scene';
  logicalDate?: string;
  onDeleteSuccess?: (task: Task) => void;
  onWarning?: (messageText: string) => void;
  onRefreshData?: () => void | Promise<void>;
};

export function useTaskManagerActions({
  tasks,
  setTasks,
  kanbanGroupBy = 'status',
  logicalDate,
  onDeleteSuccess,
  onWarning,
  onRefreshData,
}: UseTaskManagerActionsOptions) {
  const resolveToday = () => logicalDate || dayjs().format('YYYY-MM-DD');

  const handleTaskUpdate = useCallback(async (task: Task) => {
    if (task.dateMode === 'recurring') {
      return;
    }

    const today = resolveToday();
    const originalTask = tasks.find((item) => item.id === task.id);
    let nextTask = task;

    if (originalTask && isProjectTask(originalTask)) {
      if (task.status !== originalTask.status) {
        if (task.status !== 'completed' && hasProjectReachedTarget(originalTask, today)) {
          onWarning?.(PROJECT_PROGRESS_FULL_BLOCK_MESSAGE);
          return;
        }
        nextTask = applyManualProjectStatus(
          originalTask,
          task.status === 'completed' ? 'completed' : 'in_progress',
          today,
        );
      } else {
        nextTask = syncProjectTask(task, today).task;
      }
    }

    const result = await saveTask(nextTask);
    setTasks(result.tasks);
    if (task.occurrenceMeta) {
      await onRefreshData?.();
    }
  }, [logicalDate, onRefreshData, onWarning, setTasks, tasks]);

  const handleDelete = useCallback(async (task: Task) => {
    const result = await softDeleteTask(task.id);
    if (result.tasks) {
      setTasks(result.tasks);
    }
    if (task.occurrenceMeta) {
      await onRefreshData?.();
    }
    onDeleteSuccess?.(task);
  }, [onDeleteSuccess, onRefreshData, setTasks]);

  const onDragEnd = useCallback(async (result: DropResult) => {
    if (!result.destination) return;

    const { source, destination, draggableId } = result;

    if (source.droppableId === destination.droppableId && source.index === destination.index) {
      return;
    }

    const targetTask = tasks.find((task) => task.id === draggableId);
    if (!targetTask) return;

    if (kanbanGroupBy === 'scene') {
      const nextScene: TaskScene | undefined =
        destination.droppableId === 'other'
          ? undefined
          : (destination.droppableId as TaskScene);
      const saveResult = await saveTask({
        ...targetTask,
        scene: nextScene,
      });
      setTasks(saveResult.tasks);
      return;
    }

    const today = resolveToday();
    const newStatus = destination.droppableId as TaskStatus;

    if (targetTask.dateMode === 'recurring' && !targetTask.occurrenceMeta) {
      onWarning?.('重复规则任务不支持直接变更状态');
      return;
    }

    if (isProjectTask(targetTask)) {
      if (newStatus === 'completed') {
        const nextTask = applyManualProjectStatus(targetTask, 'completed', today);
        const saveResult = await saveTask(nextTask);
        setTasks(saveResult.tasks);
        return;
      }

      if (hasProjectReachedTarget(targetTask, today)) {
        onWarning?.(PROJECT_PROGRESS_FULL_BLOCK_MESSAGE);
        return;
      }

      const nextProjectStatus = newStatus === 'blocked' ? 'paused' : 'in_progress';
      const nextTask = syncProjectTask(
        applyManualProjectStatus(targetTask, nextProjectStatus, today),
        today,
      ).task;
      const saveResult = await saveTask(nextTask);
      setTasks(saveResult.tasks);
      return;
    }

    const saveResult = await saveTask({
      ...targetTask,
      status: newStatus,
    });
    setTasks(saveResult.tasks);
  }, [kanbanGroupBy, logicalDate, onWarning, setTasks, tasks]);

  const onQuadrantDragEnd = useCallback(async (result: DropResult) => {
    if (!result.destination) return;

    const { source, destination, draggableId } = result;

    if (source.droppableId === destination.droppableId && source.index === destination.index) {
      return;
    }

    const newQuadrant = destination.droppableId as TaskQuadrant;
    const targetTask = tasks.find((task) => task.id === draggableId);
    if (!targetTask) return;

    const saveResult = await saveTask({
      ...targetTask,
      quadrant: newQuadrant,
    });
    setTasks(saveResult.tasks);
  }, [setTasks, tasks]);

  return {
    handleTaskUpdate,
    handleDelete,
    onDragEnd,
    onQuadrantDragEnd,
  };
}
