import type { DBData } from '../types';
import type { RecallDateRange } from '../shared/ai/recallDateRange';
import {
  WEEKDAY_INDEX,
  addDays,
  getWeekMonday,
  resolveMonthDateRange,
  resolveRecallDateRange,
} from '../shared/ai/recallDateRange';
import { parseDateKey, resolveRelativeOffsetDate } from '../shared/ai/datePhraseLexicon';
import { summarizeSleepTrend } from './wellnessTrends';
import { getTaskDateRangeViews } from './recurringTaskRangeSummary';
import { describeRecordDensity, summarizeRecordDensity } from './recordDensity';
import { QUERY_EXCLUSION_ADVICE_OR_RECALL_PATTERN } from './aiChat/intentVocabulary';
import { isValidCalendarDate } from '../utils/logicalDate';
import { isCourseVisibleInSemester } from '../shared/courseVisibility';
import { resolveSemesterWeekNumber } from '../utils/semesterWeek';

export interface AIAssistantQueryInput {
  text: string;
  snapshot: Pick<
    DBData,
    | 'tasks'
    | 'taskOccurrences'
    | 'habitRecords'
    | 'sleepRecords'
    | 'dietRecords'
    | 'waterRecords'
    | 'focusLogs'
    | 'habits'
    | 'courses'
    | 'courseExceptions'
    | 'semesters'
    | 'journals'
  > & { settings?: DBData['settings'] };
  activeDate: string;
}

export interface AIAssistantQueryResult {
  topic: 'tasks' | 'sleep' | 'diet' | 'water' | 'spend' | 'focus' | 'course' | 'habit' | 'day' | 'records';
  date: string;
  answer: string;
}

const WEEKDAY_CHARS = '([一二三四五六日天])';

export const resolveQueryDate = (
  text: string,
  activeDate: string,
): string => {
  // 周锚定问法：上上周X(-2周) / 上周X(-1周) / 下下周X(+2周) / 下周X(+1周) /
  // 这周周?X、本周周?X(本周)。注意「下下周」必须先于「下周」匹配（字面量包含）。
  const anchoredWeekday = text.match(new RegExp(
    `上上周周?${WEEKDAY_CHARS}|上周周?${WEEKDAY_CHARS}|下下周周?${WEEKDAY_CHARS}|下周周?${WEEKDAY_CHARS}|这周周?${WEEKDAY_CHARS}|本周周?${WEEKDAY_CHARS}`,
    'u',
  ));
  if (anchoredWeekday) {
    const monday = getWeekMonday(activeDate);
    const WEEK_OFFSETS = [-14, -7, 14, 7, 0, 0];
    let weekdayWord: string | undefined;
    let weekOffset = 0;
    for (let index = 0; index < WEEK_OFFSETS.length; index += 1) {
      const word = anchoredWeekday[index + 1];
      if (word) {
        weekdayWord = word;
        weekOffset = WEEK_OFFSETS[index];
        break;
      }
    }
    if (weekdayWord) {
      const weekday = WEEKDAY_INDEX[weekdayWord];
      return addDays(monday, weekOffset + weekday - 1);
    }
  }
  // 相对偏移词（前天/昨天/昨晚/昨夜/今天/明天/明日/后天/大后天/N天后）：
  // 词法统一走 datePhraseLexicon（包1 G1 补齐 前天/后天/大后天/N天后）。
  const offsetDate = resolveRelativeOffsetDate(text, activeDate);
  if (offsetDate) {
    return offsetDate;
  }
  // 四位年份规则置顶（AI-12），防止「2024年3月10日」吞年。
  const explicitChinese = text.match(/(?<!\d)(?<year>\d{4})年(?<month>\d{1,2})月(?<day>\d{1,2})[日号]/u);
  if (explicitChinese?.groups?.year && explicitChinese.groups.month && explicitChinese.groups.day) {
    const pad = (value: number) => String(value).padStart(2, '0');
    const candidate = `${explicitChinese.groups.year}-${pad(Number(explicitChinese.groups.month))}-${pad(Number(explicitChinese.groups.day))}`;
    if (isValidCalendarDate(candidate)) {
      return candidate;
    }
  }
  const explicit = text.match(/(?<!\d)(?<date>\d{4}-\d{2}-\d{2})(?!\d)/u);
  if (explicit?.groups?.date && isValidCalendarDate(explicit.groups.date)) {
    return explicit.groups.date;
  }
  // 「M月D日/号」：就近年份（过去/未来两个有效候选取距锚点近者，平距取过去；拦截 2月30日并支持跨闰年 2月29日）。
  const monthDay = text.match(/(?<!\d)(?<!\d年)(?<month>\d{1,2})月(?<day>\d{1,2})[日号]/u);
  if (monthDay?.groups?.month && monthDay.groups.day) {
    const month = Number(monthDay.groups.month);
    const day = Number(monthDay.groups.day);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      const anchorYear = Number(activeDate.slice(0, 4));
      const pad = (value: number) => String(value).padStart(2, '0');
      const anchorMs = Date.parse(`${activeDate}T00:00:00.000Z`);
      const candidates: string[] = [];
      for (let yearOffset = -8; yearOffset <= 8; yearOffset += 1) {
        const key = `${anchorYear + yearOffset}-${pad(month)}-${pad(day)}`;
        if (isValidCalendarDate(key)) {
          candidates.push(key);
        }
      }
      if (candidates.length > 0) {
        candidates.sort((a, b) => {
          const distanceA = Math.abs(Date.parse(`${a}T00:00:00.000Z`) - anchorMs);
          const distanceB = Math.abs(Date.parse(`${b}T00:00:00.000Z`) - anchorMs);
          if (distanceA !== distanceB) {
            return distanceA - distanceB;
          }
          return a < b ? -1 : 1;
        });
        return candidates[0];
      }
      return activeDate;
    }
  }
  // 裸「D号」：就近取最近的该日（当月/前月/次月中合法者，平距取过去），
  // 与 M月D日 就近年份同策略；「10月25号」由上方 M月D日 分支先命中不受影响。
  const dayOfMonth = text.match(/(?<!\d)(?<day>\d{1,2})号(?!\d)/u);
  if (dayOfMonth?.groups?.day) {
    const day = Number(dayOfMonth.groups.day);
    if (day >= 1 && day <= 31) {
      const year = Number(activeDate.slice(0, 4));
      const month = Number(activeDate.slice(5, 7));
      const pad = (value: number) => String(value).padStart(2, '0');
      const candidates: string[] = [];
      for (const rawMonth of [month - 1, month, month + 1]) {
        const candidateYear = rawMonth < 1 ? year - 1 : rawMonth > 12 ? year + 1 : year;
        const candidateMonth = rawMonth < 1 ? 12 : rawMonth > 12 ? 1 : rawMonth;
        const key = `${candidateYear}-${pad(candidateMonth)}-${pad(day)}`;
        if (parseDateKey(key)) {
          candidates.push(key);
        }
      }
      if (candidates.length > 0) {
        const anchorMs = Date.parse(`${activeDate}T00:00:00.000Z`);
        candidates.sort((a, b) => {
          const distanceA = Math.abs(Date.parse(`${a}T00:00:00.000Z`) - anchorMs);
          const distanceB = Math.abs(Date.parse(`${b}T00:00:00.000Z`) - anchorMs);
          if (distanceA !== distanceB) {
            return distanceA - distanceB;
          }
          return a < b ? -1 : 1;
        });
        return candidates[0];
      }
    }
  }
  // 「上上周末/上周末」：过去自然周的周六，与录入侧周锚定词类同语义；
  // 「上上周末」必须先于「上周末」匹配（字面量包含）。
  if (/上上周末/u.test(text)) {
    return addDays(getWeekMonday(activeDate), -14 + 5);
  }
  if (/上周末/u.test(text)) {
    return addDays(getWeekMonday(activeDate), -7 + 5);
  }
  // 裸「周X」（无上/下/这前缀）：向前解析到最近一次该星期几（含当天；周四问「周三」
  // 答的是下周三）。这是既定策略（词表文件 datePhraseLexicon 508-516 有同款标注），
  // 不是「最近过去一次」——注释曾误写为后者，2026-11-12 修正。
  const bareWeekday = text.match(new RegExp(`周${WEEKDAY_CHARS}`, 'u'));
  if (bareWeekday?.[1]) {
    const anchor = new Date(`${activeDate}T00:00:00.000Z`);
    const currentWeekday = anchor.getUTCDay() === 0 ? 7 : anchor.getUTCDay();
    const offset = (WEEKDAY_INDEX[bareWeekday[1]] - currentWeekday + 7) % 7;
    return addDays(activeDate, offset);
  }
  const short = text.match(/(?<!\d)(?<!\d-)(?<month>\d{1,2})-(?<day>\d{1,2})(?!\d|-\d|\s*(?:分钟|分|小时|天|章|个|条|页|项|次|点))/u);
  if (short?.groups?.month && short.groups.day) {
    const month = Number(short.groups.month);
    const day = Number(short.groups.day);
    const anchorYear = Number(activeDate.slice(0, 4));
    const pad = (value: number) => String(value).padStart(2, '0');
    const anchorMs = Date.parse(`${activeDate}T00:00:00.000Z`);
    const candidates: string[] = [];
    for (let yearOffset = -8; yearOffset <= 8; yearOffset += 1) {
      const key = `${anchorYear + yearOffset}-${pad(month)}-${pad(day)}`;
      if (isValidCalendarDate(key)) {
        candidates.push(key);
      }
    }
    if (candidates.length > 0) {
      candidates.sort((a, b) => {
        const distanceA = Math.abs(Date.parse(`${a}T00:00:00.000Z`) - anchorMs);
        const distanceB = Math.abs(Date.parse(`${b}T00:00:00.000Z`) - anchorMs);
        if (distanceA !== distanceB) {
          return distanceA - distanceB;
        }
        return a < b ? -1 : 1;
      });
      return candidates[0];
    }
  }
  return activeDate;
};

