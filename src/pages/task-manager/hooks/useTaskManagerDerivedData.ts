import { useCallback, useMemo } from 'react';
import dayjs from 'dayjs';
import type { DBData, Task } from '../../../types';
import { getProjectStatus, isProjectTask } from '../../../services/projectRules';
import { resolveTasksForDateRange } from '../../../services/recurringTasks';
import { buildTaskManagerAIContextSummary } from '../../../shared/ai/entryContextSummary';
import { countTaskManagerScopes, filterTaskManagerTasks } from '../../taskManagerFilters';
import { TASK_MANAGER_VIEW_LABELS, type TaskManagerViewKey } from '../taskManagerViewMeta';
import type { useTaskManagerViewState } from './useTaskManagerViewState';

type TaskManagerViewState = ReturnType<typeof useTaskManagerViewState>;

type UseTaskManagerDerivedDataOptions = {
  tasks: Task[];
  taskOccurrences: NonNullable<DBData['taskOccurrences']>;
  viewState: TaskManagerViewState;
  dayStartHour?: number;
};

export function useTaskManagerDerivedData({
  tasks,
  taskOccurrences,
  viewState,
  dayStartHour,
}: UseTaskManagerDerivedDataOptions) {
  const filteredTasks = useMemo(() => (
    filterTaskManagerTasks(tasks, {
      activeTab: viewState.activeTab,
      kanbanGroupBy: viewState.kanbanGroupBy,
      showCompleted: viewState.showCompleted,
      currentDate: viewState.logicalDate,
      dayStartHour,
      timeScopeFilter: viewState.timeScopeFilter,
      objectTypeFilter: viewState.objectTypeFilter,
      projectKindFilter: viewState.projectKindFilter,
      projectStatusFilter: viewState.projectStatusFilter,
      regularStatusFilter: viewState.regularStatusFilter,
      sceneFilter: viewState.sceneFilter,
      quadrantFilter: viewState.quadrantFilter,
    })
  ), [
    tasks,
    dayStartHour,
    viewState.activeTab,
    viewState.kanbanGroupBy,
    viewState.showCompleted,
    viewState.logicalDate,
    viewState.timeScopeFilter,
    viewState.objectTypeFilter,
    viewState.projectKindFilter,
    viewState.projectStatusFilter,
    viewState.regularStatusFilter,
    viewState.sceneFilter,
    viewState.quadrantFilter,
  ]);

  const scopeCounts = useMemo(() => (
    countTaskManagerScopes(tasks, {
      activeTab: viewState.activeTab,
      kanbanGroupBy: viewState.kanbanGroupBy,
      showCompleted: viewState.showCompleted,
      currentDate: viewState.logicalDate,
      dayStartHour,
      objectTypeFilter: viewState.objectTypeFilter,
      projectKindFilter: viewState.projectKindFilter,
      projectStatusFilter: viewState.projectStatusFilter,
      regularStatusFilter: viewState.regularStatusFilter,
      quadrantFilter: viewState.quadrantFilter,
    })
  ), [
    tasks,
    dayStartHour,
    viewState.activeTab,
    viewState.kanbanGroupBy,
    viewState.showCompleted,
    viewState.logicalDate,
    viewState.objectTypeFilter,
    viewState.projectKindFilter,
    viewState.projectStatusFilter,
    viewState.regularStatusFilter,
    viewState.quadrantFilter,
  ]);

  const activeTasks = useMemo(() => tasks.filter((task) => !task.deletedAt), [tasks]);
  const hasProjectTasks = useMemo(() => activeTasks.some(isProjectTask), [activeTasks]);

  const isTaskOpenForAI = useCallback((task: Task) => {
    if (isProjectTask(task)) {
      return getProjectStatus(task) !== 'completed';
    }
    return task.status !== 'completed';
  }, []);

  const taskManagerAIContextSummary = useMemo(() => {
    const visibleOpenTasks = filteredTasks.filter(isTaskOpenForAI);
    const openTaskCount = activeTasks.filter(isTaskOpenForAI).length;
    const overdueTaskCount = activeTasks.filter((task) => {
      const taskDate = task.planDate ?? task.startDate;
      return Boolean(taskDate && taskDate < viewState.logicalDate && isTaskOpenForAI(task));
    }).length;
    const studyTasks = activeTasks.filter((task) => task.scene === 'study' && isTaskOpenForAI(task));
    const upcomingAcademicDeadlines = studyTasks
      .filter((task) => {
        const taskDate = task.planDate ?? task.startDate;
        return Boolean(taskDate && taskDate >= viewState.logicalDate);
      })
      .sort((a, b) => (a.planDate ?? a.startDate ?? '').localeCompare(b.planDate ?? b.startDate ?? ''))
      .slice(0, 3)
      .map((task) => `${task.title}（${task.planDate ?? task.startDate}）`);

    return buildTaskManagerAIContextSummary({
      activeViewLabel: TASK_MANAGER_VIEW_LABELS[viewState.activeTab as TaskManagerViewKey],
      visibleTaskCount: filteredTasks.length,
      openTaskCount,
      overdueTaskCount,
      studyTaskCount: studyTasks.length,
      upcomingAcademicDeadlines,
      highlightedTaskTitles: visibleOpenTasks.slice(0, 5).map((task) => task.title),
    });
  }, [activeTasks, filteredTasks, isTaskOpenForAI, viewState.activeTab, viewState.logicalDate]);

  const calendarViewTasks = useMemo(() => {
    const singleAndRangeTasks = filteredTasks.filter((task) => {
      if (task.dateMode === 'recurring') {
        return false;
      }
      return Boolean(task.startDate || task.planDate || task.endDate);
    });

    const anchorPanelDate = dayjs(viewState.calendarPanelDate || viewState.logicalDate);
    const resolvedPanelDate = anchorPanelDate.isValid() ? anchorPanelDate : dayjs();
    const panelMode = viewState.calendarPanelMode ?? 'month';
    const rangeStart = (
      panelMode === 'year'
        ? resolvedPanelDate.startOf('year')
        : resolvedPanelDate.startOf('month').subtract(1, 'month').startOf('month')
    ).format('YYYY-MM-DD');
    const rangeEnd = (
      panelMode === 'year'
        ? resolvedPanelDate.endOf('year')
        : resolvedPanelDate.endOf('month').add(1, 'month').endOf('month')
    ).format('YYYY-MM-DD');

    const recurringOccurrences = resolveTasksForDateRange(
      {
        tasks: filteredTasks,
        taskOccurrences,
      },
      {
        startDate: rangeStart,
        endDate: rangeEnd,
      },
    );

    return [...singleAndRangeTasks, ...recurringOccurrences];
  }, [filteredTasks, taskOccurrences, viewState.calendarPanelDate, viewState.calendarPanelMode, viewState.logicalDate]);

  return {
    filteredTasks,
    scopeCounts,
    activeTasks,
    hasProjectTasks,
    calendarViewTasks,
    taskManagerAIContextSummary,
  };
}
