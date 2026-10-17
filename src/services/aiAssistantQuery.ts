import type { DBData } from '../types';
import type { RecallDateRange } from '../shared/ai/recallDateRange';
import {
  WEEKDAY_INDEX,
  addDays,
  getWeekMonday,
  resolveRecallDateRange,
} from '../shared/ai/recallDateRange';
import { summarizeSleepTrend } from './wellnessTrends';
import { getTaskDateRangeViews } from './recurringTaskRangeSummary';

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
  >;
  activeDate: string;
}

export interface AIAssistantQueryResult {
  topic: 'tasks' | 'sleep' | 'diet' | 'water' | 'spend' | 'focus' | 'course' | 'habit';
  date: string;
  answer: string;
}

const WEEKDAY_CHARS = '([一二三四五六日天])';

const resolveQueryDate = (
  text: string,
  activeDate: string,
): string => {
  // 周锚定问法：上上周X(-2周) / 上周X(-1周) / 下下周X(+2周) / 下周X(+1周) /
  // 这周周?X(本周)。注意「下下周」必须先于「下周」匹配（字面量包含）。
  const anchoredWeekday = text.match(new RegExp(
    `上上周周?${WEEKDAY_CHARS}|上周周?${WEEKDAY_CHARS}|下下周周?${WEEKDAY_CHARS}|下周周?${WEEKDAY_CHARS}|这周周?${WEEKDAY_CHARS}`,
    'u',
  ));
  if (anchoredWeekday) {
    const monday = getWeekMonday(activeDate);
    const WEEK_OFFSETS = [-14, -7, 14, 7, 0];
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
  if (/昨天|昨晚|昨夜/u.test(text)) {
    return addDays(activeDate, -1);
  }
  if (/明天|明日/u.test(text)) {
    return addDays(activeDate, 1);
  }
  const explicit = text.match(/(?<date>\d{4}-\d{2}-\d{2})/u);
  if (explicit?.groups?.date) {
    return explicit.groups.date;
  }
  // 裸「周X」（无上/下/这前缀）：自锚点日起最近一次该星期几（含当天），
  // 与 taskDateResolution 的裸周X兜底同一语义。
  const bareWeekday = text.match(new RegExp(`周${WEEKDAY_CHARS}`, 'u'));
  if (bareWeekday?.[1]) {
    const anchor = new Date(`${activeDate}T00:00:00.000Z`);
    const currentWeekday = anchor.getUTCDay() === 0 ? 7 : anchor.getUTCDay();
    const offset = (WEEKDAY_INDEX[bareWeekday[1]] - currentWeekday + 7) % 7;
    return addDays(activeDate, offset);
  }
  const short = text.match(/(?<short>\d{2}-\d{2})/u);
  if (short?.groups?.short) {
    return `${activeDate.slice(0, 4)}-${short.groups.short}`;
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

const resolveHabitQuery = (
  snapshot: AIAssistantQueryInput['snapshot'],
  text: string,
  activeDate: string,
): string => {
  // 问句点名了习惯时只答该习惯；没点名则聚合全部打卡记录（按去重日期计天）。
  const namedHabit = snapshot.habits
    .filter((habit) => !habit.deletedAt)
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
  const dayRecord = snapshot.waterRecords.find((item) => item.date === date);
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

const isCourseScheduleActiveInWeek = (
  schedule: AIAssistantQueryInput['snapshot']['courses'][number]['schedule'][number],
  weekNumber: number,
): boolean => {
  // 无学期上下文（week 0）时按全周有效处理，与 contextPack 口径一致。
  if (weekNumber <= 0) {
    return true;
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

const resolveCourseQuery = (
  snapshot: AIAssistantQueryInput['snapshot'],
  date: string,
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
  snapshot.courses
    .filter((course) => !course.deletedAt)
    .forEach((course) => {
      const semester = semesterById.get(course.semesterId);
      let weekNumber = 0;
      if (semester) {
        const dateValue = Date.parse(`${date}T00:00:00.000Z`);
        const startValue = Date.parse(`${semester.startDate}T00:00:00.000Z`);
        if (!Number.isNaN(dateValue) && !Number.isNaN(startValue) && dateValue >= startValue) {
          weekNumber = Math.floor((dateValue - startValue) / (24 * 60 * 60 * 1000) / 7) + 1;
        }
      }

      const exceptions = exceptionsByCourse.get(course.id) ?? [];
      course.schedule.forEach((schedule) => {
        if (schedule.dayOfWeek !== weekday || !isCourseScheduleActiveInWeek(schedule, weekNumber)) {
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

        const modify = exceptions.find((exception) => exception.type === 'modify');
        const note = modify?.note ?? exceptions.find((exception) => exception.type === 'note')?.note;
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

  if (segments.length === 0) {
    return `${weekdayLabel}（${date}）没有课程安排。`;
  }

  const lines = segments
    .sort((left, right) => left.startTime.localeCompare(right.startTime))
    .map((segment, index) => `${index + 1}. ${segment.line}`);
  return `${weekdayLabel}（${date}）共 ${lines.length} 门课：\n${lines.join('\n')}`;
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
  const hasDateAnchor = /昨天|昨晚|昨夜|前天|上周|上上周|\d{4}-\d{2}-\d{2}|\d{2}-\d{2}/u.test(text);
  if (hasDateAnchor) {
    return resolveSleepQuery(snapshot, resolveQueryDate(text, activeDate));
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
const ADVICE_OR_RECALL_PATTERN = /建议|怎么办|如何|规划|为什么|拖延|复盘|分析|最近|趋势|上周|以前|之前|历史/u;

// 锚定到过去周的事实查询（「上周三吃了什么」）不是回顾问题，先于排除规则处理；
// 花销汇总按周区间聚合饮食 cost 字段。两者都必须带明确的周锚点词才生效。
const ANCHORED_PAST_WEEK_DIET_PATTERN = /(上上周|上周)周?[一二三四五六日天]/u;
const SPEND_QUERY_PATTERN = /花销|花费|支出|花了多少钱/u;
const SPEND_RANGE_ANCHOR_PATTERN = /上上周|上周|本周|这周/u;
const DIET_ASK_PATTERN = /吃了什么|吃了啥|吃的什么|饮食|吃什么|吃了些什么|吃了些啥|吃过什么/u;
// 课表查询是先于排除规则处理的事实型查询（「下周五有什么课？」必须按日作答，
// 不得答成当天）；分支位置在 ADVICE_OR_RECALL_PATTERN 排除之前。
const COURSE_QUERY_PATTERN = /有什么课|课表|上什么课/u;
// 本周/这周 + 饮食问法 → 本周区间逐日汇总（本周没有「上周」排除词冲突）。
const WEEK_RANGE_ANCHOR_PATTERN = /本周|这周/u;
// 睡眠质量问法：锚定单日走单日质量，无锚定走近 7 天逐日质量 + 均值。
const SLEEP_QUALITY_PATTERN = /睡得(?:踏实|好|香)|睡眠质量/u;
const FOCUS_QUERY_PATTERN = /专注/u;
const FOCUS_DURATION_PATTERN = /多长|多久|多少|时长|累计/u;
// 习惯打卡回看问法：打卡 + 回看语义（记录/历史/上次/几天/哪几天/几次）。
// 录入句式（「帮我打卡」「打卡运动 45 分钟」）不含回看语义，不会命中本分支，
// 仍走动作提案/候选链路。
const HABIT_RECALL_PATTERN = /打卡.{0,8}(记录|历史)|上次.{0,6}打卡|(打了|打卡了).{0,6}(几天|哪几天|几次)/u;

export const resolveAIAssistantQuery = (
  input: AIAssistantQueryInput,
): AIAssistantQueryResult | null => {
  const { text, snapshot, activeDate } = input;
  // 什么时候/几天 支撑习惯打卡回看问句（「上次打卡是什么时候」「这周打卡了几天」），
  // 该门槛对所有分支生效，录入句式不含问句语气词仍会在入口被拦下。
  const isQuestionish = /[?？]|多少|哪些|有什么|什么任务|怎么样|情况|多久|多长|睡得|睡眠质量|什么时候|几天/u.test(text);

  if (!isQuestionish) {
    return null;
  }

  if (ANCHORED_PAST_WEEK_DIET_PATTERN.test(text) && DIET_ASK_PATTERN.test(text)) {
    const date = resolveQueryDate(text, activeDate);
    return {
      topic: 'diet',
      date,
      answer: resolveDietQuery(snapshot, date),
    };
  }

  if (SPEND_QUERY_PATTERN.test(text) && SPEND_RANGE_ANCHOR_PATTERN.test(text)) {
    const range = resolveRecallDateRange(text, activeDate);
    if (range) {
      return {
        topic: 'spend',
        date: range.start,
        answer: resolveSpendQuery(snapshot, range),
      };
    }
  }

  // 课表查询先行：解析问句日期短语（含「下周五」）后按日输出，无日期短语默认当天。
  if (COURSE_QUERY_PATTERN.test(text) && !/新建|添加|创建|删除|删掉|删了|调课/u.test(text)) {
    const date = resolveQueryDate(text, activeDate);
    return {
      topic: 'course',
      date,
      answer: resolveCourseQuery(snapshot, date),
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
  // 「今天还有什么任务」这类带“还/都”的问法也要命中。
  if (
    (
      /(?:今天|今日|明天|明日)[^，。；？?!！]{0,6}任务/u.test(text)
      || /(?:今天|今日|明天|明日)\s*我?\s*(?:要|该|得)?(?:干|做)(?:点|些)?(?:嘛|什么|啥)/u.test(text)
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

  if (/(?:今天|今天|昨天|昨晚|昨夜|今日)\s*的?\s*(?:睡眠|睡了)|睡了多久/u.test(text)) {
    const date = resolveQueryDate(text, activeDate);
    return {
      topic: 'sleep',
      date,
      answer: resolveSleepQuery(snapshot, date),
    };
  }

  if (FOCUS_QUERY_PATTERN.test(text) && FOCUS_DURATION_PATTERN.test(text)) {
    const focusDate = resolveQueryDate(text, activeDate);
    return {
      topic: 'focus',
      date: focusDate,
      answer: resolveFocusQuery(snapshot, focusDate, WEEK_RANGE_ANCHOR_PATTERN.test(text)),
    };
  }

  if (/(?:今天|昨天|昨晚|昨夜|今日)\s*的?\s*(?:饮食|吃了)|吃了什么|吃了啥/u.test(text)) {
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
