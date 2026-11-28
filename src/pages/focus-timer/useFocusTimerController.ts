import React from 'react';
import type {
  FocusSelection,
  FocusTimerMode,
  UseFocusTimerControllerOptions,
  UseFocusTimerControllerResult,
} from './types';
import { focusSessionFallbackSnapshot, useFocusSessionBridge } from './useFocusSessionBridge';

const LAST_MODE_STORAGE_KEY = 'focusTimerLastMode';

const MODE_LABELS: Record<FocusTimerMode, string> = {
  pomodoro: '番茄钟',
  custom: '自定义倒计时',
  stopwatch: '正计时',
};

const isFocusTimerMode = (value: unknown): value is FocusTimerMode => (
  value === 'pomodoro' || value === 'custom' || value === 'stopwatch'
);

const readInitialMode = (): FocusTimerMode => {
  if (typeof window === 'undefined') return 'stopwatch';
  const savedMode = window.localStorage.getItem(LAST_MODE_STORAGE_KEY);
  return isFocusTimerMode(savedMode) ? savedMode : 'stopwatch';
};

const resolveInitialSeconds = (
  mode: FocusTimerMode,
  customMinutes: number,
  defaultDurationMinutes: number,
): number => {
  if (mode === 'pomodoro') return Math.max(1, defaultDurationMinutes) * 60;
  if (mode === 'custom') return Math.max(1, customMinutes) * 60;
  return 0;
};

const formatTime = (seconds: number): string => {
  const safeSeconds = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(safeSeconds / 3600);
  const minutes = Math.floor((safeSeconds % 3600) / 60);
  const remainingSeconds = safeSeconds % 60;
  const mmss = `${minutes.toString().padStart(2, '0')}:${remainingSeconds.toString().padStart(2, '0')}`;
  return hours > 0 ? `${hours.toString().padStart(2, '0')}:${mmss}` : mmss;
};

const canStartFocus = (selection: FocusSelection): boolean => {
  if (!selection) return false;
  if (selection.type === 'custom') return selection.label.trim().length > 0;
  if (selection.type === 'task') return selection.taskId.trim().length > 0;
  if (selection.type === 'habit') return selection.habitId.trim().length > 0;
  return false;
};

