import type { DBData, Task } from '../types';
import { isValidCalendarDate } from '../utils/logicalDate';
import { compareIsoTimestamps } from '../utils/syncFilters';
import {
  buildTaskOccurrenceRecordId,
  matchesRecurringTaskOnDate,
  resolveTasksForDateRange,
} from './recurringTasks';
import { getProjectEffectiveRange, isProjectTask } from './projectRules';

type SnapshotLike = Pick<DBData, 'tasks' | 'taskOccurrences'> & {
  settings?: DBData['settings'];
};

export type TaskRangeOptions = {
  startDate: string;
  endDate: string;
  startOfWeek?: 0 | 1;
  dayStartHour?: number;
};

export type TaskRangeSummary = {
  tasks: Task[];
  total: number;
  completed: number;
  skipped: number;
};

const isTaskInRange = (
  task: Task,
  options: TaskRangeOptions,
  resolvedDayStartHour: number,
): boolean => {
  if (
    task.deletedAt
    || task.archived
    || task.dateMode === 'recurring'
    || !isValidCalendarDate(options.startDate)
    || !isValidCalendarDate(options.endDate)
    || options.startDate > options.endDate
  ) {
    return false;
  }

  if (isProjectTask(task)) {
    const effectiveRange = getProjectEffectiveRange(task, options.endDate, resolvedDayStartHour);
    if (effectiveRange.startDate && effectiveRange.endDate) {
      const [start, end] = effectiveRange.startDate <= effectiveRange.endDate
        ? [effectiveRange.startDate, effectiveRange.endDate]
        : [effectiveRange.endDate, effectiveRange.startDate];
      return end >= options.startDate && start <= options.endDate;
    }
    const projectAnchor = effectiveRange.startDate || effectiveRange.endDate || task.endDate;
    return Boolean(projectAnchor && projectAnchor >= options.startDate && projectAnchor <= options.endDate);
  }

  const startAnchor = task.startDate || task.planDate;
  const endAnchor = task.endDate;
  if (startAnchor && endAnchor) {
    const [start, end] = startAnchor <= endAnchor
      ? [startAnchor, endAnchor]
      : [endAnchor, startAnchor];
    return end >= options.startDate && start <= options.endDate;
  }

  const taskDate = startAnchor || endAnchor;
  if (!taskDate) {
    return false;
  }

  return taskDate >= options.startDate && taskDate <= options.endDate;
};

export const getTaskDateRangeViews = (
  snapshot: SnapshotLike,
  options: TaskRangeOptions,
): Task[] => {
  const resolvedDayStartHour = options.dayStartHour ?? snapshot.settings?.schedule?.dayStartHour ?? 0;
  const directTasks = snapshot.tasks.filter((task) => isTaskInRange(task, options, resolvedDayStartHour));
  const recurringTasks = resolveTasksForDateRange(snapshot, options);

  return [...directTasks, ...recurringTasks].sort((left, right) => (
    (left.startDate || left.planDate || left.endDate || '').localeCompare(right.startDate || right.planDate || right.endDate || '')
    || (left.startTime ?? '').localeCompare(right.startTime ?? '')
    || left.title.localeCompare(right.title)
    || left.id.localeCompare(right.id)
  ));
};

export const buildTaskRangeSummary = (
  snapshot: SnapshotLike,
  options: TaskRangeOptions,
  filters?: {
    includeTask?: (task: Task) => boolean;
  },
): TaskRangeSummary => {
  const includeTask = filters?.includeTask ?? (() => true);
  const visibleTasks = getTaskDateRangeViews(snapshot, options)
    .filter((task) => includeTask(task));
  const visibleIds = new Set(visibleTasks.map((task) => task.id));

  const validRecurringTasksById = new Map<string, Task>();
  for (const task of snapshot.tasks) {
    if (
      task.dateMode === 'recurring'
      && task.recurringRule
      && !task.deletedAt
      && !task.archived
    ) {
      validRecurringTasksById.set(task.id, task);
    }
  }

  const resolvedStartOfWeek: 0 | 1 =
    (options.startOfWeek ?? snapshot.settings?.schedule?.startOfWeek) === 0 ? 0 : 1;
  const hasValidRange =
    isValidCalendarDate(options.startDate)
    && isValidCalendarDate(options.endDate)
    && options.startDate <= options.endDate;
  const latestOccurrenceById = new Map<string, NonNullable<SnapshotLike['taskOccurrences']>[number]>();
  if (hasValidRange) {
    for (const occurrence of snapshot.taskOccurrences ?? []) {
      if (!isValidCalendarDate(occurrence.occurrenceDate)) {
        continue;
      }
      const occurrenceId = buildTaskOccurrenceRecordId(occurrence.taskId, occurrence.occurrenceDate);
      const existing = latestOccurrenceById.get(occurrenceId);
      if (!existing || compareIsoTimestamps(occurrence.updatedAt, existing.updatedAt) >= 0) {
        latestOccurrenceById.set(occurrenceId, occurrence);
      }
    }
  }
  const skippedRecurringCount = !hasValidRange
    ? 0
    : Array.from(latestOccurrenceById.entries()).reduce((count, [occurrenceId, occurrence]) => {
        if (occurrence.deletedAt || occurrence.statusOverride !== 'skipped') {
          return count;
        }

        if (occurrence.effectiveDate && !isValidCalendarDate(occurrence.effectiveDate)) {
          return count;
        }

        const baseTask = validRecurringTasksById.get(occurrence.taskId);
        if (!baseTask || !includeTask(baseTask)) {
          return count;
        }

        if (
          !occurrence.effectiveDate
          && !matchesRecurringTaskOnDate(baseTask, occurrence.occurrenceDate, { startOfWeek: resolvedStartOfWeek })
        ) {
          return count;
        }

        const displayDate = occurrence.effectiveDate ?? occurrence.occurrenceDate;
        if (displayDate < options.startDate || displayDate > options.endDate) {
          return count;
        }

        if (visibleIds.has(occurrenceId)) {
          return count;
        }

        return count + 1;
      }, 0);

  const completed = visibleTasks.filter((task) => task.status === 'completed').length;

  return {
    tasks: visibleTasks,
    total: visibleTasks.length + skippedRecurringCount,
    completed,
    skipped: skippedRecurringCount,
  };
};

export const buildNonProjectTaskRangeSummary = (
  snapshot: SnapshotLike,
  options: TaskRangeOptions,
): TaskRangeSummary => buildTaskRangeSummary(snapshot, options, {
  includeTask: (task) => !isProjectTask(task),
});
