import type { DBData } from '../types';
import { DB_UPDATED_EVENT } from './dbEvents';

type DbSubscribeUpdatedFn = NonNullable<
  NonNullable<typeof window.electronAPI>['dbSubscribeUpdated']
>;

type BootSnapshotWindow = Window & {
  __lmRawDbSnapshotError?: unknown;
};

export const SNAPSHOT_CACHE_TTL_MS = 2000;

let inflightRawDbSnapshotPromise: Promise<Partial<DBData> | undefined> | null = null;
let snapshotInvalidationEpoch = 0;
let snapshotCacheReleaseTimer: ReturnType<typeof setTimeout> | null = null;
let subscribedDbUpdatedFn: DbSubscribeUpdatedFn | null = null;
let unsubscribeDbUpdated: (() => void) | null = null;

const clearSnapshotCacheReleaseTimer = (): void => {
  if (snapshotCacheReleaseTimer !== null) {
    clearTimeout(snapshotCacheReleaseTimer);
    snapshotCacheReleaseTimer = null;
  }
};

const scheduleSnapshotCacheRelease = (
  trackedPromise: Promise<Partial<DBData> | undefined>,
): void => {
  clearSnapshotCacheReleaseTimer();
  const timer = setTimeout(() => {
    if (snapshotCacheReleaseTimer === timer) {
      snapshotCacheReleaseTimer = null;
    }
    if (inflightRawDbSnapshotPromise === trackedPromise) {
      inflightRawDbSnapshotPromise = null;
    }
  }, SNAPSHOT_CACHE_TTL_MS);
  if (timer && typeof (timer as { unref?: () => void }).unref === 'function') {
    (timer as { unref: () => void }).unref();
  }
  snapshotCacheReleaseTimer = timer;
};

const readInlineRawDbSnapshotPromise = (): Promise<Partial<DBData> | undefined> | null => {
  if (typeof window === 'undefined') return null;
  return window.__lmRawDbSnapshotPromise ?? null;
};

const readInlineRawDbSnapshotError = (): unknown => {
  if (typeof window === 'undefined') return undefined;
  return (window as BootSnapshotWindow).__lmRawDbSnapshotError;
};

const clearInlineRawDbSnapshotError = (...expectedArgs: [unknown?]): void => {
  if (typeof window === 'undefined') return;
  const win = window as BootSnapshotWindow;
  if (expectedArgs.length > 0 && win.__lmRawDbSnapshotError !== expectedArgs[0]) {
    return;
  }
  try {
    win.__lmRawDbSnapshotError = undefined;
  } catch {
    // Ignore non-writable window property in constrained test setups.
  }
  try {
    delete win.__lmRawDbSnapshotError;
  } catch {
    // The inline boot error may already be non-configurable in some test setups.
  }
};

const clearInlineRawDbSnapshotPromise = (
  expectedPromise?: Promise<Partial<DBData> | undefined> | null,
): void => {
  if (typeof window === 'undefined') return;
  if (expectedPromise && window.__lmRawDbSnapshotPromise !== expectedPromise) {
    return;
  }
  try {
    window.__lmRawDbSnapshotPromise = undefined;
  } catch {
    // Ignore non-writable window property in constrained test setups.
  }
  try {
    delete window.__lmRawDbSnapshotPromise;
  } catch {
    // The inline boot promise may already be non-configurable in some test setups.
  }
};

const detachElectronDbUpdatedSubscription = (): void => {
  if (unsubscribeDbUpdated) {
    try {
      unsubscribeDbUpdated();
    } catch {
      // Ignore cleanup failures when test harnesses swap or remove window.electronAPI.
    }
    unsubscribeDbUpdated = null;
  }
  subscribedDbUpdatedFn = null;
};

