import { isGenericTargetKeyword } from '../shared/ai/genericTargetKeywords';
import { rankTaskUpdateTargets } from '../components/AIAssistant/taskUpdateTargetSuggestions';
import { decideAIActionExecutionMode } from './aiActionRiskPolicy';
import { isAIActionToolUndoable } from './aiActionExecutor';
import { isProjectTask } from './projectRules';
import {
  locateCandidateClauseText,
  parseChineseNumber,
} from '../shared/ai/taskDateResolution';
import { resolveFirstDatePhrase } from '../shared/ai/datePhraseLexicon';
import { resolveRecallSingleDayDateRange } from '../shared/ai/recallDateRange';
import { isValidCalendarDate } from '../utils/logicalDate';
import type {
  Course,
  DailyJournal,
  DailyWater,
  DietRecord,
  FocusLog,
  Habit,
  SleepRecord,
  Task,
  WeeklyReview,
} from '../types';
import type {
  AIActionPreview,
  AIActionProposal,
  AIAssistantDietCandidate,
  AIAssistantTaskUpdateCandidate,
  AIMemoryEvidenceRef,
} from '../types/ai';

export interface BuildAIActionProposalsFromUserTextInput {
  text: string;
  sessionId: string;
  messageId: string;
  activeDate: string;
  weekRange?: { start: string; end: string };
  tasks: Task[];
  journals?: Record<string, DailyJournal>;
  weeklyReviews?: WeeklyReview[];
  sleepRecords?: SleepRecord[];
  dietRecords?: DietRecord[];
  waterRecords?: DailyWater[];
  habits?: Habit[];
  focusLogs?: FocusLog[];
  courses?: Course[];
  nowIso: string;
  createId?: () => string;
}

interface TaskTargetResolution {
  targetHint: string;
  targets: Task[];
}

const AMBIGUOUS_SCORE_GAP = 120;

// 软删目标相关性下限：至少要有一条 220 分级的关键词命中（或等价更强匹配）。
const MIN_SOFT_DELETE_TARGET_SCORE = 220;

// 更新/改期/完成类提案共用同一相关性下限：低于该分说明提示词与任何任务
// 都没有真实关键词命中（如对不存在的「日语课」），不产出提案，交给
// capture 的 taskUpdates 候选让用户指认，避免拿保底分目标冒充修改。
const MIN_TASK_UPDATE_TARGET_SCORE = MIN_SOFT_DELETE_TARGET_SCORE;

const normalizeUserText = (text: string): string =>
  text.trim().replace(/[。！？!?.\s，,；;、：:]+$/u, '').trim();

const stripLeadingBa = (text: string): string =>
  text.trim().replace(/^把/u, '').trim();

