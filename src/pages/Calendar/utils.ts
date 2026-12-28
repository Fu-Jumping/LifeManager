// src/pages/Calendar/utils.ts
import dayjs from 'dayjs';
import type { AppSettings, Course, CourseException, CourseSchedule, Semester, Task } from '../../types';
import { formatTime } from '../../utils/dateFormatting';
import {
    DEFAULT_SEMESTER_TOTAL_WEEKS,
    isCourseVisibleInSemester,
    resolveSemesterForWeek,
} from '../../shared/courseVisibility';
import { isValidCalendarDate, parseHourMinute } from '../../utils/logicalDate';
import { resolveSemesterWeekNumber } from '../../utils/semesterWeek';

export { DEFAULT_SEMESTER_TOTAL_WEEKS, isCourseVisibleInSemester };

export const DEFAULT_START_HOUR = 7;
export const DEFAULT_END_HOUR = 23;
export const HOUR_HEIGHT = 60;
export const TIME_COLUMN_WIDTH = 60;
export const DEFAULT_CALENDAR_TASK_MINUTES = 45;

const MINUTES_PER_DAY = 24 * 60;

export const parseTimeToMinutesStrict = (value?: string): number | null => {
    if (!value) return null;
    const parsed = parseHourMinute(value, { allow24: true });
    return parsed ? parsed.totalMinutes : null;
};

export const parseTimeToMinutes = (value?: string): number => (
    parseTimeToMinutesStrict(value) ?? 0
);

export const isCrossDayClockRange = (
    startTime?: string,
    endTime?: string,
    dayStartHour = 0,
): boolean => {
    const start = parseTimeToMinutesStrict(startTime);
    const end = parseTimeToMinutesStrict(endTime);
    if (start === null || end === null) return false;
    if (end < start) return true;
    const switchHour = Number.isFinite(dayStartHour) ? Math.max(0, Math.min(23, Math.floor(dayStartHour))) : 0;
    const switchMinutes = switchHour * 60;
    return switchMinutes > 0 && start < switchMinutes && end > switchMinutes;
};

export const formatMinutesToHHMM = (value: number): string => {
    if (!Number.isFinite(value)) {
        return '00:00';
    }
    const safe = Math.max(0, Math.min((23 * 60) + 59, Math.round(value)));
    const hour = Math.floor(safe / 60);
    const minute = safe % 60;
    return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
};

export const formatCalendarTime = (
    hhmm: string,
    timeFormat?: '12h' | '24h',
): string => {
    if (!hhmm) return '';
    return formatTime(hhmm, timeFormat ? ({ schedule: { timeFormat } } as AppSettings) : undefined);
};

export const formatCalendarHourTick = (
    hour: number,
    timeFormat?: '12h' | '24h',
): string => {
    if (timeFormat === '12h') {
        if (hour === 24) return '次日 12 AM';
        const normalized = ((hour % 24) + 24) % 24;
        const period = normalized >= 12 ? 'PM' : 'AM';
        const hour12 = normalized % 12 === 0 ? 12 : normalized % 12;
        return `${hour12} ${period}`;
    }
    return `${String(hour).padStart(2, '0')}:00`;
};

export interface EffectiveTimeRange {
    startMin: number;
    endMin: number;
    isOvernight: boolean;
    endTimeDisplay: string;
}

export const resolveEffectiveTimeRange = (
    startTime?: string,
    endTime?: string,
    estimatedTime?: number,
): EffectiveTimeRange | null => {
    if (!startTime) return null;
    const startParsed = parseHourMinute(startTime, { allow24: true });
    if (!startParsed) return null;
    const startMin = startParsed.totalMinutes;

    if (endTime) {
        const endParsed = parseHourMinute(endTime, { allow24: true });
        if (!endParsed) return null;
        const endMin = endParsed.totalMinutes;
        return {
            startMin,
            endMin,
            isOvernight: endMin < startMin,
            endTimeDisplay: endParsed.hour === 24 ? '24:00' : formatMinutesToHHMM(endMin),
        };
    }

    const fallbackDuration = estimatedTime && estimatedTime > 0 ? Math.round(estimatedTime) : 60;
    const rawEnd = startMin + fallbackDuration;
    if (rawEnd > MINUTES_PER_DAY) {
        const wrappedEnd = Math.min(MINUTES_PER_DAY, rawEnd - MINUTES_PER_DAY);
        return {
            startMin,
            endMin: wrappedEnd,
            isOvernight: true,
            endTimeDisplay: wrappedEnd === MINUTES_PER_DAY ? '24:00' : formatMinutesToHHMM(wrappedEnd),
        };
    }

    return {
        startMin,
        endMin: rawEnd,
        isOvernight: false,
        endTimeDisplay: rawEnd === MINUTES_PER_DAY ? '24:00' : formatMinutesToHHMM(rawEnd),
    };
};

