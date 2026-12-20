// 日期词法单一拥有者（2026-11-09 日期机制优化包1，M6 词表收编先例）。
//
// 本模块是 AI 链路日期词法（相对词/绝对词/节令词/周锚定词）的唯一事实来源：
// - 录入侧（taskDateResolution）与查询侧（aiAssistantQuery.resolveQueryDate）
//   消费同一份词表与解析基元，各自保留锚定策略（capture 向前/未来就近，query 就近年份）。
// - 迁移自 taskDateResolution.ts 的词表与收集器为原样迁入（行为零变化，
//   以 taskDateResolution.test.ts 零改全绿为等价性证明）；新增词只做「新增分支」，
//   不动既有词类优先级。
// - 后续加词必须在本模块登记，禁止在使用方各自维护词面（对账口径见模块尾注释）。

const DATE_KEY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

export interface ParsedDateKey {
  year: number;
  month: number;
  day: number;
}

const isLeapYear = (year: number): boolean =>
  (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;

export const getDaysInMonth = (year: number, month: number): number => {
  switch (month) {
    case 2:
      return isLeapYear(year) ? 29 : 28;
    case 4:
    case 6:
    case 9:
    case 11:
      return 30;
    default:
      return 31;
  }
};

export const parseDateKey = (value: string): ParsedDateKey | null => {
  const match = DATE_KEY_PATTERN.exec(value.trim());
  if (!match) {
    return null;
  }

  const year = Number.parseInt(match[1], 10);
  const month = Number.parseInt(match[2], 10);
  const day = Number.parseInt(match[3], 10);

  if (month < 1 || month > 12 || day < 1 || day > getDaysInMonth(year, month)) {
    return null;
  }

  return { year, month, day };
};

export const toDateKey = (value: ParsedDateKey): string =>
  `${value.year}-${`${value.month}`.padStart(2, '0')}-${`${value.day}`.padStart(2, '0')}`;

export const addDays = (dateKey: string, amount: number): string | null => {
  if (!Number.isFinite(amount)) {
    return null;
  }
  const parsed = parseDateKey(dateKey);
  if (!parsed) {
    return null;
  }

  const date = new Date(Date.UTC(parsed.year, parsed.month - 1, parsed.day));
  date.setUTCDate(date.getUTCDate() + amount);
  return toDateKey({
    year: date.getUTCFullYear(),
    month: date.getUTCMonth() + 1,
    day: date.getUTCDate(),
  });
};

export const getWeekdayNumber = (value: string): number | null => {
  switch (value) {
    case '一':
      return 1;
    case '二':
      return 2;
    case '三':
      return 3;
    case '四':
      return 4;
    case '五':
      return 5;
    case '六':
      return 6;
    case '日':
    case '天':
      return 0;
    default:
      return null;
  }
};

export const getUtcWeekday = (dateKey: string): number | null => {
  const parsed = parseDateKey(dateKey);
  if (!parsed) {
    return null;
  }

  return new Date(Date.UTC(parsed.year, parsed.month - 1, parsed.day)).getUTCDay();
};

const resolveFutureMonthDay = (
  anchorDate: string,
  month: number,
  day: number,
): string | null => {
  const parsedAnchorDate = parseDateKey(anchorDate);
  if (!parsedAnchorDate) {
    return null;
  }

  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }

  for (let yearOffset = 0; yearOffset <= 8; yearOffset += 1) {
    const year = parsedAnchorDate.year + yearOffset;
    if (day > getDaysInMonth(year, month)) {
      continue;
    }
    const candidate = toDateKey({ year, month, day });
    if (candidate >= anchorDate) {
      return candidate;
    }
  }

  return null;
};

const resolveFutureDayOfMonth = (
  anchorDate: string,
  day: number,
): string | null => {
  const parsedAnchorDate = parseDateKey(anchorDate);
  if (!parsedAnchorDate) {
    return null;
  }

  if (day < 1 || day > 31) {
    return null;
  }

  for (let monthOffset = 0; monthOffset <= 12; monthOffset += 1) {
    const totalMonth = parsedAnchorDate.month - 1 + monthOffset;
    const year = parsedAnchorDate.year + Math.floor(totalMonth / 12);
    const month = (totalMonth % 12) + 1;
    if (day > getDaysInMonth(year, month)) {
      continue;
    }
    const candidate = toDateKey({ year, month, day });
    if (candidate >= anchorDate) {
      return candidate;
    }
  }

  return null;
};

