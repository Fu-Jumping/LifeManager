import { performance } from 'node:perf_hooks';
import dayjs from 'dayjs';
import type { FocusLog, PomodoroSettings } from '../src/types';
import type {
  FocusActiveSegment,
  FocusCycleState,
  FocusSessionLastEvent,
  FocusSessionSnapshot,
  FocusSessionStartInput,
  FocusSessionStopOptions,
} from '../src/shared/focusSessionTypes';
import { normalizePomodoroSettings } from '../src/shared/pomodoroSettings';

type TimerId = ReturnType<typeof setInterval>;

export type FocusSessionPersistInput = Omit<FocusLog, 'id'> & {
  segments?: FocusActiveSegment[];
};

export interface FocusSessionRuntimeDeps {
  addFocusSession: (log: FocusSessionPersistInput) => Promise<void>;
  onPersistFailed?: (
    log: FocusSessionPersistInput,
    error: unknown,
  ) => Promise<boolean | void> | boolean | void;
  onPersistError?: (error: unknown, snapshot: FocusSessionSnapshot) => void;
  emitSnapshot?: (snapshot: FocusSessionSnapshot) => void;
  onPhaseChanged?: (snapshot: FocusSessionSnapshot) => void;
  /** 可选初始状态快照（供 Dry-Run 沙箱同步真实运行/暂停态）。 */
  initialSnapshot?: FocusSessionSnapshot | null;
  now?: () => number;
  monotonicNow?: () => number;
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
  abortForDatabaseChange: () => Promise<FocusSessionSnapshot>;
  flushPendingPersistence: () => Promise<number>;
  getPendingPersistenceCount: () => number;
  onPowerSuspend: () => void;
  onPowerResume: () => void;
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

const PAUSE_SPLIT_GAP_MS = 60_000;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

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
  cumulativeFocusMs: 0,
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
  onPersistFailed,
  onPersistError,
  emitSnapshot,
  onPhaseChanged,
  initialSnapshot,
  now,
  monotonicNow,
  setInterval: scheduleInterval = setInterval,
  clearInterval: cancelInterval = clearInterval,
}: FocusSessionRuntimeDeps): FocusSessionRuntime => {
  const wallNow = now ?? (() => Date.now());
  const rawMonoNow = monotonicNow ?? (now ? () => now() : () => performance.now());
  let monoSleepOffsetMs = 0;
  let suspendedAtWallMs: number | null = null;
  let suspendedAtMonoMs: number | null = null;
  const monoNow = () => rawMonoNow() + monoSleepOffsetMs;

  let snapshot = initialSnapshot ? structuredClone(initialSnapshot) : createIdleSnapshot();
  let cycleConfig: PomodoroSettings | null = null;
  let focusSecondsForCycle = 0;
  let runningSinceMonoMs: number | null = snapshot.status === 'running' ? monoNow() : null;
  let elapsedMsSnapshot = Math.max(0, Number.isFinite(snapshot.elapsedMs) ? snapshot.elapsedMs : 0);
  const initialCumulative = Math.max(
    0,
    typeof snapshot.cumulativeFocusMs === 'number' && Number.isFinite(snapshot.cumulativeFocusMs)
      ? snapshot.cumulativeFocusMs
      : 0,
  );
  let cumulativeFocusMs =
    !snapshot.cycle || snapshot.cycle.phase === 'focus'
      ? Math.max(0, initialCumulative - elapsedMsSnapshot)
      : initialCumulative;
  let activeSegmentStartWallMs: number | null = null;
  let activeSegmentStartMonoMs: number | null = null;
  let activeSegmentRemainingMs = Number.POSITIVE_INFINITY;
  let activeSegments: FocusActiveSegment[] = [];
  let timerId: TimerId | null = null;
  let didComplete = false;
  let sessionGeneration = 0;
  let publishSeq = 0;
  let isCompletingPhase = false;
  let userActionDuringCompletion: 'none' | 'pause' | 'stop-save' | 'stop-discard' | 'abort' = 'none';
  const isStopSaveDuringCompletion = () => userActionDuringCompletion === 'stop-save';
  let inFlightCompletionPromise: Promise<void> | null = null;
  let activeCompletionToken: object | null = null;
  let inFlightStopPromise: Promise<FocusSessionSnapshot> | null = null;
  let currentPhasePersisted = false;
  let isPersistingPhase = false;
  let currentPhaseToken: object = {};
  let pendingPersistFailures: FocusSessionPersistInput[] = [];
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

  const resetActiveSegments = () => {
    activeSegmentStartWallMs = null;
    activeSegmentStartMonoMs = null;
    activeSegmentRemainingMs = Number.POSITIVE_INFINITY;
    activeSegments = [];
  };

  const openActiveSegment = (wallMs: number, monoMs: number) => {
    activeSegmentStartWallMs = wallMs;
    activeSegmentStartMonoMs = monoMs;
    activeSegmentRemainingMs = snapshot.mode === 'stopwatch'
      ? Number.POSITIVE_INFINITY
      : Math.max(0, snapshot.initialTimeSeconds * 1000 - elapsedMsSnapshot);
  };

  const closeActiveSegment = (wallMs: number, monoMs: number) => {
    if (activeSegmentStartWallMs === null || activeSegmentStartMonoMs === null) {
      return;
    }
    const startWallMs = activeSegmentStartWallMs;
    const rawMonoDelta = Math.max(0, monoMs - activeSegmentStartMonoMs);
    const clampedDelta = Number.isFinite(activeSegmentRemainingMs)
      ? Math.min(rawMonoDelta, activeSegmentRemainingMs)
      : rawMonoDelta;
    // F-03: 段终点严格由单调时钟差值推导，同时免疫墙钟回拨与向前跳变（DST / NTP）。
    const endWallMs = startWallMs + clampedDelta;
    if (endWallMs > startWallMs) {
      activeSegments.push({ startMs: startWallMs, endMs: endWallMs });
    }
    activeSegmentStartWallMs = null;
    activeSegmentStartMonoMs = null;
    activeSegmentRemainingMs = Number.POSITIVE_INFINITY;
  };

  const shouldAttachSegmentsForPersist = (segments: FocusActiveSegment[]): boolean => {
    if (segments.length === 0) return false;
    const first = segments[0]!;
    const last = segments[segments.length - 1]!;
    const spans24Hours = last.endMs - first.startMs >= MS_PER_DAY - 60_000;
    if (spans24Hours) return true;
    if (segments.length === 1) {
      return (
        last.endMs - first.startMs >= 60_000
        && dayjs(first.startMs).format('HH:mm') === dayjs(last.endMs).format('HH:mm')
      );
    }
    return segments.some((seg, idx) => {
      if (idx === 0) return false;
      const prev = segments[idx - 1]!;
      return (
        seg.startMs - prev.endMs >= PAUSE_SPLIT_GAP_MS
        || dayjs(prev.endMs).format('YYYY-MM-DD') !== dayjs(seg.startMs).format('YYYY-MM-DD')
      );
    });
  };

  const getElapsedMsAt = (monoNowMs: number): number => {
    const runningDelta = snapshot.status === 'running' && runningSinceMonoMs !== null
      ? Math.max(0, monoNowMs - runningSinceMonoMs)
      : 0;
    const rawElapsed = Math.max(0, elapsedMsSnapshot + runningDelta);
    if (snapshot.mode !== 'stopwatch' && snapshot.initialTimeSeconds > 0) {
      return Math.min(rawElapsed, snapshot.initialTimeSeconds * 1000);
    }
    return rawElapsed;
  };

  const buildSnapshot = (
    monoNowMs: number,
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
        ...(snapshot.lastStoppedElapsedMs !== undefined ? { lastStoppedElapsedMs: snapshot.lastStoppedElapsedMs } : {}),
        ...(snapshot.lastStopSaved !== undefined ? { lastStopSaved: snapshot.lastStopSaved } : {}),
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
        cumulativeFocusMs: 0,
      };
    }

    const elapsedMs = getElapsedMsAt(monoNowMs);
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
    const effectiveCumulativeFocusMs = !snapshot.cycle || snapshot.cycle.phase === 'focus'
      ? cumulativeFocusMs + elapsedMs
      : cumulativeFocusMs;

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
      cumulativeFocusMs: effectiveCumulativeFocusMs,
    };
  };

  const publish = (
    next: FocusSessionSnapshot,
  ): FocusSessionSnapshot => {
    publishSeq += 1;
    snapshot = { ...next, seq: publishSeq };
    emitSnapshot?.(snapshot);
    listeners.forEach((listener) => listener(snapshot));
    return snapshot;
  };

  const publishComputed = (lastEvent: FocusSessionLastEvent = snapshot.lastEvent) =>
    publish(buildSnapshot(monoNow(), lastEvent));

  const resetToIdle = (
    lastEvent: FocusSessionLastEvent,
    stopMeta?: { lastStoppedElapsedMs: number; lastStopSaved: boolean },
  ) => {
    const previousMode = snapshot.mode;
    const previousCustomMinutes = snapshot.customMinutes;
    const previousInitialTimeSeconds = cycleConfig && focusSecondsForCycle > 0
      ? focusSecondsForCycle
      : snapshot.initialTimeSeconds;
    sessionGeneration += 1;
    currentPhaseToken = {};
    currentPhasePersisted = false;
    isPersistingPhase = false;
    runningSinceMonoMs = null;
    elapsedMsSnapshot = 0;
    cumulativeFocusMs = 0;
    didComplete = false;
    cycleConfig = null;
    focusSecondsForCycle = 0;
    resetActiveSegments();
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
      ...(stopMeta ? { lastStoppedElapsedMs: stopMeta.lastStoppedElapsedMs, lastStopSaved: stopMeta.lastStopSaved } : {}),
    };
    return publish(snapshot);
  };

  const buildCurrentSessionPersistPayload = (
    completed: boolean,
  ): FocusSessionPersistInput | null => {
    if (currentPhasePersisted || isPersistingPhase) return null;
    if (!snapshot.startedDate || !snapshot.startedTime || !snapshot.selection) return null;

    const elapsedSeconds = Math.max(0, Math.floor(snapshot.elapsedMs / 1000));
    const duration = snapshot.mode === 'stopwatch'
      ? Math.floor(elapsedSeconds / 60)
      : Math.floor((snapshot.initialTimeSeconds - snapshot.timeSeconds) / 60);

    if (duration < 1 && !completed) return null;

    const segments = activeSegments.filter((seg) => seg.endMs > seg.startMs);
    const firstStartMs = segments[0]?.startMs ?? snapshot.startedAtMs ?? wallNow();
    const lastEndMs = segments[segments.length - 1]?.endMs ?? wallNow();
    const date = segments.length > 0 ? dayjs(firstStartMs).format('YYYY-MM-DD') : snapshot.startedDate;
    const startTime = segments.length > 0 ? dayjs(firstStartMs).format('HH:mm') : snapshot.startedTime;
    const endTime = dayjs(lastEndMs).format('HH:mm');
    const attachSegments = shouldAttachSegmentsForPersist(segments);

    return {
      date,
      startTime,
      endTime,
      duration: Math.max(1, duration),
      tag: snapshot.selection.label.trim() || '专注',
      taskId: snapshot.selection.type === 'task' ? snapshot.selection.taskId : undefined,
      habitId: snapshot.selection.type === 'habit' ? snapshot.selection.habitId : undefined,
      ...(attachSegments ? { segments: segments.map((seg) => ({ ...seg })) } : {}),
    };
  };

  const flushPendingPersistence = async (): Promise<number> => {
    let flushed = 0;
    while (pendingPersistFailures.length > 0) {
      const head = pendingPersistFailures[0]!;
      await addFocusSession(head);
      pendingPersistFailures.shift();
      flushed += 1;
    }
    return flushed;
  };

  const persistPayload = async (payload: FocusSessionPersistInput): Promise<boolean> => {
    const phaseToken = currentPhaseToken;
    isPersistingPhase = true;
    try {
      await addFocusSession(payload);
      if (phaseToken === currentPhaseToken) {
        currentPhasePersisted = true;
      }
      if (pendingPersistFailures.length > 0) {
        await flushPendingPersistence().catch((flushErr) => {
          console.error('[focusSessionRuntime] Failed to flush previously failed focus completions:', flushErr);
        });
      }
      return true;
    } finally {
      if (phaseToken === currentPhaseToken) {
        isPersistingPhase = false;
      }
    }
  };

  const persistCurrentSession = async (completed: boolean): Promise<boolean> => {
    const payload = buildCurrentSessionPersistPayload(completed);
    if (!payload) return false;
    return persistPayload(payload);
  };

  const enterPhase = (
    nextCycle: FocusCycleState,
    autoStart: boolean,
    options: { notifyPhaseChanged?: boolean } = {},
  ) => {
    const config = cycleConfig;
    if (!config) return snapshot;

    const seconds = phaseDurationSeconds(nextCycle, config, focusSecondsForCycle);
    const phaseStartedWallMs = wallNow();
    const phaseStartedMonoMs = monoNow();
    const statusLabel: FocusSessionSnapshot['statusLabel'] = autoStart
      ? (nextCycle.phase === 'focus' ? '专注中' : '休息中')
      : '暂停中';

    currentPhaseToken = {};
    currentPhasePersisted = false;
    isPersistingPhase = false;
    elapsedMsSnapshot = 0;
    runningSinceMonoMs = autoStart ? phaseStartedMonoMs : null;
    didComplete = false;
    resetActiveSegments();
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
      startedAtMs: phaseStartedWallMs,
      startedDate: dayjs(phaseStartedWallMs).format('YYYY-MM-DD'),
      startedTime: dayjs(phaseStartedWallMs).format('HH:mm'),
      displayTime: formatTime(seconds),
      statusLabel,
      modeStatusLabel: buildModeStatusLabel('pomodoro', statusLabel, nextCycle),
      progressPercent: 0,
      completedAtMs: null,
      lastEvent: 'phase-changed',
      cumulativeFocusMs,
    };

    if (autoStart) {
      openActiveSegment(phaseStartedWallMs, phaseStartedMonoMs);
      ensureTimer();
    }
    const published = publish(snapshot);
    if (options.notifyPhaseChanged !== false) {
      onPhaseChanged?.(published);
    }
    return published;
  };

  const finishCountdown = async () => {
    if (didComplete || snapshot.status !== 'running') return;
    didComplete = true;
    const generation = sessionGeneration;
    const endedWallMs = wallNow();
    const endedMonoMs = monoNow();
    closeActiveSegment(endedWallMs, endedMonoMs);
    const rawElapsedMs = getElapsedMsAt(endedMonoMs);
    elapsedMsSnapshot = snapshot.mode !== 'stopwatch' && snapshot.initialTimeSeconds > 0
      ? Math.min(rawElapsedMs, snapshot.initialTimeSeconds * 1000)
      : rawElapsedMs;
    const completedWallMs = activeSegments.length > 0
      ? activeSegments[activeSegments.length - 1]!.endMs
      : endedWallMs;
    runningSinceMonoMs = null;
    clearTimer();

    // 先把结束瞬间的计时值写入内存态并立刻退出 'running'，防止异步落库期间发生状态竞争。
    const ended = buildSnapshot(endedMonoMs, 'completed');
    const isFocusPhase = !ended.cycle || ended.cycle.phase === 'focus';
    const completedFocusMs = isFocusPhase ? elapsedMsSnapshot : 0;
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
        lastEvent: 'paused',
      };
      const payloadToPersist = isFocusPhase ? buildCurrentSessionPersistPayload(true) : null;
      const phaseToken = currentPhaseToken;
      isCompletingPhase = true;
      userActionDuringCompletion = 'none';
      let persistError: unknown = null;
      let persistDeferred = false;
      const completionToken = {};
      activeCompletionToken = completionToken;
      const persistPromise = (async () => {
        try {
          if (payloadToPersist) {
            await persistPayload(payloadToPersist);
          }
        } catch (error) {
          persistError = error;
          console.error('[focusSessionRuntime] Failed to persist cycle focus session:', error);
          const canAttemptDefer =
            Boolean(payloadToPersist)
            && phaseToken === currentPhaseToken
            && (generation === sessionGeneration || isStopSaveDuringCompletion());
          if (canAttemptDefer && payloadToPersist) {
            if (onPersistFailed) {
              try {
                const handled = await onPersistFailed(payloadToPersist, error);
                if (handled !== false && phaseToken === currentPhaseToken) {
                  persistDeferred = true;
                  currentPhasePersisted = true;
                }
              } catch (deferError) {
                console.error('[focusSessionRuntime] onPersistFailed threw for cycle focus session:', deferError);
              }
            }
            if (!persistDeferred && generation === sessionGeneration && phaseToken === currentPhaseToken) {
              pendingPersistFailures.push(payloadToPersist);
            }
          }
        } finally {
          if (activeCompletionToken === completionToken) {
            isCompletingPhase = false;
            inFlightCompletionPromise = null;
            activeCompletionToken = null;
          }
        }
      })();
      inFlightCompletionPromise = persistPromise;
      await persistPromise;

      const actionDuringCompletion = userActionDuringCompletion as 'none' | 'pause' | 'stop-save' | 'stop-discard' | 'abort';
      if (
        generation !== sessionGeneration
        || actionDuringCompletion === 'stop-save'
        || actionDuringCompletion === 'stop-discard'
        || actionDuringCompletion === 'abort'
      ) {
        return;
      }

      const unhandledPersistFailure = Boolean(persistError && !persistDeferred);
      if (isFocusPhase && !unhandledPersistFailure) {
        cumulativeFocusMs += completedFocusMs;
      }
      // FOC-06 / CALFOC-7: 落库途中若用户点了暂停或发生未被接管的落库失败，进入下一阶段暂停态并清零 didComplete；
      // 落库失败时不触发休息切换庆祝提示，并通过 onPersistError 暴露故障。
      const autoStartNext =
        unhandledPersistFailure || actionDuringCompletion === 'pause'
          ? false
          : config.autoStartNext;
      userActionDuringCompletion = 'none';
      const nextPublished = enterPhase(nextCycle, autoStartNext, {
        notifyPhaseChanged: !unhandledPersistFailure,
      });
      if (unhandledPersistFailure) {
        onPersistError?.(persistError, nextPublished);
      }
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
      completedAtMs: completedWallMs,
      lastEvent: 'completed',
      cycle: ended.cycle ?? null,
      cumulativeFocusMs: 0,
    };

    // CALFOC-7: 必须先完成落库（或由延后队列可靠接管）后再发布 'completed' 通知，避免写库失败前误报“已完成”。
    snapshot = {
      ...ended,
      status: 'paused',
      hasStarted: true,
      isActive: false,
      statusLabel: '暂停中',
      modeStatusLabel: buildModeStatusLabel(ended.mode, '暂停中', ended.cycle),
      lastEvent: 'paused',
    };
    const payloadToPersist = isFocusPhase ? buildCurrentSessionPersistPayload(true) : null;
    if (payloadToPersist) {
      const phaseToken = currentPhaseToken;
      isCompletingPhase = true;
      userActionDuringCompletion = 'none';
      let persistError: unknown = null;
      let persistDeferred = false;
      const completionToken = {};
      activeCompletionToken = completionToken;
      const persistPromise = (async () => {
        try {
          await persistPayload(payloadToPersist);
        } catch (error) {
          persistError = error;
          console.error('[focusSessionRuntime] Failed to persist completed focus session:', error);
          const canAttemptDefer =
            phaseToken === currentPhaseToken
            && (generation === sessionGeneration || isStopSaveDuringCompletion());
          if (canAttemptDefer && onPersistFailed) {
            try {
              const handled = await onPersistFailed(payloadToPersist, error);
              if (handled !== false && phaseToken === currentPhaseToken) {
                persistDeferred = true;
                currentPhasePersisted = true;
              }
            } catch (deferError) {
              console.error('[focusSessionRuntime] onPersistFailed threw for completed focus session:', deferError);
            }
          }
        } finally {
          if (activeCompletionToken === completionToken) {
            isCompletingPhase = false;
            inFlightCompletionPromise = null;
            activeCompletionToken = null;
          }
        }
      })();
      inFlightCompletionPromise = persistPromise;
      await persistPromise;
      if (generation !== sessionGeneration) {
        return;
      }
      if (persistError && !persistDeferred) {
        // STOR-4 / CALFOC-7: 落库失败且未被延后队列接管时，保留已完成片段并退回暂停态，不发布误导性的完成通知。
        didComplete = false;
        snapshot = {
          ...ended,
          status: 'paused',
          hasStarted: true,
          isActive: false,
          statusLabel: '暂停中',
          modeStatusLabel: buildModeStatusLabel(ended.mode, '暂停中', ended.cycle),
          elapsedMs: elapsedMsSnapshot,
          lastEvent: 'paused',
        };
        const pausedPublished = publish(snapshot);
        onPersistError?.(persistError, pausedPublished);
        return;
      }
    }
    if (generation === sessionGeneration) {
      resetActiveSegments();
      cycleConfig = null;
      focusSecondsForCycle = 0;
      cumulativeFocusMs = 0;
      publish(completedSnapshot);
    }
  };

  const tick = () => {
    if (snapshot.status !== 'running') return;
    const preview = buildSnapshot(monoNow());
    if (
      preview.mode !== 'stopwatch' &&
      preview.initialTimeSeconds > 0 &&
      preview.timeSeconds <= 0 &&
      Math.floor(preview.elapsedMs / 1000) >= preview.initialTimeSeconds
    ) {
      void finishCountdown().catch((error) => {
        console.error('[focusSessionRuntime] finishCountdown failed unexpectedly:', error);
      });
      return;
    }
    publish(preview);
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
      if (isCompletingPhase || (snapshot.status !== 'idle' && snapshot.status !== 'completed')) {
        return snapshot;
      }
      if (snapshot.status === 'completed') {
        resetActiveSegments();
        cycleConfig = null;
        focusSecondsForCycle = 0;
        cumulativeFocusMs = 0;
        currentPhaseToken = {};
        currentPhasePersisted = false;
        isPersistingPhase = false;
      }

      const nextMode = preview.mode ?? snapshot.mode;
      const hasExplicitCustomMinutes =
        typeof preview.customMinutes === 'number' && Number.isFinite(preview.customMinutes);
      const hasExplicitSeconds =
        (typeof preview.initialTimeSeconds === 'number' && Number.isFinite(preview.initialTimeSeconds))
        || (typeof preview.remainingSeconds === 'number' && Number.isFinite(preview.remainingSeconds));

      let nextSeconds = snapshot.initialTimeSeconds;
      if (typeof preview.initialTimeSeconds === 'number' && Number.isFinite(preview.initialTimeSeconds)) {
        nextSeconds = Math.max(0, Math.floor(preview.initialTimeSeconds));
      } else if (typeof preview.remainingSeconds === 'number' && Number.isFinite(preview.remainingSeconds)) {
        nextSeconds = Math.max(0, Math.floor(preview.remainingSeconds));
      } else if (nextMode === 'stopwatch') {
        nextSeconds = 0;
      } else if (
        (nextMode === 'custom' || nextMode === 'pomodoro') &&
        (hasExplicitCustomMinutes || nextSeconds <= 0)
      ) {
        const baseMinutes = hasExplicitCustomMinutes
          ? Math.max(1, Math.floor(preview.customMinutes!))
          : snapshot.customMinutes;
        nextSeconds = baseMinutes * 60;
      }

      const nextCustomMinutes = hasExplicitCustomMinutes
        ? Math.max(1, Math.floor(preview.customMinutes!))
        : hasExplicitSeconds && nextMode !== 'stopwatch' && nextSeconds > 0
          ? Math.max(1, Math.round(nextSeconds / 60))
          : snapshot.customMinutes;

      const nextSelection = preview.selection !== undefined ? preview.selection : snapshot.selection;

      if (
        snapshot.status === 'idle' &&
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
      if (inFlightStopPromise) {
        await inFlightStopPromise.catch(() => undefined);
      }
      if (inFlightCompletionPromise) {
        await inFlightCompletionPromise.catch(() => undefined);
      }
      if (snapshot.status === 'running' || snapshot.status === 'paused') {
        return snapshot;
      }

      if (input.mode !== 'stopwatch') {
        const safeInitial = Number(input.initialTimeSeconds);
        if (!Number.isFinite(safeInitial) || safeInitial <= 0) {
          throw new Error('非正计时模式下初始时长必须大于 0 秒');
        }
      }

      sessionGeneration += 1;
      currentPhaseToken = {};
      currentPhasePersisted = false;
      isPersistingPhase = false;
      userActionDuringCompletion = 'none';
      cumulativeFocusMs = 0;
      resetActiveSegments();

      const config = input.mode === 'pomodoro' && input.cycle?.enabled
        ? normalizePomodoroSettings(input.cycle)
        : null;
      cycleConfig = config;
      focusSecondsForCycle = Math.max(1, input.initialTimeSeconds);

      const cycle = config ? buildCycleState(config) : null;
      const initialTimeSeconds = cycle && config
        ? phaseDurationSeconds(cycle, config, focusSecondsForCycle)
        : input.initialTimeSeconds;
      const startedWallMs = wallNow();
      const startedMonoMs = monoNow();
      const statusLabel: FocusSessionSnapshot['statusLabel'] = '专注中';

      runningSinceMonoMs = startedMonoMs;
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
        startedAtMs: startedWallMs,
        startedDate: dayjs(startedWallMs).format('YYYY-MM-DD'),
        startedTime: dayjs(startedWallMs).format('HH:mm'),
        displayTime: formatTime(initialTimeSeconds),
        statusLabel,
        modeStatusLabel: buildModeStatusLabel(input.mode, statusLabel, cycle),
        progressPercent: 0,
        completedAtMs: null,
        lastEvent: 'started',
        cumulativeFocusMs: 0,
      };
      openActiveSegment(startedWallMs, startedMonoMs);
      ensureTimer();
      return publish(snapshot);
    },
    pause: () => {
      if (inFlightStopPromise) return snapshot;
      if (isCompletingPhase && snapshot.status === 'paused') {
        userActionDuringCompletion = 'pause';
        // 不递增 sessionGeneration，使 finishCountdown 落库完成后得以切入下一阶段暂停态并清零 didComplete。
        return publishComputed('paused');
      }
      if (snapshot.status !== 'running') return snapshot;
      const pauseWallMs = wallNow();
      const pauseMonoMs = monoNow();
      closeActiveSegment(pauseWallMs, pauseMonoMs);
      elapsedMsSnapshot = getElapsedMsAt(pauseMonoMs);
      runningSinceMonoMs = null;
      clearTimer();
      snapshot = {
        ...snapshot,
        status: 'paused',
        elapsedMs: elapsedMsSnapshot,
        isActive: false,
      };
      return publishComputed('paused');
    },
    resume: () => {
      if (inFlightStopPromise) return snapshot;
      if (snapshot.status !== 'paused' || isCompletingPhase) return snapshot;
      const resumedWallMs = wallNow();
      const resumedMonoMs = monoNow();
      // 手动衔接：阶段切换后等待用户确认的时间不应算进专注开始时间。
      if (snapshot.lastEvent === 'phase-changed' && snapshot.elapsedMs === 0) {
        snapshot = {
          ...snapshot,
          startedAtMs: resumedWallMs,
          startedDate: dayjs(resumedWallMs).format('YYYY-MM-DD'),
          startedTime: dayjs(resumedWallMs).format('HH:mm'),
        };
      }
      runningSinceMonoMs = resumedMonoMs;
      snapshot = {
        ...snapshot,
        status: 'running',
        isActive: true,
      };
      openActiveSegment(resumedWallMs, resumedMonoMs);
      ensureTimer();
      return publishComputed('resumed');
    },
    stop: (options) => {
      if (inFlightStopPromise) {
        return inFlightStopPromise;
      }
      if (snapshot.status !== 'running' && snapshot.status !== 'paused') {
        return Promise.resolve(snapshot);
      }

      sessionGeneration += 1;
      const stopGeneration = sessionGeneration;
      if (isCompletingPhase) {
        userActionDuringCompletion = options.save ? 'stop-save' : 'stop-discard';
      }

      const stopWallMs = wallNow();
      const stopMonoMs = monoNow();
      closeActiveSegment(stopWallMs, stopMonoMs);
      const rawElapsedMs = getElapsedMsAt(stopMonoMs);
      elapsedMsSnapshot = snapshot.mode !== 'stopwatch' && snapshot.initialTimeSeconds > 0
        ? Math.min(rawElapsedMs, snapshot.initialTimeSeconds * 1000)
        : rawElapsedMs;
      const stoppedElapsedMs = elapsedMsSnapshot;
      runningSinceMonoMs = null;
      const stopSnapshot = buildSnapshot(stopMonoMs, options.completed ? 'completed' : 'stopped');
      snapshot = stopSnapshot;
      clearTimer();

      const stopTask = (async (): Promise<FocusSessionSnapshot> => {
        const awaitedCompletion = Boolean(inFlightCompletionPromise);
        if (inFlightCompletionPromise) {
          try {
            await inFlightCompletionPromise;
          } catch {
            // Ensure stop finishes cleanup even if in-flight persistence failed.
          }
        }

        if (stopGeneration !== sessionGeneration) {
          return snapshot;
        }

        const isFocusPhase = !stopSnapshot.cycle || stopSnapshot.cycle.phase === 'focus';
        let lastStopSaved = isFocusPhase && currentPhasePersisted;
        if (options.save && isFocusPhase && !currentPhasePersisted) {
          try {
            lastStopSaved = await persistCurrentSession(Boolean(options.completed) || awaitedCompletion);
          } catch (error) {
            if (stopGeneration === sessionGeneration) {
              didComplete = false;
              runningSinceMonoMs = null;
              snapshot = {
                ...stopSnapshot,
                status: 'paused',
                hasStarted: true,
                isActive: false,
                statusLabel: '暂停中',
                modeStatusLabel: buildModeStatusLabel(stopSnapshot.mode, '暂停中', stopSnapshot.cycle),
                elapsedMs: stoppedElapsedMs,
                lastEvent: 'paused',
              };
              publish(snapshot);
            }
            throw error;
          }
        }

        if (stopGeneration !== sessionGeneration) {
          return snapshot;
        }

        if (options.completed) {
          const completedWallMs = activeSegments.length > 0
            ? activeSegments[activeSegments.length - 1]!.endMs
            : stopWallMs;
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
            completedAtMs: completedWallMs,
            lastEvent: 'completed',
            lastStoppedElapsedMs: stoppedElapsedMs,
            lastStopSaved,
            cumulativeFocusMs: 0,
          };
          resetActiveSegments();
          cycleConfig = null;
          focusSecondsForCycle = 0;
          cumulativeFocusMs = 0;
          currentPhaseToken = {};
          currentPhasePersisted = false;
          isPersistingPhase = false;
          return publish(completedSnapshot);
        }

        return resetToIdle('stopped', { lastStoppedElapsedMs: stoppedElapsedMs, lastStopSaved });
      })();

      const trackedStopPromise: Promise<FocusSessionSnapshot> = stopTask.finally(() => {
        if (inFlightStopPromise === trackedStopPromise) {
          inFlightStopPromise = null;
        }
      });
      inFlightStopPromise = trackedStopPromise;

      return inFlightStopPromise;
    },
    abortForDatabaseChange: async () => {
      sessionGeneration += 1;
      currentPhaseToken = {};
      isPersistingPhase = false;
      userActionDuringCompletion = 'abort';
      pendingPersistFailures = [];
      clearTimer();
      if (inFlightStopPromise) {
        await inFlightStopPromise.catch(() => undefined);
      }
      if (inFlightCompletionPromise) {
        await inFlightCompletionPromise.catch(() => undefined);
      }
      pendingPersistFailures = [];
      return resetToIdle('stopped');
    },
    flushPendingPersistence,
    getPendingPersistenceCount: () => pendingPersistFailures.length,
    onPowerSuspend: () => {
      if (snapshot.status !== 'running') return;
      suspendedAtWallMs = wallNow();
      suspendedAtMonoMs = rawMonoNow();
      if (snapshot.mode === 'stopwatch') {
        closeActiveSegment(suspendedAtWallMs, monoNow());
        elapsedMsSnapshot = getElapsedMsAt(monoNow());
        runningSinceMonoMs = null;
        clearTimer();
        snapshot = {
          ...snapshot,
          status: 'paused',
          elapsedMs: elapsedMsSnapshot,
          isActive: false,
        };
        publishComputed('paused');
      }
    },
    onPowerResume: () => {
      if (suspendedAtWallMs !== null && suspendedAtMonoMs !== null) {
        const wallDelta = Math.max(0, wallNow() - suspendedAtWallMs);
        const monoDelta = Math.max(0, rawMonoNow() - suspendedAtMonoMs);
        if (snapshot.status === 'running' && snapshot.mode !== 'stopwatch' && wallDelta > monoDelta) {
          monoSleepOffsetMs += wallDelta - monoDelta;
        }
        suspendedAtWallMs = null;
        suspendedAtMonoMs = null;
      }
      if (snapshot.status === 'running') {
        tick();
      }
    },
    dispose: () => {
      sessionGeneration += 1;
      currentPhaseToken = {};
      currentPhasePersisted = false;
      isPersistingPhase = false;
      pendingPersistFailures = [];
      resetActiveSegments();
      clearTimer();
      listeners.clear();
    },
  };
};
