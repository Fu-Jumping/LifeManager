import { afterEach, describe, expect, it, vi } from 'vitest';

describe('auth session store', () => {
  const originalElectronAPI = window.electronAPI;

  afterEach(() => {
    window.electronAPI = originalElectronAPI;
    vi.restoreAllMocks();
  });

  it('delegates session persistence to electronAPI and derives lifecycle state', async () => {
    const mod = await import('./authSessionStore').catch(() => null);

    expect(mod).not.toBeNull();
    if (!mod) {
      return;
    }

    const snapshot = {
      session: {
        userId: 'user-1',
        accessToken: 'token-1',
        refreshToken: 'refresh-1',
        expiresAt: '2026-03-23T10:04:00.000Z',
        tokenType: 'Bearer',
        scope: ['tasks'],
      },
      updatedAt: '2026-03-23T10:00:00.000Z',
    };

    const savedSnapshot = {
      session: {
        ...snapshot.session,
        accessToken: 'token-2',
      },
      updatedAt: '2026-03-23T10:01:00.000Z',
    };

    const clearedSnapshot = {
      session: null,
      updatedAt: null,
    };

    window.electronAPI = {
      ...window.electronAPI,
      authSessionRead: vi.fn(async () => snapshot),
      authSessionSave: vi.fn(async () => savedSnapshot),
      authSessionClear: vi.fn(async () => clearedSnapshot),
    };

    const store = mod.createAuthSessionStore();

    expect(await store.read()).toEqual(snapshot);
    expect(await store.getStatus('2026-03-23T10:00:00.000Z')).toEqual({
      phase: 'refresh-needed',
      hasSession: true,
      canRefresh: true,
      expiresAt: '2026-03-23T10:04:00.000Z',
      isExpired: false,
      shouldRefresh: true,
    });
    expect(await store.save(snapshot.session)).toEqual(savedSnapshot);
    expect(await store.clear()).toEqual(clearedSnapshot);
  });
});