export const parseChineseNumber = (value: string): number | null => {
  if (/^\d+$/u.test(value)) {
    return Number.parseInt(value, 10);
  }

  const digits: Record<string, number> = {
    零: 0,
    一: 1,
    二: 2,
    两: 2,
    三: 3,
    四: 4,
    五: 5,
    六: 6,
    七: 7,
    八: 8,
    九: 9,
  };

  if (value === '十') {
    return 10;
  }

  if (value.includes('十')) {
    const [leftPart, rightPart] = value.split('十');
    const tens = leftPart ? digits[leftPart] : 1;
    const ones = rightPart ? digits[rightPart] : 0;
    if (tens === undefined || ones === undefined) {
      return null;
    }
    return tens * 10 + ones;
  }

  if (value.length === 1 && digits[value] !== undefined) {
    return digits[value];
  }

  return null;
};

// 词面常量（原样迁入；「M月D号」与「M月D日」同义为 R42 修复痕迹）。
const EXPLICIT_FULL_CHINESE_DATE_PATTERN = /(?<!\d)(\d{4})年(\d{1,2})月(\d{1,2})[日号](?!\d)/u;
const EXPLICIT_MONTH_DAY_PATTERN = /(?<!\d)(?<!\d年)(\d{1,2})月(\d{1,2})[日号](?!\d)/u;
const EXPLICIT_DASH_MONTH_DAY_PATTERN = /(?<!\d)(?<!\d-)(\d{1,2})-(\d{1,2})(?!\d|-\d|\s*(?:章|个|条|点|小时|分钟|天|页|项|次))/u;
const EXPLICIT_DAY_OF_MONTH_PATTERN = /(?<!\d)(?<!\d月)(\d{1,2})号(?!\d)/u;
const N_DAYS_LATER_PATTERN = /([0-9一二两三四五六七八九十]+)天后/u;
const NEXT_NEXT_WEEKDAY_PATTERN = /下下(?:周|星期|礼拜)([一二三四五六日天])/u;
const NEXT_WEEKDAY_PATTERN = /下(?:周|星期|礼拜)([一二三四五六日天])/u;
const NEXT_WEEKEND_PATTERN = /下周末/u;
const WEEKEND_PATTERN = /(?:这|本)?周末/u;
const BARE_WEEKDAY_PATTERN = /(?:周|星期|礼拜)([一二三四五六日天])/u;
// 节令词（R42）：「元旦」= 下一个 1 月 1 日；「跨年」= 当年 12 月 31 日（词表内联）。

// 包1 新增（G1 补词）：周锚定过去/本周词类——补记场景（「补记上周三的午餐」）与
// 「这周三」按自然周锚定，与查询侧 resolveQueryDate 的周锚定问法同语义。
// 顺序固定：长词在前防字面量包含误吞（上上周X 先于 上周X；上上周末 先于 上周末）。
const LAST_LAST_WEEKDAY_PATTERN = /上上(?:周|星期|礼拜)(?:周)?([一二三四五六日天])/u;
const LAST_WEEKDAY_PATTERN = /上(?:周|星期|礼拜)(?:周)?([一二三四五六日天])/u;
const THIS_WEEKDAY_PATTERN = /(?:这|本)(?:周|星期|礼拜)(?:周)?([一二三四五六日天])/u;
const LAST_LAST_WEEKEND_PATTERN = /上上周末/u;
const LAST_WEEKEND_PATTERN = /上周末/u;

// 「今天」词面单一拥有者（AI-20）：与 taskDateResolution 等消费方共享。
export const TODAY_FACE_PATTERN = /今天|今日|今晚|今早|今儿个|今儿/u;

const resolveWeekdayAnchor = (
  anchorDate: string,
  targetWeekday: number,
  weekOffset: number,
): string | null => {
  const currentWeekday = getUtcWeekday(anchorDate);
  if (currentWeekday === null) {
    return null;
  }

  const currentWeekMondayOffset = currentWeekday === 0 ? -6 : 1 - currentWeekday;
  const currentWeekMonday = addDays(anchorDate, currentWeekMondayOffset);
  if (!currentWeekMonday) {
    return null;
  }

  const targetWeekMonday = addDays(currentWeekMonday, weekOffset * 7);
  if (!targetWeekMonday) {
    return null;
  }

  const targetOffset = targetWeekday === 0 ? 6 : targetWeekday - 1;
  return addDays(targetWeekMonday, targetOffset);
};

