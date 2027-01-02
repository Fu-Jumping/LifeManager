import dayjs from 'dayjs';
import type { DBData, DailyWater, DietRecord, FocusLog, Habit, HabitRecord, ProgressRecord, SleepRecord, Task } from '../../types';
import { buildNonProjectTaskRangeSummary, getTaskDateRangeViews } from '../../services/recurringTaskRangeSummary';
import { resolveFocusTaskTargetId } from '../../commands/focus';
import { resolvePositiveWaterGoal } from '../../commands/waterModel';
import { getProjectTasksForStats } from '../../services/projectCollections';
import { getProjectKind, getProjectStatus, isProjectTask, PROJECT_KIND_META, PROJECT_STATUS_META } from '../../services/projectRules';
import { getQuadrantLabel } from '../../utils/constants';
import { resolveTaskDateBounds } from '../../shared/taskDateAnchor';
import { resolveTaskProgressMetrics } from '../../services/taskProgressMetrics';
import {
  calculateSleepTrendMetricsFromRecords,
  dedupeSleepRecordsByDate,
  dedupeWaterRecordsByDate,
  hasMainNightSleepRecord,
  isNapOnlySleepRecord,
  resolveNetSleepDurationMinutes,
} from '../../services/wellnessTrends';
import { normalizeFavoriteNameKey } from '../../commands/wellness';
import { TAG_LABELS, FEELING_LABELS } from '../../constants/diet';
import { DIET_ICON_CATEGORIES } from '../../data/dietIcons';
import { getSleepFactorMeta } from '../../constants/sleepFactors';
import {
  compareIsoTimestamps,
  isActiveFocusLog,
  isActiveHabit,
  isActiveHabitRecord,
  isActiveSyncEntity,
} from '../../utils/syncFilters';
import { buildActiveHabitRecordsByHabitMap, calculateHabitStreak, isHabitDueOnDate } from '../../utils/habitSchedule';
import {
  computeCircularMeanMinutes,
  computeCircularStdDevMinutes,
  diffCalendarDaysUtc,
  isValidCalendarDate,
  normalizeDayStartHour,
  parseHourMinute,
} from '../../utils/logicalDate';
import type { StatisticsDateRange } from './statisticsRange';
import { enumerateDatesInRange, resolveRangeDaysCount } from './statisticsRange';
import type { StatisticsRangeType } from './exportLogic';
import {
  computeTaskCompletionStats,
  sumSafeNonNegative,
  sumSafePositive,
  toSafeFiniteNonNegative,
  toSafePositiveNumber,
} from '../../utils/numberSanitize';

export type TrendPoint = {
  date: string;
  label: string;
  value: number;
};

export type DistributionPoint = {
  name: string;
  value: number;
};

export type StatisticsMetric = {
  id: string;
  label: string;
  value: string;
  unit?: string;
  icon: string;
  tone?: 'green' | 'blue' | 'yellow' | 'pink';
};

export type ProjectCardMetric = {
  id: string;
  title: string;
  value: string;
  unit?: string;
  icon: string;
  tone: 'green' | 'blue' | 'yellow';
};

export type ProjectSummaryItem = {
  id: string;
  title: string;
  statusLabel: string;
  kindLabel: string;
  progressText: string;
  percent: number;
  color?: string;
};

export type HeatmapCell = {
  date: string;
  value: number;
  level: number;
  label?: string;
  projects?: string;
  recordCount?: number;
  totalMinutes?: number;
  totalCount?: number;
  totalDays?: number;
};

export type SleepFactorImpact = {
  name: string;
  diff: number;
  count: number;
};

export type ProgressRecentRecord = {
  id: string;
  date: string;
  title: string;
  deltaText: string;
};

export type HabitMatrixCellStatus = 'done' | 'missed' | 'not_due';

export type HabitMatrixCell = {
  date: string;
  status: HabitMatrixCellStatus;
};

export type HabitMatrixRow = {
  id: string;
  name: string;
  week: boolean[];
  cells: HabitMatrixCell[];
};

export type TaskOverdueItem = {
  title: string;
  meta: string;
};

export type DietFavoriteRow = {
  name: string;
  meta: string;
};

export type StatisticsViewModel = {
  dates: string[];
  rangeLabel: string;
  rangeType: StatisticsRangeType;
  buckets: StatBucket[];
  dayBuckets: StatBucket[];
  overviewMetrics: StatisticsMetric[];
  focusMetrics: StatisticsMetric[];
  focusTrend: TrendPoint[];
  habitTrend: TrendPoint[];
  focusDistribution: DistributionPoint[];
  taskDistribution: DistributionPoint[];
  progressMetrics: ProjectCardMetric[];
  progressProjects: ProjectSummaryItem[];
  progressRecords: ProgressRecord[];
  heatmapCells: HeatmapCell[];
  sleepMetrics: StatisticsMetric[];
  sleepTrend: Array<TrendPoint & { quality: number }>;
  sleepFactors: SleepFactorImpact[];
  dietMetrics: StatisticsMetric[];
  waterTrend: TrendPoint[];
  foodSourceDistribution: DistributionPoint[];
  ingredientDistribution: DistributionPoint[];
  feelingDistribution: DistributionPoint[];
  // 原型同页多图所需的派生读数（全部真实聚合，决策 S-9）
  focusTotalMinutes: number;
  focusSessionCount: number;
  focusLongestSession: number;
  focusPeakDay: { label: string; minutes: number };
  focusBucketSeries: number[];
  focusHourDistribution: Array<{ label: string; minutes: number }>;
  focusTaskRanking: Array<{ name: string; minutes: number }>;
  focusPrevMinutes: number;
  focusUnallocatedMinutes: number;
  taskSummary: { total: number; activeTotal: number; completed: number; skipped: number; pending: number };
  taskCompletionRate: number;
  taskOverdueCount: number;
  taskBucketCompleted: number[];
  taskQuadrants: Array<{ name: string; value: number }>;
  taskTypePie: DistributionPoint[];
  taskOverdueItems: TaskOverdueItem[];
  progressPushCount: number;
  progressMinutes: number;
  progressCompletedCount: number;
  progressTotalCount: number;
  progressActiveCount: number;
  recentProgressRecords: ProgressRecentRecord[];
  habitStats: { checkinCount: number; dueCount: number; longestStreak: number; currentStreak: number; perHabit: HabitRangeStat[] };
  habitRangeDays: number;
  elapsedDaysCount: number;
  habitBucketSeries: number[];
  habitRanking: Array<{ name: string; percent: number }>;
  habitMatrix: HabitMatrixRow[];
  sleepBucketSeries: number[];
  sleepBedDistribution: Array<{ label: string; value: number }>;
  sleepTagFrequency: Array<{ name: string; count: number }>;
  sleepQualityDistribution: Array<{ name: string; value: number }>;
  sleepRegularity: { sd: number; label: string };
  sleepGoalRate: number;
  sleepAvgDurationMinutes: number;
  sleepAvgBedTimeText: string;
  sleepAvgNightAwakenings: number | null;
  sleepRecordedNights: number;
  heatRecentStreakDays: number;
  waterBucketSeries: number[];
  waterGoalStats: { goalDays: number; recordedDays: number; totalMl: number };
  waterGoal: number;
  mealCountDistribution: Array<{ name: string; count: number }>;
  dietFavorites: DietFavoriteRow[];
  takeoutRate: number;
  diningOutRate: number;
  takeoutSplit: Array<{ name: string; value: number }>;
  dietCostTotal: number;
  dietRecordCount: number;
  avgWaterPerDay: number;
  projPercentAverage: number;
};

const formatMinutes = (minutes: number): string => {
  const safeMinutes = toSafeFiniteNonNegative(minutes);
  if (safeMinutes >= 60) {
    const hours = Math.floor(safeMinutes / 60);
    const rest = safeMinutes % 60;
    return rest > 0 ? `${hours}h${rest}m` : `${hours}h`;
  }

  return `${safeMinutes}`;
};

const formatDuration = (minutes: number): string => {
  const safeMinutes = toSafeFiniteNonNegative(minutes);
  const hours = Math.floor(safeMinutes / 60);
  const rest = safeMinutes % 60;
  if (hours <= 0) return `${rest}m`;
  if (rest <= 0) return `${hours}h`;
  return `${hours}h ${rest}m`;
};

const normalizeTaskEffectiveDates = (task: Task): { startDate: string; endDate: string } => {
  const bounds = resolveTaskDateBounds(task);
  if (bounds.mode === 'single') {
    const anchor = bounds.singleDate ?? bounds.startDate ?? '';
    return { startDate: anchor, endDate: anchor };
  }
  const startDate = bounds.startDate ?? bounds.endDate ?? '';
  const endDate = bounds.endDate ?? bounds.startDate ?? '';
  return { startDate, endDate };
};

const inRange = (date: string, startStr: string, endStr: string): boolean => date >= startStr && date <= endStr;

const getActiveFocusLogs = (focusLogs: FocusLog[], startStr: string, endStr: string): FocusLog[] =>
  focusLogs.filter(
    (log) => isActiveFocusLog(log) && inRange(log.date, startStr, endStr) && toSafePositiveNumber(log.duration) > 0,
  );

const getActiveSleepRecords = (records: SleepRecord[], startStr: string, endStr: string): SleepRecord[] =>
  dedupeSleepRecordsByDate(
    records.filter((record) => isActiveSyncEntity(record) && inRange(record.date, startStr, endStr)),
  );

const getActiveDietRecords = (records: DietRecord[], startStr: string, endStr: string): DietRecord[] =>
  records.filter((record) => isActiveSyncEntity(record) && inRange(record.date, startStr, endStr));

