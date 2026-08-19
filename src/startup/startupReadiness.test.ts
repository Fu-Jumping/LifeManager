import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getStartupReadiness,
  registerStartupReadiness,
  resetStartupReadinessForTests,
} from './startupReadiness';

describe('startupReadiness', () => {
  beforeEach(() => {
    resetStartupReadinessForTests();
  });

  it('defaults to an already resolved readiness', async () => {
    await expect(getStartupReadiness()).resolves.toBeUndefined();
  });

  it('registers the provided promise as the startup gate', async () => {
    let resolveRegistered: (() => void) | undefined;
    const registered = new Promise<void>((resolve) => {
      resolveRegistered = resolve;
    });

    registerStartupReadiness(registered);

    let settled = false;
    void getStartupReadiness().then(() => {
      settled = true;
    });

    await Promise.resolve();
    expect(settled).toBe(false);

    resolveRegistered?.();
    await expect(getStartupReadiness()).resolves.toBeUndefined();
  });

  it('resets the gate for isolated tests', async () => {
    registerStartupReadiness(new Promise<void>(() => {}));

    const beforeReset = getStartupReadiness();
    resetStartupReadinessForTests();
    await expect(getStartupReadiness()).resolves.toBeUndefined();

    let settled = false;
    void beforeReset.then(() => {
      settled = true;
    });
    await vi.waitFor(() => {
      expect(settled).toBe(false);
    }, { timeout: 10 });
  });
});
