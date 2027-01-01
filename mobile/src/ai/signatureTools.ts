import type {
  MobileCorrelationMetric,
  MobileCorrelationReport,
  MobileEnergyBudget,
} from '@/contracts/MobilePlatformAdapter';
import {
  dedupeSleepRecordsByDate,
  isProjectTask,
  resolveTasksForDate,
  type Course,
  type CourseException,
  type DBData,
  type DietRecord,
  type FocusLog,
  type HabitRecord,
  type Semester,
  type SleepRecord,
} from '@/shared/desktopCore';
import {
  addCalendarDays,
  diffCalendarDays,
  enumerateDates,
  getOwnRecordValue,
  isNotDeletedRecord,
  isValidIsoDate,
  type MobileRegisteredTool,
} from './toolTypes';

export const MIN_RELIABLE_SAMPLE_DAYS = 5;
const MAX_BUDGET_RANGE_DAYS = 14;
const MAX_CORRELATE_RANGE_DAYS = 3660;
const DEFAULT_TASK_ESTIMATE_MINUTES = 30;

export const CORRELATION_DIMENSIONS = [
  'mood',
  'sleep',
  'diet',
  'water',
  'focus',
  'habits',
] as const;

export type CorrelationDimension = (typeof CORRELATION_DIMENSIONS)[number];

const DIMENSION_SET = new Set<string>(CORRELATION_DIMENSIONS);

const DIMENSION_LABELS: Record<CorrelationDimension, string> = {
  mood: '情绪',
  sleep: '睡眠时长',
  diet: '饮食质量',
  water: '饮水达标率',
  focus: '专注时长',
  habits: '习惯完成数',
};

const ENERGY_FOCUS_CAP_MINUTES: Record<'high' | 'normal' | 'low' | 'unknown', number> = {
  high: 360,
  normal: 300,
  low: 210,
  unknown: 270,
};

const ENERGY_LEVEL_LABELS: Record<'high' | 'normal' | 'low' | 'unknown', string> = {
  high: '充沛',
  normal: '平稳',
  low: '偏低',
  unknown: '平稳',
};

const MOOD_VALENCE_MAP: Record<string, number> = {
  开心: 5,
  快乐: 5,
  愉悦: 5,
  兴奋: 5,
  happy: 5,
  充实: 4,
  满足: 4,
  专注: 4,
  平静充实: 4.2,
  平静: 3.5,
  放松: 3.5,
  calm: 3.5,
  思考: 3,
  一般: 3,
  普通: 3,
  neutral: 3,
  疲惫: 2,
  累: 2,
  困: 2,
  tired: 2,
  焦虑: 1,
  烦躁: 1,
  压力: 1,
  低落: 1,
  难过: 1,
  sad: 1,
};

const parseTimeToMinutes = (raw: string | undefined): number | null => {
  if (typeof raw !== 'string') return null;
  const match = raw.trim().match(/^(\d{1,2}):(\d{2})/);
  if (!match) return null;
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (!Number.isInteger(h) || !Number.isInteger(m) || h < 0 || h > 24 || m < 0 || m > 59) {
    return null;
  }
  return h * 60 + m;
};

const resolveSleepMinutes = (rec: SleepRecord): number => {
  const mainMinutes =
    typeof rec.duration === 'number' && Number.isFinite(rec.duration) && rec.duration > 0
      ? rec.duration
      : (() => {
          const bed = parseTimeToMinutes(rec.bedTime);
          const wake = parseTimeToMinutes(rec.wakeTime);
          if (bed === null || wake === null) return 0;
          return wake >= bed ? wake - bed : 1440 - bed + wake;
        })();
  const latency =
    typeof rec.sleepLatencyMinutes === 'number' && Number.isFinite(rec.sleepLatencyMinutes)
      ? Math.max(0, rec.sleepLatencyMinutes)
      : 0;
  const napMinutes = (rec.naps ?? []).reduce((sum, nap) => {
    const start = parseTimeToMinutes(nap.startTime);
    const end = parseTimeToMinutes(nap.endTime);
    if (start !== null && end !== null && end > start) {
      return sum + (end - start);
    }
    if (typeof nap.duration === 'number' && Number.isFinite(nap.duration) && nap.duration > 0) {
      return sum + nap.duration;
    }
    return sum;
  }, 0);
  return Math.max(0, mainMinutes - latency) + napMinutes;
};