export const buildActiveHabitRecordMap = (records: HabitRecord[]): Map<string, HabitRecord> => {
  const map = new Map<string, HabitRecord>();
  records.forEach((record) => {
    if (!isActiveHabitRecord(record)) return;
    const key = `${record.habitId}\u0000${record.date}`;
    const existing = map.get(key);
    if (!existing || compareIsoTimestamps(record.updatedAt, existing.updatedAt) >= 0) {
      map.set(key, record);
    }
  });
  return map;
};

const buildDueHabitsByDate = (
  activeHabits: Habit[],
  recordMap: Map<string, HabitRecord>,
  dates: string[],
  dayStartHour = 0,
): Map<string, Habit[]> => {
  const dueByDate = new Map<string, Habit[]>();
  dates.forEach((date) => {
    const dueHabits = activeHabits.filter((habit) => isHabitDueOnDate(habit, date, dayStartHour, {
      respectCreatedAt: true,
      hasRecord: recordMap.has(`${habit.id}\u0000${date}`),
    }));
    dueByDate.set(date, dueHabits);
  });
  return dueByDate;
};

const buildHabitDailyRateMap = (
  dueHabitsByDate: Map<string, Habit[]>,
  recordMap: Map<string, HabitRecord>,
  dates: string[],
): Map<string, number> => {
  const rateByDate = new Map<string, number>();

  dates.forEach((date) => {
    const dueHabits = dueHabitsByDate.get(date);
    if (!dueHabits || !dueHabits.length) return;
    const completedCount = dueHabits.reduce((sum, habit) => (
      sum + (recordMap.get(`${habit.id}\u0000${date}`)?.completed ? 1 : 0)
    ), 0);
    rateByDate.set(date, Math.round((completedCount / dueHabits.length) * 100));
  });

  return rateByDate;
};

const buildFocusTrend = (
  focusByDateOrLogs: Map<string, number> | FocusLog[],
  dates: string[],
): TrendPoint[] => {
  const focusByDate = focusByDateOrLogs instanceof Map
    ? focusByDateOrLogs
    : (() => {
        const map = new Map<string, number>();
        focusByDateOrLogs.forEach((log) => {
          map.set(log.date, (map.get(log.date) ?? 0) + toSafePositiveNumber(log.duration));
        });
        return map;
      })();

  return dates.map((date) => ({
    date,
    label: dayjs(date).format('MM.DD'),
    value: focusByDate.get(date) ?? 0,
  }));
};

const buildDistribution = (entries: string[]): DistributionPoint[] => {
  const map = new Map<string, number>();
  entries.forEach((entry) => {
    map.set(entry, (map.get(entry) ?? 0) + 1);
  });

  return Array.from(map.entries())
    .map(([name, value]) => ({ name, value }))
    .sort((a, b) => b.value - a.value);
};

const buildWeightedDistribution = (entries: Array<{ name: string; value: number }>): DistributionPoint[] => {
  const map = new Map<string, number>();
  entries.forEach((entry) => {
    const safeVal = toSafePositiveNumber(entry.value);
    if (safeVal <= 0) return;
    map.set(entry.name, (map.get(entry.name) ?? 0) + safeVal);
  });

  return Array.from(map.entries())
    .map(([name, value]) => ({ name, value }))
    .sort((a, b) => b.value - a.value);
};

interface DailyProgressNetSummary {
  value: number;
  recordCount: number;
  totalMinutes: number;
  totalCount: number;
  totalDays: number;
  projects: string[];
}

const aggregateDailyProgressNetByDate = (
  records: ProgressRecord[],
  titlesById?: Map<string, string>,
): Map<string, DailyProgressNetSummary> => {
  const byDateAndTask = new Map<string, Map<string, {
    minutes: number;
    count: number;
    days: number;
    positiveRecords: number;
  }>>();

  records.forEach((record) => {
    if (record.deletedAt || !Number.isFinite(record.delta) || record.delta === 0) return;
    let taskMap = byDateAndTask.get(record.date);
    if (!taskMap) {
      taskMap = new Map();
      byDateAndTask.set(record.date, taskMap);
    }
    const taskId = record.taskId || '__unnamed__';
    let entry = taskMap.get(taskId);
    if (!entry) {
      entry = { minutes: 0, count: 0, days: 0, positiveRecords: 0 };
      taskMap.set(taskId, entry);
    }
    if (record.delta > 0) {
      entry.positiveRecords += 1;
    }
    if (record.unitType === 'minute') {
      entry.minutes += record.delta;
    } else if (record.unitType === 'day') {
      entry.days += record.delta;
    } else {
      entry.count += record.delta;
    }
  });

  const summaryByDate = new Map<string, DailyProgressNetSummary>();
  byDateAndTask.forEach((taskMap, date) => {
    let totalMinutes = 0;
    let totalCount = 0;
    let totalDays = 0;
    let recordCount = 0;
    const projectNames = new Set<string>();

    taskMap.forEach((entry, taskId) => {
      const netMinutes = Math.max(0, entry.minutes);
      const netCount = Math.max(0, entry.count);
      const netDays = Math.max(0, entry.days);
      if (netMinutes <= 0 && netCount <= 0 && netDays <= 0) {
        return;
      }
      totalMinutes += netMinutes;
      totalCount += netCount;
      totalDays += netDays;
      recordCount += entry.positiveRecords;
      projectNames.add(titlesById?.get(taskId) || '项目推进');
    });

    const minuteIntensity = totalMinutes > 0 ? Math.max(1, Math.round(totalMinutes / 30)) : 0;
    const value = totalCount + totalDays + minuteIntensity;
    if (value > 0) {
      summaryByDate.set(date, {
        value,
        recordCount,
        totalMinutes,
        totalCount,
        totalDays,
        projects: Array.from(projectNames),
      });
    }
  });

  return summaryByDate;
};

const buildHeatmapCells = (
  summaryByDate: Map<string, DailyProgressNetSummary>,
  start: dayjs.Dayjs,
  end: dayjs.Dayjs,
): HeatmapCell[] => {
  const startStr = start.startOf('day').format('YYYY-MM-DD');
  const endStr = end.startOf('day').format('YYYY-MM-DD');
  let maxValue = 0;
  summaryByDate.forEach((summary, date) => {
    if (date >= startStr && date <= endStr && summary.value > maxValue) {
      maxValue = summary.value;
    }
  });
  const cells: HeatmapCell[] = [];
  let current = start.startOf('day');
  let guard = 0;

  while ((current.isBefore(end, 'day') || current.isSame(end, 'day')) && guard < 400) {
    const date = current.format('YYYY-MM-DD');
    const value = summaryByDate.get(date)?.value ?? 0;
    const level = value <= 0 || maxValue <= 0 ? 0 : Math.max(1, Math.ceil((value / maxValue) * 4));
    cells.push({ date, value, level });
    current = current.add(1, 'day');
    guard += 1;
  }

  return cells;
};

export type StatHeatWindow = '60' | 'half' | 'year';

const HEAT_WINDOW_DAYS: Record<StatHeatWindow, number> = { '60': 60, half: 184, year: 366 };

// 决策 S-5：热力图窗口三档（近 60 天 / 近半年 / 近一年），统一以「今天」为锚、末格为今天。
// label 为「M月DD日」短文案、projects 为当天推进的项目名清单（读数条用）。
export const buildProgressHeatmapCells = (
  records: ProgressRecord[],
  heatWindow: StatHeatWindow,
  today: dayjs.Dayjs,
  titlesById?: Map<string, string>,
): HeatmapCell[] => {
  const days = HEAT_WINDOW_DAYS[heatWindow];
  const end = today.endOf('day');
  const start = today.subtract(days - 1, 'day');
  const summaryByDate = aggregateDailyProgressNetByDate(records, titlesById);
  const cells = buildHeatmapCells(summaryByDate, start, end);

  return cells.map((cell) => {
    const summary = summaryByDate.get(cell.date);
    return {
      ...cell,
      label: dayjs(cell.date).format('M月DD日'),
      projects: cell.value > 0 && summary && summary.projects.length > 0
        ? summary.projects.join('、')
        : '当天未记录推进',
      recordCount: cell.value > 0 ? (summary?.recordCount ?? 0) : 0,
      totalMinutes: cell.value > 0 ? (summary?.totalMinutes ?? 0) : 0,
      totalCount: cell.value > 0 ? (summary?.totalCount ?? 0) : 0,
      totalDays: cell.value > 0 ? (summary?.totalDays ?? 0) : 0,
    };
  });
};

// ===== 区间桶（柱状图系列按原型桶粒度切分：今日 2 小时段 / 周·天 / 月·周 / 年·月） =====
export type StatBucket = {
  label: string;
  dates?: string[];
  hourFrom?: number;
  hourTo?: number;
};

const WEEKDAY_LABELS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'] as const;

// 今日分档（原型行 34230：08时 … 20时，共 7 根）：固定以 08:00–22:00、每 2 小时一档为核心窗口；
// 当天在核心窗口之外也有记录时，按 2 小时为步长向两侧扩展到覆盖最早 / 最晚记录，保证记录不丢。
const TODAY_SLOT_HOURS = 2;
const TODAY_CORE_FROM = 8;
const TODAY_CORE_TO = 22;

