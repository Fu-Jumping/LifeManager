import React, { useEffect, useState } from 'react';
import { Modal, Form, DatePicker, TimePicker, InputNumber, Input, message, Checkbox, Select } from 'antd';
import dayjs from 'dayjs';
import MarkdownEditor from './MarkdownEditor';
import { addFocusSession } from '../commands/focus';
import { getDB } from '../services/db';
import type { FocusLog, Habit, Task } from '../types';
import { buildFocusLogDraftFromForm, findFocusLogConflicts, isFocusLogDraftInFuture } from '../utils/focusLogForm';
import { isActiveHabit } from '../utils/syncFilters';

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
    if (!visible) return;

    const fetchOptions = async () => {
      const dbData = await getDB();
      setExistingLogs(dbData.focusLogs || []);
      setTasks((dbData.tasks || []).filter((task) => !task.deletedAt));
      setHabits((dbData.habits || []).filter(isActiveHabit));
    };

    void fetchOptions();
    setTagDirty(false);
  }, [visible]);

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

    if ('startTime' in changedValues || 'endTime' in changedValues) {
      if (startTime && endTime) {
        let diff = endTime.diff(startTime, 'minute');
        if (diff < 0) diff += 24 * 60;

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
      setTagDirty(false);
    } catch (error: any) {
      if (error?.errorFields) {
        message.error('请填写完整信息');
      } else {
        console.error('Operation failed:', error);
        message.error('保存失败，请重试');
      }
    } finally {
      setConfirmLoading(false);
    }
  };

  return (
    <>
      <Form form={manualForm} component={false} />
      <Modal
        title="手动添加记录"
        open={visible}
        onOk={handleManualAdd}
        confirmLoading={confirmLoading}
        onCancel={onCancel}
        width={800}
        destroyOnHidden
      >
        <Form
          form={manualForm}
          layout="vertical"
          initialValues={{ date: dayjs(), duration: 30, tag: '自主学习' }}
          onValuesChange={onValuesChange}
        >
          <div style={{ display: 'flex', gap: 16 }}>
            <Form.Item name="date" label="日期" rules={[{ required: true }]}>
              <DatePicker disabledDate={(current) => current && current > dayjs().endOf('day')} />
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
              <TimePicker format="HH:mm" allowClear />
            </Form.Item>
            <Form.Item
              name="endTime"
              label="结束时间"
              rules={[
                {
                  validator: async (_, value) => {
                    const startTime = manualForm.getFieldValue('startTime');
                    if (!value && !startTime) {
                      return Promise.reject(new Error('开始时间和结束时间至少填写一个'));
                    }
                    return Promise.resolve();
                  },
                },
              ]}
            >
              <TimePicker format="HH:mm" allowClear />
            </Form.Item>
          </div>

          <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap' }}>
            <Form.Item
              name="duration"
              label="时长(分钟)"
              rules={[{ required: true }]}
              help={lastDurationType === 'auto' ? '根据时间自动计算' : '用户手动修改'}
              style={{ width: 140 }}
            >
              <InputNumber min={1} style={{ width: '100%' }} />
            </Form.Item>

            <div data-testid="supplementary-task-select" style={{ width: 220 }}>
              <Form.Item name="taskId" label="关联任务">
                <Select
                  allowClear
                  showSearch
                  placeholder="不关联"
                  optionFilterProp="label"
                  options={tasks.map((task) => ({ label: task.title, value: task.id }))}
                />
              </Form.Item>
            </div>

            <div data-testid="supplementary-habit-select" style={{ width: 220 }}>
              <Form.Item name="habitId" label="关联习惯">
                <Select
                  allowClear
                  showSearch
                  placeholder="不关联"
                  optionFilterProp="label"
                  options={habits.map((habit) => ({ label: habit.title, value: habit.id }))}
                />
              </Form.Item>
            </div>

            <Form.Item name="tag" label="标签" rules={[{ required: true }]} style={{ flex: 1, minWidth: 180 }}>
              <Input />
            </Form.Item>
          </div>

          <Form.Item name="isConcurrent" valuePropName="checked">
            <Checkbox>允许时间重叠</Checkbox>
          </Form.Item>

          <Form.Item label="记录内容/笔记 (Markdown)">
            <MarkdownEditor value={manualContent} onChange={(val) => setManualContent(val || '')} height={300} />
          </Form.Item>
        </Form>
      </Modal>
    </>
  );
};

export default SupplementaryFocusModal;
