import React, { useState, useEffect, useRef } from 'react';
import { App, Form, Select, DatePicker, message as staticMessage, Popconfirm } from 'antd';
import dayjs from 'dayjs';
import { v4 as uuidv4 } from 'uuid';
import { getDB } from '../services/db';
import { saveTask, softDeleteTask } from '../commands/tasks';
import { commitTaskEditWithProgressReconcile } from '../commands/taskProgress';
import type { ProgressUnitType, Task } from '../types';
import { TASK_SCENES, TASK_QUADRANTS, TASK_STATUSES, type TaskQuadrant, type TaskScene } from '../utils/constants';
import {
  getTaskQuadrantDSTagColor,
  getTaskQuadrantTextColor,
  getTaskSceneDSTagColor,
  getTaskSceneTextColor,
} from '../utils/taskTagColors';
import TaskDatePicker from './TaskDatePicker';
import MarkdownEditor from './MarkdownEditor';
import { applyManualProjectStatus, isProjectTask, syncProjectTask } from '../services/projectRules';
import { getUnitTypeForTask } from '../services/progressRecords';
import { resolveRecurringOccurrenceTask } from '../services/recurringTasks';
import { formatLocalDateFromIso, formatLogicalDate, normalizeDayStartHour, parseHourMinute } from '../utils/logicalDate';
import { useLogicalToday } from '../hooks/useLogicalToday';
import { useTheme } from '../context/ThemeContext';
import { getDefaultTaskColorForTheme } from '../shared/taskDefaults';
import { PaperModal, paperFloatingPanelClassNames, paperModalCompatClassNames } from './paper';
import { isImeComposingEvent } from '../utils/interactionGuards';
import { IconLabel } from './generated-icons/IconLabel';
import PcColorSwatchField from './PcDialogControls';
import { DSButton, DSCheckbox, DSInput, DSSegmented, DSTag } from './design-system';
import { MAX_TASK_TITLE_LENGTH, sanitizeTaskTitle } from '../shared/taskTitle';
import { toAppUserFriendlyError } from '../shared/userFacingErrors';

const { Option } = Select;
const { RangePicker } = DatePicker;

interface TaskEditModalProps {
  visible: boolean;
  onCancel: () => void;
  onSuccess: () => void;
  task?: Task | null;
  initialDate?: string;
  initialStartTime?: string;
  initialEndTime?: string;
  dayStartHour?: number;
}

const parseTimeForPicker = (timeStr?: string): dayjs.Dayjs | null => {
  if (!timeStr) return null;
  const parsed = parseHourMinute(timeStr, { allow24: true });
  if (parsed) {
    const hour = parsed.hour === 24 ? 23 : parsed.hour;
    const minute = parsed.hour === 24 ? 59 : parsed.minute;
    return dayjs().hour(hour).minute(minute).second(0).millisecond(0);
  }
  const fallback = dayjs(timeStr, 'HH:mm');
  return fallback.isValid() ? fallback : null;
};

const isCrossDayTaskTimeRange = (
  startStr?: string,
  endStr?: string,
  dayStartHour = 0,
): boolean => {
  if (!startStr || !endStr) return false;
  const startParsed = parseHourMinute(startStr, { allow24: false });
  const endParsed = parseHourMinute(endStr, { allow24: true });
  if (!startParsed || !endParsed) return false;
  if (endParsed.totalMinutes < startParsed.totalMinutes) {
    return true;
  }
  const switchMinutes = normalizeDayStartHour(dayStartHour) * 60;
  return switchMinutes > 0 && startParsed.totalMinutes < switchMinutes && endParsed.totalMinutes > switchMinutes;
};

const resolveTimeRange = (
  startTime?: string,
  endTime?: string,
  estimatedTime?: number,
): [dayjs.Dayjs, dayjs.Dayjs] | undefined => {
  const parsedStart = parseTimeForPicker(startTime);
  if (!parsedStart) return undefined;
  if (endTime) {
    const parsedEnd = parseTimeForPicker(endTime);
    if (parsedEnd) {
      return [parsedStart, parsedEnd];
    }
  }
  const durationMinutes = Math.max(15, Math.round(estimatedTime || 60));
  const candidateEnd = parsedStart.add(durationMinutes, 'minute');
  const resolvedEnd = candidateEnd.isAfter(parsedStart, 'day')
    ? parsedStart.endOf('day')
    : candidateEnd;
  return [parsedStart, resolvedEnd];
};

