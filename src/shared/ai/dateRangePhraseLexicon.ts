/**
 * 有限日期区间词法单一拥有者（2026-11-11 R2）。
 *
 * 背景：数据模型 Task 早已支持 `dateMode:'range' + startDate/endDate`，但 AI 候选
 * 只有单日 planDate 与无限周期 recurringPhrase，导致「11月12日到15日」「连续四天」
 * 这类持续多天任务无法被正确理解。本模块按 datePhraseLexicon / recurringPhraseLexicon
 * 同款哲学，把模型原样透传的区间短语在本地确定性换算成 ISO 起止日期，禁止模型自算。
 *
 * 消费面：
 * - schemas.normalizeTaskCandidate：dateRangePhrase → dateRange（候选层）
 * - capturePhraseLexicon.applyCapturePhraseFallback：原文漏填时确定性兜底
 * - chatCards / CandidateCards：describeDateRange 徽标展示
 * - aiAssistant.confirmTaskCandidate / task.create 提案：落库 dateMode:'range'
 */

import {
  addDays,
  getDaysInMonth,
  parseChineseNumber,
  parseDateKey,
  resolveFirstDatePhrase,
  toDateKey,
} from './datePhraseLexicon';

export interface AIAssistantDateRange {
  /** ISO 本地日期 YYYY-MM-DD。 */
  startDate: string;
  /** ISO 本地日期 YYYY-MM-DD，恒 >= startDate。 */
  endDate: string;
  /** 含首尾的自然日天数，恒 >= 2。 */
  days: number;
}

/** 区间跨度上限：超过该值视为异常输入，不生成区间任务。 */
export const MAX_DATE_RANGE_DAYS = 90;

const CN_NUM = '[0-9零〇一二两三四五六七八九十百]+';
const DAY_TOKEN = '(?:\\d{4}年\\d{1,2}月\\d{1,2}[日号]|\\d{4}[-/]\\d{1,2}[-/]\\d{1,2}|\\d{1,2}月\\d{1,2}[日号]|\\d{1,4}[日号]|大后天|大前天|(?:下下?|上上?|本|这)?(?:周|星期|礼拜)[一二三四五六日天]|上上?周末|下周末|这周末|本周末|周末|明儿个?|今儿个?|明早|今早|明晚|今晚|昨晚|昨夜|前天|后天|明天|明日|昨天|今天|今日)';
const RANGE_CONNECTOR = '(?:到|至|~|～|—|－|-)';

const EXPLICIT_RANGE_PATTERN = new RegExp(
  `(${DAY_TOKEN})\\s*${RANGE_CONNECTOR}\\s*(${DAY_TOKEN})`,
  'u',
);
// 「N 天/周」只有在带区间指示词（接下来/连续/为期…）或后置限定（内/里/时间）时
// 才表示有限区间；裸「3天」可能是「3天后」这类偏移词，必须排除。
// 单位捕获组：1 前置量 / 2 前置单位 / 3 后置量 / 4 后置单位（任务字段修复
// TF34 实证「接下来两周」周级缺失会退化单日，2026-11-16 补周/星期单位）。
const DURATION_PATTERN = new RegExp(
  `(?:接下来(?:的)?|随后|连续|为期|一共|共|这)\\s*(${CN_NUM})\\s*(天|周|星期|个星期)`
  + `|(${CN_NUM})\\s*(天|周|星期|个星期)(?:内|里|时间)`,
  'u',
);

/** 从用户原文中定位候选区间短语（capture 兜底消费；周期说法由调用方排除）。 */
export const DATE_RANGE_ANCHOR_PATTERN = new RegExp(
  `(?:${EXPLICIT_RANGE_PATTERN.source})|(?:${DURATION_PATTERN.source})`,
  'u',
);

const pad2 = (value: number): string => `${value}`.padStart(2, '0');

const normalizeAnchor = (anchorDate: string): string | null => {
  const parsed = parseDateKey(anchorDate);
  return parsed ? toDateKey(parsed) : null;
};

const dayDistance = (candidate: string, anchorDate: string): number => {
  const left = parseDateKey(candidate);
  const right = parseDateKey(anchorDate);
  if (!left || !right) {
    return Number.MAX_SAFE_INTEGER;
  }
  return Math.abs(
    Date.UTC(left.year, left.month - 1, left.day)
    - Date.UTC(right.year, right.month - 1, right.day),
  );
};