// 裸「周X/星期X」（无「下周」前缀）：从锚点日起最近的该星期几（含当天）。
// 与动作提案构建器 resolveWeekdayDate 同一语义；「下周五」由 NEXT_WEEKDAY_PATTERN
// 更早命中，不受本兜底影响。
const resolveUpcomingWeekday = (
  anchorDate: string,
  targetWeekday: number,
): string | null => {
  const currentWeekday = getUtcWeekday(anchorDate);
  if (currentWeekday === null) {
    return null;
  }

  const offset = (targetWeekday - currentWeekday + 7) % 7;
  return addDays(anchorDate, offset);
};

// 相对日期词匹配器：按词类优先级排列（与既有 resolveFromText 语义一致）。
// 收集器供「就近锚定」使用；与更早词类重叠的匹配（如「下下周三」里的「下周」、
// 「12月31号」里的「31号」）跳过，保持「先到词类优先」不变。
interface RelativeDateMatcher {
  pattern: RegExp;
  resolve: (match: RegExpExecArray, anchorDate: string) => string | null;
}

const relativeDateMatchers = (anchorDate: string): RelativeDateMatcher[] => [
  {
    pattern: new RegExp(EXPLICIT_FULL_CHINESE_DATE_PATTERN.source, 'gu'),
    resolve: (match) => {
      const key = `${match[1]}-${match[2].padStart(2, '0')}-${match[3].padStart(2, '0')}`;
      return parseDateKey(key) ? key : null;
    },
  },
  {
    pattern: /(?<!\d)(\d{4})-(\d{1,2})-(\d{1,2})(?!\d)/gu,
    resolve: (match) => {
      const key = `${match[1]}-${match[2].padStart(2, '0')}-${match[3].padStart(2, '0')}`;
      return parseDateKey(key) ? key : null;
    },
  },
  {
    pattern: /元旦/gu,
    resolve: (_match, anchor) => resolveFutureMonthDay(anchor, 1, 1),
  },
  {
    pattern: /跨年/gu,
    resolve: (_match, anchor) => {
      const parsed = parseDateKey(anchor);
      return parsed ? toDateKey({ year: parsed.year, month: 12, day: 31 }) : null;
    },
  },
  {
    pattern: new RegExp(EXPLICIT_MONTH_DAY_PATTERN.source, 'gu'),
    resolve: (match, anchor) => resolveFutureMonthDay(
      anchor,
      Number.parseInt(match[1], 10),
      Number.parseInt(match[2], 10),
    ),
  },
  {
    pattern: new RegExp(EXPLICIT_DASH_MONTH_DAY_PATTERN.source, 'gu'),
    resolve: (match, anchor) => resolveFutureMonthDay(
      anchor,
      Number.parseInt(match[1], 10),
      Number.parseInt(match[2], 10),
    ),
  },
  {
    pattern: new RegExp(EXPLICIT_DAY_OF_MONTH_PATTERN.source, 'gu'),
    resolve: (match, anchor) => resolveFutureDayOfMonth(anchor, Number.parseInt(match[1], 10)),
  },
  {
    pattern: new RegExp(NEXT_NEXT_WEEKDAY_PATTERN.source, 'gu'),
    resolve: (match, anchor) => {
      const weekday = getWeekdayNumber(match[1]);
      return weekday === null ? null : resolveWeekdayAnchor(anchor, weekday, 2);
    },
  },
  {
    pattern: new RegExp(NEXT_WEEKDAY_PATTERN.source, 'gu'),
    resolve: (match, anchor) => {
      const weekday = getWeekdayNumber(match[1]);
      return weekday === null ? null : resolveWeekdayAnchor(anchor, weekday, 1);
    },
  },
  // 包1 新增词类（G1）：上上周X → 上周X → 这周X|本周X（自然周周一起算）。
  // 插入位置在「下周X」之后、「N天后」之前，既有词类相对顺序零变化。
  {
    pattern: new RegExp(LAST_LAST_WEEKDAY_PATTERN.source, 'gu'),
    resolve: (match, anchor) => {
      const weekday = getWeekdayNumber(match[1]);
      return weekday === null ? null : resolveWeekdayAnchor(anchor, weekday, -2);
    },
  },
  {
    pattern: new RegExp(LAST_WEEKDAY_PATTERN.source, 'gu'),
    resolve: (match, anchor) => {
      const weekday = getWeekdayNumber(match[1]);
      return weekday === null ? null : resolveWeekdayAnchor(anchor, weekday, -1);
    },
  },
  {
    pattern: new RegExp(THIS_WEEKDAY_PATTERN.source, 'gu'),
    resolve: (match, anchor) => {
      const weekday = getWeekdayNumber(match[1]);
      return weekday === null ? null : resolveWeekdayAnchor(anchor, weekday, 0);
    },
  },
  {
    pattern: new RegExp(N_DAYS_LATER_PATTERN.source, 'gu'),
    resolve: (match, anchor) => {
      const dayCount = parseChineseNumber(match[1]);
      return typeof dayCount === 'number' && dayCount >= 0
        ? addDays(anchor, dayCount)
        : null;
    },
  },
  // 「大前天」必须先于「前天」匹配（字面量包含）。
  { pattern: /大前天/gu, resolve: (_match, anchor) => addDays(anchor, -3) },
  { pattern: /前天/gu, resolve: (_match, anchor) => addDays(anchor, -2) },
  { pattern: /昨天|昨晚|昨夜/gu, resolve: (_match, anchor) => addDays(anchor, -1) },
  { pattern: /大后天/gu, resolve: (_match, anchor) => addDays(anchor, 3) },
  { pattern: /后天/gu, resolve: (_match, anchor) => addDays(anchor, 2) },
  // 2.1.34 观察处理②：「今晚/明晚」升格为日期词（今晚→当天、明晚→明天），
  // 与「昨晚」对称；此前只靠模型自算，词法层无兜底。同时段锚点表中的「今晚」
  // 相应移除（避免同一词面双语义）。
  // 2026-11-17 口语化探索轮（CV23/CV29）：明早/今早 升格日期词、今儿/明儿
  // 儿化别名，与 OFFSET_WORD_RESOLVERS 双表同补；「今儿个/明儿个」先于
  // 「今儿/明儿」匹配（字面量包含）。
  { pattern: /明儿个|明早/gu, resolve: (_match, anchor) => addDays(anchor, 1) },
  { pattern: /明儿|明晚/gu, resolve: (_match, anchor) => addDays(anchor, 1) },
  { pattern: /明天|明日/gu, resolve: (_match, anchor) => addDays(anchor, 1) },
  { pattern: /今儿个|今早/gu, resolve: (_match, anchor) => anchor },
  { pattern: /今儿|今晚/gu, resolve: (_match, anchor) => anchor },
  { pattern: /今天|今日/gu, resolve: (_match, anchor) => anchor },
  // 包1 新增词类（G1）：上上周末 → 上周末（过去自然周的周六），先于「下周末/周末」。
  {
    pattern: new RegExp(LAST_LAST_WEEKEND_PATTERN.source, 'gu'),
    resolve: (_match, anchor) => resolveWeekdayAnchor(anchor, 6, -2),
  },
  {
    pattern: new RegExp(LAST_WEEKEND_PATTERN.source, 'gu'),
    resolve: (_match, anchor) => resolveWeekdayAnchor(anchor, 6, -1),
  },
  {
    pattern: new RegExp(NEXT_WEEKEND_PATTERN.source, 'gu'),
    resolve: (_match, anchor) => resolveWeekdayAnchor(anchor, 6, 1),
  },
  {
    pattern: new RegExp(WEEKEND_PATTERN.source, 'gu'),
    resolve: (_match, anchor) => (
      getUtcWeekday(anchor) === 0 ? anchor : resolveUpcomingWeekday(anchor, 6)
    ),
  },
  {
    pattern: new RegExp(BARE_WEEKDAY_PATTERN.source, 'gu'),
    resolve: (match, anchor) => {
      const weekday = getWeekdayNumber(match[1]);
      return weekday === null ? null : resolveUpcomingWeekday(anchor, weekday);
    },
  },
];