export const buildTodayBuckets = (hourHints: number[], dayStartHour = 0): StatBucket[] => {
  const normalizedDayStartHour = normalizeDayStartHour(dayStartHour);
  const validHours = hourHints.filter((hour) => Number.isInteger(hour) && hour >= 0 && hour < 24);
  const logicalHours = validHours.map((hour) => (hour < normalizedDayStartHour ? hour + 24 : hour));
  const maxLogicalHour = normalizedDayStartHour + 24;
  const coreFrom = Math.max(
    TODAY_CORE_FROM,
    normalizedDayStartHour - (normalizedDayStartHour % TODAY_SLOT_HOURS),
  );
  const from = Math.min(coreFrom, ...logicalHours.map((hour) => hour - (hour % TODAY_SLOT_HOURS)));
  const to = Math.max(
    TODAY_CORE_TO,
    ...logicalHours.map((hour) => hour - (hour % TODAY_SLOT_HOURS) + TODAY_SLOT_HOURS),
  );
  const isOddDayStart = normalizedDayStartHour % 2 !== 0;
  const buckets: StatBucket[] = [];
  for (let hour = Math.max(0, from); hour < Math.min(maxLogicalHour, to); hour += TODAY_SLOT_HOURS) {
    let label = `${String(hour % 24).padStart(2, '0')}时`;
    if (isOddDayStart) {
      if (hour < normalizedDayStartHour && hour + TODAY_SLOT_HOURS > normalizedDayStartHour) {
        label = `${String(normalizedDayStartHour).padStart(2, '0')}-${String((hour + TODAY_SLOT_HOURS) % 24).padStart(2, '0')}时`;
      } else if (hour + TODAY_SLOT_HOURS > maxLogicalHour) {
        label = `次日${String(hour % 24).padStart(2, '0')}时`;
      }
    }
    buckets.push({
      label,
      hourFrom: hour,
      hourTo: hour + TODAY_SLOT_HOURS,
    });
  }
  return buckets;
};

const buildDateRangeBuckets = (
  rangeType: StatisticsRangeType,
  dateRange: StatisticsDateRange,
): StatBucket[] => {
  const [rawStart, rawEnd] = dateRange;
  const start = rawStart.isAfter(rawEnd, 'day') ? rawEnd.startOf('day') : rawStart.startOf('day');
  const end = rawStart.isAfter(rawEnd, 'day') ? rawStart.startOf('day') : rawEnd.startOf('day');

  if (rangeType === 'year') {
    const year = start.year();
    return Array.from({ length: 12 }, (_, index) => {
      const monthStart = dayjs(`${year}-${String(index + 1).padStart(2, '0')}-01`);
      return {
        label: `${index + 1}月`,
        dates: enumerateDatesInRange([monthStart.startOf('month'), monthStart.endOf('month')]),
      };
    });
  }

  const dates = enumerateDatesInRange([start, end]);
  const effectiveEnd = dates.length > 0 ? dayjs(dates[dates.length - 1]).startOf('day') : end;
  if (rangeType === 'week') {
    return dates.map((date) => ({ label: WEEKDAY_LABELS[dayjs(date).day()] ?? '', dates: [date] }));
  }

  const totalDays = dates.length;
  if (rangeType === 'custom' && totalDays > 90) {
    const crossYear = start.year() !== effectiveEnd.year();
    const buckets: StatBucket[] = [];
    let monthCursor = start.startOf('month');
    const lastMonth = effectiveEnd.startOf('month');
    let guard = 0;

    while ((monthCursor.isBefore(lastMonth, 'month') || monthCursor.isSame(lastMonth, 'month')) && guard < 24) {
      const sliceStart = monthCursor.isBefore(start, 'day') ? start : monthCursor;
      const monthEnd = monthCursor.endOf('month').startOf('day');
      const sliceEnd = monthEnd.isAfter(effectiveEnd, 'day') ? effectiveEnd : monthEnd;
      buckets.push({
        label: crossYear ? monthCursor.format('YY.MM') : `${monthCursor.month() + 1}月`,
        dates: enumerateDatesInRange([sliceStart, sliceEnd]),
      });
      monthCursor = monthCursor.add(1, 'month');
      guard += 1;
    }

    return buckets;
  }

  const groupByWeeks = rangeType === 'month' || (rangeType === 'custom' && totalDays > 14);
  const step = groupByWeeks ? 7 : 1;
  const buckets: StatBucket[] = [];
  let cursor = 0;
  while (cursor < totalDays) {
    const slice = dates.slice(cursor, cursor + step);
    buckets.push(groupByWeeks
      ? { label: `第 ${buckets.length + 1} 周`, dates: slice }
      : { label: dayjs(slice[0]).format('MM.DD'), dates: slice });
    cursor += step;
  }
  return buckets;
};

export const buildStatBuckets = (
  rangeType: StatisticsRangeType,
  dateRange: StatisticsDateRange,
  hourHints: number[] = [],
  dayStartHour = 0,
): StatBucket[] => {
  if (rangeType === 'today') {
    return buildTodayBuckets(hourHints, dayStartHour);
  }

  return buildDateRangeBuckets(rangeType, dateRange);
};

// 按「日期桶」聚合：桶内日期直接求和；today 的 2 小时桶按小时分布取值。
export const sumByStatBuckets = (
  buckets: StatBucket[],
  byDate: Map<string, number>,
  byHour?: Map<number, number>,
  dayStartHour = 0,
): number[] => {
  const normalizedDayStartHour = normalizeDayStartHour(dayStartHour);
  return buckets.map((bucket) => {
    if (byHour && bucket.hourFrom !== undefined) {
      let sum = 0;
      for (let hour = bucket.hourFrom; hour < (bucket.hourTo ?? bucket.hourFrom + 1); hour += 1) {
        if (hour >= 24) {
          if (byHour.has(hour)) {
            sum += byHour.get(hour) ?? 0;
          } else {
            const physHour = hour - 24;
            if (physHour < normalizedDayStartHour) {
              sum += byHour.get(physHour) ?? 0;
            }
          }
        } else if (hour >= normalizedDayStartHour) {
          sum += byHour.get(hour) ?? 0;
        }
      }
      return sum;
    }
    if (bucket.dates) {
      return bucket.dates.reduce((sum, date) => sum + (byDate.get(date) ?? 0), 0);
    }
    return 0;
  });
};

// 按天粒度桶（任务 / 习惯 / 睡眠等只有日期的序列）：今日退单桶，其余与 slot 版一致。
export const buildDayBuckets = (rangeType: StatisticsRangeType, dateRange: StatisticsDateRange): StatBucket[] => {
  if (rangeType === 'today') {
    return [{ label: dateRange[0].format('MM.DD'), dates: [dateRange[0].format('YYYY-MM-DD')] }];
  }

  return buildDateRangeBuckets(rangeType, dateRange);
};

// ===== 专注派生 =====
export const buildFocusTagDistribution = (logs: FocusLog[]): DistributionPoint[] =>
  buildWeightedDistribution(
    logs
      .filter((log) => isActiveFocusLog(log) && toSafePositiveNumber(log.duration) > 0)
      .map((log) => ({
        name: typeof log.tag === 'string' && log.tag.trim() ? log.tag.trim() : '无标签',
        value: toSafePositiveNumber(log.duration),
      })),
  );

export const accumulateFocusMinutesWithMeta = (
  logs: FocusLog[],
): { byHour: Map<number, number>; unallocatedMinutes: number } => {
  const byHour = new Map<number, number>();
  let unallocatedMinutes = 0;

  logs.filter(isActiveFocusLog).forEach((log) => {
    const duration = Number(log.duration);
    if (!Number.isFinite(duration) || duration <= 0) {
      return;
    }

    const startParsed = parseHourMinute(log.startTime || '', { allow24: true });
    if (!startParsed) {
      unallocatedMinutes += duration;
      return;
    }

    const startTotal = startParsed.totalMinutes;
    const endParsed = parseHourMinute(log.endTime || '', { allow24: true });

    let endTotal: number;
    if (endParsed) {
      endTotal = endParsed.totalMinutes;
      if (endTotal < startTotal) {
        endTotal += 1440;
      } else if (endTotal === startTotal) {
        endTotal = startTotal + duration;
      }
    } else {
      endTotal = startTotal + duration;
    }

    const rawSpan = endTotal - startTotal;
    if (!Number.isFinite(rawSpan) || rawSpan <= 0) {
      unallocatedMinutes += duration;
      return;
    }

    const cappedSpan = Math.min(rawSpan, 1440);
    const effectiveEnd = startTotal + cappedSpan;
    const overlaps: Array<{ hour: number; minutes: number }> = [];
    const firstHour = Math.floor(startTotal / 60);
    const lastHour = Math.floor((effectiveEnd - 1) / 60);

    for (let hour = firstHour; hour <= lastHour; hour += 1) {
      const overlapStart = Math.max(startTotal, hour * 60);
      const overlapEnd = Math.min(effectiveEnd, (hour + 1) * 60);
      if (overlapEnd > overlapStart) {
        overlaps.push({ hour: hour % 24, minutes: overlapEnd - overlapStart });
      }
    }

    if (overlaps.length === 0) {
      unallocatedMinutes += duration;
      return;
    }

    const useIntegerRounding = Number.isInteger(duration);
    let cumulativeOverlap = 0;
    let cumulativeAssigned = 0;
    overlaps.forEach((slice) => {
      cumulativeOverlap += slice.minutes;
      const cumulativeTarget = useIntegerRounding
        ? Math.round((cumulativeOverlap / cappedSpan) * duration)
        : (cumulativeOverlap / cappedSpan) * duration;
      const assigned = cumulativeTarget - cumulativeAssigned;
      cumulativeAssigned = cumulativeTarget;
      if (assigned > 0) {
        byHour.set(slice.hour, (byHour.get(slice.hour) ?? 0) + assigned);
      }
    });
  });

  return { byHour, unallocatedMinutes };
};

export const accumulateFocusMinutesByHour = (logs: FocusLog[]): Map<number, number> =>
  accumulateFocusMinutesWithMeta(logs).byHour;

export const buildFocusHourDistribution = (logs: FocusLog[]): Array<{ hour: number; minutes: number }> => {
  const byHour = accumulateFocusMinutesByHour(logs);
  return Array.from(byHour.entries())
    .map(([hour, minutes]) => ({ hour, minutes }))
    .sort((a, b) => a.hour - b.hour);
};

