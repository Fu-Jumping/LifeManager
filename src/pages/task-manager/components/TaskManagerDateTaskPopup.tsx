import React, { useEffect } from 'react';
import { DSButton, DSTag, FigmaIcon, type DSTagColor } from '../../../components/design-system';
import type { Task } from '../../../types';
import { TASK_STATUSES } from '../../../utils/constants';
import { useTransientScrollbar } from '../../../hooks/useTransientScrollbar';

const STATUS_TAG_COLOR: Record<string, DSTagColor> = {
  default: 'grey',
  warning: 'yellow',
  processing: 'blue',
  success: 'green',
  error: 'red',
};

type TaskManagerDateTaskPopupProps = {
  dateLabel: string;
  tasks: Task[];
  onTaskClick: (task: Task) => void;
  onClose?: () => void;
};

const getTaskTime = (task: Task): string => {
  if (task.startTime && task.endTime) return `${task.startTime}-${task.endTime}`;
  if (task.startTime) return task.startTime;
  return '全天';
};

const TaskManagerDateTaskPopup: React.FC<TaskManagerDateTaskPopupProps> = ({
  dateLabel,
  tasks,
  onTaskClick,
  onClose,
}) => {
  const scrollbar = useTransientScrollbar();

  useEffect(() => {
    if (!onClose) return undefined;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  return (
    <div className="task-manager-date-popup" role="dialog" aria-label={`${dateLabel}任务`}>
      <div className="task-manager-date-popup__header">
        <span className="task-manager-date-popup__title">{dateLabel}任务</span>
        <DSButton
          size="sm"
          mode="outlined"
          intent="solid"
          iconOnly
          icon={<FigmaIcon name="close" size={12} />}
          aria-label="关闭任务列表"
          title="关闭"
          onClick={() => onClose?.()}
        />
      </div>
      <div
        data-testid="task-manager-date-task-popup-scroll"
        className={`task-manager-date-popup__scroll task-manager-scroll-fade-y ${scrollbar.scrollbarClassName}`}
        onScroll={scrollbar.handleScroll}
      >
        {tasks.map((task) => {
          const statusMeta = TASK_STATUSES[task.status] || TASK_STATUSES.todo;
          return (
            <button
              key={task.id}
              type="button"
              className="task-manager-date-popup__item"
              onClick={() => onTaskClick(task)}
            >
              <strong>{task.title}</strong>
              <span>
                <DSTag color={STATUS_TAG_COLOR[statusMeta.color] ?? 'grey'}>{statusMeta.label}</DSTag>
                {getTaskTime(task)}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
};

export default TaskManagerDateTaskPopup;