export interface CollectedDatePhraseMatch {
  index: number;
  date: string;
}

export const collectDatePhraseMatches = (
  text: string,
  anchorDate: string,
): CollectedDatePhraseMatch[] => {
  const collected: CollectedDatePhraseMatch[] = [];
  const ranges: Array<{ start: number; end: number }> = [];
  const overlapsCollected = (start: number, end: number): boolean =>
    ranges.some((range) => start < range.end && end > range.start);

  for (const matcher of relativeDateMatchers(anchorDate)) {
    const pattern = matcher.pattern;
    pattern.lastIndex = 0;
    let match = pattern.exec(text);
    while (match !== null) {
      const start = match.index;
      const end = start + match[0].length;
      if (!overlapsCollected(start, end)) {
        const date = matcher.resolve(match, anchorDate);
        if (date) {
          collected.push({ index: start, date });
          ranges.push({ start, end });
        }
      }
      if (match[0].length === 0) {
        break;
      }
      match = pattern.exec(text);
    }
  }

  return collected;
};

// 首个日期词解析（原 resolveFromText）：词类优先级由收集器排列顺序承担。
export const resolveFirstDatePhrase = (
  text: string,
  anchorDate: string,
): string | null => {
  const normalizedText = text.trim();
  if (!normalizedText) {
    return null;
  }

  return collectDatePhraseMatches(normalizedText, anchorDate)[0]?.date ?? null;
};

