// src/pages/Calendar/utils.ts
import dayjs from 'dayjs';
import type { AppSettings, Course, CourseException, CourseSchedule, Semester, Task } from '../../types';
import { formatTime } from '../../utils/dateFormatting';
import { isValidCalendarDate, parseHourMinute } from '../../utils/logicalDate';

export const DEFAULT_START_HOUR = 7;
export const DEFAULT_END_HOUR = 23;
export const HOUR_HEIGHT = 60;
export const TIME_COLUMN_WIDTH = 60;

const MINUTES_PER_DAY = 24 * 60;

export const parseTimeToMinutes = (value?: string): number => {
    if (!value) return 0;
    const parsed = parseHourMinute(value, { allow24: true });
    return parsed ? parsed.totalMinutes : 0;
};

export const formatMinutesToHHMM = (value: number): string => {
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
    if (!startTime) return 0;
    const start = parseTimeToMinutes(startTime);
    if (!endTime) return fallbackMinutes;
    const end = parseTimeToMinutes(endTime);
    if (end < start) {
        return (MINUTES_PER_DAY - start) + end;
    }
    return Math.max(0, end - start);
};

export const computeWrappedEndTime = (startTime: string, durationMinutes: number): string => {
    const endTotal = parseTimeToMinutes(startTime) + Math.max(1, Math.round(durationMinutes));
    if (endTotal > MINUTES_PER_DAY) {
        return formatMinutesToHHMM(endTotal % MINUTES_PER_DAY);
    }
    if (endTotal === MINUTES_PER_DAY) {
        return '23:59';
    }
    return formatMinutesToHHMM(endTotal);
};

export const pickActiveCurrentSemester = (
    semesters?: Semester[] | null,
): Semester | undefined => {
    const activeSemesters = (semesters ?? []).filter((semester) => !semester.deletedAt);
    return activeSemesters.find((semester) => semester.isCurrent) ?? activeSemesters[0];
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
    const semesterStart = dayjs(semester.startDate);
    if (!semesterStart.isValid()) return 0;
    // Week 1 is the week containing startDate under the active week start day
    const dateWeekStart = getWeekRange(date, startOfWeek).start;
    const semesterWeekStart = getWeekRange(semesterStart, startOfWeek).start;
    const diffDays = dateWeekStart.diff(semesterWeekStart, 'day');
    return Math.floor(diffDays / 7) + 1;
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
    if (weekNum < 1 || weekNum > semester.totalWeeks) {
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

export const resolveCourseExceptionsForDate = (
    courseExceptions: CourseException[],
    courseId: string,
    dateStr: string,
): ResolvedCourseExceptions => {
    let cancel: CourseException | undefined;
    let modify: CourseException | undefined;
    let note: CourseException | undefined;

    for (const item of courseExceptions) {
        if (item.deletedAt || item.courseId !== courseId || item.originalDate !== dateStr) {
            continue;
        }
        if (item.type === 'cancel') {
            cancel = item;
        } else if (item.type === 'modify') {
            modify = item;
        } else if (item.type === 'note') {
            note = item;
        }
    }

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
    startTime: string;
    endTime: string;
    location: string;
}

export const isCourseVisibleInSemester = (
    course: Course,
    currentSemester?: Semester | null,
    semesters?: Semester[] | null,
): boolean => {
    if (course.deletedAt) return false;
    if (course.semesterId && semesters?.some((semester) => semester.id === course.semesterId && Boolean(semester.deletedAt))) {
        return false;
    }
    if (!currentSemester) return true;
    if (!course.semesterId || course.semesterId === 'default') return true;
    return course.semesterId === currentSemester.id;
};

export const resolveActiveCourseSessionsForWeek = (
    courses: Course[],
    weekDays: dayjs.Dayjs[],
    weekNum: number,
    courseExceptions: CourseException[] = [],
    semester?: Semester | null,
    semesters?: Semester[] | null,
): ResolvedCourseSession[] => {
    const sessions: ResolvedCourseSession[] = [];
    courses.forEach((course) => {
        if (!isCourseVisibleInSemester(course, semester, semesters)) return;
        course.schedule.forEach((schedule) => {
            if (!isCourseScheduleActiveInSemesterWeek(schedule, weekNum, semester)) return;
            const day = weekDays.find((entry) => ((entry.day() + 6) % 7) + 1 === schedule.dayOfWeek);
            if (!day) return;
            const dateStr = day.format('YYYY-MM-DD');
            const resolved = resolveCourseExceptionsForDate(courseExceptions, course.id, dateStr);
            if (resolved.cancel) return;
            const modify = resolved.modify;
            const note = resolved.note;
            sessions.push({
                course,
                schedule,
                dateStr,
                startTime: modify?.newStartTime || schedule.startTime,
                endTime: modify?.newEndTime || schedule.endTime,
                location: modify?.newLocation || note?.newLocation || schedule.location || course.defaultLocation || '',
            });
        });
    });
    return sessions;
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
    if (dateStr !== logicalTodayStr || now.format('YYYY-MM-DD') !== logicalTodayStr) {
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
