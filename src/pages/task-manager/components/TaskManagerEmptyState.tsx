import React from 'react';
import { Button } from 'antd';
import { FigmaIcon } from '../../../components/design-system';
import { homeV1Assets } from '../../../assets/home-v1/homeV1AssetManifest';
import type { TaskManagerViewKey } from '../taskManagerViewMeta';

const EMPTY_TEXT: Record<TaskManagerViewKey, string> = {
  table: '暂无符合条件的任务',
  kanban: '当前分组暂无任务',
  quadrant: '暂无象限任务',
  calendar: '当前月份暂无任务',
  gantt: '当前时间范围暂无任务',
  progress: '暂无项目型任务或进度记录',
};

type TaskManagerEmptyStateProps = {
  view: TaskManagerViewKey;
  density?: 'full' | 'compact' | 'inline';
  description?: React.ReactNode;
  className?: string;
  onAddTask?: () => void;
};

const TaskManagerEmptyState: React.FC<TaskManagerEmptyStateProps> = ({
  view,
  density = 'full',
  description,
  className,
  onAddTask,
}) => (
  <div
    className={[
      'task-manager-empty-state',
      `task-manager-empty-state--${density}`,
      className,
    ].filter(Boolean).join(' ')}
    data-testid={`task-manager-empty-state-${view}`}
    data-task-manager-empty-view={view}
    data-material="paper"
  >
    <img
      className="task-manager-empty-state__icon"
      src={homeV1Assets.metricTasks}
      alt=""
      aria-hidden="true"
      draggable={false}
    />
    <p className="task-manager-empty-state__description">{description ?? EMPTY_TEXT[view]}</p>
    {onAddTask ? (
      <Button type="primary" icon={<FigmaIcon name="plus" size={14} />} onClick={onAddTask}>
        新建任务
      </Button>
    ) : null}
  </div>
);

export default TaskManagerEmptyState;
