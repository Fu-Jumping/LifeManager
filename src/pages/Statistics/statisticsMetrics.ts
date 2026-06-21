import dayjs from 'dayjs';
import type { DBData, DietRecord, FocusLog, Habit, HabitRecord, ProgressRecord, SleepRecord, Task } from '../../types';
import { buildNonProjectTaskRangeSummary } from '../../services/recurringTaskRangeSummary';
import { getProjectTasksForStats } from '../../services/projectCollections';
import { getProjectKind, getProjectStatus, PROJECT_KIND_META, PROJECT_STATUS_META } from '../../services/projectRules';
import { resolveTaskProgressMetrics } from '../../services/taskProgressMetrics';
import { calculateSleepTrendMetricsFromRecords } from '../../services/wellnessTrends';
import { TAG_LABELS, FEELING_LABELS } from '../../constants/diet';
import { DIET_ICON_CATEGORIES } from '../../data/dietIcons';
import {
  findActiveHabitRecord,
  isActiveFocusLog,
  isActiveHabit,
  isActiveHabitRecord,
  isActiveSyncEntity,
} from '../../utils/syncFilters';
import type { StatisticsDateRange } from './statisticsRange';
import { enumerateDatesInRange } from './statisticsRange';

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
};

export type SleepFactorImpact = {
  name: string;
  diff: number;
  count: number;
};

export type StatisticsViewModel = {
  dates: string[];
  rangeLabel: string;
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
};

const formatMinutes = (minutes: number): string => {
  if (minutes >= 60) {
    const hours = Math.floor(minutes / 60);
    const rest = minutes % 60;
    return rest > 0 ? `${hours}h${rest}m` : `${hours}h`;
  }

  return `${minutes}`;
};

const formatDuration = (minutes: number): string => {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours <= 0) return `${rest}m`;
  if (rest <= 0) return `${hours}h`;
  return `${hours}h ${rest}m`;
};

const inRange = (date: string, startStr: string, endStr: string): boolean => date >= startStr && date <= endStr;

const getActiveFocusLogs = (focusLogs: FocusLog[], startStr: string, endStr: string): FocusLog[] =>
  focusLogs.filter((log) => isActiveFocusLog(log) && inRange(log.date, startStr, endStr));

const getActiveSleepRecords = (records: SleepRecord[], startStr: string, endStr: string): SleepRecord[] =>
  records.filter((record) => isActiveSyncEntity(record) && inRange(record.date, startStr, endStr));

const getActiveDietRecords = (records: DietRecord[], startStr: string, endStr: string): DietRecord[] =>
  records.filter((record) => isActiveSyncEntity(record) && inRange(record.date, startStr, endStr));

const getAverageHabitRate = (
  activeHabits: Habit[],
  activeHabitRecords: HabitRecord[],
  dates: string[],
): number => {
  if (!activeHabits.length || !dates.length) return 0;

  const dailyRates = dates.map((date) => {
    const totalPercent = activeHabits.reduce((sum, habit) => {
      const record = findActiveHabitRecord(activeHabitRecords, habit.id, date);
      const value = record?.value || 0;
      return sum + Math.min(100, (value / Math.max(habit.goal, 1)) * 100);
    }, 0);

    return totalPercent / activeHabits.length;
  });

  return Math.round(dailyRates.reduce((sum, value) => sum + value, 0) / dailyRates.length);
};

const buildHabitTrend = (activeHabits: Habit[], activeHabitRecords: HabitRecord[], dates: string[]): TrendPoint[] =>
  dates.map((date) => {
    const rate = getAverageHabitRate(activeHabits, activeHabitRecords, [date]);
    return {
      date,
      label: dayjs(date).format('MM.DD'),
      value: rate,
    };
  });

const buildFocusTrend = (logs: FocusLog[], dates: string[]): TrendPoint[] =>
  dates.map((date) => ({
    date,
    label: dayjs(date).format('MM.DD'),
    value: logs.filter((log) => log.date === date).reduce((sum, log) => sum + log.duration, 0),
  }));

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
    map.set(entry.name, (map.get(entry.name) ?? 0) + entry.value);
  });

  return Array.from(map.entries())
    .map(([name, value]) => ({ name, value }))
    .sort((a, b) => b.value - a.value);
};

