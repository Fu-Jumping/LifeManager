import React, { useCallback, useMemo } from 'react';
import type { DropResult } from '@hello-pangea/dnd';
import type { AppSettings, DBData, ProgressRecord, Task } from '../../types';
import { TASK_SCENES } from '../../utils/constants';
import { FigmaIcon } from '../../components/design-system';
import { PaperPage } from '../../components/paper';
import {
  countTaskManagerScopes,
  filterTaskManagerTasks,
  type TaskManagerScopeCounts,
} from '../taskManagerFilters';
import {
  TASK_MANAGER_TIME_SCOPE_META,
  normalizeTaskManagerVisibleView,
  type TaskManagerViewKey,
} from './taskManagerViewMeta';
import type { useTaskManagerViewState } from './hooks/useTaskManagerViewState';
import TaskManagerToolbar from './components/TaskManagerToolbar';
import TaskManagerTodayProgress from './components/TaskManagerTodayProgress';
import TaskManagerLeftRail from './components/TaskManagerLeftRail';
import TaskManagerInspectorPanel from './components/TaskManagerInspectorPanel';
import TaskManagerLoadingState from './components/TaskManagerLoadingState';
import TaskManagerErrorState from './components/TaskManagerErrorState';
import TaskManagerTaskTableView from './components/TaskManagerTaskTableView';
import TaskManagerKanbanView from './components/TaskManagerKanbanView';
import TaskManagerQuadrantView from './components/TaskManagerQuadrantView';
import TaskManagerCalendarView from './components/TaskManagerCalendarView';
import TaskManagerGanttView from './components/TaskManagerGanttView';
import './TaskManagerScene.css';

type TaskManagerViewState = ReturnType<typeof useTaskManagerViewState>;

type TaskManagerSceneProps = {
  loading: boolean;
  loadError: boolean;
  viewState: TaskManagerViewState;
  filteredTasks: Task[];
  scopeCounts?: TaskManagerScopeCounts;
  activeTasks: Task[];
  calendarViewTasks: Task[];
  taskOccurrences: NonNullable<DBData['taskOccurrences']>;
  progressRecords: ProgressRecord[];
  settings: AppSettings | null;
  hasProjectTasks: boolean;
  aiContextSummary: string;
  selectedTask?: Task | null;
  onCloseInspector?: () => void;
  onAddTask: () => void;
  onEditTask: (task: Task) => void;
  onViewTask: (task: Task) => void;
  onTaskUpdate: (task: Task) => boolean | void | Promise<boolean | void>;
  onDeleteTask: (task: Task) => boolean | void | Promise<boolean | void>;
  onKanbanDragEnd: (result: DropResult) => void | Promise<void>;
  onQuadrantDragEnd: (result: DropResult) => void | Promise<void>;
  onOpenRecycleBin: () => void;
  onTaskRefresh: () => void | Promise<void>;
};

