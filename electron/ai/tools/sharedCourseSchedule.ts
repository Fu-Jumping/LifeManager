import type { Course, CourseException, DBData, Semester } from '../../../src/types';
import { isValidCalendarDate } from '../../../src/utils/logicalDate';
import { resolveSemesterWeekNumber } from '../../../src/utils/semesterWeek';
import {
  DEFAULT_SEMESTER_TOTAL_WEEKS,
  isCourseVisibleInSemester,
} from '../../../src/shared/courseVisibility';

export { DEFAULT_SEMESTER_TOTAL_WEEKS, isCourseVisibleInSemester };

export const normalizeSemesterTotalWeeks = (totalWeeks?: number | null): number => {
  if (typeof totalWeeks !== 'number' || !Number.isFinite(totalWeeks) || totalWeeks <= 0) {
    return DEFAULT_SEMESTER_TOTAL_WEEKS;
  }
  return Math.min(52, Math.max(1, Math.floor(totalWeeks)));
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
  const [year, month, day] = isoDate.split('-').map(Number);
  const dow = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  return dow === 0 ? 7 : dow;
};

const exceptionMatchesSlot = (ex: CourseException, slotStartTime: string): boolean => {
  const origStart = typeof ex.originalStartTime === 'string' ? ex.originalStartTime.trim() : '';
  return !origStart || origStart === slotStartTime;
};

const isSlotActiveOnDate = (
  slot: NonNullable<Course['schedule']>[number],
  isoWeekday: number,
  weekNumber: number | null,
): boolean => {
  const weekdayMatches = slot.dayOfWeek === isoWeekday
    || (isoWeekday === 7 && slot.dayOfWeek === 0);
  if (!weekdayMatches) {
    return false;
  }

  if (weekNumber !== null) {
    if (weekNumber < slot.startWeek || weekNumber > slot.endWeek) {
      return false;
    }
    if (slot.weekType === 'odd' && weekNumber % 2 === 0) {
      return false;
    }
    if (slot.weekType === 'even' && weekNumber % 2 !== 0) {
      return false;
    }
  } else if (slot.weekType !== 'all') {
    return false;
  }

  return true;
};

/**
 * 统一解析指定日期的有效课表（`readTools.ts` 与 `signatureTools.ts` 共享唯一真源）：
 * - 精准按 `originalStartTime` 匹配同日多时段课程的调停课例外，避免误伤另一时段；
 * - 正确识别通过 `newDate === isoDate` 调入当日的课程，并在原日期上隐藏已调走的时段。
 */
