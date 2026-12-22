import type {
  CourseException,
  DBData,
  DietRecord,
  FocusLog,
  HabitRecord,
  Semester,
  SleepRecord,
} from '../../../src/types';
import type {
  AgentRegisteredTool,
  AgentToolValidationResult,
} from './toolContract';
import { resolveLogicalTodayDate } from './readTools';
import { isCourseVisibleInSemester } from '../../../src/shared/courseVisibility';
import { resolveSemesterWeekNumber } from '../../../src/utils/semesterWeek';
import { resolveTasksForDate } from '../../../src/services/recurringTasks';
import { isProjectTask, shouldShowProjectInDailySummary } from '../../../src/services/projectRules';
import { normalizeDayStartHour } from '../../../src/utils/logicalDate';
import {
  CORRELATION_DIRECTION_LABELS,
  CORRELATION_STRENGTH_LABELS,
  ENERGY_LEVEL_LABELS,
} from '../../../src/shared/ai/userFacingCopy';

export interface SignatureToolsDeps {
  getSnapshot: () => DBData;
  now?: () => string;
}

const CORRELATION_DIMENSIONS = [
  'mood',
  'sleep',
  'diet',
  'water',
  'focus',
  'habits',
] as const;

type CorrelationDimension = (typeof CORRELATION_DIMENSIONS)[number];

const DIMENSION_SET = new Set<string>(CORRELATION_DIMENSIONS);
const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const MS_PER_DAY = 86_400_000;
const MS_PER_WEEK = 7 * MS_PER_DAY;
const DEFAULT_TASK_ESTIMATE_MINUTES = 30;
const MAX_BUDGET_RANGE_DAYS = 14;
const MIN_RELIABLE_SAMPLE_DAYS = 5;

const ENERGY_FOCUS_CAP_MINUTES: Record<'high' | 'normal' | 'low' | 'unknown', number> = {
  high: 360,
  normal: 300,
  low: 210,
  unknown: 270,
};

const MOOD_VALENCE_MAP: Record<string, { score: number; category: 'positive' | 'neutral' | 'low' }> = {
  开心: { score: 5, category: 'positive' },
  快乐: { score: 5, category: 'positive' },
  愉悦: { score: 5, category: 'positive' },
  兴奋: { score: 5, category: 'positive' },
  happy: { score: 5, category: 'positive' },
  joy: { score: 5, category: 'positive' },
  great: { score: 5, category: 'positive' },
  充实: { score: 4, category: 'positive' },
  满足: { score: 4, category: 'positive' },
  专注: { score: 4, category: 'positive' },
  fulfilled: { score: 4, category: 'positive' },
  good: { score: 4, category: 'positive' },
  平静: { score: 3.5, category: 'positive' },
  放松: { score: 3.5, category: 'positive' },
  淡定: { score: 3.5, category: 'positive' },
  calm: { score: 3.5, category: 'positive' },
  peaceful: { score: 3.5, category: 'positive' },
  思考: { score: 3, category: 'neutral' },
  一般: { score: 3, category: 'neutral' },
  普通: { score: 3, category: 'neutral' },
  neutral: { score: 3, category: 'neutral' },
  okay: { score: 3, category: 'neutral' },
  疲惫: { score: 2, category: 'low' },
  累: { score: 2, category: 'low' },
  困: { score: 2, category: 'low' },
  tired: { score: 2, category: 'low' },
  exhausted: { score: 2, category: 'low' },
  焦虑: { score: 1, category: 'low' },
  烦躁: { score: 1, category: 'low' },
  压力: { score: 1, category: 'low' },
  低落: { score: 1, category: 'low' },
  难过: { score: 1, category: 'low' },
  沮丧: { score: 1, category: 'low' },
  sad: { score: 1, category: 'low' },
  anxious: { score: 1, category: 'low' },
  stressed: { score: 1, category: 'low' },
};

const DIMENSION_LABELS: Record<CorrelationDimension, string> = {
  mood: '情绪',
  sleep: '睡眠时长',
  diet: '饮食质量',
  water: '饮水达标率',
  focus: '专注时长',
  habits: '习惯完成数',
};

const isNotDeleted = (item: unknown): boolean => {
  if (!item || typeof item !== 'object') {
    return false;
  }
  const deletedAt = (item as { deletedAt?: unknown }).deletedAt;
  return deletedAt === undefined || deletedAt === null || deletedAt === '';
};

const isValidIsoDate = (value: unknown): value is string => {
  if (typeof value !== 'string' || !ISO_DATE_REGEX.test(value)) {
    return false;
  }
  const [year, month, day] = value.split('-').map(Number);
  const utc = new Date(Date.UTC(year, month - 1, day));
  return (
    utc.getUTCFullYear() === year
    && utc.getUTCMonth() === month - 1
    && utc.getUTCDate() === day
  );
};

