import { useCallback, useEffect, useState } from 'react';
import dayjs from 'dayjs';
import type { ProjectKind, ProjectStatus, TaskQuadrant, TaskScene, TaskStatus } from '../../../types';
import type { AIAssistantTaskManagerSourceState } from '../../../types/ai';
import type { TaskManagerObjectFilter, TaskManagerTimeScopeFilter } from '../../taskManagerFilters';
import { normalizeTaskManagerVisibleView, type TaskManagerViewKey } from '../taskManagerViewMeta';

type UseTaskManagerViewStateOptions = {
  restoreState?: AIAssistantTaskManagerSourceState | null;
  onRestoreStateApplied?: () => void;
};

export function useTaskManagerViewState({
  restoreState,
  onRestoreStateApplied,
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
  const [showCompleted, setShowCompleted] = useState(false);
  const [kanbanGroupBy, setKanbanGroupBy] = useState<'status' | 'scene'>('status');
  const [logicalDate, setLogicalDate] = useState(() => restoreState?.activeDate ?? dayjs().format('YYYY-MM-DD'));

  useEffect(() => {
    if (!restoreState) {
      return;
    }

    setActiveTab(normalizeTaskManagerVisibleView(restoreState.activeView));
    setLogicalDate(restoreState.activeDate);
    onRestoreStateApplied?.();
  }, [onRestoreStateApplied, restoreState]);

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
    enabledFilterCount,
  };
}
