import React, { useState, useEffect, useRef } from 'react';
import { Form, Select, DatePicker, message, Popconfirm } from 'antd';
import dayjs from 'dayjs';
import { v4 as uuidv4 } from 'uuid';
import { getDB } from '../services/db';
import { saveTask, softDeleteTask } from '../commands/tasks';
import type { Task } from '../types';
import { TASK_SCENES, TASK_QUADRANTS, TASK_STATUSES } from '../utils/constants';
import TaskDatePicker from './TaskDatePicker';
import MarkdownEditor from './MarkdownEditor';
import { applyManualProjectStatus, syncProjectTask } from '../services/projectRules';
import { useTheme } from '../context/ThemeContext';
import { getDefaultTaskColorForTheme } from '../shared/taskDefaults';
import { PaperModal } from './paper/Paper';
import { IconLabel } from './generated-icons/IconLabel';
import PcColorSwatchField from './PcDialogControls';
import { DSButton, DSInput, DSSegmented, DSTag, type DSTagColor } from './design-system';

const TAG_COLOR_MAP: Record<string, DSTagColor> = {
  green: 'green',
  success: 'green',
  '#10b981': 'green',
  red: 'red',
  error: 'red',
  '#ef4444': 'red',
  orange: 'yellow',
  gold: 'yellow',
  warning: 'yellow',
  '#f59e0b': 'yellow',
  blue: 'blue',
  cyan: 'blue',
  geekblue: 'blue',
  processing: 'blue',
  '#3b82f6': 'blue',
  purple: 'purple',
};

const toDSTagColor = (raw?: string): DSTagColor => (raw ? TAG_COLOR_MAP[raw] ?? 'grey' : 'grey');

const { Option } = Select;
const { RangePicker } = DatePicker;

interface TaskEditModalProps {
  visible: boolean;
  onCancel: () => void;
  onSuccess: () => void;
  task?: Task | null;
  initialDate?: string;
  initialStartTime?: string;
  initialEndTime?: string;
}

const resolveTimeRange = (
  startTime?: string,
  endTime?: string,
  estimatedTime?: number,
): [dayjs.Dayjs, dayjs.Dayjs] | undefined => {
  if (!startTime) return undefined;
  const parsedStart = dayjs(startTime, 'HH:mm');
  if (!parsedStart.isValid()) return undefined;
  if (endTime) {
    const parsedEnd = dayjs(endTime, 'HH:mm');
    if (parsedEnd.isValid()) {
      return [parsedStart, parsedEnd];
    }
  }
  const durationMinutes = Math.max(15, Math.round(estimatedTime || 60));
  const candidateEnd = parsedStart.add(durationMinutes, 'minute');
  const resolvedEnd = candidateEnd.isAfter(parsedStart, 'day')
    ? parsedStart.endOf('day')
    : candidateEnd;
  return [parsedStart, resolvedEnd];
};

