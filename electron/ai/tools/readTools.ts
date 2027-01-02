import { isValidCalendarDate } from '../../../src/utils/logicalDate';
import {
  dedupeSleepRecordsByDate,
  hasMainNightSleepRecord,
  isNapOnlySleepRecord,
  resolveNetSleepDurationMinutes,
  resolveTotalNapDurationMinutes,
} from '../../../src/services/wellnessTrends';
import { isHabitDueOnDate } from '../../../src/utils/habitSchedule';
import { resolveSemesterWeekNumber } from '../../../src/utils/semesterWeek';
import { stripMarkdownToPlainText } from '../../../src/utils/markdownPlainText';
import {
  DEFAULT_SEMESTER_TOTAL_WEEKS,
  getIsoWeekdayForRead,
  isCourseVisibleInSemester,
  normalizeSemesterTotalWeeks,
  resolveCourseExceptionsForDate,
  resolveScheduledCoursesForDate,
  resolveSemesterForDate,
  selectActiveSemesterForRead,
} from './sharedCourseSchedule';
import {
  parseCountdownTarget,
  resolveCountdownNextTarget,
} from '../../../src/services/countdownMetrics';
import { containsSensitiveCredential } from '../memory/memoryGuards';
import type {
  AppSettings,
  AppSettingsPatch,
  Countdown,
  Course,
  CourseException,
  DailyJournal,
  DailyWater,
  DBData,
  DietRecord,
  FocusLog,
  Habit,
  HabitRecord,
  ProgressRecord,
  ReflectionLetter,
  Semester,
  Task,
  TaskOccurrenceRecord,
  WeeklyReview,
} from '../../../src/types';
import type {
  AgentMemoryRepository,
  MemoryType,
} from '../../storage/agentMemoryRepository';
import type {
  FtsIndexRepository,
  FtsRecordSearchResult,
  FtsRecordSourceType,
} from '../../storage/ftsIndexRepository';
import { redactSensitiveTokensOnly } from '../agent/replyStylePolish';
import type { AIWebSearchService } from '../webSearch';
import { formatCollectionDisplayName, WEB_SEARCH_STATUS_LABELS } from '../../../src/shared/ai/userFacingCopy';
import { mergeSettings } from '../../../src/shared/settings';
import {
  formatLocalDateFromIso,
  formatLogicalDate,
  normalizeDayStartHour,
  toLogicalDayMinutes,
} from '../../../src/utils/logicalDate';
import {
  resolveTasksForDate,
  resolveTasksForDateRange,
} from '../../../src/services/recurringTasks';
import {
  isProjectTask,
  shouldShowProjectInDailySummary,
} from '../../../src/services/projectRules';
import { fromMinutes, toMinutes } from '../../../src/utils/progressTime';
import type {
  AgentRegisteredTool,
  AgentToolValidationResult,
} from './toolContract';

export const projectPublicSettings = (rawSettings?: AppSettingsPatch | AppSettings) => {
  const merged = mergeSettings(rawSettings);
  const hasExportPath = Boolean(
    typeof merged.general.exportPath === 'string' && merged.general.exportPath.trim().length > 0,
  );
  return {
    general: {
      username: merged.general.username,
      theme: merged.general.theme,
      hasExportPath,
      exportPathSummary: hasExportPath ? '已配置默认导出目录' : '未配置默认导出目录',
      ...(merged.general.signature !== undefined ? { signature: merged.general.signature } : {}),
      ...(merged.general.greetings !== undefined ? { greetings: merged.general.greetings } : {}),
    },
    companion: merged.companion,
    schedule: {
      ...merged.schedule,
      dayStartHour: normalizeDayStartHour(merged.schedule.dayStartHour),
    },
    focus: {
      defaultDuration: merged.focus.defaultDuration,
      allowManualEntry: merged.focus.allowManualEntry,
      pomodoro: merged.focus.pomodoro,
      sounds: merged.focus.sounds,
      display: merged.focus.display,
    },
    notifications: merged.notifications,
    interface: {
      showSplashScreen: merged.interface.showSplashScreen,
      buttonSfxEnabled: merged.interface.buttonSfxEnabled,
      closeAction: merged.interface.closeAction,
      colorModePref: merged.interface.colorModePref,
      themeAccent: merged.interface.themeAccent,
      themeTimeAuto: merged.interface.themeTimeAuto,
      uiZoomFactor: merged.interface.uiZoomFactor,
    },
    diet: merged.diet,
    dailySummary: merged.dailySummary,
    ai: {
      enableStreaming: merged.ai.enableStreaming,
      allowWellnessWrites: merged.ai.allowWellnessWrites,
      replyLength: merged.ai.replyLength,
      ...(merged.ai.weeklyReflectionSchedule !== undefined
        ? { weeklyReflectionSchedule: merged.ai.weeklyReflectionSchedule }
        : {}),
    },
  };
};

export interface ReadToolsDeps {
  getSnapshot: () => DBData;
  ftsRepo?: FtsIndexRepository | null;
  memoryRepo?: AgentMemoryRepository | null;
  webSearch?: AIWebSearchService | null;
  getLiveFocusSnapshot?: () => unknown;
  /** 可选：返回当前主库快照代数/版本号，避免同快照重复执行全量 FTS 同步。 */
  getSnapshotGeneration?: () => number | string | null;
  /** 可选：返回自上次同步以来发生变化的集合键集合，供增量 FTS 同步缩小扫描范围。 */
  getDirtyFtsCollections?: () => ReadonlySet<keyof DBData> | null;
  now?: () => string;
}

const QUERYABLE_COLLECTIONS = [
  'tasks',
  'habits',
  'habitRecords',
  'focusLogs',
  'sleepRecords',
  'dietRecords',
  'dietFavorites',
  'waterRecords',
  'countdowns',
  'courses',
  'semesters',
  'courseExceptions',
  'progressRecords',
  'weeklyReviews',
] as const;

type QueryableCollection = (typeof QUERYABLE_COLLECTIONS)[number];

const QUERYABLE_COLLECTION_SET = new Set<string>(QUERYABLE_COLLECTIONS);
const SORT_BY_VALUES = new Set(['date', 'updatedAt', 'createdAt', 'duration']);
const AGGREGATE_VALUES = new Set(['none', 'count', 'sumDuration', 'avgQuality', 'groupByStatus']);
const FTS_SOURCE_TYPES = new Set<FtsRecordSourceType>([
  'journal',
  'task',
  'weeklyReview',
  'reflectionLetter',
]);
const MEMORY_TYPES = new Set<MemoryType>(['episodic', 'semantic', 'procedural']);

const MS_PER_DAY = 86_400_000;
const MAX_READ_DATE_SPAN_DAYS = 3660;
const MAX_RECURRING_PRUNE_SPAN_DAYS = 366;
const MIN_SAFE_UTC_DAY_MS = Date.UTC(100, 0, 1);
const MAX_SAFE_UTC_DAY_MS = Date.UTC(9999, 11, 31);
const MAX_WEB_QUERY_LENGTH = 300;
const PRIVATE_QUERY_PATTERNS: readonly RegExp[] = [
  /(?<![a-zA-Z0-9+.-])[a-zA-Z]:[\\/][^\s]+/,
  /%(?:APPDATA|LOCALAPPDATA|USERPROFILE|HOMEPATH|TEMP|TMP)%/i,
  /(?:^|\s)\/(?:Users|home|etc|var|Windows)\/[^\s]+/i,
  /file:\/\//i,
  /\b(?:sk|tvly)-[A-Za-z0-9_-]{8,}\b/,
  /\bBearer\s+[A-Za-z0-9._-]{8,}\b/i,
  /\b(?:127\.0\.0\.1|localhost|0\.0\.0\.0)(?::\d+)?\b/i,
  /\b(?:lifeLog|sleepRecords|dietRecords|waterRecords|aiSecretStore|aiMemoryCards|aiChatMessages|aiChatSessions|user_profile_fields|agent_pending_runs)\b/,
];

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isValidIsoDate = (value: unknown): value is string =>
  typeof value === 'string' && isValidCalendarDate(value);

const addDays = (isoDate: string, deltaDays: number): string => {
  const [year, month, day] = isoDate.split('-').map(Number);
  const utcMs = Math.max(
    MIN_SAFE_UTC_DAY_MS,
    Math.min(MAX_SAFE_UTC_DAY_MS, Date.UTC(year, month - 1, day) + deltaDays * MS_PER_DAY),
  );
  return new Date(utcMs).toISOString().slice(0, 10);
};

const normalizeCountdownTargetIsoDate = (
  rawTargetDate: unknown,
  explicitIsAllDay?: boolean,
): string | null => {
  if (typeof rawTargetDate !== 'string') {
    return null;
  }
  const parsed = parseCountdownTarget(rawTargetDate, explicitIsAllDay);
  return parsed.isValid() ? parsed.format('YYYY-MM-DD') : null;
};

const resolveCountdownEffectiveIsoDate = (
  item: Pick<Countdown, 'targetDate' | 'isAllDay' | 'repeatYearly'>,
  anchorDate: string,
  dayStartHour?: number,
): string | null => {
  const resolved = resolveCountdownNextTarget(item.targetDate, {
    now: anchorDate,
    isAllDay: item.isAllDay,
    dayStartHour,
    repeatYearly: Boolean(item.repeatYearly),
  });
  return resolved.isValid() ? resolved.format('YYYY-MM-DD') : null;
};

const diffDays = (fromDate: string, toDate: string): number | null => {
  const fromNorm = normalizeCountdownTargetIsoDate(fromDate);
  const toNorm = normalizeCountdownTargetIsoDate(toDate);
  if (!fromNorm || !toNorm) {
    return null;
  }
  const [y1, m1, d1] = fromNorm.split('-').map(Number);
  const [y2, m2, d2] = toNorm.split('-').map(Number);
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / MS_PER_DAY);
};

export const resolveLogicalTodayDate = (
  primaryNowIso?: string,
  secondaryNowIso?: string,
  dayStartHour?: number,
): string => {
  const normalizedHour = normalizeDayStartHour(dayStartHour);
  if (typeof primaryNowIso === 'string') {
    const formatted = formatLocalDateFromIso(primaryNowIso, normalizedHour);
    if (formatted) {
      return formatted;
    }
  }
  if (typeof secondaryNowIso === 'string') {
    const formatted = formatLocalDateFromIso(secondaryNowIso, normalizedHour);
    if (formatted) {
      return formatted;
    }
  }
  return formatLogicalDate(undefined, normalizedHour);
};

const clampInt = (
  value: unknown,
  defaultValue: number,
  min: number,
  max: number,
): number | null => {
  if (value === undefined) {
    return defaultValue;
  }
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return null;
  }
  return Math.max(min, Math.min(max, Math.trunc(value)));
};

const validateDateRangeArg = (
  rawRange: unknown,
): { ok: true; value?: { start?: string; end?: string } } | { ok: false; error: string } => {
  if (rawRange === undefined) {
    return { ok: true, value: undefined };
  }
  if (!isPlainObject(rawRange)) {
    return { ok: false, error: 'dateRange 必须是对象' };
  }
  const start = rawRange.start;
  const end = rawRange.end;
  if (start !== undefined && !isValidIsoDate(start)) {
    return { ok: false, error: 'dateRange.start 必须是合法的 YYYY-MM-DD 日期' };
  }
  if (end !== undefined && !isValidIsoDate(end)) {
    return { ok: false, error: 'dateRange.end 必须是合法的 YYYY-MM-DD 日期' };
  }
  if (start !== undefined && end !== undefined && start > end) {
    return { ok: false, error: 'dateRange.start 不能晚于 dateRange.end' };
  }
  return {
    ok: true,
    value: {
      ...(start !== undefined ? { start } : {}),
      ...(end !== undefined ? { end } : {}),
    },
  };
};

const hasMeaningfulJournalEntry = (entry: DailyJournal | null | undefined): boolean => {
  if (!entry) return false;
  const text = typeof entry.lifeLog === 'string' ? entry.lifeLog.trim() : '';
  const mood = typeof entry.mood === 'string' ? entry.mood.trim() : '';
  return text.length > 0 || mood.length > 0 || Boolean(entry.starred);
};

const isNotDeleted = (item: unknown): boolean => {
  if (!item || typeof item !== 'object') {
    return false;
  }
  const deletedAt = (item as { deletedAt?: unknown }).deletedAt;
  return deletedAt === undefined || deletedAt === null || deletedAt === '';
};

const getTaskAnchorSpan = (task: Task): { start: string; end: string } | null => {
  const isSpanTask = task.dateMode === 'range' || task.dateMode === 'progress';
  const start = isSpanTask
    ? (task.startDate || task.planDate)
    : (task.planDate || task.startDate);
  if (!start) {
    return null;
  }
  const end =
    task.endDate && (!task.planDate || isSpanTask)
      ? task.endDate
      : start;
  return {
    start,
    end: end >= start ? end : start,
  };
};

