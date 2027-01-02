import { performance } from 'node:perf_hooks';
import dayjs from 'dayjs';
import type {
  FocusLog,
  HabitRecord,
  PomodoroSettings,
  ProgressRecord,
  Task,
} from '../src/types';
import type {
  FocusActiveSegment,
  FocusCycleState,
  FocusSessionLastEvent,
  FocusSessionSnapshot,
  FocusSessionStartInput,
  FocusSessionStopOptions,
} from '../src/shared/focusSessionTypes';
import { normalizePomodoroSettings } from '../src/shared/pomodoroSettings';
import { formatLogicalDate, normalizeDayStartHour } from '../src/utils/logicalDate';

type TimerId = ReturnType<typeof setInterval>;

export type FocusSessionPersistInput = Omit<FocusLog, 'id'> & {
  segments?: FocusActiveSegment[];
  startAtMs?: number;
  endAtMs?: number;
};

export interface FocusStopMutationReceipt {
  createdFocusLogIds: string[];
  persistedDurationMinutes?: number;
  previousTasks?: Task[];
  createdProgressIds?: string[];
  previousProgressRecords?: ProgressRecord[];
  createdHabitIds?: string[];
  previousHabitRecords?: HabitRecord[];
}

export type FocusSessionStopSnapshot = FocusSessionSnapshot & {
  lastStopMutationReceipt?: FocusStopMutationReceipt;
};

export const FOCUS_SESSION_RECOVERY_DRAFT_KEY = 'focusSession.recoveryDraft';
export const DEFAULT_FOCUS_RECOVERY_INTERVAL_MS = 15_000;

export interface FocusSessionRecoveryDraft {
  version: 1;
  savedAtMs: number;
  hasActiveSession?: boolean;
  mode: FocusSessionSnapshot['mode'];
  customMinutes: number;
  initialTimeSeconds: number;
  selection: FocusSessionSnapshot['selection'];
  status: 'idle' | 'running' | 'paused';
  startedAtMs: number;
  startedDate: string;
  startedTime: string;
  elapsedMs: number;
  cumulativeFocusMs: number;
  cycle: FocusCycleState | null;
  segments: FocusActiveSegment[];
  pendingPersistFailures?: FocusSessionPersistInput[];
}

export interface FocusSessionRecoveryStore {
  read: () => FocusSessionRecoveryDraft | null | undefined;
  write: (draft: FocusSessionRecoveryDraft) => void;
  clear: () => void;
}

export interface FocusRecoveryOutcome {
  recovered: boolean;
  persisted: boolean;
  deferred?: boolean;
  activeOutcome?: 'persisted' | 'deferred' | 'failed' | 'below-threshold' | 'none';
  draft: FocusSessionRecoveryDraft | null;
}

export interface FocusShutdownFlushResult {
  savedDraft: boolean;
  persisted: boolean;
  deferred: boolean;
  flushedPendingCount: number;
  draft: FocusSessionRecoveryDraft | null;
}

export const createStoreBackedRecoveryDraftStore = (
  store: {
    get: (key: string) => unknown;
    set: (key: string, value: unknown) => void;
    delete: (key: string) => void;
  },
  key: string = FOCUS_SESSION_RECOVERY_DRAFT_KEY,
): FocusSessionRecoveryStore => ({
  read: () => {
    const raw = store.get(key);
    return raw && typeof raw === 'object' ? (raw as FocusSessionRecoveryDraft) : null;
  },
  write: (draft) => {
    store.set(key, draft);
  },
  clear: () => {
    store.delete(key);
  },
});

export type FocusSessionRuntimeStopOptions = FocusSessionStopOptions & {
  externalBatchId?: string;
};

export interface FocusSessionRuntimeDeps {
  addFocusSession: (
    log: FocusSessionPersistInput,
    writeOptions?: { externalBatchId?: string },
  ) => Promise<void | FocusStopMutationReceipt>;
  onPersistFailed?: (
    log: FocusSessionPersistInput,
    error: unknown,
  ) => Promise<boolean | void> | boolean | void;
  onPersistError?: (error: unknown, snapshot: FocusSessionSnapshot) => void;
  emitSnapshot?: (snapshot: FocusSessionSnapshot) => void;
  onPhaseChanged?: (snapshot: FocusSessionSnapshot) => void;
  /** 可选恢复草稿存储回调（用于周期存档及断电/崩溃/关机重启恢复）。 */
  recoveryDraftStore?: FocusSessionRecoveryStore;
  /** 周期保存恢复草稿间隔（毫秒），默认 15000ms。 */
  recoveryIntervalMs?: number;
  /** 可选初始状态快照（供 Dry-Run 沙箱同步真实运行/暂停态）。 */
  initialSnapshot?: FocusSessionSnapshot | null;
  getDayStartHour?: () => number;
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

export interface FocusSessionStartDetailedResult {
  snapshot: FocusSessionSnapshot;
  didStartNewSession: boolean;
}

export interface FocusSessionRuntime {
  getSnapshot: () => FocusSessionSnapshot;
  subscribe: (listener: (snapshot: FocusSessionSnapshot) => void) => () => void;
  setIdlePreview: (preview: FocusSessionIdlePreviewInput) => FocusSessionSnapshot;
  start: (input: FocusSessionStartInput) => Promise<FocusSessionSnapshot>;
  startDetailed: (input: FocusSessionStartInput) => Promise<FocusSessionStartDetailedResult>;
  pause: () => FocusSessionSnapshot;
  resume: () => FocusSessionSnapshot;
  skipBreak: () => FocusSessionSnapshot;
  stop: (options: FocusSessionRuntimeStopOptions) => Promise<FocusSessionStopSnapshot>;
  abortForDatabaseChange: () => Promise<FocusSessionSnapshot>;
  flushPendingPersistence: () => Promise<number>;
  getPendingPersistenceCount: () => number;
  getRecoveryDraft: () => FocusSessionRecoveryDraft | null;
  restoreOrFlushRecoveryOnStartup: () => Promise<FocusRecoveryOutcome>;
  flushForShutdown: () => Promise<FocusShutdownFlushResult>;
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
const WALL_CLOCK_JUMP_THRESHOLD_MS = 10_000;
const PRE_SUSPEND_TICK_MAX_DELTA_MS = 2_500;
const PRE_SUSPEND_TICK_MAX_GAP_MS = 1_500;
const UNSUSPENDED_CLOCK_JUMP_PAUSE_THRESHOLD_MS = 2 * 60_000;
const MAX_WALL_JUMP_COMPENSATION_MS = 24 * 60 * 60 * 1000;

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
  recoveryDraftStore,
  recoveryIntervalMs = DEFAULT_FOCUS_RECOVERY_INTERVAL_MS,
  initialSnapshot,
  getDayStartHour,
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
  let pausedByPowerSuspend = false;
  let lastTickWallMs: number | null = null;
  let lastTickRawMonoMs: number | null = null;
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
  let inFlightStopPromise: Promise<FocusSessionStopSnapshot> | null = null;
  let currentPhasePersisted = false;
  let isPersistingPhase = false;
  let currentPhaseToken: object = {};
  let lastPhaseMutationReceipt: FocusStopMutationReceipt | null = null;
  let pendingPersistFailures: FocusSessionPersistInput[] = [];
  let inFlightFlushPromise: Promise<number> | null = null;
  let flushGeneration = 0;
  let inFlightStartupRecoveryPromise: Promise<FocusRecoveryOutcome> | null = null;
  let startupRecoveryGeneration = 0;
  let lastRecoveryWriteMonoMs: number | null = null;
  const effectiveRecoveryIntervalMs = Number.isFinite(recoveryIntervalMs) && recoveryIntervalMs > 0
    ? Math.max(1000, Math.floor(recoveryIntervalMs))
    : DEFAULT_FOCUS_RECOVERY_INTERVAL_MS;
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
    if (last.endMs < first.startMs) return true;
    const spans24Hours = last.endMs - first.startMs >= MS_PER_DAY - 60_000;
    if (spans24Hours) return true;
    if (segments.length === 1) {
      return (
        last.endMs - first.startMs >= 60_000
        && dayjs(first.startMs).format('HH:mm') === dayjs(last.endMs).format('HH:mm')
      );
    }
    let safeDayStartHour = 0;
    try {
      safeDayStartHour = normalizeDayStartHour(getDayStartHour?.() ?? 0);
    } catch {
      safeDayStartHour = 0;
    }
    let totalPauseGapMs = 0;
    for (let idx = 1; idx < segments.length; idx += 1) {
      const prev = segments[idx - 1]!;
      const seg = segments[idx]!;
      if (seg.startMs < prev.endMs) {
        return true;
      }
      totalPauseGapMs += seg.startMs - prev.endMs;
      if (totalPauseGapMs >= PAUSE_SPLIT_GAP_MS) {
        return true;
      }
      if (formatLogicalDate(prev.endMs, safeDayStartHour) !== formatLogicalDate(seg.startMs, safeDayStartHour)) {
        return true;
      }
    }
    return false;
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
    const estimatedEndAtMs = snapshot.status === 'running'
      && snapshot.mode !== 'stopwatch'
      && snapshot.initialTimeSeconds > 0
      ? (
        activeSegmentStartWallMs !== null && Number.isFinite(activeSegmentRemainingMs)
          ? activeSegmentStartWallMs + activeSegmentRemainingMs
          : wallNow() + Math.max(0, snapshot.initialTimeSeconds * 1000 - elapsedMs)
      )
      : undefined;

