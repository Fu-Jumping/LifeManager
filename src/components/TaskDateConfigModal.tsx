import React, { useEffect } from 'react';
import { Modal, Form, DatePicker, Radio, Select, InputNumber, Input } from 'antd';
import dayjs from 'dayjs';
import type { DateMode, Task } from '../types';

const { Option } = Select;

export interface TaskDateValue {
  dateMode: DateMode;
  startDate?: string;
  endDate?: string;
  recurringRule?: Task['recurringRule'];
  progressConfig?: Task['progressConfig'];
}

type FormValues = {
  dateMode: DateMode;
  singleDate?: dayjs.Dayjs;
  rangeStart?: dayjs.Dayjs;
  rangeEnd?: dayjs.Dayjs;
  recurringStart?: dayjs.Dayjs;
  recurringFrequency?: NonNullable<Task['recurringRule']>['frequency'];
  recurringInterval?: number;
  progressType?: NonNullable<Task['progressConfig']>['type'];
  progressTotal?: number;
  progressUnit?: string;
  progressCurrent?: number;
  progressStart?: dayjs.Dayjs;
  progressEnd?: dayjs.Dayjs;
};

function toFormValues(value?: TaskDateValue): FormValues {
  const mode: DateMode = value?.dateMode || 'single';
  const today = dayjs();

  const singleDate = value?.startDate ? dayjs(value.startDate) : undefined;
  const rangeStart = value?.startDate ? dayjs(value.startDate) : undefined;
  const rangeEnd = value?.endDate ? dayjs(value.endDate) : undefined;

  const recurring = value?.recurringRule;
  const recurringStart = value?.startDate ? dayjs(value.startDate) : undefined;

  const progress = value?.progressConfig;
  const progressStart = value?.startDate ? dayjs(value.startDate) : undefined;
  const progressEnd = value?.endDate ? dayjs(value.endDate) : undefined;
  const progressType = progress?.type || 'count';
  const rawUnit = progress?.unit;
  const normalizedUnit =
    progressType === 'time'
      ? (rawUnit === '分钟' || rawUnit === '小时' || rawUnit === '天' ? rawUnit : '分钟')
      : (rawUnit && rawUnit !== '分钟' && rawUnit !== '小时' && rawUnit !== '天' ? rawUnit : '次');

  return {
    dateMode: mode,
    singleDate: singleDate || (mode === 'single' ? today : undefined),
    rangeStart: rangeStart || (mode === 'range' ? today : undefined),
    rangeEnd: rangeEnd,
    recurringStart: recurringStart || (mode === 'recurring' ? today : undefined),
    recurringFrequency: recurring?.frequency || 'daily',
    recurringInterval: recurring?.interval || 1,
    progressType,
    progressTotal: typeof progress?.total === 'number' ? progress.total : 10,
    progressUnit: normalizedUnit,
    progressCurrent: typeof progress?.currentCount === 'number' ? progress.currentCount : 0,
    progressStart: progressStart || (mode === 'progress' ? today : undefined),
    progressEnd: progressEnd,
  };
}

function fromFormValues(values: FormValues): TaskDateValue {
  const mode = values.dateMode;
  const dateStr = (d?: dayjs.Dayjs) => (d ? d.format('YYYY-MM-DD') : undefined);

  if (mode === 'single') {
    return {
      dateMode: 'single',
      startDate: dateStr(values.singleDate),
    };
  }

  if (mode === 'range') {
    return {
      dateMode: 'range',
      startDate: dateStr(values.rangeStart),
      endDate: dateStr(values.rangeEnd),
    };
  }

  if (mode === 'recurring') {
    return {
      dateMode: 'recurring',
      startDate: dateStr(values.recurringStart),
      recurringRule: {
        frequency: values.recurringFrequency || 'daily',
        interval: values.recurringInterval || 1,
      },
    };
  }

  return {
    dateMode: 'progress',
    startDate: dateStr(values.progressStart),
    endDate: dateStr(values.progressEnd),
    progressConfig: {
      type: values.progressType || 'count',
      total: values.progressTotal || 0,
      unit:
        values.progressType === 'time'
          ? (values.progressUnit === '分钟' || values.progressUnit === '小时' || values.progressUnit === '天' ? values.progressUnit : '分钟')
          : (values.progressUnit || '次'),
      currentCount: values.progressType === 'count' ? (values.progressCurrent || 0) : 0,
    },
  };
}

type Props = {
  open: boolean;
  value?: TaskDateValue;
  onCancel: () => void;
  onChange: (value: TaskDateValue) => void;
};

