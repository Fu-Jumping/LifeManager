import type { DBData } from '../types';

export interface AIAssistantQueryInput {
  text: string;
  snapshot: Pick<DBData, 'tasks' | 'sleepRecords' | 'dietRecords' | 'waterRecords'>;
  activeDate: string;
}

export interface AIAssistantQueryResult {
  topic: 'tasks' | 'sleep' | 'diet' | 'water' | 'spend';
  date: string;
  answer: string;
}

const addDays = (date: string, days: number): string => {
  const value = new Date(`${date}T00:00:00.000Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
};

const getWeekMonday = (date: string): string => {
  const value = new Date(`${date}T00:00:00.000Z`);
  const day = value.getUTCDay();
  const offset = day === 0 ? -6 : 1 - day;
  value.setUTCDate(value.getUTCDate() + offset);
  return value.toISOString().slice(0, 10);
};

const WEEKDAY_INDEX: Record<string, number> = {
  一: 1,
  二: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  日: 7,
  天: 7,
};

interface PastWeekRange {
  label: string;
  start: string;
  end: string;
}

const resolvePastWeekRange = (text: string, activeDate: string): PastWeekRange | null => {
  // 「上上周」必须先于「上周」匹配（上上周包含上周字面量）。
  const lastLastMatch = text.match(/上上周(?:周?([一二三四五六日天]))?/u);
  if (lastLastMatch) {
    const monday = addDays(getWeekMonday(activeDate), -14);
    return {
      label: '上上周',
      start: monday,
      end: addDays(monday, 6),
    };
  }

  const lastMatch = text.match(/上周(?:周?([一二三四五六日天]))?/u);
  if (lastMatch) {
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

const resolveQueryDate = (
  text: string,
  activeDate: string,
): string => {
  const pastWeekday = text.match(/上上周周?([一二三四五六日天])|上周周?([一二三四五六日天])/u);
  if (pastWeekday) {
    const monday = getWeekMonday(activeDate);
    const weekdayWord = pastWeekday[1] ?? pastWeekday[2];
    if (weekdayWord) {
      const weekday = WEEKDAY_INDEX[weekdayWord];
      const weekOffset = pastWeekday[1] ? -14 : -7;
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
  const dayTasks = snapshot.tasks.filter(
    (task) => !task.deletedAt && task.planDate === activeDate,
  );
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
  range: PastWeekRange,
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

// 只读查询解析：写作类意图（记录/删除/替换）由动作提案链路优先处理，
// 回顾/建议类问题交给 recall / coach 链路。这里只承接“锚定具体日期”的
// 事实型查询，避免抢走「最近睡眠怎么样，有什么建议」一类问题。
const ADVICE_OR_RECALL_PATTERN = /建议|怎么办|如何|规划|为什么|拖延|复盘|分析|最近|趋势|上周|以前|之前|历史/u;

// 锚定到过去周的事实查询（「上周三吃了什么」）不是回顾问题，先于排除规则处理；
// 花销汇总按周区间聚合饮食 cost 字段。两者都必须带明确的周锚点词才生效。
const ANCHORED_PAST_WEEK_DIET_PATTERN = /(上上周|上周)周?[一二三四五六日天]/u;
const SPEND_QUERY_PATTERN = /花销|花费|支出|花了多少钱/u;
const SPEND_RANGE_ANCHOR_PATTERN = /上上周|上周|本周|这周/u;
const DIET_ASK_PATTERN = /吃了什么|吃了啥|吃的什么|饮食|吃什么/u;

export const resolveAIAssistantQuery = (
  input: AIAssistantQueryInput,
): AIAssistantQueryResult | null => {
  const { text, snapshot, activeDate } = input;
  const isQuestionish = /[?？]|多少|哪些|有什么|什么任务|怎么样|情况|多久/u.test(text);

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
    const range = resolvePastWeekRange(text, activeDate);
    if (range) {
      return {
        topic: 'spend',
        date: range.start,
        answer: resolveSpendQuery(snapshot, range),
      };
    }
  }

  if (ADVICE_OR_RECALL_PATTERN.test(text)) {
    return null;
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

  if (/(?:今天|今天|昨天|昨晚|昨夜|今日)\s*的?\s*(?:睡眠|睡了)|睡了多久/u.test(text)) {
    const date = resolveQueryDate(text, activeDate);
    return {
      topic: 'sleep',
      date,
      answer: resolveSleepQuery(snapshot, date),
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
