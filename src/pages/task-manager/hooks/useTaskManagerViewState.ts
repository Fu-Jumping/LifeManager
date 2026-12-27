import { type SetStateAction, useCallback, useEffect, useRef, useState } from 'react';
import type { ProjectKind, ProjectStatus, TaskQuadrant, TaskScene, TaskStatus } from '../../../types';
import type { AIAssistantTaskManagerSourceState } from '../../../types/ai';
import { useLogicalToday } from '../../../hooks/useLogicalToday';
import type {
  TaskManagerDateSortDirection,
  TaskManagerObjectFilter,
  TaskManagerTimeScopeFilter,
} from '../../taskManagerFilters';
import { normalizeTaskManagerVisibleView, type TaskManagerViewKey } from '../taskManagerViewMeta';

export function doesShowCompletedApply(
  tab: TaskManagerViewKey,
  groupBy: 'status' | 'scene',
): boolean {
  return (
    tab === 'table' ||
    tab === 'gantt' ||
    tab === 'quadrant' ||
    (tab === 'kanban' && groupBy === 'scene')
  );
}

type UseTaskManagerViewStateOptions = {
  restoreState?: AIAssistantTaskManagerSourceState | null;
  onRestoreStateApplied?: () => void;
  dayStartHour?: number;
};

export function useTaskManagerViewState({
  restoreState,
  onRestoreStateApplied,
  dayStartHour,
}: UseTaskManagerViewStateOptions) {
  const [activeTab, setActiveTabState] = useState<TaskManagerViewKey>(() => (
    restoreState ? normalizeTaskManagerVisibleView(restoreState.activeView) : 'table'
  ));
  const [timeScopeFilter, setTimeScopeFilter] = useState<TaskManagerTimeScopeFilter>('all');
  const [leftRailOpen, setLeftRailOpen] = useState(true);
  const [sceneFilter, setSceneFilter] = useState<TaskScene | null>(null);
  const [quadrantFilter, setQuadrantFilter] = useState<TaskQuadrant | null>(null);
  const [regularStatusFilter, setRegularStatusFilter] = useState<TaskStatus | null>(null);
  const [objectTypeFilter, setObjectTypeFilterState] = useState<TaskManagerObjectFilter>('all');
  const [projectKindFilter, setProjectKindFilter] = useState<ProjectKind | null>(null);
  const [projectStatusFilter, setProjectStatusFilter] = useState<ProjectStatus | null>(null);
  const [showCompleted, setShowCompletedState] = useState(false);
  const [kanbanGroupBy, setKanbanGroupByState] = useState<'status' | 'scene'>('status');
  const [dateSortDirection, setDateSortDirection] = useState<TaskManagerDateSortDirection>('ascend');
  const logicalToday = useLogicalToday(dayStartHour);
  const [calendarPanelDate, setCalendarPanelDate] = useState<string>(() => (
    restoreState?.activeDate ?? logicalToday
  ));
  const [calendarPanelMode, setCalendarPanelMode] = useState<'month' | 'year'>('month');
  const hasCustomCalendarPanelRef = useRef(Boolean(restoreState?.activeDate));
  const activeTabRef = useRef(activeTab);
  const kanbanGroupByRef = useRef(kanbanGroupBy);
  const showCompletedRef = useRef(showCompleted);
  const objectTypeFilterRef = useRef(objectTypeFilter);

  const setObjectTypeFilter = useCallback((next: SetStateAction<TaskManagerObjectFilter>) => {
    const nextValue = typeof next === 'function' ? next(objectTypeFilterRef.current) : next;
    objectTypeFilterRef.current = nextValue;
    setObjectTypeFilterState(nextValue);
    if (nextValue === 'task' || nextValue === 'recurring') {
      setProjectKindFilter(null);
      setProjectStatusFilter(null);
    } else if (nextValue === 'project') {
      setRegularStatusFilter(null);
    }
  }, []);

  const resetAllFilters = useCallback(() => {
    setTimeScopeFilter('all');
    setSceneFilter(null);
    setQuadrantFilter(null);
    setRegularStatusFilter(null);
    objectTypeFilterRef.current = 'all';
    setObjectTypeFilterState('all');
    setProjectKindFilter(null);
    setProjectStatusFilter(null);
  }, []);

  const clearCompletedStatusFilters = useCallback(() => {
    setRegularStatusFilter((prev) => (prev === 'completed' ? null : prev));
    setProjectStatusFilter((prev) => (prev === 'completed' ? null : prev));
  }, []);

  const setActiveTab = useCallback((next: SetStateAction<TaskManagerViewKey>) => {
    const nextTab = typeof next === 'function' ? next(activeTabRef.current) : next;
    activeTabRef.current = nextTab;
    setActiveTabState(nextTab);
    if (doesShowCompletedApply(nextTab, kanbanGroupByRef.current) && !showCompletedRef.current) {
      clearCompletedStatusFilters();
    }
  }, [clearCompletedStatusFilters]);

  const setKanbanGroupBy = useCallback((next: SetStateAction<'status' | 'scene'>) => {
    const nextGroupBy = typeof next === 'function' ? next(kanbanGroupByRef.current) : next;
    kanbanGroupByRef.current = nextGroupBy;
    setKanbanGroupByState(nextGroupBy);
    if (doesShowCompletedApply(activeTabRef.current, nextGroupBy) && !showCompletedRef.current) {
      clearCompletedStatusFilters();
    }
  }, [clearCompletedStatusFilters]);

  const setShowCompleted = useCallback((nextShowCompleted: boolean) => {
    showCompletedRef.current = nextShowCompleted;
    setShowCompletedState(nextShowCompleted);
    if (!nextShowCompleted) {
      clearCompletedStatusFilters();
    }
  }, [clearCompletedStatusFilters]);

  useEffect(() => {
    if (!restoreState) {
      return;
    }

    const nextTab = normalizeTaskManagerVisibleView(restoreState.activeView);
    activeTabRef.current = nextTab;
    setActiveTabState(nextTab);
    if (doesShowCompletedApply(nextTab, kanbanGroupByRef.current) && !showCompletedRef.current) {
      clearCompletedStatusFilters();
    }
    hasCustomCalendarPanelRef.current = true;
    setCalendarPanelDate(restoreState.activeDate);
    onRestoreStateApplied?.();
  }, [clearCompletedStatusFilters, onRestoreStateApplied, restoreState]);

  useEffect(() => {
    if (!hasCustomCalendarPanelRef.current) {
      setCalendarPanelDate(logicalToday);
    }
  }, [logicalToday]);

  const handleSetCalendarPanelDate = useCallback((nextDate: string) => {
    hasCustomCalendarPanelRef.current = true;
    setCalendarPanelDate(nextDate);
  }, []);

  const toggleLeftRail = useCallback(() => {
    setLeftRailOpen((prev) => !prev);
  }, []);

  const toggleDateSortDirection = useCallback(() => {
    setDateSortDirection((prev) => (prev === 'ascend' ? 'descend' : 'ascend'));
  }, []);

  const enabledFilterCount = [
    sceneFilter,
    quadrantFilter,
    regularStatusFilter,
    objectTypeFilter !== 'all' ? objectTypeFilter : null,
    projectKindFilter,
    projectStatusFilter,
  ].filter(Boolean).length;

  return {
    activeTab,
    setActiveTab,
    timeScopeFilter,
    setTimeScopeFilter,
    leftRailOpen,
    setLeftRailOpen,
    toggleLeftRail,
    sceneFilter,
    setSceneFilter,
    quadrantFilter,
    setQuadrantFilter,
    regularStatusFilter,
    setRegularStatusFilter,
    objectTypeFilter,
    setObjectTypeFilter,
    projectKindFilter,
    setProjectKindFilter,
    projectStatusFilter,
    setProjectStatusFilter,
    resetAllFilters,
    showCompleted,
    setShowCompleted,
    kanbanGroupBy,
    setKanbanGroupBy,
    dateSortDirection,
    setDateSortDirection,
    toggleDateSortDirection,
    logicalDate: logicalToday,
    setLogicalDate: handleSetCalendarPanelDate,
    calendarPanelDate,
    setCalendarPanelDate: handleSetCalendarPanelDate,
    calendarPanelMode,
    setCalendarPanelMode,
    enabledFilterCount,
  };
}
