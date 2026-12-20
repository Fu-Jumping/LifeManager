import type { Course, Semester } from '../types';

/**
 * 统一的课程-学期可见性判定（UI 与 Electron AI 工具共用）：
 * 1. 已软删课程或所属学期已软删的课程一律排除；
 * 2. 若存在当前活动学期，仅保留无学期/默认学期（'default'）或属于当前学期的课程。
 */
export const isCourseVisibleInSemester = (
  course: Course,
  currentSemester?: Semester | null,
  semesters?: readonly Semester[] | null,
): boolean => {
  if (course.deletedAt) {
    return false;
  }
  if (
    course.semesterId
    && semesters?.some((semester) => semester.id === course.semesterId && Boolean(semester.deletedAt))
  ) {
    return false;
  }
  if (!currentSemester) {
    return true;
  }
  if (!course.semesterId || course.semesterId === 'default') {
    return true;
  }
  return course.semesterId === currentSemester.id;
};
