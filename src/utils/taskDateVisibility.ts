import dayjs from 'dayjs';
import type { Task } from '../types';
import { isProjectTask } from '../services/projectRules';

export function isRegularTaskVisibleOnDate(task: Task, targetDate: string): boolean {
  if (task.deletedAt || task.dateMode === 'recurring' || isProjectTask(task)) return false;

  if (
    (task.dateMode === 'range' && task.startDate && task.endDate)
    || (task.startDate && task.endDate && task.startDate !== task.endDate)
  ) {
    const [rangeStart, rangeEnd] = task.startDate <= task.endDate
      ? [task.startDate, task.endDate]
      : [task.endDate, task.startDate];
    const target = dayjs(targetDate);
    return (
      target.isSame(rangeStart, 'day')
      || target.isSame(rangeEnd, 'day')
      || (target.isAfter(rangeStart, 'day') && target.isBefore(rangeEnd, 'day'))
    );
  }

  return (task.planDate || task.startDate) === targetDate;
}