const TaskDateConfigModal: React.FC<Props> = ({ open, value, onCancel, onChange }) => {
  const [form] = Form.useForm<FormValues>();

  useEffect(() => {
    if (!open) return;
    form.setFieldsValue(toFormValues(value));
  }, [
    open,
    value?.dateMode,
    value?.startDate,
    value?.endDate,
    value?.recurringRule?.frequency,
    value?.recurringRule?.interval,
    value?.progressConfig?.type,
    value?.progressConfig?.total,
    value?.progressConfig?.unit,
    value?.progressConfig?.currentCount,
    form,
  ]);

  return (
    <Modal
      title="日期与进度设置"
      open={open}
      onCancel={onCancel}
      onOk={async () => {
        const values = await form.validateFields();
        onChange(fromFormValues(values));
      }}
      okText="保存"
      cancelText="取消"
      destroyOnHidden
    >
      <Form form={form} layout="vertical">
        <Form.Item name="dateMode" label="类型" rules={[{ required: true }]}>
          <Radio.Group buttonStyle="solid">
            <Radio.Button value="single">单日</Radio.Button>
            <Radio.Button value="range">范围</Radio.Button>
            <Radio.Button value="recurring">重复</Radio.Button>
            <Radio.Button value="progress">进度</Radio.Button>
          </Radio.Group>
        </Form.Item>

        <Form.Item noStyle shouldUpdate={(prev, curr) => prev.dateMode !== curr.dateMode}>
          {({ getFieldValue, setFieldValue }) => {
            const mode = getFieldValue('dateMode') as DateMode;

            if (mode === 'single') {
              return (
                <Form.Item name="singleDate" label="日期" rules={[{ required: true, message: '请选择日期' }]}>
                  <DatePicker style={{ width: '100%' }} />
                </Form.Item>
              );
            }

            if (mode === 'range') {
              return (
                <div style={{ display: 'flex', gap: 12 }}>
                  <Form.Item name="rangeStart" label="开始" rules={[{ required: true, message: '请选择开始日期' }]} style={{ flex: 1 }}>
                    <DatePicker style={{ width: '100%' }} />
                  </Form.Item>
                  <Form.Item name="rangeEnd" label="结束" rules={[{ required: true, message: '请选择结束日期' }]} style={{ flex: 1 }}>
                    <DatePicker
                      style={{ width: '100%' }}
                      disabledDate={(current) => {
                        const start = getFieldValue('rangeStart') as dayjs.Dayjs | undefined;
                        if (!start) return false;
                        return current.isBefore(start, 'day');
                      }}
                    />
                  </Form.Item>
                </div>
              );
            }

            if (mode === 'recurring') {
              return (
                <>
                  <div style={{ display: 'flex', gap: 12 }}>
                    <Form.Item name="recurringInterval" label="每隔" rules={[{ required: true }]} style={{ width: 120 }}>
                      <InputNumber min={1} style={{ width: '100%' }} />
                    </Form.Item>
                    <Form.Item name="recurringFrequency" label="单位" rules={[{ required: true }]} style={{ flex: 1 }}>
                      <Select>
                        <Option value="daily">天</Option>
                        <Option value="weekly">周</Option>
                        <Option value="monthly">月</Option>
                        <Option value="yearly">年</Option>
                      </Select>
                    </Form.Item>
                  </div>
                  <Form.Item name="recurringStart" label="开始于" rules={[{ required: true }]}>
                    <DatePicker style={{ width: '100%' }} />
                  </Form.Item>
                </>
              );
            }

            return (
              <>
                <Form.Item name="progressType" label="进度类型" rules={[{ required: true }]}>
                  <Select
                    onChange={(t) => {
                      if (t === 'time') {
                        setFieldValue('progressUnit', '分钟');
                      } else {
                        setFieldValue('progressUnit', '次');
                      }
                    }}
                  >
                    <Option value="count">计数</Option>
                    <Option value="time">时长</Option>
                  </Select>
                </Form.Item>

                <div style={{ display: 'flex', gap: 12 }}>
                  <Form.Item name="progressTotal" label="总目标" rules={[{ required: true }]} style={{ flex: 1 }}>
                    <InputNumber min={1} style={{ width: '100%' }} />
                  </Form.Item>

                  <Form.Item shouldUpdate={(p, c) => p.progressType !== c.progressType} noStyle>
                    {() => {
                      const type = (getFieldValue('progressType') as FormValues['progressType']) || 'count';
                      return (
                        <Form.Item name="progressUnit" label="单位" rules={[{ required: true }]} style={{ width: 140 }}>
                          {type === 'time' ? (
                            <Select options={[{ label: '分钟', value: '分钟' }, { label: '小时', value: '小时' }, { label: '天', value: '天' }]} />
                          ) : (
                            <Input />
                          )}
                        </Form.Item>
                      );
                    }}
                  </Form.Item>
                </div>

                <Form.Item shouldUpdate={(p, c) => p.progressType !== c.progressType} noStyle>
                  {() => {
                    const type = (getFieldValue('progressType') as FormValues['progressType']) || 'count';
                    if (type !== 'count') return null;
                    return (
                      <Form.Item name="progressCurrent" label="当前进度" rules={[{ required: true }]} style={{ marginBottom: 12 }}>
                        <InputNumber min={0} style={{ width: '100%' }} />
                      </Form.Item>
                    );
                  }}
                </Form.Item>

                <div style={{ display: 'flex', gap: 12 }}>
                  <Form.Item name="progressStart" label="开始" rules={[{ required: true }]} style={{ flex: 1 }}>
                    <DatePicker style={{ width: '100%' }} />
                  </Form.Item>
                  <Form.Item name="progressEnd" label="预估结束（可选）" style={{ flex: 1 }}>
                    <DatePicker
                      style={{ width: '100%' }}
                      disabledDate={(current) => {
                        const start = getFieldValue('progressStart') as dayjs.Dayjs | undefined;
                        if (!start) return false;
                        return current.isBefore(start, 'day');
                      }}
                    />
                  </Form.Item>
                </div>
              </>
            );
          }}
        </Form.Item>
      </Form>
    </Modal>
  );
};

export default TaskDateConfigModal;
