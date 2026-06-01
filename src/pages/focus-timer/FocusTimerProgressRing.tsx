import React from 'react';
import type { FocusTimerMode } from './types';
import { getFocusTimerProgress } from './focusTimerProgress';

export interface FocusTimerProgressRingProps {
  mode: FocusTimerMode;
  hasStarted: boolean;
  initialTimeSeconds: number;
  timeSeconds: number;
  assetName: string;
}

const formatProgress = (progress: number): string => Number(progress.toFixed(3)).toString();

export const FocusTimerProgressRing: React.FC<FocusTimerProgressRingProps> = ({
  mode,
  hasStarted,
  initialTimeSeconds,
  timeSeconds,
  assetName,
}) => {
  const progress = getFocusTimerProgress({
    mode,
    hasStarted,
    initialTimeSeconds,
    timeSeconds,
  });
  const radius = 148;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference * (1 - progress);

  return (
    <svg
      data-testid="focus-timer-ring"
      data-figma-asset-name={assetName}
      className="focus-main-card__timer-ring"
      viewBox="0 0 320 320"
      role="img"
      aria-label="专注进度"
    >
      <circle
        className="focus-main-card__timer-ring-base"
        cx="160"
        cy="160"
        r={radius}
      />
      <circle
        data-testid="focus-progress-ring"
        data-progress-value={formatProgress(progress)}
        className="focus-main-card__timer-ring-progress"
        cx="160"
        cy="160"
        r={radius}
        strokeDasharray={circumference}
        strokeDashoffset={dashOffset}
      />
    </svg>
  );
};
