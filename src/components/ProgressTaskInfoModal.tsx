import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  App,
  Descriptions,
  Divider,
  Dropdown,
  InputNumber,
  Popconfirm,
  Progress,
  Space,
  Typography,
} from 'antd';
import dayjs from 'dayjs';
import { isImeComposingEvent } from '../utils/interactionGuards';
import { diffCalendarDaysUtc } from '../utils/logicalDate';
import type { MenuProps } from 'antd';
import type { ProjectStatus, Task } from '../types';
import { applyTaskProgress, setProjectTaskStatus } from '../commands/taskProgress';
import { softDeleteTask } from '../commands/tasks';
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
import MarkdownEditor from './MarkdownEditor';
import { PaperModal, paperFloatingPanelClassNames } from './paper';
import type { PaperModalAction } from './paper';
import { DSButton, DSSegmented, DSTag, FigmaIcon, type DSTagColor } from './design-system';
import './ProgressTaskInfoModal.css';

const TAG_COLOR_MAP: Record<string, DSTagColor> = {
  default: 'grey',
  processing: 'blue',
  warning: 'yellow',
  success: 'green',
  blue: 'blue',
  geekblue: 'blue',
};

const toDSTagColor = (raw?: string): DSTagColor => (raw ? TAG_COLOR_MAP[raw] ?? 'grey' : 'grey');

const { Text } = Typography;
const TEXT = {
  minuteUnit: '\u5206\u949f',
  countUnit: '\u6b21',
  continuousProject: '\u6301\u7eed\u578b\u9879\u76ee',
  continuousActive: '\u6301\u7eed\u4e2d',
  reopened: '\u9879\u76ee\u5df2\u91cd\u65b0\u5f00\u59cb\uff0c\u53ef\u7ee7\u7eed\u63a8\u8fdb',
  movedToTrash: '\u9879\u76ee\u5df2\u79fb\u81f3\u56de\u6536\u7ad9',
  editProject: '\u7f16\u8f91\u9879\u76ee',
  deleteProject: '\u5220\u9664\u9879\u76ee',
  deleteProjectConfirm: '\u786e\u5b9a\u5220\u9664\u6b64\u9879\u76ee\u5417\uff1f',
  projectStatus: '\u9879\u76ee\u72b6\u6001',
  changeProjectStatus: '\u5207\u6362\u9879\u76ee\u72b6\u6001',
  dateRange: '\u65f6\u95f4\u8303\u56f4',
  currentProgress: '\u5f53\u524d\u8fdb\u5ea6',
  updatedAt: '\u66f4\u65b0\u65f6\u95f4',
  supplement: '\u8865\u5f55',
  supplementSuccess: '\u8865\u5f55\u6210\u529f',
  editAbsolute: '\u4fee\u6539\u7d2f\u8ba1',
  editDelta: '\u6dfb\u52a0\u589e\u91cf',
  newTotal: '\u65b0\u7684\u7d2f\u8ba1',
  increment: '\u589e\u52a0',
  confirm: '\u786e\u5b9a',
  cancel: '\u53d6\u6d88',
  projectDescription: '\u9879\u76ee\u8bf4\u660e',
  progressFullBlock: '进度已满，如需重新开启请先调低进度或调大目标',
  futureStartCannotInProgress: '项目尚未到达开始日期，暂无法设为进行中',
  resumedToNotStartedBeforeStart: '已恢复自动排期，项目尚未到达开始日期，当前为未开始',
  beforeStart: '项目尚未开始',
  dayLimitReached: '今日天数已记录',
  progressValueOverflow: '输入数值超出允许范围',
};

const PROJECT_STATUS_BUTTON_META: Record<ProjectStatus, { accent: string; border: string; background: string }> = {
  not_started: {
    accent: 'var(--lm-ds-label-secondary)',
    border: 'var(--lm-ds-border)',
    background: 'var(--lm-ds-fill-1)',
  },
  in_progress: {
    accent: 'var(--lm-ds-theme-on-bg)',
    border: 'var(--lm-ds-theme-border)',
    background: 'var(--lm-ds-theme-bg)',
  },
  paused: {
    accent: 'var(--lm-ds-warning-on-bg)',
    border: 'var(--lm-ds-warning-border)',
    background: 'var(--lm-ds-warning-bg)',
  },
  completed: {
    accent: 'var(--lm-ds-success-on-bg)',
    border: 'var(--lm-ds-success-border)',
    background: 'var(--lm-ds-success-bg)',
  },
};

