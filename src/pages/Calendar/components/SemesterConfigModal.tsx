// src/pages/Calendar/components/SemesterConfigModal.tsx
import React, { useEffect, useRef, useState } from 'react';
import { App, DatePicker, Form, InputNumber } from 'antd';
import dayjs from 'dayjs';
import { saveSemesterConfig } from '../../../commands/calendar';
import { resolveLogicalDate } from '../../../utils/logicalDate';
import { getWeekRange } from '../utils';
import type { Semester } from '../../../types';
import { PaperModal } from '../../../components/paper';
import { DSButton, DSInput } from '../../../components/design-system';

const CALENDAR_PAPER_FLOATING_PANEL_CLASS = 'paper-floating calendar-paper-floating-panel';

interface SemesterConfigModalProps {
  visible: boolean;
  onCancel: () => void;
  onSuccess: () => void;
  currentSemester?: Semester;
  startOfWeek?: 0 | 1;
  dayStartHour?: number;
}

const DEFAULT_SEMESTER_TOTAL_WEEKS = 16;

const SemesterConfigModal: React.FC<SemesterConfigModalProps> = ({
  visible,
  onCancel,
  onSuccess,
  currentSemester,
  startOfWeek = 1,
  dayStartHour,
}) => {
  const { message } = App.useApp();
  const [form] = Form.useForm();
  const [loading, setLoading] = useState(false);
  const submittingRef = useRef(false);

  useEffect(() => {
    if (!visible) {
      return;
    }

    submittingRef.current = false;
    setLoading(false);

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
      startDate: getWeekRange(resolveLogicalDate(undefined, dayStartHour), startOfWeek).start,
      totalWeeks: DEFAULT_SEMESTER_TOTAL_WEEKS,
    });
  }, [visible, currentSemester, form, startOfWeek, dayStartHour]);

  const handleOk = async () => {
    if (!visible || submittingRef.current) return;
    submittingRef.current = true;
    setLoading(true);
    let succeeded = false;
    try {
      const values = await form.validateFields();
      const parsedStartDate = dayjs(values.startDate);
      if (!parsedStartDate.isValid()) {
        message.error('请选择有效的开始日期');
        return;
      }
      if (!Number.isInteger(values.totalWeeks) || values.totalWeeks < 1 || values.totalWeeks > 52) {
        message.error('总周数必须为 1–52 的整数');
        return;
      }

      await saveSemesterConfig({
        id: currentSemester?.id,
        name: values.name.trim(),
        startDate: parsedStartDate.format('YYYY-MM-DD'),
        totalWeeks: values.totalWeeks,
        isCurrent: true,
      });

      succeeded = true;
      message.success('学期配置已保存');
      onSuccess();
    } catch (error) {
      if ((error as { errorFields?: unknown[] } | null)?.errorFields) {
        return;
      }
      console.error(error);
      message.error('保存失败');
    } finally {
      if (!succeeded) {
        submittingRef.current = false;
        setLoading(false);
      }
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
        closeDisabled={loading}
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
          <DSButton key="save" loading={loading} disabled={loading} onClick={handleOk}>
            保存
          </DSButton>,
        ]}
      >
        <Form form={form} layout="vertical" disabled={loading} className="paper-form-stack semester-config-paper-form">
          <section className="paper-section-card">
          <Form.Item
            name="name"
            label="学期名称"
            rules={[{ required: true, whitespace: true, message: '请输入学期名称' }]}
          >
            <DSInput placeholder="例如：2025-2026 第一学期" />
          </Form.Item>
          <Form.Item
            name="startDate"
            label="开始日期（该周按第 1 周计算）"
            rules={[
              { required: true, message: '请选择开始日期' },
              {
                validator(_, value) {
                  if (value && !dayjs(value).isValid()) {
                    return Promise.reject(new Error('请选择有效日期'));
                  }
                  return Promise.resolve();
                },
              },
            ]}
          >
            <DatePicker
              style={{ width: '100%' }}
              placeholder="请选择开始日期"
              classNames={datePickerClassNames}
            />
          </Form.Item>
          <Form.Item
            name="totalWeeks"
            label="总周数"
            rules={[
              { required: true, message: '请输入总周数' },
              {
                validator(_, value) {
                  if (value !== undefined && value !== null && (!Number.isInteger(value) || value < 1 || value > 52)) {
                    return Promise.reject(new Error('总周数必须为 1–52 的整数'));
                  }
                  return Promise.resolve();
                },
              },
            ]}
          >
            <InputNumber min={1} max={52} precision={0} placeholder="1–52" style={{ width: '100%' }} />
          </Form.Item>
          </section>
        </Form>
      </PaperModal>
    </>
  );
};

export default SemesterConfigModal;
