import dayjs from 'dayjs';
import type { FocusLog } from '../src/types';
import type {
  FocusSessionLastEvent,
  FocusSessionSnapshot,
  FocusSessionStartInput,
  FocusSessionStopOptions,
} from '../src/shared/focusSessionTypes';

type TimerId = ReturnType<typeof setInterval>;

export interface FocusSessionRuntimeDeps {
  addFocusSession: (log: Omit<FocusLog, 'id'>) => Promise<void>;
  emitSnapshot?: (snapshot: FocusSessionSnapshot) => void;
  now?: () => number;
  setInterval?: typeof setInterval;
  clearInterval?: typeof clearInterval;
}

export interface FocusSessionRuntime {
  getSnapshot: () => FocusSessionSnapshot;
  subscribe: (listener: (snapshot: FocusSessionSnapshot) => void) => () => void;
  start: (input: FocusSessionStartInput) => Promise<FocusSessionSnapshot>;
  pause: () => FocusSessionSnapshot;
  resume: () => FocusSessionSnapshot;
  stop: (options: FocusSessionStopOptions) => Promise<FocusSessionSnapshot>;
  dispose: () => void;
}

const MODE_LABELS = {
  pomodoro: '番茄钟',
  custom: '自定义倒计时',
  stopwatch: '正计时',
} as const;

const formatTime = (seconds: number): string => {
  const safeSeconds = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(safeSeconds / 3600);
  const minutes = Math.floor((safeSeconds % 3600) / 60);
  const remainingSeconds = safeSeconds % 60;
  const mmss = `${minutes.toString().padStart(2, '0')}:${remainingSeconds.toString().padStart(2, '0')}`;
  return hours > 0 ? `${hours.toString().padStart(2, '0')}:${mmss}` : mmss;
};

const clampProgressPercent = (value: number): number => Math.max(0, Math.min(100, value));

const createIdleSnapshot = (): FocusSessionSnapshot => ({
  status: 'idle',
  mode: 'stopwatch',
  customMinutes: 25,
  selection: null,
  hasStarted: false,
  isActive: false,
  timeSeconds: 0,
  initialTimeSeconds: 0,
  elapsedMs: 0,
  startedAtMs: null,
  startedDate: null,
  startedTime: null,
  displayTime: '00:00',
  statusLabel: '未开始',
  modeStatusLabel: '正计时 · 未开始',
  progressPercent: 0,
  completedAtMs: null,
  lastEvent: 'idle',
});