/** 裸「D号」在当月 / 前月 / 次月里取与锚点最近的一天（平距取过去）。 */
const resolveBareDay = (day: number, anchorDate: string): string | null => {
  const anchor = parseDateKey(anchorDate);
  if (!anchor) {
    return null;
  }
  const candidates: string[] = [];
  for (const offset of [-1, 0, 1]) {
    const date = new Date(Date.UTC(anchor.year, anchor.month - 1 + offset, 1));
    const year = date.getUTCFullYear();
    const month = date.getUTCMonth() + 1;
    if (day >= 1 && day <= getDaysInMonth(year, month)) {
      candidates.push(toDateKey({ year, month, day }));
    }
  }
  if (candidates.length === 0) {
    return null;
  }
  // 候选按 [-1, 0, 1] 月排列，严格小于才替换 ⇒ 平距保留更早的月份（过去优先）。
  return candidates.reduce(
    (best, current) => (dayDistance(current, anchorDate) < dayDistance(best, anchorDate) ? current : best),
    candidates[0],
  );
};

/** 裸「D号」作为区间终点时，继承 startDate 所在月份向后推演到最近有效日期。 */
const resolveBareDayAfterStart = (day: number, startDate: string): string | null => {
  const start = parseDateKey(startDate);
  if (!start || day < 1 || day > 31) {
    return null;
  }
  for (let offset = 0; offset <= 12; offset += 1) {
    const date = new Date(Date.UTC(start.year, start.month - 1 + offset, 1));
    const year = date.getUTCFullYear();
    const month = date.getUTCMonth() + 1;
    if (day > getDaysInMonth(year, month)) {
      continue;
    }
    const candidate = toDateKey({ year, month, day });
    if (candidate >= startDate) {
      return candidate;
    }
  }
  return null;
};

/** 区分显式起止区间短语（「明天到后天」「11月12日到15日」）与纯时长短语（「连续四天」）。 */
export const isExplicitDateRangePhrase = (phrase: string): boolean => (
  EXPLICIT_RANGE_PATTERN.test(phrase.trim())
);

/** 解析单个日期端点；显式日期本地补齐，相对词委托词法单一拥有者。 */
const resolveDayToken = (
  token: string,
  anchorDate: string,
  options?: { inheritFromStartDate?: boolean },
): string | null => {
  const trimmed = token.trim();
  const chineseFullDate = /^(\d{4})年(\d{1,2})月(\d{1,2})[日号]$/u.exec(trimmed);
  if (chineseFullDate) {
    const parsed = parseDateKey(
      `${chineseFullDate[1]}-${pad2(Number.parseInt(chineseFullDate[2], 10))}-${pad2(Number.parseInt(chineseFullDate[3], 10))}`,
    );
    return parsed ? toDateKey(parsed) : null;
  }

  const isoLike = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/u.exec(trimmed);
  if (isoLike) {
    const parsed = parseDateKey(
      `${isoLike[1]}-${pad2(Number.parseInt(isoLike[2], 10))}-${pad2(Number.parseInt(isoLike[3], 10))}`,
    );
    return parsed ? toDateKey(parsed) : null;
  }

  const monthDay = /^(\d{1,2})月(\d{1,2})[日号]$/u.exec(trimmed);
  if (monthDay) {
    const anchor = parseDateKey(anchorDate);
    if (!anchor) {
      return null;
    }
    const month = Number.parseInt(monthDay[1], 10);
    const day = Number.parseInt(monthDay[2], 10);
    if (month < 1 || month > 12 || day < 1 || day > 31) {
      return null;
    }
    // 先推有效年（覆盖 2 月 29 日跨闰年），再校验半年跨年就近。
    for (let yearOffset = 0; yearOffset <= 8; yearOffset += 1) {
      const year = anchor.year + yearOffset;
      if (day > getDaysInMonth(year, month)) {
        continue;
      }
      const resolved = toDateKey({ year, month, day });
      const halfYearLater = addDays(resolved, 183);
      if (halfYearLater && halfYearLater < anchorDate) {
        continue;
      }
      return resolved;
    }
    return null;
  }

  const bareDay = /^(\d{1,2})[日号]$/u.exec(trimmed);
  if (bareDay) {
    const day = Number.parseInt(bareDay[1], 10);
    return options?.inheritFromStartDate
      ? resolveBareDayAfterStart(day, anchorDate)
      : resolveBareDay(day, anchorDate);
  }

  return resolveFirstDatePhrase(trimmed, anchorDate);
};

const countDays = (startDate: string, endDate: string): number | null => {
  const start = parseDateKey(startDate);
  const end = parseDateKey(endDate);
  if (!start || !end) {
    return null;
  }
  const startMs = Date.UTC(start.year, start.month - 1, start.day);
  const endMs = Date.UTC(end.year, end.month - 1, end.day);
  return Math.round((endMs - startMs) / 86_400_000) + 1;
};

/**
 * 区间短语 → 起止日期。失败返回 null（由上层按单日 / 周期语义处理）。
 * 至少 2 天，最多 MAX_DATE_RANGE_DAYS 天；端点倒置时自动纠正。
 */
