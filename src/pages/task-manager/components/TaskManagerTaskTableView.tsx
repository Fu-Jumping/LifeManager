import React, { memo, useEffect, useMemo, useRef, useState } from 'react';
import { App, Dropdown, Popconfirm, message as staticMessage, type MenuProps } from 'antd';
import { DSButton, DSGhostButton, DSTag, FigmaIcon } from '../../../components/design-system';
import { paperFloatingPanelClassNames } from '../../../components/paper/paperFloatingPanel';
import { stripMarkdownToPlainText } from '../../../utils/markdownPlainText';
import dayjs from 'dayjs';
import type { AppSettings, Task, TaskStatus } from '../../../types';
import { setProjectTaskStatus } from '../../../commands/taskProgress';
import { getProjectStatus, isProjectTask, PROJECT_STATUS_META, resolveProjectStartDate } from '../../../services/projectRules';
import { MAX_TASK_TITLE_LENGTH, sanitizeTaskTitle } from '../../../shared/taskTitle';
import { resolveTaskDateBounds } from '../../../shared/taskDateAnchor';
import { formatLogicalDate } from '../../../utils/logicalDate';
import { resolveTaskProgressMetrics } from '../../../services/taskProgressMetrics';
import { TASK_STATUSES } from '../../../utils/constants';
import { isImeComposingEvent } from '../../../utils/interactionGuards';
import { getTaskQuadrantTextColor, getTaskSceneTextColor } from '../../../utils/taskTagColors';
import { useTransientScrollbar } from '../../../hooks/useTransientScrollbar';
import { hasProjectReachedTarget, PROJECT_PROGRESS_FULL_BLOCK_MESSAGE } from '../hooks/useTaskManagerActions';
import TaskManagerEmptyState from './TaskManagerEmptyState';
import {
  getProjectStatusColor,
  getTaskStatusColor,
} from '../taskManagerViewMeta';
import {
  formatRelativeTaskDate,
  getTaskQuadrantLabel,
  getTaskSceneLabel,
  getTaskStatusLabel,
  sortTaskManagerTableTasks,
  TASK_MANAGER_TABLE_COLUMNS,
  type TaskManagerTableSortKey,
} from '../taskManagerTableColumns';

type TaskManagerTaskTableViewProps = {
  tasks: Task[];
  settings?: AppSettings | null;
  logicalDate?: string;
  dayStartHour?: number;
  selectedTaskId?: string | null;
  recentlyCreatedTaskId?: string | null;
  externalDateSortDirection?: 'ascend' | 'descend';
  onEdit: (task: Task) => void;
  onView: (task: Task) => void;
  onTaskUpdate: (task: Task) => boolean | void | Promise<boolean | void>;
  onPostpone?: (task: Task) => boolean | void | Promise<boolean | void>;
  onStartFocus?: (task: Task) => void;
  onQuickAdd?: (title: string) => Promise<string | null> | string | null | void;
  onDelete: (task: Task) => boolean | void | Promise<boolean | void>;
  onAddTask: () => void;
  onTaskRefresh?: () => void | Promise<void>;
};

type SortState = {
  key: TaskManagerTableSortKey;
  direction: 'ascend' | 'descend';
};

type TaskManagerTableColumnKey = (typeof TASK_MANAGER_TABLE_COLUMNS)[number]['key'];
type ColumnWidthState = Record<TaskManagerTableColumnKey, number>;
type ManualResizeState = {
  widths: ColumnWidthState;
  baselineWidths: ColumnWidthState;
  editedKeys: TaskManagerTableColumnKey[];
  anchorFrameWidth: number;
};
type ColumnResizeState = {
  key: TaskManagerTableColumnKey;
  startX: number;
  startWidth: number;
  target?: HTMLElement;
  pointerId?: number;
  onLostPointerCapture?: () => void;
};

const TABLE_HORIZONTAL_PADDING = 48;
const TABLE_COMPACT_HORIZONTAL_PADDING = 24;
const TABLE_ROW_HEIGHT = 74;
const LARGE_LIST_THRESHOLD = 200;
const VIRTUAL_OVERSCAN = 8;
const FALLBACK_CHUNK_SIZE = 60;
const TABLE_HIDE_PROGRESS_SCENE_WIDTH = 760;
const TABLE_HIDE_QUADRANT_WIDTH = 580;
const TABLE_COMPACT_PADDING_WIDTH = 680;
const TABLE_COMPACT_ACTIONS_THRESHOLD = 158;

const clampColumnWidth = (
  width: number,
  column: (typeof TASK_MANAGER_TABLE_COLUMNS)[number],
  minOverride?: number,
) => Math.min(column.maxWidth, Math.max(minOverride ?? column.minWidth, Math.round(width)));

const buildDefaultColumnWidths = (): ColumnWidthState => Object.fromEntries(
  TASK_MANAGER_TABLE_COLUMNS.map((column) => [column.key, column.defaultWidth]),
) as ColumnWidthState;

const DEFAULT_COLUMN_WIDTHS = buildDefaultColumnWidths();
const DEFAULT_TABLE_MIN_WIDTH = TASK_MANAGER_TABLE_COLUMNS.reduce(
  (total, column) => total + DEFAULT_COLUMN_WIDTHS[column.key],
  TABLE_HORIZONTAL_PADDING,
);

const getTableHorizontalPadding = (frameWidth: number): number => (
  frameWidth > 0 && frameWidth < TABLE_COMPACT_PADDING_WIDTH
    ? TABLE_COMPACT_HORIZONTAL_PADDING
    : TABLE_HORIZONTAL_PADDING
);

const getVisibleTableColumns = (frameWidth: number) => {
  if (frameWidth > 0 && frameWidth < TABLE_HIDE_QUADRANT_WIDTH) {
    return TASK_MANAGER_TABLE_COLUMNS.filter(
      (column) => column.key !== 'progress' && column.key !== 'scene' && column.key !== 'quadrant',
    );
  }
  if (frameWidth > 0 && frameWidth < TABLE_HIDE_PROGRESS_SCENE_WIDTH) {
    return TASK_MANAGER_TABLE_COLUMNS.filter(
      (column) => column.key !== 'progress' && column.key !== 'scene',
    );
  }
  return TASK_MANAGER_TABLE_COLUMNS;
};

