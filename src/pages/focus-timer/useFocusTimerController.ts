import React from 'react';
import type { FocusSessionLastEvent, FocusSessionSnapshot } from '../../shared/focusSessionTypes';
import type {
  FocusSelection,
  FocusTimerMode,
  UseFocusTimerControllerOptions,
  UseFocusTimerControllerResult,
} from './types';
import { focusSessionFallbackSnapshot, useFocusSessionBridge } from './useFocusSessionBridge';
import { toAppUserFriendlyError } from '../../shared/userFacingErrors';
import { safeLocalStorageSetItem } from '../../utils/storage';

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
  try {
    const savedMode = window.localStorage.getItem(LAST_MODE_STORAGE_KEY);
    return isFocusTimerMode(savedMode) ? savedMode : 'stopwatch';
  } catch {
    return 'stopwatch';
  }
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

const isSameSelection = (left: FocusSelection, right: FocusSelection): boolean => {
  if (left === right) return true;
  if (!left || !right || left.type !== right.type || left.label !== right.label) return false;
  if (left.type === 'task' && right.type === 'task') return left.taskId === right.taskId;
  if (left.type === 'habit' && right.type === 'habit') return left.habitId === right.habitId;
  return true;
};

const getSnapshotSessionKey = (
  snap: Pick<FocusSessionSnapshot, 'mode' | 'startedAtMs' | 'cycle'>,
): string => [
  snap.mode,
  snap.startedAtMs ?? '',
  snap.cycle?.phase ?? 'none',
  snap.cycle?.roundInSet ?? 0,
  snap.cycle?.setIndex ?? 0,
].join(':');

const hasPendingExternalStart = (): boolean => {
  if (typeof window === 'undefined') return false;
  try {
    return Boolean(
      window.localStorage.getItem('focus_initial_task')
      || window.localStorage.getItem('pendingFocusTaskId')
      || window.localStorage.getItem('focus_initial_habit')
      || window.localStorage.getItem('pendingFocusHabitId'),
    );
  } catch {
    return false;
  }
};

