import { isValidCalendarDate } from '../../utils/logicalDate';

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
  label: '上上周' | '上周' | '本周' | '本月' | '上月' | '当日';
  start: string;
  end: string;
}

const isValidIsoDate = (value: string): boolean => isValidCalendarDate(value);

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

// 月区间（2026-11-10 花费月口径立项）：「这个月/本月」「上个月/上月」按自然月聚合。
// 与周分支互斥——周锚点词在场时由 resolveRecallDateRange 周分支优先命中。
export const resolveMonthDateRange = (
  text: string,
  activeDate: string,
): RecallDateRange | null => {
  if (!isValidIsoDate(activeDate)) {
    return null;
  }

  const anchor = new Date(`${activeDate}T00:00:00.000Z`);
  const buildMonthRange = (year: number, monthIndex: number, label: '本月' | '上月'): RecallDateRange => {
    const start = new Date(Date.UTC(year, monthIndex, 1));
    const end = new Date(Date.UTC(year, monthIndex + 1, 0));
    return {
      label,
      start: start.toISOString().slice(0, 10),
      end: end.toISOString().slice(0, 10),
    };
  };

  if (/上个月|上月/u.test(text)) {
    return buildMonthRange(
      anchor.getUTCFullYear(),
      anchor.getUTCMonth() - 1,
      '上月',
    );
  }

  if (/这个月|本月/u.test(text)) {
    return buildMonthRange(anchor.getUTCFullYear(), anchor.getUTCMonth(), '本月');
  }

  return null;
};

// ── 过去侧单日区间（2026-11-17 历史材料读取轮新增） ─────────────────────────
// 回看链路专用消费面（handleRecall 单一消费点），与既有词法三消费面
// （capture 向前 / query 就近年份 / 改期委托）互不交叉：
// - 全部词面都是过去导向（大前天/前天/昨天/今天/N天前/M月D日就近过去/裸周X）；
// - 未来词面（明天/下周X/N天后）刻意不收，防录入句「10月20日要开会」被劫持成回看；
// - M月D日 就近过去取年份：今年解析日不晚于锚点用今年，否则退一年（与查询侧
//   resolveQueryDate 的「就近年份平距取过去」同语义）。
// 词表对账：本表新增词面时须在 recallDateRange.test.ts 登记，并回查
// intentVocabulary 的 RECALL_QUESTION_PATTERN_5 触发面保持同源。

const CN_DIGIT_VALUE: Record<string, number> = {
  一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10,
};

const parseSmallChineseNumber = (value: string): number | null => {
  if (/^\d{1,3}$/u.test(value)) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  // 中文小数字：十 / 十五 / 二十 / 二十五 / 三十（≤39 天窗口够用）。
  let rest = value;
  let tens = 0;
  if (rest.startsWith('三十')) {
    tens = 30;
    rest = rest.slice(2);
  } else if (rest.startsWith('二十')) {
    tens = 20;
    rest = rest.slice(2);
  } else if (rest.startsWith('十')) {
    tens = 10;
    rest = rest.slice(1);
  }
  if (rest.length === 0) {
    return tens > 0 ? tens : null;
  }
  const ones = CN_DIGIT_VALUE[rest];
  if (ones === undefined) {
    return null;
  }
  const total = tens + ones;
  return total > 0 ? total : null;
};

const buildSingleDayRange = (date: string): RecallDateRange => ({
  label: '当日',
  start: date,
  end: date,
});

const isBeforeOrEqual = (date: string, anchor: string): boolean => date <= anchor;

// M月D日 / M-D：今年内就近过去（超锚点或当年无此日如闰日则向前退年）。
const resolveExplicitMonthDay = (anchor: string, monthRaw: string, dayRaw: string): string | null => {
  const month = Number(monthRaw);
  const day = Number(dayRaw);
  if (!(month >= 1 && month <= 12) || !(day >= 1 && day <= 31)) {
    return null;
  }
  const anchorYear = Number(anchor.slice(0, 4));
  const pad = (n: number) => String(n).padStart(2, '0');
  for (let yearOffset = 0; yearOffset <= 8; yearOffset += 1) {
    const candidate = `${anchorYear - yearOffset}-${pad(month)}-${pad(day)}`;
    if (isValidIsoDate(candidate) && isBeforeOrEqual(candidate, anchor)) {
      return candidate;
    }
  }
  return null;
};

// 裸 D号：从当月向前逐月跳过无该日的月份，取 <= anchor 的最近有效日期（AI-08）。
const resolveDayOfMonth = (anchor: string, dayRaw: string): string | null => {
  const day = Number(dayRaw);
  if (!(day >= 1 && day <= 31)) {
    return null;
  }
  const anchorValue = new Date(`${anchor}T00:00:00.000Z`);
  for (let monthOffset = 0; monthOffset <= 12; monthOffset += 1) {
    const year = anchorValue.getUTCFullYear();
    const month = anchorValue.getUTCMonth() - monthOffset;
    const candidate = new Date(Date.UTC(year, month, day));
    const expectedMonth = new Date(Date.UTC(year, month, 1)).getUTCMonth();
    if (candidate.getUTCMonth() !== expectedMonth || candidate.getUTCDate() !== day) {
      continue;
    }
    const iso = candidate.toISOString().slice(0, 10);
    if (isBeforeOrEqual(iso, anchor)) {
      return iso;
    }
  }
  return null;
};

