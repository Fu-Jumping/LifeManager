export type FocusSessionMode = 'pomodoro' | 'custom' | 'stopwatch';
export type FocusSessionStatus = 'idle' | 'running' | 'paused' | 'completed';

export type FocusSessionSelection =
  | { type: 'task'; taskId: string; label: string }
  | { type: 'habit'; habitId: string; label: string }
  | { type: 'custom'; label: string }
  | null;

export interface FocusSessionStartInput {
  mode: FocusSessionMode;
  customMinutes: number;
  initialTimeSeconds: number;
  selection: Exclude<FocusSessionSelection, null>;
  soundsEnabled: boolean;
}

export type FocusSessionLastEvent =
  | 'idle'
  | 'started'
  | 'paused'
  | 'resumed'
  | 'stopped'
  | 'completed';

export interface FocusSessionSnapshot {
  status: FocusSessionStatus;
  mode: FocusSessionMode;
  customMinutes: number;
  selection: FocusSessionSelection;
  hasStarted: boolean;
  isActive: boolean;
  timeSeconds: number;
  initialTimeSeconds: number;
  elapsedMs: number;
  startedAtMs: number | null;
  startedDate: string | null;
  startedTime: string | null;
  displayTime: string;
  statusLabel: '未开始' | '专注中' | '暂停中' | '已完成';
  modeStatusLabel: string;
  progressPercent: number;
  completedAtMs: number | null;
  lastEvent: FocusSessionLastEvent;
}

export interface FocusSessionStopOptions {
  save: boolean;
  completed?: boolean;
}
