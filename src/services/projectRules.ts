import { clampDaysCount } from '../utils/dayCountProgress';
import { diffCalendarDaysUtc, formatLocalDateFromIso, formatLogicalDate, parseStrictDateInput } from '../utils/logicalDate';
import { toMinutes } from '../utils/progressTime';
import type {
  ProjectKind,
  ProjectManualStatus,
  ProjectMeta,
  ProjectTask,
  ProjectStatus,
  Task,
} from '../types';

const DAY_UNIT = '\u5929';

export const PROJECT_KIND_META: Record<ProjectKind, { label: string }> = {
  stage: { label: '\u9636\u6bb5\u578b\u9879\u76ee' },
  continuous: { label: '\u6301\u7eed\u578b\u9879\u76ee' },
};

export const PROJECT_STATUS_META: Record<ProjectStatus, { label: string; color: string }> = {
  not_started: { label: '\u672a\u5f00\u59cb', color: 'default' },
  in_progress: { label: '\u8fdb\u884c\u4e2d', color: 'processing' },
  paused: { label: '\u6401\u7f6e', color: 'warning' },
  completed: { label: '\u5b8c\u6210', color: 'success' },
};

function projectMetaEquals(a?: ProjectMeta, b?: ProjectMeta): boolean {
  return (
    a?.kind === b?.kind &&
    a?.status === b?.status &&
    a?.manualStatus === b?.manualStatus &&
    a?.completedAt === b?.completedAt &&
    a?.reopenedAt === b?.reopenedAt &&
    a?.completionSource === b?.completionSource &&
    a?.completedProgressSnapshot?.currentBase === b?.completedProgressSnapshot?.currentBase &&
    a?.completedProgressSnapshot?.totalBase === b?.completedProgressSnapshot?.totalBase
  );
}

function normalizeManualStatus(status?: ProjectManualStatus | null): ProjectManualStatus | null {
  return status === 'not_started' || status === 'paused' ? status : null;
}

function hasProgressRegressedSinceCompletion(
  projectMeta: ProjectMeta | undefined,
  currentBase: number,
  totalBase: number,
): boolean {
  const snap = projectMeta?.completedProgressSnapshot;
  if (!snap) return false;
  return currentBase < snap.currentBase || totalBase > snap.totalBase;
}

export function resolveProjectStartDate(task: Task, dayStartHour = 0): string | undefined {
  const validStartDate = task.startDate ? parseStrictDateInput(task.startDate)?.format('YYYY-MM-DD') : undefined;
  if (validStartDate) return validStartDate;
  const validPlanDate = task.planDate ? parseStrictDateInput(task.planDate)?.format('YYYY-MM-DD') : undefined;
  if (validPlanDate) return validPlanDate;
  if (!task.createdAt) return undefined;
  const resolved = formatLocalDateFromIso(task.createdAt, dayStartHour);
  return resolved || undefined;
}

function getProjectStartDate(task: Task, dayStartHour = 0): string | undefined {
  return resolveProjectStartDate(task, dayStartHour);
}

function isCalendarDateBefore(targetDate: string, startDate?: string): boolean {
  if (!startDate) return false;
  const diff = diffCalendarDaysUtc(startDate, targetDate);
  if (diff !== null) {
    return diff < 0;
  }
  const target = parseStrictDateInput(targetDate);
  const start = parseStrictDateInput(startDate);
  return Boolean(target && start && target.isBefore(start, 'day'));
}

