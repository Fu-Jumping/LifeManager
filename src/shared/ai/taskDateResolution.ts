import type {
  AIAssistantDietCandidate,
  AIAssistantFocusCandidate,
  AIAssistantHabitCandidate,
  AIAssistantHabitRecordCandidate,
  AIAssistantParsePayload,
  AIAssistantSleepCandidate,
  AIAssistantTaskCandidate,
  AIAssistantTaskUpdateCandidate,
  AIAssistantWaterCandidate,
} from '../../types/ai';

const DATE_KEY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const EMBEDDED_DATE_KEY_PATTERN = /(?<!\d)(\d{4})-(\d{2})-(\d{2})(?!\d)/u;
// 「M月D号」与「M月D日」同义（R42：「12月31号」此前落入 D号 分支丢月份）。
const EXPLICIT_MONTH_DAY_PATTERN = /(?<!\d)(\d{1,2})月(\d{1,2})[日号](?!\d)/u;
const EXPLICIT_DASH_MONTH_DAY_PATTERN = /(?<!\d)(\d{1,2})-(\d{1,2})(?!\d)/u;
const EXPLICIT_DAY_OF_MONTH_PATTERN = /(?<!\d)(\d{1,2})号(?!\d)/u;
const N_DAYS_LATER_PATTERN = /([0-9一二两三四五六七八九十]+)天后/u;
const NEXT_NEXT_WEEKDAY_PATTERN = /下下周([一二三四五六日天])/u;
const NEXT_WEEKDAY_PATTERN = /下周([一二三四五六日天])/u;
// 「下周末」必须先于普通「周末」判定，否则会被周末分支吞掉。
const NEXT_WEEKEND_PATTERN = /下周末/u;
const WEEKEND_PATTERN = /(?:这|本)?周末/u;
const BARE_WEEKDAY_PATTERN = /(?:周|星期)([一二三四五六日天])/u;
// 节令词（R42）：「元旦」= 下一个 1 月 1 日；「跨年」= 当年 12 月 31 日。
const NEW_YEAR_DAY_PATTERN = /元旦/u;
const NEW_YEAR_EVE_PATTERN = /跨年/u;
// 「今天(是)?周X/星期X/礼拜X」：用户对"今天"是星期几的口头声称（R43）。
// 不匹配「这周X/下周X/上周X/明天是周X」，只认对当天的直接声称。
const TODAY_WEEKDAY_CLAIM_PATTERN = /今天(?:\s*是)?\s*(?:周|星期|礼拜)([一二三四五六日天])/u;

type ParsedDateKey = {
  year: number;
  month: number;
  day: number;
};

