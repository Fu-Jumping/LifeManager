import React, { useMemo } from 'react';
import { Card, Progress, Tag, Typography } from 'antd';
import dayjs from 'dayjs';
import type { ProgressRecord, ProjectKind, Task } from '../../../types';
import ProgressTaskItem from '../../../components/ProgressTaskItem';
import { getProjectKind, getProjectStatus, isProjectTask, PROJECT_KIND_META, PROJECT_STATUS_META } from '../../../services/projectRules';
import { resolveTaskProgressMetrics } from '../../../services/taskProgressMetrics';
import { fromMinutes } from '../../../utils/progressTime';
import { useTransientScrollbar } from '../../../hooks/useTransientScrollbar';
import TaskManagerEmptyState from './TaskManagerEmptyState';

const { Text } = Typography;

const PROJECT_KIND_TAG_COLOR: Record<ProjectKind, string> = {
  stage: 'geekblue',
  continuous: 'green',
};

type TaskManagerProgressViewProps = {
  tasks: Task[];
  progressRecords: ProgressRecord[];
  onTaskRefresh: () => void;
  onView: (task: Task) => void;
  progressSource?: NonNullable<ProgressRecord['source']>;
};

const TaskManagerProgressView: React.FC<TaskManagerProgressViewProps> = ({
  tasks,
  progressRecords,
  onTaskRefresh,
  onView,
  progressSource = 'daily',
}) => {
  const progressProjectsScrollbar = useTransientScrollbar();
  const progressRecordsScrollbar = useTransientScrollbar();
  const progressTasks = useMemo(() => tasks.filter(isProjectTask), [tasks]);
  const projectTaskIds = useMemo(() => new Set(progressTasks.map((task) => task.id)), [progressTasks]);
  const sortedRecords = useMemo(() => (
    progressRecords
      .filter((record) => !record.deletedAt && projectTaskIds.has(record.taskId))
      .slice()
      .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
  ), [progressRecords, projectTaskIds]);

  if (progressTasks.length === 0) {
    return (
      <TaskManagerEmptyState
        view="progress"
        density="full"
        className="task-manager-progress__empty"
      />
    );
  }

  return (
    <section className="task-manager-progress">
      <div
        data-testid="task-manager-progress-scroll"
        className={`task-manager-progress__projects task-manager-scroll-fade-y ${progressProjectsScrollbar.scrollbarClassName}`}
        onScroll={progressProjectsScrollbar.handleScroll}
      >
        {progressTasks.map((task) => {
          const metrics = resolveTaskProgressMetrics(task, dayjs().format('YYYY-MM-DD'));
          const status = getProjectStatus(task);
          const kind = getProjectKind(task);
          const taskRecords = sortedRecords.filter((record) => record.taskId === task.id).slice(0, 4);

          return (
            <Card
              key={task.id}
              className="task-manager-progress__project-card"
              onClick={() => onView(task)}
            >
              <div className="task-manager-progress__project-head">
                <strong>{task.title}</strong>
                <div>
                  <Tag color={PROJECT_KIND_TAG_COLOR[kind]}>{PROJECT_KIND_META[kind].label}</Tag>
                  <Tag color={PROJECT_STATUS_META[status].color}>{PROJECT_STATUS_META[status].label}</Tag>
                </div>
              </div>
              {metrics ? (
                <div className="task-manager-progress__metric">
                  <Progress percent={metrics.percent} showInfo={false} />
                  <Text type="secondary">
                    {metrics.currentDisplay} / {metrics.totalDisplay} {metrics.unit}
                  </Text>
                </div>
              ) : null}
              <div onClick={(event) => event.stopPropagation()}>
                <ProgressTaskItem
                  task={task}
                  onUpdate={onTaskRefresh}
                  progressSource={progressSource}
                  appearance="paper"
                  onStartFocus={(target) => {
                    window.dispatchEvent(new CustomEvent('start-focus-task', { detail: target }));
                  }}
                />
              </div>
              <div className="task-manager-progress__record-preview">
                <span>最近记录</span>
                {taskRecords.length > 0 ? taskRecords.map((record) => {
                  const unit = record.unitType === 'minute'
                    ? (task.progressConfig?.unit || '分钟')
                    : record.unitType === 'day'
                      ? '天'
                      : (task.progressConfig?.unit || '次');
                  const value = record.unitType === 'minute' ? fromMinutes(record.delta, unit) : record.delta;
                  return (
                    <div key={record.id}>
                      <Text type="secondary">{record.date}</Text>
                      <Text style={{ color: record.delta > 0 ? '#4d8a3d' : '#b9533a' }}>
                        {value > 0 ? '+' : ''}{value} {unit}
                      </Text>
                    </div>
                  );
                }) : <em>暂无记录</em>}
              </div>
            </Card>
          );
        })}
      </div>
      <aside className="task-manager-progress__record-flow">
        <h2 className="task-manager-progress__record-heading">记录流</h2>
        <div
          data-testid="task-manager-progress-record-scroll"
          className={`task-manager-progress__record-list task-manager-scroll-fade-y ${progressRecordsScrollbar.scrollbarClassName}`}
          onScroll={progressRecordsScrollbar.handleScroll}
        >
          {sortedRecords.slice(0, 80).map((record) => {
            const task = progressTasks.find((item) => item.id === record.taskId);
            const unit = record.unitType === 'minute'
              ? (task?.progressConfig?.unit || '分钟')
              : record.unitType === 'day'
                ? '天'
                : (task?.progressConfig?.unit || '次');
            const value = record.unitType === 'minute' ? fromMinutes(record.delta, unit) : record.delta;

            return (
              <button
                key={record.id}
                type="button"
                className="task-manager-progress__record"
                onClick={() => {
                  if (task) onView(task);
                }}
              >
                <strong>{task?.title ?? '未知项目'}</strong>
                <span>{record.date}</span>
                <em>{value > 0 ? '+' : ''}{value} {unit}</em>
              </button>
            );
          })}
          {sortedRecords.length === 0 ? <div className="task-manager-progress__record-empty">暂无记录</div> : null}
        </div>
      </aside>
    </section>
  );
};

export default TaskManagerProgressView;
