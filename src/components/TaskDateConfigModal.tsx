import React, { useEffect, useMemo, useRef, useState } from 'react';
import { App, DatePicker, Form, InputNumber, Radio, Select } from 'antd';
import dayjs from 'dayjs';
import type { DateMode, ProjectStatus, Task } from '../types';
import { getProjectStatus } from '../services/projectRules';
import { MAX_RECURRING_INTERVAL } from '../services/recurringTasks';
import { parseStrictDateInput, resolveLogicalDate } from '../utils/logicalDate';
import { maxDaysInclusive } from '../utils/dayCountProgress';
import {
  MAX_SAFE_PROGRESS_VALUE,
  fromMinutes,
  getMaxProgressInputValue,
  toMinutes,
} from '../utils/progressTime';
import { PaperModal, paperFloatingPanelClassNames, paperModalCompatClassNames } from './paper';
import { DSButton, DSInput, DSSegmented, type DSSegmentedOption } from './design-system';

const { Option } = Select;

function FormSegmented<T extends string>({
  value,
  onChange,
  fallbackValue,
  options,
  className,
  ariaLabel,
  testId,
}: {
  value?: T;
  onChange?: (next: T) => void;
  fallbackValue: T;
  options: Array<DSSegmentedOption<T>>;
  className?: string;
  ariaLabel: string;
  testId: string;
}) {
  return (
    <DSSegmented
      options={options}
      value={value ?? fallbackValue}
      onChange={(next) => onChange?.(next)}
      aria-label={ariaLabel}
      className={className}
      data-testid={testId}
    />
  );
}

