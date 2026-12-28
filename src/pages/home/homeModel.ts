import dayjs from 'dayjs';
import isoWeek from 'dayjs/plugin/isoWeek';

import { QUALITY_OPTIONS } from '../../components/Sleep/constants';
import { MEAL_LABELS } from '../../constants/diet';
import { homeV1Assets } from '../../assets/home-v1/homeV1AssetManifest';
import { resolveTasksForDate } from '../../services/recurringTasks';
import { getDailyProjectCollections } from '../../services/projectCollections';
import { getProjectDateSummary, getProjectStatus } from '../../services/projectRules';
import { resolveTaskProgressMetrics } from '../../services/taskProgressMetrics';
import {
  computeSleepWindowKpis,
  dedupeSleepRecordsByDate,
  findWaterRecordForDate,
  isNapOnlySleepRecord,
  resolveNetSleepDurationMinutes,
  resolveTotalNapDurationMinutes,
} from '../../services/wellnessTrends';
import { resolvePositiveWaterGoal } from '../../commands/waterModel';
import { isActiveSyncEntity, findActiveHabitRecord, isActiveFocusLog } from '../../utils/syncFilters';
import { formatLogicalDate, isLogicalToday, isValidCalendarDate, parseHourMinute, toLogicalDayMinutes } from '../../utils/logicalDate';
import { sumSafePositive } from '../../utils/numberSanitize';
import { calculateHabitStreak, isHabitDueOnDate as isHabitDueOnDateShared } from '../../utils/habitSchedule';
import { getTomorrowPlanTasks } from '../../utils/dailySummaryExport';
import { countMarkdownVisibleChars } from '../../utils/markdownPlainText';
import { isRegularTaskVisibleOnDate } from '../../utils/taskDateVisibility';
import type {
  DBData,
  DietRecord,
  FocusLog,
  Habit,
  SleepRecord,
  Task,
} from '../../types';

dayjs.extend(isoWeek);

export type HomeDurationPart = { text: string; unit: boolean };
export type HomeDuration = { parts: HomeDurationPart[]; text: string; minutes: number };

export type HomeTaskView = {
  id: string;
  title: string;
  completed: boolean;
  color: string;
  tint: string;
  dateLabel: string;
  dateTone: 'error' | 'muted';
  recurring: boolean;
  task: Task;
};

export type HomeSleepView = {
  record: SleepRecord | null;
  duration: HomeDuration;
  rangeLabel: string;
  /** 入睡 / 起床时刻，供 DSTimeDivider 分段呈现（无记录时为空串） */
  bedTime: string;
  wakeTime: string;
  qualityLabel: string | null;
  qualityTone: 'perfect' | 'good' | 'neutral' | 'bad';
  showQualitySmiley: boolean;
  yesterdayDeltaMinutes: number | null;
  weekAverageMinutes: number | null;
  weekAverageDuration: HomeDuration | null;
  warning: string | null;
  isNapOnly?: boolean;
};

export type HomeDietMealView = {
  id: string;
  time: string;
  typeLabel: string;
  name: string;
  icons: string[];
  title: string;
};

export type HomeDietView = {
  waterAmount: number;
  waterGoal: number;
  waterPercent: number;
  filledCups: number;
  cupCount: number;
  meals: HomeDietMealView[];
  hiddenMealCount: number;
};

export type HomeHabitView = {
  id: string;
  title: string;
  completed: boolean;
  value: number;
  goal: number;
  unit: string;
  type: Habit['type'];
  streak: number;
  secondaryLabel: string;
  habit: Habit;
  recordId?: string;
};

export type HomeFocusSegment = { leftPct: number; widthPct: number; label?: string };

export type HomeFocusView = {
  totalMinutes: number;
  totalDuration: HomeDuration;
  yesterdayDeltaMinutes: number | null;
  yesterdayHasRecords: boolean;
  segments: HomeFocusSegment[];
  nowPct: number | null;
  hasRecords: boolean;
};

