import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FocusDisplaySettings } from '../../types';
import { mergeSettings } from '../../shared/settings';
import { DB_UPDATED_EVENT } from '../../services/db';
import { useFocusDisplaySettings } from './useFocusDisplaySettings';

const { updateUserSettingsMock } = vi.hoisted(() => ({
  updateUserSettingsMock: vi.fn(),
}));

vi.mock('../../commands/settings', () => ({
  updateUserSettings: updateUserSettingsMock,
}));

const customDisplaySettings: FocusDisplaySettings = {
  clockMode: 'both',
  clockHourCycle: '12h',
  showClockSeconds: true,
  fontFamily: "'Georgia', 'Times New Roman', serif",
  timeSize: 'large',
};

describe('useFocusDisplaySettings', () => {
  beforeEach(() => {
    localStorage.clear();
    updateUserSettingsMock.mockImplementation(async (settingsPatch) => ({
      settings: mergeSettings(settingsPatch),
    }));
  });

  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it('reads display settings from app settings with normalized defaults', () => {
    const appSettings = mergeSettings({});
    const { result } = renderHook(() => useFocusDisplaySettings(appSettings));

    expect(result.current.displaySettings).toEqual({
      clockMode: 'timer',
      clockHourCycle: '24h',
      showClockSeconds: false,
      fontFamily: "'JetBrains Mono', 'Roboto Mono', monospace",
      timeSize: 'normal',
    });
  });

  it('persists display setting updates through user settings', async () => {
    const appSettings = mergeSettings({});
    const { result } = renderHook(() => useFocusDisplaySettings(appSettings));

    act(() => {
      result.current.setClockMode('both');
    });

    expect(result.current.displaySettings.clockMode).toBe('both');

    await waitFor(() => {
      expect(updateUserSettingsMock).toHaveBeenCalledWith({
        focus: {
          display: expect.objectContaining({
            clockMode: 'both',
            clockHourCycle: '24h',
            showClockSeconds: false,
            fontFamily: "'JetBrains Mono', 'Roboto Mono', monospace",
            timeSize: 'normal',
          }),
        },
      });
    });
  });

  it('migrates legacy localStorage display settings into user settings once', async () => {
    localStorage.setItem('focusDisplaySettings', JSON.stringify({
      clockMode: 'clock',
      clockFormat: 'hh:mm A',
      fontFamily: "'Inter', 'Helvetica Neue', Arial, sans-serif",
    }));

    const appSettings = mergeSettings({});
    const { result } = renderHook(() => useFocusDisplaySettings(appSettings));

    await waitFor(() => {
      expect(updateUserSettingsMock).toHaveBeenCalledWith({
        focus: {
          display: expect.objectContaining({
            clockMode: 'clock',
            clockHourCycle: '12h',
            showClockSeconds: false,
            fontFamily: "'Inter', 'Helvetica Neue', Arial, sans-serif",
            timeSize: 'normal',
          }),
        },
      });
    });

    expect(result.current.displaySettings.clockMode).toBe('clock');
    expect(localStorage.getItem('focusDisplaySettings')).toBeNull();
  });

  it('updates local display settings from DB_UPDATED_EVENT settings payload', () => {
    const appSettings = mergeSettings({});
    const { result } = renderHook(() => useFocusDisplaySettings(appSettings));

    act(() => {
      window.dispatchEvent(new CustomEvent(DB_UPDATED_EVENT, {
        detail: {
          key: 'settings',
          value: mergeSettings({ focus: { display: customDisplaySettings } }),
        },
      }));
    });

    expect(result.current.displaySettings).toEqual(customDisplaySettings);
  });

  it('resets display settings to defaults on DB_UPDATED_EVENT settings undefined or null and ignores late pending save', async () => {
    const defaultDisplaySettings: FocusDisplaySettings = {
      clockMode: 'timer',
      clockHourCycle: '24h',
      showClockSeconds: false,
      fontFamily: "'JetBrains Mono', 'Roboto Mono', monospace",
      timeSize: 'normal',
    };
    let resolvePending!: (value: { settings: ReturnType<typeof mergeSettings> }) => void;
    updateUserSettingsMock.mockImplementationOnce(
      () => new Promise((resolve) => {
        resolvePending = resolve;
      }),
    );

    const appSettings = mergeSettings({ focus: { display: customDisplaySettings } });
    const { result } = renderHook(() => useFocusDisplaySettings(appSettings));

    expect(result.current.displaySettings).toEqual(customDisplaySettings);

    act(() => {
      result.current.setClockMode('clock');
    });
    expect(result.current.displaySettings.clockMode).toBe('clock');

    act(() => {
      window.dispatchEvent(new CustomEvent(DB_UPDATED_EVENT, {
        detail: {
          key: 'settings',
          value: undefined,
        },
      }));
    });
    expect(result.current.displaySettings).toEqual(defaultDisplaySettings);

    await act(async () => {
      resolvePending({
        settings: mergeSettings({ focus: { display: { ...customDisplaySettings, clockMode: 'clock' } } }),
      });
      await Promise.resolve();
    });
    expect(result.current.displaySettings).toEqual(defaultDisplaySettings);

    act(() => {
      window.dispatchEvent(new CustomEvent(DB_UPDATED_EVENT, {
        detail: {
          key: 'settings',
          value: mergeSettings({ focus: { display: customDisplaySettings } }),
        },
      }));
    });
    expect(result.current.displaySettings).toEqual(customDisplaySettings);

    act(() => {
      window.dispatchEvent(new CustomEvent(DB_UPDATED_EVENT, {
        detail: {
          key: 'settings',
          value: null,
        },
      }));
    });
    expect(result.current.displaySettings).toEqual(defaultDisplaySettings);
  });

  it('ignores non-null invalid primitive or array settings payloads', () => {
    const appSettings = mergeSettings({ focus: { display: customDisplaySettings } });
    const { result } = renderHook(() => useFocusDisplaySettings(appSettings));

    act(() => {
      window.dispatchEvent(new CustomEvent(DB_UPDATED_EVENT, {
        detail: {
          key: 'settings',
          value: 'invalid',
        },
      }));
      window.dispatchEvent(new CustomEvent(DB_UPDATED_EVENT, {
        detail: {
          key: 'settings',
          value: [],
        },
      }));
    });

    expect(result.current.displaySettings).toEqual(customDisplaySettings);
  });
});