export const isOvernightTimeRange = (
    startTime?: string,
    endTime?: string,
    estimatedTime?: number,
): boolean => {
    if (!startTime) return false;
    const startParsed = parseHourMinute(startTime, { allow24: true });
    if (!startParsed) return false;
    if (endTime) {
        const endParsed = parseHourMinute(endTime, { allow24: true });
        if (!endParsed) return false;
        return endParsed.totalMinutes < startParsed.totalMinutes;
    }
    if (estimatedTime !== undefined && estimatedTime > 0) {
        return startParsed.totalMinutes + Math.round(estimatedTime) > MINUTES_PER_DAY;
    }
    return false;
};

export const computeTimeRangeDurationMinutes = (
    startTime?: string,
    endTime?: string,
    fallbackMinutes = 60,
): number => {
    const start = parseTimeToMinutesStrict(startTime);
    if (start === null) return 0;
    const end = parseTimeToMinutesStrict(endTime);
    if (end === null) return fallbackMinutes;
    if (end < start) {
        return (MINUTES_PER_DAY - start) + end;
    }
    return Math.max(0, end - start);
};

export const computeWrappedEndTime = (startTime: string, durationMinutes: number): string => {
    if (!Number.isFinite(durationMinutes)) {
        return formatMinutesToHHMM(parseTimeToMinutes(startTime) + 60);
    }
    const clampedDuration = Math.max(1, Math.min(MINUTES_PER_DAY - 1, Math.round(durationMinutes)));
    const endTotal = parseTimeToMinutes(startTime) + clampedDuration;
    if (endTotal > MINUTES_PER_DAY) {
        return formatMinutesToHHMM(endTotal % MINUTES_PER_DAY);
    }
    if (endTotal === MINUTES_PER_DAY) {
        return '23:59';
    }
    return formatMinutesToHHMM(endTotal);
};

export const normalizeSemesterTotalWeeks = (totalWeeks?: number | null): number => {
    if (typeof totalWeeks !== 'number' || !Number.isFinite(totalWeeks) || totalWeeks <= 0) {
        return DEFAULT_SEMESTER_TOTAL_WEEKS;
    }
    return Math.min(52, Math.max(1, Math.floor(totalWeeks)));
};

export const sortSemestersNewestFirst = (semesters: readonly Semester[]): Semester[] =>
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

export const pickActiveCurrentSemester = (
    semesters?: readonly Semester[] | null,
): Semester | undefined => {
    const activeSemesters = (semesters ?? []).filter((semester) => !semester.deletedAt);
    if (activeSemesters.length === 0) {
        return undefined;
    }
    const currentSemesters = activeSemesters.filter((semester) => semester.isCurrent);
    const pool = currentSemesters.length > 0 ? currentSemesters : activeSemesters;
    return sortSemestersNewestFirst(pool)[0];
};

export const getWeekRange = (
    date: dayjs.Dayjs,
    startOfWeek: 0 | 1 = 1,
): { start: dayjs.Dayjs; end: dayjs.Dayjs } => {
    const offset = (date.day() - startOfWeek + 7) % 7;
    const start = date.subtract(offset, 'day').startOf('day');
    const end = start.add(6, 'day').endOf('day');
    return { start, end };
};

export const timeToPixels = (time: string, startHour: number = DEFAULT_START_HOUR): number => {
    const parsed = parseHourMinute(time, { allow24: true });
    if (!parsed) return -1;
    if (parsed.hour < startHour) return -1; // Indicates before start time
    return (parsed.hour - startHour) * HOUR_HEIGHT + (parsed.minute / 60) * HOUR_HEIGHT;
};

