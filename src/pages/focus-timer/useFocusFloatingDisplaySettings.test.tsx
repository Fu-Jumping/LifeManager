import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FocusFloatingDisplaySettings } from '../../types';
import {
  DEFAULT_FOCUS_FLOATING_DISPLAY_SETTINGS,
  getFocusFloatingLayoutSize,
  mergeFocusFloatingDisplaySettings,
  normalizeFocusFloatingDisplaySettings,
} from '../../focus-floating/focusFloatingDisplaySettings';
import { useFocusFloatingDisplaySettings } from './useFocusFloatingDisplaySettings';

const createDeferred = <T,>() => {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((promiseResolve, promiseReject) => {
    resolve = promiseResolve;
    reject = promiseReject;
  });
  return { promise, resolve, reject };
};

describe('useFocusFloatingDisplaySettings', () => {
  let displayListener: ((settings: FocusFloatingDisplaySettings) => void) | null = null;
  let currentSettings: FocusFloatingDisplaySettings;
  let unsubscribe: ReturnType<typeof vi.fn<() => void>>;

  beforeEach(() => {
    currentSettings = { ...DEFAULT_FOCUS_FLOATING_DISPLAY_SETTINGS };
    displayListener = null;
    unsubscribe = vi.fn<() => void>();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    delete (window as unknown as { electronAPI?: unknown }).electronAPI;
  });

  it('falls back to default settings when the floating display IPC is unavailable', () => {
    delete (window as unknown as { electronAPI?: unknown }).electronAPI;

    const { result } = renderHook(() => useFocusFloatingDisplaySettings());

    expect(result.current.displaySettings).toEqual(DEFAULT_FOCUS_FLOATING_DISPLAY_SETTINGS);

    act(() => {
      result.current.setLayoutPreset('bar');
      result.current.setShowTargetName(false);
      result.current.setWidth(300);
      result.current.setHeight(160);
    });

    expect(result.current.displaySettings).toEqual(DEFAULT_FOCUS_FLOATING_DISPLAY_SETTINGS);
  });

  it('loads device-local floating display settings and subscribes to updates', async () => {
    currentSettings = normalizeFocusFloatingDisplaySettings({
      layoutPreset: 'compact',
      showTargetName: false,
    });
    (window as unknown as { electronAPI?: Partial<Window['electronAPI']> }).electronAPI = {
      focusFloatingGetDisplaySettings: vi.fn(async () => currentSettings),
      focusFloatingSubscribeDisplaySettings: vi.fn((callback) => {
        displayListener = callback;
        return unsubscribe;
      }),
    };

    const { result, unmount } = renderHook(() => useFocusFloatingDisplaySettings());

    await waitFor(() => {
      expect(result.current.displaySettings).toEqual({
        layoutPreset: 'compact',
        showTargetName: false,
        width: 220,
        height: 96,
      });
    });

    act(() => {
      displayListener?.(normalizeFocusFloatingDisplaySettings({
        layoutPreset: 'bar',
        showTargetName: true,
      }));
    });

    expect(result.current.displaySettings).toEqual({
      layoutPreset: 'bar',
      showTargetName: true,
      width: 320,
      height: 72,
    });

    unmount();

    expect(unsubscribe).toHaveBeenCalledTimes(1);
  });

  it('persists layout preset and target visibility updates through floating display IPC', async () => {
    (window as unknown as { electronAPI?: Partial<Window['electronAPI']> }).electronAPI = {
      focusFloatingGetDisplaySettings: vi.fn(async () => currentSettings),
      focusFloatingUpdateDisplaySettings: vi.fn(async (patch) => {
        currentSettings = normalizeFocusFloatingDisplaySettings({
          ...currentSettings,
          ...patch,
        });
        return currentSettings;
      }),
      focusFloatingSubscribeDisplaySettings: vi.fn((callback) => {
        displayListener = callback;
        return unsubscribe;
      }),
    };

    const { result } = renderHook(() => useFocusFloatingDisplaySettings());

    await waitFor(() => {
      expect(result.current.displaySettings).toEqual(DEFAULT_FOCUS_FLOATING_DISPLAY_SETTINGS);
    });

    act(() => {
      result.current.setLayoutPreset('bar');
    });

    expect(result.current.displaySettings.layoutPreset).toBe('bar');

    await waitFor(() => {
      expect(window.electronAPI?.focusFloatingUpdateDisplaySettings).toHaveBeenCalledWith({
        layoutPreset: 'bar',
        ...getFocusFloatingLayoutSize('bar'),
      });
    });

    act(() => {
      result.current.setShowTargetName(false);
    });

    expect(result.current.displaySettings.showTargetName).toBe(false);

    await waitFor(() => {
      expect(window.electronAPI?.focusFloatingUpdateDisplaySettings).toHaveBeenCalledWith({
        showTargetName: false,
      });
    });

    act(() => {
      result.current.setWidth(300);
    });

    expect(result.current.displaySettings.width).toBe(300);

    await waitFor(() => {
      expect(window.electronAPI?.focusFloatingUpdateDisplaySettings).toHaveBeenCalledWith({
        width: 300,
      });
    });

    act(() => {
      result.current.setHeight(160);
    });

    expect(result.current.displaySettings.height).toBe(160);

    await waitFor(() => {
      expect(window.electronAPI?.focusFloatingUpdateDisplaySettings).toHaveBeenCalledWith({
        height: 160,
      });
    });
  });

  it('ignores stale floating display update responses', async () => {
    const firstUpdate = createDeferred<FocusFloatingDisplaySettings>();
    const secondUpdate = createDeferred<FocusFloatingDisplaySettings>();
    const firstResponse = normalizeFocusFloatingDisplaySettings({
      ...DEFAULT_FOCUS_FLOATING_DISPLAY_SETTINGS,
      width: 420,
    });
    const secondResponse = normalizeFocusFloatingDisplaySettings({
      ...DEFAULT_FOCUS_FLOATING_DISPLAY_SETTINGS,
      width: 220,
    });
    (window as unknown as { electronAPI?: Partial<Window['electronAPI']> }).electronAPI = {
      focusFloatingGetDisplaySettings: vi.fn(async () => currentSettings),
      focusFloatingUpdateDisplaySettings: vi.fn((patch) => {
        const next = mergeFocusFloatingDisplaySettings(currentSettings, patch);
        currentSettings = next;
        if ((window.electronAPI?.focusFloatingUpdateDisplaySettings as ReturnType<typeof vi.fn>).mock.calls.length === 1) {
          return firstUpdate.promise;
        }
        return secondUpdate.promise;
      }),
      focusFloatingSubscribeDisplaySettings: vi.fn((callback) => {
        displayListener = callback;
        return unsubscribe;
      }),
    };

    const { result } = renderHook(() => useFocusFloatingDisplaySettings());

    await waitFor(() => {
      expect(result.current.displaySettings).toEqual(DEFAULT_FOCUS_FLOATING_DISPLAY_SETTINGS);
    });

    act(() => {
      result.current.setWidth(420);
    });
    expect(result.current.displaySettings.width).toBe(420);

    act(() => {
      result.current.setWidth(220);
    });
    expect(result.current.displaySettings.width).toBe(220);

    await act(async () => {
      secondUpdate.resolve(secondResponse);
      await secondUpdate.promise;
      await Promise.resolve();
    });

    expect(result.current.displaySettings.width).toBe(220);

    await act(async () => {
      firstUpdate.resolve(firstResponse);
      await firstUpdate.promise;
      await Promise.resolve();
    });

    expect(result.current.displaySettings.width).toBe(220);
  });

  it('does not let a delayed initial load overwrite a newer local shrink intent', async () => {
    const initialLoad = createDeferred<FocusFloatingDisplaySettings>();
    const shrinkResponse = normalizeFocusFloatingDisplaySettings({
      ...DEFAULT_FOCUS_FLOATING_DISPLAY_SETTINGS,
      width: 220,
      height: 72,
    });
    (window as unknown as { electronAPI?: Partial<Window['electronAPI']> }).electronAPI = {
      focusFloatingGetDisplaySettings: vi.fn(() => initialLoad.promise),
      focusFloatingUpdateDisplaySettings: vi.fn(async (patch) => {
        currentSettings = mergeFocusFloatingDisplaySettings(currentSettings, patch);
        return currentSettings;
      }),
      focusFloatingSubscribeDisplaySettings: vi.fn((callback) => {
        displayListener = callback;
        return unsubscribe;
      }),
    };

    const { result } = renderHook(() => useFocusFloatingDisplaySettings());

    expect(result.current.displaySettings).toEqual(DEFAULT_FOCUS_FLOATING_DISPLAY_SETTINGS);

    act(() => {
      result.current.setSize(220, 72);
    });

    expect(result.current.displaySettings).toEqual(shrinkResponse);

    await act(async () => {
      initialLoad.resolve(normalizeFocusFloatingDisplaySettings({
        ...DEFAULT_FOCUS_FLOATING_DISPLAY_SETTINGS,
        width: 420,
        height: 220,
      }));
      await initialLoad.promise;
      await Promise.resolve();
    });

    expect(result.current.displaySettings).toEqual(shrinkResponse);
    expect(window.electronAPI?.focusFloatingUpdateDisplaySettings).toHaveBeenCalledWith({
      width: 220,
      height: 72,
    });
  });

  it('ignores stale floating display broadcasts while a newer local size update is pending', async () => {
    const firstUpdate = createDeferred<FocusFloatingDisplaySettings>();
    const secondUpdate = createDeferred<FocusFloatingDisplaySettings>();
    const firstResponse = normalizeFocusFloatingDisplaySettings({
      ...DEFAULT_FOCUS_FLOATING_DISPLAY_SETTINGS,
      width: 420,
    });
    const secondResponse = normalizeFocusFloatingDisplaySettings({
      ...DEFAULT_FOCUS_FLOATING_DISPLAY_SETTINGS,
      width: 220,
    });
    (window as unknown as { electronAPI?: Partial<Window['electronAPI']> }).electronAPI = {
      focusFloatingGetDisplaySettings: vi.fn(async () => currentSettings),
      focusFloatingUpdateDisplaySettings: vi.fn((patch) => {
        currentSettings = mergeFocusFloatingDisplaySettings(currentSettings, patch);
        if ((window.electronAPI?.focusFloatingUpdateDisplaySettings as ReturnType<typeof vi.fn>).mock.calls.length === 1) {
          return firstUpdate.promise;
        }
        return secondUpdate.promise;
      }),
      focusFloatingSubscribeDisplaySettings: vi.fn((callback) => {
        displayListener = callback;
        return unsubscribe;
      }),
    };

    const { result } = renderHook(() => useFocusFloatingDisplaySettings());

    await waitFor(() => {
      expect(result.current.displaySettings).toEqual(DEFAULT_FOCUS_FLOATING_DISPLAY_SETTINGS);
    });

    act(() => {
      result.current.setWidth(420);
    });
    expect(result.current.displaySettings.width).toBe(420);

    act(() => {
      result.current.setWidth(220);
    });
    expect(result.current.displaySettings.width).toBe(220);

    act(() => {
      displayListener?.(firstResponse);
    });

    expect(result.current.displaySettings.width).toBe(220);

    await act(async () => {
      secondUpdate.resolve(secondResponse);
      await secondUpdate.promise;
      await Promise.resolve();
    });

    expect(result.current.displaySettings.width).toBe(220);

    act(() => {
      displayListener?.(firstResponse);
    });

    expect(result.current.displaySettings.width).toBe(220);
  });

  it('allows width and height to move down after larger optimistic values', async () => {
    (window as unknown as { electronAPI?: Partial<Window['electronAPI']> }).electronAPI = {
      focusFloatingGetDisplaySettings: vi.fn(async () => currentSettings),
      focusFloatingUpdateDisplaySettings: vi.fn(async (patch) => {
        currentSettings = mergeFocusFloatingDisplaySettings(currentSettings, patch);
        return currentSettings;
      }),
      focusFloatingSubscribeDisplaySettings: vi.fn((callback) => {
        displayListener = callback;
        return unsubscribe;
      }),
    };

    const { result } = renderHook(() => useFocusFloatingDisplaySettings());

    await waitFor(() => {
      expect(result.current.displaySettings).toEqual(DEFAULT_FOCUS_FLOATING_DISPLAY_SETTINGS);
    });

    await act(async () => {
      result.current.setWidth(420);
      await Promise.resolve();
    });

    await act(async () => {
      result.current.setWidth(260);
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(result.current.displaySettings.width).toBe(260);
    });
    expect(window.electronAPI?.focusFloatingUpdateDisplaySettings).toHaveBeenCalledWith({
      width: 420,
    });
    expect(window.electronAPI?.focusFloatingUpdateDisplaySettings).toHaveBeenCalledWith({
      width: 260,
    });

    await act(async () => {
      result.current.setHeight(220);
      await Promise.resolve();
    });

    await act(async () => {
      result.current.setHeight(128);
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(result.current.displaySettings.height).toBe(128);
    });
    expect(window.electronAPI?.focusFloatingUpdateDisplaySettings).toHaveBeenCalledWith({
      height: 220,
    });
    expect(window.electronAPI?.focusFloatingUpdateDisplaySettings).toHaveBeenCalledWith({
      height: 128,
    });
  });

  it('does not let a delayed initial load overwrite a newer live broadcast received first', async () => {
    const initialLoad = createDeferred<FocusFloatingDisplaySettings>();
    const liveBroadcast = normalizeFocusFloatingDisplaySettings({
      layoutPreset: 'bar',
      showTargetName: false,
      width: 320,
      height: 72,
    });
    const staleInitial = normalizeFocusFloatingDisplaySettings({
      layoutPreset: 'standard',
      showTargetName: true,
      width: 260,
      height: 128,
    });
    (window as unknown as { electronAPI?: Partial<Window['electronAPI']> }).electronAPI = {
      focusFloatingGetDisplaySettings: vi.fn(() => initialLoad.promise),
      focusFloatingSubscribeDisplaySettings: vi.fn((callback) => {
        displayListener = callback;
        return unsubscribe;
      }),
    };

    const { result } = renderHook(() => useFocusFloatingDisplaySettings());

    act(() => {
      displayListener?.(liveBroadcast);
    });
    expect(result.current.displaySettings).toEqual(liveBroadcast);

    await act(async () => {
      initialLoad.resolve(staleInitial);
      await initialLoad.promise;
      await Promise.resolve();
    });

    expect(result.current.displaySettings).toEqual(liveBroadcast);
  });
});
