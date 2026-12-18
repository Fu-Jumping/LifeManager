import React, { useEffect, useRef, useState } from 'react';
import { DatePicker, Form, Select, TimePicker } from 'antd';
import dayjs from 'dayjs';
import type { Countdown } from '../../types';
import type { CountdownSaveInput } from '../../commands/countdowns';

import { PaperModal, paperFloatingPanelClassNames } from '../paper';
import { DSButton, DSCheckbox, DSInput } from '../design-system';

export const COUNTDOWN_CATEGORIES = [
  { label: '重要日', value: 'Anniversary', color: '#f50' },
  { label: '学习/工作', value: 'Work', color: '#108ee9' },
  { label: '生活', value: 'Life', color: '#10b981' },
  { label: '考试', value: 'Exam', color: '#722ed1' },
  { label: '旅行', value: 'Trip', color: '#fa8c16' },
  { label: '纪念日', value: 'Memorial', color: '#eb2f96' },
  { label: '生日', value: 'Birthday', color: '#fadb14' },
  { label: '节日', value: 'Festival', color: '#ff4d4f' },
  { label: '其他', value: 'Other', color: '#bfbfbf' },
] as const;

interface CountdownFormModalProps {
  open: boolean;
  countdown?: Countdown | null;
  onClose: () => void;
  onSave: (input: CountdownSaveInput) => Promise<void> | void;
}

const CountdownFormModal: React.FC<CountdownFormModalProps> = ({
  open,
  countdown,
  onClose,
  onSave,
}) => {
  const [form] = Form.useForm();
  const [isAllDay, setIsAllDay] = useState(true);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const selectClassNames = { popup: { root: paperFloatingPanelClassNames.select } };
  const datePickerClassNames = { popup: { root: paperFloatingPanelClassNames.datePicker } };

  useEffect(() => {
    if (!open) {
      savingRef.current = false;
      setSaving(false);
      return;
    }

    if (countdown) {
      const parsedTarget = dayjs(countdown.targetDate);
      const fallbackTarget = dayjs().add(1, 'day').startOf('day');
      const target = parsedTarget.isValid() ? parsedTarget : fallbackTarget;
      const nextIsAllDay = parsedTarget.isValid()
        ? (target.hour() === 0 && target.minute() === 0 && target.second() === 0)
        : true;
      const isStandardCategory = COUNTDOWN_CATEGORIES.some((item) => item.value === countdown.category);
      setIsAllDay(nextIsAllDay);
      form.setFieldsValue({
        title: countdown.title,
        date: target,
        time: target,
        isAllDay: nextIsAllDay,
        category: isStandardCategory ? countdown.category : 'Other',
        customCategory: isStandardCategory ? '' : countdown.category,
        motto: countdown.motto ?? '',
        color: countdown.color,
      });
      return;
    }

    setIsAllDay(true);
    form.resetFields();
    form.setFieldsValue({
      date: dayjs().add(1, 'day'),
      time: dayjs().startOf('day'),
      isAllDay: true,
      category: 'Life',
      customCategory: '',
    });
  }, [countdown, form, open]);

  const handleSave = async () => {
    if (savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    try {
      const values = await form.validateFields();
      let targetDate = dayjs(values.date);
      if (isAllDay) {
        targetDate = targetDate.startOf('day');
      } else {
        const time = dayjs(values.time);
        targetDate = targetDate
          .hour(time.hour())
          .minute(time.minute())
          .second(time.second());
      }

      const trimmedTitle = String(values.title ?? '').trim();
      const trimmedCustomCategory = typeof values.customCategory === 'string'
        ? values.customCategory.trim()
        : '';
      const finalCategory = values.category === 'Other'
        ? (trimmedCustomCategory || 'Other')
        : values.category;

      const input: CountdownSaveInput = {
        id: countdown?.id,
        title: trimmedTitle,
        targetDate: targetDate.format('YYYY-MM-DD HH:mm:ss'),
        category: finalCategory,
        motto: typeof values.motto === 'string' ? values.motto.trim() || undefined : undefined,
      };
      if (typeof values.color === 'string' && values.color.length > 0) {
        input.color = values.color;
      }
      await onSave(input);
    } catch (error) {
      if (!(error as { errorFields?: unknown })?.errorFields) {
        console.error('Countdown form save failed:', error);
      }
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  return (
    <PaperModal
      title={countdown ? '编辑重要日子' : '新建重要日子'}
      open={open}
      onClose={onClose}
      kind="form"
      size="compact"
      fixedFooter
      footer={(
        <div className="paper-compact-actions">
          <DSButton mode="outlined" onClick={onClose} disabled={saving}>取消</DSButton>
          <DSButton loading={saving} disabled={saving} onClick={() => void handleSave()}>保存</DSButton>
        </div>
      )}
      destroyOnHidden
    >
      <Form form={form} layout="vertical" className="paper-form-stack">
        <Form.Item
          name="title"
          label="标题"
          rules={[
            { required: true, message: '请输入标题' },
            { whitespace: true, message: '标题不能为空白字符' },
          ]}
        >
          <DSInput placeholder="例如：期末考试、纪念日" maxLength={20} />
        </Form.Item>

        <Form.Item label="目标时间" required className="paper-section-card">
          <div className="pc-dlg-grid" style={{ marginBottom: 12 }}>
            <Form.Item name="date" noStyle rules={[{ required: true, message: '请选择日期' }]}>
              <DatePicker classNames={datePickerClassNames} />
            </Form.Item>
            <Form.Item name="time" noStyle rules={[{ required: !isAllDay, message: '请选择时间' }]}>
              <TimePicker classNames={datePickerClassNames} disabled={isAllDay} />
            </Form.Item>
          </div>
          <Form.Item name="isAllDay" valuePropName="checked" noStyle>
            <DSCheckbox onChange={(checked) => setIsAllDay(checked)}>
              全天 (相距时间按该天0点算，已过去时间按该天24点算)
            </DSCheckbox>
          </Form.Item>
        </Form.Item>

        <Form.Item label="分类" required style={{ marginBottom: 0 }}>
          <Form.Item name="category" rules={[{ required: true }]}>
            <Select classNames={selectClassNames}>
              {COUNTDOWN_CATEGORIES.map((category) => (
                <Select.Option key={category.value} value={category.value}>
                  {category.label}
                </Select.Option>
              ))}
            </Select>
          </Form.Item>
          <Form.Item noStyle shouldUpdate={(previous, current) => previous.category !== current.category}>
            {({ getFieldValue }) => getFieldValue('category') === 'Other' ? (
              <Form.Item name="customCategory" label="自定义分类名称">
                <DSInput placeholder="请输入自定义分类" />
              </Form.Item>
            ) : null}
          </Form.Item>
        </Form.Item>

        <Form.Item name="motto" label="一句话备忘">
          <DSInput placeholder="例如：稳步每天一套题" maxLength={60} />
        </Form.Item>
      </Form>
    </PaperModal>
  );
};

export default CountdownFormModal;
