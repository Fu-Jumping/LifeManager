/**
 * 按日期的记录密度聚合（2026-11-11 R7）。
 *
 * 背景：用户问「我最近一次记录比较多的日期是什么」时，AI 回答「我看不到你的本地
 * 记录数据」——根因不是模型能力，而是本地从未有「按日期统计条目数」的聚合：
 * aiAssistantQuery 只有固定问句模式，上下文包只做关键词/区间证据召回（截前 5 条），
 * 都不做 count 聚合，问题最终落到 freeform 对话，那里明确声明看不到本地数据。
 *
 * 本模块把「各记录源按日期计数」收敛成单一拥有者：
 * - aiAssistantQuery：确定性直答（问句命中密度词面时）；
 * - 编排器 freeform 上下文：把摘要交给对话层，让开放式问法也能得到真实数字。
 *
 * 口径：只统计「记录类」数据（日记 / 睡眠 / 饮食 / 饮水 / 打卡 / 专注）；
 * 任务不算记录（任务量不代表记录密度）。软删除记录一律不计。
 */

import type { DBData } from '../types';
import { addDays, parseDateKey } from '../shared/ai/datePhraseLexicon';
import { formatLogicalDate, isValidCalendarDate } from '../utils/logicalDate';

export type RecordDensitySource =
  | 'journal'
  | 'sleep'
  | 'diet'
  | 'water'
  | 'habit'
  | 'focus';

export const RECORD_DENSITY_SOURCE_LABELS: Record<RecordDensitySource, string> = {
  journal: '日记',
  sleep: '睡眠',
  diet: '饮食',
  water: '饮水',
  habit: '打卡',
  focus: '专注',
};

/** 来源展示顺序（摘要文案按此顺序拼接，保证输出稳定可测）。 */
const SOURCE_ORDER: readonly RecordDensitySource[] = [
  'journal',
  'sleep',
  'diet',
  'water',
  'habit',
  'focus',
];

export interface RecordDensityDay {
  date: string;
  total: number;
  bySource: Partial<Record<RecordDensitySource, number>>;
}

export interface RecordDensitySourceTotal {
  source: RecordDensitySource;
  label: string;
  count: number;
}

export interface RecordDensityResult {
  /** 扫描窗口起始日（含）。 */
  from: string;
  /** 扫描窗口结束日（含）。 */
  to: string;
  /** 窗口内实际有记录的天数。 */
  daysWithRecords: number;
  /** 按 total 降序、同分按日期降序排列的前 N 天。 */
  topDays: RecordDensityDay[];
  /** 窗口内各来源的条目总数（0 条来源不列出）。 */
  sourceTotals: RecordDensitySourceTotal[];
  /** 窗口内记录总条数。 */
  totalRecords: number;
}

export interface RecordDensityOptions {
  /** 窗口结束锚点（通常是今天）。 */
  activeDate: string;
  /** 向前扫描的自然日数，默认 90。 */
  lookbackDays?: number;
  /** 返回前 N 天，默认 5。 */
  topN?: number;
  /** 显式窗口（2026-11-12 D10 锚点收窄）：提供时覆盖 lookbackDays 推导。 */
  window?: { from: string; to: string };
  /** 只聚合指定来源（2026-11-12 D10 日记专项问法）；缺省全部六源。 */
  sources?: readonly RecordDensitySource[];
  /** 逻辑日换日小时（0..12），缺省 0。 */
  dayStartHour?: number;
}

export const DEFAULT_RECORD_DENSITY_LOOKBACK_DAYS = 90;

type RecordDensitySnapshot = Pick<
  DBData,
  'habitRecords' | 'sleepRecords' | 'dietRecords' | 'waterRecords' | 'focusLogs' | 'journals'
> & {
  habits?: DBData['habits'];
};

const isDeleted = (value: { deletedAt?: string | null }): boolean => Boolean(value.deletedAt);

const isWithin = (date: string, from: string, to: string): boolean => date >= from && date <= to;

