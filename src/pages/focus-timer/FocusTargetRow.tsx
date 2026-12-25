import React from 'react';
import { FigmaIcon, DSTodoCheck } from '../../components/design-system';
import { getSceneLabel, TASK_SCENES } from '../../utils/constants';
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
  const sceneLabel = task?.scene
    ? (Object.prototype.hasOwnProperty.call(TASK_SCENES, task.scene)
        ? getSceneLabel(task.scene)
        : task.scene)
    : undefined;
  const sceneMeta = task
    ? [
      sceneLabel,
      `预估 ${task.estimatedMinutes ?? 25} 分钟`,
    ].filter(Boolean).join(' · ')
    : undefined;
  const isQuantitativeHabit = habit?.type === 'count' || habit?.type === 'time';
  const subtitle = task
    ? sceneMeta
    : isQuantitativeHabit
      ? `${habit.currentValue}/${habit.goal ?? 1} ${habit.unit ?? ''}`.trim()
      : habit?.unit;
  const fullTaskSubtitle = task
    ? [task.timeLabel, sceneMeta].filter(Boolean).join(' · ')
    : subtitle;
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
      <span
        className="focus-target-flat-row__copy"
        role="button"
        tabIndex={0}
        aria-pressed={selected}
        aria-label={`选择${title}`}
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            onSelect();
          }
        }}
      >
        <strong title={title}>{title}</strong>
        {fullTaskSubtitle ? (
          <span className="focus-target-flat-row__meta" title={fullTaskSubtitle}>
            {task?.timeLabel && sceneMeta ? (
              <>
                <span>{task.timeLabel}</span>
                <span aria-hidden="true"> · </span>
                <span>{sceneMeta}</span>
              </>
            ) : (
              fullTaskSubtitle
            )}
          </span>
        ) : null}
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
        <span onClick={(event) => event.stopPropagation()}>
          <DSTodoCheck
            finished={completed}
            size="sm"
            aria-label={completed ? '标记为未完成' : '完成任务'}
            onToggle={() => {
              if (onComplete) onComplete();
            }}
          />
        </span>
      ) : isQuantitativeHabit ? (
        <span className="focus-target-flat-row__count">
          {habit.currentValue}/{habit.goal ?? 1}
        </span>
      ) : null}
    </div>
  );
};
