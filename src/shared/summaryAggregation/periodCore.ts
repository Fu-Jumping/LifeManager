import type {
  DBData,
  DietRecord,
  DailyWater,
  FocusLog,
  Habit,
  HabitRecord,
  ProgressRecord,
  SleepRecord,
  Task,
} from '../../types';
import { getSleepFactorMeta, SLEEP_FACTOR_META } from '../../constants/sleepFactors';
import {
  getProjectTasksForMonthExport,
  getProjectTasksForStats,
  getWeeklyProjectCollections,
} from '../../services/projectCollections';
import { buildNonProjectTaskRangeSummary } from '../../services/recurringTaskRangeSummary';
import {
  calculateSleepTrendMetricsFromRecords,
  dedupeSleepRecordsByDate,
  dedupeWaterRecordsByDate,
  hasMainNightSleepRecord,
  isNapOnlySleepRecord,
  resolveNetSleepDurationMinutes,
} from '../../services/wellnessTrends';
import { isHabitDueOnDate } from '../../utils/habitSchedule';
import {
  diffCalendarDaysUtc,
  formatLogicalDate,
  isValidCalendarDate,
  normalizeDayStartHour,
  parsePureCalendarDateParts,
} from '../../utils/logicalDate';
import {
  computeTaskCompletionStats,
  sumSafeNonNegative,
  sumSafePositive,
  toSafeFiniteNonNegative,
  toSafePositiveNumber,
} from '../../utils/numberSanitize';
import {
  compareIsoTimestamps,
  isActiveFocusLog,
  isActiveHabit,
  isActiveHabitRecord,
  isActiveSyncEntity,
} from '../../utils/syncFilters';
import {
  buildProjectDailyTrend,
  buildProjectMonthlyTrend,
  countActiveProjects,
  projectHistoricalTaskForExport,
} from './projectMetrics';
import type {
  SummaryAggregationOptions,
  SummaryDailyFocusPoint,
  SummaryDietStats,
  SummaryHabitItem,
  SummaryPeriodStats,
  SummaryProgressTask,
  SummarySleepInfluence,
  SummarySleepStats,
  SummaryTagDistributionItem,
  WeeklyHabitDayState,
} from './types';
import {
  enumerateCalendarDates,
  formatWeekdayPure,
  LARGE_RANGE_NOTICE_DAYS,
  MAX_RANGE_DAILY_ENUM_DAYS,
} from './windowRules';

const TAKEOUT_BASE_TAGS = new Set(['canteen', 'takeout', 'homemade', 'restaurant']);
const MAX_MONTHLY_BUCKETS = 120;

export interface PeriodAggregationCoreResult {
  valid: boolean;
  startDate: string;
  endDate: string;
  effectiveEndDate: string;
  dayStartHour: number;
  startOfWeek: 0 | 1;
  logicalToday: string;
  username: string;
  isHistoricalPeriod: boolean;
  hasElapsedDates: boolean;
  elapsedDaysCount: number;
  totalSpanDays: number;
  liveFocusMinutes: number;
  hasLiveFocus: boolean;
  completedTasks: number;
  activeTaskTotal: number;
  completionRate: number;
  stats: SummaryPeriodStats;
  dailyFocus: SummaryDailyFocusPoint[];
  tagDistribution: SummaryTagDistributionItem[];
  habits: SummaryHabitItem[];
  sleepStats?: SummarySleepStats;
  dietStats?: SummaryDietStats;
  progressTasks: SummaryProgressTask[];
  activeProjectCount: number;
  rangeTruncated: boolean;
  aggregationGranularity: 'day' | 'month';
  rangeWarning?: string;
}

const buildActiveHabitRecordMapPure = (records: readonly HabitRecord[]): Map<string, HabitRecord> => {
  const map = new Map<string, HabitRecord>();
  for (const record of records) {
    if (!record || !isActiveHabitRecord(record)) continue;
    const key = `${record.habitId}\u0000${record.date}`;
    const existing = map.get(key);
    if (!existing || compareIsoTimestamps(record.updatedAt, existing.updatedAt) >= 0) {
      map.set(key, record);
    }
  }
  return map;
};

