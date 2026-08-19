import { figmaGreenhouseAssetGroups, figmaGreenhouseAssets } from '../../assets/figma-greenhouse/figmaAssetManifest';
import type { AIAssistantTaskManagerView } from '../../types/ai';

export type TaskManagerViewKey = AIAssistantTaskManagerView;
export type TaskManagerVisibleViewKey = Exclude<TaskManagerViewKey, 'progress'>;

export type TaskManagerViewMeta = {
  key: TaskManagerVisibleViewKey;
  label: string;
  shortLabel: string;
  testId: string;
  iconAsset: string;
};

const taskManagerAssets = figmaGreenhouseAssets.taskManager;
const taskManagerGroups = figmaGreenhouseAssetGroups.taskManager;

export const TASK_MANAGER_VIEW_META: TaskManagerViewMeta[] = [
  {
    key: 'table',
    label: '列表',
    shortLabel: '列表',
    testId: 'task-manager-view-table',
    iconAsset: taskManagerAssets[taskManagerGroups.viewIcons.table],
  },
  {
    key: 'kanban',
    label: '看板',
    shortLabel: '看板',
    testId: 'task-manager-view-kanban',
    iconAsset: taskManagerAssets[taskManagerGroups.viewIcons.kanban],
  },
  {
    key: 'quadrant',
    label: '四象限',
    shortLabel: '四象限',
    testId: 'task-manager-view-quadrant',
    iconAsset: taskManagerAssets[taskManagerGroups.viewIcons.quadrant],
  },
  {
    key: 'calendar',
    label: '日历',
    shortLabel: '日历',
    testId: 'task-manager-view-calendar',
    iconAsset: taskManagerAssets[taskManagerGroups.viewIcons.calendar],
  },
  {
    key: 'gantt',
    label: '甘特图',
    shortLabel: '甘特图',
    testId: 'task-manager-view-gantt',
    iconAsset: taskManagerAssets[taskManagerGroups.viewIcons.gantt],
  },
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