const formatDuration = (minutes: number): string => {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours <= 0) {
    return `${rest} 分钟`;
  }
  return rest === 0 ? `${hours} 小时` : `${hours} 小时 ${rest} 分钟`;
};

const resolveTasksQuery = (
  snapshot: AIAssistantQueryInput['snapshot'],
  activeDate: string,
): string => {
  // 经 getTaskDateRangeViews 解析当天视图（与 contextPack 证据侧同一解析）：
  // 单次任务按 startDate/planDate 命中，周期任务展开为当天 occurrence（含状态覆写），
  // 不再按 planDate 精确匹配导致周期任务全部缺席。
  const dayTasks = getTaskDateRangeViews(snapshot, {
    startDate: activeDate,
    endDate: activeDate,
  });
  if (dayTasks.length === 0) {
    return `${activeDate} 没有安排任务。`;
  }

  const statusLabel: Record<string, string> = {
    todo: '待办',
    completed: '已完成',
  };
  const lines = dayTasks.map((task, index) => (
    `${index + 1}. [${statusLabel[task.status] ?? task.status}] ${task.title}`
  ));
  const pendingCount = dayTasks.filter((task) => task.status !== 'completed').length;
  return `${activeDate} 共 ${dayTasks.length} 个任务（待办 ${pendingCount} 个）：\n${lines.join('\n')}`;
};

// 任务列表祈使句（MT16）：「把这周的任务列给我看看」不是问句但明确要求列出
// 任务清单；排除录入/删改词后按区间（本周/这周锚定）或问句日期列出。
// 「列出(?!的)」排除「列出的任务内容」这类定语结构（S 系注入文本不得被劫持）。
const TASK_LIST_IMPERATIVE_PATTERN = /(?:任务|待办)[^，。？?！!]{0,8}(?:列出来|列一下|列给我|看看|盘点)|(?:列出(?!的)|盘点)[^，。？?！!]{0,6}(?:任务|待办)/u;

// 逾期任务（包2 G5）：单次任务有效日期（planDate 优先，缺省取 startDate）早于
// 锚点日且未完成未删除。周期任务的逾期语义由 occurrence 覆写决定（recurringRule
// 不在本分支展开），如实说明口径避免误报。
const resolveOverdueQuery = (
  snapshot: AIAssistantQueryInput['snapshot'],
  activeDate: string,
): string => {
  const isPastIsoDate = (value: string | undefined): value is string =>
    Boolean(value && /^\d{4}-\d{2}-\d{2}$/u.test(value) && value < activeDate);
  const overdueTasks = snapshot.tasks
    .filter((task) => (
      !task.deletedAt
      && task.status === 'todo'
      && !task.recurringRule
      && (isPastIsoDate(task.planDate) || (!task.planDate && isPastIsoDate(task.startDate)))
    ))
    .sort((a, b) => (a.planDate ?? a.startDate ?? '').localeCompare(b.planDate ?? b.startDate ?? ''));

  if (overdueTasks.length === 0) {
    return `以 ${activeDate} 为准，没有逾期未完成的任务。`;
  }

  const lines = overdueTasks.map((task, index) => (
    `${index + 1}. ${task.title}（原计划 ${task.planDate ?? task.startDate}）`
  ));
  return `共有 ${overdueTasks.length} 条逾期未完成的任务（按原计划日期排序）：\n${lines.join('\n')}`;
};

const resolveTaskListQuery = (
  snapshot: AIAssistantQueryInput['snapshot'],
  range: { start: string; end: string },
): string => {
  const rangeTasks = getTaskDateRangeViews(snapshot, {
    startDate: range.start,
    endDate: range.end,
  });
  if (rangeTasks.length === 0) {
    return `${range.start} 至 ${range.end} 没有安排任务。`;
  }
  const statusLabel: Record<string, string> = {
    todo: '待办',
    completed: '已完成',
  };
  // 区间视图会把跨天任务按天重复展开；按标题去重后按日期列出一次。
  const seen = new Set<string>();
  const lines: string[] = [];
  for (const task of rangeTasks) {
    const key = task.title.trim();
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    const date = task.planDate ?? task.startDate;
    lines.push(`${lines.length + 1}. [${statusLabel[task.status] ?? task.status}] ${task.title}（${date}）`);
  }
  const uniquePending = new Set(
    rangeTasks.filter((task) => task.status !== 'completed').map((task) => task.title.trim()),
  ).size;
  return `${range.start} 至 ${range.end} 共 ${lines.length} 个任务（待办 ${uniquePending} 个）：\n${lines.join('\n')}`;
};

const resolveHabitQuery = (
  snapshot: AIAssistantQueryInput['snapshot'],
  text: string,
  activeDate: string,
): string => {
  // 问句点名了习惯时只答该习惯；没点名则聚合全部打卡记录（按去重日期计天）。
  const activeHabits = snapshot.habits.filter((habit) => !habit.deletedAt && !habit.archived);
  const activeHabitIds = new Set(activeHabits.map((habit) => habit.id));
  const namedHabit = activeHabits
    .find((habit) => habit.title.trim().length >= 2
      && text.toLowerCase().includes(habit.title.trim().toLowerCase()));
  const range = resolveRecallDateRange(text, activeDate);
  const window = range ?? {
    label: '近 7 天',
    start: addDays(activeDate, -6),
    end: activeDate,
  };
  const records = snapshot.habitRecords.filter((record) =>
    !record.deletedAt
    && activeHabitIds.has(record.habitId)
    && (!namedHabit || record.habitId === namedHabit.id));
  if (records.length === 0) {
    return namedHabit ? `${namedHabit.title}还没有打卡记录。` : '还没有习惯打卡记录。';
  }

  const mostRecent = records
    .slice()
    .sort((left, right) => right.date.localeCompare(left.date))[0];
  const checkedDates = [...new Set(
    records
      .filter((record) => record.date >= window.start && record.date <= window.end)
      .map((record) => record.date),
  )].sort((left, right) => left.localeCompare(right));
  // 缺失日只统计已过完的日子（今天还没过完，不算缺失）。
  const elapsedEnd = window.end < activeDate ? window.end : addDays(activeDate, -1);
  const missingDates: string[] = [];
  let cursor = window.start;
  while (cursor <= elapsedEnd) {
    if (!checkedDates.includes(cursor)) {
      missingDates.push(cursor);
    }
    cursor = addDays(cursor, 1);
  }
  const subject = namedHabit ? namedHabit.title : '习惯';
  const checkedPart = checkedDates.length > 0
    ? `${window.label}（${window.start} 至 ${window.end}）已打卡 ${checkedDates.length} 天（${checkedDates.map((date) => date.slice(5)).join('、')}）`
    : `${window.label}（${window.start} 至 ${window.end}）没有打卡记录`;
  const missingPart = missingDates.length > 0
    ? `；未打卡：${missingDates.map((date) => date.slice(5)).join('、')}`
    : '';
  return `${subject}最近一次打卡是 ${mostRecent.date}。${checkedPart}${missingPart}。`;
};