const selectActiveSemester = (semesters: readonly Semester[]): Semester | null => {
  const active = semesters.filter((s) => isNotDeletedRecord(s) && isValidIsoDate(s.startDate));
  if (active.length === 0) return null;
  const current = active.filter((s) => s.isCurrent);
  const pool = current.length > 0 ? current : active;
  return [...pool].sort((a, b) => b.startDate.localeCompare(a.startDate))[0] ?? null;
};

const getIsoWeekday = (isoDate: string): number => {
  const [y, m, d] = isoDate.split('-').map(Number);
  const day = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return day === 0 ? 7 : day;
};

const resolveWeekNumber = (semesterStartDate: string, date: string): number => {
  const diff = diffCalendarDays(semesterStartDate, date);
  return Math.floor(diff / 7) + 1;
};

const resolveCourseSlotsForDate = (
  courses: readonly Course[],
  exceptions: readonly CourseException[],
  semesters: readonly Semester[],
  date: string,
): Array<{ courseId: string; name: string; startTime: string; endTime: string; minutes: number; cancelled: boolean }> => {
  const activeSemester = selectActiveSemester(semesters);
  const isoWeekday = getIsoWeekday(date);
  const weekNumber = activeSemester ? resolveWeekNumber(activeSemester.startDate, date) : null;
  const activeCourses = courses.filter((c) => isNotDeletedRecord(c));
  const activeExceptions = exceptions.filter((e) => isNotDeletedRecord(e));
  const slots: Array<{
    courseId: string;
    name: string;
    startTime: string;
    endTime: string;
    minutes: number;
    cancelled: boolean;
  }> = [];

  for (const course of activeCourses) {
    if (activeSemester && course.semesterId && course.semesterId !== activeSemester.id) {
      continue;
    }
    const schedules = course.schedule ?? [];
    for (const sch of schedules) {
      if (sch.dayOfWeek !== isoWeekday) continue;
      if (weekNumber !== null) {
        if (weekNumber < sch.startWeek || weekNumber > sch.endWeek) {
          continue;
        }
        if (sch.weekType === 'odd' && weekNumber % 2 === 0) {
          continue;
        }
        if (sch.weekType === 'even' && weekNumber % 2 === 1) {
          continue;
        }
      }
      const ex = activeExceptions.find(
        (item) =>
          item.courseId === course.id
          && item.originalDate === date
          && (!item.originalStartTime || item.originalStartTime === sch.startTime),
      );
      if (ex?.type === 'cancel') {
        slots.push({
          courseId: course.id,
          name: course.name,
          startTime: sch.startTime,
          endTime: sch.endTime,
          minutes: 0,
          cancelled: true,
        });
        continue;
      }
      if (ex?.type === 'modify' && ex.newDate && ex.newDate !== date) {
        continue;
      }
      const startTime = ex?.newStartTime ?? sch.startTime;
      const endTime = ex?.newEndTime ?? sch.endTime;
      const s = parseTimeToMinutes(startTime);
      const e = parseTimeToMinutes(endTime);
      slots.push({
        courseId: course.id,
        name: course.name,
        startTime,
        endTime,
        minutes: s !== null && e !== null ? Math.max(0, e - s) : 0,
        cancelled: false,
      });
    }

    for (const ex of activeExceptions) {
      if (
        ex.courseId !== course.id
        || ex.type !== 'modify'
        || ex.newDate !== date
        || ex.originalDate === date
      ) {
        continue;
      }
      const origWeekday = isValidIsoDate(ex.originalDate) ? getIsoWeekday(ex.originalDate) : null;
      const matchedSch =
        schedules.find(
          (sch) =>
            (origWeekday === null || sch.dayOfWeek === origWeekday)
            && (!ex.originalStartTime || ex.originalStartTime === sch.startTime),
        ) ?? schedules[0];
      const startTime = ex.newStartTime ?? matchedSch?.startTime ?? '08:00';
      const endTime = ex.newEndTime ?? matchedSch?.endTime ?? '09:40';
      const s = parseTimeToMinutes(startTime);
      const e = parseTimeToMinutes(endTime);
      slots.push({
        courseId: course.id,
        name: course.name,
        startTime,
        endTime,
        minutes: s !== null && e !== null ? Math.max(0, e - s) : 0,
        cancelled: false,
      });
    }
  }

  return slots;
};

