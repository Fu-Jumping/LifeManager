import React, { useEffect, useRef, useState } from 'react';
import { App, DatePicker, Form, Select, TimePicker } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import dayjs from 'dayjs';
import 'dayjs/locale/zh-cn';
import type { Countdown } from '../../types';
import type { CountdownSaveInput } from '../../commands/countdowns';
import { isCountdownAllDay, parseCountdownTarget } from '../../services/countdownMetrics';
import { resolveLogicalDate } from '../../utils/logicalDate';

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
  dayStartHour?: number;
  onClose: () => void;
  onSave: (input: CountdownSaveInput) => Promise<void> | void;
}

const serializeCountdownFormValues = (values: Record<string, unknown>) => {
  const isAllDay = Boolean(values.isAllDay);
  const parsedDate = values.date ? dayjs(values.date as dayjs.ConfigType) : null;
  const parsedTime = !isAllDay && values.time ? dayjs(values.time as dayjs.ConfigType) : null;
  const category = typeof values.category === 'string' ? values.category : 'Life';
  return JSON.stringify({
    title: typeof values.title === 'string' ? values.title : '',
    date: parsedDate && parsedDate.isValid() ? parsedDate.format('YYYY-MM-DD') : '',
    time: !isAllDay && parsedTime && parsedTime.isValid() ? parsedTime.format('HH:mm') : '',
    isAllDay,
    repeatYearly: Boolean(values.repeatYearly),
    category,
    customCategory: category === 'Other' && typeof values.customCategory === 'string'
      ? values.customCategory
      : '',
    motto: typeof values.motto === 'string' ? values.motto : '',
  });
};

