import React, { useState } from 'react';
import { Button, Progress, Space, InputNumber, Tooltip, Popover, Typography, Modal, Radio } from 'antd';
import { PlayCircleFilled, PlusOutlined, MinusOutlined, EditOutlined, CheckCircleFilled, CheckCircleOutlined, ClockCircleOutlined } from '@ant-design/icons';
import type { Task } from '../types';
import { getDB, updateDB } from '../services/db';
import dayjs from 'dayjs';
import { v4 as uuidv4 } from 'uuid';
import { fromMinutes, toMinutes } from '../utils/progressTime';
import { clampDaysCount } from '../utils/dayCountProgress';

const { Text } = Typography;

interface ProgressTaskItemProps {
    task: Task;
    onUpdate: () => void;
    onStartFocus: (task: Task) => void;
}

const ProgressTaskItem: React.FC<ProgressTaskItemProps> = ({ task, onUpdate, onStartFocus }) => {
    const config = task.progressConfig;
    const isTime = config?.type === 'time';
    const unit = config?.unit || (isTime ? '分钟' : '次');
    const isDayTime = isTime && unit === '天';
    
    const totalDisplay = config?.total || 100;
    const currentDisplay = isTime ? (isDayTime ? (config?.currentCount || 0) : fromMinutes(task.timeSpent || 0, unit)) : (config?.currentCount || 0);
    const totalBase = isTime ? (isDayTime ? totalDisplay : toMinutes(totalDisplay, unit)) : totalDisplay;
    const currentBase = isTime ? (isDayTime ? (config?.currentCount || 0) : Math.round(task.timeSpent || 0)) : (config?.currentCount || 0);

    const percent = totalBase > 0 ? Math.min(100, Math.round((currentBase / totalBase) * 100)) : 0;
    const isCompleted = task.status === 'completed';

    const [isEditOpen, setIsEditOpen] = useState(false);
    const [editValue, setEditValue] = useState<number>(currentDisplay);
    const [editMode, setEditMode] = useState<'absolute' | 'delta'>('absolute');

    const handleUpdateProgress = async (opts: { mode: 'absolute' | 'delta'; value: number }) => {
        const db = await getDB();
        const tasks = db.tasks;
        const target = tasks.find(t => t.id === task.id);
        if (!target) return;

        const cfg = target.progressConfig;
        if (!cfg) return;

        const isTimeTarget = cfg.type === 'time';
        const isDayTimeTarget = isTimeTarget && cfg.unit === '天';
        const unitType = isDayTimeTarget ? 'day' : (isTimeTarget ? 'minute' : cfg.unit === '天' ? 'day' : 'count');

        const today = dayjs().format('YYYY-MM-DD');
        const currentBase = isDayTimeTarget
          ? clampDaysCount(cfg.currentCount || 0, target.startDate, today)
          : (isTimeTarget ? Math.round(target.timeSpent || 0) : (cfg.currentCount || 0));
        const valueBase = isDayTimeTarget ? Math.round(opts.value) : (isTimeTarget ? toMinutes(opts.value, cfg.unit) : opts.value);
        const rawNextBase = opts.mode === 'absolute' ? valueBase : currentBase + valueBase;
        const nextBase = isDayTimeTarget ? clampDaysCount(Math.max(0, rawNextBase), target.startDate, today) : rawNextBase;
        const deltaBase = nextBase - currentBase;

        if (isDayTimeTarget && currentBase !== (cfg.currentCount || 0)) {
          const totalBase = cfg.total || 100;
          const newStatus = currentBase >= totalBase ? 'completed' : 'todo';
          const corrected: Task = { ...target, status: newStatus, progressConfig: { ...cfg, currentCount: currentBase }, updatedAt: new Date().toISOString() };
          const correctedTasks = tasks.map(t => (t.id === target.id ? corrected : t));
          await updateDB('tasks', correctedTasks);
          onUpdate();
          if (deltaBase === 0) return;
        } else if (deltaBase === 0) {
          return;
        }

        const record = {
          id: uuidv4(),
          taskId: target.id,
          date: dayjs().format('YYYY-MM-DD'),
          unitType,
          delta: deltaBase,
          note: opts.mode === 'absolute' ? '修改累计' : '添加增量',
          source: 'daily',
          createdAt: new Date().toISOString(),
        };

        const updatedTask: Task = (() => {
          if (isDayTimeTarget) return { ...target, progressConfig: { ...cfg, currentCount: nextBase } };
          if (isTimeTarget) return { ...target, timeSpent: nextBase };
          return { ...target, progressConfig: { ...cfg, currentCount: nextBase } };
        })();

        const totalBase = isDayTimeTarget ? (cfg.total || 100) : (isTimeTarget ? toMinutes(cfg.total || 100, cfg.unit) : (cfg.total || 100));
        const newStatus = nextBase >= totalBase ? 'completed' : 'todo';
        const finalTask: Task = { ...updatedTask, status: newStatus, updatedAt: new Date().toISOString() };

        const newTasks = tasks.map(t => (t.id === task.id ? finalTask : t));
        const newRecords = [...(db.progressRecords || []), record];

        await updateDB('tasks', newTasks);
        await updateDB('progressRecords', newRecords);
        onUpdate();
    };

    const handleAdd = () => handleUpdateProgress({ mode: 'delta', value: 1 });
    const handleSubtract = () => handleUpdateProgress({ mode: 'delta', value: -1 });
    
    const handleManualTimeAdd = () => {
        setIsEditOpen(true);
    };

    const handleCountEdit = () => {
        handleUpdateProgress({ mode: editMode, value: editValue });
        setIsEditOpen(false);
    };

    return (
        <div style={{ 
            padding: '12px 16px',
            background: isCompleted ? 'rgba(255,255,255,0.04)' : 'var(--color-bg-elevated)',
            borderRadius: 12,
            marginBottom: 8,
            border: isCompleted ? '1px solid rgba(255,255,255,0.1)' : '1px solid var(--color-border-light)',
            transition: 'all 0.2s',
            opacity: isCompleted ? 0.8 : 1
        }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 8 }}>
                {/* Left Icon */}
                <div style={{ flexShrink: 0 }}>
                    <div style={{ position: 'relative', width: 32, height: 32, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                        <Progress 
                            type="circle" 
                            percent={percent} 
                            width={32} 
                            showInfo={false} 
                            strokeColor={isCompleted ? '#52c41a' : (isTime ? '#1890ff' : '#722ed1')}
                        />
                        <div style={{ position: 'absolute', fontSize: 10, fontWeight: 700 }}>
                            {percent}%
                        </div>
                    </div>
                </div>

                {/* Content */}
                <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ 
                        fontWeight: 600, 
                        color: 'var(--color-text-main)', 
                        textDecoration: isCompleted ? 'line-through' : 'none',
                        marginBottom: 4,
                        cursor: 'pointer'
                    }} onClick={() => {
                        // Ideally open detail
                        window.dispatchEvent(new CustomEvent('open-task-detail', { detail: task }));
                    }}>
                        {task.title}
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <Progress percent={percent} size="small" showInfo={false} strokeColor={isCompleted ? '#52c41a' : 'var(--color-primary)'} />
                        <Text type="secondary" style={{ fontSize: 12, whiteSpace: 'nowrap' }}>
                            {currentDisplay} / {totalDisplay} {unit}
                        </Text>
                    </div>
                    {task.startDate && (
                        <div style={{ fontSize: 10, color: 'var(--color-text-tertiary)', marginTop: 2 }}>
                            {dayjs(task.startDate).format('MM-DD')} 开始
                            {task.endDate && ` · 预计 ${dayjs(task.endDate).format('MM-DD')} 完成`}
                            {task.startDate && task.endDate && ` · 共 ${dayjs(task.endDate).diff(dayjs(task.startDate), 'day') + 1} 天`}
                        </div>
                    )}
                </div>
            </div>

            {/* Actions Row */}
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                {isTime ? (
                    <Space>
                        <Button 
                            size="small" 
                            icon={<PlayCircleFilled style={{ color: 'var(--color-primary)' }} />} 
                            onClick={() => onStartFocus(task)}
                            disabled={isCompleted}
                        >
                            开始
                        </Button>
                        <Popover
                            content={
                                <div style={{ display: 'flex', flexDirection: 'column', gap: 8, width: 200 }}>
                                    <Radio.Group value={editMode} onChange={(e) => setEditMode(e.target.value)}>
                                      <Radio value="absolute">修改累计</Radio>
                                      <Radio value="delta">添加增量</Radio>
                                    </Radio.Group>
                                    <div style={{ fontSize: 12 }}>
                                      {editMode === 'absolute' ? `新的累计 (${unit})` : `增加 (${unit})`}
                                    </div>
                                    <div style={{ display: 'flex', gap: 8 }}>
                                        <InputNumber 
                                            value={editValue} 
                                            onChange={v => setEditValue(v || 0)} 
                                            style={{ flex: 1 }}
                                        />
                                        <Button type="primary" onClick={handleCountEdit}>确认</Button>
                                    </div>
                                </div>
                            }
                            title="补录进度"
                            trigger="click"
                            open={isEditOpen}
                            onOpenChange={(v) => {
                                setIsEditOpen(v);
                                if (v) {
                                  setEditMode('absolute');
                                  setEditValue(currentDisplay);
                                }
                            }}
                        >
                            <Button size="small" icon={<ClockCircleOutlined />}>补录</Button>
                        </Popover>
                    </Space>
                ) : (
                    <Button.Group size="small">
                        <Button icon={<MinusOutlined />} onClick={handleSubtract} disabled={currentDisplay <= 0} />
                        <Popover
                            content={
                                <div style={{ display: 'flex', gap: 8 }}>
                                    <InputNumber value={editValue} onChange={v => setEditValue(v || 0)} />
                                    <Button type="primary" onClick={handleCountEdit}>确认</Button>
                                </div>
                            }
                            title="修改进度"
                            trigger="click"
                            open={isEditOpen}
                            onOpenChange={(v) => {
                                setIsEditOpen(v);
                                if (v) setEditValue(currentDisplay);
                            }}
                        >
                            <Button icon={<EditOutlined />} />
                        </Popover>
                        <Button icon={<PlusOutlined />} onClick={handleAdd} />
                    </Button.Group>
                )}
            </div>
        </div>
    );
};

export default ProgressTaskItem;
