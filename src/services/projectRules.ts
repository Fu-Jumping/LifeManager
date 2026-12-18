import dayjs from 'dayjs';
import { clampDaysCount } from '../utils/dayCountProgress';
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
    a?.completionSource === b?.completionSource
  );
}

function normalizeManualStatus(status?: ProjectManualStatus | null): ProjectManualStatus | null {
  return status === 'not_started' || status === 'paused' ? status : null;
}

function hasUpdatedSince(task: Task, pivot?: string): boolean {
  if (!pivot || !task.updatedAt) return false;
  return dayjs(task.updatedAt).isAfter(dayjs(pivot), 'day');
}

function getProjectStartDate(task: Task): string | undefined {
  return task.startDate || task.planDate || task.createdAt?.slice(0, 10);
}

function getProjectTargetSnapshot(task: Task, date: string) {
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
      const currentBase = clampDaysCount(cfg.currentCount || 0, getProjectStartDate(task), date);
      return {
        currentBase,
        totalBase: cfg.total || 0,
        normalizedCurrentCount: currentBase,
      };
    }

    return {
      currentBase: Math.round(task.timeSpent || 0),
      totalBase: toMinutes(cfg.total || 0, cfg.unit),
      normalizedCurrentCount: cfg.currentCount,
    };
  }

  if (cfg.unit === DAY_UNIT) {
    const currentBase = clampDaysCount(cfg.currentCount || 0, getProjectStartDate(task), date);
    return {
      currentBase,
      totalBase: cfg.total || 0,
      normalizedCurrentCount: currentBase,
    };
  }

  return {
    currentBase: cfg.currentCount || 0,
    totalBase: cfg.total || 0,
    normalizedCurrentCount: cfg.currentCount,
  };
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

export function getProjectStatus(task: Task, date = dayjs().format('YYYY-MM-DD')): ProjectStatus {
  if (!isProjectTask(task)) return 'not_started';

  const projectMeta = task.projectMeta;
  const { currentBase, totalBase } = getProjectTargetSnapshot(task, date);
  const reachedTarget = totalBase > 0 && currentBase >= totalBase;

  if (reachedTarget) return 'completed';

  if (
    projectMeta?.status === 'completed' &&
    projectMeta.completedAt &&
    projectMeta.completionSource !== 'auto' &&
    !hasUpdatedSince(task, projectMeta.completedAt)
  ) {
    return 'completed';
  }

  const manualStatus = normalizeManualStatus(projectMeta?.manualStatus);
  if (manualStatus) return manualStatus;

  const startDate = getProjectStartDate(task);
  if (startDate && dayjs(date).isBefore(dayjs(startDate), 'day')) {
    return 'not_started';
  }

  return 'in_progress';
}