// 裸周X（不带 下/这/本 前缀）：向前最近含当天的该星期几。
const resolveRecentPastWeekday = (anchor: string, weekday: string): string | null => {
  const target = WEEKDAY_INDEX[weekday];
  if (!target) {
    return null;
  }
  const anchorValue = new Date(`${anchor}T00:00:00.000Z`);
  const anchorWeekday = anchorValue.getUTCDay() === 0 ? 7 : anchorValue.getUTCDay();
  // 向前最近的该星期几（含当天）：周几差取正模 7 后往回推。
  const offset = (anchorWeekday - target + 7) % 7;
  return addDays(anchor, -offset);
};

const SINGLE_DAY_RESOLVERS: Array<{
  pattern: RegExp;
  resolve: (anchor: string, match: RegExpExecArray) => string | null;
}> = [
  // 四位年份规则置顶（AI-08），避免「2024-03-10」「2024年3月10日」被吞年。
  {
    pattern: /(?<!\d)(\d{4})年(\d{1,2})月(\d{1,2})[日号](?!\d)/u,
    resolve: (_anchor, match) => {
      const candidate = `${match[1]}-${match[2].padStart(2, '0')}-${match[3].padStart(2, '0')}`;
      return isValidIsoDate(candidate) ? candidate : null;
    },
  },
  {
    pattern: /(?<!\d)(\d{4})-(\d{1,2})-(\d{1,2})(?!\d)/u,
    resolve: (_anchor, match) => {
      const candidate = `${match[1]}-${match[2].padStart(2, '0')}-${match[3].padStart(2, '0')}`;
      return isValidIsoDate(candidate) ? candidate : null;
    },
  },
  // 长词在前防字面量包含（大前天 先于 前天）。
  { pattern: /大前天/u, resolve: (anchor) => addDays(anchor, -3) },
  { pattern: /前天/u, resolve: (anchor) => addDays(anchor, -2) },
  { pattern: /昨天|昨晚|昨夜/u, resolve: (anchor) => addDays(anchor, -1) },
  { pattern: /今天|今日/u, resolve: (anchor) => anchor },
  {
    pattern: /([0-9一二两三四五六七八九十]+)天前/u,
    resolve: (anchor, match) => {
      const count = parseSmallChineseNumber(match[1]);
      return count !== null && count >= 0 ? addDays(anchor, -count) : null;
    },
  },
  {
    pattern: /(?<!\d)(?<!\d年)(\d{1,2})月(\d{1,2})[日号](?!\d)/u,
    resolve: (anchor, match) => resolveExplicitMonthDay(anchor, match[1], match[2]),
  },
  {
    pattern: /(?<!\d)(?<!\d-)(\d{1,2})-(\d{1,2})(?!\d|-\d)/u,
    resolve: (anchor, match) => resolveExplicitMonthDay(anchor, match[1], match[2]),
  },
  {
    pattern: /(?<!\d)(?<!\d月)(\d{1,2})号(?!\d)/u,
    resolve: (anchor, match) => resolveDayOfMonth(anchor, match[1]),
  },
  {
    // 下周五/这周五/本周五 等带前缀词面不收（前缀词属 capture 向前语义）。
    pattern: /(?<![下这本个])(?:周|星期|礼拜)([一二三四五六日天])/u,
    resolve: (anchor, match) => resolveRecentPastWeekday(anchor, match[1]),
  },
];

// 过去侧单日解析：无周/月锚点词时按固定顺序取首个命中（调用方保证顺序）。
export const resolveRecallSingleDayDateRange = (
  text: string,
  activeDate: string,
): RecallDateRange | null => {
  if (!isValidIsoDate(activeDate)) {
    return null;
  }

  for (const entry of SINGLE_DAY_RESOLVERS) {
    const match = entry.pattern.exec(text);
    if (match) {
      const resolved = entry.resolve(activeDate, match);
      if (resolved && isBeforeOrEqual(resolved, activeDate)) {
        return buildSingleDayRange(resolved);
      }
    }
  }
  return null;
};

// 回看链路组合解析：周词优先 → 月词 → 过去侧单日。
// handleRecall 单一消费点；resolveRecallDateRange / resolveMonthDateRange 的
// 既有消费方（查询引擎、花销口径）不受影响。
export const resolveRecallOrMonthDateRange = (
  text: string,
  activeDate: string,
): RecallDateRange | null =>
  resolveRecallDateRange(text, activeDate)
  ?? resolveMonthDateRange(text, activeDate);

export const resolveRecallChainDateRange = (
  text: string,
  activeDate: string,
): RecallDateRange | null =>
  resolveRecallOrMonthDateRange(text, activeDate)
  ?? resolveRecallSingleDayDateRange(text, activeDate);