export const useFocusTimerController = (
  options: UseFocusTimerControllerOptions,
): UseFocusTimerControllerResult => {
  const bridge = useFocusSessionBridge();
  const actionInFlightRef = React.useRef(false);
  const defaultDurationMinutes = Math.max(1, options.defaultDurationMinutes || 25);
  const [modeState, setModeState] = React.useState<FocusTimerMode>(() => readInitialMode());
  const [customMinutes, setCustomMinutesState] = React.useState(() => defaultDurationMinutes);
  const [dismissedCompletedKey, setDismissedCompletedKey] = React.useState<string | null>(null);
  const hasEditedCustomMinutesRef = React.useRef(false);
  const completedEventKeyRef = React.useRef<string | null>(null);
  const phaseChangedEventKeyRef = React.useRef<string | null>(null);
  const prevLastEventRef = React.useRef<FocusSessionLastEvent | null>(null);

  const mode = modeState;
  const snapshot = bridge.snapshot ?? focusSessionFallbackSnapshot;
  const latestSnapshotRef = React.useRef(snapshot);
  latestSnapshotRef.current = snapshot;
  const optionsSelectionRef = React.useRef(options.selection);
  optionsSelectionRef.current = options.selection;
  const onSelectionChangeRef = React.useRef(options.onSelectionChange);
  onSelectionChangeRef.current = options.onSelectionChange;
  const hasReconciledHydrationRef = React.useRef(false);

  const isSessionLocked = snapshot.status === 'running' || snapshot.status === 'paused';
  const completedKey = snapshot.status === 'completed'
    ? `${snapshot.completedAtMs ?? 'completed'}:${snapshot.startedAtMs ?? 'unknown'}`
    : null;
  const isCompletedVisible = snapshot.status === 'completed'
    && completedKey !== null
    && dismissedCompletedKey !== completedKey;
  const isSharedSessionVisible = isSessionLocked || isCompletedVisible;
  const idleInitialTimeSeconds = resolveInitialSeconds(mode, customMinutes, defaultDurationMinutes);
  const canStart = canStartFocus(options.selection);

  const dismissCompleted = React.useCallback(() => {
    if (completedKey) {
      setDismissedCompletedKey(completedKey);
    }
  }, [completedKey]);

  const syncIdlePreviewIfEditable = React.useCallback((override?: Partial<{
    mode: FocusTimerMode;
    customMinutes: number;
    selection: FocusSelection;
  }>) => {
    if (!bridge.hydrated || isSessionLocked) return;
    const nextMode = override?.mode ?? mode;
    const nextCustomMinutes = override?.customMinutes ?? customMinutes;
    const nextSelection = override && 'selection' in override ? override.selection : options.selection;
    const nextSeconds = resolveInitialSeconds(nextMode, nextCustomMinutes, defaultDurationMinutes);
    void Promise.resolve(window.electronAPI?.focusSessionSetIdlePreview?.({
      mode: nextMode,
      customMinutes: nextCustomMinutes,
      initialTimeSeconds: nextSeconds,
      remainingSeconds: nextSeconds,
      selection: nextSelection,
    })).catch((error) => {
      console.warn('Failed to update idle focus preview:', error);
    });
  }, [bridge.hydrated, customMinutes, defaultDurationMinutes, isSessionLocked, mode, options.selection]);

  React.useEffect(() => {
    if (snapshot.status !== 'completed') {
      setDismissedCompletedKey(null);
    }
  }, [snapshot.status]);

  React.useEffect(() => {
    if (typeof window !== 'undefined') {
      safeLocalStorageSetItem(LAST_MODE_STORAGE_KEY, mode);
    }
  }, [mode]);

  const prevDefaultDurationMinutesRef = React.useRef(defaultDurationMinutes);

  React.useEffect(() => {
    const prevDuration = prevDefaultDurationMinutesRef.current;
    prevDefaultDurationMinutesRef.current = defaultDurationMinutes;

    if (!isSessionLocked && !hasEditedCustomMinutesRef.current) {
      setCustomMinutesState(defaultDurationMinutes);
    }

    if (
      prevDuration !== defaultDurationMinutes
      && bridge.hydrated
      && !isSessionLocked
      && snapshot.status === 'completed'
    ) {
      const nextCustomMinutes = hasEditedCustomMinutesRef.current
        ? customMinutes
        : defaultDurationMinutes;
      const isInitialPomodoroDurationHydration = (
        snapshot.mode === 'pomodoro'
        && snapshot.initialTimeSeconds === defaultDurationMinutes * 60
      );
      if (!isCompletedVisible) {
        syncIdlePreviewIfEditable({ customMinutes: nextCustomMinutes });
      } else if (completedKey !== null && !isInitialPomodoroDurationHydration) {
        setDismissedCompletedKey(completedKey);
        syncIdlePreviewIfEditable({ customMinutes: nextCustomMinutes });
      }
    }
  }, [
    bridge.hydrated,
    completedKey,
    customMinutes,
    defaultDurationMinutes,
    isCompletedVisible,
    isSessionLocked,
    snapshot.initialTimeSeconds,
    snapshot.mode,
    snapshot.status,
    syncIdlePreviewIfEditable,
  ]);

  const buildIdlePreviewPayload = React.useCallback(() => ({
    mode,
    customMinutes,
    initialTimeSeconds: idleInitialTimeSeconds,
    remainingSeconds: idleInitialTimeSeconds,
    selection: options.selection,
  }), [customMinutes, idleInitialTimeSeconds, mode, options.selection]);

  React.useEffect(() => {
    if (!bridge.hydrated) return;

    if (!hasReconciledHydrationRef.current) {
      hasReconciledHydrationRef.current = true;
      const hydratedSelection = latestSnapshotRef.current.selection;
      if (
        snapshot.status === 'idle'
        && optionsSelectionRef.current === null
        && hydratedSelection !== null
        && !hasPendingExternalStart()
      ) {
        onSelectionChangeRef.current(hydratedSelection);
        return;
      }
    }

    if (snapshot.status !== 'idle') return;
    if (optionsSelectionRef.current === null && hasPendingExternalStart()) return;
    void Promise.resolve(window.electronAPI?.focusSessionSetIdlePreview?.(buildIdlePreviewPayload())).catch((error) => {
      console.warn('Failed to update idle focus preview:', error);
    });
  }, [bridge.hydrated, buildIdlePreviewPayload, snapshot.status]);

  React.useEffect(() => {
    if (!bridge.hydrated || !isSharedSessionVisible || !snapshot.selection) return;
    if (isSameSelection(optionsSelectionRef.current, snapshot.selection)) return;
    onSelectionChangeRef.current(snapshot.selection);
  }, [bridge.hydrated, isSharedSessionVisible, snapshot.selection]);

  const reset = React.useCallback(async (): Promise<boolean> => {
    if (options.lockEnforcing) {
      options.onRequireEmergencyUnlock?.();
      return false;
    }
    if (actionInFlightRef.current) return false;
    if (snapshot.status !== 'running' && snapshot.status !== 'paused') {
      return false;
    }
    actionInFlightRef.current = true;
    try {
      await bridge.stop({ save: false });
      return true;
    } catch (error) {
      options.onError(toAppUserFriendlyError(error, '重置专注失败，请重试'));
      return false;
    } finally {
      actionInFlightRef.current = false;
    }
  }, [bridge, options, snapshot.status]);

  const skipBreak = React.useCallback(async (): Promise<boolean> => {
    if (actionInFlightRef.current) return false;
    const latest = latestSnapshotRef.current;
    const isBreak = latest.mode === 'pomodoro'
      && Boolean(latest.cycle && (latest.cycle.phase === 'shortBreak' || latest.cycle.phase === 'longBreak'))
      && (latest.status === 'running' || latest.status === 'paused');
    if (!isBreak) return false;
    actionInFlightRef.current = true;
    try {
      await bridge.skipBreak();
      return true;
    } catch (error) {
      options.onError(toAppUserFriendlyError(error, '跳过休息失败，请重试'));
      return false;
    } finally {
      actionInFlightRef.current = false;
    }
  }, [bridge, options]);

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
    if (typeof window === 'undefined' || !window.electronAPI?.focusSessionOnPhaseChanged) {
      options.playSfx('break');
    }
    options.onSessionCompleted?.();
  }, [options, snapshot.cycle, snapshot.lastEvent, snapshot.startedAtMs]);

  React.useEffect(() => {
    const prevLastEvent = prevLastEventRef.current;
    prevLastEventRef.current = snapshot.lastEvent;
    if (snapshot.lastEvent !== 'stopped' || prevLastEvent === 'stopped') return;
    options.onSessionCompleted?.();
  }, [options, snapshot.lastEvent]);

  const setMode = React.useCallback((nextMode: FocusTimerMode) => {
    if (isSessionLocked) return;
    dismissCompleted();
    setModeState(nextMode);
    if (snapshot.status === 'completed') {
      syncIdlePreviewIfEditable({ mode: nextMode });
    }
  }, [dismissCompleted, isSessionLocked, snapshot.status, syncIdlePreviewIfEditable]);

  const setCustomMinutes = React.useCallback((minutes: number) => {
    if (isSessionLocked) return;
    dismissCompleted();
    hasEditedCustomMinutesRef.current = true;
    const normalizedMinutes = Math.max(1, Math.floor(minutes || 1));
    setCustomMinutesState(normalizedMinutes);
    if (snapshot.status === 'completed') {
      syncIdlePreviewIfEditable({ customMinutes: normalizedMinutes });
    }
  }, [dismissCompleted, isSessionLocked, snapshot.status, syncIdlePreviewIfEditable]);

  const setSelection = React.useCallback((selection: FocusSelection) => {
    if (isSessionLocked) return;
    dismissCompleted();
    options.onSelectionChange(selection);
    if (snapshot.status === 'completed') {
      syncIdlePreviewIfEditable({ selection });
    }
  }, [dismissCompleted, isSessionLocked, options, snapshot.status, syncIdlePreviewIfEditable]);

  const startNew = React.useCallback(async () => {
    if (actionInFlightRef.current) return;
    if (snapshot.status === 'running' || snapshot.status === 'paused') {
      options.onInfo('请先结束当前专注');
      return;
    }

    const selection = options.selection;
    if (!canStartFocus(selection) || !selection) {
      options.onWarning('请先选择专注内容');
      return;
    }

    actionInFlightRef.current = true;
    try {
      dismissCompleted();
      options.playSfx('start');
      await bridge.start({
        mode,
        customMinutes,
        initialTimeSeconds: idleInitialTimeSeconds,
        selection,
        soundsEnabled: options.soundsEnabled,
        cycle: mode === 'pomodoro' ? options.pomodoroSettings : undefined,
        ...(options.lockMode && options.lockMode !== 'off' ? { lockMode: options.lockMode } : {}),
      });
    } catch (error) {
      options.onError(toAppUserFriendlyError(error, '开始专注失败，请重试'));
    } finally {
      actionInFlightRef.current = false;
    }
  }, [
    bridge,
    customMinutes,
    dismissCompleted,
    idleInitialTimeSeconds,
    mode,
    options,
    snapshot.status,
  ]);

  const start = React.useCallback(async () => {
    if (actionInFlightRef.current) return;
    if (snapshot.status === 'paused') {
      actionInFlightRef.current = true;
      try {
        await bridge.resume();
      } catch (error) {
        options.onError(toAppUserFriendlyError(error, '继续专注失败，请重试'));
      } finally {
        actionInFlightRef.current = false;
      }
      return;
    }

    if (snapshot.status === 'running') return;
    await startNew();
  }, [bridge, options, snapshot.status, startNew]);

  const pause = React.useCallback(async () => {
    if (options.lockEnforcing) {
      options.onRequireEmergencyUnlock?.();
      return;
    }
    if (actionInFlightRef.current || snapshot.status !== 'running') return;
    actionInFlightRef.current = true;
    try {
      await bridge.pause();
    } catch (error) {
      options.onError(toAppUserFriendlyError(error, '暂停专注失败，请重试'));
    } finally {
      actionInFlightRef.current = false;
    }
  }, [bridge, options, snapshot.status]);

  const resume = React.useCallback(async () => {
    if (actionInFlightRef.current || snapshot.status !== 'paused') return;
    actionInFlightRef.current = true;
    try {
      await bridge.resume();
    } catch (error) {
      options.onError(toAppUserFriendlyError(error, '继续专注失败，请重试'));
    } finally {
      actionInFlightRef.current = false;
    }
  }, [bridge, options, snapshot.status]);

  const requestStop = React.useCallback(() => {
    if (options.lockEnforcing) {
      options.onRequireEmergencyUnlock?.();
      return;
    }
    if (actionInFlightRef.current) return;
    const openingSnapshot = latestSnapshotRef.current;
    if (openingSnapshot.status !== 'running' && openingSnapshot.status !== 'paused') return;
    const openedSessionKey = getSnapshotSessionKey(openingSnapshot);
    options.confirmStop({
      onOk: async () => {
        if (actionInFlightRef.current) return;
        const latestBeforeStop = latestSnapshotRef.current;
        if (
          (latestBeforeStop.status !== 'running' && latestBeforeStop.status !== 'paused')
          || getSnapshotSessionKey(latestBeforeStop) !== openedSessionKey
        ) {
          return;
        }
        actionInFlightRef.current = true;
        try {
          const stoppedSnapshot = await bridge.stop({ save: true });
          if (stoppedSnapshot.lastStopSaved === true) {
            options.playSfx('end');
            return;
          }
          const resolvedCycle = stoppedSnapshot.cycle ?? latestBeforeStop.cycle;
          const resolvedIsOnBreak = Boolean(resolvedCycle && resolvedCycle.phase !== 'focus');
          const resolvedElapsedMs = typeof stoppedSnapshot.lastStoppedElapsedMs === 'number'
            ? stoppedSnapshot.lastStoppedElapsedMs
            : (stoppedSnapshot.elapsedMs > 0 ? stoppedSnapshot.elapsedMs : latestBeforeStop.elapsedMs);
          if (!resolvedIsOnBreak && resolvedElapsedMs < 60_000) {
            options.onInfo('时间太短，不保存记录');
          }
        } catch (error) {
          options.onError(toAppUserFriendlyError(error, '结束并保存专注失败，请重试'));
        } finally {
          actionInFlightRef.current = false;
        }
      },
    });
  }, [bridge, options]);

  const showFloating = React.useCallback(async () => {
    if (actionInFlightRef.current) return false;
    actionInFlightRef.current = true;
    try {
      if (!isSessionLocked && !isCompletedVisible) {
        await window.electronAPI?.focusSessionSetIdlePreview?.(buildIdlePreviewPayload());
      }
      return await bridge.showFloating();
    } catch (error) {
      options.onError(toAppUserFriendlyError(error, '打开悬浮窗失败，请重试'));
      return false;
    } finally {
      actionInFlightRef.current = false;
    }
  }, [bridge, buildIdlePreviewPayload, isCompletedVisible, isSessionLocked, options]);

  const toggleFloating = React.useCallback(async () => {
    if (actionInFlightRef.current) return false;
    actionInFlightRef.current = true;
    try {
      if (!isSessionLocked && !isCompletedVisible) {
        await window.electronAPI?.focusSessionSetIdlePreview?.(buildIdlePreviewPayload());
      }
      return await bridge.toggleFloating();
    } catch (error) {
      options.onError(toAppUserFriendlyError(error, '切换悬浮窗失败，请重试'));
      return false;
    } finally {
      actionInFlightRef.current = false;
    }
  }, [bridge, buildIdlePreviewPayload, isCompletedVisible, isSessionLocked, options]);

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
        rawStartedAtMs: snapshot.startedAtMs ?? null,
        elapsedMs: snapshot.elapsedMs,
        displayTime: snapshot.displayTime,
        statusLabel: snapshot.statusLabel,
        modeStatusLabel: snapshot.modeStatusLabel,
        selection: snapshot.selection,
        canStart: canStartFocus(snapshot.selection),
        cycle: snapshot.cycle ?? null,
        ...(typeof snapshot.estimatedEndAtMs === 'number' && Number.isFinite(snapshot.estimatedEndAtMs)
          ? { estimatedEndAtMs: snapshot.estimatedEndAtMs }
          : {}),
        ...(snapshot.pendingClockJumpGapMs !== undefined
          ? { pendingClockJumpGapMs: snapshot.pendingClockJumpGapMs }
          : {}),
        ...(snapshot.seq !== undefined
          ? { seq: snapshot.seq }
          : {}),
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
        rawStartedAtMs: null,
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
    hydrated: bridge.hydrated,
    setMode,
    setCustomMinutes,
    setSelection,
    start,
    startNew,
    pause,
    resume,
    requestStop,
    reset,
    skipBreak,
    rejectExternalStartIfBusy,
    showFloating,
    toggleFloating,
  };
};
