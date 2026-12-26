import React, { useMemo, useState } from 'react';
import { App, InputNumber, Progress, Space, Typography } from 'antd';
import dayjs from 'dayjs';
import type { ProgressRecord, Task } from '../types';
import { applyTaskProgress } from '../commands/taskProgress';
import {
  PROJECT_KIND_META,
  PROJECT_STATUS_META,
  getProjectKind,
  getProjectStatus,
  resolveProjectStartDate,
} from '../services/projectRules';
import { resolveTaskProgressMetrics } from '../services/taskProgressMetrics';
import { maxDaysInclusive } from '../utils/dayCountProgress';
import { useLogicalToday } from '../hooks/useLogicalToday';
import {
  MAX_SAFE_PROGRESS_VALUE,
  getMaxProgressInputValue,
  isSafeProgressValue,
  toMinutes,
} from '../utils/progressTime';
import { PaperPopover } from './paper/Paper';
import { DSButton, DSSegmented, DSTag, FigmaIcon, type DSTagColor } from './design-system';
import { isImeComposingEvent } from '../utils/interactionGuards';
import './ProgressTaskItem.css';

const STATUS_TAG_COLOR_MAP: Record<string, DSTagColor> = {
  default: 'grey',
  processing: 'blue',
  warning: 'yellow',
  success: 'green',
};

const { Text } = Typography;
const TEXT = {
  overdue: '\u5ef6\u671f\u8fdb\u884c\u4e2d',
  start: '\u5f00\u59cb',
  editAbsolute: '\u4fee\u6539\u7d2f\u8ba1',
  editDelta: '\u6dfb\u52a0\u589e\u91cf',
  confirm: '\u786e\u8ba4',
  supplement: '\u8865\u5f55',
  editProgress: '\u4fee\u6539\u8fdb\u5ea6',
  progressValueOverflow: '输入数值超出允许范围',
};

interface ProgressTaskItemProps {
  task: Task;
  onUpdate: () => void;
  onStartFocus: (task: Task) => void;
  progressSource?: NonNullable<ProgressRecord['source']>;
  compact?: boolean;
  appearance?: 'paper';
  dayStartHour?: number;
}

