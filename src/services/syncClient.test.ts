// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';

describe('syncClient', () => {
  it('delegates push and pull orchestration to repository and transport', async () => {
    const mod = await import('./syncClient').catch(() => null);

    expect(mod).not.toBeNull();
    if (!mod) {
      return;
    }

    const outboxItems = [
      {
        id: 'device-1:tasks:task-1:2026-03-23T10:00:00.000Z:upsert',
        envelope: {
          domain: 'tasks',
          recordId: 'task-1',
          operation: 'upsert',
          payload: { id: 'task-1', title: 'Sync' },
          updatedAt: '2026-03-23T10:00:00.000Z',
          deviceId: 'device-1',
          idempotencyKey:
            'device-1:tasks:task-1:2026-03-23T10:00:00.000Z:upsert',
        },
      },
    ];

    const syncRepository = {
      prepareOutboxItems: vi.fn(async () => outboxItems),
      applyPullRecords: vi.fn(async () => ({ appliedCount: 1 })),
    };
    const transport = {
      registerDevice: vi.fn(async () => ({
        userId: 'server-user-1',
        deviceId: 'device-1',
        platform: 'desktop',
        appVersion: '2.2.0',
        registeredAt: '2026-03-23T10:01:00.000Z',
        lastSeenAt: '2026-03-23T10:01:00.000Z',
      })),
      push: vi.fn(async () => ({
        acceptedCount: 1,
        serverTime: '2026-03-23T10:05:00.000Z',
      })),
      pull: vi.fn(async () => ({
        records: [
          {
            domain: 'tasks',
            recordId: 'task-1',
            operation: 'upsert',
            payload: { id: 'task-1', title: 'Synced Back' },
            updatedAt: '2026-03-23T10:06:00.000Z',
            deviceId: 'device-remote',
            idempotencyKey: 'remote-key-1',
          },
        ],
        nextCursor: {
          updatedAfter: '2026-03-23T10:06:00.000Z',
          lastSeenId: 'task-1',
          lastSeenIdempotencyKey: 'remote-key-1',
        },
        serverTime: '2026-03-23T10:06:30.000Z',
      })),
    };

    const client = mod.createSyncClient({
      syncRepository: syncRepository as any,
      transport: transport as any,
    });

    const registration = await client.registerDevice({
      accessToken: 'token-1',
      deviceId: 'device-1',
      platform: 'desktop',
      appVersion: '2.2.0',
    });

    expect(transport.registerDevice).toHaveBeenCalledWith({
      accessToken: 'token-1',
      deviceId: 'device-1',
      platform: 'desktop',
      appVersion: '2.2.0',
    });
    expect(registration.deviceId).toBe('device-1');

    const pushResult = await client.pushPending({
      accessToken: 'token-1',
      deviceId: 'device-1',
      cursor: null,
    });

    expect(syncRepository.prepareOutboxItems).toHaveBeenCalledWith({
      deviceId: 'device-1',
      cursor: null,
    });
    expect(transport.push).toHaveBeenCalledWith({
      accessToken: 'token-1',
      records: [outboxItems[0].envelope],
    });
    expect(pushResult.pushedCount).toBe(1);

    const pullResult = await client.pull({
      accessToken: 'token-1',
      deviceId: 'device-1',
      cursor: {
        updatedAfter: '2026-03-23T09:00:00.000Z',
        lastSeenId: 'task-0',
        lastSeenIdempotencyKey: 'remote-key-0',
      },
    });

    expect(transport.pull).toHaveBeenCalledWith({
      accessToken: 'token-1',
      deviceId: 'device-1',
      cursor: {
        updatedAfter: '2026-03-23T09:00:00.000Z',
        lastSeenId: 'task-0',
        lastSeenIdempotencyKey: 'remote-key-0',
      },
    });
    expect(syncRepository.applyPullRecords).toHaveBeenCalledWith(
      pullResult.response.records,
    );
    expect(pullResult.appliedCount).toBe(1);
  });
});