const parseStartHourFromFocusLog = (raw: string | undefined): number | null => {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/Z$/i.test(trimmed) && trimmed.includes('T')) {
    const ms = Date.parse(trimmed);
    if (Number.isFinite(ms)) {
      return new Date(ms).getHours();
    }
  }
  const match = trimmed.match(/(?:^|T|\s)(\d{1,2}):\d{2}/);
  if (!match) return null;
  const h = Number(match[1]);
  return Number.isInteger(h) && h >= 0 && h <= 23 ? h : null;
};

const extractPeakFocusWindow = (
  focusLogs: readonly FocusLog[],
): { peakHours: string[]; peakWindowLabel: string } => {
  const minutesByHour = new Map<number, number>();
  for (const log of focusLogs) {
    if (!isNotDeletedRecord(log) || !Number.isFinite(log.duration) || log.duration <= 0) {
      continue;
    }
    const h = parseStartHourFromFocusLog(log.startTime);
    if (h === null) continue;
    minutesByHour.set(h, (minutesByHour.get(h) ?? 0) + log.duration);
  }
  const ranked = [...minutesByHour.entries()]
    .sort((a, b) => b[1] - a[1] || a[0] - b[0])
    .slice(0, 2)
    .map(([hour]) => hour);
  if (ranked.length === 0) {
    return { peakHours: ['09', '10'], peakWindowLabel: '09:00–11:00（默认推荐）' };
  }
  const sortedAsc = [...ranked].sort((a, b) => a - b);
  const ranges: Array<[number, number]> = [];
  for (const hour of sortedAsc) {
    const last = ranges[ranges.length - 1];
    if (last && hour === last[1]) {
      last[1] = Math.min(24, hour + 1);
    } else {
      ranges.push([hour, Math.min(24, hour + 1)]);
    }
  }
  return {
    peakHours: sortedAsc.map((h) => String(h).padStart(2, '0')),
    peakWindowLabel: ranges
      .map(([start, end]) => `${String(start).padStart(2, '0')}:00–${String(end).padStart(2, '0')}:00`)
      .join('、'),
  };
};

const deriveSleepContextForDate = (
  sleepRecords: readonly SleepRecord[],
  targetDate: string,
): {
  sampleDays: number;
  avgSleepMinutes: number | null;
  avgSleepQuality: number | null;
  energyLevel: 'high' | 'normal' | 'low' | 'unknown';
  capMinutes: number;
} => {
  const summarizePool = (pool: readonly SleepRecord[]) => {
    const withDur = pool
      .map((rec) => ({ mins: resolveSleepMinutes(rec), quality: rec.quality }))
      .filter((entry) => entry.mins > 0);
    if (withDur.length === 0) {
      return null;
    }
    const avg = Math.round(withDur.reduce((s, v) => s + v.mins, 0) / withDur.length);
    const qualities = withDur
      .map((entry) => entry.quality)
      .filter((q): q is NonNullable<SleepRecord['quality']> => typeof q === 'number' && Number.isFinite(q));
    const avgQuality =
      qualities.length > 0
        ? Math.round((qualities.reduce((s, q) => s + q, 0) / qualities.length) * 100) / 100
        : null;
    const energyLevel: 'high' | 'normal' | 'low' =
      avg >= 450 && (avgQuality === null || avgQuality >= 3.5)
        ? 'high'
        : avg >= 390
          ? 'normal'
          : 'low';
    return {
      sampleDays: withDur.length,
      avgSleepMinutes: avg,
      avgSleepQuality: avgQuality,
      energyLevel,
      capMinutes: ENERGY_FOCUS_CAP_MINUTES[energyLevel],
    };
  };

  const windowStart = addCalendarDays(targetDate, -3);
  const windowEnd = addCalendarDays(targetDate, -1);
  const deduped = dedupeSleepRecordsByDate(
    sleepRecords.filter(
      (rec) => isNotDeletedRecord(rec) && rec.date >= windowStart && rec.date <= windowEnd,
    ),
  );
  const recentSummary = summarizePool(deduped);
  if (recentSummary) {
    return recentSummary;
  }

  const sameDay = dedupeSleepRecordsByDate(
    sleepRecords.filter((rec) => isNotDeletedRecord(rec) && rec.date === targetDate),
  );
  const sameDaySummary = summarizePool(sameDay);
  if (sameDaySummary) {
    return sameDaySummary;
  }

  return {
    sampleDays: 0,
    avgSleepMinutes: null,
    avgSleepQuality: null,
    energyLevel: 'unknown',
    capMinutes: ENERGY_FOCUS_CAP_MINUTES.unknown,
  };
};

