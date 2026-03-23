// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';

describe('electron sync state helpers', () => {
  it('normalizes partial sync state snapshots with stable defaults', async () => {
    const mod = await import('./syncState');

    const normalized = mod.normalizeSyncStateSnapshot(
      {
        pendingOutboxCount: 3,
        syncEnabled: true,
        lastPullAt: '2026-03-23T10:00:00.000Z',
      },
      'device-fixed',
    );

    expect(normalized).toEqual({
      deviceId: 'device-fixed',
      lastPullAt: '2026-03-23T10:00:00.000Z',
      lastPushAt: null,
      lastSuccessfulSyncAt: null,
      pendingOutboxCount: 3,
      syncEnabled: true,
    });
  });

  it('updates sync state atomically and rolls back when write fails', async () => {
    const mod = await import('./syncState');

    const store = {
      data: mod.createDefaultSyncState('device-fixed'),
      write: vi.fn(async () => {
        throw new Error('sync write failed');
      }),
    };
    const before = structuredClone(store.data);

    await expect(
      mod.updateSyncStateData(store as any, {
        pendingOutboxCount: 2,
        syncEnabled: true,
      }),
    ).rejects.toThrow('sync write failed');

    expect(store.data).toEqual(before);
  });
});
