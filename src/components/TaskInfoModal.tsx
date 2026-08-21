import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  App,
  Button,
  Descriptions,
  Divider,
  InputNumber,
  Popconfirm,
  Progress,
  Space,
  Tag,
  Typography,
} from 'antd';
import {
  ClockCircleOutlined,
  DeleteOutlined,
  EditOutlined,
  MinusOutlined,
  PlusOutlined,
  RightOutlined,
} from '@ant-design/icons';
import dayjs from 'dayjs';
import { saveTask, softDeleteTask } from '../commands/tasks';
import { applyTaskProgress } from '../commands/taskProgress';
import { resolveTaskProgressMetrics } from '../services/taskProgressMetrics';
import type { Task } from '../types';
import { TASK_QUADRANTS, TASK_SCENES, TASK_STATUSES } from '../utils/constants';
import MarkdownEditor from './MarkdownEditor';
import GreenhouseSegmentedControl from './GreenhouseSegmentedControl';
import {
  GreenhouseModal,
  greenhouseModalFloatingPanelClassNames,
  type GreenhouseModalAction,
} from './greenhouse-modal';
import { IconLabel } from './generated-icons/IconLabel';

const { Text, Title } = Typography;

const WEEKDAY_TEXT = ['\u65e5', '\u4e00', '\u4e8c', '\u4e09', '\u56db', '\u4e94', '\u516d'];
const TEXT = {
  repeatTask: '\u91cd\u590d\u4efb\u52a1',
  everyDay: '\u6bcf\u5929',
  everyWeek: '\u6bcf\u5468',
  everyMonth: '\u6bcf\u6708',
  everyYear: '\u6bcf\u5e74',
  until: '\u622a\u81f3',
  taskMovedToTrash: '\u4efb\u52a1\u5df2\u79fb\u81f3\u56de\u6536\u7ad9',
  deleteFailed: '\u5220\u9664\u5931\u8d25',
  postponedToTomorrow: '\u5df2\u63a8\u8fdf\u5230\u660e\u5929',
  postponeFailed: '\u63a8\u8fdf\u5931\u8d25',
  progressUpdated: '\u8fdb\u5ea6\u5df2\u66f4\u65b0',
  progressUpdateFailed: '\u66f4\u65b0\u5931\u8d25',
  supplementSuccess: '\u8865\u5f55\u6210\u529f',
  supplementFailed: '\u8865\u5f55\u5931\u8d25',
  reopened: '\u9879\u76ee\u5df2\u91cd\u65b0\u5f00\u59cb\uff0c\u53ef\u7ee7\u7eed\u63a8\u8fdb',
  featuredTask: '\u7cbe\u9009\u4efb\u52a1',
  repeatedInstance: '\u91cd\u590d\u5b9e\u4f8b',
  editTask: '\u7f16\u8f91\u4efb\u52a1',
  postponeToTomorrow: '\u63a8\u8fdf\u5230\u660e\u5929',
  deleteTask: '\u5220\u9664\u4efb\u52a1',
  deleteConfirmTitle: '\u786e\u5b9a\u5220\u9664\u6b64\u4efb\u52a1\u5417\uff1f',
  deleteConfirmDescription: '\u4efb\u52a1\u5c06\u88ab\u79fb\u81f3\u56de\u6536\u7ad9\uff0c\u53ef\u5728 7 \u5929\u5185\u6062\u590d\u3002',
  delete: '\u5220\u9664',
  cancel: '\u53d6\u6d88',
  date: '\u65e5\u671f',
  time: '\u65f6\u95f4',
  estimatedTime: '\u9884\u4f30\u65f6\u95f4',
  spentTime: '\u5df2\u6295\u5165\u65f6\u95f4',
  createdAt: '\u521b\u5efa\u65f6\u95f4',
  updatedAt: '\u66f4\u65b0\u65f6\u95f4',
  currentProgress: '\u5f53\u524d\u8fdb\u5ea6',
  supplement: '\u8865\u5f55',
  confirm: '\u786e\u5b9a',
  editAbsolute: '\u4fee\u6539\u7d2f\u8ba1',
  editDelta: '\u6dfb\u52a0\u589e\u91cf',
  newTotal: '\u65b0\u7684\u7d2f\u8ba1',
  increment: '\u589e\u52a0',
  taskDescription: '\u4efb\u52a1\u63cf\u8ff0',
};