/**
 * 计算单日精力预算（直接供适配器 `ai.getEnergyBudget` 与工具复用）。
 */
export const computeEnergyBudgetForDate = (snapshot: DBData, date: string): MobileEnergyBudget => {
  const sleepCtx = deriveSleepContextForDate(snapshot.sleepRecords ?? [], date);
  const slots = resolveCourseSlotsForDate(
    snapshot.courses ?? [],
    snapshot.courseExceptions ?? [],
    snapshot.semesters ?? [],
    date,
  );
  const courseMinutes = slots.reduce((sum, s) => sum + (s.cancelled ? 0 : s.minutes), 0);
  const { peakWindowLabel } = extractPeakFocusWindow(snapshot.focusLogs ?? []);
  const startOfWeek: 0 | 1 = snapshot.settings?.schedule?.startOfWeek === 0 ? 0 : 1;
  const recurring = resolveTasksForDate(snapshot, date, { startOfWeek }).filter((occ) => {
    const status = occ.status as string;
    return status !== 'completed' && status !== 'done' && status !== 'cancelled' && status !== 'skipped';
  });
  const dayTasks = (snapshot.tasks ?? []).filter((t) => {
    if (!isNotDeletedRecord(t) || t.archived || t.dateMode === 'recurring' || isProjectTask(t)) {
      return false;
    }
    const status = t.status as string;
    if (status === 'completed' || status === 'done' || status === 'cancelled') return false;
    if (t.dateMode === 'range' && t.startDate && t.endDate) {
      return t.startDate <= date && t.endDate >= date;
    }
    return t.planDate === date || (!t.planDate && t.startDate === date);
  });
  const plannedTaskMinutes = [...dayTasks, ...recurring].reduce(
    (sum, t) =>
      sum + (typeof t.estimatedTime === 'number' && t.estimatedTime > 0 ? t.estimatedTime : DEFAULT_TASK_ESTIMATE_MINUTES),
    0,
  );
  const availableFocusMinutes = Math.max(0, sleepCtx.capMinutes - courseMinutes);
  const recommendedDeepBlocks =
    availableFocusMinutes >= 50 ? Math.floor(Math.min(availableFocusMinutes, 270) / 50) : 0;
  const sleepHours = sleepCtx.avgSleepMinutes !== null
    ? Math.round((sleepCtx.avgSleepMinutes / 60) * 10) / 10
    : null;
  const overloadText =
    courseMinutes + plannedTaskMinutes > sleepCtx.capMinutes
      ? '今日课表加待办已超过建议负荷，建议延后 1 项非紧急任务。'
      : '今日负荷处于安全区间，可将高难任务安排在黄金窗口。';
  return {
    date,
    sleepHours,
    courseMinutes,
    peakWindowLabel,
    availableFocusMinutes,
    recommendedDeepBlocks,
    rationale: `近 3 天平均睡眠 ${sleepHours !== null ? `${sleepHours} 小时` : '暂无记录'}（精力${ENERGY_LEVEL_LABELS[sleepCtx.energyLevel]}），课表占用 ${courseMinutes} 分钟，待办估时 ${plannedTaskMinutes} 分钟。${overloadText}`,
  };
};

