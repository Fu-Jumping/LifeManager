import React from 'react';
import { Popconfirm } from 'antd';
import { DSGhostButton, DSTag } from '../../../components/design-system';
import dayjs from 'dayjs';
import type { Task } from '../../../types';
import { getProjectStatus, isProjectTask, PROJECT_STATUS_META } from '../../../services/projectRules';
import { resolveTaskProgressMetrics } from '../../../services/taskProgressMetrics';
import { TASK_QUADRANTS, TASK_SCENES, TASK_STATUSES } from '../../../utils/constants';
import { IconLabel } from '../../../components/generated-icons/IconLabel';

type TaskManagerTaskCardProps = {
  task: Task;
  compact?: boolean;
  draggable?: boolean;
  onEdit: (task: Task) => void;
  onView: (task: Task) => void;
  onTaskUpdate?: (task: Task) => void;
  onDelete?: (task: Task) => void;
};

const TaskManagerTaskCard: React.FC<TaskManagerTaskCardProps> = ({
  task,
  compact = false,
  draggable = false,
  onEdit,
  onView,
  onTaskUpdate,
  onDelete,
}) => {
  const statusMeta = isProjectTask(task)
    ? null
    : (TASK_STATUSES[task.status] || TASK_STATUSES.todo);
  const projectStatus = isProjectTask(task) ? getProjectStatus(task) : null;
  const metrics = isProjectTask(task) ? resolveTaskProgressMetrics(task, dayjs().format('YYYY-MM-DD')) : null;

  const handleComplete = (event: React.MouseEvent<HTMLElement>) => {
    event.stopPropagation();
    if (!onTaskUpdate || task.dateMode === 'recurring') return;
    const nextStatus = task.status === 'completed' ? 'todo' : 'completed';
    void onTaskUpdate({ ...task, status: nextStatus });
  };

  return (
    <article
      className={`task-manager-task-card${compact ? ' task-manager-task-card--compact' : ''}${draggable ? ' task-manager-task-card--draggable' : ''}`}
      onClick={() => onView(task)}
      title={task.title}
    >
      <div className="task-manager-task-card__head">
        <span
          className="task-manager-task-card__color"
          style={{ backgroundColor: task.color || 'var(--lm-paper-accent)' }}
          aria-hidden="true"
        />
        <div className="task-manager-task-card__title-wrap">
          <h3 className="task-manager-task-card__title">{task.title}</h3>
          {task.description ? (
            <p className="task-manager-task-card__description">{task.description}</p>
          ) : null}
        </div>
        <div className="task-manager-task-card__actions" onClick={(event) => event.stopPropagation()}>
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
            onClick={() => onEdit(task)}
            title="编辑"
            aria-label="编辑"
          />
          {onDelete ? (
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
              classNames={{ root: 'task-manager-paper-popconfirm' }}
            >
              <DSGhostButton size="sm" iconOnly icon="trash" intent="danger" title="删除" aria-label="删除" />
            </Popconfirm>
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
        {task.quadrant ? (
          <DSTag>
            <IconLabel
              name={TASK_QUADRANTS[task.quadrant].iconName}
              label={TASK_QUADRANTS[task.quadrant].label}
              size={14}
            />
          </DSTag>
        ) : null}
        {statusMeta ? (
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
    </article>
  );
};

export default TaskManagerTaskCard;
