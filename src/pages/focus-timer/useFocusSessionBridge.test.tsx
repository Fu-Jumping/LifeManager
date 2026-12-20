import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  FocusSessionSnapshot,
  FocusSessionStartInput,
  FocusSessionStopOptions,
} from '../../shared/focusSessionTypes';
import { useFocusSessionBridge } from './useFocusSessionBridge';

const idleSnapshot: FocusSessionSnapshot = {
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
};

const runningSnapshot: FocusSessionSnapshot = {
  ...idleSnapshot,
  status: 'running',
  hasStarted: true,
  isActive: true,
  selection: { type: 'custom', label: '写计划' },
  timeSeconds: 3,
  elapsedMs: 3000,
  startedAtMs: new Date('2026-06-05T09:00:00').getTime(),
  startedDate: '2026-06-05',
  startedTime: '09:00',
  displayTime: '00:03',
  statusLabel: '专注中',
  modeStatusLabel: '正计时 · 专注中',
  lastEvent: 'started',
};

describe('useFocusSessionBridge', () => {
  let snapshotListener: ((snapshot: FocusSessionSnapshot) => void) | null = null;
  let unsubscribe: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    unsubscribe = vi.fn();
    snapshotListener = null;
    (window as typeof window & { electronAPI?: Partial<Window['electronAPI']> }).electronAPI = {
      focusSessionGetSnapshot: vi.fn(async () => idleSnapshot),
      focusSessionSubscribe: vi.fn((callback) => {
        snapshotListener = callback;
        return unsubscribe;
      }),
      focusSessionStart: vi.fn(async () => runningSnapshot),
      focusSessionPause: vi.fn(async () => ({ ...runningSnapshot, status: 'paused', isActive: false })),
      focusSessionResume: vi.fn(async () => runningSnapshot),
      focusSessionStop: vi.fn(async () => idleSnapshot),
      focusFloatingShow: vi.fn(async () => true),
      focusFloatingToggle: vi.fn(async () => true),
    };
  });

  afterEach(() => {
    delete (window as typeof window & { electronAPI?: Partial<Window['electronAPI']> }).electronAPI;
    vi.restoreAllMocks();
  });

  it('loads the initial snapshot and subscribes to main-process snapshot updates', async () => {
    const { result, unmount } = renderHook(() => useFocusSessionBridge());

    await waitFor(() => {
      expect(result.current.snapshot).toEqual(idleSnapshot);
    });

    expect(window.electronAPI?.focusSessionGetSnapshot).toHaveBeenCalledTimes(1);
    expect(window.electronAPI?.focusSessionSubscribe).toHaveBeenCalledTimes(1);

    act(() => {
      snapshotListener?.(runningSnapshot);
    });

    expect(result.current.snapshot).toEqual(runningSnapshot);

    unmount();

    expect(unsubscribe).toHaveBeenCalledTimes(1);
  });

  it('forwards session actions to preload APIs and updates from returned snapshots', async () => {
    const { result } = renderHook(() => useFocusSessionBridge());
    const input: FocusSessionStartInput = {
      mode: 'stopwatch',
      customMinutes: 25,
      initialTimeSeconds: 0,
      selection: { type: 'custom', label: '写计划' },
      soundsEnabled: true,
    };
    const stopOptions: FocusSessionStopOptions = { save: true };

    await act(async () => {
      await result.current.start(input);
    });
    await act(async () => {
      await result.current.pause();
    });
    await act(async () => {
      await result.current.resume();
    });
    await act(async () => {
      await result.current.stop(stopOptions);
    });

    expect(window.electronAPI?.focusSessionStart).toHaveBeenCalledWith(input);
    expect(window.electronAPI?.focusSessionPause).toHaveBeenCalledTimes(1);
    expect(window.electronAPI?.focusSessionResume).toHaveBeenCalledTimes(1);
    expect(window.electronAPI?.focusSessionStop).toHaveBeenCalledWith(stopOptions);
    expect(result.current.snapshot).toEqual(idleSnapshot);
  });

  it('forwards floating window actions to preload APIs', async () => {
    const { result } = renderHook(() => useFocusSessionBridge());

    await act(async () => {
      await result.current.showFloating();
      await result.current.toggleFloating();
    });

    expect(window.electronAPI?.focusFloatingShow).toHaveBeenCalledTimes(1);
    expect(window.electronAPI?.focusFloatingToggle).toHaveBeenCalledTimes(1);
  });

  it('marks hydrated and prevents stale initial getSnapshot from overwriting live subscription updates', async () => {
    let resolveInitial!: (snapshot: FocusSessionSnapshot) => void;
    const initialPromise = new Promise<FocusSessionSnapshot>((resolve) => {
      resolveInitial = resolve;
    });
    (window as typeof window & { electronAPI?: Partial<Window['electronAPI']> }).electronAPI = {
      focusSessionGetSnapshot: vi.fn(() => initialPromise),
      focusSessionSubscribe: vi.fn((callback) => {
        snapshotListener = callback;
        return unsubscribe;
      }),
    };

    const { result } = renderHook(() => useFocusSessionBridge());
    expect(result.current.hydrated).toBe(false);

    act(() => {
      snapshotListener?.(runningSnapshot);
    });
    expect(result.current.hydrated).toBe(true);
    expect(result.current.snapshot).toEqual(runningSnapshot);

    await act(async () => {
      resolveInitial(idleSnapshot);
      await Promise.resolve();
    });

    expect(result.current.snapshot).toEqual(runningSnapshot);
  });
});
