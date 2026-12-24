import dayjs from 'dayjs';
import type { DietRecord, DailyWater, MealType, SleepRecord } from '../../../types';
import {
  computeCircularMeanMinutes,
  computeCircularStdDevMinutes,
  parseHourMinute,
} from '../../../utils/logicalDate';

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

/** 单次午睡时长（分钟）：优先用正有限 duration，缺失时回落起止时刻差，永不返回 NaN。 */
export const resolveSingleNapMinutes = (
  nap: NonNullable<SleepRecord['naps']>[number] | null | undefined,
): number => {
  if (!nap) return 0;
  if (typeof nap.duration === 'number' && Number.isFinite(nap.duration) && nap.duration > 0) {
    return Math.round(nap.duration);
  }
  const start = nap.startTime ? parseHourMinute(nap.startTime, { allow24: false }) : null;
  const end = nap.endTime ? parseHourMinute(nap.endTime, { allow24: false }) : null;
  if (start && end && start.totalMinutes !== end.totalMinutes) {
    let diff = end.totalMinutes - start.totalMinutes;
    if (diff < 0) diff += 1440;
    return diff;
  }
  return 0;
};

/** 当日全部午睡总时长（分钟）。 */
export const resolveNapMinutes = (record: SleepRecord): number => {
  if (!Array.isArray(record.naps) || record.naps.length === 0) {
    return 0;
  }
  return record.naps.reduce((sum, nap) => sum + resolveSingleNapMinutes(nap), 0);
};

/** 判断记录是否包含有效的夜间主睡眠起止时刻。 */
export const hasMainNightSleep = (record: SleepRecord): boolean => {
  const parsedBed = parseHourMinute(record.bedTime, { allow24: false });
  const parsedWake = parseHourMinute(record.wakeTime, { allow24: false });
  return Boolean(parsedBed && parsedWake && parsedBed.totalMinutes !== parsedWake.totalMinutes);
};

/** 判断记录是否为纯午睡记录（无有效夜间主睡眠且存在午睡明细）。 */
export const isNapOnlySleepRecord = (record: SleepRecord): boolean =>
  !hasMainNightSleep(record) && Array.isArray(record.naps) && record.naps.length > 0;

/** 跨午夜窗口：仅在起床早于入睡时按 +1440 折算；非法或起止同刻返回 0；纯午睡安全返回午睡总时长。 */
export interface SleepWindowInfo {
  bed: number;
  wake: number;
  inBed: number;
  net: number;
  napMinutes?: number;
  isNapOnly?: boolean;
}

export const resolveSleepWindow = (record: SleepRecord): SleepWindowInfo => {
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

/** 入睡规律度：24 小时环形标准差分档（排除纯午睡记录，避免归一化占位 '00:00' 污染样本）。 */
export const sleepRegularity = (records: SleepRecord[]): { sd: number; label: string } => {
  const beds = records
    .filter((record) => !isNapOnlySleepRecord(record))
    .map((record) => parseHourMinute(record.bedTime, { allow24: false })?.totalMinutes)
    .filter((value): value is number => value !== undefined);
  if (beds.length < 2) return { sd: 0, label: '样本不足' };
  const rawSd = computeCircularStdDevMinutes(beds);
  if (rawSd === null) return { sd: 360, label: '波动大' };
  const sd = Math.round(rawSd);
  const label = sd <= 20 ? '很稳定' : (sd <= 35 ? '较稳定' : (sd <= 55 ? '略波动' : '波动大'));
  return { sd, label };
};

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

/** 近 7 晚睡眠 KPI（原型 computeSleepKpis 31761-31775，按自然日最近 7 天取记录；时刻均值走 24h 环形平均）。 */
export const computeSleepKpis = (records: SleepRecord[], todayText: string): SleepKpis => {
  const today = dayjs(todayText);
  const dates = Array.from({ length: 7 }, (_, index) => today.subtract(index, 'day').format('YYYY-MM-DD'));
  const list = dates
    .map((date) => records.find((record) => record.date === date && !record.deletedAt))
    .filter((record): record is SleepRecord => Boolean(record));
  const count = list.length;
  const avg = (fn: (record: SleepRecord) => number) => (
    count ? Math.round(list.reduce((sum, record) => sum + fn(record), 0) / count) : 0
  );
  const avgNet = avg((record) => resolveSleepWindow(record).net);
  const avgInBed = avg((record) => resolveSleepWindow(record).inBed);
  const mainSleepList = list.filter((record) => !isNapOnlySleepRecord(record));
  const bedMinutesList = mainSleepList
    .map((record) => parseHourMinute(record.bedTime, { allow24: false })?.totalMinutes)
    .filter((value): value is number => value !== undefined);
  const wakeMinutesList = mainSleepList
    .map((record) => parseHourMinute(record.wakeTime, { allow24: false })?.totalMinutes)
    .filter((value): value is number => value !== undefined);
  const circularBedMean = computeCircularMeanMinutes(bedMinutesList);
  const circularWakeMean = computeCircularMeanMinutes(wakeMinutesList);
  const avgBedMin = circularBedMean === null ? null : Math.round(circularBedMean) % 1440;
  const avgWakeMin = circularWakeMean === null ? null : Math.round(circularWakeMean) % 1440;
  const validQualities = list
    .map((record) => Number(record.quality))
    .filter((value) => Number.isFinite(value) && value > 0);
  const avgQuality = validQualities.length
    ? validQualities.reduce((sum, value) => sum + value, 0) / validQualities.length
    : 0;
  const goal = count
    ? Math.round((list.filter((record) => resolveSleepWindow(record).net >= 420).length / count) * 100)
    : 0;
  return { count, avgNet, avgInBed, avgBedMin, avgWakeMin, avgQuality, goal, reg: sleepRegularity(list) };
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
  const fallbackGoal = typeof goalMl === 'number' && Number.isFinite(goalMl) && goalMl > 0
    ? goalMl
    : 2000;
  for (let index = 0; index < 7; index += 1) {
    const date = today.subtract(index, 'day').format('YYYY-MM-DD');
    const meals = dietRecords.filter((record) => record.date === date && !record.deletedAt);
    const waterRecord = waterRecords.find((record) => record.date === date && !record.deletedAt);
    const water = waterRecord?.amount ?? 0;
    const recordGoal = waterRecord?.goal;
    const effectiveGoal = typeof recordGoal === 'number' && Number.isFinite(recordGoal) && recordGoal > 0
      ? recordGoal
      : fallbackGoal;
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
