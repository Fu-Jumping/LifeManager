import dayjs from 'dayjs';

import type { DBData, FocusLog } from '../types';
import { getDailyProjectCollections } from '../services/projectCollections';
import { resolveTasksForDate } from '../services/recurringTasks';
import { isActiveFocusLog, isActiveSyncEntity } from './syncFilters';
import { resolveLogicalDate } from './logicalDate';
import { isRegularTaskVisibleOnDate } from './taskDateVisibility';
import { formatDuration } from './timeUtils';
import { DEFAULT_DAILY_SUMMARY_SECTIONS } from '../shared/settings';

function sortFocusLogsBySessionTime(a: FocusLog, b: FocusLog) {
  if (a.date !== b.date) {
    return a.date.localeCompare(b.date);
  }

  return a.startTime.localeCompare(b.startTime);
}

function mergeFocusSessionLogs(logs: FocusLog[]): FocusLog {
  const sorted = [...logs].sort(sortFocusLogsBySessionTime);
  const first = sorted[0];
  const last = sorted[sorted.length - 1];

  return {
    ...first,
    endTime: last.endTime,
    duration: sorted.reduce((sum, log) => sum + log.duration, 0),
  };
}

export function resolveDailySummaryLogicalDate(now: dayjs.Dayjs, dayStartHour = 0) {
  return resolveLogicalDate(now, dayStartHour).format('YYYY-MM-DD');
}

export function formatDailySummaryDurationText(minutes: number) {
  const duration = formatDuration(minutes);
  return duration.unit === 'h' ? `${duration.value}h` : `${duration.value}min`;
}

export function buildDailySummaryDisplayFocusLogs(focusLogs: FocusLog[], targetDate: string): FocusLog[] {
  const activeFocusLogs = focusLogs.filter(isActiveFocusLog);
  const todayFocusLogs = activeFocusLogs
    .filter((log) => log.date === targetDate)
    .sort((a, b) => a.startTime.localeCompare(b.startTime));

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
    focusSessionRecordMap.set(key, mergeFocusSessionLogs(logs));
  });

  return todayFocusLogs.map((log) => {
    const sessionRecord = focusSessionRecordMap.get(log.sessionId || log.id) || log;

    return {
      ...log,
      startTime: sessionRecord.startTime,
      endTime: sessionRecord.endTime,
    };
  });
}

export function buildDailySummaryExportData(data: DBData, targetDate: string) {
  const displayRegularTasks = [
    ...data.tasks.filter(
      (task) =>
        task.dateMode !== 'recurring'
        && isRegularTaskVisibleOnDate(task, targetDate),
    ),
    ...resolveTasksForDate(data, targetDate),
  ];
  const displayProjects = getDailyProjectCollections(data.tasks, targetDate);
  const displayTasks = [...displayRegularTasks, ...displayProjects];
  const tomorrow = dayjs(targetDate).add(1, 'day').format('YYYY-MM-DD');
  const tomorrowTasks = [
    ...data.tasks.filter((task) => {
      if (task.deletedAt || task.dateMode === 'recurring') return false;
      return task.planDate === tomorrow;
    }),
    ...resolveTasksForDate(data, tomorrow),
  ];

  const activeTodayFocusLogs = data.focusLogs.filter((log) => log.date === targetDate && isActiveFocusLog(log));
  const totalFocusTime = activeTodayFocusLogs.reduce((acc, cur) => acc + cur.duration, 0);
  const focusLogs = buildDailySummaryDisplayFocusLogs(data.focusLogs, targetDate);
  const sectionVisibility = {
    ...DEFAULT_DAILY_SUMMARY_SECTIONS,
    ...data.settings?.dailySummary?.sections,
  };

  return {
    date: targetDate,
    stats: {
      focus: formatDailySummaryDurationText(totalFocusTime),
      words: data.journals[targetDate]?.lifeLog?.length || 0,
      completion: `${displayRegularTasks.filter((task) => task.status === 'completed').length}/${displayRegularTasks.length}`,
      tomorrow: tomorrowTasks.length,
    },
    focusLogs,
    tasks: displayTasks,
    habits: data.habits,
    habitRecords: data.habitRecords,
    journal: data.journals[targetDate]?.lifeLog || '',
    tomorrowTasks,
    username: data.settings?.general?.username || '用户',
    sleep: data.sleepRecords?.find((record) => record.date === targetDate && isActiveSyncEntity(record)),
    dietRecords: data.dietRecords || [],
    waterRecord: data.waterRecords?.find((record) => record.date === targetDate && isActiveSyncEntity(record)),
    sectionVisibility,
  };
}
