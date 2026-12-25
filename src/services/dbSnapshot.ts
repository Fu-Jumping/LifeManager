import type { DBData } from '../types';
import { DB_UPDATED_EVENT } from './dbEvents';

type DbSubscribeUpdatedFn = NonNullable<
  NonNullable<typeof window.electronAPI>['dbSubscribeUpdated']
>;

let inflightRawDbSnapshotPromise: Promise<Partial<DBData> | undefined> | null = null;
let snapshotInvalidationEpoch = 0;
let subscribedDbUpdatedFn: DbSubscribeUpdatedFn | null = null;
let unsubscribeDbUpdated: (() => void) | null = null;

const readInlineRawDbSnapshotPromise = (): Promise<Partial<DBData> | undefined> | null => {
  if (typeof window === 'undefined') return null;
  return window.__lmRawDbSnapshotPromise ?? null;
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

  if (inflightRawDbSnapshotPromise) {
    return inflightRawDbSnapshotPromise;
  }

  const readEpoch = snapshotInvalidationEpoch;
  const inlinePromise = readInlineRawDbSnapshotPromise();
  const snapshotPromise = Promise.resolve(
    inlinePromise ?? window.electronAPI.dbRead(),
  );

  const trackedPromise = snapshotPromise
    .then((snapshot) => {
      if (snapshotInvalidationEpoch !== readEpoch && inflightRawDbSnapshotPromise === trackedPromise) {
        inflightRawDbSnapshotPromise = null;
      }
      return snapshot as Partial<DBData> | undefined;
    })
    .catch((error) => {
      if (inlinePromise) {
        clearInlineRawDbSnapshotPromise(inlinePromise);
      }
      if (inflightRawDbSnapshotPromise === trackedPromise) {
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
  inflightRawDbSnapshotPromise = null;
  clearInlineRawDbSnapshotPromise();
};

export const resetRawDbSnapshotForTests = (): void => {
  detachElectronDbUpdatedSubscription();
  invalidateRawDbSnapshot();
};

if (typeof window !== 'undefined') {
  window.addEventListener(DB_UPDATED_EVENT, invalidateRawDbSnapshot);
  ensureRawDbSnapshotIpcSubscription();
}