export const resolveScheduledCoursesForDate = (
  snapshot: DBData,
  isoDate: string,
  options?: { semesterOverride?: Semester | null },
): ResolvedDailyCourseItem[] => {
  const activeSemester = options?.semesterOverride !== undefined
    ? options.semesterOverride
    : selectActiveSemesterForRead(snapshot.semesters ?? []);
  const isoWeekday = getIsoWeekdayForRead(isoDate);
  const startOfWeek = snapshot.settings?.schedule?.startOfWeek === 0 ? 0 : 1;
  const weekNumber = activeSemester
    ? resolveSemesterWeekNumber(activeSemester.startDate, isoDate, startOfWeek)
    : null;

  const effectiveTotalWeeks = activeSemester
    ? normalizeSemesterTotalWeeks(activeSemester.totalWeeks)
    : 0;
  const isWithinSemester = activeSemester === null
    || (weekNumber !== null
      && weekNumber >= 1
      && weekNumber <= effectiveTotalWeeks);

  const activeCourses = (snapshot.courses ?? []).filter((course) =>
    isCourseVisibleInSemester(course, activeSemester, snapshot.semesters ?? []),
  );
  const activeCourseById = new Map(activeCourses.map((course) => [course.id, course] as const));
  const activeExceptions = (snapshot.courseExceptions ?? []).filter((ex) => isNotDeleted(ex));
  const items: ResolvedDailyCourseItem[] = [];

  if (isWithinSemester) {
    for (const course of activeCourses) {
      const courseExs = activeExceptions.filter(
        (ex) => ex.courseId === course.id && ex.originalDate === isoDate,
      );

      for (const slot of course.schedule ?? []) {
        if (!isSlotActiveOnDate(slot, isoWeekday, weekNumber)) {
          continue;
        }

        const slotExs = courseExs.filter((ex) => exceptionMatchesSlot(ex, slot.startTime));
        const cancelEx = [...slotExs].reverse().find((ex) => ex.type === 'cancel');
        const modifyEx = [...slotExs].reverse().find((ex) => ex.type === 'modify');
        const noteEx = [...slotExs].reverse().find((ex) => ex.type === 'note');

        // 若该时段被 modify 调到了其他日期，则在原日期上不再占时段（将在目标 newDate 渲染）。
        const movedToOtherDate = Boolean(
          !cancelEx
          && modifyEx?.newDate
          && isValidIsoDate(modifyEx.newDate)
          && modifyEx.newDate !== isoDate,
        );
        if (movedToOtherDate) {
          continue;
        }

        items.push({
          courseId: course.id,
          name: course.name,
          teacher: course.teacher ?? null,
          startTime: modifyEx?.newStartTime ?? slot.startTime,
          endTime: modifyEx?.newEndTime ?? slot.endTime,
          location: modifyEx?.newLocation ?? slot.location ?? course.defaultLocation ?? null,
          modified: Boolean(modifyEx),
          cancelled: Boolean(cancelEx),
          exceptionId: cancelEx?.id ?? modifyEx?.id ?? noteEx?.id ?? null,
          exceptionNote: modifyEx?.note ?? noteEx?.note ?? cancelEx?.reason ?? null,
          courseNote: course.note ?? null,
          linkedTaskIds: Array.isArray(course.linkedTaskIds) ? [...course.linkedTaskIds] : [],
        });
      }
    }
  }

  // 补齐从其他日期通过 modify(newDate === isoDate) 调入当日的课程时段。
  for (const ex of activeExceptions) {
    if (
      ex.type !== 'modify'
      || !ex.newDate
      || ex.newDate !== isoDate
      || ex.originalDate === isoDate
    ) {
      continue;
    }
    const course = activeCourseById.get(ex.courseId);
    if (!course) {
      continue;
    }
    const origValid = isValidIsoDate(ex.originalDate);
    const origWeekday = origValid ? getIsoWeekdayForRead(ex.originalDate) : null;
    const origWeekNumber = origValid && activeSemester
      ? resolveSemesterWeekNumber(activeSemester.startDate, ex.originalDate, startOfWeek)
      : null;
    const origWithinSemester = activeSemester === null
      || (origWeekNumber !== null
        && origWeekNumber >= 1
        && origWeekNumber <= effectiveTotalWeeks);
    const origDaySlots = origValid && origWeekday !== null && origWithinSemester
      ? (course.schedule ?? []).filter(
          (slot) =>
            isSlotActiveOnDate(slot, origWeekday, origWeekNumber)
            && exceptionMatchesSlot(ex, slot.startTime),
        )
      : [];
    const trimmedOrigStart =
      typeof ex.originalStartTime === 'string' ? ex.originalStartTime.trim() : '';
    const uniqueStartFallback =
      origDaySlots.length === 0 && trimmedOrigStart.length > 0
        ? (course.schedule ?? []).filter((slot) => slot.startTime === trimmedOrigStart)
        : [];
    const fallbackSlots = origDaySlots.length > 0
      ? origDaySlots
      : uniqueStartFallback.length === 1
        ? uniqueStartFallback
        : [];

    const sameOrigDateCancels = activeExceptions.filter(
      (other) =>
        other.type === 'cancel'
        && other.courseId === ex.courseId
        && other.originalDate === ex.originalDate,
    );

    if (fallbackSlots.length === 0) {
      if (sameOrigDateCancels.some((c) => !c.originalStartTime || c.originalStartTime === ex.originalStartTime)) {
        continue;
      }
      items.push({
        courseId: course.id,
        name: course.name,
        teacher: course.teacher ?? null,
        startTime: ex.newStartTime ?? '08:00',
        endTime: ex.newEndTime ?? '09:30',
        location: ex.newLocation ?? course.defaultLocation ?? null,
        modified: true,
        cancelled: false,
        exceptionId: ex.id,
        exceptionNote: ex.note ?? ex.reason ?? null,
        courseNote: course.note ?? null,
        linkedTaskIds: Array.isArray(course.linkedTaskIds) ? [...course.linkedTaskIds] : [],
      });
      continue;
    }

    for (const matchedSlot of fallbackSlots) {
      const isCancelled = sameOrigDateCancels.some((c) => exceptionMatchesSlot(c, matchedSlot.startTime));
      if (isCancelled) {
        continue;
      }
      items.push({
        courseId: course.id,
        name: course.name,
        teacher: course.teacher ?? null,
        startTime: ex.newStartTime ?? matchedSlot.startTime,
        endTime: ex.newEndTime ?? matchedSlot.endTime,
        location: ex.newLocation ?? matchedSlot.location ?? course.defaultLocation ?? null,
        modified: true,
        cancelled: false,
        exceptionId: ex.id,
        exceptionNote: ex.note ?? ex.reason ?? null,
        courseNote: course.note ?? null,
        linkedTaskIds: Array.isArray(course.linkedTaskIds) ? [...course.linkedTaskIds] : [],
      });
    }
  }

  return items.sort((left, right) => left.startTime.localeCompare(right.startTime));
};
