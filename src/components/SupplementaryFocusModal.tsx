import React, { useEffect, useState } from 'react';
import { DatePicker, Form, InputNumber, Select, TimePicker, message } from 'antd';
import dayjs from 'dayjs';
import MarkdownEditor from './MarkdownEditor';
import { addFocusSession } from '../commands/focus';
import { getDB } from '../services/db';
import type { FocusLog, Habit, Task } from '../types';
import { buildFocusLogDraftFromForm, findFocusLogConflicts, isFocusLogDraftInFuture } from '../utils/focusLogForm';
import { isActiveHabit } from '../utils/syncFilters';

import { PaperModal, paperFloatingPanelClassNames } from './paper';
import { DSButton, DSCheckbox, DSInput } from './design-system';

interface SupplementaryFocusModalProps {
  visible: boolean;
  onCancel: () => void;
  onSuccess: () => void;
}

const SupplementaryFocusModal: React.FC<SupplementaryFocusModalProps> = ({ visible, onCancel, onSuccess }) => {
  const [confirmLoading, setConfirmLoading] = useState(false);
  const [manualForm] = Form.useForm();
  const [manualContent, setManualContent] = useState('');
  const [lastDurationType, setLastDurationType] = useState<'auto' | 'manual'>('auto');
  const [existingLogs, setExistingLogs] = useState<FocusLog[]>([]);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [habits, setHabits] = useState<Habit[]>([]);
  const [tagDirty, setTagDirty] = useState(false);

  useEffect(() => {
    if (!visible) {
      manualForm.resetFields();
      setManualContent('');
      setLastDurationType('auto');
      setTagDirty(false);
      return;
    }

    manualForm.resetFields();
    manualForm.setFieldsValue({
      date: dayjs(),
      duration: 30,
      tag: '自主学习',
      isConcurrent: false,
      allowCrossMidnight: false,
    });
    setManualContent('');
    setLastDurationType('auto');
    setTagDirty(false);

    let cancelled = false;
    const fetchOptions = async () => {
      const dbData = await getDB();
      if (cancelled) return;
      setExistingLogs(dbData.focusLogs || []);
      setTasks((dbData.tasks || []).filter((task) => !task.deletedAt));
      setHabits((dbData.habits || []).filter(isActiveHabit));
    };

    void fetchOptions();
    return () => {
      cancelled = true;
    };
  }, [visible, manualForm]);

  const onValuesChange = (changedValues: any, allValues: any) => {
    const { startTime, endTime, duration } = allValues;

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
      setLastDurationType('manual');
      return;
    }

    if ('startTime' in changedValues || 'endTime' in changedValues || 'allowCrossMidnight' in changedValues) {
      if (startTime && endTime) {
        const startMinutes = startTime.hour() * 60 + startTime.minute();
        const endMinutes = endTime.hour() * 60 + endTime.minute();
        let diff = endMinutes - startMinutes;
        if (diff < 0 && allValues.allowCrossMidnight) {
          diff += 24 * 60;
        }

        if (diff > 0) {
          manualForm.setFieldsValue({ duration: diff });
          setLastDurationType('auto');
        }
      } else if ((startTime || endTime) && (!duration || lastDurationType === 'auto')) {
        manualForm.setFieldsValue({ duration: 30 });
        setLastDurationType('auto');
      }
    }
  };

  const handleManualAdd = async () => {
    try {
      setConfirmLoading(true);
      const values = await manualForm.validateFields();
      const date = values.date.format('YYYY-MM-DD');

      if (!values.startTime && !values.endTime) {
        message.error('请至少填写开始时间或结束时间');
        setConfirmLoading(false);
        return;
      }

      const draft = buildFocusLogDraftFromForm({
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
      });

      if (isFocusLogDraftInFuture(draft, dayjs())) {
        message.error('不能补录未来的记录');
        setConfirmLoading(false);
        return;
      }

      if (!values.isConcurrent) {
        const conflicts = findFocusLogConflicts(draft, existingLogs);
        if (conflicts.length > 0) {
          message.error(`与已有记录时间冲突: ${conflicts[0].tag} (${conflicts[0].startTime}-${conflicts[0].endTime})`);
          setConfirmLoading(false);
          return;
        }
      }

      await addFocusSession(draft);

      message.success('记录补录成功');
      onSuccess();
      manualForm.resetFields();
      setManualContent('');
      setLastDurationType('auto');
      setTagDirty(false);
    } catch (error: any) {
      if (error?.errorFields) {
        const firstFieldError = error.errorFields?.[0]?.errors?.[0];
        message.error(firstFieldError || '请填写完整信息');
      } else {
        console.error('Operation failed:', error);
        message.error('保存失败，请重试');
      }
    } finally {
      setConfirmLoading(false);
    }
  };

  const datePickerClassNames = { popup: { root: paperFloatingPanelClassNames.datePicker } };
  const selectClassNames = { popup: { root: paperFloatingPanelClassNames.select } };

  return (
    <>
      <Form form={manualForm} component={false} />
      <PaperModal
        className="focus-log-paper-modal"
        title="补录今日专注记录"
        open={visible}
        onClose={onCancel}
        kind="form"
        width={560}
        fixedFooter
        closeLabel="关闭手动补录"
        dataTestId="supplementary-focus-paper-modal"
        footer={[
          <DSButton key="cancel" intent="solid" mode="secondary" onClick={onCancel} disabled={confirmLoading}>
            取消
          </DSButton>,
          <DSButton key="submit" intent="themed" mode="primary" loading={confirmLoading} onClick={handleManualAdd}>
            保存记录
          </DSButton>,
        ]}
      >
        <Form
          form={manualForm}
          layout="vertical"
          className="paper-form-stack supplementary-focus-paper-form"
          initialValues={{ date: dayjs(), duration: 30, tag: '自主学习', isConcurrent: false, allowCrossMidnight: false }}
          onValuesChange={onValuesChange}
        >
          <section className="paper-section-card">
            <Form.Item name="tag" label="专注内容" rules={[{ required: true }]}>
              <DSInput placeholder="例如：高数第四章刷题" />
            </Form.Item>
          </section>

          <section className="paper-section-card">
          <div className="paper-form-row">
            <Form.Item name="date" label="日期" rules={[{ required: true }]}>
              <DatePicker
                style={{ width: '100%' }}
                disabledDate={(current) => current && current > dayjs().endOf('day')}
                classNames={datePickerClassNames}
              />
            </Form.Item>
            <Form.Item
              name="startTime"
              label="开始时间"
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
              dependencies={['startTime', 'allowCrossMidnight']}
              rules={[
                {
                  validator: async (_, value) => {
                    const startTime = manualForm.getFieldValue('startTime');
                    const allowCrossMidnight = Boolean(manualForm.getFieldValue('allowCrossMidnight'));
                    if (!value && !startTime) {
                      return Promise.reject(new Error('开始时间和结束时间至少填写一个'));
                    }
                    if (startTime && value) {
                      const startStr = startTime.format('HH:mm');
                      const endStr = value.format('HH:mm');
                      if (startStr === endStr) {
                        return Promise.reject(new Error('开始时间与结束时间不能相同'));
                      }
                      if (endStr < startStr && !allowCrossMidnight) {
                        return Promise.reject(new Error('结束时间不能早于开始时间；如跨零点请勾选“跨午夜”'));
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
            <DSCheckbox>跨午夜（次日结束）</DSCheckbox>
          </Form.Item>
          </section>

          {/* 时长与快捷时长占整行（原型行 24702-24712：耗时输入框在上、四个快捷值在下），
              关联任务 / 关联习惯两个真实字段并排在下一行。 */}
          <section className="paper-section-card">
            <Form.Item
              name="duration"
              label="时长(分钟)"
              rules={[{ required: true }]}
            >
              <InputNumber min={1} max={300} style={{ width: '100%' }} />
            </Form.Item>

            <div className="focus-manual-presets" role="group" aria-label="快捷时长">
              {[15, 25, 45, 60].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  className="focus-chip"
                  data-manual-preset={preset}
                  onClick={() => {
                    manualForm.setFieldsValue({ duration: preset });
                    setLastDurationType('manual');
                  }}
                >
                  {preset} 分钟
                </button>
              ))}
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
              <DSCheckbox>允许时间重叠</DSCheckbox>
            </Form.Item>
          </section>

          <section className="paper-section-card">
            <Form.Item label="记录内容/笔记 (Markdown)" style={{ marginBottom: 0 }}>
              <MarkdownEditor value={manualContent} onChange={(val) => setManualContent(val || '')} height={160} />
            </Form.Item>
          </section>
        </Form>
      </PaperModal>
    </>
  );
};

export default SupplementaryFocusModal;
