import dayjs from 'dayjs';
import type { ReflectionLetter } from '../types';
import { formatLogicalDate, isValidCalendarDate } from '../utils/logicalDate';

export interface ReflectionWindow {
  weekStart: string;
  weekEnd: string;
}

const DATE_FORMAT = 'YYYY-MM-DD';

/** 周复盘对话的规范指令文本（快捷指令/周历入口/定时提醒统一发送这句）。 */
export const WEEKLY_REFLECTION_COMMAND_TEXT = '帮我做本周复盘';

/**
 * 复盘窗口 = 锚点时刻往前倒推 7 天（含锚点当天，闭区间）。
 * 自本批起复盘不再对齐自然周；ReflectionLetter.weekStart/weekEnd 的语义同步升级为「窗口起止」。
 */
export const resolveReflectionWindow = (
  anchorDate: string,
  dayStartHour?: number,
): ReflectionWindow => {
  const parsed = isValidCalendarDate(anchorDate) ? dayjs(anchorDate) : dayjs(NaN);
  const anchor = parsed.isValid() ? parsed : dayjs(formatLogicalDate(undefined, dayStartHour));
  return {
    weekEnd: anchor.format(DATE_FORMAT),
    weekStart: anchor.subtract(6, 'day').format(DATE_FORMAT),
  };
};

/**
 * 周历入口锚点口径：锚点 = min(所查看自然周的周日, 今天)。
 * 查看过去周 → 窗口恰为该自然周（周一~周日）；查看本周 → 滚动窗口（今天往前 7 天）。
 */
export const resolveCalendarReflectionAnchor = (
  viewedWeekEnd: string,
  today: string,
  dayStartHour?: number,
): string => {
  const safeToday = isValidCalendarDate(today) ? today : formatLogicalDate(undefined, dayStartHour);
  if (!isValidCalendarDate(viewedWeekEnd)) {
    return safeToday;
  }
  return viewedWeekEnd <= safeToday ? viewedWeekEnd : safeToday;
};

const isActiveLetter = (letter: ReflectionLetter): boolean => !letter.deletedAt;

/**
 * 复盘行动默认计划日期 = 复盘窗口结束日 + 1 天；
 * 供弹窗展示、渲染桥接与主进程 AI `reflectionLetter.act` 共用单一口径。
 */
export const resolveReflectionActionPlanDate = (
  weekEnd: string,
  dayStartHour?: number,
): string => {
  const parsed = isValidCalendarDate(weekEnd) ? dayjs(weekEnd) : dayjs(NaN);
  const base = parsed.isValid() ? parsed : dayjs(formatLogicalDate(undefined, dayStartHour));
  return base.add(1, 'day').format(DATE_FORMAT);
};

/**
 * 上一份复盘 = 最近一封 active 信且其窗口终点严格早于当前窗口起点（窗口不重叠）。
 * 对自然周存量信与旧的 weekStart 比较等价；滚动窗口下可排除与本次窗口重叠的近期信。
 */
export const findPreviousReflectionLetter = (
  letters: ReflectionLetter[] | undefined,
  windowStart: string,
): ReflectionLetter | undefined => {
  if (!isValidCalendarDate(windowStart)) {
    return undefined;
  }
  return (letters ?? [])
    .filter(
      (letter) =>
        isActiveLetter(letter)
        && isValidCalendarDate(letter.weekStart)
        && isValidCalendarDate(letter.weekEnd)
        && letter.weekStart <= letter.weekEnd
        && letter.weekEnd < windowStart,
    )
    .reduce<ReflectionLetter | undefined>(
      (latest, letter) => (!latest || letter.weekEnd > latest.weekEnd ? letter : latest),
      undefined,
    );
};