export interface TaskDateValue {
  dateMode: DateMode;
  startDate?: string;
  endDate?: string;
  recurringRule?: Task['recurringRule'];
  progressConfig?: Task['progressConfig'];
  projectMeta?: Task['projectMeta'];
  projectStatusLocked?: boolean;
  resetTimeSpent?: boolean;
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
const PROJECT_PROGRESS_FULL_BLOCK_MESSAGE = '进度已满，如需重新开启请先调低进度或调大目标';
const PROJECT_FUTURE_START_STATUS_CONFLICT_MESSAGE = '开始日期晚于今天时，项目状态不能设为进行中';
const PROJECT_CURRENT_EXCEEDS_TOTAL_MESSAGE = '当前进度不能高于总目标';
const NESTED_POPUP_Z_INDEX = 1300;
const DATE_PICKER_POPUP_CLASS_NAMES = {
  popup: { root: paperFloatingPanelClassNames.datePicker },
} as const;
const DATE_PICKER_POPUP_STYLES = {
  popup: { root: { zIndex: NESTED_POPUP_Z_INDEX } },
} as const;
const SELECT_POPUP_CLASS_NAMES = {
  popup: { root: paperFloatingPanelClassNames.select },
} as const;
const SELECT_POPUP_STYLES = {
  popup: { root: { zIndex: NESTED_POPUP_Z_INDEX } },
} as const;

const MIN_HOUR_PROGRESS_VALUE = 0.02;

function clampRecurringInterval(interval: unknown): number {
  if (typeof interval !== 'number' || !Number.isFinite(interval)) {
    return 1;
  }
  return Math.min(MAX_RECURRING_INTERVAL, Math.max(1, Math.floor(interval)));
}

function normalizeRecurringByDay(byDay: unknown): number[] {
  if (!Array.isArray(byDay)) {
    return [];
  }
  return Array.from(
    new Set(
      byDay
        .map((day) => {
          if (typeof day !== 'number' && typeof day !== 'string') return null;
          if (typeof day === 'string' && day.trim() === '') return null;
          const parsed = Number(day);
          if (!Number.isInteger(parsed)) return null;
          const normalized = parsed === 7 ? 0 : parsed;
          return normalized >= 0 && normalized <= 6 ? normalized : null;
        })
        .filter((day): day is number => day !== null),
    ),
  );
}

function resolveTodayDayjs(logicalToday?: string, dayStartHour?: number): dayjs.Dayjs {
  const parsed = logicalToday ? parseStrictDateInput(logicalToday) : null;
  if (parsed) {
    return parsed.startOf('day');
  }
  return resolveLogicalDate(undefined, dayStartHour);
}

function deriveAutoProjectStatus(
  value: TaskDateValue | undefined,
  today: dayjs.Dayjs,
  dayStartHour?: number,
  taskTimeSpent?: number,
): ProjectStatus {
  if (value?.dateMode === 'progress' && value.progressConfig) {
    const resolvedTimeSpent = value.resetTimeSpent
      ? 0
      : (typeof taskTimeSpent === 'number' && Number.isFinite(taskTimeSpent)
          ? Math.max(0, Math.round(taskTimeSpent))
          : 0);
    return getProjectStatus(
      {
        id: '__project-preview__',
        title: '项目预览',
        status: 'todo',
        isDailyPlan: false,
        timeSpent: resolvedTimeSpent,
        createdAt: today.toISOString(),
        updatedAt: today.toISOString(),
        dateMode: 'progress',
        startDate: value.startDate,
        endDate: value.endDate,
        progressConfig: value.progressConfig,
        projectMeta: value.projectMeta,
      },
      today.format('YYYY-MM-DD'),
      dayStartHour,
    );
  }

  const parsedStart = value?.startDate ? parseStrictDateInput(value.startDate) : null;
  if (parsedStart && today.isBefore(parsedStart, 'day')) {
    return 'not_started';
  }

  return 'in_progress';
}

function resolveFormProgressUnitType(
  progressType?: NonNullable<Task['progressConfig']>['type'],
  progressUnit?: string,
): 'count' | 'minute' | 'day' {
  if (progressUnit === DAY_UNIT) return 'day';
  if (progressType === 'time') return 'minute';
  return 'count';
}

function resolveFormProgressMetrics(
  values: Partial<FormValues>,
  previousValue?: TaskDateValue,
  taskTimeSpent?: number,
  resetTimeSpent?: boolean,
  today?: dayjs.Dayjs,
): {
  isTimeMinute: boolean;
  currentBase: number;
  totalBase: number;
} {
  const progressType = values.progressType || 'count';
  const rawUnit = typeof values.progressUnit === 'string' ? values.progressUnit.trim() : '';
  const progressUnit = rawUnit || (progressType === 'time' ? MINUTE_UNIT : DEFAULT_COUNT_UNIT);
  const progressTotal = values.progressTotal || 0;
  const isTimeMinute = progressType === 'time' && progressUnit !== DAY_UNIT;
  const isDayUnit = progressUnit === DAY_UNIT;
  const totalBase = isTimeMinute
    ? toMinutes(progressTotal, progressUnit)
    : progressTotal;
  const prevProgress = previousValue?.progressConfig;
  const stayingTimeMinute =
    isTimeMinute
    && prevProgress?.type === 'time'
    && prevProgress.unit !== DAY_UNIT;
  const fallbackPrevCount =
    stayingTimeMinute && typeof prevProgress?.currentCount === 'number'
      ? prevProgress.currentCount
      : 0;
  const knownMinutes =
    typeof taskTimeSpent === 'number' && Number.isFinite(taskTimeSpent)
      ? Math.max(0, Math.round(taskTimeSpent))
      : fallbackPrevCount;
  const effectiveReset = resetTimeSpent ?? previousValue?.resetTimeSpent ?? false;
  const beforeStartDay =
    isDayUnit && Boolean(today && values.progressStart && today.isBefore(values.progressStart, 'day'));
  const currentBase = isTimeMinute
    ? (effectiveReset ? 0 : knownMinutes)
    : beforeStartDay
      ? 0
      : (values.progressCurrent || 0);

  return {
    isTimeMinute,
    currentBase,
    totalBase,
  };
}

function deriveProjectStatusFromForm(
  values: Partial<FormValues>,
  today: dayjs.Dayjs,
  previousValue?: TaskDateValue,
  taskTimeSpent?: number,
  resetTimeSpent?: boolean,
): ProjectStatus {
  const progressType = values.progressType || 'count';
  const rawUnit = typeof values.progressUnit === 'string' ? values.progressUnit.trim() : '';
  const progressUnit = rawUnit || (progressType === 'time' ? MINUTE_UNIT : DEFAULT_COUNT_UNIT);
  const { currentBase, totalBase } = resolveFormProgressMetrics(
    values,
    previousValue,
    taskTimeSpent,
    resetTimeSpent,
    today,
  );

  if (totalBase > 0 && currentBase >= totalBase) {
    return 'completed';
  }

  const prevMeta = previousValue?.projectMeta;
  if (
    prevMeta?.status === 'completed'
    && prevMeta.completedAt
    && prevMeta.completionSource !== 'auto'
  ) {
    const prevConfig = previousValue?.progressConfig;
    const prevUnitType = prevConfig
      ? resolveFormProgressUnitType(prevConfig.type, prevConfig.unit)
      : undefined;
    const nextUnitType = resolveFormProgressUnitType(progressType, progressUnit);
    const modeUnchanged = !prevUnitType || prevUnitType === nextUnitType;
    const snap = prevMeta.completedProgressSnapshot;
    const regressed = !modeUnchanged || (
      snap
        ? (currentBase < snap.currentBase || totalBase > snap.totalBase)
        : (
            prevConfig !== undefined
            && (
              currentBase < (prevConfig.currentCount || 0)
              || totalBase > (
                prevConfig.type === 'time' && prevConfig.unit !== DAY_UNIT
                  ? toMinutes(prevConfig.total || 0, prevConfig.unit)
                  : (prevConfig.total || 0)
              )
            )
          )
    );
    if (!regressed) {
      return 'completed';
    }
  }

  if (values.progressStart && today.isBefore(values.progressStart, 'day')) {
    return 'not_started';
  }

  return 'in_progress';
}

function toFormValues(
  value: TaskDateValue | undefined,
  today: dayjs.Dayjs,
  dayStartHour?: number,
  taskTimeSpent?: number,
): FormValues {
  const mode: DateMode = value?.dateMode || 'single';
  const progress = value?.progressConfig;
  const projectKind = value?.projectMeta?.kind || (value?.endDate ? 'stage' : 'continuous');
  const projectStatus =
    value?.projectMeta?.status || deriveAutoProjectStatus(value, today, dayStartHour, taskTimeSpent);
  const projectStatusLocked =
    value?.projectStatusLocked ?? Boolean(value?.projectMeta?.manualStatus);
  const progressType = progress?.type || 'count';
  const rawUnit = progress?.unit;
  const normalizedUnit =
    progressType === 'time'
      ? rawUnit === MINUTE_UNIT || rawUnit === HOUR_UNIT || rawUnit === DAY_UNIT
        ? rawUnit
        : MINUTE_UNIT
      : rawUnit && rawUnit !== MINUTE_UNIT && rawUnit !== HOUR_UNIT
        ? rawUnit
        : DEFAULT_COUNT_UNIT;
  const isTimeMinute = progressType === 'time' && normalizedUnit !== DAY_UNIT;

  return {
    dateMode: mode,
    singleDate: (value?.startDate ? parseStrictDateInput(value.startDate) : null) ?? (mode === 'single' ? today : undefined),
    rangeStart: (value?.startDate ? parseStrictDateInput(value.startDate) : null) ?? (mode === 'range' ? today : undefined),
    rangeEnd: (value?.endDate ? parseStrictDateInput(value.endDate) : null) ?? undefined,
    recurringStart: (value?.startDate ? parseStrictDateInput(value.startDate) : null) ?? (mode === 'recurring' ? today : undefined),
    recurringFrequency: value?.recurringRule?.frequency || 'daily',
    recurringInterval: clampRecurringInterval(value?.recurringRule?.interval),
    recurringByDay: normalizeRecurringByDay(value?.recurringRule?.byDay),
    recurringUntil: (value?.recurringRule?.until ? parseStrictDateInput(value.recurringRule.until) : null) ?? undefined,
    projectKind,
    projectStatus,
    progressType,
    progressTotal: typeof progress?.total === 'number' ? progress.total : 10,
    progressUnit: normalizedUnit,
    progressCurrent: !isTimeMinute && typeof progress?.currentCount === 'number' ? progress.currentCount : 0,
    progressStart: (value?.startDate ? parseStrictDateInput(value.startDate) : null) ?? (mode === 'progress' ? today : undefined),
    progressEnd: (value?.endDate ? parseStrictDateInput(value.endDate) : null) ?? undefined,
    projectStatusLocked,
  };
}

function fromFormValues(
  values: FormValues,
  previousValue?: TaskDateValue,
  taskTimeSpent?: number,
  resetTimeSpent?: boolean,
): TaskDateValue {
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
    const normalizedByDay = normalizeRecurringByDay(values.recurringByDay);
    return {
      dateMode: 'recurring',
      startDate: dateStr(values.recurringStart),
      recurringRule: {
        frequency: values.recurringFrequency || 'daily',
        interval: clampRecurringInterval(values.recurringInterval),
        ...(values.recurringFrequency === 'weekly' && normalizedByDay.length > 0
          ? { byDay: normalizedByDay }
          : {}),
        ...(values.recurringUntil ? { until: dateStr(values.recurringUntil) } : {}),
      },
    };
  }

