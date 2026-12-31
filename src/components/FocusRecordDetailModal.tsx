import React, { useEffect, useMemo, useRef, useState } from 'react';
import { App, DatePicker, Form, InputNumber, message as staticMessage, Popconfirm, Select, Space, TimePicker } from 'antd';
import dayjs from 'dayjs';
import MarkdownEditor from './MarkdownEditor';
import { deleteFocusSession, replaceFocusSession, type FocusDeleteScope } from '../commands/focus';
import { getDB } from '../services/db';
import type { Course, FocusLog, Habit, Task } from '../types';
import {
  buildFocusLogDraftFromForm,
  findFocusLogConflicts,
  isFocusLogCrossMidnight,
  isFocusLogDraftInFuture,
  resolveFocusFormTimeRange,
} from '../utils/focusLogForm';
import { formatLogicalDate, resolveLogicalDate } from '../utils/logicalDate';
import { isActiveHabit } from '../utils/syncFilters';
import { toAppUserFriendlyError } from '../shared/userFacingErrors';

import { PaperModal, paperFloatingPanelClassNames, paperModalCompatClassNames } from './paper';
import { DSButton, DSCheckbox, DSInput } from './design-system';

const RECURRING_OCCURRENCE_ID_REGEX = /^(.+):(\d{4}-\d{2}-\d{2})$/;

const extractCourseFocusId = (taskId: string): string | null => {
  if (taskId.startsWith('course-focus-')) {
    return taskId.slice('course-focus-'.length) || null;
  }
  if (taskId.startsWith('course:')) {
    return taskId.slice('course:'.length) || null;
  }
  return null;
};

const resolveFallbackTaskOptionLabel = (
  taskId: string,
  allTasks: Task[],
  allCourses: Course[],
  optionsLoaded: boolean,
): string => {
  if (!optionsLoaded) {
    return '加载中...';
  }
  const courseId = extractCourseFocusId(taskId);
  if (courseId !== null) {
    const matchedCourse = allCourses.find((course) => course.id === courseId);
    if (matchedCourse) {
      return matchedCourse.deletedAt ? `课程：${matchedCourse.name}（已删除）` : `课程：${matchedCourse.name}`;
    }
    return '已删除课程';
  }

  const recurringMatch = RECURRING_OCCURRENCE_ID_REGEX.exec(taskId);
  if (recurringMatch && recurringMatch[1]) {
    const [, baseTaskId, occurrenceDate] = recurringMatch;
    const baseTask = allTasks.find((task) => task.id === baseTaskId);
    if (baseTask) {
      return baseTask.deletedAt
        ? `${baseTask.title}（已删除）`
        : `${baseTask.title}（${occurrenceDate}）`;
    }
    return '已删除任务';
  }

  const deletedTask = allTasks.find((task) => task.id === taskId);
  if (deletedTask) {
    return `${deletedTask.title}（已删除）`;
  }
  return '已删除任务';
};

const resolveFallbackHabitOptionLabel = (
  habitId: string,
  allHabits: Habit[],
  optionsLoaded: boolean,
): string => {
  if (!optionsLoaded) {
    return '加载中...';
  }
  const matchedHabit = allHabits.find((habit) => habit.id === habitId);
  if (matchedHabit) {
    if (matchedHabit.deletedAt) {
      return `${matchedHabit.title}（已删除）`;
    }
    if (matchedHabit.archived) {
      return `${matchedHabit.title}（已归档）`;
    }
    return matchedHabit.title;
  }
  return '已删除习惯';
};

interface FocusRecordDetailModalProps {
  visible: boolean;
  onCancel: () => void;
  onSuccess: () => void;
  record: FocusLog | null;
}

