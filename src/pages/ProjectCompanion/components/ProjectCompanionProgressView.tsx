import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { App, Popconfirm } from 'antd';
import dayjs from 'dayjs';
import { isImeComposingEvent } from '../../../utils/interactionGuards';
import { DSButton, DSGhostButton, DSInput, FigmaIcon } from '../../../components/design-system';
import type { ProgressRecord, Task } from '../../../types';
import PaperEmptyState from './PaperEmptyState';
import { PaperPopover, paperFloatingPanelClassNames } from '../../../components/paper';
import { applyTaskProgress, softDeleteProgressRecord } from '../../../commands/taskProgress';
import { softDeleteTask } from '../../../commands/tasks';
import { getUnitTypeForTask } from '../../../services/progressRecords';
import {
  getProjectStatus,
  isProjectTask,
  resolveProjectStartDate,
} from '../../../services/projectRules';
import { resolveTaskProgressMetrics } from '../../../services/taskProgressMetrics';
import { maxDaysInclusive } from '../../../utils/dayCountProgress';
import { diffCalendarDaysUtc } from '../../../utils/logicalDate';
import { useLogicalToday } from '../../../hooks/useLogicalToday';
import { MAX_SAFE_PROGRESS_VALUE, fromMinutes, toMinutes } from '../../../utils/progressTime';
import { useProjectCompanionToast } from '../pcToastContext';
import { PcFeedRow, PcRailEmptyLine, PcRailGroup, PcRailItem } from './ProjectCompanionLeftRail';
import projectGlyph from '../../../assets/decarding/project.png';

type ProgressFilter = 'all' | 'in_progress' | 'paused' | 'not_started' | 'completed';

type ProjectCompanionProgressViewProps = {
  tasks: Task[];
  progressRecords: ProgressRecord[];
  onTaskRefresh: () => void;
  onView: (task: Task) => void;
  onCreateProject: () => void;
  onEditProject: (task: Task) => void;
  stepOverrides?: Record<string, number>;
  lastSavedStep?: { taskId: string; step: number; seq: number } | null;
  dayStartHour?: number;
  logicalTodayStr?: string;
  active?: boolean;
  railNode?: HTMLElement | null;
  railVisible?: boolean;
  progressSource?: NonNullable<ProgressRecord['source']>;
};

const formatDate = (value?: string): string => {
  if (!value) return '';
  const parsed = dayjs(value);
  return parsed.isValid() ? parsed.format('YYYY.MM.DD') : value;
};

/** 原型行徽标：推进方式（原型行 24921-24923、33478：计数推进/时长累计/天数坚持）。 */
const advanceKindLabel = (task: Task): string => {
  const config = task.progressConfig;
  if (!config) return '计数推进';
  if (config.unit === '天') return '天数坚持';
  if (config.type === 'time') return '时长累计';
  return '计数推进';
};

const formatRecordDate = (value: string): string => {
  const parsed = dayjs(value);
  return parsed.isValid() ? parsed.format('MM.DD') : value;
};

const formatRecordValue = (record: ProgressRecord, task?: Task): { value: number; unit: string } => {
  if (record.unitType === 'minute') {
    const unit = task?.progressConfig?.type === 'time' && task.progressConfig.unit === '小时'
      ? '小时'
      : '分钟';
    return {
      value: fromMinutes(record.delta, unit),
      unit,
    };
  }
  if (record.unitType === 'day') {
    return {
      value: record.delta,
      unit: '天',
    };
  }
  const unit = task?.progressConfig?.type === 'count' && task.progressConfig.unit && task.progressConfig.unit !== '天'
    ? task.progressConfig.unit
    : '次';
  return {
    value: record.delta,
    unit,
  };
};

const formatDeltaText = (record: ProgressRecord, task?: Task): string => {
  const { value, unit } = formatRecordValue(record, task);
  return `${value > 0 ? '+' : ''}${value} ${unit}`;
};

const INVALID_TARGET_MESSAGE = '目标总量无效，请先编辑项目设置大于 0 的目标';

const hasInvalidTarget = (task: Task): boolean =>
  !Number.isFinite(task.progressConfig?.total) || (task.progressConfig?.total ?? 0) <= 0;

const isHourProject = (task: Task): boolean =>
  task.progressConfig?.type === 'time' && task.progressConfig.unit === '小时';

/** 行内步进器默认步长（原型行 33468：分钟型 30，其余 1）。 */
const defaultStepFor = (task: Task): number => (task.progressConfig?.unit === '分钟' ? 30 : 1);

/** 步进器加减幅度（原型行 33507：分钟型 ±15，小时型 ±0.5，其余 ±1）。 */
const stepDeltaFor = (task: Task): number => {
  if (task.progressConfig?.unit === '分钟') return 15;
  if (isHourProject(task)) return 0.5;
  return 1;
};

