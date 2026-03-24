// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';

describe('syncHttpTransport', () => {
  it('sends authenticated register, push, and pull requests to the sync server', async () => {
    const mod = await import('./syncHttpTransport').catch(() => null);

    expect(mod).not.toBeNull();
    if (!mod) {
      return;
    }

    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          userId: 'server-user-1',
          deviceId: 'device-1',
          platform: 'desktop',
          appVersion: '2.2.0',
          registeredAt: '2026-03-23T10:01:00.000Z',
          lastSeenAt: '2026-03-23T10:01:00.000Z',
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          acceptedCount: 1,
          serverTime: '2026-03-23T10:02:00.000Z',
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          records: [],
          nextCursor: null,
          serverTime: '2026-03-23T10:03:00.000Z',
        }),
      });

    const transport = mod.createSyncHttpTransport({
      baseUrl: 'http://127.0.0.1:4010/api/',
      fetchImpl: fetchImpl as any,
    });

    await transport.registerDevice({
      accessToken: 'token-1',
      deviceId: 'device-1',
      platform: 'desktop',
      appVersion: '2.2.0',
    });
    await transport.push({
      accessToken: 'token-1',
      records: [
        {
          domain: 'tasks',
          recordId: 'task-1',
          operation: 'upsert',
          payload: { id: 'task-1', title: 'Local task' },
          updatedAt: '2026-03-23T10:00:00.000Z',
          deviceId: 'device-1',
          idempotencyKey:
            'device-1:tasks:task-1:2026-03-23T10:00:00.000Z:upsert',
        },
      ],
    });
    await transport.pull({
      accessToken: 'token-1',
      deviceId: 'device-1',
      cursor: {
        updatedAfter: '2026-03-23T10:00:00.000Z',
        lastSeenId: 'task-1',
        lastSeenIdempotencyKey:
          'device-1:tasks:task-1:2026-03-23T10:00:00.000Z:upsert',
      },
      limit: 100,
    });

    expect(fetchImpl).toHaveBeenNthCalledWith(
      1,
      'http://127.0.0.1:4010/api/devices/register',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({
          authorization: 'Bearer token-1',
          'content-type': 'application/json',
        }),
        body: JSON.stringify({
          deviceId: 'device-1',
          platform: 'desktop',
          appVersion: '2.2.0',
        }),
      }),
    );
    expect(fetchImpl).toHaveBeenNthCalledWith(
      2,
      'http://127.0.0.1:4010/api/sync/push',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({
          authorization: 'Bearer token-1',
          'content-type': 'application/json',
        }),
      }),
    );
    expect(fetchImpl).toHaveBeenNthCalledWith(
      3,
      'http://127.0.0.1:4010/api/sync/pull',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({
          authorization: 'Bearer token-1',
          'content-type': 'application/json',
          'x-device-id': 'device-1',
        }),
      }),
    );
  });
});
