import React from 'react';
import type { GeneratedUiAssetName } from '../../../assets/generated-ui-assets/generatedUiAssetManifest';
import {
  GeneratedEmptyState,
  type GeneratedEmptyStateDensity,
} from '../../../components/generated-ui-assets/GeneratedEmptyState';
import type { TaskManagerViewKey } from '../taskManagerViewMeta';

const EMPTY_TEXT: Record<TaskManagerViewKey, string> = {
  table: '暂无符合条件的任务',
  kanban: '当前分组暂无任务',
  quadrant: '暂无象限任务',
  calendar: '当前月份暂无任务',
  gantt: '当前时间范围暂无任务',
  progress: '暂无项目型任务或进度记录',
};

const EMPTY_ASSET_BY_VIEW: Record<TaskManagerViewKey, GeneratedUiAssetName> = {
  table: 'prop-task-empty-seedling-tray',
  kanban: 'prop-task-empty-seedling-tray',
  quadrant: 'prop-task-empty-seedling-tray',
  calendar: 'prop-task-calendar-empty-tag',
  gantt: 'prop-task-empty-seedling-tray',
  progress: 'prop-task-progress-empty-board',
};

type TaskManagerEmptyStateProps = {
  view: TaskManagerViewKey;
  density?: GeneratedEmptyStateDensity;
  description?: React.ReactNode;
  className?: string;
};

const TaskManagerEmptyState: React.FC<TaskManagerEmptyStateProps> = ({
  view,
  density = 'full',
  description,
  className,
}) => (
  <div
    className={[
      'task-manager-empty-state',
      `task-manager-empty-state--${density}`,
      className,
    ].filter(Boolean).join(' ')}
    data-testid={`task-manager-empty-state-${view}`}
    data-task-manager-empty-view={view}
    data-generated-ui-asset-name={EMPTY_ASSET_BY_VIEW[view]}
  >
    <GeneratedEmptyState
      assetName={EMPTY_ASSET_BY_VIEW[view]}
      description={description ?? EMPTY_TEXT[view]}
      density={density}
    />
  </div>
);

export default TaskManagerEmptyState;
