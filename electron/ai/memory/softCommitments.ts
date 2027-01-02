import type {
  DBData,
  DailyJournal,
  DailyWater,
  FocusLog,
  Habit,
  HabitRecord,
  SleepRecord,
  Task,
} from '../../../src/types';
import type {
  SoftCommitmentFollowUpState,
  SoftCommitmentSummary,
} from '../../../src/types/aiMemory';
import {
  formatLocalDateFromIso,
  formatLogicalDate,
  isValidCalendarDate,
} from '../../../src/utils/logicalDate';
import type {
  AgentMemoryRepository,
  MemoryItemWithProvenance,
} from '../../storage/agentMemoryRepository';
import {
  containsSensitiveCredential,
  escapeMemoryPromptControlTags,
} from './memoryGuards';

export const MAX_ACTIVE_SOFT_COMMITMENTS = 3;

const SOFT_COMMITMENT_DOMAIN = 'soft_commitment';
const SEARCH_POOL_LIMIT = 20;
const RECENT_LOOKBACK_DAYS = 2;
const DUE_SOON_HORIZON_DAYS = 2;
const GENTLE_NUDGE_IDLE_DAYS = 3;
const MS_PER_DAY = 86_400_000;
const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

const STOP_PHRASES = [
  '每天',
  '每日',
  '每周',
  '这周',
  '本周',
  '最近',
  '尽量',
  '试着',
  '争取',
  '希望',
  '准备',
  '坚持',
  '保持',
  '完成',
  '一下',
  '温和',
  '承诺',
  '记得',
  '慢慢',
  '不要',
  '开始',
  '可以',
  '能够',
  '习惯',
] as const;

const SLEEP_DOMAIN_PATTERN =
  /(?:睡眠|早睡|早点睡|按时睡|入睡|作息|睡觉|睡前|熬夜|起床|\bsleep\b|\bbedtime\b|\bwake\b|(?:晚上?|夜间|2[0-3]:\d{2}|2[0-3]\s*点).{0,12}(?:休息|躺下))/iu;
const WATER_DOMAIN_PATTERN = /(?:喝.{0,6}水|饮水|补水|饮水量|毫升|\d\s*ml\b|\bml\b|\bwater\b)/iu;
const FOCUS_DOMAIN_PATTERN = /(?:专注|番茄钟|心流|\bfocus\b|\bpomodoro\b)/iu;
const HABIT_DOMAIN_PATTERN = /(?:打卡|习惯|\bhabit\b)/iu;
const JOURNAL_DOMAIN_PATTERN = /(?:日记|随笔|复盘日记|写几句|\bjournal\b|\bdiary\b)/iu;
const NEGATION_PREFIX_PATTERN = /(?:没|没有|未|忘了|忘记|还没|没能|没来得及)/u;

const STATUS_DISPLAY_LABELS: Record<SoftCommitmentFollowUpState, string> = {
  recently_met: '近期已达成',
  due_soon: '临近窗口',
  gentle_nudge: '温和轻提醒',
  active: '温和进行中',
};

const parseIsoMs = (value: string | null | undefined): number | null => {
  if (typeof value !== 'string' || value.trim().length === 0) {
    return null;
  }
  const trimmed = value.trim();
  if (ISO_DATE_PATTERN.test(trimmed)) {
    if (!isValidCalendarDate(trimmed)) {
      return null;
    }
    const [year, month, day] = trimmed.split('-').map(Number);
    // AI-05：纯日期 validTo 按本地当天 23:59:59.999 解析，避免 UTC 偏移导致次日早上才过期。
    return new Date(year, month - 1, day, 23, 59, 59, 999).getTime();
  }
  const parsed = Date.parse(trimmed);
  return Number.isFinite(parsed) ? parsed : null;
};

const extractIsoDate = (
  value: string | null | undefined,
  dayStartHour?: number,
): string | null => {
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  if (!trimmed) {
    return null;
  }
  const formatted = formatLocalDateFromIso(trimmed, dayStartHour);
  return formatted || null;
};

