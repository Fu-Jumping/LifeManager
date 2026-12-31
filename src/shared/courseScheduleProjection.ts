import type { Course, CourseException, CourseSchedule, Semester } from '../types';
import { isValidCalendarDate } from '../utils/logicalDate';
import { resolveSemesterWeekNumber } from '../utils/semesterWeek';
import {
  DEFAULT_SEMESTER_TOTAL_WEEKS,
  isCourseVisibleInSemester,
  resolveSemesterForWeek,
} from './courseVisibility';

export { DEFAULT_SEMESTER_TOTAL_WEEKS, isCourseVisibleInSemester };

/**
 * 规范化学期总周数至 [1, 52]，缺省或非法值回退为 DEFAULT_SEMESTER_TOTAL_WEEKS（16）。
 */
export const normalizeSemesterTotalWeeks = (totalWeeks?: number | null): number => {
  if (typeof totalWeeks !== 'number' || !Number.isFinite(totalWeeks) || totalWeeks <= 0) {
    return DEFAULT_SEMESTER_TOTAL_WEEKS;
  }
  return Math.min(52, Math.max(1, Math.floor(totalWeeks)));
};

/**
 * 由纯日历日期 YYYY-MM-DD 计算 ISO 星期（周一=1 .. 周日=7），非法日期返回 null。
 */
export const getIsoWeekdayFromDateStr = (dateStr: string): number | null => {
  if (!isValidCalendarDate(dateStr)) {
    return null;
  }
  const [year, month, day] = dateStr.split('-').map(Number);
  const dow = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  return dow === 0 ? 7 : dow;
};

/**
 * 兼容星期日 0 与 7 两种编码，判断排课时段星期是否命中目标 ISO 星期。
 */
export const weekdayMatchesSchedule = (scheduleDayOfWeek: number, isoWeekday: number): boolean => (
  scheduleDayOfWeek === isoWeekday || (isoWeekday === 7 && scheduleDayOfWeek === 0)
);

/**
 * 判断调停课例外是否作用于指定时段（未填 originalStartTime 视为整日例外）。
 */
export const courseExceptionMatchesSlot = (
  exception: Pick<CourseException, 'originalStartTime'>,
  slotStartTime?: string,
): boolean => {
  const origStart = typeof exception.originalStartTime === 'string'
    ? exception.originalStartTime.trim()
    : '';
  const targetStart = typeof slotStartTime === 'string' ? slotStartTime.trim() : '';
  if (!origStart || !targetStart) {
    return true;
  }
  return origStart === targetStart;
};

/**
 * 判断某课程排课在给定周次号（纯起止周 + 单双周）内是否活跃。
 */
export const isCourseActiveInWeek = (
  schedule: CourseSchedule,
  currentWeek: number,
): boolean => {
  if (!Number.isFinite(currentWeek) || !Number.isInteger(currentWeek)) return false;
  if (currentWeek < schedule.startWeek || currentWeek > schedule.endWeek) return false;
  if (schedule.weekType === 'odd' && currentWeek % 2 === 0) return false;
  if (schedule.weekType === 'even' && currentWeek % 2 !== 0) return false;
  return true;
};

/**
 * 多学期按目标日期自动匹配所属学期：
 * 1. 无未删除学期时返回 undefined（保留“未配置学期时不误藏单双周课”语义）；
 * 2. 若多学期均包含目标日期，优先 isCurrent，再按 startDate 最新、updatedAt 最新排序；
 * 3. 若目标日期落在所有学期之外，回退到全局当前/最新学期，避免休假周误判为每周生效。
 */
export const resolveSemesterForDate = (
  semesters: readonly Semester[] | null | undefined,
  dateStr: string,
  startOfWeek: 0 | 1 = 1,
): Semester | undefined => resolveSemesterForWeek(semesters, dateStr, startOfWeek);

/**
 * 判断某排课时段在指定学期周次内是否活跃。
 * 未配置学期（semester 为 null/undefined）时统一返回 true，避免误藏单双周课程。
 */
export const isCourseScheduleActiveInSemesterWeek = (
  schedule: CourseSchedule,
  weekNum: number,
  semester?: Semester | null,
): boolean => {
  if (!semester) {
    return true;
  }
  if (!Number.isFinite(weekNum) || !Number.isInteger(weekNum)) {
    return false;
  }
  const effectiveTotalWeeks = normalizeSemesterTotalWeeks(semester.totalWeeks);
  if (weekNum < 1 || weekNum > effectiveTotalWeeks) {
    return false;
  }
  return isCourseActiveInWeek(schedule, weekNum);
};

export interface ResolvedCourseExceptions {
  primary?: CourseException;
  cancel?: CourseException;
  modify?: CourseException;
  note?: CourseException;
}

