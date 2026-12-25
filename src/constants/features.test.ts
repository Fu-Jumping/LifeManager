import { afterEach, describe, expect, it, vi } from 'vitest';

describe('features', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it('updates is disabled by default', async () => {
    const mod = await import('./features');
    expect(mod.UPDATES_ENABLED).toBe(false);
  });

  it('enables updates when VITE_UPDATES_ENABLED is true', async () => {
    vi.stubEnv('VITE_UPDATES_ENABLED', 'true');
    vi.resetModules();
    const mod = await import('./features');
    expect(mod.UPDATES_ENABLED).toBe(true);
  });
});

