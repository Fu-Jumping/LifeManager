import dayjs from 'dayjs';
import type { AppSettings } from '../types';
import { parseHourMinute, parseStrictDateInput } from './logicalDate';

type DateInput = string | Date | dayjs.Dayjs;

/**
 * 本地时区 ISO 日期（YYYY-MM-DD），与用户 dateFormat 设置无关。
 * 供「今天」锚点、比较与持久化等必须稳定为 ISO 形态的场景使用——
 * formatDate 会随 dateFormat 设置变形（如 MM/DD/YYYY），不能作锚点。
 */
export const formatIsoDateLocal = (date: Date): string => {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) {
    return '';
  }
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

export const formatClockTimeByHourCycle = (
  date: dayjs.Dayjs | Date,
  hourCycle: '12h' | '24h',
  showSeconds = false,
): string => {
  const d = dayjs(date);
  if (!d.isValid()) {
    return '';
  }

  const hour = d.hour();
  const minute = String(d.minute()).padStart(2, '0');
  const secondsPart = showSeconds ? `:${String(d.second()).padStart(2, '0')}` : '';

  if (hourCycle === '12h') {
    const period = hour >= 12 ? 'PM' : 'AM';
    const hour12 = hour % 12 === 0 ? 12 : hour % 12;
    return `${String(hour12).padStart(2, '0')}:${minute}${secondsPart} ${period}`;
  }

  return `${String(hour).padStart(2, '0')}:${minute}${secondsPart}`;
};

export const formatTime = (timeStr: string, settings?: AppSettings): string => {
  if (!timeStr) return '';

  const parsed = parseHourMinute(timeStr, { allow24: true });
  if (!parsed) {
    return timeStr;
  }

  if (settings?.schedule?.timeFormat === '12h') {
    if (parsed.hour === 24) {
      return '次日 12:00 AM';
    }
    const period = parsed.hour >= 12 ? 'PM' : 'AM';
    const hour12 = parsed.hour % 12 === 0 ? 12 : parsed.hour % 12;
    return `${String(hour12).padStart(2, '0')}:${String(parsed.minute).padStart(2, '0')} ${period}`;
  }

  if (parsed.hour === 24) {
    return '24:00';
  }

  return `${String(parsed.hour).padStart(2, '0')}:${String(parsed.minute).padStart(2, '0')}`;
};

export const formatDate = (input: DateInput, settings?: AppSettings): string => {
  if (!input) return '';

  const date = parseStrictDateInput(input);
  if (!date) return typeof input === 'string' ? input : '';

  const format = settings?.schedule?.dateFormat || 'YYYY-MM-DD';
  const separator = settings?.schedule?.dateSeparator || '-';

  if (format === 'YYYY年MM月DD日') {
    return date.format('YYYY年MM月DD日');
  }

  if (format === 'MM/DD/YYYY') {
    return date.format(`MM${separator}DD${separator}YYYY`);
  }

  if (format === 'DD.MM.YYYY') {
    return date.format(`DD${separator}MM${separator}YYYY`);
  }

  return date.format(`YYYY${separator}MM${separator}DD`);
};

export const formatMonthTitle = (input: DateInput, settings?: AppSettings): string => {
  const date = parseStrictDateInput(input);
  if (!date) return '';

  const format = settings?.schedule?.dateFormat || 'YYYY-MM-DD';
  const separator = settings?.schedule?.dateSeparator || '-';

  if (format === 'YYYY年MM月DD日') return date.format('YYYY年MM月');
  if (format === 'YYYY-MM-DD') return date.format(`YYYY${separator}MM`);
  if (format === 'MM/DD/YYYY') return date.format(`MM${separator}YYYY`);
  if (format === 'DD.MM.YYYY') return date.format(`MM${separator}YYYY`);

  return date.format('YYYY-MM');
};

export const formatMonthDay = (input: DateInput, settings?: AppSettings): string => {
  const date = parseStrictDateInput(input);
  if (!date) return '';

  const format = settings?.schedule?.dateFormat || 'YYYY-MM-DD';
  const separator = settings?.schedule?.dateSeparator || '-';

  if (format === 'YYYY年MM月DD日') return date.format('MM月DD日');
  if (format === 'DD.MM.YYYY') return date.format(`DD${separator}MM`);

  return date.format(`MM${separator}DD`);
};

export const formatDateRange = (start: DateInput, end: DateInput, settings?: AppSettings): string => {
  if (!parseStrictDateInput(start) || !parseStrictDateInput(end)) {
    return '';
  }
  return `${formatDate(start, settings)} ~ ${formatDate(end, settings)}`;
};