const resolveTodayIsoDate = (nowIso?: string, dayStartHour?: number): string => {
  const fromArg = extractIsoDate(nowIso, dayStartHour);
  if (fromArg) {
    return fromArg;
  }
  return formatLogicalDate(undefined, dayStartHour);
};

const diffCalendarDays = (fromDate: string, toDate: string): number => {
  const [y1, m1, d1] = fromDate.split('-').map(Number);
  const [y2, m2, d2] = toDate.split('-').map(Number);
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / MS_PER_DAY);
};

const addCalendarDays = (isoDate: string, deltaDays: number): string => {
  const [year, month, day] = isoDate.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day + deltaDays)).toISOString().slice(0, 10);
};

const stripStopPhrases = (text: string): string => {
  let cleaned = text.toLowerCase();
  for (const stop of STOP_PHRASES) {
    cleaned = cleaned.split(stop).join(' ');
  }
  return cleaned;
};

const extractMatchTokens = (text: string): Set<string> => {
  const tokens = new Set<string>();
  const cleaned = stripStopPhrases(text);

  const asciiMatches = cleaned.match(/[a-z0-9]{2,}/g) ?? [];
  for (const token of asciiMatches) {
    tokens.add(token);
  }

  const cjkRuns = cleaned.match(/[\u3400-\u9fff]+/g) ?? [];
  for (const run of cjkRuns) {
    if (run.length >= 2) {
      if (run.length <= 6) {
        tokens.add(run);
      }
      for (let i = 0; i < run.length - 1; i += 1) {
        tokens.add(run.slice(i, i + 2));
      }
    }
  }

  return tokens;
};

const buildCommitmentTokens = (item: MemoryItemWithProvenance): Set<string> => {
  const combined = [item.title, item.content, ...item.tags].join(' ');
  return extractMatchTokens(combined);
};

const hasTokenOverlap = (
  commitmentTokens: ReadonlySet<string>,
  candidateText: string | null | undefined,
): boolean => {
  if (!candidateText || commitmentTokens.size === 0) {
    return false;
  }
  const candidateTokens = extractMatchTokens(candidateText);
  if (candidateTokens.size === 0) {
    return false;
  }

  let matchCount = 0;
  for (const token of commitmentTokens) {
    if (candidateTokens.has(token)) {
      matchCount += 1;
      if (token.length >= 3 || /^[a-z0-9]{2,}$/.test(token)) {
        return true;
      }
    }
  }

  if (matchCount >= 2) {
    return true;
  }

  if (matchCount === 1) {
    // 单条精确短词匹配（如“早起”“高数”“跑步”“英语”）也允许命中
    for (const token of commitmentTokens) {
      if (candidateTokens.has(token) && candidateText.toLowerCase().includes(token)) {
        return true;
      }
    }
  }

  return false;
};

const sanitizeInlinePromptTitle = (raw: string): string =>
  escapeMemoryPromptControlTags(raw.replace(/[\r\n]+/g, ' ').trim());

const hasAffirmativeClauseOverlap = (
  commitmentTokens: ReadonlySet<string>,
  text: string,
): boolean => {
  const clauses = text
    .split(/[。\n！？!?;；，,]+|(?:不过|但是|然而|只是)/u)
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
  for (const clause of clauses) {
    if (!hasTokenOverlap(commitmentTokens, clause)) {
      continue;
    }
    const lowerClause = clause.toLowerCase();
    let foundUnnegatedToken = false;
    for (const token of commitmentTokens) {
      let searchFrom = 0;
      while (searchFrom < lowerClause.length) {
        const idx = lowerClause.indexOf(token.toLowerCase(), searchFrom);
        if (idx < 0) {
          break;
        }
        const winStart = Math.max(0, idx - 8);
        const winEnd = Math.min(clause.length, idx + token.length + 4);
        const localWindow = clause.slice(winStart, winEnd);
        if (!NEGATION_PREFIX_PATTERN.test(localWindow)) {
          foundUnnegatedToken = true;
          break;
        }
        searchFrom = idx + token.length;
      }
      if (foundUnnegatedToken) {
        return true;
      }
    }
  }
  return false;
};

