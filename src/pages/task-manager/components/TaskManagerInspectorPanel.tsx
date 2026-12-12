import React, { useEffect, useMemo, useState } from 'react';
import { App, Popconfirm } from 'antd';
import dayjs from 'dayjs';
import { applyTaskProgress, setProjectTaskStatus } from '../../../commands/taskProgress';
import { DSTodoCheck, FigmaIcon } from '../../../components/design-system';
import {
  PROJECT_KIND_META,
  PROJECT_STATUS_META,
  getProjectKind,
  getProjectStatus,
  isProjectTask,
} from '../../../services/projectRules';
import { resolveTaskProgressMetrics } from '../../../services/taskProgressMetrics';
import type {
  ProjectStatus,
  Task,
  TaskQuadrant,
  TaskScene,
  TaskStatus,
} from '../../../types';
import { TASK_QUADRANTS, TASK_SCENES, TASK_STATUSES } from '../../../utils/constants';

type TaskManagerInspectorPanelProps = {
  task: Task | null;
  logicalDate: string;
  onClose: () => void;
  onEdit: (task: Task) => void;
  onTaskUpdate: (task: Task) => void | Promise<void>;
  onDelete: (task: Task) => void | Promise<void>;
  onTaskRefresh: () => void | Promise<void>;
};

const WEEKDAY_TEXT = ['日', '一', '二', '三', '四', '五', '六'];

const formatRecurringSummary = (task: Task): string => {
  const rule = task.recurringRule;
  if (!rule) return '重复规则';
  const unitMap: Record<string, string> = {
    daily: '天',
    weekly: '周',
    monthly: '月',
    yearly: '年',
  };
  const freqMap: Record<string, string> = {
    daily: '每天',
    weekly: '每周',
    monthly: '每月',
    yearly: '每年',
  };
  const intervalText = rule.interval && rule.interval > 1
    ? `每${rule.interval}${unitMap[rule.frequency] || ''}`
    : (freqMap[rule.frequency] || '重复任务');
  const byDayText = rule.frequency === 'weekly' && Array.isArray(rule.byDay) && rule.byDay.length > 0
    ? `（${rule.byDay.map((day) => WEEKDAY_TEXT[day]).filter(Boolean).map((day) => `周${day}`).join('、')}）`
    : '';
  return `${intervalText}${byDayText}`;
};

