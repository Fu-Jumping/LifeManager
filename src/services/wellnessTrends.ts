import type { DailyWater, DietRecord, SleepRecord } from '../types';

const MILLIS_PER_DAY = 24 * 60 * 60 * 1000;

const formatDate = (date: Date): string => {
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  const day = String(date.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

const parseDateValue = (value?: string): number | null => {
  if (!value) {
    return null;
  }

  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) {
    return null;
  }

  return Date.UTC(
    Number(match[1]),
    Number(match[2]) - 1,
    Number(match[3]),
  );
};

const shiftDate = (value: string, offsetDays: number): string => {
  const parsed = parseDateValue(value);
  if (parsed === null) {
    return value;
  }

  return formatDate(new Date(parsed + offsetDays * MILLIS_PER_DAY));
};

const parseTimeToMinutes = (value?: string): number | null => {
  if (!value) {
    return null;
  }

  const match = value.match(/^(\d{1,2}):(\d{2})$/);
  if (!match) {
    return null;
  }

  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (
    !Number.isInteger(hour)
    || !Number.isInteger(minute)
    || hour < 0
    || hour > 23
    || minute < 0
    || minute > 59
  ) {
    return null;
  }

  return hour * 60 + minute;
};

const averageNumber = (values: number[]): number | null =>
  values.length > 0
    ? values.reduce((sum, value) => sum + value, 0) / values.length
    : null;

const formatDuration = (minutes: number | null): string => {
  if (minutes === null || !Number.isFinite(minutes)) {
    return '无';
  }

  const normalized = Math.round(minutes);
  const hours = Math.floor(normalized / 60);
  const remainingMinutes = normalized % 60;
  return `${hours}h ${remainingMinutes}m`;
};

const formatAverageQuality = (value: number | null): string =>
  value === null || !Number.isFinite(value)
    ? '无'
    : `${value.toFixed(1)} / 5`;

const getDistinctDateCount = (
  records: DietRecord[],
  type: DietRecord['type'],
): number => new Set(
  records
    .filter((record) => record.type === type)
    .map((record) => record.date),
).size;

const takeWindowRecords = <T extends { date: string; deletedAt?: string | null }>(
  records: T[],
  startDate: string,
  endDate: string,
): T[] => records
  .filter((record) =>
    !record.deletedAt
    && record.date >= startDate
    && record.date <= endDate)
  .slice()
  .sort((left, right) => right.date.localeCompare(left.date));

export interface WellnessTrendWindow {
  activeDate: string;
  startDate: string;
  endDate: string;
}

export interface WellnessTrendSummaryBase {
  title: string;
  sourceId: 'wellness-sleep-trend' | 'wellness-water-trend' | 'wellness-diet-overview';
  date: string;
  summary: string;
  excerpt: string;
  window: WellnessTrendWindow;
}

export interface SleepTrendSummary extends WellnessTrendSummaryBase {
  title: '近期睡眠趋势';
  sourceId: 'wellness-sleep-trend';
  recordCount: number;
  averageDurationMinutes: number | null;
  averageQuality: number | null;
  lateBedtimeCount: number;
  shortSleepCount: number;
  suggestion: string;
}

export interface WaterTrendSummary extends WellnessTrendSummaryBase {
  title: '近期饮水趋势';
  sourceId: 'wellness-water-trend';
  recordCount: number;
  goalMetCount: number;
  averageAmount: number | null;
  lowIntakeCount: number;
  suggestion: string;
}

export interface DietTrendSummary extends WellnessTrendSummaryBase {
  title: '近期饮食记录概览';
  sourceId: 'wellness-diet-overview';
  breakfastDayCount: number;
  lunchDayCount: number;
  dinnerDayCount: number;
  snackCount: number;
  totalRecordCount: number;
  suggestion: string;
}

export const resolveWellnessActiveDate = (
  activeDate?: string,
  fallbackDate = formatDate(new Date()),
): string => parseDateValue(activeDate) === null ? fallbackDate : activeDate!;

export const buildWellnessTrendWindow = (
  activeDate?: string,
  fallbackDate = formatDate(new Date()),
): WellnessTrendWindow => {
  const resolvedActiveDate = resolveWellnessActiveDate(activeDate, fallbackDate);

  return {
    activeDate: resolvedActiveDate,
    startDate: shiftDate(resolvedActiveDate, -6),
    endDate: resolvedActiveDate,
  };
};

export const summarizeSleepTrend = (
  records: SleepRecord[],
  activeDate?: string,
  fallbackDate?: string,
): SleepTrendSummary => {
  const window = buildWellnessTrendWindow(activeDate, fallbackDate);
  const relevantRecords = takeWindowRecords(records, window.startDate, window.endDate);
  const durations = relevantRecords
    .map((record) => record.duration)
    .filter((value) => Number.isFinite(value) && value > 0);
  const qualities = relevantRecords
    .map((record) => Number(record.quality))
    .filter((value) => Number.isFinite(value) && value > 0);
  const averageDurationMinutes = averageNumber(durations);
  const averageQuality = averageNumber(qualities);
  const lateBedtimeCount = relevantRecords.filter((record) => {
    const bedtime = parseTimeToMinutes(record.bedTime);
    return bedtime !== null && bedtime >= 60;
  }).length;
  const shortSleepCount = relevantRecords.filter((record) => record.duration < 420).length;
  const suggestion = relevantRecords.length === 0
    ? '建议先补齐几天睡眠记录，再观察趋势。'
    : relevantRecords.length < 3
      ? '建议先把近几天睡眠补记完整，再观察是否稳定。'
      : lateBedtimeCount >= 2
        ? '建议先把晚间收尾时间往前收一点，减少连续晚睡。'
        : shortSleepCount >= 2
          ? '建议先把睡眠时长补到更稳定，再继续观察。'
          : '建议继续保持固定入睡节奏，并持续补记。';
  const summary = relevantRecords.length === 0
    ? `记录天数 0；目前没有足够依据判断作息趋势；${suggestion}`
    : [
      `记录天数 ${relevantRecords.length}`,
      `平均睡眠时长 ${formatDuration(averageDurationMinutes)}`,
      `平均质量 ${formatAverageQuality(averageQuality)}`,
      `01:00 以后入睡 ${lateBedtimeCount} 天`,
      `少于 7 小时 ${shortSleepCount} 天`,
      suggestion,
    ].join('；');

  return {
    title: '近期睡眠趋势',
    sourceId: 'wellness-sleep-trend',
    date: window.activeDate,
    summary,
    excerpt: `${window.startDate} ~ ${window.endDate}`,
    window,
    recordCount: relevantRecords.length,
    averageDurationMinutes,
    averageQuality,
    lateBedtimeCount,
    shortSleepCount,
    suggestion,
  };
};

export const summarizeWaterTrend = (
  records: DailyWater[],
  activeDate?: string,
  fallbackDate?: string,
): WaterTrendSummary => {
  const window = buildWellnessTrendWindow(activeDate, fallbackDate);
  const relevantRecords = takeWindowRecords(records, window.startDate, window.endDate);
  const amounts = relevantRecords
    .map((record) => record.amount)
    .filter((value) => Number.isFinite(value) && value > 0);
  const averageAmount = averageNumber(amounts);
  const goalMetCount = relevantRecords.filter((record) => record.amount >= record.goal).length;
  const lowIntakeCount = relevantRecords.filter((record) => record.amount < record.goal * 0.7).length;
  const suggestion = relevantRecords.length === 0
    ? '建议先补齐日常饮水记录，再判断趋势。'
    : relevantRecords.length < 3
      ? '建议优先补齐漏记，趋势才更稳定。'
      : lowIntakeCount >= 2
        ? '建议优先把补水拆到白天几个固定时点，避免后补。'
        : '建议继续保持分段补水，并及时补齐漏记。';
  const summary = relevantRecords.length === 0
    ? `记录天数 0；目前没有足够依据判断饮水趋势；${suggestion}`
    : [
      `记录天数 ${relevantRecords.length}`,
      `达标 ${goalMetCount} 天`,
      `平均摄入量 ${Math.round(averageAmount ?? 0)} ml`,
      `低于目标 70% 共 ${lowIntakeCount} 天`,
      suggestion,
    ].join('；');

  return {
    title: '近期饮水趋势',
    sourceId: 'wellness-water-trend',
    date: window.activeDate,
    summary,
    excerpt: `${window.startDate} ~ ${window.endDate}`,
    window,
    recordCount: relevantRecords.length,
    goalMetCount,
    averageAmount,
    lowIntakeCount,
    suggestion,
  };
};

export const summarizeDietTrend = (
  records: DietRecord[],
  activeDate?: string,
  fallbackDate?: string,
): DietTrendSummary => {
  const window = buildWellnessTrendWindow(activeDate, fallbackDate);
  const relevantRecords = takeWindowRecords(records, window.startDate, window.endDate);
  const breakfastDayCount = getDistinctDateCount(relevantRecords, 'breakfast');
  const lunchDayCount = getDistinctDateCount(relevantRecords, 'lunch');
  const dinnerDayCount = getDistinctDateCount(relevantRecords, 'dinner');
  const snackCount = relevantRecords.filter((record) => record.type === 'snack').length;
  const totalRecordCount = relevantRecords.length;
  const hasMissingMainMeal = breakfastDayCount === 0 || lunchDayCount === 0 || dinnerDayCount === 0;
  const suggestion = totalRecordCount === 0
    ? '建议先从最容易补的一餐开始记录，再慢慢补齐完整度。'
    : hasMissingMainMeal
      ? '建议优先补齐正餐记录，并把加餐与正餐分开记录。'
      : '建议继续把正餐与加餐分开记录，保持完整度。';
  const summary = [
    `早餐有记录 ${breakfastDayCount} 天`,
    `午餐有记录 ${lunchDayCount} 天`,
    `晚餐有记录 ${dinnerDayCount} 天`,
    `加餐 ${snackCount} 次`,
    `最近 7 天总记录条数 ${totalRecordCount}`,
    totalRecordCount === 0
      ? '目前没有足够依据判断饮食记录完整度'
      : suggestion,
    totalRecordCount === 0 ? suggestion : null,
  ].filter(Boolean).join('；');

  return {
    title: '近期饮食记录概览',
    sourceId: 'wellness-diet-overview',
    date: window.activeDate,
    summary,
    excerpt: `${window.startDate} ~ ${window.endDate}`,
    window,
    breakfastDayCount,
    lunchDayCount,
    dinnerDayCount,
    snackCount,
    totalRecordCount,
    suggestion,
  };
};

export const buildRecentWellnessDigest = (
  snapshot: Pick<{
    sleepRecords: SleepRecord[];
    waterRecords: DailyWater[];
    dietRecords: DietRecord[];
  }, 'sleepRecords' | 'waterRecords' | 'dietRecords'>,
  activeDate?: string,
  fallbackDate?: string,
): string => {
  const sleepTrend = summarizeSleepTrend(snapshot.sleepRecords, activeDate, fallbackDate);
  const waterTrend = summarizeWaterTrend(snapshot.waterRecords, activeDate, fallbackDate);
  const dietTrend = summarizeDietTrend(snapshot.dietRecords, activeDate, fallbackDate);

  return [
    `${sleepTrend.title}：${sleepTrend.summary}`,
    `${waterTrend.title}：${waterTrend.summary}`,
    `${dietTrend.title}：${dietTrend.summary}`,
  ].join('\n');
};
