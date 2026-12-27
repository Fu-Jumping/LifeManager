import React, { useRef } from 'react';
import { FigmaIcon } from '../../../components/design-system';
import { TASK_MANAGER_VIEW_META, type TaskManagerViewKey } from '../taskManagerViewMeta';

type TaskManagerViewSwitchProps = {
  activeView: TaskManagerViewKey;
  onChange: (view: TaskManagerViewKey) => void;
};

const TaskManagerViewSwitch: React.FC<TaskManagerViewSwitchProps> = ({ activeView, onChange }) => {
  const activeIndex = Math.max(0, TASK_MANAGER_VIEW_META.findIndex((view) => view.key === activeView));
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const handleTabKeyDown = (index: number, event: React.KeyboardEvent<HTMLButtonElement>) => {
    const count = TASK_MANAGER_VIEW_META.length;
    let nextIndex: number | null = null;
    if (event.key === 'ArrowRight') {
      nextIndex = (index + 1) % count;
    } else if (event.key === 'ArrowLeft') {
      nextIndex = (index - 1 + count) % count;
    } else if (event.key === 'Home') {
      nextIndex = 0;
    } else if (event.key === 'End') {
      nextIndex = count - 1;
    }
    if (nextIndex === null) return;
    event.preventDefault();
    const target = TASK_MANAGER_VIEW_META[nextIndex];
    if (target) {
      onChange(target.key);
      tabRefs.current[nextIndex]?.focus();
    }
  };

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
      <span className="seg-thumb task-manager-view-switch__thumb" aria-hidden="true" />
      {TASK_MANAGER_VIEW_META.map((view, index) => {
        const active = view.key === activeView;
        return (
          <button
            key={view.key}
            ref={(el) => {
              tabRefs.current[index] = el;
            }}
            type="button"
            role="tab"
            tabIndex={active ? 0 : -1}
            aria-selected={active}
            aria-label={view.label}
            title={view.label}
            data-testid={view.testId}
            className={`task-manager-view-switch__button${active ? ' task-manager-view-switch__button--active' : ''}`}
            onClick={() => onChange(view.key)}
            onKeyDown={(event) => handleTabKeyDown(index, event)}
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