const isWithinRecentWindow = (
  recordDate: string | null | undefined,
  todayDate: string,
  validFromDate: string | null,
  dayStartHour?: number,
): boolean => {
  const normalizedDate = extractIsoDate(recordDate, dayStartHour);
  if (!normalizedDate) {
    return false;
  }
  if (normalizedDate > todayDate) {
    return false;
  }
  if (validFromDate && validFromDate > todayDate) {
    return false;
  }
  const oldestAllowed = addCalendarDays(todayDate, -RECENT_LOOKBACK_DAYS);
  const floorDate = validFromDate && validFromDate > oldestAllowed
    ? validFromDate
    : oldestAllowed;
  return normalizedDate >= floorDate;
};

const toEveningAdjustedMinutes = (clockTime: string): number | null => {
  if (typeof clockTime !== 'string') {
    return null;
  }
  const match = /^(\d{1,2}):(\d{2})$/.exec(clockTime.trim());
  if (!match) {
    return null;
  }
  const hour = Number.parseInt(match[1], 10);
  const minute = Number.parseInt(match[2], 10);
  if (!Number.isInteger(hour) || !Number.isInteger(minute) || hour < 0 || hour > 23 || minute < 0 || minute > 59) {
    return null;
  }
  const total = hour * 60 + minute;
  return hour < 12 ? total + 24 * 60 : total;
};

const extractLocalClauseForMatch = (text: string, matchIndex: number, matchLength: number): string => {
  const delimiters = /[，,。！？!?;；\n]/;
  let start = matchIndex;
  while (start > 0 && !delimiters.test(text[start - 1]!)) {
    start -= 1;
  }
  let end = matchIndex + matchLength;
  while (end < text.length && !delimiters.test(text[end]!)) {
    end += 1;
  }
  return text.slice(start, end);
};

const normalizeEveningHour = (hour: number, localClause: string, fullText: string): number => {
  // AI-05 / AI-094：夜间/睡前语境下的 7..11 点转为 19..23 点，12 点归零为午夜 24:00。
  // 优先在命中时间所在的当前分句内判断早晚线索，避免同句中「早上 7 点起床」误伤「晚上 11 点前入睡」。
  const morningRe = /(?:早上|早晨|清晨|上午|凌晨|半夜)/u;
  const eveningRe = /(?:晚上?|夜间?|晚间?|睡前|傍晚|入睡|睡觉|早睡|躺下|放下手机)/u;
  const hasExplicitMorning = morningRe.test(localClause);
  const hasEveningContext = eveningRe.test(localClause) || (!hasExplicitMorning && eveningRe.test(fullText));
  if (!hasExplicitMorning && hasEveningContext && hour === 12) {
    return 0;
  }
  if (!hasExplicitMorning && hasEveningContext && hour >= 7 && hour <= 11) {
    return hour + 12;
  }
  return hour;
};

const extractWakeTimeTargetMinutes = (text: string): number | null => {
  const colonMatch = text.match(
    /(\d{1,2})[:：](\d{2})\s*(?:(?:前|之前|以前)\s*)?(?:起床|早起|起(?:床|来)|醒(?:来)?)/u,
  ) ?? text.match(
    /(?:早起|起床)\s*(?:时间|目标)?\s*(?:在|于|到)?\s*(\d{1,2})[:：](\d{2})/u,
  );
  if (colonMatch) {
    const hour = Number.parseInt(colonMatch[1]!, 10);
    const minute = Number.parseInt(colonMatch[2]!, 10);
    if (hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59) {
      return hour * 60 + minute;
    }
  }
  const cnMatch = text.match(
    /(\d{1,2})\s*点\s*(半|[0-5]\d)?\s*(?:(?:前|之前|以前)\s*)?(?:起床|早起|起(?:床|来)|醒(?:来)?)/u,
  ) ?? text.match(
    /(?:早起|起床)\s*(?:时间|目标)?\s*(?:在|于|到)?\s*(\d{1,2})\s*点\s*(半|[0-5]\d)?/u,
  );
  if (cnMatch) {
    const hour = Number.parseInt(cnMatch[1]!, 10);
    const minute = cnMatch[2] === '半'
      ? 30
      : cnMatch[2]
        ? Number.parseInt(cnMatch[2], 10)
        : 0;
    if (hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59) {
      return hour * 60 + minute;
    }
  }
  return null;
};

