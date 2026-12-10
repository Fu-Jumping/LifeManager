import React from 'react';

const LOADING_ROWS = [0, 1, 2, 3, 4, 5];

const TaskManagerLoadingState: React.FC = () => (
  <div className="task-manager-loading-state" aria-label="任务管理加载中">
    {[0, 1].map((block) => (
      <div className="task-manager-loading-state__block" key={block} aria-hidden="true">
        {LOADING_ROWS.map((row) => (
          <span className="task-manager-loading-state__line" key={row} />
        ))}
      </div>
    ))}
  </div>
);

export default TaskManagerLoadingState;
