// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';

describe('electron auth session helpers', () => {
  it('normalizes stored sessions with trimmed values and stable defaults', async () => {
    const mod = await import('./authSession').catch(() => null);

    expect(mod).not.toBeNull();
    if (!mod) {
      return;
    }

    const normalized = mod.normalizeAuthSessionSnapshot({
      session: {
        userId: ' user-1 ',
        accessToken: ' token-1 ',
        refreshToken: ' ',
        expiresAt: '2026-04-01T00:00:00.000Z',
        tokenType: ' ',
        scope: [' tasks ', '', 'journals '],
      },
      updatedAt: '2026-03-23T10:00:00.000Z',
    });

    expect(normalized).toEqual({
      session: {
        userId: 'user-1',
        accessToken: 'token-1',
        refreshToken: null,
        expiresAt: '2026-04-01T00:00:00.000Z',
        tokenType: 'Bearer',
        scope: ['tasks', 'journals'],
      },
      updatedAt: '2026-03-23T10:00:00.000Z',
    });
  });

  it('saves and clears auth session snapshots atomically', async () => {
    const mod = await import('./authSession').catch(() => null);

    expect(mod).not.toBeNull();
    if (!mod) {
      return;
    }

    const store = {
      data: mod.createDefaultAuthSessionSnapshot(),
      write: vi.fn(async () => undefined),
    };

    const saved = await mod.saveAuthSessionData(
      store as any,
      {
        userId: 'user-1',
        accessToken: 'token-1',
        refreshToken: 'refresh-1',
        expiresAt: '2026-04-01T00:00:00.000Z',
        scope: ['tasks'],
      },
      '2026-03-23T10:00:00.000Z',
    );

    expect(saved).toEqual({
      session: {
        userId: 'user-1',
        accessToken: 'token-1',
        refreshToken: 'refresh-1',
        expiresAt: '2026-04-01T00:00:00.000Z',
        tokenType: 'Bearer',
        scope: ['tasks'],
      },
      updatedAt: '2026-03-23T10:00:00.000Z',
    });

    const cleared = await mod.clearAuthSessionData(store as any);

    expect(cleared).toEqual(mod.createDefaultAuthSessionSnapshot());
  });
});
