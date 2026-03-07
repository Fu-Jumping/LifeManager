import React, { useMemo, useState } from 'react';
import { Button, Descriptions, Divider, Modal, Popconfirm, Space, Tag, Typography, App, Progress, InputNumber, Radio } from 'antd';
import { DeleteOutlined, EditOutlined, RightOutlined, MinusOutlined, PlusOutlined, ClockCircleOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import { getDB, updateDB } from '../services/db';
import type { Task } from '../types';
import { TASK_QUADRANTS, TASK_SCENES, TASK_STATUSES } from '../utils/constants';
import MarkdownEditor from './MarkdownEditor';
import { v4 as uuidv4 } from 'uuid';
import { fromMinutes, toMinutes } from '../utils/progressTime';
import { clampDaysCount } from '../utils/dayCountProgress';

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
  const [isSupplementOpen, setIsSupplementOpen] = useState(false);
  const [supplementMode, setSupplementMode] = useState<'absolute' | 'delta'>('absolute');
  const [supplementValue, setSupplementValue] = useState<number>(0);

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

  const handleUpdateProgress = async (newVal: number) => {
      if (!task) return;
      try {
          setIsActing(true);
          const db = await getDB();
          const tasks = db.tasks;
          const target = tasks.find(t => t.id === task.id);
          if (!target?.progressConfig) return;

          const cfg = target.progressConfig;
          const isTime = cfg.type === 'time';
          const unitType = isTime ? 'minute' : cfg.unit === '天' ? 'day' : 'count';
          const current = isTime ? Math.round(target.timeSpent || 0) : cfg.currentCount || 0;
          const delta = newVal - current;
          if (delta === 0) return;

          const record = {
            id: uuidv4(),
            taskId: target.id,
            date: effectiveToday,
            unitType,
            delta,
            note: '修改累计',
            source: 'detail',
            createdAt: new Date().toISOString(),
          };

          const total = cfg.total || 100;
          const updatedTask: Task = (() => {
            if (isTime) return { ...target, timeSpent: newVal };
            return { ...target, progressConfig: { ...cfg, currentCount: newVal } };
          })();

          const newStatus = newVal >= total ? 'completed' : 'todo';
          const finalTask: Task = { ...updatedTask, status: newStatus, updatedAt: new Date().toISOString() };
          const newTasks = tasks.map(t => (t.id === target.id ? finalTask : t));
          const newRecords = [...(db.progressRecords || []), record];

          await updateDB('tasks', newTasks);
          await updateDB('progressRecords', newRecords);
          message?.success?.('进度已更新');
          onChanged?.();
      } catch (e) {
          message?.error?.('更新失败');
      } finally {
          setIsActing(false);
      }
  };

  const handleOpenSupplement = () => {
    if (!task?.progressConfig) return;
    setSupplementMode('absolute');
    if (task.progressConfig.type === 'time') {
      if (task.progressConfig.unit === '天') setSupplementValue(task.progressConfig.currentCount || 0);
      else setSupplementValue(fromMinutes(task.timeSpent || 0, task.progressConfig.unit));
    } else {
      setSupplementValue(task.progressConfig.currentCount || 0);
    }
    setIsSupplementOpen(true);
  };

  const handleSubmitSupplement = async () => {
    if (!task?.progressConfig) return;
    try {
      setIsActing(true);
      const db = await getDB();
      const tasks = db.tasks;
      const target = tasks.find(t => t.id === task.id);
      if (!target?.progressConfig) return;

      const isTime = target.progressConfig.type === 'time';
      const isDayTime = isTime && target.progressConfig.unit === '天';
      const unitType = isDayTime ? 'day' : (isTime ? 'minute' : target.progressConfig.unit === '天' ? 'day' : 'count');
      const total = target.progressConfig.total || 100;
      const currentBase = isDayTime
        ? clampDaysCount(target.progressConfig.currentCount || 0, target.startDate, effectiveToday)
        : (isTime ? Math.round(target.timeSpent || 0) : target.progressConfig.currentCount || 0);
      const supplementBase = isDayTime ? supplementValue : (isTime ? toMinutes(supplementValue, target.progressConfig.unit) : supplementValue);

      const nextBase = supplementMode === 'absolute' ? supplementBase : currentBase + supplementBase;
      const delta = nextBase - currentBase;
      if (delta === 0) {
        if (isDayTime && currentBase !== (target.progressConfig.currentCount || 0)) {
          const correctedStatus = currentBase >= total ? 'completed' : 'todo';
          const correctedTask: Task = { ...target, status: correctedStatus, progressConfig: { ...target.progressConfig, currentCount: currentBase }, updatedAt: new Date().toISOString() };
          const newTasks = tasks.map(t => (t.id === correctedTask.id ? correctedTask : t));
          await updateDB('tasks', newTasks);
          onChanged?.();
        }
        setIsSupplementOpen(false);
        return;
      }

      const finalNextBase = isDayTime ? clampDaysCount(Math.max(0, nextBase), target.startDate, effectiveToday) : nextBase;
      const finalDelta = finalNextBase - currentBase;
      if (finalDelta === 0) {
        setIsSupplementOpen(false);
        return;
      }

      const record = {
        id: uuidv4(),
        taskId: target.id,
        date: effectiveToday,
        unitType,
        delta: isDayTime ? finalDelta : delta,
        note: supplementMode === 'absolute' ? '修改累计' : '添加增量',
        source: 'detail',
        createdAt: new Date().toISOString(),
      };

      const updatedTask: Task = (() => {
        if (isDayTime) {
          return { ...target, progressConfig: { ...target.progressConfig!, currentCount: finalNextBase } };
        }
        if (isTime) {
          return { ...target, timeSpent: nextBase };
        }
        return {
          ...target,
          progressConfig: { ...target.progressConfig!, currentCount: nextBase },
        };
      })();

      const totalBase = isDayTime ? total : (isTime ? toMinutes(total, target.progressConfig.unit) : total);
      const newStatus = (isDayTime ? finalNextBase : nextBase) >= totalBase ? 'completed' : 'todo';
      const finalTask: Task = { ...updatedTask, status: newStatus, updatedAt: new Date().toISOString() };

      const newTasks = tasks.map(t => (t.id === target.id ? finalTask : t));
      const newRecords = [...(db.progressRecords || []), record];

      await updateDB('tasks', newTasks);
      await updateDB('progressRecords', newRecords);

      setIsSupplementOpen(false);
      message?.success?.('补录成功');
      onChanged?.();
    } catch {
      message?.error?.('补录失败');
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

            {task.dateMode === 'progress' && task.progressConfig && (
                <div style={{ marginTop: 24, padding: 16, background: 'var(--color-bg-subtle)', borderRadius: 12 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
                        <Text strong>当前进度</Text>
                        <Text type="secondary">
                            {task.progressConfig.type === 'time'
                              ? (task.progressConfig.unit === '天'
                                  ? `${task.progressConfig.currentCount || 0} / ${task.progressConfig.total} ${task.progressConfig.unit}`
                                  : `${fromMinutes(task.timeSpent || 0, task.progressConfig.unit)} / ${task.progressConfig.total} ${task.progressConfig.unit}`)
                              : `${task.progressConfig.currentCount || 0} / ${task.progressConfig.total} ${task.progressConfig.unit}`}
                        </Text>
                    </div>
                    <Progress 
                        percent={Math.min(100, Math.round(((task.progressConfig.type === 'time'
                          ? (task.progressConfig.unit === '天' ? (task.progressConfig.currentCount || 0) : (task.timeSpent || 0))
                          : (task.progressConfig.currentCount || 0)) / (task.progressConfig.type === 'time'
                          ? (task.progressConfig.unit === '天' ? task.progressConfig.total : toMinutes(task.progressConfig.total, task.progressConfig.unit))
                          : task.progressConfig.total)) * 100))} 
                        strokeColor={task.status === 'completed' ? '#52c41a' : 'var(--color-primary)'}
                    />
                    
                    <div style={{ marginTop: 16, display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                        {task.progressConfig.type === 'time' ? (
                            <Button icon={<ClockCircleOutlined />} onClick={handleOpenSupplement}>
                              补录
                            </Button>
                        ) : (
                            <Space>
                                <Button 
                                    icon={<MinusOutlined />} 
                                    onClick={() => handleUpdateProgress(Math.max(0, (task.progressConfig?.currentCount || 0) - 1))}
                                    disabled={(task.progressConfig?.currentCount || 0) <= 0}
                                />
                                <InputNumber 
                                    value={task.progressConfig?.currentCount || 0} 
                                    onChange={v => handleUpdateProgress(v || 0)} 
                                    style={{ width: 80 }}
                                />
                                <Button 
                                    icon={<PlusOutlined />} 
                                    onClick={() => handleUpdateProgress((task.progressConfig?.currentCount || 0) + 1)}
                                />
                            </Space>
                        )}
                    </div>
                </div>
            )}

            <Modal
              title="补录"
              open={isSupplementOpen}
              onCancel={() => setIsSupplementOpen(false)}
              onOk={handleSubmitSupplement}
              okText="确定"
              cancelText="取消"
              confirmLoading={isActing}
              destroyOnHidden
            >
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <Radio.Group value={supplementMode} onChange={(e) => setSupplementMode(e.target.value)}>
                  <Radio value="absolute">修改累计</Radio>
                  <Radio value="delta">添加增量</Radio>
                </Radio.Group>
                <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
                  <div style={{ width: 88, color: 'var(--color-text-secondary)' }}>
                    {supplementMode === 'absolute' ? '新的累计' : '增加'}
                  </div>
                  <InputNumber value={supplementValue} onChange={(v) => setSupplementValue(v || 0)} style={{ flex: 1 }} />
                  <div style={{ color: 'var(--color-text-secondary)' }}>
                    {task?.progressConfig?.type === 'time' ? task.progressConfig.unit : task?.progressConfig?.unit || ''}
                  </div>
                </div>
              </div>
            </Modal>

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
