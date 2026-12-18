import dayjs from 'dayjs';
import type { FocusLog, PomodoroSettings } from '../src/types';
import type {
  FocusCycleState,
  FocusSessionLastEvent,
  FocusSessionSnapshot,
  FocusSessionStartInput,
  FocusSessionStopOptions,
} from '../src/shared/focusSessionTypes';
import { normalizePomodoroSettings } from '../src/shared/pomodoroSettings';

type TimerId = ReturnType<typeof setInterval>;

export interface FocusSessionRuntimeDeps {
  addFocusSession: (log: Omit<FocusLog, 'id'>) => Promise<void>;
  emitSnapshot?: (snapshot: FocusSessionSnapshot) => void;
  now?: () => number;
  setInterval?: typeof setInterval;
  clearInterval?: typeof clearInterval;
}

export interface FocusSessionIdlePreviewInput {
  mode?: FocusSessionSnapshot['mode'];
  customMinutes?: number;
  initialTimeSeconds?: number;
  remainingSeconds?: number;
  selection?: FocusSessionSnapshot['selection'];
}

export interface FocusSessionRuntime {
  getSnapshot: () => FocusSessionSnapshot;
  subscribe: (listener: (snapshot: FocusSessionSnapshot) => void) => () => void;
  setIdlePreview: (preview: FocusSessionIdlePreviewInput) => FocusSessionSnapshot;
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

const PHASE_LABELS = {
  focus: '专注',
  shortBreak: '短休息',
  longBreak: '长休息',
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
  cycle: null,
});

const buildModeStatusLabel = (
  mode: FocusSessionSnapshot['mode'],
  statusLabel: FocusSessionSnapshot['statusLabel'],
  cycle?: FocusCycleState | null,
): string => {
  const modeLabel = MODE_LABELS[mode];
  if (!cycle) return `${modeLabel} · ${statusLabel}`;
  if (cycle.phase === 'focus') {
    return `${modeLabel} · 第 ${cycle.roundInSet}/${cycle.roundsPerSet} 轮 · ${statusLabel}`;
  }

  const anchor = cycle.phase === 'longBreak'
    ? `第 ${cycle.setIndex} 组结束`
    : `第 ${cycle.roundInSet}/${cycle.roundsPerSet} 轮后`;
  return `${modeLabel} · ${PHASE_LABELS[cycle.phase]} · ${anchor} · ${statusLabel}`;
};

const buildCycleState = (config: PomodoroSettings): FocusCycleState => ({
  phase: 'focus',
  roundInSet: 1,
  setIndex: 1,
  roundsPerSet: config.rounds,
  totalSets: config.sets,
  completedFocusRounds: 0,
  plannedFocusRounds: config.sets > 0 ? config.sets * config.rounds : 0,
});

/** 纯函数：返回下一阶段；返回 null 表示整套循环结束。 */
export const resolveNextCycleState = (
  current: FocusCycleState,
  config: PomodoroSettings,
): FocusCycleState | null => {
  const shared = {
    roundsPerSet: current.roundsPerSet,
    totalSets: current.totalSets,
    plannedFocusRounds: current.plannedFocusRounds,
  };

  if (current.phase === 'focus') {
    const completed = current.completedFocusRounds + 1;
    if (config.sets > 0 && completed >= config.sets * config.rounds) return null;

    if (current.roundInSet >= config.rounds) {
      if (config.longBreakMinutes > 0) {
        return {
          ...shared,
          phase: 'longBreak',
          roundInSet: current.roundInSet,
          setIndex: current.setIndex,
          completedFocusRounds: completed,
        };
      }
      return {
        ...shared,
        phase: 'focus',
        roundInSet: 1,
        setIndex: current.setIndex + 1,
        completedFocusRounds: completed,
      };
    }

    if (config.shortBreakMinutes > 0) {
      return {
        ...shared,
        phase: 'shortBreak',
        roundInSet: current.roundInSet,
        setIndex: current.setIndex,
        completedFocusRounds: completed,
      };
    }
    return {
      ...shared,
      phase: 'focus',
      roundInSet: current.roundInSet + 1,
      setIndex: current.setIndex,
      completedFocusRounds: completed,
    };
  }

  if (current.phase === 'longBreak') {
    return {
      ...shared,
      phase: 'focus',
      roundInSet: 1,
      setIndex: current.setIndex + 1,
      completedFocusRounds: current.completedFocusRounds,
    };
  }

  return {
    ...shared,
    phase: 'focus',
    roundInSet: current.roundInSet + 1,
    setIndex: current.setIndex,
    completedFocusRounds: current.completedFocusRounds,
  };
};

