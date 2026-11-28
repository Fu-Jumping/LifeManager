import React, { useState } from 'react';
import { Badge, Button } from 'antd';
import { DeleteOutlined, DownOutlined, FilterOutlined, PlusOutlined, RightOutlined } from '@ant-design/icons';
import { PaperPopover } from '../../../components/paper';
import type { TaskManagerViewKey } from '../taskManagerViewMeta';
import TaskManagerViewSwitch from './TaskManagerViewSwitch';
import TaskManagerFilterPanel from './TaskManagerFilterPanel';
import type { ProjectKind, ProjectStatus, TaskQuadrant, TaskScene, TaskStatus } from '../../../types';
import type { TaskManagerObjectFilter } from '../../taskManagerFilters';

type TaskManagerToolbarProps = {
  activeView: TaskManagerViewKey;
  onViewChange: (view: TaskManagerViewKey) => void;
  showCompleted: boolean;
  onShowCompletedChange: (value: boolean) => void;
  kanbanGroupBy: 'status' | 'scene';
  onKanbanGroupByChange: (value: 'status' | 'scene') => void;
  enabledFilterCount: number;
  hasProjectTasks: boolean;
  sceneFilter: TaskScene | null;
  onSceneFilterChange: (value: TaskScene | null) => void;
  quadrantFilter: TaskQuadrant | null;
  onQuadrantFilterChange: (value: TaskQuadrant | null) => void;
  regularStatusFilter: TaskStatus | null;
  onRegularStatusFilterChange: (value: TaskStatus | null) => void;
  objectTypeFilter: TaskManagerObjectFilter;
  onObjectTypeFilterChange: (value: TaskManagerObjectFilter) => void;
  projectKindFilter: ProjectKind | null;
  onProjectKindFilterChange: (value: ProjectKind | null) => void;
  projectStatusFilter: ProjectStatus | null;
  onProjectStatusFilterChange: (value: ProjectStatus | null) => void;
  onOpenRecycleBin: () => void;
  onAddTask: () => void;
  todayProgress: React.ReactNode;
};

const TaskManagerToolbar: React.FC<TaskManagerToolbarProps> = ({
  activeView,
  onViewChange,
  showCompleted,
  onShowCompletedChange,
  kanbanGroupBy,
  onKanbanGroupByChange,
  enabledFilterCount,
  hasProjectTasks,
  sceneFilter,
  onSceneFilterChange,
  quadrantFilter,
  onQuadrantFilterChange,
  regularStatusFilter,
  onRegularStatusFilterChange,
  objectTypeFilter,
  onObjectTypeFilterChange,
  projectKindFilter,
  onProjectKindFilterChange,
  projectStatusFilter,
  onProjectStatusFilterChange,
  onOpenRecycleBin,
  onAddTask,
  todayProgress,
}) => {
  const [filterOpen, setFilterOpen] = useState(false);

  return (
    <div className="task-manager-toolbar" data-testid="task-manager-toolbar" data-material="paper">
      <div className="task-manager-toolbar__views">
        <TaskManagerViewSwitch activeView={activeView} onChange={onViewChange} />
      </div>
      <div className="task-manager-toolbar__today">
        {todayProgress}
      </div>
      <div className="task-manager-toolbar__actions">
        <PaperPopover
          open={filterOpen}
          onOpenChange={setFilterOpen}
          content={<TaskManagerFilterPanel
            activeView={activeView}
            enabledFilterCount={enabledFilterCount}
            hasProjectTasks={hasProjectTasks}
            showCompleted={showCompleted}
            onShowCompletedChange={onShowCompletedChange}
            kanbanGroupBy={kanbanGroupBy}
            onKanbanGroupByChange={onKanbanGroupByChange}
            sceneFilter={sceneFilter}
            onSceneFilterChange={onSceneFilterChange}
            quadrantFilter={quadrantFilter}
            onQuadrantFilterChange={onQuadrantFilterChange}
            regularStatusFilter={regularStatusFilter}
            onRegularStatusFilterChange={onRegularStatusFilterChange}
            objectTypeFilter={objectTypeFilter}
            onObjectTypeFilterChange={onObjectTypeFilterChange}
            projectKindFilter={projectKindFilter}
            onProjectKindFilterChange={onProjectKindFilterChange}
            projectStatusFilter={projectStatusFilter}
            onProjectStatusFilterChange={onProjectStatusFilterChange}
          />}
          trigger="click"
          placement="bottomRight"
          overlayClassName="task-manager-paper-popover"
        >
          <Button
            className={`task-manager-toolbar__icon-button task-manager-toolbar__filter-button${filterOpen ? ' task-manager-toolbar__filter-button--open' : ''}`}
            aria-label="筛选"
            aria-expanded={filterOpen}
            title="筛选"
          >
            <FilterOutlined />
            <span className="task-manager-toolbar__filter-label">
              {enabledFilterCount > 0 ? '筛选' : '全部'}
            </span>
            <span className="task-manager-toolbar__filter-arrow" data-direction={filterOpen ? 'down' : 'right'} aria-hidden="true">
              {filterOpen ? <DownOutlined /> : <RightOutlined />}
            </span>
            <Badge
              count={enabledFilterCount}
              showZero
              className={enabledFilterCount > 0 ? 'task-manager-filter-badge--active' : 'task-manager-filter-badge--idle'}
            />
          </Button>
        </PaperPopover>
        <Button
          className="task-manager-toolbar__icon-button"
          aria-label="回收站"
          title="回收站"
          onClick={onOpenRecycleBin}
        >
          <DeleteOutlined />
        </Button>
        <Button
          type="primary"
          onClick={onAddTask}
          className="task-manager-toolbar__create"
        >
          <PlusOutlined aria-hidden="true" />
          新建任务
        </Button>
      </div>
    </div>
  );
};

export default TaskManagerToolbar;