const TABLE_GROW_WEIGHTS: Partial<Record<TaskManagerTableColumnKey, number>> = {
  task: 0.42,
  time: 0.22,
  progress: 0.13,
  status: 0.11,
  scene: 0.06,
  quadrant: 0.06,
};

const getNarrowColumnFloor = (key: TaskManagerTableColumnKey): number => {
  switch (key) {
    case 'task':
      return 120;
    case 'time':
      return 104;
    case 'status':
      return 96;
    case 'actions':
      return 96;
    case 'quadrant':
      return 84;
    case 'scene':
      return 74;
    case 'progress':
      return 72;
    default:
      return 64;
  }
};

const computeAutoFitColumnWidths = (
  availableWidth: number,
  visibleColumns: (typeof TASK_MANAGER_TABLE_COLUMNS) = TASK_MANAGER_TABLE_COLUMNS,
  horizontalPadding: number = TABLE_HORIZONTAL_PADDING,
): ColumnWidthState => {
  const innerBudget = Math.max(0, availableWidth - horizontalPadding);
  const visibleDefaultTotal = visibleColumns.reduce(
    (total, column) => total + DEFAULT_COLUMN_WIDTHS[column.key],
    0,
  );
  const result = { ...DEFAULT_COLUMN_WIDTHS };

  if (innerBudget >= visibleDefaultTotal || availableWidth <= 0) {
    let remaining = availableWidth > 0 ? innerBudget - visibleDefaultTotal : 0;
    if (remaining > 0) {
      let growable = visibleColumns.filter(
        (column) => (TABLE_GROW_WEIGHTS[column.key] ?? 0) > 0 && result[column.key] < column.maxWidth,
      );
      while (remaining > 0 && growable.length > 0) {
        const totalWeight = growable.reduce(
          (sum, column) => sum + (TABLE_GROW_WEIGHTS[column.key] ?? 0),
          0,
        );
        let consumed = 0;
        const nextGrowable: typeof growable = [];
        for (const column of growable) {
          const share = Math.max(
            1,
            Math.floor((remaining * (TABLE_GROW_WEIGHTS[column.key] ?? 0)) / totalWeight),
          );
          const room = column.maxWidth - result[column.key];
          const delta = Math.min(room, share, remaining - consumed);
          if (delta > 0) {
            result[column.key] += delta;
            consumed += delta;
          }
          if (result[column.key] < column.maxWidth) {
            nextGrowable.push(column);
          }
        }
        if (consumed === 0) break;
        remaining -= consumed;
        growable = nextGrowable;
      }
    }
    return result;
  }

  const scale = innerBudget / Math.max(1, visibleDefaultTotal);
  let usedWidth = 0;
  visibleColumns.forEach((column) => {
    const fitted = Math.max(
      getNarrowColumnFloor(column.key),
      Math.round(DEFAULT_COLUMN_WIDTHS[column.key] * scale),
    );
    result[column.key] = fitted;
    usedWidth += fitted;
  });

  // Surplus space goes to task column; if floors slightly exceed budget, keep non-task readable
  const diff = innerBudget - usedWidth;
  if (diff > 0) {
    result.task = result.task + diff;
  } else if (diff < 0) {
    const taskFloor = getNarrowColumnFloor('task');
    result.task = Math.max(taskFloor, result.task + diff);
  }
  return result;
};

type TaskManagerTaskTableRowProps = {
  task: Task;
  settings?: AppSettings | null;
  effectiveDate: string;
  resolvedDayStartHour: number;
  columnTemplate: string;
  visibleColumnKeys: Set<TaskManagerTableColumnKey>;
  compactActions: boolean;
  isSelected: boolean;
  isNew: boolean;
  onEdit: (task: Task) => void;
  onView: (task: Task) => void;
  onTaskUpdate: (task: Task) => boolean | void | Promise<boolean | void>;
  onProjectStatusChange: (task: Task, status: keyof typeof PROJECT_STATUS_META) => void | Promise<void>;
  onPostpone?: (task: Task) => boolean | void | Promise<boolean | void>;
  onStartFocus?: (task: Task) => void;
  onDelete: (task: Task) => boolean | void | Promise<boolean | void>;
};

const renderProgressContent = (
  task: Task,
  effectiveDate: string,
  resolvedDayStartHour: number,
) => {
  if (!isProjectTask(task) || !task.progressConfig) {
    return <span className="task-manager-table-row__muted">-</span>;
  }

  const metrics = resolveTaskProgressMetrics(task, effectiveDate, resolvedDayStartHour);
  if (!metrics) return <span className="task-manager-table-row__muted">-</span>;

  const progressText = `${metrics.currentDisplay} / ${metrics.totalDisplay} ${metrics.unit}`;
  return (
    <div className="task-manager-table-row__progress" title={progressText}>
      <span
        className="task-manager-progress-bar"
        role="progressbar"
        aria-valuenow={Math.round(metrics.percent)}
        aria-valuemin={0}
        aria-valuemax={100}
      >
        <span
          className="task-manager-progress-bar__fill"
          style={{ width: `${metrics.percent}%` }}
        />
      </span>
      <span className="task-manager-table-row__progress-text">{progressText}</span>
    </div>
  );
};