const computePearson = (xs: readonly number[], ys: readonly number[]): number | null => {
  if (xs.length !== ys.length || xs.length < MIN_RELIABLE_SAMPLE_DAYS) {
    return null;
  }
  const n = xs.length;
  const meanX = xs.reduce((s, v) => s + v, 0) / n;
  const meanY = ys.reduce((s, v) => s + v, 0) / n;
  let cov = 0;
  let varX = 0;
  let varY = 0;
  for (let i = 0; i < n; i += 1) {
    const dx = xs[i] - meanX;
    const dy = ys[i] - meanY;
    cov += dx * dy;
    varX += dx * dx;
    varY += dy * dy;
  }
  const denom = Math.sqrt(varX * varY);
  if (denom <= 1e-12 || !Number.isFinite(denom)) return null;
  return Math.round(Math.max(-1, Math.min(1, cov / denom)) * 10000) / 10000;
};

const deriveDietScore = (records: readonly DietRecord[]): number => {
  const scores = records
    .map((r) => r.healthScore)
    .filter((s): s is NonNullable<DietRecord['healthScore']> => typeof s === 'number' && Number.isFinite(s));
  if (scores.length > 0) {
    return Math.round((scores.reduce((sum, s) => sum + s, 0) / scores.length) * 100) / 100;
  }
  const heuristic = records.reduce((sum, r) => {
    let score = 3;
    const tagSet = new Set<string>(r.tags ?? []);
    if (tagSet.has('healthy') || tagSet.has('light') || tagSet.has('high-protein')) score += 1;
    if (tagSet.has('unhealthy') || tagSet.has('greasy')) score -= 1;
    return sum + Math.max(1, Math.min(5, score));
  }, 0);
  return Math.round((heuristic / records.length) * 100) / 100;
};

interface ComputedCorrelationBundle {
  startDate: string;
  endDate: string;
  dimensions: CorrelationDimension[];
  validSampleDays: number;
  dataSufficiency: 'insufficient' | 'limited' | 'sufficient';
  dimensionCoverage: Record<string, number>;
  correlations: Array<{
    dimensionA: CorrelationDimension;
    dimensionB: CorrelationDimension;
    sampleDays: number;
    pearsonR: number | null;
    direction: 'positive' | 'negative' | 'neutral';
    strength: 'strong' | 'moderate' | 'weak' | 'negligible' | 'none';
    evidenceDates: string[];
    summary: string;
  }>;
  honestyNote: string;
}

