import type { FocusTimerMode } from './types';

export interface FocusTimerProgressInput {
  mode: FocusTimerMode;
  hasStarted: boolean;
  initialTimeSeconds: number;
  timeSeconds: number;
}

const clampProgress = (value: number): number => Math.max(0, Math.min(1, value));

export const getFocusTimerProgress = ({
  mode,
  hasStarted,
  initialTimeSeconds,
  timeSeconds,
}: FocusTimerProgressInput): number => {
  if (!hasStarted || mode === 'stopwatch' || initialTimeSeconds <= 0) return 0;
  return clampProgress((initialTimeSeconds - timeSeconds) / initialTimeSeconds);
};
