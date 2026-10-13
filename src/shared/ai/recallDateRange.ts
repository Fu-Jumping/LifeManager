export const addDays = (date: string, days: number): string => {
  const value = new Date(`${date}T00:00:00.000Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
};

// 周一起算：周日归入前一周，保证「周」恒为周一至周日的自然周。
export const getWeekMonday = (date: string): string => {
  const value = new Date(`${date}T00:00:00.000Z`);
  const day = value.getUTCDay();
  const offset = day === 0 ? -6 : 1 - day;
  value.setUTCDate(value.getUTCDate() + offset);
  return value.toISOString().slice(0, 10);
};

export const WEEKDAY_INDEX: Record<string, number> = {
  一: 1,
  二: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  日: 7,
  天: 7,
};

export interface RecallDateRange {
  label: '上上周' | '上周' | '本周';
  start: string;
  end: string;
}

const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/u;

const isValidIsoDate = (value: string): boolean =>
  ISO_DATE_PATTERN.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00.000Z`));

// 带「周X」时区间仍返回该日所在完整自然周（便于按区间过滤与展示），label 不细化到具体日。
export const resolveRecallDateRange = (
  text: string,
  activeDate: string,
): RecallDateRange | null => {
  if (!isValidIsoDate(activeDate)) {
    return null;
  }

  // 「上上周」必须先于「上周」匹配（上上周包含上周字面量）。
  if (/上上周(?:周?[一二三四五六日天])?/u.test(text)) {
    const monday = addDays(getWeekMonday(activeDate), -14);
    return {
      label: '上上周',
      start: monday,
      end: addDays(monday, 6),
    };
  }

  if (/上周(?:周?[一二三四五六日天])?/u.test(text)) {
    const monday = addDays(getWeekMonday(activeDate), -7);
    return {
      label: '上周',
      start: monday,
      end: addDays(monday, 6),
    };
  }

  if (/本周|这周/u.test(text)) {
    const monday = getWeekMonday(activeDate);
    return {
      label: '本周',
      start: monday,
      end: addDays(monday, 6),
    };
  }

  return null;
};