    const nextSnapshot: FocusSessionSnapshot = {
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
      ...(estimatedEndAtMs !== undefined ? { estimatedEndAtMs } : {}),
    };
    if (estimatedEndAtMs === undefined) {
      delete nextSnapshot.estimatedEndAtMs;
    }
    return nextSnapshot;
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
    lastTickWallMs = null;
    lastTickRawMonoMs = null;
    suspendedAtWallMs = null;
    suspendedAtMonoMs = null;
    pausedByPowerSuspend = false;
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

const MAX_PERSIST_FOCUS_SEGMENTS = 500;
const MS_PER_HOUR = 60 * 60 * 1000;

const compactSegmentsForPersist = (segments: FocusActiveSegment[]): FocusActiveSegment[] => {
  const valid = segments
    .filter((seg) => seg.endMs > seg.startMs)
    .map((seg) => ({ startMs: seg.startMs, endMs: seg.endMs }));
  if (valid.length <= MAX_PERSIST_FOCUS_SEGMENTS) {
    return valid;
  }

  // 先按整点小时桶拆分聚合精确活跃毫秒：天然对齐任意整数 dayStartHour（0..23），且零暂停空隙膨胀
  const hourBuckets = new Map<number, { firstStartMs: number; activeMs: number }>();
  for (const seg of valid) {
    let cursorMs = seg.startMs;
    while (cursorMs < seg.endMs) {
      const hourStartMs = dayjs(cursorMs).startOf('hour').valueOf();
      const hourEndMs = hourStartMs + MS_PER_HOUR;
      const chunkEndMs = hourEndMs > cursorMs && hourEndMs < seg.endMs ? hourEndMs : seg.endMs;
      if (chunkEndMs <= cursorMs) {
        break;
      }
      const chunkMs = chunkEndMs - cursorMs;
      const existing = hourBuckets.get(hourStartMs);
      if (existing) {
        existing.firstStartMs = Math.min(existing.firstStartMs, cursorMs);
        existing.activeMs += chunkMs;
      } else {
        hourBuckets.set(hourStartMs, { firstStartMs: cursorMs, activeMs: chunkMs });
      }
      cursorMs = chunkEndMs;
    }
  }

  const hourlyCompacted = Array.from(hourBuckets.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([hourStartMs, bucket]) => {
      const hourEndMs = hourStartMs + MS_PER_HOUR;
      const clampedActiveMs = Math.min(MS_PER_HOUR, bucket.activeMs);
      const startMs = Math.min(bucket.firstStartMs, hourEndMs - clampedActiveMs);
      return { startMs, endMs: startMs + clampedActiveMs };
    })
    .filter((seg) => seg.endMs > seg.startMs);

  if (hourlyCompacted.length <= MAX_PERSIST_FOCUS_SEGMENTS) {
    return hourlyCompacted;
  }

  // 极端超长挂起（跨 >20 天）兜底按自然日聚合活跃毫秒，确保始终 <= MAX_PERSIST_FOCUS_SEGMENTS
  const dayBuckets = new Map<number, { firstStartMs: number; activeMs: number }>();
  for (const seg of hourlyCompacted) {
    let cursorMs = seg.startMs;
    while (cursorMs < seg.endMs) {
      const dayStartMs = dayjs(cursorMs).startOf('day').valueOf();
      const dayEndMs = dayjs(cursorMs).add(1, 'day').startOf('day').valueOf();
      const chunkEndMs = dayEndMs > cursorMs && dayEndMs < seg.endMs ? dayEndMs : seg.endMs;
      if (chunkEndMs <= cursorMs) {
        break;
      }
      const chunkMs = chunkEndMs - cursorMs;
      const existing = dayBuckets.get(dayStartMs);
      if (existing) {
        existing.firstStartMs = Math.min(existing.firstStartMs, cursorMs);
        existing.activeMs += chunkMs;
      } else {
        dayBuckets.set(dayStartMs, { firstStartMs: cursorMs, activeMs: chunkMs });
      }
      cursorMs = chunkEndMs;
    }
  }

  return Array.from(dayBuckets.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([dayStartMs, bucket]) => {
      const dayEndMs = dayjs(dayStartMs).add(1, 'day').startOf('day').valueOf();
      const daySpanMs = Math.max(1, dayEndMs - dayStartMs);
      const clampedActiveMs = Math.min(daySpanMs, bucket.activeMs);
      const startMs = Math.min(bucket.firstStartMs, dayEndMs - clampedActiveMs);
      return { startMs, endMs: startMs + clampedActiveMs };
    })
    .filter((seg) => seg.endMs > seg.startMs)
    .slice(0, MAX_PERSIST_FOCUS_SEGMENTS);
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
    const attachSegments = shouldAttachSegmentsForPersist(segments);
    const effectiveLastEndMs = !attachSegments && lastEndMs < firstStartMs
      ? firstStartMs + Math.max(60_000, Math.max(1, duration) * 60_000)
      : lastEndMs;
    const date = segments.length > 0 ? dayjs(firstStartMs).format('YYYY-MM-DD') : snapshot.startedDate;
    const startTime = segments.length > 0 ? dayjs(firstStartMs).format('HH:mm') : snapshot.startedTime;
    const endTime = dayjs(effectiveLastEndMs).format('HH:mm');

    const compactedSegments = attachSegments ? compactSegmentsForPersist(segments) : [];

    return {
      date,
      startTime,
      endTime,
      duration: Math.max(1, duration),
      tag: snapshot.selection.label.trim() || '专注',
      taskId: snapshot.selection.type === 'task' ? snapshot.selection.taskId : undefined,
      habitId: snapshot.selection.type === 'habit' ? snapshot.selection.habitId : undefined,
      // TM-07: 始终透传毫秒边界，避免夏令时回拨或跨换日点连续单段丢失精度
      startAtMs: firstStartMs,
      endAtMs: effectiveLastEndMs,
      ...(attachSegments && compactedSegments.length > 0 ? { segments: compactedSegments } : {}),
    };
  };