const matchesDateRange = (
  collection: QueryableCollection,
  item: Record<string, unknown>,
  range?: { start?: string; end?: string },
  dayStartHour?: number,
  startOfWeek: 0 | 1 = 1,
): boolean => {
  if (!range || (!range.start && !range.end)) {
    return true;
  }
  const { start, end } = range;
  const inSingleDate = (dateValue: unknown): boolean => {
    if (typeof dateValue !== 'string' || !dateValue) {
      return false;
    }
    if (start && dateValue < start) {
      return false;
    }
    if (end && dateValue > end) {
      return false;
    }
    return true;
  };
  const inSpan = (spanStart: string, spanEnd: string): boolean => {
    if (start && spanEnd < start) {
      return false;
    }
    if (end && spanStart > end) {
      return false;
    }
    return true;
  };

  switch (collection) {
    case 'tasks': {
      const task = item as unknown as Task;
      if (isProjectTask(task) && !task.endDate) {
        const projStart = task.startDate || task.planDate;
        if (!projStart || task.archived) {
          return false;
        }
        if (task.status === 'completed' || task.projectMeta?.status === 'completed') {
          const projEnd = task.projectMeta?.completedAt && task.projectMeta.completedAt >= projStart
            ? task.projectMeta.completedAt
            : projStart;
          return inSpan(projStart, projEnd);
        }
        return !end || projStart <= end;
      }
      const span = getTaskAnchorSpan(task);
      return span ? inSpan(span.start, span.end) : false;
    }
    case 'habitRecords':
    case 'focusLogs':
    case 'sleepRecords':
    case 'dietRecords':
    case 'waterRecords':
    case 'progressRecords':
      return inSingleDate(item.date);
    case 'weeklyReviews': {
      const review = item as unknown as WeeklyReview;
      if (!review.startDate || !review.endDate) {
        return false;
      }
      return inSpan(review.startDate, review.endDate);
    }
    case 'countdowns': {
      const countdown = item as unknown as Countdown;
      const effectiveTarget = countdown.repeatYearly && start
        ? resolveCountdownEffectiveIsoDate(countdown, start, dayStartHour)
        : normalizeCountdownTargetIsoDate(countdown.targetDate, countdown.isAllDay);
      return inSingleDate(effectiveTarget);
    }
    case 'courseExceptions': {
      const ex = item as unknown as CourseException;
      return inSingleDate(ex.originalDate) || (Boolean(ex.newDate) && inSingleDate(ex.newDate));
    }
    case 'semesters': {
      const sem = item as unknown as Semester;
      if (!isValidIsoDate(sem.startDate)) {
        return false;
      }
      const totalWeeks = normalizeSemesterTotalWeeks(sem.totalWeeks);
      const semStartWeekday = getIsoWeekdayForRead(sem.startDate);
      const semStartOffset = ((semStartWeekday === 7 ? 0 : semStartWeekday) - startOfWeek + 7) % 7;
      const week1Start = addDays(sem.startDate, -semStartOffset);
      const semEnd = addDays(week1Start, totalWeeks * 7 - 1);
      return inSpan(week1Start, semEnd);
    }
    case 'habits': {
      const createdDate = typeof item.createdAt === 'string'
        ? formatLocalDateFromIso(item.createdAt, dayStartHour)
        : '';
      if (!createdDate) return true;
      // 习惯是长期持续的实体：只要在查询区间结束前（含当日）已创建即可命中，无需强制创建日落在区间内
      if (end && createdDate > end) return false;
      return true;
    }
    case 'courses':
    case 'dietFavorites': {
      // 课程由 records.query 排课展开过滤；常吃收藏为长期收藏库，不受日期范围裁切。
      return true;
    }
  }
};

const courseBelongsToDeletedSemester = (
  course: Course,
  semesters: readonly Semester[] | undefined,
): boolean => {
  const semId = typeof course.semesterId === 'string' ? course.semesterId.trim() : '';
  if (!semId || semId === 'default') {
    return false;
  }
  const list = semesters ?? [];
  const hasActiveMatch = list.some((sem) => sem.id === semId && isNotDeleted(sem));
  if (hasActiveMatch) {
    return false;
  }
  return list.some((sem) => sem.id === semId && !isNotDeleted(sem));
};

const getSemesterWeek1Bounds = (
  semester: Semester,
  startOfWeek: 0 | 1,
): { week1Start: string; semEnd: string; effectiveTotalWeeks: number } => {
  const effectiveTotalWeeks = normalizeSemesterTotalWeeks(semester.totalWeeks);
  const semStartWeekday = getIsoWeekdayForRead(semester.startDate);
  const semStartOffset = ((semStartWeekday === 7 ? 0 : semStartWeekday) - startOfWeek + 7) % 7;
  const week1Start = addDays(semester.startDate, -semStartOffset);
  const semEnd = addDays(week1Start, effectiveTotalWeeks * 7 - 1);
  return { week1Start, semEnd, effectiveTotalWeeks };
};

const courseMatchesDateSpan = (
  course: Course,
  snapshot: DBData,
  range?: { start?: string; end?: string },
  includeDeleted = false,
): boolean => {
  if (!includeDeleted && courseBelongsToDeletedSemester(course, snapshot.semesters)) {
    return false;
  }
  if (!range || (!range.start && !range.end)) {
    return true;
  }
  const rangeStart = range.start ?? null;
  const rangeEnd = range.end ?? null;
  const inRange = (date: string): boolean =>
    (!rangeStart || date >= rangeStart) && (!rangeEnd || date <= rangeEnd);

  if (!Array.isArray(course.schedule) || course.schedule.length === 0) {
    const dayStartHour = snapshot.settings?.schedule?.dayStartHour;
    const createdDate = typeof course.createdAt === 'string'
      ? formatLocalDateFromIso(course.createdAt, dayStartHour)
      : '';
    return Boolean(createdDate && inRange(createdDate));
  }

  const startOfWeek: 0 | 1 = snapshot.settings?.schedule?.startOfWeek === 0 ? 0 : 1;
  const allSemesters = snapshot.semesters ?? [];
  const activeSemesters = allSemesters.filter((sem) => isNotDeleted(sem) && isValidIsoDate(sem.startDate));
  const explicitSemId = typeof course.semesterId === 'string' ? course.semesterId.trim() : '';
  const isDefaultSemesterCourse = !explicitSemId || explicitSemId === 'default';
  const courseSemester = !isDefaultSemesterCourse
    ? activeSemesters.find((sem) => sem.id === explicitSemId)
    : undefined;

  let candidateSemesters: Semester[];
  if (courseSemester) {
    candidateSemesters = [courseSemester];
  } else if (isDefaultSemesterCourse && activeSemesters.length > 0) {
    const overlapping = activeSemesters.filter((sem) => {
      const { week1Start, semEnd } = getSemesterWeek1Bounds(sem, startOfWeek);
      return (!rangeStart || semEnd >= rangeStart) && (!rangeEnd || week1Start <= rangeEnd);
    });
    if (overlapping.length > 0) {
      candidateSemesters = overlapping;
    } else {
      const anchorDate = rangeStart ?? rangeEnd;
      const resolved = (anchorDate ? resolveSemesterForDate(activeSemesters, anchorDate, startOfWeek) : undefined)
        ?? selectActiveSemesterForRead(activeSemesters);
      candidateSemesters = resolved ? [resolved] : [];
    }
  } else {
    const anchorDate = rangeStart ?? rangeEnd;
    const fallback = (anchorDate ? resolveSemesterForDate(activeSemesters, anchorDate, startOfWeek) : undefined)
      ?? selectActiveSemesterForRead(activeSemesters);
    candidateSemesters = fallback ? [fallback] : [];
  }

  const visibleSemesters = candidateSemesters.filter((sem) =>
    isCourseVisibleInSemester(course, sem, allSemesters),
  );
  if (candidateSemesters.length > 0 && visibleSemesters.length === 0) {
    return false;
  }
  if (
    candidateSemesters.length === 0
    && !isCourseVisibleInSemester(course, null, allSemesters)
  ) {
    return false;
  }

  const activeExceptions = (snapshot.courseExceptions ?? []).filter(
    (ex) => ex && isNotDeleted(ex) && ex.courseId === course.id,
  );

  // 1) 单独检查通过 modify(newDate) 调入查询区间 [start, end] 的跨日调课例外。
  const movedInDates = new Set<string>();
  for (const ex of activeExceptions) {
    if (
      ex.type === 'modify'
      && ex.newDate
      && isValidIsoDate(ex.newDate)
      && ex.newDate !== ex.originalDate
      && inRange(ex.newDate)
    ) {
      movedInDates.add(ex.newDate);
    }
  }
  for (const targetDate of movedInDates) {
    const scheduled = resolveScheduledCoursesForDate(
      snapshot,
      targetDate,
      courseSemester ? { semesterOverride: courseSemester } : undefined,
    );
    if (scheduled.some((item) => item.courseId === course.id)) {
      return true;
    }
  }

  const isSlotMovedAwayOnDate = (slotStartTime: string, date: string): boolean => {
    const resolved = resolveCourseExceptionsForDate(activeExceptions, course.id, date, slotStartTime);
    return Boolean(
      !resolved.cancel
      && resolved.modify?.newDate
      && isValidIsoDate(resolved.modify.newDate)
      && resolved.modify.newDate !== date,
    );
  };

  // 2) 对常规排课做数学区间求交（消除 62 天硬截断），并覆盖多学期跨区间或仅指定 end 的查询。
  if (visibleSemesters.length > 0) {
    for (const sem of visibleSemesters) {
      const { week1Start, effectiveTotalWeeks } = getSemesterWeek1Bounds(sem, startOfWeek);
      for (const slot of course.schedule) {
        const slotStartWeek = Math.max(1, Math.floor(slot.startWeek));
        const slotEndWeek = Math.min(effectiveTotalWeeks, Math.floor(slot.endWeek));
        if (slotStartWeek > slotEndWeek) continue;

        const dayOffset = ((slot.dayOfWeek - startOfWeek) + 7) % 7;
        let minWeek = slotStartWeek;
        if (rangeStart) {
          const delta = diffDays(week1Start, rangeStart);
          if (delta === null) continue;
          minWeek = Math.max(minWeek, Math.ceil((delta - dayOffset) / 7) + 1);
        }
        let maxWeek = slotEndWeek;
        if (rangeEnd) {
          const delta = diffDays(week1Start, rangeEnd);
          if (delta === null) continue;
          maxWeek = Math.min(maxWeek, Math.floor((delta - dayOffset) / 7) + 1);
        }
        if (minWeek > maxWeek) continue;

        const step = slot.weekType === 'all' ? 1 : 2;
        let firstWeek = minWeek;
        if (slot.weekType === 'odd' && firstWeek % 2 === 0) firstWeek += 1;
        if (slot.weekType === 'even' && firstWeek % 2 !== 0) firstWeek += 1;

        for (let week = firstWeek; week <= maxWeek; week += step) {
          const occDate = addDays(week1Start, (week - 1) * 7 + dayOffset);
          if (inRange(occDate) && !isSlotMovedAwayOnDate(slot.startTime, occDate)) {
            return true;
          }
        }
      }
    }
    return false;
  }

  // 无活动学期：保留全部单/双周课程（与 courseScheduleProjection.ts / resolveScheduledCoursesForDate 一致）。
  const windowStart = rangeStart ?? addDays(rangeEnd!, -6);
  const windowEnd = rangeEnd ?? addDays(rangeStart!, 6);
  const checkSpanDays = Math.min(14, Math.max(0, diffDays(windowStart, windowEnd) ?? 0) + 1);
  for (const slot of course.schedule) {
    for (let offset = 0; offset < checkSpanDays; offset += 1) {
      const checkDate = addDays(windowStart, offset);
      const isoWeekday = getIsoWeekdayForRead(checkDate);
      const weekdayMatches = slot.dayOfWeek === isoWeekday || (isoWeekday === 7 && slot.dayOfWeek === 0);
      if (weekdayMatches && inRange(checkDate) && !isSlotMovedAwayOnDate(slot.startTime, checkDate)) {
        return true;
      }
    }
  }
  return false;
};

const matchesStatusFilter = (
  collection: QueryableCollection,
  item: Record<string, unknown>,
  status?: string,
): boolean => {
  if (!status) {
    return true;
  }
  if (status === 'deleted') {
    if (collection === 'waterRecords') {
      const water = item as unknown as DailyWater;
      return !isNotDeleted(item) || (water.intakes ?? []).some((intake) => !isNotDeleted(intake));
    }
    return !isNotDeleted(item);
  }
  switch (collection) {
    case 'tasks':
      return item.status === status;
    case 'habits':
      if (status === 'archived') return item.archived === true;
      if (status === 'active') return item.archived !== true;
      return true;
    case 'habitRecords':
      if (status === 'completed') return item.completed === true;
      if (status === 'incomplete' || status === 'uncompleted') return item.completed !== true;
      return true;
    case 'courseExceptions':
      return item.type === status;
    case 'semesters':
      if (status === 'current') return item.isCurrent === true;
      if (status === 'inactive') return item.isCurrent !== true;
      return true;
    case 'dietRecords':
      return item.type === status;
    default:
      return true;
  }
};

const TASK_SCENE_ZH_ALIASES: Record<string, string> = {
  study: '学习',
  life: '生活',
  internship: '实习 工作',
  club: '社团 组织',
  self_growth: '自我成长 健身 健康',
  finance: '财务 理财',
};