const computeCorrelationBundle = (
  snapshot: DBData,
  dimensions: readonly CorrelationDimension[],
  startDate: string,
  endDate: string,
): ComputedCorrelationBundle => {
  const sleepByDate = new Map<string, SleepRecord>();
  for (const rec of dedupeSleepRecordsByDate(snapshot.sleepRecords ?? [])) {
    if (rec.date && rec.date >= startDate && rec.date <= endDate) {
      sleepByDate.set(rec.date, rec);
    }
  }

  const dietByDate = new Map<string, DietRecord[]>();
  for (const rec of snapshot.dietRecords ?? []) {
    if (!isNotDeletedRecord(rec) || rec.date < startDate || rec.date > endDate) continue;
    const list = dietByDate.get(rec.date) ?? [];
    list.push(rec);
    dietByDate.set(rec.date, list);
  }

  const waterByDate = new Map<string, number>();
  for (const rec of snapshot.waterRecords ?? []) {
    if (!isNotDeletedRecord(rec) || rec.date < startDate || rec.date > endDate) continue;
    const amount = rec.amount > 0
      ? rec.amount
      : (rec.intakes ?? []).filter((i) => isNotDeletedRecord(i)).reduce((s, i) => s + i.amount, 0);
    if (amount > 0) {
      const goal = rec.goal > 0 ? rec.goal : 2000;
      waterByDate.set(rec.date, Math.round((amount / goal) * 1000) / 1000);
    }
  }

  const focusByDate = new Map<string, number>();
  for (const log of snapshot.focusLogs ?? []) {
    if (!isNotDeletedRecord(log) || log.date < startDate || log.date > endDate || log.duration <= 0) continue;
    focusByDate.set(log.date, (focusByDate.get(log.date) ?? 0) + log.duration);
  }

  const activeHabitIds = new Set(
    (snapshot.habits ?? []).filter((h) => isNotDeletedRecord(h) && !h.archived).map((h) => h.id),
  );
  const habitsByDate = new Map<string, HabitRecord[]>();
  for (const rec of snapshot.habitRecords ?? []) {
    if (!isNotDeletedRecord(rec) || !activeHabitIds.has(rec.habitId) || rec.date < startDate || rec.date > endDate) {
      continue;
    }
    const list = habitsByDate.get(rec.date) ?? [];
    list.push(rec);
    habitsByDate.set(rec.date, list);
  }

  const series = new Map<CorrelationDimension, Map<string, number>>();
  for (const dim of dimensions) {
    series.set(dim, new Map<string, number>());
  }

  let validSampleDays = 0;
  for (const date of enumerateDates(startDate, endDate)) {
    let dayObserved = 0;
    for (const dim of dimensions) {
      const map = series.get(dim)!;
      if (dim === 'mood') {
        const rawMood = snapshot.journals?.[date]?.mood?.trim();
        if (rawMood) {
          const val =
            getOwnRecordValue(MOOD_VALENCE_MAP, rawMood.toLowerCase())
            ?? getOwnRecordValue(MOOD_VALENCE_MAP, rawMood);
          if (val !== undefined) {
            map.set(date, val);
            dayObserved += 1;
          }
        }
      } else if (dim === 'sleep') {
        const rec = sleepByDate.get(date);
        const mins = rec ? resolveSleepMinutes(rec) : 0;
        if (mins > 0) {
          map.set(date, mins);
          dayObserved += 1;
        }
      } else if (dim === 'diet') {
        const recs = dietByDate.get(date);
        if (recs && recs.length > 0) {
          map.set(date, deriveDietScore(recs));
          dayObserved += 1;
        }
      } else if (dim === 'water') {
        const ratio = waterByDate.get(date);
        if (ratio !== undefined) {
          map.set(date, ratio);
          dayObserved += 1;
        }
      } else if (dim === 'focus') {
        const mins = focusByDate.get(date);
        if (mins !== undefined && mins > 0) {
          map.set(date, mins);
          dayObserved += 1;
        }
      } else if (dim === 'habits') {
        const recs = habitsByDate.get(date);
        if (recs && recs.length > 0) {
          map.set(date, recs.filter((r) => r.completed).length);
          dayObserved += 1;
        }
      }
    }
    if (dayObserved >= 2) {
      validSampleDays += 1;
    }
  }

  const dimensionCoverage: Record<string, number> = {};
  for (const dim of dimensions) {
    dimensionCoverage[dim] = series.get(dim)!.size;
  }

  // 强制诚实守卫：有效交叉同日样本不足 5 天绝不硬凑规律
  if (validSampleDays < MIN_RELIABLE_SAMPLE_DAYS) {
    return {
      startDate,
      endDate,
      dimensions: [...dimensions],
      validSampleDays,
      dataSufficiency: 'insufficient',
      dimensionCoverage,
      correlations: [],
      honestyNote: `有效样本不足 5 天，暂不能得出可靠规律（${startDate} 至 ${endDate} 仅有 ${validSampleDays} 天同时包含至少两个维度的记录）。`,
    };
  }

  const correlations: ComputedCorrelationBundle['correlations'] = [];
  for (let i = 0; i < dimensions.length; i += 1) {
    for (let j = i + 1; j < dimensions.length; j += 1) {
      const dimA = dimensions[i];
      const dimB = dimensions[j];
      const mapA = series.get(dimA)!;
      const mapB = series.get(dimB)!;
      const xs: number[] = [];
      const ys: number[] = [];
      const evidenceDates: string[] = [];
      for (const [date, valA] of mapA) {
        const valB = mapB.get(date);
        if (valB !== undefined) {
          xs.push(valA);
          ys.push(valB);
          evidenceDates.push(date);
        }
      }
      if (xs.length < MIN_RELIABLE_SAMPLE_DAYS) {
        continue;
      }
      const pearsonR = computePearson(xs, ys);
      const absR = pearsonR === null ? 0 : Math.abs(pearsonR);
      const strength =
        pearsonR === null
          ? 'none'
          : absR >= 0.7
            ? 'strong'
            : absR >= 0.4
              ? 'moderate'
              : absR >= 0.2
                ? 'weak'
                : 'negligible';
      const direction: 'positive' | 'negative' | 'neutral' =
        pearsonR !== null && pearsonR > 0.1
          ? 'positive'
          : pearsonR !== null && pearsonR < -0.1
            ? 'negative'
            : 'neutral';
      const labelA = DIMENSION_LABELS[dimA];
      const labelB = DIMENSION_LABELS[dimB];
      const summary =
        pearsonR === null
          ? `${labelA}与${labelB}有 ${xs.length} 天同日记录，但数值基本无波动，暂无法判断变化方向。`
          : `${labelA}与${labelB}在 ${xs.length} 天同日记录中呈现${
              direction === 'positive' ? '同步上升趋势' : direction === 'negative' ? '反向变化趋势' : '平缓无明显关联'
            }。`;
      correlations.push({
        dimensionA: dimA,
        dimensionB: dimB,
        sampleDays: xs.length,
        pearsonR,
        direction,
        strength,
        evidenceDates,
        summary,
      });
    }
  }

  const dataSufficiency: 'insufficient' | 'limited' | 'sufficient' =
    correlations.length === 0
      ? 'insufficient'
      : validSampleDays >= 14
        ? 'sufficient'
        : 'limited';
  return {
    startDate,
    endDate,
    dimensions: [...dimensions],
    validSampleDays,
    dataSufficiency,
    dimensionCoverage,
    correlations,
    honestyNote:
      correlations.length === 0
        ? `共有 ${validSampleDays} 天多项记录，但任意两项间重叠不足 ${MIN_RELIABLE_SAMPLE_DAYS} 天，暂不便总结规律。`
        : `基于 ${validSampleDays} 天同日有效样本（${dataSufficiency === 'sufficient' ? '样本较充足' : '样本偏少仅供参考'}）；同步变化不代表因果关系。`,
  };
};

