import React from 'react';
import type { DropResult } from '@hello-pangea/dnd';
import type { AppSettings, DBData, ProgressRecord, Task } from '../../types';
import { PaperPage } from '../../components/paper';
import { normalizeTaskManagerVisibleView, type TaskManagerViewKey } from './taskManagerViewMeta';
import type { useTaskManagerViewState } from './hooks/useTaskManagerViewState';
import TaskManagerToolbar from './components/TaskManagerToolbar';
import TaskManagerTodayProgress from './components/TaskManagerTodayProgress';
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
  activeTasks: Task[];
  calendarViewTasks: Task[];
  taskOccurrences: NonNullable<DBData['taskOccurrences']>;
  progressRecords: ProgressRecord[];
  settings: AppSettings | null;
  hasProjectTasks: boolean;
  aiContextSummary: string;
  onAddTask: () => void;
  onEditTask: (task: Task) => void;
  onViewTask: (task: Task) => void;
  onTaskUpdate: (task: Task) => void | Promise<void>;
  onDeleteTask: (task: Task) => void | Promise<void>;
  onKanbanDragEnd: (result: DropResult) => void | Promise<void>;
  onQuadrantDragEnd: (result: DropResult) => void | Promise<void>;
  onOpenRecycleBin: () => void;
  onTaskRefresh: () => void;
};

const TaskManagerScene: React.FC<TaskManagerSceneProps> = ({
  loading,
  loadError,
  viewState,
  filteredTasks,
  activeTasks,
  calendarViewTasks,
  taskOccurrences,
  settings,
  hasProjectTasks,
  aiContextSummary,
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
          onView={onViewTask}
          onAddTask={onAddTask}
        />
      );
    }

    if (activeView === 'gantt') {
      return (
        <TaskManagerGanttView
          tasks={filteredTasks}
          taskOccurrences={taskOccurrences}
          settings={settings}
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
              onOpenRecycleBin={onOpenRecycleBin}
              onAddTask={onAddTask}
              todayProgress={<TaskManagerTodayProgress tasks={activeTasks} logicalDate={viewState.logicalDate} />}
            />
          </header>
          <div className="task-manager-view-panel" data-testid="task-manager-view-panel" data-material="paper">
            <div className="task-manager-view-panel__inner">
              {renderActiveView()}
            </div>
          </div>
        </div>
      </div>
    </PaperPage>
  );
};

export default TaskManagerScene;