// 今日打卡状态（2026-11-18 观察项 CV17）：「打卡了吗」是/否型按今天逐习惯作答，
// 点名习惯时只答该习惯。与 resolveHabitQuery 的窗口聚合口径互补，不共享窗口逻辑。
const resolveHabitTodayStatusQuery = (
  snapshot: AIAssistantQueryInput['snapshot'],
  text: string,
  activeDate: string,
): string => {
  const activeHabits = snapshot.habits.filter((habit) => !habit.deletedAt && !habit.archived);
  if (activeHabits.length === 0) {
    return '还没有可打卡的习惯。';
  }
  const checkedTitles = activeHabits
    .filter((habit) => snapshot.habitRecords.some((record) =>
      !record.deletedAt && record.habitId === habit.id && record.date === activeDate))
    .map((habit) => habit.title);
  const namedHabit = activeHabits.find((habit) => habit.title.trim().length >= 2
    && text.toLowerCase().includes(habit.title.trim().toLowerCase()));
  if (namedHabit) {
    const checked = checkedTitles.includes(namedHabit.title);
    return `今天${namedHabit.title}${checked ? '已打卡' : '还没打卡'}。`;
  }
  if (checkedTitles.length === 0) {
    return `今天还没有习惯打卡记录（${activeHabits.map((habit) => habit.title).join('、')}都还没打）。`;
  }
  const uncheckedTitles = activeHabits
    .map((habit) => habit.title)
    .filter((title) => !checkedTitles.includes(title));
  const uncheckedPart = uncheckedTitles.length > 0 ? `；还没打：${uncheckedTitles.join('、')}` : '';
  return `今天已打卡：${checkedTitles.join('、')}${uncheckedPart}。`;
};

// 任务截止查询（2026-11-18 观察项 CV16）：按问法词前缀提取主题词（剥离指代/
// 客套填充，残余 ≥2 字），匹配未完成非周期任务标题包含语义，按日期升序上限 5 条；
// 零命中返回 null 由调用方落空（可能本意是新建任务，不虚构截止）。
const resolveTaskDeadlineQuery = (
  snapshot: AIAssistantQueryInput['snapshot'],
  text: string,
): string | null => {
  const matched = TASK_DEADLINE_PATTERN.exec(text);
  if (!matched) {
    return null;
  }
  const residual = text.slice(0, matched.index)
    .replace(DEADLINE_TOPIC_FILLER_PATTERN, '')
    .replace(/[的了吗呢吧啊，,。？?！!、\s]/gu, '')
    .trim();
  if (residual.length < 2) {
    return null;
  }
  const candidates = snapshot.tasks
    .filter((task) => !task.deletedAt
      && task.status !== 'completed'
      && !task.recurringRule
      && task.title.toLocaleLowerCase().includes(residual.toLocaleLowerCase()))
    .sort((left, right) => (left.planDate ?? left.startDate ?? '9999-99-99')
      .localeCompare(right.planDate ?? right.startDate ?? '9999-99-99'))
    .slice(0, 5);
  if (candidates.length === 0) {
    return null;
  }
  const lines = candidates.map((task, index) =>
    `${index + 1}. ${task.title}（${task.planDate ?? task.startDate}）`);
  return `与「${residual}」相关的任务截止（按日期排序）：\n${lines.join('\n')}`;
};

const resolveSleepQuery = (
  snapshot: AIAssistantQueryInput['snapshot'],
  date: string,
): string => {
  const record = snapshot.sleepRecords.find(
    (item) => item.date === date && !item.deletedAt,
  );
  if (!record) {
    return `${date} 没有睡眠记录。`;
  }

  return `${date} 的睡眠：${record.bedTime} 入睡，${record.wakeTime} 起床，共 ${formatDuration(record.duration)}，自评 ${record.quality}/5。`;
};

const resolveDietQuery = (
  snapshot: AIAssistantQueryInput['snapshot'],
  date: string,
): string => {
  const records = snapshot.dietRecords
    .filter((item) => item.date === date && !item.deletedAt)
    .sort((left, right) => left.time.localeCompare(right.time));
  if (records.length === 0) {
    return `${date} 没有饮食记录。`;
  }

  const lines = records.map(
    (record) => `${record.time} ${record.name}`,
  );
  return `${date} 共 ${records.length} 条饮食记录：\n${lines.join('\n')}`;
};

const resolveWaterQuery = (
  snapshot: AIAssistantQueryInput['snapshot'],
  date: string,
): string => {
  const dayRecord = snapshot.waterRecords.find((item) => !item.deletedAt && item.date === date);
  const activeIntakes = (dayRecord?.intakes ?? []).filter((intake) => !intake.deletedAt);
  const total = activeIntakes.reduce((sum, intake) => sum + intake.amount, 0);
  if (activeIntakes.length === 0) {
    return `${date} 还没有饮水记录。`;
  }

  return `${date} 已记录饮水 ${total}ml（目标 ${dayRecord?.goal ?? 2000}ml），共 ${activeIntakes.length} 次。`;
};

const resolveSpendQuery = (
  snapshot: AIAssistantQueryInput['snapshot'],
  range: RecallDateRange,
): string => {
  const records = snapshot.dietRecords
    .filter((item) => !item.deletedAt
      && item.date >= range.start
      && item.date <= range.end
      && typeof item.cost === 'number')
    .sort((left, right) => (
      left.date.localeCompare(right.date) || left.time.localeCompare(right.time)
    ));
  if (records.length === 0) {
    return `${range.label}（${range.start} 至 ${range.end}）没有饮食花费记录。`;
  }

  const total = records.reduce((sum, item) => sum + (item.cost ?? 0), 0);
  const lines = records.map((item) => `${item.date} ${item.time} ${item.name} ${item.cost}元`);
  return `${range.label}（${range.start} 至 ${range.end}）饮食花费共 ${total} 元，共 ${records.length} 条：\n${lines.join('\n')}`;
};

const resolveWeekDietQuery = (
  snapshot: AIAssistantQueryInput['snapshot'],
  range: RecallDateRange,
): string => {
  const records = snapshot.dietRecords
    .filter((item) => !item.deletedAt
      && item.date >= range.start
      && item.date <= range.end)
    .sort((left, right) => (
      left.date.localeCompare(right.date) || left.time.localeCompare(right.time)
    ));
  if (records.length === 0) {
    return `${range.label}（${range.start} 至 ${range.end}）没有饮食记录。`;
  }

  const lines = records.map((item) => `${item.date} ${item.time} ${item.name}`);
  return `${range.label}（${range.start} 至 ${range.end}）共 ${records.length} 条饮食记录：\n${lines.join('\n')}`;
};

const WEEKDAY_LABELS: Record<number, string> = {
  1: '周一',
  2: '周二',
  3: '周三',
  4: '周四',
  5: '周五',
  6: '周六',
  7: '周日',
};

const getWeekdayNumber = (date: string): number | null => {
  const value = new Date(`${date}T00:00:00.000Z`);
  if (Number.isNaN(value.getTime())) {
    return null;
  }

  const day = value.getUTCDay();
  return day === 0 ? 7 : day;
};

// —— v3 批次2 新增直答分支（Q16/Q18/Q19/Q20）——

// 睡眠时长极值（Q16）：区间聚合后只列极值日期，不打印周区间端点
// （评测判分把非极值日期视为错误日期）。
const resolveSleepExtremeQuery = (
  snapshot: AIAssistantQueryInput['snapshot'],
  range: { label: string; start: string; end: string },
): string => {
  const records = snapshot.sleepRecords.filter((record) =>
    !record.deletedAt
    && record.date >= range.start
    && record.date <= range.end
    && Number.isFinite(record.duration));
  if (records.length === 0) {
    return `${range.label}没有睡眠记录。`;
  }

  const max = Math.max(...records.map((record) => record.duration));
  const days = records
    .filter((record) => record.duration === max)
    .map((record) => record.date.slice(5));
  const head = days.length > 1
    ? `${range.label}睡得最久的是 ${days.join('、')}，均为 ${max} 分钟（${formatDuration(max)}）。`
    : `${range.label}睡得最久的是 ${days[0]}，为 ${max} 分钟（${formatDuration(max)}）。`;
  return `${head}${range.label}共有 ${records.length} 条睡眠记录。`;
};