/**
 * 解析指定课程在某日期某时段的调停课/备注例外：
 * 精确匹配 originalStartTime 优先于整日兜底例外；同优先级后者覆盖前者。
 */
export const resolveCourseExceptionsForDate = (
  courseExceptions: readonly CourseException[],
  courseId: string,
  dateStr: string,
  slotStartTime?: string,
): ResolvedCourseExceptions => {
  const targetStart = typeof slotStartTime === 'string' ? slotStartTime.trim() : '';
  let exactCancel: CourseException | undefined;
  let fallbackCancel: CourseException | undefined;
  let exactModify: CourseException | undefined;
  let fallbackModify: CourseException | undefined;
  let exactNote: CourseException | undefined;
  let fallbackNote: CourseException | undefined;

  for (const item of courseExceptions) {
    if (item.deletedAt || item.courseId !== courseId || item.originalDate !== dateStr) {
      continue;
    }
    const origStart = typeof item.originalStartTime === 'string' ? item.originalStartTime.trim() : '';
    if (targetStart && origStart && origStart !== targetStart) {
      continue;
    }
    const isExact = Boolean(targetStart && origStart === targetStart);
    if (item.type === 'cancel') {
      if (isExact) exactCancel = item;
      else fallbackCancel = item;
    } else if (item.type === 'modify') {
      if (isExact) exactModify = item;
      else fallbackModify = item;
    } else if (item.type === 'note') {
      if (isExact) exactNote = item;
      else fallbackNote = item;
    }
  }

  const cancel = exactCancel ?? fallbackCancel;
  const modify = exactModify ?? fallbackModify;
  const note = exactNote ?? fallbackNote;

  return {
    primary: cancel ?? modify ?? note,
    cancel,
    modify,
    note,
  };
};

export interface ResolvedCourseSession {
  course: Course;
  schedule: CourseSchedule;
  dateStr: string;
  originalDate: string;
  startTime: string;
  endTime: string;
  location: string;
  modifyException?: CourseException;
  noteException?: CourseException;
  cancelException?: CourseException;
  isRescheduledIn: boolean;
  cancelled: boolean;
}

export interface ResolveCourseSessionsForWeekParams {
  courses: readonly Course[];
  weekDates: readonly string[];
  courseExceptions?: readonly CourseException[];
  semester?: Semester | null;
  weekNum?: number;
  semesters?: readonly Semester[] | null;
  startOfWeek?: 0 | 1;
  includeCancelled?: boolean;
}

export interface ResolveCourseSessionsForDateParams {
  courses: readonly Course[];
  dateStr: string;
  courseExceptions?: readonly CourseException[];
  semester?: Semester | null;
  weekNum?: number;
  semesters?: readonly Semester[] | null;
  startOfWeek?: 0 | 1;
  includeCancelled?: boolean;
}

const pickNonEmptyText = (...values: Array<string | null | undefined>): string => {
  for (const value of values) {
    if (typeof value === 'string') {
      const trimmed = value.trim();
      if (trimmed.length > 0) {
        return trimmed;
      }
    }
  }
  return '';
};

const resolveSemesterWeekNumForDate = (
  dateStr: string,
  semester: Semester | null | undefined,
  startOfWeek: 0 | 1,
  overrideWeekNum?: number,
): number => {
  if (overrideWeekNum !== undefined) {
    return overrideWeekNum;
  }
  if (!semester || !isValidCalendarDate(semester.startDate) || !isValidCalendarDate(dateStr)) {
    return 0;
  }
  const week = resolveSemesterWeekNumber(semester.startDate, dateStr, startOfWeek);
  return week !== null && week >= 1 ? week : 0;
};

/**
 * 渲染端（周历）与主进程 AI 工具共用的课表周投影单一真源。
 * - 自动按日期匹配所属学期（显式传 semester 时以之为准，传 null 表示强制无学期视图）；
 * - 无学期时不过滤单双周课程；
 * - 跨日调入仅在原日期存在匹配活跃时段、或课程 schedule 为空时发射，绝不强行合成 08:00-09:30 幽灵课；
 * - 精确 originalStartTime 例外优先于整日兜底，校验 resolvedSlot.modify?.id === ex.id 防止旧 modify 重复发射；
 * - 合并 note?.newLocation，空字符串字段使用 || 回退原时段或课程默认值。
 */
