import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Button, Popconfirm, Progress, Tooltip } from 'antd';
import dayjs from 'dayjs';
import type { AppSettings, Task } from '../../../types';
import { getProjectStatus, isProjectTask, PROJECT_STATUS_META } from '../../../services/projectRules';
import { resolveTaskProgressMetrics } from '../../../services/taskProgressMetrics';
import { TASK_QUADRANTS, TASK_SCENES, TASK_STATUSES } from '../../../utils/constants';
import { useTransientScrollbar } from '../../../hooks/useTransientScrollbar';
import { greenhouseModalFloatingPanelClassNames } from '../../../components/greenhouse-modal';
import { figmaGreenhouseAssetGroups, figmaGreenhouseAssets } from '../../../assets/figma-greenhouse/figmaAssetManifest';
import TaskManagerEmptyState from './TaskManagerEmptyState';
import {
  formatTaskDateTime,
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
  onEdit: (task: Task) => void;
  onView: (task: Task) => void;
  onTaskUpdate: (task: Task) => void | Promise<void>;
  onDelete: (task: Task) => void | Promise<void>;
};

type SortState = {
  key: TaskManagerTableSortKey;
  direction: 'ascend' | 'descend';
};

type TaskManagerTableColumnKey = (typeof TASK_MANAGER_TABLE_COLUMNS)[number]['key'];
type ColumnWidthState = Record<TaskManagerTableColumnKey, number>;
type ColumnResizeState = {
  key: TaskManagerTableColumnKey;
  startX: number;
  startWidth: number;
};

const taskManagerAssets = figmaGreenhouseAssets.taskManager;
const taskManagerGroups = figmaGreenhouseAssetGroups.taskManager;

const clampColumnWidth = (
  width: number,
  column: (typeof TASK_MANAGER_TABLE_COLUMNS)[number],
) => Math.min(column.maxWidth, Math.max(column.minWidth, Math.round(width)));

const buildDefaultColumnWidths = (): ColumnWidthState => Object.fromEntries(
  TASK_MANAGER_TABLE_COLUMNS.map((column) => [column.key, column.defaultWidth]),
) as ColumnWidthState;

const actionIconForDelete = (task: Task) => (
  task.dateMode === 'recurring'
    ? taskManagerGroups.taskActions.recurringDelete
    : taskManagerGroups.taskActions.delete
);

