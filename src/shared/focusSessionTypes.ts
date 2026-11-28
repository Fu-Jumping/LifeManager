import type { PomodoroSettings } from '../types';

export type FocusSessionMode = 'pomodoro' | 'custom' | 'stopwatch';
export type FocusSessionStatus = 'idle' | 'running' | 'paused' | 'completed';
export type FocusSessionPhase = 'focus' | 'shortBreak' | 'longBreak';

/** 番茄钟循环进度。仅循环会话非 null，snapshot 由主进程 runtime 唯一产生。 */
export interface FocusCycleState {
  phase: FocusSessionPhase;
  roundInSet: number;
  setIndex: number;
  roundsPerSet: number;
  /** 0 表示持续循环，只能由用户手动结束。 */
  totalSets: number;
  completedFocusRounds: number;
  /** totalSets * roundsPerSet；totalSets=0 时为 0，表示无预设总量。 */
  plannedFocusRounds: number;
}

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
  /** 仅 pomodoro 生效；缺省时番茄钟保持单次倒计时语义。 */
  cycle?: PomodoroSettings;
}

export type FocusSessionLastEvent =
  | 'idle'
  | 'started'
  | 'paused'
  | 'resumed'
  | 'stopped'
  | 'completed'
  | 'phase-changed';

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
  statusLabel: '未开始' | '专注中' | '休息中' | '暂停中' | '已完成';
  modeStatusLabel: string;
  progressPercent: number;
  completedAtMs: number | null;
  lastEvent: FocusSessionLastEvent;
  /** 运行时恒由主进程产生；可选以兼容历史 snapshot 与测试夹具。 */
  cycle?: FocusCycleState | null;
}

export interface FocusSessionStopOptions {
  save: boolean;
  completed?: boolean;
}