type Props = {
  open: boolean;
  task: Task | null;
  onClose: () => void;
  onEdit: (task: Task) => void;
  todayDate?: string;
  onChanged?: () => void;
  readonly?: boolean;
  stackLevel?: 1 | 2;
};

const TaskInfoModal: React.FC<Props> = ({
  open,
  task,
  onClose,
  onEdit,
  todayDate,
  onChanged,
  readonly = false,
  stackLevel = 1,
}) => {
  const { message } = App.useApp();
  const [currentTask, setCurrentTask] = useState<Task | null>(task);
  const [isActing, setIsActing] = useState(false);
  const [isSupplementOpen, setIsSupplementOpen] = useState(false);
  const [supplementMode, setSupplementMode] = useState<'absolute' | 'delta'>('absolute');
  const [supplementValue, setSupplementValue] = useState<number>(0);

  const effectiveToday = todayDate || dayjs().format('YYYY-MM-DD');

  useEffect(() => {
    setCurrentTask(task);
    setIsSupplementOpen(false);
  }, [open, task]);

  const primaryDate = useMemo(() => {
    if (!currentTask) return undefined;
    return currentTask.startDate || currentTask.planDate;
  }, [currentTask]);

  const canPostponeToTomorrow = useMemo(() => {
    if (!currentTask) return false;
    const mode = currentTask.dateMode || 'single';
    if (mode !== 'single') return false;
    if (!primaryDate) return false;
    return primaryDate === effectiveToday;
  }, [currentTask, effectiveToday, primaryDate]);

  const dateText = useMemo(() => {
    if (!currentTask) return '-';
    const mode = currentTask.dateMode || 'single';

    if (mode === 'range') {
      if (!currentTask.startDate || !currentTask.endDate) return '-';
      return `${currentTask.startDate} ~ ${currentTask.endDate}`;
    }

    if (mode === 'recurring') {
      const rule = currentTask.recurringRule;
      if (!rule) return TEXT.repeatTask;

      const freqMap: Record<string, string> = {
        daily: TEXT.everyDay,
        weekly: TEXT.everyWeek,
        monthly: TEXT.everyMonth,
        yearly: TEXT.everyYear,
      };
      const intervalUnitMap: Record<string, string> = {
        daily: '\u5929',
        weekly: '\u5468',
        monthly: '\u6708',
        yearly: '\u5e74',
      };

      const intervalText =
        rule.interval && rule.interval > 1
          ? `\u6bcf${rule.interval}${intervalUnitMap[rule.frequency] || ''}`
          : freqMap[rule.frequency] || TEXT.repeatTask;
      const byDayText =
        rule.frequency === 'weekly' && Array.isArray(rule.byDay) && rule.byDay.length > 0
          ? `\uff08${rule.byDay
              .map((day) => WEEKDAY_TEXT[day])
              .filter(Boolean)
              .map((day) => `\u5468${day}`)
              .join('\u3001')}\uff09`
          : '';
      const untilText = rule.until ? `\uff0c${TEXT.until} ${rule.until}` : '';

      return `${intervalText}${byDayText}${untilText}`;
    }

    return primaryDate || '-';
  }, [currentTask, primaryDate]);

  const timeText = useMemo(() => {
    if (!currentTask?.startTime) return '-';
    if (currentTask.endTime) return `${currentTask.startTime} - ${currentTask.endTime}`;
    return currentTask.startTime;
  }, [currentTask]);

  const progressConfig = currentTask?.progressConfig;
  const isProgressTask = currentTask?.dateMode === 'progress' && !!progressConfig;
  const progressMetrics = useMemo(
    () => (currentTask ? resolveTaskProgressMetrics(currentTask, effectiveToday) : null),
    [currentTask, effectiveToday],
  );
  const isTimeProgress = progressMetrics?.isTime ?? false;
  const progressCurrentBase = progressMetrics?.currentBase ?? 0;
  const progressDisplayValue = progressMetrics?.currentDisplay ?? 0;
  const progressPercent = progressMetrics?.percent ?? 0;

  const handleDelete = useCallback(async () => {
    if (!currentTask) return;

    try {
      setIsActing(true);
      await softDeleteTask(currentTask.id);
      message?.success?.(TEXT.taskMovedToTrash);
      onClose();
      onChanged?.();
    } catch {
      message?.error?.(TEXT.deleteFailed);
    } finally {
      setIsActing(false);
    }
  }, [currentTask, message, onChanged, onClose]);

  const handlePostponeToTomorrow = useCallback(async () => {
    if (!currentTask) return;

    try {
      setIsActing(true);
      const tomorrow = dayjs(effectiveToday).add(1, 'day').format('YYYY-MM-DD');
      const result = await saveTask({
        ...currentTask,
        dateMode: 'single',
        startDate: tomorrow,
        planDate: tomorrow,
      });
      setCurrentTask(result.task);
      message?.success?.(TEXT.postponedToTomorrow);
      onClose();
      onChanged?.();
    } catch {
      message?.error?.(TEXT.postponeFailed);
    } finally {
      setIsActing(false);
    }
  }, [currentTask, effectiveToday, message, onChanged, onClose]);

  const handleUpdateProgress = async (newValue: number) => {
    if (!currentTask) return;

    try {
      setIsActing(true);
      const result = await applyTaskProgress({
        taskId: currentTask.id,
        date: effectiveToday,
        mode: 'absolute',
        value: Math.max(0, newValue),
        source: 'detail',
        absoluteNote: TEXT.editAbsolute,
      });
      if (!result.changed || !result.task) {
        return;
      }

      setCurrentTask(result.task);
      if (result.reopened) {
        message?.info?.(TEXT.reopened);
      }
      message?.success?.(TEXT.progressUpdated);
      onChanged?.();
    } catch {
      message?.error?.(TEXT.progressUpdateFailed);
    } finally {
      setIsActing(false);
    }
  };

  const handleOpenSupplement = () => {
    if (readonly) return;
    if (!progressConfig) return;
    setSupplementMode('absolute');
    setSupplementValue(progressDisplayValue);
    setIsSupplementOpen(true);
  };

  const handleSubmitSupplement = async () => {
    if (!currentTask?.progressConfig) return;

    try {
      setIsActing(true);
      const result = await applyTaskProgress({
        taskId: currentTask.id,
        date: effectiveToday,
        mode: supplementMode,
        value: supplementValue,
        source: 'detail',
        absoluteNote: TEXT.editAbsolute,
        deltaNote: TEXT.editDelta,
      });
      if (!result.changed || !result.task) {
        setIsSupplementOpen(false);
        return;
      }

      setCurrentTask(result.task);
      if (result.reopened) {
        message?.info?.(TEXT.reopened);
      }
      message?.success?.(TEXT.supplementSuccess);
      setIsSupplementOpen(false);
      onChanged?.();
    } catch {
      message?.error?.(TEXT.supplementFailed);
    } finally {
      setIsActing(false);
    }
  };

  const headerActions = useMemo<GreenhouseModalAction[]>(() => {
    if (!currentTask || readonly) return [];

    return [
      {
        key: 'edit',
        label: TEXT.editTask,
        icon: <EditOutlined />,
        onClick: () => onEdit(currentTask),
      },
      ...(canPostponeToTomorrow
        ? [
            {
              key: 'postpone',
              label: TEXT.postponeToTomorrow,
              icon: <RightOutlined />,
              onClick: handlePostponeToTomorrow,
              loading: isActing,
            },
          ]
        : []),
      {
        key: 'delete',
        label: TEXT.deleteTask,
        icon: <DeleteOutlined />,
        onClick: () => undefined,
        danger: true,
        loading: isActing,
        wrapButton: (button) => (
          <Popconfirm
            key="delete-confirm"
            title={TEXT.deleteConfirmTitle}
            description={TEXT.deleteConfirmDescription}
            onConfirm={handleDelete}
            okText={TEXT.delete}
            cancelText={TEXT.cancel}
            okButtonProps={{ danger: true, loading: isActing }}
            classNames={{ root: greenhouseModalFloatingPanelClassNames.popconfirm }}
          >
            {button}
          </Popconfirm>
        ),
      },
    ];
  }, [canPostponeToTomorrow, currentTask, handleDelete, handlePostponeToTomorrow, isActing, onEdit, readonly]);

  return (
    <GreenhouseModal
      open={open}
      title={currentTask?.title || '任务详情'}
      subtitle={readonly ? '只读查看' : undefined}
      onClose={onClose}
      kind="detail"
      size="standard"
      width={760}
      headerActions={headerActions}
      closeLabel="关闭详情"
      readonly={readonly}
      stackLevel={stackLevel}
      dataTestId="task-info-greenhouse-modal"
      destroyOnHidden
    >
      {currentTask && (
        <div className="task-info-greenhouse">
          <div className="task-info-greenhouse__summary">
            <div className="task-info-greenhouse__summary-row">
              <div style={{ minWidth: 0, flex: 1 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <div
                    style={{
                      width: 10,
                      height: 10,
                      borderRadius: 3,
                      background: currentTask.color || 'var(--color-primary)',
                      flexShrink: 0,
                    }}
                  />
                  <Title level={4} style={{ margin: 0, color: 'var(--color-text-main)', wordBreak: 'break-word' }}>
                    {currentTask.title}
                  </Title>
                </div>
                <div style={{ marginTop: 10, display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                  <Tag color={TASK_STATUSES[currentTask.status || 'todo'].color}>
                    <IconLabel
                      name={TASK_STATUSES[currentTask.status || 'todo'].iconName}
                      label={TASK_STATUSES[currentTask.status || 'todo'].label}
                      size={14}
                    />
                  </Tag>
                  {currentTask.scene && TASK_SCENES[currentTask.scene] && (
                    <Tag color={TASK_SCENES[currentTask.scene].color}>
                      <IconLabel
                        name={TASK_SCENES[currentTask.scene].iconName}
                        label={TASK_SCENES[currentTask.scene].label}
                        size={14}
                      />
                    </Tag>
                  )}
                  {currentTask.quadrant && TASK_QUADRANTS[currentTask.quadrant] && (
                    <Tag color={TASK_QUADRANTS[currentTask.quadrant].color}>
                      <IconLabel
                        name={TASK_QUADRANTS[currentTask.quadrant].iconName}
                        label={TASK_QUADRANTS[currentTask.quadrant].label}
                        size={14}
                      />
                    </Tag>
                  )}
                  {currentTask.isDailyPlan && <Tag color="blue">{TEXT.featuredTask}</Tag>}
                  {currentTask.parentTaskId && <Tag color="default">{TEXT.repeatedInstance}</Tag>}
                </div>
              </div>
            </div>
          </div>

          <div className="task-info-greenhouse__content">
            <Descriptions
              column={2}
              size="small"
              styles={{
                label: { color: 'var(--color-text-tertiary)' },
                content: { color: 'var(--color-text-main)' },
              }}
            >
              <Descriptions.Item label={TEXT.date}>{dateText}</Descriptions.Item>
              <Descriptions.Item label={TEXT.time}>{timeText}</Descriptions.Item>
              <Descriptions.Item label={TEXT.estimatedTime}>
                {typeof currentTask.estimatedTime === 'number' ? `${currentTask.estimatedTime} 分钟` : '-'}
              </Descriptions.Item>
              <Descriptions.Item label={TEXT.spentTime}>
                {typeof currentTask.timeSpent === 'number' ? `${currentTask.timeSpent} 分钟` : '-'}
              </Descriptions.Item>
              <Descriptions.Item label={TEXT.createdAt}>
                {currentTask.createdAt ? dayjs(currentTask.createdAt).format('YYYY-MM-DD HH:mm') : '-'}
              </Descriptions.Item>
              <Descriptions.Item label={TEXT.updatedAt}>
                {currentTask.updatedAt ? dayjs(currentTask.updatedAt).format('YYYY-MM-DD HH:mm') : '-'}
              </Descriptions.Item>
            </Descriptions>

            {isProgressTask && progressConfig && (
              <div className="task-info-greenhouse__progress">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
                  <Text strong>{TEXT.currentProgress}</Text>
                  <Text type="secondary">
                    {progressDisplayValue} / {progressMetrics?.totalDisplay ?? progressConfig.total} {progressMetrics?.unit || progressConfig.unit}
                  </Text>
                </div>
                <Progress
                  percent={progressPercent}
                  strokeColor={currentTask.status === 'completed' ? '#52c41a' : 'var(--color-primary)'}
                />

                {!readonly && (
                  <div style={{ marginTop: 16, display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                    {isTimeProgress ? (
                      <Button icon={<ClockCircleOutlined />} onClick={handleOpenSupplement}>
                        {TEXT.supplement}
                      </Button>
                    ) : (
                      <Space>
                        <Button
                          icon={<MinusOutlined />}
                          onClick={() => void handleUpdateProgress(Math.max(0, progressCurrentBase - 1))}
                          disabled={progressCurrentBase <= 0}
                        />
                        <InputNumber
                          value={progressCurrentBase}
                          onChange={(value) => {
                            void handleUpdateProgress(value || 0);
                          }}
                          style={{ width: 80 }}
                        />
                        <Button icon={<PlusOutlined />} onClick={() => void handleUpdateProgress(progressCurrentBase + 1)} />
                      </Space>
                    )}
                  </div>
                )}
              </div>
            )}

            <GreenhouseModal
              title={TEXT.supplement}
              open={isSupplementOpen}
              onClose={() => setIsSupplementOpen(false)}
              kind="form"
              size="compact"
              stackLevel={2}
              fixedFooter
              footer={
                <div className="greenhouse-modal-compact-actions">
                  <Button onClick={() => setIsSupplementOpen(false)}>{TEXT.cancel}</Button>
                  <Button type="primary" loading={isActing} onClick={() => void handleSubmitSupplement()}>
                    {TEXT.confirm}
                  </Button>
                </div>
              }
              destroyOnHidden
            >
              <div className="greenhouse-modal-section-card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <GreenhouseSegmentedControl
                  options={[
                    { value: 'absolute', label: TEXT.editAbsolute },
                    { value: 'delta', label: TEXT.editDelta },
                  ]}
                  value={supplementMode}
                  onChange={setSupplementMode}
                  ariaLabel="补录方式"
                  className="task-info-modal__supplement-mode"
                  testId="task-info-supplement-mode-switch"
                />
                <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
                  <div style={{ width: 88, color: 'var(--color-text-secondary)' }}>
                    {supplementMode === 'absolute' ? TEXT.newTotal : TEXT.increment}
                  </div>
                  <InputNumber
                    value={supplementValue}
                    onChange={(value) => setSupplementValue(value || 0)}
                    style={{ flex: 1 }}
                  />
                  <div style={{ color: 'var(--color-text-secondary)' }}>{progressConfig?.unit || ''}</div>
                </div>
              </div>
            </GreenhouseModal>

            <Divider style={{ margin: '16px 0' }} />

            <div>
              <Text className="task-info-greenhouse__section-label">{TEXT.taskDescription}</Text>
              <div className="task-info-greenhouse__description">
                <MarkdownEditor
                  value={currentTask.description || ''}
                  onChange={() => undefined}
                  preview="preview"
                  height={260}
                  hideToolbar
                  readOnly
                />
              </div>
            </div>
          </div>
        </div>
      )}
    </GreenhouseModal>
  );
};

export default TaskInfoModal;