const ProgressTaskItem: React.FC<ProgressTaskItemProps> = ({
  task,
  onUpdate,
  onStartFocus,
  progressSource = 'daily',
  compact = false,
  dayStartHour,
}) => {
  const { message } = App.useApp();
  const [isEditOpen, setIsEditOpen] = useState(false);
  const [editValue, setEditValue] = useState<number | null>(0);
  const [editMode, setEditMode] = useState<'absolute' | 'delta'>('absolute');
  const editorClassName = 'progress-task-inline-editor-paper';

  const config = task.progressConfig;
  const today = useLogicalToday(dayStartHour);
  const metrics = resolveTaskProgressMetrics(task, today, dayStartHour);
  const projectStatus = getProjectStatus(task, today, dayStartHour);
  const projectKind = getProjectKind(task);
  const unit = metrics?.unit || (config?.type === 'time' ? '\u5206\u949f' : '\u6b21');
  const totalDisplay = metrics?.totalDisplay ?? config?.total ?? 100;
  const currentBase = metrics?.currentBase ?? 0;
  const currentDisplay = metrics?.currentDisplay ?? 0;
  const percent = metrics?.percent ?? 0;
  const isCompleted = projectStatus === 'completed';
  const startDate = resolveProjectStartDate(task, dayStartHour);
  const isDayProgress = metrics?.isDayProgress ?? config?.unit === '\u5929';
  const maxDays = isDayProgress ? maxDaysInclusive(startDate, today) : Infinity;
  const isBeforeStart = isDayProgress && maxDays === 0;
  const reachedDayLimit = isDayProgress && maxDays > 0 && currentBase >= maxDays;
  const isDayBlocked = isBeforeStart || reachedDayLimit;
  const dayBlockedMessage = isBeforeStart ? '项目尚未开始' : '今日天数已记录';
  const isTimeUnitProgress = Boolean(metrics?.isTime && !isDayProgress);
  const maxInlineTimeInput = getMaxProgressInputValue(unit, isTimeUnitProgress);
  const maxInlineCountInput = isDayProgress && Number.isFinite(maxDays) ? maxDays : MAX_SAFE_PROGRESS_VALUE;
  const isOverdue =
    projectKind === 'stage' &&
    !!task.endDate &&
    dayjs(today).isAfter(dayjs(task.endDate), 'day') &&
    projectStatus === 'in_progress';

  const statusMeta = PROJECT_STATUS_META[projectStatus];
  const modeOptions = [
    { value: 'absolute' as const, label: TEXT.editAbsolute },
    { value: 'delta' as const, label: TEXT.editDelta },
  ];

  const subText = useMemo(() => {
    if (projectKind === 'continuous') return '\u6301\u7eed\u4e2d';
    if (isOverdue) return '\u5ef6\u671f\u8fdb\u884c\u4e2d';
    if (task.startDate && task.endDate) {
      return `${dayjs(task.startDate).format('MM-DD')} - ${dayjs(task.endDate).format('MM-DD')}`;
    }
    return task.startDate ? `${dayjs(task.startDate).format('MM-DD')} \u5f00\u59cb` : '';
  }, [isOverdue, projectKind, task.endDate, task.startDate]);

  const [isActing, setIsActing] = useState(false);
  const actingRef = React.useRef(false);
  const editRawTextRef = React.useRef<string | null>(null);

  const handleUpdateProgress = async (opts: { mode: 'absolute' | 'delta'; value: number }) => {
    if (actingRef.current) return;
    actingRef.current = true;
    setIsActing(true);
    try {
      const result = await applyTaskProgress({
        taskId: task.id,
        date: today,
        mode: opts.mode,
        value: opts.value,
        source: progressSource,
        absoluteNote: TEXT.editAbsolute,
        deltaNote: TEXT.editDelta,
      });
      if (!result.changed) {
        if (isDayProgress && isDayBlocked && (opts.mode === 'delta' ? opts.value > 0 : opts.value > currentBase)) {
          message.info(dayBlockedMessage);
        }
        return;
      }

      if (result.reopened) {
        message.info('\u9879\u76ee\u5df2\u91cd\u65b0\u5f00\u59cb\uff0c\u53ef\u7ee7\u7eed\u63a8\u8fdb');
      }
      onUpdate();
    } catch (error) {
      console.error('Failed to update task progress:', error);
      message.error('更新进度失败，请重试');
    } finally {
      actingRef.current = false;
      setIsActing(false);
    }
  };

  const openEditor = () => {
    editRawTextRef.current = null;
    setEditMode('absolute');
    setEditValue(currentDisplay);
    setIsEditOpen(true);
  };

  const handleEditModeChange = (nextMode: 'absolute' | 'delta') => {
    editRawTextRef.current = null;
    setEditMode(nextMode);
    setEditValue(nextMode === 'absolute' ? currentDisplay : null);
  };

  const handleConfirmInlineEdit = async () => {
    if (actingRef.current) return;
    const submittedMode = editMode;
    const maxInput = isTimeUnitProgress ? maxInlineTimeInput : maxInlineCountInput;
    const rawText = editRawTextRef.current;
    let submittedValue: number;

    if (rawText !== null) {
      const trimmed = rawText.trim();
      if (trimmed.length === 0) {
        message.warning('请输入有效的进度数值');
        return;
      }
      const parsedRaw = Number(trimmed);
      if (!Number.isFinite(parsedRaw)) {
        message.warning(/^[+-]?\d/.test(trimmed) ? TEXT.progressValueOverflow : '请输入有效的进度数值');
        return;
      }
      submittedValue = parsedRaw;
    } else if (typeof editValue === 'number' && Number.isFinite(editValue)) {
      submittedValue = editValue;
    } else {
      message.warning('请输入有效的进度数值');
      return;
    }

    if ((submittedMode === 'absolute' || !isTimeUnitProgress) && submittedValue < 0) {
      message.warning('进度数值不能为负数');
      return;
    }

    if (!isTimeUnitProgress && !Number.isInteger(submittedValue)) {
      message.warning('次数或天数进度只能输入整数');
      return;
    }

    if (isDayProgress) {
      if (isDayBlocked && submittedValue > currentBase) {
        message.info(dayBlockedMessage);
        return;
      }
      if (Number.isFinite(maxInlineCountInput) && submittedValue > maxInlineCountInput) {
        message.warning(`不能超过当前累计天数上限（${maxInlineCountInput} 天）`);
        return;
      }
    }

    if (Math.abs(submittedValue) > maxInput) {
      message.warning(TEXT.progressValueOverflow);
      return;
    }

    const convertedValue = isTimeUnitProgress
      ? toMinutes(submittedValue, unit)
      : submittedValue;
    const projectedBase = submittedMode === 'absolute'
      ? convertedValue
      : currentBase + convertedValue;
    if (projectedBase < 0) {
      message.warning('扣减后累计进度不能小于 0');
      return;
    }
    if (
      !isSafeProgressValue(convertedValue)
      || !Number.isFinite(projectedBase)
      || projectedBase > MAX_SAFE_PROGRESS_VALUE
    ) {
      message.warning(TEXT.progressValueOverflow);
      return;
    }

    editRawTextRef.current = null;
    setIsEditOpen(false);
    setEditValue(submittedMode === 'delta' ? null : currentDisplay);
    await handleUpdateProgress({ mode: submittedMode, value: submittedValue });
  };

  return (
    <div
      className={`progress-task-item${compact ? ' progress-task-item--compact' : ''}`}
      style={compact ? undefined : {
        padding: compact ? 0 : '12px 16px',
        background: compact ? 'transparent' : (isCompleted ? 'var(--lm-ds-fill-1)' : 'var(--lm-ds-bg-secondary)'),
        borderRadius: compact ? 0 : 12,
        marginBottom: compact ? 0 : 8,
        border: compact ? '0' : '1px solid var(--lm-ds-border-separator)',
        opacity: isCompleted ? 0.8 : 1,
      }}
    >
      {!compact ? <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 8 }}>
        <div style={{ position: 'relative', width: 32, height: 32, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
          <Progress type="circle" percent={percent} size={32} showInfo={false} strokeColor={isCompleted ? 'var(--lm-ds-success-base)' : 'var(--lm-ds-theme-base)'} />
          <div style={{ position: 'absolute', fontSize: 10, fontWeight: 700 }}>{percent}%</div>
        </div>

        <div style={{ flex: 1, minWidth: 0 }}>
          <button
            type="button"
            className={`progress-task-item__title-btn${isCompleted ? ' is-completed' : ''}`}
            style={isCompleted ? { textDecoration: 'line-through' } : undefined}
            onClick={() => window.dispatchEvent(new CustomEvent('open-task-detail', { detail: task }))}
          >
            {task.title}
          </button>

          <Space size={[6, 6]} wrap style={{ marginBottom: 6 }}>
            <DSTag color="blue" size="sm">{PROJECT_KIND_META[projectKind].label}</DSTag>
            <DSTag color={STATUS_TAG_COLOR_MAP[statusMeta.color] ?? 'grey'} size="sm">{statusMeta.label}</DSTag>
            {isOverdue && <DSTag color="yellow" size="sm">{TEXT.overdue}</DSTag>}
          </Space>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Progress percent={percent} size="small" showInfo={false} strokeColor={isCompleted ? 'var(--lm-ds-success-base)' : 'var(--lm-ds-theme-base)'} />
            <Text type="secondary" style={{ fontSize: 12, whiteSpace: 'nowrap' }}>
              {currentDisplay} / {totalDisplay} {unit}
            </Text>
          </div>

          {subText && (
            <div style={{ fontSize: 11, color: 'var(--lm-ds-label-tertiary)', marginTop: 4 }}>
              {subText}
            </div>
          )}
        </div>
      </div> : null}

      <div className="progress-task-item__actions" style={compact ? undefined : { display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
        {isTimeUnitProgress ? (
          <Space className="progress-task-item__time-actions">
            <DSButton
              size="sm"
              intent="solid"
              mode="outlined"
              icon={<FigmaIcon name="play-circle-filled" size={14} style={{ color: 'var(--lm-ds-theme-base)' }} />}
              onClick={() => onStartFocus(task)}
              disabled={isCompleted}
            >
              {TEXT.start}
            </DSButton>
            <PaperPopover
              content={
                <div className={`${editorClassName} ${editorClassName}--time`}>
                  <div className="progress-task-inline-editor-paper__modes" data-testid="progress-task-inline-edit-mode-switch">
                    <DSSegmented
                      fixedWidth
                      size="sm"
                      options={modeOptions}
                      value={editMode}
                      onChange={handleEditModeChange}
                      aria-label="补录方式"
                    />
                  </div>
                  <div className={`${editorClassName}__row`}>
                    <InputNumber
                      value={editValue}
                      min={editMode === 'absolute' ? 0 : -maxInlineTimeInput}
                      max={maxInlineTimeInput}
                      changeOnBlur={false}
                      placeholder={editMode === 'delta' ? '请输入增量' : undefined}
                      aria-label={editMode === 'absolute' ? TEXT.editAbsolute : TEXT.editDelta}
                      onInput={(text) => {
                        editRawTextRef.current = text;
                      }}
                      onChange={(value) => setEditValue(typeof value === 'number' && Number.isFinite(value) ? value : null)}
                      onStep={() => {
                        editRawTextRef.current = null;
                      }}
                      onPressEnter={(event) => {
                        if (isImeComposingEvent(event)) return;
                        void handleConfirmInlineEdit();
                      }}
                      style={{ width: '100%' }}
                    />
                  </div>
                  <DSButton
                    intent="themed"
                    mode="primary"
                    size="sm"
                    loading={isActing}
                    disabled={isActing}
                    className={`${editorClassName}__actions`}
                    onClick={() => void handleConfirmInlineEdit()}
                  >
                    {TEXT.confirm}
                  </DSButton>
                </div>
              }
              title={TEXT.supplement}
              trigger="click"
              open={isEditOpen && !isActing}
              onOpenChange={(nextOpen) => {
                if (nextOpen && !actingRef.current) openEditor();
                else setIsEditOpen(false);
              }}
            >
              <DSButton size="sm" intent="solid" mode="outlined" icon="clock-circle" disabled={isActing} aria-label="project-supplement-trigger">
                {TEXT.supplement}
              </DSButton>
            </PaperPopover>
          </Space>
        ) : (
          <div className="progress-task-item__count-actions">
            <DSButton size="sm" intent="solid" mode="outlined" iconOnly aria-label={`减少${task.title}进度`} icon="minus" onClick={() => void handleUpdateProgress({ mode: 'delta', value: -1 })} disabled={currentBase <= 0 || isActing} />
            <PaperPopover
              content={
                <div className={`${editorClassName} ${editorClassName}--count`}>
                  <div className={`${editorClassName}__row`}>
                    <InputNumber
                      min={0}
                      max={maxInlineCountInput}
                      changeOnBlur={false}
                      precision={0}
                      aria-label={`修改${task.title}进度数值`}
                      value={editValue}
                      onInput={(text) => {
                        editRawTextRef.current = text;
                      }}
                      onChange={(value) => setEditValue(typeof value === 'number' && Number.isFinite(value) ? value : null)}
                      onStep={() => {
                        editRawTextRef.current = null;
                      }}
                      onPressEnter={(event) => {
                        if (isImeComposingEvent(event)) return;
                        void handleConfirmInlineEdit();
                      }}
                    />
                    <DSButton
                      intent="themed"
                      mode="primary"
                      size="sm"
                      loading={isActing}
                      disabled={isActing}
                      className={`${editorClassName}__actions`}
                      onClick={() => void handleConfirmInlineEdit()}
                    >
                      {TEXT.confirm}
                    </DSButton>
                  </div>
                </div>
              }
              title={TEXT.editProgress}
              trigger="click"
              open={isEditOpen && !isActing}
              onOpenChange={(nextOpen) => {
                if (nextOpen && !actingRef.current) openEditor();
                else setIsEditOpen(false);
              }}
            >
              <DSButton size="sm" intent="solid" mode="outlined" iconOnly disabled={isActing} aria-label={`修改${task.title}进度`} icon="edit" />
            </PaperPopover>
            <DSButton
              size="sm"
              intent="solid"
              mode="outlined"
              iconOnly
              aria-label={`增加${task.title}进度`}
              title={isDayBlocked ? dayBlockedMessage : undefined}
              disabled={isDayBlocked || isActing}
              icon="plus"
              onClick={() => void handleUpdateProgress({ mode: 'delta', value: 1 })}
            />
          </div>
        )}
      </div>
    </div>
  );
};

export default ProgressTaskItem;