/** 日记按天存为对象，只把有正文的天算作一条记录。 */
const countJournals = (snapshot: RecordDensitySnapshot, from: string, to: string) => {
  const counts = new Map<string, number>();
  for (const journal of Object.values(snapshot.journals ?? {})) {
    const date = journal?.date?.trim();
    if (!date || !isWithin(date, from, to)) {
      continue;
    }
    if (!journal.lifeLog?.trim()) {
      continue;
    }
    counts.set(date, (counts.get(date) ?? 0) + 1);
  }
  return counts;
};

const countByDate = <T extends { date?: string; deletedAt?: string | null }>(
  records: readonly T[] | undefined,
  from: string,
  to: string,
): Map<string, number> => {
  const counts = new Map<string, number>();
  for (const record of records ?? []) {
    if (!record || isDeleted(record)) {
      continue;
    }
    const date = record.date?.trim();
    if (!date || !isWithin(date, from, to)) {
      continue;
    }
    counts.set(date, (counts.get(date) ?? 0) + 1);
  }
  return counts;
};

/** 饮水：只算「真的喝过」的天（amount > 0 或有明细），空记录不算记录密度。 */
const countWater = (snapshot: RecordDensitySnapshot, from: string, to: string) => {
  const counts = new Map<string, number>();
  for (const record of snapshot.waterRecords ?? []) {
    if (!record || isDeleted(record)) {
      continue;
    }
    const date = record.date?.trim();
    if (!date || !isWithin(date, from, to)) {
      continue;
    }
    const hasIntake = Array.isArray(record.intakes)
      && record.intakes.some((intake) => !intake.deletedAt && Number(intake.amount) > 0);
    if (!hasIntake && !(typeof record.amount === 'number' && record.amount > 0)) {
      continue;
    }
    counts.set(date, (counts.get(date) ?? 0) + 1);
  }
  return counts;
};

/**
 * 聚合记录密度。
 *
 * 窗口固定为 [activeDate - lookbackDays + 1, activeDate]，避免把未来日期的
 * 预约/计划算进「记录」；同一来源同一天多条按条计（饮食一天多餐就是多条）。
 */
export const summarizeRecordDensity = (
  snapshot: RecordDensitySnapshot,
  options: RecordDensityOptions,
): RecordDensityResult => {
  const rawActiveDate = options.activeDate?.trim() ?? '';
  const activeDate = isValidCalendarDate(rawActiveDate)
    ? rawActiveDate
    : formatLogicalDate(undefined, options.dayStartHour);
  const lookbackDays = typeof options.lookbackDays === 'number' && Number.isFinite(options.lookbackDays)
    ? Math.max(1, Math.floor(options.lookbackDays))
    : DEFAULT_RECORD_DENSITY_LOOKBACK_DAYS;
  const topN = typeof options.topN === 'number' && Number.isFinite(options.topN)
    ? Math.max(1, Math.floor(options.topN))
    : 5;
  const rawWindowFrom = options.window?.from?.trim();
  const rawWindowTo = options.window?.to?.trim();
  const hasValidWindow = Boolean(
    rawWindowFrom
    && rawWindowTo
    && isValidCalendarDate(rawWindowFrom)
    && isValidCalendarDate(rawWindowTo)
    && rawWindowFrom <= rawWindowTo,
  );
  const from = hasValidWindow
    ? rawWindowFrom!
    : (addDays(activeDate, -(lookbackDays - 1)) ?? activeDate);
  const to = hasValidWindow ? rawWindowTo! : activeDate;

  const selectedSources = options.sources && options.sources.length > 0
    ? SOURCE_ORDER.filter((source) => options.sources!.includes(source))
    : SOURCE_ORDER;

  const activeHabitRecords = Array.isArray(snapshot.habits)
    ? (() => {
        const activeHabitIds = new Set(
          snapshot.habits
            .filter((habit) => !habit.deletedAt && !habit.archived)
            .map((habit) => habit.id),
        );
        return (snapshot.habitRecords ?? []).filter(
          (record) => record && activeHabitIds.has(record.habitId),
        );
      })()
    : (snapshot.habitRecords ?? []).filter(Boolean);
  const perSource: Record<RecordDensitySource, Map<string, number>> = {
    journal: selectedSources.includes('journal') ? countJournals(snapshot, from, to) : new Map(),
    sleep: selectedSources.includes('sleep') ? countByDate(snapshot.sleepRecords, from, to) : new Map(),
    diet: selectedSources.includes('diet') ? countByDate(snapshot.dietRecords, from, to) : new Map(),
    water: selectedSources.includes('water') ? countWater(snapshot, from, to) : new Map(),
    habit: selectedSources.includes('habit') ? countByDate(activeHabitRecords, from, to) : new Map(),
    focus: selectedSources.includes('focus') ? countByDate(snapshot.focusLogs, from, to) : new Map(),
  };

  const days = new Map<string, RecordDensityDay>();
  const sourceTotals: RecordDensitySourceTotal[] = [];
  let totalRecords = 0;

  for (const source of SOURCE_ORDER) {
    const counts = perSource[source];
    let sourceTotal = 0;
    for (const [date, count] of counts) {
      if (count <= 0) {
        continue;
      }
      sourceTotal += count;
      const day = days.get(date) ?? { date, total: 0, bySource: {} };
      day.total += count;
      day.bySource[source] = count;
      days.set(date, day);
    }
    totalRecords += sourceTotal;
    if (sourceTotal > 0) {
      sourceTotals.push({
        source,
        label: RECORD_DENSITY_SOURCE_LABELS[source],
        count: sourceTotal,
      });
    }
  }

  const topDays = [...days.values()]
    .sort((left, right) => (
      right.total - left.total || right.date.localeCompare(left.date)
    ))
    .slice(0, topN);

  return {
    from,
    to,
    daysWithRecords: days.size,
    topDays,
    sourceTotals,
    totalRecords,
  };
};

