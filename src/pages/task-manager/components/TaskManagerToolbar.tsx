import React, { useState } from 'react';
import { DSButton, FigmaIcon, getSidebarToggleIconName } from '../../../components/design-system';
import { PaperPopover } from '../../../components/paper';
import type { TaskManagerViewKey } from '../taskManagerViewMeta';
import TaskManagerViewSwitch from './TaskManagerViewSwitch';
import TaskManagerFilterPanel from './TaskManagerFilterPanel';
import type { ProjectKind, ProjectStatus, TaskQuadrant, TaskScene, TaskStatus } from '../../../types';
import type { TaskManagerObjectFilter } from '../../taskManagerFilters';

type TaskManagerToolbarProps = {
  activeView: TaskManagerViewKey;
  onViewChange: (view: TaskManagerViewKey) => void;
  leftRailOpen?: boolean;
  onToggleLeftRail?: () => void;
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
  onResetAllFilters?: () => void;
  onOpenRecycleBin: () => void;
  onAddTask: () => void;
  todayProgress: React.ReactNode;
};

const TaskManagerToolbar: React.FC<TaskManagerToolbarProps> = ({
  activeView,
  onViewChange,
  leftRailOpen = true,
  onToggleLeftRail,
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
  onResetAllFilters,
  onOpenRecycleBin,
  onAddTask,
  todayProgress,
}) => {
  const [filterOpen, setFilterOpen] = useState(false);

  return (
    <div className="task-manager-toolbar" data-testid="task-manager-toolbar" data-material="paper">
      <div className="task-manager-toolbar__views">
        <button
          type="button"
          className="task-manager-toolbar__rail-toggle"
          data-testid="task-manager-rail-toggle"
          aria-expanded={leftRailOpen}
          aria-label={leftRailOpen ? '收起范围栏' : '展开范围栏'}
          title={leftRailOpen ? '收起范围栏' : '展开范围栏'}
          onClick={onToggleLeftRail}
        >
          <FigmaIcon name={getSidebarToggleIconName(leftRailOpen)} size={16} />
        </button>
        <TaskManagerViewSwitch activeView={activeView} onChange={onViewChange} />
      </div>
      <div className="task-manager-toolbar__today">
        {todayProgress}
      </div>
      <div className="task-manager-toolbar__actions">
        <PaperPopover
          open={filterOpen}
          onOpenChange={setFilterOpen}
          fresh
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
            onResetAllFilters={onResetAllFilters}
          />}
          trigger="click"
          placement="bottomRight"
          overlayClassName="task-manager-paper-popover"
        >
          <DSButton
            mode="outlined"
            intent="solid"
            className={`task-manager-toolbar__icon-button task-manager-toolbar__filter-button${filterOpen ? ' task-manager-toolbar__filter-button--open' : ''}`}
            aria-label="筛选"
            aria-expanded={filterOpen}
            title="筛选"
          >
            <FigmaIcon name="filter" size={15} />
            <span className="task-manager-toolbar__filter-label">
              {enabledFilterCount > 0 ? '筛选' : '全部'}
            </span>
            <span className="task-manager-toolbar__filter-arrow" data-direction={filterOpen ? 'down' : 'right'} aria-hidden="true">
              <FigmaIcon name={filterOpen ? 'chevron-down' : 'chevron-right'} size={12} />
            </span>
            <span
              className={`task-manager-filter-badge${enabledFilterCount > 0 ? ' task-manager-filter-badge--active' : ' task-manager-filter-badge--idle'}`}
              aria-hidden="true"
            >
              {enabledFilterCount}
            </span>
          </DSButton>
        </PaperPopover>
        <DSButton
          mode="outlined"
          intent="solid"
          className="task-manager-toolbar__icon-button"
          iconOnly
          icon={<FigmaIcon name="trash" size={15} />}
          aria-label="回收站"
          title="回收站"
          onClick={onOpenRecycleBin}
        />
        <DSButton
          onClick={onAddTask}
          className="task-manager-toolbar__create"
          icon={<FigmaIcon name="plus" size={14} />}
        >
          新建任务
        </DSButton>
      </div>
    </div>
  );
};

export default TaskManagerToolbar;