export const pixelsToTime = (px: number, startHour: number = DEFAULT_START_HOUR): string => {
    // Ensure positive
    px = Math.max(0, px);
    
    // Calculate minutes from start hour
    // px is relative to grid start
    // HOUR_HEIGHT is pixels per hour
    const minutesFromStart = (px / HOUR_HEIGHT) * 60;
    
    // Total minutes from 00:00 (START_HOUR is 7)
    const totalMinutes = (startHour * 60) + minutesFromStart;
    
    // Round to nearest 5 minutes
    const roundedMinutes = Math.round(totalMinutes / 5) * 5;
    
    const h = Math.floor(roundedMinutes / 60);
    const m = roundedMinutes % 60;
    
    // Cap at 24:00
    if (h >= 24) return '23:59';
    
    return `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}`;
};

export const getSemesterWeek = (
    date: dayjs.Dayjs,
    semester?: Semester,
    startOfWeek: 0 | 1 = 1,
): number => {
    if (!semester || !date.isValid() || !isValidCalendarDate(semester.startDate)) return 0;
    const week = resolveSemesterWeekNumber(semester.startDate, date.format('YYYY-MM-DD'), startOfWeek);
    if (week === null || week < 1) return 0;
    return week;
};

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

const getIsoWeekdayFromDayjs = (day: dayjs.Dayjs): number => {
    const dow = day.day();
    return dow === 0 ? 7 : dow;
};

const getIsoWeekdayFromDateStr = (dateStr: string): number | null => {
    if (!isValidCalendarDate(dateStr)) return null;
    const [year, month, day] = dateStr.split('-').map(Number);
    const dow = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
    return dow === 0 ? 7 : dow;
};

const weekdayMatchesSchedule = (scheduleDayOfWeek: number, isoWeekday: number): boolean => (
    scheduleDayOfWeek === isoWeekday || (isoWeekday === 7 && scheduleDayOfWeek === 0)
);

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

export const resolveCourseExceptionsForDate = (
    courseExceptions: CourseException[],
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
    originalDate?: string;
    startTime: string;
    endTime: string;
    location: string;
    modifyException?: CourseException;
    noteException?: CourseException;
    isRescheduledIn?: boolean;
}

