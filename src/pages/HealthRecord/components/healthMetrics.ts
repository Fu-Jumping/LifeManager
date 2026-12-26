import dayjs from 'dayjs';
import type { DietRecord, DailyWater, MealType, SleepRecord } from '../../../types';
import {
  computeSleepRegularity,
  computeSleepWindowKpis,
  findWaterRecordForDate,
  hasMainNightSleepTime,
  isNapOnlySleepRecord as trendIsNapOnlySleepRecord,
  resolveNetSleepDurationMinutes,
  resolveSingleNapDurationMinutes,
  resolveTotalNapDurationMinutes,
} from '../../../services/wellnessTrends';
import { resolvePositiveWaterGoal } from '../../../commands/waterModel';
import { parseHourMinute } from '../../../utils/logicalDate';
import { isSoftDeleted } from '../../../utils/syncFilters';

/* 原型健康页派生函数的 TypeScript 版本（JS 31604-31799）。
   读取真实 db 记录（sleepRecords/dietRecords/waterRecords），不做任何演示数据兜底。 */

export const HEALTH_WEEK_LABELS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'] as const;

export const CORE_MEAL_TYPES: MealType[] = ['breakfast', 'lunch', 'dinner'];
export const ALL_MEAL_TYPES: MealType[] = ['breakfast', 'lunch', 'dinner', 'snack'];

const MEAL_PERIOD_MAP: Record<MealType, '早' | '午' | '晚' | '加'> = {
  breakfast: '早',
  lunch: '午',
  dinner: '晚',
  snack: '加',
};

export const mealPeriodOf = (type: MealType): '早' | '午' | '晚' | '加' => MEAL_PERIOD_MAP[type] ?? '加';

export const hmToMin = (value: string): number => {
  const parsed = parseHourMinute(value, { allow24: false });
  return parsed ? parsed.totalMinutes : 0;
};

export const minToHm = (minutes: number): string => {
  if (!Number.isFinite(minutes)) return '00:00';
  const value = ((Math.round(minutes) % 1440) + 1440) % 1440;
  return `${String(Math.floor(value / 60)).padStart(2, '0')}:${String(value % 60).padStart(2, '0')}`;
};

export const fmtDur = (minutes: number): string => {
  if (!Number.isFinite(minutes)) return '0h 00m';
  const safe = Math.max(0, Math.round(minutes));
  return `${Math.floor(safe / 60)}h ${String(safe % 60).padStart(2, '0')}m`;
};

export const fmtSpan = (minutes: number): string => {
  if (!Number.isFinite(minutes)) return '0m';
  const safe = Math.max(0, Math.round(minutes));
  return safe < 60 ? `${safe}m` : `${Math.floor(safe / 60)}h ${String(safe % 60).padStart(2, '0')}m`;
};

export const weekdayLabel = (dateText: string): string =>
  HEALTH_WEEK_LABELS[dayjs(dateText).day()];

/** 单次午睡时长（分钟）：委托给 wellnessTrends 唯一真源。 */
export const resolveSingleNapMinutes = resolveSingleNapDurationMinutes;

/** 当日全部午睡总时长（分钟）：委托给 wellnessTrends 唯一真源。 */
export const resolveNapMinutes = resolveTotalNapDurationMinutes;

/** 判断记录是否包含有效的夜间主睡眠起止时刻：委托给 wellnessTrends 唯一真源。 */
export const hasMainNightSleep = hasMainNightSleepTime;

/** 判断记录是否为纯午睡记录（无有效夜间主睡眠且存在午睡明细）：委托给 wellnessTrends 唯一真源。 */
export const isNapOnlySleepRecord = trendIsNapOnlySleepRecord;

/** 跨午夜窗口：仅在起床早于入睡时按 +1440 折算；非法或起止同刻返回 0；纯午睡安全返回午睡总时长。 */
export interface SleepWindowInfo {
  bed: number;
  wake: number;
  inBed: number;
  net: number;
  napMinutes?: number;
  isNapOnly?: boolean;
}

export const resolveSleepWindow = (
  record: SleepRecord,
  options?: { preferClock?: boolean },
): SleepWindowInfo => {
  const napMinutes = resolveNapMinutes(record);
  const parsedBed = parseHourMinute(record.bedTime, { allow24: false });
  const parsedWake = parseHourMinute(record.wakeTime, { allow24: false });
  if (!hasMainNightSleep(record) || !parsedBed || !parsedWake) {
    const isNapOnly = isNapOnlySleepRecord(record);
    return {
      bed: isNapOnly ? 0 : (parsedBed?.totalMinutes ?? 0),
      wake: isNapOnly ? 0 : (parsedWake?.totalMinutes ?? 0),
      inBed: isNapOnly ? napMinutes : 0,
      net: isNapOnly ? napMinutes : 0,
      napMinutes,
      isNapOnly,
    };
  }
  const bed = parsedBed.totalMinutes;
  let wake = parsedWake.totalMinutes;
  if (wake < bed) wake += 1440;
  if (!options?.preferClock && typeof record.duration === 'number' && Number.isFinite(record.duration)) {
    const inBed = record.duration > 0 ? Math.round(record.duration) : 0;
    const net = resolveNetSleepDurationMinutes(record);
    return { bed, wake, inBed, net, napMinutes, isNapOnly: false };
  }
  const inBed = Math.max(0, wake - bed);
  const rawLatency = Number(record.sleepLatencyMinutes ?? 0);
  const latency = Number.isFinite(rawLatency) && rawLatency > 0 ? Math.round(rawLatency) : 0;
  const net = Math.max(0, inBed - latency);
  return { bed, wake, inBed, net, napMinutes, isNapOnly: false };
};

