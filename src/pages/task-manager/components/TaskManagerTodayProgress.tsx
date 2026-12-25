import React, { useMemo } from 'react';
import type { DBData, Task } from '../../../types';
import { getProjectStatus, isProjectTask } from '../../../services/projectRules';
import { resolveTasksForDate } from '../../../services/recurringTasks';
import { homeV1Assets } from '../../../assets/home-v1/homeV1AssetManifest';
import { matchesTaskTimeScope } from '../../taskManagerFilters';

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
      (task) =>
        (task.dateMode !== 'recurring' || Boolean(task.occurrenceMeta))
        && matchesTaskTimeScope(task, 'today', logicalDate, dayStartHour, taskOccurrences, startOfWeek),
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
  const percent = total > 0 ? Math.min(100, Math.round((completed / total) * 100)) : 0;
  const progressTitle = recurringTodayCount > 0
    ? `今日日程 ${completed}/${total}（含 ${recurringTodayCount} 条今日重复日程；「全部任务」按规则条目统计）`
    : `今日日程 ${completed}/${total}`;

  return (
    <aside
      className="task-manager-today-progress"
      data-testid="task-manager-today-progress"
      data-material="paper"
      aria-label={`今日任务进度 ${completed}/${total}`}
      title={progressTitle}
    >
      <img src={homeV1Assets.metricTasks} alt="" aria-hidden="true" draggable={false} />
      <div className="task-manager-today-progress__copy">
        <span>今日任务进度</span>
        <div className="task-manager-today-progress__bar" aria-hidden="true">
          <i style={{ width: `${percent}%` }} />
        </div>
      </div>
      <div className="task-manager-today-progress__count">
        <strong>{completed}</strong>
        <span>/{total}</span>
      </div>
    </aside>
  );
};

export default TaskManagerTodayProgress;