export const resolveActiveCourseSessionsForWeek = (
    courses: Course[],
    weekDays: dayjs.Dayjs[],
    weekNum: number,
    courseExceptions: CourseException[] = [],
    semester?: Semester | null,
    semesters?: Semester[] | null,
    startOfWeek: 0 | 1 = 1,
): ResolvedCourseSession[] => {
    const sessions: ResolvedCourseSession[] = [];
    const weekDateSet = new Set(weekDays.map((day) => day.format('YYYY-MM-DD')));
    const activeCourses = courses.filter((course) => isCourseVisibleInSemester(course, semester, semesters));
    const activeCourseById = new Map(activeCourses.map((course) => [course.id, course] as const));
    const activeExceptions = courseExceptions.filter((item) => !item.deletedAt);

    activeCourses.forEach((course) => {
        course.schedule.forEach((schedule) => {
            if (!isCourseScheduleActiveInSemesterWeek(schedule, weekNum, semester)) return;
            weekDays.forEach((day) => {
                if (!weekdayMatchesSchedule(schedule.dayOfWeek, getIsoWeekdayFromDayjs(day))) return;
                const dateStr = day.format('YYYY-MM-DD');
                const resolved = resolveCourseExceptionsForDate(
                    activeExceptions,
                    course.id,
                    dateStr,
                    schedule.startTime,
                );
                if (resolved.cancel) return;
                const modify = resolved.modify;
                if (modify?.newDate && isValidCalendarDate(modify.newDate) && modify.newDate !== dateStr) {
                    return;
                }
                const note = resolved.note;
                sessions.push({
                    course,
                    schedule,
                    dateStr,
                    originalDate: dateStr,
                    startTime: modify?.newStartTime || schedule.startTime,
                    endTime: modify?.newEndTime || schedule.endTime,
                    location: modify?.newLocation || note?.newLocation || schedule.location || course.defaultLocation || '',
                    modifyException: modify,
                    noteException: note,
                    isRescheduledIn: false,
                });
            });
        });
    });

    // 补齐从其他日期通过 modify(newDate) 调入本周（含学期外补课周）的课程时段，语义与 sharedCourseSchedule.ts 保持一致。
    const emittedMovedKeys = new Set<string>();
    activeExceptions.forEach((ex) => {
        if (
            ex.type !== 'modify'
            || !ex.newDate
            || !isValidCalendarDate(ex.newDate)
            || !weekDateSet.has(ex.newDate)
            || ex.originalDate === ex.newDate
        ) {
            return;
        }
        const course = activeCourseById.get(ex.courseId);
        if (!course) return;

        const origWeekday = getIsoWeekdayFromDateStr(ex.originalDate);
        if ((course.schedule ?? []).length === 0) {
            const resolvedFallback = resolveCourseExceptionsForDate(
                activeExceptions,
                course.id,
                ex.originalDate,
                ex.originalStartTime,
            );
            if (resolvedFallback.cancel || resolvedFallback.modify?.id !== ex.id) {
                return;
            }
            const dedupeKey = `${course.id}::${ex.originalDate}::fallback::${ex.id}`;
            if (emittedMovedKeys.has(dedupeKey)) return;
            emittedMovedKeys.add(dedupeKey);
            const targetWeekday = getIsoWeekdayFromDateStr(ex.newDate) ?? 1;
            const syntheticSchedule: CourseSchedule = {
                id: `exception-slot-${ex.id}`,
                dayOfWeek: targetWeekday,
                startTime: ex.originalStartTime || ex.newStartTime || '08:00',
                endTime: ex.newEndTime || '09:30',
                location: ex.newLocation || course.defaultLocation || '',
                weekType: 'all',
                startWeek: 1,
                endWeek: normalizeSemesterTotalWeeks(semester?.totalWeeks),
            };
            sessions.push({
                course,
                schedule: syntheticSchedule,
                dateStr: ex.newDate,
                originalDate: ex.originalDate,
                startTime: ex.newStartTime || syntheticSchedule.startTime,
                endTime: ex.newEndTime || syntheticSchedule.endTime,
                location: ex.newLocation || resolvedFallback.note?.newLocation || course.defaultLocation || '',
                modifyException: ex,
                noteException: resolvedFallback.note,
                isRescheduledIn: true,
            });
            return;
        }

        if (origWeekday === null) {
            return;
        }
        const origDaySlots = (course.schedule ?? []).filter((slot) => {
            if (!weekdayMatchesSchedule(slot.dayOfWeek, origWeekday)) {
                return false;
            }
            return courseExceptionMatchesSlot(ex, slot.startTime);
        });
        const origSemester = semesters && isValidCalendarDate(ex.originalDate)
            ? resolveSemesterForWeek(semesters, ex.originalDate, startOfWeek)
            : semester;
        const origWeekNum = origSemester && isValidCalendarDate(ex.originalDate)
            ? getSemesterWeek(dayjs(ex.originalDate), origSemester, startOfWeek)
            : 0;
        const matchedOriginSlots = origSemester
            ? origDaySlots.filter((slot) => isCourseScheduleActiveInSemesterWeek(slot, origWeekNum, origSemester))
            : origDaySlots;

        if (matchedOriginSlots.length === 0) {
            return;
        }

        matchedOriginSlots.forEach((matchedSlot) => {
            const resolvedSlot = resolveCourseExceptionsForDate(
                activeExceptions,
                course.id,
                ex.originalDate,
                matchedSlot.startTime,
            );
            if (resolvedSlot.cancel || resolvedSlot.modify?.id !== ex.id) {
                return;
            }
            const slotKey = matchedSlot.id || `${matchedSlot.dayOfWeek}-${matchedSlot.startTime}`;
            const hasOriginalStartTime = typeof ex.originalStartTime === 'string' && ex.originalStartTime.trim().length > 0;
            const dedupeKey = !hasOriginalStartTime && ex.newStartTime && matchedOriginSlots.length > 1
                ? `${course.id}::${ex.originalDate}::${ex.newDate}::${ex.newStartTime}`
                : `${course.id}::${ex.originalDate}::${slotKey}::${ex.newDate}`;
            if (emittedMovedKeys.has(dedupeKey)) return;
            emittedMovedKeys.add(dedupeKey);
            sessions.push({
                course,
                schedule: matchedSlot,
                dateStr: ex.newDate!,
                originalDate: ex.originalDate,
                startTime: ex.newStartTime || matchedSlot.startTime,
                endTime: ex.newEndTime || matchedSlot.endTime,
                location: ex.newLocation || resolvedSlot.note?.newLocation || matchedSlot.location || course.defaultLocation || '',
                modifyException: ex,
                noteException: resolvedSlot.note,
                isRescheduledIn: true,
            });
        });
    });

    return sessions;
};

