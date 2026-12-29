import {
  diffCalendarDaysUtc,
  formatLogicalDate,
  isValidCalendarDate,
  normalizeDayStartHour,
  parsePureCalendarDateParts,
} from '../../utils/logicalDate';
import type {
  ResolveSummaryExportWindowInput,
  SummaryExportWindowResult,
} from './types';

export const MAX_RANGE_DAILY_ENUM_DAYS = 1100;
export const LARGE_RANGE_NOTICE_DAYS = 400;

const MS_PER_DAY = 86_400_000;
const WEEKDAY_LABELS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'] as const;

const formatUtcDateYmd = (utcDate: Date): string => {
  const year = String(utcDate.getUTCFullYear()).padStart(4, '0');
  const month = String(utcDate.getUTCMonth() + 1).padStart(2, '0');
  const day = String(utcDate.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

const toUtcDateFromYmd = (ymd: string): Date | null => {
  const parts = parsePureCalendarDateParts(ymd);
  if (!parts) {
    return null;
  }
  const utc = new Date(0);
  utc.setUTCFullYear(parts.year, parts.month - 1, parts.day);
  return utc;
};

/** 纯 UTC 日历加减天数，零时区/夏令时误差。 */
export function shiftCalendarDate(ymd: string, deltaDays: number): string {
  const utc = toUtcDateFromYmd(ymd);
  if (!utc || !Number.isFinite(deltaDays)) {
    return '';
  }
  return formatUtcDateYmd(new Date(utc.getTime() + Math.trunc(deltaDays) * MS_PER_DAY));
}

/** DC-16#1：无全局 dayjs.locale 副作用的纯中文星期格式化。 */
export function formatWeekdayPure(ymd: string): string {
  const utc = toUtcDateFromYmd(ymd);
  if (!utc) {
    return '';
  }
  return WEEKDAY_LABELS[utc.getUTCDay()] ?? '';
}

export function enumerateCalendarDates(
  startDate: string,
  endDate: string,
  maxDays = MAX_RANGE_DAILY_ENUM_DAYS,
): string[] {
  const start = typeof startDate === 'string' ? startDate.trim() : '';
  const end = typeof endDate === 'string' ? endDate.trim() : '';
  if (!isValidCalendarDate(start) || !isValidCalendarDate(end)) {
    return [];
  }
  const [normStart, normEnd] = start <= end ? [start, end] : [end, start];
  const startUtc = toUtcDateFromYmd(normStart);
  const endUtc = toUtcDateFromYmd(normEnd);
  if (!startUtc || !endUtc) {
    return [];
  }

  const limit = Math.max(1, Math.min(maxDays, MAX_RANGE_DAILY_ENUM_DAYS));
  const dates: string[] = [];
  let cursorMs = startUtc.getTime();
  const endMs = endUtc.getTime();
  let guard = 0;

  while (cursorMs <= endMs && guard < limit) {
    dates.push(formatUtcDateYmd(new Date(cursorMs)));
    cursorMs += MS_PER_DAY;
    guard += 1;
  }

  return dates;
}

export function resolveWeekBoundsYmd(
  anchorYmd: string,
  startOfWeek: 0 | 1,
): { startDate: string; endDate: string } | null {
  const trimmed = typeof anchorYmd === 'string' ? anchorYmd.trim() : '';
  const utc = toUtcDateFromYmd(trimmed);
  if (!utc) {
    return null;
  }
  const dow = utc.getUTCDay();
  const offset = startOfWeek === 1 ? (dow === 0 ? 6 : dow - 1) : dow;
  const startMs = utc.getTime() - offset * MS_PER_DAY;
  const endMs = startMs + 6 * MS_PER_DAY;
  return {
    startDate: formatUtcDateYmd(new Date(startMs)),
    endDate: formatUtcDateYmd(new Date(endMs)),
  };
}

export function resolveMonthBoundsYmd(
  anchorYmd: string,
): { startDate: string; endDate: string; lastDay: number; year: number; month: number } | null {
  const trimmed = typeof anchorYmd === 'string' ? anchorYmd.trim() : '';
  const parts = parsePureCalendarDateParts(trimmed);
  if (!parts) {
    return null;
  }
  const lastDayUtc = new Date(0);
  lastDayUtc.setUTCFullYear(parts.year, parts.month, 0);
  const lastDay = lastDayUtc.getUTCDate();
  const yearStr = String(parts.year).padStart(4, '0');
  const monthStr = String(parts.month).padStart(2, '0');
  const lastDayStr = String(lastDay).padStart(2, '0');
  return {
    startDate: `${yearStr}-${monthStr}-01`,
    endDate: `${yearStr}-${monthStr}-${lastDayStr}`,
    lastDay,
    year: parts.year,
    month: parts.month,
  };
}

export function isFuturePeriod(input: {
  kind: 'day' | 'week' | 'month' | 'year' | 'range';
  date?: string;
  startDate?: string;
  endDate?: string;
  year?: number;
  logicalToday: string;
  startOfWeek?: 0 | 1;
}): boolean {
  const today = typeof input.logicalToday === 'string' ? input.logicalToday.trim() : '';
  if (!isValidCalendarDate(today)) {
    return false;
  }
  const startOfWeek: 0 | 1 = input.startOfWeek === 0 ? 0 : 1;

  if (input.kind === 'day') {
    const candidate = (input.date ?? input.startDate ?? '').trim();
    return isValidCalendarDate(candidate) && candidate > today;
  }

  if (input.kind === 'week') {
    const candidate = (input.startDate ?? input.date ?? input.endDate ?? '').trim();
    const selected = resolveWeekBoundsYmd(candidate, startOfWeek);
    const current = resolveWeekBoundsYmd(today, startOfWeek);
    return Boolean(selected && current && selected.startDate > current.startDate);
  }

  if (input.kind === 'month') {
    const candidate = (input.startDate ?? input.date ?? input.endDate ?? '').trim();
    const selected = resolveMonthBoundsYmd(candidate);
    const current = resolveMonthBoundsYmd(today);
    return Boolean(selected && current && selected.startDate > current.startDate);
  }

  if (input.kind === 'year') {
    const todayParts = parsePureCalendarDateParts(today);
    if (!todayParts) return false;
    if (typeof input.year === 'number' && Number.isFinite(input.year)) {
      return Math.trunc(input.year) > todayParts.year;
    }
    const candidate = (input.startDate ?? input.date ?? '').trim();
    const candidateParts = parsePureCalendarDateParts(candidate);
    return Boolean(candidateParts && candidateParts.year > todayParts.year);
  }

  // custom range
  const rawStart = (input.startDate ?? input.date ?? '').trim();
  const rawEnd = (input.endDate ?? input.startDate ?? input.date ?? '').trim();
  if (!isValidCalendarDate(rawStart) || !isValidCalendarDate(rawEnd)) {
    return false;
  }
  const start = rawStart <= rawEnd ? rawStart : rawEnd;
  return start > today;
}

const resolveLogicalTodayInput = (input: ResolveSummaryExportWindowInput): string => {
  const dayStartHour = normalizeDayStartHour(input.dayStartHour);
  if (typeof input.logicalToday === 'string' && isValidCalendarDate(input.logicalToday.trim())) {
    return input.logicalToday.trim();
  }
  if (input.now !== undefined) {
    const resolved = formatLogicalDate(input.now, dayStartHour);
    if (isValidCalendarDate(resolved)) {
      return resolved;
    }
  }
  return formatLogicalDate(undefined, dayStartHour);
};

const formatRangeToken = (startDate: string, endDate: string): string => `${startDate}_${endDate}`;

export function resolveSummaryExportWindow(
  input: ResolveSummaryExportWindowInput,
): SummaryExportWindowResult {
  const startOfWeek: 0 | 1 = input.startOfWeek === 0 ? 0 : 1;
  const logicalToday = resolveLogicalTodayInput(input);

  if (input.template === 'daily') {
    const candidate = (input.date ?? input.startDate ?? logicalToday).trim();
    if (!isValidCalendarDate(candidate)) {
      return {
        allowed: false,
        template: 'daily',
        startDate: '',
        endDate: '',
        effectiveEndDate: '',
        fileNameToken: '',
        warningMessage: '日期格式无效，请使用 YYYY-MM-DD 格式',
      };
    }
    if (candidate > logicalToday) {
      return {
        allowed: false,
        template: 'daily',
        startDate: candidate,
        endDate: candidate,
        effectiveEndDate: logicalToday,
        fileNameToken: candidate,
        warningMessage: '未来日期不可导出',
        restrictionHint: '请选择今天或已过的历史日期进行导出。',
      };
    }
    return {
      allowed: true,
      template: 'daily',
      startDate: candidate,
      endDate: candidate,
      effectiveEndDate: candidate,
      fileNameToken: candidate,
    };
  }

  if (input.template === 'range') {
    const rawStart = (input.startDate ?? input.date ?? '').trim();
    const rawEnd = (input.endDate ?? input.startDate ?? input.date ?? '').trim();
    if (!isValidCalendarDate(rawStart) || !isValidCalendarDate(rawEnd)) {
      return {
        allowed: false,
        template: 'range',
        startDate: '',
        endDate: '',
        effectiveEndDate: '',
        fileNameToken: '',
        warningMessage: '区间日期格式无效，请使用 YYYY-MM-DD 格式',
      };
    }
    const [startDate, endDate] = rawStart <= rawEnd ? [rawStart, rawEnd] : [rawEnd, rawStart];
    const token = formatRangeToken(startDate, endDate);

    if (startDate > logicalToday) {
      return {
        allowed: false,
        template: 'range',
        startDate,
        endDate,
        effectiveEndDate: logicalToday,
        fileNameToken: token,
        warningMessage: '未来区间不可导出',
        restrictionHint: '请选择包含今天或已过日期的区间进行导出。',
      };
    }

    const effectiveEndDate = endDate > logicalToday ? logicalToday : endDate;
    const totalDays = (diffCalendarDaysUtc(startDate, endDate) ?? 0) + 1;
    const noticeMessage = totalDays > MAX_RANGE_DAILY_ENUM_DAYS
      ? '区间超过 1100 天，趋势图将自动按月汇总展示'
      : undefined;

    return {
      allowed: true,
      template: 'range',
      startDate,
      endDate,
      effectiveEndDate,
      fileNameToken: token,
      ...(noticeMessage ? { noticeMessage } : {}),
    };
  }

  if (input.template === 'weekly') {
    const rawAnchor = (input.startDate ?? input.date ?? input.endDate ?? logicalToday).trim();
    const selectedWeek = resolveWeekBoundsYmd(rawAnchor, startOfWeek);
    const currentWeek = resolveWeekBoundsYmd(logicalToday, startOfWeek);
    if (!selectedWeek || !currentWeek) {
      return {
        allowed: false,
        template: 'weekly',
        startDate: '',
        endDate: '',
        effectiveEndDate: '',
        fileNameToken: '',
        warningMessage: '日期格式无效，请使用 YYYY-MM-DD 格式',
      };
    }

    const selectedToken = formatRangeToken(selectedWeek.startDate, selectedWeek.endDate);

    if (selectedWeek.startDate > currentWeek.startDate) {
      return {
        allowed: false,
        template: 'weekly',
        startDate: selectedWeek.startDate,
        endDate: selectedWeek.endDate,
        effectiveEndDate: logicalToday,
        fileNameToken: selectedToken,
        warningMessage: '未来周不可导出',
        restrictionHint: '请选择已结束的历史周，或点击顶栏日历按钮使用自定义区间导出。',
      };
    }

    if (selectedWeek.startDate < currentWeek.startDate) {
      return {
        allowed: true,
        template: 'weekly',
        startDate: selectedWeek.startDate,
        endDate: selectedWeek.endDate,
        effectiveEndDate: selectedWeek.endDate,
        fileNameToken: selectedToken,
      };
    }

    if (logicalToday === currentWeek.startDate) {
      const prevAnchor = shiftCalendarDate(currentWeek.startDate, -1);
      const previousWeek = resolveWeekBoundsYmd(prevAnchor, startOfWeek)!;
      return {
        allowed: true,
        template: 'weekly',
        startDate: previousWeek.startDate,
        endDate: previousWeek.endDate,
        effectiveEndDate: previousWeek.endDate,
        fileNameToken: formatRangeToken(previousWeek.startDate, previousWeek.endDate),
        noticeMessage: '当前为本周第一天，将导出上周完整周期数据',
      };
    }

    if (logicalToday !== currentWeek.endDate) {
      return {
        allowed: false,
        template: 'weekly',
        startDate: selectedWeek.startDate,
        endDate: selectedWeek.endDate,
        effectiveEndDate: logicalToday,
        fileNameToken: selectedToken,
        warningMessage: '当前周仅可在本周最后一天导出',
        restrictionHint: '可点击顶栏日历按钮选择自定义区间导出已过日期。',
        suggestedFallback: {
          template: 'range',
          startDate: selectedWeek.startDate,
          endDate: logicalToday,
        },
      };
    }

    return {
      allowed: true,
      template: 'weekly',
      startDate: selectedWeek.startDate,
      endDate: selectedWeek.endDate,
      effectiveEndDate: logicalToday,
      fileNameToken: selectedToken,
    };
  }

  // monthly
  const rawAnchor = (input.startDate ?? input.date ?? input.endDate ?? logicalToday).trim();
  const selectedMonth = resolveMonthBoundsYmd(rawAnchor);
  const currentMonth = resolveMonthBoundsYmd(logicalToday);
  const todayParts = parsePureCalendarDateParts(logicalToday);
  if (!selectedMonth || !currentMonth || !todayParts) {
    return {
      allowed: false,
      template: 'monthly',
      startDate: '',
      endDate: '',
      effectiveEndDate: '',
      fileNameToken: '',
      warningMessage: '日期格式无效，请使用 YYYY-MM-DD 格式',
    };
  }

  const selectedToken = formatRangeToken(selectedMonth.startDate, selectedMonth.endDate);

  if (selectedMonth.startDate > currentMonth.startDate) {
    return {
      allowed: false,
      template: 'monthly',
      startDate: selectedMonth.startDate,
      endDate: selectedMonth.endDate,
      effectiveEndDate: logicalToday,
      fileNameToken: selectedToken,
      warningMessage: '未来月不可导出',
      restrictionHint: '请选择已结束的历史月份，或点击顶栏日历按钮使用自定义区间导出。',
    };
  }

  if (selectedMonth.startDate < currentMonth.startDate) {
    return {
      allowed: true,
      template: 'monthly',
      startDate: selectedMonth.startDate,
      endDate: selectedMonth.endDate,
      effectiveEndDate: selectedMonth.endDate,
      fileNameToken: selectedToken,
    };
  }

  if (todayParts.day === 1) {
    const prevAnchor = shiftCalendarDate(currentMonth.startDate, -1);
    const previousMonth = resolveMonthBoundsYmd(prevAnchor)!;
    return {
      allowed: true,
      template: 'monthly',
      startDate: previousMonth.startDate,
      endDate: previousMonth.endDate,
      effectiveEndDate: previousMonth.endDate,
      fileNameToken: formatRangeToken(previousMonth.startDate, previousMonth.endDate),
      noticeMessage: '当前为本月 1 日，将导出上月完整周期数据',
    };
  }

  const exportStartDay = currentMonth.lastDay - 2;
  if (todayParts.day < exportStartDay) {
    return {
      allowed: false,
      template: 'monthly',
      startDate: selectedMonth.startDate,
      endDate: selectedMonth.endDate,
      effectiveEndDate: logicalToday,
      fileNameToken: selectedToken,
      warningMessage: '当前月仅可在月末最后 3 天或次月 1 日导出',
      restrictionHint: '可点击顶栏日历按钮选择自定义区间导出已过日期。',
      suggestedFallback: {
        template: 'range',
        startDate: selectedMonth.startDate,
        endDate: logicalToday,
      },
    };
  }

  return {
    allowed: true,
    template: 'monthly',
    startDate: selectedMonth.startDate,
    endDate: selectedMonth.endDate,
    effectiveEndDate: selectedMonth.endDate > logicalToday ? logicalToday : selectedMonth.endDate,
    fileNameToken: selectedToken,
  };
}
