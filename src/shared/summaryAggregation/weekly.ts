import type { DBData, Task, WeeklyReview } from '../../types';
import { getProjectStatus, isProjectTask } from '../../services/projectRules';
import { getTaskDateRangeViews } from '../../services/recurringTaskRangeSummary';
import { isValidCalendarDate } from '../../utils/logicalDate';
import { resolveWeeklyReflectionExportSummary } from '../../utils/weeklyReflectionExport';
import { extractLocalMediaPathsFromMarkdown } from './daily';
import { buildPeriodAggregationCore } from './periodCore';
import type { SummaryAggregationOptions, WeeklySummaryExportPayload } from './types';
import { resolveWeekBoundsYmd, shiftCalendarDate } from './windowRules';

export const NEXT_WEEK_PLAN_NOTES_HEADER = '补充说明：';
const NEXT_WEEK_NOTES_HEADER_LINE_REGEX = /^补充说明：[ \t]*(?:\r?\n|$)/m;
const NEXT_WEEK_TASK_LINE_REGEX = /^-\s\[(?:\d{2}-\d{2}|待定)\]\s+/;
const NEXT_WEEK_TASK_LINE_CAPTURE_REGEX = /^-\s\[(\d{2}-\d{2}|待定)\]\s+(.+)$/;

export interface SavedNextWeekTaskDraft {
  key: string;
  dateLabel: string;
  title: string;
}

export interface WeeklySnapshotFallbackParams {
  allowSnapshot: boolean;
  snapshot: WeeklyReview['statsSnapshot'] | undefined;
  liveFocusMinutes: number;
  hasLiveFocus: boolean;
  completedTasks: number;
  activeTaskTotal: number;
  completionRate: number;
}

export interface WeeklySnapshotFallbackResult {
  resolvedFocusTime: number;
  resolvedCompletedTasks: number;
  resolvedCompletionRate: number;
  completionDetail: string;
  isUsingSnapshot: boolean;
}

/**
 * DC-13：共享历史周快照回退算法，供 WeeklyReviewModal、Statistics 导出与 AI 同口径消费。
 */
export function resolveWeeklySnapshotFallback(
  params: WeeklySnapshotFallbackParams,
): WeeklySnapshotFallbackResult {
  const {
    allowSnapshot,
    snapshot,
    liveFocusMinutes,
    hasLiveFocus,
    completedTasks,
    activeTaskTotal,
    completionRate,
  } = params;
  const effectiveSnapshot = allowSnapshot ? snapshot : undefined;
  const hasLiveTasks = activeTaskTotal > 0;
  const isUsingFocusSnapshot = Boolean(
    effectiveSnapshot && !hasLiveFocus && effectiveSnapshot.totalFocusMinutes > 0,
  );
  const isUsingTaskSnapshot = Boolean(
    effectiveSnapshot
    && !hasLiveTasks
    && (effectiveSnapshot.completedTasks > 0 || effectiveSnapshot.completionRate > 0),
  );
  const resolvedFocusTime = isUsingFocusSnapshot
    ? effectiveSnapshot!.totalFocusMinutes
    : liveFocusMinutes;
  const resolvedCompletedTasks = isUsingTaskSnapshot
    ? effectiveSnapshot!.completedTasks
    : completedTasks;
  const resolvedCompletionRate = isUsingTaskSnapshot
    ? effectiveSnapshot!.completionRate
    : completionRate;
  const completionDetail = isUsingTaskSnapshot
    ? (resolvedCompletedTasks > 0 ? `完成 ${resolvedCompletedTasks} 项（历史快照）` : '来自历史快照')
    : `${resolvedCompletedTasks}/${activeTaskTotal} 项`;

  return {
    resolvedFocusTime,
    resolvedCompletedTasks,
    resolvedCompletionRate,
    completionDetail,
    isUsingSnapshot: isUsingFocusSnapshot || isUsingTaskSnapshot,
  };
}

const findNotesHeaderRange = (raw: string): { start: number; end: number } | null => {
  const match = NEXT_WEEK_NOTES_HEADER_LINE_REGEX.exec(raw);
  if (!match || match.index === undefined) {
    return null;
  }
  return { start: match.index, end: match.index + match[0].length };
};

