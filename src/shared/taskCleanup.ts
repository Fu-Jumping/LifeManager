import type { Course, FocusLog, ProgressRecord, Task, TaskOccurrenceRecord } from '../types';
import { isValidCalendarDate } from '../utils/logicalDate';

const RECURRING_OCCURRENCE_TASK_ID_REGEX = /^(.+):(\d{4}-\d{2}-\d{2})$/;

function isTaskOrOccurrenceRemaining(
  taskId: string,
  remainingTaskIds: ReadonlySet<string>,
): boolean {
  if (remainingTaskIds.has(taskId)) {
    return true;
  }
  const match = RECURRING_OCCURRENCE_TASK_ID_REGEX.exec(taskId);
  if (!match) {
    return false;
  }
  const [, baseTaskId, occurrenceDate] = match;
  return Boolean(baseTaskId && isValidCalendarDate(occurrenceDate) && remainingTaskIds.has(baseTaskId));
}

export interface OrphanedTaskDependentsResult {
  progressRecords: ProgressRecord[];
  progressRecordsChanged: boolean;
  taskOccurrences: TaskOccurrenceRecord[];
  taskOccurrencesChanged: boolean;
  courses: Course[];
  coursesChanged: boolean;
  focusLogs: FocusLog[];
  focusLogsChanged: boolean;
  tasks: Task[];
  tasksChanged: boolean;
  anyChanged: boolean;
}

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * 清理已被永久删除任务遗留的子记录（进度流水、周期实例覆盖、课程关联任务 ID、专注任务关联与遗留 parentTaskId）。
 */
export function cleanupOrphanedTaskDependentsInCollections(opts: {
  remainingTaskIds: ReadonlySet<string>;
  progressRecords: ProgressRecord[];
  taskOccurrences: TaskOccurrenceRecord[];
  courses: Course[];
  focusLogs?: FocusLog[];
  tasks?: Task[];
}): OrphanedTaskDependentsResult {
  const {
    remainingTaskIds,
    progressRecords,
    taskOccurrences,
    courses,
    focusLogs = [],
    tasks = [],
  } = opts;

  const safeProgressRecords = Array.isArray(progressRecords)
    ? (progressRecords.filter(isPlainObject) as unknown as ProgressRecord[])
    : [];
  const nextProgressRecords = safeProgressRecords.filter((record) =>
    typeof record.taskId === 'string' && remainingTaskIds.has(record.taskId),
  );
  const progressRecordsChanged =
    !Array.isArray(progressRecords) || nextProgressRecords.length !== progressRecords.length;

  const safeTaskOccurrences = Array.isArray(taskOccurrences)
    ? (taskOccurrences.filter(isPlainObject) as unknown as TaskOccurrenceRecord[])
    : [];
  const nextTaskOccurrences = safeTaskOccurrences.filter((record) =>
    typeof record.taskId === 'string' && remainingTaskIds.has(record.taskId),
  );
  const taskOccurrencesChanged =
    !Array.isArray(taskOccurrences) || nextTaskOccurrences.length !== taskOccurrences.length;

  const safeCourses = Array.isArray(courses)
    ? (courses.filter(isPlainObject) as unknown as Course[])
    : [];
  let coursesChanged = !Array.isArray(courses) || safeCourses.length !== courses.length;
  const nextCourses = safeCourses.map((course) => {
    if (!Array.isArray(course.linkedTaskIds) || course.linkedTaskIds.length === 0) {
      return course;
    }
    const filtered = course.linkedTaskIds.filter(
      (taskId) => typeof taskId === 'string' && remainingTaskIds.has(taskId),
    );
    if (filtered.length !== course.linkedTaskIds.length) {
      coursesChanged = true;
      return { ...course, linkedTaskIds: filtered };
    }
    return course;
  });

  const safeFocusLogs = Array.isArray(focusLogs)
    ? (focusLogs.filter(isPlainObject) as unknown as FocusLog[])
    : [];
  let focusLogsChanged = !Array.isArray(focusLogs) || safeFocusLogs.length !== focusLogs.length;
  const nextFocusLogs = safeFocusLogs.map((log) => {
    if (
      !log.taskId
      || (typeof log.taskId === 'string' && isTaskOrOccurrenceRemaining(log.taskId, remainingTaskIds))
    ) {
      return log;
    }
    focusLogsChanged = true;
    const { taskId: _removedTaskId, ...rest } = log;
    return rest;
  });

  const safeTasks = Array.isArray(tasks)
    ? (tasks.filter(isPlainObject) as unknown as Task[])
    : [];
  let tasksChanged = !Array.isArray(tasks) || safeTasks.length !== tasks.length;
  const nextTasks = safeTasks.map((task) => {
    if (
      !task.parentTaskId
      || (typeof task.parentTaskId === 'string' && remainingTaskIds.has(task.parentTaskId))
    ) {
      return task;
    }
    tasksChanged = true;
    const { parentTaskId: _removedParentTaskId, ...rest } = task;
    return rest;
  });

  return {
    progressRecords: progressRecordsChanged ? nextProgressRecords : progressRecords,
    progressRecordsChanged,
    taskOccurrences: taskOccurrencesChanged ? nextTaskOccurrences : taskOccurrences,
    taskOccurrencesChanged,
    courses: coursesChanged ? nextCourses : courses,
    coursesChanged,
    focusLogs: focusLogsChanged ? nextFocusLogs : focusLogs,
    focusLogsChanged,
    tasks: tasksChanged ? nextTasks : tasks,
    tasksChanged,
    anyChanged:
      progressRecordsChanged
      || taskOccurrencesChanged
      || coursesChanged
      || focusLogsChanged
      || tasksChanged,
  };
}
