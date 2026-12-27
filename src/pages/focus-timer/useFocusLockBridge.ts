import React from 'react';
import {
  createInactiveFocusLockSnapshot,
  type FocusLockEarlyExitEntry,
  type FocusLockEmergencyUnlockMode,
  type FocusLockMode,
  type FocusLockRecoveryNotice,
  type FocusLockSnapshot,
  type FocusLockUnlockChallenge,
  type FocusLockUnlockRequest,
  type FocusLockUnlockResult,
} from '../../shared/focusLockTypes';

const fallbackLockSnapshot = createInactiveFocusLockSnapshot();

export interface UseFocusLockBridgeResult {
  snapshot: FocusLockSnapshot;
  hydrated: boolean;
  arm: (mode: Exclude<FocusLockMode, 'off'>) => Promise<FocusLockSnapshot>;
  beginUnlockChallenge: (
    method: 'grace' | FocusLockEmergencyUnlockMode,
  ) => Promise<FocusLockUnlockChallenge | null>;
  cancelUnlockChallenge: (challengeId?: string) => Promise<boolean>;
  requestUnlock: (request: FocusLockUnlockRequest) => Promise<FocusLockUnlockResult>;
  dismissBlockedPrompt: () => Promise<FocusLockSnapshot | null>;
  consumeRecoveryNotice: () => Promise<FocusLockRecoveryNotice | null>;
  onOpenUnlockModal: (callback: () => void) => () => void;
  getEarlyExitLogs: () => Promise<FocusLockEarlyExitEntry[]>;
}

const getElectronAPI = () => (
  typeof window === 'undefined' ? undefined : window.electronAPI
);

export const useFocusLockBridge = (): UseFocusLockBridgeResult => {
  const [snapshot, setSnapshot] = React.useState<FocusLockSnapshot>(fallbackLockSnapshot);
  const [hydrated, setHydrated] = React.useState(false);
  const lastSeqRef = React.useRef<number>(-1);
  const snapshotRef = React.useRef<FocusLockSnapshot>(fallbackLockSnapshot);

  const commitSnapshot = React.useCallback((next: FocusLockSnapshot) => {
    if (typeof next.seq === 'number' && next.seq < lastSeqRef.current) {
      return snapshotRef.current;
    }
    if (typeof next.seq === 'number') {
      lastSeqRef.current = next.seq;
    }
    snapshotRef.current = next;
    setSnapshot(next);
    return next;
  }, []);

  React.useEffect(() => {
    const api = getElectronAPI();
    let cancelled = false;
    let receivedLive = false;

    const unsubscribe = api?.focusLockSubscribe?.((next) => {
      receivedLive = true;
      commitSnapshot(next);
      setHydrated(true);
    });

    const initialPromise = api?.focusLockGetSnapshot?.();
    if (!initialPromise) {
      setHydrated(true);
    } else {
      void initialPromise
        .then((next) => {
          if (cancelled) return;
          if (next && !receivedLive) {
            commitSnapshot(next);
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
  }, [commitSnapshot]);

  const arm = React.useCallback(async (mode: Exclude<FocusLockMode, 'off'>) => {
    const next = await getElectronAPI()?.focusLockArm?.(mode);
    return next ? commitSnapshot(next) : snapshotRef.current;
  }, [commitSnapshot]);

  const beginUnlockChallenge = React.useCallback(async (
    method: 'grace' | FocusLockEmergencyUnlockMode,
  ): Promise<FocusLockUnlockChallenge | null> => {
    try {
      return await getElectronAPI()?.focusLockBeginUnlockChallenge?.(method) ?? null;
    } catch {
      return null;
    }
  }, []);

  const cancelUnlockChallenge = React.useCallback(async (challengeId?: string): Promise<boolean> => {
    try {
      return await getElectronAPI()?.focusLockCancelUnlockChallenge?.(challengeId) ?? false;
    } catch {
      return false;
    }
  }, []);

  const requestUnlock = React.useCallback(async (request: FocusLockUnlockRequest) => {
    const api = getElectronAPI();
    if (!api?.focusLockRequestUnlock) {
      return { ok: false, error: '当前环境不支持专注锁定解锁接口', snapshot: snapshotRef.current };
    }
    const result = await api.focusLockRequestUnlock(request);
    if (result?.snapshot) {
      commitSnapshot(result.snapshot);
    }
    return result;
  }, [commitSnapshot]);

  const dismissBlockedPrompt = React.useCallback(async () => {
    const next = await getElectronAPI()?.focusLockDismissBlockedPrompt?.();
    return next ? commitSnapshot(next) : null;
  }, [commitSnapshot]);

  const consumeRecoveryNotice = React.useCallback(async (): Promise<FocusLockRecoveryNotice | null> => {
    try {
      return await getElectronAPI()?.focusLockConsumeRecoveryNotice?.() ?? null;
    } catch {
      return null;
    }
  }, []);

  const onOpenUnlockModal = React.useCallback((callback: () => void): (() => void) => {
    return getElectronAPI()?.focusLockOnOpenUnlockModal?.(callback) ?? (() => undefined);
  }, []);

  const getEarlyExitLogs = React.useCallback(async () => {
    return await getElectronAPI()?.focusLockGetEarlyExitLogs?.() ?? [];
  }, []);

  return {
    snapshot,
    hydrated,
    arm,
    beginUnlockChallenge,
    cancelUnlockChallenge,
    requestUnlock,
    dismissBlockedPrompt,
    consumeRecoveryNotice,
    onOpenUnlockModal,
    getEarlyExitLogs,
  };
};