// 「24 小时专注分布 / 时段效率排行」的固定 6 个 4 小时时段桶：
// 时段分布按专注记录的发生小时落桶，与顶栏区间桶粒度无关（week/month/year 同样可用）。
const FOCUS_HOUR_SLOT_DEFS: Array<{ label: string; from: number; to: number }> = [
  { label: '00:00–04:00', from: 0, to: 4 },
  { label: '04:00–08:00', from: 4, to: 8 },
  { label: '08:00–12:00', from: 8, to: 12 },
  { label: '12:00–16:00', from: 12, to: 16 },
  { label: '16:00–20:00', from: 16, to: 20 },
  { label: '20:00–24:00', from: 20, to: 24 },
];

export const buildFocusHourSlotDistribution = (
  logs: FocusLog[],
  precomputedByHour?: Map<number, number>,
): Array<{ label: string; minutes: number }> => {
  const byHour = precomputedByHour ?? accumulateFocusMinutesByHour(logs);

  return FOCUS_HOUR_SLOT_DEFS.map((slot) => {
    let minutes = 0;
    for (let hour = slot.from; hour < slot.to; hour += 1) {
      minutes += byHour.get(hour) ?? 0;
    }
    return { label: slot.label, minutes };
  });
};

const shiftRangeForCompare = (
  rangeType: StatisticsRangeType,
  dateRange: StatisticsDateRange,
  today?: dayjs.Dayjs,
): StatisticsDateRange => {
  const [rawStart, rawEnd] = dateRange;
  const normStart = rawStart.isAfter(rawEnd, 'day') ? rawEnd.startOf('day') : rawStart.startOf('day');
  const normEnd = rawStart.isAfter(rawEnd, 'day') ? rawStart.startOf('day') : rawEnd.startOf('day');

  let prevStart: dayjs.Dayjs;
  let fullPrevEnd: dayjs.Dayjs;

  if (rangeType === 'today') {
    const shifted = normStart.subtract(1, 'day');
    return [shifted.startOf('day'), shifted.endOf('day')];
  }
  if (rangeType === 'week') {
    prevStart = normStart.subtract(7, 'day');
    fullPrevEnd = normEnd.subtract(7, 'day');
  } else if (rangeType === 'month') {
    prevStart = normStart.subtract(1, 'month').startOf('month');
    fullPrevEnd = normStart.subtract(1, 'month').endOf('month');
  } else if (rangeType === 'year') {
    prevStart = normStart.subtract(1, 'year');
    fullPrevEnd = normEnd.subtract(1, 'year');
  } else {
    const days = resolveRangeDaysCount([normStart, normEnd]);
    prevStart = normStart.subtract(days, 'day');
    fullPrevEnd = normEnd.subtract(days, 'day');
  }

  if (today) {
    const todayDay = today.startOf('day');
    if (!todayDay.isBefore(normStart, 'day') && todayDay.isBefore(normEnd, 'day')) {
      const diff = diffCalendarDaysUtc(normStart.format('YYYY-MM-DD'), todayDay.format('YYYY-MM-DD'));
      const elapsedDays = Math.max(1, (diff ?? todayDay.diff(normStart, 'day')) + 1);
      const candidateEnd = prevStart.add(elapsedDays - 1, 'day');
      const alignedEnd = candidateEnd.isBefore(fullPrevEnd, 'day') ? candidateEnd : fullPrevEnd;
      return [prevStart, alignedEnd];
    }
  }

  return [prevStart, fullPrevEnd];
};

export const buildPrevRangeFocusMinutes = ({
  data,
  rangeType,
  dateRange,
  today,
}: {
  data: Pick<DBData, 'focusLogs'>;
  rangeType: StatisticsRangeType;
  dateRange: StatisticsDateRange;
  today?: dayjs.Dayjs;
}): { focusMinutes: number; range: StatisticsDateRange } => {
  const [prevStart, prevEnd] = shiftRangeForCompare(rangeType, dateRange, today);
  const startStr = prevStart.format('YYYY-MM-DD');
  const endStr = prevEnd.format('YYYY-MM-DD');
  const focusMinutes = (data.focusLogs || [])
    .filter((log) => isActiveFocusLog(log) && inRange(log.date, startStr, endStr) && toSafePositiveNumber(log.duration) > 0)
    .reduce((sum, log) => sum + toSafePositiveNumber(log.duration), 0);
  return { focusMinutes, range: [prevStart, prevEnd] };
};

// ===== 睡眠派生 =====
const bedTimeMinutes = (bedTime?: string | null): number | null => {
  if (typeof bedTime !== 'string') return null;
  const parsed = parseHourMinute(bedTime, { allow24: true });
  if (!parsed) return null;
  const total = parsed.totalMinutes % 1440;
  // 健康页同口径：凌晨 0-12 点视为次日凌晨，统一挪到当天 24 点之后。
  return total < 720 ? total + 1440 : total;
};

// 入睡时间分三档（原型行 34827）：23:00 前 / 23:00–24:00 / 00:00 后。
// 三档固定返回（没有记录的档计 0），卡片结构不随数据变化；凌晨 0–12 点按「次日凌晨」归入 00:00 后。
export const SLEEP_BED_TIME_BUCKETS = ['23:00 前', '23:00–24:00', '00:00 后'] as const;

export const buildBedTimeDistribution = (records: SleepRecord[]): Array<{ label: string; value: number }> => {
  const counts = [0, 0, 0];
  records.filter((record) => isActiveSyncEntity(record) && hasMainNightSleepRecord(record)).forEach((record) => {
    const minutes = bedTimeMinutes(record.bedTime);
    if (minutes === null) return;
    const index = minutes < 23 * 60 ? 0 : minutes < 24 * 60 ? 1 : 2;
    counts[index] += 1;
  });

  return SLEEP_BED_TIME_BUCKETS.map((label, index) => ({ label, value: counts[index] }));
};

export const buildSleepTagFrequency = (records: SleepRecord[]): Array<{ name: string; count: number }> => {
  const byTag = new Map<string, number>();
  records.filter(isActiveSyncEntity).forEach((record) => {
    const normalizedTags = new Set<string>();
    (record.tags || []).forEach((rawTag) => {
      if (typeof rawTag !== 'string') return;
      const trimmed = rawTag.trim();
      if (!trimmed) return;
      const canonicalId = getSleepFactorMeta(trimmed)?.id ?? trimmed;
      normalizedTags.add(canonicalId);
    });
    normalizedTags.forEach((canonicalId) => {
      byTag.set(canonicalId, (byTag.get(canonicalId) ?? 0) + 1);
    });
  });

  return Array.from(byTag.entries())
    .map(([canonicalId, count]) => ({
      name: getSleepFactorMeta(canonicalId)?.label ?? canonicalId,
      count,
    }))
    .sort((a, b) => b.count - a.count);
};

export const buildSleepRegularity = (records: SleepRecord[]): { sd: number; label: string } => {
  const beds = records
    .filter((record) => isActiveSyncEntity(record) && hasMainNightSleepRecord(record))
    .map((record) => bedTimeMinutes(record.bedTime))
    .filter((value): value is number => value !== null);
  if (beds.length < 2) return { sd: 0, label: '样本不足' };

  const circularSd = computeCircularStdDevMinutes(beds);
  if (circularSd === null) return { sd: 360, label: '波动大' };
  const sd = Math.round(circularSd);
  const label = sd <= 20 ? '很稳定' : sd <= 35 ? '较稳定' : sd <= 55 ? '略波动' : '波动大';
  return { sd, label };
};

export const buildSleepQualityDistribution = (records: SleepRecord[]): Array<{ name: string; value: number }> => {
  const byQuality = new Map<number, number>();
  records.filter(isActiveSyncEntity).forEach((record) => {
    const quality = Number(record.quality);
    if (!Number.isFinite(quality) || quality < 1 || quality > 5) {
      return;
    }
    byQuality.set(quality, (byQuality.get(quality) ?? 0) + 1);
  });

  return Array.from(byQuality.entries())
    .sort((a, b) => b[0] - a[0])
    .map(([quality, value]) => ({ name: `${quality} 分`, value }));
};

// 饮水达标口径：当日 amount 达到当日 goal（记录缺 goal 时回退设置值）。
export const buildWaterGoalStats = (
  records: DailyWater[],
  dates: string[],
  fallbackGoal: number,
): { goalDays: number; recordedDays: number; totalMl: number } => {
  const dateSet = new Set(dates);
  const dedupedRecords = dedupeWaterRecordsByDate(
    records.filter((record) => isActiveSyncEntity(record) && dateSet.has(record.date)),
  );
  let goalDays = 0;
  let recordedDays = 0;
  let totalMl = 0;

  dedupedRecords.forEach((record) => {
    const amount = toSafePositiveNumber(record.amount);
    if (amount > 0) {
      recordedDays += 1;
    }
    totalMl += amount;
    const goal = toSafePositiveNumber(record.goal) || fallbackGoal;
    if (goal > 0 && amount >= goal) goalDays += 1;
  });

  return { goalDays, recordedDays, totalMl };
};

// 外卖比例口径（周/月/区间导出「外卖比例」专用）：仅统计含来源标签（食堂/外卖/自煮/餐馆）的记录中「外卖」占比。
const TAKEOUT_BASE_TAGS = ['canteen', 'takeout', 'homemade', 'restaurant'];
const DINING_OUT_TAGS = ['takeout', 'canteen', 'restaurant'];

export const buildTakeoutRate = (records: DietRecord[]): number => {
  const active = records.filter(isActiveSyncEntity);
  const baseMeals = active.filter((record) => record.tags?.some((tag) => TAKEOUT_BASE_TAGS.includes(tag)));
  if (!baseMeals.length) return 0;
  const takeoutCount = baseMeals.filter((record) => record.tags?.includes('takeout')).length;
  return Math.round((takeoutCount / baseMeals.length) * 100);
};