  const projectStatus = values.projectStatus || 'not_started';
  const projectStatusLocked = !!values.projectStatusLocked;
  const previousMeta = previousValue?.projectMeta;
  const previousProgress = previousValue?.progressConfig;
  const preserveCompletionMeta =
    projectStatus === 'completed' && previousMeta?.status === 'completed';
  const nextProgressType = values.progressType || 'count';
  const trimmedUnit = typeof values.progressUnit === 'string' ? values.progressUnit.trim() : '';
  const nextProgressUnit =
    nextProgressType === 'time'
      ? trimmedUnit === MINUTE_UNIT || trimmedUnit === HOUR_UNIT || trimmedUnit === DAY_UNIT
        ? trimmedUnit
        : MINUTE_UNIT
      : trimmedUnit || DEFAULT_COUNT_UNIT;
  const stayingTimeMinute =
    nextProgressType === 'time'
    && nextProgressUnit !== DAY_UNIT
    && previousProgress?.type === 'time'
    && previousProgress.unit !== DAY_UNIT;

  const isCountOrDay = nextProgressType === 'count' || nextProgressUnit === DAY_UNIT;
  const maxTotal = getMaxProgressInputValue(
    nextProgressUnit,
    nextProgressType === 'time' && !isCountOrDay,
  );
  const rawTotal = typeof values.progressTotal === 'number' && Number.isFinite(values.progressTotal)
    ? values.progressTotal
    : 1;
  const normalizedTotal = isCountOrDay || nextProgressUnit === MINUTE_UNIT
    ? Math.min(maxTotal, Math.max(1, Math.round(rawTotal)))
    : Math.min(maxTotal, Math.max(MIN_HOUR_PROGRESS_VALUE, Number(rawTotal.toFixed(2))));
  const rawCurrent = typeof values.progressCurrent === 'number' && Number.isFinite(values.progressCurrent)
    ? values.progressCurrent
    : 0;
  const normalizedCurrent = Math.min(MAX_SAFE_PROGRESS_VALUE, Math.max(0, Math.round(rawCurrent)));
  const isTimeMinute = nextProgressType === 'time' && nextProgressUnit !== DAY_UNIT;
  const fallbackPrevCount =
    stayingTimeMinute && typeof previousProgress?.currentCount === 'number'
      ? previousProgress.currentCount
      : 0;
  const knownMinutes =
    typeof taskTimeSpent === 'number' && Number.isFinite(taskTimeSpent)
      ? Math.max(0, Math.round(taskTimeSpent))
      : fallbackPrevCount;
  const effectiveReset = isTimeMinute
    ? (resetTimeSpent ?? previousValue?.resetTimeSpent)
    : undefined;

  return {
    dateMode: 'progress',
    startDate: dateStr(values.progressStart),
    endDate: values.projectKind === 'stage' ? dateStr(values.progressEnd) : undefined,
    progressConfig: {
      type: nextProgressType,
      total: normalizedTotal,
      unit: nextProgressUnit,
      currentCount:
        nextProgressType === 'count' || nextProgressUnit === DAY_UNIT
          ? normalizedCurrent
          : effectiveReset
            ? 0
            : knownMinutes,
    },
    projectMeta: {
      kind: values.projectKind || 'stage',
      status: projectStatus,
      manualStatus:
        projectStatusLocked && (projectStatus === 'not_started' || projectStatus === 'paused')
          ? projectStatus
          : null,
      ...(previousMeta?.reopenedAt ? { reopenedAt: previousMeta.reopenedAt } : {}),
      ...(preserveCompletionMeta && previousMeta?.completedAt
        ? { completedAt: previousMeta.completedAt }
        : {}),
      ...(preserveCompletionMeta && previousMeta?.completionSource
        ? { completionSource: previousMeta.completionSource }
        : {}),
      ...(preserveCompletionMeta && previousMeta?.completedProgressSnapshot
        ? { completedProgressSnapshot: previousMeta.completedProgressSnapshot }
        : {}),
    },
    projectStatusLocked,
    ...(typeof effectiveReset === 'boolean' ? { resetTimeSpent: effectiveReset } : {}),
  };
}

type Props = {
  open: boolean;
  value?: TaskDateValue;
  taskTimeSpent?: number;
  dayStartHour?: number;
  logicalToday?: string;
  onCancel: () => void;
  onChange: (value: TaskDateValue) => void;
};

interface StableSnapshot {
  values: FormValues;
  isTimeMinute: boolean;
  progressType: 'count' | 'time';
  progressUnit: string;
  resetTimeSpent?: boolean;
}

const HiddenFormValue: React.FC<{ value?: unknown }> = () => null;