export const resolveCourseSessionAnchorForWeek = (params: {
    course: Course;
    scheduleId?: string;
    sessionDate?: string;
    weekDays: dayjs.Dayjs[];
    weekNum: number;
    courseExceptions: CourseException[];
    semester?: Semester | null;
    semesters?: Semester[] | null;
    startOfWeek?: 0 | 1;
}): {
    schedule: CourseSchedule | undefined;
    sessionDate: dayjs.Dayjs | undefined;
} => {
    const {
        course,
        scheduleId,
        sessionDate,
        weekDays,
        weekNum,
        courseExceptions,
        semester,
        semesters,
        startOfWeek = 1,
    } = params;
    const weekSessions = resolveActiveCourseSessionsForWeek(
        [course],
        weekDays,
        weekNum,
        courseExceptions,
        semester,
        semesters,
        startOfWeek,
    );
    const matchedSession = scheduleId
        ? weekSessions.find((session) => session.schedule.id === scheduleId)
        : undefined;
    const schedule =
        (scheduleId ? course.schedule.find((item) => item.id === scheduleId) : undefined)
        ?? matchedSession?.schedule
        ?? course.schedule[0]
        ?? weekSessions[0]?.schedule;

    if (!schedule) {
        return { schedule: undefined, sessionDate: undefined };
    }

    const weekDateStrSet = new Set(weekDays.map((day) => day.format('YYYY-MM-DD')));
    if (sessionDate && isValidCalendarDate(sessionDate)) {
        if (weekDateStrSet.has(sessionDate)) {
            return { schedule, sessionDate: dayjs(sessionDate) };
        }
        const resolved = resolveCourseExceptionsForDate(
            courseExceptions,
            course.id,
            sessionDate,
            schedule.startTime,
        );
        if (
            resolved.modify?.newDate
            && isValidCalendarDate(resolved.modify.newDate)
            && weekDateStrSet.has(resolved.modify.newDate)
        ) {
            return { schedule, sessionDate: dayjs(sessionDate) };
        }
    }

    if (schedule.id.startsWith('exception-slot-')) {
        const syntheticSession = weekSessions.find((session) => session.schedule.id === schedule.id);
        if (syntheticSession?.originalDate && isValidCalendarDate(syntheticSession.originalDate)) {
            return { schedule, sessionDate: dayjs(syntheticSession.originalDate) };
        }
    }

    const isoDay = schedule.dayOfWeek;
    const regularDay = weekDays.find((day) => {
        const dayIso = ((day.day() + 6) % 7) + 1;
        return dayIso === isoDay || (dayIso === 7 && isoDay === 0);
    });
    if (regularDay && isCourseScheduleActiveInSemesterWeek(schedule, weekNum, semester)) {
        return { schedule, sessionDate: regularDay };
    }

    const incoming = weekSessions.find((session) => (
        session.isRescheduledIn
        && (session.schedule.id === schedule.id || session.schedule.startTime === schedule.startTime)
    ));
    if (incoming?.originalDate && isValidCalendarDate(incoming.originalDate)) {
        return { schedule, sessionDate: incoming.originalDate ? dayjs(incoming.originalDate) : undefined };
    }

    return { schedule, sessionDate: regularDay };
};

const normalizeScheduleDayOfWeek = (dayOfWeek: number): number => (dayOfWeek === 0 ? 7 : dayOfWeek);

const scheduleSlotMatchesOrigin = (
    slot: CourseSchedule,
    origWeekday: number,
    origWeekNum: number,
    originalStartTime: string | undefined,
    semester?: Semester | null,
): boolean => {
    if (!weekdayMatchesSchedule(slot.dayOfWeek, origWeekday)) {
        return false;
    }
    if (semester && !isCourseScheduleActiveInSemesterWeek(slot, origWeekNum, semester)) {
        return false;
    }
    return courseExceptionMatchesSlot({ originalStartTime }, slot.startTime);
};

export const hasCourseScheduleMigrationCandidate = (
    oldSchedules: readonly CourseSchedule[],
    newSchedules: readonly CourseSchedule[],
): boolean => {
    const newById = new Map(newSchedules.map((slot) => [slot.id, slot] as const));
    return oldSchedules.some((oldSlot) => {
        const nextSlot = oldSlot.id ? newById.get(oldSlot.id) : undefined;
        if (!nextSlot) {
            return true;
        }
        return (
            normalizeScheduleDayOfWeek(oldSlot.dayOfWeek) !== normalizeScheduleDayOfWeek(nextSlot.dayOfWeek)
            || oldSlot.startTime !== nextSlot.startTime
            || oldSlot.weekType !== nextSlot.weekType
            || oldSlot.startWeek !== nextSlot.startWeek
            || oldSlot.endWeek !== nextSlot.endWeek
        );
    });
};

