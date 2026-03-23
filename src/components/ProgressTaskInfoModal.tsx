import React, { useEffect, useMemo, useState } from 'react';
import {
  App,
  Button,
  Descriptions,
  Divider,
  Dropdown,
  InputNumber,
  Modal,
  Popconfirm,
  Progress,
  Radio,
  Space,
  Tag,
  Typography,
} from 'antd';
import { ClockCircleOutlined, DeleteOutlined, DownOutlined, EditOutlined, MinusOutlined, PlusOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import { v4 as uuidv4 } from 'uuid';
import type { MenuProps } from 'antd';
import type { ProjectStatus, Task } from '../types';
import { getDB, updateDB } from '../services/db';
import {
  applyManualProjectStatus,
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
const DAY_UNIT = '\u5929';
const TEXT = {
  minuteUnit: '\u5206\u949f',
  countUnit: '\u6b21',
  continuousProject: '\u6301\u7eed\u578b\u9879\u76ee',
  continuousActive: '\u6301\u7eed\u4e2d',
  reopened: '\u9879\u76ee\u5df2\u91cd\u65b0\u5f00\u59cb\uff0c\u53ef\u7ee7\u7eed\u63a8\u8fdb',
  movedToTrash: '\u9879\u76ee\u5df2\u79fb\u81f3\u56de\u6536\u7ad9',
  editProject: '\u7f16\u8f91\u9879\u76ee',
  deleteProject: '\u5220\u9664',
  deleteProjectConfirm: '\u786e\u5b9a\u5220\u9664\u6b64\u9879\u76ee\u5417\uff1f',
  projectStatus: '\u9879\u76ee\u72b6\u6001',
  dateRange: '\u65f6\u95f4\u8303\u56f4',
  currentProgress: '\u5f53\u524d\u8fdb\u5ea6',
  updatedAt: '\u66f4\u65b0\u65f6\u95f4',
  supplement: '\u8865\u5f55',
  supplementSuccess: '\u8865\u5f55\u6210\u529f',
  editAbsolute: '\u4fee\u6539\u7d2f\u8ba1',
  editDelta: '\u6dfb\u52a0\u589e\u91cf',
  newTotal: '\u65b0\u7684\u7d2f\u8ba1',
  increment: '\u589e\u52a0',
  confirm: '\u786e\u5b9a',
  cancel: '\u53d6\u6d88',
  projectDescription: '\u9879\u76ee\u8bf4\u660e',
};

const PROJECT_STATUS_BUTTON_META: Record<ProjectStatus, { accent: string; border: string; background: string }> = {
  not_started: {
    accent: 'var(--color-text-secondary)',
    border: 'var(--color-border)',
    background: 'color-mix(in srgb, var(--color-bg-container), transparent 4%)',
  },
  in_progress: {
    accent: 'var(--color-primary)',
    border: 'color-mix(in srgb, var(--color-primary), transparent 56%)',
    background: 'color-mix(in srgb, var(--color-primary), transparent 91%)',
  },
  paused: {
    accent: '#d48806',
    border: 'color-mix(in srgb, #faad14, transparent 48%)',
    background: 'color-mix(in srgb, #faad14, transparent 90%)',
  },
  completed: {
    accent: '#389e0d',
    border: 'color-mix(in srgb, #52c41a, transparent 52%)',
    background: 'color-mix(in srgb, #52c41a, transparent 90%)',
  },
};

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
  const [currentTask, setCurrentTask] = useState<Task | null>(task);
  const [isActing, setIsActing] = useState(false);
  const [isStatusMenuOpen, setIsStatusMenuOpen] = useState(false);
  const [isSupplementOpen, setIsSupplementOpen] = useState(false);
  const [supplementMode, setSupplementMode] = useState<'absolute' | 'delta'>('absolute');
  const [supplementValue, setSupplementValue] = useState(0);

  const effectiveToday = todayDate || dayjs().format('YYYY-MM-DD');

  useEffect(() => {
    setCurrentTask(task);
    setIsStatusMenuOpen(false);
    setIsSupplementOpen(false);
  }, [open, task]);

  const config = currentTask?.progressConfig;
  const isTime = config?.type === 'time';
  const unit = config?.unit || (isTime ? TEXT.minuteUnit : TEXT.countUnit);
  const isDayTime = isTime && unit === DAY_UNIT;
  const projectStatus = currentTask ? getProjectStatus(currentTask, effectiveToday) : 'not_started';
  const projectKind = currentTask ? getProjectKind(currentTask) : 'stage';
  const totalBase = isTime ? (isDayTime ? config?.total || 0 : toMinutes(config?.total || 0, unit)) : config?.total || 0;
  const currentBase = currentTask
    ? isTime
      ? isDayTime
        ? clampDaysCount(config?.currentCount || 0, currentTask.startDate, effectiveToday)
        : Math.round(currentTask.timeSpent || 0)
      : config?.unit === DAY_UNIT
        ? clampDaysCount(config?.currentCount || 0, currentTask.startDate, effectiveToday)
        : config?.currentCount || 0
    : 0;
  const currentDisplay = isTime ? (isDayTime ? currentBase : fromMinutes(currentTask?.timeSpent || 0, unit)) : currentBase;
  const percent = totalBase > 0 ? Math.min(100, Math.round((currentBase / totalBase) * 100)) : 0;
  const statusButtonMeta = PROJECT_STATUS_BUTTON_META[projectStatus];

  const statusMenuItems: MenuProps['items'] = (Object.keys(PROJECT_STATUS_META) as ProjectStatus[]).map((status) => ({
    key: status,
    label: (
      <span className="project-status-menu-label">
        <span
          className="project-status-menu-dot"
          style={{ background: PROJECT_STATUS_BUTTON_META[status].accent }}
        />
        {PROJECT_STATUS_META[status].label}
      </span>
    ),
  }));

  const statusMenu: MenuProps = {
    selectable: true,
    selectedKeys: [projectStatus],
    items: statusMenuItems,
    onClick: ({ key }) => {
      setIsStatusMenuOpen(false);
      void handleStatusChange(key as ProjectStatus);
    },
  };

  const subText = useMemo(() => {
    if (!currentTask) return '-';
    if (projectKind === 'continuous') return TEXT.continuousProject;
    if (currentTask.startDate && currentTask.endDate) return `${currentTask.startDate} ~ ${currentTask.endDate}`;
    return currentTask.startDate || '-';
  }, [currentTask, projectKind]);

  const persistTask = async (
    nextTask: Task,
    options?: {
      record?: Record<string, unknown>;
      skipSync?: boolean;
      successMessage?: string;
    },
  ) => {
    const db = await getDB();
    const syncResult = options?.skipSync ? { task: nextTask, reopened: false } : syncProjectTask(nextTask, effectiveToday);
    const persistedTask = { ...syncResult.task, updatedAt: new Date().toISOString() };
    const updatedTasks = db.tasks.map((item) => (item.id === persistedTask.id ? persistedTask : item));

    await updateDB('tasks', updatedTasks);
    if (options?.record) {
      await updateDB('progressRecords', [...(db.progressRecords || []), options.record as any]);
    }

    setCurrentTask(persistedTask);

    if (syncResult.reopened) {
      message.info(TEXT.reopened);
    }
    if (options?.successMessage) {
      message.success(options.successMessage);
    }

    onChanged?.();
  };

  const handleDelete = async () => {
    if (!currentTask) return;
    try {
      setIsActing(true);
      const db = await getDB();
      const updatedTasks = db.tasks.map((item) =>
        item.id === currentTask.id ? { ...item, deletedAt: new Date().toISOString() } : item,
      );
      await updateDB('tasks', updatedTasks);
      message.success(TEXT.movedToTrash);
      onClose();
      onChanged?.();
    } finally {
      setIsActing(false);
    }
  };

  const handleStatusChange = async (nextStatus: ProjectStatus) => {
    if (!currentTask) return;
    if (nextStatus === projectStatus) {
      setIsStatusMenuOpen(false);
      return;
    }

    try {
      setIsActing(true);
      const nextTask = applyManualProjectStatus(currentTask, nextStatus, effectiveToday);
      await persistTask(nextTask, { skipSync: true });
    } finally {
      setIsActing(false);
    }
  };

  const handleOpenSupplement = () => {
    if (!currentTask?.progressConfig) return;
    setSupplementMode('absolute');
    setSupplementValue(currentDisplay);
    setIsSupplementOpen(true);
  };

  const handleSubmitSupplement = async () => {
    if (!currentTask?.progressConfig) return;

    try {
      setIsActing(true);
      const cfg = currentTask.progressConfig;
      const nextValueBase = isDayTime ? Math.round(supplementValue) : isTime ? toMinutes(supplementValue, cfg.unit) : supplementValue;
      const nextBase = supplementMode === 'absolute' ? nextValueBase : currentBase + nextValueBase;
      const normalizedNext =
        isDayTime || cfg.unit === DAY_UNIT
          ? clampDaysCount(Math.max(0, nextBase), currentTask.startDate, effectiveToday)
          : Math.max(0, nextBase);
      const delta = normalizedNext - currentBase;
      if (delta === 0) {
        setIsSupplementOpen(false);
        return;
      }

      const nextTask: Task = isDayTime
        ? { ...currentTask, progressConfig: { ...cfg, currentCount: normalizedNext }, updatedAt: new Date().toISOString() }
        : isTime
          ? { ...currentTask, timeSpent: normalizedNext, updatedAt: new Date().toISOString() }
          : { ...currentTask, progressConfig: { ...cfg, currentCount: normalizedNext }, updatedAt: new Date().toISOString() };

      await persistTask(nextTask, {
        record: {
          id: uuidv4(),
          taskId: currentTask.id,
          date: effectiveToday,
          unitType: isDayTime ? 'day' : isTime ? 'minute' : cfg.unit === DAY_UNIT ? 'day' : 'count',
          delta,
          note: supplementMode === 'absolute' ? TEXT.editAbsolute : TEXT.editDelta,
          source: 'detail',
          createdAt: new Date().toISOString(),
        },
        successMessage: TEXT.supplementSuccess,
      });

      setIsSupplementOpen(false);
    } finally {
      setIsActing(false);
    }
  };

  const handleCountQuickChange = async (nextCount: number) => {
    if (!currentTask?.progressConfig) return;

    try {
      setIsActing(true);
      const nextTask = {
        ...currentTask,
        progressConfig: { ...currentTask.progressConfig, currentCount: Math.max(0, nextCount) },
        updatedAt: new Date().toISOString(),
      };

      await persistTask(nextTask, {
        record: {
          id: uuidv4(),
          taskId: currentTask.id,
          date: effectiveToday,
          unitType: currentTask.progressConfig.unit === DAY_UNIT ? 'day' : 'count',
          delta: Math.max(0, nextCount) - currentBase,
          note: TEXT.editAbsolute,
          source: 'detail',
          createdAt: new Date().toISOString(),
        },
      });
    } finally {
      setIsActing(false);
    }
  };

  if (!currentTask || !config) return null;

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
                {currentTask.title}
              </Title>
              <Space size={[8, 8]} wrap style={{ marginTop: 10 }}>
                <Tag color="geekblue">{PROJECT_KIND_META[projectKind].label}</Tag>
                <Tag color={PROJECT_STATUS_META[projectStatus].color}>{PROJECT_STATUS_META[projectStatus].label}</Tag>
                {projectKind === 'continuous' && <Tag color="blue">{TEXT.continuousActive}</Tag>}
              </Space>
            </div>

            <Space wrap>
              <Button icon={<EditOutlined />} onClick={() => onEdit(currentTask)}>
                {TEXT.editProject}
              </Button>
              <Popconfirm
                title={TEXT.deleteProjectConfirm}
                onConfirm={handleDelete}
                okText={TEXT.deleteProject}
                cancelText={TEXT.cancel}
                okButtonProps={{ danger: true, loading: isActing }}
              >
                <Button danger icon={<DeleteOutlined />} loading={isActing}>
                  {TEXT.deleteProject}
                </Button>
              </Popconfirm>
            </Space>
          </div>
        </div>

        <div style={{ padding: 20 }}>
          <Descriptions column={2} size="small">
            <Descriptions.Item
              label={<span className="project-detail-status-label">{TEXT.projectStatus}</span>}
              classNames={{
                label: 'project-detail-status-item-label',
                content: 'project-detail-status-item-content',
              }}
              styles={{
                label: { verticalAlign: 'middle' },
                content: { verticalAlign: 'middle' },
              }}
            >
              <div className="project-detail-status-cell">
                <Dropdown
                  menu={statusMenu}
                  trigger={['click']}
                  placement="bottomLeft"
                  open={isStatusMenuOpen}
                  onOpenChange={(nextOpen) => {
                    if (!isActing) {
                      setIsStatusMenuOpen(nextOpen);
                    }
                  }}
                >
                  <Button
                    className={`project-detail-status-btn${isStatusMenuOpen ? ' project-detail-status-btn--open' : ''}`}
                    size="small"
                    shape="round"
                    aria-label="project-detail-status-trigger"
                    disabled={isActing}
                    style={{
                      color: statusButtonMeta.accent,
                      borderColor: statusButtonMeta.border,
                      background: statusButtonMeta.background,
                    }}
                    title={TEXT.projectStatus}
                  >
                    <span className="project-detail-status-btn__content">
                      <span
                        className="project-detail-status-btn__dot"
                        style={{ background: statusButtonMeta.accent }}
                      />
                      <span>{PROJECT_STATUS_META[projectStatus].label}</span>
                      <DownOutlined className="project-detail-status-btn__arrow" />
                    </span>
                  </Button>
                </Dropdown>
              </div>
            </Descriptions.Item>
            <Descriptions.Item label={TEXT.dateRange}>{subText}</Descriptions.Item>
            <Descriptions.Item label={TEXT.currentProgress}>
              {currentDisplay} / {config.total || 0} {unit}
            </Descriptions.Item>
            <Descriptions.Item label={TEXT.updatedAt}>
              {currentTask.updatedAt ? dayjs(currentTask.updatedAt).format('YYYY-MM-DD HH:mm') : '-'}
            </Descriptions.Item>
          </Descriptions>

          <div style={{ marginTop: 24, padding: 16, background: 'var(--color-bg-subtle)', borderRadius: 12 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
              <Text strong>{TEXT.currentProgress}</Text>
              <Text type="secondary">
                {currentDisplay} / {config.total || 0} {unit}
              </Text>
            </div>
            <Progress percent={percent} strokeColor={projectStatus === 'completed' ? '#52c41a' : 'var(--color-primary)'} />

            <div style={{ marginTop: 16, display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              {isTime ? (
                <Button icon={<ClockCircleOutlined />} onClick={handleOpenSupplement} aria-label="project-detail-supplement-trigger">
                  {TEXT.supplement}
                </Button>
              ) : (
                <Space>
                  <Button
                    icon={<MinusOutlined />}
                    onClick={() => void handleCountQuickChange(currentBase - 1)}
                    disabled={currentBase <= 0 || isActing}
                  />
                  <InputNumber
                    value={currentBase}
                    onChange={(value) => void handleCountQuickChange(value || 0)}
                    style={{ width: 80 }}
                    disabled={isActing}
                  />
                  <Button icon={<PlusOutlined />} onClick={() => void handleCountQuickChange(currentBase + 1)} disabled={isActing} />
                </Space>
              )}
            </div>
          </div>

          <Modal
            title={TEXT.supplement}
            open={isSupplementOpen}
            onCancel={() => setIsSupplementOpen(false)}
            onOk={() => void handleSubmitSupplement()}
            okText={TEXT.confirm}
            cancelText={TEXT.cancel}
            confirmLoading={isActing}
            destroyOnHidden
          >
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <Radio.Group value={supplementMode} onChange={(event) => setSupplementMode(event.target.value)}>
                <Radio value="absolute">{TEXT.editAbsolute}</Radio>
                <Radio value="delta">{TEXT.editDelta}</Radio>
              </Radio.Group>
              <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
                <div style={{ width: 96, color: 'var(--color-text-secondary)' }}>
                  {supplementMode === 'absolute' ? TEXT.newTotal : TEXT.increment}
                </div>
                <InputNumber value={supplementValue} onChange={(value) => setSupplementValue(value || 0)} style={{ flex: 1 }} />
                <div style={{ color: 'var(--color-text-secondary)' }}>{unit}</div>
              </div>
            </div>
          </Modal>

          <Divider style={{ margin: '16px 0' }} />

          <div>
            <Text style={{ color: 'var(--color-text-tertiary)' }}>{TEXT.projectDescription}</Text>
            <div style={{ marginTop: 10, border: '1px solid var(--color-border-light)', borderRadius: 12, overflow: 'hidden' }}>
              <MarkdownEditor value={currentTask.description || ''} onChange={() => undefined} preview="preview" height={260} hideToolbar readOnly />
            </div>
          </div>
        </div>
      </div>
    </Modal>
  );
};

export default ProgressTaskInfoModal;
