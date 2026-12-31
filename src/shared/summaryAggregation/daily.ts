import type dayjs from 'dayjs';
import type { DBData, DailyWater, DietRecord, FocusLog, Habit, HabitRecord, Task } from '../../types';
import { resolvePositiveWaterGoal } from '../../commands/waterModel';
import { getDailyProjectCollections } from '../../services/projectCollections';
import { isProjectTask } from '../../services/projectRules';
import { resolveTasksForDate } from '../../services/recurringTasks';
import { dedupeSleepRecordsByDate, findWaterRecordForDate } from '../../services/wellnessTrends';
import { DEFAULT_DAILY_SUMMARY_SECTIONS } from '../settings';
import { calculateHabitStreak } from '../../utils/habitSchedule';
import {
  isValidCalendarDate,
  normalizeDayStartHour,
  resolveLogicalDate,
  toLogicalDayMinutes,
} from '../../utils/logicalDate';
import { countMarkdownVisibleChars } from '../../utils/markdownPlainText';
import { sumSafePositive, toSafePositiveNumber } from '../../utils/numberSanitize';
import { isActiveFocusLog, isActiveHabit, isActiveSyncEntity } from '../../utils/syncFilters';
import { isRegularTaskVisibleOnDate } from '../../utils/taskDateVisibility';
import { getDailyQuoteForDate } from './dailyQuote';
import type {
  DailySummaryExportPayload,
  SummaryAggregationOptions,
  SummaryDailyDisplayFocusLog,
} from './types';
import { shiftCalendarDate } from './windowRules';

const MAX_LOCAL_MEDIA_PATH_LENGTH = 4096;
const WINDOWS_DRIVE_PATH_RE = /^[a-zA-Z]:[\\/]/;
const WINDOWS_UNC_PATH_RE = /^\/\/[^/]+\/[^/]+/;
const APP_ASSET_PREFIXES = ['/assets/', '/src/assets/', '/@fs/'] as const;

const safeDecodeSegment = (value: string): string => {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
};

const stripExtendedPrefix = (slashPath: string): string => {
  if (/^\/\/\?\/UNC\//i.test(slashPath)) {
    return `//${slashPath.slice(8)}`;
  }
  const driveMatch = /^\/\/\?\/([a-zA-Z]:(?:\/|$).*)$/.exec(slashPath);
  if (driveMatch) {
    return driveMatch[1]!;
  }
  return slashPath;
};

/**
 * 纯 TS 本地媒体路径规范化（零 window / DOM / Node 依赖，同步剔除 UNC / 超长 / 远程 / 打包静态路径）。
 */
export function normalizeLocalMediaPathPure(source?: string | null): string | null {
  if (typeof source !== 'string') {
    return null;
  }
  const trimmed = source.trim();
  if (!trimmed || trimmed.length > MAX_LOCAL_MEDIA_PATH_LENGTH || trimmed.includes('\0')) {
    return null;
  }
  if (/^(?:https?:|data:|blob:|mailto:|javascript:)/i.test(trimmed)) {
    return null;
  }
  if (APP_ASSET_PREFIXES.some((prefix) => trimmed.startsWith(prefix))) {
    return null;
  }
  if (trimmed.startsWith('\\\\') || trimmed.startsWith('//')) {
    return null;
  }

  let candidate: string | null = null;

  if (WINDOWS_DRIVE_PATH_RE.test(trimmed) || trimmed.startsWith('/')) {
    candidate = stripExtendedPrefix(trimmed.replace(/\\/g, '/'));
  } else if (/^(?:file|lifemanager-file):\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      const host = safeDecodeSegment(parsed.host);
      const pathname = parsed.pathname.split('/').map(safeDecodeSegment).join('/');
      if (host === '__unc__') {
        return null;
      }
      if (/^[a-zA-Z]$/.test(host)) {
        candidate = `${host.toUpperCase()}:${pathname}`;
      } else if (/^[a-zA-Z]:$/.test(host)) {
        candidate = `${host[0]!.toUpperCase()}:${pathname}`;
      } else if (host && parsed.protocol === 'file:' && !/^localhost$/i.test(host)) {
        // file://server/share/... 远程 UNC 主机，直接拒绝
        return null;
      } else if (pathname.startsWith('/') && /^[a-zA-Z]:/.test(pathname.slice(1))) {
        candidate = pathname.slice(1);
      } else {
        candidate = pathname;
      }
      candidate = candidate ? stripExtendedPrefix(candidate.replace(/\\/g, '/')) : null;
    } catch {
      return null;
    }
  }

  if (
    !candidate
    || candidate.length > MAX_LOCAL_MEDIA_PATH_LENGTH
    || candidate.includes('\0')
    || WINDOWS_UNC_PATH_RE.test(candidate)
    || candidate.startsWith('//')
    || APP_ASSET_PREFIXES.some((prefix) => candidate!.startsWith(prefix))
  ) {
    return null;
  }

  return candidate;
}