export interface CourseExceptionReconciliationPlan {
    updates: CourseException[];
    deleteIds: string[];
}

export const planCourseExceptionReconciliation = (params: {
    courseId: string;
    oldSchedules: readonly CourseSchedule[];
    newSchedules: readonly CourseSchedule[];
    courseExceptions: readonly CourseException[];
    semester?: Semester | null;
    semesters?: readonly Semester[] | null;
    courseSemesterId?: string;
    startOfWeek?: 0 | 1;
}): CourseExceptionReconciliationPlan => {
    const {
        courseId,
        oldSchedules,
        newSchedules,
        courseExceptions,
        semester,
        semesters,
        courseSemesterId,
        startOfWeek = 1,
    } = params;
    if (oldSchedules.length === 0) {
        return { updates: [], deleteIds: [] };
    }

    const newById = new Map(newSchedules.map((slot) => [slot.id, slot] as const));
    const updates: CourseException[] = [];
    const deleteIds: string[] = [];

    for (const ex of courseExceptions) {
        if (ex.deletedAt || ex.courseId !== courseId) {
            continue;
        }
        const origWeekday = getIsoWeekdayFromDateStr(ex.originalDate);
        if (origWeekday === null) {
            continue;
        }
        let origSemester: Semester | null | undefined;
        if (semesters && semesters.length > 0) {
            if (courseSemesterId && courseSemesterId !== 'default') {
                origSemester = semesters.find((s) => s.id === courseSemesterId && !s.deletedAt);
            } else {
                origSemester = isValidCalendarDate(ex.originalDate)
                    ? resolveSemesterForWeek(semesters, ex.originalDate, startOfWeek)
                    : semester;
            }
        } else {
            origSemester = semester;
        }
        const origWeekNum = origSemester && isValidCalendarDate(ex.originalDate)
            ? getSemesterWeek(dayjs(ex.originalDate), origSemester, startOfWeek)
            : 0;
        const matchingOldSlots = oldSchedules.filter((slot) =>
            scheduleSlotMatchesOrigin(slot, origWeekday, origWeekNum, ex.originalStartTime, origSemester),
        );
        if (matchingOldSlots.length === 0) {
            continue;
        }

        const activeMigratedSlots: CourseSchedule[] = [];
        for (const oldSlot of matchingOldSlots) {
            const migratedNewSlot = oldSlot.id ? newById.get(oldSlot.id) : undefined;
            if (
                migratedNewSlot
                && weekdayMatchesSchedule(migratedNewSlot.dayOfWeek, origWeekday)
                && (!origSemester || isCourseScheduleActiveInSemesterWeek(migratedNewSlot, origWeekNum, origSemester))
            ) {
                activeMigratedSlots.push(migratedNewSlot);
            }
        }

        if (activeMigratedSlots.length > 0) {
            const existingStart = typeof ex.originalStartTime === 'string' ? ex.originalStartTime.trim() : '';
            if (existingStart) {
                if (!activeMigratedSlots.some((s) => s.startTime === existingStart)) {
                    updates.push({
                        ...ex,
                        originalStartTime: activeMigratedSlots[0].startTime,
                    });
                }
            } else if (matchingOldSlots.length > 1 && activeMigratedSlots.length === 1) {
                updates.push({
                    ...ex,
                    originalStartTime: activeMigratedSlots[0].startTime,
                });
            }
            continue;
        }

        const stillBackedByAnotherNewSlot = newSchedules.some((slot) =>
            scheduleSlotMatchesOrigin(slot, origWeekday, origWeekNum, ex.originalStartTime, origSemester),
        );
        if (!stillBackedByAnotherNewSlot) {
            deleteIds.push(ex.id);
        }
    }

    return { updates, deleteIds };
};