export type HomeJournalView = {
  value: string;
  chars: number;
  updatedLabel: string | null;
};

export type HomeProjectView = {
  id: string;
  title: string;
  color: string;
  percent: number;
  currentDisplay: string;
  totalDisplay: string;
  unit: string;
  dateSummary: string | null;
  completed: boolean;
  task: Task;
};

export type HomeMetrics = {
  focusMinutes: number;
  completedTasks: number;
  totalTasks: number;
  journalChars: number;
  planCount: number;
};

export type HomeSummaryModel = {
  dateLabel: string;
  weekdayLabel: string;
  /** 自然周周次文案，如「第 12 周」 */
  weekLabel: string;
  username: string;
  metrics: HomeMetrics;
  sleep: HomeSleepView;
  tasks: HomeTaskView[];
  projects: HomeProjectView[];
  diet: HomeDietView;
  habits: HomeHabitView[];
  focus: HomeFocusView;
  journal: HomeJournalView;
};

const DEFAULT_TASK_COLOR = '#34a360';
const HOME_SLEEP_WARNING = '精力较低，建议安排简单任务或午休';
const MAX_HOME_MEALS = 5;
const MAX_HOME_MEAL_ICONS = 3;

const pad2 = (value: number) => String(value).padStart(2, '0');

export const buildHomeDuration = (minutes: number): HomeDuration => {
  const safe = Math.max(0, Math.round(Number.isFinite(minutes) ? minutes : 0));
  const hours = Math.floor(safe / 60);
  const mins = safe % 60;
  const parts: HomeDurationPart[] = [];

  if (hours > 0) {
    parts.push({ text: String(hours), unit: false });
    parts.push({ text: 'h', unit: true });
    if (mins > 0) {
      parts.push({ text: String(mins), unit: false });
      parts.push({ text: 'min', unit: true });
    }
  } else {
    parts.push({ text: String(mins), unit: false });
    parts.push({ text: 'min', unit: true });
  }

  return {
    minutes: safe,
    parts,
    text: parts.map((part) => part.text).join(''),
  };
};

export const formatHomeClock = (time: string | null | undefined): string => {
  if (!time) return '';
  const parsed = parseHourMinute(String(time), { allow24: false });
  if (!parsed) return '';
  return `${pad2(parsed.hour)}:${pad2(parsed.minute)}`;
};

