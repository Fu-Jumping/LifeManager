import { useCallback, useLayoutEffect, useRef } from 'react';
import type { DropResult } from '@hello-pangea/dnd';
import type { Task, TaskQuadrant, TaskScene, TaskStatus } from '../../../types';
import { patchTask, saveTask, softDeleteTask, updateTaskFields } from '../../../commands/tasks';
import {
  applyManualProjectStatus,
  getProjectStatus,
  isProjectTask,
  syncProjectTask,
} from '../../../services/projectRules';
import { resolveTaskProgressMetrics } from '../../../services/taskProgressMetrics';
import { formatLogicalDate, isValidCalendarDate, normalizeDayStartHour } from '../../../utils/logicalDate';
import { TASK_QUADRANTS, TASK_SCENES, TASK_STATUSES } from '../../../utils/constants';
import { toAppUserFriendlyError } from '../../../shared/userFacingErrors';

export const PROJECT_PROGRESS_FULL_BLOCK_MESSAGE = '进度已满，如需重新开启请先调低进度或调大目标';

const VALID_TASK_STATUSES = new Set<string>(Object.keys(TASK_STATUSES));
const VALID_TASK_SCENES = new Set<string>(Object.keys(TASK_SCENES));
const VALID_TASK_QUADRANTS = new Set<string>(Object.keys(TASK_QUADRANTS));

const RECURRING_OCCURRENCE_ID_REGEX = /^(.+):(\d{4}-\d{2}-\d{2})$/;

export const hasProjectReachedTarget = (task: Task, date: string, dayStartHour = 0): boolean => {
  if (!isProjectTask(task)) return false;
  const metrics = resolveTaskProgressMetrics(task, date, dayStartHour);
  return Boolean(metrics && metrics.totalBase > 0 && metrics.currentBase >= metrics.totalBase);
};

type UseTaskManagerActionsOptions = {
  tasks: Task[];
  lookupTasks?: Task[];
  setTasks: (tasks: Task[]) => void;
  kanbanGroupBy?: 'status' | 'scene';
  logicalDate?: string;
  dayStartHour?: number;
  onDeleteSuccess?: (task: Task) => void;
  onWarning?: (messageText: string) => void;
  onError?: (messageText: string) => void;
  onRefreshData?: () => void | Promise<void>;
};