const buildHeatmapCells = (records: ProgressRecord[], start: dayjs.Dayjs, end: dayjs.Dayjs): HeatmapCell[] => {
  const valuesByDate = new Map<string, number>();

  records.forEach((record) => {
    if (record.deletedAt) return;
    const value = record.unitType === 'minute' ? Math.max(1, Math.round(record.delta / 30)) : record.delta;
    valuesByDate.set(record.date, (valuesByDate.get(record.date) ?? 0) + value);
  });

  const maxValue = Math.max(0, ...Array.from(valuesByDate.values()));
  const cells: HeatmapCell[] = [];
  let current = start.startOf('day');
  let guard = 0;

  while ((current.isBefore(end, 'day') || current.isSame(end, 'day')) && guard < 190) {
    const date = current.format('YYYY-MM-DD');
    const value = valuesByDate.get(date) ?? 0;
    const level = value === 0 || maxValue === 0 ? 0 : Math.max(1, Math.ceil((value / maxValue) * 4));
    cells.push({ date, value, level });
    current = current.add(1, 'day');
    guard += 1;
  }

  return cells;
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
}: {
  data: DBData;
  dateRange: StatisticsDateRange;
  rangeLabel: string;
}): StatisticsViewModel => {
  const startStr = dateRange[0].format('YYYY-MM-DD');
  const endStr = dateRange[1].format('YYYY-MM-DD');
  const dates = enumerateDatesInRange(dateRange);
  const daysCount = Math.max(1, dates.length);
  const activeFocusLogs = getActiveFocusLogs(data.focusLogs || [], startStr, endStr);
  const activeHabits = (data.habits || []).filter(isActiveHabit);
  const activeHabitRecords = (data.habitRecords || []).filter(isActiveHabitRecord);
  const taskSummary = buildNonProjectTaskRangeSummary(data, {
    startDate: startStr,
    endDate: endStr,
  });
  const totalFocusMinutes = activeFocusLogs.reduce((sum, log) => sum + log.duration, 0);
  const averageFocusMinutes = Math.round(totalFocusMinutes / daysCount);
  const completionRate = taskSummary.total > 0 ? Math.round((taskSummary.completed / taskSummary.total) * 100) : 0;
  const habitRate = getAverageHabitRate(activeHabits, activeHabitRecords, dates);
  const projectTasks = getProjectTasksForStats(data.tasks || []);
  const activeProgressRecords = (data.progressRecords || []).filter((record) => !record.deletedAt && inRange(record.date, startStr, endStr));
  const activeSleepRecords = getActiveSleepRecords(data.sleepRecords || [], startStr, endStr);
  const sleepMetrics = calculateSleepTrendMetricsFromRecords(activeSleepRecords);
  const activeDietRecords = getActiveDietRecords(data.dietRecords || [], startStr, endStr);
  const activeWaterRecords = (data.waterRecords || []).filter((record) => isActiveSyncEntity(record) && inRange(record.date, startStr, endStr));
  const totalWater = activeWaterRecords.reduce((sum, record) => sum + record.amount, 0);
  const avgWater = Math.round(totalWater / daysCount);

  const focusTrend = buildFocusTrend(activeFocusLogs, dates);
  const habitTrend = buildHabitTrend(activeHabits, activeHabitRecords, dates);
  const sleepTrend = dates.map((date) => {
    const record = activeSleepRecords.find((item) => item.date === date);
    return {
      date,
      label: dayjs(date).format('MM.DD'),
      value: record ? Number((record.duration / 60).toFixed(1)) : 0,
      quality: record?.quality ?? 0,
    };
  });
  const waterTrend = dates.map((date) => {
    const record = activeWaterRecords.find((item) => item.date === date);
    return {
      date,
      label: dayjs(date).format('MM.DD'),
      value: record?.amount ?? 0,
    };
  });

  const progressTotals = activeProgressRecords.reduce(
    (result, record) => {
      if (record.unitType === 'minute') result.minutes += record.delta;
      else if (record.unitType === 'day') result.days += record.delta;
      else result.count += record.delta;
      return result;
    },
    { count: 0, minutes: 0, days: 0 },
  );

  const projectSummaryItems = projectTasks.slice(0, 8).map<ProjectSummaryItem>((task) => {
    const metrics = resolveTaskProgressMetrics(task, endStr);
    const status = getProjectStatus(task, endStr);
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

  const factorStats = new Map<string, { totalQuality: number; count: number }>();
  activeSleepRecords.forEach((record) => {
    (record.tags || []).forEach((tag) => {
      const stat = factorStats.get(tag) ?? { totalQuality: 0, count: 0 };
      stat.totalQuality += record.quality;
      stat.count += 1;
      factorStats.set(tag, stat);
    });
  });
  const averageQuality = sleepMetrics.averageQuality ?? 0;
  const sleepFactors = Array.from(factorStats.entries())
    .filter(([, stat]) => stat.count >= 1)
    .map(([name, stat]) => ({
      name,
      count: stat.count,
      diff: Number((stat.totalQuality / stat.count - averageQuality).toFixed(1)),
    }))
    .sort((a, b) => Math.abs(b.diff) - Math.abs(a.diff))
    .slice(0, 8);

  const iconLabelMap = getIconLabelMap();
  const ingredientDistribution = buildDistribution(
    activeDietRecords.flatMap((record) => {
      const icons = record.icons && record.icons.length > 0 ? record.icons : record.icon ? [record.icon] : [];
      return icons.map((icon) => iconLabelMap.get(icon) ?? icon);
    }),
  );
  const foodSourceDistribution = buildDistribution(
    activeDietRecords.flatMap((record) => (record.tags || []).map((tag) => TAG_LABELS[tag] || tag)),
  );
  const feelingDistribution = buildDistribution(
    activeDietRecords.flatMap((record) => (record.feeling ? [FEELING_LABELS[record.feeling] || record.feeling] : [])),
  );
  const totalDietCost = activeDietRecords.reduce((sum, record) => sum + (record.cost || 0), 0);

  const focusDistribution = buildWeightedDistribution(
    activeFocusLogs.map((log) => ({
      name: log.tag || '无标签',
      value: log.duration,
    })),
  );
  const taskDistribution: DistributionPoint[] = [
    { name: '已完成', value: taskSummary.completed },
    { name: '待办', value: Math.max(0, taskSummary.total - taskSummary.completed) },
  ].filter((item) => item.value > 0);

  const averageSleepQuality = sleepMetrics.averageQuality ?? 0;
  const overviewMetrics: StatisticsMetric[] = [
    { id: 'total-focus', label: '专注总时长', value: formatMinutes(totalFocusMinutes), unit: totalFocusMinutes >= 60 ? '' : '分钟', icon: 'focusDuration', tone: 'green' },
    { id: 'task-rate', label: '任务完成率', value: String(completionRate), unit: '%', icon: 'completedTasks', tone: 'blue' },
    { id: 'habit-rate', label: '习惯平均打卡率', value: String(habitRate), unit: '%', icon: 'habitRate', tone: 'yellow' },
    { id: 'project-active', label: '项目活跃数', value: String(projectTasks.length), unit: '个', icon: 'progressCount', tone: 'green' },
    { id: 'sleep-quality', label: '平均睡眠质量', value: averageSleepQuality.toFixed(1), unit: '/5', icon: 'progressDays', tone: 'blue' },
    { id: 'avg-water', label: '日均饮水量', value: String(avgWater), unit: 'ml', icon: 'dailyFocus', tone: 'pink' },
  ];

  return {
    dates,
    rangeLabel,
    overviewMetrics,
    focusMetrics: [
      { id: 'focus-total', label: '区间专注时长', value: formatMinutes(totalFocusMinutes), unit: totalFocusMinutes >= 60 ? '' : '分钟', icon: 'focusDuration', tone: 'green' },
      { id: 'tasks-completed', label: '已完成任务', value: `${taskSummary.completed}/${taskSummary.total}`, icon: 'completedTasks', tone: 'blue' },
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
    heatmapCells: buildHeatmapCells(activeProgressRecords, dateRange[1].subtract(6, 'month'), dateRange[1]),
    sleepMetrics: [
      { id: 'sleep-duration', label: '平均睡眠时长', value: formatDuration(Math.round(sleepMetrics.averageDurationMinutes ?? 0)), icon: 'progressDuration', tone: 'blue' },
      { id: 'sleep-quality', label: '平均睡眠质量', value: averageSleepQuality.toFixed(1), unit: '/5', icon: 'habitRate', tone: 'yellow' },
      { id: 'sleep-records', label: '记录天数', value: String(sleepMetrics.recordCount), unit: '天', icon: 'progressDays', tone: 'green' },
    ],
    sleepTrend,
    sleepFactors,
    dietMetrics: [
      { id: 'water-total', label: '区间总饮水', value: String(totalWater), unit: 'ml', icon: 'dailyFocus', tone: 'blue' },
      { id: 'water-avg', label: '日均饮水', value: String(avgWater), unit: 'ml', icon: 'focusDuration', tone: 'green' },
      { id: 'meal-count', label: '饮食记录数', value: String(activeDietRecords.length), unit: '次', icon: 'completedTasks', tone: 'pink' },
      { id: 'diet-cost', label: '饮食总支出', value: String(totalDietCost), unit: '元', icon: 'habitRate', tone: 'yellow' },
    ],
    waterTrend,
    foodSourceDistribution,
    ingredientDistribution,
    feelingDistribution,
  };
};
