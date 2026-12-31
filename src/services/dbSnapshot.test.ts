import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ensureRawDbSnapshotIpcSubscription,
  prewarmRawDbSnapshot,
  readRawDbSnapshot,
  resetRawDbSnapshotForTests,
} from './dbSnapshot';

type DbReadMock = ReturnType<typeof vi.fn<() => Promise<Record<string, unknown>>>>;

describe('dbSnapshot single-flight', () => {
  beforeEach(() => {
    resetRawDbSnapshotForTests();
    delete window.__lmRawDbSnapshotPromise;
    delete (window as Window & { __lmRawDbSnapshotError?: unknown }).__lmRawDbSnapshotError;
    (window as unknown as { electronAPI?: unknown }).electronAPI = undefined;
  });

  afterEach(() => {
    vi.clearAllMocks();
    delete window.__lmRawDbSnapshotPromise;
    delete (window as Window & { __lmRawDbSnapshotError?: unknown }).__lmRawDbSnapshotError;
    (window as unknown as { electronAPI?: unknown }).electronAPI = undefined;
  });

  it('consumes the inline promise initiated by the boot script', async () => {
    const dbRead = vi.fn(async () => ({ settings: {} })) as DbReadMock;
    window.__lmRawDbSnapshotPromise = dbRead() as unknown as Promise<import('../types').DBData>;
    (window as unknown as { electronAPI?: unknown }).electronAPI = { dbRead };

    const snapshot = await readRawDbSnapshot();

    expect(snapshot).toEqual({ settings: {} });
    expect(dbRead).toHaveBeenCalledTimes(1);

    await readRawDbSnapshot();
    await readRawDbSnapshot();

    expect(dbRead).toHaveBeenCalledTimes(1);
  });

  it('single-flights concurrent calls when no inline promise exists', async () => {
    const dbRead = vi.fn(async () => ({ settings: {} })) as DbReadMock;
    (window as unknown as { electronAPI?: unknown }).electronAPI = { dbRead };

    const [left, middle, right] = await Promise.all([
      readRawDbSnapshot(),
      readRawDbSnapshot(),
      readRawDbSnapshot(),
    ]);

    expect(left).toEqual({ settings: {} });
    expect(middle).toBe(left);
    expect(right).toBe(left);
    expect(dbRead).toHaveBeenCalledTimes(1);
  });

  it('clears the failed snapshot promise so the next call can retry', async () => {
    const dbRead = vi.fn<() => Promise<Record<string, unknown>>>()
      .mockRejectedValueOnce(new Error('first call failed'))
      .mockResolvedValueOnce({ tasks: [] });
    (window as unknown as { electronAPI?: unknown }).electronAPI = { dbRead };

    await expect(readRawDbSnapshot()).rejects.toThrow('first call failed');
    await expect(readRawDbSnapshot()).resolves.toEqual({ tasks: [] });

    expect(dbRead).toHaveBeenCalledTimes(2);
  });

  it('prewarms without surfacing the snapshot to callers', async () => {
    const dbRead = vi.fn(async () => ({ settings: {} })) as DbReadMock;
    (window as unknown as { electronAPI?: unknown }).electronAPI = { dbRead };

    await expect(prewarmRawDbSnapshot()).resolves.toBeUndefined();
    expect(dbRead).toHaveBeenCalledTimes(1);
  });

  it('does not clear a newer inflight snapshot promise when a previously invalidated promise rejects', async () => {
    let rejectFirst!: (err: Error) => void;
    const firstPromise = new Promise<Record<string, unknown>>((_, reject) => {
      rejectFirst = reject;
    });
    const dbRead = vi.fn<() => Promise<Record<string, unknown>>>()
      .mockReturnValueOnce(firstPromise)
      .mockResolvedValueOnce({ tasks: [{ id: 'fresh' }] });
    (window as unknown as { electronAPI?: unknown }).electronAPI = { dbRead };

    const staleRead = readRawDbSnapshot();
    resetRawDbSnapshotForTests();
    const freshRead = readRawDbSnapshot();

    rejectFirst(new Error('stale failure'));
    await expect(staleRead).rejects.toThrow('stale failure');
    await expect(freshRead).resolves.toEqual({ tasks: [{ id: 'fresh' }] });
    await expect(readRawDbSnapshot()).resolves.toEqual({ tasks: [{ id: 'fresh' }] });
    expect(dbRead).toHaveBeenCalledTimes(2);
  });

  it('SHELL-4: clears a rejected inline boot promise so subsequent readRawDbSnapshot calls retry via dbRead', async () => {
    const inlineRejection = Promise.reject(new Error('transient boot dbRead failure'));
    inlineRejection.catch(() => undefined);
    window.__lmRawDbSnapshotPromise = inlineRejection as unknown as Promise<import('../types').DBData>;

    const dbRead = vi.fn<() => Promise<Record<string, unknown>>>()
      .mockResolvedValueOnce({ tasks: [{ id: 'recovered' }] });
    (window as unknown as { electronAPI?: unknown }).electronAPI = { dbRead };

    await expect(readRawDbSnapshot()).rejects.toThrow('transient boot dbRead failure');
    expect(window.__lmRawDbSnapshotPromise).toBeUndefined();

    await expect(readRawDbSnapshot()).resolves.toEqual({ tasks: [{ id: 'recovered' }] });
    expect(dbRead).toHaveBeenCalledTimes(1);
  });

  it('SHELL-4: clears a rejecting concurrent inline boot promise and recovers cleanly on retry', async () => {
    let rejectBoot!: (error: Error) => void;
    const bootPromise = new Promise<Record<string, unknown>>((_, reject) => {
      rejectBoot = reject;
    });
    window.__lmRawDbSnapshotPromise = bootPromise as unknown as Promise<import('../types').DBData>;

    const dbRead = vi.fn<() => Promise<Record<string, unknown>>>()
      .mockResolvedValueOnce({ habits: [{ id: 'h-1' }] });
    (window as unknown as { electronAPI?: unknown }).electronAPI = { dbRead };

    const first = readRawDbSnapshot();
    const concurrent = readRawDbSnapshot();
    rejectBoot(new Error('boot lock error'));

    await expect(first).rejects.toThrow('boot lock error');
    await expect(concurrent).rejects.toThrow('boot lock error');
    expect(window.__lmRawDbSnapshotPromise).toBeUndefined();

    await expect(readRawDbSnapshot()).resolves.toEqual({ habits: [{ id: 'h-1' }] });
    expect(dbRead).toHaveBeenCalledTimes(1);
  });

  it('SHELL-4: does not clobber a newer inline boot promise if an older invalidated inline promise rejects later', async () => {
    let rejectOldInline!: (error: Error) => void;
    const oldInline = new Promise<Record<string, unknown>>((_, reject) => {
      rejectOldInline = reject;
    });
    window.__lmRawDbSnapshotPromise = oldInline as unknown as Promise<import('../types').DBData>;

    const dbRead = vi.fn<() => Promise<Record<string, unknown>>>();
    (window as unknown as { electronAPI?: unknown }).electronAPI = { dbRead };

    const staleCall = readRawDbSnapshot();
    resetRawDbSnapshotForTests();

    let resolveNewerInline!: (value: Record<string, unknown>) => void;
    const newerInline = new Promise<Record<string, unknown>>((resolve) => {
      resolveNewerInline = resolve;
    }) as unknown as Promise<import('../types').DBData>;
    window.__lmRawDbSnapshotPromise = newerInline;
    const freshCall = readRawDbSnapshot();

    rejectOldInline(new Error('old boot failed'));
    await expect(staleCall).rejects.toThrow('old boot failed');
    expect(window.__lmRawDbSnapshotPromise).toBe(newerInline);

    resolveNewerInline({ settings: { recovered: true } });
    await expect(freshCall).resolves.toEqual({ settings: { recovered: true } });
    expect(window.__lmRawDbSnapshotPromise).toBeUndefined();
    expect(dbRead).not.toHaveBeenCalled();
  });

  it('Gate2-R2: throws __lmRawDbSnapshotError (both pre-settled and in-flight) when index.html boot dbRead catches and resolves undefined, and recovers on retry', async () => {
    const bootError = new Error('sqlite open failed on boot');
    const win = window as Window & { __lmRawDbSnapshotError?: unknown };

    // Case A: boot promise already rejected & resolved to undefined before readRawDbSnapshot() runs
    win.__lmRawDbSnapshotError = bootError;
    window.__lmRawDbSnapshotPromise = Promise.resolve(undefined) as unknown as Promise<import('../types').DBData>;
    const dbRead = vi.fn<() => Promise<Record<string, unknown>>>()
      .mockResolvedValueOnce({ tasks: [{ id: 'retried-1' }] });
    (window as unknown as { electronAPI?: unknown }).electronAPI = { dbRead };

    await expect(readRawDbSnapshot()).rejects.toThrow('sqlite open failed on boot');
    expect(window.__lmRawDbSnapshotPromise).toBeUndefined();
    expect(win.__lmRawDbSnapshotError).toBeUndefined();

    await expect(readRawDbSnapshot()).resolves.toEqual({ tasks: [{ id: 'retried-1' }] });
    expect(dbRead).toHaveBeenCalledTimes(1);

    // Case B: boot promise settles asynchronously (index.html catch pattern) while readRawDbSnapshot() is awaiting
    resetRawDbSnapshotForTests();
    let rejectPendingBoot!: (err: Error) => void;
    const rawBootPromise = new Promise<Record<string, unknown>>((_, reject) => {
      rejectPendingBoot = reject;
    });
    win.__lmRawDbSnapshotError = undefined;
    window.__lmRawDbSnapshotPromise = rawBootPromise.catch((err) => {
      win.__lmRawDbSnapshotError = err;
      return undefined;
    }) as unknown as Promise<import('../types').DBData>;

    const dbReadRetry = vi.fn<() => Promise<Record<string, unknown>>>()
      .mockResolvedValueOnce({ tasks: [{ id: 'retried-2' }] });
    (window as unknown as { electronAPI?: unknown }).electronAPI = { dbRead: dbReadRetry };

    const firstInflight = readRawDbSnapshot();
    const secondInflight = readRawDbSnapshot();
    rejectPendingBoot(new Error('async boot dbRead error'));

    await expect(firstInflight).rejects.toThrow('async boot dbRead error');
    await expect(secondInflight).rejects.toThrow('async boot dbRead error');
    expect(window.__lmRawDbSnapshotPromise).toBeUndefined();
    expect(win.__lmRawDbSnapshotError).toBeUndefined();

    await expect(readRawDbSnapshot()).resolves.toEqual({ tasks: [{ id: 'retried-2' }] });
    expect(dbReadRetry).toHaveBeenCalledTimes(1);
  });

  it('CORE-6: subscribes to window.electronAPI.dbSubscribeUpdated at module load (real preload order) and invalidates cached snapshot on IPC updates', async () => {
    const listeners = new Set<(payload: { key: string; value: unknown }) => void>();
    const unsubscribeMock = vi.fn();
    const dbSubscribeUpdated = vi.fn((cb: (payload: { key: string; value: unknown }) => void) => {
      listeners.add(cb);
      return () => {
        listeners.delete(cb);
        unsubscribeMock();
      };
    });
    const dbRead = vi.fn<() => Promise<Record<string, unknown>>>()
      .mockResolvedValueOnce({ settings: { focus: { sounds: { enabled: true, volume: 80 } } } })
      .mockResolvedValueOnce({ settings: { focus: { sounds: { enabled: false, volume: 0 } } } });

    // Preload exposes window.electronAPI before renderer modules load
    (window as unknown as { electronAPI?: unknown }).electronAPI = {
      dbRead,
      dbSubscribeUpdated,
    };

    vi.resetModules();
    const freshMod = await import('./dbSnapshot');
    try {
      expect(dbSubscribeUpdated).toHaveBeenCalledTimes(1);

      const first = await freshMod.readRawDbSnapshot();
      expect(first).toEqual({ settings: { focus: { sounds: { enabled: true, volume: 80 } } } });

      // Cached until db:updated arrives; repeated reads reuse same subscription
      await expect(freshMod.readRawDbSnapshot()).resolves.toBe(first);
      expect(dbRead).toHaveBeenCalledTimes(1);
      expect(dbSubscribeUpdated).toHaveBeenCalledTimes(1);

      // Emit Electron db:updated IPC -> cache invalidates without needing DOM DB_UPDATED_EVENT
      listeners.forEach((cb) => cb({ key: 'settings', value: { focus: { sounds: { enabled: false } } } }));

      const second = await freshMod.readRawDbSnapshot();
      expect(second).toEqual({ settings: { focus: { sounds: { enabled: false, volume: 0 } } } });
      expect(dbRead).toHaveBeenCalledTimes(2);

      // Explicit re-sync detaches the previous subscription when window.electronAPI swaps
      const nextListeners = new Set<(payload: { key: string; value: unknown }) => void>();
      const nextSubscribe = vi.fn((cb: (payload: { key: string; value: unknown }) => void) => {
        nextListeners.add(cb);
        return () => nextListeners.delete(cb);
      });
      const nextDbRead = vi.fn<() => Promise<Record<string, unknown>>>()
        .mockResolvedValueOnce({ settings: { focus: { sounds: { enabled: true, volume: 25 } } } });

      (window as unknown as { electronAPI?: unknown }).electronAPI = {
        dbRead: nextDbRead,
        dbSubscribeUpdated: nextSubscribe,
      };

      freshMod.ensureRawDbSnapshotIpcSubscription();
      freshMod.ensureRawDbSnapshotIpcSubscription();
      expect(unsubscribeMock).toHaveBeenCalledTimes(1);
      expect(nextSubscribe).toHaveBeenCalledTimes(1);

      nextListeners.forEach((cb) => cb({ key: 'settings', value: {} }));
      await expect(freshMod.readRawDbSnapshot()).resolves.toEqual({
        settings: { focus: { sounds: { enabled: true, volume: 25 } } },
      });
      expect(nextDbRead).toHaveBeenCalledTimes(1);
    } finally {
      freshMod.resetRawDbSnapshotForTests();
    }
  });

  it('CORE-6: ensureRawDbSnapshotIpcSubscription binds idempotently on static module import too', async () => {
    const listeners = new Set<(payload: { key: string; value: unknown }) => void>();
    const dbSubscribeUpdated = vi.fn((cb: (payload: { key: string; value: unknown }) => void) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    });
    const dbRead = vi.fn<() => Promise<Record<string, unknown>>>()
      .mockResolvedValueOnce({ tasks: [{ id: 't1' }] })
      .mockResolvedValueOnce({ tasks: [{ id: 't2' }] });

    (window as unknown as { electronAPI?: unknown }).electronAPI = {
      dbRead,
      dbSubscribeUpdated,
    };

    ensureRawDbSnapshotIpcSubscription();
    ensureRawDbSnapshotIpcSubscription();
    expect(dbSubscribeUpdated).toHaveBeenCalledTimes(1);

    expect(await readRawDbSnapshot()).toEqual({ tasks: [{ id: 't1' }] });
    listeners.forEach((cb) => cb({ key: 'tasks', value: [{ id: 't2' }] }));
    expect(await readRawDbSnapshot()).toEqual({ tasks: [{ id: 't2' }] });
    expect(dbRead).toHaveBeenCalledTimes(2);
  });

  it('ignores an orphaned __lmRawDbSnapshotError when __lmRawDbSnapshotPromise was already cleared and recovers via dbRead', async () => {
    const win = window as Window & { __lmRawDbSnapshotError?: unknown };
    win.__lmRawDbSnapshotError = new Error('orphaned stale boot error');
    delete window.__lmRawDbSnapshotPromise;

    const dbRead = vi.fn<() => Promise<Record<string, unknown>>>()
      .mockResolvedValueOnce({ tasks: [{ id: 'fresh-after-orphan' }] });
    (window as unknown as { electronAPI?: unknown }).electronAPI = { dbRead };

    await expect(readRawDbSnapshot()).resolves.toEqual({
      tasks: [{ id: 'fresh-after-orphan' }],
    });
    expect(win.__lmRawDbSnapshotError).toBeUndefined();
    expect(dbRead).toHaveBeenCalledTimes(1);
  });

  it('does not cache undefined or non-object snapshots returned by dbRead so immediate retries recover', async () => {
    const dbRead = vi.fn<() => Promise<unknown>>()
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ tasks: [{ id: 'recovered-immediately' }] });
    (window as unknown as { electronAPI?: unknown }).electronAPI = { dbRead };

    await expect(readRawDbSnapshot()).resolves.toBeUndefined();
    await expect(readRawDbSnapshot()).resolves.toBeNull();
    await expect(readRawDbSnapshot()).resolves.toEqual({
      tasks: [{ id: 'recovered-immediately' }],
    });
    expect(dbRead).toHaveBeenCalledTimes(3);
  });
});