const phaseDurationSeconds = (
  cycle: FocusCycleState,
  config: PomodoroSettings,
  focusSeconds: number,
): number => {
  if (cycle.phase === 'focus') return Math.max(1, focusSeconds);
  if (cycle.phase === 'shortBreak') return config.shortBreakMinutes * 60;
  return config.longBreakMinutes * 60;
};

export const createFocusSessionRuntime = ({
  addFocusSession,
  emitSnapshot,
  now = () => Date.now(),
  setInterval: scheduleInterval = setInterval,
  clearInterval: cancelInterval = clearInterval,
}: FocusSessionRuntimeDeps): FocusSessionRuntime => {
  let snapshot = createIdleSnapshot();
  let cycleConfig: PomodoroSettings | null = null;
  let focusSecondsForCycle = 0;
  let runningSinceMs: number | null = null;
  let elapsedMsSnapshot = 0;
  let timerId: TimerId | null = null;
  let didComplete = false;
  let sessionGeneration = 0;
  let isCompletingPhase = false;
  let userActionDuringCompletion: 'none' | 'pause' | 'stop' = 'none';
  let inFlightCompletionPromise: Promise<void> | null = null;
  let currentPhasePersisted = false;
  const listeners = new Set<(next: FocusSessionSnapshot) => void>();

  const isSameSelection = (
    left: FocusSessionSnapshot['selection'],
    right: FocusSessionSnapshot['selection'],
  ): boolean => {
    if (left === right) return true;
    if (!left || !right) return false;
    if (left.type !== right.type || left.label !== right.label) return false;
    if (left.type === 'task' && right.type === 'task') return left.taskId === right.taskId;
    if (left.type === 'habit' && right.type === 'habit') return left.habitId === right.habitId;
    return true;
  };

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
        selection: snapshot.selection,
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
    const statusLabel: FocusSessionSnapshot['statusLabel'] = snapshot.status === 'running'
      ? (snapshot.cycle && snapshot.cycle.phase !== 'focus' ? '休息中' : '专注中')
      : '暂停中';

    return {
      ...snapshot,
      hasStarted: true,
      isActive: snapshot.status === 'running',
      timeSeconds,
      elapsedMs,
      displayTime: formatTime(timeSeconds),
      statusLabel,
      modeStatusLabel: buildModeStatusLabel(snapshot.mode, statusLabel, snapshot.cycle),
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
    sessionGeneration += 1;
    currentPhasePersisted = false;
    runningSinceMs = null;
    elapsedMsSnapshot = 0;
    didComplete = false;
    cycleConfig = null;
    focusSecondsForCycle = 0;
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
    if (currentPhasePersisted) return;
    if (!snapshot.startedDate || !snapshot.startedTime || !snapshot.selection) return;

    const elapsedSeconds = Math.max(0, Math.floor(snapshot.elapsedMs / 1000));
    const duration = snapshot.mode === 'stopwatch'
      ? Math.floor(elapsedSeconds / 60)
      : Math.floor((snapshot.initialTimeSeconds - snapshot.timeSeconds) / 60);

    if (duration < 1 && !completed) return;

    currentPhasePersisted = true;
    try {
      await addFocusSession({
        date: snapshot.startedDate,
        startTime: snapshot.startedTime,
        endTime: dayjs(now()).format('HH:mm'),
        duration: Math.max(1, duration),
        tag: snapshot.selection.label.trim() || '专注',
        taskId: snapshot.selection.type === 'task' ? snapshot.selection.taskId : undefined,
        habitId: snapshot.selection.type === 'habit' ? snapshot.selection.habitId : undefined,
      });
    } catch (error) {
      currentPhasePersisted = false;
      throw error;
    }
  };

  const enterPhase = (nextCycle: FocusCycleState, autoStart: boolean) => {
    const config = cycleConfig;
    if (!config) return snapshot;

    const seconds = phaseDurationSeconds(nextCycle, config, focusSecondsForCycle);
    const phaseStartedAtMs = now();
    const statusLabel: FocusSessionSnapshot['statusLabel'] = autoStart
      ? (nextCycle.phase === 'focus' ? '专注中' : '休息中')
      : '暂停中';

    currentPhasePersisted = false;
    elapsedMsSnapshot = 0;
    runningSinceMs = autoStart ? phaseStartedAtMs : null;
    didComplete = false;
    clearTimer();

    snapshot = {
      ...createIdleSnapshot(),
      status: autoStart ? 'running' : 'paused',
      mode: 'pomodoro',
      customMinutes: snapshot.customMinutes,
      selection: snapshot.selection,
      cycle: nextCycle,
      hasStarted: true,
      isActive: autoStart,
      timeSeconds: seconds,
      initialTimeSeconds: seconds,
      elapsedMs: 0,
      startedAtMs: phaseStartedAtMs,
      startedDate: dayjs(phaseStartedAtMs).format('YYYY-MM-DD'),
      startedTime: dayjs(phaseStartedAtMs).format('HH:mm'),
      displayTime: formatTime(seconds),
      statusLabel,
      modeStatusLabel: buildModeStatusLabel('pomodoro', statusLabel, nextCycle),
      progressPercent: 0,
      completedAtMs: null,
      lastEvent: 'phase-changed',
    };

    if (autoStart) ensureTimer();
    return publish(snapshot);
  };

  const finishCountdown = async () => {
    if (didComplete || snapshot.status !== 'running') return;
    didComplete = true;
    const generation = sessionGeneration;
    const endedAtMs = now();
    elapsedMsSnapshot = getElapsedMsAt(endedAtMs);
    runningSinceMs = null;
    clearTimer();

    // 先把结束瞬间的计时值写入内存态并立刻退出 'running'，防止异步落库期间发生状态竞争。
    const ended = buildSnapshot(endedAtMs, 'completed');
    const isFocusPhase = !ended.cycle || ended.cycle.phase === 'focus';
    const config = cycleConfig;
    const nextCycle = config && ended.cycle
      ? resolveNextCycleState(ended.cycle, config)
      : null;

    if (nextCycle && config) {
      snapshot = {
        ...ended,
        status: 'paused',
        isActive: false,
        statusLabel: '暂停中',
        modeStatusLabel: buildModeStatusLabel(ended.mode, '暂停中', ended.cycle),
      };
      isCompletingPhase = true;
      userActionDuringCompletion = 'none';
      const persistPromise = (async () => {
        try {
          if (isFocusPhase) {
            await persistCurrentSession(true);
          }
        } finally {
          isCompletingPhase = false;
          inFlightCompletionPromise = null;
        }
      })();
      inFlightCompletionPromise = persistPromise;
      await persistPromise;

      if (generation !== sessionGeneration || userActionDuringCompletion !== 'none') {
        return;
      }

      enterPhase(nextCycle, config.autoStartNext);
      return;
    }

    const completedSnapshot: FocusSessionSnapshot = {
      ...ended,
      status: 'completed',
      hasStarted: false,
      isActive: false,
      timeSeconds: 0,
      elapsedMs: elapsedMsSnapshot,
      displayTime: formatTime(ended.initialTimeSeconds > 0 ? ended.initialTimeSeconds : Math.floor(ended.elapsedMs / 1000)),
      statusLabel: '已完成',
      modeStatusLabel: `${MODE_LABELS[ended.mode]} · 已完成`,
      progressPercent: 100,
      completedAtMs: endedAtMs,
      lastEvent: 'completed',
      cycle: ended.cycle ?? null,
    };

    // 非循环会话沿用既有顺序：先同步发布完成态，再落库，避免改动完成通知时序。
    publish(completedSnapshot);
    if (isFocusPhase) {
      isCompletingPhase = true;
      const persistPromise = (async () => {
        try {
          await persistCurrentSession(true);
        } finally {
          isCompletingPhase = false;
          inFlightCompletionPromise = null;
        }
      })();
      inFlightCompletionPromise = persistPromise;
      await persistPromise;
      if (generation !== sessionGeneration) {
        return;
      }
      publish(completedSnapshot);
    }
    if (generation === sessionGeneration) {
      cycleConfig = null;
      focusSecondsForCycle = 0;
    }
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
      void finishCountdown();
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
    setIdlePreview: (preview) => {
      if (snapshot.status !== 'idle') {
        return snapshot;
      }

      const nextMode = preview.mode ?? snapshot.mode;
      const nextCustomMinutes =
        typeof preview.customMinutes === 'number' && Number.isFinite(preview.customMinutes)
          ? Math.max(1, Math.floor(preview.customMinutes))
          : snapshot.customMinutes;

      let nextSeconds = snapshot.initialTimeSeconds;
      if (typeof preview.initialTimeSeconds === 'number' && Number.isFinite(preview.initialTimeSeconds)) {
        nextSeconds = Math.max(0, Math.floor(preview.initialTimeSeconds));
      } else if (typeof preview.remainingSeconds === 'number' && Number.isFinite(preview.remainingSeconds)) {
        nextSeconds = Math.max(0, Math.floor(preview.remainingSeconds));
      } else if (nextMode === 'stopwatch') {
        nextSeconds = 0;
      } else if (
        nextMode === 'custom' &&
        typeof preview.customMinutes === 'number' &&
        Number.isFinite(preview.customMinutes)
      ) {
        nextSeconds = nextCustomMinutes * 60;
      }

      const nextSelection = preview.selection !== undefined ? preview.selection : snapshot.selection;

      if (
        nextMode === snapshot.mode &&
        nextCustomMinutes === snapshot.customMinutes &&
        nextSeconds === snapshot.initialTimeSeconds &&
        nextSeconds === snapshot.timeSeconds &&
        isSameSelection(nextSelection, snapshot.selection)
      ) {
        return snapshot;
      }

      const nextSnapshot: FocusSessionSnapshot = {
        ...createIdleSnapshot(),
        mode: nextMode,
        customMinutes: nextCustomMinutes,
        selection: nextSelection,
        initialTimeSeconds: nextSeconds,
        timeSeconds: nextSeconds,
        displayTime: formatTime(nextSeconds),
        modeStatusLabel: `${MODE_LABELS[nextMode]} · 未开始`,
        lastEvent: 'idle',
      };

      return publish(nextSnapshot);
    },
    start: async (input) => {
      if (snapshot.status === 'running' || snapshot.status === 'paused') {
        return snapshot;
      }

      sessionGeneration += 1;
      currentPhasePersisted = false;
      userActionDuringCompletion = 'none';

      const config = input.mode === 'pomodoro' && input.cycle?.enabled
        ? normalizePomodoroSettings(input.cycle)
        : null;
      cycleConfig = config;
      focusSecondsForCycle = Math.max(1, input.initialTimeSeconds);

      const cycle = config ? buildCycleState(config) : null;
      const initialTimeSeconds = cycle && config
        ? phaseDurationSeconds(cycle, config, focusSecondsForCycle)
        : input.initialTimeSeconds;
      const startedAtMs = now();
      const statusLabel: FocusSessionSnapshot['statusLabel'] = '专注中';

      runningSinceMs = startedAtMs;
      elapsedMsSnapshot = 0;
      didComplete = false;
      snapshot = {
        ...createIdleSnapshot(),
        status: 'running',
        mode: input.mode,
        customMinutes: Math.max(1, Math.floor(input.customMinutes || 1)),
        selection: input.selection,
        cycle,
        hasStarted: true,
        isActive: true,
        timeSeconds: initialTimeSeconds,
        initialTimeSeconds,
        elapsedMs: 0,
        startedAtMs,
        startedDate: dayjs(startedAtMs).format('YYYY-MM-DD'),
        startedTime: dayjs(startedAtMs).format('HH:mm'),
        displayTime: formatTime(initialTimeSeconds),
        statusLabel,
        modeStatusLabel: buildModeStatusLabel(input.mode, statusLabel, cycle),
        progressPercent: 0,
        completedAtMs: null,
        lastEvent: 'started',
      };
      ensureTimer();
      return publish(snapshot);
    },
    pause: () => {
      if (isCompletingPhase && snapshot.status === 'paused') {
        userActionDuringCompletion = 'pause';
        sessionGeneration += 1;
        return publishComputed('paused');
      }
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
      if (snapshot.status !== 'paused' || isCompletingPhase) return snapshot;
      const resumedAtMs = now();
      // 手动衔接：阶段切换后等待用户确认的时间不应算进专注开始时间。
      if (snapshot.lastEvent === 'phase-changed' && snapshot.elapsedMs === 0) {
        snapshot = {
          ...snapshot,
          startedAtMs: resumedAtMs,
          startedDate: dayjs(resumedAtMs).format('YYYY-MM-DD'),
          startedTime: dayjs(resumedAtMs).format('HH:mm'),
        };
      }
      runningSinceMs = resumedAtMs;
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

      sessionGeneration += 1;
      if (isCompletingPhase) {
        userActionDuringCompletion = 'stop';
      }

      elapsedMsSnapshot = getElapsedMsAt(now());
      runningSinceMs = null;
      const stopSnapshot = buildSnapshot(now(), options.completed ? 'completed' : 'stopped');
      snapshot = stopSnapshot;
      clearTimer();

      if (inFlightCompletionPromise) {
        try {
          await inFlightCompletionPromise;
        } catch {
          // Ensure stop finishes cleanup even if in-flight persistence failed.
        }
      }

      const isFocusPhase = !stopSnapshot.cycle || stopSnapshot.cycle.phase === 'focus';
      if (options.save && isFocusPhase && !currentPhasePersisted) {
        await persistCurrentSession(Boolean(options.completed));
      }

      if (options.completed) {
        const completedSnapshot: FocusSessionSnapshot = {
          ...stopSnapshot,
          status: 'completed',
          hasStarted: false,
          isActive: false,
          timeSeconds: 0,
          displayTime: formatTime(stopSnapshot.initialTimeSeconds > 0 ? stopSnapshot.initialTimeSeconds : Math.floor(stopSnapshot.elapsedMs / 1000)),
          statusLabel: '已完成',
          modeStatusLabel: `${MODE_LABELS[stopSnapshot.mode]} · 已完成`,
          progressPercent: 100,
          completedAtMs: now(),
          lastEvent: 'completed',
        };
        cycleConfig = null;
        focusSecondsForCycle = 0;
        currentPhasePersisted = false;
        return publish(completedSnapshot);
      }

      return resetToIdle('stopped');
    },
    dispose: () => {
      sessionGeneration += 1;
      clearTimer();
      listeners.clear();
    },
  };
};
