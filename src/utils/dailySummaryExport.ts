import dayjs from 'dayjs';

import type { DBData, FocusLog, Task } from '../types';
import { getDailyProjectCollections } from '../services/projectCollections';
import { isProjectTask } from '../services/projectRules';
import { resolveTasksForDate } from '../services/recurringTasks';
import { dedupeSleepRecordsByDate, findWaterRecordForDate } from '../services/wellnessTrends';
import { resolvePositiveWaterGoal } from '../commands/waterModel';
import { isActiveFocusLog, isActiveHabit, isActiveSyncEntity } from './syncFilters';
import { calculateHabitStreak } from './habitSchedule';
import { resolveLogicalDate, toLogicalDayMinutes } from './logicalDate';
import { isRegularTaskVisibleOnDate } from './taskDateVisibility';
import { formatDuration } from './timeUtils';
import { DEFAULT_DAILY_SUMMARY_SECTIONS } from '../shared/settings';
import { countMarkdownVisibleChars } from './markdownPlainText';
import { sumSafePositive, toSafePositiveNumber } from './numberSanitize';

export type DailySummaryDisplayFocusLog = FocusLog & {
  sessionStartTime?: string;
  sessionEndTime?: string;
};

function sortFocusLogsBySessionTime(a: FocusLog, b: FocusLog, dayStartHour = 0) {
  if (a.date !== b.date) {
    return a.date.localeCompare(b.date);
  }

  return toLogicalDayMinutes(a.startTime, dayStartHour) - toLogicalDayMinutes(b.startTime, dayStartHour);
}

function mergeFocusSessionLogs(logs: FocusLog[], dayStartHour = 0): FocusLog {
  const sorted = [...logs].sort((a, b) => sortFocusLogsBySessionTime(a, b, dayStartHour));
  const first = sorted[0];
  const last = sorted[sorted.length - 1];

  return {
    ...first,
    endTime: last.endTime,
    duration: sumSafePositive(sorted.map((log) => log.duration)),
  };
}

export function resolveDailySummaryLogicalDate(now: dayjs.Dayjs, dayStartHour = 0) {
  return resolveLogicalDate(now, dayStartHour).format('YYYY-MM-DD');
}

export function formatDailySummaryDurationText(minutes: number) {
  const duration = formatDuration(minutes);
  return duration.unit === 'h' ? `${duration.value}h` : `${duration.value}min`;
}

export function buildDailySummaryDisplayFocusLogs(
  focusLogs: FocusLog[],
  targetDate: string,
  dayStartHour = 0,
): DailySummaryDisplayFocusLog[] {
  const activeFocusLogs = focusLogs.filter(
    (log) => isActiveFocusLog(log) && toSafePositiveNumber(log.duration) > 0,
  );
  const todayFocusLogs = activeFocusLogs
    .filter((log) => log.date === targetDate)
    .sort((a, b) => toLogicalDayMinutes(a.startTime, dayStartHour) - toLogicalDayMinutes(b.startTime, dayStartHour));

  const focusSessionRecordMap = new Map<string, FocusLog>();
  const grouped = new Map<string, FocusLog[]>();

  activeFocusLogs.forEach((log) => {
    const key = log.sessionId || log.id;
    const existing = grouped.get(key);
    if (existing) {
      existing.push(log);
      return;
    }

    grouped.set(key, [log]);
  });

  grouped.forEach((logs, key) => {
    focusSessionRecordMap.set(key, mergeFocusSessionLogs(logs, dayStartHour));
  });

  return todayFocusLogs.map((log) => {
    const sessionRecord = focusSessionRecordMap.get(log.sessionId || log.id) || log;
    const spansMultiple = sessionRecord.startTime !== log.startTime || sessionRecord.endTime !== log.endTime;

    if (!spansMultiple) {
      return { ...log };
    }

    return {
      ...log,
      sessionStartTime: sessionRecord.startTime,
      sessionEndTime: sessionRecord.endTime,
    };
  });
}

