import { useCallback, useMemo } from 'react';
import dayjs from 'dayjs';
import type { DBData, Task } from '../../../types';
import { getProjectEffectiveRange, getProjectKind, getProjectStatus, isProjectTask } from '../../../services/projectRules';
import { resolveTasksForDate, resolveTasksForDateRange } from '../../../services/recurringTasks';
import { buildTaskManagerAIContextSummary } from '../../../shared/ai/entryContextSummary';
import { countTaskManagerScopes, filterTaskManagerTasks, matchesTaskTimeScope } from '../../taskManagerFilters';
import { TASK_MANAGER_VIEW_LABELS, type TaskManagerViewKey } from '../taskManagerViewMeta';
import type { useTaskManagerViewState } from './useTaskManagerViewState';

type TaskManagerViewState = ReturnType<typeof useTaskManagerViewState>;

type UseTaskManagerDerivedDataOptions = {
  tasks: Task[];
  taskOccurrences: NonNullable<DBData['taskOccurrences']>;
  viewState: TaskManagerViewState;
  dayStartHour?: number;
  startOfWeek?: 0 | 1;
};

export function useTaskManagerDerivedData({
  tasks,
  taskOccurrences,
  viewState,
  dayStartHour,
  startOfWeek,
}: UseTaskManagerDerivedDataOptions) {
  const activeTasks = useMemo(() => tasks.filter((task) => !task.deletedAt), [tasks]);
  const recurringTemplates = useMemo(
    () => activeTasks.filter((task) => task.dateMode === 'recurring' && !task.occurrenceMeta),
    [activeTasks],
  );
  const filterOptions = useMemo(() => ({
    activeTab: viewState.activeTab,
    kanbanGroupBy: viewState.kanbanGroupBy,
    showCompleted: viewState.showCompleted,
    currentDate: viewState.logicalDate,
    dayStartHour,
    taskOccurrences,
    startOfWeek,
    timeScopeFilter: viewState.timeScopeFilter,
    objectTypeFilter: viewState.objectTypeFilter,
    projectKindFilter: viewState.projectKindFilter,
    projectStatusFilter: viewState.projectStatusFilter,
    regularStatusFilter: viewState.regularStatusFilter,
    sceneFilter: viewState.sceneFilter,
    quadrantFilter: viewState.quadrantFilter,
  }), [
    dayStartHour,
    startOfWeek,
    taskOccurrences,
    viewState.activeTab,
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

  const rawFilteredTasks = useMemo(
    () => filterTaskManagerTasks(tasks, filterOptions),
    [filterOptions, tasks],
  );

  const isDayScopedListOrBoard = (
    (
      viewState.timeScopeFilter === 'today'
      || viewState.timeScopeFilter === 'tomorrow'
      || viewState.timeScopeFilter === 'week'
    )
    && viewState.activeTab !== 'calendar'
    && viewState.activeTab !== 'gantt'
    && viewState.activeTab !== 'progress'
  );

  const filteredTasks = useMemo(() => {
    const sortByPlanDate = (list: Task[]) => {
      const dir = (viewState.dateSortDirection ?? 'ascend') === 'descend' ? -1 : 1;
      return [...list].sort((a, b) => {
        const dateA = a.occurrenceMeta?.effectiveDate || a.occurrenceMeta?.occurrenceDate || a.startDate || a.planDate || '';
        const dateB = b.occurrenceMeta?.effectiveDate || b.occurrenceMeta?.occurrenceDate || b.startDate || b.planDate || '';
        if (!dateA && !dateB) {
          return (a.startTime || '99:99').localeCompare(b.startTime || '99:99') || a.id.localeCompare(b.id);
        }
        if (!dateA) return 1;
        if (!dateB) return -1;
        const dateCmp = dateA.localeCompare(dateB) * dir;
        if (dateCmp !== 0) return dateCmp;
        return (a.startTime || '99:99').localeCompare(b.startTime || '99:99') || a.id.localeCompare(b.id);
      });
    };

    if (
      !isDayScopedListOrBoard
      || recurringTemplates.length === 0
      || viewState.objectTypeFilter === 'project'
      || viewState.objectTypeFilter === 'task'
    ) {
      return sortByPlanDate(rawFilteredTasks);
    }

    const resolvedOccurrences = viewState.timeScopeFilter === 'week'
      ? resolveTasksForDateRange(
          { tasks: recurringTemplates, taskOccurrences },
          {
            startDate: viewState.logicalDate,
            endDate: dayjs(viewState.logicalDate).add(6, 'day').format('YYYY-MM-DD'),
            startOfWeek,
          },
        )
      : resolveTasksForDate(
          { tasks: recurringTemplates, taskOccurrences },
          viewState.timeScopeFilter === 'today'
            ? viewState.logicalDate
            : dayjs(viewState.logicalDate).add(1, 'day').format('YYYY-MM-DD'),
          { startOfWeek },
        );
    const filteredOccurrences = filterTaskManagerTasks(resolvedOccurrences, filterOptions);
    const nonRecurring = rawFilteredTasks.filter(
      (task) => task.dateMode !== 'recurring' || Boolean(task.occurrenceMeta),
    );
    return sortByPlanDate([...nonRecurring, ...filteredOccurrences]);
  }, [
    filterOptions,
    isDayScopedListOrBoard,
    rawFilteredTasks,
    recurringTemplates,
    startOfWeek,
    taskOccurrences,
    viewState.dateSortDirection,
    viewState.logicalDate,
    viewState.objectTypeFilter,
    viewState.timeScopeFilter,
  ]);

  const scopeCounts = useMemo(() => {
    const baseCounts = countTaskManagerScopes(tasks, {
      activeTab: viewState.activeTab,
      kanbanGroupBy: viewState.kanbanGroupBy,
      showCompleted: viewState.showCompleted,
      currentDate: viewState.logicalDate,
      dayStartHour,
      taskOccurrences,
      startOfWeek,
      objectTypeFilter: viewState.objectTypeFilter,
      projectKindFilter: viewState.projectKindFilter,
      projectStatusFilter: viewState.projectStatusFilter,
      regularStatusFilter: viewState.regularStatusFilter,
      quadrantFilter: viewState.quadrantFilter,
    });

    if (
      recurringTemplates.length === 0
      || viewState.objectTypeFilter === 'project'
      || viewState.objectTypeFilter === 'task'
      || viewState.activeTab === 'calendar'
      || viewState.activeTab === 'gantt'
      || viewState.activeTab === 'progress'
    ) {
      return baseCounts;
    }

    const baseNonRecurring = filterTaskManagerTasks(
      activeTasks.filter((task) => task.dateMode !== 'recurring' || Boolean(task.occurrenceMeta)),
      {
        ...filterOptions,
        timeScopeFilter: 'all',
        sceneFilter: null,
      },
    );
    const todayDate = viewState.logicalDate;
    const tomorrowDate = dayjs(viewState.logicalDate).add(1, 'day').format('YYYY-MM-DD');
    const weekEndDate = dayjs(viewState.logicalDate).add(6, 'day').format('YYYY-MM-DD');
    const todayRecurringCount = filterTaskManagerTasks(
      resolveTasksForDate({ tasks: recurringTemplates, taskOccurrences }, todayDate, { startOfWeek }),
      { ...filterOptions, timeScopeFilter: 'today', sceneFilter: null },
    ).length;
    const tomorrowRecurringCount = filterTaskManagerTasks(
      resolveTasksForDate({ tasks: recurringTemplates, taskOccurrences }, tomorrowDate, { startOfWeek }),
      { ...filterOptions, timeScopeFilter: 'tomorrow', sceneFilter: null },
    ).length;
    const weekRecurringCount = filterTaskManagerTasks(
      resolveTasksForDateRange(
        { tasks: recurringTemplates, taskOccurrences },
        { startDate: todayDate, endDate: weekEndDate, startOfWeek },
      ),
      { ...filterOptions, timeScopeFilter: 'week', sceneFilter: null },
    ).length;

    return {
      ...baseCounts,
      timeScopes: {
        ...baseCounts.timeScopes,
        today:
          baseNonRecurring.filter((task) => matchesTaskTimeScope(task, 'today', todayDate, dayStartHour, taskOccurrences, startOfWeek)).length
          + todayRecurringCount,
        tomorrow:
          baseNonRecurring.filter((task) => matchesTaskTimeScope(task, 'tomorrow', todayDate, dayStartHour, taskOccurrences, startOfWeek)).length
          + tomorrowRecurringCount,
        week:
          baseNonRecurring.filter((task) => matchesTaskTimeScope(task, 'week', todayDate, dayStartHour, taskOccurrences, startOfWeek)).length
          + weekRecurringCount,
      },
    };
  }, [
    activeTasks,
    dayStartHour,
    filterOptions,
    recurringTemplates,
    startOfWeek,
    taskOccurrences,
    tasks,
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

  const hasProjectTasks = useMemo(() => activeTasks.some(isProjectTask), [activeTasks]);

  const isTaskOpenForAI = useCallback((task: Task) => {
    if (isProjectTask(task)) {
      return getProjectStatus(task, viewState.logicalDate, dayStartHour) !== 'completed';
    }
    return task.status !== 'completed';
  }, [dayStartHour, viewState.logicalDate]);

  const taskManagerAIContextSummary = useMemo(() => {
    const visibleOpenTasks = filteredTasks.filter(isTaskOpenForAI);
    const openTaskCount = activeTasks.filter(isTaskOpenForAI).length;
    const overdueTaskCount = activeTasks.filter((task) => (
      isTaskOpenForAI(task)
      && matchesTaskTimeScope(task, 'overdue', viewState.logicalDate, dayStartHour, taskOccurrences, startOfWeek)
    )).length;
    const studyTasks = activeTasks.filter((task) => task.scene === 'study' && isTaskOpenForAI(task));
    const resolveStudyDeadline = (task: Task): string | undefined => {
      if (task.dateMode === 'range' || (task.dateMode === 'progress' && getProjectKind(task) === 'stage')) {
        return task.endDate || task.planDate || task.startDate;
      }
      return task.planDate ?? task.startDate;
    };
    const upcomingAcademicDeadlines = studyTasks
      .map((task) => ({ task, deadline: resolveStudyDeadline(task) }))
      .filter((item): item is { task: Task; deadline: string } => (
        Boolean(item.deadline && item.deadline >= viewState.logicalDate)
      ))
      .sort((a, b) => a.deadline.localeCompare(b.deadline))
      .slice(0, 3)
      .map(({ task, deadline }) => `${task.title}（${deadline}）`);

    return buildTaskManagerAIContextSummary({
      activeViewLabel: TASK_MANAGER_VIEW_LABELS[viewState.activeTab as TaskManagerViewKey],
      visibleTaskCount: filteredTasks.length,
      openTaskCount,
      overdueTaskCount,
      studyTaskCount: studyTasks.length,
      upcomingAcademicDeadlines,
      highlightedTaskTitles: visibleOpenTasks.slice(0, 5).map((task) => task.title),
    });
  }, [
    activeTasks,
    dayStartHour,
    filteredTasks,
    isTaskOpenForAI,
    startOfWeek,
    taskOccurrences,
    viewState.activeTab,
    viewState.logicalDate,
  ]);

  const calendarViewTasks = useMemo(() => {
    const singleAndRangeTasks = filteredTasks.filter((task) => {
      if (task.dateMode === 'recurring') {
        return false;
      }
      if (isProjectTask(task)) {
        const range = getProjectEffectiveRange(task, viewState.logicalDate, dayStartHour);
        return Boolean(range.startDate || range.endDate);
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

    const rawRecurringOccurrences = (
      viewState.objectTypeFilter === 'project'
      || viewState.objectTypeFilter === 'task'
    )
      ? []
      : resolveTasksForDateRange(
          {
            tasks: activeTasks,
            taskOccurrences,
          },
          {
            startDate: rangeStart,
            endDate: rangeEnd,
            startOfWeek,
          },
        );

    const recurringOccurrences = filterTaskManagerTasks(rawRecurringOccurrences, {
      activeTab: 'calendar',
      kanbanGroupBy: viewState.kanbanGroupBy,
      showCompleted: viewState.showCompleted,
      currentDate: viewState.logicalDate,
      dayStartHour,
      taskOccurrences,
      startOfWeek,
      timeScopeFilter: viewState.timeScopeFilter,
      objectTypeFilter: viewState.objectTypeFilter,
      projectKindFilter: viewState.projectKindFilter,
      projectStatusFilter: viewState.projectStatusFilter,
      regularStatusFilter: viewState.regularStatusFilter,
      sceneFilter: viewState.sceneFilter,
      quadrantFilter: viewState.quadrantFilter,
    });

    return [...singleAndRangeTasks, ...recurringOccurrences];
  }, [
    activeTasks,
    dayStartHour,
    filteredTasks,
    startOfWeek,
    taskOccurrences,
    viewState.calendarPanelDate,
    viewState.calendarPanelMode,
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

  return {
    filteredTasks,
    scopeCounts,
    activeTasks,
    hasProjectTasks,
    calendarViewTasks,
    taskManagerAIContextSummary,
  };
}
