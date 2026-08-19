import React, { useMemo } from 'react';
import { Button, Progress, Tag, Typography } from 'antd';
import { PlusOutlined, RightOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import type { ProgressRecord, Task } from '../../../types';
import ProgressTaskItem from '../../../components/ProgressTaskItem';
import { GeneratedEmptyState } from '../../../components/generated-ui-assets/GeneratedEmptyState';
import { useTransientScrollbar } from '../../../hooks/useTransientScrollbar';
import {
  getProjectDateSummary,
  getProjectKind,
  getProjectStatus,
  isProjectTask,
  PROJECT_KIND_META,
  PROJECT_STATUS_META,
} from '../../../services/projectRules';
import { resolveTaskProgressMetrics } from '../../../services/taskProgressMetrics';
import { fromMinutes } from '../../../utils/progressTime';

const { Text } = Typography;

type ProjectCompanionProgressViewProps = {
  tasks: Task[];
  progressRecords: ProgressRecord[];
  onTaskRefresh: () => void;
  onView: (task: Task) => void;
  onCreateProject: () => void;
  progressSource?: NonNullable<ProgressRecord['source']>;
};

const formatDate = (value?: string): string => {
  if (!value) return '未设置日期';
  const parsed = dayjs(value);
  return parsed.isValid() ? parsed.format('YYYY.MM.DD') : value;
};

const formatRecordValue = (record: ProgressRecord, task?: Task): { value: number; unit: string } => {
  const unit = record.unitType === 'minute'
    ? (task?.progressConfig?.unit || '分钟')
    : record.unitType === 'day'
      ? '天'
      : (task?.progressConfig?.unit || '次');
  return {
    value: record.unitType === 'minute' ? fromMinutes(record.delta, unit) : record.delta,
    unit,
  };
};

const ProjectCompanionProgressView: React.FC<ProjectCompanionProgressViewProps> = ({
  tasks,
  progressRecords,
  onTaskRefresh,
  onView,
  onCreateProject,
  progressSource = 'manager',
}) => {
  const projectTasks = useMemo(() => tasks.filter(isProjectTask), [tasks]);
  const projectTaskIds = useMemo(() => new Set(projectTasks.map((task) => task.id)), [projectTasks]);
  const today = dayjs().format('YYYY-MM-DD');
  const sortedRecords = useMemo(() => progressRecords
    .filter((record) => !record.deletedAt && projectTaskIds.has(record.taskId))
    .slice()
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1)), [progressRecords, projectTaskIds]);
  const projectRecordsByTask = useMemo(() => {
    const records = new Map<string, ProgressRecord[]>();
    sortedRecords.forEach((record) => {
      const current = records.get(record.taskId) || [];
      if (current.length < 3) current.push(record);
      records.set(record.taskId, current);
    });
    return records;
  }, [sortedRecords]);
  const projectsScrollbar = useTransientScrollbar();
  const recordsScrollbar = useTransientScrollbar();

  const summary = useMemo(() => {
    let totalBase = 0;
    let currentBase = 0;
    projectTasks.forEach((task) => {
      const metrics = resolveTaskProgressMetrics(task, today);
      if (!metrics) return;
      totalBase += metrics.totalBase;
      currentBase += Math.min(metrics.currentBase, metrics.totalBase);
    });
    const activeCount = projectTasks.filter((task) => getProjectStatus(task, today) === 'in_progress').length;
    const completedCount = projectTasks.filter((task) => getProjectStatus(task, today) === 'completed').length;
    const todayCount = sortedRecords.filter((record) => record.date === today).length;
    return {
      activeCount,
      completedCount,
      todayCount,
      percent: totalBase > 0 ? Math.round((currentBase / totalBase) * 100) : 0,
    };
  }, [projectTasks, sortedRecords, today]);

  return (
    <section
      id="project-companion-panel-progress"
      className="project-companion-progress-panel"
      role="tabpanel"
      aria-label="进度任务"
      data-testid="project-companion-progress-view"
    >
      <div className="project-companion-progress-view__overview">
        <div className="project-companion-progress-view__heading">
          <span className="project-companion-progress-view__eyebrow">PROJECT TRACK</span>
          <h2>进度任务</h2>
          <p>把阶段目标拆成可记录的每一步，今天的推进也值得被看见。</p>
        </div>
        <Button type="primary" icon={<PlusOutlined />} onClick={onCreateProject}>
          新建项目
        </Button>
      </div>

      <div className="project-companion-progress-view__summary" aria-label="项目进度摘要">
        <div className="project-companion-progress-view__summary-item">
          <span>进行中项目</span>
          <strong data-testid="project-companion-progress-active-count">{summary.activeCount}</strong>
        </div>
        <div className="project-companion-progress-view__summary-item project-companion-progress-view__summary-item--wide">
          <span>总体推进率</span>
          <div className="project-companion-progress-view__summary-progress">
            <Progress percent={summary.percent} showInfo={false} strokeColor="#4f8c5b" />
            <strong>{summary.percent}%</strong>
          </div>
        </div>
        <div className="project-companion-progress-view__summary-item">
          <span>今日记录</span>
          <strong data-testid="project-companion-progress-today-count">{summary.todayCount}</strong>
        </div>
        <div className="project-companion-progress-view__summary-item">
          <span>已完成</span>
          <strong>{summary.completedCount}</strong>
        </div>
      </div>

      {projectTasks.length === 0 ? (
        <GeneratedEmptyState
          assetName="prop-project-companion-progress-empty"
          density="compact"
          className="project-companion-progress-view__empty"
          testId="project-companion-progress-empty"
          description={(
            <div className="project-companion-progress-view__empty-copy">
              <strong>还没有项目型任务</strong>
              <span>创建第一个项目后，这里会展示总体推进率和最近记录。</span>
              <Button type="primary" icon={<PlusOutlined />} onClick={onCreateProject}>创建第一个项目</Button>
            </div>
          )}
        />
      ) : (
        <div className="project-companion-progress-view__body">
          <div
            className={`project-companion-progress-view__projects ${projectsScrollbar.scrollbarClassName}`}
            data-testid="project-companion-progress-projects"
            onScroll={projectsScrollbar.handleScroll}
          >
            <div className="project-companion-progress-view__section-label">
              <span>我的项目</span>
              <Text type="secondary">{projectTasks.length} 个项目</Text>
            </div>
            {projectTasks.map((task) => {
              const metrics = resolveTaskProgressMetrics(task, today);
              const status = getProjectStatus(task, today);
              const kind = getProjectKind(task);
              const taskRecords = projectRecordsByTask.get(task.id) || [];
              return (
                <article className="project-companion-progress-card" key={task.id} data-testid="project-companion-progress-card">
                  <div className="project-companion-progress-card__header">
                    <div className="project-companion-progress-card__title-block">
                      <button type="button" className="project-companion-progress-card__title" onClick={() => onView(task)}>
                        {task.title}
                        <RightOutlined aria-hidden="true" />
                      </button>
                      <div className="project-companion-progress-card__tags">
                        <Tag color={kind === 'stage' ? 'geekblue' : 'green'}>{PROJECT_KIND_META[kind].label}</Tag>
                        <Tag color={PROJECT_STATUS_META[status].color}>{PROJECT_STATUS_META[status].label}</Tag>
                      </div>
                    </div>
                    <span className="project-companion-progress-card__date">{formatDate(getProjectDateSummary(task, today).split(' ~ ')[0])}</span>
                  </div>

                  <div className="project-companion-progress-card__metric">
                    <div className="project-companion-progress-card__metric-label">
                      <span>当前进度</span>
                      <strong>{metrics?.currentDisplay ?? 0} / {metrics?.totalDisplay ?? 0} {metrics?.unit || '次'}</strong>
                    </div>
                    <Progress percent={metrics?.percent ?? 0} showInfo={false} strokeColor={status === 'completed' ? '#7aa95a' : '#4f8c5b'} />
                  </div>

                  {taskRecords.length > 0 ? (
                    <div className="project-companion-progress-card__recent">
                      <span>最近推进</span>
                      {taskRecords.map((record) => {
                        const recordValue = formatRecordValue(record, task);
                        return (
                          <span key={record.id} className="project-companion-progress-card__recent-item">
                            {formatDate(record.date)} <b className={recordValue.value >= 0 ? 'is-positive' : 'is-negative'}>{recordValue.value > 0 ? '+' : ''}{recordValue.value} {recordValue.unit}</b>
                          </span>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="project-companion-progress-card__recent project-companion-progress-card__recent--empty">还没有进度记录</div>
                  )}

                  <div className="project-companion-progress-card__actions" onClick={(event) => event.stopPropagation()}>
                    <ProgressTaskItem
                      task={task}
                      compact
                      onUpdate={onTaskRefresh}
                      progressSource={progressSource}
                      onStartFocus={(target) => window.dispatchEvent(new CustomEvent('start-focus-task', { detail: target }))}
                    />
                    <Button type="text" size="small" onClick={() => onView(task)}>查看详情</Button>
                  </div>
                </article>
              );
            })}
          </div>

          <aside className="project-companion-progress-view__records" data-testid="project-companion-progress-record-flow">
            <div className="project-companion-progress-view__section-label">
              <span>最近记录</span>
              <Text type="secondary">按时间排列</Text>
            </div>
            <div
              className={`project-companion-progress-view__record-list ${recordsScrollbar.scrollbarClassName}`}
              data-testid="project-companion-progress-record-scroll"
              onScroll={recordsScrollbar.handleScroll}
            >
              {sortedRecords.slice(0, 80).map((record) => {
                const task = projectTasks.find((item) => item.id === record.taskId);
                const recordValue = formatRecordValue(record, task);
                return (
                  <button type="button" className="project-companion-progress-record" key={record.id} onClick={() => task && onView(task)}>
                    <span className="project-companion-progress-record__date">{formatDate(record.date)}</span>
                    <span className="project-companion-progress-record__content">
                      <strong>{task?.title || '未知项目'}</strong>
                      <em className={recordValue.value >= 0 ? 'is-positive' : 'is-negative'}>{recordValue.value > 0 ? '+' : ''}{recordValue.value} {recordValue.unit}</em>
                    </span>
                  </button>
                );
              })}
              {sortedRecords.length === 0 ? (
                <GeneratedEmptyState
                  assetName="prop-project-companion-progress-empty"
                  density="inline"
                  className="project-companion-progress-view__record-empty"
                  description={(
                    <div className="project-companion-progress-view__record-empty-copy">
                      <strong>暂无推进记录</strong>
                      <span>完成一次推进后，记录会出现在这里。</span>
                    </div>
                  )}
                />
              ) : null}
            </div>
          </aside>
        </div>
      )}
    </section>
  );
};

export default ProjectCompanionProgressView;
