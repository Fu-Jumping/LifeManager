import type { AppSettings, Task } from '../../types';
import { formatMonthDay, formatTime } from '../../utils/dateFormatting';
import { diffCalendarDaysUtc, formatLogicalDate, isValidCalendarDate, parseStrictDateInput, toLogicalDayMinutes } from '../../utils/logicalDate';
import { resolveTaskDateBounds } from '../../shared/taskDateAnchor';
import { getProjectKind, getProjectStatus, isProjectTask, PROJECT_STATUS_META } from '../../services/projectRules';
import { resolveTaskProgressMetrics } from '../../services/taskProgressMetrics';
import { TASK_QUADRANTS, TASK_SCENES, TASK_STATUSES } from '../../utils/constants';

export type TaskManagerTableSortKey = 'task' | 'time' | 'progress' | 'scene' | 'quadrant' | 'status';

export type TaskManagerTableColumn = {
  key: TaskManagerTableSortKey | 'actions';
  label: string;
  sortable?: boolean;
  defaultWidth: number;
  minWidth: number;
  maxWidth: number;
  resizable?: boolean;
};

export const TASK_MANAGER_TABLE_COLUMNS: TaskManagerTableColumn[] = [
  { key: 'task', label: '任务', sortable: true, defaultWidth: 308, minWidth: 220, maxWidth: 640 },
  { key: 'time', label: '时间', sortable: true, defaultWidth: 118, minWidth: 96, maxWidth: 210 },
  { key: 'progress', label: '进度', sortable: true, defaultWidth: 112, minWidth: 84, maxWidth: 180 },
  { key: 'scene', label: '场景', sortable: true, defaultWidth: 116, minWidth: 88, maxWidth: 180 },
  { key: 'quadrant', label: '优先级', sortable: true, defaultWidth: 124, minWidth: 96, maxWidth: 180 },
  { key: 'status', label: '状态', sortable: true, defaultWidth: 124, minWidth: 96, maxWidth: 170 },
  { key: 'actions', label: '操作', defaultWidth: 162, minWidth: 100, maxWidth: 196, resizable: false },
];

const SCENE_SORT_ORDER: Record<string, number> = {
  life: 0,
  study: 1,
  internship: 2,
  club: 3,
  self_growth: 4,
  finance: 5,
};

const QUADRANT_SORT_ORDER: Record<string, number> = {
  q1: 0,
  q2: 1,
  q3: 2,
  q4: 3,
  someday: 4,
};

const STATUS_SORT_ORDER: Record<string, number> = {
  todo: 0,
  in_progress: 0,
  not_started: 1,
  in_review: 2,
  blocked: 3,
  paused: 3,
  completed: 4,
};

const pickValidTaskDate = (value?: string | null): string => {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  return isValidCalendarDate(trimmed) ? trimmed : '';
};

const resolveTaskSortDate = (task: Task): string => {
  const occDate =
    pickValidTaskDate(task.occurrenceMeta?.effectiveDate)
    || pickValidTaskDate(task.occurrenceMeta?.occurrenceDate);
  if (occDate) return occDate;
  const bounds = resolveTaskDateBounds(task);
  return bounds.startDate ?? bounds.singleDate ?? bounds.endDate ?? '';
};

export const getTaskTimeValue = (task: Task, dayStartHour = 0) => {
  const date = resolveTaskSortDate(task);
  if (!date) return '9999-12-31T99:99';
  const mins = task.startTime ? toLogicalDayMinutes(task.startTime, dayStartHour) : Number.POSITIVE_INFINITY;
  const minsKey = Number.isFinite(mins) ? String(mins).padStart(4, '0') : '9999';
  return `${date}T${minsKey}`;
};

export const compareTasksByTime = (
  left: Task,
  right: Task,
  direction: 'ascend' | 'descend' = 'ascend',
  dayStartHour = 0,
): number => {
  const multiplier = direction === 'ascend' ? 1 : -1;
  const leftDate = resolveTaskSortDate(left);
  const rightDate = resolveTaskSortDate(right);
  if (!leftDate && !rightDate) {
    const leftMins = left.startTime ? toLogicalDayMinutes(left.startTime, dayStartHour) : Number.POSITIVE_INFINITY;
    const rightMins = right.startTime ? toLogicalDayMinutes(right.startTime, dayStartHour) : Number.POSITIVE_INFINITY;
    if (leftMins !== rightMins) {
      if (!Number.isFinite(leftMins)) return 1;
      if (!Number.isFinite(rightMins)) return -1;
      return (leftMins - rightMins) * multiplier;
    }
    return left.id.localeCompare(right.id);
  }
  if (!leftDate) return 1;
  if (!rightDate) return -1;
  const dateCmp = leftDate.localeCompare(rightDate);
  if (dateCmp !== 0) return dateCmp * multiplier;
  const leftMins = left.startTime ? toLogicalDayMinutes(left.startTime, dayStartHour) : Number.POSITIVE_INFINITY;
  const rightMins = right.startTime ? toLogicalDayMinutes(right.startTime, dayStartHour) : Number.POSITIVE_INFINITY;
  if (leftMins !== rightMins) {
    if (!Number.isFinite(leftMins)) return 1;
    if (!Number.isFinite(rightMins)) return -1;
    return (leftMins - rightMins) * multiplier;
  }
  return left.id.localeCompare(right.id);
};

