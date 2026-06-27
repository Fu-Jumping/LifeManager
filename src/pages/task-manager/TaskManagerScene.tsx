import React from 'react';
import type { DropResult } from '@hello-pangea/dnd';
import type { AppSettings, DBData, ProgressRecord, Task } from '../../types';
import { figmaGreenhouseAssetGroups, figmaGreenhouseAssets } from '../../assets/figma-greenhouse/figmaAssetManifest';
import type { TaskManagerViewKey } from './taskManagerViewMeta';
import type { useTaskManagerViewState } from './hooks/useTaskManagerViewState';
import TaskManagerToolbar from './components/TaskManagerToolbar';
import TaskManagerTodayProgress from './components/TaskManagerTodayProgress';
import TaskManagerLoadingState from './components/TaskManagerLoadingState';
import TaskManagerTaskTableView from './components/TaskManagerTaskTableView';
import TaskManagerKanbanView from './components/TaskManagerKanbanView';
import TaskManagerQuadrantView from './components/TaskManagerQuadrantView';
import TaskManagerCalendarView from './components/TaskManagerCalendarView';
import TaskManagerGanttView from './components/TaskManagerGanttView';
import TaskManagerProgressView from './components/TaskManagerProgressView';
import './TaskManagerScene.css';

type TaskManagerViewState = ReturnType<typeof useTaskManagerViewState>;

const TASK_MANAGER_TOP_BOUNDARY_VIEW_BOX = '0 0 740 90';
const TASK_MANAGER_TOP_BOUNDARY_FILL_PATH = [
  'M16 0.5H677',
  'C697.158 0.5 713.5 16.8416 713.5 37',
  'C713.5 49.6619 719.828 61.4861 730.363 68.5098',
  'L737.849 73.5',
  'H16',
  'C7.43959 73.5 0.5 66.5604 0.5 58',
  'V16',
  'C0.5 7.43959 7.43959 0.5 16 0.5',
  'Z',
].join(' ');
const TASK_MANAGER_TOP_BOUNDARY_STROKE_PATH = [
  'M16 0.5H677',
  'C697.158 0.5 713.5 16.8416 713.5 37',
  'C713.5 49.6619 719.828 61.4861 730.363 68.5098',
  'L737.849 73.5',
  'H2000',
  'M737.849 73.5H16',
  'C7.43959 73.5 0.5 66.5604 0.5 58',
  'V16',
  'C0.5 7.43959 7.43959 0.5 16 0.5',
].join(' ');

type TaskManagerSceneProps = {
  loading: boolean;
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

const taskManagerGroups = figmaGreenhouseAssetGroups.taskManager;
const taskManagerAssets = figmaGreenhouseAssets.taskManager;
const SHARED_GREENHOUSE_BACKGROUND_ASSET = 'daily-summary-garden/garden-ground.png';

const CONTENT_PANEL_DECORATIONS = [
  {
    name: taskManagerGroups.decorations[0],
    className: 'task-manager-view-panel__decor task-manager-view-panel__decor--inner-top-right',
  },
  {
    name: taskManagerGroups.decorations[1],
    className: 'task-manager-view-panel__decor task-manager-view-panel__decor--inner-right',
  },
  {
    name: taskManagerGroups.decorations[2],
    className: 'task-manager-view-panel__decor task-manager-view-panel__decor--inner-bottom-right',
  },
  {
    name: taskManagerGroups.decorations[3],
    className: 'task-manager-view-panel__decor task-manager-view-panel__decor--outer-top-right',
  },
  {
    name: taskManagerGroups.decorations[4],
    className: 'task-manager-view-panel__decor task-manager-view-panel__decor--outer-left',
  },
] as const;

const TaskManagerScene: React.FC<TaskManagerSceneProps> = ({
  loading,
  viewState,
  filteredTasks,
  activeTasks,
  calendarViewTasks,
  taskOccurrences,
  progressRecords,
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
  const activeView = viewState.activeTab;

  const renderActiveView = () => {
    if (loading) {
      return <TaskManagerLoadingState />;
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
        />
      );
    }

    if (activeView === 'calendar') {
      return (
        <TaskManagerCalendarView
          tasks={calendarViewTasks}
          settings={settings}
          onView={onViewTask}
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
        />
      );
    }

    return (
      <TaskManagerProgressView
        tasks={filteredTasks}
        progressRecords={progressRecords}
        onTaskRefresh={onTaskRefresh}
        onView={onViewTask}
      />
    );
  };

  return (
    <section
      className="task-manager-figma-scene"
      data-testid="task-manager-figma-scene"
      data-background-source="app-shared-greenhouse"
      data-background-asset={SHARED_GREENHOUSE_BACKGROUND_ASSET}
      data-ai-context-summary={aiContextSummary}
    >
      <div className="task-manager-figma-scene__shade" aria-hidden="true" />
      <img
        className="task-manager-figma-scene__decor task-manager-figma-scene__decor--left"
        src={taskManagerAssets[taskManagerGroups.decorations[0]]}
        alt=""
        aria-hidden="true"
        draggable={false}
      />
      <img
        className="task-manager-figma-scene__decor task-manager-figma-scene__decor--right"
        src={taskManagerAssets[taskManagerGroups.decorations[1]]}
        alt=""
        aria-hidden="true"
        draggable={false}
      />
      <div className="task-manager-figma-scene__stage" data-testid="task-manager-stage">
        <div className="task-manager-figma-scene__workspace" data-testid="task-manager-workspace-shell">
          <header className="task-manager-figma-scene__top-band" data-testid="task-manager-top-band">
            <svg
              className="task-manager-figma-scene__top-boundary"
              data-testid="task-manager-top-boundary"
              data-boundary-source="unified-svg"
              data-left-baseline="73.5"
              data-right-baseline="73.5"
              data-arc-baseline="73.5"
              data-source-asset={taskManagerGroups.viewSwitchBackground}
              viewBox={TASK_MANAGER_TOP_BOUNDARY_VIEW_BOX}
              preserveAspectRatio="none"
              aria-hidden="true"
            >
              <path className="task-manager-figma-scene__top-boundary-fill" d={TASK_MANAGER_TOP_BOUNDARY_FILL_PATH} />
              <path className="task-manager-figma-scene__top-boundary-stroke" d={TASK_MANAGER_TOP_BOUNDARY_STROKE_PATH} />
            </svg>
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
          <main className="task-manager-view-panel" data-testid="task-manager-view-panel">
            <div className="task-manager-view-panel__decor-layer" aria-hidden="true">
              {CONTENT_PANEL_DECORATIONS.map((decor) => (
                <img
                  key={decor.name}
                  className={decor.className}
                  src={taskManagerAssets[decor.name]}
                  data-asset-name={decor.name}
                  alt=""
                  aria-hidden="true"
                  draggable={false}
                />
              ))}
            </div>
            <div className="task-manager-view-panel__inner">
              {renderActiveView()}
            </div>
          </main>
        </div>
      </div>
    </section>
  );
};

export default TaskManagerScene;
