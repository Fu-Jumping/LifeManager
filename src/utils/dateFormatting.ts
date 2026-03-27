import dayjs from 'dayjs';
import type { AppSettings } from '../types';

type DateInput = string | Date | dayjs.Dayjs;

export const formatTime = (timeStr: string, settings?: AppSettings): string => {
  if (!timeStr) return '';

  const [h, m] = timeStr.split(':');
  const date = dayjs().hour(parseInt(h)).minute(parseInt(m));

  if (settings?.schedule?.timeFormat === '12h') {
    return date.format('hh:mm A');
  }

  return timeStr;
};

export const formatDate = (input: DateInput, settings?: AppSettings): string => {
  if (!input) return '';

  const date = dayjs(input);
  if (!date.isValid()) return typeof input === 'string' ? input : String(input);

  const format = settings?.schedule?.dateFormat || 'YYYY-MM-DD';
  const separator = settings?.schedule?.dateSeparator || '-';

  if (format === 'YYYY-MM-DD') {
    return date.format(`YYYY${separator}MM${separator}DD`);
  }

  if (format === 'MM/DD/YYYY') {
    return date.format(`MM${separator}DD${separator}YYYY`);
  }

  if (format === 'DD.MM.YYYY') {
    return date.format(`DD${separator}MM${separator}YYYY`);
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