const formatDateLabel = (date: string): string => {
  const parsed = parseDateKey(date);
  if (!parsed) {
    return date;
  }
  return `${parsed.month} 月 ${parsed.day} 日`;
};

const describeDaySources = (day: RecordDensityDay): string => SOURCE_ORDER
  .filter((source) => (day.bySource[source] ?? 0) > 0)
  .map((source) => `${RECORD_DENSITY_SOURCE_LABELS[source]} ${day.bySource[source]}`)
  .join('、');

/**
 * 摘要文案（确定性直答与 freeform 上下文共用，保证两条链路口径一致）。
 * 空态如实说明窗口内没有记录，并给出窗口长度。
 * topicLabel（2026-11-12 D10）：日记专项问法用「日记」替换「记录」口径词。
 */
export const describeRecordDensity = (
  result: RecordDensityResult,
  options: { topicLabel?: string } = {},
): string => {
  const topicLabel = options.topicLabel ?? '记录';
  const fromMs = Date.parse(`${result.from}T00:00:00Z`);
  const toMs = Date.parse(`${result.to}T00:00:00Z`);
  const rawWindowDays = Number.isFinite(fromMs) && Number.isFinite(toMs)
    ? Math.round((toMs - fromMs) / 86_400_000) + 1
    : 1;
  const windowDays = Math.max(1, rawWindowDays);

  if (result.topDays.length === 0) {
    return `最近 ${windowDays} 天（${result.from} 至 ${result.to}）没有找到任何本地${topicLabel}。`;
  }

  const [first, ...rest] = result.topDays;
  const lines: string[] = [
    `最近 ${windowDays} 天里有 ${result.daysWithRecords} 天留下${topicLabel}，共 ${result.totalRecords} 条。`,
    `${topicLabel}最多的是 ${formatDateLabel(first.date)}（${first.date}）：${first.total} 条（${describeDaySources(first)}）。`,
  ];

  if (rest.length > 0) {
    const followUps = rest
      .map((day) => `${formatDateLabel(day.date)} ${day.total} 条`)
      .join('、');
    lines.push(`其次是 ${followUps}。`);
  }

  if (result.sourceTotals.length > 0) {
    lines.push(`期间各来源合计：${result.sourceTotals.map((item) => `${item.label} ${item.count} 条`).join('、')}。`);
  }

  return lines.join('\n');
};