const TaskManagerInspectorPanel: React.FC<TaskManagerInspectorPanelProps> = ({
  task,
  logicalDate,
  onClose,
  onEdit,
  onTaskUpdate,
  onDelete,
  onTaskRefresh,
}) => {
  const { message } = App.useApp();
  const [titleDraft, setTitleDraft] = useState('');
  const [descDraft, setDescDraft] = useState('');
  const [estDraft, setEstDraft] = useState('');
  const [acting, setActing] = useState(false);

  useEffect(() => {
    if (!task) {
      setTitleDraft('');
      setDescDraft('');
      setEstDraft('');
      return;
    }
    setTitleDraft(task.title);
    setDescDraft(task.description ?? '');
    setEstDraft(String(task.estimatedTime ?? 60));
  }, [task]);

  const projectTask = Boolean(task && isProjectTask(task));
  const isRecurringTemplate = Boolean(task && task.dateMode === 'recurring' && !task.occurrenceMeta);
  const projectStatus = useMemo(
    () => (task && projectTask ? getProjectStatus(task, logicalDate) : null),
    [logicalDate, projectTask, task],
  );
  const progressMetrics = useMemo(
    () => (task && projectTask ? resolveTaskProgressMetrics(task, logicalDate) : null),
    [logicalDate, projectTask, task],
  );

  if (!task) {
    return null;
  }

  const isCompleted = projectTask
    ? projectStatus === 'completed'
    : task.status === 'completed';
  const currentDateValue = task.planDate || task.startDate || '';
  const spentMinutes = Math.max(0, Math.round(task.timeSpent || 0));
  const estMinutes = Math.max(5, Math.round(task.estimatedTime ?? 60));
  const focusPercent = Math.min(100, Math.round((spentMinutes / estMinutes) * 100));

  const runTaskUpdate = async (nextTask: Task) => {
    await onTaskUpdate(nextTask);
    if (task.occurrenceMeta) {
      await onTaskRefresh();
    }
  };

  const commitTitle = () => {
    if (isRecurringTemplate || acting) {
      setTitleDraft(task.title);
      return;
    }
    const trimmed = titleDraft.trim();
    if (!trimmed) {
      setTitleDraft(task.title);
      return;
    }
    if (trimmed !== task.title) {
      void runTaskUpdate({ ...task, title: trimmed });
    }
  };

  const commitDescription = () => {
    if (isRecurringTemplate || acting) {
      setDescDraft(task.description ?? '');
      return;
    }
    const nextDesc = descDraft;
    if (nextDesc !== (task.description ?? '')) {
      void runTaskUpdate({ ...task, description: nextDesc || undefined });
    }
  };

  const commitEstimatedTime = () => {
    if (isRecurringTemplate || acting) {
      setEstDraft(String(estMinutes));
      return;
    }
    const parsed = Number(estDraft);
    if (!Number.isFinite(parsed) || parsed < 5) {
      setEstDraft(String(estMinutes));
      return;
    }
    const clamped = Math.min(600, Math.round(parsed));
    setEstDraft(String(clamped));
    if (clamped !== task.estimatedTime) {
      void runTaskUpdate({ ...task, estimatedTime: clamped });
    }
  };

  const handleToggleComplete = () => {
    if (isRecurringTemplate || acting) return;
    const nextStatus: TaskStatus = isCompleted ? 'todo' : 'completed';
    void runTaskUpdate({ ...task, status: nextStatus });
  };

  const handleStatusChange = async (value: string) => {
    if (isRecurringTemplate || acting) return;
    if (projectTask) {
      try {
        setActing(true);
        const result = await setProjectTaskStatus({
          taskId: task.id,
          date: logicalDate,
          status: value as ProjectStatus,
        });
        if (result.changed) {
          await onTaskRefresh();
        }
      } catch {
        message?.error?.('更新项目状态失败');
      } finally {
        setActing(false);
      }
      return;
    }

    void runTaskUpdate({ ...task, status: value as TaskStatus });
  };

  const handleQuadrantChange = (value: string) => {
    if (isRecurringTemplate || acting) return;
    void runTaskUpdate({
      ...task,
      quadrant: (value || undefined) as TaskQuadrant | undefined,
    });
  };

  const handleSceneChange = (value: string) => {
    if (isRecurringTemplate || acting) return;
    void runTaskUpdate({
      ...task,
      scene: (value || undefined) as TaskScene | undefined,
    });
  };

  const handlePlanDateChange = (nextDate: string) => {
    if (isRecurringTemplate || acting) return;
    if (!nextDate) {
      void runTaskUpdate({
        ...task,
        planDate: undefined,
        startDate: undefined,
        endDate: undefined,
      });
      return;
    }
    void runTaskUpdate({
      ...task,
      dateMode: 'single',
      startDate: nextDate,
      planDate: nextDate,
      endDate: undefined,
    });
  };

  const handlePostponeToTomorrow = async () => {
    if (isRecurringTemplate || acting || isCompleted) return;
    const tomorrow = dayjs(logicalDate).add(1, 'day').format('YYYY-MM-DD');
    await runTaskUpdate({
      ...task,
      dateMode: 'single',
      startDate: tomorrow,
      planDate: tomorrow,
      endDate: undefined,
    });
    message?.success?.('已推迟到明天');
  };

  const handleProjectProgressDelta = async (delta: number) => {
    if (!projectTask || acting) return;
    try {
      setActing(true);
      const result = await applyTaskProgress({
        taskId: task.id,
        date: logicalDate,
        mode: 'delta',
        value: delta,
        source: 'manager',
        deltaNote: delta > 0 ? '详情边栏打卡' : '详情边栏调减进度',
      });
      if (result.changed) {
        message?.success?.(result.reopened ? '项目已重新开始，进度已更新' : '进度已更新');
        await onTaskRefresh();
      }
    } catch {
      message?.error?.('更新进度失败');
    } finally {
      setActing(false);
    }
  };

  const handleStartFocus = () => {
    if (isCompleted) return;
    window.dispatchEvent(new CustomEvent('start-focus-task', { detail: task }));
  };

  const handleKeyDown: React.KeyboardEventHandler<HTMLElement> = (event) => {
    if (event.key === 'Escape') {
      event.stopPropagation();
      onClose();
    }
  };

  const kindBadge = projectTask
    ? PROJECT_KIND_META[getProjectKind(task)].label
    : (isRecurringTemplate ? '重复规则' : null);

  return (
    <aside
      className="task-manager-right-inspector"
      data-testid="task-manager-right-inspector"
      aria-label="任务详情"
      onKeyDown={handleKeyDown}
    >
      <header className="task-manager-inspector__header">
        <div className="task-manager-inspector__header-meta">
          <span>任务详情</span>
          {kindBadge ? (
            <span className="task-manager-inspector__badge">{kindBadge}</span>
          ) : null}
        </div>
        <div className="task-manager-inspector__header-actions">
          <button
            type="button"
            className="task-manager-inspector__full-edit-btn"
            data-testid="task-manager-inspector-full-edit"
            onClick={() => onEdit(task)}
          >
            <FigmaIcon name="edit" size={13} />
            <span>完整编辑</span>
          </button>
          <button
            type="button"
            className="task-manager-inspector__close-btn"
            data-testid="task-manager-inspector-close"
            aria-label="收起详情栏"
            title="收起详情栏"
            onClick={onClose}
          >
            <FigmaIcon name="close" size={14} />
          </button>
        </div>
      </header>

      <div className="task-manager-inspector__body">
        <div className="task-manager-inspector__head-row">
          <DSTodoCheck
            size="md"
            finished={isCompleted}
            disabled={isRecurringTemplate || acting}
            onToggle={handleToggleComplete}
            data-testid="task-manager-inspector-check"
            aria-label={isCompleted ? '标记为未完成' : '标记为已完成'}
          />
          <input
            type="text"
            className="task-manager-inspector__title"
            aria-label="任务标题"
            placeholder="任务标题"
            value={titleDraft}
            readOnly={isRecurringTemplate}
            onChange={(event) => setTitleDraft(event.target.value)}
            onBlur={commitTitle}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.currentTarget.blur();
              }
            }}
          />
        </div>

        <textarea
          className="task-manager-inspector__desc"
          aria-label="任务说明"
          placeholder={isRecurringTemplate ? '重复规则任务请点击右上角「完整编辑」修改说明…' : '添加备注、复盘要点或子任务…'}
          rows={3}
          value={descDraft}
          readOnly={isRecurringTemplate}
          onChange={(event) => setDescDraft(event.target.value)}
          onBlur={commitDescription}
        />

        {isRecurringTemplate ? (
          <div className="task-manager-inspector__notice" role="note">
            <span>这是一条重复任务，请在完整编辑中修改重复频率或日期。</span>
          </div>
        ) : null}

        <div className="task-manager-inspector__props">
          <div className="task-manager-inspector__prop-row">
            <span className="task-manager-inspector__prop-key">
              <FigmaIcon name="check" size={14} />
              <span>状态</span>
            </span>
            <span className="task-manager-inspector__prop-val">
              <select
                className="task-manager-inspector__control"
                data-testid="task-manager-inspector-status"
                aria-label="任务状态"
                disabled={isRecurringTemplate || acting}
                value={projectTask ? (projectStatus || 'in_progress') : task.status}
                onChange={(event) => void handleStatusChange(event.target.value)}
              >
                {projectTask
                  ? Object.entries(PROJECT_STATUS_META).map(([key, meta]) => (
                    <option key={key} value={key}>{meta.label}</option>
                  ))
                  : Object.entries(TASK_STATUSES).map(([key, meta]) => (
                    <option key={key} value={key}>{meta.label}</option>
                  ))}
              </select>
            </span>
          </div>

          <div className="task-manager-inspector__prop-row">
            <span className="task-manager-inspector__prop-key">
              <FigmaIcon name="table" size={14} />
              <span>象限</span>
            </span>
            <span className="task-manager-inspector__prop-val">
              <select
                className="task-manager-inspector__control"
                data-testid="task-manager-inspector-quadrant"
                aria-label="任务象限"
                disabled={isRecurringTemplate || acting}
                value={task.quadrant ?? ''}
                onChange={(event) => handleQuadrantChange(event.target.value)}
              >
                <option value="">未分类</option>
                {Object.entries(TASK_QUADRANTS).map(([key, meta]) => (
                  <option key={key} value={key}>{meta.label}</option>
                ))}
              </select>
            </span>
          </div>

          <div className="task-manager-inspector__prop-row">
            <span className="task-manager-inspector__prop-key">
              <FigmaIcon name="filter" size={14} />
              <span>场景</span>
            </span>
            <span className="task-manager-inspector__prop-val">
              <select
                className="task-manager-inspector__control"
                data-testid="task-manager-inspector-scene"
                aria-label="任务场景"
                disabled={isRecurringTemplate || acting}
                value={task.scene ?? ''}
                onChange={(event) => handleSceneChange(event.target.value)}
              >
                <option value="">未分类</option>
                {Object.entries(TASK_SCENES).map(([key, meta]) => (
                  <option key={key} value={key}>{meta.label}</option>
                ))}
              </select>
            </span>
          </div>

          <div className="task-manager-inspector__prop-row">
            <span className="task-manager-inspector__prop-key">
              <FigmaIcon name="calendar" size={14} />
              <span>计划日期</span>
            </span>
            <span className="task-manager-inspector__prop-val">
              {task.dateMode === 'range' && task.startDate && task.endDate ? (
                <button
                  type="button"
                  className="task-manager-inspector__date-range-btn"
                  onClick={() => onEdit(task)}
                >
                  <span>{task.startDate} ~ {task.endDate}</span>
                  <FigmaIcon name="edit" size={12} />
                </button>
              ) : isRecurringTemplate ? (
                <button
                  type="button"
                  className="task-manager-inspector__date-range-btn"
                  onClick={() => onEdit(task)}
                >
                  <span>{formatRecurringSummary(task)}</span>
                  <FigmaIcon name="edit" size={12} />
                </button>
              ) : (
                <input
                  type="date"
                  className="task-manager-inspector__control task-manager-inspector__control--date"
                  data-testid="task-manager-inspector-date"
                  aria-label="计划日期"
                  disabled={acting}
                  value={currentDateValue}
                  onChange={(event) => handlePlanDateChange(event.target.value)}
                />
              )}
            </span>
          </div>
        </div>

        {projectTask && progressMetrics ? (
          <section className="task-manager-inspector__project" data-testid="task-manager-inspector-project">
            <div className="task-manager-inspector__project-head">
              <span>项目进度</span>
              <strong>
                {progressMetrics.currentDisplay} / {progressMetrics.totalDisplay} {progressMetrics.unit}
              </strong>
            </div>
            <div className="task-manager-inspector__meter" aria-hidden="true">
              <span style={{ width: `${Math.min(100, Math.max(0, progressMetrics.percent))}%` }} />
            </div>
            <div className="task-manager-inspector__project-actions">
              <button
                type="button"
                className="task-manager-inspector__proj-step"
                aria-label="减少一个进度单位"
                disabled={acting || progressMetrics.currentBase <= 0}
                onClick={() => void handleProjectProgressDelta(-1)}
              >
                <FigmaIcon name="minus" size={13} />
              </button>
              <button
                type="button"
                className="task-manager-inspector__proj-checkin"
                data-testid="task-manager-inspector-checkin"
                disabled={acting}
                onClick={() => void handleProjectProgressDelta(1)}
              >
                <FigmaIcon name="plus" size={13} />
                <span>打卡 +1</span>
              </button>
            </div>
          </section>
        ) : null}

        <section className="task-manager-inspector__focus-card">
          <div className="task-manager-inspector__focus-head">
            <span>专注进度</span>
            <span className="task-manager-inspector__focus-nums">
              <strong>{spentMinutes}</strong>
              {' / '}
              <input
                type="number"
                className="task-manager-inspector__focus-est"
                aria-label="预估时长（分钟）"
                min={5}
                max={600}
                step={5}
                value={estDraft}
                disabled={isRecurringTemplate || acting}
                onChange={(event) => setEstDraft(event.target.value)}
                onBlur={commitEstimatedTime}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.currentTarget.blur();
                  }
                }}
              />
              {' 分钟'}
            </span>
          </div>
          <div className="task-manager-inspector__focus-bar" aria-hidden="true">
            <span style={{ width: `${focusPercent}%` }} />
          </div>
          <div className="task-manager-inspector__focus-actions">
            <button
              type="button"
              className="task-manager-inspector__focus-ghost"
              data-testid="task-manager-inspector-postpone"
              disabled={isRecurringTemplate || isCompleted || acting}
              onClick={() => void handlePostponeToTomorrow()}
            >
              <FigmaIcon name="calendar-day" size={14} />
              <span>推迟到明天</span>
            </button>
            <button
              type="button"
              className="task-manager-inspector__focus-start"
              data-testid="task-manager-inspector-start-focus"
              disabled={isCompleted || acting}
              onClick={handleStartFocus}
            >
              <FigmaIcon name="play" size={13} />
              <span>开始专注</span>
            </button>
          </div>
        </section>

        <footer className="task-manager-inspector__footer">
          <Popconfirm
            title="确定移入回收站吗？"
            description="任务可在 7 天内从回收站恢复。"
            onConfirm={() => {
              void Promise.resolve(onDelete(task)).then(() => onClose());
            }}
            okText="移入回收站"
            cancelText="取消"
            okButtonProps={{ danger: true }}
            classNames={{ root: 'task-manager-paper-popconfirm' }}
          >
            <button
              type="button"
              className="task-manager-inspector__delete-btn"
              data-testid="task-manager-inspector-delete"
            >
              <FigmaIcon name="trash" size={14} />
              <span>移入回收站</span>
            </button>
          </Popconfirm>
        </footer>
      </div>
    </aside>
  );
};

export default TaskManagerInspectorPanel;
