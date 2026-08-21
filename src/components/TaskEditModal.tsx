import React, { useState, useEffect } from 'react';
import { Form, Input, Select, DatePicker, message, Button, Popconfirm, Tag } from 'antd';
import { DeleteOutlined } from '@ant-design/icons';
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
import GreenhouseSegmentedControl from './GreenhouseSegmentedControl';
import { GreenhouseModal, greenhouseModalFloatingPanelClassNames } from './greenhouse-modal';
import { IconLabel } from './generated-icons/IconLabel';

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

  useEffect(() => {
    if (visible) {
      if (task) {
        setDescription(task.description || '');
        const hasTime = !!(task.startTime && task.endTime);
        setTimeMode(hasTime ? 'time' : 'all_day');
        form.setFieldsValue({
          ...task,
          timeRange: hasTime
            ? [dayjs(task.startTime, 'HH:mm'), dayjs(task.endTime, 'HH:mm')]
            : undefined,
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
        setTimeMode(initialStartTime ? 'time' : 'all_day');
        form.setFieldsValue({
          color: getDefaultTaskColorForTheme(currentTheme),
          status: 'todo',
          quadrant: 'q2',
          scene: 'study',
          dateConfig: {
            dateMode: 'single',
            startDate: initialDate || dayjs().format('YYYY-MM-DD'),
          },
          timeRange:
            initialStartTime && initialEndTime
              ? [dayjs(initialStartTime, 'HH:mm'), dayjs(initialEndTime, 'HH:mm')]
              : undefined,
        });
      }
    }
  }, [visible, task, initialDate, initialStartTime, initialEndTime, form, currentTheme]);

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
      message.success('任务已移至回收站');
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
      <GreenhouseModal
        title={task ? '编辑任务' : '新建任务'}
        open={visible}
        onClose={onCancel}
        kind="form"
        size="wide"
        width={880}
        fixedFooter
        closeLabel="关闭任务编辑"
        dataTestId="task-edit-greenhouse-modal"
        footer={[
          task && (
            <Popconfirm
              key="delete"
              title="确定要删除此任务吗？"
              description="任务将被移至回收站，可在 7 天内恢复。"
              onConfirm={handleDelete}
              okText="删除"
              cancelText="取消"
              okButtonProps={{ danger: true }}
              classNames={{ root: greenhouseModalFloatingPanelClassNames.popconfirm }}
            >
              <Button danger icon={<DeleteOutlined />} className="task-edit-greenhouse-form__delete">
                删除
              </Button>
            </Popconfirm>
          ),
          <Button key="cancel" onClick={onCancel}>
            取消
          </Button>,
          <Button key="submit" type="primary" loading={isSaving} onClick={handleOk} aria-label="task-edit-submit">
            确定
          </Button>,
        ].filter(Boolean)}
      >
        <Form form={form} layout="vertical" className="task-edit-greenhouse-form">
          <div className="task-edit-greenhouse-form__grid">
            <section className="task-edit-greenhouse-form__section task-edit-greenhouse-form__main" aria-label="任务内容">
              <Form.Item
                name="title"
                label="任务名称"
                rules={[{ required: true, message: '请输入任务名称' }]}
              >
                <Input placeholder="请输入任务名称" />
              </Form.Item>

              <Form.Item label="任务描述" className="task-edit-greenhouse-form__description">
                <MarkdownEditor
                  value={description}
                  onChange={(value) => setDescription(value || '')}
                  preview="edit"
                  height="auto"
                />
              </Form.Item>
            </section>

            <section className="task-edit-greenhouse-form__section task-edit-greenhouse-form__side" aria-label="任务属性">
              <div className="task-edit-greenhouse-form__compact-row">
                <Form.Item name="status" label="任务状态">
                  <Select classNames={{ popup: { root: greenhouseModalFloatingPanelClassNames.select } }}>
                    {Object.entries(TASK_STATUSES).map(([key, { label, iconName }]) => (
                      <Option key={key} value={key}>
                        <span style={{ color: 'var(--color-text-main)' }}>
                          <IconLabel name={iconName} label={label} size={14} />
                        </span>
                      </Option>
                    ))}
                  </Select>
                </Form.Item>
                <Form.Item name="quadrant" label="四象限">
                  <Select classNames={{ popup: { root: greenhouseModalFloatingPanelClassNames.select } }}>
                    {Object.entries(TASK_QUADRANTS).map(([key, { label, iconName, color }]) => (
                      <Option key={key} value={key}>
                        <Tag color={color}>
                          <IconLabel name={iconName} label={label} size={14} />
                        </Tag>
                      </Option>
                    ))}
                  </Select>
                </Form.Item>
              </div>

              <div className="task-edit-greenhouse-form__compact-row">
                <Form.Item name="scene" label="场景">
                  <Select allowClear classNames={{ popup: { root: greenhouseModalFloatingPanelClassNames.select } }}>
                    {Object.entries(TASK_SCENES).map(([key, { label, iconName, color }]) => (
                      <Option key={key} value={key}>
                        <Tag color={color}>
                          <IconLabel name={iconName} label={label} size={14} />
                        </Tag>
                      </Option>
                    ))}
                  </Select>
                </Form.Item>
                <Form.Item name="color" label="颜色">
                  <Select
                    popupMatchSelectWidth={false}
                    classNames={{ popup: { root: greenhouseModalFloatingPanelClassNames.select } }}
                  >
                    {PRESET_COLORS.map(({ color, name }) => (
                      <Option key={color} value={color}>
                        <div className="task-edit-greenhouse-form__color-option">
                          <div className="task-edit-greenhouse-form__color-swatch" style={{ background: color }} />
                          <span>{name}</span>
                        </div>
                      </Option>
                    ))}
                  </Select>
                </Form.Item>
              </div>

              <Form.Item name="dateConfig" label="日期设置" className="task-edit-greenhouse-form__date">
                <TaskDatePicker />
              </Form.Item>

              <Form.Item label="时间安排" className="task-edit-greenhouse-form__time">
                <GreenhouseSegmentedControl
                  options={[
                    { value: 'all_day', label: '全天任务' },
                    { value: 'time', label: '指定时间' },
                  ]}
                  value={timeMode}
                  onChange={setTimeMode}
                  ariaLabel="时间安排"
                  className="task-edit-greenhouse-form__time-mode"
                  testId="task-edit-time-mode-switch"
                />

                {timeMode === 'time' && (
                  <Form.Item name="timeRange" rules={[{ required: true, message: '请选择起止时间' }]}>
                    <RangePicker
                      picker="time"
                      format="HH:mm"
                      classNames={{ popup: { root: greenhouseModalFloatingPanelClassNames.datePicker } }}
                    />
                  </Form.Item>
                )}
              </Form.Item>
            </section>
          </div>
        </Form>
      </GreenhouseModal>
    </>
  );
};

export default TaskEditModal;