function getProjectTargetSnapshot(task: Task, date: string, dayStartHour = 0) {
  const cfg = task.progressConfig;
  if (!cfg) {
    return {
      currentBase: 0,
      totalBase: 0,
      normalizedCurrentCount: undefined as number | undefined,
    };
  }

  if (cfg.type === 'time') {
    if (cfg.unit === DAY_UNIT) {
      const startDate = getProjectStartDate(task, dayStartHour);
      const beforeStart = isCalendarDateBefore(date, startDate);
      const persistedDays = Number.isFinite(Number(cfg.currentCount))
        ? Math.max(0, Math.round(Number(cfg.currentCount)))
        : 0;
      // Q11（LM-006）：调大 dayStartHour、向西跨时区或时钟回拨时不得在读取/同步路径破坏性截断已存历史进度
      return {
        currentBase: beforeStart ? 0 : persistedDays,
        totalBase: cfg.total || 0,
        normalizedCurrentCount: cfg.currentCount,
      };
    }

    return {
      currentBase: Math.round(task.timeSpent || 0),
      totalBase: toMinutes(cfg.total || 0, cfg.unit),
      normalizedCurrentCount: cfg.currentCount,
    };
  }

  if (cfg.unit === DAY_UNIT) {
    const startDate = getProjectStartDate(task, dayStartHour);
    const beforeStart = isCalendarDateBefore(date, startDate);
    const persistedDays = Number.isFinite(Number(cfg.currentCount))
      ? Math.max(0, Math.round(Number(cfg.currentCount)))
      : 0;
    return {
      currentBase: beforeStart ? 0 : persistedDays,
      totalBase: cfg.total || 0,
      normalizedCurrentCount: cfg.currentCount,
    };
  }

  return {
    currentBase: cfg.currentCount || 0,
    totalBase: cfg.total || 0,
    normalizedCurrentCount: cfg.currentCount,
  };
}

/** 判断天数型项目的已保存进度是否暂时超出当前逻辑日历跨度（仅用于展示提醒，不修改持久化数值）。 */
export function isDayProjectAheadOfLogicalDate(
  task: Task,
  date: string,
  dayStartHour = 0,
): boolean {
  if (!isProjectTask(task) || task.progressConfig?.unit !== DAY_UNIT) {
    return false;
  }
  const startDate = getProjectStartDate(task, dayStartHour);
  if (isCalendarDateBefore(date, startDate)) {
    return false;
  }
  const persistedDays = Number.isFinite(Number(task.progressConfig.currentCount))
    ? Math.max(0, Math.round(Number(task.progressConfig.currentCount)))
    : 0;
  return persistedDays > clampDaysCount(persistedDays, startDate, date);
}

export function isProjectTask(task?: Task | null): task is ProjectTask {
  return !!task && task.dateMode === 'progress' && !!task.progressConfig;
}

export function getProjectKind(task: Task): ProjectKind {
  if (task.projectMeta?.kind === 'stage' || task.projectMeta?.kind === 'continuous') {
    return task.projectMeta.kind;
  }
  return task.endDate ? 'stage' : 'continuous';
}

export function getProjectStatus(
  task: Task,
  date?: string,
  dayStartHour = 0,
): ProjectStatus {
  const effectiveDate = date ?? formatLogicalDate(undefined, dayStartHour);
  if (!isProjectTask(task)) return 'not_started';

  const projectMeta = task.projectMeta;
  const { currentBase, totalBase } = getProjectTargetSnapshot(task, effectiveDate, dayStartHour);
  const reachedTarget = totalBase > 0 && currentBase >= totalBase;

  if (reachedTarget) return 'completed';

  if (
    projectMeta?.status === 'completed' &&
    projectMeta.completedAt &&
    projectMeta.completionSource !== 'auto' &&
    task.status === 'completed' &&
    !hasProgressRegressedSinceCompletion(projectMeta, currentBase, totalBase)
  ) {
    return 'completed';
  }

  const manualStatus = normalizeManualStatus(projectMeta?.manualStatus);
  if (manualStatus) return manualStatus;

  const startDate = getProjectStartDate(task, dayStartHour);
  if (isCalendarDateBefore(effectiveDate, startDate)) {
    return 'not_started';
  }

  return 'in_progress';
}

