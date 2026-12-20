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
import {
  addDays,
  collectDatePhraseMatches,
  getUtcWeekday,
  getWeekdayNumber,
  parseDateKey,
  resolveFirstDatePhrase,
  TIME_OF_DAY_ANCHOR_PATTERN,
  TODAY_FACE_PATTERN,
} from './datePhraseLexicon';
import { isExplicitDateRangePhrase, parseDateRangePhrase } from './dateRangePhraseLexicon';

// parseChineseNumber / TODAY_FACE_PATTERN 词法所有权在 datePhraseLexicon；
// 此处 re-export 维持既有导入路径（aiActionProposalBuilder 等消费方）。
export { parseChineseNumber, TODAY_FACE_PATTERN } from './datePhraseLexicon';

// 「今天(是)?周X/星期X/礼拜X」：用户对"今天"是星期几的口头声称（R43）。
// 不匹配「这周X/下周X/上周X/明天是周X」，只认对当天的直接声称。
const TODAY_WEEKDAY_CLAIM_PATTERN = /今天(?:\s*是)?\s*(?:周|星期|礼拜)([一二三四五六日天])/u;

// 更新候选解析的收紧选项（F4）：allowTimeOfDayTodayFallback=false 时子句内
// 只有时段词（无日期词）不得锚定今天——那是 tasks 补记场景（JT11）的语义，
// 更新指令借用它会发明日期；allowSentenceNearestFallback=false 时子句无日期词
// 不得整句就近回退——跨子句日期词属于其它意图（「班会改到下午2点，另外周五
// 取快递」不得把班会改到周五）。标题未命中时取句中首个日期词的 R35 语义不受
// 本选项影响（两分支互斥，见 resolveUserTextDateForCandidate）。
interface CandidateTextDateOptions {
  allowTimeOfDayTodayFallback?: boolean;
  allowSentenceNearestFallback?: boolean;
}

const normalizeCandidateText = (...parts: Array<string | undefined>): string =>
  parts
    .map((part) => part?.trim() ?? '')
    .filter(Boolean)
    .join('\n');