const enumerateMonthKeys = (startDate: string, endDate: string): string[] => {
  const startParts = parsePureCalendarDateParts(startDate);
  const endParts = parsePureCalendarDateParts(endDate);
  if (!startParts || !endParts) {
    return [];
  }
  const keys: string[] = [];
  let year = startParts.year;
  let month = startParts.month;
  let guard = 0;

  while (
    (year < endParts.year || (year === endParts.year && month <= endParts.month))
    && guard < MAX_MONTHLY_BUCKETS
  ) {
    keys.push(`${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}`);
    month += 1;
    if (month > 12) {
      month = 1;
      year += 1;
    }
    guard += 1;
  }

  return keys;
};

const computeSleepStatsWithInfluence = (
  sleepRecords: readonly SleepRecord[],
  startStr: string,
  effectiveEndStr: string,
  hasElapsedDates: boolean,
): SummarySleepStats | undefined => {
  if (!hasElapsedDates) {
    return undefined;
  }

  const deduped = dedupeSleepRecordsByDate(
    sleepRecords.filter(
      (record) =>
        Boolean(record)
        && isActiveSyncEntity(record)
        && isValidCalendarDate(record.date)
        && record.date >= startStr
        && record.date <= effectiveEndStr,
    ),
  );
  const nightSleepRecords = deduped.filter(
    (record) =>
      !isNapOnlySleepRecord(record)
      && hasMainNightSleepRecord(record)
      && resolveNetSleepDurationMinutes(record) > 0,
  );

  if (nightSleepRecords.length === 0) {
    return undefined;
  }

  const metrics = calculateSleepTrendMetricsFromRecords(nightSleepRecords);
  const avgDuration = metrics.averageDurationMinutes !== null
    ? Math.round(metrics.averageDurationMinutes)
    : 0;
  // DC-12：保留无主观评分语义（null），不压成 0 误显「0.0 分 · 未知」
  const avgQuality = metrics.averageQuality !== null
    && Number.isFinite(metrics.averageQuality)
    && metrics.averageQuality > 0
    ? metrics.averageQuality
    : null;

  let influence: SummarySleepInfluence | undefined;

  // DC-01 & DC-11：周/月/区间共享睡眠因子归并计算，统一经 getSleepFactorMeta 合并别名并用 Map 防原型键污染
  if (nightSleepRecords.length >= 5 && avgQuality !== null && avgQuality > 0) {
    const factorStats = new Map<string, { totalQuality: number; count: number }>();

    for (const record of nightSleepRecords) {
      const quality = Number(record.quality);
      if (!Number.isFinite(quality) || quality < 1 || quality > 5) {
        continue;
      }
      const canonicalTags = new Set<string>();
      for (const rawTag of record.tags || []) {
        if (typeof rawTag !== 'string') continue;
        const trimmed = rawTag.trim();
        if (!trimmed) continue;
        const canonicalId = getSleepFactorMeta(trimmed)?.id ?? trimmed;
        canonicalTags.add(canonicalId);
      }
      canonicalTags.forEach((canonicalId) => {
        const existing = factorStats.get(canonicalId);
        if (existing) {
          existing.totalQuality += quality;
          existing.count += 1;
        } else {
          factorStats.set(canonicalId, { totalQuality: quality, count: 1 });
        }
      });
    }

    const factors: Array<{ name: string; impact: number }> = [];
    for (const factor of SLEEP_FACTOR_META) {
      const stat = factorStats.get(factor.id);
      if (!stat || stat.count < 2) continue;
      const average = stat.totalQuality / stat.count;
      const impact = ((average - avgQuality) / avgQuality) * 100;
      factors.push({ name: factor.label, impact: Number(impact) });
    }

    influence = {
      positive: factors
        .filter((factor) => factor.impact > 0)
        .sort((a, b) => b.impact - a.impact)
        .slice(0, 3),
      negative: factors
        .filter((factor) => factor.impact < 0)
        .sort((a, b) => a.impact - b.impact)
        .slice(0, 3),
    };
  }

  return {
    avgDuration,
    avgQuality,
    totalRecords: nightSleepRecords.length,
    ...(influence ? { influence } : {}),
  };
};