export const parseDateRangePhrase = (
  phrase: string,
  anchorDate: string,
): AIAssistantDateRange | null => {
  const anchor = normalizeAnchor(anchorDate);
  const normalizedPhrase = phrase.trim();
  if (!anchor || !normalizedPhrase) {
    return null;
  }

  let startDate: string | null = null;
  let endDate: string | null = null;

  const explicit = EXPLICIT_RANGE_PATTERN.exec(normalizedPhrase);
  if (explicit) {
    startDate = resolveDayToken(explicit[1], anchor);
    const endToken = explicit[2].trim();
    const shouldInheritFromStart = Boolean(
      startDate
      && (
        /^\d{1,2}[日号]$/u.test(endToken)
        || /^(?:周|星期|礼拜)[一二三四五六日天]$/u.test(endToken)
        || /^\d{1,2}月\d{1,2}[日号]$/u.test(endToken)
      ),
    );
    endDate = shouldInheritFromStart && startDate
      ? resolveDayToken(endToken, startDate, { inheritFromStartDate: true })
      : resolveDayToken(endToken, anchor);
  } else {
    const duration = DURATION_PATTERN.exec(normalizedPhrase);
    if (duration) {
      // 前置指示词组 → 捕获组 1/2；后置限定组 → 捕获组 3/4（二者互斥）。
      const amount = parseChineseNumber(duration[1] ?? duration[3] ?? '');
      const unit = duration[2] ?? duration[4] ?? '天';
      if (typeof amount !== 'number') {
        return null;
      }
      // 周/星期单位按 7 天折算；「接下来一周」= 7 天（amount=1 但 days≥2 合法）。
      const days = unit === '天' ? amount : amount * 7;
      if (days < 2) {
        return null;
      }
      startDate = anchor;
      endDate = addDays(anchor, days - 1);
    }
  }

  if (!startDate || !endDate) {
    return null;
  }
  if (endDate < startDate) {
    [startDate, endDate] = [endDate, startDate];
  }
  const days = countDays(startDate, endDate);
  if (days === null || days < 2 || days > MAX_DATE_RANGE_DAYS) {
    return null;
  }

  return { startDate, endDate, days };
};

export interface MatchedDateRangePhrase {
  phrase: string;
  index: number;
  value: AIAssistantDateRange;
}

/** 从原文提取首个可解析的有限区间短语；「每三天」等周期说法跳过。 */
export const findFirstDateRangePhrase = (
  text: string,
  anchorDate: string,
): MatchedDateRangePhrase | null => {
  let offset = 0;
  while (offset < text.length) {
    const match = DATE_RANGE_ANCHOR_PATTERN.exec(text.slice(offset));
    if (!match) {
      return null;
    }
    const index = offset + match.index;
    const phrase = match[0];
    // 「每三天 / 每隔两天」是周期规则，不属于有限区间。
    const isRecurring = index > 0 && /每/u.test(text.slice(Math.max(0, index - 2), index));
    const value = isRecurring ? null : parseDateRangePhrase(phrase, anchorDate);
    if (value) {
      return { phrase, index, value };
    }
    offset = index + Math.max(phrase.length, 1);
  }
  return null;
};

/** 候选卡徽标文案：同年省略年份，跨年保留完整日期。 */
export const describeDateRange = (range: AIAssistantDateRange): string => {
  const sameYear = range.startDate.slice(0, 4) === range.endDate.slice(0, 4);
  const start = sameYear ? range.startDate.slice(5) : range.startDate;
  const end = sameYear ? range.endDate.slice(5) : range.endDate;
  return `${start} 至 ${end} · 共 ${range.days} 天`;
};

/**
 * 校验并归一化外部传入的区间对象（草稿恢复 / 提案透传 / 历史会话回放）。
 *
 * 这些场景拿不到「今天」做换算，但对象本身已是本地算过的结果，必须原样保住，
 * 否则日期区间会退化成单日。days 一律按起止日重算，不信任外部值。
 */
export const normalizeDateRange = (value: unknown): AIAssistantDateRange | null => {
  if (!value || typeof value !== 'object') {
    return null;
  }
  const record = value as Record<string, unknown>;
  const startDate = typeof record.startDate === 'string' ? record.startDate : null;
  const endDate = typeof record.endDate === 'string' ? record.endDate : null;
  if (!startDate || !endDate) {
    return null;
  }
  const normalizedStart = normalizeAnchor(startDate);
  const normalizedEnd = normalizeAnchor(endDate);
  if (!normalizedStart || !normalizedEnd || normalizedEnd < normalizedStart) {
    return null;
  }
  const days = countDays(normalizedStart, normalizedEnd);
  if (days === null || days < 2 || days > MAX_DATE_RANGE_DAYS) {
    return null;
  }
  return { startDate: normalizedStart, endDate: normalizedEnd, days };
};
