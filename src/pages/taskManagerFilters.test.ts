import { describe, expect, it, vi } from 'vitest';
import type { Task } from '../types';
import { countTaskManagerScopes, filterTaskManagerTasks, matchesTaskTimeScope } from './taskManagerFilters';

function makeTask(partial: Partial<Task> = {}): Task {
  return {
    id: partial.id || 'task-1',
    title: partial.title || 'Task',
    status: 'todo',
    isDailyPlan: false,
    timeSpent: 0,
    createdAt: '2026-03-01T00:00:00.000Z',
    updatedAt: '2026-03-01T00:00:00.000Z',
    ...partial,
  } as Task;
}

function makeProject(partial: Partial<Task> = {}): Task {
  return makeTask({
    dateMode: 'progress',
    startDate: '2026-03-10',
    progressConfig: {
      type: 'count',
      total: 10,
      unit: '次',
      currentCount: 2,
    },
    projectMeta: {
      kind: 'continuous',
      status: 'in_progress',
      manualStatus: null,
    },
    ...partial,
  });
}

describe('filterTaskManagerTasks', () => {
  it('applies showCompleted consistently to both regular tasks and completed projects (T06-04)', () => {
    const regularCompleted = makeTask({
      id: 'regular-completed',
      title: 'Regular Completed',
      status: 'completed',
      startDate: '2026-03-12',
    });
    const projectPaused = makeProject({
      id: 'project-paused',
      title: 'Project Paused',
      projectMeta: {
        kind: 'stage',
        status: 'paused',
        manualStatus: 'paused',
      },
      endDate: '2026-03-20',
    });
    const projectCompleted = makeProject({
      id: 'project-completed',
      title: 'Project Completed',
      status: 'completed',
      progressConfig: {
        type: 'count',
        total: 10,
        unit: '次',
        currentCount: 10,
      },
      projectMeta: {
        kind: 'continuous',
        status: 'completed',
        manualStatus: null,
        completedAt: '2026-03-12',
        completionSource: 'manual',
      },
    });

    expect(
      filterTaskManagerTasks([regularCompleted, projectPaused, projectCompleted], {
        activeTab: 'table',
        kanbanGroupBy: 'status',
        showCompleted: false,
        currentDate: '2026-03-12',
      }).map((task) => task.id),
    ).toEqual(['project-paused']);

    expect(
      filterTaskManagerTasks([regularCompleted, projectPaused, projectCompleted], {
        activeTab: 'gantt',
        kanbanGroupBy: 'status',
        showCompleted: false,
        currentDate: '2026-03-12',
      }).map((task) => task.id),
    ).toEqual(['project-paused']);

    expect(
      filterTaskManagerTasks([regularCompleted, projectPaused, projectCompleted], {
        activeTab: 'quadrant',
        kanbanGroupBy: 'status',
        showCompleted: false,
        currentDate: '2026-03-12',
      }).map((task) => task.id),
    ).toEqual(['project-paused']);

    expect(
      filterTaskManagerTasks([regularCompleted, projectPaused, projectCompleted], {
        activeTab: 'kanban',
        kanbanGroupBy: 'scene',
        showCompleted: false,
        currentDate: '2026-03-12',
      }).map((task) => task.id),
    ).toEqual(['project-paused']);

    expect(
      filterTaskManagerTasks([regularCompleted, projectPaused, projectCompleted], {
        activeTab: 'table',
        kanbanGroupBy: 'status',
        showCompleted: true,
        currentDate: '2026-03-12',
      }).map((task) => task.id),
    ).toEqual(['regular-completed', 'project-paused', 'project-completed']);

    expect(
      filterTaskManagerTasks([regularCompleted, projectPaused, projectCompleted], {
        activeTab: 'table',
        kanbanGroupBy: 'status',
        showCompleted: false,
        projectStatusFilter: 'paused',
        currentDate: '2026-03-12',
      }).map((task) => task.id),
    ).toEqual(['project-paused']);

    const countsHidden = countTaskManagerScopes([regularCompleted, projectPaused, projectCompleted], {
      activeTab: 'table',
      kanbanGroupBy: 'status',
      showCompleted: false,
      currentDate: '2026-03-12',
    });
    expect(countsHidden.timeScopes.all).toBe(1);
    expect(countsHidden.timeScopes.today).toBe(1);

    const countsShown = countTaskManagerScopes([regularCompleted, projectPaused, projectCompleted], {
      activeTab: 'table',
      kanbanGroupBy: 'status',
      showCompleted: true,
      currentDate: '2026-03-12',
    });
    expect(countsShown.timeScopes.all).toBe(3);
  });

  it('supports object type and project kind filters, and progress tab only keeps projects', () => {
    const regularTask = makeTask({
      id: 'regular-task',
      title: 'Regular Task',
      startDate: '2026-03-12',
    });
    const stageProject = makeProject({
      id: 'stage-project',
      title: 'Stage Project',
      endDate: '2026-03-20',
      projectMeta: {
        kind: 'stage',
        status: 'in_progress',
        manualStatus: null,
      },
    });
    const continuousProject = makeProject({
      id: 'continuous-project',
      title: 'Continuous Project',
    });

    expect(
      filterTaskManagerTasks([regularTask, stageProject, continuousProject], {
        activeTab: 'table',
        kanbanGroupBy: 'status',
        objectTypeFilter: 'project',
        projectKindFilter: 'continuous',
        showCompleted: true,
        currentDate: '2026-03-12',
      }).map((task) => task.id),
    ).toEqual(['continuous-project']);

    expect(
      filterTaskManagerTasks([regularTask, stageProject, continuousProject], {
        activeTab: 'progress',
        kanbanGroupBy: 'status',
        objectTypeFilter: 'all',
        showCompleted: true,
        currentDate: '2026-03-12',
      }).map((task) => task.id),
    ).toEqual(['stage-project', 'continuous-project']);
  });

  it('filters by timeScopeFilter (today, tomorrow, week, overdue, unscheduled) and computes accurate scope counts', () => {
    const overdueTask = makeTask({
      id: 'overdue-1',
      title: 'Overdue Task',
      status: 'todo',
      scene: 'study',
      planDate: '2026-03-11',
    });
    const completedPastTask = makeTask({
      id: 'completed-past',
      title: 'Completed Past Task',
      status: 'completed',
      scene: 'study',
      planDate: '2026-03-11',
    });
    const todayTask = makeTask({
      id: 'today-1',
      title: 'Today Task',
      status: 'todo',
      scene: 'life',
      planDate: '2026-03-12',
    });
    const tomorrowTask = makeTask({
      id: 'tomorrow-1',
      title: 'Tomorrow Task',
      status: 'todo',
      scene: 'internship',
      planDate: '2026-03-13',
    });
    const rangeSpanningTask = makeTask({
      id: 'range-span',
      title: 'Multi-day Range Task',
      status: 'todo',
      scene: 'study',
      dateMode: 'range',
      startDate: '2026-03-12',
      endDate: '2026-03-16',
    });
    const laterInWeekTask = makeTask({
      id: 'week-later',
      title: 'Day 6 Task',
      status: 'todo',
      scene: 'club',
      startDate: '2026-03-18',
    });
    const nextMonthTask = makeTask({
      id: 'future-far',
      title: 'Next Month Task',
      status: 'todo',
      scene: 'finance',
      startDate: '2026-04-05',
    });
    const unscheduledTask = makeTask({
      id: 'unscheduled-1',
      title: 'Someday Idea',
      status: 'todo',
      scene: 'self_growth',
      quadrant: 'someday',
    });

    const pool = [
      overdueTask,
      completedPastTask,
      todayTask,
      tomorrowTask,
      rangeSpanningTask,
      laterInWeekTask,
      nextMonthTask,
      unscheduledTask,
    ];

    const baseOpts = {
      activeTab: 'table' as const,
      kanbanGroupBy: 'status' as const,
      showCompleted: false,
      currentDate: '2026-03-12',
    };

    expect(
      filterTaskManagerTasks(pool, { ...baseOpts, timeScopeFilter: 'today' }).map((t) => t.id),
    ).toEqual(['today-1', 'range-span']);

    expect(
      filterTaskManagerTasks(pool, { ...baseOpts, timeScopeFilter: 'tomorrow' }).map((t) => t.id),
    ).toEqual(['tomorrow-1', 'range-span']);

    expect(
      filterTaskManagerTasks(pool, { ...baseOpts, timeScopeFilter: 'week' }).map((t) => t.id),
    ).toEqual(['today-1', 'tomorrow-1', 'range-span', 'week-later']);

    expect(
      filterTaskManagerTasks(pool, { ...baseOpts, timeScopeFilter: 'overdue', showCompleted: true }).map((t) => t.id),
    ).toEqual(['overdue-1']);

    expect(
      filterTaskManagerTasks(pool, { ...baseOpts, timeScopeFilter: 'unscheduled' }).map((t) => t.id),
    ).toEqual(['unscheduled-1']);

    const counts = countTaskManagerScopes(pool, baseOpts);
    expect(counts.timeScopes).toEqual({
      all: 7,
      today: 2,
      tomorrow: 2,
      week: 4,
      overdue: 1,
      unscheduled: 1,
    });
    expect(counts.scenes).toEqual({
      life: 1,
      study: 2,
      internship: 1,
      club: 1,
      self_growth: 1,
      finance: 1,
    });
  });

  it('supports recurring templates, stage/continuous projects, and dayStartHour logical today in time scopes (TM-02)', () => {
    const dailyRecurring = makeTask({
      id: 'rec-daily',
      title: '每日打卡',
      dateMode: 'recurring',
      startDate: '2026-03-01',
      recurringRule: { frequency: 'daily', interval: 1 },
    });
    const pastEndedRecurring = makeTask({
      id: 'rec-ended',
      title: '已结束重复规则',
      dateMode: 'recurring',
      startDate: '2026-03-01',
      recurringRule: { frequency: 'daily', interval: 1, until: '2026-03-10' },
    });
    const stageActiveProject = makeProject({
      id: 'proj-stage-active',
      title: '进行中阶段项目',
      startDate: '2026-03-10',
      endDate: '2026-03-20',
      projectMeta: { kind: 'stage', status: 'in_progress', manualStatus: null },
    });
    const stageOverdueProject = makeProject({
      id: 'proj-stage-overdue',
      title: '逾期阶段项目',
      startDate: '2026-03-01',
      endDate: '2026-03-10',
      projectMeta: { kind: 'stage', status: 'in_progress', manualStatus: null },
    });
    const continuousProject = makeProject({
      id: 'proj-continuous',
      title: '持续型项目',
      startDate: '2026-03-01',
      projectMeta: { kind: 'continuous', status: 'in_progress', manualStatus: null },
    });

    expect(matchesTaskTimeScope(dailyRecurring, 'today', '2026-03-12')).toBe(true);
    expect(matchesTaskTimeScope(dailyRecurring, 'tomorrow', '2026-03-12')).toBe(true);
    expect(matchesTaskTimeScope(dailyRecurring, 'week', '2026-03-12')).toBe(true);
    expect(matchesTaskTimeScope(dailyRecurring, 'overdue', '2026-03-12')).toBe(false);
    expect(matchesTaskTimeScope(pastEndedRecurring, 'overdue', '2026-03-12')).toBe(false);

    expect(matchesTaskTimeScope(stageActiveProject, 'today', '2026-03-12')).toBe(true);
    expect(matchesTaskTimeScope(stageActiveProject, 'tomorrow', '2026-03-12')).toBe(true);
    expect(matchesTaskTimeScope(stageActiveProject, 'week', '2026-03-12')).toBe(true);
    expect(matchesTaskTimeScope(stageActiveProject, 'overdue', '2026-03-12')).toBe(false);

    expect(matchesTaskTimeScope(stageOverdueProject, 'overdue', '2026-03-12')).toBe(true);
    expect(matchesTaskTimeScope(continuousProject, 'overdue', '2026-03-12')).toBe(false);

    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date(2026, 2, 12, 2, 0, 0));
      const march11Task = makeTask({ id: 'm11', planDate: '2026-03-11', startDate: '2026-03-11' });
      expect(matchesTaskTimeScope(march11Task, 'today', undefined, 4)).toBe(true);
      expect(matchesTaskTimeScope(march11Task, 'overdue', undefined, 4)).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('follows showCompleted toggle in quadrant view (TM-12)', () => {
    const todoTask = makeTask({ id: 'q-todo', status: 'todo', quadrant: 'q1' });
    const doneTask = makeTask({ id: 'q-done', status: 'completed', quadrant: 'q1' });

    expect(
      filterTaskManagerTasks([todoTask, doneTask], {
        activeTab: 'quadrant',
        kanbanGroupBy: 'status',
        showCompleted: false,
        currentDate: '2026-03-12',
      }).map((task) => task.id),
    ).toEqual(['q-todo']);

    expect(
      filterTaskManagerTasks([todoTask, doneTask], {
        activeTab: 'quadrant',
        kanbanGroupBy: 'status',
        showCompleted: true,
        currentDate: '2026-03-12',
      }).map((task) => task.id),
    ).toEqual(['q-todo', 'q-done']);
  });

  it('respects taskOccurrences for skipped, rescheduled-away, rescheduled-in, and startOfWeek (TASK-05)', () => {
    const daily = makeTask({
      id: 'rec-daily',
      title: '每日例会',
      dateMode: 'recurring',
      startDate: '2026-05-01',
      recurringRule: { frequency: 'daily', interval: 1 },
    });

    // 今天(05-10)被跳过 -> today=false, tomorrow=true, week=true
    const skippedToday = [
      {
        id: 'rec-daily:2026-05-10',
        taskId: 'rec-daily',
        occurrenceDate: '2026-05-10',
        statusOverride: 'skipped' as const,
        createdAt: '2026-05-10T00:00:00.000Z',
        updatedAt: '2026-05-10T00:00:00.000Z',
      },
    ];
    expect(matchesTaskTimeScope(daily, 'today', '2026-05-10', 0, skippedToday)).toBe(false);
    expect(matchesTaskTimeScope(daily, 'tomorrow', '2026-05-10', 0, skippedToday)).toBe(true);
    expect(matchesTaskTimeScope(daily, 'week', '2026-05-10', 0, skippedToday)).toBe(true);

    // 昨日(05-09)改期到今天(05-10)，且今天本身是单次每周任务未命中 -> 仍应出现在 today
    const weeklyMon = makeTask({
      id: 'rec-mon',
      title: '周一例会',
      dateMode: 'recurring',
      startDate: '2026-05-04',
      recurringRule: { frequency: 'weekly', interval: 1, byDay: [1] },
    });
    const movedToWed = [
      {
        id: 'rec-mon:2026-05-04',
        taskId: 'rec-mon',
        occurrenceDate: '2026-05-04',
        effectiveDate: '2026-05-06',
        createdAt: '2026-05-04T00:00:00.000Z',
        updatedAt: '2026-05-04T00:00:00.000Z',
      },
    ];
    expect(matchesTaskTimeScope(weeklyMon, 'today', '2026-05-04', 0, movedToWed)).toBe(false);
    expect(matchesTaskTimeScope(weeklyMon, 'today', '2026-05-06', 0, movedToWed)).toBe(true);

    const counts = countTaskManagerScopes([weeklyMon], {
      activeTab: 'table',
      kanbanGroupBy: 'status',
      showCompleted: false,
      currentDate: '2026-05-06',
      taskOccurrences: movedToWed,
    });
    expect(counts.timeScopes.today).toBe(1);
    expect(counts.timeScopes.tomorrow).toBe(0);

    // 隔周周日：startOfWeek=0 时 05-03(周日) 和 05-10(下周周日) 相隔 1 周，不命中
    const biweeklySun = makeTask({
      id: 'rec-biweekly',
      title: '隔周检查',
      dateMode: 'recurring',
      startDate: '2026-05-03',
      recurringRule: { frequency: 'weekly', interval: 2, byDay: [0] },
    });
    expect(matchesTaskTimeScope(biweeklySun, 'today', '2026-05-10', 0, [], 0)).toBe(false);
    expect(matchesTaskTimeScope(biweeklySun, 'today', '2026-05-17', 0, [], 0)).toBe(true);
  });

  it('splits objectTypeFilter into task, project, and recurring consistently (A-11)', () => {
    const regularTask = makeTask({ id: 'reg-1', title: '常规任务', startDate: '2026-05-10' });
    const projectTask = makeProject({ id: 'proj-1', title: '进度项目', startDate: '2026-05-10' });
    const recurringTemplate = makeTask({
      id: 'rec-tpl',
      title: '重复模板',
      dateMode: 'recurring',
      startDate: '2026-05-10',
      recurringRule: { frequency: 'daily', interval: 1 },
    });
    const recurringOccurrence = makeTask({
      id: 'rec-tpl:2026-05-10',
      title: '重复实例',
      dateMode: 'single',
      startDate: '2026-05-10',
      planDate: '2026-05-10',
      occurrenceMeta: {
        taskId: 'rec-tpl',
        occurrenceDate: '2026-05-10',
        effectiveDate: '2026-05-10',
        source: 'resolved-recurring-occurrence',
      },
    });
    const all = [regularTask, projectTask, recurringTemplate, recurringOccurrence];
    const base = {
      activeTab: 'table' as const,
      kanbanGroupBy: 'status' as const,
      showCompleted: false,
      currentDate: '2026-05-10',
    };

    expect(filterTaskManagerTasks(all, { ...base, objectTypeFilter: 'task' }).map((t) => t.id)).toEqual(['reg-1']);
    expect(filterTaskManagerTasks(all, { ...base, objectTypeFilter: 'project' }).map((t) => t.id)).toEqual(['proj-1']);
    expect(filterTaskManagerTasks(all, { ...base, objectTypeFilter: 'recurring' }).map((t) => t.id)).toEqual([
      'rec-tpl',
      'rec-tpl:2026-05-10',
    ]);
  });

  it('TM-17, TM-41 & TM-42: counts rescheduled overdue occurrences, ignores stale single endDate, matches endDate-only single tasks, and excludes paused continuous projects', () => {
    const recTpl = makeTask({
      id: 'rec-overdue',
      title: '逾期重复',
      dateMode: 'recurring',
      startDate: '2026-05-01',
      recurringRule: { frequency: 'daily', interval: 1 },
    });
    const rescheduledOverdue = [
      {
        id: 'rec-overdue:2026-05-05',
        taskId: 'rec-overdue',
        occurrenceDate: '2026-05-05',
        effectiveDate: '2026-05-08',
        createdAt: '2026-05-05T00:00:00.000Z',
        updatedAt: '2026-05-05T00:00:00.000Z',
      },
    ];
    const singleWithStaleEnd = makeTask({
      id: 'single-stale',
      dateMode: 'single',
      startDate: '2026-05-08',
      planDate: '2026-05-08',
      endDate: '2026-05-15',
    });
    const endDateOnlySingle = makeTask({
      id: 'single-end-only',
      endDate: '2026-05-10',
    });
    const pausedContinuous = makeProject({
      id: 'cont-paused',
      startDate: '2026-05-01',
      projectMeta: { kind: 'continuous', status: 'paused', manualStatus: 'paused' },
    });
    const notStartedContinuous = makeProject({
      id: 'cont-not-started',
      startDate: '2026-05-01',
      projectMeta: { kind: 'continuous', status: 'not_started', manualStatus: 'not_started' },
    });

    const counts = countTaskManagerScopes(
      [recTpl, singleWithStaleEnd, endDateOnlySingle, pausedContinuous, notStartedContinuous],
      {
        activeTab: 'table',
        kanbanGroupBy: 'status',
        showCompleted: false,
        currentDate: '2026-05-10',
        taskOccurrences: rescheduledOverdue,
      },
    );
    expect(counts.timeScopes.overdue).toBe(2); // single-stale + rec-overdue:2026-05-05
    expect(counts.timeScopes.today).toBe(2); // rec-overdue + single-end-only
    expect(matchesTaskTimeScope(singleWithStaleEnd, 'today', '2026-05-10')).toBe(false);
    expect(matchesTaskTimeScope(endDateOnlySingle, 'today', '2026-05-10')).toBe(true);
    expect(matchesTaskTimeScope(endDateOnlySingle, 'tomorrow', '2026-05-09')).toBe(true);
    expect(matchesTaskTimeScope(pausedContinuous, 'today', '2026-05-10')).toBe(false);
    expect(matchesTaskTimeScope(pausedContinuous, 'week', '2026-05-10')).toBe(false);
    expect(matchesTaskTimeScope(notStartedContinuous, 'today', '2026-05-10')).toBe(false);
    expect(matchesTaskTimeScope(notStartedContinuous, 'tomorrow', '2026-05-10')).toBe(false);
  });

  it('classifies tasks with only malformed calendar dates as unscheduled while respecting valid fallback dates', () => {
    const malformedOnly = makeTask({
      id: 'bad-date-only',
      startDate: '2026-02-31',
      planDate: 'not-a-date',
      endDate: 'invalid',
    });
    const malformedStartValidPlan = makeTask({
      id: 'bad-start-valid-plan',
      dateMode: 'single',
      startDate: 'invalid-date',
      planDate: '2026-05-10',
    });

    expect(matchesTaskTimeScope(malformedOnly, 'unscheduled', '2026-05-10')).toBe(true);
    expect(matchesTaskTimeScope(malformedOnly, 'today', '2026-05-10')).toBe(false);
    expect(matchesTaskTimeScope(malformedStartValidPlan, 'unscheduled', '2026-05-10')).toBe(false);
    expect(matchesTaskTimeScope(malformedStartValidPlan, 'today', '2026-05-10')).toBe(true);

    const malformedOccurrence = makeTask({
      id: 'rec-bad-occ:2026-05-10',
      dateMode: 'single',
      startDate: '2026-02-31',
      planDate: 'not-a-date',
      occurrenceMeta: {
        taskId: 'rec-bad-occ',
        occurrenceDate: '2026-02-30',
        effectiveDate: '2026-02-31',
        source: 'resolved-recurring-occurrence',
      },
    });
    expect(matchesTaskTimeScope(malformedOccurrence, 'unscheduled', '2026-05-10')).toBe(true);
    expect(matchesTaskTimeScope(malformedOccurrence, 'today', '2026-05-10')).toBe(false);
    expect(matchesTaskTimeScope(malformedOccurrence, 'week', '2026-05-10')).toBe(false);
    expect(matchesTaskTimeScope(malformedOccurrence, 'overdue', '2026-05-10')).toBe(false);

    const malformedRange = makeTask({
      id: 'range-bad',
      dateMode: 'range',
      startDate: '2026-02-31',
      endDate: '2026-02-31',
      planDate: '0000-bad',
    });
    expect(matchesTaskTimeScope(malformedRange, 'unscheduled', '2026-05-10')).toBe(true);
    expect(matchesTaskTimeScope(malformedRange, 'overdue', '2026-05-10')).toBe(false);
  });
});