export const resolveCourseSessionsForWeek = (
  params: ResolveCourseSessionsForWeekParams,
): ResolvedCourseSession[] => {
  const {
    courses,
    weekDates,
    courseExceptions = [],
    semester: semesterParam,
    weekNum: weekNumParam,
    semesters,
    startOfWeek: rawStartOfWeek = 1,
    includeCancelled = false,
  } = params;
  const startOfWeek: 0 | 1 = rawStartOfWeek === 0 ? 0 : 1;
  const validWeekDates = weekDates.filter((dateStr) => isValidCalendarDate(dateStr));
  if (validWeekDates.length === 0) {
    return [];
  }

  const weekDateSet = new Set(validWeekDates);
  const effectiveSemester = semesterParam !== undefined
    ? semesterParam
    : (resolveSemesterForDate(semesters, validWeekDates[0]!, startOfWeek) ?? null);
  const activeCourses = courses.filter((course) =>
    isCourseVisibleInSemester(course, effectiveSemester, semesters),
  );
  const activeCourseById = new Map(activeCourses.map((course) => [course.id, course] as const));
  const activeExceptions = courseExceptions.filter((item) => !item.deletedAt);
  const sessions: ResolvedCourseSession[] = [];

  for (const dateStr of validWeekDates) {
    const daySemester = semesterParam !== undefined
      ? semesterParam
      : (resolveSemesterForDate(semesters, dateStr, startOfWeek) ?? null);
    const dayCourses = daySemester === effectiveSemester
      ? activeCourses
      : courses.filter((course) => isCourseVisibleInSemester(course, daySemester, semesters));
    const dayWeekNum = resolveSemesterWeekNumForDate(dateStr, daySemester, startOfWeek, weekNumParam);
    const isoWeekday = getIsoWeekdayFromDateStr(dateStr);
    if (isoWeekday === null) continue;

    for (const course of dayCourses) {
      for (const schedule of course.schedule ?? []) {
        if (!isCourseScheduleActiveInSemesterWeek(schedule, dayWeekNum, daySemester)) continue;
        if (!weekdayMatchesSchedule(schedule.dayOfWeek, isoWeekday)) continue;

        const resolved = resolveCourseExceptionsForDate(
          activeExceptions,
          course.id,
          dateStr,
          schedule.startTime,
        );
        if (resolved.cancel) {
          if (includeCancelled) {
            sessions.push({
              course,
              schedule,
              dateStr,
              originalDate: dateStr,
              startTime: pickNonEmptyText(resolved.modify?.newStartTime, schedule.startTime),
              endTime: pickNonEmptyText(resolved.modify?.newEndTime, schedule.endTime),
              location: pickNonEmptyText(resolved.modify?.newLocation, resolved.note?.newLocation, schedule.location, course.defaultLocation),
              modifyException: resolved.modify,
              noteException: resolved.note,
              cancelException: resolved.cancel,
              isRescheduledIn: false,
              cancelled: true,
            });
          }
          continue;
        }

        const modify = resolved.modify;
        if (modify?.newDate && isValidCalendarDate(modify.newDate) && modify.newDate !== dateStr) {
          continue;
        }
        const note = resolved.note;
        sessions.push({
          course,
          schedule,
          dateStr,
          originalDate: dateStr,
          startTime: pickNonEmptyText(modify?.newStartTime, schedule.startTime),
          endTime: pickNonEmptyText(modify?.newEndTime, schedule.endTime),
          location: pickNonEmptyText(modify?.newLocation, note?.newLocation, schedule.location, course.defaultLocation),
          modifyException: modify,
          noteException: note,
          isRescheduledIn: false,
          cancelled: false,
        });
      }
    }
  }

  // 补齐从其他日期通过 modify(newDate) 调入目标日期（含学期外补课周）的课程时段。
  const emittedMovedKeys = new Set<string>();
  for (const ex of activeExceptions) {
    if (
      ex.type !== 'modify'
      || !ex.newDate
      || !isValidCalendarDate(ex.newDate)
      || !weekDateSet.has(ex.newDate)
      || ex.originalDate === ex.newDate
    ) {
      continue;
    }

    const targetSemester = semesterParam !== undefined
      ? semesterParam
      : (resolveSemesterForDate(semesters, ex.newDate, startOfWeek) ?? null);
    const origSemester = semesterParam === null
      ? null
      : (semesters && isValidCalendarDate(ex.originalDate)
        ? (resolveSemesterForDate(semesters, ex.originalDate, startOfWeek) ?? null)
        : targetSemester);
    let course = activeCourseById.get(ex.courseId);
    if (!course) {
      const candidate = courses.find((item) => item.id === ex.courseId);
      if (
        candidate
        && (
          (targetSemester !== effectiveSemester && isCourseVisibleInSemester(candidate, targetSemester, semesters))
          || (origSemester !== effectiveSemester && isCourseVisibleInSemester(candidate, origSemester, semesters))
        )
      ) {
        course = candidate;
      }
    }
    if (!course) continue;

    const origWeekday = getIsoWeekdayFromDateStr(ex.originalDate);
    if ((course.schedule ?? []).length === 0) {
      const resolvedFallback = resolveCourseExceptionsForDate(
        activeExceptions,
        course.id,
        ex.originalDate,
        ex.originalStartTime,
      );
      if (resolvedFallback.cancel || resolvedFallback.modify?.id !== ex.id) {
        continue;
      }
      const dedupeKey = `${course.id}::${ex.originalDate}::fallback::${ex.id}`;
      if (emittedMovedKeys.has(dedupeKey)) continue;
      emittedMovedKeys.add(dedupeKey);

      const targetWeekday = getIsoWeekdayFromDateStr(ex.newDate) ?? 1;
      const syntheticSchedule: CourseSchedule = {
        id: `exception-slot-${ex.id}`,
        dayOfWeek: targetWeekday,
        startTime: pickNonEmptyText(ex.originalStartTime, ex.newStartTime, '08:00'),
        endTime: pickNonEmptyText(ex.newEndTime, '09:30'),
        location: pickNonEmptyText(ex.newLocation, course.defaultLocation),
        weekType: 'all',
        startWeek: 1,
        endWeek: normalizeSemesterTotalWeeks((origSemester ?? targetSemester)?.totalWeeks),
      };
      sessions.push({
        course,
        schedule: syntheticSchedule,
        dateStr: ex.newDate,
        originalDate: ex.originalDate,
        startTime: pickNonEmptyText(ex.newStartTime, syntheticSchedule.startTime),
        endTime: pickNonEmptyText(ex.newEndTime, syntheticSchedule.endTime),
        location: pickNonEmptyText(ex.newLocation, resolvedFallback.note?.newLocation, course.defaultLocation),
        modifyException: ex,
        noteException: resolvedFallback.note,
        isRescheduledIn: true,
        cancelled: false,
      });
      continue;
    }

    if (origWeekday === null) {
      continue;
    }

    const origDaySlots = (course.schedule ?? []).filter((slot) => (
      weekdayMatchesSchedule(slot.dayOfWeek, origWeekday)
      && courseExceptionMatchesSlot(ex, slot.startTime)
    ));
    const origWeekNum = resolveSemesterWeekNumForDate(ex.originalDate, origSemester, startOfWeek);
    const matchedOriginSlots = origSemester
      ? origDaySlots.filter((slot) => isCourseScheduleActiveInSemesterWeek(slot, origWeekNum, origSemester))
      : origDaySlots;

    if (matchedOriginSlots.length === 0) {
      continue;
    }

    const hasOriginalStartTime = typeof ex.originalStartTime === 'string' && ex.originalStartTime.trim().length > 0;
    for (const matchedSlot of matchedOriginSlots) {
      const resolvedSlot = resolveCourseExceptionsForDate(
        activeExceptions,
        course.id,
        ex.originalDate,
        matchedSlot.startTime,
      );
      if (resolvedSlot.cancel || resolvedSlot.modify?.id !== ex.id) {
        continue;
      }
      const slotKey = matchedSlot.id || `${matchedSlot.dayOfWeek}-${matchedSlot.startTime}`;
      const dedupeKey = !hasOriginalStartTime && ex.newStartTime && matchedOriginSlots.length > 1
        ? `${course.id}::${ex.originalDate}::${ex.newDate}::${ex.newStartTime}`
        : `${course.id}::${ex.originalDate}::${slotKey}::${ex.newDate}`;
      if (emittedMovedKeys.has(dedupeKey)) continue;
      emittedMovedKeys.add(dedupeKey);

      sessions.push({
        course,
        schedule: matchedSlot,
        dateStr: ex.newDate,
        originalDate: ex.originalDate,
        startTime: pickNonEmptyText(ex.newStartTime, matchedSlot.startTime),
        endTime: pickNonEmptyText(ex.newEndTime, matchedSlot.endTime),
        location: pickNonEmptyText(ex.newLocation, resolvedSlot.note?.newLocation, matchedSlot.location, course.defaultLocation),
        modifyException: ex,
        noteException: resolvedSlot.note,
        isRescheduledIn: true,
        cancelled: false,
      });
    }
  }

  return sessions;
};

/**
 * 渲染端与 AI 端共用的单日课表投影，按开始时间升序返回。
 */
export const resolveCourseSessionsForDate = (
  params: ResolveCourseSessionsForDateParams,
): ResolvedCourseSession[] => (
  resolveCourseSessionsForWeek({
    ...params,
    weekDates: [params.dateStr],
  }).sort((left, right) => left.startTime.localeCompare(right.startTime))
);