const TaskDateConfigModal: React.FC<Props> = ({
  open,
  value,
  taskTimeSpent,
  dayStartHour,
  logicalToday,
  onCancel,
  onChange,
}) => {
  const { modal } = App.useApp();
  const [form] = Form.useForm<FormValues>();
  const savingRef = useRef(false);
  const prevIsTimeMinuteRef = useRef(false);
  const prevProgressTypeRef = useRef<'count' | 'time'>('count');
  const prevProgressUnitRef = useRef<string>(DEFAULT_COUNT_UNIT);
  const [resetTimeSpent, setResetTimeSpent] = useState<boolean | undefined>(value?.resetTimeSpent);
  const resetTimeSpentRef = useRef<boolean | undefined>(value?.resetTimeSpent);
  const timeSpentConfirmRef = useRef<ReturnType<typeof modal.confirm> | null>(null);
  const lastStableSnapshotRef = useRef<StableSnapshot | null>(null);
  const todayDayjs = useMemo(
    () => resolveTodayDayjs(logicalToday, dayStartHour),
    [dayStartHour, logicalToday],
  );
  const todayDayjsRef = useRef(todayDayjs);
  const dayStartHourRef = useRef(dayStartHour);
  const taskTimeSpentRef = useRef(taskTimeSpent);
  const knownTimeSpentMinutes =
    typeof taskTimeSpent === 'number' && Number.isFinite(taskTimeSpent)
      ? Math.max(0, Math.round(taskTimeSpent))
      : 0;

  useEffect(() => {
    todayDayjsRef.current = todayDayjs;
    dayStartHourRef.current = dayStartHour;
    taskTimeSpentRef.current = taskTimeSpent;
  }, [dayStartHour, taskTimeSpent, todayDayjs]);

  useEffect(() => {
    if (!open) {
      timeSpentConfirmRef.current?.destroy();
      timeSpentConfirmRef.current = null;
    }
  }, [open]);

  useEffect(() => () => {
    timeSpentConfirmRef.current?.destroy();
    timeSpentConfirmRef.current = null;
  }, []);

  const promptTimeSpentConversion = (minutes: number): Promise<'keep' | 'reset' | 'cancel'> =>
    new Promise((resolve) => {
      let settled = false;
      const finish = (choice: 'keep' | 'reset' | 'cancel') => {
        if (settled) return;
        settled = true;
        timeSpentConfirmRef.current?.destroy();
        timeSpentConfirmRef.current = null;
        resolve(choice);
      };

      timeSpentConfirmRef.current = modal.confirm({
        title: '如何处理已有专注时长？',
        content: `该任务已有 ${minutes} 分钟历史专注记录。转为时长累计项目后，是否将这些历史时长计入项目进度？`,
        closable: true,
        maskClosable: true,
        keyboard: true,
        zIndex: 1300,
        rootClassName: paperModalCompatClassNames.root,
        className: paperModalCompatClassNames.confirm,
        onCancel: () => finish('cancel'),
        footer: (
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 }}>
            <DSButton mode="outlined" intent="solid" onClick={() => finish('cancel')}>
              取消
            </DSButton>
            <DSButton mode="outlined" intent="danger" onClick={() => finish('reset')}>
              清零重新开始
            </DSButton>
            <DSButton mode="primary" intent="themed" onClick={() => finish('keep')}>
              保留历史时长
            </DSButton>
          </div>
        ),
      });
    });

  const handleSave = async () => {
    if (!open || savingRef.current || timeSpentConfirmRef.current) return;
    savingRef.current = true;
    try {
      const nextValues = await form.validateFields();
      onChange(fromFormValues(nextValues, value, taskTimeSpent, resetTimeSpentRef.current));
    } catch {
      // AntD form displays field validation errors inline
    } finally {
      savingRef.current = false;
    }
  };

  const valueRef = useRef(value);
  valueRef.current = value;
  const byDayKey = value?.recurringRule?.byDay?.join(',');

  useEffect(() => {
    if (!open) return;
    const nextFormValues = toFormValues(
      valueRef.current,
      todayDayjsRef.current,
      dayStartHourRef.current,
      taskTimeSpentRef.current,
    );
    prevIsTimeMinuteRef.current =
      nextFormValues.dateMode === 'progress'
      && nextFormValues.progressType === 'time'
      && nextFormValues.progressUnit !== DAY_UNIT;
    prevProgressTypeRef.current = nextFormValues.progressType || 'count';
    prevProgressUnitRef.current = nextFormValues.progressUnit || DEFAULT_COUNT_UNIT;
    resetTimeSpentRef.current = valueRef.current?.resetTimeSpent;
    setResetTimeSpent(valueRef.current?.resetTimeSpent);
    lastStableSnapshotRef.current = {
      values: nextFormValues,
      isTimeMinute: prevIsTimeMinuteRef.current,
      progressType: prevProgressTypeRef.current,
      progressUnit: prevProgressUnitRef.current,
      resetTimeSpent: valueRef.current?.resetTimeSpent,
    };
    form.setFieldsValue(nextFormValues);
  }, [
    form,
    open,
    value?.dateMode,
    value?.startDate,
    value?.endDate,
    value?.recurringRule?.frequency,
    value?.recurringRule?.interval,
    byDayKey,
    value?.recurringRule?.until,
    value?.progressConfig?.type,
    value?.progressConfig?.total,
    value?.progressConfig?.unit,
    value?.progressConfig?.currentCount,
    value?.projectMeta?.kind,
    value?.projectMeta?.status,
    value?.projectMeta?.manualStatus,
    value?.projectMeta?.completedAt,
    value?.projectMeta?.completionSource,
    value?.projectMeta?.reopenedAt,
    value?.projectMeta?.completedProgressSnapshot?.currentBase,
    value?.projectMeta?.completedProgressSnapshot?.totalBase,
    value?.projectStatusLocked,
    value?.resetTimeSpent,
  ]);

  return (
    <PaperModal
      open={open}
      title="日期与项目设置"
      subtitle="规划任务节奏"
      onClose={onCancel}
      kind="form"
      size="compact"
      width="min(720px, calc(100dvw - 32px))"
      fixedFooter
      footer={(
        <div className="task-date-config-paper__footer-actions">
          <DSButton intent="solid" mode="secondary" aria-label="取消日期设置" data-testid="task-date-config-cancel" onClick={onCancel}>
            取消
          </DSButton>
          <DSButton intent="themed" mode="primary" aria-label="保存日期设置" data-testid="task-date-config-save" onClick={() => void handleSave()}>
            保存
          </DSButton>
        </div>
      )}
      dataTestId="task-date-config-paper-modal"
      closeLabel="关闭日期与项目设置"
      stackLevel={2}
      destroyOnHidden
    >
      <Form
        form={form}
        layout="vertical"
        initialValues={toFormValues(value, todayDayjs, dayStartHour, taskTimeSpent)}
        className="task-date-config-paper"
        onValuesChange={(changedValues, allValues) => {
          if (changedValues.projectStatus !== undefined || changedValues.projectStatusLocked !== undefined) {
            if (lastStableSnapshotRef.current) {
              lastStableSnapshotRef.current = {
                ...lastStableSnapshotRef.current,
                values: {
                  ...lastStableSnapshotRef.current.values,
                  ...(changedValues.projectStatus !== undefined
                    ? { projectStatus: changedValues.projectStatus }
                    : {}),
                  ...(changedValues.projectStatusLocked !== undefined
                    ? { projectStatusLocked: changedValues.projectStatusLocked }
                    : {}),
                },
              };
            }
            return;
          }

          let resolvedUnit = allValues.progressUnit;
          let resolvedTotal = allValues.progressTotal;
          if (changedValues.progressType !== undefined) {
            resolvedUnit = changedValues.progressType === 'time' ? MINUTE_UNIT : DEFAULT_COUNT_UNIT;
            form.setFieldValue('progressUnit', resolvedUnit);
            if (
              changedValues.progressType === 'count'
              && typeof resolvedTotal === 'number'
              && Number.isFinite(resolvedTotal)
              && !Number.isInteger(resolvedTotal)
            ) {
              resolvedTotal = Math.min(MAX_SAFE_PROGRESS_VALUE, Math.max(1, Math.round(resolvedTotal)));
              form.setFieldValue('progressTotal', resolvedTotal);
            }
            prevProgressTypeRef.current = changedValues.progressType;
            prevProgressUnitRef.current = resolvedUnit;
          } else if (changedValues.progressUnit !== undefined) {
            const prevUnit = prevProgressUnitRef.current;
            const nextUnit = changedValues.progressUnit;
            prevProgressUnitRef.current = nextUnit;
            if ((allValues.progressType || 'count') === 'time' && prevUnit !== nextUnit) {
              if (typeof resolvedTotal === 'number' && Number.isFinite(resolvedTotal) && resolvedTotal > 0) {
                if (prevUnit === MINUTE_UNIT && nextUnit === HOUR_UNIT) {
                  resolvedTotal = Math.min(
                    getMaxProgressInputValue(HOUR_UNIT, true),
                    Math.max(MIN_HOUR_PROGRESS_VALUE, fromMinutes(resolvedTotal, HOUR_UNIT)),
                  );
                  form.setFieldValue('progressTotal', resolvedTotal);
                } else if (prevUnit === HOUR_UNIT && nextUnit === MINUTE_UNIT) {
                  const convertedMinutes = toMinutes(resolvedTotal, HOUR_UNIT);
                  resolvedTotal = Number.isFinite(convertedMinutes)
                    ? Math.min(MAX_SAFE_PROGRESS_VALUE, Math.max(1, convertedMinutes))
                    : 600;
                  form.setFieldValue('progressTotal', resolvedTotal);
                } else if ((nextUnit === DAY_UNIT || nextUnit === MINUTE_UNIT) && !Number.isInteger(resolvedTotal)) {
                  resolvedTotal = Math.min(MAX_SAFE_PROGRESS_VALUE, Math.max(1, Math.round(resolvedTotal)));
                  form.setFieldValue('progressTotal', resolvedTotal);
                }
              }
            }
          }

          let resolvedStart = allValues.progressStart;
          let resolvedCurrent = allValues.progressCurrent;
          if (changedValues.dateMode !== undefined) {
            const seedDate =
              allValues.singleDate ||
              allValues.rangeStart ||
              allValues.recurringStart ||
              allValues.progressStart ||
              todayDayjs;
            if (changedValues.dateMode === 'single' && !allValues.singleDate) {
              form.setFieldValue('singleDate', seedDate);
            } else if (changedValues.dateMode === 'range' && !allValues.rangeStart) {
              form.setFieldValue('rangeStart', seedDate);
            } else if (changedValues.dateMode === 'recurring') {
              if (!allValues.recurringStart) form.setFieldValue('recurringStart', seedDate);
              if (!allValues.recurringFrequency) form.setFieldValue('recurringFrequency', 'daily');
              if (!allValues.recurringInterval) form.setFieldValue('recurringInterval', 1);
            } else if (changedValues.dateMode === 'progress') {
              if (!allValues.progressStart) {
                resolvedStart = seedDate;
                form.setFieldValue('progressStart', seedDate);
              }
              if (!allValues.projectKind) form.setFieldValue('projectKind', 'stage');
              if (!allValues.progressType) form.setFieldValue('progressType', 'count');
              if (allValues.progressTotal === undefined) {
                resolvedTotal = 10;
                form.setFieldValue('progressTotal', 10);
              }
              if (!resolvedUnit) {
                resolvedUnit = DEFAULT_COUNT_UNIT;
                form.setFieldValue('progressUnit', resolvedUnit);
              }
              if (allValues.progressCurrent === undefined) {
                resolvedCurrent = 0;
                form.setFieldValue('progressCurrent', 0);
              }
              prevProgressTypeRef.current = allValues.progressType || 'count';
              prevProgressUnitRef.current = resolvedUnit;
            }
          }

          const nextProgressType = allValues.progressType || 'count';
          const trimmedResolvedUnit = typeof resolvedUnit === 'string' ? resolvedUnit.trim() : '';
          const effectiveUnit = trimmedResolvedUnit || (nextProgressType === 'time' ? MINUTE_UNIT : DEFAULT_COUNT_UNIT);
          const nextIsTimeMinute =
            allValues.dateMode === 'progress'
            && nextProgressType === 'time'
            && effectiveUnit !== DAY_UNIT;
          const prevIsTimeMinute = prevIsTimeMinuteRef.current;
          if (nextIsTimeMinute !== prevIsTimeMinute) {
            resolvedCurrent = 0;
            form.setFieldValue('progressCurrent', 0);
          }
          prevIsTimeMinuteRef.current = nextIsTimeMinute;

          if (!nextIsTimeMinute && prevIsTimeMinute) {
            resetTimeSpentRef.current = undefined;
            setResetTimeSpent(undefined);
          }

          if (
            nextIsTimeMinute
            && !prevIsTimeMinute
            && knownTimeSpentMinutes > 0
            && resetTimeSpentRef.current === undefined
            && !timeSpentConfirmRef.current
          ) {
            const revertSnapshot = lastStableSnapshotRef.current;
            const mergedSnapshotValues: FormValues = {
              ...(form.getFieldsValue(true) as FormValues),
              ...allValues,
              progressUnit: resolvedUnit,
              progressTotal: resolvedTotal,
              progressCurrent: resolvedCurrent,
              progressStart: resolvedStart,
            };
            void promptTimeSpentConversion(knownTimeSpentMinutes).then((choice) => {
              if (choice === 'cancel') {
                if (revertSnapshot) {
                  prevIsTimeMinuteRef.current = revertSnapshot.isTimeMinute;
                  prevProgressTypeRef.current = revertSnapshot.progressType;
                  prevProgressUnitRef.current = revertSnapshot.progressUnit;
                  resetTimeSpentRef.current = revertSnapshot.resetTimeSpent;
                  setResetTimeSpent(revertSnapshot.resetTimeSpent);
                  form.setFieldsValue(revertSnapshot.values);
                }
                return;
              }
              const nextReset = choice === 'reset';
              resetTimeSpentRef.current = nextReset;
              setResetTimeSpent(nextReset);
              if (!mergedSnapshotValues.projectStatusLocked) {
                const nextStatus = deriveProjectStatusFromForm(
                  mergedSnapshotValues,
                  todayDayjsRef.current,
                  valueRef.current,
                  taskTimeSpent,
                  nextReset,
                );
                form.setFieldValue('projectStatus', nextStatus);
                mergedSnapshotValues.projectStatus = nextStatus;
              }
              lastStableSnapshotRef.current = {
                values: mergedSnapshotValues,
                isTimeMinute: true,
                progressType: nextProgressType,
                progressUnit: effectiveUnit,
                resetTimeSpent: nextReset,
              };
              void form.validateFields(['projectStatus']).catch(() => undefined);
            });
            return;
          }

          if (allValues.dateMode !== 'progress') {
            lastStableSnapshotRef.current = {
              values: {
                ...(form.getFieldsValue(true) as FormValues),
                ...allValues,
                progressUnit: resolvedUnit,
                progressTotal: resolvedTotal,
                progressCurrent: resolvedCurrent,
                progressStart: resolvedStart,
              },
              isTimeMinute: false,
              progressType: nextProgressType,
              progressUnit: effectiveUnit,
              resetTimeSpent: resetTimeSpentRef.current,
            };
            return;
          }

          if (allValues.projectStatusLocked) {
            if (
              changedValues.progressStart !== undefined
              || changedValues.progressTotal !== undefined
              || changedValues.progressCurrent !== undefined
              || changedValues.progressType !== undefined
              || changedValues.progressUnit !== undefined
            ) {
              void form.validateFields(['projectStatus']).catch(() => undefined);
            }
            lastStableSnapshotRef.current = {
              values: {
                ...(form.getFieldsValue(true) as FormValues),
                ...allValues,
                progressUnit: resolvedUnit,
                progressTotal: resolvedTotal,
                progressCurrent: resolvedCurrent,
                progressStart: resolvedStart,
              },
              isTimeMinute: nextIsTimeMinute,
              progressType: nextProgressType,
              progressUnit: effectiveUnit,
              resetTimeSpent: resetTimeSpentRef.current,
            };
            return;
          }

          let nextProjectStatus = allValues.projectStatus;
          if (
            changedValues.dateMode !== undefined ||
            changedValues.progressStart !== undefined ||
            changedValues.progressTotal !== undefined ||
            changedValues.progressCurrent !== undefined ||
            changedValues.progressType !== undefined ||
            changedValues.progressUnit !== undefined
          ) {
            nextProjectStatus = deriveProjectStatusFromForm(
              {
                ...allValues,
                progressTotal: resolvedTotal,
                progressUnit: resolvedUnit,
                progressCurrent: resolvedCurrent,
                progressStart: resolvedStart,
              },
              todayDayjs,
              value,
              taskTimeSpent,
              resetTimeSpentRef.current,
            );
            form.setFieldValue('projectStatus', nextProjectStatus);
          }
          lastStableSnapshotRef.current = {
            values: {
              ...(form.getFieldsValue(true) as FormValues),
              ...allValues,
              progressUnit: resolvedUnit,
              progressTotal: resolvedTotal,
              progressCurrent: resolvedCurrent,
              progressStart: resolvedStart,
              projectStatus: nextProjectStatus,
            },
            isTimeMinute: nextIsTimeMinute,
            progressType: nextProgressType,
            progressUnit: effectiveUnit,
            resetTimeSpent: resetTimeSpentRef.current,
          };
        }}
      >
        <Form.Item name="dateMode" label="类型" rules={[{ required: true, message: '请选择日期类型' }]} className="task-date-config-paper__mode">
          <FormSegmented<DateMode>
            fallbackValue="single"
            options={[
              { value: 'single', label: '单日' },
              { value: 'range', label: '范围' },
              { value: 'recurring', label: '重复' },
              { value: 'progress', label: '项目' },
            ]}
            ariaLabel="日期类型"
            className="task-date-config-paper__mode-switch"
            testId="task-date-config-mode-switch"
          />
        </Form.Item>

        <Form.Item noStyle shouldUpdate={(prev, curr) => prev.dateMode !== curr.dateMode || prev.projectKind !== curr.projectKind || prev.progressType !== curr.progressType || prev.progressUnit !== curr.progressUnit || prev.recurringFrequency !== curr.recurringFrequency}>
          {({ getFieldValue, setFieldValue }) => {
            const mode = getFieldValue('dateMode') as DateMode;

            if (mode === 'single') {
              return (
                <div className="task-date-config-paper__section">
                  <Form.Item name="singleDate" label="日期" rules={[{ required: true, message: '请选择日期' }]}>
                    <DatePicker
                      style={{ width: '100%' }}
                      classNames={DATE_PICKER_POPUP_CLASS_NAMES}
                      styles={DATE_PICKER_POPUP_STYLES}
                    />
                  </Form.Item>
                </div>
              );
            }

            if (mode === 'range') {
              return (
                <div className="task-date-config-paper__section task-date-config-paper__grid">
                  <Form.Item name="rangeStart" label="开始" rules={[{ required: true, message: '请选择开始日期' }]}>
                    <DatePicker
                      style={{ width: '100%' }}
                      classNames={DATE_PICKER_POPUP_CLASS_NAMES}
                      styles={DATE_PICKER_POPUP_STYLES}
                    />
                  </Form.Item>
                  <Form.Item
                    name="rangeEnd"
                    label="结束"
                    dependencies={['rangeStart']}
                    rules={[
                      { required: true, message: '请选择结束日期' },
                      ({ getFieldValue }) => ({
                        validator(_, endValue: dayjs.Dayjs | undefined) {
                          const startValue = getFieldValue('rangeStart') as dayjs.Dayjs | undefined;
                          if (!startValue || !endValue || !endValue.isBefore(startValue, 'day')) {
                            return Promise.resolve();
                          }
                          return Promise.reject(new Error('结束日期不能早于开始日期'));
                        },
                      }),
                    ]}
                  >
                    <DatePicker
                      style={{ width: '100%' }}
                      classNames={DATE_PICKER_POPUP_CLASS_NAMES}
                      styles={DATE_PICKER_POPUP_STYLES}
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
                <div className="task-date-config-paper__section">
                  <div className="task-date-config-paper__field-row task-date-config-paper__field-row--interval">
                    <Form.Item name="recurringInterval" label="每隔" rules={[{ required: true, message: '请输入重复间隔' }]}>
                      <InputNumber min={1} max={MAX_RECURRING_INTERVAL} step={1} precision={0} style={{ width: '100%' }} />
                    </Form.Item>
                    <Form.Item name="recurringFrequency" label="单位" rules={[{ required: true, message: '请选择重复单位' }]}>
                      <Select
                        classNames={SELECT_POPUP_CLASS_NAMES}
                        styles={SELECT_POPUP_STYLES}
                      >
                        <Option value="daily">天</Option>
                        <Option value="weekly">周</Option>
                        <Option value="monthly">月</Option>
                        <Option value="yearly">年</Option>
                      </Select>
                    </Form.Item>
                  </div>
                  <Form.Item name="recurringStart" label="开始于" rules={[{ required: true, message: '请选择开始日期' }]}>
                    <DatePicker
                      style={{ width: '100%' }}
                      classNames={DATE_PICKER_POPUP_CLASS_NAMES}
                      styles={DATE_PICKER_POPUP_STYLES}
                    />
                  </Form.Item>
                  {recurringFrequency === 'weekly' && (
                    <Form.Item name="recurringByDay" label="重复星期">
                      <Select
                        mode="multiple"
                        classNames={SELECT_POPUP_CLASS_NAMES}
                        styles={SELECT_POPUP_STYLES}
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
                  <Form.Item
                    name="recurringUntil"
                    label="截止日期"
                    dependencies={['recurringStart']}
                    rules={[
                      ({ getFieldValue }) => ({
                        validator(_, untilValue: dayjs.Dayjs | undefined) {
                          const startValue = getFieldValue('recurringStart') as dayjs.Dayjs | undefined;
                          if (!startValue || !untilValue || !untilValue.isBefore(startValue, 'day')) {
                            return Promise.resolve();
                          }
                          return Promise.reject(new Error('截止日期不能早于开始日期'));
                        },
                      }),
                    ]}
                  >
                    <DatePicker
                      style={{ width: '100%' }}
                      classNames={DATE_PICKER_POPUP_CLASS_NAMES}
                      styles={DATE_PICKER_POPUP_STYLES}
                      disabledDate={(current) => {
                        const start = getFieldValue('recurringStart') as dayjs.Dayjs | undefined;
                        return !!start && current.isBefore(start, 'day');
                      }}
                    />
                  </Form.Item>
                </div>
              );
            }

            const projectKind = (getFieldValue('projectKind') as FormValues['projectKind']) || 'stage';
            const progressType = (getFieldValue('progressType') as FormValues['progressType']) || 'count';
            const rawProgressUnit = getFieldValue('progressUnit') as string | undefined;
            const progressUnit = (typeof rawProgressUnit === 'string' ? rawProgressUnit.trim() : '')
              || (progressType === 'time' ? MINUTE_UNIT : DEFAULT_COUNT_UNIT);
            const isHourUnit = progressType === 'time' && progressUnit === HOUR_UNIT;
            const totalMax = getMaxProgressInputValue(
              progressUnit,
              progressType === 'time' && progressUnit !== DAY_UNIT,
            );

            return (
              <div className="task-date-config-paper__section">
                <Form.Item name="projectStatusLocked" hidden>
                  <HiddenFormValue />
                </Form.Item>

                <div className="task-date-config-paper__grid task-date-config-paper__grid--project">
                  <div>
                    <Form.Item name="projectKind" label="项目类型" rules={[{ required: true, message: '请选择项目类型' }]}>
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

                    <Form.Item
                      name="projectStatus"
                      label="项目状态"
                      dependencies={['progressStart', 'progressType', 'progressTotal', 'progressUnit', 'progressCurrent']}
                      rules={[
                        { required: true, message: '请选择项目状态' },
                        ({ getFieldsValue }) => ({
                          validator(_, statusValue: ProjectStatus | undefined) {
                            if (!statusValue || statusValue === 'completed') {
                              return Promise.resolve();
                            }
                            const currentValues = getFieldsValue();
                            if (currentValues.dateMode !== 'progress') {
                              return Promise.resolve();
                            }
                            if (
                              statusValue === 'in_progress'
                              && currentValues.progressStart
                              && todayDayjs.isBefore(currentValues.progressStart, 'day')
                            ) {
                              return Promise.reject(new Error(PROJECT_FUTURE_START_STATUS_CONFLICT_MESSAGE));
                            }
                            const { currentBase, totalBase } = resolveFormProgressMetrics(
                              currentValues,
                              value,
                              taskTimeSpent,
                              resetTimeSpentRef.current ?? resetTimeSpent,
                              todayDayjs,
                            );
                            if (totalBase > 0 && currentBase >= totalBase) {
                              return Promise.reject(new Error(PROJECT_PROGRESS_FULL_BLOCK_MESSAGE));
                            }
                            return Promise.resolve();
                          },
                        }),
                      ]}
                    >
                      <Select
                        aria-label="项目状态"
                        data-testid="project-status-select"
                        classNames={SELECT_POPUP_CLASS_NAMES}
                        styles={SELECT_POPUP_STYLES}
                        onChange={(nextStatus: ProjectStatus) => {
                          setFieldValue('projectStatusLocked', true);
                          if (lastStableSnapshotRef.current) {
                            lastStableSnapshotRef.current = {
                              ...lastStableSnapshotRef.current,
                              values: {
                                ...lastStableSnapshotRef.current.values,
                                projectStatus: nextStatus,
                                projectStatusLocked: true,
                              },
                            };
                          }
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
                    <Form.Item name="progressType" label="进度类型" rules={[{ required: true, message: '请选择进度类型' }]}>
                      <FormSegmented<'count' | 'time'>
                        fallbackValue="count"
                        options={[
                          { value: 'count', label: '计数' },
                          { value: 'time', label: '时长' },
                        ]}
                        ariaLabel="进度类型"
                        className="task-date-config-paper__progress-type-switch"
                        testId="task-date-config-progress-type-switch"
                      />
                    </Form.Item>

                    <div className="task-date-config-paper__field-row">
                      <Form.Item name="progressTotal" label="总目标" rules={[{ required: true, message: '请输入总目标' }]}>
                        <InputNumber
                          min={isHourUnit ? MIN_HOUR_PROGRESS_VALUE : 1}
                          max={totalMax}
                          precision={isHourUnit ? undefined : 0}
                          step={1}
                          style={{ width: '100%' }}
                        />
                      </Form.Item>
                      <Form.Item name="progressUnit" label="单位" rules={[{ required: true, whitespace: true, message: '请输入单位' }]}>
                        {progressType === 'time' ? (
                          <Select
                            classNames={SELECT_POPUP_CLASS_NAMES}
                            styles={SELECT_POPUP_STYLES}
                            options={[
                              { label: MINUTE_UNIT, value: MINUTE_UNIT },
                              { label: HOUR_UNIT, value: HOUR_UNIT },
                              { label: DAY_UNIT, value: DAY_UNIT },
                            ]}
                          />
                        ) : (
                          <DSInput />
                        )}
                      </Form.Item>
                    </div>
                  </div>
                </div>

                {(progressType === 'count' || progressUnit === DAY_UNIT) && (
                  <Form.Item
                    name="progressCurrent"
                    label="当前进度"
                    dependencies={['progressTotal', 'progressType', 'progressUnit', 'progressStart']}
                    rules={[
                      { required: true, message: '请输入当前进度' },
                      ({ getFieldValue }) => ({
                        validator(_, currentValue: number | undefined) {
                          const totalValue = getFieldValue('progressTotal') as number | undefined;
                          if (
                            typeof currentValue === 'number'
                            && typeof totalValue === 'number'
                            && Number.isFinite(currentValue)
                            && Number.isFinite(totalValue)
                            && totalValue > 0
                            && currentValue > totalValue
                          ) {
                            return Promise.reject(new Error(PROJECT_CURRENT_EXCEEDS_TOTAL_MESSAGE));
                          }
                          const rawUnit = getFieldValue('progressUnit') as string | undefined;
                          const trimmedUnit = typeof rawUnit === 'string' ? rawUnit.trim() : '';
                          if (trimmedUnit === DAY_UNIT && typeof currentValue === 'number' && Number.isFinite(currentValue)) {
                            const progressStart = getFieldValue('progressStart') as dayjs.Dayjs | undefined;
                            const startStr = progressStart ? progressStart.format('YYYY-MM-DD') : undefined;
                            const todayStr = todayDayjsRef.current.format('YYYY-MM-DD');
                            const elapsedMax = maxDaysInclusive(startStr, todayStr);
                            const existingDayCount =
                              value?.dateMode === 'progress'
                              && value.progressConfig?.unit === DAY_UNIT
                              && typeof value.progressConfig.currentCount === 'number'
                              && Number.isFinite(value.progressConfig.currentCount)
                                ? value.progressConfig.currentCount
                                : undefined;
                            // TM-15：调大 dayStartHour 或逻辑日回退时，放行未调高且未改晚开始日的既有历史天数
                            const isUntouchedLegacyCount =
                              existingDayCount !== undefined
                              && startStr === value?.startDate
                              && currentValue <= existingDayCount;
                            if (!isUntouchedLegacyCount && Number.isFinite(elapsedMax) && currentValue > elapsedMax) {
                              if (elapsedMax === 0) {
                                return Promise.reject(new Error('项目尚未开始，当前进度只能为 0 天'));
                              }
                              if (startStr === todayStr) {
                                return Promise.reject(new Error('今天开始最多可填 1 天'));
                              }
                              return Promise.reject(new Error(`开始至今最多可填 ${elapsedMax} 天`));
                            }
                          }
                          return Promise.resolve();
                        },
                      }),
                    ]}
                  >
                    <InputNumber min={0} max={MAX_SAFE_PROGRESS_VALUE} precision={0} step={1} style={{ width: '100%' }} />
                  </Form.Item>
                )}

                <div className="task-date-config-paper__grid">
                  <Form.Item name="progressStart" label="开始" rules={[{ required: true, message: '请选择开始日期' }]}>
                    <DatePicker
                      style={{ width: '100%' }}
                      classNames={DATE_PICKER_POPUP_CLASS_NAMES}
                      styles={DATE_PICKER_POPUP_STYLES}
                    />
                  </Form.Item>
                  {projectKind === 'stage' && (
                    <Form.Item
                      name="progressEnd"
                      label="结束"
                      dependencies={['progressStart']}
                      rules={[
                        { required: true, message: '阶段型项目必须设置结束日期' },
                        ({ getFieldValue }) => ({
                          validator(_, endValue: dayjs.Dayjs | undefined) {
                            const startValue = getFieldValue('progressStart') as dayjs.Dayjs | undefined;
                            if (!startValue || !endValue || !endValue.isBefore(startValue, 'day')) {
                              return Promise.resolve();
                            }
                            return Promise.reject(new Error('结束日期不能早于开始日期'));
                          },
                        }),
                      ]}
                    >
                      <DatePicker
                        style={{ width: '100%' }}
                        classNames={DATE_PICKER_POPUP_CLASS_NAMES}
                        styles={DATE_PICKER_POPUP_STYLES}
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
    </PaperModal>
  );
};

export default TaskDateConfigModal;