const TaskEditModal: React.FC<TaskEditModalProps> = ({
  visible,
  onCancel,
  onSuccess,
  task,
  initialDate,
  initialStartTime,
  initialEndTime,
}) => {
  const [form] = Form.useForm();
  const [isSaving, setIsSaving] = useState(false);
  const [description, setDescription] = useState('');
  const [timeMode, setTimeMode] = useState<'all_day' | 'time'>('all_day');
  const { currentTheme } = useTheme();
  const hasUserChangedColorRef = useRef(false);
  const initializedKeyRef = useRef<string | null>(null);
  const currentThemeRef = useRef(currentTheme);
  currentThemeRef.current = currentTheme;
  const isRecurringOccurrence = Boolean(task?.occurrenceMeta?.source === 'resolved-recurring-occurrence');

  useEffect(() => {
    if (!visible) {
      hasUserChangedColorRef.current = false;
      initializedKeyRef.current = null;
      return;
    }

    const initKey = `${task?.id ?? 'new'}:${initialDate ?? ''}:${initialStartTime ?? ''}:${initialEndTime ?? ''}`;
    if (initializedKeyRef.current === initKey) {
      return;
    }
    initializedKeyRef.current = initKey;
    hasUserChangedColorRef.current = false;
    if (task) {
      form.resetFields();
      setDescription(task.description || '');
      const initialRange = resolveTimeRange(task.startTime, task.endTime, task.estimatedTime);
      const hasTime = Boolean(initialRange);
      setTimeMode(hasTime ? 'time' : 'all_day');
      form.setFieldsValue({
        ...task,
        timeRange: initialRange,
        dateConfig: {
          dateMode: task.dateMode || 'single',
          startDate: task.startDate || task.planDate,
          endDate: task.endDate,
          recurringRule: task.recurringRule,
          progressConfig: task.progressConfig,
          projectMeta: task.projectMeta,
        },
      });
    } else {
      form.resetFields();
      setDescription('');
      const initialRange = resolveTimeRange(initialStartTime, initialEndTime);
      setTimeMode(initialStartTime ? 'time' : 'all_day');
      form.setFieldsValue({
        color: getDefaultTaskColorForTheme(currentThemeRef.current),
        status: 'todo',
        quadrant: 'q2',
        scene: 'study',
        dateConfig: {
          dateMode: 'single',
          startDate: initialDate || dayjs().format('YYYY-MM-DD'),
        },
        timeRange: initialRange,
      });
    }
  }, [visible, task, initialDate, initialStartTime, initialEndTime, form]);

  useEffect(() => {
    if (visible && !task && !hasUserChangedColorRef.current) {
      form.setFieldValue('color', getDefaultTaskColorForTheme(currentTheme));
    }
  }, [currentTheme, form, task, visible]);

  const finalizeTaskForSave = (candidate: Task, dateConfig?: any): Task => {
    if (candidate.dateMode !== 'progress' || !candidate.progressConfig) {
      return {
        ...candidate,
        projectMeta: undefined,
      };
    }

    const status = dateConfig?.projectMeta?.status;
    const effectiveDate = (candidate.updatedAt || new Date().toISOString()).slice(0, 10);
    const withManualStatus =
      status && dateConfig?.projectStatusLocked
        ? applyManualProjectStatus(candidate, status, effectiveDate)
        : candidate;

    return syncProjectTask(withManualStatus, effectiveDate).task;
  };

  const handleOk = async () => {
    try {
      setIsSaving(true);
      const values = await form.validateFields();

      let startTime: string | undefined;
      let endTime: string | undefined;

      if (timeMode === 'time' && values.timeRange) {
        startTime = values.timeRange[0].format('HH:mm');
        endTime = values.timeRange[1].format('HH:mm');
      }

      const { timeRange, dateConfig, ...restValues } = values;

      const dateProps: Partial<Task> = {};
      if (dateConfig) {
        dateProps.dateMode = dateConfig.dateMode;
        dateProps.startDate = dateConfig.startDate;
        dateProps.endDate = dateConfig.endDate;
        dateProps.recurringRule = dateConfig.recurringRule;
        dateProps.projectMeta = dateConfig.projectMeta;

        if (dateConfig.dateMode === 'progress' && dateConfig.progressConfig) {
          dateProps.progressConfig = dateConfig.progressConfig;
        } else {
          dateProps.progressConfig = undefined;
          dateProps.projectMeta = undefined;
        }

        dateProps.planDate = dateConfig.startDate;
      }

      const taskData = {
        ...restValues,
        description,
        startTime,
        endTime,
        ...dateProps,
      };

      if (task) {
        const dbData = await getDB();
        const currentTask = dbData.tasks.find((item) => item.id === task.id) ?? task;
        const nextTask = finalizeTaskForSave(
          {
            ...currentTask,
            ...taskData,
            updatedAt: new Date().toISOString(),
          },
          dateConfig,
        );
        await saveTask(nextTask);
      } else {
        const newTask = finalizeTaskForSave(
          {
            id: uuidv4(),
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
            status: 'todo',
            isDailyPlan: false,
            timeSpent: 0,
            ...taskData,
          },
          dateConfig,
        );
        await saveTask(newTask);
      }
      message.success(task ? '任务更新成功' : '任务创建成功');
      onSuccess();
    } catch (error: any) {
      if (!error?.errorFields) {
        console.error('Operation failed:', error);
        message.error('操作失败，请重试');
      }
    } finally {
      setIsSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!task) return;

    try {
      setIsSaving(true);
      await softDeleteTask(task.id);
      message.success(isRecurringOccurrence ? '已跳过此次重复日程' : '任务已移至回收站');
      onSuccess();
    } catch (error) {
      console.error('Delete failed:', error);
      message.error('删除失败');
    } finally {
      setIsSaving(false);
    }
  };

  const PRESET_COLORS = [
    { color: '#64748b', name: '晨雾灰' },
    { color: '#faad14', name: '朝阳黄' },
    { color: '#10b981', name: '翠叶绿' },
    { color: '#0EA5E9', name: '晴空蓝' },
    { color: '#722ed1', name: '暮光紫' },
    { color: '#374151', name: '深土黑' },
    { color: '#f5222d', name: '玫瑰红' },
    { color: '#eb2f96', name: '蔷薇粉' },
    { color: '#13c2c2', name: '碧海青' },
    { color: '#fa8c16', name: '落日橙' },
  ];

  return (
    <>
      <Form form={form} component={false} />
      <PaperModal
        title={task ? '编辑任务' : '新建任务'}
        open={visible}
        onClose={onCancel}
        kind="form"
        size="wide"
        width={880}
        fixedFooter
        closeLabel="关闭任务编辑"
        dataTestId="task-edit-paper-modal"
        footer={[
          task && (
            <Popconfirm
              key="delete"
              title={isRecurringOccurrence ? '确定跳过此次重复日程吗？' : '确定要删除此任务吗？'}
              description={isRecurringOccurrence ? '仅跳过该日期的这一次日程，不影响重复规则和其他日期。' : '任务将被移至回收站，可在 7 天内恢复。'}
              onConfirm={handleDelete}
              okText={isRecurringOccurrence ? '跳过此次' : '删除'}
              cancelText="取消"
              okButtonProps={{ danger: true }}
            >
              <DSButton intent="danger" mode="secondary" icon="trash" className="task-edit-paper-form__delete">
                {isRecurringOccurrence ? '跳过此次' : '删除'}
              </DSButton>
            </Popconfirm>
          ),
          <DSButton key="cancel" intent="solid" mode="secondary" onClick={onCancel}>
            取消
          </DSButton>,
          <DSButton key="submit" intent="themed" mode="primary" loading={isSaving} onClick={handleOk} aria-label="保存任务" data-testid="task-edit-submit">
            确定
          </DSButton>,
        ].filter(Boolean)}
      >
        <Form
          form={form}
          layout="vertical"
          className="task-edit-paper-form"
          onValuesChange={(changedValues) => {
            if ('color' in changedValues) {
              hasUserChangedColorRef.current = true;
            }
          }}
        >
          <div className="task-edit-paper-form__grid">
            <section className="task-edit-paper-form__section task-edit-paper-form__main" aria-label="任务内容">
              <Form.Item
                name="title"
                label="任务名称"
                rules={[{ required: true, message: '请输入任务名称' }]}
              >
                <DSInput placeholder="请输入任务名称" />
              </Form.Item>

              <Form.Item label="任务描述" className="task-edit-paper-form__description">
                <MarkdownEditor
                  value={description}
                  onChange={(value) => setDescription(value || '')}
                  preview="edit"
                  height="auto"
                />
              </Form.Item>
            </section>

            <section className="task-edit-paper-form__section task-edit-paper-form__side" aria-label="任务属性">
              <div className="task-edit-paper-form__compact-row pc-dlg-grid">
                <Form.Item name="status" label="任务状态">
                  <Select>
                    {Object.entries(TASK_STATUSES).map(([key, { label, iconName }]) => (
                      <Option key={key} value={key}>
                        <span style={{ color: 'var(--lm-ds-label-primary, var(--lm-paper-text))' }}>
                          <IconLabel name={iconName} label={label} size={14} />
                        </span>
                      </Option>
                    ))}
                  </Select>
                </Form.Item>
                <Form.Item name="quadrant" label="四象限">
                  <Select>
                    {Object.entries(TASK_QUADRANTS).map(([key, { label, iconName, color }]) => (
                      <Option key={key} value={key}>
                        <DSTag color={toDSTagColor(color)}>
                          <IconLabel name={iconName} label={label} size={14} />
                        </DSTag>
                      </Option>
                    ))}
                  </Select>
                </Form.Item>
              </div>

              <div className="task-edit-paper-form__compact-row pc-dlg-grid">
                <Form.Item name="scene" label="场景">
                  <Select allowClear>
                    {Object.entries(TASK_SCENES).map(([key, { label, iconName, color }]) => (
                      <Option key={key} value={key}>
                        <DSTag color={toDSTagColor(color)}>
                          <IconLabel name={iconName} label={label} size={14} />
                        </DSTag>
                      </Option>
                    ))}
                  </Select>
                </Form.Item>
                <Form.Item name="color" label="颜色">
                  <PcColorSwatchField options={PRESET_COLORS} ariaLabel="任务颜色标记" />
                </Form.Item>
              </div>

              <Form.Item name="dateConfig" label="日期设置" className="task-edit-paper-form__date">
                <TaskDatePicker />
              </Form.Item>

              <Form.Item label="时间安排" className="task-edit-paper-form__time">
                <DSSegmented
                  options={[
                    { value: 'all_day', label: '全天任务' },
                    { value: 'time', label: '指定时间' },
                  ]}
                  value={timeMode}
                  onChange={(value) => setTimeMode(value)}
                  aria-label="时间安排"
                  className="task-edit-paper-form__time-mode"
                  data-testid="task-edit-time-mode-switch"
                />

                {timeMode === 'time' && (
                  <Form.Item name="timeRange" rules={[{ required: true, message: '请选择起止时间' }]}>
                    <RangePicker picker="time" format="HH:mm" />
                  </Form.Item>
                )}
              </Form.Item>
            </section>
          </div>
        </Form>
      </PaperModal>
    </>
  );
};

export default TaskEditModal;