/** 自定义推进浮层快捷档位：按目标上限过滤并去重。 */
const quickAdvancePresetsFor = (task: Task): number[] => {
  if (isHourProject(task)) {
    const totalHours = task.progressConfig?.total || 1;
    const totalMinutes = Math.max(1, toMinutes(totalHours, '小时'));
    const base = [0.5, 1, 1.5, 2];
    const filtered = base.filter((value) => toMinutes(value, '小时') <= totalMinutes);
    return filtered.length > 0 ? filtered : [fromMinutes(totalMinutes, '小时')];
  }
  const total = Math.max(1, Math.round(task.progressConfig?.total || 1));
  const base = task.progressConfig?.unit === '分钟' ? [15, 30, 45, 60] : [1, 2, 3, 5];
  const filtered = base.filter((value) => value <= total);
  return filtered.length > 0 ? filtered : [1];
};

/** 详情区直点快捷推进档位：小时默认 +0.5/+1，分钟默认 +15/+30，计数/天数默认 +1/+5；按总量裁剪并合并自定义步长去重。 */
const detailQuickAdvanceAmountsFor = (task: Task, customStep?: number): number[] => {
  if (isHourProject(task)) {
    const totalHours = task.progressConfig?.total || 1;
    const totalMinutes = Math.max(1, toMinutes(totalHours, '小时'));
    const base = [0.5, 1];
    const candidates = customStep !== undefined ? [...base, customStep] : base;
    const dedupedMinutes = Array.from(
      new Set(
        candidates
          .map((value) => toMinutes(value, '小时'))
          .filter((minutes) => Number.isFinite(minutes))
          .map((minutes) => Math.min(totalMinutes, Math.max(1, minutes))),
      ),
    ).sort((left, right) => left - right);
    const resolved = dedupedMinutes.map((minutes) => fromMinutes(minutes, '小时'));
    return resolved.length > 0 ? resolved : [fromMinutes(Math.min(totalMinutes, 30), '小时')];
  }
  const isMinute = task.progressConfig?.unit === '分钟';
  const base = isMinute ? [15, 30] : [1, 5];
  const total = Math.max(1, Math.round(task.progressConfig?.total || 1));
  const candidates = customStep !== undefined ? [...base, customStep] : base;
  const deduped = Array.from(
    new Set(candidates.map((value) => Math.min(total, Math.max(1, Math.round(value))))),
  ).sort((left, right) => left - right);
  return deduped.length > 0 ? deduped : [1];
};

