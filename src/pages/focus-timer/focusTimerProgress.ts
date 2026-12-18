import type { FocusSessionStatus } from '../../shared/focusSessionTypes';
import type { FocusTimerMode } from './types';

export interface FocusTimerProgressInput {
  mode: FocusTimerMode;
  hasStarted: boolean;
  initialTimeSeconds: number;
  timeSeconds: number;
  status?: FocusSessionStatus;
}

const clampProgress = (value: number): number => Math.max(0, Math.min(1, value));

export const getFocusTimerProgress = ({
  mode,
  hasStarted,
  initialTimeSeconds,
  timeSeconds,
  status,
}: FocusTimerProgressInput): number => {
  if (status === 'completed') {
    return 1;
  }
  // 正计时：无固定总时长，静止/运行中按小时循环推进（原型 30386-30390：
  // pct = elapsed % 3600 / 3600，静止时 elapsed=0 即只显示细轨道线）。
  if (mode === 'stopwatch') {
    if (!hasStarted || timeSeconds <= 0) return 0;
    return clampProgress((timeSeconds % 3600) / 3600);
  }
  // 倒计时/番茄钟：进度 = 剩余 / 总时长（原型 30393-30395）。
  // 未开始时剩余=总时长 → 整圈主题色满环（原型 30386 pct 初值 100），随时间消空。
  if (initialTimeSeconds <= 0) return 0;
  return clampProgress(timeSeconds / initialTimeSeconds);
};