const TaskEditModal: React.FC<TaskEditModalProps> = ({
  visible,
  onCancel,
  onSuccess,
  task,
  initialDate,
  initialStartTime,
  initialEndTime,
  dayStartHour,
}) => {
  const { message: appMessage, modal } = App.useApp();
  const [form] = Form.useForm();
  const [isSaving, setIsSaving] = useState(false);
  const submittingRef = useRef(false);
  const visibleRef = useRef(visible);
  visibleRef.current = visible;
  const discardConfirmRef = useRef<ReturnType<typeof modal.confirm> | null>(null);
  const timeSpentConfirmRef = useRef<ReturnType<typeof modal.confirm> | null>(null);
  const timeSpentConfirmFinishRef = useRef<((choice: 'keep' | 'reset' | 'cancel') => void) | null>(null);
  const formDirtyRef = useRef(false);
  const [description, setDescription] = useState('');
  const initialDescriptionRef = useRef('');
  const descriptionRef = useRef('');
  const [timeMode, setTimeMode] = useState<'all_day' | 'time'>('all_day');
  const initialTimeModeRef = useRef<'all_day' | 'time'>('all_day');
  const timeModeRef = useRef<'all_day' | 'time'>('all_day');
  const initialTimeRangeRef = useRef<{ startTime?: string; endTime?: string }>({});
  const timeRangeDirtyRef = useRef(false);
  const [endIs24Hour, setEndIs24Hour] = useState(false);
  const endIs24HourRef = useRef(false);
  const updateEndIs24Hour = (next: boolean) => {
    endIs24HourRef.current = next;
    setEndIs24Hour(next);
  };
  const watchedTimeRange = Form.useWatch('timeRange', form) as [dayjs.Dayjs | null, dayjs.Dayjs | null] | undefined;
  const [settingsDayStartHour, setSettingsDayStartHour] = useState<number>(0);
  const { currentTheme } = useTheme();
  const hasUserChangedColorRef = useRef(false);
  const hasUserChangedDateRef = useRef(false);
  const prevDateModeRef = useRef<Task['dateMode'] | undefined>(undefined);
  const initializedKeyRef = useRef<string | null>(null);
  const currentThemeRef = useRef(currentTheme);
  currentThemeRef.current = currentTheme;
  const resolvedDayStartHour =
    dayStartHour !== undefined ? normalizeDayStartHour(dayStartHour) : settingsDayStartHour;
  const resolvedDayStartHourRef = useRef(resolvedDayStartHour);
  resolvedDayStartHourRef.current = resolvedDayStartHour;
  const isRecurringOccurrence = Boolean(task?.occurrenceMeta?.source === 'resolved-recurring-occurrence');
  const logicalTodayForNewTask = useLogicalToday(resolvedDayStartHour, {
    enabled: visible && !task && !initialDate,
  });

  useEffect(() => {
    if (!visible || dayStartHour !== undefined) {
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const dbData = await getDB();
        if (!cancelled && dbData?.settings?.schedule?.dayStartHour !== undefined) {
          setSettingsDayStartHour(normalizeDayStartHour(dbData.settings.schedule.dayStartHour));
        }
      } catch {
        // fallback to 0 when settings cannot be loaded
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [dayStartHour, visible]);

  const notifyMessage = (type: 'success' | 'error' | 'warning', text: string) => {
    const fn = appMessage?.[type];
    if (typeof fn === 'function') {
      fn(text);
    } else {
      staticMessage[type](text);
    }
  };

  const resolveMirroredProjectStatus = (projectStatus?: string) => (
    projectStatus === 'completed'
      ? 'completed'
      : projectStatus === 'paused'
        ? 'blocked'
        : 'todo'
  );

  useEffect(() => {
    if (!visible) {
      discardConfirmRef.current?.destroy();
      discardConfirmRef.current = null;
      if (timeSpentConfirmFinishRef.current) {
        timeSpentConfirmFinishRef.current('cancel');
        submittingRef.current = false;
        setIsSaving(false);
      } else {
        timeSpentConfirmRef.current?.destroy();
        timeSpentConfirmRef.current = null;
      }
      formDirtyRef.current = false;
      initialDescriptionRef.current = '';
      descriptionRef.current = '';
      initialTimeModeRef.current = 'all_day';
      timeModeRef.current = 'all_day';
      initialTimeRangeRef.current = {};
      timeRangeDirtyRef.current = false;
      updateEndIs24Hour(false);
      hasUserChangedColorRef.current = false;
      hasUserChangedDateRef.current = false;
      prevDateModeRef.current = undefined;
      initializedKeyRef.current = null;
      return;
    }

    const initKey = `${task?.id ?? 'new'}:${initialDate ?? ''}:${initialStartTime ?? ''}:${initialEndTime ?? ''}`;
    if (initializedKeyRef.current === initKey) {
      return;
    }
    initializedKeyRef.current = initKey;
    formDirtyRef.current = false;
    hasUserChangedColorRef.current = false;
    hasUserChangedDateRef.current = false;
    if (task) {
      prevDateModeRef.current = task.dateMode || 'single';
      form.resetFields();
      const initialDesc = task.description || '';
      initialDescriptionRef.current = initialDesc;
      descriptionRef.current = initialDesc;
      setDescription(initialDesc);
      const initialRange = resolveTimeRange(task.startTime, task.endTime, task.estimatedTime);
      const nextTimeMode: 'all_day' | 'time' = initialRange ? 'time' : 'all_day';
      initialTimeModeRef.current = nextTimeMode;
      timeModeRef.current = nextTimeMode;
      initialTimeRangeRef.current = { startTime: task.startTime, endTime: task.endTime };
      timeRangeDirtyRef.current = false;
      updateEndIs24Hour(task.endTime === '24:00');
      setTimeMode(nextTimeMode);
      const syncedProgressConfig =
        task.dateMode === 'progress'
        && task.progressConfig
        && task.progressConfig.type === 'time'
        && task.progressConfig.unit !== '天'
          ? {
              ...task.progressConfig,
              currentCount: Math.round(task.timeSpent || 0),
            }
          : task.progressConfig;
      form.setFieldsValue({
        ...task,
        status: task.dateMode === 'progress' && task.progressConfig
          ? resolveMirroredProjectStatus(task.projectMeta?.status)
          : task.dateMode === 'recurring' && !isRecurringOccurrence
            ? 'todo'
            : task.status,
        timeRange: initialRange,
        dateConfig: {
          dateMode: task.dateMode || 'single',
          startDate: task.startDate || task.planDate,
          endDate: task.endDate,
          recurringRule: task.recurringRule,
          progressConfig: syncedProgressConfig,
          projectMeta: task.projectMeta,
        },
      });
    } else {
      prevDateModeRef.current = 'single';
      form.resetFields();
      initialDescriptionRef.current = '';
      descriptionRef.current = '';
      setDescription('');
      const initialRange = resolveTimeRange(initialStartTime, initialEndTime);
      const nextTimeMode: 'all_day' | 'time' = initialStartTime ? 'time' : 'all_day';
      initialTimeModeRef.current = nextTimeMode;
      timeModeRef.current = nextTimeMode;
      initialTimeRangeRef.current = { startTime: initialStartTime, endTime: initialEndTime };
      timeRangeDirtyRef.current = false;
      updateEndIs24Hour(initialEndTime === '24:00');
      setTimeMode(nextTimeMode);
      form.setFieldsValue({
        color: getDefaultTaskColorForTheme(currentThemeRef.current),
        status: 'todo',
        quadrant: 'q2',
        scene: 'study',
        dateConfig: {
          dateMode: 'single',
          startDate: initialDate || formatLogicalDate(undefined, resolvedDayStartHourRef.current),
        },
        timeRange: initialRange,
      });
    }
  }, [visible, task, isRecurringOccurrence, initialDate, initialStartTime, initialEndTime, form]);

  useEffect(() => {
    if (visible && !task && !initialDate && !hasUserChangedDateRef.current) {
      const currentDateConfig = form.getFieldValue('dateConfig');
      if (currentDateConfig?.dateMode === 'single') {
        const nextStartDate = logicalTodayForNewTask;
        if (currentDateConfig.startDate !== nextStartDate) {
          form.setFieldValue('dateConfig', {
            ...currentDateConfig,
            startDate: nextStartDate,
          });
        }
      }
    }
  }, [form, initialDate, logicalTodayForNewTask, task, visible]);

  useEffect(() => {
    if (visible && !task && !hasUserChangedColorRef.current) {
      form.setFieldValue('color', getDefaultTaskColorForTheme(currentTheme));
    }
  }, [currentTheme, form, task, visible]);

  const finalizeTaskForSave = (
    candidate: Task,
    dateConfig?: {
      dateMode?: Task['dateMode'];
      startDate?: string;
      endDate?: string;
      recurringRule?: Task['recurringRule'];
      progressConfig?: Task['progressConfig'];
      projectMeta?: Task['projectMeta'];
      projectStatusLocked?: boolean;
    },
    effectiveDayStartHour = resolvedDayStartHour,
    previousTask?: Task,
  ): Task => {
    if (candidate.dateMode !== 'progress' || !candidate.progressConfig) {
      if (candidate.dateMode === 'recurring' && !candidate.occurrenceMeta) {
        const cleaned: Task = {
          ...candidate,
          status: 'todo',
          progressConfig: undefined,
          projectMeta: undefined,
        };
        if ('completedAt' in cleaned) {
          delete (cleaned as Task & { completedAt?: unknown }).completedAt;
        }
        return cleaned;
      }
      return {
        ...candidate,
        recurringRule: undefined,
        progressConfig: undefined,
        projectMeta: undefined,
      };
    }

    const progressConfig = candidate.progressConfig;
    let preparedCandidate: Task = {
      ...candidate,
      recurringRule: undefined,
    };
    if (
      progressConfig.type === 'time'
      && progressConfig.unit !== '天'
    ) {
      preparedCandidate = {
        ...preparedCandidate,
        progressConfig: {
          ...progressConfig,
          currentCount: Math.round(preparedCandidate.timeSpent || 0),
        },
      };
    }

    const status = dateConfig?.projectMeta?.status;
    if (
      status === 'completed'
      && !dateConfig?.projectStatusLocked
      && previousTask?.projectMeta?.status === 'completed'
      && preparedCandidate.projectMeta
    ) {
      preparedCandidate = {
        ...preparedCandidate,
        status: 'completed',
        projectMeta: {
          ...preparedCandidate.projectMeta,
          completedAt: preparedCandidate.projectMeta.completedAt ?? previousTask.projectMeta.completedAt,
          completionSource:
            preparedCandidate.projectMeta.completionSource ?? previousTask.projectMeta.completionSource,
          completedProgressSnapshot:
            preparedCandidate.projectMeta.completedProgressSnapshot
            ?? previousTask.projectMeta.completedProgressSnapshot,
          reopenedAt: preparedCandidate.projectMeta.reopenedAt ?? previousTask.projectMeta.reopenedAt,
        },
      };
    }

    const effectiveDate = formatLocalDateFromIso(
      preparedCandidate.updatedAt || new Date().toISOString(),
      effectiveDayStartHour,
    );
    const withManualStatus =
      status && dateConfig?.projectStatusLocked
        ? applyManualProjectStatus(preparedCandidate, status, effectiveDate, effectiveDayStartHour)
        : preparedCandidate;

    return syncProjectTask(withManualStatus, effectiveDate, effectiveDayStartHour).task;
  };

  const promptTimeSpentConversion = (opts: {
    title: string;
    content: string;
    keepLabel: string;
    resetLabel: string;
  }): Promise<'keep' | 'reset' | 'cancel'> =>
    new Promise((resolve) => {
      let settled = false;
      const finish = (choice: 'keep' | 'reset' | 'cancel') => {
        if (settled) return;
        settled = true;
        if (timeSpentConfirmFinishRef.current === finish) {
          timeSpentConfirmFinishRef.current = null;
        }
        timeSpentConfirmRef.current?.destroy();
        timeSpentConfirmRef.current = null;
        resolve(choice);
      };
      timeSpentConfirmFinishRef.current = finish;

      timeSpentConfirmRef.current = modal.confirm({
        title: opts.title,
        content: opts.content,
        closable: true,
        maskClosable: true,
        keyboard: true,
        zIndex: 1300,
        rootClassName: paperModalCompatClassNames.root,
        className: paperModalCompatClassNames.confirm,
        onCancel: () => finish('cancel'),
        footer: (
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 }}>
            <DSButton mode="outlined" intent="solid" onClick={() => finish('cancel')}>
              取消
            </DSButton>
            <DSButton mode="outlined" intent="danger" onClick={() => finish('reset')}>
              {opts.resetLabel}
            </DSButton>
            <DSButton mode="primary" intent="themed" onClick={() => finish('keep')}>
              {opts.keepLabel}
            </DSButton>
          </div>
        ),
      });
    });

  const handleOk = async () => {
    if (!visibleRef.current || submittingRef.current) return;
    submittingRef.current = true;
    setIsSaving(true);
    try {
      const values = await form.validateFields();

      let startTime: string | undefined;
      let endTime: string | undefined;

      if (timeMode === 'time' && values.timeRange) {
        if (
          task
          && !timeRangeDirtyRef.current
          && initialTimeRangeRef.current.startTime
          && initialTimeRangeRef.current.endTime
        ) {
          startTime = initialTimeRangeRef.current.startTime;
          endTime = initialTimeRangeRef.current.endTime;
        } else {
          startTime = values.timeRange[0].format('HH:mm');
          endTime = endIs24HourRef.current ? '24:00' : values.timeRange[1].format('HH:mm');
        }
      }

      const { timeRange: _timeRange, dateConfig, ...restValues } = values;
      const sanitizedTitle = typeof restValues.title === 'string'
        ? sanitizeTaskTitle(restValues.title)
        : restValues.title;

      const dateProps: Partial<Task> = {};
      if (dateConfig) {
        dateProps.dateMode = dateConfig.dateMode;
        dateProps.startDate = dateConfig.startDate;
        dateProps.endDate = dateConfig.endDate;
        dateProps.recurringRule = dateConfig.recurringRule;
        dateProps.projectMeta = dateConfig.projectMeta;

        if (dateConfig.dateMode === 'progress' && dateConfig.progressConfig) {
          dateProps.progressConfig = dateConfig.progressConfig;
        } else {
          dateProps.progressConfig = undefined;
          dateProps.projectMeta = undefined;
        }

        dateProps.planDate = dateConfig.startDate;
      }

      const taskData = {
        ...restValues,
        title: sanitizedTitle,
        description,
        startTime,
        endTime,
        ...dateProps,
      };

      if (task) {
        if (isRecurringOccurrence && task.occurrenceMeta) {
          const dbData = await getDB();
          const effectiveDayStartHour =
            dayStartHour !== undefined
              ? normalizeDayStartHour(dayStartHour)
              : normalizeDayStartHour(dbData.settings?.schedule?.dayStartHour ?? resolvedDayStartHour);
          const currentTask = resolveRecurringOccurrenceTask(
            dbData,
            task.occurrenceMeta.taskId,
            task.occurrenceMeta.occurrenceDate,
          );
          if (!currentTask) {
            notifyMessage('error', '该任务已被删除');
            onCancel();
            return;
          }
          const nowIso = new Date().toISOString();
          const mergedCandidate: Task = {
            ...currentTask,
            ...taskData,
            ...(currentTask.occurrenceMeta
              ? {
                  dateMode: 'single' as const,
                  recurringRule: undefined,
                  occurrenceMeta: {
                    ...currentTask.occurrenceMeta,
                    effectiveDate: taskData.planDate || currentTask.occurrenceMeta.effectiveDate,
                  },
                }
              : {}),
            updatedAt: nowIso,
          };
          const nextTask = finalizeTaskForSave(
            mergedCandidate,
            dateConfig,
            effectiveDayStartHour,
            currentTask,
          );
          const saveResult = await saveTask(nextTask, nowIso);
          if (saveResult?.changed === false) {
            notifyMessage('warning', '该重复日程已失效或已被跳过');
            onCancel();
            return;
          }
        } else {
          const prevUnitType: ProgressUnitType | null = isProjectTask(task)
            ? getUnitTypeForTask(task)
            : null;
          const nextUnitType: ProgressUnitType | null =
            taskData.dateMode === 'progress' && taskData.progressConfig
              ? getUnitTypeForTask({ ...task, ...taskData } as Task)
              : null;
          const existingMinutes = Math.round(task.timeSpent || 0);
          let shouldResetTimeSpent = false;

          if (nextUnitType === 'minute' && dateConfig?.resetTimeSpent === true && existingMinutes > 0) {
            shouldResetTimeSpent = true;
          } else if (prevUnitType !== nextUnitType && (prevUnitType === 'minute' || nextUnitType === 'minute') && existingMinutes > 0) {
            if (nextUnitType === 'minute' && typeof dateConfig?.resetTimeSpent === 'boolean') {
              shouldResetTimeSpent = dateConfig.resetTimeSpent;
            } else if (nextUnitType === 'minute') {
              const choice = await promptTimeSpentConversion({
                title: '如何处理已有专注时长？',
                content: `该任务已有 ${existingMinutes} 分钟历史专注记录。转为时长累计项目后，是否将这些历史时长计入项目进度？`,
                keepLabel: `保留历史专注时长（${existingMinutes} 分钟）`,
                resetLabel: '清零重新计算时长',
              });
              if (choice === 'cancel') {
                return;
              }
              shouldResetTimeSpent = choice === 'reset';
            } else {
              const choice = await promptTimeSpentConversion({
                title: '如何处理已投入时长？',
                content: `该项目已有 ${existingMinutes} 分钟专注时长。切换类型后，是否保留该任务的已投入时长记录？`,
                keepLabel: `保留已投入时长（${existingMinutes} 分钟）`,
                resetLabel: '清零已投入时长',
              });
              if (choice === 'cancel') {
                return;
              }
              shouldResetTimeSpent = choice === 'reset';
            }
          }

          const result = await commitTaskEditWithProgressReconcile({
            taskId: task.id,
            cleanupMismatchedProgressRecords: true,
            clearFocusLogTaskLinks: shouldResetTimeSpent,
            buildNextTask: (latestTask, context) => {
              const currentTask = latestTask!;
              const effectiveDayStartHour =
                dayStartHour !== undefined
                  ? normalizeDayStartHour(dayStartHour)
                  : context.dayStartHour;
              const effectiveDateConfig = hasUserChangedDateRef.current
                ? dateConfig
                : {
                    dateMode: currentTask.dateMode,
                    startDate: currentTask.startDate || currentTask.planDate,
                    endDate: currentTask.endDate,
                    recurringRule: currentTask.recurringRule,
                    progressConfig: currentTask.progressConfig,
                    projectMeta: currentTask.projectMeta,
                  };
              const preserveLogs =
                hasUserChangedDateRef.current
                && taskData.dateMode === 'progress'
                && taskData.progressConfig
                && currentTask.dateMode === 'progress'
                && currentTask.progressConfig?.logs
                && getUnitTypeForTask(currentTask) === getUnitTypeForTask({ ...currentTask, ...taskData } as Task);
              const effectiveTaskData = hasUserChangedDateRef.current
                ? {
                    ...taskData,
                    ...(preserveLogs && taskData.progressConfig
                      ? {
                          progressConfig: {
                            ...taskData.progressConfig,
                            logs: currentTask.progressConfig!.logs,
                          },
                        }
                      : {}),
                  }
                : {
                    ...restValues,
                    title: sanitizedTitle,
                    description,
                    startTime,
                    endTime,
                    ...(currentTask.dateMode === 'progress' || (currentTask.dateMode === 'recurring' && !currentTask.occurrenceMeta)
                      ? { status: currentTask.status }
                      : {}),
                  };
              const mergedCandidate: Task = {
                ...currentTask,
                ...effectiveTaskData,
                ...(shouldResetTimeSpent ? { timeSpent: 0 } : {}),
                updatedAt: context.nowIso,
              };
              return finalizeTaskForSave(
                mergedCandidate,
                effectiveDateConfig,
                effectiveDayStartHour,
                currentTask,
              );
            },
          });

          if (result.notFound) {
            notifyMessage('error', '该任务已被删除');
            onCancel();
            return;
          }
        }
      } else {
        const newTask = finalizeTaskForSave(
          {
            id: uuidv4(),
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
            status: 'todo',
            isDailyPlan: false,
            timeSpent: 0,
            ...taskData,
          },
          dateConfig,
          resolvedDayStartHour,
        );
        await saveTask(newTask);
      }
      notifyMessage('success', task ? '任务更新成功' : '任务创建成功');
      formDirtyRef.current = false;
      initialDescriptionRef.current = descriptionRef.current;
      initialTimeModeRef.current = timeModeRef.current;
      onSuccess();
    } catch (error: unknown) {
      const formErr = error as { errorFields?: unknown } | null;
      if (!formErr?.errorFields) {
        console.error('Operation failed:', error);
        notifyMessage('error', toAppUserFriendlyError(error, '操作失败，请重试'));
      }
    } finally {
      submittingRef.current = false;
      setIsSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!task || !visibleRef.current || submittingRef.current) return;
    submittingRef.current = true;

    try {
      setIsSaving(true);
      const result = await softDeleteTask(task.id);
      if (result.changed) {
        notifyMessage('success', isRecurringOccurrence ? '已跳过此次重复日程' : '任务已移至回收站');
      }
      onSuccess();
    } catch (error) {
      console.error('Delete failed:', error);
      notifyMessage('error', '删除失败');
    } finally {
      submittingRef.current = false;
      setIsSaving(false);
    }
  };

  const PRESET_COLORS = [
    { color: '#64748b', name: '晨雾灰' },
    { color: '#faad14', name: '朝阳黄' },
    { color: '#10b981', name: '翠叶绿' },
    { color: '#0EA5E9', name: '晴空蓝' },
    { color: '#722ed1', name: '暮光紫' },
    { color: '#374151', name: '深土黑' },
    { color: '#f5222d', name: '玫瑰红' },
    { color: '#eb2f96', name: '蔷薇粉' },
    { color: '#13c2c2', name: '碧海青' },
    { color: '#fa8c16', name: '落日橙' },
  ];

  useEffect(() => () => {
    discardConfirmRef.current?.destroy();
    discardConfirmRef.current = null;
    if (timeSpentConfirmFinishRef.current) {
      timeSpentConfirmFinishRef.current('cancel');
      submittingRef.current = false;
    } else {
      timeSpentConfirmRef.current?.destroy();
      timeSpentConfirmRef.current = null;
    }
  }, []);

  // AntD 6 的 form.setFieldsValue 回填初值会自动把字段标为 touched，
  // 因此不能依赖 form.isFieldsTouched()，改用 onValuesChange + 独立受控态基线比对。
  const hasUnsavedChanges = () => (
    formDirtyRef.current
    || descriptionRef.current !== initialDescriptionRef.current
    || timeModeRef.current !== initialTimeModeRef.current
  );

  const confirmBeforeClose = () => {
    if (submittingRef.current || timeSpentConfirmRef.current) return false;
    if (!hasUnsavedChanges()) {
      return true;
    }
    if (!discardConfirmRef.current) {
      discardConfirmRef.current = modal.confirm({
        title: '尚未保存修改，是否直接关闭？',
        content: '关闭后将丢失当前未保存的任务内容。',
        okText: '直接关闭',
        cancelText: '继续编辑',
        okType: 'danger',
        onOk: () => {
          discardConfirmRef.current = null;
          formDirtyRef.current = false;
          initialDescriptionRef.current = descriptionRef.current;
          initialTimeModeRef.current = timeModeRef.current;
          onCancel();
        },
        onCancel: () => {
          discardConfirmRef.current = null;
        },
      });
    }
    return false;
  };

  const handleRequestCancel = () => {
    if (confirmBeforeClose()) {
      onCancel();
    }
  };

  return (
    <>
      {!visible ? <Form form={form} component={false} /> : null}
      <PaperModal
        title={
          task
            ? (isRecurringOccurrence ? '编辑单次重复日程' : (task.dateMode === 'recurring' ? '编辑重复任务规则' : '编辑任务'))
            : '新建任务'
        }
        open={visible}
        closeDisabled={isSaving}
        onBeforeClose={confirmBeforeClose}
        onClose={onCancel}
        kind="form"
        size="wide"
        width="min(880px, calc(100dvw - 32px))"
        fixedFooter
        closeLabel="关闭任务编辑"
        dataTestId="task-edit-paper-modal"
        footer={[
          task && (
            <Popconfirm
              key="delete"
              title={isRecurringOccurrence ? '确定跳过此次重复日程吗？' : '确定要删除此任务吗？'}
              description={isRecurringOccurrence ? '仅跳过该日期的这一次日程，不影响重复规则和其他日期。' : '任务将被移至回收站，可在 7 天内恢复。'}
              onConfirm={handleDelete}
              okText={isRecurringOccurrence ? '跳过此次' : '删除'}
              cancelText="取消"
              okButtonProps={{ danger: true, loading: isSaving, disabled: isSaving }}
              classNames={{ root: paperFloatingPanelClassNames.popconfirm }}
            >
              <DSButton intent="danger" mode="secondary" icon="trash" disabled={isSaving} className="task-edit-paper-form__delete">
                {isRecurringOccurrence ? '跳过此次' : '删除'}
              </DSButton>
            </Popconfirm>
          ),
          <DSButton key="cancel" intent="solid" mode="secondary" disabled={isSaving} onClick={handleRequestCancel}>
            取消
          </DSButton>,
          <DSButton key="submit" intent="themed" mode="primary" loading={isSaving} disabled={isSaving} onClick={handleOk} aria-label="保存任务" data-testid="task-edit-submit">
            确定
          </DSButton>,
        ].filter(Boolean)}
      >
        <Form
          form={form}
          layout="vertical"
          className="task-edit-paper-form"
          onValuesChange={(changedValues) => {
            formDirtyRef.current = true;
            if ('color' in changedValues) {
              hasUserChangedColorRef.current = true;
            }
            if ('dateConfig' in changedValues) {
              hasUserChangedDateRef.current = true;
              const prevDateMode = prevDateModeRef.current;
              const nextDateMode = changedValues.dateConfig?.dateMode;
              prevDateModeRef.current = nextDateMode;

              if (nextDateMode === 'progress') {
                const mirroredStatus = resolveMirroredProjectStatus(changedValues.dateConfig.projectMeta?.status);
                if (form.getFieldValue('status') !== mirroredStatus) {
                  form.setFieldValue('status', mirroredStatus);
                }
              } else if (nextDateMode === 'recurring' && !isRecurringOccurrence) {
                if (form.getFieldValue('status') !== 'todo') {
                  form.setFieldValue('status', 'todo');
                }
              } else if (prevDateMode === 'progress' && form.getFieldValue('status') !== 'todo') {
                form.setFieldValue('status', 'todo');
              }
            }
          }}
        >
          <div className="task-edit-paper-form__grid">
            <section className="task-edit-paper-form__section task-edit-paper-form__main" aria-label="任务内容">
              <Form.Item
                name="title"
                label="任务名称"
                rules={[{ required: true, whitespace: true, message: '请输入任务名称' }]}
              >
                <DSInput
                  placeholder="请输入任务名称"
                  maxLength={MAX_TASK_TITLE_LENGTH}
                  disabled={isSaving}
                  onPressEnter={(event) => {
                    if (isImeComposingEvent(event)) return;
                    void handleOk();
                  }}
                />
              </Form.Item>

              <Form.Item label="任务描述" className="task-edit-paper-form__description">
                <MarkdownEditor
                  value={description}
                  onChange={(value) => {
                    const nextValue = value || '';
                    descriptionRef.current = nextValue;
                    setDescription(nextValue);
                  }}
                  preview="edit"
                  height="auto"
                  readOnly={isSaving}
                />
              </Form.Item>
            </section>

            <section className="task-edit-paper-form__section task-edit-paper-form__side" aria-label="任务属性">
              <div className="task-edit-paper-form__compact-row pc-dlg-grid">
                <Form.Item
                  noStyle
                  shouldUpdate={(prev, curr) => prev.dateConfig !== curr.dateConfig}
                >
                  {({ getFieldValue }) => {
                    const currentDateConfig = getFieldValue('dateConfig');
                    const projectMode = currentDateConfig?.dateMode === 'progress';
                    const recurringTemplateMode =
                      currentDateConfig?.dateMode === 'recurring' && !isRecurringOccurrence;
                    const statusControlled = projectMode || recurringTemplateMode;

                    return (
                      <Form.Item
                        name="status"
                        label="任务状态"
                        tooltip={
                          projectMode
                            ? '项目状态请在日期设置中调整'
                            : recurringTemplateMode
                              ? '重复规则任务不支持直接修改状态'
                              : undefined
                        }
                      >
                        <Select
                          disabled={statusControlled}
                          classNames={{ popup: { root: paperFloatingPanelClassNames.select } }}
                        >
                          {Object.entries(TASK_STATUSES).map(([key, { label, iconName }]) => (
                            <Option key={key} value={key}>
                              <span style={{ color: 'var(--lm-ds-label-primary, var(--lm-paper-text))' }}>
                                <IconLabel name={iconName} label={label} size={14} />
                              </span>
                            </Option>
                          ))}
                        </Select>
                      </Form.Item>
                    );
                  }}
                </Form.Item>
                <Form.Item name="quadrant" label="四象限">
                  <Select classNames={{ popup: { root: paperFloatingPanelClassNames.select } }}>
                    {Object.entries(TASK_QUADRANTS).map(([key, { label, iconName }]) => (
                      <Option key={key} value={key}>
                        <DSTag
                          variant="plain"
                          color={getTaskQuadrantDSTagColor(key as TaskQuadrant)}
                          style={{ color: getTaskQuadrantTextColor(key as TaskQuadrant) }}
                        >
                          <IconLabel name={iconName} label={label} size={14} />
                        </DSTag>
                      </Option>
                    ))}
                  </Select>
                </Form.Item>
              </div>

              <div className="task-edit-paper-form__compact-row pc-dlg-grid">
                <Form.Item name="scene" label="场景">
                  <Select allowClear classNames={{ popup: { root: paperFloatingPanelClassNames.select } }}>
                    {Object.entries(TASK_SCENES).map(([key, { label, iconName }]) => (
                      <Option key={key} value={key}>
                        <DSTag
                          variant="plain"
                          color={getTaskSceneDSTagColor(key as TaskScene)}
                          style={{ color: getTaskSceneTextColor(key as TaskScene) }}
                        >
                          <IconLabel name={iconName} label={label} size={14} />
                        </DSTag>
                      </Option>
                    ))}
                  </Select>
                </Form.Item>
                <Form.Item name="color" label="颜色">
                  <PcColorSwatchField options={PRESET_COLORS} ariaLabel="任务颜色标记" disabled={isSaving} />
                </Form.Item>
              </div>

              <Form.Item name="dateConfig" label="日期设置" className="task-edit-paper-form__date">
                <TaskDatePicker
                  singleDateOnly={isRecurringOccurrence}
                  dayStartHour={resolvedDayStartHour}
                  taskTimeSpent={task?.timeSpent}
                />
              </Form.Item>

              <Form.Item label="时间安排" className="task-edit-paper-form__time">
                <DSSegmented
                  options={[
                    { value: 'all_day', label: '全天任务' },
                    { value: 'time', label: '指定时间' },
                  ]}
                  value={timeMode}
                  disabled={isSaving}
                  onChange={(value) => {
                    timeModeRef.current = value;
                    timeRangeDirtyRef.current = true;
                    if (value === 'all_day') {
                      updateEndIs24Hour(false);
                    }
                    setTimeMode(value);
                  }}
                  aria-label="时间安排"
                  className="task-edit-paper-form__time-mode"
                  data-testid="task-edit-time-mode-switch"
                />

                {timeMode === 'time' && (
                  <>
                    <Form.Item
                      name="timeRange"
                      rules={[
                        { required: true, message: '请选择起止时间' },
                        {
                          validator(_, rangeValue: [dayjs.Dayjs | null, dayjs.Dayjs | null] | undefined) {
                            if (!rangeValue || !rangeValue[0] || !rangeValue[1]) {
                              return Promise.resolve();
                            }
                            const startMinutes = rangeValue[0].hour() * 60 + rangeValue[0].minute();
                            const endMinutes = endIs24HourRef.current
                              ? 1440
                              : (rangeValue[1].hour() * 60 + rangeValue[1].minute());
                            if (endMinutes === startMinutes) {
                              return Promise.reject(new Error('结束时间不能与开始时间相同'));
                            }
                            return Promise.resolve();
                          },
                        },
                      ]}
                    >
                      <RangePicker
                        picker="time"
                        format="HH:mm"
                        order={false}
                        onChange={() => {
                          timeRangeDirtyRef.current = true;
                          updateEndIs24Hour(false);
                          formDirtyRef.current = true;
                        }}
                        classNames={{ popup: { root: paperFloatingPanelClassNames.datePicker } }}
                      />
                    </Form.Item>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 6 }}>
                      <DSCheckbox
                        checked={endIs24Hour}
                        disabled={isSaving}
                        onChange={(checked) => {
                          timeRangeDirtyRef.current = true;
                          formDirtyRef.current = true;
                          updateEndIs24Hour(checked);
                          if (checked) {
                            const currentRange = form.getFieldValue('timeRange') as [dayjs.Dayjs | null, dayjs.Dayjs | null] | undefined;
                            if (currentRange?.[0]) {
                              form.setFieldValue('timeRange', [
                                currentRange[0],
                                currentRange[0].hour(23).minute(59).second(0).millisecond(0),
                              ]);
                            }
                          }
                          void form.validateFields(['timeRange']).catch(() => undefined);
                        }}
                      >
                        结束为 24:00
                      </DSCheckbox>
                      {(() => {
                        const startStr = !timeRangeDirtyRef.current && initialTimeRangeRef.current.startTime
                          ? initialTimeRangeRef.current.startTime
                          : watchedTimeRange?.[0]?.format('HH:mm');
                        const endStr = !timeRangeDirtyRef.current && initialTimeRangeRef.current.endTime
                          ? initialTimeRangeRef.current.endTime
                          : (endIs24Hour ? '24:00' : watchedTimeRange?.[1]?.format('HH:mm'));
                        return isCrossDayTaskTimeRange(startStr, endStr, resolvedDayStartHour) ? (
                          <DSTag data-testid="task-edit-cross-day-badge">次日</DSTag>
                        ) : null;
                      })()}
                    </div>
                  </>
                )}
              </Form.Item>
            </section>
          </div>
        </Form>
      </PaperModal>
    </>
  );
};

export default TaskEditModal;
