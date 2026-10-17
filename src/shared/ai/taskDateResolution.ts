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
const EXPLICIT_MONTH_DAY_PATTERN = /(?<!\d)(\d{1,2})月(\d{1,2})日(?!\d)/u;
const EXPLICIT_DASH_MONTH_DAY_PATTERN = /(?<!\d)(\d{1,2})-(\d{1,2})(?!\d)/u;
const EXPLICIT_DAY_OF_MONTH_PATTERN = /(?<!\d)(\d{1,2})号(?!\d)/u;
const N_DAYS_LATER_PATTERN = /([0-9一二两三四五六七八九十]+)天后/u;
const NEXT_NEXT_WEEKDAY_PATTERN = /下下周([一二三四五六日天])/u;
const NEXT_WEEKDAY_PATTERN = /下周([一二三四五六日天])/u;
// 「下周末」必须先于普通「周末」判定，否则会被周末分支吞掉。
const NEXT_WEEKEND_PATTERN = /下周末/u;
const WEEKEND_PATTERN = /(?:这|本)?周末/u;
const BARE_WEEKDAY_PATTERN = /(?:周|星期)([一二三四五六日天])/u;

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

const parseChineseNumber = (value: string): number | null => {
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

const resolveFromText = (
  text: string,
  anchorDate: string,
): string | null => {
  const normalizedText = text.trim();
  if (!normalizedText) {
    return null;
  }

  const explicitDateMatch = EMBEDDED_DATE_KEY_PATTERN.exec(normalizedText);
  if (explicitDateMatch) {
    const explicitDate = `${explicitDateMatch[1]}-${explicitDateMatch[2]}-${explicitDateMatch[3]}`;
    return parseDateKey(explicitDate) ? explicitDate : null;
  }

  const explicitMonthDayMatch = EXPLICIT_MONTH_DAY_PATTERN.exec(normalizedText);
  if (explicitMonthDayMatch) {
    return resolveFutureMonthDay(
      anchorDate,
      Number.parseInt(explicitMonthDayMatch[1], 10),
      Number.parseInt(explicitMonthDayMatch[2], 10),
    );
  }

  const explicitDashMonthDayMatch = EXPLICIT_DASH_MONTH_DAY_PATTERN.exec(normalizedText);
  if (explicitDashMonthDayMatch) {
    return resolveFutureMonthDay(
      anchorDate,
      Number.parseInt(explicitDashMonthDayMatch[1], 10),
      Number.parseInt(explicitDashMonthDayMatch[2], 10),
    );
  }

  const explicitDayOfMonthMatch = EXPLICIT_DAY_OF_MONTH_PATTERN.exec(normalizedText);
  if (explicitDayOfMonthMatch) {
    return resolveFutureDayOfMonth(anchorDate, Number.parseInt(explicitDayOfMonthMatch[1], 10));
  }

  const nextNextWeekdayMatch = NEXT_NEXT_WEEKDAY_PATTERN.exec(normalizedText);
  if (nextNextWeekdayMatch) {
    const weekday = getWeekdayNumber(nextNextWeekdayMatch[1]);
    return weekday === null ? null : resolveWeekdayAnchor(anchorDate, weekday, 2);
  }

  const nextWeekdayMatch = NEXT_WEEKDAY_PATTERN.exec(normalizedText);
  if (nextWeekdayMatch) {
    const weekday = getWeekdayNumber(nextWeekdayMatch[1]);
    return weekday === null ? null : resolveWeekdayAnchor(anchorDate, weekday, 1);
  }

  const nDaysLaterMatch = N_DAYS_LATER_PATTERN.exec(normalizedText);
  if (nDaysLaterMatch) {
    const dayCount = parseChineseNumber(nDaysLaterMatch[1]);
    return typeof dayCount === 'number' && dayCount >= 0
      ? addDays(anchorDate, dayCount)
      : null;
  }

  if (normalizedText.includes('前天')) {
    return addDays(anchorDate, -2);
  }

  if (normalizedText.includes('昨天') || normalizedText.includes('昨晚')) {
    return addDays(anchorDate, -1);
  }

  if (normalizedText.includes('大后天')) {
    return addDays(anchorDate, 3);
  }

  if (normalizedText.includes('后天')) {
    return addDays(anchorDate, 2);
  }

  if (normalizedText.includes('明天')) {
    return addDays(anchorDate, 1);
  }

  if (normalizedText.includes('今天')) {
    return anchorDate;
  }

  // 周末词族（R26）放在裸周X兜底之前：「这周末/周末/本周末」→ 本周六，
  // 「下周末」→ 下周六。resolveUpcomingWeekday 为 (target-current+7)%7，
  // 只向前或当天、永不返回过去；裸「周六」兜底语义不变。
  if (NEXT_WEEKEND_PATTERN.test(normalizedText)) {
    return resolveWeekdayAnchor(anchorDate, 6, 1);
  }

  if (WEEKEND_PATTERN.test(normalizedText)) {
    return resolveUpcomingWeekday(anchorDate, 6);
  }

  const bareWeekdayMatch = BARE_WEEKDAY_PATTERN.exec(normalizedText);
  if (bareWeekdayMatch) {
    const weekday = getWeekdayNumber(bareWeekdayMatch[1]);
    if (weekday !== null) {
      return resolveUpcomingWeekday(anchorDate, weekday);
    }
  }

  return null;
};

const resolveTaskCandidatePlanDate = (
  candidate: AIAssistantTaskCandidate,
  anchorDate: string,
  userText?: string,
): AIAssistantTaskCandidate => {
  // 解析优先级（R35）：候选自身文本侧 → 原始用户输入 → 候选 planDate（ISO 兜底）。
  // 模型自算的具体日期不比原文锚点更可信：用户输入解析成功时覆写候选 ISO。
  const resolvedDate = resolveFromText(
    normalizeCandidateText(candidate.title, candidate.description),
    anchorDate,
  ) ?? (userText ? resolveFromText(userText, anchorDate) : null)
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
  const resolvedDate = resolveFromText(
    normalizeCandidateText(candidate.targetHint, candidate.title, candidate.description),
    anchorDate,
  ) ?? (userText ? resolveFromText(userText, anchorDate) : null)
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