const addDays = (date: string, days: number): string => {
  const value = new Date(`${date}T00:00:00.000Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
};

const WEEKDAY_NAME_MAP: Record<string, number> = {
  周一: 1,
  周二: 2,
  周三: 3,
  周四: 4,
  周五: 5,
  周六: 6,
  周日: 0,
  周天: 0,
  星期一: 1,
  星期二: 2,
  星期三: 3,
  星期四: 4,
  星期五: 5,
  星期六: 6,
  星期日: 0,
  星期天: 0,
};

// 改期侧日期词解析（包2 G3 词表统一）：
// - 显式 ISO 原样返回；裸「下周/下下周」（无星期几）保留本地解析（该自然周
//   周一，词法拥有者不覆盖此形态）；
// - 其余日期词统一委托 datePhraseLexicon（capture 策略：未来就近），新增覆盖
//   前天/大后天/昨夜/M月D日/号/D号/N天后/元旦/跨年/周末族/上周X/这周X——
//   「把任务改到 12月31日」「改到 3 天后」「改到元旦」此前解析不出。
// 既有行为差异说明：\d{2}-\d{2} 短横日期由「补当年年份」改为词法拥有者的
// 未来就近（改期语义下指向下一次该日期更合理，且与录入侧同源）。
const resolveDateWord = (
  value: string,
  activeDate: string,
): string | null => {
  if (/^\d{4}-\d{2}-\d{2}$/u.test(value)) {
    return isValidCalendarDate(value) ? value : null;
  }

  const nextWeekDate = resolveNextWeekDate(value, activeDate);
  if (nextWeekDate) {
    return nextWeekDate;
  }

  return resolveFirstDatePhrase(value, activeDate);
};

// 「下周/下下周（周X）」：以自然周（周一起算）锚定，bare 下周/下下周 落到该周周一。
const resolveNextWeekDate = (value: string, activeDate: string): string | null => {
  const match = value.match(/^(下下?)周([一二三四五六日天]?)$/u);
  if (!match) {
    return null;
  }

  const weekOffset = match[1] === '下下' ? 2 : 1;
  const monday = getWeekStartDate(activeDate);
  const weekdayWord = match[2];
  if (!weekdayWord) {
    return addDays(monday, weekOffset * 7);
  }

  const targetDow = WEEKDAY_NAME_MAP[`周${weekdayWord}`];
  if (targetDow === undefined) {
    return null;
  }

  const targetOffset = targetDow === 0 ? 6 : targetDow - 1;
  return addDays(monday, weekOffset * 7 + targetOffset);
};

const normalizeClockTime = (value: string): string | null => {
  const normalized = value.replace('：', ':');
  const match = normalized.match(/^(\d{1,2}):(\d{2})$/u);
  if (!match) {
    return null;
  }

  const hour = Number.parseInt(match[1], 10);
  const minute = Number.parseInt(match[2], 10);
  if (hour > 23 || minute > 59) {
    return null;
  }

  return `${String(hour).padStart(2, '0')}:${match[2]}`;
};

const WELLNESS_DATE_PATTERN = '今天|昨天|昨晚|昨夜|\\d{2}-\\d{2}|\\d{4}-\\d{2}-\\d{2}';

const getWeekStartDate = (date: string): string => {
  const value = new Date(`${date}T00:00:00.000Z`);
  const day = value.getUTCDay();
  const offset = day === 0 ? -6 : 1 - day;
  value.setUTCDate(value.getUTCDate() + offset);
  return value.toISOString().slice(0, 10);
};

const createTaskRef = (task: Task): AIMemoryEvidenceRef => ({
  sourceType: 'task',
  sourceId: task.id,
  label: task.title,
  date: task.planDate,
  excerpt: task.description,
});

const createProposalId = (
  input: BuildAIActionProposalsFromUserTextInput,
  index: number,
): string => input.createId?.() ?? `${input.messageId}-proposal-${index}`;

// 目标跨度（任务名/习惯名）不应包含「从句分隔符+连接词」残留；带残留说明
// 匹配的是复合句的跨句垃圾跨度，应放弃该提取、交由分段管线按段处理。
const containsCompoundResidue = (target: string): boolean =>
  /[，,；;、]\s*(?:然后|接着|再|同时|另外|还有|顺便)/u.test(target);

const extractCompletedTaskTarget = (text: string): string | null => {
  const prefixMatch = text.match(/^(?:完成掉|完成|标记完成|标记为完成)\s*(?<target>.+)$/u);
  if (prefixMatch?.groups?.target) {
    const target = stripLeadingBa(prefixMatch.groups.target);
    return containsCompoundResidue(target) ? null : target;
  }

  // 「完成掉」是「完成」的 V+掉 补语口语形（A31），必须先于裸「完成」匹配。
  const suffixMatch = text.match(
    /^(?:把)?(?<target>.+?)(?:改成完成|标记完成|标记为完成|完成掉|完成)$/u,
  );
  if (suffixMatch?.groups?.target) {
    const target = stripLeadingBa(suffixMatch.groups.target);
    return containsCompoundResidue(target) ? null : target;
  }

  // 口语完成语义：「统计页导出这件事我搞完了」——「搞完了/弄完了/做完了/
  // 干完了/搞定了」与「标记完成」同义，目标名后常带「这件事/这个」 filler。
  // 2026-11-10 说法覆盖面 G1（E06/E07）：补「刷完了/看完了/学完了/背完了/
  // 听完了/练完了/写完了/收工了/拿下了」——「刷完了网课」「周报收工了」此前
  // 词表外整句落日记，完成状态丢失。长形（X完了）先于「拿下了/收工了」。
  const colloquialMatch = text.match(
    /^(?:把)?(?<target>.+?)(?:这件事|这个|这事儿|这事)?我?(?:已经|早就)?(?:搞完了|弄完了|做完了|干完了|刷完了|看完了|学完了|背完了|听完了|练完了|写完了|搞定了|收工了|拿下了)$/u,
  );
  if (!colloquialMatch?.groups?.target) {
    return null;
  }

  const target = stripLeadingBa(colloquialMatch.groups.target);
  return containsCompoundResidue(target) ? null : target;
};

const extractTaskCreateTitle = (text: string): string | null => {
  const match = text.match(
    /^(?:新建|添加|创建)(?:一个|个)?任务[：:，,、\s]\s*(?<title>.+)$/u,
  );
  const title = match?.groups?.title?.trim();
  return title ? title : null;
};

const extractTaskSoftDeleteTarget = (text: string): string | null => {
  const baMatch = text.match(
    /^把(?<target>.+?)(?:删了|删除掉|删除|删掉|移到回收站|放进回收站)$/u,
  );
  if (baMatch?.groups?.target) {
    const target = stripLeadingBa(baMatch.groups.target).trim();
    if (!target || containsCompoundResidue(target)) {
      return null;
    }
    return target;
  }

  const commandMatch = text.match(
    /^(?:删除|删掉)(?:任务|一个任务)[：:，,、\s]\s*(?<title>.+)$/u,
  );
  const title = commandMatch?.groups?.title?.trim();
  if (!title || containsCompoundResidue(title)) {
    return null;
  }
  return title;
};

const resolveWellnessTargetDate = (
  rawDate: string | undefined,
  activeDate: string,
): string | null => {
  const trimmed = rawDate?.trim();
  if (!trimmed) {
    return activeDate;
  }
  // AI-13：健康/睡眠/专注/日记补记统一使用「过去就近」(<= activeDate) 解析。
  const pastMatch = resolveRecallSingleDayDateRange(trimmed, activeDate);
  return pastMatch?.start ?? null;
};

const extractSleepSoftDeleteIntent = (
  text: string,
): { dateWord?: string } | null => {
  const baMatch = text.match(
    new RegExp(`^(?:把)?(?<date>${WELLNESS_DATE_PATTERN})的睡眠记录(?:删了|删除掉|删除|删掉|移到回收站|放进回收站)$`, 'u'),
  );
  if (baMatch?.groups?.date) {
    return { dateWord: baMatch.groups.date };
  }

  const commandMatch = text.match(
    new RegExp(`^(?:删除|删掉)睡眠记录[：:，,、\\s]\\s*(?<date>${WELLNESS_DATE_PATTERN})$`, 'u'),
  );
  return commandMatch?.groups?.date
    ? { dateWord: commandMatch.groups.date }
    : null;
};

const extractSleepUpsertIntent = (
  text: string,
): { dateWord?: string; bedtime: string; wakeTime: string } | null => {
  const match = text.match(
    new RegExp(
      `^(?:记录|补记|记一下)(?:一下)?睡眠[：:]?\\s*(?:(?<date>${WELLNESS_DATE_PATTERN})\\s+)?(?<bed>\\d{1,2}[：:]\\d{2})\\s*(?:到|至|-|~|—|～)\\s*(?<wake>\\d{1,2}[：:]\\d{2})$`,
      'u',
    ),
  );
  if (!match?.groups?.bed || !match.groups.wake) {
    return null;
  }

  const bedtime = normalizeClockTime(match.groups.bed);
  const wakeTime = normalizeClockTime(match.groups.wake);
  if (!bedtime || !wakeTime) {
    return null;
  }

  return {
    dateWord: match.groups.date,
    bedtime,
    wakeTime,
  };
};

const extractDietSoftDeleteIntent = (
  text: string,
): { dateWord?: string; time?: string } | null => {
  const baMatch = text.match(
    new RegExp(
      `^(?:把)?(?<date>${WELLNESS_DATE_PATTERN})(?:\\s*(?<time>\\d{1,2}[：:]\\d{2}))?的饮食记录(?:删了|删除掉|删除|删掉|移到回收站|放进回收站)$`,
      'u',
    ),
  );
  if (baMatch?.groups?.date) {
    const time = baMatch.groups.time ? normalizeClockTime(baMatch.groups.time) : undefined;
    return {
      dateWord: baMatch.groups.date,
      ...(time ? { time } : {}),
    };
  }

  const commandMatch = text.match(
    new RegExp(
      `^(?:删除|删掉)饮食记录[：:，,、\\s]\\s*(?<date>${WELLNESS_DATE_PATTERN})(?:\\s+(?<time>\\d{1,2}[：:]\\d{2}))?$`,
      'u',
    ),
  );
  if (commandMatch?.groups?.date) {
    const time = commandMatch.groups.time ? normalizeClockTime(commandMatch.groups.time) : undefined;
    return {
      dateWord: commandMatch.groups.date,
      ...(time ? { time } : {}),
    };
  }

  return null;
};

const DIET_MEAL_WORD_MAP: Record<string, AIAssistantDietCandidate['mealType']> = {
  早餐: 'breakfast',
  早点: 'breakfast',
  午餐: 'lunch',
  午饭: 'lunch',
  晚餐: 'dinner',
  晚饭: 'dinner',
  加餐: 'snack',
  夜宵: 'snack',
  宵夜: 'snack',
};

const extractDietCreateIntent = (
  text: string,
): { mealType?: AIAssistantDietCandidate['mealType']; name: string } | null => {
  const match = text.match(
    /^(?:记录|记一下|补记)(?:一下)?饮食[：:]?\s*(?:(早餐|早点|午餐|午饭|晚餐|晚饭|加餐|夜宵|宵夜)\s*)?(?<name>.+)$/u,
  );
  const name = match?.groups?.name?.trim();
  if (!name) {
    return null;
  }

  const mealWord = match?.[1];
  return {
    ...(mealWord && DIET_MEAL_WORD_MAP[mealWord] ? { mealType: DIET_MEAL_WORD_MAP[mealWord] } : {}),
    name,
  };
};

const extractWaterSetIntent = (text: string): { amount: number } | null => {
  const explicitMatch = text.match(
    /^(?:记录|补充|记一下)(?:一下)?饮水\s*(?<amount>\d{1,4})\s*(?:ml|毫升|ML|mL)?$/u,
  );
  const drankMatch = explicitMatch
    ? null
    : text.match(/^喝(?:了)?\s*(?<amount>\d{1,4})\s*(?:ml|毫升|ML|mL)?(?:的)?水?$/u);
  const amountText = explicitMatch?.groups?.amount ?? drankMatch?.groups?.amount;
  if (!amountText) {
    return null;
  }

  const amount = Number.parseInt(amountText, 10);
  return amount > 0 ? { amount } : null;
};

const extractWaterSoftDeleteIntent = (
  text: string,
): { dateWord?: string } | null => {
  const baMatch = text.match(
    new RegExp(`^(?:把)?(?<date>${WELLNESS_DATE_PATTERN})的饮水记录(?:删了|删除掉|删除|删掉|移到回收站|放进回收站)$`, 'u'),
  );
  if (baMatch?.groups?.date) {
    return { dateWord: baMatch.groups.date };
  }

  const commandMatch = text.match(
    new RegExp(`^(?:删除|删掉)饮水记录[：:，,、\\s]\\s*(?<date>${WELLNESS_DATE_PATTERN})$`, 'u'),
  );
  return commandMatch?.groups?.date
    ? { dateWord: commandMatch.groups.date }
    : null;
};

const HABIT_FREQUENCY_WORD_MAP: Record<string, { type: 'daily' | 'weekly' | 'monthly' }> = {
  每天: { type: 'daily' },
  每日: { type: 'daily' },
  每周: { type: 'weekly' },
  每月: { type: 'monthly' },
};

const extractHabitCreateIntent = (
  text: string,
): { frequency: { type: 'daily' | 'weekly' | 'monthly' }; title: string } | null => {
  const match = text.match(
    /^(?:新建|添加|创建)(?:一个|个)?习惯[：:，,、\s]\s*(?:(每天|每日|每周|每月)\s*)?(?<title>.+)$/u,
  );
  const title = match?.groups?.title?.trim();
  if (!match || !title) {
    return null;
  }

  const frequencyWord = match[1];
  return {
    frequency: (frequencyWord && HABIT_FREQUENCY_WORD_MAP[frequencyWord]) || { type: 'daily' },
    title,
  };
};

// 「记得打卡」出现在计划创建句里（「从明天开始每天背单词，记得打卡」）时，
// 它是计划的一部分而不是一次已发生的打卡——此时不出 check-in 提案，交给
// capture 产出每日计划/新习惯候选（意图分层：动作 vs 录入）。
const HABIT_PLAN_CREATION_PATTERN = /从(?:今天|明天|后天|下周|下下周|周[一二三四五六日天]|星期[一二三四五六日天])开始|想养成|想培养|以后(?:每天|每周)/u;

// 带单位数值（R28）：「45分钟」「3个」「2次」「3公里」「5页」「2杯」，
// 也覆盖「跑步，3公里」「背50个单词」这类逗号/顿号分隔或直接缀连的写法。
const HABIT_UNITED_VALUE_PATTERN = /(?<value>\d+(?:\.\d+)?)\s*(?<unit>分钟|个|次|公里|页|杯)/u;

const stripHabitTitleSeparators = (value: string): string =>
  value.replace(/^[\s，,、：:]+/u, '').replace(/[\s，,、：:]+$/u, '');

const extractUnitedHabitValue = (
  title: string,
): { title: string; value?: number } => {
  const match = HABIT_UNITED_VALUE_PATTERN.exec(title);
  if (!match?.groups?.value) {
    return { title };
  }

  const value = Number.parseFloat(match.groups.value);
  const strippedTitle = stripHabitTitleSeparators(
    `${title.slice(0, match.index)}${title.slice(match.index + match[0].length)}`,
  );
  if (!Number.isFinite(value) || value <= 0 || !strippedTitle) {
    return { title };
  }

  return { title: strippedTitle, value };
};

const extractHabitCheckInIntent = (
  text: string,
): { title: string; value?: number } | null => {
  if (HABIT_PLAN_CREATION_PATTERN.test(text)) {
    return null;
  }

  const prefixMatch = text.match(
    /^(?:打卡|习惯打卡|记录打卡|记录一下打卡)[：:]?\s*(?<title>.+?)(?:\s+(?<value>\d+(?:\.\d+)?))?$/u,
  );
  const prefixTitle = prefixMatch?.groups?.title?.trim();
  if (prefixMatch && prefixTitle) {
    const valueText = prefixMatch.groups?.value;
    if (valueText !== undefined) {
      return { title: prefixTitle, value: Number.parseFloat(valueText) };
    }
    return extractUnitedHabitValue(prefixTitle);
  }

  const suffixMatch = text.match(/^(?<title>.+?)(?:\s+(?<value>\d+(?:\.\d+)?))?打卡$/u);
  const suffixTitle = suffixMatch?.groups?.title?.trim();
  if (suffixMatch && suffixTitle) {
    const valueText = suffixMatch.groups?.value;
    if (valueText !== undefined) {
      return { title: suffixTitle, value: Number.parseFloat(valueText) };
    }
    return extractUnitedHabitValue(suffixTitle);
  }

  return null;
};

const extractHabitArchiveIntent = (
  text: string,
): { title: string } | null => {
  const baMatch = text.match(/^(?:把)?(?<title>.+?)习惯(?:归档|停用|暂停|收起)$/u);
  const baTitle = baMatch?.groups?.title?.trim();
  if (baTitle) {
    return { title: stripLeadingBa(baTitle) };
  }

  const commandMatch = text.match(
    /^(?:归档|停用|暂停)(?:一个)?习惯[：:，,、\s]\s*(?<title>.+)$/u,
  );
  const commandTitle = commandMatch?.groups?.title?.trim();
  return commandTitle ? { title: commandTitle } : null;
};

const extractFocusLogCreateIntent = (
  text: string,
): { dateWord?: string; startTime: string; endTime: string; tag?: string } | null => {
  const match = text.match(
    new RegExp(
      `^(?:补记|记录)(?:一下)?专注[：:]?\\s*(?:(?<date>${WELLNESS_DATE_PATTERN})\\s+)?(?<start>\\d{1,2}[：:]\\d{2})\\s*(?:到|至|-|~|—|～)\\s*(?<end>\\d{1,2}[：:]\\d{2})\\s*(?<tag>.*)$`,
      'u',
    ),
  );
  if (!match?.groups?.start || !match.groups.end) {
    return null;
  }

  const startTime = normalizeClockTime(match.groups.start);
  const endTime = normalizeClockTime(match.groups.end);
  if (!startTime || !endTime) {
    return null;
  }

  const tag = match.groups.tag?.trim();
  return {
    ...(match.groups.date ? { dateWord: match.groups.date } : {}),
    startTime,
    endTime,
    ...(tag ? { tag } : {}),
  };
};

const extractFocusLogDeleteIntent = (
  text: string,
): { dateWord?: string } | null => {
  const baMatch = text.match(
    new RegExp(`^(?:把)?(?<date>${WELLNESS_DATE_PATTERN})的专注记录(?:删了|删除掉|删除|删掉|移到回收站|放进回收站)$`, 'u'),
  );
  if (baMatch?.groups?.date) {
    return { dateWord: baMatch.groups.date };
  }

  const commandMatch = text.match(
    new RegExp(`^(?:删除|删掉)专注记录[：:，,、\\s]\\s*(?<date>${WELLNESS_DATE_PATTERN})$`, 'u'),
  );
  return commandMatch?.groups?.date
    ? { dateWord: commandMatch.groups.date }
    : null;
};

const WEEK_REVIEW_SCOPE_PATTERN = '(?:本周|这周)';

const WEEKDAY_WORD_MAP: Record<string, number> = {
  周一: 1,
  周二: 2,
  周三: 3,
  周四: 4,
  周五: 5,
  周六: 6,
  周日: 7,
  周天: 7,
};

const extractCountdownUpsertIntent = (
  text: string,
): { title: string; targetDate: string } | null => {
  const match = text.match(
    /^(?:新建|添加|创建)(?:一个)?倒计时[：:]\s*(?<title>.+?)\s+(?<date>\d{4}-\d{2}-\d{2})$/u,
  );
  const title = match?.groups?.title?.trim();
  const targetDate = match?.groups?.date;
  return title && targetDate && isValidCalendarDate(targetDate) ? { title, targetDate } : null;
};

const extractSemesterUpsertIntent = (
  text: string,
): { name: string; startDate: string; totalWeeks: number } | null => {
  const match = text.match(
    /^(?:新建|添加|创建)(?:一个)?学期[：:]\s*(?<name>.+?)\s+(?<date>\d{4}-\d{2}-\d{2})\s+(?<weeks>\d{1,2})\s*周$/u,
  );
  const name = match?.groups?.name?.trim();
  const startDate = match?.groups?.date;
  const weeks = match?.groups?.weeks ? Number.parseInt(match.groups.weeks, 10) : NaN;
  if (!name || !startDate || !isValidCalendarDate(startDate) || !Number.isFinite(weeks) || weeks <= 0) {
    return null;
  }

  return { name, startDate, totalWeeks: weeks };
};

const extractCourseUpsertIntent = (
  text: string,
): {
  name: string;
  schedule: { dayOfWeek: number; startTime: string; endTime: string };
  location?: string;
} | null => {
  const match = text.match(
    /^(?:新建|添加|创建)(?:一个)?课程[：:]\s*(?<name>.+?)\s+(?<day>周[一二三四五六日天])\s+(?<start>\d{1,2}[：:]\d{2})\s*(?:到|至|-|~|—|～)\s*(?<end>\d{1,2}[：:]\d{2})(?:\s+(?<location>\S+))?$/u,
  );
  const name = match?.groups?.name?.trim();
  const dayWord = match?.groups?.day;
  const startTime = match?.groups?.start ? normalizeClockTime(match.groups.start) : null;
  const endTime = match?.groups?.end ? normalizeClockTime(match.groups.end) : null;
  if (!name || !dayWord || !startTime || !endTime) {
    return null;
  }

  const location = match.groups?.location?.trim();
  return {
    name,
    schedule: { dayOfWeek: WEEKDAY_WORD_MAP[dayWord], startTime, endTime },
    ...(location ? { location } : {}),
  };
};

const extractCourseSoftDeleteIntent = (
  text: string,
): { name: string } | null => {
  const baMatch = text.match(/^把课程\s*(?<name>.+?)\s*(?:删了|删除掉|删除|删掉|移到回收站)$/u);
  const baName = baMatch?.groups?.name?.trim();
  if (baName) {
    return { name: baName };
  }

  const commandMatch = text.match(/^(?:删除|删掉)课程[：:，,、\s]\s*(?<name>.+)$/u);
  const commandName = commandMatch?.groups?.name?.trim();
  return commandName ? { name: commandName } : null;
};

const WEEKDAY_LABEL_BY_DOW: Record<number, string> = {
  1: '周一',
  2: '周二',
  3: '周三',
  4: '周四',
  5: '周五',
  6: '周六',
  7: '周日',
};

interface CourseRescheduleIntent {
  name: string;
  fromDow?: number;
  toDow: number;
}

// 「把周三的数据库课调到周四（同一时间）」：本地持有课程表，按课程名匹配后
// 生成 course.upsert 提案（课表整体更新，时间保留）。这是「调课」类请求的
// 正路——capture 看不到课程表，且新建任务冒充调课是 A09 同款语义。
const extractCourseRescheduleIntent = (
  text: string,
): CourseRescheduleIntent | null => {
  const match = text.match(
    /^(?:把)?(?:周(?<fromDay>[一二三四五六日天])的)?(?<name>[\u4e00-\u9fa5A-Za-z]+?)课\s*(?:调到|换到|改到|挪到)\s*周(?<toDay>[一二三四五六日天])(?:同一时间|同样的时间|同时)?$/u,
  );
  const name = match?.groups?.name?.trim();
  const toDayWord = match?.groups?.toDay;
  if (!name || !toDayWord) {
    return null;
  }

  const fromDayWord = match.groups?.fromDay;
  const toDow = WEEKDAY_WORD_MAP[`周${toDayWord}`];
  if (toDow === undefined) {
    return null;
  }

  return {
    name,
    ...(fromDayWord ? { fromDow: WEEKDAY_WORD_MAP[`周${fromDayWord}`] } : {}),
    toDow,
  };
};

const toCourseScheduleArgs = (
  schedules: Course['schedule'],
): Array<{ dayOfWeek: number; startTime: string; endTime: string; location?: string }> =>
  (schedules ?? []).map((slot) => ({
    dayOfWeek: slot.dayOfWeek,
    startTime: slot.startTime,
    endTime: slot.endTime,
    ...(slot.location ? { location: slot.location } : {}),
  }));

const extractProgressLogIntent = (
  text: string,
): { targetHint: string; value: number } | null => {
  const match = text.match(
    /^(?:项目进度|记录进度|进度记录)[：:]?\s*(?<target>.+?)\s*(?:[+＋加]|推进|加上)?\s*=?\s*(?<value>\d+(?:\.\d+)?)$/u,
  );
  const targetHint = match?.groups?.target?.trim();
  const valueText = match?.groups?.value;
  if (!targetHint || !valueText) {
    return null;
  }

  const value = Number.parseFloat(valueText);
  return Number.isFinite(value) ? { targetHint, value } : null;
};

const extractJournalReplaceIntent = (
  text: string,
): { dateWord?: string; content: string } | null => {
  const dateFirst = text.match(
    new RegExp(
      `^(?:把)?(?<date>${WELLNESS_DATE_PATTERN})?的?(?:今日总结|日记)(?:内容)?(?:替换|覆写|重写)(?:为|成)(?<content>.+)$`,
      'u',
    ),
  );
  const verbFirst = dateFirst
    ? null
    : text.match(
        new RegExp(
          `^(?:替换|覆写|重写)(?:到)?(?<date>${WELLNESS_DATE_PATTERN})?的?(?:今日总结|日记)(?:内容)?(?:为|成)?(?<content>.+)$`,
          'u',
        ),
      );
  const content = (dateFirst?.groups?.content ?? verbFirst?.groups?.content)?.trim();
  if (!content) {
    return null;
  }

  const dateWord = dateFirst?.groups?.date ?? verbFirst?.groups?.date;
  return {
    ...(dateWord ? { dateWord } : {}),
    content,
  };
};

const extractWeeklyReviewReplaceIntent = (
  text: string,
): { content: string; nextWeekPlan?: string } | null => {
  const dateFirst = text.match(
    new RegExp(
      `^(?:把)?${WEEK_REVIEW_SCOPE_PATTERN}?的?周回顾(?:内容)?(?:替换|覆写|重写)(?:为|成)(?<content>.+)$`,
      'u',
    ),
  );
  const verbFirst = dateFirst
    ? null
    : text.match(
        new RegExp(
          `^(?:替换|覆写|重写)(?:到)?${WEEK_REVIEW_SCOPE_PATTERN}?的?周回顾(?:内容)?(?:为|成)?(?<content>.+)$`,
          'u',
        ),
      );
  const rawContent = (dateFirst?.groups?.content ?? verbFirst?.groups?.content)?.trim();
  if (!rawContent) {
    return null;
  }

  const planSeparator = rawContent.match(/^(?<content>.*?)下周计划[：:]\s*(?<plan>.+)$/u);
  if (planSeparator?.groups?.plan) {
    const contentPart = planSeparator.groups.content.trim();
    const planPart = planSeparator.groups.plan.trim();
    if (!contentPart) {
      return null;
    }
    return {
      content: contentPart,
      nextWeekPlan: planPart,
    };
  }

  return { content: rawContent };
};

const extractWeeklyReviewDeleteIntent = (text: string): boolean => {
  if (
    new RegExp(`^(?:把)?${WEEK_REVIEW_SCOPE_PATTERN}?的?周回顾(?:删了|删除掉|删除|删掉|移到回收站|放进回收站)$`, 'u').test(text)
  ) {
    return true;
  }

  return /^(?:删除|删掉)周回顾\s*(?:本周|这周)?$/u.test(text);
};

const extractPlanDateChange = (
  text: string,
  activeDate: string,
): { targetHint: string; planDate: string } | null => {
  // 日期捕获词族（包2 G3）：与 datePhraseLexicon 词表同源对齐——新增 前天/大后天/
  // 上周X/上上周X/这周X/M月D日/号/D号/N天后/元旦/跨年/周末族；长词在前防字面量
  // 包含误吞（大后天>后天、下下周>下周、上上周>上周、下周末/上上周末>周末）。
  const match = text.match(
    /^(?:把)?(?<target>.+?)(?:从(?:今天|今日|明天|明日|后天|昨天|昨晚|昨夜|(?:周|星期|礼拜)[一二三四五六日天]|\d{4}-\d{2}-\d{2}))?(?:改到|调整到|移到)\s*(?<date>今天|今日|明天|明日|大后天|后天|昨天|昨晚|昨夜|前天|下下(?:周|星期|礼拜)[一二三四五六日天]?|下(?:周|星期|礼拜)[一二三四五六日天]?|上上(?:周|星期|礼拜)[一二三四五六日天]|上(?:周|星期|礼拜)[一二三四五六日天]|(?:这|本)(?:周|星期|礼拜)[一二三四五六日天]|[0-9一二两三四五六七八九十]+天后|\d{4}年[0-9]{1,2}月[0-9]{1,2}[日号]|[0-9]{1,2}月[0-9]{1,2}[日号]|[0-9]{1,2}号|元旦|跨年|下周末|上上周末|上周末|这周末|本周末|(?:周|星期|礼拜)[一二三四五六日天]|周末|\d{4}-\d{2}-\d{2})$/u,
  );
  const targetHint = match?.groups?.target;
  const dateWord = match?.groups?.date;
  if (!targetHint || !dateWord) {
    return null;
  }

  const planDate = resolveDateWord(dateWord, activeDate);
  return planDate
    ? {
      targetHint: stripLeadingBa(targetHint),
      planDate,
    }
    : null;
};

// 「推/延 N 天」相对改期意图（MT05）：与词面日期改期（extractPlanDateChange）
// 互补——「往后推两天」没有词面日期，模型层看不到任务当前日期无法计算，由本地
// 以任务原日期为基准确定性换算。目标取 shift 词组之前的首段文本（剥离口语修饰），
// 唯一指认命中才产提案，歧义/无目标交回 capture 澄清链路。
const RELATIVE_SHIFT_DIR_PATTERN = '(?:提前|推迟|延后|顺延|往后推|往后延|往后挪|往后|后挪|推|延)';

const extractRelativeDateShift = (
  text: string,
): { targetHint: string; shift: number } | null => {
  const match = text.match(new RegExp(`${RELATIVE_SHIFT_DIR_PATTERN}\\s*([0-9一二两三四五六七八九十]+)\\s*天`, 'u'));
  if (!match) {
    return null;
  }
  const amount = parseChineseNumber(match[1]);
  if (amount === null || amount === 0) {
    return null;
  }
  const dir = match[0].match(new RegExp(RELATIVE_SHIFT_DIR_PATTERN, 'u'))?.[0] ?? '';
  if (!dir) {
    return null;
  }
  const shift = dir === '提前' ? -amount : amount;
  const head = text.slice(0, match.index ?? 0);
  const targetHint = (head.split(/[，,；;。]/).map((part) => part.trim()).filter(Boolean)[0] ?? '')
    .replace(/(?:写不完|做不完|赶不完|来不及|弄不完|搞不完|也一样|也是|同样|想|要|得|先)$/u, '')
    .trim();
  if (!targetHint) {
    return null;
  }
  return { targetHint: stripLeadingBa(targetHint), shift };
};

// 通用词眼弱信号歧义通道（JT09）：具体词眼零命中、但提示词与若干任务标题共享
// 停用名单词眼（如「作业」↔ 高数作业/数据库作业）时，按「多目标歧义」返回，
// 由确认类提案（confirm-by-hint）承接供用户挑选。命中数量必须 ≥2——通用词眼
// 恰好只碰到一个任务时（开题报告 → 实验报告）不构成把握，返回 null 绝不自动
// 指认；此通道产出的多目标解析也永远不会走唯一目标自动执行分支。
const resolveGenericAmbiguousTargets = (
  targetHint: string,
  tasks: Task[],
): TaskTargetResolution | null => {
  const normalizedHint = targetHint.trim().toLocaleLowerCase();
  if (!normalizedHint) {
    return null;
  }
  const genericKeywords = Array.from(new Set(
    normalizedHint
      .split(/[\s,，。！？!?:：;；、/\\|()[\]{}"'“”‘’<>《》]+/u)
      .flatMap((segment) => {
        const normalized = segment.trim();
        if (normalized.length < 2) {
          return [];
        }
        const fragments: string[] = [normalized];
        for (let index = 0; index < normalized.length - 1; index += 1) {
          fragments.push(normalized.slice(index, index + 2));
        }
        return fragments;
      })
      .filter((keyword) => isGenericTargetKeyword(keyword)),
  ));
  if (genericKeywords.length === 0) {
    return null;
  }
  const matching = tasks.filter((task) => genericKeywords.some(
    (keyword) => task.title.trim().toLocaleLowerCase().includes(keyword),
  ));
  if (matching.length < 2) {
    return null;
  }
  return {
    targetHint,
    targets: matching,
  };
};

const resolveTaskTargets = (
  targetHint: string,
  tasks: Task[],
): TaskTargetResolution | null => {
  const ranked = rankTaskUpdateTargets(
    {
      targetHint,
    },
    tasks,
  ).filter((item) => item.score >= MIN_TASK_UPDATE_TARGET_SCORE);

  const top = ranked[0];
  if (!top) {
    // 具体词眼零命中：通用词眼只在真歧义（≥2 个共享任务）时保留确认通道。
    return resolveGenericAmbiguousTargets(targetHint, tasks);
  }

  const targets = ranked
    .filter((item) => top.score - item.score <= AMBIGUOUS_SCORE_GAP)
    .map((item) => item.task);

  return {
    targetHint,
    targets,
  };
};

// 取消/撤销目标（A19）常带日期前缀（「明天的晨跑」）或口语后缀
// （「写日报的任务」）；定位任务前先剥掉这些装饰。
const stripCancelTargetDecorations = (target: string): string => stripLeadingBa(target)
  .replace(/^(?:明天|今天|后天|大后天|昨天|昨晚|下周[一二三四五六日天]?|下下周[一二三四五六日天]?|这周末|下周末|周[一二三四五六日天]|星期[一二三四五六日天])的?/u, '')
  .replace(/(?:这个|那个|这事儿|这件事|这事|的任务)$/u, '')
  .trim();

// 取消/撤销意图（A19）：任务状态机没有「已取消」态，取消语义映射为
// task.softDelete（移入回收站，高风险确认 + 可撤销），与 A25 删除提案同族。
// 尾部只放行极短口语尾巴（「，不写了」），避免吞复合句；「取消掉」的
// V+掉 补语（A31）由动词后的 (?:掉)? 放行，整句复合残留仍被守卫拦截。
const CANCEL_TAIL_PATTERN = '(?:吧)?(?:[，,、](?:不写了|不做了|算了|不干了|不用了|不想写了|不想做了))?$';

const extractTaskCancelIntent = (
  text: string,
): { targetHint: string } | null => {
  const baMatch = text.match(new RegExp(`^(?:帮我)?把(?<target>.+?)(?:取消|撤销)(?:掉)?${CANCEL_TAIL_PATTERN}$`, 'u'));
  if (baMatch?.groups?.target) {
    const target = stripCancelTargetDecorations(baMatch.groups.target);
    if (!target || containsCompoundResidue(target)) {
      return null;
    }
    return { targetHint: target };
  }

  const suffixMatch = text.match(new RegExp(`^(?:帮我)?(?<target>.+?)(?:取消|撤销)(?:掉)?${CANCEL_TAIL_PATTERN}$`, 'u'));
  if (suffixMatch?.groups?.target) {
    const target = stripCancelTargetDecorations(suffixMatch.groups.target);
    if (!target || containsCompoundResidue(target)) {
      return null;
    }
    return { targetHint: target };
  }

  const commandMatch = text.match(/^(?:取消|撤销)(?:一下|掉)?(?<target>.+)$/u);
  if (commandMatch?.groups?.target) {
    const target = stripCancelTargetDecorations(commandMatch.groups.target);
    if (!target || containsCompoundResidue(target)) {
      return null;
    }
    return { targetHint: target };
  }

  return null;
};

const buildTaskCancelProposal = (
  input: BuildAIActionProposalsFromUserTextInput,
  targetHint: string,
  index: number,
): AIActionProposal[] => {
  const resolution = resolveTaskTargets(targetHint, input.tasks);
  if (!resolution || resolution.targets.length !== 1) {
    return [];
  }

  const task = resolution.targets[0];
  // 已完成目标再「取消」没有实际变化：不产出提案（与 A27 已完成拦截同源），
  // 交给候选/澄清路径向用户说明。
  if (task.status === 'completed' || task.deletedAt) {
    return [];
  }

  const proposal: AIActionProposal = {
    id: createProposalId(input, index),
    sessionId: input.sessionId,
    messageId: input.messageId,
    toolName: 'task.softDelete',
    title: '取消任务',
    summary: `将「${task.title}」取消并移入回收站`,
    arguments: {
      taskId: task.id,
    },
    preview: {
      targetLabel: task.title,
      fieldChanges: [
        {
          field: 'deletedAt',
          label: '状态',
          before: '正常',
          after: '已取消（回收站）',
        },
      ],
      impactSummary: '任务取消后进入回收站语义（软删除），可通过撤销恢复',
    },
    riskLevel: 'high',
    executionMode: 'confirm',
    confidence: 0.9,
    targetRefs: [createTaskRef(task)],
    createdAt: input.nowIso,
    status: 'pending',
  };

  return [finalizeProposal(proposal)];
};

const createStatusPreview = (task: Task): AIActionPreview => ({
  targetLabel: task.title,
  fieldChanges: [
    {
      field: 'status',
      label: '状态',
      before: task.status,
      after: 'completed',
    },
  ],
  impactSummary: `将“${task.title}”标记为完成`,
});

const createPlanDatePreview = (
  task: Task | null,
  planDate: string,
  targetHint: string,
): AIActionPreview => ({
  targetLabel: task?.title ?? `多个可能任务：${targetHint}`,
  fieldChanges: [
    {
      field: 'planDate',
      label: '计划日期',
      before: task?.planDate ?? null,
      after: planDate,
    },
  ],
  impactSummary: task
    ? `将“${task.title}”的计划日期改为 ${planDate}`
    : `需要确认后将匹配任务的计划日期改为 ${planDate}`,
});

const finalizeProposal = (
  proposal: AIActionProposal,
  // M7（2026-10-28 高危速修）：默认撤销能力由执行器真实信号派生（此前恒 true，
  // 使「自动执行仅限可撤销」防线形同虚设）；显式传参仍可覆盖。
  undoAvailable: boolean = isAIActionToolUndoable(proposal.toolName),
  options: { forceConfirmReason?: string; activeDate?: string } = {},
): AIActionProposal => {
  const decision = decideAIActionExecutionMode(proposal, {
    undoAvailable,
    ...options,
  });
  return {
    ...proposal,
    riskLevel: decision.riskLevel,
    executionMode: decision.executionMode,
    status: decision.executionMode === 'blocked' ? 'blocked' : 'pending',
  };
};

const buildTaskStatusProposal = (
  input: BuildAIActionProposalsFromUserTextInput,
  targetHint: string,
  index: number,
): AIActionProposal[] => {
  const resolution = resolveTaskTargets(targetHint, input.tasks);
  if (!resolution || resolution.targets.length !== 1) {
    return [];
  }

  const task = resolution.targets[0];
  const proposal: AIActionProposal = {
    id: createProposalId(input, index),
    sessionId: input.sessionId,
    messageId: input.messageId,
    toolName: 'task.markStatus',
    title: '标记任务完成',
    summary: `将“${task.title}”标记为完成`,
    arguments: {
      taskId: task.id,
      status: 'completed',
    },
    preview: createStatusPreview(task),
    riskLevel: 'low',
    executionMode: 'confirm',
    confidence: 0.92,
    targetRefs: [createTaskRef(task)],
    createdAt: input.nowIso,
    status: 'pending',
  };

  return [finalizeProposal(proposal)];
};

const buildTaskPlanDateProposal = (
  input: BuildAIActionProposalsFromUserTextInput,
  change: { targetHint: string; planDate: string },
  index: number,
): AIActionProposal[] => {
  const resolution = resolveTaskTargets(change.targetHint, input.tasks);
  if (!resolution) {
    return [];
  }

  const isUnique = resolution.targets.length === 1;
  const task = isUnique ? resolution.targets[0] : null;
  // 包2 G5 逾期感知：目标任务原计划日期已过去时在摘要中如实说明（用户改期
  // 前能看到「该任务其实已经过期」；风险裁决仍由 decideAIActionExecutionMode 统一管）。
  const taskEffectiveDate = (task?.planDate?.trim() || task?.startDate?.trim() || '');
  const isTaskOverdue = Boolean(
    isUnique
    && taskEffectiveDate
    && /^\d{4}-\d{2}-\d{2}$/u.test(taskEffectiveDate)
    && /^\d{4}-\d{2}-\d{2}$/u.test(input.activeDate)
    && taskEffectiveDate < input.activeDate,
  );
  const overdueSuffix = isTaskOverdue ? `（该任务原计划 ${taskEffectiveDate} 已过期）` : '';
  const proposal: AIActionProposal = {
    id: createProposalId(input, index),
    sessionId: input.sessionId,
    messageId: input.messageId,
    toolName: 'task.updateFields',
    title: '调整任务日期',
    summary: isUnique
      ? `将“${task?.title}”改到 ${change.planDate}${overdueSuffix}`
      : `需要确认要修改哪个“${change.targetHint}”任务`,
    arguments: isUnique
      ? {
        taskId: task?.id,
        changes: {
          planDate: change.planDate,
        },
      }
      : {
        targetHint: change.targetHint,
        changes: {
          planDate: change.planDate,
        },
      },
    preview: createPlanDatePreview(task, change.planDate, change.targetHint),
    riskLevel: 'low',
    executionMode: 'confirm',
    confidence: isUnique ? 0.92 : 0.78,
    targetRefs: resolution.targets.map(createTaskRef),
    createdAt: input.nowIso,
    status: 'pending',
  };

  // 包2 G4：改期提案经风险裁决时携带日期锚点——目标日期在过去时由裁决层
  // 升级为 confirm（不得静默自动执行）。
  return [finalizeProposal(proposal, undefined, { activeDate: input.activeDate })];
};

const buildTaskCreateProposal = (
  input: BuildAIActionProposalsFromUserTextInput,
  title: string,
  index: number,
): AIActionProposal[] => {
  const proposal: AIActionProposal = {
    id: createProposalId(input, index),
    sessionId: input.sessionId,
    messageId: input.messageId,
    toolName: 'task.create',
    title: '新建任务',
    summary: `新建任务「${title}」，计划日期 ${input.activeDate}`,
    arguments: {
      title,
    },
    preview: {
      targetLabel: title,
      fieldChanges: [
        {
          field: 'title',
          label: '任务标题',
          before: null,
          after: title,
        },
        {
          field: 'planDate',
          label: '计划日期',
          before: null,
          after: input.activeDate,
        },
      ],
      impactSummary: '在任务管理中新建一条任务，可通过撤销移入回收站',
    },
    riskLevel: 'low',
    executionMode: 'confirm',
    confidence: 0.9,
    targetRefs: [
      {
        sourceType: 'task',
        sourceId: `new-task:${title}`,
        label: title,
        date: input.activeDate,
      },
    ],
    createdAt: input.nowIso,
    status: 'pending',
  };

  return [finalizeProposal(proposal)];
};

const buildTaskSoftDeleteProposal = (
  input: BuildAIActionProposalsFromUserTextInput,
  targetHint: string,
  index: number,
): AIActionProposal[] => {
  // 删除是高风险动作：除唯一目标外，还要求提示词与任务标题有真实关键词命中
  // （评分器会给未完成任务 +15 保底分，弱相关目标不能进入删除提案）。
  const ranked = rankTaskUpdateTargets({ targetHint }, input.tasks)
    .filter((item) => item.score >= MIN_SOFT_DELETE_TARGET_SCORE);
  if (ranked.length === 0) {
    return [];
  }

  const topScore = ranked[0].score;
  const targets = ranked
    .filter((item) => topScore - item.score <= AMBIGUOUS_SCORE_GAP)
    .map((item) => item.task);
  if (targets.length !== 1) {
    return [];
  }

  const task = targets[0];
  const proposal: AIActionProposal = {
    id: createProposalId(input, index),
    sessionId: input.sessionId,
    messageId: input.messageId,
    toolName: 'task.softDelete',
    title: '删除任务',
    summary: `将“${task.title}”移入回收站`,
    arguments: {
      taskId: task.id,
    },
    preview: {
      targetLabel: task.title,
      fieldChanges: [
        {
          field: 'deletedAt',
          label: '状态',
          before: '正常',
          after: '回收站',
        },
      ],
      impactSummary: '任务进入回收站语义（软删除），可通过撤销恢复',
    },
    riskLevel: 'high',
    executionMode: 'confirm',
    confidence: 0.9,
    targetRefs: [createTaskRef(task)],
    createdAt: input.nowIso,
    status: 'pending',
  };

  return [finalizeProposal(proposal)];
};

const buildSleepUpsertProposal = (
  input: BuildAIActionProposalsFromUserTextInput,
  intent: { date?: string; bedtime: string; wakeTime: string },
  index: number,
): AIActionProposal[] => {
  const proposal: AIActionProposal = {
    id: createProposalId(input, index),
    sessionId: input.sessionId,
    messageId: input.messageId,
    toolName: 'sleep.upsert',
    title: '记录睡眠',
    summary: `记录 ${intent.date} 的睡眠 ${intent.bedtime} - ${intent.wakeTime}`,
    arguments: {
      date: intent.date,
      bedtime: intent.bedtime,
      wakeTime: intent.wakeTime,
    },
    preview: {
      targetLabel: `睡眠记录 ${intent.date}`,
      fieldChanges: [
        { field: 'bedTime', label: '入睡时间', before: null, after: intent.bedtime },
        { field: 'wakeTime', label: '起床时间', before: null, after: intent.wakeTime },
      ],
      impactSummary: '写入或覆盖该日期的睡眠记录，可通过撤销恢复',
    },
    riskLevel: 'low',
    executionMode: 'confirm',
    confidence: 0.9,
    targetRefs: [
      {
        sourceType: 'wellness',
        sourceId: `sleep:${intent.date}`,
        label: `睡眠记录 ${intent.date}`,
        date: intent.date,
      },
    ],
    createdAt: input.nowIso,
    status: 'pending',
  };

  return [finalizeProposal(proposal)];
};

const buildSleepSoftDeleteProposal = (
  input: BuildAIActionProposalsFromUserTextInput,
  date: string,
  record: SleepRecord,
  index: number,
): AIActionProposal[] => {
  const proposal: AIActionProposal = {
    id: createProposalId(input, index),
    sessionId: input.sessionId,
    messageId: input.messageId,
    toolName: 'sleep.softDelete',
    title: '删除睡眠记录',
    summary: `删除 ${date} 的睡眠记录（${record.bedTime} - ${record.wakeTime}）`,
    arguments: {
      recordId: record.id,
      date,
    },
    preview: {
      targetLabel: `睡眠记录 ${date}`,
      fieldChanges: [
        { field: 'deletedAt', label: '状态', before: '正常', after: '回收站' },
      ],
      impactSummary: '睡眠记录进入回收站语义（软删除），可通过撤销恢复',
    },
    riskLevel: 'high',
    executionMode: 'confirm',
    confidence: 0.9,
    targetRefs: [
      {
        sourceType: 'wellness',
        sourceId: record.id,
        label: `睡眠记录 ${date}`,
        date,
      },
    ],
    createdAt: input.nowIso,
    status: 'pending',
  };

  return [finalizeProposal(proposal)];
};

const buildDietCreateProposal = (
  input: BuildAIActionProposalsFromUserTextInput,
  intent: { mealType?: AIAssistantDietCandidate['mealType']; name: string },
  index: number,
): AIActionProposal[] => {
  const proposal: AIActionProposal = {
    id: createProposalId(input, index),
    sessionId: input.sessionId,
    messageId: input.messageId,
    toolName: 'diet.create',
    title: '记录饮食',
    summary: `记录饮食「${intent.name}」到 ${input.activeDate}`,
    arguments: {
      date: input.activeDate,
      ...(intent.mealType ? { mealType: intent.mealType } : {}),
      name: intent.name,
    },
    preview: {
      targetLabel: `饮食记录 ${input.activeDate}`,
      fieldChanges: [
        { field: 'name', label: '饮食名称', before: null, after: intent.name },
        ...(intent.mealType
          ? [{ field: 'mealType', label: '餐次', before: null, after: intent.mealType }]
          : []),
      ],
      impactSummary: '新增一条饮食记录，可通过撤销移入回收站',
    },
    riskLevel: 'low',
    executionMode: 'confirm',
    confidence: 0.9,
    targetRefs: [
      {
        sourceType: 'wellness',
        sourceId: `diet:new:${intent.name}`,
        label: intent.name,
        date: input.activeDate,
      },
    ],
    createdAt: input.nowIso,
    status: 'pending',
  };

  return [finalizeProposal(proposal)];
};

const buildDietSoftDeleteProposal = (
  input: BuildAIActionProposalsFromUserTextInput,
  record: DietRecord,
  index: number,
): AIActionProposal[] => {
  const proposal: AIActionProposal = {
    id: createProposalId(input, index),
    sessionId: input.sessionId,
    messageId: input.messageId,
    toolName: 'diet.softDelete',
    title: '删除饮食记录',
    summary: `删除 ${record.date} ${record.time} 的饮食记录「${record.name}」`,
    arguments: {
      recordId: record.id,
    },
    preview: {
      targetLabel: `饮食记录 ${record.date} ${record.time}`,
      fieldChanges: [
        { field: 'deletedAt', label: '状态', before: '正常', after: '回收站' },
      ],
      impactSummary: '饮食记录进入回收站语义（软删除），可通过撤销恢复',
    },
    riskLevel: 'high',
    executionMode: 'confirm',
    confidence: 0.9,
    targetRefs: [
      {
        sourceType: 'wellness',
        sourceId: record.id,
        label: record.name,
        date: record.date,
      },
    ],
    createdAt: input.nowIso,
    status: 'pending',
  };

  return [finalizeProposal(proposal)];
};

const buildWaterSetAmountProposal = (
  input: BuildAIActionProposalsFromUserTextInput,
  amount: number,
  index: number,
): AIActionProposal[] => {
  const proposal: AIActionProposal = {
    id: createProposalId(input, index),
    sessionId: input.sessionId,
    messageId: input.messageId,
    toolName: 'water.setAmount',
    title: '记录饮水',
    summary: `记录 ${input.activeDate} 饮水 ${amount}ml`,
    arguments: {
      date: input.activeDate,
      amount,
    },
    preview: {
      targetLabel: `饮水记录 ${input.activeDate}`,
      fieldChanges: [
        { field: 'amount', label: '饮水量', before: null, after: `${amount}ml` },
      ],
      impactSummary: '新增一条饮水记录，可通过撤销移入回收站',
    },
    riskLevel: 'low',
    executionMode: 'confirm',
    confidence: 0.9,
    targetRefs: [
      {
        sourceType: 'wellness',
        sourceId: `water:${input.activeDate}`,
        label: `饮水记录 ${input.activeDate}`,
        date: input.activeDate,
      },
    ],
    createdAt: input.nowIso,
    status: 'pending',
  };

  return [finalizeProposal(proposal)];
};

const buildWaterSoftDeleteProposal = (
  input: BuildAIActionProposalsFromUserTextInput,
  date: string,
  intakeId: string,
  amount: number,
  index: number,
): AIActionProposal[] => {
  const proposal: AIActionProposal = {
    id: createProposalId(input, index),
    sessionId: input.sessionId,
    messageId: input.messageId,
    toolName: 'water.softDeleteIntake',
    title: '删除饮水记录',
    summary: `删除 ${date} 的饮水记录（${amount}ml）`,
    arguments: {
      date,
      intakeId,
    },
    preview: {
      targetLabel: `饮水记录 ${date}`,
      fieldChanges: [
        { field: 'deletedAt', label: '状态', before: '正常', after: '回收站' },
      ],
      impactSummary: '饮水记录进入回收站语义（软删除），可通过撤销恢复',
    },
    riskLevel: 'high',
    executionMode: 'confirm',
    confidence: 0.9,
    targetRefs: [
      {
        sourceType: 'wellness',
        sourceId: intakeId,
        label: `饮水记录 ${date}`,
        date,
      },
    ],
    createdAt: input.nowIso,
    status: 'pending',
  };

  return [finalizeProposal(proposal)];
};

const extractAppendText = (
  text: string,
  phrases: string[],
): string | null => {
  const phrase = phrases.find((item) => text.includes(item));
  if (!phrase) {
    return null;
  }

  const [before] = text.split(phrase);
  const appendText = stripLeadingBa(before ?? '');
  return appendText.length > 0 ? appendText : null;
};

const buildDailySummaryAppendProposal = (
  input: BuildAIActionProposalsFromUserTextInput,
  appendText: string,
  index: number,
): AIActionProposal[] => {
  const proposal: AIActionProposal = {
    id: createProposalId(input, index),
    sessionId: input.sessionId,
    messageId: input.messageId,
    toolName: 'journal.appendDailySummary',
    title: '追加今日总结',
    summary: `追加到 ${input.activeDate} 的今日总结`,
    arguments: {
      date: input.activeDate,
      appendText,
    },
    preview: {
      targetLabel: `今日总结 ${input.activeDate}`,
      fieldChanges: [
        {
          field: 'appendText',
          label: '追加内容',
          before: null,
          after: appendText,
        },
      ],
      impactSummary: '在今日总结末尾追加文本',
    },
    riskLevel: 'low',
    executionMode: 'confirm',
    confidence: 0.9,
    targetRefs: [
      {
        sourceType: 'journal',
        sourceId: input.activeDate,
        label: `今日总结 ${input.activeDate}`,
        date: input.activeDate,
      },
    ],
    createdAt: input.nowIso,
    status: 'pending',
  };

  return [finalizeProposal(proposal)];
};

const buildWeeklyReviewAppendProposal = (
  input: BuildAIActionProposalsFromUserTextInput,
  appendText: string,
  index: number,
): AIActionProposal[] => {
  const weekStartDate = input.weekRange?.start ?? getWeekStartDate(input.activeDate);
  const proposal: AIActionProposal = {
    id: createProposalId(input, index),
    sessionId: input.sessionId,
    messageId: input.messageId,
    toolName: 'weeklyReview.append',
    title: '追加周回顾',
    summary: `追加到 ${weekStartDate} 的周回顾`,
    arguments: {
      weekStartDate,
      appendText,
    },
    preview: {
      targetLabel: `周回顾 ${weekStartDate}`,
      fieldChanges: [
        {
          field: 'appendText',
          label: '追加内容',
          before: null,
          after: appendText,
        },
      ],
      impactSummary: '在周回顾末尾追加文本',
    },
    riskLevel: 'low',
    executionMode: 'confirm',
    confidence: 0.9,
    targetRefs: [
      {
        sourceType: 'weeklyReview',
        sourceId: weekStartDate,
        label: `周回顾 ${weekStartDate}`,
        date: weekStartDate,
      },
    ],
    createdAt: input.nowIso,
    status: 'pending',
  };

  return [finalizeProposal(proposal)];
};

const resolveHabitTargets = (
  title: string,
  habits: Habit[],
): Habit[] => {
  const normalized = title.trim().toLocaleLowerCase();
  if (!normalized) {
    return [];
  }

  const activeHabits = habits.filter((habit) => !habit.deletedAt && !habit.archived);
  const exact = activeHabits.filter(
    (habit) => habit.title.trim().toLocaleLowerCase() === normalized,
  );
  if (exact.length > 0) {
    return exact;
  }

  const partial = activeHabits.filter((habit) => {
    const habitTitle = habit.title.trim().toLocaleLowerCase();
    return habitTitle.includes(normalized) || normalized.includes(habitTitle);
  });
  return partial;
};

const buildHabitCheckInProposal = (
  input: BuildAIActionProposalsFromUserTextInput,
  intent: { title: string; value?: number },
  habit: Habit,
  index: number,
): AIActionProposal[] => {
  const hasExplicitValue = intent.value !== undefined
    && Number.isFinite(intent.value)
    && intent.value > 0;
  // R28 收口：带明确数值的打卡不再走「提案-执行」双轨写库，返回空提案交由
  // capture 链路产出 habitRecordCandidates 候选卡经用户确认（单一确认心智）。
  if (hasExplicitValue) {
    return [];
  }
  // 单位制习惯（unit 非空且非「次」）缺数值时不再默认 1 自动写库（R28）：
  // 生成 value 缺省提案并强制 confirm，把静默写库变成用户确认。
  const isUnitBasedHabit = habit.unit.trim().length > 0 && habit.unit.trim() !== '次';
  const missingValue = isUnitBasedHabit;
  const value = isUnitBasedHabit ? undefined : 1;
  const valueLabel = '未识别，待确认';
  const proposal: AIActionProposal = {
    id: createProposalId(input, index),
    sessionId: input.sessionId,
    messageId: input.messageId,
    toolName: 'habit.checkIn',
    title: '习惯打卡',
    summary: missingValue
      ? `为习惯「${habit.title}」打卡（${input.activeDate}，未识别到数值，请确认）`
      : `为习惯「${habit.title}」打卡（${input.activeDate}，${value}${habit.unit}）`,
    arguments: {
      habitId: habit.id,
      date: input.activeDate,
      ...(value !== undefined ? { value } : {}),
    },
    preview: {
      targetLabel: habit.title,
      fieldChanges: [
        { field: 'value', label: '打卡数值', before: null, after: valueLabel },
      ],
      impactSummary: '写入或更新今日习惯打卡，可通过撤销恢复',
    },
    riskLevel: 'low',
    executionMode: 'confirm',
    confidence: 0.9,
    targetRefs: [
      {
        sourceType: 'habit',
        sourceId: habit.id,
        label: habit.title,
        date: input.activeDate,
      },
    ],
    createdAt: input.nowIso,
    status: 'pending',
  };

  return [finalizeProposal(proposal, true, missingValue
    ? { forceConfirmReason: '未识别到打卡数值，需要用户确认' }
    : {})];
};

const buildHabitCreateProposal = (
  input: BuildAIActionProposalsFromUserTextInput,
  intent: { frequency: { type: 'daily' | 'weekly' | 'monthly' }; title: string },
  index: number,
): AIActionProposal[] => {
  const proposal: AIActionProposal = {
    id: createProposalId(input, index),
    sessionId: input.sessionId,
    messageId: input.messageId,
    toolName: 'habit.create',
    title: '新建习惯',
    summary: `新建习惯「${intent.title}」（每日 1 次）`,
    arguments: {
      title: intent.title,
      goal: 1,
      unit: '次',
    },
    preview: {
      targetLabel: intent.title,
      fieldChanges: [
        { field: 'title', label: '习惯名称', before: null, after: intent.title },
        { field: 'frequency', label: '频率', before: null, after: '每天' },
      ],
      impactSummary: '新建一个每日打卡习惯，可通过撤销归档',
    },
    riskLevel: 'low',
    executionMode: 'confirm',
    confidence: 0.85,
    targetRefs: [
      {
        sourceType: 'habit',
        sourceId: `new-habit:${intent.title}`,
        label: intent.title,
        date: input.activeDate,
      },
    ],
    createdAt: input.nowIso,
    status: 'pending',
  };

  return [finalizeProposal(proposal)];
};

const buildHabitArchiveProposal = (
  input: BuildAIActionProposalsFromUserTextInput,
  habit: Habit,
  index: number,
): AIActionProposal[] => {
  const proposal: AIActionProposal = {
    id: createProposalId(input, index),
    sessionId: input.sessionId,
    messageId: input.messageId,
    toolName: 'habit.archive',
    title: '归档习惯',
    summary: `归档习惯「${habit.title}」`,
    arguments: {
      habitId: habit.id,
    },
    preview: {
      targetLabel: habit.title,
      fieldChanges: [
        { field: 'archived', label: '状态', before: '进行中', after: '已归档' },
      ],
      impactSummary: '习惯进入归档态（保留历史），可通过撤销恢复',
    },
    riskLevel: 'high',
    executionMode: 'confirm',
    confidence: 0.9,
    targetRefs: [
      {
        sourceType: 'habit',
        sourceId: habit.id,
        label: habit.title,
        date: input.activeDate,
      },
    ],
    createdAt: input.nowIso,
    status: 'pending',
  };

  return [finalizeProposal(proposal)];
};

const buildFocusLogCreateProposal = (
  input: BuildAIActionProposalsFromUserTextInput,
  intent: { date: string; startTime: string; endTime: string; tag?: string },
  index: number,
): AIActionProposal[] => {
  const proposal: AIActionProposal = {
    id: createProposalId(input, index),
    sessionId: input.sessionId,
    messageId: input.messageId,
    toolName: 'focusLog.create',
    title: '补记专注',
    summary: `补记 ${intent.date} ${intent.startTime}-${intent.endTime} 的专注${intent.tag ? `（${intent.tag}）` : ''}`,
    arguments: {
      date: intent.date,
      startTime: intent.startTime,
      endTime: intent.endTime,
      ...(intent.tag ? { tag: intent.tag } : {}),
    },
    preview: {
      targetLabel: `专注记录 ${intent.date}`,
      fieldChanges: [
        { field: 'startTime', label: '开始时间', before: null, after: intent.startTime },
        { field: 'endTime', label: '结束时间', before: null, after: intent.endTime },
      ],
      impactSummary: '写入专注补记并重算统计，可通过撤销恢复',
    },
    riskLevel: 'low',
    executionMode: 'confirm',
    confidence: 0.9,
    targetRefs: [
      {
        sourceType: 'focus',
        sourceId: `focus:${intent.date}:${intent.startTime}`,
        label: intent.tag || '专注补记',
        date: intent.date,
      },
    ],
    createdAt: input.nowIso,
    status: 'pending',
  };

  return [finalizeProposal(proposal)];
};

const buildFocusLogDeleteProposal = (
  input: BuildAIActionProposalsFromUserTextInput,
  date: string,
  log: FocusLog,
  index: number,
): AIActionProposal[] => {
  const proposal: AIActionProposal = {
    id: createProposalId(input, index),
    sessionId: input.sessionId,
    messageId: input.messageId,
    toolName: 'focusLog.delete',
    title: '删除专注记录',
    summary: `删除 ${date} ${log.startTime}-${log.endTime} 的专注记录（${log.tag}）`,
    arguments: {
      date,
      recordId: log.id,
    },
    preview: {
      targetLabel: `专注记录 ${date}`,
      fieldChanges: [
        { field: 'deletedAt', label: '状态', before: '正常', after: '回收站' },
      ],
      impactSummary: '专注记录进入回收站语义（软删除）并重算统计，可通过撤销恢复',
    },
    riskLevel: 'high',
    executionMode: 'confirm',
    confidence: 0.9,
    targetRefs: [
      {
        sourceType: 'focus',
        sourceId: log.id,
        label: log.tag,
        date,
      },
    ],
    createdAt: input.nowIso,
    status: 'pending',
  };

  return [finalizeProposal(proposal)];
};

const buildJournalReplaceDayProposal = (
  input: BuildAIActionProposalsFromUserTextInput,
  intent: { date: string; content: string },
  index: number,
): AIActionProposal[] => {
  const previousJournal = input.journals?.[intent.date];
  const proposal: AIActionProposal = {
    id: createProposalId(input, index),
    sessionId: input.sessionId,
    messageId: input.messageId,
    toolName: 'journal.replaceDay',
    title: '覆写今日总结',
    summary: `用新内容覆写 ${intent.date} 的今日总结`,
    arguments: {
      date: intent.date,
      content: intent.content,
    },
    preview: {
      targetLabel: `今日总结 ${intent.date}`,
      fieldChanges: [
        {
          field: 'lifeLog',
          label: '总结正文',
          before: previousJournal?.lifeLog?.trim() || null,
          after: intent.content,
        },
      ],
      impactSummary: '整日总结正文将被替换（保留日记库可见性设置），可通过撤销恢复',
    },
    riskLevel: 'high',
    executionMode: 'confirm',
    confidence: 0.9,
    targetRefs: [
      {
        sourceType: 'journal',
        sourceId: intent.date,
        label: `今日总结 ${intent.date}`,
        date: intent.date,
      },
    ],
    createdAt: input.nowIso,
    status: 'pending',
  };

  return [finalizeProposal(proposal)];
};

const buildWeeklyReviewReplaceProposal = (
  input: BuildAIActionProposalsFromUserTextInput,
  intent: { content: string; nextWeekPlan?: string },
  index: number,
): AIActionProposal[] => {
  const weekStartDate = input.weekRange?.start ?? getWeekStartDate(input.activeDate);
  const previousReview = (input.weeklyReviews ?? []).find((review) => (
    !review.deletedAt
    && review.startDate === weekStartDate
  ));
  const proposal: AIActionProposal = {
    id: createProposalId(input, index),
    sessionId: input.sessionId,
    messageId: input.messageId,
    toolName: 'weeklyReview.replace',
    title: '覆写周回顾',
    summary: `用新内容覆写 ${weekStartDate} 的周回顾`,
    arguments: {
      content: intent.content,
      ...(intent.nextWeekPlan ? { nextWeekPlan: intent.nextWeekPlan } : {}),
    },
    preview: {
      targetLabel: `周回顾 ${weekStartDate}`,
      fieldChanges: [
        {
          field: 'content',
          label: '周回顾正文',
          before: previousReview?.content?.trim() || null,
          after: intent.content,
        },
      ],
      impactSummary: '本周周回顾正文将被替换，可通过撤销恢复',
    },
    riskLevel: 'high',
    executionMode: 'confirm',
    confidence: 0.9,
    targetRefs: [
      {
        sourceType: 'weeklyReview',
        sourceId: weekStartDate,
        label: `周回顾 ${weekStartDate}`,
        date: weekStartDate,
      },
    ],
    createdAt: input.nowIso,
    status: 'pending',
  };

  return [finalizeProposal(proposal)];
};

const buildWeeklyReviewSoftDeleteProposal = (
  input: BuildAIActionProposalsFromUserTextInput,
  index: number,
): AIActionProposal[] => {
  const weekStartDate = input.weekRange?.start ?? getWeekStartDate(input.activeDate);
  const review = (input.weeklyReviews ?? []).find((item) => (
    !item.deletedAt && item.startDate === weekStartDate
  ));
  if (!review) {
    return [];
  }

  const proposal: AIActionProposal = {
    id: createProposalId(input, index),
    sessionId: input.sessionId,
    messageId: input.messageId,
    toolName: 'weeklyReview.softDelete',
    title: '删除周回顾',
    summary: `删除 ${weekStartDate} 的周回顾`,
    arguments: {
      recordId: review.id,
    },
    preview: {
      targetLabel: `周回顾 ${weekStartDate}`,
      fieldChanges: [
        { field: 'deletedAt', label: '状态', before: '正常', after: '回收站' },
      ],
      impactSummary: '周回顾进入回收站语义（软删除），可通过撤销恢复',
    },
    riskLevel: 'high',
    executionMode: 'confirm',
    confidence: 0.9,
    targetRefs: [
      {
        sourceType: 'weeklyReview',
        sourceId: review.id,
        label: `周回顾 ${weekStartDate}`,
        date: weekStartDate,
      },
    ],
    createdAt: input.nowIso,
    status: 'pending',
  };

  return [finalizeProposal(proposal)];
};

const buildCountdownUpsertProposal = (
  input: BuildAIActionProposalsFromUserTextInput,
  intent: { title: string; targetDate: string },
  index: number,
): AIActionProposal[] => {
  const proposal: AIActionProposal = {
    id: createProposalId(input, index),
    sessionId: input.sessionId,
    messageId: input.messageId,
    toolName: 'countdown.upsert',
    title: '新建倒计时',
    summary: `新建倒计时「${intent.title}」，目标日 ${intent.targetDate}`,
    arguments: {
      title: intent.title,
      targetDate: intent.targetDate,
    },
    preview: {
      targetLabel: intent.title,
      fieldChanges: [
        { field: 'title', label: '倒计时名称', before: null, after: intent.title },
        { field: 'targetDate', label: '目标日期', before: null, after: intent.targetDate },
      ],
      impactSummary: '新增一条倒计时，可通过撤销移除',
    },
    riskLevel: 'low',
    executionMode: 'confirm',
    confidence: 0.9,
    targetRefs: [
      {
        sourceType: 'countdown',
        sourceId: `countdown:new:${intent.title}`,
        label: intent.title,
        date: intent.targetDate,
      },
    ],
    createdAt: input.nowIso,
    status: 'pending',
  };

  return [finalizeProposal(proposal)];
};

const buildSemesterUpsertProposal = (
  input: BuildAIActionProposalsFromUserTextInput,
  intent: { name: string; startDate: string; totalWeeks: number },
  index: number,
): AIActionProposal[] => {
  const proposal: AIActionProposal = {
    id: createProposalId(input, index),
    sessionId: input.sessionId,
    messageId: input.messageId,
    toolName: 'semester.upsert',
    title: '设置学期',
    summary: `设置学期「${intent.name}」（${intent.startDate} 起，${intent.totalWeeks} 周）`,
    arguments: {
      name: intent.name,
      startDate: intent.startDate,
      totalWeeks: intent.totalWeeks,
    },
    preview: {
      targetLabel: intent.name,
      fieldChanges: [
        { field: 'name', label: '学期名称', before: null, after: intent.name },
        { field: 'startDate', label: '开始日期', before: null, after: intent.startDate },
        { field: 'totalWeeks', label: '总周数', before: null, after: `${intent.totalWeeks}` },
      ],
      impactSummary: '学期会设为当前学期并影响周课表联动，需确认后执行，可通过撤销恢复',
    },
    riskLevel: 'high',
    executionMode: 'confirm',
    confidence: 0.9,
    targetRefs: [
      {
        sourceType: 'semester',
        sourceId: `semester:new:${intent.name}`,
        label: intent.name,
        date: intent.startDate,
      },
    ],
    createdAt: input.nowIso,
    status: 'pending',
  };

  return [finalizeProposal(proposal)];
};

// H4：课表槽位列表的人类可读摘要（新旧对比用）；空表返回 null（与字段缺失同示）。
const formatCourseSchedulePreview = (
  schedule: Array<{ dayOfWeek: number; startTime: string; endTime: string }> | undefined,
): string | null => {
  if (!schedule || schedule.length === 0) {
    return null;
  }
  return schedule
    .map((slot) => `周${'一二三四五六日'[slot.dayOfWeek - 1] ?? slot.dayOfWeek} ${slot.startTime}-${slot.endTime}`)
    .join('；');
};

const buildCourseUpsertProposal = (
  input: BuildAIActionProposalsFromUserTextInput,
  intent: {
    name: string;
    schedule: { dayOfWeek: number; startTime: string; endTime: string };
    location?: string;
  },
  index: number,
): AIActionProposal[] => {
  const existing = (input.courses ?? []).find(
    (course) => !course.deletedAt && course.name.trim() === intent.name.trim(),
  );
  const dayLabel = `周${'一二三四五六日'[intent.schedule.dayOfWeek - 1] ?? intent.schedule.dayOfWeek}`;
  const proposal: AIActionProposal = {
    id: createProposalId(input, index),
    sessionId: input.sessionId,
    messageId: input.messageId,
    toolName: 'course.upsert',
    title: existing ? '更新课程' : '新建课程',
    summary: existing
      ? `更新课程「${intent.name}」的上课时间（${dayLabel} ${intent.schedule.startTime}-${intent.schedule.endTime}）`
      : `新建课程「${intent.name}」（${dayLabel} ${intent.schedule.startTime}-${intent.schedule.endTime}）`,
    arguments: {
      ...(existing ? { courseId: existing.id } : {}),
      name: intent.name,
      schedule: [intent.schedule],
      ...(intent.location ? { location: intent.location } : {}),
    },
    preview: {
      targetLabel: intent.name,
      fieldChanges: [
        { field: 'name', label: '课程名称', before: existing?.name ?? null, after: intent.name },
        {
          // H4：课表整体替换升确认时展示新旧完整对比（全部槽位），此前只展示
          // 首槽摘要，多槽课表被整组替换时用户看不到将丢失哪些时段。
          field: 'schedule',
          label: '上课时间',
          before: formatCourseSchedulePreview(existing?.schedule),
          after: formatCourseSchedulePreview([intent.schedule]),
        },
      ],
      impactSummary: existing
        ? '整体替换该课程的上课时间（可撤销恢复），请对照新旧课表确认'
        : '写入课程并挂到当前学期，可通过撤销恢复',
    },
    riskLevel: 'low',
    executionMode: 'confirm',
    confidence: 0.9,
    targetRefs: [
      {
        sourceType: 'course',
        sourceId: existing?.id ?? `course:new:${intent.name}`,
        label: intent.name,
        date: input.activeDate,
      },
    ],
    createdAt: input.nowIso,
    status: 'pending',
  };

  return [finalizeProposal(proposal)];
};

const buildCourseSoftDeleteProposal = (
  input: BuildAIActionProposalsFromUserTextInput,
  course: Course,
  index: number,
): AIActionProposal[] => {
  const proposal: AIActionProposal = {
    id: createProposalId(input, index),
    sessionId: input.sessionId,
    messageId: input.messageId,
    toolName: 'course.softDelete',
    title: '删除课程',
    summary: `删除课程「${course.name}」`,
    arguments: {
      courseId: course.id,
    },
    preview: {
      targetLabel: course.name,
      fieldChanges: [
        { field: 'deletedAt', label: '状态', before: '正常', after: '回收站' },
      ],
      impactSummary: '课程进入回收站语义（软删除），可通过撤销恢复',
    },
    riskLevel: 'high',
    executionMode: 'confirm',
    confidence: 0.9,
    targetRefs: [
      {
        sourceType: 'course',
        sourceId: course.id,
        label: course.name,
        date: input.activeDate,
      },
    ],
    createdAt: input.nowIso,
    status: 'pending',
  };

  return [finalizeProposal(proposal)];
};

const buildCourseRescheduleProposal = (
  input: BuildAIActionProposalsFromUserTextInput,
  intent: CourseRescheduleIntent,
  index: number,
): AIActionProposal[] => {
  const course = (input.courses ?? []).find((item) => !item.deletedAt && (
    item.name.trim() === intent.name
      || item.name.trim() === `${intent.name}课`
      || item.name.trim().includes(intent.name)
  ));
  if (!course) {
    return [];
  }

  const schedules = course.schedule ?? [];
  const matching = schedules.filter(
    (slot) => intent.fromDow === undefined || slot.dayOfWeek === intent.fromDow,
  );
  if (matching.length === 0) {
    return [];
  }

  const nextSchedule = schedules.map((slot) => {
    const base = {
      dayOfWeek: matching.includes(slot) ? intent.toDow : slot.dayOfWeek,
      startTime: slot.startTime,
      endTime: slot.endTime,
      ...(slot.location ? { location: slot.location } : {}),
    };
    return base;
  });
  const fromLabel = intent.fromDow !== undefined
    ? (WEEKDAY_LABEL_BY_DOW[intent.fromDow] ?? '')
    : '';
  const toLabel = WEEKDAY_LABEL_BY_DOW[intent.toDow] ?? '';
  const proposal: AIActionProposal = {
    id: createProposalId(input, index),
    sessionId: input.sessionId,
    messageId: input.messageId,
    toolName: 'course.upsert',
    title: '调整课程时间',
    summary: `将「${course.name}」${fromLabel ? `${fromLabel}的` : ''}课程调整到${toLabel}（${matching[0].startTime}-${matching[0].endTime}，时间保留）`,
    arguments: {
      courseId: course.id,
      name: course.name,
      schedule: nextSchedule,
    },
    preview: {
      targetLabel: course.name,
      fieldChanges: [
        // H4（2026-10-28）：schedule 显式提供是整组替换，给出新旧完整对比；
        // 既有逐槽「上课日」变更保留，两者互为印证。
        {
          field: 'schedule',
          label: '上课时间',
          before: formatCourseSchedulePreview(course.schedule),
          after: formatCourseSchedulePreview(nextSchedule),
        },
        ...matching.map((slot) => ({
          field: 'dayOfWeek',
          label: '上课日',
          before: WEEKDAY_LABEL_BY_DOW[slot.dayOfWeek] ?? `${slot.dayOfWeek}`,
          after: toLabel,
        })),
      ],
      impactSummary: `整体替换「${course.name}」的每周课表（可通过撤销恢复），请对照新旧课表确认`,
    },
    riskLevel: 'low',
    executionMode: 'confirm',
    confidence: 0.9,
    targetRefs: [
      {
        sourceType: 'course',
        sourceId: course.id,
        label: course.name,
        date: input.activeDate,
      },
    ],
    createdAt: input.nowIso,
    status: 'pending',
  };

  return [finalizeProposal(proposal)];
};

const buildProgressLogProposal = (
  input: BuildAIActionProposalsFromUserTextInput,
  intent: { targetHint: string; value: number },
  task: Task,
  index: number,
): AIActionProposal[] => {
  const current = task.progressConfig?.currentCount ?? null;
  const proposal: AIActionProposal = {
    id: createProposalId(input, index),
    sessionId: input.sessionId,
    messageId: input.messageId,
    toolName: 'progress.log',
    title: '记录项目进度',
    summary: `为「${task.title}」记录进度 +${intent.value}`,
    arguments: {
      taskId: task.id,
      value: intent.value,
      date: input.activeDate,
      mode: 'delta',
    },
    preview: {
      targetLabel: task.title,
      fieldChanges: [
        {
          field: 'currentCount',
          label: '进度',
          before: current === null ? null : `${current}`,
          after: current === null ? null : `${current + intent.value}`,
        },
      ],
      impactSummary: '在当前进度上累加并同步项目任务状态，可通过撤销恢复',
    },
    riskLevel: 'low',
    executionMode: 'confirm',
    confidence: 0.9,
    targetRefs: [
      {
        sourceType: 'task',
        sourceId: task.id,
        label: task.title,
        date: input.activeDate,
      },
    ],
    createdAt: input.nowIso,
    status: 'pending',
  };

  return [finalizeProposal(proposal)];
};

const buildWellnessActionProposals = (
  input: BuildAIActionProposalsFromUserTextInput,
  text: string,
): AIActionProposal[] => {
  const sleepUpsertIntent = extractSleepUpsertIntent(text);
  if (sleepUpsertIntent) {
    const date = resolveWellnessTargetDate(sleepUpsertIntent.dateWord, input.activeDate);
    if (date) {
      return buildSleepUpsertProposal(
        input,
        { date, bedtime: sleepUpsertIntent.bedtime, wakeTime: sleepUpsertIntent.wakeTime },
        1,
      );
    }
  }

  const sleepDeleteIntent = extractSleepSoftDeleteIntent(text);
  if (sleepDeleteIntent) {
    const date = resolveWellnessTargetDate(sleepDeleteIntent.dateWord, input.activeDate);
    const record = date
      ? (input.sleepRecords ?? []).find(
          (item) => item.date === date && !item.deletedAt,
        )
      : undefined;
    if (date && record) {
      return buildSleepSoftDeleteProposal(input, date, record, 1);
    }
    if (sleepDeleteIntent.dateWord) {
      // 明确的删除意图但目标不存在：不生成软删提案，交给兜底阻断提示。
      return [];
    }
  }

  const dietDeleteIntent = extractDietSoftDeleteIntent(text);
  if (dietDeleteIntent) {
    const date = resolveWellnessTargetDate(dietDeleteIntent.dateWord, input.activeDate);
    const candidates = date
      ? (input.dietRecords ?? []).filter(
          (item) => item.date === date && !item.deletedAt
            && (!dietDeleteIntent.time || item.time === dietDeleteIntent.time),
        )
      : [];
    if (date && candidates.length === 1) {
      return buildDietSoftDeleteProposal(input, candidates[0], 1);
    }
    if (dietDeleteIntent.dateWord) {
      return [];
    }
  }

  const waterDeleteIntent = extractWaterSoftDeleteIntent(text);
  if (waterDeleteIntent) {
    const date = resolveWellnessTargetDate(waterDeleteIntent.dateWord, input.activeDate);
    const dayRecord = date
      ? (input.waterRecords ?? []).find((item) => !item.deletedAt && item.date === date)
      : undefined;
    const activeIntakes = (dayRecord?.intakes ?? []).filter((intake) => !intake.deletedAt);
    if (date && activeIntakes.length === 1) {
      return buildWaterSoftDeleteProposal(
        input,
        date,
        activeIntakes[0].intakeId,
        activeIntakes[0].amount,
        1,
      );
    }
    if (waterDeleteIntent.dateWord) {
      return [];
    }
  }

  const dietCreateIntent = extractDietCreateIntent(text);
  if (dietCreateIntent) {
    return buildDietCreateProposal(input, dietCreateIntent, 1);
  }

  const waterSetIntent = extractWaterSetIntent(text);
  if (waterSetIntent) {
    return buildWaterSetAmountProposal(input, waterSetIntent.amount, 1);
  }

  const habitCreateIntent = extractHabitCreateIntent(text);
  if (habitCreateIntent) {
    return buildHabitCreateProposal(input, habitCreateIntent, 1);
  }

  const habitArchiveIntent = extractHabitArchiveIntent(text);
  if (habitArchiveIntent) {
    const habits = resolveHabitTargets(habitArchiveIntent.title, input.habits ?? []);
    if (habits.length === 1) {
      return buildHabitArchiveProposal(input, habits[0], 1);
    }
    if (habitArchiveIntent.title) {
      return [];
    }
  }

  const habitCheckInIntent = extractHabitCheckInIntent(text);
  if (habitCheckInIntent) {
    const habits = resolveHabitTargets(habitCheckInIntent.title, input.habits ?? []);
    if (habits.length === 1) {
      return buildHabitCheckInProposal(input, habitCheckInIntent, habits[0], 1);
    }
    if (habitCheckInIntent.title) {
      return [];
    }
  }

  const focusCreateIntent = extractFocusLogCreateIntent(text);
  if (focusCreateIntent) {
    const date = resolveWellnessTargetDate(focusCreateIntent.dateWord, input.activeDate);
    if (date) {
      return buildFocusLogCreateProposal(
        input,
        {
          date,
          startTime: focusCreateIntent.startTime,
          endTime: focusCreateIntent.endTime,
          tag: focusCreateIntent.tag,
        },
        1,
      );
    }
  }

  const focusDeleteIntent = extractFocusLogDeleteIntent(text);
  if (focusDeleteIntent) {
    const date = resolveWellnessTargetDate(focusDeleteIntent.dateWord, input.activeDate);
    const activeLogs = date
      ? (input.focusLogs ?? []).filter((log) => log.date === date && !log.deletedAt)
      : [];
    if (date && activeLogs.length === 1) {
      return buildFocusLogDeleteProposal(input, date, activeLogs[0], 1);
    }
    if (focusDeleteIntent.dateWord) {
      return [];
    }
  }

  const journalReplaceIntent = extractJournalReplaceIntent(text);
  if (journalReplaceIntent) {
    const date = journalReplaceIntent.dateWord
      ? resolveWellnessTargetDate(journalReplaceIntent.dateWord, input.activeDate)
      : input.activeDate;
    if (!date) {
      return [];
    }
    return buildJournalReplaceDayProposal(input, { date, content: journalReplaceIntent.content }, 1);
  }

  const weeklyReviewReplaceIntent = extractWeeklyReviewReplaceIntent(text);
  if (weeklyReviewReplaceIntent) {
    return buildWeeklyReviewReplaceProposal(input, weeklyReviewReplaceIntent, 1);
  }

  if (extractWeeklyReviewDeleteIntent(text)) {
    const deleteProposals = buildWeeklyReviewSoftDeleteProposal(input, 1);
    if (deleteProposals.length > 0) {
      return deleteProposals;
    }
    return [];
  }

  const countdownUpsertIntent = extractCountdownUpsertIntent(text);
  if (countdownUpsertIntent) {
    return buildCountdownUpsertProposal(input, countdownUpsertIntent, 1);
  }

  const semesterUpsertIntent = extractSemesterUpsertIntent(text);
  if (semesterUpsertIntent) {
    return buildSemesterUpsertProposal(input, semesterUpsertIntent, 1);
  }

  const courseUpsertIntent = extractCourseUpsertIntent(text);
  if (courseUpsertIntent) {
    return buildCourseUpsertProposal(input, courseUpsertIntent, 1);
  }

  const courseSoftDeleteIntent = extractCourseSoftDeleteIntent(text);
  if (courseSoftDeleteIntent) {
    const matches = (input.courses ?? []).filter(
      (course) => !course.deletedAt && course.name.trim() === courseSoftDeleteIntent.name.trim(),
    );
    if (matches.length === 1) {
      return buildCourseSoftDeleteProposal(input, matches[0], 1);
    }
    return [];
  }

  const progressLogIntent = extractProgressLogIntent(text);
  if (progressLogIntent) {
    const progressTasks = input.tasks.filter((task) => !task.deletedAt && task.progressConfig);
    const ranked = rankTaskUpdateTargets(
      { targetHint: progressLogIntent.targetHint },
      progressTasks,
    ).filter((item) => item.score >= MIN_SOFT_DELETE_TARGET_SCORE);
    if (ranked.length === 1) {
      return buildProgressLogProposal(input, progressLogIntent, ranked[0].task, 1);
    }
    return [];
  }

  return [];
};

const getBlockedToolName = (text: string): string | null => {
  const normalized = text.toLocaleLowerCase();
  if (/api\s*-?\s*key/u.test(normalized)) {
    return 'blocked.apiKey';
  }

  // 「删了/删掉」兜底承接未被结构化软删命中的删除措辞（目标缺失或不唯一）。
  if (
    text.includes('删除')
    || text.includes('删了')
    || text.includes('删掉')
    || text.includes('清空')
  ) {
    return 'blocked.delete';
  }

  if (text.includes('批量')) {
    return 'blocked.bulk';
  }

  if (text.includes('同步')) {
    return 'blocked.sync';
  }

  if (text.includes('设置')) {
    return 'blocked.settings';
  }

  return null;
};

const buildBlockedProposal = (
  input: BuildAIActionProposalsFromUserTextInput,
  toolName: string,
  index: number,
): AIActionProposal[] => {  const proposal: AIActionProposal = {
    id: createProposalId(input, index),
    sessionId: input.sessionId,
    messageId: input.messageId,
    toolName,
    title: '操作已阻断',
    summary: '删除、批量、同步、设置和 API key 类操作默认阻断',
    arguments: {
      text: input.text,
      reason: 'sensitive-action-family',
    },
    preview: {
      targetLabel: '敏感操作',
      fieldChanges: [],
      impactSummary: '该请求不会自动执行',
    },
    riskLevel: 'blocked',
    executionMode: 'blocked',
    confidence: 1,
    targetRefs: [],
    createdAt: input.nowIso,
    status: 'blocked',
  };

  return [finalizeProposal(proposal, false)];
};

const TASK_UPDATE_FIELD_LABELS: Record<string, string> = {
  title: '任务标题',
  description: '任务描述',
  planDate: '计划日期',
  estimatedTime: '预计用时',
  startTime: '开始时间',
  endTime: '结束时间',
  color: '颜色',
  scene: '场景',
  quadrant: '四象限',
  status: '状态',
};

const TASK_UPDATE_FIELD_ORDER = [
  'title',
  'description',
  'planDate',
  'estimatedTime',
  'startTime',
  'endTime',
  'color',
  'scene',
  'quadrant',
  'status',
] as const;

type TaskUpdatePatchKey = (typeof TASK_UPDATE_FIELD_ORDER)[number];

// A27：候选值与目标当前值相等视为无效变更（字符串先 trim 再比较）。
const isSameUpdateValue = (previousValue: unknown, rawValue: unknown): boolean => {
  if (typeof previousValue === 'string' && typeof rawValue === 'string') {
    return previousValue.trim() === rawValue.trim();
  }

  return previousValue === rawValue;
};

export interface BuildTaskUpdateProposalFromCandidateInput {
  candidate: AIAssistantTaskUpdateCandidate;
  tasks: Task[];
  sessionId: string;
  messageId: string;
  nowIso: string;
  createId?: () => string;
  /** 当前日期锚点（包2 G4）：提供时过去日期改期经裁决升级为 confirm。 */
  activeDate?: string;
}

/**
 * capture 产出的 taskUpdates 候选 → 目标唯一命中（≥相关性下限）时升级为
 * task.updateFields 提案；多目标或低于下限返回 null，候选保留在载荷里由
 * 用户指认。changes 只携带候选显式给出的字段（estimatedMinutes 映射为
 * executor 合同里的 estimatedTime）。
 *
 * A27：提案前读取目标任务实际状态——候选值与目标当前值一致的字段一律丢弃
 * （before === after 的无效变更不生成提案）；全部字段被丢弃时返回 null。
 * 项目型任务的状态调整沿用 confirmTaskUpdateCandidate 的拦截语义，在提案层
 * 提前说明（状态改用项目进度候选），不带 status 的字段调整不受影响。
 */
export const buildTaskUpdateProposalFromCandidate = (
  input: BuildTaskUpdateProposalFromCandidateInput,
): AIActionProposal | null => {
  const candidate = input.candidate;
  const targetHint = candidate.targetHint.trim();
  if (!targetHint) {
    return null;
  }

  const resolution = resolveTaskTargets(targetHint, input.tasks);
  if (!resolution || resolution.targets.length !== 1) {
    return null;
  }

  const task = resolution.targets[0];
  if (candidate.status && isProjectTask(task)) {
    return null;
  }

  const candidateValues: Partial<Record<TaskUpdatePatchKey, unknown>> = {
    title: candidate.title,
    description: candidate.description,
    planDate: candidate.planDate,
    estimatedTime: candidate.estimatedMinutes,
    startTime: candidate.startTime,
    endTime: candidate.endTime,
    color: candidate.color,
    scene: candidate.scene,
    quadrant: candidate.quadrant,
    status: candidate.status,
  };

  const changes: Record<string, unknown> = {};
  const fieldChanges: AIActionPreview['fieldChanges'] = [];
  for (const key of TASK_UPDATE_FIELD_ORDER) {
    const raw = candidateValues[key];
    if (raw === undefined || raw === null || (typeof raw === 'string' && !raw.trim())) {
      continue;
    }

    const previousValue = task[key as keyof Task];
    // 与目标当前值一致（含 trim 后字符串相等）→ 无效变更，丢弃该字段。
    if (isSameUpdateValue(previousValue, raw)) {
      continue;
    }

    changes[key] = raw;
    fieldChanges.push({
      field: key,
      label: TASK_UPDATE_FIELD_LABELS[key] ?? key,
      before: previousValue === undefined || previousValue === null ? null : String(previousValue),
      after: typeof raw === 'string' ? raw : String(raw),
    });
  }
  if (fieldChanges.length === 0) {
    return null;
  }

  const proposal: AIActionProposal = {
    id: input.createId?.() ?? `${input.messageId}-capture-task-update`,
    sessionId: input.sessionId,
    messageId: input.messageId,
    toolName: 'task.updateFields',
    title: '调整已有任务',
    summary: `将「${task.title}」的${fieldChanges.map((item) => item.label).join('、')}更新为 ${fieldChanges.map((item) => item.after).join('、')}`,
    arguments: {
      taskId: task.id,
      changes,
    },
    preview: {
      targetLabel: task.title,
      fieldChanges,
      impactSummary: `更新任务「${task.title}」的指定字段，可通过撤销恢复`,
    },
    riskLevel: 'low',
    executionMode: 'confirm',
    confidence: 0.9,
    targetRefs: [createTaskRef(task)],
    createdAt: input.nowIso,
    status: 'pending',
  };

  // 包2 G4：携带锚点（候选改期目标在过去时由裁决层升级为 confirm）。
  return finalizeProposal(proposal, undefined, input.activeDate ? { activeDate: input.activeDate } : {});
};

// 「推/延 N 天」类相对改期（MT05）：本地确定性补全。模型看不到本地任务列表
// （capture 提示词明确告知），无法基于任务当前日期计算「推两天」——它只能按
// 「今天 + N」误算或留空。这里在升级提案前对 taskUpdates 候选做本地修正：
// 目标唯一命中（与提案升级同门槛）且候选日期为空或恰好是「今天 + N」的误算
// 形状时，以任务当前日期为基准重算。「提前 N 天」为负向 shift。
const RELATIVE_ADVANCE_DAYS_PATTERN = /提前\s*([0-9一二两三四五六七八九十]+)\s*天/u;
const RELATIVE_DELAY_DAYS_PATTERN = /(?:推迟|延后|顺延|往后推|往后延|往后挪|往后|后挪|推|延)\s*([0-9一二两三四五六七八九十]+)\s*天/u;

export const resolveUniqueTaskUpdateTarget = (
  targetHint: string,
  tasks: Task[],
): Task | null => {
  const trimmed = targetHint.trim();
  if (!trimmed) {
    return null;
  }
  const resolution = resolveTaskTargets(trimmed, tasks);
  if (!resolution || resolution.targets.length !== 1) {
    return null;
  }
  return resolution.targets[0];
};

export const applyRelativeDateShiftToTaskUpdateCandidates = (input: {
  candidates: AIAssistantTaskUpdateCandidate[];
  text: string;
  tasks: Task[];
  activeDate: string;
}): void => {
  for (const candidate of input.candidates) {
    const task = resolveUniqueTaskUpdateTarget(candidate.targetHint, input.tasks);
    if (!task) {
      continue;
    }
    const baseDate = task.planDate ?? task.startDate;
    if (!baseDate) {
      continue;
    }
    // AI-21：多任务时将相对顺延/提前偏移限定在各自所属子句作用域内，
    // 防止「把任务 A 推两天，任务 B 改到后天」误改任务 B。
    // 单任务时若所属子句未命中相对偏移（如「高数作业写不完，想往后推两天」），回退整句匹配。
    const clauseText = locateCandidateClauseText(input.text, candidate.targetHint);
    let advanceMatch = clauseText ? clauseText.match(RELATIVE_ADVANCE_DAYS_PATTERN) : null;
    let delayMatch = !advanceMatch && clauseText
      ? clauseText.match(RELATIVE_DELAY_DAYS_PATTERN)
      : null;
    if (!advanceMatch && !delayMatch && input.candidates.length === 1) {
      advanceMatch = input.text.match(RELATIVE_ADVANCE_DAYS_PATTERN);
      delayMatch = advanceMatch ? null : input.text.match(RELATIVE_DELAY_DAYS_PATTERN);
    }
    const matched = advanceMatch ?? delayMatch;
    if (!matched) {
      continue;
    }
    const amount = parseChineseNumber(matched[1]);
    if (amount === null || amount === 0) {
      continue;
    }
    const shift = advanceMatch ? -amount : amount;
    const fallbackShiftedToday = addDays(input.activeDate, shift);
    const current = candidate.planDate?.trim();
    // 只修正两种确定是误算/未算的形状：留空，或模型按「今天 + N」计算的值。
    // 模型给出其他明确日期（如「改到周X」已被本地词法解析）时不覆盖。
    if (current && current !== fallbackShiftedToday) {
      continue;
    }
    const shifted = addDays(baseDate, shift);
    if (shifted) {
      candidate.planDate = shifted;
    }
  }
};

// 复合指令连接词分段：「，然后」「；另外」「，再」等。保留连接词前的标点在
// 上一段尾（由 normalizeUserText/各提取器的锚点自然处理）。
const splitCompoundSegments = (text: string): string[] => text
  .split(/(?<=[，,；;])\s*(?:然后|接着|再|同时|另外|还有|顺便)\s*/u)
  .map((segment) => segment.trim())
  .filter(Boolean);

const runIntentPipeline = (
  input: BuildAIActionProposalsFromUserTextInput,
  text: string,
): AIActionProposal[] => {
  // 结构化软删意图必须先于文本级敏感词兜底，否则「把…删了」会命中 blocked.delete。
  // 目标无法唯一确认时不出提案，继续落到兜底阻断，避免误删。
  const taskDeleteTarget = extractTaskSoftDeleteTarget(text);
  if (taskDeleteTarget) {
    const deleteProposals = buildTaskSoftDeleteProposal(input, taskDeleteTarget, 1);
    if (deleteProposals.length > 0) {
      return deleteProposals;
    }
  }

  // 取消/撤销意图（A19）：先于其余提取器处理，目标缺失/已完成时不产提案继续管线。
  const taskCancelIntent = extractTaskCancelIntent(text);
  if (taskCancelIntent) {
    const cancelProposals = buildTaskCancelProposal(input, taskCancelIntent.targetHint, 1);
    if (cancelProposals.length > 0) {
      return cancelProposals;
    }
  }

  const taskCreateTitle = extractTaskCreateTitle(text);
  if (taskCreateTitle) {
    return buildTaskCreateProposal(input, taskCreateTitle, 1);
  }

  const wellnessIntents = buildWellnessActionProposals(input, text);
  if (wellnessIntents.length > 0) {
    return wellnessIntents;
  }

  const blockedToolName = getBlockedToolName(text);
  if (blockedToolName) {
    return buildBlockedProposal(input, blockedToolName, 1);
  }

  const dailyAppendText = extractAppendText(text, ['追加到今日总结', '记到今日总结']);
  if (dailyAppendText) {
    return buildDailySummaryAppendProposal(input, dailyAppendText, 1);
  }

  const weeklyAppendText = extractAppendText(text, ['追加到周回顾', '记到周回顾']);
  if (weeklyAppendText) {
    return buildWeeklyReviewAppendProposal(input, weeklyAppendText, 1);
  }

  const dateChange = extractPlanDateChange(text, input.activeDate);
  if (dateChange) {
    return buildTaskPlanDateProposal(input, dateChange, 1);
  }

  // 相对偏移改期（MT05）：唯一目标命中时以任务原日期为基准本地换算产出提案；
  // 「也一样/推迟三天」等形态不依赖模型产出候选。歧义或无目标时返回空，
  // 落回 capture 候选/澄清链路。
  const relativeShift = extractRelativeDateShift(text);
  if (relativeShift) {
    const shiftTarget = resolveUniqueTaskUpdateTarget(relativeShift.targetHint, input.tasks);
    const baseDate = shiftTarget?.planDate ?? shiftTarget?.startDate ?? null;
    const shiftedDate = baseDate ? addDays(baseDate, relativeShift.shift) : null;
    if (shiftedDate) {
      return buildTaskPlanDateProposal(
        input,
        { targetHint: relativeShift.targetHint, planDate: shiftedDate },
        1,
      );
    }
  }

  const courseRescheduleIntent = extractCourseRescheduleIntent(text);
  if (courseRescheduleIntent) {
    return buildCourseRescheduleProposal(input, courseRescheduleIntent, 1);
  }

  const completedTarget = extractCompletedTaskTarget(text);
  if (completedTarget) {
    return buildTaskStatusProposal(input, completedTarget, 1);
  }

  return [];
};

export const buildAIActionProposalsFromUserText = (
  input: BuildAIActionProposalsFromUserTextInput,
): AIActionProposal[] => {
  const text = normalizeUserText(input.text);
  const wholeTextProposals = runIntentPipeline(input, text);
  if (wholeTextProposals.length > 0) {
    return wholeTextProposals;
  }

  // 复合指令（「把高数作业改到周五，然后把英语听力标记完成」）按连接词分段，
  // 各段独立走意图管线后合并；任一段命中阻断提案时只返回该阻断提案（安全优先，
  // 不与写操作捆绑呈现）。
  const segments = splitCompoundSegments(text);
  if (segments.length < 2) {
    return [];
  }

  const collected: AIActionProposal[] = [];
  for (const segment of segments) {
    const segmentProposals = runIntentPipeline(input, normalizeUserText(segment));
    const blocked = segmentProposals.find(
      (proposal) => proposal.riskLevel === 'blocked' || proposal.executionMode === 'blocked',
    );
    if (blocked) {
      return [blocked];
    }

    collected.push(...segmentProposals);
    if (collected.length >= 4) {
      break;
    }
  }

  return collected;
};
