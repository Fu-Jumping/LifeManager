import React, { useMemo, useState } from 'react';
import { Button, InputNumber, Popover, Progress, Radio, Space, Tag, Typography, message } from 'antd';
import { ClockCircleOutlined, EditOutlined, MinusOutlined, PlayCircleFilled, PlusOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import { v4 as uuidv4 } from 'uuid';
import type { Task } from '../types';
import { getDB, updateDB } from '../services/db';
import {
  PROJECT_KIND_META,
  PROJECT_STATUS_META,
  getProjectKind,
  getProjectStatus,
  syncProjectTask,
} from '../services/projectRules';
import { clampDaysCount } from '../utils/dayCountProgress';
import { fromMinutes, toMinutes } from '../utils/progressTime';

const { Text } = Typography;
const DAY_UNIT = '\u5929';
const TEXT = {
  overdue: '\u5ef6\u671f\u8fdb\u884c\u4e2d',
  start: '\u5f00\u59cb',
  editAbsolute: '\u4fee\u6539\u7d2f\u8ba1',
  editDelta: '\u6dfb\u52a0\u589e\u91cf',
  confirm: '\u786e\u8ba4',
  supplement: '\u8865\u5f55',
  editProgress: '\u4fee\u6539\u8fdb\u5ea6',
};

interface ProgressTaskItemProps {
  task: Task;
  onUpdate: () => void;
  onStartFocus: (task: Task) => void;
}

const ProgressTaskItem: React.FC<ProgressTaskItemProps> = ({ task, onUpdate, onStartFocus }) => {
  const [isEditOpen, setIsEditOpen] = useState(false);
  const [editValue, setEditValue] = useState<number>(0);
  const [editMode, setEditMode] = useState<'absolute' | 'delta'>('absolute');

  const config = task.progressConfig;
  const isTime = config?.type === 'time';
  const unit = config?.unit || (isTime ? '\u5206\u949f' : '\u6b21');
  const isDayTime = isTime && unit === DAY_UNIT;
  const today = dayjs().format('YYYY-MM-DD');
  const projectStatus = getProjectStatus(task, today);
  const projectKind = getProjectKind(task);
  const totalDisplay = config?.total || 100;
  const totalBase = isTime ? (isDayTime ? totalDisplay : toMinutes(totalDisplay, unit)) : totalDisplay;
  const currentBase = isTime
    ? isDayTime
      ? clampDaysCount(config?.currentCount || 0, task.startDate, today)
      : Math.round(task.timeSpent || 0)
    : config?.unit === DAY_UNIT
      ? clampDaysCount(config?.currentCount || 0, task.startDate, today)
      : config?.currentCount || 0;
  const currentDisplay = isTime
    ? isDayTime
      ? currentBase
      : fromMinutes(task.timeSpent || 0, unit)
    : currentBase;
  const percent = totalBase > 0 ? Math.min(100, Math.round((currentBase / totalBase) * 100)) : 0;
  const isCompleted = projectStatus === 'completed';
  const isOverdue =
    projectKind === 'stage' &&
    !!task.endDate &&
    dayjs(today).isAfter(dayjs(task.endDate), 'day') &&
    projectStatus === 'in_progress';

  const statusMeta = PROJECT_STATUS_META[projectStatus];

  const subText = useMemo(() => {
    if (projectKind === 'continuous') return '\u6301\u7eed\u4e2d';
    if (isOverdue) return '\u5ef6\u671f\u8fdb\u884c\u4e2d';
    if (task.startDate && task.endDate) {
      return `${dayjs(task.startDate).format('MM-DD')} - ${dayjs(task.endDate).format('MM-DD')}`;
    }
    return task.startDate ? `${dayjs(task.startDate).format('MM-DD')} \u5f00\u59cb` : '';
  }, [isOverdue, projectKind, task.endDate, task.startDate]);

  const persistProjectTask = async (nextTask: Task, record?: Record<string, unknown>) => {
    const db = await getDB();
    const tasks = db.tasks;
    const records = db.progressRecords || [];
    const synced = syncProjectTask(nextTask, today);
    const updatedTasks = tasks.map((item) => (item.id === nextTask.id ? { ...synced.task, updatedAt: new Date().toISOString() } : item));

    await updateDB('tasks', updatedTasks);
    if (record) {
      await updateDB('progressRecords', [...records, record as any]);
    }

    if (synced.reopened) {
      message.info('\u9879\u76ee\u5df2\u91cd\u65b0\u5f00\u59cb\uff0c\u53ef\u7ee7\u7eed\u63a8\u8fdb');
    }
    onUpdate();
  };

  const handleUpdateProgress = async (opts: { mode: 'absolute' | 'delta'; value: number }) => {
    const db = await getDB();
    const target = db.tasks.find((item) => item.id === task.id);
    if (!target?.progressConfig) return;

    const cfg = target.progressConfig;
    const targetIsTime = cfg.type === 'time';
    const targetIsDayTime = targetIsTime && cfg.unit === DAY_UNIT;
    const unitType = targetIsDayTime ? 'day' : targetIsTime ? 'minute' : cfg.unit === DAY_UNIT ? 'day' : 'count';
    const currentStoredBase = targetIsDayTime
      ? clampDaysCount(cfg.currentCount || 0, target.startDate, today)
      : targetIsTime
        ? Math.round(target.timeSpent || 0)
        : cfg.unit === DAY_UNIT
          ? clampDaysCount(cfg.currentCount || 0, target.startDate, today)
          : cfg.currentCount || 0;
    const nextValueBase = targetIsDayTime ? Math.round(opts.value) : targetIsTime ? toMinutes(opts.value, cfg.unit) : opts.value;
    const rawNextBase = opts.mode === 'absolute' ? nextValueBase : currentStoredBase + nextValueBase;
    const nextBase = targetIsDayTime || cfg.unit === DAY_UNIT ? clampDaysCount(Math.max(0, rawNextBase), target.startDate, today) : Math.max(0, rawNextBase);
    const delta = nextBase - currentStoredBase;
    if (delta === 0) return;

    const nextTask: Task = targetIsDayTime
      ? { ...target, progressConfig: { ...cfg, currentCount: nextBase }, updatedAt: new Date().toISOString() }
      : targetIsTime
        ? { ...target, timeSpent: nextBase, updatedAt: new Date().toISOString() }
        : { ...target, progressConfig: { ...cfg, currentCount: nextBase }, updatedAt: new Date().toISOString() };

    await persistProjectTask(nextTask, {
      id: uuidv4(),
      taskId: target.id,
      date: today,
      unitType,
      delta,
      note: opts.mode === 'absolute' ? '\u4fee\u6539\u7d2f\u8ba1' : '\u6dfb\u52a0\u589e\u91cf',
      source: 'daily',
      createdAt: new Date().toISOString(),
    });
  };

  const openEditor = () => {
    setEditMode('absolute');
    setEditValue(currentDisplay);
    setIsEditOpen(true);
  };

  return (
    <div
      style={{
        padding: '12px 16px',
        background: isCompleted ? 'rgba(255,255,255,0.04)' : 'var(--color-bg-elevated)',
        borderRadius: 12,
        marginBottom: 8,
        border: isCompleted ? '1px solid rgba(255,255,255,0.1)' : '1px solid var(--color-border-light)',
        opacity: isCompleted ? 0.8 : 1,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 8 }}>
        <div style={{ position: 'relative', width: 32, height: 32, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
          <Progress type="circle" percent={percent} width={32} showInfo={false} strokeColor={isCompleted ? '#52c41a' : 'var(--color-primary)'} />
          <div style={{ position: 'absolute', fontSize: 10, fontWeight: 700 }}>{percent}%</div>
        </div>

        <div style={{ flex: 1, minWidth: 0 }}>
          <div
            style={{ fontWeight: 600, color: 'var(--color-text-main)', marginBottom: 6, cursor: 'pointer', textDecoration: isCompleted ? 'line-through' : 'none' }}
            onClick={() => window.dispatchEvent(new CustomEvent('open-task-detail', { detail: task }))}
          >
            {task.title}
          </div>

          <Space size={[6, 6]} wrap style={{ marginBottom: 6 }}>
            <Tag color="geekblue">{PROJECT_KIND_META[projectKind].label}</Tag>
            <Tag color={statusMeta.color}>{statusMeta.label}</Tag>
            {isOverdue && <Tag color="warning">{TEXT.overdue}</Tag>}
          </Space>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Progress percent={percent} size="small" showInfo={false} strokeColor={isCompleted ? '#52c41a' : 'var(--color-primary)'} />
            <Text type="secondary" style={{ fontSize: 12, whiteSpace: 'nowrap' }}>
              {currentDisplay} / {totalDisplay} {unit}
            </Text>
          </div>

          {subText && (
            <div style={{ fontSize: 11, color: 'var(--color-text-tertiary)', marginTop: 4 }}>
              {subText}
            </div>
          )}
        </div>
      </div>

      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
        {isTime ? (
          <Space>
            <Button size="small" icon={<PlayCircleFilled style={{ color: 'var(--color-primary)' }} />} onClick={() => onStartFocus(task)} disabled={isCompleted}>
              {TEXT.start}
            </Button>
            <Popover
              content={
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8, width: 220 }}>
                  <Radio.Group value={editMode} onChange={(event) => setEditMode(event.target.value)}>
                    <Radio value="absolute">{TEXT.editAbsolute}</Radio>
                    <Radio value="delta">{TEXT.editDelta}</Radio>
                  </Radio.Group>
                  <InputNumber value={editValue} onChange={(value) => setEditValue(value || 0)} style={{ width: '100%' }} />
                  <Button
                    type="primary"
                    onClick={() => {
                      void handleUpdateProgress({ mode: editMode, value: editValue });
                      setIsEditOpen(false);
                    }}
                  >
                    {TEXT.confirm}
                  </Button>
                </div>
              }
              title={TEXT.supplement}
              trigger="click"
              open={isEditOpen}
              onOpenChange={(nextOpen) => {
                if (nextOpen) openEditor();
                else setIsEditOpen(false);
              }}
            >
              <Button size="small" icon={<ClockCircleOutlined />} aria-label="project-supplement-trigger" onClick={openEditor}>
                {TEXT.supplement}
              </Button>
            </Popover>
          </Space>
        ) : (
          <Button.Group size="small">
            <Button icon={<MinusOutlined />} onClick={() => void handleUpdateProgress({ mode: 'delta', value: -1 })} disabled={currentBase <= 0} />
            <Popover
              content={
                <div style={{ display: 'flex', gap: 8 }}>
                  <InputNumber value={editValue} onChange={(value) => setEditValue(value || 0)} />
                  <Button
                    type="primary"
                    onClick={() => {
                      void handleUpdateProgress({ mode: editMode, value: editValue });
                      setIsEditOpen(false);
                    }}
                  >
                    {TEXT.confirm}
                  </Button>
                </div>
              }
              title={TEXT.editProgress}
              trigger="click"
              open={isEditOpen}
              onOpenChange={(nextOpen) => {
                if (nextOpen) openEditor();
                else setIsEditOpen(false);
              }}
            >
              <Button icon={<EditOutlined />} />
            </Popover>
            <Button icon={<PlusOutlined />} onClick={() => void handleUpdateProgress({ mode: 'delta', value: 1 })} />
          </Button.Group>
        )}
      </div>
    </div>
  );
};

export default ProgressTaskItem;
