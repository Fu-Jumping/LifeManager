import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { DropResult } from '@hello-pangea/dnd';
import type { AppSettings, DBData, ProgressRecord, Task } from '../../types';
import { TASK_SCENES } from '../../utils/constants';
import { isImeComposingEvent } from '../../utils/interactionGuards';
import { hasVisibleAntdOverlay } from '../../utils/overlayVisibility';
import { useResponsiveRailState } from '../../hooks/useResponsiveRailState';
import { PaperPage } from '../../components/paper';
import {
  countTaskManagerScopes,
  filterTaskManagerTasks,
  type TaskManagerObjectFilter,
  type TaskManagerScopeCounts,
} from '../taskManagerFilters';
import {
  TASK_MANAGER_TIME_SCOPE_META,
  normalizeTaskManagerVisibleView,
  type TaskManagerViewKey,
} from './taskManagerViewMeta';
import { DSSegmented, FigmaIcon } from '../../components/design-system';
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
  recentlyCreatedTaskId?: string | null;
  onCloseInspector?: () => void;
  onAddTask: () => void;
  onQuickAddTask?: (title: string) => Promise<string | null> | string | null | void;
  onEditTask: (task: Task) => void;
  onViewTask: (task: Task) => void;
  onTaskUpdate: (task: Task) => boolean | void | Promise<boolean | void>;
  onPostponeTask?: (task: Task) => boolean | void | Promise<boolean | void>;
  onStartFocusTask?: (task: Task) => void;
  onDeleteTask: (task: Task) => boolean | void | Promise<boolean | void>;
  onKanbanDragEnd: (result: DropResult) => void | Promise<void>;
  onQuadrantDragEnd: (result: DropResult) => void | Promise<void>;
  onOpenRecycleBin: () => void;
  onTaskRefresh: () => void | Promise<void>;
};

const INSPECTOR_NARROW_SHRINK_THRESHOLD = 80;
const NARROW_VIEWPORT_BREAKPOINT = 1024;