export const useFocusTimerController = (
  options: UseFocusTimerControllerOptions,
): UseFocusTimerControllerResult => {
  const bridge = useFocusSessionBridge();
  const defaultDurationMinutes = Math.max(1, options.defaultDurationMinutes || 25);
  const [modeState, setModeState] = React.useState<FocusTimerMode>(() => readInitialMode());
  const [customMinutes, setCustomMinutesState] = React.useState(() => defaultDurationMinutes);
  const hasEditedCustomMinutesRef = React.useRef(false);
  const completedEventKeyRef = React.useRef<string | null>(null);
  const phaseChangedEventKeyRef = React.useRef<string | null>(null);

  const mode = modeState;
  const snapshot = bridge.snapshot ?? focusSessionFallbackSnapshot;
  const isSharedSessionVisible = snapshot.status !== 'idle';
  const idleInitialTimeSeconds = resolveInitialSeconds(mode, customMinutes, defaultDurationMinutes);
  const canStart = canStartFocus(options.selection);

  React.useEffect(() => {
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(LAST_MODE_STORAGE_KEY, mode);
    }
  }, [mode]);

  React.useEffect(() => {
    if (isSharedSessionVisible || hasEditedCustomMinutesRef.current) return;
    setCustomMinutesState(defaultDurationMinutes);
  }, [defaultDurationMinutes, isSharedSessionVisible]);

  const reset = React.useCallback(() => {
    if (snapshot.status === 'running' || snapshot.status === 'paused') {
      void bridge.stop({ save: false });
    }
  }, [bridge, snapshot.status]);

  React.useEffect(() => {
    if (snapshot.lastEvent !== 'completed' || snapshot.status !== 'completed') return;
    const eventKey = `${snapshot.completedAtMs ?? 'completed'}:${snapshot.startedAtMs ?? 'unknown'}`;
    if (completedEventKeyRef.current === eventKey) return;

    completedEventKeyRef.current = eventKey;
    options.onSessionCompleted?.();
  }, [options, snapshot.completedAtMs, snapshot.lastEvent, snapshot.startedAtMs, snapshot.status]);

  React.useEffect(() => {
    if (snapshot.lastEvent !== 'phase-changed') return;
    const cycle = snapshot.cycle;
    const eventKey = [
      snapshot.startedAtMs ?? 'phase',
      cycle?.phase ?? '',
      cycle?.setIndex ?? 0,
      cycle?.roundInSet ?? 0,
    ].join(':');
    if (phaseChangedEventKeyRef.current === eventKey) return;

    phaseChangedEventKeyRef.current = eventKey;
    options.playSfx('break');
  }, [options, snapshot.cycle, snapshot.lastEvent, snapshot.startedAtMs]);

  const setMode = React.useCallback((nextMode: FocusTimerMode) => {
    if (isSharedSessionVisible) return;
    setModeState(nextMode);
  }, [isSharedSessionVisible]);

  const setCustomMinutes = React.useCallback((minutes: number) => {
    if (isSharedSessionVisible) return;
    hasEditedCustomMinutesRef.current = true;
    setCustomMinutesState(Math.max(1, Math.floor(minutes || 1)));
  }, [isSharedSessionVisible]);

  const setSelection = React.useCallback((selection: FocusSelection) => {
    if (snapshot.status === 'running' || snapshot.status === 'paused') return;
    options.onSelectionChange(selection);
  }, [options, snapshot.status]);

  const start = React.useCallback(async () => {
    if (snapshot.status === 'paused') {
      await bridge.resume();
      return;
    }

    if (snapshot.status === 'running') return;

    const selection = options.selection;
    if (!canStartFocus(selection) || !selection) {
      options.onWarning('请先选择专注内容');
      return;
    }

    options.playSfx('start');
    await bridge.start({
      mode,
      customMinutes,
      initialTimeSeconds: idleInitialTimeSeconds,
      selection,
      soundsEnabled: options.soundsEnabled,
      cycle: mode === 'pomodoro' ? options.pomodoroSettings : undefined,
    });
  }, [
    bridge,
    customMinutes,
    idleInitialTimeSeconds,
    mode,
    options,
    snapshot.status,
  ]);

  const pause = React.useCallback(async () => {
    if (snapshot.status !== 'running') return;
    await bridge.pause();
  }, [bridge, snapshot.status]);

  const resume = React.useCallback(async () => {
    if (snapshot.status !== 'paused') return;
    await bridge.resume();
  }, [bridge, snapshot.status]);

  const requestStop = React.useCallback(() => {
    if (snapshot.status !== 'running' && snapshot.status !== 'paused') return;
    const isOnBreak = Boolean(snapshot.cycle && snapshot.cycle.phase !== 'focus');
    options.confirmStop({
      onOk: async () => {
        options.playSfx('end');
        if (!isOnBreak && snapshot.elapsedMs < 60_000) {
          options.onInfo('时间太短，不保存记录');
        }
        await bridge.stop({ save: true });
      },
    });
  }, [bridge, options, snapshot.cycle, snapshot.elapsedMs, snapshot.status]);

  const rejectExternalStartIfBusy = React.useCallback((): boolean => {
    if (snapshot.status === 'running' || snapshot.status === 'paused') {
      options.onInfo('请先结束当前专注');
      return true;
    }
    return false;
  }, [options, snapshot.status]);

  const activeState = isSharedSessionVisible
    ? {
        status: snapshot.status,
        mode: snapshot.mode,
        customMinutes: snapshot.customMinutes,
        hasStarted: snapshot.hasStarted,
        isActive: snapshot.isActive,
        timeSeconds: snapshot.timeSeconds,
        initialTimeSeconds: snapshot.initialTimeSeconds,
        startedAtMs: snapshot.isActive ? snapshot.startedAtMs : null,
        elapsedMs: snapshot.elapsedMs,
        displayTime: snapshot.displayTime,
        statusLabel: snapshot.statusLabel,
        modeStatusLabel: snapshot.modeStatusLabel,
        selection: snapshot.selection,
        canStart: canStartFocus(snapshot.selection),
        cycle: snapshot.cycle ?? null,
      }
    : {
        status: 'idle' as const,
        mode,
        customMinutes,
        hasStarted: false,
        isActive: false,
        timeSeconds: idleInitialTimeSeconds,
        initialTimeSeconds: idleInitialTimeSeconds,
        startedAtMs: null,
        elapsedMs: 0,
        displayTime: formatTime(idleInitialTimeSeconds),
        statusLabel: '未开始' as const,
        modeStatusLabel: `${MODE_LABELS[mode]} · 未开始`,
        selection: options.selection,
        canStart,
        cycle: null,
      };

  return {
    state: activeState,
    setMode,
    setCustomMinutes,
    setSelection,
    start,
    pause,
    resume,
    requestStop,
    reset,
    rejectExternalStartIfBusy,
    showFloating: bridge.showFloating,
    toggleFloating: bridge.toggleFloating,
  };
};
