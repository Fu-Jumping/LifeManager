import React from 'react';
import dayjs from 'dayjs';
import type {
  FocusSelection,
  FocusTimerMode,
  UseFocusTimerControllerOptions,
  UseFocusTimerControllerResult,
} from './types';
import { computeFocusTimerState } from '../../utils/focusTimer';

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

const resolveInitialSeconds = (mode: FocusTimerMode, customMinutes: number): number => {
  if (mode === 'pomodoro') return 25 * 60;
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

const getSelectionLabel = (selection: FocusSelection): string => {
  const label = selection?.label.trim();
  return label || '专注';
};

export const useFocusTimerController = (
  options: UseFocusTimerControllerOptions,
): UseFocusTimerControllerResult => {
  const defaultDurationMinutes = Math.max(1, options.defaultDurationMinutes || 25);
  const [modeState, setModeState] = React.useState<FocusTimerMode>(() => readInitialMode());
  const [customMinutes, setCustomMinutesState] = React.useState(() => defaultDurationMinutes);
  const [isActive, setIsActive] = React.useState(false);
  const [hasStarted, setHasStarted] = React.useState(false);
  const [runningStartedAtMs, setRunningStartedAtMs] = React.useState<number | null>(null);
  const [elapsedMsSnapshot, setElapsedMsSnapshot] = React.useState(0);
  const [initialTimeSeconds, setInitialTimeSeconds] = React.useState(() => (
    resolveInitialSeconds(readInitialMode(), defaultDurationMinutes)
  ));
  const [timeSeconds, setTimeSeconds] = React.useState(() => (
    resolveInitialSeconds(readInitialMode(), defaultDurationMinutes)
  ));

  const startDateRef = React.useRef<string | null>(null);
  const startTimeRef = React.useRef<string | null>(null);
  const runningSinceMsRef = React.useRef<number | null>(null);
  const elapsedMsRef = React.useRef(0);
  const didCompleteRef = React.useRef(false);
  const hasEditedCustomMinutesRef = React.useRef(false);

  const mode = modeState;
  const canStart = canStartFocus(options.selection);

  React.useEffect(() => {
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(LAST_MODE_STORAGE_KEY, mode);
    }
  }, [mode]);

  React.useEffect(() => {
    if (hasStarted || hasEditedCustomMinutesRef.current) return;
    setCustomMinutesState(defaultDurationMinutes);
  }, [defaultDurationMinutes, hasStarted]);

  React.useEffect(() => {
    if (hasStarted) return;
    const seconds = resolveInitialSeconds(mode, customMinutes);
    setInitialTimeSeconds(seconds);
    setTimeSeconds(seconds);
  }, [customMinutes, hasStarted, mode]);

  const getElapsedMsAt = React.useCallback((nowMs: number) => {
    const extraMs = isActive && runningSinceMsRef.current !== null
      ? nowMs - runningSinceMsRef.current
      : 0;
    return Math.max(0, elapsedMsRef.current + extraMs);
  }, [isActive]);

  const computeAt = React.useCallback((nowMs: number) => {
    const elapsedMs = getElapsedMsAt(nowMs);
    return computeFocusTimerState({
      mode,
      initialTimeSeconds,
      elapsedMs,
    });
  }, [getElapsedMsAt, initialTimeSeconds, mode]);

  const syncTimeFromNow = React.useCallback(() => {
    if (!hasStarted) return { elapsedSeconds: 0, timeSeconds };
    const computed = computeAt(Date.now());
    setTimeSeconds(computed.timeSeconds);
    return computed;
  }, [computeAt, hasStarted, timeSeconds]);

  const reset = React.useCallback(() => {
    setIsActive(false);
    setHasStarted(false);
    startDateRef.current = null;
    startTimeRef.current = null;
    runningSinceMsRef.current = null;
    elapsedMsRef.current = 0;
    setRunningStartedAtMs(null);
    setElapsedMsSnapshot(0);
    didCompleteRef.current = false;
    const seconds = resolveInitialSeconds(mode, customMinutes);
    setInitialTimeSeconds(seconds);
    setTimeSeconds(seconds);
  }, [customMinutes, mode]);

  const saveRecord = React.useCallback(async (completed = false) => {
    if (!startDateRef.current || !startTimeRef.current) return;

    const nowMs = Date.now();
    const extraMs = runningSinceMsRef.current !== null ? nowMs - runningSinceMsRef.current : 0;
    const elapsedMs = Math.max(0, elapsedMsRef.current + extraMs);
    const elapsedSeconds = Math.max(0, Math.floor(elapsedMs / 1000));
    const currentTimeSeconds = mode === 'stopwatch'
      ? elapsedSeconds
      : Math.max(0, initialTimeSeconds - elapsedSeconds);
    const duration = mode === 'stopwatch'
      ? Math.round(currentTimeSeconds / 60)
      : Math.round((initialTimeSeconds - currentTimeSeconds) / 60);

    if (duration < 1 && !completed) {
      options.onInfo('时间太短，不保存记录');
      return;
    }

    try {
      await options.onSaveFocusLog({
        date: startDateRef.current,
        startTime: startTimeRef.current,
        endTime: dayjs().format('HH:mm'),
        duration: Math.max(1, duration),
        tag: getSelectionLabel(options.selection),
        taskId: options.selection?.type === 'task' ? options.selection.taskId : undefined,
        habitId: options.selection?.type === 'habit' ? options.selection.habitId : undefined,
      });
      options.onSuccess('专注记录已保存');
    } catch (error) {
      console.error(error);
      options.onError('保存失败');
    }
  }, [initialTimeSeconds, mode, options]);

  const completeCountdown = React.useCallback(async () => {
    if (didCompleteRef.current) return;
    didCompleteRef.current = true;
    if (runningSinceMsRef.current !== null) {
      elapsedMsRef.current += Math.max(0, Date.now() - runningSinceMsRef.current);
      runningSinceMsRef.current = null;
    }
    setRunningStartedAtMs(null);
    setElapsedMsSnapshot(elapsedMsRef.current);
    setIsActive(false);
    options.playSfx('end');
    options.onSuccess('本次专注已完成');
    await saveRecord(true);
    reset();
  }, [options, reset, saveRecord]);

  React.useEffect(() => {
    if (!hasStarted || !isActive) return undefined;

    const tick = () => {
      const nowMs = Date.now();
      const computed = computeAt(nowMs);
      setTimeSeconds(computed.timeSeconds);
      setElapsedMsSnapshot(getElapsedMsAt(nowMs));
      if (mode !== 'stopwatch' && computed.timeSeconds <= 0 && computed.elapsedSeconds >= initialTimeSeconds) {
        void completeCountdown();
      }
    };

    const intervalId = window.setInterval(tick, 1000);
    tick();

    return () => {
      window.clearInterval(intervalId);
    };
  }, [completeCountdown, computeAt, getElapsedMsAt, hasStarted, initialTimeSeconds, isActive, mode]);

  const setMode = React.useCallback((nextMode: FocusTimerMode) => {
    if (hasStarted) return;
    setModeState(nextMode);
  }, [hasStarted]);

  const setCustomMinutes = React.useCallback((minutes: number) => {
    if (hasStarted) return;
    hasEditedCustomMinutesRef.current = true;
    setCustomMinutesState(Math.max(1, Math.floor(minutes || 1)));
  }, [hasStarted]);

  const setSelection = React.useCallback((selection: FocusSelection) => {
    options.onSelectionChange(selection);
  }, [options]);

  const start = React.useCallback(() => {
    if (!canStartFocus(options.selection)) {
      options.onWarning('请先选择专注内容');
      return;
    }

    if (hasStarted && !isActive) {
      runningSinceMsRef.current = Date.now();
      setRunningStartedAtMs(runningSinceMsRef.current);
      setElapsedMsSnapshot(elapsedMsRef.current);
      didCompleteRef.current = false;
      setIsActive(true);
      return;
    }

    if (hasStarted) return;

    const now = dayjs();
    elapsedMsRef.current = 0;
    runningSinceMsRef.current = Date.now();
    setRunningStartedAtMs(runningSinceMsRef.current);
    setElapsedMsSnapshot(0);
    didCompleteRef.current = false;
    startDateRef.current = now.format('YYYY-MM-DD');
    startTimeRef.current = now.format('HH:mm');
    setHasStarted(true);
    setIsActive(true);
    options.playSfx('start');
  }, [hasStarted, isActive, options]);

  const pause = React.useCallback(() => {
    if (!hasStarted || !isActive) return;
    if (runningSinceMsRef.current !== null) {
      elapsedMsRef.current += Math.max(0, Date.now() - runningSinceMsRef.current);
      runningSinceMsRef.current = null;
    }
    setRunningStartedAtMs(null);
    setElapsedMsSnapshot(elapsedMsRef.current);
    const computed = computeFocusTimerState({
      mode,
      initialTimeSeconds,
      elapsedMs: elapsedMsRef.current,
    });
    setTimeSeconds(computed.timeSeconds);
    didCompleteRef.current = false;
    setIsActive(false);
  }, [hasStarted, initialTimeSeconds, isActive, mode]);

  const resume = React.useCallback(() => {
    if (!hasStarted || isActive) return;
    runningSinceMsRef.current = Date.now();
    setRunningStartedAtMs(runningSinceMsRef.current);
    setElapsedMsSnapshot(elapsedMsRef.current);
    didCompleteRef.current = false;
    setIsActive(true);
  }, [hasStarted, isActive]);

  const requestStop = React.useCallback(() => {
    if (!hasStarted) return;
    options.confirmStop({
      onOk: async () => {
        options.playSfx('end');
        syncTimeFromNow();
        if (runningSinceMsRef.current !== null) {
          elapsedMsRef.current += Math.max(0, Date.now() - runningSinceMsRef.current);
          runningSinceMsRef.current = null;
        }
        setRunningStartedAtMs(null);
        setElapsedMsSnapshot(elapsedMsRef.current);
        await saveRecord(false);
        reset();
      },
    });
  }, [hasStarted, options, reset, saveRecord, syncTimeFromNow]);

  const rejectExternalStartIfBusy = React.useCallback((): boolean => {
    if (hasStarted) {
      options.onInfo('请先结束当前专注');
      return true;
    }
    return false;
  }, [hasStarted, options]);

  const statusLabel = !hasStarted ? '未开始' : (isActive ? '专注中' : '暂停中');
  const modeStatusLabel = `${MODE_LABELS[mode]} · ${statusLabel}`;

  return {
    state: {
      mode,
      customMinutes,
      hasStarted,
      isActive,
      timeSeconds,
      initialTimeSeconds,
      startedAtMs: hasStarted && isActive ? runningStartedAtMs : null,
      elapsedMs: elapsedMsSnapshot,
      displayTime: formatTime(timeSeconds),
      statusLabel,
      modeStatusLabel,
      selection: options.selection,
      canStart,
    },
    setMode,
    setCustomMinutes,
    setSelection,
    start,
    pause,
    resume,
    requestStop,
    reset,
    rejectExternalStartIfBusy,
  };
};
