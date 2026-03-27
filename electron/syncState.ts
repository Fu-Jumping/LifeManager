import * as electron from 'electron';
import { randomUUID } from 'crypto';
import { JSONFilePreset } from 'lowdb/node';
import type { Low } from 'lowdb';
import path from 'path';
import {
  normalizeSyncCursor,
  normalizeSyncPullEchoState,
  type SyncStatePatch,
  type SyncStateSnapshot,
} from '../src/types/sync';

const { app, ipcMain } = electron;

type SyncStateStore = Pick<Low<SyncStateSnapshot>, 'data' | 'write'>;

const cloneSyncStateSnapshot = (
  snapshot: SyncStateSnapshot,
): SyncStateSnapshot => ({
  ...snapshot,
  pushCursor: snapshot.pushCursor ? { ...snapshot.pushCursor } : null,
  pullCursor: snapshot.pullCursor ? { ...snapshot.pullCursor } : null,
  ...(snapshot.pullEchoes
    ? {
        pullEchoes: structuredClone(snapshot.pullEchoes),
      }
    : {}),
});

const normalizeTimestamp = (value: unknown): string | null =>
  typeof value === 'string' && value.trim().length > 0 ? value : null;

const normalizePendingOutboxCount = (value: unknown): number => {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return 0;
  }

  return Math.max(0, Math.floor(value));
};

const normalizeDeviceId = (
  value: unknown,
  fallbackDeviceId?: string,
): string => {
  if (typeof value === 'string' && value.trim().length > 0) {
    return value.trim();
  }

  if (
    typeof fallbackDeviceId === 'string' &&
    fallbackDeviceId.trim().length > 0
  ) {
    return fallbackDeviceId.trim();
  }

  return randomUUID();
};

export const createDefaultSyncState = (
  deviceId = randomUUID(),
): SyncStateSnapshot => ({
  deviceId,
  lastPullAt: null,
  lastPushAt: null,
  lastSuccessfulSyncAt: null,
  deviceRegisteredAt: null,
  pushCursor: null,
  pullCursor: null,
  pendingOutboxCount: 0,
  syncEnabled: false,
});

export const normalizeSyncStateSnapshot = (
  snapshot?: Partial<SyncStateSnapshot> | null,
  fallbackDeviceId?: string,
): SyncStateSnapshot => {
  const pullEchoes = normalizeSyncPullEchoState(snapshot?.pullEchoes);

  return {
    deviceId: normalizeDeviceId(snapshot?.deviceId, fallbackDeviceId),
    lastPullAt: normalizeTimestamp(snapshot?.lastPullAt),
    lastPushAt: normalizeTimestamp(snapshot?.lastPushAt),
    lastSuccessfulSyncAt: normalizeTimestamp(snapshot?.lastSuccessfulSyncAt),
    deviceRegisteredAt: normalizeTimestamp(snapshot?.deviceRegisteredAt),
    pushCursor: normalizeSyncCursor(snapshot?.pushCursor),
    pullCursor: normalizeSyncCursor(snapshot?.pullCursor),
    ...(pullEchoes ? { pullEchoes } : {}),
    pendingOutboxCount: normalizePendingOutboxCount(snapshot?.pendingOutboxCount),
    syncEnabled: snapshot?.syncEnabled === true,
  };
};

let syncStateStore: Low<SyncStateSnapshot>;

export const getSyncStateStore = (): Low<SyncStateSnapshot> => {
  if (!syncStateStore) {
    throw new Error('Sync state has not been initialized');
  }

  return syncStateStore;
};

export const updateSyncStateData = async (
  targetStore: SyncStateStore,
  patch: SyncStatePatch,
): Promise<SyncStateSnapshot> => {
  const previous = cloneSyncStateSnapshot(targetStore.data);
  targetStore.data = normalizeSyncStateSnapshot(
    {
      ...targetStore.data,
      ...patch,
    },
    previous.deviceId,
  );

  try {
    await targetStore.write();
    return cloneSyncStateSnapshot(targetStore.data);
  } catch (error) {
    targetStore.data = previous;
    throw error;
  }
};

export const setupSyncState = async () => {
  const syncStatePath = path.join(app.getPath('userData'), 'sync-state.json');
  syncStateStore = await JSONFilePreset<SyncStateSnapshot>(
    syncStatePath,
    createDefaultSyncState(),
  );

  const normalized = normalizeSyncStateSnapshot(syncStateStore.data);
  if (JSON.stringify(normalized) !== JSON.stringify(syncStateStore.data)) {
    syncStateStore.data = normalized;
    await syncStateStore.write();
    console.log('[SyncState] Normalized stored sync state snapshot.');
  }

  ipcMain.removeHandler('sync-state:read');
  ipcMain.removeHandler('sync-state:update');

  ipcMain.handle('sync-state:read', () =>
    cloneSyncStateSnapshot(syncStateStore.data),
  );

  ipcMain.handle(
    'sync-state:update',
    async (_event, patch: SyncStatePatch) =>
      updateSyncStateData(syncStateStore, patch),
  );
};
