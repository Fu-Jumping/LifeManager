import dayjs from 'dayjs';
import type { FocusClockDisplayMode, FocusClockHourCycle } from '../../types';
import { formatClockTimeByHourCycle } from '../../utils/dateFormatting';
import type { FocusTimerControllerState, FocusTimerMode } from './types';

const formatClockMMSS = (seconds: number): string => {
  const safe = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0;
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
};

/**
 * 未开始时的环心副文案（原型 30409-30435 静止态分支）：
 * 番茄钟「预计 HH:MM 完成本轮」、倒计时「预计 HH:MM 结束」、正计时「自由计时 · 不计入轮次」。
 */
export const buildFocusIdleClockSub = (
  mode: FocusTimerMode,
  initialTimeSeconds: number,
  now: Date = new Date(),
  clockHourCycle: FocusClockHourCycle = '24h',
): string => {
  if (mode === 'stopwatch') return '自由计时 · 不计入轮次';
  const finish = dayjs(now.getTime() + Math.max(0, initialTimeSeconds) * 1000);
  const finishText = formatClockTimeByHourCycle(finish, clockHourCycle, false);
  return mode === 'pomodoro' ? `预计 ${finishText} 完成本轮` : `预计 ${finishText} 结束`;
};

export interface BuildFocusClockSubInput {
  state: Pick<
    FocusTimerControllerState,
    'mode' | 'status' | 'hasStarted' | 'isActive' | 'timeSeconds' | 'initialTimeSeconds' | 'elapsedMs' | 'cycle' | 'estimatedEndAtMs'
  >;
  clockMode: FocusClockDisplayMode;
  clockText: string;
  modeStatusText: string;
  clockHourCycle?: FocusClockHourCycle;
  now?: Date;
}

/**
 * 环心动态副文案（原型 30409-30436）：
 * - 已完成：沿用主进程返回的完成态文案
 * - 纯时钟视图：当前时间 HH:MM · 计时进行中/已暂停/未开始
 * - 正计时运行：正计时中 · 已专注 X 秒 / X 分 Y 秒
 * - 番茄钟休息：休息中 · MM:SS 后进入第 N 轮 / 休息已暂停 · 点击继续
 * - 倒计时/番茄专注：预计 HH:MM 完成本轮 / 结束
 */
export const buildFocusClockSub = ({
  state,
  clockMode,
  clockText,
  modeStatusText,
  clockHourCycle = '24h',
  now = new Date(),
}: BuildFocusClockSubInput): string => {
  if (state.status === 'completed') {
    return modeStatusText;
  }

  if (clockMode === 'clock') {
    const statusText = state.status === 'running'
      ? '计时进行中'
      : state.status === 'paused'
        ? '计时已暂停'
        : '未开始';
    return `当前时间 ${clockText} · ${statusText}`;
  }

  if (!state.hasStarted) {
    return buildFocusIdleClockSub(state.mode, state.initialTimeSeconds, now, clockHourCycle);
  }

  if (state.mode === 'stopwatch') {
    if (state.isActive) {
      const rawMs = (typeof state.elapsedMs === 'number' && Number.isFinite(state.elapsedMs) && state.elapsedMs > 0)
        ? state.elapsedMs
        : (typeof state.timeSeconds === 'number' && Number.isFinite(state.timeSeconds) ? state.timeSeconds * 1000 : 0);
      const totalSeconds = Math.max(0, Math.floor(rawMs / 1000));
      const mins = Math.floor(totalSeconds / 60);
      const secs = totalSeconds % 60;
      return mins > 0
        ? `正计时中 · 已专注 ${mins} 分 ${secs} 秒`
        : `正计时中 · 已专注 ${secs} 秒`;
    }
    return '已暂停 · 点击继续';
  }

  if (state.cycle && state.cycle.phase !== 'focus') {
    if (!state.isActive) {
      return '休息已暂停 · 点击继续';
    }
    const nextRound = state.cycle.phase === 'longBreak'
      ? 1
      : Math.min(state.cycle.roundsPerSet, state.cycle.roundInSet + 1);
    return `休息中 · ${formatClockMMSS(state.timeSeconds)} 后进入第 ${nextRound} 轮`;
  }

  // TM-31: 倒计时运行态优先使用主进程单调锚定的 estimatedEndAtMs，避免与渲染层时钟相位差导致分钟闪跳
  const finish = (
    state.isActive
    && typeof state.estimatedEndAtMs === 'number'
    && Number.isFinite(state.estimatedEndAtMs)
  )
    ? dayjs(state.estimatedEndAtMs)
    : dayjs(now.getTime() + Math.max(0, state.timeSeconds) * 1000);
  const finishText = formatClockTimeByHourCycle(finish, clockHourCycle, false);
  const verb = state.isActive ? '专注中' : '已暂停';
  return state.mode === 'pomodoro'
    ? `${verb} · 预计 ${finishText} 完成本轮`
    : `${verb} · 预计 ${finishText} 结束`;
};
