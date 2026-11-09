import dayjs from 'dayjs';
import type { AppSettings } from '../types';

type DateInput = string | Date | dayjs.Dayjs;

/**
 * 本地时区 ISO 日期（YYYY-MM-DD），与用户 dateFormat 设置无关。
 * 供「今天」锚点、比较与持久化等必须稳定为 ISO 形态的场景使用——
 * formatDate 会随 dateFormat 设置变形（如 MM/DD/YYYY），不能作锚点。
 */
export const formatIsoDateLocal = (date: Date): string => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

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