// 就近锚定（v3 批次1，M03/A28/R42）：多意图输入下，为候选挑选与它在句中
// 位置最近的日期词，而不是整句第一个日期词——后者常属于其它意图。
const pickNearestMatch = <T extends { index: number; date: string }>(
  matches: T[],
  hintIndex: number,
): string => {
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

const resolveNearestDateFromText = (
  text: string,
  anchorDate: string,
  hintIndex: number,
): string | null => {
  const matches = collectDatePhraseMatches(text, anchorDate);
  if (matches.length === 0) {
    return null;
  }
  return pickNearestMatch(matches, hintIndex);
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

// 子句边界（JT11）：候选锚点所在子句内的日期词/时段词优先于整句其它位置。
// 逗号/句号/问叹号/分号与换行切子句；顿号是列举语义不切（「明天买苹果、香蕉」
// 不把「香蕉」切出「明天」作用域），边缘情况由整句就近回退兜底。
const CLAUSE_SEPARATOR_PATTERN = /[，。！？；!?\n]/u;

const locateClauseBounds = (
  text: string,
  hintIndex: number,
): { start: number; end: number } => {
  let start = 0;
  for (let index = hintIndex - 1; index >= 0; index -= 1) {
    if (CLAUSE_SEPARATOR_PATTERN.test(text[index])) {
      start = index + 1;
      break;
    }
  }
  let end = text.length;
  for (let index = hintIndex; index < text.length; index += 1) {
    if (CLAUSE_SEPARATOR_PATTERN.test(text[index])) {
      end = index;
      break;
    }
  }
  return { start, end };
};

const resolveUserTextDateForCandidate = (
  userText: string | undefined,
  title: string,
  anchorDate: string,
  options?: CandidateTextDateOptions,
): string | null => {
  const normalizedUserText = userText?.trim();
  if (!normalizedUserText) {
    return null;
  }
  const matches = collectDatePhraseMatches(normalizedUserText, anchorDate);
  if (matches.length === 0) {
    return null;
  }
  if (SELF_CORRECTION_CUE_PATTERN.test(normalizedUserText)) {
    // collectDatePhraseMatches 按词类优先级收集，数组末位 ≠ 文本末位；
    // 「最后一个日期词」以句中位置为准（index 最大者）。
    return matches.reduce((acc, cur) => (cur.index > acc.index ? cur : acc)).date;
  }
  const hintIndex = locateCandidateTextAnchor(normalizedUserText, title);
  if (hintIndex < 0) {
    // R35 既有语义：候选标题未出现在原文（targetHint 常为其它任务名/改写）时，
    // 取句中首个日期词——显式日期优先于候选相对词，更新候选同享此语义，
    // 不受 allowSentenceNearestFallback 收紧影响（parseInput.test R35 组合用例锁定）。
    return matches[0].date;
  }
  // 子句级锚定（JT11）：候选所在子句内的显式日期词优先（「明天下午三点开会」
  // 不会被时段词抢走）；子句内无日期词但命中同日时段锚点（「下午要补上…」）
  // 时锚定当天——时段词不是日期词，参与整句就近会被更远的「后天」赢过；
  // 两者都没有则回退整句就近（旧行为零变化）。
  const clause = locateClauseBounds(normalizedUserText, hintIndex);
  const clauseText = normalizedUserText.slice(clause.start, clause.end);
  const clauseMatches = collectDatePhraseMatches(clauseText, anchorDate);
  if (clauseMatches.length > 0) {
    return pickNearestMatch(clauseMatches, hintIndex - clause.start);
  }
  if (TIME_OF_DAY_ANCHOR_PATTERN.test(clauseText)) {
    if (options?.allowTimeOfDayTodayFallback !== false) {
      return anchorDate;
    }
  }
  if (options?.allowSentenceNearestFallback === false) {
    return null;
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

// 候选锚点所在子句的原文（F4 防线用）：供「今天词面背书」做子句级判定。
// 2026-11-18 修改指令探索轮导出复用：编排器空泛 status 猜测守卫（FM-M3）
// 按同一子句口径取状态线索词面。标题在原文未命中时返回空串（保守方向：
// 无词面背书 → 剔除 planDate=今天；消费方对空串有各自的回退语义）。
export const locateCandidateClauseText = (
  userText: string | undefined,
  title: string,
): string => {
  const normalizedUserText = userText?.trim() ?? '';
  if (!normalizedUserText) {
    return '';
  }
  const hintIndex = locateCandidateTextAnchor(normalizedUserText, title);
  if (hintIndex < 0) {
    return '';
  }
  const clause = locateClauseBounds(normalizedUserText, hintIndex);
  return normalizedUserText.slice(clause.start, clause.end);
};

const resolveTaskCandidatePlanDate = (
  candidate: AIAssistantTaskCandidate,
  anchorDate: string,
  userText?: string,
): AIAssistantTaskCandidate => {
  const tomorrowDate = addDays(anchorDate, 1);
  // AI-04：显式起止区间短语（「明天到后天」「下周一到下周三」）必须以原始
  // anchorDate 解析并直接令 planDate = range.startDate，避免被终点词就近锚定
  // 造成双重偏移 +1~+2 天。
  const rangePhrase = !candidate.recurring ? candidate.dateRangePhrase?.trim() : undefined;
  if (rangePhrase && isExplicitDateRangePhrase(rangePhrase)) {
    const explicitRange = parseDateRangePhrase(rangePhrase, anchorDate);
    if (explicitRange) {
      return {
        ...candidate,
        planDate: explicitRange.startDate,
        isDailyPlan: explicitRange.startDate === tomorrowDate,
        dateRange: explicitRange,
      };
    }
  }

  // 解析优先级（R35）：候选自身文本侧 → 原始用户输入（就近锚定）→ 候选 planDate（ISO 兜底）。
  // 模型自算的具体日期不比原文锚点更可信：用户输入解析成功时覆写候选 ISO。
  // 用户输入侧按候选标题就近锚定（v3 批次1），多意图输入不再串用其它意图的日期词。
  const resolvedDate = resolveFirstDatePhrase(
    normalizeCandidateText(candidate.title, candidate.description),
    anchorDate,
  ) ?? resolveUserTextDateForCandidate(userText, candidate.title, anchorDate)
    ?? resolveFirstDatePhrase(candidate.planDate?.trim() ?? '', anchorDate);
  if (!resolvedDate) {
    return candidate;
  }

  // 2026-11-11 R2：纯时长短语（「连续四天」）必须用候选自身的开始日当锚点重算——
  // 「从明天起连续四天」的起点是明天而不是今天。
  const recalibratedRange = rangePhrase
    ? parseDateRangePhrase(rangePhrase, resolvedDate)
    : null;
  return {
    ...candidate,
    planDate: resolvedDate,
    isDailyPlan: resolvedDate === tomorrowDate,
    ...(recalibratedRange ? { dateRange: recalibratedRange } : {}),
  };
};

const resolveTaskUpdateCandidatePlanDate = (
  candidate: AIAssistantTaskUpdateCandidate,
  anchorDate: string,
  userText?: string,
): AIAssistantTaskUpdateCandidate => {
  const ownTitle = candidate.targetHint?.trim() || candidate.title || '';
  const ownText = normalizeCandidateText(candidate.targetHint, candidate.title, candidate.description);
  // 任务字段修复（TF46）：更新指令只允许三类日期来源——候选自有文本的日期词、
  // 用户原文中该候选所在子句的日期词、候选 planDate 原文（模型按词面/跨轮沿用
  // 填写）。禁用 tasks 补记场景的「时段词→今天」兜底与整句就近回退：跨子句
  // 日期词属于其它意图，「班会改到下午2点，另外周五取快递」不得把班会改到周五。
  const resolvedDate = resolveFirstDatePhrase(ownText, anchorDate)
    ?? resolveUserTextDateForCandidate(userText, ownTitle, anchorDate, {
      allowTimeOfDayTodayFallback: false,
      allowSentenceNearestFallback: false,
    })
    ?? resolveFirstDatePhrase(candidate.planDate?.trim() ?? '', anchorDate);
  if (!resolvedDate) {
    return candidate;
  }

  // 今天词面背书（TF46 防线）：改期目标落到锚点日时，子句文本或候选自有文本
  // 必须含 今天/今日/今晚 词面才保留；否则视为无日期词面的修改指令，剔除
  // planDate。剔除是结果等价的保守方向：提案不动日期 = 保持任务现值；候选
  // 自身 planDate 原文里的「今天」不参与背书——模型自行幻觉的词面不能自我背书。
  if (resolvedDate === anchorDate) {
    const clauseText = locateCandidateClauseText(userText, ownTitle);
    const todayJustified = TODAY_FACE_PATTERN.test(clauseText)
      || TODAY_FACE_PATTERN.test(ownText);
    if (!todayJustified) {
      const stripped = { ...candidate };
      delete stripped.planDate;
      return stripped;
    }
  }

  return {
    ...candidate,
    planDate: resolvedDate,
  };
};

export const resolveAIAssistantRelativePlanDate = (
  text: string,
  anchorDate: string,
): string | null => resolveFirstDatePhrase(text, anchorDate);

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

  return resolveFirstDatePhrase(normalized, anchorDate) ?? normalized;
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
