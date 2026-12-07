import dayjs from 'dayjs';
import type { DietRecord, DailyWater, MealType, SleepRecord } from '../../../types';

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
  const [hours, minutes] = String(value || '0:0').split(':').map(Number);
  return (hours || 0) * 60 + (minutes || 0);
};

export const minToHm = (minutes: number): string => {
  const value = ((Math.round(minutes) % 1440) + 1440) % 1440;
  return `${String(Math.floor(value / 60)).padStart(2, '0')}:${String(value % 60).padStart(2, '0')}`;
};

export const fmtDur = (minutes: number): string => {
  const safe = Math.max(0, Math.round(minutes));
  return `${Math.floor(safe / 60)}h ${String(safe % 60).padStart(2, '0')}m`;
};

export const fmtSpan = (minutes: number): string => {
  const safe = Math.max(0, Math.round(minutes));
  return safe < 60 ? `${safe}m` : `${Math.floor(safe / 60)}h ${String(safe % 60).padStart(2, '0')}m`;
};

export const weekdayLabel = (dateText: string): string =>
  HEALTH_WEEK_LABELS[dayjs(dateText).day()];

/** 跨午夜窗口：起床不晚于入睡时按 +1440 折算（原型 sleepWindow 31716-31723）。 */
export interface SleepWindowInfo {
  bed: number;
  wake: number;
  inBed: number;
  net: number;
}

export const resolveSleepWindow = (record: SleepRecord): SleepWindowInfo => {
  const bed = hmToMin(record.bedTime);
  let wake = hmToMin(record.wakeTime);
  if (wake <= bed) wake += 1440;
  const inBed = Math.max(0, wake - bed);
  const net = Math.max(0, inBed - Math.max(0, record.sleepLatencyMinutes ?? 0));
  return { bed, wake, inBed, net };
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
  const value = minutes < SLEEP_CHART_START ? minutes + 1440 : minutes;
  return Math.min(100, Math.max(0, ((value - SLEEP_CHART_START) / SLEEP_CHART_SPAN) * 100));
};

/** 入睡规律度：入睡时刻标准差分档（原型 sleepRegularity 31748-31759）。 */
export const sleepRegularity = (records: SleepRecord[]): { sd: number; label: string } => {
  const beds = records.map((record) => normalizeBedMinutes(record.bedTime));
  if (beds.length < 2) return { sd: 0, label: '样本不足' };
  const mean = beds.reduce((sum, value) => sum + value, 0) / beds.length;
  const variance = beds.reduce((sum, value) => sum + (value - mean) ** 2, 0) / beds.length;
  const sd = Math.round(Math.sqrt(variance));
  const label = sd <= 20 ? '很稳定' : (sd <= 35 ? '较稳定' : (sd <= 55 ? '略波动' : '波动大'));
  return { sd, label };
};

export interface SleepKpis {
  count: number;
  avgNet: number;
  avgInBed: number;
  avgBedMin: number;
  avgWakeMin: number;
  avgQuality: number;
  goal: number;
  reg: { sd: number; label: string };
}

/** 近 7 晚睡眠 KPI（原型 computeSleepKpis 31761-31775，按自然日最近 7 天取记录）。 */
export const computeSleepKpis = (records: SleepRecord[], todayText: string): SleepKpis => {
  const today = dayjs(todayText);
  const dates = Array.from({ length: 7 }, (_, index) => today.subtract(index, 'day').format('YYYY-MM-DD'));
  const list = dates
    .map((date) => records.find((record) => record.date === date))
    .filter((record): record is SleepRecord => Boolean(record));
  const count = list.length;
  const avg = (fn: (record: SleepRecord) => number) => (
    count ? Math.round(list.reduce((sum, record) => sum + fn(record), 0) / count) : 0
  );
  const avgNet = avg((record) => resolveSleepWindow(record).net);
  const avgInBed = avg((record) => resolveSleepWindow(record).inBed);
  const avgBedMin = avg((record) => normalizeBedMinutes(record.bedTime));
  const avgWakeMin = avg((record) => hmToMin(record.wakeTime));
  const avgQuality = count
    ? list.reduce((sum, record) => sum + record.quality, 0) / count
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
  for (let index = 0; index < 7; index += 1) {
    const date = today.subtract(index, 'day').format('YYYY-MM-DD');
    const meals = dietRecords.filter((record) => record.date === date && !record.deletedAt);
    const waterRecord = waterRecords.find((record) => record.date === date && !record.deletedAt);
    const water = waterRecord?.amount ?? 0;
    const coreCount = CORE_MEAL_TYPES.filter((type) => meals.some((meal) => meal.type === type)).length;
    days.push({
      date,
      meals,
      water,
      waterDone: water >= goalMl,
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
