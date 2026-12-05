// src/pages/Calendar/utils.ts
import dayjs from 'dayjs';
import type { Course, CourseException, CourseSchedule, Semester } from '../../types';

export const DEFAULT_START_HOUR = 7;
export const DEFAULT_END_HOUR = 23;
export const HOUR_HEIGHT = 60;
export const TIME_COLUMN_WIDTH = 60;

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
    currentWeek: number
): boolean => {
    if (currentWeek < schedule.startWeek || currentWeek > schedule.endWeek) return false;
    
    if (schedule.weekType === 'odd' && currentWeek % 2 === 0) return false;
    if (schedule.weekType === 'even' && currentWeek % 2 !== 0) return false;
    
    return true;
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
): ResolvedCourseSession[] => {
    const sessions: ResolvedCourseSession[] = [];
    courses.forEach((course) => {
        if (course.deletedAt) return;
        course.schedule.forEach((schedule) => {
            if (!isCourseActiveInWeek(schedule, weekNum)) return;
            const day = weekDays.find((entry) => ((entry.day() + 6) % 7) + 1 === schedule.dayOfWeek);
            if (!day) return;
            const dateStr = day.format('YYYY-MM-DD');
            const exception = courseExceptions.find((item) => (
                !item.deletedAt
                && item.courseId === course.id
                && item.originalDate === dateStr
            ));
            if (exception?.type === 'cancel') return;
            sessions.push({
                course,
                schedule,
                dateStr,
                startTime: exception?.type === 'modify' && exception.newStartTime ? exception.newStartTime : schedule.startTime,
                endTime: exception?.type === 'modify' && exception.newEndTime ? exception.newEndTime : schedule.endTime,
                location: exception?.newLocation || schedule.location || course.defaultLocation || '',
            });
        });
    });
    return sessions;
};