  const normalizePendingPersistFailure = (raw: unknown): FocusSessionPersistInput | null => {
    if (!raw || typeof raw !== 'object') return null;
    const item = raw as Partial<FocusSessionPersistInput>;
    if (
      typeof item.date !== 'string'
      || typeof item.startTime !== 'string'
      || typeof item.endTime !== 'string'
      || typeof item.duration !== 'number'
      || !Number.isFinite(item.duration)
      || item.duration < 0
      || typeof item.tag !== 'string'
    ) {
      return null;
    }
    const cloned = structuredClone(item) as FocusSessionPersistInput;
    if (
      typeof cloned.startAtMs === 'number'
      && Number.isFinite(cloned.startAtMs)
      && typeof cloned.endAtMs === 'number'
      && Number.isFinite(cloned.endAtMs)
      && cloned.endAtMs >= cloned.startAtMs
    ) {
      cloned.startAtMs = item.startAtMs;
      cloned.endAtMs = item.endAtMs;
    } else {
      delete cloned.startAtMs;
      delete cloned.endAtMs;
    }
    if (Array.isArray(cloned.segments)) {
      const safeSegments = cloned.segments.filter(
        (seg): seg is FocusActiveSegment =>
          Boolean(seg)
          && Number.isFinite(seg.startMs)
          && Number.isFinite(seg.endMs)
          && seg.endMs > seg.startMs,
      );
      if (safeSegments.length > 0) {
        cloned.segments = safeSegments.map((seg) => ({ startMs: seg.startMs, endMs: seg.endMs }));
      } else {
        delete cloned.segments;
      }
    }
    return cloned;
  };

  const normalizePendingPersistFailures = (raw: unknown): FocusSessionPersistInput[] => {
    if (!Array.isArray(raw)) return [];
    const normalized: FocusSessionPersistInput[] = [];
    for (const item of raw) {
      const valid = normalizePendingPersistFailure(item);
      if (valid) {
        normalized.push(valid);
      }
    }
    return normalized;
  };

  const normalizeRecoveryDraft = (raw: unknown): FocusSessionRecoveryDraft | null => {
    if (!raw || typeof raw !== 'object') return null;
    const candidate = raw as Partial<FocusSessionRecoveryDraft>;
    if (candidate.version !== 1) return null;

    const pendingFailures = normalizePendingPersistFailures(candidate.pendingPersistFailures);
    const hasActiveSession = candidate.hasActiveSession !== false;

    const hasValidActiveFields =
      (candidate.mode === 'pomodoro' || candidate.mode === 'custom' || candidate.mode === 'stopwatch')
      && (candidate.status === 'running' || candidate.status === 'paused')
      && Boolean(candidate.selection)
      && typeof candidate.selection?.label === 'string'
      && typeof candidate.startedDate === 'string'
      && typeof candidate.startedTime === 'string'
      && Number.isFinite(candidate.elapsedMs)
      && Number(candidate.elapsedMs) >= 0
      && Number.isFinite(candidate.initialTimeSeconds);

    if (!hasActiveSession) {
      if (pendingFailures.length === 0) {
        return null;
      }
      const mode: FocusSessionSnapshot['mode'] =
        candidate.mode === 'pomodoro' || candidate.mode === 'custom' || candidate.mode === 'stopwatch'
          ? candidate.mode
          : 'pomodoro';
      const status: FocusSessionRecoveryDraft['status'] =
        candidate.status === 'idle' || candidate.status === 'running' || candidate.status === 'paused'
          ? candidate.status
          : 'idle';
      return {
        version: 1,
        savedAtMs: Number.isFinite(candidate.savedAtMs) ? Number(candidate.savedAtMs) : wallNow(),
        hasActiveSession: false,
        mode,
        customMinutes: Number.isFinite(candidate.customMinutes) ? Math.max(1, Math.floor(Number(candidate.customMinutes))) : 25,
        initialTimeSeconds: Number.isFinite(candidate.initialTimeSeconds) ? Math.max(0, Math.floor(Number(candidate.initialTimeSeconds))) : 0,
        selection: candidate.selection && typeof candidate.selection.label === 'string'
          ? structuredClone(candidate.selection)
          : null,
        status,
        startedAtMs: Number.isFinite(candidate.startedAtMs) ? Number(candidate.startedAtMs) : 0,
        startedDate: typeof candidate.startedDate === 'string' ? candidate.startedDate : '',
        startedTime: typeof candidate.startedTime === 'string' ? candidate.startedTime : '',
        elapsedMs: Number.isFinite(candidate.elapsedMs) ? Math.max(0, Number(candidate.elapsedMs)) : 0,
        cumulativeFocusMs: Number.isFinite(candidate.cumulativeFocusMs) ? Math.max(0, Number(candidate.cumulativeFocusMs)) : 0,
        cycle: candidate.cycle ? structuredClone(candidate.cycle) : null,
        segments: [],
        pendingPersistFailures: pendingFailures,
      };
    }

    if (!hasValidActiveFields) {
      if (pendingFailures.length > 0) {
        return {
          version: 1,
          savedAtMs: Number.isFinite(candidate.savedAtMs) ? Number(candidate.savedAtMs) : wallNow(),
          hasActiveSession: false,
          mode: 'pomodoro',
          customMinutes: 25,
          initialTimeSeconds: 0,
          selection: null,
          status: 'idle',
          startedAtMs: 0,
          startedDate: '',
          startedTime: '',
          elapsedMs: 0,
          cumulativeFocusMs: 0,
          cycle: null,
          segments: [],
          pendingPersistFailures: pendingFailures,
        };
      }
      return null;
    }

    const safeSegments = Array.isArray(candidate.segments)
      ? candidate.segments.filter(
          (seg): seg is FocusActiveSegment =>
            Boolean(seg)
            && Number.isFinite(seg.startMs)
            && Number.isFinite(seg.endMs)
            && seg.endMs > seg.startMs,
        )
      : [];
    return {
      version: 1,
      savedAtMs: Number.isFinite(candidate.savedAtMs) ? Number(candidate.savedAtMs) : wallNow(),
      hasActiveSession: true,
      mode: candidate.mode!,
      customMinutes: Number.isFinite(candidate.customMinutes) ? Math.max(1, Math.floor(Number(candidate.customMinutes))) : 25,
      initialTimeSeconds: Math.max(0, Math.floor(Number(candidate.initialTimeSeconds))),
      selection: structuredClone(candidate.selection!),
      status: candidate.status as 'running' | 'paused',
      startedAtMs: Number.isFinite(candidate.startedAtMs) ? Number(candidate.startedAtMs) : wallNow(),
      startedDate: candidate.startedDate!,
      startedTime: candidate.startedTime!,
      elapsedMs: Math.max(0, Number(candidate.elapsedMs)),
      cumulativeFocusMs: Number.isFinite(candidate.cumulativeFocusMs) ? Math.max(0, Number(candidate.cumulativeFocusMs)) : 0,
      cycle: candidate.cycle ? structuredClone(candidate.cycle) : null,
      segments: safeSegments.map((seg) => ({ startMs: seg.startMs, endMs: seg.endMs })),
      ...(pendingFailures.length > 0 ? { pendingPersistFailures: pendingFailures } : {}),
    };
  };

  const buildQueueEnvelopeDraft = (
    failures: FocusSessionPersistInput[],
  ): FocusSessionRecoveryDraft => ({
    version: 1,
    savedAtMs: wallNow(),
    hasActiveSession: false,
    mode: snapshot.mode,
    customMinutes: snapshot.customMinutes,
    initialTimeSeconds: 0,
    selection: null,
    status: 'idle',
    startedAtMs: 0,
    startedDate: '',
    startedTime: '',
    elapsedMs: 0,
    cumulativeFocusMs: 0,
    cycle: null,
    segments: [],
    pendingPersistFailures: failures.map((item) => structuredClone(item)),
  });

