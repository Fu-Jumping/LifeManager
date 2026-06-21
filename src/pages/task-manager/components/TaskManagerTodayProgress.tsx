import React, { useMemo } from 'react';
import dayjs from 'dayjs';
import type { Task } from '../../../types';
import { getProjectStatus, isProjectTask } from '../../../services/projectRules';
import { figmaGreenhouseAssetGroups, figmaGreenhouseAssets } from '../../../assets/figma-greenhouse/figmaAssetManifest';

type TaskManagerTodayProgressProps = {
  tasks: Task[];
  logicalDate: string;
};

const taskManagerAssets = figmaGreenhouseAssets.taskManager;
const taskManagerGroups = figmaGreenhouseAssetGroups.taskManager;

const isTaskOnDate = (task: Task, logicalDate: string) => {
  if (task.deletedAt) return false;

  if (task.occurrenceMeta?.occurrenceDate === logicalDate) return true;
  if (task.planDate === logicalDate || task.startDate === logicalDate) return true;

  if (task.dateMode === 'range' && task.startDate && task.endDate) {
    const date = dayjs(logicalDate);
    return (
      date.isSame(task.startDate, 'day')
      || date.isSame(task.endDate, 'day')
      || (date.isAfter(task.startDate, 'day') && date.isBefore(task.endDate, 'day'))
    );
  }

  return false;
};

const isTaskComplete = (task: Task) => {
  if (isProjectTask(task)) {
    return getProjectStatus(task) === 'completed';
  }

  return task.status === 'completed';
};

const TaskManagerTodayProgress: React.FC<TaskManagerTodayProgressProps> = ({
  tasks,
  logicalDate,
}) => {
  const { completed, total } = useMemo(() => {
    const todayTasks = tasks.filter((task) => isTaskOnDate(task, logicalDate));
    return {
      completed: todayTasks.filter(isTaskComplete).length,
      total: todayTasks.length,
    };
  }, [logicalDate, tasks]);
  const percent = total > 0 ? Math.min(100, Math.round((completed / total) * 100)) : 0;

  return (
    <aside
      className="task-manager-today-progress"
      data-testid="task-manager-today-progress"
      aria-label={`今日任务进度 ${completed}/${total}`}
    >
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
      <img
        src={taskManagerAssets[taskManagerGroups.toolbar.progressPlant]}
        data-asset-name={taskManagerGroups.toolbar.progressPlant}
        alt=""
        aria-hidden="true"
        draggable={false}
      />
    </aside>
  );
};

export default TaskManagerTodayProgress;