const renderStatusContent = (
  task: Task,
  effectiveDate: string,
  resolvedDayStartHour: number,
  onTaskUpdate: (task: Task) => boolean | void | Promise<boolean | void>,
  onProjectStatusChange: (task: Task, status: keyof typeof PROJECT_STATUS_META) => void | Promise<void>,
) => {
  const isProject = isProjectTask(task);
  const projectStatus = isProject ? getProjectStatus(task, effectiveDate, resolvedDayStartHour) : null;
  const statusColor = projectStatus
    ? getProjectStatusColor(projectStatus)
    : getTaskStatusColor(task.status);
  const statusLabel = getTaskStatusLabel(task, effectiveDate, resolvedDayStartHour);
  const isRecurringTemplate = task.dateMode === 'recurring' && !task.occurrenceMeta;

  if (isRecurringTemplate) {
    return (
      <span
        className="task-manager-table-row__pill task-manager-table-row__pill--status"
        style={{ '--pill-color': statusColor } as React.CSSProperties}
        title={statusLabel}
      >
        <i className="task-manager-table-row__status-dot" aria-hidden="true" />
        <span className="task-manager-table-row__pill-text">{statusLabel}</span>
      </span>
    );
  }

  const menuItems: MenuProps['items'] = isProject
    ? Object.entries(PROJECT_STATUS_META).map(([key, meta]) => ({
        key,
        label: (
          <span className="task-manager-status-menu__item">
            <i
              className="task-manager-table-row__status-dot"
              style={{ backgroundColor: getProjectStatusColor(key as keyof typeof PROJECT_STATUS_META) }}
              aria-hidden="true"
            />
            <span>{meta.label}</span>
          </span>
        ),
        onClick: (info) => {
          info.domEvent.stopPropagation();
          void onProjectStatusChange(task, key as keyof typeof PROJECT_STATUS_META);
        },
      }))
    : Object.entries(TASK_STATUSES).map(([key, meta]) => ({
        key,
        label: (
          <span className="task-manager-status-menu__item">
            <i
              className="task-manager-table-row__status-dot"
              style={{ backgroundColor: getTaskStatusColor(key as TaskStatus) }}
              aria-hidden="true"
            />
            <span>{meta.label}</span>
          </span>
        ),
        onClick: (info) => {
          info.domEvent.stopPropagation();
          if (task.status !== key) {
            void onTaskUpdate({ ...task, status: key as TaskStatus });
          }
        },
      }));

  return (
    <Dropdown
      trigger={['click']}
      menu={{
        items: menuItems,
        selectable: true,
        selectedKeys: [isProject ? (projectStatus ?? 'in_progress') : task.status],
      }}
      classNames={{ root: paperFloatingPanelClassNames.dropdown }}
    >
      <button
        type="button"
        className="task-manager-table-row__pill task-manager-table-row__pill--status task-manager-table-row__pill--status-btn"
        style={{ '--pill-color': statusColor } as React.CSSProperties}
        data-testid="task-manager-table-status-trigger"
        aria-label={`修改任务状态（当前：${statusLabel}）`}
        title={`点击修改状态：${statusLabel}`}
        onClick={(event) => event.stopPropagation()}
      >
        <i className="task-manager-table-row__status-dot" aria-hidden="true" />
        <span className="task-manager-table-row__pill-text">{statusLabel}</span>
        <FigmaIcon name="chevron-down" size={11} className="task-manager-table-row__status-chevron" aria-hidden="true" />
      </button>
    </Dropdown>
  );
};