const parseUtcDayMs = (isoDate: string): number => {
  const [year, month, day] = isoDate.split('-').map(Number);
  return Date.UTC(year, month - 1, day);
};

const addDays = (isoDate: string, deltaDays: number): string =>
  new Date(parseUtcDayMs(isoDate) + deltaDays * MS_PER_DAY).toISOString().slice(0, 10);

const diffDays = (fromDate: string, toDate: string): number =>
  Math.round((parseUtcDayMs(toDate) - parseUtcDayMs(fromDate)) / MS_PER_DAY);

const enumerateDateRange = (startDate: string, endDate: string): string[] => {
  const dates: string[] = [];
  const totalDays = diffDays(startDate, endDate) + 1;
  for (let i = 0; i < totalDays; i += 1) {
    dates.push(addDays(startDate, i));
  }
  return dates;
};

const getIsoWeekday = (isoDate: string): number => {
  const utcDay = new Date(parseUtcDayMs(isoDate)).getUTCDay();
  return utcDay === 0 ? 7 : utcDay;
};

const parseTimeToMinutes = (rawTime: string | undefined): number | null => {
  if (typeof rawTime !== 'string') {
    return null;
  }
  const match = rawTime.trim().match(/^(\d{1,2}):(\d{2})/);
  if (!match) {
    return null;
  }
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (!Number.isInteger(hour) || !Number.isInteger(minute) || hour < 0 || hour > 24 || minute < 0 || minute > 59) {
    return null;
  }
  if (hour === 24 && minute > 0) {
    return null;
  }
  return hour * 60 + minute;
};

const TIMEZONE_SUFFIX_PATTERN = /(?:Z|[+-]\d{2}:?\d{2})$/i;

const extractStartHour = (startTime: string | undefined): number | null => {
  if (typeof startTime !== 'string' || !startTime.trim()) {
    return null;
  }
  const trimmed = startTime.trim();
  const hhmm = trimmed.match(/^(\d{1,2}):(\d{2})/);
  if (hhmm) {
    const hour = Number(hhmm[1]);
    return Number.isInteger(hour) && hour >= 0 && hour <= 23 ? hour : null;
  }
  // AI-17：带时区后缀的 ISO 串优先按本地小时提取，避免 peakHours 慢 8 小时。
  if (TIMEZONE_SUFFIX_PATTERN.test(trimmed)) {
    const parsed = new Date(trimmed);
    if (!Number.isNaN(parsed.getTime())) {
      return parsed.getHours();
    }
  }
  const isoMatch = trimmed.match(/T(\d{2}):\d{2}/);
  if (isoMatch) {
    const hour = Number(isoMatch[1]);
    return Number.isInteger(hour) && hour >= 0 && hour <= 23 ? hour : null;
  }
  const parsed = new Date(trimmed);
  if (!Number.isNaN(parsed.getTime())) {
    return parsed.getHours();
  }
  return null;
};

const selectActiveSemester = (semesters: readonly Semester[]): Semester | null => {
  const active = semesters.filter((sem) => isNotDeleted(sem) && isValidIsoDate(sem.startDate));
  if (active.length === 0) {
    return null;
  }
  const current = active.filter((sem) => sem.isCurrent);
  const pool = current.length > 0 ? current : active;
  return [...pool].sort((left, right) => {
    const dateCmp = right.startDate.localeCompare(left.startDate);
    if (dateCmp !== 0) return dateCmp;
    return String(right.updatedAt ?? '').localeCompare(String(left.updatedAt ?? ''));
  })[0]!;
};

