import React from 'react';
import type { AppSettings, FocusDisplaySettings } from '../../types';
import { updateUserSettings } from '../../commands/settings';
import { DB_UPDATED_EVENT } from '../../services/db';
import {
  normalizeFocusDisplaySettings,
  normalizeLegacyFocusDisplaySettings,
} from './focusDisplaySettings';

const LEGACY_FOCUS_DISPLAY_SETTINGS_KEY = 'focusDisplaySettings';

export interface UseFocusDisplaySettingsResult {
  displaySettings: FocusDisplaySettings;
  setClockMode: (mode: FocusDisplaySettings['clockMode']) => void;
  setClockHourCycle: (hourCycle: FocusDisplaySettings['clockHourCycle']) => void;
  setShowClockSeconds: (showSeconds: boolean) => void;
  setFontFamily: (fontFamily: string) => void;
  setTimeSize: (timeSize: FocusDisplaySettings['timeSize']) => void;
}

const readDisplaySettingsFromAppSettings = (
  appSettings: AppSettings | null | undefined,
): FocusDisplaySettings => normalizeFocusDisplaySettings(appSettings?.focus?.display);

const isSameDisplaySettings = (
  left: FocusDisplaySettings,
  right: FocusDisplaySettings,
): boolean =>
  left.clockMode === right.clockMode &&
  left.clockHourCycle === right.clockHourCycle &&
  left.showClockSeconds === right.showClockSeconds &&
  left.fontFamily === right.fontFamily &&
  left.timeSize === right.timeSize;