  const buildLiveRecoveryDraft = (): FocusSessionRecoveryDraft | null => {
    if (snapshot.status !== 'running' && snapshot.status !== 'paused') return null;
    if (currentPhasePersisted) return null;
    if (snapshot.cycle && snapshot.cycle.phase !== 'focus') return null;
    if (!snapshot.selection || !snapshot.startedDate || !snapshot.startedTime) return null;

    const currentMonoMs = monoNow();
    const currentWallMs = wallNow();
    const currentElapsedMs = getElapsedMsAt(currentMonoMs);
    const segmentsToSave = activeSegments
      .filter((seg) => seg.endMs > seg.startMs)
      .map((seg) => ({ startMs: seg.startMs, endMs: seg.endMs }));

    if (snapshot.status === 'running' && activeSegmentStartWallMs !== null && activeSegmentStartMonoMs !== null) {
      const rawMonoDelta = Math.max(0, currentMonoMs - activeSegmentStartMonoMs);
      const clampedDelta = Number.isFinite(activeSegmentRemainingMs)
        ? Math.min(rawMonoDelta, activeSegmentRemainingMs)
        : rawMonoDelta;
      if (clampedDelta > 0) {
        segmentsToSave.push({
          startMs: activeSegmentStartWallMs,
          endMs: activeSegmentStartWallMs + clampedDelta,
        });
      }
    }

    return {
      version: 1,
      savedAtMs: currentWallMs,
      hasActiveSession: true,
      mode: snapshot.mode,
      customMinutes: snapshot.customMinutes,
      initialTimeSeconds: snapshot.initialTimeSeconds,
      selection: structuredClone(snapshot.selection),
      status: snapshot.status,
      startedAtMs: snapshot.startedAtMs ?? currentWallMs,
      startedDate: snapshot.startedDate,
      startedTime: snapshot.startedTime,
      elapsedMs: currentElapsedMs,
      cumulativeFocusMs,
      cycle: snapshot.cycle ? structuredClone(snapshot.cycle) : null,
      segments: compactSegmentsForPersist(segmentsToSave),
      ...(pendingPersistFailures.length > 0
        ? { pendingPersistFailures: pendingPersistFailures.map((item) => structuredClone(item)) }
        : {}),
    };
  };

  const writeRecoveryDraftNow = (): FocusSessionRecoveryDraft | null => {
    const draft = buildLiveRecoveryDraft();
    if (!draft) {
      if (pendingPersistFailures.length > 0 && recoveryDraftStore) {
        try {
          recoveryDraftStore.write(buildQueueEnvelopeDraft(pendingPersistFailures));
        } catch (error) {
          console.warn('[focusSessionRuntime] Failed to write pending focus queue envelope:', error);
        }
      }
      return null;
    }
    lastRecoveryWriteMonoMs = monoNow();
    if (recoveryDraftStore) {
      try {
        recoveryDraftStore.write(draft);
      } catch (error) {
        console.warn('[focusSessionRuntime] Failed to write recovery draft:', error);
      }
    }
    return draft;
  };

  const clearRecoveryDraftNow = (): void => {
    lastRecoveryWriteMonoMs = null;
    if (recoveryDraftStore) {
      if (pendingPersistFailures.length > 0) {
        try {
          recoveryDraftStore.write(buildQueueEnvelopeDraft(pendingPersistFailures));
        } catch (error) {
          console.warn('[focusSessionRuntime] Failed to preserve pending focus queue in recovery store:', error);
        }
        return;
      }
      try {
        recoveryDraftStore.clear();
      } catch (error) {
        console.warn('[focusSessionRuntime] Failed to clear recovery draft:', error);
      }
    }
  };

  const buildPersistPayloadFromRecoveryDraft = (
    draft: FocusSessionRecoveryDraft,
  ): FocusSessionPersistInput | null => {
    if (draft.cycle && draft.cycle.phase !== 'focus') return null;
    if (!draft.selection || !draft.startedDate || !draft.startedTime) return null;

    const clampedElapsedMs = draft.mode !== 'stopwatch' && draft.initialTimeSeconds > 0
      ? Math.min(draft.elapsedMs, draft.initialTimeSeconds * 1000)
      : draft.elapsedMs;
    const elapsedSeconds = Math.max(0, Math.floor(clampedElapsedMs / 1000));
    const duration = Math.floor(elapsedSeconds / 60);
    if (duration < 1) return null;

    const segments = draft.segments.filter((seg) => seg.endMs > seg.startMs);
    const firstStartMs = segments[0]?.startMs ?? draft.startedAtMs;
    const lastEndMs = segments[segments.length - 1]?.endMs ?? (draft.startedAtMs + clampedElapsedMs);
    const attachSegments = shouldAttachSegmentsForPersist(segments);
    const effectiveLastEndMs = !attachSegments && lastEndMs < firstStartMs
      ? firstStartMs + Math.max(60_000, Math.max(1, duration) * 60_000)
      : lastEndMs;
    const date = segments.length > 0 ? dayjs(firstStartMs).format('YYYY-MM-DD') : draft.startedDate;
    const startTime = segments.length > 0 ? dayjs(firstStartMs).format('HH:mm') : draft.startedTime;
    const endTime = dayjs(effectiveLastEndMs).format('HH:mm');

    const compactedSegments = attachSegments ? compactSegmentsForPersist(segments) : [];

    return {
      date,
      startTime,
      endTime,
      duration: Math.max(1, duration),
      tag: draft.selection.label.trim() || '专注',
      taskId: draft.selection.type === 'task' ? draft.selection.taskId : undefined,
      habitId: draft.selection.type === 'habit' ? draft.selection.habitId : undefined,
      startAtMs: firstStartMs,
      endAtMs: effectiveLastEndMs,
      ...(attachSegments && compactedSegments.length > 0 ? { segments: compactedSegments } : {}),
    };
  };

  const flushPendingPersistence = async (): Promise<number> => {
    if (inFlightFlushPromise) {
      return inFlightFlushPromise;
    }
    const runFlushGeneration = flushGeneration;
    const task = (async () => {
      if (inFlightStartupRecoveryPromise) {
        await inFlightStartupRecoveryPromise.catch(() => undefined);
      }
      let flushed = 0;
      try {
        while (pendingPersistFailures.length > 0 && runFlushGeneration === flushGeneration) {
          const head = pendingPersistFailures[0]!;
          await addFocusSession(head);
          if (runFlushGeneration !== flushGeneration) {
            break;
          }
          if (pendingPersistFailures[0] === head) {
            pendingPersistFailures.shift();
          }
          flushed += 1;
        }
        return flushed;
      } finally {
        if (flushed > 0 && runFlushGeneration === flushGeneration) {
          if (buildLiveRecoveryDraft()) {
            writeRecoveryDraftNow();
          } else {
            clearRecoveryDraftNow();
          }
        }
      }
    })();
    inFlightFlushPromise = task;
    try {
      return await task;
    } finally {
      if (inFlightFlushPromise === task) {
        inFlightFlushPromise = null;
      }
    }
  };

