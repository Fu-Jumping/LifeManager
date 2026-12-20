import { useCallback, useRef } from 'react';
import dayjs from 'dayjs';
import type { DropResult } from '@hello-pangea/dnd';
import type { Task, TaskQuadrant, TaskScene, TaskStatus } from '../../../types';
import { patchTask, saveTask, softDeleteTask, updateTaskFields } from '../../../commands/tasks';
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
  const updatingTaskIdsRef = useRef<Set<string>>(new Set());
  const resolveToday = () => logicalDate || dayjs().format('YYYY-MM-DD');

  const handleTaskUpdate = useCallback(async (task: Task) => {
    if (task.dateMode === 'recurring') {
      return;
    }
    if (updatingTaskIdsRef.current.has(task.id)) {
      return;
    }
    updatingTaskIdsRef.current.add(task.id);

    try {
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
            { ...originalTask, ...task },
            task.status === 'completed' ? 'completed' : 'in_progress',
            today,
          );
        } else {
          nextTask = syncProjectTask(task, today).task;
        }
      } else if (
        originalTask
        && !task.occurrenceMeta
        && task.status !== originalTask.status
        && task.title === originalTask.title
        && task.description === originalTask.description
        && task.planDate === originalTask.planDate
        && task.estimatedTime === originalTask.estimatedTime
        && task.startTime === originalTask.startTime
        && task.endTime === originalTask.endTime
        && task.color === originalTask.color
        && task.scene === originalTask.scene
        && task.quadrant === originalTask.quadrant
      ) {
        const patchResult = await updateTaskFields(task.id, { status: task.status });
        if (patchResult.tasks) {
          setTasks(patchResult.tasks);
        }
        return;
      }

      const result = await saveTask(nextTask);
      if (!task.occurrenceMeta) {
        setTasks(result.tasks);
      } else {
        await onRefreshData?.();
      }
    } finally {
      updatingTaskIdsRef.current.delete(task.id);
    }
  }, [logicalDate, onRefreshData, onWarning, setTasks, tasks]);

  const handleDelete = useCallback(async (task: Task) => {
    const result = await softDeleteTask(task.id);
    if (!result.changed) {
      return;
    }
    if (result.tasks && !task.occurrenceMeta) {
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
    if (!targetTask || updatingTaskIdsRef.current.has(draggableId)) return;
    updatingTaskIdsRef.current.add(draggableId);

    try {
      if (kanbanGroupBy === 'scene') {
        const nextScene: TaskScene | undefined =
          destination.droppableId === 'other'
            ? undefined
            : (destination.droppableId as TaskScene);
        const patchResult = await updateTaskFields(targetTask.id, { scene: nextScene });
        if (patchResult.tasks) {
          setTasks(patchResult.tasks);
        }
        return;
      }

      const today = resolveToday();
      const newStatus = destination.droppableId as TaskStatus;

      if (targetTask.dateMode === 'recurring' && !targetTask.occurrenceMeta) {
        onWarning?.('重复规则任务不支持直接变更状态');
        return;
      }

      if (isProjectTask(targetTask)) {
        let blocked = false;
        const result = await patchTask(targetTask.id, (latest) => {
          if (newStatus === 'completed') {
            return applyManualProjectStatus(latest, 'completed', today);
          }
          if (hasProjectReachedTarget(latest, today)) {
            blocked = true;
            return null;
          }
          const nextProjectStatus = newStatus === 'blocked' ? 'paused' : 'in_progress';
          return syncProjectTask(
            applyManualProjectStatus(latest, nextProjectStatus, today),
            today,
          ).task;
        });
        if (blocked) {
          onWarning?.(PROJECT_PROGRESS_FULL_BLOCK_MESSAGE);
          return;
        }
        if (result.tasks) {
          setTasks(result.tasks);
        }
        return;
      }

      if (targetTask.occurrenceMeta) {
        await patchTask(targetTask.id, (latest) => ({ ...latest, status: newStatus }));
        await onRefreshData?.();
        return;
      }

      const patchResult = await updateTaskFields(targetTask.id, { status: newStatus });
      if (patchResult.tasks) {
        setTasks(patchResult.tasks);
      }
    } finally {
      updatingTaskIdsRef.current.delete(draggableId);
    }
  }, [kanbanGroupBy, logicalDate, onRefreshData, onWarning, setTasks, tasks]);

  const onQuadrantDragEnd = useCallback(async (result: DropResult) => {
    if (!result.destination) return;

    const { source, destination, draggableId } = result;

    if (source.droppableId === destination.droppableId && source.index === destination.index) {
      return;
    }

    const newQuadrant = destination.droppableId as TaskQuadrant;
    const targetTask = tasks.find((task) => task.id === draggableId);
    if (!targetTask || updatingTaskIdsRef.current.has(draggableId)) return;
    updatingTaskIdsRef.current.add(draggableId);

    try {
      if (targetTask.occurrenceMeta) {
        await patchTask(targetTask.id, (latest) => ({ ...latest, quadrant: newQuadrant }));
        await onRefreshData?.();
        return;
      }

      const patchResult = await updateTaskFields(targetTask.id, { quadrant: newQuadrant });
      if (patchResult.tasks) {
        setTasks(patchResult.tasks);
      }
    } finally {
      updatingTaskIdsRef.current.delete(draggableId);
    }
  }, [onRefreshData, setTasks, tasks]);

  return {
    handleTaskUpdate,
    handleDelete,
    onDragEnd,
    onQuadrantDragEnd,
  };
}