export function syncProjectTask(
  task: Task,
  date?: string,
  dayStartHour = 0,
): {
  task: Task;
  changed: boolean;
  reopened: boolean;
  autoCompleted: boolean;
} {
  const effectiveDate = date ?? formatLogicalDate(undefined, dayStartHour);
  if (!isProjectTask(task)) {
    return { task, changed: false, reopened: false, autoCompleted: false };
  }

  const prevMeta = task.projectMeta;
  const prevStatus = prevMeta?.status ?? (task.status === 'completed' ? 'completed' : 'not_started');
  const nextStatus = getProjectStatus(task, effectiveDate, dayStartHour);
  const nextKind = getProjectKind(task);
  const { normalizedCurrentCount, currentBase, totalBase } = getProjectTargetSnapshot(task, effectiveDate, dayStartHour);
  const reachedTarget = totalBase > 0 && currentBase >= totalBase;
  const reopened =
    prevStatus === 'completed' &&
    nextStatus === 'in_progress' &&
    (
      prevMeta?.completionSource === 'auto' ||
      task.status !== 'completed' ||
      hasProgressRegressedSinceCompletion(prevMeta, currentBase, totalBase)
    );
  const autoCompleted = prevStatus !== 'completed' && nextStatus === 'completed' && reachedTarget;

  const nextMeta: ProjectMeta = {
    kind: nextKind,
    status: nextStatus,
    manualStatus: nextStatus === 'completed' ? null : normalizeManualStatus(prevMeta?.manualStatus),
    completedAt: prevMeta?.completedAt,
    reopenedAt: prevMeta?.reopenedAt,
    completionSource: prevMeta?.completionSource,
    ...(prevMeta?.completedProgressSnapshot
      ? { completedProgressSnapshot: prevMeta.completedProgressSnapshot }
      : {}),
  };

  if (autoCompleted) {
    nextMeta.completedAt = effectiveDate;
    nextMeta.completionSource = 'auto';
    nextMeta.manualStatus = null;
    delete nextMeta.completedProgressSnapshot;
  } else if (nextStatus === 'completed' && prevStatus !== 'completed') {
    nextMeta.completedAt = prevMeta?.completedAt || effectiveDate;
    nextMeta.completionSource = prevMeta?.completionSource || 'manual';
    nextMeta.manualStatus = null;
  }

  if (reopened) {
    nextMeta.completedAt = undefined;
    nextMeta.reopenedAt = effectiveDate;
    nextMeta.completionSource = undefined;
    delete nextMeta.completedProgressSnapshot;
  } else if (prevStatus === 'completed' && nextStatus !== 'completed') {
    nextMeta.completedAt = undefined;
    nextMeta.completionSource = undefined;
    delete nextMeta.completedProgressSnapshot;
  }

  const projectMetaChanged = !projectMetaEquals(task.projectMeta, nextMeta);
  let nextTask = task;
  const nextTaskStatus = nextStatus === 'completed' ? 'completed' : 'todo';
  if (task.status !== nextTaskStatus || projectMetaChanged) {
    nextTask = {
      ...nextTask,
      status: nextTaskStatus,
      projectMeta: nextMeta,
    };
  }

  if (
    typeof normalizedCurrentCount === 'number' &&
    nextTask.progressConfig &&
    nextTask.progressConfig.currentCount !== normalizedCurrentCount
  ) {
    nextTask = {
      ...nextTask,
      progressConfig: {
        ...nextTask.progressConfig,
        currentCount: normalizedCurrentCount,
      },
    };
  }

  const changed = nextTask !== task || projectMetaChanged;

  return {
    task: changed ? { ...nextTask, updatedAt: task.updatedAt } : task,
    changed,
    reopened,
    autoCompleted,
  };
}

export function applyManualProjectStatus(
  task: Task,
  status: ProjectStatus,
  date?: string,
  dayStartHour = 0,
): Task {
  if (!isProjectTask(task)) return task;

  const effectiveDate = date ?? formatLogicalDate(undefined, dayStartHour);
  const wasCompleted = task.projectMeta?.status === 'completed' || task.status === 'completed';

  const nextMeta: ProjectMeta = {
    kind: getProjectKind(task),
    status,
    manualStatus: status === 'not_started' || status === 'paused' ? status : null,
    completedAt: status === 'completed' ? effectiveDate : undefined,
    reopenedAt: status !== 'completed' && wasCompleted ? effectiveDate : task.projectMeta?.reopenedAt,
    completionSource: status === 'completed' ? 'manual' : undefined,
  };

  if (status === 'completed') {
    const snap = getProjectTargetSnapshot(task, effectiveDate, dayStartHour);
    nextMeta.manualStatus = null;
    nextMeta.completedProgressSnapshot = {
      currentBase: snap.currentBase,
      totalBase: snap.totalBase,
    };
  }

  return {
    ...task,
    status: status === 'completed' ? 'completed' : 'todo',
    projectMeta: nextMeta,
    updatedAt: new Date().toISOString(),
  };
}

