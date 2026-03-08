import { describe, expect, it } from 'vitest';

describe('electron features', () => {
  it('updates is disabled by default', async () => {
    const mod = await import('./features');
    expect(mod.UPDATES_ENABLED).toBe(false);
  });
});
