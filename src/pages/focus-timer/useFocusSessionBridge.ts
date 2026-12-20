import React from 'react';
import type {
  FocusSessionSnapshot,
  FocusSessionStartInput,
  FocusSessionStopOptions,
} from '../../shared/focusSessionTypes';

const createFallbackSnapshot = (): FocusSessionSnapshot => ({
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

export interface UseFocusSessionBridgeResult {
  snapshot: FocusSessionSnapshot;
  hydrated: boolean;
  start: (input: FocusSessionStartInput) => Promise<FocusSessionSnapshot>;
  pause: () => Promise<FocusSessionSnapshot>;
  resume: () => Promise<FocusSessionSnapshot>;
  stop: (options: FocusSessionStopOptions) => Promise<FocusSessionSnapshot>;
  showFloating: () => Promise<boolean>;
  toggleFloating: () => Promise<boolean>;
}

const getElectronAPI = () => (
  typeof window === 'undefined' ? undefined : window.electronAPI
);

export const focusSessionFallbackSnapshot = createFallbackSnapshot();

export const useFocusSessionBridge = (): UseFocusSessionBridgeResult => {
  const [snapshot, setSnapshot] = React.useState<FocusSessionSnapshot>(focusSessionFallbackSnapshot);
  const [hydrated, setHydrated] = React.useState(false);

  React.useEffect(() => {
    const api = getElectronAPI();
    let cancelled = false;
    let hasLiveSnapshot = false;

    const unsubscribe = api?.focusSessionSubscribe?.((nextSnapshot) => {
      hasLiveSnapshot = true;
      setSnapshot(nextSnapshot);
      setHydrated(true);
    });

    const getSnapshotPromise = api?.focusSessionGetSnapshot?.();
    if (!getSnapshotPromise) {
      setHydrated(true);
    } else {
      void getSnapshotPromise
        .then((nextSnapshot) => {
          if (cancelled) return;
          if (nextSnapshot && !hasLiveSnapshot) {
            setSnapshot(nextSnapshot);
          }
          setHydrated(true);
        })
        .catch(() => {
          if (!cancelled) {
            setHydrated(true);
          }
        });
    }

    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, []);

  const applySnapshot = React.useCallback((nextSnapshot: FocusSessionSnapshot | null | undefined) => {
    if (nextSnapshot) {
      setSnapshot(nextSnapshot);
      return nextSnapshot;
    }

    return snapshot;
  }, [snapshot]);

  const start = React.useCallback(async (input: FocusSessionStartInput) => {
    const nextSnapshot = await getElectronAPI()?.focusSessionStart?.(input);
    return applySnapshot(nextSnapshot);
  }, [applySnapshot]);

  const pause = React.useCallback(async () => {
    const nextSnapshot = await getElectronAPI()?.focusSessionPause?.();
    return applySnapshot(nextSnapshot);
  }, [applySnapshot]);

  const resume = React.useCallback(async () => {
    const nextSnapshot = await getElectronAPI()?.focusSessionResume?.();
    return applySnapshot(nextSnapshot);
  }, [applySnapshot]);

  const stop = React.useCallback(async (options: FocusSessionStopOptions) => {
    const nextSnapshot = await getElectronAPI()?.focusSessionStop?.(options);
    return applySnapshot(nextSnapshot);
  }, [applySnapshot]);

  const showFloating = React.useCallback(async () => (
    await getElectronAPI()?.focusFloatingShow?.() ?? false
  ), []);

  const toggleFloating = React.useCallback(async () => (
    await getElectronAPI()?.focusFloatingToggle?.() ?? false
  ), []);

  return {
    snapshot,
    hydrated,
    start,
    pause,
    resume,
    stop,
    showFloating,
    toggleFloating,
  };
};