export const getTaskProgressSortValue = (task: Task, logicalDate?: string, dayStartHour = 0) => {
  if (!isProjectTask(task)) return -1;
  const metrics = resolveTaskProgressMetrics(task, logicalDate || formatLogicalDate(undefined, dayStartHour), dayStartHour);
  return metrics?.percent ?? -1;
};

export const sortTaskManagerTableTasks = (
  tasks: Task[],
  sortKey: TaskManagerTableSortKey,
  direction: 'ascend' | 'descend',
  logicalDate?: string,
  dayStartHour = 0,
) => {
  const multiplier = direction === 'ascend' ? 1 : -1;
  const resolvedDate = logicalDate || formatLogicalDate(undefined, dayStartHour);
  return [...tasks].sort((left, right) => {
    let result = 0;

    if (sortKey === 'time') {
      return compareTasksByTime(left, right, direction, dayStartHour);
    } else if (sortKey === 'task') {
      result = left.title.localeCompare(right.title, 'zh-CN');
    } else if (sortKey === 'progress') {
      result = getTaskProgressSortValue(left, resolvedDate, dayStartHour) - getTaskProgressSortValue(right, resolvedDate, dayStartHour);
    } else if (sortKey === 'scene') {
      result = (SCENE_SORT_ORDER[left.scene ?? ''] ?? 99) - (SCENE_SORT_ORDER[right.scene ?? ''] ?? 99);
    } else if (sortKey === 'quadrant') {
      result = (QUADRANT_SORT_ORDER[left.quadrant ?? ''] ?? 99) - (QUADRANT_SORT_ORDER[right.quadrant ?? ''] ?? 99);
    } else if (sortKey === 'status') {
      const leftStatus = isProjectTask(left) ? getProjectStatus(left, resolvedDate, dayStartHour) : left.status;
      const rightStatus = isProjectTask(right) ? getProjectStatus(right, resolvedDate, dayStartHour) : right.status;
      result = (STATUS_SORT_ORDER[leftStatus] ?? 99) - (STATUS_SORT_ORDER[rightStatus] ?? 99);
    }

    return result === 0 ? left.id.localeCompare(right.id) : result * multiplier;
  });
};

export const formatTaskDateTime = (task: Task, settings?: AppSettings | null) => {
  const startStr = task.startDate || task.planDate;
  const endStr = task.endDate;
  const isRangeLike = task.dateMode === 'range' || (isProjectTask(task) && getProjectKind(task) === 'stage');

  if (isRangeLike && startStr && endStr && endStr !== startStr) {
    const start = parseStrictDateInput(startStr);
    const end = parseStrictDateInput(endStr);
    if (!start || !end) {
      return { date: '-', time: task.startTime ? formatTime(task.startTime, settings || undefined) : '' };
    }
    const [orderedStart, orderedEnd] = end.isBefore(start, 'day') ? [end, start] : [start, end];
    return {
      date: `${formatMonthDay(orderedStart, settings || undefined)} ~ ${formatMonthDay(orderedEnd, settings || undefined)}`,
      time: task.startTime ? formatTime(task.startTime, settings || undefined) : '',
    };
  }

  if (!startStr) return { date: '-', time: '' };

  const parsedStart = parseStrictDateInput(startStr);
  return {
    date: parsedStart ? formatMonthDay(parsedStart, settings || undefined) : '-',
    time: task.startTime ? formatTime(task.startTime, settings || undefined) : '',
  };
};

export type RelativeTaskDateTone = 'today' | 'tomorrow' | 'overdue' | 'soon' | 'plain' | 'none';

const RECURRING_WEEKDAY_LABELS = ['日', '一', '二', '三', '四', '五', '六'];