const collectSearchableText = (
  collection: QueryableCollection,
  item: Record<string, unknown>,
  taskById?: ReadonlyMap<string, Task>,
): string => {
  const pick = (...fields: unknown[]): string =>
    fields
      .flatMap((field) => (Array.isArray(field) ? field : [field]))
      .filter((val): val is string => typeof val === 'string' && val.length > 0)
      .join(' ');

  switch (collection) {
    case 'tasks': {
      const sceneAlias =
        typeof item.scene === 'string' ? TASK_SCENE_ZH_ALIASES[item.scene] : undefined;
      return pick(item.title, item.description, item.scene, sceneAlias, item.quadrant);
    }
    case 'habits':
      return pick(item.title, item.unit);
    case 'habitRecords':
      return pick(item.note, item.habitId);
    case 'focusLogs':
      return pick(item.tag, item.content, item.taskId, item.habitId);
    case 'sleepRecords':
      return pick(item.memo, item.tags);
    case 'dietRecords':
      return pick(item.name, item.type, item.feeling, item.tags);
    case 'dietFavorites':
      return pick(item.name, item.tags);
    case 'waterRecords':
      return pick(item.date);
    case 'countdowns':
      return pick(item.title, item.category, item.motto);
    case 'courses':
      return pick(item.name, item.teacher, item.defaultLocation, item.note);
    case 'semesters':
      return pick(item.name);
    case 'courseExceptions':
      return pick(item.reason, item.note, item.type);
    case 'progressRecords': {
      const ownerTask = typeof item.taskId === 'string' ? taskById?.get(item.taskId) : undefined;
      return pick(
        item.title,
        item.note,
        item.unit,
        item.taskId,
        ownerTask?.title,
        ownerTask?.progressConfig?.unit,
      );
    }
    case 'weeklyReviews':
      return pick(item.content, item.nextWeekPlan);
  }
};

const getPrimaryDateKey = (
  collection: QueryableCollection,
  item: Record<string, unknown>,
  dayStartHour?: number,
): string => {
  switch (collection) {
    case 'tasks': {
      const task = item as unknown as Task;
      return task.planDate
        || task.startDate
        || (task.createdAt ? formatLocalDateFromIso(task.createdAt, dayStartHour) : '');
    }
    case 'habitRecords':
    case 'focusLogs':
    case 'sleepRecords':
    case 'dietRecords':
    case 'waterRecords':
    case 'progressRecords':
      return typeof item.date === 'string' ? item.date : '';
    case 'weeklyReviews':
    case 'semesters':
      return typeof item.startDate === 'string' ? item.startDate : '';
    case 'countdowns':
      return typeof item.targetDate === 'string' ? item.targetDate : '';
    case 'courseExceptions':
      return typeof item.originalDate === 'string' ? item.originalDate : '';
    case 'habits':
    case 'courses':
    case 'dietFavorites':
      return typeof item.createdAt === 'string'
        ? formatLocalDateFromIso(item.createdAt, dayStartHour)
        : '';
  }
};

const getDurationValue = (
  collection: QueryableCollection,
  item: Record<string, unknown>,
): number => {
  switch (collection) {
    case 'focusLogs':
    case 'sleepRecords':
      return typeof item.duration === 'number' && Number.isFinite(item.duration)
        ? item.duration
        : 0;
    case 'tasks': {
      const task = item as unknown as Task;
      if (typeof task.timeSpent === 'number' && Number.isFinite(task.timeSpent) && task.timeSpent > 0) {
        return task.timeSpent;
      }
      if (typeof task.estimatedTime === 'number' && Number.isFinite(task.estimatedTime)) {
        return task.estimatedTime;
      }
      return 0;
    }
    case 'progressRecords': {
      const rec = item as unknown as ProgressRecord;
      return rec.unitType === 'minute' && Number.isFinite(rec.delta) ? rec.delta : 0;
    }
    default:
      return 0;
  }
};

const normalizeReadableProgressConfig = (
  progressConfig: NonNullable<Task['progressConfig']>,
  taskTimeSpent?: number,
): {
  type: 'time' | 'count';
  total: number;
  unit: string;
  currentCount: number;
  currentMinutes?: number;
  totalMinutes?: number;
} => {
  const isTimeNonDay = progressConfig.type === 'time' && progressConfig.unit !== '天';
  const rawCurrent = progressConfig.currentCount;
  const normalizedRawCurrent =
    typeof rawCurrent === 'number' && Number.isFinite(rawCurrent) && rawCurrent >= 0
      ? rawCurrent
      : 0;
  // 非天单位的计时型项目以 task.timeSpent 为权威分钟真源，避免仅更新 timeSpent 后读到陈旧 currentCount。
  const effectiveMinutes =
    isTimeNonDay
    && typeof taskTimeSpent === 'number'
    && Number.isFinite(taskTimeSpent)
    && taskTimeSpent >= 0
      ? taskTimeSpent
      : normalizedRawCurrent;
  const currentCount = isTimeNonDay
    ? fromMinutes(effectiveMinutes, progressConfig.unit)
    : normalizedRawCurrent;
  const rawTotal = progressConfig.total;
  const legacyTarget = (progressConfig as unknown as { targetCount?: unknown }).targetCount;
  const total = typeof rawTotal === 'number' && Number.isFinite(rawTotal) && rawTotal > 0
    ? rawTotal
    : typeof legacyTarget === 'number' && Number.isFinite(legacyTarget) && legacyTarget > 0
      ? legacyTarget
      : Math.max(1, currentCount);
  return {
    type: progressConfig.type,
    total,
    unit: progressConfig.unit,
    currentCount,
    ...(isTimeNonDay
      ? {
          currentMinutes: Math.round(effectiveMinutes),
          totalMinutes: toMinutes(total, progressConfig.unit),
        }
      : {}),
  };
};

const compactCollectionItem = (
  collection: QueryableCollection,
  item: Record<string, unknown>,
  includeDeleted = false,
): Record<string, unknown> => {
  if (collection === 'tasks') {
    const task = item as unknown as Task;
    const {
      deletedAt,
      progressConfig,
      ...rest
    } = task;
    return {
      ...rest,
      ...(includeDeleted ? { deletedAt: deletedAt ?? null } : {}),
      ...(progressConfig
        ? {
            progressSummary: normalizeReadableProgressConfig(progressConfig, task.timeSpent),
          }
        : {}),
    };
  }

  if (collection === 'dietRecords') {
    const record = item as unknown as DietRecord;
    const { deletedAt, image, calories, ...rest } = record;
    const normalizedCalories = typeof calories === 'number' && Number.isFinite(calories) && calories >= 0
      ? Math.round(calories)
      : undefined;
    return {
      ...rest,
      ...(normalizedCalories !== undefined ? { calories: normalizedCalories } : {}),
      ...(includeDeleted ? { deletedAt: deletedAt ?? null } : {}),
      ...(image ? { hasImage: true } : {}),
    };
  }

  if (collection === 'waterRecords') {
    const water = item as unknown as DailyWater;
    const visibleIntakes = includeDeleted
      ? (water.intakes ?? [])
      : (water.intakes ?? []).filter((intake) => isNotDeleted(intake));
    return {
      id: water.id,
      date: water.date,
      amount: water.amount,
      goal: water.goal,
      intakeCount: visibleIntakes.length,
      intakes: visibleIntakes.map((intake) => ({
        intakeId: intake.intakeId,
        amount: intake.amount,
        time: intake.time,
        ...(includeDeleted ? { deletedAt: intake.deletedAt ?? null } : {}),
      })),
      ...(includeDeleted ? { deletedAt: water.deletedAt ?? null } : {}),
      updatedAt: water.updatedAt,
    };
  }

  const cloned = { ...item };
  if (!includeDeleted) {
    delete cloned.deletedAt;
  }
  return cloned;
};

const computeCollectionAggregate = (
  collection: QueryableCollection,
  items: readonly Record<string, unknown>[],
  aggregate: string,
): unknown => {
  if (aggregate === 'none') {
    return null;
  }
  if (aggregate === 'count') {
    return { count: items.length };
  }
  if (aggregate === 'sumDuration') {
    const totalDurationMinutes = items.reduce(
      (sum, item) => sum + getDurationValue(collection, item),
      0,
    );
    return {
      count: items.length,
      totalDurationMinutes: Math.round(totalDurationMinutes * 100) / 100,
    };
  }
  if (aggregate === 'avgQuality') {
    const qualities = items
      .map((item) => {
        if (collection === 'sleepRecords') return item.quality;
        if (collection === 'dietRecords') return item.healthScore;
        return item.quality ?? item.healthScore;
      })
      .filter((val): val is number => typeof val === 'number' && Number.isFinite(val));
    return {
      count: qualities.length,
      avgQuality: qualities.length > 0
        ? Math.round((qualities.reduce((sum, val) => sum + val, 0) / qualities.length) * 100) / 100
        : null,
    };
  }
  if (aggregate === 'groupByStatus') {
    const groups: Record<string, number> = {};
    for (const item of items) {
      let key = 'all';
      if (collection === 'tasks' && typeof item.status === 'string') {
        key = item.status;
      } else if (collection === 'habits') {
        key = item.archived ? 'archived' : 'active';
      } else if (collection === 'habitRecords') {
        key = item.completed ? 'completed' : 'incomplete';
      } else if (collection === 'courseExceptions' && typeof item.type === 'string') {
        key = item.type;
      } else if (collection === 'dietRecords' && typeof item.type === 'string') {
        key = item.type;
      } else if (collection === 'semesters') {
        key = item.isCurrent ? 'current' : 'inactive';
      }
      groups[key] = (groups[key] ?? 0) + 1;
    }
    return groups;
  }
  return null;
};

const extractSnippet = (text: string, maxLength = 160): string => {
  const compact = stripMarkdownToPlainText(text).replace(/\s+/g, ' ').trim();
  if (compact.length <= maxLength) {
    return compact;
  }
  return `${compact.slice(0, maxLength - 1)}…`;
};

const buildExcerptAroundQuery = (
  rawText: string,
  terms: readonly string[],
  maxLength = 160,
): string => {
  const compact = stripMarkdownToPlainText(rawText).replace(/\s+/g, ' ').trim();
  if (!compact) {
    return '';
  }
  if (compact.length <= maxLength) {
    return compact;
  }
  const lower = compact.toLowerCase();
  let matchIndex = -1;
  for (const term of terms) {
    const idx = lower.indexOf(term.toLowerCase());
    if (idx >= 0) {
      matchIndex = idx;
      break;
    }
  }
  if (matchIndex < 0) {
    return `${compact.slice(0, maxLength - 3)}...`;
  }
  const start = Math.max(0, matchIndex - 40);
  const end = Math.min(compact.length, start + maxLength);
  const prefix = start > 0 ? '...' : '';
  const suffix = end < compact.length ? '...' : '';
  return `${prefix}${compact.slice(start, end)}${suffix}`;
};

const extractReflectionLetterText = (letter: ReflectionLetter): string => {
  const parts: string[] = [];
  for (const obs of letter.observations ?? []) {
    if (typeof obs?.text === 'string' && obs.text.trim()) {
      parts.push(obs.text.trim());
    }
  }
  if (letter.suggestedAction?.title) parts.push(letter.suggestedAction.title);
  if (letter.suggestedAction?.note) parts.push(letter.suggestedAction.note);
  if (letter.suggestedAction?.rewrittenTitle) parts.push(letter.suggestedAction.rewrittenTitle);
  if (letter.lastWeekReview?.comment) parts.push(letter.lastWeekReview.comment);
  if (letter.encouragement) parts.push(letter.encouragement);
  return parts.join('\n');
};

