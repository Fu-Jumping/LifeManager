import React from 'react';
import { figmaGreenhouseAssetGroups, figmaGreenhouseAssets } from '../../assets/figma-greenhouse/figmaAssetManifest';
import type { Habit } from '../../types';

export interface FocusTargetRowProps {
  title: string;
  subtitle?: string;
  kind: 'task' | 'habit';
  completed?: boolean;
  countValue?: number;
  countGoal?: number;
  habitType?: Habit['type'];
  onComplete?: () => void;
  onIncrement?: () => void;
  onStartFocus: () => void;
  onOpenDetail?: () => void;
}

const focusAssets = figmaGreenhouseAssets.focus;
const focusGroups = figmaGreenhouseAssetGroups.focus;

export const FocusTargetRow: React.FC<FocusTargetRowProps> = ({
  title,
  subtitle,
  kind,
  completed = false,
  countValue,
  countGoal,
  habitType,
  onComplete,
  onIncrement,
  onStartFocus,
  onOpenDetail,
}) => {
  const countText = habitType === 'count' && typeof countValue === 'number' && typeof countGoal === 'number'
    ? `${countValue}/${countGoal} ${subtitle || ''}`.trim()
    : undefined;
  const startTitle = kind === 'habit' && habitType === 'time' ? `开始${title}专注` : '开始专注';

  return (
    <div className={`focus-target-row${completed ? ' is-completed' : ''}`}>
      <div className="focus-target-row__copy">
        <strong>{title}</strong>
        {(countText || subtitle) && <span>{countText || subtitle}</span>}
      </div>
      <div className="focus-target-row__actions">
        {kind === 'task' && (
          <button
            type="button"
            title="完成任务"
            className="focus-target-row__action"
            onClick={onComplete}
          >
            <img src={focusAssets[focusGroups.targetActions.complete]} alt="" />
          </button>
        )}
        {kind === 'habit' && habitType === 'boolean' && (
          <button
            type="button"
            title="完成习惯"
            className="focus-target-row__action"
            onClick={onComplete}
          >
            <img src={focusAssets[focusGroups.targetActions.complete]} alt="" />
          </button>
        )}
        {kind === 'habit' && habitType === 'count' && (
          <button
            type="button"
            title="+1"
            className="focus-target-row__action focus-target-row__action--text"
            onClick={onIncrement}
          >
            +1
          </button>
        )}
        <button
          type="button"
          title={startTitle}
          className="focus-target-row__action"
          onClick={onStartFocus}
        >
          <img src={focusAssets[focusGroups.targetActions.startFocus]} alt="" />
        </button>
        {kind === 'task' && (
          <button
            type="button"
            title="查看详情"
            className="focus-target-row__action focus-target-row__action--text"
            onClick={onOpenDetail}
          >
            i
          </button>
        )}
      </div>
    </div>
  );
};