/**
 * 纯 TS Markdown 图片源提取（跳过围栏代码块与行内代码，支持尖括号与平衡括号文件名）。
 */
export function extractMarkdownImageSourcesPure(markdown?: string | null): string[] {
  if (typeof markdown !== 'string' || !markdown.includes('![')) {
    return [];
  }

  const sources: string[] = [];
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  let fenceChar: '`' | '~' | null = null;
  let fenceLen = 0;

  for (const line of lines) {
    const trimmed = line.trimStart();
    if (fenceChar) {
      let run = 0;
      while (run < trimmed.length && trimmed[run] === fenceChar) {
        run += 1;
      }
      if (run >= fenceLen && trimmed.slice(run).trim().length === 0) {
        fenceChar = null;
        fenceLen = 0;
      }
      continue;
    }

    if (trimmed.startsWith('```') || trimmed.startsWith('~~~')) {
      const ch = trimmed[0] as '`' | '~';
      let run = 0;
      while (run < trimmed.length && trimmed[run] === ch) {
        run += 1;
      }
      if (run >= 3) {
        fenceChar = ch;
        fenceLen = run;
        continue;
      }
    }

    let cursor = 0;
    while (cursor < line.length) {
      const ch = line[cursor]!;
      if (ch === '\\' && cursor + 1 < line.length) {
        cursor += 2;
        continue;
      }
      if (ch === '`') {
        let tickRun = 1;
        while (cursor + tickRun < line.length && line[cursor + tickRun] === '`') {
          tickRun += 1;
        }
        let closeIdx = -1;
        let scan = cursor + tickRun;
        while (scan < line.length) {
          if (line[scan] === '`') {
            let closeRun = 1;
            while (scan + closeRun < line.length && line[scan + closeRun] === '`') {
              closeRun += 1;
            }
            if (closeRun === tickRun) {
              closeIdx = scan;
              break;
            }
            scan += closeRun;
            continue;
          }
          scan += 1;
        }
        cursor = closeIdx >= 0 ? closeIdx + tickRun : cursor + tickRun;
        continue;
      }

      if (ch === '!' && line[cursor + 1] === '[') {
        let altEnd = -1;
        let bracketDepth = 0;
        for (let i = cursor + 1; i < line.length; i += 1) {
          const inner = line[i]!;
          if (inner === '\\' && i + 1 < line.length) {
            i += 1;
            continue;
          }
          if (inner === '[') {
            bracketDepth += 1;
          } else if (inner === ']') {
            bracketDepth -= 1;
            if (bracketDepth === 0) {
              altEnd = i;
              break;
            }
          }
        }
        if (altEnd < 0 || line[altEnd + 1] !== '(') {
          cursor += 2;
          continue;
        }

        let pos = altEnd + 2;
        while (pos < line.length && (line[pos] === ' ' || line[pos] === '\t')) {
          pos += 1;
        }

        let rawSrc = '';
        let nextCursor = cursor + 2;

        if (line[pos] === '<') {
          const angleEnd = line.indexOf('>', pos + 1);
          if (angleEnd > pos) {
            rawSrc = line.slice(pos + 1, angleEnd).trim();
            const closeParen = line.indexOf(')', angleEnd + 1);
            nextCursor = closeParen >= 0 ? closeParen + 1 : angleEnd + 1;
          }
        } else {
          let depth = 0;
          let endPos = pos;
          let titleStart = -1;
          let foundClose = false;
          while (endPos < line.length) {
            const c = line[endPos]!;
            if (c === '\\' && endPos + 1 < line.length) {
              endPos += 2;
              continue;
            }
            if (c === '(') {
              depth += 1;
            } else if (c === ')') {
              if (depth === 0) {
                foundClose = true;
                break;
              }
              depth -= 1;
            } else if ((c === '"' || c === "'") && endPos > pos && /\s/.test(line[endPos - 1]!)) {
              titleStart = endPos;
              break;
            }
            endPos += 1;
          }
          rawSrc = line.slice(pos, endPos).trim();
          if (foundClose) {
            nextCursor = endPos + 1;
          } else if (titleStart >= 0) {
            const closeParen = line.indexOf(')', titleStart + 1);
            nextCursor = closeParen >= 0 ? closeParen + 1 : endPos + 1;
          } else {
            nextCursor = endPos + 1;
          }
        }

        if (rawSrc) {
          sources.push(rawSrc);
        }
        cursor = Math.max(nextCursor, cursor + 2);
        continue;
      }

      cursor += 1;
    }
  }

  return sources;
}