const fallbackSearchSnapshotRecords = (
  snapshot: DBData,
  options: {
    query: string;
    sourceTypes?: readonly FtsRecordSourceType[];
    startDate?: string;
    endDate?: string;
    limit: number;
  },
): FtsRecordSearchResult[] => {
  const trimmed = options.query.trim().toLowerCase();
  if (!trimmed) {
    return [];
  }
  const terms = [...new Set(trimmed.split(/\s+/).filter(Boolean))];
  const allowedSources = options.sourceTypes && options.sourceTypes.length > 0
    ? new Set<FtsRecordSourceType>(options.sourceTypes)
    : null;

  interface CandidateDoc {
    recordKey: string;
    sourceType: FtsRecordSourceType;
    recordDate: string;
    recordEndDate: string;
    title: string;
    rawText: string;
  }

  const docs: CandidateDoc[] = [];

  if (!allowedSources || allowedSources.has('journal')) {
    for (const [dateKey, journal] of Object.entries(snapshot.journals ?? {})) {
      if (!journal) continue;
      const rawText = [journal.lifeLog ?? '', journal.mood ?? ''].filter((s) => s.trim()).join('\n');
      if (!rawText) continue;
      const recordDate = journal.date || dateKey;
      docs.push({
        recordKey: `journal:${recordDate}`,
        sourceType: 'journal',
        recordDate,
        recordEndDate: recordDate,
        title: journal.mood ? `日记 ${recordDate} (${journal.mood})` : `日记 ${recordDate}`,
        rawText,
      });
    }
  }

  if (!allowedSources || allowedSources.has('task')) {
    for (const task of snapshot.tasks ?? []) {
      if (!task || !isNotDeleted(task)) continue;
      const rawText = [task.title ?? '', task.description ?? ''].filter((s) => s.trim()).join('\n');
      if (!rawText) continue;
      const span = getTaskAnchorSpan(task);
      const recordDate = span?.start
        ?? (task.createdAt ? formatLocalDateFromIso(task.createdAt, snapshot.settings?.schedule?.dayStartHour) : '');
      let recordEndDate = span?.end ?? recordDate;
      if (isProjectTask(task) && !task.endDate && recordDate) {
        if (task.status === 'completed' || task.projectMeta?.status === 'completed') {
          recordEndDate = task.projectMeta?.completedAt && task.projectMeta.completedAt >= recordDate
            ? task.projectMeta.completedAt
            : recordDate;
        } else if (!task.archived) {
          recordEndDate = '9999-12-31';
        }
      }
      docs.push({
        recordKey: `task:${task.id}`,
        sourceType: 'task',
        recordDate,
        recordEndDate: recordEndDate && recordEndDate >= recordDate ? recordEndDate : recordDate,
        title: task.title ?? '',
        rawText,
      });
    }
  }

  if (!allowedSources || allowedSources.has('weeklyReview')) {
    for (const review of snapshot.weeklyReviews ?? []) {
      if (!review || !isNotDeleted(review)) continue;
      const rawText = [review.content ?? '', review.nextWeekPlan ?? ''].filter((s) => s.trim()).join('\n');
      if (!rawText) continue;
      const recordDate = review.startDate ?? '';
      const recordEndDate = review.endDate && review.endDate >= recordDate ? review.endDate : recordDate;
      docs.push({
        recordKey: `weeklyReview:${review.id}`,
        sourceType: 'weeklyReview',
        recordDate,
        recordEndDate,
        title: `周复盘 ${review.startDate} ~ ${review.endDate}`,
        rawText,
      });
    }
  }

  if (!allowedSources || allowedSources.has('reflectionLetter')) {
    for (const letter of snapshot.reflectionLetters ?? []) {
      if (!letter || !isNotDeleted(letter)) continue;
      const rawText = extractReflectionLetterText(letter);
      if (!rawText) continue;
      const recordDate = letter.weekStart ?? '';
      const recordEndDate = letter.weekEnd && letter.weekEnd >= recordDate ? letter.weekEnd : recordDate;
      docs.push({
        recordKey: `reflectionLetter:${letter.id}`,
        sourceType: 'reflectionLetter',
        recordDate,
        recordEndDate,
        title: `一周回顾信 ${letter.weekStart} ~ ${letter.weekEnd}`,
        rawText,
      });
    }
  }

  const scored: FtsRecordSearchResult[] = [];
  for (const doc of docs) {
    if (options.startDate && (!doc.recordEndDate || doc.recordEndDate < options.startDate)) {
      continue;
    }
    if (options.endDate && (!doc.recordDate || doc.recordDate > options.endDate)) {
      continue;
    }

    const safeTitle = redactSensitiveTokensOnly(doc.title);
    const safeRawText = redactSensitiveTokensOnly(doc.rawText);
    const titleLower = safeTitle.toLowerCase();
    const combinedLower = `${titleLower}\n${safeRawText.toLowerCase()}`;
    const fullMatched = combinedLower.includes(trimmed);
    const termHits = terms.filter((term) => combinedLower.includes(term)).length;
    if (!fullMatched && termHits === 0) {
      continue;
    }
    const titleBoost = titleLower.includes(trimmed) ? 1.5 : 0;
    const score = Math.round(((fullMatched ? 1 : termHits / terms.length) + titleBoost) * 1000) / 1000;
    scored.push({
      recordKey: doc.recordKey,
      sourceType: doc.sourceType,
      recordDate: doc.recordDate,
      title: safeTitle,
      excerpt: buildExcerptAroundQuery(safeRawText, terms),
      score,
      matchSource: 'like',
    });
  }

  scored.sort((left, right) => {
    if (Math.abs(right.score - left.score) > 1e-6) {
      return right.score - left.score;
    }
    return right.recordDate.localeCompare(left.recordDate);
  });

  return scored.slice(0, options.limit);
};

const isTaskPlannedOnDate = (task: Task, date: string, dayStartHour = 0): boolean => {
  if (!isNotDeleted(task) || task.archived || task.dateMode === 'recurring') {
    return false;
  }
  if (isProjectTask(task) && !task.endDate) {
    return shouldShowProjectInDailySummary(task, date, dayStartHour);
  }
  const span = getTaskAnchorSpan(task);
  if (!span) {
    return false;
  }
  return span.start <= date && span.end >= date;
};

const isTaskOverdueOnDate = (task: Task, date: string): boolean => {
  if (!isNotDeleted(task) || task.archived || task.dateMode === 'recurring' || task.recurringRule) {
    return false;
  }
  if (task.status === 'completed' || (task.status as string) === 'done' || (task.status as string) === 'cancelled') {
    return false;
  }
  if (task.dateMode === 'progress' && !task.endDate) {
    return false;
  }
  const span = getTaskAnchorSpan(task);
  return Boolean(span && isValidIsoDate(span.end) && span.end < date);
};

/**
 * 构建全套只读数据工具（`riskTier: 'read'`, `readOnly: true`）。
 *
 * 覆盖：结构化记录查询与聚合、全文检索、日记范围读取、当日全维快照、
 * 离散记忆检索、用户画像读取、以及受隐私守卫保护的联网检索。
 */
