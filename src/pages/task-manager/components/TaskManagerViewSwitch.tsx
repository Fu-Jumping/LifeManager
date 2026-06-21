import React from 'react';
import { figmaGreenhouseAssetGroups, figmaGreenhouseAssets } from '../../../assets/figma-greenhouse/figmaAssetManifest';
import { TASK_MANAGER_VIEW_META, type TaskManagerViewKey } from '../taskManagerViewMeta';

type TaskManagerViewSwitchProps = {
  activeView: TaskManagerViewKey;
  onChange: (view: TaskManagerViewKey) => void;
};

const taskManagerAssets = figmaGreenhouseAssets.taskManager;
const taskManagerGroups = figmaGreenhouseAssetGroups.taskManager;

const TaskManagerViewSwitch: React.FC<TaskManagerViewSwitchProps> = ({ activeView, onChange }) => {
  const activeIndex = Math.max(0, TASK_MANAGER_VIEW_META.findIndex((view) => view.key === activeView));

  return (
    <div
      className="task-manager-view-switch"
      data-testid="task-manager-view-switch-surface"
      data-asset-name={taskManagerGroups.viewSwitchBackground}
      role="tablist"
      aria-label="任务视图切换"
      style={{
        backgroundImage: `url("${taskManagerAssets[taskManagerGroups.viewSwitchBackground]}")`,
        '--task-manager-view-index': activeIndex,
        '--task-manager-view-count': TASK_MANAGER_VIEW_META.length,
      } as React.CSSProperties}
    >
      <i className="task-manager-view-switch__indicator" aria-hidden="true" />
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
            <img src={view.iconAsset} alt="" aria-hidden="true" className="task-manager-view-switch__icon" />
            <span>{view.label}</span>
          </button>
        );
      })}
    </div>
  );
};

export default TaskManagerViewSwitch;