/**
 * 供适配器 `ai.correlatePatterns` 直接调用的 5 天硬门槛关联报告生成器。
 */
export const computeMobileCorrelationReport = (
  snapshot: DBData,
  anchorDate: string,
  days = 14,
): MobileCorrelationReport => {
  const lookbackDays = Math.max(1, Math.min(365, Math.floor(days)));
  const startDate = addCalendarDays(anchorDate, -(lookbackDays - 1));
  const bundle = computeCorrelationBundle(
    snapshot,
    ['sleep', 'focus', 'mood', 'water', 'habits', 'diet'],
    startDate,
    anchorDate,
  );
  const eligible =
    bundle.validSampleDays >= MIN_RELIABLE_SAMPLE_DAYS && bundle.correlations.length > 0;
  const metrics: MobileCorrelationMetric[] = eligible
    ? bundle.correlations.slice(0, 6).map((c) => ({
        id: `${c.dimensionA}-${c.dimensionB}`,
        title: `${DIMENSION_LABELS[c.dimensionA]}与${DIMENSION_LABELS[c.dimensionB]}`,
        sampleDays: c.sampleDays,
        summary: c.summary,
        direction: c.direction,
        evidenceDates: c.evidenceDates,
      }))
    : [];

  return {
    anchorDate,
    lookbackDays,
    validSampleDays: bundle.validSampleDays,
    minRequiredDays: 5,
    eligible,
    notice: eligible ? bundle.honestyNote : `有效同日交叉样本仅 ${bundle.validSampleDays} 天，不足 5 天暂不下结论。`,
    metrics,
  };
};

