import React, { useEffect } from 'react';
import { DSButton, DSTag, FigmaIcon, type DSTagColor } from '../../../components/design-system';
import type { AppSettings, Task } from '../../../types';
import { getProjectStatus, isProjectTask, PROJECT_STATUS_META } from '../../../services/projectRules';
import { TASK_STATUSES } from '../../../utils/constants';
import { formatTime } from '../../../utils/dateFormatting';
import { useTransientScrollbar } from '../../../hooks/useTransientScrollbar';
import { isImeComposingEvent } from '../../../utils/interactionGuards';
import { hasVisibleAntdOverlay } from '../../../utils/overlayVisibility';

const STATUS_TAG_COLOR: Record<string, DSTagColor> = {
  default: 'grey',
  warning: 'yellow',
  processing: 'blue',
  success: 'green',
  error: 'red',
};

type TaskManagerDateTaskPopupProps = {
  dateLabel: string;
  dateKey?: string;
  logicalDate?: string;
  tasks: Task[];
  settings?: AppSettings | null;
  onTaskClick: (task: Task) => void;
  onClose?: () => void;
};

const getTaskTime = (task: Task, settings?: AppSettings | null): string => {
  if (task.startTime && task.endTime) {
    return `${formatTime(task.startTime, settings || undefined)}-${formatTime(task.endTime, settings || undefined)}`;
  }
  if (task.startTime) {
    return formatTime(task.startTime, settings || undefined);
  }
  return '全天';
};

const TaskManagerDateTaskPopup: React.FC<TaskManagerDateTaskPopupProps> = ({
  dateLabel,
  dateKey,
  logicalDate,
  tasks,
  settings,
  onTaskClick,
  onClose,
}) => {
  const scrollbar = useTransientScrollbar();

  useEffect(() => {
    if (!onClose) return undefined;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (event.repeat || event.defaultPrevented || isImeComposingEvent(event)) return;
      if (hasVisibleAntdOverlay()) return;
      event.preventDefault();
      event.stopPropagation();
      onClose();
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
          const projectStatus = isProjectTask(task)
            ? getProjectStatus(task, logicalDate ?? dateKey, settings?.schedule?.dayStartHour ?? 0)
            : null;
          const statusMeta = projectStatus
            ? PROJECT_STATUS_META[projectStatus]
            : (TASK_STATUSES[task.status] || TASK_STATUSES.todo);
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
                {getTaskTime(task, settings)}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
};

export default TaskManagerDateTaskPopup;