const ProjectCompanionProgressView: React.FC<ProjectCompanionProgressViewProps> = ({
  tasks,
  progressRecords,
  onTaskRefresh,
  onView,
  onCreateProject,
  onEditProject,
  stepOverrides,
  lastSavedStep,
  dayStartHour,
  logicalTodayStr,
  active = true,
  railNode = null,
  railVisible = false,
  progressSource = 'manager',
}) => {
  const { message } = App.useApp();
  const showPcToast = useProjectCompanionToast();
  const [filter, setFilter] = useState<ProgressFilter>('all');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  // 行内默认快捷步长为组件态（不落库；快捷编辑弹窗保存时通过 lastSavedStep 同步）。
  const [stepValues, setStepValues] = useState<Record<string, number>>({});
  const [customPopoverTaskId, setCustomPopoverTaskId] = useState<string | null>(null);
  const [customAmountDraft, setCustomAmountDraft] = useState<string>('1');
  const [noteValue, setNoteValue] = useState('');
  const [actingIds, setActingIds] = useState<Set<string>>(() => new Set());
  const actingIdsRef = useRef<Set<string>>(new Set());
  const hookLogicalToday = useLogicalToday(dayStartHour, { enabled: active && logicalTodayStr === undefined });
  const today = logicalTodayStr ?? hookLogicalToday;

  useEffect(() => {
    if (!active) {
      setCustomPopoverTaskId(null);
    }
  }, [active]);

  useEffect(() => {
    setCustomPopoverTaskId(null);
  }, [filter, today]);

  const projectTasks = useMemo(
    () => tasks.filter((task) => !task.deletedAt && !task.archived && isProjectTask(task)),
    [tasks],
  );
  const unitTypeByTaskId = useMemo(
    () => new Map(projectTasks.map((task) => [task.id, getUnitTypeForTask(task)] as const)),
    [projectTasks],
  );
  const sortedRecords = useMemo(() => progressRecords
    .filter((record) => !record.deletedAt && unitTypeByTaskId.get(record.taskId) === record.unitType)
    .slice()
    .sort((a, b) => {
      const aMs = Date.parse(a.createdAt);
      const bMs = Date.parse(b.createdAt);
      const aValid = Number.isFinite(aMs);
      const bValid = Number.isFinite(bMs);
      if (aValid && bValid) return bMs - aMs;
      if (aValid) return -1;
      if (bValid) return 1;
      return a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0;
    }), [progressRecords, unitTypeByTaskId]);

  const filteredTasks = useMemo(
    () => projectTasks.filter((task) => filter === 'all' || getProjectStatus(task, today, dayStartHour) === filter),
    [dayStartHour, projectTasks, filter, today],
  );

  const summary = useMemo(() => {
    let activeCount = 0;
    let pausedCount = 0;
    let notStartedCount = 0;
    let completedCount = 0;
    for (const task of projectTasks) {
      const status = getProjectStatus(task, today, dayStartHour);
      if (status === 'in_progress') activeCount += 1;
      else if (status === 'paused') pausedCount += 1;
      else if (status === 'not_started') notStartedCount += 1;
      else if (status === 'completed') completedCount += 1;
    }
    // 原型 KPI 2：按各项目完成率均值（原型行 33387-33389）。
    const percentValues = projectTasks
      .map((task) => resolveTaskProgressMetrics(task, today, dayStartHour)?.percent ?? 0);
    const avgPercent = percentValues.length
      ? Math.round(percentValues.reduce((acc, value) => acc + value, 0) / percentValues.length)
      : 0;
    return {
      activeCount,
      pausedCount,
      notStartedCount,
      completedCount,
      recordCount: sortedRecords.length,
      avgPercent,
    };
  }, [dayStartHour, projectTasks, sortedRecords, today]);

  const selectedTask = useMemo(() => (
    filteredTasks.find((task) => task.id === selectedId) || filteredTasks[0] || null
  ), [filteredTasks, selectedId]);

  // 选中行随筛选失效时回落到列表第一项（原型行 33534）。
  useEffect(() => {
    if (selectedTask && selectedTask.id !== selectedId) setSelectedId(selectedTask.id);
    if (!selectedTask && selectedId) setSelectedId(null);
  }, [selectedTask, selectedId]);

  useEffect(() => {
    setNoteValue('');
  }, [selectedId]);

  // 快编新建或编辑保存后，同步刷新会话态 stepValues 覆写旧值。
  useEffect(() => {
    if (!lastSavedStep) return;
    setStepValues((previous) => ({ ...previous, [lastSavedStep.taskId]: lastSavedStep.step }));
  }, [lastSavedStep]);

  const clampStepFor = (task: Task, raw: number) => {
    if (isHourProject(task)) {
      const totalHours = task.progressConfig?.total || 1;
      const maxMinutes = Math.max(1, Math.round(totalHours * 60));
      const requestedMinutes = raw <= 0 ? Math.min(maxMinutes, 30) : Math.max(1, Math.round(raw * 60));
      const clampedMinutes = Math.min(maxMinutes, requestedMinutes);
      return fromMinutes(clampedMinutes, '小时');
    }
    const total = Math.max(1, task.progressConfig?.total || 1);
    return Math.min(total, Math.max(1, Math.round(raw)));
  };

  const getStep = (task: Task) => {
    const current = stepValues[task.id] ?? stepOverrides?.[task.id] ?? defaultStepFor(task);
    return clampStepFor(task, current);
  };

  const getDayBlockMessage = (task: Task): string | null => {
    const startDate = resolveProjectStartDate(task, dayStartHour);
    const startDiff = startDate ? diffCalendarDaysUtc(today, startDate) : null;
    const isFutureStart = startDiff !== null
      ? startDiff > 0
      : Boolean(startDate && dayjs(today).isBefore(dayjs(startDate), 'day'));
    if (isFutureStart) return '项目尚未开始';
    if (task.progressConfig?.unit !== '天') return null;
    const maxDays = maxDaysInclusive(startDate, today);
    if (maxDays === 0) return '项目尚未开始';
    const metrics = resolveTaskProgressMetrics(task, today, dayStartHour);
    if ((metrics?.currentBase ?? 0) >= maxDays) return '今日天数已记录';
    return null;
  };

  const handleSelectFromFeed = (taskId: string) => {
    if (!filteredTasks.some((item) => item.id === taskId)) {
      setFilter('all');
    }
    setSelectedId(taskId);
  };

  const beginTaskAction = (taskId: string): boolean => {
    if (actingIdsRef.current.has(taskId)) return false;
    actingIdsRef.current.add(taskId);
    setActingIds(new Set(actingIdsRef.current));
    return true;
  };

  const endTaskAction = (taskId: string) => {
    actingIdsRef.current.delete(taskId);
    setActingIds(new Set(actingIdsRef.current));
  };

  const buildUndoProgressToastOptions = (
    task: Task,
    recordId: string | undefined,
    previousManualStatus: 'paused' | 'not_started' | null,
  ) => {
    if (!recordId) return undefined;
    return {
      actionLabel: '撤销',
      durationMs: 4500,
      onAction: async () => {
        if (!beginTaskAction(task.id)) {
          message.warning('正在保存其他操作，请稍后再试');
          return;
        }
        try {
          const undoResult = previousManualStatus
            ? await softDeleteProgressRecord(recordId, undefined, {
                restoreManualStatus: previousManualStatus,
              })
            : await softDeleteProgressRecord(recordId);
          if (undoResult.changed) {
            showPcToast(`已撤销「${task.title}」的本次推进`);
            onTaskRefresh();
          }
        } catch (error) {
          console.error('Failed to undo project progress:', error);
          message.error('撤销推进失败，请重试');
        } finally {
          endTaskAction(task.id);
        }
      },
    };
  };

  const handleAdvance = async (task: Task, overrideStep?: number) => {
    const status = getProjectStatus(task, today, dayStartHour);
    if (status === 'completed') return;
    if (hasInvalidTarget(task)) {
      showPcToast(INVALID_TARGET_MESSAGE);
      return;
    }
    const dayBlockMessage = getDayBlockMessage(task);
    if (dayBlockMessage) {
      showPcToast(dayBlockMessage);
      return;
    }
    if (!beginTaskAction(task.id)) return;
    setCustomPopoverTaskId(null);
    const previousManualStatus = task.projectMeta?.manualStatus ?? null;
    try {
      const step = overrideStep !== undefined
        ? clampStepFor(task, overrideStep)
        : getStep(task);
      const shouldResumeManualStatus = status === 'paused' || status === 'not_started';
      const result = await applyTaskProgress({
        taskId: task.id,
        date: today,
        mode: 'delta',
        value: step,
        source: progressSource,
        deltaNote: '快捷推进',
        ...(shouldResumeManualStatus ? { clearManualStatus: true } : {}),
      });
      if (!result.changed) {
        if (task.progressConfig?.unit === '天') showPcToast(getDayBlockMessage(task) ?? '今日天数已记录');
        return;
      }
      const applied = result.record
        ? formatRecordValue(result.record, task)
        : { value: step, unit: task.progressConfig?.unit || '次' };
      setSelectedId(task.id);
      showPcToast(
        `${task.title} 已推进 ${applied.value > 0 ? '+' : ''}${applied.value} ${applied.unit}`,
        buildUndoProgressToastOptions(task, result.record?.id, previousManualStatus),
      );
      onTaskRefresh();
    } catch (error) {
      console.error('Failed to advance project progress:', error);
      message.error('推进项目进度失败，请重试');
    } finally {
      endTaskAction(task.id);
    }
  };

  const openCustomPopover = (task: Task) => {
    setCustomAmountDraft(String(getStep(task)));
    setCustomPopoverTaskId(task.id);
  };

  const nudgeCustomAmountDraft = (task: Task, delta: number) => {
    const parsed = isHourProject(task)
      ? Number.parseFloat(customAmountDraft)
      : Number.parseInt(customAmountDraft, 10);
    const base = Number.isFinite(parsed) ? parsed : getStep(task);
    setCustomAmountDraft(String(clampStepFor(task, base + delta)));
  };

  const handleCustomAdvanceSubmit = (task: Task) => {
    if (hasInvalidTarget(task)) {
      showPcToast(INVALID_TARGET_MESSAGE);
      return;
    }
    const trimmed = customAmountDraft.trim();
    if (trimmed.length === 0) {
      message.warning('请输入有效的推进数量');
      return;
    }
    const parsed = Number(trimmed);
    if (!Number.isFinite(parsed)) {
      message.warning('请输入有效的推进数量');
      return;
    }
    if (parsed <= 0) {
      message.warning('推进数量必须大于 0');
      return;
    }

    if (isHourProject(task)) {
      const requestedMinutes = toMinutes(parsed, '小时');
      if (!Number.isFinite(requestedMinutes) || requestedMinutes <= 0) {
        message.warning('请输入有效的推进小时数（至少 1 分钟）');
        return;
      }
      const totalHours = task.progressConfig?.total || 1;
      const maxMinutes = Math.max(1, toMinutes(totalHours, '小时'));
      if (!Number.isFinite(maxMinutes) || requestedMinutes > maxMinutes || parsed > MAX_SAFE_PROGRESS_VALUE) {
        message.warning(`单次推进数量不能超过目标总量（${totalHours} 小时）`);
        return;
      }
      void handleAdvance(task, parsed);
      return;
    }

    if (!Number.isInteger(parsed)) {
      message.warning('当前项目只能输入整数推进数量');
      return;
    }

    const maxTotal = Math.max(1, Math.round(task.progressConfig?.total || 1));
    const unitLabel = task.progressConfig?.unit || '次';
    if (parsed > maxTotal || parsed > MAX_SAFE_PROGRESS_VALUE) {
      message.warning(`单次推进数量不能超过目标总量（${maxTotal} ${unitLabel}）`);
      return;
    }

    if (task.progressConfig?.unit === '天') {
      const startDate = resolveProjectStartDate(task, dayStartHour);
      const maxDays = maxDaysInclusive(startDate, today);
      const currentBase = resolveTaskProgressMetrics(task, today, dayStartHour)?.currentBase ?? 0;
      if (Number.isFinite(maxDays) && currentBase + parsed > maxDays) {
        message.warning('超出截至今日可累计的天数上限');
        return;
      }
    }

    void handleAdvance(task, parsed);
  };

  const handleNoteSubmit = async (task: Task) => {
    const status = getProjectStatus(task, today, dayStartHour);
    if (status === 'completed') return;
    if (hasInvalidTarget(task)) {
      showPcToast(INVALID_TARGET_MESSAGE);
      return;
    }
    const dayBlockMessage = getDayBlockMessage(task);
    if (dayBlockMessage) {
      showPcToast(dayBlockMessage);
      return;
    }
    if (!beginTaskAction(task.id)) return;
    const note = noteValue.trim();
    const previousManualStatus = task.projectMeta?.manualStatus ?? null;
    try {
      const step = getStep(task);
      const shouldResumeManualStatus = status === 'paused' || status === 'not_started';
      const result = await applyTaskProgress({
        taskId: task.id,
        date: today,
        mode: 'delta',
        value: step,
        source: progressSource,
        deltaNote: note || '快捷推进',
        ...(shouldResumeManualStatus ? { clearManualStatus: true } : {}),
      });
      if (!result.changed) {
        if (task.progressConfig?.unit === '天') showPcToast(getDayBlockMessage(task) ?? '今日天数已记录');
        return;
      }
      const applied = result.record
        ? formatRecordValue(result.record, task)
        : { value: step, unit: task.progressConfig?.unit || '次' };
      setNoteValue('');
      showPcToast(
        `已记录推进 ${applied.value > 0 ? '+' : ''}${applied.value} ${applied.unit}`,
        buildUndoProgressToastOptions(task, result.record?.id, previousManualStatus),
      );
      onTaskRefresh();
    } catch (error) {
      console.error('Failed to record project note:', error);
      message.error('记录推进备注失败，请重试');
    } finally {
      endTaskAction(task.id);
    }
  };

  const handleDelete = async (task: Task) => {
    if (!beginTaskAction(task.id)) return;
    try {
      const result = await softDeleteTask(task.id);
      if (!result.changed) return;
      if (selectedId === task.id) setSelectedId(null);
      showPcToast(`已删除「${task.title}」`);
      onTaskRefresh();
    } catch (error) {
      console.error('Failed to delete project:', error);
      message.error('删除项目失败，请重试');
    } finally {
      endTaskAction(task.id);
    }
  };

  const renderRail = () => {
    if (!railNode || !railVisible) return null;
    const totalProj = projectTasks.length;
    const activeProj = summary.activeCount;
    const pausedProj = summary.pausedCount;
    const notStartedProj = summary.notStartedCount;
    const doneProj = summary.completedCount;
    return createPortal(
      <>
        <PcRailGroup label="项目状态" count={`${totalProj} 项`} ariaLabel="项目状态筛选">
          <PcRailItem icon="pc-all" label="全部项目" count={totalProj} pressed={filter === 'all'} onSelect={() => setFilter('all')} />
          <PcRailItem icon="bolt" label="进行中" count={activeProj} pressed={filter === 'in_progress'} onSelect={() => setFilter('in_progress')} />
          <PcRailItem icon="pause" label="搁置" count={pausedProj} pressed={filter === 'paused'} onSelect={() => setFilter('paused')} />
          <PcRailItem icon="clock-circle" label="未开始" count={notStartedProj} pressed={filter === 'not_started'} onSelect={() => setFilter('not_started')} />
          <PcRailItem icon="check" label="已完成" count={doneProj} pressed={filter === 'completed'} onSelect={() => setFilter('completed')} />
        </PcRailGroup>
        <PcRailGroup label="近期推进流水" count={`${sortedRecords.length} 条`}>
          <div className="pc-rail__feed" data-testid="project-companion-progress-feed">
            {sortedRecords.length === 0 ? (
              <PcRailEmptyLine text="暂无推进记录" />
            ) : sortedRecords.slice(0, 7).map((record) => {
              const task = projectTasks.find((item) => item.id === record.taskId);
              if (!task) return null;
              return (
                <PcFeedRow
                  key={record.id}
                  date={formatRecordDate(record.date)}
                  title={task.title}
                  value={formatDeltaText(record, task)}
                  negative={record.delta < 0}
                  selected={selectedTask?.id === task.id}
                  onSelect={() => handleSelectFromFeed(task.id)}
                />
              );
            })}
          </div>
        </PcRailGroup>
      </>,
      railNode,
    );
  };

  const selectedRecords = selectedTask
    ? sortedRecords.filter((record) => record.taskId === selectedTask.id)
    : [];
  const selectedMetrics = selectedTask ? resolveTaskProgressMetrics(selectedTask, today, dayStartHour) : null;
  const selectedDone = selectedTask ? getProjectStatus(selectedTask, today, dayStartHour) === 'completed' : false;
  const selectedDayBlockMessage = selectedTask ? getDayBlockMessage(selectedTask) : null;
  // 无截止日期时不显示「截止」段（原型格式「截止 X · 已完成 a / b 单位」）。
  const selectedDuePrefix = selectedTask?.endDate ? `截止 ${formatDate(selectedTask.endDate)} · ` : '';

  return (
    <section
      id="project-companion-panel-progress"
      className="project-companion-progress-panel"
      role="tabpanel"
      aria-label="进度项目"
      data-testid="project-companion-progress-view"
      data-material="paper"
    >
      <div className="pc-stage-head">
        <div className="pc-stage-head__title">
          <img className="board-glyph" src={projectGlyph} alt="" draggable={false} />
          <h2>进度项目</h2>
        </div>
        <span className="pc-stage-head__meta">当前展示 {filteredTasks.length} / {projectTasks.length} 项</span>
      </div>

      {projectTasks.length === 0 ? (
        <PaperEmptyState
          icon="metricTasks"
          density="full"
          className="project-companion-progress-view__empty"
          testId="project-companion-progress-empty"
          title="还没有项目型任务"
          description="创建第一个项目后，这里会展示总体推进率和最近记录。"
          action={(
            <DSButton icon="plus" onClick={onCreateProject}>
              创建第一个项目
            </DSButton>
          )}
        />
      ) : (
        <>
          <div className="pc-kpi-strip" style={{ '--kpi-cols': '4' } as React.CSSProperties} aria-label="进度项目核心指标">
            <div className="pc-kpi-cell is-accent">
              <span>进行中</span>
              <strong data-testid="project-companion-progress-active-count">{summary.activeCount}<em>项</em></strong>
              <small>共 {projectTasks.length} 个项目</small>
            </div>
            <div className="pc-kpi-cell">
              <span>总体推进</span>
              <strong data-testid="project-companion-progress-avg-percent">{summary.avgPercent}<em>%</em></strong>
              <small>按各项目完成率均值</small>
            </div>
            <div className="pc-kpi-cell">
              <span>推进记录</span>
              <strong data-testid="project-companion-progress-record-count">{summary.recordCount}<em>条</em></strong>
              <small>近期持续更新</small>
            </div>
            <div className="pc-kpi-cell">
              <span>已完成</span>
              <strong data-testid="project-companion-progress-completed-count">{summary.completedCount}<em>项</em></strong>
              <small>{summary.completedCount ? '已收口达标' : '继续推进中'}</small>
            </div>
          </div>

          <div className="pc-subhead">
            <span className="pc-subhead__title"><FigmaIcon name="list-unordered" size={14} aria-hidden />阶段项目清单</span>
            <span className="pc-subhead__meta">{filteredTasks.length} 项</span>
          </div>

          <div className="pc-proj-list" data-testid="project-companion-progress-projects">
            {filteredTasks.length === 0 ? (
              <div className="pc-empty">
                <div>当前筛选下没有项目</div>
                <div style={{ marginBlockStart: 10 }}>
                  <DSButton size="sm" mode="outlined" intent="solid" onClick={() => setFilter('all')}>
                    查看全部项目
                  </DSButton>
                </div>
              </div>
            ) : filteredTasks.map((task) => {
              const metrics = resolveTaskProgressMetrics(task, today, dayStartHour);
              const status = getProjectStatus(task, today, dayStartHour);
              const done = status === 'completed';
              const invalidTarget = hasInvalidTarget(task);
              const dayBlockMessage = getDayBlockMessage(task);
              const isTaskActing = actingIds.has(task.id);
              const rowControlsDisabled = done || invalidTarget || Boolean(dayBlockMessage) || isTaskActing;
              const disabledReason = invalidTarget ? INVALID_TARGET_MESSAGE : dayBlockMessage;
              const step = getStep(task);
              const unit = metrics?.unit || '次';
              const stepDelta = stepDeltaFor(task);
              const quickPresets = quickAdvancePresetsFor(task);
              const isCustomPopoverOpen = customPopoverTaskId === task.id;
              const dueText = task.endDate ? ` · 截止 ${formatDate(task.endDate)}` : '';
              const badgeClassName = status === 'completed'
                ? ' is-done'
                : status === 'paused'
                  ? ' is-paused'
                  : status === 'not_started'
                    ? ' is-not-started'
                    : '';
              const badgeText = status === 'completed'
                ? '已完成'
                : status === 'paused'
                  ? '搁置'
                  : status === 'not_started'
                    ? '未开始'
                    : advanceKindLabel(task);
              return (
                <div
                  className={`pc-proj-row${selectedTask?.id === task.id ? ' is-selected' : ''}`}
                  key={task.id}
                  tabIndex={0}
                  aria-current={selectedTask?.id === task.id ? 'true' : undefined}
                  data-testid="project-companion-progress-row"
                  data-proj-id={task.id}
                  onClick={(event) => {
                    const target = event.target as HTMLElement;
                    if (target.closest('button, input')) return;
                    setSelectedId(task.id);
                  }}
                  onKeyDown={(event) => {
                    const target = event.target as HTMLElement;
                    if (target.closest('button, input')) return;
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault();
                      setSelectedId(task.id);
                    }
                  }}
                >
                  <span className="pc-proj-row__bar" style={{ background: task.color || 'var(--p-accent)' }} />
                  <div className="pc-proj-row__main">
                    <div className="pc-proj-row__top">
                      <div className="pc-proj-row__title-wrap">
                        <span className="pc-proj-row__title">{task.title}</span>
                        <span className={`pc-proj-row__badge${badgeClassName}`}>{badgeText}</span>
                        {invalidTarget ? (
                          <span className="pc-proj-row__badge is-not-started">目标未设置</span>
                        ) : null}
                      </div>
                      <span className="pc-proj-row__meta">{metrics?.currentDisplay ?? 0} / {metrics?.totalDisplay ?? 0} {metrics?.unit || '次'}{dueText}</span>
                    </div>
                    <div className="pc-proj-row__progress">
                      <div className="pc-proj-row__track">
                        <span
                          className="pc-proj-row__fill"
                          style={{ inlineSize: `${metrics?.percent ?? 0}%`, background: task.color || 'var(--p-accent)' }}
                        />
                      </div>
                      <span className="pc-proj-row__pct">{metrics?.percent ?? 0}%</span>
                    </div>
                  </div>
                  <div className="pc-proj-row__actions">
                    {done ? (
                      <DSButton
                        size="sm"
                        mode="secondary"
                        className="pc-proj-advance-btn is-done"
                        disabled
                        data-testid={`project-companion-quick-advance-${task.id}`}
                      >
                        已完成
                      </DSButton>
                    ) : (
                      <div
                        className="pc-proj-advance-group"
                        onClick={(event) => event.stopPropagation()}
                      >
                        <DSButton
                          size="sm"
                          mode="primary"
                          className="pc-proj-advance-btn pc-proj-advance-btn--split-main"
                          disabled={rowControlsDisabled}
                          title={disabledReason ?? `点击立即推进 ${step} ${unit}`}
                          aria-label={`推进 ${task.title} +${step} ${unit}`}
                          data-testid={`project-companion-quick-advance-${task.id}`}
                          onClick={() => void handleAdvance(task)}
                        >
                          +{step} {unit}
                        </DSButton>
                        <PaperPopover
                          trigger="click"
                          placement="bottomRight"
                          arrow={false}
                          open={active && isCustomPopoverOpen && !rowControlsDisabled}
                          onOpenChange={(nextOpen) => {
                            if (rowControlsDisabled) return;
                            if (nextOpen) {
                              openCustomPopover(task);
                            } else {
                              setCustomPopoverTaskId((prev) => (prev === task.id ? null : prev));
                            }
                          }}
                          content={(
                            <div
                              className="pc-advance-popover"
                              data-testid={`project-companion-custom-advance-popover-${task.id}`}
                              onClick={(event) => event.stopPropagation()}
                            >
                              <div className="pc-advance-popover__presets" role="group" aria-label="快捷推进档位">
                                {quickPresets.map((preset) => (
                                  <DSButton
                                    key={preset}
                                    size="sm"
                                    mode="outlined"
                                    intent="solid"
                                    className="pc-advance-popover__preset-btn"
                                    disabled={rowControlsDisabled}
                                    onClick={() => void handleAdvance(task, preset)}
                                  >
                                    +{preset} {unit}
                                  </DSButton>
                                ))}
                              </div>
                              <form
                                className="pc-advance-popover__custom"
                                noValidate
                                onSubmit={(event) => {
                                  event.preventDefault();
                                  handleCustomAdvanceSubmit(task);
                                }}
                              >
                                <div className="pc-stepper">
                                  <button
                                    type="button"
                                    className="pc-stepper__btn"
                                    aria-label="减少自定义推进数量"
                                    disabled={rowControlsDisabled}
                                    onClick={() => nudgeCustomAmountDraft(task, -stepDelta)}
                                  >
                                    <FigmaIcon name="minus" size={12} aria-hidden />
                                  </button>
                                  <input
                                    type="number"
                                    className="pc-stepper__input"
                                    min={isHourProject(task) ? 0.5 : 1}
                                    step={isHourProject(task) ? '0.5' : '1'}
                                    max={Math.max(isHourProject(task) ? 0.5 : 1, task.progressConfig?.total || 1)}
                                    value={customAmountDraft}
                                    disabled={rowControlsDisabled}
                                    aria-label={`自定义推进数量 ${task.title}`}
                                    onChange={(event) => setCustomAmountDraft(event.target.value)}
                                    onKeyDown={(event) => {
                                      if (isImeComposingEvent(event)) {
                                        if (event.key === 'Enter') {
                                          event.preventDefault();
                                        }
                                        return;
                                      }
                                      if (event.key === 'Enter') {
                                        event.preventDefault();
                                        handleCustomAdvanceSubmit(task);
                                      }
                                    }}
                                  />
                                  <button
                                    type="button"
                                    className="pc-stepper__btn"
                                    aria-label="增加自定义推进数量"
                                    disabled={rowControlsDisabled}
                                    onClick={() => nudgeCustomAmountDraft(task, stepDelta)}
                                  >
                                    <FigmaIcon name="plus" size={12} aria-hidden />
                                  </button>
                                  <span className="pc-stepper__unit">{unit}</span>
                                </div>
                                <DSButton
                                  htmlType="submit"
                                  size="sm"
                                  mode="primary"
                                  disabled={rowControlsDisabled}
                                >
                                  确认推进
                                </DSButton>
                              </form>
                            </div>
                          )}
                        >
                          <DSButton
                            size="sm"
                            mode="primary"
                            iconOnly
                            icon="chevron-down"
                            className="pc-proj-advance-more"
                            disabled={rowControlsDisabled}
                            title={disabledReason ?? '选择其他推进数量'}
                            aria-label={`选择其他推进数量 ${task.title}`}
                            aria-haspopup="dialog"
                            aria-expanded={isCustomPopoverOpen}
                            data-testid={`project-companion-custom-advance-trigger-${task.id}`}
                          />
                        </PaperPopover>
                      </div>
                    )}
                    <DSButton
                      size="sm"
                      mode="outlined"
                      intent="solid"
                      icon="bolt"
                      disabled={isTaskActing}
                      onClick={(event) => {
                        event.stopPropagation();
                        window.dispatchEvent(new CustomEvent('start-focus-task', { detail: task }));
                      }}
                    >
                      去专注
                    </DSButton>
                    <DSGhostButton
                      size="sm"
                      iconOnly
                      icon="edit"
                      className="pc-icon-btn"
                      title="编辑项目"
                      aria-label={`编辑 ${task.title}`}
                      disabled={isTaskActing}
                      onClick={(event) => {
                        event.stopPropagation();
                        onEditProject(task);
                      }}
                    />
                    <Popconfirm
                      title="删除项目"
                      description="项目会移入回收站，推进记录保留。"
                      okText="删除"
                      cancelText="取消"
                      okButtonProps={{ danger: true, loading: isTaskActing, disabled: isTaskActing }}
                      classNames={{ root: paperFloatingPanelClassNames.popconfirm }}
                      onConfirm={() => handleDelete(task)}
                    >
                      <DSGhostButton
                        size="sm"
                        iconOnly
                        icon="trash"
                        intent="danger"
                        className="pc-icon-btn pc-icon-btn--danger"
                        title="删除项目"
                        aria-label={`删除 ${task.title}`}
                        disabled={isTaskActing}
                        onClick={(event) => event.stopPropagation()}
                      />
                    </Popconfirm>
                  </div>
                </div>
              );
            })}
          </div>

          {selectedTask ? (() => {
            const selectedActing = actingIds.has(selectedTask.id);
            const selectedInvalidTarget = hasInvalidTarget(selectedTask);
            const selectedDisabledReason = selectedInvalidTarget ? INVALID_TARGET_MESSAGE : selectedDayBlockMessage;
            const selectedControlsDisabled = selectedDone || selectedInvalidTarget || Boolean(selectedDayBlockMessage) || selectedActing;
            const selectedUnit = selectedMetrics?.unit || '次';
            const selectedQuickAmounts = detailQuickAdvanceAmountsFor(selectedTask, getStep(selectedTask));
            return (
            <section className="pc-detail-panel" aria-label="当前项目推进与记录" data-testid="project-companion-progress-detail">
              <div className="pc-detail-panel__head">
                <div className="pc-detail-panel__title-group">
                  <h3>{selectedTask.title}</h3>
                  <span>{selectedDuePrefix}已完成 {selectedMetrics?.currentDisplay ?? 0} / {selectedMetrics?.totalDisplay ?? 0} {selectedUnit}</span>
                </div>
                {/* 打开项目详情弹窗（含补录 / 完整编辑 / 删除头操作）；原型编辑弹窗由行内编辑钮承担。 */}
                <DSButton
                  size="sm"
                  mode="outlined"
                  intent="solid"
                  icon="edit"
                  className="pc-detail-edit-btn"
                  disabled={selectedActing}
                  onClick={() => onView(selectedTask)}
                >
                  项目详情
                </DSButton>
              </div>
              <form
                className="pc-note-bar"
                onSubmit={(event) => {
                  event.preventDefault();
                  void handleNoteSubmit(selectedTask);
                }}
              >
                <div
                  className="pc-note-bar__quick-group"
                  role="group"
                  aria-label="快捷推进进度"
                  data-testid="project-companion-detail-quick-advance-group"
                >
                  {selectedQuickAmounts.map((amount) => (
                    <DSButton
                      key={amount}
                      size="sm"
                      mode="outlined"
                      intent="themed"
                      className="pc-note-bar__quick-btn"
                      disabled={selectedControlsDisabled}
                      title={selectedDone ? '该项目已完成' : (selectedDisabledReason ?? `点击立即推进 +${amount} ${selectedUnit}`)}
                      data-testid={`project-companion-detail-quick-advance-${amount}`}
                      onClick={() => void handleAdvance(selectedTask, amount)}
                    >
                      +{amount} {selectedUnit}
                    </DSButton>
                  ))}
                </div>
                <DSInput
                  wrapperClassName="pc-note-bar__field"
                  className="pc-note-bar__input"
                  type="text"
                  value={noteValue}
                  disabled={selectedControlsDisabled}
                  aria-label="推进备注（选填）"
                  placeholder={selectedDone ? '该项目已完成' : (selectedDisabledReason ?? '备注（选填），例如：完成第 7 套完形与阅读')}
                  onChange={(event) => setNoteValue(event.target.value)}
                  onKeyDown={(event) => {
                    if (isImeComposingEvent(event) && event.key === 'Enter') {
                      event.preventDefault();
                    }
                  }}
                />
                <DSButton
                  htmlType="submit"
                  size="sm"
                  disabled={selectedControlsDisabled}
                  title={!selectedDone && selectedDisabledReason ? selectedDisabledReason : undefined}
                  icon="plus"
                >
                  记一次推进
                </DSButton>
              </form>

              <div className="pc-subhead">
                <span className="pc-subhead__title"><FigmaIcon name="clock" size={14} aria-hidden />本项目推进记录</span>
                <span className="pc-subhead__meta">{selectedRecords.length} 条</span>
              </div>
              <div className="pc-log-list">
                {selectedRecords.length ? selectedRecords.map((record) => (
                  <div className="pc-log-row" key={record.id} data-testid="project-companion-progress-log-row">
                    <span className="pc-log-row__date">{formatRecordDate(record.date)}</span>
                    <span className={`pc-log-row__delta${record.delta < 0 ? ' is-negative' : ''}`}>{formatDeltaText(record, selectedTask)}</span>
                    <span className="pc-log-row__note">{record.note || ''}</span>
                  </div>
                )) : (
                  <div className="pc-detail-empty-line">暂无推进记录</div>
                )}
              </div>
            </section>
            );
          })() : null}
        </>
      )}
      {renderRail()}
    </section>
  );
};

export default ProjectCompanionProgressView;