export function extractLocalMediaPathsFromMarkdown(markdown?: string | null): string[] {
  const unique = new Set<string>();
  const result: string[] = [];
  for (const raw of extractMarkdownImageSourcesPure(markdown)) {
    const resolved = normalizeLocalMediaPathPure(raw);
    if (!resolved || unique.has(resolved)) continue;
    unique.add(resolved);
    result.push(resolved);
  }
  return result;
}

export function collectLocalMediaPaths(sources: readonly (string | null | undefined)[]): string[] {
  const unique = new Set<string>();
  const result: string[] = [];
  for (const raw of sources) {
    const resolved = normalizeLocalMediaPathPure(raw);
    if (!resolved || unique.has(resolved)) continue;
    unique.add(resolved);
    result.push(resolved);
  }
  return result;
}

function sortFocusLogsBySessionTime(a: FocusLog, b: FocusLog, dayStartHour = 0): number {
  if (a.date !== b.date) {
    return a.date.localeCompare(b.date);
  }

  return toLogicalDayMinutes(a.startTime, dayStartHour) - toLogicalDayMinutes(b.startTime, dayStartHour);
}

function mergeFocusSessionLogs(logs: FocusLog[], dayStartHour = 0): FocusLog {
  const sorted = [...logs].sort((a, b) => sortFocusLogsBySessionTime(a, b, dayStartHour));
  const first = sorted[0]!;
  const last = sorted[sorted.length - 1]!;

  return {
    ...first,
    endTime: last.endTime,
    duration: sumSafePositive(sorted.map((log) => log.duration)),
  };
}

export function resolveDailySummaryLogicalDate(now: dayjs.Dayjs, dayStartHour = 0): string {
  return resolveLogicalDate(now, dayStartHour).format('YYYY-MM-DD');
}

export function formatDailySummaryDurationText(minutes: number): string {
  const safe = Math.max(0, Math.round(Number.isFinite(minutes) ? minutes : 0));
  if (safe < 60) return `${safe}min`;
  if (safe === 60) return '1h';
  const hours = Math.floor(safe / 60);
  const mins = safe % 60;
  if (mins === 0) return `${hours}h`;
  return `${hours}h ${mins}min`;
}