export function buildNextWeekTaskDraft(tasks: readonly Task[]): string {
  return tasks
    .map((task) => {
      const taskDate = task.startDate || task.planDate;
      const trimmed = typeof taskDate === 'string' ? taskDate.trim() : '';
      const label = isValidCalendarDate(trimmed) ? trimmed.slice(5, 10) : '待定';
      return `- [${label}] ${task.title}`;
    })
    .join('\n');
}

export function parseNextWeekPlanNotes(value?: string): string {
  const raw = typeof value === 'string' ? value.trim() : '';
  if (!raw) {
    return '';
  }

  const headerRange = findNotesHeaderRange(raw);
  if (headerRange) {
    return raw.slice(headerRange.end).trim();
  }

  const lines = raw.split(/\r?\n/);
  const hasTaskLines = lines.some((line) => NEXT_WEEK_TASK_LINE_REGEX.test(line.trim()));
  if (!hasTaskLines) {
    return raw;
  }

  return lines
    .filter((line) => !NEXT_WEEK_TASK_LINE_REGEX.test(line.trim()))
    .join('\n')
    .trim();
}

export function buildNextWeekPlanDocument(tasks: readonly Task[], notes: string): string {
  const taskDraft = buildNextWeekTaskDraft(tasks);
  const trimmedNotes = typeof notes === 'string' ? notes.trim() : '';

  if (taskDraft && trimmedNotes) {
    return `${taskDraft}\n\n${NEXT_WEEK_PLAN_NOTES_HEADER}\n${trimmedNotes}`;
  }

  if (taskDraft) {
    return taskDraft;
  }

  if (trimmedNotes) {
    return `${NEXT_WEEK_PLAN_NOTES_HEADER}\n${trimmedNotes}`;
  }

  return '';
}

export function parseNextWeekPlanTaskDrafts(value?: string): SavedNextWeekTaskDraft[] {
  const raw = typeof value === 'string' ? value.trim() : '';
  if (!raw) {
    return [];
  }

  const headerRange = findNotesHeaderRange(raw);
  const taskSection = headerRange ? raw.slice(0, headerRange.start) : raw;

  return taskSection
    .split(/\r?\n/)
    .map((line, index) => {
      const match = line.trim().match(NEXT_WEEK_TASK_LINE_CAPTURE_REGEX);
      if (!match) {
        return null;
      }
      const title = match[2]!.trim();
      return {
        key: `${index}-${match[1]}-${title}`,
        dateLabel: match[1]!,
        title,
      } satisfies SavedNextWeekTaskDraft;
    })
    .filter((item): item is SavedNextWeekTaskDraft => item !== null);
}

export function resolveNextWeekTasksForWindow(
  data: DBData,
  weekStart: string,
  startOfWeek: 0 | 1,
  dayStartHour = 0,
): Task[] {
  if (!isValidCalendarDate(weekStart) || !Array.isArray(data?.tasks)) {
    return [];
  }
  const nextStartStr = shiftCalendarDate(weekStart, 7);
  const nextEndStr = shiftCalendarDate(weekStart, 13);
  if (!isValidCalendarDate(nextStartStr) || !isValidCalendarDate(nextEndStr)) {
    return [];
  }

  return getTaskDateRangeViews(
    {
      tasks: data.tasks,
      taskOccurrences: Array.isArray(data.taskOccurrences) ? data.taskOccurrences : [],
      settings: data.settings,
    },
    {
      startDate: nextStartStr,
      endDate: nextEndStr,
      startOfWeek,
      dayStartHour,
    },
  )
    .filter((task) => {
      if (!task || task.deletedAt) return false;
      if (isProjectTask(task)) {
        const status = getProjectStatus(task, nextEndStr, dayStartHour);
        if (status === 'paused') return false;
      }
      return true;
    })
    .sort((a, b) => {
      const dateA = a.startDate || a.planDate || '';
      const dateB = b.startDate || b.planDate || '';
      if (dateA !== dateB) return dateA.localeCompare(dateB);
      const completedA = a.status === 'completed' ? 1 : 0;
      const completedB = b.status === 'completed' ? 1 : 0;
      return completedA - completedB;
    });
}

