import React, { useEffect, useMemo, useState } from 'react';
import {
  App,
  Button,
  Descriptions,
  Divider,
  Dropdown,
  InputNumber,
  Popconfirm,
  Progress,
  Space,
  Tag,
  Typography,
} from 'antd';
import { ClockCircleOutlined, DeleteOutlined, DownOutlined, EditOutlined, MinusOutlined, PlusOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import type { MenuProps } from 'antd';
import type { ProjectStatus, Task } from '../types';
import { applyTaskProgress } from '../commands/taskProgress';
import { saveTask, softDeleteTask } from '../commands/tasks';
import {
  applyManualProjectStatus,
  PROJECT_KIND_META,
  PROJECT_STATUS_META,
  getProjectKind,
  getProjectStatus,
} from '../services/projectRules';
import { resolveTaskProgressMetrics } from '../services/taskProgressMetrics';
import MarkdownEditor from './MarkdownEditor';
import GreenhouseSegmentedControl from './GreenhouseSegmentedControl';
import {
  GreenhouseModal,
  greenhouseModalFloatingPanelClassNames,
  type GreenhouseModalAction,
} from './greenhouse-modal';

const { Text, Title } = Typography;
const TEXT = {
  minuteUnit: '\u5206\u949f',
  countUnit: '\u6b21',
  continuousProject: '\u6301\u7eed\u578b\u9879\u76ee',
  continuousActive: '\u6301\u7eed\u4e2d',
  reopened: '\u9879\u76ee\u5df2\u91cd\u65b0\u5f00\u59cb\uff0c\u53ef\u7ee7\u7eed\u63a8\u8fdb',
  movedToTrash: '\u9879\u76ee\u5df2\u79fb\u81f3\u56de\u6536\u7ad9',
  editProject: '\u7f16\u8f91\u9879\u76ee',
  deleteProject: '\u5220\u9664\u9879\u76ee',
  deleteProjectConfirm: '\u786e\u5b9a\u5220\u9664\u6b64\u9879\u76ee\u5417\uff1f',
  projectStatus: '\u9879\u76ee\u72b6\u6001',
  changeProjectStatus: '\u5207\u6362\u9879\u76ee\u72b6\u6001',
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
  readonly?: boolean;
  stackLevel?: 1 | 2;
};

const ProgressTaskInfoModal: React.FC<Props> = ({
  open,
  task,
  onClose,
  onEdit,
  todayDate,
  onChanged,
  readonly = false,
  stackLevel = 1,
}) => {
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
  const progressMetrics = currentTask ? resolveTaskProgressMetrics(currentTask, effectiveToday) : null;
  const isTime = progressMetrics?.isTime ?? false;
  const unit = progressMetrics?.unit || (config?.type === 'time' ? TEXT.minuteUnit : TEXT.countUnit);
  const projectStatus = currentTask ? getProjectStatus(currentTask, effectiveToday) : 'not_started';
  const projectKind = currentTask ? getProjectKind(currentTask) : 'stage';
  const currentBase = progressMetrics?.currentBase ?? 0;
  const currentDisplay = progressMetrics?.currentDisplay ?? 0;
  const percent = progressMetrics?.percent ?? 0;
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
      skipSync?: boolean;
      successMessage?: string;
    },
  ) => {
    const persistedTask = { ...nextTask, updatedAt: new Date().toISOString() };
    await saveTask(persistedTask);
    setCurrentTask(persistedTask);

    if (options?.successMessage) {
      message.success(options.successMessage);
    }

    onChanged?.();
  };

  const handleDelete = async () => {
    if (!currentTask) return;
    try {
      setIsActing(true);
      await softDeleteTask(currentTask.id);
      message.success(TEXT.movedToTrash);
      onClose();
      onChanged?.();
    } finally {
      setIsActing(false);
    }
  };

  const handleStatusChange = async (nextStatus: ProjectStatus) => {
    if (!currentTask) return;
    if (readonly) return;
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
    if (readonly) return;
    if (!currentTask?.progressConfig) return;
    setSupplementMode('absolute');
    setSupplementValue(currentDisplay);
    setIsSupplementOpen(true);
  };

  const handleSubmitSupplement = async () => {
    if (!currentTask?.progressConfig) return;

    try {
      setIsActing(true);
      const result = await applyTaskProgress({
        taskId: currentTask.id,
        date: effectiveToday,
        mode: supplementMode,
        value: supplementValue,
        source: 'detail',
        absoluteNote: TEXT.editAbsolute,
        deltaNote: TEXT.editDelta,
      });
      if (!result.changed || !result.task) {
        setIsSupplementOpen(false);
        return;
      }

      setCurrentTask(result.task);
      if (result.reopened) {
        message.info(TEXT.reopened);
      }
      message.success(TEXT.supplementSuccess);
      onChanged?.();

      setIsSupplementOpen(false);
    } finally {
      setIsActing(false);
    }
  };

  const handleCountQuickChange = async (nextCount: number) => {
    if (!currentTask?.progressConfig) return;
    if (readonly) return;

    try {
      setIsActing(true);
      const result = await applyTaskProgress({
        taskId: currentTask.id,
        date: effectiveToday,
        mode: 'absolute',
        value: Math.max(0, nextCount),
        source: 'detail',
        absoluteNote: TEXT.editAbsolute,
      });
      if (!result.changed || !result.task) {
        return;
      }

      setCurrentTask(result.task);
      if (result.reopened) {
        message.info(TEXT.reopened);
      }
      onChanged?.();
    } finally {
      setIsActing(false);
    }
  };

  if (!currentTask || !config) return null;

  const headerActions: GreenhouseModalAction[] = readonly
    ? []
    : [
        {
          key: 'status',
          label: TEXT.changeProjectStatus,
          icon: <DownOutlined />,
          onClick: () => undefined,
          disabled: isActing,
          wrapButton: (button) => (
            <Dropdown
              key="project-status-dropdown"
              menu={statusMenu}
              trigger={['click']}
              placement="bottomRight"
              open={isStatusMenuOpen}
              onOpenChange={(nextOpen) => {
                if (!isActing) {
                  setIsStatusMenuOpen(nextOpen);
                }
              }}
              classNames={{ root: greenhouseModalFloatingPanelClassNames.dropdown }}
            >
              {button}
            </Dropdown>
          ),
        },
        {
          key: 'edit',
          label: TEXT.editProject,
          icon: <EditOutlined />,
          onClick: () => onEdit(currentTask),
        },
        {
          key: 'delete',
          label: TEXT.deleteProject,
          icon: <DeleteOutlined />,
          onClick: () => undefined,
          danger: true,
          loading: isActing,
          wrapButton: (button) => (
            <Popconfirm
              key="delete-confirm"
              title={TEXT.deleteProjectConfirm}
              onConfirm={handleDelete}
              okText={TEXT.deleteProject}
              cancelText={TEXT.cancel}
              okButtonProps={{ danger: true, loading: isActing }}
              classNames={{ root: greenhouseModalFloatingPanelClassNames.popconfirm }}
            >
              {button}
            </Popconfirm>
          ),
        },
      ];

  return (
    <GreenhouseModal
      open={open}
      title={currentTask.title}
      subtitle={readonly ? '只读查看' : undefined}
      onClose={onClose}
      kind="detail"
      size="standard"
      width={780}
      headerActions={headerActions}
      closeLabel="关闭详情"
      readonly={readonly}
      stackLevel={stackLevel}
      dataTestId="progress-task-greenhouse-modal"
      destroyOnHidden
    >
      <div className="progress-task-greenhouse">
        <div className="progress-task-greenhouse__summary">
          <div className="progress-task-greenhouse__summary-row">
            <div className="progress-task-greenhouse__title-group">
              <Title level={4} style={{ margin: 0, color: 'var(--color-text-main)', wordBreak: 'break-word' }}>
                {currentTask.title}
              </Title>
              <Space size={[8, 8]} wrap style={{ marginTop: 10 }}>
                <Tag color="geekblue">{PROJECT_KIND_META[projectKind].label}</Tag>
                <Tag color={PROJECT_STATUS_META[projectStatus].color}>{PROJECT_STATUS_META[projectStatus].label}</Tag>
                {projectKind === 'continuous' && <Tag color="blue">{TEXT.continuousActive}</Tag>}
              </Space>
            </div>
          </div>
        </div>

        <div className="progress-task-greenhouse__content">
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
                <span
                  className="project-detail-status-pill"
                  style={{
                    color: statusButtonMeta.accent,
                    borderColor: statusButtonMeta.border,
                    background: statusButtonMeta.background,
                  }}
                >
                  <span
                    className="project-detail-status-btn__dot"
                    style={{ background: statusButtonMeta.accent }}
                  />
                  {PROJECT_STATUS_META[projectStatus].label}
                </span>
              </div>
            </Descriptions.Item>
            <Descriptions.Item label={TEXT.dateRange}>{subText}</Descriptions.Item>
            <Descriptions.Item label={TEXT.currentProgress}>
              {currentDisplay} / {(progressMetrics?.totalDisplay ?? config?.total ?? 0)} {unit}
            </Descriptions.Item>
            <Descriptions.Item label={TEXT.updatedAt}>
              {currentTask.updatedAt ? dayjs(currentTask.updatedAt).format('YYYY-MM-DD HH:mm') : '-'}
            </Descriptions.Item>
          </Descriptions>

          <div className="progress-task-greenhouse__progress">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
              <Text strong>{TEXT.currentProgress}</Text>
              <Text type="secondary">
                {currentDisplay} / {(progressMetrics?.totalDisplay ?? config?.total ?? 0)} {unit}
              </Text>
            </div>
            <Progress percent={percent} strokeColor={projectStatus === 'completed' ? '#52c41a' : 'var(--color-primary)'} />

            {!readonly && (
              <div className="progress-task-greenhouse__progress-actions">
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
            )}
          </div>

          <GreenhouseModal
            title={TEXT.supplement}
            open={isSupplementOpen}
            onClose={() => setIsSupplementOpen(false)}
            kind="form"
            size="compact"
            width={520}
            fixedFooter
            footer={(
              <div className="progress-task-supplement-greenhouse__footer-actions">
                <Button aria-label="progress-task-supplement-cancel" onClick={() => setIsSupplementOpen(false)}>
                  {TEXT.cancel}
                </Button>
                <Button
                  type="primary"
                  aria-label="progress-task-supplement-confirm"
                  loading={isActing}
                  onClick={() => void handleSubmitSupplement()}
                >
                  {TEXT.confirm}
                </Button>
              </div>
            )}
            dataTestId="progress-task-supplement-greenhouse-modal"
            closeLabel="关闭补录"
            stackLevel={2}
            destroyOnHidden
          >
            <div className="progress-task-supplement-greenhouse">
              <GreenhouseSegmentedControl
                options={[
                  { value: 'absolute', label: TEXT.editAbsolute },
                  { value: 'delta', label: TEXT.editDelta },
                ]}
                value={supplementMode}
                onChange={setSupplementMode}
                ariaLabel="补录方式"
                className="progress-task-supplement-greenhouse__modes"
                testId="progress-task-supplement-mode-switch"
              />
              <div className="progress-task-supplement-greenhouse__row">
                <div className="progress-task-supplement-greenhouse__label">
                  {supplementMode === 'absolute' ? TEXT.newTotal : TEXT.increment}
                </div>
                <InputNumber value={supplementValue} onChange={(value) => setSupplementValue(value || 0)} style={{ flex: 1 }} />
                <div className="progress-task-supplement-greenhouse__unit">{unit}</div>
              </div>
            </div>
          </GreenhouseModal>

          <Divider style={{ margin: '16px 0' }} />

          <div>
            <Text style={{ color: 'var(--color-text-tertiary)' }}>{TEXT.projectDescription}</Text>
            <div className="progress-task-greenhouse__description">
              <MarkdownEditor value={currentTask.description || ''} onChange={() => undefined} preview="preview" height={260} hideToolbar readOnly />
            </div>
          </div>
        </div>
      </div>
    </GreenhouseModal>
  );
};

export default ProgressTaskInfoModal;
