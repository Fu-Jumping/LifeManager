export const TASK_MANAGER_SCROLL_TEST_IDS = [
  'task-manager-left-rail',
  'task-manager-inspector-scroll',
  'task-manager-table-scroll',
  'task-manager-kanban-board-scroll',
  'task-manager-quadrant-grid-scroll',
  'task-manager-quadrant-scroll-q1',
  'task-manager-quadrant-scroll-q2',
  'task-manager-quadrant-scroll-q3',
  'task-manager-quadrant-scroll-q4',
  'task-manager-quadrant-scroll-someday',
  'task-manager-calendar-scroll',
  'task-manager-date-task-popup-scroll',
  'task-manager-gantt-scroll-container',
  'task-manager-filter-panel-scroll',
] as const;

export const TASK_MANAGER_ALLOWED_SCROLL_TEST_ID_PREFIXES = [
  'task-manager-kanban-column-scroll-',
] as const;

export const TASK_MANAGER_NON_SCROLL_SHELL_TEST_IDS = [
  'task-manager-figma-scene',
  'task-manager-stage',
  'task-manager-workspace-shell',
  'task-manager-top-band',
  'task-manager-toolbar',
  'task-manager-view-switch-surface',
  'task-manager-today-progress',
  'task-manager-view-panel',
] as const;

export type TaskManagerScrollTestId = (typeof TASK_MANAGER_SCROLL_TEST_IDS)[number];
