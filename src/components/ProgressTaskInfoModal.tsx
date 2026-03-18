import React, { useMemo, useState } from 'react';
import { App, Button, Descriptions, Divider, InputNumber, Modal, Popconfirm, Progress, Radio, Space, Tag, Typography } from 'antd';
import { ClockCircleOutlined, DeleteOutlined, EditOutlined, MinusOutlined, PlusOutlined } from '@ant-design/icons';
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
import MarkdownEditor from './MarkdownEditor';
import { clampDaysCount } from '../utils/dayCountProgress';
import { fromMinutes, toMinutes } from '../utils/progressTime';

const { Text, Title } = Typography;
const DAY_UNIT = '天';

type Props = {
  open: boolean;
  task: Task | null;
  onClose: () => void;
  onEdit: (task: Task) => void;
  todayDate?: string;
  onChanged?: () => void;
};

const ProgressTaskInfoModal: React.FC<Props> = ({ open, task, onClose, onEdit, todayDate, onChanged }) => {
  const { message } = App.useApp();
  const [isActing, setIsActing] = useState(false);
  const [isSupplementOpen, setIsSupplementOpen] = useState(false);
  const [supplementMode, setSupplementMode] = useState<'absolute' | 'delta'>('absolute');
  const [supplementValue, setSupplementValue] = useState(0);
  const effectiveToday = todayDate || dayjs().format('YYYY-MM-DD');

  const config = task?.progressConfig;
  const isTime = config?.type === 'time';
  const unit = config?.unit || (isTime ? '分钟' : '次');
  const isDayTime = isTime && unit === DAY_UNIT;
  const projectStatus = task ? getProjectStatus(task, effectiveToday) : 'not_started';
  const projectKind = task ? getProjectKind(task) : 'stage';
  const totalBase = isTime ? (isDayTime ? config?.total || 0 : toMinutes(config?.total || 0, unit)) : config?.total || 0;
  const currentBase = task
    ? isTime
      ? isDayTime
        ? clampDaysCount(config?.currentCount || 0, task.startDate, effectiveToday)
        : Math.round(task.timeSpent || 0)
      : config?.unit === DAY_UNIT
        ? clampDaysCount(config?.currentCount || 0, task.startDate, effectiveToday)
        : config?.currentCount || 0
    : 0;
  const currentDisplay = isTime ? (isDayTime ? currentBase : fromMinutes(task?.timeSpent || 0, unit)) : currentBase;
  const percent = totalBase > 0 ? Math.min(100, Math.round((currentBase / totalBase) * 100)) : 0;

  const subText = useMemo(() => {
    if (!task) return '-';
    if (projectKind === 'continuous') return '持续型项目';
    if (task.startDate && task.endDate) return `${task.startDate} ~ ${task.endDate}`;
    return task.startDate || '-';
  }, [projectKind, task]);

  const persistTask = async (nextTask: Task, record?: Record<string, unknown>) => {
    const db = await getDB();
    const synced = syncProjectTask(nextTask, effectiveToday);
    const updatedTasks = db.tasks.map((item) => (item.id === nextTask.id ? { ...synced.task, updatedAt: new Date().toISOString() } : item));

    await updateDB('tasks', updatedTasks);
    if (record) {
      await updateDB('progressRecords', [...(db.progressRecords || []), record as any]);
    }

    if (synced.reopened) {
      message.info('项目已重新开始，可继续推进');
    }
    onChanged?.();
  };

  const handleDelete = async () => {
    if (!task) return;
    try {
      setIsActing(true);
      const db = await getDB();
      const updatedTasks = db.tasks.map((item) => (item.id === task.id ? { ...item, deletedAt: new Date().toISOString() } : item));
      await updateDB('tasks', updatedTasks);
      message.success('项目已移至回收站');
      onClose();
      onChanged?.();
    } finally {
      setIsActing(false);
    }
  };

  const handleOpenSupplement = () => {
    if (!task?.progressConfig) return;
    setSupplementMode('absolute');
    setSupplementValue(currentDisplay);
    setIsSupplementOpen(true);
  };

  const handleSubmitSupplement = async () => {
    if (!task?.progressConfig) return;
    try {
      setIsActing(true);
      const cfg = task.progressConfig;
      const nextValueBase = isDayTime ? Math.round(supplementValue) : isTime ? toMinutes(supplementValue, cfg.unit) : supplementValue;
      const nextBase = supplementMode === 'absolute' ? nextValueBase : currentBase + nextValueBase;
      const normalizedNext = isDayTime || cfg.unit === DAY_UNIT ? clampDaysCount(Math.max(0, nextBase), task.startDate, effectiveToday) : Math.max(0, nextBase);
      const delta = normalizedNext - currentBase;
      if (delta === 0) {
        setIsSupplementOpen(false);
        return;
      }

      const nextTask: Task = isDayTime
        ? { ...task, progressConfig: { ...cfg, currentCount: normalizedNext }, updatedAt: new Date().toISOString() }
        : isTime
          ? { ...task, timeSpent: normalizedNext, updatedAt: new Date().toISOString() }
          : { ...task, progressConfig: { ...cfg, currentCount: normalizedNext }, updatedAt: new Date().toISOString() };

      await persistTask(nextTask, {
        id: uuidv4(),
        taskId: task.id,
        date: effectiveToday,
        unitType: isDayTime ? 'day' : isTime ? 'minute' : cfg.unit === DAY_UNIT ? 'day' : 'count',
        delta,
        note: supplementMode === 'absolute' ? '修改累计' : '添加增量',
        source: 'detail',
        createdAt: new Date().toISOString(),
      });

      setIsSupplementOpen(false);
      message.success('补录成功');
    } finally {
      setIsActing(false);
    }
  };

  const handleCountQuickChange = async (nextCount: number) => {
    if (!task?.progressConfig) return;
    try {
      setIsActing(true);
      const nextTask = {
        ...task,
        progressConfig: { ...task.progressConfig, currentCount: Math.max(0, nextCount) },
        updatedAt: new Date().toISOString(),
      };
      await persistTask(nextTask, {
        id: uuidv4(),
        taskId: task.id,
        date: effectiveToday,
        unitType: task.progressConfig.unit === DAY_UNIT ? 'day' : 'count',
        delta: Math.max(0, nextCount) - currentBase,
        note: '修改累计',
        source: 'detail',
        createdAt: new Date().toISOString(),
      });
    } finally {
      setIsActing(false);
    }
  };

  if (!task) return null;

  return (
    <Modal
      open={open}
      onCancel={onClose}
      footer={null}
      width={760}
      destroyOnHidden
      styles={{
        body: {
          paddingTop: 36,
          paddingRight: 24,
          paddingBottom: 24,
          paddingLeft: 24,
        },
      }}
    >
      <div
        style={{
          background: 'var(--color-bg-container)',
          border: '1px solid var(--color-border-light)',
          borderRadius: 16,
          overflow: 'hidden',
        }}
      >
        <div style={{ padding: 20, borderBottom: '1px solid var(--color-border-light)' }}>
          <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 16 }}>
            <div style={{ minWidth: 0, flex: 1 }}>
              <Title level={4} style={{ margin: 0, color: 'var(--color-text-main)', wordBreak: 'break-word' }}>
                {task.title}
              </Title>
              <Space size={[8, 8]} wrap style={{ marginTop: 10 }}>
                <Tag color="geekblue">{PROJECT_KIND_META[projectKind].label}</Tag>
                <Tag color={PROJECT_STATUS_META[projectStatus].color}>{PROJECT_STATUS_META[projectStatus].label}</Tag>
                {projectKind === 'continuous' && <Tag color="blue">持续中</Tag>}
              </Space>
            </div>

            <Space wrap>
              <Button icon={<EditOutlined />} onClick={() => onEdit(task)}>
                编辑项目
              </Button>
              <Popconfirm
                title="确定删除此项目吗？"
                onConfirm={handleDelete}
                okText="删除"
                cancelText="取消"
                okButtonProps={{ danger: true, loading: isActing }}
              >
                <Button danger icon={<DeleteOutlined />} loading={isActing}>
                  删除
                </Button>
              </Popconfirm>
            </Space>
          </div>
        </div>

        <div style={{ padding: 20 }}>
          <Descriptions column={2} size="small">
            <Descriptions.Item label="项目状态">
              <Text aria-label="project-detail-status-text" style={{ color: 'var(--color-text-main)' }}>
                {PROJECT_STATUS_META[projectStatus].label}
              </Text>
            </Descriptions.Item>
            <Descriptions.Item label="时间范围">{subText}</Descriptions.Item>
            <Descriptions.Item label="当前进度">
              {currentDisplay} / {config?.total || 0} {unit}
            </Descriptions.Item>
            <Descriptions.Item label="更新时间">{task.updatedAt ? dayjs(task.updatedAt).format('YYYY-MM-DD HH:mm') : '-'}</Descriptions.Item>
          </Descriptions>

          <div style={{ marginTop: 24, padding: 16, background: 'var(--color-bg-subtle)', borderRadius: 12 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
              <Text strong>当前进度</Text>
              <Text type="secondary">
                {currentDisplay} / {config?.total || 0} {unit}
              </Text>
            </div>
            <Progress percent={percent} strokeColor={projectStatus === 'completed' ? '#52c41a' : 'var(--color-primary)'} />

            <div style={{ marginTop: 16, display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              {isTime ? (
                <Button icon={<ClockCircleOutlined />} onClick={handleOpenSupplement} aria-label="project-detail-supplement-trigger">
                  补录
                </Button>
              ) : (
                <Space>
                  <Button icon={<MinusOutlined />} onClick={() => void handleCountQuickChange(currentBase - 1)} disabled={currentBase <= 0} />
                  <InputNumber value={currentBase} onChange={(value) => void handleCountQuickChange(value || 0)} style={{ width: 80 }} />
                  <Button icon={<PlusOutlined />} onClick={() => void handleCountQuickChange(currentBase + 1)} />
                </Space>
              )}
            </div>
          </div>

          <Modal
            title="补录"
            open={isSupplementOpen}
            onCancel={() => setIsSupplementOpen(false)}
            onOk={() => void handleSubmitSupplement()}
            okText="确定"
            cancelText="取消"
            confirmLoading={isActing}
            destroyOnHidden
          >
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <Radio.Group value={supplementMode} onChange={(event) => setSupplementMode(event.target.value)}>
                <Radio value="absolute">修改累计</Radio>
                <Radio value="delta">添加增量</Radio>
              </Radio.Group>
              <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
                <div style={{ width: 96, color: 'var(--color-text-secondary)' }}>
                  {supplementMode === 'absolute' ? '新的累计' : '增加'}
                </div>
                <InputNumber value={supplementValue} onChange={(value) => setSupplementValue(value || 0)} style={{ flex: 1 }} />
                <div style={{ color: 'var(--color-text-secondary)' }}>{unit}</div>
              </div>
            </div>
          </Modal>

          <Divider style={{ margin: '16px 0' }} />

          <div>
            <Text style={{ color: 'var(--color-text-tertiary)' }}>项目说明</Text>
            <div style={{ marginTop: 10, border: '1px solid var(--color-border-light)', borderRadius: 12, overflow: 'hidden' }}>
              <MarkdownEditor value={task.description || ''} onChange={() => undefined} preview="preview" height={260} hideToolbar readOnly />
            </div>
          </div>
        </div>
      </div>
    </Modal>
  );
};

export default ProgressTaskInfoModal;