export const createReadTools = (deps: ReadToolsDeps): AgentRegisteredTool[] => {
  let lastSyncedFtsGeneration: number | string | null = null;

  const recordsQueryTool: AgentRegisteredTool = {
    definition: {
      name: 'records.query',
      description: '查询或聚合本地记录（includeDeleted=true 可查回收站）。',
      parameters: {
        type: 'object',
        required: ['collection'],
        properties: {
          collection: { type: 'string', enum: [...QUERYABLE_COLLECTIONS] },
          dateRange: {
            type: 'object',
            properties: {
              start: { type: 'string' },
              end: { type: 'string' },
            },
          },
          status: { type: 'string' },
          keyword: { type: 'string' },
          includeDeleted: { type: 'boolean' },
          sortBy: { type: 'string', enum: ['date', 'updatedAt', 'createdAt', 'duration'] },
          sortOrder: { type: 'string', enum: ['asc', 'desc'] },
          limit: { type: 'number' },
          offset: { type: 'number' },
          aggregate: { type: 'string', enum: ['none', 'count', 'sumDuration', 'avgQuality', 'groupByStatus'] },
        },
      },
    },
    riskTier: 'read',
    readOnly: true,
    validateArgs: (args): AgentToolValidationResult => {
      if (typeof args.collection !== 'string' || !QUERYABLE_COLLECTION_SET.has(args.collection)) {
        return {
          ok: false,
          error: `collection 必须是合法集合之一：${QUERYABLE_COLLECTIONS.join(', ')}`,
        };
      }
      const dateRangeRes = validateDateRangeArg(args.dateRange);
      if (!dateRangeRes.ok) {
        return dateRangeRes;
      }
      if (
        args.collection === 'tasks'
        && dateRangeRes.value?.start
        && dateRangeRes.value?.end
      ) {
        const spanDays = (diffDays(dateRangeRes.value.start, dateRangeRes.value.end) ?? 0) + 1;
        if (spanDays > MAX_READ_DATE_SPAN_DAYS) {
          return {
            ok: false,
            error: `查询任务（含重复任务展开）的日期跨度不能超过 ${MAX_READ_DATE_SPAN_DAYS} 天（约 10 年），请缩小 dateRange 范围后重试`,
          };
        }
      }
      if (args.status !== undefined && typeof args.status !== 'string') {
        return { ok: false, error: 'status 必须是字符串' };
      }
      if (args.keyword !== undefined && typeof args.keyword !== 'string') {
        return { ok: false, error: 'keyword 必须是字符串' };
      }
      if (args.includeDeleted !== undefined && typeof args.includeDeleted !== 'boolean') {
        return { ok: false, error: 'includeDeleted 必须是布尔值' };
      }
      if (args.sortBy !== undefined && (typeof args.sortBy !== 'string' || !SORT_BY_VALUES.has(args.sortBy))) {
        return { ok: false, error: 'sortBy 必须是 date | updatedAt | createdAt | duration' };
      }
      if (args.sortOrder !== undefined && args.sortOrder !== 'asc' && args.sortOrder !== 'desc') {
        return { ok: false, error: 'sortOrder 必须是 asc | desc' };
      }
      if (args.aggregate !== undefined && (typeof args.aggregate !== 'string' || !AGGREGATE_VALUES.has(args.aggregate))) {
        return { ok: false, error: 'aggregate 必须是 none | count | sumDuration | avgQuality | groupByStatus' };
      }
      const limit = clampInt(args.limit, 20, 1, 100);
      if (limit === null) {
        return { ok: false, error: 'limit 必须是有效数字' };
      }
      const offset = clampInt(args.offset, 0, 0, 100_000);
      if (offset === null) {
        return { ok: false, error: 'offset 必须是有效数字' };
      }

      return {
        ok: true,
        normalized: {
          collection: args.collection,
          ...(dateRangeRes.value ? { dateRange: dateRangeRes.value } : {}),
          ...(typeof args.status === 'string' && args.status.trim() ? { status: args.status.trim() } : {}),
          ...(typeof args.keyword === 'string' && args.keyword.trim() ? { keyword: args.keyword.trim() } : {}),
          ...(args.includeDeleted === true ? { includeDeleted: true } : {}),
          sortBy: args.sortBy ?? 'date',
          sortOrder: args.sortOrder ?? 'desc',
          limit,
          offset,
          aggregate: args.aggregate ?? 'none',
        },
      };
    },
    execute: async (args) => {
      const snapshot = deps.getSnapshot();
      const collection = args.collection as QueryableCollection;
      const dateRange = args.dateRange as { start?: string; end?: string } | undefined;
      const status = args.status as string | undefined;
      const keyword = (args.keyword as string | undefined)?.toLowerCase();
      const sortBy = (args.sortBy as string) ?? 'date';
      const sortOrder = (args.sortOrder as 'asc' | 'desc') ?? 'desc';
      const limit = args.limit as number;
      const offset = args.offset as number;
      const aggregate = (args.aggregate as string) ?? 'none';
      const includeDeleted = args.includeDeleted === true || status === 'deleted';

      const dayStartHour = snapshot.settings?.schedule?.dayStartHour;
      const startOfWeek = snapshot.settings?.schedule?.startOfWeek;
      const rawList = (snapshot[collection] ?? []) as unknown[];
      const taskById = collection === 'progressRecords'
        ? new Map<string, Task>((snapshot.tasks ?? []).map((t) => [t.id, t]))
        : undefined;
      const recurringWindow = collection === 'tasks' && dateRange && (dateRange.start || dateRange.end)
        ? {
            start: dateRange.start ?? addDays(dateRange.end!, -30),
            end: dateRange.end ?? addDays(dateRange.start!, 30),
            defaultedBound: !dateRange.start || !dateRange.end,
          }
        : null;
      let effectiveRecurringStart = recurringWindow?.start;
      let effectiveRecurringEnd = recurringWindow?.end;
      let recurringPruned = false;
      if (recurringWindow) {
        const spanDays = (diffDays(recurringWindow.start, recurringWindow.end) ?? 0) + 1;
        if (spanDays > MAX_READ_DATE_SPAN_DAYS) {
          return {
            kind: 'blocked',
            code: 'invalid_args',
            message: `查询任务（含重复任务展开）的日期跨度不能超过 ${MAX_READ_DATE_SPAN_DAYS} 天（约 10 年），请缩小 dateRange 范围后重试`,
            recoverable: true,
          };
        }
        if (spanDays > MAX_RECURRING_PRUNE_SPAN_DAYS) {
          recurringPruned = true;
          if (sortOrder === 'asc') {
            effectiveRecurringEnd = addDays(recurringWindow.start, MAX_RECURRING_PRUNE_SPAN_DAYS - 1);
          } else {
            effectiveRecurringStart = addDays(recurringWindow.end, -(MAX_RECURRING_PRUNE_SPAN_DAYS - 1));
          }
        }
      }

      const baseItems: Record<string, unknown>[] =
        collection === 'tasks' && recurringWindow
          ? [
              ...rawList
                .filter((entry): entry is Record<string, unknown> => (
                  Boolean(entry) && typeof entry === 'object' && (includeDeleted || isNotDeleted(entry))
                ))
                .filter((item) => (
                  (item as unknown as Task).dateMode !== 'recurring' || !isNotDeleted(item)
                ))
                .filter((item) => matchesDateRange(collection, item, dateRange, dayStartHour, startOfWeek)),
              ...(resolveTasksForDateRange(snapshot, {
                startDate: effectiveRecurringStart!,
                endDate: effectiveRecurringEnd!,
                startOfWeek,
              }) as unknown as Record<string, unknown>[]),
            ]
          : rawList
              .filter((entry): entry is Record<string, unknown> => (
                Boolean(entry)
                && typeof entry === 'object'
                && (
                  includeDeleted
                  || isNotDeleted(entry)
                  // 归档习惯在 UI (archiveHabit) 与 AI 工具 (habit.archive) 中均同时写入 archived: true 与 deletedAt，
                  // 查询 status='archived' 时必须返回真实已归档习惯，同时仍屏蔽非归档的普通软删记录。
                  || (collection === 'habits' && status === 'archived' && (entry as { archived?: unknown }).archived === true)
                )
              ))
              .filter((item) => (
                collection === 'courses'
                  ? courseMatchesDateSpan(item as unknown as Course, snapshot, dateRange, includeDeleted)
                  : matchesDateRange(collection, item, dateRange, dayStartHour, startOfWeek)
              ));
      const filtered = baseItems
        .filter((item) => matchesStatusFilter(collection, item, status))
        .filter((item) => {
          if (!keyword) return true;
          return collectSearchableText(collection, item, taskById).toLowerCase().includes(keyword);
        });

      const sorted = [...filtered].sort((left, right) => {
        let cmp = 0;
        if (sortBy === 'duration') {
          cmp = getDurationValue(collection, left) - getDurationValue(collection, right);
        } else if (sortBy === 'updatedAt') {
          const l = String(left.updatedAt ?? left.createdAt ?? '');
          const r = String(right.updatedAt ?? right.createdAt ?? '');
          cmp = l.localeCompare(r);
        } else if (sortBy === 'createdAt') {
          const l = String(left.createdAt ?? '');
          const r = String(right.createdAt ?? '');
          cmp = l.localeCompare(r);
        } else {
          const l = getPrimaryDateKey(collection, left, dayStartHour);
          const r = getPrimaryDateKey(collection, right, dayStartHour);
          cmp = l.localeCompare(r);
        }
        if (cmp === 0) {
          cmp = String(left.id ?? '').localeCompare(String(right.id ?? ''));
        }
        return sortOrder === 'asc' ? cmp : -cmp;
      });

      const paged = sorted.slice(offset, offset + limit);
      const compactItems = paged.map((item) => compactCollectionItem(collection, item, includeDeleted));
      const aggregateResult = computeCollectionAggregate(collection, filtered, aggregate);

      const summaryHints: string[] = [];
      if (recurringWindow?.defaultedBound) {
        summaryHints.push(
          `重复任务默认按 ${recurringWindow.start} ~ ${recurringWindow.end} 的 30 天窗口展开${aggregate !== 'none' ? '，统计不含窗口外实例' : ''}；如需更长范围请同时提供 start 与 end`,
        );
      }
      if (recurringPruned) {
        summaryHints.push(
          `日期跨度超过 ${MAX_RECURRING_PRUNE_SPAN_DAYS} 天，重复任务仅展开 ${effectiveRecurringStart} ~ ${effectiveRecurringEnd} 区间，建议缩小 dateRange`,
        );
      }

      return {
        kind: 'ok',
        data: {
          collection,
          items: compactItems,
          total: filtered.length,
          returned: compactItems.length,
          offset,
          aggregateResult,
          ...(recurringWindow
            ? {
                recurringWindow: {
                  start: effectiveRecurringStart!,
                  end: effectiveRecurringEnd!,
                  defaultedBound: recurringWindow.defaultedBound,
                  ...(recurringPruned ? { pruned: true } : {}),
                },
              }
            : {}),
        },
        summary: `已查看${formatCollectionDisplayName(collection)}：共符合 ${filtered.length} 条，当前查看 ${compactItems.length} 条。${summaryHints.length > 0 ? `（${summaryHints.join('；')}。）` : ''}`,
      };
    },
  };

  const recordsSearchFulltextTool: AgentRegisteredTool = {
    definition: {
      name: 'records.search_fulltext',
      description: '全文检索日记、任务、周复盘与回顾信。',
      parameters: {
        type: 'object',
        required: ['query'],
        properties: {
          query: { type: 'string' },
          sourceTypes: {
            type: 'array',
            items: {
              type: 'string',
              enum: ['journal', 'task', 'weeklyReview', 'reflectionLetter'],
            },
          },
          startDate: { type: 'string' },
          endDate: { type: 'string' },
          limit: { type: 'number' },
        },
      },
    },
    riskTier: 'read',
    readOnly: true,
    validateArgs: (args): AgentToolValidationResult => {
      if (typeof args.query !== 'string' || args.query.trim().length === 0) {
        return { ok: false, error: 'query 必须是非空字符串' };
      }
      let sourceTypes: FtsRecordSourceType[] | undefined;
      if (args.sourceTypes !== undefined) {
        if (!Array.isArray(args.sourceTypes)) {
          return { ok: false, error: 'sourceTypes 必须是字符串数组' };
        }
        for (const item of args.sourceTypes) {
          if (typeof item !== 'string' || !FTS_SOURCE_TYPES.has(item as FtsRecordSourceType)) {
            return { ok: false, error: `不支持的 sourceType：${String(item)}` };
          }
        }
        sourceTypes = [...new Set(args.sourceTypes as FtsRecordSourceType[])];
      }
      if (args.startDate !== undefined && !isValidIsoDate(args.startDate)) {
        return { ok: false, error: 'startDate 必须是合法的 YYYY-MM-DD 日期' };
      }
      if (args.endDate !== undefined && !isValidIsoDate(args.endDate)) {
        return { ok: false, error: 'endDate 必须是合法的 YYYY-MM-DD 日期' };
      }
      if (
        typeof args.startDate === 'string'
        && typeof args.endDate === 'string'
        && args.startDate > args.endDate
      ) {
        return { ok: false, error: 'startDate 不能晚于 endDate' };
      }
      const limit = clampInt(args.limit, 20, 1, 50);
      if (limit === null) {
        return { ok: false, error: 'limit 必须是有效数字' };
      }

      return {
        ok: true,
        normalized: {
          query: args.query.trim(),
          ...(sourceTypes ? { sourceTypes } : {}),
          ...(args.startDate ? { startDate: args.startDate } : {}),
          ...(args.endDate ? { endDate: args.endDate } : {}),
          limit,
        },
      };
    },
    execute: async (args) => {
      const query = args.query as string;
      const sourceTypes = args.sourceTypes as FtsRecordSourceType[] | undefined;
      const startDate = args.startDate as string | undefined;
      const endDate = args.endDate as string | undefined;
      const limit = args.limit as number;

      if (deps.ftsRepo) {
        let indexMayBeStale = false;
        if (typeof deps.ftsRepo.syncRecordsFromSnapshot === 'function') {
          const snapshotGen = deps.getSnapshotGeneration?.() ?? null;
          const shouldSkipSync = snapshotGen !== null && snapshotGen === lastSyncedFtsGeneration;
          if (!shouldSkipSync) {
            const dirtyCollections = deps.getDirtyFtsCollections?.() ?? null;
            try {
              deps.ftsRepo.syncRecordsFromSnapshot(
                deps.getSnapshot(),
                dirtyCollections ? { collections: dirtyCollections } : undefined,
              );
              if (snapshotGen !== null) {
                lastSyncedFtsGeneration = snapshotGen;
              }
            } catch (error) {
              indexMayBeStale = true;
              console.warn('[readTools] FTS sync before search failed:', error);
            }
          }
        }
        try {
          const results = deps.ftsRepo.searchRecords({
            query,
            sourceTypes,
            startDate,
            endDate,
            limit,
          }).map((item) => ({
            ...item,
            title: redactSensitiveTokensOnly(item.title),
            excerpt: redactSensitiveTokensOnly(item.excerpt),
          }));
          return {
            kind: 'ok',
            data: {
              query,
              results,
              total: results.length,
              usedFts: true,
              ...(indexMayBeStale ? { indexMayBeStale: true } : {}),
            },
            summary: `全文索引检索「${query}」命中 ${results.length} 条记录。${indexMayBeStale ? '（注意：索引同步失败，结果可能不包含最新改动。）' : ''}`,
          };
        } catch (error) {
          console.warn('[readTools] FTS searchRecords failed, falling back to snapshot search:', error);
        }
      }

      const snapshot = deps.getSnapshot();
      const results = fallbackSearchSnapshotRecords(snapshot, {
        query,
        sourceTypes,
        startDate,
        endDate,
        limit,
      });

      return {
        kind: 'ok',
        data: {
          query,
          results,
          total: results.length,
          usedFts: false,
        },
        summary: `关键词「${query}」共找到 ${results.length} 条本地记录。`,
      };
    },
  };

  const journalReadRangeTool: AgentRegisteredTool = {
    definition: {
      name: 'journal.read_range',
      description: '读取日期范围内的日记（摘要或正文）。',
      parameters: {
        type: 'object',
        properties: {
          startDate: { type: 'string' },
          endDate: { type: 'string' },
          mode: { type: 'string', enum: ['summary_list', 'full_entries'] },
          sortOrder: { type: 'string', enum: ['asc', 'desc'] },
          limit: { type: 'number' },
          offset: { type: 'number' },
        },
      },
    },
    riskTier: 'read',
    readOnly: true,
    validateArgs: (args): AgentToolValidationResult => {
      if (args.startDate !== undefined && !isValidIsoDate(args.startDate)) {
        return { ok: false, error: 'startDate 必须是合法的 YYYY-MM-DD 日期' };
      }
      if (args.endDate !== undefined && !isValidIsoDate(args.endDate)) {
        return { ok: false, error: 'endDate 必须是合法的 YYYY-MM-DD 日期' };
      }
      if (
        typeof args.startDate === 'string'
        && typeof args.endDate === 'string'
        && args.startDate > args.endDate
      ) {
        return { ok: false, error: 'startDate 不能晚于 endDate' };
      }
      if (args.mode !== undefined && args.mode !== 'summary_list' && args.mode !== 'full_entries') {
        return { ok: false, error: 'mode 必须是 summary_list 或 full_entries' };
      }
      if (args.sortOrder !== undefined && args.sortOrder !== 'asc' && args.sortOrder !== 'desc') {
        return { ok: false, error: 'sortOrder 必须是 asc 或 desc' };
      }
      const limit = clampInt(args.limit, 20, 1, 60);
      if (limit === null) {
        return { ok: false, error: 'limit 必须是有效数字' };
      }
      const offset = clampInt(args.offset, 0, 0, 100_000);
      if (offset === null) {
        return { ok: false, error: 'offset 必须是有效数字' };
      }

      return {
        ok: true,
        normalized: {
          ...(args.startDate ? { startDate: args.startDate } : {}),
          ...(args.endDate ? { endDate: args.endDate } : {}),
          mode: args.mode ?? 'summary_list',
          sortOrder: args.sortOrder ?? 'desc',
          limit,
          offset,
        },
      };
    },
    execute: async (args) => {
      const snapshot = deps.getSnapshot();
      const startDate = args.startDate as string | undefined;
      const endDate = args.endDate as string | undefined;
      const mode = (args.mode as 'summary_list' | 'full_entries') ?? 'summary_list';
      const sortOrder = (args.sortOrder as 'asc' | 'desc') ?? 'desc';
      const limit = args.limit as number;
      const offset = args.offset as number;

      const entriesRaw: DailyJournal[] = [];
      for (const [dateKey, entry] of Object.entries(snapshot.journals ?? {})) {
        if (!hasMeaningfulJournalEntry(entry)) continue;
        const resolvedDate = entry.date || dateKey;
        if (!resolvedDate) continue;
        if (startDate && resolvedDate < startDate) continue;
        if (endDate && resolvedDate > endDate) continue;
        entriesRaw.push({
          ...entry,
          date: resolvedDate,
        });
      }

      entriesRaw.sort((left, right) =>
        sortOrder === 'asc'
          ? left.date.localeCompare(right.date)
          : right.date.localeCompare(left.date),
      );

      const sliced = entriesRaw.slice(offset, offset + limit);
      const formatted = sliced.map((entry) => {
        const lifeLog = entry.lifeLog ?? '';
        if (mode === 'full_entries') {
          return {
            date: entry.date,
            mood: entry.mood ?? null,
            starred: Boolean(entry.starred),
            length: lifeLog.length,
            lifeLog,
            updatedAt: entry.updatedAt ?? null,
          };
        }
        return {
          date: entry.date,
          mood: entry.mood ?? null,
          starred: Boolean(entry.starred),
          length: lifeLog.length,
          snippet: extractSnippet(lifeLog, 160),
        };
      });

      return {
        kind: 'ok',
        data: {
          mode,
          entries: formatted,
          total: entriesRaw.length,
          returned: formatted.length,
          offset,
        },
        summary: `共找到 ${entriesRaw.length} 篇日记，已返回 ${formatted.length} 篇${mode === 'full_entries' ? '完整内容' : '概要内容'}。`,
      };
    },
  };

  const dailySnapshotTool: AgentRegisteredTool = {
    definition: {
      name: 'context.get_daily_snapshot',
      description: '获取指定日期的任务、课表、睡眠、饮食、饮水、习惯、专注、日记及倒计时概览。',
      parameters: {
        type: 'object',
        properties: {
          date: { type: 'string' },
        },
      },
    },
    riskTier: 'read',
    readOnly: true,
    validateArgs: (args): AgentToolValidationResult => {
      if (args.date !== undefined && !isValidIsoDate(args.date)) {
        return { ok: false, error: 'date 必须是合法的 YYYY-MM-DD 日期' };
      }
      return {
        ok: true,
        normalized: {
          ...(args.date ? { date: args.date } : {}),
        },
      };
    },
    execute: async (args, ctx) => {
      const snapshot = deps.getSnapshot();
      const date = (args.date as string | undefined)
        ?? resolveLogicalTodayDate(ctx.nowIso, deps.now?.(), snapshot.settings?.schedule?.dayStartHour);

      const allTasks = (snapshot.tasks ?? []).filter((task) => isNotDeleted(task));
      const dayStartHour = normalizeDayStartHour(snapshot.settings?.schedule?.dayStartHour);
      const startOfWeek = snapshot.settings?.schedule?.startOfWeek;
      const plannedTasks = [
        ...allTasks.filter((task) => isTaskPlannedOnDate(task, date, dayStartHour)),
        ...resolveTasksForDate(snapshot, date, { startOfWeek }),
      ];
      const completedTasks = plannedTasks.filter(
        (task) => task.status === 'completed' || (task.status as string) === 'done',
      );
      const overdueTasks = allTasks.filter((task) => isTaskOverdueOnDate(task, date));

      const sleepRecords = dedupeSleepRecordsByDate(
        (snapshot.sleepRecords ?? []).filter(
          (rec) => isNotDeleted(rec) && rec.date === date,
        ),
      );
      const nightSleepMinutes = sleepRecords.reduce(
        (sum, rec) => sum + (hasMainNightSleepRecord(rec) ? resolveNetSleepDurationMinutes(rec) : 0),
        0,
      );
      const napMinutes = sleepRecords.reduce(
        (sum, rec) => sum + resolveTotalNapDurationMinutes(rec),
        0,
      );
      const qualitySamples = sleepRecords
        .filter((rec) => !isNapOnlySleepRecord(rec) && hasMainNightSleepRecord(rec))
        .map((rec) => Number(rec.quality))
        .filter((q) => Number.isFinite(q));
      const sleepSummary = sleepRecords.length > 0
        ? {
            count: sleepRecords.length,
            nightSleepMinutes,
            napMinutes,
            totalDurationMinutes: nightSleepMinutes + napMinutes,
            averageQuality: qualitySamples.length > 0
              ? Math.round((qualitySamples.reduce((sum, q) => sum + q, 0) / qualitySamples.length) * 100) / 100
              : null,
            records: sleepRecords.map((rec) => ({
              id: rec.id,
              bedTime: rec.bedTime,
              wakeTime: rec.wakeTime,
              duration: rec.duration,
              quality: rec.quality,
              tags: rec.tags,
              memo: rec.memo ?? null,
              sleepLatencyMinutes: rec.sleepLatencyMinutes ?? null,
              nightAwakenings: rec.nightAwakenings ?? null,
              wakeEnergy: rec.wakeEnergy ?? null,
              naps: (rec.naps ?? []).map((nap) => ({
                id: nap.id,
                startTime: nap.startTime,
                endTime: nap.endTime,
                duration: nap.duration,
                note: nap.note ?? null,
              })),
            })),
          }
        : null;

      const dietRecords = (snapshot.dietRecords ?? [])
        .filter((rec) => isNotDeleted(rec) && rec.date === date)
        .sort(
          (a, b) =>
            toLogicalDayMinutes(a.time, dayStartHour) - toLogicalDayMinutes(b.time, dayStartHour)
            || a.time.localeCompare(b.time),
        );
      const dietTotalCost = dietRecords.reduce(
        (sum, rec) => sum + (typeof rec.cost === 'number' && Number.isFinite(rec.cost) ? rec.cost : 0),
        0,
      );

      const waterRecord = (snapshot.waterRecords ?? []).find(
        (rec) => isNotDeleted(rec) && rec.date === date,
      );
      const activeIntakes = (waterRecord?.intakes ?? []).filter((intake) => isNotDeleted(intake));
      const waterAmount = waterRecord
        ? waterRecord.amount > 0
          ? waterRecord.amount
          : activeIntakes.reduce((sum, intake) => sum + (Number.isFinite(intake.amount) ? intake.amount : 0), 0)
        : 0;
      const waterSummary = waterRecord
        ? {
            amount: waterAmount,
            goal: waterRecord.goal,
            metGoal: waterRecord.goal > 0 ? waterAmount >= waterRecord.goal : false,
            intakeCount: activeIntakes.length,
            intakes: activeIntakes.map((intake) => ({
              intakeId: intake.intakeId,
              amount: intake.amount,
              time: intake.time,
            })),
          }
        : null;

      const activeHabits = (snapshot.habits ?? []).filter(
        (habit) => isNotDeleted(habit) && !habit.archived,
      );
      const habitById = new Map<string, Habit>(activeHabits.map((habit) => [habit.id, habit]));
      const dayHabitRecords = (snapshot.habitRecords ?? []).filter(
        (rec) => isNotDeleted(rec) && rec.date === date && habitById.has(rec.habitId),
      );
      const completedHabitsCount = dayHabitRecords.filter((rec) => rec.completed).length;

      const focusLogs = (snapshot.focusLogs ?? [])
        .filter((log) => isNotDeleted(log) && log.date === date)
        .sort(
          (a, b) =>
            toLogicalDayMinutes(a.startTime, dayStartHour) - toLogicalDayMinutes(b.startTime, dayStartHour)
            || a.startTime.localeCompare(b.startTime),
        );
      const focusTotalMinutes = focusLogs.reduce(
        (sum, log) => sum + (Number.isFinite(log.duration) ? log.duration : 0),
        0,
      );

      const dayProgressRecords = (snapshot.progressRecords ?? []).filter(
        (rec) => isNotDeleted(rec) && rec.date === date,
      );
      const taskTitleById = new Map<string, string>(allTasks.map((t) => [t.id, t.title]));
      const habitRecordByHabitId = new Map<string, HabitRecord>(
        dayHabitRecords.map((rec) => [rec.habitId, rec]),
      );

      const journal = snapshot.journals?.[date];
      const journalText = journal?.lifeLog ?? '';
      const journalExists = hasMeaningfulJournalEntry(journal);

      const scheduledCourses = resolveScheduledCoursesForDate(snapshot, date);

      const countdownEnd = addDays(date, 30);
      const upcomingCountdowns = (snapshot.countdowns ?? [])
        .filter((item) => isNotDeleted(item))
        .map((item) => ({
          item,
          effectiveTargetDate: resolveCountdownEffectiveIsoDate(item, date, dayStartHour),
        }))
        .filter((entry): entry is { item: Countdown; effectiveTargetDate: string } => (
          Boolean(
            entry.effectiveTargetDate
            && entry.effectiveTargetDate >= date
            && entry.effectiveTargetDate <= countdownEnd,
          )
        ))
        .sort((a, b) => a.effectiveTargetDate.localeCompare(b.effectiveTargetDate))
        .map(({ item, effectiveTargetDate }) => ({
          id: item.id,
          title: item.title,
          targetDate: effectiveTargetDate,
          category: item.category,
          daysRemaining: diffDays(date, effectiveTargetDate),
          motto: item.motto ?? null,
        }));

      return {
        kind: 'ok',
        data: {
          date,
          tasks: {
            plannedCount: plannedTasks.length,
            completedCount: completedTasks.length,
            overdueCount: overdueTasks.length,
            planned: plannedTasks.map((task) => ({
              id: task.id,
              title: task.title,
              status: task.status,
              dateMode: task.dateMode ?? 'single',
              scene: task.scene ?? null,
              quadrant: task.quadrant ?? null,
              estimatedTime: task.estimatedTime ?? null,
              timeSpent: task.timeSpent,
              startTime: task.startTime ?? null,
              endTime: task.endTime ?? null,
              ...(task.occurrenceMeta ? { occurrenceMeta: task.occurrenceMeta } : {}),
              ...(task.projectMeta ? { projectMeta: task.projectMeta } : {}),
              ...(task.progressConfig
                ? {
                    progressConfig: normalizeReadableProgressConfig(task.progressConfig, task.timeSpent),
                  }
                : {}),
            })),
            overdue: overdueTasks.map((task) => ({
              id: task.id,
              title: task.title,
              planDate: task.planDate ?? task.startDate ?? null,
              status: task.status,
            })),
          },
          courses: {
            count: scheduledCourses.length,
            items: scheduledCourses,
          },
          sleep: sleepSummary,
          diet: {
            count: dietRecords.length,
            totalCost: Math.round(dietTotalCost * 100) / 100,
            meals: dietRecords.map((rec) => ({
              id: rec.id,
              type: rec.type,
              time: rec.time,
              name: rec.name,
              feeling: rec.feeling ?? null,
              healthScore: rec.healthScore ?? null,
              cost: rec.cost ?? null,
              ...(typeof rec.calories === 'number' && Number.isFinite(rec.calories) && rec.calories >= 0
                ? { calories: Math.round(rec.calories) }
                : {}),
              tags: rec.tags,
            })),
          },
          water: waterSummary,
          habits: (() => {
            const habitItems = activeHabits.map((habit) => {
              const rec = habitRecordByHabitId.get(habit.id);
              return {
                habitId: habit.id,
                title: habit.title,
                type: habit.type,
                goal: habit.goal,
                unit: habit.unit,
                timeOfDay: habit.timeOfDay ?? 'any',
                isDueToday: isHabitDueOnDate(habit, date, dayStartHour),
                completedToday: Boolean(rec?.completed),
                todayValue: rec?.value ?? 0,
                recordId: rec?.id ?? null,
              };
            });
            return {
              totalActiveHabits: activeHabits.length,
              completedCount: completedHabitsCount,
              dueHabitsCount: habitItems.filter((item) => item.isDueToday).length,
              dueCompletedCount: habitItems.filter((item) => item.isDueToday && item.completedToday).length,
              items: habitItems,
              records: dayHabitRecords.map((rec: HabitRecord) => ({
                id: rec.id,
                habitId: rec.habitId,
                habitTitle: habitById.get(rec.habitId)?.title ?? null,
                value: rec.value,
                completed: rec.completed,
                note: rec.note ?? null,
              })),
            };
          })(),
          focus: {
            totalMinutes: Math.round(focusTotalMinutes),
            sessionCount: focusLogs.length,
            sessions: focusLogs.map((log: FocusLog) => ({
              id: log.id,
              startTime: log.startTime,
              endTime: log.endTime,
              duration: log.duration,
              tag: log.tag,
              taskId: log.taskId ?? null,
              content: log.content ?? null,
            })),
          },
          progressRecords: dayProgressRecords.map((rec) => ({
            id: rec.id,
            taskId: rec.taskId,
            taskTitle: taskTitleById.get(rec.taskId) ?? null,
            delta: rec.delta,
            unitType: rec.unitType,
            note: rec.note ?? null,
            source: rec.source ?? 'manual',
          })),
          journal: {
            exists: journalExists,
            mood: journal?.mood ?? null,
            starred: Boolean(journal?.starred),
            showInLibrary: Boolean(journal?.showInLibrary),
            length: journalText.length,
            snippet: journalText ? extractSnippet(journalText, 160) : '',
          },
          upcomingCountdowns,
        },
        summary: `已生成 ${date} 的当日全维快照（计划任务 ${plannedTasks.length}，专注 ${Math.round(focusTotalMinutes)} 分钟，饮食 ${dietRecords.length} 条）。`,
      };
    },
  };

  const memorySearchTool: AgentRegisteredTool = {
    definition: {
      name: 'memory.search',
      description: '检索长期记忆仓库。',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string' },
          domains: { type: 'array', items: { type: 'string' } },
          memoryTypes: {
            type: 'array',
            items: { type: 'string', enum: ['episodic', 'semantic', 'procedural'] },
          },
          limit: { type: 'number' },
        },
      },
    },
    riskTier: 'read',
    readOnly: true,
    validateArgs: (args): AgentToolValidationResult => {
      if (args.query !== undefined && typeof args.query !== 'string') {
        return { ok: false, error: 'query 必须是字符串' };
      }
      let domains: string[] | undefined;
      if (args.domains !== undefined) {
        if (!Array.isArray(args.domains) || args.domains.some((d) => typeof d !== 'string')) {
          return { ok: false, error: 'domains 必须是字符串数组' };
        }
        domains = args.domains.map((d) => d.trim()).filter(Boolean);
      }
      let memoryTypes: MemoryType[] | undefined;
      if (args.memoryTypes !== undefined) {
        if (!Array.isArray(args.memoryTypes)) {
          return { ok: false, error: 'memoryTypes 必须是数组' };
        }
        for (const mt of args.memoryTypes) {
          if (typeof mt !== 'string' || !MEMORY_TYPES.has(mt as MemoryType)) {
            return { ok: false, error: `不支持的 memoryType：${String(mt)}` };
          }
        }
        memoryTypes = [...new Set(args.memoryTypes as MemoryType[])];
      }
      const limit = clampInt(args.limit, 20, 1, 50);
      if (limit === null) {
        return { ok: false, error: 'limit 必须是有效数字' };
      }

      return {
        ok: true,
        normalized: {
          ...(typeof args.query === 'string' && args.query.trim() ? { query: args.query.trim() } : {}),
          ...(domains && domains.length > 0 ? { domains } : {}),
          ...(memoryTypes && memoryTypes.length > 0 ? { memoryTypes } : {}),
          limit,
        },
      };
    },
    execute: async (args, ctx) => {
      if (ctx.incognito === true) {
        return {
          kind: 'blocked',
          code: 'permission_denied',
          message: '无痕模式下禁止读取历史记忆。',
          recoverable: false,
        };
      }

      if (!deps.memoryRepo) {
        return {
          kind: 'ok',
          data: {
            available: false,
            items: [],
            total: 0,
            note: '记忆仓库当前未初始化或不可用',
          },
          summary: '记忆仓库不可用，返回空记忆列表。',
        };
      }

      const dayStartHour = normalizeDayStartHour(deps.getSnapshot?.().settings?.schedule?.dayStartHour);
      const rawItems = deps.memoryRepo.searchMemories({
        query: args.query as string | undefined,
        domains: args.domains as string[] | undefined,
        memoryTypes: args.memoryTypes as MemoryType[] | undefined,
        includeExcluded: false,
        includeLocalOnly: false,
        includeExpired: false,
        limit: args.limit as number,
        nowIso: ctx.nowIso,
        dayStartHour,
      });

      const items = rawItems.map(({ segmentedText: _segmented, ...rest }) => rest);

      return {
        kind: 'ok',
        data: {
          available: true,
          items,
          total: items.length,
        },
        summary: `共检索到 ${items.length} 条长期记忆。`,
      };
    },
  };

  const profileGetTool: AgentRegisteredTool = {
    definition: {
      name: 'profile.get',
      description: '读取用户结构化画像字段。',
      parameters: {
        type: 'object',
        properties: {
          category: { type: 'string' },
        },
      },
    },
    riskTier: 'read',
    readOnly: true,
    validateArgs: (args): AgentToolValidationResult => {
      if (args.category !== undefined && typeof args.category !== 'string') {
        return { ok: false, error: 'category 必须是字符串' };
      }
      return {
        ok: true,
        normalized: {
          ...(typeof args.category === 'string' && args.category.trim()
            ? { category: args.category.trim() }
            : {}),
        },
      };
    },
    execute: async (args, ctx) => {
      if (ctx.incognito === true) {
        return {
          kind: 'blocked',
          code: 'permission_denied',
          message: '无痕模式下禁止读取用户画像。',
          recoverable: false,
        };
      }

      if (!deps.memoryRepo) {
        return {
          kind: 'ok',
          data: {
            available: false,
            fields: [],
            total: 0,
            note: '用户画像仓库当前未初始化或不可用',
          },
          summary: '用户画像仓库不可用，返回空字段列表。',
        };
      }

      const category = args.category as string | undefined;
      const fields = deps.memoryRepo.getProfileFields({
        includeExcluded: false,
        includeLocalOnly: false,
        category,
      });

      return {
        kind: 'ok',
        data: {
          available: true,
          fields,
          total: fields.length,
        },
        summary: `已查看 ${fields.length} 条个人画像信息。`,
      };
    },
  };

  const webSearchTool: AgentRegisteredTool = {
    definition: {
      name: 'web.search',
      description: '执行公开互联网搜索（禁传隐私或本地路径）。',
      parameters: {
        type: 'object',
        required: ['query'],
        properties: {
          query: { type: 'string' },
        },
      },
    },
    riskTier: 'read',
    readOnly: true,
    validateArgs: (args): AgentToolValidationResult => {
      if (typeof args.query !== 'string' || args.query.trim().length === 0) {
        return { ok: false, error: 'query 必须是非空字符串' };
      }
      const trimmed = args.query.trim();
      if (/[\r\n]/.test(trimmed) || trimmed.length > MAX_WEB_QUERY_LENGTH) {
        return {
          ok: false,
          error: `联网检索关键词过长或包含多行原始内容（上限 ${MAX_WEB_QUERY_LENGTH} 字），请提炼为简短公开检索词`,
        };
      }
      if (
        containsSensitiveCredential(trimmed).matched
        || PRIVATE_QUERY_PATTERNS.some((pattern) => pattern.test(trimmed))
      ) {
        return {
          ok: false,
          error: '联网检索词包含本地路径、敏感凭证或内部字段标识，已拦截以防隐私泄露',
        };
      }
      return {
        ok: true,
        normalized: {
          query: trimmed,
        },
      };
    },
    execute: async (args, ctx) => {
      const query = args.query as string;
      if (!deps.webSearch) {
        return {
          kind: 'ok',
          data: {
            ok: false,
            status: 'unavailable',
            message: '联网搜索服务尚未初始化，当前无法联网检索。',
            answer: '',
            citations: [],
          },
          summary: '联网搜索服务不可用。',
        };
      }

      const result = await deps.webSearch.runSearch(query, {
        runId: ctx.runId,
        signal: ctx.signal,
      });

      if (result.status === 'cancelled' || ctx.signal?.aborted) {
        return {
          kind: 'blocked',
          code: 'error',
          message: result.message || '联网搜索已取消',
          recoverable: false,
        };
      }

      return {
        kind: 'ok',
        data: result,
        summary: result.status === 'searched'
          ? `联网搜索「${query}」找到 ${result.citations.length} 条参考来源。`
          : `${WEB_SEARCH_STATUS_LABELS[result.status] ?? '联网搜索暂未完成'}${result.message ? `：${result.message}` : ''}。`,
      };
    },
  };

  const reflectionLettersListTool: AgentRegisteredTool = {
    definition: {
      name: 'reflectionLetters.list',
      description: '列出每周回顾信。',
      parameters: {
        type: 'object',
        properties: {
          weekStart: { type: 'string' },
          actionStatus: { type: 'string', enum: ['suggested', 'confirmed', 'rejected', 'rewritten'] },
          limit: { type: 'number' },
        },
      },
    },
    riskTier: 'read',
    readOnly: true,
    validateArgs: (args): AgentToolValidationResult => {
      if (args.weekStart !== undefined && (typeof args.weekStart !== 'string' || !isValidIsoDate(args.weekStart.trim()))) {
        return { ok: false, error: 'weekStart 必须是 YYYY-MM-DD 格式' };
      }
      if (
        args.actionStatus !== undefined &&
        !['suggested', 'confirmed', 'rejected', 'rewritten'].includes(String(args.actionStatus))
      ) {
        return { ok: false, error: 'actionStatus 取值不合法' };
      }
      const limit = clampInt(args.limit, 50, 1, 200);
      if (limit === null) {
        return { ok: false, error: 'limit 必须是数字' };
      }
      return {
        ok: true,
        normalized: {
          ...(typeof args.weekStart === 'string' ? { weekStart: args.weekStart.trim() } : {}),
          ...(args.actionStatus !== undefined ? { actionStatus: args.actionStatus } : {}),
          limit,
        },
      };
    },
    execute: async (args) => {
      const snapshot = deps.getSnapshot();
      const weekStart = args.weekStart as string | undefined;
      const actionStatus = args.actionStatus as ReflectionLetter['suggestedAction']['status'] | undefined;
      const limit = args.limit as number;

      const filtered = (snapshot.reflectionLetters ?? [])
        .filter((letter) => isNotDeleted(letter))
        .filter((letter) => (!weekStart || letter.weekStart === weekStart))
        .filter((letter) => (!actionStatus || letter.suggestedAction?.status === actionStatus))
        .sort((left, right) => right.weekStart.localeCompare(left.weekStart) || String(right.generatedAt ?? '').localeCompare(String(left.generatedAt ?? '')));

      const items = filtered.slice(0, limit);
      return {
        kind: 'ok',
        data: {
          items,
          total: filtered.length,
        },
        summary: `共读取 ${items.length} 封每周回顾信。`,
      };
    },
  };

  const dietFavoritesListTool: AgentRegisteredTool = {
    definition: {
      name: 'dietFavorites.list',
      description: '列出饮食常吃收藏项。',
      parameters: {
        type: 'object',
        properties: {
          search: { type: 'string' },
          limit: { type: 'number' },
        },
      },
    },
    riskTier: 'read',
    readOnly: true,
    validateArgs: (args): AgentToolValidationResult => {
      if (args.search !== undefined && typeof args.search !== 'string') {
        return { ok: false, error: 'search 必须是字符串' };
      }
      const limit = clampInt(args.limit, 50, 1, 200);
      if (limit === null) {
        return { ok: false, error: 'limit 必须是数字' };
      }
      return {
        ok: true,
        normalized: {
          ...(typeof args.search === 'string' && args.search.trim() ? { search: args.search.trim() } : {}),
          limit,
        },
      };
    },
    execute: async (args) => {
      const snapshot = deps.getSnapshot();
      const search = (args.search as string | undefined)?.toLowerCase();
      const limit = args.limit as number;

      const filtered = (snapshot.dietFavorites ?? [])
        .filter((fav) => isNotDeleted(fav))
        .filter((fav) => {
          if (!search) return true;
          return (
            fav.name.toLowerCase().includes(search)
            || fav.tags.some((tag) => tag.toLowerCase().includes(search))
          );
        })
        .sort((left, right) => (right.lastUsedAt ?? right.updatedAt).localeCompare(left.lastUsedAt ?? left.updatedAt));

      const items = filtered.slice(0, limit);
      return {
        kind: 'ok',
        data: {
          items,
          total: filtered.length,
        },
        summary: `共读取 ${items.length} 条常吃饮食收藏。`,
      };
    },
  };

  const settingsGetPublicTool: AgentRegisteredTool = {
    definition: {
      name: 'settings.get_public',
      description: '读取公开非敏感应用设置。',
      parameters: {
        type: 'object',
        properties: {},
      },
    },
    riskTier: 'read',
    readOnly: true,
    validateArgs: (): AgentToolValidationResult => ({ ok: true, normalized: {} }),
    execute: async () => {
      const snapshot = deps.getSnapshot();
      const publicSettings = projectPublicSettings(snapshot.settings);

      return {
        kind: 'ok',
        data: {
          settings: publicSettings,
        },
        summary: '已读取公开非敏感应用设置。',
      };
    },
  };

  const focusGetLiveSnapshotTool: AgentRegisteredTool = {
    definition: {
      name: 'focus.get_live_snapshot',
      description: '读取实时专注计时器运行态快照。',
      parameters: {
        type: 'object',
        properties: {},
      },
    },
    riskTier: 'read',
    readOnly: true,
    validateArgs: (): AgentToolValidationResult => ({ ok: true, normalized: {} }),
    execute: async () => {
      if (!deps.getLiveFocusSnapshot) {
        return {
          kind: 'ok',
          data: {
            available: false,
            snapshot: null,
            note: '实时专注运行时当前未连接或不可用',
          },
          summary: '实时专注状态不可用。',
        };
      }
      const liveSnapshot = deps.getLiveFocusSnapshot();
      return {
        kind: 'ok',
        data: {
          available: liveSnapshot !== null && liveSnapshot !== undefined,
          snapshot: liveSnapshot ?? null,
        },
        summary: '已获取实时专注计时器状态快照。',
      };
    },
  };

  const taskOccurrencesListTool: AgentRegisteredTool = {
    definition: {
      name: 'taskOccurrences.list',
      description: '查询周期任务单日实例覆盖记录。',
      parameters: {
        type: 'object',
        properties: {
          taskId: { type: 'string' },
          dateRange: {
            type: 'object',
            properties: {
              start: { type: 'string' },
              end: { type: 'string' },
            },
          },
          status: {
            type: 'string',
            enum: ['todo', 'completed', 'blocked', 'in_review', 'skipped'],
          },
          limit: { type: 'number' },
        },
      },
    },
    riskTier: 'read',
    readOnly: true,
    validateArgs: (args): AgentToolValidationResult => {
      if (args.taskId !== undefined && typeof args.taskId !== 'string') {
        return { ok: false, error: 'taskId 必须是字符串' };
      }
      let normalizedRange: { start?: string; end?: string } | undefined;
      if (args.dateRange !== undefined) {
        if (!isPlainObject(args.dateRange)) {
          return { ok: false, error: 'dateRange 必须是对象' };
        }
        const start = typeof args.dateRange.start === 'string' && args.dateRange.start.trim()
          ? args.dateRange.start.trim()
          : undefined;
        const end = typeof args.dateRange.end === 'string' && args.dateRange.end.trim()
          ? args.dateRange.end.trim()
          : undefined;
        if (!start && !end) {
          return { ok: false, error: 'dateRange 至少需要提供 start 或 end（YYYY-MM-DD）' };
        }
        if ((start && !isValidIsoDate(start)) || (end && !isValidIsoDate(end)) || (start && end && start > end)) {
          return { ok: false, error: 'dateRange 需要有效的 start/end（YYYY-MM-DD 且 start <= end）' };
        }
        normalizedRange = { ...(start ? { start } : {}), ...(end ? { end } : {}) };
      }
      if (
        args.status !== undefined &&
        !['todo', 'completed', 'blocked', 'in_review', 'skipped'].includes(String(args.status))
      ) {
        return { ok: false, error: 'status 取值不合法' };
      }
      const limit = clampInt(args.limit, 100, 1, 500);
      if (limit === null) {
        return { ok: false, error: 'limit 必须是数字' };
      }
      const rawTaskId = typeof args.taskId === 'string' && args.taskId.trim() ? args.taskId.trim() : undefined;
      const unwrappedTaskId = rawTaskId ? rawTaskId.replace(/:\d{4}-\d{2}-\d{2}$/, '') : undefined;
      return {
        ok: true,
        normalized: {
          ...(unwrappedTaskId ? { taskId: unwrappedTaskId } : {}),
          ...(normalizedRange ? { dateRange: normalizedRange } : {}),
          ...(args.status !== undefined ? { status: args.status } : {}),
          limit,
        },
      };
    },
    execute: async (args) => {
      const snapshot = deps.getSnapshot();
      const taskId = args.taskId as string | undefined;
      const dateRange = args.dateRange as { start?: string; end?: string } | undefined;
      const status = args.status as string | undefined;
      const limit = args.limit as number;

      const getOccDate = (occ: TaskOccurrenceRecord): string =>
        occ.occurrenceDate ?? (occ as unknown as { date?: string }).date ?? '';
      const getOccStatus = (occ: TaskOccurrenceRecord): string | null | undefined =>
        occ.statusOverride !== undefined
          ? occ.statusOverride
          : (occ as unknown as { status?: string }).status;

      const filtered = (snapshot.taskOccurrences ?? [])
        .filter((occ) => isNotDeleted(occ))
        .filter((occ) => (!taskId || occ.taskId === taskId))
        .filter((occ) => {
          if (!dateRange) return true;
          const occDate = getOccDate(occ);
          const effDate = occ.effectiveDate ?? '';
          const matchDate = (d: string): boolean => {
            if (!d) return false;
            if (dateRange.start && d < dateRange.start) return false;
            if (dateRange.end && d > dateRange.end) return false;
            return true;
          };
          return matchDate(occDate) || (Boolean(effDate) && matchDate(effDate));
        })
        .filter((occ) => (!status || getOccStatus(occ) === status))
        .sort(
          (left, right) =>
            getOccDate(right).localeCompare(getOccDate(left))
            || (right.updatedAt ?? '').localeCompare(left.updatedAt ?? ''),
        );

      const items = filtered.slice(0, limit);
      return {
        kind: 'ok',
        data: {
          items,
          total: filtered.length,
        },
        summary: `共查询到 ${items.length} 条周期任务实例覆盖记录。`,
      };
    },
  };

  const isPrivateAuditEntry = (
    memoryRepo: AgentMemoryRepository,
    entry: { targetTable: string; targetId: string; action?: string; beforeJson: string | null; afterJson: string | null },
    redactedTargetIds?: ReadonlySet<string>,
  ): boolean => {
    if (redactedTargetIds?.has(`${entry.targetTable}:${entry.targetId}`)) {
      return true;
    }
    if (entry.action === 'hard_delete' || entry.action === 'forget') {
      return true;
    }
    const rawBlobs = `${entry.beforeJson ?? ''}\n${entry.afterJson ?? ''}`;
    if (rawBlobs.includes('"local_only"') || rawBlobs.includes('"excluded_from_ai"')) {
      return true;
    }
    if (entry.targetTable === 'memory_items') {
      const item = memoryRepo.getMemoryItem(entry.targetId, { includeDeleted: true });
      if (
        !item
        || item.deletedAt !== null
        || item.privacyLevel === 'local_only'
        || item.privacyLevel === 'excluded_from_ai'
      ) {
        return true;
      }
    }
    if (entry.targetTable === 'user_profile' || entry.targetTable === 'user_profile_fields') {
      const field = memoryRepo.getProfileField(entry.targetId);
      if (!field || field.privacyLevel === 'local_only' || field.privacyLevel === 'excluded_from_ai') {
        return true;
      }
    }
    if (entry.targetTable === 'profile_revision_proposals') {
      let foundValidFieldKey = false;
      for (const blob of [entry.afterJson, entry.beforeJson]) {
        if (!blob) continue;
        try {
          const parsed = JSON.parse(blob) as { fieldKey?: unknown; field_key?: unknown };
          const fieldKey =
            typeof parsed.fieldKey === 'string' && parsed.fieldKey.trim().length > 0
              ? parsed.fieldKey.trim()
              : typeof parsed.field_key === 'string' && parsed.field_key.trim().length > 0
                ? parsed.field_key.trim()
                : '';
          if (!fieldKey) continue;
          foundValidFieldKey = true;
          const field = memoryRepo.getProfileField(fieldKey);
          if (!field || field.privacyLevel === 'local_only' || field.privacyLevel === 'excluded_from_ai') {
            return true;
          }
        } catch {
          return true;
        }
      }
      if (!foundValidFieldKey) {
        return true;
      }
    }
    return false;
  };

  const memoryAuditListTool: AgentRegisteredTool = {
    definition: {
      name: 'memory.audit_list',
      description: '读取记忆与画像变更记录。',
      parameters: {
        type: 'object',
        properties: {
          targetTable: {
            type: 'string',
            enum: ['memory_items', 'user_profile', 'user_profile_fields', 'profile_revision_proposals'],
          },
          targetId: { type: 'string' },
          limit: { type: 'number' },
        },
      },
    },
    riskTier: 'read',
    readOnly: true,
    validateArgs: (args): AgentToolValidationResult => {
      if (
        args.targetTable !== undefined &&
        !['memory_items', 'user_profile', 'user_profile_fields', 'profile_revision_proposals'].includes(String(args.targetTable))
      ) {
        return { ok: false, error: 'targetTable 必须是 memory_items、user_profile、user_profile_fields 或 profile_revision_proposals' };
      }
      if (args.targetId !== undefined && typeof args.targetId !== 'string') {
        return { ok: false, error: 'targetId 必须是字符串' };
      }
      const limit = clampInt(args.limit, 50, 1, 200);
      if (limit === null) {
        return { ok: false, error: 'limit 必须是数字' };
      }
      return {
        ok: true,
        normalized: {
          ...(args.targetTable !== undefined ? { targetTable: args.targetTable } : {}),
          ...(typeof args.targetId === 'string' && args.targetId.trim() ? { targetId: args.targetId.trim() } : {}),
          limit,
        },
      };
    },
    execute: async (args, ctx) => {
      if (ctx.incognito === true) {
        return {
          kind: 'blocked',
          code: 'permission_denied',
          message: '无痕模式下禁止读取记忆变更记录。',
          recoverable: false,
        };
      }
      if (!deps.memoryRepo) {
        return {
          kind: 'ok',
          data: {
            available: false,
            items: [],
            total: 0,
          },
          summary: '记忆仓库不可用，返回空变更记录。',
        };
      }

      const memoryRepo = deps.memoryRepo;
      const limit = args.limit as number;
      const rawTargetTable = args.targetTable as string | undefined;
      const mappedTargetTable =
        rawTargetTable === 'user_profile' ? 'user_profile_fields' : rawTargetTable;
      const rawLogs = memoryRepo.listAuditLogs({
        targetTable: mappedTargetTable,
        targetId: args.targetId as string | undefined,
        limit: Math.min(500, limit * 3),
        excludeRedactedHistory: true,
      });
      // 若同一目标存在任意私密/硬删除历史记录，统一隐藏该目标全部审计明文，杜绝通过早期条目倒推隐私。
      const redactedTargetIds = new Set<string>();
      for (const entry of rawLogs) {
        const rawBlobs = `${entry.beforeJson ?? ''}\n${entry.afterJson ?? ''}`;
        if (
          entry.action === 'hard_delete'
          || entry.action === 'forget'
          || rawBlobs.includes('"local_only"')
          || rawBlobs.includes('"excluded_from_ai"')
        ) {
          redactedTargetIds.add(`${entry.targetTable}:${entry.targetId}`);
        }
      }
      const visibleLogs = rawLogs
        .filter((entry) => !isPrivateAuditEntry(memoryRepo, entry, redactedTargetIds))
        .slice(0, limit);

      return {
        kind: 'ok',
        data: {
          available: true,
          items: visibleLogs,
          total: visibleLogs.length,
        },
        summary: `共读取 ${visibleLogs.length} 条公开可见的记忆变更记录。`,
      };
    },
  };

  const extractChatMessageText = (msg: NonNullable<DBData['aiChatMessages']>[number]): string => {
    const parts: string[] = [];
    if (typeof msg.text === 'string' && msg.text.trim()) {
      parts.push(msg.text.trim());
    }
    if (Array.isArray(msg.blocks)) {
      for (const block of msg.blocks) {
        if (block.kind === 'text' && block.text.trim()) {
          if (!parts.includes(block.text.trim())) {
            parts.push(block.text.trim());
          }
        } else if (block.kind === 'analysis-summary') {
          const combined = `${block.title} ${block.summary}`.trim();
          if (combined) parts.push(combined);
        }
      }
    }
    return parts.join('\n');
  };

  const chatSearchHistoryTool: AgentRegisteredTool = {
    definition: {
      name: 'chat.search_history',
      description: '检索历史 AI 对话消息。',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string' },
          sessionId: { type: 'string' },
          limit: { type: 'number' },
        },
      },
    },
    riskTier: 'read',
    readOnly: true,
    validateArgs: (args): AgentToolValidationResult => {
      if (args.query !== undefined && typeof args.query !== 'string') {
        return { ok: false, error: 'query 必须是字符串' };
      }
      if (args.sessionId !== undefined && typeof args.sessionId !== 'string') {
        return { ok: false, error: 'sessionId 必须是字符串' };
      }
      const limit = clampInt(args.limit, 20, 1, 100);
      if (limit === null) {
        return { ok: false, error: 'limit 必须是数字' };
      }
      return {
        ok: true,
        normalized: {
          ...(typeof args.query === 'string' && args.query.trim() ? { query: args.query.trim() } : {}),
          ...(typeof args.sessionId === 'string' && args.sessionId.trim()
            ? { sessionId: args.sessionId.trim() }
            : {}),
          limit,
        },
      };
    },
    execute: async (args, ctx) => {
      if (ctx.incognito === true) {
        return {
          kind: 'blocked',
          code: 'permission_denied',
          message: '无痕模式下禁止检索历史对话记录。',
          recoverable: false,
        };
      }

      const snapshot = deps.getSnapshot();
      const query = (args.query as string | undefined)?.toLowerCase();
      const queryTerms = query ? [...new Set(query.split(/\s+/).filter(Boolean))] : [];
      const sessionIdFilter = args.sessionId as string | undefined;
      const limit = args.limit as number;

      const sessionMap = new Map<string, NonNullable<DBData['aiChatSessions']>[number]>();
      for (const sess of snapshot.aiChatSessions ?? []) {
        sessionMap.set(sess.id, sess);
      }

      const matched = (snapshot.aiChatMessages ?? [])
        .filter((msg) => {
          if (msg.clearedAt || (msg as { deletedAt?: string | null }).deletedAt) {
            return false;
          }
          if (msg.contextExcluded === true) {
            return false;
          }
          if (msg.status && msg.status !== 'complete') {
            return false;
          }
          if (typeof msg.sessionId === 'string' && msg.sessionId.startsWith('incognito:')) {
            return false;
          }
          const sess = sessionMap.get(msg.sessionId);
          if (
            sess
            && (
              (sess as { deletedAt?: string | null }).deletedAt
              || Boolean(sess.archivedAt)
              || (sess as { incognito?: boolean }).incognito === true
            )
          ) {
            return false;
          }
          if (sessionIdFilter && msg.sessionId !== sessionIdFilter) {
            return false;
          }
          return true;
        })
        .map((msg) => ({ msg, rawText: extractChatMessageText(msg) }))
        .filter(({ rawText }) => {
          if (!rawText) return false;
          if (queryTerms.length === 0) return true;
          const lower = rawText.toLowerCase();
          return queryTerms.every((term) => lower.includes(term));
        })
        .map(({ msg, rawText }) => ({ msg, fullText: redactSensitiveTokensOnly(rawText) }))
        .filter(({ fullText }) => {
          if (!fullText) return false;
          if (queryTerms.length === 0) return true;
          const lower = fullText.toLowerCase();
          return queryTerms.every((term) => lower.includes(term));
        })
        .sort((left, right) => String(right.msg.createdAt ?? '').localeCompare(String(left.msg.createdAt ?? '')));

      const items = matched.slice(0, limit).map(({ msg, fullText }) => ({
        id: msg.id,
        sessionId: msg.sessionId,
        sessionTitle: sessionMap.get(msg.sessionId)?.title ?? '',
        role: msg.role,
        createdAt: msg.createdAt,
        excerpt: queryTerms.length > 0
          ? buildExcerptAroundQuery(fullText, queryTerms, 240)
          : fullText.length > 240
            ? `${fullText.slice(0, 240)}...`
            : fullText,
      }));

      return {
        kind: 'ok',
        data: {
          items,
          total: matched.length,
        },
        summary: `共检索到 ${items.length} 条历史对话消息。`,
      };
    },
  };

  return [
    recordsQueryTool,
    recordsSearchFulltextTool,
    journalReadRangeTool,
    dailySnapshotTool,
    memorySearchTool,
    profileGetTool,
    webSearchTool,
    reflectionLettersListTool,
    dietFavoritesListTool,
    settingsGetPublicTool,
    focusGetLiveSnapshotTool,
    taskOccurrencesListTool,
    memoryAuditListTool,
    chatSearchHistoryTool,
  ];
};
