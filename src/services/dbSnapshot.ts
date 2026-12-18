import type { DBData } from '../types';
import { DB_UPDATED_EVENT } from './dbEvents';

let inflightRawDbSnapshotPromise: Promise<Partial<DBData> | undefined> | null = null;

const readInlineRawDbSnapshotPromise = (): Promise<Partial<DBData> | undefined> | null => {
  if (typeof window === 'undefined') return null;
  return window.__lmRawDbSnapshotPromise ?? null;
};

export const readRawDbSnapshot = async (): Promise<Partial<DBData> | undefined> => {
  if (!window.electronAPI?.dbRead) {
    return undefined;
  }

  if (inflightRawDbSnapshotPromise) {
    return inflightRawDbSnapshotPromise;
  }

  const inlinePromise = readInlineRawDbSnapshotPromise();
  const snapshotPromise = Promise.resolve(
    inlinePromise ?? window.electronAPI.dbRead(),
  );

  const trackedPromise = snapshotPromise
    .then((snapshot) => snapshot as Partial<DBData> | undefined)
    .catch((error) => {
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
  inflightRawDbSnapshotPromise = null;

  if (typeof window !== 'undefined') {
    try {
      delete window.__lmRawDbSnapshotPromise;
    } catch {
      // The inline boot promise may already be non-configurable in some test setups.
    }
  }
};

export const resetRawDbSnapshotForTests = (): void => {
  invalidateRawDbSnapshot();
};

if (typeof window !== 'undefined') {
  window.addEventListener(DB_UPDATED_EVENT, invalidateRawDbSnapshot);
}
