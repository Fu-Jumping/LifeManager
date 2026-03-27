// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';

describe('deviceDiagnosticsService', () => {
  it('sends the current device id when removing another device', async () => {
    const mod = await import('./deviceDiagnostics').catch(() => null);

    expect(mod).not.toBeNull();
    if (!mod) {
      return;
    }

    const fetchImpl = vi.fn(async () => ({
      ok: true,
      json: async () => ({}),
    }));

    const service = mod.createDeviceDiagnosticsService({
      authStore: {
        read: vi.fn(async () => ({
          session: {
            accessToken: 'token-1',
          },
        })),
      } as any,
      readServerConfig: vi.fn(async () => ({
        serverBaseUrl: 'https://sync.example.com/api/',
      })),
      fetchImpl: fetchImpl as any,
    });

    await service.removeDevice('device-remote', 'device-1');

    expect(fetchImpl).toHaveBeenCalledWith(
      'https://sync.example.com/api/devices/device-remote',
      expect.objectContaining({
        method: 'DELETE',
        headers: expect.objectContaining({
          authorization: 'Bearer token-1',
          'content-type': 'application/json',
          'x-device-id': 'device-1',
        }),
      }),
    );
  });

  it('translates active-device removal conflicts into a user-facing chinese message', async () => {
    const mod = await import('./deviceDiagnostics').catch(() => null);

    expect(mod).not.toBeNull();
    if (!mod) {
      return;
    }

    const fetchImpl = vi.fn(async () => ({
      ok: false,
      status: 409,
      json: async () => ({
        message: 'The active device cannot remove itself',
      }),
    }));

    const service = mod.createDeviceDiagnosticsService({
      authStore: {
        read: vi.fn(async () => ({
          session: {
            accessToken: 'token-1',
          },
        })),
      } as any,
      readServerConfig: vi.fn(async () => ({
        serverBaseUrl: 'https://sync.example.com/api',
      })),
      fetchImpl: fetchImpl as any,
    });

    await expect(service.removeDevice('device-1', 'device-1')).rejects.toThrow(
      '当前正在发起请求的设备不能移除自身',
    );
  });
});
