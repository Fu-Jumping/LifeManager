/**
 * 将 YYYY-MM-DD 转为 UTC 零点时间戳（毫秒），避免夏令时与本地时区干扰纯日历周数计算。
 */
const parseCalendarDayUtcMs = (dateStr: string): number | null => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    return null;
  }
  const [y, m, d] = dateStr.split('-').map(Number);
  if (!Number.isFinite(y) || !Number.isFinite(m) || !Number.isFinite(d)) {
    return null;
  }
  const ms = Date.UTC(y, m - 1, d);
  const check = new Date(ms);
  if (
    check.getUTCFullYear() !== y
    || check.getUTCMonth() !== m - 1
    || check.getUTCDate() !== d
  ) {
    return null;
  }
  return ms;
};

const MS_PER_DAY = 24 * 60 * 60 * 1000;

/**
 * 按周一或周日对齐计算学期周次：学期开始日所在的完整自然周即为第 1 周。
 * 若 targetDate 早于第 1 周开始日返回 0，若日期无效返回 null。
 */
export const resolveSemesterWeekNumber = (
  semesterStartDate: string,
  targetDate: string,
  startOfWeek: 0 | 1 = 1,
): number | null => {
  const startMs = parseCalendarDayUtcMs(semesterStartDate);
  const targetMs = parseCalendarDayUtcMs(targetDate);
  if (startMs === null || targetMs === null) {
    return null;
  }

  const startWeekOffset = ((new Date(startMs).getUTCDay() - startOfWeek) + 7) % 7;
  const targetWeekOffset = ((new Date(targetMs).getUTCDay() - startOfWeek) + 7) % 7;
  const startWeekMs = startMs - startWeekOffset * MS_PER_DAY;
  const targetWeekMs = targetMs - targetWeekOffset * MS_PER_DAY;

  if (targetWeekMs < startWeekMs) {
    return 0;
  }

  return Math.floor((targetWeekMs - startWeekMs) / (7 * MS_PER_DAY)) + 1;
};
