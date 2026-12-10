import React from 'react';
import { Popconfirm } from 'antd';
import { DSGhostButton, DSTag } from '../../../components/design-system';
import dayjs from 'dayjs';
import type {
  DraggableProvidedDragHandleProps,
  DraggableProvidedDraggableProps,
} from '@hello-pangea/dnd';
import type { Task } from '../../../types';
import { getProjectStatus, isProjectTask, PROJECT_STATUS_META } from '../../../services/projectRules';
import { resolveTaskProgressMetrics } from '../../../services/taskProgressMetrics';
import { TASK_QUADRANTS, TASK_SCENES, TASK_STATUSES } from '../../../utils/constants';
import { IconLabel } from '../../../components/generated-icons/IconLabel';

type MaybePromise<T> = T | Promise<T>;

export type TaskManagerDraggableTaskCardVariant = 'kanban' | 'quadrant';

type TaskManagerDraggableTaskCardProps = {
  task: Task;
  variant: TaskManagerDraggableTaskCardVariant;
  accentColor?: string;
  draggableProps?: DraggableProvidedDraggableProps;
  dragHandleProps?: DraggableProvidedDragHandleProps | null;
  isDragging?: boolean;
  isClone?: boolean;
  isSelected?: boolean;
  compact?: boolean;
  onEdit: (task: Task) => void;
  onView: (task: Task) => void;
  onTaskUpdate?: (task: Task) => MaybePromise<void>;
  onDelete?: (task: Task) => MaybePromise<void>;
};

const stopActionEvent = (event: React.MouseEvent<HTMLElement>) => {
  event.stopPropagation();
};

type DraggableTaskCardStyle = React.CSSProperties & {
  '--task-manager-card-accent': string;
};

const TaskManagerDraggableTaskCard = React.forwardRef<HTMLElement, TaskManagerDraggableTaskCardProps>(({
  task,
  variant,
  accentColor,
  draggableProps,
  dragHandleProps,
  isDragging = false,
  isClone = false,
  isSelected = false,
  compact = false,
  onEdit,
  onView,
  onTaskUpdate,
  onDelete,
}, ref) => {
  const statusMeta = isProjectTask(task)
    ? null
    : (TASK_STATUSES[task.status] || TASK_STATUSES.todo);
  const projectStatus = isProjectTask(task) ? getProjectStatus(task) : null;
  const metrics = isProjectTask(task) ? resolveTaskProgressMetrics(task, dayjs().format('YYYY-MM-DD')) : null;
  const color = task.color || accentColor || 'var(--lm-paper-accent)';
  const cardStyle: DraggableTaskCardStyle = {
    ...(draggableProps?.style as React.CSSProperties | undefined),
    '--task-manager-card-accent': color,
  };

  const handleComplete = (event: React.MouseEvent<HTMLElement>) => {
    event.stopPropagation();
    if (!onTaskUpdate || task.dateMode === 'recurring') return;
    const nextStatus = task.status === 'completed' ? 'todo' : 'completed';
    void onTaskUpdate({ ...task, status: nextStatus });
  };

  const className = [
    'task-manager-task-card',
    'task-manager-draggable-task-card',
    `task-manager-draggable-task-card--${variant}`,
    variant === 'kanban' ? 'task-manager-kanban__task' : 'task-manager-quadrant__task',
    compact ? 'task-manager-task-card--compact task-manager-draggable-task-card--compact' : '',
    isSelected ? 'task-manager-task-card--selected' : '',
    isDragging ? 'task-manager-draggable-task-card--dragging' : '',
    isClone ? 'task-manager-draggable-task-card--clone' : '',
  ].filter(Boolean).join(' ');

  return (
    <article
      ref={ref}
      {...draggableProps}
      className={className}
      data-dnd-card-kind={variant}
      data-dnd-card-clone={isClone ? 'true' : 'false'}
      title={task.title}
      style={cardStyle}
    >
      <div
        {...dragHandleProps}
        className="task-manager-draggable-task-card__handle"
        role="button"
        tabIndex={0}
        aria-label={`拖动任务：${task.title}`}
        onClick={() => onView(task)}
      >
        <div className="task-manager-task-card__head">
          <span
            className="task-manager-task-card__color task-manager-draggable-task-card__color"
            style={{ backgroundColor: color }}
            aria-hidden="true"
          />
          <div className="task-manager-task-card__title-wrap">
            <h3 className="task-manager-task-card__title">{task.title}</h3>
            {task.description && !compact ? (
              <p className="task-manager-task-card__description">{task.description}</p>
            ) : null}
          </div>
        </div>

        <div className="task-manager-task-card__meta">
          {task.dateMode === 'recurring' ? <DSTag>重复规则</DSTag> : null}
          {task.scene ? (
            <DSTag>
              <IconLabel
                name={TASK_SCENES[task.scene].iconName}
                label={TASK_SCENES[task.scene].label}
                size={14}
              />
            </DSTag>
          ) : null}
          {task.quadrant && !compact ? (
            <DSTag>
              <IconLabel
                name={TASK_QUADRANTS[task.quadrant].iconName}
                label={TASK_QUADRANTS[task.quadrant].label}
                size={14}
              />
            </DSTag>
          ) : null}
          {statusMeta && !compact ? (
            <DSTag>
              <IconLabel name={statusMeta.iconName} label={statusMeta.label} size={14} />
            </DSTag>
          ) : null}
          {projectStatus ? <DSTag>{PROJECT_STATUS_META[projectStatus].label}</DSTag> : null}
        </div>

        {metrics ? (
          <div className="task-manager-task-card__progress">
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
            <span className="task-manager-task-card__progress-label">
              {metrics.currentDisplay} / {metrics.totalDisplay} {metrics.unit}
            </span>
          </div>
        ) : null}
      </div>

      <div
        className="task-manager-task-card__actions task-manager-draggable-task-card__actions"
        onClick={stopActionEvent}
      >
        {task.dateMode !== 'recurring' ? (
          <DSGhostButton
            size="sm"
            iconOnly
            icon="check-circle"
            onClick={handleComplete}
            title={task.status === 'completed' ? '标记为未完成' : '标记为完成'}
            aria-label={task.status === 'completed' ? '标记为未完成' : '标记为完成'}
          />
        ) : null}
        <DSGhostButton
          size="sm"
          iconOnly
          icon="edit"
          onClick={(event) => {
            event.stopPropagation();
            onEdit(task);
          }}
          title="编辑"
          aria-label="编辑"
        />
        {onDelete ? (
          <Popconfirm
            title="确定删除此任务吗？"
            onConfirm={(event) => {
              event?.stopPropagation();
              void onDelete(task);
            }}
            onCancel={(event) => event?.stopPropagation()}
            okText="删除"
            cancelText="取消"
            okButtonProps={{ danger: true }}
            classNames={{ root: 'task-manager-paper-popconfirm' }}
          >
            <DSGhostButton size="sm" iconOnly icon="trash" intent="danger" title="删除" aria-label="删除" />
          </Popconfirm>
        ) : null}
      </div>
    </article>
  );
});

TaskManagerDraggableTaskCard.displayName = 'TaskManagerDraggableTaskCard';

export default TaskManagerDraggableTaskCard;
