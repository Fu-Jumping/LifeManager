import React, { useEffect, useRef, useState } from 'react';
import { App, DatePicker, Form, Select } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import dayjs, { type Dayjs } from 'dayjs';
import { isImeComposingEvent } from '../../../utils/interactionGuards';
import 'dayjs/locale/zh-cn';
import { DSButton, DSInput, FigmaIcon } from '../../../components/design-system';
import PcColorSwatchField from '../../../components/PcDialogControls';
import { isProjectTask, resolveProjectStartDate, syncProjectTask } from '../../../services/projectRules';
import { getUnitTypeForTask } from '../../../services/progressRecords';
import { softDeleteTask } from '../../../commands/tasks';
import { saveProjectTaskModeUpdate } from '../../../commands/taskProgress';
import { MAX_SAFE_PROGRESS_VALUE, fromMinutes, getMaxProgressInputValue, toMinutes } from '../../../utils/progressTime';
import { useLogicalToday } from '../../../hooks/useLogicalToday';
import type { ProjectKind, Task } from '../../../types';
import { PaperModal, paperFloatingPanelClassNames, paperModalCompatClassNames } from '../../../components/paper';
import {
  PROJECT_ADVANCE_KINDS,
  PROJECT_SWATCH_COLORS,
  PROJECT_TIME_UNITS,
  kindDefaults,
  kindFromTask,
  kindToConfig,
  normalizeTimeUnit,
  type ProjectAdvanceKind,
  type ProjectTimeUnit,
} from './pcProjectQuickModel';

interface ProjectQuickEditModalProps {
  open: boolean;
  task?: Task | null;
  initialStep?: number;
  dayStartHour?: number;
  onClose: () => void;
  /** 保存成功回调：step 为单步步长（组件态，不落库），savedTaskId 为新建或编辑的任务 ID。 */
  onSaved: (step: number, savedTaskId?: string) => void;
  onDeleted?: (deletedTaskId?: string) => void;
}

interface QuickFormValues {
  title: string;
  kind: ProjectAdvanceKind;
  unit: string;
  total: number;
  step: number;
  endDate?: Dayjs | null;
  color: string;
}

type NumberFieldName = 'total' | 'step';

const serializeQuickFormSnapshot = (
  values: Partial<QuickFormValues>,
  drafts?: Partial<Record<NumberFieldName, string>>,
): string => JSON.stringify({
  title: typeof values.title === 'string' ? values.title : '',
  kind: values.kind ?? '计数推进',
  unit: typeof values.unit === 'string' ? values.unit : '',
  total: drafts?.total !== undefined
    ? drafts.total
    : (values.total !== undefined && values.total !== null ? String(values.total) : ''),
  step: drafts?.step !== undefined
    ? drafts.step
    : (values.step !== undefined && values.step !== null ? String(values.step) : ''),
  endDate: dayjs.isDayjs(values.endDate) && values.endDate.isValid()
    ? values.endDate.format('YYYY-MM-DD')
    : null,
  color: typeof values.color === 'string' ? values.color : '',
});

const MIN_STEPPER_VALUE = 1;
const MIN_HOUR_STEPPER_VALUE = fromMinutes(1, '小时');
const STRICT_INTEGER_PATTERN = /^[+-]?\d+$/;
const STRICT_DECIMAL_PATTERN = /^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/;

const getMaxStepperValue = (kind?: ProjectAdvanceKind, unit?: string): number => (
  getMaxProgressInputValue(unit, kind === '时长累计')
);

const normalizeHourStepperValue = (value: number): number => {
  const mins = toMinutes(value, '小时');
  if (!Number.isFinite(mins) || mins <= 0) return MIN_HOUR_STEPPER_VALUE;
  return fromMinutes(mins, '小时');
};

const clampNumber = (
  value: number,
  min: number,
  max: number,
  allowDecimal = false,
) => {
  if (!allowDecimal) {
    return Math.min(max, Math.max(min, Math.round(value)));
  }
  const clamped = Math.min(max, Math.max(min, value));
  return Math.min(max, Math.max(min, normalizeHourStepperValue(clamped)));
};

interface QuickEditStepperProps {
  name: NumberFieldName;
  value?: number;
  draft?: string;
  min?: number;
  max?: number;
  delta?: number;
  allowDecimal?: boolean;
  disabled?: boolean;
  ariaLabel: string;
  onStepDelta: (name: NumberFieldName, delta: number, min: number, max: number) => void;
  onDraftChange: (name: NumberFieldName, nextDraft: string) => void;
  onCommit: (name: NumberFieldName, min: number, max: number) => void;
}

