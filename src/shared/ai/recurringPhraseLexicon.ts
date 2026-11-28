/**
 * 周期短语词法单一拥有者（2026-11-10 说法覆盖面 G3 立项①）。
 *
 * 与 datePhraseLexicon 同构：AI 候选只让模型「原样透传」周期短语（recurringPhrase，
 * 如「每隔一天」「每两周」「工作日」），本地在此确定性换算为结构化周期规则，
 * 禁止模型自行换算 frequency/interval（探索测试 E17-E21 实证模型会把「工作日」
 * 写成 daily、「每隔一天」丢成单日）。改动词表只改这里，单测锁定。
 *
 * 消费面：schemas.normalizeTask（候选归一化时把 recurringPhrase 换算成 recurring）、
 * chatCards 候选卡展示（describeRecurring）、confirmTaskCandidate 落库（dateMode/recurringRule）。
 */

import { parseChineseNumber } from './datePhraseLexicon';

/** 周期规则结构（与 Task['recurringRule'] 的 frequency/interval/byDay 子集对齐）。 */
export interface AIAssistantRecurringRule {
  frequency: 'daily' | 'weekly' | 'monthly';
  interval: number;
  byDay?: number[];
}

// byDay 用 dayjs day() 惯例：0=周日，1-6=周一至周六（recurringTasks.ts 消费口径）。
const WEEKDAY_BY_CHAR: Record<string, number> = {
  一: 1,
  二: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  日: 0,
  天: 0,
};

const WORKDAY_BY_DAY = [1, 2, 3, 4, 5];

const CN_NUM_PATTERN = '[0-9一二两三四五六七八九十]+';

const numberFromToken = (token: string): number | null => {
  if (/^\d+$/u.test(token)) {
    const value = Number.parseInt(token, 10);
    return value >= 1 && value <= 365 ? value : null;
  }
  const value = parseChineseNumber(token);
  return value !== null && value >= 1 && value <= 365 ? value : null;
};

/**
 * 解析周期短语为结构化规则；词表外返回 null（调用方保留原短语、recurring 置空）。
 * 优先级：工作日 > 隔天/每隔一天 > 每N天 > 每周区间 > 每两周 > 每N周 > 每周列举 > 每周X > 每月 > 每周 > 每天。
 */
export const parseRecurringPhrase = (phrase: string): AIAssistantRecurringRule | null => {
  const compact = phrase.replace(/\s+/gu, '');

  if (/工作日/u.test(compact)) {
    return { frequency: 'weekly', interval: 1, byDay: [...WORKDAY_BY_DAY] };
  }

  if (/隔天|隔日|每隔一天|每隔一日/u.test(compact)) {
    return { frequency: 'daily', interval: 2 };
  }
  const nDays = compact.match(new RegExp(`(?:每隔|每)(${CN_NUM_PATTERN})天`, 'u'));
  if (nDays?.[1]) {
    const interval = numberFromToken(nDays[1]);
    if (interval && interval >= 2) {
      return { frequency: 'daily', interval };
    }
  }

  // 每周一至周五 / 每周一到周五：区间展开。
  const weekRange = compact.match(/每周([一二三四五六日天])[至到]周?([一二三四五六日天])/u);
  if (weekRange?.[1] && weekRange[2]) {
    const from = WEEKDAY_BY_CHAR[weekRange[1]];
    const to = WEEKDAY_BY_CHAR[weekRange[2]];
    if (from !== undefined && to !== undefined && from <= to) {
      const byDay: number[] = [];
      for (let day = from; day <= to; day += 1) {
        byDay.push(day);
      }
      return { frequency: 'weekly', interval: 1, byDay };
    }
  }

  const nWeeks = compact.match(new RegExp(`每两(?:周|星期|个星期)|每隔一(?:周|星期)|(?:每隔|每)(${CN_NUM_PATTERN})周`, 'u'));
  if (/每两(?:周|星期|个星期)|每隔一(?:周|星期)/u.test(compact)) {
    return { frequency: 'weekly', interval: 2 };
  }
  const nWeeksMatch = compact.match(new RegExp(`(?:每隔|每)(${CN_NUM_PATTERN})(?:周|星期|个星期)`, 'u'));
  if (nWeeksMatch?.[1]) {
    const interval = numberFromToken(nWeeksMatch[1]);
    if (interval && interval >= 2) {
      return { frequency: 'weekly', interval };
    }
  }

  // 每周多天列举（每周一、周三 / 每周一和周五 / 每周一三五）：收集全部星期字
  // 去重排序。探索测试 TF28 实证单日每周X分支只抓第一个星期字会丢列举天。
  // 置于每两周/每N周之后：「每两周的周一和周四」的 interval=2 语义不被抢走。
  if (/每(?:周|星期)/u.test(compact)) {
    const enumerated = new Set<number>();
    for (const match of compact.matchAll(/[一二三四五六日天]/gu)) {
      const day = WEEKDAY_BY_CHAR[match[0]];
      if (day !== undefined) {
        enumerated.add(day);
      }
    }
    if (enumerated.size >= 2) {
      return { frequency: 'weekly', interval: 1, byDay: [...enumerated].sort((a, b) => a - b) };
    }
  }

  // 每周X：先抓显式星期字（每周三），抓不到再落裸「每周」（跟随 startDate 的星期）。
  const weeklyDayMatch = compact.match(/每(?:周|星期)([一二三四五六日天])/u);
  if (weeklyDayMatch?.[1] && WEEKDAY_BY_CHAR[weeklyDayMatch[1]] !== undefined) {
    return { frequency: 'weekly', interval: 1, byDay: [WEEKDAY_BY_CHAR[weeklyDayMatch[1]]] };
  }

  if (/每月|每个月/u.test(compact)) {
    return { frequency: 'monthly', interval: 1 };
  }

  if (/每周|每星期/u.test(compact)) {
    return { frequency: 'weekly', interval: 1 };
  }

  if (/每天|每日/u.test(compact)) {
    return { frequency: 'daily', interval: 1 };
  }

  return null;
};

const WEEKDAY_LABELS: Record<number, string> = {
  0: '周日',
  1: '周一',
  2: '周二',
  3: '周三',
  4: '周四',
  5: '周五',
  6: '周六',
};

/** 候选卡/提案摘要用的可读文案（「每 2 天」「每周三」「工作日（周一至周五）」）。 */
export const describeRecurring = (rule: AIAssistantRecurringRule): string => {
  if (rule.frequency === 'daily') {
    return rule.interval === 1 ? '每天' : `每 ${rule.interval} 天`;
  }
  if (rule.frequency === 'monthly') {
    return rule.interval === 1 ? '每月' : `每 ${rule.interval} 个月`;
  }
  if (rule.byDay?.length) {
    const label = rule.byDay.map((day) => WEEKDAY_LABELS[day] ?? `周${day}`).join('、');
    const isWorkday = rule.byDay.length === 5 && WORKDAY_BY_DAY.every((day) => rule.byDay?.includes(day));
    return rule.interval === 1
      ? (isWorkday ? '工作日（周一至周五）' : `每周${label.replace(/周/gu, '')}`)
      : `每 ${rule.interval} 周（${label}）`;
  }
  return rule.interval === 1 ? '每周' : `每 ${rule.interval} 周`;
};