export const createFocusSessionRuntime = ({
  addFocusSession,
  emitSnapshot,
  now = () => Date.now(),
  setInterval: scheduleInterval = setInterval,
  clearInterval: cancelInterval = clearInterval,
}: FocusSessionRuntimeDeps): FocusSessionRuntime => {
  let snapshot = createIdleSnapshot();
  let runningSinceMs: number | null = null;
  let elapsedMsSnapshot = 0;
  let timerId: TimerId | null = null;
  let didComplete = false;
  const listeners = new Set<(next: FocusSessionSnapshot) => void>();

  const clearTimer = () => {
    if (timerId === null) return;
    cancelInterval(timerId);
    timerId = null;
  };

  const getElapsedMsAt = (nowMs: number): number => {
    const runningDelta = snapshot.status === 'running' && runningSinceMs !== null
      ? Math.max(0, nowMs - runningSinceMs)
      : 0;
    return Math.max(0, elapsedMsSnapshot + runningDelta);
  };

  const buildSnapshot = (
    nowMs: number,
    lastEvent: FocusSessionLastEvent = snapshot.lastEvent,
  ): FocusSessionSnapshot => {
    if (snapshot.status === 'idle') {
      const idle = createIdleSnapshot();
      return {
        ...idle,
        mode: snapshot.mode,
        customMinutes: snapshot.customMinutes,
        initialTimeSeconds: snapshot.initialTimeSeconds,
        timeSeconds: snapshot.initialTimeSeconds,
        displayTime: formatTime(snapshot.initialTimeSeconds),
        modeStatusLabel: `${MODE_LABELS[snapshot.mode]} · 未开始`,
        lastEvent,
      };
    }

    if (snapshot.status === 'completed') {
      return {
        ...snapshot,
        hasStarted: false,
        isActive: false,
        statusLabel: '已完成',
        modeStatusLabel: `${MODE_LABELS[snapshot.mode]} · 已完成`,
        displayTime: formatTime(snapshot.initialTimeSeconds > 0 ? snapshot.initialTimeSeconds : Math.floor(snapshot.elapsedMs / 1000)),
        progressPercent: 100,
        lastEvent,
      };
    }

    const elapsedMs = getElapsedMsAt(nowMs);
    const elapsedSeconds = Math.floor(elapsedMs / 1000);
    const timeSeconds = snapshot.mode === 'stopwatch'
      ? elapsedSeconds
      : Math.max(0, snapshot.initialTimeSeconds - elapsedSeconds);
    const progressPercent = snapshot.mode === 'stopwatch' || snapshot.initialTimeSeconds <= 0
      ? 0
      : clampProgressPercent(((snapshot.initialTimeSeconds - timeSeconds) / snapshot.initialTimeSeconds) * 100);
    const statusLabel = snapshot.status === 'running' ? '专注中' : '暂停中';

    return {
      ...snapshot,
      hasStarted: true,
      isActive: snapshot.status === 'running',
      timeSeconds,
      elapsedMs,
      displayTime: formatTime(timeSeconds),
      statusLabel,
      modeStatusLabel: `${MODE_LABELS[snapshot.mode]} · ${statusLabel}`,
      progressPercent,
      lastEvent,
    };
  };

  const publish = (
    next: FocusSessionSnapshot,
  ): FocusSessionSnapshot => {
    snapshot = next;
    emitSnapshot?.(snapshot);
    listeners.forEach((listener) => listener(snapshot));
    return snapshot;
  };

  const publishComputed = (lastEvent: FocusSessionLastEvent = snapshot.lastEvent) =>
    publish(buildSnapshot(now(), lastEvent));

  const resetToIdle = (lastEvent: FocusSessionLastEvent) => {
    const previousMode = snapshot.mode;
    const previousCustomMinutes = snapshot.customMinutes;
    const previousInitialTimeSeconds = snapshot.initialTimeSeconds;
    runningSinceMs = null;
    elapsedMsSnapshot = 0;
    didComplete = false;
    clearTimer();
    snapshot = {
      ...createIdleSnapshot(),
      mode: previousMode,
      customMinutes: previousCustomMinutes,
      initialTimeSeconds: previousInitialTimeSeconds,
      timeSeconds: previousInitialTimeSeconds,
      displayTime: formatTime(previousInitialTimeSeconds),
      modeStatusLabel: `${MODE_LABELS[previousMode]} · 未开始`,
      lastEvent,
    };
    return publish(snapshot);
  };

  const persistCurrentSession = async (completed: boolean) => {
    if (!snapshot.startedDate || !snapshot.startedTime || !snapshot.selection) return;

    const elapsedSeconds = Math.max(0, Math.floor(snapshot.elapsedMs / 1000));
    const duration = snapshot.mode === 'stopwatch'
      ? Math.floor(elapsedSeconds / 60)
      : Math.floor((snapshot.initialTimeSeconds - snapshot.timeSeconds) / 60);

    if (duration < 1 && !completed) return;

    await addFocusSession({
      date: snapshot.startedDate,
      startTime: snapshot.startedTime,
      endTime: dayjs(now()).format('HH:mm'),
      duration: Math.max(1, duration),
      tag: snapshot.selection.label.trim() || '专注',
      taskId: snapshot.selection.type === 'task' ? snapshot.selection.taskId : undefined,
      habitId: snapshot.selection.type === 'habit' ? snapshot.selection.habitId : undefined,
    });
  };

  const completeCountdown = async () => {
    if (didComplete) return;
    didComplete = true;
    elapsedMsSnapshot = getElapsedMsAt(now());
    runningSinceMs = null;
    clearTimer();
    const completedSnapshot = publish({
      ...buildSnapshot(now(), 'completed'),
      status: 'completed',
      hasStarted: false,
      isActive: false,
      timeSeconds: 0,
      elapsedMs: elapsedMsSnapshot,
      displayTime: formatTime(snapshot.initialTimeSeconds),
      statusLabel: '已完成',
      modeStatusLabel: `${MODE_LABELS[snapshot.mode]} · 已完成`,
      progressPercent: 100,
      completedAtMs: now(),
      lastEvent: 'completed',
    });
    await persistCurrentSession(true);
    publish(completedSnapshot);
  };

  const tick = () => {
    if (snapshot.status !== 'running') return;
    const next = publishComputed();
    if (
      next.mode !== 'stopwatch' &&
      next.initialTimeSeconds > 0 &&
      next.timeSeconds <= 0 &&
      Math.floor(next.elapsedMs / 1000) >= next.initialTimeSeconds
    ) {
      void completeCountdown();
    }
  };

  const ensureTimer = () => {
    clearTimer();
    timerId = scheduleInterval(tick, 1000);
  };

  return {
    getSnapshot: () => snapshot,
    subscribe: (listener) => {
      listeners.add(listener);
      listener(snapshot);
      return () => listeners.delete(listener);
    },
    start: async (input) => {
      if (snapshot.status === 'running' || snapshot.status === 'paused') {
        return snapshot;
      }

      const startedAtMs = now();
      runningSinceMs = startedAtMs;
      elapsedMsSnapshot = 0;
      didComplete = false;
      snapshot = {
        ...createIdleSnapshot(),
        status: 'running',
        mode: input.mode,
        customMinutes: Math.max(1, Math.floor(input.customMinutes || 1)),
        selection: input.selection,
        hasStarted: true,
        isActive: true,
        timeSeconds: input.initialTimeSeconds,
        initialTimeSeconds: input.initialTimeSeconds,
        elapsedMs: 0,
        startedAtMs,
        startedDate: dayjs(startedAtMs).format('YYYY-MM-DD'),
        startedTime: dayjs(startedAtMs).format('HH:mm'),
        displayTime: formatTime(input.initialTimeSeconds),
        statusLabel: '专注中',
        modeStatusLabel: `${MODE_LABELS[input.mode]} · 专注中`,
        progressPercent: 0,
        completedAtMs: null,
        lastEvent: 'started',
      };
      ensureTimer();
      return publish(snapshot);
    },
    pause: () => {
      if (snapshot.status !== 'running') return snapshot;
      elapsedMsSnapshot = getElapsedMsAt(now());
      runningSinceMs = null;
      snapshot = {
        ...snapshot,
        status: 'paused',
        elapsedMs: elapsedMsSnapshot,
        isActive: false,
      };
      return publishComputed('paused');
    },
    resume: () => {
      if (snapshot.status !== 'paused') return snapshot;
      runningSinceMs = now();
      snapshot = {
        ...snapshot,
        status: 'running',
        isActive: true,
      };
      ensureTimer();
      return publishComputed('resumed');
    },
    stop: async (options) => {
      if (snapshot.status !== 'running' && snapshot.status !== 'paused') {
        return snapshot;
      }

      elapsedMsSnapshot = getElapsedMsAt(now());
      runningSinceMs = null;
      snapshot = buildSnapshot(now(), options.completed ? 'completed' : 'stopped');
      clearTimer();
      if (options.save) {
        await persistCurrentSession(Boolean(options.completed));
      }

      if (options.completed) {
        const completedSnapshot = {
          ...snapshot,
          status: 'completed' as const,
          hasStarted: false,
          isActive: false,
          timeSeconds: 0,
          displayTime: formatTime(snapshot.initialTimeSeconds > 0 ? snapshot.initialTimeSeconds : Math.floor(snapshot.elapsedMs / 1000)),
          statusLabel: '已完成' as const,
          modeStatusLabel: `${MODE_LABELS[snapshot.mode]} · 已完成`,
          progressPercent: 100,
          completedAtMs: now(),
          lastEvent: 'completed' as const,
        };
        return publish(completedSnapshot);
      }

      return resetToIdle('stopped');
    },
    dispose: () => {
      clearTimer();
      listeners.clear();
    },
  };
};
