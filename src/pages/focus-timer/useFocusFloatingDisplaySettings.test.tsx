import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FocusFloatingDisplaySettings } from '../../types';
import {
  DEFAULT_FOCUS_FLOATING_DISPLAY_SETTINGS,
  getFocusFloatingLayoutSize,
  normalizeFocusFloatingDisplaySettings,
} from '../../focus-floating/focusFloatingDisplaySettings';
import { useFocusFloatingDisplaySettings } from './useFocusFloatingDisplaySettings';

describe('useFocusFloatingDisplaySettings', () => {
  let displayListener: ((settings: FocusFloatingDisplaySettings) => void) | null = null;
  let currentSettings: FocusFloatingDisplaySettings;
  let unsubscribe: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    currentSettings = { ...DEFAULT_FOCUS_FLOATING_DISPLAY_SETTINGS };
    displayListener = null;
    unsubscribe = vi.fn();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    delete (window as typeof window & { electronAPI?: Partial<Window['electronAPI']> }).electronAPI;
  });

  it('falls back to default settings when the floating display IPC is unavailable', () => {
    delete (window as typeof window & { electronAPI?: Partial<Window['electronAPI']> }).electronAPI;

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
    (window as typeof window & { electronAPI?: Partial<Window['electronAPI']> }).electronAPI = {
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
    (window as typeof window & { electronAPI?: Partial<Window['electronAPI']> }).electronAPI = {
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
});
