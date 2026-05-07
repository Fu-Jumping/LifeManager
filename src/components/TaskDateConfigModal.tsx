import React, { useEffect } from 'react';
import { DatePicker, Form, Input, InputNumber, Modal, Radio, Select } from 'antd';
import dayjs from 'dayjs';
import type { DateMode, ProjectStatus, Task } from '../types';
import { getProjectStatus } from '../services/projectRules';

const { Option } = Select;

export interface TaskDateValue {
  dateMode: DateMode;
  startDate?: string;
  endDate?: string;
  recurringRule?: Task['recurringRule'];
  progressConfig?: Task['progressConfig'];
  projectMeta?: Task['projectMeta'];
  projectStatusLocked?: boolean;
}

type FormValues = {
  dateMode: DateMode;
  singleDate?: dayjs.Dayjs;
  rangeStart?: dayjs.Dayjs;
  rangeEnd?: dayjs.Dayjs;
  recurringStart?: dayjs.Dayjs;
  recurringFrequency?: NonNullable<Task['recurringRule']>['frequency'];
  recurringInterval?: number;
  recurringByDay?: number[];
  recurringUntil?: dayjs.Dayjs;
  projectKind?: 'stage' | 'continuous';
  projectStatus?: ProjectStatus;
  progressType?: NonNullable<Task['progressConfig']>['type'];
  progressTotal?: number;
  progressUnit?: string;
  progressCurrent?: number;
  progressStart?: dayjs.Dayjs;
  progressEnd?: dayjs.Dayjs;
  projectStatusLocked?: boolean;
};

const DAY_UNIT = '天';
const HOUR_UNIT = '小时';
const MINUTE_UNIT = '分钟';
const DEFAULT_COUNT_UNIT = '次';

function deriveAutoProjectStatus(value?: TaskDateValue): ProjectStatus {
  if (value?.dateMode === 'progress' && value.progressConfig) {
    return getProjectStatus(
      {
        id: '__project-preview__',
        title: '项目预览',
        status: 'todo',
        isDailyPlan: false,
        timeSpent: 0,
        createdAt: dayjs().toISOString(),
        updatedAt: dayjs().toISOString(),
        dateMode: 'progress',
        startDate: value.startDate,
        endDate: value.endDate,
        progressConfig: value.progressConfig,
        projectMeta: value.projectMeta,
      },
      dayjs().format('YYYY-MM-DD'),
    );
  }

  if (value?.startDate && dayjs().isBefore(dayjs(value.startDate), 'day')) {
    return 'not_started';
  }

  return 'in_progress';
}

function deriveProjectStatusFromForm(values: Partial<FormValues>): ProjectStatus {
  const progressType = values.progressType || 'count';
  const progressUnit = values.progressUnit || (progressType === 'time' ? MINUTE_UNIT : DEFAULT_COUNT_UNIT);
  const progressTotal = values.progressTotal || 0;
  const progressCurrent =
    progressType === 'time' && progressUnit !== DAY_UNIT
      ? 0
      : values.progressCurrent || 0;

  if (progressTotal > 0 && progressCurrent >= progressTotal) {
    return 'completed';
  }

  if (values.progressStart && dayjs().isBefore(values.progressStart, 'day')) {
    return 'not_started';
  }

  return 'in_progress';
}

function toFormValues(value?: TaskDateValue): FormValues {
  const mode: DateMode = value?.dateMode || 'single';
  const today = dayjs();
  const progress = value?.progressConfig;
  const projectKind = value?.projectMeta?.kind || (value?.endDate ? 'stage' : 'continuous');
  const projectStatus = value?.projectMeta?.status || deriveAutoProjectStatus(value);
  const projectStatusLocked =
    value?.projectStatusLocked ?? Boolean(value?.projectMeta?.manualStatus);
  const progressType = progress?.type || 'count';
  const rawUnit = progress?.unit;
  const normalizedUnit =
    progressType === 'time'
      ? rawUnit === MINUTE_UNIT || rawUnit === HOUR_UNIT || rawUnit === DAY_UNIT
        ? rawUnit
        : MINUTE_UNIT
      : rawUnit && rawUnit !== MINUTE_UNIT && rawUnit !== HOUR_UNIT && rawUnit !== DAY_UNIT
        ? rawUnit
        : DEFAULT_COUNT_UNIT;

  return {
    dateMode: mode,
    singleDate: value?.startDate ? dayjs(value.startDate) : mode === 'single' ? today : undefined,
    rangeStart: value?.startDate ? dayjs(value.startDate) : mode === 'range' ? today : undefined,
    rangeEnd: value?.endDate ? dayjs(value.endDate) : undefined,
    recurringStart: value?.startDate ? dayjs(value.startDate) : mode === 'recurring' ? today : undefined,
    recurringFrequency: value?.recurringRule?.frequency || 'daily',
    recurringInterval: value?.recurringRule?.interval || 1,
    recurringByDay: value?.recurringRule?.byDay || [],
    recurringUntil: value?.recurringRule?.until ? dayjs(value.recurringRule.until) : undefined,
    projectKind,
    projectStatus,
    progressType,
    progressTotal: typeof progress?.total === 'number' ? progress.total : 10,
    progressUnit: normalizedUnit,
    progressCurrent: typeof progress?.currentCount === 'number' ? progress.currentCount : 0,
    progressStart: value?.startDate ? dayjs(value.startDate) : mode === 'progress' ? today : undefined,
    progressEnd: value?.endDate ? dayjs(value.endDate) : undefined,
    projectStatusLocked,
  };
}

