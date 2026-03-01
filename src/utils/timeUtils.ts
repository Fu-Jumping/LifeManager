// src/utils/timeUtils.ts
import dayjs from 'dayjs';
import type { AppSettings } from '../types';

type DateInput = string | Date | dayjs.Dayjs;

export const formatTime = (timeStr: string, settings?: AppSettings): string => {
    if (!timeStr) return '';
    
    // Check if timeStr is HH:mm or HH:mm:ss
    const [h, m] = timeStr.split(':');
    const date = dayjs().hour(parseInt(h)).minute(parseInt(m));
    
    if (settings?.schedule?.timeFormat === '12h') {
        return date.format('hh:mm A');
    }
    
    return timeStr; // Default to input (usually 24h) or force 24h logic if needed
};

export const formatDate = (input: DateInput, settings?: AppSettings): string => {
    if (!input) return '';
    
    const date = dayjs(input);
    if (!date.isValid()) return typeof input === 'string' ? input : String(input);
    
    const format = settings?.schedule?.dateFormat || 'YYYY-MM-DD';
    const separator = settings?.schedule?.dateSeparator || '-';
    
    // Replace separators if format allows customization
    // Note: YYYY年MM月DD日 usually doesn't use standard separators like -/.
    if (format === 'YYYY-MM-DD' || format === 'MM/DD/YYYY' || format === 'DD.MM.YYYY') {
        // Naive replacement based on known formats
        // Better approach: Construct format string based on components
        if (format === 'YYYY-MM-DD') {
            return date.format(`YYYY${separator}MM${separator}DD`);
        }
        if (format === 'MM/DD/YYYY') {
            return date.format(`MM${separator}DD${separator}YYYY`);
        }
        if (format === 'DD.MM.YYYY') {
            return date.format(`DD${separator}MM${separator}YYYY`);
        }
    }
    
    return date.format(format);
};

export const formatMonthTitle = (input: DateInput, settings?: AppSettings): string => {
    const date = dayjs(input);
    if (!date.isValid()) return '';
    const format = settings?.schedule?.dateFormat || 'YYYY-MM-DD';
    const separator = settings?.schedule?.dateSeparator || '-';

    if (format === 'YYYY年MM月DD日') return date.format('YYYY年MM月');
    if (format === 'YYYY-MM-DD') return date.format(`YYYY${separator}MM`);
    if (format === 'MM/DD/YYYY') return date.format(`MM${separator}YYYY`);
    if (format === 'DD.MM.YYYY') return date.format(`MM${separator}YYYY`);
    return date.format('YYYY-MM');
};

export const formatMonthDay = (input: DateInput, settings?: AppSettings): string => {
    const date = dayjs(input);
    if (!date.isValid()) return '';
    const format = settings?.schedule?.dateFormat || 'YYYY-MM-DD';
    const separator = settings?.schedule?.dateSeparator || '-';

    if (format === 'YYYY年MM月DD日') return date.format('MM月DD日');
    return date.format(`MM${separator}DD`);
};

export const formatDateRange = (start: DateInput, end: DateInput, settings?: AppSettings): string => {
    return `${formatDate(start, settings)} ~ ${formatDate(end, settings)}`;
};

export const getGreeting = (username: string = 'User', settings?: AppSettings) => {
    const hour = new Date().getHours();
    
    if (hour < 6) {
        return '凌晨好，注意休息';
    }
    if (hour < 12) {
        return settings?.general?.greetings?.morning || `早上好，${username}`;
    }
    if (hour < 18) {
        return settings?.general?.greetings?.afternoon || `下午好，${username}`;
    }
    return settings?.general?.greetings?.evening || `晚上好，${username}`;
};

export const formatTimeRange = (start: string, end: string, settings?: AppSettings): string => {
    return `${formatTime(start, settings)}-${formatTime(end, settings)}`;
};

export const getGreetingMessage = (username: string = 'User', settings?: AppSettings) => {
    const hour = new Date().getHours();
    let greeting = '';
    let icon = '';

    if (hour < 5) {
        greeting = '凌晨好，注意休息';
        icon = '🌙';
    } else if (hour < 8) {
        greeting = settings?.general?.greetings?.morning || `早上好，${username}`;
        icon = '🌅'; // Sunrise
    } else if (hour < 11) {
        greeting = settings?.general?.greetings?.morning || `上午好，${username}`;
        icon = '☀️'; // Sun
    } else if (hour < 13) {
        greeting = `中午好，${username}`;
        icon = '🌞'; // High Sun
    } else if (hour < 17) {
        greeting = settings?.general?.greetings?.afternoon || `下午好，${username}`;
        icon = '☕'; // Tea/Coffee time
    } else if (hour < 19) {
        greeting = `傍晚好，${username}`;
        icon = '🌇'; // Sunset
    } else if (hour < 22) {
        greeting = settings?.general?.greetings?.evening || `晚上好，${username}`;
        icon = '🌃'; // Night city
    } else {
        greeting = `夜深了，早点休息`;
        icon = '🦉'; // Owl/Night
    }

    return { greeting, icon };
};

export const formatDuration = (minutes: number): { value: string; unit: 'min' | 'h' } => {
    if (minutes < 60) return { value: String(minutes), unit: 'min' };
    if (minutes === 60) return { value: '1', unit: 'h' };

    const hours = Math.floor(minutes / 60);
    const mins = minutes % 60;
    if (mins === 0) return { value: String(hours), unit: 'h' };
    return { value: `${hours}h ${mins}`, unit: 'min' };
};

export const calculateDuration = (startTime: string, endTime: string): number => {
    const [sh, sm] = startTime.split(':').map(Number);
    const [eh, em] = endTime.split(':').map(Number);
    const start = sh * 60 + sm;
    let end = eh * 60 + em;
    if (end < start) end += 24 * 60;
    return end - start;
};

export const checkTimeConflict = <T extends { startTime: string; endTime: string }>(
    startTime: string,
    endTime: string,
    existingLogs: T[]
): T[] => {
    const [sh, sm] = startTime.split(':').map(Number);
    const [eh, em] = endTime.split(':').map(Number);
    const start = sh * 60 + sm;
    let end = eh * 60 + em;
    if (end < start) end += 24 * 60;

    return existingLogs.filter((log) => {
        const [lsh, lsm] = log.startTime.split(':').map(Number);
        const [leh, lem] = log.endTime.split(':').map(Number);
        const ls = lsh * 60 + lsm;
        let le = leh * 60 + lem;
        if (le < ls) le += 24 * 60;
        return start < le && end > ls;
    });
};

export const formatWeekday = (input: DateInput): string => {
    const date = dayjs(input);
    if (!date.isValid()) return '';
    const map = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
    return map[date.day()] || '';
};