export const formatRecurringRuleShortSummary = (task: Task): string => {
  const rule = task.recurringRule;
  if (!rule) return '重复规则';
  const unitMap: Record<string, string> = {
    daily: '天',
    weekly: '周',
    monthly: '月',
    yearly: '年',
  };
  const freqMap: Record<string, string> = {
    daily: '每天',
    weekly: '每周',
    monthly: '每月',
    yearly: '每年',
  };
  const intervalText = rule.interval && rule.interval > 1
    ? `每${rule.interval}${unitMap[rule.frequency] || ''}`
    : (freqMap[rule.frequency] || '重复');
  const byDayText = rule.frequency === 'weekly' && Array.isArray(rule.byDay) && rule.byDay.length > 0
    ? ` ${Array.from(new Set(rule.byDay.map((d) => (d === 7 ? 0 : d))))
        .map((d) => RECURRING_WEEKDAY_LABELS[d])
        .filter(Boolean)
        .map((d) => `周${d}`)
        .join('、')}`
    : '';
  return `${intervalText}${byDayText}`;
};

export const formatRelativeTaskDate = (
  task: Task,
  logicalDate: string,
  settings?: AppSettings | null,
  dayStartHour = 0,
): { date: string; time: string; title: string; tone: RelativeTaskDateTone } => {
  const timeText = task.startTime ? formatTime(task.startTime, settings || undefined) : '';
  const startStr = task.occurrenceMeta?.effectiveDate || task.occurrenceMeta?.occurrenceDate || task.startDate || task.planDate;

  if (task.dateMode === 'recurring' && !task.occurrenceMeta) {
    const ruleSummary = formatRecurringRuleShortSummary(task);
    const titleParts = [
      ruleSummary,
      startStr ? `起始 ${startStr}` : '',
      timeText,
    ].filter(Boolean);
    return {
      date: ruleSummary,
      time: timeText,
      title: titleParts.join(' · '),
      tone: 'plain',
    };
  }

  if (isProjectTask(task) && getProjectKind(task) === 'continuous') {
    const status = getProjectStatus(task, logicalDate, dayStartHour);
    const parsedStart = startStr ? parseStrictDateInput(startStr)?.startOf('day') ?? null : null;
    const startLabel = parsedStart ? formatMonthDay(parsedStart, settings || undefined) : '';
    if (status === 'completed') {
      const completedAt = task.projectMeta?.completedAt;
      const parsedCompleted = completedAt ? parseStrictDateInput(completedAt)?.startOf('day') ?? null : null;
      const completedLabel = parsedCompleted ? formatMonthDay(parsedCompleted, settings || undefined) : '';
      const dateLabel = startLabel && completedLabel
        ? `${startLabel} ~ ${completedLabel}`
        : (startLabel || completedLabel || '已完成');
      return {
        date: dateLabel,
        time: timeText,
        title: timeText ? `${dateLabel} ${timeText}` : dateLabel,
        tone: 'plain',
      };
    }
    if (!startLabel) {
      return { date: '持续进行', time: timeText, title: '持续型项目', tone: 'plain' };
    }
    const isFuture = Boolean(startStr && startStr > logicalDate);
    const dateLabel = isFuture ? `${startLabel} 开始` : `${startLabel} ~ 至今`;
    return {
      date: dateLabel,
      time: timeText,
      title: timeText ? `${dateLabel} ${timeText}` : dateLabel,
      tone: status === 'in_progress' && !isFuture ? 'today' : 'plain',
    };
  }

  const endStr = task.endDate;
  const isStageProject = isProjectTask(task) && getProjectKind(task) === 'stage';
  const isRangeLike = task.dateMode === 'range' || isStageProject;

  if (isStageProject && (!startStr || !endStr || endStr === startStr)) {
    const stageTargetStr = endStr || startStr;
    if (!stageTargetStr) {
      return { date: '未排期', time: '', title: '未排期', tone: 'none' };
    }
    const parsedTarget = parseStrictDateInput(stageTargetStr)?.startOf('day') ?? null;
    const parsedToday = parseStrictDateInput(logicalDate)?.startOf('day') ?? null;
    if (!parsedTarget || !parsedToday) {
      const fallback = formatTaskDateTime(task, settings);
      return { date: fallback.date, time: fallback.time, title: fallback.date, tone: 'plain' };
    }
    const diffDays = diffCalendarDaysUtc(parsedToday.format('YYYY-MM-DD'), parsedTarget.format('YYYY-MM-DD'));
    if (diffDays === null) {
      const fallback = formatTaskDateTime(task, settings);
      return { date: fallback.date, time: fallback.time, title: fallback.date, tone: 'plain' };
    }
    const completed = getProjectStatus(task, logicalDate, dayStartHour) === 'completed';
    const absoluteDate = formatMonthDay(parsedTarget, settings || undefined);
    let dateLabel = absoluteDate;
    let tone: RelativeTaskDateTone = 'plain';
    if (diffDays === 0) {
      dateLabel = '今天';
      tone = 'today';
    } else if (diffDays === -1) {
      dateLabel = '昨天';
      tone = completed ? 'plain' : 'overdue';
    } else if (diffDays === 1) {
      dateLabel = '明天';
      tone = 'tomorrow';
    } else if (diffDays < -1) {
      tone = completed ? 'plain' : 'overdue';
    } else if (diffDays <= 7) {
      tone = 'soon';
    }
    return {
      date: dateLabel,
      time: timeText,
      title: timeText ? `${stageTargetStr} ${timeText}` : stageTargetStr,
      tone,
    };
  }

  if (isRangeLike && startStr && endStr && endStr !== startStr) {
    const start = parseStrictDateInput(startStr);
    const end = parseStrictDateInput(endStr);
    if (!start || !end) {
      const fallback = formatTaskDateTime(task, settings);
      return { date: fallback.date, time: fallback.time, title: fallback.date, tone: 'plain' };
    }
    const [orderedStart, orderedEnd] = end.isBefore(start, 'day') ? [end, start] : [start, end];
    const absoluteText = `${formatMonthDay(orderedStart, settings || undefined)} ~ ${formatMonthDay(orderedEnd, settings || undefined)}`;
    const completed = isProjectTask(task)
      ? getProjectStatus(task, logicalDate, dayStartHour) === 'completed'
      : task.status === 'completed';
    const endStrKey = orderedEnd.format('YYYY-MM-DD');
    const startStrKey = orderedStart.format('YYYY-MM-DD');
    let tone: RelativeTaskDateTone = 'plain';
    if (!completed && endStrKey < logicalDate) tone = 'overdue';
    else if (logicalDate >= startStrKey && logicalDate <= endStrKey) tone = 'today';
    return {
      date: absoluteText,
      time: timeText,
      title: timeText ? `${absoluteText} ${timeText}` : absoluteText,
      tone,
    };
  }

  if (!startStr) {
    return { date: '未排期', time: '', title: '未排期', tone: 'none' };
  }

  const parsedTarget = parseStrictDateInput(startStr)?.startOf('day') ?? null;
  const parsedToday = parseStrictDateInput(logicalDate)?.startOf('day') ?? null;
  if (!parsedTarget || !parsedToday) {
    const fallback = formatTaskDateTime(task, settings);
    return { date: fallback.date, time: fallback.time, title: fallback.date, tone: 'plain' };
  }

  const diffDays = diffCalendarDaysUtc(parsedToday.format('YYYY-MM-DD'), parsedTarget.format('YYYY-MM-DD'));
  if (diffDays === null) {
    const fallback = formatTaskDateTime(task, settings);
    return { date: fallback.date, time: fallback.time, title: fallback.date, tone: 'plain' };
  }
  const absoluteDate = formatMonthDay(parsedTarget, settings || undefined);
  let dateLabel = absoluteDate;
  let tone: RelativeTaskDateTone = 'plain';
  if (diffDays === 0) {
    dateLabel = '今天';
    tone = 'today';
  } else if (diffDays === -1) {
    dateLabel = '昨天';
    tone = 'overdue';
  } else if (diffDays === 1) {
    dateLabel = '明天';
    tone = 'tomorrow';
  } else if (diffDays < -1) {
    tone = 'overdue';
  } else if (diffDays <= 7) {
    tone = 'soon';
  }

  const isCompleted = isProjectTask(task)
    ? getProjectStatus(task, logicalDate, dayStartHour) === 'completed'
    : task.status === 'completed';
  if (isCompleted && tone === 'overdue') {
    tone = 'plain';
  }

  const title = timeText ? `${startStr} ${timeText}` : startStr;
  return { date: dateLabel, time: timeText, title, tone };
};

export const getTaskSceneLabel = (task: Task) => {
  if (!task.scene) return '-';
  return TASK_SCENES[task.scene]?.label ?? '-';
};

export const getTaskQuadrantLabel = (task: Task) => {
  if (!task.quadrant) return '-';
  return TASK_QUADRANTS[task.quadrant]?.label ?? '-';
};

export const getTaskStatusLabel = (task: Task, logicalDate?: string, dayStartHour = 0) => {
  if (isProjectTask(task)) {
    const status = getProjectStatus(task, logicalDate, dayStartHour);
    return PROJECT_STATUS_META[status]?.label ?? PROJECT_STATUS_META.in_progress.label;
  }
  return TASK_STATUSES[task.status]?.label ?? TASK_STATUSES.todo.label;
};
