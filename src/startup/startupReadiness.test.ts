import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getStartupReadiness,
  registerPendingStartupReadiness,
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

  it('keeps an early getStartupReadiness caller waiting until the adopted warmup promise settles', async () => {
    const releasePending = registerPendingStartupReadiness();
    const earlyPromise = getStartupReadiness();

    let earlySettled = false;
    void earlyPromise.then(() => {
      earlySettled = true;
    });

    await Promise.resolve();
    expect(earlySettled).toBe(false);

    let resolveWarmup: (() => void) | undefined;
    const warmupPromise = new Promise<void>((resolve) => {
      resolveWarmup = resolve;
    });
    registerStartupReadiness(warmupPromise);

    // Calling the fallback release after adoption must not prematurely resolve the warmup gate.
    releasePending();
    await Promise.resolve();
    await Promise.resolve();
    expect(earlySettled).toBe(false);

    resolveWarmup?.();
    await expect(earlyPromise).resolves.toBeUndefined();
    expect(earlySettled).toBe(true);
  });

  it('resolves the pending placeholder if fallback release is called before registerStartupReadiness', async () => {
    const releasePending = registerPendingStartupReadiness();
    const earlyPromise = getStartupReadiness();

    let settled = false;
    void earlyPromise.then(() => {
      settled = true;
    });

    await Promise.resolve();
    expect(settled).toBe(false);

    releasePending();
    await expect(earlyPromise).resolves.toBeUndefined();
    expect(settled).toBe(true);
  });
});
