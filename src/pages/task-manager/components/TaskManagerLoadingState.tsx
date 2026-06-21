import React from 'react';
import { Skeleton } from 'antd';

const TaskManagerLoadingState: React.FC = () => (
  <div className="task-manager-loading-state" aria-label="任务管理加载中">
    <Skeleton active paragraph={{ rows: 6 }} title={false} />
    <Skeleton active paragraph={{ rows: 6 }} title={false} />
  </div>
);

export default TaskManagerLoadingState;
