import { vi } from 'vitest';
import type {
  FocusSessionSnapshot,
  FocusSessionStartInput,
  FocusSessionStopOptions,
} from '../shared/focusSessionTypes';

export const createFocusSessionSnapshot = (
  overrides: Partial<FocusSessionSnapshot> = {},
): FocusSessionSnapshot => ({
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
  ...overrides,
});

const formatTime = (seconds: number): string => {
  const safeSeconds = Math.max(0, Math.floor(seconds));
  const minutes = Math.floor(safeSeconds / 60);
  const remainingSeconds = safeSeconds % 60;
  return `${minutes.toString().padStart(2, '0')}:${remainingSeconds.toString().padStart(2, '0')}`;
};

export const createFocusSessionElectronApiMock = (
  initialSnapshot: FocusSessionSnapshot = createFocusSessionSnapshot(),
) => {
  let snapshot = initialSnapshot;
  const listeners = new Set<(snapshot: FocusSessionSnapshot) => void>();
  const completedListeners = new Set<(snapshot: FocusSessionSnapshot) => void>();

  const emit = (nextSnapshot: FocusSessionSnapshot) => {
    snapshot = nextSnapshot;
    listeners.forEach((listener) => listener(snapshot));
    return snapshot;
  };

  const start = vi.fn(async (input: FocusSessionStartInput) => emit(createFocusSessionSnapshot({
    status: 'running',
    mode: input.mode,
    customMinutes: input.customMinutes,
    selection: input.selection,
    hasStarted: true,
    isActive: true,
    timeSeconds: input.initialTimeSeconds,
    initialTimeSeconds: input.initialTimeSeconds,
    elapsedMs: 0,
    startedAtMs: Date.now(),
    startedDate: new Date(Date.now()).toISOString().slice(0, 10),
    startedTime: `${new Date(Date.now()).getHours().toString().padStart(2, '0')}:${new Date(Date.now()).getMinutes().toString().padStart(2, '0')}`,
    displayTime: formatTime(input.initialTimeSeconds),
    statusLabel: '专注中',
    modeStatusLabel: `${input.mode === 'stopwatch' ? '正计时' : input.mode === 'pomodoro' ? '番茄钟' : '自定义倒计时'} · 专注中`,
    lastEvent: 'started',
  })));

  const pause = vi.fn(async () => emit(createFocusSessionSnapshot({
    ...snapshot,
    status: 'paused',
    isActive: false,
    startedAtMs: snapshot.startedAtMs,
    statusLabel: '暂停中',
    modeStatusLabel: `${snapshot.mode === 'stopwatch' ? '正计时' : snapshot.mode === 'pomodoro' ? '番茄钟' : '自定义倒计时'} · 暂停中`,
    lastEvent: 'paused',
  })));

  const resume = vi.fn(async () => emit(createFocusSessionSnapshot({
    ...snapshot,
    status: 'running',
    isActive: true,
    startedAtMs: Date.now(),
    statusLabel: '专注中',
    modeStatusLabel: `${snapshot.mode === 'stopwatch' ? '正计时' : snapshot.mode === 'pomodoro' ? '番茄钟' : '自定义倒计时'} · 专注中`,
    lastEvent: 'resumed',
  })));

  const stop = vi.fn(async (_options: FocusSessionStopOptions) => emit(createFocusSessionSnapshot({
    mode: snapshot.mode,
    customMinutes: snapshot.customMinutes,
    initialTimeSeconds: snapshot.initialTimeSeconds,
    timeSeconds: snapshot.initialTimeSeconds,
    displayTime: formatTime(snapshot.initialTimeSeconds),
    lastEvent: 'stopped',
  })));

  return {
    api: {
      focusSessionGetSnapshot: vi.fn(async () => snapshot),
      focusSessionSubscribe: vi.fn((callback: (snapshot: FocusSessionSnapshot) => void) => {
        listeners.add(callback);
        return () => listeners.delete(callback);
      }),
      focusSessionOnCompleted: vi.fn((callback: (snapshot: FocusSessionSnapshot) => void) => {
        completedListeners.add(callback);
        return () => completedListeners.delete(callback);
      }),
      focusSessionStart: start,
      focusSessionPause: pause,
      focusSessionResume: resume,
      focusSessionStop: stop,
      focusFloatingShow: vi.fn(async () => true),
      focusFloatingHide: vi.fn(async () => false),
      focusFloatingToggle: vi.fn(async () => true),
      focusFloatingRevealMain: vi.fn(async () => true),
      focusFloatingMoveByDelta: vi.fn(async () => true),
      focusFloatingResizeByDelta: vi.fn(async () => ({
        layoutPreset: 'standard',
        showTargetName: true,
        width: 260,
        height: 128,
      })),
    },
    emit,
    emitCompleted: (nextSnapshot: FocusSessionSnapshot) => {
      completedListeners.forEach((listener) => listener(nextSnapshot));
    },
    getSnapshot: () => snapshot,
    setSnapshot: (nextSnapshot: FocusSessionSnapshot) => {
      snapshot = nextSnapshot;
    },
  };
};
