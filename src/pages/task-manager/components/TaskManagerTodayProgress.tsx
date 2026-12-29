import React, { useMemo } from 'react';
import type { DBData, Task } from '../../../types';
import { getProjectStatus, isProjectTask, shouldShowProjectInDailySummary } from '../../../services/projectRules';
import { resolveTasksForDate } from '../../../services/recurringTasks';
import { matchesTaskTimeScope } from '../../taskManagerFilters';

const RING_CIRCUMFERENCE = 100.53;

type TaskManagerTodayProgressProps = {
  tasks: Task[];
  logicalDate: string;
  dayStartHour?: number;
  taskOccurrences?: NonNullable<DBData['taskOccurrences']>;
  startOfWeek?: 0 | 1;
};

const isTaskComplete = (task: Task, logicalDate: string, dayStartHour?: number) => {
  if (isProjectTask(task)) {
    return getProjectStatus(task, logicalDate, dayStartHour) === 'completed';
  }

  return task.status === 'completed';
};

const TaskManagerTodayProgress: React.FC<TaskManagerTodayProgressProps> = ({
  tasks,
  logicalDate,
  dayStartHour,
  taskOccurrences,
  startOfWeek,
}) => {
  const { completed, total, recurringTodayCount } = useMemo(() => {
    const activeTasks = tasks.filter((task) => !task.deletedAt);
    const regularTodayTasks = activeTasks.filter(
      (task) => {
        if (task.dateMode === 'recurring' && !task.occurrenceMeta) {
          return false;
        }
        if (isProjectTask(task)) {
          return shouldShowProjectInDailySummary(task, logicalDate, dayStartHour);
        }
        return matchesTaskTimeScope(task, 'today', logicalDate, dayStartHour, taskOccurrences, startOfWeek);
      },
    );
    const recurringTemplates = activeTasks.filter(
      (task) => task.dateMode === 'recurring' && !task.occurrenceMeta,
    );
    const recurringTodayTasks = recurringTemplates.length > 0
      ? resolveTasksForDate(
          { tasks: recurringTemplates, taskOccurrences },
          logicalDate,
          { startOfWeek },
        )
      : [];
    const todayTasks = [...regularTodayTasks, ...recurringTodayTasks];
    const resolvedRecurringCount =
      recurringTodayTasks.length
      + regularTodayTasks.filter((task) => Boolean(task.occurrenceMeta)).length;
    return {
      completed: todayTasks.filter((task) => isTaskComplete(task, logicalDate, dayStartHour)).length,
      total: todayTasks.length,
      recurringTodayCount: resolvedRecurringCount,
    };
  }, [dayStartHour, logicalDate, startOfWeek, taskOccurrences, tasks]);
  const ratio = total > 0 ? Math.min(1, Math.max(0, completed / total)) : 0;
  const dashOffset = Number((RING_CIRCUMFERENCE * (1 - ratio)).toFixed(2));
  const progressTitle = recurringTodayCount > 0
    ? `今日日程 ${completed}/${total}（含 ${recurringTodayCount} 条今日重复日程；「全部任务」按规则条目统计）`
    : `今日日程 ${completed}/${total}`;

  return (
    <aside
      className="task-manager-today-progress tm-progress-ring"
      data-testid="task-manager-today-progress"
      data-material="paper"
      aria-label={`今日任务进度 ${completed}/${total}`}
      title={progressTitle}
    >
      <span className="tm-progress-ring__chart" aria-hidden="true">
        <svg viewBox="0 0 40 40" focusable="false">
          <circle className="ring-track" cx="20" cy="20" r="16" />
          <circle
            className="ring-fill"
            cx="20"
            cy="20"
            r="16"
            strokeDasharray={RING_CIRCUMFERENCE}
            strokeDashoffset={dashOffset}
          />
        </svg>
      </span>
      <span className="tm-progress-ring__text">
        <strong className="task-manager-today-progress__count">{completed}/{total}</strong>
        <span>今日任务进度</span>
      </span>
    </aside>
  );
};

export default TaskManagerTodayProgress;
