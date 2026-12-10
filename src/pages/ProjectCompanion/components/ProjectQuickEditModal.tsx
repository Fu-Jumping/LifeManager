import React, { useEffect, useMemo, useState } from 'react';
import { DatePicker, Form, Select } from 'antd';
import dayjs, { type Dayjs } from 'dayjs';
import { DSButton, DSInput, FigmaIcon } from '../../../components/design-system';
import { syncProjectTask } from '../../../services/projectRules';
import { saveTask, softDeleteTask } from '../../../commands/tasks';
import type { Task } from '../../../types';
import { PaperModal } from '../../../components/paper';
import {
  PROJECT_ADVANCE_KINDS,
  PROJECT_SWATCH_COLORS,
  kindDefaults,
  kindFromTask,
  kindToConfig,
  type ProjectAdvanceKind,
} from './pcProjectQuickModel';

interface ProjectQuickEditModalProps {
  open: boolean;
  task?: Task | null;
  onClose: () => void;
  /** 保存成功回调：step 为单步步长（组件态，不落库），供行内步进器沿用。 */
  onSaved: (step: number) => void;
  onDeleted?: () => void;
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

/**
 * 原型「新建 / 编辑项目」紧凑弹窗（原型 #new-project-dialog，原型行 24901-25044）。
 * 字段：名称 / 推进方式 / 单位 / 目标总量 / 单步步长 / 截止日期 / 标识色 5 色；底部 取消 / 保存（编辑态含删除）。
 * 落库映射（不新增持久化字段）：推进方式 → progressConfig.type/unit（天数坚持 = count + unit「天」）；
 * 编辑只合并项目字段，任务其余字段（描述、状态等）原样保留，完整编辑仍走详情弹窗内的 TaskEditModal。
 */
const ProjectQuickEditModal: React.FC<ProjectQuickEditModalProps> = ({
  open,
  task,
  onClose,
  onSaved,
  onDeleted,
}) => {
  const [form] = Form.useForm();
  const [saving, setSaving] = useState(false);
  const editing = Boolean(task && open);

  useEffect(() => {
    if (!open) return;
    if (task) {
      const config = task.progressConfig;
      form.setFieldsValue({
        title: task.title,
        kind: kindFromTask(task),
        unit: config?.unit || '套',
        total: config?.total || 10,
        step: config?.unit === '分钟' ? 30 : 1,
        endDate: task.endDate ? dayjs(task.endDate) : undefined,
        color: task.color || PROJECT_SWATCH_COLORS[0].color,
      });
    } else {
      // 原型联动默认（原型行 33992-34000）：计数 → 套/1/10。
      form.setFieldsValue({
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
    form.setFieldsValue({ kind, ...kindDefaults(kind) });
  };

  const currentKind = Form.useWatch('kind', form) as ProjectAdvanceKind | undefined;
  const totalDec = currentKind === '时长累计' ? 60 : 1;
  const currentTotal = Form.useWatch('total', form) as number | undefined;
  const currentStep = Form.useWatch('step', form) as number | undefined;
  const currentColor = Form.useWatch('color', form) as string | undefined;

  const setField = (name: string, value: number) => form.setFieldValue(name, value);

  const stepButtons = useMemo(() => {
    const Stepper = ({ name, value, min = 1, max = 99999, delta = 1, ariaLabel }: {
      name: string; value?: number; min?: number; max?: number; delta?: number; ariaLabel: string;
    }) => (
      <div className="pc-stepper pc-dlg-stepper">
        <button
          type="button"
          className="pc-stepper__btn"
          aria-label={`减少${ariaLabel}`}
          onClick={() => setField(name, Math.max(min, (value || min) - delta))}
        >
          <FigmaIcon name="minus" size={12} aria-hidden />
        </button>
        <input
          type="number"
          className="pc-stepper__input"
          min={min}
          max={max}
          value={value ?? min}
          aria-label={ariaLabel}
          onChange={(event) => {
            const parsed = Number.parseInt(event.target.value, 10);
            form.setFieldValue(name, Number.isNaN(parsed) ? min : Math.min(max, Math.max(min, parsed)));
          }}
        />
        <button
          type="button"
          className="pc-stepper__btn"
          aria-label={`增加${ariaLabel}`}
          onClick={() => setField(name, Math.min(max, (value || min) + delta))}
        >
          <FigmaIcon name="plus" size={12} aria-hidden />
        </button>
      </div>
    );
    Stepper.displayName = 'QuickEditStepper';
    return Stepper;
  }, [form]);

  const Stepper = stepButtons;

  const handleSave = async () => {
    try {
      setSaving(true);
      const values = (await form.validateFields()) as QuickFormValues;
      const endDate = values.endDate ? values.endDate.format('YYYY-MM-DD') : undefined;
      const nowIso = new Date().toISOString();

      if (task) {
        const dbTask = task;
        const config = kindToConfig(values.kind, values.unit?.trim() || '', values.total, dbTask.progressConfig?.currentCount);
        const merged: Task = {
          ...dbTask,
          title: values.title,
          color: values.color,
          endDate: endDate || undefined,
          progressConfig: {
            ...(dbTask.progressConfig || { currentCount: 0 }),
            type: config.type,
            unit: config.unit,
            total: config.total,
          },
          updatedAt: nowIso,
        };
        await saveTask(syncProjectTask(merged, dayjs().format('YYYY-MM-DD')).task);
      } else {
        const config = kindToConfig(values.kind, values.unit?.trim() || '', values.total, 0);
        const created: Task = {
          id: crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`,
          title: values.title,
          status: 'todo',
          dateMode: 'progress',
          startDate: dayjs().format('YYYY-MM-DD'),
          endDate,
          projectMeta: { kind: 'stage', status: 'in_progress' },
          progressConfig: { type: config.type, total: config.total, unit: config.unit, currentCount: 0 },
          color: values.color,
          isDailyPlan: false,
          timeSpent: 0,
          createdAt: nowIso,
          updatedAt: nowIso,
        };
        await saveTask(syncProjectTask(created, dayjs().format('YYYY-MM-DD')).task);
      }
      onSaved(values.step);
    } catch (error) {
      if (!(error as { errorFields?: unknown })?.errorFields) {
        console.error('Project quick save failed:', error);
      }
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!task) return;
    await softDeleteTask(task.id);
    onDeleted?.();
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
            <DSInput placeholder="套 / 分钟 / 天" maxLength={8} disabled={currentKind === '天数坚持'} />
          </Form.Item>
        </div>

        <div className="pc-dlg-grid">
          <Form.Item name="total" label="目标总量" rules={[{ required: true, message: '请输入目标总量' }]}>
            {/* 原型弹窗步进器（原型行 24933-24947）：时长累计总量步进 ±60，其余 ±1。 */}
            <Stepper name="total" value={currentTotal} delta={totalDec} ariaLabel="目标总量" />
          </Form.Item>
          <Form.Item name="step" label="单步步长" rules={[{ required: true, message: '请输入单步步长' }]}>
            <Stepper name="step" value={currentStep} ariaLabel="单步步长" />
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
