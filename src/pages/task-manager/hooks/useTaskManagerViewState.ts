import { useCallback, useEffect, useRef, useState } from 'react';
import type { ProjectKind, ProjectStatus, TaskQuadrant, TaskScene, TaskStatus } from '../../../types';
import type { AIAssistantTaskManagerSourceState } from '../../../types/ai';
import { formatLogicalDate } from '../../../utils/logicalDate';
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
  const [logicalDate, setLogicalDateState] = useState(() => (
    restoreState?.activeDate ?? formatLogicalDate(undefined, dayStartHour)
  ));
  const isCustomLogicalDateRef = useRef(Boolean(restoreState?.activeDate));
  const [calendarPanelDate, setCalendarPanelDate] = useState<string>(() => (
    restoreState?.activeDate ?? formatLogicalDate(undefined, dayStartHour)
  ));
  const [calendarPanelMode, setCalendarPanelMode] = useState<'month' | 'year'>('month');
  const hasCustomCalendarPanelRef = useRef(Boolean(restoreState?.activeDate));

  const setLogicalDate = useCallback((nextDate: string) => {
    isCustomLogicalDateRef.current = true;
    setLogicalDateState(nextDate);
  }, []);

  const setShowCompleted = useCallback((nextShowCompleted: boolean) => {
    setShowCompletedState(nextShowCompleted);
    if (!nextShowCompleted) {
      setRegularStatusFilter((prev) => (prev === 'completed' ? null : prev));
    }
  }, []);

  useEffect(() => {
    if (!restoreState) {
      return;
    }

    setActiveTab(normalizeTaskManagerVisibleView(restoreState.activeView));
    isCustomLogicalDateRef.current = true;
    setLogicalDateState(restoreState.activeDate);
    hasCustomCalendarPanelRef.current = true;
    setCalendarPanelDate(restoreState.activeDate);
    onRestoreStateApplied?.();
  }, [onRestoreStateApplied, restoreState]);

  useEffect(() => {
    if (isCustomLogicalDateRef.current) {
      return;
    }
    const nextLogicalDate = formatLogicalDate(undefined, dayStartHour);
    setLogicalDateState(nextLogicalDate);
    if (!hasCustomCalendarPanelRef.current) {
      setCalendarPanelDate(nextLogicalDate);
    }
  }, [dayStartHour]);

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
    logicalDate,
    setLogicalDate,
    calendarPanelDate,
    setCalendarPanelDate: handleSetCalendarPanelDate,
    calendarPanelMode,
    setCalendarPanelMode,
    enabledFilterCount,
  };
}
