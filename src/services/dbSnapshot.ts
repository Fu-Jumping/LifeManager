import type { DBData } from '../types';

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

  inflightRawDbSnapshotPromise = snapshotPromise
    .then((snapshot) => snapshot as Partial<DBData> | undefined)
    .catch((error) => {
      inflightRawDbSnapshotPromise = null;
      throw error;
    });

  return inflightRawDbSnapshotPromise;
};

export const prewarmRawDbSnapshot = async (): Promise<void> => {
  await readRawDbSnapshot();
};

export const resetRawDbSnapshotForTests = (): void => {
  inflightRawDbSnapshotPromise = null;
};