function fromFormValues(values: FormValues): TaskDateValue {
  const dateStr = (date?: dayjs.Dayjs) => (date ? date.format('YYYY-MM-DD') : undefined);
  const mode = values.dateMode;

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
        ...(values.recurringFrequency === 'weekly' && values.recurringByDay?.length
          ? { byDay: values.recurringByDay }
          : {}),
        ...(values.recurringUntil ? { until: dateStr(values.recurringUntil) } : {}),
      },
    };
  }

  const projectStatus = values.projectStatus || 'not_started';
  const projectStatusLocked = !!values.projectStatusLocked;

  return {
    dateMode: 'progress',
    startDate: dateStr(values.progressStart),
    endDate: values.projectKind === 'stage' ? dateStr(values.progressEnd) : undefined,
    progressConfig: {
      type: values.progressType || 'count',
      total: values.progressTotal || 0,
      unit:
        values.progressType === 'time'
          ? values.progressUnit === MINUTE_UNIT || values.progressUnit === HOUR_UNIT || values.progressUnit === DAY_UNIT
            ? values.progressUnit
            : MINUTE_UNIT
          : values.progressUnit || DEFAULT_COUNT_UNIT,
      currentCount: values.progressType === 'count' || values.progressUnit === DAY_UNIT ? values.progressCurrent || 0 : 0,
    },
    projectMeta: {
      kind: values.projectKind || 'stage',
      status: projectStatus,
      manualStatus:
        projectStatusLocked && (projectStatus === 'not_started' || projectStatus === 'paused')
          ? projectStatus
          : null,
    },
    projectStatusLocked,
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
    form,
    open,
    value?.dateMode,
    value?.startDate,
    value?.endDate,
    value?.recurringRule?.frequency,
    value?.recurringRule?.interval,
    value?.recurringRule?.byDay?.join(','),
    value?.recurringRule?.until,
    value?.progressConfig?.type,
    value?.progressConfig?.total,
    value?.progressConfig?.unit,
    value?.progressConfig?.currentCount,
    value?.projectMeta?.kind,
    value?.projectMeta?.status,
    value?.projectMeta?.manualStatus,
  ]);

  return (
    <Modal
      title="日期与项目设置"
      open={open}
      onCancel={onCancel}
      onOk={async () => {
        const nextValues = await form.validateFields();
        onChange(fromFormValues(nextValues));
      }}
      okText="保存"
      cancelText="取消"
      okButtonProps={{ 'aria-label': 'task-date-config-save' }}
      cancelButtonProps={{ 'aria-label': 'task-date-config-cancel' }}
      destroyOnHidden
    >
      <Form
        form={form}
        layout="vertical"
        onValuesChange={(changedValues, allValues) => {
          if (changedValues.projectStatus !== undefined || changedValues.projectStatusLocked !== undefined) {
            return;
          }

          if (allValues.dateMode !== 'progress' || allValues.projectStatusLocked) {
            return;
          }

          if (
            changedValues.dateMode !== undefined ||
            changedValues.progressStart !== undefined ||
            changedValues.progressTotal !== undefined ||
            changedValues.progressCurrent !== undefined ||
            changedValues.progressType !== undefined ||
            changedValues.progressUnit !== undefined
          ) {
            form.setFieldValue('projectStatus', deriveProjectStatusFromForm(allValues));
          }
        }}
      >
        <Form.Item name="dateMode" label="类型" rules={[{ required: true }]}>
          <Radio.Group buttonStyle="solid" name="task-date-mode">
            <Radio.Button value="single">单日</Radio.Button>
            <Radio.Button value="range">范围</Radio.Button>
            <Radio.Button value="recurring">重复</Radio.Button>
            <Radio.Button value="progress">项目</Radio.Button>
          </Radio.Group>
        </Form.Item>

        <Form.Item noStyle shouldUpdate={(prev, curr) => prev.dateMode !== curr.dateMode || prev.projectKind !== curr.projectKind || prev.progressType !== curr.progressType || prev.recurringFrequency !== curr.recurringFrequency}>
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
                        return !!start && current.isBefore(start, 'day');
                      }}
                    />
                  </Form.Item>
                </div>
              );
            }

            if (mode === 'recurring') {
              const recurringFrequency =
                (getFieldValue('recurringFrequency') as FormValues['recurringFrequency']) || 'daily';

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
                  {recurringFrequency === 'weekly' && (
                    <Form.Item name="recurringByDay" label="Weekdays">
                      <Select
                        mode="multiple"
                        options={[
                          { label: 'Sun', value: 0 },
                          { label: 'Mon', value: 1 },
                          { label: 'Tue', value: 2 },
                          { label: 'Wed', value: 3 },
                          { label: 'Thu', value: 4 },
                          { label: 'Fri', value: 5 },
                          { label: 'Sat', value: 6 },
                        ]}
                      />
                    </Form.Item>
                  )}
                  <Form.Item name="recurringUntil" label="Until">
                    <DatePicker style={{ width: '100%' }} />
                  </Form.Item>
                </>
              );
            }

            const projectKind = (getFieldValue('projectKind') as FormValues['projectKind']) || 'stage';
            const progressType = (getFieldValue('progressType') as FormValues['progressType']) || 'count';

            return (
              <>
                <Form.Item name="projectStatusLocked" hidden>
                  <Input />
                </Form.Item>

                <Form.Item name="projectKind" label="项目类型" rules={[{ required: true }]}>
                  <Radio.Group
                    name="project-kind"
                    onChange={(event) => {
                      if (event.target.value === 'continuous') {
                        setFieldValue('progressEnd', undefined);
                      }
                    }}
                  >
                    <Radio value="stage">阶段型项目</Radio>
                    <Radio value="continuous">持续型项目</Radio>
                  </Radio.Group>
                </Form.Item>

                <Form.Item name="projectStatus" label="项目状态" rules={[{ required: true }]}>
                  <Select
                    aria-label="project-status-select"
                    onChange={() => {
                      setFieldValue('projectStatusLocked', true);
                    }}
                  >
                    <Option value="not_started">未开始</Option>
                    <Option value="in_progress">进行中</Option>
                    <Option value="paused">搁置</Option>
                    <Option value="completed">完成</Option>
                  </Select>
                </Form.Item>

                <Form.Item name="progressType" label="进度类型" rules={[{ required: true }]}>
                  <Radio.Group
                    aria-label="project-progress-type-select"
                    name="project-progress-type"
                    optionType="button"
                    buttonStyle="solid"
                    onChange={(event) => {
                      const nextType = event.target.value;
                      if (nextType === 'time') {
                        setFieldValue('progressUnit', MINUTE_UNIT);
                      } else {
                        setFieldValue('progressUnit', DEFAULT_COUNT_UNIT);
                      }
                    }}
                  >
                    <Radio.Button value="count">计数</Radio.Button>
                    <Radio.Button value="time">时长</Radio.Button>
                  </Radio.Group>
                </Form.Item>

                <div style={{ display: 'flex', gap: 12 }}>
                  <Form.Item name="progressTotal" label="总目标" rules={[{ required: true }]} style={{ flex: 1 }}>
                    <InputNumber min={1} style={{ width: '100%' }} />
                  </Form.Item>
                  <Form.Item name="progressUnit" label="单位" rules={[{ required: true }]} style={{ width: 160 }}>
                    {progressType === 'time' ? (
                      <Select options={[{ label: MINUTE_UNIT, value: MINUTE_UNIT }, { label: HOUR_UNIT, value: HOUR_UNIT }, { label: DAY_UNIT, value: DAY_UNIT }]} />
                    ) : (
                      <Input />
                    )}
                  </Form.Item>
                </div>

                {(progressType === 'count' || getFieldValue('progressUnit') === DAY_UNIT) && (
                  <Form.Item name="progressCurrent" label="当前进度" rules={[{ required: true }]} style={{ marginBottom: 12 }}>
                    <InputNumber min={0} style={{ width: '100%' }} />
                  </Form.Item>
                )}

                <div style={{ display: 'flex', gap: 12 }}>
                  <Form.Item name="progressStart" label="开始" rules={[{ required: true }]} style={{ flex: 1 }}>
                    <DatePicker style={{ width: '100%' }} />
                  </Form.Item>
                  {projectKind === 'stage' && (
                    <Form.Item name="progressEnd" label="结束" rules={[{ required: true, message: '阶段型项目必须设置结束日期' }]} style={{ flex: 1 }}>
                      <DatePicker
                        style={{ width: '100%' }}
                        disabledDate={(current) => {
                          const start = getFieldValue('progressStart') as dayjs.Dayjs | undefined;
                          return !!start && current.isBefore(start, 'day');
                        }}
                      />
                    </Form.Item>
                  )}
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