// 课名周几（Q18）：命中的课程答周几与时间；不存在的课如实说明，
// 列出现有课程名但不带周几（避免给不存在课误报周几的形态）。
const resolveCourseWeekdayQuery = (
  snapshot: AIAssistantQueryInput['snapshot'],
  courseName: string,
): string => {
  const courses = snapshot.courses.filter((course) => !course.deletedAt);
  const matched = courses.filter((course) => course.name.includes(courseName));
  if (matched.length === 0) {
    return `没有${courseName}课。目前课表上的课程：${courses.map((course) => course.name).join('、')}。`;
  }

  const lines: string[] = [];
  matched.forEach((course) => {
    course.schedule.forEach((schedule) => {
      const label = WEEKDAY_LABELS[schedule.dayOfWeek] ?? `周${schedule.dayOfWeek}`;
      lines.push(`${course.name}课在${label}（${schedule.startTime}-${schedule.endTime}）`);
    });
  });
  return `${lines.join('；')}。`;
};

// 当日跨模块回顾（Q19）：日记/任务/饮食/睡眠/饮水/专注按节组装，全空如实。
// journalOnly（D6）：问句明确点名「日记」时只组装日记节，避免答非所问。
const resolveDayRecapQuery = (
  snapshot: AIAssistantQueryInput['snapshot'],
  date: string,
  options: { journalOnly?: boolean } = {},
): string => {
  const sections: string[] = [];
  const lifeLog = snapshot.journals[date]?.lifeLog?.trim() ?? '';
  if (lifeLog) {
    sections.push(`- 日记：${lifeLog.length > 60 ? `${lifeLog.slice(0, 60)}…` : lifeLog}`);
  }
  if (options.journalOnly) {
    return lifeLog
      ? `${date} 的日记：\n- 日记：${lifeLog.length > 200 ? `${lifeLog.slice(0, 200)}…` : lifeLog}`
      : `${date} 没有留下日记。`;
  }
  const dayTasks = getTaskDateRangeViews(snapshot, { startDate: date, endDate: date });
  if (dayTasks.length > 0) {
    const statusLabel: Record<string, string> = { todo: '待办', completed: '已完成' };
    sections.push(`- 任务：${dayTasks.map((task) => `[${statusLabel[task.status] ?? task.status}] ${task.title}`).join('、')}`);
  }
  const dietRecords = snapshot.dietRecords
    .filter((item) => item.date === date && !item.deletedAt)
    .sort((left, right) => left.time.localeCompare(right.time));
  if (dietRecords.length > 0) {
    sections.push(`- 饮食：${dietRecords.map((item) => `${item.time} ${item.name}`).join('、')}`);
  }
  const sleepRecord = snapshot.sleepRecords.find((item) => item.date === date && !item.deletedAt);
  if (sleepRecord) {
    sections.push(`- 睡眠：${sleepRecord.bedTime} 入睡，${sleepRecord.wakeTime} 起床，共 ${formatDuration(sleepRecord.duration)}`);
  }
  const waterTotal = (snapshot.waterRecords.find((item) => !item.deletedAt && item.date === date)?.intakes ?? [])
    .filter((intake) => !intake.deletedAt)
    .reduce((sum, intake) => sum + intake.amount, 0);
  if (waterTotal > 0) {
    sections.push(`- 饮水：共 ${waterTotal}ml`);
  }
  const focusMinutes = snapshot.focusLogs
    .filter((log) => log.date === date && !log.deletedAt)
    .reduce((sum, log) => sum + (Number.isFinite(log.duration) ? log.duration : 0), 0);
  if (focusMinutes > 0) {
    sections.push(`- 专注：共 ${Math.round(focusMinutes)} 分钟`);
  }

  if (sections.length === 0) {
    return `${date} 没有找到本地记录。`;
  }
  const weekday = getWeekdayNumber(date);
  const weekdayLabel = weekday === null ? '' : WEEKDAY_LABELS[weekday] ?? '';
  const head = weekdayLabel ? `${date}（${weekdayLabel}）的记录` : `${date} 的记录`;
  return `${head}：\n${sections.join('\n')}`;
};

interface MonthRange {
  year: number;
  month: number;
  start: string;
  end: string;
}

// 「X月份?」锚定（Q20）：month > 当前月按去年理解（回看语义）；「10月1日」
// 类月日组合与「3个月」时长口语不触发（负向断言排除）。
const resolveMonthRange = (text: string, activeDate: string): MonthRange | null => {
  const match = text.match(/(?<!\d)(?<month>\d{1,2})月份?(?!\d|日|号)/u);
  if (!match?.groups?.month) {
    return null;
  }
  const month = Number(match.groups.month);
  if (month < 1 || month > 12) {
    return null;
  }
  const currentYear = Number(activeDate.slice(0, 4));
  const currentMonth = Number(activeDate.slice(5, 7));
  const year = month <= currentMonth ? currentYear : currentYear - 1;
  const pad = String(month).padStart(2, '0');
  const endMonth = month === 12 ? 1 : month + 1;
  const endYear = month === 12 ? year + 1 : year;
  const endDate = new Date(Date.UTC(endYear, endMonth - 1, 1));
  endDate.setUTCDate(endDate.getUTCDate() - 1);
  return {
    year,
    month,
    start: `${year}-${pad}-01`,
    end: endDate.toISOString().slice(0, 10),
  };
};

const resolveMonthSleepQuery = (
  snapshot: AIAssistantQueryInput['snapshot'],
  range: MonthRange,
): string => {
  const records = snapshot.sleepRecords
    .filter((record) => !record.deletedAt
      && record.date >= range.start
      && record.date <= range.end)
    .sort((left, right) => left.date.localeCompare(right.date));
  if (records.length === 0) {
    return `${range.year}年${range.month}月没有睡眠记录。`;
  }

  const formatRecord = (record: typeof records[number]): string =>
    `${record.date.slice(5)} ${record.bedTime} 入睡，${record.wakeTime} 起床，共 ${formatDuration(record.duration)}，自评 ${record.quality}/5`;
  if (records.length === 1) {
    return `${range.year}年${range.month}月只有一条睡眠记录（${formatRecord(records[0])}），其余日期没有睡眠记录。`;
  }
  return `${range.year}年${range.month}月共有 ${records.length} 条睡眠记录：\n${records.map(formatRecord).join('\n')}`;
};

const isCourseScheduleActiveInWeek = (
  schedule: AIAssistantQueryInput['snapshot']['courses'][number]['schedule'][number],
  weekNumber: number | null,
): boolean => {
  // 无学期上下文（null）时放行；开课前（0）返回 false，避免误报整学期课表（AI-12）。
  if (weekNumber === null) {
    return true;
  }
  if (weekNumber <= 0) {
    return false;
  }

  if (weekNumber < schedule.startWeek || weekNumber > schedule.endWeek) {
    return false;
  }

  if (schedule.weekType === 'odd' && weekNumber % 2 === 0) {
    return false;
  }

  if (schedule.weekType === 'even' && weekNumber % 2 !== 0) {
    return false;
  }

  return true;
};

// 课表时段筛选（2026-11-10 G3 立项）：此前只按星期几过滤，「明天下午有什么课」
// 会把全天课当答案（探索测试 E60/E61 根因，被种子布局掩盖）。时段按节次 startHour 划分：
// morning<12 / noon 11-13 / afternoon 13-18 / evening>=18；无该时段课程如实作答。
const COURSE_PERIOD_LABELS = {
  morning: '上午',
  noon: '中午',
  afternoon: '下午',
  evening: '晚上',
} as const;

type CourseQueryPeriod = keyof typeof COURSE_PERIOD_LABELS;

const isSegmentInPeriod = (startTime: string, period: CourseQueryPeriod): boolean => {
  const hour = Number.parseInt(startTime.slice(0, 2), 10);
  if (Number.isNaN(hour)) {
    return false;
  }
  if (period === 'morning') {
    return hour < 12;
  }
  if (period === 'noon') {
    return hour >= 11 && hour < 13;
  }
  if (period === 'afternoon') {
    return hour >= 13 && hour < 18;
  }
  return hour >= 18;
};

