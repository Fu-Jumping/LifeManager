import type { DailyWater, DietRecord, SleepNapSession, SleepRecord } from '../types';
import { resolvePositiveWaterGoal } from '../commands/waterModel';
import {
  computeCircularMeanMinutes,
  computeCircularStdDevMinutes,
  formatLogicalDate,
  isValidCalendarDate,
  parseHourMinute,
} from '../utils/logicalDate';
import { compareIsoTimestamps, isSoftDeleted } from '../utils/syncFilters';

const MILLIS_PER_DAY = 24 * 60 * 60 * 1000;

export interface WellnessTrendOptions {
  startDate?: string;
  dayStartHour?: number;
}

const formatDate = (date: Date): string => {
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  const day = String(date.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

const parseDateValue = (value?: string): number | null => {
  if (!value || !isValidCalendarDate(value)) {
    return null;
  }

  const [year, month, day] = value.split('-').map(Number);
  return Date.UTC(year, month - 1, day);
};

const shiftDate = (value: string, offsetDays: number): string => {
  const parsed = parseDateValue(value);
  if (parsed === null) {
    return value;
  }

  return formatDate(new Date(parsed + offsetDays * MILLIS_PER_DAY));
};

const parseTimeToMinutes = (value?: string): number | null => {
  const parsed = value ? parseHourMinute(value, { allow24: true }) : null;
  return parsed ? parsed.totalMinutes % 1440 : null;
};

export const resolveSingleNapDurationMinutes = (
  nap: Pick<SleepNapSession, 'startTime' | 'endTime' | 'duration'> | null | undefined,
): number => {
  if (!nap) return 0;
  if (typeof nap.duration === 'number' && Number.isFinite(nap.duration) && nap.duration > 0) {
    return Math.round(nap.duration);
  }
  const start = nap.startTime ? parseHourMinute(nap.startTime, { allow24: true }) : null;
  const end = nap.endTime ? parseHourMinute(nap.endTime, { allow24: true }) : null;
  if (start && end && (start.totalMinutes % 1440) !== (end.totalMinutes % 1440)) {
    let diff = end.totalMinutes - (start.totalMinutes % 1440);
    if (diff < 0) diff += 1440;
    return diff;
  }
  return 0;
};

export const LATE_BEDTIME_CUTOFF_MINUTES = 720;

/**
 * Q5（LM-019）：全站统一「晚睡」分界线为凌晨 00:00 到中午 11:59 入睡（0 <= minutes < 720）。
 */
export const isLateBedtimeMinutes = (bedtimeMinutes: number | null): boolean => (
  bedtimeMinutes !== null
  && Number.isFinite(bedtimeMinutes)
  && bedtimeMinutes >= 0
  && bedtimeMinutes < LATE_BEDTIME_CUTOFF_MINUTES
);

const normalizeNapIntervalSegments = (
  nap: Pick<SleepNapSession, 'startTime' | 'endTime'>,
): Array<[number, number]> | null => {
  const start = nap.startTime ? parseHourMinute(nap.startTime, { allow24: true }) : null;
  const end = nap.endTime ? parseHourMinute(nap.endTime, { allow24: true }) : null;
  if (!start || !end) {
    return null;
  }
  const startMin = start.totalMinutes % 1440;
  const endMin = end.totalMinutes;
  if (startMin === (endMin % 1440)) {
    return null;
  }
  if (endMin > startMin) {
    return [[startMin, endMin]];
  }
  return [
    [startMin, 1440],
    [0, endMin],
  ];
};

export const buildNormalizedSleepNapKey = (
  nap: Pick<SleepNapSession, 'startTime' | 'endTime' | 'duration'>,
): string => {
  const start = nap.startTime ? parseHourMinute(nap.startTime, { allow24: true }) : null;
  const end = nap.endTime ? parseHourMinute(nap.endTime, { allow24: true }) : null;
  if (start && end && (start.totalMinutes % 1440) !== (end.totalMinutes % 1440)) {
    const pad = (value: number) => String(value).padStart(2, '0');
    const startMin = start.totalMinutes % 1440;
    const endMin = end.totalMinutes % 1440;
    return `${pad(Math.floor(startMin / 60))}:${pad(startMin % 60)}|${pad(Math.floor(endMin / 60))}:${pad(endMin % 60)}`;
  }
  return `${nap.startTime ?? ''}|${nap.endTime ?? ''}|${resolveSingleNapDurationMinutes(nap)}`;
};

export const hasOverlappingNapSessions = (
  naps: readonly Pick<SleepNapSession, 'startTime' | 'endTime'>[],
): boolean => {
  const intervals: Array<[number, number]> = [];
  for (const nap of naps) {
    const segs = normalizeNapIntervalSegments(nap);
    if (!segs) continue;
    intervals.push(...segs);
  }
  if (intervals.length <= 1) {
    return false;
  }
  intervals.sort((a, b) => (a[0] - b[0]) || (a[1] - b[1]));
  let currentEnd = intervals[0]![1];
  for (let i = 1; i < intervals.length; i += 1) {
    const [start, end] = intervals[i]!;
    if (start < currentEnd) {
      return true;
    }
    currentEnd = Math.max(currentEnd, end);
  }
  return false;
};

export const resolveTotalNapDurationMinutes = (record: SleepRecord): number => {
  if (!Array.isArray(record.naps) || record.naps.length === 0) {
    return 0;
  }
  const timedIntervals: Array<[number, number]> = [];
  let untimedMinutes = 0;

  for (const nap of record.naps) {
    if (!nap) continue;
    const segs = normalizeNapIntervalSegments(nap);
    if (segs) {
      timedIntervals.push(...segs);
    } else {
      untimedMinutes += resolveSingleNapDurationMinutes(nap);
    }
  }

  let mergedTimedMinutes = 0;
  if (timedIntervals.length > 0) {
    timedIntervals.sort((a, b) => (a[0] - b[0]) || (a[1] - b[1]));
    let [curStart, curEnd] = timedIntervals[0]!;
    for (let i = 1; i < timedIntervals.length; i += 1) {
      const [start, end] = timedIntervals[i]!;
      if (start <= curEnd) {
        curEnd = Math.max(curEnd, end);
      } else {
        mergedTimedMinutes += curEnd - curStart;
        curStart = start;
        curEnd = end;
      }
    }
    mergedTimedMinutes += curEnd - curStart;
  }

  return Math.min(1440, mergedTimedMinutes + untimedMinutes);
};

export const hasMainNightSleepTime = (record: SleepRecord): boolean => {
  const parsedBed = parseHourMinute(record.bedTime, { allow24: true });
  const parsedWake = parseHourMinute(record.wakeTime, { allow24: true });
  return Boolean(
    parsedBed
    && parsedWake
    && (parsedBed.totalMinutes % 1440) !== (parsedWake.totalMinutes % 1440),
  );
};

export const isNapOnlySleepRecord = (record: SleepRecord): boolean =>
  !hasMainNightSleepTime(record) && Array.isArray(record.naps) && record.naps.length > 0;

export const hasMainNightSleepRecord = (record: SleepRecord): boolean =>
  !isNapOnlySleepRecord(record)
  && hasMainNightSleepTime(record)
  && resolveNetSleepDurationMinutes(record) > 0;

export const resolveInBedDurationMinutes = (record: SleepRecord): number => {
  if (isNapOnlySleepRecord(record)) {
    return resolveTotalNapDurationMinutes(record);
  }
  if (!Number.isFinite(record.duration) || record.duration <= 0) {
    return 0;
  }
  return Math.round(record.duration);
};

export const resolveNetSleepDurationMinutes = (record: SleepRecord): number => {
  if (!Number.isFinite(record.duration) || record.duration <= 0) {
    return 0;
  }
  const totalMinutes = Math.round(record.duration);
  const latency = (
    typeof record.sleepLatencyMinutes === 'number'
    && Number.isFinite(record.sleepLatencyMinutes)
    && record.sleepLatencyMinutes > 0
  )
    ? Math.round(record.sleepLatencyMinutes)
    : 0;
  return Math.max(0, totalMinutes - latency);
};

export const resolveEffectiveSleepDurationMinutes = (record: SleepRecord): number => (
  isNapOnlySleepRecord(record)
    ? resolveTotalNapDurationMinutes(record)
    : resolveNetSleepDurationMinutes(record)
);

export const compareSleepRecordPriority = (
  candidate: SleepRecord,
  incumbent: SleepRecord,
): number => {
  const candidateMain = hasMainNightSleepRecord(candidate) ? 1 : 0;
  const incumbentMain = hasMainNightSleepRecord(incumbent) ? 1 : 0;
  if (candidateMain !== incumbentMain) {
    return candidateMain - incumbentMain;
  }

  const candidateEffective = resolveEffectiveSleepDurationMinutes(candidate);
  const incumbentEffective = resolveEffectiveSleepDurationMinutes(incumbent);
  const candidateHasEffective = candidateEffective > 0 ? 1 : 0;
  const incumbentHasEffective = incumbentEffective > 0 ? 1 : 0;
  if (candidateHasEffective !== incumbentHasEffective) {
    return candidateHasEffective - incumbentHasEffective;
  }

  const candidateValid = (
    (Number.isFinite(candidate.duration) && candidate.duration > 0)
    || resolveTotalNapDurationMinutes(candidate) > 0
  ) ? 1 : 0;
  const incumbentValid = (
    (Number.isFinite(incumbent.duration) && incumbent.duration > 0)
    || resolveTotalNapDurationMinutes(incumbent) > 0
  ) ? 1 : 0;
  if (candidateValid !== incumbentValid) {
    return candidateValid - incumbentValid;
  }

  // Q10 (LM-076): 同日有效性相同层级下优先保留 manual 手动记录
  const candidateManual = (candidate.source ?? 'manual') === 'manual' ? 1 : 0;
  const incumbentManual = (incumbent.source ?? 'manual') === 'manual' ? 1 : 0;
  if (candidateManual !== incumbentManual) {
    return candidateManual - incumbentManual;
  }

  const recencyDiff = compareIsoTimestamps(candidate.updatedAt, incumbent.updatedAt);
  if (recencyDiff !== 0) {
    return recencyDiff;
  }

  return candidateEffective - incumbentEffective;
};

const buildSleepNapKey = (
  nap: Pick<SleepNapSession, 'startTime' | 'endTime' | 'duration'>,
): string => buildNormalizedSleepNapKey(nap);

const shouldReplaceMergedNap = (
  existing: SleepNapSession,
  candidate: SleepNapSession,
): boolean => {
  const existingHasPositive = Number.isFinite(existing.duration) && existing.duration > 0;
  const candidateHasPositive = Number.isFinite(candidate.duration) && candidate.duration > 0;
  if (candidateHasPositive !== existingHasPositive) {
    return candidateHasPositive;
  }
  const existingHasNote = Boolean(existing.note?.trim());
  const candidateHasNote = Boolean(candidate.note?.trim());
  return candidateHasNote && !existingHasNote;
};

export const dedupeSleepRecordsByDate = (records: SleepRecord[]): SleepRecord[] => {
  const groupedByDate = new Map<string, SleepRecord[]>();
  for (const record of records) {
    if (!record || isSoftDeleted(record.deletedAt) || !record.date) {
      continue;
    }
    const group = groupedByDate.get(record.date);
    if (group) {
      group.push(record);
    } else {
      groupedByDate.set(record.date, [record]);
    }
  }

  const deduped: SleepRecord[] = [];
  for (const group of groupedByDate.values()) {
    let winner = group[0]!;
    for (let i = 1; i < group.length; i += 1) {
      const candidate = group[i]!;
      if (compareSleepRecordPriority(candidate, winner) > 0) {
        winner = candidate;
      }
    }

    if (group.length > 1) {
      const winnerNaps = Array.isArray(winner.naps) ? winner.naps : [];
      const napIndexByKey = new Map<string, number>();
      const mergedNaps: SleepNapSession[] = [];
      for (const nap of winnerNaps) {
        const key = buildSleepNapKey(nap);
        const existingIdx = napIndexByKey.get(key);
        if (existingIdx === undefined) {
          napIndexByKey.set(key, mergedNaps.length);
          mergedNaps.push(nap);
        } else if (shouldReplaceMergedNap(mergedNaps[existingIdx]!, nap)) {
          mergedNaps[existingIdx] = nap;
        }
      }
      let hasSecondaryChanges = false;
      for (const record of group) {
        if (record === winner || !Array.isArray(record.naps)) {
          continue;
        }
        for (const nap of record.naps) {
          const key = buildSleepNapKey(nap);
          const existingIdx = napIndexByKey.get(key);
          if (existingIdx === undefined) {
            napIndexByKey.set(key, mergedNaps.length);
            mergedNaps.push(nap);
            hasSecondaryChanges = true;
          } else if (shouldReplaceMergedNap(mergedNaps[existingIdx]!, nap)) {
            mergedNaps[existingIdx] = nap;
            hasSecondaryChanges = true;
          }
        }
      }
      if (hasSecondaryChanges) {
        winner = {
          ...winner,
          naps: mergedNaps,
        };
      }
    }

    deduped.push(winner);
  }

  return deduped.sort((left, right) => right.date.localeCompare(left.date));
};

const dedupeLatestWaterRecordsByDate = (records: DailyWater[]): DailyWater[] => {
  const byDate = new Map<string, DailyWater>();
  for (const record of records) {
    if (!record || isSoftDeleted(record.deletedAt) || !record.date) {
      continue;
    }
    if (!Number.isFinite(record.amount) || record.amount < 0) {
      continue;
    }
    const existing = byDate.get(record.date);
    if (!existing) {
      byDate.set(record.date, record);
      continue;
    }

    const recencyDiff = compareIsoTimestamps(record.updatedAt, existing.updatedAt);
    if (
      recencyDiff > 0
      || (recencyDiff === 0 && record.amount >= existing.amount)
    ) {
      byDate.set(record.date, record);
    }
  }
  return [...byDate.values()].sort((left, right) => right.date.localeCompare(left.date));
};

export const dedupeWaterRecordsByDate = (records: DailyWater[]): DailyWater[] =>
  dedupeLatestWaterRecordsByDate(records)
    .filter((record) => Number.isFinite(record.amount) && record.amount > 0);

export const findWaterRecordForDate = (
  records: DailyWater[] | undefined,
  date: string,
): DailyWater | undefined => {
  if (!Array.isArray(records) || !date) {
    return undefined;
  }
  let best: DailyWater | undefined;
  for (const record of records) {
    if (!record || isSoftDeleted(record.deletedAt) || record.date !== date) {
      continue;
    }
    if (!Number.isFinite(record.amount) || record.amount < 0) {
      continue;
    }
    if (!best) {
      best = record;
      continue;
    }
    const recencyDiff = compareIsoTimestamps(record.updatedAt, best.updatedAt);
    if (
      recencyDiff > 0
      || (recencyDiff === 0 && record.amount >= best.amount)
    ) {
      best = record;
    }
  }
  return best;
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
    !isSoftDeleted(record.deletedAt)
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

export interface SleepQualityDayPoint {
  date: string;
  quality: number;
}

export interface SleepTrendSummary extends WellnessTrendSummaryBase {
  title: '近期睡眠趋势';
  sourceId: 'wellness-sleep-trend';
  recordCount: number;
  recordedNights: number;
  averageDurationMinutes: number | null;
  averageQuality: number | null;
  bedTimeRegularityDeltaMinutes: number | null;
  wakeTimeRegularityDeltaMinutes: number | null;
  wakeEnergyAverage: number | null;
  totalNightMinutes: number;
  totalNapMinutes: number;
  lateBedtimeCount: number;
  shortSleepCount: number;
  perDayQuality: SleepQualityDayPoint[];
  suggestion: string;
}

export interface SleepTrendMetrics {
  window: WellnessTrendWindow;
  records: SleepRecord[];
  recordCount: number;
  recordedNights: number;
  averageDurationMinutes: number | null;
  averageQuality: number | null;
  bedTimeRegularityDeltaMinutes: number | null;
  wakeTimeRegularityDeltaMinutes: number | null;
  wakeEnergyAverage: number | null;
  totalNightMinutes: number;
  totalNapMinutes: number;
  lateBedtimeCount: number;
  shortSleepCount: number;
}

export type SleepTrendAggregateMetrics = Omit<SleepTrendMetrics, 'window' | 'records'>;

export interface SleepRegularitySummary {
  sd: number;
  label: '样本不足' | '很稳定' | '较稳定' | '略波动' | '波动大';
}

export interface SleepWindowKpis {
  startDate: string;
  endDate: string;
  recordedNights: number;
  totalRecordCount: number;
  averageDurationMinutes: number | null;
  avgNetMinutes: number;
  avgInBedMinutes: number;
  avgBedMin: number | null;
  avgWakeMin: number | null;
  averageQuality: number | null;
  avgQuality: number;
  goalRate: number;
  regularity: SleepRegularitySummary;
  totalNightMinutes: number;
  totalNapMinutes: number;
  lateBedtimeCount: number;
  shortSleepCount: number;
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

// 默认兜底改用逻辑本地日期（兼容 dayStartHour 与本地时区）。
export const resolveWellnessActiveDate = (
  activeDate?: string,
  fallbackDate?: string,
  dayStartHour?: number,
): string => {
  const effectiveFallback = fallbackDate ?? formatLogicalDate(undefined, dayStartHour);
  return parseDateValue(activeDate) === null ? effectiveFallback : activeDate!;
};

export const buildWellnessTrendWindow = (
  activeDate?: string,
  fallbackDate?: string,
  options?: WellnessTrendOptions,
): WellnessTrendWindow => {
  const resolvedActiveDate = resolveWellnessActiveDate(
    activeDate,
    fallbackDate,
    options?.dayStartHour,
  );
  const explicitStart = options?.startDate;
  const hasValidStart = Boolean(
    explicitStart
    && parseDateValue(explicitStart) !== null
    && explicitStart <= resolvedActiveDate,
  );

  return {
    activeDate: resolvedActiveDate,
    startDate: hasValidStart ? explicitStart! : shiftDate(resolvedActiveDate, -6),
    endDate: resolvedActiveDate,
  };
};

export const summarizeSleepTrend = (
  records: SleepRecord[],
  activeDate?: string,
  fallbackDate?: string,
  options?: WellnessTrendOptions,
): SleepTrendSummary => {
  const metrics = calculateSleepTrendMetrics(records, activeDate, fallbackDate, options);
  const { window, records: relevantRecords } = metrics;
  const {
    recordCount,
    recordedNights,
    averageDurationMinutes,
    averageQuality,
    bedTimeRegularityDeltaMinutes,
    wakeTimeRegularityDeltaMinutes,
    wakeEnergyAverage,
    totalNightMinutes,
    totalNapMinutes,
    lateBedtimeCount,
    shortSleepCount,
  } = metrics;
  const totalNightHours = Number((totalNightMinutes / 60).toFixed(1));
  const totalNapHours = Number((totalNapMinutes / 60).toFixed(1));

  const regularityLabel = (
    bedTimeRegularityDeltaMinutes !== null && wakeTimeRegularityDeltaMinutes !== null
  )
    ? `入睡波动 ±${Math.round(bedTimeRegularityDeltaMinutes)} 分钟；起床波动 ±${Math.round(wakeTimeRegularityDeltaMinutes)} 分钟`
    : '规律性波动暂无足够数据';
  const wakeEnergyLabel = wakeEnergyAverage === null
    ? '恢复感均值 无'
    : `恢复感均值 ${wakeEnergyAverage.toFixed(1)} / 5`;
  const structureLabel = `结构：夜间 ${totalNightHours}h + 午睡 ${totalNapHours}h`;
  // 近 ≤7 天逐日质量明细（日期升序），供查询/上下文证据直接引用真实逐日分数。
  const perDayQuality = relevantRecords
    .filter((record) => (
      !isNapOnlySleepRecord(record)
      && hasMainNightSleepRecord(record)
      && resolveNetSleepDurationMinutes(record) > 0
    ))
    .map((record) => ({ record, quality: Number(record.quality) }))
    .filter((item) => Number.isFinite(item.quality) && item.quality >= 1 && item.quality <= 5)
    .sort((left, right) => left.record.date.localeCompare(right.record.date))
    .map((item) => ({ date: item.record.date, quality: item.quality }));
  const perDayQualityLabel = perDayQuality
    .map((point) => `${point.date.slice(5)} ${point.quality}分`)
    .join('、');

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
      `记录天数 ${recordCount}`,
      `平均睡眠时长 ${formatDuration(averageDurationMinutes)}`,
      `平均质量 ${formatAverageQuality(averageQuality)}`,
      `逐日质量 ${perDayQualityLabel}`,
      regularityLabel,
      wakeEnergyLabel,
      structureLabel,
      `凌晨 0 点后入睡 ${lateBedtimeCount} 天`,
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
    recordCount,
    recordedNights,
    averageDurationMinutes,
    averageQuality,
    bedTimeRegularityDeltaMinutes,
    wakeTimeRegularityDeltaMinutes,
    wakeEnergyAverage,
    totalNightMinutes,
    totalNapMinutes,
    lateBedtimeCount,
    shortSleepCount,
    perDayQuality,
    suggestion,
  };
};

export const calculateSleepTrendMetrics = (
  records: SleepRecord[],
  activeDate?: string,
  fallbackDate?: string,
  options?: WellnessTrendOptions,
): SleepTrendMetrics => {
  const window = buildWellnessTrendWindow(activeDate, fallbackDate, options);
  const relevantRecords = dedupeSleepRecordsByDate(
    takeWindowRecords(records, window.startDate, window.endDate),
  );
  const aggregate = calculateSleepTrendMetricsFromRecords(relevantRecords);

  return {
    window,
    records: relevantRecords,
    ...aggregate,
  };
};

export const calculateSleepTrendMetricsFromRecords = (
  records: SleepRecord[],
): SleepTrendAggregateMetrics => {
  const relevantRecords = dedupeSleepRecordsByDate(records);
  const mainNightRecords = relevantRecords.filter((record) => (
    !isNapOnlySleepRecord(record)
    && hasMainNightSleepRecord(record)
    && resolveNetSleepDurationMinutes(record) > 0
  ));
  const netDurations = mainNightRecords.map(resolveNetSleepDurationMinutes);
  const qualities = mainNightRecords
    .map((record) => Number(record.quality))
    .filter((value) => Number.isFinite(value) && value >= 1 && value <= 5);
  const bedValues = mainNightRecords
    .map((record) => parseTimeToMinutes(record.bedTime))
    .filter((value): value is number => value !== null);
  const wakeValues = mainNightRecords
    .map((record) => parseTimeToMinutes(record.wakeTime))
    .filter((value): value is number => value !== null);
  const wakeEnergyValues = relevantRecords
    .map((record) => record.wakeEnergy)
    .filter(
      (value): value is NonNullable<SleepRecord['wakeEnergy']> =>
        typeof value === 'number'
        && Number.isFinite(value)
        && Number.isInteger(value)
        && value >= 1
        && value <= 5,
    );
  const totalNightMinutes = netDurations.reduce((sum, value) => sum + value, 0);
  const totalNapMinutes = relevantRecords.reduce(
    (sum, record) => sum + resolveTotalNapDurationMinutes(record),
    0,
  );
  const averageDurationMinutes = averageNumber(netDurations);
  const averageQuality = averageNumber(qualities);
  const wakeEnergyAverage = averageNumber(wakeEnergyValues);
  const rawBedRegularity = computeCircularStdDevMinutes(bedValues);
  const rawWakeRegularity = computeCircularStdDevMinutes(wakeValues);
  const bedTimeRegularityDeltaMinutes = rawBedRegularity === null
    ? (bedValues.length >= 2 ? 360 : null)
    : rawBedRegularity;
  const wakeTimeRegularityDeltaMinutes = rawWakeRegularity === null
    ? (wakeValues.length >= 2 ? 360 : null)
    : rawWakeRegularity;
  // Q5（LM-019）：全站统一「晚睡」为凌晨 00:00–中午 11:59 入睡（0 <= minutes < 720）。
  // 仅统计含夜间主睡眠的记录，排除纯午睡归一化占位 '00:00' 的污染。
  const lateBedtimeCount = mainNightRecords.filter((record) =>
    isLateBedtimeMinutes(parseTimeToMinutes(record.bedTime)),
  ).length;
  const shortSleepCount = netDurations.filter((duration) => duration < 420).length;

  return {
    recordCount: relevantRecords.length,
    recordedNights: mainNightRecords.length,
    averageDurationMinutes,
    averageQuality,
    bedTimeRegularityDeltaMinutes,
    wakeTimeRegularityDeltaMinutes,
    wakeEnergyAverage,
    totalNightMinutes,
    totalNapMinutes,
    lateBedtimeCount,
    shortSleepCount,
  };
};

export const computeSleepRegularity = (records: SleepRecord[]): SleepRegularitySummary => {
  const bedValues = dedupeSleepRecordsByDate(records)
    .filter(hasMainNightSleepRecord)
    .map((record) => parseTimeToMinutes(record.bedTime))
    .filter((value): value is number => value !== null);
  if (bedValues.length < 2) {
    return { sd: 0, label: '样本不足' };
  }
  const rawSd = computeCircularStdDevMinutes(bedValues);
  if (rawSd === null) {
    return { sd: 360, label: '波动大' };
  }
  const sd = Math.round(rawSd);
  const label: SleepRegularitySummary['label'] = sd <= 20
    ? '很稳定'
    : sd <= 35
      ? '较稳定'
      : sd <= 55
        ? '略波动'
        : '波动大';
  return { sd, label };
};

export const computeSleepWindowKpis = (
  records: SleepRecord[],
  activeDate?: string,
  options?: {
    windowDays?: number;
    fallbackDate?: string;
    dayStartHour?: number;
  },
): SleepWindowKpis => {
  const rawWindowDays = options?.windowDays;
  const windowDays = typeof rawWindowDays === 'number' && Number.isFinite(rawWindowDays) && rawWindowDays > 0
    ? Math.max(1, Math.round(rawWindowDays))
    : 7;
  const endDate = resolveWellnessActiveDate(
    activeDate,
    options?.fallbackDate,
    options?.dayStartHour,
  );
  const startDate = shiftDate(endDate, -(windowDays - 1));
  const windowRecords = dedupeSleepRecordsByDate(
    takeWindowRecords(records, startDate, endDate),
  );
  const aggregate = calculateSleepTrendMetricsFromRecords(windowRecords);
  const mainNightRecords = windowRecords.filter(hasMainNightSleepRecord);
  const bedValues = mainNightRecords
    .map((record) => parseTimeToMinutes(record.bedTime))
    .filter((value): value is number => value !== null);
  const wakeValues = mainNightRecords
    .map((record) => parseTimeToMinutes(record.wakeTime))
    .filter((value): value is number => value !== null);
  const circularBedMean = computeCircularMeanMinutes(bedValues);
  const circularWakeMean = computeCircularMeanMinutes(wakeValues);
  const avgBedMin = circularBedMean === null ? null : Math.round(circularBedMean) % 1440;
  const avgWakeMin = circularWakeMean === null ? null : Math.round(circularWakeMean) % 1440;
  const avgInBedMinutes = mainNightRecords.length > 0
    ? Math.round(
      mainNightRecords.reduce((sum, record) => sum + resolveInBedDurationMinutes(record), 0)
      / mainNightRecords.length,
    )
    : 0;
  const avgNetMinutes = aggregate.averageDurationMinutes === null
    ? 0
    : Math.round(aggregate.averageDurationMinutes);
  const goalRate = mainNightRecords.length > 0
    ? Math.round(
      (mainNightRecords.filter((record) => resolveNetSleepDurationMinutes(record) >= 420).length
      / mainNightRecords.length) * 100,
    )
    : 0;

  return {
    startDate,
    endDate,
    recordedNights: aggregate.recordedNights,
    totalRecordCount: aggregate.recordCount,
    averageDurationMinutes: aggregate.averageDurationMinutes,
    avgNetMinutes,
    avgInBedMinutes,
    avgBedMin,
    avgWakeMin,
    averageQuality: aggregate.averageQuality,
    avgQuality: aggregate.averageQuality ?? 0,
    goalRate,
    regularity: computeSleepRegularity(mainNightRecords),
    totalNightMinutes: aggregate.totalNightMinutes,
    totalNapMinutes: aggregate.totalNapMinutes,
    lateBedtimeCount: aggregate.lateBedtimeCount,
    shortSleepCount: aggregate.shortSleepCount,
  };
};

export const summarizeWaterTrend = (
  records: DailyWater[],
  activeDate?: string,
  fallbackDate?: string,
  options?: WellnessTrendOptions,
): WaterTrendSummary => {
  const window = buildWellnessTrendWindow(activeDate, fallbackDate, options);
  const relevantRecords = dedupeWaterRecordsByDate(
    takeWindowRecords(records, window.startDate, window.endDate),
  );
  const amounts = relevantRecords.map((record) => record.amount);
  const averageAmount = averageNumber(amounts);
  const goalMetCount = relevantRecords.filter(
    (record) => record.amount >= resolvePositiveWaterGoal(record.goal),
  ).length;
  const lowIntakeCount = relevantRecords.filter(
    (record) => record.amount < resolvePositiveWaterGoal(record.goal) * 0.7,
  ).length;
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
  options?: WellnessTrendOptions,
): DietTrendSummary => {
  const window = buildWellnessTrendWindow(activeDate, fallbackDate, options);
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
  options?: WellnessTrendOptions,
): string => {
  const sleepTrend = summarizeSleepTrend(snapshot.sleepRecords, activeDate, fallbackDate, options);
  const waterTrend = summarizeWaterTrend(snapshot.waterRecords, activeDate, fallbackDate, options);
  const dietTrend = summarizeDietTrend(snapshot.dietRecords, activeDate, fallbackDate, options);

  return [
    `${sleepTrend.title}：${sleepTrend.summary}`,
    `${waterTrend.title}：${waterTrend.summary}`,
    `${dietTrend.title}：${dietTrend.summary}`,
  ].join('\n');
};
