import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

describe('startupWarmup', () => {
  beforeEach(() => {
    vi.resetModules();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('runs prewarmDB once and registers data readiness', async () => {
    const prewarmDB = vi.fn(async () => ({ settings: {} }));
    vi.doMock('./db', () => ({ prewarmDB }));
    vi.doMock('../startup/criticalAssets', () => ({
      CRITICAL_STARTUP_ASSETS: [
        { url: '/high.png', priority: 'high' },
        { url: '/background.png', priority: 'background' },
      ],
    }));
    vi.doMock('../startup/startupPreload', () => ({
      preloadImage: vi.fn(() => () => undefined),
    }));

    const readiness = await import('../startup/startupReadiness');
    readiness.resetStartupReadinessForTests();

    const { beginStartupWarmup } = await import('./startupWarmup');

    beginStartupWarmup();
    beginStartupWarmup();

    await expect(readiness.getStartupReadiness()).resolves.toBeUndefined();
    expect(prewarmDB).toHaveBeenCalledTimes(1);
  });

  it('swallows data prewarm failures and still resolves readiness', async () => {
    const prewarmDB = vi.fn(async () => {
      throw new Error('prewarm failed');
    });
    vi.doMock('./db', () => ({ prewarmDB }));
    vi.doMock('../startup/criticalAssets', () => ({
      CRITICAL_STARTUP_ASSETS: [
        { url: '/high.png', priority: 'high' },
        { url: '/background.png', priority: 'background' },
      ],
    }));
    vi.doMock('../startup/startupPreload', () => ({
      preloadImage: vi.fn(() => () => undefined),
    }));

    const readiness = await import('../startup/startupReadiness');
    readiness.resetStartupReadinessForTests();
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    const { beginStartupWarmup } = await import('./startupWarmup');

    beginStartupWarmup();

    await expect(readiness.getStartupReadiness()).resolves.toBeUndefined();
    expect(warnSpy).toHaveBeenCalledWith('[startup-warmup] data prewarm failed', expect.any(Error));
  });
});
