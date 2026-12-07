import dayjs from 'dayjs';
import type { FocusTimerMode } from './types';

/**
 * 未开始时的环心副文案（原型 30409-30435 静止态分支）：
 * 番茄钟「预计 HH:MM 完成本轮」、倒计时「预计 HH:MM 结束」、正计时「自由计时 · 不计入轮次」。
 */
export const buildFocusIdleClockSub = (
  mode: FocusTimerMode,
  initialTimeSeconds: number,
  now: Date = new Date(),
): string => {
  if (mode === 'stopwatch') return '自由计时 · 不计入轮次';
  const finish = dayjs(now.getTime() + Math.max(0, initialTimeSeconds) * 1000);
  const pad = (value: number): string => value.toString().padStart(2, '0');
  const finishText = `${pad(finish.hour())}:${pad(finish.minute())}`;
  return mode === 'pomodoro' ? `预计 ${finishText} 完成本轮` : `预计 ${finishText} 结束`;
};