export const buildCalendarTaskScheduleUpdate = (
    latest: Task,
    options: {
        date: string;
        startTime?: string;
        endTime?: string;
        nowIso?: string;
    },
): Task => {
    const nowIso = options.nowIso ?? new Date().toISOString();
    const timeFields = {
        startTime: options.startTime,
        endTime: options.endTime,
    };

    if (latest.occurrenceMeta) {
        return {
            ...latest,
            startDate: options.date,
            planDate: options.date,
            ...timeFields,
            updatedAt: nowIso,
        };
    }

    if (latest.dateMode === 'progress') {
        const hasValidRange = Boolean(
            latest.startDate
            && latest.endDate
            && isValidCalendarDate(latest.startDate)
            && isValidCalendarDate(latest.endDate)
            && latest.endDate >= latest.startDate,
        );
        if (hasValidRange) {
            const insideRange = options.date >= latest.startDate! && options.date <= latest.endDate!;
            if (insideRange) {
                return {
                    ...latest,
                    startDate: options.date,
                    planDate: options.date,
                    dateMode: 'progress',
                    endDate: latest.endDate,
                    ...timeFields,
                    updatedAt: nowIso,
                };
            }
            const spanDays = dayjs(latest.endDate!).diff(dayjs(latest.startDate!), 'day');
            const nextEndDate = isValidCalendarDate(options.date)
                ? dayjs(options.date).add(Math.max(0, spanDays), 'day').format('YYYY-MM-DD')
                : latest.endDate;
            return {
                ...latest,
                startDate: options.date,
                planDate: options.date,
                dateMode: 'progress',
                endDate: nextEndDate,
                ...timeFields,
                updatedAt: nowIso,
            };
        }
        const safeEndDate =
            latest.endDate
            && isValidCalendarDate(latest.endDate)
            && isValidCalendarDate(options.date)
            && options.date > latest.endDate
                ? options.date
                : latest.endDate;
        return {
            ...latest,
            startDate: options.date,
            planDate: options.date,
            dateMode: 'progress',
            endDate: safeEndDate,
            ...timeFields,
            updatedAt: nowIso,
        };
    }

    if (latest.dateMode === 'range') {
        const hasValidRange = Boolean(
            latest.startDate
            && latest.endDate
            && isValidCalendarDate(latest.startDate)
            && isValidCalendarDate(latest.endDate)
            && latest.endDate >= latest.startDate,
        );
        if (hasValidRange) {
            const insideRange = options.date >= latest.startDate! && options.date <= latest.endDate!;
            if (insideRange) {
                return {
                    ...latest,
                    dateMode: 'range',
                    startDate: latest.startDate,
                    endDate: latest.endDate,
                    ...timeFields,
                    updatedAt: nowIso,
                };
            }
            const spanDays = dayjs(latest.endDate!).diff(dayjs(latest.startDate!), 'day');
            const nextEndDate = isValidCalendarDate(options.date)
                ? dayjs(options.date).add(Math.max(0, spanDays), 'day').format('YYYY-MM-DD')
                : latest.endDate;
            return {
                ...latest,
                dateMode: 'range',
                startDate: options.date,
                planDate: options.date,
                endDate: nextEndDate,
                ...timeFields,
                updatedAt: nowIso,
            };
        }
        return {
            ...latest,
            dateMode: 'range',
            startDate: options.date,
            planDate: options.date,
            endDate: latest.endDate,
            ...timeFields,
            updatedAt: nowIso,
        };
    }

    return {
        ...latest,
        startDate: options.date,
        planDate: options.date,
        dateMode: 'single',
        endDate: undefined,
        ...timeFields,
        updatedAt: nowIso,
    };
};

export const taskMatchesDate = (task: Task, dateStr: string): boolean => {
    if (task.dateMode === 'range' && task.startDate && task.endDate) {
        return dateStr >= task.startDate && dateStr <= task.endDate;
    }
    return (task.startDate || task.planDate) === dateStr;
};

export const resolveTaskIntervalsOnDate = (
    task: Task,
    dateStr: string,
    prevDateStr?: string,
): Array<[number, number]> => {
    const range = resolveEffectiveTimeRange(task.startTime, task.endTime, task.estimatedTime);
    if (!range) return [];
    const intervals: Array<[number, number]> = [];

    if (taskMatchesDate(task, dateStr)) {
        if (range.isOvernight) {
            if (MINUTES_PER_DAY > range.startMin) {
                intervals.push([range.startMin, MINUTES_PER_DAY]);
            }
        } else if (range.endMin > range.startMin) {
            intervals.push([range.startMin, range.endMin]);
        }
    }

    if (range.isOvernight && prevDateStr && taskMatchesDate(task, prevDateStr)) {
        if (range.endMin > 0) {
            intervals.push([0, range.endMin]);
        }
    }

    return intervals;
};

