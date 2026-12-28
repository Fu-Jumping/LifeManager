import type { Course, Semester } from '../types';
import { isValidCalendarDate } from '../utils/logicalDate';
import { resolveSemesterWeekNumber } from '../utils/semesterWeek';

const MS_PER_DAY = 24 * 60 * 60 * 1000;
export const DEFAULT_SEMESTER_TOTAL_WEEKS = 16;

const parseCalendarDayUtcMs = (dateStr: string): number | null => {
  if (!isValidCalendarDate(dateStr)) {
    return null;
  }
  const [y, m, d] = dateStr.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
};

const formatUtcMsToYmd = (ms: number): string => {
  const d = new Date(ms);
  const year = d.getUTCFullYear();
  const month = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

const normalizeTotalWeeks = (totalWeeks?: number | null): number => {
  if (typeof totalWeeks !== 'number' || !Number.isFinite(totalWeeks) || totalWeeks <= 0) {
    return DEFAULT_SEMESTER_TOTAL_WEEKS;
  }
  return Math.min(52, Math.max(1, Math.floor(totalWeeks)));
};

const sortSemestersNewestFirst = (semesters: readonly Semester[]): Semester[] =>
  [...semesters].sort((left, right) => {
    const leftValid = isValidCalendarDate(left.startDate);
    const rightValid = isValidCalendarDate(right.startDate);
    if (leftValid !== rightValid) {
      return rightValid ? 1 : -1;
    }
    const dateCmp = String(right.startDate ?? '').localeCompare(String(left.startDate ?? ''));
    if (dateCmp !== 0) return dateCmp;
    return String(right.updatedAt ?? '').localeCompare(String(left.updatedAt ?? ''));
  });

export const getSemesterDateRange = (
  startDate: string,
  totalWeeks: number,
  startOfWeek: 0 | 1 = 1,
): { startDate: string; endDate: string } | null => {
  const startMs = parseCalendarDayUtcMs(startDate);
  if (startMs === null) {
    return null;
  }
  const normalizedStartOfWeek: 0 | 1 = startOfWeek === 0 ? 0 : 1;
  const startWeekOffset = ((new Date(startMs).getUTCDay() - normalizedStartOfWeek) + 7) % 7;
  const startWeekMs = startMs - startWeekOffset * MS_PER_DAY;
  const safeWeeks = normalizeTotalWeeks(totalWeeks);
  const endMs = startWeekMs + ((safeWeeks * 7) - 1) * MS_PER_DAY;
  return {
    startDate: formatUtcMsToYmd(startWeekMs),
    endDate: formatUtcMsToYmd(endMs),
  };
};

export const doSemesterDateRangesOverlap = (
  left: { startDate: string; totalWeeks: number },
  right: { startDate: string; totalWeeks: number },
  startOfWeek: 0 | 1 = 1,
): boolean => {
  const leftRange = getSemesterDateRange(left.startDate, left.totalWeeks, startOfWeek);
  const rightRange = getSemesterDateRange(right.startDate, right.totalWeeks, startOfWeek);
  if (!leftRange || !rightRange) {
    return false;
  }
  return leftRange.startDate <= rightRange.endDate && rightRange.startDate <= leftRange.endDate;
};

export const findOverlappingSemesterPairs = (
  semesters: readonly Semester[] | null | undefined,
  startOfWeek: 0 | 1 = 1,
): Array<[Semester, Semester]> => {
  const active = (semesters ?? []).filter((semester) => !semester.deletedAt);
  const pairs: Array<[Semester, Semester]> = [];
  for (let i = 0; i < active.length; i += 1) {
    for (let j = i + 1; j < active.length; j += 1) {
      if (doSemesterDateRangesOverlap(active[i]!, active[j]!, startOfWeek)) {
        pairs.push([active[i]!, active[j]!]);
      }
    }
  }
  return pairs;
};

/**
 * 按当前查看周解析匹配的活动学期：
 * 1. 无任何未删除学期时返回 undefined（保留“未配置学期时默认课程每周生效”规则）；
 * 2. 若某活跃学期的起止周覆盖当前查看周（1 <= weekNum <= totalWeeks），优先返回对应学期；
 * 3. 若当前周落在所有学期之外，回退到全局当前学期（避免跨学期或休假周退化成“每周生效”）。
 */
export const resolveSemesterForWeek = (
  semesters: readonly Semester[] | null | undefined,
  weekStartDate: string,
  startOfWeek: 0 | 1 = 1,
): Semester | undefined => {
  const activeSemesters = (semesters ?? []).filter((semester) => !semester.deletedAt);
  if (activeSemesters.length === 0) {
    return undefined;
  }

  const matching = activeSemesters.filter((semester) => {
    const weekNum = resolveSemesterWeekNumber(semester.startDate, weekStartDate, startOfWeek);
    if (weekNum === null || weekNum < 1) {
      return false;
    }
    return weekNum <= normalizeTotalWeeks(semester.totalWeeks);
  });

  if (matching.length > 0) {
    const currentInMatch = matching.filter((semester) => semester.isCurrent);
    const pool = currentInMatch.length > 0 ? currentInMatch : matching;
    return sortSemestersNewestFirst(pool)[0];
  }

  const currentSemesters = activeSemesters.filter((semester) => semester.isCurrent);
  const fallbackPool = currentSemesters.length > 0 ? currentSemesters : activeSemesters;
  return sortSemestersNewestFirst(fallbackPool)[0];
};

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