export function buildWeeklySummaryPayload(
  data: DBData,
  startDate: string,
  endDate: string,
  opts?: SummaryAggregationOptions,
): WeeklySummaryExportPayload {
  const core = buildPeriodAggregationCore({
    data,
    startDate,
    endDate,
    mode: 'weekly',
    opts,
  });

  if (!core.valid) {
    return {
      startDate: core.startDate,
      endDate: core.endDate,
      effectiveEndDate: core.effectiveEndDate,
      dayStartHour: core.dayStartHour,
      startOfWeek: core.startOfWeek,
      logicalToday: core.logicalToday,
      username: core.username,
      stats: core.stats,
      dailyFocus: core.dailyFocus,
      tagDistribution: core.tagDistribution,
      habits: core.habits,
      sleepStats: core.sleepStats,
      dietStats: core.dietStats,
      reviewContent: opts?.overrides?.reviewContent ?? '',
      nextWeekPlan: opts?.overrides?.nextWeekPlan ?? '',
      progressTasks: core.progressTasks,
      activeProjectCount: core.activeProjectCount,
      aiReflection: undefined,
      usedSnapshotFallback: false,
      mediaPaths: [],
    };
  }

  const safeReviews = Array.isArray(data?.weeklyReviews) ? data.weeklyReviews : [];
  const matchingReview = safeReviews.find(
    (review) =>
      Boolean(review)
      && !review.deletedAt
      && review.startDate === core.startDate
      && review.endDate === core.endDate,
  );

  // DC-13：历史只读周锚点严格对齐 realCurrentWeekStart（由 logicalToday + startOfWeek 计算）
  const currentWeekBounds = resolveWeekBoundsYmd(core.logicalToday, core.startOfWeek);
  const isHistoricalWeek = Boolean(currentWeekBounds && core.startDate < currentWeekBounds.startDate);
  const allowSnapshot = opts?.overrides?.allowSnapshotFallback ?? isHistoricalWeek;

  const snapshotResolved = resolveWeeklySnapshotFallback({
    allowSnapshot,
    snapshot: matchingReview?.statsSnapshot,
    liveFocusMinutes: core.liveFocusMinutes,
    hasLiveFocus: core.hasLiveFocus,
    completedTasks: core.completedTasks,
    activeTaskTotal: core.activeTaskTotal,
    completionRate: core.completionRate,
  });

  const resolvedAvgFocus = core.elapsedDaysCount > 0
    ? Math.round(snapshotResolved.resolvedFocusTime / core.elapsedDaysCount)
    : 0;

  const reviewContent = opts?.overrides?.reviewContent !== undefined
    ? opts.overrides.reviewContent
    : (typeof matchingReview?.content === 'string' ? matchingReview.content : '');

  let nextWeekPlan: string;
  if (opts?.overrides?.nextWeekPlan !== undefined) {
    nextWeekPlan = opts.overrides.nextWeekPlan;
  } else if (isHistoricalWeek && typeof matchingReview?.nextWeekPlan === 'string' && matchingReview.nextWeekPlan.trim()) {
    nextWeekPlan = matchingReview.nextWeekPlan.trim();
  } else {
    const nextWeekTasks = resolveNextWeekTasksForWindow(
      data,
      core.startDate,
      core.startOfWeek,
      core.dayStartHour,
    );
    const savedNotes = parseNextWeekPlanNotes(matchingReview?.nextWeekPlan);
    nextWeekPlan = buildNextWeekPlanDocument(nextWeekTasks, savedNotes);
  }

  const aiReflection = resolveWeeklyReflectionExportSummary(
    data?.reflectionLetters,
    core.startDate,
    core.endDate,
  );

  const mediaPaths = extractLocalMediaPathsFromMarkdown(`${reviewContent}\n${nextWeekPlan}`);

  return {
    startDate: core.startDate,
    endDate: core.endDate,
    effectiveEndDate: core.effectiveEndDate,
    dayStartHour: core.dayStartHour,
    startOfWeek: core.startOfWeek,
    logicalToday: core.logicalToday,
    username: core.username,
    stats: {
      totalFocus: snapshotResolved.resolvedFocusTime,
      avgFocus: resolvedAvgFocus,
      completionRate: `${snapshotResolved.resolvedCompletionRate}%`,
      completionDetail: snapshotResolved.completionDetail,
      elapsedDays: core.elapsedDaysCount,
    },
    dailyFocus: core.dailyFocus,
    tagDistribution: core.tagDistribution,
    habits: core.habits,
    sleepStats: core.sleepStats,
    dietStats: core.dietStats,
    reviewContent,
    nextWeekPlan,
    progressTasks: core.progressTasks,
    activeProjectCount: core.activeProjectCount,
    aiReflection,
    usedSnapshotFallback: snapshotResolved.isUsingSnapshot,
    mediaPaths,
  };
}
