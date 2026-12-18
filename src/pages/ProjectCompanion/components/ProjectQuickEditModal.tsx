import React, { useEffect, useRef, useState } from 'react';
import { DatePicker, Form, Select } from 'antd';
import dayjs, { type Dayjs } from 'dayjs';
import { DSButton, DSInput, FigmaIcon } from '../../../components/design-system';
import { syncProjectTask } from '../../../services/projectRules';
import { saveTask, softDeleteTask } from '../../../commands/tasks';
import { taskRepository } from '../../../repositories/taskRepository';
import { formatLogicalDate } from '../../../utils/logicalDate';
import type { ProjectKind, Task } from '../../../types';
import { PaperModal } from '../../../components/paper';
import {
  PROJECT_ADVANCE_KINDS,
  PROJECT_SWATCH_COLORS,
  PROJECT_TIME_UNITS,
  kindDefaults,
  kindFromTask,
  kindToConfig,
  normalizeTimeUnit,
  type ProjectAdvanceKind,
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

const MIN_STEPPER_VALUE = 1;
const MAX_STEPPER_VALUE = 99999;

const clampNumber = (value: number, min: number, max: number) => (
  Math.min(max, Math.max(min, Math.round(value)))
);

interface QuickEditStepperProps {
  name: NumberFieldName;
  value?: number;
  draft?: string;
  min?: number;
  max?: number;
  delta?: number;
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
  max = MAX_STEPPER_VALUE,
  delta = 1,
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
      onClick={() => onStepDelta(name, -delta, min, max)}
    >
      <FigmaIcon name="minus" size={12} aria-hidden />
    </button>
    <input
      type="number"
      className="pc-stepper__input"
      min={min}
      max={max}
      value={draft ?? (value !== undefined && value !== null ? String(value) : '')}
      aria-label={ariaLabel}
      onChange={(event) => onDraftChange(name, event.target.value)}
      onBlur={() => onCommit(name, min, max)}
      onKeyDown={(event) => {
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
  const [form] = Form.useForm();
  const [saving, setSaving] = useState(false);
  const [snapshotTask, setSnapshotTask] = useState<Task | null>(task ?? null);
  const [numberDrafts, setNumberDrafts] = useState<Partial<Record<NumberFieldName, string>>>({});
  const initialStepRef = useRef(initialStep);
  initialStepRef.current = initialStep;

  // 关闭动画期间维持上次打开时的 task，防止标题与删除按钮闪变。
  const displayTask = open ? (task ?? null) : snapshotTask;
  const editing = Boolean(displayTask);

  useEffect(() => {
    if (!open) return;
    setSnapshotTask(task ?? null);
    form.resetFields();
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
      form.setFieldsValue({
        title: task.title,
        kind,
        unit,
        total: config?.total || 10,
        step: initialStepRef.current ?? fallbackStep,
        endDate: task.endDate ? dayjs(task.endDate) : undefined,
        color: task.color || PROJECT_SWATCH_COLORS[0].color,
      });
    } else {
      // 原型联动默认（原型行 33992-34000）：计数 → 套/1/10；先重置表单再显式清空标题等字段。
      form.setFieldsValue({
        title: '',
        kind: '计数推进',
        unit: '套',
        total: 10,
        step: 1,
        endDate: undefined,
        color: PROJECT_SWATCH_COLORS[0].color,
      });
    }
  }, [form, open, task]);

  // 推进方式联动默认（原型行 33992-34000）。覆盖 Form.Item 注入 onChange 时需自行写回 kind 值。
  const handleKindChange = (kind: ProjectAdvanceKind) => {
    setNumberDrafts({});
    form.setFieldsValue({ kind, ...kindDefaults(kind) });
  };

  const currentKind = Form.useWatch('kind', form) as ProjectAdvanceKind | undefined;
  const currentUnit = Form.useWatch('unit', form) as string | undefined;
  const totalDec = currentKind === '时长累计' ? (currentUnit === '小时' ? 1 : 60) : 1;
  const currentTotal = Form.useWatch('total', form) as number | undefined;
  const currentStep = Form.useWatch('step', form) as number | undefined;
  const currentColor = Form.useWatch('color', form) as string | undefined;

  const commitNumberDraft = (name: NumberFieldName, min: number, max: number): number => {
    const rawDraft = numberDrafts[name];
    const currentVal = form.getFieldValue(name) as number | undefined;
    let committed: number;
    if (rawDraft !== undefined) {
      const parsed = Number.parseInt(rawDraft, 10);
      committed = Number.isNaN(parsed) ? min : clampNumber(parsed, min, max);
      setNumberDrafts((prev) => {
        if (!(name in prev)) return prev;
        const next = { ...prev };
        delete next[name];
        return next;
      });
    } else {
      committed = typeof currentVal === 'number' && Number.isFinite(currentVal)
        ? clampNumber(currentVal, min, max)
        : min;
    }
    form.setFieldValue(name, committed);
    return committed;
  };

  const handleStepDelta = (name: NumberFieldName, delta: number, min: number, max: number) => {
    const rawDraft = numberDrafts[name];
    const baseFromDraft = rawDraft !== undefined ? Number.parseInt(rawDraft, 10) : Number.NaN;
    const rawCurrent = form.getFieldValue(name) as number | undefined;
    const base = !Number.isNaN(baseFromDraft)
      ? baseFromDraft
      : (typeof rawCurrent === 'number' && Number.isFinite(rawCurrent) ? rawCurrent : min);
    const next = clampNumber(base + delta, min, max);
    setNumberDrafts((prev) => {
      if (!(name in prev)) return prev;
      const copy = { ...prev };
      delete copy[name];
      return copy;
    });
    form.setFieldValue(name, next);
  };

  const handleDraftChange = (name: NumberFieldName, nextDraft: string) => {
    setNumberDrafts((prev) => ({ ...prev, [name]: nextDraft }));
  };

  const handleSave = async () => {
    try {
      setSaving(true);
      commitNumberDraft('total', MIN_STEPPER_VALUE, MAX_STEPPER_VALUE);
      commitNumberDraft('step', MIN_STEPPER_VALUE, MAX_STEPPER_VALUE);
      const values = (await form.validateFields()) as QuickFormValues;
      const endDate = values.endDate ? values.endDate.format('YYYY-MM-DD') : undefined;
      const nowIso = new Date().toISOString();
      const logicalToday = formatLogicalDate(nowIso, dayStartHour);
      const clampedTotal = clampNumber(values.total, MIN_STEPPER_VALUE, MAX_STEPPER_VALUE);
      const clampedStep = clampNumber(values.step, MIN_STEPPER_VALUE, clampedTotal);
      const nextKind: ProjectKind = endDate ? 'stage' : 'continuous';

      if (task) {
        const latestTask = await taskRepository.findById(task.id).catch(() => undefined);
        const dbTask = latestTask && !latestTask.deletedAt ? latestTask : task;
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

        const config = kindToConfig(values.kind, values.unit?.trim() || '', clampedTotal, nextCurrentCount);
        const nextProgressConfig: Task['progressConfig'] = {
          type: config.type,
          unit: config.unit,
          total: config.total,
          ...(config.type === 'count' ? { currentCount: config.currentCount ?? 0 } : {}),
          ...(prevConfig?.logs ? { logs: prevConfig.logs } : {}),
        };

        const merged: Task = {
          ...dbTask,
          title: values.title,
          color: values.color,
          endDate: endDate || undefined,
          projectMeta: {
            ...(dbTask.projectMeta ?? { status: 'in_progress' }),
            kind: nextKind,
          },
          progressConfig: nextProgressConfig,
          updatedAt: nowIso,
        };
        const synced = syncProjectTask(merged, logicalToday).task;
        await saveTask(synced);
        onSaved(clampedStep, synced.id);
      } else {
        const config = kindToConfig(values.kind, values.unit?.trim() || '', clampedTotal, 0);
        const created: Task = {
          id: crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`,
          title: values.title,
          status: 'todo',
          dateMode: 'progress',
          startDate: logicalToday,
          endDate,
          projectMeta: { kind: nextKind, status: 'in_progress' },
          progressConfig: {
            type: config.type,
            total: config.total,
            unit: config.unit,
            ...(config.type === 'count' ? { currentCount: 0 } : {}),
          },
          color: values.color,
          isDailyPlan: false,
          timeSpent: 0,
          createdAt: nowIso,
          updatedAt: nowIso,
        };
        const synced = syncProjectTask(created, logicalToday).task;
        await saveTask(synced);
        onSaved(clampedStep, synced.id);
      }
    } catch (error) {
      if (!(error as { errorFields?: unknown })?.errorFields) {
        console.error('Project quick save failed:', error);
      }
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!displayTask) return;
    await softDeleteTask(displayTask.id);
    onDeleted?.(displayTask.id);
  };

  return (
    <PaperModal
      className="pc-quick-modal"
      title={editing ? '编辑项目' : '新建项目'}
      open={open}
      onClose={onClose}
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
              onClick={() => void handleDelete()}
            >
              删除
            </DSButton>
          ) : null}
          <div className="pc-dlg-foot__right">
            <DSButton mode="outlined" intent="solid" onClick={onClose}>取消</DSButton>
            <DSButton
              disabled={saving}
              onClick={() => void handleSave()}
            >
              保存
            </DSButton>
          </div>
        </div>
      )}
    >
      <Form form={form} layout="vertical" className="paper-form-stack pc-dlg-fields">
        <Form.Item name="title" label="名称" rules={[{ required: true, message: '请输入名称' }]}>
          <DSInput placeholder="例如：英语六级冲刺计划" maxLength={60} />
        </Form.Item>

        <div className="pc-dlg-grid">
          <Form.Item name="kind" label="推进方式">
            <Select
              onChange={(value) => handleKindChange(value as ProjectAdvanceKind)}
              options={PROJECT_ADVANCE_KINDS.map((kind) => ({ value: kind, label: kind }))}
            />
          </Form.Item>
          <Form.Item name="unit" label="单位" rules={[{ required: true, message: '请输入单位' }]}>
            {currentKind === '时长累计' ? (
              <Select
                options={PROJECT_TIME_UNITS.map((unit) => ({ value: unit, label: unit }))}
              />
            ) : (
              <DSInput placeholder="套 / 分钟 / 天" maxLength={8} disabled={currentKind === '天数坚持'} />
            )}
          </Form.Item>
        </div>

        <div className="pc-dlg-grid">
          <Form.Item name="total" label="目标总量" rules={[{ required: true, message: '请输入目标总量' }]}>
            {/* 原型弹窗步进器（原型行 24933-24947）：时长累计总量步进 ±60（小时 ±1），其余 ±1。 */}
            <QuickEditStepper
              name="total"
              value={currentTotal}
              draft={numberDrafts.total}
              delta={totalDec}
              ariaLabel="目标总量"
              onStepDelta={handleStepDelta}
              onDraftChange={handleDraftChange}
              onCommit={commitNumberDraft}
            />
          </Form.Item>
          <Form.Item name="step" label="单步步长" rules={[{ required: true, message: '请输入单步步长' }]}>
            <QuickEditStepper
              name="step"
              value={currentStep}
              draft={numberDrafts.step}
              ariaLabel="单步步长"
              onStepDelta={handleStepDelta}
              onDraftChange={handleDraftChange}
              onCommit={commitNumberDraft}
            />
          </Form.Item>
        </div>

        <div className="pc-dlg-grid">
          <Form.Item name="endDate" label="截止日期">
            <DatePicker style={{ width: '100%' }} allowClear placeholder="选择日期" />
          </Form.Item>
          <Form.Item label="标识色">
            <Form.Item name="color" noStyle>
              {/* 原型色板（原型行 24956-24962）：pc-dlg-swatch 方块 + aria-pressed 选中态。 */}
              <div className="pc-dlg-swatches" role="group" aria-label="标识色">
                {PROJECT_SWATCH_COLORS.map(({ color, name }) => (
                  <button
                    key={color}
                    type="button"
                    className="pc-dlg-swatch"
                    style={{ background: color }}
                    aria-pressed={currentColor === color}
                    aria-label={name}
                    title={name}
                    data-testid={`pc-color-swatch-${color.replace('#', '')}`}
                    onClick={() => form.setFieldValue('color', color)}
                  />
                ))}
              </div>
            </Form.Item>
          </Form.Item>
        </div>
      </Form>
    </PaperModal>
  );
};

export default ProjectQuickEditModal;