const deriveSleepEnergyContext = (
  sleepRecords: readonly SleepRecord[],
  startDate: string,
): {
  windowStart: string;
  windowEnd: string;
  sampleDays: number;
  avgSleepMinutes: number | null;
  avgSleepQuality: number | null;
  energyLevel: 'high' | 'normal' | 'low' | 'unknown';
  recommendedFocusCapMinutes: number;
} => {
  const windowStart = addDays(startDate, -3);
  const windowEnd = addDays(startDate, -1);

  const relevant = sleepRecords.filter(
    (rec) =>
      isNotDeleted(rec)
      && rec.date >= windowStart
      && rec.date <= windowEnd
      && Number.isFinite(rec.duration)
      && rec.duration > 0,
  );

  if (relevant.length === 0) {
    return {
      windowStart,
      windowEnd,
      sampleDays: 0,
      avgSleepMinutes: null,
      avgSleepQuality: null,
      energyLevel: 'unknown',
      recommendedFocusCapMinutes: ENERGY_FOCUS_CAP_MINUTES.unknown,
    };
  }

  const durationByDate = new Map<string, number>();
  for (const rec of relevant) {
    const napMinutes = (rec.naps ?? []).reduce(
      (sum, nap) => sum + (Number.isFinite(nap.duration) && nap.duration > 0 ? nap.duration : 0),
      0,
    );
    durationByDate.set(rec.date, (durationByDate.get(rec.date) ?? 0) + rec.duration + napMinutes);
  }
  const sampleDays = durationByDate.size;
  const avgSleepMinutes = Math.round(
    [...durationByDate.values()].reduce((sum, mins) => sum + mins, 0) / sampleDays,
  );
  const qualities = relevant
    .map((rec) => rec.quality)
    .filter((q): q is SleepRecord['quality'] => typeof q === 'number' && Number.isFinite(q));
  const avgSleepQuality = qualities.length > 0
    ? Math.round((qualities.reduce((sum, q) => sum + q, 0) / qualities.length) * 100) / 100
    : null;

  let energyLevel: 'high' | 'normal' | 'low';
  if (avgSleepMinutes >= 450 && (avgSleepQuality === null || avgSleepQuality >= 3.5)) {
    energyLevel = 'high';
  } else if (avgSleepMinutes >= 390) {
    energyLevel = 'normal';
  } else {
    energyLevel = 'low';
  }

  return {
    windowStart,
    windowEnd,
    sampleDays,
    avgSleepMinutes,
    avgSleepQuality,
    energyLevel,
    recommendedFocusCapMinutes: ENERGY_FOCUS_CAP_MINUTES[energyLevel],
  };
};

const extractPeakFocusHours = (
  focusLogs: readonly FocusLog[],
): { peakHours: string[]; peakHourDetails: Array<{ hour: string; totalMinutes: number }> } => {
  const minutesByHour = new Map<number, number>();
  for (const log of focusLogs) {
    if (!isNotDeleted(log) || !Number.isFinite(log.duration) || log.duration <= 0) {
      continue;
    }
    const hour = extractStartHour(log.startTime);
    if (hour === null) {
      continue;
    }
    minutesByHour.set(hour, (minutesByHour.get(hour) ?? 0) + log.duration);
  }

  const ranked = [...minutesByHour.entries()]
    .filter(([, total]) => total > 0)
    .sort((left, right) => {
      if (right[1] !== left[1]) {
        return right[1] - left[1];
      }
      return left[0] - right[0];
    })
    .slice(0, 2)
    .map(([hour, total]) => ({
      hour: String(hour).padStart(2, '0'),
      totalMinutes: Math.round(total),
    }));

  return {
    peakHours: ranked.map((item) => item.hour),
    peakHourDetails: ranked,
  };
};

const deriveDietDayMetric = (records: readonly DietRecord[]): {
  numericValue: number;
  mealCount: number;
  avgHealthScore: number | null;
  tags: string[];
  feelings: string[];
} => {
  const explicitScores = records
    .map((r) => r.healthScore)
    .filter((score): score is NonNullable<DietRecord['healthScore']> => typeof score === 'number' && Number.isFinite(score));

  const tags = [...new Set(records.flatMap((r) => r.tags ?? []))];
  const feelings = [...new Set(
    records
      .map((r) => r.feeling)
      .filter((f): f is NonNullable<DietRecord['feeling']> => typeof f === 'string' && f.length > 0),
  )];

  if (explicitScores.length > 0) {
    const avgHealthScore =
      Math.round((explicitScores.reduce((sum, s) => sum + s, 0) / explicitScores.length) * 100) / 100;
    return {
      numericValue: avgHealthScore,
      mealCount: records.length,
      avgHealthScore,
      tags,
      feelings,
    };
  }

  let heuristicSum = 0;
  for (const record of records) {
    let score = 3;
    const tagSet = new Set<string>(record.tags ?? []);
    if (tagSet.has('healthy') || tagSet.has('light') || tagSet.has('homemade') || tagSet.has('fruit') || tagSet.has('high-protein')) {
      score += 1;
    }
    if (tagSet.has('unhealthy') || tagSet.has('greasy')) {
      score -= 1;
    }
    if (record.feeling === 'perfect' || record.feeling === 'light') {
      score += 0.5;
    } else if (record.feeling === 'greasy' || record.feeling === 'stuffed') {
      score -= 0.5;
    }
    heuristicSum += Math.max(1, Math.min(5, score));
  }

  return {
    numericValue: Math.round((heuristicSum / records.length) * 100) / 100,
    mealCount: records.length,
    avgHealthScore: null,
    tags,
    feelings,
  };
};

