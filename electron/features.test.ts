import { afterEach, describe, expect, it, vi } from 'vitest';

describe('electron features', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it('updates is disabled by default', async () => {
    const mod = await import('./features');
    expect(mod.UPDATES_ENABLED).toBe(false);
  });

  it('enables updates from unified VITE_UPDATES_ENABLED as well as legacy LIFEMANAGER_UPDATES_ENABLED', async () => {
    vi.stubEnv('VITE_UPDATES_ENABLED', 'true');
    vi.resetModules();
    let mod = await import('./features');
    expect(mod.UPDATES_ENABLED).toBe(true);

    vi.unstubAllEnvs();
    vi.stubEnv('LIFEMANAGER_UPDATES_ENABLED', 'true');
    vi.resetModules();
    mod = await import('./features');
    expect(mod.UPDATES_ENABLED).toBe(true);
  });
});