export const ensureRawDbSnapshotIpcSubscription = (): void => {
  if (typeof window === 'undefined') return;
  const subscribeFn = window.electronAPI?.dbSubscribeUpdated;
  if (typeof subscribeFn !== 'function') {
    detachElectronDbUpdatedSubscription();
    return;
  }
  if (subscribedDbUpdatedFn === subscribeFn) {
    return;
  }
  detachElectronDbUpdatedSubscription();
  subscribedDbUpdatedFn = subscribeFn;
  const unsubscribe = subscribeFn(() => {
    invalidateRawDbSnapshot();
  });
  unsubscribeDbUpdated = typeof unsubscribe === 'function' ? unsubscribe : null;
};

export const readRawDbSnapshot = async (): Promise<Partial<DBData> | undefined> => {
  if (!window.electronAPI?.dbRead) {
    return undefined;
  }

  ensureRawDbSnapshotIpcSubscription();

  if (inflightRawDbSnapshotPromise) {
    return inflightRawDbSnapshotPromise;
  }

  const readEpoch = snapshotInvalidationEpoch;
  const inlinePromise = readInlineRawDbSnapshotPromise();
  const initialInlineError = readInlineRawDbSnapshotError();

  if (initialInlineError !== undefined) {
    clearInlineRawDbSnapshotError(initialInlineError);
    if (inlinePromise) {
      clearInlineRawDbSnapshotPromise(inlinePromise);
      throw initialInlineError;
    }
  }

  const snapshotPromise = Promise.resolve(
    inlinePromise ?? window.electronAPI.dbRead(),
  );

  const trackedPromise = snapshotPromise
    .then((snapshot) => {
      const inlineError = inlinePromise ? readInlineRawDbSnapshotError() : undefined;
      if (inlineError !== undefined) {
        if (inlinePromise) {
          clearInlineRawDbSnapshotPromise(inlinePromise);
        }
        clearInlineRawDbSnapshotError(inlineError);
        if (inflightRawDbSnapshotPromise === trackedPromise) {
          inflightRawDbSnapshotPromise = null;
        }
        throw inlineError;
      }

      const isCacheableSnapshot =
        Boolean(snapshot) && typeof snapshot === 'object' && !Array.isArray(snapshot);

      if (inlinePromise && snapshotInvalidationEpoch === readEpoch) {
        clearInlineRawDbSnapshotPromise(inlinePromise);
        clearInlineRawDbSnapshotError();
      }
      if (!isCacheableSnapshot) {
        if (inflightRawDbSnapshotPromise === trackedPromise) {
          clearSnapshotCacheReleaseTimer();
          inflightRawDbSnapshotPromise = null;
        }
      } else if (snapshotInvalidationEpoch !== readEpoch && inflightRawDbSnapshotPromise === trackedPromise) {
        inflightRawDbSnapshotPromise = null;
      } else if (
        snapshotInvalidationEpoch === readEpoch
        && inflightRawDbSnapshotPromise === trackedPromise
      ) {
        scheduleSnapshotCacheRelease(trackedPromise);
      }
      return snapshot as Partial<DBData> | undefined;
    })
    .catch((error) => {
      if (inlinePromise) {
        clearInlineRawDbSnapshotPromise(inlinePromise);
        if (snapshotInvalidationEpoch === readEpoch) {
          clearInlineRawDbSnapshotError();
        }
      }
      if (inflightRawDbSnapshotPromise === trackedPromise) {
        clearSnapshotCacheReleaseTimer();
        inflightRawDbSnapshotPromise = null;
      }
      throw error;
    });

  inflightRawDbSnapshotPromise = trackedPromise;

  return trackedPromise;
};

export const prewarmRawDbSnapshot = async (): Promise<void> => {
  await readRawDbSnapshot();
};

export const invalidateRawDbSnapshot = (): void => {
  snapshotInvalidationEpoch += 1;
  clearSnapshotCacheReleaseTimer();
  inflightRawDbSnapshotPromise = null;
  clearInlineRawDbSnapshotPromise();
  clearInlineRawDbSnapshotError();
};

export const resetRawDbSnapshotForTests = (): void => {
  detachElectronDbUpdatedSubscription();
  invalidateRawDbSnapshot();
};

if (typeof window !== 'undefined') {
  window.addEventListener(DB_UPDATED_EVENT, invalidateRawDbSnapshot);
  ensureRawDbSnapshotIpcSubscription();
}
