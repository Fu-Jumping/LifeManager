import { useCallback, useEffect, useRef, useState } from 'react';
import type { ProjectKind, ProjectStatus, TaskQuadrant, TaskScene, TaskStatus } from '../../../types';
import type { AIAssistantTaskManagerSourceState } from '../../../types/ai';
import { useLogicalToday } from '../../../hooks/useLogicalToday';
import type { TaskManagerObjectFilter, TaskManagerTimeScopeFilter } from '../../taskManagerFilters';
import { normalizeTaskManagerVisibleView, type TaskManagerViewKey } from '../taskManagerViewMeta';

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
  const [activeTab, setActiveTab] = useState<TaskManagerViewKey>(() => (
    restoreState ? normalizeTaskManagerVisibleView(restoreState.activeView) : 'table'
  ));
  const [timeScopeFilter, setTimeScopeFilter] = useState<TaskManagerTimeScopeFilter>('all');
  const [leftRailOpen, setLeftRailOpen] = useState(true);
  const [sceneFilter, setSceneFilter] = useState<TaskScene | null>(null);
  const [quadrantFilter, setQuadrantFilter] = useState<TaskQuadrant | null>(null);
  const [regularStatusFilter, setRegularStatusFilter] = useState<TaskStatus | null>(null);
  const [objectTypeFilter, setObjectTypeFilter] = useState<TaskManagerObjectFilter>('all');
  const [projectKindFilter, setProjectKindFilter] = useState<ProjectKind | null>(null);
  const [projectStatusFilter, setProjectStatusFilter] = useState<ProjectStatus | null>(null);
  const [showCompleted, setShowCompletedState] = useState(false);
  const [kanbanGroupBy, setKanbanGroupBy] = useState<'status' | 'scene'>('status');
  const logicalToday = useLogicalToday(dayStartHour);
  const [calendarPanelDate, setCalendarPanelDate] = useState<string>(() => (
    restoreState?.activeDate ?? logicalToday
  ));
  const [calendarPanelMode, setCalendarPanelMode] = useState<'month' | 'year'>('month');
  const hasCustomCalendarPanelRef = useRef(Boolean(restoreState?.activeDate));

  const setShowCompleted = useCallback((nextShowCompleted: boolean) => {
    setShowCompletedState(nextShowCompleted);
    if (!nextShowCompleted) {
      setRegularStatusFilter((prev) => (prev === 'completed' ? null : prev));
      setProjectStatusFilter((prev) => (prev === 'completed' ? null : prev));
    }
  }, []);

  useEffect(() => {
    if (!restoreState) {
      return;
    }

    setActiveTab(normalizeTaskManagerVisibleView(restoreState.activeView));
    hasCustomCalendarPanelRef.current = true;
    setCalendarPanelDate(restoreState.activeDate);
    onRestoreStateApplied?.();
  }, [onRestoreStateApplied, restoreState]);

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
    showCompleted,
    setShowCompleted,
    kanbanGroupBy,
    setKanbanGroupBy,
    logicalDate: logicalToday,
    setLogicalDate: handleSetCalendarPanelDate,
    calendarPanelDate,
    setCalendarPanelDate: handleSetCalendarPanelDate,
    calendarPanelMode,
    setCalendarPanelMode,
    enabledFilterCount,
  };
}