const toMorningMinutesOfDay = (clockTime: string): number | null => {
  if (typeof clockTime !== 'string') {
    return null;
  }
  const match = /^(\d{1,2}):(\d{2})$/.exec(clockTime.trim());
  if (!match) {
    return null;
  }
  const hour = Number.parseInt(match[1]!, 10);
  const minute = Number.parseInt(match[2]!, 10);
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) {
    return null;
  }
  return hour * 60 + minute;
};

const extractBedtimeTargetMinutes = (text: string): number | null => {
  const explicitColonMatch = text.match(
    /(\d{1,2})[:：](\d{2})\s*(?:(?:前|之前|以前)(?!\s*(?:起床|早起|起|醒))\s*(?:入睡|睡觉|睡|躺下|放下手机)?|(?:入睡|睡觉|睡|躺下|放下手机))/u,
  );
  const bareColonMatch = explicitColonMatch
    ? null
    : text.match(/(\d{1,2})[:：](\d{2})(?!\s*(?:前|之前|以前)?\s*(?:起床|早起|起|醒))/u);
  const colonMatch = explicitColonMatch ?? bareColonMatch;
  if (colonMatch) {
    const rawHour = Number.parseInt(colonMatch[1]!, 10);
    const rawMinute = Number.parseInt(colonMatch[2]!, 10);
    if (rawHour >= 0 && rawHour <= 23 && rawMinute >= 0 && rawMinute <= 59) {
      const localClause = extractLocalClauseForMatch(text, colonMatch.index ?? 0, colonMatch[0].length);
      const hour = normalizeEveningHour(rawHour, localClause, text);
      const normalizedClock = `${String(hour).padStart(2, '0')}:${String(rawMinute).padStart(2, '0')}`;
      const minutes = toEveningAdjustedMinutes(normalizedClock);
      if (minutes !== null) {
        return minutes;
      }
    }
  }

  const cnMatch = text.match(
    /(\d{1,2})\s*点\s*(半|[0-5]\d)?\s*(?:(?:前|之前|以前)(?!\s*(?:起床|早起|起|醒))(?:\s*(?:入睡|睡觉|睡|躺下|放下手机))?|(?:入睡|睡觉|睡|躺下|放下手机))/u,
  );
  if (cnMatch) {
    const rawHour = Number.parseInt(cnMatch[1]!, 10);
    const minute = cnMatch[2] === '半'
      ? 30
      : cnMatch[2]
        ? Number.parseInt(cnMatch[2], 10)
        : 0;
    if (rawHour >= 0 && rawHour <= 23) {
      const localClause = extractLocalClauseForMatch(text, cnMatch.index ?? 0, cnMatch[0].length);
      const hour = normalizeEveningHour(rawHour, localClause, text);
      const normalizedClock = `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
      return toEveningAdjustedMinutes(normalizedClock);
    }
  }

  return null;
};

const extractSleepDurationTargetMinutes = (text: string): number | null => {
  const match = text.match(/(\d+(?:\.\d+)?)\s*(?:小时|h\b)/iu);
  if (!match) {
    return null;
  }
  const hours = Number.parseFloat(match[1]);
  return Number.isFinite(hours) && hours > 0 ? Math.round(hours * 60) : null;
};

const extractWaterTargetMl = (text: string): number | null => {
  const match = text.match(/(\d{3,4})\s*(?:ml|毫升)/iu);
  if (!match) {
    return null;
  }
  const ml = Number.parseInt(match[1], 10);
  return Number.isFinite(ml) && ml > 0 ? ml : null;
};

interface DbInspectionOutcome {
  recentlyMetHint: string | null;
  dueSoonFromTask: boolean;
}

const inspectDbDataForCommitment = (
  item: MemoryItemWithProvenance,
  dbData: DBData | undefined,
  todayDate: string,
  dayStartHour?: number,
): DbInspectionOutcome => {
  if (!dbData) {
    return { recentlyMetHint: null, dueSoonFromTask: false };
  }

  const combinedText = `${item.title} ${item.content} ${item.tags.join(' ')}`;
  const validFromDate = extractIsoDate(item.validFrom, dayStartHour);
  const commitmentTokens = buildCommitmentTokens(item);

  let dueSoonFromTask = false;
  const tasks: readonly Task[] = Array.isArray(dbData.tasks) ? dbData.tasks : [];
  const taskById = new Map<string, Task>();
  for (const task of tasks) {
    if (task && !task.deletedAt) {
      taskById.set(task.id, task);
    }
  }

  for (const task of tasks) {
    if (!task || task.deletedAt || task.archived) {
      continue;
    }
    const taskText = `${task.title} ${task.description ?? ''}`;
    if (!hasTokenOverlap(commitmentTokens, taskText)) {
      continue;
    }

    if (task.status === 'completed') {
      const completedDate =
        extractIsoDate(task.updatedAt, dayStartHour)
        ?? extractIsoDate(task.planDate, dayStartHour)
        ?? extractIsoDate(task.startDate, dayStartHour);
      if (isWithinRecentWindow(completedDate, todayDate, validFromDate, dayStartHour)) {
        return {
          recentlyMetHint: `最近已完成关联任务「${sanitizeInlinePromptTitle(task.title)}」，按自己的节奏继续保持就好。`,
          dueSoonFromTask: false,
        };
      }
    } else {
      const targetDate = extractIsoDate(task.endDate, dayStartHour) ?? extractIsoDate(task.planDate, dayStartHour);
      if (targetDate) {
        const delta = diffCalendarDays(todayDate, targetDate);
        if (delta >= 0 && delta <= DUE_SOON_HORIZON_DAYS) {
          dueSoonFromTask = true;
        }
      }
    }
  }

  const habits: readonly Habit[] = Array.isArray(dbData.habits) ? dbData.habits : [];
  const habitById = new Map<string, Habit>();
  for (const habit of habits) {
    if (habit && !habit.deletedAt && !habit.archived) {
      habitById.set(habit.id, habit);
    }
  }

  const habitRecords: readonly HabitRecord[] = Array.isArray(dbData.habitRecords)
    ? dbData.habitRecords
    : [];
  for (const record of habitRecords) {
    if (!record || record.deletedAt || !record.completed) {
      continue;
    }
    if (!isWithinRecentWindow(record.date, todayDate, validFromDate, dayStartHour)) {
      continue;
    }
    const habit = habitById.get(record.habitId);
    if (!habit) {
      continue;
    }
    const matchesHabit = hasTokenOverlap(commitmentTokens, `${habit.title} ${record.note ?? ''}`);
    if (matchesHabit) {
      return {
        recentlyMetHint: `最近已有「${sanitizeInlinePromptTitle(habit.title)}」打卡记录，稳稳维持现在这份轻盈的节奏就好。`,
        dueSoonFromTask,
      };
    }
  }

  const focusLogs: readonly FocusLog[] = Array.isArray(dbData.focusLogs) ? dbData.focusLogs : [];
  for (const log of focusLogs) {
    if (!log || log.deletedAt || !(log.duration > 0)) {
      continue;
    }
    if (!isWithinRecentWindow(log.date, todayDate, validFromDate, dayStartHour)) {
      continue;
    }
    const linkedTaskTitle = log.taskId ? taskById.get(log.taskId)?.title : '';
    const logText = `${log.tag ?? ''} ${log.content ?? ''} ${linkedTaskTitle ?? ''}`;
    const matchesTopic = hasTokenOverlap(commitmentTokens, logText);
    const matchesGenericFocus = FOCUS_DOMAIN_PATTERN.test(combinedText) && log.duration >= 15;
    if (matchesTopic || matchesGenericFocus) {
      return {
        recentlyMetHint: `最近完成了 ${log.duration} 分钟专注，已经有很棒的起步啦。`,
        dueSoonFromTask,
      };
    }
  }

  if (SLEEP_DOMAIN_PATTERN.test(combinedText)) {
    const sleepRecords: readonly SleepRecord[] = Array.isArray(dbData.sleepRecords)
      ? dbData.sleepRecords
      : [];
    const bedtimeTarget = extractBedtimeTargetMinutes(combinedText);
    const wakeTarget = extractWakeTimeTargetMinutes(combinedText);
    const durationTarget = extractSleepDurationTargetMinutes(combinedText);

    for (const sleep of sleepRecords) {
      if (!sleep || sleep.deletedAt) {
        continue;
      }
      if (!isWithinRecentWindow(sleep.date, todayDate, validFromDate, dayStartHour)) {
        continue;
      }

      if (bedtimeTarget !== null) {
        const actualBedtime = toEveningAdjustedMinutes(sleep.bedTime);
        if (actualBedtime !== null && actualBedtime <= bedtimeTarget) {
          return {
            recentlyMetHint: `最近在 ${sleep.bedTime} 入睡，已经照顾好自己的休息节奏啦。`,
            dueSoonFromTask,
          };
        }
        continue;
      }

      if (wakeTarget !== null) {
        const actualWake = toMorningMinutesOfDay(sleep.wakeTime);
        if (actualWake !== null && actualWake <= wakeTarget) {
          return {
            recentlyMetHint: `最近在 ${sleep.wakeTime} 起床，早起节奏保持得很稳。`,
            dueSoonFromTask,
          };
        }
        continue;
      }

      if (durationTarget !== null) {
        if (sleep.duration >= durationTarget) {
          return {
            recentlyMetHint: '最近睡眠时长达到目标，继续温柔照顾自己的精力和作息。',
            dueSoonFromTask,
          };
        }
        continue;
      }

      if (/(?:早起|起床)/u.test(combinedText)) {
        continue;
      }

      if (sleep.quality >= 3 || sleep.duration >= 360) {
        return {
          recentlyMetHint: '最近有不错的休息记录，继续把休息放在温和优先的位置就好。',
          dueSoonFromTask,
        };
      }
    }
  }

  if (WATER_DOMAIN_PATTERN.test(combinedText)) {
    const waterRecords: readonly DailyWater[] = Array.isArray(dbData.waterRecords)
      ? dbData.waterRecords
      : [];
    const targetMl = extractWaterTargetMl(combinedText);
    for (const water of waterRecords) {
      if (!water || water.deletedAt) {
        continue;
      }
      if (!isWithinRecentWindow(water.date, todayDate, validFromDate, dayStartHour)) {
        continue;
      }
      const threshold = targetMl ?? (water.goal > 0 ? water.goal : 1500);
      if (water.amount >= threshold) {
        return {
          recentlyMetHint: `最近饮水达到 ${water.amount}ml，照顾身体的小习惯做得很好。`,
          dueSoonFromTask,
        };
      }
    }
  }

  const journals: Record<string, DailyJournal> = dbData.journals && typeof dbData.journals === 'object'
    ? dbData.journals
    : {};
  const isJournalCommitment = JOURNAL_DOMAIN_PATTERN.test(combinedText);
  for (const [dateKey, entry] of Object.entries(journals)) {
    if (!entry || typeof entry.lifeLog !== 'string' || entry.lifeLog.trim().length === 0) {
      continue;
    }
    const entryDate = extractIsoDate(entry.date, dayStartHour) ?? extractIsoDate(dateKey, dayStartHour);
    if (!isWithinRecentWindow(entryDate, todayDate, validFromDate, dayStartHour)) {
      continue;
    }
    if (isJournalCommitment) {
      return {
        recentlyMetHint: '最近留下了日记记录，随手写几句就已经很有价值啦。',
        dueSoonFromTask,
      };
    }
    if (hasAffirmativeClauseOverlap(commitmentTokens, entry.lifeLog)) {
      return {
        recentlyMetHint: '最近在日记里记录了相关进展，按自己舒服的步调继续就好。',
        dueSoonFromTask,
      };
    }
  }

  return { recentlyMetHint: null, dueSoonFromTask };
};

const isCommitmentStillValid = (
  item: MemoryItemWithProvenance,
  nowMs: number,
  logicalToday: string,
): boolean => {
  if (!item.validTo) {
    return true;
  }
  const trimmed = item.validTo.trim();
  if (!trimmed) {
    return true;
  }
  if (ISO_DATE_PATTERN.test(trimmed)) {
    if (!isValidCalendarDate(trimmed)) {
      return true;
    }
    return logicalToday <= trimmed;
  }
  const validToMs = Date.parse(trimmed);
  return Number.isFinite(validToMs) ? validToMs >= nowMs : true;
};

const getRecencySortKey = (item: MemoryItemWithProvenance): string =>
  item.lastConfirmedAt || item.validFrom || item.createdAt || '';

const sortCommitmentsByRecencyAndValidity = (
  items: readonly MemoryItemWithProvenance[],
  nowMs: number,
  logicalToday: string,
): MemoryItemWithProvenance[] =>
  [...items].sort((left, right) => {
    const leftValid = isCommitmentStillValid(left, nowMs, logicalToday);
    const rightValid = isCommitmentStillValid(right, nowMs, logicalToday);
    if (leftValid !== rightValid) {
      return rightValid ? 1 : -1;
    }

    const recencyCmp = getRecencySortKey(right).localeCompare(getRecencySortKey(left));
    if (recencyCmp !== 0) {
      return recencyCmp;
    }

    const validFromCmp = right.validFrom.localeCompare(left.validFrom);
    if (validFromCmp !== 0) {
      return validFromCmp;
    }

    return right.createdAt.localeCompare(left.createdAt);
  });

const determineFollowUpStatus = (
  item: MemoryItemWithProvenance,
  dbData: DBData | undefined,
  todayDate: string,
  dayStartHour?: number,
): { statusLabel: SoftCommitmentFollowUpState; followUpHint: string; dueDate: string | null } => {
  const inspection = inspectDbDataForCommitment(item, dbData, todayDate, dayStartHour);
  const dueDate = extractIsoDate(item.validTo, dayStartHour);

  if (inspection.recentlyMetHint) {
    return {
      statusLabel: 'recently_met',
      followUpHint: inspection.recentlyMetHint,
      dueDate,
    };
  }

  const daysUntilDue = dueDate ? diffCalendarDays(todayDate, dueDate) : null;
  if ((daysUntilDue !== null && daysUntilDue >= 0 && daysUntilDue <= DUE_SOON_HORIZON_DAYS) || inspection.dueSoonFromTask) {
    return {
      statusLabel: 'due_soon',
      followUpHint: dueDate
        ? `设定的参考窗口（至 ${dueDate}）临近啦，挑最轻松的一小步先动起来就好，不需要追求一次做完。`
        : '设定的参考时间临近啦，挑最轻松的一小步先动起来就好，不需要追求一次做完。',
      dueDate,
    };
  }

  const validFromDate =
    extractIsoDate(item.validFrom, dayStartHour) ?? extractIsoDate(item.createdAt, dayStartHour);
  const ageDays = validFromDate ? diffCalendarDays(validFromDate, todayDate) : 0;
  const isPastValidTo = daysUntilDue !== null && daysUntilDue < 0;

  if (isPastValidTo || ageDays >= GENTLE_NUDGE_IDLE_DAYS) {
    return {
      statusLabel: 'gentle_nudge',
      followUpHint: '这几天先顾别的也没关系，随时可以从最小、最不费力的一步重新接上；如果近况变了，也可以随时调整或放下这项约定。',
      dueDate,
    };
  }

  return {
    statusLabel: 'active',
    followUpHint: '正在温和跟进中，按当下最舒服的节奏慢慢推进就好。',
    dueDate,
  };
};

/**
 * 读取最多 3 条活跃软承诺，并结合近期行为日志生成非惩罚性跟进状态与温和提示。
 */
export const listSoftCommitmentSummaries = (input: {
  memoryRepo: AgentMemoryRepository;
  dbData?: DBData;
  nowIso?: string;
  includeLocalOnly?: boolean;
  includeExpired?: boolean;
}): SoftCommitmentSummary[] => {
  const dayStartHour = input.dbData?.settings?.schedule?.dayStartHour;
  const todayDate = resolveTodayIsoDate(input.nowIso, dayStartHour);
  const nowMs = parseIsoMs(input.nowIso) ?? Date.now();

  const candidates = input.memoryRepo.searchMemories({
    domains: [SOFT_COMMITMENT_DOMAIN],
    includeArchived: false,
    includeInvalidated: false,
    includeExcluded: false,
    includeExpired: input.includeExpired === true,
    ...(input.includeLocalOnly !== undefined ? { includeLocalOnly: input.includeLocalOnly } : {}),
    touchLastAccessed: false,
    limit: SEARCH_POOL_LIMIT,
    nowIso: input.nowIso,
    dayStartHour,
  });

  const filteredCandidates = input.includeExpired === true
    ? candidates
    : candidates.filter((item) => isCommitmentStillValid(item, nowMs, todayDate));

  const sorted = sortCommitmentsByRecencyAndValidity(filteredCandidates, nowMs, todayDate)
    .slice(0, MAX_ACTIVE_SOFT_COMMITMENTS);

  return sorted.map((item) => {
    const { statusLabel, followUpHint, dueDate } = determineFollowUpStatus(
      item,
      input.dbData,
      todayDate,
      dayStartHour,
    );

    return {
      memoryId: item.id,
      title: item.title,
      content: item.content,
      statusLabel,
      followUpHint,
      validFrom: item.validFrom,
      validTo: item.validTo,
      dueDate,
      tags: [...item.tags],
    };
  });
};

/**
 * 将活跃软承诺摘要格式化为可注入动态尾部上下文的简洁文本块；无软承诺时返回空字符串。
 */
export const formatSoftCommitmentsForContext = (
  summaries: readonly SoftCommitmentSummary[],
): string => {
  const safeSummaries = summaries.filter(
    (item) =>
      !containsSensitiveCredential(
        `${item.title}\n${item.content}\n${item.followUpHint}`,
      ).matched,
  );
  if (safeSummaries.length === 0) {
    return '';
  }

  const lines = safeSummaries.map((item, idx) => {
    const label = STATUS_DISPLAY_LABELS[item.statusLabel];
    const dueText = item.dueDate ? `｜参考窗口至 ${item.dueDate}` : '';
    const safeTitle = sanitizeInlinePromptTitle(item.title);
    const safeContent = escapeMemoryPromptControlTags(item.content.replace(/[\r\n]+/g, ' ').trim());
    const safeHint = escapeMemoryPromptControlTags(item.followUpHint.replace(/[\r\n]+/g, ' ').trim());
    return `${idx + 1}. **${safeTitle}**（${label}${dueText}）：${safeContent}\n   温和提示：${safeHint}`;
  });

  return `## 当前温和承诺（最多 ${MAX_ACTIVE_SOFT_COMMITMENTS} 项）\n${lines.join('\n')}`;
};