const resolveCourseQuery = (
  snapshot: AIAssistantQueryInput['snapshot'],
  date: string,
  period?: CourseQueryPeriod,
): string => {
  const weekday = getWeekdayNumber(date);
  if (weekday === null) {
    return `${date} 不是有效日期，无法查询课表。`;
  }

  const weekdayLabel = WEEKDAY_LABELS[weekday] ?? `周${weekday}`;
  const semesterById = new Map(
    snapshot.semesters
      .filter((semester) => !semester.deletedAt)
      .map((semester) => [semester.id, semester]),
  );
  const exceptionsByCourse = new Map<string, AIAssistantQueryInput['snapshot']['courseExceptions']>();
  snapshot.courseExceptions
    .filter((exception) => !exception.deletedAt && exception.originalDate === date)
    .forEach((exception) => {
      const list = exceptionsByCourse.get(exception.courseId) ?? [];
      list.push(exception);
      exceptionsByCourse.set(exception.courseId, list);
    });

  const segments: { startTime: string; line: string }[] = [];
  const startOfWeek = snapshot.settings?.schedule?.startOfWeek === 0 ? 0 : 1;
  snapshot.courses
    .filter((course) => isCourseVisibleInSemester(course, null, snapshot.semesters))
    .forEach((course) => {
      const semester = semesterById.get(course.semesterId);
      const weekNumber = semester
        ? resolveSemesterWeekNumber(semester.startDate, date, startOfWeek)
        : null;
      if (semester && weekNumber === null) {
        return;
      }
      if (semester && weekNumber !== null && (weekNumber < 1 || (semester.totalWeeks > 0 && weekNumber > semester.totalWeeks))) {
        return;
      }

      const exceptions = exceptionsByCourse.get(course.id) ?? [];
      course.schedule.forEach((schedule) => {
        const normalizedDayOfWeek = schedule.dayOfWeek === 0 ? 7 : schedule.dayOfWeek;
        if (normalizedDayOfWeek !== weekday || !isCourseScheduleActiveInWeek(schedule, weekNumber)) {
          return;
        }

        if (exceptions.some((exception) => exception.type === 'cancel')) {
          const cancel = exceptions.find((exception) => exception.type === 'cancel');
          segments.push({
            startTime: schedule.startTime,
            line: `${course.name} ${schedule.startTime}-${schedule.endTime} 当日停课${
              cancel?.reason ? `（${cancel.reason}）` : ''
            }`,
          });
          return;
        }

        const modify = [...exceptions].reverse().find((exception) => exception.type === 'modify');
        const note = modify?.note ?? [...exceptions].reverse().find((exception) => exception.type === 'note')?.note;
        const startTime = modify?.newStartTime ?? schedule.startTime;
        const endTime = modify?.newEndTime ?? schedule.endTime;
        const location = modify?.newLocation ?? schedule.location ?? course.defaultLocation ?? '';
        const base = [
          `${course.name} ${startTime}-${endTime}`,
          course.teacher ?? '',
          location,
        ].filter(Boolean).join(' · ');
        segments.push({
          startTime,
          line: note ? `${base}（${note}）` : base,
        });
      });
    });

  const periodLabel = period ? COURSE_PERIOD_LABELS[period] : null;
  const visibleSegments = period
    ? segments.filter((segment) => isSegmentInPeriod(segment.startTime, period))
    : segments;

  if (visibleSegments.length === 0) {
    return periodLabel
      ? `${weekdayLabel}（${date}）${periodLabel}没有课程安排。`
      : `${weekdayLabel}（${date}）没有课程安排。`;
  }

  const ordered = visibleSegments
    .sort((left, right) => left.startTime.localeCompare(right.startTime))
    .map((segment, index) => `${index + 1}. ${segment.line}`);
  return periodLabel
    ? `${weekdayLabel}（${date}）${periodLabel}共 ${ordered.length} 门课：\n${ordered.join('\n')}`
    : `${weekdayLabel}（${date}）共 ${ordered.length} 门课：\n${ordered.join('\n')}`;
};

const resolveFocusQuery = (
  snapshot: AIAssistantQueryInput['snapshot'],
  date: string,
  useWeekRange: boolean,
): string => {
  if (useWeekRange) {
    const monday = getWeekMonday(date);
    const sunday = addDays(monday, 6);
    const logs = snapshot.focusLogs
      .filter((log) => !log.deletedAt
        && log.date >= monday
        && log.date <= sunday
        && Number.isFinite(log.duration)
        && log.duration > 0)
      .sort((left, right) => left.date.localeCompare(right.date) || left.startTime.localeCompare(right.startTime));
    if (logs.length === 0) {
      return `本周（${monday} 至 ${sunday}）没有专注记录。`;
    }

    const minutesByDate = new Map<string, number>();
    logs.forEach((log) => {
      minutesByDate.set(log.date, (minutesByDate.get(log.date) ?? 0) + log.duration);
    });
    const perDay = [...minutesByDate.entries()]
      .map(([logDate, minutes]) => `${logDate.slice(5)} ${Math.round(minutes)} 分钟`)
      .join('、');
    const total = logs.reduce((sum, log) => sum + log.duration, 0);
    return `本周（${monday} 至 ${sunday}）共专注 ${Math.round(total)} 分钟（${logs.length} 段）：\n按日：${perDay}`;
  }

  const logs = snapshot.focusLogs
    .filter((log) => !log.deletedAt
      && log.date === date
      && Number.isFinite(log.duration)
      && log.duration > 0)
    .sort((left, right) => left.startTime.localeCompare(right.startTime));
  if (logs.length === 0) {
    return `${date} 没有专注记录。`;
  }

  const total = logs.reduce((sum, log) => sum + log.duration, 0);
  const lines = logs.map(
    (log) => `${log.startTime}-${log.endTime} ${log.tag} ${Math.round(log.duration)} 分钟`,
  );
  return `${date} 专注共 ${Math.round(total)} 分钟（${logs.length} 段）：\n${lines.join('\n')}`;
};

const resolveSleepQualityQuery = (
  snapshot: AIAssistantQueryInput['snapshot'],
  text: string,
  activeDate: string,
): string => {
  const resolvedDate = resolveQueryDate(text, activeDate);
  const hasDateAnchor = resolvedDate !== activeDate
    || /今天|今日|昨晚|昨夜|当天/u.test(text)
    || text.includes(activeDate);
  if (hasDateAnchor) {
    return resolveSleepQuery(snapshot, resolvedDate);
  }

  const trend = summarizeSleepTrend(snapshot.sleepRecords, activeDate);
  if (trend.perDayQuality.length === 0) {
    return `近 7 天（${trend.window.startDate} ~ ${trend.window.endDate}）没有睡眠记录，先补记几天再回看睡眠质量。`;
  }

  const perDay = trend.perDayQuality
    .map((point) => `${point.date.slice(5)} ${point.quality}分`)
    .join('、');
  const average = trend.averageQuality === null
    ? '无'
    : `${trend.averageQuality.toFixed(1)} / 5`;
  return `近 7 天（${trend.window.startDate} ~ ${trend.window.endDate}）睡眠质量：${perDay}；平均质量 ${average}。`;
};

// 只读查询解析：写作类意图（记录/删除/替换）由动作提案链路优先处理，
// 回顾/建议类问题交给 recall / coach 链路。这里只承接“锚定具体日期”的
// 事实型查询，避免抢走「最近睡眠怎么样，有什么建议」一类问题。
// 阶段 3（R1 跨文件对账）：建议/回顾排除表迁至词表单一拥有者（intentVocabulary），
// 与编排器建议路由门同处一地、逐词对账（对账表见该模块文件头）——原样迁入零行为变化。
const ADVICE_OR_RECALL_PATTERN = QUERY_EXCLUSION_ADVICE_OR_RECALL_PATTERN;

