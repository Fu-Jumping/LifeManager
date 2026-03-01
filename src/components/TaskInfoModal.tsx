import React, { useMemo, useState } from 'react';
import { Button, Descriptions, Divider, Modal, Popconfirm, Space, Tag, Typography, App } from 'antd';
import { DeleteOutlined, EditOutlined, RightOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import { getDB, updateDB } from '../services/db';
import type { Task } from '../types';
import { TASK_QUADRANTS, TASK_SCENES, TASK_STATUSES } from '../utils/constants';
import MarkdownEditor from './MarkdownEditor';

const { Text, Title } = Typography;

type Props = {
  open: boolean;
  task: Task | null;
  onClose: () => void;
  onEdit: (task: Task) => void;
  todayDate?: string;
  onChanged?: () => void;
};

const TaskInfoModal: React.FC<Props> = ({ open, task, onClose, onEdit, todayDate, onChanged }) => {
  const { message } = App.useApp();
  const [isActing, setIsActing] = useState(false);
  const effectiveToday = todayDate || dayjs().format('YYYY-MM-DD');

  const primaryDate = useMemo(() => {
    if (!task) return undefined;
    return task.startDate || task.planDate;
  }, [task]);

  const canPostponeToTomorrow = useMemo(() => {
    if (!task) return false;
    const mode = task.dateMode || 'single';
    if (mode !== 'single') return false;
    if (!primaryDate) return false;
    return primaryDate === effectiveToday;
  }, [task, primaryDate, effectiveToday]);

  const dateText = useMemo(() => {
    if (!task) return '-';
    const mode = task.dateMode || 'single';
    if (mode === 'range') {
      if (!task.startDate || !task.endDate) return '-';
      return `${task.startDate} ~ ${task.endDate}`;
    }
    if (mode === 'recurring') {
      const rule = task.recurringRule;
      if (!rule) return '重复任务';
      const freqMap: Record<string, string> = { daily: '每天', weekly: '每周', monthly: '每月', yearly: '每年' };
      const byDayText =
        rule.frequency === 'weekly' && Array.isArray(rule.byDay) && rule.byDay.length > 0
          ? `（${rule.byDay.map(d => ['日', '一', '二', '三', '四', '五', '六'][d] || '').filter(Boolean).join('、')}）`
          : '';
      const untilText = rule.until ? `，截至 ${rule.until}` : '';
      const intervalText = rule.interval && rule.interval > 1 ? `每 ${rule.interval} ${rule.frequency === 'daily' ? '天' : rule.frequency === 'weekly' ? '周' : rule.frequency === 'monthly' ? '月' : '年'}` : (freqMap[rule.frequency] || '重复');
      return `${intervalText}${byDayText}${untilText}`;
    }
    return primaryDate || '-';
  }, [task, primaryDate]);

  const timeText = useMemo(() => {
    if (!task?.startTime) return '-';
    if (task.startTime && task.endTime) return `${task.startTime} - ${task.endTime}`;
    return task.startTime;
  }, [task]);

  const handleDelete = async () => {
    if (!task) return;
    try {
      setIsActing(true);
      const dbData = await getDB();
      const newTasks = dbData.tasks.map(t => (t.id === task.id ? { ...t, deletedAt: new Date().toISOString() } : t));
      await updateDB('tasks', newTasks);
      message?.success?.('任务已移至回收站');
      onClose();
      onChanged?.();
    } catch {
      message?.error?.('删除失败');
    } finally {
      setIsActing(false);
    }
  };

  const handlePostponeToTomorrow = async () => {
    if (!task) return;
    try {
      setIsActing(true);
      const tomorrow = dayjs(effectiveToday).add(1, 'day').format('YYYY-MM-DD');
      const dbData = await getDB();
      const newTasks = dbData.tasks.map(t => {
        if (t.id !== task.id) return t;
        return {
          ...t,
          dateMode: 'single',
          startDate: tomorrow,
          planDate: tomorrow,
          updatedAt: new Date().toISOString()
        };
      });
      await updateDB('tasks', newTasks);
      message?.success?.('已推迟到明天');
      onClose();
      onChanged?.();
    } catch {
      message?.error?.('推迟失败');
    } finally {
      setIsActing(false);
    }
  };

  return (
    <Modal
      title={null}
      open={open}
      onCancel={onClose}
      footer={null}
      width={760}
      styles={{
        body: { padding: 16 }
      }}
      destroyOnHidden
    >
      {task && (
        <div
          style={{
            background: 'var(--color-bg-container)',
            border: '1px solid var(--color-border-light)',
            borderRadius: 16,
            overflow: 'hidden',
            boxShadow: '0 8px 24px var(--color-shadow)'
          }}
        >
          <div style={{ padding: 20, borderBottom: '1px solid var(--color-border-light)' }}>
            <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 16 }}>
              <div style={{ minWidth: 0, flex: 1 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <div
                    style={{
                      width: 10,
                      height: 10,
                      borderRadius: 3,
                      background: task.color || 'var(--color-primary)',
                      flexShrink: 0
                    }}
                  />
                  <Title level={4} style={{ margin: 0, color: 'var(--color-text-main)', wordBreak: 'break-word' }}>
                    {task.title}
                  </Title>
                </div>
                <div style={{ marginTop: 10, display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                  <Tag color={TASK_STATUSES[task.status || 'todo'].color}>
                    {TASK_STATUSES[task.status || 'todo'].emoji} {TASK_STATUSES[task.status || 'todo'].label}
                  </Tag>
                  {task.scene && TASK_SCENES[task.scene] && (
                    <Tag color={TASK_SCENES[task.scene].color}>
                      {TASK_SCENES[task.scene].emoji} {TASK_SCENES[task.scene].label}
                    </Tag>
                  )}
                  {task.quadrant && TASK_QUADRANTS[task.quadrant] && (
                    <Tag color={TASK_QUADRANTS[task.quadrant].color}>
                      {TASK_QUADRANTS[task.quadrant].emoji} {TASK_QUADRANTS[task.quadrant].label}
                    </Tag>
                  )}
                  {task.isDailyPlan && <Tag color="blue">精选任务</Tag>}
                  {task.parentTaskId && <Tag color="default">重复实例</Tag>}
                </div>
              </div>

              <Space size={8} wrap>
                <Button icon={<EditOutlined />} onClick={() => onEdit(task)}>
                  编辑任务
                </Button>
                {canPostponeToTomorrow && (
                  <Button icon={<RightOutlined />} onClick={handlePostponeToTomorrow} loading={isActing}>
                    推迟到明天
                  </Button>
                )}
                <Popconfirm
                  title="确定删除此任务吗？"
                  description="任务将被移至回收站，可在7天内恢复。"
                  onConfirm={handleDelete}
                  okText="删除"
                  cancelText="取消"
                  okButtonProps={{ danger: true, loading: isActing }}
                >
                  <Button danger icon={<DeleteOutlined />} loading={isActing}>
                    删除任务
                  </Button>
                </Popconfirm>
              </Space>
            </div>
          </div>

          <div style={{ padding: 20 }}>
            <Descriptions
              column={2}
              size="small"
              styles={{
                label: { color: 'var(--color-text-tertiary)' },
                content: { color: 'var(--color-text-main)' }
              }}
            >
              <Descriptions.Item label="日期">{dateText}</Descriptions.Item>
              <Descriptions.Item label="时间">{timeText}</Descriptions.Item>
              <Descriptions.Item label="预估时间">{typeof task.estimatedTime === 'number' ? `${task.estimatedTime} 分钟` : '-'}</Descriptions.Item>
              <Descriptions.Item label="已投入时间">{typeof task.timeSpent === 'number' ? `${task.timeSpent} 分钟` : '-'}</Descriptions.Item>
              <Descriptions.Item label="创建时间">{task.createdAt ? dayjs(task.createdAt).format('YYYY-MM-DD HH:mm') : '-'}</Descriptions.Item>
              <Descriptions.Item label="更新时间">{task.updatedAt ? dayjs(task.updatedAt).format('YYYY-MM-DD HH:mm') : '-'}</Descriptions.Item>
            </Descriptions>

            <Divider style={{ margin: '16px 0' }} />

            <div>
              <Text style={{ color: 'var(--color-text-tertiary)' }}>任务描述</Text>
              <div style={{ marginTop: 10, border: '1px solid var(--color-border-light)', borderRadius: 12, overflow: 'hidden' }}>
                <MarkdownEditor value={task.description || ''} onChange={() => undefined} preview="preview" height={260} hideToolbar readOnly />
              </div>
            </div>
          </div>
        </div>
      )}
    </Modal>
  );
};

export default TaskInfoModal;
