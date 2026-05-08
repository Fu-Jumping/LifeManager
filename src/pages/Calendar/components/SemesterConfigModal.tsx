// src/pages/Calendar/components/SemesterConfigModal.tsx
import React, { useEffect, useState } from 'react';
import { DatePicker, Form, Input, InputNumber, Modal, message } from 'antd';
import dayjs from 'dayjs';
import { saveSemesterConfig } from '../../../commands/calendar';
import type { Semester } from '../../../types';

interface SemesterConfigModalProps {
  visible: boolean;
  onCancel: () => void;
  onSuccess: () => void;
  currentSemester?: Semester;
}

const DEFAULT_SEMESTER_TOTAL_WEEKS = 16;

const SemesterConfigModal: React.FC<SemesterConfigModalProps> = ({
  visible,
  onCancel,
  onSuccess,
  currentSemester,
}) => {
  const [form] = Form.useForm();
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!visible) {
      return;
    }

    if (currentSemester) {
      form.setFieldsValue({
        name: currentSemester.name,
        startDate: dayjs(currentSemester.startDate),
        totalWeeks: currentSemester.totalWeeks,
      });
      return;
    }

    form.resetFields();
    form.setFieldsValue({
      name: '2025-2026 第一学期',
      startDate: dayjs().startOf('week'),
      totalWeeks: DEFAULT_SEMESTER_TOTAL_WEEKS,
    });
  }, [visible, currentSemester, form]);

  const handleOk = async () => {
    try {
      setLoading(true);
      const values = await form.validateFields();

      await saveSemesterConfig({
        id: currentSemester?.id,
        name: values.name,
        startDate: values.startDate.format('YYYY-MM-DD'),
        totalWeeks: values.totalWeeks,
        isCurrent: true,
      });

      message.success('学期配置已保存');
      onSuccess();
    } catch (error) {
      console.error(error);
      message.error('保存失败');
    } finally {
      setLoading(false);
    }
  };

  return (
    <>
      <Form form={form} component={false} />
      <Modal
        title="学期配置"
        open={visible}
        onOk={handleOk}
        onCancel={onCancel}
        confirmLoading={loading}
      >
        <Form form={form} layout="vertical">
          <Form.Item name="name" label="学期名称" rules={[{ required: true }]}>
            <Input placeholder="例如：2025-2026 第一学期" />
          </Form.Item>
          <Form.Item
            name="startDate"
            label="开始日期（该周按第 1 周计算）"
            rules={[{ required: true }]}
          >
            <DatePicker style={{ width: '100%' }} />
          </Form.Item>
          <Form.Item name="totalWeeks" label="总周数" rules={[{ required: true }]}>
            <InputNumber min={1} max={52} style={{ width: '100%' }} />
          </Form.Item>
        </Form>
      </Modal>
    </>
  );
};

export default SemesterConfigModal;