export const normalizeBedMinutes = (bedTime: string): number => {
  const minutes = hmToMin(bedTime);
  return minutes < 720 ? minutes + 1440 : minutes;
};

export const SLEEP_TRACK_START = 20 * 60; // 轨道起点 20:00
export const SLEEP_TRACK_SPAN = 16 * 60; // 到次日 12:00
export const SLEEP_CHART_START = 21 * 60; // 节律图 21:00
export const SLEEP_CHART_SPAN = 12 * 60; // 到次日 09:00

export const sleepTrackPct = (minutes: number): number => {
  const value = minutes < SLEEP_TRACK_START ? minutes + 1440 : minutes;
  return Math.min(100, Math.max(0, ((value - SLEEP_TRACK_START) / SLEEP_TRACK_SPAN) * 100));
};

export const sleepChartPct = (minutes: number): number => {
  const value = minutes < 720 ? minutes + 1440 : minutes;
  return Math.min(100, Math.max(0, ((value - SLEEP_CHART_START) / SLEEP_CHART_SPAN) * 100));
};

/** 入睡规律度：委托给 wellnessTrends 唯一真源（24 小时环形标准差分档，排除纯午睡记录）。 */
export const sleepRegularity = (records: SleepRecord[]): { sd: number; label: string } =>
  computeSleepRegularity(records);

export interface SleepKpis {
  count: number;
  avgNet: number;
  avgInBed: number;
  avgBedMin: number | null;
  avgWakeMin: number | null;
  avgQuality: number;
  goal: number;
  reg: { sd: number; label: string };
}

/** 近 7 晚睡眠 KPI：委托给 wellnessTrends.computeSleepWindowKpis，保证与洞察及统计口径 100% 一致。 */
export const computeSleepKpis = (records: SleepRecord[], todayText: string): SleepKpis => {
  const kpis = computeSleepWindowKpis(records, todayText, {
    windowDays: 7,
    fallbackDate: todayText,
  });
  return {
    count: kpis.recordedNights,
    avgNet: kpis.avgNetMinutes,
    avgInBed: kpis.avgInBedMinutes,
    avgBedMin: kpis.avgBedMin,
    avgWakeMin: kpis.avgWakeMin,
    avgQuality: kpis.avgQuality,
    goal: kpis.goalRate,
    reg: kpis.regularity,
  };
};

export interface DietDayStats {
  date: string;
  meals: DietRecord[];
  water: number;
  waterDone: boolean;
  coreCount: number;
  coreComplete: boolean;
}

export interface DietWeekStats {
  days: DietDayStats[];
  waterDoneDays: number;
  completeMealDays: number;
}

/** 最近 7 天饮食与饮水统计（原型 computeDietWeekStats 31777-31799；正餐只数早/午/晚，加餐不算）。 */
export const computeDietWeekStats = (
  dietRecords: DietRecord[],
  waterRecords: DailyWater[],
  goalMl: number,
  todayText: string,
): DietWeekStats => {
  const today = dayjs(todayText);
  const days: DietDayStats[] = [];
  const fallbackGoal = resolvePositiveWaterGoal(goalMl);
  for (let index = 0; index < 7; index += 1) {
    const date = today.subtract(index, 'day').format('YYYY-MM-DD');
    const meals = dietRecords.filter((record) => record.date === date && !isSoftDeleted(record.deletedAt));
    const waterRecord = findWaterRecordForDate(waterRecords, date);
    const water = waterRecord?.amount ?? 0;
    const effectiveGoal = resolvePositiveWaterGoal(waterRecord?.goal, fallbackGoal);
    const coreCount = CORE_MEAL_TYPES.filter((type) => meals.some((meal) => meal.type === type)).length;
    days.push({
      date,
      meals,
      water,
      waterDone: water >= effectiveGoal,
      coreCount,
      coreComplete: coreCount === CORE_MEAL_TYPES.length,
    });
  }
  return {
    days,
    waterDoneDays: days.filter((day) => day.waterDone).length,
    completeMealDays: days.filter((day) => day.coreComplete).length,
  };
};

/** 顶栏日期标签（原型 healthDateLabel 31709-31714）：今天 → 「今天 · MM/DD」，其余 → 「MM/DD · 周几」。 */
export const formatHealthDateLabel = (selectedDateText: string, todayText: string): string => {
  const mmdd = selectedDateText.slice(5).replace('-', '/');
  if (selectedDateText === todayText) return `今天 · ${mmdd}`;
  return `${mmdd} · ${weekdayLabel(selectedDateText)}`;
};