const QuickEditStepper: React.FC<QuickEditStepperProps> = ({
  name,
  value,
  draft,
  min = MIN_STEPPER_VALUE,
  max = MAX_SAFE_PROGRESS_VALUE,
  delta = 1,
  allowDecimal = false,
  disabled = false,
  ariaLabel,
  onStepDelta,
  onDraftChange,
  onCommit,
}) => (
  <div className="pc-stepper pc-dlg-stepper">
    <button
      type="button"
      className="pc-stepper__btn"
      aria-label={`减少${ariaLabel}`}
      disabled={disabled}
      onClick={() => onStepDelta(name, -delta, min, max)}
    >
      <FigmaIcon name="minus" size={12} aria-hidden />
    </button>
    <input
      type="number"
      className="pc-stepper__input"
      min={min}
      max={max}
      step={allowDecimal ? 'any' : '1'}
      value={draft ?? (value !== undefined && value !== null ? String(value) : '')}
      aria-label={ariaLabel}
      disabled={disabled}
      onChange={(event) => onDraftChange(name, event.target.value)}
      onBlur={() => onCommit(name, min, max)}
      onKeyDown={(event) => {
        if (isImeComposingEvent(event)) return;
        if (event.key === 'Enter') {
          event.preventDefault();
          onCommit(name, min, max);
        }
      }}
    />
    <button
      type="button"
      className="pc-stepper__btn"
      aria-label={`增加${ariaLabel}`}
      disabled={disabled}
      onClick={() => onStepDelta(name, delta, min, max)}
    >
      <FigmaIcon name="plus" size={12} aria-hidden />
    </button>
  </div>
);

/**
 * 原型「新建 / 编辑项目」紧凑弹窗（原型 #new-project-dialog，原型行 24901-25044）。
 * 字段：名称 / 推进方式 / 单位 / 目标总量 / 单步步长 / 截止日期 / 标识色 5 色；底部 取消 / 保存（编辑态含删除）。
 * 落库映射（不新增持久化字段）：推进方式 → progressConfig.type/unit（天数坚持 = count + unit「天」）；
 * 编辑只合并最新任务状态中的项目字段，任务其余字段（描述、状态、后台累加 timeSpent 等）原样保留。
 */
