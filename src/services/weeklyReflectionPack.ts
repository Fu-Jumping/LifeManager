import type { DBData, ReflectionLetter } from '../types';
import type {
  AIReflectionCoverage,
  AIReflectionLastWeek,
  AIReflectionLastWeekAudit,
  WeeklyReflectionPack,
  WeeklyReflectionPackOptions,
} from '../types/ai';
import {
  summarizeSleepTrend,
  summarizeWaterTrend,
  summarizeDietTrend,
} from './wellnessTrends';
import { buildTaskRangeSummary } from './recurringTaskRangeSummary';

export type {
  WeeklyReflectionPack,
  WeeklyReflectionPackOptions,
};

const roundCoverage = (ratio: number): number => Math.round(ratio * 100) / 100;

const countDistinctDaysInWeek = (dates: string[], weekStart: string, weekEnd: string): number =>
  new Set(dates.filter((date) => date >= weekStart && date <= weekEnd)).size;

const resolveLastWeekReflection = (
  snapshot: DBData,
  weekStart: string,
): ReflectionLetter | undefined => {
  // 上一份复盘 = 窗口终点严格早于当前窗口起点的最近一封（窗口不重叠）；
  // 对自然周存量信与旧的 weekStart 比较等价，滚动窗口下可排除与本次窗口重叠的近期信。
  const activeLetters = (snapshot.reflectionLetters ?? []).filter(
    (letter) => !letter.deletedAt && letter.weekEnd < weekStart,
  );

  return activeLetters.reduce<ReflectionLetter | undefined>(
    (latest, letter) => (!latest || letter.weekEnd > latest.weekEnd ? letter : latest),
    undefined,
  );
};

const resolveLastWeekTaskStatus = (
  snapshot: DBData,
  lastLetter: ReflectionLetter,
): AIReflectionLastWeek['taskStatus'] => {
  const confirmedTaskId = lastLetter.suggestedAction.confirmedTaskId;
  if (!confirmedTaskId) {
    return 'missing';
  }

  const task = snapshot.tasks.find((item) => item.id === confirmedTaskId);
  if (!task || task.deletedAt) {
    return 'missing';
  }

  return task.status === 'completed' ? 'completed' : 'open';
};

const isTaskCreateRollbackPayload = (
  undoPayload: unknown,
  confirmedTaskId: string,
): boolean => {
  if (!undoPayload || typeof undoPayload !== 'object' || Array.isArray(undoPayload)) {
    return false;
  }

  const payload = undoPayload as Record<string, unknown>;
  return payload.kind === 'create-rollback'
    && payload.domain === 'task'
    && payload.recordId === confirmedTaskId;
};

const resolveLastWeekAudit = (
  snapshot: DBData,
  lastLetter: ReflectionLetter,
): AIReflectionLastWeekAudit => {
  const actionTitle = lastLetter.suggestedAction.rewrittenTitle
    ?? lastLetter.suggestedAction.title;
  const actionStatus = lastLetter.suggestedAction.status;
  const confirmedTaskId = lastLetter.suggestedAction.confirmedTaskId;
  const confirmed = (actionStatus === 'confirmed' || actionStatus === 'rewritten')
    && Boolean(confirmedTaskId);

  if (!confirmed || !confirmedTaskId) {
    return {
      total: 1,
      confirmedCount: 0,
      completedCount: 0,
      notDoneItems: [actionTitle],
      aiUndoneItems: [],
    };
  }

  const task = snapshot.tasks.find((item) => item.id === confirmedTaskId);
  if (task && !task.deletedAt) {
    return {
      total: 1,
      confirmedCount: 1,
      completedCount: task.status === 'completed' ? 1 : 0,
      notDoneItems: task.status === 'completed' ? [] : [actionTitle],
      aiUndoneItems: [],
    };
  }

  const aiUndone = (snapshot.aiActionExecutions ?? []).some((execution) => (
    Boolean(execution.undoneAt)
    && !execution.clearedAt
    && isTaskCreateRollbackPayload(execution.undoPayload, confirmedTaskId)
  ));

  return {
    total: 1,
    confirmedCount: 1,
    completedCount: 0,
    notDoneItems: aiUndone ? [] : [actionTitle],
    aiUndoneItems: aiUndone ? [actionTitle] : [],
  };
};