// 自煮与外食比例口径（统计页「自煮与外食比例」图与「外食比例」KPI）：
// 「自制/家常」(homemade) 归为自煮，「外卖 / 食堂 / 堂食」归为外食。
export const buildDiningOutSplit = (records: DietRecord[]): {
  homemadeCount: number;
  diningOutCount: number;
  diningOutRate: number;
  split: Array<{ name: string; value: number }>;
} => {
  const active = records.filter(isActiveSyncEntity);
  const homemadeCount = active.filter((record) => record.tags?.includes('homemade')).length;
  const diningOutCount = active.filter((record) => (
    !record.tags?.includes('homemade')
    && record.tags?.some((tag) => DINING_OUT_TAGS.includes(tag))
  )).length;
  const total = homemadeCount + diningOutCount;
  const diningOutRate = total > 0 ? Math.round((diningOutCount / total) * 100) : 0;
  const split = total > 0
    ? [
        { name: '自煮', value: 100 - diningOutRate },
        { name: '外食', value: diningOutRate },
      ]
    : [];
  return { homemadeCount, diningOutCount, diningOutRate, split };
};

// ===== 习惯派生 =====
export type HabitRangeStat = {
  habitId: string;
  title: string;
  completedDays: number;
  dueDays: number;
  longestStreak: number;
  currentStreak: number;
};

export const buildHabitRangeStats = (
  habits: Habit[],
  habitRecords: HabitRecord[],
  dates: string[],
  dayStartHour = 0,
  precomputed?: {
    recordMap?: Map<string, HabitRecord>;
    dueHabitsByDate?: Map<string, Habit[]>;
    isHistoricalPeriod?: boolean;
  },
): {
  checkinCount: number;
  dueCount: number;
  longestStreak: number;
  currentStreak: number;
  perHabit: HabitRangeStat[];
} => {
  const activeHabits = habits.filter(isActiveHabit);
  const activeHabitRecords = habitRecords.filter(isActiveHabitRecord);
  const recordMap = precomputed?.recordMap ?? buildActiveHabitRecordMap(activeHabitRecords);
  const recordsByHabit = buildActiveHabitRecordsByHabitMap(activeHabitRecords);
  const dueHabitIdsByDate = precomputed?.dueHabitsByDate
    ? new Map(
        Array.from(precomputed.dueHabitsByDate.entries()).map(([date, dueList]) => [
          date,
          new Set(dueList.map((habit) => habit.id)),
        ]),
      )
    : null;
  const perHabit: HabitRangeStat[] = [];
  let checkinCount = 0;
  let dueCount = 0;
  let longestStreak = 0;
  let currentStreak = 0;
  const refDate = dates.length > 0 ? dates[dates.length - 1] : '';

  activeHabits.forEach((habit) => {
    let dueDays = 0;
    let completedDays = 0;
    let streak = 0;
    let habitStreak = 0;

    dates.forEach((date) => {
      const isDue = dueHabitIdsByDate
        ? Boolean(dueHabitIdsByDate.get(date)?.has(habit.id))
        : isHabitDueOnDate(habit, date, dayStartHour, {
            respectCreatedAt: true,
            hasRecord: recordMap.has(`${habit.id}\u0000${date}`),
          });
      if (!isDue) {
        return;
      }
      dueDays += 1;
      const done = Boolean(recordMap.get(`${habit.id}\u0000${date}`)?.completed);
      if (done) {
        completedDays += 1;
        streak += 1;
        habitStreak = Math.max(habitStreak, streak);
      } else {
        streak = 0;
      }
    });

    if (precomputed?.isHistoricalPeriod && dueDays === 0 && completedDays === 0) {
      return;
    }

    const habitCurrentStreak = refDate
      ? calculateHabitStreak(habit, activeHabitRecords, refDate, dayStartHour, {
          preindexedByDate: recordsByHabit.get(habit.id),
        })
      : 0;

    checkinCount += completedDays;
    dueCount += dueDays;
    longestStreak = Math.max(longestStreak, habitStreak);
    currentStreak = Math.max(currentStreak, habitCurrentStreak);
    perHabit.push({
      habitId: habit.id,
      title: habit.title,
      completedDays,
      dueDays,
      longestStreak: habitStreak,
      currentStreak: habitCurrentStreak,
    });
  });

  return { checkinCount, dueCount, longestStreak, currentStreak, perHabit };
};

const getIconLabelMap = (): Map<string, string> => {
  const iconLabelMap = new Map<string, string>();
  DIET_ICON_CATEGORIES.forEach((category) => {
    category.icons.forEach((icon) => {
      iconLabelMap.set(icon.id, icon.label);
    });
  });
  return iconLabelMap;
};

