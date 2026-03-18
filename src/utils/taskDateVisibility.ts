import dayjs from 'dayjs';
import type { Task } from '../types';
import { isProjectTask } from '../services/projectRules';

export function isRegularTaskVisibleOnDate(task: Task, targetDate: string): boolean {
  if (task.deletedAt || isProjectTask(task)) return false;

  if (task.dateMode === 'range' && task.startDate && task.endDate) {
    return (
      dayjs(targetDate).isSame(task.startDate, 'day') ||
      dayjs(targetDate).isSame(task.endDate, 'day') ||
      (dayjs(targetDate).isAfter(task.startDate) && dayjs(targetDate).isBefore(task.endDate))
    );
  }

  if (task.startDate && task.endDate && task.startDate !== task.endDate) {
    return (
      dayjs(targetDate).isSame(task.startDate, 'day') ||
      dayjs(targetDate).isSame(task.endDate, 'day') ||
      (dayjs(targetDate).isAfter(task.startDate) && dayjs(targetDate).isBefore(task.endDate))
    );
  }

  if (task.startDate) {
    return task.startDate === targetDate;
  }

  return task.planDate === targetDate;
}