const computeDietStatsPure = (
  dietRecords: readonly DietRecord[],
  waterRecords: readonly DailyWater[],
  startStr: string,
  effectiveEndStr: string,
  elapsedDaysCount: number,
  hasElapsedDates: boolean,
): SummaryDietStats | undefined => {
  if (!hasElapsedDates) {
    return undefined;
  }

  const relevantMeals = dietRecords.filter(
    (record) =>
      Boolean(record)
      && isActiveSyncEntity(record)
      && isValidCalendarDate(record.date)
      && record.date >= startStr
      && record.date <= effectiveEndStr,
  );
  const relevantWater = dedupeWaterRecordsByDate(
    waterRecords.filter(
      (record) =>
        Boolean(record)
        && isActiveSyncEntity(record)
        && isValidCalendarDate(record.date)
        && record.date >= startStr
        && record.date <= effectiveEndStr,
    ),
  );

  const totalWater = sumSafeNonNegative(relevantWater.map((cur) => cur.amount));

  // DC-08：周期内无饮食且饮水为 0 时返回 undefined，不渲染全 0 饮食饮水卡片
  if (relevantMeals.length === 0 && totalWater === 0) {
    return undefined;
  }

  const avgWater = elapsedDaysCount > 0 ? Math.round(totalWater / elapsedDaysCount) : 0;
  const totalCost = Math.round(
    relevantMeals.reduce((acc, cur) => acc + toSafeFiniteNonNegative(cur.cost), 0) * 100,
  ) / 100;
  const validBaseMeals = relevantMeals.filter((record) =>
    Array.isArray(record.tags) && record.tags.some((tag) => TAKEOUT_BASE_TAGS.has(tag)),
  );
  const takeoutCount = validBaseMeals.filter((record) => record.tags?.includes('takeout')).length;
  const takeoutRate = validBaseMeals.length > 0
    ? Math.round((takeoutCount / validBaseMeals.length) * 100)
    : 0;

  return {
    totalWater,
    avgWater,
    totalMeals: relevantMeals.length,
    takeoutRate,
    totalCost,
  };
};

export function resolveLogicalTodayFromOptions(
  data: DBData,
  opts?: SummaryAggregationOptions,
): { logicalToday: string; dayStartHour: number; startOfWeek: 0 | 1 } {
  const dayStartHour = normalizeDayStartHour(
    opts?.dayStartHour ?? data?.settings?.schedule?.dayStartHour ?? 0,
  );
  const startOfWeek: 0 | 1 = (opts?.startOfWeek ?? data?.settings?.schedule?.startOfWeek) === 0 ? 0 : 1;

  if (typeof opts?.logicalToday === 'string' && isValidCalendarDate(opts.logicalToday.trim())) {
    return { logicalToday: opts.logicalToday.trim(), dayStartHour, startOfWeek };
  }
  if (opts?.nowIso) {
    const resolved = formatLogicalDate(opts.nowIso, dayStartHour);
    if (isValidCalendarDate(resolved)) {
      return { logicalToday: resolved, dayStartHour, startOfWeek };
    }
  }
  return {
    logicalToday: formatLogicalDate(undefined, dayStartHour),
    dayStartHour,
    startOfWeek,
  };
}

