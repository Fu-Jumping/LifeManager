import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  preloadImage,
  resetStartupPreloadForTests,
  scheduleStartupPreload,
} from './startupPreload';

type PostedTask = {
  callback: () => void;
  options?: { priority?: string; delay?: number };
};

describe('startupPreload', () => {
  beforeEach(() => {
    resetStartupPreloadForTests();
    document.head.innerHTML = '';
  });

  afterEach(() => {
    resetStartupPreloadForTests();
    vi.restoreAllMocks();
    delete (globalThis as typeof globalThis & { scheduler?: unknown }).scheduler;
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      value: 'visible',
    });
  });

  const installImmediateScheduler = (posted: PostedTask[]) => {
    const scheduler = {
      postTask: vi.fn((callback: () => void, options?: PostedTask['options']) => {
        posted.push({ callback, options });
        return Promise.resolve();
      }),
    };
    Object.defineProperty(globalThis, 'scheduler', {
      configurable: true,
      value: scheduler,
    });
    return scheduler;
  };

  it('schedules high priority tasks through scheduler.postTask with the requested delay', () => {
    const posted: PostedTask[] = [];
    const scheduler = installImmediateScheduler(posted);
    const task = vi.fn(async () => undefined);

    const cleanup = scheduleStartupPreload(task, {
      priority: 'high',
      delayMs: 120,
      concurrency: 2,
    });

    expect(scheduler.postTask).toHaveBeenCalledTimes(1);
    expect(posted[0]?.options).toEqual({
      priority: 'user-blocking',
      delay: 120,
      signal: expect.any(AbortSignal),
    });

    posted[0]?.callback();
    void cleanup;
  });

  it('does not start new preloads while the document is hidden', () => {
    const posted: PostedTask[] = [];
    const scheduler = installImmediateScheduler(posted);
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      value: 'hidden',
    });

    scheduleStartupPreload(vi.fn(), { priority: 'background' });

    expect(scheduler.postTask).not.toHaveBeenCalled();
  });

  it('caps background task concurrency and continues queued work', async () => {
    const posted: PostedTask[] = [];
    installImmediateScheduler(posted);

    let releaseFirst: (() => void) | undefined;
    const first = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    const second = new Promise<void>(() => {});
    const started: string[] = [];

    scheduleStartupPreload(async () => {
      started.push('first');
      await first;
    }, { priority: 'background', concurrency: 2 });
    scheduleStartupPreload(async () => {
      started.push('second');
      await second;
    }, { priority: 'background', concurrency: 2 });
    scheduleStartupPreload(async () => {
      started.push('third');
    }, { priority: 'background', concurrency: 2 });

    posted[0]?.callback();
    posted[1]?.callback();
    posted[2]?.callback();
    await Promise.resolve();
    await Promise.resolve();

    expect(started).toEqual(['first', 'second']);

    releaseFirst?.();
    await vi.waitFor(() => {
      expect(started).toEqual(['first', 'second', 'third']);
    });
  });

  it('preloads images with a high priority link element', async () => {
    const posted: PostedTask[] = [];
    installImmediateScheduler(posted);

    const cleanup = preloadImage('/assets/garden-ground.png', { priority: 'high', delayMs: 0 });

    expect(posted[0]?.options).toEqual({
      priority: 'user-blocking',
      signal: expect.any(AbortSignal),
    });
    posted[0]?.callback();
    await Promise.resolve();
    await Promise.resolve();

    const link = document.head.querySelector<HTMLLinkElement>('link[rel="preload"]');
    expect(link?.getAttribute('as')).toBe('image');
    expect(link?.href).toContain('/assets/garden-ground.png');
    cleanup();
    expect(document.head.querySelector('link[rel="preload"]')).toBeNull();
  });

  it('drains all available concurrency slots when running tasks drop below queued entries concurrency', async () => {
    const posted: PostedTask[] = [];
    installImmediateScheduler(posted);

    let releaseFirst: (() => void) | undefined;
    let releaseSecond: (() => void) | undefined;
    const first = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    const second = new Promise<void>((resolve) => {
      releaseSecond = resolve;
    });
    const started: string[] = [];

    scheduleStartupPreload(async () => {
      started.push('first');
      await first;
    }, { priority: 'background', concurrency: 2 });
    scheduleStartupPreload(async () => {
      started.push('second');
      await second;
    }, { priority: 'background', concurrency: 2 });
    scheduleStartupPreload(async () => {
      started.push('third');
      await new Promise<void>(() => {});
    }, { priority: 'background', concurrency: 1 });
    scheduleStartupPreload(async () => {
      started.push('fourth');
      await new Promise<void>(() => {});
    }, { priority: 'background', concurrency: 2 });

    posted[0]?.callback();
    posted[1]?.callback();
    posted[2]?.callback();
    posted[3]?.callback();
    await Promise.resolve();
    await Promise.resolve();
    expect(started).toEqual(['first', 'second']);

    // Releasing first lowers running 2 -> 1; third (concurrency: 1) still waits
    releaseFirst?.();
    await Promise.resolve();
    await Promise.resolve();
    expect(started).toEqual(['first', 'second']);

    // Releasing second lowers running 1 -> 0; pump() must start BOTH third (0 < 1) and fourth (1 < 2)
    releaseSecond?.();
    await vi.waitFor(() => {
      expect(started).toEqual(['first', 'second', 'third', 'fourth']);
    });
  });

  it('honors delayMs when falling back to requestIdleCallback and cancels cleanly', () => {
    vi.useFakeTimers();
    const origRic = window.requestIdleCallback;
    const origCancelRic = window.cancelIdleCallback;
    const idleCallbacks = new Map<number, IdleRequestCallback>();
    let nextIdleId = 1;
    const ricMock = vi.fn((cb: IdleRequestCallback) => {
      const id = nextIdleId++;
      idleCallbacks.set(id, cb);
      return id;
    });
    const cancelRicMock = vi.fn((id: number) => {
      idleCallbacks.delete(id);
    });

    Object.defineProperty(window, 'requestIdleCallback', { configurable: true, value: ricMock });
    Object.defineProperty(window, 'cancelIdleCallback', { configurable: true, value: cancelRicMock });

    try {
      const task1 = vi.fn();
      const cancel1 = scheduleStartupPreload(task1, { priority: 'background', delayMs: 200 });
      vi.advanceTimersByTime(199);
      expect(ricMock).not.toHaveBeenCalled();

      // Cancelling before delay elapses prevents requestIdleCallback scheduling
      cancel1();
      vi.advanceTimersByTime(50);
      expect(ricMock).not.toHaveBeenCalled();
      expect(task1).not.toHaveBeenCalled();

      const task2 = vi.fn();
      const cancel2 = scheduleStartupPreload(task2, { priority: 'background', delayMs: 200 });
      vi.advanceTimersByTime(200);
      expect(ricMock).toHaveBeenCalledTimes(1);
      expect(ricMock).toHaveBeenCalledWith(expect.any(Function), { timeout: 1 });

      // Cancelling after timer fires cancels the pending idle callback
      cancel2();
      expect(cancelRicMock).toHaveBeenCalledWith(1);
    } finally {
      Object.defineProperty(window, 'requestIdleCallback', { configurable: true, value: origRic });
      Object.defineProperty(window, 'cancelIdleCallback', { configurable: true, value: origCancelRic });
      vi.useRealTimers();
    }
  });
});
