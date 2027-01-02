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

const STALE_BROADCAST_GUARD_MS = 3_000;

export const useFocusFloatingDisplaySettings =
  (): UseFocusFloatingDisplaySettingsResult => {
    const [displaySettings, setDisplaySettingsState] =
      React.useState<FocusFloatingDisplaySettings>(
        () => ({ ...DEFAULT_FOCUS_FLOATING_DISPLAY_SETTINGS }),
      );
    const displaySettingsRef = React.useRef(displaySettings);
    const confirmedSettingsRef = React.useRef<FocusFloatingDisplaySettings>(displaySettings);
    const updateSequenceRef = React.useRef(0);
    const pendingUpdateRef = React.useRef<{
      sequence: number;
      optimisticSettings: FocusFloatingDisplaySettings;
    } | null>(null);
    const staleBroadcastGuardsRef = React.useRef<Array<{
      settings: FocusFloatingDisplaySettings;
      expiresAt: number;
    }>>([]);

    const pruneStaleBroadcastGuards = React.useCallback(() => {
      const now = Date.now();
      staleBroadcastGuardsRef.current = staleBroadcastGuardsRef.current
        .filter((item) => item.expiresAt > now);
      return staleBroadcastGuardsRef.current;
    }, []);

    const rememberStaleBroadcastGuard = React.useCallback((
      settings: FocusFloatingDisplaySettings,
    ) => {
      const guards = pruneStaleBroadcastGuards()
        .filter((item) => !isSameFloatingDisplaySettings(item.settings, settings));
      guards.push({
        settings,
        expiresAt: Date.now() + STALE_BROADCAST_GUARD_MS,
      });
      staleBroadcastGuardsRef.current = guards.slice(-8);
    }, [pruneStaleBroadcastGuards]);

    const forgetStaleBroadcastGuard = React.useCallback((
      settings: FocusFloatingDisplaySettings,
    ) => {
      staleBroadcastGuardsRef.current = pruneStaleBroadcastGuards()
        .filter((item) => !isSameFloatingDisplaySettings(item.settings, settings));
    }, [pruneStaleBroadcastGuards]);

    const isGuardedStaleBroadcast = React.useCallback((
      settings: FocusFloatingDisplaySettings,
    ) => pruneStaleBroadcastGuards()
      .some((item) => isSameFloatingDisplaySettings(item.settings, settings)),
    [pruneStaleBroadcastGuards]);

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

      const optimisticSettings = mergeFocusFloatingDisplaySettings(displaySettingsRef.current, patch);
      const pendingUpdate = pendingUpdateRef.current;
      if (
        pendingUpdate &&
        !isSameFloatingDisplaySettings(pendingUpdate.optimisticSettings, optimisticSettings)
      ) {
        rememberStaleBroadcastGuard(pendingUpdate.optimisticSettings);
      }
      forgetStaleBroadcastGuard(optimisticSettings);

      const sequence = updateSequenceRef.current + 1;
      updateSequenceRef.current = sequence;
      pendingUpdateRef.current = {
        sequence,
        optimisticSettings,
      };
      setDisplaySettings(optimisticSettings);

      void api.focusFloatingUpdateDisplaySettings(patch)
        .then((settings) => {
          if (sequence === updateSequenceRef.current && pendingUpdateRef.current?.sequence === sequence) {
            pendingUpdateRef.current = null;
            const normalized = normalizeFocusFloatingDisplaySettings(settings);
            confirmedSettingsRef.current = normalized;
            forgetStaleBroadcastGuard(normalized);
            setDisplaySettings(normalized);
          }
        })
        .catch((error) => {
          console.error('Failed to save focus floating display settings', error);
          if (sequence === updateSequenceRef.current && pendingUpdateRef.current?.sequence === sequence) {
            pendingUpdateRef.current = null;
            setDisplaySettings(confirmedSettingsRef.current);
          }
        });
    }, [forgetStaleBroadcastGuard, rememberStaleBroadcastGuard, setDisplaySettings]);

    React.useEffect(() => {
      const api = getElectronAPI();
      let cancelled = false;
      let receivedLive = false;
      const initialLoadSequence = updateSequenceRef.current;

      const unsubscribe = api?.focusFloatingSubscribeDisplaySettings?.((settings) => {
        const nextSettings = normalizeFocusFloatingDisplaySettings(settings);
        const pendingUpdate = pendingUpdateRef.current;

        if (pendingUpdate) {
          if (isSameFloatingDisplaySettings(nextSettings, pendingUpdate.optimisticSettings)) {
            receivedLive = true;
            pendingUpdateRef.current = null;
            updateSequenceRef.current += 1;
            confirmedSettingsRef.current = nextSettings;
            forgetStaleBroadcastGuard(nextSettings);
            setDisplaySettings(nextSettings);
          }
          return;
        }

        if (isGuardedStaleBroadcast(nextSettings)) {
          return;
        }

        receivedLive = true;
        updateSequenceRef.current += 1;
        confirmedSettingsRef.current = nextSettings;
        setDisplaySettings(nextSettings);
      });

      void api?.focusFloatingGetDisplaySettings?.()
        .then((settings) => {
          if (!cancelled && !receivedLive && updateSequenceRef.current === initialLoadSequence) {
            const normalized = normalizeFocusFloatingDisplaySettings(settings);
            confirmedSettingsRef.current = normalized;
            setDisplaySettings(normalized);
          }
        })
        .catch(() => undefined);

      return () => {
        cancelled = true;
        unsubscribe?.();
      };
    }, [forgetStaleBroadcastGuard, isGuardedStaleBroadcast, setDisplaySettings]);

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
