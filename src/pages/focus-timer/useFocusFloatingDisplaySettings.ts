import React from 'react';
import type {
  FocusFloatingDisplaySettings,
  FocusFloatingLayoutPreset,
} from '../../types';
import {
  DEFAULT_FOCUS_FLOATING_DISPLAY_SETTINGS,
  getFocusFloatingLayoutSize,
  mergeFocusFloatingDisplaySettings,
  normalizeFocusFloatingDisplaySettings,
} from '../../focus-floating/focusFloatingDisplaySettings';

export interface UseFocusFloatingDisplaySettingsResult {
  displaySettings: FocusFloatingDisplaySettings;
  setLayoutPreset: (layoutPreset: FocusFloatingLayoutPreset) => void;
  setShowTargetName: (showTargetName: boolean) => void;
  setWidth: (width: number) => void;
  setHeight: (height: number) => void;
  setSize: (width: number, height: number) => void;
}

const isSameFloatingDisplaySettings = (
  left: FocusFloatingDisplaySettings,
  right: FocusFloatingDisplaySettings,
): boolean =>
  left.layoutPreset === right.layoutPreset &&
  left.showTargetName === right.showTargetName &&
  left.width === right.width &&
  left.height === right.height;

const getElectronAPI = () => (
  typeof window === 'undefined' ? undefined : window.electronAPI
);

export const useFocusFloatingDisplaySettings =
  (): UseFocusFloatingDisplaySettingsResult => {
    const [displaySettings, setDisplaySettingsState] =
      React.useState<FocusFloatingDisplaySettings>(
        () => ({ ...DEFAULT_FOCUS_FLOATING_DISPLAY_SETTINGS }),
      );
    const displaySettingsRef = React.useRef(displaySettings);
    const updateSequenceRef = React.useRef(0);

    const setDisplaySettings = React.useCallback((nextValue: unknown) => {
      const nextSettings = normalizeFocusFloatingDisplaySettings(nextValue);
      if (isSameFloatingDisplaySettings(displaySettingsRef.current, nextSettings)) {
        return;
      }

      displaySettingsRef.current = nextSettings;
      setDisplaySettingsState(nextSettings);
    }, []);

    const persistDisplaySettings = React.useCallback((
      patch: Partial<FocusFloatingDisplaySettings>,
    ) => {
      const api = getElectronAPI();
      if (!api?.focusFloatingUpdateDisplaySettings) {
        return;
      }

      const previousSettings = displaySettingsRef.current;
      const optimisticSettings = mergeFocusFloatingDisplaySettings(previousSettings, patch);
      const sequence = updateSequenceRef.current + 1;
      updateSequenceRef.current = sequence;
      setDisplaySettings(optimisticSettings);

      void api.focusFloatingUpdateDisplaySettings(patch)
        .then((settings) => {
          if (sequence === updateSequenceRef.current) {
            setDisplaySettings(settings);
          }
        })
        .catch((error) => {
          console.error('Failed to save focus floating display settings', error);
          if (sequence === updateSequenceRef.current) {
            setDisplaySettings(previousSettings);
          }
        });
    }, [setDisplaySettings]);

    React.useEffect(() => {
      const api = getElectronAPI();
      let cancelled = false;

      void api?.focusFloatingGetDisplaySettings?.()
        .then((settings) => {
          if (!cancelled) {
            setDisplaySettings(settings);
          }
        })
        .catch(() => undefined);

      const unsubscribe = api?.focusFloatingSubscribeDisplaySettings?.((settings) => {
        setDisplaySettings(settings);
      });

      return () => {
        cancelled = true;
        unsubscribe?.();
      };
    }, [setDisplaySettings]);

    return {
      displaySettings,
      setLayoutPreset: React.useCallback((layoutPreset) => {
        persistDisplaySettings({
          layoutPreset,
          ...getFocusFloatingLayoutSize(layoutPreset),
        });
      }, [persistDisplaySettings]),
      setShowTargetName: React.useCallback((showTargetName) => {
        persistDisplaySettings({ showTargetName });
      }, [persistDisplaySettings]),
      setWidth: React.useCallback((width) => {
        persistDisplaySettings({ width });
      }, [persistDisplaySettings]),
      setHeight: React.useCallback((height) => {
        persistDisplaySettings({ height });
      }, [persistDisplaySettings]),
      setSize: React.useCallback((width, height) => {
        persistDisplaySettings({ width, height });
      }, [persistDisplaySettings]),
    };
  };