  const normalizeMutationReceipt = (raw: unknown): FocusStopMutationReceipt | null => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return null;
    }
    const candidate = raw as Partial<FocusStopMutationReceipt>;
    if (!Array.isArray(candidate.createdFocusLogIds)) {
      return null;
    }
    const createdFocusLogIds = candidate.createdFocusLogIds.filter(
      (id): id is string => typeof id === 'string' && id.trim().length > 0,
    );
    return {
      createdFocusLogIds,
      ...(typeof candidate.persistedDurationMinutes === 'number' && Number.isFinite(candidate.persistedDurationMinutes)
        ? { persistedDurationMinutes: candidate.persistedDurationMinutes }
        : {}),
      ...(Array.isArray(candidate.previousTasks) ? { previousTasks: structuredClone(candidate.previousTasks) } : {}),
      ...(Array.isArray(candidate.createdProgressIds)
        ? { createdProgressIds: [...candidate.createdProgressIds] }
        : {}),
      ...(Array.isArray(candidate.previousProgressRecords)
        ? { previousProgressRecords: structuredClone(candidate.previousProgressRecords) }
        : {}),
      ...(Array.isArray(candidate.createdHabitIds)
        ? { createdHabitIds: [...candidate.createdHabitIds] }
        : {}),
      ...(Array.isArray(candidate.previousHabitRecords)
        ? { previousHabitRecords: structuredClone(candidate.previousHabitRecords) }
        : {}),
    };
  };

  const persistPayload = async (
    payload: FocusSessionPersistInput,
    writeOptions?: { externalBatchId?: string },
  ): Promise<boolean> => {
    const phaseToken = currentPhaseToken;
    isPersistingPhase = true;
    try {
      const maybeReceipt = writeOptions?.externalBatchId
        ? await addFocusSession(payload, { externalBatchId: writeOptions.externalBatchId })
        : await addFocusSession(payload);
      if (phaseToken === currentPhaseToken) {
        currentPhasePersisted = true;
        const normalizedReceipt = normalizeMutationReceipt(maybeReceipt);
        if (normalizedReceipt) {
          lastPhaseMutationReceipt = normalizedReceipt;
        }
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

  const persistCurrentSession = async (
    completed: boolean,
    externalBatchId?: string,
  ): Promise<boolean> => {
    const payload = buildCurrentSessionPersistPayload(completed);
    if (!payload) return false;
    return persistPayload(payload, externalBatchId ? { externalBatchId } : undefined);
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
    const phaseStartedRawMonoMs = rawMonoNow();
    const phaseStartedMonoMs = phaseStartedRawMonoMs + monoSleepOffsetMs;
    const statusLabel: FocusSessionSnapshot['statusLabel'] = autoStart
      ? (nextCycle.phase === 'focus' ? '专注中' : '休息中')
      : '暂停中';

    currentPhaseToken = {};
    currentPhasePersisted = false;
    isPersistingPhase = false;
    lastPhaseMutationReceipt = null;
    elapsedMsSnapshot = 0;
    runningSinceMonoMs = autoStart ? phaseStartedMonoMs : null;
    lastTickWallMs = autoStart ? phaseStartedWallMs : null;
    lastTickRawMonoMs = autoStart ? phaseStartedRawMonoMs : null;
    suspendedAtWallMs = null;
    suspendedAtMonoMs = null;
    pausedByPowerSuspend = false;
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
      ...(autoStart && seconds > 0 ? { estimatedEndAtMs: phaseStartedWallMs + seconds * 1000 } : {}),
    };

    if (autoStart) {
      openActiveSegment(phaseStartedWallMs, phaseStartedMonoMs);
      ensureTimer();
    }
    if (nextCycle.phase === 'focus') {
      writeRecoveryDraftNow();
    } else {
      clearRecoveryDraftNow();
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
    lastTickWallMs = null;
    lastTickRawMonoMs = null;
    suspendedAtWallMs = null;
    suspendedAtMonoMs = null;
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
              writeRecoveryDraftNow();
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

    const completedCycle: FocusCycleState | null = ended.cycle
      ? (
        ended.cycle.phase === 'focus'
          ? { ...ended.cycle, completedFocusRounds: ended.cycle.completedFocusRounds + 1 }
          : ended.cycle
      )
      : null;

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
      cycle: completedCycle,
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
        writeRecoveryDraftNow();
        onPersistError?.(persistError, pausedPublished);
        return;
      }
    }
    if (generation === sessionGeneration) {
      resetActiveSegments();
      cycleConfig = null;
      focusSecondsForCycle = 0;
      cumulativeFocusMs = 0;
      clearRecoveryDraftNow();
      publish(completedSnapshot);
    }
  };

  const pauseForClockJumpOrSleep = (
    preWallMs: number,
    preMonoMs: number,
    jumpGapMs: number,
  ) => {
    closeActiveSegment(preWallMs, preMonoMs);
    elapsedMsSnapshot = getElapsedMsAt(preMonoMs);
    runningSinceMonoMs = null;
    lastTickWallMs = null;
    lastTickRawMonoMs = null;
    suspendedAtWallMs = null;
    suspendedAtMonoMs = null;
    clearTimer();
    snapshot = {
      ...snapshot,
      status: 'paused',
      elapsedMs: elapsedMsSnapshot,
      isActive: false,
      pendingClockJumpGapMs: jumpGapMs,
    };
    publishComputed('paused');
    writeRecoveryDraftNow();
  };

  function handlePowerResume(): void {
    const currentWallMs = wallNow();
    const currentRawMonoMs = rawMonoNow();
    if (suspendedAtWallMs !== null && suspendedAtMonoMs !== null) {
      const preSuspendWallMs = suspendedAtWallMs;
      const preSuspendMonoMs = suspendedAtMonoMs + monoSleepOffsetMs;
      const wallDelta = Math.max(0, currentWallMs - preSuspendWallMs);
      const monoDelta = Math.max(0, currentRawMonoMs - suspendedAtMonoMs);
      const jumpGapMs = wallDelta - monoDelta;
      const sleepDurationMs = Math.max(wallDelta, monoDelta);
      suspendedAtWallMs = null;
      suspendedAtMonoMs = null;
      // TM-64: 正计时由 onPowerSuspend 自动暂停后，唤醒时补写休眠提示标记
      if (pausedByPowerSuspend) {
        pausedByPowerSuspend = false;
        if (snapshot.status === 'paused' && sleepDurationMs >= WALL_CLOCK_JUMP_THRESHOLD_MS) {
          snapshot = {
            ...snapshot,
            pendingClockJumpGapMs: sleepDurationMs,
          };
          publishComputed('paused');
          writeRecoveryDraftNow();
        }
      }
      // TM-01: 以实际经过时长 Math.max(wallDelta, monoDelta) 判断长休眠暂停，覆盖 Windows 单调时钟跨休眠递增场景
      if (snapshot.status === 'running' && snapshot.mode !== 'stopwatch') {
        const remainingBeforeSleepMs = snapshot.initialTimeSeconds > 0
          ? Math.max(0, snapshot.initialTimeSeconds * 1000 - getElapsedMsAt(preSuspendMonoMs))
          : Number.POSITIVE_INFINITY;
        if (
          sleepDurationMs >= UNSUSPENDED_CLOCK_JUMP_PAUSE_THRESHOLD_MS
          && (sleepDurationMs >= remainingBeforeSleepMs || sleepDurationMs > MAX_WALL_JUMP_COMPENSATION_MS)
        ) {
          pauseForClockJumpOrSleep(preSuspendWallMs, preSuspendMonoMs, sleepDurationMs);
          return;
        }
        if (jumpGapMs > 0 && jumpGapMs <= MAX_WALL_JUMP_COMPENSATION_MS) {
          monoSleepOffsetMs += jumpGapMs;
        }
      }
      if (snapshot.status === 'running') {
        lastTickWallMs = currentWallMs;
        lastTickRawMonoMs = currentRawMonoMs;
      }
    } else if (pausedByPowerSuspend) {
      pausedByPowerSuspend = false;
    }
    if (snapshot.status === 'running') {
      tick();
    }
  }

  function tick(): void {
    if (snapshot.status !== 'running') return;
    const currentWallMs = wallNow();
    const currentRawMonoMs = rawMonoNow();
    if (suspendedAtWallMs !== null && suspendedAtMonoMs !== null) {
      const suspendWallDelta = Math.max(0, currentWallMs - suspendedAtWallMs);
      const suspendMonoDelta = Math.max(0, currentRawMonoMs - suspendedAtMonoMs);
      const isNormalPreSuspendTick =
        Math.max(suspendWallDelta, suspendMonoDelta) <= PRE_SUSPEND_TICK_MAX_DELTA_MS
        && Math.abs(suspendWallDelta - suspendMonoDelta) < PRE_SUSPEND_TICK_MAX_GAP_MS;
      if (!isNormalPreSuspendTick) {
        // 唤醒瞬间若定时器早于 powerMonitor.resume 触发（含 3~9.9s 短休眠与长休眠），先走统一唤醒保护，防止丢失短休眠补偿或误自动完结
        handlePowerResume();
        return;
      }
      // 尚未真正进入休眠前的普通 1s tick：刷新休眠基准，避免把休眠前正常耗时计入休眠跨度
      suspendedAtWallMs = currentWallMs;
      suspendedAtMonoMs = currentRawMonoMs;
    }
    if (lastTickWallMs !== null && lastTickRawMonoMs !== null) {
      const wallDelta = currentWallMs - lastTickWallMs;
      const monoDelta = currentRawMonoMs - lastTickRawMonoMs;
      const preJumpMonoMs = lastTickRawMonoMs + monoSleepOffsetMs;
      // TM-01: 独立检测单调时钟在非休眠事件路径下的异常大跨度（如 Windows 现代待机未派发 suspend）
      if (monoDelta >= UNSUSPENDED_CLOCK_JUMP_PAUSE_THRESHOLD_MS) {
        if (snapshot.mode === 'stopwatch') {
          pauseForClockJumpOrSleep(lastTickWallMs, preJumpMonoMs, monoDelta);
          return;
        }
        const remainingBeforeGapMs = snapshot.initialTimeSeconds > 0
          ? Math.max(0, snapshot.initialTimeSeconds * 1000 - getElapsedMsAt(preJumpMonoMs))
          : Number.POSITIVE_INFINITY;
        if (monoDelta >= remainingBeforeGapMs || monoDelta > MAX_WALL_JUMP_COMPENSATION_MS) {
          pauseForClockJumpOrSleep(lastTickWallMs, preJumpMonoMs, monoDelta);
          return;
        }
      }
      const jumpGapMs = wallDelta - monoDelta;
      if (jumpGapMs >= WALL_CLOCK_JUMP_THRESHOLD_MS) {
        if (snapshot.mode !== 'stopwatch') {
          // TM-02: 未收到电源休眠事件时，倒计时不再补偿 10s~119s 墙钟前跳，仅信任单调时钟；>=2m 或 >24h 仍暂停
          if (
            jumpGapMs >= UNSUSPENDED_CLOCK_JUMP_PAUSE_THRESHOLD_MS
            || jumpGapMs > MAX_WALL_JUMP_COMPENSATION_MS
          ) {
            pauseForClockJumpOrSleep(lastTickWallMs, preJumpMonoMs, jumpGapMs);
            return;
          }
        } else {
          // LM-135: 正计时 10s–119s 与长跳变统一走 pauseForClockJumpOrSleep，写入 pendingClockJumpGapMs 供主窗与悬浮窗提示。
          pauseForClockJumpOrSleep(lastTickWallMs, preJumpMonoMs, jumpGapMs);
          return;
        }
      }
    }
    lastTickWallMs = currentWallMs;
    lastTickRawMonoMs = currentRawMonoMs;

    const currentMonoMs = currentRawMonoMs + monoSleepOffsetMs;
    const preview = buildSnapshot(currentMonoMs);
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
    if (
      recoveryDraftStore
      && (lastRecoveryWriteMonoMs === null || currentMonoMs - lastRecoveryWriteMonoMs >= effectiveRecoveryIntervalMs)
    ) {
      writeRecoveryDraftNow();
    }
    publish(preview);
  }

  const ensureTimer = () => {
    clearTimer();
    timerId = scheduleInterval(tick, 1000);
  };

  const stopInternal = (
    options: FocusSessionRuntimeStopOptions,
  ): Promise<FocusSessionStopSnapshot> => {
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
    lastTickWallMs = null;
    lastTickRawMonoMs = null;
    suspendedAtWallMs = null;
    suspendedAtMonoMs = null;
    pausedByPowerSuspend = false;
    const stopSnapshot = buildSnapshot(stopMonoMs, options.completed ? 'completed' : 'stopped');
    snapshot = stopSnapshot;
    clearTimer();

    const stopTask = (async (): Promise<FocusSessionStopSnapshot> => {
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
          lastStopSaved = await persistCurrentSession(
            Boolean(options.completed) || awaitedCompletion,
            options.externalBatchId,
          );
        } catch (error) {
          if (stopGeneration === sessionGeneration) {
            didComplete = false;
            runningSinceMonoMs = null;
            lastTickWallMs = null;
            lastTickRawMonoMs = null;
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
            writeRecoveryDraftNow();
          }
          throw error;
        }
      }

      if (stopGeneration !== sessionGeneration) {
        return snapshot;
      }

      const stopReceipt = lastStopSaved && lastPhaseMutationReceipt
        ? structuredClone(lastPhaseMutationReceipt)
        : undefined;

      if (options.completed) {
        const completedWallMs = activeSegments.length > 0
          ? activeSegments[activeSegments.length - 1]!.endMs
          : stopWallMs;
        const completedSnapshot: FocusSessionStopSnapshot = {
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
        delete completedSnapshot.pendingClockJumpGapMs;
        delete completedSnapshot.estimatedEndAtMs;
        pausedByPowerSuspend = false;
        resetActiveSegments();
        cycleConfig = null;
        focusSecondsForCycle = 0;
        cumulativeFocusMs = 0;
        currentPhaseToken = {};
        currentPhasePersisted = false;
        isPersistingPhase = false;
        lastPhaseMutationReceipt = null;
        clearRecoveryDraftNow();
        const published = publish(completedSnapshot);
        return stopReceipt ? { ...published, lastStopMutationReceipt: stopReceipt } : published;
      }

      lastPhaseMutationReceipt = null;
      clearRecoveryDraftNow();
      const idlePublished = resetToIdle('stopped', { lastStoppedElapsedMs: stoppedElapsedMs, lastStopSaved });
      return stopReceipt ? { ...idlePublished, lastStopMutationReceipt: stopReceipt } : idlePublished;
    })();

    const trackedStopPromise: Promise<FocusSessionStopSnapshot> = stopTask.finally(() => {
      if (inFlightStopPromise === trackedStopPromise) {
        inFlightStopPromise = null;
      }
    });
    inFlightStopPromise = trackedStopPromise;

    return inFlightStopPromise;
  };

  const startDetailed = async (
    input: FocusSessionStartInput,
  ): Promise<FocusSessionStartDetailedResult> => {
    while (
      inFlightStopPromise
      || inFlightCompletionPromise
      || inFlightStartupRecoveryPromise
      || inFlightFlushPromise
    ) {
      if (inFlightStopPromise) {
        await inFlightStopPromise.catch(() => undefined);
      }
      if (inFlightCompletionPromise) {
        await inFlightCompletionPromise.catch(() => undefined);
      }
      if (inFlightStartupRecoveryPromise) {
        await inFlightStartupRecoveryPromise.catch(() => undefined);
      }
      if (inFlightFlushPromise) {
        await inFlightFlushPromise.catch(() => undefined);
      }
    }
    if (snapshot.status === 'running' || snapshot.status === 'paused') {
      return { snapshot, didStartNewSession: false };
    }
    if (!input || typeof input !== 'object' || Array.isArray(input)) {
      throw new Error('专注启动参数无效');
    }
    if (input.mode !== 'pomodoro' && input.mode !== 'custom' && input.mode !== 'stopwatch') {
      throw new Error('专注模式参数无效');
    }
    if (
      !input.selection
      || typeof input.selection !== 'object'
      || Array.isArray(input.selection)
      || typeof input.selection.label !== 'string'
      || (input.selection.type !== 'task' && input.selection.type !== 'habit' && input.selection.type !== 'custom')
      || (input.selection.type === 'task' && typeof input.selection.taskId !== 'string')
      || (input.selection.type === 'habit' && typeof input.selection.habitId !== 'string')
    ) {
      throw new Error('专注目标参数无效');
    }

    let normalizedInitialSeconds = 0;
    if (input.mode !== 'stopwatch') {
      const safeInitial = Number(input.initialTimeSeconds);
      if (!Number.isFinite(safeInitial) || Math.floor(safeInitial) <= 0) {
        throw new Error('非正计时模式下初始时长必须大于 0 秒');
      }
      normalizedInitialSeconds = Math.floor(safeInitial);
    }

    sessionGeneration += 1;
    currentPhaseToken = {};
    currentPhasePersisted = false;
    isPersistingPhase = false;
    lastPhaseMutationReceipt = null;
    userActionDuringCompletion = 'none';
    cumulativeFocusMs = 0;
    resetActiveSegments();

    const config = input.mode === 'pomodoro' && input.cycle?.enabled
      ? normalizePomodoroSettings(input.cycle)
      : null;
    cycleConfig = config;
    focusSecondsForCycle = Math.max(1, normalizedInitialSeconds);

    const cycle = config ? buildCycleState(config) : null;
    const initialTimeSeconds = cycle && config
      ? phaseDurationSeconds(cycle, config, focusSecondsForCycle)
      : normalizedInitialSeconds;
    const startedWallMs = wallNow();
    const startedRawMonoMs = rawMonoNow();
    const startedMonoMs = startedRawMonoMs + monoSleepOffsetMs;
    const statusLabel: FocusSessionSnapshot['statusLabel'] = '专注中';

    runningSinceMonoMs = startedMonoMs;
    lastTickWallMs = startedWallMs;
    lastTickRawMonoMs = startedRawMonoMs;
    suspendedAtWallMs = null;
    suspendedAtMonoMs = null;
    pausedByPowerSuspend = false;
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
      ...(input.mode !== 'stopwatch' && initialTimeSeconds > 0
        ? { estimatedEndAtMs: startedWallMs + initialTimeSeconds * 1000 }
        : {}),
    };
    openActiveSegment(startedWallMs, startedMonoMs);
    ensureTimer();
    writeRecoveryDraftNow();
    return { snapshot: publish(snapshot), didStartNewSession: true };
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
    startDetailed,
    start: async (input) => (await startDetailed(input)).snapshot,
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
      lastTickWallMs = null;
      lastTickRawMonoMs = null;
      suspendedAtWallMs = null;
      suspendedAtMonoMs = null;
      pausedByPowerSuspend = false;
      clearTimer();
      snapshot = {
        ...snapshot,
        status: 'paused',
        elapsedMs: elapsedMsSnapshot,
        isActive: false,
      };
      const pausedSnapshot = publishComputed('paused');
      writeRecoveryDraftNow();
      return pausedSnapshot;
    },
    resume: () => {
      if (inFlightStopPromise) return snapshot;
      if (snapshot.status !== 'paused' || isCompletingPhase) return snapshot;
      const resumedWallMs = wallNow();
      const resumedRawMonoMs = rawMonoNow();
      const resumedMonoMs = resumedRawMonoMs + monoSleepOffsetMs;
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
      lastTickWallMs = resumedWallMs;
      lastTickRawMonoMs = resumedRawMonoMs;
      suspendedAtWallMs = null;
      suspendedAtMonoMs = null;
      pausedByPowerSuspend = false;
      const nextRunningSnapshot: FocusSessionSnapshot = {
        ...snapshot,
        status: 'running',
        isActive: true,
      };
      delete nextRunningSnapshot.pendingClockJumpGapMs;
      snapshot = nextRunningSnapshot;
      openActiveSegment(resumedWallMs, resumedMonoMs);
      ensureTimer();
      const resumedSnapshot = publishComputed('resumed');
      writeRecoveryDraftNow();
      return resumedSnapshot;
    },
    skipBreak: () => {
      if (inFlightStopPromise || isCompletingPhase) return snapshot;
      if (
        snapshot.mode !== 'pomodoro'
        || !cycleConfig
        || !snapshot.cycle
        || (snapshot.cycle.phase !== 'shortBreak' && snapshot.cycle.phase !== 'longBreak')
      ) {
        return snapshot;
      }

      const nextCycle = resolveNextCycleState(snapshot.cycle, cycleConfig);
      if (!nextCycle) {
        const completedWallMs = wallNow();
        const completedSnapshot: FocusSessionSnapshot = {
          ...snapshot,
          status: 'completed',
          hasStarted: false,
          isActive: false,
          timeSeconds: 0,
          elapsedMs: elapsedMsSnapshot,
          displayTime: formatTime(snapshot.initialTimeSeconds > 0 ? snapshot.initialTimeSeconds : 0),
          statusLabel: '已完成',
          modeStatusLabel: `${MODE_LABELS[snapshot.mode]} · 已完成`,
          progressPercent: 100,
          completedAtMs: completedWallMs,
          lastEvent: 'completed',
          cycle: snapshot.cycle,
          cumulativeFocusMs: 0,
        };
        delete completedSnapshot.pendingClockJumpGapMs;
        sessionGeneration += 1;
        currentPhaseToken = {};
        currentPhasePersisted = false;
        isPersistingPhase = false;
        runningSinceMonoMs = null;
        elapsedMsSnapshot = 0;
        lastTickWallMs = null;
        lastTickRawMonoMs = null;
        suspendedAtWallMs = null;
        suspendedAtMonoMs = null;
        pausedByPowerSuspend = false;
        resetActiveSegments();
        cycleConfig = null;
        focusSecondsForCycle = 0;
        cumulativeFocusMs = 0;
        didComplete = false;
        clearTimer();
        clearRecoveryDraftNow();
        return publish(completedSnapshot);
      }

      // 用户主动点击「跳过休息」属于明确意图：无论 autoStartNext 为何值，均直接启动下一轮专注且绝不写入 focusLogs。
      return enterPhase(nextCycle, true, { notifyPhaseChanged: true });
    },
    stop: (options) => stopInternal(options),
    abortForDatabaseChange: async () => {
      sessionGeneration += 1;
      startupRecoveryGeneration += 1;
      flushGeneration += 1;
      currentPhaseToken = {};
      isPersistingPhase = false;
      lastPhaseMutationReceipt = null;
      userActionDuringCompletion = 'abort';
      pendingPersistFailures = [];
      clearTimer();
      while (
        inFlightStopPromise
        || inFlightCompletionPromise
        || inFlightStartupRecoveryPromise
        || inFlightFlushPromise
      ) {
        if (inFlightStopPromise) {
          await inFlightStopPromise.catch(() => undefined);
        }
        if (inFlightCompletionPromise) {
          await inFlightCompletionPromise.catch(() => undefined);
        }
        if (inFlightStartupRecoveryPromise) {
          await inFlightStartupRecoveryPromise.catch(() => undefined);
        }
        if (inFlightFlushPromise) {
          await inFlightFlushPromise.catch(() => undefined);
        }
      }
      pendingPersistFailures = [];
      clearRecoveryDraftNow();
      return resetToIdle('stopped');
    },
    flushPendingPersistence,
    getPendingPersistenceCount: () => pendingPersistFailures.length,
    getRecoveryDraft: () => {
      const liveDraft = buildLiveRecoveryDraft();
      if (liveDraft) {
        return liveDraft;
      }
      if (!recoveryDraftStore) {
        return null;
      }
      try {
        const stored = normalizeRecoveryDraft(recoveryDraftStore.read());
        if (!stored || stored.hasActiveSession === false) {
          return null;
        }
        return stored;
      } catch {
        return null;
      }
    },
    restoreOrFlushRecoveryOnStartup: async () => {
      if (inFlightStartupRecoveryPromise) {
        return inFlightStartupRecoveryPromise;
      }
      if (snapshot.status === 'running' || snapshot.status === 'paused' || !recoveryDraftStore) {
        return { recovered: false, persisted: false, deferred: false, activeOutcome: 'none', draft: null };
      }

      const recoveryGeneration = startupRecoveryGeneration;
      const isRecoveryAborted = () => recoveryGeneration !== startupRecoveryGeneration;
      const abortedOutcome = (): FocusRecoveryOutcome => ({
        recovered: false,
        persisted: false,
        deferred: false,
        activeOutcome: 'none',
        draft: null,
      });

      const recoveryTask = (async (): Promise<FocusRecoveryOutcome> => {
        let rawDraft: unknown;
        try {
          rawDraft = recoveryDraftStore.read();
        } catch (error) {
          console.warn('[focusSessionRuntime] Failed to read recovery draft on startup:', error);
          return { recovered: false, persisted: false, deferred: false, activeOutcome: 'none', draft: null };
        }

        const draft = normalizeRecoveryDraft(rawDraft);
        if (!draft) {
          if (rawDraft != null) {
            clearRecoveryDraftNow();
          }
          return { recovered: false, persisted: false, deferred: false, activeOutcome: 'none', draft: null };
        }

        const queuedItems = draft.pendingPersistFailures ?? [];
        const activePayload = draft.hasActiveSession !== false
          ? buildPersistPayloadFromRecoveryDraft(draft)
          : null;

        if (queuedItems.length === 0 && !activePayload) {
          clearRecoveryDraftNow();
          return { recovered: false, persisted: false, deferred: false, activeOutcome: 'none', draft: null };
        }

        const initialPendingSnapshot = pendingPersistFailures.slice();
        const queuedSignatureCounts = new Map<string, number>();
        for (const item of queuedItems) {
          const sig = JSON.stringify(item);
          queuedSignatureCounts.set(sig, (queuedSignatureCounts.get(sig) ?? 0) + 1);
        }

        const remainingPending: FocusSessionPersistInput[] = [];
        let anyQueuePersisted = false;
        let anyQueueDeferred = false;

        for (const item of queuedItems) {
          if (isRecoveryAborted()) {
            return abortedOutcome();
          }
          try {
            await addFocusSession(item);
            if (isRecoveryAborted()) {
              return abortedOutcome();
            }
            anyQueuePersisted = true;
          } catch (error) {
            if (isRecoveryAborted()) {
              return abortedOutcome();
            }
            let handledByDefer = false;
            if (onPersistFailed) {
              try {
                const handled = await onPersistFailed(item, error);
                if (isRecoveryAborted()) {
                  return abortedOutcome();
                }
                if (handled !== false) {
                  handledByDefer = true;
                  anyQueueDeferred = true;
                }
              } catch (deferError) {
                if (isRecoveryAborted()) {
                  return abortedOutcome();
                }
                console.error('[focusSessionRuntime] onPersistFailed threw during startup queue recovery:', deferError);
              }
            }
            if (!handledByDefer) {
              remainingPending.push(structuredClone(item));
            }
          }
        }

        let activePersisted = false;
        let activeDeferred = false;
        let activeUnresolved = false;

        if (isRecoveryAborted()) {
          return abortedOutcome();
        }

        if (activePayload) {
          try {
            await addFocusSession(activePayload);
            if (isRecoveryAborted()) {
              return abortedOutcome();
            }
            activePersisted = true;
          } catch (error) {
            if (isRecoveryAborted()) {
              return abortedOutcome();
            }
            if (onPersistFailed) {
              try {
                const handled = await onPersistFailed(activePayload, error);
                if (isRecoveryAborted()) {
                  return abortedOutcome();
                }
                if (handled !== false) {
                  activeDeferred = true;
                }
              } catch (deferError) {
                if (isRecoveryAborted()) {
                  return abortedOutcome();
                }
                console.error('[focusSessionRuntime] onPersistFailed threw during startup recovery:', deferError);
              }
            }
            if (!activeDeferred) {
              activeUnresolved = true;
              remainingPending.push(structuredClone(activePayload));
              console.warn('[focusSessionRuntime] Startup focus recovery persistence failed, queueing for retry:', error);
            }
          }
        }

        if (isRecoveryAborted()) {
          return abortedOutcome();
        }

        if (queuedItems.length > 0 || activeUnresolved || remainingPending.length > 0) {
          const preExistingUnmatched: FocusSessionPersistInput[] = [];
          for (const item of initialPendingSnapshot) {
            const sig = JSON.stringify(item);
            const count = queuedSignatureCounts.get(sig) ?? 0;
            if (count > 0) {
              queuedSignatureCounts.set(sig, count - 1);
            } else {
              preExistingUnmatched.push(item);
            }
          }
          const concurrentPending = pendingPersistFailures.slice(initialPendingSnapshot.length);
          pendingPersistFailures = [
            ...remainingPending.map((item) => structuredClone(item)),
            ...preExistingUnmatched,
            ...concurrentPending,
          ];
        }

        // 未落盘的恢复片段已纳入 pendingPersistFailures：若已有活跃会话则回写实时草稿，
        // 否则通过队列信封持久化或清空草稿，不覆盖新开专注的崩溃恢复状态。
        if (buildLiveRecoveryDraft()) {
          writeRecoveryDraftNow();
        } else {
          clearRecoveryDraftNow();
        }

        const allResolved = !activeUnresolved && remainingPending.length === 0;
        const persisted = allResolved && (activePersisted || anyQueuePersisted);
        const deferred = allResolved && !persisted && (activeDeferred || anyQueueDeferred);

        const activeOutcome: FocusRecoveryOutcome['activeOutcome'] = !activePayload
          ? (draft.hasActiveSession !== false ? 'below-threshold' : 'none')
          : activePersisted
            ? 'persisted'
            : activeDeferred
              ? 'deferred'
              : 'failed';

        return {
          recovered: true,
          persisted,
          deferred,
          activeOutcome,
          draft,
        };
      })();

      inFlightStartupRecoveryPromise = recoveryTask;
      try {
        return await recoveryTask;
      } finally {
        if (inFlightStartupRecoveryPromise === recoveryTask) {
          inFlightStartupRecoveryPromise = null;
        }
      }
    },
    flushForShutdown: async () => {
      if (inFlightStartupRecoveryPromise) {
        await inFlightStartupRecoveryPromise.catch(() => undefined);
      }
      let draft = writeRecoveryDraftNow();
      let persisted = false;
      let deferred = false;

      if (snapshot.status === 'running' || snapshot.status === 'paused') {
        try {
          const stopped = await stopInternal({ save: true });
          persisted = Boolean(stopped.lastStopSaved);
        } catch (error) {
          const fallbackDraft = buildLiveRecoveryDraft();
          const payload = fallbackDraft
            ? buildPersistPayloadFromRecoveryDraft(fallbackDraft)
            : (draft ? buildPersistPayloadFromRecoveryDraft(draft) : null);
          if (payload && onPersistFailed) {
            try {
              const handled = await onPersistFailed(payload, error);
              if (handled !== false) {
                deferred = true;
                clearRecoveryDraftNow();
                resetToIdle('stopped', {
                  lastStoppedElapsedMs: snapshot.elapsedMs,
                  lastStopSaved: false,
                });
              }
            } catch (deferError) {
              console.error('[focusSessionRuntime] onPersistFailed threw during shutdown flush:', deferError);
            }
          }
          if (!deferred && fallbackDraft) {
            draft = fallbackDraft;
          }
        }
      }

      const flushedPendingCount = await flushPendingPersistence().catch(() => 0);
      return {
        savedDraft: Boolean(draft),
        persisted,
        deferred,
        flushedPendingCount,
        draft,
      };
    },
    onPowerSuspend: () => {
      if (snapshot.status !== 'running' && snapshot.status !== 'paused') return;
      if (snapshot.status === 'running') {
        suspendedAtWallMs = wallNow();
        suspendedAtMonoMs = rawMonoNow();
        lastTickWallMs = null;
        lastTickRawMonoMs = null;
        if (snapshot.mode === 'stopwatch') {
          closeActiveSegment(suspendedAtWallMs, monoNow());
          elapsedMsSnapshot = getElapsedMsAt(monoNow());
          runningSinceMonoMs = null;
          pausedByPowerSuspend = true;
          clearTimer();
          snapshot = {
            ...snapshot,
            status: 'paused',
            elapsedMs: elapsedMsSnapshot,
            isActive: false,
          };
          publishComputed('paused');
        }
      }
      writeRecoveryDraftNow();
    },
    onPowerResume: () => {
      handlePowerResume();
    },
    dispose: () => {
      sessionGeneration += 1;
      startupRecoveryGeneration += 1;
      flushGeneration += 1;
      currentPhaseToken = {};
      currentPhasePersisted = false;
      isPersistingPhase = false;
      suspendedAtWallMs = null;
      suspendedAtMonoMs = null;
      pausedByPowerSuspend = false;
      lastTickWallMs = null;
      lastTickRawMonoMs = null;
      pendingPersistFailures = [];
      resetActiveSegments();
      clearTimer();
      listeners.clear();
    },
  };
};
