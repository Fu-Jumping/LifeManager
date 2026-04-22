// src/pages/Calendar/utils.ts
import dayjs from 'dayjs';
import type { Course, CourseSchedule, Semester } from '../../types';

export const DEFAULT_START_HOUR = 7;
export const DEFAULT_END_HOUR = 23;
export const HOUR_HEIGHT = 60;
export const TIME_COLUMN_WIDTH = 60;

export const getWeekRange = (
    date: dayjs.Dayjs,
    startOfWeek: 0 | 1 = 1,
): { start: dayjs.Dayjs; end: dayjs.Dayjs } => ({
    start: startOfWeek === 1 ? date.startOf('isoWeek') : date.startOf('week'),
    end: startOfWeek === 1 ? date.endOf('isoWeek') : date.endOf('week'),
});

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

export const getSemesterWeek = (date: dayjs.Dayjs, semester?: Semester): number => {
    if (!semester) return 0;
    const start = dayjs(semester.startDate);
    // Week 1 is the week containing startDate
    // diff in weeks might need adjustment based on start of week
    const diffDays = date.diff(start, 'day');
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
