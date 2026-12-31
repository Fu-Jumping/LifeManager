import React, { useEffect, useRef, useState } from 'react';
import { App, DatePicker, Form, InputNumber, message as staticMessage, Select, TimePicker } from 'antd';
import dayjs from 'dayjs';
import MarkdownEditor from './MarkdownEditor';
import { addFocusSession } from '../commands/focus';
import { getDB } from '../services/db';
import type { FocusLog, Habit, Task } from '../types';
import { buildFocusLogDraftFromForm, findFocusLogConflicts, isFocusLogDraftInFuture, resolveFocusFormTimeRange } from '../utils/focusLogForm';
import { formatLogicalDate, resolveLogicalDate } from '../utils/logicalDate';
import { isActiveHabit } from '../utils/syncFilters';
import { toAppUserFriendlyError } from '../shared/userFacingErrors';

import { PaperModal, paperFloatingPanelClassNames } from './paper';
import { DSButton, DSCheckbox, DSInput } from './design-system';

interface SupplementaryFocusModalProps {
  visible: boolean;
  onCancel: () => void;
  onSuccess: () => void;
  defaultDate?: string;
}

const resolveInitialModalDate = (defaultDate: string | undefined, dayStartHour: number): dayjs.Dayjs => {
  if (defaultDate) {
    const parsed = dayjs(defaultDate);
    if (parsed.isValid()) {
      return parsed;
    }
  }
  return resolveLogicalDate(undefined, dayStartHour);
};