type Props = {
  open: boolean;
  task: Task | null;
  onClose: () => void;
  onEdit: (task: Task) => void;
  todayDate?: string;
  dayStartHour?: number;
  onChanged?: () => void;
  readonly?: boolean;
  stackLevel?: 1 | 2;
};

const ProgressTaskInfoModal: React.FC<Props> = ({
  open,
  task,
  onClose,
  onEdit,
  todayDate,
  dayStartHour,
  onChanged,
  readonly = false,
  stackLevel = 1,
}) => {
  const { message } = App.useApp();
  const [currentTask, setCurrentTask] = useState<Task | null>(task);
  const [isActing, setIsActing] = useState(false);
  const actingRef = useRef(false);
  const lastSubmittedCountRef = useRef<number | null>(null);
  const supplementRawTextRef = useRef<string | null>(null);
  const countRawTextRef = useRef<string | null>(null);
  const [isStatusMenuOpen, setIsStatusMenuOpen] = useState(false);
  const [isSupplementOpen, setIsSupplementOpen] = useState(false);
  const [supplementMode, setSupplementMode] = useState<'absolute' | 'delta'>('absolute');
  const [supplementValue, setSupplementValue] = useState<number | null>(0);
  const [countDraft, setCountDraft] = useState<number | null>(0);

  const liveLogicalToday = useLogicalToday(dayStartHour, { enabled: open && !todayDate });
  const effectiveToday = todayDate || liveLogicalToday;

  useEffect(() => {
    setCurrentTask(task);
  }, [open, task]);

  useEffect(() => {
    if (!open) {
      setIsStatusMenuOpen(false);
      setIsSupplementOpen(false);
      return;
    }
    setIsStatusMenuOpen(false);
    setIsSupplementOpen(false);
  }, [open, task?.id]);

  const config = currentTask?.progressConfig;
  const progressMetrics = currentTask ? resolveTaskProgressMetrics(currentTask, effectiveToday, dayStartHour) : null;
  const isTime = progressMetrics?.isTime ?? false;
  const unit = progressMetrics?.unit || (config?.type === 'time' ? TEXT.minuteUnit : TEXT.countUnit);
  const projectStatus = currentTask ? getProjectStatus(currentTask, effectiveToday, dayStartHour) : 'not_started';
  const projectKind = currentTask ? getProjectKind(currentTask) : 'stage';
  const currentBase = progressMetrics?.currentBase ?? 0;
  const currentDisplay = progressMetrics?.currentDisplay ?? 0;
  const percent = progressMetrics?.percent ?? 0;
  const hasReachedTarget = Boolean(
    progressMetrics && progressMetrics.totalBase > 0 && progressMetrics.currentBase >= progressMetrics.totalBase,
  );
  const startDate = currentTask ? resolveProjectStartDate(currentTask, dayStartHour) : undefined;
  const startDiff = startDate ? diffCalendarDaysUtc(effectiveToday, startDate) : null;
  const isFutureStart = startDiff !== null && startDiff > 0;
  const isDayProgress = progressMetrics?.isDayProgress ?? config?.unit === '天';
  const maxDays = isDayProgress ? maxDaysInclusive(startDate, effectiveToday) : Infinity;
  const isBeforeStart = isFutureStart || (isDayProgress && maxDays === 0);
  const reachedDayLimit = isDayProgress && maxDays > 0 && currentBase >= maxDays;
  const isDayBlocked = isBeforeStart || reachedDayLimit;
  const dayBlockedMessage = isBeforeStart ? TEXT.beforeStart : TEXT.dayLimitReached;
  const maxSupplementInput = getMaxProgressInputValue(unit, isTime && !isDayProgress);
  const maxCountInput = isDayProgress && Number.isFinite(maxDays)
    ? Math.max(currentBase, maxDays)
    : MAX_SAFE_PROGRESS_VALUE;
  const statusButtonMeta = PROJECT_STATUS_BUTTON_META[projectStatus];

  useEffect(() => {
    setCountDraft(currentBase);
    lastSubmittedCountRef.current = currentBase;
    countRawTextRef.current = null;
  }, [currentBase, currentTask?.id, open]);

  const statusMenuItems: MenuProps['items'] = (Object.keys(PROJECT_STATUS_META) as ProjectStatus[]).map((status) => ({
    key: status,
    label: (
      <span className="project-status-menu-label">
        <span
          className="project-status-menu-dot"
          style={{ background: PROJECT_STATUS_BUTTON_META[status].accent }}
        />
        {PROJECT_STATUS_META[status].label}
      </span>
    ),
  }));

  const statusMenu: MenuProps = {
    selectable: true,
    selectedKeys: [projectStatus],
    items: statusMenuItems,
    onClick: ({ key }) => {
      setIsStatusMenuOpen(false);
      void handleStatusChange(key as ProjectStatus);
    },
  };

  const subText = useMemo(() => {
    if (!currentTask) return '-';
    if (projectKind === 'continuous') return TEXT.continuousProject;
    if (currentTask.startDate && currentTask.endDate) return `${currentTask.startDate} ~ ${currentTask.endDate}`;
    return currentTask.startDate || '-';
  }, [currentTask, projectKind]);

  const handleDelete = async () => {
    if (!currentTask || actingRef.current) return;
    actingRef.current = true;
    try {
      setIsActing(true);
      const result = await softDeleteTask(currentTask.id);
      if (result.changed) {
        message.success(TEXT.movedToTrash);
      }
      onClose();
      onChanged?.();
    } catch (error) {
      console.error('Failed to delete project:', error);
      message.error('删除项目失败，请重试');
    } finally {
      actingRef.current = false;
      setIsActing(false);
    }
  };

  const handleStatusChange = async (nextStatus: ProjectStatus) => {
    if (!currentTask || actingRef.current) return;
    if (readonly) return;
    if (nextStatus === projectStatus) {
      setIsStatusMenuOpen(false);
      return;
    }

    if (nextStatus !== 'completed' && hasReachedTarget) {
      message.warning(TEXT.progressFullBlock);
      return;
    }

    actingRef.current = true;
    try {
      setIsActing(true);
      const result = await setProjectTaskStatus({
        taskId: currentTask.id,
        date: effectiveToday,
        status: nextStatus,
      });
      if (!result.changed || !result.task) {
        if (nextStatus !== 'completed' && hasReachedTarget) {
          message.warning(TEXT.progressFullBlock);
        } else if (nextStatus === 'in_progress' && isFutureStart) {
          message.info(TEXT.futureStartCannotInProgress);
        }
        return;
      }
      setCurrentTask(result.task);
      if (
        nextStatus === 'in_progress'
        && isFutureStart
        && result.task.projectMeta?.status === 'not_started'
      ) {
        message.info(TEXT.resumedToNotStartedBeforeStart);
      }
      onChanged?.();
    } catch (error) {
      console.error('Failed to change project status:', error);
      message.error('更新项目状态失败，请重试');
    } finally {
      actingRef.current = false;
      setIsActing(false);
    }
  };

  const handleOpenSupplement = () => {
    if (readonly || actingRef.current) return;
    if (!currentTask?.progressConfig) return;
    if (isBeforeStart) {
      message.info(TEXT.beforeStart);
      return;
    }
    supplementRawTextRef.current = null;
    setSupplementMode('absolute');
    setSupplementValue(currentDisplay);
    setIsSupplementOpen(true);
  };

  const handleSubmitSupplement = async () => {
    if (!isSupplementOpen || !currentTask?.progressConfig || actingRef.current) return;

    const rawText = supplementRawTextRef.current;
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
    } else if (typeof supplementValue === 'number' && Number.isFinite(supplementValue)) {
      submittedValue = supplementValue;
    } else {
      message.warning('请输入有效的进度数值');
      return;
    }

    const isTimeDuration = isTime && !isDayProgress;
    if ((supplementMode === 'absolute' || !isTimeDuration) && submittedValue < 0) {
      message.warning('进度数值不能为负数');
      return;
    }

    if (!isTimeDuration && !Number.isInteger(submittedValue)) {
      message.warning('次数或天数进度只能输入整数');
      return;
    }

    if (Math.abs(submittedValue) > maxSupplementInput) {
      message.warning(TEXT.progressValueOverflow);
      return;
    }

    const convertedValue = isTimeDuration
      ? toMinutes(submittedValue, unit)
      : submittedValue;
    if (isTimeDuration && supplementMode === 'delta' && submittedValue !== 0 && convertedValue === 0) {
      message.warning('增量过小，换算为分钟后为 0，请增大数值');
      return;
    }
    const projectedBase = supplementMode === 'absolute'
      ? convertedValue
      : currentBase + convertedValue;
    if (projectedBase < 0) {
      message.warning('扣减后累计进度不能小于 0');
      return;
    }
    if (isBeforeStart && projectedBase !== currentBase) {
      message.info(TEXT.beforeStart);
      return;
    }
    if (isDayProgress) {
      if (isDayBlocked && projectedBase > currentBase) {
        message.info(dayBlockedMessage);
        return;
      }
      if (Number.isFinite(maxDays) && projectedBase > currentBase && projectedBase > maxDays) {
        message.warning(`不能超过当前累计天数上限（${maxDays} 天）`);
        return;
      }
    }
    if (
      !isSafeProgressValue(convertedValue)
      || !Number.isFinite(projectedBase)
      || projectedBase > MAX_SAFE_PROGRESS_VALUE
    ) {
      message.warning(TEXT.progressValueOverflow);
      return;
    }

    actingRef.current = true;
    try {
      setIsActing(true);
      const result = await applyTaskProgress({
        taskId: currentTask.id,
        date: effectiveToday,
        mode: supplementMode,
        value: submittedValue,
        source: 'detail',
        absoluteNote: TEXT.editAbsolute,
        deltaNote: TEXT.editDelta,
      });
      if (!result.changed || !result.task) {
        if (isDayProgress && isDayBlocked && projectedBase > currentBase) {
          message.info(dayBlockedMessage);
        }
        setIsSupplementOpen(false);
        return;
      }

      setCurrentTask(result.task);
      if (result.reopened) {
        message.info(TEXT.reopened);
      }
      message.success(TEXT.supplementSuccess);
      onChanged?.();

      supplementRawTextRef.current = null;
      setIsSupplementOpen(false);
    } catch (error) {
      console.error('Failed to supplement project progress:', error);
      message.error('补录进度失败，请重试');
    } finally {
      actingRef.current = false;
      setIsActing(false);
    }
  };

  const handleCountQuickChange = async (nextCount: number) => {
    if (!currentTask?.progressConfig || actingRef.current) return;
    if (readonly) return;

    const resetDraft = () => {
      setCountDraft(currentBase);
      lastSubmittedCountRef.current = currentBase;
      countRawTextRef.current = null;
    };

    if (typeof nextCount !== 'number' || !Number.isFinite(nextCount)) {
      message.warning('请输入有效的进度数值');
      resetDraft();
      return;
    }

    if (nextCount < 0) {
      message.warning('进度数值不能为负数');
      resetDraft();
      return;
    }

    if (!Number.isInteger(nextCount)) {
      message.warning('次数或天数进度只能输入整数');
      resetDraft();
      return;
    }

    if (isBeforeStart && nextCount !== currentBase) {
      message.info(TEXT.beforeStart);
      resetDraft();
      return;
    }

    if (isDayProgress) {
      if (isDayBlocked && nextCount > currentBase) {
        message.info(dayBlockedMessage);
        resetDraft();
        return;
      }
      if (Number.isFinite(maxDays) && nextCount > currentBase && nextCount > maxDays) {
        message.warning(`不能超过当前累计天数上限（${maxDays} 天）`);
        resetDraft();
        return;
      }
    }

    if (nextCount > MAX_SAFE_PROGRESS_VALUE) {
      message.warning(TEXT.progressValueOverflow);
      resetDraft();
      return;
    }

    const normalizedNext = nextCount;
    lastSubmittedCountRef.current = normalizedNext;
    countRawTextRef.current = null;
    actingRef.current = true;

    try {
      setIsActing(true);
      const result = await applyTaskProgress({
        taskId: currentTask.id,
        date: effectiveToday,
        mode: 'absolute',
        value: normalizedNext,
        source: 'detail',
        absoluteNote: TEXT.editAbsolute,
      });
      if (!result.changed || !result.task) {
        if (isDayProgress && isDayBlocked && normalizedNext > currentBase) {
          message.info(dayBlockedMessage);
        }
        setCountDraft(currentBase);
        lastSubmittedCountRef.current = currentBase;
        return;
      }

      setCurrentTask(result.task);
      if (result.reopened) {
        message.info(TEXT.reopened);
      }
      onChanged?.();
    } catch (error) {
      console.error('Failed to update project progress:', error);
      message.error('更新进度失败，请重试');
      setCountDraft(currentBase);
      lastSubmittedCountRef.current = currentBase;
    } finally {
      actingRef.current = false;
      setIsActing(false);
    }
  };

  const commitCountDraft = async () => {
    if (actingRef.current) return;
    const rawText = countRawTextRef.current;
    let candidate: number | null;
    if (rawText !== null) {
      const trimmed = rawText.trim();
      if (trimmed.length === 0) {
        setCountDraft(currentBase);
        countRawTextRef.current = null;
        return;
      }
      const parsedRaw = Number(trimmed);
      if (!Number.isFinite(parsedRaw)) {
        message.warning(/^[+-]?\d/.test(trimmed) ? TEXT.progressValueOverflow : '请输入有效的进度数值');
        setCountDraft(currentBase);
        lastSubmittedCountRef.current = currentBase;
        countRawTextRef.current = null;
        return;
      }
      candidate = parsedRaw;
    } else {
      candidate = countDraft;
    }

    if (candidate === null) {
      setCountDraft(currentBase);
      countRawTextRef.current = null;
      return;
    }
    if (candidate < 0) {
      message.warning('进度数值不能为负数');
      setCountDraft(currentBase);
      lastSubmittedCountRef.current = currentBase;
      countRawTextRef.current = null;
      return;
    }
    if (!Number.isInteger(candidate)) {
      message.warning('次数或天数进度只能输入整数');
      setCountDraft(currentBase);
      lastSubmittedCountRef.current = currentBase;
      countRawTextRef.current = null;
      return;
    }
    if (isBeforeStart && candidate !== currentBase) {
      message.info(TEXT.beforeStart);
      setCountDraft(currentBase);
      lastSubmittedCountRef.current = currentBase;
      countRawTextRef.current = null;
      return;
    }
    if (isDayProgress) {
      if (isDayBlocked && candidate > currentBase) {
        message.info(dayBlockedMessage);
        setCountDraft(currentBase);
        lastSubmittedCountRef.current = currentBase;
        countRawTextRef.current = null;
        return;
      }
      if (Number.isFinite(maxDays) && candidate > currentBase && candidate > maxDays) {
        message.warning(`不能超过当前累计天数上限（${maxDays} 天）`);
        setCountDraft(currentBase);
        lastSubmittedCountRef.current = currentBase;
        countRawTextRef.current = null;
        return;
      }
    }
    if (candidate > MAX_SAFE_PROGRESS_VALUE) {
      message.warning(TEXT.progressValueOverflow);
      setCountDraft(currentBase);
      lastSubmittedCountRef.current = currentBase;
      countRawTextRef.current = null;
      return;
    }
    if (candidate === currentBase || candidate === lastSubmittedCountRef.current) {
      setCountDraft(lastSubmittedCountRef.current ?? currentBase);
      countRawTextRef.current = null;
      return;
    }
    await handleCountQuickChange(candidate);
  };

  if (!currentTask || !config) return null;

  const headerActions: PaperModalAction[] = readonly
    ? []
    : [
        {
          key: 'status',
          label: TEXT.changeProjectStatus,
          icon: <FigmaIcon name="chevron-down" size={14} />,
          onClick: () => undefined,
          disabled: isActing,
          wrapButton: (button) => (
            <Dropdown
              key="project-status-dropdown"
              menu={statusMenu}
              trigger={['click']}
              placement="bottomRight"
              classNames={{ root: paperFloatingPanelClassNames.dropdown }}
              open={isStatusMenuOpen}
              onOpenChange={(nextOpen) => {
                if (!isActing) {
                  setIsStatusMenuOpen(nextOpen);
                }
              }}
            >
              {button}
            </Dropdown>
          ),
        },
        {
          key: 'edit',
          label: TEXT.editProject,
          icon: <FigmaIcon name="edit" size={14} />,
          disabled: isActing,
          onClick: () => {
            if (!actingRef.current) onEdit(currentTask);
          },
        },
        {
          key: 'delete',
          label: TEXT.deleteProject,
          icon: <FigmaIcon name="trash" size={14} />,
          onClick: () => undefined,
          danger: true,
          loading: isActing,
          disabled: isActing,
          wrapButton: (button) => (
            <Popconfirm
              key="delete-confirm"
              title={TEXT.deleteProjectConfirm}
              onConfirm={handleDelete}
              okText={TEXT.deleteProject}
              cancelText={TEXT.cancel}
              okButtonProps={{ danger: true, loading: isActing, disabled: isActing }}
              classNames={{ root: paperFloatingPanelClassNames.popconfirm }}
            >
              {button}
            </Popconfirm>
          ),
        },
      ];

  return (
    <PaperModal
      open={open}
      title={currentTask.title}
      subtitle={readonly ? '只读查看' : undefined}
      onClose={onClose}
      closeDisabled={isActing}
      kind="detail"
      size="standard"
      width={780}
      headerActions={headerActions}
      closeLabel="关闭详情"
      readonly={readonly}
      stackLevel={stackLevel}
      dataTestId="progress-task-paper-modal"
      destroyOnHidden
    >
      <div className="progress-task-paper">
        <div className="progress-task-paper__summary">
          <div className="progress-task-paper__summary-row">
            <div className="progress-task-paper__title-group">
              <Space size={[8, 8]} wrap>
                <DSTag color="blue">{PROJECT_KIND_META[projectKind].label}</DSTag>
                <DSTag color={toDSTagColor(PROJECT_STATUS_META[projectStatus].color)}>{PROJECT_STATUS_META[projectStatus].label}</DSTag>
                {projectKind === 'continuous' && <DSTag color="themed">{TEXT.continuousActive}</DSTag>}
              </Space>
            </div>
          </div>
        </div>

        <div className="progress-task-paper__content">
          <Descriptions column={{ xs: 1, sm: 1, md: 2, lg: 2, xl: 2, xxl: 2 }} size="small">
            <Descriptions.Item
              label={<span className="project-detail-status-label">{TEXT.projectStatus}</span>}
              classNames={{
                label: 'project-detail-status-item-label',
                content: 'project-detail-status-item-content',
              }}
              styles={{
                label: { verticalAlign: 'middle' },
                content: { verticalAlign: 'middle' },
              }}
            >
              <div className="project-detail-status-cell">
                <span
                  className="project-detail-status-pill"
                  style={{
                    color: statusButtonMeta.accent,
                    borderColor: statusButtonMeta.border,
                    background: statusButtonMeta.background,
                  }}
                >
                  <span
                    className="project-detail-status-btn__dot"
                    style={{ background: statusButtonMeta.accent }}
                  />
                  {PROJECT_STATUS_META[projectStatus].label}
                </span>
              </div>
            </Descriptions.Item>
            <Descriptions.Item label={TEXT.dateRange}>{subText}</Descriptions.Item>
            <Descriptions.Item label={TEXT.currentProgress}>
              {currentDisplay} / {(progressMetrics?.totalDisplay ?? config?.total ?? 0)} {unit}
            </Descriptions.Item>
            <Descriptions.Item label={TEXT.updatedAt}>
              {currentTask.updatedAt ? dayjs(currentTask.updatedAt).format('YYYY-MM-DD HH:mm') : '-'}
            </Descriptions.Item>
          </Descriptions>

          <div className="progress-task-paper__progress">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
              <Text strong>{TEXT.currentProgress}</Text>
              <Text type="secondary">
                {currentDisplay} / {(progressMetrics?.totalDisplay ?? config?.total ?? 0)} {unit}
              </Text>
            </div>
            <Progress percent={percent} strokeColor={projectStatus === 'completed' ? 'var(--lm-ds-success-base)' : 'var(--lm-ds-theme-base)'} />

            {!readonly && (
              <div className="progress-task-paper__progress-actions">
                {isTime && !isDayProgress ? (
                  <DSButton
                    intent="solid"
                    mode="outlined"
                    icon="clock-circle"
                    title={isBeforeStart ? TEXT.beforeStart : undefined}
                    disabled={isActing || isBeforeStart}
                    onClick={handleOpenSupplement}
                    data-testid="project-detail-supplement-trigger"
                  >
                    {TEXT.supplement}
                  </DSButton>
                ) : (
                  <Space>
                    <DSButton
                      intent="solid"
                      mode="outlined"
                      iconOnly
                      icon="minus"
                      aria-label="减少项目进度"
                      title={isBeforeStart ? TEXT.beforeStart : undefined}
                      onClick={() => void handleCountQuickChange(currentBase - 1)}
                      disabled={currentBase <= 0 || isActing || isBeforeStart}
                    />
                    <InputNumber
                      min={0}
                      max={maxCountInput}
                      changeOnBlur={false}
                      precision={0}
                      aria-label="当前进度数值"
                      value={countDraft}
                      onInput={(text) => {
                        countRawTextRef.current = text;
                      }}
                      onChange={(value) => setCountDraft(typeof value === 'number' && Number.isFinite(value) ? value : null)}
                      onBlur={() => void commitCountDraft()}
                      onPressEnter={(event) => {
                        if (isImeComposingEvent(event)) return;
                        void commitCountDraft();
                      }}
                      onStep={(value) => {
                        countRawTextRef.current = null;
                        void handleCountQuickChange(value);
                      }}
                      style={{ width: 80 }}
                      disabled={isActing}
                    />
                    <DSButton
                      intent="solid"
                      mode="outlined"
                      iconOnly
                      icon="plus"
                      aria-label="增加项目进度"
                      title={isDayBlocked ? dayBlockedMessage : undefined}
                      onClick={() => void handleCountQuickChange(currentBase + 1)}
                      disabled={isActing || isDayBlocked}
                    />
                  </Space>
                )}
              </div>
            )}
          </div>

          <PaperModal
            title={TEXT.supplement}
            open={isSupplementOpen}
            onClose={() => setIsSupplementOpen(false)}
            closeDisabled={isActing}
            kind="form"
            size="compact"
            width={520}
            fixedFooter
            footer={(
              <div className="progress-task-supplement-paper__footer-actions">
                <DSButton
                  intent="solid"
                  mode="secondary"
                  disabled={isActing}
                  data-testid="progress-task-supplement-cancel"
                  onClick={() => setIsSupplementOpen(false)}
                >
                  {TEXT.cancel}
                </DSButton>
                <DSButton
                  intent="themed"
                  mode="primary"
                  data-testid="progress-task-supplement-confirm"
                  loading={isActing}
                  disabled={isActing}
                  onClick={() => void handleSubmitSupplement()}
                >
                  {TEXT.confirm}
                </DSButton>
              </div>
            )}
            dataTestId="progress-task-supplement-paper-modal"
            closeLabel="关闭补录"
            stackLevel={2}
            destroyOnHidden
          >
            <div className="progress-task-supplement-paper">
              <DSSegmented
                options={[
                  { value: 'absolute', label: TEXT.editAbsolute },
                  { value: 'delta', label: TEXT.editDelta },
                ]}
                value={supplementMode}
                disabled={isActing}
                onChange={(value) => {
                  supplementRawTextRef.current = null;
                  setSupplementMode(value);
                  setSupplementValue(value === 'absolute' ? currentDisplay : null);
                }}
                aria-label="补录方式"
                className="progress-task-supplement-paper__modes"
                data-testid="progress-task-supplement-mode-switch"
              />
              <div className="progress-task-supplement-paper__row">
                <div className="progress-task-supplement-paper__label">
                  {supplementMode === 'absolute' ? TEXT.newTotal : TEXT.increment}
                </div>
                <InputNumber
                  min={supplementMode === 'absolute' ? 0 : -maxSupplementInput}
                  max={isDayProgress && supplementMode === 'absolute' && Number.isFinite(maxDays) ? Math.max(currentBase, maxDays) : maxSupplementInput}
                  precision={unit === '小时' ? undefined : 0}
                  changeOnBlur={false}
                  disabled={isActing}
                  aria-label={supplementMode === 'absolute' ? TEXT.newTotal : TEXT.increment}
                  placeholder={supplementMode === 'delta' ? '请输入增量' : undefined}
                  value={supplementValue}
                  onInput={(text) => {
                    supplementRawTextRef.current = text;
                  }}
                  onChange={(value) => setSupplementValue(typeof value === 'number' && Number.isFinite(value) ? value : null)}
                  onStep={() => {
                    supplementRawTextRef.current = null;
                  }}
                  style={{ flex: 1 }}
                />
                <div className="progress-task-supplement-paper__unit">{unit}</div>
              </div>
            </div>
          </PaperModal>

          {currentTask.description?.trim() ? (
            <>
              <Divider style={{ margin: '12px 0' }} />
              <div className="progress-task-paper__description-wrap">
                <Text style={{ color: 'var(--lm-ds-label-tertiary)' }}>{TEXT.projectDescription}</Text>
                <div className="progress-task-paper__description">
                  <MarkdownEditor value={currentTask.description} onChange={() => undefined} preview="preview" height="auto" hideToolbar readOnly />
                </div>
              </div>
            </>
          ) : null}
        </div>
      </div>
    </PaperModal>
  );
};

export default ProgressTaskInfoModal;