const isLeapYear = (year: number): boolean =>
  (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;

const getDaysInMonth = (year: number, month: number): number => {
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

const parseDateKey = (value: string): ParsedDateKey | null => {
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

const toDateKey = (value: ParsedDateKey): string =>
  `${value.year}-${`${value.month}`.padStart(2, '0')}-${`${value.day}`.padStart(2, '0')}`;

const addDays = (dateKey: string, amount: number): string | null => {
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

const getWeekdayNumber = (value: string): number | null => {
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

const getUtcWeekday = (dateKey: string): number | null => {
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

  let year = parsedAnchorDate.year;
  if (day > getDaysInMonth(year, month)) {
    return null;
  }

  let candidate = toDateKey({ year, month, day });
  if (candidate < anchorDate) {
    year += 1;
    if (day > getDaysInMonth(year, month)) {
      return null;
    }
    candidate = toDateKey({ year, month, day });
  }

  return candidate;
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

  let year = parsedAnchorDate.year;
  let month = parsedAnchorDate.month;
  if (day > getDaysInMonth(year, month)) {
    month += 1;
    if (month > 12) {
      month = 1;
      year += 1;
    }
  }

  let candidate = toDateKey({ year, month, day });
  if (candidate < anchorDate) {
    month += 1;
    if (month > 12) {
      month = 1;
      year += 1;
    }
    if (day > getDaysInMonth(year, month)) {
      return null;
    }
    candidate = toDateKey({ year, month, day });
  }

  return candidate;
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

const normalizeCandidateText = (...parts: Array<string | undefined>): string =>
  parts
    .map((part) => part?.trim() ?? '')
    .filter(Boolean)
    .join('\n');

// 相对日期词匹配器：按词类优先级排列（与既有 resolveFromText 语义一致）。
// 收集器供「就近锚定」使用；与更早词类重叠的匹配（如「下下周三」里的「下周」、
// 「12月31号」里的「31号」）跳过，保持「先到词类优先」不变。
interface RelativeDateMatcher {
  pattern: RegExp;
  resolve: (match: RegExpExecArray, anchorDate: string) => string | null;
}

const relativeDateMatchers = (anchorDate: string): RelativeDateMatcher[] => [
  {
    pattern: /(?<!\d)(\d{4})-(\d{2})-(\d{2})(?!\d)/gu,
    resolve: (match) => {
      const key = `${match[1]}-${match[2]}-${match[3]}`;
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
  {
    pattern: new RegExp(N_DAYS_LATER_PATTERN.source, 'gu'),
    resolve: (match, anchor) => {
      const dayCount = parseChineseNumber(match[1]);
      return typeof dayCount === 'number' && dayCount >= 0
        ? addDays(anchor, dayCount)
        : null;
    },
  },
  { pattern: /前天/gu, resolve: (_match, anchor) => addDays(anchor, -2) },
  { pattern: /昨天|昨晚/gu, resolve: (_match, anchor) => addDays(anchor, -1) },
  { pattern: /大后天/gu, resolve: (_match, anchor) => addDays(anchor, 3) },
  { pattern: /后天/gu, resolve: (_match, anchor) => addDays(anchor, 2) },
  { pattern: /明天/gu, resolve: (_match, anchor) => addDays(anchor, 1) },
  { pattern: /今天/gu, resolve: (_match, anchor) => anchor },
  {
    pattern: new RegExp(NEXT_WEEKEND_PATTERN.source, 'gu'),
    resolve: (_match, anchor) => resolveWeekdayAnchor(anchor, 6, 1),
  },
  {
    pattern: new RegExp(WEEKEND_PATTERN.source, 'gu'),
    resolve: (_match, anchor) => resolveUpcomingWeekday(anchor, 6),
  },
  {
    pattern: new RegExp(BARE_WEEKDAY_PATTERN.source, 'gu'),
    resolve: (match, anchor) => {
      const weekday = getWeekdayNumber(match[1]);
      return weekday === null ? null : resolveUpcomingWeekday(anchor, weekday);
    },
  },
];

interface CollectedDateMatch {
  index: number;
  date: string;
}

const collectRelativeDateMatches = (
  text: string,
  anchorDate: string,
): CollectedDateMatch[] => {
  const collected: CollectedDateMatch[] = [];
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

const resolveFromText = (
  text: string,
  anchorDate: string,
): string | null => {
  const normalizedText = text.trim();
  if (!normalizedText) {
    return null;
  }

  // 词类优先级语义由收集器的排列顺序承担：首个命中即旧实现的首个词类首个匹配。
  return collectRelativeDateMatches(normalizedText, anchorDate)[0]?.date ?? null;
};

// 就近锚定（v3 批次1，M03/A28/R42）：多意图输入下，为候选挑选与它在句中
// 位置最近的日期词，而不是整句第一个日期词——后者常属于其它意图。
const resolveNearestDateFromText = (
  text: string,
  anchorDate: string,
  hintIndex: number,
): string | null => {
  const matches = collectRelativeDateMatches(text, anchorDate);
  if (matches.length === 0) {
    return null;
  }

  let best = matches[0];
  for (const candidate of matches.slice(1)) {
    const bestDistance = Math.abs(best.index - hintIndex);
    const distance = Math.abs(candidate.index - hintIndex);
    if (distance < bestDistance || (distance === bestDistance && candidate.index < best.index)) {
      best = candidate;
    }
  }
  return best.date;
};

// 候选标题在原始输入中的锚点：先精确匹配，未命中再按尾串逐级缩短（中文任务
// 标题的语义核心在尾部，如「和室友一起看电影」→「电影」）。都未命中返回 -1。
const locateCandidateTextAnchor = (userText: string, title: string): number => {
  const normalizedTitle = title.trim();
  if (!normalizedTitle) {
    return -1;
  }
  const exact = userText.indexOf(normalizedTitle);
  if (exact >= 0) {
    return exact;
  }
  for (let length = normalizedTitle.length - 1; length >= 2; length -= 1) {
    const suffix = normalizedTitle.slice(normalizedTitle.length - length);
    const found = userText.indexOf(suffix);
    if (found >= 0) {
      return found;
    }
  }
  return -1;
};

// R38 自我更正：更正语在场时用户最终意图收尾于句末，日期词的时间顺序即意图
// 优先级——取最后一个日期词，而非与候选标题就近者（「明天…开题准备…等等，
// 还是放后天」就近会选回更正前的词）。词表用测试锁定；X04（更正次数非日期）
// 句中无日期词，取末位退化为 null，行为不变。
const SELF_CORRECTION_CUE_PATTERN =
  /等等|不对|还是放|还是改|还是挪|还是选|还是定|算了|记岔|记错|说错|搞错|弄错/u;

const resolveUserTextDateForCandidate = (
  userText: string | undefined,
  title: string,
  anchorDate: string,
): string | null => {
  const normalizedUserText = userText?.trim();
  if (!normalizedUserText) {
    return null;
  }
  const matches = collectRelativeDateMatches(normalizedUserText, anchorDate);
  if (matches.length === 0) {
    return null;
  }
  if (SELF_CORRECTION_CUE_PATTERN.test(normalizedUserText)) {
    // collectRelativeDateMatches 按词类优先级收集，数组末位 ≠ 文本末位；
    // 「最后一个日期词」以句中位置为准（index 最大者）。
    return matches.reduce((acc, cur) => (cur.index > acc.index ? cur : acc)).date;
  }
  const hintIndex = locateCandidateTextAnchor(normalizedUserText, title);
  if (hintIndex < 0) {
    return matches[0].date;
  }
  return resolveNearestDateFromText(normalizedUserText, anchorDate, hintIndex);
};

export interface AIAssistantTodayWeekdayConflict {
  claimedWeekdayLabel: string;
  actualWeekdayLabel: string;
  claimedRecentDate: string;
  anchorDate: string;
}

const WEEKDAY_LABEL_BY_NUMBER: Record<number, string> = {
  0: '日',
  1: '一',
  2: '二',
  3: '三',
  4: '四',
  5: '五',
  6: '六',
};

// R43：用户口头声称「今天周X」与注入的当前日期实际星期矛盾时返回冲突信息，
// 供编排器注入澄清；非「今天」的星期引用（这周X/下周X/上周X/明天是周X）不触发。
export const extractTodayWeekdayConflict = (
  text: string,
  anchorDate: string,
): AIAssistantTodayWeekdayConflict | null => {
  const match = TODAY_WEEKDAY_CLAIM_PATTERN.exec(text);
  if (!match) {
    return null;
  }
  const claimedWeekday = getWeekdayNumber(match[1]);
  const actualWeekday = getUtcWeekday(anchorDate);
  if (claimedWeekday === null || actualWeekday === null || claimedWeekday === actualWeekday) {
    return null;
  }
  const daysBack = (actualWeekday - claimedWeekday + 7) % 7;
  const claimedRecentDate = addDays(anchorDate, -daysBack);
  if (!claimedRecentDate) {
    return null;
  }
  return {
    claimedWeekdayLabel: `周${WEEKDAY_LABEL_BY_NUMBER[claimedWeekday]}`,
    actualWeekdayLabel: `周${WEEKDAY_LABEL_BY_NUMBER[actualWeekday]}`,
    claimedRecentDate,
    anchorDate,
  };
};

const resolveTaskCandidatePlanDate = (
  candidate: AIAssistantTaskCandidate,
  anchorDate: string,
  userText?: string,
): AIAssistantTaskCandidate => {
  // 解析优先级（R35）：候选自身文本侧 → 原始用户输入（就近锚定）→ 候选 planDate（ISO 兜底）。
  // 模型自算的具体日期不比原文锚点更可信：用户输入解析成功时覆写候选 ISO。
  // 用户输入侧按候选标题就近锚定（v3 批次1），多意图输入不再串用其它意图的日期词。
  const resolvedDate = resolveFromText(
    normalizeCandidateText(candidate.title, candidate.description),
    anchorDate,
  ) ?? resolveUserTextDateForCandidate(userText, candidate.title, anchorDate)
    ?? resolveFromText(candidate.planDate?.trim() ?? '', anchorDate);
  if (!resolvedDate) {
    return candidate;
  }

  const tomorrowDate = addDays(anchorDate, 1);
  return {
    ...candidate,
    planDate: resolvedDate,
    isDailyPlan: resolvedDate === tomorrowDate,
  };
};

const resolveTaskUpdateCandidatePlanDate = (
  candidate: AIAssistantTaskUpdateCandidate,
  anchorDate: string,
  userText?: string,
): AIAssistantTaskUpdateCandidate => {
  const ownTitle = candidate.targetHint?.trim() || candidate.title || '';
  const resolvedDate = resolveFromText(
    normalizeCandidateText(candidate.targetHint, candidate.title, candidate.description),
    anchorDate,
  ) ?? resolveUserTextDateForCandidate(userText, ownTitle, anchorDate)
    ?? resolveFromText(candidate.planDate?.trim() ?? '', anchorDate);
  if (!resolvedDate) {
    return candidate;
  }

  return {
    ...candidate,
    planDate: resolvedDate,
  };
};

export const resolveAIAssistantRelativePlanDate = (
  text: string,
  anchorDate: string,
): string | null => resolveFromText(text, anchorDate);

export interface AIAssistantTaskPlanDateResolutionOptions {
  /** 原始用户输入文本：作为候选日期的锚点交叉校验来源（R35）。 */
  userText?: string;
}

export const applyAIAssistantTaskPlanDateResolution = (
  payload: AIAssistantParsePayload,
  anchorDate?: string,
  options?: AIAssistantTaskPlanDateResolutionOptions,
): AIAssistantParsePayload => {
  const normalizedAnchorDate = anchorDate?.trim() ?? '';
  if (!parseDateKey(normalizedAnchorDate)) {
    return payload;
  }

  const userText = options?.userText?.trim() || undefined;

  return {
    ...payload,
    tasks: payload.tasks.map((candidate) => (
      resolveTaskCandidatePlanDate(candidate, normalizedAnchorDate, userText)
    )),
    taskUpdates: payload.taskUpdates.map((candidate) => (
      resolveTaskUpdateCandidatePlanDate(candidate, normalizedAnchorDate, userText)
    )),
  };
};

const resolveCandidateDateValue = (value: string | undefined, anchorDate: string): string | undefined => {
  const normalized = value?.trim() ?? '';
  if (!normalized) {
    return undefined;
  }

  return resolveFromText(normalized, anchorDate) ?? normalized;
};

const resolveSleepCandidateDate = (
  candidate: AIAssistantSleepCandidate | null,
  anchorDate: string,
): AIAssistantSleepCandidate | null => {
  if (!candidate) {
    return candidate;
  }

  const resolvedDate = resolveCandidateDateValue(candidate.date, anchorDate);
  if (!resolvedDate || resolvedDate === candidate.date) {
    return candidate;
  }

  return {
    ...candidate,
    date: resolvedDate,
  };
};

const resolveFocusCandidateDate = (
  candidate: AIAssistantFocusCandidate,
  anchorDate: string,
): AIAssistantFocusCandidate => {
  const resolvedDate = resolveCandidateDateValue(candidate.date, anchorDate);
  if (!resolvedDate || resolvedDate === candidate.date) {
    return candidate;
  }

  return {
    ...candidate,
    date: resolvedDate,
  };
};

const resolveDietCandidateDate = (
  candidate: AIAssistantDietCandidate,
  anchorDate: string,
): AIAssistantDietCandidate => {
  const resolvedDate = resolveCandidateDateValue(candidate.date, anchorDate);
  if (!resolvedDate || resolvedDate === candidate.date) {
    return candidate;
  }

  return {
    ...candidate,
    date: resolvedDate,
  };
};

const resolveHabitRecordCandidateDate = (
  candidate: AIAssistantHabitRecordCandidate,
  anchorDate: string,
): AIAssistantHabitRecordCandidate => {
  const resolvedDate = resolveCandidateDateValue(candidate.date, anchorDate);
  if (!resolvedDate || resolvedDate === candidate.date) {
    return candidate;
  }

  return {
    ...candidate,
    date: resolvedDate,
  };
};

const resolveHabitCandidateInitialRecordDate = (
  candidate: AIAssistantHabitCandidate,
  anchorDate: string,
): AIAssistantHabitCandidate => {
  if (!candidate.initialRecord) {
    return candidate;
  }

  const resolvedDate = resolveCandidateDateValue(candidate.initialRecord.date, anchorDate);
  if (!resolvedDate || resolvedDate === candidate.initialRecord.date) {
    return candidate;
  }

  return {
    ...candidate,
    initialRecord: {
      ...candidate.initialRecord,
      date: resolvedDate,
    },
  };
};

const resolveWaterCandidateDate = (
  candidate: AIAssistantWaterCandidate | null,
  anchorDate: string,
): AIAssistantWaterCandidate | null => {
  if (!candidate) {
    return candidate;
  }

  const resolvedDate = resolveCandidateDateValue(candidate.date, anchorDate);
  if (!resolvedDate || resolvedDate === candidate.date) {
    return candidate;
  }

  return {
    ...candidate,
    date: resolvedDate,
  };
};

export const applyAIAssistantCandidateDateResolution = (
  payload: AIAssistantParsePayload,
  anchorDate?: string,
): AIAssistantParsePayload => {
  const normalizedAnchorDate = anchorDate?.trim() ?? '';
  if (!parseDateKey(normalizedAnchorDate)) {
    return payload;
  }

  return {
    ...payload,
    sleepCandidate: resolveSleepCandidateDate(payload.sleepCandidate, normalizedAnchorDate),
    focusCandidates: payload.focusCandidates.map((candidate) => (
      resolveFocusCandidateDate(candidate, normalizedAnchorDate)
    )),
    dietCandidates: payload.dietCandidates.map((candidate) => (
      resolveDietCandidateDate(candidate, normalizedAnchorDate)
    )),
    habitRecordCandidates: payload.habitRecordCandidates.map((candidate) => (
      resolveHabitRecordCandidateDate(candidate, normalizedAnchorDate)
    )),
    habitCandidates: payload.habitCandidates.map((candidate) => (
      resolveHabitCandidateInitialRecordDate(candidate, normalizedAnchorDate)
    )),
    waterCandidate: resolveWaterCandidateDate(payload.waterCandidate, normalizedAnchorDate),
  };
};

export const formatAIAssistantTaskPlanDateLabel = (
  candidate: Pick<AIAssistantTaskCandidate, 'planDate' | 'isDailyPlan'>,
  anchorDate?: string,
): string | null => {
  const normalizedAnchorDate = anchorDate?.trim() ?? '';
  const explicitPlanDate = candidate.planDate?.trim() ?? '';

  if (explicitPlanDate) {
    if (parseDateKey(normalizedAnchorDate)) {
      if (explicitPlanDate === normalizedAnchorDate) {
        return '今天';
      }

      const tomorrowDate = addDays(normalizedAnchorDate, 1);
      if (tomorrowDate && explicitPlanDate === tomorrowDate) {
        return '明天';
      }
    }

    return explicitPlanDate;
  }

  if (!parseDateKey(normalizedAnchorDate)) {
    return null;
  }

  return candidate.isDailyPlan ? '明天' : '今天';
};
