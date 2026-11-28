import type { PomodoroSettings } from '../types';

export const DEFAULT_POMODORO_SETTINGS: PomodoroSettings = {
  enabled: true,
  rounds: 4,
  shortBreakMinutes: 5,
  longBreakMinutes: 15,
  sets: 1,
  autoStartNext: true,
};

const clampInteger = (
  value: unknown,
  fallback: number,
  min: number,
  max: number,
): number => {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(value)));
};

/**
 * 设置合并、表单回填、同步下发与主进程状态机共用的唯一规范化入口。
 * 远端或旧数据里的非法值不会进入循环状态机。
 */
export const normalizePomodoroSettings = (value?: unknown): PomodoroSettings => {
  const record = value && typeof value === 'object' && !Array.isArray(value)
    ? value as Partial<PomodoroSettings>
    : {};

  return {
    enabled: typeof record.enabled === 'boolean'
      ? record.enabled
      : DEFAULT_POMODORO_SETTINGS.enabled,
    rounds: clampInteger(
      record.rounds, DEFAULT_POMODORO_SETTINGS.rounds, 1, 12,
    ),
    shortBreakMinutes: clampInteger(
      record.shortBreakMinutes, DEFAULT_POMODORO_SETTINGS.shortBreakMinutes, 1, 60,
    ),
    longBreakMinutes: clampInteger(
      record.longBreakMinutes, DEFAULT_POMODORO_SETTINGS.longBreakMinutes, 0, 60,
    ),
    sets: clampInteger(
      record.sets, DEFAULT_POMODORO_SETTINGS.sets, 0, 12,
    ),
    autoStartNext: typeof record.autoStartNext === 'boolean'
      ? record.autoStartNext
      : DEFAULT_POMODORO_SETTINGS.autoStartNext,
  };
};