export function buildPeriodAggregationCore(params: {
  data: DBData;
  startDate: string;
  endDate: string;
  mode: 'weekly' | 'monthly' | 'range';
  opts?: SummaryAggregationOptions;
}): PeriodAggregationCoreResult {
  const { data, startDate, endDate, mode, opts } = params;
  const { logicalToday, dayStartHour, startOfWeek } = resolveLogicalTodayFromOptions(data, opts);
  const username = data?.settings?.general?.username || '用户';

  const rawStart = typeof startDate === 'string' ? startDate.trim() : '';
  const rawEnd = typeof endDate === 'string' ? endDate.trim() : '';

  if (!isValidCalendarDate(rawStart) || !isValidCalendarDate(rawEnd)) {
    return {
      valid: false,
      startDate: rawStart,
      endDate: rawEnd,
      effectiveEndDate: '',
      dayStartHour,
      startOfWeek,
      logicalToday,
      username,
      isHistoricalPeriod: false,
      hasElapsedDates: false,
      elapsedDaysCount: 0,
      totalSpanDays: 0,
      liveFocusMinutes: 0,
      hasLiveFocus: false,
      completedTasks: 0,
      activeTaskTotal: 0,
      completionRate: 0,
      stats: {
        totalFocus: 0,
        avgFocus: 0,
        completionRate: '0%',
        completionDetail: '0/0 项',
        elapsedDays: 0,
      },
      dailyFocus: [],
      tagDistribution: [],
      habits: [],
      sleepStats: undefined,
      dietStats: undefined,
      progressTasks: [],
      activeProjectCount: 0,
      rangeTruncated: false,
      aggregationGranularity: 'day',
    };
  }

  const [startStr, endStr] = rawStart <= rawEnd ? [rawStart, rawEnd] : [rawEnd, rawStart];
  const effectiveEndStr = endStr > logicalToday ? logicalToday : endStr;
  const hasElapsedDates = effectiveEndStr >= startStr;
  const isHistoricalPeriod = effectiveEndStr < logicalToday;
  const totalSpanDays = Math.max(1, (diffCalendarDaysUtc(startStr, endStr) ?? 0) + 1);
  const elapsedDaysCount = hasElapsedDates
    ? Math.max(1, (diffCalendarDaysUtc(startStr, effectiveEndStr) ?? 0) + 1)
    : 0;

  const safeTasks: Task[] = Array.isArray(data?.tasks) ? data.tasks : [];
  const safeOccurrences = Array.isArray(data?.taskOccurrences) ? data.taskOccurrences : [];
  const safeFocusLogs: FocusLog[] = Array.isArray(data?.focusLogs) ? data.focusLogs : [];
  const safeProgressRecords: ProgressRecord[] = Array.isArray(data?.progressRecords) ? data.progressRecords : [];
  const safeHabits: Habit[] = Array.isArray(data?.habits) ? data.habits : [];
  const safeHabitRecords: HabitRecord[] = Array.isArray(data?.habitRecords) ? data.habitRecords : [];
  const safeSleepRecords: SleepRecord[] = Array.isArray(data?.sleepRecords) ? data.sleepRecords : [];
  const safeDietRecords: DietRecord[] = Array.isArray(data?.dietRecords) ? data.dietRecords : [];
  const safeWaterRecords: DailyWater[] = Array.isArray(data?.waterRecords) ? data.waterRecords : [];

  const allActiveFocusLogs = safeFocusLogs.filter(
    (log) => Boolean(log) && isActiveFocusLog(log) && toSafePositiveNumber(log.duration) > 0,
  );
  const periodFocusLogs = hasElapsedDates
    ? allActiveFocusLogs.filter((log) => log.date >= startStr && log.date <= effectiveEndStr)
    : [];
  const liveFocusMinutes = sumSafePositive(periodFocusLogs.map((log) => log.duration));
  const avgFocus = elapsedDaysCount > 0 ? Math.round(liveFocusMinutes / elapsedDaysCount) : 0;

  const focusMinutesByDate = new Map<string, number>();
  const focusMinutesByMonth = new Map<string, number>();
  const tagMap = new Map<string, number>();

  for (const log of periodFocusLogs) {
    const duration = toSafePositiveNumber(log.duration);
    if (duration <= 0) continue;
    focusMinutesByDate.set(log.date, (focusMinutesByDate.get(log.date) ?? 0) + duration);
    const monthKey = log.date.slice(0, 7);
    focusMinutesByMonth.set(monthKey, (focusMinutesByMonth.get(monthKey) ?? 0) + duration);
    // DC-11 & DC-16#6：用 Map 聚合防原型键污染，并对 tag 做 .trim()
    const tag = typeof log.tag === 'string' && log.tag.trim() ? log.tag.trim() : '无标签';
    tagMap.set(tag, (tagMap.get(tag) ?? 0) + duration);
  }

  const tagDistribution: SummaryTagDistributionItem[] = Array.from(tagMap.entries())
    .map(([name, value]) => ({ name, value }))
    .sort((a, b) => b.value - a.value);

  // XV-02 / DC-16#3：日枚举上限 1100 天（覆盖 3 年），超出自动切换按月汇总防卡死
  const useMonthlyAggregation = mode === 'range' && totalSpanDays > MAX_RANGE_DAILY_ENUM_DAYS;
  const aggregationGranularity: 'day' | 'month' = useMonthlyAggregation ? 'month' : 'day';
  const rangeTruncated = useMonthlyAggregation;
  const rangeWarning = useMonthlyAggregation
    ? `所选区间共 ${totalSpanDays} 天（超过 ${MAX_RANGE_DAILY_ENUM_DAYS} 天逐日上限），趋势图已自动按月汇总展示`
    : mode === 'range' && totalSpanDays > LARGE_RANGE_NOTICE_DAYS
      ? `所选区间共 ${totalSpanDays} 天（超过 ${LARGE_RANGE_NOTICE_DAYS} 天），总结导出已完整覆盖该区间`
      : undefined;

  let dailyFocus: SummaryDailyFocusPoint[] = [];
  let monthKeys: string[] = [];

  if (useMonthlyAggregation) {
    monthKeys = enumerateMonthKeys(startStr, endStr);
    dailyFocus = monthKeys.map((monthKey) => ({
      date: `${monthKey}-01`,
      value: focusMinutesByMonth.get(monthKey) ?? 0,
      label: monthKey,
    }));
  } else {
    const periodDates = enumerateCalendarDates(startStr, endStr, MAX_RANGE_DAILY_ENUM_DAYS);
    dailyFocus = periodDates.map((dateStr) => ({
      date: dateStr,
      value: dateStr <= effectiveEndStr ? (focusMinutesByDate.get(dateStr) ?? 0) : 0,
      label: mode === 'weekly' ? formatWeekdayPure(dateStr) : dateStr,
    }));
  }

  // 任务汇总
  const rawTaskSummary = hasElapsedDates
    ? buildNonProjectTaskRangeSummary(
        { tasks: safeTasks, taskOccurrences: safeOccurrences, settings: data?.settings },
        { startDate: startStr, endDate: effectiveEndStr, startOfWeek, dayStartHour },
      )
    : { tasks: [], total: 0, completed: 0, skipped: 0 };
  const computedTaskStats = computeTaskCompletionStats(rawTaskSummary);

  // 习惯统计（DC-15：历史周期过滤 dueDays === 0 && completedDays === 0 未来新建习惯；周/≤14天区间产出三态 dailyStates）
  const activeHabits = safeHabits.filter((habit) => Boolean(habit) && isActiveHabit(habit));
  const activeHabitRecordsForRange = hasElapsedDates
    ? safeHabitRecords.filter(
        (record) =>
          Boolean(record)
          && isActiveHabitRecord(record)
          && record.date >= startStr
          && record.date <= effectiveEndStr,
      )
    : [];
  const habitRecordMap = buildActiveHabitRecordMapPure(activeHabitRecordsForRange);

  const includeMatrix = mode === 'weekly' || (mode === 'range' && !useMonthlyAggregation && dailyFocus.length <= 14);
  const habits: SummaryHabitItem[] = [];

  // G3-12: 习惯统计使用纯 UTC 日期游标遍历完整区间，避免超过 1100 天上限后漏算早期到期/打卡天数。
  const forEachElapsedDate = (callback: (date: string) => void): void => {
    if (!hasElapsedDates) {
      return;
    }
    const startParts = parsePureCalendarDateParts(startStr);
    const endParts = parsePureCalendarDateParts(effectiveEndStr);
    if (!startParts || !endParts) {
      return;
    }
    const cursor = new Date(0);
    cursor.setUTCFullYear(startParts.year, startParts.month - 1, startParts.day);
    const endUtc = new Date(0);
    endUtc.setUTCFullYear(endParts.year, endParts.month - 1, endParts.day);
    const endTime = endUtc.getTime();
    while (cursor.getTime() <= endTime) {
      const year = String(cursor.getUTCFullYear()).padStart(4, '0');
      const month = String(cursor.getUTCMonth() + 1).padStart(2, '0');
      const day = String(cursor.getUTCDate()).padStart(2, '0');
      callback(`${year}-${month}-${day}`);
      cursor.setUTCDate(cursor.getUTCDate() + 1);
    }
  };

  for (const habit of activeHabits) {
    let dueDays = 0;
    let completedDays = 0;

    forEachElapsedDate((date) => {
      const recordKey = `${habit.id}\u0000${date}`;
      const isDue = isHabitDueOnDate(habit, date, dayStartHour, {
        respectCreatedAt: true,
        hasRecord: habitRecordMap.has(recordKey),
      });
      if (!isDue) {
        return;
      }
      dueDays += 1;
      if (habitRecordMap.get(recordKey)?.completed) {
        completedDays += 1;
      }
    });

    if (isHistoricalPeriod && dueDays === 0 && completedDays === 0) {
      continue;
    }

    let dailyChecks: boolean[] | undefined;
    let dailyStates: WeeklyHabitDayState[] | undefined;

    if (includeMatrix) {
      dailyChecks = [];
      dailyStates = [];
      for (const day of dailyFocus) {
        if (day.date > effectiveEndStr) {
          dailyChecks.push(false);
          dailyStates.push('not_due');
          continue;
        }
        const recordKey = `${habit.id}\u0000${day.date}`;
        const hasRecord = habitRecordMap.has(recordKey);
        const isDue = isHabitDueOnDate(habit, day.date, dayStartHour, {
          respectCreatedAt: true,
          hasRecord,
        });
        if (!isDue) {
          dailyChecks.push(false);
          dailyStates.push('not_due');
          continue;
        }
        const done = Boolean(habitRecordMap.get(recordKey)?.completed);
        dailyChecks.push(done);
        dailyStates.push(done ? 'done' : 'missed');
      }
    }

    habits.push({
      id: habit.id,
      title: habit.title,
      completedDays,
      dueDays,
      goal: habit.goal,
      unit: habit.unit,
      color: habit.color,
      totalDays: dueDays,
      ...(dailyChecks ? { dailyChecks } : {}),
      ...(dailyStates ? { dailyStates } : {}),
    });
  }

  habits.sort((a, b) => b.completedDays - a.completedDays);

  // 睡眠（含 DC-01/DC-11/DC-12）与饮食（DC-08）
  const sleepStats = computeSleepStatsWithInfluence(
    safeSleepRecords,
    startStr,
    effectiveEndStr,
    hasElapsedDates,
  );
  const dietStats = computeDietStatsPure(
    safeDietRecords,
    safeWaterRecords,
    startStr,
    effectiveEndStr,
    elapsedDaysCount,
    hasElapsedDates,
  );

  // 项目推进（DC-01/DC-04/DC-05）
  const allActiveProgressRecords = safeProgressRecords.filter(
    (record) => Boolean(record) && !record.deletedAt && Number.isFinite(record.delta),
  );
  const periodProgressRecords = hasElapsedDates
    ? allActiveProgressRecords.filter((record) => record.date >= startStr && record.date <= effectiveEndStr)
    : [];

  const candidateProjects = mode === 'weekly'
    ? getWeeklyProjectCollections(safeTasks, startStr, endStr, dayStartHour)
    : mode === 'monthly'
      ? (hasElapsedDates
          ? getProjectTasksForMonthExport(safeTasks, {
              startDate: startStr,
              endDate: effectiveEndStr,
              dayStartHour,
              progressRecords: periodProgressRecords,
              focusLogs: periodFocusLogs,
            })
          : [])
      : (hasElapsedDates
          ? getProjectTasksForStats(safeTasks, {
              rangeStart: startStr,
              rangeEnd: effectiveEndStr,
              dayStartHour,
              progressRecords: periodProgressRecords,
              focusLogs: periodFocusLogs,
            })
          : []);

  const progressTasks: SummaryProgressTask[] = candidateProjects.map((task) => {
    const trend = useMonthlyAggregation
      ? buildProjectMonthlyTrend(task, monthKeys, periodFocusLogs, periodProgressRecords, effectiveEndStr)
      : buildProjectDailyTrend({
          task,
          rangeStart: startStr,
          rangeEnd: endStr,
          focusLogs: periodFocusLogs,
          progressRecords: periodProgressRecords,
          effectiveEndStr,
        });

    return projectHistoricalTaskForExport({
      task,
      progressRecords: allActiveProgressRecords,
      focusLogs: allActiveFocusLogs,
      effectiveEndStr,
      dayStartHour,
      isHistoricalPeriod,
      trend,
    });
  });

  const activeProjectCount = countActiveProjects(progressTasks);

  return {
    valid: true,
    startDate: startStr,
    endDate: endStr,
    effectiveEndDate: effectiveEndStr,
    dayStartHour,
    startOfWeek,
    logicalToday,
    username,
    isHistoricalPeriod,
    hasElapsedDates,
    elapsedDaysCount,
    totalSpanDays,
    liveFocusMinutes,
    hasLiveFocus: periodFocusLogs.length > 0,
    completedTasks: computedTaskStats.completed,
    activeTaskTotal: computedTaskStats.activeTotal,
    completionRate: computedTaskStats.completionRate,
    stats: {
      totalFocus: liveFocusMinutes,
      avgFocus,
      completionRate: `${computedTaskStats.completionRate}%`,
      completionDetail: `${computedTaskStats.completed}/${computedTaskStats.activeTotal} 项`,
      elapsedDays: elapsedDaysCount,
    },
    dailyFocus,
    tagDistribution,
    habits,
    sleepStats,
    dietStats,
    progressTasks,
    activeProjectCount,
    rangeTruncated,
    aggregationGranularity,
    ...(rangeWarning ? { rangeWarning } : {}),
  };
}
