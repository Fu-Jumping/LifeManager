// src/pages/Calendar/utils.ts
import dayjs from 'dayjs';
import type { Course, CourseException, CourseSchedule, Semester, Task } from '../../types';

export const DEFAULT_START_HOUR = 7;
export const DEFAULT_END_HOUR = 23;
export const HOUR_HEIGHT = 60;
export const TIME_COLUMN_WIDTH = 60;

const MINUTES_PER_DAY = 24 * 60;

export const parseTimeToMinutes = (value?: string): number => {
    if (!value) return 0;
    const [hour, minute] = value.split(':').map(Number);
    return (hour * 60) + minute;
};

export const formatMinutesToHHMM = (value: number): string => {
    const safe = Math.max(0, Math.min((23 * 60) + 59, Math.round(value)));
    const hour = Math.floor(safe / 60);
    const minute = safe % 60;
    return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
};

export const isOvernightTimeRange = (startTime?: string, endTime?: string): boolean => {
    if (!startTime || !endTime) return false;
    return parseTimeToMinutes(endTime) < parseTimeToMinutes(startTime);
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
    const [h, m] = time.split(':').map(Number);
    if (h < startHour) return -1; // Indicates before start time
    return (h - startHour) * HOUR_HEIGHT + (m / 60) * HOUR_HEIGHT;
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
    if (!semester) return 0;
    // Week 1 is the week containing startDate under the active week start day
    const dateWeekStart = getWeekRange(date, startOfWeek).start;
    const semesterWeekStart = getWeekRange(dayjs(semester.startDate), startOfWeek).start;
    const diffDays = dateWeekStart.diff(semesterWeekStart, 'day');
    return Math.floor(diffDays / 7) + 1;
};

export const isCourseActiveInWeek = (
    schedule: CourseSchedule,
    currentWeek: number,
): boolean => {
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

export const resolveActiveCourseSessionsForWeek = (
    courses: Course[],
    weekDays: dayjs.Dayjs[],
    weekNum: number,
    courseExceptions: CourseException[] = [],
    semester?: Semester | null,
): ResolvedCourseSession[] => {
    const sessions: ResolvedCourseSession[] = [];
    courses.forEach((course) => {
        if (course.deletedAt) return;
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
    if (!task.startTime) return [];
    const intervals: Array<[number, number]> = [];
    const startMin = parseTimeToMinutes(task.startTime);
    const overnight = isOvernightTimeRange(task.startTime, task.endTime);

    if (taskMatchesDate(task, dateStr)) {
        if (overnight) {
            intervals.push([startMin, MINUTES_PER_DAY]);
        } else {
            const endMin = task.endTime
                ? parseTimeToMinutes(task.endTime)
                : startMin + (task.estimatedTime && task.estimatedTime > 0 ? task.estimatedTime : 60);
            if (endMin > startMin) {
                intervals.push([startMin, endMin]);
            }
        }
    }

    if (overnight && prevDateStr && taskMatchesDate(task, prevDateStr)) {
        const endMin = parseTimeToMinutes(task.endTime);
        if (endMin > 0) {
            intervals.push([0, endMin]);
        }
    }

    return intervals;
};

export const findFirstAvailableSlot = (params: {
    dateStr: string;
    durationMinutes: number;
    startHour: number;
    endHour: number;
    courseSessions: ResolvedCourseSession[];
    tasks: Task[];
    stepMinutes?: number;
}): { date: string; start: string; end: string } | null => {
    const {
        dateStr,
        durationMinutes,
        startHour,
        endHour,
        courseSessions,
        tasks,
        stepMinutes = 15,
    } = params;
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

    const limitEnd = endHour * 60;
    for (let slotStart = startHour * 60; slotStart + durationMinutes <= limitEnd; slotStart += stepMinutes) {
        const slotEnd = slotStart + durationMinutes;
        if (!busy.some(([busyStart, busyEnd]) => slotStart < busyEnd && slotEnd > busyStart)) {
            return {
                date: dateStr,
                start: formatMinutesToHHMM(slotStart),
                end: formatMinutesToHHMM(slotEnd),
            };
        }
    }

    return null;
};