const computePearsonCorrelation = (
  xs: readonly number[],
  ys: readonly number[],
): number | null => {
  if (xs.length !== ys.length || xs.length < MIN_RELIABLE_SAMPLE_DAYS) {
    return null;
  }
  const n = xs.length;
  const meanX = xs.reduce((sum, v) => sum + v, 0) / n;
  const meanY = ys.reduce((sum, v) => sum + v, 0) / n;

  let cov = 0;
  let varX = 0;
  let varY = 0;
  for (let i = 0; i < n; i += 1) {
    const dx = xs[i]! - meanX;
    const dy = ys[i]! - meanY;
    cov += dx * dy;
    varX += dx * dx;
    varY += dy * dy;
  }

  const denom = Math.sqrt(varX * varY);
  if (denom <= 1e-12 || !Number.isFinite(denom)) {
    return null;
  }
  const r = Math.max(-1, Math.min(1, cov / denom));
  return Math.round(r * 10000) / 10000;
};

const classifyCorrelation = (
  r: number | null,
): {
  direction: 'positive' | 'negative' | 'neutral' | 'flat';
  strength: 'strong' | 'moderate' | 'weak' | 'negligible' | 'none';
} => {
  if (r === null) {
    return { direction: 'flat', strength: 'none' };
  }
  const absR = Math.abs(r);
  const strength = absR >= 0.7
    ? 'strong'
    : absR >= 0.4
      ? 'moderate'
      : absR >= 0.2
        ? 'weak'
        : 'negligible';
  const direction = r > 0.1 ? 'positive' : r < -0.1 ? 'negative' : 'neutral';
  return { direction, strength };
};

/**
 * 构建 LifeManager 专属分析工具集（`riskTier: 'read'`, `readOnly: true`）：
 * 1. `planning.get_energy_budget`：结合当前学期课表、调停课例外、待办估时、近 3 日睡眠精力与历史专注峰值时段，计算每日可用专注预算与超负荷标记；
 * 2. `patterns.correlate`：多维度按日对齐分析关联性，强制守卫「有效跨维度样本不足 5 天绝不硬凑规律」。
 */