export function getProjectEffectiveRange(
  task: Task,
  contextDate?: string,
  dayStartHour = 0,
): { startDate?: string; endDate?: string } {
  const effectiveContextDate = contextDate ?? formatLogicalDate(undefined, dayStartHour);
  if (!isProjectTask(task)) return {};

  const startDate = getProjectStartDate(task, dayStartHour);
  if (getProjectKind(task) === 'stage') {
    return {
      startDate,
      endDate: task.endDate,
    };
  }

  const status = getProjectStatus(task, effectiveContextDate, dayStartHour);
  const rawEndDate = status === 'completed' ? task.projectMeta?.completedAt : effectiveContextDate;
  const clampedEndDate = startDate && rawEndDate && rawEndDate < startDate
    ? startDate
    : rawEndDate;
  return {
    startDate,
    endDate: clampedEndDate,
  };
}

export function getProjectDateSummary(
  task: Task,
  contextDate?: string,
  dayStartHour = 0,
): string {
  const effectiveContextDate = contextDate ?? formatLogicalDate(undefined, dayStartHour);
  if (!isProjectTask(task)) return '';

  const startDate = getProjectStartDate(task, dayStartHour);

  if (getProjectKind(task) === 'stage') {
    if (startDate && task.endDate) return `${startDate} ~ ${task.endDate}`;
    return startDate || task.endDate || '';
  }

  const status = getProjectStatus(task, effectiveContextDate, dayStartHour);
  if (status === 'completed') {
    const endDate = task.projectMeta?.completedAt || getProjectEffectiveRange(task, effectiveContextDate, dayStartHour).endDate;
    if (startDate && endDate) return `${startDate} ~ ${endDate}`;
    return startDate || endDate || '';
  }

  return startDate ? `${startDate} ~ 至今` : '';
}

function hasRangeOverlap(
  range: { startDate?: string; endDate?: string },
  windowStart: string,
  windowEnd: string,
): boolean {
  if (!range.startDate) return false;
  const rawStart = parseStrictDateInput(range.startDate);
  const rawEnd = parseStrictDateInput(range.endDate || windowEnd);
  if (!rawStart || !rawEnd) return false;
  const [start, end] = rawEnd.isBefore(rawStart, 'day') ? [rawEnd, rawStart] : [rawStart, rawEnd];
  const rawWinStart = parseStrictDateInput(windowStart);
  const rawWinEnd = parseStrictDateInput(windowEnd);
  if (!rawWinStart || !rawWinEnd) return false;
  const [winStart, winEnd] = rawWinEnd.isBefore(rawWinStart, 'day')
    ? [rawWinEnd, rawWinStart]
    : [rawWinStart, rawWinEnd];
  return !end.isBefore(winStart, 'day') && !start.isAfter(winEnd, 'day');
}

export function shouldShowProjectInDailySummary(
  task: Task,
  date?: string,
  dayStartHour = 0,
): boolean {
  const effectiveDate = date ?? formatLogicalDate(undefined, dayStartHour);
  if (!shouldShowProjectInStats(task)) return false;
  const status = getProjectStatus(task, effectiveDate, dayStartHour);
  if (status === 'in_progress') return true;
  return status === 'completed' && task.projectMeta?.completedAt === effectiveDate;
}

export function shouldShowProjectInWeeklySummary(
  task: Task,
  weekStart: string,
  weekEnd: string,
  dayStartHour = 0,
): boolean {
  if (!shouldShowProjectInStats(task)) return false;
  const status = getProjectStatus(task, weekEnd, dayStartHour);
  if (status !== 'in_progress' && status !== 'completed') return false;
  return hasRangeOverlap(getProjectEffectiveRange(task, weekEnd, dayStartHour), weekStart, weekEnd);
}

export function shouldShowProjectInMonthExport(task: Task): boolean {
  return shouldShowProjectInStats(task);
}

export function shouldShowProjectInStats(task: Task): boolean {
  return isProjectTask(task) && !task.archived && !task.deletedAt;
}