const SupplementaryFocusModal: React.FC<SupplementaryFocusModalProps> = ({
  visible,
  onCancel,
  onSuccess,
  defaultDate,
}) => {
  const { message: messageApi, modal } = App.useApp();
  const discardConfirmRef = useRef<ReturnType<typeof modal.confirm> | null>(null);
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
  const [manualForm] = Form.useForm();
  const [selectedDuration, setSelectedDuration] = useState<number | null>(30);
  const [manualContent, setManualContent] = useState('');
  const [lastDurationType, setLastDurationType] = useState<'auto' | 'manual'>('auto');
  const [existingLogs, setExistingLogs] = useState<FocusLog[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [habits, setHabits] = useState<Habit[]>([]);
  const [dayStartHour, setDayStartHour] = useState(0);
  const dayStartHourRef = useRef(0);
  const dateManuallyEditedRef = useRef(false);
  const [tagDirty, setTagDirty] = useState(false);

  useEffect(() => {
    if (!visible) {
      manualForm.resetFields();
      setSelectedDuration(null);
      setManualContent('');
      baselineContentRef.current = '';
      setLastDurationType('auto');
      setTagDirty(false);
      dateManuallyEditedRef.current = false;
      submittingRef.current = false;
      setConfirmLoading(false);
      return;
    }

    submittingRef.current = false;
    setConfirmLoading(false);
    formDirtyRef.current = false;
    baselineContentRef.current = '';
    dateManuallyEditedRef.current = false;
    manualForm.resetFields();
    manualForm.setFieldsValue({
      date: resolveInitialModalDate(defaultDate, dayStartHourRef.current),
      duration: 30,
      tag: '自主学习',
      isConcurrent: false,
      allowCrossMidnight: false,
    });
    setSelectedDuration(30);
    setManualContent('');
    setLastDurationType('auto');
    setTagDirty(false);

    let cancelled = false;
    const fetchOptions = async () => {
      try {
        const dbData = await getDB();
        if (cancelled) return;
        const nextDayStartHour = dbData.settings?.schedule?.dayStartHour ?? 0;
        dayStartHourRef.current = nextDayStartHour;
        setDayStartHour(nextDayStartHour);
        if (!dateManuallyEditedRef.current) {
          manualForm.setFieldsValue({
            date: resolveInitialModalDate(defaultDate, nextDayStartHour),
          });
        }
        setExistingLogs(dbData.focusLogs || []);
        setTasks((dbData.tasks || []).filter((task) => !task.deletedAt));
        setHabits((dbData.habits || []).filter(isActiveHabit));
      } catch (error) {
        if (!cancelled) {
          console.error('Failed to load supplementary focus options:', error);
          notifyMessageRef.current('error', toAppUserFriendlyError(error, '加载选项失败，请重试'));
        }
      }
    };

    void fetchOptions();
    return () => {
      cancelled = true;
    };
  }, [visible, manualForm, defaultDate]);

  const onValuesChange = (
    changedValues: {
      taskId?: string;
      habitId?: string;
      duration?: unknown;
      [key: string]: unknown;
    },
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

    if ('date' in changedValues) {
      dateManuallyEditedRef.current = true;
    }

    if ('tag' in changedValues) {
      setTagDirty(true);
    }

    if (!tagDirty) {
      if ('taskId' in changedValues && changedValues.taskId) {
        const task = tasks.find((item) => item.id === changedValues.taskId);
        if (task) manualForm.setFieldsValue({ tag: task.title });
      }
      if ('habitId' in changedValues && changedValues.habitId) {
        const habit = habits.find((item) => item.id === changedValues.habitId);
        if (habit) manualForm.setFieldsValue({ tag: habit.title });
      }
    }

    if ('duration' in changedValues) {
      setSelectedDuration(typeof changedValues.duration === 'number' ? changedValues.duration : null);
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
          manualForm.setFieldsValue({ duration: resolved.durationMinutes });
          setSelectedDuration(resolved.durationMinutes);
          setLastDurationType('auto');
        }
      } else if ((startTime || endTime) && (!duration || lastDurationType === 'auto')) {
        manualForm.setFieldsValue({ duration: 30 });
        setSelectedDuration(30);
        setLastDurationType('auto');
      }
    }
  };

  const handleManualAdd = async () => {
    if (!visible || submittingRef.current) return;
    submittingRef.current = true;
    setConfirmLoading(true);
    let succeeded = false;
    try {
      const values = await manualForm.validateFields();
      const date = values.date.format('YYYY-MM-DD');

      if (!values.startTime && !values.endTime) {
        notifyMessage('error', '请至少填写开始时间或结束时间');
        return;
      }

      const latestDb = await getDB();
      const activeDayStartHour = latestDb?.settings?.schedule?.dayStartHour ?? dayStartHour;

      const draft = buildFocusLogDraftFromForm(
        {
          date,
          startTime: values.startTime ? values.startTime.format('HH:mm') : null,
          endTime: values.endTime ? values.endTime.format('HH:mm') : null,
          duration: values.duration,
          tag: values.tag,
          content: manualContent,
          taskId: values.taskId || undefined,
          habitId: values.habitId || undefined,
          isConcurrent: values.isConcurrent,
          allowCrossMidnight: Boolean(values.allowCrossMidnight),
        },
        {
          dayStartHour: activeDayStartHour,
          dateKind: 'logical',
        },
      );

      if (isFocusLogDraftInFuture(draft, dayjs(), { dayStartHour: activeDayStartHour, dateKind: 'logical' })) {
        notifyMessage('error', '不能补录未来的记录');
        return;
      }

      if (!values.isConcurrent) {
        const latestLogs = latestDb?.focusLogs ?? existingLogs;
        const conflicts = findFocusLogConflicts(draft, latestLogs, {
          dayStartHour: activeDayStartHour,
          draftDateKind: 'logical',
        });
        if (conflicts.length > 0) {
          notifyMessage('error', `与已有记录时间冲突: ${conflicts[0].tag} (${conflicts[0].startTime}-${conflicts[0].endTime})`);
          return;
        }
      }

      await addFocusSession(draft, { dateKind: 'logical' });

      succeeded = true;
      formDirtyRef.current = false;
      notifyMessage('success', '记录补录成功');
      onSuccess();
      manualForm.resetFields();
      setSelectedDuration(null);
      setManualContent('');
      setLastDurationType('auto');
      setTagDirty(false);
    } catch (error: unknown) {
      const formErr = error as { errorFields?: Array<{ errors?: string[] }> } | null;
      if (formErr?.errorFields) {
        const firstFieldError = formErr.errorFields?.[0]?.errors?.[0];
        notifyMessage('error', firstFieldError || '请填写完整信息');
      } else {
        console.error('Operation failed:', error);
        notifyMessage('error', toAppUserFriendlyError(error, '保存失败，请重试'));
      }
    } finally {
      if (!succeeded) {
        submittingRef.current = false;
        setConfirmLoading(false);
      }
    }
  };

  const datePickerClassNames = { popup: { root: paperFloatingPanelClassNames.datePicker } };
  const selectClassNames = { popup: { root: paperFloatingPanelClassNames.select } };

  useEffect(() => {
    if (!visible) {
      discardConfirmRef.current?.destroy();
      discardConfirmRef.current = null;
      formDirtyRef.current = false;
    }
  }, [visible]);

  useEffect(() => () => {
    discardConfirmRef.current?.destroy();
    discardConfirmRef.current = null;
  }, []);

  const confirmBeforeClose = () => {
    if (submittingRef.current) return false;
    if (!formDirtyRef.current) return true;
    if (!discardConfirmRef.current) {
      discardConfirmRef.current = modal.confirm({
        title: '尚未保存补录内容，是否直接关闭？',
        content: '关闭后将丢失已填写的补录内容。',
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
      {!visible ? <Form form={manualForm} component={false} /> : null}
      <PaperModal
        className="focus-log-paper-modal"
        title="补录专注记录"
        open={visible}
        onBeforeClose={confirmBeforeClose}
        onClose={onCancel}
        closeDisabled={confirmLoading}
        kind="form"
        width={560}
        fixedFooter
        closeLabel="关闭手动补录"
        dataTestId="supplementary-focus-paper-modal"
        footer={[
          <DSButton key="cancel" intent="solid" mode="secondary" onClick={handleRequestCancel} disabled={confirmLoading}>
            取消
          </DSButton>,
          <DSButton key="submit" intent="themed" mode="primary" loading={confirmLoading} disabled={confirmLoading} onClick={handleManualAdd}>
            保存记录
          </DSButton>,
        ]}
      >
        <Form
          form={manualForm}
          layout="vertical"
          disabled={confirmLoading}
          className="paper-form-stack supplementary-focus-paper-form"
          initialValues={{ date: resolveInitialModalDate(defaultDate, dayStartHour), duration: 30, tag: '自主学习', isConcurrent: false, allowCrossMidnight: false }}
          onValuesChange={onValuesChange}
        >
          <section className="paper-section-card">
            <Form.Item
              name="tag"
              label="专注内容"
              rules={[
                { required: true, whitespace: true, message: '请输入专注内容' },
                { max: 200, message: '专注内容不能超过 200 个字符' },
              ]}
            >
              <DSInput placeholder="例如：高数第四章刷题" maxLength={200} disabled={confirmLoading} />
            </Form.Item>
          </section>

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
                    const endTime = manualForm.getFieldValue('endTime');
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
                    const startTime = manualForm.getFieldValue('startTime');
                    const allowCrossMidnight = Boolean(manualForm.getFieldValue('allowCrossMidnight'));
                    if (!value && !startTime) {
                      return Promise.reject(new Error('开始时间和结束时间至少填写一个'));
                    }
                    if (startTime && value) {
                      const activeDayStartHour = dayStartHourRef.current;
                      const dateStr = manualForm.getFieldValue('date')?.format?.('YYYY-MM-DD')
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
          </section>

          {/* 时长与快捷时长占整行（原型行 24702-24712：耗时输入框在上、四个快捷值在下），
              关联任务 / 关联习惯两个真实字段并排在下一行。 */}
          <section className="paper-section-card">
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
                    const startTime = manualForm.getFieldValue('startTime');
                    const endTime = manualForm.getFieldValue('endTime');
                    if (startTime && endTime) {
                      const activeDayStartHour = dayStartHourRef.current;
                      const dateStr = manualForm.getFieldValue('date')?.format?.('YYYY-MM-DD')
                        || formatLogicalDate(undefined, activeDayStartHour);
                      const resolved = resolveFocusFormTimeRange({
                        date: dateStr,
                        startTime: startTime.format('HH:mm'),
                        endTime: endTime.format('HH:mm'),
                        allowCrossMidnight: Boolean(manualForm.getFieldValue('allowCrossMidnight')),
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

            <div className="focus-manual-presets" role="group" aria-label="快捷时长">
              {[15, 25, 45, 60].map((preset) => {
                const isActive = selectedDuration === preset;
                return (
                  <button
                    key={preset}
                    type="button"
                    className={`focus-chip${isActive ? ' is-active' : ''}`}
                    aria-pressed={isActive}
                    data-manual-preset={preset}
                    disabled={confirmLoading}
                    onClick={() => {
                      if (confirmLoading) return;
                      formDirtyRef.current = true;
                      manualForm.setFieldsValue({ duration: preset });
                      setSelectedDuration(preset);
                      setLastDurationType('manual');
                    }}
                  >
                    {preset} 分钟
                  </button>
                );
              })}
            </div>
          </section>

          <section className="paper-section-card">
          <div className="paper-form-grid">
            <div data-testid="supplementary-task-select" style={{ width: '100%' }}>
              <Form.Item name="taskId" label="关联任务">
                <Select
                  style={{ width: '100%' }}
                  allowClear
                  showSearch
                  placeholder="不关联"
                  optionFilterProp="label"
                  options={tasks.map((task) => ({ label: task.title, value: task.id }))}
                  classNames={selectClassNames}
                />
              </Form.Item>
            </div>

            <div data-testid="supplementary-habit-select" style={{ width: '100%' }}>
              <Form.Item name="habitId" label="关联习惯">
                <Select
                  style={{ width: '100%' }}
                  allowClear
                  showSearch
                  placeholder="不关联"
                  optionFilterProp="label"
                  options={habits.map((habit) => ({ label: habit.title, value: habit.id }))}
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
                value={manualContent}
                onChange={(val) => {
                  const nextContent = val || '';
                  setManualContent(nextContent);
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

export default SupplementaryFocusModal;
