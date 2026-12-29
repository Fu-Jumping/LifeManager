import type { Task } from '../types';
import { isProjectTask } from '../services/projectRules';
import { resolveTaskDateBounds } from '../shared/taskDateAnchor';
import { isValidCalendarDate } from './logicalDate';

export function isRegularTaskVisibleOnDate(task: Task, targetDate: string): boolean {
  if (
    !task
    || task.deletedAt
    || task.archived
    || task.dateMode === 'recurring'
    || isProjectTask(task)
  ) {
    return false;
  }

  const trimmedTarget = typeof targetDate === 'string' ? targetDate.trim() : '';
  if (!isValidCalendarDate(trimmedTarget)) {
    return false;
  }

  const bounds = resolveTaskDateBounds(task);
  if (bounds.mode === 'none' || bounds.mode === 'recurring' || bounds.mode === 'progress') {
    return false;
  }

  if (bounds.mode === 'range' && bounds.startDate && bounds.endDate) {
    return trimmedTarget >= bounds.startDate && trimmedTarget <= bounds.endDate;
  }

  const anchor = bounds.singleDate ?? bounds.startDate ?? bounds.endDate;
  return Boolean(anchor && anchor === trimmedTarget);
}