export function useTaskManagerActions({
  tasks,
  lookupTasks,
  setTasks,
  kanbanGroupBy = 'status',
  logicalDate,
  dayStartHour = 0,
  onDeleteSuccess,
  onWarning,
  onError,
  onRefreshData,
}: UseTaskManagerActionsOptions) {
  const updatingTaskIdsRef = useRef<Set<string>>(new Set());
  const tasksRef = useRef(tasks);
  const lookupTasksRef = useRef(lookupTasks);
  useLayoutEffect(() => {
    tasksRef.current = tasks;
    lookupTasksRef.current = lookupTasks;
  }, [lookupTasks, tasks]);
  const syncTasksState = useCallback((nextTasks: Task[]) => {
    tasksRef.current = nextTasks;
    if (lookupTasksRef.current) {
      const byId = new Map(nextTasks.map((item) => [item.id, item] as const));
      lookupTasksRef.current = lookupTasksRef.current.map((item) => (
        !item.occurrenceMeta ? (byId.get(item.id) ?? item) : item
      ));
    }
    setTasks(nextTasks);
  }, [setTasks]);
  const normalizedDayStartHour = normalizeDayStartHour(dayStartHour);
  const resolveToday = useCallback(
    () => logicalDate || formatLogicalDate(undefined, normalizedDayStartHour),
    [logicalDate, normalizedDayStartHour],
  );
  const findTargetTask = useCallback((taskId: string): Task | undefined => {
    const matchedLookup = lookupTasksRef.current?.find((item) => item.id === taskId);
    if (matchedLookup) {
      return matchedLookup;
    }

    const matchedTask = tasksRef.current.find((item) => item.id === taskId);
    if (matchedTask) {
      return matchedTask;
    }

    const match = RECURRING_OCCURRENCE_ID_REGEX.exec(taskId);
    if (!match) {
      return undefined;
    }

    const [, baseTaskId, occurrenceDate] = match;
    if (!baseTaskId || !isValidCalendarDate(occurrenceDate)) {
      return undefined;
    }

    const baseTask = tasksRef.current.find(
      (item) => !item.deletedAt && item.id === baseTaskId && item.dateMode === 'recurring',
    );
    if (!baseTask) {
      return undefined;
    }

    return {
      ...baseTask,
      id: taskId,
      planDate: occurrenceDate,
      startDate: occurrenceDate,
      dateMode: 'single',
      recurringRule: undefined,
      parentTaskId: undefined,
      occurrenceMeta: {
        taskId: baseTaskId,
        occurrenceDate,
        effectiveDate: occurrenceDate,
        source: 'resolved-recurring-occurrence',
      },
    };
  }, []);

  const handleTaskUpdate = useCallback(async (task: Task): Promise<boolean> => {
    if (task.dateMode === 'recurring') {
      return false;
    }
    if (updatingTaskIdsRef.current.has(task.id)) {
      return false;
    }
    updatingTaskIdsRef.current.add(task.id);

    try {
      const today = resolveToday();
      const originalTask = findTargetTask(task.id);
      const nextTask = task;

      if (originalTask && !task.occurrenceMeta) {
        if (isProjectTask(originalTask)) {
          let blockedByFullProgress = false;
          const patchResult = await patchTask(task.id, (latest) => {
            const changedFields = Object.keys(task).filter(
              (key) => (task as unknown as Record<string, unknown>)[key]
                !== (originalTask as unknown as Record<string, unknown>)[key],
            );
            const merged: Task = { ...latest };
            for (const key of changedFields) {
              (merged as unknown as Record<string, unknown>)[key] =
                (task as unknown as Record<string, unknown>)[key];
            }
            if (!isProjectTask(latest)) {
              return merged;
            }
            const wasCompleted = getProjectStatus(latest, today, normalizedDayStartHour) === 'completed';
            const wantsCompleted = merged.status === 'completed';
            if (wasCompleted !== wantsCompleted) {
              if (!wantsCompleted && hasProjectReachedTarget(latest, today, normalizedDayStartHour)) {
                blockedByFullProgress = true;
                return null;
              }
              const manuallyUpdated = applyManualProjectStatus(
                merged,
                wantsCompleted ? 'completed' : 'in_progress',
                today,
                normalizedDayStartHour,
              );
              if (wantsCompleted) {
                return manuallyUpdated;
              }
              const reopenCandidate: Task = manuallyUpdated.projectMeta
                ? {
                    ...manuallyUpdated,
                    projectMeta: {
                      ...manuallyUpdated.projectMeta,
                      status: latest.projectMeta?.status ?? 'completed',
                    },
                  }
                : manuallyUpdated;
              return syncProjectTask(reopenCandidate, today, normalizedDayStartHour).task;
            }
            return syncProjectTask(merged, today, normalizedDayStartHour).task;
          });
          if (blockedByFullProgress) {
            onWarning?.(PROJECT_PROGRESS_FULL_BLOCK_MESSAGE);
            return false;
          }
          if (!patchResult.changed) {
            return false;
          }
          if (patchResult.tasks) {
            syncTasksState(patchResult.tasks);
          }
          return true;
        }

        if (
          task.status !== originalTask.status
          && task.title === originalTask.title
          && task.description === originalTask.description
          && task.planDate === originalTask.planDate
          && task.estimatedTime === originalTask.estimatedTime
          && task.startTime === originalTask.startTime
          && task.endTime === originalTask.endTime
          && task.color === originalTask.color
          && task.scene === originalTask.scene
          && task.quadrant === originalTask.quadrant
          && task.startDate === originalTask.startDate
          && task.endDate === originalTask.endDate
          && task.dateMode === originalTask.dateMode
          && task.recurringRule === originalTask.recurringRule
          && task.progressConfig === originalTask.progressConfig
          && task.projectMeta === originalTask.projectMeta
        ) {
          const patchResult = await updateTaskFields(task.id, { status: task.status });
          if (!patchResult.task) {
            return false;
          }
          if (patchResult.tasks) {
            syncTasksState(patchResult.tasks);
          }
          return true;
        }

        // LM-008: 常规任务更新改为基于数据库最新记录合并实际改动字段，避免旧快照覆写并发写入的 timeSpent 等高频字段
        const changedKeys = Object.keys(task).filter(
          (key) => (task as unknown as Record<string, unknown>)[key]
            !== (originalTask as unknown as Record<string, unknown>)[key],
        );
        if (changedKeys.length === 0) {
          return true;
        }
        const patchResult = await patchTask(task.id, (latest) => {
          const merged: Task = { ...latest };
          for (const key of changedKeys) {
            (merged as unknown as Record<string, unknown>)[key] =
              (task as unknown as Record<string, unknown>)[key];
          }
          return merged;
        });
        if (!patchResult.changed) {
          return false;
        }
        if (patchResult.tasks) {
          syncTasksState(patchResult.tasks);
        }
        return true;
      }

      if (originalTask && task.occurrenceMeta) {
        const changedKeys = Object.keys(task).filter(
          (key) => (task as unknown as Record<string, unknown>)[key]
            !== (originalTask as unknown as Record<string, unknown>)[key],
        );
        if (changedKeys.length === 0) {
          return true;
        }
        const patchResult = await patchTask(task.id, (latest) => {
          const merged: Task = { ...latest };
          for (const key of changedKeys) {
            (merged as unknown as Record<string, unknown>)[key] =
              (task as unknown as Record<string, unknown>)[key];
          }
          return merged;
        });
        if (!patchResult.changed) {
          return false;
        }
        await onRefreshData?.();
        return true;
      }

      const result = await saveTask(nextTask);
      if (result.changed === false) {
        return false;
      }
      if (!task.occurrenceMeta) {
        syncTasksState(result.tasks);
      } else {
        await onRefreshData?.();
      }
      return true;
    } catch (error) {
      console.error('Failed to update task:', error);
      onError?.(toAppUserFriendlyError(error, '更新任务失败，请重试'));
      return false;
    } finally {
      updatingTaskIdsRef.current.delete(task.id);
    }
  }, [findTargetTask, normalizedDayStartHour, onError, onRefreshData, onWarning, resolveToday, syncTasksState]);

  const handleDelete = useCallback(async (task: Task): Promise<boolean> => {
    if (updatingTaskIdsRef.current.has(task.id)) {
      return false;
    }
    updatingTaskIdsRef.current.add(task.id);
    try {
      const result = await softDeleteTask(task.id);
      if (!result.changed) {
        return false;
      }
      if (result.tasks && !task.occurrenceMeta) {
        syncTasksState(result.tasks);
      }
      if (task.occurrenceMeta) {
        await onRefreshData?.();
      }
      onDeleteSuccess?.(task);
      return true;
    } catch (error) {
      console.error('Failed to delete task:', error);
      onError?.(toAppUserFriendlyError(error, '删除任务失败，请重试'));
      return false;
    } finally {
      updatingTaskIdsRef.current.delete(task.id);
    }
  }, [onDeleteSuccess, onError, onRefreshData, syncTasksState]);

  const onDragEnd = useCallback(async (result: DropResult) => {
    if (!result.destination) return;

    const { source, destination, draggableId } = result;

    if (source.droppableId === destination.droppableId) {
      return;
    }

    const targetTask = findTargetTask(draggableId);
    if (!targetTask || updatingTaskIdsRef.current.has(draggableId)) return;
    updatingTaskIdsRef.current.add(draggableId);

    try {
      if (kanbanGroupBy === 'scene') {
        if (destination.droppableId !== 'other' && !VALID_TASK_SCENES.has(destination.droppableId)) {
          return;
        }
        const nextScene: TaskScene | undefined =
          destination.droppableId === 'other'
            ? undefined
            : (destination.droppableId as TaskScene);
        if (targetTask.occurrenceMeta) {
          const patchResult = await patchTask(targetTask.id, (latest) => ({ ...latest, scene: nextScene }));
          await onRefreshData?.();
          if (patchResult?.changed === false && !patchResult.task) {
            onWarning?.('该重复日程已失效或已被跳过');
          }
          return;
        }
        if (targetTask.dateMode === 'recurring' && !targetTask.occurrenceMeta) {
          onWarning?.('重复规则模板不支持直接拖拽更改分类，请打开编辑弹窗修改规则');
          return;
        }
        const patchResult = await updateTaskFields(targetTask.id, { scene: nextScene });
        if (patchResult.tasks) {
          syncTasksState(patchResult.tasks);
        }
        return;
      }

      if (!VALID_TASK_STATUSES.has(destination.droppableId)) {
        return;
      }
      const today = resolveToday();
      const newStatus = destination.droppableId as TaskStatus;

      if (targetTask.dateMode === 'recurring' && !targetTask.occurrenceMeta) {
        onWarning?.('重复规则任务不支持直接变更状态');
        return;
      }

      if (isProjectTask(targetTask)) {
        if (newStatus === 'in_review') {
          onWarning?.('项目任务不支持移入待审核/复习');
          return;
        }
        let blocked = false;
        const result = await patchTask(targetTask.id, (latest) => {
          if (newStatus === 'completed') {
            return applyManualProjectStatus(latest, 'completed', today, normalizedDayStartHour);
          }
          if (hasProjectReachedTarget(latest, today, normalizedDayStartHour)) {
            blocked = true;
            return null;
          }
          const nextProjectStatus = newStatus === 'blocked' ? 'paused' : 'in_progress';
          const manuallyUpdated = applyManualProjectStatus(
            latest,
            nextProjectStatus,
            today,
            normalizedDayStartHour,
          );
          const candidate: Task =
            latest.projectMeta?.status === 'completed' && manuallyUpdated.projectMeta
              ? {
                  ...manuallyUpdated,
                  projectMeta: {
                    ...manuallyUpdated.projectMeta,
                    status: 'completed',
                  },
                }
              : manuallyUpdated;
          return syncProjectTask(
            candidate,
            today,
            normalizedDayStartHour,
          ).task;
        });
        if (blocked) {
          onWarning?.(PROJECT_PROGRESS_FULL_BLOCK_MESSAGE);
          return;
        }
        if (result.tasks) {
          syncTasksState(result.tasks);
        }
        return;
      }

      if (targetTask.occurrenceMeta) {
        const patchResult = await patchTask(targetTask.id, (latest) => ({ ...latest, status: newStatus }));
        await onRefreshData?.();
        if (patchResult?.changed === false && !patchResult.task) {
          onWarning?.('该重复日程已失效或已被跳过');
        }
        return;
      }

      const patchResult = await updateTaskFields(targetTask.id, { status: newStatus });
      if (patchResult.tasks) {
        syncTasksState(patchResult.tasks);
      }
    } catch (error) {
      console.error('Failed to move task:', error);
      onError?.(toAppUserFriendlyError(error, '移动任务失败，请重试'));
    } finally {
      updatingTaskIdsRef.current.delete(draggableId);
    }
  }, [findTargetTask, kanbanGroupBy, normalizedDayStartHour, onError, onRefreshData, onWarning, resolveToday, syncTasksState]);

  const onQuadrantDragEnd = useCallback(async (result: DropResult) => {
    if (!result.destination) return;

    const { source, destination, draggableId } = result;

    if (source.droppableId === destination.droppableId) {
      return;
    }

    if (!VALID_TASK_QUADRANTS.has(destination.droppableId)) {
      return;
    }
    const newQuadrant = destination.droppableId as TaskQuadrant;
    const targetTask = findTargetTask(draggableId);
    if (!targetTask || updatingTaskIdsRef.current.has(draggableId)) return;
    updatingTaskIdsRef.current.add(draggableId);

    try {
      if (targetTask.occurrenceMeta) {
        const patchResult = await patchTask(targetTask.id, (latest) => ({ ...latest, quadrant: newQuadrant }));
        await onRefreshData?.();
        if (patchResult?.changed === false && !patchResult.task) {
          onWarning?.('该重复日程已失效或已被跳过');
        }
        return;
      }

      if (targetTask.dateMode === 'recurring' && !targetTask.occurrenceMeta) {
        onWarning?.('重复规则模板不支持直接拖拽更改象限，请打开编辑弹窗修改规则');
        return;
      }

      const patchResult = await updateTaskFields(targetTask.id, { quadrant: newQuadrant });
      if (patchResult.tasks) {
        syncTasksState(patchResult.tasks);
      }
    } catch (error) {
      console.error('Failed to update task quadrant:', error);
      onError?.(toAppUserFriendlyError(error, '更新四象限失败，请重试'));
    } finally {
      updatingTaskIdsRef.current.delete(draggableId);
    }
  }, [findTargetTask, onError, onRefreshData, onWarning, syncTasksState]);

  return {
    handleTaskUpdate,
    handleDelete,
    onDragEnd,
    onQuadrantDragEnd,
  };
}
