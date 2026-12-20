import type { FigmaIconName } from '../../components/design-system';
import type { ProjectStatus, TaskScene, TaskStatus } from '../../types';
import type { AIAssistantTaskManagerView } from '../../types/ai';
import type { TaskManagerTimeScopeFilter } from '../taskManagerFilters';

export const TASK_SCENE_COLOR_MAP: Record<TaskScene, string> = {
  life: 'var(--chart-c1, var(--lm-paper-accent))',
  study: 'var(--chart-c4, #567D9C)',
  internship: 'var(--chart-c3, #B08963)',
  club: 'var(--chart-c6, #C07A58)',
  self_growth: 'var(--chart-c5, #8F7BA8)',
  finance: 'var(--chart-c2, #7A8B74)',
};

export const TASK_STATUS_COLOR_MAP: Record<TaskStatus, string> = {
  todo: 'var(--lm-paper-text-tertiary)',
  blocked: 'var(--lm-ds-warning-base, #EC8B09)',
  in_review: 'var(--lm-ds-info-base, #0C54DB)',
  completed: 'var(--lm-ds-success-base, #70B450)',
};

export const PROJECT_STATUS_COLOR_MAP: Record<ProjectStatus, string> = {
  not_started: 'var(--lm-paper-text-tertiary)',
  in_progress: 'var(--lm-ds-info-base, #0C54DB)',
  paused: 'var(--lm-ds-warning-base, #EC8B09)',
  completed: 'var(--lm-ds-success-base, #70B450)',
};

export const getTaskSceneColor = (scene?: TaskScene): string => (
  scene ? (TASK_SCENE_COLOR_MAP[scene] ?? 'var(--lm-paper-line-strong)') : 'var(--lm-paper-line-strong)'
);

export const getTaskStatusColor = (status?: TaskStatus): string => (
  status ? (TASK_STATUS_COLOR_MAP[status] ?? TASK_STATUS_COLOR_MAP.todo) : TASK_STATUS_COLOR_MAP.todo
);

export const getProjectStatusColor = (status?: ProjectStatus): string => (
  status ? (PROJECT_STATUS_COLOR_MAP[status] ?? PROJECT_STATUS_COLOR_MAP.not_started) : PROJECT_STATUS_COLOR_MAP.not_started
);

export type TaskManagerViewKey = AIAssistantTaskManagerView;
export type TaskManagerVisibleViewKey = Exclude<TaskManagerViewKey, 'progress'>;

export type TaskManagerViewMeta = {
  key: TaskManagerVisibleViewKey;
  label: string;
  shortLabel: string;
  testId: string;
  iconName: FigmaIconName;
};

export const TASK_MANAGER_TIME_SCOPE_META: Array<{
  key: TaskManagerTimeScopeFilter;
  label: string;
  icon: FigmaIconName;
}> = [
  { key: 'all', label: '全部任务', icon: 'checklist' },
  { key: 'today', label: '今天', icon: 'sun' },
  { key: 'tomorrow', label: '明天', icon: 'calendar-day' },
  { key: 'week', label: '最近 7 天', icon: 'calendar-week-icon' },
  { key: 'overdue', label: '已逾期', icon: 'warning' },
  { key: 'unscheduled', label: '未排期', icon: 'inbox' },
];

export const TASK_MANAGER_VIEW_META: TaskManagerViewMeta[] = [
  { key: 'table', label: '列表', shortLabel: '列表', testId: 'task-manager-view-table', iconName: 'list-unordered' },
  { key: 'kanban', label: '看板', shortLabel: '看板', testId: 'task-manager-view-kanban', iconName: 'table' },
  { key: 'quadrant', label: '四象限', shortLabel: '四象限', testId: 'task-manager-view-quadrant', iconName: 'clipboard' },
  { key: 'calendar', label: '日历', shortLabel: '日历', testId: 'task-manager-view-calendar', iconName: 'calendar' },
  { key: 'gantt', label: '甘特图', shortLabel: '甘特图', testId: 'task-manager-view-gantt', iconName: 'trend-up' },
];

export const TASK_MANAGER_VIEW_LABELS: Record<TaskManagerViewKey, string> = {
  table: '列表视图',
  kanban: '看板视图',
  quadrant: '四象限',
  calendar: '日历视图',
  gantt: '甘特图',
  progress: '进度视图',
};

export const TASK_MANAGER_VIEW_KEYS = TASK_MANAGER_VIEW_META.map((item) => item.key) as readonly TaskManagerVisibleViewKey[];

export const normalizeTaskManagerVisibleView = (view: TaskManagerViewKey): TaskManagerVisibleViewKey => (
  view === 'progress' ? 'table' : view
);

export const isTaskManagerViewKey = (value: string): value is TaskManagerVisibleViewKey =>
  TASK_MANAGER_VIEW_KEYS.includes(value as TaskManagerVisibleViewKey);
