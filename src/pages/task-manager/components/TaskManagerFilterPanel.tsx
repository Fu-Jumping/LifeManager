import React, { useEffect } from 'react';
import { Select } from 'antd';
import { DSSegmented } from '../../../components/design-system';
import { PROJECT_KIND_META, PROJECT_STATUS_META } from '../../../services/projectRules';
import type { ProjectKind, ProjectStatus, TaskQuadrant, TaskScene, TaskStatus } from '../../../types';
import { TASK_QUADRANTS, TASK_SCENES, TASK_STATUSES } from '../../../utils/constants';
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
  onResetAllFilters?: () => void;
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
  onResetAllFilters,
}) => {
  const scrollbar = useTransientScrollbar();
  const regularStatusDisabled = objectTypeFilter === 'project';
  const projectDisabled = !hasProjectTasks || objectTypeFilter === 'task' || objectTypeFilter === 'recurring';
  const projectDisabledTitle = !hasProjectTasks
    ? '暂无项目任务'
    : (objectTypeFilter === 'task'
        ? '已筛选常规任务，项目筛选不可用'
        : (objectTypeFilter === 'recurring' ? '已筛选重复任务，项目筛选不可用' : undefined));
  const showCompletedApplies =
    activeView === 'table' ||
    activeView === 'gantt' ||
    activeView === 'quadrant' ||
    (activeView === 'kanban' && kanbanGroupBy === 'scene');

  useEffect(() => {
    if (showCompletedApplies && !showCompleted) {
      if (regularStatusFilter === 'completed') {
        onRegularStatusFilterChange(null);
      }
      if (projectStatusFilter === 'completed') {
        onProjectStatusFilterChange(null);
      }
    }
  }, [
    onProjectStatusFilterChange,
    onRegularStatusFilterChange,
    projectStatusFilter,
    regularStatusFilter,
    showCompleted,
    showCompletedApplies,
  ]);

  const handleClearAll = () => {
    if (onResetAllFilters) {
      onResetAllFilters();
      return;
    }
    onSceneFilterChange(null);
    onQuadrantFilterChange(null);
    onRegularStatusFilterChange(null);
    onObjectTypeFilterChange('all');
    onProjectKindFilterChange(null);
    onProjectStatusFilterChange(null);
  };

  return (
    <div className="task-manager-filter-panel">
      <header className="task-manager-filter-panel__header">
        <strong>筛选</strong>
        <div className="task-manager-filter-panel__header-actions">
          {enabledFilterCount > 0 ? (
            <button
              type="button"
              className="task-manager-filter-panel__clear"
              data-testid="task-manager-filter-clear"
              onClick={handleClearAll}
            >
              清空
            </button>
          ) : null}
          <span className="task-manager-filter-panel__count">{enabledFilterCount}</span>
        </div>
      </header>
      <div
        data-testid="task-manager-filter-panel-scroll"
        className={`task-manager-filter-panel__body task-manager-scroll-fade-y ${scrollbar.scrollbarClassName}`}
        onScroll={scrollbar.handleScroll}
      >
        <div className="task-manager-filter-panel__field task-manager-filter-panel__field--wide">
          <span>完成任务</span>
          <DSSegmented
            className="task-manager-filter-panel__radio"
            options={[
              { value: 'false', label: '隐藏已完成' },
              { value: 'true', label: '显示全部' },
            ]}
            value={String(showCompleted)}
            onChange={(value) => {
              const nextShowCompleted = value === 'true';
              onShowCompletedChange(nextShowCompleted);
              if (showCompletedApplies && !nextShowCompleted) {
                if (regularStatusFilter === 'completed') {
                  onRegularStatusFilterChange(null);
                }
                if (projectStatusFilter === 'completed') {
                  onProjectStatusFilterChange(null);
                }
              }
            }}
            aria-label="完成任务显示"
            disabled={!showCompletedApplies}
            data-testid="task-manager-filter-show-completed-switch"
          />
        </div>
        {activeView === 'kanban' ? (
          <div className="task-manager-filter-panel__field task-manager-filter-panel__field--wide">
            <span>看板分组</span>
            <DSSegmented
              className="task-manager-filter-panel__radio"
              options={[
                { value: 'status', label: '按状态' },
                { value: 'scene', label: '按场景' },
              ]}
              value={kanbanGroupBy}
              onChange={(value) => onKanbanGroupByChange(value as 'status' | 'scene')}
              aria-label="看板分组"
              data-testid="task-manager-filter-kanban-group-switch"
            />
          </div>
        ) : null}
        <div className="task-manager-filter-panel__field">
          <span>场景分类</span>
          <Select
            allowClear
            aria-label="场景分类"
            placeholder="全部"
            value={sceneFilter}
            onChange={(value) => onSceneFilterChange(value ?? null)}
            options={Object.entries(TASK_SCENES).map(([key, info]) => ({
              value: key,
              label: <IconLabel name={info.iconName} label={info.label} size={14} />,
            }))}
          />
        </div>
        <div className="task-manager-filter-panel__field">
          <span>优先级</span>
          <Select
            allowClear
            aria-label="优先级"
            placeholder="全部"
            value={quadrantFilter}
            onChange={(value) => onQuadrantFilterChange(value ?? null)}
            options={Object.entries(TASK_QUADRANTS).map(([key, info]) => ({
              value: key,
              label: <IconLabel name={info.iconName} label={info.label} size={14} />,
            }))}
          />
        </div>
        <div
          className="task-manager-filter-panel__field"
          title={regularStatusDisabled ? '已筛选项目，普通状态不可用' : undefined}
        >
          <span>状态</span>
          <Select
            allowClear
            aria-label="状态"
            disabled={regularStatusDisabled}
            placeholder="全部"
            value={showCompletedApplies && !showCompleted && regularStatusFilter === 'completed' ? null : regularStatusFilter}
            onChange={(value) => onRegularStatusFilterChange(value ?? null)}
            options={Object.entries(TASK_STATUSES)
              .filter(([key]) => (showCompleted || !showCompletedApplies ? true : ['todo', 'blocked', 'in_review'].includes(key)))
              .map(([key, info]) => ({
                value: key,
                label: <IconLabel name={info.iconName} label={info.label} size={14} />,
              }))}
          />
        </div>
        <div className="task-manager-filter-panel__field">
          <span>任务类型</span>
          <Select
            aria-label="任务类型"
            value={objectTypeFilter}
            onChange={onObjectTypeFilterChange}
            options={[
              { value: 'all', label: '全部类型' },
              { value: 'task', label: '普通任务' },
              { value: 'project', label: '项目' },
              { value: 'recurring', label: '重复' },
            ]}
          />
        </div>
        <div
          className="task-manager-filter-panel__field"
          title={projectDisabledTitle}
        >
          <span>项目类型</span>
          <Select
            allowClear
            aria-label="项目类型"
            disabled={projectDisabled}
            placeholder="全部"
            value={projectKindFilter}
            onChange={(value) => onProjectKindFilterChange(value ?? null)}
            options={[
              { value: 'stage', label: PROJECT_KIND_META.stage.label },
              { value: 'continuous', label: PROJECT_KIND_META.continuous.label },
            ]}
          />
        </div>
        <div
          className="task-manager-filter-panel__field"
          title={projectDisabledTitle}
        >
          <span>项目状态</span>
          <Select
            allowClear
            aria-label="项目状态"
            disabled={projectDisabled}
            placeholder="全部"
            value={showCompletedApplies && !showCompleted && projectStatusFilter === 'completed' ? null : projectStatusFilter}
            onChange={(value) => onProjectStatusFilterChange(value ?? null)}
            options={Object.entries(PROJECT_STATUS_META)
              .filter(([key]) => (showCompleted || !showCompletedApplies ? true : key !== 'completed'))
              .map(([key, info]) => ({
                value: key,
                label: info.label,
              }))}
          />
        </div>
      </div>
    </div>
  );
};

export default TaskManagerFilterPanel;
