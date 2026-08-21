import React from 'react';
import { Select, Tooltip } from 'antd';
import { PROJECT_KIND_META, PROJECT_STATUS_META } from '../../../services/projectRules';
import type { ProjectKind, ProjectStatus, TaskQuadrant, TaskScene, TaskStatus } from '../../../types';
import { TASK_QUADRANTS, TASK_SCENES, TASK_STATUSES } from '../../../utils/constants';
import GreenhouseSegmentedControl from '../../../components/GreenhouseSegmentedControl';
import { greenhouseModalFloatingPanelClassNames } from '../../../components/greenhouse-modal';
import { useTransientScrollbar } from '../../../hooks/useTransientScrollbar';
import { IconLabel } from '../../../components/generated-icons/IconLabel';
import type { TaskManagerObjectFilter } from '../../taskManagerFilters';
import type { TaskManagerViewKey } from '../taskManagerViewMeta';

type TaskManagerFilterPanelProps = {
  activeView: TaskManagerViewKey;
  enabledFilterCount: number;
  hasProjectTasks: boolean;
  showCompleted: boolean;
  onShowCompletedChange: (value: boolean) => void;
  kanbanGroupBy: 'status' | 'scene';
  onKanbanGroupByChange: (value: 'status' | 'scene') => void;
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
};

const TaskManagerFilterPanel: React.FC<TaskManagerFilterPanelProps> = ({
  activeView,
  enabledFilterCount,
  hasProjectTasks,
  showCompleted,
  onShowCompletedChange,
  kanbanGroupBy,
  onKanbanGroupByChange,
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
}) => {
  const scrollbar = useTransientScrollbar();
  const projectDisabled = !hasProjectTasks;
  const selectClassNames = { popup: { root: greenhouseModalFloatingPanelClassNames.select } };
  const showCompletedApplies = activeView === 'table' || activeView === 'gantt' || (
    activeView === 'kanban' && kanbanGroupBy === 'scene'
  );

  return (
    <div className="task-manager-filter-panel">
      <header className="task-manager-filter-panel__header">
        <strong>筛选</strong>
        <span>{enabledFilterCount}</span>
      </header>
      <div
        data-testid="task-manager-filter-panel-scroll"
        className={`task-manager-filter-panel__body task-manager-scroll-fade-y ${scrollbar.scrollbarClassName}`}
        onScroll={scrollbar.handleScroll}
      >
        <label className="task-manager-filter-panel__field task-manager-filter-panel__field--wide">
          <span>完成任务</span>
          <GreenhouseSegmentedControl
            className="task-manager-filter-panel__radio"
            options={[
              { value: 'false', label: '隐藏已完成' },
              { value: 'true', label: '显示全部' },
            ]}
            value={String(showCompleted)}
            onChange={(value) => onShowCompletedChange(value === 'true')}
            ariaLabel="完成任务显示"
            disabled={!showCompletedApplies}
            testId="task-manager-filter-show-completed-switch"
          />
        </label>
        {activeView === 'kanban' ? (
          <label className="task-manager-filter-panel__field task-manager-filter-panel__field--wide">
            <span>看板分组</span>
            <GreenhouseSegmentedControl
              className="task-manager-filter-panel__radio"
              options={[
                { value: 'status', label: '按状态' },
                { value: 'scene', label: '按场景' },
              ]}
              value={kanbanGroupBy}
              onChange={onKanbanGroupByChange}
              ariaLabel="看板分组"
              testId="task-manager-filter-kanban-group-switch"
            />
          </label>
        ) : null}
        <label className="task-manager-filter-panel__field">
          <span>场景分类</span>
          <Select
            allowClear
            placeholder="全部"
            value={sceneFilter}
            onChange={(value) => onSceneFilterChange(value ?? null)}
            classNames={selectClassNames}
            options={Object.entries(TASK_SCENES).map(([key, info]) => ({
              value: key,
              label: <IconLabel name={info.iconName} label={info.label} size={14} />,
            }))}
          />
        </label>
        <label className="task-manager-filter-panel__field">
          <span>优先级</span>
          <Select
            allowClear
            placeholder="全部"
            value={quadrantFilter}
            onChange={(value) => onQuadrantFilterChange(value ?? null)}
            classNames={selectClassNames}
            options={Object.entries(TASK_QUADRANTS).map(([key, info]) => ({
              value: key,
              label: <IconLabel name={info.iconName} label={info.label} size={14} />,
            }))}
          />
        </label>
        <label className="task-manager-filter-panel__field">
          <span>状态</span>
          <Select
            allowClear
            placeholder="全部"
            value={regularStatusFilter}
            onChange={(value) => onRegularStatusFilterChange(value ?? null)}
            classNames={selectClassNames}
            options={Object.entries(TASK_STATUSES)
              .filter(([key]) => (showCompleted ? true : ['todo', 'blocked', 'in_review'].includes(key)))
              .map(([key, info]) => ({
                value: key,
                label: <IconLabel name={info.iconName} label={info.label} size={14} />,
              }))}
          />
        </label>
        <label className="task-manager-filter-panel__field">
          <span>对象类型</span>
          <Select
            value={objectTypeFilter}
            onChange={onObjectTypeFilterChange}
            classNames={selectClassNames}
            options={[
              { value: 'all', label: '全部对象' },
              { value: 'task', label: '普通任务' },
              { value: 'project', label: '项目' },
            ]}
          />
        </label>
        <Tooltip
          title={projectDisabled ? '暂无项目任务' : undefined}
          classNames={{ root: greenhouseModalFloatingPanelClassNames.tooltip }}
        >
          <label className="task-manager-filter-panel__field">
            <span>项目类型</span>
            <Select
              allowClear
              disabled={projectDisabled}
              placeholder="全部"
              value={projectKindFilter}
              onChange={(value) => onProjectKindFilterChange(value ?? null)}
              classNames={selectClassNames}
              options={[
                { value: 'stage', label: PROJECT_KIND_META.stage.label },
                { value: 'continuous', label: PROJECT_KIND_META.continuous.label },
              ]}
            />
          </label>
        </Tooltip>
        <Tooltip
          title={projectDisabled ? '暂无项目任务' : undefined}
          classNames={{ root: greenhouseModalFloatingPanelClassNames.tooltip }}
        >
          <label className="task-manager-filter-panel__field">
            <span>项目状态</span>
            <Select
              allowClear
              disabled={projectDisabled}
              placeholder="全部"
              value={projectStatusFilter}
              onChange={(value) => onProjectStatusFilterChange(value ?? null)}
              classNames={selectClassNames}
              options={Object.entries(PROJECT_STATUS_META).map(([key, info]) => ({
                value: key,
                label: info.label,
              }))}
            />
          </label>
        </Tooltip>
      </div>
    </div>
  );
};

export default TaskManagerFilterPanel;