export const useFocusDisplaySettings = (
  appSettings: AppSettings | null | undefined,
): UseFocusDisplaySettingsResult => {
  const [displaySettings, setDisplaySettingsState] = React.useState<FocusDisplaySettings>(
    () => readDisplaySettingsFromAppSettings(appSettings),
  );
  const displaySettingsRef = React.useRef(displaySettings);
  const confirmedSettingsRef = React.useRef(displaySettings);
  const appSettingsDisplayRef = React.useRef(displaySettings);
  const migrationAttemptedRef = React.useRef(false);
  const updateSequenceRef = React.useRef(0);
  const pendingUpdateRef = React.useRef<{
    sequence: number;
    optimisticSettings: FocusDisplaySettings;
  } | null>(null);

  const setDisplaySettings = React.useCallback((nextSettings: FocusDisplaySettings) => {
    if (isSameDisplaySettings(displaySettingsRef.current, nextSettings)) {
      return;
    }
    displaySettingsRef.current = nextSettings;
    setDisplaySettingsState(nextSettings);
  }, []);

  const persistDisplaySettings = React.useCallback((nextSettings: FocusDisplaySettings) => {
    const normalizedSettings = normalizeFocusDisplaySettings(nextSettings);
    const sequence = updateSequenceRef.current + 1;
    updateSequenceRef.current = sequence;
    pendingUpdateRef.current = {
      sequence,
      optimisticSettings: normalizedSettings,
    };

    setDisplaySettings(normalizedSettings);

    return updateUserSettings({
      focus: {
        display: normalizedSettings,
      },
    }).then((result) => {
      if (sequence === updateSequenceRef.current && pendingUpdateRef.current?.sequence === sequence) {
        pendingUpdateRef.current = null;
        const savedSettings = readDisplaySettingsFromAppSettings(result.settings);
        confirmedSettingsRef.current = savedSettings;
        appSettingsDisplayRef.current = savedSettings;
        setDisplaySettings(savedSettings);
      }
      return result;
    }).catch((error) => {
      console.error('Failed to save focus display settings', error);
      if (sequence === updateSequenceRef.current && pendingUpdateRef.current?.sequence === sequence) {
        pendingUpdateRef.current = null;
        setDisplaySettings(confirmedSettingsRef.current);
      }
      throw error;
    });
  }, [setDisplaySettings]);

  const patchDisplaySettings = React.useCallback((patch: Partial<FocusDisplaySettings>) => {
    const nextSettings = normalizeFocusDisplaySettings({
      ...displaySettingsRef.current,
      ...patch,
    });
    void persistDisplaySettings(nextSettings).catch(() => undefined);
  }, [persistDisplaySettings]);

  React.useEffect(() => {
    if (pendingUpdateRef.current) return;
    const nextAppDisplaySettings = readDisplaySettingsFromAppSettings(appSettings);
    if (isSameDisplaySettings(appSettingsDisplayRef.current, nextAppDisplaySettings)) {
      return;
    }
    confirmedSettingsRef.current = nextAppDisplaySettings;
    appSettingsDisplayRef.current = nextAppDisplaySettings;
    setDisplaySettings(nextAppDisplaySettings);
  }, [appSettings, setDisplaySettings]);

  React.useEffect(() => {
    if (migrationAttemptedRef.current) return;
    migrationAttemptedRef.current = true;

    let legacyValue: string | null = null;
    try {
      legacyValue = localStorage.getItem(LEGACY_FOCUS_DISPLAY_SETTINGS_KEY);
    } catch {
      return;
    }
    if (!legacyValue) return;

    let parsedLegacyValue: unknown;
    try {
      parsedLegacyValue = JSON.parse(legacyValue);
    } catch (error) {
      console.error('Failed to parse legacy focus display settings', error);
      return;
    }
    if (!parsedLegacyValue || typeof parsedLegacyValue !== 'object' || Array.isArray(parsedLegacyValue)) {
      console.error('Invalid legacy focus display settings payload');
      return;
    }

    const migratedSettings = normalizeLegacyFocusDisplaySettings(parsedLegacyValue);
    void persistDisplaySettings(migratedSettings)
      .then(() => {
        try {
          localStorage.removeItem(LEGACY_FOCUS_DISPLAY_SETTINGS_KEY);
        } catch {
          // 忽略存储受限环境异常
        }
      })
      .catch(() => undefined);
  }, [persistDisplaySettings]);

  React.useEffect(() => {
    const handleDbUpdated = (event: Event) => {
      const detail = (event as CustomEvent).detail as {
        key?: string;
        value?: unknown;
      } | undefined;

      if (detail?.key !== 'settings') return;
      const isResetPayload = detail.value === undefined || detail.value === null;
      if (
        !isResetPayload
        && (typeof detail.value !== 'object' || Array.isArray(detail.value))
      ) {
        return;
      }
      const nextAppDisplaySettings = readDisplaySettingsFromAppSettings(
        isResetPayload ? undefined : (detail.value as AppSettings),
      );
      if (isResetPayload) {
        pendingUpdateRef.current = null;
        updateSequenceRef.current += 1;
        confirmedSettingsRef.current = nextAppDisplaySettings;
        appSettingsDisplayRef.current = nextAppDisplaySettings;
        setDisplaySettings(nextAppDisplaySettings);
        return;
      }
      const pending = pendingUpdateRef.current;
      if (pending) {
        if (isSameDisplaySettings(nextAppDisplaySettings, pending.optimisticSettings)) {
          pendingUpdateRef.current = null;
          updateSequenceRef.current += 1;
          confirmedSettingsRef.current = nextAppDisplaySettings;
          appSettingsDisplayRef.current = nextAppDisplaySettings;
          setDisplaySettings(nextAppDisplaySettings);
        }
        return;
      }
      updateSequenceRef.current += 1;
      confirmedSettingsRef.current = nextAppDisplaySettings;
      appSettingsDisplayRef.current = nextAppDisplaySettings;
      setDisplaySettings(nextAppDisplaySettings);
    };

    window.addEventListener(DB_UPDATED_EVENT, handleDbUpdated);
    return () => window.removeEventListener(DB_UPDATED_EVENT, handleDbUpdated);
  }, [setDisplaySettings]);

  return {
    displaySettings,
    setClockMode: React.useCallback((mode) => {
      patchDisplaySettings({ clockMode: mode });
    }, [patchDisplaySettings]),
    setClockHourCycle: React.useCallback((hourCycle) => {
      patchDisplaySettings({ clockHourCycle: hourCycle });
    }, [patchDisplaySettings]),
    setShowClockSeconds: React.useCallback((showSeconds) => {
      patchDisplaySettings({ showClockSeconds: showSeconds });
    }, [patchDisplaySettings]),
    setFontFamily: React.useCallback((fontFamily) => {
      patchDisplaySettings({ fontFamily });
    }, [patchDisplaySettings]),
    setTimeSize: React.useCallback((timeSize) => {
      patchDisplaySettings({ timeSize });
    }, [patchDisplaySettings]),
  };
};
