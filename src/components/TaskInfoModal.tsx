import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  App,
  Descriptions,
  Divider,
  Popconfirm,
  Typography,
} from 'antd';
import dayjs from 'dayjs';
import { patchTask, softDeleteTask } from '../commands/tasks';
import type { Task } from '../types';
import { TASK_QUADRANTS, TASK_SCENES, TASK_STATUSES, type TaskQuadrant, type TaskScene } from '../utils/constants';
import { useLogicalToday } from '../hooks/useLogicalToday';
import { resolveTaskDateBounds } from '../shared/taskDateAnchor';
import { toAppUserFriendlyError } from '../shared/userFacingErrors';
import {
  getTaskQuadrantDSTagColor,
  getTaskQuadrantTextColor,
  getTaskSceneDSTagColor,
  getTaskSceneTextColor,
} from '../utils/taskTagColors';
import MarkdownEditor from './MarkdownEditor';
import { PaperModal } from './paper/Paper';
import type { PaperModalAction } from './paper';
import { IconLabel } from './generated-icons/IconLabel';
import { DSTag, FigmaIcon, type DSTagColor } from './design-system';

const TAG_COLOR_MAP: Record<string, DSTagColor> = {
  green: 'green',
  success: 'green',
  '#10b981': 'green',
  red: 'red',
  error: 'red',
  '#ef4444': 'red',
  orange: 'yellow',
  gold: 'yellow',
  warning: 'yellow',
  '#f59e0b': 'yellow',
  blue: 'blue',
  cyan: 'blue',
  geekblue: 'blue',
  processing: 'blue',
  '#3b82f6': 'blue',
  purple: 'purple',
};

const toDSTagColor = (raw?: string): DSTagColor => (raw ? TAG_COLOR_MAP[raw] ?? 'grey' : 'grey');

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
  featuredTask: '\u7cbe\u9009\u4efb\u52a1',
  repeatedInstance: '重复日程',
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
  taskDescription: '\u4efb\u52a1\u63cf\u8ff0',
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

