import React from 'react';
import { FigmaIcon } from '../../components/design-system';
import { DSTodoCheck } from '../../components/design-system';
import type { FocusHabitView, FocusTaskView } from './types';

export interface FocusTargetRowProps {
  task?: FocusTaskView;
  habit?: FocusHabitView;
  selected: boolean;
  onSelect: () => void;
  onComplete?: () => void;
  onIncrement?: () => void;
  onStartFocus: () => void;
  onOpenDetail?: () => void;
}

/**
 * 原型 .focus-target-flat-row（原型 9827-9902）：
 * 4 列网格（色条 / 文案 / hover 操作组 / 勾选框）；决策 F-3 在 hover 组并入详情与计次。
 */
export const FocusTargetRow: React.FC<FocusTargetRowProps> = ({
  task,
  habit,
  selected,
  onSelect,
  onComplete,
  onIncrement,
  onStartFocus,
  onOpenDetail,
}) => {
  const completed = task ? task.completed : Boolean(habit?.completed);
  const title = task?.title ?? habit?.title ?? '';
  // 原型 30771：副行 = `${scene} · 预估 ${estMinutes ?? 25} 分钟`
  const sceneMeta = task
    ? [
      task.scene,
      `预估 ${task.estimatedMinutes ?? 25} 分钟`,
    ].filter(Boolean).join(' · ')
    : undefined;
  const subtitle = task
    ? (sceneMeta || task.timeLabel)
    : habit?.type === 'count'
      ? `${habit.currentValue}/${habit.goal ?? 1} ${habit.unit ?? ''}`.trim()
      : habit?.unit;
  const startTitle = habit?.type === 'time' ? `开始${title}专注` : '开始专注';

  return (
    <div
      className={`focus-target-flat-row${selected ? ' is-selected' : ''}${completed ? ' is-done' : ''}`}
      data-testid={task ? 'focus-target-task' : 'focus-target-habit'}
      onClick={onSelect}
    >
      <span
        className="focus-target-flat-row__bar"
        style={{ background: task?.sourceTask.color || 'var(--lm-paper-accent)' }}
        aria-hidden="true"
      />
      <span className="focus-target-flat-row__copy">
        <strong>{title}</strong>
        {subtitle ? <span>{subtitle}</span> : null}
      </span>
      <span className="focus-target-flat-row__actions">
        {onOpenDetail ? (
          <button
            type="button"
            className="focus-target-flat-row__extra"
            title="查看详情"
            aria-label="查看详情"
            onClick={(event) => {
              event.stopPropagation();
              onOpenDetail();
            }}
          >
            <FigmaIcon name="file-text" size={11} aria-hidden={true} />
          </button>
        ) : null}
        {onIncrement ? (
          <button
            type="button"
            className="focus-target-flat-row__extra"
            title="+1"
            aria-label="+1"
            onClick={(event) => {
              event.stopPropagation();
              onIncrement();
            }}
          >
            <FigmaIcon name="plus" size={11} aria-hidden={true} />
          </button>
        ) : null}
        <button
          type="button"
          className="focus-target-flat-row__play"
          title={startTitle}
          aria-label={startTitle}
          onClick={(event) => {
            event.stopPropagation();
            onStartFocus();
          }}
        >
          <FigmaIcon name="play" size={11} aria-hidden={true} />
        </button>
      </span>
      {task || habit?.type === 'boolean' ? (
        <DSTodoCheck
          finished={completed}
          size="sm"
          aria-label={completed ? '标记为未完成' : '完成任务'}
          onToggle={() => {
            if (onComplete) onComplete();
          }}
        />
      ) : habit?.type === 'count' ? (
        <span className="focus-target-flat-row__count">
          {habit.currentValue}/{habit.goal ?? 1}
        </span>
      ) : null}
    </div>
  );
};