export function syncProjectTask(task: Task, date = dayjs().format('YYYY-MM-DD')): {
  task: Task;
  changed: boolean;
  reopened: boolean;
  autoCompleted: boolean;
} {
  if (!isProjectTask(task)) {
    return { task, changed: false, reopened: false, autoCompleted: false };
  }

  const prevMeta = task.projectMeta;
  const prevStatus = prevMeta?.status ?? (task.status === 'completed' ? 'completed' : 'not_started');
  const nextStatus = getProjectStatus(task, date);
  const nextKind = getProjectKind(task);
  const { normalizedCurrentCount, currentBase, totalBase } = getProjectTargetSnapshot(task, date);
  const reachedTarget = totalBase > 0 && currentBase >= totalBase;
  const reopened =
    prevStatus === 'completed' &&
    nextStatus === 'in_progress' &&
    (prevMeta?.completionSource === 'auto' || hasUpdatedSince(task, prevMeta?.completedAt));
  const autoCompleted = prevStatus !== 'completed' && nextStatus === 'completed' && reachedTarget;

  const nextMeta: ProjectMeta = {
    kind: nextKind,
    status: nextStatus,
    manualStatus: nextStatus === 'completed' ? null : normalizeManualStatus(prevMeta?.manualStatus),
    completedAt: prevMeta?.completedAt,
    reopenedAt: prevMeta?.reopenedAt,
    completionSource: prevMeta?.completionSource,
  };

  if (autoCompleted) {
    nextMeta.completedAt = date;
    nextMeta.completionSource = 'auto';
    nextMeta.manualStatus = null;
  } else if (nextStatus === 'completed' && prevStatus !== 'completed') {
    nextMeta.completedAt = prevMeta?.completedAt || date;
    nextMeta.completionSource = prevMeta?.completionSource || 'manual';
    nextMeta.manualStatus = null;
  }

  if (reopened) {
    nextMeta.reopenedAt = date;
    nextMeta.completionSource = undefined;
  } else if (prevStatus === 'completed' && nextStatus !== 'completed') {
    nextMeta.completionSource = undefined;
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
  date = dayjs().format('YYYY-MM-DD'),
): Task {
  if (!isProjectTask(task)) return task;

  const nextMeta: ProjectMeta = {
    kind: getProjectKind(task),
    status,
    manualStatus: status === 'not_started' || status === 'paused' ? status : null,
    completedAt: task.projectMeta?.completedAt,
    reopenedAt: task.projectMeta?.reopenedAt,
    completionSource: task.projectMeta?.completionSource,
  };

  if (status === 'completed') {
    nextMeta.completedAt = date;
    nextMeta.completionSource = 'manual';
    nextMeta.manualStatus = null;
  }

  if (status === 'in_progress') {
    nextMeta.manualStatus = null;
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
  contextDate = dayjs().format('YYYY-MM-DD'),
): { startDate?: string; endDate?: string } {
  if (!isProjectTask(task)) return {};

  const startDate = getProjectStartDate(task);
  if (getProjectKind(task) === 'stage') {
    return {
      startDate,
      endDate: task.endDate,
    };
  }

  const status = getProjectStatus(task, contextDate);
  return {
    startDate,
    endDate: status === 'completed' ? task.projectMeta?.completedAt : contextDate,
  };
}

export function getProjectDateSummary(task: Task, contextDate = dayjs().format('YYYY-MM-DD')): string {
  if (!isProjectTask(task)) return '';

  const startDate = getProjectStartDate(task);

  if (getProjectKind(task) === 'stage') {
    if (startDate && task.endDate) return `${startDate} ~ ${task.endDate}`;
    return startDate || task.endDate || '';
  }

  const status = getProjectStatus(task, contextDate);
  if (status === 'completed') {
    const endDate = task.projectMeta?.completedAt || getProjectEffectiveRange(task, contextDate).endDate;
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
  const start = dayjs(range.startDate);
  const end = dayjs(range.endDate || windowEnd);
  const winStart = dayjs(windowStart);
  const winEnd = dayjs(windowEnd);
  return !end.isBefore(winStart, 'day') && !start.isAfter(winEnd, 'day');
}

export function shouldShowProjectInDailySummary(task: Task, date = dayjs().format('YYYY-MM-DD')): boolean {
  if (!shouldShowProjectInStats(task)) return false;
  const status = getProjectStatus(task, date);
  if (status === 'in_progress') return true;
  return status === 'completed' && task.projectMeta?.completedAt === date;
}

export function shouldShowProjectInWeeklySummary(
  task: Task,
  weekStart: string,
  weekEnd: string,
): boolean {
  if (!shouldShowProjectInStats(task)) return false;
  const status = getProjectStatus(task, weekEnd);
  if (status !== 'in_progress' && status !== 'completed') return false;
  return hasRangeOverlap(getProjectEffectiveRange(task, weekEnd), weekStart, weekEnd);
}

export function shouldShowProjectInMonthExport(task: Task): boolean {
  return shouldShowProjectInStats(task);
}

export function shouldShowProjectInStats(task: Task): boolean {
  return isProjectTask(task) && !task.archived && !task.deletedAt;
}