const TaskManagerTaskTableView: React.FC<TaskManagerTaskTableViewProps> = ({
  tasks,
  settings,
  onEdit,
  onView,
  onTaskUpdate,
  onDelete,
}) => {
  const tableScrollbar = useTransientScrollbar();
  const [sort, setSort] = useState<SortState>({ key: 'time', direction: 'ascend' });
  const headerViewportRef = useRef<HTMLDivElement | null>(null);
  const resizeStateRef = useRef<ColumnResizeState | null>(null);
  const [resizingKey, setResizingKey] = useState<TaskManagerTableColumnKey | null>(null);
  const [columnWidths, setColumnWidths] = useState<ColumnWidthState>(() => buildDefaultColumnWidths());
  const sortedTasks = useMemo(
    () => sortTaskManagerTableTasks(tasks, sort.key, sort.direction),
    [sort.direction, sort.key, tasks],
  );
  const tableColumnTemplate = useMemo(
    () => TASK_MANAGER_TABLE_COLUMNS.map((column) => `${columnWidths[column.key]}px`).join(' '),
    [columnWidths],
  );
  const tableMinWidth = useMemo(
    () => TASK_MANAGER_TABLE_COLUMNS.reduce((total, column) => total + columnWidths[column.key], 64),
    [columnWidths],
  );

  useEffect(() => {
    const handlePointerMove = (event: PointerEvent) => {
      const resizeState = resizeStateRef.current;
      if (!resizeState) return;

      const column = TASK_MANAGER_TABLE_COLUMNS.find((item) => item.key === resizeState.key);
      if (!column) return;

      const nextWidth = clampColumnWidth(
        resizeState.startWidth + event.clientX - resizeState.startX,
        column,
      );
      setColumnWidths((current) => (
        current[resizeState.key] === nextWidth
          ? current
          : { ...current, [resizeState.key]: nextWidth }
      ));
    };

    const stopResize = () => {
      resizeStateRef.current = null;
      setResizingKey(null);
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') stopResize();
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', stopResize);
    window.addEventListener('blur', stopResize);
    window.addEventListener('keydown', handleKeyDown);

    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', stopResize);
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

    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    resizeStateRef.current = {
      key: column.key,
      startX: event.clientX,
      startWidth: columnWidths[column.key],
    };
    setResizingKey(column.key);
    tableScrollbar.showScrollbar();
  };

  const handleTableScroll: React.UIEventHandler<HTMLDivElement> = (event) => {
    tableScrollbar.handleScroll(event);
    if (headerViewportRef.current) {
      headerViewportRef.current.scrollLeft = event.currentTarget.scrollLeft;
    }
  };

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

  const renderProgress = (task: Task) => {
    if (!isProjectTask(task) || !task.progressConfig) {
      return <span className="task-manager-table-row__muted">-</span>;
    }

    const metrics = resolveTaskProgressMetrics(task, dayjs().format('YYYY-MM-DD'));
    if (!metrics) return <span className="task-manager-table-row__muted">-</span>;

    return (
      <div className="task-manager-table-row__progress">
        <Progress percent={metrics.percent} size="small" showInfo={false} />
        <span>{metrics.currentDisplay} / {metrics.totalDisplay} {metrics.unit}</span>
      </div>
    );
  };

  const renderStatus = (task: Task) => {
    const statusAsset = taskManagerGroups.taskMetaIcons.status;
    const projectStatus = isProjectTask(task) ? getProjectStatus(task) : null;
    const statusColor = projectStatus
      ? PROJECT_STATUS_META[projectStatus].color
      : TASK_STATUSES[task.status]?.color;
    const statusLabel = projectStatus
      ? PROJECT_STATUS_META[projectStatus].label
      : getTaskStatusLabel(task);

    return (
      <span className="task-manager-table-row__pill task-manager-table-row__pill--status" style={{ '--pill-color': statusColor || '#548d3d' } as React.CSSProperties}>
        <img src={taskManagerAssets[statusAsset]} data-asset-name={statusAsset} alt="" aria-hidden="true" draggable={false} />
        {statusLabel}
      </span>
    );
  };

  const renderActions = (task: Task) => {
    const completeAsset = task.dateMode === 'recurring'
      ? taskManagerGroups.taskActions.recurringComplete
      : taskManagerGroups.taskActions.complete;
    const editAsset = taskManagerGroups.taskActions.edit;
    const deleteAsset = actionIconForDelete(task);

    return (
      <div className="task-manager-table-row__actions" onClick={(event) => event.stopPropagation()}>
        {task.dateMode !== 'recurring' ? (
          <Tooltip title={task.status === 'completed' ? '标记为未完成' : '标记为完成'}>
            <Button
              type="text"
              aria-label={task.status === 'completed' ? '标记为未完成' : '标记为完成'}
              onClick={() => {
                const nextStatus = task.status === 'completed' ? 'todo' : 'completed';
                void onTaskUpdate({ ...task, status: nextStatus });
              }}
            >
              <img src={taskManagerAssets[completeAsset]} data-asset-name={completeAsset} alt="" aria-hidden="true" draggable={false} />
            </Button>
          </Tooltip>
        ) : null}
        <Tooltip title="编辑">
          <Button type="text" aria-label="编辑" onClick={() => onEdit(task)}>
            <img src={taskManagerAssets[editAsset]} data-asset-name={editAsset} alt="" aria-hidden="true" draggable={false} />
          </Button>
        </Tooltip>
        <Popconfirm
          title="确定删除此任务吗？"
          onConfirm={(event) => {
            event?.stopPropagation();
            onDelete(task);
          }}
          onCancel={(event) => event?.stopPropagation()}
          okText="删除"
          cancelText="取消"
          okButtonProps={{ danger: true }}
          classNames={{ root: greenhouseModalFloatingPanelClassNames.popconfirm }}
        >
          <Tooltip title="删除">
            <Button type="text" aria-label="删除" danger>
              <img src={taskManagerAssets[deleteAsset]} data-asset-name={deleteAsset} alt="" aria-hidden="true" draggable={false} />
            </Button>
          </Tooltip>
        </Popconfirm>
      </div>
    );
  };

  return (
    <section
      className="task-manager-table-view"
      data-testid="task-manager-table-view"
      style={{
        '--task-table-columns': tableColumnTemplate,
        '--task-table-min-width': `${tableMinWidth}px`,
      } as React.CSSProperties}
    >
      <div className="task-manager-table-view__frame" data-testid="task-manager-list-card">
        <div
          ref={headerViewportRef}
          className="task-manager-table-header-viewport"
          data-testid="task-manager-table-header-viewport"
        >
          <div
            className="task-manager-table-header"
            data-testid="task-manager-table-header"
            data-column-template={tableColumnTemplate}
          >
            {TASK_MANAGER_TABLE_COLUMNS.map((column) => (
              <div
                key={column.key}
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
                    aria-valuenow={columnWidths[column.key]}
                    aria-valuemin={column.minWidth}
                    aria-valuemax={column.maxWidth}
                    tabIndex={-1}
                    onPointerDown={(event) => handleResizeStart(column, event)}
                  />
                ) : null}
              </div>
            ))}
          </div>
        </div>
        <div
          data-testid="task-manager-table-scroll"
          className={`task-manager-table-view__scroll task-manager-scroll-fade-y ${tableScrollbar.scrollbarClassName}`}
          onScroll={handleTableScroll}
        >
          <div className="task-manager-table-view__surface">
          {sortedTasks.length > 0 ? (
            <div className="task-manager-table-body">
              {sortedTasks.map((task) => {
                const dateTime = formatTaskDateTime(task, settings);
                const sceneAsset = taskManagerGroups.taskMetaIcons.scene;
                const quadrantAsset = taskManagerGroups.taskMetaIcons.quadrant;
                const dateAsset = taskManagerGroups.taskMetaIcons.date;
                const taskAsset = taskManagerGroups.taskMetaIcons.taskIcon;
                const sceneColor = task.scene ? TASK_SCENES[task.scene]?.color : '#3c9fa0';
                const quadrantColor = task.quadrant ? TASK_QUADRANTS[task.quadrant]?.color : '#3383f6';

                return (
                  <article
                    key={task.id}
                    className="task-manager-table-row"
                    data-testid="task-manager-table-row"
                    data-column-template={tableColumnTemplate}
                    onClick={() => onView(task)}
                    title={task.title}
                  >
                    <div className="task-manager-table-row__task" data-column-key="task">
                      <img
                        src={taskManagerAssets[taskAsset]}
                        data-asset-name={taskAsset}
                        className="task-manager-table-row__plant"
                        alt=""
                        aria-hidden="true"
                        draggable={false}
                      />
                      <div className="task-manager-table-row__copy">
                        <button
                          type="button"
                          className="task-manager-table-row__title"
                          data-figma-color="#206236"
                          onClick={(event) => {
                            event.stopPropagation();
                            onView(task);
                          }}
                        >
                          {task.title}
                        </button>
                        {task.description ? (
                          <p className="task-manager-table-row__description">{task.description}</p>
                        ) : null}
                      </div>
                    </div>
                    <div className="task-manager-table-row__cell" data-column-key="time">
                      <span className="task-manager-table-row__pill">
                        <img src={taskManagerAssets[dateAsset]} data-asset-name={dateAsset} alt="" aria-hidden="true" draggable={false} />
                        <span>
                          {dateTime.date}
                          {dateTime.time ? <em>{dateTime.time}</em> : null}
                        </span>
                      </span>
                    </div>
                    <div data-column-key="progress">{renderProgress(task)}</div>
                    <div className="task-manager-table-row__cell" data-column-key="scene">
                      <span className="task-manager-table-row__pill" style={{ '--pill-color': sceneColor || '#3c9fa0' } as React.CSSProperties}>
                        <img src={taskManagerAssets[sceneAsset]} data-asset-name={sceneAsset} alt="" aria-hidden="true" draggable={false} />
                        {getTaskSceneLabel(task)}
                      </span>
                    </div>
                    <div className="task-manager-table-row__cell" data-column-key="quadrant">
                      <span className="task-manager-table-row__pill" style={{ '--pill-color': quadrantColor || '#3383f6' } as React.CSSProperties}>
                        <img src={taskManagerAssets[quadrantAsset]} data-asset-name={quadrantAsset} alt="" aria-hidden="true" draggable={false} />
                        {getTaskQuadrantLabel(task)}
                      </span>
                    </div>
                    <div className="task-manager-table-row__cell" data-column-key="status">{renderStatus(task)}</div>
                    <div data-column-key="actions">{renderActions(task)}</div>
                  </article>
                );
              })}
            </div>
          ) : (
            <TaskManagerEmptyState
              view="table"
              density="compact"
              className="task-manager-table-view__empty"
            />
          )}
          </div>
        </div>
      </div>
    </section>
  );
};

export default TaskManagerTaskTableView;