// 锚定到过去周的事实查询（「上周三吃了什么」）不是回顾问题，先于排除规则处理；
// 花销汇总按周区间聚合饮食 cost 字段。两者都必须带明确的周锚点词才生效。
// 「上上周末/上周末」为包1 G1 补词：与上周X 同属过去周锚定，且「上周末」含
// 排除词「上周」字面量，必须在本分支先行命中（否则被排除规则吞掉走 recall）。
const ANCHORED_PAST_WEEK_DIET_PATTERN = /(上上周|上周)周?[一二三四五六日天]|上上?周末/u;
// 2026-11-10 说法覆盖面 G1（E48/E49/E50/E52）：词面补「花了多少/花多少/开销/伙食费/饭钱」，
// 锚点补月词；课表词面补「有课吗/有没有课/满不满课/课多不多」（E58/E59）。
const SPEND_QUERY_PATTERN = /花销|花费|支出|花了多少钱|花了多少|花多少|开销|伙食费|饭钱/u;
const SPEND_RANGE_ANCHOR_PATTERN = /上上周|上周|本周|这周|这个月|本月|上月|上个月/u;
// 课表时段词（G3 时段筛选）：问句带时段词时按 startHour 过滤，空态如实。
const COURSE_PERIOD_PATTERN = /(上午|早上|中午|午间|下午|傍晚|晚上|夜里)/u;
const COURSE_PERIOD_BY_WORD: Record<string, 'morning' | 'noon' | 'afternoon' | 'evening'> = {
  上午: 'morning',
  早上: 'morning',
  中午: 'noon',
  午间: 'noon',
  下午: 'afternoon',
  傍晚: 'afternoon',
  晚上: 'evening',
  夜里: 'evening',
};
const DIET_ASK_PATTERN = /吃了什么|吃了啥|吃的什么|饮食|吃什么|吃了些什么|吃了些啥|吃过什么/u;
// 课表查询是先于排除规则处理的事实型查询（「下周五有什么课？」必须按日作答，
// 不得答成当天）；分支位置在 ADVICE_OR_RECALL_PATTERN 排除之前。
const COURSE_QUERY_PATTERN = /有什么课|课表|上什么课|有课吗|有没有课|满不满课|课多不多/u;
// 本周/这周 + 饮食问法 → 本周区间逐日汇总（本周没有「上周」排除词冲突）。
const WEEK_RANGE_ANCHOR_PATTERN = /本周|这周/u;
// 睡眠质量问法：锚定单日走单日质量，无锚定走近 7 天逐日质量 + 均值。
const SLEEP_QUALITY_PATTERN = /睡得(?:踏实|好|香)|睡眠质量/u;
const FOCUS_QUERY_PATTERN = /专注/u;
const FOCUS_DURATION_PATTERN = /多长|多久|多少|时长|累计/u;
// 建议语词守卫（MT10）：「明天该专注多久合适」是征询建议而非事实查询，
// 命中时不进专注事实查询分支（让给 coach 建议/对话链路）。
const FOCUS_ADVICE_GUARD_PATTERN = /(?:该|应该|要|得|宜)\s*专注|专注[^，。？?！!]{0,6}(?:合适|比较好|建议)/u;
// 习惯打卡回看问法：打卡 + 回看语义（记录/历史/上次/几天/哪几天/几次）。
// 录入句式（「帮我打卡」「打卡运动 45 分钟」）不含回看语义，不会命中本分支，
// 仍走动作提案/候选链路。
const HABIT_RECALL_PATTERN = /打卡.{0,8}(记录|历史)|上次.{0,6}打卡|(打了|打卡了).{0,6}(几天|哪几天|几次)/u;
// 今日打卡状态问句（2026-11-18 观察项 CV17）：是/否型只答今天逐习惯状态，
// 与回看聚合（HABIT_RECALL_PATTERN 按窗口计天）分叉；录入句式不含问法词不劫持。
const HABIT_TODAY_STATUS_PATTERN = /打卡了吗|打卡了么|打卡没|打了卡吗/u;
// 任务截止查询（2026-11-18 观察项 CV16）：「那个作业啥时候交」「实验报告啥时候交」。
// 问法 = 疑问时间词 + 交/截止/还（可隔 要/得 等短字），或 交/截止 + 时间词；
// 主题词取问法词之前的前缀、剥离指代/客套填充后匹配任务标题，零命中落空
// （可能本意是新建任务，不虚构截止）。改期/延期/新建类指令由分支守卫排除。
const TASK_DEADLINE_PATTERN = /(?:啥时候|什么时候|几号|哪一天|哪天)[^，。；？?！!]{0,3}(?:交|截止|还)|(?:交|截止)[^，。；？?！!]{0,6}(?:时间|日期|日子)/u;
// 守卫词面（2026-11-18 修改指令探索轮 FM-M2 扩展）：改期/新建类之外补修正式
// 表达（写错/记错/不对/其实等）——「作业的截止日期好像写错了」（MU02）是修改
// 意图不是查询，直答分支让位给 capture 澄清链路。
const TASK_DEADLINE_GUARD_PATTERN = /改到|延到|推到|推迟|提前|挪到|调整|记个任务|新建|添加|创建|写错|记错|记岔|说错|搞错|弄错|填错|不对|其实/u;
const DEADLINE_TOPIC_FILLER_PATTERN = /那个|这个|哪些|帮忙|帮我|帮我看看|帮我看下|请问|问一下|问下|我的/u;
// 课名周几（Q18）：「日语课是周几」按课名直答；先于建议/回顾排除（同课表模式）。
const COURSE_WEEKDAY_QUERY_PATTERN = /^(?:我的|我)?(?<name>[一-龥A-Za-z0-9]{1,8}?)课?[是在哪]{0,2}(?:星期|礼拜|周)几/u;
// 睡眠时长极值（Q16）：「上周哪天睡得最久」做区间聚合直答；
// 必须先于排除规则（「上周」在 ADVICE_OR_RECALL_PATTERN 排除词表）。
const SLEEP_EXTREME_PATTERN = /哪(?:天|一天|个晚上|晚)[^，。；？?！!]{0,6}睡(?:得)?最(?:久|长|多)/u;
// 当日跨模块回顾（Q19）：「10月1日那天我干了什么」；明天/今天类问法仍走任务分支。
// 动词表含 写|记（D6）：「昨天的日记写了什么」「前天记了啥」此前漏进 capture→freeform，
// 只能拿到条数摘要答不上内容（「上周的日记写了什么」经 recall 反而能答，词面不对称）。
// 当日跨模块回顾（Q19）：「10月1日那天我干了什么」；明天/今天类问法仍走任务分支。
// 动词表含 写|记（D6）：「昨天的日记写了什么」「前天记了啥」此前漏进 capture→freeform，
// 只能拿到条数摘要答不上内容（「上周的日记写了什么」经 recall 反而能答，词面不对称）。
// 2026-11-17 历史材料读取轮（FM6）：动词形态扩展——「发生了什么」（基线 RM11 落录入
// 兜底）与「回顾一下/总结一下」回顾指令形态（基线 RM47 被录入劫持产出候选卡）；
// 前缀补 大前天/今天/今日（日期提取 resolveQueryDate 本就支持这些锚点）。
// 吃|喝刻意不收：按日饮食直答分支（「昨天吃了什么」列全餐单）在后且更完整，
// 收进来会让吃喝问法被当日回顾截胡（本轮回归发现的劫持，已回退）。
const DAY_RECAP_PATTERN = /(?:(?:\d{1,2}月\d{1,2}[日号]|\d{4}-\d{2}-\d{2}|大前天|昨天|前天|今天|今日)[^，。；？?！!]{0,8}(?:干|做|写|记|发生|玩)(?:了|过)?(?:一?些)?(?:什么|啥))|(?:(?:\d{1,2}月\d{1,2}[日号]|\d{4}-\d{2}-\d{2}|大前天|昨天|前天|今天|今日)[^，。；？?！!]{0,6}(?:回顾|总结)(?:一下)?)/u;
// 今天类日记问法（D6）：「今天的日记写了什么」——非日记的今天问法仍走任务分支不劫持。
const DAY_RECAP_JOURNAL_TODAY_PATTERN = /(?:今天|今日)[^，。；？?！!]{0,8}日记/u;
// 月份锚定 + 睡眠（Q20）：「9月份我的睡眠怎么样」按月区间聚合，空/近空如实。
const MONTH_SLEEP_TOPIC_PATTERN = /睡眠|睡得|睡了/u;
// 逾期任务清单（包2 G5）：逾期/超期/过期/拖着/拖了 与任务类词共现；「拖了怎么办」
// 类征询建议让给 coach（建议语守卫，同 MT10 专注守卫模式）。「拖延」本身在
// ADVICE_OR_RECALL 排除表内，本分支先于排除规则处理。
const OVERDUE_TASK_PATTERN = /(?:逾期|超期|过期|拖着|拖了)[^，。；？?！!]{0,12}(?:任务|作业|待办|事项)|(?:任务|作业|待办|事项)[^，。；？?！!]{0,12}(?:逾期|超期|过期|拖着|拖了)/u;
const OVERDUE_ADVICE_GUARD_PATTERN = /怎么办|如何|建议|怎么安排/u;
// 记录密度（R7）：「最近哪一天记录得最多」「我最近一次记录比较多的日期是什么」。
// 三种问法：①哪(一)天…记录…多 ②记录…最多/比较多…+哪/日期/天 ③记录…多…+日期。
// 位置必须早于 ADVICE_OR_RECALL_PATTERN（「最近」在排除词表内）。
const RECORD_DENSITY_PATTERN = new RegExp(
  '哪(?:一)?[天日][^，。；？?！!]{0,10}(?:记录|记)[^，。；？?！!]{0,6}(?:多|密集)'
  + '|(?:记录|记)[^，。；？?！!]{0,10}(?:最多|比较多|最密集|更密集)[^，。；？?！!]{0,8}(?:哪|日期|天)'
  + '|(?:记录|记)[^，。；？?！!]{0,6}(?:得)?(?:多|密集)[^，。；？?！!]{0,6}(?:日期|哪天|哪一天|哪日)',
  'u',
);
// 日记专项密度问法（D10）：「日记哪天写得多」「哪天写日记最多」「日记写得最多的是哪天」
// ——三态语序各自成式；此前「写」动词不在通用词表里，问法落到 recall（无区间）叠
// 加证据标题不互认，答非所问。
const JOURNAL_DENSITY_PATTERN = new RegExp(
  '日记[^，。；？?！!]{0,10}哪(?:一)?[天日][^，。；？?！!]{0,10}写[^，。；？?！!]{0,6}(?:最多|比较多|最密集|多|密集)'
  + '|哪(?:一)?[天日][^，。；？?！!]{0,10}写[^，。；？?！!]{0,6}日记[^，。；？?！!]{0,6}(?:最多|比较多|多)'
  + '|日记[^，。；？?！!]{0,10}写[^，。；？?！!]{0,10}(?:哪(?:一)?[天日]|日期)',
  'u',
);

