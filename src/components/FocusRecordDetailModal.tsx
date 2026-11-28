import React, { useEffect, useState } from 'react';
import { Button, Checkbox, DatePicker, Form, Input, InputNumber, Popconfirm, Select, TimePicker, message } from 'antd';
import { DeleteOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import MarkdownEditor from './MarkdownEditor';
import { deleteFocusSession, replaceFocusSession } from '../commands/focus';
import { getDB } from '../services/db';
import type { FocusLog, Habit, Task } from '../types';
import { buildFocusLogDraftFromForm, findFocusLogConflicts, isFocusLogDraftInFuture } from '../utils/focusLogForm';
import { isActiveHabit } from '../utils/syncFilters';
import { greenhouseModalFloatingPanelClassNames } from './greenhouse-modal';
import { PaperModal } from './paper';

interface FocusRecordDetailModalProps {
  visible: boolean;
  onCancel: () => void;
  onSuccess: () => void;
  record: FocusLog | null;
}

const FocusRecordDetailModal: React.FC<FocusRecordDetailModalProps> = ({ visible, onCancel, onSuccess, record }) => {
  const [confirmLoading, setConfirmLoading] = useState(false);
  const [form] = Form.useForm();
  const [content, setContent] = useState('');
  const [lastDurationType, setLastDurationType] = useState<'auto' | 'manual'>('auto');
  const [tasks, setTasks] = useState<Task[]>([]);
  const [habits, setHabits] = useState<Habit[]>([]);

  useEffect(() => {
    if (!visible) return;

    const fetchOptions = async () => {
      const dbData = await getDB();
      setTasks((dbData.tasks || []).filter((task) => !task.deletedAt));
      setHabits((dbData.habits || []).filter(isActiveHabit));
    };

    void fetchOptions();

    if (record) {
      setContent(record.content || '');
      form.setFieldsValue({
        date: dayjs(record.date),
        startTime: record.startTime ? dayjs(record.startTime, 'HH:mm') : null,
        endTime: record.endTime ? dayjs(record.endTime, 'HH:mm') : null,
        duration: record.duration,
        taskId: record.taskId,
        habitId: record.habitId,
        tag: record.tag,
        isConcurrent: record.isConcurrent,
      });
    } else {
      form.resetFields();
      setContent('');
    }
  }, [visible, record, form]);

  const onValuesChange = (changedValues: any, allValues: any) => {
    const { startTime, endTime, duration } = allValues;

    if ('duration' in changedValues) {
      setLastDurationType('manual');
      return;
    }

    if ('startTime' in changedValues || 'endTime' in changedValues) {
      if (startTime && endTime) {
        let diff = endTime.diff(startTime, 'minute');
        if (diff < 0) diff += 24 * 60;

        if (diff > 0) {
          form.setFieldsValue({ duration: diff });
          setLastDurationType('auto');
        }
      } else if ((startTime || endTime) && (!duration || lastDurationType === 'auto')) {
        form.setFieldsValue({ duration: 30 });
        setLastDurationType('auto');
      }
    }
  };

  const handleUpdate = async () => {
    if (!record) return;

    try {
      setConfirmLoading(true);
      const values = await form.validateFields();
      const date = values.date.format('YYYY-MM-DD');

      if (!values.startTime && !values.endTime) {
        message.error('请至少填写开始时间或结束时间');
        setConfirmLoading(false);
        return;
      }

      const updatedDraft = buildFocusLogDraftFromForm({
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
      });

      if (isFocusLogDraftInFuture(updatedDraft, dayjs())) {
        message.error('不能补录未来的记录');
        setConfirmLoading(false);
        return;
      }

      if (!values.isConcurrent) {
        const dbData = await getDB();
        const conflicts = findFocusLogConflicts(updatedDraft, dbData.focusLogs, {
          excludeIds: [record.id],
          excludeSessionIds: record.sessionId ? [record.sessionId] : [],
        });
        if (conflicts.length > 0) {
          message.error(`与已有记录时间冲突: ${conflicts[0].tag} (${conflicts[0].startTime}-${conflicts[0].endTime})`);
          setConfirmLoading(false);
          return;
        }
      }

      await replaceFocusSession(record.id, updatedDraft);

      message.success('记录已更新');
      onSuccess();
    } catch (error) {
      console.error('Update failed:', error);
      message.error('更新失败');
    } finally {
      setConfirmLoading(false);
    }
  };

  const handleDelete = async () => {
    if (!record) return;

    try {
      setConfirmLoading(true);
      await deleteFocusSession(record.id);
      message.success('记录已删除');
      onSuccess();
    } catch (error) {
      console.error('Delete failed:', error);
      message.error('删除失败');
    } finally {
      setConfirmLoading(false);
    }
  };

  const datePickerClassNames = { popup: { root: greenhouseModalFloatingPanelClassNames.datePicker } };
  const selectClassNames = { popup: { root: greenhouseModalFloatingPanelClassNames.select } };

  return (
    <>
      <Form form={form} component={false} />
      <PaperModal
        title="专注记录详情"
        open={visible}
        subtitle={record?.date ?? undefined}
        onClose={onCancel}
        kind="form"
        size="wide"
        width={800}
        fixedFooter
        closeLabel="关闭专注记录详情"
        dataTestId="focus-record-detail-greenhouse-modal"
        footer={[
          <Popconfirm
            key="delete"
            title="确定要删除这条记录吗？"
            onConfirm={handleDelete}
            okText="删除"
            cancelText="取消"
            okButtonProps={{ danger: true }}
            classNames={{ root: greenhouseModalFloatingPanelClassNames.popconfirm }}
          >
            <Button danger icon={<DeleteOutlined />} className="task-edit-greenhouse-form__delete">
              删除
            </Button>
          </Popconfirm>,
          <Button key="cancel" onClick={onCancel}>
            取消
          </Button>,
          <Button key="submit" type="primary" loading={confirmLoading} onClick={handleUpdate}>
            更新
          </Button>,
        ]}
      >
        <Form form={form} layout="vertical" className="greenhouse-modal-form-stack focus-record-detail-greenhouse-form" onValuesChange={onValuesChange}>
          <section className="greenhouse-modal-section-card">
          <div className="greenhouse-modal-form-row">
            <Form.Item name="date" label="日期" rules={[{ required: true }]}>
              <DatePicker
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
                    const endTime = form.getFieldValue('endTime');
                    if (!value && !endTime) {
                      return Promise.reject(new Error('开始时间和结束时间至少填写一个'));
                    }
                    return Promise.resolve();
                  },
                },
              ]}
            >
              <TimePicker format="HH:mm" allowClear classNames={datePickerClassNames} />
            </Form.Item>
            <Form.Item
              name="endTime"
              label="结束时间"
              rules={[
                {
                  validator: async (_, value) => {
                    const startTime = form.getFieldValue('startTime');
                    if (!value && !startTime) {
                      return Promise.reject(new Error('开始时间和结束时间至少填写一个'));
                    }
                    return Promise.resolve();
                  },
                },
              ]}
            >
              <TimePicker format="HH:mm" allowClear classNames={datePickerClassNames} />
            </Form.Item>
          </div>
          </section>

          <section className="greenhouse-modal-section-card">
          <div className="greenhouse-modal-form-grid">
            <Form.Item
              name="duration"
              label="时长(分钟)"
              rules={[{ required: true }]}
              help={lastDurationType === 'auto' ? '根据时间自动计算' : '用户手动修改'}
              style={{ width: 140 }}
            >
              <InputNumber min={1} style={{ width: '100%' }} />
            </Form.Item>

            <div data-testid="focus-detail-task-select" style={{ width: 220 }}>
              <Form.Item name="taskId" label="关联任务">
                <Select
                  allowClear
                  showSearch
                  placeholder="不关联"
                  optionFilterProp="label"
                  options={tasks.map((task) => ({ label: task.title, value: task.id }))}
                  classNames={selectClassNames}
                />
              </Form.Item>
            </div>

            <div data-testid="focus-detail-habit-select" style={{ width: 220 }}>
              <Form.Item name="habitId" label="关联习惯">
                <Select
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

          <section className="greenhouse-modal-section-card">
            <Form.Item name="tag" label="标签" rules={[{ required: true }]}>
              <Input />
            </Form.Item>

            <Form.Item name="isConcurrent" valuePropName="checked" style={{ marginBottom: 0 }}>
              <Checkbox>允许与其他任务时间重叠</Checkbox>
            </Form.Item>
          </section>

          <section className="greenhouse-modal-section-card">
            <Form.Item label="内容/笔记" style={{ marginBottom: 0 }}>
              <MarkdownEditor value={content} onChange={(val) => setContent(val || '')} height={300} />
            </Form.Item>
          </section>
        </Form>
      </PaperModal>
    </>
  );
};

export default FocusRecordDetailModal;
