import React from 'react';
import { DSButton, FigmaIcon } from '../../../components/design-system';
import { homeV1Assets } from '../../../assets/home-v1/homeV1AssetManifest';

type TaskManagerErrorStateProps = {
  onRetry: () => void;
};

const TaskManagerErrorState: React.FC<TaskManagerErrorStateProps> = ({ onRetry }) => (
  <div
    className="task-manager-error-state"
    data-testid="task-manager-error-state"
    data-material="paper"
    role="alert"
  >
    <img src={homeV1Assets.metricTasks} alt="" aria-hidden="true" draggable={false} />
    <strong>任务加载失败</strong>
    <p>请检查本地数据后重新加载。</p>
    <DSButton mode="secondary" icon={<FigmaIcon name="refresh" size={14} />} onClick={onRetry}>重新加载</DSButton>
  </div>
);

export default TaskManagerErrorState;
