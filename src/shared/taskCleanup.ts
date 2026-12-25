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

  const nextProgressRecords = progressRecords.filter((record) =>
    remainingTaskIds.has(record.taskId),
  );
  const progressRecordsChanged = nextProgressRecords.length !== progressRecords.length;

  const nextTaskOccurrences = taskOccurrences.filter((record) =>
    remainingTaskIds.has(record.taskId),
  );
  const taskOccurrencesChanged = nextTaskOccurrences.length !== taskOccurrences.length;

  let coursesChanged = false;
  const nextCourses = courses.map((course) => {
    if (!Array.isArray(course.linkedTaskIds) || course.linkedTaskIds.length === 0) {
      return course;
    }
    const filtered = course.linkedTaskIds.filter((taskId) => remainingTaskIds.has(taskId));
    if (filtered.length !== course.linkedTaskIds.length) {
      coursesChanged = true;
      return { ...course, linkedTaskIds: filtered };
    }
    return course;
  });

  let focusLogsChanged = false;
  const nextFocusLogs = focusLogs.map((log) => {
    if (!log.taskId || isTaskOrOccurrenceRemaining(log.taskId, remainingTaskIds)) {
      return log;
    }
    focusLogsChanged = true;
    const { taskId: _removedTaskId, ...rest } = log;
    return rest;
  });

  let tasksChanged = false;
  const nextTasks = tasks.map((task) => {
    if (!task.parentTaskId || remainingTaskIds.has(task.parentTaskId)) {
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