// 查询侧相对偏移词直查（G1）：只认 offset 词类，按固定顺序取首个命中。
// 与收集器相互独立——查询侧的优先级是「周锚定问法 → offset 词 → 显式日期」，
// 这里不承担 M月D日/周锚定等词类（由 aiAssistantQuery 各自分支处理）。
const OFFSET_WORD_RESOLVERS: Array<{
  pattern: RegExp;
  resolve: (anchor: string, match: RegExpExecArray) => string | null;
}> = [
  // 「大前天」必须先于「前天」匹配（字面量包含）。
  { pattern: /大前天/u, resolve: (anchor) => addDays(anchor, -3) },
  { pattern: /前天/u, resolve: (anchor) => addDays(anchor, -2) },
  { pattern: /昨天|昨晚|昨夜/u, resolve: (anchor) => addDays(anchor, -1) },
  { pattern: /今天|今日/u, resolve: (anchor) => anchor },
  { pattern: /明天|明日/u, resolve: (anchor) => addDays(anchor, 1) },
  // 2.1.34 观察处理②：今晚/明晚 升格日期词后查询侧偏移直查同步补齐。
  // 2026-11-17 口语化探索轮：明早/今儿/明儿 同步补齐（与 capture 收集器同口径）。
  { pattern: /明儿个|明早/u, resolve: (anchor) => addDays(anchor, 1) },
  { pattern: /明儿|明晚/u, resolve: (anchor) => addDays(anchor, 1) },
  { pattern: /今儿个|今早/u, resolve: (anchor) => anchor },
  { pattern: /今儿|今晚/u, resolve: (anchor) => anchor },
  // 「大后天」必须先于「后天」匹配（字面量包含）。
  { pattern: /大后天/u, resolve: (anchor) => addDays(anchor, 3) },
  { pattern: /后天/u, resolve: (anchor) => addDays(anchor, 2) },
  {
    pattern: new RegExp(N_DAYS_LATER_PATTERN.source, 'u'),
    resolve: (anchor, match) => {
      const dayCount = parseChineseNumber(match[1]);
      return typeof dayCount === 'number' && dayCount >= 0
        ? addDays(anchor, dayCount)
        : null;
    },
  },
];

export const resolveRelativeOffsetDate = (
  text: string,
  anchorDate: string,
): string | null => {
  for (const entry of OFFSET_WORD_RESOLVERS) {
    const match = entry.pattern.exec(text);
    if (match) {
      const resolved = entry.resolve(anchorDate, match);
      if (resolved) {
        return resolved;
      }
    }
  }
  return null;
};

// 同日时段锚点词（JT11）：「下午要补实验数据整理，后天还有组会」里，时段词
// 明确把候选钉在「当天」，但它不是日期词——不在 relativeDateMatchers 里（否则
// 会改变三处消费面语义：查询侧「下午有什么课」属课表时段筛选自有解析、改期侧
// 「改到下午」不是日期）。仅供 capture 候选的就近锚定在「子句内无显式日期词」
// 时消费（taskDateResolution），语义 = 锚定当天（anchorDate）。
// 2.1.34 观察处理②：「今晚」升格为日期词（relativeDateMatchers），从本表移除；
// 「明晚」同步升格为日期词（→明天）。2.1.33 记录的「明晚缺口」就此关闭。
export const TIME_OF_DAY_ANCHOR_PATTERN = /早上|上午|中午|下午|傍晚|晚上/u;

// 词表对账口径（后续加词必读）：
// - capture 词表：本模块 relativeDateMatchers（taskDateResolution 消费）。
// - 查询词表：本模块 OFFSET_WORD_RESOLVERS（offset 词）+ aiAssistantQuery.resolveQueryDate
//   的周锚定问法/ISO/M月D日就近/裸周X/MM-DD 分支（语义分叉属既定策略：capture 向前，
//   query 就近年份）。
// - 改期词表：aiActionProposalBuilder.extractPlanDateChange 捕获词族 → resolveDateWord
//   委托本模块 resolveFirstDatePhrase（非平凡词）。
// - 同日时段锚点：本模块 TIME_OF_DAY_ANCHOR_PATTERN，仅 taskDateResolution 候选
//   锚定消费；查询侧与改期侧刻意不消费（防劫持课表时段筛选与改期语义）。
// 新增词面时三处消费面需同步评估并在各自测试登记用例。