export const buildWeeklyReflectionPack = (
  snapshot: DBData,
  options: WeeklyReflectionPackOptions,
): WeeklyReflectionPack => {
  const { weekStart, weekEnd } = options;
  const includeJournalExcerpts = options.includeJournalExcerpts === true;

  const rangeTasks = buildTaskRangeSummary(snapshot, { startDate: weekStart, endDate: weekEnd });
  const taskCompletionRate = rangeTasks.total > 0
    ? Math.round((rangeTasks.completed / rangeTasks.total) * 100)
    : 0;

  const weekFocusLogs = (snapshot.focusLogs ?? []).filter(
    (log) => !log.deletedAt && log.date >= weekStart && log.date <= weekEnd,
  );
  const focusTotalMinutes = weekFocusLogs.reduce((total, log) => total + log.duration, 0);
  const focusDays = new Set(weekFocusLogs.map((log) => log.date)).size;

  const weekHabitRecords = (snapshot.habitRecords ?? []).filter(
    (record) => !record.deletedAt
      && record.completed
      && record.date >= weekStart
      && record.date <= weekEnd,
  );
  const habitDays = new Set(weekHabitRecords.map((record) => record.date)).size;

  const journalEntries = Object.entries(snapshot.journals ?? {})
    .filter(([date, journal]) => date >= weekStart && date <= weekEnd && journal.lifeLog?.trim())
    .map(([date, journal]) => ({
      date,
      length: journal.lifeLog.length,
      ...(includeJournalExcerpts ? { excerpt: journal.lifeLog.slice(0, 120) } : {}),
    }))
    .sort((left, right) => left.date.localeCompare(right.date));

  const sleepSummary = summarizeSleepTrend(snapshot.sleepRecords ?? [], weekEnd);
  const waterSummary = summarizeWaterTrend(snapshot.waterRecords ?? [], weekEnd);
  const dietSummary = summarizeDietTrend(snapshot.dietRecords ?? [], weekEnd);

  const memoryCardTitles = (snapshot.aiMemoryCards ?? [])
    .filter((card) => card.status === 'active' && !card.deletedAt)
    .map((card) => card.title);

  const lastLetter = resolveLastWeekReflection(snapshot, weekStart);
  const lastWeek: AIReflectionLastWeek | null = lastLetter
    ? {
      letterId: lastLetter.id,
      actionTitle: lastLetter.suggestedAction.rewrittenTitle ?? lastLetter.suggestedAction.title,
      actionStatus: lastLetter.suggestedAction.status,
      ...(lastLetter.suggestedAction.confirmedTaskId
        ? { confirmedTaskId: lastLetter.suggestedAction.confirmedTaskId }
        : {}),
      taskStatus: resolveLastWeekTaskStatus(snapshot, lastLetter),
      audit: resolveLastWeekAudit(snapshot, lastLetter),
    }
    : null;

  const coverage: AIReflectionCoverage = {
    task: roundCoverage(rangeTasks.total > 0 ? 1 : 0),
    focus: roundCoverage(focusDays / 7),
    sleep: roundCoverage(
      countDistinctDaysInWeek(
        (snapshot.sleepRecords ?? []).filter((record) => !record.deletedAt).map((record) => record.date),
        weekStart,
        weekEnd,
      ) / 7,
    ),
    diet: roundCoverage(
      countDistinctDaysInWeek(
        (snapshot.dietRecords ?? []).filter((record) => !record.deletedAt).map((record) => record.date),
        weekStart,
        weekEnd,
      ) / 7,
    ),
    water: roundCoverage(
      countDistinctDaysInWeek(
        (snapshot.waterRecords ?? []).filter((record) => !record.deletedAt).map((record) => record.date),
        weekStart,
        weekEnd,
      ) / 7,
    ),
    habit: roundCoverage(habitDays / 7),
    journal: roundCoverage(journalEntries.length / 7),
  };

  const derivedFrom = ['tasks'];
  if (focusDays > 0) {
    derivedFrom.push('focusLogs');
  }
  if (coverage.sleep > 0) {
    derivedFrom.push('sleepRecords');
  }
  if (coverage.diet > 0) {
    derivedFrom.push('dietRecords');
  }
  if (coverage.water > 0) {
    derivedFrom.push('waterRecords');
  }
  if (coverage.habit > 0) {
    derivedFrom.push('habitRecords');
  }
  if (journalEntries.length > 0) {
    derivedFrom.push('journals');
  }
  if (memoryCardTitles.length > 0) {
    derivedFrom.push('aiMemoryCards');
  }

  return {
    weekStart,
    weekEnd,
    coverage,
    derivedFrom,
    taskSummary: `本周任务 ${rangeTasks.total} 项，完成 ${rangeTasks.completed} 项，跳过 ${rangeTasks.skipped} 项，完成率 ${taskCompletionRate}%`,
    focusSummary: focusTotalMinutes > 0
      ? `本周专注 ${focusTotalMinutes} 分钟（约 ${(focusTotalMinutes / 60).toFixed(1)} 小时），覆盖 ${focusDays} 天`
      : '本周没有专注记录',
    sleepSummary: sleepSummary.summary,
    dietSummary: dietSummary.summary,
    waterSummary: waterSummary.summary,
    habitSummary: weekHabitRecords.length > 0
      ? `本周习惯打卡 ${weekHabitRecords.length} 次，覆盖 ${habitDays} 天`
      : '本周没有习惯打卡记录',
    journalMeta: {
      count: journalEntries.length,
      entries: journalEntries,
    },
    memoryCardTitles,
    lastWeek,
  };
};
