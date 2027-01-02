import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { App, Popconfirm, message as staticMessage } from 'antd';
import dayjs from 'dayjs';
import { paperFloatingPanelClassNames } from '../../../components/paper/paperFloatingPanel';
import { isImeComposingEvent } from '../../../utils/interactionGuards';
import { hasVisibleAntdOverlay } from '../../../utils/overlayVisibility';
import { applyTaskProgress, setProjectTaskStatus } from '../../../commands/taskProgress';
import { DSTodoCheck, FigmaIcon } from '../../../components/design-system';
import { useTransientScrollbar } from '../../../hooks/useTransientScrollbar';

const MarkdownEditor = lazy(() => import('../../../components/MarkdownEditor'));
import {
  PROJECT_KIND_META,
  PROJECT_STATUS_META,
  getProjectDateSummary,
  getProjectKind,
  getProjectStatus,
  isProjectTask,
  resolveProjectStartDate,
} from '../../../services/projectRules';
import { resolveTaskProgressMetrics } from '../../../services/taskProgressMetrics';
import { maxDaysInclusive } from '../../../utils/dayCountProgress';
import { toMinutes } from '../../../utils/progressTime';
import { MAX_TASK_TITLE_LENGTH, sanitizeTaskTitle } from '../../../shared/taskTitle';
import { resolveTaskDateBounds } from '../../../shared/taskDateAnchor';
import {
  PROJECT_PROGRESS_FULL_BLOCK_MESSAGE,
  hasProjectReachedTarget,
} from '../hooks/useTaskManagerActions';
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
  dayStartHour?: number;
  onClose: () => void;
  onEdit: (task: Task) => void;
  onTaskUpdate: (task: Task) => boolean | void | Promise<boolean | void>;
  onDelete: (task: Task) => boolean | void | Promise<boolean | void>;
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
    ? `（${Array.from(
        new Set(rule.byDay.map((day) => (day === 7 ? 0 : day))),
      )
        .map((day) => WEEKDAY_TEXT[day])
        .filter(Boolean)
        .map((day) => `周${day}`)
        .join('、')}）`
    : '';
  return `${intervalText}${byDayText}`;
};

