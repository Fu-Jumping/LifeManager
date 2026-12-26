import type { Task } from '../types';
import { isProjectTask } from '../services/projectRules';
import { isValidCalendarDate, parseStrictDateInput } from './logicalDate';

export function isRegularTaskVisibleOnDate(task: Task, targetDate: string): boolean {
  if (task.deletedAt || task.archived || task.dateMode === 'recurring' || isProjectTask(task)) {
    return false;
  }

  if (
    (task.dateMode === 'range' && task.startDate && task.endDate)
    || (task.startDate && task.endDate && task.startDate !== task.endDate && task.dateMode !== 'single')
  ) {
    const [rangeStart, rangeEnd] = task.startDate <= task.endDate
      ? [task.startDate, task.endDate]
      : [task.endDate, task.startDate];
    if (isValidCalendarDate(targetDate) && isValidCalendarDate(rangeStart) && isValidCalendarDate(rangeEnd)) {
      return targetDate >= rangeStart && targetDate <= rangeEnd;
    }
    const target = parseStrictDateInput(targetDate);
    const start = parseStrictDateInput(rangeStart);
    const end = parseStrictDateInput(rangeEnd);
    if (!target || !start || !end) {
      return false;
    }
    return (
      target.isSame(start, 'day')
      || target.isSame(end, 'day')
      || (target.isAfter(start, 'day') && target.isBefore(end, 'day'))
    );
  }

  return (task.planDate || task.startDate || task.endDate) === targetDate;
}
