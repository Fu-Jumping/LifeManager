import React from 'react';
import type { FocusSessionStatus } from '../../shared/focusSessionTypes';
import type { FocusTimerMode } from './types';
import { getFocusTimerProgress } from './focusTimerProgress';

export interface FocusTimerProgressRingProps {
  mode: FocusTimerMode;
  hasStarted: boolean;
  initialTimeSeconds: number;
  timeSeconds: number;
  status?: FocusSessionStatus;
}

const formatProgress = (progress: number): string => Number(progress.toFixed(3)).toString();

/**
 * 原生 <progress> 圆形进度环（原型 5513-5573 基础段 + 10223-10231 画布段）：
 * conic-gradient + background-clip: border-area，不支持时以 radial mask 回退；
 * --focus-ring-value 由本组件按 0-100 写入（原型 30403-30405）。
 */
export const FocusTimerProgressRing: React.FC<FocusTimerProgressRingProps> = ({
  mode,
  hasStarted,
  initialTimeSeconds,
  timeSeconds,
  status,
}) => {
  const progress = getFocusTimerProgress({
    mode,
    hasStarted,
    initialTimeSeconds,
    timeSeconds,
    status,
  });
  const percent = Math.round(progress * 100);

  return (
    <progress
      data-testid="focus-progress-ring"
      data-surface="paper"
      data-progress-value={formatProgress(progress)}
      className="focus-progress-ring"
      value={percent}
      max={100}
      style={{ ['--focus-ring-value' as string]: String(percent) }}
      aria-label="当前专注进度"
      aria-valuetext={`进度 ${percent}%`}
    />
  );
};
