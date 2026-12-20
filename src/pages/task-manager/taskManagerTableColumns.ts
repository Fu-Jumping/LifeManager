import dayjs from 'dayjs';
import type { AppSettings, Task } from '../../types';
import { formatMonthDay, formatTime } from '../../utils/dateFormatting';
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
  { key: 'task', label: '任务', sortable: true, defaultWidth: 308, minWidth: 220, maxWidth: 520 },
  { key: 'time', label: '时间', sortable: true, defaultWidth: 96, minWidth: 76, maxWidth: 150 },
  { key: 'progress', label: '进度', sortable: true, defaultWidth: 88, minWidth: 72, maxWidth: 150 },
  { key: 'scene', label: '场景', sortable: true, defaultWidth: 112, minWidth: 88, maxWidth: 170 },
  { key: 'quadrant', label: '优先级', sortable: true, defaultWidth: 124, minWidth: 96, maxWidth: 180 },
  { key: 'status', label: '状态', sortable: true, defaultWidth: 106, minWidth: 88, maxWidth: 150 },
  { key: 'actions', label: '操作', defaultWidth: 104, minWidth: 100, maxWidth: 124, resizable: false },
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

export const getTaskTimeValue = (task: Task) => {
  const date = task.startDate || task.planDate;
  if (!date) return '9999-12-31T23:59:59';
  return `${date}T${task.startTime || '00:00'}`;
};

export const getTaskProgressSortValue = (task: Task, logicalDate?: string, dayStartHour = 0) => {
  if (!isProjectTask(task)) return -1;
  const metrics = resolveTaskProgressMetrics(task, logicalDate || dayjs().format('YYYY-MM-DD'), dayStartHour);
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
  const resolvedDate = logicalDate || dayjs().format('YYYY-MM-DD');
  return [...tasks].sort((left, right) => {
    let result = 0;

    if (sortKey === 'task') {
      result = left.title.localeCompare(right.title, 'zh-CN');
    } else if (sortKey === 'time') {
      result = getTaskTimeValue(left).localeCompare(getTaskTimeValue(right));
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
    const start = dayjs(startStr);
    const end = dayjs(endStr);
    const [orderedStart, orderedEnd] = end.isBefore(start, 'day') ? [end, start] : [start, end];
    return {
      date: `${formatMonthDay(orderedStart, settings || undefined)} ~ ${formatMonthDay(orderedEnd, settings || undefined)}`,
      time: task.startTime ? formatTime(task.startTime, settings || undefined) : '',
    };
  }

  if (!startStr) return { date: '-', time: '' };

  return {
    date: formatMonthDay(dayjs(startStr), settings || undefined),
    time: task.startTime ? formatTime(task.startTime, settings || undefined) : '',
  };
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
