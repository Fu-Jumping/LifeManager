import type { DBData, Task } from '../types';
import {
  buildTaskOccurrenceRecordId,
  matchesRecurringTaskOnDate,
  resolveTasksForDateRange,
} from './recurringTasks';
import { isProjectTask } from './projectRules';

type SnapshotLike = Pick<DBData, 'tasks' | 'taskOccurrences'> & {
  settings?: DBData['settings'];
};

export type TaskRangeOptions = {
  startDate: string;
  endDate: string;
  startOfWeek?: 0 | 1;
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
): boolean => {
  if (task.deletedAt || task.dateMode === 'recurring' || options.startDate > options.endDate) {
    return false;
  }

  if (
    (task.dateMode === 'range' && task.startDate && task.endDate)
    || (task.startDate && task.endDate && task.startDate !== task.endDate)
  ) {
    const [start, end] = task.startDate <= task.endDate
      ? [task.startDate, task.endDate]
      : [task.endDate, task.startDate];
    return end >= options.startDate && start <= options.endDate;
  }

  const taskDate = task.startDate || task.planDate;
  if (!taskDate) {
    return false;
  }

  return taskDate >= options.startDate && taskDate <= options.endDate;
};

export const getTaskDateRangeViews = (
  snapshot: SnapshotLike,
  options: TaskRangeOptions,
): Task[] => {
  const directTasks = snapshot.tasks.filter((task) => isTaskInRange(task, options));
  const recurringTasks = resolveTasksForDateRange(snapshot, options);

  return [...directTasks, ...recurringTasks].sort((left, right) => (
    (left.startDate || left.planDate || '').localeCompare(right.startDate || right.planDate || '')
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

  const resolvedStartOfWeek: 0 | 1 =
    (options.startOfWeek ?? snapshot.settings?.schedule?.startOfWeek) === 0 ? 0 : 1;
  const skippedRecurringCount = (snapshot.taskOccurrences ?? []).reduce((count, occurrence) => {
    if (
      occurrence.deletedAt
      || occurrence.statusOverride !== 'skipped'
      || !includeTask(
        snapshot.tasks.find((task) => task.id === occurrence.taskId) ?? {
          id: occurrence.taskId,
          title: '',
          status: 'todo',
          isDailyPlan: false,
          timeSpent: 0,
          createdAt: occurrence.createdAt,
          updatedAt: occurrence.updatedAt,
          dateMode: 'recurring',
        } as Task,
      )
    ) {
      return count;
    }

    const baseTask = snapshot.tasks.find(
      (task) =>
        task.id === occurrence.taskId
        && task.dateMode === 'recurring'
        && task.recurringRule
        && !task.deletedAt,
    );
    if (!baseTask) {
      return count;
    }

    if (!matchesRecurringTaskOnDate(baseTask, occurrence.occurrenceDate, { startOfWeek: resolvedStartOfWeek })) {
      return count;
    }

    const displayDate = occurrence.effectiveDate ?? occurrence.occurrenceDate;
    if (displayDate < options.startDate || displayDate > options.endDate) {
      return count;
    }

    const occurrenceId = buildTaskOccurrenceRecordId(occurrence.taskId, occurrence.occurrenceDate);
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
