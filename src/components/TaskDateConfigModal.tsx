import React, { useEffect } from 'react';
import { Button, DatePicker, Form, Input, InputNumber, Radio, Select } from 'antd';
import dayjs from 'dayjs';
import type { DateMode, ProjectStatus, Task } from '../types';
import { getProjectStatus } from '../services/projectRules';
import GreenhouseSegmentedControl from './GreenhouseSegmentedControl';
import { GreenhouseModal, greenhouseModalFloatingPanelClassNames } from './greenhouse-modal';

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
  const selectClassNames = { popup: { root: greenhouseModalFloatingPanelClassNames.select } };
  const datePickerClassNames = { popup: { root: greenhouseModalFloatingPanelClassNames.datePicker } };

  const handleSave = async () => {
    const nextValues = await form.validateFields();
    onChange(fromFormValues(nextValues));
  };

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
    <GreenhouseModal
      open={open}
      title="日期与项目设置"
      subtitle="规划任务节奏"
      onClose={onCancel}
      kind="form"
      size="compact"
      width={720}
      fixedFooter
      footer={(
        <div className="task-date-config-greenhouse__footer-actions">
          <Button aria-label="task-date-config-cancel" onClick={onCancel}>
            取消
          </Button>
          <Button type="primary" aria-label="task-date-config-save" onClick={() => void handleSave()}>
            保存
          </Button>
        </div>
      )}
      dataTestId="task-date-config-greenhouse-modal"
      closeLabel="关闭日期与项目设置"
      destroyOnHidden
    >
      <Form
        form={form}
        layout="vertical"
        className="task-date-config-greenhouse"
        onValuesChange={(changedValues, allValues) => {
          if (changedValues.projectStatus !== undefined || changedValues.projectStatusLocked !== undefined) {
            return;
          }

          if (changedValues.progressType !== undefined) {
            form.setFieldValue(
              'progressUnit',
              changedValues.progressType === 'time' ? MINUTE_UNIT : DEFAULT_COUNT_UNIT,
            );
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
        <Form.Item name="dateMode" label="类型" rules={[{ required: true }]} className="task-date-config-greenhouse__mode">
          <GreenhouseSegmentedControl
            options={[
              { value: 'single', label: '单日' },
              { value: 'range', label: '范围' },
              { value: 'recurring', label: '重复' },
              { value: 'progress', label: '项目' },
            ]}
            ariaLabel="日期类型"
            className="task-date-config-greenhouse__mode-switch"
            testId="task-date-config-mode-switch"
          />
        </Form.Item>

        <Form.Item noStyle shouldUpdate={(prev, curr) => prev.dateMode !== curr.dateMode || prev.projectKind !== curr.projectKind || prev.progressType !== curr.progressType || prev.recurringFrequency !== curr.recurringFrequency}>
          {({ getFieldValue, setFieldValue }) => {
            const mode = getFieldValue('dateMode') as DateMode;

            if (mode === 'single') {
              return (
                <div className="task-date-config-greenhouse__section">
                  <Form.Item name="singleDate" label="日期" rules={[{ required: true, message: '请选择日期' }]}>
                    <DatePicker style={{ width: '100%' }} classNames={datePickerClassNames} />
                  </Form.Item>
                </div>
              );
            }

            if (mode === 'range') {
              return (
                <div className="task-date-config-greenhouse__section task-date-config-greenhouse__grid">
                  <Form.Item name="rangeStart" label="开始" rules={[{ required: true, message: '请选择开始日期' }]}>
                    <DatePicker style={{ width: '100%' }} classNames={datePickerClassNames} />
                  </Form.Item>
                  <Form.Item name="rangeEnd" label="结束" rules={[{ required: true, message: '请选择结束日期' }]}>
                    <DatePicker
                      style={{ width: '100%' }}
                      classNames={datePickerClassNames}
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
                <div className="task-date-config-greenhouse__section">
                  <div className="task-date-config-greenhouse__field-row task-date-config-greenhouse__field-row--interval">
                    <Form.Item name="recurringInterval" label="每隔" rules={[{ required: true }]}>
                      <InputNumber min={1} style={{ width: '100%' }} />
                    </Form.Item>
                    <Form.Item name="recurringFrequency" label="单位" rules={[{ required: true }]}>
                      <Select classNames={selectClassNames}>
                        <Option value="daily">天</Option>
                        <Option value="weekly">周</Option>
                        <Option value="monthly">月</Option>
                        <Option value="yearly">年</Option>
                      </Select>
                    </Form.Item>
                  </div>
                  <Form.Item name="recurringStart" label="开始于" rules={[{ required: true }]}>
                    <DatePicker style={{ width: '100%' }} classNames={datePickerClassNames} />
                  </Form.Item>
                  {recurringFrequency === 'weekly' && (
                    <Form.Item name="recurringByDay" label="重复星期">
                      <Select
                        mode="multiple"
                        classNames={selectClassNames}
                        options={[
                          { label: '周日', value: 0 },
                          { label: '周一', value: 1 },
                          { label: '周二', value: 2 },
                          { label: '周三', value: 3 },
                          { label: '周四', value: 4 },
                          { label: '周五', value: 5 },
                          { label: '周六', value: 6 },
                        ]}
                      />
                    </Form.Item>
                  )}
                  <Form.Item name="recurringUntil" label="截止日期">
                    <DatePicker style={{ width: '100%' }} classNames={datePickerClassNames} />
                  </Form.Item>
                </div>
              );
            }

            const projectKind = (getFieldValue('projectKind') as FormValues['projectKind']) || 'stage';
            const progressType = (getFieldValue('progressType') as FormValues['progressType']) || 'count';

            return (
              <div className="task-date-config-greenhouse__section">
                <Form.Item name="projectStatusLocked" hidden>
                  <Input />
                </Form.Item>

                <div className="task-date-config-greenhouse__grid task-date-config-greenhouse__grid--project">
                  <div>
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
                        classNames={selectClassNames}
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
                  </div>

                  <div>
                    <Form.Item name="progressType" label="进度类型" rules={[{ required: true }]}>
                      <GreenhouseSegmentedControl
                        options={[
                          { value: 'count', label: '计数' },
                          { value: 'time', label: '时长' },
                        ]}
                        ariaLabel="进度类型"
                        className="task-date-config-greenhouse__progress-type-switch"
                        testId="task-date-config-progress-type-switch"
                      />
                    </Form.Item>

                    <div className="task-date-config-greenhouse__field-row">
                      <Form.Item name="progressTotal" label="总目标" rules={[{ required: true }]}>
                        <InputNumber min={1} style={{ width: '100%' }} />
                      </Form.Item>
                      <Form.Item name="progressUnit" label="单位" rules={[{ required: true }]}>
                        {progressType === 'time' ? (
                          <Select
                            classNames={selectClassNames}
                            options={[
                              { label: MINUTE_UNIT, value: MINUTE_UNIT },
                              { label: HOUR_UNIT, value: HOUR_UNIT },
                              { label: DAY_UNIT, value: DAY_UNIT },
                            ]}
                          />
                        ) : (
                          <Input />
                        )}
                      </Form.Item>
                    </div>
                  </div>
                </div>

                {(progressType === 'count' || getFieldValue('progressUnit') === DAY_UNIT) && (
                  <Form.Item name="progressCurrent" label="当前进度" rules={[{ required: true }]}>
                    <InputNumber min={0} style={{ width: '100%' }} />
                  </Form.Item>
                )}

                <div className="task-date-config-greenhouse__grid">
                  <Form.Item name="progressStart" label="开始" rules={[{ required: true }]}>
                    <DatePicker style={{ width: '100%' }} classNames={datePickerClassNames} />
                  </Form.Item>
                  {projectKind === 'stage' && (
                    <Form.Item name="progressEnd" label="结束" rules={[{ required: true, message: '阶段型项目必须设置结束日期' }]}>
                      <DatePicker
                        style={{ width: '100%' }}
                        classNames={datePickerClassNames}
                        disabledDate={(current) => {
                          const start = getFieldValue('progressStart') as dayjs.Dayjs | undefined;
                          return !!start && current.isBefore(start, 'day');
                        }}
                      />
                    </Form.Item>
                  )}
                </div>
              </div>
            );
          }}
        </Form.Item>
      </Form>
    </GreenhouseModal>
  );
};

export default TaskDateConfigModal;
