import dayjs from 'dayjs';
import type { AppSettings, Task } from '../../types';
import { formatMonthDay, formatTime } from '../../utils/dateFormatting';
import { getProjectStatus, isProjectTask } from '../../services/projectRules';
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
  { key: 'quadrant', label: '优先级', sortable: true, defaultWidth: 120, minWidth: 96, maxWidth: 180 },
  { key: 'status', label: '状态', sortable: true, defaultWidth: 96, minWidth: 82, maxWidth: 150 },
  { key: 'actions', label: '操作', defaultWidth: 88, minWidth: 72, maxWidth: 112, resizable: false },
];

export const getTaskTimeValue = (task: Task) => {
  const date = task.startDate || task.planDate;
  if (!date) return '9999-12-31T23:59:59';
  return `${date}T${task.startTime || '00:00'}`;
};

export const getTaskProgressSortValue = (task: Task) => {
  if (!isProjectTask(task)) return -1;
  const metrics = resolveTaskProgressMetrics(task, dayjs().format('YYYY-MM-DD'));
  return metrics?.percent ?? -1;
};

export const sortTaskManagerTableTasks = (
  tasks: Task[],
  sortKey: TaskManagerTableSortKey,
  direction: 'ascend' | 'descend',
) => {
  const multiplier = direction === 'ascend' ? 1 : -1;
  return [...tasks].sort((left, right) => {
    let result = 0;

    if (sortKey === 'task') {
      result = left.title.localeCompare(right.title, 'zh-CN');
    } else if (sortKey === 'time') {
      result = getTaskTimeValue(left).localeCompare(getTaskTimeValue(right));
    } else if (sortKey === 'progress') {
      result = getTaskProgressSortValue(left) - getTaskProgressSortValue(right);
    } else if (sortKey === 'scene') {
      result = (left.scene ?? '').localeCompare(right.scene ?? '');
    } else if (sortKey === 'quadrant') {
      result = (left.quadrant ?? '').localeCompare(right.quadrant ?? '');
    } else if (sortKey === 'status') {
      result = (isProjectTask(left) ? getProjectStatus(left) : left.status)
        .localeCompare(isProjectTask(right) ? getProjectStatus(right) : right.status);
    }

    return result === 0 ? left.id.localeCompare(right.id) : result * multiplier;
  });
};

export const formatTaskDateTime = (task: Task, settings?: AppSettings | null) => {
  const dateStr = task.startDate || task.planDate;
  if (!dateStr) return { date: '-', time: '' };

  return {
    date: formatMonthDay(dayjs(dateStr), settings || undefined),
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

export const getTaskStatusLabel = (task: Task) => {
  if (isProjectTask(task)) return getProjectStatus(task);
  return TASK_STATUSES[task.status]?.label ?? TASK_STATUSES.todo.label;
};
