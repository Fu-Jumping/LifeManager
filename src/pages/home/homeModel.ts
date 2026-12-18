import dayjs from 'dayjs';
import isoWeek from 'dayjs/plugin/isoWeek';

import { QUALITY_OPTIONS } from '../../components/Sleep/constants';
import { MEAL_LABELS } from '../../constants/diet';
import { homeV1Assets } from '../../assets/home-v1/homeV1AssetManifest';
import { resolveTasksForDate } from '../../services/recurringTasks';
import { isActiveHabit, isActiveSyncEntity, findActiveHabitRecord, isActiveFocusLog } from '../../utils/syncFilters';
import { isLogicalToday } from '../../utils/logicalDate';
import { isRegularTaskVisibleOnDate } from '../../utils/taskDateVisibility';
import type {
  DBData,
  DietRecord,
  FocusLog,
  Habit,
  HabitRecord,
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
};

export type HomeDietMealView = {
  id: string;
  time: string;
  typeLabel: string;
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

export type HomeFocusSegment = { leftPct: number; widthPct: number };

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
  const match = String(time).match(/^(\d{1,2}):(\d{2})/);
  if (!match) return '';
  return `${pad2(Number(match[1]))}:${match[2]}`;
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

export const isHabitDueOnDate = (habit: Habit, date: string): boolean => {
  if (!isActiveHabit(habit)) return false;
  const { type, days, interval } = habit.frequency;
  const targetDate = dayjs(date).startOf('day');
  if (!targetDate.isValid()) return false;

  if (type === 'daily') return true;
  if (type === 'weekly') return days?.includes(targetDate.day()) ?? false;
  if (type === 'monthly') return days?.includes(targetDate.date()) ?? false;
  if (type === 'custom' && interval && interval > 0) {
    const created = dayjs(habit.createdAt).startOf('day');
    if (!created.isValid()) return false;
    const diff = targetDate.diff(created, 'day');
    return diff >= 0 && diff % interval === 0;
  }
  return false;
};

const formatHabitUnit = (unit?: string): string => {
  const value = (unit ?? '').trim();
  if (!value) return '次';
  if (value === '分钟' || value === '分') return 'min';
  if (value === '小时' || value === '时') return 'h';
  return value;
};

const computeHabitStreak = (
  records: HabitRecord[],
  habitId: string,
  date: string,
): number => {
  let cursor = dayjs(date);
  const todayRecord = findActiveHabitRecord(records, habitId, cursor.format('YYYY-MM-DD'));
  if (!todayRecord?.completed) {
    cursor = cursor.subtract(1, 'day');
  }

  let streak = 0;
  for (let index = 0; index < 365; index += 1) {
    const record = findActiveHabitRecord(records, habitId, cursor.format('YYYY-MM-DD'));
    if (!record?.completed) break;
    streak += 1;
    cursor = cursor.subtract(1, 'day');
  }
  return streak;
};

const buildHomeTasks = (data: DBData, currentDate: string): HomeTaskView[] => {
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
  const records = data.sleepRecords.filter(isActiveSyncEntity);
  const record = records.find((item) => item.date === currentDate) ?? null;
  const yesterday = records.find(
    (item) => item.date === dayjs(currentDate).subtract(1, 'day').format('YYYY-MM-DD'),
  ) ?? null;

  const weekStart = dayjs(currentDate).subtract(6, 'day').format('YYYY-MM-DD');
  const weekRecords = records.filter(
    (item) => item.date >= weekStart && item.date <= currentDate,
  );
  const weekAverageMinutes = weekRecords.length > 0
    ? Math.round(weekRecords.reduce((sum, item) => sum + item.duration, 0) / weekRecords.length)
    : null;

  const quality = record
    ? QUALITY_OPTIONS.find((option) => option.value === record.quality) ?? null
    : null;
  const qualityTone: HomeSleepView['qualityTone'] = !quality
    ? 'neutral'
    : quality.value >= 5
      ? 'perfect'
      : quality.value >= 4
        ? 'good'
        : quality.value >= 3
          ? 'neutral'
          : 'bad';
  const warning = record && (record.duration < 300 || (quality?.value ?? 5) <= 2)
    ? HOME_SLEEP_WARNING
    : null;

  return {
    record,
    duration: buildHomeDuration(record?.duration ?? 0),
    rangeLabel: record ? `${record.bedTime}-${record.wakeTime}` : '--:--',
    bedTime: record?.bedTime ?? '',
    wakeTime: record?.wakeTime ?? '',
    qualityLabel: quality?.label ?? null,
    qualityTone,
    showQualitySmiley: quality?.value === 5,
    yesterdayDeltaMinutes: record && yesterday ? record.duration - yesterday.duration : null,
    weekAverageMinutes,
    weekAverageDuration: weekAverageMinutes === null ? null : buildHomeDuration(weekAverageMinutes),
    warning,
  };
};

const mealIconSetForType = (type: DietRecord['type'], time: string): string[] => {
  if (type === 'breakfast') return [homeV1Assets.foodToast, homeV1Assets.foodMilk];
  if (type === 'lunch') return [homeV1Assets.foodBurger, homeV1Assets.foodFries, homeV1Assets.foodChicken];
  if (type === 'dinner') return [homeV1Assets.foodHotpot, homeV1Assets.foodIceCream];
  return time < '15:00'
    ? [homeV1Assets.foodCoffee]
    : [homeV1Assets.foodTea];
};

const buildHomeDiet = (data: DBData, currentDate: string): HomeDietView => {
  const water = data.waterRecords.find(
    (record) => record.date === currentDate && isActiveSyncEntity(record),
  ) ?? null;
  const waterAmount = water?.amount ?? 0;
  const waterGoal = water?.goal ?? data.settings?.diet?.dailyWaterGoal ?? 2000;
  const safeGoal = waterGoal > 0 ? waterGoal : 0;
  const waterPercent = safeGoal > 0 ? Math.min(100, Math.round((waterAmount / safeGoal) * 100)) : 0;
  const cupCount = 10;
  const filledCups = safeGoal > 0
    ? Math.min(cupCount, Math.max(0, Math.round((waterAmount / safeGoal) * cupCount)))
    : 0;

  const mealRecords = data.dietRecords
    .filter((record) => record.date === currentDate && isActiveSyncEntity(record))
    .sort((left, right) => left.time.localeCompare(right.time));
  const visibleRecords = mealRecords.slice(0, MAX_HOME_MEALS);

  const meals = visibleRecords.map((record) => {
    const typeLabel = MEAL_LABELS[record.type] ?? record.type;
    const icons = mealIconSetForType(record.type, record.time).slice(0, MAX_HOME_MEAL_ICONS);
    return {
      id: record.id,
      time: formatHomeClock(record.time),
      typeLabel,
      icons,
      title: `${typeLabel} ${record.name.trim()}`.trim(),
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
  const records = data.habitRecords.filter((record) => !record.deletedAt);
  const dueHabits = data.habits.filter((habit) => isHabitDueOnDate(habit, currentDate));

  return dueHabits
    .map((habit, index) => {
      const record = findActiveHabitRecord(records, habit.id, currentDate);
      const value = record?.value ?? 0;
      const completed = record?.completed ?? false;
      const unit = formatHabitUnit(habit.unit);
      const streak = computeHabitStreak(records, habit.id, currentDate);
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

const parseClockMinutes = (value: string): number | null => {
  const match = String(value ?? '').match(/^(\d{1,2}):(\d{2})/);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (!Number.isFinite(hours) || !Number.isFinite(minutes)) return null;
  return Math.max(0, Math.min(24 * 60, hours * 60 + minutes));
};

const mergeFocusIntervals = (logs: FocusLog[]): HomeFocusSegment[] => {
  const intervals: Array<{ start: number; end: number }> = [];

  logs.forEach((log) => {
    const start = parseClockMinutes(log.startTime);
    if (start === null) return;
    let end = parseClockMinutes(log.endTime);
    if (end === null) end = start + Math.max(0, log.duration);
    if (end <= start) end = 24 * 60;
    intervals.push({ start, end: Math.min(24 * 60, end) });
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
    return {
      leftPct: Math.min(100, Math.max(0, leftPct)),
      widthPct: Math.min(100 - Math.min(100, Math.max(0, leftPct)), Math.max(0.35, rawWidth)),
    };
  });
};

const buildHomeFocus = (data: DBData, currentDate: string): HomeFocusView => {
  const logs = data.focusLogs
    .filter((log) => log.date === currentDate && isActiveFocusLog(log))
    .sort((left, right) => left.startTime.localeCompare(right.startTime));
  const totalMinutes = logs.reduce((sum, log) => sum + log.duration, 0);

  const yesterdayKey = dayjs(currentDate).subtract(1, 'day').format('YYYY-MM-DD');
  const yesterdayLogs = data.focusLogs.filter(
    (log) => log.date === yesterdayKey && isActiveFocusLog(log),
  );
  const yesterdayTotal = yesterdayLogs.reduce((sum, log) => sum + log.duration, 0);

  const dayStartHour = data.settings?.schedule?.dayStartHour ?? 0;
  const isToday = isLogicalToday(currentDate, dayStartHour);
  const now = dayjs();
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
    chars: value.length,
    updatedLabel: updatedAt?.isValid() ? updatedAt.format('HH:mm') : null,
  };
};

const buildTomorrowCount = (data: DBData, currentDate: string): number => {
  const tomorrow = dayjs(currentDate).add(1, 'day').format('YYYY-MM-DD');
  const planned = data.tasks.filter((task) => {
    if (task.deletedAt || task.dateMode === 'recurring') return false;
    return task.planDate === tomorrow;
  });
  return planned.length + resolveTasksForDate(data, tomorrow).length;
};

const HOME_WEEKDAYS = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];

export const buildHomeSummaryModel = (
  data: DBData,
  currentDate: string,
): HomeSummaryModel => {
  const tasks = buildHomeTasks(data, currentDate);
  const focus = buildHomeFocus(data, currentDate);
  const journal = buildHomeJournal(data, currentDate);
  const current = dayjs(currentDate);

  return {
    dateLabel: `${current.year()} 年 ${current.month() + 1} 月 ${current.date()} 日`,
    weekdayLabel: HOME_WEEKDAYS[current.day()] ?? '',
    weekLabel: `第 ${current.isoWeek()} 周`,
    username: data.settings?.general.username?.trim() ?? '',
    metrics: {
      focusMinutes: focus.totalMinutes,
      completedTasks: tasks.filter((task) => task.completed).length,
      totalTasks: tasks.length,
      journalChars: journal.chars,
      planCount: buildTomorrowCount(data, currentDate),
    },
    sleep: buildSleepView(data, currentDate),
    tasks,
    diet: buildHomeDiet(data, currentDate),
    habits: buildHomeHabits(data, currentDate),
    focus,
    journal,
  };
};