const TaskManagerTaskTableRow = memo<TaskManagerTaskTableRowProps>(({
  task,
  settings,
  effectiveDate,
  resolvedDayStartHour,
  columnTemplate,
  visibleColumnKeys,
  compactActions,
  isSelected,
  isNew,
  onEdit,
  onView,
  onTaskUpdate,
  onProjectStatusChange,
  onPostpone,
  onStartFocus,
  onDelete,
}) => {
  const dateTime = formatRelativeTaskDate(task, effectiveDate, settings, resolvedDayStartHour);
  const sceneColor = getTaskSceneTextColor(task.scene);
  const sceneLabel = getTaskSceneLabel(task);
  const quadrantColor = getTaskQuadrantTextColor(task.quadrant);
  const quadrantLabel = getTaskQuadrantLabel(task);
  const isProject = isProjectTask(task);
  const isCompleted = isProject
    ? getProjectStatus(task, effectiveDate, resolvedDayStartHour) === 'completed'
    : task.status === 'completed';
  const isRecurringTemplate = task.dateMode === 'recurring' && !task.occurrenceMeta;
  const isRecurringOccurrence = task.occurrenceMeta?.source === 'resolved-recurring-occurrence';
  const rawDateStr = task.occurrenceMeta?.effectiveDate
    || task.occurrenceMeta?.occurrenceDate
    || (!isProject && task.dateMode !== 'range' ? (resolveTaskDateBounds(task).singleDate || '') : (task.startDate || task.planDate || ''));
  const tomorrowStr = dayjs(effectiveDate).add(1, 'day').format('YYYY-MM-DD');
  const canPostpone = Boolean(
    onPostpone
    && !isRecurringTemplate
    && !isProject
    && task.dateMode !== 'range'
    && !isCompleted
    && (!rawDateStr || rawDateStr < tomorrowStr),
  );
  const canStartFocus = Boolean(onStartFocus && !isRecurringTemplate && !isCompleted);
  const moreMenuItems: MenuProps['items'] = [
    {
      key: 'focus',
      icon: <FigmaIcon name="play" size={14} />,
      label: '开始专注',
      disabled: !canStartFocus,
      onClick: (info) => {
        info.domEvent.stopPropagation();
        onStartFocus?.(task);
      },
    },
    {
      key: 'postpone',
      icon: <FigmaIcon name="calendar-day" size={14} />,
      label: '改期到明天',
      disabled: !canPostpone,
      onClick: (info) => {
        info.domEvent.stopPropagation();
        void onPostpone?.(task);
      },
    },
    {
      key: 'edit',
      icon: <FigmaIcon name="edit" size={14} />,
      label: '编辑',
      onClick: (info) => {
        info.domEvent.stopPropagation();
        onEdit(task);
      },
    },
  ];

  return (
    <article
      className={[
        'task-manager-table-row',
        isSelected ? 'task-manager-table-row--selected' : '',
        isCompleted ? 'task-manager-table-row--completed' : '',
        isNew ? 'task-manager-table-row--new' : '',
      ].filter(Boolean).join(' ')}
      data-testid="task-manager-table-row"
      data-task-id={task.id}
      data-column-template={columnTemplate}
      aria-current={isSelected ? 'true' : undefined}
      onClick={() => onView(task)}
      title={task.title}
    >
      <div className="task-manager-table-row__task task-manager-table-row__cell" data-column-key="task">
        <span
          className="task-manager-table-row__color"
          style={{ backgroundColor: task.color || 'var(--lm-paper-accent)' }}
          aria-hidden="true"
        />
        <div className="task-manager-table-row__copy">
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0, flexWrap: 'nowrap' }}>
            <button
              type="button"
              className="task-manager-table-row__title"
              onClick={(event) => {
                event.stopPropagation();
                onView(task);
              }}
            >
              {task.title}
            </button>
            {isRecurringTemplate ? (
              <DSTag size="sm" color="purple" icon="sync" style={{ flexShrink: 0 }}>重复规则</DSTag>
            ) : isRecurringOccurrence ? (
              <DSTag size="sm" color="grey" style={{ flexShrink: 0 }}>重复日程</DSTag>
            ) : null}
          </div>
          {task.description ? (
            <p className="task-manager-table-row__description">{stripMarkdownToPlainText(task.description)}</p>
          ) : null}
        </div>
      </div>
      <div className="task-manager-table-row__cell" data-column-key="time">
        <span
          className={`task-manager-table-row__pill task-manager-table-row__pill--time is-${dateTime.tone}`}
          title={dateTime.title}
        >
          <FigmaIcon name="calendar" size={14} className="task-manager-table-row__meta-icon" aria-hidden="true" />
          <span className="task-manager-table-row__pill-stack">
            <span className="task-manager-table-row__pill-text">{dateTime.date}</span>
            {dateTime.time ? <em>{dateTime.time}</em> : null}
          </span>
        </span>
      </div>
      {visibleColumnKeys.has('progress') ? (
        <div className="task-manager-table-row__cell" data-column-key="progress">
          {renderProgressContent(task, effectiveDate, resolvedDayStartHour)}
        </div>
      ) : null}
      {visibleColumnKeys.has('scene') ? (
        <div className="task-manager-table-row__cell" data-column-key="scene">
          <span
            className="task-manager-table-row__pill task-manager-table-row__pill--plain"
            style={{ '--pill-color': sceneColor } as React.CSSProperties}
            title={sceneLabel}
          >
            <FigmaIcon name="appstore" size={14} className="task-manager-table-row__meta-icon" aria-hidden="true" />
            <span className="task-manager-table-row__pill-text">{sceneLabel}</span>
          </span>
        </div>
      ) : null}
      {visibleColumnKeys.has('quadrant') ? (
        <div className="task-manager-table-row__cell" data-column-key="quadrant">
          <span
            className="task-manager-table-row__pill task-manager-table-row__pill--plain"
            style={{ '--pill-color': quadrantColor } as React.CSSProperties}
            title={quadrantLabel}
          >
            <FigmaIcon name="flag" size={14} className="task-manager-table-row__meta-icon" aria-hidden="true" />
            <span className="task-manager-table-row__pill-text">{quadrantLabel}</span>
          </span>
        </div>
      ) : null}
      <div className="task-manager-table-row__cell" data-column-key="status">
        {renderStatusContent(task, effectiveDate, resolvedDayStartHour, onTaskUpdate, onProjectStatusChange)}
      </div>
      <div className="task-manager-table-row__actions-cell" data-column-key="actions">
        <div
          className={`task-manager-table-row__actions${compactActions ? ' task-manager-table-row__actions--compact' : ''}`}
          onClick={(event) => event.stopPropagation()}
        >
          {!isRecurringTemplate ? (
            <DSGhostButton
              size="sm"
              iconOnly
              icon="check-circle"
              className={isCompleted ? 'task-manager-action-completed' : undefined}
              aria-pressed={isCompleted}
              aria-label={isCompleted ? '标记为未完成' : '标记为完成'}
              title={isCompleted ? '标记为未完成' : '标记为完成'}
              onClick={() => {
                const nextStatus = isCompleted ? 'todo' : 'completed';
                void onTaskUpdate({ ...task, status: nextStatus });
              }}
            />
          ) : null}
          {compactActions ? (
            <Dropdown
              trigger={['click']}
              menu={{ items: moreMenuItems }}
              placement="bottomRight"
              classNames={{ root: paperFloatingPanelClassNames.dropdown }}
            >
              <DSGhostButton
                size="sm"
                iconOnly
                icon="more"
                data-testid="task-manager-table-more-actions"
                aria-label="更多操作"
                title="更多操作"
              />
            </Dropdown>
          ) : (
            <>
              <DSGhostButton
                size="sm"
                iconOnly
                icon="play"
                className="task-manager-table-row__quick-action"
                disabled={!canStartFocus}
                aria-label="开始专注"
                title={isCompleted ? '已完成任务不可专注' : isRecurringTemplate ? '请在具体日期条目发起专注' : '开始专注'}
                onClick={() => onStartFocus?.(task)}
              />
              <DSGhostButton
                size="sm"
                iconOnly
                icon="calendar-day"
                className="task-manager-table-row__quick-action"
                disabled={!canPostpone}
                aria-label="改期到明天"
                title={
                  canPostpone
                    ? '改期到明天'
                    : (rawDateStr && rawDateStr >= tomorrowStr ? '已在明天或更晚' : '当前任务不支持快捷改期')
                }
                onClick={() => {
                  void onPostpone?.(task);
                }}
              />
              <DSGhostButton
                size="sm"
                iconOnly
                icon="edit"
                aria-label="编辑"
                title="编辑"
                onClick={() => onEdit(task)}
              />
            </>
          )}
          <Popconfirm
            title={
              isRecurringOccurrence
                ? '确定跳过此次重复日程吗？'
                : isRecurringTemplate
                  ? '删除整条重复规则？'
                  : '确定删除此任务吗？'
            }
            description={
              isRecurringOccurrence
                ? '仅跳过本次日程，不影响整条重复规则。'
                : isRecurringTemplate
                  ? '将删除该重复任务规则及相关未来日程。'
                  : undefined
            }
            onConfirm={(event) => {
              event?.stopPropagation();
              return onDelete(task);
            }}
            onCancel={(event) => event?.stopPropagation()}
            okText={
              isRecurringOccurrence
                ? '跳过此次'
                : isRecurringTemplate
                  ? '删除规则'
                  : '删除'
            }
            cancelText="取消"
            okButtonProps={{ danger: true }}
            classNames={{ root: paperFloatingPanelClassNames.popconfirm }}
          >
            <DSGhostButton
              size="sm"
              iconOnly
              icon="trash"
              intent="danger"
              aria-label={
                isRecurringOccurrence
                  ? '跳过此次重复日程'
                  : isRecurringTemplate
                    ? '删除重复规则'
                    : '删除'
              }
              title={
                isRecurringOccurrence
                  ? '跳过此次重复日程'
                  : isRecurringTemplate
                    ? '删除重复规则'
                    : '删除'
              }
            />
          </Popconfirm>
        </div>
      </div>
    </article>
  );
});