export const buildStatisticsViewModel = ({
  data,
  dateRange,
  rangeLabel,
  rangeType,
  heatWindow = '60',
  today,
  dayStartHour: explicitDayStartHour,
}: {
  data: DBData;
  dateRange: StatisticsDateRange;
  rangeLabel: string;
  rangeType: StatisticsRangeType;
  heatWindow?: StatHeatWindow;
  today?: dayjs.Dayjs;
  dayStartHour?: number;
}): StatisticsViewModel => {
  const todayRef = (today ?? dayjs()).startOf('day');
  const todayStr = todayRef.format('YYYY-MM-DD');
  const dayStartHour = normalizeDayStartHour(explicitDayStartHour ?? data.settings?.schedule?.dayStartHour);
  const startOfWeek = (data.settings?.schedule?.startOfWeek ?? 1) as 0 | 1;
  const rawStartStr = dateRange[0].format('YYYY-MM-DD');
  const rawEndStr = dateRange[1].format('YYYY-MM-DD');
  const normalizedStartStr = rawStartStr <= rawEndStr ? rawStartStr : rawEndStr;
  const normalizedEndStr = rawStartStr <= rawEndStr ? rawEndStr : rawStartStr;
  const dates = enumerateDatesInRange(dateRange);
  const startStr = dates.length > 0 ? dates[0] : normalizedStartStr;
  const endStr = dates.length > 0 ? dates[dates.length - 1] : normalizedEndStr;
  const elapsedEnd = endStr > todayStr ? todayStr : endStr;
  const elapsedDates = dates.filter((date) => date <= elapsedEnd);
  const elapsedDaysCount = elapsedDates.length;
  const hasElapsedDates = elapsedEnd >= startStr;
  const activeFocusLogs = hasElapsedDates ? getActiveFocusLogs(data.focusLogs || [], startStr, elapsedEnd) : [];
  const activeHabits = (data.habits || []).filter(isActiveHabit);
  const activeHabitRecords = (data.habitRecords || []).filter(isActiveHabitRecord);
  const activeHabitRecordMap = buildActiveHabitRecordMap(activeHabitRecords);
  const dueHabitsByDate = buildDueHabitsByDate(activeHabits, activeHabitRecordMap, elapsedDates, dayStartHour);
  const habitByDate = buildHabitDailyRateMap(dueHabitsByDate, activeHabitRecordMap, elapsedDates);
  const rawTaskSummary = hasElapsedDates
    ? buildNonProjectTaskRangeSummary(data, {
        startDate: startStr,
        endDate: elapsedEnd,
        startOfWeek,
        dayStartHour,
      })
    : { tasks: [], total: 0, completed: 0, skipped: 0 };
  const computedTaskStats = computeTaskCompletionStats(rawTaskSummary);
  const taskSummary = {
    total: computedTaskStats.total,
    activeTotal: computedTaskStats.activeTotal,
    completed: computedTaskStats.completed,
    skipped: computedTaskStats.skipped,
    pending: computedTaskStats.pending,
  };
  const totalFocusMinutes = sumSafePositive(activeFocusLogs.map((log) => log.duration));
  const averageFocusMinutes = elapsedDaysCount > 0 ? Math.round(totalFocusMinutes / elapsedDaysCount) : 0;
  const completionRate = computedTaskStats.completionRate;
  const habitRate = habitByDate.size > 0
    ? Math.round(Array.from(habitByDate.values()).reduce((sum, value) => sum + value, 0) / habitByDate.size)
    : 0;
  const projectTasks = getProjectTasksForStats(data.tasks || []);
  const activeProjectTaskIds = new Set(projectTasks.map((task) => task.id));
  // Q6（LM-022）：全部指标统一剔除未来日期，与 elapsedDaysCount 日均分母及导出长图严格对齐
  const activeProgressRecords = hasElapsedDates
    ? (data.progressRecords || []).filter(
        (record) => !record.deletedAt
          && Number.isFinite(record.delta)
          && activeProjectTaskIds.has(record.taskId)
          && inRange(record.date, startStr, elapsedEnd),
      )
    : [];
  const allProgressRecords = (data.progressRecords || []).filter(
    (record) => !record.deletedAt
      && Number.isFinite(record.delta)
      && activeProjectTaskIds.has(record.taskId)
      && record.date <= todayStr,
  );
  const activeSleepRecords = hasElapsedDates ? getActiveSleepRecords(data.sleepRecords || [], startStr, elapsedEnd) : [];
  const mainNightSleepRecords = activeSleepRecords.filter(
    (record) => !isNapOnlySleepRecord(record) && hasMainNightSleepRecord(record) && resolveNetSleepDurationMinutes(record) > 0,
  );
  const sleepMetrics = calculateSleepTrendMetricsFromRecords(mainNightSleepRecords);
  const activeDietRecords = hasElapsedDates ? getActiveDietRecords(data.dietRecords || [], startStr, elapsedEnd) : [];
  const activeWaterRecords = hasElapsedDates
    ? dedupeWaterRecordsByDate(
        (data.waterRecords || []).filter((record) => isActiveSyncEntity(record) && inRange(record.date, startStr, elapsedEnd)),
      )
    : [];
  const totalWater = sumSafeNonNegative(activeWaterRecords.map((record) => record.amount));
  const avgWater = elapsedDaysCount > 0 ? Math.round(totalWater / elapsedDaysCount) : 0;
  const waterGoalSetting = resolvePositiveWaterGoal(data.settings?.diet?.dailyWaterGoal);

  // ---- 专注 ----
  const focusByDate = new Map<string, number>();
  activeFocusLogs.forEach((log) => {
    focusByDate.set(log.date, (focusByDate.get(log.date) ?? 0) + toSafePositiveNumber(log.duration));
  });
  const { byHour: focusByHour, unallocatedMinutes: focusUnallocatedMinutes } = accumulateFocusMinutesWithMeta(activeFocusLogs);

  // 今日分档需要知道当天记录落在哪些小时，据此决定核心窗口（08–22 时）要不要向两侧扩展。
  const todayHourHints = rangeType === 'today'
    ? [
        ...Array.from(focusByHour.keys()),
        ...activeWaterRecords.flatMap((record) => (record.intakes || [])
          .filter((intake) => !intake.deletedAt)
          .map((intake) => parseHourMinute(intake.time ?? '')?.hour)
          .filter((hour): hour is number => hour !== undefined)),
      ]
    : [];
  const buckets = buildStatBuckets(rangeType, dateRange, todayHourHints, dayStartHour);
  const dayBuckets = buildDayBuckets(rangeType, dateRange);
  const focusBucketSeries = rangeType === 'today'
    ? sumByStatBuckets(buckets, focusByDate, focusByHour, dayStartHour)
    : sumByStatBuckets(buckets, focusByDate);
  const focusSessionCount = activeFocusLogs.length;
  const focusLongestSession = activeFocusLogs.reduce((max, log) => Math.max(max, toSafePositiveNumber(log.duration)), 0);
  const peakDayMinutes = Math.max(0, ...Array.from(focusByDate.values()));
  const peakDayDate = Array.from(focusByDate.entries()).find(([, value]) => value === peakDayMinutes)?.[0];
  // 时段分布与排行：区间内记录按发生小时落入固定 6 时段桶（不依赖顶栏区间桶粒度）。
  const focusHourDistribution = buildFocusHourSlotDistribution(activeFocusLogs, focusByHour);
  const taskById = new Map((data.tasks || []).map((task) => [task.id, task]));
  const habitById = new Map((data.habits || []).map((habit) => [habit.id, habit]));
  const focusByTarget = new Map<string, { name: string; minutes: number }>();
  activeFocusLogs.forEach((log) => {
    const duration = Number.isFinite(log.duration) && log.duration > 0 ? log.duration : 0;
    let groupKey = '__free_focus__';
    let displayName = '自由专注';

    if (log.taskId) {
      const exactTask = taskById.get(log.taskId);
      const occurrenceMatch = !exactTask
        ? /^(.+):(\d{4}-\d{2}-\d{2})$/.exec(log.taskId)
        : null;
      const resolvedTaskId = exactTask
        ? exactTask.id
        : occurrenceMatch && isValidCalendarDate(occurrenceMatch[2])
          ? resolveFocusTaskTargetId(log.taskId, taskById)
          : log.taskId;
      const matchedTask = resolvedTaskId ? taskById.get(resolvedTaskId) : undefined;
      const title = matchedTask?.title?.trim();
      if (matchedTask && title && title !== '自由专注') {
        groupKey = `task:${matchedTask.id}`;
        displayName = matchedTask.title;
      }
    } else if (log.habitId) {
      const matchedHabit = habitById.get(log.habitId);
      const title = matchedHabit?.title?.trim();
      if (matchedHabit && title && title !== '自由专注') {
        groupKey = `habit:${matchedHabit.id}`;
        displayName = matchedHabit.title;
      }
    }

    const existing = focusByTarget.get(groupKey);
    if (existing) {
      existing.minutes += duration;
    } else {
      focusByTarget.set(groupKey, { name: displayName, minutes: duration });
    }
  });
  const focusTaskRanking = Array.from(focusByTarget.values())
    .sort((a, b) => b.minutes - a.minutes)
    .slice(0, 6);
  const prevFocus = buildPrevRangeFocusMinutes({ data, rangeType, dateRange, today: todayRef });

  // ---- 任务 ----
  const rangeTaskViews = rawTaskSummary.tasks;
  const taskCompletedByDate = new Map<string, number>();
  const taskQuadrantCounts = new Map<string, number>();
  const taskTypeCounts = new Map<string, number>();
  const overdueItems: TaskOverdueItem[] = [];
  rangeTaskViews.forEach((task) => {
    const normalizedDates = normalizeTaskEffectiveDates(task);
    const taskDate = normalizedDates.startDate;
    if (!taskDate) return;
    if (task.status === 'completed') {
      let bucketDate = taskDate;
      if (bucketDate < startStr || bucketDate > elapsedEnd) {
        if (normalizedDates.endDate && normalizedDates.endDate >= startStr && normalizedDates.endDate <= elapsedEnd) {
          bucketDate = normalizedDates.endDate;
        } else {
          bucketDate = bucketDate < startStr ? startStr : elapsedEnd;
        }
      }
      taskCompletedByDate.set(bucketDate, (taskCompletedByDate.get(bucketDate) ?? 0) + 1);
    } else {
      const overdueAnchor = normalizedDates.endDate || taskDate;
      if (overdueAnchor < todayStr) {
        const diffDays = diffCalendarDaysUtc(overdueAnchor, todayStr);
        const overdueDays = Math.max(1, diffDays ?? todayRef.diff(dayjs(overdueAnchor).startOf('day'), 'day'));
        overdueItems.push({ title: task.title, meta: `已逾期 ${overdueDays} 天` });
      }
    }
    const quadrantLabel = getQuadrantLabel(task.quadrant);
    taskQuadrantCounts.set(quadrantLabel, (taskQuadrantCounts.get(quadrantLabel) ?? 0) + 1);
    const typeLabel = task.dateMode === 'recurring' || task.recurringRule || Boolean(task.occurrenceMeta)
      ? '重复任务'
      : '常规任务';
    taskTypeCounts.set(typeLabel, (taskTypeCounts.get(typeLabel) ?? 0) + 1);
  });
  const taskBucketCompleted = sumByStatBuckets(dayBuckets, taskCompletedByDate);
  const taskQuadrants = Array.from(taskQuadrantCounts.entries())
    .map(([name, value]) => ({ name, value }))
    .sort((a, b) => b.value - a.value);
  const taskTypePie: DistributionPoint[] = Array.from(taskTypeCounts.entries())
    .map(([name, value]) => ({ name, value }))
    .sort((a, b) => b.value - a.value);
  const upcomingTaskViews = endStr >= todayStr
    ? (endStr === elapsedEnd
        ? rangeTaskViews
        : getTaskDateRangeViews(data, {
            startDate: startStr > todayStr ? startStr : todayStr,
            endDate: endStr,
            startOfWeek,
            dayStartHour,
          }).filter((task) => !isProjectTask(task)))
    : [];
  const upcomingItems: TaskOverdueItem[] = upcomingTaskViews
    .filter((task) => {
      if (task.status === 'completed') return false;
      const normalizedDates = normalizeTaskEffectiveDates(task);
      const overdueAnchor = normalizedDates.endDate || normalizedDates.startDate;
      return Boolean(overdueAnchor) && overdueAnchor >= todayStr;
    })
    .slice(0, 3)
    .map((task) => ({
      title: task.title,
      meta: normalizeTaskEffectiveDates(task).startDate || '未排期',
    }));
  const taskOverdueItems = [...overdueItems.slice(0, 3), ...upcomingItems].slice(0, 4);

  // ---- 项目推进 ----
  const progressTotals = activeProgressRecords.reduce(
    (result, record) => {
      if (!Number.isFinite(record.delta)) return result;
      if (record.unitType === 'minute') result.minutes += record.delta;
      else if (record.unitType === 'day') result.days += record.delta;
      else result.count += record.delta;
      return result;
    },
    { count: 0, minutes: 0, days: 0 },
  );
  const progressTitleById = new Map(projectTasks.map((task) => [task.id, task.title]));
  const recentProgressRecords: ProgressRecentRecord[] = allProgressRecords
    .slice()
    .sort((a, b) => b.date.localeCompare(a.date) || (b.createdAt || '').localeCompare(a.createdAt || ''))
    .slice(0, 5)
    .map((record) => {
      const unitLabel = record.unitType === 'minute' ? '分钟' : record.unitType === 'day' ? '天' : '次';
      const signPrefix = record.delta > 0 ? '+' : '';
      return {
        id: record.id,
        date: record.date,
        title: progressTitleById.get(record.taskId) || '项目推进',
        deltaText: `${signPrefix}${record.delta} ${unitLabel}`,
      };
    });
  const progressCompletedCount = projectTasks.filter((task) => getProjectStatus(task, elapsedEnd, dayStartHour) === 'completed').length;
  // 进行中 / 总数用全量项目口径（列表卡 Top 8 截断不影响 KPI 与徽标读数）。
  const progressTotalCount = projectTasks.length;
  const progressActiveCount = Math.max(0, progressTotalCount - progressCompletedCount);

  // ---- 习惯 ----
  const isHistoricalPeriod = elapsedEnd < todayStr;
  const habitStats = buildHabitRangeStats(activeHabits, activeHabitRecords, elapsedDates, dayStartHour, {
    recordMap: activeHabitRecordMap,
    dueHabitsByDate,
    isHistoricalPeriod,
  });
  const habitRangeDays = elapsedDaysCount;
  const habitBucketSeries = dayBuckets.map((bucket) => {
    const effectiveBucketDates = (bucket.dates ?? []).filter((date) => date <= elapsedEnd && habitByDate.has(date));
    if (!effectiveBucketDates.length) return 0;
    const totalRate = effectiveBucketDates.reduce((sum, date) => sum + (habitByDate.get(date) ?? 0), 0);
    return Math.round(totalRate / effectiveBucketDates.length);
  });
  const habitRanking = habitStats.perHabit
    .map((row) => ({
      name: row.title,
      percent: row.dueDays > 0 ? Math.round((row.completedDays / row.dueDays) * 100) : 0,
    }))
    .sort((a, b) => b.percent - a.percent);
  const matrixDates = Array.from({ length: 7 }, (_, index) =>
    todayRef.subtract(6 - index, 'day').format('YYYY-MM-DD'));
  const habitMatrix: HabitMatrixRow[] = activeHabits.slice(0, 8).map((habit) => {
    const cells: HabitMatrixCell[] = matrixDates.map((date) => {
      const recordKey = `${habit.id}\u0000${date}`;
      const hasRecord = activeHabitRecordMap.has(recordKey);
      const done = Boolean(activeHabitRecordMap.get(recordKey)?.completed);
      if (done) {
        return { date, status: 'done' };
      }
      const due = isHabitDueOnDate(habit, date, dayStartHour, {
        respectCreatedAt: true,
        hasRecord,
      });
      return { date, status: due ? 'missed' : 'not_due' };
    });
    return {
      id: habit.id,
      name: habit.title,
      week: cells.map((cell) => cell.status === 'done'),
      cells,
    };
  });

  // ---- 睡眠 ----
  const sleepMinutesByDate = new Map<string, { totalMinutes: number; count: number }>();
  const validSleepDurations: number[] = [];
  mainNightSleepRecords.forEach((record) => {
    const netMinutes = resolveNetSleepDurationMinutes(record);
    if (netMinutes <= 0) return;
    validSleepDurations.push(netMinutes);
    const entry = sleepMinutesByDate.get(record.date) ?? { totalMinutes: 0, count: 0 };
    entry.totalMinutes += netMinutes;
    entry.count += 1;
    sleepMinutesByDate.set(record.date, entry);
  });
  // 多日桶按有效记录日均小时展示，避免整周/整月求和后与单日 7h 达标线错配。
  const sleepBucketSeries = dayBuckets.map((bucket) => {
    const bucketDates = bucket.dates ?? [];
    let totalMinutes = 0;
    let count = 0;
    bucketDates.forEach((date) => {
      const entry = sleepMinutesByDate.get(date);
      if (entry) {
        totalMinutes += entry.totalMinutes;
        count += entry.count;
      }
    });
    if (count === 0) return 0;
    return Number((totalMinutes / count / 60).toFixed(1));
  });
  const sleepGoalRate = validSleepDurations.length
    ? Math.round((validSleepDurations.filter((minutes) => minutes >= 420).length / validSleepDurations.length) * 100)
    : 0;
  const sleepRegularity = buildSleepRegularity(mainNightSleepRecords);
  // 原型 KPI 口径：平均入睡（跨午夜环形均值）与平均夜醒次数（排除纯午睡归一化占位 '00:00'）。
  const bedMinutesList = mainNightSleepRecords
    .map((record) => bedTimeMinutes(record.bedTime))
    .filter((value): value is number => value !== null);
  const avgBedMinutesRaw = computeCircularMeanMinutes(bedMinutesList);
  const avgBedMinutes = avgBedMinutesRaw === null ? null : Math.round(avgBedMinutesRaw) % 1440;
  const avgBedTimeText = avgBedMinutes === null
    ? '—'
    : `${String(Math.floor(avgBedMinutes / 60)).padStart(2, '0')}:${String(avgBedMinutes % 60).padStart(2, '0')}`;
  const nightAwakeningSamples = mainNightSleepRecords
    .filter((record) => typeof record.nightAwakenings === 'number' && Number.isFinite(record.nightAwakenings));
  const avgSleepDurationMinutes = validSleepDurations.length > 0
    ? Math.round(validSleepDurations.reduce((sum, minutes) => sum + minutes, 0) / validSleepDurations.length)
    : 0;
  const avgNightAwakenings = nightAwakeningSamples.length
    ? Number((nightAwakeningSamples.reduce((sum, record) => sum + (record.nightAwakenings ?? 0), 0) / nightAwakeningSamples.length).toFixed(1))
    : null;
  // 入睡分布与标签频次与同页其余卡同口径：只统计所选区间内的夜间主睡眠记录。
  const sleepBedDistribution = buildBedTimeDistribution(mainNightSleepRecords);
  const sleepTagFrequency = buildSleepTagFrequency(mainNightSleepRecords);
  const sleepQualityDistribution = buildSleepQualityDistribution(mainNightSleepRecords);

  // ---- 饮水与饮食 ----
  const waterByDate = new Map<string, number>();
  const waterByHour = new Map<number, number>();
  activeWaterRecords.forEach((record) => {
    const safeAmount = toSafeFiniteNonNegative(record.amount);
    waterByDate.set(record.date, (waterByDate.get(record.date) ?? 0) + safeAmount);
    if (rangeType === 'today') {
      let validTimedTotal = 0;
      (record.intakes || [])
        .filter((intake) => !intake.deletedAt)
        .forEach((intake) => {
          const hour = parseHourMinute(intake.time ?? '')?.hour;
          const safeIntakeAmount = toSafeFiniteNonNegative(intake.amount);
          if (hour !== undefined && hour >= 0 && hour < 24 && safeIntakeAmount > 0) {
            waterByHour.set(hour, (waterByHour.get(hour) ?? 0) + safeIntakeAmount);
            validTimedTotal += safeIntakeAmount;
          }
        });
      // 当日存在总饮水量但无有效分时明细（或有未归入分时的余量）时，兜底归入 12 时段避免今日柱图误判无数据。
      const unallocated = safeAmount - validTimedTotal;
      if (unallocated > 0) {
        waterByHour.set(12, (waterByHour.get(12) ?? 0) + unallocated);
      }
    }
  });
  const waterBucketSeries = rangeType === 'today'
    ? sumByStatBuckets(buckets, waterByDate, waterByHour, dayStartHour)
    : buckets.map((bucket) => {
        const effectiveBucketDates = (bucket.dates ?? []).filter((date) => date <= elapsedEnd);
        if (!effectiveBucketDates.length) return 0;
        const total = effectiveBucketDates.reduce((sum, date) => sum + (waterByDate.get(date) ?? 0), 0);
        return Math.round(total / effectiveBucketDates.length);
      });
  const waterGoalStats = buildWaterGoalStats(activeWaterRecords, elapsedDates, waterGoalSetting);
  const mealCountLabels: Record<string, string> = {
    breakfast: '早餐',
    lunch: '午餐',
    dinner: '晚餐',
    snack: '加餐',
  };
  const mealCountMap = new Map<string, number>();
  activeDietRecords.forEach((record) => {
    const label = Object.prototype.hasOwnProperty.call(mealCountLabels, record.type)
      ? mealCountLabels[record.type]
      : '其他餐次';
    mealCountMap.set(label, (mealCountMap.get(label) ?? 0) + 1);
  });
  const mealOrder = ['早餐', '午餐', '晚餐', '加餐', '其他餐次'];
  const mealCountDistribution = mealOrder
    .map((name) => ({ name, count: mealCountMap.get(name) ?? 0 }))
    .filter((row) => row.count > 0);
  const takeoutRate = buildTakeoutRate(activeDietRecords);
  const diningOutSplit = buildDiningOutSplit(activeDietRecords);
  const diningOutRate = diningOutSplit.diningOutRate;
  const takeoutSplit = diningOutSplit.split;
  const dietCostTotal = Math.round(
    activeDietRecords.reduce((sum, record) => sum + toSafeFiniteNonNegative(record.cost), 0) * 100,
  ) / 100;
  const favoriteSource = (data.dietFavorites || []).filter((item) => !item.deletedAt);
  const favoriteUseCount = new Map<string, number>();
  activeDietRecords.forEach((record) => {
    const key = normalizeFavoriteNameKey(record.name);
    if (!key) return;
    favoriteUseCount.set(key, (favoriteUseCount.get(key) ?? 0) + 1);
  });
  const dietFavorites: DietFavoriteRow[] = favoriteSource
    .slice()
    .sort((a, b) => (b.lastUsedAt || '').localeCompare(a.lastUsedAt || ''))
    .slice(0, 6)
    .map((item) => {
      const count = favoriteUseCount.get(normalizeFavoriteNameKey(item.name));
      return {
        name: item.name,
        meta: count ? `记录 ${count} 次` : '常吃清单',
      };
    });

  // ---- 基础趋势 ----
  const focusTrend = buildFocusTrend(focusByDate, dates);
  const habitTrend: TrendPoint[] = [];
  habitByDate.forEach((value, date) => {
    habitTrend.push({
      date,
      label: dayjs(date).format('MM.DD'),
      value,
    });
  });
  const mainNightSleepByDate = new Map<string, SleepRecord>();
  mainNightSleepRecords.forEach((record) => {
    if (!mainNightSleepByDate.has(record.date)) {
      mainNightSleepByDate.set(record.date, record);
    }
  });
  const sleepTrend = dates.map((date) => {
    const record = mainNightSleepByDate.get(date);
    const netMinutes = record ? resolveNetSleepDurationMinutes(record) : 0;
    const rawQuality = Number(record?.quality);
    const quality = Number.isFinite(rawQuality) && rawQuality >= 1 && rawQuality <= 5 ? rawQuality : 0;
    return {
      date,
      label: dayjs(date).format('MM.DD'),
      value: netMinutes > 0 ? Number((netMinutes / 60).toFixed(1)) : 0,
      quality,
    };
  });
  const activeWaterByDate = new Map<string, DailyWater>();
  activeWaterRecords.forEach((record) => {
    if (!activeWaterByDate.has(record.date)) {
      activeWaterByDate.set(record.date, record);
    }
  });
  const waterTrend = dates.map((date) => {
    const record = activeWaterByDate.get(date);
    return {
      date,
      label: dayjs(date).format('MM.DD'),
      value: toSafeFiniteNonNegative(record?.amount),
    };
  });

  const projectSummaryItems = projectTasks.slice(0, 8).map<ProjectSummaryItem>((task) => {
    const metrics = resolveTaskProgressMetrics(task, elapsedEnd, dayStartHour);
    const status = getProjectStatus(task, elapsedEnd, dayStartHour);
    return {
      id: task.id,
      title: task.title,
      statusLabel: PROJECT_STATUS_META[status].label,
      kindLabel: PROJECT_KIND_META[getProjectKind(task)].label,
      progressText: metrics ? `${metrics.currentDisplay}/${metrics.totalDisplay}${metrics.unit}` : '未设置',
      percent: metrics?.percent ?? 0,
      color: task.color,
    };
  });

  const sleepFactors: SleepFactorImpact[] = [];

  const iconLabelMap = getIconLabelMap();
  const ingredientDistribution = buildDistribution(
    activeDietRecords.flatMap((record) => {
      const icons = record.icons && record.icons.length > 0 ? record.icons : record.icon ? [record.icon] : [];
      return icons.map((icon) => iconLabelMap.get(icon) ?? icon);
    }),
  );
  const foodSourceDistribution = buildDistribution(
    activeDietRecords.flatMap((record) =>
      (record.tags || []).map((tag) => (
        Object.prototype.hasOwnProperty.call(TAG_LABELS, tag) ? TAG_LABELS[tag] : tag
      )),
    ),
  );
  const feelingDistribution = buildDistribution(
    activeDietRecords.flatMap((record) => (
      record.feeling
        ? [Object.prototype.hasOwnProperty.call(FEELING_LABELS, record.feeling) ? FEELING_LABELS[record.feeling] : record.feeling]
        : []
    )),
  );

  const focusDistribution = buildFocusTagDistribution(activeFocusLogs);
  const taskDistribution: DistributionPoint[] = [
    { name: '已完成', value: taskSummary.completed },
    { name: '待办', value: taskSummary.pending },
    ...(taskSummary.skipped > 0 ? [{ name: '已跳过', value: taskSummary.skipped }] : []),
  ].filter((item) => item.value > 0);

  const averageSleepQuality = toSafeFiniteNonNegative(sleepMetrics.averageQuality);
  const overviewMetrics: StatisticsMetric[] = [
    { id: 'total-focus', label: '专注总时长', value: formatMinutes(totalFocusMinutes), unit: totalFocusMinutes >= 60 ? '' : '分钟', icon: 'focusDuration', tone: 'green' },
    { id: 'task-rate', label: '任务完成率', value: String(completionRate), unit: '%', icon: 'completedTasks', tone: 'blue' },
    { id: 'habit-rate', label: '习惯平均打卡率', value: String(habitRate), unit: '%', icon: 'habitRate', tone: 'yellow' },
    { id: 'project-active', label: '项目活跃数', value: String(projectTasks.length), unit: '个', icon: 'progressCount', tone: 'green' },
    { id: 'sleep-quality', label: '平均睡眠质量', value: averageSleepQuality.toFixed(1), unit: '/5', icon: 'progressDays', tone: 'blue' },
    { id: 'avg-water', label: '日均饮水量', value: String(avgWater), unit: 'ml', icon: 'dailyFocus', tone: 'pink' },
  ];

  const projPercentAverage = projectTasks.length
    ? Math.round(
      projectTasks.reduce((sum, task) => {
        const metrics = resolveTaskProgressMetrics(task, elapsedEnd, dayStartHour);
        return sum + Math.min(100, metrics?.percent ?? 0);
      }, 0) / projectTasks.length,
    )
    : 0;

  const heatmapCells = buildProgressHeatmapCells(
    allProgressRecords,
    heatWindow,
    todayRef,
    new Map(projectTasks.map((task) => [task.id, task.title])),
  );
  // 「连续保持 N 天」：从全量有效推进记录按日净推进 > 0 统计，独立于热力图展示窗口，并与热力图回滚口径一致；
  // 若今天尚未推进则从昨天往前数，避免当天未结束前把连续天数清零。
  const netProgressByDate = aggregateDailyProgressNetByDate(allProgressRecords);
  const positiveProgressDates = new Set<string>();
  netProgressByDate.forEach((summary, date) => {
    if (summary.value > 0 && isValidCalendarDate(date)) {
      positiveProgressDates.add(date);
    }
  });
  let heatRecentStreakDays = 0;
  let streakCursor = positiveProgressDates.has(todayStr) ? todayRef : todayRef.subtract(1, 'day');
  while (positiveProgressDates.has(streakCursor.format('YYYY-MM-DD')) && heatRecentStreakDays < 3650) {
    heatRecentStreakDays += 1;
    streakCursor = streakCursor.subtract(1, 'day');
  }

  return {
    dates,
    rangeLabel,
    rangeType,
    buckets,
    dayBuckets,
    overviewMetrics,
    focusMetrics: [
      { id: 'focus-total', label: '区间专注时长', value: formatMinutes(totalFocusMinutes), unit: totalFocusMinutes >= 60 ? '' : '分钟', icon: 'focusDuration', tone: 'green' },
      { id: 'tasks-completed', label: '已完成任务', value: `${taskSummary.completed}/${computedTaskStats.activeTotal}`, icon: 'completedTasks', tone: 'blue' },
      { id: 'habit-rate', label: '平均习惯打卡率', value: String(habitRate), unit: '%', icon: 'habitRate', tone: 'yellow' },
      { id: 'daily-focus', label: '日均专注', value: String(averageFocusMinutes), unit: '分钟', icon: 'dailyFocus', tone: 'green' },
    ],
    focusTrend,
    habitTrend,
    focusDistribution,
    taskDistribution,
    progressMetrics: [
      { id: 'progress-count', title: '累计次数', value: String(progressTotals.count), icon: 'progressCount', tone: 'green' },
      { id: 'progress-minutes', title: '累计时长(分)', value: String(progressTotals.minutes), icon: 'progressDuration', tone: 'blue' },
      { id: 'progress-days', title: '累计天数', value: String(progressTotals.days), icon: 'progressDays', tone: 'yellow' },
    ],
    progressProjects: projectSummaryItems,
    progressRecords: activeProgressRecords.slice(0, 18),
    heatmapCells,
    sleepMetrics: [
      { id: 'sleep-duration', label: '平均睡眠时长', value: formatDuration(avgSleepDurationMinutes), icon: 'progressDuration', tone: 'blue' },
      { id: 'sleep-quality', label: '平均睡眠质量', value: averageSleepQuality.toFixed(1), unit: '/5', icon: 'habitRate', tone: 'yellow' },
      { id: 'sleep-records', label: '记录天数', value: String(validSleepDurations.length), unit: '天', icon: 'progressDays', tone: 'green' },
    ],
    sleepTrend,
    sleepFactors,
    dietMetrics: [
      { id: 'water-total', label: '区间总饮水', value: String(totalWater), unit: 'ml', icon: 'dailyFocus', tone: 'blue' },
      { id: 'water-avg', label: '日均饮水', value: String(avgWater), unit: 'ml', icon: 'focusDuration', tone: 'green' },
      { id: 'meal-count', label: '饮食记录数', value: String(activeDietRecords.length), unit: '次', icon: 'completedTasks', tone: 'pink' },
      { id: 'diet-cost', label: '饮食总支出', value: String(dietCostTotal), unit: '元', icon: 'habitRate', tone: 'yellow' },
    ],
    waterTrend,
    foodSourceDistribution,
    ingredientDistribution,
    feelingDistribution,
    focusTotalMinutes: totalFocusMinutes,
    focusSessionCount,
    focusLongestSession,
    focusPeakDay: { label: peakDayDate ? dayjs(peakDayDate).format('MM.DD') : '—', minutes: peakDayMinutes },
    focusBucketSeries,
    focusHourDistribution,
    focusTaskRanking,
    focusPrevMinutes: prevFocus.focusMinutes,
    focusUnallocatedMinutes,
    taskSummary,
    taskCompletionRate: completionRate,
    taskOverdueCount: overdueItems.length,
    taskBucketCompleted,
    taskQuadrants,
    taskTypePie,
    taskOverdueItems,
    progressPushCount: activeProgressRecords.length,
    progressMinutes: progressTotals.minutes,
    progressCompletedCount,
    progressTotalCount,
    progressActiveCount,
    recentProgressRecords,
    habitStats,
    habitRangeDays,
    elapsedDaysCount,
    habitBucketSeries,
    habitRanking,
    habitMatrix,
    sleepBucketSeries,
    sleepBedDistribution,
    sleepTagFrequency,
    sleepQualityDistribution,
    sleepRegularity,
    sleepGoalRate,
    sleepAvgDurationMinutes: avgSleepDurationMinutes,
    sleepAvgBedTimeText: avgBedTimeText,
    sleepAvgNightAwakenings: avgNightAwakenings,
    sleepRecordedNights: validSleepDurations.length,
    heatRecentStreakDays,
    waterBucketSeries,
    waterGoalStats,
    waterGoal: waterGoalSetting,
    mealCountDistribution,
    dietFavorites,
    takeoutRate,
    diningOutRate,
    takeoutSplit,
    dietCostTotal,
    dietRecordCount: activeDietRecords.length,
    avgWaterPerDay: avgWater,
    projPercentAverage,
  };
};
