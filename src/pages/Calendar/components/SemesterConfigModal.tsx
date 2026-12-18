// src/pages/Calendar/components/SemesterConfigModal.tsx
import React, { useEffect, useState } from 'react';
import { DatePicker, Form, InputNumber, message } from 'antd';
import dayjs from 'dayjs';
import { saveSemesterConfig } from '../../../commands/calendar';
import type { Semester } from '../../../types';
import { PaperModal } from '../../../components/paper';
import { DSButton, DSInput } from '../../../components/design-system';

const CALENDAR_PAPER_FLOATING_PANEL_CLASS = 'paper-floating calendar-paper-floating-panel';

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
      if ((error as { errorFields?: unknown[] } | null)?.errorFields) {
        return;
      }
      console.error(error);
      message.error('保存失败');
    } finally {
      setLoading(false);
    }
  };

  const datePickerClassNames = { popup: { root: CALENDAR_PAPER_FLOATING_PANEL_CLASS } };

  return (
    <>
      {!visible ? <Form form={form} component={false} /> : null}
      <PaperModal
        className="calendar-paper-modal"
        title="学期配置"
        open={visible}
        subtitle="设置当前周历学期范围"
        onClose={onCancel}
        kind="form"
        size="compact"
        width={560}
        fixedFooter
        closeLabel="关闭学期配置"
        dataTestId="semester-config-paper-modal"
        footer={[
          <DSButton key="cancel" mode="outlined" onClick={onCancel} disabled={loading}>
            取消
          </DSButton>,
          <DSButton key="save" loading={loading} onClick={handleOk}>
            保存
          </DSButton>,
        ]}
      >
        <Form form={form} layout="vertical" className="paper-form-stack semester-config-paper-form">
          <section className="paper-section-card">
          <Form.Item name="name" label="学期名称" rules={[{ required: true }]}>
            <DSInput placeholder="例如：2025-2026 第一学期" />
          </Form.Item>
          <Form.Item
            name="startDate"
            label="开始日期（该周按第 1 周计算）"
            rules={[{ required: true }]}
          >
            <DatePicker style={{ width: '100%' }} classNames={datePickerClassNames} />
          </Form.Item>
          <Form.Item name="totalWeeks" label="总周数" rules={[{ required: true }]}>
            <InputNumber min={1} max={52} style={{ width: '100%' }} />
          </Form.Item>
          </section>
        </Form>
      </PaperModal>
    </>
  );
};

export default SemesterConfigModal;
