import type { DBData, Semester } from '../../../src/types';
import { isValidCalendarDate } from '../../../src/utils/logicalDate';
import {
  DEFAULT_SEMESTER_TOTAL_WEEKS,
  getIsoWeekdayFromDateStr,
  isCourseVisibleInSemester,
  normalizeSemesterTotalWeeks,
  resolveCourseExceptionsForDate,
  resolveCourseSessionsForDate,
  resolveSemesterForDate,
} from '../../../src/shared/courseScheduleProjection';

export {
  DEFAULT_SEMESTER_TOTAL_WEEKS,
  isCourseVisibleInSemester,
  normalizeSemesterTotalWeeks,
  resolveCourseExceptionsForDate,
  resolveSemesterForDate,
};

export interface ResolvedDailyCourseItem {
  courseId: string;
  name: string;
  teacher: string | null;
  startTime: string;
  endTime: string;
  location: string | null;
  modified: boolean;
  cancelled: boolean;
  exceptionId: string | null;
  exceptionNote: string | null;
  courseNote: string | null;
  linkedTaskIds: string[];
}

const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

const isNotDeleted = (item: { deletedAt?: string | null } | null | undefined): boolean =>
  Boolean(item) && !item?.deletedAt;

const isValidIsoDate = (value: unknown): value is string =>
  typeof value === 'string' && ISO_DATE_REGEX.test(value) && isValidCalendarDate(value);

export const selectActiveSemesterForRead = (semesters: readonly Semester[]): Semester | null => {
  const active = semesters.filter((sem) => isNotDeleted(sem) && isValidIsoDate(sem.startDate));
  if (active.length === 0) {
    return null;
  }
  const current = active.filter((sem) => sem.isCurrent);
  const pool = current.length > 0 ? current : active;
  return [...pool].sort((left, right) => {
    const dateCmp = right.startDate.localeCompare(left.startDate);
    if (dateCmp !== 0) return dateCmp;
    return String(right.updatedAt ?? '').localeCompare(String(left.updatedAt ?? ''));
  })[0]!;
};

export const getIsoWeekdayForRead = (isoDate: string): number => {
  const weekday = getIsoWeekdayFromDateStr(isoDate);
  if (weekday !== null) {
    return weekday;
  }
  const [year, month, day] = isoDate.split('-').map(Number);
  const dow = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  return dow === 0 ? 7 : dow;
};

/**
 * 统一解析指定日期的有效课表（`readTools.ts` 与 `signatureTools.ts` 共享唯一真源）：
 * 复用 `src/shared/courseScheduleProjection.ts`，与渲染端周历完全对齐：
 * - 多学期默认按目标日期自动匹配所属学期（显式传 `semesterOverride` 时以之为准）；
 * - 无学期时保留单/双周课程；
 * - 精准按 `originalStartTime` 匹配调停课例外，合并 `note.newLocation` 并避免幽灵课。
 */
export const resolveScheduledCoursesForDate = (
  snapshot: DBData,
  isoDate: string,
  options?: { semesterOverride?: Semester | null },
): ResolvedDailyCourseItem[] => {
  const startOfWeek: 0 | 1 = snapshot.settings?.schedule?.startOfWeek === 0 ? 0 : 1;
  const sessions = resolveCourseSessionsForDate({
    courses: snapshot.courses ?? [],
    dateStr: isoDate,
    courseExceptions: snapshot.courseExceptions ?? [],
    ...(options?.semesterOverride !== undefined
      ? { semester: options.semesterOverride }
      : { semesters: snapshot.semesters ?? [] }),
    startOfWeek,
    includeCancelled: true,
  });

  return sessions.map((session) => {
    const exceptionId = session.cancelException?.id
      ?? session.modifyException?.id
      ?? session.noteException?.id
      ?? null;
    const exceptionNote = session.cancelException
      ? (session.cancelException.reason ?? session.modifyException?.note ?? session.noteException?.note ?? null)
      : (session.modifyException?.note
        ?? session.noteException?.note
        ?? (session.isRescheduledIn ? session.modifyException?.reason ?? null : null)
        ?? null);

    return {
      courseId: session.course.id,
      name: session.course.name,
      teacher: session.course.teacher ?? null,
      startTime: session.startTime,
      endTime: session.endTime,
      location: session.location || null,
      modified: Boolean(session.modifyException),
      cancelled: session.cancelled,
      exceptionId,
      exceptionNote,
      courseNote: session.course.note ?? null,
      linkedTaskIds: Array.isArray(session.course.linkedTaskIds)
        ? [...session.course.linkedTaskIds]
        : [],
    };
  });
};
