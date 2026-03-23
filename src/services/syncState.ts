import type { SyncStatePatch, SyncStateSnapshot } from '../types/sync';

export const readSyncState = async (): Promise<SyncStateSnapshot> => {
  if (!window.electronAPI?.syncStateRead) {
    throw new Error('syncStateRead is unavailable');
  }

  return window.electronAPI.syncStateRead();
};

export const updateSyncState = async (
  patch: SyncStatePatch,
): Promise<SyncStateSnapshot> => {
  if (!window.electronAPI?.syncStateUpdate) {
    throw new Error('syncStateUpdate is unavailable');
  }

  return window.electronAPI.syncStateUpdate(patch);
};
