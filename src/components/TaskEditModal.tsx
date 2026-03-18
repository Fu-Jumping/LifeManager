import React, { useState, useEffect } from 'react';
import { Modal, Form, Input, Select, DatePicker, message, Button, Popconfirm, Space, Tag, Radio } from 'antd';
import { DeleteOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import { v4 as uuidv4 } from 'uuid';
import { getDB, updateDB } from '../services/db';
import type { Task } from '../types';
import { TASK_SCENES, TASK_QUADRANTS, TASK_STATUSES } from '../utils/constants';
import TaskDatePicker from './TaskDatePicker';
import MarkdownEditor from './MarkdownEditor';
import { applyManualProjectStatus, syncProjectTask } from '../services/projectRules';
import { useTheme } from '../context/ThemeContext';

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

  const getDefaultColor = () => {
    switch (currentTheme) {
      case 'mist':
        return '#64748b';
      case 'sunrise':
        return '#faad14';
      case 'emerald':
        return '#10b981';
      case 'sky':
        return '#0EA5E9';
      case 'sunset':
        return '#722ed1';
      case 'soil':
        return '#374151';
      default:
        return '#10b981';
    }
  };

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
          color: getDefaultColor(),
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

      const dbData = await getDB();
      let newTasks = [...dbData.tasks];

      if (task) {
        newTasks = newTasks.map((item) => {
          if (item.id === task.id) {
            return finalizeTaskForSave(
              {
                ...item,
                ...taskData,
                updatedAt: new Date().toISOString(),
              },
              dateConfig,
            );
          }

          return item;
        });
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
        newTasks.push(newTask);
      }

      await updateDB('tasks', newTasks);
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
      const dbData = await getDB();
      const newTasks = dbData.tasks.map((item) =>
        item.id === task.id
          ? { ...item, deletedAt: new Date().toISOString() }
          : item,
      );
      await updateDB('tasks', newTasks);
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
      <Modal
        title={task ? '编辑任务' : '新建任务'}
        open={visible}
        onOk={handleOk}
        onCancel={onCancel}
        width={700}
        confirmLoading={isSaving}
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
            >
              <Button danger icon={<DeleteOutlined />} style={{ float: 'left' }}>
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
        <Form form={form} layout="vertical">
          <div style={{ display: 'flex', gap: 16, alignItems: 'flex-start' }}>
            <Form.Item
              name="title"
              label="任务名称"
              rules={[{ required: true, message: '请输入任务名称' }]}
              style={{ flex: 1 }}
            >
              <Input placeholder="请输入任务名称" />
            </Form.Item>
            <Form.Item name="color" label="颜色">
              <Select style={{ width: 120 }} popupMatchSelectWidth={false}>
                {PRESET_COLORS.map(({ color, name }) => (
                  <Option key={color} value={color}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <div style={{ width: 16, height: 16, borderRadius: 4, background: color }} />
                      <span style={{ color: 'var(--color-text-main)' }}>{name}</span>
                    </div>
                  </Option>
                ))}
              </Select>
            </Form.Item>
          </div>

          <div style={{ display: 'flex', gap: 16 }}>
            <Form.Item name="status" label="任务状态" style={{ flex: 1 }}>
              <Select>
                {Object.entries(TASK_STATUSES).map(([key, { label, emoji }]) => (
                  <Option key={key} value={key}>
                    <span style={{ color: 'var(--color-text-main)' }}>
                      {emoji} {label}
                    </span>
                  </Option>
                ))}
              </Select>
            </Form.Item>
            <Form.Item name="quadrant" label="四象限" style={{ flex: 1 }}>
              <Select>
                {Object.entries(TASK_QUADRANTS).map(([key, { label, emoji, color }]) => (
                  <Option key={key} value={key}>
                    <Tag color={color}>
                      {emoji} {label}
                    </Tag>
                  </Option>
                ))}
              </Select>
            </Form.Item>
            <Form.Item name="scene" label="场景" style={{ flex: 1 }}>
              <Select allowClear>
                {Object.entries(TASK_SCENES).map(([key, { label, emoji, color }]) => (
                  <Option key={key} value={key}>
                    <Tag color={color}>
                      {emoji} {label}
                    </Tag>
                  </Option>
                ))}
              </Select>
            </Form.Item>
          </div>

          <Form.Item name="dateConfig" label="日期设置">
            <TaskDatePicker />
          </Form.Item>

          <Form.Item label="时间安排" style={{ marginBottom: 0 }}>
            <Space align="start" style={{ display: 'flex', width: '100%', marginBottom: 16 }}>
              <Radio.Group value={timeMode} onChange={(event) => setTimeMode(event.target.value)} buttonStyle="solid">
                <Radio.Button value="all_day">全天任务</Radio.Button>
                <Radio.Button value="time">指定时间</Radio.Button>
              </Radio.Group>
            </Space>

            {timeMode === 'time' && (
              <Form.Item name="timeRange" rules={[{ required: true, message: '请选择起止时间' }]}>
                <RangePicker picker="time" format="HH:mm" style={{ width: '100%' }} />
              </Form.Item>
            )}
          </Form.Item>

          <Form.Item label="任务描述">
            <MarkdownEditor
              value={description}
              onChange={(value) => setDescription(value || '')}
              preview="edit"
              height="auto"
            />
          </Form.Item>
        </Form>
      </Modal>
    </>
  );
};

export default TaskEditModal;