export function getTomorrowPlanTasks(
  data: Pick<DBData, 'tasks' | 'taskOccurrences'> & { settings?: DBData['settings'] },
  targetDate: string,
  options?: { startOfWeek?: 0 | 1 },
): Task[] {
  const startOfWeek = options?.startOfWeek ?? data.settings?.schedule?.startOfWeek ?? 1;
  const tomorrow = dayjs(targetDate).add(1, 'day').format('YYYY-MM-DD');
  const seenIds = new Set<string>();
  const result: Task[] = [];

  const pushUnique = (task: Task) => {
    if (seenIds.has(task.id)) {
      return;
    }
    seenIds.add(task.id);
    result.push(task);
  };

  data.tasks.forEach((task) => {
    if (
      task.deletedAt
      || task.archived
      || isProjectTask(task)
      || task.dateMode === 'recurring'
      || task.status === 'completed'
    ) {
      return;
    }
    if (isRegularTaskVisibleOnDate(task, tomorrow)) {
      pushUnique(task);
    }
  });

  resolveTasksForDate(data, tomorrow, { startOfWeek }).forEach((task) => {
    if (
      task.deletedAt
      || task.archived
      || isProjectTask(task)
      || task.status === 'completed'
    ) {
      return;
    }
    pushUnique(task);
  });

  return result;
}

export function buildDailySummaryExportData(
  data: DBData,
  targetDate: string,
  dayStartHour?: number,
) {
  const resolvedDayStartHour = dayStartHour ?? data.settings?.schedule?.dayStartHour ?? 0;
  const startOfWeek = data.settings?.schedule?.startOfWeek ?? 1;
  const displayRegularTasks = [
    ...data.tasks.filter(
      (task) =>
        task.dateMode !== 'recurring'
        && (task.status as string) !== 'skipped'
        && isRegularTaskVisibleOnDate(task, targetDate),
    ),
    ...resolveTasksForDate(data, targetDate, { startOfWeek })
      .filter((task) => (task.status as string) !== 'skipped'),
  ];
  const displayProjects = getDailyProjectCollections(data.tasks, targetDate, resolvedDayStartHour);
  const displayTasks = [...displayRegularTasks, ...displayProjects];
  const tomorrowTasks = getTomorrowPlanTasks(data, targetDate, { startOfWeek });
  const dedupedSleepRecords = dedupeSleepRecordsByDate(
    (data.sleepRecords || []).filter(isActiveSyncEntity),
  );
  const previousDate = dayjs(targetDate).subtract(1, 'day').format('YYYY-MM-DD');
  const habitStreaks: Record<string, number> = {};
  (data.habits || []).filter(isActiveHabit).forEach((habit) => {
    habitStreaks[habit.id] = calculateHabitStreak(habit, data.habitRecords || [], targetDate, resolvedDayStartHour);
  });

  const activeTodayFocusLogs = data.focusLogs.filter(
    (log) => log.date === targetDate && isActiveFocusLog(log) && toSafePositiveNumber(log.duration) > 0,
  );
  const totalFocusTime = sumSafePositive(activeTodayFocusLogs.map((cur) => cur.duration));
  const focusLogs = buildDailySummaryDisplayFocusLogs(data.focusLogs, targetDate, resolvedDayStartHour);
  const sectionVisibility = {
    ...DEFAULT_DAILY_SUMMARY_SECTIONS,
    ...data.settings?.dailySummary?.sections,
  };

  const rawWaterRecord = findWaterRecordForDate(data.waterRecords, targetDate);
  const waterRecord = rawWaterRecord
    ? {
        ...rawWaterRecord,
        goal: resolvePositiveWaterGoal(rawWaterRecord.goal, data.settings?.diet?.dailyWaterGoal),
      }
    : undefined;

  return {
    date: targetDate,
    stats: {
      focus: formatDailySummaryDurationText(totalFocusTime),
      words: countMarkdownVisibleChars(data.journals[targetDate]?.lifeLog),
      completion: `${displayRegularTasks.filter((task) => task.status === 'completed').length}/${displayRegularTasks.length}`,
      tomorrow: tomorrowTasks.length,
    },
    focusLogs,
    tasks: displayTasks,
    habits: data.habits,
    habitRecords: data.habitRecords,
    habitStreaks,
    journal: data.journals[targetDate]?.lifeLog || '',
    tomorrowTasks,
    username: data.settings?.general?.username || '用户',
    sleep: dedupedSleepRecords.find((record) => record.date === targetDate),
    previousSleep: dedupedSleepRecords.find((record) => record.date === previousDate),
    dietRecords: data.dietRecords || [],
    waterRecord,
    sectionVisibility,
  };
}