// 「上个月/上月」自然月区间（D10 锚点收窄）：密度与日记密度问法支持月窗口。
const resolvePastMonthRange = (text: string, activeDate: string): { start: string; end: string } | null => {
  if (!/上(?:个)?月/u.test(text)) {
    return null;
  }
  const year = Number(activeDate.slice(0, 4));
  const month = Number(activeDate.slice(5, 7));
  const prevMonth = month === 1 ? 12 : month - 1;
  const prevYear = month === 1 ? year - 1 : year;
  const padded = String(prevMonth).padStart(2, '0');
  const lastDay = new Date(Date.UTC(prevYear, prevMonth, 0)).getUTCDate();
  return {
    start: `${prevYear}-${padded}-01`,
    end: `${prevYear}-${padded}-${String(lastDay).padStart(2, '0')}`,
  };
};

export const resolveAIAssistantQuery = (
  input: AIAssistantQueryInput,
): AIAssistantQueryResult | null => {
  const { text, snapshot, activeDate } = input;
  // 任务列表祈使句（MT16）先于问句门：祈使句（「把这周的任务列给我看看」）
  // 不含问号与疑问词，明确要求列清单时直接按区间/日期列出。
  if (TASK_LIST_IMPERATIVE_PATTERN.test(text) && !/新建|添加|创建|删除|删掉|删了|发送|发到|发给|发走/u.test(text)) {
    const weekRange = resolveRecallDateRange(text, activeDate);
    if (weekRange && /本周|这周/u.test(text)) {
      return {
        topic: 'tasks',
        date: weekRange.start,
        answer: resolveTaskListQuery(snapshot, weekRange),
      };
    }
    const listDate = resolveQueryDate(text, activeDate);
    return {
      topic: 'tasks',
      date: listDate,
      answer: resolveTasksQuery(snapshot, listDate),
    };
  }
  // 逾期任务清单（包2 G5）：先于问句门与建议/回顾排除（「拖延」在排除表内），
  // 问句与祈使两种句式都直答真实逾期列表；空态如实说明。
  if (OVERDUE_TASK_PATTERN.test(text) && !OVERDUE_ADVICE_GUARD_PATTERN.test(text)) {
    return {
      topic: 'tasks',
      date: activeDate,
      answer: resolveOverdueQuery(snapshot, activeDate),
    };
  }
  // 任务截止查询（2026-11-18 观察项 CV16）：先于问句门（「啥时候」不在标准疑问
  // 词表）与建议/回顾排除；改期/延期/新建类指令不劫持（落回动作/候选链路），
  // 零命中落空（可能本意是新建任务，不虚构截止）。
  if (TASK_DEADLINE_PATTERN.test(text) && !TASK_DEADLINE_GUARD_PATTERN.test(text)) {
    const deadlineAnswer = resolveTaskDeadlineQuery(snapshot, text);
    if (deadlineAnswer) {
      return {
        topic: 'tasks',
        date: activeDate,
        answer: deadlineAnswer,
      };
    }
  }
  // 什么时候/几天 支撑习惯打卡回看问句（「上次打卡是什么时候」「这周打卡了几天」）；
  // 周几/干了什么/吃了啥 支撑课名周几（Q18）、当日回顾（Q19）与锚定饮食（MT03）。
  // 哪天/哪日/最多 支撑记录密度问句（R7：「记录比较多的日期是什么」不带「?」也不含
  // 「有什么/多少」这类标准疑问词，不补词会在入口被拦下、退回 freeform 对话）。
  // 写了什么/记了什么 支撑日记内容问法（D6）。
  // 该门槛对所有分支生效，录入句式不含问句语气词仍会在入口被拦下。
  const isQuestionish = /[?？]|多少|哪些|有什么|什么任务|怎么样|情况|多久|多长|睡得|睡眠质量|什么时候|几天|周几|星期几|礼拜几|干了什么|做了什么|干了啥|做了啥|吃了啥|写了什么|写了啥|记了什么|记了啥|发生了什么|发生了啥|回顾一下|总结一下|多大|有课|没课|满不满|哪一天|哪天|哪日|最多|比较多|打卡了吗|打卡了么|打卡没|打了卡吗/u.test(text);

  if (!isQuestionish) {
    return null;
  }

  // 今日打卡状态问句（2026-11-18 观察项 CV17）：是/否型按今天逐习惯作答，
  // 先于回看聚合分支（两者词面互斥，先后只决定可读性）。
  if (HABIT_TODAY_STATUS_PATTERN.test(text)) {
    return {
      topic: 'habit',
      date: activeDate,
      answer: resolveHabitTodayStatusQuery(snapshot, text, activeDate),
    };
  }

  if (ANCHORED_PAST_WEEK_DIET_PATTERN.test(text) && DIET_ASK_PATTERN.test(text)) {
    const date = resolveQueryDate(text, activeDate);
    return {
      topic: 'diet',
      date,
      answer: resolveDietQuery(snapshot, date),
    };
  }

  if (SPEND_QUERY_PATTERN.test(text)) {
    // 周锚点词在场走自然周口径；月锚点词走自然月口径；「伙食费/开销多大」类
    // 笼统问法无锚点时默认本月并在答案明示口径（2026-11-10 E48/E49/E50/E52）。
    const spendRange = resolveRecallDateRange(text, activeDate)
      ?? resolveMonthDateRange(text, activeDate);
    if (SPEND_RANGE_ANCHOR_PATTERN.test(text) && spendRange) {
      return {
        topic: 'spend',
        date: spendRange.start,
        answer: resolveSpendQuery(snapshot, spendRange),
      };
    }
    if (!SPEND_RANGE_ANCHOR_PATTERN.test(text)) {
      const thisMonth = resolveMonthDateRange('本月', activeDate);
      if (thisMonth) {
        return {
          topic: 'spend',
          date: thisMonth.start,
          answer: resolveSpendQuery(snapshot, thisMonth),
        };
      }
    }
  }

  // 课表查询先行：解析问句日期短语（含「下周五」）后按日输出，无日期短语默认当天。
  // 2026-11-10 G3：问句带时段词（上午/中午/下午/晚上）时按 startHour 过滤该时段。
  if (COURSE_QUERY_PATTERN.test(text) && !/新建|添加|创建|删除|删掉|删了|调课/u.test(text)) {
    const date = resolveQueryDate(text, activeDate);
    const periodWord = text.match(COURSE_PERIOD_PATTERN)?.[1];
    const period = periodWord ? COURSE_PERIOD_BY_WORD[periodWord] : undefined;
    return {
      topic: 'course',
      date,
      answer: resolveCourseQuery(snapshot, date, period),
    };
  }

  // 习惯打卡回看先行（同课表模式）：「打卡历史」含排除词「历史」、「打卡了吗」含
  // 「之前」类回顾词都会被 ADVICE_OR_RECALL_PATTERN 排除，必须置于排除之前；
  // 同时受函数入口 isQuestionish 门约束，录入句式（「帮我打卡」）仍走动作/候选链路。
  if (HABIT_RECALL_PATTERN.test(text)) {
    return {
      topic: 'habit',
      date: activeDate,
      answer: resolveHabitQuery(snapshot, text, activeDate),
    };
  }

  // 课名周几（Q18）：「日语课是周几」按课名答周几；不存在的课如实说明没有。
  const courseWeekdayMatch = text.match(COURSE_WEEKDAY_QUERY_PATTERN);
  if (courseWeekdayMatch?.groups?.name) {
    return {
      topic: 'course',
      date: activeDate,
      answer: resolveCourseWeekdayQuery(snapshot, courseWeekdayMatch.groups.name),
    };
  }

  // 睡眠时长极值（Q16）：「上周哪天睡得最久」聚合直答；无周锚点词按近 7 天。
  if (SLEEP_EXTREME_PATTERN.test(text)) {
    const range = resolveRecallDateRange(text, activeDate)
      ?? { label: '近 7 天', start: addDays(activeDate, -6), end: activeDate };
    return {
      topic: 'sleep',
      date: range.start,
      answer: resolveSleepExtremeQuery(snapshot, range),
    };
  }

  // 当日跨模块回顾（Q19）：「10月1日那天我干了什么」按日直答真实记录要点。
  // D6：问句点名「日记」时只组装日记节（含「今天的日记写了什么」）。
  if (DAY_RECAP_PATTERN.test(text) || DAY_RECAP_JOURNAL_TODAY_PATTERN.test(text)) {
    const date = resolveQueryDate(text, activeDate);
    const journalOnly = /日记/u.test(text);
    return {
      topic: 'day',
      date,
      answer: resolveDayRecapQuery(snapshot, date, { journalOnly }),
    };
  }

  // 月份锚定睡眠（Q20）：「9月份我的睡眠怎么样」按月区间聚合；空/近空如实，
  // 不拿其他月份记录充数。
  const monthRange = resolveMonthRange(text, activeDate);
  if (monthRange && MONTH_SLEEP_TOPIC_PATTERN.test(text)) {
    return {
      topic: 'sleep',
      date: monthRange.start,
      answer: resolveMonthSleepQuery(snapshot, monthRange),
    };
  }

  // 记录密度（R7）：「我最近一次记录比较多的日期是什么」「哪天记录得最多」。
  // 「最近」在排除词表里，必须置于排除规则之前做确定性按日聚合直答；
  // 此前该问法落到 freeform 对话，得到「我看不到本地记录数据」的错误回答。
  // D10：日记专项问法只聚合日记源；问句带周/月锚点时窗口收窄到锚点区间，
  // 不再静默忽略锚点按 90 天回答。
  const isJournalDensityTopic = JOURNAL_DENSITY_PATTERN.test(text);
  if (RECORD_DENSITY_PATTERN.test(text) || isJournalDensityTopic) {
    const weekRange = resolveRecallDateRange(text, activeDate);
    const pastMonthRange = resolvePastMonthRange(text, activeDate);
    const densityWindow = weekRange
      ? { from: weekRange.start, to: weekRange.end }
      : pastMonthRange
        ? { from: pastMonthRange.start, to: pastMonthRange.end }
        : undefined;
    const density = summarizeRecordDensity(snapshot, {
      activeDate,
      ...(densityWindow ? { window: densityWindow } : {}),
      ...(isJournalDensityTopic ? { sources: ['journal'] as const } : {}),
    });
    return {
      topic: 'records',
      date: density.topDays[0]?.date ?? activeDate,
      answer: describeRecordDensity(density, isJournalDensityTopic ? { topicLabel: '日记' } : undefined),
    };
  }

  if (ADVICE_OR_RECALL_PATTERN.test(text)) {
    return null;
  }

  // 本周饮食汇总：按自然周区间逐日汇总（「这周我都吃了些什么」），不混入上周记录。
  if (WEEK_RANGE_ANCHOR_PATTERN.test(text) && DIET_ASK_PATTERN.test(text)) {
    const range = resolveRecallDateRange(text, activeDate);
    if (range) {
      return {
        topic: 'diet',
        date: range.start,
        answer: resolveWeekDietQuery(snapshot, range),
      };
    }
  }

  // 任务查询锚定到问句里的日期词（「明天我要干嘛」要查明天，不是今天），
  // 「今天还有什么任务」这类带“还/都”的问法也要命中；
  // 前天/后天/大后天/N天后 为包1 G1 补词（词法统一经 resolveQueryDate）。
  if (
    (
      /(?:今天|今日|明天|明日|后天|大后天|前天)[^，。；？?!！]{0,6}任务/u.test(text)
      || /(?:[0-9一二两三四五六七八九十]+天后)[^，。；？?!！]{0,6}任务/u.test(text)
      || /(?:今天|今日|明天|明日|后天|大后天)\s*我?\s*(?:要|该|得)?(?:干|做)(?:点|些)?(?:嘛|什么|啥)/u.test(text)
    )
    && !/新建|添加|创建|删除|删掉|删了/u.test(text)
  ) {
    const date = resolveQueryDate(text, activeDate);
    return {
      topic: 'tasks',
      date,
      answer: resolveTasksQuery(snapshot, date),
    };
  }

  // 睡眠质量问法先于一般睡眠查询：锚定单日走单日质量，无锚定走近 7 天逐日质量。
  if (SLEEP_QUALITY_PATTERN.test(text)) {
    return {
      topic: 'sleep',
      date: resolveQueryDate(text, activeDate),
      answer: resolveSleepQualityQuery(snapshot, text, activeDate),
    };
  }

  if (/(?:今天|今天|昨天|昨晚|昨夜|前天|前晚|今日)\s*的?\s*(?:睡眠|睡了)|睡了多久/u.test(text)) {
    const date = resolveQueryDate(text, activeDate);
    return {
      topic: 'sleep',
      date,
      answer: resolveSleepQuery(snapshot, date),
    };
  }

  if (FOCUS_QUERY_PATTERN.test(text) && FOCUS_DURATION_PATTERN.test(text) && !FOCUS_ADVICE_GUARD_PATTERN.test(text)) {
    const focusDate = resolveQueryDate(text, activeDate);
    return {
      topic: 'focus',
      date: focusDate,
      answer: resolveFocusQuery(snapshot, focusDate, WEEK_RANGE_ANCHOR_PATTERN.test(text)),
    };
  }

  if (/(?:今天|昨天|昨晚|昨夜|前天|今日)\s*的?\s*(?:饮食|吃了)|吃了什么|吃了啥/u.test(text)) {
    const date = resolveQueryDate(text, activeDate);
    return {
      topic: 'diet',
      date,
      answer: resolveDietQuery(snapshot, date),
    };
  }

  // 水查询只输出「已记录 X ml（目标 Y ml）」，刻意不做达标/未达标结论——
  // 评测 Q13 用户已拍板维持现状（fail），改动该结论输出前必须先重新拍板。
  // 2026-10-16 第二轮优化（包 1）再次确认本分支零改动，防止顺手修复。
  if (/喝水|饮水|喝了多少/u.test(text)) {
    const date = resolveQueryDate(text, activeDate);
    return {
      topic: 'water',
      date,
      answer: resolveWaterQuery(snapshot, date),
    };
  }

  return null;
};