const TaskManagerScene: React.FC<TaskManagerSceneProps> = ({
  loading,
  loadError,
  viewState,
  filteredTasks,
  scopeCounts,
  activeTasks,
  calendarViewTasks,
  taskOccurrences,
  settings,
  hasProjectTasks,
  aiContextSummary,
  selectedTask = null,
  onCloseInspector,
  onAddTask,
  onEditTask,
  onViewTask,
  onTaskUpdate,
  onDeleteTask,
  onKanbanDragEnd,
  onQuadrantDragEnd,
  onOpenRecycleBin,
  onTaskRefresh,
}) => {
  const activeView = normalizeTaskManagerVisibleView(viewState.activeTab);
  const timeScopeFilter = viewState.timeScopeFilter ?? 'all';
  const leftRailOpen = viewState.leftRailOpen ?? true;

  const resolvedScopeCounts = useMemo(() => (
    scopeCounts ?? countTaskManagerScopes(activeTasks, {
      activeTab: viewState.activeTab,
      kanbanGroupBy: viewState.kanbanGroupBy,
      showCompleted: viewState.showCompleted,
      currentDate: viewState.logicalDate,
      dayStartHour: settings?.schedule?.dayStartHour,
      taskOccurrences,
      startOfWeek: settings?.schedule?.startOfWeek,
      objectTypeFilter: viewState.objectTypeFilter,
      projectKindFilter: viewState.projectKindFilter,
      projectStatusFilter: viewState.projectStatusFilter,
      regularStatusFilter: viewState.regularStatusFilter,
      quadrantFilter: viewState.quadrantFilter,
    })
  ), [
    activeTasks,
    scopeCounts,
    settings?.schedule?.dayStartHour,
    settings?.schedule?.startOfWeek,
    taskOccurrences,
    viewState.activeTab,
    viewState.kanbanGroupBy,
    viewState.logicalDate,
    viewState.objectTypeFilter,
    viewState.projectKindFilter,
    viewState.projectStatusFilter,
    viewState.quadrantFilter,
    viewState.regularStatusFilter,
    viewState.showCompleted,
  ]);

  const activeScopeSummary = useMemo(() => {
    const parts: string[] = [];
    if (timeScopeFilter !== 'all') {
      const timeMeta = TASK_MANAGER_TIME_SCOPE_META.find((item) => item.key === timeScopeFilter);
      if (timeMeta) parts.push(timeMeta.label);
    }
    if (viewState.sceneFilter) {
      parts.push(TASK_SCENES[viewState.sceneFilter]?.label ?? viewState.sceneFilter);
    }
    return parts.join(' · ');
  }, [timeScopeFilter, viewState.sceneFilter]);

  const ganttRecurringTemplates = useMemo(() => {
    if (viewState.objectTypeFilter === 'project') {
      return [];
    }
    const seen = new Set<string>();
    const templates: Task[] = [];
    for (const candidate of [...activeTasks, ...filteredTasks]) {
      if (
        candidate.deletedAt
        || candidate.dateMode !== 'recurring'
        || !candidate.recurringRule
        || seen.has(candidate.id)
      ) {
        continue;
      }
      seen.add(candidate.id);
      templates.push(candidate);
    }
    return templates;
  }, [activeTasks, filteredTasks, viewState.objectTypeFilter]);

  const filterGanttRecurringOccurrences = useCallback((occurrences: Task[]) => (
    filterTaskManagerTasks(occurrences, {
      activeTab: 'gantt',
      kanbanGroupBy: viewState.kanbanGroupBy,
      showCompleted: viewState.showCompleted,
      currentDate: viewState.logicalDate,
      dayStartHour: settings?.schedule?.dayStartHour,
      taskOccurrences,
      startOfWeek: settings?.schedule?.startOfWeek,
      timeScopeFilter: viewState.timeScopeFilter,
      objectTypeFilter: viewState.objectTypeFilter,
      projectKindFilter: viewState.projectKindFilter,
      projectStatusFilter: viewState.projectStatusFilter,
      regularStatusFilter: viewState.regularStatusFilter,
      sceneFilter: viewState.sceneFilter,
      quadrantFilter: viewState.quadrantFilter,
    })
  ), [
    settings?.schedule?.dayStartHour,
    settings?.schedule?.startOfWeek,
    taskOccurrences,
    viewState.kanbanGroupBy,
    viewState.logicalDate,
    viewState.objectTypeFilter,
    viewState.projectKindFilter,
    viewState.projectStatusFilter,
    viewState.quadrantFilter,
    viewState.regularStatusFilter,
    viewState.sceneFilter,
    viewState.showCompleted,
    viewState.timeScopeFilter,
  ]);

  const ganttFilterFocusKey = useMemo(() => [
    viewState.timeScopeFilter ?? 'all',
    viewState.sceneFilter ?? '',
    viewState.quadrantFilter ?? '',
    viewState.regularStatusFilter ?? '',
    viewState.objectTypeFilter ?? 'all',
    viewState.projectKindFilter ?? '',
    viewState.projectStatusFilter ?? '',
    String(viewState.showCompleted),
  ].join('|'), [
    viewState.objectTypeFilter,
    viewState.projectKindFilter,
    viewState.projectStatusFilter,
    viewState.quadrantFilter,
    viewState.regularStatusFilter,
    viewState.sceneFilter,
    viewState.showCompleted,
    viewState.timeScopeFilter,
  ]);
  const handleToggleLeftRail = () => {
    if (viewState.toggleLeftRail) {
      viewState.toggleLeftRail();
    } else if (viewState.setLeftRailOpen) {
      viewState.setLeftRailOpen(!leftRailOpen);
    }
  };

  const renderActiveView = () => {
    if (loading) {
      return <TaskManagerLoadingState />;
    }

    if (loadError) {
      return <TaskManagerErrorState onRetry={onTaskRefresh} />;
    }

    if (activeView === 'table') {
      return (
        <TaskManagerTaskTableView
          tasks={filteredTasks}
          settings={settings}
          logicalDate={viewState.logicalDate}
          dayStartHour={settings?.schedule?.dayStartHour}
          selectedTaskId={selectedTask?.id ?? null}
          onEdit={onEditTask}
          onView={onViewTask}
          onTaskUpdate={onTaskUpdate}
          onDelete={onDeleteTask}
          onAddTask={onAddTask}
        />
      );
    }

    if (activeView === 'kanban') {
      return (
        <TaskManagerKanbanView
          tasks={filteredTasks}
          groupBy={viewState.kanbanGroupBy}
          logicalDate={viewState.logicalDate}
          dayStartHour={settings?.schedule?.dayStartHour}
          selectedTaskId={selectedTask?.id ?? null}
          onEdit={onEditTask}
          onView={onViewTask}
          onDragEnd={onKanbanDragEnd}
          onTaskUpdate={onTaskUpdate}
          onDelete={onDeleteTask}
          onAddTask={onAddTask}
        />
      );
    }

    if (activeView === 'quadrant') {
      return (
        <TaskManagerQuadrantView
          tasks={filteredTasks}
          logicalDate={viewState.logicalDate}
          dayStartHour={settings?.schedule?.dayStartHour}
          selectedTaskId={selectedTask?.id ?? null}
          onEdit={onEditTask}
          onView={onViewTask}
          onDragEnd={onQuadrantDragEnd}
          onTaskUpdate={onTaskUpdate}
          onDelete={onDeleteTask}
          onAddTask={onAddTask}
        />
      );
    }

    if (activeView === 'calendar') {
      return (
        <TaskManagerCalendarView
          tasks={calendarViewTasks}
          settings={settings}
          logicalDate={viewState.logicalDate}
          panelDate={viewState.calendarPanelDate ?? viewState.logicalDate}
          panelMode={viewState.calendarPanelMode ?? 'month'}
          onPanelChange={(nextDate, nextMode) => {
            viewState.setCalendarPanelDate?.(nextDate);
            viewState.setCalendarPanelMode?.(nextMode);
          }}
          onView={onViewTask}
          onAddTask={onAddTask}
        />
      );
    }

    if (activeView === 'gantt') {
      return (
        <TaskManagerGanttView
          tasks={filteredTasks}
          recurringTemplates={ganttRecurringTemplates}
          filterRecurringOccurrences={filterGanttRecurringOccurrences}
          filterFocusKey={ganttFilterFocusKey}
          taskOccurrences={taskOccurrences}
          settings={settings}
          logicalDate={viewState.logicalDate}
          dayStartHour={settings?.schedule?.dayStartHour}
          onView={onViewTask}
          onTaskUpdate={onTaskUpdate}
          onDelete={onDeleteTask}
          onAddTask={onAddTask}
        />
      );
    }

    return (
      <TaskManagerTaskTableView
        tasks={filteredTasks}
        settings={settings}
        logicalDate={viewState.logicalDate}
        dayStartHour={settings?.schedule?.dayStartHour}
        onEdit={onEditTask}
        onView={onViewTask}
        onTaskUpdate={onTaskUpdate}
        onDelete={onDeleteTask}
        onAddTask={onAddTask}
      />
    );
  };

  return (
    <PaperPage
      variant="workbench"
      className="task-manager-figma-scene task-manager-paper-page"
      data-testid="task-manager-figma-scene"
      data-background-source="paper"
      data-material="paper"
      data-ai-context-summary={aiContextSummary}
    >
      <div className="task-manager-figma-scene__stage" data-testid="task-manager-stage">
        <div className="task-manager-figma-scene__workspace" data-testid="task-manager-workspace-shell">
          <header className="task-manager-figma-scene__top-band" data-testid="task-manager-top-band" data-material="paper">
            <TaskManagerToolbar
              activeView={viewState.activeTab}
              onViewChange={(view: TaskManagerViewKey) => viewState.setActiveTab(view)}
              leftRailOpen={leftRailOpen}
              onToggleLeftRail={handleToggleLeftRail}
              showCompleted={viewState.showCompleted}
              onShowCompletedChange={viewState.setShowCompleted}
              kanbanGroupBy={viewState.kanbanGroupBy}
              onKanbanGroupByChange={viewState.setKanbanGroupBy}
              enabledFilterCount={viewState.enabledFilterCount}
              hasProjectTasks={hasProjectTasks}
              sceneFilter={viewState.sceneFilter}
              onSceneFilterChange={viewState.setSceneFilter}
              quadrantFilter={viewState.quadrantFilter}
              onQuadrantFilterChange={viewState.setQuadrantFilter}
              regularStatusFilter={viewState.regularStatusFilter}
              onRegularStatusFilterChange={viewState.setRegularStatusFilter}
              objectTypeFilter={viewState.objectTypeFilter}
              onObjectTypeFilterChange={viewState.setObjectTypeFilter}
              projectKindFilter={viewState.projectKindFilter}
              onProjectKindFilterChange={viewState.setProjectKindFilter}
              projectStatusFilter={viewState.projectStatusFilter}
              onProjectStatusFilterChange={viewState.setProjectStatusFilter}
              onResetAllFilters={viewState.resetAllFilters}
              onOpenRecycleBin={onOpenRecycleBin}
              onAddTask={onAddTask}
              todayProgress={(
                <TaskManagerTodayProgress
                  tasks={activeTasks}
                  logicalDate={viewState.logicalDate}
                  dayStartHour={settings?.schedule?.dayStartHour}
                  taskOccurrences={taskOccurrences}
                  startOfWeek={settings?.schedule?.startOfWeek}
                />
              )}
            />
          </header>
          <div
            className="task-manager-view-panel"
            data-testid="task-manager-view-panel"
            data-material="paper"
            data-rail-open={leftRailOpen ? 'true' : 'false'}
            data-inspector-open={selectedTask ? 'true' : 'false'}
          >
            <TaskManagerLeftRail
              open={leftRailOpen}
              activeView={activeView}
              kanbanGroupBy={viewState.kanbanGroupBy}
              timeScopeFilter={timeScopeFilter}
              onTimeScopeChange={(scope) => viewState.setTimeScopeFilter?.(scope)}
              sceneFilter={viewState.sceneFilter}
              onSceneFilterChange={viewState.setSceneFilter}
              showCompleted={viewState.showCompleted}
              onShowCompletedChange={viewState.setShowCompleted}
              scopeCounts={resolvedScopeCounts}
            />
            <div className="task-manager-view-panel__inner">
              {activeScopeSummary ? (
                <div className="task-manager-scope-bar" data-testid="task-manager-scope-bar">
                  <div className="task-manager-scope-bar__meta">
                    <strong>{activeScopeSummary}</strong>
                    <span>{filteredTasks.length} 项</span>
                  </div>
                  <button
                    type="button"
                    className="task-manager-scope-bar__reset"
                    data-testid="task-manager-scope-reset"
                    onClick={() => {
                      viewState.setTimeScopeFilter?.('all');
                      viewState.setSceneFilter(null);
                    }}
                  >
                    <FigmaIcon name="close" size={12} />
                    <span>重置范围</span>
                  </button>
                </div>
              ) : null}
              <div className="task-manager-view-panel__content">
                {renderActiveView()}
              </div>
            </div>
            {selectedTask ? (
              <div
                className="task-manager-inspector-backdrop"
                data-testid="task-manager-inspector-backdrop"
                aria-hidden="true"
                onClick={() => onCloseInspector?.()}
              />
            ) : null}
            <TaskManagerInspectorPanel
              task={selectedTask}
              logicalDate={viewState.logicalDate}
              dayStartHour={settings?.schedule?.dayStartHour}
              onClose={() => onCloseInspector?.()}
              onEdit={onEditTask}
              onTaskUpdate={onTaskUpdate}
              onDelete={onDeleteTask}
              onTaskRefresh={onTaskRefresh}
            />
          </div>
        </div>
      </div>
    </PaperPage>
  );
};

export default TaskManagerScene;
