import React, { useEffect, useState } from 'react';
import { Modal, Form, DatePicker, TimePicker, InputNumber, Input, message, Checkbox, Button, Popconfirm } from 'antd';
import { DeleteOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import MarkdownEditor from './MarkdownEditor';
import { deleteFocusRecord, replaceFocusRecord } from '../services/focusService';
import { getDB } from '../services/db';
import type { FocusLog } from '../types';
import { buildFocusLogDraftFromForm, findFocusLogConflicts, isFocusLogDraftInFuture } from '../utils/focusLogForm';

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

  useEffect(() => {
    if (!visible) return;

    if (record) {
      setContent(record.content || '');
      form.setFieldsValue({
        date: dayjs(record.date),
        startTime: record.startTime ? dayjs(record.startTime, 'HH:mm') : null,
        endTime: record.endTime ? dayjs(record.endTime, 'HH:mm') : null,
        duration: record.duration,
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
        taskId: record.taskId,
        habitId: record.habitId,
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
        const conflicts = findFocusLogConflicts(updatedDraft, dbData.focusLogs, { excludeIds: [record.id] });
        if (conflicts.length > 0) {
          message.error(`与已有记录时间冲突: ${conflicts[0].tag} (${conflicts[0].startTime}-${conflicts[0].endTime})`);
          setConfirmLoading(false);
          return;
        }
      }

      await replaceFocusRecord(record.id, updatedDraft);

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
      await deleteFocusRecord(record.id);
      message.success('记录已删除');
      onSuccess();
    } catch (error) {
      console.error('Delete failed:', error);
      message.error('删除失败');
    } finally {
      setConfirmLoading(false);
    }
  };

  return (
    <>
      <Form form={form} component={false} />
      <Modal
        title="专注记录详情"
        open={visible}
        onOk={handleUpdate}
        confirmLoading={confirmLoading}
        onCancel={onCancel}
        width={800}
        footer={[
          <Popconfirm
            key="delete"
            title="确定要删除这条记录吗？"
            onConfirm={handleDelete}
            okText="删除"
            cancelText="取消"
            okButtonProps={{ danger: true }}
          >
            <Button danger icon={<DeleteOutlined />} style={{ float: 'left' }}>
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
        <Form form={form} layout="vertical" onValuesChange={onValuesChange}>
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
                    const endTime = form.getFieldValue('endTime');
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
                    const startTime = form.getFieldValue('startTime');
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
          <div style={{ display: 'flex', gap: 16 }}>
            <Form.Item
              name="duration"
              label="时长(分钟)"
              rules={[{ required: true }]}
              help={lastDurationType === 'auto' ? '根据时间自动计算' : '用户手动修改'}
            >
              <InputNumber min={1} />
            </Form.Item>
            <Form.Item name="tag" label="标签" rules={[{ required: true }]} style={{ flex: 1 }}>
              <Input />
            </Form.Item>
          </div>
          <Form.Item name="isConcurrent" valuePropName="checked">
            <Checkbox>允许与其他任务时间重叠</Checkbox>
          </Form.Item>
          <Form.Item label="内容/笔记">
            <MarkdownEditor value={content} onChange={(val) => setContent(val || '')} height={300} />
          </Form.Item>
        </Form>
      </Modal>
    </>
  );
};

export default FocusRecordDetailModal;