const normalizeTaskColor = (color?: string): string => {
  const value = color?.trim();
  if (!value) return DEFAULT_TASK_COLOR;
  if (/^#(?:[0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(value)) return value;
  if (/^(?:rgb|hsl)a?\(/i.test(value)) return value;
  return DEFAULT_TASK_COLOR;
};

const buildTaskTint = (color: string) => `color-mix(in srgb, ${color} 10%, #ffffff)`;

const resolveTaskDateKey = (task: Task): string | undefined => (
  task.occurrenceMeta?.effectiveDate
  ?? task.occurrenceMeta?.occurrenceDate
  ?? task.planDate
  ?? task.startDate
);

export const buildTaskDateLabel = (
  task: Task,
  currentDate: string,
): { label: string; tone: 'error' | 'muted' } => {
  const dateKey = resolveTaskDateKey(task);
  if (!dateKey) {
    return { label: '今天', tone: 'muted' };
  }

  const today = dayjs(currentDate).startOf('day');
  const target = dayjs(dateKey).startOf('day');
  if (!target.isValid()) {
    return { label: '今天', tone: 'muted' };
  }

  const end = (task.dateMode === 'range' || Boolean(task.endDate)) && task.endDate
    ? dayjs(task.endDate).startOf('day')
    : null;
  const overdueAnchor = end && end.isValid() ? end : target;
  const isOverdue = task.status !== 'completed' && overdueAnchor.isBefore(today, 'day');

  if (target.isSame(today, 'day')) {
    return { label: '今天', tone: 'muted' };
  }

  if (target.isSame(today.subtract(1, 'day'), 'day')) {
    return { label: '昨天', tone: isOverdue ? 'error' : 'muted' };
  }

  if (target.isBefore(today, 'day')) {
    return {
      label: `${target.month() + 1}/${target.date()}`,
      tone: isOverdue ? 'error' : 'muted',
    };
  }

  return { label: `${target.month() + 1}/${target.date()}`, tone: 'muted' };
};

const isRecurringTask = (task: Task): boolean => (
  task.dateMode === 'recurring'
  || Boolean(task.recurringRule)
  || Boolean(task.occurrenceMeta)
);

export const isHabitDueOnDate = (
  habit: Habit,
  date: string,
  dayStartHour = 0,
  options?: { respectCreatedAt?: boolean; hasRecord?: boolean },
): boolean => isHabitDueOnDateShared(habit, date, dayStartHour, options);

const formatHabitUnit = (unit?: string): string => {
  const value = (unit ?? '').trim();
  if (!value) return '次';
  if (value === '分钟' || value === '分') return 'min';
  if (value === '小时' || value === '时') return 'h';
  return value;
};

const buildHomeTasks = (data: DBData, currentDate: string): HomeTaskView[] => {
  if (!isValidCalendarDate(currentDate)) {
    return [];
  }
  const tasks = [
    ...data.tasks.filter(
      (task) => task.dateMode !== 'recurring' && isRegularTaskVisibleOnDate(task, currentDate),
    ),
    ...resolveTasksForDate(data, currentDate),
  ];

  return tasks
    .map((task, index) => {
      const color = normalizeTaskColor(task.color);
      const { label, tone } = buildTaskDateLabel(task, currentDate);
      return {
        id: task.id,
        title: task.title,
        completed: task.status === 'completed',
        color,
        tint: buildTaskTint(color),
        dateLabel: label,
        dateTone: tone,
        recurring: isRecurringTask(task),
        task,
        sortIndex: index,
        sortDate: resolveTaskDateKey(task) ?? currentDate,
      };
    })
    .sort((left, right) => (
      Number(left.completed) - Number(right.completed)
      || left.sortDate.localeCompare(right.sortDate)
      || left.sortIndex - right.sortIndex
    ))
    .map(({ sortIndex: _sortIndex, sortDate: _sortDate, ...item }) => item);
};

const buildSleepView = (data: DBData, currentDate: string): HomeSleepView => {
  if (!isValidCalendarDate(currentDate)) {
    return {
      record: null,
      duration: buildHomeDuration(0),
      rangeLabel: '--:--',
      bedTime: '',
      wakeTime: '',
      qualityLabel: null,
      qualityTone: 'neutral',
      showQualitySmiley: false,
      yesterdayDeltaMinutes: null,
      weekAverageMinutes: null,
      weekAverageDuration: null,
      warning: null,
      isNapOnly: false,
    };
  }
  const dayStartHour = data.settings?.schedule?.dayStartHour ?? 0;
  const dedupedRecords = dedupeSleepRecordsByDate(
    data.sleepRecords.filter(isActiveSyncEntity),
  );
  const record = dedupedRecords.find((item) => item.date === currentDate) ?? null;
  const yesterday = dedupedRecords.find(
    (item) => item.date === dayjs(currentDate).subtract(1, 'day').format('YYYY-MM-DD'),
  ) ?? null;

  const weekKpis = computeSleepWindowKpis(dedupedRecords, currentDate, {
    windowDays: 7,
    dayStartHour,
  });
  const weekAverageMinutes = weekKpis.averageDurationMinutes === null
    ? null
    : weekKpis.avgNetMinutes;
  const weekAverageDuration = weekAverageMinutes === null
    ? null
    : buildHomeDuration(weekAverageMinutes);

  if (!record) {
    return {
      record: null,
      duration: buildHomeDuration(0),
      rangeLabel: '--:--',
      bedTime: '',
      wakeTime: '',
      qualityLabel: null,
      qualityTone: 'neutral',
      showQualitySmiley: false,
      yesterdayDeltaMinutes: null,
      weekAverageMinutes,
      weekAverageDuration,
      warning: null,
      isNapOnly: false,
    };
  }

  if (isNapOnlySleepRecord(record)) {
    const napMinutes = resolveTotalNapDurationMinutes(record);
    const naps = record.naps ?? [];
    const napRanges = naps
      .filter((nap) => nap.startTime && nap.endTime)
      .map((nap) => `${nap.startTime}-${nap.endTime}`)
      .join(' · ');
    const napSummary = `午睡 ${naps.length} 次`;

    return {
      record,
      duration: buildHomeDuration(napMinutes),
      rangeLabel: napRanges || napSummary,
      bedTime: '',
      wakeTime: '',
      qualityLabel: naps.length > 0 ? napSummary : null,
      qualityTone: 'neutral',
      showQualitySmiley: false,
      yesterdayDeltaMinutes: null,
      weekAverageMinutes,
      weekAverageDuration,
      warning: null,
      isNapOnly: true,
    };
  }

  const netMinutes = resolveNetSleepDurationMinutes(record);
  const yesterdayNetMinutes = yesterday && !isNapOnlySleepRecord(yesterday)
    ? resolveNetSleepDurationMinutes(yesterday)
    : null;
  const quality = QUALITY_OPTIONS.find((option) => option.value === record.quality) ?? null;
  const qualityTone: HomeSleepView['qualityTone'] = !quality
    ? 'neutral'
    : quality.value >= 5
      ? 'perfect'
      : quality.value >= 4
        ? 'good'
        : quality.value >= 3
          ? 'neutral'
          : 'bad';
  const warning = (netMinutes < 300 || (quality?.value ?? 5) <= 2)
    ? HOME_SLEEP_WARNING
    : null;

  return {
    record,
    duration: buildHomeDuration(netMinutes),
    rangeLabel: `${record.bedTime}-${record.wakeTime}`,
    bedTime: record.bedTime ?? '',
    wakeTime: record.wakeTime ?? '',
    qualityLabel: quality?.label ?? null,
    qualityTone,
    showQualitySmiley: quality?.value === 5,
    yesterdayDeltaMinutes: yesterdayNetMinutes !== null ? netMinutes - yesterdayNetMinutes : null,
    weekAverageMinutes,
    weekAverageDuration,
    warning,
    isNapOnly: false,
  };
};

const mealIconSetForType = (
  type: DietRecord['type'],
  time: string,
  dayStartHour = 0,
): string[] => {
  if (type === 'breakfast') return [homeV1Assets.foodToast, homeV1Assets.foodMilk];
  if (type === 'lunch') return [homeV1Assets.foodBurger, homeV1Assets.foodFries, homeV1Assets.foodChicken];
  if (type === 'dinner') return [homeV1Assets.foodHotpot, homeV1Assets.foodIceCream];
  return toLogicalDayMinutes(time, dayStartHour) < 15 * 60
    ? [homeV1Assets.foodCoffee]
    : [homeV1Assets.foodTea];
};

const buildHomeDiet = (data: DBData, currentDate: string): HomeDietView => {
  const dayStartHour = data.settings?.schedule?.dayStartHour ?? 0;
  const water = findWaterRecordForDate(data.waterRecords, currentDate) ?? null;
  const waterAmount = water?.amount ?? 0;
  const fallbackGoal = resolvePositiveWaterGoal(data.settings?.diet?.dailyWaterGoal);
  const safeGoal = resolvePositiveWaterGoal(water?.goal, fallbackGoal);
  const waterPercent = safeGoal > 0 ? Math.min(100, Math.round((waterAmount / safeGoal) * 100)) : 0;
  const cupCount = 10;
  const filledCups = safeGoal > 0
    ? Math.min(cupCount, Math.max(0, Math.round((waterAmount / safeGoal) * cupCount)))
    : 0;

  const mealRecords = data.dietRecords
    .filter((record) => record.date === currentDate && isActiveSyncEntity(record))
    .sort((left, right) => toLogicalDayMinutes(left.time, dayStartHour) - toLogicalDayMinutes(right.time, dayStartHour));
  const visibleRecords = mealRecords.slice(0, MAX_HOME_MEALS);

  const meals = visibleRecords.map((record) => {
    const typeLabel = MEAL_LABELS[record.type] ?? record.type;
    const dishName = record.name.trim();
    const icons = mealIconSetForType(record.type, record.time, dayStartHour).slice(0, MAX_HOME_MEAL_ICONS);
    return {
      id: record.id,
      time: formatHomeClock(record.time),
      typeLabel,
      name: dishName,
      icons,
      title: `${typeLabel} ${dishName}`.trim(),
    };
  });

  return {
    waterAmount,
    waterGoal: safeGoal,
    waterPercent,
    filledCups,
    cupCount,
    meals,
    hiddenMealCount: Math.max(0, mealRecords.length - visibleRecords.length),
  };
};

const buildHomeHabits = (data: DBData, currentDate: string): HomeHabitView[] => {
  const dayStartHour = data.settings?.schedule?.dayStartHour ?? 0;
  const records = data.habitRecords.filter((record) => !record.deletedAt);
  const dueHabits = data.habits.filter((habit) => isHabitDueOnDate(habit, currentDate, dayStartHour, {
    respectCreatedAt: true,
    hasRecord: Boolean(findActiveHabitRecord(records, habit.id, currentDate)),
  }));

  return dueHabits
    .map((habit, index) => {
      const record = findActiveHabitRecord(records, habit.id, currentDate);
      const value = record?.value ?? 0;
      const completed = record?.completed ?? false;
      const unit = formatHabitUnit(habit.unit);
      const streak = calculateHabitStreak(habit, records, currentDate, dayStartHour);
      const secondaryLabel = habit.type === 'time'
        ? `专注 ${value}/${habit.goal}${unit}`
        : `${value}/${habit.goal} ${unit}`;

      return {
        id: habit.id,
        title: habit.title,
        completed,
        value,
        goal: habit.goal,
        unit,
        type: habit.type,
        streak,
        secondaryLabel,
        habit,
        recordId: record?.id,
        sortIndex: index,
      };
    })
    .sort((left, right) => (
      Number(right.completed) - Number(left.completed) || left.sortIndex - right.sortIndex
    ))
    .map(({ sortIndex: _sortIndex, ...item }) => item);
};

const parseClockMinutes = (value: string): number | null => (
  parseHourMinute(value, { allow24: true })?.totalMinutes ?? null
);

const formatMinutesClock = (totalMinutes: number): string => {
  if (Math.round(totalMinutes) === 24 * 60) {
    return '24:00';
  }
  const normalized = ((Math.round(totalMinutes) % (24 * 60)) + 24 * 60) % (24 * 60);
  const hours = Math.floor(normalized / 60);
  const mins = normalized % 60;
  return `${pad2(hours)}:${pad2(mins)}`;
};

const mergeFocusIntervals = (logs: FocusLog[]): HomeFocusSegment[] => {
  const intervals: Array<{ start: number; end: number }> = [];

  logs.forEach((log) => {
    if (!Number.isFinite(log.duration) || log.duration <= 0) return;
    const start = parseClockMinutes(log.startTime);
    if (start === null || start >= 24 * 60) return;
    const parsedEnd = parseClockMinutes(log.endTime);
    if (parsedEnd === null) {
      const fallbackEnd = start + log.duration;
      if (fallbackEnd <= start) return;
      if (fallbackEnd > 24 * 60) {
        intervals.push({ start, end: 24 * 60 });
        const wrapEnd = Math.min(24 * 60, fallbackEnd - 24 * 60);
        if (wrapEnd > 0) intervals.push({ start: 0, end: wrapEnd });
      } else {
        intervals.push({ start, end: fallbackEnd });
      }
      return;
    }
    if (parsedEnd === start) return;
    if (parsedEnd < start) {
      intervals.push({ start, end: 24 * 60 });
      if (parsedEnd > 0) {
        intervals.push({ start: 0, end: parsedEnd });
      }
      return;
    }
    intervals.push({ start, end: Math.min(24 * 60, parsedEnd) });
  });

  intervals.sort((left, right) => left.start - right.start);
  const merged: Array<{ start: number; end: number }> = [];
  intervals.forEach((interval) => {
    const last = merged[merged.length - 1];
    if (last && interval.start <= last.end) {
      last.end = Math.max(last.end, interval.end);
    } else {
      merged.push({ ...interval });
    }
  });

  return merged.map((interval) => {
    const leftPct = (interval.start / (24 * 60)) * 100;
    const rawWidth = ((interval.end - interval.start) / (24 * 60)) * 100;
    const durationText = buildHomeDuration(Math.max(0, interval.end - interval.start)).text;
    return {
      leftPct: Math.min(100, Math.max(0, leftPct)),
      widthPct: Math.min(100 - Math.min(100, Math.max(0, leftPct)), Math.max(0.35, rawWidth)),
      label: `${formatMinutesClock(interval.start)}-${formatMinutesClock(interval.end)} · ${durationText}`,
    };
  });
};

const buildHomeFocus = (
  data: DBData,
  currentDate: string,
  nowMs: number = Date.now(),
): HomeFocusView => {
  const dayStartHour = data.settings?.schedule?.dayStartHour ?? 0;
  const logs = data.focusLogs
    .filter((log) => log.date === currentDate && isActiveFocusLog(log))
    .sort((left, right) => toLogicalDayMinutes(left.startTime, dayStartHour) - toLogicalDayMinutes(right.startTime, dayStartHour));
  const totalMinutes = sumSafePositive(logs.map((log) => log.duration));

  const yesterdayKey = dayjs(currentDate).subtract(1, 'day').format('YYYY-MM-DD');
  const yesterdayLogs = data.focusLogs.filter(
    (log) => log.date === yesterdayKey && isActiveFocusLog(log),
  );
  const yesterdayTotal = sumSafePositive(yesterdayLogs.map((log) => log.duration));

  const isToday = isLogicalToday(currentDate, dayStartHour, nowMs);
  const now = dayjs(nowMs);
  const nowPct = isToday
    ? Math.min(100, Math.max(0, ((now.hour() * 60 + now.minute()) / (24 * 60)) * 100))
    : null;

  return {
    totalMinutes,
    totalDuration: buildHomeDuration(totalMinutes),
    yesterdayDeltaMinutes: yesterdayLogs.length > 0 ? totalMinutes - yesterdayTotal : null,
    yesterdayHasRecords: yesterdayLogs.length > 0,
    segments: mergeFocusIntervals(logs),
    nowPct,
    hasRecords: logs.length > 0,
  };
};

const buildHomeJournal = (data: DBData, currentDate: string): HomeJournalView => {
  const journal = data.journals[currentDate];
  const value = journal?.lifeLog ?? '';
  const updatedAt = journal?.updatedAt ? dayjs(journal.updatedAt) : null;
  return {
    value,
    chars: countMarkdownVisibleChars(value),
    updatedLabel: updatedAt?.isValid() ? updatedAt.format('HH:mm') : null,
  };
};

const buildTomorrowCount = (data: DBData, currentDate: string): number => (
  isValidCalendarDate(currentDate) ? getTomorrowPlanTasks(data, currentDate).length : 0
);

const HOME_WEEKDAYS = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];

const resolveWeekNumber = (date: dayjs.Dayjs, startOfWeek: 0 | 1): number => {
  if (startOfWeek === 1) {
    return date.isoWeek();
  }
  const year = date.year();
  const jan1Utc = Date.UTC(year, 0, 1);
  const jan1Dow = new Date(jan1Utc).getUTCDay();
  const firstWeekStartUtc = jan1Utc - jan1Dow * 86_400_000;
  const currentUtc = Date.UTC(year, date.month(), date.date());
  const currentWeekStartUtc = currentUtc - date.day() * 86_400_000;
  return Math.floor((currentWeekStartUtc - firstWeekStartUtc) / (7 * 86_400_000)) + 1;
};

const buildHomeProjects = (
  data: DBData,
  currentDate: string,
): HomeProjectView[] => {
  if (!isValidCalendarDate(currentDate)) {
    return [];
  }
  const dayStartHour = data.settings?.schedule?.dayStartHour ?? 0;
  const projectTasks = getDailyProjectCollections(data.tasks, currentDate, dayStartHour);

  return projectTasks
    .map((task) => {
      const metrics = resolveTaskProgressMetrics(task, currentDate, dayStartHour);
      if (!metrics) return null;
      const status = getProjectStatus(task, currentDate, dayStartHour);
      const percent = Math.max(0, Math.min(100, metrics.percent));
      return {
        id: task.id,
        title: task.title,
        color: normalizeTaskColor(task.color),
        percent,
        currentDisplay: String(metrics.currentDisplay),
        totalDisplay: String(metrics.totalDisplay),
        unit: metrics.unit,
        dateSummary: getProjectDateSummary(task, currentDate, dayStartHour) || null,
        completed: status === 'completed' || percent >= 100,
        task,
      };
    })
    .filter((item): item is HomeProjectView => item !== null);
};

export const buildHomeSummaryModel = (
  data: DBData,
  currentDate: string,
  nowMs?: number,
  options?: { logicalToday?: string },
): HomeSummaryModel => {
  const dayStartHour = data.settings?.schedule?.dayStartHour ?? 0;
  const logicalToday = options?.logicalToday
    ?? (nowMs !== undefined ? formatLogicalDate(nowMs, dayStartHour) : currentDate);
  const tasks = buildHomeTasks(data, currentDate);
  const projects = buildHomeProjects(data, currentDate);
  const focus = buildHomeFocus(data, currentDate, nowMs);
  const journal = buildHomeJournal(data, currentDate);
  const current = dayjs(currentDate);
  const isDateValid = isValidCalendarDate(currentDate) && current.isValid();
  const startOfWeek = (data.settings?.schedule?.startOfWeek ?? 1) as 0 | 1;
  const customName = data.settings?.companion?.useCustomName
    ? data.settings.companion.customName?.trim()
    : '';
  const username = customName || data.settings?.general.username?.trim() || '';

  return {
    dateLabel: isDateValid ? `${current.year()} 年 ${current.month() + 1} 月 ${current.date()} 日` : '日期无效',
    weekdayLabel: isDateValid ? (HOME_WEEKDAYS[current.day()] ?? '') : '',
    weekLabel: isDateValid ? `第 ${resolveWeekNumber(current, startOfWeek)} 周` : '',
    username,
    metrics: {
      focusMinutes: focus.totalMinutes,
      completedTasks: tasks.filter((task) => task.completed).length,
      totalTasks: tasks.length,
      journalChars: journal.chars,
      planCount: buildTomorrowCount(data, logicalToday),
    },
    sleep: buildSleepView(data, currentDate),
    tasks,
    projects,
    diet: buildHomeDiet(data, currentDate),
    habits: buildHomeHabits(data, currentDate),
    focus,
    journal,
  };
};