TaskManagerTaskTableRow.displayName = 'TaskManagerTaskTableRow';

const TaskManagerTaskTableView: React.FC<TaskManagerTaskTableViewProps> = ({
  tasks,
  settings,
  logicalDate,
  dayStartHour,
  selectedTaskId = null,
  recentlyCreatedTaskId = null,
  externalDateSortDirection,
  onEdit,
  onView,
  onTaskUpdate,
  onPostpone,
  onStartFocus,
  onQuickAdd,
  onDelete,
  onAddTask,
  onTaskRefresh,
}) => {
  const { message } = App.useApp();
  const resolvedDayStartHour = dayStartHour ?? settings?.schedule?.dayStartHour ?? 0;
  const effectiveDate = logicalDate || formatLogicalDate(undefined, resolvedDayStartHour);
  const tableScrollbar = useTransientScrollbar();
  const [sort, setSort] = useState<SortState>({
    key: 'time',
    direction: externalDateSortDirection ?? 'ascend',
  });
  const [quickAddValue, setQuickAddValue] = useState('');
  const [quickAddSubmitting, setQuickAddSubmitting] = useState(false);
  const quickAddSubmittingRef = useRef(false);
  const statusUpdatingTaskIdsRef = useRef<Set<string>>(new Set());
  const quickAddInputRef = useRef<HTMLInputElement | null>(null);
  const prevExternalDateSortRef = useRef(externalDateSortDirection);
  const headerViewportRef = useRef<HTMLDivElement | null>(null);
  const bodyScrollRef = useRef<HTMLDivElement | null>(null);
  const frameRef = useRef<HTMLDivElement | null>(null);
  const [frameWidth, setFrameWidth] = useState(0);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(0);
  const [fallbackVisibleCount, setFallbackVisibleCount] = useState(FALLBACK_CHUNK_SIZE);
  const resizeStateRef = useRef<ColumnResizeState | null>(null);
  const [resizingKey, setResizingKey] = useState<TaskManagerTableColumnKey | null>(null);
  const [manualResize, setManualResize] = useState<ManualResizeState | null>(null);
  const sortedTasks = useMemo(
    () => sortTaskManagerTableTasks(tasks, sort.key, sort.direction, effectiveDate, resolvedDayStartHour),
    [effectiveDate, resolvedDayStartHour, sort.direction, sort.key, tasks],
  );
  const prevSortRef = useRef<SortState>(sort);
  const prevLengthRef = useRef<number>(sortedTasks.length);

  useEffect(() => {
    if (
      externalDateSortDirection
      && externalDateSortDirection !== prevExternalDateSortRef.current
    ) {
      prevExternalDateSortRef.current = externalDateSortDirection;
      setSort({ key: 'time', direction: externalDateSortDirection });
    }
  }, [externalDateSortDirection]);

  useEffect(() => {
    if (!recentlyCreatedTaskId || !bodyScrollRef.current) return;
    const escapedId = typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
      ? CSS.escape(recentlyCreatedTaskId)
      : recentlyCreatedTaskId.replace(/"/g, '\\"');
    const rowEl = bodyScrollRef.current.querySelector<HTMLElement>(`[data-task-id="${escapedId}"]`);
    rowEl?.scrollIntoView?.({ block: 'nearest' });
  }, [recentlyCreatedTaskId, sortedTasks]);

  const notifyMessage = (type: 'warning' | 'error', text: string) => {
    const fn = message?.[type];
    if (typeof fn === 'function') {
      fn(text);
    } else {
      staticMessage[type](text);
    }
  };

  const handleProjectStatusChange = async (
    task: Task,
    nextStatus: keyof typeof PROJECT_STATUS_META,
  ) => {
    if (statusUpdatingTaskIdsRef.current.has(task.id)) return;
    const currentStatus = getProjectStatus(task, effectiveDate, resolvedDayStartHour);
    if (currentStatus === nextStatus) return;
    if (
      currentStatus === 'completed'
      && nextStatus !== 'completed'
      && hasProjectReachedTarget(task, effectiveDate, resolvedDayStartHour)
    ) {
      notifyMessage('warning', PROJECT_PROGRESS_FULL_BLOCK_MESSAGE);
      return;
    }
    const startDate = resolveProjectStartDate(task, resolvedDayStartHour);
    if (nextStatus === 'in_progress' && startDate && startDate > effectiveDate) {
      notifyMessage('warning', '项目开始日期晚于今天，暂不能设为进行中');
      return;
    }
    statusUpdatingTaskIdsRef.current.add(task.id);
    try {
      const result = await setProjectTaskStatus({
        taskId: task.id,
        date: effectiveDate,
        status: nextStatus,
      });
      if (!result.changed) {
        notifyMessage('warning', '项目状态未变更，请确认项目日期与当前进度');
        return;
      }
      await onTaskRefresh?.();
    } catch (error) {
      console.error('Update project status failed:', error);
      notifyMessage('error', '更新项目状态失败，请重试');
    } finally {
      statusUpdatingTaskIdsRef.current.delete(task.id);
    }
  };

  const submitQuickAdd = async () => {
    if (quickAddSubmittingRef.current) return;
    const trimmed = sanitizeTaskTitle(quickAddValue);
    if (!trimmed || !onQuickAdd) return;
    quickAddSubmittingRef.current = true;
    setQuickAddSubmitting(true);
    try {
      const result = await onQuickAdd(trimmed);
      if (result !== null) {
        setQuickAddValue('');
      }
    } finally {
      quickAddSubmittingRef.current = false;
      setQuickAddSubmitting(false);
    }
  };

  useEffect(() => {
    const frame = frameRef.current;
    const bodyScroll = bodyScrollRef.current;
    if (!frame && !bodyScroll) return undefined;

    const measure = () => {
      if (frame) setFrameWidth(frame.clientWidth);
      if (bodyScroll) setViewportHeight(bodyScroll.clientHeight);
    };
    measure();

    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', measure);
      return () => window.removeEventListener('resize', measure);
    }

    const observer = new ResizeObserver(measure);
    if (frame) observer.observe(frame);
    if (bodyScroll) observer.observe(bodyScroll);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    setFallbackVisibleCount(FALLBACK_CHUNK_SIZE);
  }, [sort.direction, sort.key, sortedTasks.length]);

  useEffect(() => {
    const sortChanged = (
      prevSortRef.current.key !== sort.key
      || prevSortRef.current.direction !== sort.direction
    );
    const lengthChanged = prevLengthRef.current !== sortedTasks.length;
    prevSortRef.current = sort;
    prevLengthRef.current = sortedTasks.length;

    if (sortChanged || (lengthChanged && sortedTasks.length <= LARGE_LIST_THRESHOLD)) {
      setScrollTop((prev) => (prev !== 0 ? 0 : prev));
      if (bodyScrollRef.current && bodyScrollRef.current.scrollTop !== 0) {
        bodyScrollRef.current.scrollTop = 0;
      }
      return;
    }

    if (sortedTasks.length > LARGE_LIST_THRESHOLD) {
      const maxScrollTop = Math.max(0, sortedTasks.length * TABLE_ROW_HEIGHT - viewportHeight);
      setScrollTop((prev) => (prev > maxScrollTop ? maxScrollTop : prev));
      if (bodyScrollRef.current && bodyScrollRef.current.scrollTop > maxScrollTop) {
        bodyScrollRef.current.scrollTop = maxScrollTop;
      }
    }
  }, [sort, sortedTasks.length, viewportHeight]);

  const visibleColumns = useMemo(
    () => getVisibleTableColumns(frameWidth),
    [frameWidth],
  );
  const visibleColumnKeys = useMemo(
    () => new Set<TaskManagerTableColumnKey>(visibleColumns.map((column) => column.key)),
    [visibleColumns],
  );
  const horizontalPadding = getTableHorizontalPadding(frameWidth);

  const fittedTable = useMemo(() => {
    const available = frameWidth > 0 ? frameWidth : DEFAULT_TABLE_MIN_WIDTH;
    const autoWidths = computeAutoFitColumnWidths(available, visibleColumns, horizontalPadding);

    let widthMap: ColumnWidthState;
    if (!manualResize) {
      widthMap = autoWidths;
    } else if (available <= manualResize.anchorFrameWidth || manualResize.anchorFrameWidth === 0) {
      widthMap = manualResize.widths;
    } else {
      const wasNarrowDrag = manualResize.anchorFrameWidth > 0 && manualResize.anchorFrameWidth < DEFAULT_TABLE_MIN_WIDTH;
      widthMap = Object.fromEntries(
        TASK_MANAGER_TABLE_COLUMNS.map((column) => {
          if (!manualResize.editedKeys.includes(column.key)) {
            return [column.key, Math.max(manualResize.widths[column.key], autoWidths[column.key])];
          }
          if (wasNarrowDrag) {
            const delta = manualResize.widths[column.key] - manualResize.baselineWidths[column.key];
            const expanded = clampColumnWidth(
              autoWidths[column.key] + delta,
              column,
              Math.min(column.minWidth, manualResize.widths[column.key]),
            );
            return [column.key, expanded];
          }
          return [column.key, manualResize.widths[column.key]];
        }),
      ) as ColumnWidthState;
    }

    const widths = visibleColumns.map((column) => widthMap[column.key]);
    return {
      widthMap,
      compactActions: widthMap.actions < TABLE_COMPACT_ACTIONS_THRESHOLD,
      template: widths.map((width) => `${width}px`).join(' '),
      minWidth: widths.reduce((total, width) => total + width, horizontalPadding),
    };
  }, [frameWidth, horizontalPadding, manualResize, visibleColumns]);

  const stopResizeRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    const stopResize = () => {
      const current = resizeStateRef.current;
      if (current?.target) {
        if (current.onLostPointerCapture) {
          current.target.removeEventListener('lostpointercapture', current.onLostPointerCapture);
        }
        if (typeof current.pointerId === 'number') {
          try {
            if (current.target.hasPointerCapture?.(current.pointerId)) {
              current.target.releasePointerCapture?.(current.pointerId);
            }
          } catch {
            // ignore release failures
          }
        }
      }
      resizeStateRef.current = null;
      setResizingKey(null);
    };
    stopResizeRef.current = stopResize;

    const handlePointerMove = (event: PointerEvent) => {
      const resizeState = resizeStateRef.current;
      if (!resizeState) return;
      if (
        typeof resizeState.pointerId === 'number'
        && typeof event.pointerId === 'number'
        && event.pointerId !== resizeState.pointerId
      ) {
        return;
      }

      const column = TASK_MANAGER_TABLE_COLUMNS.find((item) => item.key === resizeState.key);
      if (!column) return;

      const nextWidth = clampColumnWidth(
        resizeState.startWidth + event.clientX - resizeState.startX,
        column,
        Math.min(column.minWidth, resizeState.startWidth),
      );
      setManualResize((current) => {
        if (!current || current.widths[resizeState.key] === nextWidth) {
          return current;
        }
        return {
          ...current,
          widths: { ...current.widths, [resizeState.key]: nextWidth },
        };
      });
    };

    const handlePointerEnd = (event: PointerEvent) => {
      const resizeState = resizeStateRef.current;
      if (!resizeState) return;
      if (
        typeof resizeState.pointerId === 'number'
        && typeof event.pointerId === 'number'
        && event.pointerId !== resizeState.pointerId
      ) {
        return;
      }
      stopResize();
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') stopResize();
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerEnd);
    window.addEventListener('pointercancel', handlePointerEnd);
    window.addEventListener('blur', stopResize);
    window.addEventListener('keydown', handleKeyDown);

    return () => {
      stopResize();
      stopResizeRef.current = null;
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerEnd);
      window.removeEventListener('pointercancel', handlePointerEnd);
      window.removeEventListener('blur', stopResize);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, []);

  const handleSort = (key: TaskManagerTableSortKey) => {
    setSort((current) => (
      current.key === key
        ? { key, direction: current.direction === 'ascend' ? 'descend' : 'ascend' }
        : { key, direction: 'ascend' }
    ));
  };

  const handleResizeStart = (
    column: (typeof TASK_MANAGER_TABLE_COLUMNS)[number],
    event: React.PointerEvent<HTMLSpanElement>,
  ) => {
    if (column.resizable === false) return;
    if (event.button !== 0) return;

    event.preventDefault();
    event.stopPropagation();
    stopResizeRef.current?.();
    const target = event.currentTarget;
    const onLostPointerCapture = () => {
      stopResizeRef.current?.();
    };
    target.addEventListener('lostpointercapture', onLostPointerCapture);
    try {
      target.setPointerCapture?.(event.pointerId);
    } catch {
      // ignore pointer capture failures in unsupported environments
    }

    const activeWidths = fittedTable.widthMap;
    const available = frameWidth > 0 ? frameWidth : DEFAULT_TABLE_MIN_WIDTH;
    const autoAtAvailable = computeAutoFitColumnWidths(available, visibleColumns, horizontalPadding);

    setManualResize((current) => {
      if (!current) {
        return {
          widths: activeWidths,
          baselineWidths: autoAtAvailable,
          editedKeys: [column.key],
          anchorFrameWidth: frameWidth > 0 ? frameWidth : 0,
        };
      }
      const editedKeys = current.editedKeys.includes(column.key)
        ? current.editedKeys
        : [...current.editedKeys, column.key];
      const preservedBaselines = Object.fromEntries(
        current.editedKeys.map((key) => [key, current.baselineWidths[key]]),
      );
      return {
        widths: activeWidths,
        baselineWidths: {
          ...autoAtAvailable,
          ...preservedBaselines,
        } as ColumnWidthState,
        editedKeys,
        anchorFrameWidth: frameWidth > 0 ? frameWidth : 0,
      };
    });

    resizeStateRef.current = {
      key: column.key,
      startX: event.clientX,
      startWidth: activeWidths[column.key],
      target,
      pointerId: event.pointerId,
      onLostPointerCapture,
    };
    setResizingKey(column.key);
    tableScrollbar.showScrollbar();
  };

  const handleResizeReset = (
    column: (typeof TASK_MANAGER_TABLE_COLUMNS)[number],
    event: React.MouseEvent<HTMLSpanElement>,
  ) => {
    if (column.resizable === false) return;
    event.preventDefault();
    event.stopPropagation();
    setManualResize((current) => {
      if (!current) return null;
      const remainingEdited = current.editedKeys.filter((key) => key !== column.key);
      if (remainingEdited.length === 0) {
        return null;
      }
      const available = frameWidth > 0 ? frameWidth : DEFAULT_TABLE_MIN_WIDTH;
      const autoAtAvailable = computeAutoFitColumnWidths(available, visibleColumns, horizontalPadding);
      return {
        ...current,
        widths: { ...current.widths, [column.key]: autoAtAvailable[column.key] },
        baselineWidths: { ...current.baselineWidths, [column.key]: autoAtAvailable[column.key] },
        editedKeys: remainingEdited,
      };
    });
  };

  const handleTableScroll: React.UIEventHandler<HTMLDivElement> = (event) => {
    tableScrollbar.handleScroll(event);
    const nextScrollLeft = event.currentTarget.scrollLeft;
    if (headerViewportRef.current && headerViewportRef.current.scrollLeft !== nextScrollLeft) {
      headerViewportRef.current.scrollLeft = nextScrollLeft;
    }
    setScrollTop(event.currentTarget.scrollTop);
  };

  const handleHeaderScroll: React.UIEventHandler<HTMLDivElement> = (event) => {
    const nextScrollLeft = event.currentTarget.scrollLeft;
    if (bodyScrollRef.current && bodyScrollRef.current.scrollLeft !== nextScrollLeft) {
      bodyScrollRef.current.scrollLeft = nextScrollLeft;
    }
  };

  const windowSlice = useMemo(() => {
    const total = sortedTasks.length;
    if (total <= LARGE_LIST_THRESHOLD) {
      return {
        items: sortedTasks,
        topPad: 0,
        bottomPad: 0,
        hasMoreFallback: false,
      };
    }

    if (viewportHeight > 0) {
      const maxScrollTop = Math.max(0, total * TABLE_ROW_HEIGHT - viewportHeight);
      const effectiveScrollTop = Math.min(scrollTop, maxScrollTop);
      const startIndex = Math.max(0, Math.floor(effectiveScrollTop / TABLE_ROW_HEIGHT) - VIRTUAL_OVERSCAN);
      const endIndex = Math.min(
        total,
        Math.ceil((effectiveScrollTop + viewportHeight) / TABLE_ROW_HEIGHT) + VIRTUAL_OVERSCAN,
      );
      return {
        items: sortedTasks.slice(startIndex, endIndex),
        topPad: startIndex * TABLE_ROW_HEIGHT,
        bottomPad: (total - endIndex) * TABLE_ROW_HEIGHT,
        hasMoreFallback: false,
      };
    }

    const endIndex = Math.min(total, fallbackVisibleCount);
    return {
      items: sortedTasks.slice(0, endIndex),
      topPad: 0,
      bottomPad: 0,
      hasMoreFallback: endIndex < total,
    };
  }, [fallbackVisibleCount, scrollTop, sortedTasks, viewportHeight]);

  const renderHeaderCell = (column: (typeof TASK_MANAGER_TABLE_COLUMNS)[number]) => {
    if (!column.sortable) {
      return <span key={column.key}>{column.label}</span>;
    }

    const sortKey = column.key as TaskManagerTableSortKey;
    const active = sort.key === sortKey;
    return (
      <button
        key={column.key}
        type="button"
        className={`task-manager-table-header__sort${active ? ' task-manager-table-header__sort--active' : ''}`}
        aria-sort={active ? (sort.direction === 'ascend' ? 'ascending' : 'descending') : 'none'}
        onClick={() => handleSort(sortKey)}
      >
        <span>{column.label}</span>
        <i aria-hidden="true">{active && sort.direction === 'descend' ? '↓' : '↑'}</i>
      </button>
    );
  };

  return (
    <section
      className="task-manager-table-view"
      data-testid="task-manager-table-view"
      style={{
        '--task-table-columns': fittedTable.template,
        '--task-table-min-width': `${fittedTable.minWidth}px`,
      } as React.CSSProperties}
    >
      <div
        ref={frameRef}
        className="task-manager-table-view__frame"
        data-testid="task-manager-list-card"
      >
        {onQuickAdd ? (
          <div className="tm-quickadd">
            <FigmaIcon name="plus" size={14} className="tm-quickadd__icon" aria-hidden="true" />
            <input
              ref={quickAddInputRef}
              id="tm-quickadd-input"
              data-testid="task-manager-quickadd-input"
              type="text"
              maxLength={MAX_TASK_TITLE_LENGTH}
              className="tm-quickadd__input"
              placeholder="快速添加任务，按 Enter 创建…"
              value={quickAddValue}
              disabled={quickAddSubmitting}
              aria-label="快速添加任务"
              onChange={(event) => setQuickAddValue(event.target.value)}
              onKeyDown={(event) => {
                if (isImeComposingEvent(event)) return;
                if (event.key === 'Enter') {
                  event.preventDefault();
                  void submitQuickAdd();
                } else if (event.key === 'Escape') {
                  event.preventDefault();
                  setQuickAddValue('');
                  event.currentTarget.blur();
                }
              }}
            />
            <span className="tm-quickadd__hint" aria-hidden="true">Enter</span>
          </div>
        ) : null}
        <div
          ref={headerViewportRef}
          className="task-manager-table-header-viewport"
          data-testid="task-manager-table-header-viewport"
          onScroll={handleHeaderScroll}
        >
          <div
            className="task-manager-table-header"
            data-testid="task-manager-table-header"
            data-column-template={fittedTable.template}
          >
            {visibleColumns.map((column) => {
              const isSorted = column.sortable && sort.key === column.key;
              const ariaSortValue = column.sortable
                ? (isSorted ? (sort.direction === 'ascend' ? 'ascending' : 'descending') : 'none')
                : undefined;
              return (
                <div
                  key={column.key}
                  role="columnheader"
                  aria-sort={ariaSortValue}
                  className={`task-manager-table-header__cell${resizingKey === column.key ? ' task-manager-table-header__cell--resizing' : ''}`}
                  data-column-key={column.key}
                >
                  {renderHeaderCell(column)}
                  {column.resizable !== false ? (
                    <span
                      className="task-manager-table-header__resize-handle"
                      role="separator"
                      aria-label={`调整${column.label}列宽`}
                      aria-orientation="vertical"
                      aria-valuenow={fittedTable.widthMap[column.key]}
                      aria-valuemin={column.minWidth}
                      aria-valuemax={column.maxWidth}
                      title="拖拽调整列宽，双击恢复默认宽度"
                      tabIndex={-1}
                      onPointerDown={(event) => handleResizeStart(column, event)}
                      onDoubleClick={(event) => handleResizeReset(column, event)}
                    />
                  ) : null}
                </div>
              );
            })}
          </div>
        </div>
        <div
          ref={bodyScrollRef}
          data-testid="task-manager-table-scroll"
          className={`task-manager-table-view__scroll task-manager-scroll-fade-y ${tableScrollbar.scrollbarClassName}`}
          onScroll={handleTableScroll}
        >
          <div className="task-manager-table-view__surface">
            {sortedTasks.length > 0 ? (
              <>
                <div
                  className="task-manager-table-body"
                  style={
                    windowSlice.topPad > 0 || windowSlice.bottomPad > 0
                      ? { paddingTop: windowSlice.topPad, paddingBottom: windowSlice.bottomPad }
                      : undefined
                  }
                >
                  {windowSlice.items.map((task) => (
                    <TaskManagerTaskTableRow
                      key={task.id}
                      task={task}
                      settings={settings}
                      effectiveDate={effectiveDate}
                      resolvedDayStartHour={resolvedDayStartHour}
                      columnTemplate={fittedTable.template}
                      visibleColumnKeys={visibleColumnKeys}
                      compactActions={fittedTable.compactActions}
                      isSelected={Boolean(selectedTaskId && selectedTaskId === task.id)}
                      isNew={Boolean(recentlyCreatedTaskId && recentlyCreatedTaskId === task.id)}
                      onEdit={onEdit}
                      onView={onView}
                      onTaskUpdate={onTaskUpdate}
                      onProjectStatusChange={handleProjectStatusChange}
                      onPostpone={onPostpone}
                      onStartFocus={onStartFocus}
                      onDelete={onDelete}
                    />
                  ))}
                </div>
                {windowSlice.hasMoreFallback ? (
                  <div className="task-manager-table-view__load-more">
                    <DSButton
                      size="sm"
                      mode="outlined"
                      intent="solid"
                      onClick={() => setFallbackVisibleCount((count) => Math.min(sortedTasks.length, count + FALLBACK_CHUNK_SIZE))}
                    >
                      加载更多（剩余 {sortedTasks.length - windowSlice.items.length} 项）
                    </DSButton>
                  </div>
                ) : null}
              </>
            ) : (
              <TaskManagerEmptyState
                view="table"
                density="compact"
                className="task-manager-table-view__empty"
                onAddTask={onAddTask}
              />
            )}
          </div>
        </div>
      </div>
    </section>
  );
};

export default TaskManagerTaskTableView;
