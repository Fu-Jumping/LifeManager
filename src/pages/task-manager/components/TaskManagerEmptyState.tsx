import React from 'react';
import { Empty } from 'antd';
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
  className?: string;
};

const TaskManagerEmptyState: React.FC<TaskManagerEmptyStateProps> = ({ view, className }) => (
  <div className={`task-manager-empty-state${className ? ` ${className}` : ''}`}>
    <Empty description={EMPTY_TEXT[view]} image={Empty.PRESENTED_IMAGE_SIMPLE} />
  </div>
);

export default TaskManagerEmptyState;
