import type { PomodoroSettings } from '../types';
import type { FocusLockMode } from './focusLockTypes';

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
  /** 可选专注锁定模式（off / offscreen / work-focus）。 */
  lockMode?: FocusLockMode;
}

export type FocusSessionLastEvent =
  | 'idle'
  | 'started'
  | 'paused'
  | 'resumed'
  | 'stopped'
  | 'completed'
  | 'phase-changed';

export interface FocusActiveSegment {
  startMs: number;
  endMs: number;
}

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
  /** stop 结算时本次真实累计的毫秒数（用于 UI 准确提示是否保存）。 */
  lastStoppedElapsedMs?: number;
  /** stop 结算时本次是否成功落库（未满 1 分钟、未勾选保存或休息段为 false）。 */
  lastStopSaved?: boolean;
  /** 番茄钟循环跨轮累计的专注毫秒数（休息段保留、手动停止或整场完成归零）。 */
  cumulativeFocusMs?: number;
  /** 主进程每次发布递增的单调序号，供主窗/悬浮窗丢弃乱序返回的旧 snapshot。 */
  seq?: number;
  /** 因系统时间跳变或长时间休眠自动暂停时记录的跳变量（毫秒），供界面提示确认；恢复计时后清除。 */
  pendingClockJumpGapMs?: number;
  /** 主进程在倒计时运行态下基于锚定时间计算的预计结束时间戳（毫秒），消除渲染层双时钟相位差闪跳。 */
  estimatedEndAtMs?: number;
}

export interface FocusSessionStopOptions {
  save: boolean;
  completed?: boolean;
}