const ProjectQuickEditModal: React.FC<ProjectQuickEditModalProps> = ({
  open,
  task,
  initialStep,
  dayStartHour,
  onClose,
  onSaved,
  onDeleted,
}) => {
  const { message, modal } = App.useApp();
  const [form] = Form.useForm();
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const savingRef = useRef(false);
  const deletingRef = useRef(false);
  const discardConfirmRef = useRef<ReturnType<typeof modal.confirm> | null>(null);
  const timeSpentConfirmRef = useRef<ReturnType<typeof modal.confirm> | null>(null);
  const formDirtyRef = useRef(false);
  const initialFormSnapshotRef = useRef<string | null>(null);
  const [snapshotTask, setSnapshotTask] = useState<Task | null>(task ?? null);
  const [numberDrafts, setNumberDrafts] = useState<Partial<Record<NumberFieldName, string>>>({});
  const numberDraftsRef = useRef<Partial<Record<NumberFieldName, string>>>({});
  const initialStepRef = useRef(initialStep);
  initialStepRef.current = initialStep;
  const prevTimeUnitRef = useRef<ProjectTimeUnit>('分钟');

  const updateNumberDrafts = (
    updater: (prev: Partial<Record<NumberFieldName, string>>) => Partial<Record<NumberFieldName, string>>,
  ) => {
    const next = updater(numberDraftsRef.current);
    numberDraftsRef.current = next;
    setNumberDrafts(next);
  };

  // 关闭动画期间维持上次打开时的 task，防止标题与删除按钮闪变。
  const displayTask = open ? (task ?? null) : snapshotTask;
  const editing = Boolean(displayTask);
  const logicalTodayStr = useLogicalToday(dayStartHour, { enabled: open });
  const effectiveStartDate = displayTask
    ? (resolveProjectStartDate(displayTask, dayStartHour) || logicalTodayStr)
    : logicalTodayStr;

  useEffect(() => {
    if (!open) return;
    savingRef.current = false;
    deletingRef.current = false;
    formDirtyRef.current = false;
    setSaving(false);
    setDeleting(false);
    setSnapshotTask(task ?? null);
    form.resetFields();
    numberDraftsRef.current = {};
    setNumberDrafts({});
    if (task) {
      const config = task.progressConfig;
      const kind = kindFromTask(task);
      const unit = kind === '时长累计'
        ? normalizeTimeUnit(config?.unit)
        : kind === '天数坚持'
          ? '天'
          : (config?.unit || '套');
      const fallbackStep = unit === '分钟' ? 30 : 1;
      const initialValues: QuickFormValues = {
        title: task.title,
        kind,
        unit,
        total: typeof config?.total === 'number' && Number.isFinite(config.total) ? config.total : 10,
        step: initialStepRef.current ?? fallbackStep,
        endDate: task.endDate ? dayjs(task.endDate) : undefined,
        color: task.color || PROJECT_SWATCH_COLORS[0].color,
      };
      form.setFieldsValue(initialValues);
      initialFormSnapshotRef.current = serializeQuickFormSnapshot(initialValues);
      prevTimeUnitRef.current = normalizeTimeUnit(unit);
    } else {
      // 原型联动默认（原型行 33992-34000）：计数 → 套/1/10；先重置表单再显式清空标题等字段。
      const initialValues: QuickFormValues = {
        title: '',
        kind: '计数推进',
        unit: '套',
        total: 10,
        step: 1,
        endDate: undefined,
        color: PROJECT_SWATCH_COLORS[0].color,
      };
      form.setFieldsValue(initialValues);
      initialFormSnapshotRef.current = serializeQuickFormSnapshot(initialValues);
      prevTimeUnitRef.current = '分钟';
    }
  }, [form, open, task]);

  // 推进方式联动默认（原型行 33992-34000）。覆盖 Form.Item 注入 onChange 时需自行写回 kind 值。
  const handleKindChange = (kind: ProjectAdvanceKind) => {
    formDirtyRef.current = true;
    numberDraftsRef.current = {};
    setNumberDrafts({});
    const defaults = kindDefaults(kind);
    prevTimeUnitRef.current = normalizeTimeUnit(defaults.unit);
    form.setFieldsValue({ kind, ...defaults });
    form.setFields([
      { name: 'unit', errors: [] },
      { name: 'total', errors: [] },
      { name: 'step', errors: [] },
    ]);
  };

  // 分钟 <-> 小时单位切换时，自动换算合理的默认总量与步长。
  // Form.Item 会先更新 store 中的 unit 再触发子组件 onChange，因此以 prevTimeUnitRef 记录切换前单位。
  const handleTimeUnitChange = (nextUnit: ProjectTimeUnit) => {
    const prevUnit = prevTimeUnitRef.current;
    prevTimeUnitRef.current = nextUnit;
    numberDraftsRef.current = {};
    setNumberDrafts({});
    if (prevUnit === nextUnit) {
      form.setFieldValue('unit', nextUnit);
      return;
    }
    formDirtyRef.current = true;
    const maxVal = getMaxStepperValue('时长累计', nextUnit);
    const rawTotal = Number(form.getFieldValue('total'));
    const rawStep = Number(form.getFieldValue('step'));
    if (nextUnit === '小时') {
      const totalMinutes = Number.isFinite(rawTotal) && rawTotal > 0 ? Math.round(rawTotal) : 600;
      const stepMinutes = Number.isFinite(rawStep) && rawStep > 0 ? Math.round(rawStep) : 30;
      const nextTotal = clampNumber(fromMinutes(totalMinutes, '小时'), MIN_HOUR_STEPPER_VALUE, maxVal, true);
      const nextStep = clampNumber(fromMinutes(stepMinutes, '小时'), MIN_HOUR_STEPPER_VALUE, nextTotal, true);
      form.setFieldsValue({ unit: nextUnit, total: nextTotal, step: nextStep });
    } else {
      const totalMinutes = Number.isFinite(rawTotal) && rawTotal > 0 ? toMinutes(rawTotal, '小时') : 600;
      const stepMinutes = Number.isFinite(rawStep) && rawStep > 0 ? toMinutes(rawStep, '小时') : 30;
      const nextTotal = clampNumber(Number.isFinite(totalMinutes) ? totalMinutes : 600, MIN_STEPPER_VALUE, maxVal, false);
      const nextStep = clampNumber(Number.isFinite(stepMinutes) ? stepMinutes : 30, MIN_STEPPER_VALUE, nextTotal, false);
      form.setFieldsValue({ unit: nextUnit, total: nextTotal, step: nextStep });
    }
    form.setFields([
      { name: 'total', errors: [] },
      { name: 'step', errors: [] },
    ]);
  };

  const currentKind = Form.useWatch('kind', form) as ProjectAdvanceKind | undefined;
  const currentUnit = Form.useWatch('unit', form) as string | undefined;
  const isHourUnit = currentKind === '时长累计' && currentUnit === '小时';
  const minStepperValue = isHourUnit ? MIN_HOUR_STEPPER_VALUE : MIN_STEPPER_VALUE;
  const maxStepperValue = getMaxStepperValue(currentKind, currentUnit);
  const totalDec = currentKind === '时长累计' ? (currentUnit === '小时' ? 1 : 60) : 1;
  const stepDec = isHourUnit ? 0.5 : 1;
  const currentTotal = Form.useWatch('total', form) as number | undefined;
  const currentStep = Form.useWatch('step', form) as number | undefined;

  const isFormHourUnit = () => (
    form.getFieldValue('kind') === '时长累计' && form.getFieldValue('unit') === '小时'
  );

  const parseDraftNumber = (raw: string, allowDecimal: boolean): number => {
    const trimmed = raw.trim();
    if (!trimmed) return Number.NaN;
    if (allowDecimal) {
      if (!STRICT_DECIMAL_PATTERN.test(trimmed)) return Number.NaN;
      const parsed = Number(trimmed);
      return Number.isFinite(parsed) ? parsed : Number.NaN;
    }
    if (!STRICT_INTEGER_PATTERN.test(trimmed)) return Number.NaN;
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) && Number.isInteger(parsed) ? parsed : Number.NaN;
  };

  const validateNumericValue = (
    fieldLabel: string,
    value: unknown,
    min: number,
    max: number,
    allowDecimal: boolean,
  ): string | null => {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      return `请输入${fieldLabel}`;
    }
    if (!allowDecimal && !Number.isInteger(value)) {
      return '请输入有效的整数';
    }
    if (value < min) {
      return `${fieldLabel}不能小于 ${min}`;
    }
    if (value > max) {
      return `${fieldLabel}不能超过 ${max}`;
    }
    return null;
  };

  const validateNumberField = (name: NumberFieldName) => async (_: unknown, value: unknown) => {
    const allowDecimal = isFormHourUnit();
    const kind = form.getFieldValue('kind') as ProjectAdvanceKind | undefined;
    const unit = form.getFieldValue('unit') as string | undefined;
    const min = allowDecimal ? MIN_HOUR_STEPPER_VALUE : MIN_STEPPER_VALUE;
    const max = getMaxStepperValue(kind, unit);
    const fieldLabel = name === 'total' ? '目标总量' : '单步步长';
    const rawDraft = numberDraftsRef.current[name];

    if (rawDraft !== undefined) {
      const trimmed = rawDraft.trim();
      if (!trimmed) {
        throw new Error(`请输入${fieldLabel}`);
      }
      const parsed = parseDraftNumber(rawDraft, allowDecimal);
      if (!Number.isFinite(parsed)) {
        throw new Error(allowDecimal ? '请输入有效的数字' : '请输入有效的整数');
      }
      if (parsed < min) {
        throw new Error(`${fieldLabel}不能小于 ${min}`);
      }
      if (parsed > max) {
        throw new Error(`${fieldLabel}不能超过 ${max}`);
      }
      return;
    }

    const valueError = validateNumericValue(fieldLabel, value, min, max, allowDecimal);
    if (valueError) {
      throw new Error(valueError);
    }
  };

  const commitNumberDraft = (name: NumberFieldName, min: number, max: number): number | undefined => {
    const allowDecimal = isFormHourUnit();
    const rawDraft = numberDraftsRef.current[name];
    const currentVal = form.getFieldValue(name) as number | undefined;
    const fieldLabel = name === 'total' ? '目标总量' : '单步步长';

    if (rawDraft !== undefined) {
      const trimmed = rawDraft.trim();
      if (!trimmed) {
        form.setFields([{ name, errors: [`请输入${fieldLabel}`] }]);
        return undefined;
      }
      const parsed = parseDraftNumber(rawDraft, allowDecimal);
      if (!Number.isFinite(parsed)) {
        form.setFields([{ name, errors: [allowDecimal ? '请输入有效的数字' : '请输入有效的整数'] }]);
        return undefined;
      }
      if (parsed < min) {
        form.setFields([{ name, errors: [`${fieldLabel}不能小于 ${min}`] }]);
        return undefined;
      }
      if (parsed > max) {
        form.setFields([{ name, errors: [`${fieldLabel}不能超过 ${max}`] }]);
        return undefined;
      }
      const committed = clampNumber(parsed, min, max, allowDecimal);
      updateNumberDrafts((prev) => {
        if (!(name in prev)) return prev;
        const next = { ...prev };
        delete next[name];
        return next;
      });
      form.setFieldValue(name, committed);
      form.setFields([{ name, errors: [] }]);
      return committed;
    }

    const valueError = validateNumericValue(fieldLabel, currentVal, min, max, allowDecimal);
    if (valueError) {
      form.setFields([{ name, errors: [valueError] }]);
      return undefined;
    }

    const committed = clampNumber(currentVal as number, min, max, allowDecimal);
    form.setFieldValue(name, committed);
    return committed;
  };

  const handleStepDelta = (name: NumberFieldName, delta: number, min: number, max: number) => {
    const allowDecimal = isFormHourUnit();
    const rawDraft = numberDraftsRef.current[name];
    const baseFromDraft = rawDraft !== undefined ? parseDraftNumber(rawDraft, allowDecimal) : Number.NaN;
    const rawCurrent = form.getFieldValue(name) as number | undefined;
    const base = Number.isFinite(baseFromDraft)
      ? baseFromDraft
      : (typeof rawCurrent === 'number' && Number.isFinite(rawCurrent) ? rawCurrent : min);
    const next = clampNumber(base + delta, min, max, allowDecimal);
    if (next !== rawCurrent || rawDraft !== undefined) {
      formDirtyRef.current = true;
    }
    updateNumberDrafts((prev) => {
      if (!(name in prev)) return prev;
      const copy = { ...prev };
      delete copy[name];
      return copy;
    });
    form.setFieldValue(name, next);
    form.setFields([{ name, errors: [] }]);
  };

  const handleDraftChange = (name: NumberFieldName, nextDraft: string) => {
    formDirtyRef.current = true;
    updateNumberDrafts((prev) => ({ ...prev, [name]: nextDraft }));
  };

  const promptTimeSpentConversion = (opts: {
    title: string;
    content: string;
    keepLabel: string;
    resetLabel: string;
  }): Promise<'keep' | 'reset' | 'cancel'> =>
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
        title: opts.title,
        content: opts.content,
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
              {opts.resetLabel}
            </DSButton>
            <DSButton mode="primary" intent="themed" onClick={() => finish('keep')}>
              {opts.keepLabel}
            </DSButton>
          </div>
        ),
      });
    });

  const handleSave = async () => {
    if (!open || savingRef.current || deletingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    let succeeded = false;
    try {
      const formHourUnit = isFormHourUnit();
      const formKind = form.getFieldValue('kind') as ProjectAdvanceKind | undefined;
      const formUnit = form.getFieldValue('unit') as string | undefined;
      const formMin = formHourUnit ? MIN_HOUR_STEPPER_VALUE : MIN_STEPPER_VALUE;
      const formMax = getMaxStepperValue(formKind, formUnit);
      commitNumberDraft('total', formMin, formMax);
      commitNumberDraft('step', formMin, formMax);
      const values = (await form.validateFields()) as QuickFormValues;
      const trimmedTitle = values.title.trim();
      const endDate = values.endDate ? values.endDate.format('YYYY-MM-DD') : undefined;
      const saveHourUnit = values.kind === '时长累计' && normalizeTimeUnit(values.unit) === '小时';
      const saveMin = saveHourUnit ? MIN_HOUR_STEPPER_VALUE : MIN_STEPPER_VALUE;
      const saveMax = getMaxStepperValue(values.kind, values.unit);
      const clampedTotal = clampNumber(values.total, saveMin, saveMax, saveHourUnit);
      const clampedStep = clampNumber(values.step, saveMin, clampedTotal, saveHourUnit);
      const nextKind: ProjectKind = endDate ? 'stage' : 'continuous';
      const targetTask = task ?? snapshotTask;

      if (targetTask) {
        const prevUnitType = isProjectTask(targetTask) ? getUnitTypeForTask(targetTask) : null;
        const nextUnitType =
          values.kind === '时长累计'
            ? 'minute'
            : values.kind === '天数坚持'
              ? 'day'
              : 'count';
        const knownMinutes = Math.round(targetTask.timeSpent || 0);
        let shouldResetTimeSpent = false;

        if (prevUnitType !== 'minute' && nextUnitType === 'minute' && knownMinutes > 0) {
          const choice = await promptTimeSpentConversion({
            title: '如何处理已有专注时长？',
            content: `该项目已有 ${knownMinutes} 分钟历史专注记录。转为时长累计后，是否将这些历史时长计入项目进度？`,
            keepLabel: `保留历史专注时长（${knownMinutes} 分钟）`,
            resetLabel: '清零重新计算时长',
          });
          if (choice === 'cancel') {
            return;
          }
          shouldResetTimeSpent = choice === 'reset';
        } else if (prevUnitType === 'minute' && nextUnitType !== 'minute' && knownMinutes > 0) {
          const choice = await promptTimeSpentConversion({
            title: '如何处理已投入时长？',
            content: `该项目已有 ${knownMinutes} 分钟专注时长。切换推进方式后，是否保留该项目的已投入时长记录？`,
            keepLabel: `保留已投入时长（${knownMinutes} 分钟）`,
            resetLabel: '清零已投入时长',
          });
          if (choice === 'cancel') {
            return;
          }
          shouldResetTimeSpent = choice === 'reset';
        }

        const result = await saveProjectTaskModeUpdate({
          taskId: targetTask.id,
          cleanupMismatchedProgressRecords: true,
          clearFocusLogTaskLinks: shouldResetTimeSpent,
          buildNextTask: (latestTask, context) => {
            const dbTask = latestTask!;
            const prevKind = kindFromTask(dbTask);
            const prevConfig = dbTask.progressConfig;
            const prevIsTime = prevConfig?.type === 'time' && prevConfig?.unit !== '天';
            const nextIsTime = values.kind === '时长累计';

            let nextCurrentCount: number | undefined;
            if (nextIsTime) {
              nextCurrentCount = undefined;
            } else if (prevIsTime) {
              nextCurrentCount = 0;
            } else if (prevKind === values.kind) {
              nextCurrentCount = prevConfig?.currentCount ?? 0;
            } else {
              nextCurrentCount = 0;
            }

            const config = kindToConfig(
              values.kind,
              values.unit?.trim() || '',
              clampedTotal,
              nextCurrentCount,
            );
            const nextProgressConfig: Task['progressConfig'] = {
              type: config.type,
              unit: config.unit,
              total: config.total,
              currentCount: config.type === 'time'
                ? Math.round((shouldResetTimeSpent ? 0 : dbTask.timeSpent) || 0)
                : (config.currentCount ?? 0),
              ...(prevKind === values.kind && prevConfig?.logs ? { logs: prevConfig.logs } : {}),
            };

            const candidateTask: Task = {
              ...dbTask,
              title: trimmedTitle,
              color: values.color,
              endDate: endDate || undefined,
              projectMeta: {
                ...(dbTask.projectMeta ?? { status: 'in_progress' }),
                kind: nextKind,
              },
              progressConfig: nextProgressConfig,
              ...(shouldResetTimeSpent ? { timeSpent: 0 } : {}),
              updatedAt: context.nowIso,
            };
            return syncProjectTask(candidateTask, context.logicalToday, context.dayStartHour).task;
          },
        });

        if (result.notFound) {
          message.error('该项目已被删除');
          onClose();
          return;
        }
        succeeded = true;
        formDirtyRef.current = false;
        initialFormSnapshotRef.current = null;
        onSaved(clampedStep, result.task?.id);
      } else {
        const result = await saveProjectTaskModeUpdate({
          taskId: undefined,
          buildNextTask: (_latestTask, context) => {
            const config = kindToConfig(values.kind, values.unit?.trim() || '', clampedTotal, 0);
            const created: Task = {
              id: crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`,
              title: trimmedTitle,
              status: 'todo',
              dateMode: 'progress',
              startDate: context.logicalToday,
              endDate,
              projectMeta: { kind: nextKind, status: 'in_progress' },
              progressConfig: {
                type: config.type,
                total: config.total,
                unit: config.unit,
                currentCount: 0,
              },
              color: values.color,
              isDailyPlan: false,
              timeSpent: 0,
              createdAt: context.nowIso,
              updatedAt: context.nowIso,
            };
            return syncProjectTask(created, context.logicalToday, context.dayStartHour).task;
          },
        });
        succeeded = true;
        formDirtyRef.current = false;
        initialFormSnapshotRef.current = null;
        onSaved(clampedStep, result.task?.id);
      }
    } catch (error) {
      if (!(error as { errorFields?: unknown })?.errorFields) {
        console.error('Project quick save failed:', error);
        message.error('保存项目失败，请重试');
      }
    } finally {
      if (!succeeded) {
        savingRef.current = false;
        setSaving(false);
      }
    }
  };

  const handleDelete = async () => {
    if (!open || !displayTask || deletingRef.current || savingRef.current) return;
    deletingRef.current = true;
    setDeleting(true);
    let succeeded = false;
    try {
      const result = await softDeleteTask(displayTask.id);
      succeeded = true;
      if (result.changed) {
        onDeleted?.(displayTask.id);
      } else {
        onClose();
      }
    } catch (error) {
      console.error('Project quick delete failed:', error);
      message.error('删除项目失败，请重试');
    } finally {
      if (!succeeded) {
        deletingRef.current = false;
        setDeleting(false);
      }
    }
  };

  useEffect(() => {
    if (!open) {
      discardConfirmRef.current?.destroy();
      discardConfirmRef.current = null;
      timeSpentConfirmRef.current?.destroy();
      timeSpentConfirmRef.current = null;
      formDirtyRef.current = false;
      initialFormSnapshotRef.current = null;
    }
  }, [open]);

  useEffect(() => () => {
    discardConfirmRef.current?.destroy();
    discardConfirmRef.current = null;
    timeSpentConfirmRef.current?.destroy();
    timeSpentConfirmRef.current = null;
  }, []);

  const hasUnsavedChanges = () => {
    if (!formDirtyRef.current) return false;
    const initialSnapshot = initialFormSnapshotRef.current;
    if (!initialSnapshot) return true;
    const currentSnapshot = serializeQuickFormSnapshot(
      form.getFieldsValue(true) as Partial<QuickFormValues>,
      numberDraftsRef.current,
    );
    return currentSnapshot !== initialSnapshot;
  };

  const confirmBeforeClose = () => {
    if (savingRef.current || deletingRef.current || timeSpentConfirmRef.current) return false;
    // AntD 6 中 form.setFieldsValue 初始化会标记 fieldsTouched，
    // 因此不能依赖 form.isFieldsTouched()，改用显式修改标记与初始快照比对。
    if (!hasUnsavedChanges()) return true;
    if (!discardConfirmRef.current) {
      discardConfirmRef.current = modal.confirm({
        title: '尚未保存修改，是否直接关闭？',
        content: '关闭后将丢失当前未保存的项目内容。',
        okText: '直接关闭',
        cancelText: '继续编辑',
        okType: 'danger',
        onOk: () => {
          discardConfirmRef.current = null;
          formDirtyRef.current = false;
          initialFormSnapshotRef.current = null;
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
      className="pc-quick-modal"
      title={editing ? '编辑项目' : '新建项目'}
      open={open}
      onBeforeClose={confirmBeforeClose}
      onClose={onClose}
      closeDisabled={saving || deleting}
      kind="form"
      size="compact"
      width={480}
      fixedFooter
      closeLabel={editing ? '关闭编辑项目' : '关闭新建项目'}
      destroyOnHidden
      footer={(
        <div className="pc-dlg-foot">
          {editing ? (
            <DSButton
              mode="outlined"
              intent="danger"
              className="pc-dlg-del-btn"
              loading={deleting}
              disabled={saving || deleting}
              onClick={() => void handleDelete()}
            >
              删除
            </DSButton>
          ) : null}
          <div className="pc-dlg-foot__right">
            <DSButton mode="outlined" intent="solid" disabled={saving || deleting} onClick={handleRequestClose}>取消</DSButton>
            <DSButton
              loading={saving}
              disabled={saving || deleting}
              onClick={() => void handleSave()}
            >
              保存
            </DSButton>
          </div>
        </div>
      )}
    >
      <Form form={form} layout="vertical" disabled={saving || deleting} className="paper-form-stack pc-dlg-fields" onValuesChange={() => { formDirtyRef.current = true; }}>
        <Form.Item name="title" label="名称" rules={[{ required: true, whitespace: true, message: '请输入名称' }]}>
          <DSInput disabled={saving || deleting} placeholder="例如：英语六级冲刺计划" maxLength={60} onPressEnter={() => void handleSave()} />
        </Form.Item>

        <div className="pc-dlg-grid">
          <Form.Item name="kind" label="推进方式">
            <Select
              classNames={{ popup: { root: paperFloatingPanelClassNames.select } }}
              onChange={(value) => handleKindChange(value as ProjectAdvanceKind)}
              options={PROJECT_ADVANCE_KINDS.map((kind) => ({ value: kind, label: kind }))}
            />
          </Form.Item>
          <Form.Item
            name="unit"
            label="单位"
            rules={[
              { required: true, whitespace: true, message: '请输入单位' },
              {
                validator: async (_, value: string | undefined) => {
                  if (form.getFieldValue('kind') === '计数推进' && value?.trim() === '天') {
                    throw new Error('计数推进不能使用「天」作为单位，请将推进方式切换为「天数坚持」');
                  }
                },
              },
            ]}
          >
            {currentKind === '时长累计' ? (
              <Select
                classNames={{ popup: { root: paperFloatingPanelClassNames.select } }}
                onChange={(value) => handleTimeUnitChange(value as ProjectTimeUnit)}
                options={PROJECT_TIME_UNITS.map((unit) => ({ value: unit, label: unit }))}
              />
            ) : (
              <DSInput
                placeholder="套 / 页 / 题 / 章"
                maxLength={8}
                disabled={saving || deleting || currentKind === '天数坚持'}
                onPressEnter={() => void handleSave()}
              />
            )}
          </Form.Item>
        </div>

        <div className="pc-dlg-grid">
          <Form.Item
            name="total"
            label="目标总量"
            rules={[
              { required: true, message: '请输入目标总量' },
              { validator: validateNumberField('total') },
            ]}
          >
            {/* 原型弹窗步进器（原型行 24933-24947）：时长累计总量步进 ±60（小时 ±1），其余 ±1。 */}
            <QuickEditStepper
              name="total"
              value={currentTotal}
              draft={numberDrafts.total}
              min={minStepperValue}
              max={maxStepperValue}
              delta={totalDec}
              allowDecimal={isHourUnit}
              disabled={saving || deleting}
              ariaLabel="目标总量"
              onStepDelta={handleStepDelta}
              onDraftChange={handleDraftChange}
              onCommit={commitNumberDraft}
            />
          </Form.Item>
          <Form.Item
            name="step"
            label="单步步长"
            rules={[
              { required: true, message: '请输入单步步长' },
              { validator: validateNumberField('step') },
            ]}
          >
            <QuickEditStepper
              name="step"
              value={currentStep}
              draft={numberDrafts.step}
              min={minStepperValue}
              max={maxStepperValue}
              delta={stepDec}
              allowDecimal={isHourUnit}
              disabled={saving || deleting}
              ariaLabel="单步步长"
              onStepDelta={handleStepDelta}
              onDraftChange={handleDraftChange}
              onCommit={commitNumberDraft}
            />
          </Form.Item>
        </div>

        <div className="pc-dlg-grid">
          <Form.Item
            name="endDate"
            label="截止日期"
            rules={[
              {
                validator(_, endValue: Dayjs | null | undefined) {
                  if (!endValue || !effectiveStartDate) {
                    return Promise.resolve();
                  }
                  const startDay = dayjs(effectiveStartDate).startOf('day');
                  if (!startDay.isValid() || !endValue.isBefore(startDay, 'day')) {
                    return Promise.resolve();
                  }
                  return Promise.reject(new Error('截止日期不能早于开始日期'));
                },
              },
            ]}
          >
            <DatePicker
              style={{ width: '100%' }}
              allowClear
              showToday={false}
              locale={zhCN.DatePicker}
              disabledDate={(current) => {
                if (!effectiveStartDate) return false;
                const startDay = dayjs(effectiveStartDate).startOf('day');
                return startDay.isValid() && current.isBefore(startDay, 'day');
              }}
              classNames={{ popup: { root: paperFloatingPanelClassNames.datePicker } }}
              placeholder="选择日期"
            />
          </Form.Item>
          <Form.Item label="标识色">
            <Form.Item name="color" noStyle>
              <PcColorSwatchField options={PROJECT_SWATCH_COLORS} ariaLabel="标识色" disabled={saving || deleting} />
            </Form.Item>
          </Form.Item>
        </div>
      </Form>
    </PaperModal>
  );
};

export default ProjectQuickEditModal;
