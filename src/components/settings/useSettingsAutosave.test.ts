import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as settingsCommands from '../../commands/settings';
import { resetExternalAgentLeaseStateForTests } from '../../services/externalAgentLeaseState';
import { DEFAULT_SETTINGS, mergeSettingsWithBase, normalizeSettings } from '../../shared/settings';
import type { AppSettings, AppSettingsPatch } from '../../types';
import { useSettingsAutosave } from './useSettingsAutosave';

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('useSettingsAutosave', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
    resetExternalAgentLeaseStateForTests();
  });

  it('keeps overlapping flushPendingSaves callers waiting across chained write queues and propagates failure', async () => {
    const initialSettings: AppSettings = structuredClone(DEFAULT_SETTINGS);
    const firstWrite = createDeferred<ReturnType<typeof normalizeSettings>>();
    const secondWrite = createDeferred<ReturnType<typeof normalizeSettings>>();
    let callCount = 0;

    const saveSpy = vi.spyOn(settingsCommands, 'saveSettings').mockImplementation((patch: AppSettingsPatch) => {
      callCount += 1;
      if (callCount === 1) {
        return firstWrite.promise;
      }
      if (callCount === 2) {
        return secondWrite.promise;
      }
      return Promise.resolve(normalizeSettings(mergeSettingsWithBase(initialSettings, patch)));
    });

    const onError = vi.fn();
    const { result } = renderHook(() => useSettingsAutosave({ onError }));

    act(() => {
      result.current.hydrateSettings(initialSettings);
      result.current.commitSettings({ general: { username: 'A' } }, { immediate: true });
    });
    expect(saveSpy).toHaveBeenCalledTimes(1);

    let secondFlushSettled = false;
    let firstFlushPromise!: Promise<boolean>;
    let secondFlushPromise!: Promise<boolean>;

    act(() => {
      firstFlushPromise = result.current.flushPendingSaves();
      secondFlushPromise = result.current.flushPendingSaves().then((ok) => {
        secondFlushSettled = true;
        return ok;
      });
    });

    // Enqueue a second write right after firstWrite settles (before flush continuations drain)
    void firstWrite.promise.then(() => {
      result.current.commitSettings({ general: { username: 'B' } }, { immediate: true });
    });

    await act(async () => {
      firstWrite.resolve(
        normalizeSettings(mergeSettingsWithBase(initialSettings, { general: { username: 'A' } })),
      );
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(saveSpy).toHaveBeenCalledTimes(2);
    // secondFlushPromise MUST still be awaiting the chained second write, not resolved early
    expect(secondFlushSettled).toBe(false);

    await act(async () => {
      secondWrite.reject(new Error('disk full'));
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    await expect(firstFlushPromise).resolves.toBe(false);
    await expect(secondFlushPromise).resolves.toBe(false);
    expect(secondFlushSettled).toBe(true);
    expect(result.current.saveStatus).toBe('error');
    expect(result.current.settings?.general.username).toBe('A');
  });

  it('optimistically clears general.avatar on empty string and atomically replaces general.greetings', () => {
    const initialSettings: AppSettings = mergeSettingsWithBase(DEFAULT_SETTINGS, {
      general: {
        avatar: 'data:image/png;base64,custom-avatar',
        greetings: { morning: '自定义早安', evening: '自定义晚安' },
      },
    });
    vi.spyOn(settingsCommands, 'saveSettings').mockImplementation(
      () => new Promise(() => undefined),
    );

    const { result } = renderHook(() => useSettingsAutosave());

    act(() => {
      result.current.hydrateSettings(initialSettings);
    });
    expect(result.current.settings?.general.avatar).toBe('data:image/png;base64,custom-avatar');
    expect(result.current.settings?.general.greetings).toEqual({
      morning: '自定义早安',
      evening: '自定义晚安',
    });

    act(() => {
      result.current.commitSettings({
        general: {
          avatar: '',
          greetings: {},
        },
      });
    });

    expect(result.current.settings?.general.avatar).toBeUndefined();
    expect(result.current.settings?.general.greetings).toEqual({});

    act(() => {
      result.current.cancelPendingAutosave();
    });
  });
});
