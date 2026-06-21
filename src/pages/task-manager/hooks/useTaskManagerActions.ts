import { useCallback } from 'react';
import dayjs from 'dayjs';
import type { DropResult } from '@hello-pangea/dnd';
import type { Task, TaskQuadrant, TaskStatus } from '../../../types';
import { saveTask, softDeleteTask } from '../../../commands/tasks';
import {
  applyManualProjectStatus,
  isProjectTask,
  syncProjectTask,
} from '../../../services/projectRules';

type UseTaskManagerActionsOptions = {
  tasks: Task[];
  setTasks: (tasks: Task[]) => void;
  onDeleteSuccess?: () => void;
};

export function useTaskManagerActions({
  tasks,
  setTasks,
  onDeleteSuccess,
}: UseTaskManagerActionsOptions) {
  const handleTaskUpdate = useCallback(async (task: Task) => {
    if (task.dateMode === 'recurring') {
      return;
    }

    const originalTask = tasks.find((item) => item.id === task.id);
    let nextTask = task;

    if (originalTask && isProjectTask(originalTask)) {
      if (task.status !== originalTask.status) {
        nextTask = applyManualProjectStatus(
          originalTask,
          task.status === 'completed' ? 'completed' : 'in_progress',
          dayjs().format('YYYY-MM-DD'),
        );
      } else {
        nextTask = syncProjectTask(task, dayjs().format('YYYY-MM-DD')).task;
      }
    }

    const result = await saveTask(nextTask);
    setTasks(result.tasks);
  }, [setTasks, tasks]);

  const handleDelete = useCallback(async (task: Task) => {
    const result = await softDeleteTask(task.id);
    if (result.tasks) {
      setTasks(result.tasks);
    }
    onDeleteSuccess?.();
  }, [onDeleteSuccess, setTasks]);

  const onDragEnd = useCallback(async (result: DropResult) => {
    if (!result.destination) return;

    const { source, destination, draggableId } = result;

    if (source.droppableId === destination.droppableId && source.index === destination.index) {
      return;
    }

    const newStatus = destination.droppableId as TaskStatus;
    const targetTask = tasks.find((task) => task.id === draggableId);
    if (!targetTask) return;

    const saveResult = await saveTask({
      ...targetTask,
      status: newStatus,
    });
    setTasks(saveResult.tasks);
  }, [setTasks, tasks]);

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