const TaskInfoModal: React.FC<Props> = ({
  open,
  task,
  onClose,
  onEdit,
  todayDate,
  dayStartHour = 0,
  onChanged,
  readonly = false,
  stackLevel = 1,
}) => {
  const { message } = App.useApp();
  const [currentTask, setCurrentTask] = useState<Task | null>(task);
  const [isActing, setIsActing] = useState(false);
  const actingRef = useRef(false);

  const liveLogicalToday = useLogicalToday(dayStartHour, { enabled: open && !todayDate });
  const effectiveToday = todayDate || liveLogicalToday;

  useEffect(() => {
    setCurrentTask(task);
  }, [open, task]);

  const primaryDate = useMemo(() => {
    if (!currentTask) return undefined;
    if (currentTask.occurrenceMeta) {
      return currentTask.occurrenceMeta.effectiveDate || currentTask.occurrenceMeta.occurrenceDate || currentTask.planDate || currentTask.startDate;
    }
    const mode = currentTask.dateMode || 'single';
    if (mode === 'single') {
      return resolveTaskDateBounds(currentTask).singleDate;
    }
    return currentTask.startDate || currentTask.planDate;
  }, [currentTask]);

  const canPostponeToTomorrow = useMemo(() => {
    if (!currentTask) return false;
    if (currentTask.status === 'completed') return false;
    const mode = currentTask.dateMode || 'single';
    if (mode !== 'single') return false;
    return !primaryDate || primaryDate <= effectiveToday;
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
          ? `\uff08${Array.from(
              new Set(rule.byDay.map((day) => (day === 7 ? 0 : day))),
            )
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

  const handleDelete = useCallback(async () => {
    if (!currentTask || actingRef.current) return;
    actingRef.current = true;

    try {
      setIsActing(true);
      const result = await softDeleteTask(currentTask.id);
      if (result.changed) {
        const isOccurrence = currentTask.occurrenceMeta?.source === 'resolved-recurring-occurrence';
        message?.success?.(isOccurrence ? '已跳过此次重复日程' : TEXT.taskMovedToTrash);
      }
      onClose();
      onChanged?.();
    } catch {
      message?.error?.(TEXT.deleteFailed);
    } finally {
      actingRef.current = false;
      setIsActing(false);
    }
  }, [currentTask, message, onChanged, onClose]);

  const handlePostponeToTomorrow = useCallback(async () => {
    if (!currentTask || actingRef.current) return;
    actingRef.current = true;

    try {
      setIsActing(true);
      const tomorrow = dayjs(effectiveToday).add(1, 'day').format('YYYY-MM-DD');
      const result = await patchTask(currentTask.id, (latest) => ({
        ...latest,
        dateMode: 'single',
        startDate: tomorrow,
        planDate: tomorrow,
        endDate: undefined,
      }));
      if (!result.changed || !result.task) {
        message?.warning?.('该任务已被删除或跳过，无法推迟');
        onClose();
        onChanged?.();
        return;
      }
      setCurrentTask(result.task);
      message?.success?.(TEXT.postponedToTomorrow);
      onClose();
      onChanged?.();
    } catch (error) {
      message?.error?.(toAppUserFriendlyError(error, TEXT.postponeFailed));
    } finally {
      actingRef.current = false;
      setIsActing(false);
    }
  }, [currentTask, effectiveToday, message, onChanged, onClose]);

  const headerActions = useMemo<PaperModalAction[]>(() => {
    if (!currentTask || readonly) return [];
    const isOccurrence = currentTask.occurrenceMeta?.source === 'resolved-recurring-occurrence';

    return [
      {
        key: 'edit',
        label: TEXT.editTask,
        icon: <FigmaIcon name="edit" size={14} />,
        onClick: () => onEdit(currentTask),
        disabled: isActing,
      },
      ...(canPostponeToTomorrow
        ? [
            {
              key: 'postpone',
              label: TEXT.postponeToTomorrow,
              icon: <FigmaIcon name="chevron-right" size={14} />,
              onClick: handlePostponeToTomorrow,
              loading: isActing,
            },
          ]
        : []),
      {
        key: 'delete',
        label: isOccurrence ? '跳过此次' : TEXT.deleteTask,
        icon: <FigmaIcon name="trash" size={14} />,
        onClick: () => undefined,
        danger: true,
        loading: isActing,
        wrapButton: (button) => (
          <Popconfirm
            key="delete-confirm"
            title={isOccurrence ? '确定跳过此次重复日程吗？' : TEXT.deleteConfirmTitle}
            description={isOccurrence ? '仅跳过该日期的这一次日程，不影响重复规则和其他日期。' : TEXT.deleteConfirmDescription}
            onConfirm={handleDelete}
            okText={isOccurrence ? '跳过此次' : TEXT.delete}
            cancelText={TEXT.cancel}
            okButtonProps={{ danger: true, loading: isActing }}
          >
            {button}
          </Popconfirm>
        ),
      },
    ];
  }, [canPostponeToTomorrow, currentTask, handleDelete, handlePostponeToTomorrow, isActing, onEdit, readonly]);

  return (
    <PaperModal
      open={open}
      title={currentTask?.title || '任务详情'}
      subtitle={readonly ? '只读查看' : undefined}
      onClose={onClose}
      closeDisabled={isActing}
      kind="detail"
      size="standard"
      width={760}
      headerActions={headerActions}
      closeLabel="关闭详情"
      readonly={readonly}
      stackLevel={stackLevel}
      dataTestId="task-info-paper-modal"
      destroyOnHidden
    >
      {currentTask && (
        <div className="task-info-paper">
          <div className="task-info-paper__summary">
            <div className="task-info-paper__summary-row">
              <div style={{ minWidth: 0, flex: 1 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <div
                    style={{
                      width: 10,
                      height: 10,
                      borderRadius: 3,
                      background: currentTask.color || 'var(--lm-ds-theme-base)',
                      flexShrink: 0,
                    }}
                  />
                  <Title level={4} style={{ margin: 0, color: 'var(--lm-ds-label-primary, var(--lm-paper-text))', wordBreak: 'break-word' }}>
                    {currentTask.title}
                  </Title>
                </div>
                <div style={{ marginTop: 10, display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                  {(() => {
                    const statusKey = currentTask.status || 'todo';
                    const statusMeta = Object.prototype.hasOwnProperty.call(TASK_STATUSES, statusKey)
                      ? TASK_STATUSES[statusKey]
                      : TASK_STATUSES.todo;
                    const sceneMeta = currentTask.scene && Object.prototype.hasOwnProperty.call(TASK_SCENES, currentTask.scene)
                      ? TASK_SCENES[currentTask.scene]
                      : undefined;
                    const quadrantMeta = currentTask.quadrant && Object.prototype.hasOwnProperty.call(TASK_QUADRANTS, currentTask.quadrant)
                      ? TASK_QUADRANTS[currentTask.quadrant]
                      : undefined;
                    return (
                      <>
                        <DSTag color={toDSTagColor(statusMeta.color)}>
                          <IconLabel
                            name={statusMeta.iconName}
                            label={statusMeta.label}
                            size={14}
                          />
                        </DSTag>
                        {sceneMeta && (
                          <DSTag
                            variant="plain"
                            color={getTaskSceneDSTagColor(currentTask.scene as TaskScene)}
                            style={{ color: getTaskSceneTextColor(currentTask.scene as TaskScene) }}
                          >
                            <IconLabel
                              name={sceneMeta.iconName}
                              label={sceneMeta.label}
                              size={14}
                            />
                          </DSTag>
                        )}
                        {quadrantMeta && (
                          <DSTag
                            variant="plain"
                            color={getTaskQuadrantDSTagColor(currentTask.quadrant as TaskQuadrant)}
                            style={{ color: getTaskQuadrantTextColor(currentTask.quadrant as TaskQuadrant) }}
                          >
                            <IconLabel
                              name={quadrantMeta.iconName}
                              label={quadrantMeta.label}
                              size={14}
                            />
                          </DSTag>
                        )}
                      </>
                    );
                  })()}
                  {currentTask.isDailyPlan && <DSTag color="blue">{TEXT.featuredTask}</DSTag>}
                  {(currentTask.occurrenceMeta?.source === 'resolved-recurring-occurrence' || currentTask.parentTaskId) && (
                    <DSTag color="grey">{TEXT.repeatedInstance}</DSTag>
                  )}
                </div>
              </div>
            </div>
          </div>

          <div className="task-info-paper__content">
            <Descriptions
              column={{ xs: 1, sm: 1, md: 2, lg: 2, xl: 2, xxl: 2 }}
              size="small"
              styles={{
                label: { color: 'var(--lm-ds-label-tertiary, var(--lm-paper-text-tertiary))' },
                content: { color: 'var(--lm-ds-label-primary, var(--lm-paper-text))' },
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

            <Divider style={{ margin: '16px 0' }} />

            <div>
              <Text className="task-info-paper__section-label">{TEXT.taskDescription}</Text>
              <div className="task-info-paper__description" data-readonly="true">
                {currentTask.description?.trim() ? (
                  <MarkdownEditor
                    value={currentTask.description}
                    onChange={() => undefined}
                    preview="preview"
                    height="auto"
                    hideToolbar
                    readOnly
                  />
                ) : (
                  <Text type="secondary">暂无描述</Text>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </PaperModal>
  );
};

export default TaskInfoModal;
