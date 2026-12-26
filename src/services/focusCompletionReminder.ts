import type { AppSettings } from '../types';
import type { FocusSessionSnapshot } from '../shared/focusSessionTypes';
import { readSettingsSnapshot } from './settingsSnapshot';
import { showGlobalToast, type GlobalToastPayload } from './globalToast';
import { resolveAppAssetUrl } from '../utils/urlUtils';
import { clampAudioVolume } from '../utils/audioVolume';

interface FocusCompletionReminderDeps {
  readSettings?: () => Promise<AppSettings>;
  createAudio?: (src: string) => Pick<HTMLAudioElement, 'volume' | 'play'>;
  showToast?: (payload: GlobalToastPayload) => void;
}

const playReminderSfx = async (
  fileName: 'end' | 'break',
  readSettings: () => Promise<AppSettings>,
  createAudio: (src: string) => Pick<HTMLAudioElement, 'volume' | 'play'>,
): Promise<boolean> => {
  try {
    const settings = await readSettings();
    if (settings.focus?.sounds?.enabled === false) {
      return false;
    }
    const audio = createAudio(resolveAppAssetUrl(`sounds/${fileName}.ogg`));
    audio.volume = clampAudioVolume(settings.focus?.sounds?.volume, 50);
    await audio.play().catch(() => undefined);
    return true;
  } catch (error) {
    console.warn('[focusCompletionReminder] Failed to read settings or play reminder audio:', error);
    return false;
  }
};

export const notifyFocusSessionCompleted = async (
  snapshot: FocusSessionSnapshot,
  deps: FocusCompletionReminderDeps = {},
): Promise<void> => {
  if (snapshot.status !== 'completed' || snapshot.lastEvent !== 'completed') {
    return;
  }

  const {
    readSettings = readSettingsSnapshot,
    createAudio = (src) => new Audio(src),
    showToast = showGlobalToast,
  } = deps;

  await playReminderSfx('end', readSettings, createAudio);

  showToast({
    type: 'success',
    content: '本次专注已完成',
    duration: 2,
  });
};

export const notifyFocusPhaseChanged = async (
  snapshot: FocusSessionSnapshot,
  deps: FocusCompletionReminderDeps = {},
): Promise<void> => {
  if (snapshot.lastEvent !== 'phase-changed') {
    return;
  }

  const {
    readSettings = readSettingsSnapshot,
    createAudio = (src) => new Audio(src),
  } = deps;

  await playReminderSfx('break', readSettings, createAudio);
};

export const subscribeFocusCompletionReminder = (
  deps: FocusCompletionReminderDeps = {},
): (() => void) => {
  const api = window.electronAPI;
  const cleanups: Array<() => void> = [];
  if (api?.focusSessionOnCompleted) {
    cleanups.push(api.focusSessionOnCompleted((snapshot) => {
      void notifyFocusSessionCompleted(snapshot, deps).catch((error) => {
        console.warn('[focusCompletionReminder] Completion reminder failed:', error);
      });
    }));
  }
  if (api?.focusSessionOnPhaseChanged) {
    cleanups.push(api.focusSessionOnPhaseChanged((snapshot) => {
      void notifyFocusPhaseChanged(snapshot, deps).catch((error) => {
        console.warn('[focusCompletionReminder] Phase-changed reminder failed:', error);
      });
    }));
  }

  return () => {
    cleanups.forEach((cleanup) => cleanup());
  };
};