const TaskManagerInspectorPanel: React.FC<TaskManagerInspectorPanelProps> = ({
  task,
  logicalDate,
  dayStartHour = 0,
  onClose,
  onEdit,
  onTaskUpdate,
  onDelete,
  onTaskRefresh,
}) => {
  const { message } = App.useApp();
  const bodyScrollbar = useTransientScrollbar();
  const [titleDraft, setTitleDraft] = useState(() => task?.title ?? '');
  const [descDraft, setDescDraft] = useState(() => task?.description ?? '');
  const [estDraft, setEstDraft] = useState(() => (task ? String(task.estimatedTime ?? 60) : ''));
  const [actingTaskIds, setActingTaskIds] = useState<ReadonlySet<string>>(() => new Set());
  const actingTaskIdsRef = useRef<Set<string>>(new Set());
  const acting = Boolean(task && actingTaskIds.has(task.id));
  const setTaskActing = useCallback((taskId: string, nextActing: boolean) => {
    if (nextActing) {
      actingTaskIdsRef.current.add(taskId);
    } else {
      actingTaskIdsRef.current.delete(taskId);
    }
    setActingTaskIds(new Set(actingTaskIdsRef.current));
  }, []);
  const titleDraftRef = useRef(titleDraft);
  const descDraftRef = useRef(descDraft);
  const estDraftRef = useRef(estDraft);
  const estDirtyRef = useRef(false);
  const latestTaskRef = useRef<Task | null>(task);
  const prevTaskIdRef = useRef<string | null>(task?.id ?? null);
  const skipFlushForTaskIdRef = useRef<string | null>(null);
  const updateQueueByTaskRef = useRef<Map<string, Promise<unknown>>>(new Map());
  const titleDebounceRef = useRef<number | null>(null);
  const descDebounceRef = useRef<number | null>(null);
  const onTaskUpdateRef = useRef(onTaskUpdate);
  const onTaskRefreshRef = useRef(onTaskRefresh);

  useEffect(() => {
    onTaskUpdateRef.current = onTaskUpdate;
    onTaskRefreshRef.current = onTaskRefresh;
  }, [onTaskRefresh, onTaskUpdate]);

  const clearAutoSaveTimers = useCallback(() => {
    if (titleDebounceRef.current !== null) {
      window.clearTimeout(titleDebounceRef.current);
      titleDebounceRef.current = null;
    }
    if (descDebounceRef.current !== null) {
      window.clearTimeout(descDebounceRef.current);
      descDebounceRef.current = null;
    }
  }, []);

  const mergePendingDraftsForBaseline = useCallback((baseTask: Task): Task => {
    if (baseTask.dateMode === 'recurring' && !baseTask.occurrenceMeta) {
      return baseTask;
    }
    const merged: Task = { ...baseTask };
    const trimmedTitle = sanitizeTaskTitle(titleDraftRef.current);
    if (trimmedTitle && trimmedTitle !== baseTask.title) {
      merged.title = trimmedTitle;
    }
    const nextDesc = descDraftRef.current;
    if (nextDesc !== (baseTask.description ?? '')) {
      merged.description = nextDesc || undefined;
    }
    if (estDirtyRef.current) {
      const parsedEst = Number(estDraftRef.current);
      if (Number.isFinite(parsedEst) && parsedEst >= 5) {
        const clampedEst = Math.min(600, Math.round(parsedEst));
        if (clampedEst !== baseTask.estimatedTime) {
          merged.estimatedTime = clampedEst;
        }
      }
    }
    return merged;
  }, []);

  const flushDetachedDraftsForBaseline = useCallback((baseline: Task | null) => {
    clearAutoSaveTimers();
    if (!baseline || actingTaskIdsRef.current.has(baseline.id)) {
      return;
    }
    if (skipFlushForTaskIdRef.current === baseline.id) {
      skipFlushForTaskIdRef.current = null;
      return;
    }
    if (baseline.dateMode === 'recurring' && !baseline.occurrenceMeta) {
      return;
    }
    const merged = mergePendingDraftsForBaseline(baseline);
    const changed =
      merged.title !== baseline.title
      || merged.description !== baseline.description
      || merged.estimatedTime !== baseline.estimatedTime;
    if (!changed) {
      return;
    }
    if (latestTaskRef.current?.id === baseline.id) {
      latestTaskRef.current = merged;
    }
    estDirtyRef.current = false;
    const targetTaskId = baseline.id;
    const prevQueue = updateQueueByTaskRef.current.get(targetTaskId) ?? Promise.resolve();
    const queued = prevQueue
      .catch(() => undefined)
      .then(() => onTaskUpdateRef.current(merged))
      .then(async (result) => {
        if (result !== false && merged.occurrenceMeta) {
          await onTaskRefreshRef.current();
        }
      })
      .catch((error) => {
        console.error('Failed to flush pending inspector drafts:', error);
      })
      .finally(() => {
        if (updateQueueByTaskRef.current.get(targetTaskId) === queued) {
          updateQueueByTaskRef.current.delete(targetTaskId);
        }
      });
    updateQueueByTaskRef.current.set(targetTaskId, queued);
  }, [clearAutoSaveTimers, mergePendingDraftsForBaseline]);

  useEffect(() => () => {
    flushDetachedDraftsForBaseline(latestTaskRef.current);
  }, [flushDetachedDraftsForBaseline]);

  titleDraftRef.current = titleDraft;
  descDraftRef.current = descDraft;
  estDraftRef.current = estDraft;

  const notifyMessage = (type: 'success' | 'error' | 'warning', text: string) => {
    const targetFn = message?.[type];
    if (typeof targetFn === 'function') {
      targetFn(text);
    } else {
      staticMessage[type](text);
    }
  };

  useEffect(() => {
    const nextId = task?.id ?? null;
    const taskChanged = nextId !== prevTaskIdRef.current;
    prevTaskIdRef.current = nextId;

    if (!task) {
      flushDetachedDraftsForBaseline(latestTaskRef.current);
      latestTaskRef.current = null;
      estDirtyRef.current = false;
      setTitleDraft('');
      setDescDraft('');
      setEstDraft('');
      return;
    }

    if (taskChanged) {
      flushDetachedDraftsForBaseline(latestTaskRef.current);
      latestTaskRef.current = task;
      estDirtyRef.current = false;
      setTitleDraft(task.title);
      setDescDraft(task.description ?? '');
      setEstDraft(String(task.estimatedTime ?? 60));
      return;
    }

    if (!updateQueueByTaskRef.current.has(task.id)) {
      const prevBaseline = latestTaskRef.current;
      latestTaskRef.current = task;

      const isTitleDirty = Boolean(prevBaseline && titleDraftRef.current !== prevBaseline.title);
      const isDescDirty = Boolean(prevBaseline && descDraftRef.current !== (prevBaseline.description ?? ''));
      const prevEstStr = prevBaseline ? String(prevBaseline.estimatedTime ?? 60) : '';
      const isEstDirty = estDirtyRef.current || Boolean(prevBaseline && estDraftRef.current !== prevEstStr);

      if (!isTitleDirty) {
        setTitleDraft(task.title);
      }
      if (!isDescDirty) {
        setDescDraft(task.description ?? '');
      }
      if (!isEstDirty) {
        estDirtyRef.current = false;
        setEstDraft(String(task.estimatedTime ?? 60));
      }
    }
  }, [flushDetachedDraftsForBaseline, task]);

  const projectTask = Boolean(task && isProjectTask(task));
  const isRecurringTemplate = Boolean(task && task.dateMode === 'recurring' && !task.occurrenceMeta);
  const isRecurringOccurrence = Boolean(task && task.occurrenceMeta?.source === 'resolved-recurring-occurrence');
  const projectStatus = useMemo(
    () => (task && projectTask ? getProjectStatus(task, logicalDate, dayStartHour) : null),
    [dayStartHour, logicalDate, projectTask, task],
  );
  const progressMetrics = useMemo(
    () => (task && projectTask ? resolveTaskProgressMetrics(task, logicalDate, dayStartHour) : null),
    [dayStartHour, logicalDate, projectTask, task],
  );

  if (!task) {
    return null;
  }

  const isCompleted = projectTask
    ? projectStatus === 'completed'
    : task.status === 'completed';
  const currentDateValue = task.occurrenceMeta?.effectiveDate
    || task.occurrenceMeta?.occurrenceDate
    || (!projectTask && task.dateMode !== 'range' ? (resolveTaskDateBounds(task).singleDate || '') : (task.planDate || task.startDate || ''));
  const isFutureSingleTask = Boolean(
    !isRecurringTemplate
    && !projectTask
    && task.dateMode !== 'range'
    && currentDateValue
    && currentDateValue > logicalDate,
  );
  const postponeDisabled = (
    isRecurringTemplate
    || projectTask
    || task.dateMode === 'range'
    || isCompleted
    || isFutureSingleTask
    || acting
  );
  const postponeDisabledReason = projectTask || task.dateMode === 'range'
    ? '项目和范围任务请在完整编辑中调整排期'
    : isFutureSingleTask
      ? '任务日期晚于今天，无法推迟到明天'
      : undefined;
  const startFocusDisabled = isRecurringTemplate || isCompleted || acting;
  const startFocusDisabledReason = isRecurringTemplate
    ? '请从今日或日历中的具体重复日程发起专注'
    : undefined;
  const spentMinutes = Math.max(0, Math.round(Number.isFinite(task.timeSpent) ? (task.timeSpent as number) : 0));
  const estMinutes = Math.max(5, Math.round(Number.isFinite(task.estimatedTime) ? (task.estimatedTime as number) : 60));
  const focusPercent = Math.min(100, Math.round((spentMinutes / estMinutes) * 100));

  const mergePendingDrafts = mergePendingDraftsForBaseline;

  const runTaskUpdate = (nextTaskOrUpdater: Task | ((baseTask: Task) => Task)): Promise<boolean> => {
    const previousTask = latestTaskRef.current ?? task;
    const currentBase = mergePendingDrafts(previousTask);
    const resolvedNextTask = typeof nextTaskOrUpdater === 'function'
      ? nextTaskOrUpdater(currentBase)
      : nextTaskOrUpdater;
    latestTaskRef.current = resolvedNextTask;
    if (estDirtyRef.current && resolvedNextTask.estimatedTime !== previousTask.estimatedTime) {
      estDirtyRef.current = false;
    }

    const rollbackIfStillCurrent = () => {
      if (latestTaskRef.current === resolvedNextTask && previousTask) {
        latestTaskRef.current = previousTask;
        estDirtyRef.current = false;
        if (prevTaskIdRef.current === previousTask.id) {
          setTitleDraft(previousTask.title);
          setDescDraft(previousTask.description ?? '');
          setEstDraft(String(previousTask.estimatedTime ?? 60));
        }
      }
    };

    const execute = (): Promise<boolean> | boolean => {
      let maybeUpdate: boolean | void | Promise<boolean | void>;
      try {
        maybeUpdate = onTaskUpdateRef.current(resolvedNextTask);
      } catch (error) {
        rollbackIfStillCurrent();
        console.error('Failed to update task:', error);
        notifyMessage('error', '更新任务失败，请重试');
        return false;
      }
      const isThenable = Boolean(maybeUpdate && typeof (maybeUpdate as Promise<boolean | void>).then === 'function');
      if (!isThenable && !resolvedNextTask.occurrenceMeta) {
        if (maybeUpdate === false) {
          rollbackIfStillCurrent();
          return false;
        }
        return true;
      }
      return Promise.resolve(maybeUpdate)
        .then(async (result) => {
          if (result === false) {
            rollbackIfStillCurrent();
            return false;
          }
          if (resolvedNextTask.occurrenceMeta) {
            await onTaskRefreshRef.current();
          }
          return true;
        })
        .catch((error) => {
          rollbackIfStillCurrent();
          console.error('Failed to update task:', error);
          notifyMessage('error', '更新任务失败，请重试');
          return false;
        });
    };

    const targetTaskId = resolvedNextTask.id;
    const currentQueue = updateQueueByTaskRef.current.get(targetTaskId);
    if (!currentQueue) {
      const firstRun = execute();
      if (typeof firstRun === 'boolean') {
        return Promise.resolve(firstRun);
      }
      const tracked = firstRun.finally(() => {
        if (updateQueueByTaskRef.current.get(targetTaskId) === tracked) {
          updateQueueByTaskRef.current.delete(targetTaskId);
        }
      });
      updateQueueByTaskRef.current.set(targetTaskId, tracked);
      return tracked;
    }

    const chained: Promise<boolean> = currentQueue
      .catch(() => undefined)
      .then(() => execute())
      .finally(() => {
        if (updateQueueByTaskRef.current.get(targetTaskId) === chained) {
          updateQueueByTaskRef.current.delete(targetTaskId);
        }
      });
    updateQueueByTaskRef.current.set(targetTaskId, chained);
    return chained;
  };

  const commitTitle = () => {
    if (titleDebounceRef.current !== null) {
      window.clearTimeout(titleDebounceRef.current);
      titleDebounceRef.current = null;
    }
    const baseline = latestTaskRef.current ?? task;
    if (isRecurringTemplate) {
      setTitleDraft(baseline.title);
      return;
    }
    if (acting) {
      return;
    }
    const trimmed = sanitizeTaskTitle(titleDraftRef.current);
    if (!trimmed) {
      setTitleDraft(baseline.title);
      return;
    }
    if (trimmed !== titleDraftRef.current) {
      setTitleDraft(trimmed);
    }
    if (trimmed !== baseline.title) {
      void runTaskUpdate((base) => ({ ...base, title: trimmed }));
    }
  };

  const commitDescription = () => {
    if (descDebounceRef.current !== null) {
      window.clearTimeout(descDebounceRef.current);
      descDebounceRef.current = null;
    }
    const baseline = latestTaskRef.current ?? task;
    if (isRecurringTemplate) {
      setDescDraft(baseline.description ?? '');
      return;
    }
    if (acting) {
      return;
    }
    const nextDesc = descDraftRef.current;
    if (nextDesc !== (baseline.description ?? '')) {
      void runTaskUpdate((base) => ({ ...base, description: nextDesc || undefined }));
    }
  };

  const commitEstimatedTime = () => {
    const baseline = latestTaskRef.current ?? task;
    const baselineEst = Math.max(5, Math.round(baseline.estimatedTime ?? 60));
    if (isRecurringTemplate || acting) {
      estDirtyRef.current = false;
      setEstDraft(String(baselineEst));
      return;
    }
    if (!estDirtyRef.current) {
      setEstDraft(String(baselineEst));
      return;
    }
    const parsed = Number(estDraftRef.current);
    if (!Number.isFinite(parsed) || parsed < 5) {
      estDirtyRef.current = false;
      setEstDraft(String(baselineEst));
      return;
    }
    const clamped = Math.min(600, Math.round(parsed));
    setEstDraft(String(clamped));
    estDirtyRef.current = false;
    if (clamped !== baseline.estimatedTime) {
      void runTaskUpdate((base) => ({ ...base, estimatedTime: clamped }));
    }
  };

  const flushPendingDrafts = (): Task => {
    clearAutoSaveTimers();
    const baseline = latestTaskRef.current ?? task;
    if (isRecurringTemplate || actingTaskIdsRef.current.has(baseline.id)) {
      return baseline;
    }
    const merged = mergePendingDrafts(baseline);
    const changed =
      merged.title !== baseline.title
      || merged.description !== baseline.description
      || merged.estimatedTime !== baseline.estimatedTime;
    if (changed) {
      void runTaskUpdate(() => merged);
    }
    return merged;
  };

  const handleRequestClose = () => {
    flushPendingDrafts();
    onClose();
  };

  const handleRequestEdit = () => {
    const merged = flushPendingDrafts();
    onEdit(merged);
  };

  const handleToggleComplete = () => {
    if (isRecurringTemplate || actingTaskIdsRef.current.has(task.id)) return;
    const baseTask = latestTaskRef.current ?? task;
    const baseCompleted = projectTask
      ? getProjectStatus(baseTask, logicalDate, dayStartHour) === 'completed'
      : baseTask.status === 'completed';
    if (projectTask && baseCompleted && hasProjectReachedTarget(baseTask, logicalDate, dayStartHour)) {
      notifyMessage('warning', PROJECT_PROGRESS_FULL_BLOCK_MESSAGE);
      return;
    }
    const nextStatus: TaskStatus = baseCompleted ? 'todo' : 'completed';
    void runTaskUpdate((base) => ({ ...base, status: nextStatus }));
  };

  const handleStatusChange = async (value: string) => {
    const targetTaskId = task.id;
    if (isRecurringTemplate || actingTaskIdsRef.current.has(targetTaskId)) return;
    if (projectTask) {
      const currentTask = latestTaskRef.current ?? task;
      if (value !== 'completed' && hasProjectReachedTarget(currentTask, logicalDate, dayStartHour)) {
        notifyMessage('warning', PROJECT_PROGRESS_FULL_BLOCK_MESSAGE);
        return;
      }
      if (value === 'in_progress') {
        const startDate = resolveProjectStartDate(currentTask, dayStartHour);
        if (startDate && startDate > logicalDate) {
          notifyMessage('warning', '开始日期晚于今天时，项目状态不能设为进行中');
          return;
        }
      }
      setTaskActing(targetTaskId, true);
      try {
        const pendingQueue = updateQueueByTaskRef.current.get(targetTaskId);
        if (pendingQueue) {
          await pendingQueue.catch(() => undefined);
        }
        const result = await setProjectTaskStatus({
          taskId: targetTaskId,
          date: logicalDate,
          status: value as ProjectStatus,
        });
        if (result.changed) {
          await onTaskRefresh();
        }
      } catch {
        notifyMessage('error', '更新项目状态失败');
      } finally {
        setTaskActing(targetTaskId, false);
      }
      return;
    }

    void runTaskUpdate((base) => ({ ...base, status: value as TaskStatus }));
  };

  const handleQuadrantChange = (value: string) => {
    if (isRecurringTemplate || acting) return;
    void runTaskUpdate((base) => ({
      ...base,
      quadrant: (value || undefined) as TaskQuadrant | undefined,
    }));
  };

  const handleSceneChange = (value: string) => {
    if (isRecurringTemplate || acting) return;
    void runTaskUpdate((base) => ({
      ...base,
      scene: (value || undefined) as TaskScene | undefined,
    }));
  };

  const handlePlanDateChange = (nextDate: string) => {
    if (isRecurringTemplate || projectTask || task.dateMode === 'range' || acting) return;
    if (!nextDate) {
      if (isRecurringOccurrence) {
        notifyMessage('warning', '重复日程实例不能清空日期，如需取消请点击底部「跳过此次重复日程」');
        return;
      }
      void runTaskUpdate((base) => ({
        ...base,
        planDate: undefined,
        startDate: undefined,
        endDate: undefined,
      }));
      return;
    }
    void runTaskUpdate((base) => ({
      ...base,
      dateMode: 'single',
      startDate: nextDate,
      planDate: nextDate,
      endDate: undefined,
    }));
  };

  const handlePostponeToTomorrow = async () => {
    const targetTaskId = task.id;
    if (postponeDisabled || actingTaskIdsRef.current.has(targetTaskId)) return;
    setTaskActing(targetTaskId, true);
    try {
      const tomorrow = dayjs(logicalDate).add(1, 'day').format('YYYY-MM-DD');
      const ok = await runTaskUpdate((base) => ({
        ...base,
        dateMode: 'single',
        startDate: tomorrow,
        planDate: tomorrow,
        endDate: undefined,
        quadrant: base.quadrant === 'someday' ? 'q2' : base.quadrant,
      }));
      if (ok) {
        notifyMessage('success', '已推迟到明天');
      }
    } catch {
      notifyMessage('error', '推迟任务失败');
    } finally {
      setTaskActing(targetTaskId, false);
    }
  };

  const projectStartDate = projectTask ? resolveProjectStartDate(task, dayStartHour) : undefined;
  const isBeforeProjectStart = Boolean(
    projectTask && projectStartDate && projectStartDate > logicalDate,
  );
  const maxProjectDays = progressMetrics?.isDayProgress
    ? maxDaysInclusive(projectStartDate, logicalDate)
    : Infinity;
  const plusOneBlockedReason = isBeforeProjectStart
    ? '项目尚未开始，暂不能打卡'
    : progressMetrics?.isDayProgress && progressMetrics.currentBase >= maxProjectDays
      ? '今日天数已记录，明天可继续打卡'
      : undefined;
  const minusOneBlockedReason = isBeforeProjectStart
    ? '项目尚未开始，暂不能打卡'
    : progressMetrics
      ? progressMetrics.currentBase <= 0
        ? '当前进度已为 0'
        : progressMetrics.isTime && !progressMetrics.isDayProgress && progressMetrics.currentBase + toMinutes(-1, progressMetrics.unit) < 0
          ? `当前不足 1 ${progressMetrics.unit}，无法减少`
          : undefined
      : undefined;

  const handleProjectProgressDelta = async (delta: number) => {
    const targetTaskId = task.id;
    if (!projectTask || actingTaskIdsRef.current.has(targetTaskId)) return;
    if (delta > 0 && plusOneBlockedReason) {
      message?.info?.(plusOneBlockedReason);
      return;
    }
    if (delta < 0 && minusOneBlockedReason) {
      message?.info?.(minusOneBlockedReason);
      return;
    }
    setTaskActing(targetTaskId, true);
    try {
      const pendingQueue = updateQueueByTaskRef.current.get(targetTaskId);
      if (pendingQueue) {
        await pendingQueue.catch(() => undefined);
      }
      const result = await applyTaskProgress({
        taskId: targetTaskId,
        date: logicalDate,
        mode: 'delta',
        value: delta,
        source: 'manager',
        deltaNote: delta > 0 ? '详情边栏打卡' : '详情边栏调减进度',
      });
      if (result.changed) {
        message?.success?.(result.reopened ? '项目已重新开始，进度已更新' : '进度已更新');
        await onTaskRefresh();
      } else {
        message?.info?.('进度未变更，请确认项目日期与当前进度');
      }
    } catch {
      message?.error?.('更新进度失败');
    } finally {
      setTaskActing(targetTaskId, false);
    }
  };

  const handleStartFocus = () => {
    if (startFocusDisabled) return;
    const merged = flushPendingDrafts();
    window.dispatchEvent(new CustomEvent('start-focus-task', { detail: merged }));
  };

  const handleKeyDown: React.KeyboardEventHandler<HTMLElement> = (event) => {
    if (event.key !== 'Escape') return;
    if (event.repeat || event.defaultPrevented || isImeComposingEvent(event)) return;
    if (!event.currentTarget.contains(event.target as Node | null)) return;
    if (event.target instanceof HTMLSelectElement) return;
    if (hasVisibleAntdOverlay()) return;
    event.preventDefault();
    event.stopPropagation();
    handleRequestClose();
  };

  const kindBadge = projectTask
    ? PROJECT_KIND_META[getProjectKind(task)].label
    : (isRecurringTemplate ? '重复规则' : (isRecurringOccurrence ? '重复日程' : null));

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
          <span className="task-manager-inspector__collapse-hint">点空白处收起</span>
          <button
            type="button"
            className="task-manager-inspector__full-edit-btn"
            data-testid="task-manager-inspector-full-edit"
            onClick={handleRequestEdit}
          >
            <FigmaIcon name="edit" size={13} />
            <span>完整编辑</span>
          </button>
          <button
            type="button"
            className="task-manager-inspector__close-btn"
            data-testid="task-manager-inspector-close"
            aria-label="收起详情栏"
            title="收起详情栏（点击空白处或按 Esc）"
            onClick={handleRequestClose}
          >
            <FigmaIcon name="close" size={14} />
          </button>
        </div>
      </header>

      <div
        data-testid="task-manager-inspector-scroll"
        className={`task-manager-inspector__body ${bodyScrollbar.scrollbarClassName}`}
        onScroll={bodyScrollbar.handleScroll}
      >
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
            maxLength={MAX_TASK_TITLE_LENGTH}
            className="task-manager-inspector__title"
            aria-label="任务标题"
            placeholder="任务标题"
            value={titleDraft}
            readOnly={isRecurringTemplate || acting}
            onChange={(event) => {
              setTitleDraft(event.target.value);
              if (titleDebounceRef.current !== null) {
                window.clearTimeout(titleDebounceRef.current);
                titleDebounceRef.current = null;
              }
              if (!isRecurringTemplate && !acting) {
                titleDebounceRef.current = window.setTimeout(() => {
                  titleDebounceRef.current = null;
                  const trimmed = sanitizeTaskTitle(titleDraftRef.current);
                  const baseline = latestTaskRef.current;
                  if (baseline && trimmed && trimmed !== baseline.title) {
                    void runTaskUpdate((base) => ({ ...base, title: trimmed }));
                  }
                }, 450);
              }
            }}
            onBlur={commitTitle}
            onKeyDown={(event) => {
              if (isImeComposingEvent(event)) return;
              if (event.key === 'Enter') {
                event.currentTarget.blur();
              }
            }}
          />
        </div>

        <div
          className="task-manager-inspector__desc-wrap"
          aria-label="任务说明"
          onBlurCapture={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
              commitDescription();
            }
          }}
        >
          <Suspense fallback={<div className="task-manager-inspector__desc-loading">正在准备编辑器…</div>}>
            <MarkdownEditor
              value={descDraft}
              height="auto"
              preview={isRecurringTemplate ? 'preview' : 'live'}
              readOnly={isRecurringTemplate || acting}
              hideToolbar={isRecurringTemplate}
              collapsibleToolbar={!isRecurringTemplate}
              placeholder={isRecurringTemplate ? '重复规则任务请点击右上角「完整编辑」修改说明…' : '添加备注、复盘要点或子任务…'}
              onChange={(nextVal) => {
                const nextDesc = nextVal ?? '';
                descDraftRef.current = nextDesc;
                setDescDraft(nextDesc);
                if (descDebounceRef.current !== null) {
                  window.clearTimeout(descDebounceRef.current);
                  descDebounceRef.current = null;
                }
                if (!isRecurringTemplate && !acting) {
                  descDebounceRef.current = window.setTimeout(() => {
                    descDebounceRef.current = null;
                    const latestDesc = descDraftRef.current;
                    const baseline = latestTaskRef.current;
                    if (baseline && latestDesc !== (baseline.description ?? '')) {
                      void runTaskUpdate((base) => ({ ...base, description: latestDesc || undefined }));
                    }
                  }, 450);
                }
              }}
            />
          </Suspense>
        </div>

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
              {projectTask ? (
                <button
                  type="button"
                  className="task-manager-inspector__date-range-btn"
                  data-testid="task-manager-inspector-project-date"
                  onClick={handleRequestEdit}
                >
                  <span>{getProjectDateSummary(task, logicalDate, dayStartHour) || '设置项目日期'}</span>
                  <FigmaIcon name="edit" size={12} />
                </button>
              ) : task.dateMode === 'range' ? (
                <button
                  type="button"
                  className="task-manager-inspector__date-range-btn"
                  onClick={handleRequestEdit}
                >
                  <span>{task.startDate && task.endDate ? `${task.startDate} ~ ${task.endDate}` : '设置日期范围'}</span>
                  <FigmaIcon name="edit" size={12} />
                </button>
              ) : isRecurringTemplate ? (
                <button
                  type="button"
                  className="task-manager-inspector__date-range-btn"
                  onClick={handleRequestEdit}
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
                  required={isRecurringOccurrence}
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
                title={minusOneBlockedReason}
                disabled={acting || Boolean(minusOneBlockedReason)}
                onClick={() => void handleProjectProgressDelta(-1)}
              >
                <FigmaIcon name="minus" size={13} />
              </button>
              <button
                type="button"
                className="task-manager-inspector__proj-checkin"
                data-testid="task-manager-inspector-checkin"
                title={plusOneBlockedReason}
                disabled={acting || Boolean(plusOneBlockedReason)}
                onClick={() => void handleProjectProgressDelta(1)}
              >
                <FigmaIcon name="plus" size={13} />
                <span>{progressMetrics.unit ? `打卡 1 ${progressMetrics.unit}` : '打卡 1'}</span>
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
                onChange={(event) => {
                  estDirtyRef.current = true;
                  setEstDraft(event.target.value);
                }}
                onBlur={commitEstimatedTime}
                onKeyDown={(event) => {
                  if (isImeComposingEvent(event)) return;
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
              disabled={postponeDisabled}
              title={postponeDisabledReason}
              onClick={() => void handlePostponeToTomorrow()}
            >
              <FigmaIcon name="calendar-day" size={14} />
              <span>推迟到明天</span>
            </button>
            <button
              type="button"
              className="task-manager-inspector__focus-start"
              data-testid="task-manager-inspector-start-focus"
              disabled={startFocusDisabled}
              title={startFocusDisabledReason}
              onClick={handleStartFocus}
            >
              <FigmaIcon name="play" size={13} />
              <span>开始专注</span>
            </button>
          </div>
        </section>

        <footer className="task-manager-inspector__footer">
          <Popconfirm
            title={isRecurringOccurrence ? '确定跳过此次重复日程吗？' : '确定移入回收站吗？'}
            description={isRecurringOccurrence ? '仅跳过该日期的这一次日程，不影响重复规则和其他日期。' : '任务可在 7 天内从回收站恢复。'}
            onConfirm={() => {
              const deletingTaskId = task.id;
              clearAutoSaveTimers();
              skipFlushForTaskIdRef.current = deletingTaskId;
              return Promise.resolve(onDelete(task))
                .then((result) => {
                  if (result === false) {
                    if (skipFlushForTaskIdRef.current === deletingTaskId) {
                      skipFlushForTaskIdRef.current = null;
                    }
                    return;
                  }
                  if (prevTaskIdRef.current === deletingTaskId) {
                    onClose();
                  }
                })
                .catch((error) => {
                  if (skipFlushForTaskIdRef.current === deletingTaskId) {
                    skipFlushForTaskIdRef.current = null;
                  }
                  console.error('Failed to delete task:', error);
                  notifyMessage('error', '删除任务失败，请重试');
                });
            }}
            okText={isRecurringOccurrence ? '跳过此次' : '移入回收站'}
            cancelText="取消"
            okButtonProps={{ danger: true }}
            classNames={{ root: `${paperFloatingPanelClassNames.popconfirm} task-manager-paper-popconfirm` }}
          >
            <button
              type="button"
              className="task-manager-inspector__delete-btn"
              data-testid="task-manager-inspector-delete"
            >
              <FigmaIcon name="trash" size={14} />
              <span>{isRecurringOccurrence ? '跳过此次重复日程' : '移入回收站'}</span>
            </button>
          </Popconfirm>
        </footer>
      </div>
    </aside>
  );
};

export default TaskManagerInspectorPanel;
