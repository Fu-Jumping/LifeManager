import React, { useMemo, useState } from 'react';
import { Button, InputNumber, Popover, Progress, Segmented, Space, Tag, Typography, message } from 'antd';
import { ClockCircleOutlined, EditOutlined, MinusOutlined, PlayCircleFilled, PlusOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import type { ProgressRecord, Task } from '../types';
import { applyTaskProgress } from '../commands/taskProgress';
import {
  PROJECT_KIND_META,
  PROJECT_STATUS_META,
  getProjectKind,
  getProjectStatus,
} from '../services/projectRules';
import { resolveTaskProgressMetrics } from '../services/taskProgressMetrics';
import GreenhouseSegmentedControl from './GreenhouseSegmentedControl';
import { greenhouseModalFloatingPanelClassNames } from './greenhouse-modal';
import { PaperPopover } from './paper/Paper';
import './ProgressTaskItem.css';

const { Text } = Typography;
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
  progressSource?: NonNullable<ProgressRecord['source']>;
  compact?: boolean;
  appearance?: 'greenhouse' | 'paper';
}

const ProgressTaskItem: React.FC<ProgressTaskItemProps> = ({
  task,
  onUpdate,
  onStartFocus,
  progressSource = 'daily',
  compact = false,
  appearance = 'greenhouse',
}) => {
  const [isEditOpen, setIsEditOpen] = useState(false);
  const [editValue, setEditValue] = useState<number>(0);
  const [editMode, setEditMode] = useState<'absolute' | 'delta'>('absolute');
  const InlinePopover = appearance === 'paper' ? PaperPopover : Popover;
  const editorClassName = appearance === 'paper'
    ? 'progress-task-inline-editor-paper'
    : 'progress-task-inline-editor-greenhouse';

  const config = task.progressConfig;
  const today = dayjs().format('YYYY-MM-DD');
  const metrics = resolveTaskProgressMetrics(task, today);
  const projectStatus = getProjectStatus(task, today);
  const projectKind = getProjectKind(task);
  const unit = metrics?.unit || (config?.type === 'time' ? '\u5206\u949f' : '\u6b21');
  const totalDisplay = metrics?.totalDisplay ?? config?.total ?? 100;
  const currentBase = metrics?.currentBase ?? 0;
  const currentDisplay = metrics?.currentDisplay ?? 0;
  const percent = metrics?.percent ?? 0;
  const isCompleted = projectStatus === 'completed';
  const isOverdue =
    projectKind === 'stage' &&
    !!task.endDate &&
    dayjs(today).isAfter(dayjs(task.endDate), 'day') &&
    projectStatus === 'in_progress';

  const statusMeta = PROJECT_STATUS_META[projectStatus];
  const modeOptions = [
    { value: 'absolute' as const, label: TEXT.editAbsolute },
    { value: 'delta' as const, label: TEXT.editDelta },
  ];

  const subText = useMemo(() => {
    if (projectKind === 'continuous') return '\u6301\u7eed\u4e2d';
    if (isOverdue) return '\u5ef6\u671f\u8fdb\u884c\u4e2d';
    if (task.startDate && task.endDate) {
      return `${dayjs(task.startDate).format('MM-DD')} - ${dayjs(task.endDate).format('MM-DD')}`;
    }
    return task.startDate ? `${dayjs(task.startDate).format('MM-DD')} \u5f00\u59cb` : '';
  }, [isOverdue, projectKind, task.endDate, task.startDate]);

  const handleUpdateProgress = async (opts: { mode: 'absolute' | 'delta'; value: number }) => {
    const result = await applyTaskProgress({
      taskId: task.id,
      date: today,
      mode: opts.mode,
      value: opts.value,
      source: progressSource,
      absoluteNote: TEXT.editAbsolute,
      deltaNote: TEXT.editDelta,
    });
    if (!result.changed) return;

    if (result.reopened) {
      message.info('\u9879\u76ee\u5df2\u91cd\u65b0\u5f00\u59cb\uff0c\u53ef\u7ee7\u7eed\u63a8\u8fdb');
    }
    onUpdate();
  };

  const openEditor = () => {
    setEditMode('absolute');
    setEditValue(currentDisplay);
    setIsEditOpen(true);
  };

  return (
    <div
      className={`progress-task-item${compact ? ' progress-task-item--compact' : ''}`}
      style={compact ? undefined : {
        padding: compact ? 0 : '12px 16px',
        background: compact ? 'transparent' : (isCompleted ? 'rgba(255,255,255,0.04)' : 'var(--color-bg-elevated)'),
        borderRadius: compact ? 0 : 12,
        marginBottom: compact ? 0 : 8,
        border: compact ? '0' : (isCompleted ? '1px solid rgba(255,255,255,0.1)' : '1px solid var(--color-border-light)'),
        opacity: isCompleted ? 0.8 : 1,
      }}
    >
      {!compact ? <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 8 }}>
        <div style={{ position: 'relative', width: 32, height: 32, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
          <Progress type="circle" percent={percent} size={32} showInfo={false} strokeColor={isCompleted ? '#52c41a' : 'var(--color-primary)'} />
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
      </div> : null}

      <div className="progress-task-item__actions" style={compact ? undefined : { display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
        {metrics?.isTime ? (
          <Space className="progress-task-item__time-actions">
            <Button size="small" icon={<PlayCircleFilled style={{ color: 'var(--color-primary)' }} />} onClick={() => onStartFocus(task)} disabled={isCompleted}>
              {TEXT.start}
            </Button>
            <InlinePopover
              classNames={appearance === 'paper' ? undefined : { root: greenhouseModalFloatingPanelClassNames.tooltip }}
              content={
                <div className={`${editorClassName} ${editorClassName}--time`}>
                  {appearance === 'paper' ? (
                    <div className="progress-task-inline-editor-paper__modes" data-testid="progress-task-inline-edit-mode-switch">
                      <Segmented
                        block
                        options={modeOptions}
                        value={editMode}
                        onChange={setEditMode}
                        aria-label="补录方式"
                      />
                    </div>
                  ) : (
                    <GreenhouseSegmentedControl
                      options={modeOptions}
                      value={editMode}
                      onChange={setEditMode}
                      ariaLabel="补录方式"
                      className="progress-task-inline-editor-greenhouse__modes"
                      testId="progress-task-inline-edit-mode-switch"
                    />
                  )}
                  <div className={`${editorClassName}__row`}>
                    <InputNumber value={editValue} onChange={(value) => setEditValue(value || 0)} style={{ width: '100%' }} />
                  </div>
                  <Button
                    type="primary"
                    className={`${editorClassName}__actions`}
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
            </InlinePopover>
          </Space>
        ) : (
          <Space.Compact className="progress-task-item__count-actions" size="small">
            <Button aria-label={`减少${task.title}进度`} icon={<MinusOutlined />} onClick={() => void handleUpdateProgress({ mode: 'delta', value: -1 })} disabled={currentBase <= 0} />
            <InlinePopover
              classNames={appearance === 'paper' ? undefined : { root: greenhouseModalFloatingPanelClassNames.tooltip }}
              content={
                <div className={`${editorClassName} ${editorClassName}--count`}>
                  <div className={`${editorClassName}__row`}>
                    <InputNumber value={editValue} onChange={(value) => setEditValue(value || 0)} />
                    <Button
                      type="primary"
                      className={`${editorClassName}__actions`}
                      onClick={() => {
                        void handleUpdateProgress({ mode: editMode, value: editValue });
                        setIsEditOpen(false);
                      }}
                    >
                      {TEXT.confirm}
                    </Button>
                  </div>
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
              <Button aria-label={`修改${task.title}进度`} icon={<EditOutlined />} />
            </InlinePopover>
            <Button aria-label={`增加${task.title}进度`} icon={<PlusOutlined />} onClick={() => void handleUpdateProgress({ mode: 'delta', value: 1 })} />
          </Space.Compact>
        )}
      </div>
    </div>
  );
};

export default ProgressTaskItem;