const CountdownFormModal: React.FC<CountdownFormModalProps> = ({
  open,
  countdown,
  dayStartHour,
  onClose,
  onSave,
}) => {
  const { modal } = App.useApp();
  const [form] = Form.useForm();
  const [isAllDay, setIsAllDay] = useState(true);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const discardConfirmRef = useRef<ReturnType<typeof modal.confirm> | null>(null);
  const initialSnapshotRef = useRef<string>('');
  const initializedKeyRef = useRef<string | null>(null);
  const dayStartHourRef = useRef(dayStartHour);
  dayStartHourRef.current = dayStartHour;
  const [snapshotCountdown, setSnapshotCountdown] = useState<Countdown | null>(countdown ?? null);
  const selectClassNames = { popup: { root: paperFloatingPanelClassNames.select } };
  const datePickerClassNames = { popup: { root: paperFloatingPanelClassNames.datePicker } };
  const displayCountdown = open ? (countdown ?? null) : snapshotCountdown;
  const isEditing = Boolean(displayCountdown);

  useEffect(() => {
    if (!open) {
      discardConfirmRef.current?.destroy();
      discardConfirmRef.current = null;
      initialSnapshotRef.current = '';
      initializedKeyRef.current = null;
      return;
    }

    const initKey = countdown?.id ?? 'new';
    if (initializedKeyRef.current === initKey) {
      return;
    }
    initializedKeyRef.current = initKey;

    savingRef.current = false;
    setSaving(false);
    setSnapshotCountdown(countdown ?? null);
    form.resetFields();

    if (countdown) {
      const parsedTarget = parseCountdownTarget(countdown.targetDate, countdown.isAllDay);
      const fallbackTarget = resolveLogicalDate(undefined, dayStartHourRef.current).add(1, 'day').startOf('day');
      const target = parsedTarget.isValid() ? parsedTarget : fallbackTarget;
      const nextIsAllDay = parsedTarget.isValid()
        ? isCountdownAllDay(countdown.targetDate, countdown.isAllDay)
        : true;
      const normalizedRawCategory = countdown.category.trim().toLowerCase();
      const matchedStandardCategory = COUNTDOWN_CATEGORIES.find(
        (item) =>
          item.value.toLowerCase() === normalizedRawCategory
          || item.label === countdown.category.trim(),
      );
      const nextValues = {
        title: countdown.title,
        date: target,
        time: target,
        isAllDay: nextIsAllDay,
        repeatYearly: Boolean(countdown.repeatYearly),
        category: matchedStandardCategory?.value ?? 'Other',
        customCategory: matchedStandardCategory ? '' : countdown.category,
        motto: countdown.motto ?? '',
      };
      setIsAllDay(nextIsAllDay);
      form.setFieldsValue(nextValues);
      initialSnapshotRef.current = serializeCountdownFormValues(nextValues);
      return;
    }

    const nextValues = {
      title: '',
      date: resolveLogicalDate(undefined, dayStartHourRef.current).add(1, 'day').startOf('day'),
      time: dayjs().hour(9).minute(0).second(0).millisecond(0),
      isAllDay: true,
      repeatYearly: false,
      category: 'Life',
      customCategory: '',
      motto: '',
    };
    setIsAllDay(true);
    form.setFieldsValue(nextValues);
    initialSnapshotRef.current = serializeCountdownFormValues(nextValues);
  }, [countdown, form, open]);

  const handleSave = async () => {
    if (!open || savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    try {
      const values = await form.validateFields();
      const dateValue = dayjs(values.date);
      let formattedTargetDate: string;
      if (isAllDay) {
        formattedTargetDate = dateValue.format('YYYY-MM-DD');
      } else {
        const time = dayjs(values.time);
        formattedTargetDate = dateValue
          .hour(time.hour())
          .minute(time.minute())
          .second(0)
          .millisecond(0)
          .format('YYYY-MM-DD HH:mm:ss');
      }

      const trimmedTitle = String(values.title ?? '').trim();
      const trimmedCustomCategory = typeof values.customCategory === 'string'
        ? values.customCategory.trim()
        : '';
      const matchedBuiltInCategory = trimmedCustomCategory
        ? COUNTDOWN_CATEGORIES.find(
            (item) =>
              item.label === trimmedCustomCategory
              || item.value.toLowerCase() === trimmedCustomCategory.toLowerCase(),
          )
        : undefined;
      const finalCategory = values.category === 'Other'
        ? (matchedBuiltInCategory?.value ?? (trimmedCustomCategory || 'Other'))
        : values.category;

      const targetCountdown = countdown ?? snapshotCountdown;
      const repeatYearly = Boolean(values.repeatYearly);
      const input: CountdownSaveInput = {
        id: targetCountdown?.id,
        title: trimmedTitle,
        targetDate: formattedTargetDate,
        isAllDay,
        ...(repeatYearly ? { repeatYearly: true } : targetCountdown?.repeatYearly ? { repeatYearly: false } : {}),
        category: finalCategory,
        motto: typeof values.motto === 'string' ? values.motto.trim() || undefined : undefined,
      };
      await onSave(input);
      initialSnapshotRef.current = serializeCountdownFormValues(form.getFieldsValue(true) as Record<string, unknown>);
    } catch (error) {
      if (!(error as { errorFields?: unknown })?.errorFields) {
        console.error('Countdown form save failed:', error);
      }
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  useEffect(() => () => {
    discardConfirmRef.current?.destroy();
    discardConfirmRef.current = null;
  }, []);

  const confirmBeforeClose = () => {
    if (savingRef.current) return false;
    const currentSerialized = serializeCountdownFormValues(form.getFieldsValue(true) as Record<string, unknown>);
    if (currentSerialized === initialSnapshotRef.current) return true;
    if (!discardConfirmRef.current) {
      discardConfirmRef.current = modal.confirm({
        title: '尚未保存修改，是否直接关闭？',
        content: '关闭后将丢失当前未保存的内容。',
        okText: '直接关闭',
        cancelText: '继续编辑',
        okType: 'danger',
        onOk: () => {
          discardConfirmRef.current = null;
          onClose();
        },
        onCancel: () => {
          discardConfirmRef.current = null;
        },
      });
    }
    return false;
  };

  const handleRequestClose = () => {
    if (confirmBeforeClose()) {
      onClose();
    }
  };

  return (
    <PaperModal
      title={isEditing ? '编辑重要日子' : '新建重要日子'}
      open={open}
      onBeforeClose={confirmBeforeClose}
      onClose={onClose}
      closeDisabled={saving}
      kind="form"
      size="compact"
      fixedFooter
      closeLabel={isEditing ? '关闭编辑重要日子' : '关闭新建重要日子'}
      footer={(
        <div className="paper-compact-actions">
          <DSButton mode="outlined" intent="solid" onClick={handleRequestClose} disabled={saving}>取消</DSButton>
          <DSButton loading={saving} disabled={saving} onClick={() => void handleSave()}>保存</DSButton>
        </div>
      )}
      destroyOnHidden
    >
      <Form form={form} layout="vertical" disabled={saving} className="paper-form-stack">
        <Form.Item
          name="title"
          label="标题"
          rules={[
            { required: true, message: '请输入标题' },
            { whitespace: true, message: '标题不能为空白字符' },
          ]}
        >
          <DSInput disabled={saving} placeholder="例如：期末考试、纪念日" maxLength={20} onPressEnter={() => void handleSave()} />
        </Form.Item>

        <Form.Item label="目标时间" required className="paper-section-card">
          <div className="pc-dlg-grid" style={{ marginBottom: 12 }}>
            <Form.Item name="date" noStyle rules={[{ required: true, message: '请选择日期' }]}>
              <DatePicker
                showToday={false}
                locale={zhCN.DatePicker}
                placeholder="选择日期"
                classNames={datePickerClassNames}
              />
            </Form.Item>
            <Form.Item name="time" noStyle rules={[{ required: !isAllDay, message: '请选择时间' }]}>
              <TimePicker
                allowClear={false}
                showNow={false}
                format="HH:mm"
                locale={zhCN.DatePicker}
                placeholder="选择时间"
                classNames={datePickerClassNames}
                disabled={saving || isAllDay}
              />
            </Form.Item>
          </div>
          <Form.Item name="isAllDay" valuePropName="checked" noStyle>
            <DSCheckbox
              disabled={saving}
              onChange={(checked) => {
                setIsAllDay(checked);
                if (checked) {
                  form.setFields([{ name: 'time', errors: [] }]);
                } else {
                  const currentTime = form.getFieldValue('time');
                  const parsed = currentTime ? dayjs(currentTime) : null;
                  if (!parsed || !parsed.isValid() || (parsed.hour() === 0 && parsed.minute() === 0 && parsed.second() === 0 && parsed.millisecond() === 0)) {
                    form.setFieldValue('time', dayjs().hour(9).minute(0).second(0).millisecond(0));
                  }
                }
              }}
            >
              全天（按自然日计算天数）
            </DSCheckbox>
          </Form.Item>
          <Form.Item name="repeatYearly" valuePropName="checked" style={{ marginTop: 8, marginBottom: 0 }}>
            <DSCheckbox disabled={saving}>
              每年重复（按周年顺延）
            </DSCheckbox>
          </Form.Item>
        </Form.Item>

        <Form.Item label="分类" required style={{ marginBottom: 0 }}>
          <Form.Item name="category" rules={[{ required: true, message: '请选择分类' }]}>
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
              <Form.Item
                name="customCategory"
                label="自定义分类名称"
                rules={[{ max: 16, message: '分类名称最多 16 个字符' }]}
              >
                <DSInput
                  disabled={saving}
                  placeholder="请输入自定义分类"
                  maxLength={16}
                  onPressEnter={() => void handleSave()}
                />
              </Form.Item>
            ) : null}
          </Form.Item>
        </Form.Item>

        <Form.Item name="motto" label="一句话备忘">
          <DSInput disabled={saving} placeholder="例如：稳步每天一套题" maxLength={60} onPressEnter={() => void handleSave()} />
        </Form.Item>
      </Form>
    </PaperModal>
  );
};

export default CountdownFormModal;
