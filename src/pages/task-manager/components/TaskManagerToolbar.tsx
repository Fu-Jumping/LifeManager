import React, { useState } from 'react';
import { Badge, Button, Dropdown } from 'antd';
import { figmaGreenhouseAssetGroups, figmaGreenhouseAssets } from '../../../assets/figma-greenhouse/figmaAssetManifest';
import type { TaskManagerViewKey } from '../taskManagerViewMeta';
import TaskManagerViewSwitch from './TaskManagerViewSwitch';
import TaskManagerFilterPanel from './TaskManagerFilterPanel';
import type { ProjectKind, ProjectStatus, TaskQuadrant, TaskScene, TaskStatus } from '../../../types';
import type { TaskManagerObjectFilter } from '../../taskManagerFilters';
import { greenhouseModalFloatingPanelClassNames } from '../../../components/greenhouse-modal';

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

const taskManagerAssets = figmaGreenhouseAssets.taskManager;
const taskManagerGroups = figmaGreenhouseAssetGroups.taskManager;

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
    <div className="task-manager-toolbar" data-testid="task-manager-toolbar">
      <div className="task-manager-toolbar__views">
        <TaskManagerViewSwitch activeView={activeView} onChange={onViewChange} />
      </div>
      <div className="task-manager-toolbar__today">
        {todayProgress}
      </div>
      <div className="task-manager-toolbar__actions">
        <Dropdown
          open={filterOpen}
          onOpenChange={setFilterOpen}
          classNames={{ root: greenhouseModalFloatingPanelClassNames.dropdown }}
          popupRender={() => (
            <TaskManagerFilterPanel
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
            />
          )}
          trigger={['click']}
          placement="bottomRight"
        >
          <Button
            className={`task-manager-toolbar__icon-button task-manager-toolbar__filter-button${filterOpen ? ' task-manager-toolbar__filter-button--open' : ''}`}
            aria-label="筛选"
            aria-expanded={filterOpen}
            title="筛选"
          >
            <span className="task-manager-toolbar__filter-label">
              {enabledFilterCount > 0 ? '筛选' : '全部'}
            </span>
            <span className="task-manager-toolbar__filter-divider" aria-hidden="true" />
            <span
              className="task-manager-toolbar__filter-arrow"
              data-direction={filterOpen ? 'down' : 'right'}
              aria-hidden="true"
            >
              <img
                src={taskManagerAssets[taskManagerGroups.toolbar.filterIcon]}
                data-asset-name={taskManagerGroups.toolbar.filterIcon}
                alt=""
                draggable={false}
              />
            </span>
            <Badge
              count={enabledFilterCount}
              showZero
              className={enabledFilterCount > 0 ? 'task-manager-filter-badge--active' : 'task-manager-filter-badge--idle'}
            />
          </Button>
        </Dropdown>
        <Button
          className="task-manager-toolbar__icon-button"
          aria-label="回收站"
          title="回收站"
          onClick={onOpenRecycleBin}
        >
          <img
            src={taskManagerAssets[taskManagerGroups.taskActions.delete]}
            data-asset-name={taskManagerGroups.taskActions.delete}
            alt=""
            aria-hidden="true"
            draggable={false}
          />
        </Button>
        <Button
          type="primary"
          onClick={onAddTask}
          className="task-manager-toolbar__create"
        >
          <img
            src={taskManagerAssets[taskManagerGroups.toolbar.newTaskIcon]}
            data-asset-name={taskManagerGroups.toolbar.newTaskIcon}
            alt=""
            aria-hidden="true"
            draggable={false}
          />
          新建任务
        </Button>
      </div>
    </div>
  );
};

export default TaskManagerToolbar;