export function buildDailySummaryDisplayFocusLogs(
  focusLogs: readonly FocusLog[] | null | undefined,
  targetDate: string,
  dayStartHour = 0,
): SummaryDailyDisplayFocusLog[] {
  const safeLogs = Array.isArray(focusLogs) ? focusLogs : [];
  const trimmedDate = typeof targetDate === 'string' ? targetDate.trim() : '';
  if (!isValidCalendarDate(trimmedDate)) {
    return [];
  }

  const activeFocusLogs = safeLogs.filter(
    (log) => Boolean(log) && isActiveFocusLog(log) && toSafePositiveNumber(log.duration) > 0,
  );
  const todayFocusLogs = activeFocusLogs
    .filter((log) => log.date === trimmedDate)
    .sort((a, b) => toLogicalDayMinutes(a.startTime, dayStartHour) - toLogicalDayMinutes(b.startTime, dayStartHour));

  const focusSessionRecordMap = new Map<string, FocusLog>();
  const grouped = new Map<string, FocusLog[]>();

  for (const log of activeFocusLogs) {
    const key = log.sessionId || log.id;
    const existing = grouped.get(key);
    if (existing) {
      existing.push(log);
    } else {
      grouped.set(key, [log]);
    }
  }

  grouped.forEach((logs, key) => {
    focusSessionRecordMap.set(key, mergeFocusSessionLogs(logs, dayStartHour));
  });

  return todayFocusLogs.map((log) => {
    const normalizedTag = typeof log.tag === 'string' ? log.tag.trim() : '';
    const sessionRecord = focusSessionRecordMap.get(log.sessionId || log.id) || log;
    const spansMultiple = sessionRecord.startTime !== log.startTime || sessionRecord.endTime !== log.endTime;

    if (!spansMultiple) {
      return {
        ...log,
        tag: normalizedTag,
      };
    }

    return {
      ...log,
      tag: normalizedTag,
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
  const trimmedDate = typeof targetDate === 'string' ? targetDate.trim() : '';
  if (!isValidCalendarDate(trimmedDate)) {
    return [];
  }

  const startOfWeek: 0 | 1 = (options?.startOfWeek ?? data?.settings?.schedule?.startOfWeek) === 0 ? 0 : 1;
  const tomorrow = shiftCalendarDate(trimmedDate, 1);
  if (!isValidCalendarDate(tomorrow)) {
    return [];
  }

  const safeTasks = Array.isArray(data?.tasks) ? data.tasks : [];
  const safeOccurrences = Array.isArray(data?.taskOccurrences) ? data.taskOccurrences : [];
  const seenIds = new Set<string>();
  const result: Task[] = [];

  const pushUnique = (task: Task) => {
    if (seenIds.has(task.id)) {
      return;
    }
    seenIds.add(task.id);
    result.push(task);
  };

  for (const task of safeTasks) {
    if (
      !task
      || task.deletedAt
      || task.archived
      || isProjectTask(task)
      || task.dateMode === 'recurring'
      || task.status === 'completed'
    ) {
      continue;
    }
    if (isRegularTaskVisibleOnDate(task, tomorrow)) {
      pushUnique(task);
    }
  }

  const recurringForTomorrow = resolveTasksForDate(
    { tasks: safeTasks, taskOccurrences: safeOccurrences, settings: data?.settings },
    tomorrow,
    { startOfWeek },
  );
  for (const task of recurringForTomorrow) {
    if (
      !task
      || task.deletedAt
      || task.archived
      || isProjectTask(task)
      || task.status === 'completed'
    ) {
      continue;
    }
    pushUnique(task);
  }

  return result;
}

export function buildDailySummaryPayload(
  data: DBData,
  targetDate: string,
  opts?: SummaryAggregationOptions,
): DailySummaryExportPayload {
  const resolvedDayStartHour = normalizeDayStartHour(
    opts?.dayStartHour ?? data?.settings?.schedule?.dayStartHour ?? 0,
  );
  const startOfWeek: 0 | 1 = (opts?.startOfWeek ?? data?.settings?.schedule?.startOfWeek) === 0 ? 0 : 1;
  const trimmedDate = typeof targetDate === 'string' ? targetDate.trim() : '';
  const username = data?.settings?.general?.username || '用户';
  const sectionVisibility = {
    ...DEFAULT_DAILY_SUMMARY_SECTIONS,
    ...data?.settings?.dailySummary?.sections,
  };

  const safeTasks: Task[] = Array.isArray(data?.tasks) ? data.tasks : [];
  const safeOccurrences = Array.isArray(data?.taskOccurrences) ? data.taskOccurrences : [];
  const safeFocusLogs: FocusLog[] = Array.isArray(data?.focusLogs) ? data.focusLogs : [];
  const safeHabits: Habit[] = Array.isArray(data?.habits) ? data.habits : [];
  const safeHabitRecords: HabitRecord[] = Array.isArray(data?.habitRecords) ? data.habitRecords : [];
  const safeSleepRecords = Array.isArray(data?.sleepRecords) ? data.sleepRecords : [];
  const safeDietRecords: DietRecord[] = Array.isArray(data?.dietRecords) ? data.dietRecords : [];
  const safeWaterRecords: DailyWater[] = Array.isArray(data?.waterRecords) ? data.waterRecords : [];
  const safeJournals = data?.journals && typeof data.journals === 'object' ? data.journals : {};

  if (!isValidCalendarDate(trimmedDate)) {
    return {
      date: trimmedDate,
      stats: {
        focus: '0min',
        words: 0,
        completion: '0/0',
        tomorrow: 0,
      },
      focusLogs: [],
      tasks: [],
      habits: safeHabits,
      habitRecords: safeHabitRecords,
      habitStreaks: {},
      journal: opts?.overrides?.journalLifeLog ?? '',
      tomorrowTasks: [],
      username,
      sleep: undefined,
      previousSleep: undefined,
      dietRecords: [],
      waterRecord: undefined,
      sectionVisibility,
      dayStartHour: resolvedDayStartHour,
      dailyQuote: getDailyQuoteForDate(trimmedDate),
      mediaPaths: [],
    };
  }

  const safeSnapshot = {
    tasks: safeTasks,
    taskOccurrences: safeOccurrences,
    settings: data?.settings,
  };

  const displayRegularTasks = [
    ...safeTasks.filter(
      (task) =>
        Boolean(task)
        && task.dateMode !== 'recurring'
        && (task.status as string) !== 'skipped'
        && isRegularTaskVisibleOnDate(task, trimmedDate),
    ),
    ...resolveTasksForDate(safeSnapshot, trimmedDate, { startOfWeek })
      .filter((task) => (task.status as string) !== 'skipped'),
  ];
  const displayProjects = getDailyProjectCollections(safeTasks, trimmedDate, resolvedDayStartHour);
  const displayTasks = [...displayRegularTasks, ...displayProjects];
  const tomorrowTasks = getTomorrowPlanTasks(safeSnapshot, trimmedDate, { startOfWeek });

  const dedupedSleepRecords = dedupeSleepRecordsByDate(
    safeSleepRecords.filter((record) => Boolean(record) && isActiveSyncEntity(record)),
  );
  const previousDate = shiftCalendarDate(trimmedDate, -1);

  const habitStreaks: Record<string, number> = {};
  safeHabits.filter((habit) => Boolean(habit) && isActiveHabit(habit)).forEach((habit) => {
    habitStreaks[habit.id] = calculateHabitStreak(habit, safeHabitRecords, trimmedDate, resolvedDayStartHour);
  });

  const activeTodayFocusLogs = safeFocusLogs.filter(
    (log) => Boolean(log) && log.date === trimmedDate && isActiveFocusLog(log) && toSafePositiveNumber(log.duration) > 0,
  );
  const totalFocusTime = sumSafePositive(activeTodayFocusLogs.map((cur) => cur.duration));
  const focusLogs = buildDailySummaryDisplayFocusLogs(safeFocusLogs, trimmedDate, resolvedDayStartHour);

  const journalEntry = Object.prototype.hasOwnProperty.call(safeJournals, trimmedDate)
    ? safeJournals[trimmedDate]
    : undefined;
  const journal = opts?.overrides?.journalLifeLog !== undefined
    ? opts.overrides.journalLifeLog
    : (typeof journalEntry?.lifeLog === 'string' ? journalEntry.lifeLog : '');

  // DC-09：用 resolvePositiveWaterGoal 补齐缺失或 <= 0 的饮水目标，避免真实饮水被误显为「未记录」
  const rawWaterRecord = findWaterRecordForDate(safeWaterRecords, trimmedDate);
  const resolvedWaterRecord: DailyWater | undefined = rawWaterRecord
    ? {
        ...rawWaterRecord,
        goal: resolvePositiveWaterGoal(rawWaterRecord.goal, data?.settings?.diet?.dailyWaterGoal),
      }
    : undefined;

  const todayDietRecords: DietRecord[] = safeDietRecords
    .filter((record) => Boolean(record) && isActiveSyncEntity(record) && record.date === trimmedDate)
    .map((record) => ({
      ...record,
      name: typeof record.name === 'string' ? record.name : '',
    }));

  const mediaPaths = collectLocalMediaPaths([
    ...todayDietRecords.map((record) => record.image),
    ...extractMarkdownImageSourcesPure(journal),
  ]);

  return {
    date: trimmedDate,
    stats: {
      focus: formatDailySummaryDurationText(totalFocusTime),
      words: countMarkdownVisibleChars(journal),
      completion: `${displayRegularTasks.filter((task) => task.status === 'completed').length}/${displayRegularTasks.length}`,
      tomorrow: tomorrowTasks.length,
    },
    focusLogs,
    tasks: displayTasks,
    habits: safeHabits,
    habitRecords: safeHabitRecords,
    habitStreaks,
    journal,
    tomorrowTasks,
    username,
    sleep: dedupedSleepRecords.find((record) => record.date === trimmedDate),
    previousSleep: dedupedSleepRecords.find((record) => record.date === previousDate),
    dietRecords: todayDietRecords,
    waterRecord: resolvedWaterRecord,
    sectionVisibility,
    dayStartHour: resolvedDayStartHour,
    dailyQuote: getDailyQuoteForDate(trimmedDate),
    mediaPaths,
  };
}
