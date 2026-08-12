import React from 'react';
import { Button, Popconfirm, Progress, Space, Tag, Tooltip, Typography } from 'antd';
import { CheckCircleOutlined, DeleteOutlined, EditOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import type {
  DraggableProvidedDragHandleProps,
  DraggableProvidedDraggableProps,
} from '@hello-pangea/dnd';
import type { Task } from '../../../types';
import { getProjectStatus, isProjectTask } from '../../../services/projectRules';
import { resolveTaskProgressMetrics } from '../../../services/taskProgressMetrics';
import { greenhouseModalFloatingPanelClassNames } from '../../../components/greenhouse-modal';
import { TASK_QUADRANTS, TASK_SCENES, TASK_STATUSES } from '../../../utils/constants';
import { IconLabel } from '../../../components/generated-icons/IconLabel';

const { Text } = Typography;

const GREENHOUSE_STATUS_LABELS: Record<string, string> = {
  todo: '待办',
  blocked: '等待',
  in_review: '复习',
  completed: '完成',
  pending: '未开始',
  active: '进行中',
  paused: '暂停',
};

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
  const color = task.color || accentColor || '#6f973f';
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
          {task.dateMode === 'recurring' ? <Tag>重复规则</Tag> : null}
          {task.scene ? (
            <Tag>
              <IconLabel
                name={TASK_SCENES[task.scene].iconName}
                label={TASK_SCENES[task.scene].label}
                size={14}
              />
            </Tag>
          ) : null}
          {task.quadrant && !compact ? (
            <Tag>
              <IconLabel
                name={TASK_QUADRANTS[task.quadrant].iconName}
                label={TASK_QUADRANTS[task.quadrant].label}
                size={14}
              />
            </Tag>
          ) : null}
          {statusMeta && !compact ? (
            <Tag>
              <IconLabel name={statusMeta.iconName} label={statusMeta.label} size={14} />
            </Tag>
          ) : null}
          {projectStatus ? <Tag>{GREENHOUSE_STATUS_LABELS[projectStatus] ?? projectStatus}</Tag> : null}
        </div>

        {metrics ? (
          <div className="task-manager-task-card__progress">
            <Progress percent={metrics.percent} size="small" showInfo={false} />
            <Text type="secondary">
              {metrics.currentDisplay} / {metrics.totalDisplay} {metrics.unit}
            </Text>
          </div>
        ) : null}
      </div>

      <Space
        size={0}
        className="task-manager-task-card__actions task-manager-draggable-task-card__actions"
        onClick={stopActionEvent}
      >
        {task.dateMode !== 'recurring' ? (
          <Tooltip title={task.status === 'completed' ? '标记为未完成' : '标记为完成'}>
            <Button
              type="text"
              size="small"
              icon={<CheckCircleOutlined />}
              onClick={handleComplete}
              aria-label={task.status === 'completed' ? '标记为未完成' : '标记为完成'}
            />
          </Tooltip>
        ) : null}
        <Tooltip title="编辑">
          <Button
            type="text"
            size="small"
            icon={<EditOutlined />}
            onClick={(event) => {
              event.stopPropagation();
              onEdit(task);
            }}
            aria-label="编辑"
          />
        </Tooltip>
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
            classNames={{ root: greenhouseModalFloatingPanelClassNames.popconfirm }}
          >
            <Tooltip title="删除">
              <Button type="text" size="small" icon={<DeleteOutlined />} danger aria-label="删除" />
            </Tooltip>
          </Popconfirm>
        ) : null}
      </Space>
    </article>
  );
});

TaskManagerDraggableTaskCard.displayName = 'TaskManagerDraggableTaskCard';

export default TaskManagerDraggableTaskCard;
