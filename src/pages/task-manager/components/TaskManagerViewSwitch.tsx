import React from 'react';
import { FigmaIcon } from '../../../components/design-system';
import { TASK_MANAGER_VIEW_META, type TaskManagerViewKey } from '../taskManagerViewMeta';

type TaskManagerViewSwitchProps = {
  activeView: TaskManagerViewKey;
  onChange: (view: TaskManagerViewKey) => void;
};

const TaskManagerViewSwitch: React.FC<TaskManagerViewSwitchProps> = ({ activeView, onChange }) => {
  const activeIndex = Math.max(0, TASK_MANAGER_VIEW_META.findIndex((view) => view.key === activeView));

  return (
    <div
      className="task-manager-view-switch"
      data-testid="task-manager-view-switch-surface"
      data-material="paper"
      role="tablist"
      aria-label="任务视图切换"
      style={{
        '--task-manager-view-index': activeIndex,
        '--task-manager-view-count': TASK_MANAGER_VIEW_META.length,
      } as React.CSSProperties}
    >
      {TASK_MANAGER_VIEW_META.map((view) => {
        const active = view.key === activeView;
        return (
          <button
            key={view.key}
            type="button"
            role="tab"
            aria-selected={active}
            aria-label={view.label}
            title={view.label}
            data-testid={view.testId}
            className={`task-manager-view-switch__button${active ? ' task-manager-view-switch__button--active' : ''}`}
            onClick={() => onChange(view.key)}
          >
            <span className="task-manager-view-switch__icon" aria-hidden="true">
              <FigmaIcon name={view.iconName} size={15} />
            </span>
            <span>{view.label}</span>
          </button>
        );
      })}
    </div>
  );
};

export default TaskManagerViewSwitch;
