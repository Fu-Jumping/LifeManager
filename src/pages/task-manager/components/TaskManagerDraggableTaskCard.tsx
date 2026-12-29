import React from 'react';
import { Popconfirm } from 'antd';
import { DSGhostButton, DSTag } from '../../../components/design-system';
import { stripMarkdownToPlainText } from '../../../utils/markdownPlainText';
import type {
  DraggableProvidedDragHandleProps,
  DraggableProvidedDraggableProps,
} from '@hello-pangea/dnd';
import type { Task } from '../../../types';
import { formatLogicalDate } from '../../../utils/logicalDate';
import { getProjectStatus, isProjectTask, PROJECT_STATUS_META } from '../../../services/projectRules';
import { resolveTaskProgressMetrics } from '../../../services/taskProgressMetrics';
import { TASK_QUADRANTS, TASK_SCENES, TASK_STATUSES } from '../../../utils/constants';
import {
  getTaskQuadrantDSTagColor,
  getTaskQuadrantTextColor,
  getTaskSceneDSTagColor,
  getTaskSceneTextColor,
} from '../../../utils/taskTagColors';
import { IconLabel } from '../../../components/generated-icons/IconLabel';

type MaybePromise<T> = T | Promise<T>;

export type TaskManagerDraggableTaskCardVariant = 'kanban' | 'quadrant';

type TaskManagerDraggableTaskCardProps = {
  task: Task;
  variant: TaskManagerDraggableTaskCardVariant;
  accentColor?: string;
  logicalDate?: string;
  dayStartHour?: number;
  draggableProps?: DraggableProvidedDraggableProps;
  dragHandleProps?: DraggableProvidedDragHandleProps | null;
  isDragging?: boolean;
  isClone?: boolean;
  isSelected?: boolean;
  compact?: boolean;
  onEdit: (task: Task) => void;
  onView: (task: Task) => void;
  onTaskUpdate?: (task: Task) => MaybePromise<boolean | void>;
  onDelete?: (task: Task) => MaybePromise<boolean | void>;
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
  logicalDate,
  dayStartHour = 0,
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
  const effectiveDate = logicalDate || formatLogicalDate(undefined, dayStartHour);
  const project = isProjectTask(task);
  const statusMeta = project
    ? null
    : (Object.prototype.hasOwnProperty.call(TASK_STATUSES, task.status)
        ? TASK_STATUSES[task.status]
        : TASK_STATUSES.todo);
  const sceneMeta = task.scene && Object.prototype.hasOwnProperty.call(TASK_SCENES, task.scene)
    ? TASK_SCENES[task.scene]
    : undefined;
  const quadrantMeta = task.quadrant && Object.prototype.hasOwnProperty.call(TASK_QUADRANTS, task.quadrant)
    ? TASK_QUADRANTS[task.quadrant]
    : undefined;
  const projectStatus = project ? getProjectStatus(task, effectiveDate, dayStartHour) : null;
  const isCompleted = project ? projectStatus === 'completed' : task.status === 'completed';
  const metrics = project ? resolveTaskProgressMetrics(task, effectiveDate, dayStartHour) : null;
  const color = task.color || accentColor || 'var(--lm-paper-accent)';
  const cardStyle: DraggableTaskCardStyle = {
    ...(draggableProps?.style as React.CSSProperties | undefined),
    '--task-manager-card-accent': color,
  };

  const handleComplete = (event: React.MouseEvent<HTMLElement>) => {
    event.stopPropagation();
    if (!onTaskUpdate || task.dateMode === 'recurring') return;
    const nextStatus = isCompleted ? 'todo' : 'completed';
    void onTaskUpdate({ ...task, status: nextStatus });
  };

  const handleCardKeyDown: React.KeyboardEventHandler<HTMLDivElement> = (event) => {
    const dragKeyDown = (
      dragHandleProps as { onKeyDown?: React.KeyboardEventHandler<HTMLDivElement> } | null | undefined
    )?.onKeyDown;
    dragKeyDown?.(event);
    if (!event.defaultPrevented && event.key === 'Enter') {
      event.preventDefault();
      onView(task);
    }
  };

  const className = [
    'task-manager-task-card',
    'task-manager-draggable-task-card',
    `task-manager-draggable-task-card--${variant}`,
    variant === 'kanban' ? 'task-manager-kanban__task' : 'task-manager-quadrant__task',
    compact ? 'task-manager-task-card--compact task-manager-draggable-task-card--compact' : '',
    isCompleted ? 'task-manager-task-card--completed' : '',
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
        aria-label={`查看或拖动任务：${task.title}`}
        onClick={() => onView(task)}
        onKeyDown={handleCardKeyDown}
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
              <p className="task-manager-task-card__description">{stripMarkdownToPlainText(task.description)}</p>
            ) : null}
          </div>
        </div>

        <div className="task-manager-task-card__meta">
          {task.dateMode === 'recurring' ? <DSTag>重复规则</DSTag> : null}
          {task.occurrenceMeta?.source === 'resolved-recurring-occurrence' ? <DSTag>重复日程</DSTag> : null}
          {sceneMeta ? (
            <DSTag
              variant="plain"
              color={getTaskSceneDSTagColor(task.scene)}
              style={{ color: getTaskSceneTextColor(task.scene) }}
            >
              <IconLabel
                name={sceneMeta.iconName}
                label={sceneMeta.label}
                size={14}
              />
            </DSTag>
          ) : null}
          {quadrantMeta && !compact ? (
            <DSTag
              variant="plain"
              color={getTaskQuadrantDSTagColor(task.quadrant)}
              style={{ color: getTaskQuadrantTextColor(task.quadrant) }}
            >
              <IconLabel
                name={quadrantMeta.iconName}
                label={quadrantMeta.label}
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
            className={isCompleted ? 'task-manager-action-completed' : undefined}
            aria-pressed={isCompleted}
            onClick={handleComplete}
            title={isCompleted ? '标记为未完成' : '标记为完成'}
            aria-label={isCompleted ? '标记为未完成' : '标记为完成'}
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
        {onDelete ? (() => {
          const isRecurringOccurrence = task.occurrenceMeta?.source === 'resolved-recurring-occurrence';
          const isRecurringTemplate = task.dateMode === 'recurring' && !task.occurrenceMeta;
          return (
            <Popconfirm
              title={
                isRecurringOccurrence
                  ? '跳过此次重复日程？'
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
              classNames={{ root: 'task-manager-paper-popconfirm' }}
            >
              <DSGhostButton
                size="sm"
                iconOnly
                icon="trash"
                intent="danger"
                title={isRecurringOccurrence ? '跳过此次重复日程' : isRecurringTemplate ? '删除重复规则' : '删除'}
                aria-label={isRecurringOccurrence ? '跳过此次重复日程' : isRecurringTemplate ? '删除重复规则' : '删除'}
              />
            </Popconfirm>
          );
        })() : null}
      </div>
    </article>
  );
});

TaskManagerDraggableTaskCard.displayName = 'TaskManagerDraggableTaskCard';

export default TaskManagerDraggableTaskCard;
