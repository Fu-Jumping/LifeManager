export type FocusTimerMode = 'pomodoro' | 'custom' | 'stopwatch';

export function computeFocusTimerState(params: {
  mode: FocusTimerMode;
  initialTimeSeconds: number;
  elapsedMs: number;
}) {
  const elapsedSeconds = Math.max(0, Math.floor(Math.max(0, params.elapsedMs) / 1000));
  if (params.mode === 'stopwatch') {
    return { elapsedSeconds, timeSeconds: elapsedSeconds };
  }
  const timeSeconds = Math.max(0, params.initialTimeSeconds - elapsedSeconds);
  return { elapsedSeconds, timeSeconds };
}