const FocusRecordDetailModal: React.FC<FocusRecordDetailModalProps> = ({ visible, onCancel, onSuccess, record }) => {
  const { message: messageApi, modal } = App.useApp();
  const discardConfirmRef = useRef<ReturnType<typeof modal.confirm> | null>(null);
  const deleteScopeConfirmRef = useRef<ReturnType<typeof modal.confirm> | null>(null);
  const formDirtyRef = useRef(false);
  const baselineContentRef = useRef('');
  const notifyMessage = (type: 'success' | 'error', text: string) => {
    const fn = messageApi?.[type];
    if (typeof fn === 'function') {
      fn(text);
    } else {
      staticMessage[type](text);
    }
  };
  const notifyMessageRef = useRef(notifyMessage);
  notifyMessageRef.current = notifyMessage;
  const [confirmLoading, setConfirmLoading] = useState(false);
  const submittingRef = useRef(false);
  const [form] = Form.useForm();
  const [content, setContent] = useState('');
  const [lastDurationType, setLastDurationType] = useState<'auto' | 'manual'>('auto');
  const [tasks, setTasks] = useState<Task[]>([]);
  const [allTasks, setAllTasks] = useState<Task[]>([]);
  const [habits, setHabits] = useState<Habit[]>([]);
  const [allHabits, setAllHabits] = useState<Habit[]>([]);
  const [allCourses, setAllCourses] = useState<Course[]>([]);
  const [optionsLoaded, setOptionsLoaded] = useState(false);
  const [sessionSlices, setSessionSlices] = useState<FocusLog[]>([]);
  const [hasCrossMidnightSibling, setHasCrossMidnightSibling] = useState(false);
  const [dayStartHour, setDayStartHour] = useState(0);
  const dayStartHourRef = useRef(0);
  const crossMidnightTouchedRef = useRef(false);
  const watchedTaskId = Form.useWatch('taskId', form) as string | undefined;
  const watchedHabitId = Form.useWatch('habitId', form) as string | undefined;

  useEffect(() => {
    if (!visible) {
      form.resetFields();
      setContent('');
      baselineContentRef.current = '';
      setLastDurationType('auto');
      submittingRef.current = false;
      setConfirmLoading(false);
      crossMidnightTouchedRef.current = false;
      setOptionsLoaded(false);
      setSessionSlices([]);
      setHasCrossMidnightSibling(false);
      return;
    }

    discardConfirmRef.current?.destroy();
    discardConfirmRef.current = null;
    deleteScopeConfirmRef.current?.destroy();
    deleteScopeConfirmRef.current = null;

    setLastDurationType(record && typeof record.duration === 'number' && record.duration > 0 ? 'manual' : 'auto');
    submittingRef.current = false;
    setConfirmLoading(false);
    formDirtyRef.current = false;
    crossMidnightTouchedRef.current = false;
    setOptionsLoaded(false);
    setSessionSlices([]);
    setHasCrossMidnightSibling(false);

    let cancelled = false;
    const fetchOptions = async () => {
      try {
        const dbData = await getDB();
        if (cancelled) return;
        const nextDayStartHour = dbData.settings?.schedule?.dayStartHour ?? 0;
        dayStartHourRef.current = nextDayStartHour;
        setDayStartHour(nextDayStartHour);
        const rawTasks = dbData.tasks || [];
        const rawHabits = dbData.habits || [];
        const rawCourses = dbData.courses || [];
        setAllTasks(rawTasks);
        setTasks(rawTasks.filter((task) => !task.deletedAt));
        setAllHabits(rawHabits);
        setHabits(rawHabits.filter(isActiveHabit));
        setAllCourses(rawCourses);
        setOptionsLoaded(true);
        const rawLogs = dbData.focusLogs || [];
        const activeSessionSlices = record?.sessionId
          ? rawLogs.filter((item) => !item.deletedAt && item.sessionId === record.sessionId)
          : [];
        setSessionSlices(activeSessionSlices);
        setHasCrossMidnightSibling(Boolean(
          record?.sessionId
          && activeSessionSlices.some((item) => item.id !== record.id && item.date !== record.date),
        ));
        if (record && !crossMidnightTouchedRef.current) {
          form.setFieldValue('allowCrossMidnight', isFocusLogCrossMidnight(record.startTime, record.endTime, nextDayStartHour));
        }
      } catch (error) {
        if (!cancelled) {
          setOptionsLoaded(true);
          console.error('Failed to load focus record options:', error);
          notifyMessageRef.current('error', toAppUserFriendlyError(error, '加载选项失败，请重试'));
        }
      }
    };

    void fetchOptions();

    if (record) {
      const isCrossMidnight = isFocusLogCrossMidnight(record.startTime, record.endTime, dayStartHourRef.current);
      const initialContent = record.content || '';
      baselineContentRef.current = initialContent;
      setContent(initialContent);
      form.resetFields();
      form.setFieldsValue({
        date: dayjs(record.date),
        startTime: record.startTime ? dayjs(record.startTime, 'HH:mm') : null,
        endTime: record.endTime ? dayjs(record.endTime, 'HH:mm') : null,
        duration: record.duration,
        taskId: record.taskId,
        habitId: record.habitId,
        tag: record.tag,
        isConcurrent: Boolean(record.isConcurrent),
        allowCrossMidnight: isCrossMidnight,
      });
    } else {
      form.resetFields();
      baselineContentRef.current = '';
      setContent('');
    }

    return () => {
      cancelled = true;
    };
  }, [visible, record, form]);

  const onValuesChange = (
    changedValues: Record<string, unknown>,
    allValues: {
      date?: dayjs.Dayjs;
      startTime?: dayjs.Dayjs;
      endTime?: dayjs.Dayjs;
      duration?: number;
      allowCrossMidnight?: boolean;
    },
  ) => {
    formDirtyRef.current = true;
    const { startTime, endTime, duration } = allValues;

    if ('allowCrossMidnight' in changedValues) {
      crossMidnightTouchedRef.current = true;
    }

    if ('duration' in changedValues) {
      setLastDurationType('manual');
      return;
    }

    if ('startTime' in changedValues || 'endTime' in changedValues || 'allowCrossMidnight' in changedValues) {
      if (startTime && endTime) {
        const activeDayStartHour = dayStartHourRef.current;
        const dateStr = allValues.date?.format?.('YYYY-MM-DD') || formatLogicalDate(undefined, activeDayStartHour);
        const resolved = resolveFocusFormTimeRange({
          date: dateStr,
          startTime: startTime.format('HH:mm'),
          endTime: endTime.format('HH:mm'),
          allowCrossMidnight: Boolean(allValues.allowCrossMidnight),
          dayStartHour: activeDayStartHour,
          dateKind: 'logical',
        });
        if (resolved.ok && resolved.durationMinutes > 0 && resolved.durationMinutes <= 1439) {
          form.setFieldsValue({ duration: resolved.durationMinutes });
          setLastDurationType('auto');
        }
      } else if ((startTime || endTime) && (!duration || lastDurationType === 'auto')) {
        form.setFieldsValue({ duration: 30 });
        setLastDurationType('auto');
      }
    }
  };

  const handleUpdate = async () => {
    if (!visible || !record || submittingRef.current) return;
    submittingRef.current = true;
    setConfirmLoading(true);
    let succeeded = false;

    try {
      const values = await form.validateFields();
      const date = values.date.format('YYYY-MM-DD');

      if (!values.startTime && !values.endTime) {
        notifyMessage('error', '请至少填写开始时间或结束时间');
        return;
      }

      const latestDb = await getDB();
      const activeDayStartHour = latestDb?.settings?.schedule?.dayStartHour ?? dayStartHour;

      const updatedDraft = buildFocusLogDraftFromForm(
        {
          date,
          startTime: values.startTime ? values.startTime.format('HH:mm') : null,
          endTime: values.endTime ? values.endTime.format('HH:mm') : null,
          duration: values.duration,
          tag: values.tag,
          content,
          taskId: values.taskId || undefined,
          habitId: values.habitId || undefined,
          sessionId: record.sessionId,
          isConcurrent: values.isConcurrent,
          allowCrossMidnight: Boolean(values.allowCrossMidnight),
        },
        {
          dayStartHour: activeDayStartHour,
          dateKind: 'logical',
        },
      );

      if (isFocusLogDraftInFuture(updatedDraft, dayjs(), { dayStartHour: activeDayStartHour, dateKind: 'logical' })) {
        notifyMessage('error', '不能补录未来的记录');
        return;
      }

      if (latestDb) {
        const stillExists = latestDb.focusLogs.some((item) => item.id === record.id && !item.deletedAt);
        if (!stillExists) {
          succeeded = true;
          notifyMessage('error', '该记录已被删除');
          onSuccess();
          return;
        }
      }

      if (!values.isConcurrent && latestDb) {
        const excludeIds: string[] = [record.id];
        const conflicts = findFocusLogConflicts(updatedDraft, latestDb.focusLogs, {
          excludeIds,
          dayStartHour: activeDayStartHour,
          draftDateKind: 'logical',
        });
        if (conflicts.length > 0) {
          notifyMessage('error', `与已有记录时间冲突: ${conflicts[0].tag} (${conflicts[0].startTime}-${conflicts[0].endTime})`);
          return;
        }
      }

      const replaceResult = await replaceFocusSession(record.id, updatedDraft, { dateKind: 'logical' });
      if (!replaceResult.changed) {
        succeeded = true;
        notifyMessage('error', '该记录已被删除');
        onSuccess();
        return;
      }
      succeeded = true;
      formDirtyRef.current = false;

      notifyMessage('success', '记录已更新');
      onSuccess();
    } catch (error: unknown) {
      const formErr = error as { errorFields?: Array<{ errors?: string[] }> } | null;
      if (formErr?.errorFields) {
        const firstFieldError = formErr.errorFields?.[0]?.errors?.[0];
        notifyMessage('error', firstFieldError || '请填写完整信息');
      } else {
        console.error('Update failed:', error);
        notifyMessage('error', toAppUserFriendlyError(error, '更新失败'));
      }
    } finally {
      if (!succeeded) {
        submittingRef.current = false;
        setConfirmLoading(false);
      }
    }
  };

  const handleDelete = async (scope: FocusDeleteScope = 'single') => {
    if (!visible || !record || submittingRef.current) return;
    submittingRef.current = true;
    setConfirmLoading(true);
    let succeeded = false;

    try {
      await deleteFocusSession(record.id, { scope });
      succeeded = true;
      notifyMessage('success', '记录已删除');
      onSuccess();
    } catch (error) {
      console.error('Delete failed:', error);
      notifyMessage('error', toAppUserFriendlyError(error, '删除失败'));
    } finally {
      if (!succeeded) {
        submittingRef.current = false;
        setConfirmLoading(false);
      }
    }
  };

  const handleOpenMultiSliceDeleteConfirm = () => {
    if (!visible || !record || submittingRef.current || confirmLoading) return;
    if (deleteScopeConfirmRef.current) return;
    const uniqueDates = Array.from(new Set(sessionSlices.map((item) => item.date))).sort();
    const dateSpanText = uniqueDates.length > 1
      ? `${uniqueDates[0]} 至 ${uniqueDates[uniqueDates.length - 1]}`
      : (uniqueDates[0] ?? record.date);
    deleteScopeConfirmRef.current = modal.confirm({
      title: '选择删除范围',
      content: `该次专注包含 ${sessionSlices.length} 个关联时段（${dateSpanText}），请选择删除范围：`,
      closable: true,
      maskClosable: true,
      keyboard: true,
      rootClassName: paperModalCompatClassNames.root,
      className: paperModalCompatClassNames.confirm,
      onCancel: () => {
        deleteScopeConfirmRef.current = null;
      },
      afterClose: () => {
        deleteScopeConfirmRef.current = null;
      },
      footer: (
        <Space wrap>
          <DSButton
            intent="solid"
            mode="secondary"
            onClick={() => {
              deleteScopeConfirmRef.current?.destroy();
              deleteScopeConfirmRef.current = null;
            }}
          >
            取消
          </DSButton>
          <DSButton
            intent="danger"
            mode="secondary"
            onClick={() => {
              deleteScopeConfirmRef.current?.destroy();
              deleteScopeConfirmRef.current = null;
              void handleDelete('single');
            }}
          >
            仅删除当前时段
          </DSButton>
          <DSButton
            intent="danger"
            mode="primary"
            onClick={() => {
              deleteScopeConfirmRef.current?.destroy();
              deleteScopeConfirmRef.current = null;
              void handleDelete('session');
            }}
          >
            删除整次专注（共 {sessionSlices.length} 段）
          </DSButton>
        </Space>
      ),
    });
  };

  const datePickerClassNames = { popup: { root: paperFloatingPanelClassNames.datePicker } };
  const selectClassNames = { popup: { root: paperFloatingPanelClassNames.select } };

  const taskSelectOptions = useMemo(() => {
    const baseOptions = tasks.map((task) => ({ label: task.title, value: task.id }));
    const activeTaskId = watchedTaskId !== undefined
      ? watchedTaskId
      : (formDirtyRef.current ? undefined : record?.taskId);
    if (activeTaskId && !tasks.some((task) => task.id === activeTaskId)) {
      return [
        {
          label: resolveFallbackTaskOptionLabel(activeTaskId, allTasks, allCourses, optionsLoaded),
          value: activeTaskId,
        },
        ...baseOptions,
      ];
    }
    return baseOptions;
  }, [allCourses, allTasks, optionsLoaded, record?.taskId, tasks, watchedTaskId]);

  const habitSelectOptions = useMemo(() => {
    const baseOptions = habits.map((habit) => ({ label: habit.title, value: habit.id }));
    const activeHabitId = watchedHabitId !== undefined
      ? watchedHabitId
      : (formDirtyRef.current ? undefined : record?.habitId);
    if (activeHabitId && !habits.some((habit) => habit.id === activeHabitId)) {
      return [
        {
          label: resolveFallbackHabitOptionLabel(activeHabitId, allHabits, optionsLoaded),
          value: activeHabitId,
        },
        ...baseOptions,
      ];
    }
    return baseOptions;
  }, [allHabits, habits, optionsLoaded, record?.habitId, watchedHabitId]);

  useEffect(() => {
    if (!visible) {
      discardConfirmRef.current?.destroy();
      discardConfirmRef.current = null;
      deleteScopeConfirmRef.current?.destroy();
      deleteScopeConfirmRef.current = null;
      formDirtyRef.current = false;
    }
  }, [visible]);

  useEffect(() => () => {
    discardConfirmRef.current?.destroy();
    discardConfirmRef.current = null;
    deleteScopeConfirmRef.current?.destroy();
    deleteScopeConfirmRef.current = null;
  }, []);

  const confirmBeforeClose = () => {
    if (submittingRef.current) return false;
    if (!formDirtyRef.current) return true;
    if (!discardConfirmRef.current) {
      discardConfirmRef.current = modal.confirm({
        title: '尚未保存修改，是否直接关闭？',
        content: '关闭后将丢失当前未保存的修改。',
        okText: '直接关闭',
        cancelText: '继续编辑',
        okType: 'danger',
        onOk: () => {
          discardConfirmRef.current = null;
          formDirtyRef.current = false;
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
        className="focus-log-paper-modal"
        title="专注记录详情"
        open={visible}
        subtitle={record?.date ?? undefined}
        onBeforeClose={confirmBeforeClose}
        onClose={onCancel}
        closeDisabled={confirmLoading}
        kind="form"
        width={560}
        fixedFooter
        closeLabel="关闭专注记录详情"
        dataTestId="focus-record-detail-paper-modal"
        footer={[
          sessionSlices.length > 1 ? (
            <DSButton
              key="delete"
              intent="danger"
              mode="secondary"
              icon="trash"
              disabled={confirmLoading}
              onClick={handleOpenMultiSliceDeleteConfirm}
              className="task-edit-paper-form__delete"
            >
              删除
            </DSButton>
          ) : (
            <Popconfirm
              key="delete"
              title="确定要删除这条记录吗？"
              disabled={confirmLoading}
              onConfirm={() => void handleDelete('single')}
              okText="删除"
              cancelText="取消"
              okButtonProps={{ danger: true, loading: confirmLoading, disabled: confirmLoading }}
              classNames={{ root: paperFloatingPanelClassNames.popconfirm }}
            >
              <DSButton
                intent="danger"
                mode="secondary"
                icon="trash"
                disabled={confirmLoading}
                className="task-edit-paper-form__delete"
              >
                删除
              </DSButton>
            </Popconfirm>
          ),
          <DSButton key="cancel" intent="solid" mode="secondary" onClick={handleRequestCancel} disabled={confirmLoading}>
            取消
          </DSButton>,
          <DSButton key="submit" intent="themed" mode="primary" loading={confirmLoading} disabled={confirmLoading} onClick={handleUpdate}>
            更新
          </DSButton>,
        ]}
      >
        <Form form={form} layout="vertical" disabled={confirmLoading} className="paper-form-stack focus-record-detail-paper-form" onValuesChange={onValuesChange}>
          <section className="paper-section-card">
          <div className="paper-form-row">
            <Form.Item name="date" label="日期" rules={[{ required: true }]}>
              <DatePicker
                style={{ width: '100%' }}
                disabledDate={(current) => Boolean(current && current > resolveLogicalDate(undefined, dayStartHour).endOf('day'))}
                classNames={datePickerClassNames}
              />
            </Form.Item>
            <Form.Item
              name="startTime"
              label="开始时间"
              dependencies={['endTime']}
              rules={[
                {
                  validator: async (_, value) => {
                    const endTime = form.getFieldValue('endTime');
                    if (!value && !endTime) {
                      return Promise.reject(new Error('开始时间和结束时间至少填写一个'));
                    }
                    return Promise.resolve();
                  },
                },
              ]}
            >
              <TimePicker format="HH:mm" allowClear placeholder="选择时间" style={{ width: '100%' }} classNames={datePickerClassNames} />
            </Form.Item>
            <Form.Item
              name="endTime"
              label="结束时间"
              dependencies={['startTime', 'allowCrossMidnight', 'date']}
              rules={[
                {
                  validator: async (_, value) => {
                    const startTime = form.getFieldValue('startTime');
                    const allowCrossMidnight = Boolean(form.getFieldValue('allowCrossMidnight'));
                    if (!value && !startTime) {
                      return Promise.reject(new Error('开始时间和结束时间至少填写一个'));
                    }
                    if (startTime && value) {
                      const activeDayStartHour = dayStartHourRef.current;
                      const dateStr = form.getFieldValue('date')?.format?.('YYYY-MM-DD')
                        || formatLogicalDate(undefined, activeDayStartHour);
                      const resolved = resolveFocusFormTimeRange({
                        date: dateStr,
                        startTime: startTime.format('HH:mm'),
                        endTime: value.format('HH:mm'),
                        allowCrossMidnight,
                        dayStartHour: activeDayStartHour,
                        dateKind: 'logical',
                      });
                      if (!resolved.ok && resolved.reason !== 'invalid') {
                        return Promise.reject(new Error(resolved.message));
                      }
                    }
                    return Promise.resolve();
                  },
                },
              ]}
            >
              <TimePicker format="HH:mm" allowClear placeholder="选择时间" style={{ width: '100%' }} classNames={datePickerClassNames} />
            </Form.Item>
          </div>
          <Form.Item name="allowCrossMidnight" valuePropName="checked" style={{ marginTop: 8, marginBottom: 0 }}>
            <DSCheckbox disabled={confirmLoading}>跨午夜（次日结束）</DSCheckbox>
          </Form.Item>
          {hasCrossMidnightSibling ? (
            <div
              role="note"
              style={{
                marginTop: 8,
                padding: '6px 10px',
                borderRadius: 6,
                fontSize: 12,
                lineHeight: 1.5,
                color: 'var(--lm-paper-text-secondary)',
                background: 'var(--lm-paper-surface-subtle)',
                border: '1px solid var(--lm-paper-line)',
              }}
            >
              仅修改当前时段，另一跨夜段保持独立
            </div>
          ) : null}
          </section>

          <section className="paper-section-card">
          {/* 时长 | 标签一行，关联任务 | 关联习惯一行（字段不减，只是不再各占整行）。 */}
          <div className="paper-form-grid">
            <Form.Item
              name="duration"
              label="时长(分钟)"
              dependencies={['startTime', 'endTime', 'allowCrossMidnight', 'date']}
              rules={[
                { required: true },
                {
                  validator: async (_, value) => {
                    if (typeof value !== 'number' || !Number.isFinite(value)) {
                      return Promise.resolve();
                    }
                    if (!Number.isInteger(value)) {
                      return Promise.reject(new Error('专注时长必须为正整数'));
                    }
                    const startTime = form.getFieldValue('startTime');
                    const endTime = form.getFieldValue('endTime');
                    if (startTime && endTime) {
                      const activeDayStartHour = dayStartHourRef.current;
                      const dateStr = form.getFieldValue('date')?.format?.('YYYY-MM-DD')
                        || formatLogicalDate(undefined, activeDayStartHour);
                      const resolved = resolveFocusFormTimeRange({
                        date: dateStr,
                        startTime: startTime.format('HH:mm'),
                        endTime: endTime.format('HH:mm'),
                        allowCrossMidnight: Boolean(form.getFieldValue('allowCrossMidnight')),
                        dayStartHour: activeDayStartHour,
                        dateKind: 'logical',
                      });
                      if (resolved.ok && value > resolved.durationMinutes) {
                        return Promise.reject(new Error('专注时长不能超过起止时间跨度'));
                      }
                    }
                    return Promise.resolve();
                  },
                },
              ]}
            >
              <InputNumber min={1} max={1439} precision={0} style={{ width: '100%' }} />
            </Form.Item>

            <Form.Item
              name="tag"
              label="专注内容"
              rules={[
                { required: true, whitespace: true, message: '请输入专注内容' },
                { max: 200, message: '专注内容不能超过 200 个字符' },
              ]}
            >
              <DSInput maxLength={200} disabled={confirmLoading} />
            </Form.Item>
          </div>
          </section>

          <section className="paper-section-card">
          <div className="paper-form-grid">
            <div data-testid="focus-detail-task-select" style={{ width: '100%' }}>
              <Form.Item name="taskId" label="关联任务">
                <Select
                  style={{ width: '100%' }}
                  allowClear
                  showSearch
                  placeholder="不关联"
                  optionFilterProp="label"
                  options={taskSelectOptions}
                  classNames={selectClassNames}
                />
              </Form.Item>
            </div>

            <div data-testid="focus-detail-habit-select" style={{ width: '100%' }}>
              <Form.Item name="habitId" label="关联习惯">
                <Select
                  style={{ width: '100%' }}
                  allowClear
                  showSearch
                  placeholder="不关联"
                  optionFilterProp="label"
                  options={habitSelectOptions}
                  classNames={selectClassNames}
                />
              </Form.Item>
            </div>
          </div>
          </section>

          <section className="paper-section-card">
            <Form.Item name="isConcurrent" valuePropName="checked" style={{ marginBottom: 0 }}>
              <DSCheckbox disabled={confirmLoading}>允许时间重叠</DSCheckbox>
            </Form.Item>
          </section>

          <section className="paper-section-card">
            <Form.Item label="记录内容/笔记" style={{ marginBottom: 0 }}>
              <MarkdownEditor
                value={content}
                onChange={(val) => {
                  const nextContent = val || '';
                  setContent(nextContent);
                  if (nextContent !== baselineContentRef.current) {
                    formDirtyRef.current = true;
                  }
                }}
                height={160}
                readOnly={confirmLoading}
              />
            </Form.Item>
          </section>
        </Form>
      </PaperModal>
    </>
  );
};

export default FocusRecordDetailModal;