export const createSignatureTools = (deps: SignatureToolsDeps): AgentRegisteredTool[] => {
  const energyBudgetTool: AgentRegisteredTool = {
    definition: {
      name: 'planning.get_energy_budget',
      description: '综合课表、调停课、任务估时、近3天睡眠精力与历史高效专注时段，计算指定日期区间（最多14天）每天的可用专注预算与负荷情况。',
      parameters: {
        type: 'object',
        properties: {
          startDate: {
            type: 'string',
            description: '起始日期 YYYY-MM-DD（默认今天）',
          },
          endDate: {
            type: 'string',
            description: '结束日期 YYYY-MM-DD（默认 startDate + 6 天，最多跨度 14 天）',
          },
        },
      },
    },
    riskTier: 'read',
    readOnly: true,
    validateArgs: (args): AgentToolValidationResult => {
      if (args.startDate !== undefined && !isValidIsoDate(args.startDate)) {
        return { ok: false, error: 'startDate 必须是合法的 YYYY-MM-DD 日期' };
      }
      if (args.endDate !== undefined && !isValidIsoDate(args.endDate)) {
        return { ok: false, error: 'endDate 必须是合法的 YYYY-MM-DD 日期' };
      }
      if (
        typeof args.startDate === 'string'
        && typeof args.endDate === 'string'
        && args.endDate < args.startDate
      ) {
        return { ok: false, error: 'endDate 不能早于 startDate' };
      }

      return {
        ok: true,
        normalized: {
          ...(args.startDate ? { startDate: args.startDate } : {}),
          ...(args.endDate ? { endDate: args.endDate } : {}),
        },
      };
    },
    execute: async (args, ctx) => {
      const snapshot = deps.getSnapshot();
      const startDate = (args.startDate as string | undefined)
        ?? resolveLogicalTodayDate(deps.now?.(), ctx.nowIso, snapshot.settings?.schedule?.dayStartHour);
      const rawEndDate = (args.endDate as string | undefined) ?? addDays(startDate, 6);
      if (rawEndDate < startDate) {
        return {
          kind: 'blocked',
          code: 'invalid_args',
          message: 'endDate 不能早于 startDate',
          recoverable: true,
        };
      }

      const maxEndDate = addDays(startDate, MAX_BUDGET_RANGE_DAYS - 1);
      const endDate = rawEndDate > maxEndDate ? maxEndDate : rawEndDate;
      const clampedToMaxRange = rawEndDate > maxEndDate;

      const activeSemester = selectActiveSemester(snapshot.semesters ?? []);
      const startOfWeek = snapshot.settings?.schedule?.startOfWeek === 0 ? 0 : 1;

      const activeCourses = (snapshot.courses ?? []).filter((course) =>
        isCourseVisibleInSemester(course, activeSemester, snapshot.semesters ?? []),
      );

      const activeExceptions = (snapshot.courseExceptions ?? []).filter((ex) => isNotDeleted(ex));
      const exceptionsByDateAndCourse = new Map<string, CourseException[]>();
      for (const ex of activeExceptions) {
        const key = `${ex.originalDate}::${ex.courseId}`;
        const list = exceptionsByDateAndCourse.get(key) ?? [];
        list.push(ex);
        exceptionsByDateAndCourse.set(key, list);
      }

      const activeTasks = (snapshot.tasks ?? []).filter((task) => {
        if (!isNotDeleted(task) || task.dateMode === 'recurring') return false;
        const status = task.status as string;
        return status !== 'completed' && status !== 'done' && status !== 'cancelled';
      });

      const dayStartHour = normalizeDayStartHour(snapshot.settings?.schedule?.dayStartHour);
      const sleepContext = deriveSleepEnergyContext(snapshot.sleepRecords ?? [], startDate);
      const { peakHours, peakHourDetails } = extractPeakFocusHours(snapshot.focusLogs ?? []);
      const recommendedFocusCapMinutes = sleepContext.recommendedFocusCapMinutes;

      const dates = enumerateDateRange(startDate, endDate);
      const days = dates.map((date) => {
        const daySleepCtx = date === startDate
          ? sleepContext
          : deriveSleepEnergyContext(snapshot.sleepRecords ?? [], date);
        const effectiveDaySleep = daySleepCtx.sampleDays > 0 ? daySleepCtx : sleepContext;
        const dayFocusCapMinutes = effectiveDaySleep.recommendedFocusCapMinutes;
        const isoWeekday = getIsoWeekday(date);
        const weekNumber = activeSemester
          ? resolveSemesterWeekNumber(activeSemester.startDate, date, startOfWeek)
          : null;

        const isWithinSemester = activeSemester === null
          || (weekNumber !== null
            && weekNumber >= 1
            && (activeSemester.totalWeeks <= 0 || weekNumber <= activeSemester.totalWeeks));

        let courseMinutes = 0;
        const courseNamesSet = new Set<string>();
        const cancelledCourseNamesSet = new Set<string>();
        const courseSlots: Array<{
          courseId: string;
          name: string;
          startTime: string;
          endTime: string;
          minutes: number;
          modified: boolean;
        }> = [];

        if (isWithinSemester) {
          for (const course of activeCourses) {
            const exceptions = exceptionsByDateAndCourse.get(`${date}::${course.id}`) ?? [];
            const isCancelled = exceptions.some((ex) => ex.type === 'cancel');
            const modifyException = [...exceptions].reverse().find((ex) => ex.type === 'modify');

            for (const slot of course.schedule ?? []) {
              const weekdayMatches = slot.dayOfWeek === isoWeekday
                || (isoWeekday === 7 && slot.dayOfWeek === 0);
              if (!weekdayMatches) {
                continue;
              }

              if (weekNumber !== null) {
                if (weekNumber < slot.startWeek || weekNumber > slot.endWeek) {
                  continue;
                }
                if (slot.weekType === 'odd' && weekNumber % 2 === 0) {
                  continue;
                }
                if (slot.weekType === 'even' && weekNumber % 2 !== 0) {
                  continue;
                }
              } else if (slot.weekType !== 'all') {
                continue;
              }

              if (isCancelled) {
                cancelledCourseNamesSet.add(course.name);
                continue;
              }

              const startTime = modifyException?.newStartTime ?? slot.startTime;
              const endTime = modifyException?.newEndTime ?? slot.endTime;
              const startMins = parseTimeToMinutes(startTime);
              const endMins = parseTimeToMinutes(endTime);
              const slotMinutes = startMins !== null && endMins !== null
                ? Math.max(0, endMins - startMins)
                : 0;

              courseMinutes += slotMinutes;
              courseNamesSet.add(course.name);
              courseSlots.push({
                courseId: course.id,
                name: course.name,
                startTime,
                endTime,
                minutes: slotMinutes,
                modified: Boolean(modifyException),
              });
            }
          }
        }

        let plannedTaskMinutes = 0;
        let plannedTaskCount = 0;
        let tasksWithoutEstimateCount = 0;

        const recurringOnDate = resolveTasksForDate(snapshot, date, { startOfWeek }).filter((occ) => {
          const status = occ.status as string;
          return status !== 'completed' && status !== 'done' && status !== 'cancelled' && status !== 'skipped';
        });

        const dayPlannedNonRecurring = activeTasks.filter((task) => {
          if (isProjectTask(task)) {
            return shouldShowProjectInDailySummary(task, date, dayStartHour);
          }
          if (task.dateMode === 'range' && task.startDate && task.endDate) {
            return task.startDate <= date && task.endDate >= date;
          }
          return task.planDate === date
            || (!task.planDate
              && task.startDate === date
              && (!task.endDate || task.endDate === date));
        });

        for (const task of [...dayPlannedNonRecurring, ...recurringOnDate]) {
          plannedTaskCount += 1;
          if (typeof task.estimatedTime === 'number' && Number.isFinite(task.estimatedTime) && task.estimatedTime > 0) {
            plannedTaskMinutes += task.estimatedTime;
          } else {
            plannedTaskMinutes += DEFAULT_TASK_ESTIMATE_MINUTES;
            tasksWithoutEstimateCount += 1;
          }
        }

        const totalCommittedMinutes = courseMinutes + plannedTaskMinutes;
        const remainingFreeMinutes = Math.max(0, dayFocusCapMinutes - totalCommittedMinutes);
        const overloaded = totalCommittedMinutes > dayFocusCapMinutes;

        return {
          date,
          isoWeekday,
          academicWeek: weekNumber,
          courseMinutes,
          courseNames: [...courseNamesSet],
          cancelledCourses: [...cancelledCourseNamesSet],
          courseSlots,
          plannedTaskMinutes,
          plannedTaskCount,
          tasksWithoutEstimateCount,
          energyLevel: effectiveDaySleep.energyLevel,
          recommendedFocusCapMinutes: dayFocusCapMinutes,
          remainingFreeMinutes,
          overloaded,
        };
      });

      const overloadedDaysCount = days.filter((day) => day.overloaded).length;

      return {
        kind: 'ok',
        data: {
          startDate,
          endDate,
          dayCount: days.length,
          clampedToMaxRange,
          activeSemester: activeSemester
            ? {
                id: activeSemester.id,
                name: activeSemester.name,
                startDate: activeSemester.startDate,
                totalWeeks: activeSemester.totalWeeks,
              }
            : null,
          sleepContext: {
            windowStart: sleepContext.windowStart,
            windowEnd: sleepContext.windowEnd,
            sampleDays: sleepContext.sampleDays,
            avgSleepMinutes: sleepContext.avgSleepMinutes,
            avgSleepQuality: sleepContext.avgSleepQuality,
          },
          energyLevel: sleepContext.energyLevel,
          recommendedFocusCapMinutes,
          peakHours,
          peakHourDetails,
          overloadedDaysCount,
          days,
        },
        summary: `已测算 ${startDate} 至 ${endDate}（共 ${days.length} 天）的精力与时间安排：精力状态${ENERGY_LEVEL_LABELS[sleepContext.energyLevel] ?? '平稳'}，建议每日专注不超过 ${recommendedFocusCapMinutes} 分钟，其中 ${overloadedDaysCount} 天安排偏满。`,
      };
    },
  };

  const patternsCorrelateTool: AgentRegisteredTool = {
    definition: {
      name: 'patterns.correlate',
      description: '跨维度按日对齐分析（情绪/睡眠/饮食/饮水/专注/习惯）的关联趋势；有效同日样本不足 5 天时严格拒绝硬凑规律。',
      parameters: {
        type: 'object',
        required: ['dimensions'],
        properties: {
          dimensions: {
            type: 'array',
            minItems: 2,
            items: {
              type: 'string',
              enum: [...CORRELATION_DIMENSIONS],
            },
            description: '至少包含 2 个待关联分析的维度',
          },
          startDate: {
            type: 'string',
            description: '起始日期 YYYY-MM-DD（默认截止日前 29 天，即近 30 天）',
          },
          endDate: {
            type: 'string',
            description: '截止日期 YYYY-MM-DD（默认今天）',
          },
        },
      },
    },
    riskTier: 'read',
    readOnly: true,
    validateArgs: (args): AgentToolValidationResult => {
      if (!Array.isArray(args.dimensions)) {
        return { ok: false, error: 'dimensions 必须是维度名称数组' };
      }
      const uniqueDims: CorrelationDimension[] = [];
      const seen = new Set<string>();
      for (const rawDim of args.dimensions) {
        if (typeof rawDim !== 'string' || !DIMENSION_SET.has(rawDim)) {
          return {
            ok: false,
            error: `不支持的维度：${String(rawDim)}，可选值为 ${CORRELATION_DIMENSIONS.join(', ')}`,
          };
        }
        if (!seen.has(rawDim)) {
          seen.add(rawDim);
          uniqueDims.push(rawDim as CorrelationDimension);
        }
      }
      if (uniqueDims.length < 2) {
        return { ok: false, error: 'dimensions 至少需要包含 2 个不同的维度' };
      }

      if (args.startDate !== undefined && !isValidIsoDate(args.startDate)) {
        return { ok: false, error: 'startDate 必须是合法的 YYYY-MM-DD 日期' };
      }
      if (args.endDate !== undefined && !isValidIsoDate(args.endDate)) {
        return { ok: false, error: 'endDate 必须是合法的 YYYY-MM-DD 日期' };
      }
      if (
        typeof args.startDate === 'string'
        && typeof args.endDate === 'string'
        && args.startDate > args.endDate
      ) {
        return { ok: false, error: 'startDate 不能晚于 endDate' };
      }

      return {
        ok: true,
        normalized: {
          dimensions: uniqueDims,
          ...(args.startDate ? { startDate: args.startDate } : {}),
          ...(args.endDate ? { endDate: args.endDate } : {}),
        },
      };
    },
    execute: async (args, ctx) => {
      const snapshot = deps.getSnapshot();
      const dimensions = args.dimensions as CorrelationDimension[];
      const today = resolveLogicalTodayDate(deps.now?.(), ctx.nowIso, snapshot.settings?.schedule?.dayStartHour);
      const endDate = (args.endDate as string | undefined) ?? today;
      const startDate = (args.startDate as string | undefined) ?? addDays(endDate, -29);
      if (startDate > endDate) {
        return {
          kind: 'blocked',
          code: 'invalid_args',
          message: 'startDate 不能晚于 endDate',
          recoverable: true,
        };
      }

      const sleepByDate = new Map<string, SleepRecord[]>();
      for (const rec of snapshot.sleepRecords ?? []) {
        if (!isNotDeleted(rec) || rec.date < startDate || rec.date > endDate) continue;
        const list = sleepByDate.get(rec.date) ?? [];
        list.push(rec);
        sleepByDate.set(rec.date, list);
      }

      const dietByDate = new Map<string, DietRecord[]>();
      for (const rec of snapshot.dietRecords ?? []) {
        if (!isNotDeleted(rec) || rec.date < startDate || rec.date > endDate) continue;
        const list = dietByDate.get(rec.date) ?? [];
        list.push(rec);
        dietByDate.set(rec.date, list);
      }

      const waterByDate = new Map<string, { amount: number; goal: number; ratio: number }>();
      for (const rec of snapshot.waterRecords ?? []) {
        if (!isNotDeleted(rec) || rec.date < startDate || rec.date > endDate) continue;
        const activeIntakes = (rec.intakes ?? []).filter((intake) => isNotDeleted(intake));
        const amount = rec.amount > 0
          ? rec.amount
          : activeIntakes.reduce((sum, intake) => sum + (Number.isFinite(intake.amount) ? intake.amount : 0), 0);
        if (amount <= 0) continue;
        const goal = rec.goal > 0 ? rec.goal : 2000;
        waterByDate.set(rec.date, {
          amount,
          goal,
          ratio: Math.round((amount / goal) * 1000) / 1000,
        });
      }

      const focusByDate = new Map<string, FocusLog[]>();
      for (const log of snapshot.focusLogs ?? []) {
        if (
          !isNotDeleted(log)
          || log.date < startDate
          || log.date > endDate
          || !Number.isFinite(log.duration)
          || log.duration <= 0
        ) {
          continue;
        }
        const list = focusByDate.get(log.date) ?? [];
        list.push(log);
        focusByDate.set(log.date, list);
      }

      const activeHabitIds = new Set(
        (snapshot.habits ?? [])
          .filter((habit) => isNotDeleted(habit) && !habit.archived)
          .map((habit) => habit.id),
      );
      const habitsByDate = new Map<string, HabitRecord[]>();
      for (const rec of snapshot.habitRecords ?? []) {
        if (!isNotDeleted(rec) || !activeHabitIds.has(rec.habitId) || rec.date < startDate || rec.date > endDate) continue;
        const list = habitsByDate.get(rec.date) ?? [];
        list.push(rec);
        habitsByDate.set(rec.date, list);
      }

      const dates = enumerateDateRange(startDate, endDate);
      const seriesByDimension = new Map<CorrelationDimension, Map<string, number>>();
      for (const dim of dimensions) {
        seriesByDimension.set(dim, new Map<string, number>());
      }

      let validSampleDays = 0;

      for (const date of dates) {
        let observedDimensionsOnDay = 0;

        for (const dim of dimensions) {
          const series = seriesByDimension.get(dim)!;
          switch (dim) {
            case 'mood': {
              const rawMood = snapshot.journals?.[date]?.mood?.trim();
              if (rawMood) {
                const mapped = MOOD_VALENCE_MAP[rawMood.toLowerCase()]
                  ?? MOOD_VALENCE_MAP[rawMood]
                  ?? { score: 3, category: 'neutral' as const };
                series.set(date, mapped.score);
                observedDimensionsOnDay += 1;
              }
              break;
            }
            case 'sleep': {
              const recs = sleepByDate.get(date);
              if (recs && recs.length > 0) {
                const totalDuration = recs.reduce(
                  (sum, r) => sum + (Number.isFinite(r.duration) ? r.duration : 0),
                  0,
                );
                if (totalDuration > 0) {
                  series.set(date, totalDuration);
                  observedDimensionsOnDay += 1;
                }
              }
              break;
            }
            case 'diet': {
              const recs = dietByDate.get(date);
              if (recs && recs.length > 0) {
                const metric = deriveDietDayMetric(recs);
                series.set(date, metric.numericValue);
                observedDimensionsOnDay += 1;
              }
              break;
            }
            case 'water': {
              const water = waterByDate.get(date);
              if (water) {
                series.set(date, water.ratio);
                observedDimensionsOnDay += 1;
              }
              break;
            }
            case 'focus': {
              const logs = focusByDate.get(date);
              if (logs && logs.length > 0) {
                const totalMinutes = logs.reduce((sum, l) => sum + l.duration, 0);
                series.set(date, totalMinutes);
                observedDimensionsOnDay += 1;
              }
              break;
            }
            case 'habits': {
              const recs = habitsByDate.get(date);
              if (recs && recs.length > 0) {
                const completedCount = recs.filter((r) => r.completed).length;
                series.set(date, completedCount);
                observedDimensionsOnDay += 1;
              }
              break;
            }
          }
        }

        if (observedDimensionsOnDay >= 2) {
          validSampleDays += 1;
        }
      }

      const dimensionCoverage: Record<string, number> = {};
      for (const dim of dimensions) {
        dimensionCoverage[dim] = seriesByDimension.get(dim)!.size;
      }

      // 强制诚实守卫：有效交叉样本不足 5 天绝不硬凑相关性结论
      if (validSampleDays < MIN_RELIABLE_SAMPLE_DAYS) {
        const honestyNote = `有效样本不足 5 天，暂不能得出可靠规律（在 ${startDate} 至 ${endDate} 期间，仅有 ${validSampleDays} 天同时包含至少两个所选维度的真实记录）。`;
        return {
          kind: 'ok',
          data: {
            startDate,
            endDate,
            dimensions,
            validSampleDays,
            dataSufficiency: 'insufficient',
            dimensionCoverage,
            correlations: [],
            honestyNote,
          },
          summary: honestyNote,
        };
      }

      const correlations: Array<{
        dimensionA: CorrelationDimension;
        dimensionB: CorrelationDimension;
        sampleDays: number;
        pearsonR: number | null;
        direction: 'positive' | 'negative' | 'neutral' | 'flat';
        strength: 'strong' | 'moderate' | 'weak' | 'negligible' | 'none';
        summary: string;
      }> = [];

      for (let i = 0; i < dimensions.length; i += 1) {
        for (let j = i + 1; j < dimensions.length; j += 1) {
          const dimA = dimensions[i]!;
          const dimB = dimensions[j]!;
          const mapA = seriesByDimension.get(dimA)!;
          const mapB = seriesByDimension.get(dimB)!;

          const xs: number[] = [];
          const ys: number[] = [];
          for (const [date, valA] of mapA) {
            const valB = mapB.get(date);
            if (valB !== undefined) {
              xs.push(valA);
              ys.push(valB);
            }
          }

          if (xs.length < MIN_RELIABLE_SAMPLE_DAYS) {
            continue;
          }

          const pearsonR = computePearsonCorrelation(xs, ys);
          const { direction, strength } = classifyCorrelation(pearsonR);
          const labelA = DIMENSION_LABELS[dimA];
          const labelB = DIMENSION_LABELS[dimB];
          const summary = pearsonR === null
            ? `${labelA}与${labelB}共有 ${xs.length} 天同日记录，但其中至少一项数值没有变化，暂时看不出关联方向。`
            : `${labelA}与${labelB}在近 ${xs.length} 天同日记录中的变化趋势：${CORRELATION_STRENGTH_LABELS[strength] ?? '有一定关联'}（${CORRELATION_DIRECTION_LABELS[direction] ?? '趋势平缓'}）。`;

          correlations.push({
            dimensionA: dimA,
            dimensionB: dimB,
            sampleDays: xs.length,
            pearsonR,
            direction,
            strength,
            summary,
          });
        }
      }

      const dataSufficiency = validSampleDays >= 14 ? 'sufficient' : 'limited';
      const honestyNote = correlations.length === 0
        ? `目前共有 ${validSampleDays} 天同时有多项记录，任意两项之间同日记录还不足 ${MIN_RELIABLE_SAMPLE_DAYS} 天，暂时不便总结规律。`
        : `以上基于 ${validSampleDays} 天同日有效记录（${dataSufficiency === 'sufficient' ? '记录天数较充足' : '记录天数还偏少，仅供参考'}）；同步变化不代表因果关系。`;

      return {
        kind: 'ok',
        data: {
          startDate,
          endDate,
          dimensions,
          validSampleDays,
          dataSufficiency,
          dimensionCoverage,
          correlations,
          honestyNote,
        },
        summary: `完成 ${dimensions.map((d) => DIMENSION_LABELS[d]).join(' × ')} 关联分析（有效样本 ${validSampleDays} 天，产出 ${correlations.length} 组有效配对结果）。`,
      };
    },
  };

  return [energyBudgetTool, patternsCorrelateTool];
};