export const resolveQuickSlotMinStartMinutes = (params: {
    dateStr: string;
    logicalTodayStr: string;
    now: dayjs.Dayjs;
    startHour: number;
    stepMinutes?: number;
}): number | undefined => {
    const { dateStr, logicalTodayStr, now, startHour, stepMinutes = 15 } = params;
    if (dateStr !== logicalTodayStr) {
        return undefined;
    }
    const wallDateStr = now.format('YYYY-MM-DD');
    if (wallDateStr > logicalTodayStr) {
        return MINUTES_PER_DAY;
    }
    if (wallDateStr < logicalTodayStr) {
        return undefined;
    }
    const nowMinutes = (now.hour() * 60) + now.minute();
    const safeStep = stepMinutes > 0 ? stepMinutes : 15;
    return Math.max(startHour * 60, Math.ceil(nowMinutes / safeStep) * safeStep);
};

export const findFirstAvailableSlot = (params: {
    dateStr: string;
    durationMinutes: number;
    startHour: number;
    endHour: number;
    courseSessions: ResolvedCourseSession[];
    tasks: Task[];
    stepMinutes?: number;
    minStartMinutes?: number;
}): { date: string; start: string; end: string } | null => {
    const {
        dateStr,
        durationMinutes,
        startHour,
        endHour,
        courseSessions,
        tasks,
        stepMinutes = 15,
        minStartMinutes,
    } = params;
    if (!isValidCalendarDate(dateStr) || durationMinutes <= 0) {
        return null;
    }
    const safeStep = stepMinutes > 0 ? stepMinutes : 15;
    const searchStart = Math.max(startHour * 60, minStartMinutes ?? (startHour * 60));
    const limitEnd = endHour * 60;
    if (searchStart + durationMinutes > limitEnd) {
        return null;
    }

    const prevDateStr = dayjs(dateStr).subtract(1, 'day').format('YYYY-MM-DD');
    const busy: Array<[number, number]> = [];

    courseSessions.forEach((session) => {
        if (session.dateStr === dateStr) {
            const start = parseTimeToMinutes(session.startTime);
            const end = isOvernightTimeRange(session.startTime, session.endTime)
                ? MINUTES_PER_DAY
                : parseTimeToMinutes(session.endTime);
            if (end > start) busy.push([start, end]);
        } else if (session.dateStr === prevDateStr && isOvernightTimeRange(session.startTime, session.endTime)) {
            const end = parseTimeToMinutes(session.endTime);
            if (end > 0) busy.push([0, end]);
        }
    });

    tasks.forEach((entry) => {
        if (entry.deletedAt || !entry.startTime) return;
        resolveTaskIntervalsOnDate(entry, dateStr, prevDateStr).forEach((interval) => {
            busy.push(interval);
        });
    });

    // 裁剪至 [searchStart, limitEnd]，排序并合并重叠/相邻占用区间，求出精确空闲段。
    const clipped = busy
        .map(([start, end]): [number, number] => [Math.max(searchStart, start), Math.min(limitEnd, end)])
        .filter(([start, end]) => end > start)
        .sort((a, b) => a[0] - b[0] || a[1] - b[1]);

    const merged: Array<[number, number]> = [];
    for (const [start, end] of clipped) {
        const last = merged[merged.length - 1];
        if (!last || start > last[1]) {
            merged.push([start, end]);
        } else if (end > last[1]) {
            last[1] = end;
        }
    }

    const gaps: Array<[number, number]> = [];
    let cursor = searchStart;
    for (const [busyStart, busyEnd] of merged) {
        if (busyStart > cursor) {
            gaps.push([cursor, busyStart]);
        }
        cursor = Math.max(cursor, busyEnd);
    }
    if (cursor < limitEnd) {
        gaps.push([cursor, limitEnd]);
    }

    for (const [gapStart, gapEnd] of gaps) {
        if (gapEnd - gapStart < durationMinutes) {
            continue;
        }
        const alignedStart = Math.ceil(gapStart / safeStep) * safeStep;
        const slotStart = alignedStart + durationMinutes <= gapEnd ? alignedStart : gapStart;
        return {
            date: dateStr,
            start: formatMinutesToHHMM(slotStart),
            end: formatMinutesToHHMM(slotStart + durationMinutes),
        };
    }

    return null;
};
