import type { Course, ProgressRecord, TaskOccurrenceRecord } from '../types';

export interface OrphanedTaskDependentsResult {
  progressRecords: ProgressRecord[];
  progressRecordsChanged: boolean;
  taskOccurrences: TaskOccurrenceRecord[];
  taskOccurrencesChanged: boolean;
  courses: Course[];
  coursesChanged: boolean;
  anyChanged: boolean;
}

/**
 * 清理已被永久删除任务遗留的子记录（进度流水、周期实例覆盖、课程关联任务 ID）。
 */
export function cleanupOrphanedTaskDependentsInCollections(opts: {
  remainingTaskIds: ReadonlySet<string>;
  progressRecords: ProgressRecord[];
  taskOccurrences: TaskOccurrenceRecord[];
  courses: Course[];
}): OrphanedTaskDependentsResult {
  const { remainingTaskIds, progressRecords, taskOccurrences, courses } = opts;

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

  return {
    progressRecords: progressRecordsChanged ? nextProgressRecords : progressRecords,
    progressRecordsChanged,
    taskOccurrences: taskOccurrencesChanged ? nextTaskOccurrences : taskOccurrences,
    taskOccurrencesChanged,
    courses: coursesChanged ? nextCourses : courses,
    coursesChanged,
    anyChanged: progressRecordsChanged || taskOccurrencesChanged || coursesChanged,
  };
}