const readStageWidth = (stage: HTMLElement | null): number => {
  if (!stage) return 0;
  const rectWidth = stage.getBoundingClientRect().width;
  return rectWidth > 0 ? rectWidth : stage.clientWidth;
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
  recentlyCreatedTaskId = null,
  onCloseInspector,
  onAddTask,
  onQuickAddTask,
  onEditTask,
  onViewTask,
  onTaskUpdate,
  onPostponeTask,
  onStartFocusTask,
  onDeleteTask,
  onKanbanDragEnd,
  onQuadrantDragEnd,
  onOpenRecycleBin,
  onTaskRefresh,
}) => {
  const activeView = normalizeTaskManagerVisibleView(viewState.activeTab);
  const timeScopeFilter = viewState.timeScopeFilter ?? 'all';
  const leftRailOpen = viewState.leftRailOpen ?? true;
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [isNarrowStage, setIsNarrowStage] = useState(false);
  const [inspectorSuppressedByNarrow, setInspectorSuppressedByNarrow] = useState(false);
  const inspectorSuppressedRef = useRef(false);
  const inspectorAnchorWidthRef = useRef<number | null>(null);
  const prevInspectorNarrowRef = useRef<boolean | null>(null);
  const prevNarrowStageRef = useRef<boolean | null>(null);
  const prevWindowNarrowRef = useRef<boolean | null>(null);
  const selectedTaskRef = useRef<Task | null>(selectedTask);
  const prevSelectedTaskIdRef = useRef<string | null>(selectedTask?.id ?? null);

  const handleWideLeftRailChange = useCallback((nextOpen: boolean) => {
    if (viewState.toggleLeftRail && nextOpen !== leftRailOpen) {
      viewState.toggleLeftRail();
    } else if (viewState.setLeftRailOpen) {
      viewState.setLeftRailOpen(nextOpen);
    }
  }, [leftRailOpen, viewState]);

  const leftRail = useResponsiveRailState({
    isNarrow: isNarrowStage,
    wideOpen: leftRailOpen,
    onWideOpenChange: handleWideLeftRailChange,
  });
  const {
    open: effectiveLeftRailOpen,
    narrowOpen: narrowRailOpen,
    setOpen: setLeftRailOpenState,
    closeNarrow: closeNarrowRail,
  } = leftRail;

  useLayoutEffect(() => {
    selectedTaskRef.current = selectedTask;
    const nextId = selectedTask?.id ?? null;
    if (prevSelectedTaskIdRef.current !== nextId) {
      prevSelectedTaskIdRef.current = nextId;
      inspectorSuppressedRef.current = false;
      setInspectorSuppressedByNarrow(false);
      if (nextId) {
        const currentWidth = readStageWidth(stageRef.current);
        inspectorAnchorWidthRef.current = currentWidth > 0 ? currentWidth : null;
      } else {
        inspectorAnchorWidthRef.current = null;
      }
    }
  }, [selectedTask]);

  useLayoutEffect(() => {
    const stage = stageRef.current;
    if (!stage) return undefined;
    const syncNarrow = (width: number) => {
      if (width <= 0) return;
      const narrow = width < 980;
      const narrowInspector = width < 1340;
      const winWidth = typeof window !== 'undefined' ? window.innerWidth : 0;
      const winNarrow = winWidth > 0 && winWidth < NARROW_VIEWPORT_BREAKPOINT;
      const crossedIntoInspectorOverlay = narrowInspector && prevInspectorNarrowRef.current === false;
      const crossedIntoNarrowStage = narrow && prevNarrowStageRef.current === false;
      const crossedIntoNarrowViewport = winNarrow && prevWindowNarrowRef.current === false;
      const isInspectorVisible = Boolean(selectedTaskRef.current) && !inspectorSuppressedRef.current;

      if (isInspectorVisible) {
        inspectorAnchorWidthRef.current = inspectorAnchorWidthRef.current === null
          ? width
          : Math.max(inspectorAnchorWidthRef.current, width);
      }

      const shrankMateriallyInNarrow = narrow
        && isInspectorVisible
        && (
          (inspectorAnchorWidthRef.current !== null
            && inspectorAnchorWidthRef.current - width >= INSPECTOR_NARROW_SHRINK_THRESHOLD)
          || crossedIntoNarrowViewport
        );

      setIsNarrowStage(narrow);
      if ((crossedIntoInspectorOverlay || crossedIntoNarrowStage || shrankMateriallyInNarrow) && isInspectorVisible) {
        inspectorSuppressedRef.current = true;
        inspectorAnchorWidthRef.current = null;
        setInspectorSuppressedByNarrow(true);
      } else if (!narrowInspector && prevInspectorNarrowRef.current === true) {
        inspectorSuppressedRef.current = false;
        setInspectorSuppressedByNarrow(false);
        if (selectedTaskRef.current) {
          inspectorAnchorWidthRef.current = width;
        }
      }
      prevInspectorNarrowRef.current = narrowInspector;
      prevNarrowStageRef.current = narrow;
      if (winWidth > 0) {
        prevWindowNarrowRef.current = winNarrow;
      }
    };
    syncNarrow(readStageWidth(stage));
    const onResize = () => syncNarrow(readStageWidth(stage));
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', onResize);
      return () => window.removeEventListener('resize', onResize);
    }
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      const entryWidth = entry?.borderBoxSize?.[0]?.inlineSize ?? entry?.contentRect?.width;
      const width = typeof entryWidth === 'number' && entryWidth > 0 ? entryWidth : readStageWidth(stage);
      syncNarrow(width);
    });
    observer.observe(stage);
    window.addEventListener('resize', onResize);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', onResize);
    };
  }, []);

  const visibleInspectorTask = inspectorSuppressedByNarrow ? null : selectedTask;

  useEffect(() => {
    if (isNarrowStage && visibleInspectorTask && narrowRailOpen) {
      closeNarrowRail();
    }
  }, [closeNarrowRail, isNarrowStage, narrowRailOpen, visibleInspectorTask]);

  useEffect(() => {
    if (!isNarrowStage || !narrowRailOpen) return undefined;
    const handleEsc = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.repeat || isImeComposingEvent(event)) return;
      if (hasVisibleAntdOverlay()) return;
      event.preventDefault();
      closeNarrowRail();
    };
    window.addEventListener('keydown', handleEsc);
    return () => window.removeEventListener('keydown', handleEsc);
  }, [closeNarrowRail, isNarrowStage, narrowRailOpen]);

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
  const stageHeadingTitle = activeScopeSummary || '全部任务';
  const dateSortDirection = viewState.dateSortDirection ?? 'ascend';

  const ganttRecurringTemplates = useMemo(() => {
    if (viewState.objectTypeFilter === 'project' || viewState.objectTypeFilter === 'task') {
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
  const handleViewTask = useCallback((task: Task) => {
    inspectorSuppressedRef.current = false;
    setInspectorSuppressedByNarrow(false);
    const currentWidth = readStageWidth(stageRef.current);
    inspectorAnchorWidthRef.current = currentWidth > 0 ? currentWidth : null;
    onViewTask(task);
  }, [onViewTask]);

  const handleToggleLeftRail = () => {
    const next = !effectiveLeftRailOpen;
    if (isNarrowStage && next && visibleInspectorTask) {
      onCloseInspector?.();
    }
    setLeftRailOpenState(next);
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
          selectedTaskId={visibleInspectorTask?.id ?? null}
          recentlyCreatedTaskId={recentlyCreatedTaskId}
          externalDateSortDirection={dateSortDirection}
          onEdit={onEditTask}
          onView={handleViewTask}
          onTaskUpdate={onTaskUpdate}
          onPostpone={onPostponeTask}
          onStartFocus={onStartFocusTask}
          onQuickAdd={onQuickAddTask}
          onDelete={onDeleteTask}
          onAddTask={onAddTask}
          onTaskRefresh={onTaskRefresh}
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
          selectedTaskId={visibleInspectorTask?.id ?? null}
          onEdit={onEditTask}
          onView={handleViewTask}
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
          selectedTaskId={visibleInspectorTask?.id ?? null}
          onEdit={onEditTask}
          onView={handleViewTask}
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
          selectedTaskId={visibleInspectorTask?.id ?? null}
          onPanelChange={(nextDate, nextMode) => {
            viewState.setCalendarPanelDate?.(nextDate);
            viewState.setCalendarPanelMode?.(nextMode);
          }}
          onView={handleViewTask}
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
          selectedTaskId={visibleInspectorTask?.id ?? null}
          onView={handleViewTask}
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
        selectedTaskId={visibleInspectorTask?.id ?? null}
        onEdit={onEditTask}
        onView={handleViewTask}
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
      <div ref={stageRef} className="task-manager-figma-scene__stage" data-testid="task-manager-stage">
        <div className="task-manager-figma-scene__workspace" data-testid="task-manager-workspace-shell">
          <header className="task-manager-figma-scene__top-band" data-testid="task-manager-top-band" data-material="paper">
            <TaskManagerToolbar
              activeView={viewState.activeTab}
              onViewChange={(view: TaskManagerViewKey) => viewState.setActiveTab(view)}
              leftRailOpen={effectiveLeftRailOpen}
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
            data-rail-open={effectiveLeftRailOpen ? 'true' : 'false'}
            data-inspector-open={visibleInspectorTask ? 'true' : 'false'}
          >
            {isNarrowStage && narrowRailOpen ? (
              <div
                className="task-manager-rail-backdrop"
                data-testid="task-manager-rail-backdrop"
                aria-hidden="true"
                onClick={closeNarrowRail}
              />
            ) : null}
            <TaskManagerLeftRail
              open={effectiveLeftRailOpen}
              isDrawer={isNarrowStage}
              onClose={closeNarrowRail}
              activeView={activeView}
              kanbanGroupBy={viewState.kanbanGroupBy}
              timeScopeFilter={timeScopeFilter}
              onTimeScopeChange={(scope) => {
                viewState.setTimeScopeFilter?.(scope);
                if (isNarrowStage) closeNarrowRail();
              }}
              sceneFilter={viewState.sceneFilter}
              onSceneFilterChange={(scene) => {
                viewState.setSceneFilter(scene);
                if (isNarrowStage) closeNarrowRail();
              }}
              showCompleted={viewState.showCompleted}
              onShowCompletedChange={viewState.setShowCompleted}
              scopeCounts={resolvedScopeCounts}
            />
            <div className="task-manager-view-panel__inner">
              <div
                className="task-manager-scope-bar task-manager-stage-head"
                data-testid={activeScopeSummary ? 'task-manager-scope-bar' : 'task-manager-stage-head'}
              >
                <div className="task-manager-scope-bar__meta">
                  <strong>{stageHeadingTitle}</strong>
                  <span>{filteredTasks.length} 项</span>
                  {activeScopeSummary ? (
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
                  ) : null}
                </div>
                <div className="task-manager-stage-head__tools">
                  <DSSegmented
                    size="sm"
                    className="tm-kind-switch task-manager-kind-switch"
                    data-testid="task-manager-kind-switch"
                    aria-label="任务类型筛选"
                    value={viewState.objectTypeFilter}
                    onChange={(nextValue) => viewState.setObjectTypeFilter(nextValue as TaskManagerObjectFilter)}
                    options={[
                      { value: 'all', label: '全部' },
                      { value: 'task', label: '常规' },
                      { value: 'project', label: '项目' },
                      { value: 'recurring', label: '重复' },
                    ]}
                  />
                  <button
                    type="button"
                    id="sort-date-btn"
                    className="tm-sort-btn task-manager-sort-date-btn"
                    data-testid="task-manager-sort-date-btn"
                    aria-label={`按计划日期${dateSortDirection === 'ascend' ? '升序' : '降序'}排列，点击切换`}
                    title="按计划日期排序"
                    onClick={() => {
                      if (viewState.toggleDateSortDirection) {
                        viewState.toggleDateSortDirection();
                      } else if (viewState.setDateSortDirection) {
                        viewState.setDateSortDirection(dateSortDirection === 'ascend' ? 'descend' : 'ascend');
                      }
                    }}
                  >
                    <FigmaIcon name="list-unordered" size={13} />
                    <span>日期</span>
                    <span
                      className={`task-manager-sort-date-btn__arrow${dateSortDirection === 'ascend' ? ' is-asc' : ''}`}
                      aria-hidden="true"
                    >
                      <FigmaIcon name="chevron-down" size={12} />
                    </span>
                  </button>
                </div>
              </div>
              <div className="task-manager-view-panel__content">
                {renderActiveView()}
              </div>
            </div>
            {visibleInspectorTask ? (
              <div
                className="task-manager-inspector-backdrop"
                data-testid="task-manager-inspector-backdrop"
                aria-hidden="true"
                onClick={() => onCloseInspector?.()}
              />
            ) : null}
            <TaskManagerInspectorPanel
              task={visibleInspectorTask}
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