export const createSignatureTools = (): MobileRegisteredTool[] => [
  {
    definition: {
      name: 'planning.get_energy_budget',
      description: '计算日期区间（最多14天）每日可用专注预算、课表负荷与精力状态。',
      parameters: {
        type: 'object',
        properties: {
          startDate: { type: 'string' },
          endDate: { type: 'string' },
        },
      },
    },
    riskTier: 'read',
    readOnly: true,
    validateArgs: (args) => {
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
      return { ok: true, normalized: args };
    },
    execute: async (args, ctx) => {
      const snapshot = await ctx.internals.collections.getSnapshot();
      const startDate = isValidIsoDate(args.startDate)
        ? args.startDate
        : args.startDate === undefined && isValidIsoDate(args.endDate) && args.endDate < ctx.logicalToday
          ? args.endDate
          : ctx.logicalToday;
      const rawEnd = isValidIsoDate(args.endDate) ? args.endDate : addCalendarDays(startDate, 6);
      const maxEnd = addCalendarDays(startDate, MAX_BUDGET_RANGE_DAYS - 1);
      const endDate = rawEnd > maxEnd ? maxEnd : rawEnd;
      const days = enumerateDates(startDate, endDate).map((date) =>
        computeEnergyBudgetForDate(snapshot, date),
      );
      const sleepCtx = deriveSleepContextForDate(snapshot.sleepRecords ?? [], startDate);
      const { peakHours, peakWindowLabel } = extractPeakFocusWindow(snapshot.focusLogs ?? []);
      return {
        kind: 'ok',
        data: {
          startDate,
          endDate,
          dayCount: days.length,
          energyLevel: sleepCtx.energyLevel,
          recommendedFocusCapMinutes: sleepCtx.capMinutes,
          peakHours,
          peakWindowLabel,
          days,
        },
        summary: `已测算 ${startDate} 至 ${endDate}（共 ${days.length} 天）精力预算，黄金窗口 ${peakWindowLabel}，今日可用专注 ${days[0]?.availableFocusMinutes ?? 0} 分钟。`,
      };
    },
  },
  {
    definition: {
      name: 'patterns.correlate',
      description: '跨维度按日对齐分析关联趋势（有效同日样本不足 5 天则拒绝下结论）。',
      parameters: {
        type: 'object',
        required: ['dimensions'],
        properties: {
          dimensions: {
            type: 'array',
            minItems: 2,
            items: { type: 'string', enum: [...CORRELATION_DIMENSIONS] },
          },
          startDate: { type: 'string' },
          endDate: { type: 'string' },
        },
      },
    },
    riskTier: 'read',
    readOnly: true,
    validateArgs: (args) => {
      if (!Array.isArray(args.dimensions)) {
        return { ok: false, error: 'dimensions 必须是维度数组' };
      }
      const unique: CorrelationDimension[] = [];
      for (const raw of args.dimensions) {
        if (typeof raw !== 'string' || !DIMENSION_SET.has(raw)) {
          return { ok: false, error: `不支持的维度：${String(raw)}` };
        }
        if (!unique.includes(raw as CorrelationDimension)) {
          unique.push(raw as CorrelationDimension);
        }
      }
      if (unique.length < 2) {
        return { ok: false, error: 'dimensions 至少需要 2 个不同维度' };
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
      if (
        typeof args.startDate === 'string'
        && typeof args.endDate === 'string'
        && diffCalendarDays(args.startDate, args.endDate) + 1 > MAX_CORRELATE_RANGE_DAYS
      ) {
        return { ok: false, error: `日期跨度不能超过 ${MAX_CORRELATE_RANGE_DAYS} 天` };
      }
      return { ok: true, normalized: { ...args, dimensions: unique } };
    },
    execute: async (args, ctx) => {
      const snapshot = await ctx.internals.collections.getSnapshot();
      const dimensions = args.dimensions as CorrelationDimension[];
      const endDate = isValidIsoDate(args.endDate) ? args.endDate : ctx.logicalToday;
      const startDate = isValidIsoDate(args.startDate) ? args.startDate : addCalendarDays(endDate, -29);
      const bundle = computeCorrelationBundle(snapshot, dimensions, startDate, endDate);
      return {
        kind: 'ok',
        data: {
          ...bundle,
          minRequiredDays: MIN_RELIABLE_SAMPLE_DAYS,
        },
        summary: bundle.honestyNote,
      };
    },
  },
];
